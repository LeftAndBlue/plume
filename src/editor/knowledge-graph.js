/**
 * Markdown 标签（`#tag` / `#父级/子标签` 与 YAML Front Matter `tags:`）提取与层级分组纯算法模块：
 * 与 Rust `fs_ops::scan_knowledge_index` 规则保持完全一致，供实时缓冲区解析与知识面板层级筛选复用。
 */

export function isValidTagToken(tok) {
  const s = String(tok || '').trim();
  if (!s || s.length > 64 || s.startsWith('/') || s.endsWith('/')) return false;
  if (/^\d+$/.test(s)) return false;
  // 排除含数字的 3 / 6 / 8 位 CSS 十六进制颜色值（如 #333、#2563eb），保留纯字母英文标签（如 #cafe）
  if ((s.length === 3 || s.length === 6 || s.length === 8) && /^[0-9a-f]+$/i.test(s) && /\d/.test(s)) {
    return false;
  }
  return true;
}

function stripInlineCodeAndUrls(line) {
  return String(line || '').replace(/(`+[^`]*`+|!?\[[^\]]*\]\([^)]*\)|https?:\/\/\S+)/g, ' ');
}

/**
 * 从单篇 Markdown 文本中提取去重后的标签列表 `Array<{ tag: string, line: number }>`。
 * 自动识别 YAML Front Matter `tags:`（行内数组与多行列表）并跳过围栏代码块、行内代码、URL 锚点与颜色值。
 */
export function extractMarkdownTags(markdown) {
  const lines = String(markdown ?? '').replace(/\r\n?/g, '\n').split('\n');
  const found = [];
  const seen = new Set();
  let idx = 0;

  if (lines[0] && lines[0].replace(/^\uFEFF/, '').trim() === '---') {
    idx = 1;
    let inYamlTags = false;
    while (idx < lines.length) {
      const raw = lines[idx];
      const trimmed = raw.trim();
      if (trimmed === '---' || trimmed === '...') {
        idx++;
        break;
      }
      if (trimmed.startsWith('tags:')) {
        const val = trimmed.slice(5).trim();
        if (!val) {
          inYamlTags = true;
        } else {
          inYamlTags = false;
          const inner = val.replace(/^\[/, '').replace(/\]$/, '');
          for (const part of inner.split(/[,\s]+/)) {
            const clean = part.trim().replace(/^['"]|['"]$/g, '').replace(/^#/, '');
            if (isValidTagToken(clean) && !seen.has(clean.toLowerCase())) {
              seen.add(clean.toLowerCase());
              found.push({ tag: clean, line: idx + 1 });
            }
          }
        }
      } else if (inYamlTags) {
        if (trimmed.startsWith('-')) {
          const clean = trimmed.slice(1).trim().replace(/^['"]|['"]$/g, '').replace(/^#/, '');
          if (isValidTagToken(clean) && !seen.has(clean.toLowerCase())) {
            seen.add(clean.toLowerCase());
            found.push({ tag: clean, line: idx + 1 });
          }
        } else if (trimmed && !/^[ \t]/.test(raw)) {
          inYamlTags = false;
        }
      }
      idx++;
    }
  }

  const tagRe = /(?:^|[\s,，、。；;：！？（【「『(])#([^\s#`[\](){}<>,.;:!?'"，。；：！？、（）【】「」『』]+)/g;
  let fence = null;
  while (idx < lines.length) {
    const lineNo = idx + 1;
    const line = lines[idx++];
    const fm = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fm) {
      const ch = fm[1][0];
      const len = fm[1].length;
      if (!fence) fence = { ch, len };
      else if (ch === fence.ch && len >= fence.len && !fm[2].trim()) fence = null;
      continue;
    }
    if (fence) continue;

    const cleaned = stripInlineCodeAndUrls(line);
    tagRe.lastIndex = 0;
    let m;
    while ((m = tagRe.exec(cleaned))) {
      const tok = m[1].trim();
      if (isValidTagToken(tok) && !seen.has(tok.toLowerCase())) {
        seen.add(tok.toLowerCase());
        found.push({ tag: tok, line: lineNo });
      }
    }
  }

  return found;
}

/** 按关键词过滤标签聚合项（支持带或不带前导 `#` 搜索）。 */
export function filterTagEntries(tags, query) {
  if (!Array.isArray(tags)) return [];
  const q = String(query || '').trim().replace(/^#/, '').toLowerCase();
  if (!q) return tags;
  return tags.filter((item) => String(item?.tag || '').toLowerCase().includes(q));
}
