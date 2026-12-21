//! 导出：HTML（内嵌图片与 KaTeX 字体）、DOCX / LaTeX / EPUB 等文件落盘。
//! PDF / PNG 走 webview_print（WebView2 打印链路）。

use crate::fs_ops::AnyErr;
use base64::Engine;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::OnceLock;
use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;

fn pstr(p: &Path) -> String {
    p.to_string_lossy().to_string()
}

/// KaTeX 字体：打包后在 resource_dir/fonts，开发时回退到项目 public/fonts。
pub fn fonts_dir(app: &AppHandle) -> Option<PathBuf> {
    use tauri::Manager;
    if let Ok(dir) = app.path().resource_dir() {
        let candidate = dir.join("fonts");
        if candidate.is_dir() {
            return Some(candidate);
        }
    }
    let dev = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()?
        .join("public")
        .join("fonts");
    dev.is_dir().then_some(dev)
}

const MAX_EMBED_IMAGE: u64 = 20 * 1024 * 1024;
const EMBED_IMAGE_EXTS: [&str; 9] = ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico", "avif"];

fn is_embeddable_image(path: &Path) -> bool {
    let ext = path
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();
    EMBED_IMAGE_EXTS.contains(&ext.as_str())
}

fn unescape_html_attr(s: &str) -> String {
    s.replace("&amp;", "&")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
}

fn mime_of(path: &Path) -> &'static str {
    match path
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .as_deref()
    {
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("svg") => "image/svg+xml",
        Some("bmp") => "image/bmp",
        Some("ico") => "image/x-icon",
        Some("avif") => "image/avif",
        _ => "image/png",
    }
}

fn normalize_file_ref(raw: &str) -> Option<PathBuf> {
    let unescaped = unescape_html_attr(raw);
    let clean = unescaped.split(['?', '#']).next().unwrap_or("");
    if clean.is_empty() {
        return None;
    }
    let lower = clean.to_ascii_lowercase();
    for prefix in ["http://asset.localhost/", "https://asset.localhost/", "asset://localhost/"] {
        if lower.starts_with(prefix) {
            let rest = &clean[prefix.len()..];
            let mut decoded = percent_decode(rest).replace('/', "\\");
            if decoded.starts_with('\\') && decoded.as_bytes().get(2) == Some(&b':') {
                decoded.remove(0);
            }
            return Some(PathBuf::from(decoded));
        }
    }
    if lower.starts_with("file://") {
        let mut p = percent_decode(&clean[7..]).replace('/', "\\");
        if p.len() > 2 && p.starts_with('\\') && p.as_bytes().get(2) == Some(&b':') {
            p.remove(0);
        }
        return Some(PathBuf::from(p));
    }
    if lower.starts_with("data:") || lower.starts_with("http:") || lower.starts_with("https:") {
        return None;
    }
    let decoded = percent_decode(clean);
    if decoded.starts_with('/') && decoded.as_bytes().get(2) == Some(&b':') {
        return Some(PathBuf::from(decoded[1..].replace('/', "\\")));
    }
    if Path::new(&decoded).is_absolute() {
        return Some(PathBuf::from(decoded.replace('/', "\\")));
    }
    Some(PathBuf::from(decoded))
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(v) = u8::from_str_radix(std::str::from_utf8(&bytes[i + 1..i + 3]).unwrap_or(""), 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn font_url_regex() -> &'static regex::Regex {
    static RE: OnceLock<regex::Regex> = OnceLock::new();
    RE.get_or_init(|| {
        regex::Regex::new(r#"url\(['"]?(?:[^)'"]*?/)?fonts/([^)'"]+?\.woff2)['"]?\)"#).unwrap()
    })
}

fn img_src_regex() -> &'static regex::Regex {
    static RE: OnceLock<regex::Regex> = OnceLock::new();
    RE.get_or_init(|| regex::Regex::new(r#"(<img\b[^>]*?\bsrc\s*=\s*)(["'])([^"']+)(["'])"#).unwrap())
}

/// 导出页自包含：本地图片与 KaTeX woff2 一律内嵌成 data URI。
pub fn materialize_html(html: &str, doc_dir: Option<&str>, fonts: Option<&Path>) -> String {
    let mut out = html.to_string();

    // KaTeX 字体：仅当文档确实包含 KaTeX 渲染结果（或测试纯 CSS 片段）时才内嵌，
    // 避免纯文本文档被塞入 ~500KB+ 无用字体。
    let needs_katex_fonts = !out.contains("<html") || out.contains("class=\"katex\"") || out.contains("katex-display");
    if needs_katex_fonts {
        if let Some(font_dir) = fonts {
            out = font_url_regex()
                .replace_all(&out, |caps: &regex::Captures| {
                    let name = caps
                        .get(1)
                        .map(|m| m.as_str().to_string())
                        .unwrap_or_default();
                    let rel = Path::new(&name);
                    if name.is_empty()
                        || rel.is_absolute()
                        || rel.components().any(|c| !matches!(c, Component::Normal(_)))
                    {
                        return caps[0].to_string();
                    }
                    let file = font_dir.join(rel);
                    match fs::read(&file) {
                        Ok(bytes) => format!(
                            "url(data:font/woff2;base64,{})",
                            base64::engine::general_purpose::STANDARD.encode(bytes)
                        ),
                        Err(_) => caps[0].to_string(),
                    }
                })
                .into_owned();
        }
    }

    // 图片 src：仅允许内嵌常见图片扩展名且 <=20MiB 的本地文件，防止读取任意敏感文件。
    out = img_src_regex()
        .replace_all(&out, |caps: &regex::Captures| {
            let whole = caps[0].to_string();
            let prefix = &caps[1];
            let raw = &caps[3];
            let Some(mut file) = normalize_file_ref(raw) else {
                return whole;
            };
            if !file.is_absolute() {
                let Some(dir) = doc_dir else { return whole };
                if file.components().any(|c| matches!(c, Component::ParentDir)) {
                    return whole;
                }
                file = PathBuf::from(dir).join(file);
            }
            if !is_embeddable_image(&file) {
                return whole;
            }
            let Ok(meta) = fs::metadata(&file) else {
                return whole;
            };
            if !meta.is_file() || meta.len() > MAX_EMBED_IMAGE {
                return whole;
            }
            match fs::read(&file) {
                Ok(bytes) => format!(
                    "{}\"data:{};base64,{}\"",
                    prefix,
                    mime_of(&file),
                    base64::engine::general_purpose::STANDARD.encode(bytes)
                ),
                Err(_) => whole,
            }
        })
        .into_owned();
    out
}

/// 异步保存对话框：插件回调式 API + 线程池接收，任何线程调用都不阻塞 UI 主线程。
/// （blocking_save_file 在同步命令里会模态占用主线程，是导出"卡死"的土壤。）
pub(crate) async fn save_dialog(
    app: &AppHandle,
    title: &str,
    filter_name: &str,
    ext: &str,
    suggest: &str,
) -> Option<PathBuf> {
    let (tx, rx) = std::sync::mpsc::channel();
    app.dialog()
        .file()
        .set_title(title)
        .add_filter(filter_name, &[ext])
        .set_file_name(suggest)
        .save_file(move |f| {
            let _ = tx.send(f.and_then(|f| f.into_path().ok()));
        });
    tauri::async_runtime::spawn_blocking(move || rx.recv().ok().flatten())
        .await
        .ok()
        .flatten()
}

pub async fn export_html_file(
    app: &AppHandle,
    html: &str,
    s: &str,
    doc_dir: Option<&str>,
    out_path: Option<&str>,
) -> Result<String, AnyErr> {
    let path = if let Some(explicit) = out_path.map(str::trim).filter(|p| !p.is_empty()) {
        PathBuf::from(explicit)
    } else {
        let Some(picked) = save_dialog(app, "导出为 HTML", "HTML 文档", "html", s).await else {
            return Err("已取消".into());
        };
        picked
    };
    let fonts = fonts_dir(app);
    let html_owned = html.to_string();
    let doc_dir_owned = doc_dir.map(|d| d.to_string());
    tauri::async_runtime::spawn_blocking(move || -> Result<String, AnyErr> {
        if let Some(parent) = path.parent() {
            if !parent.as_os_str().is_empty() {
                fs::create_dir_all(parent)?;
            }
        }
        let out = materialize_html(&html_owned, doc_dir_owned.as_deref(), fonts.as_deref());
        fs::write(&path, out)?;
        Ok(pstr(&path))
    })
    .await
    .map_err(|e| -> AnyErr { e.to_string().into() })?
}

pub async fn export_docx_file(
    app: &AppHandle,
    bytes: &[u8],
    s: &str,
    out_path: Option<&str>,
) -> Result<String, AnyErr> {
    let path = if let Some(explicit) = out_path.map(str::trim).filter(|p| !p.is_empty()) {
        PathBuf::from(explicit)
    } else {
        let Some(picked) = save_dialog(app, "导出为 Word", "Word 文档", "docx", s).await else {
            return Err("已取消".into());
        };
        picked
    };
    let data = bytes.to_vec();
    tauri::async_runtime::spawn_blocking(move || -> Result<String, AnyErr> {
        if let Some(parent) = path.parent() {
            if !parent.as_os_str().is_empty() {
                fs::create_dir_all(parent)?;
            }
        }
        fs::write(&path, data)?;
        Ok(pstr(&path))
    })
    .await
    .map_err(|e| -> AnyErr { e.to_string().into() })?
}

#[derive(serde::Deserialize)]
pub struct ExportFilePayload {
    pub bytes: Option<Vec<u8>>,
    pub html: Option<String>,
    pub s: String,
    pub doc_dir: Option<String>,
    pub kind: String,
    /// 自定义扩展名（如设置备份的 json）；不传时沿用 epub/tex 的旧规则。
    #[serde(default)]
    pub ext: Option<String>,
    /// 指定直写路径（自定义导出预设命中 outputPattern 时跳过保存对话框）。
    #[serde(default)]
    pub out_path: Option<String>,
}

pub async fn export_generic_file(app: &AppHandle, payload: ExportFilePayload) -> Result<String, AnyErr> {
    let path = if let Some(explicit) = payload
        .out_path
        .as_deref()
        .map(str::trim)
        .filter(|p| !p.is_empty())
    {
        PathBuf::from(explicit)
    } else {
        let fallback = if payload.kind == "epub" { "epub" } else { "tex" };
        let ext = payload.ext.as_deref().unwrap_or(fallback);
        let Some(picked) = save_dialog(app, "导出", &payload.kind, ext, &payload.s).await else {
            return Err("已取消".into());
        };
        picked
    };
    let fonts = fonts_dir(app);
    tauri::async_runtime::spawn_blocking(move || -> Result<String, AnyErr> {
        if let Some(parent) = path.parent() {
            if !parent.as_os_str().is_empty() {
                fs::create_dir_all(parent)?;
            }
        }
        if let Some(bytes) = payload.bytes {
            fs::write(&path, bytes)?;
        } else {
            let html = payload.html.unwrap_or_default();
            fs::write(&path, materialize_html(&html, payload.doc_dir.as_deref(), fonts.as_deref()))?;
        }
        Ok(pstr(&path))
    })
    .await
    .map_err(|e| -> AnyErr { e.to_string().into() })?
}

#[cfg(test)]
mod tests {
    use super::*;

    // 回归：字体 url 正则曾含反向引用（Rust regex 不支持），解析即 panic，
    // 配合 panic=abort 表现为点导出直接闪退。这里覆盖四种引号/路径写法。
    #[test]
    fn katex_font_urls_embed_as_data_uri() {
        let dir = std::env::temp_dir().join(format!("plume-export-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("KaTeX_Test-Regular.woff2"), b"fake-woff2").unwrap();
        let css = concat!(
            "a{src:url(fonts/KaTeX_Test-Regular.woff2) format(\"woff2\");}",
            "b{src:url(\"fonts/KaTeX_Test-Regular.woff2\");}",
            "c{src:url('../fonts/KaTeX_Test-Regular.woff2');}",
            "d{src:url(/fonts/KaTeX_Test-Regular.woff2);}",
            "e{src:url(fonts/../secret.woff2);}",
        );
        let out = materialize_html(css, None, Some(&dir));
        assert_eq!(out.matches("data:font/woff2;base64,").count(), 4);
        assert!(out.contains("fonts/../secret.woff2"));
        assert!(!out.contains("fonts/KaTeX_Test"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn materialize_html_blocks_non_image_and_parent_traversal() {
        let dir = std::env::temp_dir().join(format!("plume-export-sec-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("secret.txt"), b"top-secret").unwrap();
        fs::write(dir.join("a&b.png"), b"\x89PNG\r\n\x1a\n").unwrap();
        let html = r#"<html><body><img src="secret.txt"><img src="../secret.png"><img src="a&amp;b.png"></body></html>"#;
        let out = materialize_html(html, Some(&pstr(&dir)), None);
        assert!(out.contains(r#"src="secret.txt""#), "非图片扩展名不应被内联");
        assert!(out.contains(r#"src="../secret.png""#), "含 .. 相对路径不应被内联");
        assert!(out.contains("data:image/png;base64,"), "含 &amp; 的合法本地图片应被正常内联");
        let _ = fs::remove_dir_all(&dir);
    }
}
