import { t } from '../i18n.js';

/** 相对时间与摘要（支持中英文切换）。 */
export function relTime(ms) {
  if (!ms) return '';
  const diff = Date.now() - ms;
  const min = 60000;
  const hour = 60 * min;
  const day = 24 * hour;
  if (diff < min) return t('time.justNow');
  if (diff < hour) return t('time.minsAgo', { n: Math.floor(diff / min) });
  if (diff < day) return t('time.hoursAgo', { n: Math.floor(diff / hour) });
  if (diff < 7 * day) return t('time.daysAgo', { n: Math.floor(diff / day) });
  const d = new Date(ms);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return d.getFullYear() === new Date().getFullYear() ? `${mm}-${dd}` : `${d.getFullYear()}-${mm}-${dd}`;
}

export function fileSnippet(raw, plainInline) {
  if (!raw) return '';
  for (const line of String(raw).split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    if (/^(`{3,}|~{3,})/.test(t)) continue;
    if (/^!\[/.test(t)) continue;
    if (/^\|/.test(t)) continue;
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) continue;
    const clean = plainInline(
      t.replace(/^\s{0,3}#{1,6}\s*/, '').replace(/^>\s*/, '').replace(/^([-*+]|\d+[.)])\s+/, ''),
    );
    if (clean) return clean;
  }
  return '';
}

export const stripMdExt = (name) => name.replace(/\.(md|markdown|txt)$/i, '');
