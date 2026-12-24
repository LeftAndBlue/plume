<script setup>
import { onMounted, onBeforeUnmount, markRaw } from 'vue';
import { ArrowLeftRight, X } from 'lucide-vue-next';
import { useShellStore } from './stores/shell.js';
import TitleBar from './components/TitleBar.vue';
import Sidebar from './components/Sidebar.vue';
import StatusBar from './components/StatusBar.vue';
import ReadingOverlay from './components/ReadingOverlay.vue';
import TaskFocusView from './components/TaskFocusView.vue';
import { initRuntime } from './editor/runtime.js';
import { t } from './i18n.js';

const shell = useShellStore();

const syncWindowFocus = () => {
  if (typeof document === 'undefined') return;
  document.body.classList.toggle('is-window-blurred', document.hidden || !document.hasFocus());
};

const onWindowBlur = () => document.body?.classList.add('is-window-blurred');
const onWindowFocus = () => document.body?.classList.remove('is-window-blurred');

onMounted(() => {
  // DOM 就绪后再启动运行时：编辑器核心与命令式弹层（菜单/设置/右键菜单）
  // 继续复用既有实现，Vue 组件负责外壳的响应式部分。
  const api = initRuntime();
  shell.runtime = markRaw(api);
  window.addEventListener('blur', onWindowBlur);
  window.addEventListener('focus', onWindowFocus);
  document.addEventListener('visibilitychange', syncWindowFocus);
  syncWindowFocus();
});

onBeforeUnmount(() => {
  window.removeEventListener('blur', onWindowBlur);
  window.removeEventListener('focus', onWindowFocus);
  document.removeEventListener('visibilitychange', syncWindowFocus);
});
</script>

<template>
  <!-- 侧栏占满窗口高度；顶栏、正文、底栏在右侧一列。id 与主题 CSS 的约定一致。 -->
  <div id="shell">
    <Sidebar />
    <div id="workspace">
      <TitleBar />
      <div id="editor-area" :class="{ 'is-split': !!shell.splitPath }">
        <main
          id="main"
          :class="{ 'is-pane-focused': shell.splitPath && shell.activePane === 'primary' }"
          @mousedown="shell.runtime?.focusPane?.('primary')"
        >
          <div v-if="shell.splitPath" class="split-pane-header" :title="shell.path || ''">
            <span class="split-pane-dot" :class="{ 'is-active': shell.activePane === 'primary' }"></span>
            <span class="split-pane-title">{{ shell.fileName }}</span>
            <span v-if="shell.dirty" class="split-pane-dirty" :title="t('chrome.unsaved')">●</span>
          </div>
          <div v-show="!shell.taskFocusMode" id="editor-host"></div>
          <TaskFocusView v-if="shell.taskFocusMode" />
          <ReadingOverlay v-if="!shell.taskFocusMode" />
        </main>
        <div
          v-if="shell.splitPath"
          id="split-divider"
          role="separator"
          aria-orientation="vertical"
          title="拖动调整分栏比例，双击重置为 50/50"
        ></div>
        <section
          v-if="shell.splitPath"
          id="split-pane"
          :class="{ 'is-pane-focused': shell.activePane === 'split' }"
          @mousedown="shell.runtime?.focusPane?.('split')"
        >
          <div class="split-pane-header" :title="shell.splitPath">
            <span class="split-pane-dot" :class="{ 'is-active': shell.activePane === 'split' }"></span>
            <span class="split-pane-title">{{ shell.splitFileName }}</span>
            <span v-if="shell.splitDirty" class="split-pane-dirty" :title="t('chrome.unsaved')">●</span>
            <div class="split-pane-actions">
              <button
                type="button"
                class="split-pane-btn"
                :title="t('split.swap')"
                :aria-label="t('split.swap')"
                @click.stop="shell.runtime?.swapSplit?.()"
              >
                <ArrowLeftRight :size="13" />
              </button>
              <button
                type="button"
                class="split-pane-btn"
                :title="t('split.close')"
                :aria-label="t('split.close')"
                @click.stop="shell.runtime?.closeSplit?.()"
              >
                <X :size="13" />
              </button>
            </div>
          </div>
          <div id="split-editor-host"></div>
        </section>
      </div>
      <StatusBar />
    </div>
  </div>

  <!-- 选区浮动格式条（运行时定位与绑定：支持行内格式、文字/高亮配色与 Callout 类型一键切换） -->
  <div id="fmt-pop" class="fmt-pop" hidden>
    <div class="fmt-pop-row">
      <button type="button" data-fmt="bold" :title="t('fmt.bold')"><b>B</b></button>
      <button type="button" data-fmt="italic" :title="t('fmt.italic')"><i>I</i></button>
      <button type="button" data-fmt="strike" :title="t('fmt.strike')"><s>S</s></button>
      <button type="button" data-fmt="code" :title="t('fmt.code')" :aria-label="t('fmt.code')">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <polyline points="16 18 22 12 16 6" />
          <polyline points="8 6 2 12 8 18" />
        </svg>
      </button>
      <button type="button" data-fmt="link" :title="t('fmt.link')">{{ t('fmt.link') }}</button>
      <button type="button" data-fmt="highlight" :title="t('fmt.highlight')">{{ t('fmt.highlight') }}</button>
      <button type="button" data-fmt-drawer-btn="palette" :title="t('fmt.color')" :aria-label="t('fmt.color')">
        <span class="fmt-color-glyph">A</span>
      </button>
      <button type="button" data-fmt-drawer-btn="callout" :title="t('fmt.callout')" :aria-label="t('fmt.callout')">
        <span class="fmt-callout-glyph">[!]</span>
      </button>
    </div>
    <div class="fmt-pop-drawer" data-fmt-drawer="palette" hidden>
      <button type="button" class="fmt-swatch" data-fmt="text-color:#dc2626" :title="t('fmt.colorRed')"><span style="background:#dc2626"></span></button>
      <button type="button" class="fmt-swatch" data-fmt="text-color:#d97706" :title="t('fmt.colorAmber')"><span style="background:#d97706"></span></button>
      <button type="button" class="fmt-swatch" data-fmt="text-color:#16a34a" :title="t('fmt.colorGreen')"><span style="background:#16a34a"></span></button>
      <button type="button" class="fmt-swatch" data-fmt="text-color:#2563eb" :title="t('fmt.colorBlue')"><span style="background:#2563eb"></span></button>
      <button type="button" class="fmt-swatch" data-fmt="text-color:#9333ea" :title="t('fmt.colorPurple')"><span style="background:#9333ea"></span></button>
      <span class="fmt-sep"></span>
      <button type="button" class="fmt-swatch is-bg" data-fmt="bg-color:rgba(250, 204, 21, 0.36)" :title="t('fmt.bgYellow')"><span style="background:rgba(250,204,21,0.75)"></span></button>
      <button type="button" class="fmt-swatch is-bg" data-fmt="bg-color:rgba(74, 222, 128, 0.28)" :title="t('fmt.bgGreen')"><span style="background:rgba(74,222,128,0.7)"></span></button>
      <button type="button" class="fmt-swatch is-bg" data-fmt="bg-color:rgba(96, 165, 250, 0.28)" :title="t('fmt.bgBlue')"><span style="background:rgba(96,165,250,0.7)"></span></button>
      <button type="button" class="fmt-clear-color" data-fmt="clear-color" :title="t('fmt.colorClear')">×</button>
    </div>
    <div class="fmt-pop-drawer" data-fmt-drawer="callout" hidden>
      <button type="button" class="fmt-callout-chip" data-fmt="callout:NOTE">NOTE</button>
      <button type="button" class="fmt-callout-chip" data-fmt="callout:TIP">TIP</button>
      <button type="button" class="fmt-callout-chip" data-fmt="callout:IMPORTANT">IMPORTANT</button>
      <button type="button" class="fmt-callout-chip" data-fmt="callout:WARNING">WARNING</button>
      <button type="button" class="fmt-callout-chip" data-fmt="callout:CAUTION">CAUTION</button>
    </div>
  </div>
  <div id="stats-pop" class="stats-pop" hidden></div>

  <!-- 设置 / 主题商店 / 文本询问共用的面板（运行时填充内容） -->
  <div id="settings" class="settings" hidden>
    <div class="settings-card" role="dialog" aria-labelledby="settings-title">
      <header class="settings-head">
        <h2 id="settings-title">{{ t('settings.title') }}</h2>
        <button type="button" id="settings-close" :aria-label="t('settings.closeAria')">×</button>
      </header>
      <div id="settings-body" class="settings-body"></div>
    </div>
  </div>
</template>
