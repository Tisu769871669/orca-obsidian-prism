// 晨线外观 × 真的守护进程：设置文件不被回写、换外观记得住、出错写进 daemon.log
// 用法：node tests/horizon/daemon.mjs    在自己新建的临时目录里跑一份守护进程，不碰真实设置和正在运行的守护进程
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_ROOT, launch, openMock, sleep } from '../perf/browser.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-horizon-daemon-')), plugin = path.join(tmp, 'plugin'), cfg = path.join(tmp, 'cfg'), home = path.join(tmp, 'home');
for (const dir of ['src', 'vendor']) fs.cpSync(path.join(DEFAULT_ROOT, dir), path.join(plugin, dir), { recursive: true });
for (const file of ['package.json', 'config.json']) fs.copyFileSync(path.join(DEFAULT_ROOT, file), path.join(plugin, file));
fs.mkdirSync(path.join(cfg, 'orca'), { recursive: true }); fs.mkdirSync(home);
// 用户在 2.10.0 存下的设置：没有 look，还有我们不认识的字段
const owner = { enabled: true, surfacePreset: 'titanium-dark', accentTone: 'amber', cornerStyle: 'balanced', motionLevel: 'ultra', ambientIntensity: 1, auraStyle: 'vivid', convAura: true, convRipple: true, prismRim: true, glassSurface: true, mascot: 'r:c1,k1', mascotDock: 'composer', 以后的字段: { a: [1, 2] } };
const userFile = path.join(plugin, 'user-config.state.json'), logFile = path.join(plugin, 'daemon.log'), bytes = JSON.stringify(owner, null, 2) + '\n';
fs.writeFileSync(userFile, bytes);
const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
let n = 0; const fails = [], ok = (name, pass, detail = '') => { n += 1; if (!pass) { fails.push(name); console.log('不对：' + name, detail); } };
const same = (saved, look) => { const { look: got, ...rest } = saved; return got === look && Object.entries(owner).every(([k, v]) => JSON.stringify(rest[k]) === JSON.stringify(v)); };

const s = await launch(); let child;
try {
  await openMock(s, { turns: 6, query: '&daemon=1' });
  fs.writeFileSync(path.join(cfg, 'orca', 'DevToolsActivePort'), s.port + '\n');
  child = spawn(process.execPath, [path.join(plugin, 'src', 'daemon.mjs')], { env: { PATH: process.env.PATH, PRISM_LANG: 'zh', HOME: home, USERPROFILE: home, APPDATA: cfg, XDG_CONFIG_HOME: cfg }, stdio: 'ignore' });
  const until = async (js, ms = 20_000) => { for (const t = Date.now(); Date.now() - t < ms; await sleep(100)) if (await s.evaluate(js).catch(() => false)) return true; return false; };
  const look = "document.documentElement.getAttribute('data-orca-prism-look')", pick = (v) => s.evaluate(`(() => { const e = document.querySelector('[data-op-look]'); e.value = '${v}'; e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  ok('守护进程注入后默认是晨线', await until(`${look} === 'horizon' && __orcaPrismDebug.getHorizon().live === 1`));
  await sleep(2500);
  ok('升级后设置文件一个字节都没动', read(userFile) === bytes, read(userFile).slice(0, 200));
  await pick('classic'); await sleep(700);
  ok('换成经典：只多了 look，其他原样', same(JSON.parse(read(userFile) || '{}'), 'classic'), read(userFile));
  await s.evaluate('location.reload()').catch(() => {}); await sleep(400);
  ok('重载窗口后还是经典', (await until("typeof __orcaPrismDebug === 'object'")) && (await s.evaluate(`${look} === null && !__orcaPrismDebug.getHorizon().on`)));
  await pick('horizon'); ok('换回晨线', await until('__orcaPrismDebug.getHorizon().live === 1', 4000)); await sleep(500);
  const before = read(userFile); await s.evaluate('__orcaPrismDebug.breakHorizon(); 0'); await sleep(1200);
  const lines = read(logFile).split('\n').filter((l) => l.includes('退回经典'));
  ok('出错写进 daemon.log，只写一条', lines.length === 1 && /\[warn\]/.test(lines[0]), lines); console.log('日志：' + (lines[0] || '没有'));
  ok('退回了经典，设置没动', (await s.evaluate(`${look} === null`)) && read(userFile) === before);
  await s.evaluate('location.reload()').catch(() => {}); await sleep(400);
  ok('重载后按设置重新用晨线', await until(`typeof __orcaPrismDebug === 'object' && ${look} === 'horizon'`));
  const status = 'document.querySelector("[data-op-save-status]")';
  fs.writeFileSync(userFile, '{');
  await pick('classic');
  ok('保存遇到坏文件，面板提示且原文不动', await until(`${status}?.textContent.includes("保留原文件")`) && read(userFile) === '{');
  await s.evaluate('location.reload()').catch(() => {}); await sleep(400);
  ok('坏文件重载仍提示，尚未确认的修改仍在', await until(`${status}?.hidden === false && ${look} === null`));
  fs.writeFileSync(userFile, before);
  ok('修复文件后只补写待保存字段，确认后撤掉提示', await until(`${status}?.hidden === true`) && same(JSON.parse(read(userFile)), 'classic'));
  // 同一个调试目标导航到相似页面，不能再注入、复用绑定或发送本机会话。
  const wrong = path.join(tmp, 'private', 'index.html');
  fs.mkdirSync(path.dirname(wrong));
  fs.writeFileSync(wrong, '<title>Orca private title</title><script>window.api={runtime:{subscribe(){}}}</script>');
  const go = (file) => s.client.send('Page.navigate', { url: pathToFileURL(file).href + '?daemon=1' });
  await go(wrong);
  ok('已导航到同名页面', await until('document.title === "Orca private title" && document.readyState === "complete"'));
  await sleep(3500);
  ok('同名页面没有收到设置或遥测', await s.evaluate('!window.__orcaPrismInitialConfig && !window.__orcaPrismLocalTelemetry'));
  ok('同名页面没有继承操作绑定', await s.evaluate('!window.__orcaPrismSavePatch && !window.__orcaPrismRefreshQuota'));
  const refused = read(logFile).split('\n').filter((l) => l.includes('跳过非 Orca 渲染页 file: index.html'));
  ok('拒绝日志只记一行协议与文件名', refused.length === 1 && !refused[0].includes('private'), refused);
  await go(path.join(s.profile, 'out', 'renderer', 'index.html'));
  ok('回到渲染入口能再次注入', await until('typeof __orcaPrismDebug === "object" && !!window.__orcaPrismSavePatch'));
} finally { child?.kill('SIGTERM'); await sleep(200); await s.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
console.log(`daemon：${n} 项，${fails.length} 项不对`);
process.exitCode = fails.length ? 1 : 0;
