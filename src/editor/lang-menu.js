/**
 * 代码块语言选择弹层。
 *
 * Typora 的代码块在右下角用一个小框显示语言名，点一下弹出可搜索语言列表（115+ 种语言），
 * 输入关键词即可实时筛选，选完立刻换语法高亮；未收录的语言也可直接回车或点「手动输入」。
 */
import { canonicalLanguage as canonical, languageCatalog } from './code-languages.js';
import { t } from '../i18n.js';

let pop = null;
let closeCurrent = null;
let manualMode = false;
let manualInput = null;

/** 关掉当前弹层（切文档、失焦、Esc 都要能关） */
function closeLangMenu() {
  if (closeCurrent) closeCurrent();
}

/** 按关键词过滤语言列表：前缀命中优先，其次包含命中，空白时返回全量（常用置顶）。 */
export function filterLanguageCatalog(query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return languageCatalog;
  const scored = [];
  for (const item of languageCatalog) {
    const val = item.value.toLowerCase();
    const lbl = item.label.toLowerCase();
    const aliases = item.alias.map((a) => a.toLowerCase());
    let score = 0;
    if (val === q || lbl === q || aliases.includes(q)) score = 100;
    else if (val.startsWith(q) || lbl.startsWith(q) || aliases.some((a) => a.startsWith(q))) score = 60;
    else if (val.includes(q) || lbl.includes(q) || aliases.some((a) => a.includes(q))) score = 30;
    if (score > 0) scored.push({ item, score: score + (item.popular ? 5 : 0) });
  }
  scored.sort((a, b) => b.score - a.score || a.item.label.localeCompare(b.item.label));
  return scored.map((s) => s.item);
}

/**
 * @param {HTMLElement} anchor 贴着哪个元素展开（语言标签本身）
 * @param {string} current 当前语言
 * @param {(lang: string, opts: { manual?: boolean }) => void} onPick
 */
export function openLangMenu(anchor, current, onPick) {
  closeLangMenu();

  pop = document.createElement('div');
  pop.className = 'lang-pop';
  pop.setAttribute('role', 'menu');

  // 顶部搜索框 + 中间可滚动语言列表 + 底部钉住的「纯文本 / 手动输入」
  const searchWrap = document.createElement('div');
  searchWrap.className = 'lang-search-wrap';
  const searchInput = document.createElement('input');
  searchInput.type = 'text';
  searchInput.className = 'lang-search';
  searchInput.placeholder = t('lang.searchPh');
  searchInput.spellcheck = false;
  searchInput.autocomplete = 'off';
  searchInput.setAttribute('aria-label', t('lang.searchPh'));
  searchWrap.appendChild(searchInput);

  const list = document.createElement('div');
  list.className = 'lang-list';
  const foot = document.createElement('div');
  foot.className = 'lang-foot';
  pop.append(searchWrap, list, foot);

  const cur = canonical(current);
  let rows = [];
  let values = [];
  let manuals = [];
  let active = 0;

  const paint = (i) => {
    if (!rows.length) {
      active = -1;
      return;
    }
    active = Math.max(0, Math.min(i, rows.length - 1));
    rows.forEach((r, k) => r.classList.toggle('is-active', k === active));
    if (rows[active]) rows[active].scrollIntoView({ block: 'nearest' });
  };

  const makeRow = (value, label, kind) => {
    const row = document.createElement('div');
    row.className = 'lang-row' + (kind === 'manual' ? ' is-manual' : '');
    row.setAttribute('role', 'menuitem');
    row.tabIndex = -1;
    if (value && kind === 'lang' && canonical(value) === cur) row.classList.add('is-current');

    const tick = document.createElement('span');
    tick.className = 'lang-tick';
    tick.textContent = '✓';
    row.appendChild(tick);

    const text = document.createElement('span');
    text.className = 'lang-name';
    text.textContent = label;
    row.appendChild(text);

    if (value) {
      // 右边跟一行等宽的原名：「JavaScript」和要写进围栏的 javascript 不是一回事
      const code = document.createElement('span');
      code.className = 'lang-code';
      code.textContent = value;
      row.appendChild(code);
    }

    row.addEventListener('mousedown', (e) => {
      e.preventDefault(); // 别把焦点从编辑器抢走
      e.stopPropagation();
      pick(value, kind === 'manual');
    });
    row.addEventListener('mouseenter', () => {
      const idx = rows.indexOf(row);
      if (idx >= 0) paint(idx);
    });
    return row;
  };

  const footSep = document.createElement('div');
  footSep.className = 'lang-sep';
  const plainRow = makeRow('', t('lang.plain'), 'plain');
  const manualRow = makeRow('', t('lang.manual'), 'manual');
  foot.append(footSep, plainRow, manualRow);

  const renderList = (query = '') => {
    list.replaceChildren();
    rows = [];
    values = [];
    manuals = [];

    const matched = filterLanguageCatalog(query);
    for (const item of matched) {
      const row = makeRow(item.value, item.label, 'lang');
      list.appendChild(row);
      rows.push(row);
      values.push(item.value);
      manuals.push(false);
    }

    const trimmed = String(query || '').trim();
    if (trimmed && !matched.some((m) => m.value.toLowerCase() === trimmed.toLowerCase())) {
      const customRow = makeRow(trimmed, t('lang.useCustom', { name: trimmed }), 'custom');
      list.appendChild(customRow);
      rows.push(customRow);
      values.push(trimmed);
      manuals.push(false);
    }

    rows.push(plainRow, manualRow);
    values.push('', '');
    manuals.push(false, true);

    const curIdx = query ? 0 : rows.findIndex((r) => r.classList.contains('is-current'));
    paint(curIdx >= 0 ? curIdx : 0);
  };

  renderList('');

  searchInput.addEventListener('input', () => {
    renderList(searchInput.value);
  });

  document.body.appendChild(pop);

  // 先量尺寸再定位：下方装不下就往上翻，右侧超出就往左推
  const r = anchor.getBoundingClientRect();
  const w = pop.offsetWidth;
  const h = pop.offsetHeight;
  const left = Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8));
  const below = r.bottom + 4;
  const top = below + h > window.innerHeight - 8 ? Math.max(8, r.top - h - 4) : below;
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;

  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => {
      if (pop && searchInput.isConnected) searchInput.focus({ preventScroll: true });
    });
  }

  function showManual() {
    manualMode = true;
    pop.replaceChildren();

    const label = document.createElement('label');
    label.className = 'lang-manual-label';
    label.textContent = t('lang.manualLabel');

    manualInput = document.createElement('input');
    manualInput.className = 'lang-manual-input';
    manualInput.value = current || '';
    manualInput.placeholder = t('lang.manualPh');
    manualInput.spellcheck = false;
    manualInput.setAttribute('aria-label', t('lang.manualLabel'));

    const hint = document.createElement('div');
    hint.className = 'lang-manual-hint';
    hint.textContent = t('lang.manualHint');
    pop.append(label, manualInput, hint);

    // 定位仍在原标签旁边，但输入框比菜单窄，重新夹一下右边界。
    const rect = anchor.getBoundingClientRect();
    pop.style.left = `${Math.round(Math.max(8, Math.min(rect.left, window.innerWidth - pop.offsetWidth - 8)))}px`;
    manualInput.focus({ preventScroll: true });
    manualInput.select();
  }

  function commitManual() {
    const value = manualInput ? manualInput.value.trim() : '';
    close();
    onPick(value, { manual: false });
  }

  function pick(value, manual) {
    if (manual) {
      showManual();
      return;
    }
    close();
    onPick(value, { manual: false });
  }

  function close() {
    if (!pop) return;
    pop.remove();
    pop = null;
    closeCurrent = null;
    manualMode = false;
    manualInput = null;
    document.removeEventListener('mousedown', onDocDown, true);
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('blur', close);
    window.removeEventListener('resize', close);
  }
  closeCurrent = close;

  function onDocDown(e) {
    if (pop && !pop.contains(e.target)) close();
  }
  function onKey(e) {
    if (!pop || e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }
    if (manualMode) {
      if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        commitManual();
      }
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      const n = rows.length;
      if (n > 0) paint((active + (e.key === 'ArrowDown' ? 1 : -1) + n) % n);
      return;
    }
    const inSearch = document.activeElement === searchInput;
    if (e.key === 'Enter' || (!inSearch && e.key === ' ')) {
      e.preventDefault();
      e.stopPropagation();
      const row = rows[active];
      if (!row) return;
      pick(values[active] || '', !!manuals[active]);
    }
  }

  // 捕获阶段：弹层开着时按键不能漏进编辑器
  document.addEventListener('mousedown', onDocDown, true);
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('blur', close);
  window.addEventListener('resize', close);

  return { close };
}
