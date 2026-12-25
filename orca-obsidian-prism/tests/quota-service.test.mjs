import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  TELEMETRY_ENDPOINT,
  buildTelemetryUrl,
  createQuotaService,
  formatCountdown,
  mergeFallbackPools,
  parseTelemetryApiPayload,
  readLocalRollupUsage,
} from '../src/quota-service.mjs';
import { triggerManualQuotaRefresh } from '../src/daemon.mjs';

const TEST_ENDPOINT = 'http://198.51.100.10:18445/api/telemetry';
const NOW = Date.parse('2026-12-01T16:20:00Z');
const RESET = '2026-12-01T18:25:00Z';
const WEEK = '2026-12-08T07:20:00Z';
const PLACEHOLDER = '1970-01-01T00:00:00Z';

function fixture() {
  const agy = (id, window, remaining_fraction, reset_time) => ({ id, window, remaining_fraction, reset_time });
  return {
    quota_fetched_at: '2026-12-01T16:11:00Z', quota_age_sec: 540, quota_stale: false,
    quotas: {
      agy: { groups: {
        'Gemini Models': { buckets: [agy('gemini-5h', '5h', 0.7314, RESET), agy('gemini-weekly', 'weekly', 0.852, WEEK)] },
        'Claude and GPT models': { buckets: [agy('3p-5h', '5h', 1, PLACEHOLDER), agy('3p-weekly', 'weekly', 0.623, WEEK)] },
      } },
      codex: {
        user: { email: 'redacted@example.invalid' }, token: 'TEST_SENTINEL',
        windows: [
          { name: '5 hours', lane: 'images', remaining: 3, used: 97, resetsAt: RESET },
          { name: '5 hours', lane: 'text', remaining: 94.2, used: 91, resetsAt: RESET },
          { name: '7 days', lane: 'text', remaining: 98, used: 2, resetsAt: WEEK },
        ],
      },
    },
    periods: { today: { totals: { cache_hit_pct: 61.8, total_tokens: 123_456, calls: 81 } } },
    speed: { today_tps: 35, today_ttft_ms: 735, avg_tps: 22, avg_ttft_ms: 1000 },
  };
}

function tempOptions(t) {
  const parent = path.resolve(os.tmpdir());
  const dir = fs.mkdtempSync(path.join(parent, '棱镜额度-'));
  assert.equal(path.dirname(path.resolve(dir)), parent);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return { cachePath: path.join(dir, '配额.json'), rollupPath: path.join(dir, '统计.json') };
}

function makeRollup(rollupPath, withToday = true) {
  const record = { lastModifiedSec: 123, days: {
    '2026-12-01': { input: 100, cacheRead: 300, total: 400, calls: 5 },
  } };
  const first = { record };
  if (withToday) first.record.days['2026-12-02'] = { input: 60, cacheRead: 40, total: 100, calls: 3 };
  fs.writeFileSync(rollupPath, JSON.stringify({ scopes: { local: { first } } }));
}

test('倒计时覆盖秒、小时、整天、占位值和过期边界', () => {
  const countdown = (ms) => formatCountdown(new Date(NOW + ms).toISOString(), NOW);
  assert.equal(countdown(1), '1m');
  assert.equal(countdown(59 * 60_000), '59m');
  assert.equal(countdown(60 * 60_000), '1h');
  assert.equal(countdown(24 * 3600_000), '1d');
  assert.equal(formatCountdown(RESET, NOW), '2h 5m');
  assert.equal(formatCountdown(WEEK, NOW), '6d 15h');
  assert.equal(countdown(0), '');
  assert.equal(countdown(-1), '');
  for (const value of [null, '', 'invalid', PLACEHOLDER, '1971-12-31T00:00:00Z', '2026-02-30T08:00:00Z']) {
    assert.equal(formatCountdown(value, 0), '');
  }
});

test('按组名、配额窗口标识和 Codex 通道严格隔离，并剥离敏感字段', () => {
  const raw = fixture();
  const actual = parseTelemetryApiPayload(raw, NOW);
  assert.deepEqual(Object.keys(actual.pools), ['gemini', 'claude', 'codex']);
  const check = (id, provider, h5, weekly) => {
    const pool = actual.pools[id];
    assert.equal(pool.id, id);
    assert.equal(pool.available, true);
    assert.equal(pool.provider, provider);
    assert.deepEqual([pool.h5.remainingPct, pool.h5.usedPct], h5);
    assert.deepEqual([pool.weekly.remainingPct, pool.weekly.usedPct], weekly);
    assert.equal(pool.weekly.resetText, '6d 15h');
  };
  check('gemini', 'AGY · Gemini', [73.1, 26.9], [85.2, 14.8]);
  check('claude', 'AGY · Claude & GPT', [100, 0], [62.3, 37.7]);
  check('codex', 'Codex / ChatGPT', [94.2, 5.8], [98, 2]);
  assert.deepEqual(actual.pools.claude.h5, { remainingPct: 100, usedPct: 0, resetAt: null, resetText: '' });
  assert.deepEqual(actual.pools.gemini.h5, { remainingPct: 73.1, usedPct: 26.9, resetAt: RESET, resetText: '2h 5m' });
  assert.deepEqual(actual.usage, {
    cacheHitPct: 61.8, todayTokens: 123456, todayCalls: 81, recentCacheHitPct: null,
    avgTps: 35, avgTtftSec: 0.735, source: 'telemetry-api',
  });
  assert.doesNotMatch(JSON.stringify(actual), /email|example\.invalid|TEST_SENTINEL/);
  assert.equal(actual.stale, false);
  assert.equal(actual.quotaFetchedAt, raw.quota_fetched_at);
  assert.equal(actual.cacheHitPct, actual.usage.cacheHitPct);
});

test('数组组、缺失窗口、异常百分比和旧重置时间各自独立处理', () => {
  const raw = fixture();
  raw.quota_stale = true;
  raw.quotas.agy.groups = Object.entries(raw.quotas.agy.groups).map(([label, group]) => ({ label, ...group }));
  raw.quotas.agy.groups[0].buckets[0].remaining_fraction = -2;
  raw.quotas.agy.groups[0].buckets[1].remaining_fraction = null;
  raw.quotas.agy.groups[1].buckets = [raw.quotas.agy.groups[0].buckets[0]];
  raw.quotas.codex.windows[1].remaining = 115;
  raw.quotas.codex.windows[1].resetsAt = '2026-12-01T10:00:00Z';
  raw.quotas.codex.windows[2].resetsAt = 'invalid';
  const { pools, stale } = parseTelemetryApiPayload(raw, NOW);
  assert.equal(stale, true);
  assert.equal(pools.gemini.h5.remainingPct, 0);
  assert.equal(pools.gemini.weekly, null);
  assert.equal(pools.claude.available, false);
  assert.equal(pools.codex.h5.remainingPct, 100);
  assert.equal(pools.codex.h5.resetText, '');
  assert.equal(pools.codex.weekly.resetAt, null);
});

test('开源默认未配置远端遥测地址时零外发请求，自动回退纯本地只读统计模式', async (t) => {
  assert.equal(TELEMETRY_ENDPOINT, '');
  const files = tempOptions(t);
  makeRollup(files.rollupPath);
  let calls = 0;
  const service = createQuotaService({
    ...files,
    fetchImpl: async () => {
      calls += 1;
      throw new Error('不应发起远端请求');
    },
  });
  const snap = await service.getSnapshot({ nowMs: NOW });
  assert.equal(calls, 0);
  assert.equal(snap.source, 'local-only');
  assert.equal(snap.cacheHitPct, 40);
  const cachedSync = await service.refreshCachedSnapshot({ nowMs: NOW });
  assert.equal(cachedSync.skipped, true);
  const manual = await service.refreshQuotaNow({ nowMs: NOW });
  assert.equal(manual.ok, false);
  assert.match(manual.error, /未配置远端遥测地址/);
  assert.equal(calls, 0);
});

test('启动只读请求仅发一次 ?live=0，无自动轮询，并发 getSnapshot 共享单飞', async (t) => {
  const files = tempOptions(t);
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(String(url));
    await new Promise((r) => setTimeout(r, 12));
    return Response.json(fixture());
  };
  const service = createQuotaService({ ...files, endpoint: TEST_ENDPOINT, fetchImpl });
  const [a, b] = await Promise.all([service.getSnapshot({ nowMs: NOW }), service.getSnapshot({ nowMs: NOW })]);
  assert.equal(a, b);
  assert.equal(urls.length, 1);
  assert.equal(new URL(urls[0]).searchParams.get('live'), '0');

  // 即使跨过 65s / 10min，getSnapshot 也绝不再自动轮询远端接口
  const later1 = await service.getSnapshot({ nowMs: NOW + 65_000 });
  const later2 = await service.getSnapshot({ nowMs: NOW + 600_000 });
  assert.equal(later1, a);
  assert.equal(later2, a);
  assert.equal(urls.length, 1);

  // 验证 daemon.mjs 不再存在周期远端额度刷新定时器
  const daemonSrc = fs.readFileSync(new URL('../src/daemon.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(daemonSrc, /\bTELEMETRY_INTERVAL\b/, 'daemon.mjs 不应残留周期远端额度刷新常量');
  assert.doesNotMatch(fs.readFileSync(files.cachePath, 'utf8'), /email|example\.invalid|TEST_SENTINEL/);
  assert.deepEqual(fs.readdirSync(path.dirname(files.cachePath)), [path.basename(files.cachePath)]);
  assert.equal(buildTelemetryUrl('http://127.0.0.1:18445/api/telemetry', false), 'http://127.0.0.1:18445/api/telemetry?live=0');
  assert.equal(buildTelemetryUrl('http://127.0.0.1:18445/api/telemetry', true), 'http://127.0.0.1:18445/api/telemetry?live=1');
});

test('手动刷新请求 ?live=1，并发两次调用触发 single-flight 只发出 1 次 fetch 并原子落盘', async (t) => {
  const files = tempOptions(t);
  const urls = [];
  let release;
  const gate = new Promise((r) => { release = r; });
  const fetchImpl = async (url) => {
    urls.push(String(url));
    if (urls.length === 1) return Response.json(fixture());
    await gate;
    const fresh = fixture();
    fresh.quota_fetched_at = '2026-12-01T16:25:00Z';
    fresh.quotas.agy.groups['Gemini Models'].buckets[0].remaining_fraction = 0.684;
    return Response.json(fresh);
  };
  const service = createQuotaService({ ...files, endpoint: TEST_ENDPOINT, fetchImpl });
  const init = await service.getSnapshot({ nowMs: NOW });
  assert.equal(init.pools.gemini.h5.remainingPct, 73.1);

  const p1 = service.refreshQuotaNow({ nowMs: NOW + 300_000 });
  const p2 = service.refreshQuotaNow({ nowMs: NOW + 300_050 });
  assert.equal(p1, p2, '并发手动刷新必须复用同一 Promise');
  release();
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(urls.length, 2, '初始化 1 次 ?live=0 + 手动并发只发 1 次 ?live=1');
  assert.equal(new URL(urls[0]).searchParams.get('live'), '0');
  assert.equal(new URL(urls[1]).searchParams.get('live'), '1');
  assert.equal(r1.ok, true);
  assert.equal(r1.error, null);
  assert.equal(r2.snapshot.pools.gemini.h5.remainingPct, 68.4);
  assert.equal(r2.snapshot.quotaFetchedAt, '2026-12-01T16:25:00Z');
  assert.equal(service.getCurrentSnapshot().pools.gemini.h5.remainingPct, 68.4);
  assert.equal(JSON.parse(fs.readFileSync(files.cachePath, 'utf8')).pools.gemini.h5.remainingPct, 68.4);
});

test('北京日期换日，缺少今日数据时回退最近一天缓存命中率', (t) => {
  const { rollupPath } = tempOptions(t);
  makeRollup(rollupPath);
  assert.equal(readLocalRollupUsage(rollupPath, NOW).cacheHitPct, 40);
  assert.equal(readLocalRollupUsage(rollupPath, NOW - 3600_000).todayTokens, 400);
  makeRollup(rollupPath, false);
  const recent = readLocalRollupUsage(rollupPath, NOW);
  assert.equal(recent.cacheHitPct, 75);
  assert.equal(recent.recentCacheHitPct, 75);
  assert.equal(recent.todayTokens, 0);
});

test('在线优先用 API 统计，手动刷新失败时保留上次有效三池快照并返回 error 不归零', async (t) => {
  const files = tempOptions(t);
  makeRollup(files.rollupPath);
  let offline = false;
  const service = createQuotaService({ ...files, endpoint: TEST_ENDPOINT, fetchImpl: async () => {
    if (offline) throw new Error('模拟离线');
    return Response.json(fixture());
  } });
  const live = await service.getSnapshot({ nowMs: NOW });
  assert.equal(live.usage.cacheHitPct, 61.8);
  assert.equal(live.usage.recentCacheHitPct, 40);
  assert.equal(live.usage.source, 'telemetry-api');

  offline = true;
  const failed = await service.refreshQuotaNow({ nowMs: NOW + 120_000 });
  assert.equal(failed.ok, false);
  assert.ok(typeof failed.error === 'string' && failed.error.length > 0, '失败必须返回清晰 error 说明');
  const fallback = failed.snapshot;
  assert.equal(fallback.stale, true);
  assert.equal(fallback.updatedAt, live.updatedAt);
  assert.equal(fallback.quotaFetchedAt, live.quotaFetchedAt);
  assert.equal(fallback.pools.gemini.h5.remainingPct, 73.1);
  assert.equal(fallback.pools.claude.weekly.remainingPct, 62.3);
  assert.equal(fallback.pools.codex.h5.remainingPct, 94.2);
  assert.equal(fallback.pools.codex.h5.resetText, '2h 3m');

  // 新实例冷启动离线时读取磁盘缓存与本地 rollup
  const coldOffline = createQuotaService({ ...files, endpoint: TEST_ENDPOINT, fetchImpl: async () => { throw new Error('冷启动离线'); } });
  const diskFallback = await coldOffline.getSnapshot({ nowMs: NOW + 120_000 });
  assert.equal(diskFallback.source, 'disk-cache');
  assert.equal(diskFallback.stale, true);
  assert.equal(diskFallback.pools.codex.h5.remainingPct, 94.2);
  assert.equal(diskFallback.cacheHitPct, 40);
  assert.equal(diskFallback.todayTokens, 100);
  assert.equal(diskFallback.todayCalls, 3);
  assert.equal(diskFallback.usage.source, 'rollup-cache');
});

test('没有磁盘缓存时首次 ?live=0 超时回退本地统计，手动刷新仍可立即请求 ?live=1 恢复', async (t) => {
  const files = tempOptions(t);
  const urls = [];
  let signal;
  let succeed = false;
  const service = createQuotaService({ ...files, endpoint: TEST_ENDPOINT, cachedTimeoutMs: 10, liveTimeoutMs: 1000, fetchImpl: (url, options) => {
    urls.push(String(url));
    signal = options.signal;
    if (!succeed) return new Promise(() => {});
    return Promise.resolve(Response.json(fixture()));
  } });
  const local = await service.getSnapshot({ nowMs: NOW });
  assert.equal(signal.aborted, true);
  assert.equal(local.source, 'local-only');
  assert.equal(local.stale, true);
  assert.equal(local.usage.source, 'none');
  for (const pool of Object.values(local.pools)) {
    assert.equal(pool.available, false);
    assert.equal(pool.h5, null);
    assert.equal(pool.weekly, null);
  }
  // 再次 getSnapshot 绝不自动重发远端请求
  await service.getSnapshot({ nowMs: NOW + 60_000 });
  assert.equal(urls.length, 1);
  assert.equal(new URL(urls[0]).searchParams.get('live'), '0');

  // 用户手动刷新触发 ?live=1 立即恢复有效三池数据
  succeed = true;
  const recovered = await service.refreshQuotaNow({ nowMs: NOW + 61_000 });
  assert.equal(urls.length, 2);
  assert.equal(new URL(urls[1]).searchParams.get('live'), '1');
  assert.equal(recovered.ok, true);
  assert.equal(recovered.snapshot.pools.gemini.weekly.remainingPct, 85.2);
});

test('守护进程手动刷新通道广播加载态与最新快照且支持单飞并发去重', async (t) => {
  const files = tempOptions(t);
  let calls = 0;
  const service = createQuotaService({ ...files, endpoint: TEST_ENDPOINT, fetchImpl: async () => {
    calls += 1;
    await new Promise((r) => setTimeout(r, 15));
    return Response.json(fixture());
  } });
  const evalExprs = [];
  const fakeSessions = new Map([['page-1', {
    client: {
      async send(method, params) {
        if (method === 'Runtime.evaluate') evalExprs.push(params.expression);
        return { result: { value: true } };
      },
    },
    lastLocalKvAt: 0,
    lastLocalKvDigest: '',
  }]]);
  const [res1, res2] = await Promise.all([
    triggerManualQuotaRefresh({ service, sessions: fakeSessions }),
    triggerManualQuotaRefresh({ service, sessions: fakeSessions }),
  ]);
  assert.equal(calls, 1, '守护进程通道并发触发必须单飞只发 1 次远端刷新');
  assert.equal(res1.ok, true);
  assert.equal(res2.ok, true);
  assert.ok(evalExprs.some((e) => e.includes('__orcaPrismQuotaRefreshState') && e.includes('"refreshing":true')));
  assert.ok(evalExprs.some((e) => e.includes('__orcaPrismPushTelemetry') && e.includes('"refreshing":false')));
});

test('按需同步 refreshCachedSnapshot 仅发 ?live=0 且请求序号防旧包倒灌覆盖新包', async (t) => {
  const files = tempOptions(t);
  const urls = [];
  let releaseSlowCached;
  let callIndex = 0;

  const service = createQuotaService({
    ...files,
    endpoint: TEST_ENDPOINT,
    fetchImpl: async (url) => {
      urls.push(String(url));
      const idx = ++callIndex;
      if (idx === 1) {
        // 首次启动 ?live=0 故意慢于随后的手动 ?live=1，验证防旧包倒灌
        await new Promise((resolve) => { releaseSlowCached = resolve; });
        const slow = fixture();
        slow.quota_fetched_at = '2026-12-01T16:00:00Z';
        slow.quotas.agy.groups['Gemini Models'].buckets[0].remaining_fraction = 0.50;
        return Response.json(slow);
      }
      if (idx === 2) {
        const fast = fixture();
        fast.quota_fetched_at = '2026-12-01T16:30:00Z';
        fast.quotas.agy.groups['Gemini Models'].buckets[0].remaining_fraction = 0.88;
        return Response.json(fast);
      }
      const synced = fixture();
      synced.quota_fetched_at = '2026-12-01T16:35:00Z';
      synced.quotas.agy.groups['Gemini Models'].buckets[0].remaining_fraction = 0.88;
      return Response.json(synced);
    },
  });

  const slowInit = service.getSnapshot({ nowMs: NOW });
  const fastManual = service.refreshQuotaNow({ nowMs: NOW + 1000 });
  const manualRes = await fastManual;
  assert.equal(manualRes.snapshot.pools.gemini.h5.remainingPct, 88);

  // 现在放行较早发起但较晚到达的旧 ?live=0，绝不可覆盖 88%
  releaseSlowCached();
  await slowInit;
  assert.equal(service.getCurrentSnapshot().pools.gemini.h5.remainingPct, 88, '迟到的旧包绝不可覆盖较新的手动刷新快照');

  // 最小间隔内按需同步被防抖跳过，不发远端请求；超出间隔后仅发 ?live=0
  const skipped = await service.refreshCachedSnapshot({ nowMs: NOW + 5000, minIntervalMs: 15_000 });
  assert.equal(skipped.skipped, true);
  assert.equal(urls.length, 2);

  const synced = await service.refreshCachedSnapshot({ nowMs: NOW + 20_000, minIntervalMs: 15_000 });
  assert.equal(synced.skipped, false);
  assert.equal(urls.length, 3);
  assert.equal(new URL(urls[2]).searchParams.get('live'), '0');
});

function magpieFixture() {
  const base = fixture();
  base.quotas.magpie_providers = [
    {
      id: 'hapi',
      name: 'Hapi',
      short_label: 'Hapi',
      kind: 'balance',
      available: true,
      balance_display: '$95.74',
      balance_value: 95.74,
      currency: 'USD',
      currency_symbol: '$',
      cost_7d_actual: 3.88,
      cost_7d_display: '$3.88',
      cost_7d_currency: 'USD',
      cost_7d_source: 'provider_actual',
      cost_7d_calls: 49,
      cost_today_actual: 2.45,
      cost_today_display: '$2.45',
      windows: [],
      plan: null,
      read_at: '2026-12-06T12:30:54+08:00',
      last_served_at: '2026-12-06T04:30:32Z',
      last: true,
      read_deferred: false,
      models: ['hapi/claude-opus-5-5', 'hapi/claude-sonnet-5-5', 'hapi/claude-fable-5-2'],
      match_tokens: ['hapi'],
      api_key: 'SECRET_SHOULD_BE_STRIPPED',
    },
    {
      id: 'deepseek',
      name: 'DeepSeek',
      short_label: 'DS',
      kind: 'balance',
      available: true,
      balance_display: '¥1514.16',
      balance_value: 1514.16,
      currency: 'CNY',
      currency_symbol: '¥',
      cost_7d_actual: 1.25,
      cost_7d_display: '$1.25',
      cost_7d_currency: 'USD',
      cost_7d_source: 'magpie_usage',
      cost_7d_calls: 18,
      windows: [],
      last: false,
      models: ['deepseek/deepseek-chat', 'deepseek/deepseek-reasoner'],
      match_tokens: ['deepseek'],
    },
    {
      id: 'codex',
      name: 'Codex',
      short_label: 'Codex',
      kind: 'subscription',
      available: true,
      plan: 'plus',
      read_deferred: false,
      windows: [
        { slot: 'h5', name: '5 hours', remaining_pct: 99, used_pct: 1, reset_at: RESET },
        { slot: 'weekly', name: '7 days', remaining_pct: 82, used_pct: 18, reset_at: WEEK },
      ],
      models: ['codex/gpt-6.2-sol'],
      match_tokens: ['codex'],
    },
    {
      id: 'claude',
      name: 'Claude Code',
      short_label: 'CC Pro',
      kind: 'subscription',
      available: true,
      plan: 'pro',
      read_deferred: false,
      windows: [
        { slot: 'h5', name: '5 hours', remaining_pct: 87.5, used_pct: 12.5, reset_at: RESET },
        { slot: 'weekly', name: '7 days', remaining_pct: 64, used_pct: 36, reset_at: WEEK },
      ],
      models: ['claude/claude-opus-5-5'],
      match_tokens: ['claude'],
    },
    {
      id: 'openrouter',
      name: 'OpenRouter',
      short_label: 'OR',
      kind: 'balance',
      available: true,
      balance_display: '$42.50',
      balance_value: 42.5,
      currency: 'USD',
      currency_symbol: '$',
      cost_7d_actual: 6.1,
      cost_7d_display: '$6.10',
      cost_7d_currency: 'USD',
      cost_7d_source: 'provider_actual',
      cost_7d_calls: 23,
      models: ['openrouter/qwen-3', 'openrouter/kimi-k2'],
      match_tokens: ['openrouter'],
    },
  ];
  return base;
}

test('动态解析 magpie_providers（含 Hapi/DeepSeek/Codex去重/CC Pro/未知新增提供商）并输出有序 poolOrder', () => {
  const actual = parseTelemetryApiPayload(magpieFixture(), NOW);
  assert.deepEqual(actual.poolOrder, [
    'gemini',
    'claude',
    'codex',
    'magpie:hapi',
    'magpie:deepseek',
    'magpie:claude',
    'magpie:openrouter',
  ]);
  assert.equal(actual.pools['magpie:codex'], undefined, 'codex 不得生成重复的 magpie:codex 池');
  assert.equal(actual.pools.codex.plan, 'plus');
  assert.deepEqual(actual.pools.codex.models, ['codex/gpt-6.2-sol']);

  const hapi = actual.pools['magpie:hapi'];
  assert.equal(hapi.kind, 'balance');
  assert.equal(hapi.magpieId, 'hapi');
  assert.equal(hapi.label, 'Hapi');
  assert.equal(hapi.tabLabel, 'Hapi');
  assert.equal(hapi.provider, 'Hapi · Magpie API');
  assert.equal(hapi.balanceDisplay, '$95.74');
  assert.equal(hapi.balanceValue, 95.74);
  assert.equal(hapi.cost7dActual, 3.88);
  assert.equal(hapi.cost7dDisplay, '$3.88');
  assert.equal(hapi.cost7dSource, 'provider_actual');
  assert.equal(hapi.cost7dCalls, 49);
  assert.equal(hapi.costTodayDisplay, '$2.45');
  assert.equal(hapi.last, true);

  const ds = actual.pools['magpie:deepseek'];
  assert.equal(ds.kind, 'balance');
  assert.equal(ds.tabLabel, 'DS');
  assert.equal(ds.currency, 'CNY');
  assert.equal(ds.currencySymbol, '¥');
  assert.equal(ds.balanceDisplay, '¥1514.16');
  assert.equal(ds.cost7dDisplay, '$1.25');
  assert.equal(ds.cost7dCurrency, 'USD');

  const ccPro = actual.pools['magpie:claude'];
  assert.equal(ccPro.kind, 'window');
  assert.equal(ccPro.tabLabel, 'CC Pro');
  assert.equal(ccPro.provider, 'Claude Code · Magpie');
  assert.equal(ccPro.h5.remainingPct, 87.5);
  assert.equal(ccPro.weekly.remainingPct, 64);

  const orPool = actual.pools['magpie:openrouter'];
  assert.equal(orPool.kind, 'balance');
  assert.equal(orPool.tabLabel, 'OR');
  assert.equal(orPool.provider, 'OpenRouter · Magpie API');
  assert.doesNotMatch(JSON.stringify(actual), /SECRET_SHOULD_BE_STRIPPED|api_key/);
});

test('旧版无 magpie_providers 字段时自动从 quotas.hapi 与 quotas.deepseek + deepseek_usage 合成动态余额池', () => {
  const legacy = fixture();
  legacy.quotas.hapi = {
    available: true,
    balance_display: '$88.12',
    week: { actual_cost_usd: 4.56, calls: 12 },
    today: { actual_cost_usd: 0.78 },
    models: ['hapi/claude-opus-5-5'],
    last: true,
  };
  legacy.quotas.deepseek = {
    available: true,
    balance_display: '¥1200.50',
    currency: 'CNY',
  };
  legacy.quotas.deepseek_usage = {
    '7d': { cost_usd: 2.34, calls: 31 },
    today: { cost_usd: 0.45 },
  };
  const parsed = parseTelemetryApiPayload(legacy, NOW);
  assert.deepEqual(parsed.poolOrder, ['gemini', 'claude', 'codex', 'magpie:hapi', 'magpie:deepseek']);
  assert.equal(parsed.pools['magpie:hapi'].balanceValue, 88.12);
  assert.equal(parsed.pools['magpie:hapi'].cost7dActual, 4.56);
  assert.equal(parsed.pools['magpie:hapi'].cost7dCalls, 12);
  assert.equal(parsed.pools['magpie:deepseek'].tabLabel, 'DS');
  assert.equal(parsed.pools['magpie:deepseek'].balanceValue, 1200.5);
  assert.equal(parsed.pools['magpie:deepseek'].cost7dActual, 2.34);
  assert.equal(parsed.pools['magpie:deepseek'].cost7dDisplay, '$2.34');
});

test('动态 Magpie 池在磁盘持久化、离线启动、mergeFallbackPools 与刷新失败中完整保留不丢失', async (t) => {
  const files = tempOptions(t);
  let mode = 'full';
  const service = createQuotaService({
    ...files,
    endpoint: TEST_ENDPOINT,
    fetchImpl: async () => {
      if (mode === 'fail') throw new Error('模拟断网');
      if (mode === 'partial-degraded') {
        const degraded = magpieFixture();
        degraded.quotas.magpie_providers[0].available = false;
        degraded.quotas.magpie_providers[0].balance_display = null;
        degraded.quotas.magpie_providers[0].balance_value = null;
        degraded.quotas.magpie_providers[0].cost_7d_actual = null;
        degraded.quotas.magpie_providers[0].cost_7d_display = null;
        return Response.json(degraded);
      }
      return Response.json(magpieFixture());
    },
  });

  const live = await service.getSnapshot({ nowMs: NOW });
  assert.equal(live.pools['magpie:openrouter'].balanceDisplay, '$42.50');

  // 单提供商探测失败时，mergeFallbackPools 保留上次有效的余额池快照
  mode = 'partial-degraded';
  const partial = await service.refreshQuotaNow({ nowMs: NOW + 60_000 });
  assert.equal(partial.ok, true);
  assert.equal(partial.snapshot.pools['magpie:hapi'].balanceDisplay, '$95.74');
  assert.equal(partial.snapshot.pools['magpie:hapi'].cost7dDisplay, '$3.88');

  // 整体刷新失败时，retainSnapshotOnFailure 保留动态池与 poolOrder
  mode = 'fail';
  const failed = await service.refreshQuotaNow({ nowMs: NOW + 120_000 });
  assert.equal(failed.ok, false);
  assert.deepEqual(failed.snapshot.poolOrder, live.poolOrder);
  assert.equal(failed.snapshot.pools['magpie:openrouter'].balanceDisplay, '$42.50');

  // 新实例冷启动离线时，从 .quota-cache.json 完整恢复全部动态 Magpie 池
  const coldOffline = createQuotaService({
    ...files,
    endpoint: TEST_ENDPOINT,
    fetchImpl: async () => { throw new Error('冷启动离线'); },
  });
  const fromDisk = await coldOffline.getSnapshot({ nowMs: NOW + 180_000 });
  assert.equal(fromDisk.source, 'disk-cache');
  assert.deepEqual(fromDisk.poolOrder, live.poolOrder);
  assert.equal(fromDisk.pools['magpie:hapi'].balanceDisplay, '$95.74');
  assert.equal(fromDisk.pools['magpie:deepseek'].balanceDisplay, '¥1514.16');
  assert.equal(fromDisk.pools['magpie:claude'].weekly.remainingPct, 64);
  assert.equal(fromDisk.pools['magpie:openrouter'].balanceDisplay, '$42.50');

  // 直接验证 mergeFallbackPools 静态保留动态池
  const baseOnly = parseTelemetryApiPayload(fixture(), NOW);
  const merged = mergeFallbackPools(baseOnly.pools, live.pools, NOW + 200_000, {
    nextOrder: baseOnly.poolOrder,
    prevOrder: live.poolOrder,
    preserveMissingDynamic: true,
  });
  assert.equal(merged.pools['magpie:hapi'].balanceDisplay, '$95.74');
  assert.ok(merged.poolOrder.includes('magpie:openrouter'));
});
