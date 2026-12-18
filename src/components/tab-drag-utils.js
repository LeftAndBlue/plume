/**
 * 文档标签栏指针拖拽排序纯计算逻辑（替代受 WebView2 dragDropEnabled 干扰的 HTML5 DnD）。
 */
export const TAB_DRAG_THRESHOLD = 5;

/**
 * 根据水平指针坐标与各标签 DOM 矩形，计算当前应插入的目标标签与前后方向。
 * 严格约束在同分组（固定/未固定）内排序，并跳过被拖拽标签自身。
 *
 * @param {Array<{ path: string, pinned: boolean, left: number, right: number }>} tabRects
 * @param {string} fromPath
 * @param {boolean} fromPinned
 * @param {number} clientX
 * @returns {{ path: string, after: boolean } | null}
 */
export function computeTabDropTarget(tabRects, fromPath, fromPinned, clientX) {
  if (!Array.isArray(tabRects) || !fromPath) return null;
  const sameGroup = tabRects.filter((t) => !!t.pinned === !!fromPinned);
  if (sameGroup.length <= 1) return null;

  for (const item of sameGroup) {
    if (clientX >= item.left && clientX <= item.right) {
      if (item.path === fromPath) return null;
      const mid = (item.left + item.right) / 2;
      return { path: item.path, after: clientX > mid };
    }
  }

  const first = sameGroup[0];
  if (clientX < first.left) {
    if (first.path === fromPath) return null;
    return { path: first.path, after: false };
  }

  const last = sameGroup[sameGroup.length - 1];
  if (clientX > last.right) {
    if (last.path === fromPath) return null;
    return { path: last.path, after: true };
  }

  // 指针落在标签间隙中时，吸附到同组中点距离最近的非自身标签
  let best = null;
  let bestDist = Infinity;
  for (const item of sameGroup) {
    if (item.path === fromPath) continue;
    const mid = (item.left + item.right) / 2;
    const dist = Math.abs(clientX - mid);
    if (dist < bestDist) {
      bestDist = dist;
      best = { path: item.path, after: clientX > mid };
    }
  }
  return best;
}

/**
 * 计算标签栏横向溢出与左右滑动箭头可用态。
 * @param {number} scrollLeft
 * @param {number} clientWidth
 * @param {number} scrollWidth
 * @param {number} [epsilon=2]
 */
export function computeTabScrollState(scrollLeft, clientWidth, scrollWidth, epsilon = 2) {
  const maxScroll = Math.max(0, (Number(scrollWidth) || 0) - (Number(clientWidth) || 0));
  const hasOverflow = maxScroll > epsilon;
  const left = Number(scrollLeft) || 0;
  return {
    hasOverflow,
    canScrollLeft: hasOverflow && left > epsilon,
    canScrollRight: hasOverflow && left < maxScroll - epsilon,
  };
}

/** 根据标签轨道可视宽度计算每次点击左右箭头平滑滚动的步长。 */
export function computeTabScrollStep(clientWidth) {
  return Math.max(180, Math.round((Number(clientWidth) || 0) * 0.65));
}
