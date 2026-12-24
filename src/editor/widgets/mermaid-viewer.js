/**
 * Mermaid 图表交互查看器（行内拖拽/缩放 + 全屏矢量灯箱）
 *
 * 解决超宽 flowchart 等图表在阅读栏内被 `width="100%"` 压扁到字迹模糊、
 * 且鼠标按下即跳转源码导致无法拖拽查看的问题。
 */

const MIN_SCALE = 0.2;
const MAX_SCALE = 6;
const ZOOM_STEP = 1.25;
const DRAG_THRESHOLD_PX = 3;

const ICON_MINUS =
  '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M3.5 8h9"/></svg>';
const ICON_PLUS =
  '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M8 3.5v9M3.5 8h9"/></svg>';
const ICON_FIT =
  '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6V3.5a1 1 0 0 1 1-1H6M10 2.5h2.5a1 1 0 0 1 1 1V6M13.5 10v2.5a1 1 0 0 1-1 1H10M6 13.5H3.5a1 1 0 0 1-1-1V10"/></svg>';
const ICON_FULLSCREEN =
  '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5l-4.2 4.2M2.5 13.5l4.2-4.2"/></svg>';
const ICON_CODE =
  '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"><path d="M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5M9 3.2 7 12.8"/></svg>';

/** 解析 SVG viewBox 字符串为宽高 */
export function parseViewBox(viewBox) {
  if (typeof viewBox !== 'string') return null;
  const parts = viewBox
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return null;
  const width = parts[2];
  const height = parts[3];
  if (width <= 0 || height <= 0) return null;
  return { x: parts[0], y: parts[1], width, height };
}

/** 读取 SVG 逻辑原始像素尺寸 */
export function readSvgDimensions(svgEl) {
  if (!svgEl) return null;
  const vb = parseViewBox(svgEl.getAttribute?.('viewBox'));
  if (vb) return { width: vb.width, height: vb.height };

  const parsePx = (raw) => {
    if (typeof raw !== 'string') return NaN;
    if (raw.trim().endsWith('%')) return NaN;
    const n = parseFloat(raw);
    return Number.isFinite(n) && n > 0 ? n : NaN;
  };
  const attrW = parsePx(svgEl.getAttribute?.('width'));
  const attrH = parsePx(svgEl.getAttribute?.('height'));
  if (Number.isFinite(attrW) && Number.isFinite(attrH)) {
    return { width: attrW, height: attrH };
  }
  if (typeof svgEl.getBBox === 'function') {
    try {
      const box = svgEl.getBBox();
      if (box && box.width > 0 && box.height > 0) {
        return { width: box.width, height: box.height };
      }
    } catch {
      // 某些离屏状态 getBBox 可能抛错，回退到 rect
    }
  }
  if (typeof svgEl.getBoundingClientRect === 'function') {
    const rect = svgEl.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      return { width: rect.width, height: rect.height };
    }
  }
  return null;
}

/**
 * 计算行内 Mermaid 图表的初始缩放、偏移与舞台高度：
 * - 能放下时保持 100% 居中；
 * - 略宽于栏宽时温和适应容器；
 * - 超宽横向流程图不再压成芝麻字，按 minReadableScale 保底清晰度并从左端起始，允许拖拽平移。
 */
export function computeInitialMermaidLayout({
  svgWidth,
  svgHeight,
  containerWidth,
  minReadableScale = 0.78,
  maxStageHeight = 620,
  minStageHeight = 96,
  padX = 16,
  padY = 16,
}) {
  const safeW = Math.max(1, Number(svgWidth) || 1);
  const safeH = Math.max(1, Number(svgHeight) || 1);
  const viewW = Math.max(160, Number(containerWidth) || 680);
  const availW = Math.max(120, viewW - padX * 2);

  const fitScale = Math.min(1, availW / safeW);
  let scale;
  let overflowX = false;
  if (safeW <= availW) {
    scale = 1;
  } else if (fitScale >= minReadableScale) {
    scale = fitScale;
  } else {
    scale = minReadableScale;
    overflowX = true;
  }

  const rawStageH = Math.ceil(safeH * scale + padY * 2);
  const stageHeight = Math.min(maxStageHeight, Math.max(minStageHeight, rawStageH));
  const overflowY = rawStageH > maxStageHeight;

  const scaledW = safeW * scale;
  const scaledH = safeH * scale;
  const tx = overflowX ? padX : (viewW - scaledW) / 2;
  const ty = overflowY ? padY : (stageHeight - scaledH) / 2;

  return {
    scale,
    fitScale,
    tx,
    ty,
    stageHeight,
    overflowX,
    overflowY,
  };
}

/** 计算全屏灯箱内「适应窗口」的居中变换 */
export function computeFitTransform({
  svgWidth,
  svgHeight,
  viewWidth,
  viewHeight,
  padX = 36,
  padY = 36,
  minFitScale = MIN_SCALE,
  maxFitScale = 1.5,
}) {
  const safeW = Math.max(1, Number(svgWidth) || 1);
  const safeH = Math.max(1, Number(svgHeight) || 1);
  const availW = Math.max(80, viewWidth - padX * 2);
  const availH = Math.max(80, viewHeight - padY * 2);
  const scale = Math.max(
    minFitScale,
    Math.min(maxFitScale, availW / safeW, availH / safeH)
  );
  const tx = (viewWidth - safeW * scale) / 2;
  const ty = (viewHeight - safeH * scale) / 2;
  return { scale, tx, ty };
}

/** 围绕视口内指定坐标 (originX, originY) 进行锚定缩放 */
export function zoomAroundPoint({
  scale,
  tx,
  ty,
  nextScale,
  originX,
  originY,
  minScale = MIN_SCALE,
  maxScale = MAX_SCALE,
}) {
  const curScale = Math.max(minScale, Number(scale) || 1);
  const clamped = Math.max(minScale, Math.min(maxScale, nextScale));
  const ratio = clamped / curScale;
  return {
    scale: clamped,
    tx: originX - (originX - tx) * ratio,
    ty: originY - (originY - ty) * ratio,
  };
}

/** 限制平移边界，避免把图表彻底拖丢出视野 */
export function clampPan({ tx, ty, scale, svgWidth, svgHeight, viewWidth, viewHeight }) {
  const scaledW = svgWidth * scale;
  const scaledH = svgHeight * scale;
  const keepX = Math.min(96, Math.max(36, scaledW * 0.25));
  const keepY = Math.min(96, Math.max(36, scaledH * 0.25));
  const minTx = keepX - scaledW;
  const maxTx = viewWidth - keepX;
  const minTy = keepY - scaledH;
  const maxTy = viewHeight - keepY;
  return {
    tx: Math.max(minTx, Math.min(maxTx, tx)),
    ty: Math.max(minTy, Math.min(maxTy, ty)),
  };
}

/** 标准化 SVG 尺寸属性，解除 Mermaid 默认 `width="100%"` / `max-width` 压缩 */
function normalizeSvgElement(svgEl, width, height) {
  svgEl.removeAttribute('width');
  svgEl.removeAttribute('height');
  svgEl.style.maxWidth = 'none';
  svgEl.style.maxHeight = 'none';
  svgEl.style.width = `${width}px`;
  svgEl.style.height = `${height}px`;
  svgEl.style.display = 'block';
}

/**
 * 克隆 SVG 并给内部所有 id 及引用（url(#...) / href="#..."）加上后缀，
 * 避免全屏灯箱与行内 DOM 同时存在时箭头 marker / clipPath 冲突。
 */
function cloneSvgWithUniqueIds(svgEl, suffix) {
  const clone = svgEl.cloneNode(true);
  const idMap = new Map();
  const collect = (node) => {
    if (node.nodeType !== 1) return;
    const oldId = node.getAttribute('id');
    if (oldId) {
      const nextId = `${oldId}${suffix}`;
      idMap.set(oldId, nextId);
      node.setAttribute('id', nextId);
    }
    for (const child of node.children) collect(child);
  };
  collect(clone);
  if (!idMap.size) return clone;

  const replaceUrl = (val) =>
    val.replace(/url\((['"]?)#([^)'"]+)\1\)/g, (m, q, ref) => {
      const mapped = idMap.get(ref);
      return mapped ? `url(${q}#${mapped}${q})` : m;
    });

  const rewrite = (node) => {
    if (node.nodeType !== 1) return;
    for (const attr of Array.from(node.attributes)) {
      const name = attr.name;
      const val = attr.value;
      if (!val) continue;
      if ((name === 'href' || name === 'xlink:href') && val.startsWith('#')) {
        const mapped = idMap.get(val.slice(1));
        if (mapped) node.setAttribute(name, `#${mapped}`);
      } else if (val.includes('url(')) {
        const next = replaceUrl(val);
        if (next !== val) node.setAttribute(name, next);
      }
    }
    if (node.tagName.toLowerCase() === 'style' && node.textContent) {
      let css = node.textContent;
      for (const [oldId, nextId] of idMap) {
        css = css.replaceAll(`#${oldId}`, `#${nextId}`);
      }
      node.textContent = css;
    }
    for (const child of node.children) rewrite(child);
  };
  rewrite(clone);
  return clone;
}

function makeToolButton({ html, text, title, className = '', onClick }) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `cm-mermaid-btn${className ? ' ' + className : ''}`;
  btn.title = title;
  btn.setAttribute('aria-label', title);
  if (html) btn.innerHTML = html;
  else btn.textContent = text;
  btn.addEventListener('mousedown', (e) => {
    e.preventDefault();
    e.stopPropagation();
  });
  btn.addEventListener('dblclick', (e) => {
    e.preventDefault();
    e.stopPropagation();
  });
  btn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    onClick(e);
  });
  return btn;
}

function formatPercent(scale) {
  return `${Math.round(scale * 100)}%`;
}

let activeMermaidLightbox = null;
let lightboxSeq = 0;

/** 打开 Mermaid 全屏矢量灯箱（滚轮缩放 + 拖拽平移 + 适应窗口/1:1 + Esc 关闭） */
export function openMermaidLightbox(svgEl, { width, height, onEditSource } = {}) {
  if (!svgEl || typeof document === 'undefined') return;
  if (activeMermaidLightbox) activeMermaidLightbox(true);

  const dims =
    width > 0 && height > 0 ? { width, height } : readSvgDimensions(svgEl) || { width: 800, height: 400 };
  const svgW = dims.width;
  const svgH = dims.height;

  const overlay = document.createElement('div');
  overlay.className = 'cm-mermaid-lightbox';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', 'Mermaid 图表全屏预览');

  const panel = document.createElement('div');
  panel.className = 'cm-mermaid-lightbox-panel';

  const stage = document.createElement('div');
  stage.className = 'cm-mermaid-lightbox-stage';

  const canvas = document.createElement('div');
  canvas.className = 'cm-mermaid-canvas';

  const clone = cloneSvgWithUniqueIds(svgEl, `-lb${++lightboxSeq}`);
  normalizeSvgElement(clone, svgW, svgH);
  canvas.appendChild(clone);
  stage.appendChild(canvas);

  const state = { scale: 1, tx: 0, ty: 0, fitScale: 1 };
  let isActualMode = false;
  let dragging = false;
  let dragMoved = false;

  const pctBtn = makeToolButton({
    text: '100%',
    title: '点击适应窗口',
    className: 'is-pct',
    onClick: () => applyFit(),
  });

  const applyTransform = () => {
    canvas.style.transform = `translate3d(${state.tx.toFixed(2)}px, ${state.ty.toFixed(2)}px, 0) scale(${state.scale.toFixed(4)})`;
    pctBtn.textContent = formatPercent(state.scale);
  };

  const getStageSize = () => ({
    w: stage.clientWidth || Math.round(window.innerWidth * 0.9),
    h: stage.clientHeight || Math.round(window.innerHeight * 0.8),
  });

  const applyFit = () => {
    const { w, h } = getStageSize();
    const fit = computeFitTransform({
      svgWidth: svgW,
      svgHeight: svgH,
      viewWidth: w,
      viewHeight: h,
      padX: 40,
      padY: 48,
      maxFitScale: 1.5,
    });
    state.scale = fit.scale;
    state.fitScale = fit.scale;
    state.tx = fit.tx;
    state.ty = fit.ty;
    isActualMode = false;
    applyTransform();
  };

  const applyActual = () => {
    const { w, h } = getStageSize();
    state.scale = 1;
    state.tx = svgW > w - 48 ? 28 : (w - svgW) / 2;
    state.ty = svgH > h - 64 ? 44 : (h - svgH) / 2;
    isActualMode = true;
    applyTransform();
  };

  const zoomAt = (factor, originX, originY) => {
    const { w, h } = getStageSize();
    const cx = originX ?? w / 2;
    const cy = originY ?? h / 2;
    const next = zoomAroundPoint({
      scale: state.scale,
      tx: state.tx,
      ty: state.ty,
      nextScale: state.scale * factor,
      originX: cx,
      originY: cy,
    });
    const clamped = clampPan({
      tx: next.tx,
      ty: next.ty,
      scale: next.scale,
      svgWidth: svgW,
      svgHeight: svgH,
      viewWidth: w,
      viewHeight: h,
    });
    state.scale = next.scale;
    state.tx = clamped.tx;
    state.ty = clamped.ty;
    applyTransform();
  };

  const toolbar = document.createElement('div');
  toolbar.className = 'cm-mermaid-lightbox-toolbar';
  toolbar.append(
    makeToolButton({ html: ICON_MINUS, title: '缩小 (-)', onClick: () => zoomAt(1 / ZOOM_STEP) }),
    pctBtn,
    makeToolButton({ html: ICON_PLUS, title: '放大 (+)', onClick: () => zoomAt(ZOOM_STEP) }),
    makeToolButton({ text: '适应', title: '适应窗口 (0)', className: 'is-text', onClick: applyFit }),
    makeToolButton({ text: '1:1', title: '100% 原始比例 (1)', className: 'is-text', onClick: applyActual })
  );
  if (typeof onEditSource === 'function') {
    const sep = document.createElement('span');
    sep.className = 'cm-mermaid-sep';
    toolbar.append(
      sep,
      makeToolButton({
        html: ICON_CODE,
        title: '编辑 Mermaid 源码',
        onClick: () => {
          close();
          onEditSource();
        },
      })
    );
  }

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'cm-mermaid-lightbox-close';
  closeBtn.setAttribute('aria-label', '关闭全屏预览');
  closeBtn.title = '关闭 (Esc)';
  closeBtn.textContent = '×';

  const hint = document.createElement('div');
  hint.className = 'cm-mermaid-lightbox-hint';
  hint.textContent = '滚轮缩放 · 拖拽平移 · 双击切换 1:1 / 适应 · Esc 关闭';

  let activeMove = null;
  let activeUp = null;
  const stopDrag = () => {
    dragging = false;
    stage.classList.remove('is-dragging');
    if (activeMove) window.removeEventListener('mousemove', activeMove);
    if (activeUp) window.removeEventListener('mouseup', activeUp);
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
    if (activeMermaidLightbox === close) activeMermaidLightbox = null;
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

  const onKey = (ev) => {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      close();
    } else if (ev.key === '+' || ev.key === '=') {
      ev.preventDefault();
      ev.stopPropagation();
      zoomAt(ZOOM_STEP);
    } else if (ev.key === '-') {
      ev.preventDefault();
      ev.stopPropagation();
      zoomAt(1 / ZOOM_STEP);
    } else if (ev.key === '0') {
      ev.preventDefault();
      ev.stopPropagation();
      applyFit();
    } else if (ev.key === '1') {
      ev.preventDefault();
      ev.stopPropagation();
      applyActual();
    }
  };

  const onResize = () => {
    const { w, h } = getStageSize();
    const clamped = clampPan({
      tx: state.tx,
      ty: state.ty,
      scale: state.scale,
      svgWidth: svgW,
      svgHeight: svgH,
      viewWidth: w,
      viewHeight: h,
    });
    state.tx = clamped.tx;
    state.ty = clamped.ty;
    applyTransform();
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
    { passive: false }
  );

  stage.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    dragging = true;
    dragMoved = false;
    const startX = e.clientX;
    const startY = e.clientY;
    const startTx = state.tx;
    const startTy = state.ty;
    stage.classList.add('is-dragging');

    activeMove = (ev) => {
      if (!dragging) return;
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (Math.hypot(dx, dy) > DRAG_THRESHOLD_PX) dragMoved = true;
      const { w, h } = getStageSize();
      const clamped = clampPan({
        tx: startTx + dx,
        ty: startTy + dy,
        scale: state.scale,
        svgWidth: svgW,
        svgHeight: svgH,
        viewWidth: w,
        viewHeight: h,
      });
      state.tx = clamped.tx;
      state.ty = clamped.ty;
      applyTransform();
    };
    activeUp = () => stopDrag();
    window.addEventListener('mousemove', activeMove);
    window.addEventListener('mouseup', activeUp);
  });

  stage.addEventListener('dblclick', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (dragMoved) return;
    if (isActualMode || Math.abs(state.scale - 1) < 0.05) {
      applyFit();
    } else {
      applyActual();
    }
  });

  panel.addEventListener('click', (e) => e.stopPropagation());
  closeBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    close();
  });
  overlay.addEventListener('click', close);

  panel.append(stage, toolbar, closeBtn, hint);
  overlay.appendChild(panel);
  document.body.appendChild(overlay);
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('resize', onResize);

  requestAnimationFrame(() => applyFit());
  activeMermaidLightbox = close;
  return close;
}

/**
 * 将已渲染好的 Mermaid SVG 挂载到行内 `.cm-mermaid` 容器，
 * 启用保底可读缩放、画布拖拽平移、Ctrl+滚轮缩放、悬浮工具栏与全屏灯箱。
 * 返回清理函数，供 WidgetType.destroy 调用。
 */
export function mountInteractiveMermaid(container, svgMarkup, { onEditSource, onLayoutChange } = {}) {
  container.innerHTML = '';
  container.classList.remove('is-broken');
  container.classList.add('is-ready');

  const stage = document.createElement('div');
  stage.className = 'cm-mermaid-stage';

  const canvas = document.createElement('div');
  canvas.className = 'cm-mermaid-canvas';
  canvas.innerHTML = svgMarkup;

  const svgEl = canvas.querySelector('svg');
  if (!svgEl) {
    container.textContent = '图表渲染结果为空';
    return () => {};
  }

  stage.appendChild(canvas);
  container.appendChild(stage);

  const dims = readSvgDimensions(svgEl) || { width: 640, height: 240 };
  const svgW = dims.width;
  const svgH = dims.height;
  normalizeSvgElement(svgEl, svgW, svgH);

  const state = {
    scale: 1,
    fitScale: 1,
    tx: 0,
    ty: 0,
    stageHeight: 200,
    overflowX: false,
    overflowY: false,
    userModified: false,
  };

  let dragging = false;
  let dragMoved = false;
  let activeMove = null;
  let activeUp = null;
  let lastContainerWidth = 0;

  const pctBtn = makeToolButton({
    text: '100%',
    title: '当前缩放比例（点击重置视图）',
    className: 'is-pct',
    onClick: () => resetLayout(true),
  });

  const hint = document.createElement('div');
  hint.className = 'cm-mermaid-hint';
  hint.textContent = '拖拽平移 · Ctrl+滚轮缩放 · 双击编辑';

  const applyTransform = () => {
    canvas.style.transform = `translate3d(${state.tx.toFixed(2)}px, ${state.ty.toFixed(2)}px, 0) scale(${state.scale.toFixed(4)})`;
    pctBtn.textContent = formatPercent(state.scale);
    container.classList.toggle('is-transformed', state.userModified);
  };

  const getViewSize = () => ({
    w: stage.clientWidth || container.clientWidth || 680,
    h: stage.clientHeight || state.stageHeight || 200,
  });

  const resetLayout = (notify = false) => {
    const measuredW = stage.clientWidth || container.clientWidth || 0;
    const cw = measuredW || 680;
    lastContainerWidth = measuredW;
    const layout = computeInitialMermaidLayout({
      svgWidth: svgW,
      svgHeight: svgH,
      containerWidth: cw,
    });
    state.scale = layout.scale;
    state.fitScale = layout.fitScale;
    state.tx = layout.tx;
    state.ty = layout.ty;
    state.stageHeight = layout.stageHeight;
    state.overflowX = layout.overflowX;
    state.overflowY = layout.overflowY;
    state.userModified = false;

    stage.style.height = `${layout.stageHeight}px`;
    container.classList.toggle('is-overflow', layout.overflowX || layout.overflowY);
    applyTransform();
    if (notify && typeof onLayoutChange === 'function') onLayoutChange();
  };

  const fitWidth = () => {
    const { w, h } = getViewSize();
    const fit = computeFitTransform({
      svgWidth: svgW,
      svgHeight: svgH,
      viewWidth: w,
      viewHeight: h,
      padX: 16,
      padY: 14,
      maxFitScale: 1,
    });
    state.scale = fit.scale;
    state.tx = fit.tx;
    state.ty = fit.ty;
    state.userModified = true;
    applyTransform();
  };

  const zoomAt = (factor, originX, originY) => {
    const { w, h } = getViewSize();
    const cx = originX ?? w / 2;
    const cy = originY ?? h / 2;
    const next = zoomAroundPoint({
      scale: state.scale,
      tx: state.tx,
      ty: state.ty,
      nextScale: state.scale * factor,
      originX: cx,
      originY: cy,
    });
    const clamped = clampPan({
      tx: next.tx,
      ty: next.ty,
      scale: next.scale,
      svgWidth: svgW,
      svgHeight: svgH,
      viewWidth: w,
      viewHeight: h,
    });
    state.scale = next.scale;
    state.tx = clamped.tx;
    state.ty = clamped.ty;
    state.userModified = true;
    applyTransform();
  };

  const toolbar = document.createElement('div');
  toolbar.className = 'cm-mermaid-toolbar';
  const sep = document.createElement('span');
  sep.className = 'cm-mermaid-sep';

  toolbar.append(
    makeToolButton({ html: ICON_MINUS, title: '缩小 (Ctrl + 滚轮)', onClick: () => zoomAt(1 / ZOOM_STEP) }),
    pctBtn,
    makeToolButton({ html: ICON_PLUS, title: '放大 (Ctrl + 滚轮)', onClick: () => zoomAt(ZOOM_STEP) }),
    makeToolButton({ html: ICON_FIT, title: '适应画布查看全貌', onClick: fitWidth }),
    sep,
    makeToolButton({
      html: ICON_FULLSCREEN,
      title: '全屏查看（自由滚轮缩放与拖拽）',
      onClick: () => openMermaidLightbox(svgEl, { width: svgW, height: svgH, onEditSource }),
    }),
    makeToolButton({
      html: ICON_CODE,
      title: '编辑 Mermaid 源码（或双击画布）',
      onClick: () => onEditSource?.(),
    })
  );

  container.append(toolbar, hint);

  const stopDrag = () => {
    dragging = false;
    stage.classList.remove('is-dragging');
    if (activeMove) window.removeEventListener('mousemove', activeMove);
    if (activeUp) window.removeEventListener('mouseup', activeUp);
    activeMove = null;
    activeUp = null;
  };

  stage.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    dragging = true;
    dragMoved = false;
    const startX = e.clientX;
    const startY = e.clientY;
    const startTx = state.tx;
    const startTy = state.ty;
    stage.classList.add('is-dragging');

    activeMove = (ev) => {
      if (!dragging) return;
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (Math.hypot(dx, dy) > DRAG_THRESHOLD_PX) dragMoved = true;
      const { w, h } = getViewSize();
      const clamped = clampPan({
        tx: startTx + dx,
        ty: startTy + dy,
        scale: state.scale,
        svgWidth: svgW,
        svgHeight: svgH,
        viewWidth: w,
        viewHeight: h,
      });
      state.tx = clamped.tx;
      state.ty = clamped.ty;
      state.userModified = true;
      applyTransform();
    };
    activeUp = () => stopDrag();
    window.addEventListener('mousemove', activeMove);
    window.addEventListener('mouseup', activeUp);
  });

  stage.addEventListener('dblclick', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (dragMoved) return;
    onEditSource?.();
  });

  stage.addEventListener(
    'wheel',
    (e) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        e.stopPropagation();
        const rect = stage.getBoundingClientRect();
        const ox = e.clientX - rect.left;
        const oy = e.clientY - rect.top;
        const factor = Math.exp(-Math.max(-180, Math.min(180, e.deltaY)) * 0.0022);
        zoomAt(factor, ox, oy);
        return;
      }
      // 触控板双指横向轻扫：当图表横向超出容器时直接平移，不阻断普通纵向滚动文档
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY) && Math.abs(e.deltaX) > 0) {
        const { w, h } = getViewSize();
        if (svgW * state.scale > w + 4) {
          const clamped = clampPan({
            tx: state.tx - e.deltaX,
            ty: state.ty,
            scale: state.scale,
            svgWidth: svgW,
            svgHeight: svgH,
            viewWidth: w,
            viewHeight: h,
          });
          if (Math.abs(clamped.tx - state.tx) > 0.25) {
            e.preventDefault();
            e.stopPropagation();
            state.tx = clamped.tx;
            state.userModified = true;
            applyTransform();
          }
        }
      }
    },
    { passive: false }
  );

  // 初始化尺寸并通知 CodeMirror 更新行高模型
  resetLayout(true);

  let ro = null;
  if (typeof ResizeObserver === 'function') {
    ro = new ResizeObserver(() => {
      const nextW = stage.clientWidth || container.clientWidth;
      if (!nextW || Math.abs(nextW - lastContainerWidth) < 2) return;
      if (!state.userModified) {
        resetLayout(true);
      } else {
        lastContainerWidth = nextW;
        const { w, h } = getViewSize();
        const clamped = clampPan({
          tx: state.tx,
          ty: state.ty,
          scale: state.scale,
          svgWidth: svgW,
          svgHeight: svgH,
          viewWidth: w,
          viewHeight: h,
        });
        state.tx = clamped.tx;
        state.ty = clamped.ty;
        applyTransform();
      }
    });
    ro.observe(container);
  }

  return () => {
    stopDrag();
    if (ro) ro.disconnect();
  };
}
