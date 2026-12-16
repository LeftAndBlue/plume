use chrono::Local;
use serde::Deserialize;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime};
use tauri::{AppHandle, Manager};

const MAX_LOG_BYTES: u64 = 2 * 1024 * 1024;
const KEEP_DAYS: u64 = 7;

static LOG_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
static LAST_PRUNE_DAY: OnceLock<Mutex<String>> = OnceLock::new();
static CACHED_LOG_DIR: OnceLock<Mutex<Option<PathBuf>>> = OnceLock::new();

#[derive(Deserialize)]
pub struct LogPayload {
    pub level: Option<String>,
    pub source: Option<String>,
    pub message: String,
    pub stack: Option<String>,
    pub context: Option<String>,
}

pub fn resolve_log_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_log_dir()
        .or_else(|_| app.path().app_config_dir().map(|d| d.join("logs")))
        .map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    if let Ok(mut slot) = CACHED_LOG_DIR.get_or_init(|| Mutex::new(None)).lock() {
        *slot = Some(dir.clone());
    }
    Ok(dir)
}

fn prune_old_logs(dir: &Path, today: &str) {
    let mut should_prune = false;
    if let Ok(mut last) = LAST_PRUNE_DAY.get_or_init(|| Mutex::new(String::new())).lock() {
        if last.as_str() != today {
            *last = today.to_string();
            should_prune = true;
        }
    }
    if !should_prune {
        return;
    }
    let cutoff = SystemTime::now()
        .checked_sub(Duration::from_secs(KEEP_DAYS * 24 * 3600))
        .unwrap_or(SystemTime::UNIX_EPOCH);
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if !name.starts_with("plume-") || !name.ends_with(".log") {
            continue;
        }
        if let Ok(meta) = entry.metadata() {
            if let Ok(modified) = meta.modified() {
                if modified < cutoff {
                    let _ = fs::remove_file(path);
                }
            }
        }
    }
}

fn write_line_to_dir(dir: &Path, level: &str, source: &str, message: &str, stack: Option<&str>, context: Option<&str>) -> Result<PathBuf, String> {
    let _guard = LOG_LOCK
        .get_or_init(|| Mutex::new(()))
        .lock()
        .map_err(|_| "log lock poisoned".to_string())?;

    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let now = Local::now();
    let day = now.format("%Y-%m-%d").to_string();
    prune_old_logs(dir, &day);

    let file_path = dir.join(format!("plume-{day}.log"));
    if let Ok(meta) = fs::metadata(&file_path) {
        if meta.len() >= MAX_LOG_BYTES {
            let rotated = dir.join(format!("plume-{day}.1.log"));
            let _ = fs::remove_file(&rotated);
            let _ = fs::rename(&file_path, &rotated);
        }
    }

    let mut file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&file_path)
        .map_err(|e| e.to_string())?;

    let ts = now.format("%Y-%m-%d %H:%M:%S%.3f");
    let ver = env!("CARGO_PKG_VERSION");
    let lvl = level.trim().to_uppercase();
    let lvl = if lvl.is_empty() { "ERROR".to_string() } else { lvl };
    let src = if source.trim().is_empty() { "app" } else { source.trim() };

    writeln!(file, "[{ts}] [{lvl}] [v{ver}] [{src}] {}", message.trim()).map_err(|e| e.to_string())?;
    if let Some(ctx) = context.map(str::trim).filter(|s| !s.is_empty()) {
        writeln!(file, "  context: {ctx}").map_err(|e| e.to_string())?;
    }
    if let Some(st) = stack.map(str::trim).filter(|s| !s.is_empty()) {
        writeln!(file, "  stack:").map_err(|e| e.to_string())?;
        for line in st.lines().take(40) {
            writeln!(file, "    {line}").map_err(|e| e.to_string())?;
        }
    }
    Ok(file_path)
}

pub fn append_log(app: &AppHandle, payload: LogPayload) -> Result<String, String> {
    let dir = resolve_log_dir(app)?;
    let path = write_line_to_dir(
        &dir,
        payload.level.as_deref().unwrap_or("ERROR"),
        payload.source.as_deref().unwrap_or("frontend"),
        &payload.message,
        payload.stack.as_deref(),
        payload.context.as_deref(),
    )?;
    Ok(path.to_string_lossy().to_string())
}

pub fn install_panic_hook() {
    let prev = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        if let Some(dir) = CACHED_LOG_DIR
            .get_or_init(|| Mutex::new(None))
            .lock()
            .ok()
            .and_then(|g| g.clone())
        {
            let loc = info
                .location()
                .map(|l| format!("{}:{}:{}", l.file(), l.line(), l.column()))
                .unwrap_or_else(|| "unknown".to_string());
            let _ = write_line_to_dir(
                &dir,
                "PANIC",
                "rust.panic",
                &format!("{info}"),
                Some(&loc),
                None,
            );
        }
        prev(info);
    }));
}
