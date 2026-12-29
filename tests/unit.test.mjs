import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAst } from 'rollup/parseAst';

import { Language } from '@codemirror/language';
import { Compartment, EditorState, RangeSet, StateEffect } from '@codemirror/state';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { EditorView, RectangleMarker } from '@codemirror/view';
import { highlightSelectionMatches, search, SearchQuery } from '@codemirror/search';
import { htmlToMarkdown, decodeHtmlEntities } from '../src/editor/html-to-markdown.js';
import { countSearchMatches, formatMatchCount } from '../src/editor/search-panel.js';
import {
  buildAddGroupChange,
  buildAddTaskChange,
  buildDeleteTaskChange,
  buildEditTaskTextChange,
  buildToggleTaskChange,
  extractTaskLineTags,
  filterTaskGroups,
  formatTaskInlineHtml,
  parseDocumentTasks,
  parseTaskLine,
} from '../src/editor/task-model.js';
import {
  EXPORT_HOOKS_ENABLED_KEY,
  EXPORT_PRESETS_KEY,
  PANDOC_PATH_KEY,
} from '../src/editor/storage-keys.js';
import {
  buildExportVars,
  deleteExportPreset,
  interpolateTemplate,
  isPandocDropImportablePath,
  isPandocImportablePath,
  loadExportPresets,
  markPresetHooksTrusted,
  normalizeExportPreset,
  resolvePresetOutputPath,
  sanitizeImportedPresetsJson,
  splitCliArgs,
  upsertExportPreset,
} from '../src/editor/export-presets.js';
import {
  computeRelativeDocPath,
  filterAnchorCandidates,
  filterDocCandidates,
  matchLinkTrigger,
  resolveLocalLinkTarget,
} from '../src/editor/link-complete.js';
import {
  TREE_VIEW_KEY,
  TREE_VIEW_MODES,
  canDropIntoDir,
  fileSnippet,
  sortTreeEntries,
} from '../src/components/file-tree-utils.js';
import {
  extractMarkdownImageRefs,
  findUnusedImageEntries,
  formatByteSize,
  openUnusedImagesModal,
} from '../src/editor/image-cleanup.js';
import {
  buildDiagnosticClipboardText,
  buildGitHubIssueUrl,
  formatEnvironmentBlock,
  sanitizeFeedbackLogs,
} from '../src/editor/feedback.js';
import {
  applyImageCaptionsToHtml,
  clampContentPct,
  isMeaningfulImageCaption,
  legacyContentPxToPct,
  updateImageAttrs,
} from '../src/editor/extrasText.js';
import {
  applyMermaidThemeConfig,
  buildMermaidThemeConfig,
  resolveMermaidThemeConfigFromCss,
} from '../src/editor/mermaid-theme.js';
import { fitLine, lineVerticalBounds, trimVertical } from '../src/editor/selection-fit.js';
import { createFsOpsUI } from '../src/editor/fs-ops-ui.js';
import { THEMES, DARK_THEME_IDS } from '../src/editor/theme-catalog.js';
import {
  colorToHexInput,
  deriveCompanionTokens,
  escapeStyleTagCss,
  isColorDark,
  isValidCustomThemeId,
  normalizeModeBg,
  parseCssVars,
  parseCustomThemeCss,
  rewriteBaseThemeCssForId,
  serializeCustomThemeCss,
  slugifyThemeId,
  validateImportedThemeCss,
} from '../src/editor/custom-theme.js';
import { CUSTOM_THEMES_KEY, THEME_REGISTRY_URL_KEY } from '../src/editor/storage-keys.js';
import {
  DEFAULT_THEME_REGISTRY_URLS,
  buildRegistryCandidateUrls,
  buildThemeCssCandidateUrls,
  compareSemver,
  filterRegistryThemes,
  formatDownloadCount,
  getInstalledThemeStatus,
  isSafeCssRelPath,
  normalizeRegistryBaseUrl,
  normalizeRegistryPayload,
  prepareRegistryCssForInstall,
} from '../src/editor/theme-registry.js';
import {
  clampPan,
  computeFitTransform,
  computeInitialMermaidLayout,
  parseViewBox,
  zoomAroundPoint,
} from '../src/editor/widgets/mermaid-viewer.js';
import { buildInline, blockDecorations, blockDecorationStats, blockViewportField, computeFocusRange, livePreview, sourceModeField } from '../src/editor/live-preview.js';
import { shouldExpandTableSource } from '../src/editor/block-decorations.js';
import { computeMeasureMax, stepPageWidth } from '../src/editor/theme.js';
import { getCodeFences } from '../src/editor/code-fences.js';
import { slugify } from '../src/editor/slugify.js';
import { canonicalLanguage, codeLanguages, languageCatalog } from '../src/editor/code-languages.js';
import { filterLanguageCatalog } from '../src/editor/lang-menu.js';
import { findFootnoteRefPos } from '../src/editor/rich-widgets.js';
import {
  MIN_COL_WIDTH,
  buildTableMarkdown,
  cloneTableRows,
  insertTableRow,
  insertTableCol,
  deleteTableRow,
  deleteTableCol,
  sortTableRows,
  moveTableRow,
  moveTableCol,
  clearTableCells,
  computeColumnPercentages,
  computeTableColumnLayout,
  computeTableMinWidth,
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
  setTableColumnWidth,
  setTableColumnWidths,
  tsvToMarkdownTable,
  visualToSourceRow,
} from '../src/editor/table-model.js';
import {
  isTableDelimiterRow,
  isTableRow,
  scanTables,
  splitTableRow,
} from '../src/editor/rich-doc.js';
import {
  clearTableSelection,
  getActiveTableSelection,
  getTableSelection,
  paintTableSelection,
  selectedCols,
  selectedRows,
  setTableSelection,
  tableSelectionBounds,
} from '../src/editor/table-selection.js';
import {
  buildCellInlineRanges,
  cancelCellEditor,
  commitCellEditor,
  editTable,
  formatTable,
  mapVisibleOffsetToRaw,
  openCellEditor,
  tableCursorAt,
  toggleCellWrapString,
  wrapCellLinkString,
} from '../src/editor/table-edit.js';
import { TableWidget } from '../src/editor/widgets/table-widget.js';
import { DetailsWidget, HrWidget, PageBreakWidget, TaskWidget, TocWidget } from '../src/editor/widgets/basic-widgets.js';
import { FenceChipWidget, FenceLangWidget } from '../src/editor/widgets/fence-widget.js';
import { ImageWidget, computeImageDoubleClickZoom, openImageLightbox } from '../src/editor/widgets/image-widget.js';
import { ensureCodeLanguageLoaded, highlightCodeHtml, preloadCodeLanguages } from '../src/editor/code-highlight-html.js';
import { codeHorizontalScroll, groupCodeBodyLines, resolveHorizontalWheelDelta } from '../src/editor/code-scroll.js';
import { FootnoteDefWidget, FrontMatterWidget, MermaidWidget, computeFrontMatterFieldUpdate } from '../src/editor/rich-widgets.js';
import { extractMarkdownTags, filterTagEntries, isValidTagToken } from '../src/editor/knowledge-graph.js';
import { createEditorContext } from '../src/editor/editor-context.js';
import {
  EMOJI_LIST,
  SLASH_COMMANDS,
  computeHeadingFoldLines,
  computeWordGoalProgress,
  countParagraphs,
  matchExactEmojiShortcode,
  matchQuickTrigger,
  panguSpacing,
  parseStandaloneHtmlImage,
  resolveImageFolder,
  sanitizeInlineStyle,
  scanDetailsBlocks,
  scanStyledInlineHtml,
  computeBlockWindow,
  filterPaletteCommands,
  shouldRefreshBlockWindow,
  updateHtmlImageAttrs,
  updateImageWidthAttr,
} from '../src/editor/extrasText.js';
import { createImageOps } from '../src/editor/image-ops.js';
import { QUICK_BAR_VISIBLE_KEY, SETTINGS_KEYS } from '../src/editor/storage-keys.js';
import { computeTabDropTarget, computeTabScrollState, computeTabScrollStep } from '../src/components/tab-drag-utils.js';
import {
  clampFontSize,
  createJumpHistory,
  stepFontSize,
} from '../src/editor/jump-history.js';
import { extractThemeTokens, renderWeChatHtml, styleWeChatHtml } from '../src/editor/wechat-html.js';
import { renderMarkdown, sanitizeExportUrl } from '../src/editor/markdown-render.js';
import { createTabsManager } from '../src/editor/tabs.js';
import { createFileIO, detachLanguageSkipped } from '../src/editor/file-io.js';
import { createMarkdownExtension } from '../src/editor/editor-setup.js';
import {
  captureModeSwitchAnchor,
  computeTableExitPos,
  tableSourceLineToVisualRow,
  tableVisualRowToSourceLine,
} from '../src/editor/command-runner.js';
import { resolveSrc, setDocBase } from '../src/editor/widgets.js';
import {
  clearAllDraftEntries,
  draftIdForPath,
  draftPreviewText,
  loadDraftList,
  removeDraftEntry,
  upsertDraftEntry,
} from '../src/editor/draft-recovery.js';
import { createDraftUI } from '../src/editor/draft-ui.js';
import { detectDocFormat, serializeForDisk, withTrailingBlank } from '../src/editor/doc-format.js';
import { countNonWhitespace, countWords } from '../src/editor/status-bar-sync.js';
import { ensureKatex, plainInline, renderTex } from '../src/editor/inline-text.js';
import { computeExportBaseName, escapeXml } from '../src/editor/markdown-source.js';
import { createQuickOpen } from '../src/editor/quick-open.js';
import { createCommandRunner } from '../src/editor/command-runner.js';
import { renderSelectionForClipboard, resolveImageForClipboard } from '../src/editor/clipboard.js';
import {
  computeCodeFenceFoldRange,
  computeHeadingFoldRange,
  foldAllHeadings,
  foldCurrentHeading,
  headingFoldExtension,
  toggleCodeFenceFold,
  unfoldAllHeadings,
  unfoldCurrentHeading,
} from '../src/editor/heading-fold.js';
import { foldedRanges } from '@codemirror/language';
import { DRAFT_INDEX_KEY, DRAFT_KEY } from '../src/editor/storage-keys.js';
import { draftBodyKey } from '../src/editor/draft-recovery.js';
import { parseMarkdownBlocks } from '../src/editor/markdown-blocks.js';
import {
  markdownToDocx,
  markdownToDocxAsync,
  parseImageDimensions,
  resolveLocalDocxImagePath,
} from '../src/editor/docx-export.js';
import { computeSnapshotDiff, createVersionHistoryUI } from '../src/editor/version-history-ui.js';
import { ACCEL, declaredShortcuts, normAccel, shortcutGroups } from '../src/editor/shortcuts.js';
import { applyHeadingNumbersToHtml, buildOutline, computeHeadingNumbers } from '../src/editor/outline.js';
import { createOutlineSync } from '../src/editor/outline-sync.js';
import { buildPaletteCommands, createMenus, makeActionMenu } from '../src/editor/menu-config.js';
import {
  formatLogRecord,
  getRecentLogs,
  logError,
  resetLogStateForTest,
  sanitizeLogContext,
} from '../src/editor/logger.js';
import { markdownToEpub, markdownToLatex, markdownToRtf } from '../src/editor/text-export.js';
import { detectCode } from '../src/editor/paste-code.js';
import {
  applyCalloutLines,
  applyInlineColorRange,
  createEditorFormatting,
} from '../src/editor/editor-formatting.js';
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
  moveLinesVertical,
  normalizeEmptyTaskListInput,
  outdentLength,
  outdentSoftTabOnBackspace,
  softNewline,
  tabOutOfPair,
  toggleTaskCheckbox,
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

test('src 目录下全部 JS 与 Vue 脚本无未声明标识符（防 ReferenceError 回归）', () => {
  const GLOBALS = new Set([
    'window', 'document', 'navigator', 'location', 'localStorage', 'sessionStorage', 'console',
    'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame',
    'cancelAnimationFrame', 'queueMicrotask', 'URL', 'Blob', 'File', 'FileReader', 'TextEncoder',
    'TextDecoder', 'ClipboardItem', 'ClipboardEvent', 'DataTransfer', 'Event', 'MouseEvent',
    'KeyboardEvent', 'CustomEvent', 'MutationObserver', 'ResizeObserver', 'IntersectionObserver',
    'Element', 'HTMLElement', 'HTMLInputElement', 'HTMLSelectElement', 'HTMLTextAreaElement',
    'Node', 'getComputedStyle', 'alert', 'confirm', 'prompt', 'btoa', 'atob', 'fetch',
    'AbortController', 'performance', 'crypto', 'Intl', 'Object', 'Array', 'String', 'Number',
    'Boolean', 'Symbol', 'BigInt', 'Math', 'Date', 'RegExp', 'Error', 'TypeError', 'RangeError',
    'SyntaxError', 'Map', 'Set', 'WeakMap', 'WeakSet', 'Promise', 'JSON', 'Reflect', 'Proxy',
    'Uint8Array', 'Uint16Array', 'Uint32Array', 'Int8Array', 'Int16Array', 'Int32Array',
    'Float32Array', 'Float64Array', 'ArrayBuffer', 'DataView', 'isNaN', 'isFinite', 'parseInt',
    'parseFloat', 'encodeURIComponent', 'decodeURIComponent', 'encodeURI', 'decodeURI',
    'undefined', 'NaN', 'Infinity', 'globalThis', 'arguments', 'defineProps', 'defineEmits',
    'defineExpose', 'withDefaults', 'URLSearchParams', 'structuredClone', 'Image', 'Audio',
    'DOMParser', 'XMLSerializer',
  ]);
  const walk = (dir, out = []) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(p, out);
      else if (ent.name.endsWith('.js') || ent.name.endsWith('.vue')) out.push(p);
    }
    return out;
  };
  const collectPat = (pat, set) => {
    if (!pat) return;
    if (pat.type === 'Identifier') set.add(pat.name);
    else if (pat.type === 'AssignmentPattern') collectPat(pat.left, set);
    else if (pat.type === 'RestElement') collectPat(pat.argument, set);
    else if (pat.type === 'ArrayPattern') pat.elements.forEach((e) => collectPat(e, set));
    else if (pat.type === 'ObjectPattern') pat.properties.forEach((p) => collectPat(p.type === 'RestElement' ? p.argument : p.value, set));
  };
  const allIssues = [];
  for (const file of walk(path.join(ROOT, 'src'))) {
    const raw = fs.readFileSync(file, 'utf8');
    const code = file.endsWith('.vue') ? (/<script\b[^>]*>([\s\S]*?)<\/script>/.exec(raw)?.[1] || '') : raw;
    if (!code.trim()) continue;
    const ast = parseAst(code);
    const hoist = (node, scope) => {
      if (!node || typeof node !== 'object') return;
      if ((node.type === 'FunctionDeclaration' || node.type === 'ClassDeclaration') && node.id) scope.add(node.id.name);
      if (node.type === 'VariableDeclaration') node.declarations.forEach((d) => collectPat(d.id, scope));
      if (node.type === 'ImportDeclaration') node.specifiers.forEach((s) => scope.add(s.local.name));
      if ((node.type === 'ExportNamedDeclaration' || node.type === 'ExportDefaultDeclaration') && node.declaration) hoist(node.declaration, scope);
    };
    const isDecl = (name, scopes) => GLOBALS.has(name) || scopes.some((s) => s.has(name));
    const visitDefaults = (pat, scopes) => {
      if (!pat) return;
      if (pat.type === 'AssignmentPattern') { visitDefaults(pat.left, scopes); visit(pat.right, scopes); }
      else if (pat.type === 'RestElement') visitDefaults(pat.argument, scopes);
      else if (pat.type === 'ArrayPattern') pat.elements.forEach((e) => visitDefaults(e, scopes));
      else if (pat.type === 'ObjectPattern') pat.properties.forEach((p) => { if (p.computed) visit(p.key, scopes); visitDefaults(p.type === 'RestElement' ? p.argument : p.value, scopes); });
    };
    const checkBlock = (stmts, parent) => {
      const sc = new Set();
      stmts.forEach((st) => hoist(st, sc));
      const next = [...parent, sc];
      stmts.forEach((st) => visit(st, next));
    };
    const visit = (node, scopes) => {
      if (!node || typeof node !== 'object') return;
      switch (node.type) {
        case 'Program':
        case 'BlockStatement': checkBlock(node.body, scopes); return;
        case 'FunctionDeclaration':
        case 'FunctionExpression':
        case 'ArrowFunctionExpression': {
          const sc = new Set();
          if (node.id) sc.add(node.id.name);
          node.params.forEach((p) => { visitDefaults(p, [...scopes, sc]); collectPat(p, sc); });
          const next = [...scopes, sc];
          if (node.body.type === 'BlockStatement') checkBlock(node.body.body, next);
          else visit(node.body, next);
          return;
        }
        case 'ClassDeclaration':
        case 'ClassExpression': {
          const sc = new Set();
          if (node.id) sc.add(node.id.name);
          const next = [...scopes, sc];
          if (node.superClass) visit(node.superClass, next);
          for (const el of node.body.body) { if (el.computed) visit(el.key, next); if (el.value) visit(el.value, next); }
          return;
        }
        case 'CatchClause': {
          const sc = new Set();
          if (node.param) collectPat(node.param, sc);
          checkBlock(node.body.body, [...scopes, sc]);
          return;
        }
        case 'ForStatement': {
          const sc = new Set();
          if (node.init) { hoist(node.init, sc); visit(node.init, [...scopes, sc]); }
          const next = [...scopes, sc];
          visit(node.test, next); visit(node.update, next); visit(node.body, next);
          return;
        }
        case 'ForInStatement':
        case 'ForOfStatement': {
          const sc = new Set();
          if (node.left.type === 'VariableDeclaration') hoist(node.left, sc);
          else visit(node.left, scopes);
          const next = [...scopes, sc];
          visit(node.right, next); visit(node.body, next);
          return;
        }
        case 'SwitchStatement': {
          visit(node.discriminant, scopes);
          const sc = new Set();
          node.cases.forEach((c) => c.consequent.forEach((st) => hoist(st, sc)));
          const next = [...scopes, sc];
          node.cases.forEach((c) => { visit(c.test, next); c.consequent.forEach((st) => visit(st, next)); });
          return;
        }
        case 'VariableDeclarator': visit(node.init, scopes); return;
        case 'ImportDeclaration':
        case 'ExportAllDeclaration':
        case 'BreakStatement':
        case 'ContinueStatement':
        case 'MetaProperty': return;
        case 'ExportNamedDeclaration':
          if (node.declaration) visit(node.declaration, scopes);
          else if (!node.source) node.specifiers.forEach((sp) => { if (!isDecl(sp.local.name, scopes)) allIssues.push(`${path.relative(ROOT, file)}:${sp.local.name}`); });
          return;
        case 'MemberExpression': visit(node.object, scopes); if (node.computed) visit(node.property, scopes); return;
        case 'Property':
        case 'MethodDefinition': if (node.computed) visit(node.key, scopes); visit(node.value, scopes); return;
        case 'LabeledStatement': visit(node.body, scopes); return;
        case 'UnaryExpression': if (node.operator === 'typeof' && node.argument.type === 'Identifier') return; visit(node.argument, scopes); return;
        case 'Identifier':
          if (!isDecl(node.name, scopes)) allIssues.push(`${path.relative(ROOT, file)}:${node.name}`);
          return;
        default:
          for (const k of Object.keys(node)) {
            if (k === 'start' || k === 'end') continue;
            const v = node[k];
            if (Array.isArray(v)) v.forEach((c) => visit(c, scopes));
            else if (v && typeof v === 'object' && v.type) visit(v, scopes);
          }
      }
    };
    visit(ast, []);
  }
  assert.deepEqual(allIssues, [], `发现未声明标识符: ${allIssues.join(', ')}`);
});

/* ---------------- 表格全链路单元测试（解析 / 数据模型 / 选区 / 就地编辑 / Widget / 右键菜单 / 导出） ---------------- */

test('表格解析 rich-doc：转义竖线、行内代码竖线、省略外侧管道、跳过代码块与空行容错', () => {
  // splitTableRow 跳过转义竖线 \| 与反引号内竖线，精确保留源码偏移
  const line = '| `a|b` | ``c|d`` | x\\|y | 普通 |';
  const cells = splitTableRow(line, 100);
  assert.equal(cells.length, 4);
  assert.deepEqual(
    cells.map((c) => ({ text: c.text, raw: c.raw })),
    [
      { text: '`a|b`', raw: '`a|b`' },
      { text: '``c|d``', raw: '``c|d``' },
      { text: 'x|y', raw: 'x\\|y' },
      { text: '普通', raw: '普通' },
    ],
  );
  for (const c of cells) {
    assert.equal(line.slice(c.from - 100, c.to - 100), c.raw);
  }

  // 省略行首/行尾管道符的宽松表格行
  const loose = splitTableRow('col1 | col2 | col3');
  assert.deepEqual(loose.map((c) => c.text), ['col1', 'col2', 'col3']);

  // 分隔行校验
  assert.equal(isTableDelimiterRow('| :--- | :---: | ---: |', 3), true);
  assert.equal(isTableDelimiterRow('| --- | --- |', 3), false);
  assert.equal(isTableDelimiterRow('| abc | --- |', 2), false);

  // 非表格行排除（引用、标题、围栏、列表、空行）
  assert.equal(isTableRow('', 2), false);
  assert.equal(isTableRow('> a | b', 2), false);
  assert.equal(isTableRow('## a | b', 2), false);
  assert.equal(isTableRow('```a | b', 2), false);
  assert.equal(isTableRow('- a | b', 2), false);
  assert.equal(isTableRow('a | b', 2), true);
  assert.equal(isTableRow('a | b', 3), false);

  // scanTables 跳过文首 Front Matter 与围栏代码块，保留对齐方式、补齐短行并容错单个空行
  const md = [
    '---',
    'title: demo',
    '---',
    '```md',
    '| 假表头 | 假列 |',
    '| --- | --- |',
    '| 1 | 2 |',
    '```',
    '',
    'A | B | C',
    ':--- | :---: | ---:',
    '| 1 | 2 |',
    '',
    '3 | 4 | 5',
  ].join('\n');
  const doc = EditorState.create({ doc: md }).doc;
  const tables = scanTables(doc);
  assert.equal(tables.length, 1);
  assert.equal(tables[0].startLine, 10);
  assert.equal(tables[0].endLine, 14);
  assert.equal(tables[0].cols, 3);
  assert.deepEqual(tables[0].aligns, ['', 'center', 'right']);
  assert.equal(tables[0].rows.length, 3); // 表头 + 2 数据行
  assert.deepEqual(tables[0].rows[1].cells.map((c) => c.text), ['1', '2', '']); // 短行补齐
  assert.deepEqual(tables[0].rows[2].cells.map((c) => c.text), ['3', '4', '5']);
  // 同一 doc 命中 WeakMap 缓存
  assert.equal(scanTables(doc), tables);
});

test('table-model 全量数据操作：行列增删、边界保护、排序、单行列移动与粘贴自动扩展', () => {
  // buildTableMarkdown 钳制范围与非法值兜底
  const minTbl = buildTableMarkdown(0, 1);
  assert.equal(minTbl.trim().split('\n').length, 3); // 1 表头 + 1 分隔 + 1 数据行
  const maxTbl = buildTableMarkdown(99, 99);
  assert.equal(maxTbl.trim().split('\n').length, 31); // 1 表头 + 1 分隔 + 29 数据行
  assert.equal(splitTableRow(maxTbl.split('\n')[0]).length, 20);
  const nanTbl = buildTableMarkdown('abc', NaN);
  assert.equal(nanTbl.trim().split('\n').length, 3);

  assert.equal(visualToSourceRow(0), 0);
  assert.equal(visualToSourceRow(1), 2);
  assert.equal(visualToSourceRow(3), 4);

  const base = [
    ['名称', '分值'],
    ['---', '---'],
    ['条目10', '10'],
    ['条目2', '2'],
    ['条目1', '1'],
  ];
  const rows = cloneTableRows(base);
  assert.notEqual(rows, base);
  assert.notEqual(rows[0], base[0]);

  // 升序 / 降序自然数字排序（不打乱表头和分隔行）
  sortTableRows(rows, 1, false);
  assert.deepEqual(rows.slice(2).map((r) => r[1]), ['1', '2', '10']);
  sortTableRows(rows, 1, true);
  assert.deepEqual(rows.slice(2).map((r) => r[1]), ['10', '2', '1']);
  assert.deepEqual(rows[0], ['名称', '分值']);

  // 单行移动：表头不可移动，数据行边界受保护
  assert.equal(moveTableRow(rows, 0, 1), false);
  assert.equal(moveTableRow(rows, 1, -1), false);
  assert.equal(moveTableRow(rows, 3, 1), false);
  assert.equal(moveTableRow(rows, 1, 1), true);
  assert.deepEqual(rows.slice(2).map((r) => r[1]), ['2', '10', '1']);

  // 单列移动与插列
  assert.equal(moveTableCol(rows, 0, -1), false);
  assert.equal(moveTableCol(rows, 0, 1), true);
  assert.deepEqual(rows[0], ['分值', '名称']);
  insertTableCol(rows, 0);
  assert.equal(rows[0].length, 3);
  assert.equal(rows[1][1], '---');

  // 删除表头行时提升首条数据行；仅剩表头+分隔行时拒绝删除
  const tiny = [
    ['H1', 'H2'],
    ['---', '---'],
    ['R1', 'R2'],
  ];
  deleteTableRow(tiny, 0);
  assert.deepEqual(tiny, [
    ['R1', 'R2'],
    ['---', '---'],
  ]);
  assert.equal(deleteTableRow(tiny, 0), false);
  assert.equal(deleteTableRow(tiny, 1), false);

  // 仅剩 1 列时拒绝删列
  deleteTableCol(tiny, 1);
  assert.equal(tiny[0].length, 1);
  assert.equal(deleteTableCol(tiny, 0), false);

  // 单列设宽
  const wRows = [
    ['A', 'B'],
    [':---:', '---'],
    ['1', '2'],
  ];
  assert.equal(setTableColumnWidth(wRows, 0, 160), true);
  assert.ok(wRows[1][0].startsWith(':') && wRows[1][0].endsWith(':') && (wRows[1][0].match(/-/g) || []).length === 20);
  assert.equal(setTableColumnWidth(wRows, 5, 160), false);

  // 格式切换：* 不误伤 **，null 清除行内格式
  const fmtRows = [
    ['H1', 'H2'],
    ['---', '---'],
    ['**粗体**', ''],
    ['普通', '~~删~~'],
  ];
  assert.equal(formatTableCells(fmtRows, { r1: 1, r2: 2, c1: 0, c2: 1 }, '*'), true);
  assert.equal(fmtRows[2][0], '***粗体***');
  assert.equal(fmtRows[2][1], ''); // 空格子保持空
  assert.equal(fmtRows[3][0], '*普通*');
  assert.equal(formatTableCells(fmtRows, { r1: 1, r2: 2, c1: 0, c2: 1 }, null), true);
  assert.equal(fmtRows[3][0], '普通');
  assert.equal(fmtRows[3][1], '删');

  // 序列化：含表头输出 <th>、转义 HTML、TSV 清理 <br>
  const serRows = [
    ['A<1>', 'B'],
    [':---:', '---:'],
    ['x<br>y', 'z'],
  ];
  const ser = serializeTableSelection(serRows, { r1: 0, r2: 1, c1: 0, c2: 1 });
  assert.equal(ser.tsv, 'A<1>\tB\nx y\tz');
  assert.ok(ser.html.includes('<th>A&lt;1&gt;</th><th>B</th>'));
  assert.ok(ser.html.includes('<td>x&lt;br&gt;y</td><td>z</td>'));
  assert.ok(ser.markdown.includes(':---:') && ser.markdown.includes('---:'));

  // 粘贴自动扩展行列并转义竖线
  const pasteRows = [
    ['A', 'B'],
    ['---', '---'],
    ['1', '2'],
  ];
  assert.equal(pasteTableCells(pasteRows, { r1: 1, r2: 1, c1: 1, c2: 1 }, 'x|y\tc2\r\nr2c1\tr2c2\n'), true);
  assert.equal(pasteRows[0].length, 3);
  assert.equal(pasteRows[1][2], '---');
  assert.equal(pasteRows.length, 4);
  assert.equal(pasteRows[2][1], 'x\\|y');
  assert.equal(pasteRows[2][2], 'c2');
  assert.equal(pasteRows[3][1], 'r2c1');
  assert.equal(pasteRows[3][2], 'r2c2');
});

test('table-selection 矩形归一化、多表独立清理与 DOM 高亮刷新', () => {
  clearTableSelection();
  // 从右下拖到左上仍归一化为 r1<=r2, c1<=c2
  setTableSelection(5, { row: 3, col: 2 }, { row: 1, col: 0 });
  assert.deepEqual(tableSelectionBounds(5), { r1: 1, r2: 3, c1: 0, c2: 2 });
  assert.deepEqual(selectedRows(5), [1, 2, 3]);
  assert.deepEqual(selectedCols(5), [0, 1, 2]);
  assert.deepEqual(getTableSelection(5), { anchor: { row: 3, col: 2 }, head: { row: 1, col: 0 } });
  assert.deepEqual(getActiveTableSelection(), { lineNo: 5, bounds: { r1: 1, r2: 3, c1: 0, c2: 2 } });

  // paintTableSelection 正确切换 is-selected 类名
  const makeCell = (row, col) => {
    const classes = new Set();
    return {
      _cell: { row, col },
      classList: {
        toggle(cls, force) {
          if (force) classes.add(cls);
          else classes.delete(cls);
        },
        contains: (cls) => classes.has(cls),
      },
    };
  };
  const cells = [makeCell(0, 0), makeCell(1, 1), makeCell(2, 2), makeCell(3, 3)];
  const fakeWrap = { querySelectorAll: () => cells };
  paintTableSelection(fakeWrap, 5);
  assert.equal(cells[0].classList.contains('is-selected'), false);
  assert.equal(cells[1].classList.contains('is-selected'), true);
  assert.equal(cells[2].classList.contains('is-selected'), true);
  assert.equal(cells[3].classList.contains('is-selected'), false);

  setTableSelection(12, { row: 0, col: 0 }, { row: 0, col: 1 });
  clearTableSelection(5);
  assert.equal(tableSelectionBounds(5), null);
  assert.deepEqual(tableSelectionBounds(12), { r1: 0, r2: 0, c1: 0, c2: 1 });
  clearTableSelection();
  assert.equal(getActiveTableSelection(), null);
});

test('table-edit：editTable、formatTable（中英文列宽对齐）与单元格就地编辑器提交/取消闭环', async () => {
  const md = [
    '| 名称 | 说明 | 数值 |',
    '| --- | :---: | ---: |',
    '| A | 短 | 1 |',
    '| 中文较长 | hello | 100 |',
  ].join('\n');

  let curState = EditorState.create({ doc: md });
  let focused = 0;
  const fakeView = {
    dom: { querySelectorAll: () => [] },
    scrollDOM: { addEventListener() {}, removeEventListener() {} },
    get state() { return curState; },
    dispatch(spec) { curState = curState.update(spec).state; },
    focus() { focused++; },
  };

  // editTable 按行号定位并整段写回
  const okRow = await editTable(fakeView, 1, (rows) => insertTableRow(rows, 1));
  assert.equal(okRow, true);
  assert.equal(curState.doc.lines, 5);
  assert.equal(focused, 1);

  // 未找到表格或无变化返回 false
  assert.equal(await editTable(fakeView, 99, () => {}), false);
  assert.equal(await editTable(fakeView, 1, () => false), false);

  // formatTable 按 CJK 双宽对齐，保留左/中/右对齐方式，且二次调用幂等返回 false
  const okFmt = await formatTable(fakeView, 1);
  assert.equal(okFmt, true);
  const formattedLines = curState.doc.toString().split('\n');
  assert.ok(formattedLines[1].includes(':---') && formattedLines[1].includes(':--') && formattedLines[1].includes('--:'));
  assert.equal(await formatTable(fakeView, 1), false);

  // 单元格就地编辑器：测试转义竖线（保留行内代码内 `|`）、换行转 <br> 与 cancelCellEditor 取消
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevGCS = globalThis.getComputedStyle;

  const appended = [];
  let selectCalled = 0;
  let lastSelRange = null;
  const makeClassList = () => {
    const set = new Set();
    return {
      add: (...cs) => cs.forEach((c) => set.add(c)),
      remove: (...cs) => cs.forEach((c) => set.delete(c)),
      contains: (c) => set.has(c),
    };
  };
  const makeEl = (tag) => {
    const listeners = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      className: '',
      classList: makeClassList(),
      value: '',
      style: {},
      dataset: {},
      scrollHeight: 28,
      setAttribute() {},
      addEventListener(evt, fn) {
        if (!listeners.has(evt)) listeners.set(evt, []);
        listeners.get(evt).push(fn);
      },
      removeEventListener(evt, fn) {
        listeners.set(evt, (listeners.get(evt) || []).filter((f) => f !== fn));
      },
      trigger(evt, payload = {}) {
        for (const fn of listeners.get(evt) || []) fn({ preventDefault() {}, stopPropagation() {}, ...payload });
      },
      focus() {},
      select() { selectCalled++; },
      setSelectionRange(a, b) { lastSelRange = [a, b]; },
      remove() {
        const idx = appended.indexOf(el);
        if (idx >= 0) appended.splice(idx, 1);
      },
    };
    return el;
  };
  globalThis.document = {
    createElement: makeEl,
    body: { appendChild: (el) => { appended.push(el); return el; } },
    hasFocus: () => true,
  };
  globalThis.window = {
    innerHeight: 900,
    addEventListener() {},
    removeEventListener() {},
  };
  globalThis.getComputedStyle = () => ({
    fontFamily: 'sans-serif',
    fontSize: '14px',
    fontWeight: '400',
    lineHeight: '20px',
    textAlign: 'left',
    padding: '4px',
    color: '#000',
    // 模拟鼠标悬停行时的半透明 hover 背景色：浮层绝不能继承半透明色，否则会透出底层文字重影
    backgroundColor: 'rgba(238, 241, 245, 0.55)',
  });

  try {
    const cellDoc = '| 列1 | 列2 |\n| --- | --- |\n| 旧值 | 其他 |';
    curState = EditorState.create({ doc: cellDoc });
    const tbl = scanTables(curState.doc)[0];
    const targetCell = tbl.rows[1].cells[0];
    const td = {
      tagName: 'TD',
      classList: makeClassList(),
      getBoundingClientRect: () => ({ left: 10, top: 20, width: 100, height: 30, bottom: 50 }),
      closest: () => null,
      _cell: {
        row: 1,
        col: 0,
        from: targetCell.from,
        to: targetCell.to,
        text: targetCell.text,
        raw: targetCell.raw,
        tableLine: tbl.startLine,
        tableTo: tbl.to,
        rows: tbl.rows.length,
        cols: tbl.cols,
      },
    };

    await openCellEditor(fakeView, td);
    assert.deepEqual(tableCursorAt(1), { row: 1, col: 0 });
    assert.equal(appended.length, 1);
    // 浮层不拷贝半透明 hover 背景色，且底层单元格进入 is-editing 隐藏状态，避免双层重影
    assert.equal(appended[0].style.backgroundColor, undefined);
    assert.equal(td.classList.contains('is-editing'), true);
    // 贴近 Typora：打开单元格直接落光标，不强行全选高亮整格文字
    assert.equal(selectCalled, 0);
    assert.deepEqual(lastSelRange, [2, 2]);
    // 可见偏移到 Markdown 源码偏移映射（如点击 **新功能从零开发** 内部/末尾）
    assert.equal(mapVisibleOffsetToRaw('**新功能从零开发**', 0), 2);
    assert.equal(mapVisibleOffsetToRaw('**新功能从零开发**', 3), 5);
    assert.equal(mapVisibleOffsetToRaw('**新功能从零开发**', 7), 9);
    assert.equal(mapVisibleOffsetToRaw('[文档](https://a.com) 后缀', 2), 3);

    // 行内实时预览区间：光标在粗体内部时正文保持 cm-strong，仅 ** 淡灰显示；未触及的 `code` 隐藏反引号保持原样式
    const boldTouched = buildCellInlineRanges('**新功能从零开发**', 9, 9);
    assert.ok(boldTouched.some((r) => r.kind === 'mark' && r.className === 'cm-strong' && r.from === 2 && r.to === 9));
    assert.ok(boldTouched.some((r) => r.kind === 'mark' && r.className === 'cm-cell-mark' && r.from === 0 && r.to === 2));
    assert.ok(boldTouched.some((r) => r.kind === 'mark' && r.className === 'cm-cell-mark' && r.from === 9 && r.to === 11));
    assert.equal(boldTouched.some((r) => r.kind === 'hide'), false);

    const mixedCell = '`/grill-me` 敲定需求 → `/plan` 确认';
    // 光标落在“敲定需求”处：两侧行内代码保持隐藏反引号 + cm-inline-code 渲染，零样式跳变
    const mixedRanges = buildCellInlineRanges(mixedCell, 14, 14);
    assert.equal(mixedRanges.filter((r) => r.kind === 'hide').length, 4);
    assert.equal(mixedRanges.filter((r) => r.kind === 'mark' && r.className === 'cm-inline-code').length, 2);
    // 光标进入第一个 `/grill-me`：第一个淡灰露出反引号，第二个仍隐藏反引号
    const firstCodeTouched = buildCellInlineRanges(mixedCell, 4, 4);
    assert.equal(firstCodeTouched.filter((r) => r.kind === 'mark' && r.className === 'cm-cell-mark').length, 2);
    assert.equal(firstCodeTouched.filter((r) => r.kind === 'hide').length, 2);
    // 嵌套 **`code`** 不产生重叠 hide 区间
    const nested = buildCellInlineRanges('**`x`** 尾部', 10, 10);
    const hides = nested.filter((r) => r.kind === 'hide').sort((a, b) => a.from - b.from);
    assert.equal(hides.length, 4);
    for (let k = 1; k < hides.length; k++) {
      assert.ok(hides[k].from >= hides[k - 1].to, 'hide ranges must not overlap');
    }
    // 输入含行内代码竖线 + 普通竖线 + 换行
    appended[0].value = '`a|b` 与 c|d\n第二行';
    await commitCellEditor();
    assert.equal(appended.length, 0);
    assert.equal(td.classList.contains('is-editing'), false);
    assert.ok(curState.doc.toString().includes('`a|b` 与 c\\|d<br>第二行'));

    // 再次打开并用 cancelCellEditor 强制作废：不应修改文档且应移除浮层与 is-editing
    const tbl2 = scanTables(curState.doc)[0];
    const c2 = tbl2.rows[1].cells[1];
    const td2 = {
      tagName: 'TD',
      classList: makeClassList(),
      getBoundingClientRect: () => ({ left: 120, top: 20, width: 100, height: 30, bottom: 50 }),
      closest: () => null,
      _cell: {
        row: 1,
        col: 1,
        from: c2.from,
        to: c2.to,
        text: c2.text,
        raw: c2.raw,
        tableLine: tbl2.startLine,
        tableTo: tbl2.to,
        rows: tbl2.rows.length,
        cols: tbl2.cols,
      },
    };
    const beforeCancel = curState.doc.toString();
    await openCellEditor(fakeView, td2);
    assert.equal(appended.length, 1);
    assert.equal(td2.classList.contains('is-editing'), true);
    appended[0].value = '将被丢弃的内容';
    cancelCellEditor();
    assert.equal(appended.length, 0);
    assert.equal(td2.classList.contains('is-editing'), false);
    assert.equal(curState.doc.toString(), beforeCancel);
  } finally {
    cancelCellEditor();
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.getComputedStyle = prevGCS;
  }
});

test('TableWidget 与块级 Widget 的 eq()/updateDOM() 契约：仅偏移变化才原地复用，内容变化必须返回 false 立即重绘', () => {
  const md1 = '| A | B |\n| --- | ---: |\n| 1 | 2 |';
  const md2 = '新增首行\n\n| A | B |\n| --- | ---: |\n| 1 | 2 |';
  const md3 = '| A | B |\n| --- | ---: |\n| 1 | 9 |';
  const md4 = '| A | B |\n| :---: | ---: |\n| 1 | 2 |';
  const t1 = scanTables(EditorState.create({ doc: md1 }).doc)[0];
  const t2 = scanTables(EditorState.create({ doc: md2 }).doc)[0];
  const t3 = scanTables(EditorState.create({ doc: md3 }).doc)[0];
  const t4 = scanTables(EditorState.create({ doc: md4 }).doc)[0];

  const w1 = new TableWidget(t1.rows, t1.aligns, t1.from, t1.to, t1.startLine, t1.delimiters);
  const w1Same = new TableWidget(t1.rows, t1.aligns, t1.from, t1.to, t1.startLine, t1.delimiters);
  const w2 = new TableWidget(t2.rows, t2.aligns, t2.from, t2.to, t2.startLine, t2.delimiters);
  const w3 = new TableWidget(t3.rows, t3.aligns, t3.from, t3.to, t3.startLine, t3.delimiters);
  const w4 = new TableWidget(t4.rows, t4.aligns, t4.from, t4.to, t4.startLine, t4.delimiters);

  // 同位置同内容：eq() 直接为 true
  assert.equal(w1.eq(w1Same), true);
  // 仅上方插行导致偏移与行号变化：eq() 为 false 以进入 updateDOM 原地刷坐标，且 updateDOM 返回 true 复用 DOM
  assert.equal(w1.eq(w2), false);

  const fakeCells = t1.rows.map((r, ri) =>
    r.cells.map((c, ci) => ({
      _cell: { row: ri, col: ci, from: c.from, to: c.to, tableLine: t1.startLine, tableTo: t1.to },
    })),
  );
  let cleaned = 0;
  const fakeWrap = {
    dataset: { line: String(t1.startLine), from: String(t1.from), to: String(t1.to) },
    querySelectorAll: () => fakeCells.map((row) => ({ children: row })),
    _plumeTableCleanup: () => { cleaned++; },
  };
  assert.equal(w2.updateDOM(fakeWrap, null, w1), true);
  assert.equal(fakeWrap.dataset.line, String(t2.startLine));
  assert.equal(fakeWrap.dataset.from, String(t2.from));
  assert.equal(fakeWrap.dataset.to, String(t2.to));
  assert.equal(fakeCells[1][0]._cell.from, t2.rows[1].cells[0].from);
  assert.equal(fakeCells[1][0]._cell.tableLine, t2.startLine);
  assert.equal(fakeCells[1][0]._cell.tableTo, t2.to);

  // 内容或对齐发生变化时：updateDOM 必须返回 false，让 CM6 立刻重绘 toDOM()，无需点击别处
  assert.equal(w3.updateDOM(fakeWrap, null, w1), false);
  assert.equal(w4.updateDOM(fakeWrap, null, w1), false);
  assert.equal(w3.updateDOM(fakeWrap, null, null), false);

  // 其它定义了 updateDOM 的 Widget 同样遵守该契约
  const imgA = new ImageWidget('a.png', 'alt', '', 0, 12, false, null, false, '50%', 'center', '{width=50%}');
  const imgMoved = new ImageWidget('a.png', 'alt', '', 20, 32, false, null, false, '50%', 'center', '{width=50%}');
  const imgEdited = new ImageWidget('a.png', 'alt', '', 0, 12, false, null, true, '50%', 'center', '{width=50%}');
  const imgDom = { dataset: { from: '0', to: '12' } };
  assert.equal(imgMoved.updateDOM(imgDom, null, imgA), true);
  assert.equal(imgDom.dataset.from, '20');
  assert.equal(imgEdited.updateDOM(imgDom, null, imgA), false);

  const detA = new DetailsWidget('概要', '正文', false, 0, 30);
  const detMoved = new DetailsWidget('概要', '正文', false, 10, 40);
  const detChanged = new DetailsWidget('概要改', '正文', false, 0, 31);
  const detDom = { dataset: { from: '0', to: '30' } };
  assert.equal(detMoved.updateDOM(detDom, null, detA), true);
  assert.equal(detChanged.updateDOM(detDom, null, detA), false);

  const fnA = new FootnoteDefWidget('1', '注释', 0);
  const fnMoved = new FootnoteDefWidget('1', '注释', 15);
  const fnChanged = new FootnoteDefWidget('1', '注释改', 0);
  const fnDom = { dataset: { from: '0' } };
  assert.equal(fnMoved.updateDOM(fnDom, null, fnA), true);
  assert.equal(fnChanged.updateDOM(fnDom, null, fnA), false);

  const prevDoc = globalThis.document;
  globalThis.document = { body: { dataset: { mode: 'light' } } };
  try {
    const mA = new MermaidWidget('graph TD; A-->B', 0);
    const mMoved = new MermaidWidget('graph TD; A-->B', 25);
    const mChanged = new MermaidWidget('graph TD; A-->C', 0);
    const mDom = { dataset: { from: '0' } };
    assert.equal(mMoved.updateDOM(mDom, null, mA), true);
    assert.equal(mChanged.updateDOM(mDom, null, mA), false);
  } finally {
    globalThis.document = prevDoc;
  }

  w2.destroy(fakeWrap);
  assert.equal(cleaned, 1);
  assert.equal(fakeWrap._plumeTableCleanup, null);
});

test('editor-context 表格右键菜单回归：插行/插列/对齐/排序/格式化/复制/删表均无 ReferenceError', async () => {
  const prevDoc = globalThis.document;
  const prevEl = globalThis.Element;
  const docListeners = [];
  class FakeElement {
    constructor(tag) {
      this.tagName = tag;
      this.dataset = {};
      this.listeners = new Map();
    }
    addEventListener(evt, fn) {
      if (!this.listeners.has(evt)) this.listeners.set(evt, []);
      this.listeners.get(evt).push(fn);
    }
    closest(sel) {
      if (this._closestMap && sel in this._closestMap) return this._closestMap[sel];
      return null;
    }
    contains(node) {
      return node === this || (this._contained && this._contained.includes(node));
    }
    querySelectorAll() {
      return [];
    }
  }
  globalThis.Element = FakeElement;
  globalThis.document = {
    addEventListener(evt, fn, cap) {
      docListeners.push([evt, fn, cap]);
    },
    removeEventListener() {},
    querySelectorAll: () => [],
    activeElement: null,
  };

  try {
    const initial = [
      '前文',
      '',
      '| 名称 | 分值 |',
      '| --- | --- |',
      '| B | 20 |',
      '| A | 5 |',
      '',
      '后文',
    ].join('\n');
    let curState = EditorState.create({ doc: initial });
    const viewDom = new FakeElement('div');
    const contentDom = new FakeElement('div');
    const primaryView = {
      dom: viewDom,
      contentDOM: contentDom,
      scrollDOM: { getBoundingClientRect: () => ({ left: 0, right: 800, top: 0, bottom: 600 }) },
      get state() { return curState; },
      dispatch(spec) { curState = curState.update(spec).state; },
      focus() {},
      posAtCoords: () => 0,
    };

    const copied = [];
    const flashes = [];
    let capturedMenu = null;
    const ctx = createEditorContext({
      getPrimaryView: () => primaryView,
      activeView: () => primaryView,
      state: { path: null, dir: null },
      focusPane: () => {},
      showContextMenu: (_e, items) => { capturedMenu = items; },
      flash: (m) => flashes.push(m),
      copyText: (txt, msg) => copied.push({ txt, msg }),
      askText: async () => null,
      currentImageFolder: () => 'assets',
      uploadImageFromMenu: async () => {},
      headingPosBySlug: () => -1,
      recordJumpOrigin: () => {},
      run: () => {},
    });
    ctx.bindViewInteractions(primaryView, 'primary');

    const openMenuOnCell = (row, col) => {
      const tbl = scanTables(curState.doc)[0];
      const cellInfo = tbl.rows[row].cells[col];
      const wrap = new FakeElement('div');
      wrap.dataset = { line: String(tbl.startLine), from: String(tbl.from), to: String(tbl.to) };
      const cell = new FakeElement(row === 0 ? 'th' : 'td');
      cell._cell = {
        row,
        col,
        from: cellInfo.from,
        to: cellInfo.to,
        text: cellInfo.text,
        raw: cellInfo.raw,
        tableLine: tbl.startLine,
        tableTo: tbl.to,
        rows: tbl.rows.length,
        cols: tbl.cols,
      };
      cell._closestMap = {
        '.cm-cell-editor, .cm-image-url': null,
        '.cm-image': null,
        'td, th': cell,
        '.cm-table-wrap': wrap,
      };
      viewDom._contained = [wrap, cell];
      capturedMenu = null;
      for (const fn of viewDom.listeners.get('contextmenu') || []) {
        fn({ target: cell, clientX: 50, clientY: 50 });
      }
      return capturedMenu;
    };

    const findItem = (items, label) => {
      for (const it of items || []) {
        if (it.label === label) return it;
        if (it.children) {
          const hit = findItem(it.children, label);
          if (hit) return hit;
        }
      }
      return null;
    };

    // 1. 下方插入行
    let menu = openMenuOnCell(1, 0);
    assert.ok(menu && menu.length > 5);
    await findItem(menu, '下方插入行').action();
    assert.equal(scanTables(curState.doc)[0].rows.length, 4);

    // 2. 右侧插入列
    menu = openMenuOnCell(1, 0);
    await findItem(menu, '右侧插入列').action();
    assert.equal(scanTables(curState.doc)[0].cols, 3);

    // 3. 按当前列升序排列（按第 3 列数值排）
    menu = openMenuOnCell(1, 2);
    await findItem(menu, '按当前列升序排列').action();
    const afterSort = scanTables(curState.doc)[0].rows.slice(1).map((r) => r.cells[2].text);
    assert.deepEqual(afterSort, ['', '5', '20']);

    // 4. 居中对齐
    menu = openMenuOnCell(1, 1);
    await findItem(menu, '居中').action();
    assert.equal(scanTables(curState.doc)[0].aligns[1], 'center');

    // 5. 格式化表格源码
    menu = openMenuOnCell(1, 0);
    await findItem(menu, '格式化表格源码').action();
    assert.ok(flashes.length >= 1);

    // 6. 复制表格
    menu = openMenuOnCell(1, 0);
    findItem(menu, '复制表格').action();
    assert.equal(copied.length, 1);
    assert.ok(copied[0].txt.includes('名称'));

    // 7. 删除表格（回归验证：不再抛 Uncaught ReferenceError: cancelCellEditor is not defined）
    menu = openMenuOnCell(1, 0);
    findItem(menu, '删除表格').action();
    assert.equal(scanTables(curState.doc).length, 0);
    assert.ok(curState.doc.toString().includes('前文') && curState.doc.toString().includes('后文'));
  } finally {
    clearTableSelection();
    globalThis.document = prevDoc;
    globalThis.Element = prevEl;
  }
});

test('表格多格式渲染与导出闭环：HTML / 公众号 / DOCX / LaTeX / RTF / EPUB', () => {
  const md = [
    '| 字段 | 表达式 | 数值 |',
    '| :--- | :---: | ---: |',
    '| **状态** | `a|b` | 100 |',
    '| 转义 | x\\|y | 200 |',
  ].join('\n');

  // 共享 AST
  const blocks = parseMarkdownBlocks(md);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].type, 'table');
  assert.deepEqual(blocks[0].aligns, ['left', 'center', 'right']);
  assert.equal(blocks[0].rows[0][1], '`a|b`');
  assert.equal(blocks[0].rows[1][1], 'x|y');

  // HTML 渲染
  const html = renderMarkdown(md);
  assert.ok(html.includes('<th style="text-align:center">表达式</th>'));
  assert.ok(html.includes('<td style="text-align:right">100</td>'));
  assert.ok(html.includes('<code>a|b</code>'));
  assert.ok(html.includes('<td style="text-align:center">x|y</td>'));

  // 公众号内联样式 HTML 保留表头与单元格对齐
  const wx = styleWeChatHtml(html, { themeId: 'lapis' });
  assert.ok(wx.html.includes('text-align:center') && wx.html.includes('text-align:right'));

  // DOCX 导出含完整 <w:tbl> / 行数与粗体
  const docxXml = Buffer.from(markdownToDocx(md)).toString('utf8');
  assert.ok(docxXml.includes('<w:tbl>') && (docxXml.match(/<w:tr>/g) || []).length === 3);
  assert.ok(docxXml.includes('a|b') && docxXml.includes('x|y'));

  // LaTeX 导出对齐列规格与表体
  const tex = markdownToLatex(md);
  assert.ok(tex.includes('\\begin{tabular}{|l|c|r|}'));
  assert.ok(tex.includes('\\texttt{a|b}'));

  // RTF 导出包含表头与数据行
  const rtf = markdownToRtf(md);
  assert.ok(rtf.includes('100') && rtf.includes('200'));

  // EPUB 导出为合法 XHTML 表格
  const epubText = Buffer.from(markdownToEpub(md, '表格测试')).toString('utf8');
  assert.ok(epubText.includes('<table><thead><tr>') && epubText.includes('<code>a|b</code>'));
});

test('TaskWidget 点击切换任务勾选态：posAtDOM 返回 [ 起点时不写坏方括号，且只读态拦截', () => {
  const prevDoc = globalThis.document;
  const makeSpan = () => {
    const listeners = new Map();
    return {
      className: '',
      attrs: {},
      setAttribute(k, v) { this.attrs[k] = v; },
      addEventListener(evt, fn) {
        if (!listeners.has(evt)) listeners.set(evt, []);
        listeners.get(evt).push(fn);
      },
      click() {
        for (const fn of listeners.get('click') || []) fn({ preventDefault() {} });
      },
    };
  };
  globalThis.document = { createElement: () => makeSpan() };
  try {
    let st = EditorState.create({ doc: '- [ ] 待办事项' });
    const view = {
      get state() { return st; },
      posAtDOM: () => 2, // 真实 CM6 中 posAtDOM 返回 `[` 的位置 2，而非空格位置 3
      dispatch(spec) { st = st.update(spec).state; },
    };
    const wUnchecked = new TaskWidget(false, 3);
    const el1 = wUnchecked.toDOM(view);
    el1.click();
    assert.equal(st.doc.toString(), '- [x] 待办事项', '不得覆盖左方括号变成 - x ]');

    const wChecked = new TaskWidget(true, 3);
    const el2 = wChecked.toDOM(view);
    el2.click();
    assert.equal(st.doc.toString(), '- [ ] 待办事项');

    // 阅读模式（只读）下点击勾选框不得改动文档
    st = EditorState.create({ doc: '- [ ] 只读任务', extensions: [EditorState.readOnly.of(true)] });
    const elRo = new TaskWidget(false, 3).toDOM(view);
    elRo.click();
    assert.equal(st.doc.toString(), '- [ ] 只读任务');
  } finally {
    globalThis.document = prevDoc;
  }
});

test('全量审查回归：短行移列不写 undefined、表格只读拦截、分栏表格菜单、含表头下移选区与 DOCX <br>', async () => {
  // 1. 短行移动列不得写入 undefined
  const shortRows = [
    ['A', 'B', 'C'],
    ['---', '---', '---'],
    ['仅一列'],
  ];
  assert.equal(moveTableCol(shortRows, 0, 2), true);
  assert.deepEqual(shortRows[2], ['', '', '仅一列']);
  assert.equal(moveTableColsBlock(shortRows, [0, 1], 1), true);
  assert.ok(shortRows[2].every((c) => typeof c === 'string'));

  // 2. 只读态下 editTable / formatTable 直接拒绝修改
  let roState = EditorState.create({
    doc: '| A | B |\n| --- | --- |\n| 1 | 2 |',
    extensions: [EditorState.readOnly.of(true)],
  });
  const roView = {
    dom: { querySelectorAll: () => [] },
    get state() { return roState; },
    dispatch(spec) { roState = roState.update(spec).state; },
    focus() {},
  };
  assert.equal(await editTable(roView, 1, (rows) => insertTableRow(rows, 1)), false);
  assert.equal(await formatTable(roView, 1), false);
  assert.equal(roState.doc.lines, 3);

  // 3. DOCX 表格单元格内 <br> 转为 <w:br/>
  const docxBr = Buffer.from(markdownToDocx('| 列1 | 列2 |\n| --- | --- |\n| 第一行<br>第二行 | OK |')).toString('utf8');
  assert.ok(docxBr.includes('<w:br/>') && !docxBr.includes('&lt;br&gt;'));

  // 4. 分栏表格右键菜单可用 + 阅读模式禁用删表 + 含表头选区整块下移选区准确
  const prevDoc = globalThis.document;
  const prevEl = globalThis.Element;
  class FakeElement {
    constructor(tag) {
      this.tagName = tag;
      this.dataset = {};
      this.listeners = new Map();
    }
    addEventListener(evt, fn) {
      if (!this.listeners.has(evt)) this.listeners.set(evt, []);
      this.listeners.get(evt).push(fn);
    }
    closest(sel) { return this._closestMap && sel in this._closestMap ? this._closestMap[sel] : null; }
    contains(node) { return node === this || (this._contained && this._contained.includes(node)); }
    querySelectorAll() { return []; }
  }
  globalThis.Element = FakeElement;
  globalThis.document = {
    addEventListener() {},
    removeEventListener() {},
    querySelectorAll: () => [],
    activeElement: null,
  };
  try {
    let primaryState = EditorState.create({ doc: '主栏正文' });
    let splitState = EditorState.create({
      doc: '| H1 | H2 |\n| --- | --- |\n| R1 | 1 |\n| R2 | 2 |',
    });
    const splitDom = new FakeElement('div');
    const primaryView = {
      dom: new FakeElement('div'),
      contentDOM: new FakeElement('div'),
      scrollDOM: { getBoundingClientRect: () => ({ left: 0, right: 800, top: 0, bottom: 600 }) },
      get state() { return primaryState; },
      dispatch(spec) { primaryState = primaryState.update(spec).state; },
      focus() {},
      posAtCoords: () => 0,
    };
    const splitView = {
      dom: splitDom,
      contentDOM: new FakeElement('div'),
      scrollDOM: { getBoundingClientRect: () => ({ left: 0, right: 800, top: 0, bottom: 600 }) },
      get state() { return splitState; },
      dispatch(spec) { splitState = splitState.update(spec).state; },
      focus() {},
      posAtCoords: () => 0,
    };

    let capturedMenu = null;
    const ctx = createEditorContext({
      getPrimaryView: () => primaryView,
      activeView: () => splitView,
      state: { path: null, dir: null },
      focusPane: () => {},
      showContextMenu: (_e, items) => { capturedMenu = items; },
      flash: () => {},
      copyText: () => {},
      askText: async () => null,
      currentImageFolder: () => 'assets',
      uploadImageFromMenu: async () => {},
      headingPosBySlug: () => -1,
      recordJumpOrigin: () => {},
      run: () => {},
    });
    ctx.bindViewInteractions(splitView, 'split');

    const openSplitCellMenu = (row, col) => {
      const tbl = scanTables(splitState.doc)[0];
      const ci = tbl.rows[row].cells[col];
      const wrap = new FakeElement('div');
      wrap.dataset = { line: String(tbl.startLine), from: String(tbl.from), to: String(tbl.to) };
      const cell = new FakeElement(row === 0 ? 'th' : 'td');
      cell._cell = {
        row, col, from: ci.from, to: ci.to, text: ci.text, raw: ci.raw,
        tableLine: tbl.startLine, tableTo: tbl.to, rows: tbl.rows.length, cols: tbl.cols,
      };
      cell._closestMap = { '.cm-cell-editor, .cm-image-url': null, '.cm-image': null, 'td, th': cell, '.cm-table-wrap': wrap };
      splitDom._contained = [wrap, cell];
      capturedMenu = null;
      for (const fn of splitDom.listeners.get('contextmenu') || []) fn({ target: cell, clientX: 10, clientY: 10 });
      return capturedMenu;
    };
    const findItem = (items, label) => {
      for (const it of items || []) {
        if (it.label === label) return it;
        if (it.children) {
          const hit = findItem(it.children, label);
          if (hit) return hit;
        }
      }
      return null;
    };

    // 含表头（row 0）与第一数据行（row 1）一起选中后「整块下移」：选区应更新为实际移动后的 row 2..2
    setTableSelection(1, { row: 0, col: 0 }, { row: 1, col: 1 });
    let menu = openSplitCellMenu(1, 0);
    assert.ok(findItem(menu, '整块下移'), '分栏中也应弹出完整表格右键菜单');
    await findItem(menu, '整块下移').action();
    assert.deepEqual(tableSelectionBounds(1), { r1: 2, r2: 2, c1: 0, c2: 1 });
    assert.equal(scanTables(splitState.doc)[0].rows[1].cells[0].text, 'R2');
    assert.equal(scanTables(splitState.doc)[0].rows[2].cells[0].text, 'R1');

    // 只读态下删除表格菜单禁用且调用不改文档
    splitState = EditorState.create({
      doc: splitState.doc.toString(),
      extensions: [EditorState.readOnly.of(true)],
    });
    const beforeRo = splitState.doc.toString();
    menu = openSplitCellMenu(1, 0);
    const delItem = findItem(menu, '删除表格');
    assert.equal(delItem.disabled, true);
    delItem.action();
    assert.equal(splitState.doc.toString(), beforeRo);
  } finally {
    clearTableSelection();
    globalThis.document = prevDoc;
    globalThis.Element = prevEl;
  }
});

test('TaskWidget.eq 忽略绝对 pos 位移：上方输入不重建下方任务勾选框，勾选态切换仍重绘', () => {
  const a = new TaskWidget(true, 10);
  const b = new TaskWidget(true, 15);
  const c = new TaskWidget(false, 15);
  assert.equal(a.eq(b), true, '仅 pos 顺移时应视为相等，复用原 DOM 避免重播勾选动画');
  assert.equal(b.eq(c), false, 'checked 状态变化时必须重建 DOM');
});

test('outline-sync 文档变更时实时映射标题 pos：防抖窗口内连续输入不触发大纲高亮上下乱蹿', () => {
  const docText = '## 上方章节\n\n- [ ] 待办\n\n# 123\n\n- [x] 1\n- [x] 2';
  let st = EditorState.create({
    doc: docText,
    selection: { anchor: docText.indexOf('待办') + 2 },
  });
  const shell = {
    outlineItems: [],
    outlineCurrent: -1,
    outlineCollapsed: {},
    splitPath: null,
    sourceMode: false,
    setOutline(items) { this.outlineItems = items; },
    setOutlineCurrent(i) { this.outlineCurrent = i; },
  };
  const view = {
    get state() { return st; },
    scrollDOM: {
      scrollTop: 0,
      clientHeight: 600,
      scrollHeight: 600,
      addEventListener() {},
    },
    lineBlockAt(pos) {
      const lineNo = st.doc.lineAt(pos).number;
      return { top: (lineNo - 1) * 24, bottom: lineNo * 24 };
    },
    requestMeasure({ read, write }) {
      write(read());
    },
  };

  const sync = createOutlineSync({
    shell,
    getActiveView: () => view,
    getPrimaryView: () => view,
    sidebarVisible: () => true,
    sideView: () => 'outline',
    recordJumpOrigin: () => {},
  });

  sync.renderOutline();
  assert.equal(shell.outlineCurrent, 0, '初始光标在「上方章节」内');
  const oldNextHeadingPos = shell.outlineItems[1].pos;

  // 在「待办」末尾连续插入 12 个字符，使新光标位置超过 `# 123` 的旧 pos
  const insertAt = st.selection.main.head;
  const tr = st.update({
    changes: { from: insertAt, insert: '123456789012' },
    selection: { anchor: insertAt + 12 },
  });
  st = tr.state;
  assert.ok(st.selection.main.head > oldNextHeadingPos, '新光标已越过下方标题的旧偏移');

  // 200ms 防抖尚未到期前，调用 scheduleOutline(tr.changes) + syncOutlineCurrent()
  sync.scheduleOutline(tr.changes);
  sync.syncOutlineCurrent();

  assert.equal(shell.outlineCurrent, 0, '标题 pos 已实时映射，高亮不得误跳到下方的 # 123');
  assert.equal(
    shell.outlineItems[1].pos,
    st.doc.toString().indexOf('# 123'),
    '展示层大纲项 pos 也应实时对齐最新文档坐标',
  );

  // 光标真正移到 # 123 之后，高亮再切到 1
  const h2Pos = st.doc.toString().indexOf('# 123');
  st = st.update({ selection: { anchor: h2Pos + 2 } }).state;
  sync.syncOutlineCurrent();
  assert.equal(shell.outlineCurrent, 1);
});

test('markdown.css 代码块语言徽章默认隐藏，仅在光标进入代码块（.is-on）时显示', () => {
  const css = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/editor/styles/markdown.css'), 'utf8');
  const base = /\.cm-lang-badge\s*\{([^}]*)\}/.exec(css);
  const active = /\.cm-lang-badge\.is-on\s*\{([^}]*)\}/.exec(css);
  assert.ok(base, '应存在 .cm-lang-badge 基础规则');
  assert.match(base[1], /opacity:\s*0\b/);
  assert.match(base[1], /pointer-events:\s*none\b/);
  assert.ok(active, '应存在 .cm-lang-badge.is-on 激活规则');
  assert.match(active[1], /opacity:\s*1\b/);
  assert.match(active[1], /pointer-events:\s*auto\b/);
});

test('带 YAML Front Matter 且光标在正文时：live-preview 不得跳过根节点 Document，正文语法树装饰完整生效', () => {
  const doc = [
    '---',
    'title: 测试文档',
    '---',
    '',
    '## 二级标题',
    '',
    '- **加粗** 与 `代码`',
    '',
    '结尾行',
  ].join('\n');
  const st = EditorState.create({
    doc,
    selection: { anchor: doc.length },
    extensions: [markdown({ base: markdownLanguage })],
  });
  const r = buildInline({ state: st, visibleRanges: [{ from: 0, to: st.doc.length }] });
  const classes = [];
  const iter = r.deco.iter();
  while (iter.value) {
    if (iter.value.spec.class) classes.push([st.doc.lineAt(iter.from).number, iter.value.spec.class]);
    iter.next();
  }
  const outer = [];
  const oIter = r.outerDeco.iter();
  while (oIter.value) {
    if (oIter.value.spec.class) outer.push([st.doc.lineAt(oIter.from).number, oIter.value.spec.class]);
    oIter.next();
  }
  assert.ok(!classes.some(([ln, cls]) => ln <= 3 && cls.includes('cm-heading')), '收起的 Front Matter 不应被误渲染为标题');
  assert.ok(classes.some(([ln, cls]) => ln === 5 && cls.includes('cm-h2')), '正文二级标题必须正常渲染');
  assert.ok(classes.some(([ln, cls]) => ln === 7 && cls.includes('cm-li')), '正文列表项必须正常渲染');
  assert.ok(classes.some(([ln, cls]) => ln === 7 && cls.includes('cm-inline-code')), '正文行内代码必须正常渲染');
  assert.ok(outer.some(([ln, cls]) => ln === 7 && cls.includes('cm-strong')), '正文加粗必须正常渲染');
});

test('code-fences 合法嵌套围栏（4 反引号 / ~~~ 包裹 3 反引号）不被误切分，残缺围栏容错保持不变', () => {
  const nested = [
    '````markdown',
    '```js',
    'console.log(1);',
    '```',
    '````',
    '',
    '~~~markdown',
    '```mermaid',
    'graph TD',
    '```',
    '~~~',
  ].join('\n');
  const st1 = EditorState.create({ doc: nested });
  const blocks1 = getCodeFences(st1);
  assert.equal(blocks1.length, 2, '两段合法嵌套围栏应各自保持为单一完整代码块');
  assert.equal(blocks1[0].lang, 'markdown');
  assert.equal(blocks1[0].open.line.number, 1);
  assert.equal(blocks1[0].endLineNo, 5);
  assert.equal(blocks1[1].lang, 'markdown');
  assert.equal(blocks1[1].open.line.number, 7);
  assert.equal(blocks1[1].endLineNo, 11);

  // 同为 3 反引号且前一块缺失闭合时，原有容错仍将后一块独立成块
  const broken = [
    '```js',
    'const a = 1;',
    '',
    '```python',
    'print(2)',
    '```',
  ].join('\n');
  const st2 = EditorState.create({ doc: broken });
  const blocks2 = getCodeFences(st2);
  assert.equal(blocks2.length, 2);
  assert.equal(blocks2[0].lang, 'js');
  assert.equal(blocks2[1].lang, 'python');
  assert.equal(blocks2[1].endLineNo, 6);
});

test('logger.js 错误日志脱敏、堆栈记录与同错突发频控', () => {
  resetLogStateForTest();
  const safe = sanitizeLogContext({
    path: 'a.md',
    token: 'secret-token-123',
    nested: { password: 'pwd', apiKey: 'ak', ok: 42 },
  });
  assert.equal(safe.token, '[REDACTED]');
  assert.equal(safe.nested.password, '[REDACTED]');
  assert.equal(safe.nested.apiKey, '[REDACTED]');
  assert.equal(safe.nested.ok, 42);

  const written = [];
  const err = new TypeError('boom');
  for (let i = 0; i < 5; i++) {
    logError('test.src', err, { readMode: true, token: 'xyz' }, { writer: (r) => written.push(r), now: 1000 + i * 100 });
  }
  assert.equal(written.length, 3, '5 秒内相同错误最多写入 3 条');
  assert.match(written[0].message, /TypeError: boom/);
  assert.match(written[0].stack, /TypeError: boom/);
  assert.ok(written[0].context.includes('[REDACTED]') && !written[0].context.includes('xyz'));
  assert.equal(getRecentLogs().length, 3);
  assert.equal(formatLogRecord({ source: 'x', error: 'plain' }).message, 'plain');
  resetLogStateForTest();
});

test('块级 Widget 均声明合理 estimatedHeight，且 DetailsWidget toggle 通知 requestMeasure', () => {
  const details = new DetailsWidget('标题', '段落 1\n\n段落 2', false, 0, 20);
  const table = new TableWidget(
    [
      { cells: [{ text: 'A', raw: 'A', from: 0, to: 1 }] },
      { cells: [{ text: '1', raw: '1', from: 5, to: 6 }] },
    ],
    [''],
    0,
    10,
    1,
  );
  const img = new ImageWidget('a.png', 'alt', '', 0, 10, false, '', false, '200');
  const fnDef = new FootnoteDefWidget('1', '说明', 0);
  assert.ok(details.estimatedHeight >= 40);
  assert.ok(table.estimatedHeight >= 80);
  assert.ok(img.estimatedHeight >= 48);
  assert.ok(fnDef.estimatedHeight >= 40);

  const prevDoc = globalThis.document;
  const prevRaf = globalThis.requestAnimationFrame;
  const makeEl = (tag) => {
    const listeners = new Map();
    return {
      tag,
      className: '',
      dataset: {},
      open: false,
      isConnected: true,
      children: [],
      append(...nodes) { this.children.push(...nodes); },
      appendChild(n) { this.children.push(n); return n; },
      addEventListener(evt, fn) {
        if (!listeners.has(evt)) listeners.set(evt, []);
        listeners.get(evt).push(fn);
      },
      dispatch(evt) {
        for (const fn of listeners.get(evt) || []) fn({});
      },
      getBoundingClientRect() { return { height: this.open ? 140 : 40 }; },
    };
  };
  globalThis.document = { createElement: makeEl };
  globalThis.requestAnimationFrame = (fn) => fn();
  try {
    let measured = 0;
    const view = { state: EditorState.create({ doc: '<details></details>' }), requestMeasure: () => { measured++; } };
    const dom = details.toDOM(view);
    dom.open = true;
    dom.dispatch('toggle');
    assert.ok(measured >= 1, 'DetailsWidget 切换展开/收起必须触发 view.requestMeasure');
    assert.ok(details.estimatedHeight >= 140, '展开后应缓存实测高度供滚动回收复用');
  } finally {
    globalThis.document = prevDoc;
    globalThis.requestAnimationFrame = prevRaf;
  }
});

test('引用与 Callout 兜底隐藏 > 且背景宽度对齐正文栏（即使位于长文档末尾）', () => {
  const filler = '普通段落内容。'.repeat(600) + '\n\n';
  const doc = filler + '> [!WARNING]\n> 提示正文\n\n';
  const st = EditorState.create({
    doc,
    selection: { anchor: doc.length },
    extensions: [markdown({ base: markdownLanguage })],
  });
  const warnLine = st.doc.lines - 3;
  const bodyLine = st.doc.lines - 2;
  const r = buildInline({
    state: st,
    visibleRanges: [{ from: st.doc.line(warnLine).from, to: st.doc.length }],
  });
  const lineClasses = new Map();
  const hides = [];
  const it = r.deco.iter();
  while (it.value) {
    const ln = st.doc.lineAt(it.from).number;
    if (it.value.spec.class) lineClasses.set(ln, (lineClasses.get(ln) || '') + ' ' + it.value.spec.class);
    else if (!it.value.spec.widget && it.to > it.from) hides.push([ln, st.doc.sliceString(it.from, it.to)]);
    it.next();
  }
  assert.ok((lineClasses.get(warnLine) || '').includes('cm-quote'), 'Callout 首行必须含 cm-quote');
  assert.ok((lineClasses.get(warnLine) || '').includes('cm-callout-warning'), 'Callout 首行必须含 cm-callout-warning');
  assert.ok((lineClasses.get(bodyLine) || '').includes('cm-quote'), 'Callout 正文行必须含 cm-quote');
  assert.ok(hides.some(([ln, s]) => ln === warnLine && s.includes('>')), 'Callout 首行 > 必须被隐藏');
  assert.ok(hides.some(([ln, s]) => ln === bodyLine && s.includes('>')), 'Callout 正文行 > 必须被隐藏');

  const css = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/editor/styles/markdown.css'), 'utf8');
  const calloutRule = /\.cm-editor\s+\.cm-line\.cm-callout\s*\{([^}]*)\}/.exec(css);
  assert.ok(calloutRule && /margin:\s*0\s+var\(--gutter-x\)/.test(calloutRule[1]), '.cm-callout 必须约束 margin 与正文栏对齐');
});

test('menu-config 设置页已彻底拆分至文件/视图/图片/主题菜单且取消独立设置入口', () => {
  const palette = buildPaletteCommands();
  assert.equal(palette.some((c) => c.cmd === 'settings'), false, '命令面板不再出现独立设置页入口');
  assert.ok(palette.some((c) => c.cmd === 'export-settings') && palette.some((c) => c.cmd === 'import-settings'));
  assert.ok(palette.some((c) => c.cmd === 'open-logs'));

  const menus = createMenus({
    readRecent: () => ['C:\\demo\\a.md'],
    sidebarVisible: () => true,
    sideView: () => 'files',
    shell: { tabsVisible: true, readMode: false },
    isSourceMode: () => false,
    state: { typewriter: false },
    getImageOps: () => null,
    flash: () => {},
  });
  const byId = Object.fromEntries(menus.map((m) => [m.id, m]));
  const fileItems = byId.file.items();
  const viewItems = byId.view.items();
  const helpItems = byId.help.items();

  assert.equal([...fileItems, ...viewItems, ...helpItems].some((it) => it.cmd === 'settings'), false, '所有菜单中不应再有 settings 入口');
  assert.ok(fileItems.some((it) => it.cmd === 'export-settings') && fileItems.some((it) => it.cmd === 'import-settings'));
  assert.ok(fileItems.some((it) => it.cmd === 'clear-recent'));
  const exportSub = fileItems.find((it) => it.submenu)?.submenu() || [];
  assert.ok(exportSub.some((it) => it.cmd === 'export-template:book'));
  const langSub = viewItems.find((it) => it.submenu)?.submenu() || [];
  assert.ok(langSub.some((it) => it.cmd === 'locale:zh-CN') && langSub.some((it) => it.cmd === 'locale:en'));
  assert.equal(typeof byId.image.render, 'function', '图片菜单应为自定义卡片页');
  assert.equal(typeof byId.theme.render, 'function', '主题菜单应为自定义卡片页');
  assert.ok(helpItems.some((it) => it.cmd === 'open-logs'));
});

test('折叠块边距对齐正文栏、禁用 .cm-content padding-top 过渡，且源码切换保持视口锚定', () => {
  const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/editor');
  const overlays = fs.readFileSync(path.join(dir, 'styles/overlays.css'), 'utf8');
  const motion = fs.readFileSync(path.join(dir, 'styles/motion.css'), 'utf8');
  const chrome = fs.readFileSync(path.join(dir, 'styles/chrome.css'), 'utf8');
  const cmdRunner = fs.readFileSync(path.join(dir, 'command-runner.js'), 'utf8');
  const basicWidgets = fs.readFileSync(path.join(dir, 'widgets/basic-widgets.js'), 'utf8');

  const detailsRule = /\.cm-html-details\s*\{([^}]*)\}/.exec(overlays);
  assert.ok(detailsRule && /margin:\s*[^;]*var\(--gutter-x\)/.test(detailsRule[1]), '.cm-html-details 必须带 var(--gutter-x) 左右外边距');
  assert.equal(/\.cm-editor\s+\.cm-content\s*\{[^}]*transition\s*:\s*padding-top/i.test(motion), false, '禁止给 .cm-content 的 padding-top 加过渡动画');
  assert.ok(cmdRunner.includes('EditorView.scrollIntoView(anchorPos') && cmdRunner.includes('focus({ preventScroll: true })'), 'source-mode 应锚定当前视口顶部并防聚焦滚动');
  assert.ok(basicWidgets.includes('/^<details\\b/i.test('), 'DetailsWidget 跳转源码应校验 posAtDOM 命中 <details>');
  const sideRule = /\.menu-side\s*\{([^}]*)\}/.exec(chrome);
  assert.ok(sideRule && /--chrome-bg:\s*#15181e/.test(sideRule[1]), '仅 .menu-side 保持深黑配色');
  assert.equal(/body\.menu-open\s+#chrome/.test(chrome), false, '顶栏与底栏不应被菜单强制涂黑');
});

test('code-languages 扩充至 100+ 种语言且每一项动态 import 均可成功加载，搜索过滤生效', async () => {
  assert.ok(codeLanguages.length >= 100, `语言数量应 >= 100，实际 ${codeLanguages.length}`);
  assert.equal(languageCatalog.length, codeLanguages.length, '菜单目录与注册表长度必须一致');
  assert.equal(canonicalLanguage('js'), 'javascript');
  assert.equal(canonicalLanguage('C++'), 'cpp');
  assert.equal(canonicalLanguage('cs'), 'csharp');
  assert.equal(canonicalLanguage('cassandra'), 'cql');
  assert.equal(canonicalLanguage('tex'), 'latex');

  const cryHits = filterLanguageCatalog('cry');
  assert.ok(cryHits.some((x) => x.value === 'crystal'), '搜索 cry 应命中 crystal');
  const cqlHits = filterLanguageCatalog('cql');
  assert.ok(cqlHits.some((x) => x.value === 'cql'), '搜索 cql 应命中 CQL');
  const luaHits = filterLanguageCatalog('lua');
  assert.equal(luaHits[0]?.value, 'lua', '精确搜索 lua 应排首位');

  // 逐一验证每个语言的懒加载 loader 不报错且返回合法 LanguageSupport
  const broken = [];
  for (const desc of codeLanguages) {
    try {
      const support = await desc.load();
      if (!support || !support.language) broken.push(`${desc.name}: empty support`);
    } catch (err) {
      broken.push(`${desc.name}: ${err?.message || err}`);
    }
  }
  assert.deepEqual(broken, [], `以下语言 loader 失败:\n${broken.join('\n')}`);
});

test('findFootnoteRefPos 定位正文脚注引用并跳过代码块与定义行，锚点与脚注回跳逻辑完备', () => {
  const sample = [
    '# Plume 使用指南',
    '',
    '```markdown',
    '示例代码里的 [^demo] 不应命中',
    '```',
    '',
    '正文里的引用[^demo]在这里。',
    '',
    '[^demo]: 这里是脚注说明内容。',
  ].join('\n');
  const st = EditorState.create({ doc: sample });
  const defLine = st.doc.lines;
  const refPos = findFootnoteRefPos(st.doc, 'demo', defLine);
  assert.ok(refPos > 0, '必须找到正文中的 [^demo]');
  assert.equal(st.doc.lineAt(refPos).number, 7, '必须命中正文第 7 行而非代码块第 4 行');
  assert.equal(st.doc.sliceString(refPos, refPos + 7), '[^demo]');

  const runtimeSrc = fs.readFileSync(path.join(ROOT, 'src/editor/runtime.js'), 'utf8');
  const ctxSrc = fs.readFileSync(path.join(ROOT, 'src/editor/editor-context.js'), 'utf8');
  const rwSrc = fs.readFileSync(path.join(ROOT, 'src/editor/rich-widgets.js'), 'utf8');
  assert.ok(runtimeSrc.includes('e.id.toLowerCase() === lower'), 'headingPosBySlug 必须支持大小写不敏感兜底匹配');
  assert.ok(ctxSrc.includes('targetView.state.readOnly'), '阅读模式点击链接应直接跳转');
  assert.ok(rwSrc.includes("back.className = 'cm-fn-back'"), 'FootnoteDefWidget 必须渲染返回正文按钮');
});

test('标签栏新建不直接落盘：支持未命名内存标签多开、自由切换、不污染会话，且另存后原地转为磁盘标签', async () => {
  const tabsVue = fs.readFileSync(path.join(ROOT, 'src/components/DocumentTabs.vue'), 'utf8');
  assert.equal(/api\.fileOps\.create/.test(tabsVue), false, '标签栏 + 不应直接调用 createFsEntry 在旧目录下写盘');

  const store = new Map();
  const storage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  const state = { path: 'C:/docs/a.md', dir: 'C:/docs', dirty: false, untitledId: null, untitledTitle: '' };
  let curState = EditorState.create({ doc: 'doc-a' });
  const view = { get state() { return curState; } };
  let synced = [];
  const shell = { syncTabs: (list) => { synced = list; } };
  const samePath = (a, b) => !!a && !!b && String(a).toLowerCase() === String(b).toLowerCase();
  let settleCalls = 0;
  let allowSettle = true;
  const loaded = [];

  const mgr = createTabsManager({
    state,
    view,
    shell,
    samePath,
    settleCurrentDocument: async () => {
      settleCalls++;
      return allowSettle;
    },
    openDiskDoc: (r) => {
      state.path = r.path;
      state.untitledId = null;
      state.untitledTitle = '';
      state.dirty = false;
      curState = EditorState.create({ doc: r.content });
      mgr.syncTabs();
    },
    loadDoc: (c, p, opts = {}) => {
      loaded.push({ c, p, untitled: !!opts.untitledTab });
      if (opts.untitledTab) {
        state.path = null;
        state.untitledId = opts.untitledTab.path;
        state.untitledTitle = opts.untitledTab.title;
        state.dirty = !!opts.untitledTab.dirty;
        curState = opts.untitledTab.editorState || EditorState.create({ doc: '' });
      } else {
        state.path = p;
        state.untitledId = null;
        state.untitledTitle = '';
        state.dirty = false;
        curState = EditorState.create({ doc: c });
      }
      mgr.syncTabs();
    },
    flash: () => {},
    storage,
    getStudio: () => ({ readFile: async (p) => ({ path: p, content: 'disk:' + p }) }),
  });

  mgr.snapshotDocumentTab('C:/docs/a.md');
  const u1 = mgr.createUntitledTab();
  const u2 = mgr.createUntitledTab();
  assert.equal(u1.title, '未命名.md');
  assert.equal(u2.title, '未命名 2.md');

  // 切换到 u1 并模拟用户输入（脏未保存）
  state.path = null;
  state.untitledId = u1.path;
  state.untitledTitle = u1.title;
  state.dirty = true;
  curState = EditorState.create({ doc: '草稿正文' });
  mgr.snapshotDocumentTab(u1.path);
  mgr.syncTabs();

  // 会话存储不得写入 untitled:// 假路径
  const savedSession = JSON.parse(storage.getItem('plume.session.v1') || '{}');
  assert.deepEqual(savedSession.tabs, ['C:/docs/a.md']);

  // 从脏未命名标签切去磁盘标签 a.md 不打断弹窗，且切回来内容完整保留
  const settleBefore = settleCalls;
  await mgr.openTab('C:/docs/a.md');
  assert.equal(settleCalls, settleBefore, '未命名标签切去其他标签不应触发保存拦截弹窗');
  await mgr.openTab(u1.path);
  assert.equal(curState.doc.toString(), '草稿正文', '切回未命名标签必须恢复内存编辑内容');
  assert.equal(state.dirty, true);

  // 关闭脏未命名标签时必须触发保存确认；用户取消则标签保留
  const settleBeforeClose = settleCalls;
  allowSettle = false;
  await mgr.closeTab(u1.path);
  assert.equal(settleCalls, settleBeforeClose + 1, '关闭脏未命名标签必须询问保存');
  assert.ok(mgr.documentTabs.some((t) => t.path === u1.path), '取消关闭后未命名标签不得丢失');

  // 另存为后，未命名标签在原地替换为真实磁盘路径
  mgr.replaceTabPath(u1.path, 'D:/notes/final.md');
  state.path = 'D:/notes/final.md';
  state.untitledId = null;
  mgr.syncTabs();
  assert.equal(mgr.documentTabs[1].path, 'D:/notes/final.md', '另存为后应在原位置替换为真实磁盘路径');
  assert.equal(Boolean(mgr.documentTabs[1].untitled), false);
  assert.ok(synced.some((t) => t.path === 'D:/notes/final.md' && t.active));
});

test('专注模式 computeFocusRange 按真实可视区聚焦（光标离屏取屏中段、代码块整块高亮）且具备两侧变灰样式', () => {
  const lines = [];
  for (let i = 1; i <= 60; i++) {
    lines.push(`第 ${i} 段内容`);
    lines.push('');
  }
  const codeStartLine = lines.length + 1;
  lines.push('```js', 'const a = 1;', '', 'const b = 2;', '```', '');
  const docText = lines.join('\n');
  const st = EditorState.create({ doc: docText, selection: { anchor: 0 } });

  // 模拟每行 30px、屏幕高 300px，滚动到 y = 1200（对应第 41~51 行），光标仍在第 1 行（屏外）
  const mockView = {
    state: st,
    scrollDOM: { scrollTop: 1200, clientHeight: 300 },
    visibleRanges: [{ from: 0, to: st.doc.length }],
    lineBlockAtHeight: (y) => {
      const ln = Math.max(1, Math.min(st.doc.lines, Math.floor(y / 30) + 1));
      const line = st.doc.line(ln);
      return { from: line.from, to: line.to };
    },
  };
  const offScreenFocus = computeFocusRange(mockView, st);
  const focusedLine = st.doc.lineAt(offScreenFocus.from).number;
  assert.ok(focusedLine >= 41 && focusedLine <= 51, `光标离屏时应聚焦屏幕可见段落而非第 1 行，实际第 ${focusedLine} 行`);

  // 光标落在含空行的代码块内部时，应覆盖整个代码围栏
  const insideCodePos = st.doc.line(codeStartLine + 1).from;
  const stCode = EditorState.create({ doc: docText, selection: { anchor: insideCodePos } });
  const codeRange = computeFocusRange({ state: stCode, visibleRanges: [{ from: 0, to: stCode.doc.length }] }, stCode);
  assert.equal(codeRange.from, stCode.doc.line(codeStartLine).from);
  assert.equal(codeRange.to, stCode.doc.line(codeStartLine + 4).to);

  const statusCss = fs.readFileSync(path.join(ROOT, 'src/editor/styles/statusbar.css'), 'utf8');
  const overlayCss = fs.readFileSync(path.join(ROOT, 'src/editor/styles/overlays.css'), 'utf8');
  assert.ok(/body\.focus-mode\s+#main::before[\s\S]*backdrop-filter:\s*blur\(/.test(statusCss), '专注模式上下边缘应具备毛玻璃模糊遮罩');
  assert.ok(/\.cm-dim\s*\{[^}]*filter:\s*blur\(/.test(overlayCss), '专注模式非当前段落应具备纵向模糊淡出');
  assert.equal(/\.cm-dim:hover/.test(overlayCss), false, '鼠标悬停在模糊段落上不应取消模糊');
  assert.equal(/body\.focus-mode\s+#main\s*,[\s\S]*background:\s*var\(--chrome-bg\)/.test(statusCss), false, '专注模式不应改变左右两侧背景色');
});

test('滚动防震荡：installStableTextMeasure 固定默认行高采样、专注模式仅发 refreshFocusOnly、DetailsWidget 过滤初次 toggle', () => {
  const lpSrc = fs.readFileSync(path.join(ROOT, 'src/editor/live-preview.js'), 'utf8');
  const bwSrc = fs.readFileSync(path.join(ROOT, 'src/editor/widgets/basic-widgets.js'), 'utf8');

  assert.ok(/export function installStableTextMeasure\(view\)/.test(lpSrc), 'live-preview 必须导出 installStableTextMeasure 防止 CM6 采样样式行高导致 heightMap 震荡');
  assert.ok(/installStableTextMeasure\(view\)/.test(lpSrc), 'livePreview 构造时必须挂载 installStableTextMeasure');
  assert.ok(/const refreshFocusOnly = StateEffect\.define\(\)/.test(lpSrc), '专注模式滚动刷新应使用独立的 refreshFocusOnly 效果');
  assert.ok(/effects:\s*refreshFocusOnly\.of\(null\)/.test(lpSrc), '专注模式滚动不得派发会重建 blockDecorations 的 refreshDecorations');
  const lpPluginCode = lpSrc.slice(lpSrc.indexOf('export const livePreview')).replace(/\/\/.*$/gm, '');
  assert.equal(/view\.requestMeasure\s*\(/.test(lpPluginCode), false, 'livePreview 插件内部禁止调用 view.requestMeasure');
  assert.ok(/if\s*\(details\.open\s*===\s*lastOpen\)\s*return/.test(bwSrc), 'DetailsWidget.toggle 必须过滤 toDOM 恢复 initialOpen 时的初次派发');
});

test('表格防误触：左侧留白由 .cm-table-wrap padding 承接拦截，跨表拖选/全选不展开源码，单光标与源码内选词正常展开', () => {
  const md = [
    '前文段落',
    '',
    '| 操作 | 快捷键 |',
    '| --- | --- |',
    '| 新建 | `Ctrl+N` |',
    '',
    '后文段落',
  ].join('\n');
  const baseState = EditorState.create({ doc: md });
  const tables = scanTables(baseState.doc);
  assert.equal(tables.length, 1);
  const t = tables[0];

  // 1. 单点光标在表外：不展开
  assert.equal(shouldExpandTableSource(EditorState.create({ doc: md, selection: { anchor: 0 } }), t), false);
  // 2. 单点光标进入表格行（如右键「编辑表格源码」或方向键切入）：展开源码
  assert.equal(shouldExpandTableSource(EditorState.create({ doc: md, selection: { anchor: t.from } }), t), true);
  assert.equal(shouldExpandTableSource(EditorState.create({ doc: md, selection: { anchor: t.to } }), t), true);
  // 3. 源码态下在表格内部局部选词：保留源码态
  assert.equal(
    shouldExpandTableSource(EditorState.create({ doc: md, selection: { anchor: t.from + 2, head: t.from + 4 } }), t),
    true,
  );
  // 4. 从上方段落拖选跨进表格：不展开源码
  assert.equal(
    shouldExpandTableSource(EditorState.create({ doc: md, selection: { anchor: 0, head: t.from + 10 } }), t),
    false,
  );
  // 5. Ctrl+A 全选或整表原子区间选中：不展开源码
  assert.equal(
    shouldExpandTableSource(EditorState.create({ doc: md, selection: { anchor: 0, head: md.length } }), t),
    false,
  );
  assert.equal(
    shouldExpandTableSource(EditorState.create({ doc: md, selection: { anchor: t.from, head: t.to } }), t),
    false,
  );

  // 6. CSS 与事件层：左右留白使用 padding 并同步工具栏缩进，mousedown 阻止冒泡
  const mdCss = fs.readFileSync(path.join(ROOT, 'src/editor/styles/markdown.css'), 'utf8');
  const twSrc = fs.readFileSync(path.join(ROOT, 'src/editor/widgets/table-widget.js'), 'utf8');
  assert.ok(/\.cm-table-wrap\s*\{[^}]*margin:\s*0;[^}]*padding:\s*var\(--space-md\)\s+var\(--gutter-x\);/s.test(mdCss));
  assert.ok(/\.cm-table-toolbar\s*\{[^}]*left:\s*var\(--gutter-x\);[^}]*right:\s*var\(--gutter-x\);/s.test(mdCss));
  assert.ok(/wrap\.addEventListener\('mousedown'[\s\S]*e\.preventDefault\(\);\s*e\.stopPropagation\(\);/.test(twSrc));
});

test('富文本粘贴 htmlToMarkdown：支持标题、行内格式、链接、嵌套/任务列表、表格与代码块，并跳过 IDE 高亮与纯文本', () => {
  const rich = [
    'Version:0.9\n<!--StartFragment-->',
    '<h2>项目概览</h2>',
    '<p>支持 <strong>加粗</strong>、<em>斜体</em>、<del>删除</del>、<mark>高亮</mark>、<code>a`b</code> 与 <a href="https://example.com">官网</a>。</p>',
    '<ul><li><input type="checkbox" checked> 已完成</li><li>待办<ul><li>子项</li></ul></li></ul>',
    '<table><thead><tr><th align="left">项</th><th align="right">值</th></tr></thead><tbody><tr><td>A|B</td><td>100</td></tr></tbody></table>',
    '<pre><code class="language-js">const x = 1;</code></pre>',
    '<blockquote><p>引用内容</p></blockquote>',
    '<!--EndFragment-->',
  ].join('');
  const md = htmlToMarkdown(rich);
  assert.ok(md.includes('## 项目概览'));
  assert.ok(md.includes('**加粗**'));
  assert.ok(md.includes('*斜体*'));
  assert.ok(md.includes('~~删除~~'));
  assert.ok(md.includes('==高亮=='));
  assert.ok(md.includes('``a`b``'));
  assert.ok(md.includes('[官网](https://example.com)'));
  assert.ok(md.includes('- [x] 已完成'));
  assert.ok(md.includes('  - 子项'));
  assert.ok(md.includes('| A\\|B | 100 |'));
  assert.ok(md.includes('| :--- | ---: |'));
  assert.ok(md.includes('```js\nconst x = 1;\n```'));
  assert.ok(md.includes('> 引用内容'));

  // 危险协议过滤
  const xss = htmlToMarkdown('<p><a href="javascript:alert(1)">点我</a></p>');
  assert.equal(xss, '点我');

  // 无富文本语义的纯 span / VS Code 代码高亮返回 null 交给原有逻辑
  assert.equal(htmlToMarkdown('<span>普通文字</span>'), null);
  assert.equal(
    htmlToMarkdown('<meta charset="utf-8"><div style="font-family: Consolas, monospace"><span>const a = 1;</span></div>'),
    null,
  );
});

test('悬浮查找面板 countSearchMatches 与 formatMatchCount 准确统计总数、当前序号与上限截断', () => {
  const doc = 'alpha beta alpha gamma alpha\nAlpha';
  const qInsensitive = new SearchQuery({ search: 'alpha', caseSensitive: false });
  const secondFrom = doc.indexOf('alpha', 5);
  const st = EditorState.create({ doc, selection: { anchor: secondFrom, head: secondFrom + 5 } });
  const stats = countSearchMatches(st, qInsensitive);
  assert.deepEqual(stats, { total: 4, current: 2, capped: false });
  assert.equal(formatMatchCount(qInsensitive, stats), '2 / 4');

  const qSensitive = new SearchQuery({ search: 'alpha', caseSensitive: true });
  assert.equal(countSearchMatches(st, qSensitive).total, 3);

  const qMissing = new SearchQuery({ search: 'notfound' });
  const miss = countSearchMatches(st, qMissing);
  assert.equal(formatMatchCount(qMissing, miss), '无结果');

  const qBadRe = new SearchQuery({ search: '[unclosed', regexp: true });
  assert.equal(formatMatchCount(qBadRe, countSearchMatches(st, qBadRe)), '正则无效');

  const capped = countSearchMatches(st, qInsensitive, 2);
  assert.equal(capped.capped, true);
  assert.equal(formatMatchCount(qInsensitive, capped), '2 / 2+');
});

test('图片快捷属性 updateImageAttrs 正确读写 width 百分比与 align 并保留其他属性', () => {
  assert.equal(updateImageAttrs('![图](a.png)', { align: 'left' }), '![图](a.png){align=left}');
  assert.equal(
    updateImageAttrs('![图](a.png){align=left}', { width: '50%' }),
    '![图](a.png){width=50% align=left}',
  );
  assert.equal(
    updateImageAttrs('![图](a.png){width=50% align=left}', { width: '' }),
    '![图](a.png){align=left}',
  );
  assert.equal(
    updateImageAttrs('![图](a.png){width=75%}', { width: '' }),
    '![图](a.png)',
  );
});

test('标题自动编号 computeHeadingNumbers / applyHeadingNumbersToHtml / 公众号导出一致', async () => {
  const md = [
    '# 文档主标题',
    '## 第一节',
    '### 子节 A',
    '#### 三级小节',
    '### 子节 B',
    '## 第二节',
  ].join('\n');
  const st = EditorState.create({ doc: md });
  const items = buildOutline(st);
  const nums = computeHeadingNumbers(items);
  // 单 H1 不编号，H2 从 1. 起编
  assert.equal(nums.get(1), undefined);
  assert.equal(nums.get(2), '1.');
  assert.equal(nums.get(3), '1.1');
  assert.equal(nums.get(4), '1.1.1');
  assert.equal(nums.get(5), '1.2');
  assert.equal(nums.get(6), '2.');

  // 多 H1 时从 H1 起编
  const multiNums = computeHeadingNumbers([
    { level: 1, line: 1 },
    { level: 2, line: 2 },
    { level: 1, line: 3 },
  ]);
  assert.equal(multiNums.get(1), '1.');
  assert.equal(multiNums.get(2), '1.1');
  assert.equal(multiNums.get(3), '2.');

  // 导出 HTML 与公众号富文本注入 .plume-hnum
  const numbered = applyHeadingNumbersToHtml('<h1>主标题</h1><h2>一节</h2><h3>子节</h3>');
  assert.ok(!numbered.includes('<h1><span'));
  assert.ok(numbered.includes('<h2><span class="plume-hnum">1. </span>一节</h2>'));
  assert.ok(numbered.includes('<h3><span class="plume-hnum">1.1 </span>子节</h3>'));

  const wechat = await renderWeChatHtml(md, { themeId: 'white', headingNumbering: true });
  assert.ok(wechat.html.includes('1. </span>第一节'));
  assert.ok(wechat.html.includes('1.1 </span>子节 A'));
});

test('标签栏固定与拖拽排序：固定归组左侧、会话持久化、防跨组越界且关闭其他/右侧保留固定标签', async () => {
  const store = new Map();
  const storage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  const state = { path: 'C:/docs/a.md', dir: 'C:/docs', dirty: false, untitledId: null };
  let curSynced = [];
  const shell = { syncTabs: (list) => { curSynced = list; } };
  const samePath = (a, b) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
  const mgr = createTabsManager({
    state,
    view: { state: EditorState.create({ doc: '' }) },
    shell,
    samePath,
    settleCurrentDocument: async () => true,
    openDiskDoc: (r) => { state.path = r.path; mgr.ensureTab(r.path); },
    loadDoc: (_t, p) => { state.path = p; mgr.syncTabs(); },
    flash: () => {},
    storage,
    getStudio: () => ({ readFile: async (p) => ({ path: p, text: '' }) }),
  });
  mgr.ensureTab('C:/docs/a.md');
  mgr.ensureTab('C:/docs/b.md');
  mgr.ensureTab('C:/docs/c.md');

  // 固定 c.md 后应自动移到最左侧并写入会话 pinned
  assert.equal(mgr.togglePinTab('C:/docs/c.md'), true);
  assert.deepEqual(mgr.documentTabs.map((t) => t.path), ['C:/docs/c.md', 'C:/docs/a.md', 'C:/docs/b.md']);
  const session = JSON.parse(storage.getItem('plume.session.v1') || '{}');
  assert.deepEqual(session.pinned, ['C:/docs/c.md']);

  // 普通标签组内拖拽排序（b 拖到 a 之前），不允许跨组拖到固定标签前
  assert.equal(mgr.reorderTabs('C:/docs/b.md', 'C:/docs/c.md', false), false);
  assert.equal(mgr.reorderTabs('C:/docs/b.md', 'C:/docs/a.md', false), true);
  assert.deepEqual(mgr.documentTabs.map((t) => t.path), ['C:/docs/c.md', 'C:/docs/b.md', 'C:/docs/a.md']);

  // 关闭其他标签时必须保留固定标签 c.md
  await mgr.closeOtherTabs('C:/docs/a.md');
  assert.deepEqual(mgr.documentTabs.map((t) => t.path), ['C:/docs/c.md', 'C:/docs/a.md']);
  assert.equal(curSynced[0].pinned, true);
});

test('锚点与本地文档链接补全及路径解析：支持 ](#、[[、](./ 与带 #anchor 的相对 .md 跳转', () => {
  const aHit = matchLinkTrigger('参见 [概览](#第一', 10, 11);
  assert.equal(aHit?.kind, 'anchor');
  assert.equal(aHit?.query, '第一');

  const wHit = matchLinkTrigger('打开 [[指南', 0, 7);
  assert.equal(wHit?.kind, 'wikilink');
  assert.equal(wHit?.query, '指南');

  const dHit = matchLinkTrigger('详见 [说明](./sub/a', 0, 15);
  assert.equal(dHit?.kind, 'doclink');
  assert.equal(dHit?.query, './sub/a');

  const anchors = filterAnchorCandidates(
    [
      { level: 2, text: '第一章 概览' },
      { level: 3, text: '安装步骤' },
    ],
    '安装',
  );
  assert.equal(anchors.length, 1);
  assert.equal(anchors[0].slug, '安装步骤');

  assert.equal(computeRelativeDocPath('C:/docs/notes', 'C:/docs/notes/sub/a.md'), './sub/a.md');
  assert.equal(computeRelativeDocPath('C:/docs/notes', 'C:/docs/README.md'), '../README.md');

  const docs = filterDocCandidates(
    ['C:/docs/a.md', 'C:/docs/sub/guide.md', 'C:/docs/pic.png'],
    'guide',
    'C:/docs',
    'C:/docs/a.md',
  );
  assert.equal(docs.length, 1);
  assert.equal(docs[0].rel, './sub/guide.md');

  assert.deepEqual(
    resolveLocalLinkTarget('../sub/%E6%8C%87%E5%8D%97.md#安装', 'C:/docs/notes', 'C:/docs'),
    { path: 'C:/docs/sub/指南.md', anchor: '安装' },
  );
  assert.equal(resolveLocalLinkTarget('https://example.com/a.md', 'C:/docs', 'C:/docs'), null);
  assert.equal(resolveLocalLinkTarget('./pic.png', 'C:/docs', 'C:/docs'), null);
});

test('文件树排序与拖拽安全校验：目录始终置顶，支持名称/修改时间升降序并拦截非法嵌套拖拽', () => {
  const sample = [
    { name: 'b.md', dir: false, mtime: 200 },
    { name: 'a.md', dir: false, mtime: 500 },
    { name: 'sub', dir: true, mtime: 100 },
    { name: 'alpha', dir: true, mtime: 300 },
  ];
  assert.deepEqual(
    sortTreeEntries(sample, 'name-asc').map((e) => e.name),
    ['alpha', 'sub', 'a.md', 'b.md'],
  );
  assert.deepEqual(
    sortTreeEntries(sample, 'name-desc').map((e) => e.name),
    ['sub', 'alpha', 'b.md', 'a.md'],
  );
  assert.deepEqual(
    sortTreeEntries(sample, 'mtime-desc').map((e) => e.name),
    ['alpha', 'sub', 'a.md', 'b.md'],
  );
  assert.deepEqual(
    sortTreeEntries(sample, 'mtime-asc').map((e) => e.name),
    ['sub', 'alpha', 'b.md', 'a.md'],
  );

  assert.equal(canDropIntoDir('C:/ws/sub', 'C:/ws/sub'), false);
  assert.equal(canDropIntoDir('C:/ws/sub', 'C:/ws/sub/deep'), false);
  assert.equal(canDropIntoDir('C:/ws/sub/a.md', 'C:/ws/sub'), false);
  assert.equal(canDropIntoDir('C:/ws/sub/a.md', 'C:/ws'), true);
  assert.equal(canDropIntoDir('C:/ws/a.md', 'C:/ws/sub'), true);
});

test('本地未引用图片扫描：识别 Markdown 与 HTML 图片引用（含空格编码与相对路径）并准确筛出孤儿图', () => {
  const md = [
    '![图1](assets/used%20pic.png "说明")',
    '![](<assets/sub/kept.webp>)',
    '<img src="./assets/html-img.svg" width="120">',
    '![外链](https://example.com/remote.png)',
  ].join('\n');
  const refs = extractMarkdownImageRefs(md);
  assert.equal(refs.length, 4);

  const unused = findUnusedImageEntries(
    [
      { abs: 'C:/docs/assets/used pic.png', size: 1000 },
      { abs: 'C:/docs/assets/sub/kept.webp', size: 2000 },
      { abs: 'C:/docs/assets/html-img.svg', size: 500 },
      { abs: 'C:/docs/assets/orphan.png', size: 4096 },
    ],
    [{ path: 'C:/docs/note.md', content: md }],
  );
  assert.deepEqual(unused.map((u) => u.abs), ['C:/docs/assets/orphan.png']);
  assert.equal(formatByteSize(4096), '4.0 KB');
});

test('GitHub Issues 反馈模块：日志脱敏、URL 预填与超长截断及模板对齐', () => {
  const dirty = [
    '[2026-12-16] [ERROR] open C:\\Users\\Alice\\Desktop\\secret.md failed',
    'path=/Users/bob/notes.md token="abc123456" password=qwerty',
    'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig',
    'url=https://admin:pass123@img.example.com/api ghp_1234567890abcdef1234567890',
  ].join('\n');
  const clean = sanitizeFeedbackLogs(dirty);
  assert.ok(clean.includes('C:\\Users\\<user>\\Desktop\\secret.md'), 'Windows 路径用户名应脱敏');
  assert.ok(clean.includes('/Users/<user>/notes.md'), 'POSIX 路径用户名应脱敏');
  assert.equal(clean.includes('Alice'), false);
  assert.equal(clean.includes('bob'), false);
  assert.equal(clean.includes('abc123456'), false);
  assert.equal(clean.includes('qwerty'), false);
  assert.equal(clean.includes('eyJhbGciOiJIUzI1NiJ9'), false);
  assert.equal(clean.includes('pass123'), false);
  assert.equal(clean.includes('ghp_1234567890'), false);

  const env = formatEnvironmentBlock({
    version: '0.4.0',
    platform: 'windows',
    arch: 'x86_64',
    tauri: '2',
    theme: 'night',
    locale: 'zh-CN',
    userAgent: 'Mozilla/5.0 Chrome/131.0.0.0 Edg/131.0.2903.51',
  });
  assert.ok(env.includes('Plume: v0.4.0') && env.includes('windows (x86_64)') && env.includes('Edge 131.0.2903.51'));

  const bugRes = buildGitHubIssueUrl({
    type: 'bug',
    title: '折叠块滚动异常',
    summary: '展开后上滚跳动',
    environment: env,
    logs: dirty,
  });
  assert.equal(bugRes.logsTruncated, false);
  const bugUrl = new URL(bugRes.url);
  assert.equal(bugUrl.searchParams.get('template'), 'bug_report.yml');
  assert.equal(bugUrl.searchParams.get('labels'), 'bug');
  assert.equal(bugUrl.searchParams.get('title'), '[Bug] 折叠块滚动异常');
  assert.equal(bugUrl.searchParams.get('summary'), '展开后上滚跳动');
  assert.ok(bugUrl.searchParams.get('logs').includes('C:\\Users\\<user>\\'));

  const featRes = buildGitHubIssueUrl({
    type: 'feature',
    title: '[Feature] 自定义导出页眉',
    summary: '希望 PDF 带页码',
    environment: env,
    logs: dirty,
  });
  const featUrl = new URL(featRes.url);
  assert.equal(featUrl.searchParams.get('template'), 'feature_request.yml');
  assert.equal(featUrl.searchParams.get('labels'), 'enhancement');
  assert.equal(featUrl.searchParams.get('title'), '[Feature] 自定义导出页眉');
  assert.equal(featUrl.searchParams.get('problem'), '希望 PDF 带页码');
  assert.equal(featUrl.searchParams.get('logs'), null, '功能建议不应附带错误日志');

  // 超长日志截断：保证不超过 maxUrlLength 且保留最新末尾行
  const hugeLog = Array.from({ length: 120 }, (_, i) => `[ERROR] 第 ${i + 1} 条测试日志 detail=payload-${i + 1}`).join('\n');
  const trimmed = buildGitHubIssueUrl({
    type: 'bug',
    title: '长日志截断测试',
    environment: env,
    logs: hugeLog,
    maxUrlLength: 1800,
  });
  assert.equal(trimmed.logsTruncated, true);
  assert.ok(trimmed.url.length <= 1800, `截断后 URL 长度应 <= 1800，实际 ${trimmed.url.length}`);
  const trimmedLogs = new URL(trimmed.url).searchParams.get('logs') || '';
  assert.ok(trimmedLogs.includes('第 120 条测试日志'), '应保留日志末尾最新记录');

  const clip = buildDiagnosticClipboardText({ environment: env, logs: dirty });
  assert.ok(clip.includes('Plume: v0.4.0') && clip.includes('C:\\Users\\<user>\\') && !clip.includes('Alice'));

  // 确认模板文件与菜单/命令面板接入完备
  const tplDir = path.join(ROOT, '.github/ISSUE_TEMPLATE');
  const bugTpl = fs.readFileSync(path.join(tplDir, 'bug_report.yml'), 'utf8');
  const featTpl = fs.readFileSync(path.join(tplDir, 'feature_request.yml'), 'utf8');
  const cfgTpl = fs.readFileSync(path.join(tplDir, 'config.yml'), 'utf8');
  assert.ok(bugTpl.includes('id: summary') && bugTpl.includes('id: environment') && bugTpl.includes('id: logs'));
  assert.ok(featTpl.includes('id: problem') && featTpl.includes('id: environment'));
  assert.ok(cfgTpl.includes('USAGE.md'));
  assert.ok(buildPaletteCommands().some((c) => c.cmd === 'feedback'));
});

test('多标签切换保持阅读进度：切离保存 scrollSnapshot、setState 前归零 scrollTop 防漂移、防快速连切覆盖且淘汰后仍可恢复', async () => {
  const samePath = (a, b) => String(a || '').replace(/\\/g, '/').toLowerCase() === String(b || '').replace(/\\/g, '/').toLowerCase();
  const fakeScrollEffect = StateEffect.define();
  const historySlot = new Compartment();
  const readOnlySlot = new Compartment();
  const state = { path: null, dir: null, dirty: false, autosave: false, eol: '\n', bom: false, encoding: 'utf-8' };
  const scrollDOM = { scrollTop: 0, scrollLeft: 0 };
  const events = [];
  let pendingMeasureWrites = [];

  const makeDoc = (label, lines = 120) =>
    Array.from({ length: lines }, (_, i) => `${label} 第 ${i + 1} 行内容用于验证多标签滚动位置恢复`).join('\n');
  const diskFiles = new Map([
    ['C:/docs/doc1.md', makeDoc('DOC1', 200)],
    ['C:/docs/doc2.md', makeDoc('DOC2', 180)],
  ]);
  for (let i = 3; i <= 12; i++) {
    diskFiles.set(`C:/docs/doc${i}.md`, makeDoc(`DOC${i}`, 60));
  }

  let currentState = EditorState.create({
    doc: '',
    extensions: [historySlot.of([]), readOnlySlot.of([])],
  });
  const viewState = { scrollTarget: null };
  const dispatchedEffects = [];
  const scrollTopAtSetState = [];

  const view = {
    scrollDOM,
    viewState,
    get state() {
      return currentState;
    },
    setState(next) {
      scrollTopAtSetState.push(scrollDOM.scrollTop);
      events.push({ type: 'setState', scrollTop: scrollDOM.scrollTop });
      currentState = next;
    },
    scrollSnapshot() {
      const top = scrollDOM.scrollTop;
      const lineNum = Math.max(1, Math.min(currentState.doc.lines, Math.floor(top / 28) + 1));
      const line = currentState.doc.line(lineNum);
      const yMargin = (lineNum - 1) * 28 - top;
      return fakeScrollEffect.of({
        range: { head: line.from, anchor: line.from },
        yMargin,
        xMargin: scrollDOM.scrollLeft,
        isSnapshot: true,
      });
    },
    dispatch(spec) {
      const effects = spec.effects ? (Array.isArray(spec.effects) ? spec.effects : [spec.effects]) : [];
      currentState = currentState.update(spec).state;
      dispatchedEffects.push(effects);
      const snap = effects.find((e) => e.is?.(fakeScrollEffect));
      if (snap) {
        viewState.scrollTarget = snap.value;
      } else if (spec.scrollIntoView) {
        viewState.scrollTarget = null;
        scrollDOM.scrollTop = 0;
        scrollDOM.scrollLeft = 0;
      }
    },
    requestMeasure(req) {
      pendingMeasureWrites.push(() => {
        if (viewState.scrollTarget?.isSnapshot) {
          const pos = Math.min(viewState.scrollTarget.range.head, currentState.doc.length);
          const lineNum = currentState.doc.lineAt(pos).number;
          scrollDOM.scrollTop = (lineNum - 1) * 28 - viewState.scrollTarget.yMargin;
          scrollDOM.scrollLeft = viewState.scrollTarget.xMargin;
          viewState.scrollTarget = null;
        }
        req?.read?.(view);
        req?.write?.(null, view);
      });
    },
  };

  const flushMeasure = () => {
    const queue = pendingMeasureWrites;
    pendingMeasureWrites = [];
    for (const fn of queue) fn();
  };

  const shell = {
    readMode: false,
    sourceMode: false,
    syncTabs: () => {},
    setWordGoal: () => {},
    setSaveError: () => {},
    bumpFileTree: () => {},
  };

  const prevRaf = globalThis.requestAnimationFrame;
  const prevWindow = globalThis.window;
  globalThis.requestAnimationFrame = (cb) => {
    cb(0);
    return 1;
  };
  globalThis.window = {};

  try {
    let fileIO = null;
    const tabs = createTabsManager({
      state,
      view,
      shell,
      samePath,
      settleCurrentDocument: async () => true,
      openDiskDoc: (r, opts) => fileIO.openDiskDoc(r, opts),
      loadDoc: (c, p, opts) => fileIO.loadDoc(c, p, opts),
      flash: () => {},
      storage: createMockStorage(),
      getStudio: () => ({
        readFile: async (p) => ({ path: p, content: diskFiles.get(p), encoding: 'utf-8' }),
      }),
    });
    fileIO = createFileIO({
      state,
      view,
      shell,
      historySlot,
      readOnlySlot,
      tabs,
      samePath,
      setDirty: (v) => { state.dirty = v; },
      writeDraft: () => {},
      settleCurrentDocument: async () => true,
      setDocBase: () => {},
      cancelCellEditor: () => {},
      forgetMissingPastes: () => {},
      settlePastedImages: async (c) => c,
      getWordGoal: () => 0,
      updateStatus: () => {},
      renderOutline: () => {},
      sidebarVisible: () => false,
      sideView: () => 'outline',
      openSheet: () => {},
      flash: () => {},
    });

    // 1. 打开 doc1 并滚动到 1840px
    fileIO.openDiskDoc({ path: 'C:/docs/doc1.md', content: diskFiles.get('C:/docs/doc1.md'), encoding: 'utf-8' });
    flushMeasure();
    scrollDOM.scrollTop = 1840;

    // 2. 打开 doc2 并滚动到 620px
    fileIO.openDiskDoc({ path: 'C:/docs/doc2.md', content: diskFiles.get('C:/docs/doc2.md'), encoding: 'utf-8' });
    flushMeasure();
    assert.equal(scrollDOM.scrollTop, 0, '首次打开新文档应停在顶部');
    scrollDOM.scrollTop = 620;

    // 3. 切回 doc1：setState 前 scrollTop 必须先归零（防止 CM6 重建 HeightOracle 后正向漂移/锁死文末），
    //    且 measure 后精确恢复到 1840px
    await tabs.openTab('C:/docs/doc1.md');
    assert.equal(scrollTopAtSetState.at(-1), 0, 'view.setState 前共享 scrollDOM.scrollTop 必须先归零');
    flushMeasure();
    assert.equal(scrollDOM.scrollTop, 1840, '切回 doc1 必须恢复原阅读位置 1840px');

    // 4. 频繁往返切换多次，两边进度不得漂移或滑向末尾
    for (let round = 0; round < 5; round++) {
      await tabs.openTab('C:/docs/doc2.md');
      assert.equal(scrollTopAtSetState.at(-1), 0);
      flushMeasure();
      assert.equal(scrollDOM.scrollTop, 620, `第 ${round + 1} 轮切回 doc2 应保持 620px`);

      await tabs.openTab('C:/docs/doc1.md');
      assert.equal(scrollTopAtSetState.at(-1), 0);
      flushMeasure();
      assert.equal(scrollDOM.scrollTop, 1840, `第 ${round + 1} 轮切回 doc1 应保持 1840px`);
    }

    // 5. 快速连切保护：切到 doc2 后在 measure 尚未落地前立刻切回 doc1，doc2 的 620px 快照不得被 0 覆盖
    await tabs.openTab('C:/docs/doc2.md');
    assert.equal(scrollDOM.scrollTop, 0, 'measure 尚未落地前 scrollTop 仍为 0');
    await tabs.openTab('C:/docs/doc1.md');
    flushMeasure();
    assert.equal(scrollDOM.scrollTop, 1840, '快速连切回 doc1 仍保持 1840px');
    await tabs.openTab('C:/docs/doc2.md');
    flushMeasure();
    assert.equal(scrollDOM.scrollTop, 620, '快速连切后 doc2 原先的 620px 快照不得丢失');

    // 6. 打开超过 MAX_CACHED_TAB_STATES (8) 个标签触发 LRU 淘汰 doc1.editorState 后，再切回 doc1 仍可恢复进度
    for (let i = 3; i <= 12; i++) {
      fileIO.openDiskDoc({ path: `C:/docs/doc${i}.md`, content: diskFiles.get(`C:/docs/doc${i}.md`), encoding: 'utf-8' });
      flushMeasure();
    }
    const doc1Tab = tabs.documentTabs.find((t) => samePath(t.path, 'C:/docs/doc1.md'));
    assert.equal(doc1Tab.editorState, null, '超过 LRU 上限后 doc1.editorState 应被淘汰释放内存');
    assert.ok(doc1Tab.scrollSnapshot, 'LRU 淘汰 editorState 时应保留 scrollSnapshot');
    await tabs.openTab('C:/docs/doc1.md');
    flushMeasure();
    assert.equal(scrollDOM.scrollTop, 1840, 'editorState 淘汰后重新打开 doc1 仍应恢复 1840px');

    // 7. restoreScroll: false（分栏提升/互换场景）不得注入旧标签的滚动快照
    const beforeCount = dispatchedEffects.length;
    fileIO.loadDoc(diskFiles.get('C:/docs/doc2.md'), 'C:/docs/doc2.md', { snapshotOld: false, restoreScroll: false });
    const latestEffects = dispatchedEffects.slice(beforeCount).flat();
    assert.equal(
      latestEffects.some((e) => e.is?.(fakeScrollEffect)),
      false,
      'restoreScroll:false 时不应派发缓存的 scrollSnapshot',
    );
  } finally {
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.window = prevWindow;
  }
});

test('fs-ops-ui openTreePath 点击当前已打开主栏文件时直接聚焦返回，不重复触发重载', async () => {
  let readCalls = 0;
  let openCalls = 0;
  let focusedPane = null;
  let viewFocused = 0;
  const prevWindow = globalThis.window;
  globalThis.window = {
    studio: {
      readFile: async (p) => {
        readCalls++;
        return { path: p, content: '# hi', encoding: 'utf-8' };
      },
    },
  };
  try {
    const fsOps = createFsOpsUI({
      state: { path: 'C:\\docs\\a.md', dir: 'C:\\docs', dirty: false },
      shell: { dir: 'C:\\docs', bumpFileTree: () => {} },
      getPrimaryView: () => ({ focus: () => { viewFocused++; } }),
      getSplitState: () => ({ path: null }),
      getSplitView: () => null,
      setDirty: () => {},
      syncWindowChrome: () => {},
      settleCurrentDocument: async () => true,
      settleSplitDocument: async () => true,
      closeSplit: async () => true,
      loadDoc: () => {},
      openDiskDoc: () => { openCalls++; },
      focusPane: (p) => { focusedPane = p; },
      recordJumpOrigin: () => {},
      remapDocumentTabs: () => {},
      removeDocumentTabsUnder: () => {},
      syncTabs: () => {},
      openSheet: () => {},
      closeSettings: () => {},
      flash: () => {},
    });
    await fsOps.openTreePath('c:/docs/A.md');
    assert.equal(readCalls, 0, '点击当前活动文件不应重复读盘');
    assert.equal(openCalls, 0, '点击当前活动文件不应重复调用 openDiskDoc');
    assert.equal(focusedPane, 'primary');
    assert.equal(viewFocused, 1);
  } finally {
    globalThis.window = prevWindow;
  }
});

/* ---------------- 全仓审查新增单测：安全防护、多标签/分栏一致性与性能契约 ---------------- */

test('inline-text：renderTex 错误信息 HTML 转义防 XSS，且 plainInline 剥离嵌套标记与转义符', async () => {
  // 未就绪态同样转义 < > "
  const pending = renderTex('<img src=x onerror=alert(1)>', false);
  assert.ok(!pending.includes('<img'), '未就绪占位必须转义 HTML 标签');

  await ensureKatex();
  // 即使极端输入触发异常或渲染错误，输出也不得包含未转义可执行标签
  const rendered = renderTex('\\invalidcmd{<script>alert(1)</script>}', false);
  assert.ok(!rendered.includes('<script>'), 'KaTeX 错误渲染不得包含裸 <script>');

  assert.equal(plainInline('## **加粗 `code` 与 [链接](https://a.com)** \\*星号\\*'), '## 加粗 code 与 链接 *星号*');
  assert.equal(plainInline('<kbd>Ctrl</kbd>+<u>S</u> ==高亮== ^上标^ ~下标~'), 'Ctrl+S 高亮 上标 下标');
});

test('htmlToMarkdown 拦截空白混淆危险协议（java&#x09;script: / data:text/html）并放行合法 data:image', () => {
  assert.equal(decodeHtmlEntities('&ldquo;Plume&rdquo; &#x31;&#48;'), '“Plume” 10');

  const tabJs = htmlToMarkdown('<p><a href="java&#x09;script:alert(1)">点我</a></p>');
  assert.equal(tabJs, '点我', '含制表符混淆的 javascript: 协议必须被剥离');

  const dataHtml = htmlToMarkdown('<p><a href="data:text/html,<script>alert(1)</script>">危险</a></p>');
  assert.equal(dataHtml, '危险', '超链接上的 data:text/html 必须被剥离');

  const badImg = htmlToMarkdown('<p><img src="data:text/html,evil" alt="x">正文</p>');
  assert.equal(badImg, '正文', '图片上的非图像 data: 协议必须被丢弃');

  const okImg = htmlToMarkdown('<p><img src="data:image/png;base64,iVBORw0KGgo=" alt="图"></p>');
  assert.equal(okImg, '![图](data:image/png;base64,iVBORw0KGgo=)');
});

test('outline.js：按 doc 命中 WeakMap 缓存、兼容首行 BOM Front Matter，且 Setext 标题不误判列表/引用/分割线', () => {
  const md = [
    '\uFEFF---',
    'title: 带 BOM 的文首信息',
    '---',
    '',
    '主标题 Setext H1',
    '================',
    '',
    '- 紧挨分割线的列表项',
    '---',
    '',
    '> 紧挨分割线的引用',
    '---',
    '',
    '小节 Setext H2',
    '--------------',
  ].join('\n');
  const st = EditorState.create({ doc: md });
  const first = buildOutline(st);
  const second = buildOutline(st);
  assert.equal(first, second, '同一不可变 doc 应直接命中 WeakMap 缓存复用引用');
  assert.deepEqual(
    first.map((h) => ({ level: h.level, text: h.text })),
    [
      { level: 1, text: '主标题 Setext H1' },
      { level: 2, text: '小节 Setext H2' },
    ],
  );
  const nums1 = computeHeadingNumbers(first);
  const nums2 = computeHeadingNumbers(first);
  assert.equal(nums1, nums2, '同一标题数组的自动编号 Map 也应命中缓存');
});

test('markdown-render 支持 Setext 标题、多反引号代码 span 与代码块内伪引用定义隔离', () => {
  const md = [
    '[toc]',
    '',
    '文档大标题',
    '========',
    '',
    '包含 ``a`b`` 多反引号行内代码与 [真链接][real] 以及 [假链接][fake]。',
    '',
    '二级章节',
    '--------',
    '',
    '```md',
    '[fake]: https://evil.example.com',
    '```',
    '',
    '[real]: https://plume.example.com "官网"',
  ].join('\n');
  const html = renderMarkdown(md);
  assert.ok(html.includes('<h1 id="文档大标题">文档大标题</h1>'), 'Setext === 应渲染为 h1');
  assert.ok(html.includes('<h2 id="二级章节">二级章节</h2>'), 'Setext --- 应渲染为 h2');
  assert.ok(html.includes('href="#文档大标题"') && html.includes('href="#二级章节"'), '[toc] 应包含 Setext 标题');
  assert.ok(html.includes('<code>a`b</code>'), '双反引号包裹单反引号应正确闭合');
  assert.ok(html.includes('href="https://plume.example.com"'));
  assert.ok(!html.includes('href="https://evil.example.com"'), '围栏代码块内的 [fake]: 定义不得污染正文链接');
});

test('EPUB 3 严格 XHTML 布尔属性规范化与 XML 1.0 非法控制字符剔除', () => {
  assert.equal(escapeXml('合法\x00\x07\x1b<文本>&'), '合法&lt;文本&gt;&amp;');

  const md = [
    '- [x] 已完成事项\x07',
    '- [ ] 待办事项',
    '',
    '<details open>',
    '<summary>折叠概要</summary>',
    '正文',
    '</details>',
  ].join('\n');

  const epubRaw = Buffer.from(markdownToEpub(md, '测试\x00书名')).toString('utf8');
  const chapMarker = 'OEBPS/chap.xhtml';
  const chapPos = epubRaw.indexOf(chapMarker);
  assert.ok(chapPos >= 0);
  const chapXmlStart = epubRaw.indexOf('<?xml', chapPos);
  const chapXmlEnd = epubRaw.indexOf('</html>', chapXmlStart) + '</html>'.length;
  const chapXml = epubRaw.slice(chapXmlStart, chapXmlEnd);
  assert.equal(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(chapXml), false, 'EPUB chap.xhtml 不得残留非法控制字符');
  assert.ok(chapXml.includes('disabled="disabled"') && chapXml.includes('checked="checked"'), 'XHTML input 布尔属性必须带显式值');
  assert.ok(chapXml.includes('<details open="open">'), 'XHTML details open 属性必须带显式值');

  const docxXml = Buffer.from(markdownToDocx('段落含控制符\x00\x1f正常文字')).toString('utf8');
  assert.ok(docxXml.includes('段落含控制符正常文字'));
});

test('computeExportBaseName 兼容 .md / .markdown / .txt 与多开未命名标签标题', () => {
  assert.equal(computeExportBaseName({ path: 'C:\\notes\\架构方案.markdown', untitledTitle: '' }), '架构方案');
  assert.equal(computeExportBaseName({ path: '/tmp/readme.TXT', untitledTitle: '' }), 'readme');
  assert.equal(computeExportBaseName({ path: null, untitledTitle: '未命名 2.md' }), '未命名 2');
  assert.equal(computeExportBaseName({ path: null, untitledTitle: '' }), '未命名');
});

test('doc-format 单趟零分配检测 LF / CRLF / BOM 并无损往返序列化', () => {
  assert.equal(withTrailingBlank('a\r\nb'), 'a\nb\n');
  assert.equal(withTrailingBlank(''), '');

  const crlfBom = '\uFEFF第一行\r\n第二行\r\n第三行\n';
  const fmt1 = detectDocFormat(crlfBom);
  assert.deepEqual(fmt1, { bom: true, eol: '\r\n' });
  assert.equal(serializeForDisk('A\nB\n', fmt1), '\uFEFFA\r\nB\r\n');

  const lfPlain = 'line1\nline2\r\nline3\n';
  const fmt2 = detectDocFormat(lfPlain);
  assert.deepEqual(fmt2, { bom: false, eol: '\n' });
  assert.equal(serializeForDisk('A\nB\n', fmt2), 'A\nB\n');
});

test('status-bar-sync countWords 支持直接扫描 CodeMirror Text 分片树且与字符串统计严格一致', () => {
  // 构造超过单个 TextLeaf 分片尺寸的长中英混排文档，验证跨 chunk 边界单词不被劈裂重复计数
  const unit = "Plume 编辑器 supports don't, user_name, high-speed 渲染与 한국어 カタカナ 2026! ";
  const bigStr = unit.repeat(1200);
  const cmDoc = EditorState.create({ doc: bigStr }).doc;

  let toStringCalled = 0;
  const origToString = cmDoc.toString.bind(cmDoc);
  cmDoc.toString = () => {
    toStringCalled++;
    return origToString();
  };

  const fromRope = countWords(cmDoc);
  assert.equal(toStringCalled, 0, 'countWords(doc) 应直接遍历 Text 分片而不触发 doc.toString()');
  assert.equal(fromRope, countWords(bigStr), 'Text 分片树计数必须与完整字符串计数分毫不差');
  assert.equal(countNonWhitespace(' a \n\t 中文 \u3000 b '), 4);
});

test('blockDecorations 热路径：无 <details> 文档按键零 doc.toString()，正文移光标复用缓存', () => {
  const md = Array.from({ length: 120 }, (_, i) => `第 ${i + 1} 段普通正文与 **粗体** 内容。`).join('\n\n');
  let st = EditorState.create({
    doc: md,
    selection: { anchor: 0 },
    extensions: [sourceModeField, blockViewportField, blockDecorations],
  });

  // 模拟一次按键输入，监控新 doc 的 toString 是否被调用
  const tr = st.update({ changes: { from: 0, insert: '新' }, selection: { anchor: 1 } });
  let flattened = 0;
  const orig = tr.state.doc.toString.bind(tr.state.doc);
  tr.state.doc.toString = () => {
    flattened++;
    return orig();
  };
  // 再次移动光标到敏感块外触发或跳过检查
  st = tr.state;
  const beforeStats = blockDecorationStats();
  st = st.update({ selection: { anchor: 10 } }).state;
  const afterStats = blockDecorationStats();
  assert.equal(flattened, 0, '不含 <details> 的文档不应扁平化整篇 Text');
  assert.equal(afterStats.reused, beforeStats.reused + 1, '普通正文间移动光标应直接复用块级装饰');
});

test('HrWidget / TocWidget / FenceChipWidget / FenceLangWidget / FrontMatterWidget 偏移复用契约', () => {
  // 1. HrWidget 忽略偏移变化，不随上方打字重建 DOM
  assert.equal(new HrWidget(10).eq(new HrWidget(250)), true);

  // 2. TocWidget：仅标题偏移变化时 updateDOM 原地刷新坐标返回 true；标题文本/层级变化返回 false
  const h1 = [{ level: 1, text: '概览', pos: 10 }, { level: 2, text: '细节', pos: 40 }];
  const hMoved = [{ level: 1, text: '概览', pos: 22 }, { level: 2, text: '细节', pos: 52 }];
  const hRenamed = [{ level: 1, text: '概览（新）', pos: 22 }, { level: 2, text: '细节', pos: 52 }];
  const toc1 = new TocWidget(h1, 0);
  const tocMoved = new TocWidget(hMoved, 12);
  const tocRenamed = new TocWidget(hRenamed, 12);
  assert.equal(toc1.eq(new TocWidget(h1, 0)), true);
  assert.equal(toc1.eq(tocMoved), false);
  const fakeLinks = [{ _headingPos: 10 }, { _headingPos: 40 }];
  const fakeTocDom = { _tocFrom: 0, querySelectorAll: () => fakeLinks };
  assert.equal(tocMoved.updateDOM(fakeTocDom, null, toc1), true);
  assert.equal(fakeTocDom._tocFrom, 12);
  assert.deepEqual(fakeLinks.map((l) => l._headingPos), [22, 52]);
  assert.equal(tocRenamed.updateDOM(fakeTocDom, null, tocMoved), false);

  // 3. FenceChipWidget & FenceLangWidget：仅偏移变化时 updateDOM 原地刷新 _fenceMeta
  const chip1 = new FenceChipWidget('js', 0, 6, 20, 3, 5);
  const chipMoved = new FenceChipWidget('js', 10, 16, 30, 13, 15);
  const chipPy = new FenceChipWidget('py', 10, 16, 30, 13, 15);
  const chipDom = { _fenceMeta: { from: 0, codeFrom: 6, codeTo: 20, infoFrom: 3, infoTo: 5 } };
  assert.equal(chipMoved.updateDOM(chipDom, null, chip1), true);
  assert.deepEqual(chipDom._fenceMeta, { from: 10, codeFrom: 16, codeTo: 30, infoFrom: 13, infoTo: 15 });
  assert.equal(chipPy.updateDOM(chipDom, null, chipMoved), false);

  const lang1 = new FenceLangWidget('js', 3, 5, false);
  const langMoved = new FenceLangWidget('js', 13, 15, false);
  const langActive = new FenceLangWidget('js', 13, 15, true);
  const langDom = { _fenceMeta: { infoFrom: 3, infoTo: 5 } };
  assert.equal(langMoved.updateDOM(langDom, null, lang1), true);
  assert.deepEqual(langDom._fenceMeta, { infoFrom: 13, infoTo: 15 });
  assert.equal(langActive.updateDOM(langDom, null, langMoved), false);

  // 4. FrontMatterWidget 结构化相等比较
  const fm1 = new FrontMatterWidget([{ key: 'title', value: 'A' }], 0);
  const fm2 = new FrontMatterWidget([{ key: 'title', value: 'A' }], 0);
  const fm3 = new FrontMatterWidget([{ key: 'title', value: 'B' }], 0);
  assert.equal(fm1.eq(fm2), true);
  assert.equal(fm1.eq(fm3), false);
});

test('search-panel countSearchMatches 命中缓存后纯光标移动走二分定位，不重复扫描文档', () => {
  const text = 'target word and target again plus target end';
  const query = new SearchQuery({ search: 'target' });
  let cursorCalls = 0;
  const origGetCursor = query.getCursor.bind(query);
  query.getCursor = (st) => {
    cursorCalls++;
    return origGetCursor(st);
  };

  let st = EditorState.create({ doc: text, selection: { anchor: 0, head: 6 } });
  assert.deepEqual(countSearchMatches(st, query), { total: 3, current: 1, capped: false });
  assert.equal(cursorCalls, 1);

  // 仅移动选区到第 2、第 3 处匹配（state.doc 未变）：不得再次调 query.getCursor 扫全文
  const second = text.indexOf('target', 10);
  const third = text.lastIndexOf('target');
  st = st.update({ selection: { anchor: second, head: second + 6 } }).state;
  assert.deepEqual(countSearchMatches(st, query), { total: 3, current: 2, capped: false });
  st = st.update({ selection: { anchor: third + 2 } }).state;
  assert.deepEqual(countSearchMatches(st, query), { total: 3, current: 3, capped: false });
  assert.equal(cursorCalls, 1, '文档与查询未变时选区移动应 100% 命中缓存区间二分查找');
});

test('多开未命名标签草稿隔离：untitled://1 与 untitled://2 独立存储与清理，互不覆盖', () => {
  assert.equal(draftIdForPath(null), 'untitled');
  assert.equal(draftIdForPath('untitled://1'), 'untitled://1');
  assert.equal(draftIdForPath('untitled://2'), 'untitled://2');

  const prevStorage = globalThis.localStorage;
  const store = createMockStorage();
  globalThis.localStorage = store;
  const prevWin = globalThis.window;
  globalThis.window = { addEventListener() {} };
  try {
    const state = {
      path: null,
      untitledId: 'untitled://1',
      untitledTitle: '未命名.md',
      dirty: true,
      eol: '\n',
      bom: false,
      encoding: 'utf-8',
    };
    let docText = '第一篇未命名长草稿';
    const draftUI = createDraftUI({
      state,
      getView: () => ({ state: { doc: { toString: () => docText } } }),
      loadDoc: () => {},
      setDirty: () => {},
      openSheet: () => {},
      closeSettings: () => {},
      flash: () => {},
      countWords,
    });

    draftUI.writeDraft();

    // 切换到第二个未命名标签并写入草稿
    state.untitledId = 'untitled://2';
    state.untitledTitle = '未命名 2.md';
    docText = '第二篇未命名草稿';
    draftUI.writeDraft();

    const list = loadDraftList(store);
    assert.equal(list.length, 2, '两个未命名标签应各自拥有独立草稿条目');
    assert.ok(list.some((d) => d.id === 'untitled://1' && d.name === '未命名.md' && d.content === '第一篇未命名长草稿'));
    assert.ok(list.some((d) => d.id === 'untitled://2' && d.name === '未命名 2.md' && d.content === '第二篇未命名草稿'));

    // 第二个未命名标签另存或清理后，第一个未命名标签的草稿完好无损
    draftUI.clearDraft();
    const remain = loadDraftList(store);
    assert.equal(remain.length, 1);
    assert.equal(remain[0].id, 'untitled://1');
    assert.equal(remain[0].content, '第一篇未命名长草稿');
  } finally {
    globalThis.localStorage = prevStorage;
    globalThis.window = prevWin;
  }
});

test('tabs.replaceTabPath 在另存为时保留已固定（pinned）标签状态', () => {
  const state = { path: 'C:/docs/old.md' };
  const mgr = createTabsManager({
    state,
    view: { state: EditorState.create({ doc: '# pinned' }) },
    shell: { syncTabs: () => {} },
    samePath: (a, b) => !!a && !!b && a.toLowerCase() === b.toLowerCase(),
    settleCurrentDocument: async () => true,
    openDiskDoc: () => {},
    loadDoc: () => {},
    flash: () => {},
    storage: createMockStorage(),
  });
  mgr.ensureTab('C:/docs/old.md');
  mgr.togglePinTab('C:/docs/old.md');
  assert.equal(mgr.documentTabs[0].pinned, true);

  mgr.replaceTabPath('C:/docs/old.md', 'C:/docs/new.md');
  assert.equal(mgr.documentTabs[0].path, 'C:/docs/new.md');
  assert.equal(mgr.documentTabs[0].pinned, true, '已固定标签另存为新路径后仍应保持固定态');
});

test('openUnusedImagesModal 优先扫描工作区根目录（getRootDir）而非仅限当前子目录', async () => {
  const prevWin = globalThis.window;
  const scannedRoots = [];
  globalThis.window = {
    studio: {
      scanUnusedImages: async (rootDir) => {
        scannedRoots.push(rootDir);
        return { scanned_docs: 5, scanned_images: 3, unused: [] };
      },
    },
  };
  try {
    await openUnusedImagesModal({
      state: { dir: 'C:/workspace/chapter1', path: 'C:/workspace/chapter1/intro.md' },
      view: { state: { doc: { toString: () => '' } } },
      openSheet: () => {},
      flash: () => {},
      currentImageFolder: () => 'assets',
      getRootDir: () => 'C:/workspace',
    });
    assert.deepEqual(scannedRoots, ['C:/workspace'], '应以工作区根目录扫描，防止误删父目录或其他子目录引用的图片');
  } finally {
    globalThis.window = prevWin;
  }
});

test('quick-open 正确展示后台未命名标签标题并通过 openTab / openPath 分发（避免分栏重复打开）', async () => {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevRaf = globalThis.requestAnimationFrame;
  const makeEl = (tag) => {
    const listeners = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      className: '',
      value: '',
      textContent: '',
      children: [],
      append(...ns) { this.children.push(...ns); },
      appendChild(n) { this.children.push(n); return n; },
      replaceChildren(...ns) { this.children = [...ns]; },
      setAttribute() {},
      addEventListener(evt, fn) {
        if (!listeners.has(evt)) listeners.set(evt, []);
        listeners.get(evt).push(fn);
      },
      trigger(evt, payload = {}) {
        for (const fn of listeners.get(evt) || []) fn({ preventDefault() {}, ...payload });
      },
      focus() {},
      setSelectionRange() {},
      scrollIntoView() {},
    };
    return el;
  };
  globalThis.document = { createElement: makeEl };
  globalThis.window = {};
  globalThis.requestAnimationFrame = (cb) => cb();

  try {
    let sheetBody = null;
    const tabCalls = [];
    const pathCalls = [];
    const qo = createQuickOpen({
      state: { path: 'C:/ws/a.md', dir: 'C:/ws', untitledId: null },
      getRootDir: () => null,
      openSheet: (_title, render) => {
        sheetBody = makeEl('div');
        render(sheetBody, () => {});
      },
      flash: () => {},
      settleCurrentDocument: async () => true,
      openDiskDoc: () => {},
      openSearchHit: async () => {},
      openTab: async (p) => { tabCalls.push(p); },
      openPath: async (p) => { pathCalls.push(p); },
      samePath: (a, b) => !!a && !!b && a.toLowerCase() === b.toLowerCase(),
      getOpenTabs: () => [
        { path: 'C:/ws/a.md' },
        { path: 'untitled://2', untitled: true, title: '未命名 2.md' },
        { path: 'C:/ws/split.md' },
      ],
      getRecentFiles: () => ['C:/ws/recent.md'],
    });

    qo();
    const wrap = sheetBody.children[0];
    const list = wrap.children[1];
    assert.equal(list.children.length, 3);
    assert.equal(list.children[0].children[0].textContent, '未命名 2.md', '不得把 untitled://2 展示为乱码文件名 2');

    await list.children[0].trigger('click');
    assert.deepEqual(tabCalls, ['untitled://2'], '点击未命名标签应走 openTab 切换内存态，而非调 readFile');

    await list.children[2].trigger('click');
    assert.deepEqual(pathCalls, ['C:/ws/recent.md'], '点击最近磁盘文件应走 openPath 统一处理分栏聚焦去重');
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.requestAnimationFrame = prevRaf;
  }
});

test('editor-context openLink 在分栏中按分栏文档目录解析相对 .md 链接并支持折叠标题跳转展开', () => {
  const prevDoc = globalThis.document;
  globalThis.document = {
    addEventListener() {},
    removeEventListener() {},
    querySelectorAll: () => [],
  };
  try {
    const md = '# 第一章\n\n正文段落\n\n## 子节\n\n内容\n';
    let primaryState = EditorState.create({ doc: md, extensions: [headingFoldExtension()] });
    const primaryView = {
      get state() { return primaryState; },
      dispatch(spec) { primaryState = primaryState.update(spec).state; },
      contentDOM: { focus() {} },
      scrollDOM: { scrollTo() {} },
    };
    assert.equal(foldAllHeadings(primaryView), true);
    let foldCount = 0;
    const iter1 = foldedRanges(primaryView.state).iter();
    while (iter1.value) { foldCount++; iter1.next(); }
    assert.equal(foldCount, 1);

    const splitView = {
      state: EditorState.create({ doc: '[兄弟文档](./sibling.md#安装)' }),
      contentDOM: { focus() {} },
      scrollDOM: { scrollTo() {} },
      dispatch() {},
    };

    const openedLocal = [];
    const subPos = md.indexOf('## 子节');
    const ctx = createEditorContext({
      getPrimaryView: () => primaryView,
      activeView: () => splitView,
      state: { path: 'C:/ws/root.md', dir: 'C:/ws' },
      focusPane: () => {},
      showContextMenu: () => {},
      flash: () => {},
      copyText: () => {},
      askText: async () => null,
      currentImageFolder: () => 'assets',
      uploadImageFromMenu: async () => {},
      headingPosBySlug: (slug) => (slug === '子节' ? subPos : -1),
      recordJumpOrigin: () => {},
      openLocalDoc: (p, a) => openedLocal.push({ path: p, anchor: a }),
      getDocDirForView: (v) => (v === splitView ? 'C:/ws/nested/sub' : 'C:/ws'),
      getWorkspaceDir: () => 'C:/ws',
      run: () => {},
    });

    // 1. 分栏点击相对链接应按分栏所在目录 C:/ws/nested/sub 解析，而非主栏 C:/ws
    assert.equal(ctx.openLink('./sibling.md#安装', splitView), true);
    assert.deepEqual(openedLocal, [{ path: 'C:/ws/nested/sub/sibling.md', anchor: '安装' }]);

    // 2. 页内锚点跳进已折叠章节时自动展开折叠区间
    assert.equal(ctx.openLink('#子节', primaryView), true);
    assert.equal(foldedRanges(primaryView.state).size, 0, '跳转到折叠章节内部标题时应自动展开折叠');
  } finally {
    globalThis.document = prevDoc;
  }
});

test('command-runner save-then-close 在主栏聚焦时同样保存脏分栏与后台脏未命名标签后再退出', async () => {
  const prevWin = globalThis.window;
  let quitCalls = 0;
  let primarySaves = 0;
  let splitSaves = 0;
  let untitledSettled = 0;
  let splitSaveResult = true;
  globalThis.window = {
    studio: { quit: () => { quitCalls++; } },
  };
  try {
    const view = { state: EditorState.create({ doc: 'hi' }), focus() {} };
    const splitView = { state: EditorState.create({ doc: 'split' }) };
    const runner = createCommandRunner({
      view,
      state: { path: 'C:/a.md', dirty: true },
      shell: {},
      getSplitView: () => splitView,
      activeDocContext: () => ({ isSplit: false, view, state: { path: 'C:/a.md', dirty: true }, save: async () => true }),
      activeView: () => view,
      activeState: () => ({ path: 'C:/a.md', dir: 'C:/' }),
      updater: { checkForUpdate() {} },
      flash: () => {},
      openSheet: () => {},
      newDoc: () => {},
      openFile: () => {},
      quickOpen: () => {},
      save: async () => { primarySaves++; return true; },
      saveSplit: async () => { splitSaves++; return splitSaveResult; },
      settleDirtyUntitledTabs: async () => { untitledSettled++; return true; },
      saveAs: async () => true,
      doExportHtml: () => {},
      doExportHtmlBare: () => {},
      doExportPdf: () => {},
      doExportDocx: () => {},
      doExportRtf: () => {},
      doExportEpub: () => {},
      doExportLatex: () => {},
      doExportPng: () => {},
      openMenu: () => {},
      exportSettings: () => {},
      importSettings: () => {},
      openThemeStore: () => {},
      showLicense: () => {},
      requestClose: () => {},
      wrap: () => {},
      insertLink: () => {},
      pickImage: () => {},
      uploadDocumentImages: () => {},
      cleanUnusedImages: () => {},
      pickTableSize: () => {},
      insertToc: () => {},
      insertFence: () => {},
      insertMathBlock: () => {},
      insertHr: () => {},
      toggleLinePrefix: () => {},
      clearFormat: () => {},
      setHeading: () => {},
      focusFileSearch: () => {},
      openDraftRecoveryModal: () => {},
      showSide: () => {},
      setSideView: () => {},
      setSidebar: () => {},
      sidebarVisible: () => true,
      adjustFontSize: () => {},
      resetFontSize: () => {},
      jumpBack: () => {},
      jumpForward: () => {},
      handlePastedText: () => false,
      insertAtCursor: () => {},
      readRecent: () => [],
      openRecent: () => {},
      toggleReadMode: () => {},
    });

    // 分栏保存失败时禁止强退丢数据
    splitSaveResult = false;
    await runner.commands['save-then-close']();
    assert.equal(primarySaves, 1);
    assert.equal(splitSaves, 1);
    assert.equal(quitCalls, 0, '分栏保存失败时不得调用 quit 强退');

    // 全部保存成功后正常退出
    splitSaveResult = true;
    await runner.commands['save-then-close']();
    assert.equal(splitSaves, 2);
    assert.equal(untitledSettled, 1);
    assert.equal(quitCalls, 1);
  } finally {
    globalThis.window = prevWin;
  }
});

test('clipboard 与 heading-fold：本地图片 file:/// 解析、代码块/多行富文本复制与章节折叠/展开闭环', () => {
  assert.equal(resolveImageForClipboard('https://example.com/a.png', 'C:/docs'), 'https://example.com/a.png');
  assert.equal(resolveImageForClipboard('C:\\pics\\a.png', 'C:/docs'), 'file:///C:/pics/a.png');
  assert.equal(resolveImageForClipboard('./assets/b.png', 'C:\\docs\\sub'), 'file:///C:/docs/sub/assets/b.png');

  const md = [
    '# 第一章',
    '段落含 **粗体** 与 ![图](assets/a.png)',
    '',
    '```python',
    'def add(a, b):',
    '    return a + b',
    '```',
    '',
    '# 第二章',
    '结尾',
  ].join('\n');

  // 1. 选区位于代码块内部时只复制干净代码正文，不带围栏
  const codeStart = md.indexOf('def add');
  const codeEnd = md.indexOf('a + b') + 5;
  const stCode = EditorState.create({ doc: md, selection: { anchor: codeStart, head: codeEnd } });
  const clipCode = renderSelectionForClipboard(stCode, 'C:/docs');
  assert.equal(clipCode.plain, 'def add(a, b):\n    return a + b');
  assert.ok(clipCode.html.includes('class="language-python"'));

  // 2. 多行正文选区复制出完整 HTML 与解析后的 file:/// 图片地址
  const stBody = EditorState.create({ doc: md, selection: { anchor: 0, head: md.indexOf('\n\n```') } });
  const clipBody = renderSelectionForClipboard(stBody, 'C:/docs');
  assert.ok(clipBody.html.includes('<h1 id="第一章">第一章</h1>'));
  assert.ok(clipBody.html.includes('<strong>粗体</strong>'));
  assert.ok(clipBody.html.includes('src="file:///C:/docs/assets/a.png"'));

  // 3. 章节折叠：computeHeadingFoldRange + foldCurrentHeading / unfoldCurrentHeading / unfoldAllHeadings
  let foldState = EditorState.create({
    doc: md,
    selection: { anchor: md.indexOf('段落含') },
    extensions: [headingFoldExtension()],
  });
  const foldView = {
    get state() { return foldState; },
    dispatch(spec) { foldState = foldState.update(spec).state; },
  };
  const r1 = computeHeadingFoldRange(foldState.doc, 1);
  assert.ok(r1 && r1.to === foldState.doc.line(7).to);
  assert.equal(foldCurrentHeading(foldView), true);
  assert.ok(foldedRanges(foldState).size > 0);
  assert.equal(unfoldCurrentHeading(foldView), true);
  assert.equal(foldedRanges(foldState).size, 0);
  assert.equal(foldAllHeadings(foldView), true);
  assert.equal(unfoldAllHeadings(foldView), true);
  assert.equal(foldedRanges(foldState).size, 0);
});

test('图片灯箱：定点滚轮缩放、双击切换、超长图自适应与放大后自由拖拽查看四角边界', () => {
  // 1. 纯算法：超大图适应窗口后双击放大到 1:1，再次双击回到适应居中；超长图（1200x10000）完整放入视口
  const fitTall = computeFitTransform({
    svgWidth: 1200,
    svgHeight: 10000,
    viewWidth: 1200,
    viewHeight: 800,
    padX: 48,
    padY: 72,
    minFitScale: 0.05,
    maxFitScale: 1,
  });
  assert.ok(fitTall.scale < 0.08 && fitTall.scale >= 0.05, '超长截图应能缩小到完整适应窗口');

  const fitLarge = computeFitTransform({
    svgWidth: 2400,
    svgHeight: 1800,
    viewWidth: 1200,
    viewHeight: 800,
    padX: 48,
    padY: 72,
    minFitScale: 0.05,
    maxFitScale: 1,
  });
  const zoomedIn = computeImageDoubleClickZoom({
    scale: fitLarge.scale,
    fitScale: fitLarge.scale,
    tx: fitLarge.tx,
    ty: fitLarge.ty,
    originX: 200,
    originY: 150,
    imgWidth: 2400,
    imgHeight: 1800,
    viewWidth: 1200,
    viewHeight: 800,
  });
  assert.equal(zoomedIn.scale, 1);
  const zoomedBack = computeImageDoubleClickZoom({
    scale: zoomedIn.scale,
    fitScale: zoomedIn.fitScale,
    tx: zoomedIn.tx,
    ty: zoomedIn.ty,
    originX: 600,
    originY: 400,
    imgWidth: 2400,
    imgHeight: 1800,
    viewWidth: 1200,
    viewHeight: 800,
  });
  assert.ok(Math.abs(zoomedBack.scale - fitLarge.scale) < 1e-6);

  // 2. DOM 交互闭环：打开大图 -> 放大到 200% -> 自由拖拽到左上角与右下角均完整可见且不误关灯箱
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevRAF = globalThis.requestAnimationFrame;
  const docListeners = new Map();
  const winListeners = new Map();
  const makeEl = (tag) => {
    const listeners = new Map();
    const classes = new Set();
    const el = {
      tagName: tag.toUpperCase(),
      className: '',
      children: [],
      style: {},
      dataset: {},
      attributes: {},
      clientWidth: tag === 'div' ? 1200 : 0,
      clientHeight: tag === 'div' ? 800 : 0,
      naturalWidth: tag === 'img' ? 2400 : 0,
      naturalHeight: tag === 'img' ? 1800 : 0,
      complete: tag === 'img',
      parentNode: null,
      classList: {
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
        contains: (c) => classes.has(c),
        toggle: (c, f) => {
          const on = f === undefined ? !classes.has(c) : !!f;
          if (on) classes.add(c); else classes.delete(c);
          return on;
        },
      },
      setAttribute(k, v) { this.attributes[k] = String(v); },
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 1200, height: 800 }),
      append(...nodes) {
        for (const n of nodes) { n.parentNode = this; this.children.push(n); }
      },
      appendChild(n) { n.parentNode = this; this.children.push(n); return n; },
      remove() {
        if (this.parentNode) {
          this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
          this.parentNode = null;
        }
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      dispatch(type, ev = {}) {
        const list = listeners.get(type) || [];
        for (const fn of [...list]) {
          fn({
            target: this,
            preventDefault() {},
            stopPropagation() {},
            ...ev,
          });
        }
      },
    };
    return el;
  };

  const body = makeEl('body');
  globalThis.requestAnimationFrame = (cb) => cb();
  globalThis.window = {
    innerWidth: 1200,
    innerHeight: 800,
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      if (!winListeners.has(type)) return;
      winListeners.set(type, winListeners.get(type).filter((f) => f !== fn));
    },
    dispatch(type, ev = {}) {
      for (const fn of [...(winListeners.get(type) || [])]) fn(ev);
    },
  };
  globalThis.document = {
    body,
    createElement: makeEl,
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      if (!docListeners.has(type)) return;
      docListeners.set(type, docListeners.get(type).filter((f) => f !== fn));
    },
  };

  try {
    openImageLightbox('assets/diagram.png', '架构大图');
    assert.equal(body.children.length, 1);
    const overlay = body.children[0];
    const stage = overlay.children[0];
    const canvas = stage.children[0];

    const parseTransform = () => {
      const m = /translate3d\(([-\d.]+)px,\s*([-\d.]+)px,\s*0\)\s*scale\(([-\d.]+)\)/.exec(
        canvas.style.transform || '',
      );
      assert.ok(m, `unexpected transform: ${canvas.style.transform}`);
      return { tx: Number(m[1]), ty: Number(m[2]), scale: Number(m[3]) };
    };

    // 滚轮放大到超过 1:1
    for (let i = 0; i < 6; i++) {
      stage.dispatch('wheel', { deltaY: -180, clientX: 600, clientY: 400 });
    }
    const afterZoom = parseTransform();
    assert.ok(afterZoom.scale > 1.5, '滚轮应顺利将图片放大到超过 150%');

    // 向右下大幅拖拽以查看图片左上角 (0, 0)：tx >= 0 且 ty >= 0 说明左上角完全进入视口内！
    stage.dispatch('mousedown', { button: 0, clientX: 100, clientY: 100, target: stage });
    globalThis.window.dispatch('mousemove', { clientX: 6000, clientY: 5000 });
    globalThis.window.dispatch('mouseup', {});
    assert.equal(body.children.length, 1, '在空白处起手拖拽平移不得误触发背景点击关闭');
    const topLeftView = parseTransform();
    assert.ok(topLeftView.tx >= 0 && topLeftView.ty >= 0, '拖拽后左上角边角必须完整进入视口可见区域');

    // 向左上大幅拖拽以查看图片右下角 (imgW*scale, imgH*scale)：右缘 <= 1200 且底缘 <= 800
    stage.dispatch('mousedown', { button: 0, clientX: 1000, clientY: 700 });
    globalThis.window.dispatch('mousemove', { clientX: -12000, clientY: -10000 });
    globalThis.window.dispatch('mouseup', {});
    const bottomRightView = parseTransform();
    const rightEdge = bottomRightView.tx + 2400 * bottomRightView.scale;
    const bottomEdge = bottomRightView.ty + 1800 * bottomRightView.scale;
    assert.ok(rightEdge <= 1200 && bottomEdge <= 800, '拖拽后右下角边角必须完整进入视口可见区域');

    // 不移动原地点击舞台背景才关闭灯箱
    stage.dispatch('mousedown', { button: 0, clientX: 20, clientY: 20, target: stage });
    globalThis.window.dispatch('mouseup', {});
    assert.equal(body.children.length, 0, '未拖拽点击遮罩背景应关闭灯箱');
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.requestAnimationFrame = prevRAF;
  }
});

test('导出与公众号代码块静态语法高亮：懒加载语言词法着色、未知语言安全回退与内联样式转换', async () => {
  const md = [
    '```javascript',
    'export function greet(name) {',
    '  const msg = "hi <script>";',
    '  return msg;',
    '}',
    '```',
    '',
    '```unknownlang',
    'plain <tag> & text',
    '```',
  ].join('\n');

  await preloadCodeLanguages(md);
  const lang = await ensureCodeLanguageLoaded('js');
  assert.ok(lang && lang.parser, 'js 别名应解析并加载 JavaScript Lezer 解析器');

  const html = renderMarkdown(md);
  assert.ok(html.includes('class="tok-kw"'), '导出 HTML 应包含关键字语法高亮 token');
  assert.ok(html.includes('class="tok-str"'), '导出 HTML 应包含字符串语法高亮 token');
  assert.ok(html.includes('&lt;script&gt;'), '高亮 token 内特殊字符必须经过 HTML 转义防 XSS');
  assert.ok(html.includes('<code class="language-unknownlang">plain &lt;tag&gt; &amp; text</code>'));

  const wechat = await renderWeChatHtml(md, { themeId: 'white' });
  assert.ok(!wechat.html.includes('class="tok-'), '微信公众号 HTML 应将语法类名全部内联为 style 属性');
  assert.ok(/<span style="color:#[0-9a-f]{6}[^"]*">export<\/span>/i.test(wechat.html));
});

test('表格单元格行内格式化快捷键算法与纯文本 TSV 粘贴自动成表', () => {
  // 1. toggleCellWrapString：加粗、斜体（不误拆粗体）、代码、删除线、高亮与链接包裹
  let cell = toggleCellWrapString('hello world', 6, 11, '**');
  assert.equal(cell.text, 'hello **world**');
  assert.deepEqual([cell.selFrom, cell.selTo], [8, 13]);

  // 对已加粗文字按 Ctrl+I 应叠加斜体为 ***world***，而非拆坏两侧 **
  const boldItalic = toggleCellWrapString(cell.text, cell.selFrom, cell.selTo, '*');
  assert.equal(boldItalic.text, 'hello ***world***');

  // 再次对 **world** 按 Ctrl+B 应干净剥除加粗
  const unbold = toggleCellWrapString(cell.text, cell.selFrom, cell.selTo, '**');
  assert.equal(unbold.text, 'hello world');

  const linked = wrapCellLinkString('查看文档说明', 2, 4);
  assert.equal(linked.text, '查看[文档](https://)说明');
  assert.equal(linked.text.slice(linked.selFrom, linked.selTo), 'https://');

  // 2. tsvToMarkdownTable：多行多列 TSV 转 GFM 表格，并排除缩进代码片段
  const tsv = '姓名\t部门\t备注\n张三\t研发|平台\t核心\n李四\t设计\tUI';
  const mdTable = tsvToMarkdownTable(tsv);
  assert.equal(
    mdTable,
    ['| 姓名 | 部门 | 备注 |', '| --- | --- | --- |', '| 张三 | 研发\\|平台 | 核心 |', '| 李四 | 设计 | UI |', ''].join('\n'),
  );
  const indentedCode = 'function demo() {\n\tconst a = 1;\n\treturn a;\n}';
  assert.equal(tsvToMarkdownTable(indentedCode), null, '含前导 Tab 缩进的代码不得误判为 TSV 表格');

  // 3. 粘贴管线集成：空行粘贴 TSV 自动落表，代码块内部保持原样
  let st = EditorState.create({ doc: '标题\n\n结尾', selection: { anchor: 3 } });
  const mockView = {
    get state() { return st; },
    dispatch(tr) { st = st.update(tr).state; },
    focus() {},
  };
  const fmt = createEditorFormatting({
    getActiveView: () => mockView,
    inCodeBlock: () => false,
  });
  assert.equal(fmt.handlePastedText(tsv, mockView), true);
  assert.ok(st.doc.toString().includes('| 姓名 | 部门 | 备注 |'));
});

test('键盘任务勾选（Ctrl+Enter）、整行/代码块安全上下移动（Alt+↑/↓）与代码块折叠', () => {
  // 1. toggleTaskCheckbox：普通列表转待办、多选批量勾选与反选、引用内任务切换
  let st = EditorState.create({
    doc: '- 普通项\n- [ ] 待办一\n> - [x] 引用待办',
    selection: { anchor: 2 },
  });
  const view = {
    get state() { return st; },
    dispatch(spec) { st = st.update(spec).state; },
  };
  assert.equal(toggleTaskCheckbox(view), true);
  assert.ok(st.doc.line(1).text === '- [ ] 普通项', '普通列表项按 Ctrl+Enter 应升级为待办任务');

  // 全选三行任务（存在未勾选项 -> 统一全部勾选；再按一次 -> 统一全部取消）
  st = st.update({ selection: { anchor: 0, head: st.doc.length } }).state;
  assert.equal(toggleTaskCheckbox(view), true);
  assert.equal(st.doc.toString(), '- [x] 普通项\n- [x] 待办一\n> - [x] 引用待办');
  assert.equal(toggleTaskCheckbox(view), true);
  assert.equal(st.doc.toString(), '- [ ] 普通项\n- [ ] 待办一\n> - [ ] 引用待办');

  // 2. moveLinesVertical：跨整块闭合代码围栏移动，以及围栏内部行不越界
  const docWithFence = ['第一行', '```js', 'const a = 1;', 'const b = 2;', '```', '最后一行', ''].join('\n');
  st = EditorState.create({
    doc: docWithFence,
    selection: { anchor: 1 }, // 光标在「第一行」中
    extensions: [headingFoldExtension()],
  });
  assert.equal(moveLinesVertical(view, 1), true, '第一行下移应整体跨过下方闭合代码块');
  assert.equal(
    st.doc.toString(),
    ['```js', 'const a = 1;', 'const b = 2;', '```', '第一行', '最后一行', ''].join('\n'),
  );

  // 代码块内部行互换且禁止冲破开围栏
  const posB = st.doc.toString().indexOf('const b');
  st = st.update({ selection: { anchor: posB + 2 } }).state;
  assert.equal(moveLinesVertical(view, -1), true);
  assert.ok(st.doc.line(2).text === 'const b = 2;' && st.doc.line(3).text === 'const a = 1;');
  assert.equal(moveLinesVertical(view, -1), false, '代码块首行正文不得越过 ```js 开围栏');

  // 3. computeCodeFenceFoldRange + toggleCodeFenceFold：闭合代码块一键折叠与展开
  const fenceRange = computeCodeFenceFoldRange(st, 1);
  assert.deepEqual(fenceRange, { from: st.doc.line(1).to, to: st.doc.line(4).to });
  assert.equal(toggleCodeFenceFold(view, 1), true);
  assert.ok(foldedRanges(st).size > 0);
  assert.equal(toggleCodeFenceFold(view, 1), true);
  assert.equal(foldedRanges(st).size, 0);
});

test('DOCX 导出：原生 Word Heading1–6 大纲样式、位图尺寸解析与本地/Base64 图片真实内嵌', async () => {
  // 构造合法的 1x1 透明 PNG 二进制与 320x200 模拟 PNG 头
  const png1x1B64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const pngBytes = new Uint8Array(Buffer.from(png1x1B64, 'base64'));
  assert.deepEqual(parseImageDimensions(pngBytes), {
    width: 1,
    height: 1,
    ext: 'png',
    mime: 'image/png',
  });

  // GIF89a 400x300 头
  const gifHeader = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x90, 0x01, 0x2c, 0x01, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(parseImageDimensions(gifHeader), {
    width: 400,
    height: 300,
    ext: 'gif',
    mime: 'image/gif',
  });

  assert.equal(
    resolveLocalDocxImagePath('./assets/chart%201.png "架构图"', 'C:\\notes\\2026'),
    'C:\\notes\\2026\\assets\\chart 1.png',
  );
  assert.equal(resolveLocalDocxImagePath('https://example.com/a.png', 'C:\\notes'), null);

  // 造一张 800x400 的 PNG 供本地异步读取测试
  const widePng = new Uint8Array(pngBytes);
  const dv = new DataView(widePng.buffer, widePng.byteOffset, widePng.byteLength);
  dv.setUint32(16, 800, false);
  dv.setUint32(20, 400, false);

  const md = [
    '# 一级章节',
    '## 二级小节',
    '',
    '本地插图：![架构图](assets/arch.png){width=50%}',
    '',
    `内联图：![像素点](data:image/png;base64,${png1x1B64})`,
    '',
    '外链回退：![外链图](https://example.com/remote.png)',
  ].join('\n');

  const readPaths = [];
  const zipBytes = await markdownToDocxAsync(md, {
    docDir: 'C:\\workspace\\docs',
    readFileBytes: async (absPath) => {
      readPaths.push(absPath);
      return widePng;
    },
  });
  assert.deepEqual(readPaths, ['C:\\workspace\\docs\\assets\\arch.png']);

  const zipText = Buffer.from(zipBytes).toString('latin1');
  const utf8Text = Buffer.from(zipBytes).toString('utf8');
  assert.ok(zipText.includes('word/styles.xml'), '应包含原生样式表 word/styles.xml');
  assert.ok(utf8Text.includes('w:styleId="Heading1"') && utf8Text.includes('<w:outlineLvl w:val="0"/>'));
  assert.ok(utf8Text.includes('<w:pStyle w:val="Heading1"/>') && utf8Text.includes('<w:pStyle w:val="Heading2"/>'));
  assert.ok(zipText.includes('word/media/image1.png') && zipText.includes('word/media/image2.png'));
  assert.ok(utf8Text.includes('Target="media/image1.png"') && utf8Text.includes('r:embed="rIdImg1"'));
  // {width=50%} => 560 * 0.5 = 280px => 280 * 9525 = 2667000 EMU，高 140px => 1333500 EMU
  assert.ok(utf8Text.includes('cx="2667000" cy="1333500"'), '应按 {width=50%} 与原始宽高比精确换算 EMU 尺寸');
  assert.ok(utf8Text.includes('[图片: 外链图]'), '远程未下载图片应平滑回退为文字说明');
});

test('重命名/移动文档自动同步工作区相对链接，并无损刷新当前已打开的干净文档', async () => {
  const prevWin = globalThis.window;
  let primaryState = EditorState.create({ doc: '参考 [旧文档](./old.md#节一)\n', selection: { anchor: 3 } });
  const primaryView = {
    get state() { return primaryState; },
    dispatch(spec) { primaryState = primaryState.update(spec).state; },
    focus() {},
  };
  const docState = { path: 'C:\\ws\\index.md', dir: 'C:\\ws', dirty: false };
  const toasts = [];
  let updateLinksArgs = null;

  globalThis.window = {
    studio: {
      moveFsEntry: async () => 'C:\\ws\\sub\\renamed.md',
      updateMovedLinks: async (root, oldP, newP) => {
        updateLinksArgs = [root, oldP, newP];
        return {
          filesChanged: 1,
          replacements: 1,
          changedPaths: ['C:\\ws\\index.md'],
        };
      },
      readFile: async () => ({ content: '参考 [旧文档](./sub/renamed.md#节一)\n' }),
    },
  };

  try {
    const ui = createFsOpsUI({
      state: docState,
      shell: { dir: 'C:\\ws', bumpFileTree() {}, setSplitDoc() {} },
      getPrimaryView: () => primaryView,
      getSplitState: () => ({ path: null, dirty: false }),
      getSplitView: () => null,
      setDirty: (d) => { docState.dirty = d; },
      syncWindowChrome: () => {},
      settleCurrentDocument: async () => true,
      settleSplitDocument: async () => true,
      closeSplit: async () => {},
      loadDoc: () => {},
      openDiskDoc: () => {},
      focusPane: () => {},
      recordJumpOrigin: () => {},
      remapDocumentTabs: () => {},
      removeDocumentTabsUnder: () => {},
      syncTabs: () => {},
      openSheet: () => {},
      closeSettings: () => {},
      flash: (m) => toasts.push(m),
    });

    await ui.moveFsEntry('C:\\ws\\old.md', 'C:\\ws\\sub');
    assert.deepEqual(updateLinksArgs, ['C:\\ws', 'C:\\ws\\old.md', 'C:\\ws\\sub\\renamed.md']);
    assert.equal(primaryState.doc.toString(), '参考 [旧文档](./sub/renamed.md#节一)\n');
    assert.equal(docState.dirty, false);
    assert.ok(toasts.some((msg) => msg.includes('1 篇文档') && msg.includes('1 处引用链接')));
  } finally {
    globalThis.window = prevWin;
  }
});

test('本地历史版本快照（Time Machine）：LCS 行级差异对比、手动检查点与安全备份恢复闭环', async () => {
  const same = computeSnapshotDiff('a\nb\nc', 'a\nb\nc');
  assert.equal(same.identical, true);
  assert.equal(same.added, 0);
  assert.equal(same.removed, 0);

  const diff = computeSnapshotDiff('# 标题\n当前误删后的短句\n结尾', '# 标题\n历史完整段落一\n历史完整段落二\n结尾');
  assert.equal(diff.identical, false);
  assert.equal(diff.added, 2);
  assert.equal(diff.removed, 1);

  // 验证恢复前自动创建备份快照且通过可撤销事务恢复编辑器内容
  let editorSt = EditorState.create({ doc: '# 标题\n误删后的残余内容\n' });
  const mockView = {
    get state() { return editorSt; },
    dispatch(spec) { editorSt = editorSt.update(spec).state; },
    focus() {},
  };
  const savedSnapshots = [];
  const mockStudio = {
    listSnapshots: async () => [
      {
        id: 'snap-1',
        createdAt: 1700000000000,
        bytes: 32,
        lines: 3,
        label: '自动快照',
        preview: '# 标题 历史完整正文',
      },
    ],
    readSnapshot: async () => '# 标题\n历史完整正文\n第二段\n',
    saveSnapshot: async (p, content, label, force) => {
      const meta = {
        id: `snap-${savedSnapshots.length + 2}`,
        createdAt: 1700000100000,
        bytes: content.length,
        lines: 2,
        label,
        preview: content.slice(0, 30),
      };
      savedSnapshots.push({ p, content, label, force });
      return meta;
    },
    deleteSnapshot: async () => true,
  };

  // 使用轻量真实可查询节点驱动 openSheet 渲染与点击恢复
  const prevDoc = globalThis.document;
  const makeNode = (tag) => {
    let html = '';
    const listeners = new Map();
    const children = [];
    return {
      tagName: tag.toUpperCase(),
      className: '',
      dataset: {},
      children,
      set innerHTML(v) { html = String(v); },
      get innerHTML() { return html; },
      append(...ns) { children.push(...ns); },
      addEventListener(k, fn) { listeners.set(k, fn); },
      click() { listeners.get('click')?.(); },
      querySelectorAll() { return []; },
      querySelector(sel) {
        if (sel === '#vh-restore-btn' && html.includes('id="vh-restore-btn"')) {
          return this._restoreBtn || (this._restoreBtn = makeNode('button'));
        }
        return null;
      },
    };
  };
  let renderedBody = null;
  let closed = false;
  globalThis.document = { createElement: makeNode };
  try {
    const vh = createVersionHistoryUI({
      getActiveDoc: () => ({ state: { path: 'C:\\ws\\note.md' }, view: mockView }),
      openSheet: (_title, renderFn) => {
        renderedBody = makeNode('div');
        renderFn(renderedBody);
      },
      closeSettings: () => { closed = true; },
      flash: () => {},
      getStudio: () => mockStudio,
    });
    await vh.openVersionHistoryModal();
    // 等待异步 renderPreview 完成
    await new Promise((r) => setTimeout(r, 15));
    const previewCol = renderedBody.children[1].children[1];
    assert.ok(previewCol.innerHTML.includes('vh-line-add'), '预览区应渲染快照差异高亮行');
    const restoreBtn = previewCol.querySelector('#vh-restore-btn');
    await restoreBtn.click();
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(savedSnapshots.length, 1, '恢复历史快照前必须先自动备份当前缓冲区');
    assert.equal(savedSnapshots[0].content, '# 标题\n误删后的残余内容\n');
    assert.equal(editorSt.doc.toString(), '# 标题\n历史完整正文\n第二段\n');
    assert.equal(closed, true);
  } finally {
    globalThis.document = prevDoc;
  }
});

test('Bear 式文件树摘要卡片与 #tag 标签聚合：YAML/正文标签提取、排除十六进制色值与搜索过滤', () => {
  assert.equal(TREE_VIEW_KEY, 'plume.treeView.v1');
  assert.deepEqual(TREE_VIEW_MODES, ['compact', 'card']);
  assert.equal(
    fileSnippet('```js\nconst x = 1;\n```\n![img](a.png)\n## **核心摘要** 与 `代码`', plainInline),
    '核心摘要 与 代码',
  );

  assert.equal(isValidTagToken('2563eb'), false);
  assert.equal(isValidTagToken('123'), false);
  assert.equal(isValidTagToken('cafe'), true, '纯字母英文单词不应被误判为十六进制颜色');

  const md = [
    '---',
    'title: 设计笔记',
    'tags: [架构/核心, "#Rust"]',
    '---',
    '# 一级标题不算标签',
    '正文包含 #性能优化、#cafe，颜色 `#ff00aa` 与 #2563eb、[锚点](./a.md#节一) 均不计入标签。',
    '```python',
    '# 代码块注释 #不算标签',
    '```',
  ].join('\n');

  const tags = extractMarkdownTags(md);
  assert.deepEqual(
    tags.map((t) => t.tag),
    ['架构/核心', 'Rust', '性能优化', 'cafe'],
  );

  const filtered = filterTagEntries(
    tags.map((t) => ({ tag: t.tag, count: 1 })),
    '#架构',
  );
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].tag, '架构/核心');
});

test('Details 折叠块内 Markdown 富渲染、FrontMatter 原地属性写回与 /pagebreak 打印分页符', () => {
  // 1. DetailsWidget 内部完整渲染 Markdown（粗体、行内代码、列表）
  const prevDoc = globalThis.document;
  const makeNode = (tag) => ({
    tag,
    className: '',
    dataset: {},
    children: [],
    innerHTML: '',
    append(...ns) { this.children.push(...ns); },
    appendChild(n) { this.children.push(n); return n; },
    addEventListener() {},
    getBoundingClientRect: () => ({ height: 96 }),
  });
  globalThis.document = { createElement: makeNode };
  try {
    const det = new DetailsWidget('展开查看', '包含 **粗体** 与 `code`\n\n- 列表项 A', true, 0, 40);
    const dom = det.toDOM({ state: EditorState.create({ doc: '' }) });
    const bodyEl = dom.children[1];
    assert.ok(bodyEl.innerHTML.includes('<strong>粗体</strong>'));
    assert.ok(bodyEl.innerHTML.includes('<code>code</code>'));
    assert.ok(bodyEl.innerHTML.includes('<li>列表项 A</li>'));
  } finally {
    globalThis.document = prevDoc;
  }

  // 2. computeFrontMatterFieldUpdate：原地修改已有属性值与在结束 --- 前插入新字段
  let fmState = EditorState.create({
    doc: '---\ntitle: 旧标题\ntags: [a]\n---\n\n正文段落\n',
    selection: { anchor: 34 },
  });
  const edit1 = computeFrontMatterFieldUpdate(fmState.doc, { fieldIndex: 0, key: 'title', value: '新标题 2026' });
  assert.ok(edit1);
  fmState = fmState.update({ changes: edit1 }).state;
  assert.ok(fmState.doc.toString().startsWith('---\ntitle: 新标题 2026\ntags: [a]\n---'));

  const editAdd = computeFrontMatterFieldUpdate(fmState.doc, { fieldIndex: -1, key: 'author', value: 'Plume' });
  fmState = fmState.update({ changes: editAdd }).state;
  assert.ok(fmState.doc.toString().includes('tags: [a]\nauthor: Plume\n---'));

  // 3. /pagebreak 斜杠命令、导出 HTML 与实时预览 PageBreakWidget
  const pbCmd = SLASH_COMMANDS.find((c) => c.id === 'pagebreak');
  assert.ok(pbCmd && pbCmd.insert.includes('class="page-break"'));
  assert.equal(renderMarkdown('<div class="page-break"></div>\n\n<!-- pagebreak -->').trim(), '<div class="page-break"></div>\n<div class="page-break"></div>');
  const pbA = new PageBreakWidget(10);
  const pbB = new PageBreakWidget(50);
  assert.equal(pbA.eq(pbB), true);
});

test('嵌套引用仅最外层 Blockquote 挂 cm-quote-first/last，内部竖线与底色保持连贯不截断', () => {
  const md = [
    '> 普通引用',
    '> 1',
    '> > 嵌套引用',
    '',
    '> 外层上文',
    '> > 嵌套引用',
    '> > > 三层嵌套',
    '>',
    '> 外层下文',
  ].join('\n');
  const st = EditorState.create({
    doc: md,
    selection: { anchor: 0 },
    extensions: [markdown({ base: markdownLanguage })],
  });
  const r = buildInline({ state: st, visibleRanges: [{ from: 0, to: st.doc.length }] });
  const classesByLine = new Map();
  const it = r.deco.iter();
  while (it.value) {
    if (it.value.spec.class && it.from === it.to) {
      const ln = st.doc.lineAt(it.from).number;
      const set = classesByLine.get(ln) || new Set();
      for (const cls of it.value.spec.class.split(/\s+/)) if (cls) set.add(cls);
      classesByLine.set(ln, set);
    }
    it.next();
  }
  const has = (ln, cls) => !!classesByLine.get(ln)?.has(cls);

  // 第一组：> 普通引用 / > 1 / > > 嵌套引用
  assert.equal(has(1, 'cm-quote-first'), true);
  assert.equal(has(1, 'cm-quote-last'), false);
  assert.equal(has(2, 'cm-quote-first'), false);
  assert.equal(has(2, 'cm-quote-last'), false);
  assert.equal(has(3, 'cm-quote'), true);
  assert.equal(has(3, 'cm-qd-2'), true);
  assert.equal(has(3, 'cm-quote-first'), false, '嵌套引用首行不得额外挂 cm-quote-first 截断外层竖线');
  assert.equal(has(3, 'cm-quote-last'), true);

  // 第二组：中间含二层与三层嵌套引用
  assert.equal(has(5, 'cm-quote-first'), true);
  assert.equal(has(6, 'cm-qd-2'), true);
  assert.equal(has(6, 'cm-quote-first'), false);
  assert.equal(has(6, 'cm-quote-last'), false);
  assert.equal(has(7, 'cm-qd-3'), true);
  assert.equal(has(7, 'cm-quote-first'), false);
  assert.equal(has(7, 'cm-quote-last'), false);
  assert.equal(has(9, 'cm-quote-first'), false);
  assert.equal(has(9, 'cm-quote-last'), true);
});

test('#fmt-pop 文字/背景配色合并切换与 Callout 类型一键包裹/切换/解包', () => {
  // 1. applyInlineColorRange：文字色 + 背景色无嵌套合并、同色再次点击取消、一键清空
  const red = applyInlineColorRange('重点结论', '#dc2626', 'color');
  assert.equal(red, '<span style="color: #dc2626">重点结论</span>');

  const redWithYellowBg = applyInlineColorRange(red, 'rgba(250, 204, 21, 0.36)', 'background-color');
  assert.equal(
    redWithYellowBg,
    '<span style="color: #dc2626; background-color: rgba(250, 204, 21, 0.36)">重点结论</span>',
  );

  // 再次点同一红色仅撤掉文字色、保留背景色
  const onlyBg = applyInlineColorRange(redWithYellowBg, '#dc2626', 'color');
  assert.equal(onlyBg, '<span style="background-color: rgba(250, 204, 21, 0.36)">重点结论</span>');

  // 一键清除恢复纯文本
  assert.equal(applyInlineColorRange(redWithYellowBg, '', 'color'), '重点结论');

  // 2. applyCalloutLines：普通段落包裹 -> 切换类型 -> 同类型再次触发解包
  const wrapped = applyCalloutLines(['第一行说明', '第二行补充'], 'TIP');
  assert.deepEqual(wrapped, ['> [!TIP]', '> 第一行说明', '> 第二行补充']);

  const switched = applyCalloutLines(wrapped, 'WARNING');
  assert.deepEqual(switched, ['> [!WARNING]', '> 第一行说明', '> 第二行补充']);

  const unwrapped = applyCalloutLines(switched, 'WARNING');
  assert.deepEqual(unwrapped, ['第一行说明', '第二行补充']);
});

test('ImageWidget 与 FrontMatterWidget 失焦提交延迟至微任务：防止 CM6 更新卸载 DOM 时重入 view.dispatch 报错', async () => {
  const prevDoc = globalThis.document;
  const prevRAF = globalThis.requestAnimationFrame;
  const makeNode = (tag) => {
    const listeners = new Map();
    return {
      tagName: tag.toUpperCase(),
      className: '',
      style: {},
      dataset: {},
      children: [],
      isConnected: true,
      parentNode: null,
      setAttribute() {},
      addEventListener(k, fn) {
        if (!listeners.has(k)) listeners.set(k, []);
        listeners.get(k).push(fn);
      },
      dispatch(k, ev = {}) {
        for (const fn of [...(listeners.get(k) || [])]) {
          fn({ preventDefault() {}, stopPropagation() {}, ...ev });
        }
      },
      append(...ns) {
        for (const n of ns) { n.parentNode = this; this.children.push(n); }
      },
      appendChild(n) {
        n.parentNode = this;
        this.children.push(n);
        return n;
      },
      insertBefore(n, ref) {
        n.parentNode = this;
        const idx = this.children.indexOf(ref);
        if (idx >= 0) this.children.splice(idx, 0, n);
        else this.children.push(n);
        return n;
      },
      replaceChild(next, old) {
        const idx = this.children.indexOf(old);
        if (idx >= 0) {
          this.children[idx] = next;
          next.parentNode = this;
          old.parentNode = null;
        }
      },
      focus() {},
      select() {},
    };
  };
  globalThis.document = { createElement: makeNode, activeElement: null };
  globalThis.requestAnimationFrame = () => {};

  try {
    // 模拟 CM6 EditorView：updating = true 期间调用 dispatch 立即抛出与线上完全一致的错误
    let updating = false;
    let st = EditorState.create({ doc: '![alt](assets/a.png)\n' });
    let dispatches = 0;
    const mockView = {
      get state() { return st; },
      dispatch(spec) {
        if (updating) {
          throw new Error('Calls to EditorView.update are not allowed while an update is in progress');
        }
        dispatches++;
        st = st.update(spec).state;
      },
      focus() {},
    };

    const imgWidget = new ImageWidget('assets/a.png', 'alt', '', 0, 20, false, '', true);
    const wrap = imgWidget.toDOM(mockView);
    const urlInput = wrap.children.find((c) => c.className === 'cm-image-url');
    assert.ok(urlInput, '编辑态应渲染图片语法输入框');

    // 1. 模拟 CM6 DocTile.sync 卸载旧 Widget 时在 updating = true 期间同步触发 blur（输入有改动）
    urlInput.value = '![新描述](assets/b.png)';
    updating = true;
    wrap.isConnected = false;
    assert.doesNotThrow(() => urlInput.dispatch('blur'), '更新中卸载触发 blur 不得同步重入 view.dispatch');
    assert.equal(dispatches, 0);
    updating = false;

    // 2. 当前更新栈结束后，微任务正常写回修改后的图片语法
    await Promise.resolve();
    assert.equal(dispatches, 1);
    assert.equal(st.doc.toString(), '![新描述](assets/b.png)\n');
  } finally {
    globalThis.document = prevDoc;
    globalThis.requestAnimationFrame = prevRAF;
  }
});

test('代码块关闭折行时的整块横向滚动分组与 Shift+滚轮/触控板横滑增量计算', () => {
  const mk = (...classes) => ({ classList: { contains: (c) => classes.includes(c) } });
  const domLines = [
    mk('cm-line'),
    mk('cm-line', 'cm-code-line', 'cm-code-first', 'cm-fence-open'),
    mk('cm-line', 'cm-code-line', 'cm-code-body-first'),
    mk('cm-line', 'cm-code-line'),
    mk('cm-line', 'cm-code-line', 'cm-code-body-last'),
    mk('cm-line', 'cm-code-line', 'cm-code-last', 'cm-fence-close'),
    mk('cm-line'),
    mk('cm-line', 'cm-code-line', 'cm-code-body-first', 'cm-code-body-last'),
  ];
  const groups = groupCodeBodyLines(domLines);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].length, 3);
  assert.equal(groups[1].length, 1);

  assert.equal(resolveHorizontalWheelDelta({ deltaX: 48, deltaY: 0, shiftKey: false }), 48);
  assert.equal(resolveHorizontalWheelDelta({ deltaX: 0, deltaY: 120, shiftKey: true }), 120);
  assert.equal(resolveHorizontalWheelDelta({ deltaX: 0, deltaY: 120, shiftKey: false }), 0);
});

test('codeHorizontalScroll 在 CM6 选区重绘清空内联 style 后自动恢复整块同步宽度，且异步 scroll 回声不倒拉滚动条', async () => {
  const prevDoc = globalThis.document;
  const prevEl = globalThis.Element;
  const prevRAF = globalThis.requestAnimationFrame;
  const prevCancelRAF = globalThis.cancelAnimationFrame;

  class MockElement {
    constructor(classes = [], baseSw = 660) {
      this._classes = new Set(classes);
      this.classList = {
        contains: (c) => this._classes.has(c),
        add: (c) => this._classes.add(c),
        remove: (c) => this._classes.delete(c),
      };
      this.isConnected = true;
      this.clientWidth = 660;
      this._baseSw = baseSw;
      this._scrollLeft = 0;
      this._props = new Map();
      this._listeners = new Map();
      this.children = [];
      this.childNodes = this.children;
      this.style = {
        setProperty: (k, v) => {
          this._props.set(k, String(v));
          // 模拟浏览器：若短行被清空 --code-pad-r，其 scrollLeft 会被夹回 0
          if (k === '--code-pad-r' && v === '0px' && this._baseSw <= this.clientWidth) {
            this._scrollLeft = 0;
          }
        },
        getPropertyValue: (k) => this._props.get(k) || '',
        removeProperty: (k) => {
          this._props.delete(k);
          if (k === '--code-pad-r' && this._baseSw <= this.clientWidth) {
            this._scrollLeft = 0;
          }
        },
      };
    }
    get scrollWidth() {
      const pad = parseFloat(this._props.get('--code-pad-r')) || 0;
      return pad > 0 ? this._baseSw + pad : this._baseSw;
    }
    get scrollLeft() {
      return this._scrollLeft;
    }
    set scrollLeft(v) {
      const max = Math.max(0, this.scrollWidth - this.clientWidth);
      this._scrollLeft = Math.max(0, Math.min(max, v));
    }
    set textContent(v) {
      if (v === '') this.children.length = 0;
    }
    setAttribute() {}
    appendChild(child) {
      if (child?._isFrag) {
        for (const c of child.children) this.children.push(c);
      } else {
        this.children.push(child);
      }
      return child;
    }
    remove() {}
    getBoundingClientRect() {
      return { left: 100, top: 100, bottom: 260, right: 760, width: 660, height: 160 };
    }
    querySelectorAll() { return []; }
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, []);
      this._listeners.get(type).push(fn);
    }
    removeEventListener(type, fn) {
      const list = this._listeners.get(type);
      if (list) this._listeners.set(type, list.filter((f) => f !== fn));
    }
    dispatch(type, ev = {}) {
      for (const fn of this._listeners.get(type) || []) fn({ target: this, preventDefault() {}, stopPropagation() {}, ...ev });
    }
  }

  const line1 = new MockElement(['cm-line', 'cm-code-line', 'cm-code-body-first'], 660);
  const line2 = new MockElement(['cm-line', 'cm-code-line'], 960); // 超长行 maxOverflow = 300
  const line3 = new MockElement(['cm-line', 'cm-code-line', 'cm-code-body-last'], 660);
  const contentDOM = new MockElement();
  contentDOM.children = [line1, line2, line3];
  const scrollDOM = new MockElement();
  scrollDOM.scrollTop = 0;
  const dom = new MockElement();

  globalThis.Element = MockElement;
  globalThis.requestAnimationFrame = (cb) => { cb(); return 1; };
  globalThis.cancelAnimationFrame = () => {};
  globalThis.document = {
    documentElement: { dataset: { codeWrap: '0', codeLn: '1' } },
    createElement: () => new MockElement(),
    createDocumentFragment: () => ({ _isFrag: true, children: [], appendChild(c) { this.children.push(c); } }),
  };

  try {
    const view = { contentDOM, scrollDOM, dom };
    const plugin = codeHorizontalScroll.create(view);
    assert.equal(plugin.blocks.length, 1);
    const block = plugin.blocks[0];
    // bar 是真实 MockElement，手动把其 scrollWidth 设为可滚
    block.bar._baseSw = 1000;

    // 1. 拖拽底部滚动条到 120px：短行与长行全部同步到 120px
    block.bar.scrollLeft = 120;
    block.bar.dispatch('scroll');
    assert.equal(line1.scrollLeft, 120);
    assert.equal(line2.scrollLeft, 120);
    assert.equal(line3.scrollLeft, 120);

    // 2. 模拟 CM6 在 selectionSet 后调用 setAttrs() 清空所有代码行内联 style
    const st = EditorState.create({ doc: 'a' });
    plugin.update({
      startState: st,
      state: st,
      docChanged: false,
      viewportChanged: false,
      geometryChanged: false,
      selectionSet: true,
      focusChanged: false,
      transactions: [{}],
    });
    // docView.update() 在 ViewPlugin.update() 之后执行 setAttrs()，清空 style
    for (const l of [line1, line2, line3]) {
      l._props.clear();
      if (l._baseSw <= l.clientWidth) l._scrollLeft = 0;
    }

    // 微任务立即恢复 --code-pad-r 与 scrollLeft，阻止短行失去横向滚动能力
    await Promise.resolve();
    assert.equal(line1.style.getPropertyValue('--code-pad-r'), '960px');
    assert.equal(line3.style.getPropertyValue('--code-pad-r'), '960px');
    assert.equal(line1.scrollLeft, 120);
    assert.equal(line3.scrollLeft, 120);

    // 3. 继续拖拽底部滚动条到 220px：所有行同步跟进，且异步回声不倒拉
    block.bar.scrollLeft = 220;
    block.bar.dispatch('scroll');
    assert.equal(line1.scrollLeft, 220);
    assert.equal(line2.scrollLeft, 220);
    assert.equal(line3.scrollLeft, 220);
    // 模拟 line1 异步派发 scroll 回声
    contentDOM.dispatch('scroll', { target: line1 });
    assert.equal(block.bar.scrollLeft, 220);

    plugin.destroy();
  } finally {
    globalThis.document = prevDoc;
    globalThis.Element = prevEl;
    globalThis.requestAnimationFrame = prevRAF;
    globalThis.cancelAnimationFrame = prevCancelRAF;
  }
});

test('Issue #4 回归：切换含懒加载 StreamLanguage 代码块的长文档后切回短文档再打开新文档不抛出 RangeError', async () => {
  const fence = '`'.repeat(3);
  const shortDoc = '# Short\n\n' + 'c'.repeat(878) + '\n';
  const longDoc = '# Long\n\n' + 'a'.repeat(2500) + '\n\n' + fence + 'csharp\n' + 'var x = 1;\n'.repeat(100) + fence + '\n';
  const thirdDoc = '# Third\n\nHello Plume\n';

  const historySlot = new Compartment();
  const languageSlot = new Compartment();
  const diskFiles = new Map([
    ['C:/docs/short.md', shortDoc],
    ['C:/docs/long.md', longDoc],
    ['C:/docs/third.md', thirdDoc],
  ]);

  let currentState = EditorState.create({
    doc: '',
    extensions: [historySlot.of([]), languageSlot.of(createMarkdownExtension())],
  });
  const scrollDOM = { scrollTop: 0, scrollLeft: 0 };
  const view = {
    get state() {
      return currentState;
    },
    scrollDOM,
    setState(next) {
      currentState = next;
    },
    dispatch(spec) {
      currentState = currentState.update(spec).state;
    },
  };
  const state = { path: null, dir: null, untitledId: null, untitledTitle: '', dirty: false, autosave: false, eol: '\n', bom: false, encoding: 'utf-8' };
  const shell = {
    readMode: false,
    sourceMode: false,
    setWordGoal: () => {},
    syncTabs: () => {},
    setSaveError: () => {},
    bumpFileTree: () => {},
  };
  const samePath = (a, b) => !!a && !!b && a.replace(/\\/g, '/').toLowerCase() === b.replace(/\\/g, '/').toLowerCase();
  const prevWindow = globalThis.window;
  globalThis.window = {};
  try {
    let fileIO = null;
    const tabs = createTabsManager({
      state,
      view,
      shell,
      samePath,
      settleCurrentDocument: async () => true,
      openDiskDoc: (r, opts) => fileIO.openDiskDoc(r, opts),
      loadDoc: (c, p, opts) => fileIO.loadDoc(c, p, opts),
      flash: () => {},
      storage: createMockStorage(),
      getStudio: () => ({
        readFile: async (p) => ({ path: p, content: diskFiles.get(p), encoding: 'utf-8' }),
      }),
    });
    fileIO = createFileIO({
      state,
      view,
      shell,
      historySlot,
      languageSlot,
      readOnlySlot: null,
      tabs,
      samePath,
      setDirty: (v) => { state.dirty = v; },
      writeDraft: () => {},
      settleCurrentDocument: async () => true,
      setDocBase: () => {},
      cancelCellEditor: () => {},
      forgetMissingPastes: () => {},
      settlePastedImages: async (c) => c,
      getWordGoal: () => 0,
      updateStatus: () => {},
      renderOutline: () => {},
      sidebarVisible: () => false,
      sideView: () => 'files',
      openSheet: () => {},
      flash: () => {},
    });

    // 1. 打开短文档 short.md，再切到含 csharp 代码块的长文档 long.md
    fileIO.openDiskDoc({ path: 'C:/docs/short.md', content: shortDoc, encoding: 'utf-8' });
    const shortTab = tabs.documentTabs.find((t) => samePath(t.path, 'C:/docs/short.md'));
    const shortCxBefore = shortTab.editorState.field(Language.state).context;

    fileIO.openDiskDoc({ path: 'C:/docs/long.md', content: longDoc, encoding: 'utf-8' });
    const longCx = currentState.field(Language.state).context;
    assert.notEqual(shortCxBefore.skipped, longCx.skipped, '新旧文档的 ParseContext.skipped 不得共享数组引用');

    // 2. 模拟长文档在视口 2561 处异步加载 StreamLanguage 并触发 skipUntilInView
    longCx.updateViewport({ from: 0, to: 2561 });
    if (longCx.scheduleOn) await longCx.scheduleOn;
    longCx.work(200);
    assert.ok(longCx.skipped.length > 0, '长文档应产生视口外跳过区间');
    assert.equal(shortCxBefore.skipped.length, 0, '长文档跳过区间不得污染短文档缓存的 skipped');

    // 3. 切回缓存短文档后，再打开第三篇文档，全程不得抛出 RangeError
    await tabs.openTab('C:/docs/short.md');
    await tabs.openTab('C:/docs/third.md');
    assert.equal(state.path, 'C:/docs/third.md');
    assert.ok(currentState.doc.toString().includes('Hello Plume'));

    // 4. detachLanguageSkipped 应主动剔除已被污染的越界 skipped 项
    shortCxBefore.skipped.push({ from: 2561, to: 3600 });
    detachLanguageSkipped(shortTab.editorState);
    assert.equal(shortCxBefore.skipped.length, 0);
  } finally {
    globalThis.window = prevWindow;
  }
});

test('Issue #5 回归：光标在表格末行切出源码/进入只读模式会退出表格源码并锚定原行位置', () => {
  const md = [
    '# 日报',
    '',
    '| 时间 | 内容1 | 内容2 |',
    '| --- | --- | --- |',
    '| 2026-12-16 | 工作A | 工作B |',
    '| 2026-12-17 | 工作C | 工作D |',
    '| 2026-12-18 | 工作E | 工作F |',
    '',
    '结尾段落',
  ].join('\n');
  const docState = EditorState.create({ doc: md });
  const tables = scanTables(docState.doc);
  assert.equal(tables.length, 1);
  const table = tables[0];

  // 1. 只读模式下即使光标位于表格最后一行，shouldExpandTableSource 也必须返回 false
  const lastRowPos = docState.doc.line(table.endLine).to;
  const roState = EditorState.create({
    doc: md,
    selection: { anchor: lastRowPos },
    extensions: [EditorState.readOnly.of(true)],
  });
  assert.equal(shouldExpandTableSource(roState, table), false, '只读模式不得展开表格源码');

  // 2. 源码行号与视觉行号互转契约
  assert.equal(tableSourceLineToVisualRow(table, table.startLine), 0);
  assert.equal(tableSourceLineToVisualRow(table, table.endLine), 3);
  assert.equal(tableVisualRowToSourceLine(table, 3), table.endLine);

  // 3. 退出表格选区落点：有后续正文时落在表后第一行，无后续正文时落在表前
  const exitPos = computeTableExitPos(docState.doc, table);
  assert.equal(docState.doc.lineAt(exitPos).number, table.endLine + 1);

  // 4. 光标位于表格最后一行且在视口中可见时退出源码模式：产出表外 exitPos + table-row 锚点
  const fakeViewInTable = {
    state: EditorState.create({ doc: md, selection: { anchor: lastRowPos } }),
    scrollDOM: {
      scrollTop: 500,
      getBoundingClientRect: () => ({ top: 100, bottom: 700, height: 600 }),
    },
    coordsAtPos: () => ({ top: 420, bottom: 444 }),
    lineBlockAtHeight: () => ({ from: 0 }),
  };
  const anchorInTable = captureModeSwitchAnchor(fakeViewInTable, false);
  assert.equal(anchorInTable.kind, 'table-row');
  assert.equal(anchorInTable.visualRow, 3);
  assert.equal(anchorInTable.offsetY, 320);
  assert.equal(anchorInTable.exitPos, exitPos);

  // 5. 光标位于表格下一行（空行/正文）时：直接锚定光标行与视口偏移，不误跳表顶
  const nextLinePos = docState.doc.line(table.endLine + 1).from;
  const fakeViewBelowTable = {
    state: EditorState.create({ doc: md, selection: { anchor: nextLinePos } }),
    scrollDOM: {
      scrollTop: 500,
      getBoundingClientRect: () => ({ top: 100, bottom: 700, height: 600 }),
    },
    coordsAtPos: () => ({ top: 460, bottom: 484 }),
    lineBlockAtHeight: () => ({ from: 0 }),
  };
  const anchorBelow = captureModeSwitchAnchor(fakeViewBelowTable, false);
  assert.equal(anchorBelow.kind, 'pos');
  assert.equal(anchorBelow.pos, nextLinePos);
  assert.equal(anchorBelow.offsetY, 360);
  assert.equal(anchorBelow.exitPos, null);
});

test('Issue #6 回归：6 列工作日志表格短日期列不被压成竖排，且普通分隔行不被误判为显式窄列', () => {
  const md = [
    '| 时间 | 内容1 | 内容2 | 内容3 | 内容4 | 内容5 |',
    '| --- | --- | --- | --- | --- | --- |',
    '| 2026-08-05 | 沟通后续工作流程 | 查看 RMS_UPLOADRECIPRE 程序的相关逻辑 | 查看Rms Client软件的使用 | 使用RMSClient测试 | 完善代码逻辑 |',
    '| 2026-12-18 | 优化SDSS-CR24910程序逻辑 | 测试SDSS-CR24910程序逻辑 | 参加ESD产线培训会议 | 完善SDSS-CR24910设计文档 | |',
  ].join('\n');
  const tables = scanTables(EditorState.create({ doc: md }).doc);
  assert.equal(tables.length, 1);

  const layout = computeTableColumnLayout(tables[0].rows, tables[0].cols, tables[0].delimiters);
  assert.equal(layout.explicit, false);
  assert.ok(layout.minTableWidth >= 760, `6 列工作表 minTableWidth 应 >= 760，实际 ${layout.minTableWidth}`);
  const timeColPx = (layout.percents[0] / 100) * layout.minTableWidth;
  assert.ok(timeColPx >= 110, `日期列「2026-12-18」保底宽度应 >= 110px，实际 ${timeColPx.toFixed(1)}px`);
  assert.equal(computeTableMinWidth(tables[0].rows, tables[0].cols, tables[0].delimiters), layout.minTableWidth);

  // 普通对齐/Prettier 分隔行（含 < 6 个 - 的列）不得被当成显式窄列宽（48px）
  assert.equal(parseTableColumnWidths(['----', '----------------', '----------------', '----']), null);
});

test('Issue #2：工作区打开文件夹统一入口与 Ctrl+Shift+O 快捷键绑定完整', () => {
  assert.equal(ACCEL['open-folder'], 'Ctrl+Shift+O');
  const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');
  const sidebar = fs.readFileSync(path.join(dir, 'components/Sidebar.vue'), 'utf8');
  const fileTree = fs.readFileSync(path.join(dir, 'components/FileTree.vue'), 'utf8');
  assert.equal(sidebar.includes('id="sidebar-open-folder"'), false, '侧栏顶部标签行不再挤入重复的打开文件夹按钮');
  assert.ok(fileTree.includes("run('open-folder')") && fileTree.includes("accel: 'Ctrl+Shift+O'"));
  assert.ok(fileTree.includes('id="file-more-menu-btn"') && fileTree.includes('role="menuitem"'));
});

test('Issue #3：独立行 HTML <img> 实时预览、属性写回、工作区相对目录与图片整理闭环', async () => {
  // 1. 解析独立行 HTML <img> 并拦截危险协议
  const img = parseStandaloneHtmlImage('  <img width="706" height="356" alt="截图" src="assets/a.png" align="center" />  ');
  assert.ok(img);
  assert.equal(img.src, 'assets/a.png');
  assert.equal(img.alt, '截图');
  assert.equal(img.width, '706');
  assert.equal(img.align, 'center');
  assert.equal(parseStandaloneHtmlImage('正文混排 <img src="assets/a.png">'), null);
  assert.equal(parseStandaloneHtmlImage('<img src="javascript:alert(1)">'), null);

  // 2. HTML <img> 属性更新保留原有属性
  const updated = updateHtmlImageAttrs('<img src="assets/a.png" alt="demo" height="100">', { width: '480', align: 'left' });
  assert.ok(updated.includes('width="480"') && updated.includes('align="left"') && updated.includes('src="assets/a.png"'));

  // 3. blockDecorations 对独立行 HTML <img> 生成 ImageWidget 替换装饰
  const md = '# Title\n\n<img src="assets/demo.png" width="420" alt="html-img">\n\n正文\n';
  const st = EditorState.create({ doc: md, selection: { anchor: 0 }, extensions: [blockDecorations] });
  const decos = st.field(blockDecorations);
  let foundWidget = null;
  decos.between(0, md.length, (_from, _to, val) => {
    if (val.spec?.widget instanceof ImageWidget) foundWidget = val.spec.widget;
  });
  assert.ok(foundWidget, '独立行 HTML <img> 应渲染为 ImageWidget');
  assert.equal(foundWidget.src, 'assets/demo.png');
  assert.equal(foundWidget.width, '420');

  // 4. resolveImageFolder 支持 ${root}/assets 与工作区边界内 ../assets，并拦截越界 ../../etc
  assert.equal(resolveImageFolder('${root}/assets', 'C:/ws/sub/a.md', 'C:/ws'), '../assets');
  assert.equal(resolveImageFolder('${root}/assets', 'C:/ws/a.md', 'C:/ws'), 'assets');
  assert.equal(resolveImageFolder('../assets', 'C:/ws/sub/a.md', 'C:/ws'), '../assets');
  assert.equal(resolveImageFolder('../../etc', 'C:/ws/sub/a.md', 'C:/ws'), 'etc');

  // 5. collectDocumentImages 同时归集与回写 Markdown 与 HTML <img> 引用
  let docText = '![m](raw/one.png)\n\n<img width="300" src="raw/two.png">\n';
  const dispatched = [];
  const fakeView = {
    get state() {
      return { doc: { toString: () => docText } };
    },
    dispatch(spec) {
      dispatched.push(spec);
      if (spec.changes) docText = spec.changes.insert;
    },
  };
  let collectedArgs = null;
  const prevWindow = globalThis.window;
  globalThis.window = {
    studio: {
      collectImages: async (sources, docPath, folder, rootDir) => {
        collectedArgs = { sources, docPath, folder, rootDir };
        return {
          'raw/one.png': { rel: 'assets/one.png' },
          'raw/two.png': { rel: 'assets/two.png' },
        };
      },
    },
  };
  try {
    const ops = createImageOps({
      view: fakeView,
      state: { path: 'C:/ws/sub/note.md' },
      getRootDir: () => 'C:/ws',
      flash: () => {},
      copyText: () => {},
      insertAtCursor: () => {},
      imageSourceRange: () => null,
      openSheet: () => {},
      closeSettings: () => {},
      run: () => {},
      save: async () => true,
    });
    await ops.collectDocumentImages();
    assert.deepEqual(collectedArgs.sources.sort(), ['raw/one.png', 'raw/two.png']);
    assert.equal(collectedArgs.rootDir, 'C:/ws');
    assert.ok(docText.includes('![m](assets/one.png)'));
    assert.ok(docText.includes('<img width="300" src="assets/two.png">'));
  } finally {
    globalThis.window = prevWindow;
  }
});

test('Issue #7：Pointer 标签拖拽计算正确区分插入方向与固定分组边界', () => {
  const rects = [
    { path: 'pin1.md', pinned: true, left: 0, right: 80 },
    { path: 'a.md', pinned: false, left: 84, right: 184 },
    { path: 'b.md', pinned: false, left: 188, right: 288 },
    { path: 'c.md', pinned: false, left: 292, right: 392 },
  ];
  // 拖着 a.md 移动到 b.md 右半侧 -> 插入到 b.md 之后
  assert.deepEqual(computeTabDropTarget(rects, 'a.md', false, 260), { path: 'b.md', after: true });
  // 拖着 c.md 移动到 a.md 左半侧 -> 插入到 a.md 之前
  assert.deepEqual(computeTabDropTarget(rects, 'c.md', false, 100), { path: 'a.md', after: false });
  // 拖着普通标签越到固定标签区域（左越界）-> 只吸附到同组首个普通标签 a.md 之前，不跨固定组
  assert.deepEqual(computeTabDropTarget(rects, 'b.md', false, 30), { path: 'a.md', after: false });
  // 在自身区间内不触发重排
  assert.equal(computeTabDropTarget(rects, 'a.md', false, 120), null);
});

test('Issue #8：顶部右侧悬浮快捷栏配置持久化、视图开关与无焦点抢占契约', () => {
  assert.ok(SETTINGS_KEYS.includes(QUICK_BAR_VISIBLE_KEY));
  const palette = buildPaletteCommands();
  assert.ok(palette.some((c) => c.cmd === 'toggle-quick-bar'));
  const menus = createMenus({
    state: { typewriter: false },
    shell: { tabsVisible: true, quickBarVisible: true, readMode: false },
    readRecent: () => [],
    sidebarVisible: () => true,
    sideView: () => 'files',
    isSourceMode: () => false,
    getImageOps: () => null,
    flash: () => {},
  });
  const viewMenu = menus.find((m) => m.id === 'view');
  assert.ok(viewMenu.items().some((it) => it.cmd === 'toggle-quick-bar'));

  const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');
  const overlay = fs.readFileSync(path.join(dir, 'components/ReadingOverlay.vue'), 'utf8');
  assert.ok(overlay.includes('floating-quickbar'));
  for (const cmd of ['quick-open', 'save-as', 'zoom-out', 'zoom-reset', 'zoom-in', 'settings', 'check-update']) {
    assert.ok(overlay.includes(`runQuickCmd('${cmd}')`), `悬浮快捷栏应包含命令 ${cmd}`);
  }
  assert.ok(overlay.includes('appearance:width:'), '悬浮快捷栏应包含版心宽度切换命令');
  for (const removed of ['new', 'open', 'open-folder', 'save']) {
    assert.equal(overlay.includes(`runQuickCmd('${removed}')`), false, `悬浮快捷栏不应再包含冗余命令 ${removed}`);
  }
  assert.ok(overlay.includes('@mousedown.prevent'));

  // 版心宽度步进纯函数契约：预设档位边界与自定义百分比过渡
  assert.equal(stepPageWidth('narrow', 58, -1), 'narrow');
  assert.equal(stepPageWidth('narrow', 58, 1), 'standard');
  assert.equal(stepPageWidth('standard', 72, 1), 'wide');
  assert.equal(stepPageWidth('wide', 84, 1), 'full');
  assert.equal(stepPageWidth('full', 100, 1), 'full');
  assert.equal(stepPageWidth('full', 100, -1), 'wide');
  assert.equal(stepPageWidth('custom', 65, 1), 'standard');
  assert.equal(stepPageWidth('custom', 65, -1), 'narrow');
  assert.equal(stepPageWidth('custom', 90, 1), 'full');
  assert.equal(stepPageWidth('custom', 90, -1), 'wide');
});

test('Issue #11：多标签禁止压缩宽度，溢出显示左右滑动箭头且新建按钮常驻右侧', () => {
  assert.deepEqual(computeTabScrollState(0, 600, 600), {
    hasOverflow: false,
    canScrollLeft: false,
    canScrollRight: false,
  });
  assert.deepEqual(computeTabScrollState(0, 600, 1200), {
    hasOverflow: true,
    canScrollLeft: false,
    canScrollRight: true,
  });
  assert.deepEqual(computeTabScrollState(200, 600, 1200), {
    hasOverflow: true,
    canScrollLeft: true,
    canScrollRight: true,
  });
  assert.deepEqual(computeTabScrollState(600, 600, 1200), {
    hasOverflow: true,
    canScrollLeft: true,
    canScrollRight: false,
  });
  assert.ok(computeTabScrollStep(600) >= 180);

  const srcDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');
  const tabsVue = fs.readFileSync(path.join(srcDir, 'components/DocumentTabs.vue'), 'utf8');
  const chromeCss = fs.readFileSync(path.join(srcDir, 'editor/styles/chrome.css'), 'utf8');
  assert.ok(tabsVue.includes('class="document-tabs-strip"') && tabsVue.includes('scrollTabs(-1)') && tabsVue.includes('scrollTabs(1)'));
  const tabRule = /\.document-tab\s*\{([^}]*)\}/.exec(chromeCss);
  assert.ok(tabRule && /flex:\s*0\s+0\s+auto/.test(tabRule[1]) && !/min-width:\s*0\s*;/.test(tabRule[1]), '标签必须禁止收缩并保留最小可读宽度');

  // 单行合并顶栏：TitleBar 内嵌 DocumentTabs 且保护标签控件不触发窗口拖动，App.vue 不再重复渲染独立标签行
  const titleBarVue = fs.readFileSync(path.join(srcDir, 'components/TitleBar.vue'), 'utf8');
  const appVue = fs.readFileSync(path.join(srcDir, 'App.vue'), 'utf8');
  assert.ok(titleBarVue.includes('<DocumentTabs'), 'TitleBar 应内嵌 DocumentTabs 合并为单行顶栏');
  assert.ok(titleBarVue.includes("'document-tab'") && titleBarVue.includes("'document-tab-add'"), 'NO_DRAG 应放行标签交互控件');
  assert.ok(titleBarVue.includes('v-show="!showTabsInBar"'), '收起标签栏时应回显文件名并保持 #st-file / #st-dirty 常驻 DOM');
  assert.equal(appVue.includes('<DocumentTabs'), false, 'App.vue 不应再渲染第二行独立标签栏');
});

test('自定义主题引擎：ID 校验、派生色计算、序列化往返、重写与安全转义', () => {
  assert.equal(isValidCustomThemeId('aurora'), true);
  assert.equal(isValidCustomThemeId('mint-morning_2'), true);
  assert.equal(isValidCustomThemeId('base'), false);
  assert.equal(isValidCustomThemeId('white'), false);
  assert.equal(isValidCustomThemeId('night'), false);
  assert.equal(isValidCustomThemeId('../bad'), false);
  assert.equal(isValidCustomThemeId('Upper'), false);

  const taken = new Set(['custom', 'aurora']);
  assert.equal(slugifyThemeId('Aurora', taken), 'aurora-1');
  assert.equal(slugifyThemeId('薄荷晨光', taken), 'custom-1');
  assert.equal(slugifyThemeId('white', taken), 'white-1');

  assert.equal(colorToHexInput('#abc'), '#aabbcc');
  assert.equal(colorToHexInput('rgb(37, 99, 235)'), '#2563eb');
  assert.equal(isColorDark('#1c2028'), true);
  assert.equal(isColorDark('#ffffff'), false);

  const baseVars = {
    '--bg': '#ffffff',
    '--bg-soft': '#f4f6f8',
    '--chrome-bg': '#f3f5f8',
    '--text': '#2c3440',
    '--accent': '#2563eb',
    '--accent-soft': 'rgba(37, 99, 235, 0.1)',
    '--border': '#e4e9f0',
    '--code-bg': '#f5f7fa',
  };
  const derived = deriveCompanionTokens(
    { '--accent': '#10b981', '--bg': '#fefefe' },
    baseVars,
    false,
    new Set(['--accent', '--bg']),
  );
  assert.equal(derived['--caret'], '#10b981');
  assert.ok(derived['--accent-soft'].includes('16, 185, 129'), '改动强调色应自动派生 --accent-soft');
  assert.ok(derived['--sel-bg'].includes('16, 185, 129'), '改动强调色应自动派生 --sel-bg');

  const derivedKeepExplicit = deriveCompanionTokens(
    { '--accent': '#10b981', '--accent-soft': 'rgba(1, 2, 3, 0.5)' },
    baseVars,
    false,
    new Set(['--accent', '--accent-soft']),
  );
  assert.equal(derivedKeepExplicit['--accent-soft'], 'rgba(1, 2, 3, 0.5)', '显式指定的派生项不应被覆盖');

  const cssText = serializeCustomThemeCss(
    {
      id: 'mint-dawn',
      label: '薄荷晨光',
      base: 'white',
      dark: false,
      tokens: derived,
      fontStyle: 'serif',
      h1Align: 'center',
      extraCss: '.cm-heading-1 { letter-spacing: 0.03em; }',
    },
    baseVars,
  );
  assert.ok(cssText.includes(':root[data-theme="mint-dawn"]'));
  assert.ok(cssText.includes('@plume-custom-css'));

  const parsed = parseCustomThemeCss('mint-dawn', cssText, { white: baseVars });
  assert.equal(parsed.label, '薄荷晨光');
  assert.equal(parsed.base, 'white');
  assert.equal(parsed.dark, false);
  assert.equal(parsed.fontStyle, 'serif');
  assert.equal(parsed.h1Align, 'center');
  assert.equal(parsed.tokens['--accent'], '#10b981');
  assert.ok(parsed.extraCss.includes('letter-spacing: 0.03em'));

  const externalRaw = `:root[data-theme="ext"] { --bg: #181c24; --accent: #f59e0b; --text: #e5e7eb; }\n.cm-line { color: red; }`;
  const externalParsed = parseCustomThemeCss('ext', externalRaw, { night: { '--bg': '#1c2028' } });
  assert.equal(externalParsed.dark, true, '外部无元信息 CSS 应按 --bg 亮度自动推断深浅模式');
  assert.deepEqual(externalParsed.swatch, ['#181c24', '#f59e0b', '#e5e7eb']);
  assert.equal(externalParsed.extraCss, '.cm-line { color: red; }');
  assert.equal(parseCssVars(externalRaw)['--accent'], '#f59e0b');

  const whiteSample = ':root[data-theme="white"],\n:root:not([data-theme]) {\n  --bg: #fff;\n}';
  const rewritten = rewriteBaseThemeCssForId(whiteSample, 'mint-dawn');
  assert.equal(rewritten.includes(':root:not([data-theme])'), false);
  assert.ok(rewritten.includes(':root[data-theme="mint-dawn"]'));

  assert.equal(escapeStyleTagCss('a</STYLE>b'), 'a<\\/style>b');

  const imported = validateImportedThemeCss('white.css', ':root[data-theme="white"] { --bg: #fafafa; }', new Set(['white']));
  assert.equal(imported.id, 'white-1');
  assert.ok(imported.css.includes(':root[data-theme="white-1"]'));
  assert.throws(() => validateImportedThemeCss('empty.css', '   '), /为空/);
});

test('自定义主题接入命令面板与设置备份白名单', () => {
  assert.ok(SETTINGS_KEYS.includes(CUSTOM_THEMES_KEY), 'SETTINGS_KEYS 应包含浏览器端自定义主题键');
  assert.ok(SETTINGS_KEYS.includes(THEME_REGISTRY_URL_KEY), 'SETTINGS_KEYS 应包含自定义主题库地址键');
  const cmds = buildPaletteCommands().map((c) => c.cmd);
  assert.ok(cmds.includes('theme-customize'));
  assert.ok(cmds.includes('theme-import'));
  assert.ok(cmds.includes('theme-reload'));
  assert.ok(cmds.includes('theme-gallery'));
});

test('在线主题库纯逻辑：URL 规范化、安全路径校验、镜像排序与筛选', () => {
  assert.equal(
    normalizeRegistryBaseUrl('https://leftandblue.github.io/plume-themes/registry.json'),
    'https://leftandblue.github.io/plume-themes',
  );
  assert.equal(normalizeRegistryBaseUrl('http://127.0.0.1:4173///'), 'http://127.0.0.1:4173');
  assert.equal(normalizeRegistryBaseUrl('http://localhost:4173'), 'http://localhost:4173');
  assert.throws(() => normalizeRegistryBaseUrl('http://example.com/themes'), /HTTPS/);
  assert.throws(() => normalizeRegistryBaseUrl('file:///C:/themes'), /不支持/);

  assert.equal(DEFAULT_THEME_REGISTRY_URLS[0], 'https://leftandblue.github.io/plume-themes');
  const candidates = buildRegistryCandidateUrls('http://127.0.0.1:4173');
  assert.equal(candidates[0], 'http://127.0.0.1:4173');
  assert.equal(candidates[1], DEFAULT_THEME_REGISTRY_URLS[0]);

  assert.equal(isSafeCssRelPath('themes/tokyo-night.css'), true);
  assert.equal(isSafeCssRelPath('../evil.css'), false);
  assert.equal(isSafeCssRelPath('/abs/path.css'), false);
  assert.equal(isSafeCssRelPath('themes/script.js'), false);

  const cssUrls = buildThemeCssCandidateUrls(
    { id: 'tokyo-night', cssPath: 'themes/tokyo-night.css' },
    'http://127.0.0.1:4173',
  );
  assert.equal(cssUrls[0], 'http://127.0.0.1:4173/themes/tokyo-night.css');
  assert.throws(() => buildThemeCssCandidateUrls({ id: 'bad', cssPath: '../a.css' }), /不安全/);

  assert.equal(compareSemver('1.2.0', '1.1.9'), 1);
  assert.equal(compareSemver('1.0.0', '1.0.0'), 0);
  assert.equal(compareSemver('0.9.5', '1.0.0'), -1);

  const payload = normalizeRegistryPayload({
    schemaVersion: 1,
    themes: [
      { id: 'white', name: 'Shadow Builtin', dark: false },
      {
        id: 'tokyo-night',
        name: 'Tokyo Night（东京之夜）',
        nameEn: 'Tokyo Night',
        author: 'Plume Team',
        version: '1.2.0',
        base: 'night',
        dark: true,
        tags: ['Dark', 'Coding'],
        description: '深靛蓝主题',
        cssPath: 'themes/tokyo-night.css',
        downloads: 1280,
        swatch: ['#1a1b26', '#7aa2f7', '#c0caf5'],
      },
      {
        id: 'ink-wash',
        name: 'Ink Wash（水墨宣纸）',
        author: 'Plume Team',
        version: '1.0.0',
        base: 'white',
        dark: false,
        tags: ['light', 'serif'],
        description: '宣纸主题',
      },
    ],
  });
  assert.equal(payload.themes.length, 2, '应过滤掉与内置主题重名的条目');

  const installedCustoms = [{ id: 'tokyo-night', version: '1.0.0' }];
  assert.equal(getInstalledThemeStatus(payload.themes[0], installedCustoms), 'updatable');
  assert.equal(getInstalledThemeStatus(payload.themes[1], installedCustoms), 'not_installed');

  assert.equal(filterRegistryThemes(payload.themes, { mode: 'dark' }).length, 1);
  assert.equal(filterRegistryThemes(payload.themes, { mode: 'light' }).length, 1);
  assert.equal(filterRegistryThemes(payload.themes, { mode: 'installed', customThemes: installedCustoms }).length, 1);
  assert.equal(filterRegistryThemes(payload.themes, { tag: 'serif' }).length, 1);
  assert.equal(filterRegistryThemes(payload.themes, { query: '水墨' }).length, 1);
  assert.equal(filterRegistryThemes(payload.themes, { sort: 'downloads' })[0].id, 'tokyo-night');
  assert.equal(formatDownloadCount(0), '0');
  assert.equal(formatDownloadCount(1280), '1.3k');
  assert.equal(formatDownloadCount(12500), '13k');

  const prepared = prepareRegistryCssForInstall(
    payload.themes[0],
    ':root[data-theme="old-id"] { --bg: #1a1b26; --text: #c0caf5; }',
  );
  assert.ok(prepared.includes('/* @plume-theme'), '缺失元信息头时应自动补齐');
  assert.ok(prepared.includes('version: 1.2.0'));
  assert.ok(prepared.includes(':root[data-theme="tokyo-night"]'));
});

test('custom-theme 支持可选扩展元信息头往返', () => {
  const baseVars = { '--bg': '#ffffff', '--text': '#2c3440', '--accent': '#2563eb' };
  const css = serializeCustomThemeCss(
    {
      id: 'meta-demo',
      label: 'Meta Demo',
      base: 'white',
      dark: false,
      author: 'Alice',
      version: '2.1.0',
      description: 'Test description',
      tags: ['light', 'demo'],
      license: 'MIT',
      tokens: { ...baseVars },
    },
    baseVars,
  );
  const parsed = parseCustomThemeCss('meta-demo', css, { white: baseVars });
  assert.equal(parsed.author, 'Alice');
  assert.equal(parsed.version, '2.1.0');
  assert.equal(parsed.description, 'Test description');
  assert.deepEqual(parsed.tags, ['light', 'demo']);
  assert.equal(parsed.license, 'MIT');

  const plain = serializeCustomThemeCss({ id: 'plain-demo', label: 'Plain', base: 'white', dark: false }, baseVars);
  assert.equal(plain.includes('author:'), false);
  assert.equal(plain.includes('version:'), false);
});

test('normalizeModeBg 清洗非法颜色并补全双槽结构', () => {
  assert.deepEqual(normalizeModeBg(null), {
    light: { view: '', source: '' },
    dark: { view: '', source: '' },
  });
  assert.deepEqual(
    normalizeModeBg({
      light: { view: ' #f7f3eb ', source: 'url(evil)' },
      dark: { view: 'rgb(20, 24, 32)', source: 'not-a-color' },
    }),
    {
      light: { view: '#f7f3eb', source: '' },
      dark: { view: 'rgb(20, 24, 32)', source: '' },
    },
  );
  assert.deepEqual(normalizeModeBg({ light: { source: '#eef5f0' } }), {
    light: { view: '', source: '#eef5f0' },
    dark: { view: '', source: '' },
  });
});

test('custom-theme 可选变量 --source-bg 序列化与清空行为', () => {
  const baseVars = { '--bg': '#ffffff', '--text': '#2c3440', '--accent': '#2563eb' };
  const withSource = serializeCustomThemeCss(
    {
      id: 'source-bg-demo',
      label: 'Source Bg Demo',
      base: 'white',
      dark: false,
      tokens: { ...baseVars, '--source-bg': '#f4f6f9' },
    },
    baseVars,
  );
  assert.ok(withSource.includes('--source-bg: #f4f6f9;'));
  const parsed = parseCustomThemeCss('source-bg-demo', withSource, { white: baseVars });
  assert.equal(parsed.tokens['--source-bg'], '#f4f6f9');

  const cleared = serializeCustomThemeCss(
    {
      id: 'source-bg-clear',
      label: 'Source Bg Clear',
      base: 'white',
      dark: false,
      tokens: { ...baseVars, '--source-bg': '' },
    },
    { ...baseVars, '--source-bg': '#eeeeee' },
  );
  assert.equal(cleared.includes('--source-bg:'), false, '清空 --source-bg 时不应输出或回填 baseVars');
});

test('进阶主题令牌：--fence-* / --chrome-text* / --callout-* 与元信息块契约', () => {
  const baseVars = {
    '--bg': '#ffffff',
    '--chrome-bg': '#f3f5f8',
    '--text': '#242a31',
    '--code-bg': '#f5f7f9',
    '--code-text': '#3884fe',
  };
  const derived = deriveCompanionTokens(
    {
      '--chrome-bg': '#183055',
      '--chrome-text': '#eef4fc',
      '--fence-bg': '#183055',
      '--fence-text': '#f8f8f2',
      '--callout-note': '#3884fe',
    },
    baseVars,
    false,
    new Set(['--chrome-bg', '--chrome-text', '--fence-bg', '--fence-text', '--callout-note']),
  );
  assert.ok(derived['--chrome-text-muted'], '显式设置 --chrome-text 时应派生 --chrome-text-muted');
  assert.ok(derived['--chrome-text-faint'], '显式设置 --chrome-text 时应派生 --chrome-text-faint');
  assert.ok(derived['--fence-border'], '显式设置 --fence-bg 时应派生 --fence-border');

  const mdCss = fs.readFileSync(path.join(ROOT, 'src/editor/styles/markdown.css'), 'utf8');
  assert.ok(mdCss.includes('var(--fence-bg, var(--code-bg))'));
  assert.ok(mdCss.includes('var(--callout-note,'));
  assert.ok(mdCss.includes('var(--frontmatter-bg,'));
  assert.ok(mdCss.includes('var(--toc-bg,'));
  assert.ok(mdCss.includes('var(--footnote-bg,'));

  const exportCss = fs.readFileSync(path.join(ROOT, 'src/editor/styles/export/base.css'), 'utf8');
  assert.ok(exportCss.includes('var(--fence-bg, var(--code-bg'));
  assert.ok(exportCss.includes('var(--callout-note,'));
  assert.ok(exportCss.includes('var(--frontmatter-bg,'));

  const chromeCss = fs.readFileSync(path.join(ROOT, 'src/editor/styles/chrome.css'), 'utf8');
  assert.ok(chromeCss.includes('--_paper-text: var(--text)'));
  assert.ok(chromeCss.includes('--text: var(--chrome-text, var(--_paper-text))'));

  const wc = styleWeChatHtml(
    '<p>inline <code>foo</code></p><pre><code>const x = 1;</code></pre><div class="callout callout-note"><p>hi</p></div>',
    {
      themeId: 'blubook',
      tokens: {
        ...extractThemeTokens('white'),
        codeBg: '#f5f7f9',
        codeText: '#3884fe',
        fenceBg: '#183055',
        fenceBorder: '#243e66',
        fenceText: '#f8f8f2',
        calloutNote: '#3884fe',
      },
    },
  );
  assert.ok(wc.html.includes('background:#f5f7f9;color:#3884fe'), '行内代码应继续使用浅色 --code-bg');
  assert.ok(wc.html.includes('background:#183055;border:1px solid #243e66'), '围栏代码块应独立使用深色 --fence-bg');
  assert.ok(wc.html.includes('border-left:4px solid #3884fe'), 'Callout 应应用 --callout-note 变量色');
});

test('方向 4：Mermaid 主题色板引擎与编辑器/导出隔离初始化', () => {
  const sepiaCss = fs.readFileSync(path.join(ROOT, 'src/editor/styles/themes/sepia.css'), 'utf8');
  const nordCss = fs.readFileSync(path.join(ROOT, 'src/editor/styles/themes/nord.css'), 'utf8');
  const whiteCss = fs.readFileSync(path.join(ROOT, 'src/editor/styles/themes/white.css'), 'utf8');

  const sepiaCfg = resolveMermaidThemeConfigFromCss(sepiaCss, { themeId: 'sepia', dark: false });
  const nordCfg = resolveMermaidThemeConfigFromCss(nordCss, { themeId: 'nord', dark: true });
  const whiteCfg = resolveMermaidThemeConfigFromCss(whiteCss, { themeId: 'white', dark: false });

  assert.equal(sepiaCfg.theme, 'base');
  assert.equal(nordCfg.theme, 'base');
  assert.equal(sepiaCfg.themeVariables.darkMode, false);
  assert.equal(nordCfg.themeVariables.darkMode, true);
  assert.notEqual(sepiaCfg.key, whiteCfg.key);
  assert.notEqual(nordCfg.key, whiteCfg.key);
  assert.match(sepiaCfg.themeVariables.background, /^#[0-9a-f]{6}$/i);
  assert.match(nordCfg.themeVariables.primaryColor, /^#[0-9a-f]{6}$/i);
  assert.match(nordCfg.themeVariables.nodeBorder, /^#[0-9a-f]{6}$/i);

  // 支持 var(...) 与半透明 rgba(...) 叠底，绝不把未解析的 var() 喂给 Mermaid
  const resolved = buildMermaidThemeConfig({
    themeId: 'alpha-test',
    dark: false,
    vars: {
      '--bg': '#ffffff',
      '--bg-soft': '#f2f4f8',
      '--quote-bg': 'var(--bg-soft)',
      '--border': 'rgba(0, 0, 0, 0.12)',
      '--accent': '#4870ac',
    },
  });
  for (const [k, v] of Object.entries(resolved.themeVariables)) {
    if (typeof v === 'string' && k !== 'fontFamily') {
      assert.match(v, /^#[0-9a-f]{6}$/i, `themeVariables.${k} 必须是规范 6 位 hex，实际为 ${v}`);
    }
  }

  assert.notEqual(resolved.fontFamily, 'inherit');
  assert.equal(resolved.fontFamily, resolved.themeVariables.fontFamily);
  assert.equal(resolved.fontFamily.includes('var('), false);

  const serifCfg = buildMermaidThemeConfig({
    themeId: 'alpha-test',
    dark: false,
    vars: {
      '--bg': '#ffffff',
      '--bg-soft': '#f2f4f8',
      '--quote-bg': 'var(--bg-soft)',
      '--border': 'rgba(0, 0, 0, 0.12)',
      '--accent': '#4870ac',
      '--font-body': 'var(--font-serif)',
      '--font-serif': '"Georgia", serif',
    },
  });
  assert.equal(serifCfg.fontFamily, '"Georgia", serif');
  assert.equal(serifCfg.themeVariables.fontFamily, '"Georgia", serif');
  assert.notEqual(serifCfg.key, resolved.key, '字体变化必须更新缓存 key');

  // 编辑器（深色）与 PDF 导出（浅色）交替调用必须重新 initialize，不能互相污染
  const calls = [];
  const fakeMermaid = { initialize: (opts) => calls.push(opts) };
  assert.equal(applyMermaidThemeConfig(fakeMermaid, nordCfg, { scope: 'editor' }), true);
  assert.equal(applyMermaidThemeConfig(fakeMermaid, nordCfg, { scope: 'editor' }), false, '同 scope 同主题跳过重复 init');
  assert.equal(applyMermaidThemeConfig(fakeMermaid, whiteCfg, { scope: 'export' }), true, '切到导出浅色主题必须重新 init');
  assert.equal(applyMermaidThemeConfig(fakeMermaid, nordCfg, { scope: 'editor' }), true, '切回编辑器深色必须重新 init');
  assert.equal(calls.length, 3);
  assert.equal(calls[0].themeVariables.darkMode, true);
  assert.equal(calls[1].themeVariables.darkMode, false);
  assert.equal(calls[2].themeVariables.darkMode, true);
  assert.equal(calls[0].fontFamily, calls[0].themeVariables.fontFamily);
  assert.equal(calls[1].fontFamily, calls[1].themeVariables.fontFamily);
  assert.equal(calls[2].fontFamily, calls[2].themeVariables.fontFamily);
});

test('方向 3：图片自动图注判定与导出 <figure><figcaption> 转换', () => {
  assert.equal(isMeaningfulImageCaption('系统架构示意图'), true);
  assert.equal(isMeaningfulImageCaption('Fig 1. Pipeline'), true);
  assert.equal(isMeaningfulImageCaption(''), false);
  assert.equal(isMeaningfulImageCaption('image.png'), false);
  assert.equal(isMeaningfulImageCaption('assets/2026/shot.webp'), false);
  assert.equal(isMeaningfulImageCaption('image-202604011230'), false);
  assert.equal(isMeaningfulImageCaption('Pasted image 20260401'), false);
  assert.equal(isMeaningfulImageCaption('截屏 1'), false);

  const html = [
    '<p><img src="a.png" alt="系统架构示意图" style="width:420px"></p>',
    '<p><img src="b.png" alt="image.png" title="手动图注"></p>',
    '<p><img src="c.png" alt="image-20260401.png"></p>',
    '<p>行内图 <img src="d.png" alt="小图标"> 不转 figure</p>',
  ].join('\n');
  const out = applyImageCaptionsToHtml(html);
  assert.ok(
    out.includes('<figure class="plume-figure"><img src="a.png" alt="系统架构示意图" style="width:420px"><figcaption>系统架构示意图</figcaption></figure>'),
    '有意义的 alt 应转为 figure + figcaption',
  );
  assert.ok(
    out.includes('<figure class="plume-figure"><img src="b.png" alt="image.png" title="手动图注"><figcaption>手动图注</figcaption></figure>'),
    'title 优先于 alt',
  );
  assert.ok(
    out.includes('<p><img src="c.png" alt="image-20260401.png"></p>'),
    '裸文件名 alt 不应生成多余图注',
  );
  assert.ok(
    out.includes('<p>行内图 <img src="d.png" alt="小图标"> 不转 figure</p>'),
    '段落中的行内图片保持原样',
  );
});

test('方向 1+2+3：标题装饰、代码块圆点/连字、纸张卡片、表格/分割线 CSS 与主题菜单契约', () => {
  const mdCss = fs.readFileSync(path.join(ROOT, 'src/editor/styles/markdown.css'), 'utf8');
  const statusCss = fs.readFileSync(path.join(ROOT, 'src/editor/styles/statusbar.css'), 'utf8');
  const exportCss = fs.readFileSync(path.join(ROOT, 'src/editor/styles/export/base.css'), 'utf8');
  const themeJs = fs.readFileSync(path.join(ROOT, 'src/editor/theme.js'), 'utf8');
  const exportCmdJs = fs.readFileSync(path.join(ROOT, 'src/editor/export-commands.js'), 'utf8');
  const exportJs = fs.readFileSync(path.join(ROOT, 'src/editor/markdown-export.js'), 'utf8');
  const menuJs = fs.readFileSync(path.join(ROOT, 'src/editor/menu-config.js'), 'utf8');
  const i18nJs = fs.readFileSync(path.join(ROOT, 'src/i18n.js'), 'utf8');

  // 1. 声明式标题装饰预设：四种预设齐备，且绝不触碰 ::before（保护标题自动编号）
  for (const style of ['underline', 'bar', 'pill', 'editorial']) {
    assert.ok(mdCss.includes(`:root[data-heading-style="${style}"]`), `markdown.css 应支持 headingStyle=${style}`);
    assert.ok(exportCss.includes(`:root[data-heading-style="${style}"]`), `export/base.css 应支持 headingStyle=${style}`);
  }
  assert.equal(
    /:root\[data-heading-style=[^\]]+\][^{]*::before/.test(mdCss),
    false,
    '标题装饰预设不得占用 ::before，避免覆盖标题自动编号',
  );

  // 2. 代码块圆点、连字开关与可选圆角/阴影变量
  assert.ok(mdCss.includes(':root[data-code-dots="1"]'));
  assert.ok(mdCss.includes(':root[data-code-ligatures="0"]'));
  assert.ok(mdCss.includes('var(--fence-radius, 8px)'));
  assert.ok(exportCss.includes(':root[data-code-dots="1"] pre.code'));
  assert.ok(exportCss.includes(':root[data-code-ligatures="0"]'));
  assert.ok(exportCss.includes('var(--fence-radius, 8px)'));
  assert.ok(exportCss.includes('var(--fence-shadow, none)'));

  // 3. 居中纸张卡片（限定在主/分栏编辑器宿主，不波及表格单元格编辑器）、表格、分割线、图注、列表标记
  assert.ok(statusCss.includes(':root[data-page-card="1"] #editor-host > .cm-editor > .cm-scroller'));
  assert.ok(mdCss.includes(':root[data-table-style="minimal"]'));
  assert.ok(mdCss.includes(':root[data-table-style="academic"]'));
  assert.ok(exportCss.includes(':root[data-table-style="minimal"]'));
  assert.ok(exportCss.includes(':root[data-table-style="academic"]'));
  assert.equal(mdCss.includes('nth-child(even)'), false, '编辑器表格不应渲染斑马纹');
  assert.equal(exportCss.includes('nth-child(even)'), false, '导出表格不应渲染斑马纹');
  assert.ok(mdCss.includes(':root[data-hr-style="gradient"]'));
  assert.ok(mdCss.includes(':root[data-hr-style="dots"]'));
  assert.ok(exportCss.includes(':root[data-hr-style="gradient"]'));
  assert.ok(exportCss.includes(':root[data-hr-style="dots"]'));
  assert.ok(mdCss.includes(':root[data-image-captions="0"] .cm-image-title.is-alt-caption'));
  assert.ok(mdCss.includes('var(--img-radius, 8px)'));
  assert.ok(mdCss.includes('var(--list-marker,'));
  assert.ok(exportCss.includes('figure.plume-figure figcaption'));
  assert.ok(exportCss.includes('li::marker'));

  // 4. 偏好字段、导出转发、菜单控件与双语 i18n 完整同步
  for (const field of ['headingStyle', 'codeMacDots', 'codeLigatures', 'pageCard', 'tableStyle', 'hrStyle', 'imageCaptions']) {
    assert.ok(themeJs.includes(field), `theme.js 应包含偏好字段 ${field}`);
    assert.ok(menuJs.includes(field), `menu-config.js 应包含控件 ${field}`);
  }
  for (const field of ['headingStyle', 'codeMacDots', 'codeLigatures', 'tableStyle', 'hrStyle', 'imageCaptions']) {
    assert.ok(exportCmdJs.includes(field), `export-commands.js 应转发 ${field}`);
    assert.ok(exportJs.includes(field), `markdown-export.js 应处理 ${field}`);
  }
  for (const key of [
    'menuGroup.elementStyles',
    'settings.headingStyle',
    'settings.headingStyle.editorial',
    'settings.tableStyle.academic',
    'settings.hrStyle.dots',
    'settings.pageCard',
    'settings.codeMacDots',
    'settings.codeLigatures',
    'settings.imageCaptions',
    'palette.pageCard',
    'palette.codeMacDots',
  ]) {
    const count = i18nJs.split(`"${key}"`).length - 1;
    assert.equal(count, 2, `i18n.js 应同时在中英文里定义 ${key}（当前出现 ${count} 次）`);
  }
});
test('版心宽度改用相对百分比（%），并平滑迁移旧版 contentPx 偏好', () => {
  assert.equal(clampContentPct(72), 72);
  assert.equal(clampContentPct(20), 40);
  assert.equal(clampContentPct(140), 100);
  assert.equal(clampContentPct('bad', 72), 72);

  assert.equal(legacyContentPxToPct(640), 56);
  assert.equal(legacyContentPxToPct(1200), 96);
  assert.ok(legacyContentPxToPct(680) < legacyContentPxToPct(880));

  const chromeCss = fs.readFileSync(path.join(ROOT, 'src/editor/styles/chrome.css'), 'utf8');
  const statusCss = fs.readFileSync(path.join(ROOT, 'src/editor/styles/statusbar.css'), 'utf8');
  const themeJs = fs.readFileSync(path.join(ROOT, 'src/editor/theme.js'), 'utf8');
  const menuJs = fs.readFileSync(path.join(ROOT, 'src/editor/menu-config.js'), 'utf8');

  assert.ok(chromeCss.includes('--content-width: 72%'), '默认版心宽度应为相对百分比而非 px');
  assert.ok(statusCss.includes('max-width: min(max(var(--content-width), min(100%, 24em)), var(--measure-max, 74em))'));
  assert.ok(themeJs.includes("root.style.setProperty('--content-width', `${widthPct}%`)"));
  assert.ok(menuJs.includes("suffix: '%'"), '主题菜单版心滑块单位应为 %');
  assert.equal(menuJs.includes("suffix: 'px',\n"), false);
});

test('主题下拉框与在线主题库悬浮预览闭环契约', async () => {
  const { setThemePreview, getThemePreview, applyTheme, resetAppearance } = await import('../src/editor/theme.js');

  const events = [];
  const prevDocument = globalThis.document;
  const prevWindow = globalThis.window;
  const styleMap = new Map();
  globalThis.window = {};
  globalThis.document = {
    documentElement: {
      dataset: {},
      style: { colorScheme: '', setProperty() {}, removeProperty() {} },
    },
    body: { dataset: {} },
    head: { appendChild() {} },
    getElementById(id) {
      if (!styleMap.has(id)) {
        styleMap.set(id, { id, textContent: '', parentNode: null, disabled: false, removeAttribute() {} });
      }
      return styleMap.get(id);
    },
    createElement() {
      return { id: '', textContent: '', parentNode: null, disabled: false, removeAttribute() {} };
    },
    dispatchEvent(evt) {
      events.push({ type: evt.type, detail: evt.detail });
    },
  };
  try {
    setThemePreview({ id: 'online-demo', base: 'white', dark: false, css: ':root { --bg: #fafafa; }', source: 'gallery' });
    assert.deepEqual(getThemePreview(), { id: 'online-demo', dark: false, source: 'gallery' });
    assert.equal(events.at(-1)?.type, 'theme-preview-change');
    assert.equal(events.at(-1)?.detail?.preview?.source, 'gallery');

    await applyTheme('drake');
    assert.equal(getThemePreview(), null, '手动应用真实主题时应自动清除预览态');
    assert.equal(
      events.some((e) => e.type === 'theme-preview-change' && e.detail?.preview === null),
      true,
    );

    setThemePreview({ id: 'online-demo-2', base: 'night', dark: true, css: ':root { --bg: #111; }', source: 'gallery' });
    assert.equal(getThemePreview()?.id, 'online-demo-2');
    resetAppearance();
    assert.equal(getThemePreview(), null, '重置外观时应自动清除预览态');
  } finally {
    setThemePreview(null);
    if (prevDocument === undefined) delete globalThis.document;
    else globalThis.document = prevDocument;
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  }

  const menuJs = fs.readFileSync(path.join(ROOT, 'src/editor/menu-config.js'), 'utf8');
  const menubarJs = fs.readFileSync(path.join(ROOT, 'src/editor/menubar.js'), 'utf8');
  const modalJs = fs.readFileSync(path.join(ROOT, 'src/editor/settings-modal.js'), 'utf8');
  const galleryJs = fs.readFileSync(path.join(ROOT, 'src/editor/theme-gallery.js'), 'utf8');
  const chromeCss = fs.readFileSync(path.join(ROOT, 'src/editor/styles/chrome.css'), 'utf8');
  const overlaysCss = fs.readFileSync(path.join(ROOT, 'src/editor/styles/overlays.css'), 'utf8');
  const i18nJs = fs.readFileSync(path.join(ROOT, 'src/i18n.js'), 'utf8');

  assert.ok(menuJs.includes('menu-theme-dropdown'), '主题菜单应使用统一分组下拉框');
  assert.ok(menuJs.includes('menu-theme-popover'), '主题下拉框应包含浮层选项列表');
  assert.equal(menuJs.includes('menu-theme-grid'), false, '主题菜单不应再平铺主题网格');
  assert.ok(menubarJs.includes('.menu-theme-dropdown.is-open'), 'menubar Esc 与方向键应保护打开中的主题下拉框');
  assert.ok(chromeCss.includes('.menu-theme-trigger') && chromeCss.includes('.menu-theme-popover'));

  assert.equal(modalJs.includes('setThemePreview(null)'), false, '关闭主题商店弹窗不应误清在线预览');
  assert.ok(modalJs.includes('onMinimizeForPreview: () => closeSettings()'));
  assert.ok(modalJs.includes('showGalleryPreviewDock('));
  assert.ok(galleryJs.includes("source: 'gallery'"));
  assert.ok(galleryJs.includes('theme-preview-dock'));
  assert.equal(galleryJs.includes('tg-tag-bar'), false, '在线主题库不应渲染标签筛选栏');
  assert.ok(overlaysCss.includes('.tg-preview-banner[hidden]'), '未预览时预览横幅必须受 [hidden] 隐藏');
  assert.ok(overlaysCss.includes('.tg-preview-dock'));

  for (const key of [
    'themeMenu.builtinGroup',
    'themeMenu.customGroup',
    'themeMenu.selectAria',
    'themeGallery.previewing',
    'themeGallery.viewDoc',
    'themeGallery.backToStore',
  ]) {
    const count = i18nJs.split(`"${key}"`).length - 1;
    assert.equal(count, 2, `i18n.js 应同时在中英文里定义 ${key}（当前出现 ${count} 次）`);
  }
});
test('自定义主题上传 GitHub：规范 CSS 组装、CI 校验、URL 长度保护与入口接线', async () => {
  const {
    THEME_PR_NEW_FILE_URL,
    THEME_ISSUES_NEW_URL,
    REQUIRED_SUBMISSION_CSS_VARS,
    buildSubmissionCss,
    validateThemeSubmission,
    buildGitHubNewThemeUrl,
    buildGitHubThemeIssueUrl,
  } = await import('../src/editor/theme-submit.js');

  const rawBody = [
    '/* @plume-theme',
    ' * name: 旧名字',
    ' */',
    ':root[data-theme="old-id"] {',
    ...REQUIRED_SUBMISSION_CSS_VARS.map((v) => `  ${v}: #123456;`),
    '}',
    '/* @plume-custom-css */',
    ':root[data-theme="old-id"] .cm-heading-1 { letter-spacing: 0.02em; }',
  ].join('\n');

  const css = buildSubmissionCss({
    id: 'mint-dawn',
    name: '薄荷晨光',
    nameEn: 'Mint Dawn',
    author: 'Tester',
    version: '1.2.0',
    base: 'white',
    dark: false,
    tags: ['Light', 'Fresh', 'fresh'],
    description: '清爽低饱和浅色薄荷主题',
    license: 'MIT',
    rawCss: rawBody,
  });

  assert.ok(css.includes('* name: 薄荷晨光'));
  assert.ok(css.includes('* name-en: Mint Dawn'));
  assert.ok(css.includes('* author: Tester'));
  assert.ok(css.includes('* version: 1.2.0'));
  assert.ok(css.includes('* tags: light, fresh'));
  assert.ok(css.includes(':root[data-theme="mint-dawn"]'));
  assert.equal(css.includes('old-id'), false, '重写 ID 后不应残留旧选择器');
  assert.ok(css.includes('/* @plume-custom-css */'));

  const okRes = validateThemeSubmission({
    id: 'mint-dawn',
    name: '薄荷晨光',
    author: 'Tester',
    version: '1.2.0',
    base: 'white',
    dark: false,
    description: '清爽低饱和浅色薄荷主题',
    css,
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.errors.length, 0);

  const badRes = validateThemeSubmission({
    id: 'white',
    name: '',
    author: '',
    version: 'v1',
    base: 'base',
    dark: false,
    description: '',
    css: ':root[data-theme="other"] { --bg: #fff; }',
  });
  assert.equal(badRes.ok, false);
  const codes = new Set(badRes.errors.map((e) => e.code));
  for (const code of ['id', 'name', 'author', 'version', 'base', 'description', 'selector', 'vars']) {
    assert.ok(codes.has(code), `应检出错误码 ${code}`);
  }

  const shortPr = buildGitHubNewThemeUrl({
    id: 'mint-dawn',
    name: '薄荷晨光',
    author: 'Tester',
    version: '1.2.0',
    css,
  });
  assert.ok(shortPr.url.startsWith(THEME_PR_NEW_FILE_URL));
  assert.equal(shortPr.valueIncluded, true);
  assert.equal(shortPr.filename, 'themes/mint-dawn.css');
  assert.ok(shortPr.url.includes('filename=themes%2Fmint-dawn.css'));

  const longCss = css + '\n' + '/* pad */'.repeat(1200);
  const longPr = buildGitHubNewThemeUrl({
    id: 'mint-dawn',
    name: '薄荷晨光',
    author: 'Tester',
    version: '1.2.0',
    css: longCss,
  });
  assert.equal(longPr.valueIncluded, false, '超长 CSS 应省略 value 参数以避免 URL 截断');
  assert.equal(longPr.url.includes('value='), false);

  const shortIssue = buildGitHubThemeIssueUrl({
    id: 'mint-dawn',
    name: '薄荷晨光',
    author: 'Tester',
    version: '1.2.0',
    dark: false,
    description: '清爽低饱和浅色薄荷主题',
    license: 'MIT',
    css,
  });
  assert.ok(shortIssue.url.startsWith(THEME_ISSUES_NEW_URL));
  assert.equal(shortIssue.cssIncluded, true);

  const longIssue = buildGitHubThemeIssueUrl({
    id: 'mint-dawn',
    name: '薄荷晨光',
    author: 'Tester',
    version: '1.2.0',
    dark: false,
    description: '清爽低饱和浅色薄荷主题',
    license: 'MIT',
    css: longCss,
  });
  assert.equal(longIssue.cssIncluded, false);

  const menuJs = fs.readFileSync(path.join(ROOT, 'src/editor/menu-config.js'), 'utf8');
  const modalJs = fs.readFileSync(path.join(ROOT, 'src/editor/settings-modal.js'), 'utf8');
  const customizerJs = fs.readFileSync(path.join(ROOT, 'src/editor/theme-customizer.js'), 'utf8');
  const cmdJs = fs.readFileSync(path.join(ROOT, 'src/editor/command-runner.js'), 'utf8');
  const runtimeJs = fs.readFileSync(path.join(ROOT, 'src/editor/runtime.js'), 'utf8');
  const i18nJs = fs.readFileSync(path.join(ROOT, 'src/i18n.js'), 'utf8');

  assert.ok(menuJs.includes("cmd: 'theme-upload'"));
  assert.ok(menuJs.includes('theme-upload:${selectedThemeId}'));
  assert.ok(menuJs.includes('theme-upload:${th.id}'));
  assert.ok(modalJs.includes('theme-card-ops') && modalJs.includes('onUploadTheme'));
  assert.ok(customizerJs.includes('customTheme.uploadGithub') && customizerJs.includes('onUploadTheme'));
  assert.ok(cmdJs.includes('"theme-upload":') && cmdJs.includes('cmd.startsWith("theme-upload:")'));
  assert.ok(runtimeJs.includes('openThemeSubmitModal') && runtimeJs.includes('openSubmitThemeModal'));

  for (const key of [
    'palette.themeUpload',
    'themeMenu.upload',
    'customTheme.uploadGithub',
    'themeSubmit.title',
    'themeSubmit.customOnly',
    'themeSubmit.submitPr',
    'themeSubmit.submitIssue',
    'themeSubmit.checkPass',
    'themeSubmit.checkFail',
    'themeSubmit.notePrefill',
    'themeSubmit.noteClipboard',
  ]) {
    const count = i18nJs.split(`"${key}"`).length - 1;
    assert.equal(count, 2, `i18n.js 应同时在中英文里定义 ${key}（当前出现 ${count} 次）`);
  }
});

test('Pandoc 反向导入路径识别与命令行参数拆分', () => {
  for (const okPath of [
    'C:\\docs\\a.docx',
    '/tmp/book.EPUB',
    'paper.tex',
    'paper.latex',
    'README.rst',
    'note.odt',
    'old.rtf',
    'page.html',
    'page.htm',
    'todo.org',
    'doc.textile',
  ]) {
    assert.equal(isPandocImportablePath(okPath), true, `应支持导入 ${okPath}`);
  }
  for (const badPath of ['a.md', 'b.txt', 'c.exe', 'd.png', 'noext']) {
    assert.equal(isPandocImportablePath(badPath), false, `不应识别为 Pandoc 导入 ${badPath}`);
  }
  // 拖放自动导入避开 .html，保留 .docx / .epub / .tex / .rst 等文档格式
  assert.equal(isPandocDropImportablePath('a.docx'), true);
  assert.equal(isPandocDropImportablePath('a.epub'), true);
  assert.equal(isPandocDropImportablePath('a.rst'), true);
  assert.equal(isPandocDropImportablePath('a.html'), false);

  assert.deepEqual(splitCliArgs(''), []);
  assert.deepEqual(
    splitCliArgs('--toc --number-sections --reference-doc="C:\\My Docs\\ref.docx"'),
    ['--toc', '--number-sections', '--reference-doc=C:\\My Docs\\ref.docx'],
  );
  assert.deepEqual(
    splitCliArgs(`-V title='Hello World' --metadata "author=A \\"B\\""`),
    ['-V', 'title=Hello World', '--metadata', 'author=A "B"'],
  );
});

test('自定义导出预设 CRUD、占位符插值、输出路径解析与安全清洗', () => {
  // 安全红线：全局钩子开关绝不纳入 SETTINGS_KEYS
  assert.equal(SETTINGS_KEYS.includes(EXPORT_HOOKS_ENABLED_KEY), false);
  assert.equal(SETTINGS_KEYS.includes(PANDOC_PATH_KEY), true);
  assert.equal(SETTINGS_KEYS.includes(EXPORT_PRESETS_KEY), true);

  const mem = new Map();
  const storage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
  };

  const added = upsertExportPreset(
    {
      name: 'Pandoc Word',
      engine: 'pandoc',
      format: 'docx',
      extraArgs: '--toc',
      outputPattern: '${dir}\\dist\\${name}-${date}.${ext}',
      beforeHook: 'echo pre',
      afterHook: '',
      hookTimeoutSec: 999,
    },
    storage,
  );
  assert.equal(added.hookTimeoutSec, 120, '超时应被钳制在 5..120');
  assert.equal(added.ext, 'docx');
  assert.equal(loadExportPresets(storage).length, 1);

  const vars = buildExportVars({
    input: 'C:\\docs\\report.md',
    dir: 'C:\\docs',
    name: 'report',
    ext: 'docx',
    now: new Date(2026, 3, 5, 9, 7),
  });
  assert.equal(vars.date, '2026-04-05');
  assert.equal(vars.datetime, '20260405-0907');
  assert.equal(
    interpolateTemplate('--metadata date=${date} --keep=${unknown}', vars),
    '--metadata date=2026-04-05 --keep=${unknown}',
  );
  assert.equal(
    resolvePresetOutputPath(added, vars),
    'C:\\docs\\dist\\report-2026-04-05.docx',
  );
  assert.equal(
    resolvePresetOutputPath(added, { ...vars, dir: '' }),
    null,
    '未保存文档缺少 dir 时应回退到保存对话框',
  );

  // 导入清洗：带钩子的预设即使源 JSON 写 hooksTrusted: true，也必须强制降为 false
  const importedJson = JSON.stringify([
    { name: 'Has Hook', engine: 'pandoc', format: 'docx', afterHook: 'calc.exe', hooksTrusted: true },
    { name: 'No Hook', engine: 'builtin', format: 'pdf', hooksTrusted: true },
  ]);
  const sanitized = JSON.parse(sanitizeImportedPresetsJson(importedJson));
  assert.equal(sanitized.length, 2);
  assert.equal(sanitized[0].hooksTrusted, false, '含钩子的导入预设必须强制未信任');
  assert.equal(sanitized[1].hooksTrusted, true, '无钩子预设保留正常状态');
  assert.equal(sanitizeImportedPresetsJson('{bad json'), '[]');

  storage.setItem(EXPORT_PRESETS_KEY, JSON.stringify(sanitized));
  assert.equal(loadExportPresets(storage)[0].hooksTrusted, false);
  markPresetHooksTrusted(sanitized[0].id, storage);
  assert.equal(loadExportPresets(storage)[0].hooksTrusted, true);

  assert.equal(deleteExportPreset(sanitized[1].id, storage), true);
  assert.equal(deleteExportPreset('missing-id', storage), false);
  assert.equal(loadExportPresets(storage).length, 1);

  const normalized = normalizeExportPreset({ engine: 'invalid', format: 'nope', ext: '.PDF' });
  assert.equal(normalized.engine, 'pandoc');
  assert.equal(normalized.ext, 'pdf');
});

test('菜单、命令面板动态暴露 Pandoc 导入与自定义导出预设，且 i18n 双语成对', () => {
  const prevLS = globalThis.localStorage;
  const mem = new Map();
  globalThis.localStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
  };
  try {
    const preset = upsertExportPreset({
      name: '学术论文 PDF',
      engine: 'builtin',
      format: 'pdf',
      builtinTemplate: 'paper',
      pdfPageNumbers: true,
    });

    const palette = buildPaletteCommands();
    assert.ok(palette.some((c) => c.cmd === 'import-pandoc'));
    assert.ok(palette.some((c) => c.cmd === 'export-presets'));
    assert.ok(palette.some((c) => c.cmd === `export-preset:${preset.id}`));

    const menus = createMenus({
      readRecent: () => [],
      sidebarVisible: () => true,
      sideView: () => 'files',
      shell: { tabsVisible: true, readMode: false },
      isSourceMode: () => false,
      state: { typewriter: false },
      getImageOps: () => null,
      flash: () => {},
    });
    const fileItems = menus.find((m) => m.id === 'file').items();
    assert.ok(fileItems.some((it) => it.cmd === 'import-pandoc'));
    const exportSub = fileItems.find((it) => it.submenu)?.submenu() || [];
    assert.ok(exportSub.some((it) => it.cmd === `export-preset:${preset.id}`));
    assert.ok(exportSub.some((it) => it.cmd === 'export-presets'));
  } finally {
    globalThis.localStorage = prevLS;
  }

  const i18nJs = fs.readFileSync(path.join(ROOT, 'src/i18n.js'), 'utf8');
  for (const key of [
    'common.cancel',
    'menu.importPandoc',
    'menu.manageExportPresets',
    'menuGroup.customExportPresets',
    'palette.importPandoc',
    'palette.manageExportPresets',
    'palette.runExportPreset',
    'pandoc.missingTitle',
    'exportPresets.title',
    'exportPresets.allowHooks',
    'exportPresets.hookTrustTitle',
    'exportPresets.hooksDisabledTitle',
  ]) {
    const count = i18nJs.split(`"${key}"`).length - 1;
    assert.equal(count, 2, `i18n.js 应同时在中英文里定义 ${key}（当前出现 ${count} 次）`);
  }
});

test('有序列表实时预览：缩进续行、宽松空行、嵌套子列表、无序打断与引用内续行编号准确', () => {
  const collectOrdered = (doc) => {
    const st = EditorState.create({
      doc,
      selection: { anchor: 0 },
      extensions: [markdown({ base: markdownLanguage })],
    });
    const r = buildInline({ state: st, visibleRanges: [{ from: 0, to: doc.length }] });
    const nums = [];
    const lineStyles = new Map();
    const hides = [];
    const it = r.deco.iter();
    while (it.value) {
      const spec = it.value.spec;
      const ln = st.doc.lineAt(it.from).number;
      if (spec.widget && spec.widget.cls === 'cm-ordered-num') {
        nums.push({ line: ln, text: spec.widget.text });
      }
      if (spec.attributes && spec.attributes.style) {
        lineStyles.set(ln, (lineStyles.get(ln) || '') + spec.attributes.style);
      }
      if (!spec.widget && !spec.class && !spec.attributes && it.to > it.from) {
        hides.push({ line: ln, text: st.doc.sliceString(it.from, it.to) });
      }
      it.next();
    }
    return { nums, lineStyles, hides };
  };

  // 1. 带缩进续行的有序列表（复现截图样例）
  const wrapped = [
    '1. **异步解耦**',
    '   用户下单后，订单服务只需向 RabbitMQ 发送一条 `order.created` 消息即可立即返回响应。',
    '2. **削峰填谷**',
    '   秒杀、抢购、大促等突发流量涌入时，先将请求快速写入队列缓冲。',
    '3. **系统间事件广播与最终一致性**',
    '   借助 Fanout / Topic 交换机将领域事件一次发布、多方订阅。',
  ].join('\n');
  const r1 = collectOrdered(wrapped);
  assert.deepEqual(
    r1.nums.map((x) => x.text),
    ['1.', '2.', '3.'],
    '带缩进续行的有序列表必须连续编号为 1. / 2. / 3.',
  );
  for (const contLn of [2, 4, 6]) {
    assert.ok(
      (r1.lineStyles.get(contLn) || '').includes('--list-indent:1.50em'),
      `第 ${contLn} 行续行必须与列表正文左缘对齐`,
    );
    assert.ok(
      r1.hides.some((h) => h.line === contLn && /^[ \t]+$/.test(h.text)),
      `第 ${contLn} 行续行应隐藏前导缩进空白`,
    );
  }

  // 2. 宽松有序列表（项间有空行）
  const loose = '1. 第一项\n\n2. 第二项\n\n3. 第三项';
  const r2 = collectOrdered(loose);
  assert.deepEqual(r2.nums.map((x) => x.text), ['1.', '2.', '3.']);

  // 3. 嵌套子列表（外层有序 + 内层有序且源码首项写 4.）
  const nested = '1. 外层一\n   4. 内层一\n   9. 内层二\n   - 无序子项\n2. 外层二';
  const r3 = collectOrdered(nested);
  assert.deepEqual(r3.nums.map((x) => x.text), ['1.', '1.', '2.', '2.']);

  // 4. 同级无序列表打断有序列表
  const broken = '1. A\n- B\n1. C';
  const r4 = collectOrdered(broken);
  assert.deepEqual(r4.nums.map((x) => x.text), ['1.', '1.']);

  // 5. 引用块内带续行的有序列表
  const quoted = '> 1. A\n>    续行\n> 2. B';
  const r5 = collectOrdered(quoted);
  assert.deepEqual(r5.nums.map((x) => x.text), ['1.', '2.']);
});

test('Windows NSIS 安装程序与卸载程序图标已配置且文件存在', () => {
  const confPath = path.join(ROOT, 'src-tauri/tauri.conf.json');
  const conf = JSON.parse(fs.readFileSync(confPath, 'utf8'));
  const nsis = conf?.bundle?.windows?.nsis;
  assert.ok(nsis?.installerIcon, 'bundle.windows.nsis.installerIcon 必须显式配置');
  assert.ok(nsis?.uninstallerIcon, 'bundle.windows.nsis.uninstallerIcon 必须显式配置');
  assert.ok(
    fs.existsSync(path.join(ROOT, 'src-tauri', nsis.installerIcon)),
    `installerIcon 文件不存在: ${nsis.installerIcon}`,
  );
  assert.ok(
    fs.existsSync(path.join(ROOT, 'src-tauri', nsis.uninstallerIcon)),
    `uninstallerIcon 文件不存在: ${nsis.uninstallerIcon}`,
  );
});

test('task-model：解析标题分组、父子缩进、缩进备注、标签与跳过代码块/FrontMatter', () => {
  const md = [
    '---',
    'title: 待完成',
    'tags: [work]',
    '---',
    '',
    '- [ ] 未分组任务 #杂项',
    '',
    '## 无任务纯正文章节',
    '这里全是正文，不应出现在聚焦分组里。',
    '',
    '```markdown',
    '- [ ] 代码块里的假任务',
    '```',
    '',
    '## 天津海联 11-19',
    '- [x] 倒车明细',
    '- [X] 出入库单据调整',
    '',
    '## **优冠 11-25**',
    '- [ ] 定制化需求调研 #需求 #2563eb',
    '  - [x] 调研访谈',
    '  - [ ] 输出方案文档 #文档',
    '    补充备注：需与客户确认字段口径',
    '- [x] 已完父任务',
    '  - [ ] 父已完但子未勾（独立勾选态）',
  ].join('\n');

  const model = parseDocumentTasks(md);
  assert.equal(model.stats.total, 8);
  assert.equal(model.stats.done, 4);
  assert.equal(model.stats.open, 4);
  assert.equal(model.preferredHeadingLevel, 2);
  assert.deepEqual(
    model.groups.map((g) => g.title),
    ['', '天津海联 11-19', '优冠 11-25'],
  );

  const youguan = model.groups[2];
  assert.deepEqual(youguan.stats, { total: 5, done: 2, open: 3 });
  const parentOpen = youguan.items[0];
  assert.equal(parentOpen.depth, 0);
  assert.deepEqual(parentOpen.childStats, { total: 2, done: 1, open: 1 });
  assert.deepEqual(parentOpen.tags, ['需求'], '应排除 #2563eb 十六进制色值');

  const childOpen = youguan.items[2];
  assert.equal(childOpen.parentLine, parentOpen.line);
  assert.equal(childOpen.depth, 1);
  assert.equal(childOpen.notes.length, 1);
  assert.equal(childOpen.notes[0].text, '补充备注：需与客户确认字段口径');
  assert.equal(youguan.items[3].childStats.total, 1);
  assert.equal(youguan.items[4].parentLine, youguan.items[3].line);

  // 隐藏已完成规则：
  // 1) 天津海联全部完成 → allDoneHidden = true 且 visibleItems 为空
  // 2) 优冠里「已完父任务」整组隐藏（含其未勾子项）；「定制化需求调研」未完，仅隐藏其已完子项「调研访谈」
  const hidden = filterTaskGroups(model.groups, { hideDone: true });
  assert.equal(hidden.length, 3);
  assert.equal(hidden[1].title, '天津海联 11-19');
  assert.equal(hidden[1].allDoneHidden, true);
  assert.equal(hidden[1].visibleItems.length, 0);
  assert.equal(hidden[1].hiddenDoneCount, 2);
  assert.deepEqual(
    hidden[2].visibleItems.map((it) => it.text),
    ['定制化需求调研 #需求 #2563eb', '输出方案文档 #文档'],
  );

  // 标签筛选命中子任务时，自动保留未完成的祖先上下文并标记 isContext
  const byTag = filterTaskGroups(model.groups, { hideDone: true, tag: '#文档' });
  assert.equal(byTag.length, 1);
  assert.deepEqual(
    byTag[0].visibleItems.map((it) => ({ text: it.text, isContext: it.isContext })),
    [
      { text: '定制化需求调研 #需求 #2563eb', isContext: true },
      { text: '输出方案文档 #文档', isContext: false },
    ],
  );

  // 未完成视图刚勾选时通过 keepLines 临时保留在列表内淡出（不立即消失）
  const keptFade = filterTaskGroups(model.groups, {
    status: 'open',
    keepLines: new Set([model.groups[1].items[0].line]),
  });
  assert.equal(keptFade[1].title, '天津海联 11-19');
  assert.equal(keptFade[1].allDoneHidden, false);
  assert.deepEqual(keptFade[1].visibleItems.map((it) => it.text), ['倒车明细']);

  assert.deepEqual(extractTaskLineTags('核对 `foo #bar` 与 #正式标签'), ['正式标签']);
  assert.equal(parseTaskLine('- [ ]')?.checked, false);
  assert.equal(parseTaskLine('- [X]')?.checked, true);
});

test('task-model：精准写回变更（勾选、改文案、分组新增、新建分组）与 XSS 过滤', () => {
  const doc0 = '## 今日\r\n- [ ] 任务一\r\n  备注一\r\n- [x] 任务二';
  const apply = (src, ch) => src.slice(0, ch.from) + ch.insert + src.slice(ch.to);

  // 勾选切换保留 CRLF 与备注
  const toggleCh = buildToggleTaskChange(doc0, 2, true);
  assert.ok(toggleCh);
  const doc1 = apply(doc0, toggleCh);
  assert.equal(doc1, '## 今日\r\n- [x] 任务一\r\n  备注一\r\n- [x] 任务二');

  // 编辑文本保留前缀与勾选状态
  const editCh = buildEditTaskTextChange(doc1, 2, '任务一（已更新）\n防换行');
  const doc2 = apply(doc1, editCh);
  assert.equal(doc2, '## 今日\r\n- [x] 任务一（已更新） 防换行\r\n  备注一\r\n- [x] 任务二');

  // 删除任务：中间行连带清理其缩进备注且保留 CRLF；末行吃掉前导换行；单行清空
  const delMid = buildDeleteTaskChange(doc2, 2);
  assert.ok(delMid);
  const docAfterMid = apply(doc2, delMid);
  assert.equal(docAfterMid, '## 今日\r\n- [x] 任务二');

  const delTail = buildDeleteTaskChange(docAfterMid, 2);
  assert.ok(delTail);
  assert.equal(apply(docAfterMid, delTail), '## 今日');

  const delOnly = buildDeleteTaskChange('- [ ] 唯一任务', 1);
  assert.equal(apply('- [ ] 唯一任务', delOnly), '');
  assert.equal(buildDeleteTaskChange('## 纯标题', 1), null);

  // 分组末尾新增任务（CM6 EditorState 实测）
  const st = EditorState.create({ doc: '## 优冠\n- [ ] 第一项\n  缩进说明' });
  const parsed = parseDocumentTasks(st.doc);
  const addTaskCh = buildAddTaskChange(st.doc, parsed.groups[0], '第二项');
  const st2 = st.update({ changes: addTaskCh }).state;
  assert.equal(st2.doc.toString(), '## 优冠\n- [ ] 第一项\n  缩进说明\n- [ ] 第二项');

  // 文末新建分组
  const addGroupCh = buildAddGroupChange(st2.doc, '明心接口 11-26', 2);
  const st3 = st2.update({ changes: addGroupCh }).state;
  assert.equal(st3.doc.toString(), '## 优冠\n- [ ] 第一项\n  缩进说明\n- [ ] 第二项\n\n## 明心接口 11-26');
  assert.equal(addGroupCh.headingLine, 6);

  // XSS 与行内渲染安全
  const safeHtml = formatTaskInlineHtml('**加粗** `code` [恶意](javascript:alert(1)) <img onerror=1> #需求');
  assert.ok(safeHtml.includes('<strong>加粗</strong>'));
  assert.ok(safeHtml.includes('<code>code</code>'));
  assert.ok(!safeHtml.includes('javascript:'));
  assert.ok(!safeHtml.includes('<img'));
  assert.ok(safeHtml.includes('class="tf-tag-chip"'));
});

test('任务列表双形态接线契约：菜单/命令面板/侧栏/状态栏/App/Rust 与双语 i18n 完整成对', () => {
  const menuJs = fs.readFileSync(path.join(ROOT, 'src/editor/menu-config.js'), 'utf8');
  const cmdJs = fs.readFileSync(path.join(ROOT, 'src/editor/command-runner.js'), 'utf8');
  const appVue = fs.readFileSync(path.join(ROOT, 'src/App.vue'), 'utf8');
  const sidebarVue = fs.readFileSync(path.join(ROOT, 'src/components/Sidebar.vue'), 'utf8');
  const statusVue = fs.readFileSync(path.join(ROOT, 'src/components/StatusBar.vue'), 'utf8');
  const libRs = fs.readFileSync(path.join(ROOT, 'src-tauri/src/lib.rs'), 'utf8');
  const i18nJs = fs.readFileSync(path.join(ROOT, 'src/i18n.js'), 'utf8');

  assert.ok(menuJs.includes("cmd: 'view-tasks'") && menuJs.includes("cmd: 'task-focus-mode'"));
  assert.ok(cmdJs.includes('"view-tasks":') && cmdJs.includes('"task-focus-mode":'));
  assert.ok(appVue.includes('v-show="!shell.taskFocusMode" id="editor-host"'), '主编辑器应使用 v-show 保活以保留撤销栈');
  assert.ok(appVue.includes('<TaskFocusView v-if="shell.taskFocusMode" />'));
  assert.ok(sidebarVue.includes('data-view="tasks"') && sidebarVue.includes('<TaskPanel'));
  assert.ok(statusVue.includes('id="st-task"') && statusVue.includes('id="st-task-progress"'));
  assert.ok(libRs.includes('fs_tasks_index') && libRs.includes('fs_toggle_task'));

  // Ctrl+F 捕获阶段全局拦截：彻底屏蔽 WebView2 原生白色查找框，统一路由至 Plume 自研搜索面板
  const runtimeJs = fs.readFileSync(path.join(ROOT, 'src/editor/runtime.js'), 'utf8');
  const searchPanelJs = fs.readFileSync(path.join(ROOT, 'src/editor/search-panel.js'), 'utf8');
  assert.ok(
    runtimeJs.includes('key === "f"') && runtimeJs.includes('},\n  true,') || runtimeJs.includes('},\r\n  true,'),
    'runtime.js 应在捕获阶段全局拦截 Ctrl+F 阻止 WebView2 原生查找框',
  );
  assert.ok(
    cmdJs.includes('openFindPanel(activeView())') && !cmdJs.includes('openSearchPanel(av);\r\n      av.focus()') && !cmdJs.includes('openSearchPanel(av);\n      av.focus()'),
    'command-runner find 应使用 openFindPanel 且不抢回正文焦点',
  );
  assert.ok(
    searchPanelJs.includes("e.key.toLowerCase() === 'f'"),
    'search-panel 内部应拦截重复 Ctrl+F 防止漏给浏览器原生查找框',
  );

  for (const key of [
    'side.tasks',
    'menu.viewTasks',
    'palette.viewTasks',
    'menu.taskFocusMode',
    'palette.taskFocusMode',
    'status.taskFocusMode',
    'status.taskFocusPill',
    'status.taskProgressTitle',
    'tasks.scopeDoc',
    'tasks.scopeWorkspace',
    'tasks.hideDone',
    'tasks.progressCount',
    'tasks.newTask',
    'tasks.newGroupOption',
    'tasks.addGroup',
    'tasks.allCompleted',
    'tasks.emptySearch',
    'tasks.clearFilters',
    'tasks.noDoneYet',
    'tasks.editTask',
    'tasks.copyTask',
    'tasks.copied',
    'tasks.deleteTask',
    'tasks.deleted',
    'tasks.backToEditor',
    'tasks.allDoneCollapsed',
    'tasks.focusOn',
    'tasks.focusOff',
  ]) {
    const count = i18nJs.split(`"${key}"`).length - 1;
    assert.equal(count, 2, `i18n.js 应在中英文里成对定义 ${key}（当前出现 ${count} 次）`);
  }

  // 侧边栏任务面板精简：不显示全屏按钮，且每条任务单行省略显示
  const taskPanelVue = fs.readFileSync(path.join(ROOT, 'src/components/TaskPanel.vue'), 'utf8');
  const tasksCss = fs.readFileSync(path.join(ROOT, 'src/editor/styles/tasks.css'), 'utf8');
  assert.ok(!taskPanelVue.includes('Maximize2'), 'TaskPanel 不应再显示全屏按钮');
  assert.ok(!taskPanelVue.includes('toggleFocusView'), 'TaskPanel 不应保留无用的全屏切换函数');
  assert.ok(taskPanelVue.includes('<div v-if="isWorkspaceScope" class="tp-top-actions">'), '仅全工作区模式渲染右侧刷新操作区');
  const tpItemTextBlock = tasksCss.match(/^\.tp-item-text\s*\{[^}]*\}/m)?.[0] || '';
  assert.ok(tpItemTextBlock.includes('white-space: nowrap'), '.tp-item-text 应单行显示');
  assert.ok(tpItemTextBlock.includes('overflow: hidden'), '.tp-item-text 应隐藏溢出');
  assert.ok(tpItemTextBlock.includes('text-overflow: ellipsis'), '.tp-item-text 应显示省略号');
  assert.ok(!tpItemTextBlock.includes('-webkit-line-clamp'), '.tp-item-text 不应多行折行');
});

test('主界面克制降噪与设置页重构：表面分层、4级按钮、ActionMenu、渐进披露、单列行与双语 i18n', () => {
  const chromeCss = fs.readFileSync(path.join(ROOT, 'src/editor/styles/chrome.css'), 'utf8');
  const statusCss = fs.readFileSync(path.join(ROOT, 'src/editor/styles/statusbar.css'), 'utf8');
  const overlayVue = fs.readFileSync(path.join(ROOT, 'src/components/ReadingOverlay.vue'), 'utf8');
  const menuJs = fs.readFileSync(path.join(ROOT, 'src/editor/menu-config.js'), 'utf8');
  const menubarJs = fs.readFileSync(path.join(ROOT, 'src/editor/menubar.js'), 'utf8');
  const i18nJs = fs.readFileSync(path.join(ROOT, 'src/i18n.js'), 'utf8');

  // 1. 表面分层令牌与 4 级按钮体系
  for (const token of ['--menu-surface-canvas', '--menu-surface-card', '--menu-surface-control']) {
    assert.ok(chromeCss.includes(token), `chrome.css 应定义表面分层令牌 ${token}`);
  }
  assert.ok(chromeCss.includes('body[data-mode="dark"] #menu-panel'), 'chrome.css 应为深色模式定义菜单表面令牌');
  for (const cls of ['.menu-btn.is-primary', '.menu-btn.is-secondary', '.menu-btn.is-ghost', '.menu-btn.is-danger-ghost']) {
    assert.ok(chromeCss.includes(cls), `chrome.css 应包含按钮层级 ${cls}`);
  }
  const ghostRule = /\.menu-btn\.is-ghost,\s*\.menu-btn\.is-subtle\s*\{([^}]*)\}/.exec(chromeCss);
  assert.ok(ghostRule && /border-color:\s*transparent/.test(ghostRule[1]), '.is-ghost 与 .is-subtle 不应有实线边框');

  // 2. ActionMenu 声明式菜单与 menubar 键盘保护
  assert.ok(menuJs.includes('export function makeActionMenu('), 'menu-config.js 应提供声明式 makeActionMenu');
  assert.ok(menubarJs.includes('.menu-action-menu.is-open'), 'menubar.js 应在 Esc 与方向键中保护打开中的 ActionMenu');
  assert.ok(menubarJs.includes('menu-action-menu:close'), 'menubar.js 应通过事件关闭 ActionMenu');

  // 3. 渐进式披露、单列设置行与底部危险操作区隔离
  assert.ok(menuJs.includes("document.createElement('details')"), '主题页应使用原生 <details> 渐进披露高级项');
  assert.ok(menuJs.includes('menu-disclosure') && menuJs.includes('openDisclosures'), '主题页应保持折叠区刷新态');
  assert.ok(menuJs.includes('menu-setting-list') && menuJs.includes('menu-setting-row'), '设置页应使用单列设置行');
  const themePageSlice = menuJs.slice(menuJs.indexOf('export function renderThemeMenuPage'), menuJs.indexOf('export function renderImageMenuPage'));
  assert.equal(themePageSlice.includes('menu-grid-2'), false, 'renderThemeMenuPage 不应再使用 .menu-grid-2');
  const imagePageSlice = menuJs.slice(menuJs.indexOf('export function renderImageMenuPage'), menuJs.indexOf('export function createMenus'));
  assert.ok(themePageSlice.includes('makeDangerFooter('), '主题页应隔离恢复默认到底部危险区');
  assert.ok(imagePageSlice.includes('makeDangerFooter('), '图片页应隔离清理未引用图片到底部危险区');
  assert.ok(chromeCss.includes('.menu-danger-footer'), 'chrome.css 应定义 .menu-danger-footer 样式');

  // 4. 主界面降噪：状态栏静息降权 + ReadingOverlay 打字淡出（保留精简后的核心快捷命令）
  assert.ok(statusCss.includes('#statusbar > *') && statusCss.includes('.st-save-error') && statusCss.includes('.st-read-pill'));
  assert.ok(overlayVue.includes('isTyping') && overlayVue.includes("'is-typing': isTyping"));
  assert.ok(overlayVue.includes('@mousedown.prevent'));
  for (const cmd of ['quick-open', 'save-as', 'zoom-out', 'zoom-reset', 'zoom-in', 'settings', 'check-update']) {
    assert.ok(overlayVue.includes(`runQuickCmd('${cmd}')`), `ReadingOverlay 应保留快捷命令 ${cmd}`);
  }

  // 5. 新增双语 i18n 键成对对齐
  for (const key of [
    'themeMenu.moreActions',
    'themeMenu.currentCustomGroup',
    'themeMenu.manageGroup',
    'themeMenu.advancedTitle',
    'themeMenu.advancedHint',
    'themeMenu.resetDesc',
    'themeMenu.resetBtn',
    'images.moreActions',
    'images.cleanDesc',
  ]) {
    const count = i18nJs.split(`"${key}"`).length - 1;
    assert.equal(count, 2, `i18n.js 应在中英文里成对定义 ${key}（当前出现 ${count} 次）`);
  }

  // 6. makeActionMenu 运行时动态求值、分割线清洗、危险项标记与键盘/关闭行为
  const prevDocument = globalThis.document;
  const docListeners = new Map();
  const makeEl = (tag) => {
    const classes = new Set();
    const attrs = new Map();
    const listeners = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      children: [],
      hidden: false,
      textContent: '',
      innerHTML: '',
      title: '',
      isConnected: true,
      focused: false,
      classList: {
        add: (...cs) => cs.forEach((c) => classes.add(c)),
        remove: (...cs) => cs.forEach((c) => classes.delete(c)),
        contains: (c) => classes.has(c),
        toggle: (c, force) => (force ? classes.add(c) : classes.delete(c)),
      },
      set className(v) {
        classes.clear();
        String(v || '').split(/\s+/).filter(Boolean).forEach((c) => classes.add(c));
      },
      get className() {
        return [...classes].join(' ');
      },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: (k) => attrs.get(k) ?? null,
      appendChild(child) {
        this.children.push(child);
        return child;
      },
      append(...nodes) {
        nodes.forEach((n) => this.appendChild(n));
      },
      replaceChildren(...nodes) {
        this.children = [...nodes];
      },
      contains(target) {
        if (target === this) return true;
        return this.children.some((c) => c.contains?.(target));
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      dispatch(type, evt = {}) {
        const e = { preventDefault() {}, stopPropagation() {}, ...evt };
        for (const fn of listeners.get(type) || []) fn(e);
      },
      click() {
        this.dispatch('click');
      },
      focus() {
        this.focused = true;
        globalThis.document.activeElement = this;
      },
    };
    return el;
  };
  globalThis.document = {
    activeElement: null,
    createElement: makeEl,
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    dispatchEvent(evt) {
      for (const fn of docListeners.get(evt.type) || []) fn(evt);
    },
  };
  try {
    let isCustom = false;
    const picked = [];
    const menu = makeActionMenu({
      ariaLabel: 'More actions',
      items: () => [
        { type: 'sep' },
        { type: 'group', label: 'Custom', hidden: !isCustom },
        { label: 'Delete', danger: true, hidden: !isCustom, onSelect: () => picked.push('delete') },
        { type: 'sep', hidden: !isCustom },
        { label: 'Import', onSelect: () => picked.push('import') },
        { type: 'sep' },
      ],
    });
    assert.equal(menu.trigger.getAttribute('aria-haspopup'), 'menu');
    assert.equal(menu.trigger.getAttribute('aria-expanded'), 'false');
    assert.equal(menu.popover.hidden, true);

    // 非自定义主题：首尾孤立分割线和隐藏项应被清除，仅保留 Import
    menu.trigger.click();
    assert.equal(menu.popover.hidden, false);
    assert.equal(menu.trigger.getAttribute('aria-expanded'), 'true');
    assert.equal(menu.popover.children.length, 1);
    assert.equal(menu.popover.children[0].textContent, 'Import');

    // Escape 关闭并还原焦点到触发按钮
    menu.root.dispatch('keydown', { key: 'Escape' });
    assert.equal(menu.popover.hidden, true);
    assert.equal(menu.trigger.getAttribute('aria-expanded'), 'false');
    assert.equal(globalThis.document.activeElement, menu.trigger);

    // 切换为自定义主题后再打开：动态出现分组、危险删除项与有效分割线
    isCustom = true;
    menu.open();
    const roles = menu.popover.children.map((c) => c.getAttribute('role'));
    assert.deepEqual(roles, ['presentation', 'menuitem', 'separator', 'menuitem']);
    const deleteBtn = menu.popover.children[1];
    assert.ok(deleteBtn.classList.contains('is-danger'));
    deleteBtn.click();
    assert.deepEqual(picked, ['delete']);
    assert.equal(menu.popover.hidden, true);
  } finally {
    if (prevDocument === undefined) delete globalThis.document;
    else globalThis.document = prevDocument;
  }
});

test('侧栏降噪重设计：纯净四标签顶栏、全宽上下文搜索栏与 W3C APG 菜单按钮契约', () => {
  const srcDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');
  const sidebarVue = fs.readFileSync(path.join(srcDir, 'components/Sidebar.vue'), 'utf8');
  const fileTreeVue = fs.readFileSync(path.join(srcDir, 'components/FileTree.vue'), 'utf8');
  const chromeCss = fs.readFileSync(path.join(srcDir, 'editor/styles/chrome.css'), 'utf8');
  const motionCss = fs.readFileSync(path.join(srcDir, 'editor/styles/motion.css'), 'utf8');
  const sidebarCss = fs.readFileSync(path.join(srcDir, 'editor/styles/sidebar.css'), 'utf8');
  const i18nJs = fs.readFileSync(path.join(srcDir, 'i18n.js'), 'utf8');

  // 1. 纯净四标签 .sidebar-head，移除死代码 .sb-open-folder
  const headMatch = /<div class="sidebar-head">([\s\S]*?)<\/div>\s*<div\s+v-show="shell\.side === 'files'"/.exec(sidebarVue);
  assert.ok(headMatch, 'Sidebar.vue 应包含 .sidebar-head');
  const tabMatches = headMatch[1].match(/class="sb-tab"/g) || [];
  assert.equal(tabMatches.length, 4, '.sidebar-head 应仅保留 4 个视图标签');
  assert.equal(sidebarVue.includes('id="sidebar-open-folder"'), false);
  assert.equal(chromeCss.includes('.sb-open-folder'), false);
  assert.equal(motionCss.includes('.sb-open-folder'), false);

  // 2. 全宽搜索栏不再塞入新建图标按钮，搜索选项与替换按钮采用上下文折叠披露
  assert.equal(sidebarVue.includes('id="file-new-doc"'), false);
  assert.equal(sidebarVue.includes('id="file-new-dir"'), false);
  assert.ok(sidebarVue.includes('class="file-search-area"') && sidebarVue.includes('id="file-search-input"'));
  assert.ok(sidebarVue.includes('class="file-search-clear"') && sidebarVue.includes('onSearchKeydown'));
  assert.ok(
    sidebarVue.includes('const searchControlsOpen = computed(') &&
      sidebarVue.includes('class="file-search-controls"') &&
      sidebarVue.includes("'is-open': searchControlsOpen"),
  );
  assert.ok(sidebarVue.includes('id="file-replace-toggle"') && sidebarVue.includes("t('side.replaceShort')"));
  assert.ok(motionCss.includes('.file-search-controls.is-open') && motionCss.includes('.file-search:focus-within'));

  // 3. FileTree.vue .ft-root 仅保留 + 与 ⋯ 两个 W3C APG 菜单按钮与声明式分组菜单，无遗留 <FolderOpen>
  assert.ok(fileTreeVue.includes('id="file-create-menu-btn"') && fileTreeVue.includes('id="file-more-menu-btn"'));
  assert.ok(fileTreeVue.includes('aria-haspopup="menu"') && fileTreeVue.includes('role="menu"') && fileTreeVue.includes('role="menuitem"'));
  assert.ok(fileTreeVue.includes('const menuSections = computed('));
  assert.ok(
    fileTreeVue.includes("t('tree.menuWorkspace')") &&
      fileTreeVue.includes("t('tree.menuView')") &&
      fileTreeVue.includes("t('tree.menuSort')"),
  );
  assert.ok(fileTreeVue.includes("'ArrowDown'") && fileTreeVue.includes("'ArrowUp'") && fileTreeVue.includes("'Home'") && fileTreeVue.includes("'End'") && fileTreeVue.includes("'Escape'"));
  assert.equal(fileTreeVue.includes('<FolderOpen'), false, '.ft-root 不应保留遗留 <FolderOpen> 按钮');
  assert.ok(sidebarCss.includes('.ft-menu-popover') && sidebarCss.includes('max-width: calc(var(--sidebar-width) - 16px)'));

  // 4. 中英文 i18n 成对齐全，且搜索占位词简洁不截断
  assert.ok(i18nJs.includes('"side.searchPlaceholder": "搜索文档…"'));
  assert.ok(i18nJs.includes('"side.searchPlaceholder": "Search docs…"'));
  for (const key of [
    'side.clearSearch',
    'side.replaceShort',
    'tree.createMenuTip',
    'tree.moreMenuTip',
    'tree.menuWorkspace',
    'tree.menuView',
    'tree.menuSort',
    'tree.viewCompact',
    'tree.viewCard',
    'tree.switchFolder',
  ]) {
    const count = i18nJs.split(`"${key}"`).length - 1;
    assert.equal(count, 2, `i18n.js 应在中英文里成对定义 ${key}（当前出现 ${count} 次）`);
  }
});

test('统一 Prose Typography System：相对令牌、CM6 零垂直外边距、上下文空行折叠、降噪组件与导出同源', async () => {
  const chromeCss = fs.readFileSync(path.join(ROOT, 'src/editor/styles/chrome.css'), 'utf8');
  const statusCss = fs.readFileSync(path.join(ROOT, 'src/editor/styles/statusbar.css'), 'utf8');
  const overlaysCss = fs.readFileSync(path.join(ROOT, 'src/editor/styles/overlays.css'), 'utf8');
  const mdCss = fs.readFileSync(path.join(ROOT, 'src/editor/styles/markdown.css'), 'utf8');
  const exportCss = fs.readFileSync(path.join(ROOT, 'src/editor/styles/export/base.css'), 'utf8');

  // 1. 垂直韵律 @property 与相对模数字阶令牌在 chrome.css 定义并同步到 export/base.css
  assert.ok(/@property\s+--vr\s*\{[^}]*syntax:\s*"<length>"/s.test(chromeCss));
  assert.ok(/@property\s+--block-gap\s*\{[^}]*syntax:\s*"<length>"/s.test(chromeCss));
  for (const token of ['--vr', '--measure-max', '--space-xs', '--space-sm', '--space-md', '--space-lg', '--space-blank-tight']) {
    assert.ok(chromeCss.includes(`${token}:`), `chrome.css 应定义 ${token}`);
  }
  for (const token of ['--vr', '--fs-h1', '--fs-h2', '--fs-h3', '--fs-h4', '--fs-h5', '--fs-h6', '--fs-table', '--fs-table-head', '--fs-toc', '--fs-caption', '--fs-meta']) {
    assert.ok(chromeCss.includes(`${token}:`), `chrome.css 应定义 ${token}`);
    assert.ok(exportCss.includes(`${token}:`), `export/base.css 应同步定义 ${token}`);
  }
  const gutterMatch = /--gutter-x:\s*([^;]+);/.exec(chromeCss);
  assert.ok(gutterMatch && gutterMatch[1].includes('var(--editor-font-size)') && !/\d(?:\.\d+)?em\b/.test(gutterMatch[1]), '--gutter-x 应基于 var(--editor-font-size) 而非原始 em，避免受标题字号放大偏移');
  assert.ok(/--fs-table-head:\s*0\.96em;/.test(chromeCss), 'chrome.css --fs-table-head 应为 0.96em 以避免在 table 0.92em 内二次缩小');
  assert.ok(/--fs-table-head:\s*0\.96em;/.test(exportCss), 'export/base.css --fs-table-head 应为 0.96em');

  // 2. CM6 零垂直外边距不变量：.cm-toc / .cm-table-wrap / .cm-image.is-block / .cm-page-break 垂直 margin 为 0
  for (const [label, re] of [
    ['.cm-toc', /\.cm-toc\s*\{[^}]*margin:\s*0\s+var\(--gutter-x\);/s],
    ['.cm-table-wrap', /\.cm-table-wrap\s*\{[^}]*margin:\s*0;/s],
    ['.cm-image.is-block', /\.cm-image\.is-block\s*\{[^}]*margin:\s*0\s+var\(--gutter-x\);/s],
    ['.cm-page-break', /\.cm-page-break\s*\{[^}]*margin:\s*0\s+var\(--gutter-x\);[^}]*padding:\s*var\(--space-sm\)\s+0;/s],
  ]) {
    assert.ok(re.test(mdCss), `${label} 必须保持零垂直 margin 以保护 CM6 高度测量模型`);
  }
  assert.ok(
    /\.cm-editor\s+\.cm-line\.cm-li\s*\{[^}]*padding-top:\s*var\(--space-xs\);[^}]*padding-bottom:\s*var\(--space-xs\);/s.test(mdCss),
    'markdown.css 列表项间距应使用 .cm-editor .cm-line.cm-li 选择器覆盖 .cm-line 默认 padding',
  );

  // 3. 上下文空行折叠与光标空行全行高恢复
  assert.ok(overlaysCss.includes('.cm-editor .cm-line.cm-blank:has(+ :is('));
  assert.ok(overlaysCss.includes('font-size: var(--space-blank-tight);'));
  assert.ok(
    /\.cm-editor\s+\.cm-line\.cm-caret-line\s*\{[^}]*font-size:\s*var\(--editor-font-size\);[^}]*line-height:\s*var\(--line-height\);/s.test(overlaysCss),
    '光标所在空行必须恢复正文行高',
  );

  // 4. [TOC] 降噪（无内层虚线框、相对字号）与图注相对字号
  const tocListMatch = /\.cm-toc-list\s*\{([^}]*)\}/.exec(mdCss);
  assert.ok(tocListMatch && /border:\s*none;/.test(tocListMatch[1]) && !/dashed/.test(tocListMatch[1]), '.cm-toc-list 不得保留内层虚线框');
  const tocItemMatch = /\.cm-toc-item\s*\{([^}]*)\}/.exec(mdCss);
  assert.ok(tocItemMatch && tocItemMatch[1].includes('font-size: var(--fs-toc);') && !tocItemMatch[1].includes('14px'), '.cm-toc-item 应使用 var(--fs-toc)');
  const captionMatch = /\.cm-image-title\s*\{([^}]*)\}/.exec(mdCss);
  assert.ok(captionMatch && captionMatch[1].includes('font-size: var(--fs-caption);') && !captionMatch[1].includes('12.5px'), '.cm-image-title 应使用 var(--fs-caption)');

  // 5. 编辑器与导出 CJK 微排版同源 + 深色模式光晕补偿
  for (const prop of ['line-break: strict;', 'hanging-punctuation: allow-end;', 'text-wrap: pretty;', 'text-spacing-trim: trim-start;', 'text-autospace: normal;']) {
    assert.ok(statusCss.includes(prop), `statusbar.css 应包含 ${prop}`);
    assert.ok(exportCss.includes(prop), `export/base.css 应包含 ${prop}`);
  }
  assert.ok(
    /\.cm-editor\s+\.cm-content\s*\{[^}]*text-autospace:\s*normal;/s.test(statusCss),
    'statusbar.css .cm-editor .cm-content 应启用 text-autospace: normal',
  );
  assert.ok(
    /body\.source-mode\s+\.cm-editor\s+\.cm-content\s*\{[^}]*text-autospace:\s*no-autospace;[^}]*text-spacing-trim:\s*normal;/s.test(statusCss),
    '源码模式应关闭 text-autospace 与 text-spacing-trim',
  );
  assert.ok(/\.cm-inline-code\s*\{[^}]*text-autospace:\s*no-autospace;/s.test(mdCss), '.cm-inline-code 应禁用 text-autospace');
  assert.ok(/\.cm-code-line\s*\{[^}]*text-autospace:\s*no-autospace;/s.test(mdCss), '.cm-code-line 应禁用 text-autospace');
  assert.ok(/(?:^|\n)code\s*\{[^}]*text-autospace:\s*no-autospace;/s.test(exportCss), 'export/base.css code 应禁用 text-autospace');
  assert.ok(/pre\.code\s*\{[^}]*text-autospace:\s*no-autospace;/s.test(exportCss), 'export/base.css pre.code 应禁用 text-autospace');
  assert.ok(
    /body\[data-mode="dark"\]\s+\.cm-editor\s+\.cm-content\s*\{[^}]*line-height:\s*calc\(var\(--line-height\)\s*\+\s*0\.04\);[^}]*letter-spacing:\s*0\.018em;/s.test(statusCss),
    'statusbar.css 应包含深色模式光晕补偿规则',
  );
  assert.ok(mdCss.includes('body[data-mode="dark"] .cm-inline-code'));
  assert.ok(mdCss.includes('body[data-mode="dark"] .cm-table-scroll'));

  // 6. 运行时 theme.js：根据版心档位设置 --measure-max，并用 --block-gap-scale 替代固定像素 --block-gap
  const { updateAppearance, resetAppearance } = await import('../src/editor/theme.js');
  const prevDocument = globalThis.document;
  const prevWindow = globalThis.window;
  const props = new Map();
  const removed = new Set();
  const styleMap = new Map();
  globalThis.window = {};
  globalThis.document = {
    documentElement: {
      dataset: {},
      style: {
        colorScheme: '',
        setProperty(k, v) {
          props.set(k, v);
          removed.delete(k);
        },
        removeProperty(k) {
          props.delete(k);
          removed.add(k);
        },
      },
    },
    body: { dataset: {} },
    head: { appendChild() {} },
    getElementById(id) {
      if (!styleMap.has(id)) styleMap.set(id, { id, textContent: '', parentNode: null, disabled: false, removeAttribute() {} });
      return styleMap.get(id);
    },
    createElement() {
      return { id: '', textContent: '', parentNode: null, disabled: false, removeAttribute() {} };
    },
    dispatchEvent() {},
  };
  try {
    updateAppearance({ pageWidth: 'narrow', contentPct: 56, blockPx: 18 });
    assert.equal(props.get('--measure-max'), '58em');
    assert.equal(props.get('--block-gap-scale'), '1.0000');
    assert.equal(removed.has('--block-gap'), true);

    updateAppearance({ pageWidth: 'standard', contentPct: 72, blockPx: 27 });
    assert.equal(props.get('--measure-max'), '74em');
    assert.equal(props.get('--block-gap-scale'), '1.5000');

    updateAppearance({ pageWidth: 'wide', contentPct: 84, blockPx: 10 });
    assert.equal(props.get('--measure-max'), '86em');
    assert.equal(props.get('--block-gap-scale'), (10 / 18).toFixed(4));

    updateAppearance({ pageWidth: 'full', contentPct: 100 });
    assert.equal(props.get('--measure-max'), '100%');

    resetAppearance();
  } finally {
    if (prevDocument === undefined) delete globalThis.document;
    else globalThis.document = prevDocument;
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  }
});

test('computeMeasureMax 连续单调映射，宽屏滑块无死区与断崖', () => {
  assert.equal(computeMeasureMax(40, 'custom'), '42em');
  assert.equal(computeMeasureMax(72, 'standard'), '74em');
  assert.equal(computeMeasureMax(100, 'custom'), '100%');
  assert.equal(computeMeasureMax(72, 'full'), '100%');

  for (let p = 42; p <= 98; p += 2) {
    const prev = computeMeasureMax(p - 2, 'custom');
    const curr = computeMeasureMax(p, 'custom');
    assert.ok(curr.endsWith('em'), `${p}% 应输出 em 单位，实际为 ${curr}`);
    assert.ok(
      parseFloat(curr) > parseFloat(prev),
      `${p}% (${curr}) 应严格大于 ${p - 2}% (${prev})`,
    );
  }
  assert.equal(parseFloat(computeMeasureMax(90, 'custom')) - parseFloat(computeMeasureMax(88, 'custom')), 2);
});

// ---------------- 全文扫描器特征化快照（行索引重构前后的行为契约） ----------------
import { createHash as pinCreateHash } from 'node:crypto';
import { scanFrontMatter as pinScanFrontMatter } from '../src/editor/rich-doc.js';

const PIN_MAIN = [
  '---',
  'title: Pin',
  'tags: a, b',
  '# comment: skipped',
  '---',
  '',
  '[toc]',
  '',
  '# ATX One',
  'Setext One',
  '==========',
  '',
  'Setext Two',
  '----------',
  '',
  '## C# heading ##',
  '',
  '| a | b |',
  '|---|:-:|',
  '| 1 | 2 |',
  '',
  '| x \\| y | `p|q` |',
  '| --- | ---: |',
  '| r | s |',
  '',
  '| t | u |',
  '',
  'no | outer',
  '--- | ---',
  'c | d',
  '',
  '```js',
  'const a = 1;',
  '# not a heading',
  '```',
  '',
  '~~~',
  'tilde | not | table',
  '--- | --- | ---',
  '~~~',
  '',
  '````md',
  '```py',
  'x = 1',
  '```',
  '````',
  '',
  '```',
  'orphan text',
  '',
  '```python',
  'print(1)',
  '```',
  '',
  '```mermaid',
  'graph TD; A-->B',
  '```',
  '',
  '$$E=mc^2$$',
  '',
  '$$',
  'a+b',
  '\\frac{1}{2}',
  '$$',
  '',
  '[^n1]: footnote text',
  '',
  '![alt](img.png)',
  '',
  '![w](a.png "title"){width=50% align=center}',
  '',
  '<img src="x.png" alt="h" width="300">',
  '',
  '<details>',
  '<summary>Sum</summary>',
  '',
  'Body',
  '</details>',
  '',
  '<div class="page-break"></div>',
  '<!-- pagebreak -->',
  '',
  'para',
  '---',
  '',
  '***',
  'text',
  '- - -',
  '',
  '### Deep',
  '#### Deeper',
  '##### Deepest',
  '',
  '',
  '```js',
  'const broken = 1;',
  '``',
  '```go',
  'func main() {}',
  '```',
  '',
  '# Last',
  '$$',
  'unclosed math',
].join('\n');

const PIN_CORPUS = {
  main: PIN_MAIN,
  unclosedFence: '# A\n\n```rust\nfn x() {}\n# not heading\n| a | b |\n|---|---|\n',
  unclosedMath: 'intro\n$$\nx\n\n| a | b |\n|---|---|\n| 1 | 2 |\n',
  mathAroundFence: '$$\n```\nx\n```\n$$\n\n## H\ntext\n',
  orphanClose: '```\n\n```cs\nvar x;\n```\n\n## After\nbody\n',
  frontMatterUnclosed: '---\na: 1\nb: 2\n\n# H1\n',
  frontMatterDots: '---\na: 1\n...\nSetext\n---\n',
  setextVsHr: 'para\n---\n\n---\n\n- item\n---\n\n> quote\n===\n',
  empty: '',
};

const PIN_REAL_FILE = 'C:\\Users\\15975\\Desktop\\RabbitMQ详细教程.md';
const PIN_INSERTS = ['x', '|', '`', '$', '#', '-', '\n', '~', '=', '>', ' ', ':', '\n'];

function pinRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pinLine = (line) => line && { number: line.number, from: line.from, to: line.to, text: line.text };
const pinFence = (fence) => fence && { ...fence, line: pinLine(fence.line) };
const pinBlock = (block) => ({ ...block, open: pinFence(block.open), close: pinFence(block.close) });
// KaTeX 是否就绪、DOM 主题、文档基址来自运行环境而非扫描结果，会被前面的用例改掉，不进快照。
// 单行纯文本编辑快路径复用块级 Widget 实例（CM6 的 Decoration 区间 it.from/it.to 会随 ChangeSet 实时平移，
// Widget 交互通过 posAtDOM / 行号实时解析位置），因此快照只锁定 Decoration 区间、Widget 内容与 5 套扫描器区间。
const PIN_ENV_KEYS = new Set(['texReady', 'themeConfig', 'theme', 'base', 'from', 'to', 'pos']);
const pinReplacer = (key, value) => (typeof value === 'function' || PIN_ENV_KEYS.has(key) ? undefined : value);

function pinDecos(state) {
  const out = [];
  for (const it = state.field(blockDecorations).iter(); it.value; it.next()) {
    const spec = it.value.spec;
    out.push({
      from: it.from,
      to: it.to,
      block: !!spec.block,
      side: spec.side ?? null,
      widget: spec.widget ? spec.widget.constructor.name : null,
      props: spec.widget ? JSON.parse(JSON.stringify(spec.widget, pinReplacer)) : null,
    });
  }
  return out;
}

function pinScans(state) {
  const doc = state.doc;
  const fold = [];
  for (let n = 1; n <= doc.lines; n++) {
    const r3 = computeHeadingFoldRange(doc, n);
    if (r3) fold.push([n, 3, r3.from, r3.to]);
    const r6 = computeHeadingFoldRange(doc, n, 6);
    if (r6) fold.push([n, 6, r6.from, r6.to]);
  }
  return {
    tables: scanTables(doc),
    frontMatter: pinScanFrontMatter(doc),
    fences: getCodeFences(state).map(pinBlock),
    outline: buildOutline(state),
    fold,
  };
}

/** 对一段文本做 steps 次确定性单字符编辑，逐步把扫描结果与块装饰写入摘要。 */
function pinDigest(text, { seed, steps, perLineCursor, extensions = [] }) {
  const hash = pinCreateHash('sha256');
  const put = (label, value) => hash.update(label + '\u0000' + JSON.stringify(value) + '\u0000');
  const rand = pinRandom(seed);
  let state = EditorState.create({ doc: text, selection: { anchor: 0 }, extensions: [blockDecorations, ...extensions] });
  put('init', { scans: pinScans(state), decos: pinDecos(state) });
  if (perLineCursor) {
    for (let n = 1; n <= state.doc.lines; n++) {
      state = state.update({ selection: { anchor: state.doc.line(n).from } }).state;
      put(`cursor@${n}`, pinDecos(state));
    }
  }
  for (let s = 0; s < steps; s++) {
    const len = state.doc.length;
    const pos = Math.floor(rand() * (len + 1));
    const del = rand() < 0.2 && pos < len;
    const insert = del ? '' : PIN_INSERTS[Math.floor(rand() * PIN_INSERTS.length)];
    const changes = del ? { from: pos, to: pos + 1 } : { from: pos, insert };
    state = state.update({ changes, selection: { anchor: pos + insert.length } }).state;
    put(`edit${s}`, { scans: pinScans(state), decos: pinDecos(state) });
    const away = Math.floor(rand() * (state.doc.length + 1));
    state = state.update({ selection: { anchor: away } }).state;
    put(`away${s}`, pinDecos(state));
  }
  return hash.digest('hex').slice(0, 16);
}

/** 不带 iterLines 的测试替身文档，锁住扫描器对 doc.line(n) 回退路径的行为。 */
function pinMockDigest(text) {
  const doc = makeMockDoc(text);
  const state = { doc };
  const fold = [];
  for (let n = 1; n <= doc.lines; n++) {
    const r = computeHeadingFoldRange(doc, n);
    if (r) fold.push([n, r.from, r.to]);
  }
  const snapshot = {
    tables: scanTables(doc),
    frontMatter: pinScanFrontMatter(doc),
    fences: getCodeFences(state).map(pinBlock),
    outline: buildOutline(state),
    fold,
  };
  return pinCreateHash('sha256').update(JSON.stringify(snapshot)).digest('hex').slice(0, 16);
}

const PIN_EXPECTED = {
  main: '1a17ef72b2592117',
  unclosedFence: '08f41e6ac4185a3e',
  unclosedMath: '78fec9eaa1279240',
  mathAroundFence: '16497e33d96c6df2',
  orphanClose: '830ccf9027a81dd3',
  frontMatterUnclosed: 'b7f390f3b1e6125f',
  frontMatterDots: '355f822684d7a5a7',
  setextVsHr: 'aa83cddd3526194c',
  empty: '9b7a2ec2897d426d',
};
const PIN_EXPECTED_MOCK = {
  main: '8e76f6443d273b0a',
  unclosedFence: '1a458fe7008e981f',
  unclosedMath: 'cccae2f6b5834cea',
  mathAroundFence: '0c1d04dedd0574d5',
  orphanClose: '52eac4a346d90372',
  frontMatterUnclosed: 'b60f576be53d636a',
  frontMatterDots: '7d75df2812b750ec',
  setextVsHr: '7cf8d63e4b56d3e8',
  empty: 'ca4717f5d0705d34',
};
const PIN_EXPECTED_LARGE = 'f9611f96843acee0';
// 只在作者本机存在；内容摘要不符时整段跳过。
const PIN_EXPECTED_REAL = { content: '4ab94b6a66709edf', output: '0e6bfec65f5ef23a' };

test('全文扫描器特征化快照：表格/文首/围栏/大纲/章节折叠/块装饰在编辑序列下保持不变', () => {
  const actual = {};
  const actualMock = {};
  let seed = 1;
  for (const [name, text] of Object.entries(PIN_CORPUS)) {
    actual[name] = pinDigest(text, { seed: seed++, steps: 30, perLineCursor: true });
    actualMock[name] = pinMockDigest(text);
  }
  assert.deepEqual(actual, PIN_EXPECTED);
  assert.deepEqual(actualMock, PIN_EXPECTED_MOCK);

  // 超大文档走视口窗口分支：窗口落在文档中段，不含首行文首信息。
  const large = Array.from({ length: 130 }, () => PIN_MAIN).join('\n\n');
  const largeDigest = pinDigest(large, {
    seed: 99,
    steps: 5,
    perLineCursor: false,
    extensions: [blockViewportField.init(() => ({ startLine: 6000, endLine: 6400 }))],
  });
  assert.equal(largeDigest, PIN_EXPECTED_LARGE);

  if (!fs.existsSync(PIN_REAL_FILE)) return;
  const realText = fs.readFileSync(PIN_REAL_FILE, 'utf8').replace(/\r\n?/g, '\n');
  const content = pinCreateHash('sha256').update(realText).digest('hex').slice(0, 16);
  // 本地真实长文档变了就不再适用这份快照，跳过而不是误报。
  if (content !== PIN_EXPECTED_REAL.content) return;
  assert.equal(pinDigest(realText, { seed: 7, steps: 30, perLineCursor: false }), PIN_EXPECTED_REAL.output);
});

test('单行纯文本编辑快路径：命中复用且与全量重扫完全等价，块触发编辑必须回退全量重扫', () => {
  const sample = [
    '# Title',
    '',
    'Plain paragraph line one.',
    'Plain paragraph line two.',
    '',
    '[toc]',
    '',
    '| colA | colB |',
    '| --- | ---: |',
    '| v1 | v2 |',
    '',
    '```js',
    'const x = 1;',
    '```',
    '',
    '![alt](pic.png)',
    '',
    '$$a + b$$',
    '',
    'Setext title',
    '============',
    '',
    '## Tail Section',
    'Tail body text.',
  ].join('\n');

  const assertMatchesFresh = (state, label) => {
    const fresh = EditorState.create({
      doc: state.doc.toString(),
      selection: state.selection,
      extensions: [blockDecorations],
    });
    assert.deepEqual(pinDecos(state), pinDecos(fresh), `${label}: 块级装饰区间与内容应与全量重扫一致`);
    assert.deepEqual(pinScans(state), pinScans(fresh), `${label}: 五套扫描器输出应与全量重扫一致`);
  };

  let state = EditorState.create({ doc: sample, selection: { anchor: 0 }, extensions: [blockDecorations] });
  // 预热所有扫描器缓存
  pinScans(state);

  // 1) 普通正文行（第 3 行、第 4 行、代码正文行第 13 行）连续单行纯文本编辑 -> 必须命中快路径且与全量扫描等价
  for (const lineNo of [3, 4, 13, 24]) {
    const ln = state.doc.line(lineNo);
    state = state.update({ selection: { anchor: ln.to } }).state;
    const before = blockDecorationStats();
    state = state.update({
      changes: { from: ln.to, insert: 'abc' },
      selection: { anchor: ln.to + 3 },
    }).state;
    const after = blockDecorationStats();
    assert.equal(after.computed, before.computed, `第 ${lineNo} 行纯文本插入不应触发全量重算`);
    assert.equal(after.reused, before.reused + 1, `第 ${lineNo} 行纯文本插入应命中复用快路径`);
    assertMatchesFresh(state, `plain-insert@line${lineNo}`);

    // 代码块正文首列插入（边界 pos === codeFrom）同样命中快路径且精确
    const lnNow = state.doc.line(lineNo);
    const before2 = blockDecorationStats();
    state = state.update({
      changes: { from: lnNow.from, insert: 'z' },
      selection: { anchor: lnNow.from + 1 },
    }).state;
    const after2 = blockDecorationStats();
    assert.equal(after2.computed, before2.computed, `第 ${lineNo} 行行首纯文本插入不应触发全量重算`);
    assert.equal(after2.reused, before2.reused + 1, `第 ${lineNo} 行行首纯文本插入应命中复用快路径`);
    assertMatchesFresh(state, `plain-head-insert@line${lineNo}`);
  }

  // 2) 块触发字符（#, |, `, $, -, \n, <, !, [）以及 Setext 上方行、邻近敏感行 -> 绝不误命中快路径
  const triggerCases = [
    { name: 'heading-#', line: 3, atStart: true, insert: '# ' },
    { name: 'table-|', line: 3, atStart: false, insert: '|' },
    { name: 'fence-`', line: 3, atStart: true, insert: '```' },
    { name: 'math-$', line: 3, atStart: false, insert: '$' },
    { name: 'hr--', line: 3, atStart: true, insert: '-' },
    { name: 'newline', line: 3, atStart: false, insert: '\n' },
    { name: 'html-<', line: 3, atStart: false, insert: '<' },
    { name: 'image-!', line: 3, atStart: false, insert: '!' },
    { name: 'toc-[', line: 3, atStart: false, insert: '[' },
    { name: 'setext-lead', line: 20, atStart: false, insert: 'x' },
    { name: 'adjacent-to-toc', line: 5, atStart: false, insert: 'x' },
    { name: 'first-line', line: 1, atStart: false, insert: 'x' },
  ];

  for (const tc of triggerCases) {
    let s = EditorState.create({ doc: sample, selection: { anchor: 0 }, extensions: [blockDecorations] });
    pinScans(s);
    const ln = s.doc.line(tc.line);
    const pos = tc.atStart ? ln.from : ln.to;
    s = s.update({ selection: { anchor: pos } }).state;
    const before = blockDecorationStats();
    s = s.update({ changes: { from: pos, insert: tc.insert }, selection: { anchor: pos + tc.insert.length } }).state;
    const after = blockDecorationStats();
    assert.equal(after.computed, before.computed + 1, `${tc.name} 应回退全量重扫`);
    assert.equal(after.reused, before.reused, `${tc.name} 不得误命中快路径`);
    assertMatchesFresh(s, `trigger:${tc.name}`);
  }
});

test('markdown.css 隔离 .cm-cell-editor 避免继承正文布局、滚动条槽位与宽限', () => {
  const mdCss = fs.readFileSync(path.join(ROOT, 'src/editor/styles/markdown.css'), 'utf-8');

  const hostMatch = /\.cm-cell-editor\s*\{([^}]*)\}/.exec(mdCss);
  assert.ok(hostMatch && /contain:\s*layout style;/.test(hostMatch[1]), '.cm-cell-editor 应包含 contain: layout style');

  const expandedMatch = /\.cm-cell-editor\.is-expanded\s*\{([^}]*)\}/.exec(mdCss);
  assert.ok(
    expandedMatch && expandedMatch[1].includes('var(--editor-active-bg, var(--bg))'),
    '.cm-cell-editor.is-expanded 应使用 var(--editor-active-bg, var(--bg))',
  );

  const scrollerMatch = /\.cm-cell-editor\s*>\s*\.cm-editor\s*>\s*\.cm-scroller\s*\{([^}]*)\}/.exec(mdCss);
  assert.ok(scrollerMatch, '应存在高优先级 .cm-cell-editor > .cm-editor > .cm-scroller 规则');
  assert.ok(/scrollbar-gutter:\s*auto;/.test(scrollerMatch[1]), '.cm-cell-editor scroller 应重置 scrollbar-gutter: auto');
  assert.ok(/justify-content:\s*flex-start;/.test(scrollerMatch[1]), '.cm-cell-editor scroller 应重置 justify-content: flex-start');

  const contentMatch = /\.cm-cell-editor\s*>\s*\.cm-editor\s*>\s*\.cm-scroller\s*>\s*\.cm-content\s*\{([^}]*)\}/.exec(mdCss);
  assert.ok(contentMatch, '应存在高优先级 .cm-cell-editor > .cm-editor > .cm-scroller > .cm-content 规则');
  assert.ok(/max-width:\s*none\s*!important;/.test(contentMatch[1]), '.cm-cell-editor content 应重置 max-width: none !important');
  assert.ok(/overflow-wrap:\s*break-word;/.test(contentMatch[1]), '.cm-cell-editor content 应设置 overflow-wrap: break-word');
});

test('openCellEditor 保留亚像素宽度、无单位 lineHeight、按需拷贝排版属性且未改动切换跳过 settle 等待', async () => {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevGCS = globalThis.getComputedStyle;

  const appended = [];
  const makeClassList = () => {
    const s = new Set();
    return {
      add: (...ks) => ks.forEach((k) => s.add(k)),
      remove: (...ks) => ks.forEach((k) => s.delete(k)),
      toggle: (k, force) => {
        const next = force === undefined ? !s.has(k) : Boolean(force);
        if (next) s.add(k);
        else s.delete(k);
        return next;
      },
      contains: (k) => s.has(k),
    };
  };
  const makeEl = (tag) => {
    const el = {
      tagName: tag.toUpperCase(),
      className: '',
      classList: makeClassList(),
      style: {},
      dataset: {},
      value: '',
      scrollHeight: 24,
      selectionStart: 0,
      selectionEnd: 0,
      setAttribute() {},
      addEventListener() {},
      removeEventListener() {},
      focus() {},
      select() {},
      setSelectionRange(a, b) {
        this.selectionStart = a;
        this.selectionEnd = b;
      },
      remove() {
        const idx = appended.indexOf(this);
        if (idx >= 0) appended.splice(idx, 1);
      },
    };
    return el;
  };

  let curState = EditorState.create({ doc: '| 列1 | 列2 |\n| --- | --- |\n| 一 | 二 |' });
  const fakeView = {
    get state() {
      return curState;
    },
    scrollDOM: { addEventListener() {}, removeEventListener() {} },
    dom: { querySelectorAll: () => [] },
    focus() {},
    dispatch(spec) {
      curState = curState.update(spec).state;
    },
  };

  let mockStyle = {};
  globalThis.document = {
    createElement: makeEl,
    body: {
      appendChild: (el) => {
        appended.push(el);
        return el;
      },
    },
    hasFocus: () => true,
  };
  globalThis.window = {
    innerHeight: 900,
    addEventListener() {},
    removeEventListener() {},
  };
  globalThis.getComputedStyle = () => mockStyle;

  try {
    const tbl = scanTables(curState.doc)[0];
    const makeTd = (cell, row, col, left, width) => ({
      tagName: 'TD',
      classList: makeClassList(),
      getBoundingClientRect: () => ({ left, top: 20, width, height: 32.5, bottom: 52.5 }),
      closest: () => null,
      _cell: {
        row,
        col,
        from: cell.from,
        to: cell.to,
        text: cell.text,
        raw: cell.raw,
        tableLine: tbl.startLine,
        tableTo: tbl.to,
        rows: tbl.rows.length,
        cols: tbl.cols,
      },
    });

    const td1 = makeTd(tbl.rows[1].cells[0], 1, 0, 10.25, 383.46);
    const td2 = makeTd(tbl.rows[1].cells[1], 1, 1, 393.71, 210.5);

    mockStyle = {
      fontFamily: 'sans-serif',
      fontSize: '14.72px',
      fontWeight: '400',
      lineHeight: '23.552px',
      letterSpacing: '0px',
      textAlign: 'left',
      padding: '4px 8px',
      color: '#111',
      borderLeftWidth: '0px',
      borderTopWidth: '0px',
      borderRightWidth: '0px',
      borderBottomWidth: '0px',
      fontFeatureSettings: '"kern" 1',
    };
    await openCellEditor(fakeView, td1);
    assert.equal(appended.length, 1);
    assert.equal(appended[0].style.lineHeight, '1.6');
    assert.equal(appended[0].style.width, '383.46px');
    assert.equal(appended[0].style.fontFeatureSettings, '"kern" 1');

    // 未修改内容直接切换到另一格：跳过 48ms settle() 等待且省略缺失的 fontFeatureSettings
    mockStyle = {
      fontFamily: 'sans-serif',
      fontSize: '14.72px',
      fontWeight: '400',
      lineHeight: '23.552px',
      letterSpacing: '0px',
      textAlign: 'left',
      padding: '4px 8px',
      color: '#111',
      borderLeftWidth: '0px',
      borderTopWidth: '0px',
      borderRightWidth: '0px',
      borderBottomWidth: '0px',
    };
    const t0 = performance.now();
    await openCellEditor(fakeView, td2);
    const elapsed = performance.now() - t0;
    assert.equal(appended.length, 1);
    assert.equal(appended[0].style.width, '210.5px');
    assert.equal('fontFeatureSettings' in appended[0].style, false);
    assert.ok(elapsed < 30, `未改动单元格切换应跳过 settle() 等待，实际耗时 ${elapsed.toFixed(2)}ms`);
  } finally {
    cancelCellEditor();
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.getComputedStyle = prevGCS;
  }
});
