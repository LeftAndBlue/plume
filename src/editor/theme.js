import { refreshDecorations } from './live-preview.js';
import { clampContentPct, legacyContentPxToPct } from './extrasText.js';
import { APPEARANCE_KEY, CUSTOM_THEMES_KEY } from './storage-keys.js';
import { THEMES } from './theme-catalog.js';
import { BUILTIN_THEME_CSS } from './builtin-theme-css.js';
import {
  isValidCustomThemeId,
  normalizeModeBg,
  parseCssVars,
  parseCustomThemeCss,
  rewriteBaseThemeCssForId,
} from './custom-theme.js';

export { THEMES };

const LEGACY_KEY = 'mdstudio.theme';
const STORAGE_KEY = APPEARANCE_KEY;

const DEFAULT_PREFS = {
  theme: 'white',
  fontStyle: 'theme',
  fontFamily: '',
  fontSize: 16,
  density: 'comfortable',
  lineHeight: 1.75,
  paraEm: 0.85,
  blockPx: 18,
  pageWidth: 'standard',
  contentPct: 72,
  codePx: 0,
  firstLineIndent: false,
  codeLineNumbers: true,
  codeWordWrap: true,
  codeMacDots: false,
  codeLigatures: true,
  headingNumbering: false,
  headingStyle: 'default',
  pageCard: false,
  tableStyle: 'default',
  imageCaptions: true,
  hrStyle: 'default',
  pdfPageNumbers: false,
  spellcheck: false,
  /** 导出排版模板：doc（文档）/ book（书籍）/ paper（论文），见 export-style.js */
  exportTemplate: 'doc',
  /** 按明/暗模式分槽的查看（非源码）与源码模式独立背景色覆盖；空串表示跟随主题 */
  modeBg: {
    light: { view: '', source: '' },
    dark: { view: '', source: '' },
  },
};

const FONT_STYLE_SET = new Set(['theme', 'sans', 'serif', 'custom']);
const HEADING_STYLE_SET = new Set(['default', 'underline', 'bar', 'pill', 'editorial']);
const TABLE_STYLE_SET = new Set(['default', 'minimal', 'academic']);
const HR_STYLE_SET = new Set(['default', 'gradient', 'dots']);

const DENSITY_MAP = {
  compact: { lineHeight: '1.62', paraSpacing: '0.5em', blockGap: '10px' },
  comfortable: { lineHeight: '1.75', paraSpacing: '0.85em', blockGap: '18px' },
  loose: { lineHeight: '1.9', paraSpacing: '1.15em', blockGap: '24px' },
};

const WIDTH_MAP = {
  narrow: 58,
  standard: 72,
  wide: 84,
  full: 100,
};

export const PAGE_WIDTH_ORDER = ['narrow', 'standard', 'wide', 'full'];

export function stepPageWidth(currentWidth, currentPct, delta) {
  const dir = delta > 0 ? 1 : delta < 0 ? -1 : 0;
  const idx = PAGE_WIDTH_ORDER.indexOf(currentWidth);
  if (idx >= 0) {
    return PAGE_WIDTH_ORDER[Math.max(0, Math.min(PAGE_WIDTH_ORDER.length - 1, idx + dir))];
  }
  const pct = clampContentPct(currentPct, 72);
  if (dir > 0) {
    return PAGE_WIDTH_ORDER.find((id) => WIDTH_MAP[id] > pct) || 'full';
  }
  if (dir < 0) {
    for (let i = PAGE_WIDTH_ORDER.length - 1; i >= 0; i--) {
      if (WIDTH_MAP[PAGE_WIDTH_ORDER[i]] < pct) return PAGE_WIDTH_ORDER[i];
    }
    return 'narrow';
  }
  return 'standard';
}

const SANS = '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Open Sans", "HarmonyOS Sans SC", "PingFang SC", "Source Han Sans SC", "Noto Sans CJK SC", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif';
const SERIF = '"Charter", Georgia, Cambria, "Times New Roman", "LXGW WenKai", "Source Han Serif SC", "Noto Serif CJK SC", "Songti SC", SimSun, serif';

let currentPrefs = { ...DEFAULT_PREFS, modeBg: normalizeModeBg(DEFAULT_PREFS.modeBg) };
const editorViewRefs = new Set();

let customThemes = [];
let userBaseCss = '';
let builtinOverrideCss = {};
let previewState = null;
let watcherBound = false;

const builtinVarsCache = Object.create(null);

function getBuiltinVarsMap() {
  for (const th of THEMES) {
    if (!builtinVarsCache[th.id] && BUILTIN_THEME_CSS[th.id]) {
      builtinVarsCache[th.id] = parseCssVars(BUILTIN_THEME_CSS[th.id]);
    }
  }
  return builtinVarsCache;
}

export function getBuiltinThemeVars(id = 'white') {
  const map = getBuiltinVarsMap();
  return { ...(map[id] || map.white || {}) };
}

export function getBuiltinThemeCss(id = 'white') {
  return BUILTIN_THEME_CSS[id] || BUILTIN_THEME_CSS.white || '';
}

export function getCustomThemes() {
  return [...customThemes];
}

export function getAllThemes() {
  return [...THEMES, ...customThemes];
}

export function getThemeMeta(id) {
  return getAllThemes().find((t) => t.id === id) || null;
}

function hasThemeId(id) {
  return !!getThemeMeta(id);
}

export function getThemeExportBundle(id = currentThemeId()) {
  const meta = getThemeMeta(id);
  if (meta?.custom) {
    return {
      theme: meta.id,
      custom: true,
      customBase: meta.base || (meta.dark ? 'night' : 'white'),
      customDark: !!meta.dark,
      customCss: meta.rawCss || '',
      userBaseCss: userBaseCss || '',
    };
  }
  const safeId = meta ? meta.id : 'white';
  return {
    theme: safeId,
    custom: false,
    customBase: safeId,
    customDark: !!meta?.dark,
    customCss: builtinOverrideCss[safeId] || '',
    userBaseCss: userBaseCss || '',
  };
}

export function bindThemeEditorView(view) {
  if (!view) return;
  editorViewRefs.add(view);
  view.requestMeasure();
}

export function unbindThemeEditorView(view) {
  if (!view) return;
  editorViewRefs.delete(view);
}

export function getAppearance() {
  return { ...currentPrefs, modeBg: normalizeModeBg(currentPrefs.modeBg) };
}

export function currentThemeId() {
  return currentPrefs.theme || 'white';
}

function isDarkTheme(id = currentThemeId()) {
  const meta = getThemeMeta(id);
  if (meta) return !!meta.dark;
  return THEMES[0].dark;
}

function readBrowserCustomThemeEntries() {
  try {
    const raw = JSON.parse(localStorage.getItem(CUSTOM_THEMES_KEY) || '[]');
    if (!Array.isArray(raw)) return [];
    return raw.filter((item) => item && typeof item.id === 'string' && typeof item.css === 'string' && isValidCustomThemeId(item.id));
  } catch {
    return [];
  }
}

function writeBrowserCustomThemeEntries(entries) {
  try {
    localStorage.setItem(CUSTOM_THEMES_KEY, JSON.stringify(entries));
  } catch {
    /* ignore */
  }
}

function ensureStyleElement(id) {
  if (typeof document === 'undefined') return null;
  let el = document.getElementById(id);
  if (!el) {
    el = document.createElement('style');
    el.id = id;
    document.head?.appendChild(el);
  }
  return el;
}

function setStyleText(id, css) {
  const el = ensureStyleElement(id);
  if (el && el.textContent !== css) el.textContent = css;
}

function disableLegacyUserCssLinks() {
  if (typeof document === 'undefined') return;
  for (const id of ['base_user_css', 'theme_user_css']) {
    const link = document.getElementById(id);
    if (link) {
      link.disabled = true;
      link.removeAttribute('href');
    }
  }
}

export async function reloadCustomThemes({ silent = false } = {}) {
  const builtinVars = getBuiltinVarsMap();
  if (typeof window !== 'undefined' && window.studio?.listThemes) {
    try {
      const payload = await window.studio.listThemes();
      userBaseCss = typeof payload?.base_css === 'string' ? payload.base_css : '';
      builtinOverrideCss = payload?.overrides && typeof payload.overrides === 'object' ? { ...payload.overrides } : {};
      const list = Array.isArray(payload?.customs) ? payload.customs : [];
      customThemes = list
        .filter((item) => item && isValidCustomThemeId(item.id))
        .map((item) => ({
          ...parseCustomThemeCss(item.id, item.css, builtinVars),
          filePath: item.path || '',
          mtimeMs: item.mtime_ms || 0,
        }));
    } catch {
      /* 读取失败时保留现有主题状态 */
    }
  } else {
    userBaseCss = '';
    builtinOverrideCss = {};
    customThemes = readBrowserCustomThemeEntries().map((item) =>
      parseCustomThemeCss(item.id, item.css, builtinVars),
    );
  }

  let fallbackReset = false;
  if (!hasThemeId(currentPrefs.theme)) {
    currentPrefs.theme = 'white';
    fallbackReset = true;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(currentPrefs));
      localStorage.setItem(LEGACY_KEY, currentPrefs.theme);
    } catch {
      /* ignore */
    }
  }

  if (typeof document !== 'undefined') {
    applyAppearance();
    if (fallbackReset) {
      document.dispatchEvent(new CustomEvent('theme-change', { detail: { id: currentPrefs.theme } }));
    }
    if (!silent) {
      document.dispatchEvent(new CustomEvent('themes-updated'));
    }
  }
  return { customCount: customThemes.length, totalCount: getAllThemes().length };
}

export async function saveCustomTheme({ id, css, activate = true }) {
  if (!isValidCustomThemeId(id)) {
    throw new Error('主题 ID 不合法，请使用小写字母、数字、连字符或下划线');
  }
  if (typeof window !== 'undefined' && window.studio?.saveCustomTheme) {
    await window.studio.saveCustomTheme(id, css);
    await reloadCustomThemes({ silent: true });
  } else {
    const entries = readBrowserCustomThemeEntries().filter((it) => it.id !== id);
    entries.push({ id, css });
    entries.sort((a, b) => a.id.localeCompare(b.id));
    writeBrowserCustomThemeEntries(entries);
    await reloadCustomThemes({ silent: true });
  }
  if (activate) {
    await applyTheme(id);
  }
  if (typeof document !== 'undefined') {
    document.dispatchEvent(new CustomEvent('themes-updated'));
  }
  return getThemeMeta(id);
}

export async function deleteCustomTheme(id) {
  if (!isValidCustomThemeId(id)) return false;
  if (typeof window !== 'undefined' && window.studio?.deleteCustomTheme) {
    await window.studio.deleteCustomTheme(id);
  } else {
    const entries = readBrowserCustomThemeEntries().filter((it) => it.id !== id);
    writeBrowserCustomThemeEntries(entries);
  }
  const wasActive = currentPrefs.theme === id;
  if (wasActive) currentPrefs.theme = 'white';
  await reloadCustomThemes({ silent: true });
  if (wasActive && typeof document !== 'undefined') {
    document.dispatchEvent(new CustomEvent('theme-change', { detail: { id: currentPrefs.theme } }));
  }
  if (typeof document !== 'undefined') {
    document.dispatchEvent(new CustomEvent('themes-updated'));
  }
  return true;
}

function dispatchThemePreviewChange() {
  if (typeof document !== 'undefined') {
    document.dispatchEvent(
      new CustomEvent('theme-preview-change', { detail: { preview: getThemePreview() } }),
    );
  }
}

export function getThemePreview() {
  return previewState ? { ...previewState } : null;
}

export function setThemePreview(preview) {
  if (!preview || !preview.css) {
    previewState = null;
    setStyleText('plume_theme_preview_css', '');
    applyAppearance();
    dispatchThemePreviewChange();
    return;
  }
  const previewId = preview.id || '__plume_preview__';
  const baseId = preview.base && BUILTIN_THEME_CSS[preview.base] ? preview.base : preview.dark ? 'night' : 'white';
  const baseCss = BUILTIN_THEME_CSS[baseId]
    ? rewriteBaseThemeCssForId(BUILTIN_THEME_CSS[baseId], previewId)
    : '';
  previewState = {
    id: previewId,
    dark: !!preview.dark,
    source: preview.source || '',
  };
  setStyleText('plume_theme_preview_css', `${baseCss}\n${preview.css}`);
  applyAppearance();
  dispatchThemePreviewChange();
}

export async function initTheme() {
  await reloadCustomThemes({ silent: true });
  if (!watcherBound && typeof window !== 'undefined' && window.studio?.onThemesChanged) {
    watcherBound = true;
    window.studio.onThemesChanged(() => {
      reloadCustomThemes();
    });
  }
  loadAppearance();
}

function loadAppearance() {
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (saved && typeof saved === 'object') {
      currentPrefs = { ...DEFAULT_PREFS, ...saved };
    } else {
      saved = null;
      const legacy = localStorage.getItem(LEGACY_KEY);
      currentPrefs = { ...DEFAULT_PREFS, ...(legacy ? { theme: legacy } : {}) };
    }
  } catch {
    saved = null;
    currentPrefs = { ...DEFAULT_PREFS };
  }
  if (!hasThemeId(currentPrefs.theme)) currentPrefs.theme = 'white';
  if (
    !FONT_STYLE_SET.has(currentPrefs.fontStyle) ||
    (currentPrefs.fontStyle === 'custom' && !String(currentPrefs.fontFamily || '').trim())
  ) {
    currentPrefs.fontStyle = 'theme';
  }
  if (!saved || saved.lineHeight == null) {
    const density = DENSITY_MAP[currentPrefs.density] || DENSITY_MAP.comfortable;
    currentPrefs.lineHeight = Number(density.lineHeight);
    currentPrefs.paraEm = parseFloat(density.paraSpacing);
    currentPrefs.blockPx = parseInt(density.blockGap, 10);
  }
  if (!saved || saved.contentPct == null) {
    if (saved && saved.pageWidth === 'custom' && saved.contentPx != null) {
      currentPrefs.contentPct = legacyContentPxToPct(saved.contentPx, 72);
    } else {
      const presetPct = WIDTH_MAP[currentPrefs.pageWidth];
      currentPrefs.contentPct = presetPct && presetPct < 100 ? presetPct : 72;
    }
  } else {
    currentPrefs.contentPct = clampContentPct(saved.contentPct, 72);
  }
  currentPrefs.modeBg = normalizeModeBg(currentPrefs.modeBg);
  delete currentPrefs.contentPx;
  applyAppearance();
  return getAppearance();
}

export function updateAppearance(patch) {
  const safePatch = patch && typeof patch === 'object' ? patch : {};
  const next = { ...currentPrefs, ...safePatch };
  if (safePatch.modeBg && typeof safePatch.modeBg === 'object') {
    const cur = normalizeModeBg(currentPrefs.modeBg);
    next.modeBg = normalizeModeBg({
      light: { ...cur.light, ...(safePatch.modeBg.light || {}) },
      dark: { ...cur.dark, ...(safePatch.modeBg.dark || {}) },
    });
  } else {
    next.modeBg = normalizeModeBg(next.modeBg);
  }
  currentPrefs = next;
  if (!hasThemeId(currentPrefs.theme)) currentPrefs.theme = 'white';
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(currentPrefs));
    localStorage.setItem(LEGACY_KEY, currentPrefs.theme);
  } catch {
    /* 隐私模式写不进去时，这一次会话里的外观仍然生效 */
  }
  applyAppearance();
}

export function resetAppearance() {
  const hadPreview = !!previewState;
  if (hadPreview) {
    previewState = null;
    setStyleText('plume_theme_preview_css', '');
  }
  currentPrefs = { ...DEFAULT_PREFS, modeBg: normalizeModeBg(DEFAULT_PREFS.modeBg) };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(currentPrefs));
    localStorage.setItem(LEGACY_KEY, currentPrefs.theme);
  } catch {
    /* ignore */
  }
  applyAppearance();
  if (hadPreview) dispatchThemePreviewChange();
  document.dispatchEvent(new CustomEvent('theme-change', { detail: { id: currentPrefs.theme } }));
  return getAppearance();
}

export async function applyTheme(id, { silent = false } = {}) {
  if (!hasThemeId(id)) return;
  const hadPreview = !!previewState;
  if (hadPreview) {
    previewState = null;
    setStyleText('plume_theme_preview_css', '');
  }
  const keepCustomFont =
    currentPrefs.fontStyle === 'custom' && !!String(currentPrefs.fontFamily || '').trim();
  updateAppearance(keepCustomFont ? { theme: id } : { theme: id, fontStyle: 'theme' });
  if (hadPreview) dispatchThemePreviewChange();
  if (!silent) document.dispatchEvent(new CustomEvent('theme-change', { detail: { id } }));
}

export function applyAppearanceCommand(spec) {
  const [key, value] = String(spec || '').split(':');
  const now = currentPrefs;
  if (key === 'density' && DENSITY_MAP[value]) {
    const density = DENSITY_MAP[value];
    updateAppearance({
      density: value,
      lineHeight: Number(density.lineHeight),
      paraEm: parseFloat(density.paraSpacing),
      blockPx: parseInt(density.blockGap, 10),
    });
  }
  else if (key === 'width' && WIDTH_MAP[value] != null) {
    const pct = WIDTH_MAP[value];
    updateAppearance({
      pageWidth: value,
      contentPct: pct < 100 ? pct : clampContentPct(now.contentPct, 72),
    });
  }
  else if (key === 'font' && (value === 'theme' || value === 'sans' || value === 'serif' || value === 'custom')) updateAppearance({ fontStyle: value });
  else if (key === 'size') updateAppearance({ fontSize: Number(value) || 16 });
  else if (key === 'indent') updateAppearance({ firstLineIndent: !now.firstLineIndent });
  else if (key === 'code-ln') updateAppearance({ codeLineNumbers: !now.codeLineNumbers });
  else if (key === 'code-wrap') updateAppearance({ codeWordWrap: now.codeWordWrap === false });
  else if (key === 'code-dots') updateAppearance({ codeMacDots: !now.codeMacDots });
  else if (key === 'code-ligatures') updateAppearance({ codeLigatures: now.codeLigatures === false });
  else if (key === 'heading-num') updateAppearance({ headingNumbering: !now.headingNumbering });
  else if (key === 'heading-style' && HEADING_STYLE_SET.has(value)) updateAppearance({ headingStyle: value });
  else if (key === 'page-card') updateAppearance({ pageCard: !now.pageCard });
  else if (key === 'table-style' && TABLE_STYLE_SET.has(value)) updateAppearance({ tableStyle: value });
  else if (key === 'img-captions') updateAppearance({ imageCaptions: now.imageCaptions === false });
  else if (key === 'hr-style' && HR_STYLE_SET.has(value)) updateAppearance({ hrStyle: value });
  else if (key === 'pdf-page-num') updateAppearance({ pdfPageNumbers: !now.pdfPageNumbers });
  else if (key === 'spell') updateAppearance({ spellcheck: !now.spellcheck });
  else if (key === 'export-style' && value) updateAppearance({ exportTemplate: value });
}

/** 按版心百分比连续映射字符行宽上限（em），消除宽屏滑块死区并兼顾超宽屏阅读宽度。 */
export function computeMeasureMax(widthPct, pageWidth = 'custom') {
  const pct = clampContentPct(widthPct, 72);
  if (pageWidth === 'full' || pct >= 100) return '100%';
  return `${pct + 2}em`;
}

function applyAppearance() {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const p = currentPrefs;

  const activeThemeId = previewState ? previewState.id : p.theme;
  const dark = previewState ? previewState.dark : isDarkTheme(p.theme);
  const mode = dark ? 'dark' : 'light';

  root.dataset.theme = activeThemeId;
  root.dataset.codeLn = p.codeLineNumbers ? '1' : '0';
  root.dataset.codeWrap = p.codeWordWrap !== false ? '1' : '0';
  root.dataset.codeDots = p.codeMacDots ? '1' : '0';
  root.dataset.codeLigatures = p.codeLigatures !== false ? '1' : '0';
  root.dataset.headingNum = p.headingNumbering ? '1' : '0';
  root.dataset.headingStyle = HEADING_STYLE_SET.has(p.headingStyle) ? p.headingStyle : 'default';
  root.dataset.pageCard = p.pageCard ? '1' : '0';
  root.dataset.tableStyle = TABLE_STYLE_SET.has(p.tableStyle) ? p.tableStyle : 'default';
  root.dataset.imageCaptions = p.imageCaptions !== false ? '1' : '0';
  root.dataset.hrStyle = HR_STYLE_SET.has(p.hrStyle) ? p.hrStyle : 'default';
  root.style.colorScheme = mode;
  document.body.dataset.theme = activeThemeId;
  document.body.dataset.mode = mode;

  root.style.setProperty('--editor-font-size', `${p.fontSize}px`);
  const widthPct = p.pageWidth === 'full' ? 100 : clampContentPct(p.contentPct, 72);
  root.style.setProperty('--content-width', `${widthPct}%`);
  root.style.setProperty('--measure-max', computeMeasureMax(widthPct, p.pageWidth));
  root.style.setProperty('--line-height', String(p.lineHeight || 1.75));
  root.style.setProperty('--para-spacing', `${p.paraEm ?? 0.85}em`);
  const blockScale = Math.max(0, Number(p.blockPx ?? 18)) / 18;
  root.style.setProperty('--block-gap-scale', blockScale.toFixed(4));
  root.style.removeProperty('--block-gap');
  root.style.setProperty('--para-indent', p.firstLineIndent ? '2em' : '0em');
  if (p.codePx) root.style.setProperty('--code-font-size', `${p.codePx}px`);
  else root.style.setProperty('--code-font-size', '0.875em');

  if (p.fontStyle === 'serif') root.style.setProperty('--font-body', SERIF);
  else if (p.fontStyle === 'sans') root.style.setProperty('--font-body', SANS);
  else if (p.fontStyle === 'custom' && p.fontFamily) root.style.setProperty('--font-body', p.fontFamily);
  else root.style.removeProperty('--font-body');

  const modeBgSlot = normalizeModeBg(p.modeBg)[mode];
  if (modeBgSlot.view) root.style.setProperty('--view-bg-override', modeBgSlot.view);
  else root.style.removeProperty('--view-bg-override');
  if (modeBgSlot.source) root.style.setProperty('--source-bg-override', modeBgSlot.source);
  else root.style.removeProperty('--source-bg-override');

  disableLegacyUserCssLinks();
  if (previewState) {
    setStyleText('plume_custom_theme_base_css', '');
    setStyleText('plume_custom_theme_css', '');
  } else {
    setStyleText('plume_theme_preview_css', '');
    const meta = getThemeMeta(p.theme);
    if (meta?.custom) {
      const baseCss = BUILTIN_THEME_CSS[meta.base]
        ? rewriteBaseThemeCssForId(BUILTIN_THEME_CSS[meta.base], meta.id)
        : '';
      setStyleText('plume_custom_theme_base_css', baseCss);
      setStyleText('plume_custom_theme_css', meta.rawCss || '');
    } else {
      setStyleText('plume_custom_theme_base_css', '');
      setStyleText('plume_custom_theme_css', builtinOverrideCss[p.theme] || '');
    }
  }
  setStyleText('plume_user_base_css', userBaseCss || '');
  if (previewState) {
    const pvEl = ensureStyleElement('plume_theme_preview_css');
    if (pvEl?.parentNode && pvEl.parentNode.lastElementChild !== pvEl) {
      pvEl.parentNode.appendChild(pvEl);
    }
  }

  syncNativeChrome(activeThemeId, dark);
  document.dispatchEvent(new CustomEvent('appearance-change'));

  if (editorViewRefs.size) {
    requestAnimationFrame(() => {
      for (const v of editorViewRefs) {
        if (!v?.dom?.isConnected) continue;
        v.requestMeasure();
        v.dispatch({ effects: refreshDecorations.of(null) });
      }
    });
  }
}

function syncNativeChrome(id, darkOverride) {
  if (!window.studio?.setChrome) return;
  const cs = getComputedStyle(document.body);
  const pick = (name, fallback) => (cs.getPropertyValue(name) || '').trim() || fallback;
  window.studio.setChrome({
    bg: pick('--chrome-bg', pick('--bg-soft', '#e6ebf2')),
    fg: pick('--chrome-text', pick('--text', '#24292f')),
    dark: typeof darkOverride === 'boolean' ? darkOverride : isDarkTheme(id),
  });
}
