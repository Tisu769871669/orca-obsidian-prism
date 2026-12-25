import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

import '../src/popover-anchor-geometry.js';

const geo = globalThis.__orcaPrismPopoverGeometry;
const VW = 1707;
const VH = 1019;
const VIEWPORT = { width: VW, height: VH };

// 轻量假元素：仅模拟定位逻辑需要的 isConnected / getBoundingClientRect / 内联样式 / 属性
function fakeEl(rect, extra = {}) {
  const attrs = new Map();
  return {
    isConnected: true,
    style: {},
    offsetWidth: 0,
    offsetHeight: 0,
    getBoundingClientRect() {
      const r = rect || { left: 0, top: 0, width: 0, height: 0 };
      return { left: r.left, top: r.top, width: r.width, height: r.height, right: r.left + r.width, bottom: r.top + r.height };
    },
    setAttribute(k, v) {
      attrs.set(k, String(v));
    },
    getAttribute(k) {
      return attrs.has(k) ? attrs.get(k) : null;
    },
    ...extra,
  };
}

const ZERO = { left: 0, top: 0, width: 0, height: 0 };

// 旧版定位公式（零矩形输入时的行为），用于复现「弹窗飞到左上角」的根因
function legacyVialPosition(r, popW, popH, vw, vh) {
  const left = Math.max(12, Math.min(vw - popW - 12, r.right - popW + 24));
  const preferTop = r.top - popH - 12;
  const top = preferTop >= 12 ? preferTop : Math.min(vh - popH - 12, r.bottom + 10);
  return { left: Math.round(left), top: Math.round(top) };
}

test('根因复现：隐藏面板中的零矩形锚点经旧公式被夹取到左上角 (12, 10)，新引擎拒绝该锚点', () => {
  const zero = fakeEl(ZERO).getBoundingClientRect();
  assert.deepEqual(legacyVialPosition(zero, 520, 330, VW, VH), { left: 12, top: 10 });
  assert.equal(geo.isUsableRect(zero, VIEWPORT), false);
  const pos = geo.computePopoverPosition({
    anchorRect: zero,
    popWidth: 520,
    popHeight: 330,
    viewportWidth: VW,
    viewportHeight: VH,
    align: 'end',
    alignOffset: 24,
    gap: 12,
  });
  assert.equal(pos.source, 'viewport');
  assert.ok(pos.left > VW / 2 && pos.top > VH / 3, `兜底位置不得靠近左上角：${JSON.stringify(pos)}`);
});

test('正常锚定：居中 / 右缘对齐时弹窗精确位于触发胶囊正上方', () => {
  const chip = { left: 715, top: 919, width: 73, height: 22 };
  const center = geo.computePopoverPosition({ anchorRect: chip, popWidth: 276, popHeight: 120, viewportWidth: VW, viewportHeight: VH, align: 'center', gap: 10 });
  assert.deepEqual([center.left, center.top, center.placement, center.source], [Math.round(715 + 73 / 2 - 138), 919 - 120 - 10, 'above', 'anchor']);
  const end = geo.computePopoverPosition({ anchorRect: chip, popWidth: 520, popHeight: 330, viewportWidth: VW, viewportHeight: VH, align: 'end', alignOffset: 24, gap: 12 });
  assert.deepEqual([end.left, end.top, end.placement], [715 + 73 - 520 + 24, 919 - 330 - 12, 'above']);
  const start = geo.computePopoverPosition({ anchorRect: chip, popWidth: 200, popHeight: 100, viewportWidth: VW, viewportHeight: VH, align: 'start', gap: 8 });
  assert.deepEqual([start.left, start.top], [715, 919 - 100 - 8]);
});

test('异常矩形保护：null / NaN / Infinity / 视口外 / 零尺寸一律视为不可用并退回次级锚点', () => {
  const composer = { left: 444, top: 858, width: 736, height: 95 };
  const bad = [
    null,
    undefined,
    {},
    ZERO,
    { left: NaN, top: 900, width: 40, height: 20 },
    { left: 100, top: Infinity, width: 40, height: 20 },
    { left: -500, top: 900, width: 40, height: 20 },
    { left: 400, top: VH + 50, width: 40, height: 20 },
    { left: 400, top: 900, width: 0.5, height: 20 },
  ];
  for (const anchorRect of bad) {
    assert.equal(geo.isUsableRect(anchorRect, VIEWPORT), false, JSON.stringify(anchorRect));
    const pos = geo.computePopoverPosition({ anchorRect, fallbackRect: composer, popWidth: 520, popHeight: 330, viewportWidth: VW, viewportHeight: VH, align: 'end', alignOffset: 24, gap: 12 });
    assert.equal(pos.source, 'fallback');
    assert.deepEqual([pos.left, pos.top], [444 + 736 - 520 + 24, 858 - 330 - 12]);
  }
  // 次级锚点同样失效时退回视口右下角
  const vp = geo.computePopoverPosition({ anchorRect: ZERO, fallbackRect: ZERO, popWidth: 276, popHeight: 120, viewportWidth: VW, viewportHeight: VH });
  assert.equal(vp.source, 'viewport');
  assert.ok(vp.left + 276 <= VW - 12 && vp.left > VW / 2);
  assert.ok(vp.top + 120 <= VH - 12 && vp.top > VH / 2);
  // 弹窗未渲染（offsetWidth=0）时使用默认尺寸
  const dflt = geo.computePopoverPosition({ anchorRect: { left: 700, top: 900, width: 40, height: 20 }, popWidth: 0, popHeight: 0, defaultWidth: 268, defaultHeight: 108, viewportWidth: VW, viewportHeight: VH });
  assert.deepEqual([dflt.width, dflt.height, dflt.top], [268, 108, 900 - 108 - 10]);
});

test('视口四边防溢出：左 / 右贴边夹取、顶部空间不足翻转到下方、超小视口仍保留安全边距', () => {
  const leftEdge = geo.computePopoverPosition({ anchorRect: { left: 2, top: 900, width: 30, height: 20 }, popWidth: 520, popHeight: 330, viewportWidth: VW, viewportHeight: VH, align: 'end', alignOffset: 24 });
  assert.equal(leftEdge.left, 12);
  const rightEdge = geo.computePopoverPosition({ anchorRect: { left: VW - 20, top: 900, width: 18, height: 20 }, popWidth: 276, popHeight: 120, viewportWidth: VW, viewportHeight: VH });
  assert.equal(rightEdge.left, VW - 276 - 12);
  const nearTop = geo.computePopoverPosition({ anchorRect: { left: 1500, top: 5, width: 60, height: 26 }, popWidth: 312, popHeight: 148, viewportWidth: VW, viewportHeight: VH, align: 'end', gap: 10 });
  assert.deepEqual([nearTop.placement, nearTop.top], ['below', 5 + 26 + 10]);
  // 上下都放不下：选空间更大一侧并夹取进视口
  const cramped = geo.computePopoverPosition({ anchorRect: { left: 100, top: 300, width: 40, height: 20 }, popWidth: 300, popHeight: 330, viewportWidth: 800, viewportHeight: 600, gap: 12 });
  assert.equal(cramped.placement, 'above');
  assert.equal(cramped.top, 12);
  // 视口比弹窗还窄 / 矮：钉在安全边距，不出现负坐标
  const tiny = geo.computePopoverPosition({ anchorRect: { left: 100, top: 200, width: 40, height: 20 }, popWidth: 520, popHeight: 330, viewportWidth: 400, viewportHeight: 300, align: 'end', alignOffset: 24 });
  assert.deepEqual([tiny.left, tiny.top], [12, 12]);
  // 任意锚点位置的结果都完全落在视口内
  for (let x = 0; x < VW; x += 97) {
    for (let y = 0; y < VH; y += 89) {
      const p = geo.computePopoverPosition({ anchorRect: { left: x, top: y, width: 30, height: 20 }, popWidth: 276, popHeight: 120, viewportWidth: VW, viewportHeight: VH });
      assert.ok(p.left >= 12 && p.left + 276 <= VW - 12 && p.top >= 12 && p.top + 120 <= VH - 12, JSON.stringify({ x, y, p }));
    }
  }
});

test('活体锚点甄选：跳过脱离文档 / 零矩形 / 抛异常元素，支持数组与 NodeList 嵌套且保持优先级', () => {
  const detached = fakeEl({ left: 500, top: 900, width: 40, height: 20 }, { isConnected: false });
  const hidden = fakeEl(ZERO);
  const throwing = fakeEl(null, { getBoundingClientRect() { throw new Error('boom'); } });
  const live = fakeEl({ left: 552, top: 919, width: 99, height: 22 });
  const later = fakeEl({ left: 800, top: 919, width: 50, height: 22 });
  const nodeListLike = { 0: hidden, 1: live, length: 2 };
  const picked = geo.pickUsableAnchor([null, detached, throwing, [hidden, nodeListLike], later], VIEWPORT);
  assert.equal(picked.el, live);
  assert.deepEqual([picked.rect.left, picked.rect.top, picked.rect.width], [552, 919, 99]);
  assert.equal(geo.pickUsableAnchor([null, detached, hidden], VIEWPORT), null);
  assert.equal(geo.readUsableAnchorRect(detached, VIEWPORT), null);
  assert.equal(geo.readUsableAnchorRect(null, VIEWPORT), null);
});

test('样式写入：仅在坐标变化时写入并标注定位来源 / 方向', () => {
  const pop = fakeEl(null);
  assert.equal(geo.applyPopoverPosition(pop, { left: 300, top: 500, source: 'anchor', placement: 'above' }), true);
  assert.deepEqual([pop.style.left, pop.style.top], ['300px', '500px']);
  assert.equal(pop.getAttribute('data-anchor-source'), 'anchor');
  assert.equal(pop.getAttribute('data-placement'), 'above');
  assert.equal(geo.applyPopoverPosition(pop, { left: 300, top: 500, source: 'anchor', placement: 'above' }), false);
  assert.equal(geo.applyPopoverPosition(null, { left: 1, top: 1 }), false);
});

// ---------------------------------------------------------------------------
// 运行时集成：抽取 orca-runtime.js 中真实的底栏弹窗定位代码，在复刻现网 DOM 的假文档中执行
// （现网只读探针：Orca 保留一个 display:none 的旧聊天面板，其遥测条全部胶囊为零矩形且位于文档前部）
// ---------------------------------------------------------------------------
const RUNTIME_SRC = fs.readFileSync(new URL('../src/orca-runtime.js', import.meta.url), 'utf8');

function extractRuntimePlacement() {
  const start = RUNTIME_SRC.indexOf('  // 底栏弹窗布局参数');
  const end = RUNTIME_SRC.indexOf('  function positionTeleMiniPopover(', start);
  assert.ok(start > 0 && end > start, '未找到运行时底栏弹窗定位代码段');
  return RUNTIME_SRC.slice(start, end) + '\n;globalThis.__layouts = { VIAL_POPOVER_LAYOUT, TELE_MINI_POPOVER_LAYOUT };';
}

function matchSel(el, sel) {
  if (sel === '[data-op-vial-bound="1"]') return Boolean(el.nativeCtx);
  if (sel === '.op-telemetry-strip .op-ctx-trigger') return el.chip === 'ctx';
  if (sel === '.op-telemetry-strip .op-tele-chip[data-tele-chip]') return Boolean(el.chip);
  const m = /\.op-telemetry-strip \.op-tele-chip\[data-tele-chip="([\w-]+)"\]$/.exec(sel);
  if (m) return el.chip === m[1];
  throw new Error('未模拟的选择器：' + sel);
}

function makeScope(els) {
  return {
    querySelector: (sel) => els.find((el) => matchSel(el, sel)) || null,
    querySelectorAll: (sel) => els.filter((el) => matchSel(el, sel)),
  };
}

function buildLiveLikeDom({ withVisibleStrip = true, withComposer = true, withFab = true } = {}) {
  const hiddenChips = ['quota', 'speed', 'cache', 'ctx'].map((chip) => fakeEl(ZERO, { chip }));
  const hiddenNative = fakeEl(ZERO, { nativeCtx: true });
  const visibleChips = {
    quota: fakeEl({ left: 552, top: 919, width: 99, height: 22 }, { chip: 'quota' }),
    speed: fakeEl({ left: 659, top: 919, width: 48, height: 22 }, { chip: 'speed' }),
    cache: fakeEl({ left: 715, top: 919, width: 73, height: 22 }, { chip: 'cache' }),
    ctx: fakeEl({ left: 797, top: 919, width: 55, height: 22 }, { chip: 'ctx' }),
  };
  const visibleNative = fakeEl({ left: 1069, top: 916, width: 28, height: 28 }, { nativeCtx: true });
  const visibleEls = withVisibleStrip ? [...Object.values(visibleChips), visibleNative] : [];
  // 文档顺序：隐藏旧面板在前（旧实现 doc.querySelector 正是取到这里）
  const all = [...hiddenChips, hiddenNative, ...visibleEls];
  const composer = withComposer
    ? Object.assign(fakeEl({ left: 444, top: 858, width: 736, height: 95 }), makeScope(visibleEls))
    : null;
  const fab = withFab ? fakeEl({ left: 1420, top: 5, width: 64, height: 26 }) : null;
  return { doc: makeScope(all), composer, fab, visibleChips, visibleNative, hiddenChips };
}

function runPlacement(dom, { withGeometry = true } = {}) {
  const ctx = {
    doc: dom.doc,
    window: { innerWidth: VW, innerHeight: VH },
    currentComposerEl: dom.composer,
    ctrlFabEl: dom.fab,
    popoverGeometry: () => (withGeometry ? geo : null),
  };
  vm.createContext(ctx);
  vm.runInContext(extractRuntimePlacement(), ctx);
  return ctx;
}

test('运行时集成：几何模块缺失（清单兜底）时内置逻辑同样跳过隐藏面板零矩形锚点，绝不落到左上角', () => {
  const dom = buildLiveLikeDom();
  const rt = runPlacement(dom, { withGeometry: false });
  const pop = makePop(276, 120);
  assert.equal(rt.placeTelemetryPopover(pop, null, 'cache', rt.__layouts.TELE_MINI_POPOVER_LAYOUT), dom.visibleChips.cache);
  assert.deepEqual([pop.style.left, pop.style.top], [`${Math.round(715 + 73 / 2 - 138)}px`, `${919 - 120 - 10}px`]);
  const none = buildLiveLikeDom({ withVisibleStrip: false, withComposer: false, withFab: false });
  const rt2 = runPlacement(none, { withGeometry: false });
  const pop2 = makePop(520, 330);
  rt2.placeTelemetryPopover(pop2, null, 'ctx', rt2.__layouts.VIAL_POPOVER_LAYOUT);
  assert.ok(parseInt(pop2.style.left, 10) > VW / 2 && parseInt(pop2.style.top, 10) > VH / 3, JSON.stringify(pop2.style));
});

function makePop(w, h) {
  return fakeEl(null, { offsetWidth: w, offsetHeight: h });
}

test('运行时集成：配额 / 速率 / 缓存 / 上下文 / 原生上下文全部底栏弹窗在锚点失效后都精准回到各自胶囊正上方', () => {
  const dom = buildLiveLikeDom();
  const rt = runPlacement(dom);
  const { VIAL_POPOVER_LAYOUT: VL, TELE_MINI_POPOVER_LAYOUT: ML } = rt.__layouts;
  const staleDetached = fakeEl({ left: 0, top: 0, width: 0, height: 0 }, { isConnected: false });

  const cases = [
    { kind: 'quota', layout: VL, w: 520, h: 330, target: dom.visibleChips.quota },
    { kind: 'ctx', layout: VL, w: 520, h: 330, target: dom.visibleChips.ctx },
    { kind: 'native-ctx', layout: VL, w: 520, h: 330, target: dom.visibleNative },
    { kind: 'speed', layout: ML, w: 276, h: 120, target: dom.visibleChips.speed },
    { kind: 'cache', layout: ML, w: 276, h: 120, target: dom.visibleChips.cache },
  ];
  for (const c of cases) {
    // 依次模拟：调用方锚点为空 / 底栏整段重绘后旧按钮已脱离文档 / 误传隐藏面板中的同类按钮
    for (const stale of [null, staleDetached, dom.hiddenChips[0]]) {
      const pop = makePop(c.w, c.h);
      const live = rt.placeTelemetryPopover(pop, stale, c.kind, c.layout);
      assert.equal(live, c.target, `${c.kind} 必须解析到可见胶囊`);
      const r = c.target.getBoundingClientRect();
      const expected = geo.computePopoverPosition({ ...c.layout, anchorRect: r, popWidth: c.w, popHeight: c.h, viewportWidth: VW, viewportHeight: VH });
      assert.deepEqual([pop.style.left, pop.style.top], [`${expected.left}px`, `${expected.top}px`], c.kind);
      assert.equal(pop.getAttribute('data-anchor-source'), 'anchor');
      assert.equal(pop.getAttribute('data-placement'), 'above');
      const top = parseInt(pop.style.top, 10);
      const left = parseInt(pop.style.left, 10);
      assert.equal(top + c.h + c.layout.gap, r.top, `${c.kind} 弹窗下缘应紧贴胶囊上方`);
      assert.ok(left > 12 && top > 400, `${c.kind} 绝不能落到左上角：${left},${top}`);
    }
  }
  // 速率 / 缓存迷你卡水平居中于胶囊，试管主弹窗右缘对齐胶囊并外延 24px
  const mini = makePop(276, 120);
  rt.placeTelemetryPopover(mini, null, 'cache', ML);
  assert.equal(parseInt(mini.style.left, 10), Math.round(715 + 73 / 2 - 138));
  const vial = makePop(520, 330);
  rt.placeTelemetryPopover(vial, null, 'ctx', VL);
  assert.equal(parseInt(vial.style.left, 10), 797 + 55 - 520 + 24);
});

test('运行时集成：当前输入卡片丢失时仍按可见性在全文档中甄选，不再按 DOM 顺序取隐藏面板按钮', () => {
  const dom = buildLiveLikeDom({ withComposer: false });
  const rt = runPlacement(dom);
  const pop = makePop(520, 330);
  const live = rt.placeTelemetryPopover(pop, null, 'quota', rt.__layouts.VIAL_POPOVER_LAYOUT);
  assert.equal(live, dom.visibleChips.quota);
  assert.equal(rt.resolveLiveAnchor(null, 'speed'), dom.visibleChips.speed);
  assert.equal(rt.resolveLiveAnchor(null, 'native-ctx'), dom.visibleNative);
});

test('运行时集成：同类胶囊被窄窗隐藏时退回同排可见胶囊；底栏完全不可见时退回输入卡片 / 总开关 / 视口右下角', () => {
  // 速率胶囊在中密度下 display:none
  const dense = buildLiveLikeDom();
  dense.visibleChips.speed.getBoundingClientRect = () => ({ left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 });
  const rtDense = runPlacement(dense);
  assert.equal(rtDense.resolveLiveAnchor(null, 'speed'), dense.visibleChips.quota);

  const noStrip = buildLiveLikeDom({ withVisibleStrip: false });
  const rt1 = runPlacement(noStrip);
  const p1 = makePop(520, 330);
  assert.equal(rt1.placeTelemetryPopover(p1, null, 'ctx', rt1.__layouts.VIAL_POPOVER_LAYOUT), null);
  assert.equal(p1.getAttribute('data-anchor-source'), 'fallback');
  assert.deepEqual([p1.style.left, p1.style.top], [`${444 + 736 - 520 + 24}px`, `${858 - 330 - 12}px`]);

  const fabOnly = buildLiveLikeDom({ withVisibleStrip: false, withComposer: false });
  const rt2 = runPlacement(fabOnly);
  const p2 = makePop(276, 120);
  rt2.placeTelemetryPopover(p2, null, 'speed', rt2.__layouts.TELE_MINI_POPOVER_LAYOUT);
  assert.equal(p2.getAttribute('data-anchor-source'), 'fallback');
  assert.equal(p2.getAttribute('data-placement'), 'below');
  assert.equal(parseInt(p2.style.top, 10), 5 + 26 + 10);

  const nothing = buildLiveLikeDom({ withVisibleStrip: false, withComposer: false, withFab: false });
  const rt3 = runPlacement(nothing);
  const p3 = makePop(276, 120);
  rt3.placeTelemetryPopover(p3, null, 'cache', rt3.__layouts.TELE_MINI_POPOVER_LAYOUT);
  assert.equal(p3.getAttribute('data-anchor-source'), 'viewport');
  assert.ok(parseInt(p3.style.left, 10) > VW / 2 && parseInt(p3.style.top, 10) > VH / 2);
});

test('运行时集成：窗口缩放 / 侧栏宽度变化后重定位跟随胶囊新坐标并保持视口内', () => {
  const dom = buildLiveLikeDom();
  const rt = runPlacement(dom);
  const pop = makePop(520, 330);
  rt.placeTelemetryPopover(pop, dom.visibleChips.ctx, 'ctx', rt.__layouts.VIAL_POPOVER_LAYOUT);
  const before = pop.style.left;
  // 侧栏拉宽 200px，胶囊整体右移；随后窗口缩小到 1100×700
  dom.visibleChips.ctx.getBoundingClientRect = () => ({ left: 997, top: 619, width: 55, height: 22, right: 1052, bottom: 641 });
  rt.window.innerWidth = 1100;
  rt.window.innerHeight = 700;
  rt.placeTelemetryPopover(pop, dom.visibleChips.ctx, 'ctx', rt.__layouts.VIAL_POPOVER_LAYOUT);
  assert.notEqual(pop.style.left, before);
  assert.deepEqual([pop.style.left, pop.style.top], [`${Math.min(1100 - 520 - 12, 1052 - 520 + 24)}px`, `${619 - 330 - 12}px`]);
});

// ---------------------------------------------------------------------------
// 推理强度浮层：与底栏弹窗共用同一几何引擎
// ---------------------------------------------------------------------------
const EFFORT_SRC = fs.readFileSync(new URL('../src/orca-effort-bridge.js', import.meta.url), 'utf8');

function extractEffortReposition() {
  const start = EFFORT_SRC.indexOf('    function repositionPopover() {');
  const end = EFFORT_SRC.indexOf('    function closePopover() {', start);
  assert.ok(start > 0 && end > start, '未找到推理强度浮层定位代码段');
  return EFFORT_SRC.slice(start, end);
}

test('推理强度浮层：锚点隐藏 / 脱离文档时改用可见模型按钮，全部失效时退回视口右下角而非左上角', () => {
  const modelBtn = fakeEl({ left: 1200, top: 921, width: 120, height: 24 });
  const fab = fakeEl({ left: 1420, top: 5, width: 64, height: 26 });
  const run = (anchor, { btn = modelBtn, fabEl = fab } = {}) => {
    const popoverEl = makePop(312, 160);
    const ctx = {
      G: { __orcaPrismPopoverGeometry: geo },
      window: { innerWidth: VW, innerHeight: VH },
      doc: { getElementById: (id) => (id === 'orca-prism-ctrl-fab' ? fabEl : null) },
      getBridge: () => ({ findVisibleModelButton: () => btn }),
      popoverOpen: true,
      popoverEl,
      popoverAnchor: anchor,
    };
    vm.createContext(ctx);
    vm.runInContext(extractEffortReposition() + '\n;globalThis.__ok = repositionPopover();', ctx);
    assert.equal(ctx.__ok, true);
    return popoverEl;
  };
  const viaBtn = run(fakeEl(ZERO));
  assert.equal(viaBtn.getAttribute('data-anchor-source'), 'anchor');
  assert.deepEqual([viaBtn.style.left, viaBtn.style.top], [`${1200 + 120 - 312}px`, `${921 - 160 - 10}px`]);
  const detached = run(fakeEl({ left: 10, top: 10, width: 40, height: 20 }, { isConnected: false }));
  assert.equal(detached.style.left, viaBtn.style.left);
  const viaFab = run(null, { btn: null });
  assert.equal(viaFab.getAttribute('data-placement'), 'below');
  const none = run(null, { btn: null, fabEl: null });
  assert.equal(none.getAttribute('data-anchor-source'), 'viewport');
  assert.ok(parseInt(none.style.left, 10) > VW / 2 && parseInt(none.style.top, 10) > VH / 2);
});

// ---------------------------------------------------------------------------
// 源码契约：杜绝回退到按 DOM 顺序取锚点 / 未校验矩形直接写坐标的旧写法
// ---------------------------------------------------------------------------
test('源码契约：全部底栏弹窗统一走几何引擎，注入顺序正确，缩放 / 滚动时重定位', () => {
  const manifest = JSON.parse(fs.readFileSync(new URL('../src/bundle-manifest.json', import.meta.url), 'utf8'));
  const idxGeo = manifest.scripts.indexOf('src/popover-anchor-geometry.js');
  assert.ok(idxGeo >= 0, '注入清单必须包含锚点几何引擎');
  assert.ok(idxGeo < manifest.scripts.indexOf('src/orca-effort-bridge.js'), '几何引擎须先于推理强度桥接器注入');
  assert.ok(idxGeo < manifest.scripts.indexOf('src/orca-runtime.js'), '几何引擎须先于运行时注入');
  // 清单缺失时 daemon 沿用原版最小注入顺序（不含几何引擎），运行时须自带零矩形拦截的内置兜底
  assert.match(RUNTIME_SRC, /function readAnchorRectFallback\(el\)/, '运行时须保留几何模块缺失时的内置兜底');
  assert.match(RUNTIME_SRC, /r && r\.width >= 1 && r\.height >= 1 \? r : null/);

  const posVial = RUNTIME_SRC.slice(RUNTIME_SRC.indexOf('  function positionVialPopover('), RUNTIME_SRC.indexOf('  function openVialPopover('));
  const posMini = RUNTIME_SRC.slice(RUNTIME_SRC.indexOf('  function positionTeleMiniPopover('), RUNTIME_SRC.indexOf('  function closeTeleMiniPopover('));
  for (const [name, body] of [['positionVialPopover', posVial], ['positionTeleMiniPopover', posMini]]) {
    assert.match(body, /placeTelemetryPopover\(/, `${name} 必须走统一定位入口`);
    assert.ok(!/getBoundingClientRect/.test(body), `${name} 不得绕过锚点校验直接读取矩形`);
  }
  // 旧写法：按文档顺序取第一个胶囊 / 上下文按钮作为锚点
  assert.ok(!/doc\.querySelector\(`\.op-tele-chip\[data-tele-chip=/.test(RUNTIME_SRC), '禁止按 DOM 顺序取胶囊锚点');
  assert.ok(!/openVialPopover\(doc\.querySelector\('\.op-ctx-trigger'\)/.test(RUNTIME_SRC), '禁止按 DOM 顺序取上下文按钮锚点');
  const resizeStart = RUNTIME_SRC.indexOf('  const onResizeOrScroll = () => {');
  const resizeBody = RUNTIME_SRC.slice(resizeStart, RUNTIME_SRC.indexOf('};', resizeStart));
  assert.match(resizeBody, /repositionOpenTelemetryPopovers\(\)/);
  assert.match(resizeBody, /effortBridge\?\.repositionPopover\?\.\(\)/);
  // 打开后每拍渲染都无条件按活体锚点重算（旧实现仅在锚点变化时才重定位）
  const renderVialTail = RUNTIME_SRC.slice(RUNTIME_SRC.indexOf('  function stepVialLoop(') - 400, RUNTIME_SRC.indexOf('  function stepVialLoop('));
  assert.match(renderVialTail, /positionVialPopover\(pop, vialCurrentAnchor\);/);

  const effortOpen = EFFORT_SRC.slice(EFFORT_SRC.indexOf('    function openPopover('), EFFORT_SRC.indexOf('    function repositionPopover() {'));
  assert.ok(!/getBoundingClientRect/.test(effortOpen), '推理强度浮层打开时不得绕过几何引擎');
  assert.match(effortOpen, /repositionPopover\(\);/);
  assert.match(EFFORT_SRC, /repositionPopover,/);
});
