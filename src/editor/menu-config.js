/**
 * 菜单栏声明、主题与图片自定义页、以及命令面板条目构造（从 runtime.js 抽离）。
 * 原「设置」弹窗的全部内容已按职责拆分至「文件 / 视图 / 图片 / 主题」四个功能菜单中。
 */
import { ACCEL } from './shortcuts.js';
import { IMAGE_FOLDER_PRESETS } from './extrasText.js';
import { IMAGE_FOLDER_KEY } from './storage-keys.js';
import { loadExportPresets } from './export-presets.js';
import {
  THEMES,
  applyAppearanceCommand,
  applyTheme,
  getAllThemes,
  getAppearance,
  getBuiltinThemeVars,
  getCustomThemes,
  getThemeMeta,
  resetAppearance,
  updateAppearance,
} from './theme.js';
import { colorToHexInput, isColorDark, parseCssColorToRgb } from './custom-theme.js';
import { LOCALES, i18n, t } from '../i18n.js';

const DEFAULT_PICGO_URL = 'http://127.0.0.1:36677';
const openDisclosures = new Set();

const APPEARANCE_PRESETS = [
  {
    id: 'note',
    labelKey: 'preset.note',
    subKey: 'preset.noteSub',
    patch: {
      fontStyle: 'sans',
      fontSize: 16,
      density: 'comfortable',
      lineHeight: 1.75,
      paraEm: 0.85,
      blockPx: 18,
      pageWidth: 'standard',
      contentPct: 72,
      firstLineIndent: false,
    },
  },
  {
    id: 'book',
    labelKey: 'preset.book',
    subKey: 'preset.bookSub',
    patch: {
      fontStyle: 'serif',
      fontSize: 17,
      density: 'loose',
      lineHeight: 1.9,
      paraEm: 1.0,
      blockPx: 22,
      pageWidth: 'narrow',
      contentPct: 58,
      firstLineIndent: true,
    },
  },
  {
    id: 'tech',
    labelKey: 'preset.tech',
    subKey: 'preset.techSub',
    patch: {
      fontStyle: 'theme',
      fontSize: 15,
      density: 'compact',
      lineHeight: 1.65,
      paraEm: 0.7,
      blockPx: 14,
      pageWidth: 'wide',
      contentPct: 84,
      firstLineIndent: false,
    },
  },
];

const MENU_ICONS = {
  file: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>',
  view: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="9" y1="3" x2="9" y2="21"/></svg>',
  image: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>',
  theme: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="13.5" cy="6.5" r=".5" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".5" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".5" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".5" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"/></svg>',
  help: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
};

export function buildPaletteCommands() {
  const base = [
    { category: t('palette.cat.publish'), label: t('palette.copyWechat'), cmd: 'copy-wechat', keywords: 'wechat 公众号 飞书 邮件 富文本 html rich' },
    { category: t('palette.cat.export'), label: t('palette.exportPdf'), cmd: 'export-pdf', accel: ACCEL['export-pdf'], keywords: 'pdf print 导出' },
    { category: t('palette.cat.export'), label: t('palette.exportHtml'), cmd: 'export-html', keywords: 'html export' },
    { category: t('palette.cat.export'), label: t('palette.exportHtmlBare'), cmd: 'export-html-bare', keywords: 'html bare plain 无样式' },
    { category: t('palette.cat.export'), label: t('palette.exportDocx'), cmd: 'export-docx', keywords: 'word docx' },
    { category: t('palette.cat.export'), label: t('palette.exportRtf'), cmd: 'export-rtf', keywords: 'rtf export' },
    { category: t('palette.cat.export'), label: t('palette.exportEpub'), cmd: 'export-epub', keywords: 'epub book export' },
    { category: t('palette.cat.export'), label: t('palette.exportLatex'), cmd: 'export-latex', keywords: 'latex tex export' },
    { category: t('palette.cat.export'), label: t('palette.exportPng'), cmd: 'export-png', keywords: 'png image 长图' },
    { category: t('palette.cat.format'), label: t('palette.formatSpacing'), cmd: 'format-spacing', keywords: 'pangu spacing 空格 盘古' },
    { category: t('palette.cat.format'), label: t('palette.toggleTask'), cmd: 'toggle-task', accel: ACCEL['toggle-task'], keywords: 'task todo check 任务 勾选 待办' },
    { category: t('palette.cat.theme'), label: t('palette.codeWordWrap'), cmd: 'appearance:code-wrap', keywords: 'code wrap 代码 折行 换行' },
    { category: t('palette.cat.theme'), label: t('palette.codeMacDots'), cmd: 'appearance:code-dots', keywords: 'code mac dots traffic lights 代码 圆点 窗口' },
    { category: t('palette.cat.theme'), label: t('palette.codeLigatures'), cmd: 'appearance:code-ligatures', keywords: 'code ligatures font 代码 连字' },
    { category: t('palette.cat.theme'), label: t('palette.pageCard'), cmd: 'appearance:page-card', keywords: 'page card paper centered 纸张 卡片 居中' },
    { category: t('palette.cat.theme'), label: t('palette.imageCaptions'), cmd: 'appearance:img-captions', keywords: 'image caption alt figure 图注 图片 标题' },
    { category: t('palette.cat.export'), label: t('palette.pdfPageNumbers'), cmd: 'appearance:pdf-page-num', keywords: 'pdf page number 页码 打印' },
    { category: t('palette.cat.view'), label: t('palette.viewTags'), cmd: 'view-tags', keywords: 'tags backlinks 标签 反向链接 关联' },
    { category: t('palette.cat.view'), label: t('palette.viewTasks'), cmd: 'view-tasks', keywords: 'tasks todo checklist sidebar 任务 待办 侧栏' },
    { category: t('palette.cat.view'), label: t('palette.taskFocusMode'), cmd: 'task-focus-mode', keywords: 'tasks todo focus view checklist 任务 专注 待办 视图' },
    { category: t('palette.cat.view'), label: t('palette.readMode'), cmd: 'read-mode', keywords: 'read readonly 阅读 只读' },
    { category: t('palette.cat.view'), label: t('palette.focus'), cmd: 'focus', accel: ACCEL.focus, keywords: 'focus 专注' },
    { category: t('palette.cat.view'), label: t('palette.typewriter'), cmd: 'typewriter', accel: ACCEL.typewriter, keywords: 'typewriter 打字机' },
    { category: t('palette.cat.view'), label: t('palette.sourceMode'), cmd: 'source-mode', accel: ACCEL['source-mode'], keywords: 'source 源码' },
    { category: t('palette.cat.view'), label: t('palette.quickBar'), cmd: 'toggle-quick-bar', keywords: 'quickbar floating toolbar 悬浮 快捷 工具栏' },
    { category: t('palette.cat.view'), label: t('palette.zoomIn'), cmd: 'zoom-in', accel: ACCEL['zoom-in'], keywords: 'font zoom 放大 字号' },
    { category: t('palette.cat.view'), label: t('palette.zoomOut'), cmd: 'zoom-out', accel: ACCEL['zoom-out'], keywords: 'font zoom 缩小 字号' },
    { category: t('palette.cat.view'), label: t('palette.zoomReset'), cmd: 'zoom-reset', accel: ACCEL['zoom-reset'], keywords: 'font zoom 重置 字号' },
    { category: t('palette.cat.nav'), label: t('palette.jumpBack'), cmd: 'jump-back', accel: ACCEL['jump-back'], keywords: 'back jump 后退 光标' },
    { category: t('palette.cat.nav'), label: t('palette.jumpForward'), cmd: 'jump-forward', accel: ACCEL['jump-forward'], keywords: 'forward jump 前进 光标' },
    { category: t('palette.cat.outline'), label: t('palette.foldHeading'), cmd: 'fold-heading', accel: ACCEL['fold-heading'], keywords: 'fold 折叠 标题' },
    { category: t('palette.cat.outline'), label: t('palette.unfoldHeading'), cmd: 'unfold-heading', accel: ACCEL['unfold-heading'], keywords: 'unfold 展开 标题' },
    { category: t('palette.cat.outline'), label: t('palette.foldAllHeadings'), cmd: 'fold-all-headings', keywords: 'fold all 全部折叠' },
    { category: t('palette.cat.outline'), label: t('palette.unfoldAllHeadings'), cmd: 'unfold-all-headings', keywords: 'unfold all 全部展开' },
    { category: t('palette.cat.file'), label: t('menu.openFolder'), cmd: 'open-folder', accel: ACCEL['open-folder'], keywords: 'folder workspace 打开文件夹 目录' },
    { category: t('palette.cat.file'), label: t('palette.importPandoc'), cmd: 'import-pandoc', keywords: 'import pandoc docx epub latex tex rst odt rtf html 导入 转换' },
    { category: t('palette.cat.export'), label: t('palette.manageExportPresets'), cmd: 'export-presets', keywords: 'export preset hook pandoc script 预设 钩子 脚本 配置' },
    { category: t('palette.cat.file'), label: t('palette.draftRecovery'), cmd: 'draft-recovery', keywords: 'draft recovery 草稿 恢复' },
    { category: t('palette.cat.file'), label: t('palette.versionHistory'), cmd: 'version-history', accel: ACCEL['version-history'], keywords: 'history version snapshot 历史 版本 快照 备份' },
    { category: t('palette.cat.file'), label: t('palette.cleanUnusedImages'), cmd: 'clean-unused-images', keywords: 'unused orphan image clean 清理 未引用 图片 冗余' },
    { category: t('palette.cat.file'), label: t('palette.searchFiles'), cmd: 'search-files', accel: ACCEL['search-files'], keywords: 'search replace 搜索' },
    { category: t('palette.cat.file'), label: t('settings.export'), cmd: 'export-settings', keywords: 'export backup settings 导出 偏好 设置 备份' },
    { category: t('palette.cat.file'), label: t('settings.import'), cmd: 'import-settings', keywords: 'import backup settings 导入 偏好 设置 备份' },
    { category: t('palette.cat.theme'), label: t('palette.themeStore'), cmd: 'theme-store', keywords: 'theme store 主题' },
    { category: t('palette.cat.theme'), label: t('palette.themeGallery'), cmd: 'theme-gallery', keywords: 'theme gallery market online 在线 主题库 市场' },
    { category: t('palette.cat.theme'), label: t('palette.themeCustomize'), cmd: 'theme-customize', keywords: 'custom theme create new 新建 自定义 主题 调色' },
    { category: t('palette.cat.theme'), label: t('palette.themeUpload'), cmd: 'theme-upload', keywords: 'upload submit publish github theme 上传 发布 分享 主题' },
    { category: t('palette.cat.theme'), label: t('palette.themeImport'), cmd: 'theme-import', keywords: 'import theme css 导入 主题' },
    { category: t('palette.cat.theme'), label: t('palette.themeReload'), cmd: 'theme-reload', keywords: 'reload theme css 重载 刷新 主题' },
    { category: t('palette.cat.theme'), label: t('palette.headingNumbering'), cmd: 'appearance:heading-num', keywords: 'heading number 标题 编号 自动编号' },
    { category: t('palette.cat.help'), label: t('palette.shortcuts'), cmd: 'shortcuts', accel: ACCEL.shortcuts, keywords: 'shortcuts keymap 快捷键' },
    { category: t('palette.cat.help'), label: t('palette.openLogs'), cmd: 'open-logs', keywords: 'logs log error 日志 报错' },
    { category: t('palette.cat.help'), label: t('palette.feedback'), cmd: 'feedback', keywords: 'feedback issue bug github 反馈 建议 报错' },
  ];
  const themeCmds = getAllThemes().map((th) => ({
    category: t('palette.cat.theme'),
    label: t('palette.switchTheme', { name: th.label }),
    cmd: `theme:${th.id}`,
    keywords: `theme 主题 ${th.id} ${th.label}`,
  }));
  const presetCmds = loadExportPresets().map((preset) => ({
    category: t('palette.cat.export'),
    label: t('palette.runExportPreset', { name: preset.name }),
    cmd: `export-preset:${preset.id}`,
    keywords: `export preset pandoc 导出 预设 ${preset.name} ${preset.format} ${preset.ext}`,
  }));
  return [...base, ...presetCmds, ...themeCmds];
}

function addSectionCard(host, title, subtitle) {
  const section = document.createElement('section');
  section.className = 'menu-section';
  if (title) {
    const head = document.createElement('div');
    head.className = 'menu-section-head';
    const h = document.createElement('h3');
    h.className = 'menu-group-label';
    h.textContent = title;
    head.appendChild(h);
    if (subtitle) {
      const sub = document.createElement('span');
      sub.className = 'menu-card-sub';
      sub.textContent = subtitle;
      head.appendChild(sub);
    }
    section.appendChild(head);
  }
  const card = document.createElement('div');
  card.className = 'menu-card';
  section.appendChild(card);
  host.appendChild(section);
  return card;
}

function makeHelpTip(detailText) {
  const tip = document.createElement('span');
  tip.className = 'menu-help-tip';
  tip.tabIndex = 0;
  tip.setAttribute('role', 'button');
  tip.setAttribute('aria-label', t('images.helpAria'));
  tip.textContent = '?';
  const pop = document.createElement('span');
  pop.className = 'menu-help-pop';
  pop.setAttribute('role', 'tooltip');
  pop.textContent = detailText;
  tip.appendChild(pop);
  tip.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
  });
  return tip;
}

function attachHelpTip(row, detailText) {
  const label = row.querySelector('.menu-setting-label, .menu-form-label');
  if (!label || !detailText) return;
  const wrap = document.createElement('span');
  wrap.className = 'menu-form-label-wrap';
  label.replaceWith(wrap);
  wrap.append(label, makeHelpTip(detailText));
}

function makeSettingMeta(label, desc) {
  const meta = document.createElement('span');
  meta.className = 'menu-setting-meta';
  const title = document.createElement('span');
  title.className = 'menu-setting-label';
  title.textContent = label;
  meta.appendChild(title);
  if (desc) {
    const sub = document.createElement('span');
    sub.className = 'menu-setting-desc';
    sub.textContent = desc;
    meta.appendChild(sub);
  }
  return { meta, title };
}

function makeSelectRow(label, options, current, onPick, { desc } = {}) {
  const row = document.createElement('label');
  row.className = 'menu-setting-row';
  const { meta } = makeSettingMeta(label, desc);
  const control = document.createElement('span');
  control.className = 'menu-setting-control';
  const select = document.createElement('select');
  select.className = 'menu-select';
  for (const [value, name] of options) {
    const opt = document.createElement('option');
    opt.value = value;
    opt.textContent = name;
    if (String(value) === String(current)) opt.selected = true;
    select.appendChild(opt);
  }
  select.addEventListener('change', () => onPick(select.value));
  control.appendChild(select);
  row.append(meta, control);
  return { row, select };
}

function makeRangeRow(label, { value, min, max, step, suffix = '', format, desc }, onInput) {
  const row = document.createElement('label');
  row.className = 'menu-setting-row is-range';
  const { meta } = makeSettingMeta(label, desc);
  const control = document.createElement('span');
  control.className = 'menu-setting-control is-range-control';
  const readout = document.createElement('b');
  readout.className = 'menu-range-val';
  const fmt = (v) => (format ? format(v) : `${v}${suffix}`);
  readout.textContent = fmt(value);

  const input = document.createElement('input');
  input.className = 'menu-range';
  input.type = 'range';
  input.min = String(min);
  input.max = String(max);
  input.step = String(step);
  input.value = String(value);
  const syncPct = (v) => {
    const span = max - min;
    const pct = span > 0 ? Math.min(100, Math.max(0, ((Number(v) - min) / span) * 100)) : 0;
    input.style.setProperty('--range-pct', `${pct}%`);
  };
  syncPct(value);
  input.addEventListener('input', () => {
    const num = Number(input.value);
    readout.textContent = fmt(num);
    syncPct(num);
    onInput(num);
  });
  control.append(input, readout);
  row.append(meta, control);
  return { row, input, readout, syncPct };
}

function makeToggleRow(label, checked, onChange, { desc } = {}) {
  const row = document.createElement('label');
  row.className = 'menu-setting-row is-toggle';
  const { meta } = makeSettingMeta(label, desc);
  const control = document.createElement('span');
  control.className = 'menu-setting-control is-toggle-control';
  const wrap = document.createElement('span');
  wrap.className = 'menu-switch';
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = !!checked;
  input.addEventListener('change', () => onChange(input.checked));
  const track = document.createElement('span');
  track.className = 'menu-switch-track';
  wrap.append(input, track);
  control.appendChild(wrap);
  row.append(meta, control);
  return { row, input };
}

function makeTextRow(label, { value, placeholder = '', type = 'text', desc }, onInput) {
  const row = document.createElement('label');
  row.className = 'menu-setting-row';
  const { meta } = makeSettingMeta(label, desc);
  const control = document.createElement('span');
  control.className = 'menu-setting-control';
  const input = document.createElement('input');
  input.className = 'menu-input';
  input.type = type;
  input.value = value ?? '';
  input.placeholder = placeholder;
  input.addEventListener('input', () => onInput(input.value));
  control.appendChild(input);
  row.append(meta, control);
  return { row, input };
}

/**
 * 声明式「⋯」溢出操作菜单：支持动态项、分组标题、分割线、危险项与完整键盘导航。
 */
export function makeActionMenu({ ariaLabel, items, align = 'right' }) {
  const wrap = document.createElement('div');
  wrap.className = 'menu-action-menu';

  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'menu-btn is-ghost is-icon menu-action-trigger';
  trigger.setAttribute('aria-haspopup', 'menu');
  trigger.setAttribute('aria-expanded', 'false');
  if (ariaLabel) {
    trigger.setAttribute('aria-label', ariaLabel);
    trigger.title = ariaLabel;
  }
  trigger.innerHTML =
    '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.75"/><circle cx="12" cy="12" r="1.75"/><circle cx="19" cy="12" r="1.75"/></svg>';

  const popover = document.createElement('div');
  popover.className = 'menu-action-popover' + (align === 'left' ? ' is-align-left' : '');
  popover.setAttribute('role', 'menu');
  popover.hidden = true;

  let isOpen = false;
  let menuButtons = [];

  const closeMenu = ({ restoreFocus = false } = {}) => {
    if (!isOpen) return;
    isOpen = false;
    wrap.classList.remove('is-open');
    popover.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    if (restoreFocus) trigger.focus?.();
  };

  const renderItems = () => {
    popover.replaceChildren();
    menuButtons = [];
    const raw = (typeof items === 'function' ? items() : items) || [];
    const visible = raw.filter((it) => it && !it.hidden);

    // 清理首尾与连续分割线，避免动态隐藏项后出现孤立分割线
    const cleaned = [];
    for (const it of visible) {
      if (it.type === 'sep') {
        if (!cleaned.length || cleaned[cleaned.length - 1].type === 'sep') continue;
      }
      cleaned.push(it);
    }
    while (cleaned.length && cleaned[cleaned.length - 1].type === 'sep') cleaned.pop();

    for (const it of cleaned) {
      if (it.type === 'group') {
        const g = document.createElement('div');
        g.className = 'menu-action-group-label';
        g.setAttribute('role', 'presentation');
        g.textContent = it.label;
        popover.appendChild(g);
        continue;
      }
      if (it.type === 'sep') {
        const sep = document.createElement('div');
        sep.className = 'menu-action-sep';
        sep.setAttribute('role', 'separator');
        popover.appendChild(sep);
        continue;
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'menu-action-item' + (it.danger ? ' is-danger' : '');
      btn.setAttribute('role', 'menuitem');
      btn.textContent = it.label;
      btn.addEventListener('click', () => {
        closeMenu();
        it.onSelect?.();
      });
      menuButtons.push(btn);
      popover.appendChild(btn);
    }
  };

  const openMenu = ({ focusIndex = 0 } = {}) => {
    if (isOpen) return;
    if (typeof document !== 'undefined') {
      document.dispatchEvent(new CustomEvent('menu-theme-dropdown:close'));
      document.dispatchEvent(new CustomEvent('menu-action-menu:close'));
    }
    renderItems();
    isOpen = true;
    wrap.classList.add('is-open');
    popover.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    if (menuButtons.length) {
      const idx = focusIndex < 0 ? menuButtons.length - 1 : Math.min(focusIndex, menuButtons.length - 1);
      menuButtons[idx]?.focus?.();
    }
  };

  trigger.addEventListener('click', (e) => {
    e.stopPropagation();
    if (isOpen) closeMenu();
    else openMenu({ focusIndex: 0 });
  });

  trigger.addEventListener('keydown', (e) => {
    if (isOpen) return;
    if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      openMenu({ focusIndex: 0 });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      openMenu({ focusIndex: -1 });
    }
  });

  wrap.addEventListener('keydown', (e) => {
    if (!isOpen) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeMenu({ restoreFocus: true });
      return;
    }
    if (e.key === 'Tab') {
      closeMenu();
      return;
    }
    if (!menuButtons.length) return;
    const cur = menuButtons.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      const next = cur < 0 ? 0 : (cur + 1) % menuButtons.length;
      menuButtons[next]?.focus?.();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      const prev = cur <= 0 ? menuButtons.length - 1 : cur - 1;
      menuButtons[prev]?.focus?.();
    } else if (e.key === 'Home') {
      e.preventDefault();
      e.stopPropagation();
      menuButtons[0]?.focus?.();
    } else if (e.key === 'End') {
      e.preventDefault();
      e.stopPropagation();
      menuButtons[menuButtons.length - 1]?.focus?.();
    } else if ((e.key === 'Enter' || e.key === ' ') && cur >= 0) {
      e.preventDefault();
      e.stopPropagation();
      menuButtons[cur].click();
    }
  });

  if (typeof document !== 'undefined') {
    const abortCtrl = typeof AbortController === 'function' ? new AbortController() : null;
    const listenerOpts = abortCtrl ? { signal: abortCtrl.signal } : undefined;
    const onOutsideMouseDown = (e) => {
      if (!wrap.isConnected) {
        abortCtrl?.abort();
        return;
      }
      if (isOpen && !wrap.contains(e.target)) closeMenu();
    };
    const onCloseEvent = () => {
      if (!wrap.isConnected) {
        abortCtrl?.abort();
        return;
      }
      if (isOpen) closeMenu({ restoreFocus: true });
    };
    document.addEventListener('mousedown', onOutsideMouseDown, listenerOpts);
    document.addEventListener('menu-action-menu:close', onCloseEvent, listenerOpts);
  }

  wrap.append(trigger, popover);
  return { root: wrap, trigger, popover, open: openMenu, close: closeMenu };
}

function makeDangerFooter({ title, desc, buttonLabel, onClick }) {
  const footer = document.createElement('div');
  footer.className = 'menu-danger-footer';
  const { meta } = makeSettingMeta(title, desc);
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'menu-btn is-danger-ghost';
  btn.textContent = buttonLabel;
  btn.addEventListener('click', onClick);
  footer.append(meta, btn);
  return footer;
}

/**
 * 「主题」菜单页：整合完整的外观主题色卡、排版预设、字体与间距精细调节。
 */
export function renderThemeMenuPage(host, { run, close, refresh, flash }) {
  const prefs = getAppearance();
  const page = document.createElement('div');
  page.className = 'menu-page-stack';

  // 1. 排版预设卡片
  const presetCard = addSectionCard(page, t('menuGroup.presets'));
  const presetGrid = document.createElement('div');
  presetGrid.className = 'menu-preset-grid';
  for (const preset of APPEARANCE_PRESETS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'menu-preset-card';
    const isMatch =
      prefs.fontStyle === preset.patch.fontStyle &&
      Number(prefs.fontSize) === preset.patch.fontSize &&
      prefs.density === preset.patch.density &&
      Boolean(prefs.firstLineIndent) === preset.patch.firstLineIndent;
    if (isMatch) btn.classList.add('is-on');
    const title = document.createElement('b');
    title.textContent = t(preset.labelKey);
    const sub = document.createElement('span');
    sub.textContent = t(preset.subKey);
    btn.append(title, sub);
    btn.addEventListener('click', () => {
      updateAppearance(preset.patch);
      flash?.(`已应用排版预设：${t(preset.labelKey)}`);
      refresh?.();
    });
    presetGrid.appendChild(btn);
  }
  presetCard.appendChild(presetGrid);

  // 2. 主题选择卡片（内置 + 自定义合并为统一分组下拉框）
  const customThemes = getCustomThemes();
  const allThemes = getAllThemes();
  let selectedThemeId = allThemes.some((th) => th.id === prefs.theme) ? prefs.theme : THEMES[0].id;
  const themeSubtitle = customThemes.length
    ? `${THEMES.length} ${t('menuGroup.themesCount')} · ${t('themeMenu.customCount', { n: customThemes.length })}`
    : `${THEMES.length} ${t('menuGroup.themesCount')}`;
  const swatchCard = addSectionCard(page, t('settings.theme'), themeSubtitle);

  const themeBar = document.createElement('div');
  themeBar.className = 'menu-theme-bar';

  const dropdown = document.createElement('div');
  dropdown.className = 'menu-theme-dropdown';

  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'menu-theme-trigger';
  trigger.setAttribute('aria-haspopup', 'listbox');
  trigger.setAttribute('aria-expanded', 'false');
  trigger.setAttribute('aria-label', t('themeMenu.selectAria'));

  const triggerChipHost = document.createElement('span');
  triggerChipHost.className = 'menu-theme-trigger-chip';
  const triggerName = document.createElement('span');
  triggerName.className = 'menu-theme-trigger-name';
  const triggerTag = document.createElement('span');
  triggerTag.className = 'menu-theme-tag';
  triggerTag.hidden = true;
  const triggerChevron = document.createElement('span');
  triggerChevron.className = 'menu-theme-chevron';
  triggerChevron.setAttribute('aria-hidden', 'true');
  triggerChevron.innerHTML =
    '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>';
  trigger.append(triggerChipHost, triggerName, triggerTag, triggerChevron);

  const popover = document.createElement('div');
  popover.className = 'menu-theme-popover';
  popover.setAttribute('role', 'listbox');
  popover.hidden = true;

  const buildThemeChip = (th) => {
    const [paper, accent, ink] = th.swatch || ['#ffffff', '#2563eb', '#222222'];
    const chip = document.createElement('span');
    chip.className = 'menu-theme-chip';
    chip.style.background = paper;
    chip.style.color = ink;
    const dot = document.createElement('i');
    dot.style.background = accent;
    chip.append(dot, document.createTextNode('Aa'));
    return chip;
  };

  let isOpen = false;
  let focusedIdx = -1;
  const optionEntries = [];

  const paintFocused = () => {
    optionEntries.forEach((entry, idx) => {
      entry.row.classList.toggle('is-focused', idx === focusedIdx);
    });
    if (focusedIdx >= 0 && optionEntries[focusedIdx]) {
      optionEntries[focusedIdx].row.scrollIntoView?.({ block: 'nearest' });
    }
  };

  const syncSelectionUi = (id) => {
    selectedThemeId = id;
    const meta = allThemes.find((th) => th.id === id) || THEMES[0];
    triggerChipHost.replaceChildren(buildThemeChip(meta));
    triggerName.textContent = meta.label;
    if (meta.custom) {
      triggerTag.hidden = false;
      triggerTag.textContent = meta.version ? `v${meta.version}` : t('themeStore.customBadge');
    } else {
      triggerTag.hidden = true;
      triggerTag.textContent = '';
    }
    for (const entry of optionEntries) {
      const on = entry.theme.id === meta.id;
      entry.row.classList.toggle('is-on', on);
      entry.main.setAttribute('aria-selected', on ? 'true' : 'false');
      entry.check.textContent = on ? '✓' : '';
    }
  };

  let syncModeBgUi = () => {};

  const closeDropdown = ({ restoreFocus = false } = {}) => {
    if (!isOpen) return;
    isOpen = false;
    focusedIdx = -1;
    dropdown.classList.remove('is-open');
    popover.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    paintFocused();
    if (restoreFocus) trigger.focus();
  };

  const openDropdown = () => {
    if (isOpen) return;
    if (typeof document !== 'undefined') {
      document.dispatchEvent(new CustomEvent('menu-action-menu:close'));
    }
    isOpen = true;
    dropdown.classList.add('is-open');
    popover.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    focusedIdx = Math.max(0, optionEntries.findIndex((it) => it.theme.id === selectedThemeId));
    paintFocused();
  };

  const chooseTheme = (th) => {
    applyTheme(th.id);
    syncSelectionUi(th.id);
    syncModeBgUi();
    closeDropdown({ restoreFocus: true });
  };

  const appendThemeGroup = (label, list, isCustomGroup) => {
    if (!list.length) return;
    const groupLabel = document.createElement('div');
    groupLabel.className = 'menu-theme-group-label';
    groupLabel.textContent = label;
    popover.appendChild(groupLabel);

    for (const th of list) {
      const row = document.createElement('div');
      row.className = 'menu-theme-option';
      row.dataset.themeId = th.id;

      const main = document.createElement('button');
      main.type = 'button';
      main.className = 'menu-theme-option-main';
      main.setAttribute('role', 'option');
      main.setAttribute('aria-selected', 'false');

      const name = document.createElement('span');
      name.className = 'menu-theme-name';
      name.textContent = th.label;

      const check = document.createElement('span');
      check.className = 'menu-theme-check';
      check.setAttribute('aria-hidden', 'true');

      main.append(buildThemeChip(th), name);
      if (isCustomGroup && th.version) {
        const ver = document.createElement('span');
        ver.className = 'menu-theme-tag';
        ver.textContent = `v${th.version}`;
        main.appendChild(ver);
      }
      main.appendChild(check);
      main.addEventListener('click', () => chooseTheme(th));

      row.appendChild(main);

      if (isCustomGroup) {
        const ops = document.createElement('div');
        ops.className = 'menu-theme-option-ops';
        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'menu-custom-op-btn';
        editBtn.textContent = t('themeMenu.edit');
        editBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          closeDropdown();
          close();
          run(`theme-edit:${th.id}`);
        });
        const uploadBtn = document.createElement('button');
        uploadBtn.type = 'button';
        uploadBtn.className = 'menu-custom-op-btn';
        uploadBtn.textContent = t('themeMenu.upload');
        uploadBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          closeDropdown();
          close();
          run(`theme-upload:${th.id}`);
        });
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'menu-custom-op-btn is-danger';
        delBtn.textContent = t('themeMenu.delete');
        delBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          closeDropdown();
          run(`theme-delete:${th.id}`);
        });
        ops.append(editBtn, uploadBtn, delBtn);
        row.appendChild(ops);
      }

      const idx = optionEntries.length;
      row.addEventListener('mouseenter', () => {
        if (!isOpen) return;
        focusedIdx = idx;
        paintFocused();
      });

      optionEntries.push({ theme: th, row, main, check });
      popover.appendChild(row);
    }
  };

  appendThemeGroup(t('themeMenu.builtinGroup'), THEMES, false);
  if (customThemes.length) {
    appendThemeGroup(t('themeMenu.customGroup'), customThemes, true);
  }

  trigger.addEventListener('click', () => {
    if (isOpen) closeDropdown();
    else openDropdown();
  });

  dropdown.addEventListener('keydown', (e) => {
    if (!isOpen) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        openDropdown();
      }
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      if (!optionEntries.length) return;
      const delta = e.key === 'ArrowDown' ? 1 : -1;
      focusedIdx = (focusedIdx + delta + optionEntries.length) % optionEntries.length;
      paintFocused();
    } else if (e.key === 'Enter' || e.key === ' ') {
      if (document.activeElement?.closest('.menu-theme-option-ops')) return;
      if (focusedIdx >= 0 && optionEntries[focusedIdx]) {
        e.preventDefault();
        e.stopPropagation();
        chooseTheme(optionEntries[focusedIdx].theme);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeDropdown({ restoreFocus: true });
    }
  });

  if (typeof document !== 'undefined') {
    const abortCtrl = typeof AbortController === 'function' ? new AbortController() : null;
    const listenerOpts = abortCtrl ? { signal: abortCtrl.signal } : undefined;
    const onOutsideMouseDown = (e) => {
      if (!dropdown.isConnected) {
        abortCtrl?.abort();
        return;
      }
      if (isOpen && !dropdown.contains(e.target)) closeDropdown();
    };
    const onCloseEvent = () => {
      if (!dropdown.isConnected) {
        abortCtrl?.abort();
        return;
      }
      if (isOpen) closeDropdown({ restoreFocus: true });
    };
    document.addEventListener('mousedown', onOutsideMouseDown, listenerOpts);
    document.addEventListener('menu-theme-dropdown:close', onCloseEvent, listenerOpts);
  }

  dropdown.append(trigger, popover);
  syncSelectionUi(selectedThemeId);

  const themeOps = document.createElement('div');
  themeOps.className = 'menu-theme-bar-ops';

  const galleryBtn = document.createElement('button');
  galleryBtn.type = 'button';
  galleryBtn.className = 'menu-btn is-primary';
  galleryBtn.textContent = t('themeMenu.onlineGallery');
  galleryBtn.addEventListener('click', () => {
    close();
    run('theme-gallery');
  });

  const newCustomBtn = document.createElement('button');
  newCustomBtn.type = 'button';
  newCustomBtn.className = 'menu-btn is-secondary';
  newCustomBtn.textContent = `+ ${t('themeMenu.newCustom')}`;
  newCustomBtn.addEventListener('click', () => {
    close();
    run('theme-customize');
  });

  const themeActionMenu = makeActionMenu({
    ariaLabel: t('themeMenu.moreActions'),
    align: 'right',
    items: () => {
      const curMeta = allThemes.find((th) => th.id === selectedThemeId);
      const list = [];
      if (curMeta?.custom) {
        list.push(
          { type: 'group', label: t('themeMenu.currentCustomGroup') },
          {
            label: t('themeMenu.edit'),
            onSelect: () => {
              closeDropdown();
              close();
              run(`theme-edit:${selectedThemeId}`);
            },
          },
          {
            label: t('themeMenu.upload'),
            onSelect: () => {
              closeDropdown();
              close();
              run(`theme-upload:${selectedThemeId}`);
            },
          },
          {
            label: t('themeMenu.delete'),
            danger: true,
            onSelect: () => {
              closeDropdown();
              run(`theme-delete:${selectedThemeId}`);
            },
          },
          { type: 'sep' },
        );
      }
      list.push(
        { type: 'group', label: t('themeMenu.manageGroup') },
        {
          label: t('themeMenu.importCss'),
          onSelect: () => {
            close();
            run('theme-import');
          },
        },
        {
          label: t('themeMenu.exportCss'),
          onSelect: () => {
            run(`theme-export:${getAppearance().theme}`);
          },
        },
        {
          label: t('themeMenu.themeFolder'),
          onSelect: () => {
            close();
            run('theme-folder');
          },
        },
        {
          label: t('themeMenu.reloadCss'),
          onSelect: () => {
            run('theme-reload');
          },
        },
      );
      return list;
    },
  });

  themeOps.append(galleryBtn, newCustomBtn, themeActionMenu.root);
  themeBar.append(dropdown, themeOps);
  swatchCard.appendChild(themeBar);

  if (!customThemes.length) {
    const emptyNote = document.createElement('p');
    emptyNote.className = 'menu-card-note';
    emptyNote.textContent = t('themeMenu.customEmpty');
    swatchCard.appendChild(emptyNote);
  }

  // 3. 基础排版卡片（首屏仅保留日常高频核心项，单列设置行）
  const typoCard = addSectionCard(page, t('menuGroup.typography'));
  const typoList = document.createElement('div');
  typoList.className = 'menu-setting-list';

  const densityRow = makeSelectRow(
    t('settings.density'),
    [
      ['compact', t('settings.density.compact')],
      ['comfortable', t('settings.density.comfortable')],
      ['loose', t('settings.density.loose')],
    ],
    prefs.density,
    (v) => {
      applyAppearanceCommand('density:' + v);
      refresh?.();
    },
  );
  const fontStyleRow = makeSelectRow(
    t('settings.fontStyle'),
    [
      ['theme', t('settings.fontStyle.theme')],
      ['sans', t('settings.fontStyle.sans')],
      ['serif', t('settings.fontStyle.serif')],
      ['custom', t('settings.fontStyle.custom')],
    ],
    prefs.fontStyle,
    (v) => updateAppearance({ fontStyle: v }),
  );
  const fontFamilyRow = makeTextRow(
    t('settings.fontFamily'),
    { value: prefs.fontFamily || '', placeholder: t('settings.fontFamilyPh') },
    (v) => {
      const trimmed = String(v || '').trim();
      const cur = getAppearance().fontStyle;
      const nextStyle = trimmed ? 'custom' : cur === 'custom' ? 'theme' : cur;
      updateAppearance({ fontFamily: v, fontStyle: nextStyle });
      fontStyleRow.select.value = nextStyle;
    },
  );
  const fontSizeRow = makeRangeRow(
    t('settings.fontSize'),
    { value: prefs.fontSize, min: 12, max: 28, step: 1, suffix: 'px' },
    (v) => updateAppearance({ fontSize: v }),
  );
  let pageFullRow = null;
  const contentWidthRow = makeRangeRow(
    t('settings.contentPx'),
    {
      value: prefs.pageWidth === 'full' ? 100 : (prefs.contentPct || 72),
      min: 40,
      max: 100,
      step: 2,
      suffix: '%',
    },
    (v) => {
      const isFull = v >= 100;
      if (pageFullRow) pageFullRow.input.checked = isFull;
      updateAppearance({
        contentPct: isFull ? (getAppearance().contentPct || 72) : v,
        pageWidth: isFull ? 'full' : 'custom',
      });
    },
  );
  pageFullRow = makeToggleRow(t('settings.pageFull'), prefs.pageWidth === 'full', (checked) => {
    const savedPct = getAppearance().contentPct || 72;
    const displayVal = checked ? 100 : savedPct;
    contentWidthRow.input.value = String(displayVal);
    contentWidthRow.readout.textContent = `${displayVal}%`;
    contentWidthRow.syncPct(displayVal);
    updateAppearance({ pageWidth: checked ? 'full' : 'custom', contentPct: savedPct });
  });

  typoList.append(
    densityRow.row,
    fontStyleRow.row,
    fontFamilyRow.row,
    fontSizeRow.row,
    contentWidthRow.row,
    pageFullRow.row,
  );
  typoCard.appendChild(typoList);

  // 4. 渐进式披露：高级排版与外观（默认折叠，刷新页内保持展开态）
  const advDisclosure = document.createElement('details');
  advDisclosure.className = 'menu-disclosure';
  advDisclosure.open = openDisclosures.has('theme-advanced');
  advDisclosure.addEventListener('toggle', () => {
    if (advDisclosure.open) openDisclosures.add('theme-advanced');
    else openDisclosures.delete('theme-advanced');
  });

  const advSummary = document.createElement('summary');
  advSummary.className = 'menu-disclosure-summary';
  const advMeta = document.createElement('span');
  advMeta.className = 'menu-disclosure-meta';
  const advTitle = document.createElement('span');
  advTitle.className = 'menu-disclosure-title';
  advTitle.textContent = t('themeMenu.advancedTitle');
  const advHint = document.createElement('span');
  advHint.className = 'menu-disclosure-hint';
  advHint.textContent = t('themeMenu.advancedHint');
  advMeta.append(advTitle, advHint);
  const advChevron = document.createElement('span');
  advChevron.className = 'menu-disclosure-chevron';
  advChevron.setAttribute('aria-hidden', 'true');
  advChevron.innerHTML =
    '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>';
  advSummary.append(advMeta, advChevron);

  const advBody = document.createElement('div');
  advBody.className = 'menu-disclosure-body';

  const makeDisclosureGroup = (title, subtitleEl = null) => {
    const group = document.createElement('div');
    group.className = 'menu-disclosure-group';
    const head = document.createElement('div');
    head.className = 'menu-disclosure-group-head';
    const h = document.createElement('h4');
    h.className = 'menu-disclosure-group-title';
    h.textContent = title;
    head.appendChild(h);
    if (subtitleEl) head.appendChild(subtitleEl);
    group.appendChild(head);
    advBody.appendChild(group);
    return group;
  };

  // 4a. 元素与纸面风格
  const styleGroup = makeDisclosureGroup(t('menuGroup.elementStyles'));
  const styleList = document.createElement('div');
  styleList.className = 'menu-setting-list';

  const headingStyleRow = makeSelectRow(
    t('settings.headingStyle'),
    [
      ['default', t('settings.headingStyle.default')],
      ['underline', t('settings.headingStyle.underline')],
      ['bar', t('settings.headingStyle.bar')],
      ['pill', t('settings.headingStyle.pill')],
      ['editorial', t('settings.headingStyle.editorial')],
    ],
    prefs.headingStyle || 'default',
    (v) => updateAppearance({ headingStyle: v }),
  );
  const tableStyleRow = makeSelectRow(
    t('settings.tableStyle'),
    [
      ['default', t('settings.tableStyle.default')],
      ['minimal', t('settings.tableStyle.minimal')],
      ['academic', t('settings.tableStyle.academic')],
    ],
    prefs.tableStyle || 'default',
    (v) => updateAppearance({ tableStyle: v }),
  );
  const hrStyleRow = makeSelectRow(
    t('settings.hrStyle'),
    [
      ['default', t('settings.hrStyle.default')],
      ['gradient', t('settings.hrStyle.gradient')],
      ['dots', t('settings.hrStyle.dots')],
    ],
    prefs.hrStyle || 'default',
    (v) => updateAppearance({ hrStyle: v }),
  );
  const pageCardRow = makeToggleRow(t('settings.pageCard'), !!prefs.pageCard, (checked) =>
    updateAppearance({ pageCard: checked }),
  );
  const codeDotsRow = makeToggleRow(t('settings.codeMacDots'), !!prefs.codeMacDots, (checked) =>
    updateAppearance({ codeMacDots: checked }),
  );
  const codeLigaturesRow = makeToggleRow(t('settings.codeLigatures'), prefs.codeLigatures !== false, (checked) =>
    updateAppearance({ codeLigatures: checked }),
  );
  const imageCaptionsRow = makeToggleRow(t('settings.imageCaptions'), prefs.imageCaptions !== false, (checked) =>
    updateAppearance({ imageCaptions: checked }),
  );

  styleList.append(
    headingStyleRow.row,
    tableStyleRow.row,
    hrStyleRow.row,
    pageCardRow.row,
    codeDotsRow.row,
    codeLigaturesRow.row,
    imageCaptionsRow.row,
  );
  styleGroup.appendChild(styleList);

  // 4b. 行距与细节
  const spacingGroup = makeDisclosureGroup(t('menuGroup.spacing'));
  const spacingList = document.createElement('div');
  spacingList.className = 'menu-setting-list';

  const codePxRow = makeRangeRow(
    t('settings.codePx'),
    {
      value: prefs.codePx || 0,
      min: 0,
      max: 22,
      step: 1,
      format: (v) => (v === 0 ? t('menuGroup.followBody') : `${v}px`),
    },
    (v) => updateAppearance({ codePx: v }),
  );
  const lineHeightRow = makeRangeRow(
    t('settings.lineHeight'),
    { value: prefs.lineHeight, min: 1.4, max: 2.2, step: 0.05 },
    (v) => updateAppearance({ lineHeight: v }),
  );
  const paraEmRow = makeRangeRow(
    t('settings.paraEm'),
    { value: prefs.paraEm, min: 0, max: 2, step: 0.05, suffix: 'em' },
    (v) => updateAppearance({ paraEm: v }),
  );
  const blockPxRow = makeRangeRow(
    t('settings.blockPx'),
    { value: prefs.blockPx, min: 0, max: 32, step: 1, suffix: 'px' },
    (v) => updateAppearance({ blockPx: v }),
  );
  const indentRow = makeToggleRow(t('settings.firstLineIndent'), prefs.firstLineIndent, (checked) =>
    updateAppearance({ firstLineIndent: checked }),
  );
  const codeLnRow = makeToggleRow(t('settings.codeLineNumbers'), prefs.codeLineNumbers, (checked) =>
    updateAppearance({ codeLineNumbers: checked }),
  );
  const codeWrapRow = makeToggleRow(t('settings.codeWordWrap'), prefs.codeWordWrap !== false, (checked) =>
    updateAppearance({ codeWordWrap: checked }),
  );
  const headingNumRow = makeToggleRow(t('settings.headingNumbering'), prefs.headingNumbering, (checked) =>
    updateAppearance({ headingNumbering: checked }),
  );
  const pdfPageNumRow = makeToggleRow(t('settings.pdfPageNumbers'), !!prefs.pdfPageNumbers, (checked) =>
    updateAppearance({ pdfPageNumbers: checked }),
  );

  spacingList.append(
    codePxRow.row,
    lineHeightRow.row,
    paraEmRow.row,
    blockPxRow.row,
    indentRow.row,
    codeLnRow.row,
    codeWrapRow.row,
    headingNumRow.row,
    pdfPageNumRow.row,
  );
  spacingGroup.appendChild(spacingList);

  // 4c. 模式背景区分（按当前主题明暗分槽）
  const modeBgSubEl = document.createElement('span');
  modeBgSubEl.className = 'menu-card-sub';
  const modeBgGroup = makeDisclosureGroup(t('themeMenu.modeBgTitle'), modeBgSubEl);
  const modeBgGrid = document.createElement('div');
  modeBgGrid.className = 'menu-mode-bg-grid';

  const LIGHT_BG_PRESETS = ['#f4f6f9', '#f7f3eb', '#eef5f0', '#f5f2f7'];
  const DARK_BG_PRESETS = ['#141820', '#1c1917', '#141e1b', '#1b1824'];

  const getCurrentThemeInfo = () => {
    const ap = getAppearance();
    const meta = getThemeMeta(ap.theme) || THEMES[0];
    const mode = meta.dark ? 'dark' : 'light';
    const baseVars = meta.custom
      ? { ...getBuiltinThemeVars(meta.base || (meta.dark ? 'night' : 'white')), ...(meta.tokens || {}) }
      : getBuiltinThemeVars(meta.id);
    return { ap, meta, mode, dark: !!meta.dark, baseVars };
  };

  const buildModeBgItem = (slotKey, labelText) => {
    const item = document.createElement('div');
    item.className = 'menu-mode-bg-item';
    const head = document.createElement('div');
    head.className = 'menu-mode-bg-head';
    const label = document.createElement('span');
    label.className = 'menu-mode-bg-label';
    label.textContent = labelText;
    head.appendChild(label);

    const controls = document.createElement('div');
    controls.className = 'menu-mode-bg-controls';
    const picker = document.createElement('input');
    picker.type = 'color';
    picker.className = 'menu-mode-bg-picker';
    picker.setAttribute('aria-label', labelText);
    const hexInput = document.createElement('input');
    hexInput.type = 'text';
    hexInput.className = 'menu-mode-bg-hex';
    hexInput.spellcheck = false;
    hexInput.placeholder = t('themeMenu.followTheme');
    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'menu-mode-bg-reset';
    resetBtn.textContent = t('themeMenu.resetBg');
    controls.append(picker, hexInput, resetBtn);

    const presetsWrap = document.createElement('div');
    presetsWrap.className = 'menu-mode-bg-presets';
    const warnEl = document.createElement('p');
    warnEl.className = 'menu-mode-bg-warn';
    warnEl.hidden = true;
    warnEl.textContent = t('themeMenu.contrastWarn');

    const applySlotColor = (rawVal) => {
      const { mode } = getCurrentThemeInfo();
      const val = String(rawVal || '').trim();
      if (val && !parseCssColorToRgb(val)) return;
      updateAppearance({ modeBg: { [mode]: { [slotKey]: val } } });
      syncModeBgUi();
    };

    picker.addEventListener('input', () => applySlotColor(picker.value));
    hexInput.addEventListener('input', () => {
      const trimmed = hexInput.value.trim();
      if (!trimmed) {
        const { mode } = getCurrentThemeInfo();
        updateAppearance({ modeBg: { [mode]: { [slotKey]: '' } } });
        syncWarnAndDots();
        return;
      }
      if (parseCssColorToRgb(trimmed)) {
        applySlotColor(trimmed);
      }
    });
    resetBtn.addEventListener('click', () => applySlotColor(''));

    const syncWarnAndDots = () => {
      const { ap, mode, dark, baseVars } = getCurrentThemeInfo();
      const currentVal = ap.modeBg?.[mode]?.[slotKey] || '';
      const fallbackBg =
        slotKey === 'source'
          ? baseVars['--source-bg'] || baseVars['--bg'] || (dark ? '#1c2028' : '#ffffff')
          : baseVars['--bg'] || (dark ? '#1c2028' : '#ffffff');
      picker.value = colorToHexInput(currentVal || fallbackBg, dark ? '#1c2028' : '#ffffff');
      resetBtn.disabled = !currentVal;
      const presets = dark ? DARK_BG_PRESETS : LIGHT_BG_PRESETS;
      presetsWrap.replaceChildren();
      for (const color of presets) {
        const dot = document.createElement('button');
        dot.type = 'button';
        dot.className = 'menu-mode-bg-dot' + (currentVal.toLowerCase() === color.toLowerCase() ? ' is-on' : '');
        dot.style.background = color;
        dot.title = color;
        dot.setAttribute('aria-label', color);
        dot.addEventListener('click', () => applySlotColor(color));
        presetsWrap.appendChild(dot);
      }
      warnEl.hidden = !currentVal || isColorDark(currentVal) === dark;
    };

    const sync = () => {
      const { ap, mode } = getCurrentThemeInfo();
      const currentVal = ap.modeBg?.[mode]?.[slotKey] || '';
      if (document.activeElement !== hexInput) hexInput.value = currentVal;
      syncWarnAndDots();
    };

    item.append(head, controls, presetsWrap, warnEl);
    return { item, sync };
  };

  const viewBgCtl = buildModeBgItem('view', t('themeMenu.viewBgLabel'));
  const sourceBgCtl = buildModeBgItem('source', t('themeMenu.sourceBgLabel'));
  modeBgGrid.append(viewBgCtl.item, sourceBgCtl.item);
  modeBgGroup.appendChild(modeBgGrid);

  syncModeBgUi = () => {
    const { dark } = getCurrentThemeInfo();
    modeBgSubEl.textContent = dark ? t('themeMenu.modeBgDarkSub') : t('themeMenu.modeBgLightSub');
    viewBgCtl.sync();
    sourceBgCtl.sync();
  };

  syncModeBgUi();

  advDisclosure.append(advSummary, advBody);
  page.appendChild(advDisclosure);

  // 5. 底部隔离危险操作区
  page.appendChild(
    makeDangerFooter({
      title: t('settings.resetAppearance'),
      desc: t('themeMenu.resetDesc'),
      buttonLabel: t('themeMenu.resetBtn'),
      onClick: () => {
        resetAppearance();
        flash?.(t('settings.appearanceReset'));
        refresh?.();
      },
    }),
  );

  host.appendChild(page);
}

/**
 * 「图片」菜单页：整合图片插入、本地归集目录配置与 PicGo / EasyImage 图床管理。
 */
export function renderImageMenuPage(host, { run, close, getImageOps, flash }) {
  const ops = getImageOps?.();
  const page = document.createElement('div');
  page.className = 'menu-page-stack';

  // 1. 常用操作卡片（1 Primary + 1 Secondary + ⋯ 溢出菜单；危险清理隔离到底部）
  const actionCard = addSectionCard(page, t('menuGroup.imageActions'));
  const actionRow = document.createElement('div');
  actionRow.className = 'menu-action-bar';

  const insertBtn = document.createElement('button');
  insertBtn.type = 'button';
  insertBtn.className = 'menu-btn is-primary';
  insertBtn.textContent = t('menu.insertImage');
  insertBtn.addEventListener('click', () => {
    close();
    run('image');
  });

  const collectBtn = document.createElement('button');
  collectBtn.type = 'button';
  collectBtn.className = 'menu-btn is-secondary';
  collectBtn.textContent = t('settings.collectImages');
  collectBtn.addEventListener('click', () => {
    close();
    ops?.collectDocumentImages?.().catch((err) => flash?.('整理图片失败：' + (err?.message || err)));
  });

  const imageActionMenu = makeActionMenu({
    ariaLabel: t('images.moreActions'),
    align: 'left',
    items: [
      {
        label: t('menu.uploadImages'),
        onSelect: () => {
          close();
          run('upload-document-images');
        },
      },
    ],
  });

  actionRow.append(insertBtn, collectBtn, imageActionMenu.root);
  actionCard.appendChild(actionRow);

  // 2. 本地图片目录卡片
  const localCard = addSectionCard(page, t('settings.images'));
  const localList = document.createElement('div');
  localList.className = 'menu-setting-list';
  const rawTpl = ops?.rawImageFolderTemplate?.() || ops?.currentImageFolder?.() || '${filename}.assets';
  const preview = document.createElement('p');
  preview.className = 'menu-card-note menu-note-inline';
  const previewText = document.createElement('span');
  preview.append(previewText, makeHelpTip(t('settings.imageNote')));
  const updatePreview = () => {
    const cur = ops?.currentImageFolder?.() || 'assets';
    previewText.textContent = `${t('images.localShort')} ${cur}/`;
  };
  const presetBtns = [];
  const syncPresetActive = (val) => {
    const trimmed = String(val || '').trim();
    for (const btn of presetBtns) {
      btn.classList.toggle('is-active', btn.dataset.preset === trimmed);
    }
  };
  const applyFolderTemplate = (v) => {
    const next = String(v || '').trim() || '${filename}.assets';
    try {
      localStorage.setItem(IMAGE_FOLDER_KEY, next);
    } catch {
      /* ignore */
    }
    updatePreview();
    syncPresetActive(next);
  };
  const folderRow = makeTextRow(
    t('settings.imageFolder'),
    { value: rawTpl, placeholder: t('settings.imageFolderPh') },
    applyFolderTemplate,
  );
  const presetRow = document.createElement('div');
  presetRow.className = 'menu-preset-row';
  const presetLabel = document.createElement('span');
  presetLabel.className = 'menu-preset-label';
  presetLabel.textContent = t('settings.imagePresets');
  presetRow.appendChild(presetLabel);
  for (const preset of IMAGE_FOLDER_PRESETS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'menu-preset-btn';
    btn.dataset.preset = preset;
    btn.textContent = preset;
    btn.addEventListener('click', () => {
      folderRow.input.value = preset;
      applyFolderTemplate(preset);
    });
    presetBtns.push(btn);
    presetRow.appendChild(btn);
  }
  syncPresetActive(rawTpl);
  updatePreview();
  localList.appendChild(folderRow.row);
  localCard.append(localList, presetRow, preview);

  // 3. 图床与自动上传卡片
  const hostCard = addSectionCard(page, t('images.providerGroup'));
  const hostList = document.createElement('div');
  hostList.className = 'menu-setting-list';
  const modeRow = makeSelectRow(
    t('settings.imageUploadMode'),
    [
      ['off', t('settings.imageUpload.off')],
      ['upload', t('settings.imageUpload.upload')],
      ['ask', t('settings.imageUpload.ask')],
    ],
    ops?.imageUploadMode?.() || 'off',
    (v) => ops?.saveImageSetting?.('imageUploadMode', v),
  );
  attachHelpTip(modeRow.row, t('images.modeNote'));

  const providerBox = document.createElement('div');
  providerBox.className = 'menu-provider-fields';
  const picgoWrap = document.createElement('div');
  const picgoRow = makeTextRow(
    t('settings.picgoUrl'),
    { value: ops?.picgoUrl?.() || '', placeholder: DEFAULT_PICGO_URL },
    (v) => ops?.saveImageSetting?.('picgoUrl', v),
  );
  attachHelpTip(picgoRow.row, t('images.picgoNote'));
  picgoWrap.append(picgoRow.row);

  const easyWrap = document.createElement('div');
  const easyUrlRow = makeTextRow(
    t('settings.easyimageUrl'),
    { value: ops?.easyimageUrl?.() || '', placeholder: 'https://img.example.com' },
    (v) => ops?.saveImageSetting?.('easyimageUrl', v),
  );
  attachHelpTip(easyUrlRow.row, t('images.easyimageNote'));
  const easyTokenRow = makeTextRow(
    t('settings.easyimageToken'),
    { value: ops?.easyimageToken?.() || '', placeholder: t('settings.easyimageTokenPh'), type: 'password' },
    (v) => ops?.saveImageSetting?.('easyimageToken', v),
  );
  easyWrap.append(easyUrlRow.row, easyTokenRow.row);

  const hostShortNote = document.createElement('p');
  hostShortNote.className = 'menu-card-note';
  hostShortNote.textContent = t('images.hostShort');

  const testState = document.createElement('span');
  testState.className = 'menu-test-state';

  const paintProvider = (active) => {
    picgoWrap.hidden = active !== 'picgo';
    easyWrap.hidden = active !== 'easyimage';
    testState.textContent = '';
    testState.className = 'menu-test-state';
  };
  const currentProvider = ops?.imageUploadProvider?.() || 'picgo';
  const providerRow = makeSelectRow(
    t('settings.uploadProvider'),
    [
      ['picgo', 'PicGo（本机应用）'],
      ['easyimage', 'EasyImage（自部署）'],
    ],
    currentProvider,
    (v) => {
      ops?.saveImageSetting?.('uploadProvider', v);
      paintProvider(v);
    },
  );
  paintProvider(currentProvider);
  providerBox.append(picgoWrap, easyWrap);

  const testRow = document.createElement('div');
  testRow.className = 'menu-form-actions';
  const testBtn = document.createElement('button');
  testBtn.type = 'button';
  testBtn.className = 'menu-btn is-secondary';
  testBtn.textContent = t('settings.picgoTest');
  testBtn.addEventListener('click', async () => {
    const label = testBtn.textContent;
    testBtn.disabled = true;
    testBtn.textContent = t('images.testing');
    testState.textContent = '';
    testState.className = 'menu-test-state';
    try {
      const ok = await ops?.probeImageHost?.();
      testState.textContent =
        ok === null || ok === undefined ? t('images.unsupported') : ok ? t('settings.picgoOk') : t('settings.picgoFail');
      if (ok !== null && ok !== undefined) testState.classList.add(ok ? 'is-ok' : 'is-bad');
    } finally {
      testBtn.disabled = false;
      testBtn.textContent = label;
    }
  });
  testRow.append(testBtn, testState);

  hostList.append(modeRow.row, providerRow.row, providerBox);
  hostCard.append(hostList, hostShortNote, testRow);

  // 4. 底部隔离危险操作区
  page.appendChild(
    makeDangerFooter({
      title: t('menu.cleanUnusedImages'),
      desc: t('images.cleanDesc'),
      buttonLabel: t('menu.cleanUnusedImages'),
      onClick: () => {
        close();
        run('clean-unused-images');
      },
    }),
  );

  host.appendChild(page);
}

export function createMenus({
  readRecent,
  sidebarVisible,
  sideView,
  shell,
  isSourceMode,
  state,
  getImageOps,
  flash,
}) {
  return [
    {
      id: 'file',
      icon: MENU_ICONS.file,
      get label() { return t('menu.file'); },
      mnemonic: 'F',
      items: () => {
        const recent = readRecent().map((p, i) => ({
          label: p.split(/[\\/]/).pop(),
          cmd: 'recent:' + i,
        }));
        return [
          { type: 'group', label: t('menuGroup.document') },
          { label: t('menu.new'), cmd: 'new', accel: ACCEL.new },
          { label: t('menu.open'), cmd: 'open', accel: ACCEL.open },
          { label: t('menu.importPandoc'), cmd: 'import-pandoc' },
          { label: t('menu.openFolder'), cmd: 'open-folder', accel: ACCEL['open-folder'] },
          { label: t('menu.quickOpen'), cmd: 'quick-open', accel: ACCEL['quick-open'] },
          { type: 'sep' },
          { label: t('menu.save'), cmd: 'save', accel: ACCEL.save },
          { label: t('menu.saveAs'), cmd: 'save-as', accel: ACCEL['save-as'] },
          { label: t('menu.draftRecovery'), cmd: 'draft-recovery' },
          { label: t('menu.versionHistory'), cmd: 'version-history', accel: ACCEL['version-history'] },
          ...(recent.length
            ? [
                { type: 'group', label: t('menuGroup.recent') },
                ...recent,
                { type: 'sep' },
                { label: t('settings.clearRecent'), cmd: 'clear-recent' },
              ]
            : []),
          { type: 'group', label: t('menuGroup.exportBackup') },
          {
            label: t('menu.export'),
            submenu: () => [
              { type: 'group', label: t('palette.cat.publish') },
              { label: t('menu.copyWechat'), cmd: 'copy-wechat' },
              { type: 'group', label: t('palette.cat.export') },
              { label: t('menu.exportPdf'), cmd: 'export-pdf', accel: ACCEL['export-pdf'] },
              { label: t('menu.exportPng'), cmd: 'export-png' },
              { label: t('menu.exportHtml'), cmd: 'export-html' },
              { label: t('menu.exportHtmlBare'), cmd: 'export-html-bare' },
              { label: t('menu.exportDocx'), cmd: 'export-docx' },
              { label: t('menu.exportRtf'), cmd: 'export-rtf' },
              { label: t('menu.exportEpub'), cmd: 'export-epub' },
              { label: t('menu.exportLatex'), cmd: 'export-latex' },
              { type: 'group', label: t('settings.exportTemplate') },
              {
                label: t('settings.exportTemplate.doc'),
                cmd: 'export-template:doc',
                radio: true,
                checked: () => (getAppearance().exportTemplate || 'doc') === 'doc',
              },
              {
                label: t('settings.exportTemplate.book'),
                cmd: 'export-template:book',
                radio: true,
                checked: () => getAppearance().exportTemplate === 'book',
              },
              {
                label: t('settings.exportTemplate.paper'),
                cmd: 'export-template:paper',
                radio: true,
                checked: () => getAppearance().exportTemplate === 'paper',
              },
              ...(loadExportPresets().length
                ? [
                    { type: 'group', label: t('menuGroup.customExportPresets') },
                    ...loadExportPresets().map((preset) => ({
                      label: preset.name,
                      cmd: `export-preset:${preset.id}`,
                    })),
                  ]
                : []),
              { type: 'sep' },
              { label: t('menu.manageExportPresets'), cmd: 'export-presets' },
            ],
          },
          { label: t('settings.export'), cmd: 'export-settings' },
          { label: t('settings.import'), cmd: 'import-settings' },
          { type: 'sep' },
          { label: t('menu.closeWindow'), cmd: 'close-window' },
        ];
      },
    },
    {
      id: 'view',
      icon: MENU_ICONS.view,
      get label() { return t('menu.view'); },
      mnemonic: 'V',
      items: () => [
        { type: 'group', label: t('menuGroup.panels') },
        {
          label: t('menu.fileTree'),
          cmd: 'view-files',
          accel: ACCEL['view-files'],
          checked: () => sidebarVisible() && sideView() === 'files',
        },
        {
          label: t('menu.outline'),
          cmd: 'view-outline',
          accel: ACCEL['view-outline'],
          checked: () => sidebarVisible() && sideView() === 'outline',
        },
        {
          label: t('menu.viewTags'),
          cmd: 'view-tags',
          checked: () => sidebarVisible() && sideView() === 'tags',
        },
        {
          label: t('menu.viewTasks'),
          cmd: 'view-tasks',
          checked: () => sidebarVisible() && sideView() === 'tasks',
        },
        { label: t('menu.searchFiles'), cmd: 'search-files', accel: ACCEL['search-files'] },
        {
          label: t('menu.showSidebar'),
          cmd: 'toggle-sidebar',
          checked: () => sidebarVisible(),
        },
        {
          label: t('menu.showTabs'),
          cmd: 'toggle-tabs',
          checked: () => shell.tabsVisible,
        },
        {
          label: t('menu.quickBar'),
          cmd: 'toggle-quick-bar',
          checked: () => shell.quickBarVisible,
        },
        { type: 'group', label: t('menuGroup.modes') },
        {
          label: t('menu.sourceMode'),
          cmd: 'source-mode',
          accel: ACCEL['source-mode'],
          checked: isSourceMode,
        },
        {
          label: t('menu.readMode'),
          cmd: 'read-mode',
          checked: () => shell.readMode,
        },
        {
          label: t('menu.taskFocusMode'),
          cmd: 'task-focus-mode',
          checked: () => shell.taskFocusMode,
        },
        {
          label: t('menu.focusMode'),
          cmd: 'focus',
          accel: ACCEL.focus,
          checked: () => document.body.classList.contains('focus-mode'),
        },
        {
          label: t('menu.typewriter'),
          cmd: 'typewriter',
          accel: ACCEL.typewriter,
          checked: () => state.typewriter,
        },
        { type: 'group', label: t('menuGroup.folding') },
        { label: t('menu.foldHeading'), cmd: 'fold-heading', accel: ACCEL['fold-heading'] },
        { label: t('menu.unfoldHeading'), cmd: 'unfold-heading', accel: ACCEL['unfold-heading'] },
        { label: t('menu.foldAllHeadings'), cmd: 'fold-all-headings' },
        { label: t('menu.unfoldAllHeadings'), cmd: 'unfold-all-headings' },
        { type: 'group', label: t('menuGroup.langProof') },
        {
          label: t('settings.language'),
          submenu: () =>
            LOCALES.map((loc) => ({
              label: loc.label,
              cmd: `locale:${loc.id}`,
              radio: true,
              checked: () => i18n.locale === loc.id,
            })),
        },
        {
          label: t('menu.spellcheck'),
          cmd: 'appearance:spell',
          checked: () => getAppearance().spellcheck,
        },
      ],
    },
    {
      id: 'image',
      icon: MENU_ICONS.image,
      get label() { return t('menu.images'); },
      mnemonic: 'I',
      render: (host, ctx) => renderImageMenuPage(host, { ...ctx, getImageOps, flash }),
    },
    {
      id: 'theme',
      icon: MENU_ICONS.theme,
      get label() { return t('menu.theme'); },
      mnemonic: 'T',
      render: (host, ctx) => renderThemeMenuPage(host, { ...ctx, flash }),
    },
    {
      id: 'help',
      icon: MENU_ICONS.help,
      get label() { return t('menu.help'); },
      mnemonic: 'H',
      items: () => [
        { type: 'group', label: t('menuGroup.support') },
        { label: t('menu.shortcuts'), cmd: 'shortcuts', accel: ACCEL.shortcuts },
        { label: t('menu.openLogs'), cmd: 'open-logs' },
        { label: t('menu.feedback'), cmd: 'feedback' },
        { label: t('menu.checkUpdate'), cmd: 'check-update' },
        { type: 'group', label: t('menuGroup.about') },
        { label: t('menu.license'), cmd: 'license' },
        { label: t('menu.about'), cmd: 'about' },
      ],
    },
  ];
}
