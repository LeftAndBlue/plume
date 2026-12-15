/**
 * 大纲里只放"读得顺"的标题文本。
 * 源文件里很常见 `## **一、现状全景**`（作者想加粗），Typora 的大纲不会把 ** 带进去。
 * 纯文本规则与表格、链接标题统一放在 inline-text.js，避免多处维护一套正则。
 */
import { plainInline } from './inline-text.js';
export { plainInline };

export function buildOutline(state) {
  const doc = state.doc;
  const items = [];
  let inFence = false;
  let fenceMark = '';
  let fenceLen = 0;
  let i = 1;
  // 跳过文首 YAML Front Matter（避免把末尾 --- 前的一行误判为 Setext H2 标题）
  if (doc.lines >= 3 && /^---\s*$/.test(doc.line(1).text)) {
    for (let j = 2; j <= doc.lines; j++) {
      const t = doc.line(j).text;
      if (/^(?:---|\.\.\.)\s*$/.test(t)) {
        i = j + 1;
        break;
      }
    }
  }
  for (; i <= doc.lines; i++) {
    const text = doc.line(i).text;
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
      items.push({ level: m[1].length, text: plainInline(m[2]) || '(空标题)', pos: doc.line(i).from });
      continue;
    }
    // setext
    if (i < doc.lines && /^\s{0,3}(=+|-+)\s*$/.test(doc.line(i + 1).text) && text.trim()) {
      const nx = doc.line(i + 1).text;
      const level = /=/.test(nx) ? 1 : 2;
      items.push({ level, text: plainInline(text), pos: doc.line(i).from });
    }
  }
  return items;
}
