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
const CORE_POOL_IDS = POOLS.map(([id]) => id);

export function buildTelemetryUrl(endpoint = TELEMETRY_ENDPOINT, live = false) {
  const url = new URL(endpoint);
  url.searchParams.set('live', live ? '1' : '0');
  return url.toString();
}

const array = (value) => Array.isArray(value) ? value : [];
const number = (value) => Number.isFinite(value) ? value : null;
const count = (value) => Math.max(0, number(value) ?? 0);
const round1 = (value) => Math.round(value * 10) / 10;
const round2 = (value) => Math.round(value * 100) / 100;
const pct = (value) => round1(Math.min(100, Math.max(0, value)));
const str = (value) => typeof value === 'string' && value.trim() ? value.trim() : null;

function sanitizeTokenList(list) {
  const seen = new Set();
  const out = [];
  for (const item of array(list)) {
    if (typeof item !== 'string') continue;
    const clean = item.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

function parseAmount(value, fallbackDisplay) {
  if (Number.isFinite(value)) return round2(value);
  if (typeof fallbackDisplay === 'string') {
    const cleaned = fallbackDisplay.replace(/,/g, '');
    const match = cleaned.match(/-?\d+(?:\.\d+)?/);
    if (match) {
      const parsed = Number(match[0]);
      if (Number.isFinite(parsed)) return round2(parsed);
    }
  }
  return null;
}

function resolveCurrency(currency, symbol, display) {
  const cur = str(currency)?.toUpperCase();
  if (cur) return cur;
  if (symbol === '¥' || symbol === '￥' || /[¥￥]/.test(String(display || ''))) return 'CNY';
  return 'USD';
}

function resolveCurrencySymbol(currency, explicitSymbol, display) {
  const sym = str(explicitSymbol);
  if (sym) return sym;
  return resolveCurrency(currency, null, display) === 'CNY' ? '¥' : '$';
}

function formatAmountDisplay(value, symbol) {
  if (!Number.isFinite(value)) return null;
  return `${symbol || '$'}${value.toFixed(2)}`;
}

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
    return [id, {
      id,
      magpieId: id === 'codex' ? 'codex' : null,
      kind: 'window',
      label,
      tabLabel: label,
      provider,
      available: Boolean(h5 || weekly),
      h5,
      weekly,
      plan: null,
      readDeferred: false,
      last: false,
      lastServedAt: null,
      readAt: null,
      models: [],
      matchTokens: [],
    }];
  }));
}

function parseMagpieWindowSlot(windows, slot, nowMs) {
  const list = array(windows);
  const item = list.find((entry) => {
    if (!entry || typeof entry !== 'object') return false;
    if (entry.slot === slot) return true;
    const name = String(entry.name || entry.label || '').toLowerCase();
    return slot === 'h5' ? /5\s*h/.test(name) : /week|7\s*d/.test(name);
  });
  if (!item) return null;
  const remaining = number(item.remaining_pct) ?? number(item.remaining);
  return windowQuota(remaining, item.reset_at ?? item.resetsAt, nowMs);
}

function defaultProviderLabels(magpieId, rawName, rawShortLabel, kind) {
  const name = str(rawName);
  const short = str(rawShortLabel);
  if (magpieId === 'claude' && kind === 'window') {
    const label = name || 'Claude Code';
    return { label, tabLabel: short || 'CC Pro', provider: 'Claude Code · Magpie' };
  }
  if (magpieId === 'deepseek') {
    const label = name || 'DeepSeek';
    return { label, tabLabel: short || 'DS', provider: `${label} · Magpie API` };
  }
  if (magpieId === 'hapi') {
    const label = name || 'Hapi';
    return { label, tabLabel: short || 'Hapi', provider: `${label} · Magpie API` };
  }
  const fallbackName = magpieId.replace(/[-_]+/g, ' ').replace(/\b[a-z]/g, (ch) => ch.toUpperCase());
  const label = name || fallbackName;
  const tabLabel = short || label;
  const provider = kind === 'balance' ? `${label} · Magpie API` : `${label} · Magpie`;
  return { label, tabLabel, provider };
}

function synthesizeLegacyMagpieProviders(quotas) {
  const synthesized = [];
  const hapi = quotas?.hapi;
  if (hapi && typeof hapi === 'object') {
    const balVal = number(hapi.balance_value) ?? number(hapi.balance_usd) ?? number(hapi.balance);
    const balDisp = str(hapi.balance_display);
    const weekCost = number(hapi.cost_7d_actual) ?? number(hapi.week?.actual_cost_usd) ?? number(hapi.week?.cost_usd);
    if (balDisp || balVal !== null || weekCost !== null) {
      synthesized.push({
        id: 'hapi',
        name: str(hapi.name) || 'Hapi',
        short_label: str(hapi.short_label) || 'Hapi',
        kind: 'balance',
        available: hapi.available ?? (Boolean(balDisp) || balVal !== null || weekCost !== null),
        balance_display: balDisp,
        balance_value: balVal,
        currency: hapi.currency ?? 'USD',
        currency_symbol: hapi.currency_symbol ?? '$',
        cost_7d_actual: weekCost,
        cost_7d_display: str(hapi.cost_7d_display) ?? (weekCost !== null ? `$${round2(weekCost).toFixed(2)}` : null),
        cost_7d_currency: hapi.cost_7d_currency ?? 'USD',
        cost_7d_source: str(hapi.cost_7d_source) ?? (weekCost !== null ? 'provider_actual' : null),
        cost_7d_calls: number(hapi.cost_7d_calls) ?? number(hapi.week?.calls),
        cost_today_actual: number(hapi.cost_today_actual) ?? number(hapi.today?.actual_cost_usd),
        cost_today_display: str(hapi.cost_today_display),
        read_at: hapi.read_at,
        last_served_at: hapi.last_served_at,
        last: Boolean(hapi.last),
        read_deferred: Boolean(hapi.read_deferred),
        models: hapi.models,
        match_tokens: hapi.match_tokens ?? ['hapi'],
      });
    }
  }
  const ds = quotas?.deepseek;
  const dsUsage7d = quotas?.deepseek_usage?.['7d'];
  const dsUsageToday = quotas?.deepseek_usage?.today;
  if ((ds && typeof ds === 'object') || (dsUsage7d && typeof dsUsage7d === 'object')) {
    const balVal = number(ds?.balance_value) ?? number(ds?.balance) ?? number(ds?.total_balance) ?? number(ds?.balance_cny);
    const balDisp = str(ds?.balance_display);
    const cost7d = number(dsUsage7d?.cost_usd) ?? number(dsUsage7d?.actual_cost_usd) ?? number(dsUsage7d?.cost) ?? number(ds?.cost_7d_actual);
    if (balDisp || balVal !== null || cost7d !== null) {
      const currency = resolveCurrency(ds?.currency, ds?.currency_symbol, balDisp);
      synthesized.push({
        id: 'deepseek',
        name: str(ds?.name) || 'DeepSeek',
        short_label: str(ds?.short_label) || 'DS',
        kind: 'balance',
        available: ds?.available ?? (Boolean(balDisp) || balVal !== null || cost7d !== null),
        balance_display: balDisp,
        balance_value: balVal,
        currency,
        currency_symbol: resolveCurrencySymbol(currency, ds?.currency_symbol, balDisp),
        cost_7d_actual: cost7d,
        cost_7d_display: str(ds?.cost_7d_display) ?? (cost7d !== null ? `$${round2(cost7d).toFixed(2)}` : null),
        cost_7d_currency: str(ds?.cost_7d_currency) || 'USD',
        cost_7d_source: str(ds?.cost_7d_source) ?? (cost7d !== null ? 'magpie_usage' : null),
        cost_7d_calls: number(dsUsage7d?.calls) ?? number(ds?.cost_7d_calls),
        cost_today_actual: number(dsUsageToday?.cost_usd) ?? number(dsUsageToday?.cost) ?? number(ds?.cost_today_actual),
        cost_today_display: str(ds?.cost_today_display),
        read_at: ds?.read_at,
        last_served_at: ds?.last_served_at,
        last: Boolean(ds?.last),
        read_deferred: Boolean(ds?.read_deferred),
        models: ds?.models,
        match_tokens: ds?.match_tokens ?? ['deepseek'],
      });
    }
  }
  return synthesized;
}

function buildMagpiePoolEntry(entry, nowMs) {
  if (!entry || typeof entry !== 'object') return null;
  const rawId = str(entry.id);
  if (!rawId) return null;
  const magpieId = rawId.toLowerCase().replace(/^magpie:/, '');
  if (!magpieId) return null;

  const isWindow =
    entry.kind === 'subscription' ||
    entry.kind === 'window' ||
    (entry.kind !== 'balance' && Array.isArray(entry.windows) && entry.windows.length > 0);

  if (isWindow) {
    const h5 = parseMagpieWindowSlot(entry.windows, 'h5', nowMs);
    const weekly = parseMagpieWindowSlot(entry.windows, 'weekly', nowMs);
    const labels = defaultProviderLabels(magpieId, entry.name, entry.short_label, 'window');
    return {
      poolId: magpieId === 'codex' ? 'codex' : `magpie:${magpieId}`,
      magpieId,
      kind: 'window',
      label: labels.label,
      tabLabel: labels.tabLabel,
      provider: labels.provider,
      available: Boolean(h5 || weekly),
      h5,
      weekly,
      plan: str(entry.plan),
      readDeferred: Boolean(entry.read_deferred),
      last: Boolean(entry.last),
      lastServedAt: validIso(entry.last_served_at),
      readAt: validIso(entry.read_at),
      models: sanitizeTokenList(entry.models),
      matchTokens: sanitizeTokenList([magpieId, ...array(entry.match_tokens)]),
    };
  }

  const labels = defaultProviderLabels(magpieId, entry.name, entry.short_label, 'balance');
  const balanceDisplayRaw = str(entry.balance_display);
  const currency = resolveCurrency(entry.currency, entry.currency_symbol, balanceDisplayRaw);
  const currencySymbol = resolveCurrencySymbol(currency, entry.currency_symbol, balanceDisplayRaw);
  const balanceValue = parseAmount(entry.balance_value, balanceDisplayRaw);
  const balanceDisplay = balanceDisplayRaw || formatAmountDisplay(balanceValue, currencySymbol);

  const cost7dDisplayRaw = str(entry.cost_7d_display);
  const cost7dCurrency = resolveCurrency(entry.cost_7d_currency, null, cost7dDisplayRaw);
  const cost7dSymbol = resolveCurrencySymbol(cost7dCurrency, null, cost7dDisplayRaw);
  const cost7dActual = parseAmount(entry.cost_7d_actual, cost7dDisplayRaw);
  const cost7dDisplay = cost7dDisplayRaw || formatAmountDisplay(cost7dActual, cost7dSymbol);

  const costTodayDisplayRaw = str(entry.cost_today_display);
  const costTodayActual = parseAmount(entry.cost_today_actual, costTodayDisplayRaw);
  const costTodayDisplay = costTodayDisplayRaw || formatAmountDisplay(costTodayActual, cost7dSymbol);

  const cost7dCallsRaw = number(entry.cost_7d_calls);
  const cost7dCalls = cost7dCallsRaw === null ? null : Math.max(0, Math.round(cost7dCallsRaw));

  const available =
    typeof entry.available === 'boolean'
      ? entry.available
      : Boolean(balanceDisplay || balanceValue !== null || cost7dActual !== null || cost7dDisplay);

  return {
    poolId: `magpie:${magpieId}`,
    id: `magpie:${magpieId}`,
    magpieId,
    kind: 'balance',
    label: labels.label,
    tabLabel: labels.tabLabel,
    provider: labels.provider,
    available,
    balanceDisplay,
    balanceValue,
    currency,
    currencySymbol,
    cost7dActual,
    cost7dDisplay,
    cost7dCurrency,
    cost7dSource: str(entry.cost_7d_source),
    cost7dCalls,
    costTodayActual,
    costTodayDisplay,
    last: Boolean(entry.last),
    lastServedAt: validIso(entry.last_served_at),
    readAt: validIso(entry.read_at),
    readDeferred: Boolean(entry.read_deferred),
    models: sanitizeTokenList(entry.models),
    matchTokens: sanitizeTokenList([magpieId, ...array(entry.match_tokens)]),
  };
}

function normalizeRemoteCcProStatus(rawStatus, available, stale) {
  const s = (str(rawStatus) || '').toLowerCase();
  if (s === 'auth_error' || s === 'unauthorized' || s === 'invalid_auth') return 'unauthorized';
  if (s === 'token_expired' || s === 'expired') return 'token_expired';
  if (s === 'no_credentials' || s === 'unconfigured' || s === 'missing_credentials') return 'no_credentials';
  if (s === 'proxy_required') return 'proxy_required';
  if (s === 'unreachable' || s === 'network_error' || s === 'timeout') return 'unreachable';
  if (s === 'ok' && available) return 'ok';
  if (s === 'error') return 'error';
  if (available) return 'ok';
  return stale ? 'unreachable' : 'error';
}

function parseRemoteCcProWindows(rawObj, nowMs) {
  if (!rawObj || typeof rawObj !== 'object') return { h5: null, weekly: null };
  let h5 = null;
  let weekly = null;
  if (Array.isArray(rawObj.windows)) {
    h5 = parseMagpieWindowSlot(rawObj.windows, 'h5', nowMs);
    weekly = parseMagpieWindowSlot(rawObj.windows, 'weekly', nowMs);
  } else {
    const h5Raw = rawObj.h5 || rawObj.five_hour;
    const wRaw = rawObj.weekly || rawObj.seven_day;
    if (h5Raw && typeof h5Raw === 'object') {
      const rem = number(h5Raw.remainingPct) ?? number(h5Raw.remaining_pct) ?? number(h5Raw.remaining) ??
        (number(h5Raw.utilization) !== null ? 100 - number(h5Raw.utilization) : null);
      h5 = windowQuota(rem, h5Raw.resetAt ?? h5Raw.reset_at ?? h5Raw.resets_at ?? h5Raw.resetsAt, nowMs);
    }
    if (wRaw && typeof wRaw === 'object') {
      const rem = number(wRaw.remainingPct) ?? number(wRaw.remaining_pct) ?? number(wRaw.remaining) ??
        (number(wRaw.utilization) !== null ? 100 - number(wRaw.utilization) : null);
      weekly = windowQuota(rem, wRaw.resetAt ?? wRaw.reset_at ?? wRaw.resets_at ?? wRaw.resetsAt, nowMs);
    }
  }
  return { h5, weekly };
}

function parseRemoteCcProAccount(rawAcc, nowMs) {
  if (!rawAcc || typeof rawAcc !== 'object') return null;
  const { h5, weekly } = parseRemoteCcProWindows(rawAcc, nowMs);
  const rawStatus = (str(rawAcc.status) || '').toLowerCase();
  const stale = Boolean(rawAcc.stale);
  const authBroken = rawStatus === 'auth_error' || rawStatus === 'unauthorized' || rawStatus === 'token_expired';
  const hasWindows = Boolean(h5 || weekly);
  const available = !authBroken && (typeof rawAcc.available === 'boolean' ? rawAcc.available && hasWindows : hasWindows);
  const status = normalizeRemoteCcProStatus(rawStatus, available, stale);
  return {
    profileId: str(rawAcc.profile_uuid ?? rawAcc.profile_id ?? rawAcc.profileId ?? rawAcc.id),
    email: str(rawAcc.email ?? rawAcc.account_email ?? rawAcc.accountEmail),
    region: str(rawAcc.region),
    active: Boolean(rawAcc.active),
    available,
    status,
    stale,
    error: str(rawAcc.error),
    plan: str(rawAcc.plan),
    h5: available ? h5 : null,
    weekly: available ? weekly : null,
    readAt: validIso(rawAcc.fetched_at ?? rawAcc.read_at ?? rawAcc.readAt),
  };
}

function parseRemoteCcProPool(rawCcPro, nowMs) {
  if (!rawCcPro || typeof rawCcPro !== 'object') return null;
  const parsedAccounts = array(rawCcPro.accounts)
    .map((acc) => parseRemoteCcProAccount(acc, nowMs))
    .filter(Boolean);
  const activeAccount = parsedAccounts.find((acc) => acc.active) || null;

  const topWindows = parseRemoteCcProWindows(rawCcPro, nowMs);
  const topRawStatus = (str(rawCcPro.status) || '').toLowerCase();
  const topStale = Boolean(rawCcPro.stale ?? activeAccount?.stale);
  const topAuthBroken = topRawStatus === 'auth_error' || topRawStatus === 'unauthorized' || topRawStatus === 'token_expired';
  const topHasWindows = Boolean(topWindows.h5 || topWindows.weekly);
  const topAvailable = !topAuthBroken && (typeof rawCcPro.available === 'boolean' ? rawCcPro.available && topHasWindows : topHasWindows);

  // 若存在 active 账号，优先严格对齐该 active 账号的状态与元数据；仅当未返回 accounts 时回退顶层窗口
  const useActiveAccount = Boolean(activeAccount);
  const effectiveAvailable = useActiveAccount
    ? activeAccount.available
    : topAvailable;
  const effectiveH5 = effectiveAvailable ? (useActiveAccount ? (activeAccount.h5 ?? topWindows.h5) : topWindows.h5) : null;
  const effectiveWeekly = effectiveAvailable ? (useActiveAccount ? (activeAccount.weekly ?? topWindows.weekly) : topWindows.weekly) : null;
  const effectiveStatus = useActiveAccount
    ? activeAccount.status
    : normalizeRemoteCcProStatus(topRawStatus, effectiveAvailable, topStale);
  const effectiveError = effectiveAvailable
    ? null
    : (useActiveAccount ? activeAccount.error : null) || str(rawCcPro.error) || null;

  if (!effectiveAvailable && !parsedAccounts.length && !str(rawCcPro.status)) {
    return null;
  }

  return {
    id: 'cc-pro',
    magpieId: null,
    kind: 'window',
    label: str(rawCcPro.name || rawCcPro.label) || 'Claude Code',
    tabLabel: str(rawCcPro.short_label || rawCcPro.tabLabel) || 'CC Pro',
    provider: str(rawCcPro.provider) || 'Claude Code · Official',
    available: effectiveAvailable,
    h5: effectiveH5,
    weekly: effectiveWeekly,
    plan: (useActiveAccount ? activeAccount.plan : null) || str(rawCcPro.plan),
    readDeferred: false,
    last: false,
    lastServedAt: validIso(rawCcPro.last_served_at ?? rawCcPro.lastServedAt),
    readAt:
      (useActiveAccount ? activeAccount.readAt : null) ||
      validIso(rawCcPro.fetched_at ?? rawCcPro.read_at ?? rawCcPro.readAt) ||
      (effectiveAvailable ? new Date(nowMs).toISOString() : null),
    models: sanitizeTokenList(rawCcPro.models),
    matchTokens: [],
    ccProStatus: effectiveStatus,
    ccProError: effectiveError,
    ccProSource: 'remote-cc-pro',
    ccProScope: 'remote',
    ccProStale: useActiveAccount ? activeAccount.stale : topStale,
    ccProProxyConfigured: false,
    ccProProxyScheme: null,
    ccProProfileId:
      (useActiveAccount ? activeAccount.profileId : null) ||
      str(rawCcPro.active_profile_uuid ?? rawCcPro.profile_uuid ?? rawCcPro.profile_id ?? rawCcPro.profileId),
    ccProAccountEmail:
      (useActiveAccount ? activeAccount.email : null) ||
      str(rawCcPro.active_email ?? rawCcPro.email ?? rawCcPro.account_email ?? rawCcPro.accountEmail),
    ccProAccountRegion:
      (useActiveAccount ? activeAccount.region : null) ||
      str(rawCcPro.active_region ?? rawCcPro.region),
    ccProSystemDefault: false,
    ccProAccounts: parsedAccounts,
  };
}

function buildPoolOrder(pools, preferredOrder = []) {
  const seen = new Set();
  const order = [];
  const push = (id) => {
    if (typeof id !== 'string' || !id || seen.has(id) || !(id in pools)) return;
    seen.add(id);
    order.push(id);
  };
  for (const id of CORE_POOL_IDS) push(id);
  if ('cc-pro' in pools) push('cc-pro');
  for (const id of array(preferredOrder)) push(id);
  for (const id of Object.keys(pools)) push(id);
  return order;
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

const explicitMagpiePayloads = new WeakSet();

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

  const hasExplicitMagpieList = Array.isArray(rawJson?.quotas?.magpie_providers);
  const magpieEntries = hasExplicitMagpieList
    ? rawJson.quotas.magpie_providers
    : synthesizeLegacyMagpieProviders(rawJson?.quotas);

  const dynamicOrder = [];
  for (const entry of magpieEntries) {
    const parsedEntry = buildMagpiePoolEntry(entry, nowMs);
    if (!parsedEntry) continue;
    if (parsedEntry.poolId === 'codex') {
      // 若 magpie_providers 包含 codex，直接合入核心 codex 池，绝不生成重复的 Codex Tab
      const mergedH5 = pools.codex.h5 ?? parsedEntry.h5;
      const mergedWeekly = pools.codex.weekly ?? parsedEntry.weekly;
      pools.codex = {
        ...pools.codex,
        h5: mergedH5,
        weekly: mergedWeekly,
        available: Boolean(mergedH5 || mergedWeekly),
        plan: parsedEntry.plan ?? pools.codex.plan,
        readDeferred: parsedEntry.readDeferred,
        last: parsedEntry.last,
        lastServedAt: parsedEntry.lastServedAt,
        readAt: parsedEntry.readAt,
        models: parsedEntry.models.length ? parsedEntry.models : pools.codex.models,
        matchTokens: parsedEntry.matchTokens.length ? parsedEntry.matchTokens : pools.codex.matchTokens,
      };
      continue;
    }
    const { poolId, ...poolData } = parsedEntry;
    if (!(poolId in pools)) {
      dynamicOrder.push(poolId);
    }
    pools[poolId] = { id: poolId, ...poolData };
  }
  const remoteCcPro = parseRemoteCcProPool(rawJson?.quotas?.cc_pro ?? rawJson?.quotas?.ccPro, nowMs);
  if (remoteCcPro) {
    pools['cc-pro'] = remoteCcPro;
  }
  const poolOrder = buildPoolOrder(pools, dynamicOrder);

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
  const payload = withUsage({
    updatedAt: nowMs, cloudUpdatedAt: nowMs, quotaFetchedAt: validIso(rawJson?.quota_fetched_at),
    source: 'telemetry-api', stale: Boolean(rawJson?.quota_stale), pools, poolOrder,
    global7dCacheHitPct: cacheHit7d === null ? null : pct(cacheHit7d),
    cloudSessions: normalizeCloudSessions(rawJson?.sessions),
  }, usage);
  if (hasExplicitMagpieList) explicitMagpiePayloads.add(payload);
  return payload;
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

function rebuildSinglePool(id, rawPool, nowMs) {
  if (!rawPool || typeof rawPool !== 'object') return null;
  if (rawPool.kind === 'balance') {
    const magpieId = str(rawPool.magpieId) || id.replace(/^magpie:/, '');
    const labels = defaultProviderLabels(magpieId, rawPool.label, rawPool.tabLabel, 'balance');
    const balanceDisplay = str(rawPool.balanceDisplay);
    const currency = resolveCurrency(rawPool.currency, rawPool.currencySymbol, balanceDisplay);
    const currencySymbol = resolveCurrencySymbol(currency, rawPool.currencySymbol, balanceDisplay);
    const balanceValue = parseAmount(rawPool.balanceValue, balanceDisplay);
    const cost7dDisplay = str(rawPool.cost7dDisplay);
    const cost7dCurrency = resolveCurrency(rawPool.cost7dCurrency, null, cost7dDisplay);
    const cost7dActual = parseAmount(rawPool.cost7dActual, cost7dDisplay);
    const costTodayDisplay = str(rawPool.costTodayDisplay);
    const costTodayActual = parseAmount(rawPool.costTodayActual, costTodayDisplay);
    const cost7dCallsRaw = number(rawPool.cost7dCalls);
    return {
      id,
      magpieId,
      kind: 'balance',
      label: str(rawPool.label) || labels.label,
      tabLabel: str(rawPool.tabLabel) || labels.tabLabel,
      provider: str(rawPool.provider) || labels.provider,
      available: Boolean(rawPool.available ?? (balanceDisplay || balanceValue !== null || cost7dActual !== null)),
      balanceDisplay: balanceDisplay || formatAmountDisplay(balanceValue, currencySymbol),
      balanceValue,
      currency,
      currencySymbol,
      cost7dActual,
      cost7dDisplay: cost7dDisplay || formatAmountDisplay(cost7dActual, resolveCurrencySymbol(cost7dCurrency, null, cost7dDisplay)),
      cost7dCurrency,
      cost7dSource: str(rawPool.cost7dSource),
      cost7dCalls: cost7dCallsRaw === null ? null : Math.max(0, Math.round(cost7dCallsRaw)),
      costTodayActual,
      costTodayDisplay,
      last: Boolean(rawPool.last),
      lastServedAt: validIso(rawPool.lastServedAt),
      readAt: validIso(rawPool.readAt),
      readDeferred: Boolean(rawPool.readDeferred),
      models: sanitizeTokenList(rawPool.models),
      matchTokens: sanitizeTokenList([magpieId, ...array(rawPool.matchTokens)]),
    };
  }

  const h5 = windowQuota(rawPool.h5?.remainingPct, rawPool.h5?.resetAt, nowMs);
  const weekly = windowQuota(rawPool.weekly?.remainingPct, rawPool.weekly?.resetAt, nowMs);
  const magpieId = str(rawPool.magpieId) || (id.startsWith('magpie:') ? id.slice(7) : id === 'codex' ? 'codex' : null);
  const coreMatch = POOLS.find(([coreId]) => coreId === id);
  const labels = coreMatch
    ? { label: coreMatch[1], tabLabel: coreMatch[1], provider: coreMatch[2] }
    : id === 'cc-pro'
    ? { label: 'Claude Code', tabLabel: 'CC Pro', provider: 'Claude Code · Official' }
    : defaultProviderLabels(magpieId || id, rawPool.label, rawPool.tabLabel, 'window');
  const out = {
    id,
    magpieId,
    kind: 'window',
    label: str(rawPool.label) || labels.label,
    tabLabel: str(rawPool.tabLabel) || labels.tabLabel,
    provider: str(rawPool.provider) || labels.provider,
    available: Boolean(h5 || weekly),
    h5,
    weekly,
    plan: str(rawPool.plan),
    readDeferred: Boolean(rawPool.readDeferred),
    last: Boolean(rawPool.last),
    lastServedAt: validIso(rawPool.lastServedAt),
    readAt: validIso(rawPool.readAt),
    models: sanitizeTokenList(rawPool.models),
    matchTokens: sanitizeTokenList(rawPool.matchTokens),
  };
  if (id === 'cc-pro') {
    out.ccProStatus = str(rawPool.ccProStatus) || (out.available ? 'ok' : 'offline');
    out.ccProError = str(rawPool.ccProError);
    out.ccProSource = str(rawPool.ccProSource) || (out.available ? 'disk-cache' : 'none');
    out.ccProScope = str(rawPool.ccProScope) || (out.ccProSource === 'remote-cc-pro' ? 'remote' : out.ccProSource === 'local-oauth' ? 'local' : null);
    out.ccProStale = Boolean(rawPool.ccProStale);
    out.ccProProxyConfigured = Boolean(rawPool.ccProProxyConfigured);
    out.ccProProxyScheme = str(rawPool.ccProProxyScheme);
    out.ccProProfileId = str(rawPool.ccProProfileId);
    out.ccProAccountEmail = str(rawPool.ccProAccountEmail);
    out.ccProAccountRegion = str(rawPool.ccProAccountRegion);
    out.ccProSystemDefault = Boolean(rawPool.ccProSystemDefault);
    if (Array.isArray(rawPool.ccProAccounts)) {
      out.ccProAccounts = rawPool.ccProAccounts
        .filter((acc) => acc && typeof acc === 'object')
        .map((acc) => {
          const accH5 = windowQuota(acc.h5?.remainingPct, acc.h5?.resetAt, nowMs);
          const accWeekly = windowQuota(acc.weekly?.remainingPct, acc.weekly?.resetAt, nowMs);
          return {
            profileId: str(acc.profileId),
            email: str(acc.email),
            region: str(acc.region),
            active: Boolean(acc.active),
            available: Boolean(acc.available && (accH5 || accWeekly)),
            status: str(acc.status) || 'error',
            stale: Boolean(acc.stale),
            error: str(acc.error),
            plan: str(acc.plan),
            h5: accH5,
            weekly: accWeekly,
            readAt: validIso(acc.readAt),
          };
        });
    }
    if (rawPool.ccProSources && typeof rawPool.ccProSources === 'object') {
      const rebuiltSources = {};
      for (const scopeKey of ['local', 'remote']) {
        const srcPool = rawPool.ccProSources[scopeKey];
        if (srcPool && typeof srcPool === 'object') {
          const { ccProSources: _ignored, ...plainSrc } = srcPool;
          rebuiltSources[scopeKey] = rebuildSinglePool('cc-pro', plainSrc, nowMs);
        }
      }
      if (rebuiltSources.local || rebuiltSources.remote) {
        out.ccProSources = rebuiltSources;
      }
    }
  }
  return out;
}

function rebuildPoolsWithNow(sourcePools, sourceOrder, nowMs) {
  const pools = buildPools((id, slot) => {
    const entry = sourcePools?.[id]?.[slot] ?? null;
    return windowQuota(entry?.remainingPct, entry?.resetAt, nowMs);
  });
  if (sourcePools && typeof sourcePools === 'object') {
    for (const coreId of CORE_POOL_IDS) {
      if (sourcePools[coreId]) {
        const rebuiltCore = rebuildSinglePool(coreId, sourcePools[coreId], nowMs);
        if (rebuiltCore) pools[coreId] = rebuiltCore;
      }
    }
    if (sourcePools['cc-pro']) {
      const rebuiltCcPro = rebuildSinglePool('cc-pro', sourcePools['cc-pro'], nowMs);
      if (rebuiltCcPro) pools['cc-pro'] = rebuiltCcPro;
    }
    const candidateKeys = [
      ...array(sourceOrder),
      ...Object.keys(sourcePools),
    ];
    for (const id of candidateKeys) {
      if (typeof id !== 'string' || !id.startsWith('magpie:') || id === 'magpie:codex') continue;
      if (id in pools) continue;
      const rebuilt = rebuildSinglePool(id, sourcePools[id], nowMs);
      if (rebuilt) pools[id] = rebuilt;
    }
  }
  return {
    pools,
    poolOrder: buildPoolOrder(pools, sourceOrder),
  };
}

export function mergeFallbackPools(nextPools, prevPools, nowMs = Date.now(), { nextOrder = null, prevOrder = null, preserveMissingDynamic = false } = {}) {
  const baseOrder = buildPoolOrder(nextPools || {}, nextOrder);
  if (!prevPools || typeof prevPools !== 'object') {
    return { pools: nextPools, poolOrder: baseOrder };
  }
  const prevRebuilt = rebuildPoolsWithNow(prevPools, prevOrder, nowMs);
  const allIds = preserveMissingDynamic
    ? buildPoolOrder({ ...prevRebuilt.pools, ...nextPools }, [...baseOrder, ...prevRebuilt.poolOrder])
    : baseOrder;

  const merged = {};
  for (const id of allIds) {
    const nextPool = nextPools?.[id];
    const prevPool = prevRebuilt.pools[id];
    if (!nextPool) {
      if (preserveMissingDynamic && prevPool?.available) merged[id] = prevPool;
      continue;
    }
    if (!nextPool.available && prevPool?.available) {
      // CC Pro 若收到权威账号目录或明确鉴权失效状态（如切换到凭证异常账号），绝不用旧账号缓存覆盖
      if (
        id === 'cc-pro' &&
        (Array.isArray(nextPool.ccProAccounts) && nextPool.ccProAccounts.length > 0 ||
          ['unauthorized', 'token_expired', 'no_credentials', 'proxy_required'].includes(nextPool.ccProStatus))
      ) {
        merged[id] = nextPool;
      } else {
        merged[id] = prevPool;
      }
      continue;
    }
    if (nextPool.kind === 'balance') {
      if (nextPool.available && prevPool?.available && prevPool.kind === 'balance') {
        merged[id] = {
          ...nextPool,
          balanceDisplay: nextPool.balanceDisplay ?? prevPool.balanceDisplay,
          balanceValue: nextPool.balanceValue ?? prevPool.balanceValue,
          cost7dActual: nextPool.cost7dActual ?? prevPool.cost7dActual,
          cost7dDisplay: nextPool.cost7dDisplay ?? prevPool.cost7dDisplay,
          cost7dCalls: nextPool.cost7dCalls ?? prevPool.cost7dCalls,
          costTodayDisplay: nextPool.costTodayDisplay ?? prevPool.costTodayDisplay,
        };
      } else {
        merged[id] = nextPool;
      }
      continue;
    }
    if (nextPool.available && prevPool?.available && prevPool.kind !== 'balance') {
      const sameCcProAccount =
        id !== 'cc-pro' ||
        !nextPool.ccProProfileId ||
        !prevPool.ccProProfileId ||
        nextPool.ccProProfileId === prevPool.ccProProfileId;
      merged[id] = {
        ...nextPool,
        h5: nextPool.h5 ?? (sameCcProAccount ? prevPool.h5 : null),
        weekly: nextPool.weekly ?? (sameCcProAccount ? prevPool.weekly : null),
      };
      continue;
    }
    merged[id] = nextPool;
  }
  return {
    pools: merged,
    poolOrder: buildPoolOrder(merged, allIds),
  };
}

function readDiskSnapshot(cachePath, nowMs, usage) {
  const cached = readJson(cachePath);
  const usable = cached?.version === 2 && cached.pools && typeof cached.pools === 'object';
  const rebuilt = rebuildPoolsWithNow(usable ? cached.pools : null, usable ? cached.poolOrder : null, nowMs);
  return withUsage({
    updatedAt: usable ? number(cached.updatedAt) ?? nowMs : nowMs,
    cloudUpdatedAt: usable ? number(cached.cloudUpdatedAt) ?? number(cached.updatedAt) ?? 0 : 0,
    quotaFetchedAt: usable ? validIso(cached.quotaFetchedAt) : null,
    source: usable ? 'disk-cache' : 'local-only',
    stale: true,
    global7dCacheHitPct: usable ? number(cached.global7dCacheHitPct) : null,
    cloudSessions: usable && Array.isArray(cached.cloudSessions) ? cached.cloudSessions : [],
    pools: rebuilt.pools,
    poolOrder: rebuilt.poolOrder,
  }, usage);
}

function retainSnapshotOnFailure(base, cachePath, nowMs, local) {
  if (base?.pools && Object.values(base.pools).some((p) => p?.available)) {
    const prevUsage = base.usage && base.usage.source === 'telemetry-api' ? base.usage : local;
    const rebuilt = rebuildPoolsWithNow(base.pools, base.poolOrder, nowMs);
    return withUsage({
      ...base,
      pools: rebuilt.pools,
      poolOrder: rebuilt.poolOrder,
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
  ccProService = null,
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

  function stripNestedCcProSources(pool) {
    if (!pool || typeof pool !== 'object') return null;
    const { ccProSources: _ignored, ...rest } = pool;
    return rest;
  }

  function isDifferentCcProIdentity(a, b) {
    if (!a || !b) return false;
    const idA = (a.ccProProfileId || '').toLowerCase();
    const idB = (b.ccProProfileId || '').toLowerCase();
    const emailA = (a.ccProAccountEmail || '').toLowerCase();
    const emailB = (b.ccProAccountEmail || '').toLowerCase();
    if (emailA && emailB) return emailA !== emailB;
    if (idA && idB) return idA !== idB;
    return false;
  }

  /**
   * 合并官方 CC Pro 额度并完整保留 local + remote 双源：
   * - 前端可按当前活跃会话环境与 Orca 当前选中 Claude 账号动态对齐，绝不再丢失任一来源；
   * - 若远端返回了带多账号活跃标记的权威 cc_pro 且与本机残留账号并非同一账号，顶层默认优先展示远端活跃账号，防止本机旧号覆盖远端新号；
   * - 纯本地 / 无多账号元数据时沿用本机显式代理 OAuth 直采优先，保持向后兼容；
   * - 绝不让旧/空 magpie:claude 阻塞或覆盖真实 CC Pro 额度。
   */
  function applyCcProPool(snapshot, localCcPro, nowMs) {
    if (!snapshot || typeof snapshot !== 'object' || !ccProService) return snapshot;
    const nextPools = { ...(snapshot.pools || {}) };
    const existingCc = nextPools['cc-pro'];
    const rawRemoteCandidate =
      existingCc?.ccProSource === 'remote-cc-pro'
        ? existingCc
        : existingCc?.ccProSources?.remote || null;
    const remoteCcPro = stripNestedCcProSources(rawRemoteCandidate);
    const cleanLocalCcPro = stripNestedCcProSources(localCcPro);

    if (nextPools['magpie:claude'] && (nextPools['magpie:claude'].readDeferred || !nextPools['magpie:claude'].available)) {
      delete nextPools['magpie:claude'];
    }

    const remoteHasAccountCatalog = Boolean(remoteCcPro && Array.isArray(remoteCcPro.ccProAccounts) && remoteCcPro.ccProAccounts.length > 0);

    let chosen = null;
    if (remoteHasAccountCatalog) {
      // 远端返回权威多账号目录时，静态默认直接对齐远端 active 账号（含其真实 auth_error/不可用态），
      // 绝不让本机残留账号覆盖远端状态，同时在 ccProSources.local 中完整保留本机直采供本机会话按需选用
      chosen = remoteCcPro;
    } else if (cleanLocalCcPro?.available) {
      chosen = cleanLocalCcPro;
    } else if (remoteCcPro?.available) {
      chosen = remoteCcPro;
    } else if (cleanLocalCcPro) {
      // 若磁盘快照中保留了同账号上次可用 CC Pro 且本次仅因网络不可达失败，保留可用窗口并更新提示；
      // 若为 proxy_required / no_credentials / token_expired 或账号已切换，立即透明暴露最新状态
      const prevCc = stripNestedCcProSources(existingCc);
      const samePrevAccount = !isDifferentCcProIdentity(prevCc, cleanLocalCcPro);
      if (
        prevCc?.available &&
        samePrevAccount &&
        (cleanLocalCcPro.ccProStatus === 'unreachable' || cleanLocalCcPro.ccProStatus === 'error')
      ) {
        chosen = {
          ...prevCc,
          ccProStatus: cleanLocalCcPro.ccProStatus,
          ccProError: cleanLocalCcPro.ccProError,
        };
      } else {
        chosen = cleanLocalCcPro;
      }
    }

    if (chosen) {
      const sources = {};
      if (cleanLocalCcPro) sources.local = cleanLocalCcPro;
      if (remoteCcPro) sources.remote = remoteCcPro;
      nextPools['cc-pro'] = Object.keys(sources).length
        ? { ...chosen, ccProSources: sources }
        : chosen;
    }

    const nextOrder = buildPoolOrder(nextPools, snapshot.poolOrder);
    return {
      ...snapshot,
      pools: nextOrder.reduce((acc, k) => { acc[k] = nextPools[k]; return acc; }, {}),
      poolOrder: nextOrder,
      quotaFetchedAt: snapshot.quotaFetchedAt || (chosen?.available ? chosen.readAt || new Date(nowMs).toISOString() : null),
    };
  }

  async function resolveLocalCcPro(force, nowMs) {
    if (!ccProService || typeof ccProService.getQuota !== 'function') return null;
    try {
      return await ccProService.getQuota({ force: Boolean(force), nowMs });
    } catch {
      return null;
    }
  }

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
    const merged = mergeFallbackPools(parsed.pools, prevSnapshot?.pools, nowMs, {
      nextOrder: parsed.poolOrder,
      prevOrder: prevSnapshot?.poolOrder,
      preserveMissingDynamic: !explicitMagpiePayloads.has(parsed),
    });
    return withUsage({
      ...parsed,
      pools: merged.pools,
      poolOrder: merged.poolOrder,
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

  // 启动/首次只读快照：未配置远端地址时仅读本地只读统计 + 可选 CC Pro OAuth 初始化；配置了地址则请求一次 ?live=0
  function getSnapshot({ nowMs = Date.now() } = {}) {
    if (liveInFlight) return liveInFlight.then((res) => res.snapshot);
    if (current) return Promise.resolve(current);
    if (cachedInFlight) return cachedInFlight;

    const seq = ++requestSeq;
    cachedInFlight = (async () => {
      const local = readLocalRollupUsage(rollupPath, nowMs);
      const diskBase = readDiskSnapshot(cachePath, nowMs, local);
      const ccProPromise = resolveLocalCcPro(false, nowMs);
      if (!hasRemoteEndpoint) {
        const localCcPro = await ccProPromise;
        const base = applyCcProPool(current ?? diskBase, localCcPro, nowMs);
        return commitIfLatest(seq, base, Boolean(localCcPro?.available));
      }
      try {
        const [parsed, localCcPro] = await Promise.all([
          fetchRemote(false, readTimeout, nowMs),
          ccProPromise,
        ]);
        lastCachedSyncAt = nowMs;
        const merged = finalizeRemotePayload(parsed, local, nowMs, current ?? diskBase);
        return commitIfLatest(seq, applyCcProPool(merged, localCcPro, nowMs), true);
      } catch {
        const localCcPro = await ccProPromise;
        return commitIfLatest(seq, applyCcProPool(current ?? diskBase, localCcPro, nowMs), false);
      }
    })().finally(() => {
      cachedInFlight = null;
    });
    return cachedInFlight;
  }

  // 按需轻量同步云端缓存会话列表（绝不重复请求 Anthropic CC Pro 接口，仅沿用已有 CC Pro 缓存状态）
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
        const cachedCcPro = ccProService?.getCachedPool?.() || null;
        return commitIfLatest(seq, applyCcProPool(next, cachedCcPro, nowMs), true);
      } catch {
        return current ?? prevBase;
      }
    })().finally(() => {
      if (cachedInFlight === run) cachedInFlight = null;
    });
    cachedInFlight = run;
    return run.then((snapshot) => ({ ok: Boolean(snapshot && snapshot.source === 'telemetry-api'), snapshot, skipped: false }));
  }

  // 手动强制刷新：单飞去重触发远端 ?live=1 与官方 CC Pro 配额刷新
  function refreshQuotaNow({ nowMs = Date.now() } = {}) {
    if (liveInFlight) return liveInFlight;

    const seq = ++requestSeq;
    liveInFlight = (async () => {
      const local = readLocalRollupUsage(rollupPath, nowMs);
      const prevBase = current ?? readDiskSnapshot(cachePath, nowMs, local);
      if (!hasRemoteEndpoint) {
        if (!ccProService) {
          const committed = commitIfLatest(seq, prevBase, false);
          return { ok: false, snapshot: committed, error: '未配置远端遥测地址（当前为本地只读统计模式）' };
        }
        const localCcPro = await resolveLocalCcPro(true, nowMs);
        const nextSnap = applyCcProPool({ ...prevBase, stale: !localCcPro?.available }, localCcPro, nowMs);
        const committed = commitIfLatest(seq, nextSnap, Boolean(localCcPro?.available));
        return {
          ok: Boolean(localCcPro?.available),
          snapshot: committed,
          error: localCcPro?.available ? null : localCcPro?.ccProError || 'CC Pro 配额刷新失败',
        };
      }
      const ccProPromise = resolveLocalCcPro(true, nowMs);
      try {
        const [parsed, localCcPro] = await Promise.all([
          fetchRemote(true, refreshTimeout, nowMs),
          ccProPromise,
        ]);
        lastCachedSyncAt = nowMs;
        const next = applyCcProPool(finalizeRemotePayload(parsed, local, nowMs, current ?? prevBase), localCcPro, nowMs);
        const committed = commitIfLatest(seq, next, true);
        return { ok: true, snapshot: committed, error: null };
      } catch (err) {
        const localCcPro = await ccProPromise;
        const fallback = applyCcProPool(retainSnapshotOnFailure(current ?? prevBase, cachePath, nowMs, local), localCcPro, nowMs);
        const committed = commitIfLatest(seq, fallback, Boolean(localCcPro?.available));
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
