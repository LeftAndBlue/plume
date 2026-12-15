/**
 * 共享 Markdown 块级 AST 解析器：
 * 为 DOCX / RTF / LaTeX 等多格式导出提供统一的块级结构（标题、围栏代码块、数学块、
 * 分割线、表格、引用、合并后的有序/无序/任务列表、`<details>` 折叠块与段落），
 * 消除各导出器重复维护残缺逐行解析导致的语义割裂。
 */
import { isTableDelimiterRow, isTableRow, splitTableRow } from './rich-doc.js';
import { frontMatterEnd, splitMarkdownLines } from './markdown-source.js';

const isHr = (l) => /^\s{0,3}((-\s*){3,}|(\*\s*){3,}|(_\s*){3,})$/.test(l);
const isSetextUnderline = (l) => /^\s{0,3}(?:=+|-+)\s*$/.test(l);

function splitTableCells(line) {
  return splitTableRow(line).map((c) => c.text);
}

function tableColsAt(lines, idx) {
  if (idx < 0 || idx + 1 >= lines.length) return 0;
  const dCols = splitTableCells(lines[idx + 1]).length;
  if (!isTableDelimiterRow(lines[idx + 1], dCols)) return 0;
  if (!isTableRow(lines[idx], dCols)) return 0;
  const hCols = splitTableCells(lines[idx]).length;
  return hCols >= 2 && hCols === dCols ? hCols : 0;
}

export function parseMarkdownBlocks(md) {
  const lines = splitMarkdownLines(md);
  const blocks = [];
  let i = frontMatterEnd(lines);

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }

    // 围栏代码块（校验字符种类与闭合长度 >= 起始长度）
    const fence = /^\s{0,3}(`{3,}|~{3,})\s*([^`~]*)$/.exec(line);
    if (fence) {
      const ch = fence[1][0];
      const len = fence[1].length;
      const lang = fence[2].trim();
      const closeRe = new RegExp('^\\s{0,3}' + (ch === '`' ? '`' : '~') + '{' + len + ',}\\s*$');
      const buf = [];
      i++;
      while (i < lines.length && !closeRe.test(lines[i])) buf.push(lines[i++]);
      if (i < lines.length) i++;
      blocks.push({ type: 'code', lang, text: buf.join('\n') });
      continue;
    }

    // 数学公式块（多行 / 单行）
    if (/^\s{0,3}\$\$\s*$/.test(line)) {
      const buf = [];
      i++;
      while (i < lines.length && !/^\s{0,3}\$\$\s*$/.test(lines[i])) buf.push(lines[i++]);
      if (i < lines.length) i++;
      blocks.push({ type: 'math', text: buf.join('\n') });
      continue;
    }
    if (/^\s{0,3}\$\$(.+)\$\$\s*$/.test(line)) {
      blocks.push({ type: 'math', text: /^\s{0,3}\$\$(.+)\$\$\s*$/.exec(line)[1].trim() });
      i++;
      continue;
    }

    // <details><summary>...</summary>...</details>
    if (/^\s*<details\b/i.test(line)) {
      const open = /\bopen\b/i.test(line);
      const buf = [line];
      let j = i;
      while (j < lines.length && !/<\/details>\s*$/i.test(lines[j])) {
        j++;
        if (j < lines.length) buf.push(lines[j]);
      }
      if (j < lines.length) {
        const raw = buf.join('\n');
        const inner = raw.replace(/^\s*<details\b[^>]*>/i, '').replace(/<\/details>\s*$/i, '');
        const sumM = /<summary\b[^>]*>([\s\S]*?)<\/summary>/i.exec(inner);
        const summary = sumM ? sumM[1].trim() : '详细信息';
        const body = sumM ? inner.slice(sumM.index + sumM[0].length).trim() : inner.trim();
        blocks.push({ type: 'details', summary, body, open });
        i = j + 1;
        continue;
      }
    }

    // ATX 标题（仅当尾部 # 前有空白时才剥离，保留 `## C#`）
    const heading = /^(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/.exec(line);
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1].length, text: heading[2] });
      i++;
      continue;
    }

    // 表格
    const cols = tableColsAt(lines, i);
    if (cols) {
      const head = splitTableCells(line);
      const aligns = splitTableCells(lines[i + 1]).map((c) =>
        c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : 'left',
      );
      i += 2;
      const rows = [];
      while (i < lines.length && isTableRow(lines[i], cols)) {
        rows.push(splitTableCells(lines[i++]));
      }
      blocks.push({ type: 'table', head, aligns, rows });
      continue;
    }

    // Setext 标题
    if (i + 1 < lines.length && isSetextUnderline(lines[i + 1]) && !isHr(line) && !/^\s{0,3}(?:>|[-*+]|\d+[.)])\s/.test(line)) {
      const level = /=/.test(lines[i + 1]) ? 1 : 2;
      blocks.push({ type: 'heading', level, text: line.trim() });
      i += 2;
      continue;
    }

    // 分割线
    if (isHr(line)) {
      blocks.push({ type: 'hr' });
      i++;
      continue;
    }

    // 连续引用块
    if (/^\s{0,3}>/.test(line)) {
      const buf = [];
      while (i < lines.length && /^\s{0,3}>/.test(lines[i])) {
        buf.push(lines[i++].replace(/^\s{0,3}>\s?/, ''));
      }
      blocks.push({ type: 'quote', text: buf.join('\n') });
      continue;
    }

    // 连续列表块（合并同类型列表项，识别任务列表勾选态）
    const listM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (listM) {
      const ordered = /^\d/.test(listM[2]);
      const items = [];
      while (i < lines.length) {
        const m = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(lines[i]);
        if (!m) break;
        const itemOrdered = /^\d/.test(m[2]);
        if (itemOrdered !== ordered) break;
        const taskM = /^\[([ xX])\]\s+(.*)$/.exec(m[3]);
        if (taskM) {
          items.push({ text: taskM[2], checked: taskM[1].toLowerCase() === 'x' });
        } else {
          items.push({ text: m[3], checked: null });
        }
        i++;
      }
      blocks.push({ type: 'list', ordered, items });
      continue;
    }

    // 普通段落（合并连续非空行，直到遇到块级起始标记）
    const pBuf = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^\s{0,3}(`{3,}|~{3,})/.test(lines[i]) &&
      !/^\s{0,3}\$\$/.test(lines[i]) &&
      !/^\s*<details\b/i.test(lines[i]) &&
      !/^(#{1,6})\s+/.test(lines[i]) &&
      !tableColsAt(lines, i) &&
      !isHr(lines[i]) &&
      !/^\s{0,3}>/.test(lines[i]) &&
      !/^\s*(?:[-*+]|\d+[.)])\s+/.test(lines[i])
    ) {
      if (i + 1 < lines.length && isSetextUnderline(lines[i + 1])) break;
      pBuf.push(lines[i++]);
    }
    if (pBuf.length) {
      blocks.push({ type: 'paragraph', text: pBuf.join('\n') });
    } else {
      i++;
    }
  }

  return blocks;
}
