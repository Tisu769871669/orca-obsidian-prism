// ============================================================================
// Orca Obsidian Prism — 官方 Claude Code Pro (CC Pro) OAuth 配额只读采集服务
// 安全与合规铁律：
//   1. 严格 Fail-Closed：无显式代理配置（user-config.state.json ccProProxyUrl /
//      local.config.json / 托管账号 settings.json env / 环境变量）时严禁裸连回落，
//      直接返回 proxy_required 状态；
//   2. 支持 http:// / https:// CONNECT 隧道与 socks5h:// 远端域名解析隧道（零本地 DNS 泄漏）；
//   3. 仅在启动初始化（带缓存 TTL 防抖）与用户手动刷新时拉取，禁止高频后台周期轮询；
//   4. 绝不在日志、异常摘要或返回对象中输出任何 accessToken、refreshToken、代理凭据或私有地址。
// ============================================================================
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import {
  discoverClaudeHomes,
  readClaudeCredentials,
  resolveExplicitCcProProxy,
} from './claude-profiles.mjs';

export const ANTHROPIC_USAGE_URL = 'https://api.anthropic.com/api/oauth/usage';
export const ANTHROPIC_OAUTH_BETA = 'oauth-2025-04-20';
export const DEFAULT_CC_PRO_TIMEOUT_MS = 10_000;
export const DEFAULT_CC_PRO_TTL_MS = 5 * 60_000;

function round1(val) {
  return Math.round(val * 10) / 10;
}

function pct(val) {
  return round1(Math.min(100, Math.max(0, val)));
}

function validIso(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const ts = Date.parse(value);
  if (!Number.isFinite(ts) || new Date(ts).getUTCFullYear() <= 1971) return null;
  return new Date(ts).toISOString();
}

function formatCountdownLocal(resetIso, nowMs = Date.now()) {
  const iso = validIso(resetIso);
  if (!iso) return '';
  const diffMs = Date.parse(iso) - nowMs;
  if (!(diffMs > 0)) return '';
  const minutes = Math.floor(diffMs / 60_000);
  const hours = Math.floor(minutes / 60);
  if (hours >= 24) {
    const days = Math.floor(hours / 24) + 'd';
    return hours % 24 ? `${days} ${hours % 24}h` : days;
  }
  if (hours) return `${hours}h${minutes % 60 ? ` ${minutes % 60}m` : ''}`;
  return `${Math.max(1, minutes)}m`;
}

function parseAnthropicWindow(win, nowMs) {
  if (!win || typeof win !== 'object') return null;
  let remaining = null;
  if (Number.isFinite(Number(win.remaining_pct))) {
    remaining = Number(win.remaining_pct);
  } else if (Number.isFinite(Number(win.remaining))) {
    remaining = Number(win.remaining);
  } else if (win.utilization !== null && win.utilization !== undefined && Number.isFinite(Number(win.utilization))) {
    remaining = 100 - Number(win.utilization);
  }
  if (remaining === null || !Number.isFinite(remaining)) return null;
  const remainingPct = pct(remaining);
  const resetAt = validIso(win.resets_at ?? win.reset_at ?? win.resetsAt);
  return {
    remainingPct,
    usedPct: round1(100 - remainingPct),
    resetAt,
    resetText: formatCountdownLocal(resetAt, nowMs),
  };
}

/**
 * 解析 Anthropic /api/oauth/usage 响应为标准窗口结构
 */
export function parseAnthropicUsagePayload(
  rawJson,
  {
    nowMs = Date.now(),
    plan = null,
    profileId = null,
    accountEmail = null,
    accountRegion = null,
    scope = 'local',
    systemDefault = false,
    source = 'local-oauth',
    proxyScheme = null,
  } = {}
) {
  if (!rawJson || typeof rawJson !== 'object') return null;
  const h5 = parseAnthropicWindow(rawJson.five_hour || rawJson.h5, nowMs);
  const weekly = parseAnthropicWindow(rawJson.seven_day || rawJson.weekly, nowMs);
  const available = Boolean(h5 || weekly);
  return {
    id: 'cc-pro',
    magpieId: null,
    kind: 'window',
    label: 'Claude Code',
    tabLabel: 'CC Pro',
    provider: 'Claude Code · Official',
    available,
    h5,
    weekly,
    plan: plan || null,
    readDeferred: false,
    last: false,
    lastServedAt: null,
    readAt: new Date(nowMs).toISOString(),
    models: [],
    matchTokens: [],
    ccProStatus: available ? 'ok' : 'error',
    ccProError: available ? null : '官方接口未返回可用配额窗口',
    ccProSource: source,
    ccProScope: scope,
    ccProProxyConfigured: Boolean(proxyScheme),
    ccProProxyScheme: proxyScheme,
    ccProProfileId: profileId,
    ccProAccountEmail: accountEmail || null,
    ccProAccountRegion: accountRegion || null,
    ccProSystemDefault: Boolean(systemDefault),
  };
}

export function buildUnavailableCcProPool({
  status = 'proxy_required',
  error = null,
  proxyConfigured = false,
  proxyScheme = null,
  profileId = null,
  accountEmail = null,
  accountRegion = null,
  scope = 'local',
  systemDefault = false,
  plan = null,
} = {}) {
  const defaultErrors = {
    proxy_required: '未配置显式代理（CC Pro 禁止无代理直连）',
    no_credentials: '未发现有效的 Claude Pro 登录凭证',
    token_expired: 'Claude Pro OAuth 凭证已过期，请在 Orca 中重新登录',
    unauthorized: 'Claude Pro OAuth 凭证已失效（HTTP 401）',
    unreachable: '显式代理或官方配额接口不可达',
    error: '官方配额接口返回异常',
  };
  return {
    id: 'cc-pro',
    magpieId: null,
    kind: 'window',
    label: 'Claude Code',
    tabLabel: 'CC Pro',
    provider: 'Claude Code · Official',
    available: false,
    h5: null,
    weekly: null,
    plan: plan || null,
    readDeferred: false,
    last: false,
    lastServedAt: null,
    readAt: null,
    models: [],
    matchTokens: [],
    ccProStatus: status,
    ccProError: error || defaultErrors[status] || defaultErrors.error,
    ccProSource: 'none',
    ccProScope: scope,
    ccProProxyConfigured: Boolean(proxyConfigured),
    ccProProxyScheme: proxyScheme,
    ccProProfileId: profileId,
    ccProAccountEmail: accountEmail || null,
    ccProAccountRegion: accountRegion || null,
    ccProSystemDefault: Boolean(systemDefault),
  };
}

function decodeChunkedBody(buf) {
  const chunks = [];
  let offset = 0;
  while (offset < buf.length) {
    const lineEnd = buf.indexOf('\r\n', offset);
    if (lineEnd === -1) break;
    const sizeHex = buf.subarray(offset, lineEnd).toString('ascii').split(';')[0].trim();
    const size = Number.parseInt(sizeHex, 16);
    if (!Number.isFinite(size) || size < 0) break;
    offset = lineEnd + 2;
    if (size === 0) break;
    if (offset + size > buf.length) {
      chunks.push(buf.subarray(offset));
      break;
    }
    chunks.push(buf.subarray(offset, offset + size));
    offset += size + 2;
  }
  return Buffer.concat(chunks);
}

function parseHttpResponseBuffer(rawBuf) {
  const sep = rawBuf.indexOf('\r\n\r\n');
  if (sep === -1) throw new Error('HTTP 响应头不完整');
  const headText = rawBuf.subarray(0, sep).toString('latin1');
  const lines = headText.split('\r\n');
  const statusMatch = /^HTTP\/\d\.\d\s+(\d{3})/.exec(lines[0] || '');
  if (!statusMatch) throw new Error('HTTP 状态行无效');
  const status = Number(statusMatch[1]);
  const headers = {};
  for (let i = 1; i < lines.length; i += 1) {
    const idx = lines[i].indexOf(':');
    if (idx <= 0) continue;
    headers[lines[i].slice(0, idx).trim().toLowerCase()] = lines[i].slice(idx + 1).trim();
  }
  let bodyBuf = rawBuf.subarray(sep + 4);
  if (/chunked/i.test(headers['transfer-encoding'] || '')) {
    bodyBuf = decodeChunkedBody(bodyBuf);
  } else if (headers['content-length'] !== undefined) {
    const len = Number(headers['content-length']);
    if (Number.isFinite(len) && len >= 0 && bodyBuf.length > len) {
      bodyBuf = bodyBuf.subarray(0, len);
    }
  }
  return { status, headers, bodyText: bodyBuf.toString('utf8') };
}

function createTunnelViaHttpProxy(proxy, targetHost, targetPort, timeoutMs) {
  return new Promise((resolve, reject) => {
    const reqMod = proxy.kind === 'https' ? https : http;
    const headers = { Host: `${targetHost}:${targetPort}` };
    if (proxy.username || proxy.password) {
      const creds = Buffer.from(`${proxy.username}:${proxy.password}`, 'utf8').toString('base64');
      headers['Proxy-Authorization'] = `Basic ${creds}`;
    }
    const req = reqMod.request({
      host: proxy.host,
      port: proxy.port,
      method: 'CONNECT',
      path: `${targetHost}:${targetPort}`,
      headers,
    });
    const timer = setTimeout(() => {
      req.destroy(new Error('代理连接超时'));
    }, timeoutMs);
    req.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    req.once('connect', (res, socket) => {
      clearTimeout(timer);
      if (res.statusCode !== 200) {
        try { socket.destroy(); } catch {}
        reject(new Error(`代理 CONNECT HTTP ${res.statusCode}`));
        return;
      }
      resolve(socket);
    });
    req.end();
  });
}

function readExactBytes(socket, n, state) {
  return new Promise((resolve, reject) => {
    const check = () => {
      const total = state.chunks.reduce((acc, c) => acc + c.length, 0);
      if (total >= n) {
        cleanup();
        const full = Buffer.concat(state.chunks, total);
        state.chunks = full.length > n ? [full.subarray(n)] : [];
        resolve(full.subarray(0, n));
        return true;
      }
      return false;
    };
    const onData = (chunk) => {
      state.chunks.push(chunk);
      check();
    };
    const onErr = (err) => {
      cleanup();
      reject(err);
    };
    const onEnd = () => {
      cleanup();
      reject(new Error('SOCKS5 代理提前关闭连接'));
    };
    const cleanup = () => {
      socket.off('data', onData);
      socket.off('error', onErr);
      socket.off('end', onEnd);
    };
    if (check()) return;
    socket.on('data', onData);
    socket.once('error', onErr);
    socket.once('end', onEnd);
  });
}

/**
 * 通过 SOCKS5h（ATYP=0x03 远端域名解析）建立 TCP 隧道，零本地 DNS 泄漏
 */
async function createTunnelViaSocks5hProxy(proxy, targetHost, targetPort, timeoutMs) {
  const socket = net.createConnection({ host: proxy.host, port: proxy.port });
  const state = { chunks: [] };

  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      socket.destroy(new Error('SOCKS5 代理连接超时'));
      reject(new Error('SOCKS5 代理连接超时'));
    }, timeoutMs);
  });

  const handshake = async () => {
    await new Promise((resolve, reject) => {
      socket.once('connect', resolve);
      socket.once('error', reject);
    });

    const hasAuth = Boolean(proxy.username || proxy.password);
    const methods = hasAuth ? Buffer.from([0x05, 0x02, 0x00, 0x02]) : Buffer.from([0x05, 0x01, 0x00]);
    socket.write(methods);

    const methodSel = await readExactBytes(socket, 2, state);
    if (methodSel[0] !== 0x05) throw new Error('SOCKS5 协议版本无效');
    if (methodSel[1] === 0xff) throw new Error('SOCKS5 代理拒绝认证方式');

    if (methodSel[1] === 0x02) {
      if (!hasAuth) throw new Error('SOCKS5 代理要求用户名密码认证');
      const uBuf = Buffer.from(proxy.username, 'utf8');
      const pBuf = Buffer.from(proxy.password, 'utf8');
      const authReq = Buffer.concat([
        Buffer.from([0x01, uBuf.length]),
        uBuf,
        Buffer.from([pBuf.length]),
        pBuf,
      ]);
      socket.write(authReq);
      const authRes = await readExactBytes(socket, 2, state);
      if (authRes[1] !== 0x00) throw new Error('SOCKS5 认证失败');
    } else if (methodSel[1] !== 0x00) {
      throw new Error('SOCKS5 不支持的认证方式');
    }

    const hostBuf = Buffer.from(targetHost, 'utf8');
    if (hostBuf.length > 255) throw new Error('目标域名过长');
    const portBuf = Buffer.allocUnsafe(2);
    portBuf.writeUInt16BE(targetPort, 0);
    const connectReq = Buffer.concat([
      Buffer.from([0x05, 0x01, 0x00, 0x03, hostBuf.length]),
      hostBuf,
      portBuf,
    ]);
    socket.write(connectReq);

    const repHead = await readExactBytes(socket, 4, state);
    if (repHead[0] !== 0x05 || repHead[1] !== 0x00) {
      throw new Error(`SOCKS5 CONNECT 失败 (code=${repHead[1]})`);
    }
    const atyp = repHead[3];
    if (atyp === 0x01) {
      await readExactBytes(socket, 4 + 2, state);
    } else if (atyp === 0x03) {
      const lenBuf = await readExactBytes(socket, 1, state);
      await readExactBytes(socket, lenBuf[0] + 2, state);
    } else if (atyp === 0x04) {
      await readExactBytes(socket, 16 + 2, state);
    } else {
      throw new Error('SOCKS5 响应地址类型无效');
    }

    socket.pause();
    for (let i = state.chunks.length - 1; i >= 0; i -= 1) {
      if (state.chunks[i].length > 0) socket.unshift(state.chunks[i]);
    }
    return socket;
  };

  try {
    return await Promise.race([handshake(), deadline]);
  } catch (err) {
    try { socket.destroy(); } catch {}
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 严格经显式代理执行 HTTPS GET 请求（无显式代理直接拒绝）
 */
export async function fetchHttpsJsonViaExplicitProxy({
  url = ANTHROPIC_USAGE_URL,
  proxy,
  headers = {},
  timeoutMs = DEFAULT_CC_PRO_TIMEOUT_MS,
  rejectUnauthorized = true,
} = {}) {
  if (!proxy || !proxy.host || !proxy.port) {
    throw new Error('proxy_required');
  }
  const target = new URL(url);
  const targetHost = target.hostname;
  const targetPort = target.port ? Number(target.port) : 443;
  const reqPath = (target.pathname || '/') + (target.search || '');

  const tunnelSocket =
    proxy.kind === 'socks5h'
      ? await createTunnelViaSocks5hProxy(proxy, targetHost, targetPort, timeoutMs)
      : await createTunnelViaHttpProxy(proxy, targetHost, targetPort, timeoutMs);

  return new Promise((resolve, reject) => {
    let settled = false;
    let tlsSock = null;
    const chunks = [];
    const timer = setTimeout(() => {
      finishError(new Error('请求超时'));
    }, timeoutMs);

    const finishError = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { tlsSock?.destroy(); } catch {}
      try { tunnelSocket?.destroy(); } catch {}
      reject(err);
    };

    const finishOk = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        const parsed = parseHttpResponseBuffer(Buffer.concat(chunks));
        try { tlsSock?.destroy(); } catch {}
        try { tunnelSocket?.destroy(); } catch {}
        resolve(parsed);
      } catch (err) {
        try { tlsSock?.destroy(); } catch {}
        try { tunnelSocket?.destroy(); } catch {}
        reject(err);
      }
    };

    tlsSock = tls.connect(
      {
        socket: tunnelSocket,
        servername: targetHost,
        rejectUnauthorized,
      },
      () => {
        const headerLines = [
          `GET ${reqPath} HTTP/1.1`,
          `Host: ${targetHost}`,
          'Accept: application/json',
          'Connection: close',
        ];
        for (const [k, v] of Object.entries(headers || {})) {
          if (v !== undefined && v !== null && v !== '') {
            headerLines.push(`${k}: ${String(v)}`);
          }
        }
        tlsSock.write(headerLines.join('\r\n') + '\r\n\r\n');
      }
    );

    tlsSock.on('data', (chunk) => chunks.push(chunk));
    tlsSock.once('end', finishOk);
    tlsSock.once('error', finishError);
  });
}

function summarizeCcProError(err) {
  const code = err?.cause?.code || err?.code || '';
  const msg = String(err?.message || '').trim();
  if (/超时|timeout/i.test(msg) || code === 'ETIMEDOUT') return '显式代理请求 CC Pro 配额超时';
  if (code === 'ECONNREFUSED') return '显式代理拒绝连接';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return '显式代理域名解析失败';
  if (/SOCKS5|CONNECT/i.test(msg)) return '显式代理隧道握手失败';
  return '显式代理或官方配额接口暂不可达';
}

/**
 * 创建官方 CC Pro 配额服务（支持缓存 TTL 防频控、single-flight 单飞去重与严格 Fail-Closed）
 */
export function createCcProQuotaService({
  userConfigPath = '',
  localConfigPath = '',
  ttlMs = DEFAULT_CC_PRO_TTL_MS,
  timeoutMs = DEFAULT_CC_PRO_TIMEOUT_MS,
  usageUrl = ANTHROPIC_USAGE_URL,
  discoverHomes = discoverClaudeHomes,
  readCredentials = readClaudeCredentials,
  resolveProxy = resolveExplicitCcProProxy,
  requestImpl = fetchHttpsJsonViaExplicitProxy,
} = {}) {
  let cachedEntry = null; // { fetchedAt, pool, ok, cooldownMs, selectionKey }
  let inFlight = null;
  let inFlightKey = null;

  /**
   * 依据 Orca 托管选择结果筛选候选 home：
   * 若存在 selected-host 明确选中的托管账号，则严格锁定该账号，绝不静默回落读取未选中的残留账号。
   */
  function selectTargetHomes(homes) {
    const list = Array.isArray(homes) ? homes : [];
    const selectedHome = list.find((h) => h && (h.selected === true || h.sourceType === 'managed-selected'));
    if (selectedHome) {
      return {
        targetHomes: [selectedHome],
        selectedHome,
        selectionKey: `selected:${selectedHome.profileId || selectedHome.homeDir || ''}`,
      };
    }
    const firstKey = list[0] ? `auto:${list[0].profileId || list[0].homeDir || ''}` : 'empty';
    return { targetHomes: list, selectedHome: null, selectionKey: firstKey };
  }

  async function fetchOnce(nowMs, homesOverride = null) {
    const homes = Array.isArray(homesOverride) ? homesOverride : discoverHomes();
    const { targetHomes, selectedHome } = selectTargetHomes(homes);
    // 代理配置仍允许从选中账号及本机全局配置发现（优先选中账号 settings.json）
    const proxy = resolveProxy({ userConfigPath, localConfigPath, claudeHomes: targetHomes.length ? targetHomes : homes });

    // 查找凭证：若存在明确选中的托管账号，则严格仅检验该账号，防止未选中残留账号顶替
    let activeCred = null;
    let activeHome = null;
    let expiredCred = null;
    let expiredHome = null;

    for (const h of targetHomes) {
      if (!h.credentialsPath) continue;
      const cred = readCredentials(h.credentialsPath, nowMs);
      if (!cred) continue;
      if (!cred.expired) {
        activeCred = cred;
        activeHome = h;
        break;
      }
      if (!expiredCred) {
        expiredCred = cred;
        expiredHome = h;
      }
    }

    const identityHome = activeHome || expiredHome || selectedHome || targetHomes[0] || null;
    const isSystemDefault = identityHome?.sourceType === 'default';

    if (!activeCred && !expiredCred) {
      return {
        ok: false,
        pool: buildUnavailableCcProPool({
          status: 'no_credentials',
          proxyConfigured: Boolean(proxy),
          proxyScheme: proxy?.kind || null,
          profileId: identityHome?.profileId || null,
          accountEmail: identityHome?.accountEmail || null,
          systemDefault: isSystemDefault,
        }),
      };
    }

    if (!activeCred && expiredCred) {
      return {
        ok: false,
        pool: buildUnavailableCcProPool({
          status: 'token_expired',
          proxyConfigured: Boolean(proxy),
          proxyScheme: proxy?.kind || null,
          profileId: expiredHome?.profileId || null,
          accountEmail: expiredHome?.accountEmail || null,
          systemDefault: expiredHome?.sourceType === 'default',
          plan: expiredCred.subscriptionType || null,
        }),
      };
    }

    // 关键合规红线：无显式代理配置时绝不直连回落
    if (!proxy) {
      return {
        ok: false,
        pool: buildUnavailableCcProPool({
          status: 'proxy_required',
          proxyConfigured: false,
          proxyScheme: null,
          profileId: activeHome?.profileId || null,
          accountEmail: activeHome?.accountEmail || null,
          systemDefault: activeHome?.sourceType === 'default',
          plan: activeCred.subscriptionType || null,
        }),
      };
    }

    try {
      const res = await requestImpl({
        url: usageUrl,
        proxy,
        timeoutMs,
        headers: {
          Authorization: `Bearer ${activeCred.accessToken}`,
          'anthropic-beta': ANTHROPIC_OAUTH_BETA,
          'User-Agent': 'claude-code/2.1.0',
        },
      });

      if (res.status === 401 || res.status === 403) {
        return {
          ok: false,
          pool: buildUnavailableCcProPool({
            status: 'unauthorized',
            error: `Claude Pro OAuth 凭证被拒绝（HTTP ${res.status}）`,
            proxyConfigured: true,
            proxyScheme: proxy.kind,
            profileId: activeHome?.profileId || null,
            accountEmail: activeHome?.accountEmail || null,
            systemDefault: activeHome?.sourceType === 'default',
            plan: activeCred.subscriptionType || null,
          }),
        };
      }

      if (res.status < 200 || res.status >= 300) {
        return {
          ok: false,
          pool: buildUnavailableCcProPool({
            status: 'error',
            error: `官方配额接口返回 HTTP ${res.status}`,
            proxyConfigured: true,
            proxyScheme: proxy.kind,
            profileId: activeHome?.profileId || null,
            accountEmail: activeHome?.accountEmail || null,
            systemDefault: activeHome?.sourceType === 'default',
            plan: activeCred.subscriptionType || null,
          }),
        };
      }

      const raw = JSON.parse(res.bodyText);
      const pool = parseAnthropicUsagePayload(raw, {
        nowMs,
        plan: activeCred.subscriptionType || null,
        profileId: activeHome?.profileId || null,
        accountEmail: activeHome?.accountEmail || null,
        scope: 'local',
        systemDefault: activeHome?.sourceType === 'default',
        source: 'local-oauth',
        proxyScheme: proxy.kind,
      });
      if (!pool || !pool.available) {
        return {
          ok: false,
          pool: buildUnavailableCcProPool({
            status: 'error',
            error: '官方接口未返回可用配额窗口',
            proxyConfigured: true,
            proxyScheme: proxy.kind,
            profileId: activeHome?.profileId || null,
            accountEmail: activeHome?.accountEmail || null,
            systemDefault: activeHome?.sourceType === 'default',
            plan: activeCred.subscriptionType || null,
          }),
        };
      }
      return { ok: true, pool };
    } catch (err) {
      return {
        ok: false,
        pool: buildUnavailableCcProPool({
          status: 'unreachable',
          error: summarizeCcProError(err),
          proxyConfigured: true,
          proxyScheme: proxy.kind,
          profileId: activeHome?.profileId || null,
          accountEmail: activeHome?.accountEmail || null,
          systemDefault: activeHome?.sourceType === 'default',
          plan: activeCred.subscriptionType || null,
        }),
      };
    }
  }

  const FAILURE_COOLDOWN_MS = 15_000;

  /**
   * 获取 CC Pro 配额：
   * - 按当前选中账号 selectionKey 隔离缓存，本机切号后立即失效旧号缓存；
   * - force=false：启动初始化使用，若同一账号在 TTL 内命中有效成功缓存直接复用，防频控；
   *   本地配置/凭证缺失（proxy_required / no_credentials / token_expired）不锁死缓存，用户补齐配置后立即可采；
   *   网络错误（unreachable / error / unauthorized）仅做短冷却（15s）防重复请求；
   * - force=true：用户点击手动刷新时触发，强制单飞拉取最新值（仅同账号网络抖动时保留上次有效快照）。
   */
  async function getQuota({ force = false, nowMs = Date.now() } = {}) {
    const homes = discoverHomes();
    const { selectionKey } = selectTargetHomes(homes);
    const sameSelection = Boolean(cachedEntry && cachedEntry.selectionKey === selectionKey);

    if (!force && sameSelection) {
      if (cachedEntry.ok && nowMs - cachedEntry.fetchedAt < ttlMs) {
        return cachedEntry.pool;
      }
      if (!cachedEntry.ok && cachedEntry.cooldownMs > 0 && nowMs - cachedEntry.fetchedAt < cachedEntry.cooldownMs) {
        return cachedEntry.pool;
      }
    }
    if (inFlight && inFlightKey === selectionKey) return inFlight;

    inFlightKey = selectionKey;
    const run = (async () => {
      const res = await fetchOnce(nowMs, homes);
      if (res.ok) {
        cachedEntry = { fetchedAt: nowMs, pool: res.pool, ok: true, cooldownMs: ttlMs, selectionKey };
        return res.pool;
      }
      // 仅当选中账号未变化且本次只是网络抖动/unreachable 时保留上次可用额度；
      // 切号后或凭证失效时绝不借用旧账号快照
      if (
        cachedEntry?.ok &&
        cachedEntry.selectionKey === selectionKey &&
        cachedEntry.pool?.available &&
        (res.pool.ccProStatus === 'unreachable' || res.pool.ccProStatus === 'error')
      ) {
        return {
          ...cachedEntry.pool,
          ccProStatus: res.pool.ccProStatus,
          ccProError: res.pool.ccProError,
        };
      }
      const isLocalGate = ['proxy_required', 'no_credentials', 'token_expired'].includes(res.pool.ccProStatus);
      cachedEntry = {
        fetchedAt: nowMs,
        pool: res.pool,
        ok: false,
        cooldownMs: isLocalGate ? 0 : Math.min(ttlMs, FAILURE_COOLDOWN_MS),
        selectionKey,
      };
      return res.pool;
    })().finally(() => {
      if (inFlight === run) {
        inFlight = null;
        inFlightKey = null;
      }
    });

    inFlight = run;
    return run;
  }

  function getCachedPool() {
    return cachedEntry?.pool || null;
  }

  return { getQuota, getCachedPool };
}
