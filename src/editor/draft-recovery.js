/**
 * 多文档未保存草稿恢复列表（分键存储 + 向下兼容旧版）：
 * - 索引键 `DRAFT_INDEX_KEY` 仅存精简元数据（< 2KB），每篇草稿正文独立存入 `DRAFT_BODY_PREFIX + id`
 * - 每次编辑停顿仅写当前文档的正文键与轻量索引，避免 700ms 反复序列化全部 12 份历史长文
 * - 向下兼容读取旧版 `DRAFT_LIST_KEY` 与单条 `DRAFT_KEY`，并在写入/清理时平滑迁移
 * - 存储配额紧张时自动淘汰最旧条目正文；单条超大草稿写不下时保留既有历史草稿不清空
 */
import { DRAFT_BODY_PREFIX, DRAFT_INDEX_KEY, DRAFT_KEY, DRAFT_LIST_KEY } from './storage-keys.js';

export const MAX_DRAFTS = 12;

function getStorage(storage) {
  if (storage) return storage;
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function draftIdForPath(path) {
  if (!path) return 'untitled';
  const raw = String(path);
  if (/^untitled:\/\//i.test(raw)) return raw.toLowerCase();
  return 'file:' + raw.replace(/\\/g, '/').toLowerCase();
}

export function draftBodyKey(id) {
  return DRAFT_BODY_PREFIX + id;
}

export function draftPreviewText(content, maxLen = 84) {
  const flat = String(content || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!flat) return '（空白草稿）';
  return flat.length > maxLen ? flat.slice(0, maxLen) + '…' : flat;
}

function normalizeMeta(it) {
  const id = it.id || draftIdForPath(it.path);
  return {
    id,
    path: typeof it.path === 'string' ? it.path : null,
    name: it.name || (it.path ? String(it.path).split(/[\\/]/).pop() : '未命名.md'),
    eol: it.eol === '\r\n' ? '\r\n' : '\n',
    bom: !!it.bom,
    encoding: typeof it.encoding === 'string' && it.encoding ? it.encoding : 'utf-8',
    updatedAt: Number(it.updatedAt) || Date.now(),
  };
}

function readIndex(store) {
  try {
    const raw = store.getItem(DRAFT_INDEX_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out = [];
    const seen = new Set();
    for (const it of parsed) {
      if (!it || typeof it !== 'object') continue;
      const meta = normalizeMeta(it);
      if (seen.has(meta.id)) continue;
      seen.add(meta.id);
      out.push(meta);
    }
    return out;
  } catch {
    return [];
  }
}

function writeIndex(store, metas) {
  if (!metas.length) {
    try {
      store.removeItem(DRAFT_INDEX_KEY);
    } catch {
      /* ignore */
    }
    return true;
  }
  try {
    store.setItem(DRAFT_INDEX_KEY, JSON.stringify(metas.slice(0, MAX_DRAFTS)));
    return true;
  } catch {
    return false;
  }
}

function removeBody(store, id) {
  try {
    store.removeItem(draftBodyKey(id));
  } catch {
    /* ignore */
  }
}

export function loadDraftList(storage) {
  const store = getStorage(storage);
  if (!store) return [];
  const items = [];
  const seen = new Set();

  // 1. 新版分键存储：读轻量索引 + 按 id 取对应正文键
  for (const meta of readIndex(store)) {
    try {
      const content = store.getItem(draftBodyKey(meta.id));
      if (typeof content !== 'string') continue;
      seen.add(meta.id);
      items.push({ ...meta, content });
    } catch {
      /* ignore */
    }
  }

  // 2. 向下兼容旧版整数组存储键
  try {
    const raw = store.getItem(DRAFT_LIST_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const it of parsed) {
          if (!it || typeof it.content !== 'string') continue;
          const meta = normalizeMeta(it);
          if (seen.has(meta.id)) continue;
          seen.add(meta.id);
          items.push({ ...meta, content: it.content });
        }
      }
    }
  } catch {
    /* 损坏数据忽略 */
  }

  // 3. 向下兼容旧版单条草稿键
  try {
    const legacy = JSON.parse(store.getItem(DRAFT_KEY) || 'null');
    if (legacy && typeof legacy.content === 'string') {
      const meta = normalizeMeta(legacy);
      if (!seen.has(meta.id)) {
        seen.add(meta.id);
        items.push({ ...meta, content: legacy.content });
      }
    }
  } catch {
    /* ignore */
  }

  items.sort((a, b) => b.updatedAt - a.updatedAt);
  return items.slice(0, MAX_DRAFTS);
}

/** 将历史旧键条目平滑落入分键，便于后续统一 O(1) 维护与配额淘汰。 */
function ensureMigrated(store) {
  const hasLegacyList = !!store.getItem(DRAFT_LIST_KEY);
  const hasLegacySingle = !!store.getItem(DRAFT_KEY);
  if (!hasLegacyList && !hasLegacySingle) return readIndex(store);

  const all = loadDraftList(store);
  const metas = [];
  for (const item of all) {
    const meta = normalizeMeta(item);
    try {
      if (store.getItem(draftBodyKey(meta.id)) === null) {
        store.setItem(draftBodyKey(meta.id), item.content);
      }
      metas.push(meta);
    } catch {
      /* 配额紧时保留已落盘条目 */
    }
  }
  if (metas.length) writeIndex(store, metas);
  try {
    store.removeItem(DRAFT_LIST_KEY);
    store.removeItem(DRAFT_KEY);
  } catch {
    /* ignore */
  }
  return metas;
}

export function upsertDraftEntry(entry, storage) {
  if (!entry || typeof entry.content !== 'string') return [];
  const store = getStorage(storage);
  const nextMeta = normalizeMeta(entry);
  const next = { ...nextMeta, content: entry.content };
  if (!store) return [next];

  const existingMetas = ensureMigrated(store)
    .filter((m) => m.id !== nextMeta.id)
    .sort((a, b) => b.updatedAt - a.updatedAt);

  // 超出 MAX_DRAFTS 上限的旧条目先清理正文键
  while (existingMetas.length >= MAX_DRAFTS) {
    const dropped = existingMetas.pop();
    if (dropped) removeBody(store, dropped.id);
  }

  // 尝试单键写入当前草稿正文；若单条自身超配额，绝不破坏已有历史草稿
  let wroteBody = false;
  const evicted = [];
  while (!wroteBody) {
    try {
      store.setItem(draftBodyKey(nextMeta.id), entry.content);
      wroteBody = true;
    } catch {
      const oldest = existingMetas.pop();
      if (!oldest) break;
      const oldBody = store.getItem(draftBodyKey(oldest.id));
      evicted.push({ meta: oldest, body: oldBody });
      removeBody(store, oldest.id);
    }
  }

  if (!wroteBody) {
    // 单条新草稿本身超容：尽量恢复刚淘汰的历史条目，保护旧草稿不丢失
    for (let i = evicted.length - 1; i >= 0; i--) {
      const { meta, body } = evicted[i];
      if (typeof body === 'string') {
        try {
          store.setItem(draftBodyKey(meta.id), body);
          existingMetas.push(meta);
        } catch {
          /* ignore */
        }
      }
    }
    existingMetas.sort((a, b) => b.updatedAt - a.updatedAt);
    writeIndex(store, existingMetas);
    return loadDraftList(store);
  }

  const nextMetas = [nextMeta, ...existingMetas].slice(0, MAX_DRAFTS);
  writeIndex(store, nextMetas);
  return loadDraftList(store);
}

export function removeDraftEntry(idOrPath, storage) {
  const store = getStorage(storage);
  const raw = String(idOrPath || '');
  const targetId =
    raw.startsWith('file:') || /^untitled:\/\//i.test(raw) || idOrPath === 'untitled'
      ? raw.toLowerCase()
      : draftIdForPath(idOrPath);
  if (!store) return [];

  const existingMetas = ensureMigrated(store);
  removeBody(store, targetId);
  const remainingMetas = existingMetas.filter((m) => m.id !== targetId);
  writeIndex(store, remainingMetas);
  // 兜底清除可能残留的旧单条键
  try {
    const legacy = JSON.parse(store.getItem(DRAFT_KEY) || 'null');
    if (legacy && draftIdForPath(legacy.path) === targetId) {
      store.removeItem(DRAFT_KEY);
    }
  } catch {
    /* ignore */
  }
  return loadDraftList(store);
}

export function clearAllDraftEntries(storage) {
  const store = getStorage(storage);
  if (!store) return;
  for (const meta of readIndex(store)) {
    removeBody(store, meta.id);
  }
  try {
    store.removeItem(DRAFT_INDEX_KEY);
    store.removeItem(DRAFT_LIST_KEY);
    store.removeItem(DRAFT_KEY);
  } catch {
    /* ignore */
  }
}
