<script setup>
import { computed, reactive, ref, watch, provide, onUnmounted } from 'vue';
import {
  ArrowDownAZ,
  ArrowDownWideNarrow,
  ArrowUpAZ,
  ArrowUpNarrowWide,
  FileText,
  FolderOpen,
  LayoutList,
  Rows3,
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
function toggleViewMode() {
  const next = viewMode.value === 'card' ? 'compact' : 'card';
  viewMode.value = next;
  try {
    localStorage.setItem(TREE_VIEW_KEY, next);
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
function showSortMenu(event) {
  const api = shell.runtime;
  if (!api?.contextMenu) {
    const idx = TREE_SORT_MODES.indexOf(sortMode.value);
    setSortMode(TREE_SORT_MODES[(idx + 1) % TREE_SORT_MODES.length]);
    return;
  }
  const labels = {
    'name-asc': t('tree.sortNameAsc'),
    'name-desc': t('tree.sortNameDesc'),
    'mtime-desc': t('tree.sortMtimeDesc'),
    'mtime-asc': t('tree.sortMtimeAsc'),
  };
  api.contextMenu(
    event,
    TREE_SORT_MODES.map((m) => ({
      label: (sortMode.value === m ? '✓ ' : '　') + labels[m],
      action: () => setSortMode(m),
    })),
  );
}
const sortLabel = computed(() => {
  if (sortMode.value === 'name-desc') return t('tree.sortNameDesc');
  if (sortMode.value === 'mtime-desc') return t('tree.sortMtimeDesc');
  if (sortMode.value === 'mtime-asc') return t('tree.sortMtimeAsc');
  return t('tree.sortNameAsc');
});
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
          <button
            v-if="shell.runtime?.openFolder"
            type="button"
            class="ft-sort-btn"
            :title="t('side.openFolder')"
            :aria-label="t('side.openFolderAria')"
            @click.stop="shell.runtime?.run('open-folder')"
          >
            <FolderOpen :size="13" :stroke-width="1.8" />
          </button>
          <button
            type="button"
            class="ft-sort-btn"
            :class="{ 'is-on': viewMode === 'card' }"
            :title="viewMode === 'card' ? t('tree.viewCompactTip') : t('tree.viewCardTip')"
            :aria-label="viewMode === 'card' ? t('tree.viewCompactTip') : t('tree.viewCardTip')"
            @click.stop="toggleViewMode()"
          >
            <LayoutList v-if="viewMode === 'card'" :size="13" :stroke-width="1.8" />
            <Rows3 v-else :size="13" :stroke-width="1.8" />
          </button>
          <button
            type="button"
            class="ft-sort-btn"
            :title="`${t('tree.sortTip')}：${sortLabel}`"
            :aria-label="`${t('tree.sortTip')}：${sortLabel}`"
            @click.stop="showSortMenu($event)"
          >
            <ArrowDownAZ v-if="sortMode === 'name-asc'" :size="13" :stroke-width="1.8" />
            <ArrowUpAZ v-else-if="sortMode === 'name-desc'" :size="13" :stroke-width="1.8" />
            <ArrowDownWideNarrow v-else-if="sortMode === 'mtime-desc'" :size="13" :stroke-width="1.8" />
            <ArrowUpNarrowWide v-else :size="13" :stroke-width="1.8" />
          </button>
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
