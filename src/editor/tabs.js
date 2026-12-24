/**
 * 多标签页状态与会话恢复管理（从 runtime.js 抽离）。
 * 约束：EditorState 永远留在此处普通数组里，不进入 Pinia 响应式系统。
 */
import { SESSION_KEY } from './storage-keys.js';
import { detachLanguageSkipped } from './file-io.js';

export function isUntitledTabKey(path) {
  return /^untitled:\/\//i.test(String(path || ''));
}

export function createTabsManager({
  state,
  view,
  shell,
  samePath,
  settleCurrentDocument,
  openDiskDoc,
  loadDoc,
  flash,
  tabsEnabled = true,
  storage = typeof localStorage !== 'undefined' ? localStorage : null,
  getStudio = () => (typeof window !== 'undefined' ? window.studio : null),
  getSplitPath = () => null,
  onBeforeCloseSplit = async () => true,
  onPromoteSplit = null,
  onFocusPane = null,
  onRestoreSplit = null,
}) {
  /** @type {Array<{ path: string, editorState: any, scrollSnapshot?: any, untitled?: boolean, title?: string, dirty?: boolean, lastUsed?: number }>} */
  const documentTabs = [];
  const MAX_CACHED_TAB_STATES = 8;
  let tabTouchSeq = 0;
  let openSeq = 0;
  let untitledSeq = 0;
  let pendingScrollRestoreKey = null;

  const activeKey = () => state.path || state.untitledId || null;

  function captureScrollSnapshot() {
    if (typeof view?.scrollSnapshot !== 'function') return null;
    try {
      return view.scrollSnapshot();
    } catch {
      return null;
    }
  }

  function markScrollRestorePending(key) {
    pendingScrollRestoreKey = key || null;
  }

  function clearScrollRestorePending(key = null) {
    if (!key || (pendingScrollRestoreKey && samePath(pendingScrollRestoreKey, key))) {
      pendingScrollRestoreKey = null;
    }
  }

  function pruneTabStates() {
    const curKey = activeKey();
    const cached = documentTabs.filter(
      (t) =>
        !t.untitled &&
        t.editorState &&
        !samePath(t.path, curKey) &&
        !(getSplitPath?.() && samePath(t.path, getSplitPath())),
    );
    const totalCached = documentTabs.filter((t) => !t.untitled && t.editorState).length;
    if (totalCached <= MAX_CACHED_TAB_STATES) return;
    cached.sort((a, b) => (a.lastUsed || 0) - (b.lastUsed || 0));
    let toDrop = totalCached - MAX_CACHED_TAB_STATES;
    for (const tab of cached) {
      if (toDrop <= 0) break;
      tab.editorState = null;
      toDrop--;
    }
  }

  function persistSession() {
    const studio = getStudio();
    if (!tabsEnabled || !studio || !storage) return;
    try {
      const tabs = documentTabs
        .filter((t) => !t.untitled && !isUntitledTabKey(t.path))
        .map((t) => t.path)
        .filter(Boolean);
      const pinned = documentTabs
        .filter((t) => t.pinned && !t.untitled && !isUntitledTabKey(t.path))
        .map((t) => t.path)
        .filter(Boolean);
      const split = getSplitPath?.() || null;
      const activeDisk = state.path && !isUntitledTabKey(state.path) ? state.path : null;
      if (!tabs.length && !activeDisk && !split) {
        storage.removeItem(SESSION_KEY);
        return;
      }
      storage.setItem(
        SESSION_KEY,
        JSON.stringify({ tabs, pinned, active: activeDisk, split, updatedAt: Date.now() }),
      );
    } catch {
      /* 存储不可用时退化为不恢复会话 */
    }
  }

  function syncTabs() {
    const curKey = activeKey();
    const splitPath = getSplitPath?.() || null;
    shell.syncTabs(
      documentTabs.map((tab) => {
        const base = {
          path: tab.path,
          active: samePath(tab.path, curKey),
          split: !!splitPath && samePath(tab.path, splitPath),
        };
        if (tab.pinned) base.pinned = true;
        if (tab.untitled) {
          base.untitled = true;
          base.title = tab.title || '未命名.md';
          base.dirty = samePath(tab.path, curKey) ? !!state.dirty : !!tab.dirty;
        }
        return base;
      }),
    );
    persistSession();
  }

  function createUntitledTab() {
    const usedTitles = new Set(documentTabs.filter((t) => t.untitled).map((t) => t.title));
    let title = '未命名.md';
    let n = 2;
    while (usedTitles.has(title)) {
      title = `未命名 ${n++}.md`;
    }
    const tab = {
      path: `untitled://${++untitledSeq}`,
      untitled: true,
      title,
      editorState: null,
      dirty: false,
      lastUsed: ++tabTouchSeq,
    };
    if (tabsEnabled) documentTabs.push(tab);
    return tab;
  }

  async function restoreSession() {
    if (!storage) return;
    let session = null;
    try {
      session = JSON.parse(storage.getItem(SESSION_KEY) || 'null');
    } catch {
      return;
    }
    if (!session || !Array.isArray(session.tabs)) return;
    const paths = session.tabs.filter((p) => typeof p === 'string' && p && !isUntitledTabKey(p));
    const pinnedList = Array.isArray(session.pinned)
      ? session.pinned.filter((p) => typeof p === 'string' && p && !isUntitledTabKey(p))
      : [];
    const active = typeof session.active === 'string' && !isUntitledTabKey(session.active) ? session.active : null;
    const split = typeof session.split === 'string' && session.split && !isUntitledTabKey(session.split) ? session.split : null;
    for (const p of paths) {
      if (!documentTabs.some((t) => samePath(t.path, p))) {
        documentTabs.push({
          path: p,
          editorState: null,
          pinned: pinnedList.some((pp) => samePath(pp, p)),
        });
      }
    }
    // 保证固定标签始终排在普通标签左侧
    documentTabs.sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned));
    const studio = getStudio();
    if (studio && active && paths.some((p) => samePath(p, active))) {
      try {
        const r = await studio.readFile(active);
        openDiskDoc(r, { preserveDraft: true });
        if (
          split &&
          !samePath(split, active) &&
          paths.some((p) => samePath(p, split)) &&
          typeof onRestoreSplit === 'function'
        ) {
          await onRestoreSplit(split);
        }
        return;
      } catch {
        /* 活动文件已不存在：保留其余标签，正文留空 */
      }
    }
    syncTabs();
  }

  function remapDocumentTabs(source, dest) {
    const norm = (p) => String(p || '').replace(/\\/g, '/').toLowerCase();
    const srcNorm = norm(source);
    for (const tab of documentTabs) {
      if (tab.untitled) continue;
      if (samePath(tab.path, source)) {
        tab.path = dest;
        tab.editorState = null;
      } else if (norm(tab.path).startsWith(srcNorm + '/')) {
        tab.path = dest + tab.path.slice(source.length);
        tab.editorState = null;
      }
    }
  }

  function removeDocumentTabsUnder(source) {
    const norm = (p) => String(p || '').replace(/\\/g, '/').toLowerCase();
    const srcNorm = norm(source);
    for (let i = documentTabs.length - 1; i >= 0; i--) {
      if (documentTabs[i].untitled) continue;
      const p = norm(documentTabs[i].path);
      if (samePath(documentTabs[i].path, source) || p.startsWith(srcNorm + '/')) {
        documentTabs.splice(i, 1);
      }
    }
  }

  function snapshotDocumentTab(oldKey = activeKey(), { captureScroll = true } = {}) {
    if (!tabsEnabled || !oldKey) return;
    let tab = documentTabs.find((item) => samePath(item.path, oldKey));
    if (!tab) {
      if (isUntitledTabKey(oldKey)) return;
      tab = { path: oldKey, editorState: null, scrollSnapshot: null, lastUsed: 0 };
      documentTabs.push(tab);
    }
    tab.lastUsed = ++tabTouchSeq;
    if (samePath(oldKey, activeKey())) {
      tab.editorState = view.state;
      detachLanguageSkipped(tab.editorState);
      // 目标标签刚切入且滚动快照尚未经 CM6 measure 落地前，不得用未恢复的 scrollTop 覆盖原快照
      const restorePending =
        (pendingScrollRestoreKey && samePath(oldKey, pendingScrollRestoreKey)) ||
        !!view?.viewState?.scrollTarget?.isSnapshot;
      if (captureScroll && !restorePending) {
        const snap = captureScrollSnapshot();
        if (snap) tab.scrollSnapshot = snap;
      }
      if (tab.untitled) tab.dirty = !!state.dirty;
      pruneTabStates();
    }
  }

  function findTabScrollSnapshot(pathOrName) {
    if (!pathOrName) return null;
    const found = documentTabs.find((item) => samePath(item.path, pathOrName)) || null;
    return found?.scrollSnapshot || null;
  }

  function findCachedTab(pathOrName, text) {
    if (isUntitledTabKey(pathOrName)) {
      const found = documentTabs.find((item) => samePath(item.path, pathOrName)) || null;
      if (found) found.lastUsed = ++tabTouchSeq;
      return found;
    }
    const found =
      documentTabs.find(
        (item) => !item.untitled && samePath(item.path, pathOrName) && item.editorState?.doc.toString() === text,
      ) || null;
    if (found) found.lastUsed = ++tabTouchSeq;
    return found;
  }

  function replaceTabPath(oldKey, newPath) {
    if (!tabsEnabled) return;
    const oldIndex = oldKey ? documentTabs.findIndex((item) => samePath(item.path, oldKey)) : -1;
    const existingNew = documentTabs.findIndex((item) => samePath(item.path, newPath));
    const prevScroll = oldIndex >= 0 ? (documentTabs[oldIndex].scrollSnapshot ?? null) : null;
    const prevPinned = oldIndex >= 0 ? !!documentTabs[oldIndex].pinned : false;
    if (oldIndex >= 0 && existingNew < 0 && !samePath(oldKey, newPath)) {
      const replacement = {
        path: newPath,
        editorState: view.state,
        scrollSnapshot: captureScrollSnapshot() || prevScroll,
        lastUsed: ++tabTouchSeq,
      };
      if (prevPinned) replacement.pinned = true;
      documentTabs[oldIndex] = replacement;
      pruneTabStates();
      return;
    }
    if (oldIndex >= 0 && !samePath(oldKey, newPath)) {
      documentTabs.splice(oldIndex, 1);
    }
    snapshotDocumentTab(newPath);
  }

  function ensureTab(path) {
    if (!tabsEnabled || !path) return;
    if (!documentTabs.some((item) => samePath(item.path, path))) {
      documentTabs.push({ path, editorState: null });
    }
    syncTabs();
  }

  async function activateTabTarget(tab, mySeq, { snapshotOld = false } = {}) {
    if (!tab) {
      loadDoc('', null, { snapshotOld });
      return true;
    }
    if (tab.untitled || isUntitledTabKey(tab.path)) {
      loadDoc('', tab.path, { snapshotOld, untitledTab: tab });
      return true;
    }
    const studio = getStudio();
    if (!studio?.readFile) return false;
    try {
      const r = await studio.readFile(tab.path);
      if (mySeq != null && mySeq !== openSeq) return false;
      openDiskDoc(r, { snapshotOld });
      return true;
    } catch (err) {
      if (mySeq == null || mySeq === openSeq) flash('打开标签失败：' + (err?.message || err));
      return false;
    }
  }

  async function openTab(path) {
    const curKey = activeKey();
    if (samePath(path, curKey)) {
      onFocusPane?.('primary');
      return;
    }
    const splitPath = getSplitPath?.();
    if (splitPath && samePath(path, splitPath)) {
      onFocusPane?.('split');
      return;
    }
    const target = documentTabs.find((item) => samePath(item.path, path));
    const mySeq = ++openSeq;
    // 未落盘空白标签在内存保留完整编辑态，自由切去参考其他文件时不打断弹窗；
    // 已落盘文件若未保存，仍按原规则先确认。
    const curIsUntitled = !state.path && !!state.untitledId;
    if (!curIsUntitled && !(await settleCurrentDocument())) return;
    if (mySeq !== openSeq) return;
    if (curIsUntitled) snapshotDocumentTab(curKey);
    if (target && target.untitled) {
      loadDoc('', target.path, { snapshotOld: !curIsUntitled, untitledTab: target });
      return;
    }
    const studio = getStudio();
    if (!studio?.readFile) return;
    try {
      const r = await studio.readFile(path);
      if (mySeq !== openSeq) return;
      openDiskDoc(r, { snapshotOld: !curIsUntitled });
    } catch (err) {
      if (mySeq === openSeq) flash('打开标签失败：' + (err?.message || err));
    }
  }

  async function closeTab(path) {
    const tab = documentTabs.find((item) => samePath(item.path, path));
    if (!tab) return;
    const splitPath = getSplitPath?.();
    if (splitPath && samePath(tab.path, splitPath)) {
      if (!(await onBeforeCloseSplit(tab.path))) return;
      const idx = documentTabs.indexOf(tab);
      if (idx >= 0) documentTabs.splice(idx, 1);
      syncTabs();
      return;
    }
    const curKey = activeKey();
    const active = samePath(tab.path, curKey);
    const mySeq = ++openSeq;
    if (active) {
      if (!(await settleCurrentDocument())) return;
    } else if (tab.untitled && tab.dirty) {
      // 关闭后台有修改的未命名标签：先切到它让用户看清内容再确认保存/放弃
      snapshotDocumentTab(curKey);
      loadDoc('', tab.path, { snapshotOld: false, untitledTab: tab });
      if (!(await settleCurrentDocument())) return;
    }
    if (mySeq !== openSeq) return;
    const index = documentTabs.indexOf(tab);
    if (index < 0) return;
    const wasActiveNow = samePath(tab.path, activeKey());
    documentTabs.splice(index, 1);
    if (wasActiveNow) {
      const next = documentTabs[Math.max(0, index - 1)];
      if (next && splitPath && samePath(next.path, splitPath) && typeof onPromoteSplit === 'function') {
        if (await onPromoteSplit(next.path)) return;
      }
      if (next) {
        const ok = await activateTabTarget(next, mySeq, { snapshotOld: false });
        if (ok) return;
      }
      if (mySeq === openSeq) loadDoc('', null, { snapshotOld: false });
    } else {
      syncTabs();
    }
  }

  async function settleRemovedUntitled(removedTabs) {
    for (const tab of removedTabs) {
      if (!tab.untitled) continue;
      const isCur = samePath(tab.path, activeKey());
      const isDirty = isCur ? !!state.dirty : !!tab.dirty;
      if (!isDirty) continue;
      if (!isCur) {
        snapshotDocumentTab(activeKey());
        loadDoc('', tab.path, { snapshotOld: false, untitledTab: tab });
      }
      if (!(await settleCurrentDocument())) return false;
    }
    return true;
  }

  /** 固定 / 取消固定标签：固定标签自动归组到左侧，不被「关闭其他 / 关闭右侧」误关。 */
  function togglePinTab(path) {
    const idx = documentTabs.findIndex((item) => samePath(item.path, path));
    if (idx < 0) return false;
    const [tab] = documentTabs.splice(idx, 1);
    tab.pinned = !tab.pinned;
    const pinnedCount = documentTabs.filter((t) => t.pinned).length;
    documentTabs.splice(pinnedCount, 0, tab);
    syncTabs();
    return tab.pinned;
  }

  /** 拖拽调整标签顺序：保持固定标签组与普通标签组各自有序、互不越界。 */
  function reorderTabs(fromPath, toPath, placeAfter = false) {
    if (!fromPath || !toPath || samePath(fromPath, toPath)) return false;
    const fromIdx = documentTabs.findIndex((item) => samePath(item.path, fromPath));
    const toIdx = documentTabs.findIndex((item) => samePath(item.path, toPath));
    if (fromIdx < 0 || toIdx < 0) return false;
    const fromTab = documentTabs[fromIdx];
    const toTab = documentTabs[toIdx];
    // 不允许跨固定/未固定分组越界插入，保持分组视觉清晰
    if (!!fromTab.pinned !== !!toTab.pinned) return false;
    const [moved] = documentTabs.splice(fromIdx, 1);
    let insertIdx = documentTabs.findIndex((item) => samePath(item.path, toPath));
    if (insertIdx < 0) {
      documentTabs.splice(fromIdx, 0, moved);
      return false;
    }
    if (placeAfter) insertIdx += 1;
    documentTabs.splice(insertIdx, 0, moved);
    syncTabs();
    return true;
  }

  /** 关闭除指定标签与已固定标签外的其他全部标签；若当前活动标签被关闭，则切到目标标签。 */
  async function closeOtherTabs(keepPath) {
    const target = documentTabs.find((item) => samePath(item.path, keepPath));
    if (!target) return;
    const kept = (t) => samePath(t.path, target.path) || !!t.pinned;
    const splitPath = getSplitPath?.();
    const keepingActive = documentTabs.some((t) => kept(t) && samePath(t.path, activeKey()));
    const keepingSplit = !!splitPath && documentTabs.some((t) => kept(t) && samePath(t.path, splitPath));
    if (splitPath && !keepingSplit) {
      if (!(await onBeforeCloseSplit(splitPath))) return;
    }
    const removed = documentTabs.filter((t) => !kept(t));
    if (!removed.length) return;
    if (!keepingActive && state.path && !(await settleCurrentDocument())) return;
    if (!(await settleRemovedUntitled(removed))) return;
    const survivors = documentTabs.filter((t) => kept(t));
    documentTabs.splice(0, documentTabs.length, ...survivors);
    if (!documentTabs.some((t) => samePath(t.path, activeKey()))) {
      if (keepingSplit && samePath(target.path, splitPath) && typeof onPromoteSplit === 'function') {
        if (await onPromoteSplit(target.path)) return;
      }
      await activateTabTarget(target, null, { snapshotOld: false });
      return;
    }
    syncTabs();
  }

  /** 关闭指定标签右侧的所有未固定标签；若活动标签位于被关闭之列，则切回目标标签。 */
  async function closeTabsToRight(pivotPath) {
    const idx = documentTabs.findIndex((item) => samePath(item.path, pivotPath));
    if (idx < 0 || idx >= documentTabs.length - 1) return;
    const removed = documentTabs.slice(idx + 1).filter((t) => !t.pinned);
    if (!removed.length) return;
    const splitPath = getSplitPath?.();
    const splitRemoved = !!splitPath && removed.some((t) => samePath(t.path, splitPath));
    if (splitRemoved && !(await onBeforeCloseSplit(splitPath))) return;
    const activeRemoved = removed.some((t) => samePath(t.path, activeKey()));
    if (activeRemoved && state.path && !(await settleCurrentDocument())) return;
    if (!(await settleRemovedUntitled(removed))) return;
    const keptTail = documentTabs.slice(idx + 1).filter((t) => !!t.pinned);
    documentTabs.splice(idx + 1, documentTabs.length - idx - 1, ...keptTail);
    if (activeRemoved || !documentTabs.some((t) => samePath(t.path, activeKey()))) {
      const nextTarget = documentTabs[idx];
      if (nextTarget && splitPath && samePath(nextTarget.path, splitPath) && typeof onPromoteSplit === 'function') {
        if (await onPromoteSplit(nextTarget.path)) return;
      }
      if (nextTarget && (await activateTabTarget(nextTarget, null, { snapshotOld: false }))) return;
      loadDoc('', null, { snapshotOld: false });
      return;
    }
    syncTabs();
  }

  /** 外部（如跨文件任务勾选）直接写盘后失效对应后台标签的旧状态缓存。 */
  function invalidateTabCache(path) {
    if (!path) return;
    const found = documentTabs.find((item) => !item.untitled && samePath(item.path, path));
    if (found) found.editorState = null;
  }

  /** 窗口退出前，逐一结算后台仍未保存的未命名标签。 */
  async function settleDirtyUntitledTabs() {
    const pending = documentTabs.filter((t) => t.untitled && !samePath(t.path, activeKey()) && t.dirty);
    return settleRemovedUntitled(pending);
  }

  return {
    documentTabs,
    persistSession,
    restoreSession,
    remapDocumentTabs,
    removeDocumentTabsUnder,
    syncTabs,
    ensureTab,
    createUntitledTab,
    snapshotDocumentTab,
    findCachedTab,
    findTabScrollSnapshot,
    markScrollRestorePending,
    clearScrollRestorePending,
    replaceTabPath,
    openTab,
    closeTab,
    togglePinTab,
    reorderTabs,
    closeOtherTabs,
    closeTabsToRight,
    invalidateTabCache,
    settleDirtyUntitledTabs,
  };
}
