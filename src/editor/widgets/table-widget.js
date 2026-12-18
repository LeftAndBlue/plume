import { WidgetType } from '@codemirror/view';
import { cancelCellEditor, commitCellEditor, editTable, openCellEditor, tableCursorAt } from '../table-edit.js';
import { renderInline, isTexReady } from '../inline-text.js';
import {
  MIN_COL_WIDTH,
  computeTableColumnLayout,
  resizeAdjacentColumns,
  setAlignCols,
  setTableColumnWidths,
} from '../table-model.js';
import {
  bindTableSelectionDismiss,
  clearTableSelection,
  getTableSelection,
  paintTableSelection,
  selectedCols,
  setTableSelection,
  tableSelectionBounds,
} from '../table-selection.js';
import { currentDocBase, docBaseField, resolveSrc } from './widget-utils.js';

bindTableSelectionDismiss();

/* ---------------- 表格 ---------------- */

export class TableWidget extends WidgetType {
  /**
   * @param {Array<{cells: Array<{text: string, raw: string, from: number, to: number}>}>} rows
   * @param {string[]} aligns
   * @param {number} from 表格首行起点
   * @param {number} to   表格末行终点
   * @param {number} lineNo 表格首行行号（用于提交后按行号重新定位）
   * @param {string[]} [delimiters] Markdown 分隔行各列原始文本（用于读取显式列宽）
   */
  constructor(rows, aligns, from, to, lineNo, delimiters = []) {
    super();
    this.rows = rows;
    this.aligns = aligns;
    this.from = from;
    this.to = to;
    this.lineNo = lineNo;
    this.delimiters = Array.isArray(delimiters) ? delimiters : [];
    this.cols = rows.reduce((n, r) => Math.max(n, r.cells.length), 0);
    // 单元格里的公式依赖 katex；懒加载就绪前后渲染结果不同，eq 要能区分。
    this.texReady = isTexReady();
  }
  get estimatedHeight() {
    return 32 + Math.max(1, this.rows.length) * 42;
  }
  sameContent(other) {
    if (
      !other ||
      other.texReady !== this.texReady ||
      other.rows.length !== this.rows.length ||
      other.cols !== this.cols ||
      other.aligns.length !== this.aligns.length ||
      other.delimiters.length !== this.delimiters.length
    ) {
      return false;
    }
    for (let i = 0; i < this.aligns.length; i++) {
      if (other.aligns[i] !== this.aligns[i]) return false;
    }
    for (let i = 0; i < this.delimiters.length; i++) {
      if (other.delimiters[i] !== this.delimiters[i]) return false;
    }
    for (let r = 0; r < this.rows.length; r++) {
      const a = this.rows[r].cells;
      const b = other.rows[r].cells;
      if (a.length !== b.length) return false;
      for (let c = 0; c < a.length; c++) {
        if (a[c].text !== b[c].text || a[c].raw !== b[c].raw) return false;
      }
    }
    return true;
  }
  eq(other) {
    return (
      other.from === this.from &&
      other.to === this.to &&
      other.lineNo === this.lineNo &&
      this.sameContent(other)
    );
  }
  updateDOM(wrap, _view, oldWidget) {
    // CM6 仅在 eq() 为 false 时调用 updateDOM：
    // 只有「表格内容/对齐/列宽未变、仅因上方编辑导致坐标偏移」时才原地刷新坐标并复用 DOM；
    // 一旦内容或结构有变化必须返回 false，让 CM6 立刻重绘 toDOM()。
    if (!(oldWidget instanceof TableWidget) || !this.sameContent(oldWidget)) return false;
    wrap.dataset.line = String(this.lineNo);
    wrap.dataset.from = String(this.from);
    wrap.dataset.to = String(this.to);
    const trs = wrap.querySelectorAll('tr');
    for (let r = 0; r < this.rows.length && r < trs.length; r++) {
      const cells = this.rows[r].cells;
      const tds = trs[r].children;
      for (let c = 0; c < cells.length && c < tds.length; c++) {
        const cell = tds[c];
        if (cell && cell._cell) {
          cell._cell.from = cells[c].from;
          cell._cell.to = cells[c].to;
          cell._cell.tableLine = this.lineNo;
          cell._cell.tableTo = this.to;
        }
      }
    }
    return true;
  }
  destroy(wrap) {
    if (typeof wrap?._plumeTableCleanup === 'function') {
      wrap._plumeTableCleanup();
      wrap._plumeTableCleanup = null;
    }
  }
  toDOM(view) {
    const wrap = document.createElement('div');
    wrap.className = 'cm-table-wrap';
    wrap.title = '点击单元格编辑，Tab 切换，Shift+Enter 格内换行，拖动表头边缘调列宽';
    wrap.dataset.line = String(this.lineNo);
    wrap.dataset.from = String(this.from);
    wrap.dataset.to = String(this.to);

    const currentLineNo = () => Number(wrap.dataset.line || this.lineNo);
    const cleanups = new Set();
    wrap._plumeTableCleanup = () => {
      for (const fn of cleanups) fn();
      cleanups.clear();
    };
    // 光标位置随点击更新：工具条按钮必须作用于「刚点的那一格」，
    // 而不是渲染 widget 时的快照（否则点第三行可能加到第二行上）。
    let cursor = tableCursorAt(currentLineNo());
    const bar = document.createElement('div');
    bar.className = 'cm-table-toolbar';
    bar.addEventListener('mousedown', (e) => e.stopPropagation());
    const act = (mutate) => {
      if (view.state.readOnly) return;
      editTable(view, currentLineNo(), mutate).catch(() => {});
    };
    const alignNow = this.aligns[cursor.col] || '';
    const svg = (paths) => {
      const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      el.setAttribute('width', '14');
      el.setAttribute('height', '14');
      el.setAttribute('viewBox', '0 0 24 24');
      el.setAttribute('fill', 'none');
      el.setAttribute('stroke', 'currentColor');
      el.setAttribute('stroke-width', '1.8');
      el.setAttribute('stroke-linecap', 'round');
      el.setAttribute('stroke-linejoin', 'round');
      el.setAttribute('aria-hidden', 'true');
      el.innerHTML = paths;
      return el;
    };
    const iconBtn = (icon, title, onClick, on) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'cm-table-btn' + (on ? ' is-on' : '');
      b.title = title;
      b.appendChild(icon);
      b.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      b.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        onClick();
      });
      return b;
    };
    const alignIcon = (mode) =>
      svg(
        mode === 'left'
          ? '<line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="13" y2="12"/><line x1="3" y1="18" x2="17" y2="18"/>'
          : mode === 'center'
            ? '<line x1="3" y1="6" x2="21" y2="6"/><line x1="7" y1="12" x2="17" y2="12"/><line x1="5" y1="18" x2="19" y2="18"/>'
            : '<line x1="3" y1="6" x2="21" y2="6"/><line x1="11" y1="12" x2="21" y2="12"/><line x1="7" y1="18" x2="21" y2="18"/>',
      );

    // Typora 式表头工具条：左边当前列对齐，右边「更多」（整份表格菜单）与「删除表格」。
    // 插入/移动/删除行列等条目统一收在菜单里，由 runtime 维护，避免两处各写一份。
    const toolsLeft = document.createElement('div');
    toolsLeft.className = 'cm-table-tools';
    const targetCols = () => {
      const cols = selectedCols(currentLineNo());
      return cols.length ? cols : [cursor.col];
    };
    const alignLeft = iconBtn(
      alignIcon('left'),
      '左对齐（支持多选列）',
      () => act((rows) => setAlignCols(rows, targetCols(), 'left')),
      !alignNow,
    );
    const alignCenter = iconBtn(
      alignIcon('center'),
      '居中对齐（支持多选列）',
      () => act((rows) => setAlignCols(rows, targetCols(), 'center')),
      alignNow === 'center',
    );
    const alignRight = iconBtn(
      alignIcon('right'),
      '右对齐（支持多选列）',
      () => act((rows) => setAlignCols(rows, targetCols(), 'right')),
      alignNow === 'right',
    );
    toolsLeft.append(alignLeft, alignCenter, alignRight);

    /** 点击不同列或拖选多列后，对齐按钮的高亮与提示跟着目标列同步。 */
    const refreshAlign = () => {
      const cols = targetCols();
      const allLeft = cols.every((c) => !this.aligns[c] || this.aligns[c] === 'left');
      const allCenter = cols.every((c) => this.aligns[c] === 'center');
      const allRight = cols.every((c) => this.aligns[c] === 'right');
      alignLeft.classList.toggle('is-on', allLeft);
      alignCenter.classList.toggle('is-on', allCenter);
      alignRight.classList.toggle('is-on', allRight);
      const prefix = cols.length > 1 ? `选中的 ${cols.length} 列` : '当前列';
      alignLeft.title = `${prefix}左对齐`;
      alignCenter.title = `${prefix}居中`;
      alignRight.title = `${prefix}右对齐`;
    };
    refreshAlign();
    const moreBtn = iconBtn(
      svg('<circle cx="12" cy="5" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="12" cy="19" r="1.6"/>'),
      '更多表格操作',
      () => {
        // 把 contextmenu 派发到光标所在单元格，复用编辑区的表格菜单
        const trs = wrap.querySelectorAll('tr');
        const tr = trs[Math.min(cursor.row, trs.length - 1)];
        const target =
          (tr && tr.children[Math.min(cursor.col, tr.children.length - 1)]) || wrap.querySelector('th, td');
        if (!target) return;
        const rect = moreBtn.getBoundingClientRect();
        target.dispatchEvent(
          new MouseEvent('contextmenu', {
            bubbles: true,
            cancelable: true,
            button: 2,
            clientX: rect.left + 6,
            clientY: rect.bottom + 10,
          }),
        );
      },
    );
    const trashBtn = iconBtn(
      svg(
        '<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>',
      ),
      '删除表格',
      () => {
        if (view.state.readOnly) return;
        cancelCellEditor();
        clearTableSelection(currentLineNo());
        const from = Number(wrap.dataset.from);
        const to = Number(wrap.dataset.to);
        if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to > view.state.doc.length || to < from) return;
        view.dispatch({ changes: { from, to, insert: '' }, selection: { anchor: from } });
      },
    );
    const toolsRight = document.createElement('div');
    toolsRight.className = 'cm-table-tools';
    toolsRight.append(moreBtn, trashBtn);
    bar.append(toolsLeft, toolsRight);
    wrap.appendChild(bar);

    const scroll = document.createElement('div');
    scroll.className = 'cm-table-scroll';
    const table = document.createElement('table');
    const layout = computeTableColumnLayout(this.rows, this.cols, this.delimiters);
    if (this.cols > 0) table.style.minWidth = layout.minTableWidth + 'px';
    const colgroup = document.createElement('colgroup');
    const colElements = [];
    const colPercents = layout.percents;
    for (let c = 0; c < this.cols; c++) {
      const col = document.createElement('col');
      const pct = colPercents[c] ?? 100 / Math.max(1, this.cols);
      col.style.width = pct.toFixed(3) + '%';
      colgroup.appendChild(col);
      colElements.push(col);
    }
    table.appendChild(colgroup);
    const thead = document.createElement('thead');
    const tbody = document.createElement('tbody');
    const selBounds = tableSelectionBounds(this.lineNo);
    const base = view?.state?.field?.(docBaseField, false) ?? currentDocBase();

    const buildRow = (r, cells, tag) => {
      const tr = document.createElement('tr');
      cells.forEach((c, i) => {
        const cell = document.createElement(tag);
        // 格子里的 `**粗**`、`` `code` ``、`$x^2$` 要渲染出来，不是把源码糊在脸上。
        // 点进格子时浮层编辑器仍然拿到原始 markdown（c.text），所见即所改。
        cell.appendChild(renderInline(c.text, { resolve: (s) => resolveSrc(s, base) }));
        // 空格子没有任何行盒，会塌成「只有 padding」的一小条，和填了内容的行
        // 差出一整行的高度。打个标记，交给 CSS 用伪元素补一行（见 base.css）。
        if (!c.text) cell.classList.add('is-empty');
        if (selBounds && r >= selBounds.r1 && r <= selBounds.r2 && i >= selBounds.c1 && i <= selBounds.c2) {
          cell.classList.add('is-selected');
        }
        // 行首把手：点一下选整行，按住拖动选连续多行。绝对定位在第一列左边缘，
        // 不新增表格列，列宽/对齐/复制逻辑都不用改。
        if (i === 0) {
          const rowsel = document.createElement('span');
          rowsel.className = 'cm-table-rowsel';
          rowsel.dataset.rowsel = String(r);
          rowsel.title = '点击选中整行，按住拖动可连续选中多行';
          cell.appendChild(rowsel);
        }
        cell.dataset.col = String(i);
        // 交付给浮层编辑器：源码区间 + 表格上下文
        cell._cell = {
          row: r,
          col: i,
          from: c.from,
          to: c.to,
          text: c.text,
          raw: c.raw,
          tableLine: this.lineNo,
          tableTo: this.to,
          rows: this.rows.length,
          cols: this.cols,
        };
        if (this.aligns[i]) cell.style.textAlign = this.aligns[i];
        if (tag === 'th' && i < this.cols - 1) {
          const handle = document.createElement('span');
          handle.className = 'cm-table-resize';
          handle.title = '拖动调整列宽';
          handle.addEventListener('mousedown', (e) => {
            if (view.state.readOnly) return;
            e.preventDefault();
            e.stopPropagation();
            commitCellEditor().catch(() => {});
            const startX = e.clientX;
            const headerCells = Array.from(thead.querySelectorAll('th'));
            let startWidths = headerCells.map((th) => th.getBoundingClientRect().width);
            const measuredTotal = startWidths.reduce((a, b) => a + b, 0);
            if (measuredTotal <= 0 || startWidths.length !== this.cols) {
              const fallbackTotal = Math.max(scroll.clientWidth || 0, this.cols * 120);
              startWidths = colPercents.map((pct) => (pct / 100) * fallbackTotal);
            }
            let currentWidths = startWidths.slice();
            let moved = false;
            wrap.classList.add('is-resizing');
            handle.classList.add('is-dragging');
            const move = (ev) => {
              const dx = ev.clientX - startX;
              if (Math.abs(dx) >= 2) moved = true;
              currentWidths = resizeAdjacentColumns(startWidths, i, dx, MIN_COL_WIDTH);
              const sum = currentWidths.reduce((a, b) => a + b, 0) || 1;
              colElements.forEach((colEl, idx) => {
                colEl.style.width = ((currentWidths[idx] / sum) * 100).toFixed(3) + '%';
              });
            };
            const cleanupResize = () => {
              window.removeEventListener('mousemove', move);
              window.removeEventListener('mouseup', up);
              window.removeEventListener('blur', up);
              cleanups.delete(cleanupResize);
            };
            const up = () => {
              cleanupResize();
              wrap.classList.remove('is-resizing');
              handle.classList.remove('is-dragging');
              if (moved) {
                act((rows) => setTableColumnWidths(rows, currentWidths, this.aligns));
              }
            };
            cleanups.add(cleanupResize);
            window.addEventListener('mousemove', move);
            window.addEventListener('mouseup', up, { once: true });
            window.addEventListener('blur', up, { once: true });
          });
          cell.appendChild(handle);
        }
        tr.appendChild(cell);
      });
      return tr;
    };

    if (this.rows.length) {
      thead.appendChild(buildRow(0, this.rows[0].cells, 'th'));
      for (let i = 1; i < this.rows.length; i++) tbody.appendChild(buildRow(i, this.rows[i].cells, 'td'));
    }
    table.appendChild(thead);
    table.appendChild(tbody);
    scroll.appendChild(table);
    wrap.appendChild(scroll);

    const paint = () => paintTableSelection(wrap, currentLineNo());
    let drag = null;

    /** 拖选时按坐标找格子；只认当前这张表，越过表格边界就忽略 */
    const cellFromPoint = (x, y) => {
      const el = document.elementFromPoint(x, y);
      const c = el instanceof Element ? el.closest('td, th') : null;
      return c && wrap.contains(c) && c._cell ? c : null;
    };
    const stopDrag = () => {
      document.removeEventListener('mousemove', onMove, true);
      document.removeEventListener('mouseup', onUp, true);
      window.removeEventListener('blur', onUp);
    };
    cleanups.add(stopDrag);
    const onMove = (ev) => {
      if (!drag) return;
      const c = cellFromPoint(ev.clientX, ev.clientY);
      if (!c) return;
      const pos = { row: c._cell.row, col: c._cell.col };
      // 同一格里的轻微抖动不算拖动，仍保留已经打开的就地编辑器
      if (drag.mode === 'cell' && !drag.moved) {
        if (pos.row === drag.start.row && pos.col === drag.start.col) return;
        drag.moved = true;
        // mousedown 时已经打开了这一格的编辑器；确认是拖动就丢掉它（内容未改），转为选区
        cancelCellEditor();
      }
      const ln = currentLineNo();
      if (drag.mode === 'row') {
        setTableSelection(ln, { row: drag.anchorRow, col: 0 }, { row: pos.row, col: this.cols - 1 });
      } else {
        setTableSelection(ln, drag.start, pos);
      }
      paint();
      refreshAlign();
    };
    const onUp = () => {
      stopDrag();
      drag = null;
    };

    wrap.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      if (e.target instanceof Element && e.target.closest('.cm-table-toolbar')) return;
      e.preventDefault();
      e.stopPropagation();
      if (view.state.readOnly) return;
      const hit = e.target instanceof Element ? e.target.closest('td, th') : null;
      if (!hit || !hit._cell) {
        // 点在表格左右留白或边框上：提交已打开的格内编辑器并清除表格选区，绝不透传给 CM6 退回源码
        commitCellEditor().catch(() => {});
        clearTableSelection(currentLineNo());
        paint();
        return;
      }
      cursor = { row: hit._cell.row, col: hit._cell.col };
      refreshAlign();

      const ln = currentLineNo();
      // 行选择只认明确的把手元素。不要用 clientX 猜「左边缘」：
      // 合成事件（自检）不带坐标，clientX=0 会把每个第一列格子都误判成把手。
      const onHandle = e.target instanceof Element && e.target.classList.contains('cm-table-rowsel');
      const prev = getTableSelection(ln);

      if (onHandle) {
        // 行首：一下选中整行；Shift 从上次锚点扩到这一行；按住拖动跨行选多行
        const anchorRow = e.shiftKey && prev ? prev.anchor.row : hit._cell.row;
        setTableSelection(ln, { row: anchorRow, col: 0 }, { row: hit._cell.row, col: this.cols - 1 });
        paint();
        refreshAlign();
        drag = { mode: 'row', anchorRow };
      } else if (e.shiftKey && prev) {
        setTableSelection(ln, prev.anchor, { row: hit._cell.row, col: hit._cell.col });
        paint();
        refreshAlign();
        drag = null;
      } else {
        drag = {
          mode: 'cell',
          start: { row: hit._cell.row, col: hit._cell.col },
          moved: false,
        };
        // 单击语义不变：按下就打开就地编辑器（透传点击坐标以直接落光标，不强行全选）
        Promise.resolve(openCellEditor(view, hit, { clientX: e.clientX, clientY: e.clientY })).catch((err) => {
          window.__cellErr = String((err && err.stack) || err);
        });
      }
      if (drag) {
        document.addEventListener('mousemove', onMove, true);
        document.addEventListener('mouseup', onUp, true);
        window.addEventListener('blur', onUp);
      }
    });
    return wrap;
  }
  ignoreEvent() {
    return true;
  }
}
