import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { EditorState, RangeSet } from '@codemirror/state';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { EditorView, RectangleMarker } from '@codemirror/view';
import { highlightSelectionMatches, search } from '@codemirror/search';
import { fitLine, lineVerticalBounds, trimVertical } from '../src/editor/selection-fit.js';
import { createFsOpsUI } from '../src/editor/fs-ops-ui.js';
import { THEMES, DARK_THEME_IDS } from '../src/editor/theme-catalog.js';
import {
  clampPan,
  computeFitTransform,
  computeInitialMermaidLayout,
  parseViewBox,
  zoomAroundPoint,
} from '../src/editor/widgets/mermaid-viewer.js';
import { buildInline, blockViewportField, livePreview, sourceModeField } from '../src/editor/live-preview.js';
import { slugify } from '../src/editor/slugify.js';
import {
  MIN_COL_WIDTH,
  buildTableMarkdown,
  insertTableRow,
  deleteTableCol,
  clearTableCells,
  computeColumnPercentages,
  estimateTableColumnWeights,
  formatTableCells,
  moveTableColsBlock,
  moveTableRowsBlock,
  parseTableColumnWidths,
  pasteTableCells,
  resizeAdjacentColumns,
  serializeTableSelection,
  setAlign,
  setAlignCols,
  setTableColumnWidths,
} from '../src/editor/table-model.js';
import { scanTables } from '../src/editor/rich-doc.js';
import {
  EMOJI_LIST,
  SLASH_COMMANDS,
  computeHeadingFoldLines,
  computeWordGoalProgress,
  countParagraphs,
  matchExactEmojiShortcode,
  matchQuickTrigger,
  panguSpacing,
  resolveImageFolder,
  sanitizeInlineStyle,
  scanDetailsBlocks,
  scanStyledInlineHtml,
  computeBlockWindow,
  filterPaletteCommands,
  shouldRefreshBlockWindow,
  updateImageWidthAttr,
} from '../src/editor/extrasText.js';
import {
  clampFontSize,
  createJumpHistory,
  stepFontSize,
} from '../src/editor/jump-history.js';
import { styleWeChatHtml } from '../src/editor/wechat-html.js';
import { renderMarkdown, sanitizeExportUrl } from '../src/editor/markdown-render.js';
import { createTabsManager } from '../src/editor/tabs.js';
import { resolveSrc, setDocBase } from '../src/editor/widgets.js';
import {
  clearAllDraftEntries,
  draftPreviewText,
  loadDraftList,
  removeDraftEntry,
  upsertDraftEntry,
} from '../src/editor/draft-recovery.js';
import { DRAFT_INDEX_KEY, DRAFT_KEY } from '../src/editor/storage-keys.js';
import { draftBodyKey } from '../src/editor/draft-recovery.js';
import { parseMarkdownBlocks } from '../src/editor/markdown-blocks.js';
import { markdownToDocx } from '../src/editor/docx-export.js';
import { declaredShortcuts, normAccel, shortcutGroups } from '../src/editor/shortcuts.js';
import { buildOutline } from '../src/editor/outline.js';
import { markdownToEpub, markdownToLatex, markdownToRtf } from '../src/editor/text-export.js';
import { detectCode } from '../src/editor/paste-code.js';
import { createEditorFormatting } from '../src/editor/editor-formatting.js';
import { exitHeadingOnBackspace, fenceDeletionGuard } from '../src/editor/pairing.js';
import {
  codeBlockEnter,
  continueList,
  continueQuote,
  handleShiftTab,
  handleTab,
  indentCodeBlock,
  indentList,
  isCursorStrictlyInside,
  normalizeEmptyTaskListInput,
  outdentLength,
  outdentSoftTabOnBackspace,
  softNewline,
  tabOutOfPair,
} from '../src/editor/typing-ergonomics.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function createMockStorage(quotaChars = Infinity) {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => {
      const str = String(v);
      if (str.length > quotaChars) throw new Error('QuotaExceededError');
      map.set(k, str);
    },
    removeItem: (k) => map.delete(k),
  };
}

test('theme-catalog 与 styles/themes 和 index.css 完全同步', () => {
  const indexCss = fs.readFileSync(path.join(ROOT, 'src/editor/styles/index.css'), 'utf-8');
  const whiteCss = fs.readFileSync(path.join(ROOT, 'src/editor/styles/themes/white.css'), 'utf-8');
  const requiredVars = new Set(whiteCss.match(/--[a-z0-9-]+(?=\s*:)/g) || []);
  const ids = new Set();

  for (const theme of THEMES) {
    assert.ok(!ids.has(theme.id), `重复主题 id: ${theme.id}`);
    ids.add(theme.id);
    assert.equal(DARK_THEME_IDS.has(theme.id), !!theme.dark, `深浅标记不一致: ${theme.id}`);
    assert.ok(
      indexCss.includes(`@import "./themes/${theme.id}.css";`),
      `index.css 缺少导入: ${theme.id}.css`
    );
    const cssPath = path.join(ROOT, `src/editor/styles/themes/${theme.id}.css`);
    assert.ok(fs.existsSync(cssPath), `缺少主题文件: ${cssPath}`);
    const css = fs.readFileSync(cssPath, 'utf-8');
    const defined = new Set(css.match(/--[a-z0-9-]+(?=\s*:)/g) || []);
    for (const v of requiredVars) {
      assert.ok(defined.has(v), `主题 ${theme.id} 缺少变量 ${v}`);
    }
  }
});

test('slugify 支持中英文与重名编号', () => {
  const used = new Set();
  assert.equal(slugify('Hello World!', used), 'Hello-World');
  assert.equal(slugify('Hello World!', used), 'Hello-World-2');
  assert.equal(slugify('第一章：光标系统优化', used), '第一章光标系统优化');
});

test('table-model 构建、插行、对齐与删列正常', () => {
  const md = buildTableMarkdown(2, 2);
  assert.equal(md.split('\n').length, 4);
  assert.ok(md.includes('---'));
  const rows = [
    ['A', 'B'],
    ['---', '---'],
    ['1', '2'],
  ];
  const withRow = insertTableRow(rows, 1) || rows;
  assert.equal(withRow.length, 4);
  setAlign(withRow, 1, 'right');
  assert.equal(withRow[1][1], '---:');
  const oneCol = deleteTableCol(withRow, 0) || withRow;
  assert.equal(oneCol[0].length, 1);
});

test('resolveImageFolder 支持 ${filename}.assets 且对未保存文档回退 assets', () => {
  assert.equal(resolveImageFolder('${filename}.assets', '/docs/架构设计.md'), '架构设计.assets');
  assert.equal(resolveImageFolder('img/${filename}', 'C:\\notes\\demo.md'), 'img/demo');
  assert.equal(resolveImageFolder('${filename}.assets', ''), 'assets');
  assert.equal(resolveImageFolder('../etc/passwd', '/docs/a.md'), 'etc/passwd');
});

test('updateImageWidthAttr 正确写入与更新图片宽度属性并保留其他属性', () => {
  assert.equal(updateImageWidthAttr('![图](a.png)', 480), '![图](a.png){width=480}');
  assert.equal(
    updateImageWidthAttr('![图](a.png){width=200 align=center}', 640),
    '![图](a.png){width=640 align=center}'
  );
  assert.equal(
    updateImageWidthAttr('![图](a.png){align=right}', 320),
    '![图](a.png){width=320 align=right}'
  );
  assert.equal(updateImageWidthAttr('![图](a.png)', 10), '![图](a.png){width=40}');
});

test('panguSpacing 自动补齐中英文空格并跳过代码块、行内代码、链接、公式与 HTML 标签', () => {
  const input = [
    '使用Plume编辑Markdown文档第1版',
    '跳过`code测试`和[链接Test](https://example.com/中文Test)以及$E=mc^2$公式',
    '<span style="color:red">内联HTML标签Text测试</span>',
    '```js',
    'const s = "代码里不改ABC中文";',
    '```',
  ].join('\n');
  const out = panguSpacing(input);
  assert.ok(out.includes('使用 Plume 编辑 Markdown 文档第 1 版'));
  assert.ok(out.includes('`code测试`'));
  assert.ok(out.includes('[链接Test](https://example.com/中文Test)'));
  assert.ok(out.includes('<span style="color:red">内联 HTML 标签 Text 测试</span>'));
  assert.ok(out.includes('const s = "代码里不改ABC中文";'));
});

test('countParagraphs 与 computeWordGoalProgress 正确统计段落和单篇字数目标进度', () => {
  assert.equal(countParagraphs('第一段\n续行\n\n第二段\n\n\n第三段'), 3);
  assert.equal(countParagraphs('   '), 0);

  const p1 = computeWordGoalProgress(500, 2000);
  assert.equal(p1.percent, 25);
  assert.equal(p1.remaining, 1500);
  assert.equal(p1.reached, false);

  const p2 = computeWordGoalProgress(2300, 2000);
  assert.equal(p2.percent, 100);
  assert.equal(p2.remaining, 0);
  assert.equal(p2.reached, true);
});

test('matchQuickTrigger 与 matchExactEmojiShortcode 支持 100+ Emoji、自动替换与 /table 命令联动', () => {
  assert.ok(EMOJI_LIST.length >= 100);
  const slash = matchQuickTrigger('/mer', 10, 4);
  assert.equal(slash.kind, 'slash');
  assert.equal(slash.from, 10);
  assert.equal(slash.items[0].id, 'mermaid');

  const tbl = SLASH_COMMANDS.find((c) => c.id === 'table');
  assert.equal(tbl?.command, 'insert-table');

  const emoji = matchQuickTrigger('你好 :roc', 0, 7);
  assert.equal(emoji.kind, 'emoji');
  assert.equal(emoji.from, 3);
  assert.equal(emoji.items[0].emoji, '🚀');

  const exact = matchExactEmojiShortcode('完成啦 :tada:', 0, 10);
  assert.ok(exact);
  assert.equal(exact.emoji, '🎉');
  assert.equal(exact.from, 4);
  assert.equal(exact.to, 10);
});

test('内联 HTML 白名单样式过滤、<center>/<span style> 扫描与 <details> 折叠块扫描', () => {
  assert.equal(
    sanitizeInlineStyle('color: #e11d48; background: url(javascript:alert(1)); font-weight: bold'),
    'color: #e11d48; font-weight: bold'
  );
  const inline = scanStyledInlineHtml('<center>居中</center> 与 <span style="color: red">红字</span>');
  assert.equal(inline.length, 2);
  assert.equal(inline[0].tag, 'center');
  assert.equal(inline[1].tag, 'span');
  assert.equal(inline[1].style, 'color: red');

  const doc = [
    '<details>',
    '<summary>展开说明</summary>',
    '',
    '这里是折叠正文',
    '</details>',
    '```html',
    '<details><summary>代码块内忽略</summary>x</details>',
    '```',
  ].join('\n');
  const blocks = scanDetailsBlocks(doc);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].summary, '展开说明');
  assert.equal(blocks[0].body, '这里是折叠正文');
});

test('computeHeadingFoldLines 正确计算 H1–H3 折叠边界并跳过代码块与 H4+', () => {
  const lines = [
    '# 第一章',
    '概述段落',
    '## 1.1 小节',
    '内容 A',
    '```md',
    '# 代码里的假标题',
    '```',
    '',
    '## 1.2 小节',
    '内容 B',
    '#### 四级标题不折叠',
    '内容 C',
    '# 第二章',
    '尾段',
  ];
  // H1 折叠到第 12 行（跳过第二章前的全部子章节）
  assert.deepEqual(computeHeadingFoldLines(lines, 0, 3), { startLine: 1, endLine: 12 });
  // H2 (1.1) 折叠到第 7 行（自动去掉第 8 行空行，且不因代码块内 # 提前截断）
  assert.deepEqual(computeHeadingFoldLines(lines, 2, 3), { startLine: 3, endLine: 7 });
  // H4 不在 H1–H3 折叠范围
  assert.equal(computeHeadingFoldLines(lines, 10, 3), null);
});

test('draft-recovery 支持多文档草稿列表、旧单条迁移、删除与超容裁剪', () => {
  const store = createMockStorage();
  store.setItem(
    DRAFT_KEY,
    JSON.stringify({ path: 'C:\\notes\\old.md', content: '旧版单条草稿', updatedAt: 1000 })
  );
  upsertDraftEntry({ path: 'C:\\notes\\a.md', content: '文档 A 内容', updatedAt: 2000 }, store);
  upsertDraftEntry({ path: 'C:\\notes\\b.md', content: '文档 B 内容', updatedAt: 3000 }, store);
  upsertDraftEntry({ path: 'C:\\notes\\a.md', content: '文档 A 更新后', updatedAt: 4000 }, store);

  const list = loadDraftList(store);
  assert.equal(list.length, 3);
  assert.equal(list[0].name, 'a.md');
  assert.equal(list[0].content, '文档 A 更新后');
  assert.equal(draftPreviewText('  第一行\n\n第二行  '), '第一行 第二行');

  removeDraftEntry('C:\\notes\\b.md', store);
  assert.equal(loadDraftList(store).length, 2);

  clearAllDraftEntries(store);
  assert.equal(loadDraftList(store).length, 0);
});

/* ---------------- 编辑器盲打直觉（Tab / Enter / Space / Backspace） ---------------- */

function makeMockDoc(text) {
  const rawLines = text.split('\n');
  const lines = [];
  let offset = 0;
  for (let i = 0; i < rawLines.length; i++) {
    const t = rawLines[i];
    lines.push({ number: i + 1, from: offset, to: offset + t.length, text: t });
    offset += t.length + 1;
  }
  return {
    length: text.length,
    lines: lines.length,
    toString: () => text,
    sliceString: (from, to = text.length) => text.slice(Math.max(0, from), Math.max(0, to)),
    line: (n) => lines[n - 1],
    lineAt: (pos) => {
      for (const l of lines) {
        if (pos >= l.from && pos <= l.to) return l;
      }
      return lines[lines.length - 1];
    },
  };
}

function makeMockView(docText, anchor, head = anchor) {
  let text = docText;
  let range = {
    anchor,
    head,
    from: Math.min(anchor, head),
    to: Math.max(anchor, head),
    empty: anchor === head,
  };
  const view = {
    state: {
      doc: makeMockDoc(text),
      selection: { main: range, ranges: [range] },
    },
    dispatch(spec) {
      let changes = [];
      if (spec.changes) {
        changes = Array.isArray(spec.changes) ? spec.changes : [spec.changes];
      }
      // 按 from 倒序应用变更并映射光标
      let nextAnchor = range.anchor;
      let nextHead = range.head;
      const sorted = [...changes].sort((a, b) => b.from - a.from);
      for (const ch of sorted) {
        const from = ch.from;
        const to = ch.to ?? ch.from;
        const ins = ch.insert ?? '';
        const delta = ins.length - (to - from);
        text = text.slice(0, from) + ins + text.slice(to);
        if (nextAnchor >= to) nextAnchor += delta;
        else if (nextAnchor > from) nextAnchor = from + ins.length;
        if (nextHead >= to) nextHead += delta;
        else if (nextHead > from) nextHead = from + ins.length;
      }
      if (spec.selection) {
        nextAnchor = spec.selection.anchor;
        nextHead = spec.selection.head ?? spec.selection.anchor;
      }
      range = {
        anchor: nextAnchor,
        head: nextHead,
        from: Math.min(nextAnchor, nextHead),
        to: Math.max(nextAnchor, nextHead),
        empty: nextAnchor === nextHead,
      };
      view.state = {
        doc: makeMockDoc(text),
        selection: { main: range, ranges: [range] },
      };
    },
    get text() {
      return text;
    },
    get pos() {
      return range.head;
    },
  };
  return view;
}

test('Tab 在普通正文不插入硬 \\t，在代码块内插入软空格并支持 Shift+Tab 反缩进', () => {
  // 普通正文行首按 Tab 不应插 \t 触发缩进代码块
  const vPara = makeMockView('普通段落正文', 0);
  assert.equal(handleTab(vPara), true);
  assert.equal(vPara.text, '普通段落正文');

  // 代码块内按 Tab 插入 2 空格，Shift+Tab 反缩进 2 空格
  const code = '```js\nconst a = 1;\n```';
  const lineStart = code.indexOf('const');
  const vCode = makeMockView(code, lineStart);
  assert.equal(handleTab(vCode), true);
  assert.equal(vCode.text, '```js\n  const a = 1;\n```');
  assert.equal(vCode.pos, lineStart + 2);

  assert.equal(handleShiftTab(vCode), true);
  assert.equal(vCode.text, '```js\nconst a = 1;\n```');

  // 代码块内支持自定义 4 空格缩进与多行批量缩进
  const multi = '```js\na();\nb();\n```';
  const vMulti = makeMockView(multi, multi.indexOf('a()'), multi.indexOf('b();') + 4);
  assert.equal(indentCodeBlock(vMulti, 1, 4), true);
  assert.equal(vMulti.text, '```js\n    a();\n    b();\n```');
});

test('引用块内列表支持 Tab / Shift+Tab 调层级且不破坏 > 前缀', () => {
  const v = makeMockView('> - item', 8);
  assert.equal(handleTab(v), true);
  assert.equal(v.text, '>   - item');
  assert.equal(handleShiftTab(v), true);
  assert.equal(v.text, '> - item');

  const vNested = makeMockView('> > - item', 10);
  assert.equal(handleTab(vNested), true);
  assert.equal(vNested.text, '> >   - item');
});

test('混用 \\t 与空格的列表 Shift+Tab 只退一级，不一次删过头', () => {
  assert.equal(outdentLength('\t  ', 2), 1);
  assert.equal(outdentLength(' \t', 2), 1);
  assert.equal(outdentLength('    ', 2), 2);

  const v = makeMockView('\t  - item', 9);
  assert.equal(indentList(v, -1), true);
  assert.equal(v.text, '  - item');
  assert.equal(indentList(v, -1), true);
  assert.equal(v.text, '- item');
});

test('有序列表 Tab 降级自动重置为 1.，Shift+Tab 升级顺延父级序号并可逆', () => {
  const doc = '1. 第一项\n2. 第二项\n3. 第三项';
  const line2Pos = doc.indexOf('第二项');
  const v = makeMockView(doc, line2Pos);

  assert.equal(indentList(v, 1), true);
  assert.equal(v.text, '1. 第一项\n  1. 第二项\n2. 第三项');

  // Shift+Tab 升回顶层，自动顺延为 2. 且原 2. 第三项恢复为 3. 第三项
  assert.equal(indentList(v, -1), true);
  assert.equal(v.text, '1. 第一项\n2. 第二项\n3. 第三项');

  // 引用内有序列表降级同样自动重置
  const qDoc = '> 1. A\n> 2. B';
  const vq = makeMockView(qDoc, qDoc.length);
  assert.equal(indentList(vq, 1), true);
  assert.equal(vq.text, '> 1. A\n>   1. B');
});

test('嵌套空列表与嵌套空引用按 Enter 逐级退层，顶层再按才退出', () => {
  const vList = makeMockView('    - ', 6);
  assert.equal(continueList(vList), true);
  assert.equal(vList.text, '  - ');
  assert.equal(continueList(vList), true);
  assert.equal(vList.text, '- ');
  assert.equal(continueList(vList), true);
  assert.equal(vList.text, '');

  // 嵌套空有序列表退回父级时顺延父级序号
  const ordDoc = '1. 第一项\n  1. ';
  const vOrd = makeMockView(ordDoc, ordDoc.length);
  assert.equal(continueList(vOrd), true);
  assert.equal(vOrd.text, '1. 第一项\n2. ');

  // 嵌套空引用逐级退一层
  const vQuote = makeMockView('> > ', 4);
  assert.equal(continueQuote(vQuote), true);
  assert.equal(vQuote.text, '> ');
  assert.equal(continueQuote(vQuote), true);
  assert.equal(vQuote.text, '');

  // 引用内嵌套空列表：先退列表缩进 -> 再退列表保留引用 -> 最后退引用
  const vQList = makeMockView('>   - ', 6);
  assert.equal(continueQuote(vQList), true);
  assert.equal(vQList.text, '> - ');
  assert.equal(continueQuote(vQList), true);
  assert.equal(vQList.text, '> ');
  assert.equal(continueQuote(vQList), true);
  assert.equal(vQList.text, '');
});

test('选中列表或引用内文字后按 Enter 先删选区再续标记', () => {
  const listText = '- hello world';
  const v1 = makeMockView(listText, listText.indexOf('world'), listText.length);
  assert.equal(continueList(v1), true);
  assert.equal(v1.text, '- hello \n- ');

  const qText = '> quote tail';
  const v2 = makeMockView(qText, qText.indexOf('tail'), qText.length);
  assert.equal(continueQuote(v2), true);
  assert.equal(v2.text, '> quote \n> ');

  const qlText = '> - item tail';
  const v3 = makeMockView(qlText, qlText.indexOf('tail'), qlText.length);
  assert.equal(continueQuote(v3), true);
  assert.equal(v3.text, '> - item \n> - ');
});

test('Shift+Enter 在列表、引用与正文中执行软换行并对齐缩进', () => {
  const vList = makeMockView('- 第一行', 5);
  assert.equal(softNewline(vList), true);
  assert.equal(vList.text, '- 第一行\n  ');

  const vOrd = makeMockView('  1. 第一行', 8);
  assert.equal(softNewline(vOrd), true);
  assert.equal(vOrd.text, '  1. 第一行\n     ');

  const vQList = makeMockView('> - 第一行', 7);
  assert.equal(softNewline(vQList), true);
  assert.equal(vQList.text, '> - 第一行\n>   ');

  const vQuote = makeMockView('> 引用', 4);
  assert.equal(softNewline(vQuote), true);
  assert.equal(vQuote.text, '> 引用\n> ');

  const vPara = makeMockView('普通正文', 4);
  assert.equal(softNewline(vPara), true);
  assert.equal(vPara.text, '普通正文\n');
});

test('代码块内 {|} / (|) / [|] 回车自动展开缩进并对齐右括号', () => {
  const doc = '```js\nif (ok) {}\n```';
  const pos = doc.indexOf('{}') + 1;
  const v = makeMockView(doc, pos);
  assert.equal(codeBlockEnter(v, 2), true);
  assert.equal(v.text, '```js\nif (ok) {\n  \n}\n```');
  assert.equal(v.pos, doc.indexOf('{') + 4);

  const doc2 = '```js\n  fn()\n```';
  const pos2 = doc2.indexOf('()') + 1;
  const v2 = makeMockView(doc2, pos2);
  assert.equal(codeBlockEnter(v2, 2), true);
  assert.equal(v2.text, '```js\n  fn(\n    \n  )\n```');
});

test('Tab 跳出行内配对闭合符号（**、`、$、)、]）且不误跳开符号', () => {
  const vBold = makeMockView('**粗体**', 4);
  assert.equal(tabOutOfPair(vBold), true);
  assert.equal(vBold.pos, 6);

  const vCode = makeMockView('`code`', 5);
  assert.equal(tabOutOfPair(vCode), true);
  assert.equal(vCode.pos, 6);

  const vMath = makeMockView('$x$', 2);
  assert.equal(tabOutOfPair(vMath), true);
  assert.equal(vMath.pos, 3);

  const vLink = makeMockView('[text](url)', 5);
  assert.equal(tabOutOfPair(vLink), true);
  assert.equal(vLink.pos, 6);

  // 光标在开标记前不应误跳
  const vOpen = makeMockView('hello **world**', 6);
  assert.equal(tabOutOfPair(vOpen), false);
  assert.equal(vOpen.pos, 6);
});

test('代码块内软缩进纯空白行首 Backspace 按缩进宽度整步回删', () => {
  const doc = '```js\n    x\n```';
  const v = makeMockView(doc, doc.indexOf('x'));
  assert.equal(outdentSoftTabOnBackspace(v, 2), true);
  assert.equal(v.text, '```js\n  x\n```');
  assert.equal(outdentSoftTabOnBackspace(v, 2), true);
  assert.equal(v.text, '```js\nx\n```');

  // 非对齐缩进（3 空格）先对齐到 2 空格
  const docOdd = '```js\n   x\n```';
  const vOdd = makeMockView(docOdd, docOdd.indexOf('x'));
  assert.equal(outdentSoftTabOnBackspace(vOdd, 2), true);
  assert.equal(vOdd.text, '```js\n  x\n```');
});

test('任务列表快捷输入容错：- [] 后敲空格自动规范化为 - [ ] ', () => {
  const v1 = makeMockView('- []', 4);
  assert.equal(normalizeEmptyTaskListInput(v1, 4, 4, ' '), true);
  assert.equal(v1.text, '- [ ] ');
  assert.equal(v1.pos, 6);

  const v2 = makeMockView('>   - []', 8);
  assert.equal(normalizeEmptyTaskListInput(v2, 8, 8, ' '), true);
  assert.equal(v2.text, '>   - [ ] ');

  // 代码块内不触发
  const code = '```md\n- []\n```';
  const pos = code.indexOf('[]') + 2;
  const v3 = makeMockView(code, pos);
  assert.equal(normalizeEmptyTaskListInput(v3, pos, pos, ' '), false);
  assert.equal(v3.text, code);
});

/* ---------------- 高频手感、发布效率与性能重构单元测试 ---------------- */

test('字号实时缩放钳制在 12–28px 范围并支持逐级增减', () => {
  assert.equal(clampFontSize(16), 16);
  assert.equal(clampFontSize(8), 12);
  assert.equal(clampFontSize(40), 28);
  assert.equal(stepFontSize(16, 1), 17);
  assert.equal(stepFontSize(16, -1), 15);
  assert.equal(stepFontSize(12, -1), 12);
  assert.equal(stepFontSize(28, 1), 28);
});

test('光标跳转历史支持后退/前进、邻近行去重与跨文件记录', () => {
  const hist = createJumpHistory({ maxEntries: 10, minLineDelta: 5 });
  assert.equal(hist.record({ path: '/a.md', pos: 10, line: 2 }), true);
  // 同文件 5 行以内视为邻近编辑，不重复压栈
  assert.equal(hist.record({ path: '/a.md', pos: 25, line: 4 }), false);
  assert.equal(hist.sizes().back, 1);

  // 大跨度跳转压栈
  assert.equal(hist.record({ path: '/a.md', pos: 500, line: 40 }), true);
  assert.equal(hist.sizes().back, 2);

  // Alt+← 返回上一处
  const b1 = hist.goBack({ path: '/b.md', pos: 0, line: 1 });
  assert.deepEqual(b1, { path: '/a.md', pos: 500, line: 40 });
  const b2 = hist.goBack(b1);
  assert.deepEqual(b2, { path: '/a.md', pos: 25, line: 4 });
  assert.equal(hist.goBack(b2), null);

  // Alt+→ 前进
  const f1 = hist.goForward(b2);
  assert.deepEqual(f1, { path: '/a.md', pos: 500, line: 40 });
  const f2 = hist.goForward(f1);
  assert.deepEqual(f2, { path: '/b.md', pos: 0, line: 1 });
});

test('tabs.js 支持关闭其他、关闭右侧与路径重映射', async () => {
  const synced = [];
  const state = { path: '/docs/b.md' };
  const store = createMockStorage();
  const opened = [];
  const mgr = createTabsManager({
    state,
    view: { state: { doc: { toString: () => '' } } },
    shell: { syncTabs: (list) => synced.push(list) },
    samePath: (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase(),
    settleCurrentDocument: async () => true,
    openDiskDoc: (r) => {
      state.path = r.path;
      opened.push(r.path);
    },
    loadDoc: () => {},
    flash: () => {},
    storage: store,
    getStudio: () => ({
      readFile: async (p) => ({ path: p, content: '# ' + p, encoding: 'utf-8' }),
    }),
  });
  mgr.documentTabs.push(
    { path: '/docs/a.md', editorState: null },
    { path: '/docs/b.md', editorState: null },
    { path: '/docs/c.md', editorState: null },
    { path: '/docs/d.md', editorState: null },
  );

  // 关闭 b.md 右侧（应删掉 c.md 与 d.md）
  await mgr.closeTabsToRight('/docs/b.md');
  assert.deepEqual(mgr.documentTabs.map((t) => t.path), ['/docs/a.md', '/docs/b.md']);

  // 关闭其他，只留 a.md（活动标签原本是 b.md，因此应自动打开 a.md，且传 snapshotOld:false 不回填 b.md）
  let mgrRef = null;
  const mgr2State = { path: '/docs/b.md' };
  const mgr2 = createTabsManager({
    state: mgr2State,
    view: { state: { doc: { toString: () => '' } } },
    shell: { syncTabs: () => {} },
    samePath: (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase(),
    settleCurrentDocument: async () => true,
    openDiskDoc: (r, opts = {}) => {
      if (opts.snapshotOld !== false) mgrRef.snapshotDocumentTab(mgr2State.path);
      mgr2State.path = r.path;
      mgrRef.snapshotDocumentTab(r.path);
      mgrRef.syncTabs();
    },
    loadDoc: (_c, p, opts = {}) => {
      if (opts.snapshotOld !== false) mgrRef.snapshotDocumentTab(mgr2State.path);
      mgr2State.path = p;
      mgrRef.syncTabs();
    },
    flash: () => {},
    storage: store,
    getStudio: () => ({
      readFile: async (p) => ({ path: p, content: '# ' + p, encoding: 'utf-8' }),
    }),
  });
  mgrRef = mgr2;
  mgr2.documentTabs.push(
    { path: '/docs/a.md', editorState: null },
    { path: '/docs/b.md', editorState: null },
  );
  // 一次点击关闭当前活动标签 b.md：不应再被 loadDoc 的 snapshotDocumentTab 重新加回
  await mgr2.closeTab('/docs/b.md');
  assert.deepEqual(mgr2.documentTabs.map((t) => t.path), ['/docs/a.md']);
  assert.equal(mgr2State.path, '/docs/a.md');
  // 关闭最后一个活动标签 a.md：标签列表应一次清空
  await mgr2.closeTab('/docs/a.md');
  assert.deepEqual(mgr2.documentTabs.map((t) => t.path), []);
  assert.equal(mgr2State.path, null);

  // 关闭其他，只留 a.md（活动标签原本是 b.md，因此应自动打开 a.md）
  await mgr.closeOtherTabs('/docs/a.md');
  assert.deepEqual(mgr.documentTabs.map((t) => t.path), ['/docs/a.md']);
  assert.deepEqual(opened, ['/docs/a.md']);
});

test('wechat-html.js 按 Orange Heart 与 Lapis 主题生成完整内联样式 HTML', () => {
  const sampleHtml = [
    '<h1>主标题</h1>',
    '<h2>二级标题</h2>',
    '<p>包含 <code>inline</code> 与 <strong>加粗</strong>。</p>',
    '<blockquote><p>引用段落</p></blockquote>',
    '<pre><code class="language-js">const x = 1;</code></pre>',
  ].join('\n');

  const orange = styleWeChatHtml(sampleHtml, { themeId: 'orangeheart' });
  assert.ok(orange.html.includes('data-plume-theme="orangeheart"'));
  assert.ok(orange.html.includes('#ef7060'), '应包含 Orange Heart 强调色 #ef7060');
  assert.ok(orange.html.includes('border-left:4px solid #ef7060'), '引用块应带主题左边框');
  assert.ok(orange.html.includes('background:#fff5f3'), '行内代码与代码块应带主题背景');

  const lapis = styleWeChatHtml(sampleHtml, { themeId: 'lapis' });
  assert.ok(lapis.html.includes('data-plume-theme="lapis"'));
  assert.ok(lapis.html.includes('#4870ac'), '应包含 Lapis 强调色 #4870ac');
  assert.ok(lapis.html.includes('#2c4c7e'), '应包含 Lapis 标题色 #2c4c7e');
  assert.ok(lapis.plain.includes('主标题'));
});

test('quick-open 命令面板支持 > 前缀多词模糊过滤与排序', () => {
  const cmds = [
    { category: '主题', label: '切换主题：Orange Heart 橙心', cmd: 'theme:orangeheart', keywords: 'theme 橙心' },
    { category: '导出', label: '导出为 PDF', cmd: 'export-pdf', keywords: 'pdf print' },
    { category: '发布', label: '复制为公众号 / 富文本样式', cmd: 'copy-wechat', keywords: 'wechat 公众号' },
    { category: '排版', label: '中英文自动加空格', cmd: 'format-spacing', keywords: 'pangu 空格' },
  ];
  assert.equal(filterPaletteCommands(cmds, '>').length, 4);
  const res1 = filterPaletteCommands(cmds, '> 橙心');
  assert.equal(res1.length, 1);
  assert.equal(res1[0].cmd, 'theme:orangeheart');
  const res2 = filterPaletteCommands(cmds, '> wechat 公众号');
  assert.equal(res2.length, 1);
  assert.equal(res2[0].cmd, 'copy-wechat');
  const res3 = filterPaletteCommands(cmds, '> pdf');
  assert.equal(res3[0].cmd, 'export-pdf');
});

test('超大文档视口窗口计算与滚动边界刷新触发正确', () => {
  const w1 = computeBlockWindow(20000, 1, 50, 200);
  assert.deepEqual(w1, { startLine: 1, endLine: 250 });

  const w2 = computeBlockWindow(20000, 5000, 5060, 200);
  assert.deepEqual(w2, { startLine: 4800, endLine: 5260 });

  // 在窗口中部滚动不触发重算
  assert.equal(shouldRefreshBlockWindow(w2, 4950, 5010, 20000, 60), false);
  // 逼近下边界（5210 + 60 > 5260）触发滑动窗口
  assert.equal(shouldRefreshBlockWindow(w2, 5150, 5210, 20000, 60), true);
  // 贴近文档顶部且 startLine===1 不必重复触发
  assert.equal(shouldRefreshBlockWindow(w1, 1, 40, 20000, 60), false);
});

test('shortcuts.js 正确归一化 Ctrl+- 与方向键并包含滚轮缩放参考', () => {
  assert.equal(normAccel('Ctrl+-'), normAccel('Mod--'));
  assert.equal(normAccel('Ctrl+-'), 'ctrl+-');
  assert.equal(normAccel('Alt+←'), normAccel('Alt-ArrowLeft'));
  assert.equal(normAccel('Alt+→'), normAccel('Alt-ArrowRight'));

  const groups = shortcutGroups();
  const allItems = groups.flatMap((g) => g.items);
  assert.ok(allItems.some((i) => i.keys === 'Ctrl+滚轮'), '快捷键参考应包含 Ctrl+滚轮 缩放字体');
  assert.ok(allItems.some((i) => i.cmd === 'zoom-in' && i.keys === 'Ctrl+='));
  assert.ok(allItems.some((i) => i.cmd === 'zoom-out' && i.keys === 'Ctrl+-'));
  assert.ok(allItems.some((i) => i.cmd === 'jump-back' && i.keys === 'Alt+←'));

  const declared = declaredShortcuts();
  const keys = declared.map((d) => normAccel(d.keys));
  assert.equal(new Set(keys).size, keys.length, '声明的快捷键不应有重复键位');
});

test('任务列表盲打修复：光标在 [ | ] 内部不触发勾选框吞光标，且在 [ | ] / [x|] 按空格直接跳出括号', () => {
  // 光标在 `- [ |]`（open=2, close=5, head=4）时严格位于括号内，live-preview 应保持源码
  assert.equal(isCursorStrictlyInside([{ from: 4, to: 4 }], 2, 5), true);
  // 光标跳到 `- [ ]|`（head=5）或 `- [ ] |`（head=6）后，不在括号内，可正常渲染勾选框
  assert.equal(isCursorStrictlyInside([{ from: 5, to: 5 }], 2, 5), false);
  assert.equal(isCursorStrictlyInside([{ from: 6, to: 6 }], 2, 5), false);

  // 在 `- [ |]` 内再按空格：直接跳出 `]` 并补外侧空格 -> `- [ ] |`
  const vSpace = makeMockView('- [ ]', 4);
  assert.equal(normalizeEmptyTaskListInput(vSpace, 4, 4, ' '), true);
  assert.equal(vSpace.text, '- [ ] ');
  assert.equal(vSpace.pos, 6);

  // 在 `- [x|]` 内按空格：跳出 `]` 并补外侧空格 -> `- [x] |`
  const vDone = makeMockView('- [x]', 4);
  assert.equal(normalizeEmptyTaskListInput(vDone, 4, 4, ' '), true);
  assert.equal(vDone.text, '- [x] ');
  assert.equal(vDone.pos, 6);

  // 引用内任务列表 `> - [ |]` 按空格同样跳出
  const vQuote = makeMockView('> - [ ]', 6);
  assert.equal(normalizeEmptyTaskListInput(vQuote, 6, 6, ' '), true);
  assert.equal(vQuote.text, '> - [ ] ');
  assert.equal(vQuote.pos, 8);
});

test('盲打图片 ![alt](a|) 时光标在语法内部不触发过早替换，跳出 ) 后才渲染', () => {
  // 模拟 `![图](a)`：from=0, to=8
  // 光标在 `![图](a|)`（pos=7）时严格在 (0, 8) 内 -> 不应被 ImageWidget 吞光标
  assert.equal(isCursorStrictlyInside([{ from: 7, to: 7 }], 0, 8), true);
  // 光标跳出 `)` 到 `![图](a)|`（pos=8）或在开头（pos=0）-> 正常渲染 ImageWidget
  assert.equal(isCursorStrictlyInside([{ from: 8, to: 8 }], 0, 8), false);
  assert.equal(isCursorStrictlyInside([{ from: 0, to: 0 }], 0, 8), false);
});

test('表格多选批量操作：清空、格式切换、批量对齐、整块移动、序列化与粘贴填充', () => {
  const rows = [
    ['列A', '列B', '列C'],
    ['---', '---', '---'],
    ['1', '2', '3'],
    ['4', '5', '6'],
    ['7', '8', '9'],
  ];

  // 批量加粗选中矩形 (视觉行 1..2, 列 0..1 -> '1','2','4','5')
  assert.equal(formatTableCells(rows, { r1: 1, r2: 2, c1: 0, c2: 1 }, '**'), true);
  assert.equal(rows[2][0], '**1**');
  assert.equal(rows[3][1], '**5**');
  assert.equal(rows[2][2], '3'); // 未选中不受影响
  // 再次执行统一取消加粗
  assert.equal(formatTableCells(rows, { r1: 1, r2: 2, c1: 0, c2: 1 }, '**'), true);
  assert.equal(rows[2][0], '1');
  assert.equal(rows[3][1], '5');

  // 批量设置多列居中对齐
  assert.equal(setAlignCols(rows, [0, 2], 'center'), true);
  assert.deepEqual(rows[1], [':---:', '---', ':---:']);

  // 序列化选区（TSV / Markdown / HTML）
  const ser = serializeTableSelection(rows, { r1: 1, r2: 2, c1: 0, c2: 1 });
  assert.equal(ser.tsv, '1\t2\n4\t5');
  assert.ok(ser.html.includes('<td>1</td><td>2</td>'));

  // 清空选中单元格
  assert.equal(clearTableCells(rows, { r1: 1, r2: 2, c1: 0, c2: 1 }), true);
  assert.equal(rows[2][0], '');
  assert.equal(rows[3][1], '');
  assert.equal(rows[4][0], '7');

  // 单值粘贴批量填充选区
  assert.equal(pasteTableCells(rows, { r1: 1, r2: 2, c1: 0, c2: 1 }, 'OK'), true);
  assert.equal(rows[2][0], 'OK');
  assert.equal(rows[3][1], 'OK');

  // 多行多列 TSV 粘贴覆盖
  assert.equal(pasteTableCells(rows, { r1: 1, r2: 1, c1: 0, c2: 0 }, 'a\tb\nc\td'), true);
  assert.equal(rows[2][0], 'a');
  assert.equal(rows[2][1], 'b');
  assert.equal(rows[3][0], 'c');
  assert.equal(rows[3][1], 'd');

  // 整块下移选中的第 1..2 数据行（[a,b,3] 和 [c,d,6] 移到 [7,8,9] 下面）
  assert.equal(moveTableRowsBlock(rows, [1, 2], 1), true);
  assert.equal(rows[2][0], '7');
  assert.equal(rows[3][0], 'a');
  assert.equal(rows[4][0], 'c');

  // 整块右移选中的第 0..1 列
  assert.equal(moveTableColsBlock(rows, [0, 1], 1), true);
  assert.deepEqual(rows[0], ['列C', '列A', '列B']);
});

test('表格列宽：scanTables 透出分隔行、按内容自适应、相邻列联动拖拽与全列写回闭环', () => {
  // 1. scanTables 应保留分隔行 delimiters，避免误读第一行数据
  const md = [
    '| 优先级 | 分类 | 问题描述与 PRD 出处 | 影响范围 | 默认假设 / 建议方案 |',
    '| --- | --- | --- | --- | --- |',
    '| P0 | 文档截断 | **2.7 批次效期抽检未写完**：第 29 页在 `2.7.3` 字段表中断，缺少确认按钮校验规则与详情页 | PDA 批次效期作业页与提交校验 | 确认批次/生产日期/过期日期是全必填还是至少填一项 |',
  ].join('\n');
  const tables = scanTables(EditorState.create({ doc: md }).doc);
  assert.equal(tables.length, 1);
  assert.deepEqual(tables[0].delimiters, ['---', '---', '---', '---', '---']);

  // 2. 默认分隔行返回 null，按内容自适应：短列显著窄于长列，总和 100%
  assert.equal(parseTableColumnWidths(tables[0].delimiters), null);
  assert.equal(parseTableColumnWidths(['--------', '--------', '--------']), null);
  const autoPct = computeColumnPercentages(tables[0].rows, tables[0].cols, tables[0].delimiters);
  assert.equal(autoPct.length, 5);
  assert.ok(Math.abs(autoPct.reduce((a, b) => a + b, 0) - 100) < 1e-6);
  assert.ok(autoPct[0] < 12, `短列「优先级」应显著小于均分 20%，实际 ${autoPct[0].toFixed(2)}%`);
  assert.ok(autoPct[2] > 28, `长列「问题描述」应显著宽于均分 20%，实际 ${autoPct[2].toFixed(2)}%`);
  assert.ok(autoPct[2] > autoPct[4] && autoPct[4] > autoPct[3] && autoPct[3] > autoPct[1] && autoPct[1] > autoPct[0]);

  // 空表格应保持等分
  const emptyPct = estimateTableColumnWeights([{ cells: [{ text: '' }, { text: '' }, { text: '' }] }], 3);
  assert.ok(emptyPct.every((p) => Math.abs(p - 100 / 3) < 1e-6));

  // 3. 相邻列联动拖拽：左缩右扩、右扩左缩、钳制最小列宽且总宽守恒
  const base = [200, 300, 500];
  const shrink0 = resizeAdjacentColumns(base, 0, -120, MIN_COL_WIDTH);
  assert.deepEqual(shrink0, [80, 420, 500]);
  const clampLeft = resizeAdjacentColumns(base, 0, -999, MIN_COL_WIDTH);
  assert.deepEqual(clampLeft, [MIN_COL_WIDTH, 500 - MIN_COL_WIDTH, 500]);
  const clampRight = resizeAdjacentColumns(base, 0, 999, MIN_COL_WIDTH);
  assert.deepEqual(clampRight, [500 - MIN_COL_WIDTH, MIN_COL_WIDTH, 500]);

  // 4. 全列写回分隔行后，重新解析得到的比例与拖拽结果一致，且保留对齐方式
  const srcRows = [
    ['优先级', '分类', '描述'],
    [':---:', '---', '---:'],
    ['P0', '文档截断', '较长描述文本'],
  ];
  assert.equal(setTableColumnWidths(srcRows, [80, 160, 560], ['center', '', 'right']), true);
  assert.ok(srcRows[1][0].startsWith(':') && srcRows[1][0].endsWith(':'));
  assert.ok(!srcRows[1][1].startsWith(':') && !srcRows[1][1].endsWith(':'));
  assert.ok(!srcRows[1][2].startsWith(':') && srcRows[1][2].endsWith(':'));

  const parsed = parseTableColumnWidths(srcRows[1]);
  assert.deepEqual(parsed, [80, 160, 560]);
  const explicitPct = computeColumnPercentages(srcRows, 3, srcRows[1]);
  assert.ok(Math.abs(explicitPct[0] - 10) < 1e-6);
  assert.ok(Math.abs(explicitPct[1] - 20) < 1e-6);
  assert.ok(Math.abs(explicitPct[2] - 70) < 1e-6);

  // 5. 切换对齐时保留已有列宽，不把分隔行重置回 3 个短横线
  assert.equal(setAlign(srcRows, 2, 'center'), true);
  assert.equal((srcRows[1][2].match(/-/g) || []).length, 70);
  assert.ok(srcRows[1][2].startsWith(':') && srcRows[1][2].endsWith(':'));
});

test('tabs.js 支持分栏状态同步、聚焦切换、关闭/提升分栏与会话恢复', async () => {
  const synced = [];
  const focused = [];
  const restoredSplits = [];
  const state = { path: '/docs/a.md' };
  let splitPath = '/docs/b.md';
  let promoted = false;
  const store = createMockStorage();

  const mgr = createTabsManager({
    state,
    view: { state: { doc: { toString: () => '' } } },
    shell: { syncTabs: (list) => synced.push(list) },
    samePath: (a, b) => !!a && !!b && String(a).toLowerCase() === String(b).toLowerCase(),
    settleCurrentDocument: async () => true,
    openDiskDoc: (r) => {
      state.path = r.path;
    },
    loadDoc: () => {},
    flash: () => {},
    storage: store,
    getStudio: () => ({
      readFile: async (p) => ({ path: p, content: '# ' + p, encoding: 'utf-8' }),
    }),
    getSplitPath: () => splitPath,
    onBeforeCloseSplit: async () => {
      splitPath = null;
      return true;
    },
    onPromoteSplit: async () => {
      promoted = true;
      state.path = splitPath;
      splitPath = null;
      return true;
    },
    onFocusPane: (pane) => focused.push(pane),
    onRestoreSplit: async (p) => {
      restoredSplits.push(p);
    },
  });

  mgr.documentTabs.push(
    { path: '/docs/a.md', editorState: null },
    { path: '/docs/b.md', editorState: null },
    { path: '/docs/c.md', editorState: null },
  );
  mgr.syncTabs();
  assert.deepEqual(synced.at(-1), [
    { path: '/docs/a.md', active: true, split: false },
    { path: '/docs/b.md', active: false, split: true },
    { path: '/docs/c.md', active: false, split: false },
  ]);

  // 点击当前主文件与分栏文件标签应分别聚焦左右两栏
  await mgr.openTab('/docs/a.md');
  await mgr.openTab('/docs/b.md');
  assert.deepEqual(focused, ['primary', 'split']);

  // 关闭 c.md 后再关闭主文件 a.md：剩余 b.md 正在分栏中，应直接提升为主文件
  await mgr.closeTab('/docs/c.md');
  await mgr.closeTab('/docs/a.md');
  assert.equal(promoted, true);
  assert.equal(state.path, '/docs/b.md');
  assert.equal(splitPath, null);

  // 关闭分栏标签时先触发 onBeforeCloseSplit，且不切换主文件
  state.path = '/docs/a.md';
  splitPath = '/docs/b.md';
  mgr.documentTabs.splice(
    0,
    mgr.documentTabs.length,
    { path: '/docs/a.md', editorState: null },
    { path: '/docs/b.md', editorState: null },
  );
  await mgr.closeTab('/docs/b.md');
  assert.equal(splitPath, null);
  assert.equal(state.path, '/docs/a.md');
  assert.deepEqual(mgr.documentTabs.map((t) => t.path), ['/docs/a.md']);

  // 会话持久化与恢复分栏路径
  splitPath = '/docs/b.md';
  mgr.ensureTab('/docs/b.md');
  await mgr.restoreSession();
  assert.deepEqual(restoredSplits, ['/docs/b.md']);
});

test('resolveSrc 支持按分栏独立的 baseOverride 解析不同目录的相对图片', () => {
  setDocBase('file:///C:/workspace/primary/');
  assert.equal(
    resolveSrc('assets/a.png'),
    'file:///C:/workspace/primary/assets/a.png',
  );
  assert.equal(
    resolveSrc('assets/b.png', 'file:///C:/workspace/other/'),
    'file:///C:/workspace/other/assets/b.png',
  );
  setDocBase(null);
});

test('Rust 端 theme_paths 的 THEME_IDS 与 theme-catalog.js 完全一致', () => {
  const libRs = fs.readFileSync(path.join(ROOT, 'src-tauri/src/lib.rs'), 'utf-8');
  for (const theme of THEMES) {
    assert.ok(
      libRs.includes(`"${theme.id}"`),
      `src-tauri/src/lib.rs THEME_IDS 缺少主题: ${theme.id}`,
    );
  }
});

test('markdown-render 过滤危险协议并对导出的链接与图片属性进行转义', () => {
  assert.equal(sanitizeExportUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeExportUrl('  JaVaScRiPt:alert(1)  '), '');
  assert.equal(sanitizeExportUrl('data:text/html,<script>alert(1)</script>', { allowDataImage: true }), '');
  assert.equal(
    sanitizeExportUrl('data:image/png;base64,iVBORw0KGgo=', { allowDataImage: true }),
    'data:image/png;base64,iVBORw0KGgo=',
  );

  const md = '[点我](javascript:alert(1)) 与 ![图](assets/a&b.png)';
  const html = renderMarkdown(md);
  assert.ok(!html.includes('javascript:'), '不应输出 javascript: 协议');
  assert.ok(html.includes('href="#"'));
  assert.ok(html.includes('src="assets/a&amp;b.png"'));
});

test('markdown.css 与 export/base.css 保证粗体包裹行内代码时保持代码颜色', () => {
  const mdCss = fs.readFileSync(path.join(ROOT, 'src', 'editor', 'styles', 'markdown.css'), 'utf8');
  const exportCss = fs.readFileSync(path.join(ROOT, 'src', 'editor', 'styles', 'export', 'base.css'), 'utf8');
  assert.match(mdCss, /\.cm-inline-code\s+\.cm-strong\s*\{[^}]*color:\s*inherit/);
  assert.match(exportCss, /code\s+strong[^{]*\{[^}]*color:\s*inherit/);
});

test('粗体包裹行内代码时装饰分层稳定且单字符选区不触发全局匹配高亮', () => {
  const setupSrc = fs.readFileSync(path.join(ROOT, 'src', 'editor', 'editor-setup.js'), 'utf8');
  assert.match(setupSrc, /highlightSelectionMatches\(\{\s*minSelectionLength:\s*2\s*\}\)/);

  const doc = '* **`agy-customizations`**：说明\n';
  const from = doc.indexOf('agy-customizations');
  const state = EditorState.create({
    doc,
    selection: { anchor: from, head: from + 1 },
    extensions: [
      markdown({ base: markdownLanguage }),
      highlightSelectionMatches({ minSelectionLength: 2 }),
      search({ top: true }),
      sourceModeField,
      blockViewportField,
      livePreview,
    ],
  });
  const { deco, outerDeco } = buildInline({ state, visibleRanges: [{ from: 0, to: doc.length }] });
  const spans = [];
  RangeSet.spans([deco, outerDeco], 0, doc.length, {
    span(f, t, active) {
      spans.push({ f, t, classes: active.map((d) => d.spec?.class).filter(Boolean) });
    },
    point() {},
  });
  const codeSpan = spans.find((s) => s.classes.includes('cm-inline-code'));
  assert.ok(codeSpan, '应存在行内代码装饰区间');
  assert.deepEqual(
    codeSpan.classes,
    ['cm-inline-code', 'cm-strong'],
    'cm-inline-code 必须稳定位于 cm-strong 内层，不能在同一区间交换嵌套顺序',
  );
  // highlightSelectionMatches + searchHighlighter + livePreview（Prec.low 与 Prec.lowest 两层）共 4 个装饰提供方
  assert.equal(state.facet(EditorView.decorations).length, 4);
});

test('Mermaid 交互查看器：viewBox 解析、超宽图保底可读缩放、定点缩放与平移边界', () => {
  assert.deepEqual(parseViewBox('0 0 1840.5 320'), { x: 0, y: 0, width: 1840.5, height: 320 });
  assert.deepEqual(parseViewBox('-8, -4, 600, 200'), { x: -8, y: -4, width: 600, height: 200 });
  assert.equal(parseViewBox('0 0 0 100'), null);
  assert.equal(parseViewBox('invalid'), null);

  // 普通小图：保持 100% 原始尺寸并居中
  const small = computeInitialMermaidLayout({ svgWidth: 400, svgHeight: 160, containerWidth: 720 });
  assert.equal(small.scale, 1);
  assert.equal(small.overflowX, false);
  assert.equal(small.tx, (720 - 400) / 2);

  // 略宽图：温和适应容器宽度
  const medium = computeInitialMermaidLayout({ svgWidth: 800, svgHeight: 240, containerWidth: 720 });
  assert.equal(medium.overflowX, false);
  assert.ok(medium.scale >= 0.78 && medium.scale < 1);

  // 超宽横向流程图：不压成芝麻字，按保底可读比例展示并从左端起排以供拖拽
  const wide = computeInitialMermaidLayout({ svgWidth: 2000, svgHeight: 320, containerWidth: 720 });
  assert.equal(wide.scale, 0.78);
  assert.equal(wide.overflowX, true);
  assert.equal(wide.tx, 16);
  assert.ok(wide.stageHeight >= Math.ceil(320 * 0.78));

  // 全屏适应窗口居中计算
  const fit = computeFitTransform({ svgWidth: 2000, svgHeight: 400, viewWidth: 1200, viewHeight: 800 });
  assert.ok(fit.scale > 0.5 && fit.scale < 0.65);
  assert.ok(Math.abs(fit.tx - (1200 - 2000 * fit.scale) / 2) < 1e-6);

  // 定点缩放：指针所在画布点在缩放后屏幕坐标保持不变
  const z = zoomAroundPoint({ scale: 1, tx: 100, ty: 50, nextScale: 2, originX: 300, originY: 150 });
  assert.equal(z.scale, 2);
  assert.equal(z.tx, -100);
  assert.equal(z.ty, -50);

  // 边界钳制：避免被拖丢出可视区
  const clamped = clampPan({
    tx: -99999,
    ty: 99999,
    scale: 1,
    svgWidth: 1000,
    svgHeight: 300,
    viewWidth: 700,
    viewHeight: 320,
  });
  assert.ok(clamped.tx > -1000 && clamped.tx < 0);
  assert.ok(clamped.ty < 320 && clamped.ty > 0);
});

test('createFsEntry 提交弹窗时先确认结果再关闭面板，并展示保存位置后自动打开新建文档', async () => {
  const makeEl = (tag) => {
    const el = {
      tagName: tag.toUpperCase(),
      id: '',
      className: '',
      textContent: '',
      value: '',
      type: '',
      placeholder: '',
      spellcheck: true,
      disabled: false,
      children: [],
      listeners: new Map(),
      append(...nodes) {
        this.children.push(...nodes);
      },
      appendChild(node) {
        this.children.push(node);
        return node;
      },
      setAttribute() {},
      addEventListener(evt, fn) {
        if (!this.listeners.has(evt)) this.listeners.set(evt, []);
        this.listeners.get(evt).push(fn);
      },
      trigger(evt, payload = {}) {
        for (const fn of this.listeners.get(evt) || []) fn({ preventDefault() {}, ...payload });
      },
      focus() {},
      select() {},
    };
    return el;
  };

  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  let sheetBody = null;
  let sheetOnClose = null;
  const createdCalls = [];
  const openedDocs = [];
  const flashes = [];
  let bumped = 0;

  globalThis.document = { createElement: makeEl };
  globalThis.window = {
    studio: {
      async createFsEntry(root, dir, name, directory) {
        createdCalls.push({ root, dir, name, directory });
        return `${dir}/${name}`;
      },
      async readFile(p) {
        return { path: p, content: '', encoding: 'utf-8' };
      },
    },
  };

  try {
    const ui = createFsOpsUI({
      state: { dir: '/notes', path: '/notes/old.md' },
      shell: { dir: '/notes', bumpFileTree: () => { bumped++; } },
      getPrimaryView: () => null,
      getSplitState: () => ({ path: null }),
      getSplitView: () => null,
      setDirty: () => {},
      syncWindowChrome: () => {},
      settleCurrentDocument: async () => true,
      settleSplitDocument: async () => true,
      closeSplit: async () => {},
      loadDoc: () => {},
      openDiskDoc: (r) => openedDocs.push(r),
      focusPane: () => {},
      recordJumpOrigin: () => {},
      remapDocumentTabs: () => {},
      removeDocumentTabsUnder: () => {},
      syncTabs: () => {},
      openSheet: (_title, render, opts) => {
        sheetBody = makeEl('div');
        sheetOnClose = opts?.onClose || null;
        render(sheetBody);
      },
      closeSettings: () => {
        const hook = sheetOnClose;
        sheetOnClose = null;
        hook?.();
      },
      flash: (msg) => flashes.push(msg),
    });

    const task = ui.createFsEntry('/notes', false);
    const findById = (node, id) => {
      if (!node) return null;
      if (node.id === id) return node;
      for (const child of node.children || []) {
        const hit = findById(child, id);
        if (hit) return hit;
      }
      return null;
    };
    const note = (sheetBody.children || []).find((c) => c.className === 'settings-note');
    assert.ok(note && note.textContent.includes('/notes'), '弹窗应提示目标保存目录');

    const input = findById(sheetBody, 'ask-text-value');
    const okBtn = findById(sheetBody, 'ask-text-ok');
    input.value = 'daily-note';
    okBtn.trigger('click');
    await task;

    assert.deepEqual(createdCalls, [{ root: '/notes', dir: '/notes', name: 'daily-note.md', directory: false }]);
    assert.equal(bumped, 1);
    assert.equal(openedDocs.length, 1);
    assert.equal(openedDocs[0].path, '/notes/daily-note.md');
    assert.ok(flashes.at(-1)?.includes('/notes/daily-note.md'), '创建成功后应提示保存路径');
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});

test('updater.js 使用 renderMarkdown 渲染更新说明而非纯文本 pre', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'platform', 'updater.js'), 'utf8');
  assert.match(src, /import\s+\{\s*renderMarkdown\s*\}\s+from\s+['"]\.\.\/editor\/markdown-render\.js['"]/);
  assert.match(src, /renderMarkdown\(notes\)/);
  const html = renderMarkdown('### 修复\n- 修复 `onClose` 覆盖问题');
  assert.match(html, /<h3[^>]*>修复<\/h3>/);
  assert.match(html, /<ul><li>修复 <code>onClose<\/code> 覆盖问题<\/li><\/ul>/);
});

test('selection-fit 扣除块外 border/上下 padding 并按软换行视觉行逐条裁剪全选高亮', () => {
  // 1. 引用/Callout 首尾行的 18px 块外 border 与 9px 内边距应从内容盒扣除
  const quoteFirst = lineVerticalBounds(
    { top: 100, bottom: 155 },
    { borderTopWidth: '18px', borderBottomWidth: '0px', paddingTop: '9px', paddingBottom: '0px' },
  );
  assert.deepEqual(quoteFirst, { top: 127, bottom: 155 });

  // 闭合代码围栏仅有 18px border、无正文高度，扣除后内容高为 0
  const closedFence = lineVerticalBounds(
    { top: 200, bottom: 218 },
    { borderTopWidth: '18px', borderBottomWidth: '0px', paddingTop: '0px', paddingBottom: '0px' },
  );
  assert.equal(closedFence.bottom - closedFence.top, 0);

  // 2. trimVertical 仅保留命中内容块的部分，纯落在块间留白里的选区直接丢弃
  const blocks = [
    { top: 127, bottom: 155, kind: 'line', bands: [] },
    { top: 210, bottom: 266, kind: 'line', bands: [] },
  ];
  const fullMarker = new RectangleMarker('cm-selectionBackground', 44, 100, 712, 200);
  const trimmed = trimVertical(fullMarker, blocks);
  assert.equal(trimmed.length, 2);
  assert.equal(trimmed[0].marker.top, 127);
  assert.equal(trimmed[0].marker.height, 28);
  assert.equal(trimmed[1].marker.top, 210);
  assert.equal(trimmed[1].marker.height, 56);

  const gapOnly = new RectangleMarker('cm-selectionBackground', 44, 160, 712, 30);
  assert.deepEqual(trimVertical(gapOnly, blocks), []);

  // 3. 软换行折成 3 行的块，全选时每条视觉行应各自按真实文字宽绘制且纵向无缝衔接
  const wrappedBlock = {
    top: 210,
    bottom: 294,
    kind: 'line',
    bands: [
      { top: 214, bottom: 234, left: 58, right: 620 },
      { top: 242, bottom: 262, left: 58, right: 480 },
      { top: 270, bottom: 290, left: 58, right: 300 },
    ],
  };
  const sides = { left: 44, right: 756 };
  const wholeLine = new RectangleMarker('cm-selectionBackground', 44, 210, 712, 84);
  const fitted = fitLine(wholeLine, wrappedBlock, sides);
  assert.equal(fitted.length, 3);
  assert.deepEqual(
    fitted.map((m) => ({ left: m.left, width: m.width, top: m.top, bottom: m.top + m.height })),
    [
      { left: 58, width: 562, top: 210, bottom: 238 },
      { left: 58, width: 422, top: 238, bottom: 266 },
      { left: 58, width: 242, top: 266, bottom: 294 },
    ],
  );

  // 4. 跨行选区中 between 紧接在首行 band[0].bottom (234) 处开始时，不向未选中的首行左半段渗漏
  const betweenAfterFirst = new RectangleMarker('cm-selectionBackground', 44, 234, 712, 36);
  const midOnly = fitLine(betweenAfterFirst, wrappedBlock, sides);
  assert.equal(midOnly.length, 1);
  assert.equal(midOnly[0].left, 58);
  assert.equal(midOnly[0].width, 422);
  assert.equal(midOnly[0].top, 238);
  assert.equal(midOnly[0].top + midOnly[0].height, 266);
});

test('wechat-html 转义字体双引号并保留表头对齐且反转义纯文本实体', () => {
  const raw = '<table><thead><tr><th style="text-align:center">居中</th></tr></thead></table><p>A &amp; B</p><pre><code>x</code></pre>';
  const { html, plain } = styleWeChatHtml(raw, { themeId: 'white' });
  // style="..." 内不应再出现未转义的双引号导致属性提前闭合
  assert.ok(!html.includes('"PingFang SC"'));
  assert.ok(!html.includes('"JetBrains Mono"'));
  assert.ok(html.includes('text-align:center'));
  assert.ok(!html.includes('text-align:center;padding:8px 10px;border:1px solid #d0d7de;background:#f6f8fa;color:#1f2328;font-weight:600;text-align:left;'));
  assert.ok(plain.includes('A & B') && !plain.includes('&amp;'));
});

test('markdown-render 保护 URL/公式不被强调破坏，并拦截 width CSS 注入与修复脚注锚点', () => {
  const md = '[link](https://example.com/a~b~c) ![x](a.png){width=100px;background:url(https://evil.com)} [^a&b]\n\n[^a&b]: note\n\n## C#';
  const html = renderMarkdown(md);
  assert.ok(html.includes('href="https://example.com/a~b~c"'), 'URL 内 ~ 不应变成 <sub>');
  assert.ok(!html.includes('background:url'), 'width 属性不得注入任意 CSS');
  assert.ok(html.includes('href="#fn-a&amp;b"') && !html.includes('a&amp;amp;b'), '脚注引用不应双重转义');
  assert.ok(html.includes('>C#</h2>'), '## C# 标题尾部 # 不应被误删');
});

test('draft-recovery 删除旧单条草稿不复活，单条超容不清空历史草稿', () => {
  const store = createMockStorage(500);
  store.setItem(DRAFT_KEY, JSON.stringify({ path: 'C:/notes/a.md', content: 'hello', updatedAt: 100 }));
  upsertDraftEntry({ path: 'C:/notes/a.md', content: 'hello', updatedAt: 100 }, store);
  upsertDraftEntry({ path: 'C:/notes/b.md', content: 'world', updatedAt: 200 }, store);
  removeDraftEntry('C:/notes/a.md', store);
  assert.equal(loadDraftList(store).some((it) => it.path === 'C:/notes/a.md'), false);
  // 写入一条远超 500 字符配额的超大草稿，原有 b.md 草稿应完好保留
  upsertDraftEntry({ path: 'C:/notes/huge.md', content: 'x'.repeat(2000), updatedAt: 300 }, store);
  assert.equal(loadDraftList(store).some((it) => it.path === 'C:/notes/b.md'), true);
});

test('outline.js 跳过 YAML Front Matter、保留 C# 并校验围栏闭合长度', () => {
  const doc = [
    '---',
    'title: My Doc',
    '---',
    '## C# 笔记',
    '````md',
    '```',
    '# 代码块内的注释不是标题',
    '````',
    '### 正文小节',
  ].join('\n');
  const st = EditorState.create({ doc });
  const items = buildOutline(st);
  assert.deepEqual(
    items.map((x) => ({ level: x.level, text: x.text })),
    [
      { level: 2, text: 'C# 笔记' },
      { level: 3, text: '正文小节' },
    ],
  );
});

test('text-export 正确转义 LaTeX 反斜杠、RTF Emoji 代理对与 EPUB 自闭合标签', () => {
  const tex = markdownToLatex('路径 C:\\Users\\test');
  assert.ok(tex.includes('\\textbackslash{}') && !tex.includes('\\textbackslash\\{\\}'));
  const rtf = markdownToRtf('你好 😀');
  // UTF-16 代理对均在有符号 16 位范围内（-32768..32767）
  const nums = [...rtf.matchAll(/\\u(-?\d+)\?/g)].map((m) => Number(m[1]));
  assert.ok(nums.length >= 4 && nums.every((n) => n >= -32768 && n <= 32767));
  const epub = markdownToEpub('第一行\n\n---\n\n![img](a.png)', '测试');
  const epubText = Buffer.from(epub).toString('utf8');
  assert.ok(epubText.includes('<hr/>') && epubText.includes('nav.xhtml') && !epubText.includes('markline'));
});

test('paste-code 语言优先级不把 JS/Rust/Java 错标为 Python', () => {
  assert.equal(detectCode("import foo from 'bar';\nconst x = 1;\nconsole.log(x);")?.lang, 'javascript');
  assert.equal(detectCode('fn main() {\n  let mut x = 1;\n  println!("{}", x);\n}')?.lang, 'rust');
  assert.equal(detectCode('public class App {\n  public static void main(String[] args) {}\n}')?.lang, 'java');
});

test('pairing.js 允许整块删除代码块，且删除中间空标题不拼接上下两行', () => {
  const codeDoc = 'before\n```js\nconst a = 1;\n```\nafter';
  const blockFrom = codeDoc.indexOf('```js');
  const blockTo = codeDoc.indexOf('\nafter');
  const st = EditorState.create({ doc: codeDoc, extensions: [fenceDeletionGuard] });
  const tr = st.update({ changes: { from: blockFrom, to: blockTo, insert: '' } });
  assert.equal(tr.state.doc.toString(), 'before\n\nafter');

  const headingDoc = 'hello\n## \nworld';
  let cur = EditorState.create({ doc: headingDoc, selection: { anchor: headingDoc.indexOf('## ') + 3 } });
  const fakeView = {
    get state() { return cur; },
    dispatch(spec) { cur = cur.update(spec).state; },
  };
  assert.equal(exitHeadingOnBackspace(fakeView), true);
  assert.equal(cur.doc.toString(), 'hello\nworld');
});

test('editor-formatting 支持斜体与行内代码再次触发取消，且不误拆粗体', () => {
  let cur = EditorState.create({ doc: '*hello*', selection: { anchor: 1, head: 6 } });
  const fakeView = {
    get state() { return cur; },
    dispatch(spec) { cur = cur.update(spec).state; },
    focus() {},
  };
  const fmt = createEditorFormatting({ getActiveView: () => fakeView });
  fmt.wrap('*');
  assert.equal(cur.doc.toString(), 'hello');

  cur = EditorState.create({ doc: '`code`', selection: { anchor: 1, head: 5 } });
  fmt.wrap('`');
  assert.equal(cur.doc.toString(), 'code');

  // 粗体 **bold** 上触发斜体应包裹为 ***bold***，而不是把粗体拆成 *bold*
  cur = EditorState.create({ doc: '**bold**', selection: { anchor: 2, head: 6 } });
  fmt.wrap('*');
  assert.equal(cur.doc.toString(), '***bold***');
});

test('分键草稿存储：元数据索引与正文独立分键存放，不再整包序列化全部草稿', () => {
  const store = createMockStorage();
  upsertDraftEntry({ path: 'C:/docs/one.md', content: '第一篇正文', updatedAt: 100 }, store);
  upsertDraftEntry({ path: 'C:/docs/two.md', content: '第二篇正文', updatedAt: 200 }, store);
  const rawIndex = store.getItem(DRAFT_INDEX_KEY);
  assert.ok(rawIndex && !rawIndex.includes('第一篇正文') && !rawIndex.includes('第二篇正文'));
  assert.equal(store.getItem(draftBodyKey('file:c:/docs/one.md')), '第一篇正文');
  assert.equal(store.getItem(draftBodyKey('file:c:/docs/two.md')), '第二篇正文');
  assert.equal(loadDraftList(store).length, 2);
});

test('共享 Markdown AST 与多格式导出对齐：表格/合并列表/DOCX 富文本/HTML details 与 span style', () => {
  const md = [
    '# 主标题',
    '',
    '1. 第一项',
    '2. 第二项',
    '',
    '| 名称 | 值 |',
    '| --- | ---: |',
    '| **粗体** | `code` |',
    '',
    '<center>居中</center>',
    '<span style="color:#c0392b;position:fixed">红字</span>',
    '',
    '<details>',
    '<summary>展开查看</summary>',
    '内部说明',
    '</details>',
  ].join('\n');

  const blocks = parseMarkdownBlocks(md);
  assert.ok(blocks.some((b) => b.type === 'list' && b.ordered && b.items.length === 2));
  assert.ok(blocks.some((b) => b.type === 'table' && b.rows.length === 1));
  assert.ok(blocks.some((b) => b.type === 'details' && b.summary === '展开查看'));

  const html = renderMarkdown(md);
  assert.ok(html.includes('<details><summary>展开查看</summary>'));
  assert.ok(html.includes('<div style="text-align:center">居中</div>'));
  assert.ok(/color:\s*#c0392b/i.test(html) && !html.includes('position:fixed'));

  const tex = markdownToLatex(md);
  assert.equal((tex.match(/\\begin\{enumerate\}/g) || []).length, 1, '连续有序列表应合并为单个 enumerate');
  assert.ok(tex.includes('\\begin{tabular}'));

  const docxXml = Buffer.from(markdownToDocx(md)).toString('utf8');
  assert.ok(docxXml.includes('<w:tbl>') && docxXml.includes('<w:b/>'));
});

test('tabs.js 缓存的 EditorState 按 LRU 上限自动淘汰旧标签状态，防止内存无限增长', () => {
  const state = { path: 'C:/t/0.md' };
  let curViewState = EditorState.create({ doc: 'doc-0' });
  const view = { get state() { return curViewState; } };
  const shell = { syncTabs() {} };
  const samePath = (a, b) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
  const mgr = createTabsManager({
    state,
    view,
    shell,
    samePath,
    settleCurrentDocument: async () => true,
    openDiskDoc() {},
    loadDoc() {},
    flash() {},
    storage: createMockStorage(),
  });
  for (let i = 0; i < 12; i++) {
    state.path = `C:/t/${i}.md`;
    curViewState = EditorState.create({ doc: `doc-${i}` });
    mgr.snapshotDocumentTab(state.path);
  }
  const cachedCount = mgr.documentTabs.filter((t) => t.editorState).length;
  assert.equal(mgr.documentTabs.length, 12);
  assert.ok(cachedCount <= 8, `缓存的 EditorState 不应超过上限 8，实际为 ${cachedCount}`);
  assert.ok(mgr.documentTabs[11].editorState, '最近访问的标签应保留状态');
  assert.equal(mgr.documentTabs[0].editorState, null, '最久未访问的标签状态应被释放');
});

test('i18n 中英双语词条键集合完全对齐', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'i18n.js'), 'utf8');
  const zhBlock = /const zhCN = \{([\s\S]*?)\n\};/.exec(src)?.[1] || '';
  const enBlock = /const en = \{([\s\S]*?)\n\};/.exec(src)?.[1] || '';
  const extractKeys = (block) => new Set([...block.matchAll(/^\s*"([^"]+)":/gm)].map((m) => m[1]));
  const zhKeys = extractKeys(zhBlock);
  const enKeys = extractKeys(enBlock);
  const missingInEn = [...zhKeys].filter((k) => !enKeys.has(k));
  const missingInZh = [...enKeys].filter((k) => !zhKeys.has(k));
  assert.deepEqual(missingInEn, [], `en 缺少词条: ${missingInEn.join(', ')}`);
  assert.deepEqual(missingInZh, [], `zhCN 缺少词条: ${missingInZh.join(', ')}`);
});
