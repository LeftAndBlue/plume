/**
 * 通用主题预览底部悬浮条：供在线主题库、菜单「主题」页、自定义主题调色器共用。
 * 复用 .tg-preview-dock 既有视觉风格，支持动态文案更新与按来源自动清理。
 */

let activeDock = null; // { el, source, autoHideOnPreviewClear, onDismiss, buttons, swatchEl, dotEl, textEl }
let previewChangeBound = false;

function ensurePreviewChangeListener() {
  if (previewChangeBound || typeof document === 'undefined') return;
  previewChangeBound = true;
  document.addEventListener('theme-preview-change', (e) => {
    if (!activeDock || !activeDock.autoHideOnPreviewClear) return;
    const pv = e?.detail?.preview;
    if (!pv || pv.source !== activeDock.source) {
      const dock = activeDock;
      dock.el.remove();
      activeDock = null;
      dock.onDismiss?.();
    }
  });
}

export function getActivePreviewDockSource() {
  return activeDock ? activeDock.source : null;
}

export function hideThemePreviewDock(source) {
  if (!activeDock) return;
  if (source != null && activeDock.source !== source) return;
  const dock = activeDock;
  dock.el.remove();
  activeDock = null;
}

export function showThemePreviewDock({
  source = 'default',
  swatch = ['#ffffff', '#2563eb'],
  text = '',
  actions = [],
  autoHideOnPreviewClear = false,
  onDismiss = null,
} = {}) {
  if (typeof document === 'undefined') return null;
  ensurePreviewChangeListener();

  if (activeDock) {
    const prev = activeDock;
    prev.el.remove();
    activeDock = null;
    if (prev.source !== source) prev.onDismiss?.();
  }

  const dock = document.createElement('div');
  dock.id = 'theme-preview-dock';
  dock.className = 'tg-preview-dock';
  dock.dataset.source = source;
  dock.setAttribute('role', 'status');
  dock.setAttribute('aria-live', 'polite');

  const swatchEl = document.createElement('span');
  swatchEl.className = 'tg-dock-swatch';
  const dotEl = document.createElement('i');
  swatchEl.appendChild(dotEl);

  const applySwatch = (pair) => {
    const [paper = '#ffffff', accent = '#2563eb'] = Array.isArray(pair) ? pair : [];
    swatchEl.style.background = paper;
    dotEl.style.background = accent;
  };
  applySwatch(swatch);

  const textEl = document.createElement('span');
  textEl.className = 'tg-pv-text';
  textEl.textContent = text;

  const actionsEl = document.createElement('div');
  actionsEl.className = 'tg-pv-actions';

  const buttons = new Map();
  for (const act of actions) {
    if (!act) continue;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `settings-btn${act.primary ? ' is-primary' : ''} tg-btn`;
    btn.textContent = act.label || '';
    btn.addEventListener('click', (e) => act.onClick?.(e, btn, handle));
    actionsEl.appendChild(btn);
    if (act.key) buttons.set(act.key, btn);
  }

  dock.append(swatchEl, textEl, actionsEl);
  document.body.appendChild(dock);

  const handle = {
    el: dock,
    setText(nextText) {
      if (activeDock?.el === dock) textEl.textContent = nextText;
    },
    setSwatch(nextSwatch) {
      if (activeDock?.el === dock) applySwatch(nextSwatch);
    },
    setActionLabel(key, nextLabel) {
      const btn = buttons.get(key);
      if (btn && activeDock?.el === dock) btn.textContent = nextLabel;
    },
    hide() {
      if (activeDock?.el === dock) hideThemePreviewDock(source);
    },
  };

  activeDock = {
    el: dock,
    source,
    autoHideOnPreviewClear: !!autoHideOnPreviewClear,
    onDismiss: typeof onDismiss === 'function' ? onDismiss : null,
  };

  return handle;
}
