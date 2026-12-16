<script setup>
import { nextTick, ref, watch } from 'vue';
import { Columns2, Pin, Plus, X } from 'lucide-vue-next';
import { useShellStore } from '../stores/shell.js';
import { t } from '../i18n.js';

const shell = useShellStore();
const barRef = ref(null);
const draggingPath = ref(null);
const dropHint = ref(null); // { path, after }
const base = (p) => p.split(/[\\/]/).pop();
const dirOf = (p) => String(p || '').replace(/[\\/][^\\/]*$/, '');

function onMiddleClick(tab) {
  if (tab.pinned) return;
  shell.runtime?.closeTab(tab.path);
}

function onTabDragStart(event, tab) {
  draggingPath.value = tab.path;
  event.dataTransfer?.setData('application/x-plume-tab', tab.path);
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
}

function onTabDragOver(event, tab) {
  const fromPath = draggingPath.value || event.dataTransfer?.getData('application/x-plume-tab');
  if (!fromPath || fromPath === tab.path) return;
  const fromTab = shell.tabs.find((item) => item.path === fromPath);
  if (fromTab && !!fromTab.pinned !== !!tab.pinned) return;
  event.preventDefault();
  const rect = event.currentTarget.getBoundingClientRect();
  const after = event.clientX > rect.left + rect.width / 2;
  dropHint.value = { path: tab.path, after };
}

function onTabDragLeave(event, tab) {
  if (!event.currentTarget.contains(event.relatedTarget) && dropHint.value?.path === tab.path) {
    dropHint.value = null;
  }
}

function onTabDrop(event, tab) {
  event.preventDefault();
  const fromPath = draggingPath.value || event.dataTransfer?.getData('application/x-plume-tab');
  const after = dropHint.value?.path === tab.path ? !!dropHint.value.after : false;
  draggingPath.value = null;
  dropHint.value = null;
  if (fromPath && fromPath !== tab.path) {
    shell.runtime?.reorderTabs?.(fromPath, tab.path, after);
  }
}

function onTabDragEnd() {
  draggingPath.value = null;
  dropHint.value = null;
}

function onTabsWheel(event) {
  const el = barRef.value;
  if (!el || el.scrollWidth <= el.clientWidth) return;
  if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
    el.scrollLeft += event.deltaY;
  }
}

function onBarDblClick(event) {
  if (event.target === barRef.value) {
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
    barRef.value?.querySelector('.document-tab.is-active')?.scrollIntoView({
      block: 'nearest',
      inline: 'nearest',
    });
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
    ref="barRef"
    role="tablist"
    :aria-label="t('tabs.aria')"
    @wheel.passive="onTabsWheel"
    @dblclick="onBarDblClick"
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
      draggable="true"
      @dragstart="onTabDragStart($event, tab)"
      @dragover="onTabDragOver($event, tab)"
      @dragleave="onTabDragLeave($event, tab)"
      @drop="onTabDrop($event, tab)"
      @dragend="onTabDragEnd"
      @mousedown.middle.prevent
      @auxclick.middle.prevent="onMiddleClick(tab)"
      @contextmenu="showTabContext($event, tab, index)"
    >
      <button
        class="document-tab-open"
        :title="tab.untitled ? `${tab.title || '未命名.md'}（${t('chrome.unsaved')}）` : tab.path"
        @click="shell.runtime?.openTab(tab.path)"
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
