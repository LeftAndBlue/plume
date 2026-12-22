/**
 * 在线主题库数据层：镜像源 URL 规范化、候选地址构造、索引归一化、版本比对、筛选与安装前 CSS 校验。
 * 纯函数保持零 DOM / 零 Vite ?raw / 零 CM6 依赖，供 theme-gallery.js 与 Node 单元测试共用。
 */
import { MAX_THEME_CSS_BYTES, isValidCustomThemeId } from './custom-theme.js';
import { THEME_REGISTRY_CACHE_KEY, THEME_REGISTRY_URL_KEY } from './storage-keys.js';

export const DEFAULT_THEME_REGISTRY_URLS = [
  'https://leftandblue.github.io/plume-themes',
  'https://cdn.jsdelivr.net/gh/LeftAndBlue/plume-themes@main',
  'https://raw.githubusercontent.com/LeftAndBlue/plume-themes/main',
];

export const DEFAULT_THEME_GALLERY_WEB_URL = 'https://leftandblue.github.io/plume-themes/';

const CACHE_TTL_MS = 10 * 60 * 1000;

export function normalizeRegistryBaseUrl(raw) {
  let s = String(raw || '').trim().replace(/\/+$/, '');
  if (!s) return '';
  if (s.toLowerCase().endsWith('/registry.json')) {
    s = s.slice(0, -'/registry.json'.length).replace(/\/+$/, '');
  }
  let parsed;
  try {
    parsed = new URL(s);
  } catch {
    throw new Error('无效的主题库 URL');
  }
  if (parsed.protocol === 'https:') {
    return s;
  }
  if (parsed.protocol === 'http:') {
    const host = parsed.hostname.toLowerCase();
    if (host === '127.0.0.1' || host === 'localhost') {
      return s;
    }
    throw new Error('仅允许 HTTPS 协议（本地调试可用 http://127.0.0.1 或 http://localhost）');
  }
  throw new Error(`不支持的协议：${parsed.protocol}`);
}

export function buildRegistryCandidateUrls(customUrl = '') {
  const out = [];
  const cleanCustom = String(customUrl || '').trim();
  if (cleanCustom) {
    out.push(normalizeRegistryBaseUrl(cleanCustom));
  }
  for (const url of DEFAULT_THEME_REGISTRY_URLS) {
    if (!out.includes(url)) out.push(url);
  }
  return out;
}

export function isSafeCssRelPath(cssPath) {
  const p = String(cssPath || '').trim();
  if (!p || !p.toLowerCase().endsWith('.css')) return false;
  if (p.startsWith('/') || p.startsWith('\\') || /^[a-z]+:/i.test(p)) return false;
  if (p.includes('..') || p.includes('\\')) return false;
  return /^[a-z0-9][a-z0-9/_-]*\.css$/i.test(p);
}

export function buildThemeCssCandidateUrls(entry, activeBaseUrl = '', customUrl = '') {
  const rel = entry?.cssPath || (entry?.id ? `themes/${entry.id}.css` : '');
  if (!isSafeCssRelPath(rel)) {
    throw new Error(`不安全的主题 CSS 路径：${rel}`);
  }
  const bases = [];
  const pushBase = (raw) => {
    const clean = String(raw || '').trim();
    if (!clean) return;
    try {
      const normalized = normalizeRegistryBaseUrl(clean);
      if (normalized && !bases.includes(normalized)) bases.push(normalized);
    } catch {
      /* ignore invalid fallback base */
    }
  };
  pushBase(activeBaseUrl);
  pushBase(customUrl);
  for (const u of DEFAULT_THEME_REGISTRY_URLS) pushBase(u);
  return bases.map((b) => `${b}/${rel}`);
}

export function compareSemver(a, b) {
  const parse = (v) =>
    String(v || '0.0.0')
      .trim()
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((n) => (Number.isFinite(Number(n)) ? parseInt(n, 10) : 0));
  const pa = parse(a);
  const pb = parse(b);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const na = pa[i] || 0;
    const nb = pb[i] || 0;
    if (na > nb) return 1;
    if (na < nb) return -1;
  }
  return 0;
}

export function normalizeRegistryPayload(raw) {
  let obj = raw;
  if (typeof raw === 'string') {
    obj = JSON.parse(raw);
  }
  if (!obj || typeof obj !== 'object' || !Array.isArray(obj.themes)) {
    throw new Error('主题库索引格式无效（缺少 themes 数组）');
  }
  const seen = new Set();
  const themes = [];
  for (const item of obj.themes) {
    if (!item || typeof item !== 'object') continue;
    const id = String(item.id || '').trim();
    if (!isValidCustomThemeId(id) || seen.has(id)) continue;
    const cssPath = item.cssPath || `themes/${id}.css`;
    if (!isSafeCssRelPath(cssPath)) continue;
    seen.add(id);
    const dark = !!item.dark;
    const swatch = Array.isArray(item.swatch) && item.swatch.length >= 3
      ? item.swatch.slice(0, 3).map((c) => String(c || ''))
      : dark
        ? ['#1c2028', '#58a6ff', '#c9d1d9']
        : ['#ffffff', '#2563eb', '#2c3440'];
    const tags = Array.isArray(item.tags)
      ? item.tags.map((t) => String(t || '').trim().toLowerCase()).filter(Boolean)
      : [];
    const p = item.preview && typeof item.preview === 'object' ? item.preview : {};
    themes.push({
      id,
      name: String(item.name || id),
      nameEn: String(item.nameEn || item.name || id),
      author: String(item.author || 'Community'),
      version: String(item.version || '1.0.0'),
      base: item.base === 'night' || item.base === 'white' ? item.base : (dark ? 'night' : 'white'),
      dark,
      tags,
      description: String(item.description || ''),
      descriptionEn: String(item.descriptionEn || item.description || ''),
      license: String(item.license || 'MIT'),
      cssPath,
      bytes: Number(item.bytes) || 0,
      downloads: Math.max(0, Number(item.downloads) || 0),
      sha256: String(item.sha256 || ''),
      swatch,
      preview: {
        bg: String(p.bg || swatch[0]),
        bgSoft: String(p.bgSoft || p.bg || swatch[0]),
        chromeBg: String(p.chromeBg || p.bgSoft || swatch[0]),
        text: String(p.text || swatch[2]),
        textMuted: String(p.textMuted || p.text || swatch[2]),
        heading: String(p.heading || p.text || swatch[2]),
        accent: String(p.accent || swatch[1]),
        border: String(p.border || (dark ? '#343b4a' : '#e2e7ef')),
        codeBg: String(p.codeBg || p.bgSoft || swatch[0]),
        codeText: String(p.codeText || p.accent || swatch[1]),
        fenceBg: String(p.fenceBg || p.codeBg || p.bgSoft || swatch[0]),
        fenceBorder: String(p.fenceBorder || p.border || (dark ? '#343b4a' : '#e2e7ef')),
        fenceText: String(p.fenceText || p.text || swatch[2]),
        chromeText: String(p.chromeText || p.textMuted || p.text || swatch[2]),
        quoteBar: String(p.quoteBar || p.accent || swatch[1]),
        quoteBg: String(p.quoteBg || p.bgSoft || swatch[0]),
        synKeyword: String(p.synKeyword || p.accent || swatch[1]),
        synFunc: String(p.synFunc || p.accent || swatch[1]),
        synString: String(p.synString || p.text || swatch[2]),
        synComment: String(p.synComment || p.textMuted || swatch[2]),
      },
    });
  }
  return {
    schemaVersion: Number(obj.schemaVersion) || 1,
    repo: String(obj.repo || 'LeftAndBlue/plume-themes'),
    galleryUrl: String(obj.galleryUrl || DEFAULT_THEME_GALLERY_WEB_URL),
    generatedAt: String(obj.generatedAt || ''),
    themes,
  };
}

export function getInstalledThemeStatus(entry, customThemes = []) {
  if (!entry?.id) return 'not_installed';
  const match = customThemes.find((t) => t.id === entry.id);
  if (!match) return 'not_installed';
  if (entry.version && match.version && compareSemver(entry.version, match.version) > 0) {
    return 'updatable';
  }
  return 'installed';
}

export function formatDownloadCount(n) {
  const num = Math.max(0, Number(n) || 0);
  if (num >= 10000) return `${(num / 1000).toFixed(0)}k`;
  if (num >= 1000) return `${(num / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  return String(num);
}

export function filterRegistryThemes(entries = [], { query = '', mode = 'all', tag = 'all', customThemes = [], sort = 'default' } = {}) {
  const q = String(query || '').trim().toLowerCase();
  const list = entries.filter((entry) => {
    if (mode === 'light' && entry.dark) return false;
    if (mode === 'dark' && !entry.dark) return false;
    if (mode === 'installed' && getInstalledThemeStatus(entry, customThemes) === 'not_installed') return false;
    if (tag && tag !== 'all' && !(entry.tags || []).includes(tag)) return false;
    if (q) {
      const hay = [
        entry.id,
        entry.name,
        entry.nameEn,
        entry.author,
        entry.description,
        entry.descriptionEn,
        ...(entry.tags || []),
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  if (sort === 'downloads') {
    return [...list].sort((a, b) => (Number(b.downloads) || 0) - (Number(a.downloads) || 0) || a.id.localeCompare(b.id));
  }
  return list;
}

export function prepareRegistryCssForInstall(entry, rawCss) {
  const text = String(rawCss || '').trim();
  if (!text) {
    throw new Error('主题 CSS 内容为空');
  }
  if (text.length > MAX_THEME_CSS_BYTES) {
    throw new Error('主题 CSS 体积超过 512 KB 上限');
  }
  const safeId = String(entry?.id || '').trim();
  if (!isValidCustomThemeId(safeId)) {
    throw new Error(`无效的主题 ID：${safeId}`);
  }

  let css = text;
  const themeSelRe = /:root\[data-theme=["']([^"']+)["']\]/g;
  const matchedIds = [...css.matchAll(themeSelRe)].map((m) => m[1]);
  if (matchedIds.length > 0 && !matchedIds.includes(safeId)) {
    css = css.replace(themeSelRe, `:root[data-theme="${safeId}"]`);
  }

  if (!/\/\*\s*@plume-theme\b/i.test(css)) {
    const clean = (v) => String(v || '').replace(/[\r\n*]+/g, ' ').trim();
    const header = [
      '/* @plume-theme',
      ` * name: ${clean(entry.name || safeId)}`,
      ` * author: ${clean(entry.author || 'Community')}`,
      ` * version: ${clean(entry.version || '1.0.0')}`,
      ` * base: ${entry.base === 'night' ? 'night' : 'white'}`,
      ` * dark: ${entry.dark ? 'true' : 'false'}`,
      entry.tags?.length ? ` * tags: ${entry.tags.map(clean).filter(Boolean).join(', ')}` : '',
      entry.description ? ` * description: ${clean(entry.description)}` : '',
      ` * license: ${clean(entry.license || 'MIT')}`,
      ' */',
    ]
      .filter(Boolean)
      .join('\n');
    css = `${header}\n${css}`;
  }
  return css + '\n';
}

/* ---------------- 运行时本地偏好与远端拉取 ---------------- */

export function getCustomRegistryUrl() {
  try {
    return String(localStorage.getItem(THEME_REGISTRY_URL_KEY) || '').trim();
  } catch {
    return '';
  }
}

export function setCustomRegistryUrl(url) {
  const clean = String(url || '').trim();
  const normalized = clean ? normalizeRegistryBaseUrl(clean) : '';
  try {
    if (normalized) localStorage.setItem(THEME_REGISTRY_URL_KEY, normalized);
    else localStorage.removeItem(THEME_REGISTRY_URL_KEY);
    localStorage.removeItem(THEME_REGISTRY_CACHE_KEY);
  } catch {
    /* ignore */
  }
  return normalized;
}

export function readCachedRegistry({ allowExpired = false } = {}) {
  try {
    const raw = JSON.parse(localStorage.getItem(THEME_REGISTRY_CACHE_KEY) || 'null');
    if (!raw || !raw.data) return null;
    if (!allowExpired && Date.now() - Number(raw.savedAt || 0) > CACHE_TTL_MS) return null;
    return {
      baseUrl: String(raw.baseUrl || ''),
      data: normalizeRegistryPayload(raw.data),
      savedAt: Number(raw.savedAt || 0),
    };
  } catch {
    return null;
  }
}

export function writeCachedRegistry(baseUrl, data) {
  try {
    localStorage.setItem(
      THEME_REGISTRY_CACHE_KEY,
      JSON.stringify({ baseUrl, data, savedAt: Date.now() }),
    );
  } catch {
    /* ignore */
  }
}

export async function fetchOnlineRegistry({ forceRefresh = false } = {}) {
  if (!forceRefresh) {
    const cached = readCachedRegistry();
    if (cached) return { ...cached, fromCache: true };
  }

  const customUrl = getCustomRegistryUrl();
  const candidates = buildRegistryCandidateUrls(customUrl);

  if (typeof window !== 'undefined' && window.studio?.fetchThemeRegistry) {
    const res = await window.studio.fetchThemeRegistry(candidates);
    const data = normalizeRegistryPayload(res.json);
    const baseUrl = res.base_url || candidates[0];
    writeCachedRegistry(baseUrl, data);
    return { baseUrl, data, savedAt: Date.now(), fromCache: false };
  }

  // 浏览器纯前端调试回退
  const errors = [];
  for (const base of candidates) {
    try {
      const resp = await fetch(`${base}/registry.json`);
      if (!resp.ok) {
        errors.push(`${base}: HTTP ${resp.status}`);
        continue;
      }
      const text = await resp.text();
      const data = normalizeRegistryPayload(text);
      writeCachedRegistry(base, data);
      return { baseUrl: base, data, savedAt: Date.now(), fromCache: false };
    } catch (err) {
      errors.push(`${base}: ${err?.message || err}`);
    }
  }
  throw new Error(`无法加载在线主题库：${errors.join('；')}`);
}

export async function fetchOnlineThemeCss(entry, activeBaseUrl = '') {
  const customUrl = getCustomRegistryUrl();
  const candidates = buildThemeCssCandidateUrls(entry, activeBaseUrl, customUrl);

  if (typeof window !== 'undefined' && window.studio?.fetchThemeCss) {
    const css = await window.studio.fetchThemeCss(candidates);
    return prepareRegistryCssForInstall(entry, css);
  }

  const errors = [];
  for (const url of candidates) {
    try {
      const resp = await fetch(url);
      if (!resp.ok) {
        errors.push(`${url}: HTTP ${resp.status}`);
        continue;
      }
      const text = await resp.text();
      return prepareRegistryCssForInstall(entry, text);
    } catch (err) {
      errors.push(`${url}: ${err?.message || err}`);
    }
  }
  throw new Error(`下载主题 CSS 失败：${errors.join('；')}`);
}
