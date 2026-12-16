use chrono::Local;
use serde::{Deserialize, Serialize};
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

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RecentLogs {
    pub file_name: Option<String>,
    pub content: String,
    pub truncated: bool,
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

fn read_recent_logs_from_dir(dir: &Path, max_lines: usize, max_bytes: usize) -> Result<RecentLogs, String> {
    let max_lines = max_lines.clamp(1, 200);
    let max_bytes = max_bytes.clamp(512, 32_768);
    if !dir.exists() {
        return Ok(RecentLogs {
            file_name: None,
            content: String::new(),
            truncated: false,
        });
    }

    let mut candidates: Vec<(SystemTime, String, PathBuf)> = Vec::new();
    let entries = fs::read_dir(dir).map_err(|e| e.to_string())?;
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if !name.starts_with("plume-") || !name.ends_with(".log") {
            continue;
        }
        let modified = entry
            .metadata()
            .and_then(|m| m.modified())
            .unwrap_or(SystemTime::UNIX_EPOCH);
        candidates.push((modified, name.to_string(), path));
    }

    // 优先按最后修改时间，其次按文件名倒序选最新日志
    candidates.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.cmp(&a.1)));
    let Some((_, file_name, latest_path)) = candidates.into_iter().next() else {
        return Ok(RecentLogs {
            file_name: None,
            content: String::new(),
            truncated: false,
        });
    };

    let raw = fs::read_to_string(&latest_path).map_err(|e| e.to_string())?;
    let all_lines: Vec<&str> = raw.lines().collect();
    let mut truncated = all_lines.len() > max_lines;
    let slice = if truncated {
        &all_lines[all_lines.len() - max_lines..]
    } else {
        &all_lines[..]
    };
    let mut joined = slice.join("\n");
    if joined.len() > max_bytes {
        truncated = true;
        let mut start = joined.len() - max_bytes;
        while start < joined.len() && !joined.is_char_boundary(start) {
            start += 1;
        }
        // 尽量从下一完整行起截，避免首行残缺
        if let Some(nl) = joined[start..].find('\n') {
            if start + nl + 1 < joined.len() {
                start += nl + 1;
            }
        }
        joined = joined[start..].to_string();
    }

    Ok(RecentLogs {
        file_name: Some(file_name),
        content: joined,
        truncated,
    })
}

pub fn read_recent_logs(app: &AppHandle, max_lines: Option<usize>, max_bytes: Option<usize>) -> Result<RecentLogs, String> {
    let dir = resolve_log_dir(app)?;
    read_recent_logs_from_dir(&dir, max_lines.unwrap_or(40), max_bytes.unwrap_or(12_000))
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

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("plume-logger-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn read_recent_logs_handles_empty_dir() {
        let dir = temp_dir("empty");
        let res = read_recent_logs_from_dir(&dir, 40, 12_000).unwrap();
        assert_eq!(res.file_name, None);
        assert!(res.content.is_empty());
        assert!(!res.truncated);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn read_recent_logs_picks_latest_and_truncates_lines() {
        let dir = temp_dir("lines");
        fs::write(dir.join("other.txt"), "ignore me").unwrap();
        fs::write(dir.join("plume-2026-01-01.log"), "old line").unwrap();
        let lines: Vec<String> = (1..=10).map(|i| format!("[ERROR] line {i}")).collect();
        fs::write(dir.join("plume-2026-12-16.log"), lines.join("\n")).unwrap();

        let res = read_recent_logs_from_dir(&dir, 3, 12_000).unwrap();
        assert_eq!(res.file_name.as_deref(), Some("plume-2026-12-16.log"));
        assert!(res.truncated);
        assert_eq!(res.content, "[ERROR] line 8\n[ERROR] line 9\n[ERROR] line 10");
        let _ = fs::remove_dir_all(&dir);
    }
}
