/**
 * 文件树操作（新建、重命名、删除、移动）、路径打开与跨文件搜索定位（从 runtime.js 抽离）。
 */
import { docBaseUrl } from '../platform/studio.js';
import { blinkLine, setDocBase, setDocBaseEffect } from './widgets.js';

export function samePath(a, b) {
  if (!a || !b) return false;
  return a.replace(/\\/g, '/').toLowerCase() === b.replace(/\\/g, '/').toLowerCase();
}

export function createFsOpsUI({
  state,
  shell,
  getPrimaryView,
  getSplitState,
  getSplitView,
  setDirty,
  syncWindowChrome,
  settleCurrentDocument,
  settleSplitDocument,
  closeSplit,
  loadDoc,
  openDiskDoc,
  focusPane,
  recordJumpOrigin,
  remapDocumentTabs,
  removeDocumentTabsUnder,
  syncTabs,
  openSheet,
  closeSettings,
  flash,
}) {
  async function askText(
    title,
    initial = '',
    fieldLabel = '名称',
    placeholder = '',
    { suffix = '', hint = '' } = {},
  ) {
    return new Promise((resolve) => {
      let settled = false;
      const done = (value) => {
        if (settled) return;
        settled = true;
        resolve(value);
      };
      const submit = (input) => {
        const raw = input ? input.value.trim() : '';
        if (!raw) return;
        let out = raw;
        if (suffix) {
          // 防止用户仍习惯性手打后缀导致 foo.md.md
          if (out.toLowerCase().endsWith(suffix.toLowerCase())) {
            out = out.slice(0, -suffix.length).trim();
          }
          if (!out) return;
          out += suffix;
        }
        // 必须先 resolve 用户输入，再关闭面板；否则 closeSettings() 的 onClose 会抢先以 null 结束 Promise
        done(out);
        closeSettings();
      };

      let inputEl = null;
      openSheet(
        title,
        (body) => {
          const field = document.createElement('label');
          field.className = 'ask-field';

          const label = document.createElement('span');
          label.className = 'ask-field-label';
          label.textContent = String(fieldLabel);

          const wrap = document.createElement('div');
          wrap.className = 'ask-input-wrap' + (suffix ? ' has-suffix' : '');

          const input = document.createElement('input');
          input.id = 'ask-text-value';
          input.type = 'text';
          input.value = String(initial ?? '');
          if (placeholder) input.placeholder = String(placeholder);
          input.spellcheck = false;
          inputEl = input;
          wrap.appendChild(input);

          if (suffix) {
            const ext = document.createElement('span');
            ext.className = 'ask-input-suffix';
            ext.textContent = suffix;
            ext.setAttribute('aria-hidden', 'true');
            wrap.appendChild(ext);
          }

          field.append(label, wrap);

          const actions = document.createElement('div');
          actions.className = 'ask-actions is-end';

          const cancelBtn = document.createElement('button');
          cancelBtn.id = 'ask-text-cancel';
          cancelBtn.type = 'button';
          cancelBtn.className = 'btn-ghost';
          cancelBtn.textContent = '取消';

          const okBtn = document.createElement('button');
          okBtn.id = 'ask-text-ok';
          okBtn.type = 'button';
          okBtn.className = 'btn-primary';
          okBtn.textContent = '确定';

          actions.append(cancelBtn, okBtn);
          if (hint) {
            const note = document.createElement('p');
            note.className = 'settings-note';
            note.textContent = String(hint);
            body.append(note, field, actions);
          } else {
            body.append(field, actions);
          }

          const syncOk = () => {
            okBtn.disabled = !input.value.trim();
          };
          syncOk();
          input.addEventListener('input', syncOk);
          okBtn.addEventListener('click', () => submit(input));
          cancelBtn.addEventListener('click', () => {
            done(null);
            closeSettings();
          });
          input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              submit(input);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              done(null);
              closeSettings();
            }
          });
        },
        { onClose: () => done(null) },
      );

      if (inputEl) {
        inputEl.focus();
        inputEl.select();
      }
    });
  }

  let openSeq = 0;

  async function openTreePath(path) {
    if (state.path && samePath(path, state.path)) {
      focusPane('primary');
      getPrimaryView()?.focus();
      return;
    }
    const splitState = getSplitState();
    const splitView = getSplitView();
    if (splitState.path && samePath(path, splitState.path)) {
      focusPane('split');
      splitView?.focus();
      return;
    }
    const mySeq = ++openSeq;
    if (!(await settleCurrentDocument())) return;
    if (mySeq !== openSeq) return;
    try {
      const r = await window.studio.readFile(path);
      if (mySeq !== openSeq) return;
      openDiskDoc(r);
    } catch (err) {
      if (mySeq === openSeq) flash('打开失败：' + (err?.message || err));
    }
  }

  async function createFsEntry(dir, directory) {
    const rootDir = shell.dir || state.dir;
    if (!rootDir || !window.studio?.createFsEntry) return flash('请先打开一个文档目录');
    const targetDir = dir || rootDir;
    const hint = `保存位置：${targetDir}`;
    const name = directory
      ? await askText('新建文件夹', '新建文件夹', '文件夹名称', '', { hint })
      : await askText('新建 Markdown 文档', '未命名', '文档名称', '输入文档名称', { suffix: '.md', hint });
    if (!name) return;
    try {
      const created = await window.studio.createFsEntry(rootDir, targetDir, name, directory);
      shell.bumpFileTree();
      if (!directory && created) {
        await openTreePath(created);
      }
      flash(directory ? `文件夹已创建：${created}` : `文档已创建：${created}`);
    } catch (err) {
      flash('创建失败：' + (err?.message || err));
    }
  }

  function pathInsideEntry(targetPath, entry) {
    if (!targetPath) return false;
    if (samePath(targetPath, entry.path)) return true;
    if (!entry.dir) return false;
    const norm = (p) => String(p).replace(/[\\/]+$/, '').toLowerCase();
    return norm(targetPath).startsWith(norm(entry.path) + '\\') || norm(targetPath).startsWith(norm(entry.path) + '/');
  }

  function currentInsideEntry(entry) {
    return pathInsideEntry(state.path, entry);
  }

  /**
   * 重命名或移动文档/目录后，扫描工作区自动修正指向旧路径的相对 Markdown 链接；
   * 若主栏或分栏当前打开的干净文档恰好被更新了链接，原地无损同步编辑器文本并保持光标不跳。
   */
  async function syncMovedDocLinks(rootDir, oldEntryPath, newEntryPath, baseToast) {
    if (!rootDir || !oldEntryPath || !newEntryPath || !window.studio?.updateMovedLinks) {
      flash(baseToast);
      return;
    }
    try {
      const outcome = await window.studio.updateMovedLinks(rootDir, oldEntryPath, newEntryPath);
      const changedPaths = Array.isArray(outcome?.changedPaths) ? outcome.changedPaths : [];
      if (changedPaths.length > 0 && window.studio?.readFile) {
        const refreshCleanView = async (paneState, paneView, setPaneDirty) => {
          if (!paneState?.path || paneState.dirty || !paneView) return;
          if (!changedPaths.some((p) => samePath(p, paneState.path))) return;
          try {
            const fresh = await window.studio.readFile(paneState.path);
            const nextText = String(fresh?.content ?? '').replace(/\r\n?/g, '\n');
            const curText = paneView.state.doc.toString();
            if (nextText && nextText !== curText) {
              const anchor = Math.min(paneView.state.selection.main.anchor, nextText.length);
              paneView.dispatch({
                changes: { from: 0, to: curText.length, insert: nextText },
                selection: { anchor },
              });
              setPaneDirty?.(false);
            }
          } catch {
            /* ignore reload failure */
          }
        };
        await refreshCleanView(state, getPrimaryView(), setDirty);
        await refreshCleanView(getSplitState(), getSplitView(), null);
      }
      if (outcome?.replacements > 0) {
        flash(`${baseToast}（已同步更新 ${outcome.filesChanged} 篇文档中的 ${outcome.replacements} 处引用链接）`);
        return;
      }
    } catch {
      /* ignore link rewrite errors so rename/move itself succeeds */
    }
    flash(baseToast);
  }

  async function renameFsEntry(entry) {
    const splitState = getSplitState();
    const splitView = getSplitView();
    let initial = entry.name;
    let suffix = '';
    if (!entry.dir) {
      const dot = entry.name.lastIndexOf('.');
      if (dot > 0) {
        initial = entry.name.slice(0, dot);
        suffix = entry.name.slice(dot);
      }
    }
    const name = await askText('重命名', initial, entry.dir ? '文件夹名称' : '文档名称', '', { suffix });
    if (!name || name === entry.name) return;
    if (currentInsideEntry(entry) && !(await settleCurrentDocument())) return;
    if (pathInsideEntry(splitState.path, entry) && !(await settleSplitDocument())) return;
    try {
      const oldPath = state.path;
      const oldSplitPath = splitState.path;
      const rootDir = shell.dir || state.dir;
      const renamed = await window.studio.renameFsEntry(rootDir, entry.path, name);
      if (currentInsideEntry(entry) && oldPath) {
        state.path = renamed + oldPath.slice(entry.path.length);
        state.dir = state.path.replace(/[\\/][^\\/]*$/, '');
        const nextBase = window.studio ? docBaseUrl(state.dir) : null;
        setDocBase(nextBase);
        getPrimaryView()?.dispatch({ effects: setDocBaseEffect.of(nextBase) });
        window.studio?.watchDocument?.(state.path);
        setDirty(false);
      }
      if (pathInsideEntry(oldSplitPath, entry) && oldSplitPath) {
        splitState.path = renamed + oldSplitPath.slice(entry.path.length);
        splitState.dir = splitState.path.replace(/[\\/][^\\/]*$/, '');
        shell.setSplitDoc(splitState.path);
        if (splitView) {
          splitView.dispatch({ effects: setDocBaseEffect.of(docBaseUrl(splitState.dir)) });
        }
        syncWindowChrome();
      }
      remapDocumentTabs(entry.path, renamed);
      syncTabs();
      shell.bumpFileTree();
      await syncMovedDocLinks(rootDir, entry.path, renamed, '已重命名');
    } catch (err) {
      flash('重命名失败：' + (err?.message || err));
    }
  }

  async function trashFsEntry(entry) {
    const splitState = getSplitState();
    const ok = window.studio?.confirm
      ? await window.studio.confirm(`确定把「${entry.name}」移到回收站吗？`)
      : window.confirm(`确定把「${entry.name}」移到回收站吗？`);
    if (!ok) return;
    const contained = currentInsideEntry(entry);
    const splitContained = pathInsideEntry(splitState.path, entry);
    if (contained && !(await settleCurrentDocument())) return;
    if (splitContained && !(await settleSplitDocument())) return;
    try {
      const prevWorkspaceDir = shell.dir;
      const rootDir = shell.dir || state.dir;
      await window.studio.trashFsEntry(rootDir, entry.path);
      if (splitContained) {
        await closeSplit({ settle: false });
      }
      if (contained) {
        loadDoc('', null);
        // 删除当前文件时保留工作区目录，不让整个侧栏文件树瞬间变空
        if (prevWorkspaceDir && !samePath(prevWorkspaceDir, entry.path)) {
          shell.setDir(prevWorkspaceDir);
        }
      }
      // 无论被删文件是否在主栏/分栏，都清理其对应后台标签，避免留下幽灵标签
      removeDocumentTabsUnder(entry.path);
      syncTabs();
      shell.bumpFileTree();
      flash('已移到回收站');
    } catch (err) {
      flash('删除失败：' + (err?.message || err));
    }
  }

  async function moveFsEntry(source, destDir) {
    const splitState = getSplitState();
    const splitView = getSplitView();
    const sourceEntry = { path: source, dir: true };
    const contained = currentInsideEntry(sourceEntry);
    const splitContained = pathInsideEntry(splitState.path, sourceEntry);
    if (contained && !(await settleCurrentDocument())) return;
    if (splitContained && !(await settleSplitDocument())) return;
    const oldPath = state.path;
    const oldSplitPath = splitState.path;
    try {
      const rootDir = shell.dir || state.dir;
      const moved = await window.studio.moveFsEntry(rootDir, source, destDir);
      if (contained && oldPath) {
        state.path = moved + oldPath.slice(source.length);
        state.dir = state.path.replace(/[\\/][^\\/]*$/, '');
        const nextBase = window.studio ? docBaseUrl(state.dir) : null;
        setDocBase(nextBase);
        getPrimaryView()?.dispatch({ effects: setDocBaseEffect.of(nextBase) });
        window.studio?.watchDocument?.(state.path);
        setDirty(false);
      }
      if (splitContained && oldSplitPath) {
        splitState.path = moved + oldSplitPath.slice(source.length);
        splitState.dir = splitState.path.replace(/[\\/][^\\/]*$/, '');
        shell.setSplitDoc(splitState.path);
        if (splitView) {
          splitView.dispatch({ effects: setDocBaseEffect.of(docBaseUrl(splitState.dir)) });
        }
        syncWindowChrome();
      }
      remapDocumentTabs(source, moved);
      syncTabs();
      shell.bumpFileTree();
      await syncMovedDocLinks(rootDir, source, moved, '已移动');
    } catch (err) {
      flash('移动失败：' + (err?.message || err));
    }
  }

  async function copyText(text, success = '已复制') {
    try {
      await navigator.clipboard.writeText(String(text || ''));
      flash(success);
      return true;
    } catch {
      flash('无法写入剪贴板');
      return false;
    }
  }

  async function openSearchedFile(hit) {
    const splitState = getSplitState();
    const splitView = getSplitView();
    if (splitState.path && samePath(hit.path, splitState.path) && splitView) {
      focusPane('split');
      splitView.focus();
      if (hit.line > 1) {
        const line = splitView.state.doc.line(Math.min(hit.line, splitView.state.doc.lines));
        const anchor = Math.min(line.to, line.from + Math.max(0, hit.col || 0));
        splitView.dispatch({ selection: { anchor }, scrollIntoView: true });
        blinkLine(splitView, line.from);
      }
      return;
    }
    const mySeq = ++openSeq;
    recordJumpOrigin();
    if (!(await settleCurrentDocument())) return;
    if (mySeq !== openSeq) return;
    try {
      const r = await window.studio.readFile(hit.path);
      if (mySeq !== openSeq) return;
      openDiskDoc(r);
      const view = getPrimaryView();
      if (hit.line > 1 && view) {
        const line = view.state.doc.line(Math.min(hit.line, view.state.doc.lines));
        const anchor = Math.min(line.to, line.from + Math.max(0, hit.col || 0));
        view.dispatch({
          selection: { anchor },
          scrollIntoView: true,
        });
        blinkLine(view, line.from);
      }
    } catch (err) {
      flash('打开失败：' + (err && err.message ? err.message : err));
    }
  }

  return {
    askText,
    createFsEntry,
    renameFsEntry,
    trashFsEntry,
    moveFsEntry,
    copyText,
    openTreePath,
    openSearchedFile,
  };
}
