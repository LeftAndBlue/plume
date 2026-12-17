//! 本地历史版本快照（Time Machine）：
//! 按文档路径哈希在应用数据目录 `snapshots/<doc_hash>/` 下保存最近 25 份历史版本，
//! 防止误删内容触发自动保存并关闭标签后无法通过 Undo 找回。

use crate::fs_ops::{write_bytes_atomic, AnyErr};
use serde::{Deserialize, Serialize};
use std::collections::hash_map::DefaultHasher;
use std::fs;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

const MAX_SNAPSHOTS_PER_DOC: usize = 25;
const MAX_SNAPSHOT_BYTES: usize = 2 * 1024 * 1024;
const MIN_AUTO_INTERVAL_MS: i64 = 120_000; // 自动保存最小快照间隔 2 分钟

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotMeta {
    pub id: String,
    pub created_at: i64,
    pub bytes: usize,
    pub lines: usize,
    pub content_hash: String,
    pub label: String,
    pub preview: String,
}

#[derive(Serialize, Deserialize, Default)]
struct SnapshotIndex {
    path: String,
    items: Vec<SnapshotMeta>,
}

fn norm_doc_key(p: &str) -> String {
    let s = p.replace('/', "\\").trim().to_lowercase();
    s.trim_end_matches('\\').to_string()
}

fn hash_hex(data: &[u8]) -> String {
    let mut h1 = DefaultHasher::new();
    data.hash(&mut h1);
    let a = h1.finish();
    let mut h2 = DefaultHasher::new();
    data.len().hash(&mut h2);
    0x9e3779b97f4a7c15u64.hash(&mut h2);
    data.hash(&mut h2);
    let b = h2.finish();
    format!("{a:016x}{b:016x}")
}

fn doc_bucket_dir(base_dir: &Path, doc_path: &str) -> PathBuf {
    let key = norm_doc_key(doc_path);
    base_dir.join(&hash_hex(key.as_bytes())[..20])
}

pub fn resolve_snapshots_root(app: &AppHandle) -> Result<PathBuf, AnyErr> {
    let base = app
        .path()
        .app_data_dir()
        .or_else(|_| app.path().app_config_dir())?;
    let dir = base.join("snapshots");
    fs::create_dir_all(&dir)?;
    Ok(dir)
}

fn make_preview(content: &str) -> String {
    let mut out = String::new();
    for part in content.split_whitespace() {
        if !out.is_empty() {
            out.push(' ');
        }
        out.push_str(part);
        if out.chars().count() >= 96 {
            let truncated: String = out.chars().take(96).collect();
            return format!("{truncated}…");
        }
    }
    out
}

fn read_index(bucket: &Path) -> SnapshotIndex {
    let idx_path = bucket.join("index.json");
    fs::read(&idx_path)
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

fn write_index(bucket: &Path, idx: &SnapshotIndex) -> Result<(), AnyErr> {
    fs::create_dir_all(bucket)?;
    let idx_path = bucket.join("index.json");
    let data = serde_json::to_vec_pretty(idx)?;
    write_bytes_atomic(&idx_path.to_string_lossy(), &data)?;
    Ok(())
}

fn safe_snapshot_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// 保存一份文档快照（在 `base_dir` 下按路径分桶）：
/// - `force = false`（自动保存触发）：内容未变或距上次快照不足 2 分钟则跳过，返回 `Ok(None)`；
/// - `force = true`（手动创建快照或恢复前备份）：只要内容与最新一条不同（或列表为空）即立即落盘。
pub fn save_snapshot_in_dir(
    base_dir: &Path,
    doc_path: &str,
    content: &str,
    label: Option<&str>,
    force: bool,
    now_ms: i64,
) -> Result<Option<SnapshotMeta>, AnyErr> {
    if doc_path.trim().is_empty() || !Path::new(doc_path).is_absolute() {
        return Ok(None);
    }
    if content.trim().is_empty() || content.len() > MAX_SNAPSHOT_BYTES {
        return Ok(None);
    }

    let bucket = doc_bucket_dir(base_dir, doc_path);
    let mut index = read_index(&bucket);
    index.path = doc_path.to_string();

    let chash = hash_hex(content.as_bytes());
    if let Some(latest) = index.items.first() {
        if latest.content_hash == chash {
            return Ok(None);
        }
        if !force && (now_ms - latest.created_at).abs() < MIN_AUTO_INTERVAL_MS {
            return Ok(None);
        }
    }

    fs::create_dir_all(&bucket)?;
    let id = format!("snap-{}-{}", now_ms, &chash[..8]);
    let snap_file = bucket.join(format!("{id}.md"));
    write_bytes_atomic(&snap_file.to_string_lossy(), content.as_bytes())?;

    let meta = SnapshotMeta {
        id,
        created_at: now_ms,
        bytes: content.len(),
        lines: content.lines().count().max(1),
        content_hash: chash,
        label: label.unwrap_or("自动快照").trim().to_string(),
        preview: make_preview(content),
    };

    index.items.insert(0, meta.clone());
    while index.items.len() > MAX_SNAPSHOTS_PER_DOC {
        if let Some(removed) = index.items.pop() {
            let _ = fs::remove_file(bucket.join(format!("{}.md", removed.id)));
        }
    }
    write_index(&bucket, &index)?;
    Ok(Some(meta))
}

pub fn list_snapshots_in_dir(base_dir: &Path, doc_path: &str) -> Vec<SnapshotMeta> {
    if doc_path.trim().is_empty() {
        return vec![];
    }
    let bucket = doc_bucket_dir(base_dir, doc_path);
    read_index(&bucket).items
}

pub fn read_snapshot_in_dir(base_dir: &Path, doc_path: &str, id: &str) -> Result<String, AnyErr> {
    if !safe_snapshot_id(id) {
        return Err("非法快照标识".into());
    }
    let bucket = doc_bucket_dir(base_dir, doc_path);
    let file = bucket.join(format!("{id}.md"));
    if !file.is_file() {
        return Err("历史快照不存在或已被清理".into());
    }
    Ok(fs::read_to_string(&file)?)
}

pub fn delete_snapshot_in_dir(base_dir: &Path, doc_path: &str, id: &str) -> Result<bool, AnyErr> {
    if !safe_snapshot_id(id) {
        return Err("非法快照标识".into());
    }
    let bucket = doc_bucket_dir(base_dir, doc_path);
    let mut index = read_index(&bucket);
    let before = index.items.len();
    index.items.retain(|it| it.id != id);
    let _ = fs::remove_file(bucket.join(format!("{id}.md")));
    if index.items.len() != before {
        write_index(&bucket, &index)?;
        Ok(true)
    } else {
        Ok(false)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn snapshot_lifecycle_dedup_throttle_and_prune() {
        let base = std::env::temp_dir().join(format!("plume-hist-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(&base).unwrap();
        let doc_path = if cfg!(windows) {
            r"C:\notes\roadmap.md"
        } else {
            "/tmp/notes/roadmap.md"
        };

        // 1. 初次保存生成快照
        let s1 = save_snapshot_in_dir(&base, doc_path, "# V1\n第一版内容", Some("首次保存"), false, 1_000_000)
            .unwrap()
            .expect("first snapshot");
        assert_eq!(s1.label, "首次保存");

        // 2. 相同内容不重复落盘（即使 force = true）
        let dup = save_snapshot_in_dir(&base, doc_path, "# V1\n第一版内容", Some("手动"), true, 1_500_000).unwrap();
        assert!(dup.is_none());

        // 3. 2 分钟间隔内的自动快照节流跳过，force = true 则立即保存
        let throttled = save_snapshot_in_dir(&base, doc_path, "# V2\n微调", None, false, 1_030_000).unwrap();
        assert!(throttled.is_none());
        let forced = save_snapshot_in_dir(&base, doc_path, "# V2\n手动检查点", Some("手动快照"), true, 1_030_000)
            .unwrap()
            .expect("forced snapshot");
        assert_eq!(read_snapshot_in_dir(&base, doc_path, &forced.id).unwrap(), "# V2\n手动检查点");

        // 4. 超过 25 条上限时自动淘汰最旧快照文件
        for idx in 0..28 {
            let ts = 2_000_000 + idx * 200_000;
            save_snapshot_in_dir(&base, doc_path, &format!("# Iter {idx}\nbody"), None, false, ts).unwrap();
        }
        let list = list_snapshots_in_dir(&base, doc_path);
        assert_eq!(list.len(), MAX_SNAPSHOTS_PER_DOC);
        assert!(read_snapshot_in_dir(&base, doc_path, &s1.id).is_err(), "最旧快照文件应已被自动淘汰");

        // 5. 删除单条快照
        let top_id = list[0].id.clone();
        assert!(delete_snapshot_in_dir(&base, doc_path, &top_id).unwrap());
        assert_eq!(list_snapshots_in_dir(&base, doc_path).len(), MAX_SNAPSHOTS_PER_DOC - 1);

        let _ = fs::remove_dir_all(&base);
    }
}
