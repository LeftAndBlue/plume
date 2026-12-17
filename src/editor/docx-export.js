/**
 * 零第三方依赖 OOXML Word（.docx）生成器：
 * - ZIP Store 打包；
 * - 原生 `word/styles.xml`（`Heading1`–`Heading6` 带 `w:outlineLvl` 0..5，Word/WPS 导航窗格与自动目录开箱即用）；
 * - 本地图片与 `data:image/*` Base64 图片真实内嵌（`word/media/` + `word/_rels/document.xml.rels` + `<w:drawing>`），
 *   纯 JS 解析 PNG / JPEG / GIF / BMP / WebP 像素宽高并自适应版心宽度与 `{width=...}` 属性。
 */
import { parseMarkdownBlocks } from './markdown-blocks.js';
import { escapeXml } from './markdown-source.js';

const encoder = new TextEncoder();

// A4 正文版心最大图片像素宽度（96 DPI 下约 14.8cm，1px = 9525 EMU）
const MAX_DOCX_IMG_WIDTH_PX = 560;
const EMU_PER_PX = 9525;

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

/** 从常见位图文件头解析真实像素宽高（PNG / GIF / BMP / JPEG / WebP）。 */
export function parseImageDimensions(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 16) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // PNG: 89 50 4E 47 0D 0A 1A 0A + IHDR
  if (
    bytes.length >= 24 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    const width = view.getUint32(16, false);
    const height = view.getUint32(20, false);
    if (width > 0 && height > 0) return { width, height, ext: 'png', mime: 'image/png' };
  }

  // GIF87a / GIF89a
  if (
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38
  ) {
    const width = view.getUint16(6, true);
    const height = view.getUint16(8, true);
    if (width > 0 && height > 0) return { width, height, ext: 'gif', mime: 'image/gif' };
  }

  // BMP: 'BM'
  if (bytes.length >= 26 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    const width = Math.abs(view.getInt32(18, true));
    const height = Math.abs(view.getInt32(22, true));
    if (width > 0 && height > 0) return { width, height, ext: 'bmp', mime: 'image/bmp' };
  }

  // WebP: 'RIFF' .... 'WEBP'
  if (
    bytes.length >= 30 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    const chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
    if (chunk === 'VP8 ' && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
      const width = view.getUint16(26, true) & 0x3fff;
      const height = view.getUint16(28, true) & 0x3fff;
      if (width > 0 && height > 0) return { width, height, ext: 'webp', mime: 'image/webp' };
    } else if (chunk === 'VP8L' && bytes[20] === 0x2f) {
      const b0 = bytes[21];
      const b1 = bytes[22];
      const b2 = bytes[23];
      const b3 = bytes[24];
      const width = 1 + (((b1 & 0x3f) << 8) | b0);
      const height = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
      if (width > 0 && height > 0) return { width, height, ext: 'webp', mime: 'image/webp' };
    } else if (chunk === 'VP8X') {
      const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
      const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
      if (width > 0 && height > 0) return { width, height, ext: 'webp', mime: 'image/webp' };
    }
  }

  // JPEG: FF D8 ... SOF0..SOF15
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2;
    while (i + 8 < bytes.length) {
      if (bytes[i] !== 0xff) {
        i++;
        continue;
      }
      while (i < bytes.length && bytes[i] === 0xff) i++;
      if (i >= bytes.length) break;
      const marker = bytes[i++];
      if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
        continue;
      }
      if (i + 1 >= bytes.length) break;
      const segLen = (bytes[i] << 8) | bytes[i + 1];
      if (segLen < 2) break;
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof && i + 6 < bytes.length) {
        const height = (bytes[i + 3] << 8) | bytes[i + 4];
        const width = (bytes[i + 5] << 8) | bytes[i + 6];
        if (width > 0 && height > 0) return { width, height, ext: 'jpeg', mime: 'image/jpeg' };
      }
      i += segLen;
    }
    return { width: 480, height: 320, ext: 'jpeg', mime: 'image/jpeg' };
  }

  return null;
}

const IMAGE_MIME_BY_EXT = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  gif: 'image/gif',
  bmp: 'image/bmp',
  webp: 'image/webp',
};

function decodeBase64ToBytes(b64) {
  const clean = String(b64 || '').replace(/\s+/g, '');
  if (!clean || typeof atob !== 'function') return null;
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function parseDataImageUri(uri) {
  const m = /^data:image\/(png|jpe?g|gif|bmp|webp);base64,([A-Za-z0-9+/=\s]+)$/i.exec(String(uri || '').trim());
  if (!m) return null;
  const rawExt = m[1].toLowerCase() === 'jpg' ? 'jpeg' : m[1].toLowerCase();
  const data = decodeBase64ToBytes(m[2]);
  if (!data || !data.length) return null;
  const dims = parseImageDimensions(data);
  return {
    data,
    ext: dims?.ext || rawExt,
    mime: dims?.mime || IMAGE_MIME_BY_EXT[rawExt] || 'image/png',
    width: dims?.width || 480,
    height: dims?.height || 320,
  };
}

/** 将 Markdown 图片目标（含相对路径、空格编码）解析为规范化本地绝对路径。 */
export function resolveLocalDocxImagePath(rawTarget, docDir) {
  let clean = String(rawTarget || '').trim();
  if (!clean) return null;
  if (clean.startsWith('<') && clean.endsWith('>')) clean = clean.slice(1, -1).trim();
  // 去掉可选引号 title：`assets/a.png "标题"`
  const titleMatch = /\s+"[^"]*"\s*$/.exec(clean);
  if (titleMatch) clean = clean.slice(0, titleMatch.index).trim();
  if (!clean || /^(?:https?:|data:|mailto:|blob:|#)/i.test(clean)) return null;

  if (/^file:\/\//i.test(clean)) {
    clean = clean.replace(/^file:\/\/\/?/i, '');
    if (!/^[a-zA-Z]:/.test(clean) && !clean.startsWith('/')) clean = '/' + clean;
  }
  try {
    clean = decodeURIComponent(clean);
  } catch {
    /* keep raw if malformed % */
  }

  const isWinAbs = /^[a-zA-Z]:[\\/]/.test(clean) || /^\\\\/.test(clean);
  const isPosixAbs = clean.startsWith('/');
  let combined;
  if (isWinAbs || isPosixAbs) {
    combined = clean;
  } else if (docDir) {
    combined = String(docDir).replace(/[\\/]+$/, '') + '/' + clean;
  } else {
    return null;
  }

  const useBackslash = /^[a-zA-Z]:/.test(combined) || combined.includes('\\');
  const slash = combined.replace(/\\/g, '/');
  const prefixMatch = /^([a-zA-Z]:\/|\/\/[^/]+\/[^/]+\/|\/)/.exec(slash);
  if (!prefixMatch) return null;
  const prefix = prefixMatch[1];
  const rest = slash.slice(prefix.length);
  const stack = [];
  for (const seg of rest.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (stack.length) stack.pop();
      continue;
    }
    stack.push(seg);
  }
  const joined = prefix + stack.join('/');
  return useBackslash ? joined.replace(/\//g, '\\') : joined;
}

function parseWidthHintPx(attrsStr, naturalW) {
  if (!attrsStr) return null;
  const m = /\bwidth\s*=\s*"?(\d+(?:\.\d+)?)(%|px)?"?/i.exec(attrsStr);
  if (!m) return null;
  const val = Number(m[1]);
  if (!(val > 0)) return null;
  if (m[2] === '%') {
    return Math.max(32, Math.round((MAX_DOCX_IMG_WIDTH_PX * Math.min(100, val)) / 100));
  }
  return Math.max(24, Math.min(MAX_DOCX_IMG_WIDTH_PX, Math.round(val)));
}

function buildDrawingRunXml({ rId, docPrId, name, alt, widthPx, heightPx }) {
  const targetW = Math.min(MAX_DOCX_IMG_WIDTH_PX, Math.max(24, Math.round(widthPx || 400)));
  const ratio = widthPx > 0 && heightPx > 0 ? heightPx / widthPx : 0.75;
  const targetH = Math.max(18, Math.round(targetW * ratio));
  const cx = targetW * EMU_PER_PX;
  const cy = targetH * EMU_PER_PX;
  const safeAlt = escapeXml(alt || name || 'image');
  const safeName = escapeXml(name || `Picture ${docPrId}`);
  return (
    `<w:r><w:drawing>` +
    `<wp:inline distT="0" distB="0" distL="0" distR="0" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">` +
    `<wp:extent cx="${cx}" cy="${cy}"/>` +
    `<wp:effectExtent l="0" t="0" r="0" b="0"/>` +
    `<wp:docPr id="${docPrId}" name="${safeName}" descr="${safeAlt}"/>` +
    `<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr>` +
    `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">` +
    `<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:nvPicPr><pic:cNvPr id="${docPrId}" name="${safeName}" descr="${safeAlt}"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>` +
    `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
    `</pic:pic></a:graphicData></a:graphic>` +
    `</wp:inline></w:drawing></w:r>`
  );
}

function buildStylesXml() {
  const headingDefs = [
    { level: 1, size: 40, before: 320, after: 160, color: '11161D' },
    { level: 2, size: 34, before: 280, after: 140, color: '11161D' },
    { level: 3, size: 28, before: 240, after: 100, color: '1F2937' },
    { level: 4, size: 25, before: 200, after: 80, color: '1F2937' },
    { level: 5, size: 23, before: 160, after: 60, color: '374151' },
    { level: 6, size: 22, before: 140, after: 60, color: '4B5563' },
  ]
    .map(
      ({ level, size, before, after, color }) =>
        `<w:style w:type="paragraph" w:styleId="Heading${level}">` +
        `<w:name w:val="heading ${level}"/>` +
        `<w:basedOn w:val="Normal"/>` +
        `<w:next w:val="Normal"/>` +
        `<w:qFormat/>` +
        `<w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="${before}" w:after="${after}"/><w:outlineLvl w:val="${level - 1}"/></w:pPr>` +
        `<w:rPr><w:b/><w:bCs/><w:color w:val="${color}"/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr>` +
        `</w:style>`,
    )
    .join('');

  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:docDefaults><w:rPrDefault><w:rPr>' +
    '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Microsoft YaHei"/>' +
    '<w:sz w:val="22"/><w:szCs w:val="22"/>' +
    '</w:rPr></w:rPrDefault></w:docDefaults>' +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal">' +
    '<w:name w:val="Normal"/><w:qFormat/>' +
    '<w:pPr><w:spacing w:after="140" w:line="312" w:lineRule="auto"/></w:pPr>' +
    '</w:style>' +
    headingDefs +
    '<w:style w:type="paragraph" w:styleId="Quote">' +
    '<w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:qFormat/>' +
    '<w:pPr><w:ind w:left="280"/><w:pBdr><w:left w:val="single" w:sz="18" w:space="10" w:color="CBD5E1"/></w:pBdr></w:pPr>' +
    '<w:rPr><w:i/><w:color w:val="4B5563"/></w:rPr>' +
    '</w:style>' +
    '<w:style w:type="paragraph" w:styleId="CodeBlock">' +
    '<w:name w:val="Code Block"/><w:basedOn w:val="Normal"/>' +
    '<w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F5F7FA"/><w:spacing w:before="80" w:after="120" w:line="260" w:lineRule="auto"/></w:pPr>' +
    '<w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr>' +
    '</w:style>' +
    '</w:styles>'
  );
}

function cleanImageTarget(rawInner) {
  let inner = String(rawInner || '').trim();
  const tm = /\s+"[^"]*"\s*$/.exec(inner);
  if (tm) inner = inner.slice(0, tm.index).trim();
  if (inner.startsWith('<') && inner.endsWith('>')) inner = inner.slice(1, -1).trim();
  return inner;
}

/** 将行内 Markdown 拆分为 OOXML `<w:r>` 片段（支持粗体、斜体、删除线、高亮、行内代码、链接与内嵌图片）。 */
function inlineRuns(text, baseSize, { baseBold = false, baseItalic = false, registerImage = null } = {}) {
  const runs = [];
  const pushRun = (
    str,
    { bold = baseBold, italic = baseItalic, strike = false, highlight = false, code = false } = {},
  ) => {
    if (!str) return;
    const parts = String(str).split('\n');
    const rPr =
      `<w:rPr>` +
      `${bold ? '<w:b/>' : ''}` +
      `${italic ? '<w:i/>' : ''}` +
      `${strike ? '<w:strike/>' : ''}` +
      `${highlight ? '<w:highlight w:val="yellow"/>' : ''}` +
      `${code ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/><w:shd w:val="clear" w:color="auto" w:fill="F1F3F6"/>' : ''}` +
      `${baseSize ? `<w:sz w:val="${baseSize}"/><w:szCs w:val="${baseSize}"/>` : ''}` +
      `</w:rPr>`;
    const inner = parts
      .map((part, idx) => `${idx > 0 ? '<w:br/>' : ''}<w:t xml:space="preserve">${escapeXml(part)}</w:t>`)
      .join('');
    runs.push(`<w:r>${rPr}${inner}</w:r>`);
  };

  const re =
    /(`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|==[^=\n]+==|\*[^*\n]+\*|!\[([^\]]*)\]\((<[^>\n]+>|[^)\n]+)\)(\{[^{}\n]*\})?|\[([^\]]+)\]\(([^)\s]+)\))/g;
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
    else if (tok.startsWith('==')) pushRun(tok.slice(2, -2), { highlight: true });
    else if (tok.startsWith('*')) pushRun(tok.slice(1, -1), { italic: true });
    else if (tok.startsWith('![')) {
      const alt = m[2] || '';
      const target = cleanImageTarget(m[3]);
      const attrs = m[4] || '';
      const embeddedXml = typeof registerImage === 'function' ? registerImage(target, alt, attrs) : null;
      if (embeddedXml) runs.push(embeddedXml);
      else pushRun(`[图片: ${alt || 'image'}]`, { italic: true });
    } else if (tok.startsWith('[')) {
      pushRun(`${m[5]} (${m[6]})`);
    }
    last = m.index + tok.length;
  }
  if (last < src.length) pushRun(src.slice(last));
  if (!runs.length) pushRun('');
  return runs.join('');
}

function para(text, size, { bold = false, italic = false, styleId = '', registerImage = null } = {}) {
  const pPr = styleId ? `<w:pPr><w:pStyle w:val="${styleId}"/></w:pPr>` : '';
  return `<w:p>${pPr}${inlineRuns(text, size, { baseBold: bold, baseItalic: italic, registerImage })}</w:p>`;
}

function codePara(text) {
  const parts = String(text || '').split('\n');
  const rPr = '<w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr>';
  const runs = parts
    .map((part, idx) => `${idx > 0 ? '<w:br/>' : ''}<w:t xml:space="preserve">${escapeXml(part)}</w:t>`)
    .join('');
  return `<w:p><w:pPr><w:pStyle w:val="CodeBlock"/></w:pPr><w:r>${rPr}${runs}</w:r></w:p>`;
}

function tableXml(head, rows, registerImage) {
  const cell = (txt, bold) =>
    `<w:tc><w:p>${inlineRuns(txt, 20, { baseBold: bold, registerImage })}</w:p></w:tc>`;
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

function lookupPreloadedImage(images, rawTarget) {
  if (!images || !rawTarget) return null;
  const entry = images instanceof Map ? images.get(rawTarget) : images[rawTarget];
  if (!entry) return null;
  const data = entry instanceof Uint8Array ? entry : entry.data;
  if (!(data instanceof Uint8Array) || !data.length) return null;
  const dims = parseImageDimensions(data);
  const rawExt = String(entry.ext || dims?.ext || 'png').toLowerCase();
  const ext = rawExt === 'jpg' ? 'jpeg' : rawExt;
  return {
    data,
    ext,
    mime: entry.mime || dims?.mime || IMAGE_MIME_BY_EXT[ext] || 'image/png',
    width: entry.width || dims?.width || 480,
    height: entry.height || dims?.height || 320,
  };
}

/**
 * 同步生成 `.docx` 二进制包：
 * - 自动内嵌 `data:image/...;base64,...` 图片；
 * - 可通过 `options.images`（Map 或普通对象：`target -> Uint8Array | { data, ext, width, height }`）传入已读取的本地图片字节。
 */
export function markdownToDocx(md, options = {}) {
  const preloaded = options?.images || null;
  const mediaFiles = [];
  const imageRels = [];
  const mediaByKey = new Map();
  let nextImgIdx = 1;
  let nextDocPrId = 1;

  const registerImage = (target, alt, attrs) => {
    if (!target) return null;
    let resolved = lookupPreloadedImage(preloaded, target);
    if (!resolved && /^data:image\//i.test(target)) {
      resolved = parseDataImageUri(target);
    }
    if (!resolved) return null;

    let relInfo = mediaByKey.get(target);
    if (!relInfo) {
      const idx = nextImgIdx++;
      const fileName = `image${idx}.${resolved.ext}`;
      const rId = `rIdImg${idx}`;
      mediaFiles.push({ name: `word/media/${fileName}`, data: resolved.data, ext: resolved.ext, mime: resolved.mime });
      imageRels.push({
        id: rId,
        type: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image',
        target: `media/${fileName}`,
      });
      relInfo = { rId, fileName, width: resolved.width, height: resolved.height };
      mediaByKey.set(target, relInfo);
    }

    const customW = parseWidthHintPx(attrs, relInfo.width);
    const widthPx = customW || Math.min(MAX_DOCX_IMG_WIDTH_PX, relInfo.width);
    return buildDrawingRunXml({
      rId: relInfo.rId,
      docPrId: nextDocPrId++,
      name: relInfo.fileName,
      alt,
      widthPx,
      heightPx: relInfo.height * (widthPx / Math.max(1, relInfo.width)),
    });
  };

  const blocks = parseMarkdownBlocks(md);
  const body = [];
  for (const blk of blocks) {
    if (blk.type === 'heading') {
      const level = Math.max(1, Math.min(6, blk.level || 1));
      const size = [40, 34, 28, 25, 23, 22][level - 1] || 22;
      body.push(para(blk.text, size, { bold: true, styleId: `Heading${level}`, registerImage }));
    } else if (blk.type === 'code' || blk.type === 'math') {
      body.push(codePara(blk.text));
    } else if (blk.type === 'table') {
      body.push(tableXml(blk.head, blk.rows, registerImage));
    } else if (blk.type === 'list') {
      blk.items.forEach((it, idx) => {
        const prefix =
          it.checked === true ? '☑ ' : it.checked === false ? '☐ ' : blk.ordered ? `${idx + 1}. ` : '• ';
        body.push(para(prefix + it.text, 22, { registerImage }));
      });
    } else if (blk.type === 'quote') {
      body.push(para(blk.text, 22, { italic: true, styleId: 'Quote', registerImage }));
    } else if (blk.type === 'details') {
      body.push(para(blk.summary, 24, { bold: true, registerImage }));
      if (blk.body) body.push(para(blk.body, 22, { registerImage }));
    } else if (blk.type === 'hr') {
      body.push(para('────────', 20));
    } else if (blk.type === 'paragraph') {
      body.push(para(blk.text, 22, { registerImage }));
    }
  }
  if (!body.length) body.push(para('', 22));

  const documentXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<w:body>' +
    body.join('') +
    '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134"/></w:sectPr>' +
    '</w:body></w:document>';

  const usedExts = new Map();
  for (const mf of mediaFiles) usedExts.set(mf.ext, mf.mime);
  const extDefaults = [...usedExts.entries()]
    .map(([ext, mime]) => `<Default Extension="${escapeXml(ext)}" ContentType="${escapeXml(mime)}"/>`)
    .join('');

  const contentTypes =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    extDefaults +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
    '</Types>';

  const rootRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '</Relationships>';

  const docRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    imageRels
      .map((r) => `<Relationship Id="${r.id}" Type="${r.type}" Target="${escapeXml(r.target)}"/>`)
      .join('') +
    '</Relationships>';

  return zipStore([
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: rootRels },
    { name: 'word/_rels/document.xml.rels', data: docRels },
    { name: 'word/styles.xml', data: buildStylesXml() },
    { name: 'word/document.xml', data: documentXml },
    ...mediaFiles.map((f) => ({ name: f.name, data: f.data })),
  ]);
}

/**
 * 扫描 Markdown 中的本地图片引用并异步读取字节后打包进 `.docx`。
 * 读取失败或非支持位图格式（如远程 URL）会自动回退为 `[图片: alt]` 占位文本，不阻断导出。
 */
export async function markdownToDocxAsync(md, { docDir = null, readFileBytes = null } = {}) {
  const images = new Map();
  if (typeof readFileBytes === 'function') {
    const imgRe = /!\[[^\]]*\]\((<[^>\n]+>|[^)\n]+)\)/g;
    const targets = new Set();
    let m;
    while ((m = imgRe.exec(String(md || '')))) {
      const target = cleanImageTarget(m[1]);
      if (target && !/^data:/i.test(target)) targets.add(target);
    }
    await Promise.all(
      [...targets].map(async (target) => {
        const absPath = resolveLocalDocxImagePath(target, docDir);
        if (!absPath) return;
        const lower = absPath.toLowerCase();
        if (!/\.(?:png|jpe?g|gif|bmp|webp)$/.test(lower)) return;
        try {
          const raw = await readFileBytes(absPath);
          const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
          if (bytes.length > 0 && parseImageDimensions(bytes)) {
            images.set(target, bytes);
          }
        } catch {
          /* ignore unreadable local image and fall back to alt placeholder */
        }
      }),
    );
  }
  return markdownToDocx(md, { images });
}
