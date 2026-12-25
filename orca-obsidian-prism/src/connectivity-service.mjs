import { execFileSync } from 'node:child_process';
import http from 'node:http';
import tls from 'node:tls';

// 开源默认不预设任何私有云端健康检查地址，可通过 local.config.json 或环境变量 ORCA_PRISM_CLOUD_HEALTH_URL 启用
export const CLOUD_HEALTH_URL = '';
export const DEFAULT_CLOUD_LABEL = '云端遥测';
export const EXTERNAL_PROBE_URL = 'https://www.gstatic.com/generate_204';
export const CLOUD_TIMEOUT_MS = 3_000;
export const EXTERNAL_TIMEOUT_MS = 4_000;
export const DEGRADED_LATENCY_MS = 1_200;

const PROXY_CACHE_TTL_MS = 30_000;
let cachedWinProxy = { checkedAt: 0, value: null };

function normalizeTimeout(value, fallback) {
  return Number.isInteger(value) && value >= 0 && value <= 2 ** 31 - 1 ? value : fallback;
}

/**
 * 解析环境变量或 Windows 注册表中的 HTTP 代理地址（不保留任何凭据）
 */
export function parseProxyAddress(raw) {
  if (!raw || typeof raw !== 'string') return null;
  let candidate = raw.trim();
  if (!candidate) return null;

  // 兼容 Windows 多协议串，如 "http=127.0.0.1:7890;https=127.0.0.1:7890"
  if (candidate.includes('=')) {
    const entries = new Map();
    for (const part of candidate.split(';')) {
      const idx = part.indexOf('=');
      if (idx <= 0) continue;
      const scheme = part.slice(0, idx).trim().toLowerCase();
      const val = part.slice(idx + 1).trim();
      if (val) entries.set(scheme, val);
    }
    candidate = entries.get('https') || entries.get('http') || '';
    if (!candidate) return null;
  }

  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(candidate)) {
    candidate = 'http://' + candidate;
  }
  try {
    const u = new URL(candidate);
    if (!/^https?:$/i.test(u.protocol) || !u.hostname) return null;
    const port = u.port ? Number(u.port) : u.protocol === 'https:' ? 443 : 80;
    if (!Number.isInteger(port) || port <= 0 || port > 65535) return null;
    return { host: u.hostname, port };
  } catch {
    return null;
  }
}

/**
 * 读取当前环境或 Windows 系统代理（仅作外网 generate_204 直连失败时的兜底回退，30s 缓存避免频繁拉起进程）
 */
export function resolveSystemProxy(nowMs = Date.now()) {
  const envRaw =
    process.env.HTTPS_PROXY ||
    process.env.https_proxy ||
    process.env.HTTP_PROXY ||
    process.env.http_proxy ||
    '';
  const fromEnv = parseProxyAddress(envRaw);
  if (fromEnv) return fromEnv;

  if (process.platform !== 'win32') return null;
  if (nowMs - cachedWinProxy.checkedAt < PROXY_CACHE_TTL_MS) {
    return cachedWinProxy.value;
  }

  let parsed = null;
  try {
    const out = execFileSync(
      'reg',
      ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'],
      { encoding: 'utf8', windowsHide: true, timeout: 1500, stdio: ['ignore', 'pipe', 'ignore'] }
    );
    const enabled = /ProxyEnable\s+REG_DWORD\s+0x([0-9a-f]+)/i.exec(out)?.[1];
    if (enabled && Number.parseInt(enabled, 16) === 1) {
      const server = /ProxyServer\s+REG_SZ\s+([^\r\n]+)/i.exec(out)?.[1];
      parsed = parseProxyAddress(server);
    }
  } catch {
    parsed = null;
  }
  cachedWinProxy = { checkedAt: nowMs, value: parsed };
  return parsed;
}

function summarizeProbeError(err) {
  const code = err?.cause?.code || err?.code || '';
  const msg = String(err?.message || '').trim();
  if (/abort|timeout|超时/i.test(msg) || code === 'ETIMEDOUT') return '超时';
  if (code === 'ECONNREFUSED') return '拒绝连接';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return '域名解析失败';
  if (code === 'EHOSTUNREACH' || code === 'ENETUNREACH') return '网络不可达';
  if (/^HTTP\s*\d+/i.test(msg)) return msg;
  return code || '不可达';
}

async function probeDirectHttp(url, timeoutMs, fetchImpl, acceptStatuses) {
  const started = performance.now();
  const controller = new AbortController();
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error('超时'));
    }, timeoutMs);
  });

  const run = async () => {
    const res = await fetchImpl(url, {
      method: 'GET',
      signal: controller.signal,
      redirect: 'manual',
      credentials: 'omit',
      cache: 'no-store',
    });
    const ok = acceptStatuses ? acceptStatuses.includes(res.status) : res.ok;
    if (!ok) throw new Error('HTTP ' + res.status);
    try {
      await res.body?.cancel?.();
    } catch {}
    return {
      ok: true,
      status: res.status,
      latencyMs: Math.max(1, Math.round(performance.now() - started)),
      error: null,
    };
  };

  try {
    return await Promise.race([run(), deadline]);
  } catch (err) {
    return {
      ok: false,
      status: null,
      latencyMs: Math.max(1, Math.round(performance.now() - started)),
      error: summarizeProbeError(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 零外部依赖通过本地 HTTP CONNECT 隧道探测 HTTPS 204 端点（适配仅开系统 HTTP 代理、未开 TUN 的 Windows 环境）
 */
export function probeHttpsViaHttpProxy(proxy, targetUrl, timeoutMs = EXTERNAL_TIMEOUT_MS) {
  return new Promise((resolve) => {
    const started = performance.now();
    let settled = false;
    let tlsSock = null;
    let rawSock = null;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { tlsSock?.destroy(); } catch {}
      try { rawSock?.destroy(); } catch {}
      resolve(val);
    };

    let parsedTarget;
    try {
      parsedTarget = new URL(targetUrl);
    } catch {
      finish({ ok: false, status: null, latencyMs: 1, error: '目标地址无效' });
      return;
    }

    const host = parsedTarget.hostname;
    const port = parsedTarget.port ? Number(parsedTarget.port) : 443;
    const reqPath = (parsedTarget.pathname || '/') + (parsedTarget.search || '');

    const req = http.request({
      host: proxy.host,
      port: proxy.port,
      method: 'CONNECT',
      path: `${host}:${port}`,
    });

    const timer = setTimeout(() => {
      req.destroy();
      finish({ ok: false, status: null, latencyMs: Math.max(1, Math.round(performance.now() - started)), error: '超时' });
    }, timeoutMs);

    req.on('error', (err) => {
      finish({ ok: false, status: null, latencyMs: Math.max(1, Math.round(performance.now() - started)), error: summarizeProbeError(err) });
    });

    req.on('connect', (res, socket) => {
      rawSock = socket;
      if (res.statusCode !== 200) {
        finish({ ok: false, status: res.statusCode, latencyMs: Math.max(1, Math.round(performance.now() - started)), error: '代理 HTTP ' + res.statusCode });
        return;
      }
      tlsSock = tls.connect({ socket, servername: host }, () => {
        tlsSock.write(`GET ${reqPath} HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`);
      });
      let headBuf = '';
      tlsSock.on('data', (chunk) => {
        headBuf += chunk.toString('utf8');
        const nl = headBuf.indexOf('\r\n');
        if (nl === -1 && headBuf.length < 64) return;
        const statusLine = nl === -1 ? headBuf : headBuf.slice(0, nl);
        const match = /^HTTP\/\d\.\d\s+(\d{3})/.exec(statusLine);
        if (match) {
          const status = Number(match[1]);
          const ok = status === 200 || status === 204;
          finish({
            ok,
            status,
            latencyMs: Math.max(1, Math.round(performance.now() - started)),
            error: ok ? null : 'HTTP ' + status,
          });
        }
      });
      tlsSock.on('error', (err) => {
        finish({ ok: false, status: null, latencyMs: Math.max(1, Math.round(performance.now() - started)), error: summarizeProbeError(err) });
      });
      tlsSock.on('end', () => {
        finish({ ok: false, status: null, latencyMs: Math.max(1, Math.round(performance.now() - started)), error: '连接中断' });
      });
    });

    req.end();
  });
}

function formatLegDetail(leg, name, degradedThresholdMs) {
  if (!leg) return `${name}：未检测`;
  if (leg.skipped) return `${name}：未配置（仅本地/外网模式）`;
  if (!leg.ok) return `${name}：异常（${leg.error || '不可达'}）`;
  const ms = Number.isFinite(leg.latencyMs) ? `${Math.round(leg.latencyMs)}ms` : '—';
  const slow = Number.isFinite(leg.latencyMs) && leg.latencyMs >= degradedThresholdMs;
  return `${name}：${slow ? '偏慢' : '正常'} ${ms}`;
}

/**
 * 纯函数四态判定引擎（支持双链路与仅外网单链路两种模式，方便单测直接覆盖全部分支）
 */
export function evaluateConnectivity({
  daemonOnline = true,
  navigatorOnline = true,
  cloud = null,
  external = null,
  cloudLabel = DEFAULT_CLOUD_LABEL,
  degradedThresholdMs = DEGRADED_LATENCY_MS,
  checkedAt = Date.now(),
} = {}) {
  const cloudSkipped = Boolean(cloud?.skipped);
  const cloudOk = Boolean(cloud?.ok);
  const extOk = Boolean(external?.ok);
  const cloudSlow = !cloudSkipped && cloudOk && Number.isFinite(cloud?.latencyMs) && cloud.latencyMs >= degradedThresholdMs;
  const extSlow = extOk && Number.isFinite(external?.latencyMs) && external.latencyMs >= degradedThresholdMs;

  let status;
  if (!navigatorOnline || !daemonOnline) {
    status = 'offline';
  } else if (cloudSkipped) {
    // 未配置私有云端地址时，仅以外网探测与本机守护判定连接态
    status = !extOk ? 'offline' : extSlow ? 'degraded' : 'online';
  } else if (!cloudOk && !extOk) {
    status = 'offline';
  } else if (!cloudOk || !extOk || cloudSlow || extSlow) {
    status = 'degraded';
  } else {
    status = 'online';
  }

  const label = status === 'online' ? '已连接' : status === 'degraded' ? '波动中' : '已断连';
  const parts = [];
  if (!navigatorOnline) {
    parts.push('本机网络：系统离线');
  } else {
    parts.push(formatLegDetail(cloud, cloudLabel || DEFAULT_CLOUD_LABEL, degradedThresholdMs));
    parts.push(formatLegDetail(external, '外网代理', degradedThresholdMs));
  }
  parts.push(daemonOnline ? '本机守护：在线' : '本机守护：离线');

  return {
    status,
    label,
    daemonOnline: Boolean(daemonOnline),
    navigatorOnline: Boolean(navigatorOnline),
    cloud: cloud || { ok: false, status: null, latencyMs: null, error: '未检测' },
    external: external || { ok: false, status: null, latencyMs: null, error: '未检测', via: 'none' },
    checkedAt,
    tooltip: `${parts.join('｜')}（点击立即重测）`,
  };
}

export function createConnectivityService({
  cloudUrl = CLOUD_HEALTH_URL,
  cloudLabel = DEFAULT_CLOUD_LABEL,
  externalUrl = EXTERNAL_PROBE_URL,
  cloudTimeoutMs = CLOUD_TIMEOUT_MS,
  externalTimeoutMs = EXTERNAL_TIMEOUT_MS,
  degradedThresholdMs = DEGRADED_LATENCY_MS,
  fetchImpl = globalThis.fetch,
  resolveProxyImpl = resolveSystemProxy,
  probeViaProxyImpl = probeHttpsViaHttpProxy,
  nowImpl = () => Date.now(),
} = {}) {
  const normalizedCloudUrl = String(cloudUrl || '').trim();
  const cTimeout = normalizeTimeout(cloudTimeoutMs, CLOUD_TIMEOUT_MS);
  const eTimeout = normalizeTimeout(externalTimeoutMs, EXTERNAL_TIMEOUT_MS);
  let lastResult = null;
  let inFlight = null;

  async function probeExternalLeg() {
    const direct = await probeDirectHttp(externalUrl, eTimeout, fetchImpl, [200, 204]);
    if (direct.ok) {
      return { ...direct, via: 'direct' };
    }
    const proxy = resolveProxyImpl(nowImpl());
    if (proxy) {
      const viaProxy = await probeViaProxyImpl(proxy, externalUrl, eTimeout);
      if (viaProxy?.ok) {
        return { ...viaProxy, via: 'proxy' };
      }
      return {
        ...(viaProxy || direct),
        ok: false,
        via: 'proxy',
        error: viaProxy?.error || direct.error || '不可达',
      };
    }
    return { ...direct, via: 'direct' };
  }

  // 单飞并发去重探测：未配置云端地址时仅测外网 generate_204；配置时并发探测 /health 与 generate_204，零额度消耗
  function checkNow() {
    if (inFlight) return inFlight;

    inFlight = (async () => {
      const cloudPromise = normalizedCloudUrl
        ? probeDirectHttp(normalizedCloudUrl, cTimeout, fetchImpl, null)
        : Promise.resolve({ ok: true, skipped: true, status: null, latencyMs: null, error: null });
      const [cloud, external] = await Promise.all([
        cloudPromise,
        probeExternalLeg(),
      ]);
      const result = evaluateConnectivity({
        daemonOnline: true,
        navigatorOnline: true,
        cloud,
        external,
        cloudLabel,
        degradedThresholdMs,
        checkedAt: nowImpl(),
      });
      lastResult = result;
      return result;
    })().finally(() => {
      inFlight = null;
    });

    return inFlight;
  }

  function getLastResult() {
    return lastResult;
  }

  return { checkNow, getLastResult };
}
