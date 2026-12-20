/**
 * 导出命令：HTML / 无样式 HTML / Word / RTF / LaTeX / EPUB / PNG / PDF。
 * 从 runtime.js 抽离；依赖通过工厂注入，行为与抽离前一致。
 */
import { exportHtmlReady } from "./markdown-export.js";
import { markdownToDocxAsync } from "./docx-export.js";
import { computeExportBaseName } from "./markdown-source.js";
import { markdownToEpub, markdownToLatex, markdownToRtf } from "./text-export.js";
import { currentThemeId, getAppearance, getThemeExportBundle } from "./theme.js";

export function createExportCommands({ state, view, getActiveDoc, flash, browserDownload }) {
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

  async function saveExport(name, payload, mime) {
    if (window.studio?.exportFile) {
      // Rust 侧 ExportFilePayload 的字段是 s/kind/ext/bytes：
      // 文本类导出（RTF/LaTeX）统一编码成字节走 raw 写入，不做 HTML 物化。
      const bytes = payload.bytes || new TextEncoder().encode(payload.text || "");
      try {
        const p = await window.studio.exportFile({
          bytes,
          s: name,
          kind: payload.filterName || "文件",
          ext: (payload.extensions && payload.extensions[0]) || undefined,
        });
        if (p) flash("已导出 " + p.split(/[\\/]/).pop());
      } catch (err) {
        if (!isCancelled(err)) throw err;
      }
      return;
    }
    browserDownload(name, payload.bytes || payload.text || "", mime);
  }

  async function doExportHtml() {
    const name = exportBaseName() + ".html";
    const html = await exportHtmlReady(docText(), exportOptions("screen", { title: name }));
    if (window.studio) {
      try {
        const p = await window.studio.exportHtml(html, name, docState().dir);
        if (p) flash("已导出 " + p.split(/[\\/]/).pop());
      } catch (err) {
        if (!isCancelled(err)) throw err;
      }
    } else {
      browserDownload(name, html, "text/html");
    }
  }

  async function doExportHtmlBare() {
    const name = exportBaseName() + ".html";
    const html = await exportHtmlReady(docText(), { title: name, bare: true });
    if (window.studio) {
      try {
        const p = await window.studio.exportHtml(html, name, docState().dir);
        if (p) flash("已导出 " + p.split(/[\\/]/).pop());
      } catch (err) {
        if (!isCancelled(err)) throw err;
      }
    } else browserDownload(name, html, "text/html");
  }

  async function doExportDocx() {
    const name = exportBaseName() + ".docx";
    const bytes = await markdownToDocxAsync(docText(), {
      docDir: docState().dir,
      readFileBytes: window.studio?.readFileBytes,
    });
    if (window.studio?.exportDocx) {
      try {
        const p = await window.studio.exportDocx(bytes, name);
        if (p) flash("已导出 " + p.split(/[\\/]/).pop());
      } catch (err) {
        if (!isCancelled(err)) throw err;
      }
    } else {
      browserDownload(name, bytes, "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    }
  }

  async function doExportRtf() {
    const name = exportBaseName() + ".rtf";
    await saveExport(
      name,
      { text: markdownToRtf(docText()), filterName: "RTF", extensions: ["rtf"] },
      "application/rtf",
    );
  }

  async function doExportLatex() {
    const name = exportBaseName() + ".tex";
    await saveExport(
      name,
      { text: markdownToLatex(docText()), filterName: "LaTeX", extensions: ["tex"] },
      "application/x-tex",
    );
  }

  async function doExportEpub() {
    const name = exportBaseName() + ".epub";
    const bytes = markdownToEpub(docText(), exportBaseName());
    await saveExport(
      name,
      { bytes, filterName: "EPUB", extensions: ["epub"] },
      "application/epub+zip",
    );
  }

  async function doExportPng() {
    if (!window.studio?.exportPng) {
      flash("导出图片需要桌面版");
      return;
    }
    const name = exportBaseName() + ".png";
    flash("正在生成长图，请稍候…");
    const html = await exportHtmlReady(
      docText(),
      exportOptions("screen", { title: name, readyScript: true }),
    );
    try {
      const p = await window.studio.exportPng(html, name, docState().dir);
      if (p) flash("已导出 " + p.split(/[\\/]/).pop());
    } catch (err) {
      if (!isCancelled(err)) flash("导出图片失败：" + (err && err.message ? err.message : err));
    }
  }

  async function doExportPdf() {
    if (!window.studio) {
      flash("PDF 导出需要桌面版");
      return;
    }
    const name = exportBaseName() + ".pdf";
    flash("正在生成 PDF，请稍候…");
    const html = await exportHtmlReady(
      docText(),
      exportOptions("print", { title: name, readyScript: true }),
    );
    try {
      const p = await window.studio.exportPdf(
        html,
        name,
        docState().dir,
        !!getAppearance().pdfPageNumbers,
      );
      if (p) flash("已导出 " + p.split(/[\\/]/).pop());
    } catch (err) {
      if (!isCancelled(err)) flash("导出 PDF 失败：" + (err && err.message ? err.message : err));
    }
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
  };
}