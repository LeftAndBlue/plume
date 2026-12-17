/**
 * 编辑器格式化、链接/图片粘贴与块级结构插入（从 runtime.js 抽离）。
 */
import { EditorSelection } from '@codemirror/state';
import { syntaxTree } from '@codemirror/language';
import { sourceModeField } from './live-preview.js';
import { pasteAsCodeBlock } from './paste-code.js';
import { htmlToMarkdown } from './html-to-markdown.js';
import { buildTableMarkdown, tsvToMarkdownTable } from './table-model.js';
import { openTablePicker } from './table-picker.js';

// 从序号或圆点开始拖选时，CM 的选区会包含 Markdown 列表前缀。
// 行内格式只能包正文：`**1. 文本**` 会把整项变成普通段落，列表也就消失了。
const LIST_PREFIX = /^\s*(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/;
const ANY_LIST_PREFIX = /^(\s*)(?:[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+)/;
const CALLOUT_TYPES = new Set(['NOTE', 'TIP', 'IMPORTANT', 'WARNING', 'CAUTION']);

/**
 * 为选区文本套用或清除内联 `<span style="color:...">` / `<span style="background-color:...">`。
 * 若已存在外层 `<span style="...">` 则智能合并或剥离，避免嵌套多层 `<span>`。
 */
export function applyInlineColorRange(rawText, color, prop = 'color') {
  const s = String(rawText ?? '');
  const safeProp = prop === 'background-color' ? 'background-color' : 'color';
  const spanMatch = /^<span\s+style\s*=\s*"([^"\n]*)"\s*>([\s\S]*?)<\/span>$/i.exec(s);
  let inner = s;
  const decls = new Map();
  if (spanMatch) {
    inner = spanMatch[2];
    for (const part of spanMatch[1].split(';')) {
      const idx = part.indexOf(':');
      if (idx > 0) {
        const k = part.slice(0, idx).trim().toLowerCase();
        const v = part.slice(idx + 1).trim();
        if ((k === 'color' || k === 'background-color') && v) decls.set(k, v);
      }
    }
  } else {
    inner = inner.replace(/<\/?span\b[^>]*>/gi, '');
  }

  const cleanColor = String(color || '').trim();
  if (!cleanColor) {
    decls.clear();
  } else if (/^[#(),.%\w\s+-]+$/i.test(cleanColor) && !/url\s*\(|javascript:|expression\s*\(/i.test(cleanColor)) {
    if (decls.get(safeProp) === cleanColor) decls.delete(safeProp);
    else decls.set(safeProp, cleanColor);
  }

  if (!decls.size) return inner;
  const styleStr = [...decls.entries()].map(([k, v]) => `${k}: ${v}`).join('; ');
  return `<span style="${styleStr}">${inner}</span>`;
}

/**
 * 将选中的一组行转换为指定类型的 GFM Callout（`> [!NOTE]` 等），或原地切换已有 Callout 类型；
 * 若当前已经是同一类型的 Callout，则解包还原为普通段落。
 */
export function applyCalloutLines(lines, calloutType) {
  const type = String(calloutType || 'NOTE').trim().toUpperCase();
  if (!CALLOUT_TYPES.has(type) || !Array.isArray(lines) || !lines.length) return lines;

  const firstMatch = /^>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](.*)$/i.exec(lines[0]);
  if (firstMatch) {
    const curType = firstMatch[1].toUpperCase();
    if (curType === type) {
      const body = lines.slice(1).map((l) => l.replace(/^>\s?/, ''));
      return body.length ? body : [''];
    }
    const updated = lines.slice();
    updated[0] = `> [!${type}]${firstMatch[2] || ''}`;
    return updated;
  }

  const quoted = lines.map((l) => (/^>(\s|$)/.test(l) ? l : l.trim() ? `> ${l}` : '>'));
  return [`> [!${type}]`, ...quoted];
}

export const quotePrefix = {
  insert: '> ',
  match: (text) => /^\s{0,3}>\s?/.exec(text),
};

export const ulPrefix = {
  list: true,
  insert: '- ',
  match: (text) => /^\s*[-*+]\s+(?!\[[ xX]\]\s+)/.exec(text),
};

export const olPrefix = {
  list: true,
  insert: '1. ',
  match: (text) => /^\s*\d+[.)]\s+/.exec(text),
};

export const taskPrefix = {
  list: true,
  insert: '- [ ] ',
  match: (text) => /^\s*[-*+]\s+\[[ xX]\]\s+/.exec(text),
};

/** 光标是否落在围栏/缩进代码块里——代码块里的 `- ` `> ` 是内容，不是标记 */
export function inCodeBlock(state, pos) {
  for (let n = syntaxTree(state).resolveInner(pos, -1); n; n = n.parent) {
    if (n.name === 'FencedCode' || n.name === 'CodeBlock') return true;
  }
  return false;
}

/**
 * 引用后面如果没有空行，下一行文字在语法上仍算这段引用，画面上却不带 `>`。
 * 这时回车若交给 markdown 自带的续行，会凭空补出一个 `>`。
 * 这里改成普通换行，引用到此为止。
 */
export function newlineAfterLazyQuote(view) {
  const { state } = view;
  const sel = state.selection.main;
  if (!sel.empty) return false;
  const line = state.doc.lineAt(sel.from);
  if (inCodeBlock(state, sel.from)) return false;
  if (/^[ \t]*>/.test(line.text)) return false;
  let inQuote = false;
  for (let n = syntaxTree(state).resolveInner(sel.from, -1); n; n = n.parent) {
    if (n.name === 'Blockquote') {
      inQuote = true;
      break;
    }
  }
  if (!inQuote) return false;
  view.dispatch({
    changes: { from: sel.from, insert: '\n' },
    selection: { anchor: sel.from + 1 },
  });
  return true;
}

function inlineWrapSpans(state, range) {
  const first = state.doc.lineAt(range.from);
  const last = state.doc.lineAt(Math.max(range.from, range.to - 1));
  const spans = [];
  for (let n = first.number; n <= last.number; n++) {
    const line = state.doc.line(n);
    const prefix = LIST_PREFIX.exec(line.text);
    const contentFrom = line.from + (prefix ? prefix[0].length : 0);
    const from = Math.max(range.from, contentFrom);
    const to = Math.min(range.to, line.to);
    if (to > from) spans.push({ from, to });
  }
  return spans;
}

function changeInlineSpans(state, range, makeChange, spans = inlineWrapSpans(state, range)) {
  if (!spans.length) return { range };
  const changes = [];
  let delta = 0;
  let newFrom = null;
  let newTo = 0;
  for (let i = 0; i < spans.length; i++) {
    const span = spans[i];
    const selected = state.sliceDoc(span.from, span.to);
    const change = makeChange(span, selected, i);
    const from = change.from + delta + change.contentFrom;
    const to = change.from + delta + change.contentTo;
    if (newFrom === null) newFrom = from;
    newTo = to;
    if (change.insert !== state.sliceDoc(change.from, change.to)) {
      changes.push({ from: change.from, to: change.to, insert: change.insert });
    }
    delta += change.insert.length - (change.to - change.from);
  }
  return { changes, range: EditorSelection.range(newFrom, newTo) };
}

function wrapRange(state, range, marker, markerEnd) {
  return changeInlineSpans(state, range, (span, selected) => ({
    from: span.from,
    to: span.to,
    insert: marker + selected + markerEnd,
    contentFrom: marker.length,
    contentTo: marker.length + selected.length,
  }));
}

function toggleWrapRange(state, range, marker) {
  const len = marker.length;
  const spans = inlineWrapSpans(state, range);
  if (!spans.length) return { range };
  const isDoubleAround = (pos, side) => {
    if (len !== 1) return false;
    if (side === 'before') return pos >= 2 && state.sliceDoc(pos - 2, pos) === marker + marker;
    return state.sliceDoc(pos, pos + 2) === marker + marker;
  };
  const kinds = spans.map((span) => {
    const selected = state.sliceDoc(span.from, span.to);
    const outerDouble =
      len === 1 &&
      selected.length >= 4 &&
      selected.startsWith(marker + marker) &&
      selected.endsWith(marker + marker);
    if (!outerDouble && selected.length >= len * 2 && selected.startsWith(marker) && selected.endsWith(marker)) {
      return 'outer';
    }
    const before = span.from >= len && state.sliceDoc(span.from - len, span.from) === marker && !isDoubleAround(span.from, 'before');
    const after = state.sliceDoc(span.to, span.to + len) === marker && !isDoubleAround(span.to, 'after');
    if (before && selected.length > len && selected.endsWith(marker)) return 'trailing';
    if (after && selected.length > len && selected.startsWith(marker)) return 'leading';
    return before && after ? 'around' : null;
  });
  const unwrapAll = kinds.every(Boolean);
  return changeInlineSpans(
    state,
    range,
    (span, selected, i) => {
      const kind = kinds[i];
      if (kind && unwrapAll) {
        if (kind === 'outer') {
          const text = selected.slice(len, -len);
          return { from: span.from, to: span.to, insert: text, contentFrom: 0, contentTo: text.length };
        }
        if (kind === 'trailing') {
          const text = selected.slice(0, -len);
          return { from: span.from - len, to: span.to, insert: text, contentFrom: 0, contentTo: text.length };
        }
        if (kind === 'leading') {
          const text = selected.slice(len);
          return { from: span.from, to: span.to + len, insert: text, contentFrom: 0, contentTo: text.length };
        }
        return {
          from: span.from - len,
          to: span.to + len,
          insert: selected,
          contentFrom: 0,
          contentTo: selected.length,
        };
      }
      if (kind) {
        return { from: span.from, to: span.to, insert: selected, contentFrom: 0, contentTo: selected.length };
      }
      return {
        from: span.from,
        to: span.to,
        insert: marker + selected + marker,
        contentFrom: len,
        contentTo: len + selected.length,
      };
    },
    spans,
  );
}

export function createEditorFormatting({ getActiveView }) {
  let lastTableSize = { cols: 3, rows: 2 };

  function wrap(marker, markerEnd = marker, targetView = getActiveView()) {
    if (targetView?.state?.readOnly) return;
    const { state: s } = targetView;
    const toggleable = marker === markerEnd && (marker.length === 1 || marker.length === 2);
    targetView.dispatch(
      s.changeByRange((range) => {
        const text = s.sliceDoc(range.from, range.to);
        if (!text && range.empty) {
          if (
            toggleable &&
            range.from >= marker.length &&
            s.sliceDoc(range.from - marker.length, range.from) === marker &&
            s.sliceDoc(range.from, range.from + marker.length) === marker
          ) {
            return {
              changes: { from: range.from - marker.length, to: range.from + marker.length, insert: '' },
              range: EditorSelection.cursor(range.from - marker.length),
            };
          }
          const insert = marker + markerEnd;
          return {
            changes: { from: range.from, insert },
            range: EditorSelection.cursor(range.from + marker.length),
          };
        }
        return toggleable ? toggleWrapRange(s, range, marker) : wrapRange(s, range, marker, markerEnd);
      }),
    );
    targetView.focus();
  }

  function applyLinePrefix(prefixFn, targetView = getActiveView()) {
    if (targetView?.state?.readOnly) return;
    const { state: s } = targetView;
    const lines = new Set();
    for (const r of s.selection.ranges) {
      const a = s.doc.lineAt(r.from).number;
      const endPos = r.to > r.from && r.to === s.doc.lineAt(r.to).from ? r.to - 1 : r.to;
      const b = s.doc.lineAt(endPos).number;
      for (let n = a; n <= b; n++) lines.add(n);
    }
    const nos = [...lines].sort((x, y) => x - y);
    const changes = [];
    for (const n of nos) {
      const line = s.doc.line(n);
      const matched = /^\s{0,3}#{1,6}\s+/.exec(line.text);
      const oldLen = matched ? matched[0].length : 0;
      const stripped = line.text.slice(oldLen);
      const next = prefixFn(stripped);
      const newPrefix = next.slice(0, next.length - stripped.length);
      if (next !== line.text) {
        changes.push({ from: line.from, to: line.from + oldLen, insert: newPrefix });
      }
    }
    if (!changes.length) return;
    const changeSet = s.changes(changes);
    const selection = EditorSelection.create(
      s.selection.ranges.map((r) =>
        EditorSelection.range(changeSet.mapPos(r.anchor, 1), changeSet.mapPos(r.head, 1)),
      ),
      s.selection.mainIndex,
    );
    targetView.dispatch({ changes: changeSet, selection, scrollIntoView: true });
    targetView.focus();
  }

  function setHeading(level, targetView = getActiveView()) {
    applyLinePrefix((text) => (level === 0 ? text : '#'.repeat(level) + ' ' + text), targetView);
  }

  function insertLink(targetView = getActiveView()) {
    if (targetView?.state?.readOnly) return;
    const { state: s } = targetView;
    const suffix = '](https://)';
    const hadEmpty = s.selection.ranges.length === 1 && s.selection.main.empty;
    targetView.dispatch(
      s.changeByRange((range) => {
        if (range.empty) {
          const text = '链接文字';
          const insert = `[${text}${suffix}`;
          return {
            changes: { from: range.from, insert },
            range: EditorSelection.range(range.from + 1, range.from + 1 + text.length),
          };
        }
        return wrapRange(s, range, '[', suffix);
      }),
    );
    if (!hadEmpty) {
      const labelEnd = targetView.state.selection.main.to;
      if (targetView.state.sliceDoc(labelEnd, labelEnd + suffix.length) === suffix) {
        targetView.dispatch({ selection: { anchor: labelEnd + 2, head: labelEnd + suffix.length - 1 } });
      }
    }
    targetView.focus();
  }

  function linkifySelection(raw, targetView = getActiveView()) {
    if (targetView?.state?.readOnly) return false;
    const url = String(raw || '').trim();
    if (!/^(https?:\/\/|mailto:)\S+$/i.test(url)) return false;
    const { state: s } = targetView;
    const sel = s.selection.main;
    if (sel.empty) return false;
    const label = s.sliceDoc(sel.from, sel.to);
    if (!label.trim() || /\n/.test(label)) return false;
    if (/^(https?:\/\/|mailto:)\S*$/i.test(label.trim()) || /^www\.\S*$/i.test(label.trim())) {
      targetView.dispatch({
        changes: { from: sel.from, to: sel.to, insert: url },
        selection: { anchor: sel.from + url.length },
      });
      targetView.focus();
      return true;
    }
    targetView.dispatch(s.changeByRange((range) => wrapRange(s, range, '[', `](${url})`)));
    targetView.focus();
    return true;
  }

  function remoteImageUrl(raw) {
    const url = String(raw || '').trim();
    if (!/^https?:\/\/\S+$/i.test(url)) return '';
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
      if (!/\.(?:avif|bmp|gif|ico|jpe?g|jfif|png|svg|webp)$/i.test(parsed.pathname)) return '';
      return url;
    } catch {
      return '';
    }
  }

  function insertAtCursor(text, selectOffset, targetView = getActiveView()) {
    if (targetView?.state?.readOnly) return;
    const range = targetView.state.selection.main;
    targetView.dispatch({
      changes: { from: range.from, to: range.to, insert: text },
      selection: { anchor: range.from + (selectOffset ?? text.length) },
      scrollIntoView: true,
    });
    targetView.focus();
  }

  function pasteRemoteImage(raw, { sourceMode = false } = {}, targetView = getActiveView()) {
    const url = remoteImageUrl(raw);
    const sel = targetView.state.selection.main;
    if (!url || sourceMode || targetView.state.readOnly || !sel.empty) return false;
    for (let n = syntaxTree(targetView.state).resolveInner(sel.head, -1); n; n = n.parent) {
      if (['FencedCode', 'CodeBlock', 'CodeText', 'InlineCode', 'Link', 'Image', 'Autolink', 'HTMLTag'].includes(n.name)) {
        return false;
      }
    }
    const dest = url.replace(/</g, '%3C').replace(/>/g, '%3E');
    insertAtCursor(`![](<${dest}>)`, undefined, targetView);
    return true;
  }

  function handlePastedText(text, targetView = getActiveView(), { html = '' } = {}) {
    if ((!text && !html) || targetView?.state?.readOnly) return false;
    if (text && targetView.hasFocus && linkifySelection(text, targetView)) return true;
    const sourceMode = !!targetView.state.field(sourceModeField, false);
    if (text && pasteRemoteImage(text, { sourceMode }, targetView)) return true;
    // 富文本粘贴转 Markdown：仅在所见即所得正文区生效，源码模式与代码块内部保留纯文本粘贴
    const sel = targetView.state.selection.main;
    const insideCode = inCodeBlock(targetView.state, sel.from);
    if (html && !sourceMode && !insideCode) {
      const converted = htmlToMarkdown(html);
      if (converted && converted !== String(text || '').trim()) {
        insertAtCursor(converted, undefined, targetView);
        return true;
      }
    }
    // 纯文本多行 TSV 粘贴到空行时自动转为 Markdown 表格（对标 Typora）
    if (text && !sourceMode && !insideCode && sel.empty) {
      const curLine = targetView.state.doc.lineAt(sel.head);
      if (!curLine.text.trim()) {
        const mdTable = tsvToMarkdownTable(text);
        if (mdTable) {
          insertAtCursor(mdTable, undefined, targetView);
          return true;
        }
      }
    }
    return text ? pasteAsCodeBlock(targetView, text, { sourceMode }) : false;
  }

  function insertFence(targetView = getActiveView()) {
    const sel = targetView.state.sliceDoc(
      targetView.state.selection.main.from,
      targetView.state.selection.main.to,
    );
    const body = sel || '// 代码';
    insertAtCursor('```js\n' + body + '\n```\n', body.length + 6, targetView);
  }

  function insertMathBlock(targetView = getActiveView()) {
    insertAtCursor('$$\n\\int_{0}^{1} x^2\\,dx = \\frac{1}{3}\n$$\n', 3, targetView);
  }

  function insertAnchorAtCaret(targetView = getActiveView()) {
    try {
      const c = targetView.coordsAtPos(targetView.state.selection.main.from);
      if (c && Number.isFinite(c.left) && Number.isFinite(c.bottom)) {
        return { x: c.left, y: c.bottom };
      }
    } catch {
      /* 文档还没布局好时 coordsAtPos 会拿不到坐标 */
    }
    return { x: window.innerWidth / 2, y: window.innerHeight / 2 };
  }

  function insertTable(cols = 3, rows = 2, targetView = getActiveView()) {
    if (targetView?.state?.readOnly) return;
    const md = buildTableMarkdown(cols, rows);
    const { state: s } = targetView;
    const range = s.selection.main;
    const startLine = s.doc.lineAt(range.from);
    const endLine = s.doc.lineAt(range.to);
    const prefix = startLine.text.slice(0, range.from - startLine.from).trim() ? '\n\n' : '';
    const suffix = endLine.text.slice(range.to - endLine.from).trim() ? '\n' : '';
    const from = range.from;
    targetView.dispatch({
      changes: { from, to: range.to, insert: prefix + md + suffix },
      selection: { anchor: from + prefix.length + 2 },
      scrollIntoView: true,
    });
    targetView.focus();
  }

  function pickTableSize() {
    const av = getActiveView();
    if (av?.state?.readOnly) return;
    openTablePicker({
      anchor: insertAnchorAtCaret(av),
      initial: lastTableSize,
      onPick: ({ cols, rows }) => {
        lastTableSize = { cols, rows };
        insertTable(cols, rows, av);
      },
      onClose: () => av.focus(),
    });
  }

  function insertHr(targetView = getActiveView()) {
    insertAtCursor('\n\n---\n\n', undefined, targetView);
  }

  function insertToc(targetView = getActiveView()) {
    insertAtCursor('\n\n[toc]\n\n', undefined, targetView);
  }

  function toggleLinePrefix(prefixFn, targetView = getActiveView()) {
    if (targetView?.state?.readOnly) return;
    const { state: s } = targetView;
    const lines = new Set();
    for (const r of s.selection.ranges) {
      const a = s.doc.lineAt(r.from).number;
      const endPos = r.to > r.from && r.to === s.doc.lineAt(r.to).from ? r.to - 1 : r.to;
      const b = s.doc.lineAt(endPos).number;
      for (let n = a; n <= b; n++) lines.add(n);
    }
    const nos = [...lines].sort((x, y) => x - y);
    const infos = nos.map((n) => {
      const line = s.doc.line(n);
      const m = prefixFn.match(line.text);
      return { line, m };
    });
    const allHave = infos.every((i) => i.m);
    const changes = [];
    for (const { line, m } of infos) {
      if (allHave) {
        changes.push({
          from: line.from,
          to: line.from + m[0].length,
          insert: '',
        });
      } else if (!m) {
        const other = prefixFn.list ? ANY_LIST_PREFIX.exec(line.text) : null;
        if (other) {
          changes.push({
            from: line.from,
            to: line.from + other[0].length,
            insert: other[1] + prefixFn.insert,
          });
        } else {
          changes.push({ from: line.from, insert: prefixFn.insert });
        }
      }
    }
    if (!changes.length) return;
    const changeSet = s.changes(changes);
    const selection = EditorSelection.create(
      s.selection.ranges.map((r) =>
        EditorSelection.range(changeSet.mapPos(r.anchor, 1), changeSet.mapPos(r.head, 1)),
      ),
      s.selection.mainIndex,
    );
    targetView.dispatch({ changes: changeSet, selection, scrollIntoView: true });
    targetView.focus();
  }

  function clearFormat(targetView = getActiveView()) {
    if (targetView?.state?.readOnly) return;
    const { state: s } = targetView;
    targetView.dispatch(
      s.changeByRange((range) => {
        const raw = s.sliceDoc(range.from, range.to);
        const plain = raw
          .replace(/==(.+?)==/g, '$1')
          .replace(/\*\*(.+?)\*\*/g, '$1')
          .replace(/~~(.+?)~~/g, '$1')
          .replace(/(^|[^*])\*([^*]+)\*/g, '$1$2')
          .replace(/`([^`]+)`/g, '$1')
          .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
          .replace(/<\/?span\b[^>]*>/gi, '');
        return {
          changes: { from: range.from, to: range.to, insert: plain },
          range: EditorSelection.range(range.from, range.from + plain.length),
        };
      }),
    );
    targetView.focus();
  }

  function setInlineColor(color, prop = 'color', targetView = getActiveView()) {
    if (targetView?.state?.readOnly) return;
    const { state: s } = targetView;
    targetView.dispatch(
      s.changeByRange((range) => {
        if (range.empty) return { range };
        const raw = s.sliceDoc(range.from, range.to);
        if (raw.includes('\n')) return { range };
        const replaced = applyInlineColorRange(raw, color, prop);
        return {
          changes: { from: range.from, to: range.to, insert: replaced },
          range: EditorSelection.range(range.from, range.from + replaced.length),
        };
      }),
    );
    targetView.focus();
  }

  function setCallout(calloutType, targetView = getActiveView()) {
    if (targetView?.state?.readOnly) return;
    const { state: s } = targetView;
    const sel = s.selection.main;
    let startNo = s.doc.lineAt(sel.from).number;
    const endPos = sel.to > sel.from && sel.to === s.doc.lineAt(sel.to).from ? sel.to - 1 : sel.to;
    const endNo = s.doc.lineAt(endPos).number;
    // 若光标/选区位于 Callout 内容行（上一行就是 > [!TYPE]），自动把头行纳入切换范围
    if (startNo > 1 && /^>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/i.test(s.doc.line(startNo - 1).text)) {
      startNo -= 1;
    }
    const rawLines = [];
    for (let n = startNo; n <= endNo; n++) rawLines.push(s.doc.line(n).text);
    const nextLines = applyCalloutLines(rawLines, calloutType);
    const from = s.doc.line(startNo).from;
    const to = s.doc.line(endNo).to;
    const insert = nextLines.join('\n');
    targetView.dispatch({
      changes: { from, to, insert },
      selection: { anchor: from + insert.length },
      scrollIntoView: true,
    });
    targetView.focus();
  }

  return {
    wrap,
    setHeading,
    insertLink,
    linkifySelection,
    handlePastedText,
    insertAtCursor,
    insertFence,
    insertMathBlock,
    pickTableSize,
    insertTable,
    insertHr,
    insertToc,
    toggleLinePrefix,
    clearFormat,
    setInlineColor,
    setCallout,
  };
}
