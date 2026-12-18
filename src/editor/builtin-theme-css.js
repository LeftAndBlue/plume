/**
 * 内置主题原始 CSS 文本索引（仅在 Vite 环境通过 import.meta.glob 收集；Node 单测环境安全回退为空对象）。
 */
const RAW_THEMES = import.meta.env
  ? import.meta.glob('./styles/themes/*.css', {
      query: '?raw',
      import: 'default',
      eager: true,
    })
  : {};

export const BUILTIN_THEME_CSS = Object.fromEntries(
  Object.entries(RAW_THEMES).map(([path, css]) => [
    path.replace(/^.*\/([^/]+)\.css$/, '$1'),
    css,
  ]),
);
