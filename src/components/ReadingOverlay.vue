<script setup>
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue';
import {
  AArrowDown,
  AArrowUp,
  ArrowUp,
  FoldHorizontal,
  Palette,
  Pin,
  PinOff,
  RefreshCw,
  SaveAll,
  Search,
  SlidersHorizontal,
  UnfoldHorizontal,
} from 'lucide-vue-next';
import { useShellStore } from '../stores/shell.js';
import { getAppearance, stepPageWidth } from '../editor/theme.js';
import { FONT_SIZE_MAX, FONT_SIZE_MIN } from '../editor/jump-history.js';
import { t } from '../i18n.js';

const shell = useShellStore();
const showProgress = ref(false);
const progressFillEl = ref(null);
const showBackTop = ref(false);
const tocHovered = ref(false);
const tocList = ref(null);
const quickHovered = ref(false);
const quickPinned = ref(false);
const isTyping = ref(false);
const appearance = ref(getAppearance());

function syncAppearance() {
  appearance.value = getAppearance();
}

const fontSize = computed(() => appearance.value.fontSize || 16);
const pageWidth = computed(() => appearance.value.pageWidth || 'standard');
const contentPct = computed(() => appearance.value.contentPct || 72);
const canNarrowWidth = computed(() =>
  pageWidth.value === 'custom' ? contentPct.value > 58 : pageWidth.value !== 'narrow',
);
const canWidenWidth = computed(() =>
  pageWidth.value === 'custom' ? contentPct.value < 100 : pageWidth.value !== 'full',
);
const widthLabel = computed(() => {
  const pw = pageWidth.value;
  if (pw === 'narrow' || pw === 'standard' || pw === 'wide' || pw === 'full') {
    return t(`overlay.widthShort.${pw}`);
  }
  return `${contentPct.value}%`;
});

function changePageWidth(delta) {
  const next = stepPageWidth(pageWidth.value, contentPct.value, delta);
  runQuickCmd(`appearance:width:${next}`);
}

function resetPageWidth() {
  runQuickCmd('appearance:width:standard');
}

const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'AltGraph']);
let typingTimer = 0;
let editorHostEl = null;
let mainEl = null;

function clearTyping() {
  if (typingTimer) {
    clearTimeout(typingTimer);
    typingTimer = 0;
  }
  if (isTyping.value) isTyping.value = false;
}

function markTyping() {
  if (quickHovered.value || quickPinned.value || tocHovered.value) return;
  isTyping.value = true;
  if (typingTimer) clearTimeout(typingTimer);
  typingTimer = setTimeout(() => {
    typingTimer = 0;
    isTyping.value = false;
  }, 1400);
}

function onEditorKeydown(e) {
  if (MODIFIER_KEYS.has(e.key) || e.ctrlKey || e.metaKey || e.altKey) return;
  markTyping();
}

function onEditorInput() {
  markTyping();
}

function onMainPointerMove() {
  if (isTyping.value || typingTimer) clearTyping();
}

function runQuickCmd(cmd) {
  shell.runtime?.run(cmd);
}

function showQuickBarMenu(event) {
  const api = shell.runtime;
  if (!api?.contextMenu) return;
  api.contextMenu(event, [
    {
      label: quickPinned.value ? t('overlay.quickBarUnpin') : t('overlay.quickBarPin'),
      action: () => {
        quickPinned.value = !quickPinned.value;
      },
    },
    { separator: true },
    {
      label: t('overlay.quickBarHide'),
      action: () => shell.setQuickBarVisible(false),
    },
  ]);
}

let scrollerEl = null;
let rafId = 0;
let observer = null;

function syncScroll() {
  rafId = 0;
  if (!scrollerEl) return;
  const max = scrollerEl.scrollHeight - scrollerEl.clientHeight;
  if (max <= 40) {
    if (progressFillEl.value) progressFillEl.value.style.transform = 'scaleX(0)';
    showProgress.value = false;
    showBackTop.value = false;
    return;
  }
  const top = scrollerEl.scrollTop;
  const pct = Math.max(0, Math.min(1, top / max));
  if (progressFillEl.value) progressFillEl.value.style.transform = `scaleX(${pct})`;
  showProgress.value = pct > 0.005;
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
    editorHostEl = host;
    host.addEventListener('keydown', onEditorKeydown);
    host.addEventListener('input', onEditorInput);
    observer = new MutationObserver(() => bindScroller());
    observer.observe(host, { childList: true, subtree: false });
  }
  const main = document.getElementById('main');
  if (main) {
    mainEl = main;
    main.addEventListener('pointermove', onMainPointerMove, { passive: true });
  }
  document.addEventListener('appearance-change', syncAppearance);
});

onBeforeUnmount(() => {
  clearTyping();
  if (rafId) cancelAnimationFrame(rafId);
  if (scrollerEl) scrollerEl.removeEventListener('scroll', onScroll);
  if (editorHostEl) {
    editorHostEl.removeEventListener('keydown', onEditorKeydown);
    editorHostEl.removeEventListener('input', onEditorInput);
  }
  if (mainEl) mainEl.removeEventListener('pointermove', onMainPointerMove);
  document.removeEventListener('appearance-change', syncAppearance);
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

watch(quickPinned, (pinned) => {
  if (pinned) clearTyping();
});

watch(tocHovered, (open) => {
  if (open) {
    clearTyping();
    scrollCurrentIntoView(true);
  }
});

watch(
  () => shell.path,
  () => {
    if (progressFillEl.value) progressFillEl.value.style.transform = 'scaleX(0)';
    showProgress.value = false;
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
  <!-- 顶部 1.5px 极细阅读进度条 -->
  <div class="reading-progress" :class="{ 'is-visible': showProgress, 'is-typing': isTyping }" aria-hidden="true">
    <div ref="progressFillEl" class="reading-progress-fill" style="transform: scaleX(0)"></div>
  </div>

  <!-- 编辑器顶部右侧悬浮快捷操作胶囊（默认收起，悬停或固定时展开） -->
  <div
    v-if="shell.quickBarVisible"
    class="floating-quickbar"
    :class="{ 'is-open': quickHovered, 'is-pinned': quickPinned, 'is-typing': isTyping }"
    role="toolbar"
    :aria-label="t('overlay.quickBarAria')"
    @mouseenter="quickHovered = true; clearTyping()"
    @mouseleave="quickHovered = false"
    @contextmenu.prevent="showQuickBarMenu"
  >
    <button
      type="button"
      class="floating-quickbar-trigger"
      :title="t('overlay.quickBarAria')"
      :aria-label="t('overlay.quickBarAria')"
      @mousedown.prevent
      @click="quickPinned = !quickPinned"
    >
      <SlidersHorizontal :size="14" :stroke-width="1.9" />
    </button>
    <div class="floating-quickbar-items">
      <div class="floating-quickbar-inner">
        <button
          type="button"
          class="floating-quickbar-btn"
          :title="t('menu.quickOpen')"
          :aria-label="t('menu.quickOpen')"
          @mousedown.prevent
          @click="runQuickCmd('quick-open')"
        >
          <Search :size="13" :stroke-width="1.9" />
        </button>
        <button
          type="button"
          class="floating-quickbar-btn"
          :title="t('menu.saveAs')"
          :aria-label="t('menu.saveAs')"
          @mousedown.prevent
          @click="runQuickCmd('save-as')"
        >
          <SaveAll :size="13" :stroke-width="1.9" />
        </button>
        <span class="floating-quickbar-sep" aria-hidden="true"></span>
        <div class="floating-quickbar-stepper" role="group" :aria-label="t('palette.zoomReset')">
          <button
            type="button"
            class="floating-quickbar-btn"
            :disabled="fontSize <= FONT_SIZE_MIN"
            :title="t('palette.zoomOut')"
            :aria-label="t('palette.zoomOut')"
            @mousedown.prevent
            @click="runQuickCmd('zoom-out')"
          >
            <AArrowDown :size="13" :stroke-width="1.9" />
          </button>
          <button
            type="button"
            class="floating-quickbar-val"
            :title="t('palette.zoomReset')"
            :aria-label="t('palette.zoomReset')"
            @mousedown.prevent
            @click="runQuickCmd('zoom-reset')"
          >
            {{ fontSize }}
          </button>
          <button
            type="button"
            class="floating-quickbar-btn"
            :disabled="fontSize >= FONT_SIZE_MAX"
            :title="t('palette.zoomIn')"
            :aria-label="t('palette.zoomIn')"
            @mousedown.prevent
            @click="runQuickCmd('zoom-in')"
          >
            <AArrowUp :size="13" :stroke-width="1.9" />
          </button>
        </div>
        <div class="floating-quickbar-stepper" role="group" :aria-label="t('themeMenu.width')">
          <button
            type="button"
            class="floating-quickbar-btn"
            :disabled="!canNarrowWidth"
            :title="t('overlay.quickWidthNarrow')"
            :aria-label="t('overlay.quickWidthNarrow')"
            @mousedown.prevent
            @click="changePageWidth(-1)"
          >
            <FoldHorizontal :size="13" :stroke-width="1.9" />
          </button>
          <button
            type="button"
            class="floating-quickbar-val"
            :title="t('overlay.quickWidthReset')"
            :aria-label="t('overlay.quickWidthReset')"
            @mousedown.prevent
            @click="resetPageWidth()"
          >
            {{ widthLabel }}
          </button>
          <button
            type="button"
            class="floating-quickbar-btn"
            :disabled="!canWidenWidth"
            :title="t('overlay.quickWidthWiden')"
            :aria-label="t('overlay.quickWidthWiden')"
            @mousedown.prevent
            @click="changePageWidth(1)"
          >
            <UnfoldHorizontal :size="13" :stroke-width="1.9" />
          </button>
        </div>
        <span class="floating-quickbar-sep" aria-hidden="true"></span>
        <button
          type="button"
          class="floating-quickbar-btn"
          :title="t('menu.theme')"
          :aria-label="t('menu.theme')"
          @mousedown.prevent
          @click="runQuickCmd('settings')"
        >
          <Palette :size="13" :stroke-width="1.9" />
        </button>
        <button
          type="button"
          class="floating-quickbar-btn"
          :title="t('menu.checkUpdate')"
          :aria-label="t('menu.checkUpdate')"
          @mousedown.prevent
          @click="runQuickCmd('check-update')"
        >
          <RefreshCw :size="13" :stroke-width="1.9" />
        </button>
        <button
          type="button"
          class="floating-quickbar-btn"
          :class="{ 'is-on': quickPinned }"
          :aria-pressed="quickPinned"
          :title="quickPinned ? t('overlay.quickBarUnpin') : t('overlay.quickBarPin')"
          :aria-label="quickPinned ? t('overlay.quickBarUnpin') : t('overlay.quickBarPin')"
          @mousedown.prevent
          @click="quickPinned = !quickPinned"
        >
          <PinOff v-if="quickPinned" :size="12" :stroke-width="1.9" />
          <Pin v-else :size="12" :stroke-width="1.9" />
        </button>
      </div>
    </div>
  </div>

  <!-- 侧栏收起时右侧留白区的极简悬浮迷你大纲 -->
  <aside
    v-if="showTocRail"
    class="floating-toc"
    :class="{ 'is-open': tocHovered, 'is-typing': isTyping }"
    :aria-label="t('overlay.tocAria')"
    @mouseenter="tocHovered = true; clearTyping()"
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
  <Transition name="back-top-pop">
    <button
      v-if="showBackTop"
      type="button"
      class="back-to-top"
      :class="{ 'is-typing': isTyping }"
      :title="t('overlay.backTop')"
      :aria-label="t('overlay.backTop')"
      @click="backToTop"
    >
      <ArrowUp :size="15" :stroke-width="2" />
    </button>
  </Transition>
</template>
