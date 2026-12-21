/**
 * Pandoc 反向导入工作流：支持 .docx / .epub / .tex / .rst / .odt / .rtf / .html 等导入为 Markdown。
 */
import { t } from "../i18n.js";
import {
  PANDOC_DOWNLOAD_URL,
  PANDOC_WINGET_CMD,
  getPandocPath,
  isPandocDropImportablePath,
  isPandocImportablePath,
} from "./export-presets.js";

function dirOf(p) {
  const s = String(p || "");
  const m = s.match(/^(.*)[\\/][^\\/]*$/);
  return m ? m[1] : "";
}

function baseNameOf(p) {
  return String(p || "").split(/[\\/]/).pop() || "";
}

export function openPandocMissingModal({ openSheet, flash, status, onOpenSettings }) {
  openSheet(t("pandoc.missingTitle"), (body, close) => {
    const wrap = document.createElement("div");
    wrap.className = "ep-missing-wrap";

    const desc = document.createElement("p");
    desc.className = "ep-note";
    desc.textContent = t("pandoc.missingDesc");
    wrap.appendChild(desc);

    if (status?.error) {
      const errBox = document.createElement("div");
      errBox.className = "ep-error-box";
      errBox.textContent = status.error;
      wrap.appendChild(errBox);
    }

    const cmdRow = document.createElement("div");
    cmdRow.className = "ep-cmd-row";
    const code = document.createElement("code");
    code.className = "ep-code-snippet";
    code.textContent = PANDOC_WINGET_CMD;
    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "settings-btn";
    copyBtn.textContent = t("pandoc.copyCmd");
    copyBtn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(PANDOC_WINGET_CMD);
        flash?.(t("pandoc.cmdCopied"));
      } catch {
        flash?.(PANDOC_WINGET_CMD);
      }
    });
    cmdRow.append(code, copyBtn);
    wrap.appendChild(cmdRow);

    const actions = document.createElement("div");
    actions.className = "ep-actions-row";

    const dlBtn = document.createElement("button");
    dlBtn.type = "button";
    dlBtn.className = "settings-btn is-primary";
    dlBtn.textContent = t("pandoc.openDownload");
    dlBtn.addEventListener("click", () => {
      window.studio?.openExternal?.(PANDOC_DOWNLOAD_URL);
    });

    const cfgBtn = document.createElement("button");
    cfgBtn.type = "button";
    cfgBtn.className = "settings-btn";
    cfgBtn.textContent = t("pandoc.configurePath");
    cfgBtn.addEventListener("click", () => {
      close();
      onOpenSettings?.();
    });

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "settings-btn";
    closeBtn.textContent = t("common.cancel");
    closeBtn.addEventListener("click", () => close());

    actions.append(dlBtn, cfgBtn, closeBtn);
    wrap.appendChild(actions);
    body.appendChild(wrap);
  });
}

export function createPandocImport({
  state,
  openSheet,
  flash,
  openDiskDoc,
  loadDoc,
  tabs,
  settleCurrentDocument,
  setDirty,
  openExportPresetsModal,
}) {
  async function ensurePandocReady() {
    if (!window.studio?.detectPandoc) {
      flash?.(t("pandoc.desktopOnly"));
      return null;
    }
    const status = await window.studio.detectPandoc(getPandocPath() || null);
    if (!status?.available) {
      openPandocMissingModal({
        openSheet,
        flash,
        status,
        onOpenSettings: () => openExportPresetsModal?.(),
      });
      return null;
    }
    return status;
  }

  async function importWithPandocFile(sourcePath = null) {
    if (!window.studio?.importWithPandoc) {
      flash?.(t("pandoc.desktopOnly"));
      return false;
    }
    const status = await ensurePandocReady();
    if (!status) return false;

    let targetPath = sourcePath;
    if (!targetPath) {
      targetPath = await window.studio.pickPandocImportFile();
      if (!targetPath) return false;
    }
    if (!isPandocImportablePath(targetPath)) {
      flash?.(t("pandoc.unsupportedFormat", { name: baseNameOf(targetPath) }));
      return false;
    }

    flash?.(t("pandoc.importing", { name: baseNameOf(targetPath) }));
    let res;
    try {
      res = await window.studio.importWithPandoc({
        sourcePath: targetPath,
        pandocPath: getPandocPath() || null,
      });
    } catch (err) {
      flash?.(t("pandoc.importFailed", { err: err?.message || err }));
      return false;
    }

    if (res.mediaCount > 0 && window.studio.pickExportSavePath) {
      const saveAsPath = await window.studio.pickExportSavePath(
        t("pandoc.saveWithMediaTitle"),
        "Markdown",
        "md",
        `${res.suggestedName}.md`,
        dirOf(targetPath) || null,
      );
      if (saveAsPath) {
        try {
          const savedRes = await window.studio.importWithPandoc({
            sourcePath: targetPath,
            pandocPath: getPandocPath() || null,
            saveAsPath,
          });
          if (savedRes.savedPath && window.studio.readFile) {
            if (state.path && !(await settleCurrentDocument())) return false;
            const doc = await window.studio.readFile(savedRes.savedPath);
            openDiskDoc(doc);
            flash?.(
              t("pandoc.importedSavedWithMedia", {
                name: baseNameOf(savedRes.savedPath),
                count: savedRes.mediaCount,
              }),
            );
            return true;
          }
        } catch (err) {
          flash?.(t("pandoc.importFailed", { err: err?.message || err }));
          return false;
        }
      } else {
        // 用户取消另存为但仍想在未命名标签页预览：再显式将媒体提取到源文件同级目录
        try {
          res = await window.studio.importWithPandoc({
            sourcePath: targetPath,
            pandocPath: getPandocPath() || null,
            persistMedia: true,
          });
        } catch (err) {
          flash?.(t("pandoc.importFailed", { err: err?.message || err }));
          return false;
        }
      }
    }

    if (state.path && !(await settleCurrentDocument())) return false;
    const tab = tabs.createUntitledTab();
    tab.title = `${res.suggestedName}.md`;
    loadDoc(res.markdown, tab.path, { untitledTab: tab });
    setDirty?.(true);
    if (res.mediaCount > 0) {
      flash?.(
        t("pandoc.importedTabWithMedia", {
          name: baseNameOf(targetPath),
          count: res.mediaCount,
        }),
      );
    } else {
      flash?.(t("pandoc.imported", { name: baseNameOf(targetPath) }));
    }
    return true;
  }

  async function handleDroppedImportPaths(paths) {
    if (!Array.isArray(paths) || paths.length !== 1) return false;
    const p = paths[0];
    if (!isPandocDropImportablePath(p)) return false;
    await importWithPandocFile(p);
    return true;
  }

  return {
    ensurePandocReady,
    importWithPandocFile,
    handleDroppedImportPaths,
  };
}
