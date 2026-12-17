<script setup>
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue';
import { ArrowUp } from 'lucide-vue-next';
import { useShellStore } from '../stores/shell.js';
import { t } from '../i18n.js';

const shell = useShellStore();
const progress = ref(0);
const showBackTop = ref(false);
const tocHovered = ref(false);
const tocList = ref(null);

let scrollerEl = null;
let rafId = 0;
let observer = null;

function syncScroll() {
  rafId = 0;
  if (!scrollerEl) return;
  const max = scrollerEl.scrollHeight - scrollerEl.clientHeight;
  if (max <= 40) {
    progress.value = 0;
    showBackTop.value = false;
    return;
  }
  const top = scrollerEl.scrollTop;
  progress.value = Math.max(0, Math.min(1, top / max));
  showBackTop.value = top > 360;
}

function onScroll() {
  if (!rafId) rafId = requestAnimationFrame(syncScroll);
}

function bindScroller() {
  const el = document.querySelector('#editor-host .cm-scroller');
  if (el === scrollerEl) return;
  if (scrollerEl) scrollerEl.removeEventListener('scroll', onScroll);
  scrollerEl = el;
  if (scrollerEl) {
    scrollerEl.addEventListener('scroll', onScroll, { passive: true });
    syncScroll();
  }
}

onMounted(() => {
  bindScroller();
  const host = document.getElementById('editor-host');
  if (host) {
    observer = new MutationObserver(() => bindScroller());
    observer.observe(host, { childList: true, subtree: false });
  }
});

onBeforeUnmount(() => {
  if (rafId) cancelAnimationFrame(rafId);
  if (scrollerEl) scrollerEl.removeEventListener('scroll', onScroll);
  observer?.disconnect();
});

const showTocRail = computed(
  () => !shell.sidebarOpen && !shell.splitPath && !shell.sourceMode && shell.outlineItems.length >= 2,
);

const minLevel = computed(() =>
  shell.outlineItems.reduce((m, item) => Math.min(m, item.level || 6), 6),
);

function jump(item, index) {
  shell.runtime?.outlineJump?.(item.pos, index);
}

function backToTop() {
  if (!scrollerEl) return;
  scrollerEl.scrollTo({ top: 0, behavior: 'smooth' });
}

// 打开悬浮目录时将当前标题滚到可视区居中；已展开时仅在滚出可视区时带回，避免点击条目时在鼠标下跳动。
async function scrollCurrentIntoView(center = false) {
  await nextTick();
  const box = tocList.value;
  const lit = box?.querySelector('.floating-toc-item.is-current');
  if (!box || !lit) return;
  const r = lit.getBoundingClientRect();
  const b = box.getBoundingClientRect();
  if (r.height === 0 || b.height === 0) return;
  if (center) {
    box.scrollTop = Math.max(0, box.scrollTop + (r.top - b.top) - (b.height - r.height) / 2);
  } else if (r.top < b.top + 4) {
    box.scrollTop -= b.top - r.top + 8;
  } else if (r.bottom > b.bottom - 4) {
    box.scrollTop += r.bottom - b.bottom + 8;
  }
}

watch(tocHovered, (open) => {
  if (open) scrollCurrentIntoView(true);
});

watch(
  () => shell.path,
  () => {
    progress.value = 0;
    showBackTop.value = false;
    nextTick(() => {
      syncScroll();
      onScroll();
    });
  },
);

watch(
  () => shell.outlineCurrent,
  () => {
    if (tocHovered.value) scrollCurrentIntoView(false);
  },
);
</script>

<template>
  <!-- 顶部 2px 极细阅读进度条 -->
  <div class="reading-progress" :class="{ 'is-visible': progress > 0.005 }" aria-hidden="true">
    <div class="reading-progress-fill" :style="{ transform: `scaleX(${progress})` }"></div>
  </div>

  <!-- 侧栏收起时右侧留白区的极简悬浮迷你大纲 -->
  <aside
    v-if="showTocRail"
    class="floating-toc"
    :class="{ 'is-open': tocHovered }"
    :aria-label="t('overlay.tocAria')"
    @mouseenter="tocHovered = true"
    @mouseleave="tocHovered = false"
  >
    <div class="floating-toc-rail" aria-hidden="true">
      <span
        v-for="(item, index) in shell.outlineItems.slice(0, 32)"
        :key="item.key"
        class="floating-toc-tick"
        :class="{
          'is-current':
            shell.outlineCurrent === index ||
            (index === 31 && shell.outlineCurrent >= 31),
        }"
        :style="{ width: Math.max(6, 16 - (item.level - minLevel) * 3) + 'px' }"
      ></span>
    </div>
    <div class="floating-toc-card">
      <div class="floating-toc-head">{{ t('overlay.toc') }}</div>
      <div ref="tocList" class="floating-toc-list">
        <button
          v-for="(item, index) in shell.outlineItems"
          :key="item.key"
          type="button"
          class="floating-toc-item"
          :class="{ 'is-current': shell.outlineCurrent === index }"
          :style="{ paddingLeft: 10 + (item.level - minLevel) * 11 + 'px' }"
          :title="item.text"
          @mousedown.prevent
          @click="jump(item, index)"
        >
          {{ item.text }}
        </button>
      </div>
    </div>
  </aside>

  <!-- 滚动离开顶部后的轻量回到顶部按钮 -->
  <button
    v-show="showBackTop"
    type="button"
    class="back-to-top"
    :title="t('overlay.backTop')"
    :aria-label="t('overlay.backTop')"
    @click="backToTop"
  >
    <ArrowUp :size="15" :stroke-width="2" />
  </button>
</template>
