import { t } from '../i18n.js';

/** 相对时间与摘要（支持中英文切换）。 */
export function relTime(ms) {
  if (!ms) return '';
  const diff = Date.now() - ms;
  const min = 60000;
  const hour = 60 * min;
  const day = 24 * hour;
  if (diff < min) return t('time.justNow');
  if (diff < hour) return t('time.minsAgo', { n: Math.floor(diff / min) });
  if (diff < day) return t('time.hoursAgo', { n: Math.floor(diff / hour) });
  if (diff < 7 * day) return t('time.daysAgo', { n: Math.floor(diff / day) });
  const d = new Date(ms);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return d.getFullYear() === new Date().getFullYear() ? `${mm}-${dd}` : `${d.getFullYear()}-${mm}-${dd}`;
}

export function fileSnippet(raw, plainInline) {
  if (!raw) return '';
  for (const line of String(raw).split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    if (/^(`{3,}|~{3,})/.test(t)) continue;
    if (/^!\[/.test(t)) continue;
    if (/^\|/.test(t)) continue;
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) continue;
    const clean = plainInline(
      t.replace(/^\s{0,3}#{1,6}\s*/, '').replace(/^>\s*/, '').replace(/^([-*+]|\d+[.)])\s+/, ''),
    );
    if (clean) return clean;
  }
  return '';
}

export const stripMdExt = (name) => name.replace(/\.(md|markdown|txt)$/i, '');

export const TREE_SORT_KEY = 'plume.treeSort.v1';

export const TREE_SORT_MODES = ['name-asc', 'name-desc', 'mtime-desc', 'mtime-asc'];

const zhCollator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });

/**
 * 按指定方式排序文件树节点（始终保持目录在前、文件在后）。
 * @param {Array<{name?: string, dir?: boolean, mtime?: number}>} entries
 * @param {'name-asc'|'name-desc'|'mtime-desc'|'mtime-asc'} mode
 */
export function sortTreeEntries(entries, mode = 'name-asc') {
  if (!Array.isArray(entries)) return entries;
  const list = entries.slice();
  list.sort((a, b) => {
    const dirDiff = Number(!!b?.dir) - Number(!!a?.dir);
    if (dirDiff !== 0) return dirDiff;
    if (mode === 'mtime-desc' || mode === 'mtime-asc') {
      const ma = Number(a?.mtime || 0);
      const mb = Number(b?.mtime || 0);
      if (ma !== mb) return mode === 'mtime-desc' ? mb - ma : ma - mb;
    }
    const cmp = zhCollator.compare(String(a?.name || ''), String(b?.name || ''));
    return mode === 'name-desc' ? -cmp : cmp;
  });
  return list;
}

/** 校验拖拽移动是否合法：禁止把目录拖进自身或其子目录，也不必移动已在目标目录下的直接子项。 */
export function canDropIntoDir(sourcePath, targetDir) {
  if (!sourcePath || !targetDir) return false;
  const norm = (p) => String(p).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  const src = norm(sourcePath);
  const dst = norm(targetDir);
  if (!src || !dst) return false;
  if (src === dst || dst.startsWith(src + '/')) return false;
  const parent = src.replace(/\/[^/]+$/, '');
  if (parent === dst) return false;
  return true;
}
