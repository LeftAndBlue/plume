/**
 * 表格的纯数据操作。
 *
 * 行结构固定为：rows[0] 表头、rows[1] 分隔行、rows[2..] 数据行。
 * 这里不读取文档、不访问 DOM，也不派发编辑器事务；调用方负责持久化。
 */

export function buildTableMarkdown(cols, rows) {
  const clamp = (v, lo, hi) => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : lo;
  };
  const c = clamp(cols, 2, 20);
  const r = clamp(rows, 2, 30);
  const line = (cell) => '| ' + Array.from({ length: c }, (_, i) => cell(i)).join(' | ') + ' |';
  const blank = () => '';
  const lines = [line(blank), line(() => '---')];
  for (let n = 1; n < r; n++) lines.push(line(blank));
  return lines.join('\n') + '\n';
}

export function cloneTableRows(rows) {
  return rows.map((row) => row.slice());
}

/** 视觉行号（0 = 表头，1.. = 数据行）转源码数组下标（0 = 表头，2.. = 数据行）。 */
export function visualToSourceRow(visualRow) {
  return visualRow <= 0 ? 0 : visualRow + 1;
}

export function setAlign(rows, col, mode) {
  if (!rows[1] || col < 0 || col >= rows[0].length) return false;
  while (rows[1].length < rows[0].length) rows[1].push('---');
  const dashes = Math.max(3, (String(rows[1][col] || '').match(/-/g) || []).length);
  const bar = '-'.repeat(dashes);
  const spec = mode === 'center' ? `:${bar}:` : mode === 'right' ? `${bar}:` : `:${bar}`;
  rows[1][col] = spec;
  return true;
}

/** 批量为多列设置对齐方式。 */
export function setAlignCols(rows, cols, mode) {
  if (!Array.isArray(cols) || !cols.length) return false;
  let changed = false;
  for (const col of cols) {
    if (setAlign(rows, col, mode)) changed = true;
  }
  return changed;
}

export function insertTableRow(rows, visualRow) {
  const cols = Math.max(1, rows[0].length);
  const blank = Array.from({ length: cols }, () => '');
  const at = visualRow <= 0 ? 2 : Math.min(rows.length, visualRow + 2);
  rows.splice(at, 0, blank);
}

export function insertTableCol(rows, col) {
  const at = Math.min(Math.max(col, 0) + 1, rows[0].length);
  rows.forEach((row, index) => {
    const fill = index === 1 ? '---' : '';
    while (row.length < at) row.push(fill);
    row.splice(at, 0, fill);
  });
}

export function deleteTableRow(rows, visualRow) {
  if (rows.length <= 2) return false;
  if (visualRow <= 0) {
    rows[0] = rows[2];
    rows.splice(2, 1);
    return;
  }
  const index = visualRow + 1;
  if (index < 2 || index >= rows.length) return false;
  rows.splice(index, 1);
}

export function deleteTableCol(rows, col) {
  if (!rows[0] || rows[0].length <= 1) return false;
  const at = Math.min(Math.max(col, 0), rows[0].length - 1);
  rows.forEach((row) => {
    if (at < row.length) row.splice(at, 1);
  });
}

export function sortTableRows(rows, col, descending) {
  if (rows.length <= 3) return;
  const body = rows.slice(2);
  body.sort((a, b) => {
    const result = String(a[col] || '').localeCompare(String(b[col] || ''), 'zh-CN', {
      numeric: true,
      sensitivity: 'base',
    });
    return descending ? -result : result;
  });
  rows.splice(2, body.length, ...body);
}

export const MIN_COL_WIDTH = 48;

function stripMarkdownForWidth(text) {
  return String(text || '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/~~(.+?)~~/g, '$1')
    .replace(/==(.+?)==/g, '$1')
    .replace(/(^|[^*])\*([^*]+)\*/g, '$1$2')
    .trim();
}

function textDisplayWidth(text) {
  let n = 0;
  for (const ch of String(text || '')) {
    const cp = ch.codePointAt(0) || 0;
    const wide =
      (cp >= 0x1100 && cp <= 0x115f) ||
      (cp >= 0x2e80 && cp <= 0xa4cf) ||
      (cp >= 0xac00 && cp <= 0xd7a3) ||
      (cp >= 0xf900 && cp <= 0xfaff) ||
      (cp >= 0xfe30 && cp <= 0xfe6f) ||
      (cp >= 0xff00 && cp <= 0xff60) ||
      (cp >= 0xffe0 && cp <= 0xffe6) ||
      (cp >= 0x20000 && cp <= 0x3fffd);
    n += wide ? 2 : 1;
  }
  return n;
}

/**
 * 从 Markdown 分隔行解析显式列宽（像素权重）。
 * 标准的 `---` / `:---:` / `----` 等未调宽分隔行返回 null，交由内容自适应算法分配。
 * 注意：拖拽写回 `setTableColumnWidths` 最小列宽为 MIN_COL_WIDTH (48px)，每列至少有 6 个 `-`。
 */
export function parseTableColumnWidths(delimiters) {
  if (!Array.isArray(delimiters) || !delimiters.length) return null;
  const dashes = delimiters.map((spec) => (String(spec || '').match(/-/g) || []).length);
  const minDash = Math.min(...dashes);
  const maxDash = Math.max(...dashes);
  const allEqual = dashes.every((d) => d === dashes[0]);
  if (minDash < 6 || maxDash <= 5 || (allEqual && maxDash <= 12)) return null;
  return dashes.map((d) => Math.max(MIN_COL_WIDTH, d * 8));
}

const AUTO_COL_CHAR_PX = 8.4;
const AUTO_COL_CELL_PAD = 32;
const AUTO_TABLE_BASE_WIDTH = 760;

/**
 * 计算自适应表格布局：{ percents, minColWidths, minTableWidth, explicit }。
 * 为每列保留单元格内边距与基础可读宽度，并通过 water-filling 分配保证短列（如日期/状态）不被挤成竖排。
 */
export function computeTableColumnLayout(rows, cols, delimiters = null) {
  if (!cols || cols <= 0) {
    return { percents: [], minColWidths: [], minTableWidth: 0, explicit: false };
  }
  const explicit = parseTableColumnWidths(delimiters);
  if (explicit && explicit.length === cols) {
    const sum = explicit.reduce((a, b) => a + b, 0) || cols;
    return {
      percents: explicit.map((w) => (w / sum) * 100),
      minColWidths: explicit.slice(),
      minTableWidth: cols * MIN_COL_WIDTH,
      explicit: true,
    };
  }

  const maxWidths = [];
  for (let c = 0; c < cols; c++) {
    let maxW = 0;
    for (let r = 0; r < (rows?.length || 0); r++) {
      const row = rows[r];
      const cell = Array.isArray(row) ? row[c] : row?.cells?.[c];
      const raw = typeof cell === 'string' ? cell : (cell?.text ?? '');
      if (!raw) continue;
      for (const part of String(raw).split(/<br\s*\/?>|\n/i)) {
        const w = textDisplayWidth(stripMarkdownForWidth(part));
        if (w > maxW) maxW = w;
      }
    }
    maxWidths.push(maxW);
  }

  // 每列保底像素宽：随 maxW 单调不减，确保短列（如 2026-12-18）不折行、长列至少保持可读宽度
  const minColWidths = maxWidths.map((maxW) => {
    if (maxW <= 0) return 64;
    if (maxW <= 12) return Math.max(64, Math.ceil(maxW * AUTO_COL_CHAR_PX) + AUTO_COL_CELL_PAD);
    return Math.min(156, Math.ceil(12 * AUTO_COL_CHAR_PX) + AUTO_COL_CELL_PAD + Math.round((maxW - 12) * 0.5));
  });

  const weights = maxWidths.map((maxW) => {
    const capped = Math.min(180, maxW);
    return capped > 0 ? Math.pow(capped, 0.68) + 3.5 : 6;
  });

  const totalMin = minColWidths.reduce((a, b) => a + b, 0);
  const targetWidth = Math.max(AUTO_TABLE_BASE_WIDTH, totalMin);
  const widths = new Array(cols).fill(0);
  const fixed = new Array(cols).fill(false);
  let remainingW = targetWidth;

  for (let iter = 0; iter <= cols; iter++) {
    let freeWeight = 0;
    for (let c = 0; c < cols; c++) {
      if (!fixed[c]) freeWeight += weights[c];
    }
    if (freeWeight <= 0) break;
    let clampedAny = false;
    for (let c = 0; c < cols; c++) {
      if (fixed[c]) continue;
      const share = (weights[c] / freeWeight) * remainingW;
      if (share < minColWidths[c]) {
        widths[c] = minColWidths[c];
        fixed[c] = true;
        remainingW -= minColWidths[c];
        clampedAny = true;
      }
    }
    if (!clampedAny) {
      for (let c = 0; c < cols; c++) {
        if (!fixed[c]) widths[c] = (weights[c] / freeWeight) * remainingW;
      }
      break;
    }
  }

  const sum = widths.reduce((a, b) => a + b, 0) || cols;
  const percents = widths.map((w) => (w / sum) * 100);
  const minTableWidth = Math.ceil(
    Math.max(
      cols * MIN_COL_WIDTH,
      totalMin,
      ...minColWidths.map((m, c) => (percents[c] > 0 ? m / (percents[c] / 100) : cols * MIN_COL_WIDTH)),
    ),
  );

  return { percents, minColWidths, minTableWidth, explicit: false };
}

/**
 * 根据表头与单元格内容显示宽度估算各列占比（总和 100%）。
 */
export function estimateTableColumnWeights(rows, cols) {
  return computeTableColumnLayout(rows, cols, null).percents;
}

/** 计算最终用于 `<colgroup>` 的列宽百分比（显式分隔行优先，否则按内容自适应）。 */
export function computeColumnPercentages(rows, cols, delimiters) {
  return computeTableColumnLayout(rows, cols, delimiters).percents;
}

/** 计算表格所需的最小总宽度（px），避免多列表在窄视口中被压成竖排。 */
export function computeTableMinWidth(rows, cols, delimiters) {
  return computeTableColumnLayout(rows, cols, delimiters).minTableWidth;
}

/**
 * 相邻列联动调整列宽：拖动第 colIndex 列右边缘时，第 colIndex 列与第 colIndex+1 列
 * 同步增减，保持总宽守恒且两列都不低于 minWidth。
 */
export function resizeAdjacentColumns(widths, colIndex, deltaX, minWidth = MIN_COL_WIDTH) {
  if (!Array.isArray(widths) || colIndex < 0 || colIndex >= widths.length - 1) return widths ? widths.slice() : [];
  const next = widths.slice();
  const left = next[colIndex];
  const right = next[colIndex + 1];
  const pairTotal = left + right;
  const floor = Math.min(minWidth, pairTotal / 2);
  const minDx = floor - left;
  const maxDx = right - floor;
  const clamped = Math.max(minDx, Math.min(maxDx, Number(deltaX) || 0));
  next[colIndex] = left + clamped;
  next[colIndex + 1] = right - clamped;
  return next;
}

function formatDelimiterCell(width, align, prevSpec) {
  const dashes = Math.max(3, Math.round(Math.max(MIN_COL_WIDTH, Number(width) || MIN_COL_WIDTH) / 8));
  const bar = '-'.repeat(dashes);
  const prev = String(prevSpec || '').trim();
  if (align === 'center' || (!align && prev.startsWith(':') && prev.endsWith(':'))) return `:${bar}:`;
  if (align === 'right' || (!align && !prev.startsWith(':') && prev.endsWith(':'))) return `${bar}:`;
  return prev.startsWith(':') ? `:${bar}` : bar;
}

export function setTableColumnWidth(rows, col, width, align) {
  if (!rows[1] || col < 0 || col >= rows[0].length) return false;
  while (rows[1].length < rows[0].length) rows[1].push('---');
  rows[1][col] = formatDelimiterCell(width, align, rows[1][col]);
  return true;
}

/** 将整张表所有列的当前像素宽一次性写回分隔行，避免单列写回破坏其他列的比例。 */
export function setTableColumnWidths(rows, widths, aligns = []) {
  if (!rows[1] || !Array.isArray(widths) || !widths.length) return false;
  const cols = rows[0].length;
  while (rows[1].length < cols) rows[1].push('---');
  for (let c = 0; c < cols; c++) {
    rows[1][c] = formatDelimiterCell(widths[c], aligns[c], rows[1][c]);
  }
  return true;
}

export function moveTableRow(rows, visualRow, delta) {
  if (visualRow <= 0 || !delta) return false;
  const from = visualRow + 1;
  const to = from + delta;
  if (from < 2 || from >= rows.length || to < 2 || to >= rows.length) return false;
  const [row] = rows.splice(from, 1);
  rows.splice(to, 0, row);
  return true;
}

export function moveTableCol(rows, col, delta) {
  const to = col + delta;
  if (!delta || !rows[0] || col < 0 || to < 0 || col >= rows[0].length || to >= rows[0].length) return false;
  const cols = rows[0].length;
  rows.forEach((row, idx) => {
    const fill = idx === 1 ? '---' : '';
    while (row.length < cols) row.push(fill);
    const [cell] = row.splice(col, 1);
    row.splice(to, 0, cell);
  });
  return true;
}

/** 整块上移/下移多选的数据行（不含表头 row 0）。 */
export function moveTableRowsBlock(rows, selRows, delta) {
  if (!delta || !Array.isArray(selRows) || !selRows.length) return false;
  const dataRows = selRows.filter((r) => r >= 1).sort((a, b) => a - b);
  if (!dataRows.length) return false;
  const firstSrc = visualToSourceRow(dataRows[0]);
  const lastSrc = visualToSourceRow(dataRows[dataRows.length - 1]);
  if (delta < 0) {
    if (firstSrc <= 2) return false;
    const [above] = rows.splice(firstSrc - 1, 1);
    rows.splice(lastSrc, 0, above);
    return true;
  }
  if (lastSrc >= rows.length - 1) return false;
  const [below] = rows.splice(lastSrc + 1, 1);
  rows.splice(firstSrc, 0, below);
  return true;
}

/** 整块左移/右移多选列（表头、分隔行、数据行同步换位）。 */
export function moveTableColsBlock(rows, selCols, delta) {
  if (!delta || !Array.isArray(selCols) || !selCols.length || !rows[0]) return false;
  const cols = [...selCols].sort((a, b) => a - b);
  const first = cols[0];
  const last = cols[cols.length - 1];
  const colCount = rows[0].length;
  if (delta < 0) {
    if (first <= 0) return false;
    rows.forEach((row, idx) => {
      const fill = idx === 1 ? '---' : '';
      while (row.length < colCount) row.push(fill);
      const [left] = row.splice(first - 1, 1);
      row.splice(last, 0, left);
    });
    return true;
  }
  if (last >= colCount - 1) return false;
  rows.forEach((row, idx) => {
    const fill = idx === 1 ? '---' : '';
    while (row.length < colCount) row.push(fill);
    const [right] = row.splice(last + 1, 1);
    row.splice(first, 0, right);
  });
  return true;
}

/** 清空选中矩形内的所有单元格内容（保留表格行列结构）。 */
export function clearTableCells(rows, bounds) {
  if (!bounds) return false;
  let changed = false;
  for (let r = bounds.r1; r <= bounds.r2; r++) {
    const srcIdx = visualToSourceRow(r);
    const row = rows[srcIdx];
    if (!row) continue;
    for (let c = bounds.c1; c <= bounds.c2; c++) {
      if (c >= 0 && c < row.length && row[c] !== '') {
        row[c] = '';
        changed = true;
      }
    }
  }
  return changed;
}

function stripInlineMarks(text) {
  return String(text || '')
    .replace(/==(.+?)==/g, '$1')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/~~(.+?)~~/g, '$1')
    .replace(/(^|[^*])\*([^*]+)\*/g, '$1$2')
    .replace(/`([^`]+)`/g, '$1');
}

function isWrappedWith(text, marker) {
  const s = String(text || '').trim();
  if (!s || s.length <= marker.length * 2) return false;
  if (!s.startsWith(marker) || !s.endsWith(marker)) return false;
  if (marker === '*' && s.startsWith('**') && s.endsWith('**')) return false;
  return true;
}

/**
 * 批量切换选中单元格的行内格式（`**` / `*` / `` ` `` / `~~` / `==`，传 `null` 清除行内格式）。
 * 若所有非空选中单元格均已包裹该标记则统一取消，否则统一加上。
 */
export function formatTableCells(rows, bounds, marker) {
  if (!bounds) return false;
  const cells = [];
  for (let r = bounds.r1; r <= bounds.r2; r++) {
    const row = rows[visualToSourceRow(r)];
    if (!row) continue;
    for (let c = bounds.c1; c <= bounds.c2; c++) {
      if (c >= 0 && c < row.length && String(row[c] || '').trim()) {
        cells.push([row, c]);
      }
    }
  }
  if (!cells.length) return false;

  if (!marker) {
    let changed = false;
    for (const [row, c] of cells) {
      const next = stripInlineMarks(row[c]);
      if (next !== row[c]) {
        row[c] = next;
        changed = true;
      }
    }
    return changed;
  }

  const allWrapped = cells.every(([row, c]) => isWrappedWith(row[c], marker));
  for (const [row, c] of cells) {
    const trimmed = String(row[c]).trim();
    if (allWrapped) {
      row[c] = trimmed.slice(marker.length, trimmed.length - marker.length);
    } else if (!isWrappedWith(trimmed, marker)) {
      row[c] = `${marker}${trimmed}${marker}`;
    }
  }
  return true;
}

function escHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * 序列化表格选中矩形，同时产出：
 * - `tsv`：制表符分隔文本（可直接粘贴进 Excel / 飞书 / 另一个表格）
 * - `markdown`：选中区域的 Markdown 表格
 * - `html`：标准 `<table>` HTML
 */
export function serializeTableSelection(rows, bounds) {
  if (!bounds || !rows?.length) return { tsv: '', markdown: '', html: '' };
  const grid = [];
  for (let r = bounds.r1; r <= bounds.r2; r++) {
    const row = rows[visualToSourceRow(r)];
    if (!row) continue;
    const slice = [];
    for (let c = bounds.c1; c <= bounds.c2; c++) {
      slice.push(String(row[c] ?? ''));
    }
    grid.push(slice);
  }
  if (!grid.length) return { tsv: '', markdown: '', html: '' };

  const tsv = grid
    .map((line) => line.map((cell) => cell.replace(/<br\s*\/?>/gi, ' ').replace(/\t/g, ' ')).join('\t'))
    .join('\n');

  const mdLine = (cells) => '| ' + cells.join(' | ') + ' |';
  const colCount = grid[0].length;
  const delim = Array.from({ length: colCount }, (_, i) => rows[1]?.[bounds.c1 + i] || '---');
  const markdown = [mdLine(grid[0]), mdLine(delim), ...grid.slice(1).map(mdLine)].join('\n') + '\n';

  const htmlRows = grid
    .map((line, idx) => {
      const tag = bounds.r1 === 0 && idx === 0 ? 'th' : 'td';
      return '<tr>' + line.map((cell) => `<${tag}>${escHtml(cell)}</${tag}>`).join('') + '</tr>';
    })
    .join('');
  const html = `<table><tbody>${htmlRows}</tbody></table>`;

  return { tsv, markdown, html };
}

/**
 * 将剪贴板文本（TSV / 多行文本 / 单值）粘贴到表格选中区域：
 * - 单值（1×1）粘贴到多选区域时，批量填充选中的每一个单元格
 * - 多行多列（M×N）从选区左上角 `(r1, c1)` 起按行列铺开，超出现有行列时自动扩展（上限 30 行 × 20 列）
 */
export function pasteTableCells(rows, bounds, clipboardText) {
  if (!bounds || clipboardText == null || !rows?.length) return false;
  const clean = String(clipboardText).replace(/\r\n?/g, '\n').replace(/\n$/, '');
  if (!clean && clipboardText === '') return false;

  const escPipe = (s) => String(s).replace(/\|/g, '\\|');
  const parsed = clean.split('\n').map((line) => line.split('\t').map((cell) => escPipe(cell.trim())));

  // 单值粘贴到多选区：整块填充
  if (parsed.length === 1 && parsed[0].length === 1) {
    const val = parsed[0][0];
    for (let r = bounds.r1; r <= bounds.r2; r++) {
      const row = rows[visualToSourceRow(r)];
      if (!row) continue;
      for (let c = bounds.c1; c <= bounds.c2; c++) {
        if (c >= 0 && c < row.length) row[c] = val;
      }
    }
    return true;
  }

  const maxRows = 30;
  const maxCols = 20;
  const neededCols = Math.min(maxCols, Math.max(rows[0].length, bounds.c1 + Math.max(...parsed.map((r) => r.length))));
  while (rows[0].length < neededCols) {
    rows.forEach((row, idx) => row.push(idx === 1 ? '---' : ''));
  }

  for (let dr = 0; dr < parsed.length; dr++) {
    const visualR = bounds.r1 + dr;
    if (visualR >= maxRows) break;
    const srcIdx = visualToSourceRow(visualR);
    while (rows.length <= srcIdx) {
      rows.push(Array.from({ length: rows[0].length }, () => ''));
    }
    const targetRow = rows[srcIdx];
    for (let dc = 0; dc < parsed[dr].length; dc++) {
      const targetCol = bounds.c1 + dc;
      if (targetCol >= maxCols || targetCol >= targetRow.length) break;
      targetRow[targetCol] = parsed[dr][dc];
    }
  }
  return true;
}

/**
 * 识别多行制表符分隔文本（TSV，如终端表格、Excel 纯文本或日志表）并转换为标准 GFM Markdown 表格。
 * 若输入不是规整的多行多列 TSV（例如含制表符缩进的代码片段），返回 null 交给后续粘贴逻辑。
 */
export function tsvToMarkdownTable(rawText) {
  const clean = String(rawText ?? '').replace(/\r\n?/g, '\n').trim();
  if (!clean || !clean.includes('\t')) return null;
  const lines = clean.split('\n').filter((l) => l.trim().length > 0);
  if (lines.length < 2 || lines.length > 200) return null;
  if (lines.some((l) => /^\s*(?:`{3,}|~{3,})/.test(l))) return null;

  const grid = [];
  for (const line of lines) {
    if (!line.replace(/^[ \t]+/, '').includes('\t')) return null;
    const cols = line.split('\t').map((c) => c.trim().replace(/\|/g, '\\|'));
    if (cols.length < 2 || cols.length > 20) return null;
    grid.push(cols);
  }

  const headerCols = grid[0].length;
  if (!grid.every((r) => Math.abs(r.length - headerCols) <= 1)) return null;
  const maxCols = Math.max(...grid.map((r) => r.length));
  const padRow = (r) => {
    const row = r.slice();
    while (row.length < maxCols) row.push('');
    return '| ' + row.join(' | ') + ' |';
  };
  const sep = '| ' + Array.from({ length: maxCols }, () => '---').join(' | ') + ' |';
  return [padRow(grid[0]), sep, ...grid.slice(1).map(padRow)].join('\n') + '\n';
}
