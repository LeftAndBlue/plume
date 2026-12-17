import { computeWordGoalProgress, countParagraphs } from "./extrasText.js";
import { getCodeFences, isFenceDraft } from "./code-fences.js";
import { WORD_GOAL_KEY } from "./storage-keys.js";
import { t } from "../i18n.js";

function isCjkWordCode(code) {
  return (
    (code >= 0x3400 && code <= 0x9fff) ||
    (code >= 0x3040 && code <= 0x30ff) ||
    (code >= 0xac00 && code <= 0xd7af)
  );
}

function isLatinWordCode(code) {
  return (
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    (code >= 48 && code <= 57) ||
    code === 95 ||
    code === 39 ||
    code === 0x2019 ||
    code === 45
  );
}

/**
 * 零中间数组/字符串分配的单趟字数统计：
 * 同时兼容普通字符串与 CodeMirror `Text` 分片树（`doc.iter()`），长文档输入时避免反复 `doc.toString()` 与百万级正则数组 GC。
 */
export function countWords(input) {
  let cjk = 0;
  let latin = 0;
  let inLatin = false;
  const scanChunk = (chunk) => {
    for (let i = 0; i < chunk.length; i++) {
      const code = chunk.charCodeAt(i);
      if (isCjkWordCode(code)) {
        cjk++;
        inLatin = false;
      } else if (isLatinWordCode(code)) {
        if (!inLatin) {
          latin++;
          inLatin = true;
        }
      } else {
        inLatin = false;
      }
    }
  };
  if (input && typeof input === "object" && typeof input.iter === "function") {
    const iter = input.iter();
    while (!iter.next().done) {
      if (iter.value) scanChunk(iter.value);
    }
    return cjk + latin;
  }
  scanChunk(String(input ?? ""));
  return cjk + latin;
}

export function countNonWhitespace(text) {
  const s = String(text ?? "");
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    // 常见 ASCII 空白与 Unicode 空白快速判断
    if (c > 32 && (c < 0x2000 || !/\s/.test(s[i]))) n++;
  }
  return n;
}

const FMT_MARKERS = { bold: "**", italic: "*", strike: "~~", code: "`", highlight: "==" };

function wordGoalKeyFor(path) {
  return path ? String(path).replace(/\\/g, "/").toLowerCase() : "__untitled__";
}

function readWordGoals() {
  try {
    const raw = JSON.parse(localStorage.getItem(WORD_GOAL_KEY) || "{}");
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}

/**
 * 状态栏字数/行列同步、单篇字数目标、文档统计弹框（#stats-pop）与选区浮动格式条（#fmt-pop）。
 */
export function createStatusBarSync({ shell, state, activeDocContext, activeView, run }) {
  let statusTimer = null;

  function getWordGoal(path = state.path) {
    const map = readWordGoals();
    const n = Number(map[wordGoalKeyFor(path)] || 0);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
  }

  function setWordGoalForDoc(goal, path = state.path) {
    const n = Math.max(0, Math.round(Number(goal) || 0));
    const map = readWordGoals();
    const k = wordGoalKeyFor(path);
    if (n > 0) map[k] = n;
    else delete map[k];
    try {
      localStorage.setItem(WORD_GOAL_KEY, JSON.stringify(map));
    } catch {
      /* ignore */
    }
    shell.setWordGoal(n);
  }

  let lastWordsDoc = null;
  let lastWordsCount = 0;

  function updateStatus(extra) {
    const { view: av, state: as } = activeDocContext();
    const doc = av.state.doc;
    if (doc !== lastWordsDoc) {
      lastWordsDoc = doc;
      lastWordsCount = countWords(doc);
    }
    const head = av.state.selection.main.head;
    const line = doc.lineAt(Math.max(0, Math.min(head, doc.length)));
    shell.setWordGoal(getWordGoal(as.path));
    shell.setStatus({
      words: lastWordsCount,
      lines: doc.lines,
      cursorLine: line.number,
      cursorCol: head - line.from + 1,
      encoding: as.encoding,
      eol: as.eol,
    });
    if (extra !== undefined) shell.setHint(extra);
  }

  function scheduleStatus() {
    clearTimeout(statusTimer);
    statusTimer = setTimeout(updateStatus, 120);
  }

  /** 选区是否已被某对对称标记包裹（含标记在选区两侧的情形），用于格式条点亮按钮。 */
  function fmtActive(marker, targetView = activeView()) {
    const s = targetView.state;
    const sel = s.selection.main;
    if (sel.empty) return false;
    const text = s.sliceDoc(sel.from, sel.to);
    const len = marker.length;
    if (text.length >= len * 2 && text.startsWith(marker) && text.endsWith(marker)) return true;
    let before = sel.from >= len && s.sliceDoc(sel.from - len, sel.from) === marker;
    let after = s.sliceDoc(sel.to, sel.to + len) === marker;
    // 单字符斜体要排除加粗：**text** 两侧各取一个 * 会误判成斜体。
    if (marker === "*") {
      before = before && s.sliceDoc(Math.max(0, sel.from - 2), sel.from) !== "**";
      after = after && s.sliceDoc(sel.to, sel.to + 2) !== "**";
    }
    return before && after;
  }

  function syncFmtPopState(pop, targetView = activeView()) {
    for (const btn of pop.querySelectorAll("[data-fmt]")) {
      const marker = FMT_MARKERS[btn.dataset.fmt];
      const on = marker ? fmtActive(marker, targetView) : false;
      btn.classList.toggle("is-on", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
    }
  }

  function placeFmtPop(targetView = activeView()) {
    const pop = document.getElementById("fmt-pop");
    if (!pop || !targetView) return;
    const sel = targetView.state.selection.main;
    const inCodeBlock =
      !sel.empty &&
      getCodeFences(targetView.state).some(
        (block) => !isFenceDraft(block) && sel.from >= block.from && sel.to <= block.to,
      );
    if (sel.empty || !targetView.hasFocus || inCodeBlock || targetView.state.readOnly) {
      pop.hidden = true;
      pop.querySelectorAll("[data-fmt-drawer]").forEach((d) => { d.hidden = true; });
      pop.querySelectorAll("[data-fmt-drawer-btn]").forEach((b) => b.classList.remove("is-on"));
      return;
    }
    const a = targetView.coordsAtPos(sel.from);
    const b = targetView.coordsAtPos(sel.to);
    if (!a || !b) {
      pop.hidden = true;
      return;
    }
    pop.hidden = false;
    syncFmtPopState(pop, targetView);
    const host = targetView.scrollDOM.getBoundingClientRect();
    const left = Math.min(a.left, b.left);
    const top = Math.min(a.top, b.top);
    const width = pop.offsetWidth || 180;
    const x = Math.max(host.left + 8, Math.min(left, host.right - width - 8));
    let y = top - (pop.offsetHeight || 34) - 8;
    if (y < host.top + 4) y = Math.max(a.bottom, b.bottom) + 8;
    pop.style.left = Math.round(x) + "px";
    pop.style.top = Math.round(y) + "px";
  }

  function renderStatsPop() {
    const { view: av, state: as } = activeDocContext();
    const text = av.state.doc.toString();
    const chars = text.length;
    const noWs = countNonWhitespace(text);
    const words = countWords(text);
    const lines = av.state.doc.lines;
    const mins = words === 0 ? 0 : Math.max(1, Math.ceil(words / 400));
    const pop = document.getElementById("stats-pop");
    if (!pop) return;
    const row = (label, value) =>
      `<div class="stats-row"><span>${label}</span><b>${value}</b></div>`;
    const paras = countParagraphs(text);
    const goal = getWordGoal(as.path);
    shell.setWordGoal(goal);
    const gp = computeWordGoalProgress(words, goal);
    const goalStatus = gp.goal
      ? gp.reached
        ? t("stats.goalReached", { p: gp.percent })
        : t("stats.goalRemain", { p: gp.percent, r: gp.remaining.toLocaleString() })
      : t("stats.goalUnset");
    pop.innerHTML =
      `<h4>${t("stats.title")}</h4>` +
      row(t("stats.words"), words.toLocaleString()) +
      row(t("stats.chars"), chars.toLocaleString()) +
      row(t("stats.charsNoWs"), noWs.toLocaleString()) +
      row(t("stats.paragraphs"), paras.toLocaleString()) +
      row(t("stats.lines"), lines.toLocaleString()) +
      row(t("stats.readTime"), mins ? t("stats.readMins", { m: mins }) : t("stats.readLessMin")) +
      `<div class="stats-goal">` +
      `<label class="stats-goal-row"><span>${t("stats.goalLabel")}</span>` +
      `<input id="stats-goal-input" type="number" min="0" step="100" value="${gp.goal || ""}" placeholder="${t("stats.goalPlaceholder")}"></label>` +
      `<div class="stats-goal-meta"><span>${t("stats.goalProgress")}</span><b>${goalStatus}</b></div>` +
      `<div class="stats-goal-track"><div class="stats-goal-fill${gp.reached ? " is-reached" : ""}" style="width:${gp.percent}%"></div></div>` +
      `</div>`;
    const input = pop.querySelector("#stats-goal-input");
    if (input) {
      input.addEventListener("change", () => {
        setWordGoalForDoc(input.value, as.path);
        renderStatsPop();
      });
      input.addEventListener("keydown", (ev) => {
        if (ev.key === "Escape") {
          pop.hidden = true;
          return;
        }
        ev.stopPropagation();
        if (ev.key === "Enter") {
          setWordGoalForDoc(input.value, as.path);
          renderStatsPop();
        }
      });
    }
  }

  document.getElementById("st-count")?.addEventListener("click", (e) => {
    e.stopPropagation();
    const pop = document.getElementById("stats-pop");
    if (!pop) return;
    if (!pop.hidden) {
      pop.hidden = true;
      return;
    }
    renderStatsPop();
    pop.hidden = false;
  });

  document.getElementById("fmt-pop")?.addEventListener("mousedown", (e) => {
    const pop = document.getElementById("fmt-pop");
    const drawerBtn = e.target instanceof Element ? e.target.closest("[data-fmt-drawer-btn]") : null;
    if (drawerBtn && pop) {
      e.preventDefault();
      const targetName = drawerBtn.dataset.fmtDrawerBtn;
      pop.querySelectorAll("[data-fmt-drawer]").forEach((d) => {
        const match = d.dataset.fmtDrawer === targetName;
        d.hidden = match ? !d.hidden : true;
      });
      pop.querySelectorAll("[data-fmt-drawer-btn]").forEach((b) => {
        const drawer = pop.querySelector(`[data-fmt-drawer="${b.dataset.fmtDrawerBtn}"]`);
        b.classList.toggle("is-on", !!(drawer && !drawer.hidden));
      });
      placeFmtPop();
      return;
    }
    const btn = e.target instanceof Element ? e.target.closest("[data-fmt]") : null;
    if (!btn) return;
    e.preventDefault();
    run(btn.dataset.fmt);
  });

  document.addEventListener("mousedown", (e) => {
    const pop = document.getElementById("stats-pop");
    if (!pop || pop.hidden) return;
    if (e.target instanceof Element && e.target.closest("#stats-pop, #st-count")) return;
    pop.hidden = true;
  });

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    const pop = document.getElementById("stats-pop");
    if (pop && !pop.hidden) pop.hidden = true;
  });

  return {
    countWords,
    scheduleStatus,
    updateStatus,
    placeFmtPop,
    getWordGoal,
    setWordGoalForDoc,
    renderStatsPop,
  };
}
