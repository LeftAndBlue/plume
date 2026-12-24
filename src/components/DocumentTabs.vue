<script setup>
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ChevronLeft, ChevronRight, Columns2, Pin, Plus, X } from 'lucide-vue-next';
import { useShellStore } from '../stores/shell.js';
import { t } from '../i18n.js';
import {
  TAB_DRAG_THRESHOLD,
  computeTabDropTarget,
  computeTabScrollState,
  computeTabScrollStep,
} from './tab-drag-utils.js';

const shell = useShellStore();
const stripRef = ref(null);
const draggingPath = ref(null);
const dropHint = ref(null); // { path, after }
const scrollState = ref({ hasOverflow: false, canScrollLeft: false, canScrollRight: false });
const base = (p) => p.split(/[\\/]/).pop();
const dirOf = (p) => String(p || '').replace(/[\\/][^\\/]*$/, '');

let pointerDrag = null;
let suppressClickPath = null;
let resizeObserver = null;
let observedStrip = null;

function syncScrollState() {
  const el = stripRef.value;
  if (!el) {
    scrollState.value = { hasOverflow: false, canScrollLeft: false, canScrollRight: false };
    return;
  }
  scrollState.value = computeTabScrollState(el.scrollLeft, el.clientWidth, el.scrollWidth);
}

function scrollTabs(dir) {
  const el = stripRef.value;
  if (!el) return;
  const delta = dir * computeTabScrollStep(el.clientWidth);
  if (typeof el.scrollBy === 'function') {
    el.scrollBy({ left: delta, behavior: 'smooth' });
  } else {
    el.scrollLeft += delta;
    syncScrollState();
  }
}

function bindResizeObserver() {
  const el = stripRef.value;
  if (el === observedStrip) return;
  if (resizeObserver && observedStrip) resizeObserver.unobserve(observedStrip);
  observedStrip = el;
  if (el && typeof ResizeObserver === 'function') {
    if (!resizeObserver) resizeObserver = new ResizeObserver(() => syncScrollState());
    resizeObserver.observe(el);
  }
}

function onMiddleClick(tab) {
  if (tab.pinned) return;
  shell.runtime?.closeTab(tab.path);
}

function stopPointerDrag() {
  if (!pointerDrag) return;
  window.removeEventListener('pointermove', onWindowPointerMove);
  window.removeEventListener('pointerup', onWindowPointerUp);
  window.removeEventListener('pointercancel', onWindowPointerUp);
  pointerDrag = null;
  draggingPath.value = null;
  dropHint.value = null;
}

function collectTabRects() {
  const el = stripRef.value;
  if (!el) return [];
  return Array.from(el.querySelectorAll('.document-tab')).map((node) => {
    const r = node.getBoundingClientRect();
    return {
      path: node.dataset.tabPath || '',
      pinned: node.dataset.tabPinned === '1',
      left: r.left,
      right: r.right,
    };
  });
}

function onWindowPointerMove(event) {
  if (!pointerDrag || event.pointerId !== pointerDrag.pointerId) return;
  if (!pointerDrag.active) {
    if (Math.abs(event.clientX - pointerDrag.startX) < TAB_DRAG_THRESHOLD) return;
    pointerDrag.active = true;
    draggingPath.value = pointerDrag.path;
    suppressClickPath = pointerDrag.path;
  }
  const el = stripRef.value;
  if (el && el.scrollWidth > el.clientWidth) {
    const barRect = el.getBoundingClientRect();
    if (event.clientX < barRect.left + 28) el.scrollLeft -= 10;
    else if (event.clientX > barRect.right - 28) el.scrollLeft += 10;
    syncScrollState();
  }
  dropHint.value = computeTabDropTarget(
    collectTabRects(),
    pointerDrag.path,
    pointerDrag.pinned,
    event.clientX,
  );
}

function onWindowPointerUp(event) {
  if (!pointerDrag || event.pointerId !== pointerDrag.pointerId) return;
  const fromPath = pointerDrag.path;
  const wasActive = pointerDrag.active;
  const hint = dropHint.value;
  stopPointerDrag();
  if (wasActive && hint && hint.path && hint.path !== fromPath) {
    shell.runtime?.reorderTabs?.(fromPath, hint.path, !!hint.after);
  }
  if (wasActive) {
    setTimeout(() => {
      if (suppressClickPath === fromPath) suppressClickPath = null;
    }, 0);
  }
}

function onTabPointerDown(event, tab) {
  if (event.button !== 0) return;
  if (event.target instanceof Element && event.target.closest('.document-tab-close')) return;
  stopPointerDrag();
  pointerDrag = {
    pointerId: event.pointerId,
    path: tab.path,
    pinned: !!tab.pinned,
    startX: event.clientX,
    active: false,
  };
  window.addEventListener('pointermove', onWindowPointerMove);
  window.addEventListener('pointerup', onWindowPointerUp);
  window.addEventListener('pointercancel', onWindowPointerUp);
}

function onTabClick(tab) {
  if (suppressClickPath === tab.path) {
    suppressClickPath = null;
    return;
  }
  shell.runtime?.openTab(tab.path);
}

onMounted(() => {
  bindResizeObserver();
  syncScrollState();
});

onBeforeUnmount(() => {
  stopPointerDrag();
  resizeObserver?.disconnect();
  resizeObserver = null;
  observedStrip = null;
});

function onTabsWheel(event) {
  const el = stripRef.value;
  if (!el) return;
  if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
    event.preventDefault();
    if (el.scrollWidth > el.clientWidth) {
      if (typeof el.scrollBy === 'function') {
        el.scrollBy({ left: event.deltaY, behavior: 'auto' });
      } else {
        el.scrollLeft += event.deltaY;
      }
    }
  }
}

function onStripDblClick(event) {
  if (event.target === stripRef.value) {
    onNewTab();
  }
}

function onNewTab() {
  shell.runtime?.run('new');
}

watch(
  () => [shell.path, shell.tabs.length, shell.tabsVisible],
  async () => {
    await nextTick();
    bindResizeObserver();
    stripRef.value?.querySelector('.document-tab.is-active')?.scrollIntoView({
      block: 'nearest',
      inline: 'nearest',
    });
    syncScrollState();
  },
);

function showTabContext(event, tab, index) {
  const api = shell.runtime;
  if (!api?.contextMenu) return;
  const total = shell.tabs.length;
  const isSplit = !!tab.split;
  const items = [
    {
      label: tab.pinned ? t('tabs.unpin') : t('tabs.pin'),
      action: () => api.togglePinTab?.(tab.path),
    },
    { separator: true },
    ...(isSplit
      ? [
          { label: t('tabs.closeSplit'), action: () => api.closeSplit?.() },
          { label: t('tabs.swapSplit'), action: () => api.swapSplit?.() },
        ]
      : [
          {
            label: t('tabs.split'),
            disabled: tab.active || !!tab.untitled,
            action: () => api.openSplit?.(tab.path),
          },
          ...(shell.splitPath
            ? [{ label: t('tabs.closeSplit'), action: () => api.closeSplit?.() }]
            : []),
        ]),
    { separator: true },
    { label: t('tabs.closeItem'), action: () => api.closeTab(tab.path) },
    {
      label: t('tabs.closeOther'),
      disabled: total <= 1,
      action: () => api.closeOtherTabs?.(tab.path),
    },
    {
      label: t('tabs.closeRight'),
      disabled: index >= total - 1,
      action: () => api.closeTabsToRight?.(tab.path),
    },
    { separator: true },
    {
      label: t('tabs.copyPath'),
      disabled: !!tab.untitled,
      action: () => api.fileOps?.copyText(tab.path, t('tabs.pathCopied')),
    },
    {
      label: t('tabs.revealInExplorer'),
      disabled: !!tab.untitled || !window.studio?.showFsEntry,
      action: () => window.studio?.showFsEntry?.(shell.dir || dirOf(tab.path), tab.path),
    },
  ];
  api.contextMenu(event, items);
}
</script>

<template>
  <!-- 显隐只由状态栏的 st-tabs 与「视图」菜单控制，本栏不再放开关 -->
  <div
    v-if="shell.tabs.length && shell.tabsVisible"
    id="document-tabs"
    role="tablist"
    :class="{ 'is-reordering': !!draggingPath }"
    :aria-label="t('tabs.aria')"
  >
    <button
      v-if="scrollState.hasOverflow"
      type="button"
      class="document-tab-nav"
      :disabled="!scrollState.canScrollLeft"
      :title="t('tabs.scrollLeft')"
      :aria-label="t('tabs.scrollLeft')"
      @click="scrollTabs(-1)"
    >
      <ChevronLeft :size="14" :stroke-width="2" />
    </button>
    <div
      ref="stripRef"
      class="document-tabs-strip"
      :class="{
        'can-scroll-left': scrollState.canScrollLeft,
        'can-scroll-right': scrollState.canScrollRight,
      }"
      @wheel="onTabsWheel"
      @scroll.passive="syncScrollState"
      @dblclick="onStripDblClick"
    >
      <div
        v-for="(tab, index) in shell.tabs"
        :key="tab.path"
        class="document-tab"
        :class="{
          'is-active': tab.active,
          'is-split': tab.split,
          'is-pinned': !!tab.pinned,
          'is-dragging': draggingPath === tab.path,
          'is-drop-before': dropHint?.path === tab.path && !dropHint?.after,
          'is-drop-after': dropHint?.path === tab.path && !!dropHint?.after,
        }"
        :data-tab-path="tab.path"
        :data-tab-pinned="tab.pinned ? '1' : '0'"
        @pointerdown="onTabPointerDown($event, tab)"
        @mousedown.middle.prevent
        @auxclick.middle.prevent="onMiddleClick(tab)"
        @contextmenu="showTabContext($event, tab, index)"
      >
        <button
          class="document-tab-open"
          :title="tab.untitled ? `${tab.title || '未命名.md'}（${t('chrome.unsaved')}）` : tab.path"
          @click="onTabClick(tab)"
        >
          <Pin v-if="tab.pinned" :size="11" class="document-tab-pin-icon" aria-hidden="true" />
          <Columns2 v-if="tab.split" :size="11" class="document-tab-split-icon" aria-hidden="true" />
          <span class="document-tab-name">{{ tab.title || base(tab.path) }}</span>
          <span
            v-if="(tab.active && shell.dirty) || (tab.split && shell.splitDirty) || tab.dirty"
            class="document-tab-dirty"
            :title="t('chrome.unsaved')"
          >●</span>
        </button>
        <button
          v-if="!tab.pinned"
          class="document-tab-close"
          :title="t('tabs.close')"
          :aria-label="t('tabs.close')"
          @click="shell.runtime?.closeTab(tab.path)"
        >
          <X :size="12" />
        </button>
      </div>
    </div>
    <button
      v-if="scrollState.hasOverflow"
      type="button"
      class="document-tab-nav"
      :disabled="!scrollState.canScrollRight"
      :title="t('tabs.scrollRight')"
      :aria-label="t('tabs.scrollRight')"
      @click="scrollTabs(1)"
    >
      <ChevronRight :size="14" :stroke-width="2" />
    </button>
    <button
      type="button"
      class="document-tab-add"
      :title="t('tabs.newFile')"
      :aria-label="t('tabs.newFile')"
      @click="onNewTab"
    >
      <Plus :size="14" :stroke-width="1.9" />
    </button>
  </div>
</template>
