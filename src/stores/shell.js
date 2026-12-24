import { defineStore } from 'pinia';
import {
  QUICK_BAR_VISIBLE_KEY,
  TABS_VISIBLE_KEY,
  TASK_HIDE_DONE_KEY,
  TASK_SCOPE_KEY,
  TASK_STATUS_KEY,
} from '../editor/storage-keys.js';

function readEnum(key, allowed, fallback) {
  try {
    const v = localStorage.getItem(key);
    return allowed.includes(v) ? v : fallback;
  } catch {
    return fallback;
  }
}

function writeString(key, value) {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    /* ignore */
  }
}

/** 偏好类状态统一从 localStorage 读；隐私模式等场景读写会抛错，一律退回默认值。 */
function readBool(key, fallback = true) {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v !== '0';
  } catch {
    return fallback;
  }
}

function writeBool(key, value) {
  try {
    localStorage.setItem(key, value ? '1' : '0');
  } catch {
    /* 存不下就只保持本次会话的状态 */
  }
}

/**
 * 外壳状态中枢。
 *
 * 纪律：CodeMirror 的 EditorState 永远不进响应式系统——文档标签里的
 * editorState 由运行时以原始引用挂在普通对象上（见 runtime 的 snapshotDocumentTab），
 * store 里只保留路径等元数据。这里所有字段都是可序列化的普通值。
 */
export const useShellStore = defineStore('shell', {
  state: () => ({
    /** 运行时注册进来的命令 API（非响应式使用，见 main.js 的 markRaw）。 */
    runtime: null,

    // 当前文档
    path: null,
    dir: null,
    fileName: '未命名.md',
    dirty: false,
    words: 0,
    lines: 0,
    cursorLine: 1,
    cursorCol: 1,
    encoding: 'utf-8',
    eol: '\n',
    wordGoal: 0,
    hint: '',
    /** 最近一次保存失败的错误信息；非空时状态栏常驻提示并提供重试。 */
    saveError: '',

    // 侧栏与视图
    side: 'files',
    sidebarOpen: true,
    sourceMode: false,
    readMode: false,
    taskFocusMode: false,
    focusMode: false,
    typewriter: false,

    // 文档标签（仅元数据；EditorState 由运行时自己持有）
    tabs: [],
    /** 标签栏是否显示：左端按钮收起，状态栏 / 视图菜单恢复，偏好持久化 */
    tabsVisible: readBool(TABS_VISIBLE_KEY),
    /** 编辑器顶部右侧悬浮快捷栏显隐，偏好持久化 */
    quickBarVisible: readBool(QUICK_BAR_VISIBLE_KEY),

    // 分栏展示（右侧第二栏）
    splitPath: null,
    splitFileName: '',
    splitDirty: false,
    /** 当前聚焦栏位：primary（左侧主编辑区）或 split（右侧分栏） */
    activePane: 'primary',

    // 文件树：组件自管展开/懒加载，运行时通过版本号请求刷新
    fileTreeVersion: 0,

    // 大纲
    outlineItems: [],
    outlineCurrent: -1,
    outlineCollapsed: {},

    // 任务列表（当前文档解析快照 + 侧栏/专注视图共享偏好）
    docTasks: {
      groups: [],
      headings: [],
      stats: { total: 0, done: 0, open: 0 },
      tags: [],
      preferredHeadingLevel: 2,
    },
    taskScope: readEnum(TASK_SCOPE_KEY, ['doc', 'workspace'], 'doc'),
    taskStatus: readEnum(TASK_STATUS_KEY, ['all', 'open', 'done'], 'all'),
    taskHideDone: readBool(TASK_HIDE_DONE_KEY, false),
    workspaceTasksVersion: 0,
  }),
  actions: {
    syncDoc({ path, dir, fileName }) {
      this.path = path;
      // 若当前工作区根目录已包含新文档，则保持根工作区不被子目录覆盖
      if (dir) {
        const norm = (p) => String(p || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
        const curRoot = norm(this.dir);
        const nextDir = norm(dir);
        if (!curRoot || !(nextDir === curRoot || nextDir.startsWith(curRoot + '/'))) {
          this.dir = dir;
        }
      } else if (!path && !this.dir) {
        this.dir = null;
      }
      this.fileName = path ? path.split(/[\\/]/).pop() : (fileName || '未命名.md');
    },
    setDir(dir) {
      this.dir = dir || null;
    },
    setDirty(v) {
      this.dirty = v;
    },
    setStatus({ words, lines, cursorLine, cursorCol, encoding, eol }) {
      this.words = words;
      this.lines = lines;
      if (cursorLine != null) this.cursorLine = cursorLine;
      if (cursorCol != null) this.cursorCol = cursorCol;
      if (encoding) this.encoding = encoding;
      if (eol) this.eol = eol;
    },
    setWordGoal(goal) {
      this.wordGoal = Math.max(0, Math.round(Number(goal) || 0));
    },
    setHint(msg) {
      this.hint = msg;
      clearTimeout(this._hintTimer);
      if (msg) {
        this._hintTimer = setTimeout(() => {
          this.hint = '';
        }, 2200);
      }
    },
    setSaveError(msg) {
      this.saveError = msg || '';
    },
    setSide(v, { persist = true } = {}) {
      this.side = v;
      if (persist) {
        try {
          localStorage.setItem('plume.side', v);
        } catch {
          /* ignore */
        }
      }
    },
    setSidebar(open) {
      this.sidebarOpen = open;
      try {
        localStorage.setItem('plume.sidebar', open ? '1' : '0');
      } catch {
        /* ignore */
      }
    },
    setTabsVisible(v) {
      this.tabsVisible = !!v;
      writeBool(TABS_VISIBLE_KEY, this.tabsVisible);
    },
    toggleTabsVisible() {
      this.setTabsVisible(!this.tabsVisible);
    },
    setQuickBarVisible(v) {
      this.quickBarVisible = !!v;
      writeBool(QUICK_BAR_VISIBLE_KEY, this.quickBarVisible);
    },
    toggleQuickBarVisible() {
      this.setQuickBarVisible(!this.quickBarVisible);
    },
    setSourceMode(v) {
      this.sourceMode = v;
    },
    setReadMode(v) {
      this.readMode = !!v;
    },
    setTaskFocusMode(v) {
      this.taskFocusMode = !!v;
    },
    setDocTasks(model) {
      this.docTasks = model || {
        groups: [],
        headings: [],
        stats: { total: 0, done: 0, open: 0 },
        tags: [],
        preferredHeadingLevel: 2,
      };
    },
    setTaskScope(scope) {
      if (scope !== 'doc' && scope !== 'workspace') return;
      this.taskScope = scope;
      writeString(TASK_SCOPE_KEY, scope);
    },
    setTaskStatus(status) {
      if (!['all', 'open', 'done'].includes(status)) return;
      this.taskStatus = status;
      writeString(TASK_STATUS_KEY, status);
    },
    setTaskHideDone(v) {
      this.taskHideDone = !!v;
      writeBool(TASK_HIDE_DONE_KEY, this.taskHideDone);
    },
    bumpWorkspaceTasks() {
      this.workspaceTasksVersion++;
    },
    setFocusMode(v) {
      this.focusMode = v;
    },
    setTypewriter(v) {
      this.typewriter = v;
    },
    syncTabs(tabs) {
      this.tabs = tabs;
    },
    setSplitDoc(path) {
      this.splitPath = path || null;
      this.splitFileName = path ? path.split(/[\\/]/).pop() : '';
      if (!path) {
        this.splitDirty = false;
        if (this.activePane === 'split') this.activePane = 'primary';
      }
    },
    setSplitDirty(v) {
      this.splitDirty = !!v;
    },
    setActivePane(pane) {
      this.activePane = pane === 'split' && this.splitPath ? 'split' : 'primary';
    },
    bumpFileTree() {
      this.fileTreeVersion++;
    },
    setOutline(items) {
      this.outlineItems = items;
      if (this.outlineCurrent >= items.length) this.outlineCurrent = -1;
    },
    setOutlineCurrent(i) {
      this.outlineCurrent = i;
    },
    toggleOutlineCollapsed(key) {
      this.outlineCollapsed = { ...this.outlineCollapsed, [key]: !this.outlineCollapsed[key] };
    },
  },
});
