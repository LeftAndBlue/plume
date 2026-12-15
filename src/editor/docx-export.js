/** 不依赖第三方库，把 Markdown 收成 Word 能打开的 docx（ZIP 存储、不压缩）。 */
import { parseMarkdownBlocks } from './markdown-blocks.js';
import { escapeXml } from './markdown-source.js';

const encoder = new TextEncoder();

function crc32(data) {
  let c = ~0;
  for (let i = 0; i < data.length; i++) {
    c ^= data[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function u16(n) {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setUint16(0, n, true);
  return b;
}

function u32(n) {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n, true);
  return b;
}

function concat(parts) {
  const len = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(len);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export function zipStore(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const file of files) {
    const name = encoder.encode(file.name);
    const data = typeof file.data === 'string' ? encoder.encode(file.data) : file.data;
    const crc = crc32(data);
    const local = concat([
      u32(0x04034b50),
      u16(20),
      u16(0),
      u16(0),
      u16(0),
      u16(0),
      u32(crc),
      u32(data.length),
      u32(data.length),
      u16(name.length),
      u16(0),
      name,
      data,
    ]);
    const central = concat([
      u32(0x02014b50),
      u16(20),
      u16(20),
      u16(0),
      u16(0),
      u16(0),
      u16(0),
      u16(0),
      u32(crc),
      u32(data.length),
      u32(data.length),
      u16(name.length),
      u16(0),
      u16(0),
      u16(0),
      u16(0),
      u32(0),
      u32(offset),
      name,
    ]);
    locals.push(local);
    centrals.push(central);
    offset += local.length;
  }
  const centralBlob = concat(centrals);
  const end = concat([
    u32(0x06054b50),
    u16(0),
    u16(0),
    u16(files.length),
    u16(files.length),
    u32(centralBlob.length),
    u32(offset),
    u16(0),
  ]);
  return concat([...locals, centralBlob, end]);
}

/** 将简单行内 Markdown 拆分为 OOXML `<w:r>` 片段（支持粗体、斜体、删除线、行内代码与链接文案）。 */
function inlineRuns(text, baseSize, baseBold = false, baseItalic = false) {
  const runs = [];
  const pushRun = (str, { bold = baseBold, italic = baseItalic, strike = false, code = false } = {}) => {
    if (!str) return;
    const parts = String(str).split('\n');
    const rPr =
      `<w:rPr>` +
      `${bold ? '<w:b/>' : ''}` +
      `${italic ? '<w:i/>' : ''}` +
      `${strike ? '<w:strike/>' : ''}` +
      `${code ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/>' : ''}` +
      `${baseSize ? `<w:sz w:val="${baseSize}"/><w:szCs w:val="${baseSize}"/>` : ''}` +
      `</w:rPr>`;
    const inner = parts
      .map((part, idx) => `${idx > 0 ? '<w:br/>' : ''}<w:t xml:space="preserve">${escapeXml(part)}</w:t>`)
      .join('');
    runs.push(`<w:r>${rPr}${inner}</w:r>`);
  };

  const re = /(`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|\*[^*\n]+\*|!\[([^\]]*)\]\([^)]+\)|\[([^\]]+)\]\(([^)\s]+)\))/g;
  let last = 0;
  let m;
  const src = String(text || '')
    .replace(/<br\s*\/?\s*>/gi, '\n')
    .replace(/<center>([\s\S]*?)<\/center>/gi, '$1')
    .replace(/<\/?span\b[^>]*>/gi, '');
  while ((m = re.exec(src))) {
    if (m.index > last) pushRun(src.slice(last, m.index));
    const tok = m[0];
    if (tok.startsWith('`')) pushRun(tok.slice(1, -1), { code: true });
    else if (tok.startsWith('**') || tok.startsWith('__')) pushRun(tok.slice(2, -2), { bold: true });
    else if (tok.startsWith('~~')) pushRun(tok.slice(2, -2), { strike: true });
    else if (tok.startsWith('*')) pushRun(tok.slice(1, -1), { italic: true });
    else if (tok.startsWith('![')) pushRun(`[图片: ${m[2] || 'image'}]`, { italic: true });
    else if (tok.startsWith('[')) pushRun(`${m[3]} (${m[4]})`);
    last = m.index + tok.length;
  }
  if (last < src.length) pushRun(src.slice(last));
  if (!runs.length) pushRun('');
  return runs.join('');
}

function para(text, size, bold = false, italic = false) {
  return `<w:p>${inlineRuns(text, size, bold, italic)}</w:p>`;
}

function codePara(text) {
  const parts = String(text || '').split('\n');
  const rPr = '<w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr>';
  const runs = parts
    .map((part, idx) => `${idx > 0 ? '<w:br/>' : ''}<w:t xml:space="preserve">${escapeXml(part)}</w:t>`)
    .join('');
  return `<w:p><w:r>${rPr}${runs}</w:r></w:p>`;
}

function tableXml(head, rows) {
  const cell = (txt, bold) => `<w:tc><w:p>${inlineRuns(txt, 20, bold)}</w:p></w:tc>`;
  const tr = (cells, bold) => `<w:tr>${cells.map((c) => cell(c, bold)).join('')}</w:tr>`;
  const borders =
    '<w:tblPr><w:tblBorders>' +
    '<w:top w:val="single" w:sz="4" w:color="CCCCCC"/>' +
    '<w:bottom w:val="single" w:sz="4" w:color="CCCCCC"/>' +
    '<w:left w:val="single" w:sz="4" w:color="CCCCCC"/>' +
    '<w:right w:val="single" w:sz="4" w:color="CCCCCC"/>' +
    '<w:insideH w:val="single" w:sz="4" w:color="CCCCCC"/>' +
    '<w:insideV w:val="single" w:sz="4" w:color="CCCCCC"/>' +
    '</w:tblBorders></w:tblPr>';
  return `<w:tbl>${borders}${tr(head, true)}${rows.map((r) => tr(head.map((_, j) => r[j] || ''), false)).join('')}</w:tbl>`;
}

function markdownToDocumentXml(md) {
  const blocks = parseMarkdownBlocks(md);
  const body = [];
  for (const blk of blocks) {
    if (blk.type === 'heading') {
      const size = [40, 36, 32, 28, 26, 24][blk.level - 1] || 24;
      body.push(para(blk.text, size, true));
    } else if (blk.type === 'code' || blk.type === 'math') {
      body.push(codePara(blk.text));
    } else if (blk.type === 'table') {
      body.push(tableXml(blk.head, blk.rows));
    } else if (blk.type === 'list') {
      blk.items.forEach((it, idx) => {
        const prefix =
          it.checked === true ? '☑ ' : it.checked === false ? '☐ ' : blk.ordered ? `${idx + 1}. ` : '• ';
        body.push(para(prefix + it.text, 22, false));
      });
    } else if (blk.type === 'quote') {
      body.push(para(blk.text, 22, false, true));
    } else if (blk.type === 'details') {
      body.push(para(blk.summary, 24, true));
      if (blk.body) body.push(para(blk.body, 22, false));
    } else if (blk.type === 'hr') {
      body.push(para('────────', 20, false));
    } else if (blk.type === 'paragraph') {
      body.push(para(blk.text, 22, false));
    }
  }
  if (!body.length) body.push(para('', 22, false));
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
    body.join('') +
    '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134"/></w:sectPr>' +
    '</w:body></w:document>'
  );
}

export function markdownToDocx(md) {
  const documentXml = markdownToDocumentXml(md);
  const contentTypes =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '</Types>';
  const rels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '</Relationships>';
  return zipStore([
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: rels },
    { name: 'word/document.xml', data: documentXml },
  ]);
}
