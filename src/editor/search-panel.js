/**
 * Typora 风格右上角悬浮查找 / 替换条（替代 CM6 默认顶栏）：
 * - 悬浮覆盖在编辑区右上角，展开/收起不挤压正文高度也不抖动滚动条
 * - 实时显示 `当前 / 总数` 命中计数（如 `3 / 12`、`无结果`、`9999+`）
 * - Ctrl+F 打开单行查找，Ctrl+H 直接展开替换行；阅读模式下自动隐藏替换行
 */
import { StateEffect, StateField } from '@codemirror/state';
import {
  SearchQuery,
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  openSearchPanel,
  replaceAll,
  replaceNext,
  setSearchQuery,
} from '@codemirror/search';
import { t } from '../i18n.js';

export const setReplaceExpanded = StateEffect.define();

export const replaceExpandedField = StateField.define({
  create: () => false,
  update(value, tr) {
    for (const e of tr.effects) {
      if (e.is(setReplaceExpanded)) return !!e.value;
    }
    return value;
  },
});

const searchMatchesCache = new WeakMap();

function findCurrentMatchIndex(ranges, count, sel) {
  if (!count) return 0;
  // ranges 为交替存放的 Int32Array: [from0, to0, from1, to1, ...]
  const target = sel.from;
  let lo = 0;
  let hi = count - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const mTo = ranges[mid * 2 + 1];
    if (mTo < target) lo = mid + 1;
    else hi = mid - 1;
  }
  for (let idx = Math.max(0, lo - 1); idx < count; idx++) {
    const from = ranges[idx * 2];
    const to = ranges[idx * 2 + 1];
    if (from > sel.to) break;
    if (sel.from === from && sel.to === to) return idx + 1;
    if (sel.empty && sel.head >= from && sel.head <= to) return idx + 1;
  }
  return 0;
}

/**
 * 统计当前文档内所有匹配项总数与当前选区所处序号（1-based）。
 * - 大文档保护：最多扫描 maxCount + 1 条命中，超出标记 capped: true。
 * - 按不可变 `state.doc` + `SearchQuery` 缓存命中区间：仅光标移动或 findNext/findPrevious 时走 O(log M) 二分定位，不再重复扫全文。
 */
export function countSearchMatches(state, query, maxCount = 9999) {
  if (!state || !query || !query.search || !query.valid) {
    return { total: 0, current: 0, capped: false };
  }
  const doc = state.doc;
  const sel = state.selection.main;
  let entry = doc && typeof doc === 'object' ? searchMatchesCache.get(doc) : null;
  const hitCache =
    entry &&
    entry.maxCount === maxCount &&
    typeof query.eq === 'function' &&
    query.eq(entry.query);

  if (!hitCache) {
    const buf = [];
    let total = 0;
    let capped = false;
    try {
      const cursor = query.getCursor(state);
      while (!cursor.next().done) {
        total++;
        if (total > maxCount) {
          total = maxCount;
          capped = true;
          break;
        }
        buf.push(cursor.value.from, cursor.value.to);
      }
    } catch {
      return { total: 0, current: 0, capped: false };
    }
    entry = {
      query,
      maxCount,
      total,
      capped,
      ranges: Int32Array.from(buf),
    };
    if (doc && typeof doc === 'object') {
      searchMatchesCache.set(doc, entry);
    }
  }

  return {
    total: entry.total,
    current: findCurrentMatchIndex(entry.ranges, entry.total, sel),
    capped: entry.capped,
  };
}

/** 格式化匹配计数显示文本。 */
export function formatMatchCount(query, stats) {
  if (!query || !query.search) return '';
  if (!query.valid) return t('search.invalidRegex');
  if (stats.total === 0) return t('search.noResult');
  const totalStr = stats.capped ? `${stats.total}+` : String(stats.total);
  return stats.current > 0 ? `${stats.current} / ${totalStr}` : t('search.totalCount', { n: totalStr });
}

/** Ctrl+F：以紧凑单行查找条打开面板（收起替换行）并始终聚焦查找框、阻止原生查找框弹出。 */
export function openFindPanel(view) {
  if (!view) return true;
  view.dispatch({ effects: setReplaceExpanded.of(false) });
  openSearchPanel(view);
  requestAnimationFrame(() => {
    const findInput = view.dom?.querySelector?.('.plume-search .plume-search-find');
    if (findInput) {
      findInput.focus();
      findInput.select();
    }
  });
  return true;
}

/** Ctrl+H：打开查找面板并展开替换行。 */
export function openReplacePanel(view) {
  if (!view) return false;
  const expand = !view.state.readOnly;
  view.dispatch({ effects: setReplaceExpanded.of(expand) });
  openSearchPanel(view);
  requestAnimationFrame(() => {
    const panel = view.dom.querySelector('.plume-search');
    if (!panel) return;
    const findInput = panel.querySelector('.plume-search-find');
    const repInput = panel.querySelector('.plume-search-replace');
    if (expand && findInput?.value && repInput) {
      repInput.focus();
      repInput.select();
    } else if (findInput) {
      findInput.focus();
      findInput.select();
    }
  });
  return true;
}

function makeIconBtn(svgHtml, title, cls = '') {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `plume-search-btn ${cls}`.trim();
  b.title = title;
  b.setAttribute('aria-label', title);
  b.innerHTML = svgHtml;
  return b;
}

function makeToggleBtn(label, title) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'plume-search-opt';
  b.textContent = label;
  b.title = title;
  b.setAttribute('aria-pressed', 'false');
  return b;
}

export function createFloatingSearchPanel(view) {
  const dom = document.createElement('div');
  dom.className = 'plume-search';
  dom.setAttribute('role', 'region');
  dom.setAttribute('aria-label', t('search.regionAria'));

  let query = getSearchQuery(view.state);
  let replaceOpen = !!view.state.field(replaceExpandedField, false) && !view.state.readOnly;

  // 第一行：折叠替换开关 + 查找框 + 计数 + 选项 + 上/下一个 + 关闭
  const findRow = document.createElement('div');
  findRow.className = 'plume-search-row';

  const toggleRepBtn = makeIconBtn(
    '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>',
    t('search.toggleReplace'),
    'plume-search-chevron',
  );

  const findWrap = document.createElement('div');
  findWrap.className = 'plume-search-field';

  const findInput = document.createElement('input');
  findInput.type = 'text';
  findInput.className = 'plume-search-input plume-search-find';
  findInput.placeholder = t('search.findPlaceholder');
  findInput.setAttribute('main-field', 'true');
  findInput.setAttribute('aria-label', t('search.findAria'));
  findInput.spellcheck = false;
  findInput.value = query.search;

  const countEl = document.createElement('span');
  countEl.className = 'plume-search-count';

  findWrap.append(findInput, countEl);

  const caseBtn = makeToggleBtn('Aa', t('side.matchCase'));
  const wordBtn = makeToggleBtn('ab', t('side.wholeWord'));
  const regexpBtn = makeToggleBtn('.*', t('side.regex'));

  const prevBtn = makeIconBtn(
    '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="18 15 12 9 6 15"/></svg>',
    t('search.prevMatch'),
  );
  const nextBtn = makeIconBtn(
    '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>',
    t('search.nextMatch'),
  );
  const closeBtn = makeIconBtn(
    '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
    t('search.close'),
  );

  findRow.append(toggleRepBtn, findWrap, caseBtn, wordBtn, regexpBtn, prevBtn, nextBtn, closeBtn);

  // 第二行：替换框 + 替换 + 全部替换
  const repRow = document.createElement('div');
  repRow.className = 'plume-search-row plume-search-replace-row';

  const repInput = document.createElement('input');
  repInput.type = 'text';
  repInput.className = 'plume-search-input plume-search-replace';
  repInput.placeholder = t('search.replacePlaceholder');
  repInput.setAttribute('aria-label', t('search.replaceAria'));
  repInput.spellcheck = false;
  repInput.value = query.replace;

  const repOneBtn = document.createElement('button');
  repOneBtn.type = 'button';
  repOneBtn.className = 'plume-search-act';
  repOneBtn.textContent = t('search.replaceOne');
  repOneBtn.title = t('search.replaceOneTip');

  const repAllBtn = document.createElement('button');
  repAllBtn.type = 'button';
  repAllBtn.className = 'plume-search-act';
  repAllBtn.textContent = t('search.replaceAll');
  repAllBtn.title = t('search.replaceAllTip');

  repRow.append(repInput, repOneBtn, repAllBtn);
  dom.append(findRow, repRow);

  const commitQuery = () => {
    const next = new SearchQuery({
      search: findInput.value,
      caseSensitive: caseBtn.classList.contains('is-on'),
      regexp: regexpBtn.classList.contains('is-on'),
      wholeWord: wordBtn.classList.contains('is-on'),
      replace: repInput.value,
    });
    if (!next.eq(query)) {
      query = next;
      view.dispatch({ effects: setSearchQuery.of(next) });
    }
  };

  const syncUi = (state) => {
    const ro = !!state.readOnly;
    toggleRepBtn.hidden = ro;
    const showRep = !ro && replaceOpen;
    repRow.hidden = !showRep;
    toggleRepBtn.classList.toggle('is-open', showRep);

    caseBtn.classList.toggle('is-on', !!query.caseSensitive);
    caseBtn.setAttribute('aria-pressed', String(!!query.caseSensitive));
    wordBtn.classList.toggle('is-on', !!query.wholeWord);
    wordBtn.setAttribute('aria-pressed', String(!!query.wholeWord));
    regexpBtn.classList.toggle('is-on', !!query.regexp);
    regexpBtn.setAttribute('aria-pressed', String(!!query.regexp));

    const stats = countSearchMatches(state, query);
    const label = formatMatchCount(query, stats);
    countEl.textContent = label;
    countEl.classList.toggle('is-empty', !!query.search && (stats.total === 0 || !query.valid));
    prevBtn.disabled = stats.total === 0;
    nextBtn.disabled = stats.total === 0;
    repOneBtn.disabled = ro || stats.total === 0;
    repAllBtn.disabled = ro || stats.total === 0;
  };

  findInput.addEventListener('input', () => {
    commitQuery();
    syncUi(view.state);
  });
  repInput.addEventListener('input', () => {
    commitQuery();
  });

  const bindToggle = (btn) => {
    btn.addEventListener('click', () => {
      btn.classList.toggle('is-on');
      commitQuery();
      syncUi(view.state);
      findInput.focus();
    });
  };
  bindToggle(caseBtn);
  bindToggle(wordBtn);
  bindToggle(regexpBtn);

  toggleRepBtn.addEventListener('click', () => {
    if (view.state.readOnly) return;
    replaceOpen = !replaceOpen;
    view.dispatch({ effects: setReplaceExpanded.of(replaceOpen) });
    syncUi(view.state);
    if (replaceOpen) repInput.focus();
    else findInput.focus();
  });

  prevBtn.addEventListener('click', () => {
    commitQuery();
    findPrevious(view);
    findInput.focus();
  });
  nextBtn.addEventListener('click', () => {
    commitQuery();
    findNext(view);
    findInput.focus();
  });
  repOneBtn.addEventListener('click', () => {
    if (view.state.readOnly) return;
    commitQuery();
    replaceNext(view);
    repInput.focus();
  });
  repAllBtn.addEventListener('click', () => {
    if (view.state.readOnly) return;
    commitQuery();
    replaceAll(view);
    repInput.focus();
  });
  closeBtn.addEventListener('click', () => {
    closeSearchPanel(view);
    view.focus();
  });

  dom.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeSearchPanel(view);
      view.focus();
      return;
    }
    if (e.key === 'Enter' && e.target === findInput) {
      e.preventDefault();
      e.stopPropagation();
      commitQuery();
      if (e.shiftKey) findPrevious(view);
      else findNext(view);
      findInput.focus();
      return;
    }
    if (e.key === 'Enter' && e.target === repInput) {
      e.preventDefault();
      e.stopPropagation();
      if (!view.state.readOnly) {
        commitQuery();
        if (e.ctrlKey || e.metaKey) replaceAll(view);
        else replaceNext(view);
      }
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      e.stopPropagation();
      findInput.focus();
      findInput.select();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'h') {
      e.preventDefault();
      e.stopPropagation();
      if (!view.state.readOnly) {
        replaceOpen = true;
        view.dispatch({ effects: setReplaceExpanded.of(true) });
        syncUi(view.state);
        repInput.focus();
        repInput.select();
      }
    }
  });

  syncUi(view.state);

  return {
    dom,
    top: true,
    mount() {
      findInput.focus();
      findInput.select();
    },
    update(u) {
      const extQuery = getSearchQuery(u.state);
      let queryChanged = false;
      if (!extQuery.eq(query)) {
        query = extQuery;
        queryChanged = true;
        if (document.activeElement !== findInput) findInput.value = query.search;
        if (document.activeElement !== repInput) repInput.value = query.replace;
      }
      const nextRep = !!u.state.field(replaceExpandedField, false) && !u.state.readOnly;
      const repChanged = nextRep !== replaceOpen;
      if (repChanged) replaceOpen = nextRep;
      if (queryChanged || repChanged || u.docChanged || u.selectionSet) {
        syncUi(u.state);
      }
    },
  };
}
