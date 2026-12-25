// 行为对照：同一套操作量「状态变化到界面更新」的延迟，并检查关键状态是否正确
// 用法：node tests/perf/behavior.mjs [--root <插件目录>] [--part react|life|guard]；和旧版各跑一次即可对比
//   react 切换 / 换模型 / 换主题 / 弹窗的反应；life 流式、失焦、隐藏、累积与卸载。guard 复查发现过的问题。各段互不依赖，可同时跑
import fs from 'node:fs';
import path from 'node:path';
import { buildBundle, DEFAULT_ROOT, GL_COUNT_PRELOAD, launch, openMock, OWNER_CONFIG, sleep } from './browser.mjs';

const i = process.argv.indexOf('--root');
const pi = process.argv.indexOf('--part');
const part = pi < 0 ? 'all' : process.argv[pi + 1];
const li = process.argv.indexOf('--look');
const look = li < 0 ? '' : process.argv[li + 1]; // classic | horizon，不写就是默认的晨线
const root = path.resolve(i < 0 ? DEFAULT_ROOT : process.argv[i + 1]);
const session = await launch({ chromeArgs: ['--disable-gpu-compositing'] });
const { client, browser, evaluate } = session;
const rows = {}, fails = [];
const focus = (enabled) => client.send('Emulation.setFocusEmulationEnabled', { enabled });
const check = (name, ok, detail = '') => { if (!ok) fails.push(name + (detail ? '：' + detail : '')); };
/** 执行 act 后每 4ms 看一次 cond，返回耗时；超时记 -1 */
const until = (act, cond, timeout = 9000) => evaluate(`new Promise((res) => { const t = performance.now(); ${act}; const f = () => { let ok = false; try { ok = ${cond}; } catch {} if (ok) return res(Math.round(performance.now() - t)); if (performance.now() - t > ${timeout}) return res(-1); setTimeout(f, 4); }; f(); })`);
const measure = async (name, steps, gap = 730) => {
  const got = [];
  for (const [act, cond] of steps) { got.push(await until(act, cond)); await sleep(gap); }
  rows[name] = { '平均 ms': Math.round(got.reduce((a, b) => a + b, 0) / got.length), '最慢 ms': Math.max(...got), 次数: got.length };
  check(name, !got.includes(-1), '超时未更新 ' + got.join(','));
};
const classic = look === 'classic' || !fs.existsSync(path.join(root, 'src', 'horizon-bridge.js')); // 旧版没有晨线
const strip = (sel) => `[...document.querySelectorAll('.op-telemetry-strip ${sel}')].find((e) => e.offsetParent)`;
const pool = (id) => `${strip('.op-tele-quota')}.dataset.pool === '${id}'`;
const theme = (v) => `document.documentElement.getAttribute('data-ag-cs-theme') === '${v}'`;
const pct = (v) => (classic ? `${strip('.op-ctx-pct')}.textContent === '${v}%'` : `${strip('.op-ctx-trigger b')}.textContent === '${v}%'`);
const level = (v, i) => (classic ? `document.querySelector('[data-orca-prism-effort-slot] .op-effort-chip[data-val=${v}]').dataset.active === '1'` : `document.querySelector('[data-orca-prism-effort-slot] .hz-tube').getAttribute('aria-valuenow') === '${i}'`);
// 晨线把光晕换成静图：显卡一次都不该画
const drew = (n, min) => (classic ? n >= min : n === 0);
const debug = (expr) => evaluate(`(() => { const s = __orcaPrismDebug.getState(); return ${expr}; })()`);

try {
  await openMock(session, { preload: GL_COUNT_PRELOAD, turns: 60 });
  await focus(true);
  await evaluate(await buildBundle(root, { ...OWNER_CONFIG, surfacePreset: 'auto', ...(look ? { look } : {}) }));
  await sleep(10_500);

  if (part === 'react' || part === 'all') {
  await measure('切换会话 → 底栏额度池', [['__mock.switchTo(1)', pool('codex')], ['__mock.switchTo(0)', pool('cc-pro')], ['__mock.switchTo(1)', pool('codex')], ['__mock.switchTo(0)', pool('cc-pro')]], 910);
  await measure('换模型 → 底栏额度池', [["__mock.setModel('gpt-6-codex')", pool('codex')], ["__mock.setModel('claude-opus-5-6')", pool('cc-pro')], ["__mock.setModel('gpt-6-codex')", pool('codex')], ["__mock.setModel('claude-opus-5-6')", pool('cc-pro')]], 870);
  await measure('换模型 → 模型按钮徽标', [["__mock.setModel('gpt-6-codex')", "__mock.sessions[0].btn.querySelector('.op-official-glyph-wrap').dataset.brand === 'openai'"], ["__mock.setModel('claude-opus-5-6')", "__mock.sessions[0].btn.querySelector('.op-official-glyph-wrap').dataset.brand === 'claude'"]], 890);
  await measure('换主题 → 皮肤明暗', [['__mock.setTheme(false)', theme('light')], ['__mock.setTheme(true)', theme('dark')], ['__mock.setTheme(false)', theme('light')], ['__mock.setTheme(true)', theme('dark')]], 850);
  await measure('只改内部状态 → 上下文环', [['__mock.setContextSilently(500000)', pct(50)], ['__mock.setContextSilently(610000)', pct(61)], ['__mock.setContextSilently(236000)', pct(24)]], 790);
  await measure('只改内部状态 → 额度', [['__mock.setUsageSilently(77)', strip('.op-tele-quota') + ".textContent.includes('23%')"], ['__mock.setUsageSilently(38)', strip('.op-tele-quota') + ".textContent.includes('62%')"]], 790);
  await measure('打开模型菜单 → 水晶滑块', [['__mock.openModelMenu()', "document.querySelector('[data-orca-prism-effort-slot] :is(.ces-track, .hz-tube)')"], ['__mock.closeModelMenu()', '!document.documentElement.hasAttribute("data-orca-prism-popup-open")'], ['__mock.openModelMenu()', "document.querySelector('[data-orca-prism-effort-slot] :is(.ces-track, .hz-tube)')"]], 900);
  // 滑块跟随外部改动的推理强度
  await measure('菜单开着换强度 → 滑块档位', [["__mock.setEffort('low')", level('low', 0)], ["__mock.setEffort('high')", level('high', 2)]], 700);
  await evaluate('__mock.closeModelMenu()');
  await measure('新思考块 → 光学竖线', [["window.__m = document.createElement('div'); __m.innerHTML = '<button aria-expanded=false>已思考 3 秒</button>'; __mock.sessions[0].list.append(__m)", "__m.firstChild.dataset.orcaPrismThought === '1'"], ["__m.firstChild.setAttribute('aria-expanded', 'true'); __m.append(document.createElement('p'))", "__m.lastChild.dataset.orcaPrismThoughtBody === '1'"]], 700);

  // 弹窗：锚点上方，滚动和缩放后仍贴着胶囊，不跑到左上角
  await evaluate("document.querySelector('.op-tele-chip[data-tele-chip=quota]').click()");
  await sleep(500);
  const gapToChip = () => evaluate("(() => { const p = document.querySelector('#orca-prism-vial-popover[data-open=\"1\"]').getBoundingClientRect(), c = [...document.querySelectorAll('.op-tele-quota')].find((e) => e.offsetParent).getBoundingClientRect(); return [Math.round(c.top - p.bottom), Math.round(p.left)]; })()");
  const [g0, l0] = await gapToChip();
  check('试管弹窗位置', g0 >= 0 && g0 < 30 && l0 > 100, `间距 ${g0} 左 ${l0}`);
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 700, deviceScaleFactor: 1, mobile: false });
  await sleep(300);
  const [g1, l1] = await gapToChip();
  check('缩放后弹窗位置', g1 >= 0 && g1 < 30 && l1 > 60, `间距 ${g1} 左 ${l1}`);
  await client.send('Emulation.clearDeviceMetricsOverride');
  await evaluate("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
  await sleep(1500);

  }
  if (part === 'life' || part === 'all') {
  // 流式：速率出现、结束后收尾
  for (const [name, opt] of [['协议流', '{}'], ['仅 DOM', '{ protocol: false }']]) {
    const start = await until(`__mock.startStream(${opt})`, strip('.op-tele-speed') + ".dataset.state === 'live'", 12000);
    await sleep(3000);
    const live = await debug('({ tps: s.streamTelemetry.tps, src: s.streamTelemetry.speedSource, phase: s.optics.auraPhase, pool: s.vial.activePoolId })');
    const stop = await until('__mock.stopStream()', strip('.op-tele-speed') + ".dataset.state !== 'live' && " + strip('.op-tele-speed') + ".dataset.state !== 'pending'");
    rows[`流式（${name}）出现速率`] = { '平均 ms': start, '最慢 ms': start, 次数: 1 };
    rows[`流式（${name}）结束收尾`] = { '平均 ms': stop, '最慢 ms': stop, 次数: 1 };
    check(`流式（${name}）`, start > 0 && (stop >= 0 || name === '仅 DOM') && live.tps > 45 && live.tps < 110 && (!classic || live.phase === 'running') && live.pool === 'cc-pro', JSON.stringify({ start, stop, ...live }));
    await sleep(1800);
    if (stop < 0) {
      // 已知问题（v2.9.0 就有）：没有协议流、且正文停住后才结束时，DOM 兜底会把自己算出的「生成中」当成仍在运行
      console.log('已知问题：仅靠 DOM 计量时「生成中」没有收尾');
      await evaluate('__mock.startStream()');
      await sleep(800);
      await evaluate('__mock.stopStream(); __orcaPrismDebug.resetTestStreamSession()');
      await sleep(1800);
      continue;
    }
    if (classic) check(`流式（${name}）结束后光晕`, ['idle', 'complete'].includes(await debug('s.optics.auraPhase')), await debug('s.optics.auraPhase'));
  }

  // 失焦期间的变化，回到窗口立即可见；失焦期间流式结束也不会卡在「生成中」
  await focus(false);
  await evaluate('__mock.startStream({ protocol: false })');
  await sleep(3500);
  await evaluate('__mock.stopStream()');
  await sleep(6000);
  check('失焦期间流式结束', !['live', 'pending'].includes(await evaluate(strip('.op-tele-speed') + '.dataset.state')), await evaluate(strip('.op-tele-speed') + '.outerHTML'));
  await evaluate('__mock.setContextSilently(870000)');
  await focus(true);
  await measure('回到窗口 → 状态补齐', [['0', pct(87)]], 0);
  const draws = await evaluate('__gl.draws');
  await sleep(1000);
  check('回到窗口后动画恢复', drew((await evaluate('__gl.draws')) - draws, 15), String((await evaluate('__gl.draws')) - draws));

  // 隐藏后再显示（焦点仿真会让页面一直算可见，先关掉）
  await focus(false);
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank' });
  await sleep(700);
  const hiddenDraws = await evaluate('__gl.draws');
  await evaluate("__mock.setModel('gpt-6-codex')");
  await sleep(1500);
  check('隐藏时不绘制', (await evaluate('__gl.draws')) === hiddenDraws && (await evaluate('document.hidden')));
  await browser.send('Target.closeTarget', { targetId });
  await focus(true);
  await measure('恢复可见 → 状态补齐', [['0', pool('codex')]], 0);
  await evaluate("__mock.setModel('claude-opus-5-6')");
  await sleep(2500);

  // 静止时不写 DOM（宠物自身的逐帧动画除外）
  const writes = await evaluate(`new Promise((res) => { const seen = {}; let n = 0; const mo = new MutationObserver((rs) => { for (const r of rs) { const el = r.target.nodeType === 1 ? r.target : r.target.parentElement; if (el?.closest('#orca-prism-mascot-stage')) continue; n += 1; const k = (el?.id || el?.className || el?.tagName) + ' ' + (r.attributeName || r.type); seen[k] = (seen[k] || 0) + 1; } }); mo.observe(document, { subtree: true, childList: true, attributes: true, characterData: true }); setTimeout(() => { mo.disconnect(); res([n, seen]); }, 7000); })`);
  rows['静止 7 秒内写 DOM 次数'] = { '平均 ms': '', '最慢 ms': '', 次数: writes[0] };
  if (process.argv.includes('--detail')) console.log(writes[1]);

  // 反复切换会话并重建输入区，看订阅与节点是否累积
  await client.send('HeapProfiler.enable');
  const heap = async () => { await client.send('HeapProfiler.collectGarbage'); const c = await client.send('Memory.getDOMCounters'); return { ...c, mb: +((await client.send('Runtime.getHeapUsage')).usedSize / 1048576).toFixed(2), subs: await evaluate('__mock.subCount()') }; };
  const h0 = await heap();
  await evaluate("(async () => { for (let k = 0; k < 40; k += 1) { __mock.switchTo(k % 2); __mock.remountComposer(); await new Promise((r) => setTimeout(r, 130)); } __mock.switchTo(0); })()");
  await sleep(2500);
  const h1 = await heap();
  rows['切换并重建输入区 40 次后多出的 DOM 节点'] = { '平均 ms': '', '最慢 ms': '', 次数: h1.nodes - h0.nodes };
  rows['切换并重建输入区 40 次后多出的监听'] = { '平均 ms': '', '最慢 ms': '', 次数: h1.jsEventListeners - h0.jsEventListeners };
  check('订阅数不累积', h1.subs.session <= 1 && h1.subs.status <= 1, JSON.stringify(h1.subs));
  }
  if (part === 'guard') {
    const bar = strip('.op-tele-quota');
    // 少见变化也要及时反映
    await measure('底栏被外部移除 → 补回', [["document.querySelectorAll('.op-telemetry-strip').forEach((e) => e.remove())", `Boolean(${bar})`]], 800);
    await measure('只改样式表底色 → 皮肤明暗', [["document.head.append(Object.assign(document.createElement('style'), { id: 'bg', textContent: 'html:root{--background:#fff!important}' }))", theme('light')], ["document.getElementById('bg').remove()", theme('dark')]], 800);
    await evaluate("document.querySelector('[data-usage-trigger]').removeAttribute('data-usage-trigger')");
    await sleep(1500);
    await measure('用量按钮只有 aria-label → 额度', [['__mock.setUsageSilently(77)', bar + ".textContent.includes('23%')"], ['__mock.setUsageSilently(38)', bar + ".textContent.includes('62%')"]], 800);
    // 焦点进了页内 iframe：用户仍在 Orca 里，不降频
    await evaluate("(() => { const f = document.createElement('iframe'); f.id = 'fr'; f.srcdoc = '<input autofocus>'; f.style.cssText = 'position:fixed;left:0;bottom:0;width:80px;height:40px'; document.body.append(f); f.onload = () => f.contentDocument.querySelector('input').focus(); })()");
    await sleep(1500);
    check('焦点在 iframe 内', await evaluate("document.activeElement.id === 'fr' && document.hasFocus()"));
    await measure('焦点在 iframe → 换模型刷新额度池', [["__mock.setModel('gpt-6-codex')", pool('codex')], ["__mock.setModel('claude-opus-5-6')", pool('cc-pro')]], 900);
    check('焦点在 iframe 不降频', rows['焦点在 iframe → 换模型刷新额度池']['最慢 ms'] < 700);
    await evaluate('__mock.startStream()');
    const feather = await evaluate("(async () => { let m = 0; for (let k = 0; k < 60; k += 1) { await new Promise((r) => setTimeout(r, 30)); let n = 0; for (const [name, h] of CSS.highlights) if (name.startsWith('ag-stream')) n += h.size; m = Math.max(m, n); } return m; })()");
    await evaluate('__mock.stopStream(); __mock.openModelMenu()');
    check('焦点在 iframe 时仍有文字羽化', feather > 0, String(feather));
    await sleep(1200);
    // 切到别的程序再直接回到 iframe：主窗口没有 focus 事件，水晶条也要停下并恢复
    const crystal = async () => { const n0 = await evaluate('__gl.draws'); await sleep(1000); return (await evaluate('__gl.draws')) - n0; };
    await focus(false);
    await sleep(3200);
    const away = await crystal();
    await focus(true);
    await sleep(3000);
    const back = await crystal();
    rows['iframe：离开 / 回来后每秒绘制'] = { '平均 ms': away, '最慢 ms': back, 次数: 1 };
    check('iframe 离开停、回来恢复', away === 0 && drew(back, 11), `${away} / ${back}`);
    await evaluate('__mock.closeModelMenu()');
    await evaluate("document.getElementById('fr').remove(); window.focus(); window.dispatchEvent(new Event('focus'))");
    // 反复在「等待排版」的瞬间切焦点，同步循环仍只有一条（数底栏取数的频率）
    await evaluate(`${strip('.op-tele-speed')}.click()`); // 弹窗开着时每拍都完整同步
    await evaluate("(() => { const o = window.requestAnimationFrame; let n = 0; window.requestAnimationFrame = (f) => { const id = o.call(window, f); if (n < 4 && /afterPaint/.test(new Error().stack)) { n += 1; queueMicrotask(() => window.dispatchEvent(new Event('focus'))); } if (n >= 4) window.requestAnimationFrame = o; return id; }; })()");
    await sleep(4500);
    await evaluate("(() => { const o = getComputedStyle, n = (window.__themeReads = { n: 0 }); const g = CSSStyleDeclaration.prototype.getPropertyValue; CSSStyleDeclaration.prototype.getPropertyValue = function (k) { if (k === '--primary') n.n += 1; return g.call(this, k); }; })()");
    await sleep(6500);
    const loops = (await evaluate('__themeReads.n')) / 6.5;
    rows['弹窗开着时每秒完整同步次数'] = { '平均 ms': '', '最慢 ms': '', 次数: +loops.toFixed(2) };
    check('同步循环只有一条', loops < 2.1, loops.toFixed(2));
    await evaluate("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
    await sleep(1500);
    // 失焦 + 仅 DOM 计量：速率不偏高（测试页真值约 64 tok/s）
    await focus(false);
    await sleep(800);
    await evaluate("__orcaPrismDebug.resetTestStreamSession(); __mock.startStream({ protocol: false })");
    await sleep(3200);
    const tps = await debug('s.streamTelemetry.tps');
    rows['失焦仅 DOM 计量的速率（真值约 64）'] = { '平均 ms': '', '最慢 ms': '', 次数: tps };
    check('失焦速率', tps > 58 && tps < 71, String(tps));
    await evaluate('__mock.stopStream()');
    await focus(true);
    // 不重载页面反复重新注入（升级时发生），内存不累积
    await client.send('HeapProfiler.enable');
    const bundle = await buildBundle(root);
    const mb = async () => { await sleep(1200); for (let k = 0; k < 3; k += 1) await client.send('HeapProfiler.collectGarbage'); return (await client.send('Runtime.getHeapUsage')).usedSize / 1048576; };
    const reinject = async () => { for (let k = 0; k < 3; k += 1) { await evaluate(bundle); await sleep(900); } };
    await reinject();
    const m0 = await mb();
    await reinject();
    const grow = (await mb()) - m0;
    rows['重新注入 3 次多占内存 MB'] = { '平均 ms': '', '最慢 ms': '', 次数: +grow.toFixed(1) };
    check('重新注入不泄漏', grow < 3, grow.toFixed(1) + ' MB');
  }
  check('没有改写用户的设置', (await evaluate('__mock.calls.save')) === 0);
  await evaluate('__orcaPrismTeardown()');
  await sleep(300);
  check('卸载零残留', (await evaluate("document.querySelectorAll('[data-orca-prism-ignore], .op-telemetry-strip, #orca-prism-aura-layer, .op-official-glyph-wrap').length")) === 0);
} finally { await session.close(); }
console.log(root);
console.table(rows);
console.log(fails.length ? '未通过：\n  ' + fails.join('\n  ') : '状态检查全部通过');
process.exitCode = fails.length ? 1 : 0;
