import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeCloudSessions } from './session-kv-service.mjs';

const ROOT_DIR = fileURLToPath(new URL('../', import.meta.url));
// 开源默认不预设任何私有远端遥测地址，可通过 local.config.json 或环境变量 ORCA_PRISM_TELEMETRY_URL 启用
export const TELEMETRY_ENDPOINT = '';
const CACHE_PATH = path.join(ROOT_DIR, '.quota-cache.json');
const ROLLUP_PATH = path.join(os.homedir(), '.gemini', 'config', 'obsidian-prism-usage-rollup-cache.json');
const CACHED_TIMEOUT_MS = 10_000;
const LIVE_TIMEOUT_MS = 45_000;
const POOLS = [
  ['gemini', 'Gemini', 'AGY · Gemini'],
  ['claude', 'Claude', 'AGY · Claude & GPT'],
  ['codex', 'Codex', 'Codex / ChatGPT'],
];

export function buildTelemetryUrl(endpoint = TELEMETRY_ENDPOINT, live = false) {
  const url = new URL(endpoint);
  url.searchParams.set('live', live ? '1' : '0');
  return url.toString();
}

const array = (value) => Array.isArray(value) ? value : [];
const number = (value) => Number.isFinite(value) ? value : null;
const count = (value) => Math.max(0, number(value) ?? 0);
const round1 = (value) => Math.round(value * 10) / 10;
const pct = (value) => round1(Math.min(100, Math.max(0, value)));

function validIso(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return null;
  const date = value.slice(0, 10);
  const midnight = new Date(date + 'T00:00:00Z');
  if (!Number.isFinite(midnight.getTime()) || midnight.toISOString().slice(0, 10) !== date) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).getUTCFullYear() > 1971 ? value : null;
}

export function formatCountdown(resetIso, nowMs = Date.now()) {
  const resetAt = validIso(resetIso);
  const diffMs = resetAt ? Date.parse(resetAt) - nowMs : 0;
  if (!(diffMs > 0)) return '';
  const minutes = Math.floor(diffMs / 60_000);
  const hours = Math.floor(minutes / 60);
  if (hours >= 24) {
    const days = Math.floor(hours / 24) + 'd';
    return hours % 24 ? days + ' ' + hours % 24 + 'h' : days;
  }
  if (hours) return hours + 'h' + (minutes % 60 ? ' ' + minutes % 60 + 'm' : '');
  return Math.max(1, minutes) + 'm';
}

function windowQuota(remaining, reset, nowMs) {
  if (!Number.isFinite(remaining)) return null;
  const remainingPct = pct(remaining);
  const resetAt = validIso(reset);
  return { remainingPct, usedPct: round1(100 - remainingPct), resetAt, resetText: formatCountdown(resetAt, nowMs) };
}

function buildPools(getWindow) {
  return Object.fromEntries(POOLS.map(([id, label, provider]) => {
    const h5 = getWindow(id, 'h5');
    const weekly = getWindow(id, 'weekly');
    return [id, { id, label, provider, available: Boolean(h5 || weekly), h5, weekly }];
  }));
}

function getGroup(groups, name) {
  if (Array.isArray(groups)) return groups.find((group) => (group?.name ?? group?.label) === name);
  return groups?.[name];
}

function emptyUsage() {
  return {
    cacheHitPct: null, todayTokens: 0, todayCalls: 0, recentCacheHitPct: null,
    avgTps: null, avgTtftSec: null, source: 'none',
  };
}

function withUsage(fields, usage) {
  const { cacheHitPct, todayTokens, todayCalls, recentCacheHitPct } = usage;
  return { version: 2, ...fields, usage, cacheHitPct, todayTokens, todayCalls, recentCacheHitPct };
}

export function parseTelemetryApiPayload(rawJson, nowMs = Date.now()) {
  const groups = rawJson?.quotas?.agy?.groups;
  const codex = array(rawJson?.quotas?.codex?.windows).filter((item) => item && item.lane !== 'images');
  const agy = {
    gemini: array(getGroup(groups, 'Gemini Models')?.buckets),
    claude: array(getGroup(groups, 'Claude and GPT models')?.buckets),
  };
  const pools = buildPools((id, slot) => {
    const short = slot === 'h5';
    if (id === 'codex') {
      const item = codex.find((entry) => entry.name === (short ? '5 hours' : '7 days'));
      return windowQuota(item?.remaining, item?.resetsAt, nowMs);
    }
    const prefix = id === 'gemini' ? 'gemini' : '3p';
    const item = agy[id].find((entry) => entry?.id === prefix + (short ? '-5h' : '-weekly'));
    const fraction = number(item?.remaining_fraction);
    return fraction === null ? null : windowQuota(fraction * 100, item.reset_time, nowMs);
  });

  const totals = rawJson?.periods?.today?.totals;
  const totals7d = rawJson?.periods?.['7d']?.totals;
  const speed = rawJson?.speed;
  const ttftMs = number(speed?.today_ttft_ms) ?? number(speed?.avg_ttft_ms);
  const cacheHit = number(totals?.cache_hit_pct);
  const cacheHit7d = number(totals7d?.cache_hit_pct);
  const usage = {
    ...emptyUsage(),
    cacheHitPct: cacheHit === null ? null : pct(cacheHit),
    todayTokens: count(totals?.total_tokens),
    todayCalls: count(totals?.calls),
    avgTps: number(speed?.today_tps) ?? number(speed?.avg_tps),
    avgTtftSec: ttftMs === null ? null : ttftMs / 1000,
    source: totals || speed ? 'telemetry-api' : 'none',
  };
  return withUsage({
    updatedAt: nowMs, cloudUpdatedAt: nowMs, quotaFetchedAt: validIso(rawJson?.quota_fetched_at),
    source: 'telemetry-api', stale: Boolean(rawJson?.quota_stale), pools,
    global7dCacheHitPct: cacheHit7d === null ? null : pct(cacheHit7d),
    cloudSessions: normalizeCloudSessions(rawJson?.sessions),
  }, usage);
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

export function readLocalRollupUsage(cacheFilePath = ROLLUP_PATH, nowMs = Date.now()) {
  const scope = readJson(cacheFilePath)?.scopes?.local;
  if (!scope || typeof scope !== 'object') return emptyUsage();
  const todayKey = new Date(nowMs + 8 * 3600_000).toISOString().slice(0, 10);
  let todayIn = 0;
  let todayCache = 0;
  let todayTokens = 0;
  let todayCalls = 0;
  let latestModSec = -1;
  let recent = null;

  for (const item of Object.values(scope)) {
    const rec = item?.record;
    const days = rec?.days;
    if (!days || typeof days !== 'object') continue;
    const today = days[todayKey];
    todayIn += Number(today?.input) || 0;
    todayCache += Number(today?.cacheRead) || 0;
    todayTokens += Number(today?.total) || 0;
    todayCalls += Number(today?.calls) || 0;

    const modSec = Number(rec.lastModifiedSec || item.lastModifiedSec || 0);
    const lastKey = Object.keys(days).sort().at(-1);
    if (lastKey && modSec > latestModSec) {
      latestModSec = modSec;
      recent = days[lastKey];
    }
  }

  const ratio = (input, cached) => input + cached > 0 ? pct(cached / (input + cached) * 100) : null;
  const recentCacheHitPct = ratio(Number(recent?.input) || 0, Number(recent?.cacheRead) || 0);
  return {
    ...emptyUsage(),
    cacheHitPct: ratio(todayIn, todayCache) ?? recentCacheHitPct,
    todayTokens, todayCalls, recentCacheHitPct, source: recent ? 'rollup-cache' : 'none',
  };
}

function rebuildPoolsWithNow(sourcePools, nowMs) {
  return buildPools((id, slot) => {
    const entry = sourcePools?.[id]?.[slot] ?? null;
    return windowQuota(entry?.remainingPct, entry?.resetAt, nowMs);
  });
}

function mergeFallbackPools(nextPools, prevPools, nowMs) {
  if (!prevPools || typeof prevPools !== 'object') return nextPools;
  const prevRebuilt = rebuildPoolsWithNow(prevPools, nowMs);
  return Object.fromEntries(POOLS.map(([id]) => {
    const nextPool = nextPools[id];
    const prevPool = prevRebuilt[id];
    if (!nextPool?.available && prevPool?.available) return [id, prevPool];
    if (nextPool?.available && prevPool?.available) {
      return [id, {
        ...nextPool,
        h5: nextPool.h5 ?? prevPool.h5,
        weekly: nextPool.weekly ?? prevPool.weekly,
      }];
    }
    return [id, nextPool];
  }));
}

function readDiskSnapshot(cachePath, nowMs, usage) {
  const cached = readJson(cachePath);
  const usable = cached?.version === 2 && cached.pools && typeof cached.pools === 'object';
  return withUsage({
    updatedAt: usable ? number(cached.updatedAt) ?? nowMs : nowMs,
    cloudUpdatedAt: usable ? number(cached.cloudUpdatedAt) ?? number(cached.updatedAt) ?? 0 : 0,
    quotaFetchedAt: usable ? validIso(cached.quotaFetchedAt) : null,
    source: usable ? 'disk-cache' : 'local-only',
    stale: true,
    global7dCacheHitPct: usable ? number(cached.global7dCacheHitPct) : null,
    cloudSessions: usable && Array.isArray(cached.cloudSessions) ? cached.cloudSessions : [],
    pools: rebuildPoolsWithNow(usable ? cached.pools : null, nowMs),
  }, usage);
}

function retainSnapshotOnFailure(base, cachePath, nowMs, local) {
  if (base?.pools && Object.values(base.pools).some((p) => p?.available)) {
    const prevUsage = base.usage && base.usage.source === 'telemetry-api' ? base.usage : local;
    return withUsage({
      ...base,
      pools: rebuildPoolsWithNow(base.pools, nowMs),
      stale: true,
    }, prevUsage);
  }
  return readDiskSnapshot(cachePath, nowMs, local);
}

function persistSnapshot(cachePath, snapshot) {
  const tempPath = cachePath + '.' + process.pid + '.tmp';
  try {
    fs.writeFileSync(tempPath, JSON.stringify(snapshot, null, 2) + '\n', 'utf8');
    fs.renameSync(tempPath, cachePath);
  } catch {
    try { fs.rmSync(tempPath, { force: true }); } catch {}
  }
}

function summarizeFetchError(err) {
  const msg = String(err?.message || '').trim();
  if (/超时|aborted|timeout/i.test(msg)) return '远端查额超时，已保留上次快照';
  if (/HTTP\s*\d+/i.test(msg)) return `远端查额失败（${msg}），已保留上次快照`;
  if (/响应无效/.test(msg)) return '远端遥测数据异常，已保留上次快照';
  return '远端接口暂不可达，已保留上次快照';
}

function normalizeTimeout(value, fallback) {
  return Number.isInteger(value) && value >= 0 && value <= 2 ** 31 - 1 ? value : fallback;
}

export function createQuotaService({
  endpoint = TELEMETRY_ENDPOINT, cachePath = CACHE_PATH, rollupPath = ROLLUP_PATH,
  timeoutMs, cachedTimeoutMs, liveTimeoutMs = LIVE_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
} = {}) {
  const normalizedEndpoint = String(endpoint || '').trim();
  const hasRemoteEndpoint = Boolean(normalizedEndpoint);
  const readTimeout = normalizeTimeout(cachedTimeoutMs ?? timeoutMs, CACHED_TIMEOUT_MS);
  const refreshTimeout = normalizeTimeout(liveTimeoutMs, LIVE_TIMEOUT_MS);
  let current = null;
  let cachedInFlight = null;
  let liveInFlight = null;
  let requestSeq = 0;
  let appliedSeq = 0;
  let lastCachedSyncAt = 0;

  async function fetchRemote(live, timeout, nowMs) {
    if (!hasRemoteEndpoint) throw new Error('未配置远端遥测地址');
    const url = buildTelemetryUrl(normalizedEndpoint, live);
    const controller = new AbortController();
    let timer;
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error('遥测接口超时'));
      }, timeout);
    });

    const request = async () => {
      const response = await fetchImpl(url, { signal: controller.signal, redirect: 'error', credentials: 'omit' });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const raw = await response.json();
      if (!raw || typeof raw !== 'object' || !raw.quotas) throw new Error('遥测接口响应无效');
      return parseTelemetryApiPayload(raw, nowMs);
    };

    try {
      return await Promise.race([request(), deadline]);
    } finally {
      clearTimeout(timer);
    }
  }

  function finalizeRemotePayload(parsed, local, nowMs, prevSnapshot) {
    const api = parsed.usage;
    const usage = api.source === 'none' ? local : {
      ...api,
      cacheHitPct: api.cacheHitPct ?? local.cacheHitPct,
      recentCacheHitPct: local.recentCacheHitPct,
    };
    const mergedPools = mergeFallbackPools(parsed.pools, prevSnapshot?.pools, nowMs);
    return withUsage({
      ...parsed,
      pools: mergedPools,
      quotaFetchedAt: parsed.quotaFetchedAt ?? prevSnapshot?.quotaFetchedAt ?? null,
    }, usage);
  }

  function commitIfLatest(seq, nextSnapshot, persist = false) {
    // 请求序号防倒灌：较晚到达的旧请求绝不覆盖较新已提交的快照与磁盘缓存
    if (seq < appliedSeq && current) return current;
    appliedSeq = seq;
    current = nextSnapshot;
    if (persist) persistSnapshot(cachePath, nextSnapshot);
    return current;
  }

  // 启动/首次只读快照：未配置远端地址时仅读本地只读统计（零外发请求）；配置了地址则仅请求一次 ?live=0
  function getSnapshot({ nowMs = Date.now() } = {}) {
    if (liveInFlight) return liveInFlight.then((res) => res.snapshot);
    if (current) return Promise.resolve(current);
    if (cachedInFlight) return cachedInFlight;

    const seq = ++requestSeq;
    cachedInFlight = (async () => {
      const local = readLocalRollupUsage(rollupPath, nowMs);
      const diskBase = readDiskSnapshot(cachePath, nowMs, local);
      if (!hasRemoteEndpoint) {
        return commitIfLatest(seq, current ?? diskBase, false);
      }
      try {
        const parsed = await fetchRemote(false, readTimeout, nowMs);
        lastCachedSyncAt = nowMs;
        return commitIfLatest(seq, finalizeRemotePayload(parsed, local, nowMs, current ?? diskBase), true);
      } catch {
        return commitIfLatest(seq, current ?? diskBase, false);
      }
    })().finally(() => {
      cachedInFlight = null;
    });
    return cachedInFlight;
  }

  // 按需轻量同步云端缓存会话列表（未配置远端地址时直接跳过；配置时仅请求 ?live=0，内置单飞与最小间隔防抖）
  function refreshCachedSnapshot({ nowMs = Date.now(), minIntervalMs = 15_000, force = false } = {}) {
    if (liveInFlight) return liveInFlight.then((res) => ({ ok: res.ok, snapshot: res.snapshot, skipped: false }));
    if (!hasRemoteEndpoint) {
      const local = readLocalRollupUsage(rollupPath, nowMs);
      const base = current ?? readDiskSnapshot(cachePath, nowMs, local);
      return Promise.resolve({ ok: false, snapshot: base, skipped: true });
    }
    if (!force && current && lastCachedSyncAt > 0 && nowMs - lastCachedSyncAt < minIntervalMs) {
      return Promise.resolve({ ok: true, snapshot: current, skipped: true });
    }
    if (cachedInFlight) {
      return cachedInFlight.then((snapshot) => ({ ok: true, snapshot, skipped: false }));
    }

    const seq = ++requestSeq;
    const run = (async () => {
      const local = readLocalRollupUsage(rollupPath, nowMs);
      const prevBase = current ?? readDiskSnapshot(cachePath, nowMs, local);
      try {
        const parsed = await fetchRemote(false, readTimeout, nowMs);
        lastCachedSyncAt = nowMs;
        const next = finalizeRemotePayload(parsed, local, nowMs, current ?? prevBase);
        return commitIfLatest(seq, next, true);
      } catch {
        return current ?? prevBase;
      }
    })().finally(() => {
      if (cachedInFlight === run) cachedInFlight = null;
    });
    cachedInFlight = run;
    return run.then((snapshot) => ({ ok: Boolean(snapshot && snapshot.source === 'telemetry-api'), snapshot, skipped: false }));
  }

  // 手动强制刷新：未配置远端地址时直接返回本地只读状态提示；配置时请求 ?live=1（45s 超时），内置单飞去重
  function refreshQuotaNow({ nowMs = Date.now() } = {}) {
    if (liveInFlight) return liveInFlight;

    const seq = ++requestSeq;
    liveInFlight = (async () => {
      const local = readLocalRollupUsage(rollupPath, nowMs);
      const prevBase = current ?? readDiskSnapshot(cachePath, nowMs, local);
      if (!hasRemoteEndpoint) {
        const committed = commitIfLatest(seq, prevBase, false);
        return { ok: false, snapshot: committed, error: '未配置远端遥测地址（当前为本地只读统计模式）' };
      }
      try {
        const parsed = await fetchRemote(true, refreshTimeout, nowMs);
        lastCachedSyncAt = nowMs;
        const next = finalizeRemotePayload(parsed, local, nowMs, current ?? prevBase);
        const committed = commitIfLatest(seq, next, true);
        return { ok: true, snapshot: committed, error: null };
      } catch (err) {
        const fallback = retainSnapshotOnFailure(current ?? prevBase, cachePath, nowMs, local);
        const committed = commitIfLatest(seq, fallback, false);
        return { ok: false, snapshot: committed, error: summarizeFetchError(err) };
      }
    })().finally(() => {
      liveInFlight = null;
    });
    return liveInFlight;
  }

  function getCurrentSnapshot() {
    return current;
  }

  return { getSnapshot, refreshCachedSnapshot, refreshQuotaNow, getCurrentSnapshot };
}
