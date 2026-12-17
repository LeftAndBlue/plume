<script setup>
import { computed, ref, watch, onUnmounted } from 'vue';
import { FileText, Hash, Link2, RefreshCw, Search, X } from 'lucide-vue-next';
import { useShellStore } from '../stores/shell.js';
import { stripMdExt } from './file-tree-utils.js';
import { filterTagEntries } from '../editor/knowledge-graph.js';
import { t } from '../i18n.js';

const shell = useShellStore();

const tags = ref([]);
const backlinks = ref([]);
const selectedTag = ref('');
const tagQuery = ref('');
const loading = ref(false);
let scanSeq = 0;

const filteredTags = computed(() => filterTagEntries(tags.value, tagQuery.value));

const activeTagEntry = computed(() => {
  if (!selectedTag.value) return null;
  const target = selectedTag.value.toLowerCase();
  return tags.value.find((it) => it.tag.toLowerCase() === target) || null;
});

async function refreshKnowledge() {
  const dir = shell.dir;
  const mySeq = ++scanSeq;
  if (!dir || !window.studio?.scanKnowledgeIndex) {
    tags.value = [];
    backlinks.value = [];
    return;
  }
  loading.value = true;
  try {
    const res = await window.studio.scanKnowledgeIndex(dir, shell.path || null);
    if (mySeq !== scanSeq) return;
    tags.value = Array.isArray(res?.tags) ? res.tags : [];
    backlinks.value = Array.isArray(res?.backlinks) ? res.backlinks : [];
    if (selectedTag.value && !tags.value.some((it) => it.tag.toLowerCase() === selectedTag.value.toLowerCase())) {
      selectedTag.value = '';
    }
  } catch {
    if (mySeq !== scanSeq) return;
    tags.value = [];
    backlinks.value = [];
  } finally {
    if (mySeq === scanSeq) loading.value = false;
  }
}

watch(
  () => [shell.side, shell.dir, shell.path, shell.fileTreeVersion],
  ([side]) => {
    if (side === 'tags') refreshKnowledge();
  },
  { immediate: true },
);

const stopFsWatch = window.studio?.onFsChanged?.(() => {
  if (shell.side === 'tags' && shell.dir) refreshKnowledge();
});
onUnmounted(() => {
  stopFsWatch?.();
});

function toggleTag(tag) {
  selectedTag.value = selectedTag.value === tag ? '' : tag;
}

function jumpHit(hit) {
  shell.runtime?.openSearchHit({
    path: hit.path,
    name: hit.name,
    line: hit.line || 1,
    col: 1,
    text: hit.text || '',
  });
}
</script>

<template>
  <div id="knowledge-panel" class="sb-panel" role="tabpanel">
    <p v-if="!shell.dir" class="ft-empty">
      {{ t('kg.noWorkspace') }}
      <span class="ft-empty-actions">
        <button type="button" @click="shell.runtime?.run('open-folder')">{{ t('tree.openFolder') }}</button>
      </span>
    </p>

    <template v-else>
      <!-- 1. 当前文档反向链接面板 -->
      <section class="kg-section">
        <header class="kg-head">
          <span class="kg-title">
            <Link2 :size="13" :stroke-width="1.8" />
            <span>{{ t('kg.backlinks') }}</span>
            <span class="kg-badge">{{ backlinks.length }}</span>
          </span>
          <button
            type="button"
            class="kg-refresh-btn"
            :class="{ 'is-spinning': loading }"
            :title="t('kg.refresh')"
            :aria-label="t('kg.refresh')"
            @click="refreshKnowledge"
          >
            <RefreshCw :size="12" :stroke-width="1.8" />
          </button>
        </header>

        <p v-if="!shell.path" class="kg-empty">{{ t('kg.unsavedDoc') }}</p>
        <p v-else-if="!backlinks.length" class="kg-empty">{{ t('kg.noBacklinks') }}</p>
        <div v-else class="kg-list">
          <button
            v-for="bl in backlinks"
            :key="bl.path + ':' + bl.line"
            type="button"
            class="ft-row ft-hit kg-backlink-item"
            :title="bl.path"
            @click="jumpHit(bl)"
          >
            <div class="ft-hit-head">
              <span class="ft-icon"><FileText :size="13" :stroke-width="1.8" /></span>
              <span class="ft-name">{{ stripMdExt(bl.name) }}</span>
              <span class="ft-time">{{ t('tree.lineNo', { n: bl.line }) }}</span>
            </div>
            <div v-if="bl.text" class="ft-hit-snippet">{{ bl.text }}</div>
          </button>
        </div>
      </section>

      <!-- 2. 工作区 #tag 聚合视图 -->
      <section class="kg-section">
        <header class="kg-head">
          <span class="kg-title">
            <Hash :size="13" :stroke-width="1.8" />
            <span>{{ t('kg.tags') }}</span>
            <span class="kg-badge">{{ tags.length }}</span>
          </span>
        </header>

        <div v-if="tags.length > 0" class="outline-filter kg-filter">
          <Search :size="12" :stroke-width="1.8" class="outline-filter-icon" />
          <input
            v-model="tagQuery"
            type="search"
            class="outline-filter-input"
            :placeholder="t('kg.filterPlaceholder')"
            :aria-label="t('kg.filterPlaceholder')"
            @keydown.esc="tagQuery = ''"
          />
          <button
            v-if="tagQuery"
            type="button"
            class="outline-filter-clear"
            :title="t('outline.clearFilter')"
            @click="tagQuery = ''"
          >
            <X :size="12" :stroke-width="1.8" />
          </button>
        </div>

        <p v-if="!tags.length" class="kg-empty">{{ t('kg.noTags') }}</p>
        <p v-else-if="!filteredTags.length" class="kg-empty">{{ t('tree.notFound', { q: tagQuery }) }}</p>
        <div v-else class="kg-tag-chips">
          <button
            v-for="item in filteredTags"
            :key="item.tag"
            type="button"
            class="kg-tag-chip"
            :class="{ 'is-active': selectedTag === item.tag }"
            @click="toggleTag(item.tag)"
          >
            <span class="kg-tag-hash">#</span>
            <span class="kg-tag-name">{{ item.tag }}</span>
            <span class="kg-tag-count">{{ item.count }}</span>
          </button>
        </div>

        <div v-if="activeTagEntry" class="kg-tag-files">
          <div class="kg-subhead">
            <span>#{{ activeTagEntry.tag }}</span>
            <span>{{ t('kg.docCount', { n: activeTagEntry.files.length }) }}</span>
          </div>
          <button
            v-for="f in activeTagEntry.files"
            :key="f.path + ':' + f.line"
            type="button"
            class="ft-row"
            data-dir="0"
            :title="f.path"
            @click="jumpHit(f)"
          >
            <span class="ft-icon"><FileText :size="13" :stroke-width="1.8" /></span>
            <span class="ft-name">{{ stripMdExt(f.name) }}</span>
            <span class="ft-time">{{ t('tree.lineNo', { n: f.line }) }}</span>
          </button>
        </div>
      </section>
    </template>
  </div>
</template>
