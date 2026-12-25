// 英文界面放不放得下：真浏览器里走一遍底栏、额度弹窗、小卡、设置面板和推理滑块
// 用法：node tests/horizon/english.mjs [--look horizon|classic] [--shots <目录>]    不写 --look 时两套外观并行跑
import fs from 'node:fs';
import path from 'node:path';
import { buildBundle, GL_COUNT_PRELOAD, launch, openMock, OWNER_CONFIG, sleep } from '../perf/browser.mjs';

const arg = (k) => { const i = process.argv.indexOf('--' + k); return i < 0 ? '' : process.argv[i + 1]; };
const shots = arg('shots');
const SIZES = [1000, 1280, 1440].flatMap((w) => [1.25, 1.5].map((zoom) => [w, zoom]));
const chip = (k) => `[...document.querySelectorAll('.op-tele-chip[data-tele-chip=${k}]')].find((e) => e.offsetParent)?.click()`;
const ESC = "document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))";

// 可以排成几行的说明文字；其余都该是一行
const MULTILINE = '.hz-note,.hz-compact p,.hz-leg small,.op-compact-desc,.op-vial-pool-empty,.op-vial-route-note,.op-mini-note,.op-panel-credit,[data-op-save-status]';
const AUDIT = `window.__audit = (sel) => {
  const root = [...document.querySelectorAll(sel)].find((e) => e.getClientRects().length), bad = [];
  if (!root) return ['没找到 ' + sel];
  const cjk = /[\\p{Script=Han}\\u3000-\\u303f\\uff00-\\uffef]/u, box = root.getBoundingClientRect();
  const say = (why, el, text) => bad.push(why + '：' + text.trim().slice(0, 60) + '　<' + el.tagName.toLowerCase() + ' ' + (el.className?.baseVal ?? el.className) + '>');
  for (const el of [root, ...root.querySelectorAll('*')]) {
    for (const a of ['title', 'aria-label', 'aria-valuetext', 'placeholder']) if (cjk.test(el.getAttribute(a) || '')) say('中文 ' + a, el, el.getAttribute(a));
    const words = [...el.childNodes].filter((n) => n.nodeType === 3 && n.data.trim());
    if (el.tagName !== 'OPTION' || el.value !== 'zh') for (const n of words) if (cjk.test(n.data)) say('中文', el, n.data);
    if (el.tagName === 'SELECT' && el.getClientRects().length) {
      const now = el.offsetWidth; el.style.flexShrink = 0; el.style.width = 'max-content'; const full = el.offsetWidth; el.style.flexShrink = el.style.width = '';
      if (now < full) say('下拉框被压窄 ' + (full - now) + 'px', el, el.selectedOptions[0].text);
      continue;
    }
    if (el.tagName === 'OPTION' || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    for (const n of words) {
      const r = document.createRange(); r.selectNodeContents(n);
      const rects = [...r.getClientRects()].filter((q) => q.width > 0);
      if (!rects.length) continue;
      const left = Math.min(...rects.map((q) => q.left)), right = Math.max(...rects.map((q) => q.right)), lines = new Set(rects.map((q) => Math.round(q.top / 4))).size;
      if (lines > 1 && !el.closest(${JSON.stringify(MULTILINE)})) say('换行', el, n.data);
      if (right > innerWidth + 1 || left < -1) say('出了窗口', el, n.data);
      for (let up = el; up; up = up === root ? null : up.parentElement) {
        const b = up.getBoundingClientRect(), clip = getComputedStyle(up).overflowX;
        if ((clip !== 'visible' || up === root) && getComputedStyle(up).display !== 'inline' && (right > b.right + 1 || left < b.left - 1)) { say('截断 ' + Math.round(Math.max(right - b.right, b.left - left)) + 'px', el, n.data); break; }
      }
    }
  }
  if (box.right > innerWidth + 1 || box.left < -1) bad.push('整块出了窗口 ' + sel);
  return bad;
};
// 底栏：读数之间、读数和 Orca 自己的按钮之间不能叠在一起
window.__auditBar = () => {
  const strip = [...document.querySelectorAll('.op-telemetry-strip')].find((e) => e.getClientRects().length);
  if (!strip) return [];
  const card = strip.closest('.native-chat-composer-card').getBoundingClientRect(), bad = [];
  const boxes = [...strip.querySelectorAll('button'), ...[...strip.parentElement.children].filter((e) => e !== strip)].map((e) => [e, e.getBoundingClientRect()]).filter(([, r]) => r.width > 1).sort((a, b) => a[1].left - b[1].left);
  boxes.forEach(([e, r], i) => {
    if (r.right > card.right + 1 || r.left < card.left - 1) bad.push('出了输入框：' + e.textContent);
    if (i && boxes[i - 1][1].right > r.left + 1 && !boxes[i - 1][0].contains(e) && !e.contains(boxes[i - 1][0])) bad.push('叠在一起：' + boxes[i - 1][0].textContent + ' / ' + e.textContent);
    if (r.height > 34) bad.push('变高了：' + e.textContent);
  });
  return bad;
}; 0`;

async function open({ look, lang = 'en', config = {}, before = '' }) {
  const s = await launch({ width: 1440, height: 1000, chromeArgs: ['--disable-gpu-compositing'] });
  s.errors = [];
  s.client.on('Runtime.exceptionThrown', (p) => s.errors.push(p.exceptionDetails?.exception?.description || p.exceptionDetails?.text));
  await openMock(s, { turns: 6, preload: GL_COUNT_PRELOAD });
  await s.client.send('Runtime.enable');
  await s.client.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await s.evaluate(`${lang ? `document.documentElement.lang = '${lang}'` : "document.documentElement.removeAttribute('lang')"}; ${before}; 0`);
  await s.evaluate(await buildBundle(undefined, { ...OWNER_CONFIG, look, ...config }));
  await s.evaluate(AUDIT);
  await sleep(1200);
  return s;
}

async function layout(look) {
  const s = await open({ look });
  const out = [];
  const note = (where, list) => out.push(...list.map((x) => `${look}　${where}　${x}`));
  try {
    for (const [w, zoom] of SIZES) {
      const at = `${w} 宽 ${zoom * 100}%`;
      await s.client.send('Emulation.setDeviceMetricsOverride', { width: Math.round(w / zoom), height: Math.round(900 / zoom), deviceScaleFactor: zoom, mobile: false });
      await sleep(300);
      await s.evaluate('__orcaPrismUpdateConfig({}, { persist: false }); 0'); // 不等下一次例行同步
      await sleep(400);
      const shoot = async (name) => { if (shots) { fs.mkdirSync(shots, { recursive: true }); fs.writeFileSync(path.join(shots, `${look}-${w}-${zoom * 100}-${name}.png`), Buffer.from((await s.client.send('Page.captureScreenshot', { format: 'png' }, 60_000)).data, 'base64')); } };
      note(at + ' 底栏', await s.evaluate('__auditBar()'));
      if (await s.evaluate("[...document.querySelectorAll('.op-telemetry-strip')].some((e) => e.getClientRects().length)")) {
        note(at + ' 底栏', await s.evaluate("__audit('.op-telemetry-strip')"));
        for (const [k, sel] of [['quota', '#orca-prism-vial-popover'], ['speed', '#orca-prism-tele-mini-popover'], ['cache', '#orca-prism-tele-mini-popover']]) {
          if (!await s.evaluate(`Boolean([...document.querySelectorAll('.op-tele-chip[data-tele-chip=${k}]')].find((e) => e.offsetParent))`)) continue;
          await s.evaluate(`${chip(k)}; 0`);
          await sleep(450);
          note(`${at} ${k} 弹窗`, await s.evaluate(`__audit('${sel}')`));
          if (k === 'quota') await shoot('quota');
          await s.evaluate(`${ESC}; 0`);
          await sleep(120);
        }
      }
      await s.evaluate("document.getElementById('orca-prism-ctrl-fab').click(); 0");
      await sleep(350);
      note(at + ' 设置面板', await s.evaluate("__audit('#orca-prism-ctrl-panel')"));
      await shoot('panel');
      await s.evaluate("document.getElementById('orca-prism-ctrl-fab').click(); 0");
    }
    await s.evaluate('__mock.openModelMenu(); 0');
    await sleep(900);
    note('推理滑块', await s.evaluate("__audit('.op-native-effort-slot')"));
    note('页面报错', s.errors);
  } finally { await s.close(); }
  return out;
}

/** 自动跟随、手动选、存下来、卸载不留东西 */
async function switching() {
  const out = [];
  const want = (name, got, expected) => { if (JSON.stringify(got) !== JSON.stringify(expected)) out.push(`${name}：要 ${JSON.stringify(expected)}，得到 ${JSON.stringify(got)}`); };
  const label = "document.querySelector('[data-op-lang-row] .op-label').textContent";
  const bar = "[...document.querySelectorAll('.op-telemetry-strip')].find((e) => e.offsetParent).getAttribute('aria-label')";
  const pick = (v) => `(() => { const e = document.querySelector('[data-op-lang]'); e.focus(); e.value = '${v}'; e.dispatchEvent(new Event('change', { bubbles: true })); })()`;
  const s = await open({ look: 'horizon', lang: 'zh' });
  try {
    want('Orca 是中文', await s.evaluate(`[${label}, ${bar}]`), ['语言', '实时遥测与配额']);
    await s.evaluate("document.documentElement.lang = 'en'; 0");
    await sleep(400);
    want('Orca 换成英文，跟着换', await s.evaluate(`[${label}, ${bar}, document.documentElement.getAttribute('data-ag-cs-lang')]`), ['Language', 'Quota, speed, cache and context', 'en']);
    want('自动切换不写设置', await s.evaluate('__mock.savedConfig || null'), null);
    await s.evaluate(`document.getElementById('orca-prism-ctrl-fab').click(); ${pick('zh')}; 0`);
    await sleep(400);
    want('手动选中文，马上生效，面板还开着', await s.evaluate(`[${label}, ${bar}, document.getElementById('orca-prism-ctrl-panel').dataset.open, document.activeElement.hasAttribute('data-op-lang')]`), ['语言', '实时遥测与配额', '1', true]);
    want('只存这一项', JSON.parse(await s.evaluate('__mock.savedConfig')), { language: 'zh' });
    await s.evaluate(`${pick('en')}; 0`);
    await sleep(400);
    want('手动选英文', await s.evaluate(`[${label}, document.querySelectorAll('#orca-prism-ctrl-root').length, document.querySelector('[data-op-lang]').value]`), ['Language', 1, 'en']);
    await s.evaluate('__orcaPrismDebug.openPeriodic(); 0');
    await sleep(900);
    out.push(...(await s.evaluate("__audit('#ag-prism-periodic-picker-root')")).filter((x) => x.startsWith('中文')).map((x) => '选模型面板　' + x));
    await s.evaluate('__orcaPrismTeardown(); 0');
    want('卸载后不留东西', await s.evaluate("[document.querySelectorAll('#orca-prism-ctrl-root, .op-telemetry-strip').length, document.documentElement.hasAttribute('data-ag-cs-lang'), document.documentElement.lang]"), [0, false, 'en']);
    out.push(...s.errors);
  } finally { await s.close(); }

  // 老版本 Orca 不写 <html lang>，从它的设置里读
  const old = await open({ look: 'horizon', lang: '', before: "window.api.settings = { get: async () => ({ uiLanguage: 'zh' }), onChanged: (cb) => { window.__changed = cb; return () => { window.__off = true; }; } }" });
  try {
    want('老版 Orca 是中文', await old.evaluate(label), '语言');
    await old.evaluate("__changed({ theme: 'dark' }); __changed({ uiLanguage: 'en' }); 0");
    await sleep(400);
    want('老版 Orca 换成英文', await old.evaluate(label), 'Language');
    await old.evaluate('__orcaPrismTeardown(); 0');
    want('卸载时退订', await old.evaluate('window.__off === true'), true);
    out.push(...old.errors);
  } finally { await old.close(); }
  return out;
}

const looks = arg('look') ? [arg('look')] : ['horizon', 'classic'];
const problems = (await Promise.all([...looks.map(layout), ...(arg('look') ? [] : [switching()])])).flat();
for (const p of problems) console.log('不对：' + p);
console.log(problems.length ? `${problems.length} 处不对` : `英文界面：${looks.join('、')} × ${SIZES.length} 种大小，都放得下，没有剩下的中文`);
process.exitCode = problems.length ? 1 : 0;
