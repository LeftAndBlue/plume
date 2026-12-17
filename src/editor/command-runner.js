import { EditorSelection } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { redo, undo } from "@codemirror/commands";
import { openSearchPanel } from "@codemirror/search";
import { olPrefix, quotePrefix, taskPrefix, ulPrefix } from "./editor-formatting.js";
import { moveLinesVertical, toggleTaskCheckbox } from "./typing-ergonomics.js";
import {
  foldAllHeadings,
  foldCurrentHeading,
  unfoldAllHeadings,
  unfoldCurrentHeading,
} from "./heading-fold.js";
import { refreshDecorations, setSourceMode, sourceModeField } from "./live-preview.js";
import { panguSpacing } from "./extrasText.js";
import { renderSelectionForClipboard, resolveImageForClipboard } from "./clipboard.js";
import { ensureKatex } from "./inline-text.js";
import { renderWeChatHtml } from "./wechat-html.js";
import { shortcutGroups, shortcutNotes } from "./shortcuts.js";
import { THEMES, applyAppearanceCommand, applyTheme, currentThemeId, getAppearance, updateAppearance } from "./theme.js";
import { RECENT_KEY } from "./storage-keys.js";
import { logError } from "./logger.js";
import { openFeedbackModal } from "./feedback.js";
import { setLocale, t } from "../i18n.js";

/**
 * 编辑器命令注册与分发器：统一承接菜单栏、命令面板、快捷键、工具栏与宿主的命令调用。
 */
export function createCommandRunner({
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
  saveSplit = null,
  settleDirtyUntitledTabs = null,
  saveAs,
  doExportHtml,
  doExportHtmlBare,
  doExportPdf,
  doExportDocx,
  doExportRtf,
  doExportEpub,
  doExportLatex,
  doExportPng,
  openMenu,
  exportSettings,
  importSettings,
  openThemeStore,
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
  setInlineColor,
  setCallout,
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
}) {
  async function openFolder() {
    if (!window.studio?.openFolderDialog) return;
    const dir = await window.studio.openFolderDialog();
    if (!dir) return;
    shell.setDir(dir);
    setSideView("files");
    setSidebar(true);
    shell.bumpFileTree();
  }

  /**
   * 复制 / 剪切：写入渲染后 HTML + 渲染后纯文本。
   * 读写都过 state，删完必然一致。
   */
  async function copySelection(cut, targetView = activeView(), targetDir = activeState().dir) {
    const { state: s } = targetView;
    if (s.selection.main.empty) {
      flash("没有选中内容");
      return;
    }
    const { html, plain } = renderSelectionForClipboard(s, targetDir);
    if (!plain && !html) {
      flash("没有选中内容");
      return;
    }
    try {
      if (window.ClipboardItem) {
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/html": new Blob([html], { type: "text/html" }),
            "text/plain": new Blob([plain], { type: "text/plain" }),
          }),
        ]);
      } else {
        await navigator.clipboard.writeText(plain);
      }
    } catch {
      try {
        await navigator.clipboard.writeText(plain);
      } catch {
        flash("无法写入剪贴板");
        return;
      }
    }
    if (cut) {
      targetView.dispatch(
        s.changeByRange((r) => ({
          changes: { from: r.from, to: r.to, insert: "" },
          range: EditorSelection.cursor(r.from),
        })),
      );
    }
    targetView.focus();
  }

  /**
   * 复制为 Markdown 源码（Ctrl+Shift+C）。
   */
  async function copyMarkdownSelection(v) {
    const targetView = v || activeView();
    const s = targetView.state;
    const parts = s.selection.ranges
      .map((r) => s.sliceDoc(r.from, r.to))
      .filter(Boolean);
    if (!parts.length) {
      flash("没有选中内容");
      return false;
    }
    try {
      await navigator.clipboard.writeText(parts.join("\n"));
      flash("已复制为 Markdown");
      return true;
    } catch {
      flash("无法写入剪贴板");
      return false;
    }
  }

  /**
   * 一键复制为公众号 / 飞书 / 邮件富文本 HTML（复用当前主题 CSS 变量生成全内联样式）。
   */
  async function copyAsWeChatHtml(targetView = activeView(), targetDir = activeState().dir) {
    const s = targetView.state;
    const sel = s.selection.main;
    const md = sel.empty ? s.doc.toString() : s.sliceDoc(sel.from, sel.to);
    if (!md.trim()) {
      flash("当前内容为空");
      return false;
    }
    const themeId = currentThemeId();
    const themeMeta = THEMES.find((it) => it.id === themeId);
    await ensureKatex();
    const { html, plain } = await renderWeChatHtml(md, {
      themeId,
      imageResolver: (srcUrl) => resolveImageForClipboard(srcUrl, targetDir),
      headingNumbering: !!getAppearance().headingNumbering,
    });
    try {
      if (window.ClipboardItem) {
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/html": new Blob([html], { type: "text/html" }),
            "text/plain": new Blob([plain], { type: "text/plain" }),
          }),
        ]);
      } else {
        await navigator.clipboard.writeText(html);
      }
      flash(`已复制为公众号 / 富文本样式（${themeMeta?.label || themeId}）`);
      return true;
    } catch {
      try {
        await navigator.clipboard.writeText(html);
        flash(`已复制富文本 HTML（${themeMeta?.label || themeId}）`);
        return true;
      } catch {
        flash("无法写入剪贴板");
        return false;
      }
    }
  }

  /** 结构化快捷键面板：分组标题 + 「键位 / 说明」网格，不再是一长串点号文本 */
  function openShortcuts() {
    openSheet(
      t("menu.shortcuts"),
      (body) => {
        body.classList.add("shortcut-sheet");
        const groups = document.createElement("div");
        groups.className = "shortcut-groups";
        for (const g of shortcutGroups()) {
          const section = document.createElement("section");
          section.className = "shortcut-group";
          const title = document.createElement("h3");
          title.textContent = g.group;
          section.appendChild(title);
          const list = document.createElement("div");
          list.className = "shortcut-list";
          for (const item of g.items) {
            const row = document.createElement("div");
            row.className = "shortcut-row";
            const key = document.createElement("kbd");
            key.className = "shortcut-key";
            key.textContent = item.keys || "";
            const label = document.createElement("span");
            label.className = "shortcut-label";
            label.textContent = item.label;
            row.append(key, label);
            list.appendChild(row);
          }
          section.appendChild(list);
          groups.appendChild(section);
        }
        const notes = document.createElement("section");
        notes.className = "shortcut-notes";
        const noteTitle = document.createElement("h3");
        noteTitle.textContent = t("shortcuts.notes");
        notes.appendChild(noteTitle);
        const noteList = document.createElement("ul");
        for (const text of shortcutNotes()) {
          const li = document.createElement("li");
          li.textContent = text;
          noteList.appendChild(li);
        }
        notes.appendChild(noteList);
        body.append(groups, notes);
      },
      { wide: true },
    );
  }

  /** 桌面端用系统消息框（原生），浏览器里退化成 alert */
  async function showInfo(payload) {
    if (window.studio?.showInfo) {
      await window.studio.showInfo(payload);
      return;
    }
    alert(`${payload.message}\n\n${payload.detail || ""}`);
  }

  const commands = {
    new: newDoc,
    open: openFile,
    "open-folder": openFolder,
    "quick-open": quickOpen,
    save: () => activeDocContext().save(),
    "save-as": saveAs,
    "export-html": doExportHtml,
    "export-html-bare": doExportHtmlBare,
    "export-pdf": doExportPdf,
    "export-docx": doExportDocx,
    "export-rtf": doExportRtf,
    "export-epub": doExportEpub,
    "export-latex": doExportLatex,
    "export-png": doExportPng,
    "export-settings": () => exportSettings?.(),
    "import-settings": () => importSettings?.(),
    "clear-recent": () => {
      try {
        localStorage.removeItem(RECENT_KEY);
      } catch {
        /* ignore */
      }
      flash("最近打开已清空");
    },
    settings: () => openMenu?.("theme"),
    "theme-store": openThemeStore,
    license: showLicense,
    "close-window": () => requestClose(),
    bold: () => wrap("**"),
    italic: () => wrap("*"),
    strike: () => wrap("~~"),
    highlight: () => wrap("=="),
    code: () => wrap("`"),
    link: () => insertLink(),
    image: pickImage,
    "upload-document-images": uploadDocumentImages,
    "clean-unused-images": () => cleanUnusedImages?.(),
    "image-settings": () => openMenu?.("image"),
    table: pickTableSize,
    toc: () => insertToc(),
    fence: () => insertFence(),
    math: () => insertMathBlock(),
    hr: () => insertHr(),
    quote: () => toggleLinePrefix(quotePrefix),
    ul: () => toggleLinePrefix(ulPrefix),
    ol: () => toggleLinePrefix(olPrefix),
    task: () => toggleLinePrefix(taskPrefix),
    "toggle-task": () => {
      if (!toggleTaskCheckbox(activeView())) toggleLinePrefix(taskPrefix);
    },
    "move-line-up": () => moveLinesVertical(activeView(), -1),
    "move-line-down": () => moveLinesVertical(activeView(), 1),
    "clear-format": () => clearFormat(),
    "format-spacing": () => {
      const av = activeView();
      const orig = av.state.doc.toString();
      const next = panguSpacing(orig);
      if (next === orig) {
        flash("中英文间距已规范");
        return;
      }
      const head = Math.min(av.state.selection.main.head, next.length);
      av.dispatch({
        changes: { from: 0, to: orig.length, insert: next },
        selection: { anchor: head },
      });
      flash("已为中英文混排补齐空格");
      av.focus();
    },
    undo: () => undo(activeView()),
    redo: () => redo(activeView()),
    "select-all": () => {
      const av = activeView();
      av.dispatch({ selection: { anchor: 0, head: av.state.doc.length } });
      av.focus();
    },
    find: () => {
      const av = activeView();
      openSearchPanel(av);
      av.focus();
    },
    "search-files": () => focusFileSearch(),
    "draft-recovery": () => openDraftRecoveryModal(),
    "version-history": () => openVersionHistoryModal?.(),
    "fold-heading": () => {
      if (!foldCurrentHeading(activeView())) flash("当前位置不在可折叠的 H1–H3 章节内");
    },
    "unfold-heading": () => unfoldCurrentHeading(activeView()),
    "fold-all-headings": () => foldAllHeadings(activeView()),
    "unfold-all-headings": () => unfoldAllHeadings(activeView()),
    "view-files": () => showSide("files"),
    "view-outline": () => showSide("outline"),
    "view-tags": () => showSide("tags"),
    "toggle-sidebar": () => setSidebar(!sidebarVisible()),
    // 标签栏显隐：状态栏 / 视图菜单是唯一入口；偏好由 store 持久化
    "toggle-tabs": () => shell.toggleTabsVisible(),
    "source-mode": () => {
      const on = !view.state.field(sourceModeField, false);
      const primaryAnchor = view.lineBlockAtHeight(view.scrollDOM.scrollTop).from;
      const sv = getSplitView();
      const splitAnchor = sv ? sv.lineBlockAtHeight(sv.scrollDOM.scrollTop).from : 0;
      document.body.classList.toggle("source-mode", on);
      const toggleViewSource = (target, anchorPos) => {
        if (!target) return;
        target.dispatch({
          effects: [
            setSourceMode.of(on),
            refreshDecorations.of(null),
            EditorView.scrollIntoView(anchorPos, { y: "start", yMargin: 0 }),
          ],
        });
        if (typeof requestAnimationFrame === "function") {
          requestAnimationFrame(() => {
            if (!target.dom?.isConnected) return;
            const pos = Math.min(anchorPos, target.state.doc.length);
            target.dispatch({
              effects: EditorView.scrollIntoView(pos, { y: "start", yMargin: 0 }),
            });
          });
        }
      };
      toggleViewSource(view, primaryAnchor);
      toggleViewSource(sv, splitAnchor);
      shell.setSourceMode(on);
      flash(on ? "源代码模式：开" : "源代码模式：关");
      activeView().contentDOM.focus({ preventScroll: true });
    },
    "read-mode": () => toggleReadMode?.(),
    focus: () => {
      const on = document.body.classList.toggle("focus-mode");
      shell.setFocusMode(on);
      view.dispatch({ effects: refreshDecorations.of(null) });
      getSplitView()?.dispatch({ effects: refreshDecorations.of(null) });
      flash(on ? "专注模式：开" : "专注模式：关");
    },
    typewriter: () => {
      state.typewriter = !state.typewriter;
      flash(state.typewriter ? "打字机模式：开" : "打字机模式：关");
    },
    h1: () => setHeading(1),
    h2: () => setHeading(2),
    h3: () => setHeading(3),
    h4: () => setHeading(4),
    h5: () => setHeading(5),
    h6: () => setHeading(6),
    p: () => setHeading(0),
    copy: () => copySelection(false),
    "copy-markdown": () => copyMarkdownSelection(activeView()),
    "copy-wechat": () => copyAsWeChatHtml(),
    "zoom-in": () => adjustFontSize(1),
    "zoom-out": () => adjustFontSize(-1),
    "zoom-reset": () => resetFontSize(),
    "jump-back": () => jumpBack(),
    "jump-forward": () => jumpForward(),
    cut: () => copySelection(true),
    paste: async () => {
      const av = activeView();
      try {
        const text = await navigator.clipboard.readText();
        if (!handlePastedText(text, av)) insertAtCursor(text, undefined, av);
      } catch {
        flash("无法读取剪贴板");
      }
    },
    "paste-plain": async () => {
      const av = activeView();
      try {
        const text = await navigator.clipboard.readText();
        insertAtCursor(text, undefined, av);
      } catch {
        flash("无法读取剪贴板");
      }
    },
    "save-then-close": async () => {
      if (state.dirty || state.path) {
        const okPrimary = await save();
        if (!okPrimary) return;
      }
      if (typeof getSplitView === "function" && getSplitView() && typeof saveSplit === "function") {
        const okSplit = await saveSplit();
        if (!okSplit) return;
      }
      if (typeof settleDirtyUntitledTabs === "function") {
        const okUntitled = await settleDirtyUntitledTabs();
        if (!okUntitled) return;
      }
      window.studio?.quit?.();
    },
    "theme-folder": async () => {
      const ok = await window.studio?.openThemeFolder?.();
      if (ok === false) flash("无法打开主题目录");
    },
    "open-logs": async () => {
      if (!window.studio?.openLogFolder) {
        flash("浏览器模式下日志保存在内存，可在控制台执行 window.__plumeLogs() 查看");
        return;
      }
      const ok = await window.studio.openLogFolder();
      if (ok === false) flash("无法打开日志目录");
    },
    feedback: () =>
      openFeedbackModal({
        openSheet,
        flash,
        openLogs: () => commands["open-logs"](),
      }),
    shortcuts: openShortcuts,
    "check-update": () => updater.checkForUpdate(),
    about: async () => {
      const info = (await window.studio?.info?.()) || {};
      showInfo({
        icon: true,
        title: "关于 Plume",
        message: `Plume ${info.version || "0.5.0"}`,
        detail:
          "Tauri + Rust + Vue + CodeMirror 6 的所见即所得 Markdown 编辑器。\n" +
          "编辑器内核是 CodeMirror 6，文件服务与目录监听由 Rust 提供。\n\n" +
          `平台 ${info.platform || "windows"} · Tauri ${info.tauri || "2"}\n\n` +
          "非商业使用许可 · 个人/非营利免费，商业使用需另行授权（见 LICENSE）",
      });
    },
  };

  const EDIT_ONLY_COMMANDS = new Set([
    "bold", "italic", "strike", "highlight", "code", "link", "image",
    "upload-document-images", "table", "toc", "fence", "math", "hr",
    "quote", "ul", "ol", "task", "toggle-task", "move-line-up", "move-line-down",
    "clear-format", "format-spacing",
    "undo", "redo", "h1", "h2", "h3", "h4", "h5", "h6", "p",
    "cut", "paste", "paste-plain",
  ]);

  function run(cmd) {
    if (!cmd) return;
    const isEditPrefix =
      cmd === "clear-color" ||
      cmd.startsWith("text-color:") ||
      cmd.startsWith("bg-color:") ||
      cmd.startsWith("callout:");
    if ((EDIT_ONLY_COMMANDS.has(cmd) || isEditPrefix) && activeView()?.state?.readOnly) {
      flash("当前处于阅读模式（只读）");
      return;
    }
    if (cmd === "clear-color") {
      setInlineColor?.("", "color");
      return;
    }
    if (cmd.startsWith("text-color:")) {
      setInlineColor?.(cmd.slice("text-color:".length), "color");
      return;
    }
    if (cmd.startsWith("bg-color:")) {
      setInlineColor?.(cmd.slice("bg-color:".length), "background-color");
      return;
    }
    if (cmd.startsWith("callout:")) {
      setCallout?.(cmd.slice("callout:".length));
      return;
    }
    if (cmd.startsWith("theme:")) {
      applyTheme(cmd.slice(6));
      return;
    }
    if (cmd.startsWith("appearance:")) {
      applyAppearanceCommand(cmd.slice("appearance:".length));
      return;
    }
    if (cmd.startsWith("export-template:")) {
      const tpl = cmd.slice("export-template:".length);
      updateAppearance({ exportTemplate: tpl });
      flash(`导出模板：${t("settings.exportTemplate." + tpl)}`);
      return;
    }
    if (cmd.startsWith("locale:")) {
      setLocale(cmd.slice("locale:".length));
      return;
    }
    if (cmd.startsWith("recent:")) {
      openRecent(readRecent()[Number(cmd.slice(7))]);
      return;
    }
    const fn = commands[cmd];
    if (!fn) return;
    try {
      const result = fn();
      if (result && typeof result.catch === "function") {
        result.catch((err) => {
          logError(`command:${cmd}`, err);
          flash("操作失败：" + (err?.message || err));
        });
      }
    } catch (err) {
      logError(`command:${cmd}`, err);
      flash("操作失败：" + (err?.message || err));
    }
  }

  return {
    run,
    commands,
    openFolder,
    copySelection,
    copyMarkdownSelection,
    copyAsWeChatHtml,
    openShortcuts,
    showInfo,
  };
}
