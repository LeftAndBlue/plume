/**
 * 自定义主题上传至 GitHub（LeftAndBlue/plume-themes）纯逻辑与引导弹窗。
 * 严格遵循 plume-themes/scripts/lib.mjs 校验规范，免 Token 通过网页预填提交 PR 或 Issue。
 */
import { t } from '../i18n.js';
import {
  BUILTIN_THEME_ID_SET,
  MAX_THEME_CSS_BYTES,
  isValidCustomThemeId,
  parseCssVars,
  slugifyThemeId,
} from './custom-theme.js';
import { THEME_SUBMIT_AUTHOR_KEY } from './storage-keys.js';

export const THEME_REPO_SLUG = 'LeftAndBlue/plume-themes';
export const THEME_PR_NEW_FILE_URL = 'https://github.com/LeftAndBlue/plume-themes/new/main';
export const THEME_ISSUES_NEW_URL = 'https://github.com/LeftAndBlue/plume-themes/issues/new';
export const DEFAULT_MAX_SUBMIT_URL_LENGTH = 6000;

export const REQUIRED_SUBMISSION_CSS_VARS = [
  '--bg',
  '--bg-soft',
  '--chrome-bg',
  '--text',
  '--heading',
  '--accent',
  '--border',
  '--code-bg',
  '--quote-bar',
  '--syn-keyword',
];

const SEMVER_RE = /^\d+\.\d+\.\d+(-[a-z0-9.-]+)?$/i;
const LICENSE_OPTIONS = ['MIT', 'Apache-2.0', 'CC0-1.0', 'GPL-3.0'];

function cleanHeaderValue(val) {
  return String(val ?? '').replace(/[\r\n*]+/g, ' ').trim();
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function formatBytes(bytes) {
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

function utf8ByteLength(text) {
  return new TextEncoder().encode(String(text ?? '')).length;
}

function readSavedAuthor() {
  try {
    return String(localStorage.getItem(THEME_SUBMIT_AUTHOR_KEY) || '').trim();
  } catch {
    return '';
  }
}

function saveAuthor(author) {
  try {
    const clean = String(author || '').trim();
    if (clean) localStorage.setItem(THEME_SUBMIT_AUTHOR_KEY, clean);
  } catch {
    /* ignore */
  }
}

/**
 * 按 LeftAndBlue/plume-themes 规范组装完整可投稿的单文件 CSS。
 * 会重写 @plume-theme 元信息头并同步 :root[data-theme="<id>"] 选择器。
 */
export function buildSubmissionCss({
  id = '',
  name = '',
  nameEn = '',
  author = '',
  version = '1.0.0',
  base = 'white',
  dark = false,
  tags = [],
  description = '',
  descriptionEn = '',
  license = 'MIT',
  rawCss = '',
} = {}) {
  const safeId = String(id || '').trim();
  const safeBase = BUILTIN_THEME_ID_SET.has(base) ? base : dark ? 'night' : 'white';
  const cleanTags = Array.isArray(tags)
    ? tags.map((item) => cleanHeaderValue(item).toLowerCase()).filter(Boolean)
    : String(tags || '')
        .split(',')
        .map((item) => cleanHeaderValue(item).toLowerCase())
        .filter(Boolean);
  const uniqueTags = [...new Set(cleanTags)];

  const headerLines = [
    '/* @plume-theme',
    ` * name: ${cleanHeaderValue(name || safeId)}`,
  ];
  if (cleanHeaderValue(nameEn)) headerLines.push(` * name-en: ${cleanHeaderValue(nameEn)}`);
  if (cleanHeaderValue(author)) headerLines.push(` * author: ${cleanHeaderValue(author)}`);
  if (cleanHeaderValue(version)) headerLines.push(` * version: ${cleanHeaderValue(version)}`);
  headerLines.push(` * base: ${safeBase}`);
  headerLines.push(` * dark: ${dark ? 'true' : 'false'}`);
  if (uniqueTags.length) headerLines.push(` * tags: ${uniqueTags.join(', ')}`);
  if (cleanHeaderValue(description)) headerLines.push(` * description: ${cleanHeaderValue(description)}`);
  if (cleanHeaderValue(descriptionEn)) headerLines.push(` * description-en: ${cleanHeaderValue(descriptionEn)}`);
  if (cleanHeaderValue(license)) headerLines.push(` * license: ${cleanHeaderValue(license)}`);
  headerLines.push(' */');

  let bodyCss = String(rawCss || '')
    .replace(/\/\*\s*@plume-theme\b[\s\S]*?\*\//gi, '')
    .trim();

  if (safeId && bodyCss) {
    bodyCss = bodyCss.replace(
      /:root\[data-theme=["'][^"']+["']\]/g,
      `:root[data-theme="${safeId}"]`,
    );
  }

  return `${headerLines.join('\n')}\n${bodyCss}\n`;
}

/**
 * 1:1 对齐 plume-themes/scripts/lib.mjs 的投稿前预校验。
 */
export function validateThemeSubmission({
  id = '',
  name = '',
  author = '',
  version = '',
  base = 'white',
  dark = false,
  description = '',
  css = '',
} = {}) {
  const errors = [];
  const cleanId = String(id || '').trim();
  const cleanName = String(name || '').trim();
  const cleanAuthor = String(author || '').trim();
  const cleanVersion = String(version || '').trim();
  const cleanDesc = String(description || '').trim();
  const cssText = String(css || '');
  const bytes = utf8ByteLength(cssText);

  if (!isValidCustomThemeId(cleanId)) {
    errors.push({ code: 'id', detail: cleanId });
  }
  if (!cleanName) {
    errors.push({ code: 'name' });
  }
  if (!cleanAuthor) {
    errors.push({ code: 'author' });
  }
  if (!SEMVER_RE.test(cleanVersion)) {
    errors.push({ code: 'version', detail: cleanVersion });
  }
  if (!BUILTIN_THEME_ID_SET.has(base)) {
    errors.push({ code: 'base', detail: base });
  }
  if (!cleanDesc) {
    errors.push({ code: 'description' });
  }
  if (bytes === 0 || bytes > MAX_THEME_CSS_BYTES) {
    errors.push({ code: 'size', detail: formatBytes(bytes) });
  }

  if (cleanId) {
    const selRe = new RegExp(`:root\\[data-theme=["']${escapeRegExp(cleanId)}["']\\]`);
    if (!selRe.test(cssText)) {
      errors.push({ code: 'selector', detail: `:root[data-theme="${cleanId}"]` });
    }
  }

  const vars = parseCssVars(cssText);
  const missingVars = REQUIRED_SUBMISSION_CSS_VARS.filter((k) => !vars[k]);
  if (missingVars.length) {
    errors.push({ code: 'vars', detail: missingVars.join(', ') });
  }

  return {
    ok: errors.length === 0,
    errors,
    missingVars,
    bytes,
    dark: !!dark,
  };
}

/**
 * 构造免 Token 打开 GitHub 网页新建文件提 PR 的链接。
 * 当带 value 参数的 URL 超出安全长度时自动降级为不带 value（由调用方写入剪贴板提示 Ctrl+V）。
 */
export function buildGitHubNewThemeUrl({
  id = '',
  name = '',
  author = '',
  version = '1.0.0',
  css = '',
  maxUrlLength = DEFAULT_MAX_SUBMIT_URL_LENGTH,
} = {}) {
  const cleanId = String(id || '').trim();
  const cleanName = String(name || cleanId).trim();
  const cleanAuthor = String(author || '').trim();
  const cleanVersion = String(version || '1.0.0').trim();
  const filename = `themes/${cleanId}.css`;

  const message = `feat(theme): add ${cleanName} (${cleanId} v${cleanVersion})`;
  const prDesc = [
    '## 主题信息',
    '',
    `- 主题名称：${cleanName}`,
    `- 主题 ID：\`${cleanId}\`（\`${filename}\`）`,
    cleanAuthor ? `- 作者：${cleanAuthor}` : '',
    `- 版本：v${cleanVersion}`,
    '',
    '通过 Plume 应用内「上传到 GitHub」工具提交。',
  ]
    .filter((line) => line !== null && line !== undefined)
    .join('\n');

  const paramsWithValue = new URLSearchParams();
  paramsWithValue.set('filename', filename);
  paramsWithValue.set('message', message);
  paramsWithValue.set('description', prDesc);
  paramsWithValue.set('value', String(css || ''));
  const fullUrl = `${THEME_PR_NEW_FILE_URL}?${paramsWithValue.toString()}`;

  if (fullUrl.length <= maxUrlLength) {
    return { url: fullUrl, valueIncluded: true, filename };
  }

  const paramsFallback = new URLSearchParams();
  paramsFallback.set('filename', filename);
  paramsFallback.set('message', message);
  paramsFallback.set('description', prDesc);
  return {
    url: `${THEME_PR_NEW_FILE_URL}?${paramsFallback.toString()}`,
    valueIncluded: false,
    filename,
  };
}

/**
 * 构造通过 GitHub Issue 投稿主题的备选链接。
 */
export function buildGitHubThemeIssueUrl({
  id = '',
  name = '',
  author = '',
  version = '1.0.0',
  dark = false,
  description = '',
  license = 'MIT',
  css = '',
  maxUrlLength = DEFAULT_MAX_SUBMIT_URL_LENGTH,
} = {}) {
  const cleanId = String(id || '').trim();
  const cleanName = String(name || cleanId).trim();
  const cleanVersion = String(version || '1.0.0').trim();

  const headerLines = [
    '### 主题信息',
    `- 主题名称：${cleanName}`,
    `- 主题 ID：\`${cleanId}\`（目标文件：\`themes/${cleanId}.css\`）`,
    `- 作者：${String(author || '').trim()}`,
    `- 版本：v${cleanVersion}`,
    `- 明暗模式：${dark ? '深色' : '浅色'}`,
    `- 许可证：${license || 'MIT'}`,
    description ? `- 简介：${String(description).trim()}` : '',
    '',
    '### 主题 CSS',
  ].filter((line) => line !== '');

  const buildBody = (cssBlock) => [...headerLines, '', cssBlock].join('\n');

  const fullParams = new URLSearchParams();
  fullParams.set('labels', 'theme-submission');
  fullParams.set('title', `[Theme] ${cleanName} (${cleanId} v${cleanVersion})`);
  fullParams.set('body', buildBody(`\`\`\`css\n${String(css || '').trim()}\n\`\`\``));
  const fullUrl = `${THEME_ISSUES_NEW_URL}?${fullParams.toString()}`;

  if (fullUrl.length <= maxUrlLength) {
    return { url: fullUrl, cssIncluded: true };
  }

  const fallbackParams = new URLSearchParams();
  fallbackParams.set('labels', 'theme-submission');
  fallbackParams.set('title', `[Theme] ${cleanName} (${cleanId} v${cleanVersion})`);
  fallbackParams.set('body', buildBody('<!-- CSS 较长已自动复制到剪贴板，请在此处 Ctrl+V 粘贴 -->'));
  return {
    url: `${THEME_ISSUES_NEW_URL}?${fallbackParams.toString()}`,
    cssIncluded: false,
  };
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function errorText(err) {
  switch (err.code) {
    case 'id':
      return t('themeSubmit.errId');
    case 'name':
      return t('themeSubmit.errName');
    case 'author':
      return t('themeSubmit.errAuthor');
    case 'version':
      return t('themeSubmit.errVersion');
    case 'base':
      return t('themeSubmit.errBase');
    case 'description':
      return t('themeSubmit.errDesc');
    case 'size':
      return t('themeSubmit.errSize', { size: err.detail || '' });
    case 'selector':
      return t('themeSubmit.errSelector', { sel: err.detail || '' });
    case 'vars':
      return t('themeSubmit.errVars', { vars: err.detail || '' });
    default:
      return String(err.code || '');
  }
}

async function copyTextSafe(text) {
  try {
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fallback below */
  }
  return false;
}

async function openExternalUrl(url) {
  if (window.studio?.openExternal) {
    await window.studio.openExternal(url);
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

/**
 * 打开「上传自定义主题到 GitHub」弹窗。
 */
export function openThemeSubmitModal({ openSheet, flash, theme }) {
  if (typeof openSheet !== 'function' || !theme) return;

  const initialId = isValidCustomThemeId(theme.id) ? theme.id : slugifyThemeId(theme.label || theme.id);
  const initialBase = BUILTIN_THEME_ID_SET.has(theme.base) ? theme.base : (theme.dark ? 'night' : 'white');
  const initialTags = Array.isArray(theme.tags) ? theme.tags.join(', ') : String(theme.tags || '');
  const initialSwatch = Array.isArray(theme.swatch) && theme.swatch.length >= 3
    ? theme.swatch
    : (theme.dark ? ['#1e222a', '#e95f59', '#d0d7e2'] : ['#ffffff', '#2563eb', '#24292f']);

  openSheet(
    t('themeSubmit.title'),
    (body, close) => {
      const wrap = el('div', 'ts-modal');

      // 顶部摘要卡片
      const hero = el('div', 'ts-hero');
      const sw = el('span', 'menu-theme-chip');
      sw.style.background = initialSwatch[0];
      sw.style.color = initialSwatch[2];
      const dot = document.createElement('i');
      dot.style.background = initialSwatch[1];
      sw.append(dot, document.createTextNode('Aa'));

      const heroMeta = el('div', 'ts-hero-meta');
      const heroName = el('strong', 'ts-hero-title', theme.label || initialId);
      const heroRepo = el('span', 'ts-hero-repo', `${THEME_REPO_SLUG} · themes/${initialId}.css`);
      heroMeta.append(heroName, heroRepo);
      const modePill = el('span', 'ts-mode-pill', theme.dark ? t('themeGallery.darkShort') : t('themeGallery.lightShort'));
      hero.append(sw, heroMeta, modePill);

      // 表单网格
      const grid = el('div', 'ts-grid');
      const makeInputField = (labelKey, { value = '', placeholder = '', full = false } = {}) => {
        const field = el('label', `ts-field${full ? ' is-full' : ''}`);
        field.appendChild(el('span', 'tc-label', t(labelKey)));
        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'menu-input tc-input';
        input.value = value;
        input.placeholder = placeholder;
        field.appendChild(input);
        grid.appendChild(field);
        return input;
      };

      const nameInput = makeInputField('themeSubmit.name', {
        value: theme.label || '',
        placeholder: t('themeSubmit.namePh'),
      });
      const nameEnInput = makeInputField('themeSubmit.nameEn', {
        value: theme.nameEn || '',
        placeholder: t('themeSubmit.nameEnPh'),
      });
      const idInput = makeInputField('themeSubmit.id', {
        value: initialId,
        placeholder: t('themeSubmit.idPh'),
      });
      const authorInput = makeInputField('themeSubmit.author', {
        value: theme.author || readSavedAuthor(),
        placeholder: t('themeSubmit.authorPh'),
      });
      const versionInput = makeInputField('themeSubmit.version', {
        value: theme.version || '1.0.0',
        placeholder: '1.0.0',
      });

      const licenseField = el('label', 'ts-field');
      licenseField.appendChild(el('span', 'tc-label', t('themeSubmit.license')));
      const licenseSelect = document.createElement('select');
      licenseSelect.className = 'menu-select tc-select';
      const initialLicense = LICENSE_OPTIONS.includes(theme.license) ? theme.license : 'MIT';
      for (const lic of LICENSE_OPTIONS) {
        const opt = document.createElement('option');
        opt.value = lic;
        opt.textContent = lic;
        if (lic === initialLicense) opt.selected = true;
        licenseSelect.appendChild(opt);
      }
      licenseField.appendChild(licenseSelect);
      grid.appendChild(licenseField);

      const tagsInput = makeInputField('themeSubmit.tags', {
        value: initialTags,
        placeholder: t('themeSubmit.tagsPh'),
        full: true,
      });

      const descField = el('label', 'ts-field is-full');
      descField.appendChild(el('span', 'tc-label', t('themeSubmit.desc')));
      const descInput = document.createElement('textarea');
      descInput.className = 'feedback-textarea ts-desc-input';
      descInput.rows = 2;
      descInput.value = theme.description || '';
      descInput.placeholder = t('themeSubmit.descPh');
      descField.appendChild(descInput);
      grid.appendChild(descField);

      // 校验提示区
      const validationBox = el('div', 'ts-validation');

      // CSS 预览
      const previewDetails = el('details', 'feedback-preview ts-preview');
      previewDetails.appendChild(el('summary', '', t('themeSubmit.previewCss')));
      const previewPre = el('pre', 'feedback-preview-pre ts-preview-pre');
      previewDetails.appendChild(previewPre);

      const note = el('p', 'feedback-note ts-note');

      // 底部按钮
      const footer = el('div', 'ts-foot');
      const leftGroup = el('div', 'ts-foot-group');
      const rightGroup = el('div', 'ts-foot-group');

      const copyBtn = el('button', 'menu-btn', t('themeSubmit.copyCss'));
      copyBtn.type = 'button';
      const issueBtn = el('button', 'menu-btn', t('themeSubmit.submitIssue'));
      issueBtn.type = 'button';
      const cancelBtn = el('button', 'menu-btn is-subtle', t('customTheme.cancel'));
      cancelBtn.type = 'button';
      const submitBtn = el('button', 'menu-btn is-primary', t('themeSubmit.submitPr'));
      submitBtn.type = 'button';

      leftGroup.append(copyBtn, issueBtn);
      rightGroup.append(cancelBtn, submitBtn);
      footer.append(leftGroup, rightGroup);

      const collectState = () => {
        const meta = {
          id: idInput.value.trim(),
          name: nameInput.value.trim(),
          nameEn: nameEnInput.value.trim(),
          author: authorInput.value.trim(),
          version: versionInput.value.trim(),
          base: initialBase,
          dark: !!theme.dark,
          tags: tagsInput.value
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          description: descInput.value.trim(),
          descriptionEn: theme.descriptionEn || '',
          license: licenseSelect.value || 'MIT',
        };
        const css = buildSubmissionCss({
          ...meta,
          rawCss: theme.rawCss || '',
        });
        const validation = validateThemeSubmission({
          ...meta,
          css,
        });
        const prInfo = buildGitHubNewThemeUrl({
          id: meta.id,
          name: meta.name,
          author: meta.author,
          version: meta.version,
          css,
        });
        return { meta, css, validation, prInfo };
      };

      const focusFirstError = (errors) => {
        const code = errors[0]?.code;
        if (code === 'name') nameInput.focus();
        else if (code === 'id' || code === 'selector') idInput.focus();
        else if (code === 'author') authorInput.focus();
        else if (code === 'version') versionInput.focus();
        else if (code === 'description') descInput.focus();
      };

      const syncUi = () => {
        const { meta, css, validation, prInfo } = collectState();
        heroName.textContent = meta.name || meta.id || t('themeSubmit.title');
        heroRepo.textContent = `${THEME_REPO_SLUG} · themes/${meta.id || '<id>'}.css`;
        previewPre.textContent = css;

        validationBox.replaceChildren();
        validationBox.classList.toggle('is-ok', validation.ok);
        validationBox.classList.toggle('is-bad', !validation.ok);

        if (validation.ok) {
          validationBox.textContent = t('themeSubmit.checkPass', { size: formatBytes(validation.bytes) });
        } else {
          const title = el('div', 'ts-val-title', t('themeSubmit.checkFail'));
          const ul = el('ul', 'ts-val-list');
          for (const err of validation.errors) {
            ul.appendChild(el('li', '', errorText(err)));
          }
          validationBox.append(title, ul);
        }

        note.textContent = prInfo.valueIncluded
          ? t('themeSubmit.notePrefill')
          : t('themeSubmit.noteClipboard');
      };

      for (const input of [nameInput, nameEnInput, idInput, authorInput, versionInput, tagsInput, descInput]) {
        input.addEventListener('input', syncUi);
      }
      licenseSelect.addEventListener('change', syncUi);

      copyBtn.addEventListener('click', async () => {
        const { css } = collectState();
        const ok = await copyTextSafe(css);
        flash?.(ok ? t('themeSubmit.copiedCss') : t('themeSubmit.copyFail'));
      });

      issueBtn.addEventListener('click', async () => {
        const { meta, css, validation } = collectState();
        if (!validation.ok) {
          flash?.(errorText(validation.errors[0]));
          focusFirstError(validation.errors);
          return;
        }
        saveAuthor(meta.author);
        const copied = await copyTextSafe(css);
        const { url, cssIncluded } = buildGitHubThemeIssueUrl({ ...meta, css });
        try {
          await openExternalUrl(url);
          flash?.(
            cssIncluded
              ? t('themeSubmit.openedIssuePrefill')
              : copied
                ? t('themeSubmit.openedIssueCopied')
                : t('themeSubmit.openedIssueNoCopy'),
          );
        } catch (err) {
          flash?.(t('themeSubmit.openFail', { err: err?.message || err }));
        }
      });

      submitBtn.addEventListener('click', async () => {
        const { meta, css, validation, prInfo } = collectState();
        if (!validation.ok) {
          flash?.(errorText(validation.errors[0]));
          focusFirstError(validation.errors);
          return;
        }
        saveAuthor(meta.author);
        const copied = await copyTextSafe(css);
        try {
          await openExternalUrl(prInfo.url);
          flash?.(
            prInfo.valueIncluded
              ? t('themeSubmit.openedPrPrefill', { file: prInfo.filename })
              : copied
                ? t('themeSubmit.openedPrCopied', { file: prInfo.filename })
                : t('themeSubmit.openedPrNoCopy', { file: prInfo.filename }),
          );
        } catch (err) {
          flash?.(t('themeSubmit.openFail', { err: err?.message || err }));
        }
      });

      cancelBtn.addEventListener('click', () => close());

      wrap.append(hero, grid, validationBox, previewDetails, note, footer);
      body.appendChild(wrap);
      syncUi();
    },
    { wide: true },
  );
}
