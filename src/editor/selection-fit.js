import { RectangleMarker, layer } from '@codemirror/view';
import { markerSpace } from './editor-geometry.js';

/**
 * Typora 式选区：高亮贴着每行实际文字画，而不是铺满整个内容区。
 *
 * CM 的 rectanglesForRange 把多行选区的中间行画成「首行 padding 到内容区右缘」
 * 的整宽色块，跨块选择时连块与块之间的 margin 也一起涂蓝，视觉上是一整条长背景。
 * 这里分三步修正：
 *   1. 纵向：色块只保留落在各个顶层块（.cm-line / 块级 widget）盒子里的部分，
 *      块间空隙不画；
 *   2. 横向：开放到整行的边（forRange 的中间行左右边、首行右边、末行左边）
 *      收拢到该视觉行真实文字的起止位置。文字范围用 DOM Range 的 client rects
 *      量出来，和浏览器原生选区同源；
 *   3. 空行没有文字，画一条空格宽的短条；块级 widget（图片、表格、公式）
 *      只涂它自己的内容盒子。
 * 代码行沿用旧规则：只铺在代码文字盒子里，行号列和首尾内边距不画。
 */

const CODE_LINE = '.cm-line.cm-code-line:not(.cm-fence-open):not(.cm-fence-close)';

/** 把 Range 量出的碎盒子按「垂直重叠过半算同一行」合并成视觉行。 */
function mergeRects(rects) {
  rects.sort((a, b) => a.top - b.top || a.left - b.left);
  const bands = [];
  for (const r of rects) {
    const last = bands[bands.length - 1];
    if (last) {
      const overlap = Math.min(last.bottom, r.bottom) - Math.max(last.top, r.top);
      const minHeight = Math.min(last.bottom - last.top, r.bottom - r.top);
      if (overlap > minHeight * 0.5) {
        last.left = Math.min(last.left, r.left);
        last.right = Math.max(last.right, r.right);
        last.top = Math.min(last.top, r.top);
        last.bottom = Math.max(last.bottom, r.bottom);
        continue;
      }
    }
    bands.push({ left: r.left, right: r.right, top: r.top, bottom: r.bottom });
  }
  return bands;
}

/**
 * 一个顶层块里真实内容的视觉行盒子（文档坐标）。
 * 绝对定位的标题徽章、围栏语言标签、表格工具栏都落在块盒子外，过滤掉。
 */
function contentBands(el, box, base) {
  const range = document.createRange();
  range.selectNodeContents(el);
  const rects = [];
  for (const r of range.getClientRects()) {
    if (r.width < 0.5 || r.height < 1) continue;
    if (r.bottom <= box.top + 0.5 || r.top >= box.bottom - 0.5) continue;
    if (r.right <= box.left + 0.5 || r.left >= box.right - 0.5) continue;
    rects.push(r);
  }
  return mergeRects(rects).map((b) => ({
    top: (b.top - base.top) / base.scaleY,
    bottom: (b.bottom - base.top) / base.scaleY,
    left: (b.left - base.left) / base.scaleX,
    right: (b.right - base.left) / base.scaleX,
  }));
}

function codeBand(el, rect, base) {
  const style = getComputedStyle(el);
  const borderL = parseFloat(style.borderLeftWidth) || 0;
  const borderR = parseFloat(style.borderRightWidth) || 0;
  const borderT = parseFloat(style.borderTopWidth) || 0;
  const borderB = parseFloat(style.borderBottomWidth) || 0;
  const padL = parseFloat(style.paddingLeft) || 0;
  const padR = parseFloat(style.paddingRight) || 0;
  const padT = parseFloat(style.paddingTop) || 0;
  const padB = parseFloat(style.paddingBottom) || 0;
  const textLeft = (rect.left + borderL + padL - base.left) / base.scaleX;
  const textRight = (rect.right - borderR - padR - base.left) / base.scaleX;
  const textTop = (rect.top + borderT + padT - base.top) / base.scaleY;
  const textBottom = (rect.bottom - borderB - padB - base.top) / base.scaleY;
  if (textRight <= textLeft + 1 || textBottom <= textTop + 1) return null;
  return {
    boxTop: (rect.top - base.top) / base.scaleY,
    boxBottom: (rect.bottom - base.top) / base.scaleY,
    textTop,
    textBottom,
    textLeft,
    textRight,
  };
}

/**
 * 扫一遍视口里的顶层块。live-preview 在选区变化时会重渲染行内 DOM，
 * 几何不能跨 update 缓存，每次绘制都重新量；视口行数有限，读操作都在
 * CM 的 measure 阶段里完成，不会触发额外布局。
 */
function collect(view) {
  const base = markerSpace(view);
  const blocks = [];
  const codeBands = [];
  for (const el of view.contentDOM.children) {
    const rect = el.getBoundingClientRect();
    if (rect.height < 0.5) continue;
    const top = (rect.top - base.top) / base.scaleY;
    const bottom = (rect.bottom - base.top) / base.scaleY;
    const left = (rect.left - base.left) / base.scaleX;
    const right = (rect.right - base.left) / base.scaleX;
    const isLine = el.classList.contains('cm-line');
    const isCode = isLine && el.matches(CODE_LINE);
    const block = { top, bottom, kind: isCode ? 'code' : isLine ? 'line' : 'widget', bands: [] };
    if (isCode) {
      const band = codeBand(el, rect, base);
      if (band) codeBands.push(band);
    } else {
      block.bands = contentBands(el, rect, base);
      if (isLine && !block.bands.length) {
        // 空行：在文字起点画一条空格宽的短条，和原生选区对空行的处理一致。
        const style = getComputedStyle(el);
        const inset = (parseFloat(style.borderLeftWidth) || 0) + (parseFloat(style.paddingLeft) || 0);
        const fontSize = parseFloat(style.fontSize) || 16;
        const x = left + inset / base.scaleX;
        block.bands = [{ top, bottom, left: x, right: x + (fontSize * 0.3) / base.scaleX, empty: true }];
      }
      if (!isLine && !block.bands.length) {
        // 量不到内容的 widget（如只有一条边框的 hr）退回整个盒子。
        block.bands = [{ top, bottom, left, right }];
      }
    }
    blocks.push(block);
  }
  codeBands.sort((a, b) => a.boxTop - b.boxTop);
  return { blocks, codeBands };
}

/** forRange 用「内容区第一条 .cm-line」的 padding 当整行边界，这里保持一致以便识别开放边。 */
function globalSides(view) {
  const base = markerSpace(view);
  const contentRect = view.contentDOM.getBoundingClientRect();
  const first = view.contentDOM.querySelector('.cm-line');
  const style = first && getComputedStyle(first);
  const padL = style ? parseInt(style.paddingLeft) || 0 : 0;
  const padR = style ? parseInt(style.paddingRight) || 0 : 0;
  const indent = style ? Math.min(0, parseInt(style.textIndent) || 0) : 0;
  return {
    left: (contentRect.left + padL + indent - base.left) / base.scaleX,
    right: (contentRect.right - padR - base.left) / base.scaleX,
  };
}

/** 纵向裁剪：色块只保留落在顶层块盒子里的部分，块间 margin 不画。 */
function trimVertical(marker, blocks) {
  const top = marker.top;
  const bottom = marker.top + marker.height;
  const hits = blocks.filter((b) => b.bottom > top + 0.5 && b.top < bottom - 0.5);
  if (!hits.length) return [{ marker, block: null }];
  const pieces = [];
  for (const block of hits) {
    const t = Math.max(top, block.top);
    const b = Math.min(bottom, block.bottom);
    if (b - t > 0.5) {
      pieces.push({
        marker: new RectangleMarker(marker.className, marker.left, t, marker.width, b - t),
        block,
      });
    }
  }
  return pieces;
}

/** 代码行：行号列和首尾内边距直接丢掉，不沿用整行那么宽的色块。 */
function clipCode(marker, bands) {
  if (!bands.length || marker.width == null) return [marker];
  const top = marker.top;
  const bottom = marker.top + marker.height;
  const left = marker.left;
  const right = marker.left + marker.width;
  const hits = bands.filter((band) => band.boxBottom > top + 0.5 && band.boxTop < bottom - 0.5);
  if (!hits.length) return [marker];

  const pieces = [];
  let cursor = top;
  for (const band of hits) {
    if (band.boxTop > cursor + 0.5) {
      pieces.push(new RectangleMarker('cm-selectionBackground', left, cursor, marker.width, band.boxTop - cursor));
    }
    const sliceTop = Math.max(cursor, band.textTop);
    const sliceBottom = Math.min(bottom, band.textBottom);
    const sliceLeft = Math.max(left, band.textLeft);
    const sliceRight = Math.min(right, band.textRight);
    // 整行色块偶尔只探进文字盒子两三像素，会在代码顶上留下一条横线。
    if (sliceBottom > sliceTop + 6 && sliceRight > sliceLeft + 0.5) {
      pieces.push(
        new RectangleMarker('cm-selectionBackground', sliceLeft, sliceTop, sliceRight - sliceLeft, sliceBottom - sliceTop)
      );
    }
    cursor = Math.max(cursor, band.boxBottom);
  }
  if (bottom > cursor + 0.5) {
    pieces.push(new RectangleMarker('cm-selectionBackground', left, cursor, marker.width, bottom - cursor));
  }
  return pieces;
}

function bandAt(bands, mid) {
  let best = null;
  let bestDist = Infinity;
  for (const b of bands) {
    if (b.top <= mid && b.bottom >= mid) return b;
    const dist = mid < b.top ? b.top - mid : mid - b.bottom;
    if (dist < bestDist) {
      bestDist = dist;
      best = b;
    }
  }
  return bestDist < 4 ? best : null;
}

/** 普通文字行：开放到整行的边收拢到该视觉行真实文字的起止。 */
function fitLine(marker, block, sides) {
  const mid = marker.top + marker.height / 2;
  const band = bandAt(block.bands, mid);
  if (!band) return [marker];
  const openL = Math.abs(marker.left - sides.left) < 0.5;
  const openR = Math.abs(marker.left + marker.width - sides.right) < 0.5;
  if (!openL && !openR) return [marker];
  let left = openL ? band.left : marker.left;
  let right = openR ? band.right : marker.left + marker.width;
  if (band.empty) {
    // 空行短条：无论哪边开放，都只画空格宽的一小段。
    left = band.left;
    right = band.right;
  }
  if (right <= left + 0.5) return [marker];
  return [new RectangleMarker(marker.className, left, marker.top, right - left, marker.height)];
}

/** 块级 widget（图片、表格、公式、目录）：只涂内容自己的盒子。 */
function fitWidget(marker, block) {
  const pieces = [];
  const bottom = marker.top + marker.height;
  const right = marker.left + marker.width;
  for (const band of block.bands) {
    const t = Math.max(marker.top, band.top);
    const b = Math.min(bottom, band.bottom);
    const l = Math.max(marker.left, band.left);
    const r = Math.min(right, band.right);
    if (b - t > 0.5 && r - l > 0.5) {
      pieces.push(new RectangleMarker(marker.className, l, t, r - l, b - t));
    }
  }
  return pieces;
}

function fitSelectionMarkers(view) {
  const { blocks, codeBands } = collect(view);
  const sides = globalSides(view);
  const pieces = [];
  for (const range of view.state.selection.ranges) {
    if (range.empty) continue;
    for (const marker of RectangleMarker.forRange(view, 'cm-selectionBackground', range)) {
      if (marker.width == null) {
        pieces.push(marker);
        continue;
      }
      for (const { marker: piece, block } of trimVertical(marker, blocks)) {
        if (!block) {
          pieces.push(piece);
        } else if (block.kind === 'code') {
          pieces.push(...clipCode(piece, codeBands));
        } else if (block.kind === 'widget') {
          pieces.push(...fitWidget(piece, block));
        } else {
          pieces.push(...fitLine(piece, block, sides));
        }
      }
    }
  }
  return pieces;
}

export const codeSelectionFit = layer({
  above: false,
  class: 'cm-selection-fit',
  markers(view) {
    try {
      return fitSelectionMarkers(view);
    } catch (error) {
      console.warn('[selection-fit]', error);
      const pieces = [];
      for (const range of view.state.selection.ranges) {
        if (range.empty) continue;
        pieces.push(...RectangleMarker.forRange(view, 'cm-selectionBackground', range));
      }
      return pieces;
    }
  },
  update(update) {
    return (
      update.docChanged ||
      update.viewportChanged ||
      update.geometryChanged ||
      update.heightChanged ||
      update.selectionSet
    );
  },
});