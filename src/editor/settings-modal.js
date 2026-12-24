/**
 * 通用弹层底座（openSheet / closeSettings）、主题商店与许可弹窗（从 runtime.js 抽离）。
 * 原独立「设置」页与「图床设置」弹窗已拆分整合进功能菜单（文件 / 视图 / 图片 / 主题）。
 */
import { applyTheme, currentThemeId, getAllThemes, reloadCustomThemes } from './theme.js';
import {
  getActiveGalleryPreview,
  hideGalleryPreviewDock,
  renderThemeGalleryTab,
  showGalleryPreviewDock,
} from './theme-gallery.js';
import { t } from '../i18n.js';

const LICENSE_TEXT = [
  "Plume 采用非商业使用许可协议，完整条款以仓库根目录 LICENSE 文件为准。",
  "",
  `Plume Non-Commercial License

Copyright (c) 2026 LeftAndBlue. All rights reserved.

1. 个人与非商业用途免费
   在完整保留版权声明与本许可声明的前提下，个人或非营利组织可免费使用、
   复制、研究和修改本软件，仅限于个人学习、研究、日常非商业创作等非营利
   用途。

2. 商业用途须另行授权
   未经版权方（LeftAndBlue）事先书面许可，禁止将本软件用于任何商业用途
   （包括但不限于闭源集成、打包进商业产品、作为 SaaS 对外提供服务、商业
   公司内部生产使用或转售）。如需商业使用，请联系版权方取得书面授权。

3. 免责声明
   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
   EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
   MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.`,
  "",
  "界面里用到的第三方组件各自保留原许可证：",
  "Tauri、CodeMirror、Lezer、KaTeX、Mermaid、Vue、Lucide。",
].join("\n");

export function createSettingsModal({
  onCustomizeTheme = null,
  onEditTheme = null,
  onUploadTheme = null,
  onImportTheme = null,
  flash = null,
} = {}) {
  let sheetOnClose = null;
  let sheetClosable = true;
  let sheetSuspended = false;
  let lastFocusedEl = null;
  let sheetKeyHandler = null;
  let sheetCloseTimer = 0;

  function cancelSheetClose(panel) {
    if (sheetCloseTimer) {
      clearTimeout(sheetCloseTimer);
      sheetCloseTimer = 0;
    }
    panel?.classList?.remove("is-closing");
  }

  function bindSheetKeys(panel) {
    if (sheetKeyHandler) return;
    sheetKeyHandler = (e) => {
      if (panel.hidden) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (sheetClosable) closeSettings();
        return;
      }
      if (e.key === "Tab") {
        const card = panel.querySelector(".settings-card");
        if (!card) return;
        const focusables = [
          ...card.querySelectorAll(
            'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
          ),
        ].filter((el) => !el.hidden && el.offsetParent !== null);
        if (!focusables.length) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && (document.activeElement === first || !card.contains(document.activeElement))) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && (document.activeElement === last || !card.contains(document.activeElement))) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", sheetKeyHandler, true);
  }

  /** 打开通用弹层：content 可以是 HTML 字符串，也可以是 (body, close) 回调。 */
  function openSheet(title, content, options) {
    const panel = document.getElementById("settings");
    const body = document.getElementById("settings-body");
    const heading = document.getElementById("settings-title");
    if (!panel || !body) return;
    cancelSheetClose(panel);
    // 若当前已有未关闭的询问弹窗被新弹窗覆盖，先结算旧 onClose，避免 Promise 永挂死锁。
    const prevHook = sheetOnClose;
    sheetOnClose = null;
    sheetSuspended = false;
    if (prevHook) prevHook();
    if (panel.hidden) {
      lastFocusedEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    if (heading) heading.textContent = title;
    const card = panel.querySelector(".settings-card");
    card?.classList.toggle("is-wide", !!options?.wide);
    sheetClosable = options?.closable !== false;
    const closeBtn = panel.querySelector("#settings-close");
    if (closeBtn) closeBtn.disabled = !sheetClosable;
    sheetOnClose = typeof options?.onClose === "function" ? options.onClose : null;
    body.className = "settings-body";
    body.replaceChildren();
    if (typeof content === "function") content(body, closeSettings);
    else body.innerHTML = content ?? "";
    panel.hidden = false;
    bindSheetKeys(panel);
    requestAnimationFrame(() => {
      if (panel.hidden) return;
      if (card && card.contains(document.activeElement)) return;
      const target = body.querySelector(
        'input:not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled)',
      );
      if (target instanceof HTMLElement) target.focus();
      else if (card instanceof HTMLElement) {
        if (!card.hasAttribute("tabindex")) card.setAttribute("tabindex", "-1");
        card.focus();
      }
    });
  }

  function showLicense() {
    openSheet(
      t("menu.license"),
      `<pre class="license-copy">${LICENSE_TEXT.replace(/[&<>]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[ch]))}</pre>`,
    );
  }

  function openThemeStore({ initialTab = "installed" } = {}) {
    let activeTab = initialTab === "gallery" ? "gallery" : "installed";
    let galleryHandle = null;
    hideGalleryPreviewDock();

    const cleanupGallery = () => {
      if (galleryHandle) {
        galleryHandle.destroy();
        galleryHandle = null;
      }
    };

    const renderBody = (body) => {
      const tabsBar = document.createElement("div");
      tabsBar.className = "tg-tabs";

      const tabInstalled = document.createElement("button");
      tabInstalled.type = "button";
      tabInstalled.className = "tg-tab-btn";

      const tabGallery = document.createElement("button");
      tabGallery.type = "button";
      tabGallery.className = "tg-tab-btn";
      tabGallery.textContent = t("themeGallery.tabOnline");

      const panelHost = document.createElement("div");
      panelHost.className = "tg-tab-panel";

      const updateTabLabels = () => {
        tabInstalled.textContent = t("themeGallery.tabInstalled", { n: getAllThemes().length });
        tabInstalled.classList.toggle("is-on", activeTab === "installed");
        tabGallery.classList.toggle("is-on", activeTab === "gallery");
      };

      const renderInstalled = () => {
        cleanupGallery();
        panelHost.replaceChildren();
        const current = currentThemeId();
        const themes = getAllThemes();
        const grid = document.createElement("div");
        grid.className = "theme-grid is-gallery";

        for (const th of themes) {
          const [paper, accent, ink] = th.swatch;
          const card = document.createElement("button");
          card.type = "button";
          card.className = `theme-card${th.id === current ? " is-on" : ""}`;
          card.dataset.theme = th.id;

          const sw = document.createElement("span");
          sw.className = "theme-swatch";
          sw.style.background = paper;
          sw.style.color = ink;
          const dot = document.createElement("i");
          dot.style.background = accent;
          sw.append(dot, document.createTextNode("Aa"));

          const titleWrap = document.createElement("span");
          titleWrap.className = "theme-card-label";
          titleWrap.textContent = th.label;

          card.append(sw, titleWrap);
          if (th.custom) {
            const badge = document.createElement("span");
            badge.className = "theme-card-badge";
            badge.textContent = th.version ? `v${th.version}` : t("themeStore.customBadge");
            card.appendChild(badge);
            if (onEditTheme || onUploadTheme) {
              const opsWrap = document.createElement("span");
              opsWrap.className = "theme-card-ops";
              if (onEditTheme) {
                const editBtn = document.createElement("span");
                editBtn.className = "theme-card-edit";
                editBtn.role = "button";
                editBtn.tabIndex = 0;
                editBtn.textContent = t("themeMenu.edit");
                editBtn.addEventListener("click", (e) => {
                  e.stopPropagation();
                  onEditTheme(th.id);
                });
                editBtn.addEventListener("keydown", (e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    e.stopPropagation();
                    onEditTheme(th.id);
                  }
                });
                opsWrap.appendChild(editBtn);
              }
              if (onUploadTheme) {
                const uploadBtn = document.createElement("span");
                uploadBtn.className = "theme-card-edit";
                uploadBtn.role = "button";
                uploadBtn.tabIndex = 0;
                uploadBtn.textContent = t("themeMenu.upload");
                uploadBtn.addEventListener("click", (e) => {
                  e.stopPropagation();
                  onUploadTheme(th.id);
                });
                uploadBtn.addEventListener("keydown", (e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    e.stopPropagation();
                    onUploadTheme(th.id);
                  }
                });
                opsWrap.appendChild(uploadBtn);
              }
              card.appendChild(opsWrap);
            }
          }

          card.addEventListener("click", () => {
            applyTheme(th.id);
            grid.querySelectorAll(".theme-card").forEach((c) => {
              c.classList.toggle("is-on", c.dataset.theme === th.id);
            });
          });
          grid.appendChild(card);
        }

        const actions = document.createElement("div");
        actions.className = "settings-actions";

        if (onCustomizeTheme) {
          const newBtn = document.createElement("button");
          newBtn.type = "button";
          newBtn.className = "settings-btn is-primary";
          newBtn.textContent = t("themeStore.newCustom");
          newBtn.addEventListener("click", () => onCustomizeTheme());
          actions.appendChild(newBtn);
        }
        if (onImportTheme) {
          const importBtn = document.createElement("button");
          importBtn.type = "button";
          importBtn.className = "settings-btn";
          importBtn.textContent = t("themeStore.importCss");
          importBtn.addEventListener("click", async () => {
            const ok = await onImportTheme();
            if (ok) {
              updateTabLabels();
              renderInstalled();
            }
          });
          actions.appendChild(importBtn);
        }

        const reloadBtn = document.createElement("button");
        reloadBtn.type = "button";
        reloadBtn.className = "settings-btn";
        reloadBtn.textContent = t("themeStore.reloadCss");
        reloadBtn.addEventListener("click", async () => {
          await reloadCustomThemes();
          updateTabLabels();
          renderInstalled();
        });
        actions.appendChild(reloadBtn);

        const folderBtn = document.createElement("button");
        folderBtn.type = "button";
        folderBtn.id = "theme-folder";
        folderBtn.className = "settings-btn";
        folderBtn.textContent = t("themeStore.openFolder");
        folderBtn.addEventListener("click", () => window.studio?.openThemeFolder());
        actions.appendChild(folderBtn);

        const note = document.createElement("p");
        note.className = "settings-note";
        note.textContent = t("themeStore.note");

        panelHost.append(grid, actions, note);
      };

      const renderGallery = () => {
        cleanupGallery();
        panelHost.replaceChildren();
        galleryHandle = renderThemeGalleryTab(panelHost, {
          flash,
          onInstalledChange: () => updateTabLabels(),
          onMinimizeForPreview: () => closeSettings(),
          onReopenGallery: () => openThemeStore({ initialTab: "gallery" }),
        });
      };

      const switchTab = (next) => {
        if (activeTab === next && panelHost.childNodes.length) return;
        activeTab = next;
        updateTabLabels();
        if (activeTab === "gallery") renderGallery();
        else renderInstalled();
      };

      tabInstalled.addEventListener("click", () => switchTab("installed"));
      tabGallery.addEventListener("click", () => switchTab("gallery"));
      tabsBar.append(tabInstalled, tabGallery);
      body.append(tabsBar, panelHost);

      updateTabLabels();
      if (activeTab === "gallery") renderGallery();
      else renderInstalled();
    };

    openSheet(t("themeStore.title"), renderBody, {
      wide: true,
      onClose: () => {
        cleanupGallery();
        if (getActiveGalleryPreview()) {
          showGalleryPreviewDock({
            flash,
            onReopenGallery: () => openThemeStore({ initialTab: "gallery" }),
          });
        }
      },
    });
  }

  function suspendSheet() {
    const panel = document.getElementById("settings");
    if (!panel || panel.hidden) return false;
    sheetSuspended = true;
    if (sheetKeyHandler) {
      document.removeEventListener("keydown", sheetKeyHandler, true);
      sheetKeyHandler = null;
    }
    panel.hidden = true;
    document.querySelector("#editor-host .cm-content")?.focus({ preventScroll: true });
    return true;
  }

  function resumeSheet() {
    const panel = document.getElementById("settings");
    if (!panel || !sheetSuspended) return false;
    sheetSuspended = false;
    panel.hidden = false;
    bindSheetKeys(panel);
    return true;
  }

  function closeSettings({ force = false } = {}) {
    if (!force && !sheetClosable) return;
    const panel = document.getElementById("settings");
    const hook = sheetOnClose;
    sheetOnClose = null;
    sheetClosable = true;
    sheetSuspended = false;
    const closeBtn = panel?.querySelector("#settings-close");
    if (closeBtn) closeBtn.disabled = false;
    if (sheetKeyHandler) {
      document.removeEventListener("keydown", sheetKeyHandler, true);
      sheetKeyHandler = null;
    }
    if (panel) {
      cancelSheetClose(panel);
      const shouldAnimate =
        !force &&
        !panel.hidden &&
        typeof window !== "undefined" &&
        typeof document !== "undefined" &&
        document.body?.classList?.contains("motion-ready") &&
        !window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
      if (shouldAnimate) {
        panel.classList.add("is-closing");
        sheetCloseTimer = setTimeout(() => {
          sheetCloseTimer = 0;
          panel.classList.remove("is-closing");
          panel.hidden = true;
        }, 120);
      } else {
        panel.hidden = true;
      }
    }
    if (hook) hook();
    const prev = lastFocusedEl;
    lastFocusedEl = null;
    if (prev && prev.isConnected && typeof prev.focus === "function") {
      prev.focus();
    } else {
      document.querySelector("#editor-host .cm-content")?.focus();
    }
  }

  return {
    openSheet,
    closeSettings,
    suspendSheet,
    resumeSheet,
    showLicense,
    openThemeStore,
  };
}
