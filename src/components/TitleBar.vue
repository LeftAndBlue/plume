<script setup>
import { computed } from 'vue';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { Minus, Square, X } from 'lucide-vue-next';
import { useShellStore } from '../stores/shell.js';
import { isTauri } from '../platform/studio.js';
import { t } from '../i18n.js';
import DocumentTabs from './DocumentTabs.vue';

const shell = useShellStore();
const win = isTauri ? getCurrentWindow() : null;
const showTabsInBar = computed(() => shell.tabs.length > 0 && shell.tabsVisible);

const minimize = () => win?.minimize();
const toggleMaximize = () => win?.toggleMaximize();
// close 会触发 Rust/平台层的 close-requested 流程，由运行时先处理未保存文档。
const close = () => win?.close();

// WebView2 不认 -webkit-app-region，拖动改由 JS 调 startDragging 完成。
// 用 composedPath 判断是否点在三键/菜单上：命中就放行（让按钮自己的 click 生效），
// 其余区域一律交给系统拖动循环，因此「按住三键拖窗口」不会再发生。
const NO_DRAG = new Set([
  'window-controls',
  'win-btn',
  'menu-toggle',
  'menubar',
  'menu-panel',
  'menu-pop',
  'document-tab',
  'document-tab-open',
  'document-tab-close',
  'document-tab-nav',
  'document-tab-add',
]);

function onTitleDblClick() {
  if (win) toggleMaximize();
}

function onChromeMouseDown(event) {
  if (!win || event.button !== 0) return;
  const path = event.composedPath ? event.composedPath() : [];
  for (const node of path) {
    if (node?.classList && [...node.classList].some((c) => NO_DRAG.has(c))) return;
    if (node?.id && NO_DRAG.has(node.id)) return;
  }
  if (event.detail >= 2) {
    toggleMaximize();
    return;
  }
  win.startDragging();
}
</script>

<template>
  <header id="chrome" @mousedown="onChromeMouseDown">
    <!-- 汉堡按钮由 menubar.js 填充并接管（Typora 式菜单页） -->
    <button id="menu-toggle" class="menu-toggle" type="button" :title="t('chrome.menu')" :aria-label="t('chrome.menu')" @mousedown.stop></button>
    <DocumentTabs />
    <!-- 保持 #st-file / #st-dirty 常驻 DOM（selftest 依赖），仅在收起标签栏或打开菜单页时展示 -->
    <div v-show="!showTabsInBar" class="chrome-title" :title="t('chrome.dragHint')">
      <span id="st-file">{{ shell.activePane === 'split' && shell.splitPath ? shell.splitFileName : shell.fileName }}</span>
      <span id="st-dirty" class="st-dirty">{{ (shell.activePane === 'split' && shell.splitPath ? shell.splitDirty : shell.dirty) ? t('chrome.unsaved') : '' }}</span>
    </div>
    <div v-if="showTabsInBar" class="chrome-drag-spacer" :title="t('chrome.dragHint')"></div>
    <!-- 菜单栏由 editor/menubar.js 按声明式菜单表渲染（Alt 助记键 / 方向键行为不变） -->
    <nav id="menubar" role="menubar" :aria-label="t('chrome.mainMenu')"></nav>
    <div v-if="isTauri" class="window-controls" @mousedown.stop>
      <button class="win-btn" type="button" :title="t('chrome.minimize')" :aria-label="t('chrome.minimize')" @click="minimize">
        <Minus :size="15" />
      </button>
      <button class="win-btn" type="button" :title="t('chrome.maximize')" :aria-label="t('chrome.maximize')" @click="toggleMaximize">
        <Square :size="12" />
      </button>
      <button class="win-btn win-btn-close" type="button" :title="t('chrome.close')" :aria-label="t('chrome.close')" @click="close">
        <X :size="15" />
      </button>
    </div>
  </header>
  <div id="menu-pop" class="menu-pop" role="menu" hidden></div>
</template>

<style scoped>
.window-controls {
  margin-left: auto;
  display: flex;
  align-items: stretch;
  height: 100%;
  flex: 0 0 auto;
}
.win-btn {
  width: 42px;
  border: 0;
  background: transparent;
  color: var(--text);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: default;
  transition:
    background-color var(--dur-fast, 120ms) var(--ease-out, ease),
    color var(--dur-fast, 120ms) var(--ease-out, ease);
}
.win-btn:hover {
  background: var(--chrome-hover);
}
.win-btn:active {
  background: var(--chrome-active);
}
.win-btn-close:hover {
  background: #e81123;
  color: #fff;
}
.win-btn-close:active {
  background: #c50f1f;
  color: #fff;
}
</style>
