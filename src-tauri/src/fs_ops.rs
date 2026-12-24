//! 文件系统服务：文档读写（原子保存）、目录列举、跨文件搜索、文件树操作。
//! 规则与原 Electron 主进程保持一致：文件树只列子目录与 .md/.markdown/.txt，
//! 隐藏文件与 node_modules 跳过，每层最多 300 条；搜索单文件 10 条、共 200 条、>1MiB 跳过。

use serde::Serialize;
use std::fs;
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;

const DOC_EXTS: [&str; 3] = ["md", "markdown", "txt"];
const MAX_LIST: usize = 300;
const MAX_HITS_TOTAL: usize = 200;
const MAX_HITS_PER_FILE: usize = 10;
const SEARCHABLE_MAX: u64 = 1024 * 1024;

pub type AnyErr = Box<dyn std::error::Error + Send + Sync>;

#[derive(Serialize)]
pub struct Doc {
    pub path: String,
    pub content: String,
    pub dir: Option<String>,
    /// 读取时判定/检测出的编码标签（utf-8、gbk、big5、utf-16le…），保存时按它写回。
    pub encoding: String,
}

#[derive(Serialize)]
pub struct Entry {
    pub path: String,
    pub dir: bool,
    pub name: String,
    pub mtime: u128,
    pub size: u64,
    pub snippet: String,
}

#[derive(Serialize)]
pub struct Hit {
    pub path: String,
    pub name: String,
    pub line: u32,
    pub col: u32,
    pub text: String,
}

/// 跨文件搜索选项（前端 camelCase 传入）。
#[derive(serde::Deserialize, Default, Clone, Copy)]
#[serde(rename_all = "camelCase", default)]
pub struct SearchOpts {
    pub match_case: bool,
    pub whole_word: bool,
    pub regex: bool,
}

#[derive(Serialize)]
pub struct SearchOutcome {
    pub hits: Vec<Hit>,
    /// 达到总条数上限提前停止：可能还有更多结果，前端应提示用户细化关键词。
    pub truncated: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplaceOutcome {
    pub files_changed: usize,
    pub replacements: usize,
    pub changed_paths: Vec<String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct TagFileHit {
    pub path: String,
    pub name: String,
    pub line: usize,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct TagEntry {
    pub tag: String,
    pub count: usize,
    pub files: Vec<TagFileHit>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct BacklinkHit {
    pub path: String,
    pub name: String,
    pub line: usize,
    pub text: String,
}

#[derive(Serialize, Default, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct KnowledgeIndex {
    pub tags: Vec<TagEntry>,
    pub backlinks: Vec<BacklinkHit>,
}

#[derive(Serialize, Default, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct TaskStats {
    pub total: usize,
    pub done: usize,
    pub open: usize,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct TaskNoteLine {
    pub line: usize,
    pub text: String,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct TaskItemEntry {
    pub id: String,
    pub line: usize,
    pub checked: bool,
    pub text: String,
    pub plain_text: String,
    pub depth: usize,
    pub parent_line: Option<usize>,
    pub ancestor_lines: Vec<usize>,
    pub child_stats: TaskStats,
    pub tags: Vec<String>,
    pub notes: Vec<TaskNoteLine>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct TaskGroupEntry {
    pub id: String,
    pub title: String,
    pub level: usize,
    pub heading_line: usize,
    pub stats: TaskStats,
    pub items: Vec<TaskItemEntry>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct TaskFileEntry {
    pub path: String,
    pub name: String,
    pub stats: TaskStats,
    pub groups: Vec<TaskGroupEntry>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct TaskTagCount {
    pub tag: String,
    pub count: usize,
}

#[derive(Serialize, Default, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceTasksIndex {
    pub files: Vec<TaskFileEntry>,
    pub stats: TaskStats,
    pub tags: Vec<TaskTagCount>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ToggleTaskResult {
    pub path: String,
    pub line: usize,
    pub checked: bool,
}

fn build_matcher(query: &str, opts: &SearchOpts) -> Result<regex::Regex, AnyErr> {
    let mut pattern = if opts.regex {
        query.to_string()
    } else {
        regex::escape(query)
    };
    if opts.whole_word {
        pattern = format!(r"\b(?:{})\b", pattern);
    }
    regex::RegexBuilder::new(&pattern)
        .case_insensitive(!opts.match_case)
        .multi_line(true)
        .build()
        .map_err(|e| format!("搜索模式无效：{}", e).into())
}

fn pstr(p: &Path) -> String {
    p.to_string_lossy().to_string()
}

/// 解码文件字节：优先按 UTF-8；失败时用 chardetng 检测（GBK/Big5/UTF-16 等）。
/// 返回 (文本, 编码标签)。BOM 由 encoding_rs 的 decode 做嗅探剥离，UTF-8 BOM 留给前端处理。
pub(crate) fn decode_text(bytes: &[u8]) -> (String, String) {
    if let Ok(s) = std::str::from_utf8(bytes) {
        return (s.to_string(), "utf-8".to_string());
    }
    // chardetng 只识别 8 位传统编码，UTF-16 必须先按 BOM 嗅探，
    // 否则标签判错、保存时会按错误编码写回。decode 自身会剥离 BOM。
    if bytes.starts_with(&[0xFF, 0xFE]) {
        let (text, _, _) = encoding_rs::UTF_16LE.decode(bytes);
        return (text.into_owned(), "utf-16le".to_string());
    }
    if bytes.starts_with(&[0xFE, 0xFF]) {
        let (text, _, _) = encoding_rs::UTF_16BE.decode(bytes);
        return (text.into_owned(), "utf-16be".to_string());
    }
    let mut det = chardetng::EncodingDetector::new();
    det.feed(bytes, true);
    let enc = det.guess(None, true);
    let (text, _, _) = enc.decode(bytes);
    (text.into_owned(), enc.name().to_ascii_lowercase())
}

/// 按原编码编码待保存文本。UTF-16 手动补 BOM；出现目标编码无法表示的字符时报错，
/// 提示用户另存为 UTF-8 副本，而不是静默替换成问号。
pub fn encode_for_save(content: &str, encoding: &str) -> Result<Vec<u8>, AnyErr> {
    let label = encoding.trim().to_ascii_lowercase();
    if label.is_empty() || label == "utf-8" || label == "utf8" {
        return Ok(content.as_bytes().to_vec());
    }
    let enc = encoding_rs::Encoding::for_label(label.as_bytes())
        .ok_or_else(|| -> AnyErr { format!("未知编码：{encoding}").into() })?;
    if enc == encoding_rs::UTF_16LE || enc == encoding_rs::UTF_16BE {
        let le = enc == encoding_rs::UTF_16LE;
        let mut out = Vec::with_capacity(content.len() * 2 + 2);
        out.extend_from_slice(if le { &[0xFF, 0xFE] } else { &[0xFE, 0xFF] });
        for unit in content.encode_utf16() {
            let bytes = if le { unit.to_le_bytes() } else { unit.to_be_bytes() };
            out.extend_from_slice(&bytes);
        }
        return Ok(out);
    }
    let (bytes, _, unmappable) = enc.encode(content);
    if unmappable {
        return Err(format!(
            "包含 {} 编码无法表示的字符，请用「另存为」保存为 UTF-8 副本",
            enc.name()
        )
        .into());
    }
    Ok(bytes.into_owned())
}

pub fn read_doc(p: &str) -> Result<Doc, AnyErr> {
    let path = PathBuf::from(p);
    if !path.is_absolute() {
        return Err("非法路径".into());
    }
    let bytes = fs::read(&path)?;
    let (content, encoding) = decode_text(&bytes);
    let dir = path.parent().map(pstr).filter(|s| !s.is_empty());
    Ok(Doc {
        path: pstr(&path),
        content,
        dir,
        encoding,
    })
}

/// 读取带绝对路径校验与体积上限保护的二进制文件（用于原生拖入图片读取，防止超大文件撑爆内存）。
pub fn read_bounded_bytes(p: &str, max_bytes: u64) -> Result<Vec<u8>, AnyErr> {
    let path = PathBuf::from(p);
    if !path.is_absolute() {
        return Err("非法路径".into());
    }
    let meta = fs::metadata(&path)?;
    if !meta.is_file() {
        return Err("目标不是普通文件".into());
    }
    if meta.len() > max_bytes {
        return Err(format!("文件超过 {} MiB 上限", max_bytes / (1024 * 1024)).into());
    }
    Ok(fs::read(&path)?)
}

/// 原子保存：同目录临时文件 → fsync → rename（Windows 下 rename 覆盖已存在目标）。
pub fn write_text_atomic(p: &str, content: &str) -> Result<String, AnyErr> {
    write_bytes_atomic(p, content.as_bytes())
}

pub fn write_bytes_atomic(p: &str, bytes: &[u8]) -> Result<String, AnyErr> {
    let path = PathBuf::from(p);
    if !path.is_absolute() {
        return Err("非法路径".into());
    }
    let dir = path
        .parent()
        .filter(|d| !d.as_os_str().is_empty())
        .ok_or("没有父目录")?;
    fs::create_dir_all(dir)?;
    let file_name = path
        .file_name()
        .ok_or("没有文件名")?
        .to_string_lossy()
        .to_string();
    let stamp = chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default();
    let tmp = dir.join(format!(
        ".{}.{}.{}.tmp",
        file_name,
        std::process::id(),
        stamp
    ));
    {
        let mut f = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
    }
    match fs::rename(&tmp, &path) {
        Ok(()) => Ok(pstr(&path)),
        Err(e) => {
            let _ = fs::remove_file(&tmp);
            Err(Box::new(e))
        }
    }
}

fn mtime_millis(meta: &fs::Metadata) -> u128 {
    meta.modified()
        .ok()
        .and_then(|m| m.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

pub fn list_dir(d: &str) -> Result<Vec<Entry>, AnyErr> {
    let dir = PathBuf::from(d);
    if !dir.is_dir() {
        return Ok(vec![]);
    }
    let mut entries = vec![];
    for item in fs::read_dir(&dir)? {
        let item = match item {
            Ok(v) => v,
            Err(_) => continue,
        };
        let name = item.file_name().to_string_lossy().to_string();
        if name.starts_with('.') || name.eq_ignore_ascii_case("node_modules") {
            continue;
        }
        let path = item.path();
        let meta = match item.metadata() {
            Ok(m) => m,
            Err(_) => continue,
        };
        let is_dir = meta.is_dir();
        if !is_dir {
            let ext = path
                .extension()
                .map(|e| e.to_string_lossy().to_ascii_lowercase())
                .unwrap_or_default();
            if !DOC_EXTS.contains(&ext.as_str()) {
                continue;
            }
        }
        entries.push(Entry {
            path: pstr(&path),
            dir: is_dir,
            name,
            mtime: mtime_millis(&meta),
            size: meta.len(),
            snippet: String::new(),
        });
        // 极端目录的安全上限；先收集、排序后再截断，
        // 保证「只显示前 300 项」是排序后的前 300 项而不是目录序的任意 300 项。
        if entries.len() >= MAX_LIST * 10 {
            break;
        }
    }
    entries.sort_by(|a, b| {
        b.dir
            .cmp(&a.dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    entries.truncate(MAX_LIST);
    // 摘要只读最终保留的文件头部 700 字节，避免整文件读入内存。
    // 按字节截断可能把末尾多字节 UTF-8 字符劈断，先裁掉末尾残缺序列再解码，避免误判成 GBK 乱码。
    for e in &mut entries {
        if !e.dir && e.size <= 256 * 1024 {
            if let Ok(head) = read_head_bytes(&e.path, 700) {
                e.snippet = decode_head_text(&head);
            }
        }
    }
    Ok(entries)
}

fn decode_head_text(bytes: &[u8]) -> String {
    match std::str::from_utf8(bytes) {
        Ok(s) => s.to_string(),
        Err(err) if err.error_len().is_none() => {
            // 仅末尾因按字节截断产生不完整 UTF-8 字符，截到合法边界即可
            String::from_utf8_lossy(&bytes[..err.valid_up_to()]).into_owned()
        }
        Err(_) => decode_text(bytes).0,
    }
}

fn read_head_bytes(path: &str, max_bytes: u64) -> std::io::Result<Vec<u8>> {
    let f = fs::File::open(path)?;
    let mut buf = Vec::with_capacity(max_bytes as usize);
    f.take(max_bytes).read_to_end(&mut buf)?;
    Ok(buf)
}

/// Windows 下大小写不敏感，比较路径一律先小写化（沿用原实现的取舍）。
fn norm(s: &str) -> String {
    let n = s.replace('/', "\\").to_lowercase();
    let trimmed = n.trim_end_matches('\\');
    if trimmed.is_empty() { n } else { trimmed.to_string() }
}

fn has_parent_dir(p: &Path) -> bool {
    p.components().any(|c| matches!(c, Component::ParentDir))
}

fn inside_fs_path(root: &str, target: &str) -> bool {
    let root_path = Path::new(root);
    let target_path = Path::new(target);
    if has_parent_dir(root_path) || has_parent_dir(target_path) {
        return false;
    }
    let r = norm(root);
    let t = norm(target);
    // norm() 已将分隔符统一为 '\\'，必须用 '\\' 拼接前缀以保证跨平台一致性
    if r.is_empty() || !(t == r || t.starts_with(&format!("{r}\\"))) {
        return false;
    }
    // 路径已存在时再用 canonicalize 校验，防止符号链接/联接点越出根目录。
    if let (Ok(cr), Ok(ct)) = (fs::canonicalize(root_path), fs::canonicalize(target_path)) {
        let cr_s = norm(&pstr(&cr));
        let ct_s = norm(&pstr(&ct));
        return ct_s == cr_s || ct_s.starts_with(&format!("{cr_s}\\"));
    }
    true
}

fn is_skipped_search_dir(name: &str) -> bool {
    name.starts_with('.') || matches!(name.to_ascii_lowercase().as_str(), "node_modules" | "target" | "dist")
}

fn safe_name(name: &str) -> bool {
    !name.is_empty()
        && name != "."
        && name != ".."
        && !name.contains(['/', '\\'])
        && !name.chars().any(|c| c < '\u{20}')
}

fn trim_hit(mut s: String) -> String {
    if s.chars().count() > 120 {
        s = s.chars().take(120).collect();
    }
    s.trim().to_string()
}

const MAX_SEARCH_DEPTH: usize = 24;

pub fn search_files(dir: &str, query: &str, opts: SearchOpts) -> Result<SearchOutcome, AnyErr> {
    if query.is_empty() {
        return Ok(SearchOutcome { hits: vec![], truncated: false });
    }
    let matcher = build_matcher(query, &opts)?;
    let mut hits = vec![];
    let mut stack = vec![(PathBuf::from(dir), 0usize)];
    while let Some((cur, depth)) = stack.pop() {
        if hits.len() >= MAX_HITS_TOTAL || depth > MAX_SEARCH_DEPTH {
            if hits.len() >= MAX_HITS_TOTAL {
                break;
            }
            continue;
        }
        let read = match fs::read_dir(&cur) {
            Ok(v) => v,
            Err(_) => continue,
        };
        for item in read {
            let item = match item {
                Ok(v) => v,
                Err(_) => continue,
            };
            // 跳过目录符号链接/联接点，防止循环软链导致无限遍历
            if item.file_type().is_ok_and(|ft| ft.is_symlink()) {
                continue;
            }
            let name = item.file_name().to_string_lossy().to_string();
            let path = item.path();
            let meta = match item.metadata() {
                Ok(m) => m,
                Err(_) => continue,
            };
            if meta.is_dir() {
                if is_skipped_search_dir(&name) || depth >= MAX_SEARCH_DEPTH {
                    continue;
                }
                stack.push((path, depth + 1));
                continue;
            }
            if name.starts_with('.') {
                continue;
            }
            let ext = path
                .extension()
                .map(|e| e.to_string_lossy().to_ascii_lowercase())
                .unwrap_or_default();
            if !DOC_EXTS.contains(&ext.as_str()) {
                continue;
            }
            if matcher.is_match(&name) {
                hits.push(Hit {
                    path: pstr(&path),
                    name: name.clone(),
                    line: 0,
                    col: 0,
                    text: String::new(),
                });
            }
            if meta.len() > SEARCHABLE_MAX || hits.len() >= MAX_HITS_TOTAL {
                continue;
            }
            let content = match fs::read(&path) {
                Ok(v) => decode_text(&v).0,
                Err(_) => continue,
            };
            let mut found = 0;
            for (ln, line) in content.lines().enumerate() {
                if let Some(m) = matcher.find(line) {
                    let col = line[..m.start()].chars().count();
                    hits.push(Hit {
                        path: pstr(&path),
                        name: name.clone(),
                        line: ln as u32 + 1,
                        col: col as u32 + 1,
                        text: trim_hit(line.to_string()),
                    });
                    found += 1;
                    if found >= MAX_HITS_PER_FILE || hits.len() >= MAX_HITS_TOTAL {
                        break;
                    }
                }
            }
        }
    }
    let truncated = hits.len() >= MAX_HITS_TOTAL;
    Ok(SearchOutcome { hits, truncated })
}

/// 跨文件批量替换：遍历目录下全部 Markdown/文本文档，保留原编码并原子落盘。
pub fn replace_in_files(
    dir: &str,
    query: &str,
    replacement: &str,
    opts: SearchOpts,
) -> Result<ReplaceOutcome, AnyErr> {
    if query.is_empty() {
        return Ok(ReplaceOutcome {
            files_changed: 0,
            replacements: 0,
            changed_paths: vec![],
        });
    }
    let matcher = build_matcher(query, &opts)?;
    let mut stack = vec![(PathBuf::from(dir), 0usize)];
    let mut files_changed = 0usize;
    let mut replacements = 0usize;
    let mut changed_paths = vec![];

    while let Some((cur, depth)) = stack.pop() {
        if depth > MAX_SEARCH_DEPTH {
            continue;
        }
        let Ok(entries) = fs::read_dir(&cur) else { continue };
        for ent in entries.flatten() {
            if ent.file_type().is_ok_and(|ft| ft.is_symlink()) {
                continue;
            }
            let path = ent.path();
            let name = ent.file_name().to_string_lossy().to_string();
            if name.starts_with('.') {
                continue;
            }
            let Ok(meta) = ent.metadata() else { continue };
            if meta.is_dir() {
                if is_skipped_search_dir(&name) || depth >= MAX_SEARCH_DEPTH {
                    continue;
                }
                stack.push((path, depth + 1));
                continue;
            }
            let ext = path
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| e.to_ascii_lowercase())
                .unwrap_or_default();
            if !DOC_EXTS.contains(&ext.as_str()) || meta.len() > SEARCHABLE_MAX {
                continue;
            }
            let Ok(raw_bytes) = fs::read(&path) else { continue };
            let (content, encoding) = decode_text(&raw_bytes);
            let count = matcher.find_iter(&content).count();
            if count == 0 {
                continue;
            }
            let replaced = if opts.regex {
                matcher.replace_all(&content, replacement).into_owned()
            } else {
                matcher
                    .replace_all(&content, regex::NoExpand(replacement))
                    .into_owned()
            };
            if replaced == content {
                continue;
            }
            let out_bytes = encode_for_save(&replaced, &encoding)?;
            let target = pstr(&path);
            write_bytes_atomic(&target, &out_bytes)?;
            files_changed += 1;
            replacements += count;
            changed_paths.push(target);
        }
    }

    Ok(ReplaceOutcome {
        files_changed,
        replacements,
        changed_paths,
    })
}

pub fn create_entry(root: &str, dir: &str, name: &str, directory: bool) -> Result<String, AnyErr> {
    if !inside_fs_path(root, dir) || !safe_name(name) {
        return Err("非法路径或名称".into());
    }
    let path = PathBuf::from(dir).join(name);
    if path.exists() {
        return Err("同名文件或目录已存在".into());
    }
    if directory {
        fs::create_dir(&path)?;
    } else {
        fs::write(&path, "")?;
    }
    Ok(pstr(&path))
}

pub fn rename_entry(root: &str, source: &str, name: &str) -> Result<String, AnyErr> {
    if !inside_fs_path(root, source) || norm(root) == norm(source) || !safe_name(name) {
        return Err("非法路径或名称".into());
    }
    let src = PathBuf::from(source);
    let dest = src.with_file_name(name);
    // Windows 大小写不敏感 FS 上，仅改大小写（如 readme.md -> README.md）时 dest.exists() 为 true
    if norm(&pstr(&src)) != norm(&pstr(&dest)) && dest.exists() {
        return Err("同名文件或目录已存在".into());
    }
    fs::rename(&src, &dest)?;
    Ok(pstr(&dest))
}

pub fn trash_entry(root: &str, source: &str) -> Result<(), AnyErr> {
    if !inside_fs_path(root, source) || norm(root) == norm(source) {
        return Err("非法路径".into());
    }
    trash::delete(source).map_err(|e| format!("移入回收站失败：{e}").into())
}

pub fn move_entry(root: &str, source: &str, dest_dir: &str) -> Result<String, AnyErr> {
    if !inside_fs_path(root, source)
        || !inside_fs_path(root, dest_dir)
        || norm(root) == norm(source)
        || norm(source) == norm(dest_dir)
    {
        return Err("非法路径".into());
    }
    let src = PathBuf::from(source);
    let name = src.file_name().ok_or("非法路径")?;
    let dest = PathBuf::from(dest_dir).join(name);
    if dest.exists() {
        return Err("目标已存在".into());
    }
    // 不能把目录移到自己里面
    let with_sep = format!("{}\\", norm(source));
    if norm(&pstr(&dest)).starts_with(&with_sep) {
        return Err("不能移动到自身内部".into());
    }
    fs::rename(&src, &dest)?;
    Ok(pstr(&dest))
}

pub fn show_entry(root: &str, source: &str) -> Result<(), AnyErr> {
    if !inside_fs_path(root, source) {
        return Err("非法路径".into());
    }
    tauri_plugin_opener::reveal_item_in_dir(Path::new(source))
        .map_err(|e| -> AnyErr { e.to_string().into() })?;
    Ok(())
}

fn logical_clean_norm(p: &Path) -> String {
    let mut stack: Vec<std::ffi::OsString> = Vec::new();
    for comp in p.components() {
        match comp {
            Component::CurDir => {}
            Component::ParentDir => {
                let _ = stack.pop();
            }
            other => stack.push(other.as_os_str().to_os_string()),
        }
    }
    let rebuilt: PathBuf = stack.into_iter().collect();
    norm(&pstr(&rebuilt))
}

fn relative_doc_href(from_dir: &Path, target_file: &Path) -> String {
    let from_comps: Vec<String> = from_dir
        .components()
        .map(|c| c.as_os_str().to_string_lossy().to_string())
        .collect();
    let to_comps: Vec<String> = target_file
        .components()
        .map(|c| c.as_os_str().to_string_lossy().to_string())
        .collect();
    if !from_comps.is_empty() && !to_comps.is_empty() && !from_comps[0].eq_ignore_ascii_case(&to_comps[0]) {
        return pstr(target_file).replace('\\', "/");
    }
    let mut common = 0;
    while common < from_comps.len()
        && common + 1 < to_comps.len()
        && from_comps[common].eq_ignore_ascii_case(&to_comps[common])
    {
        common += 1;
    }
    let ups = from_comps.len().saturating_sub(common);
    let mut segs = vec!["..".to_string(); ups];
    segs.extend(to_comps[common..].iter().cloned());
    let rel = segs.join("/");
    let formatted = if ups == 0 { format!("./{rel}") } else { rel };
    if formatted.contains([' ', '(', ')']) {
        format!("<{formatted}>")
    } else {
        formatted
    }
}

fn percent_decode_simple(s: &str) -> String {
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

fn rewrite_links_in_markdown(content: &str, doc_dir: &Path, old_norm: &str, new_root: &Path, old_is_dir: bool) -> (String, usize) {
    static LINK_RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let re = LINK_RE.get_or_init(|| {
        regex::Regex::new(r#"(!?\[[^\]\n]*\]\()(<[^>\n]+>|[^)\n]+)(\))"#).unwrap()
    });

    let mut out = String::with_capacity(content.len());
    let mut count = 0usize;
    let mut fence: Option<(char, usize)> = None;

    for chunk in content.split_inclusive('\n') {
        let line_trim = chunk.trim_end_matches(['\r', '\n']);
        let fm = line_trim.trim_start();
        if fm.starts_with("```") || fm.starts_with("~~~") {
            let ch = fm.chars().next().unwrap_or('`');
            let len = fm.chars().take_while(|&c| c == ch).count();
            if len >= 3 {
                if let Some((fch, flen)) = fence {
                    if fch == ch && len >= flen && fm[len..].trim().is_empty() {
                        fence = None;
                    }
                } else {
                    fence = Some((ch, len));
                }
                out.push_str(chunk);
                continue;
            }
        }
        if fence.is_some() {
            out.push_str(chunk);
            continue;
        }

        let replaced_line = re.replace_all(chunk, |caps: &regex::Captures| {
            let prefix = &caps[1];
            let raw_inner = caps[2].trim();
            let suffix = &caps[3];
            // 仅处理文档链接（跳过外链与图片 ![] 保持安全，或同时支持目录移动下的相对 .md 链接）
            if prefix.starts_with('!') {
                return caps[0].to_string();
            }
            let unwrapped = raw_inner
                .strip_prefix('<')
                .and_then(|s| s.strip_suffix('>'))
                .unwrap_or(raw_inner)
                .trim();
            let lower = unwrapped.to_ascii_lowercase();
            if unwrapped.is_empty()
                || unwrapped.starts_with('#')
                || lower.starts_with("http://")
                || lower.starts_with("https://")
                || lower.starts_with("mailto:")
                || lower.starts_with("data:")
            {
                return caps[0].to_string();
            }
            // 分离可选 title 与 #anchor
            let (target_and_hash, title_part) = if !raw_inner.starts_with('<') {
                if let Some(q_idx) = unwrapped.find(" \"") {
                    (&unwrapped[..q_idx], &unwrapped[q_idx..])
                } else {
                    (unwrapped, "")
                }
            } else {
                (unwrapped, "")
            };
            let (path_part, anchor_part) = match target_and_hash.find('#') {
                Some(h) => (&target_and_hash[..h], &target_and_hash[h..]),
                None => (target_and_hash, ""),
            };
            let decoded_path = percent_decode_simple(path_part.trim());
            if decoded_path.is_empty() {
                return caps[0].to_string();
            }
            let candidate = if Path::new(&decoded_path).is_absolute() {
                PathBuf::from(&decoded_path)
            } else {
                doc_dir.join(&decoded_path)
            };
            let cand_norm = logical_clean_norm(&candidate);
            let next_target = if !old_is_dir && cand_norm == old_norm {
                Some(new_root.to_path_buf())
            } else if old_is_dir && cand_norm.starts_with(&format!("{old_norm}\\")) {
                let tail = &cand_norm[old_norm.len() + 1..];
                // 从原解码路径恢复原始大小写后缀
                let cand_clean_str = pstr(&candidate).replace('/', "\\");
                let suffix_orig = if cand_clean_str.len() >= tail.len() {
                    &cand_clean_str[cand_clean_str.len() - tail.len()..]
                } else {
                    tail
                };
                Some(new_root.join(suffix_orig))
            } else {
                None
            };

            let Some(dest_file) = next_target else {
                return caps[0].to_string();
            };
            let new_rel = relative_doc_href(doc_dir, &dest_file);
            let combined = if new_rel.starts_with('<') && new_rel.ends_with('>') && !anchor_part.is_empty() {
                format!("<{}{}>{title_part}", &new_rel[1..new_rel.len() - 1], anchor_part)
            } else {
                format!("{new_rel}{anchor_part}{title_part}")
            };
            if combined == caps[2].trim() {
                return caps[0].to_string();
            }
            count += 1;
            format!("{prefix}{combined}{suffix}")
        });
        out.push_str(&replaced_line);
    }

    (out, count)
}

/// 当工作区内文档或目录重命名/移动后，自动扫描全部 Markdown 文档并重写指向旧路径的相对链接（保留原文件编码与锚点）。
pub fn rewrite_moved_doc_links(
    root: &str,
    old_path: &str,
    new_path: &str,
) -> Result<ReplaceOutcome, AnyErr> {
    if !inside_fs_path(root, old_path) || !inside_fs_path(root, new_path) {
        return Err("非法路径".into());
    }
    let old_norm = logical_clean_norm(Path::new(old_path));
    let new_pb = PathBuf::from(new_path);
    let old_is_dir = new_pb.is_dir();

    let mut stack = vec![(PathBuf::from(root), 0usize)];
    let mut files_changed = 0usize;
    let mut replacements = 0usize;
    let mut changed_paths = vec![];

    while let Some((cur, depth)) = stack.pop() {
        if depth > MAX_SEARCH_DEPTH {
            continue;
        }
        let Ok(entries) = fs::read_dir(&cur) else { continue };
        for ent in entries.flatten() {
            if ent.file_type().is_ok_and(|ft| ft.is_symlink()) {
                continue;
            }
            let path = ent.path();
            let name = ent.file_name().to_string_lossy().to_string();
            if name.starts_with('.') {
                continue;
            }
            let Ok(meta) = ent.metadata() else { continue };
            if meta.is_dir() {
                if is_skipped_search_dir(&name) || depth >= MAX_SEARCH_DEPTH {
                    continue;
                }
                stack.push((path, depth + 1));
                continue;
            }
            let ext = path
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| e.to_ascii_lowercase())
                .unwrap_or_default();
            if !matches!(ext.as_str(), "md" | "markdown") || meta.len() > SEARCHABLE_MAX {
                continue;
            }
            let Ok(raw_bytes) = fs::read(&path) else { continue };
            let (content, encoding) = decode_text(&raw_bytes);
            let doc_dir = path.parent().unwrap_or_else(|| Path::new(root));
            let (updated, count) = rewrite_links_in_markdown(&content, doc_dir, &old_norm, &new_pb, old_is_dir);
            if count == 0 || updated == content {
                continue;
            }
            let out_bytes = encode_for_save(&updated, &encoding)?;
            let target = pstr(&path);
            write_bytes_atomic(&target, &out_bytes)?;
            files_changed += 1;
            replacements += count;
            changed_paths.push(target);
        }
    }

    Ok(ReplaceOutcome {
        files_changed,
        replacements,
        changed_paths,
    })
}

fn is_valid_tag_token(tok: &str) -> bool {
    if tok.is_empty() || tok.len() > 64 || tok.starts_with('/') || tok.ends_with('/') {
        return false;
    }
    if tok.chars().all(|c| c.is_ascii_digit()) {
        return false;
    }
    if matches!(tok.len(), 3 | 6 | 8)
        && tok.chars().all(|c| c.is_ascii_hexdigit())
        && tok.chars().any(|c| c.is_ascii_digit())
    {
        return false;
    }
    true
}

fn strip_inline_code_and_urls(line: &str) -> String {
    static STRIP_RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let re = STRIP_RE.get_or_init(|| {
        regex::Regex::new(r"(`+[^`]*`+|!?\[[^\]]*\]\([^)]*\)|https?://\S+)").unwrap()
    });
    re.replace_all(line, " ").into_owned()
}

fn scan_doc_tags_and_backlinks(
    content: &str,
    doc_path: &Path,
    target_norm: Option<&str>,
    target_stem_lower: Option<&str>,
) -> (Vec<(String, usize)>, Vec<(usize, String)>) {
    static TAG_RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    static MD_LINK_RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    static WIKI_RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();

    let tag_re = TAG_RE.get_or_init(|| {
        regex::Regex::new(r##"(?:^|[\s,，、。；;：！？（【「『(])#([^\s#`\[\](){}<>,.;:!?'"，。；：！？、（）【】「」『』]+)"##).unwrap()
    });
    let md_link_re = MD_LINK_RE.get_or_init(|| {
        regex::Regex::new(r#"\[[^\]\n]*\]\((<[^>\n]+>|[^)\n]+)\)"#).unwrap()
    });
    let wiki_re = WIKI_RE.get_or_init(|| {
        regex::Regex::new(r"\[\[([^\]\n|#]+)(?:[|#][^\]\n]*)?\]\]").unwrap()
    });

    let mut found_tags: Vec<(String, usize)> = Vec::new();
    let mut seen_tags = std::collections::HashSet::new();
    let mut backlinks: Vec<(usize, String)> = Vec::new();

    let lines: Vec<&str> = content.lines().collect();
    let mut idx = 0usize;

    if lines.first().is_some_and(|l| l.trim_start_matches('\u{feff}').trim() == "---") {
        idx = 1;
        let mut in_yaml_tags_list = false;
        while idx < lines.len() {
            let line = lines[idx];
            let trimmed = line.trim();
            if trimmed == "---" || trimmed == "..." {
                idx += 1;
                break;
            }
            if let Some(rest) = trimmed.strip_prefix("tags:") {
                let val = rest.trim();
                if val.is_empty() {
                    in_yaml_tags_list = true;
                } else {
                    in_yaml_tags_list = false;
                    let inner = val.trim_start_matches('[').trim_end_matches(']');
                    for item in inner.split([',', ' ']) {
                        let clean = item.trim().trim_matches(['"', '\'']).trim_start_matches('#');
                        if is_valid_tag_token(clean) && seen_tags.insert(clean.to_lowercase()) {
                            found_tags.push((clean.to_string(), idx + 1));
                        }
                    }
                }
            } else if in_yaml_tags_list {
                if let Some(item) = trimmed.strip_prefix('-') {
                    let clean = item.trim().trim_matches(['"', '\'']).trim_start_matches('#');
                    if is_valid_tag_token(clean) && seen_tags.insert(clean.to_lowercase()) {
                        found_tags.push((clean.to_string(), idx + 1));
                    }
                } else if !trimmed.is_empty() && !line.starts_with([' ', '\t']) {
                    in_yaml_tags_list = false;
                }
            }
            idx += 1;
        }
    }

    let doc_dir = doc_path.parent().unwrap_or_else(|| Path::new(""));
    let self_norm = logical_clean_norm(doc_path);
    let check_backlink = target_norm.is_some_and(|tn| tn != self_norm);

    let mut fence: Option<(char, usize)> = None;
    while idx < lines.len() {
        let line_no = idx + 1;
        let line = lines[idx];
        idx += 1;
        let fm = line.trim_start();
        if fm.starts_with("```") || fm.starts_with("~~~") {
            let ch = fm.chars().next().unwrap_or('`');
            let len = fm.chars().take_while(|&c| c == ch).count();
            if len >= 3 {
                if let Some((fch, flen)) = fence {
                    if fch == ch && len >= flen && fm[len..].trim().is_empty() {
                        fence = None;
                    }
                } else {
                    fence = Some((ch, len));
                }
                continue;
            }
        }
        if fence.is_some() {
            continue;
        }

        let cleaned = strip_inline_code_and_urls(line);
        for caps in tag_re.captures_iter(&cleaned) {
            let tok = caps[1].trim();
            if is_valid_tag_token(tok) && seen_tags.insert(tok.to_lowercase()) {
                found_tags.push((tok.to_string(), line_no));
            }
        }

        if check_backlink {
            let t_norm = target_norm.unwrap_or_default();
            let t_stem = target_stem_lower.unwrap_or_default();
            let mut matched = false;

            for caps in md_link_re.captures_iter(line) {
                let raw = caps[1].trim();
                let unwrapped = raw
                    .strip_prefix('<')
                    .and_then(|s| s.strip_suffix('>'))
                    .unwrap_or(raw)
                    .trim();
                let lower = unwrapped.to_ascii_lowercase();
                if unwrapped.is_empty()
                    || unwrapped.starts_with('#')
                    || lower.starts_with("http://")
                    || lower.starts_with("https://")
                    || lower.starts_with("mailto:")
                {
                    continue;
                }
                let no_title = unwrapped.split(" \"").next().unwrap_or(unwrapped);
                let path_part = no_title.split('#').next().unwrap_or(no_title).trim();
                let decoded = percent_decode_simple(path_part);
                if decoded.is_empty() {
                    continue;
                }
                let cand = if Path::new(&decoded).is_absolute() {
                    PathBuf::from(&decoded)
                } else {
                    doc_dir.join(&decoded)
                };
                let mut cand_norm = logical_clean_norm(&cand);
                if cand_norm == t_norm {
                    matched = true;
                    break;
                }
                if Path::new(&decoded).extension().is_none() {
                    cand_norm.push_str(".md");
                    if cand_norm == t_norm {
                        matched = true;
                        break;
                    }
                }
            }

            if !matched && !t_stem.is_empty() {
                for caps in wiki_re.captures_iter(line) {
                    let target = percent_decode_simple(caps[1].trim());
                    let base_name = target
                        .rsplit(['/', '\\'])
                        .next()
                        .unwrap_or(&target)
                        .trim_end_matches(".md")
                        .trim_end_matches(".markdown")
                        .to_lowercase();
                    if !base_name.is_empty() && base_name == t_stem {
                        matched = true;
                        break;
                    }
                }
            }

            if matched {
                let preview: String = line.trim().chars().take(120).collect();
                backlinks.push((line_no, preview));
            }
        }
    }

    (found_tags, backlinks)
}

/// 扫描工作区内全部 Markdown 文档的 `#标签` 聚合索引，以及指向 `current_path` 的反向链接列表。
pub fn scan_knowledge_index(dir: &str, current_path: Option<&str>) -> Result<KnowledgeIndex, AnyErr> {
    let root = Path::new(dir);
    if !root.is_dir() {
        return Ok(KnowledgeIndex::default());
    }

    let target_pb = current_path.filter(|s| !s.trim().is_empty()).map(PathBuf::from);
    let target_norm = target_pb.as_deref().map(logical_clean_norm);
    let target_stem_lower = target_pb
        .as_deref()
        .and_then(|p| p.file_stem())
        .map(|s| s.to_string_lossy().to_lowercase());

    let mut tag_map: std::collections::HashMap<String, (String, Vec<TagFileHit>)> =
        std::collections::HashMap::new();
    let mut backlinks: Vec<BacklinkHit> = Vec::new();
    let mut stack = vec![(root.to_path_buf(), 0usize)];

    while let Some((cur, depth)) = stack.pop() {
        if depth > MAX_SEARCH_DEPTH {
            continue;
        }
        let Ok(entries) = fs::read_dir(&cur) else { continue };
        for ent in entries.flatten() {
            if ent.file_type().is_ok_and(|ft| ft.is_symlink()) {
                continue;
            }
            let path = ent.path();
            let name = ent.file_name().to_string_lossy().to_string();
            if name.starts_with('.') {
                continue;
            }
            let Ok(meta) = ent.metadata() else { continue };
            if meta.is_dir() {
                if is_skipped_search_dir(&name) || depth >= MAX_SEARCH_DEPTH {
                    continue;
                }
                stack.push((path, depth + 1));
                continue;
            }
            let ext = path
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| e.to_ascii_lowercase())
                .unwrap_or_default();
            if !matches!(ext.as_str(), "md" | "markdown") || meta.len() > SEARCHABLE_MAX {
                continue;
            }
            let Ok(bytes) = fs::read(&path) else { continue };
            let (content, _) = decode_text(&bytes);
            let (doc_tags, doc_backlinks) = scan_doc_tags_and_backlinks(
                &content,
                &path,
                target_norm.as_deref(),
                target_stem_lower.as_deref(),
            );
            let path_s = pstr(&path);
            for (tag_display, line) in doc_tags {
                let key = tag_display.to_lowercase();
                let entry = tag_map
                    .entry(key)
                    .or_insert_with(|| (tag_display.clone(), Vec::new()));
                entry.1.push(TagFileHit {
                    path: path_s.clone(),
                    name: name.clone(),
                    line,
                });
            }
            for (line, text) in doc_backlinks {
                backlinks.push(BacklinkHit {
                    path: path_s.clone(),
                    name: name.clone(),
                    line,
                    text,
                });
            }
        }
    }

    let mut tags: Vec<TagEntry> = tag_map
        .into_values()
        .map(|(tag, mut files)| {
            files.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
            let count = files.len();
            TagEntry { tag, count, files }
        })
        .collect();
    tags.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.tag.to_lowercase().cmp(&b.tag.to_lowercase())));
    backlinks.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()).then(a.line.cmp(&b.line)));

    Ok(KnowledgeIndex { tags, backlinks })
}

struct ParsedTaskLine {
    quote_key: String,
    indent_cols: usize,
    checked: bool,
    bracket_byte: usize,
    text: String,
}

fn indent_cols_of(s: &str) -> usize {
    s.chars().map(|c| if c == '\t' { 2 } else { 1 }).sum()
}

fn strip_simple_inline_md(s: &str) -> String {
    let mut out = s.trim().to_string();
    // 清理常见粗体/斜体/删除线/行内代码包裹符号，用于侧栏简洁预览
    for pat in ["**", "__", "~~", "`"] {
        out = out.replace(pat, "");
    }
    out.trim().to_string()
}

fn parse_task_line_rust(line: &str) -> Option<ParsedTaskLine> {
    static TASK_RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let re = TASK_RE.get_or_init(|| {
        regex::Regex::new(
            r"^([ \t]{0,3}(?:>[ \t]?)+)?([ \t]*)(?:[-*+]|\d+[.)])[ \t]+\[([ xX])\](?:[ \t]+([\s\S]*)|[ \t]*)$",
        )
        .unwrap()
    });
    let caps = re.captures(line)?;
    let quote_raw = caps.get(1).map(|m| m.as_str()).unwrap_or("");
    let indent_raw = caps.get(2).map(|m| m.as_str()).unwrap_or("");
    let mark_match = caps.get(3)?;
    let mark = mark_match.as_str();
    let text = caps.get(4).map(|m| m.as_str()).unwrap_or("").to_string();
    let quote_key: String = quote_raw
        .chars()
        .filter(|c| *c != ' ' && *c != '\t')
        .collect();
    Some(ParsedTaskLine {
        quote_key,
        indent_cols: indent_cols_of(indent_raw),
        checked: mark == "x" || mark == "X",
        bracket_byte: mark_match.start().saturating_sub(1),
        text,
    })
}

fn extract_task_tags_rust(text: &str) -> Vec<String> {
    static TAG_RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let tag_re = TAG_RE.get_or_init(|| {
        regex::Regex::new(
            r##"(?:^|[\s,，、。；;：！？（【「『(])#([^\s#`\[\](){}<>,.;:!?'"，。；：！？、（）【】「」『』]+)"##,
        )
        .unwrap()
    });
    let cleaned = strip_inline_code_and_urls(text);
    let mut found = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for caps in tag_re.captures_iter(&cleaned) {
        let tok = caps[1].trim();
        if is_valid_tag_token(tok) && seen.insert(tok.to_lowercase()) {
            found.push(tok.to_string());
        }
    }
    found
}

fn scan_doc_tasks(content: &str) -> (Vec<TaskGroupEntry>, TaskStats, Vec<String>) {
    static ATX_RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    static SETEXT_RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    static HR_RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    static LIST_ANY_RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let atx_re = ATX_RE.get_or_init(|| {
        regex::Regex::new(r"^(#{1,6})\s+(.*?)(?:\s+#+)?\s*$").unwrap()
    });
    let setext_re = SETEXT_RE.get_or_init(|| regex::Regex::new(r"^\s{0,3}(=+|-+)\s*$").unwrap());
    let hr_re = HR_RE
        .get_or_init(|| regex::Regex::new(r"^\s{0,3}((-\s*){3,}|(\*\s*){3,}|(_\s*){3,})$").unwrap());
    let list_any_re = LIST_ANY_RE.get_or_init(|| {
        regex::Regex::new(r"^([ \t]{0,3}(?:>[ \t]?)+)?[ \t]*(?:[-*+]|\d+[.)])[ \t]+").unwrap()
    });

    let lines: Vec<&str> = content.lines().collect();
    let mut idx = 0usize;
    if lines.len() >= 3
        && lines[0]
            .trim_start_matches('\u{feff}')
            .trim()
            == "---"
    {
        for (j, l) in lines.iter().enumerate().skip(1) {
            let t = l.trim();
            if t == "---" || t == "..." {
                idx = j + 1;
                break;
            }
        }
    }

    struct RawGroup {
        id: String,
        title: String,
        level: usize,
        heading_line: usize,
        items: Vec<(TaskItemEntry, String, usize)>,
    }

    let mut groups: Vec<RawGroup> = vec![RawGroup {
        id: "ungrouped".to_string(),
        title: String::new(),
        level: 0,
        heading_line: 0,
        items: Vec::new(),
    }];

    let mut fence: Option<(char, usize)> = None;
    let mut all_tags: Vec<String> = Vec::new();
    let mut last_task_meta: Option<(String, usize)> = None;

    while idx < lines.len() {
        let line_no = idx + 1;
        let line = lines[idx];
        let trimmed = line.trim_start();
        if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
            let ch = trimmed.chars().next().unwrap_or('`');
            let len = trimmed.chars().take_while(|&c| c == ch).count();
            if len >= 3 {
                if let Some((fch, flen)) = fence {
                    if fch == ch && len >= flen && trimmed[len..].trim().is_empty() {
                        fence = None;
                    }
                } else {
                    fence = Some((ch, len));
                }
                last_task_meta = None;
                idx += 1;
                continue;
            }
        }
        if fence.is_some() {
            idx += 1;
            continue;
        }

        if let Some(caps) = atx_re.captures(line) {
            let level = caps[1].len();
            let title = strip_simple_inline_md(&caps[2]);
            groups.push(RawGroup {
                id: format!("heading-{}", line_no),
                title,
                level,
                heading_line: line_no,
                items: Vec::new(),
            });
            last_task_meta = None;
            idx += 1;
            continue;
        }

        if idx + 1 < lines.len()
            && !line.trim().is_empty()
            && !hr_re.is_match(line)
            && !list_any_re.is_match(line)
            && !trimmed.starts_with('>')
            && setext_re.is_match(lines[idx + 1])
        {
            let level = if lines[idx + 1].contains('=') { 1 } else { 2 };
            let title = strip_simple_inline_md(line);
            groups.push(RawGroup {
                id: format!("heading-{}", line_no),
                title,
                level,
                heading_line: line_no,
                items: Vec::new(),
            });
            last_task_meta = None;
            idx += 2;
            continue;
        }

        if let Some(parsed) = parse_task_line_rust(line) {
            let tags = extract_task_tags_rust(&parsed.text);
            all_tags.extend(tags.iter().cloned());
            let plain_text = strip_simple_inline_md(&parsed.text);
            let item = TaskItemEntry {
                id: format!("line-{}", line_no),
                line: line_no,
                checked: parsed.checked,
                text: parsed.text,
                plain_text,
                depth: 0,
                parent_line: None,
                ancestor_lines: Vec::new(),
                child_stats: TaskStats::default(),
                tags,
                notes: Vec::new(),
            };
            last_task_meta = Some((parsed.quote_key.clone(), parsed.indent_cols));
            if let Some(g) = groups.last_mut() {
                g.items.push((item, parsed.quote_key, parsed.indent_cols));
            }
            idx += 1;
            continue;
        }

        if let Some((ref qk, task_indent)) = last_task_meta {
            if !line.trim().is_empty()
                && !hr_re.is_match(line)
                && !list_any_re.is_match(line)
                && !atx_re.is_match(line)
            {
                let rest = if qk.is_empty() {
                    if trimmed.starts_with('>') {
                        None
                    } else {
                        Some(line)
                    }
                } else {
                    let mut rest_s = line;
                    let mut got_q = String::new();
                    loop {
                        let t = rest_s.trim_start_matches([' ', '\t']);
                        if let Some(after) = t.strip_prefix('>') {
                            got_q.push('>');
                            rest_s = after.strip_prefix([' ', '\t']).unwrap_or(after);
                        } else {
                            break;
                        }
                    }
                    if got_q == *qk { Some(rest_s) } else { None }
                };
                if let Some(r) = rest {
                    let lead: String = r.chars().take_while(|c| *c == ' ' || *c == '\t').collect();
                    if !lead.is_empty() && indent_cols_of(&lead) > task_indent {
                        if let Some(g) = groups.last_mut() {
                            if let Some((last_item, _, _)) = g.items.last_mut() {
                                last_item.notes.push(TaskNoteLine {
                                    line: line_no,
                                    text: r.trim().to_string(),
                                });
                            }
                        }
                        idx += 1;
                        continue;
                    }
                }
            }
        }

        last_task_meta = None;
        idx += 1;
    }

    let mut out_groups = Vec::new();
    let mut doc_total = 0usize;
    let mut doc_done = 0usize;

    for raw in groups {
        if raw.items.is_empty() {
            continue;
        }
        let mut items: Vec<TaskItemEntry> = Vec::with_capacity(raw.items.len());
        let mut stack: Vec<(usize, String, usize, Vec<usize>)> = Vec::new();
        for (mut item, qk, indent_cols) in raw.items {
            while let Some((_, sqk, sindent, _)) = stack.last() {
                if sqk != &qk || *sindent >= indent_cols {
                    stack.pop();
                } else {
                    break;
                }
            }
            if let Some((pline, _, _, panc)) = stack.last() {
                item.parent_line = Some(*pline);
                item.depth = stack.len();
                let mut ancs = panc.clone();
                ancs.push(*pline);
                item.ancestor_lines = ancs;
            }
            let cur_line = item.line;
            let cur_anc = item.ancestor_lines.clone();
            stack.push((cur_line, qk, indent_cols, cur_anc));
            items.push(item);
        }

        let line_to_idx: std::collections::HashMap<usize, usize> = items
            .iter()
            .enumerate()
            .map(|(i, it)| (it.line, i))
            .collect();
        let snapshot: Vec<(bool, Vec<usize>)> = items
            .iter()
            .map(|it| (it.checked, it.ancestor_lines.clone()))
            .collect();
        for (checked, ancs) in snapshot {
            for anc_line in ancs {
                if let Some(&ai) = line_to_idx.get(&anc_line) {
                    items[ai].child_stats.total += 1;
                    if checked {
                        items[ai].child_stats.done += 1;
                    } else {
                        items[ai].child_stats.open += 1;
                    }
                }
            }
        }

        let g_total = items.len();
        let g_done = items.iter().filter(|it| it.checked).count();
        doc_total += g_total;
        doc_done += g_done;
        out_groups.push(TaskGroupEntry {
            id: raw.id,
            title: raw.title,
            level: raw.level,
            heading_line: raw.heading_line,
            stats: TaskStats {
                total: g_total,
                done: g_done,
                open: g_total - g_done,
            },
            items,
        });
    }

    (
        out_groups,
        TaskStats {
            total: doc_total,
            done: doc_done,
            open: doc_total - doc_done,
        },
        all_tags,
    )
}

/// 扫描工作区内所有 Markdown 文件的任务列表，返回按文件→标题分组的聚合索引。
pub fn scan_workspace_tasks(dir: &str) -> Result<WorkspaceTasksIndex, AnyErr> {
    let root = Path::new(dir);
    if !root.is_dir() {
        return Ok(WorkspaceTasksIndex::default());
    }

    let mut files: Vec<TaskFileEntry> = Vec::new();
    let mut tag_map: std::collections::HashMap<String, (String, usize)> =
        std::collections::HashMap::new();
    let mut total = 0usize;
    let mut done = 0usize;
    let mut stack = vec![(root.to_path_buf(), 0usize)];

    while let Some((cur, depth)) = stack.pop() {
        if depth > MAX_SEARCH_DEPTH {
            continue;
        }
        let Ok(entries) = fs::read_dir(&cur) else { continue };
        for ent in entries.flatten() {
            if ent.file_type().is_ok_and(|ft| ft.is_symlink()) {
                continue;
            }
            let path = ent.path();
            let name = ent.file_name().to_string_lossy().to_string();
            if name.starts_with('.') {
                continue;
            }
            let Ok(meta) = ent.metadata() else { continue };
            if meta.is_dir() {
                if is_skipped_search_dir(&name) || depth >= MAX_SEARCH_DEPTH {
                    continue;
                }
                stack.push((path, depth + 1));
                continue;
            }
            let ext = path
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| e.to_ascii_lowercase())
                .unwrap_or_default();
            if !matches!(ext.as_str(), "md" | "markdown") || meta.len() > SEARCHABLE_MAX {
                continue;
            }
            let Ok(bytes) = fs::read(&path) else { continue };
            let (content, _) = decode_text(&bytes);
            let (groups, fstats, doc_tags) = scan_doc_tasks(&content);
            if groups.is_empty() {
                continue;
            }
            total += fstats.total;
            done += fstats.done;
            for tok in doc_tags {
                let key = tok.to_lowercase();
                let entry = tag_map.entry(key).or_insert_with(|| (tok, 0));
                entry.1 += 1;
            }
            files.push(TaskFileEntry {
                path: pstr(&path),
                name,
                stats: fstats,
                groups,
            });
        }
    }

    // 有未完成待办的文件排前面，再按文件名升序
    files.sort_by(|a, b| {
        let a_open = a.stats.open > 0;
        let b_open = b.stats.open > 0;
        b_open
            .cmp(&a_open)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    let mut tags: Vec<TaskTagCount> = tag_map
        .into_values()
        .map(|(tag, count)| TaskTagCount { tag, count })
        .collect();
    tags.sort_by(|a, b| {
        b.count
            .cmp(&a.count)
            .then_with(|| a.tag.to_lowercase().cmp(&b.tag.to_lowercase()))
    });

    Ok(WorkspaceTasksIndex {
        files,
        stats: TaskStats {
            total,
            done,
            open: total - done,
        },
        tags,
    })
}

/// 乐观锁跨文件原子切换指定行的任务勾选状态，完整保留原编码与行尾换行符（LF/CRLF）。
pub fn toggle_task_in_file(
    path: &str,
    line: usize,
    expected_checked: bool,
    expected_text: &str,
) -> Result<ToggleTaskResult, AnyErr> {
    if line == 0 {
        return Err("无效的任务行号".into());
    }
    let pb = PathBuf::from(path);
    if !pb.is_absolute() {
        return Err("非法文件路径".into());
    }
    let ext = pb
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();
    if !matches!(ext.as_str(), "md" | "markdown") {
        return Err("仅支持修改 Markdown 文档中的任务".into());
    }

    let bytes = fs::read(&pb)?;
    let (content, encoding) = decode_text(&bytes);

    // 保留每一行的原始换行符片段，精确只修改目标行的单个勾选字符
    let mut segments: Vec<String> = Vec::new();
    let mut cur_line = 0usize;
    let mut found_and_updated = false;
    let next_checked = !expected_checked;

    for raw_seg in content.split_inclusive('\n') {
        cur_line += 1;
        if cur_line == line {
            let (body, eol) = if let Some(s) = raw_seg.strip_suffix("\r\n") {
                (s, "\r\n")
            } else if let Some(s) = raw_seg.strip_suffix('\n') {
                (s, "\n")
            } else {
                (raw_seg, "")
            };
            let Some(parsed) = parse_task_line_rust(body) else {
                return Err("任务所在行已变化，已自动刷新，请重试".into());
            };
            if parsed.checked != expected_checked
                || (!expected_text.trim().is_empty() && parsed.text.trim() != expected_text.trim())
            {
                return Err("任务所在行已被外部修改，已自动刷新，请重试".into());
            }
            let mark_idx = parsed.bracket_byte + 1;
            if mark_idx >= body.len() {
                return Err("任务标记位置异常，无法写回".into());
            }
            let mut updated_line = String::with_capacity(body.len() + eol.len());
            updated_line.push_str(&body[..mark_idx]);
            updated_line.push(if next_checked { 'x' } else { ' ' });
            updated_line.push_str(&body[mark_idx + 1..]);
            updated_line.push_str(eol);
            segments.push(updated_line);
            found_and_updated = true;
        } else {
            segments.push(raw_seg.to_string());
        }
    }

    if !found_and_updated {
        return Err("未找到目标任务行，可能已被删除或修改".into());
    }

    let updated = segments.concat();
    let encoded = encode_for_save(&updated, &encoding)?;
    let written = write_bytes_atomic(path, &encoded)?;

    Ok(ToggleTaskResult {
        path: written,
        line,
        checked: next_checked,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn search_matcher_modes() {
        let plain = SearchOpts::default();
        // 默认不区分大小写的子串匹配；正则元字符按字面处理
        let m = build_matcher("Foo", &plain).unwrap();
        assert!(m.is_match("foo bar"));
        let m = build_matcher("a.b", &plain).unwrap();
        assert!(m.is_match("a.b"));
        assert!(!m.is_match("axb"));
        // 区分大小写
        let cs = SearchOpts { match_case: true, ..Default::default() };
        let m = build_matcher("Foo", &cs).unwrap();
        assert!(m.is_match("Foo"));
        assert!(!m.is_match("foo"));
        // 全词
        let ww = SearchOpts { whole_word: true, ..Default::default() };
        let m = build_matcher("foo", &ww).unwrap();
        assert!(m.is_match("a foo b"));
        assert!(!m.is_match("afoo"));
        // 正则
        let re = SearchOpts { regex: true, ..Default::default() };
        let m = build_matcher(r"^#\s+\w+", &re).unwrap();
        assert!(m.is_match("# Title"));
        assert!(!m.is_match("text # Title"));
        assert!(build_matcher("([", &re).is_err());
    }

    #[test]
    fn utf8_passthrough() {
        let text = "# 标题\n\n正文 with ASCII\n";
        let (decoded, enc) = decode_text(text.as_bytes());
        assert_eq!(decoded, text);
        assert_eq!(enc, "utf-8");
        assert_eq!(encode_for_save(text, "utf-8").unwrap(), text.as_bytes());
    }

    #[test]
    fn gbk_roundtrip() {
        let text = "# 中文笔记\n\nGBK 编码的正文。\n";
        let (gbk, _, unmappable) = encoding_rs::GBK.encode(text);
        assert!(!unmappable);
        let (decoded, enc) = decode_text(&gbk);
        assert_eq!(enc, "gbk");
        assert_eq!(decoded, text);
        // 按检测出的编码写回，字节与原文一致
        assert_eq!(encode_for_save(&decoded, &enc).unwrap(), gbk.into_owned());
    }

    #[test]
    fn utf16le_roundtrip_with_bom() {
        let text = "# 标题\n正文\n";
        let mut bytes = vec![0xFF, 0xFE];
        for unit in text.encode_utf16() {
            bytes.extend_from_slice(&unit.to_le_bytes());
        }
        let (decoded, enc) = decode_text(&bytes);
        assert_eq!(decoded, text);
        assert!(enc.starts_with("utf-16"));
        let saved = encode_for_save(&decoded, &enc).unwrap();
        assert_eq!(&saved[..2], &[0xFF, 0xFE]);
        let (again, _) = decode_text(&saved);
        assert_eq!(again, text);
    }

    #[test]
    fn unmappable_char_errors_instead_of_replacing() {
        // emoji 在 GBK 里无法表示：必须报错提示另存 UTF-8，而不是静默变问号
        let err = encode_for_save("你好 🙂", "gbk").unwrap_err();
        assert!(err.to_string().contains("另存为"));
    }

    #[test]
    fn inside_fs_path_rejects_parent_traversal() {
        assert!(inside_fs_path(r"C:\notes", r"C:\notes\sub\a.md"));
        assert!(inside_fs_path(r"D:\", r"D:\a.md"));
        assert!(!inside_fs_path(r"C:\notes", r"C:\notes\..\secret.md"));
        assert!(!inside_fs_path(r"C:\notes", r"C:\notes2\a.md"));
    }

    #[test]
    fn decode_head_text_preserves_utf8_when_truncated_mid_char() {
        let s = "中文标题测试内容".repeat(100);
        let bytes = s.as_bytes();
        // 故意在多字节 UTF-8 字符中间截断（例如 700 字节）
        let decoded = decode_head_text(&bytes[..700]);
        assert!(decoded.starts_with("中文标题测试内容"));
        assert!(!decoded.contains('\u{FFFD}'));
    }

    #[test]
    fn read_head_bytes_truncates_large_file() {
        let dir = std::env::temp_dir().join(format!("plume-head-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("sample.md");
        fs::write(&file, vec![b'a'; 2048]).unwrap();
        let head = read_head_bytes(&pstr(&file), 700).unwrap();
        assert_eq!(head.len(), 700);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn read_bounded_bytes_enforces_absolute_and_max_size() {
        assert!(read_bounded_bytes("relative/a.png", 1024).is_err());
        let dir = std::env::temp_dir().join(format!("plume-bounded-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let small = dir.join("ok.bin");
        fs::write(&small, vec![1u8; 128]).unwrap();
        assert_eq!(read_bounded_bytes(&pstr(&small), 1024).unwrap().len(), 128);
        assert!(read_bounded_bytes(&pstr(&small), 64).is_err());
        assert!(read_bounded_bytes(&pstr(&dir), 1024).is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn fs_crud_search_and_replace_preserve_gbk_encoding() {
        let root = std::env::temp_dir().join(format!("plume-fsops-crud-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        let root_s = pstr(&root);

        // create_entry / rename_entry / move_entry / list_dir
        let sub = create_entry(&root_s, &root_s, "sub", true).unwrap();
        let doc_a = create_entry(&root_s, &root_s, "alpha.md", false).unwrap();
        assert!(create_entry(&root_s, &root_s, "../escape.md", false).is_err());
        write_text_atomic(&doc_a, "# Alpha\nHello Plume $1 world\n").unwrap();

        // GBK 文档写入
        let gbk_path = root.join("gbk_note.md");
        let (gbk_bytes, _, _) = encoding_rs::GBK.encode("# 中文标题\nHello Plume 旧词\n");
        fs::write(&gbk_path, &gbk_bytes).unwrap();

        let listed = list_dir(&root_s).unwrap();
        assert_eq!(listed.len(), 3);
        assert!(listed[0].dir && listed[0].name == "sub");

        // search_files
        let hits = search_files(&root_s, "Plume", SearchOpts::default()).unwrap();
        assert_eq!(hits.hits.len(), 2);
        assert!(!hits.truncated);

        // 非正则替换不得把 "$99" 当捕获组展开，且 GBK 文件替换后仍保持 GBK 编码
        let rep = replace_in_files(&root_s, "Plume", "Plume$99", SearchOpts::default()).unwrap();
        assert_eq!(rep.files_changed, 2);
        assert_eq!(rep.replacements, 2);
        let reread_a = read_doc(&doc_a).unwrap();
        assert!(reread_a.content.contains("Plume$99"));
        let reread_gbk = read_doc(&pstr(&gbk_path)).unwrap();
        assert_eq!(reread_gbk.encoding, "gbk");
        assert!(reread_gbk.content.contains("Plume$99 旧词"));

        // rename + move + 禁止目录移入自身
        let renamed = rename_entry(&root_s, &doc_a, "beta.md").unwrap();
        assert!(renamed.ends_with("beta.md"));
        let moved = move_entry(&root_s, &renamed, &sub).unwrap();
        assert!(Path::new(&moved).is_file());
        let nested_sub = create_entry(&root_s, &sub, "child", true).unwrap();
        assert!(move_entry(&root_s, &sub, &nested_sub).is_err());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn rewrite_moved_doc_links_updates_relative_links_and_preserves_anchors_and_code_blocks() {
        let root = std::env::temp_dir().join(format!("plume-relink-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let sub = root.join("sub");
        fs::create_dir_all(&sub).unwrap();
        let root_s = pstr(&root);

        let old_guide = root.join("guide.md");
        let new_guide = sub.join("handbook.md");
        fs::write(&new_guide, "# Handbook\n").unwrap();

        let index_md = root.join("index.md");
        fs::write(
            &index_md,
            "详见 [使用指南](./guide.md#安装) 与代码块：\n```md\n[代码块不改](./guide.md)\n```\n",
        )
        .unwrap();

        let sibling_md = sub.join("other.md");
        fs::write(&sibling_md, "参考 [上级指南](../guide.md)\n").unwrap();

        let res = rewrite_moved_doc_links(&root_s, &pstr(&old_guide), &pstr(&new_guide)).unwrap();
        assert_eq!(res.files_changed, 2);
        assert_eq!(res.replacements, 2);

        let updated_index = fs::read_to_string(&index_md).unwrap();
        assert!(updated_index.contains("[使用指南](./sub/handbook.md#安装)"));
        assert!(updated_index.contains("[代码块不改](./guide.md)"));

        let updated_sibling = fs::read_to_string(&sibling_md).unwrap();
        assert!(updated_sibling.contains("[上级指南](./handbook.md)"));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn scan_knowledge_index_aggregates_yaml_and_inline_tags_and_resolves_backlinks() {
        let root = std::env::temp_dir().join(format!("plume-kg-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let sub = root.join("notes");
        fs::create_dir_all(&sub).unwrap();

        let target_doc = sub.join("architecture.md");
        fs::write(
            &target_doc,
            "---\ntags: [架构/核心, Rust]\n---\n# 系统设计\n颜色 #2563eb 与 #123 不算标签，但 #性能优化 算。\n```rust\n// #代码块内不算\n```\n",
        )
        .unwrap();

        let ref_a = root.join("roadmap.md");
        fs::write(
            &ref_a,
            "# 路线图\n推进 #Rust 落地，详见 [架构设计](./notes/architecture.md#概览)。\n",
        )
        .unwrap();

        let ref_b = sub.join("daily.md");
        fs::write(&ref_b, "今日回顾 [[architecture|架构笔记]] #日常\n").unwrap();

        let idx = scan_knowledge_index(&pstr(&root), Some(&pstr(&target_doc))).unwrap();
        let tag_names: Vec<&str> = idx.tags.iter().map(|t| t.tag.as_str()).collect();
        assert_eq!(idx.tags[0].tag.to_lowercase(), "rust");
        assert_eq!(idx.tags[0].count, 2);
        assert!(tag_names.iter().any(|&t| t == "架构/核心"));
        assert!(tag_names.iter().any(|&t| t == "性能优化"));
        assert!(!tag_names.iter().any(|&t| t == "2563eb" || t == "123" || t == "代码块内不算"));

        assert_eq!(idx.backlinks.len(), 2);
        assert!(idx.backlinks.iter().any(|b| b.name == "roadmap.md"));
        assert!(idx.backlinks.iter().any(|b| b.name == "daily.md"));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn workspace_tasks_scan_and_atomic_toggle_preserves_encoding_and_guards_conflict() {
        let root = std::env::temp_dir().join(format!("plume-tasks-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();

        let done_doc = root.join("archive.md");
        fs::write(&done_doc, "## 归档\n- [x] 已完成任务 #归档\n").unwrap();

        let todo_doc = root.join("todo.md");
        let crlf_md = "---\ntitle: 待完成\n---\r\n## 优冠 11-25\r\n- [ ] 需求调研 #需求\r\n  - [x] 访谈\r\n  - [ ] 写文档\r\n```md\r\n- [ ] 代码块假任务\r\n```\r\n";
        let (gbk_bytes, _, unmappable) = encoding_rs::GBK.encode(crlf_md);
        assert!(!unmappable);
        fs::write(&todo_doc, &gbk_bytes).unwrap();

        let idx = scan_workspace_tasks(&pstr(&root)).unwrap();
        assert_eq!(idx.stats.total, 4);
        assert_eq!(idx.stats.done, 2);
        assert_eq!(idx.stats.open, 2);
        assert_eq!(idx.files.len(), 2);
        // 含未完成任务的文件应排在第一位
        assert_eq!(idx.files[0].name, "todo.md");
        assert_eq!(idx.files[0].groups[0].title, "优冠 11-25");
        assert_eq!(idx.files[0].groups[0].items[0].child_stats.total, 2);
        assert_eq!(idx.files[0].groups[0].items[0].child_stats.done, 1);

        // 乐观锁校验：行号或状态不匹配必须拒绝写盘
        let conflict = toggle_task_in_file(&pstr(&todo_doc), 5, true, "需求调研 #需求");
        assert!(conflict.is_err());

        // 正常勾选翻转：保留 GBK 编码和 CRLF 行尾
        let res = toggle_task_in_file(&pstr(&todo_doc), 5, false, "需求调研 #需求").unwrap();
        assert!(res.checked);

        let after_bytes = fs::read(&todo_doc).unwrap();
        let (decoded, enc) = decode_text(&after_bytes);
        assert_eq!(enc, "gbk");
        assert!(decoded.contains("\r\n- [x] 需求调研 #需求\r\n"));
        assert!(decoded.contains("\r\n  - [x] 访谈\r\n"));

        let _ = fs::remove_dir_all(&root);
    }
}
