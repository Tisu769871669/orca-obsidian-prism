// Prism 运行开销测量（仿 Orca 页面 + CDP 采样）
// 用法：node tests/perf/measure.mjs [--root <插件目录>] [--scenes idle,blur,hidden,scroll,stream,streamblur] [--control] [--seconds 12] [--jobs 2] [--detail] [--out 文件]
//   --control   不注入 Prism，量页面自己的底噪
//   --detail    打印 Prism 内部最耗时的函数
import fs from 'node:fs';
import path from 'node:path';
import { buildBundle, DEFAULT_ROOT, GL_COUNT_PRELOAD, launch, openMock, OWNER_CONFIG, sleep } from './browser.mjs';

const arg = (name, fallback) => { const i = process.argv.indexOf('--' + name); return i < 0 ? fallback : process.argv[i + 1]; };
const has = (name) => process.argv.includes('--' + name);
const root = path.resolve(arg('root', DEFAULT_ROOT));
const seconds = Number(arg('seconds', 12));
const jobs = Math.max(1, Number(arg('jobs', 2)));
const scenes = arg('scenes', 'idle,blur,hidden,scroll,stream,streamblur').split(',');
const PRISM_URL = 'orca-prism-injected.js';

const SCENES = {
  idle: { focus: true },
  blur: { focus: false },
  hidden: { focus: false, hidden: true },
  scroll: { focus: true, start: '__mock.startScroll()', stop: '__mock.stopScroll()' },
  stream: { focus: true, start: '__mock.startStream()', stop: '__mock.stopStream()' },
  streamdom: { focus: true, start: '__mock.startStream({ protocol: false })', stop: '__mock.stopStream()' },
  streamblur: { focus: false, start: '__mock.startStream()', stop: '__mock.stopStream()' },
};

function summarizeProfile(profile) {
  const nodes = new Map(profile.nodes.map((n) => [n.id, n]));
  const parent = new Map();
  for (const n of profile.nodes) for (const c of n.children || []) parent.set(c, n.id);
  const info = new Map();
  const look = (id) => {
    if (info.has(id)) return info.get(id);
    const n = nodes.get(id), up = parent.has(id) ? look(parent.get(id)) : { prism: false, js: false, names: [] };
    const mine = n.callFrame.url === PRISM_URL;
    const r = { prism: up.prism || mine, js: up.js || Boolean(n.callFrame.url), names: mine ? [...up.names, (n.callFrame.functionName || '(匿名)') + ':' + (n.callFrame.lineNumber + 1)] : up.names };
    info.set(id, r);
    return r;
  };
  let prismUs = 0, jsUs = 0;
  const byFn = new Map();
  profile.samples.forEach((id, i) => {
    const us = profile.timeDeltas[i] || 0, r = look(id);
    if (r.js) jsUs += us;
    if (!r.prism) return;
    prismUs += us;
    for (const name of new Set(r.names)) byFn.set(name, (byFn.get(name) || 0) + us);
  });
  return { share: jsUs ? prismUs / jsUs : 0, top: [...byFn].sort((a, b) => b[1] - a[1]).slice(0, 28).map(([n, us]) => `${(us / 1000).toFixed(1).padStart(8)} ms  ${n}`) };
}

function summarizeTrace(events) {
  const mains = new Map();
  for (const e of events) if (e.name === 'thread_name' && e.args?.name === 'CrRendererMain') mains.set(e.pid + ':' + e.tid, 0);
  for (const e of events) { const k = e.pid + ':' + e.tid; if (mains.has(k)) mains.set(k, mains.get(k) + 1); }
  const main = [...mains].sort((a, b) => b[1] - a[1])[0]?.[0];
  const out = { layouts: 0, styles: 0, forcedLayouts: 0, forcedStyles: 0, paints: 0, rafCallbacks: 0, timers: 0, mainFrames: 0, composites: 0, longTasks: 0, maxTaskMs: 0 };
  const byPrism = (e) => { const st = e.args?.beginData?.stackTrace || e.args?.data?.stackTrace; return Array.isArray(st) && st.some((f) => f.url === PRISM_URL); };
  for (const e of events) {
    if (e.name === 'Display::DrawAndSwap') out.composites += 1;
    if (e.pid + ':' + e.tid !== main) continue;
    if (e.ph !== 'X' && e.ph !== 'B' && e.ph !== 'I' && e.ph !== 'i') continue;
    if (e.name === 'Layout') { out.layouts += 1; if (byPrism(e)) out.forcedLayouts += 1; }
    else if (e.name === 'UpdateLayoutTree') { out.styles += 1; if (byPrism(e)) out.forcedStyles += 1; }
    else if (e.name === 'Paint') out.paints += 1;
    else if (e.name === 'FireAnimationFrame') out.rafCallbacks += 1;
    else if (e.name === 'TimerFire') out.timers += 1;
    else if (e.name === 'Commit') out.mainFrames += 1;
    else if (e.name === 'RunTask' && e.dur) { const ms = e.dur / 1000; if (ms > 50) out.longTasks += 1; if (ms > out.maxTaskMs) out.maxTaskMs = +ms.toFixed(1); }
  }
  return out;
}

async function run(name, cpus) {
  const scene = SCENES[name];
  const session = await launch({ cpus, chromeArgs: ['--disable-gpu-compositing'] });
  const { client, browser, evaluate } = session;
  try {
    await openMock(session, { preload: GL_COUNT_PRELOAD });
    await client.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    if (!has('control')) await evaluate(await buildBundle(root, { ...OWNER_CONFIG, ...(arg('look', '') ? { look: arg('look', '') } : {}) }));
    await sleep(2500);
    if (!scene.focus) await client.send('Emulation.setFocusEmulationEnabled', { enabled: false });
    if (scene.hidden) await browser.send('Target.createTarget', { url: 'about:blank' });
    await sleep(8500); // 注入时的水波约 9 秒散尽，之后才是稳定状态
    const state = await evaluate('({ focus: document.hasFocus(), hidden: document.hidden })');
    if (scene.start) await evaluate(scene.start);
    await sleep(900);

    const cpu = async () => {
      const { processInfo } = await browser.send('SystemInfo.getProcessInfo');
      const sum = (t) => processInfo.filter((p) => p.type === t).reduce((n, p) => n + p.cpuTime, 0);
      return { renderer: sum('renderer'), gpu: sum('GPU') };
    };
    const metrics = async () => Object.fromEntries((await client.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
    await client.send('Performance.enable', { timeDomain: 'threadTicks' });
    await client.send('Profiler.enable');
    await client.send('Profiler.setSamplingInterval', { interval: 250 });
    // 先量 CPU（不开追踪），再抓轨迹：追踪会给每次定时器 / rAF 采调用栈，放在一起会把脚本时间抬高
    const half = (seconds * 1000) / 2;
    await client.send('Profiler.start');
    const [m0, c0, g0, t0] = [await metrics(), await cpu(), await evaluate('({ ...__gl })'), performance.now()];
    await sleep(half);
    const [m1, c1, g1, t1] = [await metrics(), await cpu(), await evaluate('({ ...__gl })'), performance.now()];
    const { profile } = await client.send('Profiler.stop', {}, 60_000);
    const events = [];
    client.on('Tracing.dataCollected', (p) => { for (const e of p.value) events.push(e); });
    const done = new Promise((resolve) => client.on('Tracing.tracingComplete', resolve));
    await client.send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { includedCategories: ['toplevel', 'devtools.timeline', 'devtools.timeline.frame', 'disabled-by-default-devtools.timeline', 'disabled-by-default-devtools.timeline.stack', 'viz', '__metadata'] } });
    const t2 = performance.now();
    await sleep(half);
    const t3 = performance.now();
    await client.send('Tracing.end');
    await done;
    const debug = has('control') ? null : await evaluate('(() => { const s = __orcaPrismDebug.getState(); return { speed: s.views?.speed?.chip, pool: s.vial.activePoolId, optics: s.optics }; })()');
    if (scene.stop) await evaluate(scene.stop);
    const per = 1 / ((t1 - t0) / 1000);
    const prof = summarizeProfile(profile), tr = summarizeTrace(events);
    // 脚本时间取主线程 CPU 时间，按采样占比归到 Prism，避免机器上别的进程抢占造成虚高
    const scriptMs = (m1.ScriptDuration - m0.ScriptDuration) * 1000;
    const rate = (v, d = 1) => +(v * per).toFixed(d), trate = (v) => +(v / ((t3 - t2) / 1000)).toFixed(1);
    return {
      scene: name, state, prismMsPerSec: rate(prof.share * scriptMs, 2), scriptMsPerSec: rate(scriptMs), taskMsPerSec: rate((m1.TaskDuration - m0.TaskDuration) * 1000),
      layoutPerSec: rate(m1.LayoutCount - m0.LayoutCount), stylePerSec: rate(m1.RecalcStyleCount - m0.RecalcStyleCount),
      forcedLayoutPerSec: trate(tr.forcedLayouts), forcedStylePerSec: trate(tr.forcedStyles), paintPerSec: trate(tr.paints), rafPerSec: trate(tr.rafCallbacks), timerPerSec: trate(tr.timers), framePerSec: trate(tr.mainFrames), compositePerSec: trate(tr.composites), glDrawPerSec: rate(g1.draws - g0.draws), canvas2dPerSec: rate(g1.canvas2d - g0.canvas2d),
      longTasks: tr.longTasks, maxTaskMs: tr.maxTaskMs, rendererCpuPct: rate((c1.renderer - c0.renderer) * 100), gpuCpuPct: rate((c1.gpu - c0.gpu) * 100), heapMb: +(m1.JSHeapUsedSize / 1048576).toFixed(1), debug, top: prof.top,
    };
  } finally { await session.close(); }
}

const queue = scenes.slice(), results = {};
const cpuSets = (process.env.PRISM_PERF_CPUS || '').split('/');
await Promise.all(Array.from({ length: jobs }, async (_, i) => {
  for (let name; (name = queue.shift()); ) {
    try { results[name] = await run(name, cpuSets[i] || ''); } catch (err) { results[name] = { scene: name, error: err.message }; }
  }
}));
const list = scenes.map((s) => results[s]);
const cols = ['prismMsPerSec', 'scriptMsPerSec', 'taskMsPerSec', 'layoutPerSec', 'forcedLayoutPerSec', 'forcedStylePerSec', 'paintPerSec', 'rafPerSec', 'timerPerSec', 'framePerSec', 'compositePerSec', 'glDrawPerSec', 'canvas2dPerSec', 'longTasks', 'maxTaskMs', 'rendererCpuPct', 'gpuCpuPct', 'heapMb'];
console.log((has('control') ? '对照（不注入）' : root) + `  每场景 ${seconds}s`);
console.table(Object.fromEntries(list.map((r) => [r.scene, r.error ? { error: r.error } : Object.fromEntries(cols.map((c) => [c, r[c]]))])));
for (const r of list) {
  if (r.error) continue;
  console.log(r.scene, JSON.stringify(r.state), JSON.stringify(r.debug));
  if (has('detail')) console.log(r.top.join('\n'));
}
const out = arg('out', '');
if (out) fs.writeFileSync(out, JSON.stringify(list, null, 2));
if (list.some((r) => r.error)) process.exitCode = 1;
