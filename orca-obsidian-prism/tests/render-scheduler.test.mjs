import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import '../src/render-scheduler.js';

const { createFramePacer, createTranscriptMeter, buildSteppedKeyframes } = globalThis.__orcaPrismRenderScheduler;

// 假显示器：按固定刷新间隔发 rAF，定时器可设固定迟到量
function display(hz, late = 0) {
  const period = 1000 / hz;
  let now = 0;
  let seq = 0;
  let raf = new Map();
  const timers = new Map();
  const count = { raf: 0, timer: 0 };
  return {
    count,
    timers,
    pending: () => raf.size + timers.size,
    env: {
      now: () => now,
      requestAnimationFrame: (fn) => { count.raf += 1; raf.set(++seq, fn); return seq; },
      cancelAnimationFrame: (id) => raf.delete(id),
      setTimeout: (fn, ms) => { count.timer += 1; timers.set(++seq, { fn, at: now + ms + late }); return seq; },
      clearTimeout: (id) => timers.delete(id),
    },
    run(ms) {
      const end = now + ms;
      while (now + period <= end + 1e-6) {
        const vsync = now + period;
        for (const [id, t] of [...timers].sort((a, b) => a[1].at - b[1].at)) if (t.at < vsync) { timers.delete(id); now = Math.max(now, t.at); t.fn(); }
        now = vsync;
        const batch = raf;
        raf = new Map();
        for (const fn of batch.values()) fn(now);
      }
    },
  };
}

// 旧写法：每帧 rAF，间隔不够就跳过
function legacyDraws(hz, gap, ms) {
  const d = display(hz);
  const out = [];
  let last = -Infinity;
  const tick = (now) => { if (now - last >= gap) { last = now; out.push(now); } d.env.requestAnimationFrame(tick); };
  d.env.requestAnimationFrame(tick);
  d.run(ms);
  return out;
}

for (const hz of [60, 120, 165, 240]) {
  test(`${hz}Hz 下绘制节奏与逐帧判断一致，但空转帧大幅减少`, () => {
    const d = display(hz);
    const draws = [];
    const pacer = createFramePacer((now) => { draws.push(now); return 42; }, d.env);
    pacer.kick();
    d.run(4000);
    const before = legacyDraws(hz, 42, 4000);
    assert.ok(Math.abs(draws.length - before.length) <= 1, `${draws.length} vs ${before.length}`);
    assert.ok(d.count.raf <= draws.length + 14, `rAF ${d.count.raf} 次 / 绘制 ${draws.length} 次`);
  });
}

test('定时器持续迟到一帧时自动提前唤醒，绘制节奏恢复', () => {
  const d = display(60, 15);
  const draws = [];
  createFramePacer((now) => { draws.push(now); return 42; }, d.env).kick();
  d.run(6000);
  const tail = draws.slice(-20);
  const avg = (tail.at(-1) - tail[0]) / (tail.length - 1);
  assert.ok(avg < 52, `平均间隔 ${avg.toFixed(1)}ms`);
});

test('间隔 0 / 16 时逐帧绘制；返回负数即停；停止后没有残留的 rAF 与定时器', () => {
  const d = display(60);
  let n = 0;
  const pacer = createFramePacer(() => { n += 1; return n >= 60 ? -1 : 16; }, d.env);
  pacer.kick();
  d.run(3000);
  assert.equal(n, 60);
  assert.equal(pacer.isRunning(), false);
  assert.equal(d.pending(), 0);
  pacer.kick();
  d.run(17);
  assert.equal(n, 61, '再次唤醒后下一帧必定执行');
  const other = createFramePacer(() => 42, d.env);
  other.kick();
  d.run(500);
  other.stop();
  assert.equal(d.pending(), 0);
});

// 最小 DOM：足够覆盖计量器用到的字段
function el(...kids) {
  const node = { nodeType: 1, parentNode: null, childNodes: [] };
  Object.defineProperties(node, {
    firstChild: { get: () => node.childNodes[0] || null },
    firstElementChild: { get: () => node.childNodes.find((c) => c.nodeType === 1) || null },
    nextElementSibling: { get: () => { const s = node.parentNode?.childNodes || []; return s.slice(s.indexOf(node) + 1).find((c) => c.nodeType === 1) || null; } },
    nextSibling: { get: () => { const s = node.parentNode?.childNodes || []; return s[s.indexOf(node) + 1] || null; } },
    textContent: { get: () => node.childNodes.map((c) => (c.nodeType === 3 ? c.data : c.nodeType === 1 ? c.textContent : '')).join('') },
  });
  for (const k of kids) append(node, k);
  return node;
}
const text = (data) => { const t = { nodeType: 3, data, parentNode: null }; Object.defineProperty(t, 'nextSibling', { get: () => { const s = t.parentNode?.childNodes || []; return s[s.indexOf(t) + 1] || null; } }); return t; };
const append = (p, c) => { c.parentNode = p; p.childNodes.push(c); return c; };

test('正文计量：追加文字、插入与移除节点后与 textContent 长度始终相等', () => {
  const t = text('你好');
  const p = el(t, el(text('code')));
  const root = el(el(p), el(text('尾')));
  const meter = createTranscriptMeter();
  const same = (msg) => assert.equal(meter.measure(root), root.textContent.length, msg);
  same('初次');
  t.data += ' world';
  meter.invalidate({ target: t, addedNodes: [] });
  same('追加文字');
  const added = append(p, el(text('新段落')));
  meter.invalidate({ target: p, addedNodes: [added] });
  same('插入');
  p.childNodes.splice(p.childNodes.indexOf(added), 1);
  added.parentNode = null;
  meter.invalidate({ target: p, addedNodes: [] });
  same('移除');
  added.childNodes[0].data = '脱离文档时改过';
  append(root, added);
  meter.invalidate({ target: root, addedNodes: [added] });
  same('改过后重新插回');
});

test('呼吸关键帧：首尾衔接，幅度不超出原曲线，相邻两步差值小于 4%', () => {
  const css = buildSteppedKeyframes('x', (k) => `opacity:${(0.78 + 0.22 * k).toFixed(4)}`, 29);
  const values = [...css.matchAll(/opacity:([\d.]+)/g)].map((m) => Number(m[1]));
  assert.equal(values.length, 59);
  assert.ok(Math.min(...values) >= 0.78 && Math.max(...values) <= 1);
  for (let i = 1; i < values.length; i += 1) assert.ok(Math.abs(values[i] - values[i - 1]) < 0.04);
});

test('注入清单：调度工具先于光效桥与运行时', () => {
  const { scripts } = JSON.parse(fs.readFileSync(new URL('../src/bundle-manifest.json', import.meta.url), 'utf8'));
  const at = scripts.indexOf('src/render-scheduler.js');
  assert.ok(at >= 0 && at < scripts.indexOf('src/orca-optics-bridge.js') && at < scripts.indexOf('src/orca-runtime.js'));
});
