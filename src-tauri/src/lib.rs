//! Plume：Tauri 宿主层。前端（Vue + CM6）通过 window.studio 调到这里，
//! 所有文件系统、目录监听、系统对话框与导出能力都在 Rust 侧。

mod export_hooks;
mod exports;
mod fs_ops;
mod history;
mod images;
mod logger;
mod pandoc;
mod theme_registry;
mod uploader;
mod watch;
#[cfg(target_os = "windows")]
mod webview_print;

use base64::Engine as _;
use fs_ops::AnyErr;
use serde::Serialize;
use std::collections::HashMap;
use std::path::PathBuf;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_dialog::DialogExt;

fn decode_meta_header<T: serde::de::DeserializeOwned>(req: &tauri::ipc::Request<'_>) -> Result<T, String> {
    let raw = req
        .headers()
        .get("x-plume-meta")
        .ok_or_else(|| "缺少 x-plume-meta 请求头".to_string())?
        .to_str()
        .map_err(|_| "x-plume-meta 请求头编码无效".to_string())?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(raw)
        .map_err(|e| format!("x-plume-meta 解码失败：{e}"))?;
    serde_json::from_slice(&bytes).map_err(|e| format!("x-plume-meta 解析失败：{e}"))
}

const THEME_IDS: [&str; 14] = [
    "white",
    "sepia",
    "vue",
    "night",
    "github",
    "newsprint",
    "pixyll",
    "gothic",
    "lapis",
    "orangeheart",
    "solarized",
    "drake",
    "nord",
    "onedark",
];

fn cmd_err(e: AnyErr) -> String {
    e.to_string()
}

/* ---------------- 应用信息 / 主题 ---------------- */

#[derive(Serialize)]
struct AppInfo {
    version: String,
    platform: String,
    arch: String,
    tauri: String,
    user_theme_dir: String,
}

fn user_theme_dir(app: &AppHandle) -> Result<PathBuf, AnyErr> {
    let dir = app.path().app_config_dir()?.join("themes");
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}

#[tauri::command]
fn app_info(app: AppHandle) -> Result<AppInfo, String> {
    let dir = user_theme_dir(&app).map_err(cmd_err)?;
    Ok(AppInfo {
        version: env!("CARGO_PKG_VERSION").to_string(),
        platform: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        tauri: "2".to_string(),
        user_theme_dir: dir.to_string_lossy().to_string(),
    })
}

/// 解析 WinINET `ProxyServer` 注册表字符串（如 `"127.0.0.1:7890"` 或 `"http=h:p;https=h:p;socks=h:p"`）。
#[cfg_attr(not(windows), allow(dead_code))]
fn parse_wininet_proxy_server(raw: &str) -> Option<String> {
    let server = raw.trim();
    if server.is_empty() {
        return None;
    }
    let (mut https, mut http, mut socks) = (None, None, None);
    if server.contains('=') {
        for part in server.split(';') {
            let part = part.trim();
            if let Some(v) = part.strip_prefix("https=") {
                let v = v.trim();
                if !v.is_empty() {
                    https = https.or(Some(v));
                }
            } else if let Some(v) = part.strip_prefix("http=") {
                let v = v.trim();
                if !v.is_empty() {
                    http = http.or(Some(v));
                }
            } else if let Some(v) = part.strip_prefix("socks=") {
                let v = v.trim();
                if !v.is_empty() {
                    socks = socks.or(Some(v));
                }
            }
        }
    } else {
        http = Some(server);
    }
    let (scheme, host) = match https.or(http).or(socks) {
        Some(h) if !h.is_empty() => (
            if socks.is_some() && https.is_none() && http.is_none() {
                "socks5://"
            } else {
                "http://"
            },
            h,
        ),
        _ => return None,
    };
    Some(if host.contains("://") {
        host.to_string()
    } else {
        format!("{scheme}{host}")
    })
}

/// 读取 Windows 系统代理（WinINET 设置），供 updater 与在线主题库请求使用。
/// reqwest 默认只认环境变量代理，不认系统代理；国内网络直连 GitHub 常失败。
pub(crate) fn read_system_proxy() -> Option<String> {
    #[cfg(windows)]
    {
        let key = windows_registry::CURRENT_USER
            .open("Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings")
            .ok()?;
        if key.get_u32("ProxyEnable").unwrap_or(0) != 1 {
            return None;
        }
        let server = key.get_string("ProxyServer").ok()?;
        parse_wininet_proxy_server(&server)
    }
    #[cfg(not(windows))]
    {
        None
    }
}

#[tauri::command]
fn system_proxy() -> Option<String> {
    read_system_proxy()
}

const BASE_TEMPLATE: &str = r#"/* Plume 用户自定义 CSS
 * 只影响编辑器外观，不动交互逻辑。
 * 保存后会自动热重载生效，也可在菜单中点击「重新加载主题 CSS」。
 * 示例：
 * :root { --text: #1f2937; --accent: #7c3aed; }
 * .cm-content { font-size: 17px; }
 */
"#;

const MAX_THEME_CSS_BYTES: usize = 512 * 1024;

#[derive(Serialize)]
struct ThemeCssFile {
    id: String,
    path: String,
    css: String,
    builtin: bool,
    mtime_ms: u128,
}

#[derive(Serialize)]
struct ThemeFilesPayload {
    dir: String,
    base_css: String,
    base_path: String,
    overrides: HashMap<String, String>,
    customs: Vec<ThemeCssFile>,
}

#[derive(Serialize)]
struct PickedThemeFile {
    name: String,
    css: String,
}

fn is_builtin_theme_id(id: &str) -> bool {
    THEME_IDS.contains(&id)
}

fn is_valid_custom_theme_id(id: &str) -> bool {
    let bytes = id.as_bytes();
    if bytes.is_empty() || bytes.len() > 48 {
        return false;
    }
    if id == "base" || is_builtin_theme_id(id) {
        return false;
    }
    let first = bytes[0];
    if !(first.is_ascii_lowercase() || first.is_ascii_digit()) {
        return false;
    }
    bytes
        .iter()
        .all(|&b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-')
}

fn ensure_theme_templates(dir: &std::path::Path) -> HashMap<String, String> {
    let mut out = HashMap::new();
    let base = dir.join("base.css");
    if !base.exists() {
        let _ = std::fs::write(&base, BASE_TEMPLATE);
    }
    out.insert("base".to_string(), base.to_string_lossy().to_string());
    for name in THEME_IDS {
        let f = dir.join(format!("{name}.css"));
        if !f.exists() {
            let _ = std::fs::write(
                &f,
                format!("/* Plume 用户主题：{name}\n * 覆盖编辑器主题变量即可。\n */\n"),
            );
        }
        out.insert(name.to_string(), f.to_string_lossy().to_string());
    }
    out
}

fn collect_theme_files_from_dir(dir: &std::path::Path) -> Result<ThemeFilesPayload, AnyErr> {
    ensure_theme_templates(dir);
    let base_path = dir.join("base.css");
    let mut base_css = String::new();
    let mut overrides = HashMap::new();
    let mut customs = Vec::new();

    if let Ok(entries) = std::fs::read_dir(dir) {
        for ent in entries.flatten() {
            if ent.file_type().is_ok_and(|ft| ft.is_symlink()) {
                continue;
            }
            let path = ent.path();
            let Ok(meta) = ent.metadata() else { continue };
            if !meta.is_file() || meta.len() > MAX_THEME_CSS_BYTES as u64 {
                continue;
            }
            let is_css = path
                .extension()
                .and_then(|e| e.to_str())
                .is_some_and(|e| e.eq_ignore_ascii_case("css"));
            if !is_css {
                continue;
            }
            let Some(stem_raw) = path.file_stem().and_then(|s| s.to_str()) else {
                continue;
            };
            let stem = stem_raw.to_ascii_lowercase();
            let Ok(css) = std::fs::read_to_string(&path) else {
                continue;
            };
            if stem == "base" {
                base_css = css;
            } else if is_builtin_theme_id(&stem) {
                overrides.insert(stem, css);
            } else if is_valid_custom_theme_id(&stem) {
                let mtime_ms = meta
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|d| d.as_millis())
                    .unwrap_or(0);
                customs.push(ThemeCssFile {
                    id: stem,
                    path: path.to_string_lossy().to_string(),
                    css,
                    builtin: false,
                    mtime_ms,
                });
            }
        }
    }
    customs.sort_by(|a, b| a.id.cmp(&b.id));

    Ok(ThemeFilesPayload {
        dir: dir.to_string_lossy().to_string(),
        base_css,
        base_path: base_path.to_string_lossy().to_string(),
        overrides,
        customs,
    })
}

#[tauri::command]
fn theme_paths(app: AppHandle) -> Result<HashMap<String, String>, String> {
    let dir = user_theme_dir(&app).map_err(cmd_err)?;
    Ok(ensure_theme_templates(&dir))
}

#[tauri::command]
fn theme_list_files(app: AppHandle) -> Result<ThemeFilesPayload, String> {
    let dir = user_theme_dir(&app).map_err(cmd_err)?;
    let _ = watch::watch_themes(&app, dir.clone());
    collect_theme_files_from_dir(&dir).map_err(cmd_err)
}

#[tauri::command]
fn theme_save_custom(app: AppHandle, id: String, css: String) -> Result<ThemeCssFile, String> {
    if !is_valid_custom_theme_id(&id) {
        return Err("主题 ID 不合法（仅支持小写字母、数字、连字符与下划线，且不能与内置主题重名）".to_string());
    }
    if css.len() > MAX_THEME_CSS_BYTES {
        return Err("主题 CSS 体积超过 512 KB 上限".to_string());
    }
    let dir = user_theme_dir(&app).map_err(cmd_err)?;
    let target = dir.join(format!("{id}.css"));
    let target_str = target.to_string_lossy().to_string();
    let written = fs_ops::write_bytes_atomic(&target_str, css.as_bytes()).map_err(cmd_err)?;
    let mtime_ms = std::fs::metadata(&target)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis())
        .unwrap_or(0);
    Ok(ThemeCssFile {
        id,
        path: written,
        css,
        builtin: false,
        mtime_ms,
    })
}

#[tauri::command]
fn theme_delete_custom(app: AppHandle, id: String) -> Result<bool, String> {
    if !is_valid_custom_theme_id(&id) {
        return Err("仅允许删除自定义主题".to_string());
    }
    let dir = user_theme_dir(&app).map_err(cmd_err)?;
    let target = dir.join(format!("{id}.css"));
    match std::fs::remove_file(&target) {
        Ok(()) => Ok(true),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
async fn theme_import_pick(app: AppHandle) -> Result<Option<PickedThemeFile>, String> {
    let (tx, rx) = std::sync::mpsc::channel();
    app.dialog()
        .file()
        .add_filter("CSS 主题", &["css"])
        .pick_file(move |f| {
            let _ = tx.send(f.and_then(|f| f.into_path().ok()));
        });
    let path = tauri::async_runtime::spawn_blocking(move || rx.recv().ok().flatten())
        .await
        .ok()
        .flatten();
    let Some(path) = path else {
        return Ok(None);
    };
    tauri::async_runtime::spawn_blocking(move || {
        let meta = std::fs::metadata(&path).map_err(|e| e.to_string())?;
        if meta.len() > MAX_THEME_CSS_BYTES as u64 {
            return Err("主题 CSS 体积超过 512 KB 上限".to_string());
        }
        let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
        let css = String::from_utf8(bytes)
            .map_err(|_| "主题文件不是有效的 UTF-8 文本".to_string())?;
        let name = path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("custom")
            .to_string();
        Ok(Some(PickedThemeFile { name, css }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn theme_open_folder(app: AppHandle) -> Result<bool, String> {
    let dir = user_theme_dir(&app).map_err(cmd_err)?;
    opener::open(&dir).map_err(|e| e.to_string())?;
    Ok(true)
}

#[tauri::command]
async fn theme_registry_fetch(
    urls: Vec<String>,
) -> Result<theme_registry::RegistryFetchResult, String> {
    theme_registry::fetch_registry(urls).await
}

#[tauri::command]
async fn theme_registry_fetch_css(urls: Vec<String>) -> Result<String, String> {
    theme_registry::fetch_css(urls).await
}

#[tauri::command]
fn log_append(app: AppHandle, payload: logger::LogPayload) -> Result<String, String> {
    logger::append_log(&app, payload)
}

#[tauri::command]
fn log_dir_path(app: AppHandle) -> Result<String, String> {
    let dir = logger::resolve_log_dir(&app)?;
    Ok(dir.to_string_lossy().to_string())
}

#[tauri::command]
fn log_open_folder(app: AppHandle) -> Result<bool, String> {
    let dir = logger::resolve_log_dir(&app)?;
    opener::open(&dir).map_err(|e| e.to_string())?;
    Ok(true)
}

#[tauri::command]
fn log_read_recent(
    app: AppHandle,
    max_lines: Option<usize>,
    max_bytes: Option<usize>,
) -> Result<logger::RecentLogs, String> {
    logger::read_recent_logs(&app, max_lines, max_bytes)
}

/* ---------------- 文档读写 ---------------- */

/// 文件对话框统一走「回调式 API + 线程池等待」：同步命令里调用 blocking_* 会
/// 占住 WebView 主线程，对话框的完成回调永远派发不回来，界面直接冻结。
#[tauri::command]
async fn file_open(app: AppHandle) -> Result<Option<fs_ops::Doc>, String> {
    let (tx, rx) = std::sync::mpsc::channel();
    app.dialog()
        .file()
        .add_filter("Markdown", &["md", "markdown", "txt"])
        .add_filter("所有文件", &["*"])
        .pick_file(move |f| {
            let _ = tx.send(f.and_then(|f| f.into_path().ok()));
        });
    let path = tauri::async_runtime::spawn_blocking(move || rx.recv().ok().flatten())
        .await
        .ok()
        .flatten();
    let Some(path) = path else {
        return Ok(None);
    };
    tauri::async_runtime::spawn_blocking(move || {
        fs_ops::read_doc(&path.to_string_lossy())
            .map(Some)
            .map_err(cmd_err)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn folder_open(app: AppHandle) -> Result<Option<String>, String> {
    let (tx, rx) = std::sync::mpsc::channel();
    app.dialog()
        .file()
        .set_title("打开文件夹")
        .pick_folder(move |f| {
            let _ = tx.send(f.and_then(|f| f.into_path().ok()));
        });
    let path = tauri::async_runtime::spawn_blocking(move || rx.recv().ok().flatten())
        .await
        .ok()
        .flatten();
    Ok(path.map(|p| p.to_string_lossy().to_string()))
}

#[tauri::command]
async fn file_read(p: String) -> Result<fs_ops::Doc, String> {
    tauri::async_runtime::spawn_blocking(move || fs_ops::read_doc(&p).map_err(cmd_err))
        .await
        .map_err(|e| e.to_string())?
}

/// 设置导入：挑一个 JSON 文件并读回文本（设置备份统一 UTF-8）。
#[tauri::command]
async fn settings_import_pick(app: AppHandle) -> Result<Option<String>, String> {
    let (tx, rx) = std::sync::mpsc::channel();
    app.dialog()
        .file()
        .add_filter("Plume 设置", &["json"])
        .pick_file(move |f| {
            let _ = tx.send(f.and_then(|f| f.into_path().ok()));
        });
    let path = tauri::async_runtime::spawn_blocking(move || rx.recv().ok().flatten())
        .await
        .ok()
        .flatten();
    let Some(path) = path else {
        return Ok(None);
    };
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
        String::from_utf8(bytes)
            .map(Some)
            .map_err(|_| "设置文件不是有效的 UTF-8 文本".to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn file_read_bytes(p: String) -> Result<tauri::ipc::Response, String> {
    const MAX_READ_BYTES: u64 = 20 * 1024 * 1024;
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        fs_ops::read_bounded_bytes(&p, MAX_READ_BYTES).map_err(cmd_err)
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
async fn file_save(app: AppHandle, p: String, c: String, enc: Option<String>) -> Result<String, String> {
    // 原子写含 fsync，且 note_self_write 会读盘算内容指纹，统一放线程池避免慢盘阻塞 UI。
    tauri::async_runtime::spawn_blocking(move || {
        // 按读取时判定的原编码写回（缺省 UTF-8）；无法表示的字符报错而不是静默替换。
        let bytes = fs_ops::encode_for_save(&c, enc.as_deref().unwrap_or("utf-8")).map_err(cmd_err)?;
        let out = fs_ops::write_bytes_atomic(&p, &bytes).map_err(cmd_err)?;
        // 登记自写指纹，目录监听据此过滤自己保存产生的事件，避免误报外部修改。
        watch::note_self_write(&app, &p);
        // 静默维护按 2 分钟节流与内容去重的本地历史版本快照（Time Machine）
        if let Ok(snap_root) = history::resolve_snapshots_root(&app) {
            let now_ms = chrono::Utc::now().timestamp_millis();
            let _ = history::save_snapshot_in_dir(&snap_root, &out, &c, None, false, now_ms);
        }
        Ok(out)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn file_save_as(app: AppHandle, c: String, s: Option<String>) -> Result<Option<String>, String> {
    // 新文档从未保存过时前端没有路径可传，s 会缺省；缺省必须给默认文件名，
    // 否则「另存为」直接以 invalid args 报错（发布后被最多人踩到的路径）。
    let name = s
        .as_deref()
        .filter(|v| !v.trim().is_empty())
        .unwrap_or("未命名.md");
    // 不能用 blocking_save_file：同步命令里它会模态占住 UI 主线程，
    // 选完目录后对话框回调无法回到消息循环，界面永久冻结（只能强杀进程）。
    let (tx, rx) = std::sync::mpsc::channel();
    app.dialog()
        .file()
        .set_title("另存为")
        .add_filter("Markdown", &["md", "markdown"])
        .set_file_name(name)
        .save_file(move |f| {
            let _ = tx.send(f.and_then(|f| f.into_path().ok()));
        });
    let path = tauri::async_runtime::spawn_blocking(move || rx.recv().ok().flatten())
        .await
        .ok()
        .flatten();
    let Some(path) = path else {
        return Ok(None);
    };
    // 落盘与登记自写指纹统一放线程池：原子写含 fsync，note_self_write 会读盘算指纹。
    let app_for_save = app.clone();
    let out = tauri::async_runtime::spawn_blocking(move || {
        // 另存为新文件统一写 UTF-8（前端随后也会把文档编码标记重置为 utf-8）。
        let saved = fs_ops::write_text_atomic(&path.to_string_lossy(), &c).map_err(cmd_err)?;
        watch::note_self_write(&app_for_save, &saved);
        if let Ok(snap_root) = history::resolve_snapshots_root(&app_for_save) {
            let now_ms = chrono::Utc::now().timestamp_millis();
            let _ = history::save_snapshot_in_dir(&snap_root, &saved, &c, Some("另存为"), false, now_ms);
        }
        Ok::<String, String>(saved)
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(Some(out))
}

/* ---------------- 文件树 / 搜索 / 监听 ---------------- */

// 目录列举与跨文件搜索是重 IO：放到阻塞线程池执行，避免卡住主线程上的 UI 事件。
#[tauri::command]
async fn fs_list(d: String) -> Result<Vec<fs_ops::Entry>, String> {
    tauri::async_runtime::spawn_blocking(move || fs_ops::list_dir(&d))
        .await
        .map_err(|e| e.to_string())?
        .map_err(cmd_err)
}

#[tauri::command]
async fn fs_search(
    dir: String,
    query: String,
    opts: Option<fs_ops::SearchOpts>,
) -> Result<fs_ops::SearchOutcome, String> {
    let opts = opts.unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || fs_ops::search_files(&dir, &query, opts))
        .await
        .map_err(|e| e.to_string())?
        .map_err(cmd_err)
}

#[tauri::command]
async fn fs_replace(
    app: AppHandle,
    dir: String,
    query: String,
    replacement: String,
    opts: Option<fs_ops::SearchOpts>,
) -> Result<fs_ops::ReplaceOutcome, String> {
    let opts = opts.unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || {
        let outcome = fs_ops::replace_in_files(&dir, &query, &replacement, opts)?;
        for p in &outcome.changed_paths {
            watch::note_self_write(&app, p);
        }
        Ok::<_, fs_ops::AnyErr>(outcome)
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(cmd_err)
}

#[tauri::command]
async fn fs_create(root: String, dir: String, name: String, directory: bool) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        fs_ops::create_entry(&root, &dir, &name, directory).map_err(cmd_err)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn fs_rename(root: String, source: String, name: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        fs_ops::rename_entry(&root, &source, &name).map_err(cmd_err)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn fs_trash(root: String, source: String) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        fs_ops::trash_entry(&root, &source).map_err(cmd_err)?;
        Ok(true)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn fs_move(root: String, source: String, dest_dir: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        fs_ops::move_entry(&root, &source, &dest_dir).map_err(cmd_err)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn fs_show(root: String, source: String) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        fs_ops::show_entry(&root, &source).map_err(cmd_err)?;
        Ok(true)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn fs_knowledge_index(
    dir: String,
    current_path: Option<String>,
) -> Result<fs_ops::KnowledgeIndex, String> {
    tauri::async_runtime::spawn_blocking(move || {
        fs_ops::scan_knowledge_index(&dir, current_path.as_deref()).map_err(cmd_err)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn fs_tasks_index(dir: String) -> Result<fs_ops::WorkspaceTasksIndex, String> {
    tauri::async_runtime::spawn_blocking(move || {
        fs_ops::scan_workspace_tasks(&dir).map_err(cmd_err)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn fs_toggle_task(
    path: String,
    line: usize,
    expected_checked: bool,
    expected_text: String,
) -> Result<fs_ops::ToggleTaskResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        fs_ops::toggle_task_in_file(&path, line, expected_checked, &expected_text).map_err(cmd_err)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn doc_watch(app: AppHandle, p: Option<String>) -> Result<(), String> {
    watch::watch_document(&app, p)
}

#[tauri::command]
fn workspace_watch(app: AppHandle, dir: Option<String>) -> Result<(), String> {
    watch::watch_workspace(&app, dir)
}

#[tauri::command]
async fn fs_update_links(
    app: AppHandle,
    root: String,
    old_path: String,
    new_path: String,
) -> Result<fs_ops::ReplaceOutcome, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let outcome = fs_ops::rewrite_moved_doc_links(&root, &old_path, &new_path)?;
        for p in &outcome.changed_paths {
            watch::note_self_write(&app, p);
        }
        Ok::<_, fs_ops::AnyErr>(outcome)
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(cmd_err)
}

/* ---------------- 本地历史版本快照（Time Machine） ---------------- */

#[tauri::command]
async fn snapshot_save(
    app: AppHandle,
    path: String,
    content: String,
    label: Option<String>,
    force: Option<bool>,
) -> Result<Option<history::SnapshotMeta>, String> {
    let snap_root = history::resolve_snapshots_root(&app).map_err(cmd_err)?;
    tauri::async_runtime::spawn_blocking(move || {
        let now_ms = chrono::Utc::now().timestamp_millis();
        history::save_snapshot_in_dir(
            &snap_root,
            &path,
            &content,
            label.as_deref(),
            force.unwrap_or(true),
            now_ms,
        )
        .map_err(cmd_err)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn snapshot_list(app: AppHandle, path: String) -> Result<Vec<history::SnapshotMeta>, String> {
    let snap_root = history::resolve_snapshots_root(&app).map_err(cmd_err)?;
    tauri::async_runtime::spawn_blocking(move || history::list_snapshots_in_dir(&snap_root, &path))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn snapshot_read(app: AppHandle, path: String, id: String) -> Result<String, String> {
    let snap_root = history::resolve_snapshots_root(&app).map_err(cmd_err)?;
    tauri::async_runtime::spawn_blocking(move || {
        history::read_snapshot_in_dir(&snap_root, &path, &id).map_err(cmd_err)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn snapshot_delete(app: AppHandle, path: String, id: String) -> Result<bool, String> {
    let snap_root = history::resolve_snapshots_root(&app).map_err(cmd_err)?;
    tauri::async_runtime::spawn_blocking(move || {
        history::delete_snapshot_in_dir(&snap_root, &path, &id).map_err(cmd_err)
    })
    .await
    .map_err(|e| e.to_string())?
}

/* ---------------- 图片 ---------------- */

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct ImageSaveMeta {
    ext: String,
    doc_path: Option<String>,
    folder: Option<String>,
    #[serde(default, alias = "rootDir")]
    root_dir: Option<String>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct ImageSaveJson {
    buf: Vec<u8>,
    ext: String,
    doc_path: Option<String>,
    folder: Option<String>,
    #[serde(default, alias = "rootDir")]
    root_dir: Option<String>,
}

#[tauri::command]
async fn image_save(req: tauri::ipc::Request<'_>) -> Result<images::SavedImage, String> {
    let (buf, ext, doc_path, folder, root_dir) = match req.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => {
            let meta: ImageSaveMeta = decode_meta_header(&req)?;
            (bytes.clone(), meta.ext, meta.doc_path, meta.folder, meta.root_dir)
        }
        tauri::ipc::InvokeBody::Json(val) => {
            let args: ImageSaveJson =
                serde_json::from_value(val.clone()).map_err(|e| format!("参数无效：{e}"))?;
            (args.buf, args.ext, args.doc_path, args.folder, args.root_dir)
        }
    };
    tauri::async_runtime::spawn_blocking(move || {
        images::save_image_bytes_with_root(
            &buf,
            &ext,
            doc_path.as_deref(),
            folder.as_deref(),
            root_dir.as_deref(),
        )
        .map_err(cmd_err)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn image_adopt(
    abs_path: String,
    doc_path: String,
    folder: Option<String>,
    root_dir: Option<String>,
) -> Result<images::SavedImage, String> {
    tauri::async_runtime::spawn_blocking(move || {
        images::adopt_image_with_root(
            &abs_path,
            &doc_path,
            folder.as_deref(),
            root_dir.as_deref(),
        )
        .map_err(cmd_err)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn image_collect(
    sources: Vec<String>,
    doc_path: String,
    folder: Option<String>,
    root_dir: Option<String>,
) -> Result<HashMap<String, images::SavedImage>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        images::collect_images_with_root(
            sources,
            &doc_path,
            folder.as_deref(),
            root_dir.as_deref(),
        )
        .map_err(cmd_err)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn image_move(
    sources: Vec<String>,
    doc_path: String,
    folder: Option<String>,
    root_dir: Option<String>,
) -> Result<HashMap<String, images::SavedImage>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        images::move_images_with_root(
            sources,
            &doc_path,
            folder.as_deref(),
            root_dir.as_deref(),
        )
        .map_err(cmd_err)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn image_trash(source: String, doc_path: String) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        images::trash_image(&source, &doc_path).map_err(cmd_err)?;
        Ok(true)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn image_scan_unused(
    root_dir: String,
    current_doc_path: Option<String>,
    current_doc_content: Option<String>,
    image_folder: Option<String>,
) -> Result<images::UnusedScanResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        images::scan_unused_images(
            &root_dir,
            current_doc_path.as_deref(),
            current_doc_content.as_deref(),
            image_folder.as_deref(),
        )
        .map_err(cmd_err)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn image_trash_batch(root_dir: String, paths: Vec<String>) -> Result<images::BatchTrashResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        images::trash_unused_images(&root_dir, &paths).map_err(cmd_err)
    })
    .await
    .map_err(|e| e.to_string())?
}

/* ---------------- 图床上传（PicGo Server） ---------------- */

#[tauri::command]
async fn image_upload(abs_path: String, server: Option<String>) -> Result<String, String> {
    uploader::upload_picgo(&abs_path, server.as_deref()).await.map_err(cmd_err)
}

#[tauri::command]
async fn image_upload_ping(server: Option<String>) -> Result<bool, String> {
    Ok(uploader::ping(server.as_deref()).await)
}

#[tauri::command]
async fn image_upload_easyimage(abs_path: String, base: String, token: String) -> Result<String, String> {
    uploader::upload_easyimage(&abs_path, &base, &token).await.map_err(cmd_err)
}

#[tauri::command]
async fn image_easyimage_ping(base: String) -> Result<bool, String> {
    Ok(uploader::ping_easyimage(&base).await)
}

/* ---------------- 导出 ---------------- */

#[tauri::command]
async fn export_html(
    app: AppHandle,
    html: String,
    s: String,
    doc_dir: Option<String>,
    out_path: Option<String>,
) -> Result<String, String> {
    exports::export_html_file(&app, &html, &s, doc_dir.as_deref(), out_path.as_deref())
        .await
        .map_err(cmd_err)
}

#[tauri::command]
async fn export_pdf(
    app: AppHandle,
    html: String,
    s: String,
    doc_dir: Option<String>,
    page_numbers: Option<bool>,
    out_path: Option<String>,
) -> Result<String, String> {
    let out = if let Some(explicit) = out_path.as_deref().map(str::trim).filter(|p| !p.is_empty()) {
        PathBuf::from(explicit)
    } else {
        let Some(picked) = exports::save_dialog(&app, "导出为 PDF", "PDF 文档", "pdf", &s).await else {
            return Err("已取消".into());
        };
        picked
    };
    let fonts = exports::fonts_dir(&app);
    let show_page_nums = page_numbers.unwrap_or(false);
    #[cfg(target_os = "windows")]
    {
        // 打印链路含消息泵等待，与 HTML 资源内嵌一并放线程池执行
        tauri::async_runtime::spawn_blocking(move || {
            if let Some(parent) = out.parent() {
                if !parent.as_os_str().is_empty() {
                    std::fs::create_dir_all(parent)?;
                }
            }
            let page = exports::materialize_html(&html, doc_dir.as_deref(), fonts.as_deref());
            webview_print::print_to_pdf(&app, &page, &out, show_page_nums)
                .map(|_| out.to_string_lossy().to_string())
        })
        .await
        .map_err(|e| e.to_string())?
        .map_err(cmd_err)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (html, doc_dir, fonts, out, show_page_nums);
        Err("当前平台尚未实现 PDF 导出".into())
    }
}

#[tauri::command]
async fn export_png(
    app: AppHandle,
    html: String,
    s: String,
    doc_dir: Option<String>,
    out_path: Option<String>,
) -> Result<String, String> {
    let out = if let Some(explicit) = out_path.as_deref().map(str::trim).filter(|p| !p.is_empty()) {
        PathBuf::from(explicit)
    } else {
        let Some(picked) = exports::save_dialog(&app, "导出为图片", "PNG 图片", "png", &s).await else {
            return Err("已取消".into());
        };
        picked
    };
    let fonts = exports::fonts_dir(&app);
    #[cfg(target_os = "windows")]
    {
        tauri::async_runtime::spawn_blocking(move || {
            if let Some(parent) = out.parent() {
                if !parent.as_os_str().is_empty() {
                    std::fs::create_dir_all(parent)?;
                }
            }
            let page = exports::materialize_html(&html, doc_dir.as_deref(), fonts.as_deref());
            webview_print::capture_png(&app, &page, &out).map(|_| out.to_string_lossy().to_string())
        })
        .await
        .map_err(|e| e.to_string())?
        .map_err(cmd_err)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (html, doc_dir, fonts, out);
        Err("当前平台尚未实现 PNG 导出".into())
    }
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct ExportDocxMeta {
    s: String,
    #[serde(default)]
    out_path: Option<String>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct ExportDocxJson {
    bytes: Vec<u8>,
    s: String,
    #[serde(default)]
    out_path: Option<String>,
}

#[tauri::command]
async fn export_docx(app: AppHandle, req: tauri::ipc::Request<'_>) -> Result<String, String> {
    let (bytes, s, out_path) = match req.body() {
        tauri::ipc::InvokeBody::Raw(raw) => {
            let meta: ExportDocxMeta = decode_meta_header(&req)?;
            (raw.clone(), meta.s, meta.out_path)
        }
        tauri::ipc::InvokeBody::Json(val) => {
            let args: ExportDocxJson =
                serde_json::from_value(val.clone()).map_err(|e| format!("参数无效：{e}"))?;
            (args.bytes, args.s, args.out_path)
        }
    };
    exports::export_docx_file(&app, &bytes, &s, out_path.as_deref())
        .await
        .map_err(cmd_err)
}

#[derive(serde::Deserialize)]
struct ExportFileWrapper {
    payload: exports::ExportFilePayload,
}

#[tauri::command]
async fn export_file(app: AppHandle, req: tauri::ipc::Request<'_>) -> Result<String, String> {
    let payload = match req.body() {
        tauri::ipc::InvokeBody::Raw(raw) => {
            let mut meta: exports::ExportFilePayload = decode_meta_header(&req)?;
            meta.bytes = Some(raw.clone());
            meta
        }
        tauri::ipc::InvokeBody::Json(val) => {
            let args: ExportFileWrapper =
                serde_json::from_value(val.clone()).map_err(|e| format!("参数无效：{e}"))?;
            args.payload
        }
    };
    exports::export_generic_file(&app, payload).await.map_err(cmd_err)
}

/* ---------------- Pandoc 反向导入 / 导出与导出钩子 ---------------- */

#[tauri::command]
async fn pandoc_detect(custom_path: Option<String>) -> Result<pandoc::PandocStatus, String> {
    tauri::async_runtime::spawn_blocking(move || pandoc::detect_pandoc(custom_path.as_deref()))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn pandoc_pick_import_file(app: AppHandle) -> Result<Option<String>, String> {
    Ok(pandoc::pick_import_file(&app).await)
}

#[tauri::command]
async fn pandoc_pick_binary(app: AppHandle) -> Result<Option<String>, String> {
    Ok(pandoc::pick_pandoc_binary(&app).await)
}

#[tauri::command]
async fn pandoc_pick_template(app: AppHandle) -> Result<Option<String>, String> {
    Ok(pandoc::pick_template_file(&app).await)
}

#[tauri::command]
async fn export_pick_save_path(
    app: AppHandle,
    title: String,
    filter_name: String,
    ext: String,
    suggest: String,
    default_dir: Option<String>,
) -> Result<Option<String>, String> {
    Ok(pandoc::pick_save_path(
        &app,
        &title,
        &filter_name,
        &ext,
        &suggest,
        default_dir.as_deref(),
    )
    .await)
}

#[tauri::command]
async fn pandoc_import(req: pandoc::PandocImportRequest) -> Result<pandoc::PandocImportResult, String> {
    tauri::async_runtime::spawn_blocking(move || pandoc::import_document(req))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn pandoc_export(req: pandoc::PandocExportRequest) -> Result<pandoc::PandocExportResult, String> {
    tauri::async_runtime::spawn_blocking(move || pandoc::export_with_pandoc(req))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn export_run_hook(
    req: export_hooks::ExportHookRequest,
) -> Result<export_hooks::ExportHookResult, String> {
    tauri::async_runtime::spawn_blocking(move || export_hooks::run_export_hook(req))
        .await
        .map_err(|e| e.to_string())?
}

/* ---------------- 系统对话框 ---------------- */

// 系统消息框同样不用 blocking_show：同步命令里它会冻住 UI 消息循环。
#[tauri::command]
async fn dialog_confirm(app: AppHandle, m: String) -> Result<bool, String> {
    use tauri_plugin_dialog::{MessageDialogButtons, MessageDialogKind};
    let (tx, rx) = std::sync::mpsc::channel();
    app.dialog()
        .message(m)
        .title("确认")
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancel)
        .show(move |answer| {
            let _ = tx.send(answer);
        });
    Ok(tauri::async_runtime::spawn_blocking(move || rx.recv().unwrap_or(false))
        .await
        .unwrap_or(false))
}

#[derive(serde::Deserialize)]
struct InfoPayload {
    title: Option<String>,
    message: String,
    detail: Option<String>,
}

#[tauri::command]
async fn dialog_info(app: AppHandle, payload: InfoPayload) -> Result<bool, String> {
    let text = match payload.detail {
        Some(d) if !d.is_empty() => format!("{}\n\n{}", payload.message, d),
        _ => payload.message,
    };
    let (tx, rx) = std::sync::mpsc::channel();
    app.dialog()
        .message(text)
        .title(payload.title.unwrap_or_else(|| "Plume".to_string()))
        .show(move |_| {
            let _ = tx.send(());
        });
    let _ = tauri::async_runtime::spawn_blocking(move || rx.recv())
        .await
        .ok();
    Ok(true)
}

/* ---------------- 窗口状态 ---------------- */

#[tauri::command]
fn state_dirty(_app: AppHandle, _v: bool) -> Result<bool, String> {
    // 退出拦截已统一交由前端请求关闭流程处理，这里仅保持 API 兼容。
    Ok(true)
}

#[tauri::command]
fn state_title(app: AppHandle, t: String) -> Result<bool, String> {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.set_title(&t);
    }
    Ok(true)
}

#[tauri::command]
fn chrome_theme(_app: AppHandle, _c: serde_json::Value) -> Result<bool, String> {
    // 外壳配色由前端 CSS 变量负责（含自绘三键），这里仅保持 API 兼容。
    Ok(true)
}

#[tauri::command]
fn app_quit(app: AppHandle) -> Result<(), String> {
    app.exit(0);
    Ok(())
}

#[tauri::command]
fn shell_open_external(u: String) -> Result<bool, String> {
    let lower = u.to_ascii_lowercase();
    if !(lower.starts_with("http://") || lower.starts_with("https://") || lower.starts_with("mailto:")) {
        return Err("只允许打开 http(s) 或 mailto 链接".into());
    }
    opener::open(&u).map_err(|e| e.to_string())?;
    Ok(true)
}

/* ---------------- 启动 ---------------- */

#[cfg_attr(mobile, tauri::mobile_entry_point)]
/// 从命令行参数里挑出要打开的文档（文件关联「打开方式」/双击 .md 时由系统传入）。
fn file_arg(args: &[String]) -> Option<String> {
    args.iter().skip(1).find_map(|a| {
        let p = std::path::PathBuf::from(a.trim_matches('"'));
        if p.is_file() {
            Some(p.to_string_lossy().to_string())
        } else {
            None
        }
    })
}

/// 冷启动时待打开的文档，前端初始化完成后通过 take_initial_file 取走（只取一次）。
struct InitialFile(std::sync::Mutex<Option<String>>);

#[tauri::command]
fn take_initial_file(state: tauri::State<'_, InitialFile>) -> Option<String> {
    state.0.lock().ok()?.take()
}

pub fn run() {
    std::panic::set_hook(Box::new(|info| {
        let msg = format!("PANIC: {info}\n");
        eprintln!("{msg}");
        if let Some(dir) = std::env::var_os("LOCALAPPDATA") {
            let log = std::path::PathBuf::from(dir).join("com.plume.editor").join("plume-panic.log");
            let _ = std::fs::create_dir_all(log.parent().unwrap());
            let _ = std::fs::write(log, msg);
        }
    }));
    tauri::Builder::default()
        // 单实例：应用已运行时，再次通过「打开方式」/双击文档不会新开窗口，
        // 而是把路径发给已运行的实例，由前端在同一窗口打开。
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if let Some(path) = file_arg(&args) {
                let _ = app.emit("plume:open-file", path);
            }
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        // 应用内更新：检查 / 下载 / 安装走 GitHub Releases 的 latest.json，
        // 签名公钥在 tauri.conf.json 的 plugins.updater 里；process 用于装完后重启。
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(InitialFile(std::sync::Mutex::new(file_arg(
            &std::env::args().collect::<Vec<_>>(),
        ))))
        .manage(watch::WatchState::default())
        .register_uri_scheme_protocol("export", |_ctx, request| {
            let key = request.uri().path().trim_start_matches('/').to_string();
            #[cfg(target_os = "windows")]
            let body = webview_print::pages()
                .lock()
                .ok()
                .and_then(|map| map.get(&key).cloned())
                .unwrap_or_default();
            #[cfg(not(target_os = "windows"))]
            let body = String::new();
            tauri::http::Response::builder()
                .header("Content-Type", "text/html; charset=utf-8")
                .body(body.into_bytes())
                .unwrap()
        })
        .invoke_handler(tauri::generate_handler![
            app_info,
            system_proxy,
            theme_paths,
            theme_list_files,
            theme_save_custom,
            theme_delete_custom,
            theme_import_pick,
            theme_open_folder,
            theme_registry_fetch,
            theme_registry_fetch_css,
            log_append,
            log_dir_path,
            log_open_folder,
            log_read_recent,
            file_open,
            folder_open,
            file_read,
            file_read_bytes,
            settings_import_pick,
            file_save,
            file_save_as,
            fs_list,
            fs_search,
            fs_replace,
            fs_create,
            fs_rename,
            fs_trash,
            fs_move,
            fs_show,
            fs_update_links,
            fs_knowledge_index,
            fs_tasks_index,
            fs_toggle_task,
            doc_watch,
            workspace_watch,
            snapshot_save,
            snapshot_list,
            snapshot_read,
            snapshot_delete,
            image_save,
            image_adopt,
            image_collect,
            image_move,
            image_trash,
            image_scan_unused,
            image_trash_batch,
            image_upload,
            image_upload_ping,
            image_upload_easyimage,
            image_easyimage_ping,
            export_html,
            export_pdf,
            export_png,
            export_docx,
            export_file,
            pandoc_detect,
            pandoc_pick_import_file,
            pandoc_pick_binary,
            pandoc_pick_template,
            export_pick_save_path,
            pandoc_import,
            pandoc_export,
            export_run_hook,
            dialog_confirm,
            dialog_info,
            state_dirty,
            state_title,
            chrome_theme,
            app_quit,
            shell_open_external,
            take_initial_file,
        ])
        .setup(|app| {
            let _ = logger::resolve_log_dir(app.handle());
            logger::install_panic_hook();
            println!("[plume] setup");
            if let Some(w) = app.get_webview_window("main") {
                println!("[plume] main visible={:?}", w.is_visible());
                let _ = w.show();
                let _ = w.set_focus();
            }
            Ok(())
        })
        // 关闭请求先拦下交给前端：有未保存文档时弹应用内三态面板，
        // 前端确认后调用 app_quit 真正退出。
        .on_window_event(|window, event| {
            match event {
                tauri::WindowEvent::CloseRequested { api, .. } => {
                    if window.label() == "main" {
                        api.prevent_close();
                        let _ = window.emit("plume:close-requested", ());
                    }
                }
                // Windows 上快速调整窗口/拖动边缘时，WebView2 的视口偶尔没有跟上窗口，
                // 表现为状态栏上移、窗口底部多出一条空白。这里在尺寸变化时显式同步一次，
                // 让 WebView 的 bounds 始终等于当前窗口客户区。
                tauri::WindowEvent::Resized(size) => {
                    if window.label() == "main" {
                        let scale = window.scale_factor().unwrap_or(1.0);
                        let logical = size.to_logical::<f64>(scale);
                        for webview in window.webviews() {
                            let _ = webview.set_size(tauri::LogicalSize::new(
                                logical.width,
                                logical.height,
                            ));
                        }
                    }
                }
                _ => {}
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running Plume");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wininet_proxy_parser_handles_bare_and_keyed_formats() {
        assert_eq!(parse_wininet_proxy_server(""), None);
        assert_eq!(parse_wininet_proxy_server("   "), None);
        assert_eq!(
            parse_wininet_proxy_server("127.0.0.1:7890"),
            Some("http://127.0.0.1:7890".to_string())
        );
        assert_eq!(
            parse_wininet_proxy_server("http=127.0.0.1:8080;https=127.0.0.1:8443"),
            Some("http://127.0.0.1:8443".to_string())
        );
        assert_eq!(
            parse_wininet_proxy_server("socks=127.0.0.1:1080"),
            Some("socks5://127.0.0.1:1080".to_string())
        );
        assert_eq!(
            parse_wininet_proxy_server("http://proxy.local:3128"),
            Some("http://proxy.local:3128".to_string())
        );
    }

    #[test]
    fn file_arg_picks_existing_file_and_strips_quotes() {
        let dir = std::env::temp_dir().join(format!("plume-cli-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let md = dir.join("note.md");
        std::fs::write(&md, "# hi").unwrap();
        let quoted = format!("\"{}\"", md.to_string_lossy());
        let args = vec![
            "plume.exe".to_string(),
            "--flag".to_string(),
            quoted,
        ];
        assert_eq!(file_arg(&args), Some(md.to_string_lossy().to_string()));
        assert_eq!(file_arg(&["plume.exe".to_string()]), None);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn custom_theme_id_validation_and_dir_collection() {
        assert!(is_valid_custom_theme_id("aurora"));
        assert!(is_valid_custom_theme_id("my-theme_2"));
        assert!(!is_valid_custom_theme_id(""));
        assert!(!is_valid_custom_theme_id("base"));
        assert!(!is_valid_custom_theme_id("white"));
        assert!(!is_valid_custom_theme_id("night"));
        assert!(!is_valid_custom_theme_id("../evil"));
        assert!(!is_valid_custom_theme_id("UpperCase"));
        assert!(!is_valid_custom_theme_id("-leading-dash"));

        let dir = std::env::temp_dir().join(format!("plume-theme-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("aurora.css"), ":root[data-theme=\"aurora\"] { --bg: #fafafa; }").unwrap();
        std::fs::write(dir.join("white.css"), "/* override white */").unwrap();
        std::fs::write(dir.join("ignore.txt"), "not css").unwrap();
        let payload = collect_theme_files_from_dir(&dir).unwrap();
        assert_eq!(payload.overrides.get("white").map(|s| s.as_str()), Some("/* override white */"));
        assert_eq!(payload.customs.len(), 1);
        assert_eq!(payload.customs[0].id, "aurora");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
