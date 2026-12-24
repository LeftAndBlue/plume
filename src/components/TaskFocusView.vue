<script setup>
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CornerDownRight,
  FileText,
  Hash,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-vue-next';
import { useShellStore } from '../stores/shell.js';
import { filterTaskGroups, formatTaskInlineHtml } from '../editor/task-model.js';
import { t } from '../i18n.js';

const shell = useShellStore();

const searchQuery = ref('');
const selectedTag = ref('');
const collapsedGroups = reactive(Object.create(null));
const revealedDoneGroups = reactive(Object.create(null));
const expandedNotes = reactive(Object.create(null));

// 新建空分组临时占位：待用户输入该组第一条任务后自动由 shell.docTasks.groups 接管
const pendingEmptyGroups = ref([]);

// 列表区就地新建分组状态（不占用顶部栏）
const creatingGroup = ref(false);
const newGroupTitle = ref('');
const newGroupInputEl = ref(null);

// 各分组底部快速新增任务输入框内容
const draftTasks = reactive(Object.create(null));
const addInputRefs = new Map();

// 双击行内编辑状态
const editingLine = ref(null);
const editingValue = ref('');
const editInputEl = ref(null);

// 「未完成」视图中刚勾选任务的延迟淡出（1.1s 停留供确认/反悔 + 0.4s 淡出动画）
const FADE_HOLD_MS = 1100;
const FADE_TOTAL_MS = 1500;
const fadingPhases = reactive(Object.create(null)); // line -> 'hold' | 'out'
const fadingTimers = new Map(); // line -> { fadeTimer, removeTimer }

function clearFadingLine(line) {
  const rec = fadingTimers.get(line);
  if (rec) {
    clearTimeout(rec.fadeTimer);
    clearTimeout(rec.removeTimer);
    fadingTimers.delete(line);
  }
  delete fadingPhases[line];
}

function clearAllFading() {
  for (const rec of fadingTimers.values()) {
    clearTimeout(rec.fadeTimer);
    clearTimeout(rec.removeTimer);
  }
  fadingTimers.clear();
  for (const key of Object.keys(fadingPhases)) delete fadingPhases[key];
}

function scheduleFadingLine(line) {
  clearFadingLine(line);
  fadingPhases[line] = 'hold';
  const fadeTimer = setTimeout(() => {
    if (fadingPhases[line]) fadingPhases[line] = 'out';
  }, FADE_HOLD_MS);
  const removeTimer = setTimeout(() => {
    clearFadingLine(line);
  }, FADE_TOTAL_MS);
  fadingTimers.set(line, { fadeTimer, removeTimer });
}

onBeforeUnmount(clearAllFading);

const stats = computed(() => shell.docTasks?.stats || { total: 0, done: 0, open: 0 });
const pct = computed(() =>
  stats.value.total > 0 ? Math.round((stats.value.done / stats.value.total) * 100) : 0,
);
const allTags = computed(() => shell.docTasks?.tags || []);
const hasSearchOrTag = computed(() => !!searchQuery.value.trim() || !!selectedTag.value);
const fadingLineSet = computed(() => {
  const keys = Object.keys(fadingPhases);
  if (!keys.length) return null;
  return new Set(keys.map(Number));
});

// 切换文档或切换筛选状态时清理临时空分组、编辑态与淡出定时器
watch(
  () => shell.path,
  () => {
    clearAllFading();
    pendingEmptyGroups.value = [];
    editingLine.value = null;
    editingValue.value = '';
    selectedTag.value = '';
    creatingGroup.value = false;
    newGroupTitle.value = '';
  },
);

watch(
  () => shell.taskStatus,
  () => {
    clearAllFading();
  },
);

// 一旦某临时空分组已经拥有真实任务或标题已被删除，则自动移除占位
watch(
  () => shell.docTasks,
  (model) => {
    if (!pendingEmptyGroups.value.length) return;
    const realGroupLines = new Set((model?.groups || []).map((g) => g.headingLine));
    const headingLines = new Set((model?.headings || []).map((h) => h.line));
    pendingEmptyGroups.value = pendingEmptyGroups.value.filter(
      (pg) => !realGroupLines.has(pg.headingLine) && headingLines.has(pg.headingLine),
    );
  },
);

const filteredGroups = computed(() => {
  const realGroups = shell.docTasks?.groups || [];
  const filtered = filterTaskGroups(realGroups, {
    status: shell.taskStatus,
    hideDone: false,
    query: searchQuery.value,
    tag: selectedTag.value,
    keepLines: shell.taskStatus === 'open' ? fadingLineSet.value : null,
  });

  // 临时展开「已全部完成」摘要组时，展示该组全部原条目
  const mapped = filtered.map((g) => {
    if (g.allDoneHidden && revealedDoneGroups[g.id]) {
      return {
        ...g,
        visibleItems: g.items.map((it) => ({ ...it, isContext: false })),
        isRevealedDone: true,
      };
    }
    return { ...g, isRevealedDone: false };
  });

  // 附加刚创建尚未填任务的空分组（无搜索/标签过滤时显示，便于立即录入）
  if (!searchQuery.value.trim() && !selectedTag.value) {
    for (const pg of pendingEmptyGroups.value) {
      mapped.push({
        ...pg,
        items: [],
        visibleItems: [],
        stats: { total: 0, done: 0, open: 0 },
        hiddenDoneCount: 0,
        allDoneHidden: false,
        isRevealedDone: false,
        isPendingEmpty: true,
      });
    }
  }

  return mapped;
});

// 全部完成空状态：当前在「未完成」视图、文档有任务且已全部完成、无搜索/标签过滤、无淡出中项、无临时新建分组
const isAllCompletedEmpty = computed(
  () =>
    shell.taskStatus === 'open' &&
    stats.value.total > 0 &&
    stats.value.open === 0 &&
    !hasSearchOrTag.value &&
    !fadingLineSet.value &&
    !pendingEmptyGroups.value.length &&
    !creatingGroup.value,
);

function setAddInputRef(groupId, el) {
  if (el) addInputRefs.set(groupId, el);
  else addInputRefs.delete(groupId);
}

function toggleGroupCollapse(id) {
  collapsedGroups[id] = !collapsedGroups[id];
}

function toggleRevealDoneGroup(id) {
  revealedDoneGroups[id] = !revealedDoneGroups[id];
}

function toggleNotes(line) {
  expandedNotes[line] = !expandedNotes[line];
}

function toggleTag(tag) {
  selectedTag.value = selectedTag.value.toLowerCase() === tag.toLowerCase() ? '' : tag;
}

function onTaskBodyClick(e) {
  const chip = e.target?.closest?.('.tf-tag-chip');
  if (chip?.dataset?.tag) {
    e.stopPropagation();
    toggleTag(chip.dataset.tag);
  }
}

function onToggleTask(item) {
  if (shell.readMode) return;
  const nextChecked = !item.checked;
  if (shell.taskStatus === 'open') {
    if (nextChecked) scheduleFadingLine(item.line);
    else clearFadingLine(item.line);
  }
  const ok = shell.runtime?.tasks?.toggleDocTask(item.line, nextChecked);
  if (!ok) clearFadingLine(item.line);
}

function onDeleteTask(item) {
  if (shell.readMode) return;
  if (editingLine.value === item.line) cancelEdit();
  clearAllFading();
  shell.runtime?.tasks?.deleteDocTask(item.line);
}

function startEdit(item) {
  if (shell.readMode) return;
  editingLine.value = item.line;
  editingValue.value = item.text;
  nextTick(() => {
    const el = Array.isArray(editInputEl.value) ? editInputEl.value[0] : editInputEl.value;
    if (el) {
      el.focus();
      el.select();
    }
  });
}

function commitEdit(item) {
  if (editingLine.value !== item.line) return;
  const next = editingValue.value.trim();
  editingLine.value = null;
  if (next && next !== item.text) {
    shell.runtime?.tasks?.editDocTask(item.line, next);
  }
}

function cancelEdit() {
  editingLine.value = null;
  editingValue.value = '';
}

function submitQuickTask(group) {
  if (shell.readMode) return;
  const text = String(draftTasks[group.id] || '').trim();
  if (!text) return;
  const res = shell.runtime?.tasks?.addDocTask(group, text);
  if (res) {
    draftTasks[group.id] = '';
    nextTick(() => {
      const el = addInputRefs.get(group.id);
      if (el) el.focus();
    });
  }
}

function openNewGroup() {
  if (shell.readMode) return;
  creatingGroup.value = true;
  newGroupTitle.value = '';
  nextTick(() => {
    const el = newGroupInputEl.value;
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.focus();
    }
  });
}

function cancelNewGroup() {
  creatingGroup.value = false;
  newGroupTitle.value = '';
}

function commitNewGroup() {
  if (!creatingGroup.value || shell.readMode) return;
  const title = newGroupTitle.value.trim();
  creatingGroup.value = false;
  newGroupTitle.value = '';
  if (!title) return;
  const created = shell.runtime?.tasks?.addDocGroup(title);
  if (!created) return;
  const gid = `heading-${created.headingLine}`;
  pendingEmptyGroups.value = [
    ...pendingEmptyGroups.value,
    {
      id: gid,
      title: created.title,
      level: created.level,
      headingLine: created.headingLine,
      insertAfterLine: created.headingLine,
      defaultMarker: '-',
    },
  ];
  if (shell.taskStatus === 'done') {
    shell.setTaskStatus('open');
  }
  nextTick(() => {
    const input = addInputRefs.get(gid);
    if (input) {
      input.scrollIntoView({ behavior: 'smooth', block: 'center' });
      input.focus();
    }
  });
}

function jumpToLine(line) {
  shell.runtime?.tasks?.jumpToDocTaskLine(line, { exitFocus: true });
}

function exitFocus() {
  shell.runtime?.run('task-focus-mode');
}

function clearSearchAndTag() {
  searchQuery.value = '';
  selectedTag.value = '';
}

function isEditableTarget(el) {
  return el instanceof Element && !!el.closest("input, textarea, [contenteditable='true']");
}

function onViewContextMenu(e) {
  if (isEditableTarget(e.target)) return;
  e.preventDefault();
}

function onTaskContextMenu(e, item) {
  if (isEditableTarget(e.target)) return;
  const menu = shell.runtime?.contextMenu;
  if (!menu) {
    e.preventDefault();
    return;
  }
  const items = [];
  if (!shell.readMode) {
    items.push(
      {
        label: item.checked ? t('tasks.markOpen') : t('tasks.markDone'),
        action: () => onToggleTask(item),
      },
      {
        label: t('tasks.editTask'),
        action: () => startEdit(item),
      },
    );
  }
  items.push(
    {
      label: t('tasks.copyTask'),
      action: () => shell.runtime?.fileOps?.copyText?.(item.plainText || item.text, t('tasks.copied')),
    },
    {
      label: t('tasks.jumpToLine', { n: item.line }),
      action: () => jumpToLine(item.line),
    },
  );
  if (!shell.readMode) {
    items.push(
      { separator: true },
      {
        label: t('tasks.deleteTask'),
        danger: true,
        action: () => onDeleteTask(item),
      },
    );
  }
  menu(e, items);
}
</script>

<template>
  <section class="tf-view" role="region" :aria-label="t('status.taskFocusMode')" @contextmenu="onViewContextMenu">
    <header class="tf-header">
      <div class="tf-header-inner">
        <!-- 第一行：无底色返回 + 模式名 ｜ 实心主按钮「+ 新建分组」 -->
        <div class="tf-nav-row">
          <div class="tf-nav-left">
            <button
              type="button"
              class="tf-back-btn"
              :title="t('tasks.backToEditor')"
              :aria-label="t('tasks.backToEditor')"
              @click="exitFocus"
            >
              <ArrowLeft :size="16" :stroke-width="2" />
              <span>{{ t('tasks.backToEditor') }}</span>
            </button>
            <span v-if="shell.readMode" class="tf-readonly-badge">{{ t('tasks.readonlyBadge') }}</span>
          </div>
          <button
            v-if="!shell.readMode"
            type="button"
            class="tf-btn tf-btn-primary"
            @click="openNewGroup"
          >
            <Plus :size="14" :stroke-width="2.2" />
            <span>{{ t('tasks.addGroup') }}</span>
          </button>
        </div>

        <!-- 第二行：独立进度条 + 右侧已完成数量（无百分比） -->
        <div v-if="stats.total > 0" class="tf-progress-row">
          <div class="tf-progress-track" aria-hidden="true">
            <div class="tf-progress-fill" :class="{ 'is-complete': pct === 100 }" :style="{ width: pct + '%' }"></div>
          </div>
          <span class="tf-progress-text">{{ t('tasks.progressCount', { done: stats.done, total: stats.total }) }}</span>
        </div>

        <!-- 第三行：带数量的筛选段 ｜ 搜索框 -->
        <div class="tf-toolbar">
          <div class="tf-seg" role="group">
            <button
              type="button"
              class="tf-seg-btn"
              :class="{ 'is-active': shell.taskStatus === 'all' }"
              @click="shell.setTaskStatus('all')"
            >
              <span>{{ t('tasks.filterAll') }}</span>
              <span class="tf-seg-count">{{ stats.total }}</span>
            </button>
            <button
              type="button"
              class="tf-seg-btn"
              :class="{ 'is-active': shell.taskStatus === 'open' }"
              @click="shell.setTaskStatus('open')"
            >
              <span>{{ t('tasks.filterOpen') }}</span>
              <span class="tf-seg-count">{{ stats.open }}</span>
            </button>
            <button
              type="button"
              class="tf-seg-btn"
              :class="{ 'is-active': shell.taskStatus === 'done' }"
              @click="shell.setTaskStatus('done')"
            >
              <span>{{ t('tasks.filterDone') }}</span>
              <span class="tf-seg-count">{{ stats.done }}</span>
            </button>
          </div>

          <div class="tf-search-box">
            <Search :size="13" :stroke-width="1.8" class="tf-search-icon" />
            <input
              v-model="searchQuery"
              type="text"
              class="tf-search-input"
              :placeholder="t('tasks.searchPlaceholder')"
              :aria-label="t('tasks.searchAria')"
            />
            <button
              v-if="searchQuery"
              type="button"
              class="tf-search-clear"
              :title="t('tasks.clearSearch')"
              :aria-label="t('tasks.clearSearch')"
              @click="searchQuery = ''"
            >
              <X :size="12" :stroke-width="2" />
            </button>
          </div>
        </div>

        <!-- 标签胶囊行（存在 #标签 时展示） -->
        <div v-if="allTags.length" class="tf-tags-bar">
          <button
            v-for="item in allTags"
            :key="item.tag"
            type="button"
            class="tf-filter-tag"
            :class="{ 'is-active': selectedTag.toLowerCase() === item.tag.toLowerCase() }"
            @click="toggleTag(item.tag)"
          >
            <Hash :size="11" :stroke-width="2" />
            <span>{{ item.tag }}</span>
            <span class="tf-filter-tag-cnt">{{ item.count }}</span>
          </button>
          <button
            v-if="selectedTag"
            type="button"
            class="tf-filter-tag tf-filter-tag-clear"
            :title="t('tasks.clearTag')"
            @click="selectedTag = ''"
          >
            <X :size="11" :stroke-width="2" />
          </button>
        </div>
      </div>
    </header>

    <div class="tf-body">
      <div class="tf-body-inner">
        <div v-if="stats.total === 0 && !pendingEmptyGroups.length && !creatingGroup" class="tf-empty">
          <p class="tf-empty-title">{{ t('tasks.emptyDoc') }}</p>
          <p class="tf-empty-hint">{{ t('tasks.emptyDocHint') }}</p>
          <div class="tf-empty-actions">
            <button v-if="!shell.readMode" type="button" class="tf-btn tf-btn-primary" @click="openNewGroup">
              <Plus :size="14" :stroke-width="2" />
              <span>{{ t('tasks.addGroup') }}</span>
            </button>
            <button type="button" class="tf-btn" @click="exitFocus">
              <ArrowLeft :size="14" :stroke-width="1.8" />
              <span>{{ t('tasks.backToEditor') }}</span>
            </button>
          </div>
        </div>

        <div v-else-if="isAllCompletedEmpty" class="tf-empty tf-empty-done">
          <CheckCircle2 :size="36" :stroke-width="1.6" class="tf-empty-done-icon" />
          <p class="tf-empty-title">{{ t('tasks.allCompleted') }}</p>
          <p class="tf-empty-hint">{{ t('tasks.allCompletedHint', { n: stats.total }) }}</p>
          <div class="tf-empty-actions">
            <button type="button" class="tf-btn" @click="shell.setTaskStatus('all')">
              {{ t('tasks.showAll') }}
            </button>
          </div>
        </div>

        <div v-else-if="!filteredGroups.length && !creatingGroup" class="tf-empty">
          <template v-if="hasSearchOrTag">
            <p class="tf-empty-title">{{ t('tasks.emptySearch') }}</p>
            <div class="tf-empty-actions">
              <button type="button" class="tf-btn tf-btn-primary" @click="clearSearchAndTag">
                {{ t('tasks.clearFilters') }}
              </button>
            </div>
          </template>
          <template v-else-if="shell.taskStatus === 'done'">
            <p class="tf-empty-title">{{ t('tasks.noDoneYet') }}</p>
            <div class="tf-empty-actions">
              <button type="button" class="tf-btn" @click="shell.setTaskStatus('open')">
                {{ t('tasks.viewOpen') }}
              </button>
            </div>
          </template>
          <template v-else>
            <p class="tf-empty-title">{{ t('tasks.emptyFiltered') }}</p>
            <div class="tf-empty-actions">
              <button type="button" class="tf-btn tf-btn-primary" @click="shell.setTaskStatus('all')">
                {{ t('tasks.showAll') }}
              </button>
            </div>
          </template>
        </div>

        <article
          v-for="group in filteredGroups"
          v-else
          :key="group.id"
          class="tf-group"
          :class="{ 'is-all-done': group.stats.total > 0 && group.stats.done === group.stats.total }"
        >
          <!-- 整组均已完成且被过滤时，默认显示紧凑一行摘要 -->
          <div v-if="group.allDoneHidden && !group.isRevealedDone" class="tf-group-done-banner">
            <button
              type="button"
              class="tf-group-done-toggle"
              @click="toggleRevealDoneGroup(group.id)"
            >
              <ChevronRight :size="14" :stroke-width="2" />
              <span class="tf-group-done-title">{{ group.title || t('tasks.ungrouped') }}</span>
              <span class="tf-group-done-pill">{{ t('tasks.allDoneCollapsed', { n: group.hiddenDoneCount }) }}</span>
              <span class="tf-group-done-action">{{ t('tasks.expandGroup') }}</span>
            </button>
          </div>

          <template v-else>
            <header class="tf-group-head" :data-level="group.level || 2">
              <button
                type="button"
                class="tf-group-collapse"
                :title="collapsedGroups[group.id] ? t('tasks.expandGroup') : t('tasks.collapseGroup')"
                @click="toggleGroupCollapse(group.id)"
              >
                <ChevronRight v-if="collapsedGroups[group.id]" :size="15" :stroke-width="2" />
                <ChevronDown v-else :size="15" :stroke-width="2" />
              </button>
              <h2
                class="tf-group-title"
                :class="{ 'is-clickable': group.headingLine > 0 }"
                @click="group.headingLine > 0 && jumpToLine(group.headingLine)"
              >
                {{ group.title || t('tasks.ungrouped') }}
              </h2>
              <span
                v-if="group.stats.total > 0"
                class="tf-group-badge"
                :class="{ 'is-complete': group.stats.done === group.stats.total }"
              >
                {{ group.stats.done }}/{{ group.stats.total }}
              </span>
              <button
                v-if="group.isRevealedDone"
                type="button"
                class="tf-group-recollapse"
                @click="toggleRevealDoneGroup(group.id)"
              >
                {{ t('tasks.collapseGroup') }}
              </button>
            </header>

            <div v-show="!collapsedGroups[group.id]" class="tf-group-content">
              <ul v-if="group.visibleItems.length" class="tf-list">
                <li
                  v-for="item in group.visibleItems"
                  :key="item.id"
                  class="tf-item"
                  :class="{
                    'is-done': item.checked,
                    'is-context': item.isContext,
                    'is-editing': editingLine === item.line,
                    'is-just-done': fadingPhases[item.line] === 'hold',
                    'is-fading-out': fadingPhases[item.line] === 'out',
                  }"
                  :style="{ '--tf-depth': Math.min(item.depth || 0, 5) }"
                >
                  <div class="tf-item-row" @contextmenu="onTaskContextMenu($event, item)">
                    <button
                      type="button"
                      class="tf-checkbox"
                      :class="{ 'is-done': item.checked }"
                      role="checkbox"
                      :aria-checked="String(item.checked)"
                      :disabled="shell.readMode"
                      :title="item.checked ? t('tasks.markOpen') : t('tasks.markDone')"
                      @click="onToggleTask(item)"
                    ></button>

                    <div class="tf-item-main">
                      <input
                        v-if="editingLine === item.line"
                        ref="editInputEl"
                        v-model="editingValue"
                        type="text"
                        class="tf-edit-input"
                        @keydown.enter.prevent="commitEdit(item)"
                        @keydown.esc.prevent="cancelEdit"
                        @blur="commitEdit(item)"
                      />
                      <span
                        v-else
                        class="tf-item-text"
                        :title="shell.readMode ? '' : t('tasks.editHint')"
                        @dblclick="startEdit(item)"
                        @click="onTaskBodyClick"
                        v-html="formatTaskInlineHtml(item.text)"
                      ></span>

                      <span
                        v-if="item.childStats && item.childStats.total > 0"
                        class="tf-sub-badge"
                        :class="{ 'is-complete': item.childStats.done === item.childStats.total }"
                        :title="t('tasks.subtasks', item.childStats)"
                      >
                        {{ item.childStats.done }}/{{ item.childStats.total }}
                      </span>

                      <span v-if="item.isContext" class="tf-context-badge">
                        {{ t('tasks.contextHint') }}
                      </span>
                    </div>

                    <div class="tf-item-ops">
                      <button
                        v-if="item.notes && item.notes.length"
                        type="button"
                        class="tf-op-btn tf-note-btn"
                        :class="{ 'is-open': expandedNotes[item.line] }"
                        :title="t('tasks.notesToggle', { n: item.notes.length })"
                        @click="toggleNotes(item.line)"
                      >
                        <CornerDownRight :size="12" :stroke-width="1.8" />
                        <span>{{ item.notes.length }}</span>
                      </button>
                      <button
                        type="button"
                        class="tf-op-btn"
                        :title="t('tasks.jumpToLine', { n: item.line })"
                        :aria-label="t('tasks.jumpToLine', { n: item.line })"
                        @click="jumpToLine(item.line)"
                      >
                        <FileText :size="13" :stroke-width="1.8" />
                      </button>
                      <button
                        v-if="!shell.readMode"
                        type="button"
                        class="tf-op-btn tf-op-danger"
                        :title="t('tasks.deleteTask')"
                        :aria-label="t('tasks.deleteTask')"
                        @click="onDeleteTask(item)"
                      >
                        <Trash2 :size="13" :stroke-width="1.8" />
                      </button>
                    </div>
                  </div>

                  <div v-if="item.notes && item.notes.length && expandedNotes[item.line]" class="tf-notes">
                    <p v-for="note in item.notes" :key="note.line" class="tf-note-line">
                      {{ note.text }}
                    </p>
                  </div>
                </li>
              </ul>

              <form
                v-if="!shell.readMode && shell.taskStatus !== 'done'"
                class="tf-quick-add"
                @submit.prevent="submitQuickTask(group)"
              >
                <Plus :size="14" :stroke-width="2" class="tf-quick-add-icon" />
                <input
                  :ref="(el) => setAddInputRef(group.id, el)"
                  v-model="draftTasks[group.id]"
                  type="text"
                  class="tf-quick-add-input"
                  :placeholder="t('tasks.addTaskPlaceholder')"
                />
              </form>
            </div>
          </template>
        </article>

        <!-- 就地新建分组（直接融入列表流，不占顶部空间） -->
        <article v-if="creatingGroup" class="tf-group tf-group-creating">
          <header class="tf-group-head">
            <ChevronDown :size="15" :stroke-width="2" class="tf-group-creating-chevron" />
            <input
              ref="newGroupInputEl"
              v-model="newGroupTitle"
              type="text"
              class="tf-group-title-input"
              :placeholder="t('tasks.addGroupPlaceholder')"
              @keydown.enter.prevent="commitNewGroup"
              @keydown.esc.prevent="cancelNewGroup"
              @blur="commitNewGroup"
            />
          </header>
        </article>
      </div>
    </div>
  </section>
</template>
