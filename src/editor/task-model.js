/**
 * 任务列表（Markdown GFM Task List）纯算法模块：
 * - 单遍扫描解析文档中的标题分组、任务行、父子缩进层级、缩进备注与 `#标签`
 * - 按状态 / 隐藏已完成 / 关键词 / `#标签` 执行父子感知过滤
 * - 生成精准的 CodeMirror 变更描述（勾选、改文案、分组末尾新增、新建分组），零 DOM 依赖，便于单元测试
 */
import { plainInline } from './inline-text.js';
import { isValidTagToken } from './knowledge-graph.js';
import { DEFAULT_INDENT_WIDTH, indentColumns, parseListLine } from './typing-ergonomics.js';

const EMPTY_TASK_EOL_RE = /^([ \t]{0,3}(?:>[ \t]?)+)?([ \t]*)([-*+]|\d+[.)])([ \t]+)\[([ xX])\][ \t]*$/;
const ATX_HEADING_RE = /^(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/;
const SETEXT_UNDERLINE_RE = /^\s{0,3}(=+|-+)\s*$/;
const FENCE_RE = /^\s{0,3}(`{3,}|~{3,})(.*)$/;
const HR_LINE_RE = /^\s{0,3}((-\s*){3,}|(\*\s*){3,}|(_\s*){3,})$/;
const NON_SETEXT_LEAD_RE = /^\s{0,3}(?:>|[-*+]\s|\d+[.)]\s|<|\[\^[^\]]+\]:)/;
const QUOTE_PREFIX_RE = /^([ \t]{0,3}(?:>[ \t]?)+)([\s\S]*)$/;
const TAG_RE = /(?:^|[\s,，、。；;：！？（【「『(])#([^\s#`[\](){}<>,.;:!?'"，。；：！？、（）【】「」『』]+)/g;

function normalizeQuoteKey(quotePrefix) {
  return String(quotePrefix || '').replace(/[ \t]+/g, '');
}

function stripInlineCodeAndUrls(line) {
  return String(line || '').replace(/(`+[^`]*`+|!?\[[^\]]*\]\([^)]*\)|https?:\/\/\S+)/g, ' ');
}

/** 从单条任务文本中提取去重后的 `#标签` 数组（规则与 knowledge-graph.js 一致）。 */
export function extractTaskLineTags(text) {
  const cleaned = stripInlineCodeAndUrls(text);
  const found = [];
  const seen = new Set();
  TAG_RE.lastIndex = 0;
  let m;
  while ((m = TAG_RE.exec(cleaned))) {
    const tok = m[1].trim();
    const low = tok.toLowerCase();
    if (isValidTagToken(tok) && !seen.has(low)) {
      seen.add(low);
      found.push(tok);
    }
  }
  return found;
}

/**
 * 解析单行是否为 GFM 任务列表项（支持引用内列表与空任务行 `- [ ]`）。
 * 不是任务行时返回 null。
 */
export function parseTaskLine(lineText) {
  const raw = String(lineText ?? '');
  const parsed = parseListLine(raw);
  if (parsed && parsed.task) {
    const bracketCol =
      parsed.quotePrefix.length + parsed.indent.length + parsed.marker.length + parsed.space.length;
    const markChar = raw[bracketCol + 1];
    return {
      quotePrefix: parsed.quotePrefix,
      quoteKey: normalizeQuoteKey(parsed.quotePrefix),
      indent: parsed.indent,
      indentCols: indentColumns(parsed.indent, DEFAULT_INDENT_WIDTH),
      marker: parsed.marker,
      space: parsed.space,
      checked: markChar === 'x' || markChar === 'X',
      bracketCol,
      contentCol: parsed.prefixLen,
      text: parsed.content,
      rawLine: raw,
    };
  }
  const emptyMatch = EMPTY_TASK_EOL_RE.exec(raw);
  if (emptyMatch) {
    const quotePrefix = emptyMatch[1] || '';
    const indent = emptyMatch[2] || '';
    const marker = emptyMatch[3];
    const space = emptyMatch[4];
    const markChar = emptyMatch[5];
    const bracketCol = quotePrefix.length + indent.length + marker.length + space.length;
    return {
      quotePrefix,
      quoteKey: normalizeQuoteKey(quotePrefix),
      indent,
      indentCols: indentColumns(indent, DEFAULT_INDENT_WIDTH),
      marker,
      space,
      checked: markChar === 'x' || markChar === 'X',
      bracketCol,
      contentCol: raw.length,
      text: '',
      rawLine: raw,
    };
  }
  return null;
}

/** 将 string 或 CM6 Text 统一读取为按行切片的数组（保留每行精确起止偏移，兼容 LF/CRLF）。 */
function readLinesWithOffsets(source) {
  if (source && typeof source === 'object' && typeof source.lines === 'number' && typeof source.line === 'function') {
    const out = [];
    for (let i = 1; i <= source.lines; i++) {
      const ln = source.line(i);
      out.push({ number: i, text: ln.text, from: ln.from, to: ln.to });
    }
    return out;
  }
  const str = String(source ?? '');
  const out = [];
  let pos = 0;
  let number = 1;
  while (pos <= str.length) {
    const nl = str.indexOf('\n', pos);
    if (nl === -1) {
      out.push({ number, text: str.slice(pos).replace(/\r$/, ''), from: pos, to: str.length });
      break;
    }
    const lineEnd = nl > pos && str[nl - 1] === '\r' ? nl - 1 : nl;
    out.push({ number, text: str.slice(pos, lineEnd), from: pos, to: lineEnd });
    pos = nl + 1;
    number++;
  }
  return out;
}

function isContinuationNoteLine(lineText, task) {
  if (!lineText || !lineText.trim()) return false;
  if (HR_LINE_RE.test(lineText)) return false;
  if (ATX_HEADING_RE.test(lineText)) return false;
  if (parseListLine(lineText)) return false;
  let rest = lineText;
  if (task.quoteKey) {
    const qm = QUOTE_PREFIX_RE.exec(lineText);
    if (!qm || normalizeQuoteKey(qm[1]) !== task.quoteKey) return false;
    rest = qm[2];
  } else if (/^\s{0,3}>/.test(lineText)) {
    return false;
  }
  const leadMatch = /^([ \t]+)/.exec(rest);
  if (!leadMatch) return false;
  const cols = indentColumns(leadMatch[1], DEFAULT_INDENT_WIDTH);
  return cols > task.indentCols;
}

function finalizeGroupHierarchy(group) {
  const stack = [];
  const byLine = new Map();
  for (const item of group.items) {
    byLine.set(item.line, item);
    while (
      stack.length &&
      (stack[stack.length - 1].quoteKey !== item.quoteKey ||
        stack[stack.length - 1].indentCols >= item.indentCols)
    ) {
      stack.pop();
    }
    if (stack.length) {
      const parent = stack[stack.length - 1];
      item.parentLine = parent.line;
      item.depth = stack.length;
      item.ancestorLines = [...parent.ancestorLines, parent.line];
    } else {
      item.parentLine = null;
      item.depth = 0;
      item.ancestorLines = [];
    }
    item.childStats = { total: 0, done: 0, open: 0 };
    stack.push(item);
  }

  for (const item of group.items) {
    for (const ancLine of item.ancestorLines) {
      const anc = byLine.get(ancLine);
      if (!anc) continue;
      anc.childStats.total++;
      if (item.checked) anc.childStats.done++;
      else anc.childStats.open++;
    }
  }

  let done = 0;
  for (const item of group.items) {
    if (item.checked) done++;
  }
  const total = group.items.length;
  group.stats = { total, done, open: total - done };
}

/**
 * 解析整篇 Markdown 文档的任务模型：
 * 返回 `{ groups, headings, stats, tags, preferredHeadingLevel }`。
 * 仅将包含至少 1 条任务的标题纳入 `groups`（保持聚焦模式清爽），同时保留 `headings` 供新建分组判断标题级别。
 */
export function parseDocumentTasks(source) {
  const lines = readLinesWithOffsets(source);
  const headings = [];
  const allGroups = [];

  let currentGroup = {
    id: 'ungrouped',
    title: '',
    level: 0,
    headingLine: 0,
    insertAfterLine: 0,
    defaultMarker: '-',
    items: [],
    stats: { total: 0, done: 0, open: 0 },
  };
  allGroups.push(currentGroup);

  let idx = 0;
  // 跳过文首 YAML Front Matter（兼容 UTF-8 BOM）
  if (lines.length >= 3 && /^---\s*$/.test(lines[0].text.replace(/^\uFEFF/, ''))) {
    for (let j = 1; j < lines.length; j++) {
      if (/^(?:---|\.\.\.)\s*$/.test(lines[j].text)) {
        idx = j + 1;
        break;
      }
    }
  }

  let fence = null;
  let lastTask = null;
  const tagMap = new Map();

  while (idx < lines.length) {
    const ln = lines[idx];
    const text = ln.text;

    const fm = FENCE_RE.exec(text);
    if (fm) {
      const ch = fm[1][0];
      const len = fm[1].length;
      if (!fence) {
        fence = { ch, len };
        lastTask = null;
        idx++;
        continue;
      }
      if (ch === fence.ch && len >= fence.len && !fm[2].trim()) {
        fence = null;
        lastTask = null;
        idx++;
        continue;
      }
    }
    if (fence) {
      idx++;
      continue;
    }

    const atx = ATX_HEADING_RE.exec(text);
    if (atx) {
      const level = atx[1].length;
      const title = plainInline(atx[2]) || '';
      headings.push({ level, title, line: ln.number });
      currentGroup = {
        id: `heading-${ln.number}`,
        title,
        level,
        headingLine: ln.number,
        insertAfterLine: ln.number,
        defaultMarker: '-',
        items: [],
        stats: { total: 0, done: 0, open: 0 },
      };
      allGroups.push(currentGroup);
      lastTask = null;
      idx++;
      continue;
    }

    if (
      idx + 1 < lines.length &&
      text.trim() &&
      !HR_LINE_RE.test(text) &&
      !NON_SETEXT_LEAD_RE.test(text) &&
      SETEXT_UNDERLINE_RE.test(lines[idx + 1].text)
    ) {
      const level = /=/.test(lines[idx + 1].text) ? 1 : 2;
      const title = plainInline(text) || '';
      headings.push({ level, title, line: ln.number });
      currentGroup = {
        id: `heading-${ln.number}`,
        title,
        level,
        headingLine: ln.number,
        insertAfterLine: ln.number + 1,
        defaultMarker: '-',
        items: [],
        stats: { total: 0, done: 0, open: 0 },
      };
      allGroups.push(currentGroup);
      lastTask = null;
      idx += 2;
      continue;
    }

    const task = parseTaskLine(text);
    if (task) {
      const tags = extractTaskLineTags(task.text);
      for (const tok of tags) {
        const key = tok.toLowerCase();
        const prev = tagMap.get(key);
        if (prev) prev.count++;
        else tagMap.set(key, { tag: tok, count: 1 });
      }
      if (!currentGroup.items.length) {
        currentGroup.defaultMarker = /^\d+[.)]$/.test(task.marker) ? '-' : task.marker;
      }
      const item = {
        id: `line-${ln.number}`,
        line: ln.number,
        from: ln.from,
        to: ln.to,
        indent: task.indent,
        indentCols: task.indentCols,
        quotePrefix: task.quotePrefix,
        quoteKey: task.quoteKey,
        marker: task.marker,
        bracketCol: task.bracketCol,
        contentCol: task.contentCol,
        checked: task.checked,
        text: task.text,
        plainText: plainInline(task.text),
        rawLine: task.rawLine,
        tags,
        notes: [],
        parentLine: null,
        depth: 0,
        ancestorLines: [],
        childStats: { total: 0, done: 0, open: 0 },
      };
      currentGroup.items.push(item);
      currentGroup.insertAfterLine = ln.number;
      lastTask = item;
      idx++;
      continue;
    }

    if (lastTask && isContinuationNoteLine(text, lastTask)) {
      let noteText = text;
      if (lastTask.quoteKey) {
        const qm = QUOTE_PREFIX_RE.exec(text);
        if (qm) noteText = qm[2];
      }
      lastTask.notes.push({ line: ln.number, text: noteText.trim() });
      currentGroup.insertAfterLine = ln.number;
      idx++;
      continue;
    }

    lastTask = null;
    idx++;
  }

  const groups = allGroups.filter((g) => g.items.length > 0);
  let total = 0;
  let done = 0;
  const levelFreq = new Map();

  for (const g of groups) {
    finalizeGroupHierarchy(g);
    total += g.stats.total;
    done += g.stats.done;
    if (g.level >= 1 && g.level <= 6) {
      levelFreq.set(g.level, (levelFreq.get(g.level) || 0) + 1);
    }
  }

  if (!levelFreq.size) {
    for (const h of headings) {
      if (h.level >= 1 && h.level <= 6) {
        levelFreq.set(h.level, (levelFreq.get(h.level) || 0) + 1);
      }
    }
  }

  let preferredHeadingLevel = 2;
  let bestCount = 0;
  for (const [lv, cnt] of levelFreq.entries()) {
    if (cnt > bestCount || (cnt === bestCount && lv < preferredHeadingLevel)) {
      bestCount = cnt;
      preferredHeadingLevel = lv;
    }
  }

  const tags = [...tagMap.values()].sort(
    (a, b) => b.count - a.count || a.tag.toLowerCase().localeCompare(b.tag.toLowerCase()),
  );

  return {
    groups,
    headings,
    stats: { total, done, open: total - done },
    tags,
    preferredHeadingLevel,
  };
}

/**
 * 按筛选条件过滤分组任务，遵循父子任务独立勾选 + 隐藏已完成语义：
 * - 隐藏已完成（`hideDone` 或 `status === 'open'`）时：
 *   - 父任务已完成 → 父任务及其所有子任务整组隐藏；
 *   - 父任务未完成、子任务已完成 → 仅隐藏已完成子项，保留父任务和未完成子项。
 * - 当关键词/标签命中子任务时，自动保留其可见祖先路径（标记 `isContext: true`）。
 */
export function filterTaskGroups(groups, options = {}) {
  if (!Array.isArray(groups)) return [];
  const status = options.status || 'all'; // 'all' | 'open' | 'done'
  const hideDone = !!options.hideDone;
  const q = String(options.query || '').trim().toLowerCase();
  const tag = String(options.tag || '').trim().replace(/^#/, '').toLowerCase();
  const keepLines =
    options.keepLines instanceof Set
      ? options.keepLines
      : Array.isArray(options.keepLines) && options.keepLines.length
        ? new Set(options.keepLines)
        : null;
  const hideCompletedTree = hideDone || status === 'open';

  const result = [];

  for (const group of groups) {
    const byLine = new Map();
    for (const it of group.items) byLine.set(it.line, it);

    // 第一步：按状态 / 隐藏已完成判定基础可见集合（keepLines 中的刚勾选任务在淡出期内临时保留）
    const statusEligible = new Set();
    let hiddenDoneCount = 0;

    for (const item of group.items) {
      const kept = !!(keepLines && keepLines.has(item.line));
      const ancestorKept = !!(keepLines && item.ancestorLines.some((l) => keepLines.has(l)));
      const ancestorDone = item.ancestorLines.some((l) => byLine.get(l)?.checked && !(keepLines && keepLines.has(l)));
      if (status === 'done') {
        if (hideDone) {
          if (item.checked) hiddenDoneCount++;
          continue;
        }
        if (item.checked) statusEligible.add(item.line);
        continue;
      }
      if (hideCompletedTree) {
        if (kept) {
          statusEligible.add(item.line);
          continue;
        }
        if (item.checked || ancestorDone) {
          if (ancestorKept && !item.checked) {
            statusEligible.add(item.line);
          } else {
            hiddenDoneCount++;
          }
          continue;
        }
        statusEligible.add(item.line);
      } else {
        statusEligible.add(item.line);
      }
    }

    // 第二步：应用关键词与 #标签过滤，并为命中子项补回可见祖先上下文
    const matchedLines = new Set();
    const contextLines = new Set();
    const groupTitleMatch = q ? String(group.title || '').toLowerCase().includes(q) : false;

    for (const item of group.items) {
      if (!statusEligible.has(item.line)) continue;
      if (tag) {
        const hasTag = Array.isArray(item.tags) && item.tags.some((t) => t.toLowerCase() === tag);
        if (!hasTag) continue;
      }
      if (q && !groupTitleMatch) {
        const inText =
          item.text.toLowerCase().includes(q) ||
          (item.plainText && item.plainText.toLowerCase().includes(q));
        const inNotes =
          Array.isArray(item.notes) && item.notes.some((n) => n.text.toLowerCase().includes(q));
        if (!inText && !inNotes) continue;
      }
      matchedLines.add(item.line);
      for (const ancLine of item.ancestorLines) {
        if (statusEligible.has(ancLine) && !matchedLines.has(ancLine)) {
          contextLines.add(ancLine);
        }
      }
    }

    const visibleItems = group.items
      .filter((item) => matchedLines.has(item.line) || contextLines.has(item.line))
      .map((item) => ({
        ...item,
        isContext: !matchedLines.has(item.line) && contextLines.has(item.line),
      }));

    const hasQueryOrTag = !!q || !!tag;
    const allDoneHidden =
      !hasQueryOrTag &&
      hideCompletedTree &&
      group.items.length > 0 &&
      visibleItems.length === 0 &&
      hiddenDoneCount === group.items.length;

    if (visibleItems.length > 0 || allDoneHidden) {
      result.push({
        ...group,
        visibleItems,
        hiddenDoneCount,
        allDoneHidden,
      });
    }
  }

  return result;
}

/** 构造勾选切换变更：精确替换 `[ ]` / `[x]` 中的单个字符，不触碰其余排版。 */
export function buildToggleTaskChange(source, lineNo, nextChecked) {
  const lines = readLinesWithOffsets(source);
  const ln = lines[lineNo - 1];
  if (!ln) return null;
  const parsed = parseTaskLine(ln.text);
  if (!parsed) return null;
  const targetChecked = typeof nextChecked === 'boolean' ? nextChecked : !parsed.checked;
  const nextChar = targetChecked ? 'x' : ' ';
  const charPos = ln.from + parsed.bracketCol + 1;
  const curChar = ln.text[parsed.bracketCol + 1];
  if ((curChar === 'x' || curChar === 'X') === targetChecked) return null;
  return { from: charPos, to: charPos + 1, insert: nextChar };
}

/** 构造编辑任务正文变更：保留原有引用、缩进、列表标记与复选框。 */
export function buildEditTaskTextChange(source, lineNo, nextText) {
  const lines = readLinesWithOffsets(source);
  const ln = lines[lineNo - 1];
  if (!ln) return null;
  const parsed = parseTaskLine(ln.text);
  if (!parsed) return null;
  const clean = String(nextText ?? '').replace(/[\r\n]+/g, ' ').trim();
  if (!clean) return null;

  const afterBracket = ln.from + parsed.bracketCol + 3;
  const currentContent = ln.text.slice(parsed.contentCol);
  if (clean === currentContent && parsed.contentCol > parsed.bracketCol + 3) {
    return null;
  }
  return {
    from: afterBracket,
    to: ln.to,
    insert: ' ' + clean,
  };
}

/**
 * 构造删除指定任务行（含紧随其后的缩进备注行）的精准变更。
 * 兼容首行、中间行、末行、单行文档与 CRLF，且不连带删除子任务或章节标题。
 */
export function buildDeleteTaskChange(source, lineNo) {
  const lines = readLinesWithOffsets(source);
  const ln = lines[lineNo - 1];
  if (!ln) return null;
  const parsed = parseTaskLine(ln.text);
  if (!parsed) return null;

  // 一并清理紧跟在该任务下的缩进备注行，避免残留孤立缩进文本
  let endLineIdx = lineNo - 1;
  while (endLineIdx + 1 < lines.length && isContinuationNoteLine(lines[endLineIdx + 1].text, parsed)) {
    endLineIdx++;
  }

  const first = lines[lineNo - 1];
  const last = lines[endLineIdx];

  if (lineNo === 1 && endLineIdx === lines.length - 1) {
    return { from: first.from, to: last.to, insert: '' };
  }
  if (endLineIdx + 1 < lines.length) {
    return { from: first.from, to: lines[endLineIdx + 1].from, insert: '' };
  }
  // 删除的是文档最后一段：吃掉前一行末尾的换行符
  return { from: lines[lineNo - 2].to, to: last.to, insert: '' };
}

/** 构造在指定分组末尾追加新任务的变更。 */
export function buildAddTaskChange(source, group, text) {
  const clean = String(text ?? '').replace(/[\r\n]+/g, ' ').trim();
  if (!clean) return null;
  const lines = readLinesWithOffsets(source);
  const marker = group?.defaultMarker || '-';
  const lineBody = `${marker} [ ] ${clean}`;

  if (!lines.length || (lines.length === 1 && !lines[0].text)) {
    return { from: 0, to: 0, insert: lineBody, insertedLine: 1 };
  }

  let anchorLineNo = Number(group?.insertAfterLine || group?.headingLine || 0);
  if (anchorLineNo < 1 || anchorLineNo > lines.length) {
    anchorLineNo = lines.length;
  }
  const anchor = lines[anchorLineNo - 1];

  // 如果分组刚新建且尚无任务，紧跟标题行后补一行再写任务（若下一行已是空行则直接在空行后插入）
  const isEmptyHeadingGroup =
    group &&
    group.headingLine > 0 &&
    (!group.items || group.items.length === 0) &&
    anchorLineNo === group.headingLine;

  if (isEmptyHeadingGroup) {
    const nextLn = lines[anchorLineNo];
    if (nextLn && !nextLn.text.trim()) {
      return { from: nextLn.to, to: nextLn.to, insert: `\n${lineBody}`, insertedLine: anchorLineNo + 2 };
    }
    return { from: anchor.to, to: anchor.to, insert: `\n\n${lineBody}`, insertedLine: anchorLineNo + 2 };
  }

  return { from: anchor.to, to: anchor.to, insert: `\n${lineBody}`, insertedLine: anchorLineNo + 1 };
}

/** 构造在文档末尾新建标题分组的变更。 */
export function buildAddGroupChange(source, title, level = 2) {
  const clean = String(title ?? '').replace(/[\r\n]+/g, ' ').trim();
  if (!clean) return null;
  const lv = Math.max(1, Math.min(6, Number(level) || 2));
  const heading = `${'#'.repeat(lv)} ${clean}`;
  const lines = readLinesWithOffsets(source);

  if (!lines.length || (lines.length === 1 && !lines[0].text.trim())) {
    const end = lines.length ? lines[0].to : 0;
    return { from: 0, to: end, insert: heading, headingLine: 1 };
  }

  const last = lines[lines.length - 1];
  const prev = lines.length >= 2 ? lines[lines.length - 2] : null;
  if (!last.text.trim()) {
    if (prev && !prev.text.trim()) {
      return { from: last.to, to: last.to, insert: heading, headingLine: last.number };
    }
    return { from: last.to, to: last.to, insert: `\n${heading}`, headingLine: last.number + 1 };
  }
  return { from: last.to, to: last.to, insert: `\n\n${heading}`, headingLine: last.number + 2 };
}

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function isSafeHref(url) {
  const u = String(url || '').trim();
  if (!u) return false;
  if (/^(?:javascript|vbscript|data):/i.test(u)) return false;
  return true;
}

/**
 * 轻量化安全内联渲染（用于任务专注视图展示行内代码、加粗、斜体、删除线、链接与 `#标签` 胶囊）。
 */
export function formatTaskInlineHtml(text) {
  const raw = String(text ?? '');
  if (!raw) return '';
  const tokens = [];
  const stash = (html) => {
    const id = `\u0000TK${tokens.length}\u0000`;
    tokens.push(html);
    return id;
  };

  let s = raw.replace(/`([^`]+)`/g, (_, code) => stash(`<code>${escapeHtml(code)}</code>`));
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, href) => {
    if (!isSafeHref(href)) return escapeHtml(label);
    return stash(
      `<a class="tf-link" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>`,
    );
  });

  s = escapeHtml(s);
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  s = s.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, '$1<em>$2</em>');
  s = s.replace(
    /(^|[\s,，、。；;：！？（【「『(])#([^\s#`[\](){}<>,.;:!?'"，。；：！？、（）【】「」『』&]+)/g,
    (full, lead, tok) => {
      if (!isValidTagToken(tok)) return full;
      return `${lead}<span class="tf-tag-chip" data-tag="${tok}">#${tok}</span>`;
    },
  );

  return s.replace(/\u0000TK(\d+)\u0000/g, (_, idx) => tokens[Number(idx)] || '');
}
