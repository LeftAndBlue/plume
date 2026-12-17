import { renderMarkdown } from './markdown-render.js';
import { zipStore } from './docx-export.js';
import { parseMarkdownBlocks } from './markdown-blocks.js';
import { escapeXml } from './markdown-source.js';

function rtfText(s) {
  let out = '';
  // RTF \uN 仅接受有符号 16 位 UTF-16 代码单元；按 codeUnit 遍历可自然拆出 Emoji 的代理对
  const str = String(s);
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    const u = str.charCodeAt(i);
    if (ch === '\\' || ch === '{' || ch === '}') out += '\\' + ch;
    else if (u < 128) out += ch;
    else out += '\\u' + (u > 32767 ? u - 65536 : u) + '?';
  }
  return out;
}

function texText(s) {
  // 一次性按字符映射，避免先替换 `\` 成 `\textbackslash{}` 后又把 `{}` 二次转义成 `\{\}`
  return String(s).replace(/[\\&%$#_{}~^]/g, (ch) => {
    if (ch === '\\') return '\\textbackslash{}';
    if (ch === '~') return '\\textasciitilde{}';
    if (ch === '^') return '\\textasciicircum{}';
    return '\\' + ch;
  });
}

function inlineTex(s) {
  return texText(s)
    .replace(/`([^`]+)`/g, '\\texttt{$1}')
    .replace(/\*\*([^*]+)\*\*/g, '\\textbf{$1}')
    .replace(/\*([^*]+)\*/g, '\\textit{$1}');
}

export function markdownToRtf(md) {
  const parts = ['{\\rtf1\\ansi\\ansicpg65001\\deff0{\\fonttbl{\\f0\\fnil SimSun;}{\\f1\\fmodern Consolas;}}\\viewkind4\\uc1\\pard\\lang2052\\f0\\fs24 '];
  for (const block of parseMarkdownBlocks(md)) {
    if (block.type === 'heading') {
      parts.push('\\b\\fs' + (36 - block.level * 2) + ' ' + rtfText(block.text) + '\\b0\\fs24\\par ');
    } else if (block.type === 'code' || block.type === 'math') {
      parts.push('\\f1 ' + rtfText(block.text).replace(/\n/g, '\\line ') + '\\f0\\par ');
    } else if (block.type === 'quote') {
      parts.push('\\i ' + rtfText(block.text).replace(/\n/g, '\\line ') + '\\i0\\par ');
    } else if (block.type === 'list') {
      block.items.forEach((it, idx) => {
        const lead = it.checked === true ? '[x] ' : it.checked === false ? '[ ] ' : block.ordered ? `${idx + 1}. ` : '\\bullet  ';
        parts.push(lead + rtfText(it.text) + '\\par ');
      });
    } else if (block.type === 'table') {
      parts.push('\\b ' + rtfText(block.head.join(' | ')) + '\\b0\\par ');
      for (const r of block.rows) parts.push(rtfText(r.join(' | ')) + '\\par ');
    } else if (block.type === 'details') {
      parts.push('\\b ' + rtfText(block.summary) + '\\b0\\par ');
      if (block.body) parts.push(rtfText(block.body).replace(/\n/g, '\\line ') + '\\par ');
    } else if (block.type === 'hr') {
      parts.push('\\par ---\\par ');
    } else {
      parts.push(rtfText(block.text).replace(/\n/g, '\\line ') + '\\par ');
    }
  }
  parts.push('}');
  return parts.join('');
}

export function markdownToLatex(md) {
  const parts = ['\\documentclass[UTF8]{ctexart}', '\\begin{document}', ''];
  for (const block of parseMarkdownBlocks(md)) {
    if (block.type === 'heading') {
      const cmd = ['section', 'subsection', 'subsubsection', 'paragraph', 'paragraph', 'paragraph'][block.level - 1] || 'paragraph';
      parts.push('\\' + cmd + '{' + inlineTex(block.text) + '}');
    } else if (block.type === 'code') {
      if (block.text.includes('\\end{verbatim}')) {
        parts.push('\\begin{quote}\\ttfamily ' + texText(block.text).replace(/\n/g, '\\\\\n') + '\\end{quote}');
      } else {
        parts.push('\\begin{verbatim}', block.text, '\\end{verbatim}');
      }
    } else if (block.type === 'math') {
      parts.push('\\[', block.text, '\\]');
    } else if (block.type === 'quote') {
      parts.push('\\begin{quote}' + inlineTex(block.text).replace(/\n/g, '\\\\\n') + '\\end{quote}');
    } else if (block.type === 'list') {
      const env = block.ordered ? 'enumerate' : 'itemize';
      parts.push(`\\begin{${env}}`);
      for (const it of block.items) {
        const prefix = it.checked === true ? '[x] ' : it.checked === false ? '[ ] ' : '';
        parts.push('  \\item ' + inlineTex(prefix + it.text));
      }
      parts.push(`\\end{${env}}`);
    } else if (block.type === 'table') {
      const colSpec = block.aligns.map((a) => (a === 'center' ? 'c' : a === 'right' ? 'r' : 'l')).join('|');
      parts.push(`\\begin{tabular}{|${colSpec}|}`, '\\hline');
      parts.push(block.head.map((c) => '\\textbf{' + inlineTex(c) + '}').join(' & ') + ' \\\\ \\hline');
      for (const r of block.rows) {
        parts.push(block.head.map((_, j) => inlineTex(r[j] || '')).join(' & ') + ' \\\\ \\hline');
      }
      parts.push('\\end{tabular}', '');
    } else if (block.type === 'details') {
      parts.push('\\textbf{' + inlineTex(block.summary) + '}', '', inlineTex(block.body), '');
    } else if (block.type === 'hr') {
      parts.push('\\noindent\\rule{\\textwidth}{0.4pt}');
    } else {
      parts.push(inlineTex(block.text), '');
    }
  }
  parts.push('\\end{document}', '');
  return parts.join('\n');
}

function toXhtmlBody(html) {
  // EPUB 3 正文按 application/xhtml+xml 严格解析：HTML5 空元素必须自闭合，布尔属性必须补齐显式值，非法控制字符需剥离。
  return String(html || '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/<details\s+open(?=\s|>)/gi, '<details open="open"')
    .replace(/<input\b([^>]*?)(?<!\/)>/gi, (_, attrs) => {
      const normAttrs = attrs
        .replace(/\bdisabled(?=\s|$)/gi, 'disabled="disabled"')
        .replace(/\bchecked(?=\s|$)/gi, 'checked="checked"');
      return `<input${normAttrs}/>`;
    })
    .replace(/<(br|hr)\s*>/gi, '<$1/>')
    .replace(/<img\b([^>]*?)(?<!\/)>/gi, '<img$1/>');
}

export function markdownToEpub(md, title = '未命名') {
  const xhtml =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>' +
    escapeXml(title) +
    '</title></head><body>' +
    toXhtmlBody(renderMarkdown(md)) +
    '</body></html>';
  const nav =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>' +
    escapeXml(title) +
    '</title></head><body><nav epub:type="toc"><ol><li><a href="chap.xhtml">' +
    escapeXml(title) +
    '</a></li></ol></nav></body></html>';
  const modified = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const opf =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bid">' +
    '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>' +
    escapeXml(title) +
    '</dc:title><dc:language>zh-CN</dc:language><dc:identifier id="bid">plume-epub</dc:identifier>' +
    `<meta property="dcterms:modified">${modified}</meta></metadata>` +
    '<manifest>' +
    '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>' +
    '<item id="chap" href="chap.xhtml" media-type="application/xhtml+xml"/>' +
    '</manifest>' +
    '<spine><itemref idref="chap"/></spine></package>';
  const container =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">' +
    '<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>';
  return zipStore([
    { name: 'mimetype', data: 'application/epub+zip' },
    { name: 'META-INF/container.xml', data: container },
    { name: 'OEBPS/content.opf', data: opf },
    { name: 'OEBPS/nav.xhtml', data: nav },
    { name: 'OEBPS/chap.xhtml', data: xhtml },
  ]);
}
