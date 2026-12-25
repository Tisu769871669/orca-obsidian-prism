// 把各种状态拼成三张图：node design/horizon/shoot.mjs <输出目录> [input|panels|layout]
// 需要 playwright-core（PW=路径）和 Chromium（CHROME=路径）。拼图也在页面里做，不依赖别的工具。
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const { chromium } = createRequire(import.meta.url)(process.env.PW || 'playwright-core');
const here = path.dirname(fileURLToPath(import.meta.url)), [out, only] = process.argv.slice(2), home = pathToFileURL(path.join(here, 'index.html')).href;
const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ['--allow-file-access-from-files'] });
const open = async (q, vp = [1467, 940], dpr = 1.5) => {
  const page = await browser.newPage({ viewport: { width: vp[0], height: vp[1] }, deviceScaleFactor: dpr });
  page.on('pageerror', (e) => console.log(q, e.message)); page.on('console', (m) => m.type() === 'error' && console.log(q, m.text()));
  await page.goto(`${home}?bare&${q}`); await page.waitForSelector('html[data-ready]', { state: 'attached', timeout: 20000 }); await page.waitForTimeout(420); return page;
};
const shot = async (page, clip) => 'data:image/png;base64,' + (await page.screenshot({ clip })).toString('base64');
const box = async (page, sel, pad = 0) => { const b = await page.locator(sel).boundingBox(); return { x: b.x - pad, y: b.y - pad, width: b.width + 2 * pad, height: b.height + 2 * pad }; };
/* cells：[{ src, name, w, h }]，按行排，格子一样高 */
async function sheet(file, width, rows, dpr = 1.5) {
  const page = await browser.newPage({ viewport: { width, height: 400 }, deviceScaleFactor: dpr });
  await page.setContent(`<style>body{margin:0;padding:26px;background:#04060f;color:#d6e0f6;font:15px/1.5 "Noto Sans CJK SC",sans-serif}.row{display:flex;gap:18px;margin-bottom:22px;align-items:flex-start}figure{margin:0;flex:var(--f,1) 1 0;min-width:0}figcaption{margin-bottom:7px}img{display:block;width:100%;border-radius:10px;box-shadow:0 0 0 1px rgba(169,196,255,.16)}</style>${rows.map((r) => `<div class="row">${r.map((c) => `<figure style="--f:${c.f || 1}"><figcaption>${c.name}</figcaption><img src="${c.src}"></figure>`).join('')}</div>`).join('')}`);
  await page.waitForTimeout(300); await page.screenshot({ path: path.join(out, file), fullPage: true }); await page.close(); console.log(file);
}
const chunk = (l, n) => Array.from({ length: Math.ceil(l.length / n) }, (_, i) => l.slice(i * n, i * n + n));

if (!only || only === 'input') {
  const p = await open('hub=540&slow'), C = { x: 300, y: 940 - 24 - 470, width: 627, height: 470 }, cells = [], add = async (name) => { await p.waitForTimeout(430); cells.push({ name, src: await shot(p, C) }); };
  const clear = () => p.evaluate(() => { const o = window.__proto; o.S.pics = []; o.S.queue = []; o.S.failed = ''; o.editor.replaceChildren(); document.querySelector('.chips').hidden = true; o.sync(); });
  await add('空着，没点进来：暗的，有提示字');
  await p.mouse.click(700, 905); await add('点弧线下面任何地方：地面亮起来，光标在');
  await p.keyboard.type('把这三种情况写进测试'); await add('有字：星亮，能发送');
  await p.evaluate(() => window.__proto.paste('\n生成到一半切走\n原会话在后台结束\n换会话后速率重新算')); await add('4 行：整条线平着升高，弧度不变');
  await p.evaluate(() => { const o = window.__proto; o.editor.replaceChildren(); o.paste(o.LONG); }); await add('粘贴 16 行：升到 10 行为止，里面滚动');
  await clear(); await p.mouse.click(700, 905); await p.evaluate(() => { const o = window.__proto; o.addPic(); o.addPic(); o.addRef(); }); await p.keyboard.type('照这个改'); await add('两张图片，加引用的文件');
  await clear(); await p.keyboard.type('把这三种情况写进测试'); await p.keyboard.press('Enter'); await p.waitForTimeout(1500); await add('生成中：星变成停止');
  await p.keyboard.type('顺便看一下额度'); await add('生成中又写了字：星管排队，停止挪到左边');
  await p.keyboard.press('Enter'); await add('排着一条');
  await p.keyboard.press('Escape'); await p.waitForTimeout(500); await clear(); await p.evaluate(() => { window.__proto.S.net = 'fail'; }); await p.keyboard.type('把这三种情况写进测试'); await p.keyboard.press('Enter'); await add('没发出去：字还在，点星再发');
  await clear(); await p.keyboard.type('把这三种情况写进测试'); await p.hover('.hz-star'); await add('鼠标指着星');
  await p.mouse.move(400, 300); await p.keyboard.press('Shift+Tab'); await p.evaluate(() => document.querySelector('.hz-star').focus({ focusVisible: true })); await add('键盘停在星上');
  await p.close(); await sheet('1-输入和星.png', 2000, chunk(cells, 3), 1.2);
}
if (!only || only === 'panels') {
  const rows = [], menu = async (q) => { const p = await open(q + '&open=menu', undefined, 2); const src = await shot(p, await box(p, '.eff')); await p.close(); return src; };
  const p = await open('open=menu&level=0', undefined, 2), five = []; for (let i = 0; i < 5; i++) { if (i) { await p.keyboard.press('ArrowRight'); await p.waitForTimeout(360); } five.push({ name: ['低', '中', '高', '超高', '极高'][i], src: await shot(p, await box(p, '.eff')) }); } rows.push(five);
  const full = await shot(p, await box(p, '.menu', 6)); await p.locator('[data-n="3"]').click(); await p.waitForTimeout(300); const three = await shot(p, await box(p, '.menu', 6)); await p.locator('.sw').click(); await p.waitForTimeout(300); const ultra = await shot(p, await box(p, '.menu', 6)); await p.close();
  const pop = async (name, q) => { const g = await open(q + '&open=quota', undefined, 2); const src = await shot(g, await box(g, '.pop', 6)); await g.close(); return { name, src }; };
  rows.push([{ name: '整个菜单', src: full }, { name: '只有三档的模型', src: three }, { name: 'Ultracode 打开时滑块让位', src: ultra }, await pop('Claude，正常', ''), await pop('Claude，五小时快用完', 'quota=low')]);
  rows.push([await pop('GPT：这个会话没在用', 'tab=codex'), await pop('按余额计费', 'quota=api'), await pop('余额快没了', 'quota=apilow'), await pop('还没读到', 'quota=unread'), await pop('没登录', 'quota=logout')]);
  rows.push([await pop('上下文快满', 'ctx=91'), await pop('浅色，正常', 'theme=light'), await pop('浅色，告急', 'theme=light&quota=low&ctx=91'), await pop('浅色，Gemini 没在用', 'theme=light&tab=gemini'), { name: '浅色，整个菜单', src: await (async () => { const g = await open('theme=light&open=menu', undefined, 2); const s = await shot(g, await box(g, '.menu', 6)); await g.close(); return s; })() }]);
  await sheet('2-强度和额度.png', 2100, rows, 1.3);
}
if (!only || only === 'layout') {
  const T = '&text=把这三种情况写进测试', full = async (name, q, vp, f = 1) => { const p = await open(q, vp, 1.25); const src = await shot(p); await p.close(); return { name, src, f }; };
  await sheet('3-主题和布局.png', 2400, [
    [await full('深色', 'x' + T, [1707, 1067]), await full('浅色', 'theme=light' + T, [1707, 1067])],
    [await full('中间栏 480 宽，浅色', `theme=light&hub=720${T}`, [1500, 940]), await full('中间栏 480 宽，额度和上下文告急', `hub=720&quota=low&ctx=91${T}`, [1500, 940]), await full('中间栏 700 宽，写了很多', 'hub=500&long', [1500, 940])],
    [await full('侧栏不透明：地平线从对话区开始', 'span=pane' + T, [1500, 940]), await full('宠物停在右下角', 'pets=right' + T, [1500, 940]), await full('宠物关掉，浅色，侧栏不透明', 'pets=off&theme=light&span=pane' + T, [1500, 940])],
  ], 1.2);
}
await browser.close();
