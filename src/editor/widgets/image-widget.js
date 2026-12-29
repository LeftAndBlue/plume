import { WidgetType } from '@codemirror/view';
import { StateEffect, StateField } from '@codemirror/state';
import { isMeaningfulImageCaption, updateHtmlImageAttrs, updateImageAttrs, updateImageWidthAttr } from '../extrasText.js';
import { clampPan, computeFitTransform, zoomAroundPoint } from './mermaid-viewer.js';
import { currentDocBase, docBaseField, resolveSrc } from './widget-utils.js';
import { t } from '../../i18n.js';

/* ---------------- 图片 ---------------- */

function isImageSyntaxSlice(slice) {
  const s = String(slice || '');
  return s.includes('![') || /^\s*<img\b/i.test(s);
}

/** 点开后在图片上方编辑整段图片语法，例如 `![](assets/a.png)`。光标离开就收起。 */

export function formatImageMd(alt, src, title, attrs) {
  const quoted = title ? ` "${String(title).replace(/"/g, '\\"')}"` : '';
  const dest = /[\s()]/.test(src) ? `<${src}>` : src;
  return `![${alt || ''}](${dest}${quoted})${attrs || ''}`;
}

export function parseImageMd(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  const m = /^!\[([^\]]*)\]\(([\s\S]*?)\)\s*(\{[^{}]*\})?\s*$/.exec(raw);
  if (!m) return null;
  let inner = m[2].trim();
  let title = '';
  const tm = /\s+"([^"]*)"\s*$/.exec(inner);
  if (tm) {
    title = tm[1];
    inner = inner.slice(0, tm.index).trim();
  }
  const src = inner.replace(/^</, '').replace(/>$/, '').trim();
  if (!src) return null;
  return { alt: m[1], src, title, attrs: m[3] || '' };
}

export const setEditingImage = StateEffect.define();

export const editingImageField = StateField.define({
  create: () => null,
  update(value, tr) {
    let next = value
      ? { from: tr.changes.mapPos(value.from), to: tr.changes.mapPos(value.to, 1) }
      : null;
    for (const e of tr.effects) if (e.is(setEditingImage)) next = e.value;
    if (!next || next.from >= next.to || next.from > tr.state.doc.length) return null;
    // 块级图片会把光标挤到这一行的行首或行尾，不能因此立刻退出编辑。
    const line = tr.state.doc.lineAt(Math.min(next.from, tr.state.doc.length));
    const head = tr.state.selection.main.head;
    if (head < line.from || head > line.to) return null;
    return next;
  },
});

const IMG_LB_MIN_SCALE = 0.05;
const IMG_LB_MAX_SCALE = 8;
const IMG_LB_ZOOM_STEP = 1.25;
const IMG_LB_DRAG_THRESHOLD = 4;

/**
 * 计算图片灯箱双击缩放变换：
 * - 当前处于适应窗口比例时：超大图放大至 1:1（100%），小图放大至 200%，均以双击坐标为锚点；
 * - 当前已处于放大/缩小态时：一键回到适应窗口居中视图。
 */
export function computeImageDoubleClickZoom({
  scale,
  fitScale,
  tx,
  ty,
  originX,
  originY,
  imgWidth,
  imgHeight,
  viewWidth,
  viewHeight,
}) {
  const fit = computeFitTransform({
    svgWidth: imgWidth,
    svgHeight: imgHeight,
    viewWidth,
    viewHeight,
    padX: 48,
    padY: 72,
    minFitScale: IMG_LB_MIN_SCALE,
    maxFitScale: 1,
  });
  if (Math.abs(scale - fitScale) < 0.04) {
    const targetScale = fit.scale < 0.96 ? 1 : 2;
    const zoomed = zoomAroundPoint({
      scale,
      tx,
      ty,
      nextScale: targetScale,
      originX,
      originY,
      minScale: IMG_LB_MIN_SCALE,
      maxScale: IMG_LB_MAX_SCALE,
    });
    const clamped = clampPan({
      tx: zoomed.tx,
      ty: zoomed.ty,
      scale: zoomed.scale,
      svgWidth: imgWidth,
      svgHeight: imgHeight,
      viewWidth,
      viewHeight,
    });
    return { scale: zoomed.scale, tx: clamped.tx, ty: clamped.ty, fitScale: fit.scale };
  }
  return { scale: fit.scale, tx: fit.tx, ty: fit.ty, fitScale: fit.scale };
}

/** 双击图片弹出交互式大图灯箱（支持滚轮定点缩放、任意放大倍率自由拖拽查看边角、1:1 / 适应切换与键盘平移）。 */
let activeLightbox = null;
export function openImageLightbox(src, caption = '') {
  if (!src || typeof document === 'undefined') return;
  if (activeLightbox) activeLightbox(true);

  const overlay = document.createElement('div');
  overlay.className = 'cm-image-lightbox';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', caption || '图片预览');

  const stage = document.createElement('div');
  stage.className = 'cm-image-lightbox-stage';

  const canvas = document.createElement('div');
  canvas.className = 'cm-image-lightbox-canvas';

  const bigImg = document.createElement('img');
  bigImg.className = 'cm-image-lightbox-img';
  bigImg.src = src;
  bigImg.alt = caption || '';
  bigImg.draggable = false;
  canvas.appendChild(bigImg);
  stage.appendChild(canvas);

  const state = {
    imgW: 800,
    imgH: 600,
    scale: 1,
    fitScale: 1,
    tx: 0,
    ty: 0,
    ready: false,
  };

  const makeBtn = (label, title, cls, onClick, isHtml = false) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `cm-image-lightbox-btn${cls ? ' ' + cls : ''}`;
    b.title = title;
    b.setAttribute('aria-label', title);
    if (isHtml) b.innerHTML = label;
    else b.textContent = label;
    b.addEventListener('mousedown', (e) => e.stopPropagation());
    b.addEventListener('dblclick', (e) => e.stopPropagation());
    b.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      onClick();
    });
    return b;
  };

  const getStageSize = () => ({
    w: stage.clientWidth || window.innerWidth || 1200,
    h: stage.clientHeight || window.innerHeight || 800,
  });

  const pctBtn = makeBtn('100%', '点击适应窗口 (0)', 'is-pct', () => applyFit());

  const applyTransform = () => {
    canvas.style.transform = `translate3d(${state.tx.toFixed(2)}px, ${state.ty.toFixed(2)}px, 0) scale(${state.scale.toFixed(4)})`;
    pctBtn.textContent = `${Math.round(state.scale * 100)}%`;
  };

  const applyFit = () => {
    const { w, h } = getStageSize();
    const fit = computeFitTransform({
      svgWidth: state.imgW,
      svgHeight: state.imgH,
      viewWidth: w,
      viewHeight: h,
      padX: 48,
      padY: 72,
      minFitScale: IMG_LB_MIN_SCALE,
      maxFitScale: 1,
    });
    state.scale = fit.scale;
    state.fitScale = fit.scale;
    state.tx = fit.tx;
    state.ty = fit.ty;
    applyTransform();
  };

  const applyActual = () => {
    const { w, h } = getStageSize();
    state.scale = 1;
    const centeredTx = (w - state.imgW) / 2;
    const centeredTy = (h - state.imgH) / 2;
    const clamped = clampPan({
      tx: centeredTx,
      ty: centeredTy,
      scale: 1,
      svgWidth: state.imgW,
      svgHeight: state.imgH,
      viewWidth: w,
      viewHeight: h,
    });
    state.tx = clamped.tx;
    state.ty = clamped.ty;
    applyTransform();
  };

  const zoomAt = (factor, originX, originY) => {
    const { w, h } = getStageSize();
    const cx = originX ?? w / 2;
    const cy = originY ?? h / 2;
    const zoomed = zoomAroundPoint({
      scale: state.scale,
      tx: state.tx,
      ty: state.ty,
      nextScale: state.scale * factor,
      originX: cx,
      originY: cy,
      minScale: IMG_LB_MIN_SCALE,
      maxScale: IMG_LB_MAX_SCALE,
    });
    const clamped = clampPan({
      tx: zoomed.tx,
      ty: zoomed.ty,
      scale: zoomed.scale,
      svgWidth: state.imgW,
      svgHeight: state.imgH,
      viewWidth: w,
      viewHeight: h,
    });
    state.scale = zoomed.scale;
    state.tx = clamped.tx;
    state.ty = clamped.ty;
    applyTransform();
  };

  const panBy = (dx, dy) => {
    const { w, h } = getStageSize();
    const clamped = clampPan({
      tx: state.tx + dx,
      ty: state.ty + dy,
      scale: state.scale,
      svgWidth: state.imgW,
      svgHeight: state.imgH,
      viewWidth: w,
      viewHeight: h,
    });
    state.tx = clamped.tx;
    state.ty = clamped.ty;
    applyTransform();
  };

  const initImageLayout = () => {
    const nw = bigImg.naturalWidth || bigImg.width || 800;
    const nh = bigImg.naturalHeight || bigImg.height || 600;
    state.imgW = Math.max(1, nw);
    state.imgH = Math.max(1, nh);
    bigImg.style.width = `${state.imgW}px`;
    bigImg.style.height = `${state.imgH}px`;
    state.ready = true;
    applyFit();
  };

  if (bigImg.complete && bigImg.naturalWidth > 0) {
    requestAnimationFrame(initImageLayout);
  } else {
    bigImg.addEventListener('load', initImageLayout, { once: true });
  }

  const toolbar = document.createElement('div');
  toolbar.className = 'cm-image-lightbox-toolbar';
  toolbar.append(
    makeBtn(
      '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M3.5 8h9"/></svg>',
      t('lightbox.zoomOut'),
      '',
      () => zoomAt(1 / IMG_LB_ZOOM_STEP),
      true,
    ),
    pctBtn,
    makeBtn(
      '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M8 3.5v9M3.5 8h9"/></svg>',
      t('lightbox.zoomIn'),
      '',
      () => zoomAt(IMG_LB_ZOOM_STEP),
      true,
    ),
    makeBtn(t('lightbox.fit'), t('lightbox.fitTip'), 'is-text', applyFit),
    makeBtn('1:1', t('lightbox.actualTip'), 'is-text', applyActual),
  );

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'cm-image-lightbox-close';
  closeBtn.setAttribute('aria-label', t('lightbox.close'));
  closeBtn.title = t('lightbox.close');
  closeBtn.textContent = '×';

  const footer = document.createElement('div');
  footer.className = 'cm-image-lightbox-footer';
  const bar = document.createElement('div');
  bar.className = 'cm-image-lightbox-caption';
  bar.textContent = caption || src.split(/[\\/]/).pop() || '';
  bar.hidden = !bar.textContent;
  const hint = document.createElement('div');
  hint.className = 'cm-image-lightbox-hint';
  hint.textContent = t('lightbox.hint');
  footer.append(bar, hint);

  let dragging = false;
  let dragMoved = false;
  let downOnBackdrop = false;
  let activeMove = null;
  let activeUp = null;

  const stopDrag = () => {
    dragging = false;
    stage.classList.remove('is-dragging');
    if (activeMove) window.removeEventListener('mousemove', activeMove);
    if (activeUp) {
      window.removeEventListener('mouseup', activeUp);
      window.removeEventListener('blur', activeUp);
    }
    activeMove = null;
    activeUp = null;
  };

  let closed = false;
  const close = (immediate = false) => {
    if (closed) return;
    closed = true;
    stopDrag();
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', onResize);
    if (activeLightbox === close) activeLightbox = null;
    const animate =
      immediate !== true &&
      typeof window !== 'undefined' &&
      document.body?.classList?.contains('motion-ready') &&
      !window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    if (animate && overlay.isConnected) {
      overlay.classList.add('is-closing');
      setTimeout(() => overlay.remove(), 130);
    } else {
      overlay.remove();
    }
  };

  const onResize = () => {
    if (!state.ready) return;
    panBy(0, 0);
  };

  const onKey = (ev) => {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      close();
    } else if (ev.key === '+' || ev.key === '=') {
      ev.preventDefault();
      ev.stopPropagation();
      zoomAt(IMG_LB_ZOOM_STEP);
    } else if (ev.key === '-') {
      ev.preventDefault();
      ev.stopPropagation();
      zoomAt(1 / IMG_LB_ZOOM_STEP);
    } else if (ev.key === '0') {
      ev.preventDefault();
      ev.stopPropagation();
      applyFit();
    } else if (ev.key === '1') {
      ev.preventDefault();
      ev.stopPropagation();
      applyActual();
    } else if (ev.key === 'ArrowLeft') {
      ev.preventDefault();
      ev.stopPropagation();
      panBy(64, 0);
    } else if (ev.key === 'ArrowRight') {
      ev.preventDefault();
      ev.stopPropagation();
      panBy(-64, 0);
    } else if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      ev.stopPropagation();
      panBy(0, 64);
    } else if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      ev.stopPropagation();
      panBy(0, -64);
    }
  };

  stage.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      e.stopPropagation();
      const rect = stage.getBoundingClientRect();
      const ox = e.clientX - rect.left;
      const oy = e.clientY - rect.top;
      const factor = Math.exp(-Math.max(-180, Math.min(180, e.deltaY)) * 0.0022);
      zoomAt(factor, ox, oy);
    },
    { passive: false },
  );

  stage.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    dragging = true;
    dragMoved = false;
    downOnBackdrop = e.target === stage;
    const startX = e.clientX;
    const startY = e.clientY;
    const startTx = state.tx;
    const startTy = state.ty;
    stage.classList.add('is-dragging');

    activeMove = (ev) => {
      if (!dragging) return;
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (Math.hypot(dx, dy) > IMG_LB_DRAG_THRESHOLD) dragMoved = true;
      const { w, h } = getStageSize();
      const clamped = clampPan({
        tx: startTx + dx,
        ty: startTy + dy,
        scale: state.scale,
        svgWidth: state.imgW,
        svgHeight: state.imgH,
        viewWidth: w,
        viewHeight: h,
      });
      state.tx = clamped.tx;
      state.ty = clamped.ty;
      applyTransform();
    };
    activeUp = () => {
      const wasDrag = dragMoved;
      const wasBackdrop = downOnBackdrop;
      stopDrag();
      if (!wasDrag && wasBackdrop) close();
    };
    window.addEventListener('mousemove', activeMove);
    window.addEventListener('mouseup', activeUp);
    window.addEventListener('blur', activeUp);
  });

  stage.addEventListener('dblclick', (e) => {
    if (e.target === stage) return;
    e.preventDefault();
    e.stopPropagation();
    if (dragMoved) return;
    const rect = stage.getBoundingClientRect();
    const { w, h } = getStageSize();
    const next = computeImageDoubleClickZoom({
      scale: state.scale,
      fitScale: state.fitScale,
      tx: state.tx,
      ty: state.ty,
      originX: e.clientX - rect.left,
      originY: e.clientY - rect.top,
      imgWidth: state.imgW,
      imgHeight: state.imgH,
      viewWidth: w,
      viewHeight: h,
    });
    state.scale = next.scale;
    state.tx = next.tx;
    state.ty = next.ty;
    state.fitScale = next.fitScale;
    applyTransform();
  });

  closeBtn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    close();
  });

  overlay.append(stage, toolbar, closeBtn, footer);
  document.body.appendChild(overlay);
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('resize', onResize);
  activeLightbox = close;
  return close;
}

const imageHeightCache = new Map();
function rememberImageHeight(key, h) {
  if (!key || !(h > 0)) return;
  imageHeightCache.delete(key);
  imageHeightCache.set(key, Math.round(h));
  if (imageHeightCache.size > 200) {
    imageHeightCache.delete(imageHeightCache.keys().next().value);
  }
}

function resolveWidgetFrom(view, wrap, fallback) {
  if (typeof view?.posAtDOM === 'function' && wrap?.isConnected) {
    try {
      const pos = view.posAtDOM(wrap);
      if (typeof pos === 'number' && pos >= 0) return pos;
    } catch {
      /* fallback */
    }
  }
  return Number(wrap?.dataset?.from ?? fallback);
}

export class ImageWidget extends WidgetType {
  constructor(src, alt, title, from, to, inline, base, editing = false, width = '', align = '', attrs = '') {
    super();
    this.src = src;
    this.alt = alt;
    this.title = title;
    this.from = from;
    this.to = to;
    this.inline = inline;
    // 基址进 eq()：换目录打开文档时 src 可能一字未变，但解析结果变了
    this.base = base;
    this.editing = !!editing;
    this.width = width || '';
    this.align = align || '';
    this.attrs = attrs || '';
  }
  get estimatedHeight() {
    if (this.inline) return -1;
    const key = `${this.base || ''}\0${this.src}\0${this.width}`;
    const cached = imageHeightCache.get(key);
    if (cached > 0) return cached;
    const px = /^(\d+(?:\.\d+)?)(?:px)?$/.exec(String(this.width || '').trim());
    if (px) return Math.max(48, Math.min(480, Math.round(Number(px[1]) * 0.75 + 24)));
    return 220;
  }
  sameContent(other) {
    return (
      !!other &&
      other.src === this.src &&
      other.alt === this.alt &&
      other.title === this.title &&
      other.inline === this.inline &&
      other.base === this.base &&
      other.editing === this.editing &&
      other.width === this.width &&
      other.align === this.align &&
      other.attrs === this.attrs
    );
  }
  eq(other) {
    return other.from === this.from && other.to === this.to && this.sameContent(other);
  }
  updateDOM(dom, _view, oldWidget) {
    if (!(oldWidget instanceof ImageWidget) || !this.sameContent(oldWidget)) return false;
    dom.dataset.from = String(this.from);
    dom.dataset.to = String(this.to);
    return true;
  }
  destroy(dom) {
    if (typeof dom?._plumeCleanup === 'function') {
      dom._plumeCleanup();
      dom._plumeCleanup = null;
    }
  }
  toDOM(view) {
    const showUrl = this.editing && !this.inline;
    const wrap = document.createElement(this.inline ? 'span' : 'div');
    wrap.className =
      'cm-image' + (this.inline ? ' is-inline' : ' is-block') + (showUrl ? ' is-editing' : '');
    wrap.title = showUrl ? '改成 Markdown 图片语法，清空则删除图片' : '点击后在图片上方编辑图片语法';
    const base = this.base ?? view?.state?.field?.(docBaseField, false) ?? currentDocBase();
    const url = resolveSrc(this.src, base);
    wrap.dataset.src = url;
    wrap.dataset.markdownSrc = this.src;
    wrap.dataset.from = String(this.from);
    wrap.dataset.to = String(this.to);
    wrap.dataset.width = this.width;
    wrap.dataset.align = this.align;
    wrap.dataset.attrs = this.attrs;
    const img = document.createElement('img');
    img.src = url;
    img.alt = this.alt || '';
    img.loading = 'lazy';
    img.draggable = false;
    if (this.width) img.style.width = /^\d+(\.\d+)?$/.test(this.width) ? this.width + 'px' : this.width;
    if (this.align) wrap.classList.add('is-' + this.align);
    const handle = document.createElement('span');
    handle.className = 'cm-image-resize';
    handle.title = '拖动调整图片宽度';
    const sizeTip = document.createElement('span');
    sizeTip.className = 'cm-image-size-tip';
    sizeTip.hidden = true;

    img.addEventListener('load', () => {
      if (this.inline || !wrap.isConnected) return;
      const h = Math.round(wrap.getBoundingClientRect().height);
      if (h > 0) {
        rememberImageHeight(`${this.base || ''}\0${this.src}\0${this.width}`, h + 16);
        view.requestMeasure?.();
      }
    });

    let toolbar = null;
    const curImageRange = () => {
      const dataFrom = Number(wrap.dataset.from ?? this.from);
      const dataTo = Number(wrap.dataset.to ?? this.to);
      let curFrom = resolveWidgetFrom(view, wrap, this.from);
      if (curFrom === dataFrom) return { from: dataFrom, to: dataTo };
      const syntaxLen = Math.max(0, dataTo - dataFrom);
      const doc = view?.state?.doc;
      if (!this.inline && doc && curFrom >= 0 && curFrom < doc.length) {
        const line = doc.lineAt(curFrom);
        if (curFrom === line.from) {
          const lead = /^([ \t]*)/.exec(line.text)?.[1].length || 0;
          if (lead > 0 && curFrom + lead + syntaxLen <= line.to) curFrom += lead;
        }
      }
      return { from: curFrom, to: curFrom + syntaxLen };
    };
    const patchImageSyntax = (patch) => {
      if (view.state.readOnly) return;
      const doc = view.state.doc;
      const r = curImageRange();
      if (r.from < 0 || r.to > doc.length || r.to <= r.from) return;
      const raw = doc.sliceString(r.from, r.to);
      const updated = /^\s*<img\b/i.test(raw) ? updateHtmlImageAttrs(raw, patch) : updateImageAttrs(raw, patch);
      if (updated && updated !== raw) {
        view.dispatch({
          changes: { from: r.from, to: r.to, insert: updated },
          userEvent: 'input',
        });
      }
    };
    const deleteImageSyntax = () => {
      if (view.state.readOnly) return;
      const doc = view.state.doc;
      const r = curImageRange();
      if (r.from < 0 || r.from > doc.length) return;
      const slice = doc.sliceString(r.from, Math.min(r.to, doc.length));
      if (!slice.includes('![')) return;
      let from = r.from;
      let to = r.to;
      const line = doc.lineAt(from);
      if (line.text.trim() === slice.trim()) {
        if (line.number < doc.lines) {
          from = line.from;
          to = line.to + 1;
        } else if (line.number > 1) {
          from = doc.line(line.number - 1).to;
          to = line.to;
        } else {
          from = line.from;
          to = line.to;
        }
      }
      view.dispatch({
        changes: { from, to, insert: '' },
        selection: { anchor: from },
        effects: setEditingImage.of(null),
      });
    };

    if (!this.inline && !showUrl) {
      toolbar = document.createElement('div');
      toolbar.className = 'cm-image-toolbar';
      toolbar.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
      });

      const mkBtn = (content, title, onClick, { active = false, isHtml = false, cls = '' } = {}) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `cm-image-tool-btn${active ? ' is-on' : ''}${cls ? ' ' + cls : ''}`;
        b.title = title;
        b.setAttribute('aria-label', title);
        if (isHtml) b.innerHTML = content;
        else b.textContent = content;
        b.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          onClick();
        });
        return b;
      };
      const mkSep = () => {
        const sp = document.createElement('span');
        sp.className = 'cm-image-tool-sep';
        return sp;
      };

      const curAlign = this.align || 'center';
      const curWidth = String(this.width || '').trim();

      toolbar.append(
        mkBtn(
          '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="14" y2="12"/><line x1="3" y1="18" x2="18" y2="18"/></svg>',
          '左对齐',
          () => patchImageSyntax({ align: 'left' }),
          { active: curAlign === 'left', isHtml: true },
        ),
        mkBtn(
          '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="6" y1="12" x2="18" y2="12"/><line x1="4" y1="18" x2="20" y2="18"/></svg>',
          '居中对齐',
          () => patchImageSyntax({ align: 'center' }),
          { active: curAlign === 'center', isHtml: true },
        ),
        mkBtn(
          '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="10" y1="12" x2="21" y2="12"/><line x1="6" y1="18" x2="21" y2="18"/></svg>',
          '右对齐',
          () => patchImageSyntax({ align: 'right' }),
          { active: curAlign === 'right', isHtml: true },
        ),
        mkSep(),
        mkBtn('50%', '缩放到 50% 宽度', () => patchImageSyntax({ width: '50%' }), { active: curWidth === '50%' }),
        mkBtn('75%', '缩放到 75% 宽度', () => patchImageSyntax({ width: '75%' }), { active: curWidth === '75%' }),
        mkBtn('100%', '恢复原始适应宽度', () => patchImageSyntax({ width: '' }), { active: !curWidth || curWidth === '100%' }),
        mkSep(),
        mkBtn(
          '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><line x1="11" y1="8" x2="11" y2="14"/><line x1="8" y1="11" x2="14" y2="11"/></svg>',
          '灯箱查看大图',
          () => openImageLightbox(url, this.alt || this.title || ''),
          { isHtml: true },
        ),
        mkBtn(
          '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
          '编辑图片语法',
          () => {
            if (view.state.readOnly) return;
            const r = curImageRange();
            const anchor = Math.min(r.from + 2, Math.max(r.from, Math.min(r.to - 1, view.state.doc.length)));
            view.dispatch({
              selection: { anchor },
              effects: setEditingImage.of({ from: r.from, to: r.to }),
              scrollIntoView: false,
            });
            view.focus();
          },
          { isHtml: true },
        ),
        mkBtn(
          '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>',
          '删除图片引用',
          deleteImageSyntax,
          { isHtml: true, cls: 'is-danger' },
        ),
      );
    }

    img.addEventListener('error', () => {
      wrap.classList.add('is-broken');
      img.remove();
      handle.remove();
      sizeTip.remove();
      toolbar?.remove();
      const ph = document.createElement('span');
      ph.className = 'cm-image-broken';
      ph.textContent = '无法加载图片：' + formatImageMd(this.alt, this.src, this.title, this.attrs);
      ph.title = url;
      wrap.appendChild(ph);
    });

    handle.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || view.state.readOnly) return;
      e.preventDefault();
      e.stopPropagation();
      const startX = e.clientX;
      const startW = Math.round(img.getBoundingClientRect().width || img.naturalWidth || 320);
      let nextW = startW;
      wrap.classList.add('is-resizing');
      sizeTip.textContent = `${nextW}px`;
      sizeTip.hidden = false;

      const onMove = (ev) => {
        nextW = Math.max(40, Math.min(2400, Math.round(startW + (ev.clientX - startX))));
        img.style.width = nextW + 'px';
        sizeTip.textContent = `${nextW}px`;
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        window.removeEventListener('blur', onUp);
        wrap._plumeCleanup = null;
        wrap.classList.remove('is-resizing');
        sizeTip.hidden = true;
        if (nextW === startW || view.state.readOnly) return;
        const doc = view.state.doc;
        const { from: curFrom, to: curTo } = curImageRange();
        if (curFrom < 0 || curTo > doc.length) return;
        const raw = doc.sliceString(curFrom, curTo);
        const updated = updateImageWidthAttr(raw, nextW);
        if (updated && updated !== raw) {
          view.dispatch({
            changes: { from: curFrom, to: curTo, insert: updated },
            userEvent: 'input',
          });
        }
      };
      wrap._plumeCleanup = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        window.removeEventListener('blur', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
      window.addEventListener('blur', onUp);
    });

    img.addEventListener('dblclick', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openImageLightbox(url, this.alt || this.title || '');
    });

    if (toolbar) wrap.appendChild(toolbar);
    wrap.appendChild(img);
    wrap.appendChild(handle);
    wrap.appendChild(sizeTip);

    if (showUrl) {
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'cm-image-url';
      const attrParts = [];
      if (this.width) attrParts.push(`width=${this.width}`);
      if (this.align) attrParts.push(`align=${this.align}`);
      const fallbackAttrs = attrParts.length ? `{${attrParts.join(' ')}}` : '';
      const original = formatImageMd(this.alt, this.src, this.title, this.attrs || fallbackAttrs);
      input.value = original;
      input.spellcheck = false;
      input.setAttribute('aria-label', '图片语法');
      let busy = false;
      const apply = (spec) => {
        if (busy) return;
        busy = true;
        view.dispatch(spec);
      };
      const curRange = curImageRange;
      const removeImage = () => {
        if (view.state.readOnly) return;
        const doc = view.state.doc;
        const r = curRange();
        if (r.from < 0 || r.from > doc.length) return;
        const slice = doc.sliceString(r.from, Math.min(r.to, doc.length));
        if (!isImageSyntaxSlice(slice)) return;
        let from = r.from;
        let to = r.to;
        const line = doc.lineAt(from);
        if (line.text.trim() === slice.trim()) {
          if (line.number < doc.lines) {
            from = line.from;
            to = line.to + 1;
          } else if (line.number > 1) {
            from = doc.line(line.number - 1).to;
            to = line.to;
          } else {
            from = line.from;
            to = line.to;
          }
        }
        apply({
          changes: { from, to, insert: '' },
          selection: { anchor: from },
          effects: setEditingImage.of(null),
        });
      };
      const commit = (keepEditing) => {
        if (busy) return;
        const raw = input.value.trim();
        const r = curRange();
        const doc = view.state.doc;
        const rangeValid = r.from >= 0 && r.to >= r.from && r.to <= doc.length;
        if (raw === original) {
          if (!keepEditing && view.state.field(editingImageField, false)) {
            apply({ effects: setEditingImage.of(null) });
          }
          return;
        }
        if (!raw) {
          // 仅明确清空整框并确认（回车/失焦）才删图，避免编辑 URL 中途误删
          if (keepEditing) removeImage();
          else if (view.state.field(editingImageField, false)) apply({ effects: setEditingImage.of(null) });
          return;
        }
        const parsed = parseImageMd(raw);
        if (!parsed) {
          // 语法暂不完整（如漏右括号）时保留原图退出编辑，绝不静默删图
          if (!keepEditing && view.state.field(editingImageField, false)) apply({ effects: setEditingImage.of(null) });
          return;
        }
        const insert = formatImageMd(parsed.alt, parsed.src, parsed.title, parsed.attrs);
        if (insert === original) {
          if (!keepEditing && view.state.field(editingImageField, false)) apply({ effects: setEditingImage.of(null) });
          return;
        }
        if (!rangeValid || !isImageSyntaxSlice(doc.sliceString(r.from, r.to))) {
          if (!keepEditing && view.state.field(editingImageField, false)) apply({ effects: setEditingImage.of(null) });
          return;
        }
        apply({
          changes: { from: r.from, to: r.to, insert },
          selection: { anchor: Math.min(r.from + 2, r.from + insert.length - 1) },
          effects: setEditingImage.of(
            keepEditing ? { from: r.from, to: r.from + insert.length } : null,
          ),
        });
      };
      input.addEventListener('mousedown', (e) => e.stopPropagation());
      input.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key === 'Enter') {
          e.preventDefault();
          commit(true);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          const r = curRange();
          apply({ selection: { anchor: Math.min(r.to, view.state.doc.length) }, effects: setEditingImage.of(null) });
          view.focus();
        }
      });
      // CM6 在 DocTile.sync 销毁旧 Widget 时会同步触发焦点输入框的 blur；
      // 必须延迟到微任务再 dispatch，避免在 EditorView.update 进行中重入报错。
      input.addEventListener('blur', () => {
        const runBlurCommit = () => {
          if (busy) return;
          if (!wrap.isConnected && input.value.trim() === original && !view.state.field(editingImageField, false)) {
            return;
          }
          commit(false);
        };
        if (typeof queueMicrotask === 'function') queueMicrotask(runBlurCommit);
        else runBlurCommit();
      });
      wrap.insertBefore(input, img);
      requestAnimationFrame(() => {
        if (wrap.isConnected && document.activeElement !== input) input.focus();
      });
    } else if (!this.inline) {
      if (this.title) {
        const cap = document.createElement('span');
        cap.className = 'cm-image-title';
        cap.textContent = this.title;
        wrap.appendChild(cap);
      } else if (isMeaningfulImageCaption(this.alt)) {
        const cap = document.createElement('span');
        cap.className = 'cm-image-title is-alt-caption';
        cap.textContent = this.alt.trim();
        wrap.appendChild(cap);
      }
    }

    wrap.addEventListener('mousedown', (e) => {
      if (e.target.closest && e.target.closest('.cm-image-toolbar, .cm-image-url, .cm-image-resize')) return;
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      if (this.editing || view.state.readOnly) return;
      const { from: curFrom, to: curTo } = curImageRange();
      const anchor = Math.min(curFrom + 2, Math.max(curFrom, Math.min(curTo - 1, view.state.doc.length)));
      // 行内图片没有浮层输入框：直接将光标放进语法内部展开源码；块级图片进入上方语法编辑栏。
      view.dispatch({
        selection: { anchor },
        effects: this.inline ? setEditingImage.of(null) : setEditingImage.of({ from: curFrom, to: curTo }),
        scrollIntoView: false,
      });
      view.focus();
    });
    return wrap;
  }
  ignoreEvent() {
    return true;
  }
}
