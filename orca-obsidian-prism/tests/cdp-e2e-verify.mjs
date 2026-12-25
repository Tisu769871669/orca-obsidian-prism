import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { CDP_UNAVAILABLE, connectCdp, listOrcaPages, readOrcaCdpPort, summarizeCdpError } from '../src/cdp-client.mjs';
import { readLocalConfig } from '../src/local-config.mjs';
import { TELEMETRY_ENDPOINT } from '../src/quota-service.mjs';

// 全程在经典外观、中文界面下检查：后面等的光晕、波纹、底栏四项、试管和文案都是这一套
// 晨线另有 tests/horizon/pages.mjs
const BASE_TEST_CONFIG = {
  enabled: true,
  look: 'classic',
  language: 'zh',
  surfacePreset: 'auto',
  ambientIntensity: 1,
  auraStyle: 'vivid',
  accentTone: 'follow',
  cornerStyle: 'balanced',
  motionLevel: 'ultra',
  periodicPickerMode: 'standard',
  effortSlider: true,
  convAura: true,
  convRipple: true,
  streamChoreography: true,
  prismRim: true,
  glassSurface: true,
  smoothCaret: true,
  telemetryBar: true,
  modelBadge: true,
  compactAdvisor: true,
  mascot: 'r:c1,w1',
  mascotDock: 'composer',
  habitatMode: 'auto',
  showControlPill: true,
};

const ARTIFACTS = fileURLToPath(new URL('./artifacts/', import.meta.url));
const POOL_KEYS = ['gemini', 'claude', 'codex'];
const PICKER = '#ag-prism-periodic-picker-root[data-open="1"]';
const EFFORT = '#orca-prism-effort-popover[data-open="1"]';
const VIAL = '#orca-prism-vial-popover[data-open="1"]';
const TELE_MINI = '#orca-prism-tele-mini-popover[data-open="1"]';
const POPUP = '#orca-prism-ctrl-panel[data-open="1"], ' + [PICKER, EFFORT, VIAL, TELE_MINI].join(', ');
const MODE_SWITCH = '[data-orca-pp-mode-switch="1"]';
const FAB = '#orca-prism-ctrl-fab';
const MASTER = '#orca-prism-ctrl-panel input[data-k="enabled"]';
const CONV_RIPPLE = '#orca-prism-ctrl-panel input[data-k="convRipple"]';
const COMPACT_ADVISOR = '#orca-prism-ctrl-panel input[data-k="compactAdvisor"]';
const SURFACE_SELECT = '#orca-prism-ctrl-panel select[data-k="surfacePreset"]';
const ACCENT_SELECT = '#orca-prism-ctrl-panel select[data-k="accentTone"]';
const MINI_KEYCAP = '.ag-pp-mini-keycap';
const PRISM_SOURCE = /orca-prism-injected\.js|orca-(?:runtime|.+-bridge)\.js|\b(?:Obsidian Prism|Orca Prism)\b/i;
const SENSITIVE_KEY_RE = /"(?:user|email|token|cookie|oauthToken|secret|password|authorization|access_token|refresh_token|sessionKey|apiKey)"\s*:/i;
const SENSITIVE_VALUE_RE = /(?:^|\s)(?:bearer\s+|sk-ant-|sk-proj-|eyJ[A-Za-z0-9_-]{10,}\.|gh[pousr]_[A-Za-z0-9]{10,})/i;

// 仅白名单校验并剥离 commit 945ea79 引入的合法 CC Pro 账号展示邮箱（cc-pro.ccProAccounts[].email 与 ccProSources.{local,remote}.ccProAccounts[].email），
// 对其余任意路径的 email/user 以及全快照任意位置的 token/cookie/oauthToken/secret 等敏感字段保持零容忍拦截。
export function sanitizeAllowedCcProDisplayFields(snap) {
  const clone = structuredClone(snap);
  const checkDisplayEmail = (val, fieldLabel) => {
    assert.ok(val === null || val === undefined || typeof val === 'string', fieldLabel + ' 必须为字符串或 null');
    if (typeof val === 'string') {
      assert.doesNotMatch(val, SENSITIVE_VALUE_RE, fieldLabel + ' 不得包含凭据或令牌特征');
    }
  };
  const stripAccountsEmail = (pool, prefix) => {
    if (!pool || typeof pool !== 'object') return;
    if (Object.hasOwn(pool, 'ccProAccountEmail')) {
      checkDisplayEmail(pool.ccProAccountEmail, prefix + '.ccProAccountEmail');
    }
    if (!Array.isArray(pool.ccProAccounts)) return;
    for (let i = 0; i < pool.ccProAccounts.length; i += 1) {
      const acc = pool.ccProAccounts[i];
      if (!acc || typeof acc !== 'object' || !Object.hasOwn(acc, 'email')) continue;
      checkDisplayEmail(acc.email, `${prefix}.ccProAccounts[${i}].email`);
      delete acc.email;
    }
  };
  const ccPro = clone?.pools?.['cc-pro'];
  if (ccPro && typeof ccPro === 'object') {
    stripAccountsEmail(ccPro, 'pools.cc-pro');
    if (ccPro.ccProSources && typeof ccPro.ccProSources === 'object') {
      stripAccountsEmail(ccPro.ccProSources.remote, 'pools.cc-pro.ccProSources.remote');
      stripAccountsEmail(ccPro.ccProSources.local, 'pools.cc-pro.ccProSources.local');
    }
  }
  return clone;
}

export function assertSnapshotNoSensitiveFields(snap) {
  const sanitized = sanitizeAllowedCcProDisplayFields(snap);
  assert.doesNotMatch(JSON.stringify(sanitized), SENSITIVE_KEY_RE);
}

// 通过测试子进程旁路校验同一次真实请求，避免为了比对密集拉取接口。
function projectLive(raw) {
  const groups = raw?.quotas?.agy?.groups;
  function agy(name, ids) {
    const group = Array.isArray(groups)
      ? groups.find((entry) => entry?.name === name || entry?.label === name)
      : groups?.[name];
    return ids.map((id) => {
      const matched = group?.buckets?.find((entry) => entry.id === id);
      return matched ? Math.round(Math.min(1, Math.max(0, matched.remaining_fraction)) * 1000) / 10 : null;
    });
  }
  const codex = raw?.quotas?.codex?.windows ?? [];
  return {
    fetchedAt: raw?.quota_fetched_at ?? null,
    stale: Boolean(raw?.quota_stale),
    sessions: (Array.isArray(raw?.sessions) ? raw.sessions : []).map((s) => ({
      id: s.id, rawId: s.raw_id ?? String(s.id ?? '').replace(/^(agy|codex|claude):/, ''),
      turns: s.turns, cumulative: s.cache_hit_pct, last: s.last_turn_cache_hit_pct ?? null,
    })),
    speed: {
      tps: raw?.speed?.today_tps ?? raw?.speed?.avg_tps ?? null,
      ttftMs: raw?.speed?.today_ttft_ms ?? raw?.speed?.avg_ttft_ms ?? null,
    },
    percentages: {
      gemini: agy('Gemini Models', ['gemini-5h', 'gemini-weekly']),
      claude: agy('Claude and GPT models', ['3p-5h', '3p-weekly']),
      codex: ['5 hours', '7 days'].map((name) => {
        const remaining = codex.find((window) => window.name === name && window.lane !== 'images')?.remaining;
        return Number.isFinite(remaining) ? Math.round(Math.min(100, Math.max(0, remaining)) * 10) / 10 : null;
      }),
    },
  };
}

function observeDaemonFetch() {
  const originalFetch = globalThis.fetch;
  const endpoint = readLocalConfig().telemetryEndpoint || TELEMETRY_ENDPOINT;
  globalThis.fetch = async (url, options) => {
    const urlStr = String(url);
    if (!endpoint || !urlStr.startsWith(endpoint)) return originalFetch(url, options);
    try {
      const response = await originalFetch(url, options);
      return {
        ok: response.ok,
        status: response.status,
        async json() {
          const raw = await response.json();
          process.send({
            kind: 'telemetry',
            value: { ...projectLive(raw), liveParam: new URL(urlStr).searchParams.get('live') },
          });
          return raw;
        },
      };
    } catch (err) {
      const code = err.cause?.code;
      process.send({ kind: 'fetch-failed', value: /^[A-Z_]+$/.test(code ?? '') ? code : err.name });
      throw err;
    }
  };
}

function runOnce() {
  return new Promise((resolve, reject) => {
    let telemetry;
    let reason;
    const child = fork(fileURLToPath(new URL('../src/daemon.mjs', import.meta.url)), ['--once'], {
      execArgv: ['--import', import.meta.url],
      env: { ...process.env, ORCA_PRISM_E2E_CAPTURE: '1' },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true,
    });
    let output = '';
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8');
      stream.on('data', (part) => { output += part; });
    }
    child.on('message', ({ kind, value }) => {
      if (kind === 'telemetry') telemetry = value;
      if (kind === 'fetch-failed') reason = value;
    });
    child.once('error', reject);
    child.once('close', (status) => {
      if (status !== 0) reject(new Error('daemon.mjs --once 失败\n' + output));
      else resolve({ telemetry, reason, output });
    });
  });
}

async function evaluate(client, expression) {
  const result = await client.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  const details = result.exceptionDetails;
  if (details) {
    assert.fail('CDP 表达式执行失败：' + summarizeCdpError(details.exception?.description || details.text));
  }
  return result.result?.value;
}

const page = (client, fn, ...args) => evaluate(client, '(' + fn.toString() + ')(...' + JSON.stringify(args) + ')');

async function waitFor(client, fn, args, message, timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await page(client, fn, ...args);
    if (value) return value;
    await delay(100);
  }
  assert.fail(message);
}

async function click(client, selector) {
  const found = await page(client, (sel) => {
    const el = Array.from(document.querySelectorAll(sel)).find((candidate) => candidate.getClientRects().length);
    el?.click();
    return Boolean(el);
  }, selector);
  assert.equal(found, true, '找不到可点击控件 ' + selector);
}

async function closeOverlays(client) {
  await page(client, (panel, fab, picker, effort, vial) => {
    const debug = window.__orcaPrismDebug;
    debug?.closePeriodic?.();
    debug?.closeEffort?.();
    debug?.closeVial?.();
    debug?.closePanel?.();
    if (document.querySelector(panel + '[data-open="1"]')) document.querySelector(fab)?.click();
    if (document.querySelector([picker, effort, vial].join(','))) {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
      document.body.click();
    }
    const controlPanel = document.querySelector(panel);
    if (controlPanel?.classList.contains('is-open')) document.querySelector(fab)?.click();
  }, '#orca-prism-ctrl-panel', FAB, PICKER, EFFORT, VIAL);
}

async function screenshot(client, name) {
  await delay(220);
  const { data } = await client.send('Page.captureScreenshot', { format: 'png' });
  fs.mkdirSync(ARTIFACTS, { recursive: true });
  const bytes = Buffer.from(data, 'base64');
  assert.equal(bytes.subarray(1, 4).toString(), 'PNG');
  fs.writeFileSync(path.join(ARTIFACTS, name), bytes);
}

async function checkPopup(client) {
  await waitFor(client, () => {
    if (document.documentElement.getAttribute('data-orca-prism-popup-open') !== '1') return false;
    const stage = document.querySelector('#orca-prism-mascot-stage');
    if (!stage || !stage.getClientRects().length) return true;
    const style = getComputedStyle(stage);
    return style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0;
  }, [], '弹层打开后，弹层标记或宠物隐藏状态不正确');
}

async function checkBackend(client, live, reason) {
  const state = await page(client, () => ({
    version: window.__orcaPrismVersion,
    hash: window.__orcaPrismBundleHash,
    snapshot: window.__orcaPrismInitialTelemetry,
    alias: window.__orcaPrismLocalTelemetry === window.__orcaPrismInitialTelemetry,
    push: typeof window.__orcaPrismPushTelemetry,
  }));
  assert.ok(state.version, '运行时版本未挂载');
  assert.match(state.hash, /^[a-f0-9]{12}$/);
  assert.equal(state.alias, true);
  assert.equal(state.push, 'function');
  const snap = state.snapshot;
  assert.equal(snap.version, 2);
  const actualKeys = Object.keys(snap.pools || {});
  for (const id of POOL_KEYS) {
    assert.ok(actualKeys.includes(id), '缺少核心配额池 ' + id);
  }
  assert.ok(!actualKeys.includes('magpie:codex'), '不得生成重复的 magpie:codex 池');
  for (const id of actualKeys) {
    assert.ok(POOL_KEYS.includes(id) || id === 'cc-pro' || id.startsWith('magpie:'), '未知配额池键名 ' + id);
    const pool = snap.pools[id];
    assert.equal(pool.id, id);
    if (pool.kind === 'balance') {
      assert.equal(typeof pool.tabLabel, 'string');
    } else {
      assert.equal(pool.available, Boolean(pool.h5 || pool.weekly));
      for (const window of [pool.h5, pool.weekly]) {
        if (!window) continue;
        assert.ok(window.remainingPct >= 0 && window.remainingPct <= 100);
        assert.equal(window.usedPct, Math.round((100 - window.remainingPct) * 10) / 10);
      }
    }
  }
  if (Array.isArray(snap.poolOrder)) {
    assert.deepEqual(snap.poolOrder.slice(0, POOL_KEYS.length), POOL_KEYS);
  }
  assert.equal(snap.cacheHitPct, snap.usage.cacheHitPct);
  assertSnapshotNoSensitiveFields(snap);
  const actual = Object.fromEntries(POOL_KEYS.map((id) => [
    id, [snap.pools[id].h5?.remainingPct ?? null, snap.pools[id].weekly?.remainingPct ?? null],
  ]));
  if (!live) {
    assert.ok(['disk-cache', 'local-only'].includes(snap.source));
    assert.equal(snap.stale, true);
    console.log('CDP 热注入及离线降级结构通过，来源 ' + snap.source + '，接口状态 ' + (reason ?? '没有可比较响应') + '。');
    return null;
  }
  assert.equal(snap.source, 'telemetry-api');
  assert.equal(live.liveParam, '0', '启动/首次加载必须只读缓存请求 ?live=0，绝不主动触发 ?live=1');
  assert.equal(snap.stale, live.stale);
  assert.equal(snap.quotaFetchedAt, live.fetchedAt);
  assert.deepEqual(actual, live.percentages, '页面额度与同次接口响应不一致');
  assert.ok(Object.values(actual).every((windows) => windows.every(Number.isFinite)), '实时接口未提供全部六个配额窗口');
  console.log('三池独立核对通过，5h / 周剩余额度(%) ' + JSON.stringify(actual) + '，stale=' + snap.stale);
  if (new Set(Object.values(actual).map((windows) => JSON.stringify(windows))).size !== POOL_KEYS.length) {
    console.log('接口中存在相同配额值，各池仍已分别核对窗口来源。');
  }
  return snap;
}

async function checkCurrentCloud(client, live) {
  const state = await waitFor(client, () => {
    const d = window.__orcaPrismDebug?.getState?.();
    return d?.sessionContext?.isRemote && d?.sessionContext?.providerSessionId ? {
      providerSessionId: d.sessionContext.providerSessionId,
      sessionKv: d.sessionKv,
      speed: d.streamTelemetry,
      bar: document.querySelector('.op-tele-cache')?.textContent?.trim(),
    } : false;
  }, [], '目标云会话的 providerSessionId 未到达渲染器');
  const expected = live.sessions.find((entry) => entry.rawId === state.providerSessionId);
  if (!expected) {
    console.log('当前远端会话未在云端 sessions 列表返回（如 Claude Code / Hapi 会话），跳过精确 KV 对账: ' + state.providerSessionId);
    return;
  }
  const pct = (n) => Number.isFinite(n) ? n.toFixed(1) + '%' : '—';
  let mini;
  let speed;
  let vial;
  let settledBar;
  try {
    await click(client, '.op-tele-chip[data-tele-chip="cache"]');
    mini = await page(client, () => Object.fromEntries([...document.querySelectorAll(
      '#orca-prism-tele-mini-popover[data-kind="cache"] [data-mk]',
    )].map((el) => [el.getAttribute('data-mk'), el.textContent.trim()])));
    await click(client, '.op-tele-chip[data-tele-chip="speed"]');
    speed = await page(client, () => Object.fromEntries([...document.querySelectorAll(
      '#orca-prism-tele-mini-popover[data-kind="speed"] [data-mk]',
    )].map((el) => [el.getAttribute('data-mk'), el.textContent.trim()])));
    await click(client, '.op-tele-chip[data-tele-chip="speed"]');
    await page(client, () => window.__orcaPrismDebug?.openVial?.());
    vial = await page(client, () => Object.fromEntries([...document.querySelectorAll(
      '#orca-prism-vial-popover [data-v="cache"], #orca-prism-vial-popover [data-v="cacheKey"]',
    )].map((el) => [el.getAttribute('data-v'), el.textContent.trim()])));
  } finally {
    await closeOverlays(client);
  }
  const barText = '缓存 ' + pct(expected.cumulative);
  try {
    settledBar = await waitFor(client, (text) => {
      const rendered = document.querySelector('.op-tele-cache')?.textContent?.trim();
      return rendered === text ? rendered : false;
    }, [barText], '底栏缓存值未同步', 2500);
  } catch {
    settledBar = await page(client, () => document.querySelector('.op-tele-cache')?.textContent?.trim());
  }
  console.log('当次云端对账 ' + JSON.stringify({ expected, source: live.liveParam, kv: state.sessionKv,
    initialBar: state.bar, settledBar, mini, speed, vial, cloudSpeed: live.speed }));
  assert.equal(state.sessionKv.matchMethod, 'exact-id');
  assert.deepEqual(
    [state.sessionKv.cacheHitPct, state.sessionKv.lastHitPct, state.sessionKv.turns, state.sessionKv.source],
    [expected.cumulative, expected.last, expected.turns, 'cloud-session'],
  );
  assert.equal(settledBar, barText);
  // 迷你小卡可选追加「缓存读取 / 缓存写入」分项行，核心三项口径保持不变
  assert.deepEqual(
    { cum: mini.cum, last: mini.last, source: mini.source },
    { cum: pct(expected.cumulative), last: pct(expected.last), source: '云端会话 · ' + expected.turns + ' 轮' },
  );
  assert.equal(vial.cacheKey, '缓存命中 (本会话)');
  assert.equal(vial.cache, pct(expected.cumulative) + (expected.last === null ? '' : ' · 末轮 ' + pct(expected.last)));
  // 速率严格按会话作用域隔离：全局云端均值只允许出现在小卡参考注记中，绝不冒充本会话速率
  assert.notEqual(state.speed.speedSource, 'cloud-avg', '速率来源不得回退全局云端均值');
  assert.notEqual(speed['speed-source'], '云端均值', '速率小卡来源不得为云端均值');
  if (state.speed.speedSource === 'idle') {
    assert.ok(['待机', '生成中'].includes(speed.tps), '本会话无实测时最近速率应为待机 / 生成中: ' + speed.tps);
  }
}

async function checkFull(client, snapshot, { cachedOnly = false } = {}) {
  const openPicker = async () => {
    await click(client, MINI_KEYCAP);
    await waitFor(client, (sel) => document.querySelector(sel) !== null, [PICKER], '元素周期表未打开');
  };
  const verifyGl = (selector, parent = '') => page(client, (sel, root) => {
    const canvas = document.querySelector(root ? root + ' ' + sel : sel);
    const gl = canvas?.getContext('webgl2');
    return Boolean(gl && !gl.isContextLost() && canvas.width && canvas.height);
  }, selector, parent);

  await closeOverlays(client);
  await screenshot(client, '01-main-on.png');

  // 验收打开顶部右上角 Prism 设置面板时，若未与宠物宿主矩形重叠则像素宠物全程保持清晰可见（所见即所得调参/投喂）
  await click(client, FAB);
  await delay(180);
  const panelMascotCheck = await waitFor(client, () => {
    const panel = document.querySelector('#orca-prism-ctrl-panel[data-open="1"]');
    const stage = document.querySelector('#orca-prism-mascot-stage');
    if (!panel || !stage) return false;
    const pr = panel.getBoundingClientRect();
    const mr = stage.getBoundingClientRect();
    if (pr.width <= 0 || mr.width <= 0) return false;
    const overlaps = !(pr.right + 4 <= mr.left || pr.left - 4 >= mr.right || pr.bottom + 4 <= mr.top || pr.top - 4 >= mr.bottom);
    const cs = getComputedStyle(stage);
    return {
      overlaps,
      popupOpenAttr: document.documentElement.getAttribute('data-orca-prism-popup-open'),
      display: cs.display,
      visibility: cs.visibility,
      opacity: Number(cs.opacity),
      panelRect: { left: Math.round(pr.left), top: Math.round(pr.top), right: Math.round(pr.right), bottom: Math.round(pr.bottom) },
      mascotRect: { left: Math.round(mr.left), top: Math.round(mr.top), right: Math.round(mr.right), bottom: Math.round(mr.bottom) },
    };
  }, [], '打开顶部 Prism 设置面板后未检测到面板或宠物宿主');
  if (!panelMascotCheck.overlaps) {
    assert.notEqual(panelMascotCheck.popupOpenAttr, '1', '顶部设置面板未遮挡宠物时不应触发宠物避让隐藏: ' + JSON.stringify(panelMascotCheck));
    assert.notEqual(panelMascotCheck.display, 'none', '打开顶部设置面板时宠物不应 display:none');
    assert.notEqual(panelMascotCheck.visibility, 'hidden', '打开顶部设置面板时宠物不应 visibility:hidden');
    assert.ok(panelMascotCheck.opacity > 0.8, '打开顶部设置面板时宠物不透明度应 > 0.8: ' + JSON.stringify(panelMascotCheck));
  }
  await click(client, '#orca-prism-ctrl-panel [data-act="feed"]');
  await screenshot(client, '22-panel-open-mascot-visible.png');
  console.log('顶部 Prism 设置面板打开时像素宠物几何避让验收通过: ' + JSON.stringify(panelMascotCheck));
  await click(client, FAB);
  await waitFor(client, () => document.querySelector('#orca-prism-ctrl-panel[data-open="1"]') === null, [], '顶部 Prism 设置面板未收起');

  // 验收原生模型按钮内嵌 1 个品牌晶格图标（✦）+ 1 个周期表元素方标（如 10Ne），严格内联零重复零溢出
  const modelPrefix = await waitFor(client, () => {
    const btn = window.__orcaPrismHostBridge?.findVisibleModelButton?.(document);
    if (!btn) return false;
    const glyphs = [...btn.querySelectorAll('.op-official-glyph-wrap.ag-cs-model-glyph')];
    const keycaps = [...btn.querySelectorAll('.ag-pp-mini-keycap')];
    if (glyphs.length !== 1 || keycaps.length !== 1) return false;
    const g = glyphs[0];
    const k = keycaps[0];
    const btnRect = btn.getBoundingClientRect();
    const gRect = g.getBoundingClientRect();
    const kRect = k.getBoundingClientRect();
    return {
      glyphCount: glyphs.length,
      keycapCount: keycaps.length,
      glyphHasSvg: Boolean(g.querySelector('svg')),
      glyphPos: getComputedStyle(g).position,
      keycapPos: getComputedStyle(k).position,
      orderOk: g.parentNode === btn && k.parentNode === btn && g.nextSibling === k,
      keycapText: k.textContent.trim(),
      brand: g.getAttribute('data-brand'),
      tier: g.getAttribute('data-tier'),
      insideBounds: gRect.left >= btnRect.left - 2 && kRect.right <= btnRect.right + 2 && gRect.height <= btnRect.height + 2,
    };
  }, [], '原生模型按钮未同时内嵌 1 个晶格图标与 1 个周期表元素方标');
  assert.equal(modelPrefix.glyphCount, 1);
  assert.equal(modelPrefix.keycapCount, 1);
  assert.equal(modelPrefix.glyphHasSvg, true, '晶格图标缺少 SVG');
  assert.equal(modelPrefix.glyphPos, 'static', '晶格图标禁止使用 fixed/absolute 悬浮定位');
  assert.equal(modelPrefix.keycapPos, 'static', '元素方标禁止使用 fixed/absolute 悬浮定位');
  assert.equal(modelPrefix.orderOk, true, '晶格图标与元素方标顺序应为 ✦ + [元素标]');
  assert.equal(modelPrefix.insideBounds, true, '模型按钮前缀存在溢出');
  console.log('原生模型按钮内嵌前缀验收通过: ' + JSON.stringify(modelPrefix));

  // 验收 1:1 无框微遥测流 4 个独立可点按钮（平时裸排无框、悬停 420ms 不弹窗、点击各自互斥展开且仅激活当前项）
  const readChipStates = () => page(client, () => {
    const chips = [...document.querySelectorAll('.op-telemetry-strip button.op-tele-chip[data-tele-chip]')];
    return Object.fromEntries(chips.map((b) => [b.getAttribute('data-tele-chip'), b.getAttribute('aria-expanded')]));
  });
  const assertOnlyExpanded = async (expectedKind, label) => {
    const map = await readChipStates();
    for (const k of ['quota', 'speed', 'cache', 'ctx']) {
      assert.equal(map[k], k === expectedKind ? 'true' : 'false', `${label}：仅 ${expectedKind || '无'} 应激活，实际 ${JSON.stringify(map)}`);
    }
  };

  const streamLayout = await waitFor(client, () => {
    const strip = document.querySelector('.op-telemetry-strip.ag-v2-telemetry-stream');
    const chips = [...(strip?.querySelectorAll('button.op-tele-chip[data-tele-chip]') || [])];
    const trigger = strip?.querySelector('.op-ctx-trigger.ag-v2-ctx-trigger');
    const ring = trigger?.querySelector('svg.op-ring-svg circle.op-ring-arc');
    if (!strip || chips.length !== 4 || !trigger || !ring) return false;
    const cs = getComputedStyle(strip);
    const chipMeta = chips.map((b) => {
      const r = b.getBoundingClientRect();
      return {
        kind: b.getAttribute('data-tele-chip'),
        text: b.textContent.trim(),
        expanded: b.getAttribute('aria-expanded'),
        bg: getComputedStyle(b).backgroundColor,
        cx: Math.round(r.left + r.width / 2),
        cy: Math.round(r.top + r.height / 2),
      };
    });
    return {
      borderWidth: cs.borderTopWidth,
      bg: cs.backgroundColor,
      chipKinds: chipMeta.map((c) => c.kind),
      chips: chipMeta,
      quotaText: strip.querySelector('.op-tele-quota')?.textContent?.trim() || '',
      quotaVal: strip.querySelector('.op-tele-quota .op-tele-quota-val')?.textContent?.trim() || strip.querySelector('.op-tele-quota')?.textContent?.trim() || '',
      quotaTag: strip.querySelector('.op-tele-quota .op-tele-pool-tag')?.textContent?.trim() || '',
      quotaState: strip.querySelector('.op-tele-quota')?.getAttribute('data-state') || 'ok',
      quotaKind: strip.querySelector('.op-tele-quota')?.getAttribute('data-pool-kind') || 'window',
      speedText: strip.querySelector('.op-tele-speed')?.textContent?.trim() || '',
      cacheText: strip.querySelector('.op-tele-cache')?.textContent?.trim() || '',
      ctxPct: trigger.querySelector('.op-ctx-pct')?.textContent?.trim() || '',
    };
  }, [], '无框微遥测流 4 项独立按钮未完整挂载');
  assert.equal(streamLayout.borderWidth, '0px', '底栏遥测流应为无外框样式: ' + streamLayout.borderWidth);
  assert.deepEqual(streamLayout.chipKinds, ['quota', 'speed', 'cache', 'ctx'], '4 项独立按钮顺序异常');
  if (streamLayout.quotaKind === 'balance') {
    assert.match(streamLayout.quotaVal, /^\S+\s+(?:[$¥￥]-?\d+(?:\.\d+)?|7日\s+[$¥￥]-?\d+(?:\.\d+)?|—|待读取|加载中|同步中|未接入)$/, '余额型遥测流配额标签格式异常: ' + streamLayout.quotaText);
  } else {
    // 窗口池：渠道标签（Gemini / Claude / Codex / CC Pro …）+ 最紧窗口，或加载中 / 待读取 / 未接入 / 不可用分态（含 CC Pro 需代理 / 已过期）
    assert.match(streamLayout.quotaVal, /^(?:(?:5h|周)\s+\d+%|配额\s+—|—|待读取|加载中|同步中|未接入|不可达|待配置|未登录|需重登|需代理|已过期)$/, '无框遥测流配额标签格式异常: ' + streamLayout.quotaText);
    assert.ok(streamLayout.quotaTag.length > 0, '窗口池配额胶囊缺少渠道标签: ' + streamLayout.quotaText);
  }
  assert.match(streamLayout.ctxPct, /^(?:\d+%|—)$/, '环形触发按钮百分比格式异常（无统计时应为 —）: ' + streamLayout.ctxPct);
  // 校验配额按钮显示更紧窗口规则（weekly < h5 显示周，否则显示 5h）
  if (snapshot?.pools) {
    const activePoolId = await page(client, () => document.querySelector('.op-tele-quota')?.getAttribute('data-pool') || 'gemini');
    const p = snapshot.pools[activePoolId];
    if (p?.available && typeof p.h5?.remainingPct === 'number' && typeof p.weekly?.remainingPct === 'number') {
      const expectedPrefix = p.weekly.remainingPct < p.h5.remainingPct ? '周 ' : '5h ';
      assert.ok(streamLayout.quotaVal.startsWith(expectedPrefix), `配额按钮应展示更紧窗口（期望前缀 ${expectedPrefix}，实际 ${streamLayout.quotaText}）`);
    }
  }
  await assertOnlyExpanded(null, '初始空闲态');

  // 逐一悬停全部 4 个按钮并等待 420ms，断言绝不自动弹出任何弹窗
  for (const c of streamLayout.chips) {
    await client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: c.cx, y: c.cy });
    await page(client, (kind) => {
      const btn = document.querySelector(`.op-tele-chip[data-tele-chip="${kind}"]`);
      btn?.dispatchEvent(new MouseEvent('mouseenter', { bubbles: false }));
      btn?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    }, c.kind);
  }
  await delay(420);
  const afterHover = await page(client, (vSel, mSel) => ({
    vialOpen: document.querySelector(vSel) !== null,
    miniOpen: document.querySelector(mSel) !== null,
  }), VIAL, TELE_MINI);
  assert.equal(afterHover.vialOpen, false, '悬停底栏遥测按钮不应自动弹出试管弹窗');
  assert.equal(afterHover.miniOpen, false, '悬停底栏遥测按钮不应自动弹出迷你小卡');
  await assertOnlyExpanded(null, '悬停 420ms 后');
  // 悬停验证结束后将指针移回安全空白区，确保后续截图仅展示当前激活项亮框
  await client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 12, y: 12 });

  // ① 点击配额按钮 -> 展开完整试管弹窗，且仅 quota 项高亮
  await click(client, '.op-tele-chip[data-tele-chip="quota"]');
  await waitFor(client, (sel) => document.querySelector(sel) !== null, [VIAL], '点击配额按钮未展开试管弹窗');
  assert.equal(await page(client, (sel) => document.querySelector(sel) !== null, TELE_MINI), false, '点击配额按钮不应同时展开迷你小卡');
  await assertOnlyExpanded('quota', '点击 ① 配额按钮后');

  // ② 点击速率按钮 -> 互斥关闭试管并展开「吞吐速率」迷你小卡，且仅 speed 项高亮
  await click(client, '.op-tele-chip[data-tele-chip="speed"]');
  const speedMini = await waitFor(client, (vSel, mSel) => {
    const mini = document.querySelector(mSel);
    if (!mini || document.querySelector(vSel) !== null) return false;
    if (mini.getAttribute('data-kind') !== 'speed') return false;
    const rows = [...mini.querySelectorAll('.op-mini-row')].map((r) => [
      r.querySelector('.op-mini-k')?.textContent?.trim(),
      r.querySelector('.op-mini-v')?.textContent?.trim(),
    ]);
    return {
      title: mini.querySelector('.op-mini-title')?.textContent?.trim(),
      width: Math.round(mini.getBoundingClientRect().width),
      rows,
    };
  }, [VIAL, TELE_MINI], '点击速率按钮未互斥展开吞吐速率迷你小卡');
  assert.equal(speedMini.title, '吞吐速率', '速率迷你小卡标题应为 吞吐速率');
  assert.ok(speedMini.width >= 250 && speedMini.width <= 300, '速率迷你小卡宽度应在 260-296px 范围: ' + speedMini.width);
  const speedKeys = speedMini.rows.map((r) => r[0]);
  const validSpeedLayouts =
    JSON.stringify(speedKeys) === JSON.stringify(['首字延迟', '最近速率', '统计来源']) ||
    JSON.stringify(speedKeys) === JSON.stringify(['首包延迟', '首正文延迟', '最近速率', '统计来源']);
  assert.ok(validSpeedLayouts, '速率迷你小卡字段行异常: ' + JSON.stringify(speedMini.rows));
  await assertOnlyExpanded('speed', '点击 ② 速率按钮后');
  await screenshot(client, '18-mini-speed-popover.png');

  // ③ 点击缓存按钮 -> 互斥切换为「缓存命中」迷你小卡，且仅 cache 项高亮
  await click(client, '.op-tele-chip[data-tele-chip="cache"]');
  const cacheMini = await waitFor(client, (vSel, mSel) => {
    const mini = document.querySelector(mSel);
    if (!mini || document.querySelector(vSel) !== null) return false;
    if (mini.getAttribute('data-kind') !== 'cache') return false;
    const rows = [...mini.querySelectorAll('.op-mini-row')].map((r) => [
      r.querySelector('.op-mini-k')?.textContent?.trim(),
      r.querySelector('.op-mini-v')?.textContent?.trim(),
    ]);
    return {
      title: mini.querySelector('.op-mini-title')?.textContent?.trim(),
      rows,
    };
  }, [VIAL, TELE_MINI], '点击缓存按钮未切换为缓存命中迷你小卡');
  assert.equal(cacheMini.title, '缓存命中', '缓存迷你小卡标题应为 缓存命中');
  assert.deepEqual(
    cacheMini.rows.map((r) => r[0]).filter((k) => k !== '缓存读取' && k !== '缓存写入'),
    ['本会话累计', '最近一轮', '统计来源'],
    '缓存迷你小卡字段行异常: ' + JSON.stringify(cacheMini.rows),
  );
  await assertOnlyExpanded('cache', '点击 ③ 缓存按钮后');
  await screenshot(client, '19-mini-cache-popover.png');

  // 再次点击当前已激活的缓存按钮 -> 收起
  await click(client, '.op-tele-chip[data-tele-chip="cache"]');
  await waitFor(client, (sel) => document.querySelector(sel) === null, [TELE_MINI], '再点缓存按钮未收起缓存迷你小卡');
  await assertOnlyExpanded(null, '再点缓存按钮收起后');

  // 点击速率按钮展开后按 Escape 收起
  await click(client, '.op-tele-chip[data-tele-chip="speed"]');
  await waitFor(client, (sel) => document.querySelector(sel) !== null, [TELE_MINI], '再次点击速率按钮未展开');
  await page(client, () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
  });
  await waitFor(client, (sel) => document.querySelector(sel) === null, [TELE_MINI], '按 Escape 后迷你小卡未收起');
  await assertOnlyExpanded(null, 'Escape 收起迷你小卡后');

  // ④ 点击上下文环形触发器 -> 展开完整试管弹窗，仅 ctx 项高亮，并连贯验收双链路连接胶囊、手动刷新与 ①↔④ 焦点转移
  await click(client, '.op-tele-chip[data-tele-chip="ctx"]');
  await waitFor(client, (sel) => document.querySelector(sel) !== null, [VIAL], '点击环形触发器后试管弹窗未展开');
  await assertOnlyExpanded('ctx', '点击 ④ 上下文环后');

  // 实机验收双链路连接状态标签（[● 已连接] 与 [● 实体试管] 同行并排、实测 ms 延迟、手动重测、波动/断连态、关窗停定时器）
  try {
    const connOnline = await waitFor(client, () => {
      const pop = document.querySelector('#orca-prism-vial-popover[data-open="1"]');
      const chip = pop?.querySelector('.op-vial-conn-chip');
      const vialChip = pop?.querySelector('.op-vial-chip');
      const titleEl = pop?.querySelector('.op-vial-head-title');
      const dbg = window.__orcaPrismDebug?.getState?.()?.connectivity;
      if (!chip || !vialChip || !titleEl || !dbg || dbg.checking || dbg.checkedAt <= 0) return false;
      const cr = chip.getBoundingClientRect();
      const vr = vialChip.getBoundingClientRect();
      const tr = titleEl.getBoundingClientRect();
      return {
        status: dbg.status,
        label: chip.textContent.trim(),
        stateAttr: chip.getAttribute('data-state'),
        tooltip: chip.title,
        hasBinding: dbg.hasBinding,
        pollActive: dbg.pollActive,
        checkedAt: dbg.checkedAt,
        cloudMs: dbg.cloud?.latencyMs ?? null,
        cloudOk: Boolean(dbg.cloud?.ok),
        externalMs: dbg.external?.latencyMs ?? null,
        externalOk: Boolean(dbg.external?.ok),
        externalVia: dbg.external?.via ?? null,
        sameRow: Math.abs(cr.top - vr.top) <= 4 && Math.abs(cr.top - tr.top) <= 6,
        leftOfVialChip: cr.right <= vr.left + 1 && tr.right <= cr.left + 1,
      };
    }, [], '打开试管弹窗后双链路连接状态标签未返回实测结果', 10_000);
    assert.equal(connOnline.hasBinding, true, '未检测到 __orcaPrismCheckConnectivity CDP 绑定，请先升级守护进程');
    assert.equal(connOnline.pollActive, true, '试管打开期间 15s 轻测调度器应处于开启状态');
    assert.equal(connOnline.sameRow, true, '连接状态胶囊应与标题及实体试管保持单行对齐');
    assert.equal(connOnline.leftOfVialChip, true, '连接状态胶囊应位于标题右侧、实体试管左侧不挤压重叠');
    assert.equal(connOnline.status, 'online', '当前实机双链路应返回已连接: ' + JSON.stringify(connOnline));
    assert.equal(connOnline.stateAttr, 'online');
    assert.equal(connOnline.label, '已连接');
    assert.equal(connOnline.cloudOk, true);
    assert.equal(connOnline.externalOk, true);
    assert.ok(Number.isFinite(connOnline.cloudMs) && connOnline.cloudMs > 0, '缺少云端真实延迟 ms');
    assert.ok(Number.isFinite(connOnline.externalMs) && connOnline.externalMs > 0, '缺少外网真实延迟 ms');
    assert.match(connOnline.tooltip, /云端[^：]*：/);
    assert.match(connOnline.tooltip, /外网代理：.*\d+ms/);

    // 点击连接胶囊立即手动单飞重测
    const prevCheckedAt = connOnline.checkedAt;
    await click(client, '.op-vial-conn-chip');
    const rechecked = await waitFor(client, (prevTs) => {
      const dbg = window.__orcaPrismDebug?.getState?.()?.connectivity;
      if (!dbg || dbg.checking || dbg.checkedAt <= prevTs) return false;
      return {
        status: dbg.status,
        checkedAt: dbg.checkedAt,
        cloudMs: dbg.cloud?.latencyMs ?? null,
        externalMs: dbg.external?.latencyMs ?? null,
        externalVia: dbg.external?.via ?? null,
      };
    }, [prevCheckedAt], '点击连接状态胶囊未触发手动重测', 10_000);
    assert.equal(rechecked.status, 'online', '手动重测后双链路状态异常: ' + JSON.stringify(rechecked));
    console.log('双链路连接状态实机探测与重测验收通过: ' + JSON.stringify({ connOnline, rechecked }));
    await screenshot(client, '20-vial-conn-online-light.png');

    // 验证单侧异常 -> 波动中 & 双断 -> 已断连（截浅色断连对比度图）
    await page(client, () => {
      window.__orcaPrismDebug?.setConnectivityTestOverride?.({
        status: 'degraded',
        label: '波动中',
        tooltip: '云端遥测：正常 42ms｜外网代理：异常（超时）｜本机守护：在线（点击立即重测）',
      });
    });
    const degradedUi = await waitFor(client, () => {
      const chip = document.querySelector('#orca-prism-vial-popover .op-vial-conn-chip');
      return chip?.getAttribute('data-state') === 'degraded'
        ? { state: chip.getAttribute('data-state'), label: chip.textContent.trim() }
        : false;
    }, [], '单侧异常未切为波动中态');
    assert.equal(degradedUi.label, '波动中');

    await page(client, () => {
      window.__orcaPrismDebug?.setConnectivityTestOverride?.({
        status: 'offline',
        label: '已断连',
        tooltip: '云端遥测：异常（超时）｜外网代理：异常（不可达）｜本机守护：在线（点击立即重测）',
      });
    });
    const offlineUi = await waitFor(client, () => {
      const chip = document.querySelector('#orca-prism-vial-popover .op-vial-conn-chip');
      return chip?.getAttribute('data-state') === 'offline'
        ? { state: chip.getAttribute('data-state'), label: chip.textContent.trim() }
        : false;
    }, [], '双断模拟未切为已断连态');
    assert.equal(offlineUi.label, '已断连');
    await screenshot(client, '21-vial-conn-offline-light.png');
  } finally {
    await page(client, () => {
      window.__orcaPrismDebug?.setConnectivityTestOverride?.(null);
    });
  }

  // 实机验收试管弹窗手动刷新按钮（↻ 刷新）+ 实测时间 + 真实走守护进程 CDP 绑定拉取云端 ?live=1
  const refreshUi = await waitFor(client, () => {
    const pop = document.querySelector('#orca-prism-vial-popover[data-open="1"]');
    const btn = pop?.querySelector('.op-vial-refresh-btn');
    const timeEl = pop?.querySelector('[data-v="quotaTime"]');
    const tabsEl = pop?.querySelector('.op-vial-tabs');
    if (!btn || !timeEl || !tabsEl) return false;
    const br = btn.getBoundingClientRect();
    const tr = tabsEl.getBoundingClientRect();
    const dbg = window.__orcaPrismDebug?.getState?.()?.quotaRefresh || {};
    return {
      label: btn.textContent.trim(),
      disabled: btn.disabled,
      busy: btn.getAttribute('aria-busy'),
      timeText: timeEl.textContent.trim(),
      hasBinding: Boolean(dbg.hasBinding),
      quotaFetchedAt: dbg.quotaFetchedAt || null,
      noOverlapWithTabs: br.top >= tr.bottom - 1 || br.left >= tr.right - 1,
    };
  }, [], '试管弹窗手动刷新按钮或实测时间行未正确渲染');
  assert.equal(refreshUi.label, '刷新', '刷新按钮空闲文案应为 刷新');
  assert.equal(refreshUi.disabled, false, '刷新按钮空闲态应可点击');
  assert.equal(refreshUi.noOverlapWithTabs, true, '刷新按钮不应与三池切换栏重叠');
  assert.equal(refreshUi.hasBinding, true, '未检测到守护进程 __orcaPrismRefreshQuota CDP 绑定，请先平滑升级守护进程');

  if (!cachedOnly) {
    // 真实点击手动刷新按钮 -> 立即进入旋转禁用态 -> 等待云端 ?live=1 实测快照回传 -> 恢复可点击
    await click(client, '.op-vial-refresh-btn');
    const loadingState = await waitFor(client, () => {
      const btn = document.querySelector('#orca-prism-vial-popover .op-vial-refresh-btn');
      if (!btn) return false;
      const refreshing = btn.getAttribute('data-refreshing') === '1';
      const dbg = window.__orcaPrismDebug?.getState?.()?.quotaRefresh || {};
      // 若云端极快完成，允许直接落到 lastOkAt > 0
      if (refreshing) {
        return { seenLoading: true, disabled: btn.disabled, busy: btn.getAttribute('aria-busy'), label: btn.textContent.trim() };
      }
      if (dbg.lastOkAt > 0 && !dbg.refreshing) {
        return { seenLoading: false, fastCompleted: true, lastOkAt: dbg.lastOkAt };
      }
      return false;
    }, [], '点击手动刷新按钮后既未进入刷新中态也未完成刷新');
    if (loadingState.seenLoading) {
      assert.equal(loadingState.disabled, true, '刷新中按钮必须 disabled 防连点');
      assert.equal(loadingState.busy, 'true', '刷新中按钮必须设置 aria-busy="true"');
      assert.match(loadingState.label, /刷新中/, '刷新中文案应为 刷新中…');
    }
    const doneState = await waitFor(client, () => {
      const btn = document.querySelector('#orca-prism-vial-popover .op-vial-refresh-btn');
      const timeEl = document.querySelector('#orca-prism-vial-popover [data-v="quotaTime"]');
      const dbg = window.__orcaPrismDebug?.getState?.();
      const qr = dbg?.quotaRefresh;
      if (!btn || !timeEl || !qr || qr.refreshing) return false;
      if (!qr.lastOkAt && !qr.error) return false;
      return {
        ok: !qr.error && qr.lastOkAt > 0,
        error: qr.error,
        quotaFetchedAt: qr.quotaFetchedAt,
        disabled: btn.disabled,
        busy: btn.getAttribute('aria-busy'),
        label: btn.textContent.trim(),
        timeText: timeEl.textContent.trim(),
        geminiWeek: dbg?.telemetry?.pools?.gemini?.weekly?.remainingPct ?? null,
        claudeWeek: dbg?.telemetry?.pools?.claude?.weekly?.remainingPct ?? null,
        codexWeek: dbg?.telemetry?.pools?.codex?.weekly?.remainingPct ?? null,
      };
    }, [], '点击手动刷新按钮等待云端 ?live=1 返回超时', 52_000);
    assert.equal(doneState.ok, true, '实机点击手动刷新云端 ?live=1 失败: ' + JSON.stringify(doneState));
    assert.equal(doneState.disabled, false, '刷新完成后按钮应恢复可点击');
    assert.equal(doneState.busy, 'false', '刷新完成后 aria-busy 应恢复 false');
    assert.equal(doneState.label, '刷新', '刷新完成后文案应恢复 刷新');
    assert.match(doneState.timeText, /^实测\s+(?:\d{2}-\d{2}\s+)?\d{2}:\d{2}$/, '刷新完成后应展示实测时间: ' + doneState.timeText);
    assert.ok([doneState.geminiWeek, doneState.claudeWeek, doneState.codexWeek].every(Number.isFinite), '刷新完成后三池周配额应全部有效');
    console.log('手动刷新按钮实机 ?live=1 链路验收通过: ' + JSON.stringify({ loadingState, doneState }));
    // 手动刷新已更新云端最新实测三池快照，同步刷新后续试管池切换比对基准
    snapshot = (await page(client, () => window.__orcaPrismLocalTelemetry)) || snapshot;
    await screenshot(client, '17-vial-manual-refresh-light.png');
  }

  // 主弹窗打开态从 ④ 切到 ①：保持试管展开但高亮准确切至仅 quota
  await click(client, '.op-tele-chip[data-tele-chip="quota"]');
  await waitFor(client, (sel) => document.querySelector(sel) !== null, [VIAL], '从上下文环切到配额按钮后试管弹窗意外关闭');
  await assertOnlyExpanded('quota', '主弹窗打开态从 ④ 切到 ① 后');
  // 再次点击当前激活的 ① 配额按钮 -> 收起
  await click(client, '.op-tele-chip[data-tele-chip="quota"]');
  await waitFor(client, (sel) => document.querySelector(sel) === null, [VIAL], '再次点击激活态配额按钮后试管弹窗未收起');
  await assertOnlyExpanded(null, '再次点击激活态配额按钮收起后');
  await click(client, '.op-tele-chip[data-tele-chip="ctx"]');
  await waitFor(client, (sel) => document.querySelector(sel) !== null, [VIAL], '点击展开试管弹窗失败');
  await page(client, () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
  });
  await waitFor(client, (sel) => document.querySelector(sel) === null, [VIAL], '按 Escape 后试管弹窗未收起');
  await assertOnlyExpanded(null, 'Escape 收起试管后');
  assert.equal(
    await page(client, () => window.__orcaPrismDebug?.getState?.()?.connectivity?.pollActive),
    false,
    '试管关闭后应彻底停止 15s 双链路连接探测定时器'
  );
  console.log('4 项独立按钮互斥点击与双迷你小卡回归验收通过: ' + JSON.stringify({
    quotaText: streamLayout.quotaText,
    speedMini,
    cacheMini,
  }));
  await openPicker();
  const mode = await page(client, (sel) => document.querySelector(sel)?.textContent || '', PICKER + ' ' + MODE_SWITCH);
  if (mode.includes('切至 2D')) await click(client, PICKER + ' ' + MODE_SWITCH);
  await waitFor(client, (sel) => {
    const root = document.querySelector(sel);
    const required = [[1, 'H'], [2, 'He'], [6, 'C'], [10, 'Ne'], [18, 'Ar']];
    return required.every(([z, symbol]) => root?.querySelector(
      '.ag-pp2d-cell[data-z="' + z + '"][data-symbol="' + symbol + '"]',
    )) && Boolean(root.querySelector('.ag-pp2d-aux-list .ag-pp2d-aux-btn'));
  }, [PICKER], '2D 核心元素或辅盘模型缺失');
  await checkPopup(client);
  await screenshot(client, '02-periodic-2d.png');

  await click(client, PICKER + ' ' + MODE_SWITCH);
  await waitFor(client, (sel) => document.querySelector(
    sel + '[data-gl-stage="1"] canvas.ag-pp-gl-canvas',
  ) !== null, [PICKER], '3D 键盘未挂载');
  assert.equal(await verifyGl('canvas.ag-pp-gl-canvas', PICKER), true, '3D 键盘 WebGL2 不可用');
  await checkPopup(client);
  await screenshot(client, '03-periodic-3d.png');
  await click(client, PICKER + ' ' + MODE_SWITCH);
  await waitFor(client, (sel) => document.querySelector(sel + ' .ag-pp2d-cell') !== null, [PICKER], '未切回 2D 周期表');
  await closeOverlays(client);
  await waitFor(client, () => {
    const stage = document.querySelector('#orca-prism-mascot-stage');
    if (!stage) return false;
    const cs = getComputedStyle(stage);
    return document.documentElement.getAttribute('data-orca-prism-popup-open') !== '1'
      && cs.display !== 'none'
      && cs.visibility !== 'hidden'
      && Number(cs.opacity) > 0.8;
  }, [], '遮挡型弹窗关闭后像素宠物未立即恢复可见');

  // 断言输入框底栏不再多出独立思考强度按钮
  assert.equal(await page(client, () => document.querySelector('.op-effort-trigger')), null, '输入框底栏不应再出现独立思考强度按钮');

  // 验收 Orca 原生模型下拉底部的「推理强度」整行通栏水晶轨替换（同时兼容新版 [data-option-id="effort"] 胶囊滑块与旧版 button[role="radio"] 单选组）
  await page(client, () => {
    window.__orcaPrismHostBridge?.readOrcaFiberState?.()?.onOpenChange?.(true);
  });
  try {
    const nativeLayout = await waitFor(client, () => {
      const dlgs = [...document.querySelectorAll('[role="dialog"]')].filter((d) => d.id !== 'orca-prism-effort-popover');
      const modelDlg = dlgs.find((d) =>
        [...d.querySelectorAll('input')].some((i) =>
          /搜索.*模型|search.*model/i.test(i.getAttribute('placeholder') || i.getAttribute('aria-label') || '')
        )
      );
      if (!modelDlg) return false;
      const hasSlider = Boolean(
        modelDlg.querySelector('[data-option-id="effort"] [role="slider"], [data-option-id="effort"] input[type="range"]')
      );
      const hasRadios = modelDlg.querySelectorAll('button[role="radio"]').length >= 2;
      if (!hasSlider && !hasRadios) return { noNativeEffort: true };
      const host =
        modelDlg.querySelector('[data-orca-prism-native-effort-host="1"]') ||
        document.querySelector('[data-orca-prism-native-effort-host="1"]');
      const slot = host?.querySelector('[data-orca-prism-effort-slot="1"]');
      const hiddenCtrl = host?.querySelector('[data-orca-prism-native-effort-control="1"]');
      const chips = [...(slot?.querySelectorAll('.op-effort-chip') || [])].map((el) => el.textContent.trim());
      if (!host || !slot || !hiddenCtrl || !chips.length) return false;
      const hostRect = host.getBoundingClientRect();
      const slotRect = slot.getBoundingClientRect();
      if (hostRect.width < 220 || slotRect.width < 200) return false;
      return {
        mode: host.getAttribute('data-orca-prism-native-effort-mode') || '',
        hostWidth: Math.round(hostRect.width),
        slotWidth: Math.round(slotRect.width),
        slotHeight: Math.round(slotRect.height),
        ctrlDisplay: getComputedStyle(hiddenCtrl).display,
        chips,
        crystalMode: window.__orcaPrismDebug?.getState?.()?.effort?.nativeCrystalMode || '',
      };
    }, [], '原生模型下拉底部星空水晶推理轨未整行挂载');
    if (nativeLayout.noNativeEffort) {
      console.log('当前模型下拉未渲染原生推理强度控件（如无推理档位模型列表），跳过原生通栏替换验收。');
    } else {
      assert.ok(nativeLayout.slotWidth >= nativeLayout.hostWidth - 12, '原生下拉推理强度槽位未占满通栏宽度: ' + JSON.stringify(nativeLayout));
      assert.ok(nativeLayout.slotHeight >= 72, '原生下拉推理强度槽位高度疑似被外层固定高度截断: ' + JSON.stringify(nativeLayout));
      assert.equal(nativeLayout.ctrlDisplay, 'none', '原生重复推理强度控件未被隐藏');
      const nativeAdaptive = nativeLayout.chips.findIndex((item) => /自适应|adaptive/i.test(item));
      if (nativeAdaptive >= 0) assert.equal(nativeAdaptive, 0);
      assert.match(nativeLayout.crystalMode, /^webgl2$/i, '原生下拉推理水晶条未启用 WebGL2');
      assert.equal(await verifyGl('canvas[data-orch-crystal-canvas]', '[data-orca-prism-effort-slot="1"]'), true, '原生下拉水晶条 WebGL2 不可用');
      await checkPopup(client);
      await screenshot(client, '04-native-model-effort.png');
      console.log('原生模型下拉推理强度通栏替换验证通过: ' + JSON.stringify(nativeLayout));
    }
  } finally {
    await page(client, () => {
      window.__orcaPrismHostBridge?.readOrcaFiberState?.()?.onOpenChange?.(false);
    });
    await delay(180);
  }

  // 验收右上角 Prism 控制面板内的「打开推理水晶轨」快捷入口仍可用
  await click(client, FAB);
  await click(client, '#orca-prism-ctrl-panel [data-act="effort"]');
  const chips = await waitFor(client, (sel) => {
    const items = [...document.querySelectorAll(sel + ' .op-effort-chip')].map((el) => el.textContent.trim());
    return items.length ? items : false;
  }, [EFFORT], '控制面板推理强度浮层未挂载');
  const adaptive = chips.findIndex((item) => /自适应|adaptive/i.test(item));
  if (adaptive >= 0) assert.equal(adaptive, 0);
  await waitFor(client, () => /^webgl2$/i.test(window.__orcaPrismDebug?.getState?.()?.effort?.crystalMode), [],
    '推理强度切面水晶条未启用 WebGL2');
  assert.equal(await verifyGl('canvas[data-orch-crystal-canvas]', EFFORT), true, '推理强度水晶条 WebGL2 不可用');
  await checkPopup(client);
  await screenshot(client, '04-effort-slider.png');
  await closeOverlays(client);

  await click(client, FAB);
  await click(client, '#orca-prism-ctrl-panel [data-act="vial"]');
  await waitFor(client, (sel) => document.querySelector(sel) !== null, [VIAL], '实体试管未打开');
  await checkPopup(client);

  // 验收会话级 KV 缓存命中率（本机当前会话真实命中率，绝不与云端 periods.today 串线）
  const kvCheck = await page(client, (sel) => {
    const root = document.querySelector(sel);
    const dbg = window.__orcaPrismDebug?.getState?.();
    const stripText = document.querySelector('.op-telemetry-strip')?.textContent?.trim() || '';
    const cacheKey = root?.querySelector('[data-v="cacheKey"]')?.textContent?.trim() || '';
    const cacheVal = root?.querySelector('[data-v="cache"]')?.textContent?.trim() || '';
    const kvRow = root?.querySelector('[data-v="cache"]')?.closest('.op-vial-kv-row');
    const rowRect = kvRow?.getBoundingClientRect?.();
    const valRect = root?.querySelector('[data-v="cache"]')?.getBoundingClientRect?.();
    const blankCheck = window.__orcaPrismSessionKv?.formatCacheHitDisplay?.(
      window.__orcaPrismSessionKv?.resolveSessionKv?.(
        {
          sessionId: 'e2e-blank-session',
          agent: dbg?.sessionContext?.agent || 'antigravity',
          modelRaw: dbg?.sessionContext?.modelRaw || 'Gemini 4 Neon',
          worktreePath: dbg?.sessionContext?.worktreePath || '',
          isRemote: false,
          usedTokens: 0,
          hasContextData: false,
          isWorking: false,
          hasMessages: false,
          transcriptTextLen: 0,
        },
        dbg?.telemetry?.sessionCatalog
      ),
      dbg?.telemetry?.global7dCacheHitPct
    );
    return {
      sessionKv: dbg?.sessionKv,
      sessionContext: dbg?.sessionContext,
      cacheHitDisplay: dbg?.cacheHitDisplay,
      todayGlobalCachePct: dbg?.telemetry?.usage?.cacheHitPct ?? null,
      stripText,
      cacheKey,
      cacheVal,
      rowHeight: rowRect ? Math.round(rowRect.height) : 0,
      valHeight: valRect ? Math.round(valRect.height) : 0,
      blankCheck,
    };
  }, VIAL);
  if (kvCheck.sessionKv?.matched) {
    assert.equal(kvCheck.cacheKey, '缓存命中 (本会话)', '试管缓存命中行未标注「本会话」来源: ' + kvCheck.cacheKey);
    assert.match(kvCheck.cacheVal, /^\d+\.\d%(?:\s*·\s*末轮\s*\d+\.\d%)?$/, '试管缓存命中展示格式异常: ' + kvCheck.cacheVal);
    assert.ok(kvCheck.valHeight > 0 && kvCheck.valHeight <= 24, '试管缓存命中数值发生异常换行: ' + kvCheck.valHeight);
    assert.ok(
      kvCheck.stripText.includes('缓存 ' + kvCheck.sessionKv.cacheHitPct.toFixed(1) + '%'),
      '底栏无框遥测流未显示本会话真实缓存命中率: strip=' + kvCheck.stripText + ', kv=' + JSON.stringify(kvCheck.sessionKv)
    );
  } else {
    assert.equal(kvCheck.sessionContext?.isRemote && kvCheck.sessionContext?.agent === 'claude', true, '当前活跃会话未匹配到真实会话 KV: ' + JSON.stringify(kvCheck));
    console.log('当前活跃会话为远端 Claude/Magpie 会话（尚未纳入云端 KV 目录），跳过精确 KV 数值断言。');
  }
  assert.equal(kvCheck.blankCheck?.source, 'blank', '空白 0 轮会话未走 blank 分支');
  assert.equal(kvCheck.blankCheck?.valueText, '—', '空白 0 轮会话不应回退全局均值');
  assert.equal(kvCheck.blankCheck?.barPct, null, '空白 0 轮会话底栏不应展示假 KV');
  console.log('会话级 KV 缓存命中实机验收通过: ' + JSON.stringify({
    scope: kvCheck.sessionKv.scope,
    source: kvCheck.sessionKv.source,
    matchedId: kvCheck.sessionKv.matchedId,
    cumHitPct: kvCheck.sessionKv.cacheHitPct,
    lastHitPct: kvCheck.sessionKv.lastHitPct,
    todayGlobalCachePct: kvCheck.todayGlobalCachePct,
    cacheKey: kvCheck.cacheKey,
    cacheVal: kvCheck.cacheVal,
    stripText: kvCheck.stripText,
  }));

  for (const [index, id] of POOL_KEYS.entries()) {
    const tab = VIAL + ' [data-tab="' + id + '"]';
    await click(client, tab);
    const display = await waitFor(client, (sel, selected) => {
      const root = document.querySelector(sel);
      const active = document.querySelector(selected);
      if (!(active?.getAttribute('data-active') === '1' || active?.getAttribute('aria-selected') === 'true')) return false;
      return ['h5Val', 'weekVal'].map((key) => root.querySelector('[data-v="' + key + '"]')?.textContent?.trim() ?? '');
    }, [VIAL, tab], '试管标签未切换 ' + id);
    const expected = [snapshot.pools[id].h5?.remainingPct, snapshot.pools[id].weekly?.remainingPct];
    for (const [slot, label] of display.entries()) {
      const match = label.match(/(\d+(?:\.\d+)?)\s*%/);
      assert.equal(match ? Number(match[1]) : null, expected[slot], id + ' 的试管配额窗口显示错误');
    }
    await screenshot(client, '0' + (index + 5) + '-vial-' + id + '.png');
  }

  // 动态多池 Tab 与 Magpie 余额型视图（当前余额 + 7日实扣）明/暗双模式验收与截屏
  const hadLiveHapi = Boolean(snapshot?.pools?.['magpie:hapi']);
  const prevSnapshotJson = JSON.stringify(snapshot);
  try {
    if (!hadLiveHapi) {
      await page(client, (baseSnap) => {
        const next = structuredClone(baseSnap);
        next.pools = {
          ...(next.pools || {}),
          'magpie:hapi': {
            id: 'magpie:hapi',
            magpieId: 'hapi',
            kind: 'balance',
            label: 'Hapi',
            tabLabel: 'Hapi',
            provider: 'Hapi · Magpie API',
            available: true,
            balanceDisplay: '$95.74',
            balanceValue: 95.74,
            currency: 'USD',
            currencySymbol: '$',
            cost7dActual: 3.88,
            cost7dDisplay: '$3.88',
            cost7dCurrency: 'USD',
            cost7dSource: 'provider_actual',
            cost7dCalls: 49,
            costTodayDisplay: '$2.45',
            last: true,
            models: ['hapi/claude-opus-5-5', 'hapi/claude-sonnet-5-5'],
            matchTokens: ['hapi'],
          },
          'magpie:deepseek': {
            id: 'magpie:deepseek',
            magpieId: 'deepseek',
            kind: 'balance',
            label: 'DeepSeek',
            tabLabel: 'DS',
            provider: 'DeepSeek · Magpie API',
            available: true,
            balanceDisplay: '¥1514.16',
            balanceValue: 1514.16,
            currency: 'CNY',
            currencySymbol: '¥',
            cost7dActual: 1.25,
            cost7dDisplay: '$1.25',
            cost7dCurrency: 'USD',
            cost7dSource: 'magpie_usage',
            cost7dCalls: 18,
            last: false,
            models: ['deepseek/deepseek-chat'],
            matchTokens: ['deepseek'],
          },
          'cc-pro': {
            id: 'cc-pro',
            magpieId: null,
            kind: 'window',
            label: 'Claude Code',
            tabLabel: 'CC Pro',
            provider: 'Claude Code · Official',
            available: true,
            ccProStatus: 'ok',
            ccProError: null,
            h5: { remainingPct: 92, usedPct: 8, resetAt: null, resetText: '3h 10m' },
            weekly: { remainingPct: 78, usedPct: 22, resetAt: null, resetText: '4d 15h' },
            models: [],
            matchTokens: [],
          },
        };
        next.poolOrder = ['gemini', 'claude', 'codex', 'cc-pro', 'magpie:hapi', 'magpie:deepseek'];
        window.__orcaPrismPushTelemetry?.(next);
      }, snapshot);
    }

    // 检查两行重构后 .op-vial-quota-left（如 AGY · Claude & GPT）单行不换行且多池 Tab 可点击
    await click(client, VIAL + ' [data-tab="claude"]');
    const claudeHead = await waitFor(client, (sel) => {
      const root = document.querySelector(sel);
      const nameEl = root?.querySelector('.op-vial-pool-name');
      const tabs = [...(root?.querySelectorAll('.op-vial-tab') || [])].map((b) => b.getAttribute('data-tab'));
      if (!nameEl || !tabs.includes('magpie:hapi')) return false;
      return {
        poolName: nameEl.textContent.trim(),
        height: Math.round(nameEl.getBoundingClientRect().height),
        tabs,
      };
    }, [VIAL], '两行配额头部或动态 Magpie Tab 未渲染');
    assert.ok(claudeHead.height <= 24, 'AGY · Claude & GPT 头部名称不应折成多行: height=' + claudeHead.height);

    // 切换到 Hapi 余额池并核对余额 + 7日实扣双形态视图（浅色）
    await click(client, VIAL + ' [data-tab="magpie:hapi"]');
    const hapiView = await waitFor(client, (sel) => {
      const root = document.querySelector(sel);
      if (root?.getAttribute('data-pool') !== 'magpie:hapi') return false;
      return {
        mode: root.getAttribute('data-pool-mode'),
        poolName: root.querySelector('[data-v="poolName"]')?.textContent?.trim(),
        h5Key: root.querySelector('[data-v="h5Key"]')?.textContent?.trim(),
        h5: root.querySelector('[data-v="h5"]')?.textContent?.trim(),
        weekKey: root.querySelector('[data-v="weekKey"]')?.textContent?.trim(),
        week: root.querySelector('[data-v="week"]')?.textContent?.trim(),
        qLabel1: root.querySelector('[data-v="qLabel1"]')?.textContent?.trim(),
        qLabel2: root.querySelector('[data-v="qLabel2"]')?.textContent?.trim(),
        h5Val: root.querySelector('[data-v="h5Val"]')?.textContent?.trim(),
        weekVal: root.querySelector('[data-v="weekVal"]')?.textContent?.trim(),
      };
    }, [VIAL], '切换 Hapi 余额池 Tab 失败');
    assert.equal(hapiView.mode, 'balance');
    assert.equal(hapiView.qLabel1, '当前余额');
    assert.equal(hapiView.qLabel2, '7日实扣');
    assert.match(hapiView.h5Key || '', /^余额/);
    assert.match(hapiView.weekKey || '', /^7日实扣/);
    assert.match(hapiView.h5Val || '', /^\$?\d/);
    await screenshot(client, '23-vial-magpie-hapi-light.png');

    // 切暗色表面材质截取暗色模式下的 Hapi 余额 + 7日实扣试管弹窗
    await page(client, (sel) => {
      const el = document.querySelector(sel);
      if (el) {
        el.value = 'obsidian-dark';
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }, SURFACE_SELECT);
    await waitFor(client, () => document.documentElement.getAttribute('data-ag-cs-theme') === 'dark', [], '切换暗色表面失败');
    await delay(180);
    await screenshot(client, '24-vial-magpie-hapi-dark.png');
    console.log('动态 Magpie 多池与 Hapi 余额视图明/暗双模式实机验收通过: ' + JSON.stringify(hapiView));
  } finally {
    await page(client, (sel, origJson, restoreSnap) => {
      const el = document.querySelector(sel);
      if (el && el.value !== 'auto') {
        el.value = 'auto';
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }
      if (restoreSnap) {
        window.__orcaPrismPushTelemetry?.(JSON.parse(origJson));
      }
    }, SURFACE_SELECT, prevSnapshotJson, !hadLiveHapi);
    await delay(140);
  }

  // 验收 Compact 压缩顾问：正常态参考线 -> 温和热缓存保护 -> 运行态静默 -> 强烈提醒 -> 暂缓 +100k -> 单开关关闭零残留
  try {
    const baseStripWidth = await page(client, () => Math.round(document.querySelector('.op-telemetry-strip')?.getBoundingClientRect?.().width || 0));
    const normalRef = await page(client, (sel) => {
      const root = document.querySelector(sel);
      return {
        show: root?.querySelector('[data-v="compactRef"]')?.getAttribute('data-show'),
        key: root?.querySelector('[data-v="compactRefKey"]')?.textContent?.trim(),
        val: root?.querySelector('[data-v="compactRefVal"]')?.textContent?.trim(),
      };
    }, VIAL);
    assert.equal(normalRef.show, '1', 'Compact 压缩顾问开启时试管未显示自动压缩参考线');
    assert.match(normalRef.key || '', /^距自动压缩/, '自动压缩参考线标签异常: ' + normalRef.key);

    // 1) 温和 + 热缓存 >= 90%（模拟 360k idle + KV 94.6%）
    const warnState = await page(client, (sel) => {
      window.__orcaPrismDebug?.resetCompactSnooze?.();
      window.__orcaPrismDebug?.setCompactTestOverride?.({
        usedTokens: 360_000, maxTokens: 1_048_576, modelRaw: 'Gemini 4 Neon',
        hasContextData: true, isWorking: false, cacheHitPct: 94.6,
      });
      const root = document.querySelector(sel);
      const strip = document.querySelector('.op-telemetry-strip');
      return {
        cardShow: root?.querySelector('[data-v="compactCard"]')?.getAttribute('data-show'),
        cardTone: root?.querySelector('[data-v="compactCard"]')?.getAttribute('data-tone'),
        title: root?.querySelector('[data-v="compactTitle"]')?.textContent?.trim(),
        desc: root?.querySelector('[data-v="compactDesc"]')?.textContent?.trim(),
        stripTone: strip?.getAttribute('data-compact-tone'),
        ringWarn: strip?.querySelector('.op-ctx-trigger')?.getAttribute('data-warn'),
        stripWidth: Math.round(strip?.getBoundingClientRect?.().width || 0),
      };
    }, VIAL);
    assert.equal(warnState.cardShow, '1', '温和档提醒卡片未显示');
    assert.equal(warnState.cardTone, 'warn');
    assert.equal(warnState.stripTone, 'warn', '温和档底栏遥测流未标记警示态');
    assert.equal(warnState.ringWarn, 'warn', '温和档 16px 环形触发器未切换琥珀警示色');
    assert.match(warnState.desc || '', /缓存仍热/, '热缓存 >=90% 未显示温和保护文案: ' + warnState.desc);
    assert.ok(Math.abs(warnState.stripWidth - baseStripWidth) <= 2, '底栏微光不应增加胶囊宽度: base=' + baseStripWidth + ', warn=' + warnState.stripWidth);
    await screenshot(client, '14-compact-warn-hotcache.png');

    // 2) 运行态静默（模拟 460k + isWorking: true）
    const workingState = await page(client, (sel) => {
      window.__orcaPrismDebug?.setCompactTestOverride?.({
        usedTokens: 460_000, maxTokens: 1_048_576, modelRaw: 'Gemini 4 Neon',
        hasContextData: true, isWorking: true, cacheHitPct: 95.0,
      });
      const root = document.querySelector(sel);
      const strip = document.querySelector('.op-telemetry-strip');
      return {
        cardShow: root?.querySelector('[data-v="compactCard"]')?.getAttribute('data-show'),
        refTone: root?.querySelector('[data-v="compactRef"]')?.getAttribute('data-tone'),
        stripTone: strip?.getAttribute('data-compact-tone'),
      };
    }, VIAL);
    assert.equal(workingState.cardShow, '0', '运行态下不应弹出提醒卡片');
    assert.equal(workingState.stripTone, null, '运行态下不应给底栏施加提醒微光');
    assert.equal(workingState.refTone, 'urgent', '运行态下参考线数值仍应标示红线色');

    // 3) 强烈提醒态（模拟 460k + idle）-> 截图 + 验证暂缓 +100k
    const urgentState = await page(client, (sel) => {
      window.__orcaPrismDebug?.setCompactTestOverride?.({
        usedTokens: 460_000, maxTokens: 1_048_576, modelRaw: 'Gemini 4 Neon',
        hasContextData: true, isWorking: false, cacheHitPct: 95.0,
      });
      const root = document.querySelector(sel);
      const strip = document.querySelector('.op-telemetry-strip');
      return {
        cardShow: root?.querySelector('[data-v="compactCard"]')?.getAttribute('data-show'),
        cardTone: root?.querySelector('[data-v="compactCard"]')?.getAttribute('data-tone'),
        desc: root?.querySelector('[data-v="compactDesc"]')?.textContent?.trim(),
        stripTone: strip?.getAttribute('data-compact-tone'),
      };
    }, VIAL);
    assert.equal(urgentState.cardShow, '1', '强烈提醒卡片未显示');
    assert.equal(urgentState.cardTone, 'urgent');
    assert.equal(urgentState.stripTone, 'urgent', '强烈提醒底栏未施加珊瑚微光');
    assert.match(urgentState.desc || '', /仅剩 52k.*立即 \/compact/, '强烈提醒文案异常: ' + urgentState.desc);
    await screenshot(client, '15-compact-urgent.png');

    // 验证「填入 /compact」按钮：不自动发送；若原本输入框为空则写入 /compact 后无痕还原，若有草稿则走复制保护不覆盖
    const fillCheck = await page(client, () => {
      const card = window.__orcaPrismHostBridge?.findVisibleComposerCard?.(document);
      const editor = card?.querySelector?.('[data-lexical-editor="true"], [contenteditable="true"], textarea');
      const beforeText = editor ? (editor.tagName === 'TEXTAREA' ? editor.value : editor.textContent || '').trim() : '';
      const outcome = window.__orcaPrismDebug?.triggerCompactFill?.();
      const afterText = editor ? (editor.tagName === 'TEXTAREA' ? editor.value : editor.textContent || '').trim() : '';
      // 若本次测试为空输入框填入了 /compact，立即无痕清空，避免影响用户输入
      if (!beforeText && editor && afterText === '/compact') {
        editor.focus();
        if (editor.tagName === 'TEXTAREA') {
          editor.value = '';
          editor.dispatchEvent(new Event('input', { bubbles: true }));
        } else {
          document.execCommand?.('selectAll', false);
          document.execCommand?.('delete', false);
        }
      }
      return { beforeText, afterText, outcome };
    });
    if (!fillCheck.beforeText) {
      assert.equal(fillCheck.outcome?.action, 'insert', '空输入框应触发安全填入 /compact');
      assert.equal(fillCheck.afterText, '/compact', '点击填入 /compact 后输入框内容未更新且应不自动发送');
    } else {
      assert.equal(fillCheck.outcome?.action, 'copy', '存在未发送草稿时应改为复制 /compact');
      assert.equal(fillCheck.afterText, fillCheck.beforeText, '草稿保护失效：覆盖了已有输入');
    }

    // 点击「暂缓 +100k」按钮，当前会话提示卡片与底栏微光必须立即收起
    await click(client, VIAL + ' [data-compact-act="snooze"]');
    const snoozedState = await page(client, (sel) => {
      const root = document.querySelector(sel);
      const strip = document.querySelector('.op-telemetry-strip');
      return {
        cardShow: root?.querySelector('[data-v="compactCard"]')?.getAttribute('data-show'),
        stripTone: strip?.getAttribute('data-compact-tone'),
        snoozed: window.__orcaPrismDebug?.getState?.()?.compactAdvice?.snoozed,
      };
    }, VIAL);
    assert.equal(snoozedState.snoozed, true, '点击暂缓 +100k 后未生效');
    assert.equal(snoozedState.cardShow, '0', '暂缓后提醒卡片未隐藏');
    assert.equal(snoozedState.stripTone, null, '暂缓后底栏微光未清除');

    // 验证单开关 compactAdvisor 关闭后零残留，再恢复开启
    await page(client, () => {
      window.__orcaPrismDebug?.resetCompactSnooze?.();
    });
    await closeOverlays(client);
    await click(client, FAB);
    await click(client, COMPACT_ADVISOR);
    await click(client, FAB);
    const offAdvisor = await page(client, () => ({
      stripTone: document.querySelector('.op-telemetry-strip')?.getAttribute('data-compact-tone'),
      enabled: window.__orcaPrismDebug?.getState?.()?.compactAdvice?.enabled,
    }));
    assert.equal(offAdvisor.enabled, false, '关闭 compactAdvisor 单开关未生效');
    assert.equal(offAdvisor.stripTone, null, '关闭 compactAdvisor 后底栏微光未清理');
    await click(client, FAB);
    await click(client, COMPACT_ADVISOR);
    await click(client, FAB);
    console.log('Compact 压缩顾问全流程验收通过（正常参考线 / 热缓存温和 / 运行态静默 / 强提醒 / 暂缓+100k / 单开关零残留）。');
  } finally {
    await page(client, () => {
      window.__orcaPrismDebug?.setCompactTestOverride?.(null);
      window.__orcaPrismDebug?.resetCompactSnooze?.();
    });
  }
  await closeOverlays(client);

  const sidebarRimCount = await page(client, () => {
    const sidebars = [...document.querySelectorAll(
      'aside, nav, [data-sidebar], [data-testid*="sidebar"], [role="navigation"], .worktree-sidebar-scrollbar',
    )];
    const marked = sidebars.flatMap((side) => [...side.querySelectorAll(
      '[data-ag-cs-prism-box], [data-orca-prism-composer], canvas[data-ag-rim], .ag-cs-prism-rim-cv',
    )]);
    return new Set(marked).size;
  });
  assert.equal(sidebarRimCount, 0);

  // 对话矩阵字符波纹专项验收：热切换 ON -> 互动波纹渲染与可见度校验 -> 截图 -> OFF 零残留 -> 恢复 ON
  await click(client, FAB);
  const rippleInitiallyOn = await page(client, (sel) => Boolean(document.querySelector(sel)?.checked), CONV_RIPPLE);
  if (rippleInitiallyOn) {
    await click(client, CONV_RIPPLE);
    await waitFor(client, () => (
      !document.querySelector('#orca-prism-matrix-ripple-layer')
      && window.__orcaPrismDebug?.getState?.()?.optics?.matrixRippleActive === false
    ), [], '关闭对话矩阵字符波纹后未卸载');
  }
  await click(client, CONV_RIPPLE);
  await click(client, FAB);
  const rippleMount = await waitFor(client, () => {
    const layer = document.querySelector('#orca-prism-matrix-ripple-layer');
    const canvas = layer?.querySelector('canvas.op-matrix-ripple-canvas');
    const host = document.querySelector('[data-orca-prism-ripple-host="1"]');
    const optics = window.__orcaPrismDebug?.getState?.()?.optics;
    if (!layer || !canvas || !host || !optics?.matrixRippleActive) return false;
    const rect = canvas.getBoundingClientRect();
    if (canvas.width <= 0 || canvas.height <= 0 || rect.width < 200 || rect.height < 160) return false;
    return {
      mode: optics.matrixRippleMode,
      hostAttached: optics.matrixRippleHostAttached,
      width: canvas.width,
      height: canvas.height,
      rectWidth: Math.round(rect.width),
      rectHeight: Math.round(rect.height),
      layerPointerEvents: getComputedStyle(layer).pointerEvents,
      canvasPointerEvents: getComputedStyle(canvas).pointerEvents,
      htmlAttr: document.documentElement.getAttribute('data-ag-cs-conv-ripple'),
    };
  }, [], '开启对话矩阵字符波纹后未立即挂载可见画布');
  assert.ok(['webgl2', '2d'].includes(rippleMount.mode), '矩阵波纹渲染模式异常: ' + rippleMount.mode);
  assert.equal(rippleMount.hostAttached, true, '矩阵波纹未挂载到对话宿主容器');
  assert.equal(rippleMount.layerPointerEvents, 'none', '矩阵波纹容器必须为 pointer-events: none');
  assert.equal(rippleMount.canvasPointerEvents, 'none', '矩阵波纹画布必须为 pointer-events: none');
  assert.equal(rippleMount.htmlAttr, '1', '矩阵波纹 HTML 标记未设置');

  // 触发真实鼠标滑过与点击交互，核验渲染像素非空且具备浅/暗色可见对比度（不叠乘过重波峰以保持正文易读）
  const interactOk = await page(client, () => {
    const layer = document.querySelector('#orca-prism-matrix-ripple-layer');
    const host = document.querySelector('[data-orca-prism-ripple-host="1"]') || layer?.parentElement;
    if (!layer || !host) return false;
    const r = layer.getBoundingClientRect();
    const cx = r.left + r.width * 0.56;
    const cy = r.top + r.height * 0.44;
    for (let step = 0; step <= 4; step++) {
      host.dispatchEvent(new PointerEvent('pointermove', {
        bubbles: true,
        clientX: cx - 120 + step * 30,
        clientY: cy - 40 + step * 10,
      }));
    }
    host.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true,
      button: 0,
      clientX: cx,
      clientY: cy,
    }));
    window.__orcaPrismDebug?.injectRippleAt?.(cx, cy);
    return true;
  });
  assert.equal(interactOk, true, '矩阵波纹交互事件触发失败');
  await delay(140);
  const rippleProbe = await page(client, () => window.__orcaPrismDebug?.probeRipplePixels?.());
  assert.ok(rippleProbe?.active, '矩阵波纹像素探针显示未激活');
  assert.ok(rippleProbe.drawCount >= 1, '矩阵波纹未产生有效绘制帧');
  assert.ok(rippleProbe.nonZeroAlpha > 150, '矩阵波纹绘制像素为空或过少: ' + JSON.stringify(rippleProbe));
  assert.ok(rippleProbe.visibleContrast > 60, '矩阵波纹在当前主题下对比度不足: ' + JSON.stringify(rippleProbe));
  assert.ok(rippleProbe.maxAlpha >= 24, '矩阵波纹最大不透明度过低: ' + JSON.stringify(rippleProbe));
  console.log('矩阵字符波纹渲染验证通过: ' + JSON.stringify({ ...rippleMount, ...rippleProbe }));
  await screenshot(client, '09-matrix-ripple-on.png');

  await click(client, FAB);
  await click(client, CONV_RIPPLE);
  await click(client, FAB);
  const rippleOff = await waitFor(client, () => {
    const optics = window.__orcaPrismDebug?.getState?.()?.optics;
    const ok = !document.querySelector('#orca-prism-matrix-ripple-layer')
      && !document.querySelector('[data-orca-prism-ripple-host]')
      && !document.documentElement.hasAttribute('data-ag-cs-conv-ripple')
      && optics?.matrixRippleActive === false
      && optics?.matrixRippleRafActive === false;
    return ok ? optics : false;
  }, [], '关闭对话矩阵字符波纹后仍有残留或动画循环未停止');
  assert.equal(rippleOff.matrixRippleActive, false);
  assert.equal(rippleOff.matrixRippleRafActive, false);
  await screenshot(client, '10-matrix-ripple-off.png');

  // 恢复波纹开启并校验真实暗色画布对比度（同时验证浅/暗双主题可见度），再无痕恢复跟随宿主主题
  await click(client, FAB);
  await click(client, CONV_RIPPLE);
  await page(client, (sel) => {
    const el = document.querySelector(sel);
    if (!el) return;
    el.value = 'obsidian-dark';
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, SURFACE_SELECT);
  await click(client, FAB);
  try {
    await page(client, () => {
      const host = document.querySelector('[data-orca-prism-ripple-host="1"]');
      if (host) {
        host.style.setProperty('--chat-canvas', '#0e0e11');
        host.style.setProperty('color', '#e6ebf5');
      }
    });
    await waitFor(client, () => (
      document.documentElement.getAttribute('data-ag-cs-theme') === 'dark'
      && Boolean(document.querySelector('#orca-prism-matrix-ripple-layer'))
      && window.__orcaPrismDebug?.getState?.()?.optics?.matrixRippleActive === true
    ), [], '暗色模式下恢复对话矩阵字符波纹失败');
    await page(client, () => {
      const layer = document.querySelector('#orca-prism-matrix-ripple-layer');
      if (!layer) return;
      const r = layer.getBoundingClientRect();
      window.__orcaPrismDebug?.injectRippleAt?.(r.left + r.width * 0.56, r.top + r.height * 0.44);
    });
    await delay(140);
    const darkProbe = await page(client, () => window.__orcaPrismDebug?.probeRipplePixels?.());
    assert.equal(darkProbe?.dark, true, '暗色模式探针主题判定异常: ' + JSON.stringify(darkProbe));
    assert.ok(darkProbe.nonZeroAlpha > 150, '暗色模式矩阵波纹绘制像素过少: ' + JSON.stringify(darkProbe));
    assert.ok(darkProbe.visibleContrast > 60, '暗色模式矩阵波纹对比度不足: ' + JSON.stringify(darkProbe));
    assert.ok(darkProbe.maxAlpha >= 24, '暗色模式矩阵波纹最大不透明度过低: ' + JSON.stringify(darkProbe));
    console.log('暗色模式矩阵字符波纹验证通过: ' + JSON.stringify(darkProbe));
    await screenshot(client, '11-matrix-ripple-dark-on.png');

    // 深色模式下显式模拟白底与真暗底两种输入卡底色，确保无论宿主当前处于浅色还是暗色主题都能稳定校验自适应对比度
    await page(client, () => {
      const card = document.querySelector('[data-orca-prism-composer="1"]');
      if (card) {
        card.style.setProperty('background-color', '#ffffff', 'important');
        card.style.setProperty('color', '#1f2328', 'important');
      }
      window.__orcaPrismDebug?.setCompactTestOverride?.({
        usedTokens: 365_000, maxTokens: 1_048_576, modelRaw: 'Gemini 4 Neon',
        hasContextData: true, isWorking: false, cacheHitPct: 94.8,
      });
    });
    const lightCardSafe = await waitFor(client, () => {
      const strip = document.querySelector('.op-telemetry-strip');
      if (!strip) return false;
      const ht = strip.getAttribute('data-host-theme');
      const numColor = getComputedStyle(strip.querySelector('.op-tel-num')).color;
      return ht === 'light' ? { hostTheme: ht, numColor } : false;
    }, [], '暗色材质下模拟白底输入框时，无框微遥测流未自动保持浅底深字防白字');
    await page(client, () => {
      const card = document.querySelector('[data-orca-prism-composer="1"]');
      if (card) {
        card.style.setProperty('background-color', '#161820', 'important');
        card.style.setProperty('color', '#e6ebf5', 'important');
      }
      window.__orcaPrismDebug?.setCompactTestOverride?.({
        usedTokens: 365_000, maxTokens: 1_048_576, modelRaw: 'Gemini 4 Neon',
        hasContextData: true, isWorking: false, cacheHitPct: 94.8,
      });
    });
    const darkCardSync = await waitFor(client, () => {
      const strip = document.querySelector('.op-telemetry-strip');
      if (!strip) return false;
      const ht = strip.getAttribute('data-host-theme');
      const numColor = getComputedStyle(strip.querySelector('.op-tel-num')).color;
      return ht === 'dark' ? { hostTheme: ht, numColor } : false;
    }, [], '真暗黑输入卡片下无框微遥测流未切到暗底亮字主题');
    console.log('双模底栏自适应对比度验证通过: ' + JSON.stringify({ lightCardSafe, darkCardSync }));
    await click(client, '.op-ctx-trigger');
    await waitFor(client, (sel) => document.querySelector(sel) !== null, [VIAL], '深色模式点击环形触发器未展开试管');
    await screenshot(client, '16-dark-stream-vial-compact.png');
    await closeOverlays(client);
    await page(client, () => {
      const card = document.querySelector('[data-orca-prism-composer="1"]');
      if (card) {
        card.style.removeProperty('background-color');
        card.style.removeProperty('color');
      }
      window.__orcaPrismDebug?.setCompactTestOverride?.(null);
      window.__orcaPrismDebug?.resetCompactSnooze?.();
    });
  } finally {
    await page(client, () => {
      const card = document.querySelector('[data-orca-prism-composer="1"]');
      if (card) {
        card.style.removeProperty('background-color');
        card.style.removeProperty('color');
      }
      window.__orcaPrismDebug?.setCompactTestOverride?.(null);
      window.__orcaPrismDebug?.resetCompactSnooze?.();
      const host = document.querySelector('[data-orca-prism-ripple-host="1"]');
      if (host) {
        host.style.removeProperty('--chat-canvas');
        host.style.removeProperty('color');
      }
    });
  }

  await click(client, FAB);
  await page(client, (sel, accSel) => {
    const el = document.querySelector(sel);
    if (el) {
      el.value = 'auto';
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
    const acc = document.querySelector(accSel);
    if (acc) {
      acc.value = 'follow';
      acc.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }, SURFACE_SELECT, ACCENT_SELECT);
  await click(client, FAB);
  await waitFor(client, () => (
    Boolean(document.querySelector('#orca-prism-matrix-ripple-layer'))
    && window.__orcaPrismDebug?.getState?.()?.optics?.matrixRippleActive === true
  ), [], '恢复跟随宿主主题后矩阵字符波纹未保持开启');

  await page(client, () => {
    window.__orcaPrismDebug?.openPanel?.();
  });
  await waitFor(client, () => document.querySelector('#orca-prism-ctrl-panel[data-open="1"]') !== null, [], 'Prism 控制台面板未展开');
  await click(client, MASTER);
  await page(client, () => {
    window.__orcaPrismDebug?.closePanel?.();
  });
  await screenshot(client, '08-master-off.png');
  const off = await page(client, () => {
    const allowedIds = new Set(['orca-prism-ctrl-root', 'orca-prism-ctrl-fab', 'orca-prism-ctrl-panel', 'orca-obsidian-prism-style']);
    const injected = '[id^="orca-prism-"], [id^="ag-prism-"], #ag-codex-effort-slider-styles, '
      + '[data-ag-owned], [data-orca-prism-owned], [data-orca-prism-ignore], [data-orca-prism-effort-slot], '
      + '[data-orca-prism-native-effort-host], [data-orca-prism-ripple-host], [data-orca-prism-thought], [data-orca-prism-thought-body], [data-op-rip-rel], [data-op-vial-bound], '
      + '[data-orch-crystal-canvas], [data-ag-pp-trigger], [data-ag-cs-prism-box], [data-orca-prism-composer], '
      + '.ag-cs-prism-rim-cv, .ag-cs-smooth-caret, .ag-pp-mini-keycap, .ag-pp-hold-ring, #orca-prism-ctrl-root canvas';
    const nodes = new Set([...document.querySelectorAll(injected)].filter((node) => !allowedIds.has(node.id)));
    for (const node of document.querySelectorAll('[class^="op-"], [class*=" op-"]')) {
      if (!node.closest('#orca-prism-ctrl-root')) nodes.add(node);
    }
    const html = document.documentElement;
    return [
      Boolean(document.querySelector('#orca-prism-ctrl-fab[data-active="0"]')),
      Boolean(document.querySelector('#orca-prism-ctrl-panel[data-open="0"]')),
      [
        ...Array.from(nodes, (node) => node.id || node.getAttribute('class') || node.tagName),
        ...html.getAttributeNames().filter((name) => /^(data-orca-prism|data-ag-)/.test(name)),
        ...Array.from(html.style).filter((name) => name.startsWith('--op-')),
      ],
    ];
  });
  assert.equal(off[0], true, 'Prism 控制胶囊未进入关闭状态');
  assert.equal(off[1], true, 'Prism 控制台面板未收起');
  assert.deepEqual(off[2], [], '关闭后仍有 Prism 注入残留');
  if (cachedOnly) {
    const streamOff = await page(client, () => {
      const s = window.__orcaPrismDebug.getState().streamTelemetry;
      return [s.protocolActive, s.protocolStatusSubs, s.planBMounted, s.userSubmitBound, s.metrics.active, s.metrics.liveKv];
    });
    assert.deepEqual(streamOff, [false, 0, false, false, false, null], '关闭后仍有协议订阅、Observer 或会话流状态');
    console.log('Prism OFF 流式资源验证通过 ' + JSON.stringify(streamOff));
  }
  await prepareTestBaseline(client, BASE_TEST_CONFIG);
  await openPicker();
  await closeOverlays(client);
}

function snapshotDiskFile(filePath) {
  if (!fs.existsSync(filePath)) return { existed: false, bytes: null };
  return { existed: true, bytes: fs.readFileSync(filePath) };
}

function restoreDiskFile(filePath, snap) {
  if (!snap) return;
  if (!snap.existed) {
    fs.rmSync(filePath, { force: true });
    return;
  }
  // 没变就不碰它
  if (fs.existsSync(filePath) && Buffer.compare(fs.readFileSync(filePath), snap.bytes) === 0) return;
  const tmp = filePath + '.' + process.pid + '.restore.tmp';
  fs.writeFileSync(tmp, snap.bytes);
  fs.renameSync(tmp, filePath);
}

function assertDiskSnapshotEqual(filePath, snap, label) {
  if (!snap.existed) {
    assert.equal(fs.existsSync(filePath), false, label + ' 测试前不存在，测试后不应残留');
    return;
  }
  assert.equal(fs.existsSync(filePath), true, label + ' 测试后丢失');
  const current = fs.readFileSync(filePath);
  assert.equal(Buffer.compare(current, snap.bytes), 0, label + ' 测试后磁盘字节发生漂移');
}

async function prepareTestBaseline(client, baselineConfig) {
  await closeOverlays(client);
  await page(client, (baseline) => {
    window.__orcaPrismPausePersist = true;
    window.__orcaPrismUpdateConfig?.(baseline, { persist: false });
  }, baselineConfig);
  await waitFor(client, (mini) => (
    document.documentElement.getAttribute('data-orca-prism') === '1'
    && !document.querySelector('.op-effort-trigger')
    && [mini, '#orca-prism-aura-layer', '#orca-prism-matrix-ripple-layer'].every((sel) => document.querySelector(sel))
  ), [MINI_KEYCAP], 'Prism 测试基线切入后，周期表入口、光晕层或矩阵波纹层未就绪，或底栏仍残留独立思考强度按钮');
  await waitFor(client, (sel) => document.querySelector(sel) === null, [POPUP], 'Prism 浮层未成功关闭');
}

async function restoreUserConfigSnapshot(client, origCfg) {
  await page(client, () => {
    window.__orcaPrismDebug?.setCompactTestOverride?.(null);
    window.__orcaPrismDebug?.resetCompactSnooze?.();
    window.__orcaPrismDebug?.setConnectivityTestOverride?.(null);
  });
  await closeOverlays(client);
  await page(client, (cfg) => {
    window.__orcaPrismUpdateConfig?.(cfg, { persist: false });
    delete window.__orcaPrismPausePersist;
  }, { look: 'horizon', language: 'auto', ...origCfg }); // 从没存过这两项的，补回默认值，不然页面会留在经典外观
  await delay(180);

  const actual = await page(client, () => {
    const dbg = window.__orcaPrismDebug?.getState?.();
    const panelInputs = {};
    for (const el of document.querySelectorAll('#orca-prism-ctrl-panel [data-k]')) {
      const k = el.getAttribute('data-k');
      panelInputs[k] = el.type === 'checkbox' ? Boolean(el.checked) : el.value;
    }
    return {
      config: dbg?.config || null,
      panelInputs,
      rootAttr: document.documentElement.getAttribute('data-orca-prism'),
      look: document.querySelector('#orca-prism-ctrl-panel [data-op-look]')?.value,
      language: document.querySelector('#orca-prism-ctrl-panel [data-op-lang]')?.value,
    };
  });
  assert.ok(actual.config, '还原后无法读取页面 Prism 配置状态');
  for (const [key, expected] of Object.entries(origCfg)) {
    assert.deepEqual(actual.config[key], expected, '页面配置字段未还原: ' + key);
    if (key in actual.panelInputs) {
      const expectedInput = typeof expected === 'boolean' ? expected : String(expected ?? '');
      assert.equal(actual.panelInputs[key], expectedInput, '控制面板控件值未还原: ' + key);
    }
  }
  assert.equal(actual.rootAttr, origCfg.enabled ? '1' : null, '总开关根属性未还原');
  assert.equal(actual.look, origCfg.look === 'classic' ? 'classic' : 'horizon', '外观未还原');
  assert.equal(actual.language, ['zh', 'en'].includes(origCfg.language) ? origCfg.language : 'auto', '语言未还原');
}

async function main() {
  // 延迟导入 daemon.mjs，避免在 --import 捕获阶段提前绑定 fetch
  const { CONFIG_PATH, DEFAULT_CONFIG, USER_CONFIG_PATH, readConfig } = await import('../src/daemon.mjs');
  const testBaselineConfig = { ...DEFAULT_CONFIG, ...BASE_TEST_CONFIG };
  const phaseIdx = process.argv.indexOf('--phase');
  const phase = phaseIdx === -1 ? 'full' : process.argv[phaseIdx + 1];
  assert.ok(['backend', 'full'].includes(phase), 'phase 必须是 backend 或 full');
  const port = readOrcaCdpPort();
  if (!port) throw new Error(CDP_UNAVAILABLE);
  const targets = await listOrcaPages(port);
  assert.ok(targets.length, '没有可连入的 Orca 渲染页面');
  const userConfigDiskBackup = snapshotDiskFile(USER_CONFIG_PATH);
  const templateConfigDiskBackup = snapshotDiskFile(CONFIG_PATH);
  const originalPageConfigs = new Map();
  const sessions = [];
  const errors = [];
  let observe = false;
  let mainFailed = false;
  try {
    for (const target of targets) {
      const client = await connectCdp(target.webSocketDebuggerUrl);
      sessions.push(client);
      const record = (stack, messages, sourceUrl = '') => {
        if (!observe) return;
        const bySource = PRISM_SOURCE.test(sourceUrl) || (stack?.callFrames ?? []).some(({ url }) => PRISM_SOURCE.test(url));
        const message = messages.filter((item) => typeof item === 'string' && item.trim()).join(' ');
        if (bySource || PRISM_SOURCE.test(message)) errors.push(summarizeCdpError(message) || 'Prism 报错未提供文本');
      };
      client.on('Runtime.consoleAPICalled', (event) => {
        if (event.type === 'error') record(event.stackTrace, event.args.map((arg) => arg.value ?? arg.description));
      });
      client.on('Runtime.exceptionThrown', ({ exceptionDetails: d }) => {
        record(d.stackTrace, [d.exception?.description || d.text], d.url);
      });
      await client.send('Runtime.enable');
      // 在任何 runOnce/点击前先抓取用户当前真实配置快照，并暂停 E2E 期间写盘
      const captured = await page(client, () => {
        window.__orcaPrismPausePersist = true;
        const cfg = window.__orcaPrismDebug?.getState?.()?.config;
        return cfg ? JSON.parse(JSON.stringify(cfg)) : null;
      });
      originalPageConfigs.set(client, captured || readConfig(CONFIG_PATH, USER_CONFIG_PATH));
    }
    observe = true;
    const { output, telemetry, reason } = await runOnce();
    process.stdout.write(output);
    await delay(300);
    const snapshots = await Promise.all(sessions.map((client) => checkBackend(client, telemetry, reason)));
    assert.deepEqual(errors, []);
    console.log('已监听 ' + sessions.length + ' 个 Orca 页面，Prism 控制台错误与未捕获异常共 0 个。');
    assert.ok(snapshots.every(Boolean), '在线原始响应不可用，未完成真实配额对照');
    if (phase === 'full') {
      let selected = 0;
      for (const [idx, client] of sessions.entries()) {
        if (await page(client, (sel) => Boolean(document.querySelector(sel)), MINI_KEYCAP)) {
          selected = idx;
          break;
        }
      }
      const client = sessions[selected];
      const cachedOnly = process.argv.includes('--cached-only');
      let cloudFailure;
      await prepareTestBaseline(client, testBaselineConfig);
      if (cachedOnly) {
        try {
          await checkCurrentCloud(client, telemetry);
        } catch (err) {
          cloudFailure = err;
          console.error('云端对账失败', err.message);
        }
      }
      await checkFull(client, snapshots[selected], { cachedOnly });
      assert.deepEqual(errors, []);
      if (cloudFailure) throw cloudFailure;
      console.log('全量 CDP 验收通过，截图位于 tests/artifacts/。');
    }
  } catch (err) {
    mainFailed = true;
    throw err;
  } finally {
    let restoreError = null;
    try {
      restoreDiskFile(USER_CONFIG_PATH, userConfigDiskBackup);
      restoreDiskFile(CONFIG_PATH, templateConfigDiskBackup);
      for (const [client, origCfg] of originalPageConfigs.entries()) {
        await restoreUserConfigSnapshot(client, origCfg);
      }
      assertDiskSnapshotEqual(USER_CONFIG_PATH, userConfigDiskBackup, 'user-config.state.json');
      assertDiskSnapshotEqual(CONFIG_PATH, templateConfigDiskBackup, 'config.json');
      console.log('E2E 零污染快照还原校验通过：页面配置、控件回显与磁盘状态 100% 保持原样。');
    } catch (err) {
      restoreError = err;
    } finally {
      for (const client of sessions) client.close();
    }
    if (restoreError) {
      if (mainFailed) console.error('E2E 配置还原异常:', restoreError.message);
      else throw restoreError;
    }
  }
}

const isDirectMain = Boolean(process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url));
if (process.env.ORCA_PRISM_E2E_CAPTURE === '1' && process.send) {
  observeDaemonFetch();
} else if (isDirectMain) {
  main().catch((err) => {
    console.error(err.message === CDP_UNAVAILABLE ? err.message : err);
    process.exitCode = 1;
  });
}
