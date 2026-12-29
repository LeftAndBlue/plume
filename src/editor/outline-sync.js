/**
 * 大纲数据计算、当前章节追踪与跳转（从 runtime.js 抽离）。
 * 渲染由 Vue OutlinePanel 组件负责，这里负责数据同步与滚动跟随计算。
 */
import { EditorView } from '@codemirror/view';
import { buildOutline } from './outline.js';
import { unfoldCurrentHeading } from './heading-fold.js';
import { blinkLine } from './widgets.js';

export function createOutlineSync({
  shell,
  getActiveView,
  getPrimaryView,
  sidebarVisible,
  sideView,
  recordJumpOrigin,
}) {
  let outlineTimer = null;
  /* 大纲条目（pos/parent），当前章节计算用；展示数据在 Pinia 里 */
  let outlineItems = [];
  const outlineSpyBoundViews = new WeakSet();
  let outlineMeasurePending = false;
  /** 折叠状态以 Pinia 为准（组件切换后调 refreshOutline 重算）。 */
  let outlineCollapsed = new Set();

  /**
   * 文档增删时立刻映射缓存的标题偏移，避免 200ms 防抖重扫前用旧 pos 对比新光标导致高亮来回跳动。
   */
  function mapOutlinePositions(changes) {
    if (!changes || typeof changes.mapPos !== 'function' || !outlineItems.length) return;
    const oldLen = typeof changes.length === 'number' ? changes.length : Infinity;
    for (const it of outlineItems) {
      it.pos = changes.mapPos(Math.min(Math.max(0, it.pos), oldLen), 1);
    }
    if (Array.isArray(shell.outlineItems) && shell.outlineItems.length === outlineItems.length) {
      for (let i = 0; i < outlineItems.length; i++) {
        shell.outlineItems[i].pos = outlineItems[i].pos;
      }
    }
  }

  function scheduleOutline(changes) {
    mapOutlinePositions(changes);
    clearTimeout(outlineTimer);
    outlineTimer = setTimeout(renderOutline, 200);
  }

  function outlineKeys(items) {
    const stack = [];
    const counts = new Map();
    return items.map((it) => {
      while (stack.length && stack[stack.length - 1].level >= it.level) stack.pop();
      const parent = stack.map((s) => s.level + ':' + s.text).join('/');
      const id = parent + '|' + it.level + ':' + it.text;
      const n = counts.get(id) || 0;
      counts.set(id, n + 1);
      stack.push({ level: it.level, text: it.text });
      return id + '#' + n;
    });
  }

  function outlineMeta(items, keys) {
    const stack = [];
    return items.map((it, i) => {
      while (stack.length && items[stack[stack.length - 1]].level >= it.level) stack.pop();
      const parent = stack.length ? stack[stack.length - 1] : -1;
      const hidden = stack.some((idx) => outlineCollapsed.has(keys[idx]));
      const hasChild = i + 1 < items.length && items[i + 1].level > it.level;
      stack.push(i);
      return { parent, hidden, hasChild, key: keys[i] };
    });
  }

  /**
   * 纯读：当前章节在 outlineItems 里的下标（-1 = 还在第一个标题之上）。
   */
  function currentHeadingIndex(targetView = getActiveView()) {
    const head = targetView.state.selection.main.head;
    const scroller = targetView.scrollDOM;
    const top = scroller.scrollTop;
    const bottom = top + scroller.clientHeight;
    const max = targetView.state.doc.length;
    const headBlock = targetView.lineBlockAt(Math.min(head, max));
    const caretVisible = headBlock.bottom > top + 2 && headBlock.top < bottom - 2;
    if (caretVisible) {
      let lo = 0;
      let hi = outlineItems.length - 1;
      let cur = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (outlineItems[mid].pos <= head) {
          cur = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      return cur;
    }
    const atEnd = top + scroller.clientHeight >= scroller.scrollHeight - 2;
    const probe = atEnd ? bottom - 8 : top + 8;
    let lo = 0;
    let hi = outlineItems.length - 1;
    let cur = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const blk = targetView.lineBlockAt(Math.min(outlineItems[mid].pos, max));
      if (blk.top <= probe) {
        cur = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return cur;
  }

  function paintOutlineCurrent(cur) {
    // 当前项被折叠时点亮最近的可见父级；可见性与滚动跟随由 OutlinePanel 负责。
    let shown = cur;
    const items = shell.outlineItems;
    while (shown >= 0 && items[shown]?.hidden) shown = outlineItems[shown].parent;
    shell.setOutlineCurrent(shown);
  }

  /**
   * 滚动/移光标后点亮当前章节。读 layout 必须走 requestMeasure。
   */
  function syncOutlineCurrent() {
    if (!outlineItems.length || outlineMeasurePending) return;
    const floatingTocVisible = !sidebarVisible() && !shell.splitPath && !shell.sourceMode && outlineItems.length >= 2;
    if (!floatingTocVisible && (!sidebarVisible() || sideView() !== 'outline')) return;
    const av = getActiveView();
    outlineMeasurePending = true;
    av.requestMeasure({
      read: () => {
        outlineMeasurePending = false;
        return currentHeadingIndex(av);
      },
      write: (cur) => paintOutlineCurrent(cur),
    });
  }

  function bindOutlineSpy(targetView = getActiveView()) {
    if (!targetView || outlineSpyBoundViews.has(targetView)) return;
    outlineSpyBoundViews.add(targetView);
    let lastFire = 0;
    let trailingTimer = 0;
    const onScroll = () => {
      const now = Date.now();
      const elapsed = now - lastFire;
      if (elapsed >= 80) {
        if (trailingTimer) {
          clearTimeout(trailingTimer);
          trailingTimer = 0;
        }
        lastFire = now;
        syncOutlineCurrent();
      } else if (!trailingTimer) {
        trailingTimer = setTimeout(() => {
          trailingTimer = 0;
          if (!targetView.dom?.isConnected) return;
          lastFire = Date.now();
          syncOutlineCurrent();
        }, 80 - elapsed);
      }
    };
    targetView.scrollDOM.addEventListener('scroll', onScroll, {
      passive: true,
    });
  }

  function renderOutline() {
    const av = getActiveView();
    outlineCollapsed = new Set(
      Object.keys(shell.outlineCollapsed).filter((k) => shell.outlineCollapsed[k]),
    );
    const items = buildOutline(av.state);
    const meta = outlineMeta(items, outlineKeys(items));
    outlineItems = items.map((it, i) => ({ pos: it.pos, parent: meta[i].parent }));
    shell.setOutline(
      items.map((it, i) => ({
        level: it.level,
        text: it.text,
        pos: it.pos,
        key: meta[i].key,
        parent: meta[i].parent,
        hasChild: meta[i].hasChild,
        hidden: meta[i].hidden,
      })),
    );
    bindOutlineSpy(av);
    syncOutlineCurrent();
  }

  /** 大纲点击跳转（OutlinePanel 调用）：中间的标题放到正文区正中。 */
  function outlineJump(pos, index) {
    const av = getActiveView();
    if (av === getPrimaryView()) recordJumpOrigin();
    const safePos = Math.max(0, Math.min(pos, av.state.doc.length));
    const isFirstLine = index === 0 && av.state.doc.lineAt(safePos).number === 1;
    // 先聚焦再改选区，确保 CM 同步写入 DOM Selection
    av.contentDOM.focus({ preventScroll: true });
    av.dispatch({
      selection: { anchor: safePos },
      effects: EditorView.scrollIntoView(safePos, {
        y: index === 0 ? 'start' : 'center',
        yMargin: isFirstLine ? 80 : 56,
      }),
    });
    unfoldCurrentHeading(av);
    if (isFirstLine) {
      av.scrollDOM.scrollTo({ top: 0 });
    }
    blinkLine(av, safePos);
  }

  return {
    scheduleOutline,
    renderOutline,
    syncOutlineCurrent,
    outlineJump,
  };
}
