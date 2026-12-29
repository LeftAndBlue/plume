import { Decoration, EditorView } from '@codemirror/view';
import { StateEffect, StateField } from '@codemirror/state';
import { buildOutline, mapCachedOutline } from './outline.js';
import { getCodeFences, isFenceDraft, mapCachedFences } from './code-fences.js';
import { mapCachedFoldTable } from './heading-fold.js';
import { getLineIndex } from './line-index.js';
import { isCursorStrictlyInside } from './typing-ergonomics.js';
import { parseStandaloneHtmlImage, scanDetailsBlocks } from './extrasText.js';
import { footnoteDef, mapCachedTables, parseImageAttrs, scanFrontMatter, scanTables } from './rich-doc.js';
import { FootnoteDefWidget, FrontMatterWidget, MermaidWidget } from './rich-widgets.js';
import {
  DetailsWidget,
  HrWidget,
  PageBreakWidget,
  ImageWidget,
  editingImageField,
  setEditingImage,
  MathWidget,
  TableWidget,
  TocWidget,
  currentDocBase,
  docBaseField,
} from './widgets.js';

/** 用于在非文档变更时强制重算装饰（例如切换专注模式） */
export const refreshDecorations = StateEffect.define();

/**
 * 源代码模式：把实时预览整个关掉，只留 markdown 语法高亮。
 * 做成 StateField 而不是 body class —— 装饰计算发生在 state 层，
 * 只有 state 变了才会重算，靠 DOM class 得手动 dispatch 一次，容易漏。
 */
export const setSourceMode = StateEffect.define();

export const sourceModeField = StateField.define({
  create: () => false,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setSourceMode)) return !!e.value;
    return value;
  },
});

export const inSourceMode = (state) => !!state.field(sourceModeField, false);

export const LARGE_DOC_CHARS = 500000;
export const LARGE_DOC_LINES = 12000;
export const BLOCK_WINDOW_MARGIN = 200;

export function isLargeDoc(doc) {
  return !!doc && (doc.length > LARGE_DOC_CHARS || doc.lines > LARGE_DOC_LINES);
}

/** 超大文档视口窗口更新事件与状态字段（只对可见视口上下各 200 行做块级扫描）。 */
export const setBlockViewport = StateEffect.define();

export const blockViewportField = StateField.define({
  create: () => ({ startLine: 1, endLine: 1 + BLOCK_WINDOW_MARGIN * 2 }),
  update(value, tr) {
    for (const e of tr.effects) {
      if (e.is(setBlockViewport) && e.value) return e.value;
    }
    return value;
  },
});

export function activeLineSet(state) {
  const doc = state.doc;
  const set = new Set();
  for (const r of state.selection.ranges) {
    const a = doc.lineAt(r.from).number;
    const b = doc.lineAt(Math.min(r.to, doc.length)).number;
    for (let n = a; n <= b; n++) set.add(n);
  }
  return set;
}

export function parseDest(destRaw) {
  let inner = String(destRaw || '').trim();
  let title = '';
  const tm = /\s+"([^"]*)"\s*$/.exec(inner);
  if (tm) {
    title = tm[1];
    inner = inner.slice(0, tm.index).trim();
  }
  const src = inner.replace(/^</, '').replace(/>$/, '').trim();
  return { src, title };
}

/* ---------------- 块级装饰（StateField：块装饰只能由 state 提供） ---------------- */

// 只有这些行需要随光标显形/收起。普通正文之间移动光标时，块级装饰完全不变，
// 不必把整篇文档重新扫一遍。缓存按不可变 Text 保存，文档一变自然失效。
const blockActivityCache = new WeakMap();
const detailsBlockCache = new WeakMap();
const largeDocNotified = new WeakSet();
const blockDebug = { computed: 0, reused: 0 };

/**
 * 在不将整篇 Text rope 扁平化为巨型字符串的前提下，按叶子分片快速嗅探区间内是否存在 `<details` 标签。
 * 99% 不含折叠块的普通 Markdown 文档在每次按键时可零字符串拷贝直接跳过。
 */
function rangeMayContainDetails(doc, from, to) {
  if (typeof doc.iterRange === 'function') {
    const iter = doc.iterRange(from, to);
    let tail = '';
    while (!iter.next().done) {
      const val = iter.value;
      if (!val) continue;
      const probe = tail + val;
      if (probe.includes('<') && /<details/i.test(probe)) return true;
      tail = val.length > 8 ? val.slice(-8) : val;
    }
    return false;
  }
  return /<details/i.test(doc.sliceString(from, to));
}

function getDetailsBlocksInRange(doc, scanStart, scanEnd, large) {
  if (!large) {
    const cached = detailsBlockCache.get(doc);
    if (cached) return cached;
    if (!rangeMayContainDetails(doc, 0, doc.length)) {
      const empty = [];
      detailsBlockCache.set(doc, empty);
      return empty;
    }
    const parsed = scanDetailsBlocks(doc.toString()).map((blk) => ({
      blk,
      absFrom: blk.from,
      absTo: blk.to,
    }));
    detailsBlockCache.set(doc, parsed);
    return parsed;
  }
  const sliceBase = doc.line(scanStart).from;
  const sliceEnd = doc.line(scanEnd).to;
  if (!rangeMayContainDetails(doc, sliceBase, sliceEnd)) return [];
  return scanDetailsBlocks(doc.sliceString(sliceBase, sliceEnd)).map((blk) => ({
    blk,
    absFrom: sliceBase + blk.from,
    absTo: sliceBase + blk.to,
  }));
}

export function blockDecorationStats() {
  return { ...blockDebug };
}

/**
 * 判断表格是否应展开为 Markdown 源码：
 * - 单点光标（r.empty）落入表格行：展开（支持右键「编辑表格源码」及方向键进入）。
 * - 非空拖选且严格位于表格源码内部（非整表原子选中）：保留源码态（支持源码态下拖选改字）。
 * - 跨段拖选经过表格或 Ctrl+A 全选：保持 TableWidget 渲染，防止拖选误触把表格炸成源码。
 */
export function shouldExpandTableSource(state, table) {
  if (state.readOnly) return false;
  const doc = state.doc;
  for (const r of state.selection.ranges) {
    const a = doc.lineAt(r.from).number;
    const b = doc.lineAt(Math.min(r.to, doc.length)).number;
    if (b < table.startLine || a > table.endLine) continue;
    if (r.empty) return true;
    if (r.from >= table.from && r.to <= table.to && !(r.from === table.from && r.to === table.to)) {
      return true;
    }
  }
  return false;
}

function blockActivityKey(state) {
  const sensitive = blockActivityCache.get(state.doc);
  if (!sensitive) return '*';
  const doc = state.doc;
  const parts = [];
  for (const r of state.selection.ranges) {
    const a = doc.lineAt(r.from).number;
    const b = doc.lineAt(Math.min(r.to, doc.length)).number;
    let hit = false;
    for (let n = a; n <= b; n++) {
      if (sensitive.has(n)) {
        hit = true;
        break;
      }
    }
    if (hit) parts.push(r.empty ? `${a}` : `${a}-${b}:${r.from}:${r.to}`);
  }
  return parts.join(',');
}

function computeBlockDecos(state) {
  const doc = state.doc;
  blockDebug.computed++;
  const sensitive = new Set();
  blockActivityCache.set(doc, sensitive);
  // 源代码模式：不渲染任何块，原文就是所见
  if (inSourceMode(state)) return Decoration.none;
  // 超大文档改为视口窗口渲染（可见视口上下各 200 行），兼顾流畅度与表格/公式/图片渲染
  const large = isLargeDoc(doc);
  let scanStart = 1;
  let scanEnd = doc.lines;
  if (large) {
    if (!largeDocNotified.has(doc) && typeof document !== 'undefined') {
      largeDocNotified.add(doc);
      queueMicrotask(() => document.dispatchEvent(new CustomEvent('plume-large-doc-fallback')));
    }
    const win = state.field(blockViewportField, false);
    if (win) {
      scanStart = Math.max(1, Math.min(doc.lines, win.startLine));
      scanEnd = Math.max(scanStart, Math.min(doc.lines, win.endLine));
    } else {
      scanEnd = Math.min(doc.lines, 1 + BLOCK_WINDOW_MARGIN * 2);
    }
  }
  const readOnly = !!state.readOnly;
  const active = readOnly ? new Set() : activeLineSet(state);
  const out = [];
  const codeByLine = new Map();
  for (const block of getCodeFences(state)) {
    if (large && (block.endLineNo < scanStart || block.open.line.number > scanEnd)) continue;
    codeByLine.set(block.open.line.number, block);
  }
  const tableByLine = new Map();
  for (const table of scanTables(doc)) {
    if (large && (table.endLine < scanStart || table.startLine > scanEnd)) continue;
    tableByLine.set(table.startLine, table);
  }

  const tocRe = /^\s{0,3}\[toc\]\s*$/i;
  // 目录条目和侧栏大纲共用一套标题解析，两处显示的层级/顺序才不会打架。
  // 全文扫描比逐行判断贵，所以等真遇到 [toc] 再算。
  let headingsCache = null;
  const headingList = () => (headingsCache || (headingsCache = buildOutline(state)));

  // 预扫描 <details> 折叠块区间，并在主循环跳过其内部块级装饰，防止嵌套 Decoration.replace 重叠导致全文档块渲染崩塌。
  const detailsByLine = new Map();
  for (const { blk, absFrom, absTo } of getDetailsBlocksInRange(doc, scanStart, scanEnd, large)) {
    if (absTo <= absFrom || absTo > doc.length) continue;
    const startNo = doc.lineAt(absFrom).number;
    const endNo = doc.lineAt(absTo).number;
    let touched = false;
    for (let ln = startNo; ln <= endNo; ln++) {
      sensitive.add(ln);
      if (active.has(ln)) touched = true;
    }
    if (!touched) {
      detailsByLine.set(startNo, { blk, absFrom, absTo, endNo });
    }
  }

  const { texts, starts } = getLineIndex(doc);
  const lineCount = texts.length;
  let i = scanStart;
  const frontMatter = scanStart === 1 ? scanFrontMatter(doc) : null;
  while (i <= scanEnd) {
    const detailsHit = detailsByLine.get(i);
    if (detailsHit) {
      out.push(
        Decoration.replace({
          block: true,
          widget: new DetailsWidget(
            detailsHit.blk.summary,
            detailsHit.blk.body,
            detailsHit.blk.open,
            detailsHit.absFrom,
            detailsHit.absTo,
          ),
        }).range(detailsHit.absFrom, detailsHit.absTo),
      );
      i = detailsHit.endNo + 1;
      continue;
    }

    const text = texts[i - 1];
    const lineFrom = starts[i - 1];
    const lineTo = lineFrom + text.length;

    // 围栏代码块：内部不参与其它块级渲染，整段跳过。
    // 区间与行内装饰、复制、空块删除共用同一个扫描器，多个代码块不会各配各的对。
    const code = codeByLine.get(i);
    if (code && !isFenceDraft(code)) {
      const lang = (code.lang || '').trim().toLowerCase();
      const cursorIn = !readOnly && state.selection.ranges.some((r) => r.from <= code.to && r.to >= code.from);
      if (lang === 'mermaid') {
        for (let n = code.open.line.number; n <= code.endLineNo; n++) sensitive.add(n);
      }
      if (lang === 'mermaid' && !cursorIn) {
        out.push(
          Decoration.replace({
            block: true,
            widget: new MermaidWidget(doc.sliceString(code.codeFrom, code.codeTo), code.from),
          }).range(code.from, code.to)
        );
      }
      i = code.endLineNo + 1;
      continue;
    }

    if (i === 1 && frontMatter) {
      const fm = frontMatter;
      for (let n = fm.startLine; n <= fm.endLine; n++) sensitive.add(n);
      if (fm) {
        let inside = false;
        for (let k = fm.startLine; k <= fm.endLine; k++) {
          if (active.has(k)) inside = true;
        }
        if (!inside) {
          out.push(
            Decoration.replace({
              block: true,
              widget: new FrontMatterWidget(fm.fields, fm.from),
            }).range(fm.from, fm.to)
          );
          i = fm.endLine + 1;
          continue;
        }
      }
    }

    const fnLine = footnoteDef(text);
    if (fnLine) sensitive.add(i);
    if (fnLine && !active.has(i)) {
      out.push(
        Decoration.replace({
          block: true,
          widget: new FootnoteDefWidget(fnLine.id, fnLine.text, lineFrom),
        }).range(lineFrom, lineTo)
      );
      i++;
      continue;
    }

    // 单行公式块 $$...$$
    // 光标在块外：整行换成渲染结果。光标进来：源码留着，正下方再挂一张实时预览，高度不塌。
    if (/^\s{0,3}\$\$.+\$\$\s*$/.test(text)) {
      sensitive.add(i);
      const inner = /^\s{0,3}\$\$([\s\S]+)\$\$\s*$/.exec(text)[1].trim();
      if (!active.has(i)) {
        out.push(
          Decoration.replace({ block: true, widget: new MathWidget(inner, true, lineFrom) }).range(lineFrom, lineTo)
        );
      } else {
        out.push(
          Decoration.widget({ block: true, side: 1, widget: new MathWidget(inner, true, lineFrom, true) }).range(lineTo)
        );
      }
      i++;
      continue;
    }

    // 多行公式块
    if (/^\s{0,3}\$\$\s*$/.test(text)) {
      let j = i + 1;
      while (j <= lineCount && !/^\s{0,3}\$\$\s*$/.test(texts[j - 1])) {
        if (codeByLine.has(j)) {
          j = lineCount + 1;
          break;
        }
        j++;
      }
      // 未闭合的 $$ 不折叠整篇文档尾部，按普通源码保留
      if (j > lineCount) {
        i++;
        continue;
      }
      const endLine = j;
      for (let n = i; n <= endLine; n++) sensitive.add(n);
      let anyActive = false;
      for (let k = i; k <= endLine; k++) {
        if (active.has(k)) {
          anyActive = true;
          break;
        }
      }
      const tex = [];
      for (let k = i + 1; k < endLine; k++) tex.push(texts[k - 1]);
      const formula = tex.join('\n');
      const endLineTo = starts[endLine - 1] + texts[endLine - 1].length;
      if (!anyActive) {
        out.push(
          Decoration.replace({ block: true, widget: new MathWidget(formula, true, lineFrom) }).range(
            lineFrom,
            endLineTo
          )
        );
      } else {
        out.push(
          Decoration.widget({
            block: true,
            side: 1,
            widget: new MathWidget(formula, true, lineFrom, true),
          }).range(endLineTo)
        );
      }
      i = endLine + 1;
      continue;
    }

    // 目录：整行只有一个 [toc]（Typora 的写法）时渲染成可点击的目录块
    if (tocRe.test(text)) {
      sensitive.add(i);
      if (!active.has(i)) {
        out.push(
          Decoration.replace({ block: true, widget: new TocWidget(headingList(), lineFrom) }).range(lineFrom, lineTo)
        );
      }
      i++;
      continue;
    }

    // PDF 打印分页符：<div class="page-break"></div> 或 <!-- pagebreak -->
    if (/^\s*(?:<div\s+class=["']page-break["']\s*>\s*<\/div>|<!--\s*pagebreak\s*-->)\s*$/i.test(text)) {
      sensitive.add(i);
      if (!active.has(i)) {
        out.push(
          Decoration.replace({ block: true, widget: new PageBreakWidget(lineFrom) }).range(lineFrom, lineTo),
        );
      }
      i++;
      continue;
    }

    // 表格：共享扫描器已经处理外侧管道省略、代码 span 内竖线和列数归一化。
    const table = tableByLine.get(i);
    if (table) {
      for (let n = table.startLine; n <= table.endLine; n++) sensitive.add(n);
      if (!shouldExpandTableSource(state, table)) {
        out.push(
          Decoration.replace({
            block: true,
            widget: new TableWidget(table.rows, table.aligns, table.from, table.to, table.startLine, table.delimiters),
          }).range(table.from, table.to)
        );
      }
      i = table.endLine + 1;
      continue;
    }

    // 独占一行的图片用块级替换。行内 widget 塞一个块级 div 时，CM 只量到行盒上半截：
    // 下半截点不中，点中上半截后又会在图前面多出一行才画出地址。
    const loneImg = /^([ \t]*)(!\[[^\]]*\]\(([^)\n]*)\)(?:\{[^{}\n]*\})?)[ \t]*$/.exec(text);
    if (loneImg && !/^\s*\|/.test(text)) {
      sensitive.add(i);
      const imgFrom = lineFrom + loneImg[1].length;
      const imgSyntax = loneImg[2];
      const imgTo = imgFrom + imgSyntax.length;
      const { src, title } = parseDest(loneImg[3]);
      const attr = /\{([^{}]*)\}\s*$/.exec(imgSyntax);
      const spec = attr ? parseImageAttrs(attr[1]) : { width: '', align: '' };
      if (src) {
        const alt = /^!\[([^\]]*)\]/.exec(imgSyntax);
        const editingNow = state.field(editingImageField, false);
        const editing = !!editingNow && editingNow.from === imgFrom && editingNow.to === imgTo;
        // 盲打 `![alt](a|)` 时光标在语法内部且未进入弹窗编辑态：保留源码，防止刚敲出首字符就被 ImageWidget 吞光标
        if (!readOnly && !editing && isCursorStrictlyInside(state.selection.ranges, imgFrom, imgTo)) {
          i++;
          continue;
        }
        out.push(
          Decoration.replace({
            block: true,
            widget: new ImageWidget(
              src,
              alt ? alt[1] : '',
              title,
              imgFrom,
              imgTo,
              false,
              state.field(docBaseField, false) ?? currentDocBase(),
              editing,
              spec.width,
              spec.align,
              attr ? attr[0].trim() : ''
            ),
          }).range(lineFrom, lineTo)
        );
        i++;
        continue;
      }
    }

    const htmlImg = parseStandaloneHtmlImage(text);
    if (htmlImg) {
      sensitive.add(i);
      const imgFrom = lineFrom + htmlImg.fromOffset;
      const imgTo = lineFrom + htmlImg.toOffset;
      const editingNow = state.field(editingImageField, false);
      const editing = !!editingNow && editingNow.from === imgFrom && editingNow.to === imgTo;
      if (!readOnly && !editing && isCursorStrictlyInside(state.selection.ranges, imgFrom, imgTo)) {
        i++;
        continue;
      }
      out.push(
        Decoration.replace({
          block: true,
          widget: new ImageWidget(
            htmlImg.src,
            htmlImg.alt,
            htmlImg.title,
            imgFrom,
            imgTo,
            false,
            state.field(docBaseField, false) ?? currentDocBase(),
            editing,
            htmlImg.width,
            htmlImg.align,
            ''
          ),
        }).range(lineFrom, lineTo)
      );
      i++;
      continue;
    }

    // 分割线（排除 setext 标题的二条横线）。文首信息里的 --- 不是分割线。
    const inFront = frontMatter && i >= frontMatter.startLine && i <= frontMatter.endLine;
    if (!inFront && /^\s{0,3}((-\s*){3,}|(\*\s*){3,}|(_\s*){3,})$/.test(text)) {
      sensitive.add(i);
    }
    if (!inFront && /^\s{0,3}((-\s*){3,}|(\*\s*){3,}|(_\s*){3,})$/.test(text) && !active.has(i)) {
      const prevBlank = i === 1 || !texts[i - 2].trim();
      if (prevBlank) {
        out.push(Decoration.replace({ block: true, widget: new HrWidget(lineFrom) }).range(lineFrom, lineTo));
      }
    }
    i++;
  }
  return Decoration.set(out, true);
}

function isPlainBlockSafeLine(text) {
  return (
    text.trim().length > 0 &&
    !/^\s{0,3}[-*_=#>]/.test(text) &&
    !/^\.\.\.\s*$/.test(text) &&
    !/[`~|$<!\[]/.test(text)
  );
}

function canReuseBlockDecosOnPlainEdit(tr) {
  if (inSourceMode(tr.startState) || inSourceMode(tr.state)) return null;
  if (tr.startState.readOnly !== tr.state.readOnly) return null;
  if (tr.startState.field(editingImageField, false) || tr.state.field(editingImageField, false)) return null;
  const oldDoc = tr.startState.doc;
  const newDoc = tr.state.doc;
  if (isLargeDoc(oldDoc) || isLargeDoc(newDoc)) return null;
  if (oldDoc.lines !== newDoc.lines) return null;
  const sensitive = blockActivityCache.get(oldDoc);
  if (!sensitive) return null;

  let ok = true;
  let hasChange = false;
  tr.changes.iterChanges((fromA, toA, fromB, toB) => {
    if (!ok) return;
    hasChange = true;
    const lineA1 = oldDoc.lineAt(fromA).number;
    const lineA2 = oldDoc.lineAt(toA).number;
    const lineB1 = newDoc.lineAt(fromB).number;
    const lineB2 = newDoc.lineAt(toB).number;
    if (lineA1 !== lineA2 || lineB1 !== lineB2 || lineA1 !== lineB1) {
      ok = false;
      return;
    }
    const n = lineA1;
    if (n <= 1) {
      ok = false;
      return;
    }
    if (sensitive.has(n) || sensitive.has(n - 1) || sensitive.has(n + 1)) {
      ok = false;
      return;
    }
    if (!isPlainBlockSafeLine(oldDoc.line(n).text) || !isPlainBlockSafeLine(newDoc.line(n).text)) {
      ok = false;
      return;
    }
    if (n < oldDoc.lines && /^\s{0,3}(?:=+|-+)\s*$/.test(oldDoc.line(n + 1).text)) {
      ok = false;
      return;
    }
  });
  return ok && hasChange ? sensitive : null;
}

export const blockDecorations = StateField.define({
  create: (state) => {
    try {
      return computeBlockDecos(state);
    } catch (e) {
      console.warn('[block]', e);
      return Decoration.none;
    }
  },
  update(value, tr) {
    // 切源代码模式、切专注模式都要重算：它们不改文档也不动选区
    const forced = tr.effects.some(
      (e) => e.is(setSourceMode) || e.is(setEditingImage) || e.is(refreshDecorations) || e.is(setBlockViewport)
    );
    if (!forced && !tr.docChanged && !tr.selection) return value.map(tr.changes);
    if (!forced && !tr.docChanged && tr.selection) {
      // 普通正文之间移动光标不会改变任何块级 widget。只有进入/离开表格、
      // 公式、脚注、目录、Mermaid 等显形敏感行时才需要重新扫描。
      if (blockActivityKey(tr.startState) === blockActivityKey(tr.state)) {
        blockDebug.reused++;
        return value;
      }
    }
    if (!forced && tr.docChanged) {
      const reusedSensitive = canReuseBlockDecosOnPlainEdit(tr);
      if (reusedSensitive) {
        const oldDoc = tr.startState.doc;
        const newDoc = tr.state.doc;
        blockActivityCache.set(newDoc, reusedSensitive);
        if (blockActivityKey(tr.startState) === blockActivityKey(tr.state)) {
          const prevDetails = detailsBlockCache.get(oldDoc);
          if (prevDetails) {
            detailsBlockCache.set(
              newDoc,
              prevDetails.length
                ? prevDetails.map(({ blk, absFrom, absTo }) => ({
                    blk: {
                      ...blk,
                      from: tr.changes.mapPos(blk.from, 1),
                      to: tr.changes.mapPos(blk.to, 1),
                    },
                    absFrom: tr.changes.mapPos(absFrom, 1),
                    absTo: tr.changes.mapPos(absTo, 1),
                  }))
                : prevDetails,
            );
          }
          mapCachedTables(oldDoc, newDoc, tr.changes);
          mapCachedFences(oldDoc, newDoc, tr.changes);
          mapCachedOutline(oldDoc, newDoc, tr.changes);
          mapCachedFoldTable(oldDoc, newDoc, tr.changes);
          blockDebug.reused++;
          return value.map(tr.changes);
        }
      }
    }
    try {
      return computeBlockDecos(tr.state);
    } catch (e) {
      console.warn('[block]', e);
      return Decoration.none;
    }
  },
  provide: (f) => EditorView.decorations.from(f),
});
