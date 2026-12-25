// 守护进程空闲开销测量：在临时目录里跑一份守护进程，连到无头浏览器里的仿 Orca 页面
// 用法：node tests/perf/daemon-cost.mjs [--root <插件目录>] [--seconds 36]
// 只读写自己新建的临时目录（HOME / 配置目录都指过去），不碰真实会话日志、设置与正在运行的守护进程
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_ROOT, launch, openMock, sleep } from './browser.mjs';

const arg = (name, fallback) => { const i = process.argv.indexOf('--' + name); return i < 0 ? fallback : process.argv[i + 1]; };
const root = path.resolve(arg('root', DEFAULT_ROOT));
const seconds = Number(arg('seconds', 36));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-daemon-cost-'));
const plugin = path.join(tmp, 'plugin');
const home = path.join(tmp, 'home');
const stats = path.join(tmp, 'stats.json');
for (const dir of ['src', 'vendor']) fs.cpSync(path.join(root, dir), path.join(plugin, dir), { recursive: true });
for (const file of ['package.json', 'config.json']) fs.copyFileSync(path.join(root, file), path.join(plugin, file));
// 造 600 份本机会话日志，其中 40 份是最近的
for (let i = 0; i < 600; i += 1) {
  const dir = path.join(home, '.claude', 'projects', 'p' + (i % 20));
  const file = path.join(dir, 's' + i + '.jsonl');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, '{}\n');
  const at = (Date.now() - (i < 40 ? i * 6e4 : 30 * 864e5)) / 1000;
  fs.utimesSync(file, at, at);
}
const preload = path.join(tmp, 'count.mjs');
fs.writeFileSync(preload, `import fs from 'node:fs';
const n = { cdp: 0, received: 0, http: 0, cpuMs: 0 };
const send = WebSocket.prototype.send; WebSocket.prototype.send = function (d) { n.cdp += 1; return send.call(this, d); };
const add = WebSocket.prototype.addEventListener; WebSocket.prototype.addEventListener = function (t, f, o) { return add.call(this, t, t === 'message' ? (e) => { n.received += 1; f(e); } : f, o); };
const f = globalThis.fetch; globalThis.fetch = (...a) => { n.http += 1; return f(...a); };
setInterval(() => { const c = process.cpuUsage(); n.cpuMs = (c.user + c.system) / 1000; fs.writeFileSync(${JSON.stringify(stats)}, JSON.stringify(n)); }, 250).unref();
`);

const session = await launch();
let child;
try {
  await openMock(session, { turns: 20, query: '&daemon=1' });
  const cfg = path.join(tmp, 'cfg', 'orca');
  fs.mkdirSync(cfg, { recursive: true });
  fs.writeFileSync(path.join(cfg, 'DevToolsActivePort'), session.port + '\n');
  child = spawn(process.execPath, ['--import', preload, path.join(plugin, 'src', 'daemon.mjs')], {
    env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home, APPDATA: path.join(tmp, 'cfg'), XDG_CONFIG_HOME: path.join(tmp, 'cfg') }, stdio: 'ignore',
  });
  const read = () => { try { return JSON.parse(fs.readFileSync(stats, 'utf8')); } catch { return { cdp: 0, received: 0, http: 0, cpuMs: 0 }; } };
  const injected = async () => { for (let i = 0, t = performance.now(); i < 300; i += 1) { if (await session.evaluate('typeof __orcaPrismTeardown === "function" && Boolean(__orcaPrismBundleHash)').catch(() => false)) return Math.round(performance.now() - t); await sleep(50); } throw new Error('守护进程没有注入页面'); };
  await injected();
  // 页面自己打 console 日志：不该流到守护进程
  await session.evaluate('setInterval(() => console.log("orca log", { a: 1 }), 200); 0');
  await sleep(3000);
  const a = read(), t0 = performance.now();
  await sleep(seconds * 1000);
  const b = read(), sec = (performance.now() - t0) / 1000;
  // 重载后多久重新注入
  await session.evaluate('location.reload()').catch(() => {});
  await sleep(150);
  const reinjectMs = await injected();
  // 本机会话日志变化多久到达页面
  await sleep(500);
  const uuid = '11111111-2222-4333-8444-555555555555';
  fs.writeFileSync(path.join(home, '.claude', 'projects', 'p0', uuid + '.jsonl'), JSON.stringify({ type: 'assistant', sessionId: uuid, timestamp: new Date().toISOString(), message: { id: 'm1', role: 'assistant', model: 'claude-opus-5-6', usage: { input_tokens: 10, cache_read_input_tokens: 90, output_tokens: 5 } } }) + '\n');
  const t1 = performance.now();
  let kvMs = -1;
  while (performance.now() - t1 < 15000 && kvMs < 0) {
    if (await session.evaluate('JSON.stringify(__orcaPrismLocalTelemetry?.sessionCatalog?.local || []).includes(' + JSON.stringify(uuid) + ')')) kvMs = Math.round(performance.now() - t1);
    else await sleep(100);
  }
  // 设置回写与绑定仍然可用
  await session.evaluate('__orcaPrismUpdateConfig({ accentTone: "iris" }); 0');
  await sleep(400);
  let saved = null;
  try { saved = JSON.parse(fs.readFileSync(path.join(plugin, 'user-config.state.json'), 'utf8')).accentTone; } catch {}
  const per = (k) => +((b[k] - a[k]) / sec).toFixed(3);
  console.log(root);
  console.table([{ 'CPU ms/秒': per('cpuMs'), 'CDP 发送/秒': per('cdp'), 'CDP 接收/秒': per('received'), 'HTTP/秒': per('http'), '重载后重新注入 ms': reinjectMs, '本机会话变化到页面 ms': kvMs, '设置回写': saved === 'iris' ? '正常' : '失败' }]);
  const logFile = path.join(plugin, 'daemon.log');
  const warns = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').split('\n').filter((l) => /warn|error/.test(l)) : [];
  if (warns.length) console.log(warns.join('\n'));
} finally {
  child?.kill('SIGTERM');
  await sleep(200);
  await session.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
