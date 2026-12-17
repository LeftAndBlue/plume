/**
 * 导出用代码块静态语法高亮（HTML / PDF / 长图 / 微信公众号）：
 * - 复用编辑器同源的 `codeLanguages`（118+ 种语言懒加载）与 `@lezer/highlight`；
 * - HTML / PDF / 长图输出 `.tok-*` 类名，自动继承当前主题 `--syn-*` CSS 变量；
 * - 微信公众号导出由 `wechat-html.js` 将 `.tok-*` 转换为内联 `style="color:..."`。
 */
import { highlightCode, tagHighlighter, tags } from '@lezer/highlight';
import { canonicalLanguage, codeLanguages } from './code-languages.js';

const escCode = (s) =>
  String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export const exportCodeHighlighter = tagHighlighter([
  { tag: [tags.keyword, tags.tagName], class: 'tok-kw' },
  { tag: [tags.name, tags.macroName], class: 'tok-name' },
  { tag: [tags.propertyName, tags.attributeName], class: 'tok-op' },
  {
    tag: [tags.function(tags.variableName), tags.definition(tags.variableName), tags.labelName],
    class: 'tok-func',
  },
  {
    tag: [tags.constant(tags.name), tags.standard(tags.name), tags.atom, tags.bool, tags.self, tags.null],
    class: 'tok-const',
  },
  {
    tag: [tags.typeName, tags.className, tags.number, tags.namespace],
    class: 'tok-type',
  },
  {
    tag: [
      tags.operator,
      tags.operatorKeyword,
      tags.url,
      tags.escape,
      tags.regexp,
      tags.special(tags.string),
    ],
    class: 'tok-op',
  },
  { tag: [tags.punctuation, tags.bracket], class: 'tok-punct' },
  { tag: [tags.meta, tags.comment], class: 'tok-cmt' },
  { tag: [tags.string, tags.inserted], class: 'tok-str' },
  { tag: [tags.invalid, tags.deleted], class: 'tok-inv' },
]);

/** 已加载的语言解析器缓存：canonicalName -> Language */
const loadedLanguages = new Map();
const loadingPromises = new Map();

function findDescription(rawLang) {
  const raw = String(rawLang || '').trim().split(/\s+/)[0] || '';
  if (!raw) return { key: '', desc: null };
  const key = canonicalLanguage(raw);
  const lower = key.toLowerCase();
  const desc = codeLanguages.find(
    (d) => d.name.toLowerCase() === lower || d.alias.some((a) => a.toLowerCase() === lower),
  );
  return { key: lower, desc: desc || null };
}

export async function ensureCodeLanguageLoaded(rawLang) {
  const { key, desc } = findDescription(rawLang);
  if (!key || !desc || key === 'mermaid') return null;
  if (loadedLanguages.has(key)) return loadedLanguages.get(key);
  if (loadingPromises.has(key)) return loadingPromises.get(key);

  const p = Promise.resolve()
    .then(() => desc.load())
    .then((support) => {
      const lang = support?.language || null;
      if (lang) loadedLanguages.set(key, lang);
      return lang;
    })
    .catch(() => null)
    .finally(() => {
      loadingPromises.delete(key);
    });
  loadingPromises.set(key, p);
  return p;
}

/** 扫描 Markdown 文本中所有围栏代码块的语言标识并预加载其语法解析器。 */
export async function preloadCodeLanguages(markdown) {
  const lines = String(markdown || '').replace(/\r\n?/g, '\n').split('\n');
  const langs = new Set();
  let fence = null;
  let fenceLen = 0;
  for (const line of lines) {
    const m = /^\s{0,3}(`{3,}|~{3,})\s*([^`~]*)$/.exec(line);
    if (!m) continue;
    const ch = m[1][0];
    const len = m[1].length;
    const info = m[2].trim();
    if (!fence) {
      fence = ch;
      fenceLen = len;
      const langToken = info.split(/\s+/)[0];
      if (langToken && langToken.toLowerCase() !== 'mermaid') langs.add(langToken);
    } else if (ch === fence && len >= fenceLen && !info) {
      fence = null;
      fenceLen = 0;
    }
  }
  if (!langs.size) return;
  await Promise.all([...langs].map((l) => ensureCodeLanguageLoaded(l)));
}

/**
 * 将代码文本按指定语言做静态词法高亮，输出带 `<span class="tok-*">` 的安全 HTML。
 * 若对应语言尚未加载或无法识别，平滑回退为转义纯文本。
 */
export function highlightCodeHtml(code, rawLang) {
  const src = String(code ?? '');
  if (!src) return '';
  const { key } = findDescription(rawLang);
  const language = key ? loadedLanguages.get(key) : null;
  if (!language?.parser) return escCode(src);

  try {
    const tree = language.parser.parse(src);
    let out = '';
    highlightCode(
      src,
      tree,
      exportCodeHighlighter,
      (text, classes) => {
        const safe = escCode(text);
        out += classes ? `<span class="${classes}">${safe}</span>` : safe;
      },
      () => {
        out += '\n';
      },
    );
    return out;
  } catch {
    return escCode(src);
  }
}
