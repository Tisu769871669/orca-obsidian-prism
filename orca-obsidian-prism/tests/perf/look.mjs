// 外观对比：新旧两版跑在同一套虚拟时钟与随机数上，逐像素比较同一时刻的画面
// 用法：node tests/perf/look.mjs --against <旧版插件目录> [--root <插件目录>] [--set static|motion] [--keep <存图目录>]
//   --look classic|horizon 两边都用这种外观（默认 classic；2.10 及更早没有这一项，不受影响）
//   界面语言是中文：加了英文以后，中文画面也必须一个像素都不变
//   --only 名称,名称 只拍这几组（按原来的先后）
//   static 遮掉逐帧动画的画布与宠物，差异必须为 0；motion 光晕 / 波纹 / 宠物 / 流光边 / 试管的关键帧
import fs from 'node:fs';
import path from 'node:path';
import { buildBundle, DEFAULT_ROOT, launch, openMock, OWNER_CONFIG, sleep } from './browser.mjs';

const arg = (name, fallback = '') => { const i = process.argv.indexOf('--' + name); return i < 0 ? fallback : process.argv[i + 1]; };
const roots = [path.resolve(arg('against')), path.resolve(arg('root', DEFAULT_ROOT))];
const sets = arg('set', 'static,motion').split(',');
const keep = arg('keep');
const only = arg('only') && arg('only').split(',');
const EPOCH = Date.parse('2026-06-15T10:00:00+08:00');

// 虚拟时钟：rAF 固定 60Hz，定时器按虚拟时间触发；随机数按调用函数名分流，两版调用次序不同也取到同样的值
const CLOCK = `(() => {
  const real = { raf: requestAnimationFrame.bind(window), st: setTimeout.bind(window) };
  let now = 1000, seq = 1, rafs = new Map(), timers = new Map();
  performance.now = () => now;
  const D = Date, epoch = ${EPOCH};
  window.Date = class extends D { constructor(...a) { if (a.length) super(...a); else super(epoch + now); } static now() { return Math.floor(epoch + now); } };
  window.requestAnimationFrame = (f) => { rafs.set(++seq, f); return seq; };
  window.cancelAnimationFrame = (id) => rafs.delete(id);
  const add = (f, ms, every) => { timers.set(++seq, { f, at: now + Math.max(1, Number(ms) || 0), every }); return seq; };
  window.setTimeout = (f, ms, ...a) => add(() => f(...a), ms, 0);
  window.setInterval = (f, ms, ...a) => add(() => f(...a), ms, Math.max(1, Number(ms) || 1));
  window.clearTimeout = window.clearInterval = (id) => timers.delete(id);
  const counts = {};
  Math.random = () => {
    const k = (/at (?:Object\\.|Array\\.)?([\\w$.]+)/.exec((new Error().stack || '').split('\\n')[2] || '') || [, 'anon'])[1];
    let x = (counts[k] = (counts[k] || 0) + 1) * 2654435761 >>> 0;
    for (const c of k) x = Math.imul(x ^ c.charCodeAt(0), 16777619) >>> 0;
    x ^= x >>> 15; x = Math.imul(x, 2246822519) >>> 0; x ^= x >>> 13;
    return (x >>> 0) / 4294967296;
  };
  // 只有取图前的一小段才真正执行着色器（每帧都会先清空，跳过不影响后面的画面）
  let paint = false;
  for (const C of [WebGL2RenderingContext, WebGLRenderingContext]) for (const m of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) {
    const o = C.prototype[m]; if (o) C.prototype[m] = function (...a) { if (paint) return o.apply(this, a); };
  }
  const hop = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });
  const frame = () => new Promise((r) => real.raf(() => real.st(r, 0)));
  window.__run = async (ms) => {
    const end = now + ms;
    let n = 0;
    while (now < end - 0.01) {
      const next = now + 1000 / 60;
      paint = !window.__noPaint && end - next < 420;
      for (;;) {
        let id = 0, due = null;
        for (const [k, t] of timers) if (t.at <= next && (!due || t.at < due.at)) { id = k; due = t; }
        if (!due) break;
        now = Math.max(now, due.at);
        if (due.every) due.at += due.every; else timers.delete(id);
        try { due.f(); } catch (e) { console.error(e); }
        await hop();
      }
      now = next;
      const batch = rafs; rafs = new Map();
      for (const f of batch.values()) try { f(now); } catch (e) { console.error(e); }
      await hop(); await hop();
      if (++n % 40 === 0) await frame();
    }
    await frame(); await frame();
  };
  // CSS 动画不走虚拟时钟：过渡直接到终点，循环动画定在同一相位
  window.__pinCss = (phase) => { for (const a of document.getAnimations()) { const t = a.effect?.getTiming?.(); if (t?.iterations === Infinity) { a.pause(); a.currentTime = t.duration * phase; } else try { a.finish(); } catch {} } };
})();`;

const HIDE_MOTION = '#orca-prism-aura-canvas, .op-matrix-ripple-canvas, #orca-prism-mascot-stage, .ag-cs-prism-rim-cv, .op-vial-canvas, canvas[data-orch-crystal-canvas], .ces-root canvas { visibility: hidden !important; }';
const chip = (k) => `[...document.querySelectorAll('.op-tele-chip[data-tele-chip=${k}]')].find((e) => e.offsetParent).click()`;
const esc = "document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))";
// [名称, 动作, 之后推进的毫秒数]
const SHOTS = {
  static: [
    ['静止', '0', 1500], ['滚动到中部', '__mock.sessions[0].scroller.scrollTop = 9000', 1500],
    ['配额试管弹窗', chip('quota'), 1500], ['缓存小卡', `${esc}; ${chip('cache')}`, 1500], ['速率小卡', `${esc}; ${chip('speed')}`, 1500],
    ['控制台面板', `${esc}; document.getElementById('orca-prism-ctrl-fab').click()`, 1500],
    ['元素周期表', "document.body.click(); __orcaPrismDebug.openPeriodic()", 1500], ['模型菜单与滑块', '__orcaPrismDebug.closePeriodic(); __mock.openModelMenu()', 1800],
    ['切到另一会话', '__mock.closeModelMenu(); __mock.switchTo(1)', 2500], ['换模型', "__mock.setModel('gemini-4-neon')", 1500],
    ['流式结束后', "__mock.switchTo(0); __mock.startStream(); setTimeout(() => __mock.stopStream(), 4000)", 6500],
  ],
  motion: [
    ['静置 0 秒', '0', 500], ['静置 1.1 秒', '0', 1100], ['静置 2.3 秒', '0', 1200], ['静置 5 秒', '0', 2700],
    ['流光边（光标在输入框边）', 'POINTER', 400], ['试管液面', chip('ctx'), 900], ['水晶滑块', `${esc}; __mock.openModelMenu()`, 1200],
    ['点击水波', "__mock.closeModelMenu(); __orcaPrismDebug.injectRippleAt(560, 260)", 450], ['水波扩散', '0', 900],
    ['流式中', '__mock.startStream()', 2600], ['流式中 +1 秒', '0', 1000], ['流式结束过渡', '__mock.stopStream()', 700],
  ],
};

async function capture(root, set, look) {
  const session = await launch({ width: 1100, height: 720, dpr: set === 'static' ? 1.5 : 1 });
  const { client, evaluate } = session;
  const errors = [];
  client.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description || p.exceptionDetails?.text));
  try {
    await openMock(session, { turns: 24, preload: CLOCK });
    await client.send('Runtime.enable');
    await client.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await evaluate(await buildBundle(root, look ? { ...OWNER_CONFIG, look } : OWNER_CONFIG, EPOCH));
    await evaluate("document.head.append(Object.assign(document.createElement('style'), { textContent: '[data-op-look-row],[data-op-lang-row]{display:none!important}' })); 0"); // 设置面板里 2.11 和之后新加的两行，不参与比较
    if (set === 'static') await evaluate(`window.__noPaint = true; document.head.append(Object.assign(document.createElement('style'), { textContent: ${JSON.stringify(HIDE_MOTION)} })); 0`);
    await evaluate('__run(11000)');
    const shots = [], t0 = Date.now();
    for (const [name, act, ms] of SHOTS[set].filter(([n]) => !only || only.includes(n))) {
      if (act === 'POINTER') {
        const r = await evaluate("(() => { const r = [...document.querySelectorAll('.native-chat-composer-card')].find((e) => e.offsetParent).getBoundingClientRect(); return [r.left + 180, r.top + 6]; })()");
        for (const d of [30, 12, 0]) await client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r[0] + d, y: r[1] });
      } else await evaluate(`${act}; 0`);
      await evaluate(`__run(${ms})`);
      // 刚换上的节点要过一帧才有动画，定两次，免得呼吸的字停在不同明暗上
      for (let i = 0; i < 2; i += 1) { await evaluate('__pinCss(0.37)'); await sleep(120); }
      if (process.argv.includes('--verbose')) console.error(set, name, Date.now() - t0);
      shots.push([name, (await client.send('Page.captureScreenshot', { format: 'png' }, 60_000)).data]);
    }
    return { shots, errors };
  } finally { await session.close(); }
}

const diffPage = `async (a, b) => {
  const load = async (d) => { const i = new Image(); i.src = 'data:image/png;base64,' + d; await i.decode(); const c = new OffscreenCanvas(i.width, i.height), x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(i, 0, 0); return x.getImageData(0, 0, i.width, i.height); };
  const [p, q] = await Promise.all([load(a), load(b)]);
  let n = 0, seen = 0, max = 0, sum = 0, x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
  for (let i = 0; i < p.data.length; i += 4) {
    const d = Math.max(Math.abs(p.data[i] - q.data[i]), Math.abs(p.data[i + 1] - q.data[i + 1]), Math.abs(p.data[i + 2] - q.data[i + 2]));
    if (!d) continue;
    n += 1; sum += d; if (d > max) max = d;
    if (d > 8) seen += 1;
    const x = (i / 4) % p.width, y = Math.floor(i / 4 / p.width);
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  const total = p.width * p.height;
  return { 不同像素: n, '明显不同(>8/255)': seen, 最大差: max, 平均差: +(sum / total).toFixed(4), 区域: n ? [x0, y0, x1, y1].join(',') : '' };
}`;

let bad = false;
for (const set of sets) {
  const [before, after] = await Promise.all(roots.map((r) => capture(r, set, arg('look', 'classic'))));
  const viewer = await launch();
  const table = {};
  for (let i = 0; i < before.shots.length; i += 1) {
    const [name, a] = before.shots[i], b = after.shots[i][1];
    table[name] = await viewer.evaluate(`(${diffPage})(${JSON.stringify(a)}, ${JSON.stringify(b)})`);
    if (set === 'static' && table[name].不同像素) bad = true;
    if (set === 'motion' && i) table[name]['旧版自身相邻关键帧平均差'] = (await viewer.evaluate(`(${diffPage})(${JSON.stringify(before.shots[i - 1][1])}, ${JSON.stringify(a)})`)).平均差;
    if (keep) { fs.mkdirSync(keep, { recursive: true }); fs.writeFileSync(path.join(keep, `${set}-${i}-old.png`), Buffer.from(a, 'base64')); fs.writeFileSync(path.join(keep, `${set}-${i}-new.png`), Buffer.from(b, 'base64')); }
  }
  await viewer.close();
  console.log(set === 'static' ? '静止画面（应全部为 0）' : '动画关键帧');
  console.table(table);
  for (const e of after.errors) { console.log('页面异常：' + e); bad = true; }
}
process.exitCode = bad ? 1 : 0;
