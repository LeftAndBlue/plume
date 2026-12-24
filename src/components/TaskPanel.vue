<script setup>
import { computed, reactive, ref, watch, onUnmounted } from 'vue';
import {
  ChevronDown,
  ChevronRight,
  FileText,
  Hash,
  Maximize2,
  RefreshCw,
  Search,
  X,
} from 'lucide-vue-next';
import { useShellStore } from '../stores/shell.js';
import { filterTaskGroups } from '../editor/task-model.js';
import { t } from '../i18n.js';

const shell = useShellStore();

const query = ref('');
const selectedTag = ref('');
const collapsedGroups = reactive(Object.create(null));
const collapsedFiles = reactive(Object.create(null));

// 全工作区任务索引状态（由 M3 Rust fs_tasks_index 提供数据）
const wsLoading = ref(false);
const wsFiles = ref([]);
const wsStats = ref({ total: 0, done: 0, open: 0 });
const wsTags = ref([]);
const wsError = ref('');
let wsSeq = 0;
let wsTimer = null;

// 「未完成」视图中刚勾选任务的 1.5s 延迟淡出（防止瞬间消失误以为点错）
const FADE_HOLD_MS = 1100;
const FADE_TOTAL_MS = 1500;
const fadingPhases = reactive(Object.create(null)); // key -> 'hold' | 'out'
const fadingTimers = new Map();

function clearFadingKey(key) {
  const rec = fadingTimers.get(key);
  if (rec) {
    clearTimeout(rec.fadeTimer);
    clearTimeout(rec.removeTimer);
    fadingTimers.delete(key);
  }
  delete fadingPhases[key];
}

function clearAllFading() {
  for (const rec of fadingTimers.values()) {
    clearTimeout(rec.fadeTimer);
    clearTimeout(rec.removeTimer);
  }
  fadingTimers.clear();
  for (const key of Object.keys(fadingPhases)) delete fadingPhases[key];
}

function scheduleFadingKey(key, onDone) {
  clearFadingKey(key);
  fadingPhases[key] = 'hold';
  const fadeTimer = setTimeout(() => {
    if (fadingPhases[key]) fadingPhases[key] = 'out';
  }, FADE_HOLD_MS);
  const removeTimer = setTimeout(() => {
    clearFadingKey(key);
    onDone?.();
  }, FADE_TOTAL_MS);
  fadingTimers.set(key, { fadeTimer, removeTimer });
}

const hasSearchOrTag = computed(() => !!query.value.trim() || !!selectedTag.value);

const docFadingSet = computed(() => {
  const lines = [];
  for (const k of Object.keys(fadingPhases)) {
    if (k.startsWith('doc:')) lines.push(Number(k.slice(4)));
  }
  return lines.length ? new Set(lines) : null;
});

watch(() => [shell.path, shell.taskStatus, shell.taskScope], clearAllFading);

function stripMdExt(name) {
  return String(name || '').replace(/\.(md|markdown)$/i, '');
}

const isWorkspaceScope = computed(() => shell.taskScope === 'workspace');

const activeStats = computed(() =>
  isWorkspaceScope.value
    ? wsStats.value
    : shell.docTasks?.stats || { total: 0, done: 0, open: 0 },
);

const activePct = computed(() =>
  activeStats.value.total > 0
    ? Math.round((activeStats.value.done / activeStats.value.total) * 100)
    : 0,
);

const activeTags = computed(() =>
  isWorkspaceScope.value ? wsTags.value : shell.docTasks?.tags || [],
);

const docFilteredGroups = computed(() => {
  const groups = shell.docTasks?.groups || [];
  return filterTaskGroups(groups, {
    status: shell.taskStatus,
    hideDone: false,
    query: query.value,
    tag: selectedTag.value,
    keepLines: shell.taskStatus === 'open' ? docFadingSet.value : null,
  });
});

const isDocAllCompletedEmpty = computed(
  () =>
    !isWorkspaceScope.value &&
    shell.taskStatus === 'open' &&
    activeStats.value.total > 0 &&
    activeStats.value.open === 0 &&
    !hasSearchOrTag.value &&
    !docFadingSet.value,
);

// 工作区模式按文件过滤并复用同一父子隐藏规则
const wsFilteredFiles = computed(() => {
  const out = [];
  for (const file of wsFiles.value) {
    const keep = new Set();
    if (shell.taskStatus === 'open') {
      const prefix = `ws:${file.path}:`;
      for (const k of Object.keys(fadingPhases)) {
        if (k.startsWith(prefix)) keep.add(Number(k.slice(prefix.length)));
      }
    }
    const groups = filterTaskGroups(file.groups || [], {
      status: shell.taskStatus,
      hideDone: false,
      query: query.value,
      tag: selectedTag.value,
      keepLines: keep.size ? keep : null,
    }).filter((g) => g.visibleItems.length > 0);
    if (!groups.length) continue;
    let visibleCount = 0;
    for (const g of groups) visibleCount += g.visibleItems.length;
    out.push({
      ...file,
      groups,
      visibleCount,
    });
  }
  return out;
});

const isWsAllCompletedEmpty = computed(
  () =>
    isWorkspaceScope.value &&
    shell.taskStatus === 'open' &&
    activeStats.value.total > 0 &&
    activeStats.value.open === 0 &&
    !hasSearchOrTag.value &&
    !Object.keys(fadingPhases).some((k) => k.startsWith('ws:')),
);

async function refreshWorkspaceTasks() {
  const dir = shell.dir;
  const my = ++wsSeq;
  wsError.value = '';
  if (!dir || !window.studio?.scanWorkspaceTasks) {
    wsFiles.value = [];
    wsStats.value = { total: 0, done: 0, open: 0 };
    wsTags.value = [];
    wsLoading.value = false;
    return;
  }
  wsLoading.value = true;
  try {
    const idx = await window.studio.scanWorkspaceTasks(dir);
    if (my !== wsSeq) return;
    wsFiles.value = Array.isArray(idx?.files) ? idx.files : [];
    wsStats.value = idx?.stats || { total: 0, done: 0, open: 0 };
    wsTags.value = Array.isArray(idx?.tags) ? idx.tags : [];
  } catch (err) {
    if (my !== wsSeq) return;
    wsFiles.value = [];
    wsStats.value = { total: 0, done: 0, open: 0 };
    wsTags.value = [];
    wsError.value = String(err?.message || err);
  } finally {
    if (my === wsSeq) wsLoading.value = false;
  }
}

function scheduleWorkspaceRefresh(delay = 200) {
  clearTimeout(wsTimer);
  if (!shell.sidebarOpen || shell.side !== 'tasks' || !isWorkspaceScope.value) return;
  wsTimer = setTimeout(refreshWorkspaceTasks, delay);
}

watch(
  () => [shell.sidebarOpen, shell.side, shell.taskScope, shell.dir, shell.fileTreeVersion, shell.workspaceTasksVersion],
  ([open, side, scope]) => {
    if (open && side === 'tasks' && scope === 'workspace') {
      scheduleWorkspaceRefresh(80);
    }
  },
  { immediate: true },
);

onUnmounted(() => {
  clearTimeout(wsTimer);
  clearAllFading();
});

function toggleTag(tag) {
  selectedTag.value = selectedTag.value.toLowerCase() === tag.toLowerCase() ? '' : tag;
}

function onToggleDocItem(item) {
  if (shell.readMode) return;
  const key = `doc:${item.line}`;
  const nextChecked = !item.checked;
  if (shell.taskStatus === 'open') {
    if (nextChecked) scheduleFadingKey(key);
    else clearFadingKey(key);
  }
  const ok = shell.runtime?.tasks?.toggleDocTask(item.line, nextChecked);
  if (!ok) clearFadingKey(key);
}

async function onToggleWsItem(file, item) {
  if (shell.readMode) return;
  const key = `ws:${file.path}:${item.line}`;
  const nextChecked = !item.checked;
  if (shell.taskStatus === 'open') {
    if (nextChecked) scheduleFadingKey(key);
    else clearFadingKey(key);
  }
  const res = await shell.runtime?.tasks?.toggleWorkspaceTask({
    path: file.path,
    line: item.line,
    checked: item.checked,
    text: item.text,
  });
  if (res?.ok) {
    scheduleWorkspaceRefresh(60);
  } else {
    clearFadingKey(key);
  }
}

function jumpDocItem(item) {
  shell.runtime?.tasks?.jumpToDocTaskLine(item.line, { exitFocus: true });
}

function jumpWsItem(file, item) {
  shell.runtime?.tasks?.openWorkspaceTask({ path: file.path, line: item.line });
}

function toggleFocusView() {
  shell.runtime?.run('task-focus-mode');
}

function clearSearchAndTag() {
  query.value = '';
  selectedTag.value = '';
}

function isEditableTarget(el) {
  return el instanceof Element && !!el.closest("input, textarea, [contenteditable='true']");
}

function onPanelContextMenu(e) {
  if (isEditableTarget(e.target)) return;
  e.preventDefault();
}

function onItemContextMenu(e, item, file = null) {
  if (isEditableTarget(e.target)) return;
  const menu = shell.runtime?.contextMenu;
  if (!menu) {
    e.preventDefault();
    return;
  }
  const items = [];
  if (!shell.readMode) {
    items.push({
      label: item.checked ? t('tasks.markOpen') : t('tasks.markDone'),
      action: () => (file ? onToggleWsItem(file, item) : onToggleDocItem(item)),
    });
  }
  items.push(
    {
      label: t('tasks.copyTask'),
      action: () => shell.runtime?.fileOps?.copyText?.(item.plainText || item.text, t('tasks.copied')),
    },
    {
      label: t('tasks.jumpToLine', { n: item.line }),
      action: () => (file ? jumpWsItem(file, item) : jumpDocItem(item)),
    },
  );
  menu(e, items);
}
</script>

<template>
  <div id="task-panel" class="tp-panel" @contextmenu="onPanelContextMenu">
    <div class="tp-top">
      <div class="tp-scope" role="group" :style="{ '--seg-index': isWorkspaceScope ? 1 : 0 }">
        <button
          type="button"
          class="tp-scope-btn"
          :class="{ 'is-active': !isWorkspaceScope }"
          @click="shell.setTaskScope('doc')"
        >{{ t('tasks.scopeDoc') }}</button>
        <button
          type="button"
          class="tp-scope-btn"
          :class="{ 'is-active': isWorkspaceScope }"
          @click="shell.setTaskScope('workspace')"
        >{{ t('tasks.scopeWorkspace') }}</button>
      </div>
      <div class="tp-top-actions">
        <button
          v-if="isWorkspaceScope"
          type="button"
          class="tp-icon-btn"
          :class="{ 'is-spinning': wsLoading }"
          :title="t('tasks.refresh')"
          :aria-label="t('tasks.refresh')"
          @click="refreshWorkspaceTasks"
        >
          <RefreshCw :size="12" :stroke-width="1.8" />
        </button>
        <button
          type="button"
          class="tp-icon-btn"
          :class="{ 'is-on': shell.taskFocusMode }"
          :title="t('tasks.openFocus')"
          :aria-label="t('tasks.openFocus')"
          @click="toggleFocusView"
        >
          <Maximize2 :size="12" :stroke-width="1.8" />
        </button>
      </div>
    </div>

    <div class="tp-controls">
      <div class="tp-search">
        <Search :size="12" :stroke-width="1.8" class="tp-search-icon" />
        <input
          v-model="query"
          type="text"
          class="tp-search-input"
          :placeholder="t('tasks.searchPlaceholder')"
          :aria-label="t('tasks.searchAria')"
        />
        <button
          v-if="query"
          type="button"
          class="tp-search-clear"
          :title="t('tasks.clearSearch')"
          @click="query = ''"
        >
          <X :size="11" :stroke-width="2" />
        </button>
      </div>

      <div class="tp-filter-row">
        <div class="tp-status-pills">
          <button
            type="button"
            class="tp-pill"
            :class="{ 'is-active': shell.taskStatus === 'all' }"
            @click="shell.setTaskStatus('all')"
          >{{ t('tasks.filterAll') }} <span class="tp-pill-cnt">{{ activeStats.total }}</span></button>
          <button
            type="button"
            class="tp-pill"
            :class="{ 'is-active': shell.taskStatus === 'open' }"
            @click="shell.setTaskStatus('open')"
          >{{ t('tasks.filterOpen') }} <span class="tp-pill-cnt">{{ activeStats.open }}</span></button>
          <button
            type="button"
            class="tp-pill"
            :class="{ 'is-active': shell.taskStatus === 'done' }"
            @click="shell.setTaskStatus('done')"
          >{{ t('tasks.filterDone') }} <span class="tp-pill-cnt">{{ activeStats.done }}</span></button>
        </div>
      </div>

      <div v-if="activeTags.length" class="tp-tags">
        <button
          v-for="item in activeTags"
          :key="item.tag"
          type="button"
          class="tp-tag-chip"
          :class="{ 'is-active': selectedTag.toLowerCase() === item.tag.toLowerCase() }"
          @click="toggleTag(item.tag)"
        >
          <Hash :size="10" :stroke-width="2" />
          <span>{{ item.tag }}</span>
        </button>
      </div>

      <div v-if="activeStats.total > 0" class="tp-stats">
        <div class="tp-stats-text">
          <span>{{ t('tasks.summaryShort', { open: activeStats.open, done: activeStats.done }) }}</span>
          <span class="tp-stats-pct">{{ activePct }}%</span>
        </div>
        <div class="tp-stats-bar" aria-hidden="true">
          <div class="tp-stats-fill" :class="{ 'is-complete': activePct === 100 }" :style="{ width: activePct + '%' }"></div>
        </div>
      </div>
    </div>

    <div class="tp-list-scroll">
      <!-- 当前文档模式 -->
      <template v-if="!isWorkspaceScope">
        <p v-if="activeStats.total === 0" class="tp-empty">{{ t('tasks.emptyDoc') }}</p>
        <div v-else-if="isDocAllCompletedEmpty" class="tp-empty-wrap">
          <p class="tp-empty tp-empty-done">{{ t('tasks.allCompleted') }}</p>
          <button type="button" class="tp-reset-btn" @click="shell.setTaskStatus('all')">{{ t('tasks.showAll') }}</button>
        </div>
        <div v-else-if="!docFilteredGroups.length" class="tp-empty-wrap">
          <template v-if="hasSearchOrTag">
            <p class="tp-empty">{{ t('tasks.emptySearch') }}</p>
            <button type="button" class="tp-reset-btn" @click="clearSearchAndTag">{{ t('tasks.clearFilters') }}</button>
          </template>
          <template v-else-if="shell.taskStatus === 'done'">
            <p class="tp-empty">{{ t('tasks.noDoneYet') }}</p>
            <button type="button" class="tp-reset-btn" @click="shell.setTaskStatus('open')">{{ t('tasks.viewOpen') }}</button>
          </template>
          <template v-else>
            <p class="tp-empty">{{ t('tasks.emptyFiltered') }}</p>
            <button type="button" class="tp-reset-btn" @click="shell.setTaskStatus('all')">{{ t('tasks.showAll') }}</button>
          </template>
        </div>
        <template v-else>
          <section v-for="group in docFilteredGroups" :key="group.id" class="tp-group">
            <button
              type="button"
              class="tp-group-head"
              @click="collapsedGroups[group.id] = !collapsedGroups[group.id]"
            >
              <ChevronRight v-if="collapsedGroups[group.id] || group.allDoneHidden" :size="12" :stroke-width="2" />
              <ChevronDown v-else :size="12" :stroke-width="2" />
              <span class="tp-group-title">{{ group.title || t('tasks.ungrouped') }}</span>
              <span
                class="tp-group-badge"
                :class="{ 'is-complete': group.stats.done === group.stats.total }"
              >
                {{ group.stats.done }}/{{ group.stats.total }}
              </span>
            </button>

            <div v-if="!collapsedGroups[group.id] && group.visibleItems.length" class="tp-items">
              <div
                v-for="item in group.visibleItems"
                :key="item.id"
                class="tp-item"
                :class="{
                  'is-done': item.checked,
                  'is-context': item.isContext,
                  'is-fading-out': fadingPhases['doc:' + item.line] === 'out',
                }"
                :style="{ '--tp-depth': Math.min(item.depth || 0, 4) }"
                @contextmenu="onItemContextMenu($event, item)"
              >
                <button
                  type="button"
                  class="tp-checkbox"
                  :class="{ 'is-done': item.checked }"
                  role="checkbox"
                  :aria-checked="String(item.checked)"
                  :disabled="shell.readMode"
                  @click.stop="onToggleDocItem(item)"
                ></button>
                <button
                  type="button"
                  class="tp-item-btn"
                  :title="item.plainText || item.text"
                  @click="jumpDocItem(item)"
                >
                  <span class="tp-item-text">{{ item.plainText || item.text }}</span>
                  <span v-if="item.childStats?.total" class="tp-sub-count">
                    {{ item.childStats.done }}/{{ item.childStats.total }}
                  </span>
                </button>
              </div>
            </div>
          </section>
        </template>
      </template>

      <!-- 全工作区模式 -->
      <template v-else>
        <p v-if="!shell.dir" class="tp-empty">{{ t('tasks.openFolderFirst') }}</p>
        <p v-else-if="wsError" class="tp-empty tp-error">{{ wsError }}</p>
        <p v-else-if="wsLoading && !wsFiles.length" class="tp-empty">…</p>
        <p v-else-if="activeStats.total === 0" class="tp-empty">{{ t('tasks.emptyWorkspace') }}</p>
        <div v-else-if="isWsAllCompletedEmpty" class="tp-empty-wrap">
          <p class="tp-empty tp-empty-done">{{ t('tasks.allCompleted') }}</p>
          <button type="button" class="tp-reset-btn" @click="shell.setTaskStatus('all')">{{ t('tasks.showAll') }}</button>
        </div>
        <div v-else-if="!wsFilteredFiles.length" class="tp-empty-wrap">
          <template v-if="hasSearchOrTag">
            <p class="tp-empty">{{ t('tasks.emptySearch') }}</p>
            <button type="button" class="tp-reset-btn" @click="clearSearchAndTag">{{ t('tasks.clearFilters') }}</button>
          </template>
          <template v-else-if="shell.taskStatus === 'done'">
            <p class="tp-empty">{{ t('tasks.noDoneYet') }}</p>
            <button type="button" class="tp-reset-btn" @click="shell.setTaskStatus('open')">{{ t('tasks.viewOpen') }}</button>
          </template>
          <template v-else>
            <p class="tp-empty">{{ t('tasks.emptyFiltered') }}</p>
            <button type="button" class="tp-reset-btn" @click="shell.setTaskStatus('all')">{{ t('tasks.showAll') }}</button>
          </template>
        </div>
        <template v-else>
          <section v-for="file in wsFilteredFiles" :key="file.path" class="tp-file">
            <button
              type="button"
              class="tp-file-head"
              :title="file.path"
              @click="collapsedFiles[file.path] = !collapsedFiles[file.path]"
            >
              <ChevronRight v-if="collapsedFiles[file.path]" :size="12" :stroke-width="2" />
              <ChevronDown v-else :size="12" :stroke-width="2" />
              <FileText :size="12" :stroke-width="1.8" class="tp-file-icon" />
              <span class="tp-file-name">{{ stripMdExt(file.name) }}</span>
              <span class="tp-group-badge">{{ file.stats.done }}/{{ file.stats.total }}</span>
            </button>

            <div v-if="!collapsedFiles[file.path]" class="tp-file-body">
              <div v-for="group in file.groups" :key="file.path + '::' + group.id" class="tp-ws-group">
                <div v-if="group.title" class="tp-ws-group-title">{{ group.title }}</div>
                <div
                  v-for="item in group.visibleItems"
                  :key="file.path + ':' + item.line"
                  class="tp-item"
                  :class="{
                    'is-done': item.checked,
                    'is-context': item.isContext,
                    'is-fading-out': fadingPhases['ws:' + file.path + ':' + item.line] === 'out',
                  }"
                  :style="{ '--tp-depth': Math.min(item.depth || 0, 4) }"
                  @contextmenu="onItemContextMenu($event, item, file)"
                >
                  <button
                    type="button"
                    class="tp-checkbox"
                    :class="{ 'is-done': item.checked }"
                    role="checkbox"
                    :aria-checked="String(item.checked)"
                    :disabled="shell.readMode"
                    @click.stop="onToggleWsItem(file, item)"
                  ></button>
                  <button
                    type="button"
                    class="tp-item-btn"
                    :title="item.plainText || item.text"
                    @click="jumpWsItem(file, item)"
                  >
                    <span class="tp-item-text">{{ item.plainText || item.text }}</span>
                    <span v-if="item.childStats?.total" class="tp-sub-count">
                      {{ item.childStats.done }}/{{ item.childStats.total }}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          </section>
        </template>
      </template>
    </div>
  </div>
</template>
