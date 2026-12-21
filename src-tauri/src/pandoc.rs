use crate::fs_ops::{write_bytes_atomic, AnyErr};
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};
use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
pub(crate) const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub(crate) const MAX_PROCESS_OUTPUT_BYTES: usize = 64 * 1024;

#[derive(Debug, Clone)]
pub(crate) struct ProcessOutput {
    pub exit_code: i32,
    pub stdout: String,
    pub stderr: String,
    pub duration_ms: u64,
}

fn read_capped<R: Read + Send + 'static>(mut reader: R, limit: usize) -> thread::JoinHandle<String> {
    thread::spawn(move || {
        let mut buf = Vec::with_capacity(limit.min(8192));
        let mut chunk = [0u8; 4096];
        let mut truncated = false;
        loop {
            match reader.read(&mut chunk) {
                Ok(0) => break,
                Ok(n) => {
                    if buf.len() < limit {
                        let remain = limit - buf.len();
                        let take = n.min(remain);
                        buf.extend_from_slice(&chunk[..take]);
                        if n > take {
                            truncated = true;
                        }
                    } else {
                        truncated = true;
                    }
                }
                Err(_) => break,
            }
        }
        let mut s = String::from_utf8_lossy(&buf).into_owned();
        if truncated {
            s.push_str("\n…(output truncated)");
        }
        s
    })
}

pub(crate) fn run_command_with_timeout(
    mut cmd: Command,
    timeout: Duration,
    max_output_bytes: usize,
) -> Result<ProcessOutput, String> {
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);

    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let started = Instant::now();
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("无法启动外部命令：{e}"))?;

    let stdout_handle = child
        .stdout
        .take()
        .map(|r| read_capped(r, max_output_bytes));
    let stderr_handle = child
        .stderr
        .take()
        .map(|r| read_capped(r, max_output_bytes));

    let status = loop {
        match child.try_wait() {
            Ok(Some(st)) => break st,
            Ok(None) => {
                if started.elapsed() >= timeout {
                    let _ = child.kill();
                    let _ = child.wait();
                    if let Some(h) = stdout_handle {
                        let _ = h.join();
                    }
                    if let Some(h) = stderr_handle {
                        let _ = h.join();
                    }
                    return Err(format!("命令执行超时（超过 {} 秒）", timeout.as_secs()));
                }
                thread::sleep(Duration::from_millis(25));
            }
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("等待命令结束失败：{e}"));
            }
        }
    };

    let stdout = stdout_handle
        .and_then(|h| h.join().ok())
        .unwrap_or_default();
    let stderr = stderr_handle
        .and_then(|h| h.join().ok())
        .unwrap_or_default();

    Ok(ProcessOutput {
        exit_code: status.code().unwrap_or(-1),
        stdout,
        stderr,
        duration_ms: started.elapsed().as_millis() as u64,
    })
}

struct TempDirGuard {
    path: PathBuf,
}

impl TempDirGuard {
    fn create(prefix: &str) -> Result<Self, String> {
        let now_ms = chrono::Utc::now().timestamp_millis();
        let pid = std::process::id();
        let unique = format!("{prefix}-{pid}-{now_ms}-{}", rand_suffix());
        let path = std::env::temp_dir().join(unique);
        fs::create_dir_all(&path).map_err(|e| format!("无法创建临时目录：{e}"))?;
        Ok(Self { path })
    }
}

fn rand_suffix() -> u64 {
    use std::sync::atomic::{AtomicU64, Ordering};
    static SEQ: AtomicU64 = AtomicU64::new(1);
    SEQ.fetch_add(1, Ordering::Relaxed)
}

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.path);
    }
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PandocStatus {
    pub available: bool,
    pub path: Option<String>,
    pub version: Option<String>,
    pub source: String,
    pub error: Option<String>,
}

pub fn parse_pandoc_version(stdout: &str) -> Option<String> {
    let first = stdout.lines().next()?.trim();
    if first.is_empty() {
        return None;
    }
    let mut parts = first.split_whitespace();
    let head = parts.next()?.to_ascii_lowercase();
    if head != "pandoc" && head != "pandoc.exe" {
        return None;
    }
    let ver = parts.find(|part| part.chars().next().map(|c| c.is_ascii_digit()).unwrap_or(false))?;
    let cleaned = ver.trim_matches(|c: char| !c.is_ascii_alphanumeric() && c != '.' && c != '-');
    if cleaned.is_empty() {
        None
    } else {
        Some(cleaned.to_string())
    }
}

fn probe_pandoc_bin(bin: &str) -> Result<Option<String>, String> {
    let mut cmd = Command::new(bin);
    cmd.arg("--version");
    let out = run_command_with_timeout(cmd, Duration::from_secs(5), 8192)?;
    if out.exit_code != 0 {
        let detail = if !out.stderr.trim().is_empty() {
            out.stderr.trim()
        } else {
            out.stdout.trim()
        };
        return Err(format!("退出码 {}：{}", out.exit_code, detail));
    }
    Ok(parse_pandoc_version(&out.stdout))
}

fn common_pandoc_candidates() -> Vec<PathBuf> {
    let mut out = Vec::new();
    #[cfg(target_os = "windows")]
    {
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            out.push(PathBuf::from(local).join("Pandoc").join("pandoc.exe"));
        }
        if let Ok(pf) = std::env::var("ProgramFiles") {
            out.push(PathBuf::from(pf).join("Pandoc").join("pandoc.exe"));
        }
        if let Ok(pf86) = std::env::var("ProgramFiles(x86)") {
            out.push(PathBuf::from(pf86).join("Pandoc").join("pandoc.exe"));
        }
        if let Ok(home) = std::env::var("USERPROFILE") {
            out.push(PathBuf::from(home).join("scoop").join("shims").join("pandoc.exe"));
        }
        out.push(PathBuf::from(r"C:\ProgramData\chocolatey\bin\pandoc.exe"));
    }
    #[cfg(not(target_os = "windows"))]
    {
        out.push(PathBuf::from("/usr/local/bin/pandoc"));
        out.push(PathBuf::from("/opt/homebrew/bin/pandoc"));
        out.push(PathBuf::from("/usr/bin/pandoc"));
    }
    out
}

pub fn detect_pandoc(custom_path: Option<&str>) -> PandocStatus {
    if let Some(custom) = custom_path.map(|s| s.trim()).filter(|s| !s.is_empty()) {
        return match probe_pandoc_bin(custom) {
            Ok(version) => PandocStatus {
                available: true,
                path: Some(custom.to_string()),
                version,
                source: "custom".to_string(),
                error: None,
            },
            Err(err) => PandocStatus {
                available: false,
                path: Some(custom.to_string()),
                version: None,
                source: "custom".to_string(),
                error: Some(format!("自定义 Pandoc 路径不可用：{err}")),
            },
        };
    }

    if let Ok(version) = probe_pandoc_bin("pandoc") {
        return PandocStatus {
            available: true,
            path: Some("pandoc".to_string()),
            version,
            source: "path".to_string(),
            error: None,
        };
    }

    for candidate in common_pandoc_candidates() {
        if candidate.is_file() {
            let p = candidate.to_string_lossy().to_string();
            if let Ok(version) = probe_pandoc_bin(&p) {
                return PandocStatus {
                    available: true,
                    path: Some(p),
                    version,
                    source: "common".to_string(),
                    error: None,
                };
            }
        }
    }

    PandocStatus {
        available: false,
        path: None,
        version: None,
        source: "missing".to_string(),
        error: Some("未在系统 PATH 或常见安装目录检测到 Pandoc".to_string()),
    }
}

pub fn reader_for_extension(ext: &str) -> Result<&'static str, String> {
    let clean = ext.trim().trim_start_matches('.').to_ascii_lowercase();
    match clean.as_str() {
        "docx" => Ok("docx"),
        "epub" => Ok("epub"),
        "tex" | "latex" => Ok("latex"),
        "rst" => Ok("rst"),
        "odt" => Ok("odt"),
        "rtf" => Ok("rtf"),
        "html" | "htm" => Ok("html"),
        "org" => Ok("org"),
        "textile" => Ok("textile"),
        _ => Err(format!("不支持使用 Pandoc 导入的文件格式：.{clean}")),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PandocImportRequest {
    pub source_path: String,
    pub pandoc_path: Option<String>,
    pub media_dir: Option<String>,
    pub save_as_path: Option<String>,
    #[serde(default)]
    pub persist_media: Option<bool>,
    pub extra_args: Option<Vec<String>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PandocImportResult {
    pub markdown: String,
    pub source_path: String,
    pub suggested_name: String,
    pub saved_path: Option<String>,
    pub media_dir: Option<String>,
    pub media_count: usize,
    pub warnings: Vec<String>,
}

fn collect_files_recursive(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect_files_recursive(&path, out);
        } else if path.is_file() {
            out.push(path);
        }
    }
}

fn encode_md_path(rel: &str) -> String {
    rel.replace('\\', "/")
        .split('/')
        .map(|seg| seg.replace(' ', "%20"))
        .collect::<Vec<_>>()
        .join("/")
}

/// 将 Markdown 中指向临时提取目录（`tmp_media`）的媒体路径重写为相对路径 `<assets_folder>/<rel>`。
pub fn rewrite_extracted_media_paths(
    markdown: &str,
    tmp_media: &Path,
    assets_folder_name: &str,
) -> String {
    let tmp_str = tmp_media.to_string_lossy().to_string();
    let tmp_slash = tmp_str.replace('\\', "/");
    let tmp_trimmed_bs = tmp_str.trim_end_matches(['\\', '/']).to_string();
    let tmp_trimmed_sl = tmp_slash.trim_end_matches('/').to_string();
    let assets_clean = encode_md_path(assets_folder_name.trim_matches(['\\', '/']));

    let mut out = markdown.to_string();
    // 优先替换带 media/ 子目录的形式（Pandoc 常见结构），再替换根路径。
    let candidates = [
        format!("{tmp_trimmed_sl}/media/"),
        format!("{tmp_trimmed_bs}\\media\\"),
        format!("{tmp_trimmed_bs}/media/"),
        format!("{tmp_trimmed_sl}/"),
        format!("{tmp_trimmed_bs}\\"),
        format!("{tmp_trimmed_bs}/"),
    ];
    for prefix in candidates {
        if out.contains(&prefix) {
            out = out.replace(&prefix, &format!("{assets_clean}/"));
        }
    }
    // 兜底：把已重写的 assets 路径中的反斜杠与空格规范化
    let needle = format!("{assets_clean}/");
    if out.contains(&needle) {
        let mut rebuilt = String::with_capacity(out.len());
        let mut rest = out.as_str();
        while let Some(idx) = rest.find(&needle) {
            rebuilt.push_str(&rest[..idx]);
            rebuilt.push_str(&needle);
            let after = &rest[idx + needle.len()..];
            let end = after
                .find(|c: char| c == ')' || c == '"' || c == '\'' || c == '>' || c == '\n' || c == '\r')
                .unwrap_or(after.len());
            let tail = &after[..end];
            // 仅当末尾不是明显的 Markdown 图片 title（含 "）时编码空格
            rebuilt.push_str(&encode_md_path(tail.trim_end()));
            rest = &after[end..];
        }
        rebuilt.push_str(rest);
        out = rebuilt;
    }
    out
}

fn copy_extracted_media(tmp_media: &Path, dest_dir: &Path) -> Result<usize, String> {
    let mut files = Vec::new();
    collect_files_recursive(tmp_media, &mut files);
    if files.is_empty() {
        return Ok(0);
    }
    let strip_root = if tmp_media.join("media").is_dir() && files.iter().all(|p| p.starts_with(tmp_media.join("media"))) {
        tmp_media.join("media")
    } else {
        tmp_media.to_path_buf()
    };
    fs::create_dir_all(dest_dir).map_err(|e| format!("无法创建资源目录：{e}"))?;
    let mut count = 0usize;
    for src in files {
        let rel = src
            .strip_prefix(&strip_root)
            .unwrap_or(src.as_path());
        let dst = dest_dir.join(rel);
        if let Some(parent) = dst.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("无法创建资源子目录：{e}"))?;
        }
        fs::copy(&src, &dst).map_err(|e| format!("复制媒体文件失败：{e}"))?;
        count += 1;
    }
    Ok(count)
}

pub fn import_document(req: PandocImportRequest) -> Result<PandocImportResult, String> {
    let source = PathBuf::from(req.source_path.trim());
    if !source.is_file() {
        return Err(format!("找不到要导入的文件：{}", req.source_path));
    }
    let ext = source
        .extension()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();
    let reader = reader_for_extension(&ext)?;

    let status = detect_pandoc(req.pandoc_path.as_deref());
    let Some(bin) = status.path.filter(|_| status.available) else {
        return Err(status
            .error
            .unwrap_or_else(|| "未检测到 Pandoc，请先安装或配置路径".to_string()));
    };

    let stem = req
        .save_as_path
        .as_deref()
        .and_then(|p| Path::new(p).file_stem())
        .or_else(|| source.file_stem())
        .map(|s| s.to_string_lossy().to_string())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "imported".to_string());

    let suggested_name = source
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "imported".to_string());

    let guard = TempDirGuard::create("plume-pandoc-import")?;
    let tmp_media = guard.path.join("media_extract");
    let tmp_out = guard.path.join("output.md");

    let mut cmd = Command::new(&bin);
    cmd.args(["-f", reader, "-t", "gfm", "--wrap=none"]);
    cmd.arg(format!("--extract-media={}", tmp_media.to_string_lossy()));
    if let Some(extra) = &req.extra_args {
        for arg in extra {
            if !arg.trim().is_empty() {
                cmd.arg(arg);
            }
        }
    }
    cmd.arg("-o").arg(&tmp_out).arg(&source);

    let out = run_command_with_timeout(cmd, Duration::from_secs(60), MAX_PROCESS_OUTPUT_BYTES)?;
    if out.exit_code != 0 {
        let detail = if !out.stderr.trim().is_empty() {
            out.stderr.trim()
        } else {
            out.stdout.trim()
        };
        return Err(format!("Pandoc 导入失败（退出码 {}）：{detail}", out.exit_code));
    }

    let mut markdown =
        fs::read_to_string(&tmp_out).map_err(|e| format!("读取转换结果失败：{e}"))?;

    let mut warnings = Vec::new();
    if !out.stderr.trim().is_empty() {
        for line in out.stderr.lines() {
            let trimmed = line.trim();
            if !trimmed.is_empty() {
                warnings.push(trimmed.to_string());
            }
        }
    }

    let mut media_count = 0usize;
    let mut final_media_dir: Option<String> = None;

    let mut extracted_files = Vec::new();
    if tmp_media.is_dir() {
        collect_files_recursive(&tmp_media, &mut extracted_files);
    }

    if !extracted_files.is_empty() {
        let assets_folder_name = format!("{stem}.assets");
        let explicit_media = req
            .media_dir
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let explicit_save = req
            .save_as_path
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let should_persist =
            explicit_media.is_some() || explicit_save.is_some() || req.persist_media == Some(true);

        if should_persist {
            let dest_dir = if let Some(explicit) = explicit_media {
                PathBuf::from(explicit)
            } else if let Some(save_path) = explicit_save {
                Path::new(save_path)
                    .parent()
                    .map(|p| p.join(&assets_folder_name))
                    .unwrap_or_else(|| PathBuf::from(&assets_folder_name))
            } else {
                source
                    .parent()
                    .map(|p| p.join(&assets_folder_name))
                    .unwrap_or_else(|| PathBuf::from(&assets_folder_name))
            };

            let link_prefix = dest_dir
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or(assets_folder_name);

            media_count = copy_extracted_media(&tmp_media, &dest_dir)?;
            markdown = rewrite_extracted_media_paths(&markdown, &tmp_media, &link_prefix);
            final_media_dir = Some(dest_dir.to_string_lossy().to_string());
        } else {
            media_count = extracted_files.len();
        }
    }

    let mut saved_path: Option<String> = None;
    if let Some(save_as) = req
        .save_as_path
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let target = Path::new(save_as);
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("无法创建目标目录：{e}"))?;
        }
        let written = write_bytes_atomic(save_as, markdown.as_bytes())
            .map_err(|e: AnyErr| e.to_string())?;
        saved_path = Some(written);
    }

    Ok(PandocImportResult {
        markdown,
        source_path: req.source_path,
        suggested_name,
        saved_path,
        media_dir: final_media_dir,
        media_count,
        warnings,
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PandocExportRequest {
    pub pandoc_path: Option<String>,
    pub markdown: String,
    pub source_path: Option<String>,
    pub doc_dir: Option<String>,
    pub output_path: String,
    pub format: Option<String>,
    #[serde(default)]
    pub extra_args: Vec<String>,
    pub template_path: Option<String>,
    pub timeout_secs: Option<u64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PandocExportResult {
    pub output_path: String,
    pub stdout: String,
    pub stderr: String,
    pub duration_ms: u64,
}

pub fn export_with_pandoc(req: PandocExportRequest) -> Result<PandocExportResult, String> {
    let output_str = req.output_path.trim();
    if output_str.is_empty() {
        return Err("导出目标路径不能为空".to_string());
    }
    let output_path = PathBuf::from(output_str);
    if let Some(parent) = output_path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).map_err(|e| format!("无法创建输出目录：{e}"))?;
        }
    }

    let status = detect_pandoc(req.pandoc_path.as_deref());
    let Some(bin) = status.path.filter(|_| status.available) else {
        return Err(status
            .error
            .unwrap_or_else(|| "未检测到 Pandoc，请先安装或配置路径".to_string()));
    };

    let guard = TempDirGuard::create("plume-pandoc-export")?;
    let tmp_in = guard.path.join("input.md");
    fs::write(&tmp_in, req.markdown.as_bytes()).map_err(|e| format!("写入临时文档失败：{e}"))?;

    let mut cmd = Command::new(&bin);
    cmd.args([
        "-f",
        "markdown+tex_math_dollars+pipe_tables+strikeout+task_lists+footnotes",
    ]);

    let fmt = req
        .format
        .as_deref()
        .map(str::trim)
        .unwrap_or("")
        .to_ascii_lowercase();
    if !fmt.is_empty() && fmt != "custom" && fmt != "pdf" {
        cmd.args(["-t", &fmt]);
    }

    let resolved_doc_dir = req
        .doc_dir
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .or_else(|| {
            req.source_path
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .and_then(|s| Path::new(s).parent())
                .map(|p| p.to_string_lossy().to_string())
        });

    if let Some(dir) = resolved_doc_dir.as_deref() {
        let p = Path::new(dir);
        if p.is_dir() {
            cmd.current_dir(p);
            cmd.arg(format!("--resource-path={dir}"));
        }
    }

    if let Some(tpl) = req
        .template_path
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let out_ext = output_path
            .extension()
            .map(|e| e.to_string_lossy().to_ascii_lowercase())
            .unwrap_or_default();
        let is_ref_doc = matches!(fmt.as_str(), "docx" | "odt" | "pptx")
            || matches!(out_ext.as_str(), "docx" | "odt" | "pptx");
        if is_ref_doc {
            cmd.arg(format!("--reference-doc={tpl}"));
        } else {
            cmd.arg(format!("--template={tpl}"));
        }
    }

    for arg in &req.extra_args {
        if !arg.is_empty() {
            cmd.arg(arg);
        }
    }

    cmd.arg("-o").arg(&output_path).arg(&tmp_in);

    let timeout_secs = req.timeout_secs.unwrap_or(60).clamp(5, 300);
    let out = run_command_with_timeout(
        cmd,
        Duration::from_secs(timeout_secs),
        MAX_PROCESS_OUTPUT_BYTES,
    )?;
    if out.exit_code != 0 {
        let detail = if !out.stderr.trim().is_empty() {
            out.stderr.trim()
        } else {
            out.stdout.trim()
        };
        return Err(format!("Pandoc 导出失败（退出码 {}）：{detail}", out.exit_code));
    }

    Ok(PandocExportResult {
        output_path: output_str.to_string(),
        stdout: out.stdout,
        stderr: out.stderr,
        duration_ms: out.duration_ms,
    })
}

pub async fn pick_import_file(app: &AppHandle) -> Option<String> {
    let (tx, rx) = std::sync::mpsc::channel();
    app.dialog()
        .file()
        .set_title("选择要导入的文档（Pandoc）")
        .add_filter(
            "可导入文档",
            &[
                "docx", "epub", "tex", "latex", "rst", "odt", "rtf", "html", "htm", "org",
                "textile",
            ],
        )
        .add_filter("Word 文档", &["docx"])
        .add_filter("EPUB 电子书", &["epub"])
        .add_filter("LaTeX / reStructuredText", &["tex", "latex", "rst"])
        .pick_file(move |f| {
            let _ = tx.send(f.and_then(|f| f.into_path().ok()));
        });
    tauri::async_runtime::spawn_blocking(move || {
        rx.recv()
            .ok()
            .flatten()
            .map(|p| p.to_string_lossy().to_string())
    })
    .await
    .ok()
    .flatten()
}

pub async fn pick_pandoc_binary(app: &AppHandle) -> Option<String> {
    let (tx, rx) = std::sync::mpsc::channel();
    let mut builder = app.dialog().file().set_title("选择 Pandoc 可执行文件");
    #[cfg(target_os = "windows")]
    {
        builder = builder.add_filter("可执行文件", &["exe"]);
    }
    builder.pick_file(move |f| {
        let _ = tx.send(f.and_then(|f| f.into_path().ok()));
    });
    tauri::async_runtime::spawn_blocking(move || {
        rx.recv()
            .ok()
            .flatten()
            .map(|p| p.to_string_lossy().to_string())
    })
    .await
    .ok()
    .flatten()
}

pub async fn pick_template_file(app: &AppHandle) -> Option<String> {
    let (tx, rx) = std::sync::mpsc::channel();
    app.dialog()
        .file()
        .set_title("选择导出模板或参考样式文件")
        .add_filter(
            "模板 / 样式文件",
            &["docx", "tex", "html", "css", "odt", "pptx", "lua", "csl"],
        )
        .pick_file(move |f| {
            let _ = tx.send(f.and_then(|f| f.into_path().ok()));
        });
    tauri::async_runtime::spawn_blocking(move || {
        rx.recv()
            .ok()
            .flatten()
            .map(|p| p.to_string_lossy().to_string())
    })
    .await
    .ok()
    .flatten()
}

pub async fn pick_save_path(
    app: &AppHandle,
    title: &str,
    filter_name: &str,
    ext: &str,
    suggest: &str,
    default_dir: Option<&str>,
) -> Option<String> {
    let (tx, rx) = std::sync::mpsc::channel();
    let mut builder = app
        .dialog()
        .file()
        .set_title(title)
        .set_file_name(suggest);
    let clean_ext = ext.trim().trim_start_matches('.');
    if !clean_ext.is_empty() {
        builder = builder.add_filter(filter_name, &[clean_ext]);
    }
    if let Some(dir) = default_dir.map(str::trim).filter(|s| !s.is_empty()) {
        let p = Path::new(dir);
        if p.is_dir() {
            builder = builder.set_directory(p);
        }
    }
    builder.save_file(move |f| {
        let _ = tx.send(f.and_then(|f| f.into_path().ok()));
    });
    tauri::async_runtime::spawn_blocking(move || {
        rx.recv()
            .ok()
            .flatten()
            .map(|p| p.to_string_lossy().to_string())
    })
    .await
    .ok()
    .flatten()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_pandoc_version_variants() {
        assert_eq!(parse_pandoc_version("pandoc 3.6.2\nFeatures: +server"), Some("3.6.2".into()));
        assert_eq!(parse_pandoc_version("pandoc.exe 3.1.11\r\nCompiled with"), Some("3.1.11".into()));
        assert_eq!(parse_pandoc_version("not pandoc 1.2.3"), None);
        assert_eq!(parse_pandoc_version(""), None);
    }

    #[test]
    fn reader_for_extension_maps_supported_formats() {
        assert_eq!(reader_for_extension("docx").unwrap(), "docx");
        assert_eq!(reader_for_extension(".EPUB").unwrap(), "epub");
        assert_eq!(reader_for_extension("tex").unwrap(), "latex");
        assert_eq!(reader_for_extension("latex").unwrap(), "latex");
        assert_eq!(reader_for_extension("rst").unwrap(), "rst");
        assert_eq!(reader_for_extension("odt").unwrap(), "odt");
        assert_eq!(reader_for_extension("rtf").unwrap(), "rtf");
        assert_eq!(reader_for_extension("html").unwrap(), "html");
        assert_eq!(reader_for_extension("htm").unwrap(), "html");
        assert!(reader_for_extension("exe").is_err());
        assert!(reader_for_extension("md").is_err());
    }

    #[test]
    fn rewrite_extracted_media_paths_normalizes_slashes_and_spaces() {
        let tmp = Path::new(r"C:\Temp\plume-pandoc-import-1\media_extract");
        let md = concat!(
            "![a](C:\\Temp\\plume-pandoc-import-1\\media_extract\\media\\fig 1.png)\n",
            "![b](C:/Temp/plume-pandoc-import-1/media_extract/media/sub/fig2.jpg)\n",
            "<img src=\"C:\\Temp\\plume-pandoc-import-1\\media_extract\\img 3.svg\" />\n",
        );
        let rewritten = rewrite_extracted_media_paths(md, tmp, "my doc.assets");
        assert!(rewritten.contains("![a](my%20doc.assets/fig%201.png)"), "{rewritten}");
        assert!(rewritten.contains("![b](my%20doc.assets/sub/fig2.jpg)"), "{rewritten}");
        assert!(rewritten.contains("src=\"my%20doc.assets/img%203.svg\""), "{rewritten}");
    }

    #[test]
    fn run_command_with_timeout_handles_success_and_timeout() {
        #[cfg(target_os = "windows")]
        let ok_cmd = {
            let mut c = Command::new("cmd");
            c.args(["/C", "echo ok"]);
            c
        };
        #[cfg(not(target_os = "windows"))]
        let ok_cmd = {
            let mut c = Command::new("sh");
            c.args(["-c", "echo ok"]);
            c
        };
        let out = run_command_with_timeout(ok_cmd, Duration::from_secs(5), 4096).unwrap();
        assert_eq!(out.exit_code, 0);
        assert!(out.stdout.trim().contains("ok"));

        #[cfg(target_os = "windows")]
        let slow_cmd = {
            let mut c = Command::new("cmd");
            c.args(["/C", "ping -n 6 127.0.0.1 >nul"]);
            c
        };
        #[cfg(not(target_os = "windows"))]
        let slow_cmd = {
            let mut c = Command::new("sh");
            c.args(["-c", "sleep 5"]);
            c
        };
        let err = run_command_with_timeout(slow_cmd, Duration::from_millis(300), 4096).unwrap_err();
        assert!(err.contains("超时"), "unexpected err: {err}");
    }
}
