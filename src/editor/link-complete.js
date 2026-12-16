/**
 * 锚点与本地 Markdown 文档链接补全 & 路径解析（纯函数，便于独立单测）：
 * - 输入 `](#query` 自动联想当前文档所有标题锚点（`#slug`）
 * - 输入 `[[query` 或 `](./query` / `](../query` 自动联想工作区内的 Markdown 文档并生成标准相对路径链接
 * - `resolveLocalLinkTarget` 解析相对/绝对本地 `.md` 路径与 `#anchor`，供 `openLink` 直接跳转打开
 */
import { slugify } from './slugify.js';

const DOC_EXT_RE = /\.(?:md|markdown|txt)$/i;

/** 识别当前光标前是否命中锚点/文档链接补全触发器。 */
export function matchLinkTrigger(lineText, lineFrom, cursorOffset) {
  const before = String(lineText || '').slice(0, cursorOffset);

  // 1. 页内锚点补全：[文字](#query
  const anchorMatch = /\[[^\]\n]*\]\(#([^)\s\n]*)$/.exec(before);
  if (anchorMatch) {
    const query = anchorMatch[1];
    return {
      kind: 'anchor',
      query,
      from: lineFrom + cursorOffset - query.length,
      to: lineFrom + cursorOffset,
    };
  }

  // 2. WikiLink 快捷文档补全：[[query（确认后展开为标准 Markdown 相对链接）
  const wikiMatch = /\[\[([^\]\n]*)$/.exec(before);
  if (wikiMatch) {
    const query = wikiMatch[1];
    return {
      kind: 'wikilink',
      query,
      from: lineFrom + cursorOffset - wikiMatch[0].length,
      to: lineFrom + cursorOffset,
    };
  }

  // 3. 相对路径文档补全：[文字](./query 或 [文字](../query
  const relMatch = /\[[^\]\n]*\]\((\.\.?\/[^)#\s\n]*)$/.exec(before);
  if (relMatch) {
    const query = relMatch[1];
    return {
      kind: 'doclink',
      query,
      from: lineFrom + cursorOffset - query.length,
      to: lineFrom + cursorOffset,
    };
  }

  return null;
}

/** 根据文档标题列表筛选锚点候选，复用 slugify 保证重名编号与点击跳转完全一致。 */
export function filterAnchorCandidates(headings, query = '', limit = 16) {
  if (!Array.isArray(headings) || !headings.length) return [];
  const used = new Set();
  const q = String(query || '').trim().toLowerCase();
  const out = [];
  for (const h of headings) {
    const text = String(h.text || '').trim();
    if (!text) continue;
    const slug = slugify(text, used);
    if (!q || text.toLowerCase().includes(q) || slug.toLowerCase().includes(q)) {
      out.push({
        level: h.level,
        label: text,
        slug,
        hint: `H${h.level} · #${slug}`,
      });
      if (out.length >= limit) break;
    }
  }
  return out;
}

function normSlash(p) {
  return String(p || '').replace(/\\/g, '/').replace(/\/+$/, '');
}

/** 计算 fromDir 到 targetPath 的 POSIX 风格相对路径（优先同目录 `./` 省略或子目录路径）。 */
export function computeRelativeDocPath(fromDir, targetPath) {
  const to = normSlash(targetPath);
  if (!to) return '';
  const from = normSlash(fromDir);
  if (!from) return to.split('/').pop() || to;

  const fromParts = from.split('/').filter(Boolean);
  const toParts = to.split('/').filter(Boolean);
  // 不同盘符（Windows C: vs D:）无法生成相对路径，退回标准斜杠路径
  if (/^[a-zA-Z]:$/.test(fromParts[0] || '') && /^[a-zA-Z]:$/.test(toParts[0] || '')) {
    if (fromParts[0].toLowerCase() !== toParts[0].toLowerCase()) return to;
  }

  let i = 0;
  while (
    i < fromParts.length &&
    i < toParts.length - 1 &&
    fromParts[i].toLowerCase() === toParts[i].toLowerCase()
  ) {
    i++;
  }
  const ups = fromParts.length - i;
  const tail = toParts.slice(i);
  const rel = [...Array(ups).fill('..'), ...tail].join('/');
  return ups === 0 ? `./${rel}` : rel;
}

/** 对带空格或括号的相对路径格式化为合法 Markdown 链接目标。 */
export function formatMarkdownHref(relPath) {
  const s = String(relPath || '').trim();
  if (!s) return '';
  return /[\s()]/.test(s) ? `<${s}>` : s;
}

/** 筛选本地 Markdown 文档候选并附带相对路径。 */
export function filterDocCandidates(files, query = '', currentDocDir = '', currentDocPath = '', limit = 14) {
  if (!Array.isArray(files) || !files.length) return [];
  const q = String(query || '').replace(/^\.\.?\/+/, '').trim().toLowerCase();
  const curNorm = normSlash(currentDocPath).toLowerCase();
  const seen = new Set();
  const items = [];

  for (const entry of files) {
    const absPath = typeof entry === 'string' ? entry : entry?.path;
    if (!absPath || !DOC_EXT_RE.test(absPath)) continue;
    const key = normSlash(absPath).toLowerCase();
    if (seen.has(key) || (curNorm && key === curNorm)) continue;
    seen.add(key);

    const fileName = normSlash(absPath).split('/').pop() || absPath;
    const stem = fileName.replace(DOC_EXT_RE, '');
    const rel = computeRelativeDocPath(currentDocDir, absPath);
    const haystack = `${stem} ${fileName} ${rel}`.toLowerCase();
    if (q && !haystack.includes(q)) continue;

    // 标题精确前缀命中排前面
    const score = q
      ? stem.toLowerCase().startsWith(q)
        ? 0
        : fileName.toLowerCase().includes(q)
          ? 1
          : 2
      : 1;
    items.push({ path: absPath, stem, fileName, rel, score });
  }

  items.sort((a, b) => a.score - b.score || a.rel.length - b.rel.length || a.stem.localeCompare(b.stem));
  return items.slice(0, limit);
}

/**
 * 解析点击的本地 Markdown 链接目标（支持 `foo.md`、`./sub/a.md#标题`、`../b.md`、`C:/docs/c.md`）。
 * 外部协议（http/https/mailto/javascript/data）或非文档文件返回 null。
 */
export function resolveLocalLinkTarget(rawHref, currentDocDir = '', workspaceDir = '') {
  let raw = String(rawHref || '').trim();
  if (!raw) return null;
  if (raw.startsWith('<') && raw.endsWith('>')) raw = raw.slice(1, -1).trim();
  if (!raw || raw.startsWith('#')) return null;
  if (/^(?:https?:|mailto:|tel:|javascript:|data:|file:)/i.test(raw)) return null;

  let pathPart = raw;
  let anchor = '';
  const hashIdx = raw.indexOf('#');
  if (hashIdx >= 0) {
    pathPart = raw.slice(0, hashIdx);
    anchor = raw.slice(hashIdx + 1);
    try {
      anchor = decodeURIComponent(anchor);
    } catch {
      /* keep raw */
    }
  }
  try {
    pathPart = decodeURIComponent(pathPart);
  } catch {
    /* keep raw */
  }
  pathPart = pathPart.trim();
  if (!pathPart || !DOC_EXT_RE.test(pathPart)) return null;

  const isWinAbs = /^[a-zA-Z]:[\\/]/.test(pathPart);
  const isPosixAbs = pathPart.startsWith('/');
  if (isWinAbs || isPosixAbs) {
    return { path: pathPart.replace(/\\/g, '/'), anchor };
  }

  const baseDir = normSlash(currentDocDir || workspaceDir);
  if (!baseDir) return null;

  const driveMatch = /^([a-zA-Z]:)(?:\/(.*))?$/.exec(baseDir);
  const prefix = driveMatch ? driveMatch[1] : baseDir.startsWith('/') ? '/' : '';
  const baseSegs = (driveMatch ? driveMatch[2] || '' : baseDir.replace(/^\/+/, ''))
    .split('/')
    .filter(Boolean);
  const relSegs = pathPart.replace(/\\/g, '/').split('/');

  const stack = baseSegs.slice();
  for (const seg of relSegs) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (stack.length) stack.pop();
    } else {
      stack.push(seg);
    }
  }
  const resolved = prefix === '/' ? '/' + stack.join('/') : prefix ? `${prefix}/${stack.join('/')}` : stack.join('/');
  return { path: resolved, anchor };
}
