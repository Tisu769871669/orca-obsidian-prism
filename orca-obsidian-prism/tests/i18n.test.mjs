// 界面语言：新加的文字漏翻会在这里报出来。报「没包」就写成 tr('原文')，报「没翻」就在 src/i18n-en.js 里加一条
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import '../src/i18n-en.js';
import '../src/i18n.js';
import '../src/stream-telemetry-engine.js';
import '../src/session-kv-matcher.js';
import '../src/compact-advisor.js';
import '../src/quota-pool-router.js';
import '../src/telemetry-view-model.js';
import { evaluateConnectivity } from '../src/connectivity-service.mjs';
import { buildInjectionBundle, readConfig, savePagePatch } from '../src/daemon.mjs';
import { isCjk, scan } from './i18n-scan.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const G = globalThis;
const I18N = G.__orcaPrismI18n;
const EN = G.__orcaPrismI18nEn;
const { tr } = I18N;
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/bundle-manifest.json'), 'utf8'));
// 页面里跑的：每一句都要写在 tr() 或 later() 里。命令行和后台的：照写中文，打印和显示时统一翻
const PAGE = manifest.scripts.filter((f) => f.startsWith('src/') && !f.startsWith('src/i18n'));
const NODE = [...fs.readdirSync(path.join(ROOT, 'src')).filter((f) => f.endsWith('.mjs')).map((f) => 'src/' + f),
  'install.mjs', 'uninstall.mjs', 'restart-orca.mjs', 'scripts/check-orca.mjs'];
// 不是给人看的：OneDrive 里桌面文件夹的真名、会话来源的内部标记
const NOT_TEXT = new Set(['桌面', '云端']);
const isSelector = (key) => /\[[\w-]+[*^$|~]?="/.test(key) && !/<\w/.test(key);

const scanned = new Map();
function scanFile(file) {
  if (!scanned.has(file)) scanned.set(file, scan(fs.readFileSync(path.join(ROOT, file), 'utf8')));
  return scanned.get(file);
}

function texts(files) {
  return files.flatMap((file) => scanFile(file)
    .filter((t) => !t.compared && !NOT_TEXT.has(t.key) && !isSelector(t.key))
    .map((t) => ({ ...t, at: `${file}:${t.line}　${t.key.replace(/\s+/g, ' ').slice(0, 80)}` })));
}

async function inEnglish(run) {
  I18N.setLanguage('en');
  try { return await run(); } finally { I18N.setLanguage('zh'); }
}

/** 找出英文界面里还剩的中文 */
function leftovers(value, at = '') {
  if (typeof value === 'string') return isCjk(value) ? [`${at}: ${value}`] : [];
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([k, v]) => leftovers(v, `${at}.${k}`));
}

test('页面里的中文都包在 tr() 里', () => {
  assert.deepEqual(texts(PAGE).filter((t) => !t.wrapped).map((t) => t.at), []);
});

test('每一句中文都有英文', () => {
  assert.deepEqual(texts([...PAGE, ...NODE]).filter((t) => !Object.hasOwn(EN, t.key)).map((t) => t.at), []);
});

test('英文表：没有多余的条目，占位符对得上，不夹中文', () => {
  const used = new Set(texts([...PAGE, ...NODE]).map((t) => t.key));
  assert.deepEqual(Object.keys(EN).filter((k) => !used.has(k)), [], '源码里已经没有的条目');
  const slots = (s) => [...new Set(s.match(/\{\d\}/g) || [])].sort().join();
  assert.deepEqual(Object.entries(EN).filter(([k, v]) => slots(k) !== slots(v)).map(([k]) => k), []);
  assert.deepEqual(Object.entries(EN).filter(([k, v]) => k !== '中文' && (isCjk(v) || !v)).map(([k]) => k), []);
});

test('扫描认得出各种写法，不认注释、正则和选择器', () => {
  const found = scan([
    "a.title = '漏了';",
    'b.innerHTML = `<b title="${x ? `也漏${n}` : ""}">还有</b>`;',
    "log('拼起来 ' + (ok ? tr('对') : '错') + ' 个');",
    "tr('包好了 {0}', '参数里的');",
    "if (s === '低') r = /中文/.test(s); // 注释 '不算'",
    "/* `不算` */ const half = a / b; const s2 = '除号后面';",
  ].join('\n'));
  assert.deepEqual(found.filter((t) => !t.wrapped && !t.compared).map((t) => t.key).sort(),
    ['漏了', '也漏{0}', '<b title="{0}">还有</b>', '拼起来 {0} 个', '错', '参数里的', '除号后面'].sort());
  assert.deepEqual(found.filter((t) => t.wrapped).map((t) => t.key).sort(), ['包好了 {0}', '对'].sort());
  assert.deepEqual(found.map((t) => t.line).sort(), [1, 2, 2, 3, 3, 3, 4, 4, 5, 6]);
});

test('选哪种语言：手动 > Orca > 系统', () => {
  const pick = (setting, host, system) => I18N.resolveLanguage({ setting, host, system });
  for (const [args, want] of [
    [['zh', 'en', 'en-US'], 'zh'], [['en', 'zh', 'zh-CN'], 'en'],
    [['auto', 'zh', 'en-US'], 'zh'], [['auto', 'zh-Hant', 'en-US'], 'zh'], [['auto', 'en', 'zh-CN'], 'en'], [['auto', 'ja', 'zh-CN'], 'en'],
    [[undefined, '', 'zh-CN'], 'zh'], [[undefined, '', 'fr-FR'], 'en'], [['auto', 'plugin:someone.pack/xx', 'zh-TW'], 'zh'], [['乱写的', '', ''], 'en'],
  ]) assert.equal(pick(...args), want, JSON.stringify(args));
  // Orca 设置里的「跟随系统」不是语言代号
  assert.equal(pick('auto', 'system', 'zh-CN'), 'zh');
});

test('中文原样返回，英文能翻后台送来的整句', async () => {
  assert.equal(tr('缓存 {0}##快照时间', '08:12'), '缓存 08:12');
  assert.equal(tr('没收录的一句'), '没收录的一句');
  const online = evaluateConnectivity({ cloud: { skipped: true }, external: { ok: true, latencyMs: 80 } });
  const broken = evaluateConnectivity({ cloud: { ok: false, error: '拒绝连接' }, external: { ok: true, latencyMs: 80 } });
  await inEnglish(() => {
    assert.equal(tr(online.label), 'Connected');
    assert.equal(tr(online.tooltip), 'Cloud telemetry: not set up | Internet proxy: OK 80ms | Prism service: online (click to retest)');
    assert.equal(tr(broken.tooltip), 'Cloud telemetry: error (connection refused) | Internet proxy: OK 80ms | Prism service: online (click to retest)');
    assert.equal(tr('远端查额失败（HTTP 502），已保留上次快照'), 'Remote quota check failed (HTTP 502). Showing the last data');
    assert.equal(tr('还剩 {0}', '$1'), '$1 left');
    assert.equal(tr('Already English'), 'Already English');
    // 页面是中文、后台是英文时，页面送来的日志也要整句翻
    assert.equal(tr('晨线外观出错，已退回经典外观：测试：晨线出错 at x.js:1:2'), 'Horizon failed, switched to Classic: Test: Horizon failure at x.js:1:2');
  });
});

test('英文界面的读数和提示里没有中文', async () => {
  const view = G.__orcaPrismTelemetryView;
  const router = G.__orcaPrismPoolRouter;
  const win = { remainingPct: 40, resetAt: null };
  const cc = (extra) => ({ id: 'cc-pro', kind: 'window', label: 'Claude Code', tabLabel: 'CC Pro', available: false, h5: null, weekly: null, ...extra });
  const pools = [null, { id: 'gemini', kind: 'window', available: true, h5: win, weekly: win }, { id: 'codex', available: false, readDeferred: true }, { id: 'claude', available: false },
    { id: 'magpie:x', kind: 'window', label: 'X', available: true, h5: win }, { id: 'magpie:api', kind: 'balance', label: 'API', available: true, balanceValue: 3, balanceDisplay: '$3', cost7dActual: 9, cost7dDisplay: '$9', cost7dCalls: 4, costTodayDisplay: '$1' },
    { id: 'magpie:api', kind: 'balance', label: 'API', available: false },
    ...['proxy_required', 'no_credentials', 'token_expired', 'unauthorized', 'unreachable', 'error'].map((s) => cc({ ccProStatus: s })),
    cc({ ccProStatus: 'error', ccProError: '官方配额接口返回 HTTP 500' }), cc({ available: true, h5: win, ccProSystemDefault: true, ccProScope: 'remote', ccProSource: 'local-oauth' }),
    cc({ available: true, h5: win, codedAccount: true, ccProProfileId: 'abcdef', ccProAccountRegion: 'tw', ccProScope: 'local', ccProSource: 'orca-native' })];
  await inEnglish(() => {
    const bad = [];
    const see = (name, value) => bad.push(...leftovers(value, name));
    for (const pool of pools) for (const mode of [{}, { refreshing: true }, { neverFetched: true }]) {
      const id = pool?.id || 'gemini';
      see('chip', view.buildQuotaChipView({ pool, poolId: id, poolExists: Boolean(pool), chipText: router.formatTightestQuotaChip(pool), chipTitle: router.formatQuotaChipTitle(pool), ...mode }));
      see('empty', view.describePoolEmptyState(pool, { poolId: id, ...mode }));
      see('card', router.buildPoolCardViewModel(pool, () => '40%'));
    }
    see('note', view.describeRouteNote({ routedPoolId: 'claude', selectedPoolId: 'codex', pools: {} }));
    see('note', view.describeRouteNote({ routedPoolId: 'claude', selectedPoolId: 'claude', pools: {}, agent: 'claude' }));
    see('tabs', view.buildPoolTabs({ gemini: pools[1], codex: pools[2] }, null, { routedPoolId: 'gemini' }));
    const stream = G.__orcaPrismStreamTelemetry;
    for (const meta of [null, { active: true }, { active: true, tps: 40, ttftRawSec: 1, source: 'protocol' }, { tps: 40, source: 'dom-observer' }]) for (const suppressCarryover of [false, true]) {
      see('speed', view.buildSpeedView(view.resolveSessionSpeed({ streamMeta: meta, suppressCarryover, formatSourceLabel: stream.formatStreamSourceLabel }), { cloudAvgTps: 50, cloudAvgTtftSec: 1 }));
    }
    const kv = G.__orcaPrismSessionKv;
    const states = [{ hasIdentity: false }, { isWorking: true }, { isRemote: true }, { isRemote: true, cloudSyncPending: true }, { settling: true }, { sessionKv: { isBlank: true } }, {}, { sessionKv: { matched: true, cacheHitPct: 80, lastHitPct: 90, turns: 3, source: 'local-claude' } }];
    for (const s of states) {
      const phase = view.classifySessionPhase(s);
      see('cache', view.buildCacheView({ sessionKv: s.sessionKv, phase, kvDisplay: kv.formatCacheHitDisplay(s.sessionKv, 88), breakdown: { readText: '1k tok', creationText: '1k tok' }, matchedSourceLabel: kv.formatCacheSourceLabel(s.sessionKv) }));
      see('ctx', view.buildContextView({ usedTokens: 90000, maxTokens: 200000, usedPct: 45, hasContextData: phase.phase === 'matched', phase, thresholds: { autoLine: 160000 } }));
    }
    for (const source of ['protocol-live', 'local-agy', 'local-codex', 'cloud-session', 'fiber', 'blank', 'unmatched', 'global-7d', 'none']) see('source', kv.formatCacheSourceLabel({ source, turns: 3, userTurns: 2 }));
    for (const usedTokens of [0, 90000, 150000, 158000, 190000]) for (const cacheHitPct of [10, 95]) see('compact', G.__orcaPrismCompactAdvisor.evaluateCompactAdvice({ usedTokens, maxTokens: 200000, modelRaw: 'claude', hasContextData: true, cacheHitPct }));
    assert.deepEqual([...new Set(bad)], []);
  });
});

test('语言存进设置：旧文件没有这一项也照用，只改这一项', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-i18n-'));
  const template = path.join(dir, 'config.json');
  const user = path.join(dir, 'user.json');
  try {
    fs.writeFileSync(template, '{}');
    fs.writeFileSync(user, '{"look":"classic","mine":{"a":1}}');
    assert.equal(Object.hasOwn(readConfig(template, user), 'language'), false);
    assert.equal(savePagePatch({ id: 'lang-1', patch: { language: 'en' } }, template, user), null);
    assert.deepEqual(JSON.parse(fs.readFileSync(user, 'utf8')), { look: 'classic', mine: { a: 1 }, language: 'en' });
    const bundle = buildInjectionBundle({ rootDir: ROOT, config: readConfig(template, user), bundle: { css: '', scripts: [], hash: '' } });
    assert.match(bundle, /"language":"en"/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('命令行跟着语言走', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-i18n-home-'));
  try {
    // 空的用户目录：连不上任何 Orca，只看它怎么说
    const run = (PRISM_LANG) => spawnSync(process.execPath, [path.join(ROOT, 'scripts/check-orca.mjs')], {
      encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home, APPDATA: home, XDG_CONFIG_HOME: home, PRISM_LANG },
    }).stdout;
    assert.match(run('zh'), /Prism 只读检查（不会改动 Orca）[\s\S]*\[不行\] 连不上 Orca/);
    const en = run('en');
    assert.match(en, /Prism read-only check[\s\S]*\[fail\] Couldn’t connect to Orca/);
    assert.equal(isCjk(en), false);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
