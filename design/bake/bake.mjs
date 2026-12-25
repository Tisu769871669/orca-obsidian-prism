// node design/bake/bake.mjs <名字…>   需要 playwright-core（PW=路径）和 Chromium（CHROME=路径）
import { createRequire } from 'node:module'; import fs from 'node:fs'; import { fileURLToPath } from 'node:url'; import path from 'node:path';
const { chromium } = createRequire(import.meta.url)(process.env.PW || 'playwright-core');
const here = path.dirname(fileURLToPath(import.meta.url)), out = path.join(here, '../assets');
const JOBS = JSON.parse(fs.readFileSync(path.join(here, 'jobs.json')));
const b = await chromium.launch({ executablePath: process.env.CHROME, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const p = await b.newPage(); await p.goto('file://' + path.join(here, 'bake.html'));
for (const name of process.argv.slice(2)) {
  const { file, scale = 1, ...o } = JOBS[name]; o.frag = fs.readFileSync(path.join(here, file), 'utf8');
  if (process.env.DRAFT) { o.w = Math.round(o.w * +process.env.DRAFT); o.h = Math.round(o.h * +process.env.DRAFT); o.spp = 4; }
  const r = await p.evaluate(o => window.bake(o), o); const buf = Buffer.from(r.url.split(',')[1], 'base64');
  fs.writeFileSync(path.join(process.env.OUT || out, name + '.webp'), buf); console.log(name, o.w + 'x' + o.h, r.n + 'spp', r.ms + 'ms', buf.length);
}
await b.close();
