/**
 * 自定义主题纯逻辑层：ID 校验、CSS 变量解析、派生色计算、元信息序列化与导出安全转义。
 * 严格保持零 DOM / 零 Vite ?raw / 零 CM6 依赖，供 theme.js、export-style.js 与单元测试共用。
 */
import { DARK_THEME_IDS, THEMES } from './theme-catalog.js';

export const MAX_THEME_CSS_BYTES = 512 * 1024;
export const BUILTIN_THEME_ID_SET = new Set(THEMES.map((t) => t.id));

export const CUSTOM_THEME_VAR_GROUPS = [
  {
    id: 'core',
    titleKey: 'customTheme.group.core',
    vars: [
      { name: '--bg', labelKey: 'customTheme.var.bg' },
      { name: '--source-bg', labelKey: 'customTheme.var.sourceBg', optional: true },
      { name: '--bg-soft', labelKey: 'customTheme.var.bgSoft' },
      { name: '--chrome-bg', labelKey: 'customTheme.var.chromeBg' },
      { name: '--chrome-text', labelKey: 'customTheme.var.chromeText' },
      { name: '--text', labelKey: 'customTheme.var.text' },
      { name: '--text-muted', labelKey: 'customTheme.var.textMuted' },
      { name: '--heading', labelKey: 'customTheme.var.heading' },
      { name: '--accent', labelKey: 'customTheme.var.accent' },
      { name: '--border', labelKey: 'customTheme.var.border' },
    ],
  },
  {
    id: 'blocks',
    titleKey: 'customTheme.group.blocks',
    vars: [
      { name: '--code-bg', labelKey: 'customTheme.var.codeBg' },
      { name: '--code-text', labelKey: 'customTheme.var.codeText' },
      { name: '--fence-bg', labelKey: 'customTheme.var.fenceBg' },
      { name: '--fence-text', labelKey: 'customTheme.var.fenceText' },
      { name: '--quote-bar', labelKey: 'customTheme.var.quoteBar' },
      { name: '--quote-bg', labelKey: 'customTheme.var.quoteBg' },
      { name: '--quote-text', labelKey: 'customTheme.var.quoteText' },
      { name: '--mark-bg', labelKey: 'customTheme.var.markBg' },
      { name: '--table-head-bg', labelKey: 'customTheme.var.tableHeadBg' },
    ],
  },
  {
    id: 'callouts',
    titleKey: 'customTheme.group.callouts',
    collapsible: true,
    vars: [
      { name: '--callout-note', labelKey: 'customTheme.var.calloutNote' },
      { name: '--callout-tip', labelKey: 'customTheme.var.calloutTip' },
      { name: '--callout-important', labelKey: 'customTheme.var.calloutImportant' },
      { name: '--callout-warning', labelKey: 'customTheme.var.calloutWarning' },
      { name: '--callout-caution', labelKey: 'customTheme.var.calloutCaution' },
    ],
  },
  {
    id: 'syntax',
    titleKey: 'customTheme.group.syntax',
    collapsible: true,
    vars: [
      { name: '--syn-keyword', labelKey: 'customTheme.var.synKeyword' },
      { name: '--syn-func', labelKey: 'customTheme.var.synFunc' },
      { name: '--syn-string', labelKey: 'customTheme.var.synString' },
      { name: '--syn-const', labelKey: 'customTheme.var.synConst' },
      { name: '--syn-type', labelKey: 'customTheme.var.synType' },
      { name: '--syn-op', labelKey: 'customTheme.var.synOp' },
      { name: '--syn-comment', labelKey: 'customTheme.var.synComment' },
    ],
  },
];

const ALL_BUILTIN_VAR_KEYS = [
  '--font-body',
  '--font-heading',
  '--h1-align',
  '--bg',
  '--source-bg',
  '--bg-soft',
  '--chrome-bg',
  '--chrome-hover',
  '--chrome-active',
  '--chrome-border',
  '--chrome-text',
  '--chrome-text-muted',
  '--chrome-text-faint',
  '--text',
  '--text-muted',
  '--text-faint',
  '--heading',
  '--strong',
  '--border',
  '--border-strong',
  '--hover-bg',
  '--active-bg',
  '--accent',
  '--accent-soft',
  '--accent-underline',
  '--sel-bg',
  '--caret',
  '--match-bg',
  '--match-border',
  '--match-bg-strong',
  '--code-bg',
  '--code-text',
  '--code-border',
  '--fence-bg',
  '--fence-border',
  '--fence-text',
  '--fence-gutter',
  '--fence-radius',
  '--fence-shadow',
  '--chip-bg',
  '--quote-bar',
  '--quote-text',
  '--quote-bg',
  '--callout-note',
  '--callout-note-bg',
  '--callout-tip',
  '--callout-tip-bg',
  '--callout-important',
  '--callout-important-bg',
  '--callout-warning',
  '--callout-warning-bg',
  '--callout-caution',
  '--callout-caution-bg',
  '--frontmatter-bg',
  '--frontmatter-border',
  '--frontmatter-text',
  '--toc-bg',
  '--toc-border',
  '--footnote-bg',
  '--footnote-border',
  '--footnote-text',
  '--table-head-bg',
  '--table-zebra',
  '--checkbox-border',
  '--list-marker',
  '--img-radius',
  '--img-shadow',
  '--panel-bg',
  '--btn-bg',
  '--scrollbar',
  '--scrollbar-hover',
  '--mark-bg',
  '--danger',
  '--danger-soft',
  '--syn-keyword',
  '--syn-name',
  '--syn-func',
  '--syn-const',
  '--syn-type',
  '--syn-op',
  '--syn-comment',
  '--syn-string',
  '--syn-invalid',
];

const CUSTOM_CSS_MARKER = '/* @plume-custom-css */';

export function isValidCustomThemeId(id) {
  if (typeof id !== 'string') return false;
  if (id === 'base' || BUILTIN_THEME_ID_SET.has(id)) return false;
  return /^[a-z0-9][a-z0-9_-]{0,47}$/.test(id);
}

export function slugifyThemeId(name, existingIds = new Set()) {
  const taken = existingIds instanceof Set ? existingIds : new Set(existingIds || []);
  let base = String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, 40);
  if (!base || !/^[a-z0-9]/.test(base)) base = 'custom';
  if (!isValidCustomThemeId(base) || taken.has(base)) {
    let idx = 1;
    while (idx < 9999) {
      const candidate = `${base.slice(0, 38)}-${idx}`;
      if (isValidCustomThemeId(candidate) && !taken.has(candidate)) return candidate;
      idx++;
    }
  }
  return base;
}

export function parseCssColorToRgb(input) {
  const s = String(input || '').trim();
  if (!s) return null;
  const hexMatch = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(s);
  if (hexMatch) {
    let h = hexMatch[1];
    if (h.length === 3) {
      return {
        r: parseInt(h[0] + h[0], 16),
        g: parseInt(h[1] + h[1], 16),
        b: parseInt(h[2] + h[2], 16),
        a: 1,
      };
    }
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
    return { r, g, b, a };
  }
  const rgbMatch = /^rgba?\(\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*([0-9.]+)(?:\s*,\s*([0-9.]+%?))?\s*\)$/i.exec(s);
  if (rgbMatch) {
    const clamp255 = (n) => Math.max(0, Math.min(255, Math.round(Number(n))));
    let a = 1;
    if (rgbMatch[4] != null) {
      a = rgbMatch[4].endsWith('%') ? parseFloat(rgbMatch[4]) / 100 : parseFloat(rgbMatch[4]);
      if (!Number.isFinite(a)) a = 1;
    }
    return {
      r: clamp255(rgbMatch[1]),
      g: clamp255(rgbMatch[2]),
      b: clamp255(rgbMatch[3]),
      a: Math.max(0, Math.min(1, a)),
    };
  }
  return null;
}

export function rgbToHex(r, g, b) {
  const part = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${part(r)}${part(g)}${part(b)}`;
}

export function colorToHexInput(colorStr, fallback = '#000000') {
  const rgb = parseCssColorToRgb(colorStr);
  if (!rgb) return fallback;
  return rgbToHex(rgb.r, rgb.g, rgb.b);
}

export function isColorDark(colorStr) {
  const rgb = parseCssColorToRgb(colorStr);
  if (!rgb) return false;
  const lum = (0.2126 * rgb.r + 0.7152 * rgb.g + 0.0722 * rgb.b) / 255;
  return lum < 0.42;
}

function mixRgb(a, b, ratio) {
  const t = Math.max(0, Math.min(1, ratio));
  return {
    r: a.r + (b.r - a.r) * t,
    g: a.g + (b.g - a.g) * t,
    b: a.b + (b.b - a.b) * t,
  };
}

function rgbaCss(rgb, alpha) {
  const a = Number(alpha.toFixed(2));
  return `rgba(${Math.round(rgb.r)}, ${Math.round(rgb.g)}, ${Math.round(rgb.b)}, ${a})`;
}

/** 从 CSS 文本提取自定义属性（先读任意规则再优先采用 :root 声明）。 */
export function parseCssVars(cssText) {
  const stripped = String(cssText || '').replace(/\/\*[\s\S]*?\*\//g, '');
  const anyVars = {};
  const rootVars = {};
  const blockRe = /([^{}]+)\{([^{}]*)\}/g;
  let match;
  while ((match = blockRe.exec(stripped)) !== null) {
    const selector = match[1].trim();
    const body = match[2];
    const isRoot = selector.includes(':root') || selector === 'html' || selector === 'body';
    const declRe = /(--[a-z0-9-]+)\s*:\s*([^;]+);?/gi;
    let d;
    while ((d = declRe.exec(body)) !== null) {
      const key = d[1].trim();
      const val = d[2].trim();
      if (!val) continue;
      anyVars[key] = val;
      if (isRoot) rootVars[key] = val;
    }
  }
  return { ...anyVars, ...rootVars };
}

export function normalizeModeBg(raw) {
  const clean = (val) => {
    const s = String(val || '').trim();
    return s && parseCssColorToRgb(s) ? s : '';
  };
  const light = raw && typeof raw === 'object' && raw.light && typeof raw.light === 'object' ? raw.light : {};
  const dark = raw && typeof raw === 'object' && raw.dark && typeof raw.dark === 'object' ? raw.dark : {};
  return {
    light: { view: clean(light.view), source: clean(light.source) },
    dark: { view: clean(dark.view), source: clean(dark.source) },
  };
}

export function deriveCompanionTokens(editedTokens = {}, baseVars = {}, dark = false, explicitKeys = new Set()) {
  const out = { ...baseVars, ...editedTokens };
  if (Object.prototype.hasOwnProperty.call(editedTokens, '--source-bg') && String(editedTokens['--source-bg'] ?? '').trim() === '') {
    out['--source-bg'] = '';
  }
  const changed = (k) => explicitKeys.has(k) || (editedTokens[k] != null && editedTokens[k] !== baseVars[k]);

  if (changed('--accent')) {
    const rgb = parseCssColorToRgb(out['--accent']);
    if (rgb) {
      if (!explicitKeys.has('--accent-soft')) out['--accent-soft'] = rgbaCss(rgb, dark ? 0.16 : 0.12);
      if (!explicitKeys.has('--accent-underline')) out['--accent-underline'] = rgbaCss(rgb, 0.38);
      if (!explicitKeys.has('--sel-bg')) out['--sel-bg'] = rgbaCss(rgb, dark ? 0.24 : 0.2);
      if (!explicitKeys.has('--caret')) out['--caret'] = out['--accent'];
    }
  }

  const bgRgb = parseCssColorToRgb(out['--bg']);
  const softRgb = parseCssColorToRgb(out['--bg-soft']);
  const chromeRgb = parseCssColorToRgb(out['--chrome-bg']);
  const textRgb = parseCssColorToRgb(out['--text']);
  const borderRgb = parseCssColorToRgb(out['--border']);
  const codeBgRgb = parseCssColorToRgb(out['--code-bg']);

  if (changed('--bg') && bgRgb) {
    if (!explicitKeys.has('--panel-bg')) out['--panel-bg'] = out['--bg'];
    if (!explicitKeys.has('--table-zebra')) {
      const target = dark ? { r: 255, g: 255, b: 255 } : { r: 0, g: 0, b: 0 };
      const mixed = mixRgb(bgRgb, target, dark ? 0.03 : 0.02);
      out['--table-zebra'] = rgbToHex(mixed.r, mixed.g, mixed.b);
    }
  }
  if ((changed('--bg-soft') || changed('--bg')) && bgRgb) {
    const hoverTarget = dark ? { r: 255, g: 255, b: 255 } : { r: 0, g: 0, b: 0 };
    if (!explicitKeys.has('--hover-bg')) {
      const m = mixRgb(bgRgb, hoverTarget, dark ? 0.06 : 0.05);
      out['--hover-bg'] = rgbToHex(m.r, m.g, m.b);
    }
    if (!explicitKeys.has('--active-bg')) {
      const m = mixRgb(bgRgb, hoverTarget, dark ? 0.11 : 0.09);
      out['--active-bg'] = rgbToHex(m.r, m.g, m.b);
    }
    if (!explicitKeys.has('--btn-bg')) out['--btn-bg'] = out['--bg-soft'] || out['--hover-bg'];
    if (!explicitKeys.has('--chip-bg')) out['--chip-bg'] = out['--bg-soft'] || out['--hover-bg'];
  }
  if (changed('--chrome-bg') && chromeRgb) {
    const chromeDark = isColorDark(out['--chrome-bg']);
    const target = chromeDark ? { r: 255, g: 255, b: 255 } : { r: 0, g: 0, b: 0 };
    if (!explicitKeys.has('--chrome-hover')) {
      const m = mixRgb(chromeRgb, target, chromeDark ? 0.08 : 0.05);
      out['--chrome-hover'] = rgbToHex(m.r, m.g, m.b);
    }
    if (!explicitKeys.has('--chrome-active')) {
      const m = mixRgb(chromeRgb, target, chromeDark ? 0.14 : 0.1);
      out['--chrome-active'] = rgbToHex(m.r, m.g, m.b);
    }
    if (!explicitKeys.has('--chrome-border') && !borderRgb) {
      const m = mixRgb(chromeRgb, target, chromeDark ? 0.18 : 0.12);
      out['--chrome-border'] = rgbToHex(m.r, m.g, m.b);
    }
  }
  const chromeTextRgb = parseCssColorToRgb(out['--chrome-text']);
  if (changed('--chrome-text') && chromeTextRgb && chromeRgb) {
    if (!explicitKeys.has('--chrome-text-muted')) {
      const m = mixRgb(chromeTextRgb, chromeRgb, 0.28);
      out['--chrome-text-muted'] = rgbToHex(m.r, m.g, m.b);
    }
    if (!explicitKeys.has('--chrome-text-faint')) {
      const m = mixRgb(chromeTextRgb, chromeRgb, 0.48);
      out['--chrome-text-faint'] = rgbToHex(m.r, m.g, m.b);
    }
  }
  const fenceBgRgb = parseCssColorToRgb(out['--fence-bg']);
  if (changed('--fence-bg') && fenceBgRgb && !explicitKeys.has('--fence-border')) {
    const fenceDark = isColorDark(out['--fence-bg']);
    const target = fenceDark ? { r: 255, g: 255, b: 255 } : { r: 0, g: 0, b: 0 };
    const m = mixRgb(fenceBgRgb, target, fenceDark ? 0.12 : 0.08);
    out['--fence-border'] = rgbToHex(m.r, m.g, m.b);
  }
  if (changed('--border') && borderRgb) {
    const target = dark ? { r: 255, g: 255, b: 255 } : { r: 0, g: 0, b: 0 };
    if (!explicitKeys.has('--border-strong')) {
      const m = mixRgb(borderRgb, target, dark ? 0.14 : 0.12);
      out['--border-strong'] = rgbToHex(m.r, m.g, m.b);
    }
    if (!explicitKeys.has('--chrome-border')) out['--chrome-border'] = out['--border'];
    if (!explicitKeys.has('--checkbox-border')) out['--checkbox-border'] = out['--border-strong'] || out['--border'];
    if (!explicitKeys.has('--scrollbar')) out['--scrollbar'] = out['--border'];
    if (!explicitKeys.has('--scrollbar-hover')) out['--scrollbar-hover'] = out['--border-strong'] || out['--border'];
  }
  if (changed('--code-bg') && codeBgRgb && !explicitKeys.has('--code-border')) {
    const target = dark ? { r: 255, g: 255, b: 255 } : { r: 0, g: 0, b: 0 };
    const m = mixRgb(codeBgRgb, target, dark ? 0.12 : 0.08);
    out['--code-border'] = rgbToHex(m.r, m.g, m.b);
  }
  if (changed('--text') && textRgb) {
    if (!explicitKeys.has('--strong')) {
      const target = dark ? { r: 255, g: 255, b: 255 } : { r: 0, g: 0, b: 0 };
      const m = mixRgb(textRgb, target, 0.35);
      out['--strong'] = rgbToHex(m.r, m.g, m.b);
    }
    if (!explicitKeys.has('--text-faint')) {
      const bg = bgRgb || (dark ? { r: 28, g: 32, b: 40 } : { r: 255, g: 255, b: 255 });
      const m = mixRgb(textRgb, bg, 0.45);
      out['--text-faint'] = rgbToHex(m.r, m.g, m.b);
    }
    if (!explicitKeys.has('--syn-name')) out['--syn-name'] = out['--text'];
  }
  if (softRgb && !out['--panel-bg']) out['--panel-bg'] = out['--bg'] || '#ffffff';

  return out;
}

function parseHeaderMeta(cssText) {
  const m = /\/\*\s*@plume-theme\b([\s\S]*?)\*\//i.exec(String(cssText || ''));
  if (!m) return { hasHeader: false, meta: {} };
  const meta = {};
  for (const rawLine of m[1].split(/\r?\n/)) {
    const line = rawLine.replace(/^\s*\*?\s?/, '').trim();
    const kv = /^([a-z0-9_-]+)\s*:\s*(.+)$/i.exec(line);
    if (!kv) continue;
    meta[kv[1].toLowerCase()] = kv[2].trim();
  }
  return { hasHeader: true, meta };
}

function detectFontStyleFromVar(val) {
  const s = String(val || '').trim();
  if (!s) return 'theme';
  if (s.includes('--font-serif')) return 'serif';
  if (s.includes('--font-sans')) return 'sans';
  return 'theme';
}

export function parseCustomThemeCss(id, cssText, builtinVarsMap = {}) {
  const rawCss = String(cssText || '');
  const { hasHeader, meta } = parseHeaderMeta(rawCss);
  const vars = parseCssVars(rawCss);

  let base = meta.base && BUILTIN_THEME_ID_SET.has(meta.base) ? meta.base : '';
  let dark;
  if (meta.dark === 'true' || meta.dark === '1') dark = true;
  else if (meta.dark === 'false' || meta.dark === '0') dark = false;
  else if (vars['--bg'] && parseCssColorToRgb(vars['--bg'])) dark = isColorDark(vars['--bg']);
  else if (base) dark = DARK_THEME_IDS.has(base);
  else dark = false;

  if (!base) base = dark ? 'night' : 'white';
  const baseVars = builtinVarsMap[base] || builtinVarsMap[dark ? 'night' : 'white'] || {};

  const tokens = { ...baseVars, ...vars };
  const paper = tokens['--bg'] || (dark ? '#1c2028' : '#ffffff');
  const accent = tokens['--accent'] || (dark ? '#58a6ff' : '#2563eb');
  const ink = tokens['--text'] || (dark ? '#c9d1d9' : '#24292f');

  let extraCss = '';
  const markerIdx = rawCss.indexOf(CUSTOM_CSS_MARKER);
  if (markerIdx >= 0) {
    extraCss = rawCss.slice(markerIdx + CUSTOM_CSS_MARKER.length).trim();
  } else if (!hasHeader) {
    // 外部手写主题文件：保留非纯变量声明块的附加样式规则，避免覆盖调色器保存后的变量
    const cleaned = rawCss
      .replace(/\/\*\s*@plume-theme[\s\S]*?\*\//gi, '')
      .replace(/:root(?:\[data-theme=[^\]]+\])?\s*\{[^{}]*\}/g, (block) => {
        const body = block.slice(block.indexOf('{') + 1, block.lastIndexOf('}')).trim();
        const nonVarDecls = body
          .split(';')
          .map((s) => s.trim())
          .filter((s) => s && !s.startsWith('--'));
        return nonVarDecls.length ? block : '';
      })
      .trim();
    extraCss = cleaned;
  }

  const tags = meta.tags
    ? String(meta.tags)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

  return {
    id,
    label: meta.name || id,
    dark,
    base,
    custom: true,
    hasManagedHeader: hasHeader,
    author: meta.author || '',
    version: meta.version || '',
    description: meta.description || '',
    tags,
    license: meta.license || '',
    swatch: [colorToHexInput(paper, dark ? '#1c2028' : '#ffffff'), colorToHexInput(accent, '#2563eb'), colorToHexInput(ink, dark ? '#c9d1d9' : '#24292f')],
    tokens,
    vars,
    fontStyle: detectFontStyleFromVar(vars['--font-body']),
    h1Align: vars['--h1-align'] === 'center' ? 'center' : 'left',
    extraCss,
    rawCss,
  };
}

export function serializeCustomThemeCss(
  {
    id,
    label,
    base = 'white',
    dark = false,
    tokens = {},
    fontStyle = 'theme',
    h1Align = 'left',
    extraCss = '',
    author = '',
    version = '',
    description = '',
    tags = [],
    license = '',
  },
  baseVars = {},
  explicitKeys = new Set(),
) {
  const safeId = isValidCustomThemeId(id) ? id : slugifyThemeId(id || label);
  const safeBase = BUILTIN_THEME_ID_SET.has(base) ? base : dark ? 'night' : 'white';
  const cleanLabel = String(label || safeId).replace(/[\r\n*]+/g, ' ').trim() || safeId;

  const merged = deriveCompanionTokens(tokens, baseVars, !!dark, explicitKeys);
  if (fontStyle === 'serif') merged['--font-body'] = 'var(--font-serif)';
  else if (fontStyle === 'sans') merged['--font-body'] = 'var(--font-sans)';
  else if (!merged['--font-body']) merged['--font-body'] = baseVars['--font-body'] || 'var(--font-sans)';

  merged['--font-heading'] = merged['--font-heading'] || 'var(--font-body)';
  merged['--h1-align'] = h1Align === 'center' ? 'center' : 'left';

  const seen = new Set();
  const lines = [];
  for (const key of ALL_BUILTIN_VAR_KEYS) {
    const val = merged[key];
    if (val != null && String(val).trim() !== '') {
      lines.push(`  ${key}: ${String(val).trim()};`);
      seen.add(key);
    }
  }
  for (const [key, val] of Object.entries(merged)) {
    if (!seen.has(key) && key.startsWith('--') && val != null && String(val).trim() !== '') {
      lines.push(`  ${key}: ${String(val).trim()};`);
    }
  }

  const headerLines = [
    `/* @plume-theme`,
    ` * name: ${cleanLabel}`,
  ];
  const cleanHeader = (val) => String(val || '').replace(/[\r\n*]+/g, ' ').trim();
  if (cleanHeader(author)) headerLines.push(` * author: ${cleanHeader(author)}`);
  if (cleanHeader(version)) headerLines.push(` * version: ${cleanHeader(version)}`);
  headerLines.push(` * base: ${safeBase}`);
  headerLines.push(` * dark: ${dark ? 'true' : 'false'}`);
  const cleanTags = Array.isArray(tags)
    ? tags.map((s) => cleanHeader(s)).filter(Boolean).join(', ')
    : cleanHeader(tags);
  if (cleanTags) headerLines.push(` * tags: ${cleanTags}`);
  if (cleanHeader(description)) headerLines.push(` * description: ${cleanHeader(description)}`);
  if (cleanHeader(license)) headerLines.push(` * license: ${cleanHeader(license)}`);
  headerLines.push(` */`);

  const parts = [
    ...headerLines,
    `:root[data-theme="${safeId}"] {`,
    ...lines,
    `}`,
  ];
  const cleanExtra = String(extraCss || '').trim();
  if (cleanExtra) {
    parts.push('', CUSTOM_CSS_MARKER, cleanExtra);
  }
  return parts.join('\n') + '\n';
}

export function rewriteBaseThemeCssForId(baseCssText, targetId) {
  const safeId = String(targetId || 'white').replace(/[^a-z0-9_-]/gi, '');
  return String(baseCssText || '')
    .replace(/:root\[data-theme="[^"]+"\],\s*\r?\n:root:not\(\[data-theme\]\)/g, `:root[data-theme="${safeId}"]`)
    .replace(/:root\[data-theme="[^"]+"\]/g, `:root[data-theme="${safeId}"]`);
}

export function escapeStyleTagCss(cssText) {
  return String(cssText || '').replace(/<\/style/gi, '<\\/style');
}

export function validateImportedThemeCss(rawFileName, cssText, existingIds = new Set()) {
  const text = String(cssText || '').trim();
  if (!text) {
    throw new Error('CSS 主题内容为空');
  }
  if (text.length > MAX_THEME_CSS_BYTES) {
    throw new Error('CSS 主题体积超过 512 KB 上限');
  }
  const stem = String(rawFileName || '')
    .replace(/\.css$/i, '')
    .trim();
  const parsed = parseCustomThemeCss(stem || 'custom', text);
  const candidateName = parsed.label && parsed.label !== 'custom' ? parsed.label : stem || 'custom';
  const id = slugifyThemeId(stem || candidateName, existingIds);

  // 若外部 CSS 指定了与新 id 不同的 :root[data-theme="xxx"]，补充映射一份新 id 选择器以保证立即生效
  let normalizedCss = text;
  const themeSelRe = /:root\[data-theme=["']([^"']+)["']\]/g;
  const matchedIds = [...text.matchAll(themeSelRe)].map((m) => m[1]);
  if (matchedIds.length > 0 && !matchedIds.includes(id)) {
    normalizedCss = normalizedCss.replace(themeSelRe, `:root[data-theme="${id}"]`);
  }

  return {
    id,
    parsed: { ...parsed, id, label: parsed.label === stem ? candidateName : parsed.label },
    css: normalizedCss,
  };
}
