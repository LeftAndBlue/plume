/**
 * 富文本 HTML 粘贴自动转 Markdown（对齐 Typora 粘贴体验）。
 *
 * 设计原则：
 * - 零外部依赖、纯字符串解析，在浏览器 WebView2 与 Node 单测中行为完全一致，且不经 innerHTML 触发脚本或图片预加载。
 * - 宁可保守也不误伤：代码编辑器（VS Code / CodeMirror / Monaco）复制出的语法高亮 HTML、
 *   或不含实质富文本语义的纯 <span>/<div> 包裹文本直接返回 null，交给原生粘贴与代码自动识别。
 */

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

const SKIP_TAGS = new Set([
  'script', 'style', 'noscript', 'template', 'head', 'title', 'meta', 'link', 'svg', 'iframe', 'object', 'embed',
]);

const BLOCK_TAGS = new Set([
  'address', 'article', 'aside', 'blockquote', 'dd', 'details', 'dialog', 'div', 'dl', 'dt',
  'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'header', 'hgroup', 'hr', 'li', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'summary',
  'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'ul',
]);

const RICH_SIGNAL_TAGS = new Set([
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'strong', 'b', 'em', 'i', 'del', 's', 'strike', 'mark', 'code', 'pre', 'kbd', 'sup', 'sub',
  'a', 'img', 'ul', 'ol', 'li', 'blockquote', 'table', 'tr', 'th', 'td', 'hr',
]);

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ensp: ' ',
  emsp: ' ',
  thinsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  copy: '©',
  reg: '®',
  trade: '™',
  middot: '·',
  bull: '•',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  laquo: '«',
  raquo: '»',
  times: '×',
  divide: '÷',
  plusmn: '±',
};

export function decodeHtmlEntities(str) {
  return String(str || '').replace(/&(?:#x([0-9a-fA-F]+)|#(\d+)|([a-zA-Z]+));/g, (m, hex, dec, name) => {
    if (hex) {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
    }
    if (dec) {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
    }
    return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, name) ? NAMED_ENTITIES[name] : m;
  });
}

function parseAttrs(raw) {
  const attrs = Object.create(null);
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = re.exec(raw))) {
    const key = m[1].toLowerCase();
    const val = m[2] ?? m[3] ?? m[4] ?? '';
    attrs[key] = decodeHtmlEntities(val);
  }
  return attrs;
}

/** 轻量宽容 HTML 解析为节点树，自动跳过注释与 script/style 等非正文标签。 */
function parseHtmlFragment(html) {
  const root = { type: 'root', tag: '#root', attrs: {}, children: [] };
  const stack = [root];
  let i = 0;
  const len = html.length;

  while (i < len) {
    const lt = html.indexOf('<', i);
    if (lt === -1) {
      const text = html.slice(i);
      if (text) stack[stack.length - 1].children.push({ type: 'text', value: decodeHtmlEntities(text) });
      break;
    }
    if (lt > i) {
      stack[stack.length - 1].children.push({ type: 'text', value: decodeHtmlEntities(html.slice(i, lt)) });
    }

    // 注释 <!-- ... -->
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      i = end === -1 ? len : end + 3;
      continue;
    }
    // Doctype / 处理指令
    if (html.startsWith('<!', lt) || html.startsWith('<?', lt)) {
      const end = html.indexOf('>', lt + 2);
      i = end === -1 ? len : end + 1;
      continue;
    }

    // 查找标签闭合 >（跳过引号内的 >）
    let gt = lt + 1;
    let quote = '';
    while (gt < len) {
      const ch = html[gt];
      if (quote) {
        if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        break;
      }
      gt++;
    }
    if (gt >= len) {
      stack[stack.length - 1].children.push({ type: 'text', value: decodeHtmlEntities(html.slice(lt)) });
      break;
    }

    const inside = html.slice(lt + 1, gt).trim();
    i = gt + 1;
    if (!inside) continue;

    // 结束标签
    if (inside[0] === '/') {
      const closeTag = inside.slice(1).trim().toLowerCase().split(/\s+/)[0];
      for (let s = stack.length - 1; s >= 1; s--) {
        if (stack[s].tag === closeTag) {
          stack.length = s;
          break;
        }
      }
      continue;
    }

    const selfClosing = inside.endsWith('/');
    const body = selfClosing ? inside.slice(0, -1).trim() : inside;
    const sp = body.search(/[\s/]/);
    const tag = (sp === -1 ? body : body.slice(0, sp)).toLowerCase();
    if (!/^[a-z][a-z0-9:-]*$/.test(tag)) {
      stack[stack.length - 1].children.push({ type: 'text', value: decodeHtmlEntities(html.slice(lt, gt + 1)) });
      continue;
    }

    // 跳过 <script> / <style> 等整块原始内容
    if (SKIP_TAGS.has(tag)) {
      if (!selfClosing && !VOID_TAGS.has(tag)) {
        const closeRe = new RegExp(`</${tag}\\s*>`, 'i');
        closeRe.lastIndex = 0;
        const rest = html.slice(i);
        const cm = closeRe.exec(rest);
        i = cm ? i + cm.index + cm[0].length : len;
      }
      continue;
    }

    const attrs = sp === -1 ? Object.create(null) : parseAttrs(body.slice(sp + 1));

    // 自动闭合不合法嵌套的同类列表项/单元格/段落
    const top = stack[stack.length - 1];
    if (tag === 'p' && top.tag === 'p') stack.pop();
    else if (tag === 'li' && top.tag === 'li') stack.pop();
    else if ((tag === 'td' || tag === 'th') && (top.tag === 'td' || top.tag === 'th')) stack.pop();
    else if (tag === 'tr' && (top.tag === 'td' || top.tag === 'th' || top.tag === 'tr')) {
      while (stack.length > 1 && ['td', 'th', 'tr'].includes(stack[stack.length - 1].tag)) stack.pop();
    }

    const node = { type: 'element', tag, attrs, children: [] };
    stack[stack.length - 1].children.push(node);
    if (!selfClosing && !VOID_TAGS.has(tag)) {
      stack.push(node);
    }
  }
  return root;
}

function styleProp(style, prop) {
  if (!style) return '';
  const re = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, 'i');
  const m = re.exec(style);
  return m ? m[1].trim().toLowerCase() : '';
}

function hasInlineFormattingStyle(node) {
  const st = node.attrs?.style || '';
  if (!st) return false;
  const fw = styleProp(st, 'font-weight');
  if (fw === 'bold' || fw === 'bolder' || (Number(fw) >= 600 && Number(fw) <= 900)) return true;
  if (styleProp(st, 'font-style') === 'italic') return true;
  if (/line-through/.test(styleProp(st, 'text-decoration'))) return true;
  return false;
}

function hasRichSemantics(node) {
  if (node.type === 'element') {
    if (RICH_SIGNAL_TAGS.has(node.tag) || hasInlineFormattingStyle(node)) return true;
  }
  if (node.children) {
    for (const c of node.children) if (hasRichSemantics(c)) return true;
  }
  return false;
}

/** 识别来自 IDE / 代码编辑器（VS Code、CodeMirror、Monaco、Ace）的语法高亮粘贴。 */
function isCodeEditorHtml(html) {
  return (
    /<meta\s+charset[^>]*>\s*<div[^>]+style="[^"]*font-family:[^"]*monospace|Consolas|JetBrains|Fira Code|Cascadia|Menlo/i.test(html) &&
    !/<(?:h[1-6]|table|ul|ol|blockquote|img|a\s+href)/i.test(html)
  ) || /class="[^"]*(?:vscode-editor|monaco-|cm-line|cm-content|ace_line)[^"]*"/i.test(html);
}

function rawText(node) {
  if (node.type === 'text') return node.value;
  if (node.tag === 'br') return '\n';
  if (!node.children) return '';
  return node.children.map(rawText).join('');
}

function sanitizeUrl(url, { allowDataImage = false } = {}) {
  const s = String(url || '').trim();
  if (!s) return '';
  const compact = s.replace(/[\u0000-\u0020]+/g, '').toLowerCase();
  if (compact.startsWith('javascript:') || compact.startsWith('vbscript:')) return '';
  if (compact.startsWith('data:')) {
    if (allowDataImage && /^data:image\/(png|jpe?g|gif|webp|bmp|avif);/i.test(compact)) {
      return s;
    }
    return '';
  }
  return s;
}

function wrapInlineCode(text) {
  const clean = text.replace(/\r?\n/g, ' ');
  if (!clean) return '';
  const maxRun = Math.max(0, ...(clean.match(/`+/g) || []).map((s) => s.length));
  const fence = '`'.repeat(maxRun + 1);
  const pad = clean.startsWith('`') || clean.endsWith('`') || (clean.startsWith(' ') && clean.endsWith(' ')) ? ' ' : '';
  return `${fence}${pad}${clean}${pad}${fence}`;
}

function wrapInlineStyle(content, marker) {
  if (!content || !content.trim()) return content;
  const lead = /^\s*/.exec(content)[0];
  const trail = /\s*$/.exec(content)[0];
  const core = content.slice(lead.length, content.length - trail.length);
  if (!core) return content;
  return `${lead}${marker}${core}${marker}${trail}`;
}

function detectPreLang(node) {
  const candidates = [node.attrs?.class, node.attrs?.['data-lang'], node.attrs?.['data-language']];
  for (const child of node.children || []) {
    if (child.type === 'element' && child.tag === 'code') {
      candidates.push(child.attrs?.class, child.attrs?.['data-lang'], child.attrs?.['data-language']);
    }
  }
  for (const c of candidates) {
    if (!c) continue;
    const m = /(?:^|\s)(?:language-|lang-|brush:\s*)([a-z0-9_+#.-]+)/i.exec(c);
    if (m) return m[1].toLowerCase();
  }
  return '';
}

function serializeInline(nodes, ctx) {
  let out = '';
  for (const node of nodes) {
    if (node.type === 'text') {
      const v = ctx.inPre ? node.value : node.value.replace(/[\t\r\n]+/g, ' ').replace(/ {2,}/g, ' ');
      out += v;
      continue;
    }
    if (node.type !== 'element') continue;
    const { tag, attrs } = node;
    if (tag === 'br') {
      out += ctx.inTable ? '<br>' : '  \n';
      continue;
    }
    if (tag === 'img') {
      const src = sanitizeUrl(attrs.src || attrs['data-src'], { allowDataImage: true });
      if (!src) continue;
      // 跳过 1x1 追踪像素
      if (attrs.width === '1' && attrs.height === '1') continue;
      const alt = String(attrs.alt || '').replace(/[\[\]\r\n]/g, ' ').trim();
      const dest = /[\s()]/.test(src) ? `<${src}>` : src;
      out += `![${alt}](${dest})`;
      continue;
    }
    if (tag === 'code') {
      out += wrapInlineCode(rawText(node));
      continue;
    }
    if (tag === 'kbd') {
      const inner = rawText(node).trim();
      if (inner) out += `<kbd>${inner}</kbd>`;
      continue;
    }
    if (tag === 'a') {
      const href = sanitizeUrl(attrs.href);
      const inner = serializeInline(node.children, ctx).trim();
      if (!href || href === '#') {
        out += inner;
      } else if (!inner) {
        out += `<${href}>`;
      } else {
        const dest = /[\s()]/.test(href) ? `<${href}>` : href;
        out += `[${inner}](${dest})`;
      }
      continue;
    }

    let inner = serializeInline(node.children, ctx);
    if (tag === 'strong' || tag === 'b') {
      out += wrapInlineStyle(inner, '**');
      continue;
    }
    if (tag === 'em' || tag === 'i') {
      out += wrapInlineStyle(inner, '*');
      continue;
    }
    if (tag === 'del' || tag === 's' || tag === 'strike') {
      out += wrapInlineStyle(inner, '~~');
      continue;
    }
    if (tag === 'mark') {
      out += wrapInlineStyle(inner, '==');
      continue;
    }
    if (tag === 'sup') {
      out += inner.trim() ? `^${inner.trim()}^` : '';
      continue;
    }
    if (tag === 'sub') {
      out += inner.trim() ? `~${inner.trim()}~` : '';
      continue;
    }
    if (tag === 'input' && (attrs.type || '').toLowerCase() === 'checkbox') {
      continue;
    }

    // 兼容飞书/Word/Notion 通过内联 style 表达粗体/斜体/删除线
    const st = attrs.style || '';
    if (st) {
      const fw = styleProp(st, 'font-weight');
      if (fw === 'bold' || fw === 'bolder' || (Number(fw) >= 600 && Number(fw) <= 900)) {
        inner = wrapInlineStyle(inner, '**');
      }
      if (styleProp(st, 'font-style') === 'italic') {
        inner = wrapInlineStyle(inner, '*');
      }
      if (/line-through/.test(styleProp(st, 'text-decoration'))) {
        inner = wrapInlineStyle(inner, '~~');
      }
    }
    out += inner;
  }
  return out;
}

function serializeTable(tableNode) {
  const rows = [];
  const aligns = [];
  const collectTr = (node) => {
    if (node.type !== 'element') return;
    if (node.tag === 'tr') {
      const cells = [];
      for (const ch of node.children) {
        if (ch.type === 'element' && (ch.tag === 'th' || ch.tag === 'td')) {
          const text = serializeInline(ch.children, { inTable: true })
            .replace(/\r?\n/g, '<br>')
            .replace(/\|/g, '\\|')
            .trim();
          const colIdx = cells.length;
          if (!aligns[colIdx]) {
            const al = (ch.attrs.align || styleProp(ch.attrs.style, 'text-align') || '').toLowerCase();
            if (al === 'center' || al === 'right' || al === 'left') aligns[colIdx] = al;
          }
          cells.push(text);
        }
      }
      if (cells.length) rows.push(cells);
      return;
    }
    for (const ch of node.children || []) collectTr(ch);
  };
  collectTr(tableNode);
  if (!rows.length) return '';

  const cols = rows.reduce((n, r) => Math.max(n, r.length), 0);
  const padRow = (r) => {
    const out = r.slice();
    while (out.length < cols) out.push('');
    return `| ${out.join(' | ')} |`;
  };
  const sep = Array.from({ length: cols }, (_, idx) => {
    const a = aligns[idx];
    if (a === 'center') return ':---:';
    if (a === 'right') return '---:';
    if (a === 'left') return ':---';
    return '---';
  });
  const lines = [padRow(rows[0]), `| ${sep.join(' | ')} |`];
  for (let r = 1; r < rows.length; r++) lines.push(padRow(rows[r]));
  return lines.join('\n');
}

function serializeList(listNode, depth) {
  const ordered = listNode.tag === 'ol';
  let num = Math.max(1, parseInt(listNode.attrs?.start || '1', 10) || 1);
  const indent = '  '.repeat(depth);
  const lines = [];

  for (const item of listNode.children || []) {
    if (item.type !== 'element' || item.tag !== 'li') continue;
    let checkbox = null;
    const inlineParts = [];
    const nestedLists = [];

    const walkLi = (nodes) => {
      for (const ch of nodes) {
        if (ch.type === 'element' && (ch.tag === 'ul' || ch.tag === 'ol')) {
          nestedLists.push(ch);
        } else if (ch.type === 'element' && ch.tag === 'input' && (ch.attrs.type || '').toLowerCase() === 'checkbox') {
          checkbox = Object.prototype.hasOwnProperty.call(ch.attrs, 'checked');
        } else if (ch.type === 'element' && ch.tag === 'p') {
          for (const pc of ch.children) {
            if (pc.type === 'element' && pc.tag === 'input' && (pc.attrs.type || '').toLowerCase() === 'checkbox') {
              checkbox = Object.prototype.hasOwnProperty.call(pc.attrs, 'checked');
            } else {
              inlineParts.push(pc);
            }
          }
        } else {
          inlineParts.push(ch);
        }
      }
    };
    walkLi(item.children || []);

    const prefix = ordered
      ? `${num++}. `
      : checkbox !== null
        ? `- [${checkbox ? 'x' : ' '}] `
        : '- ';
    const text = serializeInline(inlineParts, {}).trim().replace(/\n+/g, '\n' + indent + '  ');
    lines.push(`${indent}${prefix}${text}`);
    for (const sub of nestedLists) {
      const subMd = serializeList(sub, depth + 1);
      if (subMd) lines.push(subMd);
    }
  }
  return lines.join('\n');
}

function serializeBlocks(nodes, depth = 0) {
  const blocks = [];
  let inlineBuf = [];

  const flushInline = () => {
    if (!inlineBuf.length) return;
    const text = serializeInline(inlineBuf, {}).trim();
    inlineBuf = [];
    if (text) blocks.push(text);
  };

  for (const node of nodes) {
    if (node.type === 'text') {
      if (node.value.trim() || inlineBuf.length) inlineBuf.push(node);
      continue;
    }
    if (node.type !== 'element') continue;
    const { tag } = node;

    if (!BLOCK_TAGS.has(tag)) {
      inlineBuf.push(node);
      continue;
    }

    flushInline();

    if (/^h[1-6]$/.test(tag)) {
      const level = Number(tag[1]);
      const text = serializeInline(node.children, {}).replace(/\s*\n\s*/g, ' ').trim();
      if (text) blocks.push(`${'#'.repeat(level)} ${text}`);
      continue;
    }

    if (tag === 'hr') {
      blocks.push('---');
      continue;
    }

    if (tag === 'pre') {
      const lang = detectPreLang(node);
      const code = rawText(node).replace(/\r\n?/g, '\n').replace(/^\n+|\n+$/g, '');
      const maxTicks = Math.max(2, ...(code.match(/`{3,}/g) || []).map((s) => s.length));
      const fence = '`'.repeat(maxTicks + 1);
      blocks.push(`${fence}${lang}\n${code}\n${fence}`);
      continue;
    }

    if (tag === 'blockquote') {
      const inner = serializeBlocks(node.children, depth);
      if (inner) {
        blocks.push(
          inner
            .split('\n')
            .map((l) => (l ? `> ${l}` : '>'))
            .join('\n'),
        );
      }
      continue;
    }

    if (tag === 'ul' || tag === 'ol') {
      const listMd = serializeList(node, depth);
      if (listMd) blocks.push(listMd);
      continue;
    }

    if (tag === 'table') {
      const tbl = serializeTable(node);
      if (tbl) blocks.push(tbl);
      continue;
    }

    // 普通容器块（p / div / section / article / figure 等）
    const hasBlockChild = (node.children || []).some((c) => c.type === 'element' && BLOCK_TAGS.has(c.tag));
    if (hasBlockChild) {
      const inner = serializeBlocks(node.children, depth);
      if (inner) blocks.push(inner);
    } else {
      const text = serializeInline(node.children || [], {}).trim();
      if (text) blocks.push(text);
    }
  }

  flushInline();
  return blocks.join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * 将剪贴板 HTML 转换为 Markdown。
 * 若不含实质富文本语义或属于代码编辑器高亮片段，返回 null 交给原有纯文本/代码检测逻辑处理。
 *
 * @param {string} rawHtml
 * @returns {string | null}
 */
export function htmlToMarkdown(rawHtml) {
  const input = String(rawHtml || '').trim();
  if (!input || input.length > 300000) return null;

  // 提取 Windows 剪贴板片段标记之间的实际选区
  const fragStart = input.indexOf('<!--StartFragment-->');
  const fragEnd = input.indexOf('<!--EndFragment-->');
  const fragment =
    fragStart >= 0 && fragEnd > fragStart
      ? input.slice(fragStart + '<!--StartFragment-->'.length, fragEnd)
      : input;

  if (!fragment.trim() || isCodeEditorHtml(fragment)) return null;

  const tree = parseHtmlFragment(fragment);
  if (!hasRichSemantics(tree)) return null;

  const md = serializeBlocks(tree.children);
  return md || null;
}
