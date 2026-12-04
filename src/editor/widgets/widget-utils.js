import { StateEffect, StateField } from '@codemirror/state';

/* ---------------- 资源路径解析 ---------------- */

let docBase = null;

/** 按 EditorState 隔离的文档资源基址（分栏展示不同目录文档时互不串扰）。 */
export const setDocBaseEffect = StateEffect.define();
export const docBaseField = StateField.define({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) {
      if (e.is(setDocBaseEffect)) return e.value || null;
    }
    return value;
  },
});

export function setDocBase(url) {
  docBase = url || null;
}

/** 跳转到某一行时闪一下黄底，方便眼睛跟上。 */
export function blinkLine(view, pos) {
  requestAnimationFrame(() => {
    const safe = Math.max(0, Math.min(pos, view.state.doc.length));
    const dom = view.domAtPos(safe);
    const node = dom.node.nodeType === 1 ? dom.node : dom.node.parentElement;
    const line = node && node.closest ? node.closest('.cm-line') : null;
    if (!line) return;
    line.classList.remove('blink-area');
    void line.offsetWidth;
    line.classList.add('blink-area');
    setTimeout(() => line.classList.remove('blink-area'), 8000);
  });
}

/** 当前文档基址。widget 要把它记进 eq()，换文档时才能拿到新基址重算。 */
export function currentDocBase() {
  return docBase;
}

const SCHEME = /^(https?:|data:|blob:|file:|mailto:)/i;

const defaultLocalUrl = (raw) => {
  const clean = String(raw).replace(/\\/g, '/').replace(/[?#]/g, encodeURIComponent);
  if (clean.startsWith('//')) return new URL('file:' + clean).href;
  return new URL('file:///' + clean).href;
};

let localUrlConverter = defaultLocalUrl;

/**
 * 本地绝对路径的 URL 由宿主决定：
 * 浏览器 dev / 导出自检里沿用 file://；Tauri 的 WebView2 不允许页面加载 file:// 子资源，
 * 必须换成 asset protocol（convertFileSrc），否则绝对路径图片一律显示「无法加载图片」。
 */
export function setLocalUrlConverter(fn) {
  localUrlConverter = typeof fn === 'function' ? fn : defaultLocalUrl;
}

/**
 * 解析图片 / 链接地址。顺序对齐 Typora：
 *   1. 带协议的照抄（外链、data URI）
 *   2. Windows 盘符、UNC、Unix 绝对路径 —— 与文档位置无关，直接转 file:// URL
 *   3. 其余按「相对本文档所在目录」解析
 *
 * 两个坑：`new URL('C:/a.png')` 会把 c: 当协议，所以盘符路径得自己补 file:///；
 * 而 `#` `?` 在文件名里是合法字符，先编码掉，免得被当成片段/查询截断。
 */
export function resolveSrc(src, baseOverride = docBase) {
  if (!src) return '';
  if (SCHEME.test(src)) return src;

  const clean = src.replace(/\\/g, '/').replace(/[?#]/g, encodeURIComponent);
  try {
    // UNC：\\server\share\x.png -> //server/share/x.png -> file://server/share/x.png
    // Tauri 下这两支走 asset protocol；原始路径（含反斜杠）交给宿主转换器处理。
    if (clean.startsWith('//')) return localUrlConverter(src);
    if (/^[a-zA-Z]:\//.test(clean)) return localUrlConverter(src);
    if (clean.startsWith('/')) return new URL('file://' + clean).href;
    if (!baseOverride) return clean;
    return new URL(clean, baseOverride).href;
  } catch {
    return clean;
  }
}
