<script setup>
import { computed, onBeforeUnmount, reactive, watch } from 'vue';
import { useShellStore } from '../stores/shell.js';
import { computeWordGoalProgress } from '../editor/extrasText.js';
import { t } from '../i18n.js';

const shell = useShellStore();
const run = (cmd) => shell.runtime?.run(cmd);

const popState = reactive({ side: false, source: false, tabs: false, read: false, task: false });
const popTimers = Object.create(null);

function triggerPop(key) {
  if (typeof document === 'undefined' || !document.body?.classList.contains('motion-ready')) return;
  if (popTimers[key]) {
    clearTimeout(popTimers[key]);
    popTimers[key] = 0;
  }
  popState[key] = false;
  requestAnimationFrame(() => {
    popState[key] = true;
    popTimers[key] = setTimeout(() => {
      popState[key] = false;
      popTimers[key] = 0;
    }, 340);
  });
}

watch(() => shell.sidebarOpen, () => triggerPop('side'));
watch(() => shell.sourceMode, () => triggerPop('source'));
watch(() => shell.tabsVisible, () => triggerPop('tabs'));
watch(() => shell.readMode, () => triggerPop('read'));
watch(() => shell.taskFocusMode, () => triggerPop('task'));

onBeforeUnmount(() => {
  for (const key of Object.keys(popTimers)) {
    if (popTimers[key]) clearTimeout(popTimers[key]);
  }
});

const goalInfo = computed(() => computeWordGoalProgress(shell.words, shell.wordGoal));
const readMins = computed(() => (shell.words <= 0 ? 0 : Math.max(1, Math.ceil(shell.words / 400))));
const taskStats = computed(() => shell.docTasks?.stats || { total: 0, done: 0, open: 0 });
const formatBadge = computed(() => {
  const enc = String(shell.encoding || 'utf-8').toUpperCase();
  const eol = shell.eol === '\r\n' ? 'CRLF' : 'LF';
  return `${enc} · ${eol}`;
});
</script>

<template>
  <footer id="statusbar" @contextmenu.prevent>
    <!-- 左下角照 Typora 排两个：左边开合侧栏，右边切源代码模式 -->
    <button
      id="st-side"
      class="st-tool"
      :class="{ 'is-on': shell.sidebarOpen, 'is-pop': popState.side }"
      :title="t('status.toggleSidebar')"
      :aria-label="t('status.toggleSidebarAria')"
      :aria-pressed="shell.sidebarOpen"
      @click="run('toggle-sidebar')"
    >
      <svg
        class="st-icon st-icon-side"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path class="st-pane-fill" d="M5 3H9V21H5A2 2 0 0 1 3 19V5A2 2 0 0 1 5 3Z" stroke="none" fill="currentColor" />
        <rect x="3" y="3" width="18" height="18" rx="2" />
        <path class="st-pane-divider" d="M9 3v18" />
      </svg>
    </button>
    <button
      id="st-source"
      class="st-tool st-tool-code"
      :class="{ 'is-on': shell.sourceMode, 'is-pop': popState.source }"
      :title="t('status.sourceMode')"
      :aria-label="t('status.sourceModeAria')"
      :aria-pressed="shell.sourceMode"
      @click="run('source-mode')"
    >
      <svg
        class="st-icon st-icon-code"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <polyline class="st-code-left" points="8 6 2 12 8 18" />
        <path class="st-code-slash" d="M14 5.5L10 18.5" />
        <polyline class="st-code-right" points="16 18 22 12 16 6" />
      </svg>
    </button>
    <!-- 标签栏收起后的恢复入口，和标签栏左端的隐藏按钮共用同一个命令 -->
    <button
      id="st-tabs"
      class="st-tool"
      :class="{ 'is-on': shell.tabsVisible, 'is-pop': popState.tabs }"
      :title="t('status.toggleTabs')"
      :aria-label="t('status.toggleTabsAria')"
      :aria-pressed="shell.tabsVisible"
      @click="run('toggle-tabs')"
    >
      <svg
        class="st-icon st-icon-tabs"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path class="st-pane-fill" d="M3 9V5A2 2 0 0 1 5 3H19A2 2 0 0 1 21 5V9Z" stroke="none" fill="currentColor" />
        <rect x="3" y="3" width="18" height="18" rx="2" />
        <path class="st-pane-divider" d="M3 9h18" />
      </svg>
    </button>
    <button
      id="st-read"
      class="st-tool"
      :class="{ 'is-on': shell.readMode, 'is-pop': popState.read }"
      :title="t('status.readModeTitle')"
      :aria-label="t('status.readModeAria')"
      :aria-pressed="shell.readMode"
      @click="run('read-mode')"
    >
      <svg
        class="st-icon st-icon-read"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path class="st-book-page st-book-left" d="M12 7a4 4 0 0 0-4-4H3a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h6a3 3 0 0 1 3 3" />
        <path class="st-book-page st-book-right" d="M12 7a4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3" />
        <path class="st-book-spine" d="M12 7v14" />
      </svg>
    </button>
    <button
      id="st-task"
      class="st-tool"
      :class="{ 'is-on': shell.taskFocusMode, 'is-pop': popState.task }"
      :title="t('status.taskFocusMode')"
      :aria-label="t('status.taskFocusModeAria')"
      :aria-pressed="shell.taskFocusMode"
      @click="run('task-focus-mode')"
    >
      <svg
        class="st-icon st-icon-task"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <rect class="st-task-fill" x="3.5" y="4" width="17" height="16" rx="2.5" stroke="none" fill="currentColor" />
        <rect class="st-task-box" x="3.5" y="4" width="17" height="16" rx="2.5" />
        <path class="st-task-check" d="M8.5 12l2.3 2.3 4.7-4.8" />
      </svg>
    </button>
    <Transition name="st-read-pill">
      <span v-if="shell.readMode" class="st-read-pill">{{ t('status.readMode') }}</span>
    </Transition>
    <Transition name="st-read-pill">
      <span v-if="shell.taskFocusMode" class="st-read-pill">{{ t('status.taskFocusPill') }}</span>
    </Transition>
    <span class="st-spacer"></span>
    <button
      v-if="shell.saveError"
      id="st-save-error"
      class="st-save-error"
      :title="shell.saveError + '\n' + t('status.retrySave')"
      @click="run('save')"
    >
      {{ t('status.saveError') }}
    </button>
    <button
      v-if="taskStats.total > 0"
      id="st-task-progress"
      type="button"
      class="st-task-progress"
      :class="{ 'is-complete': taskStats.done === taskStats.total }"
      :title="t('status.taskProgressTitle')"
      @click="run('task-focus-mode')"
    >
      ☑ {{ taskStats.done }}/{{ taskStats.total }}
    </button>
    <span id="st-count" :class="{ 'has-goal': goalInfo.goal > 0, 'is-reached': goalInfo.reached }" :title="t('status.countTitle')">
      <template v-if="goalInfo.goal > 0">
        {{ t('status.wordsGoal', { n: shell.words.toLocaleString(), g: goalInfo.goal.toLocaleString(), p: goalInfo.percent }) }}
        <span class="st-goal-bar" aria-hidden="true"><span class="st-goal-fill" :style="{ width: goalInfo.percent + '%' }"></span></span>
      </template>
      <template v-else>{{ t('status.words', { n: shell.words.toLocaleString() }) }}</template>
    </span>
    <span v-if="readMins > 0" class="st-meta" :title="t('status.readMinsTitle')">{{ t('status.readMins', { m: readMins }) }}</span>
    <span id="st-lines">{{ t('status.lines', { n: shell.lines.toLocaleString() }) }}</span>
    <span id="st-cursor" class="st-meta" :title="t('status.cursorTitle')">{{ t('status.cursor', { line: shell.cursorLine, col: shell.cursorCol }) }}</span>
    <span id="st-format" class="st-meta" :title="t('status.formatTitle')">{{ formatBadge }}</span>
    <span id="st-hint" :class="{ 'is-flash': !!shell.hint }">{{ shell.hint }}</span>
  </footer>
</template>
