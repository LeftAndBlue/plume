/**
 * 导出命令：HTML / 无样式 HTML / Word / RTF / LaTeX / EPUB / PNG / PDF。
 * 从 runtime.js 抽离；依赖通过工厂注入，行为与抽离前一致。
 */
import { exportHtmlReady } from "./markdown-export.js";
import { markdownToDocxAsync } from "./docx-export.js";
import { computeExportBaseName } from "./markdown-source.js";
import { markdownToEpub, markdownToLatex, markdownToRtf } from "./text-export.js";
import { currentThemeId, getAppearance, getThemeExportBundle } from "./theme.js";
import {
  areExportHooksEnabled,
  buildExportVars,
  getFormatMeta,
  getPandocPath,
  hasPresetHooks,
  interpolateTemplate,
  loadExportPresets,
  markPresetHooksTrusted,
  resolvePresetOutputPath,
  splitCliArgs,
} from "./export-presets.js";

function dirOfPath(p) {
  const s = String(p || "");
  const m = s.match(/^(.*)[\\/][^\\/]*$/);
  return m ? m[1] : "";
}

function baseNameOfPath(p) {
  return String(p || "").split(/[\\/]/).pop() || "";
}

export function createExportCommands({
  state,
  view,
  getActiveDoc,
  flash,
  browserDownload,
  confirmHookTrust = null,
  onPandocMissing = null,
}) {
  const active = () => (typeof getActiveDoc === "function" ? getActiveDoc() : { state, view });
  const docText = () => active().view.state.doc.toString();
  const docState = () => active().state;

  /**
   * 导出的配色与版式取自当前设置：
   * HTML / 长图按屏幕尺寸与主题（深色主题保留原色），PDF 走 print 模式
   * （深色主题会自动退回浅色配色，纸上才可读）。
   */
  function exportOptions(mode, extra = {}) {
    const prefs = getAppearance();
    const bundle = getThemeExportBundle(currentThemeId());
    return {
      ...bundle,
      template: prefs.exportTemplate || "doc",
      headingNumbering: !!prefs.headingNumbering,
      headingStyle: prefs.headingStyle || "default",
      codeMacDots: !!prefs.codeMacDots,
      codeLigatures: prefs.codeLigatures !== false,
      tableStyle: prefs.tableStyle || "default",
      hrStyle: prefs.hrStyle || "default",
      imageCaptions: prefs.imageCaptions !== false,
      mode,
      ...extra,
    };
  }

  function exportBaseName() {
    return computeExportBaseName(docState());
  }

  const isCancelled = (err) => String(err?.message || err || "").trim() === "已取消";

  async function saveExport(name, payload, mime, opts = {}) {
    if (window.studio?.exportFile) {
      // Rust 侧 ExportFilePayload 的字段是 s/kind/ext/bytes/out_path：
      // 文本类导出（RTF/LaTeX）统一编码成字节走 raw 写入，不做 HTML 物化。
      const bytes = payload.bytes || new TextEncoder().encode(payload.text || "");
      try {
        const p = await window.studio.exportFile({
          bytes,
          s: name,
          kind: payload.filterName || "文件",
          ext: (payload.extensions && payload.extensions[0]) || undefined,
          out_path: opts.outPath || undefined,
        });
        if (p && !opts.silent) flash("已导出 " + baseNameOfPath(p));
        return p || null;
      } catch (err) {
        if (!isCancelled(err)) throw err;
        return null;
      }
    }
    browserDownload(name, payload.bytes || payload.text || "", mime);
    return name;
  }

  async function doExportHtml(opts = {}) {
    const name = exportBaseName() + ".html";
    const extra = { title: name };
    if (opts.templateOverride) extra.template = opts.templateOverride;
    const html = await exportHtmlReady(docText(), exportOptions("screen", extra));
    if (window.studio) {
      try {
        const p = await window.studio.exportHtml(html, name, docState().dir, opts.outPath || null);
        if (p && !opts.silent) flash("已导出 " + baseNameOfPath(p));
        return p || null;
      } catch (err) {
        if (!isCancelled(err)) throw err;
        return null;
      }
    } else {
      browserDownload(name, html, "text/html");
      return name;
    }
  }

  async function doExportHtmlBare(opts = {}) {
    const name = exportBaseName() + ".html";
    const html = await exportHtmlReady(docText(), { title: name, bare: true });
    if (window.studio) {
      try {
        const p = await window.studio.exportHtml(html, name, docState().dir, opts.outPath || null);
        if (p && !opts.silent) flash("已导出 " + baseNameOfPath(p));
        return p || null;
      } catch (err) {
        if (!isCancelled(err)) throw err;
        return null;
      }
    } else {
      browserDownload(name, html, "text/html");
      return name;
    }
  }

  async function doExportDocx(opts = {}) {
    const name = exportBaseName() + ".docx";
    const bytes = await markdownToDocxAsync(docText(), {
      docDir: docState().dir,
      readFileBytes: window.studio?.readFileBytes,
    });
    if (window.studio?.exportDocx) {
      try {
        const p = await window.studio.exportDocx(bytes, name, opts.outPath || null);
        if (p && !opts.silent) flash("已导出 " + baseNameOfPath(p));
        return p || null;
      } catch (err) {
        if (!isCancelled(err)) throw err;
        return null;
      }
    } else {
      browserDownload(name, bytes, "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
      return name;
    }
  }

  async function doExportRtf(opts = {}) {
    const name = exportBaseName() + ".rtf";
    return saveExport(
      name,
      { text: markdownToRtf(docText()), filterName: "RTF", extensions: ["rtf"] },
      "application/rtf",
      opts,
    );
  }

  async function doExportLatex(opts = {}) {
    const name = exportBaseName() + ".tex";
    return saveExport(
      name,
      { text: markdownToLatex(docText()), filterName: "LaTeX", extensions: ["tex"] },
      "application/x-tex",
      opts,
    );
  }

  async function doExportEpub(opts = {}) {
    const name = exportBaseName() + ".epub";
    const bytes = markdownToEpub(docText(), exportBaseName());
    return saveExport(
      name,
      { bytes, filterName: "EPUB", extensions: ["epub"] },
      "application/epub+zip",
      opts,
    );
  }

  async function doExportPng(opts = {}) {
    if (!window.studio?.exportPng) {
      flash("导出图片需要桌面版");
      return null;
    }
    const name = exportBaseName() + ".png";
    if (!opts.silent) flash("正在生成长图，请稍候…");
    const extra = { title: name, readyScript: true };
    if (opts.templateOverride) extra.template = opts.templateOverride;
    const html = await exportHtmlReady(docText(), exportOptions("screen", extra));
    try {
      const p = await window.studio.exportPng(html, name, docState().dir, opts.outPath || null);
      if (p && !opts.silent) flash("已导出 " + baseNameOfPath(p));
      return p || null;
    } catch (err) {
      if (!isCancelled(err)) flash("导出图片失败：" + (err && err.message ? err.message : err));
      return null;
    }
  }

  async function doExportPdf(opts = {}) {
    if (!window.studio) {
      flash("PDF 导出需要桌面版");
      return null;
    }
    const name = exportBaseName() + ".pdf";
    if (!opts.silent) flash("正在生成 PDF，请稍候…");
    const extra = { title: name, readyScript: true };
    if (opts.templateOverride) extra.template = opts.templateOverride;
    const html = await exportHtmlReady(docText(), exportOptions("print", extra));
    const pageNumbers =
      typeof opts.pdfPageNumbersOverride === "boolean"
        ? opts.pdfPageNumbersOverride
        : !!getAppearance().pdfPageNumbers;
    try {
      const p = await window.studio.exportPdf(
        html,
        name,
        docState().dir,
        pageNumbers,
        opts.outPath || null,
      );
      if (p && !opts.silent) flash("已导出 " + baseNameOfPath(p));
      return p || null;
    } catch (err) {
      if (!isCancelled(err)) flash("导出 PDF 失败：" + (err && err.message ? err.message : err));
      return null;
    }
  }

  function buildHookEnv(vars) {
    return {
      PLUME_INPUT: vars.input,
      PLUME_OUTPUT: vars.output,
      PLUME_DIR: vars.dir,
      PLUME_OUT_DIR: vars.outDir,
      PLUME_NAME: vars.name,
      PLUME_EXT: vars.ext,
      PLUME_TITLE: vars.title,
      PLUME_DATE: vars.date,
    };
  }

  async function runExportPreset(presetOrId) {
    const preset =
      typeof presetOrId === "string"
        ? loadExportPresets().find((p) => p.id === presetOrId)
        : presetOrId;
    if (!preset) {
      flash("未找到对应的导出预设");
      return null;
    }

    const wantHooks = hasPresetHooks(preset);
    let runHooks = false;
    if (wantHooks) {
      if (!window.studio?.runExportHook) {
        flash("导出脚本钩子需要桌面版");
      } else if (!areExportHooksEnabled()) {
        const proceedWithout = confirmHookTrust
          ? await confirmHookTrust(preset, "disabled")
          : false;
        if (!proceedWithout) return null;
      } else if (preset.hooksTrusted === false) {
        const trusted = confirmHookTrust
          ? await confirmHookTrust(preset, "trust")
          : false;
        if (!trusted) return null;
        markPresetHooksTrusted(preset.id);
        runHooks = true;
      } else {
        runHooks = true;
      }
    }

    if (preset.engine === "pandoc") {
      if (!window.studio?.exportWithPandoc) {
        flash("Pandoc 导出需要桌面版");
        return null;
      }
      const status = await window.studio.detectPandoc(getPandocPath() || null);
      if (!status?.available) {
        onPandocMissing?.(status);
        return null;
      }
    }

    const baseName = exportBaseName();
    const curState = docState();
    const docDir = curState.dir || "";
    const meta = getFormatMeta(preset.engine, preset.format);
    const ext = String(preset.ext || meta.ext || "out").replace(/^\.+/, "");
    const vars = buildExportVars({
      input: curState.path || "",
      dir: docDir,
      name: baseName,
      ext,
      title: baseName,
    });

    let outPath = resolvePresetOutputPath(preset, vars);
    if (!outPath && window.studio?.pickExportSavePath) {
      outPath = await window.studio.pickExportSavePath(
        `按预设「${preset.name}」导出`,
        meta.filterName || "导出文件",
        ext,
        `${baseName}.${ext}`,
        docDir || null,
      );
      if (!outPath) return null;
    }
    if (!outPath && preset.engine === "pandoc") return null;

    vars.output = outPath || "";
    vars.outDir = dirOfPath(outPath) || docDir;
    const workDir = docDir || vars.outDir || null;
    const hookEnv = buildHookEnv(vars);

    if (runHooks && String(preset.beforeHook || "").trim()) {
      flash("正在执行导出前钩子…");
      const cmd = interpolateTemplate(preset.beforeHook, vars);
      try {
        const res = await window.studio.runExportHook({
          command: cmd,
          workDir,
          env: hookEnv,
          timeoutSecs: preset.hookTimeoutSec || 30,
        });
        if (res.exitCode !== 0) {
          const detail = (res.stderr || res.stdout || "").trim().slice(0, 240);
          flash(`导出前钩子失败（退出码 ${res.exitCode}）${detail ? "：" + detail : ""}`);
          return null;
        }
      } catch (err) {
        flash("导出前钩子执行失败：" + (err?.message || err));
        return null;
      }
    }

    let exportedPath = null;
    if (preset.engine === "pandoc") {
      flash(`正在通过 Pandoc 导出「${preset.name}」…`);
      const extraArgs = splitCliArgs(interpolateTemplate(preset.extraArgs || "", vars));
      const templatePath = interpolateTemplate(preset.templatePath || "", vars).trim() || null;
      try {
        const res = await window.studio.exportWithPandoc({
          pandocPath: getPandocPath() || null,
          markdown: docText(),
          sourcePath: curState.path || null,
          docDir: docDir || null,
          outputPath: outPath,
          format: preset.format === "custom" ? null : preset.format,
          extraArgs,
          templatePath,
          timeoutSecs: Math.max(60, preset.hookTimeoutSec || 60),
        });
        exportedPath = res?.outputPath || outPath;
      } catch (err) {
        flash("Pandoc 导出失败：" + (err?.message || err));
        return null;
      }
    } else {
      const builtinOpts = {
        outPath: outPath || undefined,
        templateOverride: preset.builtinTemplate || undefined,
        pdfPageNumbersOverride:
          typeof preset.pdfPageNumbers === "boolean" ? preset.pdfPageNumbers : undefined,
        silent: true,
      };
      const map = {
        pdf: doExportPdf,
        png: doExportPng,
        html: doExportHtml,
        "html-bare": doExportHtmlBare,
        docx: doExportDocx,
        rtf: doExportRtf,
        epub: doExportEpub,
        latex: doExportLatex,
      };
      const fn = map[preset.format];
      if (!fn) {
        flash("不支持的内置导出格式：" + preset.format);
        return null;
      }
      exportedPath = await fn(builtinOpts);
      if (!exportedPath) return null;
      vars.output = exportedPath;
      vars.outDir = dirOfPath(exportedPath) || vars.outDir;
    }

    if (runHooks && String(preset.afterHook || "").trim()) {
      flash("正在执行导出后钩子…");
      const cmd = interpolateTemplate(preset.afterHook, vars);
      try {
        const res = await window.studio.runExportHook({
          command: cmd,
          workDir,
          env: buildHookEnv(vars),
          timeoutSecs: preset.hookTimeoutSec || 30,
        });
        if (res.exitCode !== 0) {
          const detail = (res.stderr || res.stdout || "").trim().slice(0, 200);
          flash(
            `已导出 ${baseNameOfPath(exportedPath)}，但导出后钩子失败（退出码 ${res.exitCode}）${detail ? "：" + detail : ""}`,
          );
          return { outputPath: exportedPath, afterHookFailed: true };
        }
      } catch (err) {
        flash(`已导出 ${baseNameOfPath(exportedPath)}，但导出后钩子失败：${err?.message || err}`);
        return { outputPath: exportedPath, afterHookFailed: true };
      }
    }

    flash(`已按预设「${preset.name}」导出 ${baseNameOfPath(exportedPath)}`);
    return { outputPath: exportedPath };
  }

  return {
    exportBaseName,
    doExportHtml,
    doExportHtmlBare,
    doExportDocx,
    doExportRtf,
    doExportLatex,
    doExportEpub,
    doExportPng,
    doExportPdf,
    runExportPreset,
  };
}