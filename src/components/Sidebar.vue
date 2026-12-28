<script setup>
import { computed, ref, watch, onBeforeUnmount } from 'vue';
import { Search, X } from 'lucide-vue-next';
import { useShellStore } from '../stores/shell.js';
import { t } from '../i18n.js';
import FileTree from './FileTree.vue';
import OutlinePanel from './OutlinePanel.vue';
import KnowledgePanel from './KnowledgePanel.vue';
import TaskPanel from './TaskPanel.vue';

const shell = useShellStore();
const query = ref('');
const replaceText = ref('');
const showReplace = ref(false);
const replacing = ref(false);
const replaceMsg = ref('');
const hits = ref([]);
const searching = ref(false);
const matchCase = ref(false);
const wholeWord = ref(false);
const regexMode = ref(false);
const truncated = ref(false);
const searchError = ref('');
const searchInputEl = ref(null);
const searchFocused = ref(false);
const searchControlsOpen = computed(
  () => searchFocused.value || query.value.trim().length > 0 || showReplace.value || !!replaceMsg.value,
);
let timer = null;
let seq = 0;

async function runSearch() {
  const q = query.value.trim();
  const my = ++seq;
  searchError.value = '';
  if (!q || !shell.dir || !window.studio?.searchFiles) {
    hits.value = [];
    truncated.value = false;
    return;
  }
  searching.value = true;
  try {
    const result = await window.studio.searchFiles(shell.dir, q, {
      matchCase: matchCase.value,
      wholeWord: wholeWord.value,
      regex: regexMode.value,
    });
    // 输入或选项已变化时丢弃过期结果
    if (my !== seq) return;
    hits.value = result.hits || [];
    truncated.value = !!result.truncated;
  } catch (err) {
    if (my !== seq) return;
    hits.value = [];
    truncated.value = false;
    searchError.value = String(err?.message || err);
  } finally {
    if (my === seq) searching.value = false;
  }
}

watch([query, matchCase, wholeWord, regexMode], () => {
  replaceMsg.value = '';
  clearTimeout(timer);
  timer = setTimeout(runSearch, 220);
});

watch(
  () => shell.dir,
  () => {
    clearTimeout(timer);
    seq++;
    hits.value = [];
    truncated.value = false;
    searchError.value = '';
    replaceMsg.value = '';
    if (query.value.trim()) timer = setTimeout(runSearch, 120);
  },
);

onBeforeUnmount(() => {
  clearTimeout(timer);
});

async function runReplaceAll() {
  const q = query.value.trim();
  if (!q || !shell.dir || !window.studio?.replaceInFiles || replacing.value) return;
  const contentHits = hits.value.filter((h) => h.line > 0);
  const fileCount = new Set(contentHits.map((h) => h.path)).size;
  const prompt = t('side.replaceConfirm', {
    q,
    r: replaceText.value,
    files: fileCount || t('side.multipleFiles'),
  });
  const ok = window.studio?.confirm ? await window.studio.confirm(prompt) : window.confirm(prompt);
  if (!ok) return;
  // 批量写盘前先结算当前及分栏未保存修改，避免后续保存静默覆盖批量替换结果
  if (shell.runtime?.settleAllDocuments && !(await shell.runtime.settleAllDocuments())) return;

  replacing.value = true;
  replaceMsg.value = '';
  searchError.value = '';
  try {
    const res = await window.studio.replaceInFiles(shell.dir, q, replaceText.value, {
      matchCase: matchCase.value,
      wholeWord: wholeWord.value,
      regex: regexMode.value,
    });
    if (res?.changedPaths?.length) {
      await shell.runtime?.reloadModifiedFiles?.(res.changedPaths);
    }
    replaceMsg.value = res?.replacements
      ? t('side.replaceDone', { n: res.replacements, files: res.filesChanged })
      : t('side.replaceNone');
    await runSearch();
  } catch (err) {
    searchError.value = String(err?.message || err);
  } finally {
    replacing.value = false;
  }
}

function onSearchFocusOut(event) {
  if (event.currentTarget?.contains(event.relatedTarget)) return;
  searchFocused.value = false;
}

function clearSearch() {
  query.value = '';
  replaceMsg.value = '';
  searchError.value = '';
  searchInputEl.value?.focus();
}

function onSearchKeydown(event) {
  if (event.key !== 'Escape') return;
  event.preventDefault();
  if (query.value) {
    query.value = '';
    replaceMsg.value = '';
    searchError.value = '';
  } else {
    showReplace.value = false;
    searchFocused.value = false;
    searchInputEl.value?.blur();
  }
}
</script>

<template>
  <aside id="sidebar">
    <div class="sidebar-head">
      <div
        class="sidebar-tabs"
        role="tablist"
        :style="{ '--tab-index': Math.max(0, ['files', 'outline', 'tags', 'tasks'].indexOf(shell.side)), '--tab-count': 4 }"
      >
        <button
          class="sb-tab"
          data-view="files"
          role="tab"
          :class="{ 'is-active': shell.side === 'files' }"
          @click="shell.runtime?.selectSide('files')"
        >{{ t('side.files') }}</button>
        <button
          class="sb-tab"
          data-view="outline"
          role="tab"
          :class="{ 'is-active': shell.side === 'outline' }"
          @click="shell.runtime?.selectSide('outline')"
        >{{ t('side.outline') }}</button>
        <button
          class="sb-tab"
          data-view="tags"
          role="tab"
          :class="{ 'is-active': shell.side === 'tags' }"
          @click="shell.runtime?.selectSide('tags')"
        >{{ t('side.tags') }}</button>
        <button
          class="sb-tab"
          data-view="tasks"
          role="tab"
          :class="{ 'is-active': shell.side === 'tasks' }"
          @click="shell.runtime?.selectSide('tasks')"
        >{{ t('side.tasks') }}</button>
      </div>
    </div>
    <div
      v-show="shell.side === 'files'"
      class="file-search-area"
      @focusin="searchFocused = true"
      @focusout="onSearchFocusOut"
    >
      <div id="file-search" class="file-search" :class="{ 'is-loading': searching }">
        <Search :size="14" :stroke-width="1.8" class="file-search-icon" aria-hidden="true" />
        <input
          id="file-search-input"
          ref="searchInputEl"
          v-model="query"
          type="search"
          :placeholder="t('side.searchPlaceholder')"
          :aria-label="t('side.searchAria')"
          @keydown="onSearchKeydown"
        />
        <button
          v-if="query"
          type="button"
          class="file-search-clear"
          :title="t('side.clearSearch')"
          :aria-label="t('side.clearSearch')"
          @click="clearSearch"
        >
          <X :size="13" :stroke-width="2" />
        </button>
      </div>
      <div class="file-search-controls" :class="{ 'is-open': searchControlsOpen }">
        <div class="file-search-opts" role="group" :aria-label="t('side.optsAria')">
          <button
            type="button"
            class="fs-opt"
            :class="{ 'is-on': matchCase }"
            :aria-pressed="matchCase"
            :title="t('side.matchCase')"
            @click="matchCase = !matchCase"
          >Aa</button>
          <button
            type="button"
            class="fs-opt"
            :class="{ 'is-on': wholeWord }"
            :aria-pressed="wholeWord"
            :title="t('side.wholeWord')"
            @click="wholeWord = !wholeWord"
          >{{ t('side.wholeWordBadge') }}</button>
          <button
            type="button"
            class="fs-opt"
            :class="{ 'is-on': regexMode }"
            :aria-pressed="regexMode"
            :title="t('side.regex')"
            @click="regexMode = !regexMode"
          >.*</button>
        </div>
        <button
          id="file-replace-toggle"
          type="button"
          class="fs-replace-toggle"
          :class="{ 'is-on': showReplace }"
          :aria-pressed="showReplace"
          :title="t('side.toggleReplace')"
          @click="showReplace = !showReplace"
        >{{ t('side.replaceShort') }}</button>
      </div>
      <div v-if="showReplace" class="file-replace-row">
        <input
          id="file-replace-input"
          v-model="replaceText"
          type="text"
          :placeholder="t('side.replacePlaceholder')"
          :aria-label="t('side.replacePlaceholder')"
          @keydown.enter="runReplaceAll"
        />
        <button
          type="button"
          class="fs-replace-btn"
          :disabled="!query.trim() || replacing || !shell.dir"
          @click="runReplaceAll"
        >
          {{ replacing ? '…' : t('side.replaceAll') }}
        </button>
      </div>
      <p v-if="replaceMsg" class="file-replace-msg">{{ replaceMsg }}</p>
    </div>
    <FileTree
      v-show="shell.side === 'files'"
      :query="query.trim()"
      :hits="hits"
      :truncated="truncated"
      :error="searchError"
    />
    <OutlinePanel v-show="shell.side === 'outline'" />
    <KnowledgePanel v-show="shell.side === 'tags'" />
    <TaskPanel v-show="shell.side === 'tasks'" />
  </aside>
  <div id="sidebar-split" :title="t('side.resize')"></div>
</template>