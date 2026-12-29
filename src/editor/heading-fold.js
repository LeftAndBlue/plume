/**
 * Markdown 标题章节折叠（H1–H3）：
 * - 纯函数 `computeHeadingFoldLines` 计算任意标题行的折叠范围（跳过围栏代码块与尾随空行）
 * - 接入 CodeMirror 6 `foldService` + `codeFolding` + 仅显示在标题行的轻量折叠槽 `foldGutter`
 * - 提供快捷键 Ctrl+Alt+[（折叠当前章节）与 Ctrl+Alt+]（展开当前章节）
 */
import { codeFolding, foldEffect, foldedRanges, foldGutter, foldService, unfoldEffect } from '@codemirror/language';
import { keymap } from '@codemirror/view';
import { getCodeFences } from './code-fences.js';
import { getLineIndex } from './line-index.js';
import { computeHeadingFoldLines, headingLevelOfLine } from './extrasText.js';
import { t } from '../i18n.js';

export { computeHeadingFoldLines, headingLevelOfLine };

/**
 * 按文档对象缓存全部 H1–H3 章节折叠表（O(N) 单次扫描，跳过围栏代码块）：
 * 避免 foldGutter 每次视口/击键为每一行重复 O(N) 拷贝整篇文档。
 */
const foldTableCache = new WeakMap();

function buildHeadingFoldTable(doc, maxLevel = 3) {
  let byLevel = foldTableCache.get(doc);
  if (!byLevel) {
    byLevel = new Map();
    foldTableCache.set(doc, byLevel);
  }
  const cached = byLevel.get(maxLevel);
  if (cached) return cached;

  const ranges = new Map();
  const headings = [];
  const { texts, starts } = getLineIndex(doc);
  const lineEnd = (n) => starts[n - 1] + texts[n - 1].length;
  let fenceChar = null;
  let fenceLen = 0;

  for (let i = 1; i <= texts.length; i++) {
    const text = texts[i - 1];
    const fm = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(text);
    if (fm) {
      const ch = fm[1][0];
      const len = fm[1].length;
      if (!fenceChar) {
        fenceChar = ch;
        fenceLen = len;
        continue;
      }
      if (fenceChar === ch && len >= fenceLen && !fm[2].trim()) {
        fenceChar = null;
        fenceLen = 0;
        continue;
      }
    }
    if (fenceChar) continue;
    const lv = headingLevelOfLine(text);
    if (lv > 0) headings.push({ lineNo: i, level: lv });
  }

  for (let idx = 0; idx < headings.length; idx++) {
    const h = headings[idx];
    if (h.level > maxLevel) continue;
    let endLine = texts.length;
    for (let next = idx + 1; next < headings.length; next++) {
      if (headings[next].level <= h.level) {
        endLine = headings[next].lineNo - 1;
        break;
      }
    }
    while (endLine > h.lineNo && !texts[endLine - 1].trim()) {
      endLine--;
    }
    if (endLine > h.lineNo) {
      ranges.set(h.lineNo, {
        from: lineEnd(h.lineNo),
        to: lineEnd(endLine),
        level: h.level,
      });
    }
  }

  const table = { ranges, headings };
  byLevel.set(maxLevel, table);
  return table;
}

/** 单行纯文本编辑快路径：按 ChangeSet O(K) 平移已缓存章节折叠区间。 */
export function mapCachedFoldTable(oldDoc, newDoc, changes) {
  const prevByLevel = foldTableCache.get(oldDoc);
  if (!prevByLevel) return;
  const mappedByLevel = new Map();
  for (const [maxLevel, entry] of prevByLevel) {
    const ranges = new Map();
    for (const [lineNo, r] of entry.ranges) {
      ranges.set(lineNo, {
        from: changes.mapPos(r.from, 1),
        to: changes.mapPos(r.to, 1),
        level: r.level,
      });
    }
    mappedByLevel.set(maxLevel, { ranges, headings: entry.headings });
  }
  foldTableCache.set(newDoc, mappedByLevel);
}

/** CodeMirror `doc` 版本：返回 `{ from, to }` 字符区间或 `null`。 */
export function computeHeadingFoldRange(doc, lineNo, maxLevel = 3) {
  if (!doc || lineNo < 1 || lineNo > doc.lines) return null;
  // 先 O(1) 过滤非标题行，避免为非标题行构建表或做无用查找
  const lv = headingLevelOfLine(doc.line(lineNo).text);
  if (lv <= 0 || lv > maxLevel) return null;
  const hit = buildHeadingFoldTable(doc, maxLevel).ranges.get(lineNo);
  return hit ? { from: hit.from, to: hit.to } : null;
}

/** 查找光标所在或最近的上方 H1–H3 标题行号（自动跳过围栏代码块内的 `#` 注释）。 */
function findEnclosingHeadingLine(doc, pos, maxLevel = 3) {
  const cur = doc.lineAt(Math.min(pos, doc.length)).number;
  const { headings } = buildHeadingFoldTable(doc, maxLevel);
  for (let i = headings.length - 1; i >= 0; i--) {
    const h = headings[i];
    if (h.lineNo <= cur && h.level <= maxLevel) return h.lineNo;
  }
  return 0;
}

export function foldCurrentHeading(view) {
  const lineNo = findEnclosingHeadingLine(view.state.doc, view.state.selection.main.head);
  if (!lineNo) return false;
  const range = computeHeadingFoldRange(view.state.doc, lineNo);
  if (!range) return false;
  view.dispatch({ effects: foldEffect.of(range) });
  return true;
}

export function unfoldCurrentHeading(view) {
  const lineNo = findEnclosingHeadingLine(view.state.doc, view.state.selection.main.head);
  if (!lineNo) return false;
  const range = computeHeadingFoldRange(view.state.doc, lineNo);
  if (!range) return false;
  view.dispatch({ effects: unfoldEffect.of(range) });
  return true;
}

export function foldAllHeadings(view, maxLevel = 3) {
  const doc = view.state.doc;
  const { ranges } = buildHeadingFoldTable(doc, maxLevel);
  const effects = [];
  // 跳过已被外层更高标题区间覆盖的内层标题，避免派发重叠 foldEffect
  let coveredTo = -1;
  for (const r of ranges.values()) {
    if (r.from <= coveredTo) continue;
    effects.push(foldEffect.of({ from: r.from, to: r.to }));
    coveredTo = r.to;
  }
  if (!effects.length) return false;
  view.dispatch({ effects });
  return true;
}

export function unfoldAllHeadings(view) {
  const effects = [];
  const cursor = foldedRanges(view.state).iter();
  while (cursor.value) {
    effects.push(unfoldEffect.of({ from: cursor.from, to: cursor.to }));
    cursor.next();
  }
  if (!effects.length) return false;
  view.dispatch({ effects });
  return true;
}

/** 计算闭合围栏代码块的折叠范围（从首围栏行末到尾围栏行末），至少包含 1 行代码正文才允许折叠。 */
export function computeCodeFenceFoldRange(state, lineNo) {
  if (!state?.doc || lineNo < 1 || lineNo > state.doc.lines) return null;
  const block = getCodeFences(state).find((b) => b.close && b.open.line.number === lineNo);
  if (!block || block.close.line.number <= block.open.line.number + 1) return null;
  return { from: block.open.line.to, to: block.close.line.to };
}

/** 切换指定首行行号的围栏代码块折叠/展开状态。 */
export function toggleCodeFenceFold(view, openLineNo) {
  if (!view?.state) return false;
  const range = computeCodeFenceFoldRange(view.state, openLineNo);
  if (!range) return false;
  let alreadyFolded = false;
  foldedRanges(view.state).between(range.from, range.to, (from, to) => {
    if (from === range.from && to === range.to) alreadyFolded = true;
  });
  view.dispatch({
    effects: alreadyFolded ? unfoldEffect.of(range) : foldEffect.of(range),
  });
  return true;
}

export function headingFoldExtension() {
  return [
    foldService.of((state, lineStart) => {
      const line = state.doc.lineAt(lineStart);
      return computeHeadingFoldRange(state.doc, line.number, 3) || computeCodeFenceFoldRange(state, line.number);
    }),
    codeFolding({
      placeholderDOM(view, onclick, prepared) {
        const el = document.createElement('span');
        const isCode = prepared?.kind === 'code';
        el.className = isCode ? 'cm-heading-fold-pill cm-code-fold-pill' : 'cm-heading-fold-pill';
        if (isCode) {
          const langPrefix = prepared.lang ? `${prepared.lang} · ` : '';
          const linesSuffix = prepared.lines > 0 ? ` (${prepared.lines})` : '';
          el.textContent = `${langPrefix}${t('fold.codePill')}${linesSuffix}`;
          el.title = t('fold.codePillTitle');
        } else {
          el.textContent = t('fold.pill');
          el.title = t('fold.pillTitle');
        }
        el.addEventListener('click', onclick);
        return el;
      },
      preparePlaceholder(state, range) {
        const line = state.doc.lineAt(range.from);
        const m = /^\s{0,3}(?:`{3,}|~{3,})\s*([^\s`~]*)/.exec(line.text);
        if (!m) return { kind: 'heading' };
        const endLine = state.doc.lineAt(Math.min(range.to, state.doc.length)).number;
        const lines = Math.max(0, endLine - line.number - 1);
        return { kind: 'code', lang: m[1] || '', lines };
      },
    }),
    foldGutter({
      markerDOM(open) {
        const el = document.createElement('span');
        el.className = 'cm-heading-fold-marker' + (open ? ' is-open' : ' is-closed');
        el.textContent = open ? '▾' : '▸';
        el.title = open ? t('fold.collapse') : t('fold.expand');
        return el;
      },
    }),
    keymap.of([
      { key: 'Mod-Alt-[', run: foldCurrentHeading },
      { key: 'Mod-Alt-]', run: unfoldCurrentHeading },
    ]),
  ];
}
