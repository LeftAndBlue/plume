/**
 * GitHub Issues 反馈引导（纯函数 + 应用内轻量弹窗）：
 * - 引导用户选择 Bug 反馈或功能建议，自动汇总环境信息与脱敏后的最近日志
 * - 通过 URL query 预填 .github/ISSUE_TEMPLATE/ 表单，受控截断避免超长 URL 被拒
 * - 绝不自动静默上报；仅在用户主动点击后拉起系统浏览器前往 GitHub 提交
 */
import { getRecentLogs } from './logger.js';
import { currentThemeId } from './theme.js';
import { i18n, t } from '../i18n.js';

export const GITHUB_ISSUES_NEW_URL = 'https://github.com/LeftAndBlue/plume/issues/new';
export const DEFAULT_MAX_ISSUE_URL_LENGTH = 6000;

const TRUNCATE_BANNER = '...(earlier log lines omitted to fit URL limit; copy full diagnostics if needed)...\n';

/** 对待提交或预览的诊断日志执行隐私与凭据脱敏。 */
export function sanitizeFeedbackLogs(text) {
  let out = String(text ?? '');
  if (!out) return '';
  // Windows 路径用户名：C:\Users\Alice\... 或 C:/Users/Alice/...
  out = out.replace(/([A-Za-z]:\\Users\\)([^\\\r\n\s"'<>|]+)/gi, '$1<user>');
  out = out.replace(/([A-Za-z]:\/Users\/)([^/\r\n\s"'<>|]+)/gi, '$1<user>');
  // macOS / Linux 家目录用户名
  out = out.replace(/(\/(?:Users|home)\/)([^/\r\n\s"'<>|]+)/g, '$1<user>');
  // 带认证凭据的 URL：https://user:pass@host
  out = out.replace(/(https?:\/\/)([^/\s@:]+):([^/\s@]+)@/gi, '$1[REDACTED]@');
  // Bearer token 与常见 GitHub PAT
  out = out.replace(/\b(Bearer\s+)[A-Za-z0-9._~+/-]{8,}/gi, '$1[REDACTED]');
  out = out.replace(/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{16,}\b/g, '[REDACTED]');
  out = out.replace(/\bgithub_pat_[A-Za-z0-9_]{16,}\b/g, '[REDACTED]');
  // 常见 key=value / "key": "value" 敏感字段
  out = out.replace(
    /((?:"|')?(?:token|password|passwd|secret|api[_-]?key|authorization|cookie|private[_-]?key)(?:"|')?\s*[:=]\s*)(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s,;}\]]+)/gi,
    '$1[REDACTED]',
  );
  return out.trim();
}

function extractWebViewVersion(userAgent) {
  const ua = String(userAgent || '');
  const edg = /Edg(?:A|iOS)?\/([\d.]+)/.exec(ua);
  if (edg) return `WebView2 / Edge ${edg[1]}`;
  const chrome = /Chrome\/([\d.]+)/.exec(ua);
  if (chrome) return `Chromium ${chrome[1]}`;
  return '';
}

/** 格式化将要预填进 GitHub Issue「运行环境」字段的文本。 */
export function formatEnvironmentBlock({
  version = '0.6.0',
  platform = 'windows',
  arch = '',
  tauri = '2',
  theme = 'white',
  locale = 'zh-CN',
  userAgent = '',
} = {}) {
  const osLine = arch ? `${platform} (${arch})` : platform;
  const webview = extractWebViewVersion(userAgent);
  const lines = [
    `- Plume: v${version}`,
    `- OS: ${osLine}`,
    `- Runtime: Tauri ${tauri}${webview ? ` · ${webview}` : ''}`,
    `- Theme / Locale: ${theme} / ${locale}`,
  ];
  return lines.join('\n');
}

function buildIssueUrlFromParams({ type, title, summary, environment, logs }) {
  const isFeature = type === 'feature';
  const params = new URLSearchParams();
  params.set('template', isFeature ? 'feature_request.yml' : 'bug_report.yml');
  params.set('labels', isFeature ? 'enhancement' : 'bug');

  const rawTitle = String(title || '').trim();
  const prefix = isFeature ? '[Feature] ' : '[Bug] ';
  const finalTitle = rawTitle
    ? /^\[(bug|feature)\]/i.test(rawTitle)
      ? rawTitle
      : prefix + rawTitle
    : prefix;
  params.set('title', finalTitle);

  const cleanSummary = String(summary || '').trim();
  if (cleanSummary) {
    params.set(isFeature ? 'problem' : 'summary', cleanSummary);
  }
  const cleanEnv = String(environment || '').trim();
  if (cleanEnv) {
    params.set('environment', cleanEnv);
  }
  const cleanLogs = !isFeature ? String(logs || '').trim() : '';
  if (cleanLogs) {
    params.set('logs', cleanLogs);
  }
  return `${GITHUB_ISSUES_NEW_URL}?${params.toString()}`;
}

/**
 * 构造带模板与预填字段的 GitHub Issue 链接，并对超长日志做尾保留截断以保证 URL 合法可用。
 */
export function buildGitHubIssueUrl({
  type = 'bug',
  title = '',
  summary = '',
  environment = '',
  logs = '',
  maxUrlLength = DEFAULT_MAX_ISSUE_URL_LENGTH,
} = {}) {
  const sanitizedLogs = type === 'feature' ? '' : sanitizeFeedbackLogs(logs);
  const fullUrl = buildIssueUrlFromParams({
    type,
    title,
    summary,
    environment,
    logs: sanitizedLogs,
  });
  if (fullUrl.length <= maxUrlLength || !sanitizedLogs) {
    return { url: fullUrl, logsTruncated: false };
  }

  // URL 超出上限时，用二分搜索从日志末尾保留尽可能多的最新内容（不会切坏 UTF-16 代理对）
  const chars = Array.from(sanitizedLogs);
  let lo = 0;
  let hi = chars.length;
  let bestUrl = buildIssueUrlFromParams({ type, title, summary, environment, logs: '' });

  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const tail = chars.slice(chars.length - mid).join('');
    // 尽量对齐到完整行首
    const nl = tail.indexOf('\n');
    const aligned = mid < chars.length && nl > 0 && nl < tail.length - 1 ? tail.slice(nl + 1) : tail;
    const candidateLogs = mid === 0 ? '' : TRUNCATE_BANNER + aligned;
    const candidateUrl = buildIssueUrlFromParams({
      type,
      title,
      summary,
      environment,
      logs: candidateLogs,
    });
    if (candidateUrl.length <= maxUrlLength) {
      bestUrl = candidateUrl;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  return { url: bestUrl, logsTruncated: true };
}

/** 生成用于「复制完整诊断信息」的 Markdown 文本（不受 URL 长度截断影响）。 */
export function buildDiagnosticClipboardText({ environment = '', logs = '' } = {}) {
  const parts = [];
  const envText = String(environment || '').trim();
  if (envText) {
    parts.push('### 运行环境\n' + envText);
  }
  const cleanLogs = sanitizeFeedbackLogs(logs);
  if (cleanLogs) {
    parts.push('### 最近错误日志（已脱敏）\n```text\n' + cleanLogs + '\n```');
  }
  return parts.join('\n\n');
}

function formatMemoryLogsFallback() {
  const entries = getRecentLogs();
  if (!entries.length) return '';
  return entries
    .slice(-30)
    .map((e) => {
      const head = `[${e.time}] [${e.level}] [${e.source}] ${e.message}`;
      const ctx = e.context ? `\n  context: ${e.context}` : '';
      const st = e.stack ? `\n  stack: ${String(e.stack).split('\n').slice(0, 6).join('\n    ')}` : '';
      return head + ctx + st;
    })
    .join('\n');
}

/** 打开「反馈问题与建议（GitHub Issues）」应用内引导弹窗。 */
export async function openFeedbackModal({ openSheet, flash, openLogs }) {
  const info = (await window.studio?.info?.().catch(() => null)) || {};
  const environment = formatEnvironmentBlock({
    version: info.version || '0.6.0',
    platform: info.platform || 'windows',
    arch: info.arch || '',
    tauri: info.tauri || '2',
    theme: currentThemeId(),
    locale: i18n.locale,
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
  });

  let rawLogs = '';
  let logFileName = '';
  if (window.studio?.readRecentLogs) {
    try {
      const res = await window.studio.readRecentLogs(40, 12000);
      rawLogs = res?.content || '';
      logFileName = res?.fileName || '';
    } catch {
      rawLogs = '';
    }
  }
  if (!rawLogs) {
    rawLogs = formatMemoryLogsFallback();
  }
  const sanitizedLogs = sanitizeFeedbackLogs(rawLogs);

  openSheet(t('feedback.title'), (body, close) => {
    const wrap = document.createElement('div');
    wrap.className = 'feedback-modal';

    let kind = 'bug';
    let includeLogs = Boolean(sanitizedLogs);

    // 1. 类型切换
    const seg = document.createElement('div');
    seg.className = 'feedback-type-group';
    const bugBtn = document.createElement('button');
    bugBtn.type = 'button';
    bugBtn.className = 'feedback-type-btn is-active';
    bugBtn.textContent = t('feedback.typeBug');
    const featBtn = document.createElement('button');
    featBtn.type = 'button';
    featBtn.className = 'feedback-type-btn';
    featBtn.textContent = t('feedback.typeFeature');
    seg.append(bugBtn, featBtn);

    // 2. 可选标题与简述
    const titleField = document.createElement('label');
    titleField.className = 'feedback-field';
    const titleLbl = document.createElement('span');
    titleLbl.className = 'feedback-label';
    titleLbl.textContent = t('feedback.titleLabel');
    const titleInput = document.createElement('input');
    titleInput.type = 'text';
    titleInput.className = 'menu-input';
    titleField.append(titleLbl, titleInput);

    const summaryField = document.createElement('label');
    summaryField.className = 'feedback-field';
    const summaryLbl = document.createElement('span');
    summaryLbl.className = 'feedback-label';
    summaryLbl.textContent = t('feedback.summaryLabel');
    const summaryInput = document.createElement('textarea');
    summaryInput.className = 'feedback-textarea';
    summaryInput.rows = 3;
    summaryField.append(summaryLbl, summaryInput);

    // 3. 环境与日志勾选
    const diagBox = document.createElement('div');
    diagBox.className = 'feedback-diag';

    const logRow = document.createElement('label');
    logRow.className = 'feedback-check';
    const logCb = document.createElement('input');
    logCb.type = 'checkbox';
    logCb.checked = includeLogs;
    logCb.disabled = !sanitizedLogs;
    const logText = document.createElement('span');
    logText.textContent = sanitizedLogs
      ? t('feedback.includeLogs', { file: logFileName ? ` (${logFileName})` : '' })
      : t('feedback.noLogs');
    logRow.append(logCb, logText);

    const previewDetails = document.createElement('details');
    previewDetails.className = 'feedback-preview';
    const previewSummary = document.createElement('summary');
    previewSummary.textContent = t('feedback.previewSummary');
    const previewPre = document.createElement('pre');
    previewPre.className = 'feedback-preview-pre';
    previewDetails.append(previewSummary, previewPre);

    const privacyNote = document.createElement('p');
    privacyNote.className = 'feedback-note';
    privacyNote.textContent = t('feedback.privacyNote');

    diagBox.append(logRow, previewDetails, privacyNote);

    // 4. 底部操作栏
    const footer = document.createElement('div');
    footer.className = 'feedback-foot';
    const leftTools = document.createElement('div');
    leftTools.className = 'feedback-foot-group';
    const rightTools = document.createElement('div');
    rightTools.className = 'feedback-foot-group';

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'menu-btn is-subtle';
    copyBtn.textContent = t('feedback.copyDiag');

    const logDirBtn = document.createElement('button');
    logDirBtn.type = 'button';
    logDirBtn.className = 'menu-btn is-subtle';
    logDirBtn.textContent = t('feedback.openLogFolder');
    if (!window.studio?.openLogFolder) logDirBtn.hidden = true;

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'menu-btn is-subtle';
    cancelBtn.textContent = t('feedback.cancel');

    const submitBtn = document.createElement('button');
    submitBtn.type = 'button';
    submitBtn.className = 'menu-btn is-primary';
    submitBtn.textContent = t('feedback.openGithub');

    leftTools.append(copyBtn, logDirBtn);
    rightTools.append(cancelBtn, submitBtn);
    footer.append(leftTools, rightTools);

    const syncUi = () => {
      const isBug = kind === 'bug';
      bugBtn.classList.toggle('is-active', isBug);
      featBtn.classList.toggle('is-active', !isBug);
      titleInput.placeholder = isBug ? t('feedback.titlePhBug') : t('feedback.titlePhFeature');
      summaryInput.placeholder = isBug ? t('feedback.summaryPhBug') : t('feedback.summaryPhFeature');
      logRow.hidden = !isBug;
      const activeLogs = isBug && includeLogs ? sanitizedLogs : '';
      previewPre.textContent = buildDiagnosticClipboardText({
        environment,
        logs: activeLogs,
      });
    };

    bugBtn.addEventListener('click', () => {
      kind = 'bug';
      syncUi();
    });
    featBtn.addEventListener('click', () => {
      kind = 'feature';
      syncUi();
    });
    logCb.addEventListener('change', () => {
      includeLogs = logCb.checked;
      syncUi();
    });

    copyBtn.addEventListener('click', async () => {
      const text = buildDiagnosticClipboardText({
        environment,
        logs: kind === 'bug' && includeLogs ? sanitizedLogs : '',
      });
      try {
        await navigator.clipboard.writeText(text);
        flash(t('feedback.copied'));
      } catch {
        flash(t('feedback.copyFailed'));
      }
    });

    logDirBtn.addEventListener('click', () => {
      openLogs?.();
    });

    cancelBtn.addEventListener('click', close);

    submitBtn.addEventListener('click', async () => {
      const { url, logsTruncated } = buildGitHubIssueUrl({
        type: kind,
        title: titleInput.value,
        summary: summaryInput.value,
        environment,
        logs: kind === 'bug' && includeLogs ? sanitizedLogs : '',
      });
      try {
        if (window.studio?.openExternal) {
          await window.studio.openExternal(url);
        } else {
          window.open(url, '_blank', 'noopener');
        }
        close();
        flash(logsTruncated ? t('feedback.openedTruncated') : t('feedback.opened'));
      } catch (err) {
        flash(t('feedback.openFailed', { err: err?.message || err }));
      }
    });

    syncUi();
    wrap.append(seg, titleField, summaryField, diagBox, footer);
    body.appendChild(wrap);
    requestAnimationFrame(() => titleInput.focus());
  });
}
