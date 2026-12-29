import { Decoration, EditorView, ViewPlugin } from '@codemirror/view';
import { Prec, StateEffect } from '@codemirror/state';
import { syntaxTree } from '@codemirror/language';
import { getCodeFences, isFenceDraft } from './code-fences.js';
import { buildOutline, computeHeadingNumbers } from './outline.js';
import { isCursorStrictlyInside } from './typing-ergonomics.js';
import { computeBlockWindow, scanStyledInlineHtml, shouldRefreshBlockWindow } from './extrasText.js';
import { footnoteDef, imageBraceAfter, scanFrontMatter, scanInlineHtml, scanTables } from './rich-doc.js';
import { FootnoteRefWidget } from './rich-widgets.js';
import {
  FenceChipWidget,
  FenceLangWidget,
  ImageWidget,
  editingImageField,
  MathWidget,
  TaskWidget,
  TextWidget,
  currentDocBase,
  docBaseField,
} from './widgets.js';
import {
  BLOCK_WINDOW_MARGIN,
  activeLineSet,
  blockDecorationStats,
  blockDecorations,
  blockViewportField,
  inSourceMode,
  isLargeDoc,
  parseDest,
  refreshDecorations,
  setBlockViewport,
  setSourceMode,
  sourceModeField,
} from './block-decorations.js';

export {
  refreshDecorations,
  setSourceMode,
  sourceModeField,
  isLargeDoc,
  setBlockViewport,
  blockViewportField,
  blockDecorationStats,
  blockDecorations,
};

const CODE_NODES = new Set(['InlineCode', 'FencedCode', 'CodeText', 'CodeBlock', 'CodeInfo', 'CodeMark']);

const referenceDefCache = new WeakMap();
function getReferenceDefs(doc) {
  let defs = referenceDefCache.get(doc);
  if (defs) return defs;
  defs = new Map();
  let fence = null;
  for (let n = 1; n <= doc.lines; n++) {
    const text = doc.line(n).text;
    const f = /^\s{0,3}(`{3,}|~{3,})/.exec(text);
    if (f) {
      if (!fence) fence = f[1][0];
      else if (f[1][0] === fence) fence = null;
      continue;
    }
    if (fence) continue;
    const m = /^\s{0,3}\[([^\]^][^\]]*)\]:\s*(\S+)(?:\s+["'(](.*)["')])?\s*$/.exec(text);
    if (m) defs.set(m[1].toLowerCase(), { href: m[2].replace(/^<|>$/g, ''), title: m[3] || '' });
  }
  referenceDefCache.set(doc, defs);
  return defs;
}

/* ---------------- 公共工具 ---------------- */

/** 空光标落在这一行。拖出的选区不算，避免整行加深和选区蓝叠在一起。 */
function caretOnLine(state, lineNo) {
  const line = state.doc.line(lineNo);
  for (const range of state.selection.ranges) {
    if (range.empty && range.head >= line.from && range.head <= line.to) return true;
  }
  return false;
}

/** 光标或选区是否贴到 [from, to]。行内标记只在这时展开，避免整行一起炸开。 */
function cursorTouchesRange(state, from, to) {
  for (const r of state.selection.ranges) {
    if (!r.empty) {
      if (r.from <= to + 1 && r.to >= from - 1) return true;
      continue;
    }
    const headLine = state.doc.lineAt(r.head);
    // 光标的贴近容差不能跨逻辑行：光标在下一空行时，上一行末尾的
    // `**` 不应重新显示，否则看起来像加粗没有生效。
    if (from >= headLine.from && to <= headLine.to && r.from <= to + 1 && r.to >= from - 1) return true;
  }
  return false;
}

function quoteDepth(text) {
  const m = /^[ \t]{0,3}((?:>[ \t]*)+)/.exec(text);
  if (!m) return 0;
  let n = 0;
  for (const ch of m[1]) if (ch === '>') n++;
  return n;
}

/** 从当前行向上找最近的 `> [!NOTE]` 头，嵌套在同一段引用里的行都算进去。 */
function calloutInfo(doc, lineNo) {
  if (lineNo < 1 || lineNo > doc.lines || !quoteDepth(doc.line(lineNo).text)) return null;
  const limit = Math.max(1, lineNo - 60);
  for (let n = lineNo; n >= limit; n--) {
    const t = doc.line(n).text;
    if (!quoteDepth(t)) return null;
    const m = /^[ \t]{0,3}(?:>[ \t]*)+\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/i.exec(t);
    if (m) return { type: m[1].toLowerCase(), head: n === lineNo, label: m[1].toUpperCase() };
  }
  return null;
}

function eatSpace(doc, to, lineTo) {
  if (to < lineTo && /\s/.test(doc.sliceString(to, to + 1))) return to + 1;
  return to;
}

/**
 * 有序列表的显示编号——按层级重排，不看源码里那个数字。
 *
 * Typora 就是这么干的：`1.` 复制十行贴进去，渲染出来仍是 1 2 3…；
 * 子项重新从 1 起数。我们的渲染器原来把源码里的数字原样画出来，
 * 于是「Tab 缩进一个子项」之后，子项顶着「4.」挂在那里，一眼就觉得坏掉了。
 *
 * 往上数同级兄弟，代价是 O(同列表长度)，比全文重排便宜得多，也不用缓存。
 */
function listLineInfo(text) {
  // 引用标记后最多吃掉一个空白；其余空白仍属于列表缩进。
  // 例如 `>    1. item` 去掉 `> ` 后还剩 3 个空格，不能被引用前缀一起吞掉。
  const quote = /^[ \t]{0,3}((?:>[ \t]?)+)/.exec(text);
  const contentStart = quote ? quote[0].length : 0;
  const m = /^([ \t]*)([-*+]|\d+[.)])(?:[ \t]|$)/.exec(text.slice(contentStart));
  if (!m) return null;
  let depth = 0;
  if (quote) for (const c of quote[1]) if (c === '>') depth++;
  let width = 0;
  for (const c of m[1]) width += c === '\t' ? 4 : 1;
  return { contentStart, depth, width, ordered: /^\d/.test(m[2]) };
}

function orderedNumber(doc, lineNo, width, depth = 0) {
  let n = 1;
  for (let k = lineNo - 1; k >= 1; k--) {
    const t = doc.line(k).text;
    if (!t.trim()) break; // 空行 = 列表断开（兜底逻辑按严格列表算；正常路径由 AST 缓存处理宽松列表）
    const info = listLineInfo(t);
    if (!info) {
      // 非列表标记行：若处于同一引用层且缩进更深，视为当前列表项的续行继续向上找
      const quote = /^[ \t]{0,3}((?:>[ \t]?)+)/.exec(t);
      let lineDepth = 0;
      if (quote) for (const c of quote[1]) if (c === '>') lineDepth++;
      if (lineDepth !== depth) break;
      const contentStart = quote ? quote[0].length : 0;
      const lead = /^[ \t]*/.exec(t.slice(contentStart))[0];
      let leadWidth = 0;
      for (const c of lead) leadWidth += c === '\t' ? 4 : 1;
      if (leadWidth > width && t.slice(contentStart).trim()) continue;
      break;
    }
    if (info.depth !== depth) break; // 引用内外、不同引用层级不能混成同一组编号
    if (info.width < width) break; // 撞到上一级 → 本列表从这一项开始
    if (info.width === width) {
      if (info.ordered) n++; // 只数同级的数字项；子项不计
      else break; // 同级无序列表打断有序列表编号
    }
  }
  return n;
}

/* ---------------- 行内装饰（ViewPlugin：只在视口内计算） ---------------- */

/**
 * 计算专注模式的纵向聚焦区间（起止文档偏移）：
 * - 优先使用 CM6 measure 阶段测得的真实屏幕可视区 screenWindow（避免在 update() 内读布局报错），
 *   光标在屏内时聚焦光标所在完整段落/代码块；光标离屏时聚焦屏幕中央阅读视线处（45% 高度）的段落。
 */
export function computeFocusRange(view, state = view?.state, fences = null, screenWindow = null) {
  const doc = state.doc;
  if (!doc.length) return { from: 0, to: 0 };
  let head = state.selection.main.head;
  let screenFrom = 0;
  let screenTo = doc.length;
  let midPos = head;
  if (screenWindow && typeof screenWindow.from === 'number' && typeof screenWindow.to === 'number') {
    screenFrom = Math.max(0, Math.min(screenWindow.from, doc.length));
    screenTo = Math.max(screenFrom, Math.min(screenWindow.to, doc.length));
    midPos = Math.max(0, Math.min(screenWindow.mid ?? screenFrom, doc.length));
  } else {
    const sc = view?.scrollDOM;
    let measured = false;
    if (sc && sc.clientHeight > 0 && typeof view.lineBlockAtHeight === 'function') {
      try {
        const st = sc.scrollTop;
        const ch = sc.clientHeight;
        screenFrom = view.lineBlockAtHeight(Math.max(0, st)).from;
        screenTo = view.lineBlockAtHeight(Math.max(0, st + ch)).to;
        midPos = view.lineBlockAtHeight(Math.max(0, st + ch * 0.45)).from;
        measured = true;
      } catch {
        /* update 期间禁止读布局，退回 visibleRanges 并在下一帧由 requestMeasure 补齐 */
      }
    }
    if (!measured && view?.visibleRanges?.length) {
      screenFrom = view.visibleRanges[0].from;
      screenTo = view.visibleRanges[view.visibleRanges.length - 1].to;
      midPos = screenFrom;
    }
  }
  const inScreen = head >= screenFrom && head <= screenTo;
  const anchor = Math.max(0, Math.min(inScreen ? head : midPos, doc.length));

  const blocks = fences || getCodeFences(state);
  for (const block of blocks) {
    if (anchor >= block.from && anchor <= block.to) {
      return { from: block.from, to: block.to };
    }
  }

  let a = doc.lineAt(anchor).number;
  if (!doc.line(a).text.trim()) {
    const maxScreenLine = doc.lineAt(Math.min(screenTo, doc.length)).number;
    let down = a;
    while (down < maxScreenLine && !doc.line(down).text.trim()) down++;
    if (doc.line(down).text.trim()) {
      a = down;
    } else {
      while (a > 1 && !doc.line(a).text.trim()) a--;
    }
  }
  const inAnyFence = (ln) => {
    const lineFrom = doc.line(ln).from;
    return blocks.some((bl) => lineFrom >= bl.from && lineFrom <= bl.to);
  };
  let b = a;
  while (a > 1 && doc.line(a - 1).text.trim() && !inAnyFence(a - 1)) a--;
  while (b < doc.lines && doc.line(b + 1).text.trim() && !inAnyFence(b + 1)) b++;

  // 向前后各顺带纳入 1 个紧邻段落（最多各 6 行），避免只剩 1–2 行时清晰可视区过窄
  const expandPrev = (startLine, maxExtraLines = 6) => {
    let p = startLine - 1;
    let blanks = 0;
    while (p >= 1 && !doc.line(p).text.trim()) {
      blanks++;
      p--;
    }
    if (p < 1 || blanks > 2 || inAnyFence(p)) return startLine;
    let top = p;
    while (top > 1 && doc.line(top - 1).text.trim() && !inAnyFence(top - 1) && p - top + 1 < maxExtraLines) {
      top--;
    }
    return top;
  };
  const expandNext = (endLine, maxExtraLines = 6) => {
    let p = endLine + 1;
    let blanks = 0;
    while (p <= doc.lines && !doc.line(p).text.trim()) {
      blanks++;
      p++;
    }
    if (p > doc.lines || blanks > 2 || inAnyFence(p)) return endLine;
    let bot = p;
    while (bot < doc.lines && doc.line(bot + 1).text.trim() && !inAnyFence(bot + 1) && bot - p + 1 < maxExtraLines) {
      bot++;
    }
    return bot;
  };
  a = expandPrev(a);
  b = expandNext(b);
  return { from: doc.line(a).from, to: doc.line(b).to };
}

export function buildInline(view, screenWindow = null) {
  const { state } = view;
  const doc = state.doc;
  // 源代码模式：行内标记（**、`、链接语法）也原样显示
  if (inSourceMode(state)) return { deco: Decoration.none, outerDeco: Decoration.none, atomic: Decoration.none };
  const active = activeLineSet(state);
  const deco = [];
  const outerDeco = [];
  const atomic = [];
  const lineClasses = new Map();
  const tableRanges = scanTables(doc);
  const tableLines = new Set();
  for (const table of tableRanges) {
    for (let n = table.startLine; n <= table.endLine; n++) tableLines.add(n);
  }

  const addLine = (no, cls) => {
    let s = lineClasses.get(no);
    if (!s) lineClasses.set(no, (s = new Set()));
    s.add(cls);
  };
  const hide = (from, to) => {
    if (to > from) deco.push(Decoration.replace({}).range(from, to));
  };
  const mark = (from, to, cls, attributes) => {
    if (to > from) deco.push(Decoration.mark({ class: cls, attributes }).range(from, to));
  };
  // 粗体 / 斜体 / 删除线可能与 InlineCode 区间完全重合（例如 **`code`**）；
  // 放到独立低优先级层，保证它们始终包在 .cm-inline-code 外层，避免增量更新时把行内代码拆成多段。
  const markOuter = (from, to, cls, attributes) => {
    if (to > from) outerDeco.push(Decoration.mark({ class: cls, attributes }).range(from, to));
  };
  const blockActive = (from, to) => {
    const a = doc.lineAt(from).number;
    const b = doc.lineAt(Math.min(to, doc.length)).number;
    for (let k = a; k <= b; k++) if (active.has(k)) return true;
    return false;
  };
  const cursorTouches = (from, to) => cursorTouchesRange(state, from, to);
  const inCode = (pos) => {
    const tree = syntaxTree(state);
    for (const side of [-1, 1]) {
      let node = tree.resolveInner(pos, side);
      while (node) {
        if (CODE_NODES.has(node.name)) return true;
        node = node.parent;
      }
    }
    return false;
  };

  /**
   * 块级标记的「空格提交」门槛。
   * 正在输入的这一行只有标记本身（-、*、+、1.、>、#），后面还没跟空格时，
   * 一律按普通文本显示：补一个空格才真正变成列表 / 引用 / 标题。
   * 否则想写「-3」「#话题」这类内容，第一个字符就会先把格式套上。
   * 只约束光标所在行，已有文档里的裸标记行仍按 CommonMark 原样渲染。
   */
  const bareMarkLine = (line) =>
    active.has(line.number) && /^ {0,3}(?:#{1,6}|>+|[-*+]|\d{1,9}[.)])$/.test(line.text);

  /**
   * 图片：整行只有一个 `![alt](src)` 时按块级展示，否则跟着文字排。
   * 语法树认出来的和下面兜底扫出来的都走这里，解析规则只写一遍。
   * 返回 false 表示没解析出地址（比如 `![](  )`），交给上层当普通文本。
   */
  const renderImage = (from, to, alt, destRaw) => {
    const { src, title } = parseDest(destRaw);
    if (!src) return false;
    const line = doc.lineAt(from);
    const brace = imageBraceAfter(doc, to);
    const end = brace ? brace.end : to;
    const lone = line.text.trim() === doc.sliceString(from, end).trim();
    // 整行图片由块级字段画，这里再替换一次会和块装饰重叠。
    if (lone) {
      addLine(line.number, 'cm-image-line');
      return true;
    }
    const editingNow = state.field(editingImageField, false);
    const editing = !!editingNow && editingNow.from === from && editingNow.to === end;
    // 盲打行内图片 `![alt](a|)` 时保留源码，避免刚敲出路径首字符就替换成 atomic ImageWidget
    if (!editing && isCursorStrictlyInside(state.selection.ranges, from, end)) {
      return false;
    }
    const d = Decoration.replace({
      widget: new ImageWidget(
        src,
        alt,
        title,
        from,
        end,
        true,
        state.field(docBaseField, false) ?? currentDocBase(),
        editing,
        brace ? brace.width : '',
        brace ? brace.align : '',
        brace ? brace.raw : ''
      ),
    });
    deco.push(d.range(from, end));
    if (!editing) atomic.push(d.range(from, end));
    return true;
  };

  // 语法树已经当 Image 处理过的区间：兜底扫描要跳过，否则同一张图渲染两遍
  const treeImages = [];
  // 语法树已经隐藏过 `>` 标记的行号：避免长文档末尾未解析区域漏藏，也避免重复添加 replace 区间
  const quoteMarkLines = new Set();
  // 已处理过续行缩进的列表续行行号：防止跨 visibleRanges 重复装饰
  const listContLines = new Set();
  // 按 OrderedList AST 节点缓存直接子 ListItem 的 1-based 序号（兼容续行、空行与嵌套子块）
  const orderedListIndexCache = new Map();
  const getOrderedListIndex = (listItemNode) => {
    const ol = listItemNode?.parent;
    if (!ol || ol.name !== 'OrderedList') return 0;
    const key = `${ol.from}:${ol.to}`;
    let map = orderedListIndexCache.get(key);
    if (!map) {
      map = new Map();
      let idx = 0;
      for (let child = ol.firstChild; child; child = child.nextSibling) {
        if (child.name === 'ListItem') {
          idx++;
          map.set(child.from, idx);
        }
      }
      orderedListIndexCache.set(key, map);
    }
    return map.get(listItemNode.from) || 0;
  };

  /* 专注模式：除当前段落外整体淡出（按真实可视区判定，光标离屏时自动聚焦屏幕中央段落） */
  const codeFences = getCodeFences(state);
  const focusMode = typeof document !== 'undefined' && !!document.body?.classList?.contains('focus-mode');
  let focusFrom = 0;
  let focusTo = 0;
  if (focusMode) {
    const fr = computeFocusRange(view, state, codeFences, screenWindow);
    focusFrom = fr.from;
    focusTo = fr.to;
  }

  const frontMatter = scanFrontMatter(doc);
  const frontClosed =
    frontMatter &&
    !state.selection.ranges.some((r) => r.from <= frontMatter.to && r.to >= frontMatter.from);

  for (const range of view.visibleRanges) {
    // 预筛与当前可见范围相交的表格：视口内无表格时，语法树每个节点的表格跳过判断降为 O(1)
    const rangeTables = tableRanges.length
      ? tableRanges.filter((table) => table.to >= range.from && table.from <= range.to)
      : [];

    // 代码块边界由统一扫描器给出，不依赖语法树当前的临时配对状态。
    // 已闭合块的两条围栏始终收起；只有尚未闭合、正在输入的首围栏允许显形。
    for (const block of codeFences) {
      if (isFenceDraft(block)) continue;
      if ((block.lang || '').trim().toLowerCase() === 'mermaid') {
        const cursorIn = state.selection.ranges.some((r) => r.from <= block.to && r.to >= block.from);
        if (!cursorIn) continue;
      }
      if (block.to < range.from || block.from > range.to) continue;
      const first = block.open.line;
      const last = block.close ? block.close.line : doc.lineAt(block.to);
      const fromLine = Math.max(first.number, doc.lineAt(range.from).number);
      const toLine = Math.min(last.number, doc.lineAt(range.to).number);
      for (let k = fromLine; k <= toLine; k++) {
        addLine(k, 'cm-code-line');
        if (k === first.number) {
          addLine(k, 'cm-code-first');
          addLine(k, 'cm-no-ln');
        }
        if (k === last.number) addLine(k, 'cm-code-last');
        if (block.close && k === last.number) addLine(k, 'cm-no-ln');
        if (block.close) {
          if (k === first.number) addLine(k, 'cm-fence-open');
          if (k === last.number) addLine(k, 'cm-fence-close');
          if (k === first.number + 1) addLine(k, 'cm-code-body-first');
          if (k === last.number - 1) addLine(k, 'cm-code-body-last');
        }
      }

      const editingUnclosedFence = !block.close && !block.implicit && active.has(first.number);
      if (editingUnclosedFence) addLine(first.number, 'cm-fence-pending');
      if (!editingUnclosedFence && first.from >= range.from && first.from <= range.to) {
        deco.push(
          Decoration.replace({
            widget: new FenceChipWidget(
              block.lang,
              first.from,
              block.codeFrom,
              block.codeTo,
              block.infoFrom,
              block.infoTo
            ),
          }).range(first.from, first.to)
        );
      }
      const cursorInBlock = state.selection.ranges.some((r) => r.from <= block.to && r.to >= block.from);
      if (block.close && last.from >= range.from && last.from <= range.to) {
        deco.push(
          Decoration.replace({
            widget: new FenceLangWidget(block.lang, block.infoFrom, block.infoTo, cursorInBlock),
          }).range(last.from, last.to)
        );
      } else if (!block.close && !editingUnclosedFence) {
        // 还没写完的代码块没有尾围栏，语言小框先挂在首行旁边
        deco.push(
          Decoration.widget({
            widget: new FenceLangWidget(block.lang, block.infoFrom, block.infoTo, cursorInBlock),
            side: 1,
          }).range(first.to)
        );
      }
    }

    syntaxTree(state).iterate({
      from: range.from,
      to: range.to,
      enter: (ref) => {
        const name = ref.name;
        const from = ref.from;
        const to = ref.to;
        const node = ref.node;
        // 仅跳过完全落在已收起 Front Matter 区间内的节点，避免根节点 Document (from=0) 被误跳过导致全文语法树渲染失效。
        if (frontClosed && from >= frontMatter.from && to <= frontMatter.to) return false;
        // 表格由块级 TableWidget 完整接管；语法树不再向其中添加强调、链接或图片装饰。
        // 尤其是省略行首 | 的宽松表格，过去会在这里与块级替换区间发生冲突。
        if (rangeTables.length && rangeTables.some((table) => from >= table.from && to <= table.to)) return false;

        if (name === 'Paragraph') {
          const parent = node.parent;
          const raw = doc.sliceString(from, to).trim();
          // 独占一行的图片不是自然段。段后距会在图的上下各垫出一行空白。
          const imageOnly = /^!\[[^\]]*\]\([^)\n]*\)$/.test(raw);
          // 首行缩进只给文档最外层的自然段。引用和列表里的文字不缩进。
          if (!imageOnly && parent && (parent.name === 'Document' || parent.name === 'Blockquote')) {
            const end = to > from ? to - 1 : from;
            const endLine = doc.lineAt(end);
            if (parent.name === 'Document') addLine(doc.lineAt(from).number, 'cm-para-first');
            // 引用最后一行本身由 .cm-quote-last 控制内/外留白，不再叠加 cm-para-last，
            // 避免点击引用或清空引用文字时背景框高度跳变。
            const isQuoteLast =
              parent.name === 'Blockquote' &&
              endLine.number >= doc.lineAt(Math.max(parent.from, parent.to - 1)).number;
            // 下一行本身是空行时，空行已提供完整行高，不再额外叠段后距（也不再随光标进出切换高度）。
            const nextNo = endLine.number + 1;
            const nextIsBlank = nextNo <= doc.lines && !doc.line(nextNo).text.trim();
            if (!isQuoteLast && !nextIsBlank) addLine(endLine.number, 'cm-para-last');
          } else if (parent && parent.name === 'ListItem') {
            // 列表项续行与所属列表项正文左缘对齐（普通列表与引用块内列表共用 --list-indent）
            const itemStartLine = doc.lineAt(parent.from);
            if (!bareMarkLine(itemStartLine)) {
              const itemInfo = listLineInfo(itemStartLine.text);
              const indentEm = ((itemInfo ? itemInfo.width : 0) * 0.75 + 1.5).toFixed(2);
              const endLineNo = doc.lineAt(to > from ? to - 1 : from).number;
              const startLineNo = Math.max(doc.lineAt(from).number, itemStartLine.number + 1);
              for (let ln = startLineNo; ln <= endLineNo; ln++) {
                if (listContLines.has(ln) || tableLines.has(ln)) continue;
                const cl = doc.line(ln);
                if (cl.from < range.from || cl.from > range.to) continue;
                const qPrefix = /^[ \t]{0,3}((?:>[ \t]?)+)/.exec(cl.text);
                const cStart = qPrefix ? qPrefix[0].length : 0;
                const rest = cl.text.slice(cStart);
                if (!rest.trim()) continue;
                listContLines.add(ln);
                addLine(ln, 'cm-li-cont');
                deco.push(
                  Decoration.line({
                    attributes: {
                      style: `--list-indent:${indentEm}em;padding-left:calc(var(--gutter-x, 40px) + ${indentEm}em)`,
                    },
                  }).range(cl.from)
                );
                const lead = /^[ \t]+/.exec(rest);
                if (lead) hide(cl.from + cStart, cl.from + cStart + lead[0].length);
              }
            }
          }
        }

        const heading = /^ATXHeading(\d)$/.exec(name);
        if (heading) {
          const no = doc.lineAt(from).number;
          if (bareMarkLine(doc.line(no))) return; // 只有 #、还没空格：先按普通文本
          addLine(no, 'cm-heading');
          addLine(no, 'cm-h' + heading[1]);
          const mk = node.getChild('HeaderMark');
          if (mk) {
            const end = Math.min(eatSpace(doc, mk.to, doc.lineAt(mk.from).to), to);
            if (!blockActive(from, to)) hide(mk.from, end);
            else {
              // 光标行显示 Typora 式 h1~h6 徽标（浮在左侧留白里，标题文字不横跳），不再显示 ###
              deco.push(
                Decoration.replace({
                  widget: new TextWidget('h' + heading[1], 'cm-heading-badge'),
                }).range(mk.from, end)
              );
            }
          }
          return;
        }

        if (name === 'SetextHeading1' || name === 'SetextHeading2') {
          const no = doc.lineAt(from).number;
          // Setext 下划线只要一个 - / = 就成立。刚敲下第一个字符时别把上一行变成标题，
          // 否则想在段落下写列表（- 空格）时，上一行会先突然变成二级标题。
          const mk0 = node.getChild('HeaderMark');
          const underlineLine = mk0 ? doc.lineAt(mk0.from) : doc.lineAt(Math.max(from, to - 1));
          if (bareMarkLine(underlineLine)) return;
          addLine(no, 'cm-heading');
          addLine(no, 'cm-h' + (name === 'SetextHeading1' ? '1' : '2'));
          if (!blockActive(from, to)) {
            const mk = node.getChild('HeaderMark');
            if (mk) hide(mk.from, mk.to);
          }
          return;
        }

        if (name === 'StrongEmphasis') {
          markOuter(from + 2, to - 2, 'cm-strong');
          if (!cursorTouches(from, to)) {
            let c = node.firstChild;
            while (c) {
              if (c.name === 'EmphasisMark') hide(c.from, c.to);
              c = c.nextSibling;
            }
          }
          return;
        }

        if (name === 'Emphasis') {
          markOuter(from + 1, to - 1, 'cm-em');
          if (!cursorTouches(from, to)) {
            let c = node.firstChild;
            while (c) {
              if (c.name === 'EmphasisMark') hide(c.from, c.to);
              c = c.nextSibling;
            }
          }
          return;
        }

        if (name === 'Strikethrough') {
          markOuter(from + 2, to - 2, 'cm-strike');
          if (!cursorTouches(from, to)) {
            let c = node.firstChild;
            while (c) {
              if (c.name === 'StrikethroughMark') hide(c.from, c.to);
              c = c.nextSibling;
            }
          }
          return;
        }

        if (name === 'InlineCode') {
          mark(from, to, 'cm-inline-code');
          if (!cursorTouches(from, to)) {
            let c = node.firstChild;
            while (c) {
              if (c.name === 'CodeMark') hide(c.from, c.to);
              c = c.nextSibling;
            }
          }
          return;
        }

        if (name === 'URL') {
          // GFM 裸链接（https://a、www.a）在树里就是行内 URL 节点；
          // Link / Autolink / Image 内部的 URL 由各自的分支处理，这里不能重复包。
          const parent = node.parent;
          if (parent && ['Link', 'Autolink', 'Image'].includes(parent.name)) return;
          if (cursorTouches(from, to)) return;
          const href = doc.sliceString(from, to);
          mark(from, to, 'cm-link', { title: href, 'data-href': href });
          return;
        }

        if (name === 'Autolink') {
          if (cursorTouches(from, to)) return;
          const kids = [];
          let c = node.firstChild;
          while (c) {
            kids.push(c);
            c = c.nextSibling;
          }
          // 尖括号形式 <https://a> 有 URL 子节点；GFM 裸 URL 没有，整段就是地址。
          const urlNode = kids.find((k) => k.name === 'URL');
          const href = urlNode ? doc.sliceString(urlNode.from, urlNode.to) : doc.sliceString(from, to);
          mark(from, to, 'cm-link', { title: href, 'data-href': href });
          // 裸 URL 原样显示；尖括号形式只把 < > 藏掉，地址本身保留可见。
          if (urlNode) {
            for (const k of kids) {
              if (k.name !== 'URL') hide(k.from, k.to);
            }
          }
          return;
        }

        if (name === 'Link') {
          const rawLink = doc.sliceString(from, to);
          if (/^\[[^\]]+\]\[[^\]]*\]$/.test(rawLink)) return;
          if (cursorTouches(from, to)) return;
          const kids = [];
          let c = node.firstChild;
          while (c) {
            kids.push(c);
            c = c.nextSibling;
          }
          const urlNode = kids.find((k) => k.name === 'URL');
          const label = urlNode
            ? doc.sliceString(from + 1, Math.max(from + 1, urlNode.from - 2))
            : doc.sliceString(from, to);
          const href = urlNode ? doc.sliceString(urlNode.from, urlNode.to) : '';
          // data-href：Ctrl/Cmd + 点击时从这里取地址（阅读模式可直接左键点击）。
          // 普通点击在编辑模式下仍然是「把光标放进文字里改」——链接在编辑器里首先是文本。
          const linkTip = href
            ? `${href}（Ctrl+点击${href.startsWith('#') ? '跳转' : '打开'}）`
            : label;
          mark(from, to, 'cm-link', { title: linkTip, 'data-href': href });
          for (const k of kids) {
            if (k.name === 'LinkMark' || k.name === 'URL') hide(k.from, k.to);
          }
          return;
        }

        if (name === 'Image') {
          const raw = doc.sliceString(from, to);
          // URL 里可能含空格（data URI）或成对尖括号，不能用 [^)\s]+ 草率匹配
          const m = /^!\[([^\]]*)\]\(([\s\S]*)\)$/.exec(raw);
          if (!m) return;
          treeImages.push([from, to]);
          renderImage(from, to, m[1], m[2]);
          return;
        }

        if (name === 'Blockquote') {
          // 只标最外层引用；嵌套引用属于同一引用块内部，不再重复挂 cm-quote-first/last，
          // 否则首尾的 var(--bg) 边框会把外层引用竖线和底色从中截断。
          for (let p = node.parent; p; p = p.parent) {
            if (p.name === 'Blockquote') return;
          }
          const a = doc.lineAt(from).number;
          const b = doc.lineAt(Math.max(from, to - 1)).number;
          // 没有 > 的懒续行虽然还在引用节点里，视觉上不当成引用，否则下一行会跟着带背景。
          let first = 0;
          let last = 0;
          for (let k = a; k <= b; k++) {
            if (!quoteDepth(doc.line(k).text)) continue;
            if (bareMarkLine(doc.line(k))) continue; // 裸 > 还没跟空格，不套引用样式
            addLine(k, 'cm-quote');
            if (!first) first = k;
            last = k;
          }
          if (first) {
            addLine(first, 'cm-quote-first');
            addLine(last, 'cm-quote-last');
          }
          return;
        }

        if (name === 'QuoteMark') {
          const line = doc.lineAt(from);
          // > 标记始终收起，光标进入引用行也不再显示源码。
          // 刚敲出来、还没跟空格的裸 > 仍按源码显示，等空格提交；
          // 退出引用由 exitQuoteOnBackspace 处理，不依赖标记可见。
          if (bareMarkLine(line)) return;
          quoteMarkLines.add(line.number);
          hide(from, Math.min(eatSpace(doc, to, line.to), line.to));
          return;
        }

        if (name === 'BulletList' || name === 'OrderedList') {
          // 只标最外层列表；嵌套列表仍紧跟所属列表项，不在列表内部制造额外断层。
          if (node.parent && node.parent.name !== 'ListItem' && !bareMarkLine(doc.lineAt(from))) {
            addLine(doc.lineAt(from).number, 'cm-list-first');
            addLine(doc.lineAt(to).number, 'cm-list-last');
          }
          return;
        }

        if (name === 'ListItem') {
          if (!bareMarkLine(doc.lineAt(from))) addLine(doc.lineAt(from).number, 'cm-li');
          return;
        }

        if (name === 'ListMark') {
          const t = doc.sliceString(from, to);
          const line = doc.lineAt(from);
          // 只敲了 - / * / 1. 还没空格：保留原字符，不换成圆点、不加悬挂缩进
          if (bareMarkLine(line)) return;

          // 悬挂缩进只用 padding。负的 text-indent 会让 posAtCoords 把点击横坐标算偏，
          // 点在「2」右边时光标仍落在数字前面。序号本身用负 margin 拉回左侧留白。
          const listInfo = listLineInfo(line.text);
          const contentStart = listInfo ? listInfo.contentStart : 0;
          const w = listInfo ? listInfo.width : 0;
          const depth = listInfo ? listInfo.depth : 0;
          // 引用行的 > 始终隐藏，列表也按普通渲染处理（隐藏缩进、序号用渲染样式），
          // 光标进入时排版不再变化。
          const indentEm = (w * 0.75 + 1.5).toFixed(2);
          deco.push(
            Decoration.line({
              attributes: {
                // 普通列表直接算左内边距；引用列表由 CSS 用同一个变量叠加引用自身的缩进。
                style: `--list-indent:${indentEm}em;padding-left:calc(var(--gutter-x, 40px) + ${indentEm}em)`,
              },
            }).range(line.from)
          );
          // 引用里的缩进从 > 前缀之后开始隐藏，绝不能连同 QuoteMark 一起替换。
          if (w > 0) hide(line.from + contentStart, from);

          const markerEnd = eatSpace(doc, to, line.to);
          // 任务清单行：连标记一起隐藏，只留勾选框；光标仍在 `[ |]` 内时保持原样不闪烁隐藏
          const taskMatch = /^([ \t]*(?:(?:>[ \t]?)+)?[ \t]*(?:[-*+]|\d+[.)])[ \t]+)\[[ xX]\](?=[ \t]|$)/.exec(line.text);
          if (taskMatch) {
            const taskOpen = line.from + taskMatch[1].length;
            if (!isCursorStrictlyInside(state.selection.ranges, taskOpen, taskOpen + 3)) {
              hide(from, markerEnd);
              return;
            }
          }
          // 只替换标记本身，后面的空格留在正文流里，点击才能落到数字后面。
          if (t === '-' || t === '*' || t === '+') {
            // 层级以 Markdown 语法树的实际嵌套为准，不再假定“每 2 空格一级”。
            // 因而常见的 4 空格、Tab 与 2 空格列表都能显示正确的圆点档位。
            let depth = 0;
            for (let parent = node.parent; parent; parent = parent.parent) {
              if (parent.name === 'BulletList') depth++;
            }
            const lvl = Math.max(0, depth - 1);
            const glyph = ['•', '◦', '▪'][lvl % 3];
            deco.push(Decoration.replace({ widget: new TextWidget(glyph, 'cm-bullet') }).range(from, to));
            return;
          }
          if (/^\d/.test(t)) {
            const astIdx = getOrderedListIndex(node.parent);
            const shown = (astIdx > 0 ? astIdx : orderedNumber(doc, line.number, w, depth)) + t.slice(-1);
            deco.push(Decoration.replace({ widget: new TextWidget(shown, 'cm-ordered-num') }).range(from, to));
            return;
          }
          mark(from, to, 'cm-list-mark');
          return;
        }

        if (name === 'FencedCode') {
          // 围栏、语言标签与代码行样式已在上面按统一区间处理。
          // 这里仍让语法树正常遍历，代码语言的 token 着色不受影响。
          return;
        }

        if (name === 'HorizontalRule') {
          // 由块级状态字段处理
          return;
        }
      },
    });

    // 逐行扫描：任务清单、引用层级、高亮、行内公式、图片兜底
    let pos = range.from;
    while (pos <= range.to) {
      const line = doc.lineAt(pos);
      const text = line.text;
      if (frontClosed && line.number >= frontMatter.startLine && line.number <= frontMatter.endLine) {
        pos = line.to + 1;
        continue;
      }
      const inFence = lineClasses.get(line.number)?.has('cm-code-line');
      const tableLine = tableLines.has(line.number);
      // 只有光标停在这一行时才加深。选区盖住整行时再铺一层深底，
      // 会把行号一起涂暗，并和正文的选区蓝叠成另一种颜色。
      if (inFence && caretOnLine(state, line.number)) addLine(line.number, 'cm-code-active');

      if (focusMode && (line.to < focusFrom || line.from > focusTo)) addLine(line.number, 'cm-dim');

      // 光标正在这一行时不压缩：否则新行字号只有 10px，光标比有字的行矮一截。
      if (!text.trim() && !inFence) {
        if (active.has(line.number)) addLine(line.number, 'cm-caret-line');
        else addLine(line.number, 'cm-blank');
      }

      if (!inFence && !tableLine && !footnoteDef(text)) {
        const fnRe = /\[\^([^\]]+)\](?!:)/g;
        let fnMatch;
        while ((fnMatch = fnRe.exec(text))) {
          const fnFrom = line.from + fnMatch.index;
          const fnTo = fnFrom + fnMatch[0].length;
          if (cursorTouches(fnFrom, fnTo) || inCode(fnFrom)) continue;
          deco.push(Decoration.replace({ widget: new FootnoteRefWidget(fnMatch[1]) }).range(fnFrom, fnTo));
        }
      }

      if (!inFence && !tableLine) {
        const depth = quoteDepth(text);
        const isQuoteLine = depth > 0 && !bareMarkLine(line);
        if (isQuoteLine) {
          addLine(line.number, 'cm-quote');
          addLine(line.number, 'cm-qd-' + Math.min(depth, 4));
          const prevLine = line.number > 1 ? doc.line(line.number - 1) : null;
          const nextLine = line.number < doc.lines ? doc.line(line.number + 1) : null;
          const prevIsQuote =
            !!prevLine &&
            !tableLines.has(prevLine.number) &&
            !lineClasses.get(prevLine.number)?.has('cm-code-line') &&
            quoteDepth(prevLine.text) > 0 &&
            !bareMarkLine(prevLine);
          const nextIsQuote =
            !!nextLine &&
            !tableLines.has(nextLine.number) &&
            !lineClasses.get(nextLine.number)?.has('cm-code-line') &&
            quoteDepth(nextLine.text) > 0 &&
            !bareMarkLine(nextLine);
          if (!prevIsQuote) addLine(line.number, 'cm-quote-first');
          if (!nextIsQuote) addLine(line.number, 'cm-quote-last');
          // 长文档末尾刚输入引用/Callout 时，Lezer 语法树可能尚未覆盖该行；
          // 兜底隐藏行首的 `>` 与紧随的单个空白，保证 `>` 不会残留。
          if (!quoteMarkLines.has(line.number)) {
            const qm = /^[ \t]{0,3}((?:>[ \t]?)+)/.exec(text);
            if (qm) hide(line.from, line.from + qm[0].length);
          }
        }
        const callout = isQuoteLine ? calloutInfo(doc, line.number) : null;
        if (callout) {
          addLine(line.number, 'cm-callout');
          addLine(line.number, 'cm-callout-' + callout.type);
          if (callout.head) {
            addLine(line.number, 'cm-callout-head');
            if (!active.has(line.number)) {
              const m = /^([ \t]{0,3}(?:>[ \t]*)+)\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/i.exec(text);
              if (m) {
                const a = line.from + m[1].length;
                const b = line.from + m[0].length;
                deco.push(Decoration.replace({ widget: new TextWidget(m[2].toUpperCase(), 'cm-callout-label') }).range(a, b));
              }
            }
          }
        }
      }

      const task = /^([ \t]*(?:(?:>[ \t]?)+)?[ \t]*(?:[-*+]|\d+[.)])[ \t]+)\[([ xX])\](?=[ \t]|$)/.exec(text);
      if (task && !inFence) {
        const open = line.from + task[1].length;
        const close = open + 3;
        // 光标正落在 `[` 与 `]` 之间（例如盲打 `- [ |]` 时）保留原文，
        // 避免 TaskWidget 提前吞掉内部光标导致后续文字全写进方括号内破坏格式。
        if (!isCursorStrictlyInside(state.selection.ranges, open, close)) {
          deco.push(Decoration.replace({ widget: new TaskWidget(task[2] !== ' ', open + 1) }).range(open, close));
          if (task[2] !== ' ') addLine(line.number, 'cm-task-done');
        }
      }

      // 常见无属性行内 HTML + 白名单样式 <center>/<span style>：只加表现层装饰，绝不执行任意 HTML。
      if (!inFence && !tableLine && text.includes('<')) {
        for (const html of scanInlineHtml(text)) {
          const hFrom = line.from + html.from;
          const hTo = line.from + html.to;
          if (inCode(hFrom) || syntaxTree(state).resolveInner(hFrom, 1).name === 'Image') continue;
          mark(line.from + html.contentFrom, line.from + html.contentTo, html.className);
          if (!cursorTouches(hFrom, hTo)) {
            hide(line.from + html.openFrom, line.from + html.openTo);
            hide(line.from + html.closeFrom, line.from + html.closeTo);
          }
        }
        for (const sh of scanStyledInlineHtml(text)) {
          const hFrom = line.from + sh.from;
          const hTo = line.from + sh.to;
          if (inCode(hFrom) || syntaxTree(state).resolveInner(hFrom, 1).name === 'Image') continue;
          if (sh.tag === 'center') {
            addLine(line.number, 'cm-html-center');
          } else if (sh.tag === 'span' && sh.style) {
            const cFrom = line.from + sh.contentFrom;
            const cTo = line.from + sh.contentTo;
            if (cTo > cFrom) {
              deco.push(Decoration.mark({ attributes: { style: sh.style } }).range(cFrom, cTo));
            }
          }
          if (!cursorTouches(hFrom, hTo)) {
            hide(line.from + sh.openFrom, line.from + sh.openTo);
            hide(line.from + sh.closeFrom, line.from + sh.closeTo);
          }
        }
      }

      // ==高亮==：光标没贴上时收起等号。嵌进粗体/代码里会和已有替换区间重叠，直接跳过。
      if (!inFence && !tableLine && text.includes('==')) {
        const hiRe = /==([^=\n]+?)==/g;
        let hm;
        const skipHost = new Set([
          'StrongEmphasis',
          'Emphasis',
          'Strikethrough',
          'Link',
          'Image',
          'URL',
          'Autolink',
          ...CODE_NODES,
        ]);
        while ((hm = hiRe.exec(text))) {
          const hFrom = line.from + hm.index;
          const hTo = hFrom + hm[0].length;
          if (hTo - hFrom < 5) continue;
          if (inCode(hFrom) || skipHost.has(syntaxTree(state).resolveInner(hFrom + 2, 1).name)) continue;
          mark(hFrom + 2, hTo - 2, 'cm-mark');
          if (!cursorTouches(hFrom, hTo)) {
            hide(hFrom, hFrom + 2);
            hide(hTo - 2, hTo);
          }
        }
      }

      if (!inFence && !tableLine && text.includes('][')) {
        const refs = getReferenceDefs(doc);
        const refRe = /(!?)\[([^\]\n]+)\]\[([^\]\n]*)\]/g;
        let rm;
        while ((rm = refRe.exec(text))) {
          const def = refs.get((rm[3] || rm[2]).toLowerCase());
          if (!def) continue;
          const rFrom = line.from + rm.index;
          const rTo = rFrom + rm[0].length;
          if (inCode(rFrom) || cursorTouches(rFrom, rTo)) continue;
          if (rm[1]) {
            renderImage(rFrom, rTo, rm[2], def.href + (def.title ? ` "${def.title}"` : ''));
          } else {
            const labelTo = rFrom + 1 + rm[2].length;
            mark(rFrom + 1, labelTo, 'cm-link', { title: def.title || def.href, 'data-href': def.href });
            hide(rFrom, rFrom + 1);
            hide(labelTo, rTo);
          }
        }
      }

      if (!inFence && !tableLine && (text.includes('^') || text.includes('~'))) {
        const scriptRules = [
          { re: /\^([^\^\n]+?)\^/g, cls: 'cm-sup' },
          { re: /(?<!~)~([^~\n]+?)~(?!~)/g, cls: 'cm-sub' },
        ];
        for (const rule of scriptRules) {
          let sm;
          while ((sm = rule.re.exec(text))) {
            const sFrom = line.from + sm.index;
            const sTo = sFrom + sm[0].length;
            if (inCode(sFrom) || CODE_NODES.has(syntaxTree(state).resolveInner(sFrom + 1, 1).name)) continue;
            mark(sFrom + 1, sTo - 1, rule.cls);
            if (!cursorTouches(sFrom, sTo)) {
              hide(sFrom, sFrom + 1);
              hide(sTo - 1, sTo);
            }
          }
        }
      }

      const mathRe = /(?<![\\$])\$(?!\$)([^$\n]+?)(?<![\\$])\$(?!\$)/g;
      let mm;
      // 表格行整块已被 widget 顶掉，围栏代码块内部也不是数学公式；
      // 单元格里的公式由 TableWidget 自己用 renderInline 渲染
      while (!tableLine && !inFence && (mm = mathRe.exec(text))) {
        const mFrom = line.from + mm.index;
        const mTo = mFrom + mm[0].length;
        if (inCode(mFrom) || inCode(mTo)) continue;
        if (treeImages.some(([a, b]) => mFrom < b && mTo > a)) continue;
        if (cursorTouches(mFrom, mTo)) continue;
        const d = Decoration.replace({ widget: new MathWidget(mm[1], false, mFrom) });
        deco.push(d.range(mFrom, mTo));
        atomic.push(d.range(mFrom, mTo));
      }

      /* 兜底扫图片：CommonMark 允许的裸地址里不能有空格，`![x](my pic.png)`
         在语法树里根本不是 Image 节点，会被原样显示成源码。
         Typora 认这种写法，这里也认——反正整行/整段匹配到就渲染。
         表格行跳过：整张表已经被块级 widget 顶掉了，再往里塞行内装饰会撞区间。 */
      if (text.includes('![') && !tableLine && !inFence) {
        const imgRe = /!\[([^\]\n]*)\]\(([^()\n]+)\)/g;
        let im;
        while ((im = imgRe.exec(text))) {
          const iFrom = line.from + im.index;
          const iTo = iFrom + im[0].length;
          if (treeImages.some(([a, b]) => iFrom < b && iTo > a)) continue;
          if (inCode(iFrom)) continue;
          renderImage(iFrom, iTo, im[1], im[2]);
        }
      }

      if (line.to >= range.to) break;
      pos = line.to + 1;
    }
  }

  const showHeadingNumbers =
    typeof document !== 'undefined' && document.documentElement?.dataset?.headingNum === '1';
  const headingNumMap = showHeadingNumbers ? computeHeadingNumbers(buildOutline(state)) : null;

  for (const [no, set] of lineClasses) {
    const hnum = headingNumMap && set.has('cm-heading') ? headingNumMap.get(no) : null;
    const spec = hnum
      ? { class: [...set].join(' '), attributes: { 'data-hnum': hnum } }
      : { class: [...set].join(' ') };
    deco.push(Decoration.line(spec).range(doc.line(no).from));
  }

  return { deco: Decoration.set(deco, true), outerDeco: Decoration.set(outerDeco, true), atomic: Decoration.set(atomic, true) };
}

/**
 * 稳定 CM6 的默认行高基准采样：
 * `@codemirror/view` 的 `docView.measureTextSize()` 会优先抓取视口内第一条「纯 ASCII 且 ≤20 字符、无子 span」的
 * `.cm-line` 当作全篇默认行高。但在 WYSIWYG Markdown 中，这类行往往落在 `.cm-code-line`（22px）、
 * `.cm-code-body-first/.cm-code-body-last`（34~38px）或标题行上，滚过不同区域时 `heightOracle.lineHeight`
 * 会剧烈跳变并反复清空重建整篇 `heightMap`，引发 `Measure loop restarted more than 5 times`、页面狂跳和内容截断。
 * 改为始终测量一条无额外样式的标准 `.cm-line`（复用 CM6 自身兜底逻辑，同时完整保留字号/主题自适应）。
 */
export function installStableTextMeasure(view) {
  const docView = view?.docView;
  if (!docView || typeof docView.measureTextSize !== 'function' || docView._plumeStableMeasure) return;
  const orig = docView.measureTextSize.bind(docView);
  docView._plumeStableMeasure = true;
  docView.measureTextSize = function measureStableTextSize() {
    const parent = this.tile?.dom || view.contentDOM;
    if (!parent || typeof document === 'undefined') return orig();
    const dummy = document.createElement('div');
    dummy.className = 'cm-line';
    dummy.style.width = '99999px';
    dummy.style.position = 'absolute';
    dummy.style.visibility = 'hidden';
    dummy.style.pointerEvents = 'none';
    dummy.textContent = 'abc def ghi jkl mno pqr stu';
    let lineHeight = 0;
    let charWidth = 7;
    let textHeight = 0;
    const run = () => {
      parent.appendChild(dummy);
      try {
        lineHeight = dummy.getBoundingClientRect().height;
        let rect = null;
        if (dummy.firstChild && typeof document.createRange === 'function') {
          const range = document.createRange();
          range.selectNodeContents(dummy.firstChild);
          const rects = range.getClientRects();
          rect = rects && rects.length ? rects[0] : range.getBoundingClientRect();
        }
        charWidth = rect && rect.width ? rect.width / 27 : 7;
        textHeight = rect && rect.height ? rect.height : lineHeight;
      } finally {
        dummy.remove();
      }
    };
    if (this.view?.observer?.ignore) this.view.observer.ignore(run);
    else run();
    return lineHeight > 0 ? { lineHeight, charWidth, textHeight } : orig();
  };
}

/** 仅刷新 livePreview 的专注模式淡出区间，绝不触发 blockDecorations 重建任何块级控件。 */
const refreshFocusOnly = StateEffect.define();

export const livePreview = ViewPlugin.fromClass(
  class {
    constructor(view) {
      installStableTextMeasure(view);
      this._vpScheduled = false;
      this._focusRaf = 0;
      this._lastFocusKey = '';
      this._screenWindow = null;
      this._view = view;
      this._focusMode = typeof document !== 'undefined' && !!document.body?.classList?.contains('focus-mode');
      this._focusObserver =
        typeof MutationObserver !== 'undefined' && typeof document !== 'undefined' && document.body
          ? new MutationObserver(() => {
              this._focusMode = !!document.body?.classList?.contains('focus-mode');
            })
          : null;
      this._focusObserver?.observe(document.body, {
        attributes: true,
        attributeFilter: ['class'],
      });
      const r = buildInline(view, this._screenWindow);
      this.decorations = r.deco;
      this.outerDeco = r.outerDeco;
      this.atomics = r.atomic;
      this._syncLargeDocViewport(view);
      this._scheduleFocusSync = () => {
        if (this._focusRaf || !this._focusMode) return;
        this._focusRaf = requestAnimationFrame(() => {
          this._focusRaf = 0;
          if (!view.dom.isConnected || !this._focusMode) return;
          const sc = view.scrollDOM;
          if (!sc || sc.clientHeight <= 0) return;
          let win = null;
          try {
            const st = sc.scrollTop;
            const ch = sc.clientHeight;
            win = {
              from: view.lineBlockAtHeight(Math.max(0, st)).from,
              to: view.lineBlockAtHeight(Math.max(0, st + ch)).to,
              mid: view.lineBlockAtHeight(Math.max(0, st + ch * 0.45)).from,
            };
          } catch {
            return;
          }
          this._screenWindow = win;
          const fr = computeFocusRange(view, view.state, null, win);
          const key = `${fr.from}:${fr.to}`;
          if (key !== this._lastFocusKey) {
            this._lastFocusKey = key;
            view.dispatch({ effects: refreshFocusOnly.of(null) });
          }
        });
      };
      this._onFocusScroll = () => {
        if (!this._focusMode) return;
        this._scheduleFocusSync();
      };
      view.scrollDOM?.addEventListener('scroll', this._onFocusScroll, { passive: true });
      this._scheduleFocusSync();
    }
    destroy() {
      if (this._focusRaf) cancelAnimationFrame(this._focusRaf);
      this._view?.scrollDOM?.removeEventListener('scroll', this._onFocusScroll);
      this._focusObserver?.disconnect();
    }
    _syncLargeDocViewport(view) {
      const doc = view.state.doc;
      if (!isLargeDoc(doc) || this._vpScheduled) return;
      const vp = view.viewport;
      const visFrom = doc.lineAt(Math.max(0, Math.min(doc.length, vp.from))).number;
      const visTo = doc.lineAt(Math.max(0, Math.min(doc.length, vp.to))).number;
      const curWin = view.state.field(blockViewportField, false);
      if (!shouldRefreshBlockWindow(curWin, visFrom, visTo, doc.lines, 60)) return;
      const nextWin = computeBlockWindow(doc.lines, visFrom, visTo, BLOCK_WINDOW_MARGIN);
      this._vpScheduled = true;
      requestAnimationFrame(() => {
        this._vpScheduled = false;
        if (!view.dom.isConnected) return;
        view.dispatch({ effects: setBlockViewport.of(nextWin) });
      });
    }
    update(u) {
      if (u.view?.docView && !u.view.docView._plumeStableMeasure) {
        installStableTextMeasure(u.view);
      }
      const forced = u.transactions.some((tr) =>
        tr.effects.some((e) => e.is(refreshDecorations) || e.is(setSourceMode))
      );
      const focusOnly = u.transactions.some((tr) =>
        tr.effects.some((e) => e.is(refreshFocusOnly))
      );
      // 整篇替换（如外部编辑器 Cursor 修改后自动重载）会触发 Lezer 异步分片解析；
      // 解析完成后 CM 会发一个仅更新 syntaxTree 的空变更事务，这里必须重算装饰，否则样式会停留在半解析状态。
      const treeChanged = syntaxTree(u.startState) !== syntaxTree(u.state);
      if (u.docChanged || u.selectionSet || u.viewportChanged || u.focusChanged || u.heightChanged || treeChanged || forced || focusOnly) {
        this._focusMode = typeof document !== 'undefined' && !!document.body?.classList?.contains('focus-mode');
        const inFocus = this._focusMode;
        if (inFocus) {
          if (u.docChanged) this._screenWindow = null;
          const fr = computeFocusRange(u.view, u.state, null, this._screenWindow);
          this._lastFocusKey = `${fr.from}:${fr.to}`;
        } else {
          this._lastFocusKey = '';
          this._screenWindow = null;
        }
        const r = buildInline(u.view, this._screenWindow);
        this.decorations = r.deco;
        this.outerDeco = r.outerDeco;
        this.atomics = r.atomic;
        // 仅在切换专注模式或文档结构改变时通过普通 rAF 采样一次可视区，绝不在 update() 内调用 view.requestMeasure()
        if (inFocus && !focusOnly && (forced || u.docChanged)) {
          this._scheduleFocusSync();
        }
      }
      if (u.viewportChanged || u.docChanged) {
        this._syncLargeDocViewport(u.view);
      }
    }
  },
  {
    provide: (plugin) => [
      // 低于 searchHighlighter（Prec.low 且顺序在前）但高于 outerDeco，保证搜索/选区匹配高亮留在 .cm-inline-code 内层，不会把胶囊拆碎。
      Prec.low(
        EditorView.decorations.of((view) => {
          const p = view.plugin(plugin);
          return p ? p.decorations : Decoration.none;
        })
      ),
      Prec.lowest(
        EditorView.decorations.of((view) => {
          const p = view.plugin(plugin);
          return p ? p.outerDeco : Decoration.none;
        })
      ),
      EditorView.atomicRanges.of((view) => {
        const p = view.plugin(plugin);
        return p ? p.atomics : Decoration.none;
      }),
    ],
  }
);
