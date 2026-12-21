/**
 * 自定义导出预设与 Pandoc 环境管理弹窗 + 导出脚本钩子信任确认弹窗。
 */
import { t } from "../i18n.js";
import {
  BUILTIN_EXPORT_FORMATS,
  EXPORT_PLACEHOLDERS,
  PANDOC_DOWNLOAD_URL,
  PANDOC_EXPORT_FORMATS,
  PANDOC_WINGET_CMD,
  STARTER_EXPORT_PRESETS,
  areExportHooksEnabled,
  clampHookTimeout,
  deleteExportPreset,
  getFormatMeta,
  getPandocPath,
  hasPresetHooks,
  loadExportPresets,
  setExportHooksEnabled,
  setPandocPath,
  upsertExportPreset,
} from "./export-presets.js";

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

function makeOption(label, value) {
  const opt = document.createElement("option");
  opt.textContent = label;
  opt.value = value;
  return opt;
}

export function openHookTrustConfirmModal({ openSheet, preset, mode = "trust" }) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    const title =
      mode === "disabled"
        ? t("exportPresets.hooksDisabledTitle")
        : t("exportPresets.hookTrustTitle");

    openSheet(
      title,
      (body, close) => {
        const wrap = el("div", "ep-trust-wrap");
        const desc = el(
          "p",
          "ep-note",
          mode === "disabled"
            ? t("exportPresets.hooksDisabledDesc", { name: preset?.name || "" })
            : t("exportPresets.hookTrustDesc", { name: preset?.name || "" }),
        );
        wrap.appendChild(desc);

        if (String(preset?.beforeHook || "").trim()) {
          wrap.appendChild(el("div", "ep-field-label", t("exportPresets.beforeHook")));
          wrap.appendChild(el("pre", "ep-hook-pre", preset.beforeHook.trim()));
        }
        if (String(preset?.afterHook || "").trim()) {
          wrap.appendChild(el("div", "ep-field-label", t("exportPresets.afterHook")));
          wrap.appendChild(el("pre", "ep-hook-pre", preset.afterHook.trim()));
        }

        const actions = el("div", "ep-actions-row");
        const cancelBtn = el("button", "settings-btn", t("common.cancel"));
        cancelBtn.type = "button";
        cancelBtn.addEventListener("click", () => {
          finish(false);
          close();
        });

        const okBtn = el(
          "button",
          mode === "disabled" ? "settings-btn is-primary" : "settings-btn is-danger",
          mode === "disabled"
            ? t("exportPresets.continueWithoutHooks")
            : t("exportPresets.trustAndRun"),
        );
        okBtn.type = "button";
        okBtn.addEventListener("click", () => {
          finish(true);
          close();
        });

        actions.append(cancelBtn, okBtn);
        wrap.appendChild(actions);
        body.appendChild(wrap);
      },
      { onClose: () => finish(false) },
    );
  });
}

function emptyDraft() {
  return {
    id: "",
    name: "",
    engine: "pandoc",
    format: "docx",
    ext: "docx",
    builtinTemplate: "",
    pdfPageNumbers: null,
    extraArgs: "--toc",
    templatePath: "",
    outputPattern: "",
    beforeHook: "",
    afterHook: "",
    hookTimeoutSec: 30,
  };
}

export function openExportPresetsModal({ openSheet, flash, runPreset, onChanged }) {
  let editingDraft = null;
  let lastFocusedInput = null;

  openSheet(t("exportPresets.title"), (body, close) => {
    body.classList.add("ep-sheet");
    const root = el("div", "ep-modal");

    /* ---------------- 1. Pandoc 环境卡片 ---------------- */
    const pandocCard = el("section", "ep-card");
    const pandocHead = el("div", "ep-card-head");
    pandocHead.appendChild(el("h3", "ep-card-title", t("exportPresets.pandocCardTitle")));
    const statusBadge = el("span", "ep-status-pill", t("exportPresets.detecting"));
    pandocHead.appendChild(statusBadge);
    pandocCard.appendChild(pandocHead);

    const pathRow = el("div", "ep-inline-row");
    const pathInput = document.createElement("input");
    pathInput.type = "text";
    pathInput.className = "ep-input";
    pathInput.placeholder = t("exportPresets.pandocPathPlaceholder");
    pathInput.value = getPandocPath();
    pathInput.spellcheck = false;

    const browseBinBtn = el("button", "settings-btn", t("exportPresets.browse"));
    browseBinBtn.type = "button";
    const detectBtn = el("button", "settings-btn", t("exportPresets.redetect"));
    detectBtn.type = "button";
    const dlBtn = el("button", "settings-btn", t("pandoc.openDownload"));
    dlBtn.type = "button";
    dlBtn.addEventListener("click", () => {
      window.studio?.openExternal?.(PANDOC_DOWNLOAD_URL);
    });
    pathRow.append(pathInput, browseBinBtn, detectBtn, dlBtn);
    pandocCard.appendChild(pathRow);

    const pandocNote = el("p", "ep-note", "");
    pandocCard.appendChild(pandocNote);

    const wingetRow = el("div", "ep-cmd-row");
    wingetRow.hidden = true;
    wingetRow.appendChild(el("code", "ep-code-snippet", PANDOC_WINGET_CMD));
    const copyWingetBtn = el("button", "settings-btn", t("pandoc.copyCmd"));
    copyWingetBtn.type = "button";
    copyWingetBtn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(PANDOC_WINGET_CMD);
        flash?.(t("pandoc.cmdCopied"));
      } catch {
        flash?.(PANDOC_WINGET_CMD);
      }
    });
    wingetRow.appendChild(copyWingetBtn);
    pandocCard.appendChild(wingetRow);

    const runDetect = async () => {
      setPandocPath(pathInput.value);
      if (!window.studio?.detectPandoc) {
        statusBadge.className = "ep-status-pill is-warn";
        statusBadge.textContent = t("pandoc.desktopOnly");
        pandocNote.textContent = "";
        wingetRow.hidden = true;
        return;
      }
      statusBadge.className = "ep-status-pill";
      statusBadge.textContent = t("exportPresets.detecting");
      try {
        const res = await window.studio.detectPandoc(getPandocPath() || null);
        if (res?.available) {
          statusBadge.className = "ep-status-pill is-ok";
          statusBadge.textContent = res.version
            ? t("exportPresets.pandocReadyVer", { ver: res.version })
            : t("exportPresets.pandocReady");
          pandocNote.textContent = res.path ? t("exportPresets.pandocResolvedPath", { path: res.path }) : "";
          wingetRow.hidden = true;
        } else {
          statusBadge.className = "ep-status-pill is-bad";
          statusBadge.textContent = t("exportPresets.pandocMissing");
          pandocNote.textContent = res?.error || t("pandoc.missingDesc");
          wingetRow.hidden = false;
        }
      } catch (err) {
        statusBadge.className = "ep-status-pill is-bad";
        statusBadge.textContent = t("exportPresets.pandocMissing");
        pandocNote.textContent = String(err?.message || err);
        wingetRow.hidden = false;
      }
    };

    pathInput.addEventListener("change", runDetect);
    detectBtn.addEventListener("click", runDetect);
    browseBinBtn.addEventListener("click", async () => {
      if (!window.studio?.pickPandocBinary) {
        flash?.(t("pandoc.desktopOnly"));
        return;
      }
      const picked = await window.studio.pickPandocBinary();
      if (picked) {
        pathInput.value = picked;
        await runDetect();
      }
    });

    /* ---------------- 2. 钩子安全开关卡片 ---------------- */
    const secCard = el("section", "ep-card ep-security-card");
    const hookToggleLabel = el("label", "ep-toggle-row");
    const hookCheckbox = document.createElement("input");
    hookCheckbox.type = "checkbox";
    hookCheckbox.checked = areExportHooksEnabled();
    hookCheckbox.addEventListener("change", () => {
      setExportHooksEnabled(hookCheckbox.checked);
      flash?.(
        hookCheckbox.checked
          ? t("exportPresets.hooksEnabledToast")
          : t("exportPresets.hooksDisabledToast"),
      );
    });
    const hookToggleText = el("span", "ep-toggle-text");
    hookToggleText.append(
      el("strong", "", t("exportPresets.allowHooks")),
      el("span", "ep-note-inline", t("exportPresets.allowHooksHint")),
    );
    hookToggleLabel.append(hookCheckbox, hookToggleText);
    secCard.appendChild(hookToggleLabel);

    /* ---------------- 3. 预设列表与编辑区 ---------------- */
    const presetCard = el("section", "ep-card");
    const presetHead = el("div", "ep-card-head");
    presetHead.appendChild(el("h3", "ep-card-title", t("exportPresets.presetsCardTitle")));
    const newBtn = el("button", "settings-btn is-primary", t("exportPresets.newPreset"));
    newBtn.type = "button";
    newBtn.addEventListener("click", () => {
      editingDraft = emptyDraft();
      renderEditor();
    });
    presetHead.appendChild(newBtn);
    presetCard.appendChild(presetHead);

    // 快捷模板条
    const starterRow = el("div", "ep-starter-row");
    starterRow.appendChild(el("span", "ep-starter-label", t("exportPresets.startersLabel")));
    for (const tpl of STARTER_EXPORT_PRESETS) {
      const btn = el("button", "ep-chip-btn", "+ " + tpl.name);
      btn.type = "button";
      btn.addEventListener("click", () => {
        upsertExportPreset({ ...tpl, hooksTrusted: true });
        flash?.(t("exportPresets.starterAdded", { name: tpl.name }));
        onChanged?.();
        renderList();
      });
      starterRow.appendChild(btn);
    }
    presetCard.appendChild(starterRow);

    const listHost = el("div", "ep-list");
    const editorHost = el("div", "ep-editor-host");
    presetCard.append(listHost, editorHost);

    const renderList = () => {
      listHost.replaceChildren();
      const presets = loadExportPresets();
      if (!presets.length) {
        listHost.appendChild(el("p", "ep-empty", t("exportPresets.emptyList")));
        return;
      }
      for (const preset of presets) {
        const row = el("div", "ep-item");
        if (editingDraft?.id && editingDraft.id === preset.id) {
          row.classList.add("is-editing");
        }
        const meta = el("div", "ep-item-meta");
        const titleLine = el("div", "ep-item-title-line");
        titleLine.appendChild(el("span", "ep-item-name", preset.name));
        titleLine.appendChild(
          el("span", "ep-badge is-engine", preset.engine === "pandoc" ? "Pandoc" : t("exportPresets.engineBuiltinShort")),
        );
        titleLine.appendChild(el("span", "ep-badge", preset.ext.toUpperCase()));
        if (hasPresetHooks(preset)) {
          const hookBadge = el(
            "span",
            preset.hooksTrusted ? "ep-badge is-hook" : "ep-badge is-untrusted",
            preset.hooksTrusted
              ? t("exportPresets.hasHooksBadge")
              : t("exportPresets.untrustedHooksBadge"),
          );
          titleLine.appendChild(hookBadge);
        }
        meta.appendChild(titleLine);

        const sub = [];
        if (preset.engine === "pandoc" && preset.extraArgs.trim()) sub.push(preset.extraArgs.trim());
        if (preset.engine === "builtin" && preset.builtinTemplate) {
          sub.push(t(`settings.exportTemplate.${preset.builtinTemplate}`));
        }
        if (preset.outputPattern.trim()) sub.push(preset.outputPattern.trim());
        if (sub.length) meta.appendChild(el("div", "ep-item-sub", sub.join(" · ")));

        const ops = el("div", "ep-item-ops");
        const runBtn = el("button", "settings-btn is-primary", t("exportPresets.runNow"));
        runBtn.type = "button";
        runBtn.addEventListener("click", () => {
          close();
          runPreset?.(preset.id);
        });
        const editBtn = el("button", "settings-btn", t("themeMenu.edit"));
        editBtn.type = "button";
        editBtn.addEventListener("click", () => {
          editingDraft = { ...preset };
          renderList();
          renderEditor();
        });
        const dupBtn = el("button", "settings-btn", t("exportPresets.duplicate"));
        dupBtn.type = "button";
        dupBtn.addEventListener("click", () => {
          const copy = {
            ...preset,
            id: "",
            name: preset.name + " (副本)",
          };
          upsertExportPreset(copy);
          onChanged?.();
          renderList();
        });
        const delBtn = el("button", "settings-btn is-danger-ghost", t("themeMenu.delete"));
        delBtn.type = "button";
        delBtn.addEventListener("click", () => {
          deleteExportPreset(preset.id);
          if (editingDraft?.id === preset.id) {
            editingDraft = null;
            renderEditor();
          }
          onChanged?.();
          renderList();
          flash?.(t("exportPresets.deletedToast", { name: preset.name }));
        });
        ops.append(runBtn, editBtn, dupBtn, delBtn);

        row.append(meta, ops);
        listHost.appendChild(row);
      }
    };

    const renderEditor = () => {
      editorHost.replaceChildren();
      if (!editingDraft) return;
      const d = editingDraft;
      const form = el("div", "ep-form");
      form.appendChild(
        el(
          "h4",
          "ep-form-title",
          d.id ? t("exportPresets.editPresetTitle") : t("exportPresets.createPresetTitle"),
        ),
      );

      // 第一行：名称 + 引擎 + 格式 + 扩展名
      const grid = el("div", "ep-form-grid");

      const nameField = el("label", "ep-field");
      nameField.appendChild(el("span", "ep-field-label", t("exportPresets.fieldName")));
      const nameInput = document.createElement("input");
      nameInput.type = "text";
      nameInput.className = "ep-input";
      nameInput.placeholder = t("exportPresets.fieldNamePlaceholder");
      nameInput.value = d.name;
      nameInput.addEventListener("input", () => (d.name = nameInput.value));
      nameField.appendChild(nameInput);

      const engineField = el("label", "ep-field");
      engineField.appendChild(el("span", "ep-field-label", t("exportPresets.fieldEngine")));
      const engineSel = document.createElement("select");
      engineSel.className = "ep-select";
      engineSel.append(
        makeOption("Pandoc", "pandoc"),
        makeOption(t("exportPresets.engineBuiltin"), "builtin"),
      );
      engineSel.value = d.engine;
      engineField.appendChild(engineSel);

      const formatField = el("label", "ep-field");
      formatField.appendChild(el("span", "ep-field-label", t("exportPresets.fieldFormat")));
      const formatSel = document.createElement("select");
      formatSel.className = "ep-select";
      formatField.appendChild(formatSel);

      const extField = el("label", "ep-field");
      extField.appendChild(el("span", "ep-field-label", t("exportPresets.fieldExt")));
      const extInput = document.createElement("input");
      extInput.type = "text";
      extInput.className = "ep-input";
      extInput.value = d.ext;
      extInput.addEventListener("input", () => (d.ext = extInput.value));
      extField.appendChild(extInput);

      const syncFormatOptions = () => {
        const list = d.engine === "builtin" ? BUILTIN_EXPORT_FORMATS : PANDOC_EXPORT_FORMATS;
        formatSel.replaceChildren();
        for (const f of list) {
          formatSel.appendChild(makeOption(f.label, f.id));
        }
        if (!list.some((f) => f.id === d.format)) {
          d.format = list[0].id;
        }
        formatSel.value = d.format;
        const meta = getFormatMeta(d.engine, d.format);
        if (!d.ext || d.format !== "custom") {
          d.ext = meta.ext;
          extInput.value = d.ext;
        }
      };

      grid.append(nameField, engineField, formatField, extField);
      form.appendChild(grid);

      // 动态区域：内置版式 / Pandoc 参数与模板
      const builtinBox = el("div", "ep-form-grid");
      const tplStyleField = el("label", "ep-field");
      tplStyleField.appendChild(el("span", "ep-field-label", t("exportPresets.fieldBuiltinTemplate")));
      const tplStyleSel = document.createElement("select");
      tplStyleSel.className = "ep-select";
      tplStyleSel.append(
        makeOption(t("exportPresets.followCurrent"), ""),
        makeOption(t("settings.exportTemplate.doc"), "doc"),
        makeOption(t("settings.exportTemplate.book"), "book"),
        makeOption(t("settings.exportTemplate.paper"), "paper"),
      );
      tplStyleSel.value = d.builtinTemplate || "";
      tplStyleSel.addEventListener("change", () => (d.builtinTemplate = tplStyleSel.value));
      tplStyleField.appendChild(tplStyleSel);

      const pdfNumField = el("label", "ep-field");
      pdfNumField.appendChild(el("span", "ep-field-label", t("settings.pdfPageNumbers")));
      const pdfNumSel = document.createElement("select");
      pdfNumSel.className = "ep-select";
      pdfNumSel.append(
        makeOption(t("exportPresets.followCurrent"), "inherit"),
        makeOption(t("exportPresets.forceOn"), "on"),
        makeOption(t("exportPresets.forceOff"), "off"),
      );
      pdfNumSel.value =
        d.pdfPageNumbers === true ? "on" : d.pdfPageNumbers === false ? "off" : "inherit";
      pdfNumSel.addEventListener("change", () => {
        d.pdfPageNumbers =
          pdfNumSel.value === "on" ? true : pdfNumSel.value === "off" ? false : null;
      });
      pdfNumField.appendChild(pdfNumSel);
      builtinBox.append(tplStyleField, pdfNumField);

      const pandocBox = el("div", "ep-form-stack");
      const argsField = el("label", "ep-field");
      argsField.appendChild(el("span", "ep-field-label", t("exportPresets.fieldExtraArgs")));
      const argsInput = document.createElement("input");
      argsInput.type = "text";
      argsInput.className = "ep-input";
      argsInput.spellcheck = false;
      argsInput.placeholder = "--toc --number-sections --highlight-style=tango";
      argsInput.value = d.extraArgs;
      argsInput.addEventListener("input", () => (d.extraArgs = argsInput.value));
      argsInput.addEventListener("focus", () => (lastFocusedInput = argsInput));
      argsField.appendChild(argsInput);

      const tplField = el("div", "ep-field");
      tplField.appendChild(el("span", "ep-field-label", t("exportPresets.fieldTemplatePath")));
      const tplRow = el("div", "ep-inline-row");
      const tplInput = document.createElement("input");
      tplInput.type = "text";
      tplInput.className = "ep-input";
      tplInput.spellcheck = false;
      tplInput.placeholder = t("exportPresets.fieldTemplatePlaceholder");
      tplInput.value = d.templatePath;
      tplInput.addEventListener("input", () => (d.templatePath = tplInput.value));
      const tplBrowse = el("button", "settings-btn", t("exportPresets.browse"));
      tplBrowse.type = "button";
      tplBrowse.addEventListener("click", async () => {
        if (!window.studio?.pickExportTemplateFile) {
          flash?.(t("pandoc.desktopOnly"));
          return;
        }
        const picked = await window.studio.pickExportTemplateFile();
        if (picked) {
          tplInput.value = picked;
          d.templatePath = picked;
        }
      });
      tplRow.append(tplInput, tplBrowse);
      tplField.appendChild(tplRow);
      pandocBox.append(argsField, tplField);

      const syncEngineBoxes = () => {
        pandocBox.hidden = d.engine !== "pandoc";
        builtinBox.hidden = d.engine !== "builtin";
        pdfNumField.hidden = d.format !== "pdf";
      };

      engineSel.addEventListener("change", () => {
        d.engine = engineSel.value;
        syncFormatOptions();
        syncEngineBoxes();
      });
      formatSel.addEventListener("change", () => {
        d.format = formatSel.value;
        const meta = getFormatMeta(d.engine, d.format);
        d.ext = meta.ext;
        extInput.value = d.ext;
        syncEngineBoxes();
      });

      syncFormatOptions();
      syncEngineBoxes();
      form.append(pandocBox, builtinBox);

      // 输出路径模板
      const outField = el("label", "ep-field");
      outField.appendChild(el("span", "ep-field-label", t("exportPresets.fieldOutputPattern")));
      const outInput = document.createElement("input");
      outInput.type = "text";
      outInput.className = "ep-input";
      outInput.spellcheck = false;
      outInput.placeholder = t("exportPresets.fieldOutputPlaceholder");
      outInput.value = d.outputPattern;
      outInput.addEventListener("input", () => (d.outputPattern = outInput.value));
      outInput.addEventListener("focus", () => (lastFocusedInput = outInput));
      outField.appendChild(outInput);
      form.appendChild(outField);

      // 占位符徽章（点击插入当前聚焦输入框）
      const varBar = el("div", "ep-var-bar");
      varBar.appendChild(el("span", "ep-starter-label", t("exportPresets.varsLabel")));
      for (const item of EXPORT_PLACEHOLDERS) {
        const chip = el("button", "ep-var-chip", item.token);
        chip.type = "button";
        chip.title = item.desc;
        chip.addEventListener("click", () => {
          const target = lastFocusedInput || outInput;
          const start = target.selectionStart ?? target.value.length;
          const end = target.selectionEnd ?? target.value.length;
          target.value = target.value.slice(0, start) + item.token + target.value.slice(end);
          target.dispatchEvent(new Event("input"));
          target.focus();
          const pos = start + item.token.length;
          target.setSelectionRange(pos, pos);
        });
        varBar.appendChild(chip);
      }
      form.appendChild(varBar);

      // 钩子配置
      const hookGrid = el("div", "ep-form-stack");
      const beforeField = el("label", "ep-field");
      beforeField.appendChild(el("span", "ep-field-label", t("exportPresets.beforeHook")));
      const beforeInput = document.createElement("input");
      beforeInput.type = "text";
      beforeInput.className = "ep-input";
      beforeInput.spellcheck = false;
      beforeInput.placeholder = t("exportPresets.hookPlaceholder");
      beforeInput.value = d.beforeHook;
      beforeInput.addEventListener("input", () => (d.beforeHook = beforeInput.value));
      beforeInput.addEventListener("focus", () => (lastFocusedInput = beforeInput));
      beforeField.appendChild(beforeInput);

      const afterField = el("label", "ep-field");
      afterField.appendChild(el("span", "ep-field-label", t("exportPresets.afterHook")));
      const afterInput = document.createElement("input");
      afterInput.type = "text";
      afterInput.className = "ep-input";
      afterInput.spellcheck = false;
      afterInput.placeholder = t("exportPresets.afterHookPlaceholder");
      afterInput.value = d.afterHook;
      afterInput.addEventListener("input", () => (d.afterHook = afterInput.value));
      afterInput.addEventListener("focus", () => (lastFocusedInput = afterInput));
      afterField.appendChild(afterInput);

      const timeoutField = el("label", "ep-field ep-timeout-field");
      timeoutField.appendChild(el("span", "ep-field-label", t("exportPresets.hookTimeout")));
      const timeoutInput = document.createElement("input");
      timeoutInput.type = "number";
      timeoutInput.min = "5";
      timeoutInput.max = "120";
      timeoutInput.className = "ep-input";
      timeoutInput.value = String(clampHookTimeout(d.hookTimeoutSec));
      timeoutInput.addEventListener("input", () => {
        d.hookTimeoutSec = clampHookTimeout(timeoutInput.value);
      });
      timeoutField.appendChild(timeoutInput);

      hookGrid.append(beforeField, afterField, timeoutField);
      form.appendChild(hookGrid);
      form.appendChild(el("p", "ep-note", t("exportPresets.hookEnvHint")));

      const formActions = el("div", "ep-actions-row");
      const cancelEditBtn = el("button", "settings-btn", t("common.cancel"));
      cancelEditBtn.type = "button";
      cancelEditBtn.addEventListener("click", () => {
        editingDraft = null;
        renderList();
        renderEditor();
      });
      const saveBtn = el("button", "settings-btn is-primary", t("exportPresets.savePreset"));
      saveBtn.type = "button";
      saveBtn.addEventListener("click", () => {
        if (!d.name.trim()) {
          flash?.(t("exportPresets.nameRequired"));
          nameInput.focus();
          return;
        }
        upsertExportPreset({ ...d, name: d.name.trim(), hooksTrusted: true });
        editingDraft = null;
        onChanged?.();
        renderList();
        renderEditor();
        flash?.(t("exportPresets.savedToast", { name: d.name.trim() }));
      });
      formActions.append(cancelEditBtn, saveBtn);
      form.appendChild(formActions);

      editorHost.appendChild(form);
    };

    root.append(pandocCard, secCard, presetCard);
    body.appendChild(root);

    renderList();
    renderEditor();
    runDetect();
  });
}
