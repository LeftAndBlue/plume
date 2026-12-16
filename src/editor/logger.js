/**
 * 前端错误日志系统：
 * - 自动脱敏敏感字段（token/password/secret/key/cookie/authorization），绝不写密钥
 * - 5 秒内对同一错误做频控（最多 3 条），防止异常循环刷爆磁盘
 * - 桌面端通过 window.studio.appendLog 追加写入应用日志目录，浏览器端保留内存缓冲便于调试查看
 */

const SECRET_KEY_RE = /(token|password|passwd|secret|apikey|api_key|authorization|cookie|private[_-]?key)/i;
const MAX_MESSAGE_LEN = 1200;
const MAX_STACK_LEN = 4000;
const MAX_CONTEXT_LEN = 1000;
const MAX_RECENT_LOGS = 80;
const BURST_WINDOW_MS = 5000;
const BURST_LIMIT = 3;

const recentLogs = [];
const burstTracker = new Map();

function clip(value, maxLen) {
  const text = String(value ?? '').trim();
  if (text.length <= maxLen) return text;
  return text.slice(0, maxLen) + '…';
}

/** 递归脱敏上下文对象，防止日志泄露令牌、密码或密钥。 */
export function sanitizeLogContext(value, depth = 0) {
  if (value == null) return value;
  if (depth > 3) return '[max-depth]';
  if (typeof value === 'string') return clip(value, 240);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) return value.slice(0, 12).map((item) => sanitizeLogContext(item, depth + 1));
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value).slice(0, 20)) {
      out[k] = SECRET_KEY_RE.test(k) ? '[REDACTED]' : sanitizeLogContext(v, depth + 1);
    }
    return out;
  }
  return String(value);
}

/** 将 Error / 任意异常对象规范化为 `{ level, source, message, stack, context }`。 */
export function formatLogRecord({ level = 'ERROR', source = 'app', error, message, stack, context } = {}) {
  const errObj = error instanceof Error ? error : null;
  const rawMsg =
    message ??
    (errObj
      ? `${errObj.name || 'Error'}: ${errObj.message || ''}`.trim()
      : typeof error === 'object' && error !== null && 'message' in error
        ? String(error.message)
        : String(error ?? '未知错误'));
  const rawStack = stack ?? (errObj?.stack || (typeof error === 'object' && error !== null ? error.stack : '') || '');
  let ctxStr = '';
  if (context !== undefined && context !== null) {
    try {
      ctxStr = clip(JSON.stringify(sanitizeLogContext(context)), MAX_CONTEXT_LEN);
    } catch {
      ctxStr = '';
    }
  }
  return {
    level: String(level || 'ERROR').toUpperCase(),
    source: clip(source || 'app', 64),
    message: clip(rawMsg || '未知错误', MAX_MESSAGE_LEN),
    stack: clip(rawStack, MAX_STACK_LEN),
    context: ctxStr,
  };
}

function shouldDropBurst(key, now) {
  const rec = burstTracker.get(key);
  if (!rec || now - rec.start > BURST_WINDOW_MS) {
    burstTracker.set(key, { start: now, count: 1 });
    if (burstTracker.size > 100) {
      burstTracker.delete(burstTracker.keys().next().value);
    }
    return false;
  }
  rec.count += 1;
  return rec.count > BURST_LIMIT;
}

export function writeAppLog(opts, { writer, now = Date.now() } = {}) {
  const record = formatLogRecord(opts);
  const key = `${record.level}|${record.source}|${record.message}`;
  if (shouldDropBurst(key, now)) return null;

  recentLogs.push({ time: new Date(now).toISOString(), ...record });
  if (recentLogs.length > MAX_RECENT_LOGS) recentLogs.shift();

  const sink =
    writer ||
    (typeof window !== 'undefined' && typeof window.studio?.appendLog === 'function'
      ? (payload) => window.studio.appendLog(payload)
      : null);
  if (sink) {
    try {
      const res = sink(record);
      if (res && typeof res.catch === 'function') res.catch(() => {});
    } catch {
      /* 写日志失败绝不能引发二次崩溃 */
    }
  }
  return record;
}

export function logError(source, error, context, options) {
  return writeAppLog({ level: 'ERROR', source, error, context }, options);
}

export function logWarn(source, message, context, options) {
  return writeAppLog({ level: 'WARN', source, message, context }, options);
}

export function getRecentLogs() {
  return recentLogs.slice();
}

export function resetLogStateForTest() {
  recentLogs.length = 0;
  burstTracker.clear();
}
