// 性能测量与外观对比共用：启动独立的无头 Chromium、打开仿 Orca 页面、按用户的设置注入 Prism
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { connectCdp } from '../../src/cdp-client.mjs';

const HERE = fileURLToPath(new URL('./', import.meta.url));
export const DEFAULT_ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 全套特效都开的设置：全部特效打开
export const OWNER_CONFIG = {
  enabled: true, surfacePreset: 'titanium-dark', accentTone: 'amber', cornerStyle: 'balanced', motionLevel: 'ultra',
  ambientIntensity: 1, auraStyle: 'vivid', convAura: true, convRipple: true, prismRim: true, glassSurface: true,
  smoothCaret: true, streamChoreography: true, telemetryBar: true, modelBadge: true, effortSlider: true,
  compactAdvisor: true, showControlPill: true, periodicPickerMode: 'standard', mascot: 'r:c1,k1', mascotDock: 'composer', habitatMode: 'auto',
};

export function demoTelemetry(now = Date.now()) {
  const win = (remainingPct, hours) => ({ remainingPct, usedPct: 100 - remainingPct, resetAt: new Date(now + hours * 3600e3).toISOString(), resetText: '' });
  const pool = (id, label, h5, weekly) => ({ id, kind: 'window', label, tabLabel: label, provider: label, available: true, h5: win(h5, 3), weekly: win(weekly, 90) });
  return {
    version: 2, updatedAt: now, quotaFetchedAt: new Date(now).toISOString(), source: 'telemetry-api', stale: false,
    pools: { gemini: pool('gemini', 'Gemini', 81, 66), claude: pool('claude', 'Claude', 72, 58), codex: pool('codex', 'Codex', 44, 90), 'cc-pro': { ...pool('cc-pro', 'CC Pro', 62, 79), ccProStatus: 'ok' } },
    poolOrder: ['gemini', 'claude', 'codex', 'cc-pro'],
    usage: { avgTps: 52, avgTtftSec: 1.8, source: 'telemetry-api' },
    global7dCacheHitPct: 88, cloudSessions: [],
    sessionCatalog: {
      local: Array.from({ length: 40 }, (_, i) => ({ id: 'local-' + i, rawId: 'raw-' + i, source: 'local-claude', turns: 10 + i, cumHitPct: 80, lastHitPct: 90, lastContextTokens: 12000, contextLimit: 0, lastActiveMs: now - i * 6e4, orcaSessionIds: [] })),
      cloud: [], global7dCacheHitPct: 88, localUpdatedAt: now, cloudUpdatedAt: now, updatedAt: now,
    },
  };
}

function findChromium() {
  if (process.env.PRISM_CHROMIUM) return process.env.PRISM_CHROMIUM;
  const roots = [path.join(os.homedir(), '.cache', 'ms-playwright')];
  for (const root of roots) {
    let dirs = [];
    try { dirs = fs.readdirSync(root).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse(); } catch {}
    for (const d of dirs) for (const rel of ['chrome-linux64/chrome', 'chrome-linux/chrome', 'chrome-win/chrome.exe']) {
      const file = path.join(root, d, rel);
      if (fs.existsSync(file)) return file;
    }
  }
  throw new Error('未找到 Chromium，请用环境变量 PRISM_CHROMIUM 指定可执行文件');
}

export async function launch({ width = 1280, height = 800, dpr = 1, url = '', cpus = '', chromeArgs = [] } = {}) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-perf-chrome-'));
  const args = [
    '--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile, '--no-first-run', '--no-sandbox',
    '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--hide-scrollbars', '--mute-audio', '--disable-extensions',
    '--disable-background-networking', '--disable-component-update', '--allow-file-access-from-files',
    `--window-size=${width},${height}`, `--force-device-scale-factor=${dpr}`, ...chromeArgs, 'about:blank',
  ];
  const exe = findChromium();
  const child = cpus ? spawn('taskset', ['-c', cpus, exe, ...args], { stdio: 'ignore' }) : spawn(exe, args, { stdio: 'ignore' });
  const portFile = path.join(profile, 'DevToolsActivePort');
  let port = 0;
  for (let i = 0; i < 1200 && !port; i += 1) {
    await sleep(50);
    try { port = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]); } catch {}
  }
  if (!port) throw new Error('Chromium 未能启动');
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const client = await connectCdp(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  const send = client.send.bind(client);
  client.send = (method, params, ms = 60_000) => send(method, params, ms); // 机器忙时 10 秒不够
  const browserWs = (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()).webSocketDebuggerUrl;
  const browser = await connectCdp(browserWs);
  const evaluate = async (expression, awaitPromise = true) => {
    const res = await client.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise }, 120_000);
    if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
    return res.result?.value;
  };
  const close = async () => {
    try { await browser.send('Browser.close', {}, 2000); } catch {}
    client.close(); browser.close();
    await sleep(200);
    try { child.kill('SIGKILL'); } catch {}
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {}
  };
  return { client, browser, port, evaluate, close, url, profile };
}

// 云端没有显卡，软件跑着色器会把帧率压到个位数。测脚本开销时只把 GL 的最终绘制换成计数（JS 路径完全照走），外观对比时不用它
export const GL_COUNT_PRELOAD = `(() => {
  const n = (window.__gl = { draws: 0, canvas2d: 0 });
  for (const C of [self.WebGL2RenderingContext, self.WebGLRenderingContext]) if (C) for (const m of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) {
    if (C.prototype[m]) C.prototype[m] = function () { n.draws += 1; };
  }
  // 云端由 CPU 合成，混合与毛玻璃会吃掉帧率；这里只让合成变便宜，不影响 Prism 读到的几何与样式
  const st = document.createElement('style');
  st.textContent = 'canvas{visibility:hidden!important} #orca-prism-aura-layer{mix-blend-mode:normal!important} *{backdrop-filter:none!important}';
  document.addEventListener('DOMContentLoaded', () => document.head.appendChild(st));
  const cr = CanvasRenderingContext2D.prototype.clearRect;
  CanvasRenderingContext2D.prototype.clearRect = function (...a) { n.canvas2d += 1; return cr.apply(this, a); };
})();`;

export async function openMock(session, { turns = 160, preload = '', query = '' } = {}) {
  const { client } = session;
  await client.send('Page.enable');
  if (preload) await client.send('Page.addScriptToEvaluateOnNewDocument', { source: preload });
  const loaded = new Promise((resolve) => { const off = client.on('Page.loadEventFired', () => { off(); resolve(); }); });
  let entry = path.join(HERE, 'mock-orca.html');
  if (query.includes('daemon=1')) {
    const renderer = path.join(session.profile, 'out', 'renderer');
    fs.mkdirSync(renderer, { recursive: true });
    fs.copyFileSync(entry, path.join(renderer, 'index.html'));
    entry = path.join(renderer, 'index.html');
  }
  await client.send('Page.navigate', { url: pathToFileURL(entry).href + '?turns=' + turns + query });
  await loaded;
}

export async function buildBundle(root = DEFAULT_ROOT, config = OWNER_CONFIG, now = Date.now()) {
  const { buildInjectionBundle } = await import(pathToFileURL(path.join(root, 'src', 'daemon.mjs')).href);
  // 只在内存里拼注入包，不读也不写 user-config.state.json
  return buildInjectionBundle({ rootDir: root.endsWith(path.sep) ? root : root + path.sep, config: { ...config }, telemetry: demoTelemetry(now), hostAliases: { cloudAliases: [], localAliases: [] } });
}
