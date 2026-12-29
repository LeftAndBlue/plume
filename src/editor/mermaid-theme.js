/**
 * Mermaid 主题色板引擎：把当前 Plume 主题（内置或自定义）的 CSS 变量映射为
 * Mermaid `theme: 'base'` 的 `themeVariables`，让流程图/时序图/甘特图真正融入
 * Sepia、Solarized、Nord、Catppuccin 等任意主题，且编辑器与导出（HTML/PDF/PNG）共用。
 * 保持纯函数零 DOM 依赖，供 rich-widgets.js、markdown-export.js 与单元测试共用。
 */
import { parseCssColorToRgb, parseCssVars, rgbToHex } from './custom-theme.js';

function mixHex(hexA, hexB, ratio, fallback) {
  const a = parseCssColorToRgb(hexA);
  const b = parseCssColorToRgb(hexB);
  if (!a || !b) return fallback || hexA || hexB || '#ffffff';
  const t = Math.max(0, Math.min(1, ratio));
  return rgbToHex(
    a.r + (b.r - a.r) * t,
    a.g + (b.g - a.g) * t,
    a.b + (b.b - a.b) * t,
  );
}

function resolveVarRef(raw, vars, depth = 0) {
  let s = String(raw || '').trim();
  if (!s || depth > 4) return s;
  const m = /^var\(\s*(--[a-z0-9-]+)(?:\s*,\s*([^)]+))?\s*\)$/i.exec(s);
  if (!m) return s;
  const target = vars && vars[m[1]];
  if (target) return resolveVarRef(target, vars, depth + 1);
  return m[2] ? resolveVarRef(m[2], vars, depth + 1) : '';
}

function normalizeColor(val, fallback, bgHex = '#ffffff', vars = null) {
  const s = resolveVarRef(val, vars);
  if (!s) return fallback;
  const rgb = parseCssColorToRgb(s);
  if (rgb) {
    if (rgb.a >= 0.99) return rgbToHex(rgb.r, rgb.g, rgb.b);
    const bg = parseCssColorToRgb(bgHex);
    if (bg) {
      const a = rgb.a;
      return rgbToHex(
        rgb.r * a + bg.r * (1 - a),
        rgb.g * a + bg.g * (1 - a),
        rgb.b * a + bg.b * (1 - a),
      );
    }
    return rgbToHex(rgb.r, rgb.g, rgb.b);
  }
  return fallback;
}

const DEFAULT_MERMAID_FONT_FAMILY =
  '-apple-system, BlinkMacSystemFont, "Segoe UI Variable Text", "Segoe UI", "HarmonyOS Sans SC", "PingFang SC", "Microsoft YaHei UI", sans-serif';

export function resolveMermaidFontFamily(vars = {}, explicitFont = '') {
  const candidates = [explicitFont, vars?.['--font-body'], vars?.['--font-ui']];
  for (const raw of candidates) {
    const resolved = resolveVarRef(raw, vars).trim();
    if (!resolved) continue;
    if (/^inherit$/i.test(resolved)) continue;
    if (resolved.includes('var(')) continue;
    return resolved;
  }
  return DEFAULT_MERMAID_FONT_FAMILY;
}

export async function waitForDocumentFontsReady(timeoutMs = 2000) {
  if (typeof document === 'undefined' || !document.fonts?.ready) return;
  try {
    await Promise.race([
      document.fonts.ready,
      new Promise((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
  } catch {
    /* ignore */
  }
}

/**
 * 纯函数：根据主题元信息与 CSS 变量构造 Mermaid 初始化配置和缓存指纹。
 */
export function buildMermaidThemeConfig({ themeId = 'white', dark = false, vars = {}, fontFamily = '' } = {}) {
  const isDark = !!dark;
  const resolvedFont = resolveMermaidFontFamily(vars, fontFamily);
  const fallbackBg = isDark ? '#1c2028' : '#ffffff';
  const bg = normalizeColor(vars['--bg'], fallbackBg, fallbackBg, vars);
  const bgSoft = normalizeColor(vars['--bg-soft'], isDark ? '#161920' : '#f4f6f8', bg, vars);
  const text = normalizeColor(vars['--text'], isDark ? '#c9d1d9' : '#2c3440', bg, vars);
  const textMuted = normalizeColor(vars['--text-muted'], isDark ? '#8b949e' : '#57606a', bg, vars);
  const heading = normalizeColor(vars['--heading'], isDark ? '#f0f6fc' : '#11161d', bg, vars);
  const accent = normalizeColor(vars['--accent'], isDark ? '#58a6ff' : '#2563eb', bg, vars);
  const border = normalizeColor(vars['--border-strong'] || vars['--border'], isDark ? '#3a4252' : '#d3dae3', bg, vars);
  const quoteBg = normalizeColor(vars['--quote-bg'], bgSoft, bg, vars);
  const synFunc = normalizeColor(vars['--syn-func'], accent, bg, vars);
  const synString = normalizeColor(vars['--syn-string'], isDark ? '#98c379' : '#2f855a', bg, vars);
  const synConst = normalizeColor(vars['--syn-const'], isDark ? '#d19a66' : '#b45309', bg, vars);

  const nodeBg = mixHex(bg, accent, isDark ? 0.16 : 0.08, bgSoft);
  const secondaryBg = mixHex(bg, synString, isDark ? 0.14 : 0.08, bgSoft);
  const tertiaryBg = mixHex(bg, synConst, isDark ? 0.14 : 0.09, quoteBg);
  const clusterBg = mixHex(bg, bgSoft, 0.72, bgSoft);
  const lineColor = mixHex(textMuted, accent, 0.35, textMuted);
  const noteBg = mixHex(bg, synConst, isDark ? 0.18 : 0.12, quoteBg);
  const accentBorder = mixHex(accent, border, 0.25, accent);

  const themeVariables = {
    darkMode: isDark,
    background: bg,
    fontFamily: resolvedFont,
    primaryColor: nodeBg,
    primaryTextColor: heading,
    primaryBorderColor: accentBorder,
    secondaryColor: secondaryBg,
    secondaryTextColor: text,
    secondaryBorderColor: border,
    tertiaryColor: tertiaryBg,
    tertiaryTextColor: text,
    tertiaryBorderColor: border,
    mainBkg: nodeBg,
    nodeBkg: nodeBg,
    nodeBorder: accentBorder,
    nodeTextColor: heading,
    clusterBkg: clusterBg,
    clusterBorder: border,
    defaultLinkColor: lineColor,
    lineColor,
    textColor: text,
    titleColor: heading,
    edgeLabelBackground: bg,
    actorBkg: nodeBg,
    actorBorder: accentBorder,
    actorTextColor: heading,
    actorLineColor: border,
    signalColor: lineColor,
    signalTextColor: text,
    labelBoxBkgColor: bgSoft,
    labelBoxBorderColor: border,
    labelTextColor: text,
    loopTextColor: textMuted,
    noteBkgColor: noteBg,
    noteBorderColor: border,
    noteTextColor: text,
    activationBkgColor: mixHex(bg, accent, isDark ? 0.24 : 0.14, nodeBg),
    activationBorderColor: accent,
    sectionBkgColor: bgSoft,
    altSectionBkgColor: bg,
    gridColor: border,
    taskBkgColor: nodeBg,
    taskBorderColor: accentBorder,
    taskTextColor: heading,
    activeTaskBkgColor: mixHex(bg, accent, isDark ? 0.32 : 0.2, nodeBg),
    activeTaskBorderColor: accent,
    doneTaskBkgColor: secondaryBg,
    doneTaskBorderColor: border,
    cScale0: nodeBg,
    cScale1: secondaryBg,
    cScale2: tertiaryBg,
    cScale3: mixHex(bg, synFunc, isDark ? 0.18 : 0.1, bgSoft),
  };

  const key = `${themeId}:${isDark ? 'dark' : 'light'}:${bg}:${accent}:${text}:${border}:${resolvedFont}`;

  return {
    key,
    dark: isDark,
    theme: 'base',
    fontFamily: resolvedFont,
    themeVariables,
  };
}

const MERMAID_VAR_NAMES = [
  '--bg',
  '--bg-soft',
  '--text',
  '--text-muted',
  '--heading',
  '--accent',
  '--border',
  '--border-strong',
  '--quote-bg',
  '--syn-func',
  '--syn-string',
  '--syn-const',
  '--font-body',
  '--font-sans',
  '--font-serif',
  '--font-ui',
];

let cachedMermaidThemeConfig = null;

/** 从当前文档 DOM 读取计算后的主题变量，生成实时 Mermaid 配置（单次同步更新内按微任务缓存，避免多图表重复触发 getComputedStyle）。 */
export function readCurrentMermaidThemeConfig() {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') {
    return buildMermaidThemeConfig({ themeId: 'white', dark: false, vars: {} });
  }
  if (cachedMermaidThemeConfig) return cachedMermaidThemeConfig;
  const root = document.documentElement;
  const themeId = root?.dataset?.theme || document.body?.dataset?.theme || 'white';
  const dark = document.body?.dataset?.mode === 'dark';
  const cs = getComputedStyle(root);
  const vars = {};
  for (const name of MERMAID_VAR_NAMES) {
    const val = cs.getPropertyValue(name)?.trim();
    if (val) vars[name] = val;
  }
  cachedMermaidThemeConfig = buildMermaidThemeConfig({ themeId, dark, vars });
  queueMicrotask(() => {
    cachedMermaidThemeConfig = null;
  });
  return cachedMermaidThemeConfig;
}

/** 从导出拼装出的 CSS 文本中提取主题变量，供 HTML/PDF/PNG 离线渲染 Mermaid。 */
export function resolveMermaidThemeConfigFromCss(cssText, { themeId = 'white', dark = false } = {}) {
  const vars = parseCssVars(cssText);
  return buildMermaidThemeConfig({ themeId, dark, vars });
}

let lastAppliedMermaidSig = '';

/**
 * 统一管理 Mermaid 单例初始化，避免编辑器（深色）与 PDF 导出（浅色）互相污染主题状态。
 */
export function applyMermaidThemeConfig(mermaid, cfg, { scope = 'editor', extra = {} } = {}) {
  const resolved = cfg || buildMermaidThemeConfig();
  const sig = `${scope}:${resolved.key}`;
  if (lastAppliedMermaidSig === sig) return false;
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme: resolved.theme,
    themeVariables: resolved.themeVariables,
    fontFamily: resolved.fontFamily || DEFAULT_MERMAID_FONT_FAMILY,
    ...extra,
  });
  lastAppliedMermaidSig = sig;
  return true;
}
