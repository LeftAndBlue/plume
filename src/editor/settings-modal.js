/**
 * 通用弹层底座（openSheet / closeSettings）、主题商店与许可弹窗（从 runtime.js 抽离）。
 * 原独立「设置」页与「图床设置」弹窗已拆分整合进功能菜单（文件 / 视图 / 图片 / 主题）。
 */
import { applyTheme, currentThemeId, getAllThemes, reloadCustomThemes } from './theme.js';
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

export function createSettingsModal({ onCustomizeTheme = null, onImportTheme = null } = {}) {
  let sheetOnClose = null;
  let sheetClosable = true;
  let lastFocusedEl = null;
  let sheetKeyHandler = null;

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
    // 若当前已有未关闭的询问弹窗被新弹窗覆盖，先结算旧 onClose，避免 Promise 永挂死锁。
    const prevHook = sheetOnClose;
    sheetOnClose = null;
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

  function openThemeStore() {
    const renderBody = (body) => {
      const current = currentThemeId();
      const themes = getAllThemes();
      const grid = document.createElement("div");
      grid.className = "theme-grid";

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
          badge.textContent = t("themeStore.customBadge");
          card.appendChild(badge);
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
          if (ok) openThemeStore();
        });
        actions.appendChild(importBtn);
      }

      const reloadBtn = document.createElement("button");
      reloadBtn.type = "button";
      reloadBtn.className = "settings-btn";
      reloadBtn.textContent = t("themeStore.reloadCss");
      reloadBtn.addEventListener("click", async () => {
        await reloadCustomThemes();
        openThemeStore();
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

      body.append(grid, actions, note);
    };

    openSheet(t("themeStore.title"), renderBody);
  }

  function closeSettings({ force = false } = {}) {
    if (!force && !sheetClosable) return;
    const panel = document.getElementById("settings");
    const hook = sheetOnClose;
    sheetOnClose = null;
    sheetClosable = true;
    const closeBtn = panel?.querySelector("#settings-close");
    if (closeBtn) closeBtn.disabled = false;
    if (sheetKeyHandler) {
      document.removeEventListener("keydown", sheetKeyHandler, true);
      sheetKeyHandler = null;
    }
    if (panel) panel.hidden = true;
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
    showLicense,
    openThemeStore,
  };
}
