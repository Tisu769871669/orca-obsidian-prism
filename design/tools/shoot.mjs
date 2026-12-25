// node design/tools/shoot.mjs <输出目录> [ring|isle|dawn …]
// 需要 playwright-core（PW=路径）和 Chromium（CHROME=路径）。ONLY=full 或 ONLY=open 只截一种。
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)(process.env.PW || 'playwright-core');
const here = path.dirname(fileURLToPath(import.meta.url));
const [out, ...looks] = process.argv.slice(2);
const url = pathToFileURL(path.join(here, '../scene.html')).href;
// 本地文件之间要能读像素（右栏画面的边缘颜色），只用于截图
const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ['--allow-file-access-from-files'] });
const modes = process.env.ONLY ? [process.env.ONLY === 'open'] : [false, true];
for (const look of looks.length ? looks : ['ring', 'isle', 'dawn']) {
  for (const open of modes) {
    const page = await browser.newPage({ viewport: { width: 1707, height: 1067 }, deviceScaleFactor: open ? 2.4 : 1.5 });
    page.on('pageerror', (e) => console.log(look, e.message));
    page.on('console', (m) => m.type() === 'error' && console.log(look, m.text()));
    await page.goto(`${url}?look=${look}${open ? '&open' : ''}`);
    await page.waitForSelector('html[data-ready]', { state: 'attached', timeout: 45000 });
    await page.waitForTimeout(150);
    const clip = open ? { clip: { x: 300, y: 1067 - 24 - 810, width: 867, height: 810 } } : {};
    await page.screenshot({ path: path.join(out, `${look}-${open ? 'detail' : 'full'}.png`), ...clip });
    await page.close();
  }
}
await browser.close();
