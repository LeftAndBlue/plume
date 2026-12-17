/**
 * 本地历史版本快照（Time Machine）面板与对比恢复控制器：
 * - 自动在保存时按 2 分钟节流留存最近 25 份快照（由 Rust `history.rs` 驱动）；
 * - 支持一键创建手动检查点、查看快照与当前缓冲区的逐行差异对比（Diff / 全文切换）、安全恢复（恢复前自动备份当前内容并保留 Ctrl+Z 撤销栈）。
 */
import { formatByteSize } from './image-cleanup.js';
import { t } from '../i18n.js';

function escHtml(str) {
  return String(str ?? '').replace(
    /[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c],
  );
}

/**
 * 计算历史快照相对于当前文档的行级差异摘要与可渲染预览行（轻量锚点对齐，大文件 O(N) 安全降级）。
 * @returns {{ added: number, removed: number, identical: boolean, lines: Array<{ type: 'ctx'|'add'|'del', text: string }> }}
 */
export function computeSnapshotDiff(currentText, snapshotText, maxPreviewLines = 180) {
  const curNorm = String(currentText ?? '').replace(/\r\n?/g, '\n');
  const snapNorm = String(snapshotText ?? '').replace(/\r\n?/g, '\n');
  if (curNorm === snapNorm) {
    return {
      added: 0,
      removed: 0,
      identical: true,
      lines: snapNorm.split('\n').slice(0, maxPreviewLines).map((text) => ({ type: 'ctx', text })),
    };
  }

  const a = curNorm.split('\n'); // 当前版本（基准）
  const b = snapNorm.split('\n'); // 目标快照（恢复后状态）

  // 剥离首尾公共行，加速常规局部编辑对比
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++;
  }

  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);
  const out = [];
  let added = 0;
  let removed = 0;

  const ctxLead = Math.max(0, prefix - 2);
  if (ctxLead > 0) out.push({ type: 'ctx', text: `… (${ctxLead} lines unchanged)` });
  for (let i = ctxLead; i < prefix; i++) out.push({ type: 'ctx', text: a[i] });

  if (midA.length * midB.length <= 90_000) {
    // 标准 LCS 动态规划
    const m = midA.length;
    const n = midB.length;
    const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        dp[i][j] = midA[i] === midB[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midA[i] === midB[j]) {
        out.push({ type: 'ctx', text: midA[i] });
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        removed++;
        out.push({ type: 'del', text: midA[i++] });
      } else {
        added++;
        out.push({ type: 'add', text: midB[j++] });
      }
    }
    while (i < m) {
      removed++;
      out.push({ type: 'del', text: midA[i++] });
    }
    while (j < n) {
      added++;
      out.push({ type: 'add', text: midB[j++] });
    }
  } else {
    // 超大改动块 O(N) 快速回退
    for (const line of midA) {
      removed++;
      out.push({ type: 'del', text: line });
    }
    for (const line of midB) {
      added++;
      out.push({ type: 'add', text: line });
    }
  }

  const tailStart = a.length - suffix;
  const tailEnd = Math.min(a.length, tailStart + 2);
  for (let i = tailStart; i < tailEnd; i++) out.push({ type: 'ctx', text: a[i] });
  if (a.length - tailEnd > 0) {
    out.push({ type: 'ctx', text: `… (${a.length - tailEnd} lines unchanged)` });
  }

  return {
    added,
    removed,
    identical: false,
    lines: out.slice(0, maxPreviewLines),
  };
}

export function createVersionHistoryUI({
  getActiveDoc,
  openSheet,
  closeSettings,
  flash,
  getStudio = () => (typeof window !== 'undefined' ? window.studio : null),
}) {
  async function openVersionHistoryModal() {
    const studio = getStudio();
    const { state: docState, view: docView } = getActiveDoc();
    if (!studio?.listSnapshots) {
      flash(t('history.desktopOnly'));
      return;
    }
    if (!docState?.path) {
      flash(t('history.unsavedHint'));
      return;
    }

    const docPath = docState.path;
    const fileName = docPath.split(/[\\/]/).pop() || docPath;
    let items = [];
    try {
      items = (await studio.listSnapshots(docPath)) || [];
    } catch (err) {
      flash(t('history.loadFailed') + ': ' + (err?.message || err));
      return;
    }

    let selectedId = items[0]?.id || '';
    let viewMode = 'diff'; // 'diff' | 'full'
    const contentCache = new Map();

    openSheet(`${t('history.title')} — ${fileName}`, (body) => {
      const topBar = document.createElement('div');
      topBar.className = 'vh-toolbar';
      topBar.innerHTML =
        `<span class="settings-note vh-note">${escHtml(t('history.subtitle'))}</span>` +
        `<button type="button" class="settings-btn is-primary" id="vh-create-btn">${escHtml(t('history.checkpointBtn'))}</button>`;

      const layout = document.createElement('div');
      layout.className = 'vh-layout';

      const listCol = document.createElement('div');
      listCol.className = 'vh-list';

      const previewCol = document.createElement('div');
      previewCol.className = 'vh-preview-pane';

      layout.append(listCol, previewCol);

      const footer = document.createElement('div');
      footer.className = 'settings-actions';
      footer.innerHTML = `<button type="button" class="settings-btn" id="vh-close-btn">${escHtml(t('history.close'))}</button>`;

      body.append(topBar, layout, footer);

      const loadSnapText = async (id) => {
        if (!id) return '';
        if (contentCache.has(id)) return contentCache.get(id);
        const text = await studio.readSnapshot(docPath, id);
        contentCache.set(id, text);
        return text;
      };

      const renderPreview = async () => {
        const meta = items.find((it) => it.id === selectedId);
        if (!meta) {
          previewCol.innerHTML = `<div class="vh-empty">${escHtml(t('history.empty'))}</div>`;
          return;
        }
        let snapText = '';
        try {
          snapText = await loadSnapText(meta.id);
        } catch (err) {
          previewCol.innerHTML = `<div class="vh-empty">${escHtml(String(err?.message || err))}</div>`;
          return;
        }
        // Guard against race if user clicked another item while loading
        if (meta.id !== selectedId) return;

        const curText = docView.state.doc.toString();
        const diff = computeSnapshotDiff(curText, snapText);
        const badgeText = diff.identical
          ? t('history.sameAsCurrent')
          : `+${diff.added} / -${diff.removed} ${t('history.linesUnit')}`;

        const codeHtml =
          viewMode === 'full'
            ? `<pre class="vh-code">${escHtml(snapText)}</pre>`
            : `<div class="vh-diff">` +
              diff.lines
                .map((l) => {
                  const prefix = l.type === 'add' ? '+ ' : l.type === 'del' ? '- ' : '  ';
                  return `<div class="vh-line vh-line-${l.type}">${escHtml(prefix + l.text)}</div>`;
                })
                .join('') +
              `</div>`;

        previewCol.innerHTML =
          `<div class="vh-preview-head">` +
          `<div class="vh-preview-meta">` +
          `<b>${escHtml(new Date(meta.createdAt).toLocaleString())}</b>` +
          `<span class="vh-diff-badge">${escHtml(badgeText)}</span>` +
          `</div>` +
          `<div class="vh-preview-actions">` +
          `<button type="button" class="settings-btn ${viewMode === 'diff' ? 'is-active' : ''}" data-vh-mode="diff">${escHtml(t('history.modeDiff'))}</button>` +
          `<button type="button" class="settings-btn ${viewMode === 'full' ? 'is-active' : ''}" data-vh-mode="full">${escHtml(t('history.modeFull'))}</button>` +
          `<button type="button" class="settings-btn is-primary" id="vh-restore-btn" ${diff.identical ? 'disabled' : ''}>${escHtml(t('history.restoreBtn'))}</button>` +
          `<button type="button" class="settings-btn" id="vh-delete-btn">${escHtml(t('history.deleteBtn'))}</button>` +
          `</div>` +
          `</div>` +
          codeHtml;

        previewCol.querySelectorAll('[data-vh-mode]').forEach((btn) => {
          btn.addEventListener('click', () => {
            viewMode = btn.dataset.vhMode;
            renderPreview();
          });
        });

        previewCol.querySelector('#vh-restore-btn')?.addEventListener('click', async () => {
          const current = docView.state.doc.toString();
          if (current !== snapText) {
            try {
              await studio.saveSnapshot(docPath, current, t('history.beforeRestoreLabel'), true);
            } catch {
              /* non-blocking backup */
            }
            docView.dispatch({
              changes: { from: 0, to: current.length, insert: snapText },
              selection: { anchor: 0 },
              scrollIntoView: true,
              userEvent: 'input',
            });
          }
          closeSettings();
          docView.focus?.();
          flash(`${t('history.restoredToast')}（${new Date(meta.createdAt).toLocaleTimeString()}）`);
        });

        previewCol.querySelector('#vh-delete-btn')?.addEventListener('click', async () => {
          try {
            await studio.deleteSnapshot(docPath, meta.id);
            contentCache.delete(meta.id);
            items = items.filter((it) => it.id !== meta.id);
            selectedId = items[0]?.id || '';
            renderList();
            renderPreview();
          } catch (err) {
            flash(String(err?.message || err));
          }
        });
      };

      const renderList = () => {
        if (!items.length) {
          listCol.innerHTML = `<div class="vh-empty">${escHtml(t('history.empty'))}</div>`;
          return;
        }
        listCol.innerHTML = items
          .map((it) => {
            const active = it.id === selectedId ? ' is-selected' : '';
            const timeStr = new Date(it.createdAt).toLocaleString();
            const sizeStr = formatByteSize(it.bytes);
            return (
              `<button type="button" class="vh-item${active}" data-snap-id="${escHtml(it.id)}">` +
              `<div class="vh-item-top">` +
              `<span class="vh-item-label">${escHtml(it.label || t('history.autoLabel'))}</span>` +
              `<span class="vh-item-size">${it.lines} ${escHtml(t('history.linesUnit'))} · ${escHtml(sizeStr)}</span>` +
              `</div>` +
              `<div class="vh-item-time">${escHtml(timeStr)}</div>` +
              `<div class="vh-item-preview">${escHtml(it.preview || '')}</div>` +
              `</button>`
            );
          })
          .join('');
        listCol.querySelectorAll('.vh-item').forEach((el) => {
          el.addEventListener('click', () => {
            selectedId = el.dataset.snapId || '';
            renderList();
            renderPreview();
          });
        });
      };

      body.querySelector('#vh-create-btn')?.addEventListener('click', async () => {
        try {
          const cur = docView.state.doc.toString();
          const saved = await studio.saveSnapshot(docPath, cur, t('history.manualLabel'), true);
          if (!saved) {
            flash(t('history.noChangeToast'));
            return;
          }
          items = [saved, ...items.filter((it) => it.id !== saved.id)].slice(0, 25);
          contentCache.set(saved.id, cur);
          selectedId = saved.id;
          renderList();
          renderPreview();
          flash(t('history.createdToast'));
        } catch (err) {
          flash(String(err?.message || err));
        }
      });

      body.querySelector('#vh-close-btn')?.addEventListener('click', closeSettings);

      renderList();
      renderPreview();
    });
  }

  return { openVersionHistoryModal };
}
