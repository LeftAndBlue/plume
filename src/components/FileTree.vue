<script setup>
import { computed, nextTick, reactive, ref, watch, provide, onUnmounted } from 'vue';
import {
  Check,
  FilePlus2,
  FileText,
  FolderPlus,
  MoreHorizontal,
  Plus,
} from 'lucide-vue-next';
import { useShellStore } from '../stores/shell.js';
import FileTreeEntry from './FileTreeEntry.vue';
import { t } from '../i18n.js';
import {
  TREE_SORT_KEY,
  TREE_SORT_MODES,
  TREE_VIEW_KEY,
  TREE_VIEW_MODES,
  canDropIntoDir,
  sortTreeEntries,
  stripMdExt,
} from './file-tree-utils.js';

const props = defineProps({ query: String, hits: Array, truncated: Boolean, error: String });
const shell = useShellStore();

const rootEntries = ref(null);
const openDirs = reactive(new Set());
const children = reactive({});
const draggingPath = ref('');
let hoverExpandTimer = null;

function loadSortMode() {
  try {
    const saved = localStorage.getItem(TREE_SORT_KEY);
    if (TREE_SORT_MODES.includes(saved)) return saved;
  } catch {
    /* ignore */
  }
  return 'name-asc';
}
const sortMode = ref(loadSortMode());
function loadViewMode() {
  try {
    const saved = localStorage.getItem(TREE_VIEW_KEY);
    if (TREE_VIEW_MODES.includes(saved)) return saved;
  } catch {
    /* ignore */
  }
  return 'compact';
}
const viewMode = ref(loadViewMode());
// 声明式菜单状态：null | 'create' | 'more'
const activeMenu = ref(null);
const rootActionsEl = ref(null);
const createBtnEl = ref(null);
const moreBtnEl = ref(null);
const popoverEl = ref(null);

function setViewMode(mode) {
  if (!TREE_VIEW_MODES.includes(mode)) return;
  viewMode.value = mode;
  try {
    localStorage.setItem(TREE_VIEW_KEY, mode);
  } catch {
    /* ignore */
  }
}

function setSortMode(mode) {
  if (!TREE_SORT_MODES.includes(mode)) return;
  sortMode.value = mode;
  try {
    localStorage.setItem(TREE_SORT_KEY, mode);
  } catch {
    /* ignore */
  }
}

function createEntry(directory) {
  if (shell.dir) shell.runtime?.fileOps?.create(shell.dir, directory);
  else shell.runtime?.flash?.(t('side.openFolderFirst'));
}

const menuSections = computed(() => {
  if (activeMenu.value === 'create') {
    return [
      {
        id: 'create',
        heading: '',
        items: [
          { id: 'new-doc', label: t('tree.newDoc'), icon: FilePlus2, action: () => createEntry(false) },
          { id: 'new-dir', label: t('tree.newDir'), icon: FolderPlus, action: () => createEntry(true) },
        ],
      },
    ];
  }
  if (activeMenu.value === 'more') {
    const sections = [];
    if (shell.runtime?.openFolder) {
      sections.push({
        id: 'workspace',
        heading: t('tree.menuWorkspace'),
        items: [
          {
            id: 'open-folder',
            label: t('tree.switchFolder'),
            accel: 'Ctrl+Shift+O',
            action: () => shell.runtime?.run('open-folder'),
          },
        ],
      });
    }
    sections.push(
      {
        id: 'view',
        heading: t('tree.menuView'),
        items: [
          {
            id: 'view-compact',
            label: t('tree.viewCompact'),
            checked: viewMode.value === 'compact',
            action: () => setViewMode('compact'),
          },
          {
            id: 'view-card',
            label: t('tree.viewCard'),
            checked: viewMode.value === 'card',
            action: () => setViewMode('card'),
          },
        ],
      },
      {
        id: 'sort',
        heading: t('tree.menuSort'),
        items: [
          { id: 'sort-name-asc', label: t('tree.sortNameAsc'), checked: sortMode.value === 'name-asc', action: () => setSortMode('name-asc') },
          { id: 'sort-name-desc', label: t('tree.sortNameDesc'), checked: sortMode.value === 'name-desc', action: () => setSortMode('name-desc') },
          { id: 'sort-mtime-desc', label: t('tree.sortMtimeDesc'), checked: sortMode.value === 'mtime-desc', action: () => setSortMode('mtime-desc') },
          { id: 'sort-mtime-asc', label: t('tree.sortMtimeAsc'), checked: sortMode.value === 'mtime-asc', action: () => setSortMode('mtime-asc') },
        ],
      },
    );
    return sections;
  }
  return [];
});

function triggerElFor(name) {
  return name === 'create' ? createBtnEl.value : moreBtnEl.value;
}

function getMenuItems() {
  return [...(popoverEl.value?.querySelectorAll('[role="menuitem"]:not(:disabled)') || [])];
}

function focusMenuItem(index) {
  const items = getMenuItems();
  if (!items.length) return;
  const target = items[((index % items.length) + items.length) % items.length];
  target?.focus();
}

function openMenu(name, focusPos = null) {
  activeMenu.value = name;
  if (focusPos !== null) {
    nextTick(() => {
      const items = getMenuItems();
      if (!items.length) return;
      const idx = focusPos === 'last' ? items.length - 1 : 0;
      items[idx]?.focus();
    });
  }
}

function closeMenu({ restoreFocus = false } = {}) {
  const prev = activeMenu.value;
  if (!prev) return;
  activeMenu.value = null;
  if (restoreFocus) {
    nextTick(() => triggerElFor(prev)?.focus());
  }
}

function toggleMenu(name) {
  if (activeMenu.value === name) closeMenu();
  else openMenu(name);
}

function onTriggerKeydown(event, name) {
  if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    openMenu(name, 'first');
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    openMenu(name, 'last');
  } else if (event.key === 'Escape' && activeMenu.value) {
    event.preventDefault();
    closeMenu({ restoreFocus: true });
  }
}

function onMenuKeydown(event) {
  const items = getMenuItems();
  const currentIdx = items.indexOf(document.activeElement);
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    focusMenuItem(currentIdx < 0 ? 0 : currentIdx + 1);
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    focusMenuItem(currentIdx < 0 ? items.length - 1 : currentIdx - 1);
  } else if (event.key === 'Home') {
    event.preventDefault();
    focusMenuItem(0);
  } else if (event.key === 'End') {
    event.preventDefault();
    focusMenuItem(items.length - 1);
  } else if (event.key === 'Escape') {
    event.preventDefault();
    closeMenu({ restoreFocus: true });
  } else if (event.key === 'Tab') {
    closeMenu();
  }
}

function selectMenuItem(item) {
  closeMenu({ restoreFocus: true });
  item.action?.();
}

function onDocMouseDown(event) {
  if (!activeMenu.value) return;
  if (rootActionsEl.value?.contains(event.target)) return;
  closeMenu();
}

watch(activeMenu, (menu) => {
  if (typeof document === 'undefined') return;
  if (menu) document.addEventListener('mousedown', onDocMouseDown, true);
  else document.removeEventListener('mousedown', onDocMouseDown, true);
});

watch(
  () => [shell.dir, props.query],
  () => closeMenu(),
);

const sortedRootEntries = computed(() =>
  rootEntries.value === null ? null : sortTreeEntries(rootEntries.value, sortMode.value),
);

const samePath = (a, b) =>
  !!a && !!b && a.replace(/\\/g, '/').toLowerCase() === b.replace(/\\/g, '/').toLowerCase();

let lastDir = null;
let loadSeq = 0;

// 刷新（fs-changed / 自动保存触发）不清空展开状态：根列表原地替换，
// 已展开的子目录逐个重拉，避免打字时子目录内容周期性消失。
async function loadRoot() {
  const seq = ++loadSeq;
  const dir = shell.dir;
  if (dir !== lastDir) {
    lastDir = dir;
    openDirs.clear();
    Object.keys(children).forEach((k) => delete children[k]);
    rootEntries.value = null;
  }
  if (!dir || !window.studio?.listDir) {
    rootEntries.value = [];
    return;
  }
  let entries = [];
  try {
    entries = await window.studio.listDir(dir);
  } catch {
    if (seq !== loadSeq) return;
    rootEntries.value = [];
    return;
  }
  if (seq !== loadSeq) return; // 更新的一轮刷新已在路上，丢弃本轮结果
  rootEntries.value = entries;
  const dirs = [...openDirs];
  if (!dirs.length) return;
  const results = await Promise.allSettled(dirs.map((p) => window.studio.listDir(p)));
  if (seq !== loadSeq) return;
  dirs.forEach((p, i) => {
    const res = results[i];
    if (res.status === 'fulfilled') {
      children[p] = res.value;
    } else {
      // 目录已删除或不可访问：清理死键，避免每次刷新持续发无效 IPC
      openDirs.delete(p);
      delete children[p];
    }
  });
}

watch(
  () => [shell.dir, shell.fileTreeVersion],
  loadRoot,
  { immediate: true },
);

// 递归监听整个工作区目录树（含嵌套子目录），外部创建/删除/修改文件时实时驱动侧栏增量刷新
watch(
  () => shell.dir,
  (dir) => {
    window.studio?.watchWorkspace?.(dir || null)?.catch?.(() => {});
  },
  { immediate: true },
);

async function refreshSingleDir(targetDir) {
  if (!shell.dir || !window.studio?.listDir) return;
  const startDir = shell.dir;
  if (samePath(targetDir, shell.dir)) {
    try {
      const entries = await window.studio.listDir(shell.dir);
      if (shell.dir === startDir) rootEntries.value = entries;
    } catch {
      /* ignore */
    }
    return;
  }
  const matchedOpen = [...openDirs].find((p) => samePath(p, targetDir));
  if (matchedOpen) {
    try {
      const list = await window.studio.listDir(matchedOpen);
      if (shell.dir === startDir && openDirs.has(matchedOpen)) {
        children[matchedOpen] = list;
      }
    } catch {
      openDirs.delete(matchedOpen);
      delete children[matchedOpen];
    }
    return;
  }
  // 若变更目录的父级本身处于已展开状态（如新建/删除子文件夹），一并刷新其已展开父目录
  const parentDir = String(targetDir || '').replace(/[\\/][^\\/]+$/, '');
  if (parentDir && parentDir !== targetDir) {
    if (samePath(parentDir, shell.dir)) {
      await refreshSingleDir(shell.dir);
    } else {
      const parentOpen = [...openDirs].find((p) => samePath(p, parentDir));
      if (parentOpen) await refreshSingleDir(parentOpen);
    }
  }
}

// Rust 目录监听到工作区文件变化时优先按变更目录局部刷新，避免每次保存全量重拉全部展开子目录
const stopFsWatch = window.studio?.onFsChanged?.((changedDir) => {
  if (!shell.dir) return;
  if (typeof changedDir === 'string' && changedDir) refreshSingleDir(changedDir);
  else loadRoot();
});
onUnmounted(() => {
  clearTimeout(hoverExpandTimer);
  if (typeof document !== 'undefined') {
    document.removeEventListener('mousedown', onDocMouseDown, true);
  }
  stopFsWatch?.();
  window.studio?.watchWorkspace?.(null)?.catch?.(() => {});
});

async function toggle(path) {
  if (openDirs.has(path)) {
    openDirs.delete(path);
    return;
  }
  openDirs.add(path);
  if (!children[path] && window.studio?.listDir) {
    const startDir = shell.dir;
    try {
      const list = await window.studio.listDir(path);
      if (shell.dir === startDir && openDirs.has(path)) {
        children[path] = list;
      }
    } catch {
      openDirs.delete(path);
    }
  }
}
const childrenOf = (path) => (children[path] ? sortTreeEntries(children[path], sortMode.value) : children[path]);

function showContext(event, entry) {
  const api = shell.runtime;
  if (!api) return;
  const items = [];
  if (!entry.dir) {
    const isCurrent = samePath(entry.path, shell.path);
    const isSplit = samePath(entry.path, shell.splitPath);
    items.push({ label: t('tree.open'), action: () => api.openPath(entry.path) });
    if (isSplit) {
      items.push({ label: t('tabs.closeSplit'), action: () => api.closeSplit?.() });
    } else {
      items.push({
        label: t('tabs.split'),
        disabled: isCurrent,
        action: () => api.openSplit?.(entry.path),
      });
    }
  }
  if (entry.dir) {
    items.push(
      { label: t('tree.newDoc'), action: () => api.fileOps.create(entry.path, false) },
      { label: t('tree.newDir'), action: () => api.fileOps.create(entry.path, true) },
    );
  }
  items.push(
    { separator: true },
    { label: t('tree.copyPath'), action: () => api.fileOps.copyText(entry.path, t('tabs.pathCopied')) },
    { label: t('tree.revealInExplorer'), action: () => window.studio.showFsEntry(shell.dir, entry.path) },
    { separator: true },
    { label: t('tree.rename'), action: () => api.fileOps.rename(entry) },
    { label: t('tree.trash'), danger: true, action: () => api.fileOps.trash(entry) },
  );
  api.contextMenu(event, items);
}

provide('fileTree', {
  openDirs,
  viewMode,
  toggle,
  childrenOf,
  samePath,
  showContext,
  onDragStart(event, entry) {
    draggingPath.value = entry.path;
    event.dataTransfer?.setData('application/x-plume-path', entry.path);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
  },
  onDragOver(event, entry) {
    if (!event.dataTransfer?.types.includes('application/x-plume-path')) return;
    if (draggingPath.value && !canDropIntoDir(draggingPath.value, entry.path)) return;
    event.preventDefault();
    event.currentTarget.classList.add('is-drop-target');
    // 拖拽悬停在折叠目录上 550ms 自动展开，方便直接拖进深层子目录
    if (entry.dir && !openDirs.has(entry.path) && !hoverExpandTimer) {
      hoverExpandTimer = setTimeout(() => {
        hoverExpandTimer = null;
        if (draggingPath.value && !openDirs.has(entry.path)) toggle(entry.path);
      }, 550);
    }
  },
  onDragLeave(event) {
    clearTimeout(hoverExpandTimer);
    hoverExpandTimer = null;
    event.currentTarget.classList.remove('is-drop-target');
  },
  onDragEnd() {
    clearTimeout(hoverExpandTimer);
    hoverExpandTimer = null;
    draggingPath.value = '';
  },
  canDropIntoDir,
});

function onRootDragOver(event) {
  if (!shell.dir || !event.dataTransfer?.types.includes('application/x-plume-path')) return;
  if (draggingPath.value && !canDropIntoDir(draggingPath.value, shell.dir)) return;
  event.preventDefault();
  event.currentTarget.classList.add('is-drop-target');
}
function onRootDrop(event) {
  event.preventDefault();
  event.currentTarget.classList.remove('is-drop-target');
  const src = event.dataTransfer?.getData('application/x-plume-path') || draggingPath.value;
  draggingPath.value = '';
  if (src && shell.dir && canDropIntoDir(src, shell.dir)) {
    shell.runtime?.fileOps.move(src, shell.dir);
  }
}
</script>

<template>
  <div
    id="file-tree"
    class="sb-panel"
    role="tabpanel"
    @dragover="(e) => { if (e.target === e.currentTarget) onRootDragOver(e); }"
    @dragleave="$event.currentTarget.classList.remove('is-drop-target')"
    @drop="(e) => { if (e.target === e.currentTarget) onRootDrop(e); }"
  >
    <!-- 跨文件搜索结果（含命中行上下文预览） -->
    <template v-if="query">
      <p v-if="error" class="ft-empty ft-search-error">{{ error }}</p>
      <p v-else-if="!hits.length" class="ft-empty">{{ t('tree.notFound', { q: query }) }}</p>
      <button
        v-for="hit in hits"
        :key="hit.path + ':' + hit.line + ':' + hit.col"
        class="ft-row ft-hit"
        data-dir="0"
        :title="hit.path + (hit.text ? '\n' + hit.text : '')"
        @click="shell.runtime?.openSearchHit(hit)"
        @contextmenu="showContext($event, { path: hit.path, name: hit.name, dir: false })"
      >
        <div class="ft-hit-head">
          <span class="ft-icon"><FileText :size="14" :stroke-width="1.8" /></span>
          <span class="ft-name">{{ stripMdExt(hit.name) }}</span>
          <span class="ft-time">{{ hit.line ? t('tree.lineNo', { n: hit.line }) : t('tree.fileName') }}</span>
        </div>
        <div v-if="hit.text" class="ft-hit-snippet">{{ hit.text }}</div>
      </button>
      <p v-if="truncated" class="ft-empty">{{ t('tree.truncated') }}</p>
    </template>

    <template v-else>
      <p v-if="!shell.dir" class="ft-empty">
        {{ t('tree.noDoc') }}
        <span class="ft-empty-actions">
          <button type="button" @click="shell.runtime?.run('open')">{{ t('tree.openFile') }}</button>
          <button v-if="shell.runtime?.openFolder" type="button" @click="shell.runtime?.run('open-folder')">{{ t('tree.openFolder') }}</button>
        </span>
      </p>
      <template v-else>
        <div
          class="ft-root"
          :title="shell.dir"
          @dragover="onRootDragOver"
          @dragleave="$event.currentTarget.classList.remove('is-drop-target')"
          @drop="onRootDrop"
        >
          <span class="ft-root-name">{{ shell.dir.split(/[\\/]/).pop() || shell.dir }}</span>
          <div ref="rootActionsEl" class="ft-root-actions">
            <button
              id="file-create-menu-btn"
              ref="createBtnEl"
              type="button"
              class="ft-icon-btn"
              :class="{ 'is-open': activeMenu === 'create' }"
              aria-haspopup="menu"
              :aria-expanded="activeMenu === 'create'"
              :title="t('tree.createMenuTip')"
              :aria-label="t('tree.createMenuTip')"
              @click.stop="toggleMenu('create')"
              @keydown="onTriggerKeydown($event, 'create')"
            >
              <Plus :size="14" :stroke-width="2" />
            </button>
            <button
              id="file-more-menu-btn"
              ref="moreBtnEl"
              type="button"
              class="ft-icon-btn"
              :class="{ 'is-open': activeMenu === 'more' }"
              aria-haspopup="menu"
              :aria-expanded="activeMenu === 'more'"
              :title="t('tree.moreMenuTip')"
              :aria-label="t('tree.moreMenuTip')"
              @click.stop="toggleMenu('more')"
              @keydown="onTriggerKeydown($event, 'more')"
            >
              <MoreHorizontal :size="14" :stroke-width="1.9" />
            </button>
            <div
              v-if="activeMenu"
              ref="popoverEl"
              class="ft-menu-popover"
              role="menu"
              :aria-label="activeMenu === 'create' ? t('tree.createMenuTip') : t('tree.moreMenuTip')"
              @keydown="onMenuKeydown"
              @click.stop
            >
              <template v-for="(section, sIdx) in menuSections" :key="section.id">
                <div v-if="sIdx > 0" class="ft-menu-sep" role="separator"></div>
                <div v-if="section.heading" class="ft-menu-heading" role="presentation">{{ section.heading }}</div>
                <button
                  v-for="item in section.items"
                  :key="item.id"
                  type="button"
                  class="ft-menu-item"
                  :class="{ 'is-checked': !!item.checked }"
                  role="menuitem"
                  @click="selectMenuItem(item)"
                >
                  <span class="ft-menu-lead" aria-hidden="true">
                    <component :is="item.icon" v-if="item.icon" :size="13" :stroke-width="1.8" />
                    <Check v-else-if="item.checked" :size="13" :stroke-width="2.2" />
                  </span>
                  <span class="ft-menu-label">{{ item.label }}</span>
                  <span v-if="item.accel" class="ft-menu-accel">{{ item.accel }}</span>
                </button>
              </template>
            </div>
          </div>
        </div>
        <p v-if="sortedRootEntries === null" class="ft-empty">{{ t('tree.loading') }}</p>
        <template v-else>
          <FileTreeEntry v-for="entry in sortedRootEntries" :key="entry.path" :entry="entry" :depth="0" />
          <p v-if="!sortedRootEntries.length" class="ft-empty">{{ t('tree.empty') }}</p>
          <div v-if="sortedRootEntries.length >= 300" class="ft-too-many">
            <div class="ft-too-many-mask"></div>
            <p class="ft-too-many-text">{{ t('tree.tooMany') }}</p>
          </div>
        </template>
      </template>
    </template>
  </div>
</template>
