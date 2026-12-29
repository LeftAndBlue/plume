/**
 * 表格单元格就地编辑。
 *
 * 设计取舍：不去碰 CM 的 contentDOM。
 * 原子块 widget 里的 DOM 一旦被改，CM 的 DOM 校验会认为视图与 state 不一致，
 * 轻则重渲染丢掉正在输入的内容，重则把光标位置算错。所以这里用一层浮层：
 * 在单元格的位置上盖一个 <textarea>，视觉上就是「在格子里打字」，
 * 提交时换算成一次针对源码区间的 change —— 文档始终是唯一真相。
 *
 * 坐标：每个单元格在渲染时就拿到了它在源码里的 [from, to)，
 * 提交时直接 replace，不需要任何反解。
 */
import { EditorState, Prec } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, keymap } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { scanTables, splitTableRow } from './rich-doc.js';
import { cloneTableRows } from './table-model.js';

/** @type {null | {el: HTMLElement, view: EditorView, cellView?: EditorView, info: object, td: HTMLElement, rect: DOMRect, cleanup?: () => void}} */
let active = null;
let selfDispatch = false;
/** 仅转义不在行内代码反引号内的竖线 `|`，避免破坏 `` `a|b` `` 里的代码原意。 */
function escapeCellPipes(s) {
  let out = '';
  let inCode = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\\' && !inCode && i + 1 < s.length) {
      out += ch + s[i + 1];
      i++;
      continue;
    }
    if (ch === '`') {
      let run = 1;
      while (s[i + run] === '`') run++;
      if (!inCode) inCode = run;
      else if (inCode === run) inCode = 0;
      out += '`'.repeat(run);
      i += run - 1;
      continue;
    }
    if (ch === '|' && !inCode) out += '\\|';
    else out += ch;
  }
  return out;
}
const ESC = escapeCellPipes;
// 用定时器而不是 requestAnimationFrame：headless 里页面可能被判为不可见，
// rAF 会被节流甚至不触发，commit 就会卡在等待里。
const frame = () => new Promise((r) => setTimeout(r, 24));
/** 块级 widget 的 DOM 替换发生在 write 阶段，等两拍再查询更稳 */
const settle = async () => {
  await frame();
  await frame();
};

function findWrap(view, lineNo) {
  const wraps = view.dom.querySelectorAll('.cm-table-wrap');
  for (const w of wraps) if (w.dataset.line === String(lineNo)) return w;
  return null;
}

function cellAt(view, lineNo, row, col) {
  const wrap = findWrap(view, lineNo);
  if (!wrap) return null;
  const tr = wrap.querySelectorAll('tr')[row];
  return (tr && tr.children[col]) || null;
}

/**
 * 等单元格重新出现。
 * 块级 widget 要等 CM 把它重新写进 DOM，而这一拍是异步的（rAF 驱动），
 * 一次查不到就放弃会让「Tab 跳格」偶发失灵，所以这里退让几次再放弃。
 */
async function waitCell(view, lineNo, row, col, tries = 6, gap = 40) {
  for (let i = 0; i < tries; i++) {
    const td = cellAt(view, lineNo, row, col);
    if (td && td._cell) return td;
    await new Promise((r) => setTimeout(r, gap));
  }
  return null;
}

/**
 * 将渲染后单元格里的可见字符偏移映射到原始 Markdown 文本偏移，
 * 使点击 `**新功能从零开发**` 内部或末尾时，光标直接落在对应文字处（贴近 Typora 手感）。
 */
export function mapVisibleOffsetToRaw(raw, visOffset) {
  const s = String(raw || '');
  const target = Math.max(0, Number(visOffset) || 0);
  let vis = 0;
  let i = 0;
  while (i < s.length) {
    // 命中非零目标偏移时直接停在闭合标记之前，使末尾继续打字仍留在粗体/代码内部（贴近 Typora）
    if (target > 0 && vis === target) return i;
    if (s[i] === '\\' && i + 1 < s.length) {
      if (vis === target) return i;
      i += 2;
      vis++;
      continue;
    }
    if (
      s.startsWith('**', i) ||
      s.startsWith('__', i) ||
      s.startsWith('~~', i) ||
      s.startsWith('==', i)
    ) {
      i += 2;
      continue;
    }
    if (s[i] === '*' || s[i] === '`') {
      i += 1;
      continue;
    }
    if (s[i] === '[') {
      const closeBracket = s.indexOf('](', i + 1);
      if (closeBracket > i) {
        const closeParen = s.indexOf(')', closeBracket + 2);
        if (closeParen > closeBracket) {
          const labelLen = closeBracket - (i + 1);
          if (target <= vis + labelLen) {
            return i + 1 + (target - vis);
          }
          vis += labelLen;
          i = closeParen + 1;
          continue;
        }
      }
    }
    if (vis === target) return i;
    i++;
    vis++;
  }
  return s.length;
}

function caretOffsetFromPoint(td, clientX, clientY, rawValue) {
  if (!Number.isFinite(clientX) || !Number.isFinite(clientY) || (clientX === 0 && clientY === 0)) {
    return rawValue.length;
  }
  let targetNode = null;
  let targetOffset = 0;
  try {
    if (typeof document.caretPositionFromPoint === 'function') {
      const pos = document.caretPositionFromPoint(clientX, clientY);
      if (pos) {
        targetNode = pos.offsetNode;
        targetOffset = pos.offset;
      }
    } else if (typeof document.caretRangeFromPoint === 'function') {
      const range = document.caretRangeFromPoint(clientX, clientY);
      if (range) {
        targetNode = range.startContainer;
        targetOffset = range.startOffset;
      }
    }
  } catch {
    return rawValue.length;
  }
  if (!targetNode || (typeof td.contains === 'function' && !td.contains(targetNode))) {
    return rawValue.length;
  }
  let visOffset = 0;
  let found = false;
  const walk = (node) => {
    if (found || !node) return;
    if (node.nodeType === 1) {
      if (node.classList?.contains('cm-table-rowsel') || node.classList?.contains('cm-table-resize')) return;
      if (node.tagName === 'BR') {
        if (node === targetNode) {
          found = true;
          return;
        }
        visOffset += 1;
        return;
      }
      if (node === targetNode) {
        const children = node.childNodes || [];
        const limit = Math.min(targetOffset, children.length);
        for (let k = 0; k < limit; k++) walk(children[k]);
        found = true;
        return;
      }
      for (const child of node.childNodes || []) {
        walk(child);
        if (found) return;
      }
      return;
    }
    if (node.nodeType === 3) {
      const text = node.nodeValue || '';
      if (node === targetNode) {
        visOffset += Math.min(targetOffset, text.length);
        found = true;
        return;
      }
      visOffset += text.length;
    }
  };
  walk(td);
  return found ? mapVisibleOffsetToRaw(rawValue, visOffset) : rawValue.length;
}

/**
 * 扫描单个单元格文本中的行内 Markdown 语法区间，供原位编辑时实时保留粗体/斜体/代码/链接等样式：
 * - 光标未触及的语法标记（如 `**`、`` ` ``、`[...](url)`）隐藏，保持与渲染态零视觉跳变；
 * - 光标触及当前语法区间时，仅淡灰显示其标记符，正文仍维持粗体/代码等原样式（与 Typora 一致）。
 * @returns {Array<{from: number, to: number, kind: 'hide' | 'mark', className?: string}>}
 */
export function buildCellInlineRanges(text, selFrom = -1, selTo = -1) {
  const s = String(text || '');
  const out = [];
  const touches = (from, to) => selFrom >= 0 && selTo >= from && selFrom <= to;

  const scanSegment = (start, end) => {
    let i = start;
    while (i < end) {
      if (s[i] === '\\' && i + 1 < end) {
        i += 2;
        continue;
      }

      // 行内代码：`code` 或 ``code``
      if (s[i] === '`') {
        let ticks = 1;
        while (i + ticks < end && s[i + ticks] === '`') ticks++;
        const delim = '`'.repeat(ticks);
        const close = s.indexOf(delim, i + ticks);
        if (close > i + ticks && close + ticks <= end) {
          const tokEnd = close + ticks;
          if (touches(i, tokEnd)) {
            out.push({ from: i, to: tokEnd, kind: 'mark', className: 'cm-inline-code' });
            out.push({ from: i, to: i + ticks, kind: 'mark', className: 'cm-cell-mark' });
            out.push({ from: close, to: tokEnd, kind: 'mark', className: 'cm-cell-mark' });
          } else {
            out.push({ from: i, to: i + ticks, kind: 'hide' });
            out.push({ from: i + ticks, to: close, kind: 'mark', className: 'cm-inline-code' });
            out.push({ from: close, to: tokEnd, kind: 'hide' });
          }
          i = tokEnd;
          continue;
        }
        i += ticks;
        continue;
      }

      // 双字符成对语法：**bold** / __bold__ / ~~strike~~ / ==mark==
      const pair2 = s.slice(i, i + 2);
      if (pair2 === '**' || pair2 === '__' || pair2 === '~~' || pair2 === '==') {
        const close = s.indexOf(pair2, i + 2);
        if (close > i + 2 && close + 2 <= end) {
          const tokEnd = close + 2;
          const cls =
            pair2 === '~~' ? 'cm-strike' : pair2 === '==' ? 'cm-mark' : 'cm-strong';
          out.push({ from: i + 2, to: close, kind: 'mark', className: cls });
          if (touches(i, tokEnd)) {
            out.push({ from: i, to: i + 2, kind: 'mark', className: 'cm-cell-mark' });
            out.push({ from: close, to: tokEnd, kind: 'mark', className: 'cm-cell-mark' });
          } else {
            out.push({ from: i, to: i + 2, kind: 'hide' });
            out.push({ from: close, to: tokEnd, kind: 'hide' });
          }
          scanSegment(i + 2, close);
          i = tokEnd;
          continue;
        }
      }

      // 单字符斜体：*em*
      if (s[i] === '*' && s[i + 1] !== '*') {
        let close = i + 1;
        while (close < end) {
          if (s[close] === '\\') {
            close += 2;
            continue;
          }
          if (s[close] === '*' && s[close + 1] !== '*' && s[close - 1] !== '*') break;
          close++;
        }
        if (close > i + 1 && close < end) {
          const tokEnd = close + 1;
          out.push({ from: i + 1, to: close, kind: 'mark', className: 'cm-em' });
          if (touches(i, tokEnd)) {
            out.push({ from: i, to: i + 1, kind: 'mark', className: 'cm-cell-mark' });
            out.push({ from: close, to: tokEnd, kind: 'mark', className: 'cm-cell-mark' });
          } else {
            out.push({ from: i, to: i + 1, kind: 'hide' });
            out.push({ from: close, to: tokEnd, kind: 'hide' });
          }
          scanSegment(i + 1, close);
          i = tokEnd;
          continue;
        }
      }

      // 链接：[label](url)（排除图片 ![alt](url)）
      if (s[i] === '[' && (i === start || s[i - 1] !== '!')) {
        const closeBracket = s.indexOf('](', i + 1);
        if (closeBracket > i + 1 && closeBracket < end) {
          const closeParen = s.indexOf(')', closeBracket + 2);
          if (closeParen > closeBracket + 2 && closeParen < end) {
            const tokEnd = closeParen + 1;
            out.push({ from: i + 1, to: closeBracket, kind: 'mark', className: 'cm-link' });
            if (touches(i, tokEnd)) {
              out.push({ from: i, to: i + 1, kind: 'mark', className: 'cm-cell-mark' });
              out.push({ from: closeBracket, to: tokEnd, kind: 'mark', className: 'cm-cell-mark' });
            } else {
              out.push({ from: i, to: i + 1, kind: 'hide' });
              out.push({ from: closeBracket, to: tokEnd, kind: 'hide' });
            }
            i = tokEnd;
            continue;
          }
        }
      }

      // 常用行内 HTML 标签：<u> / <kbd> / <sup> / <sub>
      if (s[i] === '<') {
        const m = /^<(u|kbd|sup|sub)>([\s\S]*?)<\/\1>/i.exec(s.slice(i, end));
        if (m) {
          const tag = m[1].toLowerCase();
          const openLen = tag.length + 2;
          const closeLen = tag.length + 3;
          const tokEnd = i + m[0].length;
          const innerFrom = i + openLen;
          const innerTo = tokEnd - closeLen;
          const cls =
            tag === 'u'
              ? 'cm-underline'
              : tag === 'kbd'
                ? 'cm-kbd'
                : tag === 'sup'
                  ? 'cm-sup'
                  : 'cm-sub';
          if (innerTo > innerFrom) {
            out.push({ from: innerFrom, to: innerTo, kind: 'mark', className: cls });
          }
          if (touches(i, tokEnd)) {
            out.push({ from: i, to: innerFrom, kind: 'mark', className: 'cm-cell-mark' });
            out.push({ from: innerTo, to: tokEnd, kind: 'mark', className: 'cm-cell-mark' });
          } else {
            out.push({ from: i, to: innerFrom, kind: 'hide' });
            out.push({ from: innerTo, to: tokEnd, kind: 'hide' });
          }
          i = tokEnd;
          continue;
        }
      }

      i++;
    }
  };

  let lineStart = 0;
  while (lineStart <= s.length) {
    const nl = s.indexOf('\n', lineStart);
    const lineEnd = nl < 0 ? s.length : nl;
    if (lineEnd > lineStart) scanSegment(lineStart, lineEnd);
    if (nl < 0) break;
    lineStart = nl + 1;
  }

  return out;
}

/**
 * 在单元格纯文本上切换对称行内标记（`**` / `*` / `` ` `` / `~~` / `==`），保护 `**` 不被 `*` 误拆。
 * @returns {{ text: string, selFrom: number, selTo: number }}
 */
export function toggleCellWrapString(text, from, to, marker) {
  const s = String(text ?? '');
  const a = Math.max(0, Math.min(from, to, s.length));
  const b = Math.max(a, Math.min(Math.max(from, to), s.length));
  const len = marker.length;
  const sel = s.slice(a, b);

  const isSingleStarOnDouble = (pos, side) => {
    if (marker !== '*') return false;
    return side === 'before'
      ? pos >= 2 && s.slice(pos - 2, pos) === '**' && (pos < 3 || s.slice(pos - 3, pos) !== '***')
      : s.slice(pos, pos + 2) === '**' && s.slice(pos, pos + 3) !== '***';
  };

  // 1. 选区本身已被 marker 包裹
  if (
    sel.length >= len * 2 &&
    sel.startsWith(marker) &&
    sel.endsWith(marker) &&
    !(marker === '*' && sel.length >= 4 && sel.startsWith('**') && sel.endsWith('**') && !sel.startsWith('***'))
  ) {
    const inner = sel.slice(len, sel.length - len);
    return {
      text: s.slice(0, a) + inner + s.slice(b),
      selFrom: a,
      selTo: a + inner.length,
    };
  }

  // 2. 选区外侧紧贴 marker
  const hasBefore = a >= len && s.slice(a - len, a) === marker && !isSingleStarOnDouble(a, 'before');
  const hasAfter = s.slice(b, b + len) === marker && !isSingleStarOnDouble(b, 'after');
  if (hasBefore && hasAfter) {
    return {
      text: s.slice(0, a - len) + sel + s.slice(b + len),
      selFrom: a - len,
      selTo: b - len,
    };
  }

  // 3. 包裹选区（空光标时插入成对标记并落光标在中间）
  return {
    text: s.slice(0, a) + marker + sel + marker + s.slice(b),
    selFrom: a + len,
    selTo: b + len,
  };
}

/** 在单元格纯文本上插入或包裹 Markdown 链接 `[文字](https://)`，自动选中 URL 部分。 */
export function wrapCellLinkString(text, from, to) {
  const s = String(text ?? '');
  const a = Math.max(0, Math.min(from, to, s.length));
  const b = Math.max(a, Math.min(Math.max(from, to), s.length));
  const label = a === b ? '链接文字' : s.slice(a, b);
  const url = 'https://';
  const insert = `[${label}](${url})`;
  const next = s.slice(0, a) + insert + s.slice(b);
  if (a === b) {
    return { text: next, selFrom: a + 1, selTo: a + 1 + label.length };
  }
  const urlStart = a + 1 + label.length + 2;
  return { text: next, selFrom: urlStart, selTo: urlStart + url.length };
}

const CELL_SINGLE_PAIRS = { '(': ')', '[': ']', '{': '}', '`': '`', '"': '"' };
const CELL_CLOSERS = new Set([')', ']', '}', '`', '"']);
const HIDE_DECO = Decoration.replace({});
const MARK_DECO_CACHE = new Map();
const markDeco = (cls) => {
  let d = MARK_DECO_CACHE.get(cls);
  if (!d) {
    d = Decoration.mark({ class: cls });
    MARK_DECO_CACHE.set(cls, d);
  }
  return d;
};

function buildCellDecorations(state) {
  const text = state.doc.toString();
  const sel = state.selection.main;
  const ranges = buildCellInlineRanges(text, sel.from, sel.to);
  if (!ranges.length) return Decoration.none;
  const decos = [];
  for (const r of ranges) {
    if (r.to <= r.from) continue;
    decos.push((r.kind === 'hide' ? HIDE_DECO : markDeco(r.className)).range(r.from, r.to));
  }
  return Decoration.set(decos, true);
}

const cellInlinePreview = ViewPlugin.fromClass(
  class {
    constructor(view) {
      this.decorations = buildCellDecorations(view.state);
    }
    update(update) {
      if (update.docChanged || update.selectionSet) {
        this.decorations = buildCellDecorations(update.state);
      }
    }
  },
  { decorations: (v) => v.decorations },
);

/** 在单元格原位打开无侵入式编辑器（真实浏览器内嵌轻量 CM6 保留行内样式；无 DOM 单测环境退回 textarea） */
export async function openCellEditor(view, td, opts = {}) {
  let info = td && td._cell;
  if (!info) return;
  rememberTableCell(info.tableLine, info.row, info.col);

  const initialValue = String(info.text || '').replace(/<br\s*\/?>/gi, '\n');
  const initialCaret = caretOffsetFromPoint(td, opts.clientX, opts.clientY, initialValue);

  // 已经开着就先把上一格提交掉（点另一格 = 确认并跳转）；
  // 提交会改变源码长度，旧 DOM 上的偏移随之失效，所以提交后按行列重新取一次。
  if (active) {
    const want = { line: info.tableLine, row: info.row, col: info.col };
    const { changed } = (await commit(null, { refocus: false })) || {};
    if (changed || td?.isConnected === false || !td?._cell) {
      const fresh = await waitCell(view, want.line, want.row, want.col);
      if (!fresh) return;
      td = fresh;
      info = fresh._cell;
    }
  }

  if (view.state.readOnly) return;
  const rect = td.getBoundingClientRect();
  const cs = getComputedStyle(td);
  const borderL = parseFloat(cs.borderLeftWidth) || 0;
  const borderT = parseFloat(cs.borderTopWidth) || 0;
  const borderR = parseFloat(cs.borderRightWidth) || 0;
  const borderB = parseFloat(cs.borderBottomWidth) || 0;
  const innerW = rect.width > 0 ? Math.max(0, rect.width - borderL - borderR) : (td.clientWidth || 0);
  const innerH = rect.height > 0 ? Math.max(0, rect.height - borderT - borderB) : (td.clientHeight || 0);
  const lhPx = parseFloat(cs.lineHeight);
  const fsPx = parseFloat(cs.fontSize);
  const unitlessLineHeight =
    Number.isFinite(lhPx) && Number.isFinite(fsPx) && fsPx > 0
      ? String(Number((lhPx / fsPx).toFixed(6)))
      : cs.lineHeight;
  const value = String(info.text || '').replace(/<br\s*\/?>/gi, '\n');
  const caret = Math.max(0, Math.min(initialCaret, value.length));
  const useCM = typeof Node === 'function' && td instanceof Node && typeof Range === 'function';

  const applyRoleClass = (el) => {
    if (info.row === 0 || td.tagName === 'TH') {
      el.classList?.add('is-header');
    }
  };

  const baseStyle = {
    left: rect.left + borderL + 'px',
    top: rect.top + borderT + 'px',
    width: innerW + 'px',
    minHeight: innerH + 'px',
    fontFamily: cs.fontFamily,
    fontSize: cs.fontSize,
    fontWeight: cs.fontWeight,
    fontVariantNumeric: cs.fontVariantNumeric,
    lineHeight: unitlessLineHeight,
    letterSpacing: cs.letterSpacing,
    textAlign: cs.textAlign,
    padding: cs.padding,
    color: cs.color,
  };
  for (const prop of ['fontFeatureSettings', 'textWrap', 'textAutospace', 'textSpacingTrim', 'lineBreak']) {
    if (typeof cs[prop] === 'string' && cs[prop]) {
      baseStyle[prop] = cs[prop];
    }
  }

  const scrollWrap = td.closest?.('.cm-table-scroll');
  let host;
  let cellView = null;
  let extraCleanup = null;

  if (useCM) {
    host = document.createElement('div');
    host.className = 'cm-cell-editor';
    applyRoleClass(host);
    host.setAttribute('role', 'textbox');
    host.setAttribute('aria-label', '编辑表格单元格');
    host.dataset.row = String(info.row);
    host.dataset.col = String(info.col);
    Object.assign(host.style, baseStyle);

    let lastExpanded = null;
    let lastCapped = null;
    const syncExpanded = () => {
      const h = host.scrollHeight;
      const expanded = h > innerH + 2;
      const capped = h > 320;
      if (expanded !== lastExpanded) {
        lastExpanded = expanded;
        host.classList.toggle('is-expanded', expanded);
      }
      if (capped !== lastCapped) {
        lastCapped = capped;
        if (capped) {
          host.style.maxHeight = '320px';
          host.style.overflowY = 'auto';
        } else {
          host.style.maxHeight = '';
          host.style.overflowY = 'hidden';
        }
      }
    };

    const handleNavKey = (key, shiftKey, altKey) => {
      if (key === 'Escape') {
        closeCellEditor();
        return true;
      }
      if (key === 'Tab') {
        commit(shiftKey ? 'prev' : 'next');
        return true;
      }
      if (key === 'Enter') {
        if (shiftKey) return false;
        commit(altKey ? 'up' : 'down');
        return true;
      }
      return false;
    };

    const applyCellTransform = (cv, fn) => {
      const { from, to } = cv.state.selection.main;
      const res = fn(cv.state.doc.toString(), from, to);
      cv.dispatch({
        changes: { from: 0, to: cv.state.doc.length, insert: res.text },
        selection: { anchor: res.selFrom, head: res.selTo },
        userEvent: 'input',
      });
      return true;
    };

    const cellPairHandler = EditorView.inputHandler.of((cv, from, to, inserted) => {
      if (inserted.length !== 1) return false;
      const docStr = cv.state.doc.toString();
      if (from !== to) {
        const right = CELL_SINGLE_PAIRS[inserted] || (['*', '_', '~', '='].includes(inserted) ? inserted : null);
        if (!right) return false;
        const inner = docStr.slice(from, to);
        cv.dispatch({
          changes: { from, to, insert: inserted + inner + right },
          selection: { anchor: from + 1, head: from + 1 + inner.length },
          userEvent: 'input.type',
        });
        return true;
      }
      const nextCh = docStr[from] || '';
      if (CELL_CLOSERS.has(inserted) && nextCh === inserted) {
        cv.dispatch({ selection: { anchor: from + 1 }, userEvent: 'input.type' });
        return true;
      }
      const prevCh = from > 0 ? docStr[from - 1] : '';
      if (CELL_SINGLE_PAIRS[inserted] && prevCh !== '\\') {
        if (inserted === '"' && prevCh && !/[\s([{，。：；！？、]/.test(prevCh)) return false;
        cv.dispatch({
          changes: { from, insert: inserted + CELL_SINGLE_PAIRS[inserted] },
          selection: { anchor: from + 1 },
          userEvent: 'input.type',
        });
        return true;
      }
      return false;
    });

    const cellKeymap = Prec.highest(
      keymap.of([
        { key: 'Escape', run: () => handleNavKey('Escape', false, false) },
        { key: 'Tab', run: () => handleNavKey('Tab', false, false) },
        { key: 'Shift-Tab', run: () => handleNavKey('Tab', true, false) },
        { key: 'Enter', run: () => handleNavKey('Enter', false, false) },
        { key: 'Alt-Enter', run: () => handleNavKey('Enter', false, true) },
        { key: 'Mod-b', run: (cv) => applyCellTransform(cv, (s, a, b) => toggleCellWrapString(s, a, b, '**')) },
        { key: 'Mod-i', run: (cv) => applyCellTransform(cv, (s, a, b) => toggleCellWrapString(s, a, b, '*')) },
        { key: 'Mod-e', run: (cv) => applyCellTransform(cv, (s, a, b) => toggleCellWrapString(s, a, b, '`')) },
        { key: 'Mod-Shift-x', run: (cv) => applyCellTransform(cv, (s, a, b) => toggleCellWrapString(s, a, b, '~~')) },
        { key: 'Mod-Shift-h', run: (cv) => applyCellTransform(cv, (s, a, b) => toggleCellWrapString(s, a, b, '==')) },
        { key: 'Mod-k', run: (cv) => applyCellTransform(cv, wrapCellLinkString) },
        {
          key: 'Shift-Enter',
          run: (cv) => {
            const { from, to } = cv.state.selection.main;
            cv.dispatch({
              changes: { from, to, insert: '\n' },
              selection: { anchor: from + 1 },
            });
            return true;
          },
        },
      ]),
    );

    const state = EditorState.create({
      doc: value,
      selection: { anchor: caret },
      extensions: [
        EditorView.lineWrapping,
        history(),
        cellKeymap,
        cellPairHandler,
        keymap.of([...historyKeymap, ...defaultKeymap]),
        cellInlinePreview,
        EditorView.updateListener.of((u) => {
          if (u.docChanged || u.geometryChanged) syncExpanded();
        }),
        EditorView.contentAttributes.of({ spellcheck: 'false' }),
      ],
    });

    td.classList?.add('is-editing');
    document.body.appendChild(host);
    cellView = new EditorView({ state, parent: host });

    // 兼容 selftest 等外部访问：暴露 .value 读写属性并支持在 host 上派发合成按键事件
    Object.defineProperty(host, 'value', {
      configurable: true,
      get: () => (cellView ? cellView.state.doc.toString() : ''),
      set: (next) => {
        if (!cellView) return;
        const textVal = String(next ?? '');
        cellView.dispatch({
          changes: { from: 0, to: cellView.state.doc.length, insert: textVal },
          selection: { anchor: textVal.length },
        });
      },
    });

    host.addEventListener('mousedown', (e) => e.stopPropagation());
    host.addEventListener('keydown', (e) => {
      if (e.target !== host) return;
      if (e.isComposing || e.keyCode === 229) return;
      if (handleNavKey(e.key, e.shiftKey, e.altKey)) {
        e.preventDefault();
      }
    });
    host.addEventListener('focusout', (e) => {
      if (!active || active.el !== host) return;
      if (e.relatedTarget && host.contains(e.relatedTarget)) return;
      // 整个窗口失焦（切到别的应用）不要当成「编辑结束」，否则正在改的内容会被直接写回/关掉
      if (!document.hasFocus()) return;
      commit(null, { refocus: false });
    });

    active = { el: host, view, cellView, info, td, rect };
    cellView.contentDOM.focus({ preventScroll: true });
    syncExpanded();
    extraCleanup = () => {
      cellView?.destroy();
      cellView = null;
    };
  } else {
    const ta = document.createElement('textarea');
    ta.className = 'cm-cell-editor';
    applyRoleClass(ta);
    ta.value = value;
    ta.spellcheck = false;
    ta.setAttribute('aria-label', '编辑表格单元格');
    ta.dataset.row = String(info.row);
    ta.dataset.col = String(info.col);
    Object.assign(ta.style, { ...baseStyle, height: innerH + 'px' });

    const syncHeight = () => {
      ta.style.height = 'auto';
      const nextH = Math.max(innerH, ta.scrollHeight);
      const capped = Math.min(320, nextH);
      ta.style.height = capped + 'px';
      ta.style.overflowY = nextH > 320 ? 'auto' : 'hidden';
      ta.classList?.toggle?.('is-expanded', nextH > innerH + 2);
    };
    ta.addEventListener('input', syncHeight);

    ta.addEventListener('mousedown', (e) => e.stopPropagation());
    ta.addEventListener('keydown', (e) => {
      // 中文输入法组字过程中的 Enter/Tab 属于 IME，不能当导航
      if (e.isComposing || e.keyCode === 229) return;
      const mod = e.ctrlKey || e.metaKey;
      const key = String(e.key || '').toLowerCase();
      if (mod && !e.altKey) {
        const from = ta.selectionStart ?? ta.value.length;
        const to = ta.selectionEnd ?? from;
        let res = null;
        if (!e.shiftKey && key === 'b') res = toggleCellWrapString(ta.value, from, to, '**');
        else if (!e.shiftKey && key === 'i') res = toggleCellWrapString(ta.value, from, to, '*');
        else if (!e.shiftKey && key === 'e') res = toggleCellWrapString(ta.value, from, to, '`');
        else if (e.shiftKey && key === 'x') res = toggleCellWrapString(ta.value, from, to, '~~');
        else if (e.shiftKey && key === 'h') res = toggleCellWrapString(ta.value, from, to, '==');
        else if (!e.shiftKey && key === 'k') res = wrapCellLinkString(ta.value, from, to);
        if (res) {
          e.preventDefault();
          ta.value = res.text;
          if (typeof ta.setSelectionRange === 'function') ta.setSelectionRange(res.selFrom, res.selTo);
          syncHeight();
          return;
        }
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        closeCellEditor();
        return;
      }
      if (e.key === 'Tab') {
        e.preventDefault();
        commit(e.shiftKey ? 'prev' : 'next');
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        if (e.shiftKey) {
          const from = ta.selectionStart;
          const to = ta.selectionEnd;
          ta.value = ta.value.slice(0, from) + '\n' + ta.value.slice(to);
          ta.selectionStart = ta.selectionEnd = from + 1;
          syncHeight();
          return;
        }
        commit(e.altKey ? 'up' : 'down');
      }
    });
    ta.addEventListener('blur', () => {
      if (!active || active.el !== ta) return;
      if (!document.hasFocus()) return;
      commit(null, { refocus: false });
    });

    td.classList?.add('is-editing');
    document.body.appendChild(ta);
    host = ta;
    active = { el: ta, view, info, td, rect };

    ta.focus();
    if (typeof ta.setSelectionRange === 'function') {
      ta.setSelectionRange(caret, caret);
    }
    syncHeight();
  }

  // 滚动/改窗口时让浮层跟着单元格走（比「一滚就关」更接近直觉），
  // 单元格整体离开视口才收掉。
  const onScroll = () => {
    if (!active || active.el !== host) return;
    const r = td.getBoundingClientRect();
    if (r.bottom < 0 || r.top > window.innerHeight) {
      commit(null, { refocus: false });
      return;
    }
    host.style.left = r.left + borderL + 'px';
    host.style.top = r.top + borderT + 'px';
  };
  view.scrollDOM.addEventListener('scroll', onScroll, { passive: true });
  scrollWrap?.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll);
  active.cleanup = () => {
    td.classList?.remove('is-editing');
    view.scrollDOM.removeEventListener('scroll', onScroll);
    scrollWrap?.removeEventListener('scroll', onScroll);
    window.removeEventListener('resize', onScroll);
    if (extraCleanup) extraCleanup();
  };
}

function closeCellEditor({ refocus = true } = {}) {
  if (!active) return;
  const { el, cleanup, view } = active;
  active = null;
  if (cleanup) cleanup();
  el.remove();
  if (refocus) view.focus();
}

/**
 * 提交当前单元格。
 * @param {null|'next'|'prev'|'down'|'up'} dir 提交后跳到哪一格
 */
async function commit(dir, { refocus = true } = {}) {
  const a = active;
  if (!a) return { changed: false };
  active = null;
  const value = a.cellView ? a.cellView.state.doc.toString() : a.el.value;
  if (a.cleanup) a.cleanup();
  a.el.remove();

  const { view, info } = a;
  const doc = view.state.doc;
  // 文档在编辑期间被别处改过 → 区间已不可信，放弃写回
  const intact = info.to <= doc.length && doc.sliceString(info.from, info.to) === info.raw;
  let changed = false;

  if (intact) {
    const raw = ESC(value.replace(/\r\n?/g, '\n').replace(/\n/g, '<br>'));
    if (raw !== info.raw) {
      changed = true;
      selfDispatch = true;
      try {
        view.dispatch({ changes: { from: info.from, to: info.to, insert: raw } });
      } finally {
        selfDispatch = false;
      }
    }
  }

  if (changed) await settle();

  if (!dir) {
    if (refocus) view.focus();
    return { changed };
  }

  let { row, col } = info;
  const maxRow = info.rows - 1;
  const maxCol = info.cols - 1;

  if (dir === 'next') {
    if (col < maxCol) col++;
    else {
      col = 0;
      row++;
    }
  } else if (dir === 'prev') {
    if (col > 0) col--;
    else if (row > 0) {
      row--;
      col = maxCol;
    }
  } else if (dir === 'down') {
    row++;
  } else if (dir === 'up') {
    row--;
  }

  if (row < 0) {
    view.focus();
    return;
  }

  if (row > maxRow) {
    if (view.state.readOnly) return;
    // 越出末行 → 补一行（列数与表头一致）
    const found = locateTable(view.state.doc, info.tableLine);
    const wrap = findWrap(view, info.tableLine);
    const at = found ? found.to : wrap ? Number(wrap.dataset.to) : info.tableTo;
    const blank = '|' + new Array(info.cols).fill('  ').join('|') + '|';
    view.dispatch({ changes: { from: at, insert: '\n' + blank } });
    await settle();
    row = maxRow + 1;
    col = Math.min(col, maxCol);
  }

  const td = await waitCell(view, info.tableLine, row, col);
  if (td) openCellEditor(view, td);
  else if (refocus) view.focus();
}

const tableCursor = new Map();

export function tableCursorAt(lineNo) {
  return tableCursor.get(lineNo) || { row: 0, col: 0 };
}

function rememberTableCell(lineNo, row, col) {
  tableCursor.set(lineNo, { row, col });
}

/** 把还开着的格子写回源码。工具条改表格结构之前先调用，避免浮层指向过期区间。 */
export function commitCellEditor() {
  if (!active) return Promise.resolve();
  return commit(null, { refocus: false });
}

function splitCells(text) {
  return splitTableRow(text).map((cell) => cell.raw);
}

function joinRow(cells) {
  return '| ' + cells.join(' | ') + ' |';
}

function locateTable(doc, lineNo) {
  const table = scanTables(doc).find((item) => item.startLine === lineNo);
  return table ? { from: table.from, to: table.to } : null;
}

/**
 * 按当前表头行号重读整张表，再整段写回。
 * 不沿用 widget 上的 from/to：格子刚提交过的话，末尾偏移已经变了。
 */
export async function editTable(view, lineNo, mutate) {
  if (view.state.readOnly) return false;
  if (active) await commit(null, { refocus: false });
  if (view.state.readOnly) return false;
  const found = locateTable(view.state.doc, lineNo);
  if (!found) return false;
  const raw = view.state.doc.sliceString(found.from, found.to);
  const rows = raw.split('\n').filter((line) => line.trim()).map(splitCells);
  if (rows.length < 2) return false;
  const maxCols = Math.max(...rows.map((r) => r.length));
  rows.forEach((r, idx) => {
    const fill = idx === 1 ? '---' : '';
    while (r.length < maxCols) r.push(fill);
  });
  const copy = cloneTableRows(rows);
  if (mutate(copy) === false) return false;
  const text = copy.map(joinRow).join('\n');
  if (text === raw) return false;
  view.dispatch({ changes: { from: found.from, to: found.to, insert: text } });
  view.focus();
  return true;
}

/* ---------------- 格式化表格源码（Typora 的「格式化表格源码」） ---------------- */

/** 显示宽度：CJK / 全角字符按 2 列算，其余按 1 列，用于把源码表格对齐。 */
function displayWidth(text) {
  let n = 0;
  for (const ch of String(text)) {
    const cp = ch.codePointAt(0) || 0;
    const wide =
      (cp >= 0x1100 && cp <= 0x115f) ||
      (cp >= 0x2e80 && cp <= 0xa4cf) ||
      (cp >= 0xac00 && cp <= 0xd7a3) ||
      (cp >= 0xf900 && cp <= 0xfaff) ||
      (cp >= 0xfe30 && cp <= 0xfe6f) ||
      (cp >= 0xff00 && cp <= 0xff60) ||
      (cp >= 0xffe0 && cp <= 0xffe6) ||
      (cp >= 0x20000 && cp <= 0x3fffd);
    n += wide ? 2 : 1;
  }
  return n;
}

const padTo = (text, width) => text + ' '.repeat(Math.max(0, width - displayWidth(text)));

function alignOfSpec(spec) {
  const s = String(spec || '').trim();
  if (s.startsWith(':') && s.endsWith(':')) return 'center';
  if (s.endsWith(':')) return 'right';
  return 'left';
}

/** 与 setAlign 的写法保持一致：左对齐也带前冒号（`:---`）。 */
function specFor(align, width) {
  const w = Math.max(3, width);
  if (align === 'center') return `:${'-'.repeat(Math.max(1, w - 2))}:`;
  if (align === 'right') return `${'-'.repeat(Math.max(2, w - 1))}:`;
  return `:${'-'.repeat(Math.max(2, w - 1))}`;
}

/**
 * 把整张表的源码按列宽重新对齐（中文按 2 宽），分隔行按原对齐方式重写。
 * 只改源码排版，不改变单元格内容。
 */
export async function formatTable(view, lineNo) {
  if (view.state.readOnly) return false;
  if (active) await commit(null, { refocus: false });
  if (view.state.readOnly) return false;
  const found = locateTable(view.state.doc, lineNo);
  if (!found) return false;
  const raw = view.state.doc.sliceString(found.from, found.to);
  const rows = raw
    .split('\n')
    .filter((line) => line.trim())
    .map(splitCells);
  if (rows.length < 2) return false;

  const cols = Math.max(...rows.map((row) => row.length));
  const widths = Array.from({ length: cols }, () => 3);
  rows.forEach((row, index) => {
    if (index === 1) return; // 分隔行由对齐方式重新生成
    for (let c = 0; c < cols; c++) {
      widths[c] = Math.max(widths[c], displayWidth(String(row[c] ?? '').trim()));
    }
  });

  const out = rows
    .map((row, index) => {
      const cells = [];
      for (let c = 0; c < cols; c++) {
        const text = String(row[c] ?? '').trim();
        cells.push(index === 1 ? specFor(alignOfSpec(text), widths[c]) : padTo(text, widths[c]));
      }
      return joinRow(cells);
    })
    .join('\n');

  if (out === raw) return false;
  view.dispatch({ changes: { from: found.from, to: found.to, insert: out } });
  view.focus();
  return true;
}

/** 供外部（例如打开新文件）强制作废当前编辑 */
export function cancelCellEditor() {
  if (!active) return;
  const { el, cleanup } = active;
  active = null;
  if (cleanup) cleanup();
  el.remove();
}
