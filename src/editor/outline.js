/**
 * 大纲里只放"读得顺"的标题文本。
 * 源文件里很常见 `## **一、现状全景**`（作者想加粗），Typora 的大纲不会把 ** 带进去。
 * 纯文本规则与表格、链接标题统一放在 inline-text.js，避免多处维护一套正则。
 */
import { plainInline } from './inline-text.js';
import { getLineIndex } from './line-index.js';
export { plainInline };

const outlineCache = new WeakMap();
const headingNumCache = new WeakMap();

const isHrLine = (l) => /^\s{0,3}((-\s*){3,}|(\*\s*){3,}|(_\s*){3,})$/.test(l);
const isNonSetextLead = (l) =>
  isHrLine(l) ||
  /^\s{0,3}(?:>|[-*+]\s|\d+[.)]\s|<|\[\^[^\]]+\]:)/.test(l);

export function buildOutline(state) {
  const doc = state.doc;
  if (doc && typeof doc === 'object') {
    const cached = outlineCache.get(doc);
    if (cached) return cached;
  }
  const items = [];
  const { texts, starts } = getLineIndex(doc);
  const lineCount = texts.length;
  let inFence = false;
  let fenceMark = '';
  let fenceLen = 0;
  let i = 1;
  // 跳过文首 YAML Front Matter（兼容首行 UTF-8 BOM，避免把末尾 --- 前的一行误判为 Setext H2 标题）
  if (lineCount >= 3 && /^---\s*$/.test(texts[0].replace(/^\uFEFF/, ''))) {
    for (let j = 2; j <= lineCount; j++) {
      const t = texts[j - 1];
      if (/^(?:---|\.\.\.)\s*$/.test(t)) {
        i = j + 1;
        break;
      }
    }
  }
  for (; i <= lineCount; i++) {
    const text = texts[i - 1];
    const f = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(text);
    if (f) {
      const ch = f[1][0];
      const len = f[1].length;
      if (!inFence) {
        inFence = true;
        fenceMark = ch;
        fenceLen = len;
        continue;
      } else if (ch === fenceMark && len >= fenceLen && !f[2].trim()) {
        inFence = false;
        fenceLen = 0;
        continue;
      }
    }
    if (inFence) continue;
    // 尾部关闭 # 必须前面有空白（符合 CommonMark），避免把 `## C#` 截断成 `C`
    const m = /^(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/.exec(text);
    if (m) {
      items.push({ level: m[1].length, text: plainInline(m[2]) || '(空标题)', pos: starts[i - 1], line: i });
      continue;
    }
    // Setext 标题：首行不能是分割线、列表、引用或脚注，且匹配后跳过下划线行
    if (
      i < lineCount &&
      text.trim() &&
      !isNonSetextLead(text) &&
      /^\s{0,3}(=+|-+)\s*$/.test(texts[i])
    ) {
      const nx = texts[i];
      const level = /=/.test(nx) ? 1 : 2;
      items.push({ level, text: plainInline(text) || '(空标题)', pos: starts[i - 1], line: i });
      i++;
    }
  }
  if (doc && typeof doc === 'object') {
    outlineCache.set(doc, items);
  }
  return items;
}

/** 单行纯文本编辑快路径：按 ChangeSet O(K) 平移已缓存标题大纲位置。 */
export function mapCachedOutline(oldDoc, newDoc, changes) {
  const prev = outlineCache.get(oldDoc);
  if (!prev) return;
  const mapped = prev.map((item) => ({
    level: item.level,
    text: item.text,
    pos: changes.mapPos(item.pos, 1),
    line: item.line,
  }));
  outlineCache.set(newDoc, mapped);
}

/**
 * 为整篇文档标题计算层级编号（Typora 风格）：
 * - 若文档只有 0~1 个 H1（单篇文档主标题），跳过 H1，从 H2 开始编号（1. / 1.1 / 1.1.1）；
 * - 若文档有 ≥2 个 H1（多章结构），从 H1 开始编号（1. / 1.1 / 1.1.1）。
 * 返回 Map<lineNo, numberLabel>，确保 CM6 虚拟滚动时编号绝不重置。
 */
export function computeHeadingNumbers(headings) {
  if (!Array.isArray(headings) || !headings.length) return new Map();
  const cached = headingNumCache.get(headings);
  if (cached) return cached;
  const map = new Map();
  const h1Count = headings.filter((h) => h.level === 1).length;
  const baseLevel = h1Count >= 2 ? 1 : 2;
  const counters = [0, 0, 0, 0, 0, 0];

  for (const h of headings) {
    const lv = Number(h.level);
    if (!Number.isInteger(lv) || lv < baseLevel || lv > 6) continue;
    const idx = lv - baseLevel;
    counters[idx]++;
    for (let k = idx + 1; k < counters.length; k++) counters[k] = 0;
    const parts = counters.slice(0, idx + 1).map((n) => (n > 0 ? n : 1));
    const label = parts.length === 1 ? `${parts[0]}.` : parts.join('.');
    if (h.line != null) map.set(h.line, label);
    map.set(h, label);
  }
  headingNumCache.set(headings, map);
  return map;
}

/**
 * 为导出的 HTML 片段中 <h1>~<h6> 注入统一层级编号，同时兼容 HTML、PDF、长图与微信公众号（不依赖易被过滤的 CSS counter）。
 */
export function applyHeadingNumbersToHtml(html, inlineStyle = '') {
  const source = String(html || '');
  const matches = [...source.matchAll(/<h([1-6])(\b[^>]*)>/gi)];
  if (!matches.length) return source;
  const headings = matches.map((m, idx) => ({ level: Number(m[1]), line: idx }));
  const nums = computeHeadingNumbers(headings);
  let cursor = 0;
  let out = '';
  for (let idx = 0; idx < matches.length; idx++) {
    const m = matches[idx];
    const start = m.index;
    const end = start + m[0].length;
    out += source.slice(cursor, end);
    const label = nums.get(idx);
    if (label) {
      const styleAttr = inlineStyle ? ` style="${inlineStyle}"` : '';
      out += `<span class="plume-hnum"${styleAttr}>${label} </span>`;
    }
    cursor = end;
  }
  out += source.slice(cursor);
  return out;
}
