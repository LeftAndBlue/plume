import { Compartment, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { createEditorFormatting } from "./editor-formatting.js";
import { buildPaletteCommands, createMenus } from "./menu-config.js";
import { createEditorSetup } from "./editor-setup.js";
import { createEditorContext } from "./editor-context.js";
import { createDraftUI } from "./draft-ui.js";
import { createVersionHistoryUI } from "./version-history-ui.js";
import { createOutlineSync } from "./outline-sync.js";
import { createTaskSync } from "./task-sync.js";
import { createFsOpsUI, samePath } from "./fs-ops-ui.js";
import { createSplitPane } from "./split-pane.js";
import { createContextMenu } from "./context-menu.js";
import { createImageOps } from "./image-ops.js";
import { createSettingsModal } from "./settings-modal.js";
import { createStatusBarSync } from "./status-bar-sync.js";
import { captureModeSwitchAnchor, createCommandRunner, restoreModeSwitchScroll } from "./command-runner.js";
import { refreshDecorations, sourceModeField } from "./live-preview.js";
import { buildOutline } from "./outline.js";
import { cancelCellEditor } from "./table-edit.js";
import { onTexReady } from "./inline-text.js";
import { detectCode, pasteAsCodeBlock } from "./paste-code.js";
import { createJumpHistory, FONT_SIZE_DEFAULT, stepFontSize } from "./jump-history.js";
import { createTabsManager } from "./tabs.js";
import { createFileIO } from "./file-io.js";
import { createMenubar } from "./menubar.js";
import { ACCEL } from "./shortcuts.js";
import { slugify } from "./slugify.js";
import { createQuickOpen } from "./quick-open.js";
import { createSettingsBackup } from "./settings-backup.js";
import { createUpdater } from "../platform/updater.js";
import { logError } from "./logger.js";
import { t } from "../i18n.js";
import { SIDE_KEY, SIDE_OPEN_KEY, SIDEBAR_WIDTH_KEY } from "./storage-keys.js";
import {
  THEMES,
  applyTheme,
  bindThemeEditorView,
  currentThemeId,
  getAllThemes,
  getAppearance,
  getBuiltinThemeVars,
  getThemeMeta,
  initTheme,
  saveCustomTheme,
  updateAppearance,
} from "./theme.js";
import { serializeCustomThemeCss, validateImportedThemeCss } from "./custom-theme.js";
import { openThemeCustomizer } from "./theme-customizer.js";
import { openThemeSubmitModal } from "./theme-submit.js";
import { createPandocImport, openPandocMissingModal } from "./pandoc-import.js";
import { openExportPresetsModal as showExportPresetsModal, openHookTrustConfirmModal } from "./export-presets-ui.js";
import { blinkLine, setDocBase, setLocalUrlConverter } from "./widgets.js";
import { useShellStore } from "../stores/shell.js";
import { isTauri, localFileUrl } from "../platform/studio.js";

// WebView2 里 file:// 图片加载不出来：绝对路径图片统一改走 asset protocol。
// 相对路径仍由 docBaseUrl 的 asset 基址拼接；浏览器 dev 不受影响，继续用 file://。
if (isTauri) setLocalUrlConverter(localFileUrl);

/**
 * 编辑器运行时（原 Electron 版 index.js 的改造）。
 * 外壳（侧栏/文件树/大纲/标签/状态栏）由 Vue + Pinia 接管；这里保留编辑器、
 * 命令、文档/导出/图片逻辑，以及与壳共用的命令式弹层（菜单/设置/右键菜单）。
 * 由 App.vue 挂载后调用一次，返回暴露给 Vue 组件的命令 API。
 */
export function initRuntime() {
const shell = useShellStore();

/* ---------------- 错误可见化：开发/自检态直接显示崩溃，生产态降级为状态栏提示 ---------------- */

const showFatalOverlay =
  import.meta.env.DEV || new URLSearchParams(location.search).has("selftest");

function fail(msg) {
  console.error("[plume]", msg);
  if (!showFatalOverlay) {
    // 生产态不在页面上残留无法关闭的 <pre id="fatal">，改为状态栏轻量提示
    if (typeof flash === "function") flash(msg);
    else shell.hint = msg;
    return;
  }
  let el = document.getElementById("fatal");
  if (!el) {
    el = document.createElement("pre");
    el.id = "fatal";
    document.body.appendChild(el);
  }
  el.textContent += msg + "\n";
}
function runtimeLogContext() {
  try {
    return {
      pane: shell.activePane,
      readMode: shell.readMode,
      sourceMode: shell.sourceMode,
      focusMode: document.body?.classList?.contains("focus-mode") || false,
      lines: shell.lines,
    };
  } catch {
    return {};
  }
}

window.addEventListener("error", (e) => {
  const msg = e.message || (e.error && e.error.message) || String(e.error || "未知运行错误");
  // Chromium/WebView2 在单帧内同时发生多路 ResizeObserver 布局更新时会派发此无害规范提示，
  // 并非脚本异常（VS Code / Monaco / CM6 均忽略），不写错误日志也不打扰用户。
  if (/^ResizeObserver loop\b/i.test(msg)) return;
  logError(
    "window.error",
    e.error || new Error(msg),
    {
      ...runtimeLogContext(),
      file: e.filename || "",
      line: e.lineno || 0,
      col: e.colno || 0,
    },
  );
  fail("运行错误：" + msg);
});
window.addEventListener("unhandledrejection", (e) => {
  const msg = e.reason && e.reason.message ? e.reason.message : String(e.reason || "Promise 拒绝");
  logError("window.unhandledrejection", e.reason || new Error(msg), runtimeLogContext());
  fail("Promise 错误：" + msg);
});

/* ---------------- 语法高亮（只作用于代码块内部） ---------------- */

/* ---------------- 编辑器 ---------------- */

const host = document.getElementById("editor-host");

const state = {
  path: null,
  dir: null,
  dirty: false,
  autosave: true,
  typewriter: false,
  // 原文件的换行风格与 BOM：保存时原样还原，避免打开再保存产生整文件 diff。
  eol: "\n",
  bom: false,
  // 读取时判定的编码（utf-8 / gbk / utf-16le…），保存时按原编码写回。
  encoding: "utf-8",
};

// 撤销历史挂在这一份编辑器状态上，不挂在文件上。换文档时先卸掉再装上，
// 让字段按新状态重新创建，旧文件的记录才不会跟着映射进新文件。
const historySlot = new Compartment();
// 语言解析器随文档重建：避免多标签缓存 EditorState 共享 ParseContext.skipped 引用引发位置越界。
const languageSlot = new Compartment();
// 纯阅读模式开关：只读 + 禁用编辑，防误触展开源码
const readOnlySlot = new Compartment();

let splitPane = null;
const splitStateProxy = () => splitPane?.splitState || { path: null, dir: null, dirty: false, eol: "\n", bom: false, encoding: "utf-8" };
const getSplitView = () => splitPane?.getSplitView() || null;

function activeDocContext() {
  const sv = getSplitView();
  const ss = splitStateProxy();
  if (shell.activePane === "split" && sv && ss.path) {
    return { isSplit: true, view: sv, state: ss, save: () => splitPane.saveSplit() };
  }
  return { isSplit: false, view, state, save: () => save() };
}

function activeView() {
  return activeDocContext().view;
}

function activeState() {
  return activeDocContext().state;
}

const { createEditorExtensions } = createEditorSetup({
  getPrimaryView: () => view,
  getFormatting: () => formatting,
  pickTableSize: () => pickTableSize(),
  attachImage: (buf, ext) => attachImage(buf, ext),
  insertAtCursor: (text, offset, targetView) => insertAtCursor(text, offset, targetView),
  flash: (msg) => flash(msg),
  handlePastedText: (text, targetView, opts) => handlePastedText(text, targetView, opts),
  copyMarkdownSelection: (v) => copyMarkdownSelection(v),
  run: (cmd) => run(cmd),
  openFile: () => openFile(),
  quickOpen: () => quickOpen(),
  newDoc: () => newDoc(),
  saveAs: () => saveAs(),
  doExportPdf: () => doExportPdf(),
  adjustFontSize,
  resetFontSize,
  jumpBack,
  jumpForward,
  showSide,
  focusFileSearch,
  getLinkContext: () => getWorkspaceLinkContext(),
});

const view = new EditorView({
  parent: host,
  state: EditorState.create({
    doc: "",
    extensions: [
      readOnlySlot.of([]),
      ...createEditorExtensions({
        historySlot,
        languageSlot,
        getDocState: () => state,
        getDocView: () => view,
        onFocus: () => splitPane?.focusPane?.("primary"),
        onUpdate: (u) => {
          if (u.docChanged) {
            setDirty(true);
            scheduleAutosave();
            scheduleDocTasks();
            if (shell.activePane === "primary") scheduleOutline(u.changes);
          }
          if ((u.docChanged || u.selectionSet) && shell.activePane === "primary") scheduleStatus();
          if (u.selectionSet) {
            trackCursorJump(u);
            maybeTypewriter();
            if (shell.activePane === "primary") {
              // 光标一动，大纲里的「当前章节」也该跟着换
              requestAnimationFrame(() => syncOutlineCurrent());
            }
            const fmt = document.getElementById("fmt-pop");
            if (u.view.state.selection.main.empty) {
              if (fmt) fmt.hidden = true;
            } else if (fmt && !fmt.hidden) {
              requestAnimationFrame(() => placeFmtPop(u.view));
            }
          }
        },
      }),
    ],
  }),
});

function toggleReadMode(force) {
  const on = typeof force === "boolean" ? force : !shell.readMode;
  const sourceOn = !!view.state.field(sourceModeField, false);
  const anchor = on && !sourceOn ? captureModeSwitchAnchor(view, false) : null;
  const exts = on ? [EditorState.readOnly.of(true), EditorView.editable.of(false)] : [];
  const { initialScrollEffect, alignAfterFrame } = anchor
    ? restoreModeSwitchScroll(view, anchor)
    : { initialScrollEffect: null, alignAfterFrame: null };
  view.dispatch({
    effects: [
      readOnlySlot.reconfigure(exts),
      refreshDecorations.of(null),
      ...(initialScrollEffect ? [initialScrollEffect] : []),
    ],
  });
  alignAfterFrame?.();
  splitPane?.setSplitReadOnly?.(on);
  document.body.classList.toggle("read-mode", on);
  shell.setReadMode(on);
  if (on) {
    cancelCellEditor();
    clearAllTableSelections();
    const fmt = document.getElementById("fmt-pop");
    if (fmt) fmt.hidden = true;
  } else {
    activeView().focus();
  }
  flash(on ? "阅读模式：开（只读防误触）" : "阅读模式：关");
}

function toggleTaskFocusMode(force, { silent = false } = {}) {
  const on = typeof force === "boolean" ? force : !shell.taskFocusMode;
  if (on === shell.taskFocusMode) return;
  if (on && view.state.field(sourceModeField, false)) {
    run("source-mode");
  }
  document.body.classList.toggle("task-focus-mode", on);
  shell.setTaskFocusMode(on);
  if (on) {
    cancelCellEditor();
    clearAllTableSelections();
    const fmt = document.getElementById("fmt-pop");
    if (fmt) fmt.hidden = true;
    refreshDocTasks();
  } else if (!shell.readMode) {
    requestAnimationFrame(() => activeView().focus());
  }
  if (!silent) flash(t(on ? "tasks.focusOn" : "tasks.focusOff"));
}

// 调试/自检探针：外部（CDP、控制台）可直接驱动编辑器状态，验证输入触发行为。
window.__plume = view;
// 调试探针：以指定路径灌入文档（docBase 随之设置），用于验证本地图片等真实打开链路。
window.__plumeLoad = (content, pathOrName) => loadDoc(content, pathOrName);

view.focus();

function bindViewScrollSync(targetView) {
  let scrollFade = null;
  targetView.scrollDOM.addEventListener(
    "scroll",
    () => {
      targetView.scrollDOM.classList.add("is-scrolling");
      clearTimeout(scrollFade);
      scrollFade = setTimeout(
        () => targetView.scrollDOM.classList.remove("is-scrolling"),
        700,
      );
      const fmt = document.getElementById("fmt-pop");
      if (fmt) fmt.hidden = true;
    },
    { passive: true },
  );
  targetView.dom.addEventListener("mouseup", () =>
    requestAnimationFrame(() => placeFmtPop(targetView)),
  );
}
bindViewScrollSync(view);

/* ---------------- 字号实时缩放与光标跳转历史 ---------------- */

function adjustFontSize(delta) {
  const cur = getAppearance().fontSize;
  const next = stepFontSize(cur, delta);
  if (next === cur) {
    flash(`正文字号已达边界：${next}px`);
    return;
  }
  updateAppearance({ fontSize: next });
  flash(`正文字号：${next}px`);
}

function resetFontSize() {
  updateAppearance({ fontSize: FONT_SIZE_DEFAULT });
  flash(`正文字号已重置：${FONT_SIZE_DEFAULT}px`);
}

let zoomTimer = null;
window.addEventListener(
  "wheel",
  (e) => {
    if (!e.ctrlKey && !e.metaKey) return;
    if (
      e.target instanceof Element &&
      e.target.closest(".cm-mermaid-lightbox, .cm-image-lightbox, .mmd-lightbox, .img-lightbox")
    ) {
      return;
    }
    e.preventDefault();
    adjustFontSize(e.deltaY < 0 ? 1 : -1);
    document.body.classList.add("on-zoom");
    clearTimeout(zoomTimer);
    zoomTimer = setTimeout(() => document.body.classList.remove("on-zoom"), 180);
  },
  { passive: false },
);

const jumpHistory = createJumpHistory({ maxEntries: 50, minLineDelta: 5 });
let lastTrackedLoc = { path: null, pos: 0, line: 1 };

function currentJumpLoc() {
  const pos = view.state.selection.main.head;
  return {
    path: state.path,
    pos,
    line: view.state.doc.lineAt(Math.min(pos, view.state.doc.length)).number,
  };
}

function recordJumpOrigin(explicitPos) {
  if (typeof explicitPos === "number" && explicitPos >= 0 && explicitPos <= view.state.doc.length) {
    jumpHistory.record(
      { path: state.path, pos: explicitPos, line: view.state.doc.lineAt(explicitPos).number },
      { force: true },
    );
    return;
  }
  jumpHistory.record(currentJumpLoc(), { force: true });
}

document.addEventListener("plume-record-jump", (e) => {
  recordJumpOrigin(e?.detail?.pos);
});

function trackCursorJump(u) {
  const loc = currentJumpLoc();
  if (!u.docChanged && !jumpHistory.isNavigating()) {
    if (
      lastTrackedLoc.path === loc.path &&
      Math.abs(loc.line - lastTrackedLoc.line) >= 5
    ) {
      jumpHistory.record(lastTrackedLoc);
    }
  }
  lastTrackedLoc = loc;
}

async function applyJumpTarget(target) {
  if (!target) return false;
  await jumpHistory.runNavigatingAsync(async () => {
    if (target.path && !samePath(target.path, state.path)) {
      if (window.studio?.readFile && (await settleCurrentDocument())) {
        try {
          const r = await window.studio.readFile(target.path);
          openDiskDoc(r);
        } catch {
          return;
        }
      } else {
        return;
      }
    }
    const pos = Math.max(0, Math.min(target.pos, view.state.doc.length));
    view.contentDOM.focus({ preventScroll: true });
    view.dispatch({
      selection: { anchor: pos },
      effects: EditorView.scrollIntoView(pos, { y: "center", yMargin: 56 }),
    });
    blinkLine(view, pos);
    lastTrackedLoc = currentJumpLoc();
  });
  return true;
}

function jumpBack() {
  const target = jumpHistory.goBack(currentJumpLoc());
  if (!target) {
    flash("没有更早的光标位置");
    return false;
  }
  applyJumpTarget(target);
  return true;
}

function jumpForward() {
  const target = jumpHistory.goForward(currentJumpLoc());
  if (!target) {
    flash("没有可前进的光标位置");
    return false;
  }
  applyJumpTarget(target);
  return true;
}

/* ---------------- 状态栏（已抽离至 status-bar-sync.js） ---------------- */

const { countWords, scheduleStatus, updateStatus, placeFmtPop, getWordGoal } = createStatusBarSync({
  shell,
  state,
  activeDocContext,
  activeView,
  run: (cmd) => run(cmd),
});

const draftUI = createDraftUI({
  state,
  getView: () => view,
  loadDoc: (...args) => loadDoc(...args),
  setDirty,
  openSheet: (...args) => openSheet(...args),
  closeSettings: () => closeSettings(),
  flash: (msg) => flash(msg),
  countWords,
});
const { clearDraft, writeDraft, scheduleDraft, openDraftRecoveryModal, offerDraftRecovery } = draftUI;

const { openVersionHistoryModal } = createVersionHistoryUI({
  getActiveDoc: () => activeDocContext(),
  openSheet: (...args) => openSheet(...args),
  closeSettings: () => closeSettings(),
  flash: (msg) => flash(msg),
});

function syncWindowChrome() {
  const { state: activeS } = activeDocContext();
  const ss = splitStateProxy();
  const name = activeS.path ? activeS.path.split(/[\\/]/).pop() : (activeS.untitledTitle || "未命名.md");
  window.studio?.setDirty(!!(state.dirty || ss.dirty));
  window.studio?.setTitle((activeS.dirty ? "• " : "") + name + " — Plume");
}

function setDirty(v, { preserveDraft = false } = {}) {
  state.dirty = v;
  // 变干净就把恢复草稿一起撤掉；启动初始化可选择保留上次草稿。
  if (!v) {
    shell.setSaveError("");
    if (!preserveDraft) clearDraft();
  } else scheduleDraft();
  shell.syncDoc({ path: state.path, dir: state.dir, fileName: state.untitledTitle || "未命名.md" });
  shell.setDirty(v);
  syncWindowChrome();
}

/** 打开另一篇文档前的统一出口：保存、明确放弃或取消，绝不静默覆盖。 */
async function settleCurrentDocument() {
  if (!state.dirty) return true;
  if (!state.path && !view.state.doc.toString().trim()) {
    clearDraft();
    return true;
  }
  let choice = "cancel";
  if (window.studio?.unsaved) choice = await window.studio.unsaved();
  else if (window.confirm("当前文档有未保存的更改。确定先保存并继续吗？")) choice = "save";
  if (choice === "cancel") return false;
  if (choice === "discard") {
    clearDraft();
    return true;
  }
  try {
    return await save();
  } catch (err) {
    flash("保存失败，已取消切换文档：" + (err?.message || err));
    return false;
  }
}

/* ---------------- 侧栏：文件树 / 目录 ---------------- */

const sidebarEl = document.getElementById("sidebar");

/** 当前视图以 DOM 上的 data-side 为准，Pinia 同步给 Vue 组件 */
function sideView() {
  const s = document.body.dataset.side;
  return s === "files" || s === "tags" || s === "tasks" ? s : "outline";
}

function setSideView(v, { persist = true } = {}) {
  document.body.dataset.side = v;
  shell.setSide(v, { persist });
  if (v === "files") shell.bumpFileTree();
  else if (v === "tasks") refreshDocTasks();
}

function sidebarVisible() {
  return !document.body.classList.contains("hide-sidebar");
}

let sidebarMotion = false;
let sidebarOffTimer = null;

function setSidebar(open) {
  clearTimeout(sidebarOffTimer);
  if (open) {
    sidebarEl.classList.remove("is-off");
    if (sidebarMotion) sidebarEl.getBoundingClientRect();
    document.body.classList.remove("hide-sidebar");
  } else {
    document.body.classList.add("hide-sidebar");
    if (!sidebarMotion) sidebarEl.classList.add("is-off");
    else {
      sidebarOffTimer = setTimeout(() => {
        if (!sidebarVisible()) sidebarEl.classList.add("is-off");
      }, 320);
    }
  }
  localStorage.setItem(SIDE_OPEN_KEY, open ? "1" : "0");
  shell.setSidebar(open);
  if (open) {
    if (sideView() === "files") shell.bumpFileTree();
    else if (sideView() === "tasks") refreshDocTasks();
    else renderOutline();
  }
  view.dispatch({ effects: refreshDecorations.of(null) });
}

/** 点顶栏按钮：同一个视图再点一次 = 收起侧栏 */
function showSide(v) {
  if (sidebarVisible() && sideView() === v) setSidebar(false);
  else {
    setSideView(v);
    setSidebar(true);
  }
}

/* ---- 文件树与大纲（已抽离至 fs-ops-ui.js / outline-sync.js） ---- */

const { showContextMenu } = createContextMenu({ flash: (msg) => flash(msg) });

const fsOpsUI = createFsOpsUI({
  state,
  shell,
  getPrimaryView: () => view,
  getSplitState: splitStateProxy,
  getSplitView,
  setDirty,
  syncWindowChrome,
  settleCurrentDocument,
  settleSplitDocument: () => settleSplitDocument(),
  closeSplit: (...args) => closeSplit(...args),
  loadDoc: (...args) => loadDoc(...args),
  openDiskDoc: (...args) => openDiskDoc(...args),
  focusPane: (...args) => focusPane(...args),
  recordJumpOrigin,
  remapDocumentTabs: (...args) => remapDocumentTabs(...args),
  removeDocumentTabsUnder: (...args) => removeDocumentTabsUnder(...args),
  syncTabs: (...args) => syncTabs(...args),
  openSheet: (...args) => openSheet(...args),
  closeSettings: () => closeSettings(),
  flash: (msg) => flash(msg),
});
const {
  askText,
  createFsEntry,
  renameFsEntry,
  trashFsEntry,
  moveFsEntry,
  copyText,
  openTreePath,
  openSearchedFile,
} = fsOpsUI;

const outlineSync = createOutlineSync({
  shell,
  getActiveView: activeView,
  getPrimaryView: () => view,
  sidebarVisible,
  sideView,
  recordJumpOrigin,
});
const { scheduleOutline, renderOutline, syncOutlineCurrent, outlineJump } = outlineSync;

const taskSync = createTaskSync({
  shell,
  state,
  getPrimaryView: () => view,
  getSplitView,
  getSplitState: splitStateProxy,
  updateCachedTabDoc: (p) => tabs?.invalidateTabCache?.(p),
  openSearchedFile: (p, line) => openSearchedFile(p, line),
  recordJumpOrigin,
  setTaskFocusMode: toggleTaskFocusMode,
  flash: (msg) => flash(msg),
});
const { refreshDocTasks, scheduleDocTasks } = taskSync;

/* ---------------- 格式化命令 ---------------- */

const formatting = createEditorFormatting({ getActiveView: activeView });
const {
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
} = formatting;

function headingPosBySlug(slug, targetView = activeView()) {
  const want = String(slug || "").trim();
  if (!want) return -1;
  const used = new Set();
  const entries = buildOutline(targetView.state).map((h) => ({
    pos: h.pos,
    id: slugify(h.text, used),
  }));
  const exact = entries.find((e) => e.id === want);
  if (exact) return exact.pos;
  const lower = want.toLowerCase();
  const folded = entries.find((e) => e.id.toLowerCase() === lower);
  return folded ? folded.pos : -1;
}

/** 缓存工作区 Markdown 文件清单，供 `[[` / `](./` 补全即时联想（按目录与 fileTreeVersion 懒刷新）。 */
const workspaceDocsCache = { key: "", files: [], loading: false };

function refreshWorkspaceDocsCache(dir, version) {
  const key = `${dir || ""}|${version}`;
  if (!dir || !window.studio?.listDir || workspaceDocsCache.loading || workspaceDocsCache.key === key) return;
  workspaceDocsCache.loading = true;
  (async () => {
    const collected = [];
    const queue = [{ dir, depth: 0 }];
    while (queue.length && collected.length < 400) {
      const { dir: cur, depth } = queue.shift();
      let entries = [];
      try {
        entries = (await window.studio.listDir(cur)) || [];
      } catch {
        continue;
      }
      for (const entry of entries) {
        if (!entry?.path) continue;
        if (entry.dir) {
          if (depth < 2 && !/^\./.test(entry.name || "")) queue.push({ dir: entry.path, depth: depth + 1 });
        } else {
          collected.push(entry.path);
        }
      }
    }
    workspaceDocsCache.key = key;
    workspaceDocsCache.files = collected;
  })()
    .catch(() => {})
    .finally(() => {
      workspaceDocsCache.loading = false;
    });
}

function getWorkspaceLinkContext() {
  const rootDir = shell.dir || state.dir || "";
  if (rootDir) refreshWorkspaceDocsCache(rootDir, shell.fileTreeVersion);
  const files = [...workspaceDocsCache.files];
  for (const tab of shell.tabs || []) {
    if (tab?.path && !tab.untitled) files.push(tab.path);
  }
  for (const p of readRecent() || []) {
    if (p) files.push(p);
  }
  const activeS = activeState();
  return {
    dir: activeS.dir || rootDir,
    path: activeS.path || "",
    files,
  };
}

async function openLocalDocLink(targetPath, anchor = "") {
  if (!targetPath) return;
  if (state.path && samePath(targetPath, state.path)) {
    if (anchor) openLink("#" + anchor, view);
    return;
  }
  if (!window.studio?.readFile) {
    flash("当前模式无法读取本地文档：" + targetPath);
    return;
  }
  await openTreePath(targetPath);
  if (anchor) {
    requestAnimationFrame(() => {
      if (state.path && samePath(state.path, targetPath)) {
        openLink("#" + anchor, view);
      }
    });
  }
}

/**
 * 打开链接：**Ctrl / Cmd + 点击**（Typora 的规矩）。
 * 普通点击仍然是「把光标放进文字里改」——链接在编辑器里首先是文本。
 * `#xxx` 是页内锚点，按标题跳过去，不往系统浏览器里丢；
 * 其余相对路径不做猜测（编辑器不负责当文件管理器），只提示一句。
 */
/**
 * 表格右键菜单：条目与顺序对齐 Typora（插入/移动/删除/复制/格式化/删表），
 * 末尾额外保留「编辑表格源码」和按列排序——Typora 没有，但这里一直是入口。
 * row 是视觉行号（0 = 表头），col 是列号。
 */
/** 读取指定首行行号的表格源码二维数组（[header, delim, ...body]），供多选区复制/操作使用。 */
const {
  clearAllTableSelections,
  bindViewInteractions,
  imageSourceRange,
  openLink,
} = createEditorContext({
  getPrimaryView: () => view,
  activeView,
  state,
  focusPane: (pane) => focusPane(pane),
  showContextMenu,
  flash: (msg) => flash(msg),
  copyText: (text, okMsg) => copyText(text, okMsg),
  askText: (title, initial, label, placeholderText) => askText(title, initial, label, placeholderText),
  currentImageFolder: () => currentImageFolder(),
  uploadImageFromMenu: (el) => uploadImageFromMenu(el),
  headingPosBySlug,
  recordJumpOrigin,
  openLocalDoc: (targetPath, anchor) => openLocalDocLink(targetPath, anchor),
  getDocDirForView: (v) => (v && v === getSplitView() ? splitStateProxy().dir : state.dir),
  getWorkspaceDir: () => shell.dir || state.dir,
  run: (cmd) => run(cmd),
});
bindViewInteractions(view, "primary");

/* ---------------- 图片与图床（已抽离至 image-ops.js） ---------------- */
const imageOps = createImageOps({
  view,
  state,
  getRootDir: () => shell.dir || state.dir,
  flash: (msg) => flash(msg),
  copyText,
  insertAtCursor,
  imageSourceRange,
  openSheet: (...args) => openSheet(...args),
  closeSettings: () => closeSettings(),
  run: (cmd) => run(cmd),
  save: () => save(),
});
const {
  attachImage,
  collectDocumentImages,
  currentImageFolder,
  forgetMissingPastes,
  pickImage,
  settlePastedImages,
  uploadDocumentImages,
  cleanUnusedImages,
  uploadImageFromMenu,
} = imageOps;

/* ---------------- 分栏与多标签页 / 磁盘读写（已抽离至 split-pane.js / tabs.js / file-io.js） ---------------- */

splitPane = createSplitPane({
  state,
  shell,
  getPrimaryView: () => view,
  createEditorExtensions,
  bindViewScrollSync,
  bindViewInteractions,
  samePath,
  setDirty,
  loadDoc: (...args) => loadDoc(...args),
  browserDownload: (...args) => browserDownload(...args),
  updateStatus,
  renderOutline,
  scheduleStatus,
  scheduleOutline,
  syncOutlineCurrent,
  placeFmtPop,
  syncWindowChrome,
  getTabs: () => tabs,
  flash: (msg) => flash(msg),
});
const {
  focusPane,
  settleSplitDocument,
  openSplit,
  closeSplit,
  promoteSplitToPrimary,
  swapSplit,
  reloadSplitIfNeeded,
} = splitPane;

const tabsEnabled = !new URLSearchParams(location.search).has("selftest");
let fileIO = null;
const tabs = createTabsManager({
  state,
  view,
  shell,
  samePath,
  settleCurrentDocument,
  openDiskDoc: (r, opts) => fileIO.openDiskDoc(r, opts),
  loadDoc: (c, p, opts) => fileIO.loadDoc(c, p, opts),
  flash: (msg) => flash(msg),
  tabsEnabled,
  getSplitPath: () => splitStateProxy().path,
  onBeforeCloseSplit: () => closeSplit({ settle: true }),
  onPromoteSplit: () => promoteSplitToPrimary(),
  onFocusPane: (pane) => {
    focusPane(pane);
    (pane === "split" ? getSplitView() : view)?.focus();
  },
  onRestoreSplit: (p) => openSplit(p, { focus: false }),
});
fileIO = createFileIO({
  state,
  view,
  shell,
  historySlot,
  languageSlot,
  readOnlySlot,
  tabs,
  samePath,
  setDirty,
  writeDraft,
  settleCurrentDocument,
  setDocBase,
  cancelCellEditor,
  forgetMissingPastes,
  settlePastedImages,
  getWordGoal,
  updateStatus,
  renderOutline,
  sidebarVisible,
  sideView,
  openSheet: (...args) => openSheet(...args),
  flash: (msg) => flash(msg),
  onDocLoaded: () => {
    lastTrackedLoc = currentJumpLoc();
    refreshDocTasks();
  },
});

const {
  restoreSession,
  remapDocumentTabs,
  removeDocumentTabsUnder,
  syncTabs,
  openTab,
  closeTab,
  togglePinTab,
  reorderTabs,
  closeOtherTabs,
  closeTabsToRight,
} = tabs;
const {
  browserDownload,
  readRecent,
  loadDoc,
  openDiskDoc,
  openFile,
  openRecent,
  save,
  saveAs,
  newDoc,
  scheduleAutosave,
  reloadModifiedFiles,
} = fileIO;

/* ---------------- 导出 / 快速打开 / 设置备份（抽离模块的实例化） ---------------- */

// 导出栈（HTML/Word/RTF/LaTeX/EPUB 生成器 + KaTeX 导出样式）整体懒加载：
// 只有真正执行导出命令时才拉取，首屏 bundle 不背这部分体积。
let exportCommandsPromise = null;
function loadExportCommands() {
  return (exportCommandsPromise ??= import("./export-commands.js").then((m) =>
    m.createExportCommands({
      state,
      view,
      getActiveDoc: activeDocContext,
      flash,
      browserDownload,
      confirmHookTrust: (preset, mode) => openHookTrustConfirmModal({ openSheet, preset, mode }),
      onPandocMissing: (status) =>
        openPandocMissingModal({
          openSheet,
          flash,
          status,
          onOpenSettings: () => openExportPresetsDialog(),
        }),
    }),
  ));
}
const doExportHtml = async () => (await loadExportCommands()).doExportHtml();
const doExportHtmlBare = async () => (await loadExportCommands()).doExportHtmlBare();
const doExportDocx = async () => (await loadExportCommands()).doExportDocx();
const doExportRtf = async () => (await loadExportCommands()).doExportRtf();
const doExportLatex = async () => (await loadExportCommands()).doExportLatex();
const doExportEpub = async () => (await loadExportCommands()).doExportEpub();
const doExportPng = async () => (await loadExportCommands()).doExportPng();
const doExportPdf = async () => (await loadExportCommands()).doExportPdf();
const doRunExportPreset = async (id) => (await loadExportCommands()).runExportPreset(id);

/* ---------------- 通用弹层 / 主题商店 / 许可弹窗（已抽离至 settings-modal.js） ---------------- */
const {
  openSheet,
  closeSettings,
  suspendSheet,
  resumeSheet,
  showLicense,
  openThemeStore,
} = createSettingsModal({
  onCustomizeTheme: () => openCustomizerModal({ mode: "create" }),
  onEditTheme: (id) => openCustomizerModal({ mode: "edit", initialThemeId: id }),
  onUploadTheme: (id) => openSubmitThemeModal(id),
  onImportTheme: () => importThemeCss(),
  flash,
});

async function exportThemeCss(id = currentThemeId(), rawOverrideCss = null) {
  const meta = getThemeMeta(id);
  if (!meta) return false;
  let css = rawOverrideCss;
  if (!css) {
    if (meta.custom && meta.rawCss) {
      css = meta.rawCss;
    } else {
      const vars = getBuiltinThemeVars(meta.id);
      css = serializeCustomThemeCss(
        {
          id: `${meta.id}-custom`,
          label: `${meta.label} Custom`,
          base: meta.id,
          dark: !!meta.dark,
          tokens: vars,
        },
        vars,
      );
    }
  }
  const filename = `${meta.id}.css`;
  if (window.studio?.exportFile) {
    try {
      const p = await window.studio.exportFile({
        bytes: new TextEncoder().encode(css),
        s: filename,
        kind: "CSS 主题",
        ext: "css",
      });
      if (p) flash(t("customTheme.exported", { file: p.split(/[\\/]/).pop() }));
      return !!p;
    } catch (err) {
      if (String(err?.message || err || "").trim() === "已取消") return false;
      throw err;
    }
  }
  browserDownload(filename, css, "text/css");
  flash(t("customTheme.exported", { file: filename }));
  return true;
}

async function importThemeCss() {
  let picked = null;
  if (window.studio?.pickThemeCssFile) {
    picked = await window.studio.pickThemeCssFile();
  } else {
    picked = await new Promise((resolve) => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = ".css,text/css";
      input.onchange = async () => {
        const f = input.files?.[0];
        if (!f) {
          resolve(null);
          return;
        }
        resolve({ name: f.name, css: await f.text() });
      };
      input.addEventListener("cancel", () => resolve(null), { once: true });
      input.click();
    });
  }
  if (!picked) return false;
  const existing = new Set(getAllThemes().map((th) => th.id));
  const { id, parsed, css } = validateImportedThemeCss(picked.name, picked.css, existing);
  await saveCustomTheme({ id, css, activate: true });
  flash(t("customTheme.imported", { name: parsed.label || id }));
  return true;
}

function openSubmitThemeModal(idOrTheme) {
  if (typeof idOrTheme === "string") {
    const meta = getThemeMeta(idOrTheme);
    if (!meta?.custom) {
      flash(t("themeSubmit.customOnly"));
      return;
    }
    openThemeSubmitModal({ openSheet, flash, theme: meta });
    return;
  }
  if (idOrTheme && typeof idOrTheme === "object") {
    openThemeSubmitModal({ openSheet, flash, theme: idOrTheme });
  }
}

function openCustomizerModal(options = {}) {
  openThemeCustomizer({
    openSheet,
    suspendSheet,
    resumeSheet,
    run: (cmd) => run(cmd),
    isSourceMode,
    flash,
    ...options,
    onExportCss: (id, css) => exportThemeCss(id, css),
    onUploadTheme: (draftTheme) => openSubmitThemeModal(draftTheme),
  });
}

const quickOpen = createQuickOpen({
  state,
  getRootDir: () => shell.dir || state.dir,
  openSheet,
  flash,
  settleCurrentDocument,
  openDiskDoc,
  openSearchHit: openSearchedFile,
  openTab,
  openPath: openTreePath,
  samePath,
  getCommands: buildPaletteCommands,
  getRecentFiles: () => readRecent(),
  getOpenTabs: () => tabs.documentTabs,
  runCommand: (cmd) => run(cmd),
});

let menubar = null;

const { exportSettings, importSettings } = createSettingsBackup({
  flash,
  browserDownload,
  onImported: () => menubar?.refresh?.(),
  updateAppearance,
});

/* ---------------- 提示 ---------------- */

function flash(msg) {
  shell.setHint(msg);
}

document.addEventListener("plume-large-doc-fallback", () => {
  flash("文档超过 12,000 行，已启用视口窗口块级预览（±200 行）以保持流畅");
});

/* ---------------- 打字机模式 ---------------- */

let typewriterRaf = 0;
function maybeTypewriter() {
  if (!state.typewriter || typewriterRaf) return;
  typewriterRaf = requestAnimationFrame(() => {
    typewriterRaf = 0;
    if (!state.typewriter) return;
    const av = activeView();
    const head = av.state.selection.main.head;
    av.dispatch({
      effects: EditorView.scrollIntoView(head, { y: "center" }),
    });
  });
}

/* ---------------- 拖放 ---------------- */

const mainEl = document.getElementById("main");
mainEl.addEventListener("dragover", (e) => {
  e.preventDefault();
  mainEl.classList.add("is-dragover");
});
mainEl.addEventListener("dragleave", () =>
  mainEl.classList.remove("is-dragover"),
);
mainEl.addEventListener("drop", async (e) => {
  e.preventDefault();
  mainEl.classList.remove("is-dragover");
  const file = e.dataTransfer?.files?.[0];
  if (!file) return;
  if (/\.(md|markdown|txt)$/i.test(file.name)) {
    if (!(await settleCurrentDocument())) return;
    // 拖进来的文件要拿到真实路径，否则「保存」只会当新文档另存
    if (window.studio && file.path) {
      try {
        const r = await window.studio.readFile(file.path);
        openDiskDoc(r);
        return;
      } catch {
        /* 读不到就退回浏览器式的纯文本导入 */
      }
    }
    loadDoc(await file.text(), file.name);
  } else if (file.type.startsWith("image/")) {
    const ext = file.name.split(".").pop() || "png";
    if (window.studio) await attachImage(await file.arrayBuffer(), ext);
    else insertAtCursor(`![](${URL.createObjectURL(file)})`);
  }
});

/* ---------------- 拼写检查与侧栏拖拽 ---------------- */

function applySpellcheck() {
  const on = !!getAppearance().spellcheck;
  if (view?.contentDOM) view.contentDOM.spellcheck = on;
  const sv = getSplitView();
  if (sv?.contentDOM) sv.contentDOM.spellcheck = on;
  window.studio?.setSpellcheck?.(on);
}

function bindSidebarSplit() {
  const split = document.getElementById("sidebar-split");
  if (!split || split.dataset.bound) return;
  split.dataset.bound = "1";
  const saved = localStorage.getItem(SIDEBAR_WIDTH_KEY);
  if (saved && /^\d+px$/.test(saved.trim())) {
    document.documentElement.style.setProperty("--sidebar-width", saved.trim());
  }
  split.addEventListener("mousedown", (e) => {
    if (!sidebarVisible()) return;
    e.preventDefault();
    document.body.classList.add("sidebar-dragging");
    const move = (ev) => {
      const w = Math.max(180, Math.min(480, ev.clientX));
      document.documentElement.style.setProperty("--sidebar-width", w + "px");
    };
    const up = () => {
      document.body.classList.remove("sidebar-dragging");
      const width = getComputedStyle(document.documentElement).getPropertyValue("--sidebar-width").trim();
      try {
        localStorage.setItem(SIDEBAR_WIDTH_KEY, width);
      } catch {
        /* 记不住宽度也不影响这次拖动 */
      }
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      window.removeEventListener("blur", up);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
    window.addEventListener("blur", up);
  });
}

/* ---------------- Pandoc 反向导入 & 自定义导出预设弹窗 ---------------- */

function openExportPresetsDialog() {
  showExportPresetsModal({
    openSheet,
    flash,
    runPreset: (id) => doRunExportPreset(id),
    onChanged: () => {
      if (menubar?.isOpen?.() && document.getElementById("menu-pop")?.dataset.menu === "file") {
        menubar.refresh();
      }
    },
  });
}

const pandocImport = createPandocImport({
  state,
  openSheet,
  flash,
  openDiskDoc,
  loadDoc,
  tabs,
  settleCurrentDocument,
  setDirty,
  openExportPresetsModal: openExportPresetsDialog,
});

/* ---------------- 工具栏 / 菜单（命令分发已抽离至 command-runner.js） ---------------- */

const updater = createUpdater({
  openSheet,
  flash,
  settle: async () =>
    (await settleCurrentDocument()) &&
    (await settleSplitDocument()) &&
    (await tabs.settleDirtyUntitledTabs()),
});

const { run, commands, openFolder, copyMarkdownSelection } = createCommandRunner({
  view,
  state,
  shell,
  getSplitView,
  activeDocContext,
  activeView,
  activeState,
  updater,
  flash,
  openSheet,
  newDoc,
  openFile,
  quickOpen,
  save,
  saveSplit: () => splitPane?.saveSplit?.() ?? true,
  settleDirtyUntitledTabs: () => tabs.settleDirtyUntitledTabs(),
  saveAs,
  doExportHtml,
  doExportHtmlBare,
  doExportPdf,
  doExportDocx,
  doExportRtf,
  doExportEpub,
  doExportLatex,
  doExportPng,
  doImportPandoc: (sourcePath = null) => pandocImport.importWithPandocFile(sourcePath),
  doRunExportPreset,
  openExportPresetsModal: openExportPresetsDialog,
  openMenu: (id) => menubar?.open?.(id),
  exportSettings: () => exportSettings(),
  importSettings: () => importSettings(),
  openThemeStore,
  openThemeCustomizer: (opts) => openCustomizerModal(opts),
  openThemeSubmit: (id) => openSubmitThemeModal(id),
  importThemeCss,
  exportThemeCss,
  showLicense,
  requestClose,
  wrap,
  insertLink,
  pickImage,
  uploadDocumentImages,
  cleanUnusedImages,
  pickTableSize,
  insertToc,
  insertFence,
  insertMathBlock,
  insertHr,
  toggleLinePrefix,
  clearFormat,
  setInlineColor: (...args) => formatting.setInlineColor(...args),
  setCallout: (...args) => formatting.setCallout(...args),
  setHeading,
  focusFileSearch,
  openDraftRecoveryModal,
  openVersionHistoryModal,
  showSide,
  setSideView,
  setSidebar,
  sidebarVisible,
  adjustFontSize,
  resetFontSize,
  jumpBack,
  jumpForward,
  handlePastedText,
  insertAtCursor,
  readRecent,
  openRecent,
  toggleReadMode,
  toggleTaskFocusMode,
});

document.querySelectorAll("[data-cmd]").forEach((el) => {
  el.addEventListener("click", () => run(el.dataset.cmd));
});

window.studio?.onCommand(run);
fileIO.bindExternalChange();

/* ---------------- 菜单栏 ---------------- */

const isSourceMode = () => !!view.state.field(sourceModeField, false);

const MENUS = createMenus({
  readRecent,
  sidebarVisible,
  sideView,
  shell,
  isSourceMode,
  state,
  getImageOps: () => imageOps,
  flash,
});

menubar = createMenubar({
  bar: document.getElementById("menubar"),
  pop: document.getElementById("menu-pop"),
  menus: MENUS,
  run: (cmd) => run(cmd),
  backLabel: () => t("menu.back"),
});

// 捕获阶段彻底屏蔽 WebView2/浏览器原生查找快捷键（Ctrl+F / Ctrl+G / F3），
// 无论焦点位于正文、搜索输入框、表格、侧栏或任务专注视图，都统一路由至 Plume 自研搜索。
window.addEventListener(
  "keydown",
  (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();

    if (mod && !e.altKey && !e.shiftKey && key === "f") {
      e.preventDefault();
      e.stopPropagation();
      if (shell.taskFocusMode) {
        const tfInput = document.querySelector(".tf-search-input");
        if (tfInput) {
          tfInput.focus();
          tfInput.select();
        }
        return;
      }
      run("find");
      return;
    }

    if ((mod && !e.altKey && key === "g") || (!mod && !e.altKey && e.key === "F3")) {
      e.preventDefault();
      e.stopPropagation();
      if (!shell.taskFocusMode) run("find");
    }
  },
  true,
);

// 窗口级全局应用快捷键：当焦点在侧栏/标签栏/状态栏或处于阅读模式（编辑区不可聚焦）时，
// 保证应用级命令仍可触发，并拦截 WebView2 原生打印/保存网页/页面缩放。
window.addEventListener("keydown", (e) => {
  if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
  const target = e.target;
  // CodeMirror keymap 仅绑定在 .cm-content 上；必须精准判定 .cm-content，
  // 避免焦点位于搜索面板/表格单元格/块级 widget 时误放行给浏览器原生快捷键。
  const inEditor =
    target instanceof Element && !!target.closest(".cm-content") && !target.closest(".cm-cell-editor");
  const inEditableField =
    !inEditor &&
    target instanceof Element &&
    !!target.closest("input, textarea, select, [contenteditable='true']");
  const mod = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();

  // 编辑器已聚焦且非只读阅读模式时，交给 CodeMirror keymap 自身处理，避免重复触发
  if (inEditor && !shell.readMode) return;

  let cmd = null;
  if (mod && !e.altKey) {
    if (!e.shiftKey) {
      if (key === "s") cmd = "save";
      else if (key === "o") cmd = "open";
      else if (key === "n") cmd = "new";
      else if (key === "p") cmd = "export-pdf";
      else if (key === "," ) cmd = "settings";
      else if (key === "/") cmd = "source-mode";
      else if (key === "=" || key === "+") cmd = "zoom-in";
      else if (key === "-") cmd = "zoom-out";
      else if (key === "0") cmd = "zoom-reset";
      else if (key === "f") cmd = "find";
      else if (key === "h" && !inEditableField && !shell.taskFocusMode) cmd = "replace";
      else if (key === "z" && shell.taskFocusMode && !inEditableField && !shell.readMode) cmd = "undo";
      else if (key === "y" && shell.taskFocusMode && !inEditableField && !shell.readMode) cmd = "redo";
    } else {
      if (key === "s") cmd = "save-as";
      else if (key === "z" && shell.taskFocusMode && !inEditableField && !shell.readMode) cmd = "redo";
      else if (key === "p") cmd = "quick-open";
      else if (key === "e") cmd = "view-files";
      else if (key === "f") cmd = "search-files";
      else if (key === "l") cmd = "toggle-sidebar";
      else if (e.code === "Digit1" || key === "1" || key === "!") cmd = "view-outline";
      else if (e.code === "Digit0" || key === "0" || key === ")") cmd = "zoom-reset";
    }
  } else if (!mod && !e.altKey && !e.shiftKey && !inEditableField) {
    if (e.key === "F1") cmd = "shortcuts";
    else if (e.key === "F8") cmd = "focus";
    else if (e.key === "F9") cmd = "typewriter";
  }

  if (cmd) {
    e.preventDefault();
    e.stopPropagation();
    run(cmd);
  }
});

// 菜单收起后把焦点还给编辑器，和原生菜单一致
document.addEventListener("menubar:closed", () => activeView().focus());
// 语言切换：菜单栏顶栏按钮与打开中的菜单页重读文案（Vue 组件靠响应式自动更新）
document.addEventListener("locale-change", () => menubar.refreshLabels());
document.addEventListener("themes-updated", () => {
  if (menubar?.isOpen?.() && document.getElementById("menu-pop")?.dataset.menu === "theme") {
    menubar.refresh();
  }
});
document.addEventListener("appearance-change", applySpellcheck);
document.getElementById("settings-close")?.addEventListener("click", closeSettings);
document.getElementById("settings")?.addEventListener("mousedown", (e) => {
  if (e.target.id === "settings") closeSettings();
});
bindSidebarSplit();

/* ---------------- 启动 ---------------- */

(async () => {
  await initTheme();
  bindThemeEditorView(view);
  // katex 懒加载就绪后重算装饰：公式从源码占位变成渲染结果（widget 的 eq 含就绪标记）。
  onTexReady(() => {
    view.dispatch({ effects: refreshDecorations.of(null) });
    getSplitView()?.dispatch({ effects: refreshDecorations.of(null) });
  });
  const qs = new URLSearchParams(location.search);

  // 自绘顶栏 + 自绘窗口三键（Tauri 没有 titleBarOverlay，按钮由 TitleBar.vue 绘制）
  if (window.studio) document.body.classList.add("is-desktop");

  if (qs.get("theme")) await applyTheme(qs.get("theme"), { silent: true });
  renderOutline();
  refreshDocTasks();

  // 恢复上次的侧栏状态；URL 里可以直接指定 ?side=files|outline|tags|tasks|none
  const sideParam = qs.get("side");
  let savedSide = "outline";
  try {
    const raw = localStorage.getItem(SIDE_KEY);
    if (raw === "files" || raw === "outline" || raw === "tags" || raw === "tasks") savedSide = raw;
  } catch {
    /* ignore */
  }
  setSideView(
    sideParam === "files" || sideParam === "outline" || sideParam === "tags" || sideParam === "tasks"
      ? sideParam
      : savedSide,
    { persist: !sideParam },
  );
  let savedSideOpen = true;
  try {
    savedSideOpen = localStorage.getItem(SIDE_OPEN_KEY) !== "0";
  } catch {
    /* ignore */
  }
  setSidebar(sideParam ? sideParam !== "none" : savedSideOpen);

  setDirty(false, { preserveDraft: true });
  requestAnimationFrame(() => {
    sidebarMotion = true;
    document.body.classList.add("motion-ready");
  });
  // 初始把光标放在文末，但视图停在顶部：打开文档先看到渲染效果
  view.dispatch({
    selection: { anchor: view.state.doc.length },
    effects: EditorView.scrollIntoView(0, { y: "start" }),
  });

  // 恢复上次会话的标签与活动文档；随后 ?doc / 命令行文件 / 草稿恢复会叠加在其上。
  if (!qs.get("selftest") && window.studio) await restoreSession();

  // ?doc=<绝对路径> 直接打开一篇文档（截图 / 联调用）
  if (qs.get("doc") && window.studio) {
    try {
      const r = await window.studio.readFile(qs.get("doc"));
      openDiskDoc(r);
    } catch {
      /* 路径不对就当没传 */
    }
  }

  // 文件关联「打开方式」/双击文档：冷启动时命令行传入的初始文件，优先于草稿恢复
  const initialFile = window.studio?.takeInitialFile
    ? await window.studio.takeInitialFile()
    : null;
  if (initialFile && window.studio) {
    try {
      const r = await window.studio.readFile(initialFile);
      openDiskDoc(r);
    } catch (err) {
      flash("打开失败：" + (err?.message || err));
    }
  }

  if (!qs.get("selftest") && !qs.get("doc") && !initialFile)
    await offerDraftRecovery();

  if (qs.get("focus")) run("focus");
  if (qs.get("source")) run("source-mode");

  // 调试/截图用：把光标放进某段文字里，验证「光标所在处才显形源码」这类行为。
  // 用 y:'center' 而不是 scrollIntoView:true —— 后者只要「露出一点」就算完成，
  // 想截目标附近的完整版面（比如表格下面的内容）时会停在半截上。
  if (qs.get("at")) {
    const pos = view.state.doc.toString().indexOf(qs.get("at"));
    if (pos >= 0) {
      view.dispatch({
        selection: { anchor: pos },
        effects: EditorView.scrollIntoView(pos, { y: "center" }),
      });
    }
  }

  // 调试/截图用：?sel=<起点>,<终点> 直接把一段选区摆出来。
  // 「选区在代码块里看不见」这类问题只有截图才说得清，光靠断言量不出视觉效果。
  if (qs.get("sel")) {
    const [a, b] = qs
      .get("sel")
      .split(",")
      .map((n) => parseInt(n, 10));
    if (Number.isFinite(a) && Number.isFinite(b)) {
      view.dispatch({
        selection: { anchor: a, head: b },
        effects: EditorView.scrollIntoView(Math.min(a, b), { y: "center" }),
      });
    }
  }

  // ?debug=1 把内部句柄挂到 window，供 scripts/probe.js 之类的外部核查用
  if (qs.get("debug"))
    window.__studio = {
      view,
      run,
      menubar,
      state,
      commands,
      ACCEL,
      detectCode,
      pasteAsCodeBlock,
      handlePastedText,
    };

  // 调试/截图用：展开指定菜单（file/edit/para/format/view/theme/help）
  if (qs.get("menu")) {
    const id = qs.get("menu");
    setTimeout(() => menubar.open(id), 220);
  }

  // 调试/截图用：直接把第一个表格单元格的就地编辑器打开
  if (qs.get("celledit")) {
    const pos = view.state.doc.toString().indexOf("| 能力 |");
    if (pos >= 0) {
      view.dispatch({
        effects: EditorView.scrollIntoView(pos, { y: "center" }),
      });
      // 表格 widget 是异步渲染的，可能还在滚动中就被点到，所以失败就重试
      const tryOpen = (n) => {
        const td = document.querySelector(".cm-table-wrap tbody td");
        if (!td) {
          if (n < 25) setTimeout(() => tryOpen(n + 1), 100);
          return;
        }
        td.dispatchEvent(
          new MouseEvent("mousedown", { bubbles: true, cancelable: true }),
        );
        if (!document.querySelector(".cm-cell-editor") && n < 25)
          setTimeout(() => tryOpen(n + 1), 120);
      };
      setTimeout(() => tryOpen(0), 260);
    }
  }

  // 调试/截图用：把第一个代码块的语言选择弹层打开（弹层只有交互时才出现，截不到）
  if (qs.get("langmenu")) {
    const at = view.state.doc.toString().indexOf("```");
    if (at >= 0)
      view.dispatch({
        effects: EditorView.scrollIntoView(at, { y: "center" }),
      });
    const tryOpen = (n) => {
      const chip = document.querySelector(".cm-fence-chip");
      if (!chip) {
        if (n < 25) setTimeout(() => tryOpen(n + 1), 100);
        return;
      }
      chip.dispatchEvent(
        new MouseEvent("mousedown", { bubbles: true, cancelable: true }),
      );
    };
    setTimeout(() => tryOpen(0), 300);
  }

  if ((import.meta.env.DEV || import.meta.env.VITE_ENABLE_SELFTEST === "true") && qs.get("selftest")) {
    // 打开时是空白文档。自检仍用原来的示例稿，避免每条断言都去找一篇不存在的欢迎页。
    const { WELCOME } = await import("./welcome.js");
    loadDoc(WELCOME, null);
    // 自检自己崩掉时不能一声不响：以前异常会变成一条没人看的 unhandled rejection，
    // 外部只能读到「未完成」，分不清是「还没跑完」还是「跑挂了」。
    try {
      const { runSelfTest } = await import("./selftest.js");
      // openDoc 给自检用：侧栏 / 文件树要基于真实目录才能验证
      await runSelfTest(view, {
        applyTheme,
        // 导出栈懒加载：自检里按需取模块，调用点已改为 await
        exportHtml: async (...a) => (await import("./markdown-export.js")).exportHtml(...a),
        exportHtmlReady: async (...a) => (await import("./markdown-export.js")).exportHtmlReady(...a),
        setDirty,
        writeDraft,
        clearDraft,
        settleCurrentDocument,
        openDoc: loadDoc,
        docPath: () => state.path,
        run,
        // 这两个需要「页面外」的能力（开系统浏览器 / 读剪贴板），自检里没法真按一下，
        // 所以把入口交过去直接调，验的是同一段逻辑
        openLink,
        linkifySelection,
        detectCode,
        pasteAsCodeBlock,
        handlePastedText,
      });
    } catch (e) {
      const box = document.createElement("div");
      box.id = "selftest";
      const h = document.createElement("h3");
      h.textContent = "自检中断：" + ((e && e.message) || e);
      const pre = document.createElement("pre");
      pre.className = "st-extra";
      pre.textContent = String((e && e.stack) || e);
      box.append(h, pre);
      document.body.appendChild(box);
      console.error("[selftest]", e);
    }
  }
})();

/* ---------------- Tauri 原生拖放与窗口关闭 ---------------- */

/** Tauri 的原生拖放给出真实路径（dragDropEnabled 时 HTML5 drop 不触发）。 */
async function handleDroppedPaths(paths) {
  if (!paths || !paths.length) return;
  if (await pandocImport.handleDroppedImportPaths(paths)) return;
  const doc = paths.find((p) => /\.(md|markdown|txt)$/i.test(p));
  if (doc) {
    if (splitStateProxy().path && samePath(doc, splitStateProxy().path)) {
      focusPane("split");
      getSplitView()?.focus();
      return;
    }
    if (!(await settleCurrentDocument())) return;
    try {
      const r = await window.studio.readFile(doc);
      openDiskDoc(r);
    } catch (err) {
      flash("打开失败：" + (err?.message || err));
    }
    return;
  }
  const img = paths.find((p) => /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(p));
  if (img && window.studio) {
    try {
      const bytes = await window.studio.readFileBytes(img);
      await attachImage(bytes.buffer, img.split(".").pop() || "png");
    } catch (err) {
      flash("图片读取失败：" + (err?.message || err));
    }
  }
}
if (window.studio?.onNativeDrop) window.studio.onNativeDrop(handleDroppedPaths);

/** 未保存文档的三态询问（保存/不保存/取消），与设置面板同一视觉。 */
function askUnsaved() {
  return new Promise((resolve) => {
    let settled = false;
    const done = (v) => {
      if (!settled) {
        settled = true;
        resolve(v);
      }
    };
    openSheet(
      t("unsaved.title"),
      (body, close) => {
        const text = document.createElement("p");
        text.className = "settings-note";
        text.textContent = t("unsaved.question");
        const hint = document.createElement("p");
        hint.className = "settings-note";
        hint.textContent = t("unsaved.hint");

        // Typora 式排布：主操作靠左（保存 / 不保存），取消单独靠右。
        const row = document.createElement("div");
        row.className = "ask-actions";
        const main = document.createElement("div");
        main.className = "ask-group";
        const side = document.createElement("div");
        side.className = "ask-group";
        for (const [label, value, kind, group] of [
          [t("unsaved.saveAndClose"), "save", "primary", main],
          [t("unsaved.discard"), "discard", "danger", main],
          [t("unsaved.cancel"), "cancel", "ghost", side],
        ]) {
          const b = document.createElement("button");
          b.type = "button";
          b.className = "btn-" + kind;
          b.textContent = label;
          b.addEventListener("click", () => {
            done(value);
            close();
          });
          group.appendChild(b);
        }
        row.append(main, side);
        body.append(text, hint, row);
      },
      { onClose: () => done("cancel") },
    );
  });
}
window.__plumeUnsaved = askUnsaved;

/** 统一的关闭出口：先处理未保存文档，再真正退出。 */
async function requestClose() {
  if (
    (await settleCurrentDocument()) &&
    (await settleSplitDocument()) &&
    (await tabs.settleDirtyUntitledTabs())
  ) {
    window.studio?.quit();
  }
}
if (window.studio?.onCloseRequested) window.studio.onCloseRequested(requestClose);

// 应用已运行时，再次通过「打开方式」/双击文档：单实例回调把路径转发到这里，在同一窗口打开。
if (window.studio?.onOpenFile) {
  window.studio.onOpenFile(async (path) => {
    if (path) await openTreePath(path);
  });
}

/* ---------------- 暴露给 Vue 外壳的命令 API ---------------- */

// 启动后静默检查一次更新：只在打包后的 Tauri 壳里跑，开发/自检环境不打扰。
// 失败（离线、仓库尚未发版）不提示；发现新版才弹安装面板。
if (isTauri && !import.meta.env.DEV) {
  setTimeout(() => updater.checkForUpdate({ silent: true }), 8000);
}

function focusFileSearch() {
  setSidebar(true);
  setSideView("files");
  requestAnimationFrame(() => {
    const input = document.getElementById("file-search-input");
    if (input) {
      input.focus();
      input.select();
    }
  });
}

async function reloadAllModifiedFiles(paths) {
  await reloadModifiedFiles(paths);
  await reloadSplitIfNeeded(paths);
}

return {
  run,
  flash,
  openPath: openTreePath,
  openFolder,
  settleAllDocuments: async () =>
    (await settleCurrentDocument()) &&
    (await settleSplitDocument()) &&
    (await tabs.settleDirtyUntitledTabs()),
  reloadModifiedFiles: reloadAllModifiedFiles,
  openSearchHit: openSearchedFile,
  openTab,
  closeTab,
  togglePinTab,
  reorderTabs,
  closeOtherTabs,
  closeTabsToRight,
  openSplit,
  closeSplit,
  swapSplit,
  focusPane,
  outlineJump,
  refreshOutline: renderOutline,
  tasks: taskSync,
  selectSide: (v) => {
    if (sidebarVisible() && sideView() === v) return;
    setSideView(v);
    if (!sidebarVisible()) setSidebar(true);
  },
  fileOps: {
    create: createFsEntry,
    rename: renameFsEntry,
    trash: trashFsEntry,
    move: moveFsEntry,
    copyText,
  },
  contextMenu: showContextMenu,
  handleDroppedPaths,
  requestClose,
};
}
