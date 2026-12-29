import { EditorView, WidgetType } from '@codemirror/view';
import { renderTex, isTexReady } from '../inline-text.js';
import { renderMarkdown } from '../markdown-render.js';
import { blinkLine, currentDocBase, resolveSrc } from './widget-utils.js';
import { t } from '../../i18n.js';

/* ---------------- 纯文本替换件（列表圆点等） ---------------- */

export class TextWidget extends WidgetType {
  constructor(text, cls) {
    super();
    this.text = text;
    this.cls = cls || '';
  }
  eq(other) {
    return other.text === this.text && other.cls === this.cls;
  }
  toDOM() {
    const el = document.createElement('span');
    el.className = this.cls;
    el.textContent = this.text;
    el.style.userSelect = 'none';
    return el;
  }
  ignoreEvent() {
    // 列表序号是替换件。返回 false 时，点击会被吸回 ListMark 的起点，光标永远落在数字前面。
    return true;
  }
}

/* ---------------- 任务清单勾选框 ---------------- */

export class TaskWidget extends WidgetType {
  constructor(checked, pos) {
    super();
    this.checked = checked;
    this.pos = pos;
  }
  eq(other) {
    // pos 会随上方文本增删顺移；点击时已优先通过 view.posAtDOM(el) 动态定位。
    // 不把 pos 纳入 eq，避免上方输入导致下方任务框 DOM 被重建并反复触发 cm-task-pop 动画。
    return other.checked === this.checked;
  }
  toDOM(view) {
    const el = document.createElement('span');
    el.className = 'cm-task' + (this.checked ? ' is-done' : '');
    el.setAttribute('role', 'checkbox');
    el.setAttribute('aria-checked', String(this.checked));
    el.setAttribute('title', this.checked ? '标记为未完成' : '标记为已完成');
    el.addEventListener('mousedown', (e) => e.preventDefault());
    el.addEventListener('click', (e) => {
      e.preventDefault();
      if (view.state.readOnly) return;
      const doc = view.state.doc;
      let target = this.pos;
      if (typeof view.posAtDOM === 'function') {
        // posAtDOM 返回 `[ ]` 替换区间的起点（即 `[` 的位置），方括号内的空格/x 位于 start + 1。
        const start = view.posAtDOM(el);
        if (
          start >= 0 &&
          start + 2 < doc.length &&
          doc.sliceString(start, start + 1) === '[' &&
          doc.sliceString(start + 2, start + 3) === ']'
        ) {
          target = start + 1;
        }
      }
      if (target < 1 || target >= doc.length) return;
      const ch = doc.sliceString(target, target + 1);
      if (ch !== ' ' && ch !== 'x' && ch !== 'X') return;
      view.dispatch({
        changes: { from: target, to: target + 1, insert: this.checked ? ' ' : 'x' },
      });
    });
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

/* ---------------- 分割线 ---------------- */

export class HrWidget extends WidgetType {
  constructor(pos) {
    super();
    this.pos = pos;
  }
  get estimatedHeight() {
    return 24;
  }
  eq(other) {
    // 分割线 DOM 与绝对偏移无关：上方输入文本时不销毁重建下方全部 <hr>
    return other instanceof HrWidget;
  }
  toDOM() {
    const d = document.createElement('div');
    d.className = 'cm-hr';
    d.appendChild(document.createElement('hr'));
    return d;
  }
  ignoreEvent() {
    return true;
  }
}

/* ---------------- PDF 打印分页符 ---------------- */

export class PageBreakWidget extends WidgetType {
  constructor(from) {
    super();
    this.from = from;
  }
  get estimatedHeight() {
    return 28;
  }
  eq(other) {
    return other instanceof PageBreakWidget;
  }
  toDOM(view) {
    const d = document.createElement('div');
    d.className = 'cm-page-break';
    const label = document.createElement('span');
    label.className = 'cm-page-break-label';
    label.textContent = t('widget.pageBreak');
    d.appendChild(label);
    d.title = t('widget.pageBreakTip');
    d.addEventListener('mousedown', (e) => {
      e.preventDefault();
      if (view?.state?.readOnly) return;
      let anchor = this.from;
      try {
        anchor = view.posAtDOM(d);
      } catch {
        /* fallback */
      }
      anchor = Math.max(0, Math.min(anchor, view.state.doc.length));
      view.dispatch({ selection: { anchor }, scrollIntoView: true });
      view.focus?.();
    });
    return d;
  }
  ignoreEvent() {
    return true;
  }
}

/* ---------------- 目录 ---------------- */

/**
 * `[toc]` 渲染成的目录块（Typora 的行为）。
 * 条目点击只滚动、不动光标 —— 目录是用来跳着读的，跳一下就把光标搬走反而打断原来的输入位置。
 */
export class TocWidget extends WidgetType {
  constructor(headings, from) {
    super();
    this.headings = headings;
    this.from = from;
  }
  get estimatedHeight() {
    return 68 + Math.max(1, this.headings.length) * 28;
  }
  sameContent(other) {
    if (!other || other.headings.length !== this.headings.length) return false;
    for (let i = 0; i < this.headings.length; i++) {
      const a = this.headings[i];
      const b = other.headings[i];
      if (a.level !== b.level || a.text !== b.text) return false;
    }
    return true;
  }
  samePositions(other) {
    if (!other || other.headings.length !== this.headings.length) return false;
    for (let i = 0; i < this.headings.length; i++) {
      if (this.headings[i].pos !== other.headings[i].pos) return false;
    }
    return true;
  }
  eq(other) {
    return other instanceof TocWidget && other.from === this.from && this.sameContent(other) && this.samePositions(other);
  }
  updateDOM(box, _view, oldWidget) {
    if (!(oldWidget instanceof TocWidget) || !this.sameContent(oldWidget)) return false;
    box._tocFrom = this.from;
    const links = box.querySelectorAll?.('.cm-toc-item') || [];
    for (let i = 0; i < this.headings.length && i < links.length; i++) {
      links[i]._headingPos = this.headings[i].pos;
      links[i]._headingLine = this.headings[i].line;
    }
    return true;
  }
  toDOM(view) {
    const box = document.createElement('nav');
    box.className = 'cm-toc';
    box.setAttribute('aria-label', '目录');
    box._tocFrom = this.from;
    const resolveTocFrom = () => {
      if (typeof view?.posAtDOM === 'function' && box.isConnected) {
        try {
          const pos = view.posAtDOM(box);
          if (typeof pos === 'number' && pos >= 0) return pos;
        } catch {
          /* fallback */
        }
      }
      return Number(box._tocFrom ?? this.from);
    };
    const inner = document.createElement('div');
    inner.className = 'cm-toc-box';
    box.appendChild(inner);

    const head = document.createElement('div');
    head.className = 'cm-toc-head';
    const title = document.createElement('span');
    title.className = 'cm-toc-title';
    title.textContent = '目录';
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'cm-toc-delete';
    del.title = '删除目录';
    del.setAttribute('aria-label', '删除目录');
    del.innerHTML =
      '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M19 6l-1 14a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1L5 6"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/></svg>';
    del.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (view.state.readOnly) return;
      const pos = Math.max(0, Math.min(resolveTocFrom(), view.state.doc.length));
      const line = view.state.doc.lineAt(pos);
      const to = line.number < view.state.doc.lines ? line.to + 1 : line.to;
      view.dispatch({ changes: { from: line.from, to }, selection: { anchor: line.from } });
      view.focus();
    });
    head.append(title, del);
    inner.appendChild(head);

    const list = document.createElement('div');
    list.className = 'cm-toc-list';
    inner.appendChild(list);

    if (!this.headings.length) {
      const empty = document.createElement('span');
      empty.className = 'cm-toc-empty';
      empty.textContent = '文档里还没有标题';
      list.appendChild(empty);
    } else {
      const min = this.headings.reduce((n, h) => Math.min(n, h.level), 6);
      for (const h of this.headings) {
        const a = document.createElement('a');
        a.className = 'cm-toc-item cm-toc-h' + h.level;
        a.textContent = h.text;
        a.title = h.text;
        a.style.paddingLeft = (h.level - min) * 14 + 'px';
        a._headingPos = h.pos;
        a._headingLine = h.line;
        a.addEventListener('mousedown', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const rawPos =
            Number.isInteger(a._headingLine) && a._headingLine >= 1 && a._headingLine <= view.state.doc.lines
              ? view.state.doc.line(a._headingLine).from
              : Number(a._headingPos ?? h.pos);
          const targetPos = Math.max(0, Math.min(rawPos, view.state.doc.length));
          const isFirst = targetPos === 0 || view.state.doc.lineAt(targetPos).number <= 3;
          view.dispatch({
            selection: { anchor: targetPos },
            effects: EditorView.scrollIntoView(targetPos, { y: 'start', yMargin: isFirst ? 80 : 64 }),
          });
          if (isFirst) view.scrollDOM.scrollTop = 0;
          view.contentDOM.focus({ preventScroll: true });
          blinkLine(view, targetPos);
        });
        list.appendChild(a);
      }
    }

    box.addEventListener('mousedown', (e) => {
      if (e.target instanceof Element && e.target.closest('.cm-toc-head, .cm-toc-item')) return;
      e.preventDefault();
      if (view.state.readOnly) return;
      const anchor = Math.max(0, Math.min(resolveTocFrom(), view.state.doc.length));
      view.dispatch({ selection: { anchor }, scrollIntoView: true });
      view.focus();
    });
    return box;
  }
  ignoreEvent() {
    return true;
  }
}

/* ---------------- 数学 ---------------- */

export class MathWidget extends WidgetType {
  constructor(tex, display, from, companion = false) {
    super();
    this.tex = tex;
    this.display = display;
    this.from = from;
    this.companion = !!companion;
    // katex 懒加载就绪前后渲染结果不同，eq 要能区分，就绪后才会重建 DOM。
    this.texReady = isTexReady();
  }
  get estimatedHeight() {
    return this.display ? 64 : -1;
  }
  eq(other) {
    return other.tex === this.tex && other.display === this.display && other.companion === this.companion && other.texReady === this.texReady;
  }
  toDOM(view) {
    const el = document.createElement(this.display ? 'div' : 'span');
    el.className =
      'cm-math' + (this.display ? ' is-display' : ' is-inline') + (this.companion ? ' is-companion' : '');
    el.innerHTML = renderTex(this.tex, this.display);
    el.title = this.companion ? '编辑上方源码，这里是实时预览' : '点击编辑公式';
    el.addEventListener('mousedown', (e) => {
      e.preventDefault();
      if (this.companion || view.state.readOnly) return;
      let anchor = this.from;
      try {
        anchor = view.posAtDOM(el);
      } catch {
        /* fallback */
      }
      anchor = Math.max(0, Math.min(anchor, view.state.doc.length));
      view.dispatch({ selection: { anchor }, scrollIntoView: true });
      view.focus();
    });
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

/* ---------------- 内联 HTML <details> 折叠块 ---------------- */

/** 记住折叠块的用户展开态与实测高度，避免滚出视口回收后复位并导致滚轮经过时页面跳动。 */
const detailsStateCache = new Map();
function rememberDetailsState(key, patch) {
  if (!key) return;
  const prev = detailsStateCache.get(key) || {};
  const next = { ...prev, ...patch };
  detailsStateCache.delete(key);
  detailsStateCache.set(key, next);
  if (detailsStateCache.size > 200) {
    detailsStateCache.delete(detailsStateCache.keys().next().value);
  }
}

export class DetailsWidget extends WidgetType {
  constructor(summary, body, open, from, to) {
    super();
    this.summary = summary;
    this.body = body;
    this.open = !!open;
    this.from = from;
    this.to = to;
  }
  cacheKey() {
    return `${this.summary}\0${this.body}`;
  }
  get estimatedHeight() {
    const cached = detailsStateCache.get(this.cacheKey());
    if (cached && cached.height > 0) return cached.height;
    const isOpen = cached && typeof cached.open === 'boolean' ? cached.open : this.open;
    if (!isOpen) return 54;
    const paras = String(this.body || '').split(/\n\s*\n/).filter(Boolean).length;
    return 68 + Math.max(1, paras) * 30;
  }
  sameContent(other) {
    return (
      !!other &&
      other.summary === this.summary &&
      other.body === this.body &&
      other.open === this.open
    );
  }
  eq(other) {
    return other.from === this.from && other.to === this.to && this.sameContent(other);
  }
  updateDOM(dom, _view, oldWidget) {
    if (!(oldWidget instanceof DetailsWidget) || !this.sameContent(oldWidget)) return false;
    dom.dataset.from = String(this.from);
    dom.dataset.to = String(this.to);
    return true;
  }
  toDOM(view) {
    const details = document.createElement('details');
    details.className = 'cm-html-details';
    details.dataset.from = String(this.from);
    details.dataset.to = String(this.to);
    const key = this.cacheKey();
    const cached = detailsStateCache.get(key);
    const initialOpen = cached && typeof cached.open === 'boolean' ? cached.open : this.open;
    if (initialOpen) details.open = true;

    const sum = document.createElement('summary');
    sum.className = 'cm-html-summary';
    sum.textContent = this.summary || '详细信息';
    // 阻止点击 <summary> 时浏览器把文本选区落入 widget 内，否则 CM6 会将光标移进区间并把折叠块炸回源码
    sum.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'cm-html-details-edit';
    editBtn.textContent = '源码';
    editBtn.title = '编辑 HTML 源码';
    const jumpSource = () => {
      if (view.state.readOnly) return;
      const doc = view.state.doc;
      let anchor = Number(details.dataset.from ?? this.from);
      try {
        const domPos = view.posAtDOM(details);
        // 仅当 posAtDOM 确实命中 <details> 起点时采用，避免视口未同步时错回文首（0 / [toc]）。
        if (
          typeof domPos === 'number' &&
          domPos >= 0 &&
          domPos <= doc.length &&
          /^<details\b/i.test(doc.sliceString(domPos, Math.min(doc.length, domPos + 12)))
        ) {
          anchor = domPos;
        }
      } catch {
        /* fallback */
      }
      anchor = Math.max(0, Math.min(anchor, doc.length));
      view.contentDOM.focus({ preventScroll: true });
      view.dispatch({
        selection: { anchor },
        effects: EditorView.scrollIntoView(anchor, { y: 'nearest', yMargin: 48 }),
      });
    };
    editBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    editBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      jumpSource();
    });
    sum.appendChild(editBtn);

    const bodyEl = document.createElement('div');
    bodyEl.className = 'cm-html-details-body';
    const rawBody = String(this.body || '').trim();
    if (!rawBody) {
      const p = document.createElement('p');
      p.textContent = t('widget.emptyDetails');
      p.className = 'cm-html-details-empty';
      bodyEl.appendChild(p);
    } else {
      const base = currentDocBase(view?.state);
      bodyEl.innerHTML = renderMarkdown(rawBody, null, (u) => resolveSrc(u, base));
    }

    details.append(sum, bodyEl);
    let lastOpen = initialOpen;
    const recordHeight = () => {
      if (!details.isConnected) return;
      const h = Math.round(details.getBoundingClientRect().height);
      if (h > 0) rememberDetailsState(key, { open: details.open, height: h + 20 });
    };
    details.addEventListener('toggle', () => {
      // 仅响应用户真实的展开/折叠状态变化，忽略 toDOM 恢复 initialOpen 时浏览器派发的初次 toggle
      if (details.open === lastOpen) return;
      lastOpen = details.open;
      rememberDetailsState(key, { open: details.open });
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
          recordHeight();
          view.requestMeasure?.();
        });
      } else {
        view.requestMeasure?.();
      }
    });
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(recordHeight);
    }
    details.addEventListener('dblclick', (e) => {
      if (e.target.closest && e.target.closest('summary')) return;
      jumpSource();
    });
    return details;
  }
  ignoreEvent() {
    return true;
  }
}
