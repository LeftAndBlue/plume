import { getKatex } from './inline-text.js';
import { highlightCodeHtml } from './code-highlight-html.js';
import { sanitizeInlineStyle } from './extrasText.js';
import {
  isTableDelimiterRow,
  isTableRow,
  splitTableRow,
} from './rich-doc.js';
import { splitMarkdownLines } from './markdown-source.js';
import { slugify } from './slugify.js';

export { slugify };

// katex 懒加载：exportHtmlReady 会先 await ensureKatex()，同步渲染
// 只在已就绪时渲染公式，未就绪（如测试直调）退化为源码文本。
function texToHtml(tex, displayMode) {
  const katex = getKatex();
  if (!katex) return `<code>${esc(tex)}</code>`;
  try {
    return katex.renderToString(tex, { throwOnError: false, displayMode, strict: false, trust: false });
  } catch {
    return `<code>${esc(tex)}</code>`;
  }
}

export const esc = (s) =>
  String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export const unesc = (s) =>
  String(s).replace(/&(amp|lt|gt|quot|#39);/g, (entity) => ({
    '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'",
  }[entity]));

/** 过滤危险 URL 协议，防止导出 HTML / 富文本剪贴板注入可执行脚本。 */
export function sanitizeExportUrl(raw, { allowDataImage = false } = {}) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  const compact = trimmed.replace(/[\u0000-\u0020]+/g, '').toLowerCase();
  if (compact.startsWith('javascript:') || compact.startsWith('vbscript:')) return '';
  if (compact.startsWith('data:')) {
    if (allowDataImage && /^data:image\/(png|jpe?g|gif|webp|bmp|avif);/i.test(compact)) {
      return trimmed;
    }
    return '';
  }
  return trimmed;
}

export function inline(text, refs = new Map(), resolveImageSrc = null) {
  const slots = [];
  const hold = (html) => {
    slots.push(html);
    return `\u0000${slots.length - 1}\u0000`;
  };
  let s = text
    .replace(/<br\s*\/?\s*>/gi, '\u0001')
    .replace(/(`+)([^\n]*?)\1(?!`)/g, (_, _ticks, c) => {
      const trimmed = c.length >= 2 && c.startsWith(' ') && c.endsWith(' ') && c.trim() ? c.slice(1, -1) : c;
      return hold(`<code>${esc(trimmed)}</code>`);
    });
  s = esc(s);
  // 只还原白名单内的表现标签与安全过滤后的 <span style="..."> / <center>；script 与事件属性保持转义文本。
  s = s.replace(/&lt;(kbd|u|mark|sup|sub)&gt;([\s\S]*?)&lt;\/\1&gt;/gi, (_, tag, body) => {
    const name = tag.toLowerCase();
    return `<${name}>${body}</${name}>`;
  });
  s = s.replace(/&lt;center&gt;([\s\S]*?)&lt;\/center&gt;/gi, (_, body) => `<div style="text-align:center">${body}</div>`);
  s = s.replace(/&lt;span\s+style=(?:&quot;|&#39;)([\s\S]*?)(?:&quot;|&#39;)&gt;([\s\S]*?)&lt;\/span&gt;/gi, (whole, styleRaw, body) => {
    const safeStyle = sanitizeInlineStyle(unesc(styleRaw));
    return safeStyle ? `<span style="${esc(safeStyle)}">${body}</span>` : body;
  });
  // 图片与链接先于行内公式/强调处理并放入占位槽，避免 alt/URL 被 KaTeX 或 `*`/`~`/`^` 破坏。
  const SAFE_WIDTH = /^\d+(?:\.\d+)?(?:px|%|em|rem|vw|vh|cm|mm|pt)?$/i;
  // 地址里允许空格（编辑器里也认这种写法），标题仍是尾部的那对引号
  s = s.replace(
    /!\[([^\]]*)\]\(([^)]*?)(?:\s+&quot;([^&]*)&quot;)?\)(?:\{([^{}]*)\})?/g,
    (_, alt, src, t, attrs) => {
      const width = attrs && /width\s*=\s*(?:&quot;)?([^&"\s}]+)/i.exec(attrs);
      const align = attrs && /align\s*=\s*(?:&quot;)?(left|center|right)/i.exec(attrs);
      const rawWidth = width ? width[1] : '';
      const size = rawWidth && SAFE_WIDTH.test(rawWidth)
        ? (/^\d+(\.\d+)?$/.test(rawWidth) ? rawWidth + 'px' : rawWidth)
        : '';
      const place =
        align && align[1] === 'center'
          ? 'display:block;margin-left:auto;margin-right:auto'
          : align && align[1] === 'right'
            ? 'display:block;margin-left:auto'
            : align
              ? 'display:block;margin-right:auto'
              : '';
      const style = [size ? `width:${esc(size)}` : '', place].filter(Boolean).join(';');
      const rawSrc = unesc(src.trim());
      const resolved = typeof resolveImageSrc === 'function' ? resolveImageSrc(rawSrc) : rawSrc;
      const safeSrc = sanitizeExportUrl(resolved, { allowDataImage: true });
      return hold(`<img src="${esc(safeSrc)}" alt="${alt}"${t ? ` title="${t}"` : ''}${style ? ` style="${style}"` : ''}>`);
    }
  );
  // s 已经过 esc()，不再对 id 二次转义，保证与底部脚注定义 id 一致
  s = s.replace(/\[\^([^\]]+)\](?!:)/g, (_, id) => hold(`<sup class="fn-ref"><a href="#fn-${id}">${id}</a></sup>`));
  // 行内公式放入占位槽，避免 `<annotation>` 中的 `^`/`*`/`~` 被后续强调正则篡改
  s = s.replace(/(?<![\\$])\$(?!\$)([^$\n]+?)(?<![\\$])\$(?!\$)/g, (_, tex) => hold(texToHtml(tex, false)));
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;([^&]*)&quot;)?\)/g, (_, txt, href, t) => {
    const safeHref = sanitizeExportUrl(unesc(href));
    return hold(`<a href="${esc(safeHref || '#')}"${t ? ` title="${t}"` : ''}>${txt}</a>`);
  });
  s = s.replace(/!\[([^\]]*)\]\[([^\]]*)\]/g, (whole, alt, label) => {
    const def = refs.get((label || alt).toLowerCase());
    if (!def) return whole;
    const resolved = typeof resolveImageSrc === 'function' ? resolveImageSrc(def.href) : def.href;
    const safeSrc = sanitizeExportUrl(resolved, { allowDataImage: true });
    return hold(`<img src="${esc(safeSrc)}" alt="${alt}"${def.title ? ` title="${esc(def.title)}"` : ''}>`);
  });
  s = s.replace(/\[([^\]]+)\]\[([^\]]*)\]/g, (whole, txt, label) => {
    const def = refs.get((label || txt).toLowerCase());
    if (!def) return whole;
    const safeHref = sanitizeExportUrl(def.href);
    return hold(`<a href="${esc(safeHref || '#')}"${def.title ? ` title="${esc(def.title)}"` : ''}>${txt}</a>`);
  });
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/__([^_\n]+)__/g, '<strong>$1</strong>');
  s = s.replace(/(?<!\*)\*([^*]+)\*(?!\*)/g, '<em>$1</em>');
  s = s.replace(/(?<![\w_])_([^_\n]+)_(?![\w_])/g, '<em>$1</em>');
  s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  s = s.replace(/==([^=\n]+)==/g, '<mark>$1</mark>');
  s = s.replace(/\^([^\^\n]+)\^/g, '<sup>$1</sup>');
  s = s.replace(/(?<!~)~([^~\n]+)~(?!~)/g, '<sub>$1</sub>');
  // 展开两轮占位槽，兼容链接文本内部嵌套行内代码/公式（如 `[`code`](url)`）
  for (let pass = 0; pass < 2 && s.includes('\u0000'); pass++) {
    s = s.replace(/\u0000(\d+)\u0000/g, (_, i) => slots[+i]);
  }
  s = s.replace(/\u0001/g, '<br>');
  return s;
}

const isFence = (l) => /^\s{0,3}(`{3,}|~{3,})/.test(l);
const isHeading = (l) => /^(#{1,6})\s+/.test(l);
const isList = (l) => /^\s*([-*+]|\d+[.)])\s+/.test(l);
const isQuote = (l) => /^\s{0,3}>/.test(l);
const isHr = (l) => /^\s{0,3}((-\s*){3,}|(\*\s*){3,}|(_\s*){3,})$/.test(l);
const isToc = (l) => /^\s{0,3}\[toc\]\s*$/i.test(l);
const isSetextUnderline = (l) => /^\s{0,3}(?:=+|-+)\s*$/.test(l);

function isSetextHeadingAt(lines, idx) {
  if (idx < 0 || idx + 1 >= lines.length) return 0;
  const line = lines[idx];
  const next = lines[idx + 1];
  if (!line.trim() || !isSetextUnderline(next)) return 0;
  if (
    isHeading(line) ||
    isFence(line) ||
    isQuote(line) ||
    isList(line) ||
    isHr(line) ||
    isToc(line) ||
    /^\s*<details\b/i.test(line) ||
    /^\s*\$\$/.test(line) ||
    /^\[\^[^\]]+\]:/.test(line) ||
    /^\s{0,3}\[[^\]^][^\]]*\]:\s*\S+/.test(line) ||
    tableColumnsAt(lines, idx)
  ) {
    return 0;
  }
  return /=/.test(next) ? 1 : 2;
}

function splitTableLine(text) {
  return splitTableRow(text).map((cell) => cell.text);
}

function tableColumnsAt(lines, index) {
  if (index < 0 || index + 1 >= lines.length) return 0;
  const delimiterCols = splitTableLine(lines[index + 1]).length;
  if (!isTableDelimiterRow(lines[index + 1], delimiterCols)) return 0;
  if (!isTableRow(lines[index], delimiterCols)) return 0;
  const cols = splitTableLine(lines[index]).length;
  return cols >= 2 && cols === delimiterCols ? cols : 0;
}

function scanHeadings(lines) {
  const used = new Set();
  const list = [];
  let fence = null;
  let fenceLen = 0;
  let startIdx = 0;
  if (lines.length >= 2 && /^---\s*$/.test(lines[0])) {
    for (let j = 1; j < lines.length; j++) {
      if (/^(?:---|\.\.\.)\s*$/.test(lines[j])) {
        startIdx = j + 1;
        break;
      }
    }
  }
  for (let idx = startIdx; idx < lines.length; idx++) {
    const l = lines[idx];
    const f = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(l);
    if (f) {
      if (!fence) {
        fence = f[1][0];
        fenceLen = f[1].length;
        continue;
      }
      if (f[1][0] === fence && f[1].length >= fenceLen && !f[2].trim()) {
        fence = null;
        fenceLen = 0;
        continue;
      }
    }
    if (fence) continue;
    if (isHeading(l)) {
      const level = /^(#{1,6})/.exec(l)[1].length;
      const text = l.replace(/^#{1,6}\s+/, '').replace(/\s+#+\s*$/, '');
      list.push({ level, text, id: slugify(text, used) });
      continue;
    }
    const setextLv = isSetextHeadingAt(lines, idx);
    if (setextLv) {
      const text = l.trim();
      list.push({ level: setextLv, text, id: slugify(text, used) });
      idx++;
    }
  }
  return list;
}

function tocHtml(headings, refs, resolveImageSrc) {
  if (!headings.length) return '<nav class="toc"><span class="toc-empty">目录：文档里还没有标题</span></nav>';
  const min = headings.reduce((n, h) => Math.min(n, h.level), 6);
  return (
    '<nav class="toc">' +
    headings
      .map(
        (h) =>
          `<a class="toc-item toc-h${h.level}" style="padding-left:${(h.level - min) * 14}px" href="#${h.id}">${inline(
            h.text, refs, resolveImageSrc
          )}</a>`
      )
      .join('') +
    '</nav>'
  );
}

function listMarker(line) {
  const m = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
  if (!m) return null;
  return {
    indent: m[1].replace(/\t/g, '  ').length,
    ordered: /^\d/.test(m[2]),
    start: /^\d/.test(m[2]) ? parseInt(m[2], 10) : 1,
    text: m[3],
  };
}

function renderNestedList(lines, start, refs, resolveImageSrc) {
  const first = listMarker(lines[start]);
  const base = first.indent;
  const ordered = first.ordered;
  const items = [];
  let current = null;
  let i = start;
  while (i < lines.length) {
    const marker = listMarker(lines[i]);
    if (!marker) {
      if (current && lines[i].trim() && /^\s+/.test(lines[i])) {
        current.html += '<br>' + inline(lines[i].trim(), refs, resolveImageSrc);
        i++;
        continue;
      }
      break;
    }
    if (marker.indent < base || (marker.indent === base && marker.ordered !== ordered)) break;
    if (marker.indent > base) {
      if (!current) break;
      const child = renderNestedList(lines, i, refs, resolveImageSrc);
      current.html += child.html;
      i = child.next;
      continue;
    }
    let content = marker.text;
    const task = /^\[([ xX])\]\s+(.*)$/.exec(content);
    current = {
      html: task
        ? `<input type="checkbox" disabled${task[1] !== ' ' ? ' checked' : ''}> ${inline(task[2], refs, resolveImageSrc)}`
        : inline(content, refs, resolveImageSrc),
    };
    items.push(current);
    i++;
  }
  const tag = ordered ? 'ol' : 'ul';
  const startAttr = ordered && first.start !== 1 ? ` start="${first.start}"` : '';
  return {
    html: `<${tag}${startAttr}>${items.map((item) => `<li>${item.html}</li>`).join('')}</${tag}>`,
    next: i,
  };
}

export function renderMarkdown(md, inheritedRefs, resolveImageSrc = null) {
  const lines = splitMarkdownLines(md);
  const out = [];
  const headings = scanHeadings(lines);
  const refs = new Map(inheritedRefs || []);
  {
    let refFence = null;
    let refFenceLen = 0;
    for (const line of lines) {
      const f = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (f) {
        if (!refFence) {
          refFence = f[1][0];
          refFenceLen = f[1].length;
          continue;
        }
        if (f[1][0] === refFence && f[1].length >= refFenceLen && !f[2].trim()) {
          refFence = null;
          refFenceLen = 0;
          continue;
        }
      }
      if (refFence) continue;
      const def = /^\s{0,3}\[([^\]^][^\]]*)\]:\s*(\S+)(?:\s+["'(](.*)["')])?\s*$/.exec(line);
      if (def) refs.set(def[1].toLowerCase(), { href: def[2].replace(/^<|>$/g, ''), title: def[3] || '' });
    }
  }
  // 按出现顺序取 id：scanHeadings 与下面的主循环走同一批行、同样的跳过规则，序号对得上
  let headingNo = 0;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (/^\s{0,3}\[[^\]^][^\]]*\]:\s*\S+/.test(line)) {
      i++;
      continue;
    }

    if (i === 0 && /^---\s*$/.test(line)) {
      let j = 1;
      const fields = [];
      while (j < lines.length && !/^(?:---|\.\.\.)\s*$/.test(lines[j])) {
        const field = /^([^:#\s][^:]*):\s*(.*)$/.exec(lines[j]);
        if (field) fields.push(field);
        j++;
      }
      if (j < lines.length) {
        if (fields.length) {
          out.push(
            '<dl class="frontmatter">' +
              fields.map((f) => `<dt>${esc(f[1].trim())}</dt><dd>${esc(f[2].trim())}</dd>`).join('') +
              '</dl>'
          );
        }
        i = j + 1;
        continue;
      }
    }

    if (!line.trim()) {
      i++;
      continue;
    }

    const fn = /^\[\^([^\]]+)\]:[ \t]*(.*)$/.exec(line);
    if (fn) {
      out.push(`<aside class="footnote" id="fn-${esc(fn[1])}"><sup>${esc(fn[1])}</sup> ${inline(fn[2], refs, resolveImageSrc)}</aside>`);
      i++;
      continue;
    }

    if (isToc(line)) {
      out.push(tocHtml(headings, refs, resolveImageSrc));
      i++;
      continue;
    }

    if (/^\s*(?:<div\s+class=["']page-break["']\s*>\s*<\/div>|<!--\s*pagebreak\s*-->)\s*$/i.test(line)) {
      out.push('<div class="page-break"></div>');
      i++;
      continue;
    }

    const fence = /^\s{0,3}(`{3,}|~{3,})\s*([^`~]*)$/.exec(line);
    if (fence) {
      const ch = fence[1][0];
      const len = fence[1].length;
      const lang = fence[2].trim();
      const closeRe = new RegExp('^\\s{0,3}' + (ch === '`' ? '`' : '~') + '{' + len + ',}\\s*$');
      const buf = [];
      i++;
      while (i < lines.length && !closeRe.test(lines[i])) buf.push(lines[i++]);
      i++;
      if (lang.toLowerCase() === 'mermaid') {
        out.push(`<pre class="mermaid">${esc(buf.join('\n'))}</pre>`);
      } else {
        out.push(
          `<pre class="code"><code${lang ? ` class="language-${esc(lang)}"` : ''}>${highlightCodeHtml(buf.join('\n'), lang)}</code></pre>`
        );
      }
      continue;
    }

    if (/^\s*\$\$\s*$/.test(line)) {
      const buf = [];
      i++;
      while (i < lines.length && !/^\s*\$\$\s*$/.test(lines[i])) buf.push(lines[i++]);
      i++;
      out.push(`<div class="math-block">${texToHtml(buf.join('\n'), true)}</div>`);
      continue;
    }

    if (/^\s*\$\$.+\$\$\s*$/.test(line)) {
      const tex = /^\s*\$\$([\s\S]+)\$\$\s*$/.exec(line)[1];
      out.push(`<div class="math-block">${texToHtml(tex.trim(), true)}</div>`);
      i++;
      continue;
    }

    // <details><summary> 折叠块导出支持，与编辑区预览保持一致
    if (/^\s*<details\b/i.test(line)) {
      const isOpen = /\bopen\b/i.test(line);
      const buf = [line];
      let j = i;
      while (j < lines.length && !/<\/details>\s*$/i.test(lines[j])) {
        j++;
        if (j < lines.length) buf.push(lines[j]);
      }
      if (j < lines.length) {
        const raw = buf.join('\n');
        const inner = raw.replace(/^\s*<details\b[^>]*>/i, '').replace(/<\/details>\s*$/i, '');
        const sumM = /<summary\b[^>]*>([\s\S]*?)<\/summary>/i.exec(inner);
        const summary = sumM ? sumM[1].trim() : '详细信息';
        const body = sumM ? inner.slice(sumM.index + sumM[0].length).trim() : inner.trim();
        out.push(
          `<details${isOpen ? ' open' : ''}><summary>${inline(summary, refs, resolveImageSrc)}</summary>` +
            `<div class="details-body">${renderMarkdown(body, refs, resolveImageSrc)}</div></details>`,
        );
        i = j + 1;
        continue;
      }
    }

    if (isHeading(line)) {
      const level = /^(#{1,6})/.exec(line)[1].length;
      const meta = headings[headingNo++];
      out.push(
        `<h${level}${meta ? ` id="${meta.id}"` : ''}>${inline(
          line.replace(/^#{1,6}\s+/, '').replace(/\s+#+\s*$/, ''), refs, resolveImageSrc
        )}</h${level}>`
      );
      i++;
      continue;
    }

    const setextLevel = isSetextHeadingAt(lines, i);
    if (setextLevel) {
      const meta = headings[headingNo++];
      out.push(
        `<h${setextLevel}${meta ? ` id="${meta.id}"` : ''}>${inline(line.trim(), refs, resolveImageSrc)}</h${setextLevel}>`
      );
      i += 2;
      continue;
    }

    if (isHr(line)) {
      out.push('<hr>');
      i++;
      continue;
    }

    const tableCols = tableColumnsAt(lines, i);
    if (tableCols) {
      const parse = splitTableLine;
      const head = parse(line);
      const aligns = parse(lines[i + 1]).map((c) =>
        c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : 'left'
      );
      i += 2;
      const rows = [];
      while (i < lines.length && isTableRow(lines[i], tableCols)) rows.push(parse(lines[i++]));
      out.push(
        '<table><thead><tr>' +
          head.map((c, j) => `<th style="text-align:${aligns[j] || 'left'}">${inline(c, refs, resolveImageSrc)}</th>`).join('') +
          '</tr></thead><tbody>' +
          rows
            .map(
              (r) =>
                '<tr>' +
                head
                  .map((_, j) => `<td style="text-align:${aligns[j] || 'left'}">${inline(r[j] || '', refs, resolveImageSrc)}</td>`)
                  .join('') +
                '</tr>'
            )
            .join('') +
          '</tbody></table>'
      );
      continue;
    }

    if (isQuote(line)) {
      const buf = [];
      while (i < lines.length && isQuote(lines[i])) buf.push(lines[i++].replace(/^\s{0,3}>\s?/, ''));
      const callout = /^\[!([A-Za-z]+)\][ \t]*(.*)\n?([\s\S]*)$/.exec(buf.join('\n'));
      if (callout) {
        const kind = callout[1].toLowerCase();
        const title = callout[2] || callout[1].toUpperCase();
        out.push(
          `<aside class="callout callout-${esc(kind)}"><div class="callout-title">${inline(title, refs, resolveImageSrc)}</div>` +
            `<div class="callout-body">${renderMarkdown(callout[3], refs, resolveImageSrc)}</div></aside>`
        );
      } else out.push('<blockquote>' + renderMarkdown(buf.join('\n'), refs, resolveImageSrc) + '</blockquote>');
      continue;
    }

    if (isList(line)) {
      const list = renderNestedList(lines, i, refs, resolveImageSrc);
      out.push(list.html);
      i = list.next;
      continue;
    }

    const buf = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !isHeading(lines[i]) &&
      !isFence(lines[i]) &&
      !isQuote(lines[i]) &&
      !isList(lines[i]) &&
      !isToc(lines[i]) &&
      !/^\s*<details\b/i.test(lines[i]) &&
      !tableColumnsAt(lines, i) &&
      !/^\s*\$\$/.test(lines[i]) &&
      !isHr(lines[i])
    ) {
      if (isSetextHeadingAt(lines, i) && buf.length > 0) break;
      buf.push(lines[i++]);
    }
    if (buf.length) out.push('<p>' + inline(buf.join('\n'), refs, resolveImageSrc).replace(/\n/g, '<br>') + '</p>');
    else i++;
  }

  return out.join('\n');
}
