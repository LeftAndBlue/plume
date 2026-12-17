import { WidgetType } from '@codemirror/view';
import { openLangMenu } from '../lang-menu.js';

const ICON_COPY =
  '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
const ICON_CHECK =
  '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>';

/* ---------------- 代码块语言标识 + 复制 ---------------- */

export class FenceChipWidget extends WidgetType {
  /**
   * @param {string} lang 语言名
   * @param {number} from 围栏行起点
   * @param {number} codeFrom 代码正文起点
   * @param {number} codeTo   代码正文终点（不含围栏）
   * @param {number} infoFrom 语言名在文档里的起点（``` 之后）
   * @param {number} infoTo   语言名终点（没有语言时与起点重合）
   */
  constructor(lang, from, codeFrom, codeTo, infoFrom, infoTo) {
    super();
    this.lang = lang;
    this.from = from;
    this.codeFrom = codeFrom;
    this.codeTo = codeTo;
    this.infoFrom = infoFrom;
    this.infoTo = infoTo;
  }
  sameContent(other) {
    return !!other && other.lang === this.lang;
  }
  eq(other) {
    return (
      other instanceof FenceChipWidget &&
      other.lang === this.lang &&
      other.codeFrom === this.codeFrom &&
      other.codeTo === this.codeTo &&
      other.infoFrom === this.infoFrom &&
      other.infoTo === this.infoTo
    );
  }
  updateDOM(dom, _view, oldWidget) {
    if (!(oldWidget instanceof FenceChipWidget) || !this.sameContent(oldWidget)) return false;
    dom._fenceMeta = {
      from: this.from,
      codeFrom: this.codeFrom,
      codeTo: this.codeTo,
      infoFrom: this.infoFrom,
      infoTo: this.infoTo,
    };
    return true;
  }
  /** 改语言 = 只改围栏行里 ``` 后面那一段，代码正文一个字不动 */
  setLang(view, lang, meta = this) {
    if (view.state.readOnly) return;
    const infoFrom = Math.max(0, Math.min(meta.infoFrom, view.state.doc.length));
    const to = Math.max(infoFrom, Math.min(meta.infoTo, view.state.doc.length));
    view.dispatch({
      changes: { from: infoFrom, to, insert: lang },
      selection: { anchor: infoFrom + lang.length },
      scrollIntoView: true,
    });
    view.focus();
  }
  toDOM(view) {
    // 必须是 inline 级的元素：这行是被 replace 掉的整行，塞块级 div 进去
    // CM 会把这一行当成无法测量的块，连带后面的代码行都不再渲染（实测整块只剩两行）
    const bar = document.createElement('span');
    bar.className = 'cm-fence-bar';
    bar._fenceMeta = {
      from: this.from,
      codeFrom: this.codeFrom,
      codeTo: this.codeTo,
      infoFrom: this.infoFrom,
      infoTo: this.infoTo,
    };

    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'cm-fence-copy';
    copy.innerHTML = ICON_COPY;
    copy.title = '复制整段代码';
    copy.setAttribute('aria-label', '复制整段代码');
    copy.addEventListener('mousedown', (e) => e.preventDefault());
    copy.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const meta = bar._fenceMeta || this;
      const docLen = view.state.doc.length;
      const text = view.state.doc.sliceString(
        Math.max(0, Math.min(meta.codeFrom, docLen)),
        Math.max(0, Math.min(meta.codeTo, docLen)),
      );
      try {
        await navigator.clipboard.writeText(text);
        copy.innerHTML = ICON_CHECK;
        copy.classList.add('is-done');
        copy.title = '已复制';
      } catch {
        copy.title = '复制失败';
      }
      setTimeout(() => {
        copy.innerHTML = ICON_COPY;
        copy.classList.remove('is-done');
        copy.title = '复制整段代码';
      }, 1200);
    });

    bar.append(copy);
    return bar;
  }
  ignoreEvent(e) {
    return !!(e.target && e.target.closest && e.target.closest('.cm-fence-copy'));
  }
}

/** 代码块右下角的语言小框。点一下换成别的语法，围栏行本身不显形。 */
export class FenceLangWidget extends WidgetType {
  constructor(lang, infoFrom, infoTo, active = false) {
    super();
    this.lang = lang;
    this.infoFrom = infoFrom;
    this.infoTo = infoTo;
    this.active = !!active;
  }
  sameContent(other) {
    return !!other && other.lang === this.lang && other.active === this.active;
  }
  eq(other) {
    return (
      other instanceof FenceLangWidget &&
      other.lang === this.lang &&
      other.infoFrom === this.infoFrom &&
      other.infoTo === this.infoTo &&
      other.active === this.active
    );
  }
  updateDOM(dom, _view, oldWidget) {
    if (!(oldWidget instanceof FenceLangWidget) || !this.sameContent(oldWidget)) return false;
    dom._fenceMeta = { infoFrom: this.infoFrom, infoTo: this.infoTo };
    return true;
  }
  setLang(view, lang, meta = this) {
    if (view.state.readOnly) return;
    const infoFrom = Math.max(0, Math.min(meta.infoFrom, view.state.doc.length));
    const to = Math.max(infoFrom, Math.min(meta.infoTo, view.state.doc.length));
    view.dispatch({
      changes: { from: infoFrom, to, insert: lang },
      selection: { anchor: infoFrom + lang.length },
      scrollIntoView: true,
    });
    view.focus();
  }
  toDOM(view) {
    const el = document.createElement('span');
    el.className = 'cm-fence-chip cm-lang-badge' + (this.active ? ' is-on' : '');
    el.textContent = this.lang || 'text';
    el.title = this.lang ? `语法高亮：${this.lang} · 点击更换` : '没有语言标记，按纯文本显示 · 点击选择';
    el._fenceMeta = { infoFrom: this.infoFrom, infoTo: this.infoTo };
    el.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (view.state.readOnly) return;
      openLangMenu(el, this.lang, (lang) => this.setLang(view, lang, el._fenceMeta || this));
    });
    return el;
  }
  ignoreEvent() {
    return true;
  }
}
