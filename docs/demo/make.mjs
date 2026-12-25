// 重拍 README 用的图：真的 src/ 代码 + 编出来的对话和额度。不连真实 Orca，不读 user-config.state.json
// 用法：node docs/demo/make.mjs shots <输出目录> [名字,名字]   截图，存成 PNG
//       node docs/demo/make.mjs film <帧目录> [起-止]          动图的每一帧，可以分段并行跑；film-en 是英文界面
// 需要 Playwright 的 Chromium，或用 PRISM_CHROMIUM 指定。拼图命令写在 docs/demo/README.md
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildBundle, DEFAULT_ROOT, launch, openMock } from '../../orca-obsidian-prism/tests/perf/browser.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const [mode, out, pick = ''] = process.argv.slice(2);
if (!out || !['shots', 'film', 'film-en'].includes(mode)) { console.error('用法见文件开头'); process.exit(1); }
fs.mkdirSync(out, { recursive: true });
const EPOCH = Date.parse('2026-06-15T21:00:00+08:00');
// 新装的人第一次看到的设置：直接读模板，不读任何人的偏好
const TEMPLATE = JSON.parse(fs.readFileSync(path.join(DEFAULT_ROOT, 'config.json'), 'utf8'));
const css = fs.readFileSync(path.join(here, 'demo.css'), 'utf8').replace('GEIST_URL', pathToFileURL(path.join(here, '../../design/assets/Geist-Variable.woff2')).href);
const js = fs.readFileSync(path.join(here, 'demo.js'), 'utf8');

// 时间由脚本一格一格推（定时器、rAF、过渡和动画一起），机器再慢也不掉帧，看到的就是真实速度
const CLOCK = `(() => {
  const raf = requestAnimationFrame.bind(window), later = setTimeout.bind(window), D = Date;
  let now = 1000, seq = 1, rafs = new Map(); const timers = new Map(), seen = new WeakSet();
  performance.now = () => now;
  window.Date = class extends D { constructor(...a) { if (a.length) super(...a); else super(${EPOCH} + now); } static now() { return Math.floor(${EPOCH} + now); } };
  window.requestAnimationFrame = (f) => { rafs.set(++seq, f); return seq; };
  window.cancelAnimationFrame = (id) => rafs.delete(id);
  const add = (f, ms, every) => { timers.set(++seq, { f, at: now + Math.max(1, Number(ms) || 0), every }); return seq; };
  window.setTimeout = (f, ms, ...a) => add(() => f(...a), ms, 0);
  window.setInterval = (f, ms, ...a) => add(() => f(...a), ms, Math.max(1, Number(ms) || 1));
  window.clearTimeout = window.clearInterval = (id) => timers.delete(id);
  for (const C of [WebGL2RenderingContext, WebGLRenderingContext]) for (const m of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) { const draw = C.prototype[m]; if (draw) C.prototype[m] = function (...a) { if (window.__paint) return draw.apply(this, a); }; } // 没有显卡时着色器很慢，只在取图前画
  const paint = () => new Promise((r) => raf(() => later(r, 0)));
  window.__step = async (dt) => {
    const end = now + dt;
    for (;;) {
      let id = 0, due = null;
      for (const [k, t] of timers) if (t.at <= end && (!due || t.at < due.at)) { id = k; due = t; }
      if (!due) break;
      now = Math.max(now, due.at);
      if (due.every) due.at += due.every; else timers.delete(id);
      try { due.f(); } catch (e) { console.error(e); }
      await null;
    }
    now = end;
    const batch = rafs; rafs = new Map();
    for (const f of batch.values()) try { f(now); } catch (e) { console.error(e); }
    for (const a of document.getAnimations()) {
      if (!seen.has(a)) { seen.add(a); a.pause(); a.currentTime = 0; }
      const stop = a.effect.getComputedTiming().endTime, t = a.currentTime + dt;
      if (stop !== Infinity && t >= stop) a.finish(); else a.currentTime = t;
    }
    await paint();
  };
  window.__run = async (ms) => { for (let t = 0; t < ms; t += 50) await window.__step(50); };
})();`;

async function open({ width = 1440, height = 900, dpr = 1, dark = true, panel = false, look = 'horizon', lang = 'zh' } = {}) {
  const s = await launch({ width, height, dpr, chromeArgs: ['--disable-gpu-compositing'] });
  s.client.on('Runtime.exceptionThrown', (p) => console.log('页面出错：' + (p.exceptionDetails?.exception?.description || p.exceptionDetails?.text)));
  await openMock(s, { turns: 1, preload: CLOCK });
  await s.client.send('Runtime.enable');
  await s.client.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile: false });
  await s.client.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await s.evaluate(`document.head.append(Object.assign(document.createElement('style'), { textContent: ${JSON.stringify(css)} })); __mock.setTheme(${dark}); document.getElementById('app').classList.toggle('panel', ${panel}); 0`);
  await s.evaluate(`window.__demoLang = '${lang}'; ` + js + ';0');
  await s.evaluate('document.fonts.ready.then(() => 0)');
  await s.evaluate(await buildBundle(undefined, { ...TEMPLATE, look }, EPOCH));
  await s.evaluate('__run(4000)');
  await s.evaluate('__mock.sessions[0].scroller.scrollTop = 1e9; __run(600)');
  s.shot = async (name, clip) => {
    const { data } = await s.client.send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip: { scale: 1, ...clip } } : {}) }, 60_000);
    fs.writeFileSync(path.join(out, name + '.png'), Buffer.from(data, 'base64'));
  };
  return s;
}

const chip = (k) => `[...document.querySelectorAll('.op-tele-chip[data-tele-chip=${k}]')].find((e) => e.offsetParent).click()`;
const SHOTS = {
  'horizon-dark': [{ dpr: 1.5 }, "__mock.type('顺手把导出进度也显示一下')"],
  'horizon-light': [{ dpr: 1.5, dark: false }, ''],
  'classic-dark': [{ dpr: 1, look: 'classic' }, '__run(400); window.__paint = true'],
  'quota': [{ dpr: 2 }, chip('quota'), { x: 300, y: 290, width: 780, height: 560 }],
  'effort': [{ dpr: 2 }, '__mock.openModelMenu()', { x: 560, y: 290, width: 780, height: 560 }],
  'english': [{ dpr: 1.5, lang: 'en' }, chip('quota')],
  'horizon-dark-en': [{ dpr: 1.5, lang: 'en' }, "__mock.type('Show the export progress too')"],
  'horizon-light-en': [{ dpr: 1.5, dark: false, lang: 'en' }, ''],
  'classic-dark-en': [{ dpr: 1, look: 'classic', lang: 'en' }, '__run(400); window.__paint = true'],
  'quota-en': [{ dpr: 2, lang: 'en' }, chip('quota'), { x: 300, y: 290, width: 780, height: 560 }],
  'effort-en': [{ dpr: 2, lang: 'en' }, '__mock.openModelMenu()', { x: 560, y: 290, width: 780, height: 560 }],
  'panel-en': [{ dpr: 2, lang: 'en' }, "document.getElementById('orca-prism-ctrl-fab').click()", { x: 660, y: 0, width: 780, height: 740 }],
  'side-dark': [{ width: 1440, height: 1067, panel: true }, '', { x: 900, y: 38, width: 540, height: 1003 }],
  'side-light': [{ width: 1440, height: 1067, panel: true, dark: false }, '', { x: 900, y: 38, width: 540, height: 1003 }],
};

if (mode === 'shots') {
  const names = pick ? pick.split(',') : Object.keys(SHOTS);
  for (const name of names) {
    const [opts, act, clip] = SHOTS[name], s = await open(opts);
    try {
      if (act) await s.evaluate(act + '; 0');
      await s.evaluate(`__run(${opts.look === 'classic' ? 300 : 1600})`);
      await s.shot(name, clip);
      console.log(name);
    } finally { await s.close(); }
  }
} else {
  const FPS = 20, STEP = 1000 / FPS, [from, to] = (pick || '0-9999').split('-').map(Number);
  const en = mode === 'film-en';
  const say = en ? { first: 'Show the export progress too', second: 'Let me retry failed images', reply: 'Sure. A small ring next to the title fills as each image is copied, then disappears.\\nIf an image fails, it stops there and turns red. Click it to retry just that one.' }
    : { first: '顺手把导出进度也显示一下', second: '失败的图片能单独重试', reply: '可以。导出时在标题旁边放一个小圆环，跟着图片一张张往前走，走完自己消失。\\n失败的那张会停在原地变红，点一下就重试，不用整篇重来。' };
  const s = await open({ width: 1120, height: 700, lang: en ? 'en' : 'zh' });
  const { client, evaluate } = s;
  const clip = { x: 272, y: 78, width: 848, height: 596 };
  let n = 0, at = [760, 330];
  const mouse = (type, x, y, more = {}) => client.send('Input.dispatchMouseEvent', { type, x, y, ...more });
  const frame = async () => { await evaluate(`__step(${STEP})`); if (n >= from && n < to) await s.shot(String(n).padStart(4, '0'), clip); n += 1; };
  const hold = async (ms) => { for (let i = Math.round(ms / STEP); i > 0; i -= 1) await frame(); };
  const show = () => evaluate(`document.getElementById('ptr').style.transform = 'translate(${at[0] - 2}px,${at[1] - 1}px)'; 0`);
  const move = async (x, y, ms = 300) => {
    const k = Math.max(1, Math.round(ms / STEP)), [a, b] = at;
    for (let i = 1; i <= k; i += 1) { const t = i / k, e = t * t * (3 - 2 * t); at = [a + (x - a) * e, b + (y - b) * e]; await mouse('mouseMoved', ...at); await show(); await frame(); }
  };
  const press = () => mouse('mousePressed', ...at, { button: 'left', clickCount: 1 }), release = () => mouse('mouseReleased', ...at, { button: 'left', clickCount: 1 });
  const mid = (js) => evaluate(`(() => { const r = (${js}).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2, r.left, r.width]; })()`);
  const type = async (text) => { for (const c of text.match(en ? /.{1,3}/gs : /.{1,2}/gs)) { await client.send('Input.insertText', { text: c }); await frame(); } };
  const enter = async () => { await evaluate("document.execCommand('insertParagraph'); 0"); await frame(); };
  try {
    await evaluate(`document.body.insertAdjacentHTML('beforeend', '<svg id="ptr" viewBox="0 0 20 20"><path d="M2 1l14 9.5-6.3 1.2L6.5 18z" fill="#fff" stroke="#111a33" stroke-width="1.2" stroke-linejoin="round"/></svg>'); __mock.onSend = (s) => { if (s.working) { __mock.stopStream(); return; } const t = s.editor.innerText.trim(); __mock.say(t); __mock.clear(); __mock.startStream({ chunk: ${en ? 7 : 3}, text: '${say.reply}' }); }; __mock.say = (t) => { const s = __mock.sessions[0], m = document.createElement('div'); m.className = 'msg'; m.dataset.role = 'user'; m.innerHTML = '<div></div>'; for (const l of t.split(/\\n+/)) { const p = document.createElement('p'); p.textContent = l; m.firstChild.append(p); } s.list.append(m); s.scroller.scrollTop = 1e9; }; 0`);
    await show(); await hold(300);
    const [ex, ey] = await mid('__mock.sessions[0].editor');
    await move(ex - 180, ey, 250); await press(); await release(); await hold(200);
    await type(say.first); await enter(); await type(say.second); await hold(350);
    const [sx, sy] = await mid('__mock.sessions[0].send');
    await move(sx, sy, 350); await press(); await release(); await hold(2400);
    await evaluate('__mock.stopStream(); 0'); await hold(500);
    const [mx, my] = await mid('__mock.sessions[0].btn');
    await move(mx, my, 350); await evaluate('__mock.openModelMenu(); 0'); await hold(700);
    const [, ky, left, width] = await mid("document.querySelector('.hz-tube')"), knob = await mid("document.querySelector('.hz-tube .hz-knob')");
    await move(knob[0], knob[1], 250); await press();
    const drag = async (x, y, ms) => { const k = Math.round(ms / STEP), [a, b] = at; for (let i = 1; i <= k; i += 1) { const t = i / k, e = t * t * (3 - 2 * t); at = [a + (x - a) * e, b + (y - b) * e]; await mouse('mouseMoved', ...at, { button: 'left', buttons: 1 }); await show(); await frame(); } };
    await drag(left + width * 0.2, ky, 450); await drag(left + width * 0.94, ky, 550); await release(); await hold(700);
    console.log(n + ' 帧，' + (n / FPS).toFixed(1) + ' 秒');
  } finally { await s.close(); }
}
