import { WidgetType } from '@codemirror/view';
import { StateEffect, StateField } from '@codemirror/state';
import { updateImageWidthAttr } from '../extrasText.js';
import { currentDocBase, docBaseField, resolveSrc } from './widget-utils.js';

/* ---------------- 图片 ---------------- */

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

/** 双击图片弹出灯箱大图预览（支持点击遮罩、按 Esc 关闭，以及点击切换原尺寸/适配）。 */
let activeLightbox = null;
export function openImageLightbox(src, caption = '') {
  if (!src || typeof document === 'undefined') return;
  if (activeLightbox) activeLightbox();
  const overlay = document.createElement('div');
  overlay.className = 'cm-image-lightbox';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', caption || '图片预览');

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'cm-image-lightbox-close';
  closeBtn.setAttribute('aria-label', '关闭预览');
  closeBtn.textContent = '×';

  const bigImg = document.createElement('img');
  bigImg.className = 'cm-image-lightbox-img';
  bigImg.src = src;
  bigImg.alt = caption || '';

  const bar = document.createElement('div');
  bar.className = 'cm-image-lightbox-caption';
  bar.textContent = caption || src.split(/[\\/]/).pop() || '';
  bar.hidden = !bar.textContent;

  const close = () => {
    overlay.remove();
    document.removeEventListener('keydown', onKey, true);
    if (activeLightbox === close) activeLightbox = null;
  };
  const onKey = (ev) => {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      close();
    }
  };

  bigImg.addEventListener('click', (ev) => {
    ev.stopPropagation();
    overlay.classList.toggle('is-actual');
  });
  closeBtn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    close();
  });
  overlay.addEventListener('click', close);
  document.addEventListener('keydown', onKey, true);

  overlay.append(closeBtn, bigImg, bar);
  document.body.appendChild(overlay);
  activeLightbox = close;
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

    img.addEventListener('error', () => {
      wrap.classList.add('is-broken');
      img.remove();
      handle.remove();
      sizeTip.remove();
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
        const curFrom = Number(wrap.dataset.from ?? this.from);
        const curTo = Number(wrap.dataset.to ?? this.to);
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
      const curRange = () => ({
        from: Number(wrap.dataset.from ?? this.from),
        to: Number(wrap.dataset.to ?? this.to),
      });
      const removeImage = () => {
        if (view.state.readOnly) return;
        const doc = view.state.doc;
        const r = curRange();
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
        if (raw === original) {
          if (!keepEditing) apply({ effects: setEditingImage.of(null) });
          return;
        }
        if (!raw) {
          // 仅明确清空整框并确认（回车/失焦）才删图，避免编辑 URL 中途误删
          if (keepEditing) removeImage();
          else apply({ effects: setEditingImage.of(null) });
          return;
        }
        const parsed = parseImageMd(raw);
        if (!parsed) {
          // 语法暂不完整（如漏右括号）时保留原图退出编辑，绝不静默删图
          if (!keepEditing) apply({ effects: setEditingImage.of(null) });
          return;
        }
        const insert = formatImageMd(parsed.alt, parsed.src, parsed.title, parsed.attrs);
        if (insert === original) {
          if (!keepEditing) apply({ effects: setEditingImage.of(null) });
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
      input.addEventListener('blur', () => commit(false));
      wrap.insertBefore(input, img);
      requestAnimationFrame(() => {
        if (wrap.isConnected && document.activeElement !== input) input.focus();
      });
    } else if (this.title) {
      const cap = document.createElement('span');
      cap.className = 'cm-image-title';
      cap.textContent = this.title;
      wrap.appendChild(cap);
    }

    wrap.addEventListener('mousedown', (e) => {
      if (e.target.closest && e.target.closest('.cm-image-url, .cm-image-resize')) return;
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      if (this.editing || view.state.readOnly) return;
      const curFrom = Number(wrap.dataset.from ?? this.from);
      const curTo = Number(wrap.dataset.to ?? this.to);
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
