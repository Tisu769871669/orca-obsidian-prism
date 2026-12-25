// ============================================================================
// Orca Obsidian Prism — 底栏悬浮弹窗锚点几何引擎（Node / 浏览器共用）
// 统一负责：活体可见锚点甄选、零矩形 / 脱离文档 / 隐藏面板锚点拦截、
// 锚点上方优先 + 下方回退的翻转定位，以及四边视口防裁切（viewport clamping）。
// 背景：Orca 会把非激活聊天面板以 display:none 方式保留在 DOM 中，旧实现按文档顺序
// 取到隐藏面板里的胶囊按钮，其 getBoundingClientRect() 为全零矩形，经夹取后弹窗
// 被钉死在视口左上角 (12px, 10px)。本模块确保任何无效锚点都只会退回到输入卡片
// 或视口右下角的安全兜底位置，绝不再落到左上角。
// ============================================================================
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === 'object') {
    root.__orcaPrismPopoverGeometry = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  // 视口四边安全留白（与旧版弹窗夹取边距保持一致）
  const DEFAULT_MARGIN = 12;
  // 锚点与弹窗之间的默认间距
  const DEFAULT_GAP = 10;
  // 锚点矩形可用的最小宽高（隐藏 / 未布局元素返回 0）
  const MIN_ANCHOR_SIZE = 1;

  function isFiniteNumber(v) {
    return typeof v === 'number' && Number.isFinite(v);
  }

  /**
   * 将 DOMRect / 普通对象归一化为 {left, top, right, bottom, width, height}，非法输入返回 null
   */
  function normalizeRect(rect) {
    if (!rect || typeof rect !== 'object') return null;
    const left = Number(rect.left);
    const top = Number(rect.top);
    let width = rect.width !== undefined ? Number(rect.width) : Number(rect.right) - left;
    let height = rect.height !== undefined ? Number(rect.height) : Number(rect.bottom) - top;
    const right = rect.right !== undefined ? Number(rect.right) : left + width;
    const bottom = rect.bottom !== undefined ? Number(rect.bottom) : top + height;
    if (!isFiniteNumber(width)) width = right - left;
    if (!isFiniteNumber(height)) height = bottom - top;
    if (![left, top, right, bottom, width, height].every(isFiniteNumber)) return null;
    return { left, top, right, bottom, width, height };
  }

  /**
   * 判断锚点矩形是否可信：有限数值、非零尺寸，且与视口存在交集
   * （display:none / 脱离文档 / 隐藏面板中的元素都会返回全零矩形而被拦截）
   */
  function isUsableRect(rect, viewport) {
    const r = normalizeRect(rect);
    if (!r) return false;
    if (r.width < MIN_ANCHOR_SIZE || r.height < MIN_ANCHOR_SIZE) return false;
    const vw = Number(viewport?.width);
    const vh = Number(viewport?.height);
    if (isFiniteNumber(vw) && vw > 0 && isFiniteNumber(vh) && vh > 0) {
      if (r.right <= 0 || r.bottom <= 0 || r.left >= vw || r.top >= vh) return false;
    }
    return true;
  }

  /**
   * 读取元素当前可信矩形；元素脱离文档、被隐藏或尺寸为零时返回 null
   */
  function readUsableAnchorRect(el, viewport) {
    if (!el || typeof el !== 'object') return null;
    if (el.isConnected === false) return null;
    let rect = null;
    try {
      rect = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null;
    } catch {
      rect = null;
    }
    return isUsableRect(rect, viewport) ? normalizeRect(rect) : null;
  }

  /**
   * 按优先级从候选（元素 / 数组 / NodeList，可混合嵌套，允许 null）中甄选第一个活体可见锚点
   */
  function pickUsableAnchor(candidates, viewport) {
    const queue = Array.isArray(candidates) ? candidates.slice() : [candidates];
    const seen = new Set();
    while (queue.length) {
      const item = queue.shift();
      if (!item) continue;
      if (Array.isArray(item) || (typeof item === 'object' && typeof item.length === 'number' && typeof item.getBoundingClientRect !== 'function')) {
        queue.unshift(...Array.from(item));
        continue;
      }
      if (seen.has(item)) continue;
      seen.add(item);
      const rect = readUsableAnchorRect(item, viewport);
      if (rect) return { el: item, rect };
    }
    return null;
  }

  /**
   * 视口右下角的兜底锚点（模拟底部输入区右侧胶囊位置），保证无任何锚点时也绝不落到左上角
   */
  function defaultAnchorRect(viewport) {
    const vw = Math.max(1, Number(viewport?.width) || 0);
    const vh = Math.max(1, Number(viewport?.height) || 0);
    const right = Math.max(1, vw - 24);
    const bottom = Math.max(1, vh - 70);
    const top = Math.max(0, vh - 100);
    const left = Math.max(0, right - 60);
    return { left, top, right, bottom, width: right - left, height: Math.max(1, bottom - top) };
  }

  function clamp(v, lo, hi) {
    if (hi < lo) return lo;
    return Math.min(hi, Math.max(lo, v));
  }

  /**
   * 计算弹窗定位（纯函数，便于单测）
   * @param {object} opts
   * @param {object} opts.anchorRect   触发按钮矩形（可为空 / 零矩形）
   * @param {object} [opts.fallbackRect] 锚点失效时的次级锚点（例如当前可见输入卡片）
   * @param {number} opts.popWidth     弹窗实测宽度（0 时使用 opts.defaultWidth）
   * @param {number} opts.popHeight    弹窗实测高度（0 时使用 opts.defaultHeight）
   * @param {number} opts.viewportWidth
   * @param {number} opts.viewportHeight
   * @param {'center'|'end'|'start'} [opts.align='center'] 水平对齐：居中 / 右缘对齐 / 左缘对齐
   * @param {number} [opts.alignOffset=0] 对齐后的水平偏移（end 模式下向右延伸的像素）
   * @param {number} [opts.gap=10]
   * @param {number} [opts.margin=12]
   * @returns {{left:number, top:number, placement:'above'|'below', source:'anchor'|'fallback'|'viewport', width:number, height:number}}
   */
  function computePopoverPosition(opts = {}) {
    const vw = Math.max(1, Number(opts.viewportWidth) || 0);
    const vh = Math.max(1, Number(opts.viewportHeight) || 0);
    const viewport = { width: vw, height: vh };
    const margin = isFiniteNumber(opts.margin) ? Math.max(0, opts.margin) : DEFAULT_MARGIN;
    const gap = isFiniteNumber(opts.gap) ? Math.max(0, opts.gap) : DEFAULT_GAP;
    const popW = Math.max(1, Number(opts.popWidth) || Number(opts.defaultWidth) || 280);
    const popH = Math.max(1, Number(opts.popHeight) || Number(opts.defaultHeight) || 120);
    const align = opts.align === 'end' || opts.align === 'start' ? opts.align : 'center';
    const alignOffset = isFiniteNumber(opts.alignOffset) ? opts.alignOffset : 0;

    let source = 'anchor';
    let r = isUsableRect(opts.anchorRect, viewport) ? normalizeRect(opts.anchorRect) : null;
    if (!r) {
      source = 'fallback';
      r = isUsableRect(opts.fallbackRect, viewport) ? normalizeRect(opts.fallbackRect) : null;
    }
    if (!r) {
      source = 'viewport';
      r = defaultAnchorRect(viewport);
    }

    // 水平：按对齐模式求理想位置，再夹取进 [margin, vw - popW - margin]
    let idealLeft;
    if (align === 'end') idealLeft = r.right - popW + alignOffset;
    else if (align === 'start') idealLeft = r.left + alignOffset;
    else idealLeft = r.left + r.width / 2 - popW / 2 + alignOffset;
    const left = clamp(idealLeft, margin, vw - popW - margin);

    // 垂直：优先锚点上方；上方空间不足时翻转到下方；两侧都放不下时选空间更大的一侧并夹取
    const aboveTop = r.top - popH - gap;
    const belowTop = r.bottom + gap;
    let placement = 'above';
    let top;
    if (aboveTop >= margin) {
      top = aboveTop;
    } else if (belowTop + popH <= vh - margin) {
      placement = 'below';
      top = belowTop;
    } else {
      const spaceAbove = r.top - margin;
      const spaceBelow = vh - margin - r.bottom;
      placement = spaceAbove >= spaceBelow ? 'above' : 'below';
      top = placement === 'above' ? aboveTop : belowTop;
    }
    top = clamp(top, margin, vh - popH - margin);

    return { left: Math.round(left), top: Math.round(top), placement, source, width: popW, height: popH };
  }

  /**
   * 将定位结果写入弹窗内联样式（仅在数值变化时写入，避免无谓重排），并标注定位来源便于排障
   */
  let queuedWrites = null;

  /**
   * 在 fn 执行期间把样式写入排队，等全部几何读取完成后一次写完，避免「写一个、读下一个」触发强制同步布局
   * @returns 是否有样式真正发生变化
   */
  function batchWrites(fn) {
    if (queuedWrites) {
      fn();
      return false;
    }
    const queue = (queuedWrites = []);
    try {
      fn();
    } finally {
      queuedWrites = null;
    }
    let changed = false;
    for (const write of queue) if (write() === true) changed = true;
    return changed;
  }

  /** 批处理期间排队，否则立即执行 */
  function enqueueWrite(write) {
    if (!queuedWrites) return write();
    queuedWrites.push(write);
    return false;
  }

  function applyPopoverPosition(pop, pos) {
    if (!pop || !pos || !pop.style) return false;
    return enqueueWrite(() => writePopoverPosition(pop, pos));
  }

  function writePopoverPosition(pop, pos) {
    const leftPx = `${pos.left}px`;
    const topPx = `${pos.top}px`;
    let changed = false;
    if (pop.style.left !== leftPx) {
      pop.style.left = leftPx;
      changed = true;
    }
    if (pop.style.top !== topPx) {
      pop.style.top = topPx;
      changed = true;
    }
    if (typeof pop.setAttribute === 'function') {
      if (pop.getAttribute?.('data-anchor-source') !== pos.source) pop.setAttribute('data-anchor-source', pos.source);
      if (pop.getAttribute?.('data-placement') !== pos.placement) pop.setAttribute('data-placement', pos.placement);
    }
    return changed;
  }

  return {
    DEFAULT_MARGIN,
    DEFAULT_GAP,
    normalizeRect,
    isUsableRect,
    readUsableAnchorRect,
    pickUsableAnchor,
    defaultAnchorRect,
    computePopoverPosition,
    applyPopoverPosition,
    batchWrites,
    enqueueWrite,
  };
});
