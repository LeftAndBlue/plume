/**
 * 可视化主题编辑器弹层：新建/克隆/编辑自定义主题、调色、实时预览与附加 CSS。
 */
import { t } from '../i18n.js';
import {
  CUSTOM_THEME_VAR_GROUPS,
  colorToHexInput,
  deriveCompanionTokens,
  isColorDark,
  serializeCustomThemeCss,
  slugifyThemeId,
} from './custom-theme.js';
import {
  THEMES,
  currentThemeId,
  deleteCustomTheme,
  getAllThemes,
  getBuiltinThemeVars,
  getThemeMeta,
  saveCustomTheme,
  setThemePreview,
} from './theme.js';
import { hideThemePreviewDock, showThemePreviewDock } from './theme-preview-dock.js';

function createEl(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text != null) el.textContent = text;
  return el;
}

export function openThemeCustomizer({
  openSheet,
  suspendSheet,
  resumeSheet,
  run,
  isSourceMode,
  flash,
  initialThemeId,
  mode = 'create',
  onSaved,
  onDeleted,
  onExportCss,
  onUploadTheme,
} = {}) {
  if (typeof openSheet !== 'function') return;

  const sourceId = initialThemeId || currentThemeId();
  const sourceMeta = getThemeMeta(sourceId) || THEMES[0];
  let editing = mode === 'edit' && !!sourceMeta?.custom;

  const initialBase = sourceMeta?.custom
    ? (sourceMeta.base || (sourceMeta.dark ? 'night' : 'white'))
    : sourceMeta.id;
  const initialBaseVars = getBuiltinThemeVars(initialBase);
  const initialTokens = sourceMeta?.custom
    ? { ...initialBaseVars, ...(sourceMeta.tokens || {}) }
    : { ...initialBaseVars };

  const draft = {
    id: editing ? sourceMeta.id : '',
    label: editing ? sourceMeta.label : `${sourceMeta.label.replace(/（.*?）|\(.*?\)/g, '').trim()} 自定义`,
    base: initialBase,
    dark: !!sourceMeta.dark,
    fontStyle: sourceMeta.fontStyle || 'theme',
    h1Align: sourceMeta.h1Align === 'center' ? 'center' : 'left',
    tokens: { ...initialTokens },
    extraCss: editing ? (sourceMeta.extraCss || '') : '',
    liveApply: true,
  };

  const explicitKeys = new Set();
  if (editing && sourceMeta?.vars) {
    for (const key of Object.keys(sourceMeta.vars)) explicitKeys.add(key);
  }

  let hasUnsavedPreview = false;
  let saveFeedbackTimer = 0;

  const buildDraftCss = (targetId) => {
    const baseVars = getBuiltinThemeVars(draft.base);
    return serializeCustomThemeCss(
      {
        id: targetId,
        label: draft.label.trim() || targetId,
        base: draft.base,
        dark: draft.dark,
        tokens: draft.tokens,
        fontStyle: draft.fontStyle,
        h1Align: draft.h1Align,
        extraCss: draft.extraCss,
      },
      baseVars,
      explicitKeys,
    );
  };

  openSheet(
    editing ? t('customTheme.editTitle') : t('customTheme.createTitle'),
    (body, close) => {
      const root = createEl('div', 'tc-root');

      // 1. 顶部基础信息栏
      const metaGrid = createEl('div', 'tc-meta-grid');

      const nameField = createEl('label', 'tc-field');
      nameField.appendChild(createEl('span', 'tc-label', t('customTheme.name')));
      const nameInput = document.createElement('input');
      nameInput.type = 'text';
      nameInput.className = 'menu-input tc-input';
      nameInput.value = draft.label;
      nameInput.placeholder = t('customTheme.namePh');
      nameField.appendChild(nameInput);

      const baseField = createEl('div', 'tc-field');
      baseField.appendChild(createEl('span', 'tc-label', t('customTheme.baseTheme')));
      const baseRow = createEl('div', 'tc-base-row');
      const baseSelect = document.createElement('select');
      baseSelect.className = 'menu-select tc-select';
      for (const th of THEMES) {
        const opt = document.createElement('option');
        opt.value = th.id;
        opt.textContent = th.label;
        if (th.id === draft.base) opt.selected = true;
        baseSelect.appendChild(opt);
      }
      const applyBaseBtn = createEl('button', 'menu-btn tc-mini-btn', t('customTheme.applyBase'));
      applyBaseBtn.type = 'button';
      baseRow.append(baseSelect, applyBaseBtn);
      baseField.appendChild(baseRow);

      const modeField = createEl('label', 'tc-field');
      modeField.appendChild(createEl('span', 'tc-label', t('customTheme.mode')));
      const modeSelect = document.createElement('select');
      modeSelect.className = 'menu-select tc-select';
      for (const [val, label] of [
        ['light', t('customTheme.modeLight')],
        ['dark', t('customTheme.modeDark')],
      ]) {
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = label;
        if ((draft.dark ? 'dark' : 'light') === val) opt.selected = true;
        modeSelect.appendChild(opt);
      }
      modeField.appendChild(modeSelect);

      const fontField = createEl('label', 'tc-field');
      fontField.appendChild(createEl('span', 'tc-label', t('customTheme.fontStyle')));
      const fontSelect = document.createElement('select');
      fontSelect.className = 'menu-select tc-select';
      for (const [val, label] of [
        ['theme', t('customTheme.fontTheme')],
        ['sans', t('customTheme.fontSans')],
        ['serif', t('customTheme.fontSerif')],
      ]) {
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = label;
        if (draft.fontStyle === val) opt.selected = true;
        fontSelect.appendChild(opt);
      }
      fontField.appendChild(fontSelect);

      const alignField = createEl('label', 'tc-field');
      alignField.appendChild(createEl('span', 'tc-label', t('customTheme.h1Align')));
      const alignSelect = document.createElement('select');
      alignSelect.className = 'menu-select tc-select';
      for (const [val, label] of [
        ['left', t('customTheme.alignLeft')],
        ['center', t('customTheme.alignCenter')],
      ]) {
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = label;
        if (draft.h1Align === val) opt.selected = true;
        alignSelect.appendChild(opt);
      }
      alignField.appendChild(alignSelect);

      metaGrid.append(nameField, baseField, modeField, fontField, alignField);
      root.appendChild(metaGrid);

      // 2. 配色编辑区
      const workspace = createEl('div', 'tc-workspace');
      const editorCol = createEl('div', 'tc-editor-col');

      const varBinders = new Map();

      const buildVarRow = (item) => {
        const row = createEl('div', 'tc-var-row');
        const label = createEl('span', 'tc-var-label', t(item.labelKey));
        label.title = item.name;
        const controls = createEl('div', 'tc-var-controls');

        const colorPicker = document.createElement('input');
        colorPicker.type = 'color';
        colorPicker.className = 'tc-color-input';
        colorPicker.setAttribute('aria-label', t(item.labelKey));

        const textInput = document.createElement('input');
        textInput.type = 'text';
        textInput.className = 'tc-hex-input';
        textInput.spellcheck = false;
        if (item.optional) textInput.placeholder = t('customTheme.followBgPh');

        const syncControls = (val) => {
          const v = String(val || '').trim();
          textInput.value = v;
          const fallbackBg = item.optional ? (draft.tokens['--bg'] || (draft.dark ? '#1c2028' : '#ffffff')) : (draft.dark ? '#1c2028' : '#ffffff');
          colorPicker.value = colorToHexInput(v || fallbackBg, draft.dark ? '#1c2028' : '#ffffff');
        };
        syncControls(draft.tokens[item.name] || '');

        colorPicker.addEventListener('input', () => {
          const next = colorPicker.value;
          explicitKeys.add(item.name);
          draft.tokens[item.name] = next;
          textInput.value = next;
          if (item.name === '--bg') {
            draft.dark = isColorDark(next);
            modeSelect.value = draft.dark ? 'dark' : 'light';
          }
          recomputeAndPreview({ markDirty: true });
        });

        textInput.addEventListener('input', () => {
          const next = textInput.value.trim();
          if (!next) {
            if (item.optional) {
              explicitKeys.delete(item.name);
              draft.tokens[item.name] = '';
              recomputeAndPreview({ markDirty: true });
            }
            return;
          }
          explicitKeys.add(item.name);
          draft.tokens[item.name] = next;
          colorPicker.value = colorToHexInput(next, colorPicker.value);
          if (item.name === '--bg') {
            draft.dark = isColorDark(next);
            modeSelect.value = draft.dark ? 'dark' : 'light';
          }
          recomputeAndPreview({ markDirty: true });
        });

        varBinders.set(item.name, syncControls);
        controls.append(colorPicker, textInput);
        row.append(label, controls);
        return row;
      };

      for (const group of CUSTOM_THEME_VAR_GROUPS) {
        if (group.collapsible) {
          const details = document.createElement('details');
          details.className = 'tc-group tc-details';
          const summary = createEl('summary', 'tc-group-title', t(group.titleKey));
          const grid = createEl('div', 'tc-var-grid');
          for (const v of group.vars) grid.appendChild(buildVarRow(v));
          details.append(summary, grid);
          editorCol.appendChild(details);
        } else {
          const sec = createEl('section', 'tc-group');
          sec.appendChild(createEl('h4', 'tc-group-title', t(group.titleKey)));
          const grid = createEl('div', 'tc-var-grid');
          for (const v of group.vars) grid.appendChild(buildVarRow(v));
          sec.appendChild(grid);
          editorCol.appendChild(sec);
        }
      }

      // 附加 CSS 文本框
      const cssSec = createEl('section', 'tc-group');
      cssSec.appendChild(createEl('h4', 'tc-group-title', t('customTheme.extraCss')));
      const cssInput = document.createElement('textarea');
      cssInput.className = 'tc-css-textarea';
      cssInput.rows = 6;
      cssInput.spellcheck = false;
      cssInput.placeholder = t('customTheme.extraCssPh');
      cssInput.value = draft.extraCss;
      cssSec.appendChild(cssInput);
      editorCol.appendChild(cssSec);

      workspace.appendChild(editorCol);
      root.appendChild(workspace);

      // 3. 底部按钮区
      const footer = createEl('div', 'tc-footer');
      const leftActions = createEl('div', 'tc-footer-group');
      const rightActions = createEl('div', 'tc-footer-group');

      if (onUploadTheme) {
        const uploadBtn = createEl('button', 'menu-btn', t('customTheme.uploadGithub'));
        uploadBtn.type = 'button';
        uploadBtn.addEventListener('click', () => {
          const cleanLabel = nameInput.value.trim();
          if (!cleanLabel) {
            flash?.(t('customTheme.needName'));
            nameInput.focus();
            return;
          }
          draft.label = cleanLabel;
          const existingIds = new Set(getAllThemes().map((th) => th.id));
          const targetId = editing ? draft.id : slugifyThemeId(cleanLabel, existingIds);
          const css = buildDraftCss(targetId);
          hasUnsavedPreview = false;
          setThemePreview(null);
          onUploadTheme({
            id: targetId,
            label: cleanLabel,
            base: draft.base,
            dark: !!draft.dark,
            author: sourceMeta?.custom ? (sourceMeta.author || '') : '',
            version: sourceMeta?.custom ? (sourceMeta.version || '1.0.0') : '1.0.0',
            description: sourceMeta?.custom ? (sourceMeta.description || '') : '',
            tags: sourceMeta?.custom ? (sourceMeta.tags || []) : [],
            license: sourceMeta?.custom ? (sourceMeta.license || 'MIT') : 'MIT',
            swatch: [
              colorToHexInput(draft.tokens['--bg'], draft.dark ? '#1e222a' : '#ffffff'),
              colorToHexInput(draft.tokens['--accent'], '#2563eb'),
              colorToHexInput(draft.tokens['--text'], draft.dark ? '#d0d7e2' : '#24292f'),
            ],
            rawCss: css,
          });
        });
        leftActions.appendChild(uploadBtn);
      }

      const exportBtn = createEl('button', 'menu-btn', t('customTheme.exportCss'));
      exportBtn.type = 'button';
      exportBtn.hidden = !editing;
      exportBtn.addEventListener('click', () => {
        onExportCss?.(draft.id, buildDraftCss(draft.id));
      });
      const delBtn = createEl('button', 'menu-btn is-danger', t('customTheme.delete'));
      delBtn.type = 'button';
      delBtn.hidden = !editing;
      delBtn.addEventListener('click', async () => {
        const msg = t('customTheme.confirmDelete', { name: draft.label || draft.id });
        const ok = window.studio?.confirm ? await window.studio.confirm(msg) : window.confirm(msg);
        if (!ok) return;
        hasUnsavedPreview = false;
        hideThemePreviewDock('customizer');
        setThemePreview(null);
        await deleteCustomTheme(draft.id);
        close();
        flash?.(t('customTheme.deleted', { name: draft.label || draft.id }));
        onDeleted?.(draft.id);
      });
      leftActions.append(exportBtn, delBtn);

      const saveDraft = async ({ keepOpen = true } = {}) => {
        const cleanLabel = nameInput.value.trim();
        if (!cleanLabel) {
          flash?.(t('customTheme.needName'));
          resumeSheet?.();
          nameInput.focus();
          return false;
        }
        draft.label = cleanLabel;
        const existingIds = new Set(getAllThemes().map((th) => th.id));
        const targetId = editing ? draft.id : slugifyThemeId(cleanLabel, existingIds);
        const css = buildDraftCss(targetId);
        hasUnsavedPreview = false;
        setThemePreview(null);
        await saveCustomTheme({ id: targetId, css, activate: true });
        editing = true;
        draft.id = targetId;
        const headingEl = document.getElementById('settings-title');
        if (headingEl) headingEl.textContent = t('customTheme.editTitle');
        exportBtn.hidden = false;
        delBtn.hidden = false;
        flash?.(t('customTheme.saved', { name: cleanLabel }));
        onSaved?.(targetId);
        if (keepOpen) {
          clearTimeout(saveFeedbackTimer);
          saveBtn.textContent = t('customTheme.savedBtn');
          saveFeedbackTimer = setTimeout(() => {
            if (saveBtn.isConnected) saveBtn.textContent = t('customTheme.saveApply');
          }, 1400);
        } else {
          hideThemePreviewDock('customizer');
          close();
        }
        return true;
      };

      const previewDocBtn = createEl('button', 'menu-btn', t('customTheme.previewDoc'));
      previewDocBtn.type = 'button';
      previewDocBtn.addEventListener('click', () => {
        const previewId = draft.id || '__plume_preview__';
        setThemePreview({
          id: previewId,
          base: draft.base,
          dark: draft.dark,
          css: buildDraftCss(previewId),
          source: 'customizer',
        });
        hasUnsavedPreview = true;
        const hidden = suspendSheet?.();
        if (!hidden) return;
        const getSwitchLabel = () =>
          isSourceMode?.() ? t('themeMenu.switchToView') : t('themeMenu.switchToSource');
        showThemePreviewDock({
          source: 'customizer',
          swatch: [
            colorToHexInput(draft.tokens['--bg'], draft.dark ? '#1e222a' : '#ffffff'),
            colorToHexInput(draft.tokens['--accent'], '#2563eb'),
          ],
          text: t('themeGallery.previewing', { name: nameInput.value.trim() || previewId }),
          autoHideOnPreviewClear: true,
          actions: [
            {
              key: 'back',
              label: t('customTheme.backToEditor'),
              primary: true,
              onClick: () => {
                hideThemePreviewDock('customizer');
                resumeSheet?.();
                recomputeAndPreview();
              },
            },
            ...(run
              ? [
                  {
                    key: 'toggleMode',
                    label: getSwitchLabel(),
                    onClick: (_e, _btn, dockHandle) => {
                      run('source-mode');
                      dockHandle.setActionLabel('toggleMode', getSwitchLabel());
                    },
                  },
                ]
              : []),
            {
              key: 'save',
              label: t('customTheme.saveApply'),
              onClick: () => {
                saveDraft({ keepOpen: false });
              },
            },
            {
              key: 'exit',
              label: t('themeGallery.exitPreview'),
              onClick: () => {
                hasUnsavedPreview = false;
                hideThemePreviewDock('customizer');
                setThemePreview(null);
                close();
              },
            },
          ],
        });
      });

      const closeBtn = createEl('button', 'menu-btn is-subtle', t('customTheme.close'));
      closeBtn.type = 'button';
      closeBtn.addEventListener('click', () => {
        if (hasUnsavedPreview) setThemePreview(null);
        hasUnsavedPreview = false;
        hideThemePreviewDock('customizer');
        close();
      });

      const saveBtn = createEl('button', 'menu-btn is-primary', t('customTheme.saveApply'));
      saveBtn.type = 'button';
      saveBtn.addEventListener('click', () => {
        saveDraft({ keepOpen: true });
      });

      rightActions.append(previewDocBtn, closeBtn, saveBtn);
      footer.append(leftActions, rightActions);
      root.appendChild(footer);
      body.appendChild(root);

      function recomputeAndPreview({ markDirty = false } = {}) {
        const baseVars = getBuiltinThemeVars(draft.base);
        const merged = deriveCompanionTokens(draft.tokens, baseVars, draft.dark, explicitKeys);
        draft.tokens = merged;
        if (markDirty) hasUnsavedPreview = true;
        if (draft.liveApply && hasUnsavedPreview) {
          const previewId = draft.id || '__plume_preview__';
          setThemePreview({
            id: previewId,
            base: draft.base,
            dark: draft.dark,
            css: buildDraftCss(previewId),
            source: 'customizer',
          });
        } else if (!draft.liveApply) {
          setThemePreview(null);
        }
      }

      nameInput.addEventListener('input', () => {
        draft.label = nameInput.value;
      });
      baseSelect.addEventListener('change', () => {
        draft.base = baseSelect.value;
      });
      applyBaseBtn.addEventListener('click', () => {
        const chosen = baseSelect.value;
        const meta = THEMES.find((th) => th.id === chosen) || THEMES[0];
        draft.base = meta.id;
        draft.dark = !!meta.dark;
        modeSelect.value = draft.dark ? 'dark' : 'light';
        explicitKeys.clear();
        draft.tokens = { ...getBuiltinThemeVars(meta.id) };
        for (const [key, sync] of varBinders) sync(draft.tokens[key] || '');
        recomputeAndPreview({ markDirty: true });
      });
      modeSelect.addEventListener('change', () => {
        draft.dark = modeSelect.value === 'dark';
        recomputeAndPreview({ markDirty: true });
      });
      fontSelect.addEventListener('change', () => {
        draft.fontStyle = fontSelect.value;
        recomputeAndPreview({ markDirty: true });
      });
      alignSelect.addEventListener('change', () => {
        draft.h1Align = alignSelect.value;
        recomputeAndPreview({ markDirty: true });
      });
      cssInput.addEventListener('input', () => {
        draft.extraCss = cssInput.value;
        recomputeAndPreview({ markDirty: true });
      });

      recomputeAndPreview();
    },
    {
      wide: true,
      onClose: () => {
        clearTimeout(saveFeedbackTimer);
        hideThemePreviewDock('customizer');
        if (hasUnsavedPreview) setThemePreview(null);
        hasUnsavedPreview = false;
      },
    },
  );
}
