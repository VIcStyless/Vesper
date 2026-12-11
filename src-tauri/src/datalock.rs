//! Vesper and Vesper Lite share one data folder. Only one of them may use it at a time: two
//! launchers downloading into the same files or launching the same instance would corrupt
//! them. The single-instance plugin already handles a second copy of the *same* edition; this
//! lock covers the other edition. The OS releases it if the process dies.
use parking_lot::Mutex;
use std::fs::{File, OpenOptions};
use std::path::Path;
use std::time::{Duration, Instant};

static LOCK: Mutex<Option<File>> = Mutex::new(None);

/// Take the data-folder lock, retrying for `wait` (an updated copy can start a moment before
/// the old one has exited). Returns false when another Vesper keeps holding it.
pub fn acquire(root: &Path, wait: Duration) -> bool {
    if std::fs::create_dir_all(root).is_err() {
        return true; // Core::new reports an unusable folder properly.
    }
    let Ok(file) = OpenOptions::new().create(true).truncate(false).write(true).open(root.join(".vesper.lock")) else {
        return true;
    };
    let deadline = Instant::now() + wait;
    loop {
        match file.try_lock() {
            Ok(()) => {
                *LOCK.lock() = Some(file);
                return true;
            }
            Err(std::fs::TryLockError::WouldBlock) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(200)),
            Err(std::fs::TryLockError::WouldBlock) => return false,
            // Filesystems without locking support: don't block the user over it.
            Err(std::fs::TryLockError::Error(e)) => {
                tracing::warn!("data folder lock unavailable: {e}");
                return true;
            }
        }
    }
}

/// Let go of the lock early, before relaunching after an update.
pub fn release() {
    drop(LOCK.lock().take());
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn second_holder_is_refused_until_release() {
        let dir = tempfile::tempdir().unwrap();
        assert!(acquire(dir.path(), Duration::ZERO));
        // A different handle to the same file (as another process would have) can't take it.
        let other = OpenOptions::new().write(true).open(dir.path().join(".vesper.lock")).unwrap();
        assert!(matches!(other.try_lock(), Err(std::fs::TryLockError::WouldBlock)));
        release();
        assert!(other.try_lock().is_ok());
    }
}
