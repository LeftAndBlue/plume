import { WidgetType } from '@codemirror/view';
import { footnoteDef } from './rich-doc.js';
import { mountInteractiveMermaid } from './widgets/mermaid-viewer.js';

let mermaidPromise = null;
function loadMermaid() {
  if (!mermaidPromise) {
    mermaidPromise = import('mermaid').then((mod) => {
      const mermaid = mod.default;
      mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', fontFamily: 'inherit' });
      return mermaid;
    });
  }
  return mermaidPromise;
}

let mermaidSeq = 0;
const mermaidCleanups = new WeakMap();

export class MermaidWidget extends WidgetType {
  constructor(code, from) {
    super();
    this.code = code;
    this.from = from;
    this.theme = document.body.dataset.mode === 'dark' ? 'dark' : 'light';
  }
  sameContent(other) {
    return !!other && other.code === this.code && other.theme === this.theme;
  }
  eq(other) {
    return other.from === this.from && this.sameContent(other);
  }
  updateDOM(dom, _view, oldWidget) {
    if (!(oldWidget instanceof MermaidWidget) || !this.sameContent(oldWidget)) return false;
    dom.dataset.from = String(this.from);
    return true;
  }
  toDOM(view) {
    const el = document.createElement('div');
    el.className = 'cm-mermaid';
    el.dataset.from = String(this.from);
    el.textContent = '正在绘制图表…';
    const enterEdit = () => {
      if (view.state.readOnly) return;
      let anchor = Number(el.dataset.from ?? this.from);
      try {
        anchor = view.posAtDOM(el);
      } catch {
        /* fallback */
      }
      anchor = Math.max(0, Math.min(anchor, view.state.doc.length));
      view.dispatch({ selection: { anchor }, scrollIntoView: true });
      view.focus();
    };
    const onFallbackMouseDown = (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      enterEdit();
    };
    el.addEventListener('mousedown', onFallbackMouseDown);

    const dark = document.body.dataset.mode === 'dark';
    const id = 'mmd-' + ++mermaidSeq;
    loadMermaid()
      .then((mermaid) => {
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          theme: dark ? 'dark' : 'default',
          fontFamily: 'inherit',
          flowchart: { useMaxWidth: false },
          sequence: { useMaxWidth: false },
          gantt: { useMaxWidth: false },
          class: { useMaxWidth: false },
          state: { useMaxWidth: false },
          er: { useMaxWidth: false },
          journey: { useMaxWidth: false },
        });
        // 必须传入离屏容器：否则 Mermaid 会在 body 下自行创建一个 div 来渲染。
        // body 是 flex 列容器，那个临时 div 会占据文档流、压缩 #app，
        // 表现为滚动经过流程图时状态栏上移、窗口底部多出一块空白。
        const scratch = document.createElement('div');
        scratch.style.cssText =
          'position:fixed;left:-10000px;top:0;width:1200px;visibility:hidden;pointer-events:none;';
        document.body.appendChild(scratch);
        return mermaid
          .render(id, this.code, scratch)
          .finally(() => scratch.remove());
      })
      .then(({ svg }) => {
        if (!el.isConnected) return;
        el.removeEventListener('mousedown', onFallbackMouseDown);
        const cleanup = mountInteractiveMermaid(el, svg, {
          onEditSource: enterEdit,
          onLayoutChange: () => view.requestMeasure?.(),
        });
        mermaidCleanups.set(el, cleanup);
      })
      .catch((err) => {
        if (!el.isConnected) return;
        el.classList.add('is-broken');
        el.textContent = '图表没有画出来（点击编辑源码）：' + (err && err.message ? err.message : err);
        view.requestMeasure?.();
      });
    return el;
  }
  destroy(dom) {
    const cleanup = mermaidCleanups.get(dom);
    if (cleanup) {
      cleanup();
      mermaidCleanups.delete(dom);
    }
  }
  ignoreEvent() {
    return true;
  }
}

export class FrontMatterWidget extends WidgetType {
  constructor(fields, from) {
    super();
    this.fields = fields;
    this.from = from;
  }
  eq(other) {
    return JSON.stringify(other.fields) === JSON.stringify(this.fields);
  }
  toDOM(view) {
    const el = document.createElement('div');
    el.className = 'cm-frontmatter';
    const title = document.createElement('div');
    title.className = 'cm-frontmatter-title';
    title.textContent = '文首信息';
    el.appendChild(title);
    if (!this.fields.length) {
      const empty = document.createElement('div');
      empty.className = 'cm-frontmatter-empty';
      empty.textContent = '还没有字段';
      el.appendChild(empty);
    } else {
      for (const field of this.fields) {
        const row = document.createElement('div');
        row.className = 'cm-frontmatter-row';
        const key = document.createElement('span');
        key.textContent = field.key;
        const value = document.createElement('span');
        value.textContent = field.value || '—';
        row.append(key, value);
        el.appendChild(row);
      }
    }
    el.addEventListener('mousedown', (e) => {
      e.preventDefault();
      if (view.state.readOnly) return;
      view.dispatch({ selection: { anchor: this.from }, scrollIntoView: true });
      view.focus();
    });
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

export class FootnoteRefWidget extends WidgetType {
  constructor(id) {
    super();
    this.id = id;
  }
  eq(other) {
    return other.id === this.id;
  }
  toDOM(view) {
    const el = document.createElement('sup');
    el.className = 'cm-fn-ref';
    el.textContent = this.id;
    el.title = '跳到脚注 ' + this.id;
    el.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const doc = view.state.doc;
      for (let n = 1; n <= doc.lines; n++) {
        const def = footnoteDef(doc.line(n).text);
        if (def && def.id === this.id) {
          const pos = doc.line(n).from;
          view.dispatch({ selection: { anchor: pos }, scrollIntoView: true });
          view.focus();
          return;
        }
      }
    });
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

export class FootnoteDefWidget extends WidgetType {
  constructor(id, text, from) {
    super();
    this.id = id;
    this.text = text;
    this.from = from;
  }
  sameContent(other) {
    return !!other && other.id === this.id && other.text === this.text;
  }
  eq(other) {
    return other.from === this.from && this.sameContent(other);
  }
  updateDOM(dom, _view, oldWidget) {
    if (!(oldWidget instanceof FootnoteDefWidget) || !this.sameContent(oldWidget)) return false;
    dom.dataset.from = String(this.from);
    return true;
  }
  toDOM(view) {
    const el = document.createElement('div');
    el.className = 'cm-fn-def';
    el.dataset.from = String(this.from);
    const mark = document.createElement('sup');
    mark.textContent = this.id;
    const body = document.createElement('span');
    body.textContent = this.text || '（空脚注）';
    el.append(mark, body);
    el.addEventListener('mousedown', (e) => {
      e.preventDefault();
      if (view.state.readOnly) return;
      let anchor = Number(el.dataset.from ?? this.from);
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
