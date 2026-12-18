/**
 * 导出样式装配：主题配色 + 公共排版层 + 版式模板。
 *
 * 为什么单独一层：原来的 PRINT_CSS 写死在 markdown-export.js 里，字体和颜色跟
 * 编辑器主题完全脱钩，用户在编辑器里选「报纸」导出 PDF 却是 Segoe UI + 雅黑。
 * 现在把主题 CSS 变量原样内联，导出页带 data-theme，颜色/字体自然对得上。
 *
 * 三块拼装顺序不能反：先主题（变量），再公共层（消费变量），最后模板
 * （在 @media print / @media screen 里覆盖尺寸，必须排最后才压得住公共层）。
 *
 * 本模块只吃 CSS 文本，不依赖 theme.js，避免把 live-preview 拖进导出懒加载分包。
 */

import baseCss from './styles/export/base.css?raw';
import templateDocCss from './styles/export/template-doc.css?raw';
import templateBookCss from './styles/export/template-book.css?raw';
import templatePaperCss from './styles/export/template-paper.css?raw';

import { DARK_THEME_IDS } from './theme-catalog.js';
import { BUILTIN_THEME_CSS } from './builtin-theme-css.js';
import { escapeStyleTagCss, rewriteBaseThemeCssForId } from './custom-theme.js';

const THEME_CSS = BUILTIN_THEME_CSS;

/** 深色主题印在纸上没有意义，PDF 统一退回浅色配色（长图仍保留深色）。 */
const DARK_THEMES = DARK_THEME_IDS;

export const EXPORT_TEMPLATES = [
  { id: 'doc', label: '文档' },
  { id: 'book', label: '书籍' },
  { id: 'paper', label: '论文' },
];

const TEMPLATE_CSS = {
  doc: templateDocCss,
  book: templateBookCss,
  paper: templatePaperCss,
};

export function normalizeExportTemplate(id) {
  return TEMPLATE_CSS[id] ? id : 'doc';
}

/**
 * @param {object} opts
 * @param {string} [opts.theme]    主题 id（theme.js 的 THEMES 或自定义主题）
 * @param {string} [opts.template] 版式模板 id（doc / book / paper）
 * @param {'screen'|'print'} [opts.mode] 屏幕（HTML、长图）或纸张（PDF）
 * @param {boolean} [opts.custom]  是否为自定义主题
 * @param {string} [opts.customBase] 自定义主题继承的基础内置主题
 * @param {boolean} [opts.customDark] 自定义主题是否为深色
 * @param {string} [opts.customCss] 自定义主题或内置覆盖 CSS 文本
 * @param {string} [opts.userBaseCss] 全局 base.css 覆盖文本
 * @returns {{themeId:string, templateId:string, css:string}}
 */
export function buildExportCss({
  theme = 'white',
  template = 'doc',
  mode = 'screen',
  custom = false,
  customBase = 'white',
  customDark = false,
  customCss = '',
  userBaseCss = '',
} = {}) {
  const templateId = normalizeExportTemplate(template);
  const safeUserBase = userBaseCss ? escapeStyleTagCss(userBaseCss) : '';

  if (custom) {
    if (mode === 'print' && customDark) {
      return {
        themeId: 'white',
        templateId,
        css: [THEME_CSS.white, baseCss, TEMPLATE_CSS[templateId]].join('\n'),
      };
    }
    const baseId = THEME_CSS[customBase] ? customBase : customDark ? 'night' : 'white';
    const baseThemeCss = rewriteBaseThemeCssForId(THEME_CSS[baseId], theme);
    const chunks = [baseThemeCss];
    if (customCss) chunks.push(escapeStyleTagCss(customCss));
    if (safeUserBase) chunks.push(safeUserBase);
    chunks.push(baseCss, TEMPLATE_CSS[templateId]);
    return {
      themeId: theme,
      templateId,
      css: chunks.join('\n'),
    };
  }

  let themeId = THEME_CSS[theme] ? theme : 'white';
  const fellBackToWhite = mode === 'print' && DARK_THEMES.has(themeId);
  if (fellBackToWhite) themeId = 'white';
  const chunks = [THEME_CSS[themeId]];
  if (!fellBackToWhite) {
    if (customCss) chunks.push(escapeStyleTagCss(customCss));
    if (safeUserBase) chunks.push(safeUserBase);
  }
  chunks.push(baseCss, TEMPLATE_CSS[templateId]);
  return {
    themeId,
    templateId,
    css: chunks.join('\n'),
  };
}
