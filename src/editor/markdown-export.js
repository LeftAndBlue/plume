import katexCss from 'katex/dist/katex.min.css?raw';
import { preloadCodeLanguages } from './code-highlight-html.js';
import { applyImageCaptionsToHtml } from './extrasText.js';
import { ensureKatex } from './inline-text.js';
import { buildExportCss } from './export-style.js';
import { esc, unesc, inline, renderMarkdown, slugify } from './markdown-render.js';
import {
  applyMermaidThemeConfig,
  buildMermaidThemeConfig,
  resolveMermaidThemeConfigFromCss,
  waitForDocumentFontsReady,
} from './mermaid-theme.js';
import { applyHeadingNumbersToHtml } from './outline.js';
import { DARK_THEME_IDS } from './theme-catalog.js';

export { applyImageCaptionsToHtml, esc, unesc, inline, renderMarkdown, slugify };

const VALID_HEADING_STYLES = new Set(['default', 'underline', 'bar', 'pill', 'editorial']);
const VALID_TABLE_STYLES = new Set(['default', 'minimal', 'academic']);
const VALID_HR_STYLES = new Set(['default', 'gradient', 'dots']);

function normalizeOption(val, validSet, fallback = 'default') {
  const s = String(val || '').trim();
  return validSet.has(s) ? s : fallback;
}

/**
 * 导出页里等字体与图片就绪再置位：WebView2 生成 PDF/长图时按这个标记等待，
 * 比「固定等 1.8 秒」可靠——字体没加载完就截，行宽和断行都会偏。
 * 兜底 6 秒，避免字体 API 异常时导出窗口永远等下去。
 */
const READY_SCRIPT = `<script>
(function () {
  var done = function () { window.__plumeExportReady = 1; };
  var fonts = document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve();
  var imgs = [].slice.call(document.images).map(function (img) {
    return img.decode ? img.decode().catch(function () {}) : Promise.resolve();
  });
  Promise.all([fonts].concat(imgs)).then(done, done);
  setTimeout(done, 6000);
})();
</script>`;

function buildExportDocument(
  markdown,
  {
    title = 'Plume',
    bare = false,
    theme,
    template,
    mode = 'screen',
    readyScript = false,
    headingNumbering = false,
    headingStyle = 'default',
    codeMacDots = false,
    codeLigatures = true,
    tableStyle = 'default',
    hrStyle = 'default',
    imageCaptions = true,
    custom = false,
    customBase = 'white',
    customDark = false,
    customCss = '',
    userBaseCss = '',
  } = {}
) {
  const rendered = renderMarkdown(markdown);
  let body = headingNumbering ? applyHeadingNumbersToHtml(rendered) : rendered;
  if (bare) {
    return {
      style: null,
      html: `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<title>${esc(title)}</title>
</head><body>
${body}
</body></html>`,
    };
  }
  if (imageCaptions !== false) {
    body = applyImageCaptionsToHtml(body);
  }
  // 主题配色 + 公共排版层 + 版式模板，见 export-style.js
  const style = buildExportCss({
    theme,
    template,
    mode,
    custom,
    customBase,
    customDark,
    customCss,
    userBaseCss,
  });
  const safeHeadingStyle = normalizeOption(headingStyle, VALID_HEADING_STYLES);
  const safeTableStyle = normalizeOption(tableStyle, VALID_TABLE_STYLES);
  const safeHrStyle = normalizeOption(hrStyle, VALID_HR_STYLES);
  const codeDotsAttr = codeMacDots ? '1' : '0';
  const codeLigAttr = codeLigatures === false ? '0' : '1';
  // 就绪标记只有 PDF/长图这种「由程序截取」的场景才需要，交到用户手上的 HTML 保持纯净
  return {
    style,
    html: `<!doctype html>
<html lang="zh-CN" data-theme="${style.themeId}" data-export-template="${style.templateId}" data-heading-style="${safeHeadingStyle}" data-table-style="${safeTableStyle}" data-hr-style="${safeHrStyle}" data-code-dots="${codeDotsAttr}" data-code-ligatures="${codeLigAttr}"><head><meta charset="utf-8">
<title>${esc(title)}</title>
<style>${style.css}\n${katexCss}</style>
</head><body><main>
${body}
</main>${readyScript ? '\n' + READY_SCRIPT : ''}</body></html>`,
  };
}

export function exportHtml(markdown, options = {}) {
  return buildExportDocument(markdown, options).html;
}

let exportMermaidPromise = null;
let exportMermaidSeq = 0;

/**
 * 导出前把 Mermaid 固化成 SVG。这样 HTML 不依赖 CDN，PDF/PNG 也不必赌异步绘图何时结束。
 * 测试可以注入 renderMermaid，避免为了解析器断言加载整套图表依赖。
 */
export async function exportHtmlReady(markdown, options = {}) {
  await Promise.all([
    ensureKatex(),
    options.bare ? Promise.resolve() : preloadCodeLanguages(markdown),
  ]);
  let { html, style } = buildExportDocument(markdown, options);
  const blocks = [...html.matchAll(/<pre class="mermaid">([\s\S]*?)<\/pre>/g)];
  if (!blocks.length) return html;
  const isDark =
    options.bare || options.mode === 'print'
      ? false
      : options.custom
        ? !!options.customDark
        : DARK_THEME_IDS.has(style?.themeId || 'white');
  const mermaidCfg = style
    ? resolveMermaidThemeConfigFromCss(style.css, { themeId: style.themeId, dark: isDark })
    : buildMermaidThemeConfig({ themeId: 'white', dark: false });
  const render =
    options.renderMermaid ||
    (async (code, cfg) => {
      if (!exportMermaidPromise) {
        exportMermaidPromise = import('mermaid').then((mod) => mod.default);
      }
      const mermaid = await exportMermaidPromise;
      await waitForDocumentFontsReady();
      applyMermaidThemeConfig(mermaid, cfg, { scope: 'export' });
      const id = 'markline-export-' + ++exportMermaidSeq;
      if (typeof document !== 'undefined' && document.body) {
        const scratch = document.createElement('div');
        scratch.style.cssText =
          'position:fixed;left:-10000px;top:0;width:1200px;visibility:hidden;pointer-events:none;font-size:16px;line-height:1.4;letter-spacing:0;';
        scratch.style.fontFamily = cfg.fontFamily;
        document.body.appendChild(scratch);
        try {
          const { svg } = await mermaid.render(id, code, scratch);
          return svg;
        } finally {
          scratch.remove();
        }
      }
      const { svg } = await mermaid.render(id, code);
      return svg;
    });
  for (const block of blocks) {
    try {
      const svg = await render(unesc(block[1]), mermaidCfg);
      html = html.replace(block[0], () => `<div class="mermaid-export">${svg}</div>`);
    } catch (err) {
      console.warn('[export:mermaid]', err);
      // 绘图失败时保留原始代码块，不静默丢掉用户的图表源码。
    }
  }
  return html;
}
