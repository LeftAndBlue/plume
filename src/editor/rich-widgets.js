import { EditorView, WidgetType } from '@codemirror/view';
import { applyMermaidThemeConfig, readCurrentMermaidThemeConfig, waitForDocumentFontsReady } from './mermaid-theme.js';
import { footnoteDef } from './rich-doc.js';
import { mountInteractiveMermaid } from './widgets/mermaid-viewer.js';
import { blinkLine } from './widgets/widget-utils.js';
import { t } from '../i18n.js';

let mermaidPromise = null;
function loadMermaid() {
  if (!mermaidPromise) {
    mermaidPromise = import('mermaid').then((mod) => {
      const mermaid = mod.default;
      mermaid.initialize({ startOnLoad: false, securityLevel: 'strict' });
      return mermaid;
    });
  }
  return mermaidPromise;
}

let mermaidSeq = 0;
let mermaidRenderQueue = Promise.resolve();
const mermaidCleanups = new WeakMap();
const mermaidHeightCache = new Map();
const mermaidSvgCache = new Map();

function rememberMermaidHeight(key, h) {
  if (!key || !(h > 0)) return;
  mermaidHeightCache.delete(key);
  mermaidHeightCache.set(key, Math.round(h));
  if (mermaidHeightCache.size > 120) {
    mermaidHeightCache.delete(mermaidHeightCache.keys().next().value);
  }
}

function rememberMermaidSvg(cacheKey, svg) {
  if (!cacheKey || !svg) return;
  mermaidSvgCache.delete(cacheKey);
  mermaidSvgCache.set(cacheKey, svg);
  if (mermaidSvgCache.size > 48) {
    mermaidSvgCache.delete(mermaidSvgCache.keys().next().value);
  }
}

/** 为复用的缓存 SVG 字符串追加唯一实例后缀，防止同页多个相同流程图共享 marker/clipPath id 冲突。 */
function instantiateCachedMermaidSvg(svgMarkup, suffix) {
  const idMap = new Map();
  let next = svgMarkup.replace(/\bid="([^"]+)"/g, (_, id) => {
    const mapped = `${id}${suffix}`;
    idMap.set(id, mapped);
    return `id="${mapped}"`;
  });
  if (!idMap.size) return next;
  next = next
    .replace(/url\((['"]?)#([^)'"]+)\1\)/g, (m, q, ref) => {
      const mapped = idMap.get(ref);
      return mapped ? `url(${q}#${mapped}${q})` : m;
    })
    .replace(/\b(xlink:href|href)="#([^"]+)"/g, (m, attr, ref) => {
      const mapped = idMap.get(ref);
      return mapped ? `${attr}="#${mapped}"` : m;
    });
  for (const [oldId, mapped] of idMap) {
    if (next.includes(`#${oldId}`)) {
      next = next.replaceAll(`#${oldId}`, `#${mapped}`);
    }
  }
  return next;
}

function enqueueMermaidRender(code, config) {
  const cfg = config || readCurrentMermaidThemeConfig();
  const cacheKey = `${cfg.key}\0${code}`;
  const cached = mermaidSvgCache.get(cacheKey);
  if (cached) return Promise.resolve(cached);

  const job = mermaidRenderQueue.then(async () => {
    const hit = mermaidSvgCache.get(cacheKey);
    if (hit) return hit;
    const mermaid = await loadMermaid();
    await waitForDocumentFontsReady();
    applyMermaidThemeConfig(mermaid, cfg, {
      scope: 'editor',
      extra: {
        flowchart: { useMaxWidth: false },
        sequence: { useMaxWidth: false },
        gantt: { useMaxWidth: false },
        class: { useMaxWidth: false },
        state: { useMaxWidth: false },
        er: { useMaxWidth: false },
        journey: { useMaxWidth: false },
      },
    });
    // 必须传入离屏容器：否则 Mermaid 会在 body 下自行创建一个 div 来渲染。
    // body 是 flex 列容器，那个临时 div 会占据文档流、压缩 #app，
    // 表现为滚动经过流程图时状态栏上移、窗口底部多出一块空白。
    const scratch = document.createElement('div');
    scratch.style.cssText =
      'position:fixed;left:-10000px;top:0;width:1200px;visibility:hidden;pointer-events:none;font-size:16px;line-height:1.4;letter-spacing:0;';
    scratch.style.fontFamily = cfg.fontFamily;
    document.body.appendChild(scratch);
    try {
      const id = 'mmd-' + ++mermaidSeq;
      const { svg } = await mermaid.render(id, code, scratch);
      rememberMermaidSvg(cacheKey, svg);
      return svg;
    } finally {
      scratch.remove();
    }
  });
  mermaidRenderQueue = job.catch(() => {});
  return job;
}

export class MermaidWidget extends WidgetType {
  constructor(code, from) {
    super();
    this.code = code;
    this.from = from;
    this.themeConfig = readCurrentMermaidThemeConfig();
    this.theme = this.themeConfig.key;
  }
  get estimatedHeight() {
    return mermaidHeightCache.get(this.code) || 220;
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

    const mountSvg = (rawSvg) => {
      el.removeEventListener('mousedown', onFallbackMouseDown);
      const uniqueSvg = instantiateCachedMermaidSvg(rawSvg, `-i${++mermaidSeq}`);
      const cleanup = mountInteractiveMermaid(el, uniqueSvg, {
        onEditSource: enterEdit,
        onLayoutChange: () => {
          const h = el.getBoundingClientRect?.().height || 0;
          if (h > 0) rememberMermaidHeight(this.code, h + 16);
          view.requestMeasure?.();
        },
      });
      mermaidCleanups.set(el, cleanup);
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
          if (!el.isConnected) return;
          const h = el.getBoundingClientRect?.().height || 0;
          if (h > 0) rememberMermaidHeight(this.code, h + 16);
        });
      }
    };

    const cfg = this.themeConfig || readCurrentMermaidThemeConfig();
    const cacheKey = `${cfg.key}\0${this.code}`;
    const cachedSvg = mermaidSvgCache.get(cacheKey);
    if (cachedSvg) {
      // 命中缓存（如虚拟滚动往返或切回标签）同步挂载，消除「正在绘制图表…」闪烁与重排版抖动
      mountSvg(cachedSvg);
      return el;
    }

    el.textContent = '正在绘制图表…';
    el.addEventListener('mousedown', onFallbackMouseDown);

    // 未命中缓存时延迟 120ms 再入队渲染，避免快速滚动掠过图表时在主线程触发大量无用绘制
    let cancelled = false;
    const timer = setTimeout(() => {
      if (cancelled || !el.isConnected) return;
      enqueueMermaidRender(this.code, cfg)
        .then((svg) => {
          if (cancelled || !el.isConnected) return;
          mountSvg(svg);
        })
        .catch((err) => {
          if (cancelled || !el.isConnected) return;
          el.classList.add('is-broken');
          el.textContent = '图表没有画出来（点击编辑源码）：' + (err && err.message ? err.message : err);
          view.requestMeasure?.();
        });
    }, 120);
    mermaidCleanups.set(el, () => {
      cancelled = true;
      clearTimeout(timer);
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

/**
 * 计算对 YAML Front Matter 中指定字段的原地更新或新增字段变更区间，
 * 无需将光标移入 Front Matter 区间即可安全写回属性，保持卡片视图不炸回裸 YAML。
 * @returns {{ from: number, to: number, insert: string } | null}
 */
export function computeFrontMatterFieldUpdate(doc, { fieldIndex = -1, key, value }) {
  if (!doc || doc.lines < 2 || !/^---\s*$/.test(doc.line(1).text.replace(/^\uFEFF/, ''))) return null;
  let endLine = -1;
  for (let n = 2; n <= doc.lines; n++) {
    if (/^(?:---|\.\.\.)\s*$/.test(doc.line(n).text)) {
      endLine = n;
      break;
    }
  }
  if (endLine < 2) return null;

  const cleanKey = String(key || '').trim().replace(/[\r\n:]/g, '');
  const cleanVal = String(value ?? '').replace(/[\r\n]/g, ' ').trim();
  if (!cleanKey) return null;

  let seenIdx = 0;
  for (let n = 2; n < endLine; n++) {
    const line = doc.line(n);
    const m = /^([^:#\s][^:]*):\s*(.*)$/.exec(line.text);
    if (!m) continue;
    const curKey = m[1].trim();
    if (seenIdx === fieldIndex || (fieldIndex < 0 && curKey === cleanKey)) {
      const nextLine = cleanVal ? `${cleanKey}: ${cleanVal}` : `${cleanKey}:`;
      if (nextLine === line.text) return null;
      return { from: line.from, to: line.to, insert: nextLine };
    }
    seenIdx++;
  }

  // 新增字段：插在结束 --- 行之前
  const closeLine = doc.line(endLine);
  const nextLine = cleanVal ? `${cleanKey}: ${cleanVal}\n` : `${cleanKey}:\n`;
  return { from: closeLine.from, to: closeLine.from, insert: nextLine };
}

export class FrontMatterWidget extends WidgetType {
  constructor(fields, from) {
    super();
    this.fields = fields;
    this.from = from;
  }
  get estimatedHeight() {
    return 56 + Math.max(1, this.fields.length) * 28;
  }
  eq(other) {
    if (!(other instanceof FrontMatterWidget) || other.fields.length !== this.fields.length) return false;
    for (let i = 0; i < this.fields.length; i++) {
      if (other.fields[i].key !== this.fields[i].key || other.fields[i].value !== this.fields[i].value) return false;
    }
    return true;
  }
  toDOM(view) {
    const el = document.createElement('div');
    el.className = 'cm-frontmatter';

    const head = document.createElement('div');
    head.className = 'cm-frontmatter-head';

    const title = document.createElement('div');
    title.className = 'cm-frontmatter-title';
    title.textContent = t('widget.frontMatterTitle');

    const actions = document.createElement('div');
    actions.className = 'cm-frontmatter-actions';

    const jumpRaw = () => {
      if (view?.state?.readOnly) return;
      view.dispatch({ selection: { anchor: this.from }, scrollIntoView: true });
      view.focus?.();
    };

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'cm-frontmatter-btn';
    addBtn.textContent = '+ ' + t('widget.frontMatterAdd');
    addBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    addBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (view?.state?.readOnly) return;
      const existing = new Set(this.fields.map((f) => f.key));
      const presets = ['tags', 'date', 'author', 'description', 'category'];
      let nextKey = presets.find((k) => !existing.has(k));
      if (!nextKey) {
        let idx = 1;
        while (existing.has(`field${idx}`)) idx++;
        nextKey = `field${idx}`;
      }
      const change = computeFrontMatterFieldUpdate(view.state.doc, {
        fieldIndex: -1,
        key: nextKey,
        value: nextKey === 'date' ? new Date().toISOString().slice(0, 10) : '',
      });
      if (change) {
        view.dispatch({ changes: change, userEvent: 'input' });
      }
    });

    const rawBtn = document.createElement('button');
    rawBtn.type = 'button';
    rawBtn.className = 'cm-frontmatter-btn';
    rawBtn.textContent = t('widget.sourceCode');
    rawBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    rawBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      jumpRaw();
    });

    actions.append(addBtn, rawBtn);
    head.append(title, actions);
    el.appendChild(head);

    if (!this.fields.length) {
      const empty = document.createElement('div');
      empty.className = 'cm-frontmatter-empty';
      empty.textContent = t('widget.frontMatterEmpty');
      empty.addEventListener('mousedown', (e) => {
        e.preventDefault();
        jumpRaw();
      });
      el.appendChild(empty);
    } else {
      this.fields.forEach((field, idx) => {
        const row = document.createElement('div');
        row.className = 'cm-frontmatter-row';
        const keyEl = document.createElement('span');
        keyEl.className = 'cm-frontmatter-key';
        keyEl.textContent = field.key;
        keyEl.title = t('widget.frontMatterEditKeyTip');
        keyEl.addEventListener('mousedown', (e) => {
          e.preventDefault();
          e.stopPropagation();
          jumpRaw();
        });

        const valEl = document.createElement('span');
        valEl.className = 'cm-frontmatter-val';
        valEl.textContent = field.value || '—';
        valEl.title = t('widget.frontMatterEditValTip');
        valEl.addEventListener('mousedown', (e) => {
          e.stopPropagation();
          if (view?.state?.readOnly) return;
          e.preventDefault();
          const input = document.createElement('input');
          input.type = 'text';
          input.className = 'cm-frontmatter-input';
          input.value = field.value || '';
          input.placeholder = field.key;
          let committed = false;
          const finish = (save) => {
            if (committed) return;
            committed = true;
            if (save && view?.state && !view.state.readOnly) {
              const change = computeFrontMatterFieldUpdate(view.state.doc, {
                fieldIndex: idx,
                key: field.key,
                value: input.value,
              });
              if (change) {
                view.dispatch({ changes: change, userEvent: 'input' });
                return;
              }
            }
            if (input.parentNode === row) row.replaceChild(valEl, input);
          };
          input.addEventListener('mousedown', (ev) => ev.stopPropagation());
          input.addEventListener('keydown', (ev) => {
            ev.stopPropagation();
            if (ev.key === 'Enter') {
              ev.preventDefault();
              finish(true);
              view.focus?.();
            } else if (ev.key === 'Escape') {
              ev.preventDefault();
              finish(false);
              view.focus?.();
            }
          });
          // 同 ImageWidget：避免 CM6 更新卸载 widget 时同步触发 blur 导致 dispatch 重入报错
          input.addEventListener('blur', () => {
            if (typeof queueMicrotask === 'function') queueMicrotask(() => finish(true));
            else finish(true);
          });
          row.replaceChild(input, valEl);
          input.focus?.();
          input.select?.();
        });

        row.append(keyEl, valEl);
        el.appendChild(row);
      });
    }
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

const footnoteOrigins = new WeakMap();
function rememberFootnoteOrigin(view, id, pos) {
  if (!view || !id || !(pos >= 0)) return;
  let map = footnoteOrigins.get(view);
  if (!map) {
    map = new Map();
    footnoteOrigins.set(view, map);
  }
  map.set(id, pos);
}

function escapeRe(s) {
  return String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 在文档正文中查找指定脚注 `[^id]` 的第一处引用位置（跳过围栏代码块与脚注定义行本身）。 */
export function findFootnoteRefPos(doc, id, skipLineNo = -1) {
  if (!doc || !id) return -1;
  const re = new RegExp(`\\[\\^${escapeRe(id)}\\](?!:)`);
  let fence = null;
  for (let n = 1; n <= doc.lines; n++) {
    const line = doc.line(n);
    const text = line.text;
    const fm = /^\s{0,3}(`{3,}|~{3,})/.exec(text);
    if (fm) {
      if (!fence) fence = { ch: fm[1][0], len: fm[1].length };
      else if (fm[1][0] === fence.ch && fm[1].length >= fence.len && /^\s*$/.test(text.slice(fm[0].length))) {
        fence = null;
      }
      continue;
    }
    if (fence || n === skipLineNo || footnoteDef(text)) continue;
    const m = re.exec(text);
    if (m) return line.from + m.index;
  }
  return -1;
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
      let refPos = view.state.selection.main.head;
      try {
        const p = view.posAtDOM(el);
        if (typeof p === 'number' && p >= 0 && p <= doc.length) refPos = p;
      } catch {
        /* fallback */
      }
      for (let n = 1; n <= doc.lines; n++) {
        const def = footnoteDef(doc.line(n).text);
        if (def && def.id === this.id) {
          const pos = doc.line(n).from;
          rememberFootnoteOrigin(view, this.id, refPos);
          if (typeof document !== 'undefined') {
            document.dispatchEvent(new CustomEvent('plume-record-jump', { detail: { pos: refPos } }));
          }
          // 不把光标落进定义行，避免编辑模式下立刻把脚注卡片炸回源码而藏掉「返回」按钮。
          view.dispatch({
            effects: EditorView.scrollIntoView(pos, { y: 'center' }),
          });
          blinkLine(view, pos);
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
  get estimatedHeight() {
    return 52;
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
    body.className = 'cm-fn-def-body';
    body.textContent = this.text || '（空脚注）';

    const back = document.createElement('button');
    back.type = 'button';
    back.className = 'cm-fn-back';
    back.textContent = '↩ 返回';
    back.title = '返回正文引用处';
    back.setAttribute('aria-label', '返回正文引用处');
    const jumpBackToRef = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const doc = view.state.doc;
      const defFrom = Math.max(0, Math.min(Number(el.dataset.from ?? this.from), doc.length));
      const defLineNo = doc.lineAt(defFrom).number;
      let targetPos = -1;
      const saved = footnoteOrigins.get(view)?.get(this.id);
      if (typeof saved === 'number' && saved >= 0 && saved <= doc.length) {
        const line = doc.lineAt(saved);
        if (line.number !== defLineNo && line.text.includes(`[^${this.id}]`)) {
          targetPos = saved;
        }
      }
      if (targetPos < 0) {
        targetPos = findFootnoteRefPos(doc, this.id, defLineNo);
      }
      if (targetPos < 0) return;
      view.dispatch({
        effects: EditorView.scrollIntoView(targetPos, { y: 'center' }),
      });
      blinkLine(view, targetPos);
    };
    back.addEventListener('mousedown', jumpBackToRef);
    back.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });

    el.append(mark, body, back);
    el.addEventListener('mousedown', (e) => {
      if (e.target instanceof Element && e.target.closest('.cm-fn-back')) return;
      e.preventDefault();
      if (view.state.readOnly) return;
      let anchor = Number(el.dataset.from ?? this.from);
      try {
        const p = view.posAtDOM(el);
        if (typeof p === 'number' && p >= 0 && p <= view.state.doc.length && footnoteDef(view.state.doc.lineAt(p).text)) {
          anchor = p;
        }
      } catch {
        /* fallback */
      }
      anchor = Math.max(0, Math.min(anchor, view.state.doc.length));
      view.contentDOM.focus({ preventScroll: true });
      view.dispatch({
        selection: { anchor },
        effects: EditorView.scrollIntoView(anchor, { y: 'nearest', yMargin: 48 }),
      });
    });
    return el;
  }
  ignoreEvent() {
    return true;
  }
}
