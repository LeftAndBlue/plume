/**
 * 任务列表运行时同步与写回协调器（参考 outline-sync.js）：
 * - 监听主文档变更防抖刷新 `shell.docTasks`（超长文档自动降频防抖）
 * - 统一封装当前文档与跨文件任务的勾选、改文案、分组新增、新建分组与跳转定位
 * - 坚持所有已打开文档修改走 CodeMirror 事务（保留 Undo/Redo 与脏状态）
 */
import { EditorView } from '@codemirror/view';
import { LARGE_DOC_LINES } from './block-decorations.js';
import { blinkLine } from './widgets.js';
import { unfoldCurrentHeading } from './heading-fold.js';
import {
  buildAddGroupChange,
  buildAddTaskChange,
  buildDeleteTaskChange,
  buildEditTaskTextChange,
  buildToggleTaskChange,
  parseDocumentTasks,
} from './task-model.js';
import { t } from '../i18n.js';

function samePath(a, b) {
  if (!a || !b) return false;
  return String(a).replace(/\\/g, '/').toLowerCase() === String(b).replace(/\\/g, '/').toLowerCase();
}

export function createTaskSync({
  shell,
  state,
  getPrimaryView,
  getSplitView,
  getSplitState,
  updateCachedTabDoc,
  openSearchedFile,
  recordJumpOrigin,
  setTaskFocusMode,
  flash,
}) {
  let taskTimer = null;

  function refreshDocTasks() {
    clearTimeout(taskTimer);
    taskTimer = null;
    const view = getPrimaryView?.();
    if (!view) return;
    const model = parseDocumentTasks(view.state.doc);
    shell.setDocTasks(model);
  }

  function scheduleDocTasks() {
    const view = getPrimaryView?.();
    const lines = view?.state?.doc?.lines || 0;
    const delay = lines >= LARGE_DOC_LINES ? 400 : 150;
    clearTimeout(taskTimer);
    taskTimer = setTimeout(refreshDocTasks, delay);
  }

  function assertEditable() {
    if (shell.readMode) {
      flash?.('阅读模式下为只读，退出阅读模式后可修改任务');
      return false;
    }
    return true;
  }

  function toggleTaskInView(targetView, line, nextChecked) {
    if (!targetView || targetView.state.readOnly) return false;
    const change = buildToggleTaskChange(targetView.state.doc, line, nextChecked);
    if (!change) return false;
    targetView.dispatch({ changes: change, userEvent: 'input' });
    return true;
  }

  /** 切换当前主文档中指定行的任务勾选态。 */
  function toggleDocTask(line, nextChecked) {
    if (!assertEditable()) return false;
    const view = getPrimaryView?.();
    if (!toggleTaskInView(view, line, nextChecked)) return false;
    refreshDocTasks();
    return true;
  }

  /** 修改当前主文档中指定行的任务文案。 */
  function editDocTask(line, nextText) {
    if (!assertEditable()) return false;
    const view = getPrimaryView?.();
    if (!view || view.state.readOnly) return false;
    const change = buildEditTaskTextChange(view.state.doc, line, nextText);
    if (!change) return false;
    view.dispatch({ changes: change, userEvent: 'input' });
    refreshDocTasks();
    return true;
  }

  /** 删除当前主文档中指定行的任务（含紧随缩进备注，纳入撤销栈可 Ctrl+Z 恢复）。 */
  function deleteDocTask(line) {
    if (!assertEditable()) return false;
    const view = getPrimaryView?.();
    if (!view || view.state.readOnly) return false;
    const change = buildDeleteTaskChange(view.state.doc, line);
    if (!change) return false;
    view.dispatch({ changes: change, userEvent: 'delete' });
    refreshDocTasks();
    flash?.(t('tasks.deleted'));
    return true;
  }

  /** 在当前主文档指定分组末尾快速新增任务。 */
  function addDocTask(group, text) {
    if (!assertEditable()) return null;
    const view = getPrimaryView?.();
    if (!view || view.state.readOnly) return null;
    const change = buildAddTaskChange(view.state.doc, group, text);
    if (!change) return null;
    view.dispatch({
      changes: { from: change.from, to: change.to, insert: change.insert },
      userEvent: 'input',
    });
    refreshDocTasks();
    return { insertedLine: change.insertedLine };
  }

  /** 在当前主文档末尾新建标题分组，返回新建标题行号供专注视图挂载临时空分组。 */
  function addDocGroup(title, level) {
    if (!assertEditable()) return null;
    const view = getPrimaryView?.();
    if (!view || view.state.readOnly) return null;
    const lv = level || shell.docTasks?.preferredHeadingLevel || 2;
    const change = buildAddGroupChange(view.state.doc, title, lv);
    if (!change) return null;
    view.dispatch({
      changes: { from: change.from, to: change.to, insert: change.insert },
      userEvent: 'input',
    });
    refreshDocTasks();
    return {
      headingLine: change.headingLine,
      level: lv,
      title: String(title).replace(/[\r\n]+/g, ' ').trim(),
    };
  }

  /** 跳转到当前主文档指定行；若处于任务专注视图可自动切回正文并定位。 */
  function jumpToDocTaskLine(line, { exitFocus = true } = {}) {
    const view = getPrimaryView?.();
    if (!view) return;
    recordJumpOrigin?.(view);
    const wasFocus = !!shell.taskFocusMode;
    if (exitFocus && wasFocus) {
      setTaskFocusMode?.(false, { silent: true });
    }
    const doJump = () => {
      const targetLine = Math.max(1, Math.min(view.state.doc.lines, Number(line) || 1));
      const info = view.state.doc.line(targetLine);
      view.dispatch({
        selection: { anchor: info.from },
        effects: EditorView.scrollIntoView(info.from, { y: 'center', yMargin: 56 }),
      });
      unfoldCurrentHeading(view);
      blinkLine(view, info.from);
      if (!shell.readMode) view.focus();
    };
    if (exitFocus && wasFocus && typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => requestAnimationFrame(doJump));
    } else {
      doJump();
    }
  }

  /**
   * 跨文件任务勾选统一调度：
   * 1) 已在主编辑器打开 → 走主编辑器 CM6 dispatch（保留撤销栈与脏状态）
   * 2) 已在右侧分栏打开 → 走分栏 CM6 dispatch
   * 3) 未在可视编辑器中打开 → 交由 Rust 乐观锁原子写回磁盘，并同步失效可能存在的后台标签缓存
   */
  async function toggleWorkspaceTask({ path, line, checked, text }) {
    if (!assertEditable()) return { ok: false, reason: 'readonly' };
    const nextChecked = !checked;

    if (!path || (state?.path && samePath(path, state.path))) {
      const ok = toggleDocTask(line, nextChecked);
      if (ok) shell.bumpWorkspaceTasks();
      return { ok, via: 'primary' };
    }

    const splitSt = getSplitState?.();
    const splitView = getSplitView?.();
    if (splitSt?.path && splitView && samePath(path, splitSt.path)) {
      const ok = toggleTaskInView(splitView, line, nextChecked);
      if (ok) shell.bumpWorkspaceTasks();
      return { ok, via: 'split' };
    }

    if (!window.studio?.toggleWorkspaceTask) {
      return { ok: false, reason: 'unsupported' };
    }

    try {
      const res = await window.studio.toggleWorkspaceTask({
        path,
        line,
        expectedChecked: !!checked,
        expectedText: String(text ?? ''),
      });
      // 若该路径在后台标签缓存过旧 EditorState，主动更新或清缓存，防止切回该标签时看到旧勾选态
      updateCachedTabDoc?.(path, line, nextChecked);
      shell.bumpWorkspaceTasks();
      return { ok: true, via: 'disk', checked: res?.checked ?? nextChecked };
    } catch (err) {
      const msg = String(err?.message || err);
      flash?.(msg);
      shell.bumpWorkspaceTasks();
      return { ok: false, error: msg };
    }
  }

  /** 点击工作区任务项跳转到目标文件与行号。 */
  async function openWorkspaceTask({ path, line }) {
    if (!path || (state?.path && samePath(path, state.path))) {
      jumpToDocTaskLine(line, { exitFocus: true });
      return;
    }
    if (shell.taskFocusMode) {
      setTaskFocusMode?.(false, { silent: true });
    }
    await openSearchedFile?.(path, line);
  }

  function dispose() {
    clearTimeout(taskTimer);
    taskTimer = null;
  }

  return {
    refreshDocTasks,
    scheduleDocTasks,
    toggleDocTask,
    editDocTask,
    deleteDocTask,
    addDocTask,
    addDocGroup,
    jumpToDocTaskLine,
    toggleWorkspaceTask,
    openWorkspaceTask,
    dispose,
  };
}
