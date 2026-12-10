//! System information and live resource metrics (CPU, memory, disks, temperatures, GPU
//! where the OS exposes it, game process usage).
use parking_lot::Mutex;
use serde::Serialize;
use std::sync::LazyLock;

static SYS: LazyLock<Mutex<sysinfo::System>> = LazyLock::new(|| Mutex::new(sysinfo::System::new()));

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemInfo {
    pub os: String,
    pub os_version: String,
    pub kernel: String,
    pub arch: String,
    pub cpu_brand: String,
    pub cpu_cores: usize,
    pub cpu_threads: usize,
    pub total_memory_mb: u64,
    pub gpus: Vec<String>,
    pub session: String,
    pub hostname_hidden: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskInfo {
    pub mount: String,
    pub total: u64,
    pub available: u64,
    pub fs: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessUsage {
    pub pid: u32,
    pub cpu_percent: f32,
    pub memory_mb: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Metrics {
    pub cpu_percent: f32,
    pub per_core: Vec<f32>,
    pub used_memory_mb: u64,
    pub total_memory_mb: u64,
    pub swap_used_mb: u64,
    pub temperatures: Vec<(String, f32)>,
    pub gpu_busy_percent: Option<u32>,
    pub gpu_memory_used_mb: Option<u64>,
    pub processes: Vec<ProcessUsage>,
    pub disks: Vec<DiskInfo>,
}

pub fn total_memory_mb() -> u64 {
    let mut s = SYS.lock();
    s.refresh_memory();
    s.total_memory() / 1_048_576
}

fn linux_gpus() -> Vec<String> {
    let mut out = Vec::new();
    if let Ok(o) = std::process::Command::new("lspci").output() {
        for l in String::from_utf8_lossy(&o.stdout).lines() {
            if l.contains("VGA compatible controller") || l.contains("3D controller") || l.contains("Display controller") {
                out.push(l.split_once(": ").map(|x| x.1).unwrap_or(l).trim().to_string());
            }
        }
    }
    if out.is_empty()
        && let Ok(rd) = std::fs::read_dir("/sys/class/drm")
    {
        for e in rd.flatten() {
            let n = e.file_name().to_string_lossy().to_string();
            if n.starts_with("card") && !n.contains('-') {
                let vendor = std::fs::read_to_string(e.path().join("device/vendor")).unwrap_or_default();
                let v = match vendor.trim() {
                    "0x10de" => "NVIDIA",
                    "0x1002" => "AMD",
                    "0x8086" => "Intel",
                    other => other,
                };
                out.push(format!("{v} GPU ({n})"));
            }
        }
    }
    out
}

fn gpus() -> Vec<String> {
    #[cfg(target_os = "linux")]
    {
        linux_gpus()
    }
    #[cfg(target_os = "windows")]
    {
        let o = std::process::Command::new("powershell")
            .args(["-NoProfile", "-Command", "Get-CimInstance Win32_VideoController | Select-Object -ExpandProperty Name"])
            .output();
        o.map(|o| String::from_utf8_lossy(&o.stdout).lines().map(|l| l.trim().to_string()).filter(|l| !l.is_empty()).collect()).unwrap_or_default()
    }
    #[cfg(target_os = "macos")]
    {
        let o = std::process::Command::new("system_profiler").args(["SPDisplaysDataType"]).output();
        o.map(|o| {
            String::from_utf8_lossy(&o.stdout).lines().filter_map(|l| l.trim().strip_prefix("Chipset Model:").map(|s| s.trim().to_string())).collect()
        })
        .unwrap_or_default()
    }
    #[cfg(not(any(target_os = "linux", target_os = "windows", target_os = "macos")))]
    {
        vec![]
    }
}

pub fn info() -> SystemInfo {
    let mut s = SYS.lock();
    s.refresh_cpu_all();
    s.refresh_memory();
    let session = if cfg!(target_os = "linux") {
        match (std::env::var("XDG_SESSION_TYPE").ok(), std::env::var("WAYLAND_DISPLAY").ok()) {
            (Some(t), _) => t,
            (None, Some(_)) => "wayland".into(),
            _ => if std::env::var("DISPLAY").is_ok() { "x11".into() } else { "unknown".into() },
        }
    } else {
        String::new()
    };
    SystemInfo {
        os: sysinfo::System::name().unwrap_or_default(),
        os_version: sysinfo::System::os_version().unwrap_or_default(),
        kernel: sysinfo::System::kernel_version().unwrap_or_default(),
        arch: std::env::consts::ARCH.into(),
        cpu_brand: s.cpus().first().map(|c| c.brand().trim().to_string()).unwrap_or_default(),
        cpu_cores: sysinfo::System::physical_core_count().unwrap_or(0),
        cpu_threads: s.cpus().len(),
        total_memory_mb: s.total_memory() / 1_048_576,
        gpus: gpus(),
        session,
        hostname_hidden: true,
    }
}

fn gpu_busy() -> (Option<u32>, Option<u64>) {
    #[cfg(target_os = "linux")]
    {
        if let Ok(rd) = std::fs::read_dir("/sys/class/drm") {
            for e in rd.flatten() {
                let p = e.path().join("device/gpu_busy_percent");
                if let Ok(s) = std::fs::read_to_string(&p) {
                    let busy = s.trim().parse().ok();
                    let mem = std::fs::read_to_string(e.path().join("device/mem_info_vram_used")).ok().and_then(|s| s.trim().parse::<u64>().ok()).map(|b| b / 1_048_576);
                    return (busy, mem);
                }
            }
        }
    }
    // NVIDIA (any OS) when nvidia-smi is available.
    if let Ok(o) = std::process::Command::new("nvidia-smi").args(["--query-gpu=utilization.gpu,memory.used", "--format=csv,noheader,nounits"]).output()
        && o.status.success()
    {
        let s = String::from_utf8_lossy(&o.stdout);
        let mut it = s.lines().next().unwrap_or("").split(',').map(|x| x.trim());
        return (it.next().and_then(|v| v.parse().ok()), it.next().and_then(|v| v.parse().ok()));
    }
    (None, None)
}

pub fn metrics(pids: &[u32]) -> Metrics {
    let mut s = SYS.lock();
    s.refresh_cpu_usage();
    s.refresh_memory();
    let procs: Vec<sysinfo::Pid> = pids.iter().map(|p| sysinfo::Pid::from_u32(*p)).collect();
    if !procs.is_empty() {
        s.refresh_processes(sysinfo::ProcessesToUpdate::Some(&procs), true);
    }
    let processes = procs
        .iter()
        .filter_map(|p| s.process(*p).map(|pr| ProcessUsage { pid: p.as_u32(), cpu_percent: pr.cpu_usage(), memory_mb: pr.memory() / 1_048_576 }))
        .collect();
    let comps = sysinfo::Components::new_with_refreshed_list();
    let temperatures = comps
        .list()
        .iter()
        .filter_map(|c| c.temperature().filter(|t| *t > 0.0 && *t < 150.0).map(|t| (c.label().to_string(), t)))
        .take(12)
        .collect();
    let mut seen_fs = std::collections::HashSet::new();
    let disks = sysinfo::Disks::new_with_refreshed_list()
        .list()
        .iter()
        .filter(|d| d.total_space() > 1_000_000_000)
        // Btrfs/ZFS subvolumes share one filesystem: show it once.
        .filter(|d| seen_fs.insert((d.name().to_os_string(), d.total_space(), d.available_space() / (64 * 1024 * 1024))))
        .map(|d| DiskInfo {
            mount: d.mount_point().to_string_lossy().to_string(),
            total: d.total_space(),
            available: d.available_space(),
            fs: d.file_system().to_string_lossy().to_string(),
        })
        .collect();
    drop(s);
    let (gpu_busy_percent, gpu_memory_used_mb) = gpu_busy();
    let s = SYS.lock();
    Metrics {
        cpu_percent: s.global_cpu_usage(),
        per_core: s.cpus().iter().map(|c| c.cpu_usage()).collect(),
        used_memory_mb: s.used_memory() / 1_048_576,
        total_memory_mb: s.total_memory() / 1_048_576,
        swap_used_mb: s.used_swap() / 1_048_576,
        temperatures,
        gpu_busy_percent,
        gpu_memory_used_mb,
        processes,
        disks,
    }
}
