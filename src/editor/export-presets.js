/**
 * 自定义导出预设与 Pandoc 配置存储（纯 JS、无 DOM 依赖，便于 Node 单测）。
 *
 * 安全不变量：
 * - EXPORT_HOOKS_ENABLED_KEY 默认为 false，且不在 SETTINGS_KEYS 中。
 * - sanitizeImportedPresetsJson() 会将任何含 beforeHook / afterHook 的导入预设强制标记为 hooksTrusted: false，
 *   确保导入外部 settings.json 不会静默执行任意命令。
 */
import {
  EXPORT_HOOKS_ENABLED_KEY,
  EXPORT_PRESETS_KEY,
  PANDOC_PATH_KEY,
} from "./storage-keys.js";

export const PANDOC_DOWNLOAD_URL = "https://pandoc.org/installing.html";
export const PANDOC_WINGET_CMD = "winget install --id JohnMacFarlane.Pandoc";

export const PANDOC_IMPORT_EXTS = [
  "docx",
  "epub",
  "tex",
  "latex",
  "rst",
  "odt",
  "rtf",
  "html",
  "htm",
  "org",
  "textile",
];

/** 拖放窗口时自动识别为 Pandoc 反向导入的扩展名（避开可能被普通打开的 .html）。 */
export const PANDOC_DROP_IMPORT_EXTS = [
  "docx",
  "epub",
  "tex",
  "latex",
  "rst",
  "odt",
  "rtf",
  "org",
  "textile",
];

export const BUILTIN_EXPORT_FORMATS = [
  { id: "pdf", label: "PDF", ext: "pdf", filterName: "PDF 文档" },
  { id: "png", label: "PNG 长图", ext: "png", filterName: "PNG 图片" },
  { id: "html", label: "HTML（含样式）", ext: "html", filterName: "HTML 文档" },
  { id: "html-bare", label: "HTML（无样式）", ext: "html", filterName: "HTML 文档" },
  { id: "docx", label: "Word (.docx)", ext: "docx", filterName: "Word 文档" },
  { id: "rtf", label: "RTF", ext: "rtf", filterName: "RTF 文档" },
  { id: "epub", label: "EPUB", ext: "epub", filterName: "EPUB 电子书" },
  { id: "latex", label: "LaTeX (.tex)", ext: "tex", filterName: "LaTeX 文档" },
];

export const PANDOC_EXPORT_FORMATS = [
  { id: "docx", label: "Word (.docx)", ext: "docx", filterName: "Word 文档" },
  { id: "epub", label: "EPUB (.epub)", ext: "epub", filterName: "EPUB 电子书" },
  { id: "latex", label: "LaTeX (.tex)", ext: "tex", filterName: "LaTeX 文档" },
  { id: "html", label: "HTML (.html)", ext: "html", filterName: "HTML 文档" },
  { id: "pdf", label: "PDF (.pdf)", ext: "pdf", filterName: "PDF 文档" },
  { id: "pptx", label: "PowerPoint (.pptx)", ext: "pptx", filterName: "PowerPoint 演示文稿" },
  { id: "odt", label: "ODT (.odt)", ext: "odt", filterName: "ODT 文档" },
  { id: "rst", label: "reStructuredText (.rst)", ext: "rst", filterName: "RST 文档" },
  { id: "rtf", label: "RTF (.rtf)", ext: "rtf", filterName: "RTF 文档" },
  { id: "custom", label: "自定义格式", ext: "out", filterName: "导出文件" },
];

export const STARTER_EXPORT_PRESETS = [
  {
    name: "Word（Pandoc 含目录）",
    engine: "pandoc",
    format: "docx",
    ext: "docx",
    extraArgs: "--toc --number-sections",
    templatePath: "",
    outputPattern: "",
    beforeHook: "",
    afterHook: "",
    hookTimeoutSec: 30,
  },
  {
    name: "EPUB 电子书（Pandoc）",
    engine: "pandoc",
    format: "epub",
    ext: "epub",
    extraArgs: "--toc --split-level=2",
    templatePath: "",
    outputPattern: "",
    beforeHook: "",
    afterHook: "",
    hookTimeoutSec: 30,
  },
  {
    name: "LaTeX 论文（Pandoc）",
    engine: "pandoc",
    format: "latex",
    ext: "tex",
    extraArgs: "-s --toc --number-sections",
    templatePath: "",
    outputPattern: "",
    beforeHook: "",
    afterHook: "",
    hookTimeoutSec: 30,
  },
  {
    name: "PDF 论文版式（内置）",
    engine: "builtin",
    format: "pdf",
    ext: "pdf",
    builtinTemplate: "paper",
    pdfPageNumbers: true,
    outputPattern: "",
    beforeHook: "",
    afterHook: "",
    hookTimeoutSec: 30,
  },
];

export const EXPORT_PLACEHOLDERS = [
  { token: "${dir}", desc: "文档目录" },
  { token: "${name}", desc: "无扩展名文件名" },
  { token: "${ext}", desc: "目标扩展名" },
  { token: "${date}", desc: "日期 YYYY-MM-DD" },
  { token: "${datetime}", desc: "时间 YYYYMMDD-HHmm" },
  { token: "${input}", desc: "源文档路径" },
  { token: "${output}", desc: "输出文件路径" },
  { token: "${outDir}", desc: "输出目录" },
];

function safeStorage(storage) {
  if (storage) return storage;
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function getFileExtension(path) {
  const s = String(path || "").trim();
  const base = s.split(/[\\/]/).pop() || "";
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return "";
  return base.slice(dot + 1).toLowerCase();
}

export function isPandocImportablePath(path) {
  const ext = getFileExtension(path);
  return PANDOC_IMPORT_EXTS.includes(ext);
}

export function isPandocDropImportablePath(path) {
  const ext = getFileExtension(path);
  return PANDOC_DROP_IMPORT_EXTS.includes(ext);
}

export function getFormatMeta(engine, formatId) {
  const list = engine === "builtin" ? BUILTIN_EXPORT_FORMATS : PANDOC_EXPORT_FORMATS;
  return list.find((f) => f.id === formatId) || list[0];
}

export function hasPresetHooks(preset) {
  return Boolean(
    String(preset?.beforeHook || "").trim() || String(preset?.afterHook || "").trim(),
  );
}

export function clampHookTimeout(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 30;
  return Math.min(120, Math.max(5, Math.round(num)));
}

function makePresetId() {
  return "ep-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 7);
}

export function normalizeExportPreset(raw, { forceUntrustedIfHooks = false } = {}) {
  const src = raw && typeof raw === "object" ? raw : {};
  const engine = src.engine === "builtin" ? "builtin" : "pandoc";
  const formatList = engine === "builtin" ? BUILTIN_EXPORT_FORMATS : PANDOC_EXPORT_FORMATS;
  const format = formatList.some((f) => f.id === src.format) ? src.format : formatList[0].id;
  const meta = getFormatMeta(engine, format);
  const rawExt = String(src.ext || meta.ext || "").trim().replace(/^\.+/, "").toLowerCase();
  const ext = rawExt || meta.ext || "out";
  const builtinTemplate =
    src.builtinTemplate === "doc" || src.builtinTemplate === "book" || src.builtinTemplate === "paper"
      ? src.builtinTemplate
      : "";
  const pdfPageNumbers =
    typeof src.pdfPageNumbers === "boolean" ? src.pdfPageNumbers : null;
  const beforeHook = String(src.beforeHook || "");
  const afterHook = String(src.afterHook || "");
  const withHooks = Boolean(beforeHook.trim() || afterHook.trim());
  let hooksTrusted = src.hooksTrusted !== false;
  if (withHooks && forceUntrustedIfHooks) hooksTrusted = false;

  return {
    id: String(src.id || "").trim() || makePresetId(),
    name: String(src.name || "").trim() || "未命名预设",
    engine,
    format,
    ext,
    builtinTemplate,
    pdfPageNumbers,
    extraArgs: String(src.extraArgs || ""),
    templatePath: String(src.templatePath || ""),
    outputPattern: String(src.outputPattern || ""),
    beforeHook,
    afterHook,
    hookTimeoutSec: clampHookTimeout(src.hookTimeoutSec),
    hooksTrusted,
  };
}

export function loadExportPresets(storage) {
  const store = safeStorage(storage);
  if (!store) return [];
  try {
    const raw = store.getItem(EXPORT_PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item) => normalizeExportPreset(item));
  } catch {
    return [];
  }
}

export function saveExportPresets(list, storage) {
  const store = safeStorage(storage);
  if (!store) return [];
  const normalized = (Array.isArray(list) ? list : []).map((item) => normalizeExportPreset(item));
  store.setItem(EXPORT_PRESETS_KEY, JSON.stringify(normalized));
  return normalized;
}

export function upsertExportPreset(preset, storage) {
  const list = loadExportPresets(storage);
  const incomingId = String(preset?.id || "").trim();
  const idx = incomingId ? list.findIndex((p) => p.id === incomingId) : -1;
  const normalized = normalizeExportPreset(preset);
  if (idx >= 0) {
    // 如果修改了钩子命令且未显式传入 hooksTrusted，重新按安全策略保留或重置信任
    const prev = list[idx];
    const hookChanged =
      prev.beforeHook.trim() !== normalized.beforeHook.trim() ||
      prev.afterHook.trim() !== normalized.afterHook.trim();
    if (hasPresetHooks(normalized) && hookChanged && typeof preset?.hooksTrusted !== "boolean") {
      normalized.hooksTrusted = true; // 用户在本地表单主动保存视为信任
    }
    list[idx] = normalized;
  } else {
    list.push(normalized);
  }
  saveExportPresets(list, storage);
  return normalized;
}

export function deleteExportPreset(id, storage) {
  const list = loadExportPresets(storage);
  const next = list.filter((p) => p.id !== id);
  if (next.length === list.length) return false;
  saveExportPresets(next, storage);
  return true;
}

export function markPresetHooksTrusted(id, storage) {
  const list = loadExportPresets(storage);
  const target = list.find((p) => p.id === id);
  if (!target) return null;
  target.hooksTrusted = true;
  saveExportPresets(list, storage);
  return target;
}

/**
 * 导入设置 JSON 时的安全清洗：任何含脚本钩子的预设一律置为 hooksTrusted: false。
 */
export function sanitizeImportedPresetsJson(rawJson) {
  try {
    const parsed = JSON.parse(rawJson);
    if (!Array.isArray(parsed)) return "[]";
    const cleaned = parsed.map((item) =>
      normalizeExportPreset(item, { forceUntrustedIfHooks: true }),
    );
    return JSON.stringify(cleaned);
  } catch {
    return "[]";
  }
}

export function getPandocPath(storage) {
  const store = safeStorage(storage);
  if (!store) return "";
  try {
    return String(store.getItem(PANDOC_PATH_KEY) || "").trim();
  } catch {
    return "";
  }
}

export function setPandocPath(path, storage) {
  const store = safeStorage(storage);
  if (!store) return;
  const trimmed = String(path || "").trim();
  if (trimmed) store.setItem(PANDOC_PATH_KEY, trimmed);
  else store.removeItem(PANDOC_PATH_KEY);
}

export function areExportHooksEnabled(storage) {
  const store = safeStorage(storage);
  if (!store) return false;
  try {
    return store.getItem(EXPORT_HOOKS_ENABLED_KEY) === "1";
  } catch {
    return false;
  }
}

export function setExportHooksEnabled(enabled, storage) {
  const store = safeStorage(storage);
  if (!store) return;
  store.setItem(EXPORT_HOOKS_ENABLED_KEY, enabled ? "1" : "0");
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

export function buildExportVars({
  input = "",
  output = "",
  dir = "",
  outDir = "",
  name = "",
  ext = "",
  title = "",
  now = new Date(),
} = {}) {
  const d = now instanceof Date ? now : new Date(now);
  const date = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  const datetime = `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}`;
  const resolvedOutDir =
    outDir || (output ? String(output).replace(/[\\/][^\\/]*$/, "") : "");
  return {
    input: String(input || ""),
    output: String(output || ""),
    dir: String(dir || ""),
    outDir: String(resolvedOutDir || ""),
    name: String(name || ""),
    ext: String(ext || "").replace(/^\.+/, ""),
    title: String(title || name || ""),
    date,
    datetime,
  };
}

export function interpolateTemplate(template, vars = {}) {
  return String(template || "").replace(/\$\{([a-zA-Z0-9_]+)\}/g, (match, key) =>
    Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key] ?? "") : match,
  );
}

/**
 * 将命令行参数串拆分为 OS 参数数组（支持单引号、双引号及双引号内反斜杠转义，不经过 shell）。
 */
export function splitCliArgs(input) {
  const str = String(input || "");
  const args = [];
  let cur = "";
  let inSingle = false;
  let inDouble = false;
  let hasToken = false;

  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (inSingle) {
      if (ch === "'") inSingle = false;
      else cur += ch;
      continue;
    }
    if (inDouble) {
      if (ch === '"') {
        inDouble = false;
      } else if (ch === "\\" && i + 1 < str.length && (str[i + 1] === '"' || str[i + 1] === "\\")) {
        cur += str[++i];
      } else {
        cur += ch;
      }
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      hasToken = true;
    } else if (ch === '"') {
      inDouble = true;
      hasToken = true;
    } else if (/\s/.test(ch)) {
      if (hasToken || cur.length > 0) {
        args.push(cur);
        cur = "";
        hasToken = false;
      }
    } else {
      cur += ch;
      hasToken = true;
    }
  }
  if (hasToken || cur.length > 0) {
    args.push(cur);
  }
  return args;
}

function isAbsolutePathLike(p) {
  const s = String(p || "").trim();
  return /^[a-zA-Z]:[\\/]/.test(s) || s.startsWith("\\\\") || s.startsWith("/");
}

/**
 * 根据预设的 outputPattern 解析目标路径；若未配置或缺少基准目录则返回 null（由调用方弹保存对话框）。
 */
export function resolvePresetOutputPath(preset, vars) {
  const raw = String(preset?.outputPattern || "").trim();
  if (!raw) return null;
  // 若模板依赖 ${dir} 但文档未保存（dir 为空），回退到保存对话框
  if (raw.includes("${dir}") && !String(vars?.dir || "").trim()) return null;
  const resolved = interpolateTemplate(raw, vars).trim();
  if (!resolved) return null;
  if (isAbsolutePathLike(resolved)) return resolved;
  if (!String(vars?.dir || "").trim()) return null;
  const baseDir = String(vars.dir).replace(/[\\/]+$/, "");
  const sep = baseDir.includes("\\") ? "\\" : "/";
  const rel = resolved.replace(/^[\\/]+/, "").replace(/[\\/]/g, sep);
  return `${baseDir}${sep}${rel}`;
}
