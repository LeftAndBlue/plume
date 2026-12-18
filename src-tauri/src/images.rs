//! 图片落盘：粘贴/拖入图片、相对路径素材归集、文档移动时素材跟随、图片删除。
//! 策略与原 Electron 版一致：默认存到文档同级的 assets/，可配置其它相对目录。

use crate::fs_ops::AnyErr;
use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

static IMAGE_SEQ: AtomicU64 = AtomicU64::new(0);
const IMAGE_EXTS: [&str; 6] = ["png", "jpg", "jpeg", "gif", "webp", "svg"];
const MAX_IMAGE: usize = 20 * 1024 * 1024;
const DEFAULT_IMAGE_FOLDER: &str = "assets";

#[derive(Serialize)]
pub struct SavedImage {
    pub abs: String,
    pub rel: String,
    pub doc_dir: String,
}

fn pstr(p: &Path) -> String {
    p.to_string_lossy().to_string()
}

fn safe_image_folder(folder: Option<&str>) -> String {
    let raw = folder.unwrap_or(DEFAULT_IMAGE_FOLDER).trim();
    let clean = raw.trim_matches(['/', '\\']);
    if clean.is_empty()
        || clean == "."
        || clean == ".."
        || clean.split(['/', '\\']).any(|seg| seg == "..")
        || Path::new(clean).is_absolute()
        || clean.contains(':')
    {
        DEFAULT_IMAGE_FOLDER.to_string()
    } else {
        clean.to_string()
    }
}

fn lexically_clean_path(p: &Path) -> Option<PathBuf> {
    use std::path::Component;
    let mut stack: Vec<std::ffi::OsString> = Vec::new();
    for comp in p.components() {
        match comp {
            Component::Prefix(prefix) => stack.push(prefix.as_os_str().to_os_string()),
            Component::RootDir => stack.push(std::ffi::OsString::from(std::path::MAIN_SEPARATOR_STR)),
            Component::CurDir => {}
            Component::ParentDir => {
                if stack.is_empty() {
                    return None;
                }
                let last = stack.last()?;
                let last_s = last.to_string_lossy();
                if last_s == std::path::MAIN_SEPARATOR_STR || last_s.ends_with(':') {
                    return None;
                }
                stack.pop();
            }
            Component::Normal(s) => stack.push(s.to_os_string()),
        }
    }
    let mut out = PathBuf::new();
    for item in stack {
        out.push(item);
    }
    Some(out)
}

/// 解析最终图片存储目录：默认与 `safe_image_folder` 一致禁止 `..`；
/// 当用户传入 `root_dir` 且文档位于工作区根内时，允许在工作区边界内解析 `../assets` 等相对目录。
pub fn resolve_image_dir(doc_dir: &Path, folder: Option<&str>, root_dir: Option<&Path>) -> PathBuf {
    let raw = folder.unwrap_or(DEFAULT_IMAGE_FOLDER).trim();
    let clean = raw.trim_end_matches(['/', '\\']);
    if let Some(root) = root_dir.filter(|r| r.is_absolute() && !has_parent_dir(r)) {
        if !clean.is_empty()
            && !clean.starts_with(['/', '\\'])
            && !clean.contains(':')
            && !Path::new(clean).is_absolute()
            && clean.split(['/', '\\']).any(|seg| seg == "..")
            && inside_fs_path(root, doc_dir)
        {
            if let Some(candidate) = lexically_clean_path(&doc_dir.join(clean)) {
                if inside_fs_path(root, &candidate) && candidate != doc_dir {
                    return candidate;
                }
            }
        }
    }
    doc_dir.join(safe_image_folder(folder))
}

fn unique_dest(dir: &Path, base: &str, ext: &str) -> PathBuf {
    let mut dest = dir.join(format!("{base}.{ext}"));
    let mut n = 1;
    while dest.exists() {
        dest = dir.join(format!("{base}-{n}.{ext}"));
        n += 1;
    }
    dest
}

fn norm(s: &str) -> String {
    let n = s.replace('/', "\\").to_lowercase();
    let trimmed = n.trim_end_matches('\\');
    if trimmed.is_empty() { n } else { trimmed.to_string() }
}

fn has_parent_dir(p: &Path) -> bool {
    p.components().any(|c| matches!(c, std::path::Component::ParentDir))
}

fn is_supported_image(p: &Path) -> bool {
    let ext = p
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();
    IMAGE_EXTS.contains(&ext.as_str())
}

fn inside_fs_path(root: &Path, target: &Path) -> bool {
    if has_parent_dir(root) || has_parent_dir(target) {
        return false;
    }
    let r = norm(&pstr(root));
    let t = norm(&pstr(target));
    if r.is_empty() || !(t == r || t.starts_with(&format!("{r}\\"))) {
        return false;
    }
    if let (Ok(cr), Ok(ct)) = (fs::canonicalize(root), fs::canonicalize(target)) {
        let cr_s = norm(&pstr(&cr));
        let ct_s = norm(&pstr(&ct));
        return ct_s == cr_s || ct_s.starts_with(&format!("{cr_s}\\"));
    }
    true
}

fn decode_image_source(doc_dir: &Path, source: &str) -> Option<PathBuf> {
    decode_plain(doc_dir, source)
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).unwrap_or("");
            if let Ok(v) = u8::from_str_radix(hex, 16) {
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

fn decode_plain(doc_dir: &Path, source: &str) -> Option<PathBuf> {
    let clean = source.split(['?', '#']).next().unwrap_or("");
    if clean.is_empty() {
        return None;
    }
    let lower = clean.to_ascii_lowercase();
    if lower.starts_with("file://") {
        let mut p = percent_decode(&clean[7..]).replace('/', "\\");
        if p.len() > 2 && p.starts_with('\\') && p.as_bytes().get(2) == Some(&b':') {
            p.remove(0);
        }
        return Some(PathBuf::from(p));
    }
    // Tauri asset protocol：Windows 为 http://asset.localhost/<编码路径>
    for prefix in ["http://asset.localhost/", "https://asset.localhost/", "asset://localhost/"] {
        if lower.starts_with(prefix) {
            let rest = &clean[prefix.len()..];
            let mut decoded = percent_decode(rest).replace('/', "\\");
            if decoded.len() > 2 && decoded.starts_with('\\') && decoded.as_bytes().get(2) == Some(&b':') {
                decoded.remove(0);
            }
            return Some(PathBuf::from(decoded));
        }
    }
    let decoded = if clean.contains('%') {
        percent_decode(clean)
    } else {
        clean.to_string()
    };
    if decoded.len() > 2 && decoded.starts_with('/') && decoded.as_bytes().get(2) == Some(&b':') {
        return Some(PathBuf::from(decoded[1..].replace('/', "\\")));
    }
    if Path::new(&decoded).is_absolute() {
        return Some(PathBuf::from(decoded));
    }
    if lower.starts_with("data:") || lower.starts_with("http:") || lower.starts_with("https:") {
        return None;
    }
    Some(doc_dir.join(decoded))
}

fn relative_to(doc_dir: &Path, target: &Path) -> String {
    let dd = doc_dir
        .components()
        .map(|c| c.as_os_str().to_string_lossy().to_string())
        .collect::<Vec<_>>();
    let tt = target
        .components()
        .map(|c| c.as_os_str().to_string_lossy().to_string())
        .collect::<Vec<_>>();
    let mut i = 0;
    while i < dd.len() && i < tt.len() && dd[i].eq_ignore_ascii_case(&tt[i]) {
        i += 1;
    }
    let mut parts = vec!["..".to_string(); dd.len() - i];
    parts.extend(tt[i..].iter().cloned());
    if parts.is_empty() {
        ".".to_string()
    } else {
        parts.join("/")
    }
}

fn finalize_image(dest: &Path, doc_dir: &Path) -> SavedImage {
    let abs = pstr(dest);
    SavedImage {
        rel: relative_to(doc_dir, dest).replace('\\', "/"),
        abs: abs.clone(),
        doc_dir: pstr(doc_dir),
    }
}

/// 图片统一放「落盘时那一刻的文档目录」下：未命名文档先落到临时目录，首次保存时再归集。
#[allow(dead_code)]
pub fn save_image_bytes(
    buf: &[u8],
    ext: &str,
    doc_path: Option<&str>,
    folder: Option<&str>,
) -> Result<SavedImage, AnyErr> {
    save_image_bytes_with_root(buf, ext, doc_path, folder, None)
}

pub fn save_image_bytes_with_root(
    buf: &[u8],
    ext: &str,
    doc_path: Option<&str>,
    folder: Option<&str>,
    root_dir: Option<&str>,
) -> Result<SavedImage, AnyErr> {
    if buf.is_empty() || buf.len() > MAX_IMAGE {
        return Err("图片为空或超过 20MiB 上限".into());
    }
    let ext = ext.to_ascii_lowercase();
    if !IMAGE_EXTS.contains(&ext.as_str()) {
        return Err("不支持的图片格式".into());
    }
    let doc = doc_path.filter(|p| !p.is_empty()).map(PathBuf::from);
    let doc_dir = doc
        .as_ref()
        .and_then(|p| p.parent().map(Path::to_path_buf))
        .filter(|d| d.is_absolute());
    let root_path = root_dir.filter(|p| !p.is_empty()).map(PathBuf::from);
    let base_dir = doc_dir
        .clone()
        .unwrap_or_else(|| std::env::temp_dir().join("plume-paste"));
    let dir = resolve_image_dir(
        &base_dir,
        folder,
        doc_dir.as_ref().and(root_path.as_deref()),
    );
    fs::create_dir_all(&dir)?;
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S");
    let seq = IMAGE_SEQ.fetch_add(1, Ordering::Relaxed);
    let dest = unique_dest(&dir, &format!("image-{stamp}-{seq}"), &ext);
    fs::write(&dest, buf)?;
    let actual_doc_dir = doc
        .as_ref()
        .and_then(|p| p.parent().map(Path::to_path_buf))
        .filter(|d| d.is_absolute())
        .unwrap_or(base_dir);
    Ok(finalize_image(&dest, &actual_doc_dir))
}

#[allow(dead_code)]
pub fn adopt_image(
    abs_path: &str,
    doc_path: &str,
    folder: Option<&str>,
) -> Result<SavedImage, AnyErr> {
    adopt_image_with_root(abs_path, doc_path, folder, None)
}

pub fn adopt_image_with_root(
    abs_path: &str,
    doc_path: &str,
    folder: Option<&str>,
    root_dir: Option<&str>,
) -> Result<SavedImage, AnyErr> {
    let src = PathBuf::from(abs_path);
    let ext = src
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();
    if !src.is_file() || !IMAGE_EXTS.contains(&ext.as_str()) {
        return Err("不是支持的图片文件".into());
    }
    if fs::metadata(&src)?.len() as usize > MAX_IMAGE {
        return Err("图片超过 20MiB 上限".into());
    }
    let doc = PathBuf::from(doc_path);
    let doc_dir = doc
        .parent()
        .filter(|d| d.is_absolute())
        .map(Path::to_path_buf)
        .ok_or("未保存的文档不能收纳绝对路径图片")?;
    let root_path = root_dir.filter(|p| !p.is_empty()).map(PathBuf::from);
    let dir = resolve_image_dir(&doc_dir, folder, root_path.as_deref());
    fs::create_dir_all(&dir)?;
    let stem = src
        .file_stem()
        .map(|s| s.to_string_lossy())
        .unwrap_or_else(|| "image".into());
    let dest = unique_dest(&dir, stem.as_ref(), &ext);
    fs::copy(&src, &dest)?;
    Ok(finalize_image(&dest, &doc_dir))
}

/// 整理：相对路径的本地图片收进配置目录，正文里的引用由前端按 rel 重写。
#[allow(dead_code)]
pub fn collect_images(
    sources: Vec<String>,
    doc_path: &str,
    folder: Option<&str>,
) -> Result<HashMap<String, SavedImage>, AnyErr> {
    collect_images_with_root(sources, doc_path, folder, None)
}

pub fn collect_images_with_root(
    sources: Vec<String>,
    doc_path: &str,
    folder: Option<&str>,
    root_dir: Option<&str>,
) -> Result<HashMap<String, SavedImage>, AnyErr> {
    let doc = PathBuf::from(doc_path);
    let doc_dir = doc.parent().map(Path::to_path_buf).ok_or("未命名文档")?;
    let root_path = root_dir
        .filter(|p| !p.is_empty())
        .map(PathBuf::from)
        .filter(|r| r.is_absolute() && !has_parent_dir(r) && inside_fs_path(r, &doc_dir));
    let boundary = root_path.as_deref().unwrap_or(&doc_dir);
    let dir = resolve_image_dir(&doc_dir, folder, root_path.as_deref());
    let mut out = HashMap::new();
    for source in sources {
        let Some(src) = decode_image_source(&doc_dir, &source) else {
            continue;
        };
        if !src.is_file() || !is_supported_image(&src) {
            continue;
        }
        if !inside_fs_path(boundary, &src) {
            continue;
        }
        if fs::metadata(&src)?.len() as usize > MAX_IMAGE {
            continue;
        }
        // 已经在归集目录里的不动，避免每次保存都复制一遍
        if inside_fs_path(&dir, &src) {
            continue;
        }
        fs::create_dir_all(&dir)?;
        let ext = src.extension().unwrap_or_default().to_string_lossy();
        let stem = src
            .file_stem()
            .map(|s| s.to_string_lossy())
            .unwrap_or_else(|| "image".into());
        let dest = unique_dest(&dir, stem.as_ref(), &ext);
        fs::copy(&src, &dest)?;
        out.insert(source, finalize_image(&dest, &doc_dir));
    }
    Ok(out)
}

/// 移动：相对图片随文档搬入新目录的配置图片目录。
#[allow(dead_code)]
pub fn move_images(
    sources: Vec<String>,
    doc_path: &str,
    folder: Option<&str>,
) -> Result<HashMap<String, SavedImage>, AnyErr> {
    move_images_with_root(sources, doc_path, folder, None)
}

pub fn move_images_with_root(
    sources: Vec<String>,
    doc_path: &str,
    folder: Option<&str>,
    root_dir: Option<&str>,
) -> Result<HashMap<String, SavedImage>, AnyErr> {
    let doc = PathBuf::from(doc_path);
    let doc_dir = doc.parent().map(Path::to_path_buf).ok_or("未命名文档")?;
    let root_path = root_dir
        .filter(|p| !p.is_empty())
        .map(PathBuf::from)
        .filter(|r| r.is_absolute() && !has_parent_dir(r) && inside_fs_path(r, &doc_dir));
    let boundary = root_path.as_deref().unwrap_or(&doc_dir);
    let dir = resolve_image_dir(&doc_dir, folder, root_path.as_deref());
    let mut out = HashMap::new();
    for source in sources {
        let Some(src) = decode_image_source(&doc_dir, &source) else {
            continue;
        };
        if !src.is_file() || !is_supported_image(&src) || !inside_fs_path(boundary, &src) {
            continue;
        }
        if fs::metadata(&src)?.len() as usize > MAX_IMAGE {
            continue;
        }
        if inside_fs_path(&dir, &src) {
            continue;
        }
        fs::create_dir_all(&dir)?;
        let ext = src.extension().unwrap_or_default().to_string_lossy();
        let stem = src
            .file_stem()
            .map(|s| s.to_string_lossy())
            .unwrap_or_else(|| "image".into());
        let dest = unique_dest(&dir, stem.as_ref(), &ext);
        if fs::rename(&src, &dest).is_err() {
            fs::copy(&src, &dest)?;
            fs::remove_file(&src)?;
        }
        out.insert(source, finalize_image(&dest, &doc_dir));
    }
    Ok(out)
}

/// 删除图片：相对/绝对引用都可以，但一律不许动文档目录之外的文件；
/// 空目录自底向上清，停在文档根。
pub fn trash_image(source: &str, doc_path: &str) -> Result<(), AnyErr> {
    let doc = PathBuf::from(doc_path);
    let doc_dir = doc
        .parent()
        .filter(|d| d.is_absolute())
        .map(Path::to_path_buf)
        .ok_or("未保存的文档不能删除图片")?;
    let src = decode_image_source(&doc_dir, source).ok_or("非法图片路径")?;
    if !src.is_file() || !inside_fs_path(&doc_dir, &src) {
        return Err("只允许删除本文档目录内的本地图片".into());
    }
    let canonical_dir = doc_dir.canonicalize().unwrap_or(doc_dir.clone());
    let canonical_src = src.canonicalize().unwrap_or(src.clone());
    if !inside_fs_path(&canonical_dir, &canonical_src) {
        return Err("图片路径越出文档目录".into());
    }
    trash::delete(&src).map_err(|e| -> AnyErr { format!("移入回收站失败：{e}").into() })?;
    let mut dir = src.parent().map(Path::to_path_buf);
    while let Some(d) = dir {
        if !inside_fs_path(&doc_dir, &d) || d == doc_dir {
            break;
        }
        match fs::read_dir(&d) {
            Ok(entries) => {
                if entries.count() == 0 {
                    let _ = fs::remove_dir(&d);
                    dir = d.parent().map(Path::to_path_buf);
                } else {
                    break;
                }
            }
            Err(_) => break,
        }
    }
    Ok(())
}

#[derive(Serialize)]
pub struct UnusedImageItem {
    pub abs: String,
    pub rel: String,
    pub name: String,
    pub size: u64,
}

#[derive(Serialize)]
pub struct UnusedScanResult {
    pub root: String,
    pub scanned_docs: usize,
    pub scanned_images: usize,
    pub unused: Vec<UnusedImageItem>,
}

#[derive(Serialize)]
pub struct BatchTrashResult {
    pub trashed: usize,
    pub failed: Vec<String>,
}

fn is_asset_dir_name(name: &str, configured_first_seg: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower == "assets"
        || lower == "images"
        || lower == "img"
        || lower.ends_with(".assets")
        || (!configured_first_seg.is_empty() && lower == configured_first_seg.to_ascii_lowercase())
}

fn should_skip_scan_dir(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    name.starts_with('.')
        || matches!(
            lower.as_str(),
            "node_modules" | "target" | "dist" | "build" | ".git" | "__pycache__"
        )
}

fn strip_optional_image_title(inner: &str) -> &str {
    let s = inner.trim();
    for quote in ['"', '\''] {
        if let Some(without_end) = s.strip_suffix(quote) {
            if let Some(open_idx) = without_end.rfind(quote) {
                let before = &without_end[..open_idx];
                if before.ends_with(char::is_whitespace) {
                    let candidate = before.trim_end();
                    if !candidate.is_empty() {
                        return candidate;
                    }
                }
            }
        }
    }
    s
}

fn extract_image_refs_from_md(md: &str) -> Vec<String> {
    let mut out = Vec::new();
    let bytes = md.as_bytes();
    let len = bytes.len();
    let mut i = 0;

    // 1. Markdown 图片语法：![alt](dest "title")，兼容尖括号路径与含空格裸路径（与前端编辑器保持一致）
    while i + 2 < len {
        if bytes[i] == b'!' && bytes[i + 1] == b'[' {
            let mut j = i + 2;
            while j < len && bytes[j] != b']' && bytes[j] != b'\n' {
                if bytes[j] == b'\\' && j + 1 < len {
                    j += 2;
                } else {
                    j += 1;
                }
            }
            if j + 1 < len && bytes[j] == b']' && bytes[j + 1] == b'(' {
                let mut k = j + 2;
                let mut depth = 1usize;
                while k < len && depth > 0 && bytes[k] != b'\n' {
                    if bytes[k] == b'\\' && k + 1 < len {
                        k += 2;
                        continue;
                    }
                    if bytes[k] == b'(' {
                        depth += 1;
                    } else if bytes[k] == b')' {
                        depth -= 1;
                        if depth == 0 {
                            break;
                        }
                    }
                    k += 1;
                }
                if depth == 0 {
                    let inner = md[j + 2..k].trim();
                    let dest = if let Some(rest) = inner.strip_prefix('<') {
                        rest.split('>').next().unwrap_or("").trim()
                    } else {
                        strip_optional_image_title(inner)
                    };
                    if !dest.is_empty() {
                        out.push(dest.to_string());
                    }
                    i = k + 1;
                    continue;
                }
            }
        }
        i += 1;
    }

    // 2. HTML <img ... src="...">
    let lower = md.to_ascii_lowercase();
    let mut pos = 0;
    while let Some(rel) = lower[pos..].find("<img") {
        let start = pos + rel;
        let Some(end_rel) = lower[start..].find('>') else {
            break;
        };
        let tag = &md[start..start + end_rel];
        let tag_lower = &lower[start..start + end_rel];
        if let Some(src_idx) = tag_lower.find("src=") {
            let after = tag[src_idx + 4..].trim_start();
            let dest = if let Some(rest) = after.strip_prefix('"') {
                rest.split('"').next().unwrap_or("")
            } else if let Some(rest) = after.strip_prefix('\'') {
                rest.split('\'').next().unwrap_or("")
            } else {
                after.split_whitespace().next().unwrap_or("")
            };
            if !dest.trim().is_empty() {
                out.push(dest.trim().to_string());
            }
        }
        pos = start + end_rel + 1;
    }

    out
}

fn normalize_clean_path(p: &Path) -> String {
    if let Ok(canon) = fs::canonicalize(p) {
        let s = pstr(&canon);
        let stripped = s.strip_prefix(r"\\?\").unwrap_or(&s);
        return norm(stripped);
    }
    let mut stack: Vec<std::ffi::OsString> = Vec::new();
    for comp in p.components() {
        match comp {
            std::path::Component::CurDir => {}
            std::path::Component::ParentDir => {
                let _ = stack.pop();
            }
            other => stack.push(other.as_os_str().to_os_string()),
        }
    }
    let rebuilt: PathBuf = stack.into_iter().collect();
    norm(&pstr(&rebuilt))
}

/// 扫描工作区（或当前文档所在目录）内资源目录中未被任何 Markdown 文档引用的本地图片。
pub fn scan_unused_images(
    root_dir: &str,
    current_doc_path: Option<&str>,
    current_doc_content: Option<&str>,
    image_folder: Option<&str>,
) -> Result<UnusedScanResult, AnyErr> {
    let root = PathBuf::from(root_dir);
    if !root.is_dir() {
        return Err("目录不存在".into());
    }
    let configured = safe_image_folder(image_folder);
    let configured_first = configured.split(['/', '\\']).next().unwrap_or("");
    let mut norm_cache = HashMap::<PathBuf, String>::new();
    let mut cached_norm = |p: &Path| -> String {
        if let Some(hit) = norm_cache.get(p) {
            return hit.clone();
        }
        let val = normalize_clean_path(p);
        norm_cache.insert(p.to_path_buf(), val.clone());
        val
    };

    let cur_doc_norm = current_doc_path.map(|p| cached_norm(Path::new(p)));

    let mut md_files: Vec<PathBuf> = Vec::new();
    let mut candidate_images: Vec<(PathBuf, u64)> = Vec::new();
    let mut stack: Vec<(PathBuf, usize, bool)> = vec![(root.clone(), 0, false)];
    let mut visited_entries = 0usize;

    while let Some((dir, depth, in_asset_tree)) = stack.pop() {
        if depth > 6 || visited_entries > 6000 {
            continue;
        }
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            visited_entries += 1;
            if visited_entries > 6000 {
                break;
            }
            if entry.file_type().is_ok_and(|ft| ft.is_symlink()) {
                continue;
            }
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().to_string();
            let Ok(meta) = entry.metadata() else {
                continue;
            };
            if meta.is_dir() {
                if should_skip_scan_dir(&name) {
                    continue;
                }
                let next_asset = in_asset_tree || is_asset_dir_name(&name, configured_first);
                stack.push((path, depth + 1, next_asset));
            } else if meta.is_file() {
                let ext = path
                    .extension()
                    .map(|e| e.to_string_lossy().to_ascii_lowercase())
                    .unwrap_or_default();
                if matches!(ext.as_str(), "md" | "markdown") {
                    md_files.push(path);
                } else if in_asset_tree && is_supported_image(&path) {
                    candidate_images.push((path, meta.len()));
                }
            }
        }
    }

    let read_doc_lossless = |p: &Path| -> String {
        fs::read(p)
            .map(|bytes| crate::fs_ops::decode_text(&bytes).0)
            .unwrap_or_default()
    };

    let mut referenced = std::collections::HashSet::<String>::new();
    let mut seen_cur_doc = false;
    for md_path in &md_files {
        let is_cur = match cur_doc_norm.as_deref() {
            Some(cur) => cached_norm(md_path) == cur,
            None => false,
        };
        let content = if is_cur {
            seen_cur_doc = true;
            current_doc_content
                .map(|s| s.to_string())
                .unwrap_or_else(|| read_doc_lossless(md_path))
        } else {
            read_doc_lossless(md_path)
        };
        let doc_dir = md_path.parent().unwrap_or(&root);
        for raw_ref in extract_image_refs_from_md(&content) {
            if let Some(resolved) = decode_image_source(doc_dir, &raw_ref) {
                referenced.insert(cached_norm(&resolved));
            }
        }
    }
    if !seen_cur_doc {
        if let (Some(cp), Some(content)) = (current_doc_path, current_doc_content) {
            let doc_dir = Path::new(cp).parent().unwrap_or(&root);
            for raw_ref in extract_image_refs_from_md(content) {
                if let Some(resolved) = decode_image_source(doc_dir, &raw_ref) {
                    referenced.insert(cached_norm(&resolved));
                }
            }
        }
    }

    let mut unused: Vec<UnusedImageItem> = Vec::new();
    for (img_path, size) in &candidate_images {
        let key = cached_norm(img_path);
        if !referenced.contains(&key) {
            let rel = relative_to(&root, img_path);
            let name = img_path
                .file_name()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_else(|| rel.clone());
            unused.push(UnusedImageItem {
                abs: pstr(img_path),
                rel,
                name,
                size: *size,
            });
        }
    }
    unused.sort_by(|a, b| a.rel.to_lowercase().cmp(&b.rel.to_lowercase()));

    Ok(UnusedScanResult {
        root: pstr(&root),
        scanned_docs: md_files.len(),
        scanned_images: candidate_images.len(),
        unused,
    })
}

/// 批量将选中的未引用图片安全移入系统回收站（校验均在 root_dir 内且为图片文件，清理空资源子目录）。
pub fn trash_unused_images(root_dir: &str, paths: &[String]) -> Result<BatchTrashResult, AnyErr> {
    let root = PathBuf::from(root_dir);
    if !root.is_dir() {
        return Err("目录不存在".into());
    }
    let mut trashed = 0usize;
    let mut failed = Vec::new();
    for raw in paths {
        let target = PathBuf::from(raw);
        if !inside_fs_path(&root, &target) || !is_supported_image(&target) || !target.is_file() {
            failed.push(raw.clone());
            continue;
        }
        match trash::delete(&target) {
            Ok(()) => {
                trashed += 1;
                // 尝试清理变空的图片子目录（保留根目录）
                let mut dir = target.parent().map(Path::to_path_buf);
                while let Some(d) = dir {
                    if !inside_fs_path(&root, &d) || norm(&pstr(&d)) == norm(&pstr(&root)) {
                        break;
                    }
                    match fs::read_dir(&d) {
                        Ok(entries) => {
                            if entries.count() == 0 {
                                let _ = fs::remove_dir(&d);
                                dir = d.parent().map(Path::to_path_buf);
                            } else {
                                break;
                            }
                        }
                        Err(_) => break,
                    }
                }
            }
            Err(_) => failed.push(raw.clone()),
        }
    }
    Ok(BatchTrashResult { trashed, failed })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn safe_image_folder_rejects_traversal_and_absolute() {
        assert_eq!(safe_image_folder(None), "assets");
        assert_eq!(safe_image_folder(Some("")), "assets");
        assert_eq!(safe_image_folder(Some("..")), "assets");
        assert_eq!(safe_image_folder(Some("../secret")), "assets");
        assert_eq!(safe_image_folder(Some("a/../../b")), "assets");
        assert_eq!(safe_image_folder(Some("C:\\temp")), "assets");
        assert_eq!(safe_image_folder(Some("/etc/passwd")), "etc/passwd");
        assert_eq!(safe_image_folder(Some("doc.assets")), "doc.assets");
        assert_eq!(safe_image_folder(Some("images/sub")), "images/sub");
    }

    #[test]
    fn percent_decode_decodes_utf8_and_spaces() {
        assert_eq!(percent_decode("my%20pic.png"), "my pic.png");
        assert_eq!(percent_decode("%E5%9B%BE%E7%89%87.png"), "图片.png");
        assert_eq!(percent_decode("bad%ZZname"), "bad%ZZname");
    }

    #[test]
    fn decode_image_source_filters_remote_and_resolves_local() {
        let doc_dir = Path::new(r"C:\docs\note");
        assert!(decode_image_source(doc_dir, "https://example.com/a.png").is_none());
        assert!(decode_image_source(doc_dir, "data:image/png;base64,AAA").is_none());
        assert_eq!(
            decode_image_source(doc_dir, "assets/a.png?v=1"),
            Some(doc_dir.join("assets/a.png"))
        );
        assert_eq!(
            decode_image_source(doc_dir, "http://asset.localhost/C%3A%2Fdocs%2Fmy%20pic.png"),
            Some(PathBuf::from(r"C:\docs\my pic.png"))
        );
    }

    #[test]
    fn relative_to_computes_nested_and_sibling_paths() {
        let doc_dir = Path::new(r"C:\docs\note");
        let target = Path::new(r"C:\docs\note\assets\a.png");
        assert_eq!(relative_to(doc_dir, target), "assets/a.png");
    }

    #[test]
    fn save_image_bytes_rejects_empty_payload() {
        assert!(save_image_bytes(&[], "png", None, None).is_err());
    }

    #[test]
    fn extract_image_refs_handles_unbracketed_spaces_and_titles() {
        let md = [
            r#"![含空格无尖括号](assets/my pic.png)"#,
            r#"![含空格与标题](assets/second pic.jpg "图片说明")"#,
            r#"![单引号标题](assets/third(1).webp '说明')"#,
            r#"![尖括号](<assets/angle pic.png>)"#,
            r#"<img width="200" src="./assets/html pic.svg">"#,
        ]
        .join("\n");
        let refs = extract_image_refs_from_md(&md);
        assert_eq!(
            refs,
            vec![
                "assets/my pic.png",
                "assets/second pic.jpg",
                "assets/third(1).webp",
                "assets/angle pic.png",
                "./assets/html pic.svg",
            ]
        );
    }

    #[test]
    fn scan_unused_images_preserves_gbk_docs_and_space_filenames() {
        let root = std::env::temp_dir().join(format!("plume-unused-scan-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let assets = root.join("assets");
        fs::create_dir_all(&assets).unwrap();

        let png = b"\x89PNG\r\n\x1a\n";
        fs::write(assets.join("gbk_used.png"), png).unwrap();
        fs::write(assets.join("space used.png"), png).unwrap();
        fs::write(assets.join("memory_used.png"), png).unwrap();
        fs::write(assets.join("real_orphan.png"), png).unwrap();

        // 1. GBK 编码文档引用的图片绝不能被误判为未引用
        let (gbk_bytes, _, _) = encoding_rs::GBK.encode("# 中文说明\n![图](assets/gbk_used.png)\n");
        fs::write(root.join("gbk_doc.md"), &gbk_bytes).unwrap();

        // 2. 含空格裸路径引用的图片绝不能被误判为未引用
        fs::write(
            root.join("utf8_doc.md"),
            "![空格图](assets/space used.png \"标题\")\n",
        )
        .unwrap();

        // 3. 当前内存未保存修改引用的图片也应被保护
        let cur_doc = pstr(&root.join("editing.md"));
        let res = scan_unused_images(
            &pstr(&root),
            Some(&cur_doc),
            Some("![](assets/memory_used.png)"),
            Some("assets"),
        )
        .unwrap();

        assert_eq!(res.scanned_docs, 2);
        assert_eq!(res.scanned_images, 4);
        assert_eq!(res.unused.len(), 1);
        assert_eq!(res.unused[0].name, "real_orphan.png");

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn collect_and_adopt_images_copy_into_configured_folder() {
        let root = std::env::temp_dir().join(format!("plume-img-collect-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let raw_dir = root.join("raw");
        fs::create_dir_all(&raw_dir).unwrap();
        let src_img = raw_dir.join("diagram.png");
        fs::write(&src_img, b"\x89PNG\r\n\x1a\n1234").unwrap();
        let doc_path = root.join("note.md");
        fs::write(&doc_path, "![](raw/diagram.png)").unwrap();

        let collected = collect_images(
            vec!["raw/diagram.png".to_string()],
            &pstr(&doc_path),
            Some("note.assets"),
        )
        .unwrap();
        let saved = collected.get("raw/diagram.png").expect("should collect local relative image");
        assert_eq!(saved.rel, "note.assets/diagram.png");
        assert!(Path::new(&saved.abs).is_file());

        // 已在归集目录内的图片再次 collect 不重复复制
        let again = collect_images(
            vec!["note.assets/diagram.png".to_string()],
            &pstr(&doc_path),
            Some("note.assets"),
        )
        .unwrap();
        assert!(again.is_empty());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn resolve_image_dir_allows_parent_within_workspace_root_and_blocks_escape() {
        let root = std::env::temp_dir().join(format!("plume-img-root-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let sub = root.join("notes").join("daily");
        fs::create_dir_all(&sub).unwrap();

        // 无 root_dir 时保持原有安全行为，拦截 ../
        assert_eq!(resolve_image_dir(&sub, Some("../assets"), None), sub.join("assets"));

        // 有 root_dir 且不越出工作区根目录时允许 ../assets
        let expected = root.join("notes").join("assets");
        assert_eq!(
            resolve_image_dir(&sub, Some("../assets"), Some(&root)),
            expected
        );

        // 越出工作区根目录时回退默认 assets
        assert_eq!(
            resolve_image_dir(&sub, Some("../../../outside"), Some(&root)),
            sub.join("assets")
        );

        let _ = fs::remove_dir_all(&root);
    }
}
