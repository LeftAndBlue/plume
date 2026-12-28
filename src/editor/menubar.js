/**
 * 菜单栏控件：把一份声明式菜单描述渲染成「原生菜单栏」的样子和手感。
 *
 * 为什么不用 Electron 的 Menu：Windows 下 `titleBarStyle: 'hidden'` 时原生菜单栏
 * 根本不会渲染（Window 的客户区顶到窗口边缘，menuBarVisible === false）。
 * 原生菜单栏和「深色可跟随的自绘窗口外壳」只能二选一，所以这里自己画一条，
 * 但把原生的交互习惯补齐：Alt 助记键、左右切菜单、上下选条目、Esc 关闭、
 * 加速键文本右对齐、勾选/禁用态。
 *
 * 菜单描述：
 *   { id, label, mnemonic: 'F', items: [
 *       { type: 'sep' }
 *       { label, cmd, accel, checked?: () => bool, disabled?: () => bool }
 *       { label, submenu: () => [items] }   // 页内下钻：点开后在右侧展开下一级列表
 *   ] }
 */

import { t } from '../i18n.js';

export function createMenubar({ bar, pop, menus, run, backLabel = '返回' }) {
  let openId = null; // 当前展开的菜单 id
  let activeIndex = -1; // 展开时键盘高亮的条目序号
  let altDown = false;
  let currentRows = [];
  let currentItems = [];
  let currentList = []; // 当前列表的源（数组或返回数组的函数），从子菜单返回时重新渲染用
  const subStack = []; // 子菜单下钻栈：[{ title, list }]

  const byId = (id) => menus.find((m) => m.id === id);

  /* ---------------- 顶栏按钮 + Typora 式菜单页 ---------------- */

  const toggle = document.getElementById('menu-toggle');
  if (toggle && !toggle.querySelector('.menu-bars')) {
    const bars = document.createElement('span');
    bars.className = 'menu-bars';
    bars.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 3; i++) bars.appendChild(document.createElement('i'));
    toggle.appendChild(bars);
  }
  const panel = document.createElement('div');
  panel.id = 'menu-panel';
  panel.hidden = true;

  const side = document.createElement('aside');
  side.className = 'menu-side';

  const sideNav = document.createElement('div');
  sideNav.className = 'menu-side-nav';

  for (const menu of menus) {
    const btn = document.createElement('button');
    btn.className = 'mb-item';
    btn.type = 'button';
    btn.dataset.menu = menu.id;
    btn.setAttribute('role', 'menuitem');
    btn.tabIndex = -1;

    if (menu.icon) {
      const icon = document.createElement('span');
      icon.className = 'mb-icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.innerHTML = menu.icon;
      btn.appendChild(icon);
    }
    const label = document.createElement('span');
    label.className = 'mb-label';
    label.textContent = menu.label;
    btn.appendChild(label);
    if (menu.mnemonic) {
      const m = document.createElement('span');
      m.className = 'mb-mnemonic';
      m.textContent = menu.mnemonic;
      btn.appendChild(m);
    }

    btn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openMenu(menu.id);
    });
    sideNav.appendChild(btn);
  }
  const sideFoot = document.createElement('div');
  sideFoot.className = 'menu-side-foot';
  sideFoot.textContent = t('menu.navHint');
  side.append(sideNav, sideFoot);

  const stage = document.createElement('div');
  stage.className = 'menu-stage';
  const stageHead = document.createElement('div');
  stageHead.className = 'menu-stage-head';
  const stageTitle = document.createElement('h2');
  stageTitle.className = 'menu-stage-title';
  stageHead.appendChild(stageTitle);
  stage.append(stageHead, pop);
  panel.append(side, stage);
  document.body.appendChild(panel);

  const syncStageScroll = () => {
    stageHead.classList.toggle('is-scrolled', pop.scrollTop > 4);
  };
  const resetStageScroll = () => {
    pop.scrollTop = 0;
    stageHead.classList.remove('is-scrolled');
  };
  pop.addEventListener('scroll', syncStageScroll, { passive: true });

  toggle?.addEventListener('mousedown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (openId) close({ restoreFocus: true });
    else openMenu(menus[0].id);
  });

  /* ---------------- 右侧命令列表 ---------------- */

  function render(menu) {
    subStack.length = 0;
    stageTitle.textContent = menu.label;
    resetStageScroll();
    // 自定义页（如主题页的表单）：由菜单自己渲染内容，不走命令列表。
    // 此时没有可高亮的命令行，键盘导航也让位给表单控件（见 keydown）。
    if (typeof menu.render === 'function') {
      pop.replaceChildren();
      currentRows = [];
      currentItems = [];
      currentList = [];
      menu.render(pop, {
        run: (cmd) => run(cmd),
        close: () => close({ restoreFocus: true }),
        refresh: () => openMenu(menu.id),
      });
      return [];
    }
    renderList(menu.items);
    return currentRows;
  }

  /** 渲染一组命令行到 pop。支持 { type: 'group', label } 分组卡片与子菜单下钻。 */
  function renderList(source) {
    currentList = source;
    const list = typeof source === 'function' ? source() : source;
    pop.replaceChildren();
    resetStageScroll();
    const stack = document.createElement('div');
    stack.className = 'menu-page-stack is-list';
    pop.appendChild(stack);
    const rows = [];
    const items = []; // 和 rows 一一对应，KeyboardEvent 里按下标取回原始条目
    const groupHasMarks = (startIndex) => {
      for (let j = startIndex; j < list.length; j += 1) {
        const next = list[j];
        if (next.type === 'group' || next.type === 'back') break;
        if (next.type === 'sep') continue;
        if (next.checked || next.radio) return true;
      }
      return false;
    };
    let container = null;
    let currentHasMarks = false;
    const ensureCard = (startIndex) => {
      if (!container) {
        const section = document.createElement('section');
        section.className = 'menu-section';
        container = document.createElement('div');
        currentHasMarks = groupHasMarks(startIndex);
        container.className = 'menu-group-card' + (currentHasMarks ? ' has-marks' : '');
        section.appendChild(container);
        stack.appendChild(section);
      }
      return container;
    };

    for (let i = 0; i < list.length; i += 1) {
      const it = list[i];
      if (it.type === 'group') {
        const section = document.createElement('section');
        section.className = 'menu-section';
        const head = document.createElement('div');
        head.className = 'menu-section-head';
        const heading = document.createElement('h3');
        heading.className = 'menu-group-label';
        heading.textContent = it.label;
        head.appendChild(heading);
        container = document.createElement('div');
        currentHasMarks = groupHasMarks(i + 1);
        container.className = 'menu-group-card' + (currentHasMarks ? ' has-marks' : '');
        section.append(head, container);
        stack.appendChild(section);
        continue;
      }
      if (it.type === 'sep') {
        const sep = document.createElement('div');
        sep.className = 'menu-sep';
        sep.setAttribute('role', 'separator');
        ensureCard(i + 1).appendChild(sep);
        continue;
      }
      if (it.type === 'back') {
        // 子菜单页的首行：返回上一级
        const row = document.createElement('div');
        row.className = 'menu-item is-back';
        row.setAttribute('role', 'menuitem');
        row.tabIndex = -1;
        const back = document.createElement('span');
        back.className = 'menu-mark';
        back.textContent = '←';
        const label = document.createElement('span');
        label.className = 'menu-label';
        label.textContent = typeof backLabel === 'function' ? backLabel() : backLabel;
        row.append(back, label);
        row.addEventListener('mousedown', (e) => {
          e.preventDefault();
          e.stopPropagation();
          leaveSub();
        });
        rows.push(row);
        items.push({ type: 'back' });
        stack.appendChild(row);
        container = null;
        currentHasMarks = false;
        continue;
      }
      const card = ensureCard(i);
      const row = document.createElement('div');
      row.className = 'menu-item';
      row.setAttribute('role', it.radio ? 'menuitemradio' : 'menuitem');
      row.tabIndex = -1;

      const disabled = !!(it.disabled && it.disabled());
      if (disabled) row.classList.add('is-disabled');

      const isChecked = !!(it.checked && it.checked());
      if (isChecked) row.classList.add('is-checked');
      if (currentHasMarks) {
        const mark = document.createElement('span');
        mark.className = 'menu-mark';
        mark.textContent = isChecked ? (it.radio ? '●' : '✓') : '';
        row.appendChild(mark);
      }

      const label = document.createElement('span');
      label.className = 'menu-label';
      label.textContent = it.label;
      row.appendChild(label);

      if (it.accel) {
        const accel = document.createElement('span');
        accel.className = 'menu-accel';
        accel.textContent = it.accel;
        row.appendChild(accel);
      }
      if (it.submenu) {
        const arrow = document.createElement('span');
        arrow.className = 'menu-sub';
        arrow.textContent = '›';
        arrow.setAttribute('aria-hidden', 'true');
        row.appendChild(arrow);
      }

      row.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (disabled) return;
        if (it.submenu) enterSub(it);
        else fire(it);
      });
      row.addEventListener('mouseenter', () => {
        activeIndex = rows.indexOf(row);
        paintActive();
      });

      rows.push(row);
      items.push(it);
      card.appendChild(row);
    }
    currentRows = rows;
    currentItems = items;
    activeIndex = -1;
    paintActive();
  }

  /** 进入子菜单：把当前列表压栈，右侧换成下一级列表（首行为返回）。 */
  function enterSub(entry) {
    const sub = typeof entry.submenu === 'function' ? entry.submenu() : entry.submenu;
    subStack.push({ title: stageTitle.textContent, list: currentList });
    stageTitle.textContent = `${subStack[subStack.length - 1].title} › ${entry.label}`;
    renderList([{ type: 'back' }, ...sub]);
  }

  /** 返回上一级；栈空时不动。 */
  function leaveSub() {
    const prev = subStack.pop();
    if (!prev) return;
    stageTitle.textContent = prev.title;
    renderList(prev.list);
  }
  function paintActive() {
    currentRows.forEach((r, i) => r.classList.toggle('is-active', i === activeIndex));
  }

  function fire(item) {
    close({ restoreFocus: true });
    run(item.cmd, item);
  }

  function openMenu(id, { focusFirst = false } = {}) {
    const menu = byId(id);
    if (!menu) return;
    const btn = side.querySelector(`.mb-item[data-menu="${id}"]`);
    if (!btn) return;

    openId = id;
    for (const b of side.querySelectorAll('.mb-item')) b.classList.toggle('is-open', b.dataset.menu === id);
    currentRows = render(menu);
    resetStageScroll();
    clearTimeout(closeTimer);
    panel.hidden = false;
    pop.hidden = false;
    panel.classList.remove('is-open');
    document.body.classList.add('menu-open');
    requestAnimationFrame(() => panel.classList.add('is-open'));
    pop.style.left = '';
    pop.style.top = '';
    pop.dataset.menu = menu.id;
    activeIndex = focusFirst ? firstEnabled() : -1;
    paintActive();
  }

  let closeTimer = 0;

  function close({ restoreFocus = false } = {}) {
    if (!openId && panel.hidden) return;
    openId = null;
    activeIndex = -1;
    subStack.length = 0;
    panel.classList.remove('is-open');
    document.body.classList.remove('menu-open');
    for (const b of side.querySelectorAll('.mb-item')) b.classList.remove('is-open');
    clearTimeout(closeTimer);
    closeTimer = setTimeout(() => {
      pop.hidden = true;
      panel.hidden = true;
      pop.replaceChildren();
    }, 280);
    if (restoreFocus) document.dispatchEvent(new CustomEvent('menubar:closed'));
  }

  const firstEnabled = () => currentRows.findIndex((r) => !r.classList.contains('is-disabled'));

  function step(delta) {
    const n = currentRows.length;
    if (!n) return;
    let i = activeIndex;
    for (let k = 0; k < n; k++) {
      i = (i + delta + n) % n;
      if (!currentRows[i].classList.contains('is-disabled')) break;
    }
    activeIndex = i;
    paintActive();
  }

  function switchMenu(delta) {
    const i = menus.findIndex((m) => m.id === openId);
    if (i < 0) return;
    const next = menus[(i + delta + menus.length) % menus.length];
    openMenu(next.id, { focusFirst: true });
  }

  /* ---------------- 键盘 ---------------- */

  // 捕获阶段处理：菜单开着时不能让按键漏进编辑器
  document.addEventListener(
    'keydown',
    (e) => {
      // Alt 助记键：按住 Alt 时给字母加下划线
      if (e.key === 'Alt' && !altDown) {
        altDown = true;
        document.body.classList.add('alt-mode');
        return;
      }

      const settingsPanel = document.getElementById('settings');
      const modalOpen =
        (settingsPanel && !settingsPanel.hidden) ||
        !!document.querySelector('.table-picker, .lang-pop, .cm-mermaid-lightbox, .cm-image-lightbox, .mmd-lightbox, .img-lightbox');

      if (!modalOpen && e.altKey && !e.ctrlKey && !e.metaKey && e.key.length === 1) {
        const upper = e.key.toUpperCase();
        const menu = menus.find((m) => m.mnemonic === upper);
        if (menu) {
          e.preventDefault();
          e.stopPropagation();
          if (openId === menu.id) close();
          else openMenu(menu.id, { focusFirst: true });
          return;
        }
      }

      if (!openId) {
        // 没开菜单时，F10 聚焦菜单栏（有弹窗遮挡时不穿透拉起）
        if (!modalOpen && e.key === 'F10') {
          e.preventDefault();
          openMenu(menus[0].id, { focusFirst: true });
        }
        return;
      }

      const key = e.key;
      if (key === 'Escape' || key === 'F10') {
        e.preventDefault();
        e.stopPropagation();
        if (key === 'Escape' && document.querySelector('.menu-theme-dropdown.is-open')) {
          document.dispatchEvent(new CustomEvent('menu-theme-dropdown:close'));
          return;
        }
        if (key === 'Escape' && document.querySelector('.menu-action-menu.is-open')) {
          document.dispatchEvent(new CustomEvent('menu-action-menu:close'));
          return;
        }
        // 子菜单页先退回上一级，栈空才真正关闭
        if (subStack.length) leaveSub();
        else close({ restoreFocus: true });
        return;
      }
      // 自定义表单页：非表单控件上仍允许左右键切回相邻菜单
      if (typeof byId(openId)?.render === 'function') {
        const tag = document.activeElement?.tagName;
        if (tag === 'SELECT' || tag === 'INPUT' || tag === 'TEXTAREA') return;
        if (
          document.querySelector('.menu-theme-dropdown.is-open') ||
          document.activeElement?.closest?.('.menu-theme-dropdown') ||
          document.querySelector('.menu-action-menu.is-open') ||
          document.activeElement?.closest?.('.menu-action-menu')
        ) {
          return;
        }
        if (key === 'ArrowLeft' || key === 'ArrowRight') {
          e.preventDefault();
          e.stopPropagation();
          switchMenu(key === 'ArrowLeft' ? -1 : 1);
        }
        return;
      }
      if (key === 'ArrowLeft' || key === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        if (key === 'ArrowLeft') {
          if (subStack.length) leaveSub();
          else switchMenu(-1);
          return;
        }
        const item = currentItems[activeIndex];
        if (item && item.submenu) enterSub(item);
        else switchMenu(1);
        return;
      }
      if (key === 'ArrowDown' || key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        step(key === 'ArrowDown' ? 1 : -1);
        return;
      }
      if (key === 'Home' || key === 'End') {
        e.preventDefault();
        e.stopPropagation();
        activeIndex = key === 'Home' ? firstEnabled() : currentRows.length - 1;
        paintActive();
        return;
      }
      if (key === 'Enter' || key === ' ') {
        const row = currentRows[activeIndex];
        if (row && !row.classList.contains('is-disabled')) {
          e.preventDefault();
          e.stopPropagation();
          const item = currentItems[activeIndex];
          if (!item) return;
          if (item.type === 'back') leaveSub();
          else if (item.submenu) enterSub(item);
          else fire(item);
        }
        return;
      }
    },
    true
  );

  document.addEventListener('keyup', (e) => {
    if (e.key === 'Alt') {
      altDown = false;
      document.body.classList.remove('alt-mode');
    }
  });

  // 点空白处关掉；窗口失焦也关掉（原生菜单同样会收起）
  document.addEventListener('mousedown', (e) => {
    if (!openId) return;
    if (panel.contains(e.target) || toggle?.contains(e.target)) return;
    close();
  });
  window.addEventListener('blur', () => {
    // Alt+Tab 出去时 keyup 收不到，别让下划线一直挂着
    altDown = false;
    document.body.classList.remove('alt-mode');
    close();
  });
  window.addEventListener('resize', () => close());

  return {
    open: openMenu,
    close,
    isOpen: () => !!openId,
    /** 菜单项被点掉后要重新读一次勾选态：下次展开时重渲染即可，这里只是语义占位 */
    refresh: () => {
      if (openId) openMenu(openId);
    },
    /** 语言切换后重读顶栏按钮文案（menu.label 可以是 getter）；开着的菜单页整体重渲染 */
    refreshLabels: () => {
      for (const menu of menus) {
        const btn = side.querySelector(`.mb-item[data-menu="${menu.id}"]`);
        const span = btn?.querySelector('.mb-label');
        if (span) span.textContent = menu.label;
      }
      sideFoot.textContent = t('menu.navHint');
      if (openId) openMenu(openId);
    },
  };
}
