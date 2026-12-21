/**
 * 在线主题库面板渲染器：挂载在主题商店弹窗的「在线主题库」标签页中。
 * 支持搜索、明暗/已安装筛选、标签筛选、实时预览到编辑区、一键安装/更新/卸载与自定义镜像源。
 */
import { i18n, t } from '../i18n.js';
import {
  applyTheme,
  deleteCustomTheme,
  getCustomThemes,
  getThemePreview,
  saveCustomTheme,
  setThemePreview,
} from './theme.js';
import {
  DEFAULT_THEME_GALLERY_WEB_URL,
  fetchOnlineRegistry,
  fetchOnlineThemeCss,
  filterRegistryThemes,
  formatDownloadCount,
  getCustomRegistryUrl,
  getInstalledThemeStatus,
  readCachedRegistry,
  setCustomRegistryUrl,
} from './theme-registry.js';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

const cssCache = new Map();
const persistedGalleryView = {
  query: '',
  mode: 'all',
};
let activeGalleryPreview = null; // { entry, css, baseUrl }
let previewDockEl = null;
let previewDockHandlers = { flash: null, onReopenGallery: null };
let previewChangeBound = false;

function getLocaleEntryName(entry) {
  return i18n.locale === 'en' ? (entry.nameEn || entry.name) : entry.name;
}

function bindPreviewChangeListener() {
  if (previewChangeBound || typeof document === 'undefined') return;
  previewChangeBound = true;
  document.addEventListener('theme-preview-change', (e) => {
    const pv = e?.detail?.preview;
    if (!pv || pv.source !== 'gallery') {
      activeGalleryPreview = null;
      hideGalleryPreviewDock();
    }
  });
}

export function getActiveGalleryPreview() {
  if (!activeGalleryPreview) return null;
  if (getThemePreview()?.source !== 'gallery') {
    activeGalleryPreview = null;
    return null;
  }
  return { ...activeGalleryPreview };
}

export function hideGalleryPreviewDock() {
  if (previewDockEl) {
    previewDockEl.remove();
    previewDockEl = null;
  }
}

export function clearGalleryPreview() {
  activeGalleryPreview = null;
  hideGalleryPreviewDock();
  setThemePreview(null);
}

export function showGalleryPreviewDock({ flash, onReopenGallery } = {}) {
  bindPreviewChangeListener();
  if (typeof flash === 'function') previewDockHandlers.flash = flash;
  if (typeof onReopenGallery === 'function') previewDockHandlers.onReopenGallery = onReopenGallery;
  const current = getActiveGalleryPreview();
  if (!current || typeof document === 'undefined') {
    hideGalleryPreviewDock();
    return;
  }

  const { entry, css } = current;
  const status = getInstalledThemeStatus(entry, getCustomThemes());
  const entryName = getLocaleEntryName(entry);

  const dock = el('div', 'tg-preview-dock');
  dock.id = 'theme-preview-dock';
  dock.setAttribute('role', 'status');
  dock.setAttribute('aria-live', 'polite');

  const swatch = el('span', 'tg-dock-swatch');
  const [paper = '#ffffff', accent = '#2563eb'] = entry.swatch || [];
  swatch.style.background = paper;
  const dot = document.createElement('i');
  dot.style.background = accent;
  swatch.appendChild(dot);

  const text = el('span', 'tg-pv-text', t('themeGallery.previewing', { name: entryName }));
  const actions = el('div', 'tg-pv-actions');

  const backBtn = el('button', 'settings-btn tg-btn', t('themeGallery.backToStore'));
  backBtn.type = 'button';
  backBtn.addEventListener('click', () => {
    hideGalleryPreviewDock();
    previewDockHandlers.onReopenGallery?.();
  });

  if (status === 'installed') {
    const useBtn = el('button', 'settings-btn is-primary tg-btn', t('themeGallery.use'));
    useBtn.type = 'button';
    useBtn.addEventListener('click', () => {
      applyTheme(entry.id);
      previewDockHandlers.flash?.(t('themeGallery.appliedMsg', { name: entryName }));
    });
    actions.append(backBtn, useBtn);
  } else {
    const primaryLabel =
      status === 'updatable'
        ? t('themeGallery.update', { v: entry.version })
        : t('themeGallery.installNow');
    const installBtn = el('button', 'settings-btn is-primary tg-btn', primaryLabel);
    installBtn.type = 'button';
    installBtn.addEventListener('click', async () => {
      installBtn.disabled = true;
      try {
        await saveCustomTheme({ id: entry.id, css, activate: true });
        entry.downloads = (Number(entry.downloads) || 0) + 1;
        clearGalleryPreview();
        previewDockHandlers.flash?.(t('themeGallery.installedMsg', { name: entryName }));
      } catch (err) {
        installBtn.disabled = false;
        previewDockHandlers.flash?.(t('themeGallery.installFail', { err: err?.message || err }));
      }
    });
    actions.append(backBtn, installBtn);
  }

  const exitBtn = el('button', 'settings-btn tg-btn', t('themeGallery.exitPreview'));
  exitBtn.type = 'button';
  exitBtn.addEventListener('click', () => clearGalleryPreview());
  actions.appendChild(exitBtn);

  dock.append(swatch, text, actions);

  hideGalleryPreviewDock();
  previewDockEl = dock;
  document.body.appendChild(dock);
}

export function renderThemeGalleryTab(
  container,
  { flash, onInstalledChange, onMinimizeForPreview, onReopenGallery } = {},
) {
  bindPreviewChangeListener();
  hideGalleryPreviewDock();
  if (typeof flash === 'function') previewDockHandlers.flash = flash;
  if (typeof onReopenGallery === 'function') previewDockHandlers.onReopenGallery = onReopenGallery;
  let disposed = false;

  const existingPreview = getActiveGalleryPreview();
  const state = {
    loading: false,
    error: '',
    baseUrl: '',
    galleryUrl: DEFAULT_THEME_GALLERY_WEB_URL,
    themes: [],
    fromCache: false,
    query: persistedGalleryView.query,
    mode: persistedGalleryView.mode,
    showSourceBar: false,
    previewingId: existingPreview ? existingPreview.entry.id : null,
    busyId: null,
  };

  const cached = readCachedRegistry({ allowExpired: true });
  if (cached) {
    state.baseUrl = cached.baseUrl;
    state.galleryUrl = cached.data.galleryUrl || DEFAULT_THEME_GALLERY_WEB_URL;
    state.themes = cached.data.themes || [];
    state.fromCache = true;
  }

  const root = el('div', 'tg-root');
  const toolbar = el('div', 'tg-toolbar');
  const sourcePanel = el('div', 'tg-source-panel');
  sourcePanel.hidden = true;
  const previewBanner = el('div', 'tg-preview-banner');
  previewBanner.hidden = true;
  const contentArea = el('div', 'tg-content');

  root.append(toolbar, sourcePanel, previewBanner, contentArea);
  container.appendChild(root);

  const getLocaleName = (entry) => (i18n.locale === 'en' ? (entry.nameEn || entry.name) : entry.name);
  const getLocaleDesc = (entry) => (i18n.locale === 'en' ? (entry.descriptionEn || entry.description) : entry.description);

  async function ensureCss(entry) {
    if (cssCache.has(entry.id)) return cssCache.get(entry.id);
    const css = await fetchOnlineThemeCss(entry, state.baseUrl);
    cssCache.set(entry.id, css);
    return css;
  }

  function clearPreview() {
    state.previewingId = null;
    clearGalleryPreview();
    renderPreviewBanner();
    renderCards();
  }

  async function togglePreview(entry) {
    if (state.previewingId === entry.id) {
      clearPreview();
      return;
    }
    state.busyId = entry.id;
    renderCards();
    try {
      const css = await ensureCss(entry);
      if (disposed) return;
      state.previewingId = entry.id;
      activeGalleryPreview = { entry, css, baseUrl: state.baseUrl };
      setThemePreview({
        id: entry.id,
        base: entry.base,
        dark: !!entry.dark,
        css,
        source: 'gallery',
      });
      renderPreviewBanner();
      if (typeof onMinimizeForPreview === 'function') {
        onMinimizeForPreview(entry);
        return;
      }
    } catch (err) {
      flash?.(t('themeGallery.previewFail', { err: err?.message || err }));
    } finally {
      if (!disposed) {
        state.busyId = null;
        renderCards();
      }
    }
  }

  async function installOrUpdate(entry) {
    state.busyId = entry.id;
    renderCards();
    renderPreviewBanner();
    try {
      const css = await ensureCss(entry);
      if (disposed) return;
      state.previewingId = null;
      clearGalleryPreview();
      await saveCustomTheme({ id: entry.id, css, activate: true });
      entry.downloads = (Number(entry.downloads) || 0) + 1;
      flash?.(t('themeGallery.installedMsg', { name: getLocaleName(entry) }));
      onInstalledChange?.();
    } catch (err) {
      flash?.(t('themeGallery.installFail', { err: err?.message || err }));
    } finally {
      if (!disposed) {
        state.busyId = null;
        renderPreviewBanner();
        renderCards();
      }
    }
  }

  async function uninstallTheme(entry) {
    const msg = t('customTheme.confirmDelete', { name: getLocaleName(entry) });
    const ok = window.studio?.confirm ? await window.studio.confirm(msg) : window.confirm(msg);
    if (!ok || disposed) return;
    state.busyId = entry.id;
    renderCards();
    try {
      await deleteCustomTheme(entry.id);
      flash?.(t('customTheme.deleted', { name: getLocaleName(entry) }));
      onInstalledChange?.();
    } finally {
      if (!disposed) {
        state.busyId = null;
        renderCards();
      }
    }
  }

  async function loadRegistry(forceRefresh = false) {
    state.loading = true;
    state.error = '';
    renderToolbarState();
    renderCards();
    try {
      const res = await fetchOnlineRegistry({ forceRefresh });
      if (disposed) return;
      state.baseUrl = res.baseUrl;
      state.galleryUrl = res.data.galleryUrl || DEFAULT_THEME_GALLERY_WEB_URL;
      state.themes = res.data.themes || [];
      state.fromCache = !!res.fromCache;
      if (forceRefresh) cssCache.clear();
      renderSourcePanel();
    } catch (err) {
      if (disposed) return;
      state.error = String(err?.message || err || 'Network error');
    } finally {
      if (!disposed) {
        state.loading = false;
        renderToolbarState();
        renderCards();
      }
    }
  }

  // Toolbar construction
  const searchInput = document.createElement('input');
  searchInput.type = 'search';
  searchInput.className = 'tg-search';
  searchInput.placeholder = t('themeGallery.searchPh');
  searchInput.value = state.query;
  searchInput.addEventListener('input', () => {
    state.query = searchInput.value;
    persistedGalleryView.query = state.query;
    renderCards();
  });

  const modeSeg = el('div', 'tg-segmented');
  const modeBtns = new Map();
  for (const [id, labelKey] of [
    ['all', 'themeGallery.modeAll'],
    ['light', 'themeGallery.modeLight'],
    ['dark', 'themeGallery.modeDark'],
    ['installed', 'themeGallery.modeInstalled'],
  ]) {
    const b = el('button', `tg-seg-btn${state.mode === id ? ' is-on' : ''}`, t(labelKey));
    b.type = 'button';
    b.addEventListener('click', () => {
      state.mode = id;
      persistedGalleryView.mode = id;
      for (const [k, btn] of modeBtns) btn.classList.toggle('is-on', k === id);
      renderCards();
    });
    modeBtns.set(id, b);
    modeSeg.appendChild(b);
  }

  const refreshBtn = el('button', 'settings-btn tg-btn', t('themeGallery.refresh'));
  refreshBtn.type = 'button';
  refreshBtn.addEventListener('click', () => loadRegistry(true));

  const sourceBtn = el('button', 'settings-btn tg-btn', t('themeGallery.source'));
  sourceBtn.type = 'button';
  sourceBtn.addEventListener('click', () => {
    state.showSourceBar = !state.showSourceBar;
    sourcePanel.hidden = !state.showSourceBar;
    renderSourcePanel();
  });

  toolbar.append(searchInput, modeSeg, refreshBtn, sourceBtn);

  function renderToolbarState() {
    refreshBtn.disabled = state.loading;
    refreshBtn.textContent = state.loading ? t('themeGallery.loadingShort') : t('themeGallery.refresh');
  }

  function renderSourcePanel() {
    sourcePanel.replaceChildren();
    const row = el('div', 'tg-source-row');
    const urlInput = document.createElement('input');
    urlInput.type = 'url';
    urlInput.className = 'menu-input tg-source-input';
    urlInput.placeholder = t('themeGallery.sourcePh');
    urlInput.value = getCustomRegistryUrl();

    const saveBtn = el('button', 'settings-btn is-primary tg-btn', t('themeGallery.saveSource'));
    saveBtn.type = 'button';
    saveBtn.addEventListener('click', () => {
      try {
        setCustomRegistryUrl(urlInput.value);
        cssCache.clear();
        flash?.(t('themeGallery.sourceSaved'));
        loadRegistry(true);
      } catch (err) {
        flash?.(String(err?.message || err));
      }
    });

    const resetBtn = el('button', 'settings-btn tg-btn', t('themeGallery.resetSource'));
    resetBtn.type = 'button';
    resetBtn.addEventListener('click', () => {
      urlInput.value = '';
      setCustomRegistryUrl('');
      cssCache.clear();
      flash?.(t('themeGallery.sourceReset'));
      loadRegistry(true);
    });

    const webBtn = el('button', 'settings-btn tg-btn', t('themeGallery.openWeb'));
    webBtn.type = 'button';
    webBtn.addEventListener('click', () => {
      const target = state.galleryUrl || DEFAULT_THEME_GALLERY_WEB_URL;
      if (window.studio?.openExternal) window.studio.openExternal(target);
      else window.open(target, '_blank', 'noopener');
    });

    row.append(urlInput, saveBtn, resetBtn, webBtn);
    const meta = el('p', 'tg-source-meta');
    meta.textContent = state.baseUrl
      ? t('themeGallery.activeSource', { url: state.baseUrl })
      : t('themeGallery.sourceHint');
    sourcePanel.append(row, meta);
  }

  function renderPreviewBanner() {
    if (!state.previewingId) {
      previewBanner.hidden = true;
      previewBanner.replaceChildren();
      return;
    }
    const entry =
      state.themes.find((x) => x.id === state.previewingId) ||
      (activeGalleryPreview?.entry?.id === state.previewingId ? activeGalleryPreview.entry : null);
    if (!entry) {
      previewBanner.hidden = true;
      previewBanner.replaceChildren();
      return;
    }
    previewBanner.hidden = false;
    previewBanner.replaceChildren();
    const txt = el('span', 'tg-pv-text', t('themeGallery.previewing', { name: getLocaleName(entry) }));
    const btns = el('div', 'tg-pv-actions');

    if (typeof onMinimizeForPreview === 'function') {
      const viewDocBtn = el('button', 'settings-btn tg-btn', t('themeGallery.viewDoc'));
      viewDocBtn.type = 'button';
      viewDocBtn.addEventListener('click', () => onMinimizeForPreview(entry));
      btns.appendChild(viewDocBtn);
    }

    const status = getInstalledThemeStatus(entry, getCustomThemes());
    if (status === 'installed') {
      const useBtn = el('button', 'settings-btn is-primary tg-btn', t('themeGallery.use'));
      useBtn.type = 'button';
      useBtn.disabled = state.busyId === entry.id;
      useBtn.addEventListener('click', () => {
        clearPreview();
        applyTheme(entry.id);
        flash?.(t('themeGallery.appliedMsg', { name: getLocaleName(entry) }));
      });
      btns.appendChild(useBtn);
    } else {
      const installLabel =
        status === 'updatable'
          ? t('themeGallery.update', { v: entry.version })
          : t('themeGallery.installNow');
      const installBtn = el('button', 'settings-btn is-primary tg-btn', installLabel);
      installBtn.type = 'button';
      installBtn.disabled = state.busyId === entry.id;
      installBtn.addEventListener('click', () => installOrUpdate(entry));
      btns.appendChild(installBtn);
    }

    const exitBtn = el('button', 'settings-btn tg-btn', t('themeGallery.exitPreview'));
    exitBtn.type = 'button';
    exitBtn.addEventListener('click', clearPreview);

    btns.appendChild(exitBtn);
    previewBanner.append(txt, btns);
  }

  function buildMiniPreview(entry) {
    const p = entry.preview || {};
    const shot = el('div', 'tg-mini');
    shot.style.background = p.bg || entry.swatch[0];
    shot.style.color = p.text || entry.swatch[2];

    const bar = el('div', 'tg-mini-bar');
    bar.style.background = p.chromeBg || p.bgSoft;
    bar.style.borderBottomColor = p.border;
    bar.style.color = p.chromeText || p.textMuted;
    const dots = el('span', 'tg-mini-dots');
    for (const c of [p.accent, p.synFunc, p.synString]) {
      const d = document.createElement('i');
      d.style.background = c || '#888';
      dots.appendChild(d);
    }
    bar.append(dots, el('span', '', entry.dark ? t('themeGallery.darkShort') : t('themeGallery.lightShort')));

    const body = el('div', 'tg-mini-body');
    const h = el('div', 'tg-mini-h1', getLocaleName(entry));
    h.style.color = p.heading || p.text;

    const line = el('div', 'tg-mini-line');
    const linkSpan = el('span', '', 'link');
    linkSpan.style.color = p.accent;
    const codeSpan = el('code', '', 'fn()');
    codeSpan.style.background = p.codeBg;
    codeSpan.style.color = p.codeText;
    line.append(document.createTextNode('Markdown · '), linkSpan, document.createTextNode(' · '), codeSpan);

    const quote = el('div', 'tg-mini-quote', 'Quote block preview');
    quote.style.borderLeftColor = p.quoteBar;
    quote.style.background = p.quoteBg;
    quote.style.color = p.textMuted;

    const code = el('div', 'tg-mini-code');
    code.style.background = p.fenceBg || p.codeBg;
    code.style.borderColor = p.fenceBorder || p.border;
    code.style.color = p.fenceText || p.text;
    const kw = el('span', '', 'const ');
    kw.style.color = p.synKeyword;
    const fn = el('span', '', 'theme');
    fn.style.color = p.synFunc;
    const str = el('span', '', ` = "${entry.id}"`);
    str.style.color = p.synString;
    code.append(kw, fn, str);

    body.append(h, line, quote, code);
    shot.append(bar, body);
    shot.addEventListener('click', () => togglePreview(entry));
    return shot;
  }

  function renderCards() {
    contentArea.replaceChildren();

    if (state.loading && !state.themes.length) {
      contentArea.appendChild(el('div', 'tg-state', t('themeGallery.loading')));
      return;
    }

    if (state.error && !state.themes.length) {
      const box = el('div', 'tg-state is-error');
      box.appendChild(el('p', 'tg-err-title', t('themeGallery.loadError')));
      box.appendChild(el('p', 'tg-err-detail', state.error));
      const retryRow = el('div', 'tg-err-actions');
      const retryBtn = el('button', 'settings-btn is-primary tg-btn', t('themeGallery.retry'));
      retryBtn.type = 'button';
      retryBtn.addEventListener('click', () => loadRegistry(true));
      const cfgBtn = el('button', 'settings-btn tg-btn', t('themeGallery.configSource'));
      cfgBtn.type = 'button';
      cfgBtn.addEventListener('click', () => {
        state.showSourceBar = true;
        sourcePanel.hidden = false;
        renderSourcePanel();
      });
      retryRow.append(retryBtn, cfgBtn);
      box.appendChild(retryRow);
      contentArea.appendChild(box);
      return;
    }

    const customThemes = getCustomThemes();
    const filtered = filterRegistryThemes(state.themes, {
      query: state.query,
      mode: state.mode,
      tag: 'all',
      customThemes,
    });

    if (!filtered.length) {
      contentArea.appendChild(el('div', 'tg-state', t('themeGallery.empty')));
      return;
    }

    const grid = el('div', 'tg-grid');
    for (const entry of filtered) {
      const status = getInstalledThemeStatus(entry, customThemes);
      const isPv = state.previewingId === entry.id;
      const isBusy = state.busyId === entry.id;

      const card = el('article', `tg-card${isPv ? ' is-previewing' : ''}`);
      card.appendChild(buildMiniPreview(entry));

      const info = el('div', 'tg-card-info');
      const head = el('div', 'tg-card-head');
      head.appendChild(el('h4', 'tg-card-title', getLocaleName(entry)));
      const sw = el('span', 'tg-swatches');
      for (const c of entry.swatch || []) {
        const dot = document.createElement('i');
        dot.style.background = c;
        sw.appendChild(dot);
      }
      head.appendChild(sw);

      const desc = el('p', 'tg-card-desc', getLocaleDesc(entry));
      const meta = el('div', 'tg-card-meta');
      meta.appendChild(el('span', '', `v${entry.version}`));
      meta.appendChild(el('span', '', '·'));
      meta.appendChild(el('span', '', entry.author));
      meta.appendChild(el('span', '', '·'));
      meta.appendChild(el('span', '', `↓ ${formatDownloadCount(entry.downloads)}`));
      if (status === 'installed') meta.appendChild(el('span', 'tg-badge is-ok', t('themeGallery.installedBadge')));
      else if (status === 'updatable') meta.appendChild(el('span', 'tg-badge is-upd', t('themeGallery.updatableBadge')));

      info.append(head, desc, meta);

      const actions = el('div', 'tg-card-actions');
      const pvBtn = el('button', `settings-btn tg-btn${isPv ? ' is-active' : ''}`, isPv ? t('themeGallery.stopPreview') : t('themeGallery.preview'));
      pvBtn.type = 'button';
      pvBtn.disabled = isBusy;
      pvBtn.addEventListener('click', () => togglePreview(entry));
      actions.appendChild(pvBtn);

      if (status === 'not_installed') {
        const instBtn = el('button', 'settings-btn is-primary tg-btn', isBusy ? '…' : t('themeGallery.install'));
        instBtn.type = 'button';
        instBtn.disabled = isBusy;
        instBtn.addEventListener('click', () => installOrUpdate(entry));
        actions.appendChild(instBtn);
      } else if (status === 'updatable') {
        const updBtn = el('button', 'settings-btn is-primary tg-btn', isBusy ? '…' : t('themeGallery.update', { v: entry.version }));
        updBtn.type = 'button';
        updBtn.disabled = isBusy;
        updBtn.addEventListener('click', () => installOrUpdate(entry));
        actions.appendChild(updBtn);
      } else {
        const useBtn = el('button', 'settings-btn tg-btn', t('themeGallery.use'));
        useBtn.type = 'button';
        useBtn.disabled = isBusy;
        useBtn.addEventListener('click', () => {
          clearPreview();
          applyTheme(entry.id);
          flash?.(t('themeGallery.appliedMsg', { name: getLocaleName(entry) }));
        });
        const delBtn = el('button', 'settings-btn is-danger tg-btn tg-btn-icon', t('themeGallery.uninstall'));
        delBtn.type = 'button';
        delBtn.disabled = isBusy;
        delBtn.addEventListener('click', () => uninstallTheme(entry));
        actions.append(useBtn, delBtn);
      }

      card.append(info, actions);
      grid.appendChild(card);
    }

    contentArea.appendChild(grid);
  }

  renderPreviewBanner();
  renderCards();
  loadRegistry(false);

  return {
    destroy() {
      disposed = true;
    },
  };
}
