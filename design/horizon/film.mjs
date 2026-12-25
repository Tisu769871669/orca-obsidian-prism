// 录一段操作：node design/horizon/film.mjs <帧目录>，再用 ffmpeg 拼起来。
// 时间由脚本一格一格推（页面时钟、过渡和动画一起），所以机器慢也不会掉帧；看到的就是真实的速度。
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const { chromium } = createRequire(import.meta.url)(process.env.PW || 'playwright-core');
const here = path.dirname(fileURLToPath(import.meta.url)), out = process.argv[2], FPS = 30, STEP = 1000 / FPS, [from, to] = (process.env.RANGE || '0-9999').split('-').map(Number);
const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ['--allow-file-access-from-files'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
page.on('pageerror', (e) => console.log(e.message)); page.on('console', (m) => m.type() === 'error' && console.log(m.text()));
await page.clock.install();
await page.goto(pathToFileURL(path.join(here, 'index.html')).href + '?bare&hub=460');
for (let i = 0; i < 60 && !(await page.evaluate(() => document.documentElement.dataset.ready)); i++) { await page.clock.runFor(100); await new Promise((r) => setTimeout(r, 40)); }
await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000)); // 从这里起时间只由脚本推
await page.addStyleTag({ content: '#ptr{position:fixed;z-index:99;left:0;top:0;width:20px;height:20px;pointer-events:none}*{caret-color:transparent!important}#car{position:fixed;z-index:4;width:2px;height:19px;border-radius:2px;background:var(--hz-amber);pointer-events:none}' });
await page.evaluate(() => {
  document.body.insertAdjacentHTML('beforeend', '<svg id="ptr" viewBox="0 0 20 20"><path d="M2 1l14 9.500-6.300 1.200L6.500 18z" fill="#fff" stroke="#111a33" stroke-width="1.200" stroke-linejoin="round"/></svg><i id="car" hidden></i>');
  const seen = new WeakSet();
  window.__tick = (dt) => { // 过渡和动画也归脚本管
    for (const a of document.getAnimations()) { if (!seen.has(a)) { seen.add(a); a.pause(); a.currentTime = 0; } const end = a.effect.getComputedTiming().endTime, t = a.currentTime + dt; if (end !== Infinity && t >= end) a.finish(); else a.currentTime = t; }
    const car = document.getElementById('car'), ed = window.__proto.editor, s = getSelection(); car.hidden = document.activeElement !== ed; // 截图里没有系统光标，画一根代替
    if (!car.hidden && s.rangeCount) { const r = s.getRangeAt(0).cloneRange(); let b = r.getClientRects()[0]; if (!b || !b.height) { const e = ed.getBoundingClientRect(), n = (ed.innerText.match(/\n/g) || []).length; b = { left: e.left, top: ed.textContent ? e.bottom - 25 : e.top, height: 25 }; } car.style.transform = `translate(${b.left}px,${b.top + (b.height - 19) / 2}px)`; }
  };
});
let n = 0, at = [760, 470];
const frame = async () => { await page.clock.runFor(STEP); await page.evaluate((d) => window.__tick(d), STEP); if (n >= from && n < to) await page.screenshot({ path: path.join(out, String(n).padStart(4, '0') + '.jpg'), type: 'jpeg', quality: 93 }); n++; };
const hold = async (ms) => { for (let i = Math.round(ms / STEP); i > 0; i--) await frame(); };
const move = async (x, y, ms = 260) => { const k = Math.max(1, Math.round(ms / STEP)), [a, b] = at; for (let i = 1; i <= k; i++) { const t = i / k, e = t * t * (3 - 2 * t); at = [a + (x - a) * e, b + (y - b) * e]; await page.mouse.move(...at); await page.evaluate(([X, Y]) => { document.getElementById('ptr').style.transform = `translate(${X - 2}px,${Y - 1}px)`; }, at); await frame(); } };
const mid = async (sel) => { const b = await page.locator(sel).first().boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
const go = async (sel, ms) => { await move(...await mid(sel), ms); await page.mouse.down(); await page.mouse.up(); };
const type = async (t) => { for (const c of t.match(/.{1,3}/g)) { await page.keyboard.insertText(c); await frame(); } };

await hold(180); await move(760, 800, 260); await page.mouse.down(); await page.mouse.up(); await hold(160);
await type('把这三种情况写进测试'); for (const t of ['生成到一半切走', '原会话在后台结束', '速率重新算', '', '']) { await page.keyboard.press('Shift+Enter'); await frame(); await frame(); await type(t || '再补一条'); }
await hold(260); for (let i = 0; i < 2; i++) { for (let k = 0; k < 5; k++) await page.keyboard.press('Backspace'); await hold(150); }
await hold(120); await go('.hz-star', 300); await hold(1000);
await go('.hz-star', 60); await hold(280);
await go('.model', 260); await hold(230);
{ const b = await page.locator('.hz-tube').boundingBox(), [kx, ky] = await mid('.hz-knob'); await move(kx, ky, 160); await page.mouse.down(); await move(b.x + b.width * .28, ky - 6, 400); await move(b.x + b.width * .93, ky + 8, 460); await page.mouse.up(); await hold(260); }
await page.keyboard.press('Escape'); await go('.r.quota', 260); await hold(560); await go('[data-tab="magpie:deepseek"]', 220); await hold(620);
console.log(n, '帧', (n / FPS).toFixed(1) + ' 秒'); await browser.close();
