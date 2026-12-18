/**
 * 磁盘文件读写、自动保存、最近打开与外部修改冲突处理（从 runtime.js 抽离）。
 */
import { EditorState, Transaction } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { history } from '@codemirror/commands';
import { Language, ensureSyntaxTree, unfoldEffect } from '@codemirror/language';
import { createMarkdownExtension } from './editor-setup.js';
import { refreshDecorations, setSourceMode } from './live-preview.js';
import { setDocBaseEffect, setEditingImage } from './widgets.js';
import { clearTableSelection } from './table-selection.js';
import { detectDocFormat, serializeForDisk, withTrailingBlank } from './doc-format.js';
import { normalizeMarkdownText } from './rich-doc.js';
import { removeDraftEntry } from './draft-recovery.js';
import { RECENT_KEY } from './storage-keys.js';
import { docBaseUrl } from '../platform/studio.js';

/**
 * 隔离 EditorState 中 CodeMirror Language.state 的 context.skipped 数组引用：
 * @codemirror/language 的 ParseContext.changes 在 skipped 为空时直接传递原数组引用，
 * 多标签共享 EditorState 缓存且异步加载 StreamLanguage 触发 skipUntilInView 时会互相污染。
 */
export function detachLanguageSkipped(editorState) {
  const cx = editorState?.field?.(Language.state, false)?.context;
  if (!cx || !Array.isArray(cx.skipped)) return;
  const docLen = editorState.doc?.length ?? 0;
  cx.skipped = cx.skipped.filter(
    (r) =>
      r &&
      typeof r.from === 'number' &&
      typeof r.to === 'number' &&
      r.from >= 0 &&
      r.to <= docLen &&
      r.from < r.to,
  );
}

export function createFileIO({
  state,
  view,
  shell,
  historySlot,
  languageSlot = null,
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
  openSheet,
  flash,
  onDocLoaded,
}) {
  let autosaveTimer = null;
  let handlingExternalChange = false;

  function browserDownload(name, content, mime) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([content], { type: mime }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function readRecent() {
    try {
      const list = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
      return Array.isArray(list) ? list.filter((p) => typeof p === 'string') : [];
    } catch {
      return [];
    }
  }

  function rememberRecent(p) {
    const list = [p, ...readRecent().filter((item) => !samePath(item, p))].slice(0, 8);
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(list));
    } catch {
      /* 隐私模式写不进去就只在这一次会话里记住 */
    }
  }

  function loadDoc(
    content,
    pathOrName,
    {
      keepHistory = false,
      snapshotOld = true,
      preserveDraft = false,
      untitledTab = null,
      restoreScroll = true,
    } = {},
  ) {
    clearTimeout(autosaveTimer);
    Object.assign(state, detectDocFormat(content));
    shell.setWordGoal(getWordGoal(typeof pathOrName === 'string' && !untitledTab ? pathOrName : null));
    state.encoding = 'utf-8';
    const text = withTrailingBlank(normalizeMarkdownText(content));
    const oldTabKey = state.path || state.untitledId || null;
    if (!keepHistory && snapshotOld) tabs.snapshotDocumentTab(oldTabKey);
    const isFullPath = !untitledTab && !!pathOrName && /[\\/]/.test(pathOrName);
    const previousTab = untitledTab
      ? (untitledTab.editorState ? untitledTab : null)
      : (!keepHistory && isFullPath ? tabs.findCachedTab(pathOrName, text) : null);
    const nextTabKey = isFullPath ? pathOrName : (untitledTab ? untitledTab.path : null);
    cancelCellEditor();
    state.path = isFullPath ? pathOrName : null;
    state.dir = isFullPath ? pathOrName.replace(/[\\/][^\\/]*$/, '') : null;
    state.untitledId = untitledTab ? untitledTab.path : null;
    state.untitledTitle = untitledTab ? (untitledTab.title || '未命名.md') : '';
    window.studio?.watchDocument?.(state.path);
    if (isFullPath) rememberRecent(pathOrName);
    forgetMissingPastes(text);
    const nextBase = window.studio && isFullPath ? docBaseUrl(state.dir) : null;
    setDocBase(nextBase);

    const resetScrollTop = () => {
      if (view.scrollDOM) {
        view.scrollDOM.scrollTop = 0;
        view.scrollDOM.scrollLeft = 0;
      }
    };
    const scheduleClearPendingRestore = (key) => {
      if (!key || typeof tabs.markScrollRestorePending !== 'function') return;
      tabs.markScrollRestorePending(key);
      const finish = () => tabs.clearScrollRestorePending?.(key);
      if (typeof view.requestMeasure === 'function') {
        view.requestMeasure({
          read: () => null,
          write: () => {
            if (typeof requestAnimationFrame === 'function') requestAnimationFrame(finish);
            else finish();
          },
        });
      } else if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(finish);
      } else {
        finish();
      }
    };

    if (previousTab) {
      detachLanguageSkipped(previousTab.editorState);
      const roExts = shell.readMode ? [EditorState.readOnly.of(true), EditorView.editable.of(false)] : [];
      const savedSnap = restoreScroll ? (previousTab.scrollSnapshot || null) : null;
      // 切状态前归零共享滚动容器：避免 CM6 setState 重建 HeightOracle 后把旧文档残留 scrollTop
      // 当成新文档偏移，在 measure() 阶段持续向下漂移并触发 isScrolledToBottom 锁死在文末。
      resetScrollTop();
      view.setState(previousTab.editorState);
      const effects = [
        setDocBaseEffect.of(nextBase),
        setSourceMode.of(!!shell.sourceMode),
        ...(readOnlySlot ? [readOnlySlot.reconfigure(roExts)] : []),
        refreshDecorations.of(null),
        ...(savedSnap ? [savedSnap] : []),
      ];
      view.dispatch({ effects });
      if (savedSnap) scheduleClearPendingRestore(nextTabKey);
      else tabs.clearScrollRestorePending?.();
    } else if (keepHistory) {
      detachLanguageSkipped(view.state);
      tabs.clearScrollRestorePending?.();
      const changes =
        text !== view.state.doc.toString()
          ? { from: 0, to: view.state.doc.length, insert: text }
          : undefined;
      view.dispatch({
        ...(changes ? { changes } : {}),
        selection: { anchor: 0 },
        effects: setDocBaseEffect.of(nextBase),
        scrollIntoView: true,
      });
    } else {
      const savedSnap =
        restoreScroll && isFullPath && typeof tabs.findTabScrollSnapshot === 'function'
          ? tabs.findTabScrollSnapshot(pathOrName)
          : null;
      const snapHead = savedSnap?.value?.range?.head;
      const canUseSavedSnap = !!savedSnap && (typeof snapHead !== 'number' || snapHead <= text.length);
      resetScrollTop();
      detachLanguageSkipped(view.state);
      view.dispatch({
        effects: [
          historySlot.reconfigure([]),
          ...(languageSlot ? [languageSlot.reconfigure([])] : []),
        ],
      });
      const effects = [
        historySlot.reconfigure(history()),
        ...(languageSlot ? [languageSlot.reconfigure(createMarkdownExtension())] : []),
        setDocBaseEffect.of(nextBase),
        ...(canUseSavedSnap ? [savedSnap] : []),
      ];
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: text },
        selection: { anchor: 0 },
        ...(canUseSavedSnap ? {} : { scrollIntoView: true }),
        effects,
        annotations: Transaction.addToHistory.of(false),
      });
      if (canUseSavedSnap) scheduleClearPendingRestore(nextTabKey);
      else tabs.clearScrollRestorePending?.();
    }
    setDirty(untitledTab ? !!untitledTab.dirty : false, { preserveDraft: preserveDraft || !!untitledTab });
    if (isFullPath) {
      if (keepHistory) tabs.replaceTabPath(oldTabKey, pathOrName);
      else tabs.snapshotDocumentTab(pathOrName, { captureScroll: false });
    } else if (untitledTab) {
      tabs.snapshotDocumentTab(untitledTab.path, { captureScroll: false });
    }
    tabs.syncTabs();
    updateStatus('');
    renderOutline();
    if (sidebarVisible() && sideView() === 'files') shell.bumpFileTree();
    if (typeof onDocLoaded === 'function') onDocLoaded(state.path);
  }

  function openDiskDoc(r, opts) {
    loadDoc(r.content, r.path, opts);
    state.encoding = String(r.encoding || 'utf-8').toLowerCase();
    updateStatus('');
    if (state.encoding !== 'utf-8') {
      flash(`已按 ${state.encoding.toUpperCase()} 编码打开，保存时保持原编码`);
    }
  }

  async function openFile() {
    if (!(await settleCurrentDocument())) return;
    if (window.studio) {
      const r = await window.studio.openDialog();
      if (r) openDiskDoc(r);
    } else {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.md,.markdown,.txt,text/markdown,text/plain';
      input.onchange = async () => {
        const f = input.files[0];
        if (!f) return;
        loadDoc(await f.text(), f.name);
      };
      input.click();
    }
  }

  async function openRecent(p) {
    if (!p || !window.studio?.readFile || !(await settleCurrentDocument())) return;
    try {
      const r = await window.studio.readFile(p);
      openDiskDoc(r);
    } catch {
      const list = readRecent().filter((item) => !samePath(item, p));
      try {
        localStorage.setItem(RECENT_KEY, JSON.stringify(list));
      } catch {
        /* ignore */
      }
      flash('打不开这个文件，已从最近列表移除');
    }
  }

  function scheduleAutosave() {
    if (!state.autosave || !state.path || !window.studio) return;
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(async () => {
      if (!state.dirty || !state.path) return;
      const targetPath = state.path;
      const content = view.state.doc.toString();
      try {
        await window.studio.saveFile(targetPath, serializeForDisk(content, state), state.encoding);
        if (state.path === targetPath && view.state.doc.toString() === content) {
          setDirty(false);
          flash('已自动保存');
        } else {
          setDirty(true);
          scheduleAutosave();
        }
      } catch (e) {
        writeDraft();
        shell.setSaveError(String(e?.message || e));
        flash('自动保存失败，草稿已保留');
      }
    }, 1200);
  }

  async function saveAs() {
    const content = view.state.doc.toString();
    const oldDraftKey = state.path || state.untitledId || null;
    if (!window.studio) {
      browserDownload(state.untitledTitle || '未命名.md', serializeForDisk(content, state), 'text/markdown');
      setDirty(false);
      return true;
    }
    const p = await window.studio.saveAsDialog(
      serializeForDisk(content, state),
      state.path || state.untitledTitle || undefined,
    );
    if (!p) return false;
    const settled = await settlePastedImages(content, p);
    if (settled !== content) await window.studio.saveFile(p, serializeForDisk(settled, state), 'utf-8');
    const { eol, bom } = state;
    removeDraftEntry(oldDraftKey);
    loadDoc(settled, p, { keepHistory: true });
    state.eol = eol;
    state.bom = bom;
    updateStatus('');
    flash('已另存为 ' + p.split(/[\\/]/).pop());
    return true;
  }

  async function save() {
    let content = view.state.doc.toString();
    if (!window.studio) {
      const name = state.path || '未命名.md';
      browserDownload(name, serializeForDisk(content, state), 'text/markdown');
      setDirty(false);
      return true;
    }
    if (state.path) {
      const targetPath = state.path;
      const beforeSettle = content;
      content = await settlePastedImages(content, targetPath);
      // 仅当 settlePastedImages 确实改写了图片引用，且异步等待期间用户未编辑/未切文档时回写编辑器，
      // 避免拿旧快照覆盖用户正在输入的新内容。
      if (content !== beforeSettle) {
        if (state.path === targetPath && view.state.doc.toString() === beforeSettle) {
          view.dispatch({
            changes: { from: 0, to: view.state.doc.length, insert: content },
          });
        }
        forgetMissingPastes(content);
      }
      try {
        await window.studio.saveFile(targetPath, serializeForDisk(content, state), state.encoding);
      } catch (err) {
        shell.setSaveError(String(err?.message || err));
        throw err;
      }
      if (state.path === targetPath && view.state.doc.toString() === content) {
        setDirty(false);
        flash('已保存 ' + targetPath.split(/[\\/]/).pop());
      } else {
        setDirty(true);
        scheduleAutosave();
        flash('已保存旧快照，较新的修改仍待保存');
      }
      return true;
    }
    return saveAs();
  }

  async function newDoc() {
    // 当前若是已落盘的脏文件先确认保存；若本身是未命名标签则保留在内存里继续开新标签。
    if (state.path && !(await settleCurrentDocument())) return;
    const tab = tabs.createUntitledTab();
    loadDoc('', tab.path, { untitledTab: tab });
    view.focus();
  }

  function askExternalConflict() {
    return new Promise((resolve) => {
      let settled = false;
      const done = (v) => {
        if (!settled) {
          settled = true;
          resolve(v);
        }
      };
      openSheet(
        '文件已在其他程序中修改',
        (body, close) => {
          const text = document.createElement('p');
          text.className = 'settings-note';
          text.textContent = '磁盘上的内容与当前编辑不一致，如何处理？';
          const hint = document.createElement('p');
          hint.className = 'settings-note';
          hint.textContent =
            '「保留我的编辑」继续当前内容，保存时会覆盖磁盘版本；' +
            '「载入磁盘版本」放弃当前未保存的修改；「取消」暂不处理，继续编辑。';
          const row = document.createElement('div');
          row.className = 'ask-actions';
          const main = document.createElement('div');
          main.className = 'ask-group';
          const side = document.createElement('div');
          side.className = 'ask-group';
          for (const [label, value, kind, group] of [
            ['保留我的编辑', 'keep', 'primary', main],
            ['载入磁盘版本', 'load', 'danger', main],
            ['取消', 'cancel', 'ghost', side],
          ]) {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'btn-' + kind;
            b.textContent = label;
            b.addEventListener('click', () => {
              done(value);
              close();
            });
            group.appendChild(b);
          }
          row.append(main, side);
          body.append(text, hint, row);
        },
        { onClose: () => done('cancel') },
      );
    });
  }

  let pendingFocusRefresh = false;
  let pendingExternalFile = null;

  function refreshAfterExternalReload() {
    if (!view || !view.dom?.isConnected) return;
    // 尽量同步补齐语法树，再强制重算块级/行内装饰与布局测量，避免后台重载后样式错乱
    try {
      ensureSyntaxTree(view.state, Math.min(view.state.doc.length, 200000), 120);
    } catch {
      /* ignore */
    }
    view.dispatch({ effects: refreshDecorations.of(null) });
    view.requestMeasure();
  }

  function reloadFromDisk(content, encoding) {
    Object.assign(state, detectDocFormat(content));
    state.encoding = String(encoding || 'utf-8').toLowerCase();
    const text = withTrailingBlank(normalizeMarkdownText(content));
    const sel = view.state.selection.main;
    const prevLen = view.state.doc.length;
    cancelCellEditor();
    clearTableSelection();
    detachLanguageSkipped(view.state);
    view.dispatch({
      changes: { from: 0, to: prevLen, insert: text },
      selection: {
        anchor: Math.min(sel.anchor, text.length),
        head: Math.min(sel.head, text.length),
      },
      effects: [
        setEditingImage.of(null),
        unfoldEffect.of({ from: 0, to: prevLen }),
        refreshDecorations.of(null),
      ],
      scrollIntoView: true,
    });
    forgetMissingPastes(text);
    setDirty(false);
    tabs.snapshotDocumentTab(state.path);
    updateStatus('');
    renderOutline();
    if (typeof document !== 'undefined' && (!document.hasFocus() || document.hidden)) {
      pendingFocusRefresh = true;
    }
    requestAnimationFrame(refreshAfterExternalReload);
  }

  function bindExternalChange() {
    if (typeof window !== 'undefined') {
      const onResume = () => {
        if (!pendingFocusRefresh) return;
        pendingFocusRefresh = false;
        requestAnimationFrame(refreshAfterExternalReload);
      };
      window.addEventListener('focus', onResume);
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) onResume();
      });
    }

    const handleFileChange = async (file) => {
      if (!samePath(file, state.path)) return;
      if (handlingExternalChange) {
        // Cursor 连续快速写入（如流式改写 + 格式化保存）时记住最后一次，不丢最终版本
        pendingExternalFile = file;
        return;
      }
      handlingExternalChange = true;
      try {
        const r = await window.studio.readFile(file);
        if (withTrailingBlank(normalizeMarkdownText(r.content)) === view.state.doc.toString()) return;
        if (state.dirty) {
          const choice = await askExternalConflict();
          if (choice === 'keep') {
            setDirty(true);
            flash('已保留当前编辑，保存时将覆盖磁盘版本');
            return;
          }
          if (choice !== 'load') return;
        }
        reloadFromDisk(r.content, r.encoding);
        flash('已载入磁盘上的最新版本');
      } catch (err) {
        flash('无法读取外部修改：' + (err?.message || err));
      } finally {
        handlingExternalChange = false;
        if (pendingExternalFile) {
          const next = pendingExternalFile;
          pendingExternalFile = null;
          if (samePath(next, state.path)) handleFileChange(next);
        }
      }
    };

    window.studio?.onExternalChange?.(handleFileChange);
  }

  async function reloadModifiedFiles(paths) {
    if (!Array.isArray(paths) || !paths.length || !state.path || !window.studio?.readFile) return;
    const curNorm = String(state.path).replace(/\\/g, '/').toLowerCase();
    const hit = paths.some((p) => String(p).replace(/\\/g, '/').toLowerCase() === curNorm);
    if (hit && !state.dirty) {
      const targetPath = state.path;
      try {
        const doc = await window.studio.readFile(targetPath);
        if (doc && typeof doc.content === 'string' && samePath(state.path, targetPath) && !state.dirty) {
          loadDoc(doc.content, targetPath, { keepHistory: true });
          state.encoding = String(doc.encoding || 'utf-8').toLowerCase();
          setDirty(false);
          updateStatus('');
        }
      } catch {
        /* ignore */
      }
    }
  }

  return {
    browserDownload,
    readRecent,
    rememberRecent,
    loadDoc,
    openDiskDoc,
    openFile,
    openRecent,
    save,
    saveAs,
    newDoc,
    scheduleAutosave,
    reloadFromDisk,
    bindExternalChange,
    reloadModifiedFiles,
  };
}
