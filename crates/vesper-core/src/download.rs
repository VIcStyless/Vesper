//! Download manager: concurrent jobs with a global connection limit, retries with backoff,
//! SHA-1 verification, resume of partial files, de-duplication of in-flight paths,
//! storage checks, cancellation and throttled progress events.
use crate::db::{Db, now};
use crate::error::{Error, Result};
use crate::events::{Event, Sink};
use futures::StreamExt;
use parking_lot::Mutex;
use serde::Serialize;
use sha1::{Digest, Sha1};
use std::collections::{HashSet, VecDeque};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};
use tokio::sync::{Notify, Semaphore};
use tokio_util::sync::CancellationToken;

#[derive(Debug, Clone)]
pub struct DownloadSpec {
    pub url: String,
    pub path: PathBuf,
    pub sha1: Option<String>,
    pub size: Option<u64>,
    pub mirrors: Vec<String>,
}

impl DownloadSpec {
    pub fn new(url: impl Into<String>, path: impl Into<PathBuf>) -> Self {
        Self { url: url.into(), path: path.into(), sha1: None, size: None, mirrors: vec![] }
    }
    pub fn sha1(mut self, sha1: Option<impl Into<String>>) -> Self {
        self.sha1 = sha1.map(Into::into).filter(|s: &String| !s.is_empty());
        self
    }
    pub fn size(mut self, size: Option<u64>) -> Self {
        self.size = size.filter(|s| *s > 0);
        self
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileFailure {
    pub url: String,
    pub file: String,
    pub error: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JobSnapshot {
    pub id: String,
    pub title: String,
    pub source: String,
    pub state: String, // queued|running|completed|failed|cancelled
    pub files_total: u64,
    pub files_done: u64,
    pub files_skipped: u64,
    pub files_failed: u64,
    pub bytes_total: u64,
    pub bytes_done: u64,
    pub speed_bps: u64,
    pub eta_secs: Option<u64>,
    pub started_at: i64,
    pub finished_at: Option<i64>,
    pub error: Option<String>,
    pub failures: Vec<FileFailure>,
    pub current: Option<String>,
    pub retryable: bool,
}

struct JobEntry {
    snap: JobSnapshot,
    cancel: CancellationToken,
    failed_specs: Vec<DownloadSpec>,
}

struct Counters {
    bytes_done: AtomicU64,
    bytes_total: AtomicU64,
    files_done: AtomicU64,
    files_skipped: AtomicU64,
    files_failed: AtomicU64,
}

pub struct DownloadManager {
    http: reqwest::Client,
    sink: Sink,
    db: Option<Arc<Db>>,
    jobs: Mutex<VecDeque<JobEntry>>,
    sem: Arc<Semaphore>,
    limit: Mutex<u32>,
    inflight: Mutex<HashSet<PathBuf>>,
    inflight_done: Notify,
}

const MAX_ATTEMPTS: u32 = 4;
const MAX_KEPT_JOBS: usize = 200;

impl DownloadManager {
    pub fn new(http: reqwest::Client, sink: Sink, db: Option<Arc<Db>>, limit: u32) -> Self {
        let limit = limit.clamp(1, 32);
        Self {
            http,
            sink,
            db,
            jobs: Mutex::new(VecDeque::new()),
            sem: Arc::new(Semaphore::new(limit as usize)),
            limit: Mutex::new(limit),
            inflight: Mutex::new(HashSet::new()),
            inflight_done: Notify::new(),
        }
    }

    /// Change the global concurrent-connection limit at runtime.
    pub fn set_limit(&self, new: u32) {
        let new = new.clamp(1, 32);
        let mut cur = self.limit.lock();
        if new > *cur {
            self.sem.add_permits((new - *cur) as usize);
        } else if new < *cur {
            let sem = self.sem.clone();
            let diff = *cur - new;
            tokio::spawn(async move {
                if let Ok(p) = sem.acquire_many(diff).await {
                    p.forget();
                }
            });
        }
        *cur = new;
    }

    pub fn list(&self) -> Vec<JobSnapshot> {
        self.jobs.lock().iter().map(|j| j.snap.clone()).collect()
    }

    pub fn cancel(&self, id: &str) -> bool {
        let jobs = self.jobs.lock();
        match jobs.iter().find(|j| j.snap.id == id) {
            Some(j) => {
                j.cancel.cancel();
                true
            }
            None => false,
        }
    }

    pub fn clear_finished(&self) {
        self.jobs.lock().retain(|j| j.snap.state == "running" || j.snap.state == "queued");
    }

    /// Re-run only the failed files of a finished job.
    pub async fn retry(&self, id: &str) -> Result<()> {
        let (title, source, specs) = {
            let jobs = self.jobs.lock();
            let j = jobs.iter().find(|j| j.snap.id == id).ok_or_else(|| Error::NotFound("download job".into()))?;
            if j.failed_specs.is_empty() {
                return Err(Error::invalid("nothing to retry"));
            }
            (j.snap.title.clone(), j.snap.source.clone(), j.failed_specs.clone())
        };
        self.run(&format!("{title} (retry)"), &source, specs).await
    }

    /// Download all specs as one job. Returns an error if any file failed.
    pub async fn run(&self, title: &str, source: &str, specs: Vec<DownloadSpec>) -> Result<()> {
        self.run_with_cancel(title, source, specs, CancellationToken::new()).await
    }

    pub async fn run_with_cancel(
        &self,
        title: &str,
        source: &str,
        mut specs: Vec<DownloadSpec>,
        cancel: CancellationToken,
    ) -> Result<()> {
        // De-duplicate by destination path within the job.
        let mut seen = HashSet::new();
        specs.retain(|s| seen.insert(s.path.clone()));

        let id = uuid::Uuid::new_v4().to_string();
        let bytes_total: u64 = specs.iter().filter_map(|s| s.size).sum();
        let snap = JobSnapshot {
            id: id.clone(),
            title: title.to_string(),
            source: source.to_string(),
            state: "running".into(),
            files_total: specs.len() as u64,
            files_done: 0,
            files_skipped: 0,
            files_failed: 0,
            bytes_total,
            bytes_done: 0,
            speed_bps: 0,
            eta_secs: None,
            started_at: now(),
            finished_at: None,
            error: None,
            failures: vec![],
            current: None,
            retryable: false,
        };
        {
            let mut jobs = self.jobs.lock();
            jobs.push_front(JobEntry { snap: snap.clone(), cancel: cancel.clone(), failed_specs: vec![] });
            while jobs.len() > MAX_KEPT_JOBS {
                jobs.pop_back();
            }
        }
        self.sink.emit(Event::Job(snap));

        if specs.is_empty() {
            self.finish(&id, "completed", None, vec![], vec![]);
            return Ok(());
        }

        // Storage check: only count files that are not already present.
        let missing: u64 = specs.iter().filter(|s| !s.path.exists()).filter_map(|s| s.size).sum();
        if let Some(parent) = specs[0].path.ancestors().find(|p| p.exists())
            && let Some(free) = crate::fsutil::free_space(parent)
            && missing > 0
            && free < missing + 64 * 1024 * 1024
        {
            let msg = format!(
                "not enough disk space: need {} MB, {} MB free",
                missing / 1_048_576,
                free / 1_048_576
            );
            self.finish(&id, "failed", Some(msg.clone()), vec![], vec![]);
            return Err(Error::Other(msg));
        }

        let counters = Arc::new(Counters {
            bytes_done: AtomicU64::new(0),
            bytes_total: AtomicU64::new(bytes_total),
            files_done: AtomicU64::new(0),
            files_skipped: AtomicU64::new(0),
            files_failed: AtomicU64::new(0),
        });
        let current: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(None));

        // Progress ticker.
        let ticker_stop = CancellationToken::new();
        {
            let counters = counters.clone();
            let stop = ticker_stop.clone();
            let current = current.clone();
            let sink = self.sink.clone();
            let base = self.snapshot(&id);
            tokio::spawn(async move {
                let mut last_bytes = 0u64;
                let mut last_t = Instant::now();
                let mut ema = 0f64;
                let Some(mut snap) = base else { return };
                loop {
                    tokio::select! {
                        _ = stop.cancelled() => break,
                        _ = tokio::time::sleep(Duration::from_millis(250)) => {}
                    }
                    let done = counters.bytes_done.load(Ordering::Relaxed);
                    let dt = last_t.elapsed().as_secs_f64().max(0.001);
                    let inst = (done.saturating_sub(last_bytes)) as f64 / dt;
                    ema = if ema == 0.0 { inst } else { ema * 0.7 + inst * 0.3 };
                    last_bytes = done;
                    last_t = Instant::now();
                    snap.bytes_done = done;
                    snap.bytes_total = counters.bytes_total.load(Ordering::Relaxed).max(done);
                    snap.files_done = counters.files_done.load(Ordering::Relaxed);
                    snap.files_skipped = counters.files_skipped.load(Ordering::Relaxed);
                    snap.files_failed = counters.files_failed.load(Ordering::Relaxed);
                    snap.speed_bps = ema as u64;
                    snap.eta_secs = if ema > 1.0 && snap.bytes_total > done {
                        Some(((snap.bytes_total - done) as f64 / ema) as u64)
                    } else {
                        None
                    };
                    snap.current = current.lock().clone();
                    sink.emit(Event::Job(snap.clone()));
                }
            });
        }

        let failures: Arc<Mutex<Vec<(DownloadSpec, String)>>> = Arc::new(Mutex::new(vec![]));
        let stream = futures::stream::iter(specs.into_iter().map(|spec| {
            let counters = counters.clone();
            let failures = failures.clone();
            let cancel = cancel.clone();
            let current = current.clone();
            async move {
                if cancel.is_cancelled() {
                    return;
                }
                let permit = tokio::select! {
                    p = self.sem.clone().acquire_owned() => p,
                    _ = cancel.cancelled() => return,
                };
                let Ok(_permit) = permit else { return };
                *current.lock() = spec.path.file_name().map(|s| s.to_string_lossy().to_string());
                match self.fetch_one(&spec, &counters, &cancel).await {
                    Ok(skipped) => {
                        if skipped {
                            counters.files_skipped.fetch_add(1, Ordering::Relaxed);
                        }
                        counters.files_done.fetch_add(1, Ordering::Relaxed);
                    }
                    Err(Error::Cancelled) => {}
                    Err(e) => {
                        counters.files_failed.fetch_add(1, Ordering::Relaxed);
                        failures.lock().push((spec, e.to_string()));
                    }
                }
            }
        }))
        .buffer_unordered(64);
        stream.collect::<Vec<()>>().await;
        ticker_stop.cancel();

        // Final counters into the job record.
        {
            let mut jobs = self.jobs.lock();
            if let Some(j) = jobs.iter_mut().find(|j| j.snap.id == id) {
                j.snap.bytes_done = counters.bytes_done.load(Ordering::Relaxed);
                j.snap.bytes_total = counters.bytes_total.load(Ordering::Relaxed).max(j.snap.bytes_done);
                j.snap.files_done = counters.files_done.load(Ordering::Relaxed);
                j.snap.files_skipped = counters.files_skipped.load(Ordering::Relaxed);
                j.snap.files_failed = counters.files_failed.load(Ordering::Relaxed);
            }
        }
        let fails = std::mem::take(&mut *failures.lock());
        if cancel.is_cancelled() {
            self.finish(&id, "cancelled", Some("cancelled by user".into()), vec![], vec![]);
            return Err(Error::Cancelled);
        }
        if !fails.is_empty() {
            let msg = format!("{} file(s) failed to download; first error: {}", fails.len(), fails[0].1);
            let list = fails
                .iter()
                .take(25)
                .map(|(s, e)| FileFailure {
                    url: crate::net::redact_url(&s.url),
                    file: s.path.file_name().map(|f| f.to_string_lossy().to_string()).unwrap_or_default(),
                    error: e.clone(),
                })
                .collect();
            let specs = fails.into_iter().map(|(s, _)| s).collect();
            self.finish(&id, "failed", Some(msg.clone()), list, specs);
            return Err(Error::Other(msg));
        }
        self.finish(&id, "completed", None, vec![], vec![]);
        Ok(())
    }

    fn snapshot(&self, id: &str) -> Option<JobSnapshot> {
        self.jobs.lock().iter().find(|j| j.snap.id == id).map(|j| j.snap.clone())
    }

    fn finish(&self, id: &str, state: &str, error: Option<String>, failures: Vec<FileFailure>, specs: Vec<DownloadSpec>) {
        let snap = {
            let mut jobs = self.jobs.lock();
            let Some(j) = jobs.iter_mut().find(|j| j.snap.id == id) else { return };
            j.snap.state = state.into();
            j.snap.error = error;
            j.snap.failures = failures;
            j.snap.finished_at = Some(now());
            j.snap.speed_bps = 0;
            j.snap.eta_secs = None;
            j.snap.current = None;
            j.snap.retryable = !specs.is_empty();
            j.failed_specs = specs;
            j.snap.clone()
        };
        if let Some(db) = &self.db {
            let _ = db.with(|c| {
                c.execute(
                    "INSERT OR REPLACE INTO download_history(id,title,source,state,files_total,bytes_total,started_at,finished_at,error) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9)",
                    rusqlite::params![snap.id, snap.title, snap.source, snap.state, snap.files_total as i64, snap.bytes_total as i64, snap.started_at, snap.finished_at, snap.error],
                )
            });
        }
        self.sink.emit(Event::Job(snap));
    }

    /// Returns Ok(true) when the file was already present and valid.
    async fn fetch_one(&self, spec: &DownloadSpec, c: &Counters, cancel: &CancellationToken) -> Result<bool> {
        // Wait if another job is writing the same path.
        loop {
            let claimed = self.inflight.lock().insert(spec.path.clone());
            if claimed {
                break;
            }
            tokio::select! {
                _ = self.inflight_done.notified() => {}
                _ = tokio::time::sleep(Duration::from_millis(500)) => {}
                _ = cancel.cancelled() => return Err(Error::Cancelled),
            }
        }
        let res = self.fetch_claimed(spec, c, cancel).await;
        self.inflight.lock().remove(&spec.path);
        self.inflight_done.notify_waiters();
        res
    }

    async fn fetch_claimed(&self, spec: &DownloadSpec, c: &Counters, cancel: &CancellationToken) -> Result<bool> {
        if file_is_valid(&spec.path, spec.sha1.as_deref(), spec.size).await {
            let len = spec.size.unwrap_or(0);
            c.bytes_done.fetch_add(len, Ordering::Relaxed);
            return Ok(true);
        }
        if let Some(p) = spec.path.parent() {
            tokio::fs::create_dir_all(p).await?;
        }
        let urls: Vec<&String> = std::iter::once(&spec.url).chain(spec.mirrors.iter()).collect();
        let mut last_err = Error::other("no URL");
        for attempt in 0..MAX_ATTEMPTS {
            let url = urls[(attempt as usize) % urls.len()];
            let before = c.bytes_done.load(Ordering::Relaxed);
            match self.stream_to_file(url, spec, c, cancel).await {
                Ok(()) => return Ok(false),
                Err(Error::Cancelled) => return Err(Error::Cancelled),
                Err(e) => {
                    // Roll back progress counted for this failed attempt.
                    let after = c.bytes_done.load(Ordering::Relaxed);
                    c.bytes_done.fetch_sub(after.saturating_sub(before), Ordering::Relaxed);
                    let fatal = matches!(&e, Error::Status { status, .. } if *status == 404 || *status == 403 || *status == 410);
                    tracing::warn!("download attempt {} failed for {}: {e}", attempt + 1, crate::net::redact_url(url));
                    last_err = e;
                    if fatal && urls.len() == 1 {
                        break;
                    }
                    let backoff = Duration::from_millis(400 * 2u64.pow(attempt));
                    tokio::select! {
                        _ = tokio::time::sleep(backoff) => {}
                        _ = cancel.cancelled() => return Err(Error::Cancelled),
                    }
                }
            }
        }
        Err(last_err)
    }

    async fn stream_to_file(&self, url: &str, spec: &DownloadSpec, c: &Counters, cancel: &CancellationToken) -> Result<()> {
        let part = part_path(&spec.path);
        let mut hasher = Sha1::new();
        let mut existing = 0u64;
        // Resume only when we know the expected size and the partial file is smaller.
        if let (Some(size), Ok(meta)) = (spec.size, std::fs::metadata(&part))
            && meta.len() > 0
            && meta.len() < size
        {
            existing = meta.len();
        }
        let mut req = self.http.get(url);
        if existing > 0 {
            req = req.header(reqwest::header::RANGE, format!("bytes={existing}-"));
        }
        let resp = tokio::select! {
            r = req.send() => r?,
            _ = cancel.cancelled() => return Err(Error::Cancelled),
        };
        let resp = crate::net::check(resp).await?;
        let resumed = existing > 0 && resp.status() == reqwest::StatusCode::PARTIAL_CONTENT;
        let mut file = if resumed {
            // Hash the bytes we already have.
            let p = part.clone();
            let h = tokio::task::spawn_blocking(move || -> Result<Sha1> {
                let mut f = std::fs::File::open(&p)?;
                let mut h = Sha1::new();
                let mut buf = vec![0u8; 64 * 1024];
                loop {
                    let n = f.read(&mut buf)?;
                    if n == 0 {
                        break;
                    }
                    h.update(&buf[..n]);
                }
                Ok(h)
            })
            .await??;
            hasher = h;
            c.bytes_done.fetch_add(existing, Ordering::Relaxed);
            std::fs::OpenOptions::new().append(true).open(&part)?
        } else {
            if spec.size.is_none()
                && let Some(len) = resp.content_length()
            {
                c.bytes_total.fetch_add(len, Ordering::Relaxed);
            }
            std::fs::File::create(&part)?
        };
        let mut stream = resp.bytes_stream();
        loop {
            let chunk = tokio::select! {
                ch = stream.next() => ch,
                _ = cancel.cancelled() => return Err(Error::Cancelled),
            };
            let Some(chunk) = chunk else { break };
            let chunk = chunk?;
            hasher.update(&chunk);
            file.write_all(&chunk)?;
            c.bytes_done.fetch_add(chunk.len() as u64, Ordering::Relaxed);
        }
        file.flush()?;
        drop(file);
        let actual = hex::encode(hasher.finalize());
        if let Some(expected) = &spec.sha1
            && !expected.eq_ignore_ascii_case(&actual)
        {
            let _ = std::fs::remove_file(&part);
            return Err(Error::Integrity { path: spec.path.display().to_string(), expected: expected.clone(), actual });
        }
        if let Some(size) = spec.size {
            let len = std::fs::metadata(&part)?.len();
            if len != size {
                let _ = std::fs::remove_file(&part);
                return Err(Error::Integrity {
                    path: spec.path.display().to_string(),
                    expected: format!("{size} bytes"),
                    actual: format!("{len} bytes"),
                });
            }
        }
        std::fs::rename(&part, &spec.path)?;
        Ok(())
    }
}

fn part_path(p: &Path) -> PathBuf {
    let mut s = p.as_os_str().to_owned();
    s.push(".part");
    PathBuf::from(s)
}

/// True when the file exists and matches the expected hash (or size when no hash is known).
pub async fn file_is_valid(path: &Path, sha1: Option<&str>, size: Option<u64>) -> bool {
    let Ok(meta) = tokio::fs::metadata(path).await else { return false };
    if !meta.is_file() {
        return false;
    }
    if let Some(sz) = size
        && meta.len() != sz
    {
        return false;
    }
    match sha1 {
        Some(expected) => {
            let p = path.to_path_buf();
            let expected = expected.to_ascii_lowercase();
            tokio::task::spawn_blocking(move || crate::fsutil::sha1_file(&p).map(|h| h == expected).unwrap_or(false))
                .await
                .unwrap_or(false)
        }
        None => true,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::events::NullSink;

    #[tokio::test]
    async fn skips_valid_and_reports_failures() {
        let t = tempfile::tempdir().unwrap();
        let p = t.path().join("a.txt");
        std::fs::write(&p, b"hello").unwrap();
        let sha = crate::fsutil::sha1_bytes(b"hello");
        let dm = DownloadManager::new(crate::net::client().unwrap(), Arc::new(NullSink), None, 4);
        // Present + valid file: no network needed.
        dm.run("t", "test", vec![DownloadSpec::new("http://127.0.0.1:9/never", &p).sha1(Some(sha)).size(Some(5))])
            .await
            .unwrap();
        let jobs = dm.list();
        assert_eq!(jobs[0].state, "completed");
        assert_eq!(jobs[0].files_skipped, 1);
        // Unreachable URL: fails after retries, job marked retryable.
        let q = t.path().join("b.txt");
        let err = dm.run("t2", "test", vec![DownloadSpec::new("http://127.0.0.1:9/x", &q)]).await;
        assert!(err.is_err());
        let jobs = dm.list();
        assert_eq!(jobs[0].state, "failed");
        assert!(jobs[0].retryable);
        assert!(!q.exists());
    }
}
