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

function createEl(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text != null) el.textContent = text;
  return el;
}

export function openThemeCustomizer({
  openSheet,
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
  const isEdit = mode === 'edit' && !!sourceMeta?.custom;

  const initialBase = sourceMeta?.custom
    ? (sourceMeta.base || (sourceMeta.dark ? 'night' : 'white'))
    : sourceMeta.id;
  const initialBaseVars = getBuiltinThemeVars(initialBase);
  const initialTokens = sourceMeta?.custom
    ? { ...initialBaseVars, ...(sourceMeta.tokens || {}) }
    : { ...initialBaseVars };

  const draft = {
    id: isEdit ? sourceMeta.id : '',
    label: isEdit ? sourceMeta.label : `${sourceMeta.label.replace(/（.*?）|\(.*?\)/g, '').trim()} 自定义`,
    base: initialBase,
    dark: !!sourceMeta.dark,
    fontStyle: sourceMeta.fontStyle || 'theme',
    h1Align: sourceMeta.h1Align === 'center' ? 'center' : 'left',
    tokens: { ...initialTokens },
    extraCss: isEdit ? (sourceMeta.extraCss || '') : '',
    liveApply: true,
  };

  const explicitKeys = new Set();
  if (isEdit && sourceMeta?.vars) {
    for (const key of Object.keys(sourceMeta.vars)) explicitKeys.add(key);
  }

  let savedOrClosed = false;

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
    isEdit ? t('customTheme.editTitle') : t('customTheme.createTitle'),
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

      // 2. 主体左右分栏
      const workspace = createEl('div', 'tc-workspace');
      const editorCol = createEl('div', 'tc-editor-col');
      const previewCol = createEl('div', 'tc-preview-col');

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

        const syncControls = (val) => {
          const v = String(val || '').trim();
          textInput.value = v;
          colorPicker.value = colorToHexInput(v, draft.dark ? '#1c2028' : '#ffffff');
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
          recomputeAndPreview();
        });

        textInput.addEventListener('input', () => {
          const next = textInput.value.trim();
          if (!next) return;
          explicitKeys.add(item.name);
          draft.tokens[item.name] = next;
          colorPicker.value = colorToHexInput(next, colorPicker.value);
          if (item.name === '--bg') {
            draft.dark = isColorDark(next);
            modeSelect.value = draft.dark ? 'dark' : 'light';
          }
          recomputeAndPreview();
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

      // 右侧粘性实时预览卡
      const previewHead = createEl('div', 'tc-preview-head');
      previewHead.appendChild(createEl('span', 'tc-group-title', t('customTheme.previewTitle')));
      const swatchBar = createEl('span', 'tc-preview-swatch');
      const swPaper = createEl('i', '');
      const swAccent = createEl('i', '');
      const swText = createEl('i', '');
      swatchBar.append(swPaper, swAccent, swText);
      previewHead.appendChild(swatchBar);

      const previewStage = createEl('div', 'tc-preview-stage');
      const pvH1 = createEl('h1', 'tc-pv-h1', 'Plume Theme Preview');
      const pvP = createEl('p', 'tc-pv-p');
      pvP.append(
        document.createTextNode('Markdown '),
        createEl('strong', 'tc-pv-strong', 'Bold'),
        document.createTextNode(' · '),
        createEl('a', 'tc-pv-link', 'Accent Link'),
        document.createTextNode(' · '),
        createEl('mark', 'tc-pv-mark', 'Highlight'),
        document.createTextNode(' · '),
        createEl('code', 'tc-pv-inline-code', 'inline()'),
      );
      const pvQuote = createEl('blockquote', 'tc-pv-quote', 'Quote block preview with balanced contrast.');
      const pvCode = createEl('pre', 'tc-pv-code');
      const pvCodeLine = createEl('code', '');
      const spKw = createEl('span', '', 'const ');
      const spFn = createEl('span', '', 'render');
      const spOp = createEl('span', '', ' = () => ');
      const spStr = createEl('span', '', '"Plume"');
      const spCm = createEl('span', '', ' // ok');
      pvCodeLine.append(spKw, spFn, spOp, spStr, spCm);
      pvCode.appendChild(pvCodeLine);

      const pvTable = createEl('table', 'tc-pv-table');
      const pvTr1 = createEl('tr', '');
      pvTr1.append(createEl('th', '', 'Token'), createEl('th', '', 'Sample'));
      const pvTr2 = createEl('tr', '');
      pvTr2.append(createEl('td', '', 'Heading'), createEl('td', '', 'Typography'));
      pvTable.append(pvTr1, pvTr2);

      previewStage.append(pvH1, pvP, pvQuote, pvCode, pvTable);

      const liveToggleWrap = createEl('label', 'tc-live-toggle');
      const liveCheckbox = document.createElement('input');
      liveCheckbox.type = 'checkbox';
      liveCheckbox.checked = draft.liveApply;
      liveToggleWrap.append(liveCheckbox, createEl('span', '', t('customTheme.liveApply')));

      previewCol.append(previewHead, previewStage, liveToggleWrap);
      workspace.append(editorCol, previewCol);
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
          const targetId = isEdit ? draft.id : slugifyThemeId(cleanLabel, existingIds);
          const css = buildDraftCss(targetId);
          savedOrClosed = true;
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

      if (isEdit) {
        const exportBtn = createEl('button', 'menu-btn', t('customTheme.exportCss'));
        exportBtn.type = 'button';
        exportBtn.addEventListener('click', () => {
          onExportCss?.(draft.id, buildDraftCss(draft.id));
        });
        const delBtn = createEl('button', 'menu-btn is-danger', t('customTheme.delete'));
        delBtn.type = 'button';
        delBtn.addEventListener('click', async () => {
          const msg = t('customTheme.confirmDelete', { name: draft.label || draft.id });
          const ok = window.studio?.confirm ? await window.studio.confirm(msg) : window.confirm(msg);
          if (!ok) return;
          savedOrClosed = true;
          setThemePreview(null);
          await deleteCustomTheme(draft.id);
          close();
          flash?.(t('customTheme.deleted', { name: draft.label || draft.id }));
          onDeleted?.(draft.id);
        });
        leftActions.append(exportBtn, delBtn);
      }

      const cancelBtn = createEl('button', 'menu-btn is-subtle', t('customTheme.cancel'));
      cancelBtn.type = 'button';
      cancelBtn.addEventListener('click', () => {
        setThemePreview(null);
        close();
      });

      const saveBtn = createEl('button', 'menu-btn is-primary', t('customTheme.saveApply'));
      saveBtn.type = 'button';
      saveBtn.addEventListener('click', async () => {
        const cleanLabel = nameInput.value.trim();
        if (!cleanLabel) {
          flash?.(t('customTheme.needName'));
          nameInput.focus();
          return;
        }
        draft.label = cleanLabel;
        const existingIds = new Set(getAllThemes().map((th) => th.id));
        const targetId = isEdit ? draft.id : slugifyThemeId(cleanLabel, existingIds);
        const css = buildDraftCss(targetId);
        savedOrClosed = true;
        setThemePreview(null);
        await saveCustomTheme({ id: targetId, css, activate: true });
        close();
        flash?.(t('customTheme.saved', { name: cleanLabel }));
        onSaved?.(targetId);
      });

      rightActions.append(cancelBtn, saveBtn);
      footer.append(leftActions, rightActions);
      root.appendChild(footer);
      body.appendChild(root);

      function paintPreviewCard(merged) {
        const bg = merged['--bg'] || '#ffffff';
        const text = merged['--text'] || '#24292f';
        const accent = merged['--accent'] || '#2563eb';
        swPaper.style.background = bg;
        swAccent.style.background = accent;
        swText.style.background = text;

        previewStage.style.background = bg;
        previewStage.style.color = text;
        previewStage.style.borderColor = merged['--border'] || '#e4e9f0';
        previewStage.style.fontFamily =
          draft.fontStyle === 'serif'
            ? 'var(--font-serif)'
            : draft.fontStyle === 'sans'
              ? 'var(--font-sans)'
              : merged['--font-body'] || 'var(--font-sans)';

        pvH1.style.color = merged['--heading'] || text;
        pvH1.style.textAlign = draft.h1Align;
        pvP.querySelector('.tc-pv-strong').style.color = merged['--strong'] || text;
        pvP.querySelector('.tc-pv-link').style.color = accent;
        pvP.querySelector('.tc-pv-mark').style.background = merged['--mark-bg'] || '#fff3a8';
        pvP.querySelector('.tc-pv-mark').style.color = text;
        const inlineCode = pvP.querySelector('.tc-pv-inline-code');
        inlineCode.style.background = merged['--code-bg'] || '#f5f7fa';
        inlineCode.style.color = merged['--code-text'] || '#9e2a62';
        inlineCode.style.borderColor = merged['--code-border'] || merged['--border'] || '#e7eaf0';

        pvQuote.style.borderLeftColor = merged['--quote-bar'] || accent;
        pvQuote.style.background = merged['--quote-bg'] || merged['--bg-soft'] || '#fafbfd';
        pvQuote.style.color = merged['--quote-text'] || merged['--text-muted'] || text;

        pvCode.style.background = merged['--fence-bg'] || merged['--code-bg'] || '#f5f7fa';
        pvCode.style.borderColor = merged['--fence-border'] || merged['--code-border'] || merged['--border'] || '#e7eaf0';
        pvCode.style.color = merged['--fence-text'] || merged['--syn-name'] || text;
        spKw.style.color = merged['--syn-keyword'] || '#a626a4';
        spFn.style.color = merged['--syn-func'] || '#4078f2';
        spOp.style.color = merged['--syn-op'] || '#0184bc';
        spStr.style.color = merged['--syn-string'] || '#50a14f';
        spCm.style.color = merged['--syn-comment'] || '#8c959f';

        pvTable.style.borderColor = merged['--border'] || '#e4e9f0';
        pvTable.querySelectorAll('th').forEach((th) => {
          th.style.background = merged['--table-head-bg'] || merged['--bg-soft'] || '#f7f9fb';
          th.style.borderColor = merged['--border'] || '#e4e9f0';
        });
        pvTable.querySelectorAll('td').forEach((td) => {
          td.style.borderColor = merged['--border'] || '#e4e9f0';
        });
      }

      function recomputeAndPreview() {
        const baseVars = getBuiltinThemeVars(draft.base);
        const merged = deriveCompanionTokens(draft.tokens, baseVars, draft.dark, explicitKeys);
        draft.tokens = merged;
        paintPreviewCard(merged);
        if (draft.liveApply && !savedOrClosed) {
          const previewId = draft.id || '__plume_preview__';
          setThemePreview({
            id: previewId,
            base: draft.base,
            dark: draft.dark,
            css: buildDraftCss(previewId),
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
        recomputeAndPreview();
      });
      modeSelect.addEventListener('change', () => {
        draft.dark = modeSelect.value === 'dark';
        recomputeAndPreview();
      });
      fontSelect.addEventListener('change', () => {
        draft.fontStyle = fontSelect.value;
        recomputeAndPreview();
      });
      alignSelect.addEventListener('change', () => {
        draft.h1Align = alignSelect.value;
        recomputeAndPreview();
      });
      cssInput.addEventListener('input', () => {
        draft.extraCss = cssInput.value;
        recomputeAndPreview();
      });
      liveCheckbox.addEventListener('change', () => {
        draft.liveApply = liveCheckbox.checked;
        recomputeAndPreview();
      });

      recomputeAndPreview();
    },
    {
      wide: true,
      onClose: () => {
        if (!savedOrClosed) setThemePreview(null);
      },
    },
  );
}
