/**
 * 代码块横向整块同步滚动与底部滚动条插件（data-code-wrap="0" 时生效）：
 * - CodeMirror 6 中代码块的每一行都是独立 `.cm-line`，单行 `overflow-x: auto` 会导致每行各自滚动或滚动条被隐藏。
 * - 本插件按连续 `.cm-code-line` 正文行分组，通过 `::after` 同步同块所有行的 `scrollWidth`，
 *   在 `view.scrollDOM` 叠加层底部挂载真实可拖拽横向滚动条，并同步：
 *   1. 拖拽底部滚动条 -> 整块所有行同步横向滚动 + 左侧行号列固定不漂移；
 *   2. 触控板双指横滑 / Shift+滚轮 -> 整块平滑横向滚动；
 *   3. 光标右移或输入超出右边界 -> 自动反向同步整块与底部滚动条位置。
 */
import { ViewPlugin } from '@codemirror/view';
import { syntaxTree } from '@codemirror/language';

const BODY_SELECTOR = '.cm-line.cm-code-line:not(.cm-fence-open):not(.cm-fence-close)';

/**
 * 将同一次扫描到的 DOM 代码行按连续代码块分组（遇到非代码正文行即断开）。
 * 纯函数，便于单测验证分组与边界行为。
 */
export function groupCodeBodyLines(contentChildren) {
  const groups = [];
  let cur = null;
  for (const el of contentChildren || []) {
    const cls = el?.classList;
    const isCodeBody =
      !!cls &&
      cls.contains('cm-line') &&
      cls.contains('cm-code-line') &&
      !cls.contains('cm-fence-open') &&
      !cls.contains('cm-fence-close');
    if (isCodeBody) {
      if (!cur || cls.contains('cm-code-body-first')) {
        cur = [];
        groups.push(cur);
      }
      cur.push(el);
      if (cls.contains('cm-code-body-last')) {
        cur = null;
      }
    } else {
      cur = null;
    }
  }
  return groups;
}

/** 计算水平滚轮增量（支持触控板 deltaX 与 Windows Shift+滚轮 deltaY）。 */
export function resolveHorizontalWheelDelta(event) {
  if (!event) return 0;
  const dx = Number(event.deltaX) || 0;
  const dy = Number(event.deltaY) || 0;
  if (Math.abs(dx) > 0.5) return dx;
  if (event.shiftKey && Math.abs(dy) > 0.5) return dy;
  return 0;
}

export const codeHorizontalScroll = ViewPlugin.fromClass(
  class CodeHorizontalScrollPlugin {
    constructor(view) {
      this.view = view;
      this.rafId = 0;
      this.restoreQueued = false;
      this.syncing = false;
      this.blocks = []; // Array<{ lines, padRs, bar, maxOverflow, scrollLeft }>
      this.lineToBlock = new WeakMap();
      this.savedScrollByLine = new WeakMap();
      this.expectedLineScroll = new WeakMap();
      this.expectedBarScroll = new WeakMap();

      this.layer = document.createElement('div');
      this.layer.className = 'cm-code-hscroll-layer';
      this.layer.setAttribute('aria-hidden', 'true');
      view.scrollDOM.appendChild(this.layer);

      this.onContentScroll = (e) => {
        if (this.syncing) return;
        const target = e.target;
        if (!(target instanceof Element) || !target.classList.contains('cm-code-line')) return;
        if (this.expectedLineScroll.has(target)) {
          const exp = this.expectedLineScroll.get(target);
          this.expectedLineScroll.delete(target);
          if (Math.abs(target.scrollLeft - exp) <= 1) return;
        }
        if (target.scrollWidth <= target.clientWidth + 1) return;
        const block = this.lineToBlock.get(target);
        if (!block) return;
        if (Math.abs(target.scrollLeft - block.scrollLeft) <= 0.5) return;
        this.applyBlockScroll(block, target.scrollLeft, target);
      };

      this.onWheel = (e) => {
        if (!this.isWrapOff()) return;
        const delta = resolveHorizontalWheelDelta(e);
        if (!delta) return;
        const target = e.target instanceof Element ? e.target.closest(BODY_SELECTOR) : null;
        if (!target) return;
        const block = this.lineToBlock.get(target);
        if (!block || block.maxOverflow <= 0) return;
        const next = Math.max(0, Math.min(block.maxOverflow, block.scrollLeft + delta));
        if (Math.abs(next - block.scrollLeft) > 0.25 || e.shiftKey) {
          e.preventDefault();
          e.stopPropagation();
          this.applyBlockScroll(block, next, null);
        }
      };

      view.contentDOM.addEventListener('scroll', this.onContentScroll, true);
      view.dom.addEventListener('wheel', this.onWheel, { passive: false });

      this._docEl = typeof document !== 'undefined' ? document.documentElement : null;
      this._wrapOff = this._docEl?.dataset?.codeWrap === '0';
      this.attrObserver =
        typeof MutationObserver !== 'undefined' && this._docEl
          ? new MutationObserver(() => {
              this._wrapOff = this._docEl?.dataset?.codeWrap === '0';
              this.scheduleSync();
            })
          : null;
      this.attrObserver?.observe(this._docEl, {
        attributes: true,
        attributeFilter: ['data-code-wrap', 'data-code-ln'],
      });

      this.lastObservedWidth = view.scrollDOM.clientWidth;
      this.resizeObserver =
        typeof ResizeObserver !== 'undefined'
          ? new ResizeObserver((entries) => {
              const entry = entries[0];
              const nextW = entry ? Math.round(entry.contentRect.width) : view.scrollDOM.clientWidth;
              if (Math.abs(nextW - this.lastObservedWidth) < 1) return;
              this.lastObservedWidth = nextW;
              this.scheduleSync();
            })
          : null;
      this.resizeObserver?.observe(view.scrollDOM);

      this.scheduleSync();
    }

    isWrapOff() {
      const docEl = typeof document !== 'undefined' ? document.documentElement : null;
      if (docEl !== this._docEl || !this.attrObserver) {
        this._docEl = docEl;
        this._wrapOff = docEl?.dataset?.codeWrap === '0';
      }
      return this._wrapOff;
    }

    applyBlockScroll(block, rawLeft, sourceEl) {
      // CM6 重建行节点时原 block.lines 可能脱链，先重建分组再同步
      if (block.lines.some((line) => !line.isConnected)) {
        this.sync();
        return;
      }
      const next = Math.max(0, Math.min(block.maxOverflow, Math.round(rawLeft)));
      block.scrollLeft = next;
      if (!this.savedScrollByLine) this.savedScrollByLine = new WeakMap();
      this.syncing = true;
      try {
        if (block.bar && block.bar !== sourceEl && Math.abs(block.bar.scrollLeft - next) > 0.5) {
          block.bar.scrollLeft = next;
          this.expectedBarScroll.set(block.bar, Math.round(block.bar.scrollLeft));
        }
        for (let i = 0; i < block.lines.length; i++) {
          const line = block.lines[i];
          this.savedScrollByLine.set(line, next);
          // CM6 的 setAttrs() 在选区/高亮变化时会清空 .cm-line 的内联 style，滚动前必须补回 --code-pad-r
          const padR = block.padRs?.[i] || 0;
          if (padR > 0 && line.style.getPropertyValue('--code-pad-r') !== `${padR}px`) {
            line.style.setProperty('--code-pad-r', `${padR}px`);
          }
          if (line !== sourceEl && Math.abs(line.scrollLeft - next) > 0.5) {
            line.scrollLeft = next;
            this.expectedLineScroll.set(line, Math.round(line.scrollLeft));
          } else if (line === sourceEl && line.scrollLeft > block.maxOverflow + 0.5) {
            line.scrollLeft = next;
            this.expectedLineScroll.set(line, Math.round(line.scrollLeft));
          }
          // 必须使用每行真实生效后的 scrollLeft 补偿 ::before，确保序号列永远钉死在左缘 x=0
          const actual = Math.round(line.scrollLeft);
          line.style.setProperty('--code-scroll-x', `${actual}px`);
        }
      } finally {
        this.syncing = false;
      }
    }

    scheduleRestore() {
      if (this.restoreQueued) return;
      this.restoreQueued = true;
      queueMicrotask(() => {
        this.restoreQueued = false;
        this.restoreLineStyles();
      });
    }

    /**
     * CM6 在 docView.update()（位于 ViewPlugin.update() 之后）会对重建的 LineTile 调用 setAttrs()，
     * 清除 .cm-line 上未声明在 LineDecoration 中的内联 style（包括 --code-pad-r / --code-scroll-x）。
     * 在微任务阶段（浏览器绘制之前）轻量恢复内联变量与 scrollLeft，避免短行失去可滚宽度。
     */
    restoreLineStyles() {
      if (!this.view.contentDOM.isConnected || !this.isWrapOff()) return;
      if (!this.blocks.length) return;
      for (const block of this.blocks) {
        for (let i = 0; i < block.lines.length; i++) {
          const line = block.lines[i];
          if (!line.isConnected) {
            this.scheduleSync();
            return;
          }
          const padR = block.padRs?.[i] || 0;
          const padVal = `${padR}px`;
          if (padR > 0 && line.style.getPropertyValue('--code-pad-r') !== padVal) {
            line.style.setProperty('--code-pad-r', padVal);
          }
          const target = block.scrollLeft;
          if (target > 0 && Math.abs(line.scrollLeft - target) > 0.5) {
            line.scrollLeft = target;
            this.expectedLineScroll.set(line, Math.round(line.scrollLeft));
          }
          const actual = Math.round(line.scrollLeft);
          const xVal = `${actual}px`;
          if (line.style.getPropertyValue('--code-scroll-x') !== xVal) {
            line.style.setProperty('--code-scroll-x', xVal);
          }
        }
      }
    }

    scheduleSync() {
      if (this.rafId) return;
      this.rafId = requestAnimationFrame(() => {
        this.rafId = 0;
        this.sync();
      });
    }

    clearAll() {
      this.blocks = [];
      this.lineToBlock = new WeakMap();
      this.layer.textContent = '';
      for (const el of this.view.contentDOM.querySelectorAll(BODY_SELECTOR)) {
        el.style.removeProperty('--code-pad-r');
        el.style.removeProperty('--code-scroll-x');
        if (el.scrollLeft !== 0) el.scrollLeft = 0;
      }
    }

    sync() {
      if (!this.view.contentDOM.isConnected) return;
      if (!this.isWrapOff()) {
        if (this.layer.childNodes.length || this.blocks.length) {
          this.clearAll();
        }
        return;
      }

      const groups = groupCodeBodyLines(this.view.contentDOM.children);
      this.blocks = [];
      this.lineToBlock = new WeakMap();
      this.layer.textContent = '';
      if (!groups.length) return;

      const scrollDOM = this.view.scrollDOM;
      const scrollRect = scrollDOM.getBoundingClientRect();
      const scrollTop = scrollDOM.scrollTop;
      const scrollLeftBase = scrollDOM.scrollLeft;

      if (!this.savedScrollByLine) this.savedScrollByLine = new WeakMap();
      // 先在清零 --code-pad-r 前记录每组当前已滚距离，避免清零触发浏览器把短行 scrollLeft 夹回 0
      const preScrolls = groups.map((lines) => {
        let current = 0;
        let saved = 0;
        for (const l of lines) {
          if (l.scrollLeft > current) current = l.scrollLeft;
          const prev = this.savedScrollByLine.get(l) || 0;
          if (prev > saved) saved = prev;
        }
        return current || saved;
      });

      // 第一步：统一清零合成宽度，再批量测量每组真实内容宽度，避免读写交错导致多次重排
      for (const lines of groups) {
        for (const l of lines) {
          l.style.setProperty('--code-pad-r', '0px');
        }
      }

      const measured = groups.map((lines, gIdx) => {
        let clientWidth = 0;
        let maxScrollWidth = 0;
        const lineScrollWidths = [];
        for (const l of lines) {
          const cw = l.clientWidth;
          const sw = l.scrollWidth;
          lineScrollWidths.push(sw);
          if (cw > clientWidth) clientWidth = cw;
          if (sw > maxScrollWidth) maxScrollWidth = sw;
        }
        const lastRect = lines[lines.length - 1].getBoundingClientRect();
        return {
          lines,
          lineScrollWidths,
          clientWidth,
          maxScrollWidth,
          maxOverflow: Math.max(0, maxScrollWidth - clientWidth),
          initialScroll: preScrolls[gIdx] || 0,
          lastRect,
        };
      });

      // 第二步：仅对存在超长行的代码块同步统一滚动宽度并挂载底部可拖拽滚动条
      const frag = document.createDocumentFragment();
      for (const info of measured) {
        if (info.maxOverflow <= 2 || info.clientWidth <= 40) {
          for (const l of info.lines) {
            l.style.removeProperty('--code-pad-r');
            l.style.removeProperty('--code-scroll-x');
            if (l.scrollLeft !== 0) l.scrollLeft = 0;
          }
          continue;
        }

        const barWidth = Math.max(40, info.clientWidth - 12);
        const spacerWidth = barWidth + info.maxOverflow;
        const bar = document.createElement('div');
        bar.className = 'cm-code-hscroll';
        bar.style.left = `${Math.round(info.lastRect.left - scrollRect.left + scrollLeftBase + 7)}px`;
        bar.style.top = `${Math.round(info.lastRect.bottom - scrollRect.top + scrollTop - 13)}px`;
        bar.style.width = `${barWidth}px`;

        const spacer = document.createElement('div');
        spacer.className = 'cm-code-hscroll-spacer';
        spacer.style.width = `${spacerWidth}px`;
        bar.appendChild(spacer);

        const padRs = [];
        const block = {
          lines: info.lines,
          padRs,
          bar,
          maxOverflow: info.maxOverflow,
          scrollLeft: Math.min(info.initialScroll, info.maxOverflow),
        };

        bar.addEventListener('mousedown', (e) => e.stopPropagation());
        bar.addEventListener('scroll', () => {
          if (this.syncing) return;
          if (this.expectedBarScroll.has(bar)) {
            const exp = this.expectedBarScroll.get(bar);
            this.expectedBarScroll.delete(bar);
            if (Math.abs(bar.scrollLeft - exp) <= 1) return;
          }
          this.applyBlockScroll(block, bar.scrollLeft, bar);
        });

        for (let i = 0; i < info.lines.length; i++) {
          const l = info.lines[i];
          // 短行通过行内 ::after 补齐右侧可滚宽度，确保整块所有行都能滚动到 maxOverflow 并保持列对齐
          const padR = info.lineScrollWidths[i] < info.maxScrollWidth ? info.maxScrollWidth : 0;
          padRs.push(padR);
          l.style.setProperty('--code-pad-r', `${padR}px`);
          this.lineToBlock.set(l, block);
        }

        frag.appendChild(bar);
        this.blocks.push(block);
      }

      this.layer.appendChild(frag);
      for (const block of this.blocks) {
        this.applyBlockScroll(block, block.scrollLeft, null);
      }
    }

    update(vu) {
      if (!this.isWrapOff()) {
        if (this.layer.childNodes.length || this.blocks.length) {
          this.scheduleSync();
        }
        return;
      }
      const treeChanged = syntaxTree(vu.startState) !== syntaxTree(vu.state);
      if (vu.docChanged || vu.viewportChanged || vu.geometryChanged || treeChanged) {
        this.scheduleSync();
      }
      if (
        this.blocks.length &&
        (vu.selectionSet || vu.focusChanged || treeChanged || vu.docChanged || vu.transactions.length > 0)
      ) {
        this.scheduleRestore();
      }
    }

    destroy() {
      if (this.rafId) cancelAnimationFrame(this.rafId);
      this.view.contentDOM.removeEventListener('scroll', this.onContentScroll, true);
      this.view.dom.removeEventListener('wheel', this.onWheel);
      this.attrObserver?.disconnect();
      this.resizeObserver?.disconnect();
      this.layer.remove();
    }
  },
);
