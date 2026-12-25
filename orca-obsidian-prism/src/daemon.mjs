import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { connectCdp, createRejectionReporter, guardRendererScript, isEligibleOrcaPage, listOrcaPages, readBrowserEndpoint, readOrcaCdpPort, summarizeCdpError } from './cdp-client.mjs';
import { createCcProQuotaService } from './cc-pro-quota-service.mjs';
import { createConnectivityService } from './connectivity-service.mjs';
import { tr, useSystemLanguage } from './i18n-node.mjs';
import { LOCAL_CONFIG_PATH, readLocalConfig } from './local-config.mjs';
import { createQuotaService } from './quota-service.mjs';
import { configureHostAliases, createLocalSessionKvScanner } from './session-kv-service.mjs';

const ROOT_DIR = fileURLToPath(new URL('../', import.meta.url));
export const CONFIG_PATH = path.join(ROOT_DIR, 'config.json');
export const USER_CONFIG_PATH = path.join(ROOT_DIR, 'user-config.state.json');
export const DAEMON_SCRIPT = fileURLToPath(import.meta.url);
export const DAEMON_VERSION = '2.12.0';
export const PID_PATH = path.join(ROOT_DIR, '.daemon.pid');
const LOG_PATH = path.join(ROOT_DIR, 'daemon.log');
const LOG_LIMIT = 256 * 1024;
const CONFIG_BINDING = '__orcaPrismSaveConfig';
const PATCH_BINDING = '__orcaPrismSavePatch';
export const REFRESH_QUOTA_BINDING = '__orcaPrismRefreshQuota';
export const CHECK_CONNECTIVITY_BINDING = '__orcaPrismCheckConnectivity';
export const SYNC_CLOUD_SESSIONS_BINDING = '__orcaPrismSyncCloudSessions';
const SOURCE_URL = 'orca-prism-injected.js';
const DEFAULT_MANIFEST = {
  css: ['src/orca-prism.css'],
  scripts: [
    'src/i18n-en.js', 'src/i18n.js',
    'vendor/motion-engine.js', 'vendor/prism-rim-canvas.js', 'vendor/dual-mascot-rig.js',
    'vendor/smooth-caret.js', 'vendor/vial-core.js', 'src/orca-runtime.js',
  ],
};
export const DEFAULT_CONFIG = {
  enabled: true,
  surfacePreset: 'auto',
  ambientIntensity: 1,
  auraStyle: 'vivid',
  accentTone: 'follow',
  cornerStyle: 'balanced',
  motionLevel: 'ultra',
  periodicPickerMode: 'standard',
  effortSlider: true,
  convAura: true,
  convRipple: false,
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

function log(msg) {
  const line = '[' + new Date().toISOString() + '] ' + tr(msg);
  try {
    fs.appendFileSync(LOG_PATH, line + '\n', 'utf8');
    if (fs.statSync(LOG_PATH).size > LOG_LIMIT) {
      const bytes = fs.readFileSync(LOG_PATH);
      const start = bytes.indexOf(10, bytes.length - LOG_LIMIT / 2);
      fs.writeFileSync(LOG_PATH, bytes.subarray(start < 0 ? bytes.length : start + 1));
    }
  } catch {}
  if (process.argv.some((arg) => ['--once', '--foreground', '--teardown'].includes(arg))) console.log(line);
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

// 递归合并纯对象字段，避免缺字段更新冲掉已有嵌套偏好
function mergeConfigObjects(base, patch) {
  const out = isPlainObject(base) ? { ...base } : {};
  if (!isPlainObject(patch)) return out;
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    if (isPlainObject(value) && isPlainObject(out[key])) {
      out[key] = mergeConfigObjects(out[key], value);
    } else {
      out[key] = isPlainObject(value) ? mergeConfigObjects({}, value) : value;
    }
  }
  return out;
}

// 区分「从未保存」与「暂时读不了」。不能让解码器用替代字符悄悄改掉用户数据。
function readSettingsFile(file) {
  if (!file) return { value: null };
  try {
    const bytes = fs.readFileSync(file);
    const bom = bytes.length >= 2 ? bytes.readUInt16BE(0) : 0;
    const encoding = bom === 0xfffe ? 'utf-16le' : bom === 0xfeff ? 'utf-16be' : 'utf-8';
    const value = JSON.parse(new TextDecoder(encoding, { fatal: true }).decode(bytes));
    return isPlainObject(value) ? { value, bytes } : { error: true };
  } catch (e) {
    return e.code === 'ENOENT' ? { value: null } : { error: true };
  }
}

function resolveUserConfigPath(configPath, userConfigPath) {
  if (userConfigPath !== undefined) return userConfigPath;
  // 仅传入默认模板路径时自动绑定 user-config.state.json；传入自定义单路径时保持旧单测向后兼容
  return path.resolve(configPath) === path.resolve(CONFIG_PATH) ? USER_CONFIG_PATH : null;
}

function settingsState(configPath, userConfigPath) {
  const template = readSettingsFile(configPath);
  const user = readSettingsFile(userConfigPath);
  const target = userConfigPath ? user : template;
  const config = mergeConfigObjects(mergeConfigObjects(DEFAULT_CONFIG, template.value), user.value);
  return { config, target, error: Boolean(target.error || (template.error && !user.value)) };
}

export function readConfig(configPath = CONFIG_PATH, userConfigPath = undefined) {
  return settingsState(configPath, resolveUserConfigPath(configPath, userConfigPath)).config;
}

function writeSettings(next, configPath = CONFIG_PATH, userConfigPath = undefined) {
  const resolvedUserPath = resolveUserConfigPath(configPath, userConfigPath);
  const targetPath = resolvedUserPath || configPath;
  const { config, target, error } = settingsState(configPath, resolvedUserPath);
  if (error) return { error: 'read' };
  // 默认值只参与显示。已有文件按原字段合并，陌生字段和嵌套偏好一起保留。
  const updated = mergeConfigObjects(target.value, next);
  const tmp = targetPath + '.' + process.pid + '.tmp';
  try {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(updated, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
    const current = readSettingsFile(targetPath);
    if (current.error || (target.bytes ? !target.bytes.equals(current.bytes || Buffer.alloc(0)) : current.bytes)) {
      fs.rmSync(tmp, { force: true });
      return { error: current.error ? 'read' : 'changed' };
    }
    fs.renameSync(tmp, targetPath);
    return { config: mergeConfigObjects(config, next) };
  } catch {
    try { fs.rmSync(tmp, { force: true }); } catch {}
    return { error: 'write' };
  }
}

export function saveConfig(next, configPath = CONFIG_PATH, userConfigPath = undefined) {
  if (!isPlainObject(next)) return null;
  return writeSettings(next, configPath, userConfigPath).config ?? null;
}

function readBundle(rootDir) {
  const manifestPath = path.join(rootDir, 'src', 'bundle-manifest.json');
  let raw;
  try {
    raw = fs.readFileSync(manifestPath, 'utf8');
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  const manifest = raw === undefined ? DEFAULT_MANIFEST : JSON.parse(raw.replace(/^\uFEFF/, ''));
  const readAssets = (files) => files.map((file) => fs.readFileSync(path.join(rootDir, file), 'utf8'));
  const css = readAssets(manifest.css);
  const scripts = readAssets(manifest.scripts);
  const hash = createHash('sha256').update(JSON.stringify([raw ?? manifest, css, scripts])).digest('hex').slice(0, 12);
  return { css: css.join('\n'), scripts, hash };
}

/**
 * 注入包缓存：文件大小与修改时间都没变就不重读、不重算哈希（整包约 2.5MB）
 */
export function createBundleCache(rootDir) {
  let files = null;
  let signature = '';
  let bundle = null;
  const stamp = (list) => list.map((file) => {
    try {
      const st = fs.statSync(path.join(rootDir, file));
      return `${st.mtimeMs}:${st.size}`;
    } catch {
      return '-';
    }
  }).join('|');
  const isStale = () => !bundle || stamp(files) !== signature;
  return {
    isStale,
    get() {
      if (isStale()) {
        const manifestFile = path.join('src', 'bundle-manifest.json');
        let manifest = DEFAULT_MANIFEST;
        try {
          manifest = JSON.parse(fs.readFileSync(path.join(rootDir, manifestFile), 'utf8').replace(/^\uFEFF/, ''));
        } catch {}
        // 先记指纹再读内容：读的过程中文件又变了，下次会发现指纹不同并重读
        const nextFiles = [manifestFile, ...(manifest.css || []), ...(manifest.scripts || [])];
        const nextSignature = stamp(nextFiles);
        const next = readBundle(rootDir);
        // 全部读成功才更新指纹；中途失败会抛出，下一轮继续重试
        files = nextFiles;
        signature = nextSignature;
        bundle = next;
      }
      return bundle;
    },
  };
}

const localConfig = readLocalConfig();
const runtimeHostAliases = {
  cloudAliases: localConfig.cloudHostAliases,
  localAliases: localConfig.localHostAliases,
};
configureHostAliases(runtimeHostAliases);

// 同一次守护进程内可比较，重启后更换代号。只给页面代号，不给邮箱和原始账号标识。
const codeSalt = randomBytes(16).toString('hex');
function accountCode(value) {
  const key = String(value ?? '').trim().toLowerCase();
  return key ? createHash('sha256').update(codeSalt + ':' + key).digest('hex').slice(0, 16) : null;
}

function browserAccount(raw, isEntry = false) {
  const { ccProProfileId, ccProAccountEmail, profileId, accountId, accountEmail, email, ccProSources,
    ccProAccounts, ccProError, error, ...safe } = raw;
  safe.profileCode = accountCode(ccProProfileId || profileId || accountId || (isEntry ? raw.id : null));
  safe.mailCode = accountCode(ccProAccountEmail || accountEmail || email);
  if (isEntry) delete safe.id;
  // 上游错误原文可能复述账号，页面有结构化状态可用。
  if (ccProSources) safe.ccProSources = Object.fromEntries(Object.entries(ccProSources)
    .map(([key, value]) => [key, value && browserAccount(value)]));
  if (Array.isArray(ccProAccounts)) safe.ccProAccounts = ccProAccounts.map((a) => browserAccount(a, true));
  return safe;
}

function browserTelemetry(snapshot) {
  if (!snapshot) return snapshot;
  const next = { ...snapshot, accountCodeSalt: codeSalt };
  const cc = snapshot.pools?.['cc-pro'];
  if (cc) next.pools = { ...snapshot.pools, 'cc-pro': { ...browserAccount(cc), codeSalt } };
  if (snapshot.ccPro) next.ccPro = browserAccount(snapshot.ccPro);
  return next;
}

export function buildInjectionBundle({
  rootDir = ROOT_DIR,
  config,
  telemetry = null,
  hostAliases = runtimeHostAliases,
  bundle = readBundle(rootDir),
} = {}) {
  const initial = config === undefined
    ? settingsState(path.join(rootDir, 'config.json'), path.join(rootDir, 'user-config.state.json'))
    : { config, error: false };
  return [
    ';window.__orcaPrismTeardown?.();',
    'window.__orcaPrismConfigReadError = ' + initial.error + ';',
    'window.__orcaPrismCssText = ' + JSON.stringify(bundle.css) + ';',
    'window.__orcaPrismInitialConfig = ' + JSON.stringify(preferencePatch(initial.config)) + ';',
    'window.__orcaPrismHostAliases = ' + JSON.stringify(hostAliases) + ';',
    'window.__orcaPrismInitialTelemetry = ' + JSON.stringify(browserTelemetry(telemetry)) + ';',
    'window.__orcaPrismLocalTelemetry = window.__orcaPrismInitialTelemetry;',
    ...bundle.scripts,
    'window.__orcaPrismBundleHash = ' + JSON.stringify(bundle.hash) + ';',
    ';({ ok: true, version: window.__orcaPrismVersion, hash: window.__orcaPrismBundleHash });',
  ].join('\n;\n') + '\n//# sourceURL=' + SOURCE_URL;
}

const attachedSessions = new Map();
const pageTargets = new WeakMap();
const noteRejected = createRejectionReporter(log);

function detach(id) {
  const session = attachedSessions.get(id);
  if (!session) return;
  attachedSessions.delete(id);
  session.contextId = null;
  session.client.close();
}
const ccProQuotaService = createCcProQuotaService({
  userConfigPath: USER_CONFIG_PATH,
  localConfigPath: LOCAL_CONFIG_PATH,
});
const quotaService = createQuotaService({
  endpoint: localConfig.telemetryEndpoint,
  ccProService: ccProQuotaService,
});
const connectivityService = createConnectivityService({
  cloudUrl: localConfig.cloudHealthUrl,
  cloudLabel: localConfig.cloudLabel,
});
const localSessionKvScanner = createLocalSessionKvScanner();
const LOCAL_KV_INTERVAL = 6_000;
let manualRefreshInFlight = null;
let cloudSyncInFlight = null;
let connectivityInFlight = null;
const bundleCache = createBundleCache(ROOT_DIR);
let onSessionLost = null;

function computeLocalKvDigest(localSessions) {
  if (!Array.isArray(localSessions) || !localSessions.length) return '';
  return localSessions
    .map((r) => `${r.id}|${r.rawId || ''}|${r.turns}|${r.cumHitPct}|${r.lastHitPct}|${r.cacheReadTokens ?? ''}|${r.cacheCreationTokens ?? ''}|${r.lastContextTokens}|${r.contextLimit || 0}|${r.lastActiveMs || 0}|${(r.orcaSessionIds || []).join(',')}`)
    .join(';');
}

function attachSessionCatalog(baseTelemetry, localSessions) {
  if (!baseTelemetry || typeof baseTelemetry !== 'object') return baseTelemetry;
  const local = Array.isArray(localSessions) ? localSessions : localSessionKvScanner.scanLocalSessions();
  const now = Date.now();
  const cloudUpdatedAt = Number.isFinite(baseTelemetry.cloudUpdatedAt)
    ? baseTelemetry.cloudUpdatedAt
    : Number.isFinite(baseTelemetry.updatedAt) && baseTelemetry.source === 'telemetry-api'
    ? baseTelemetry.updatedAt
    : 0;
  return {
    ...baseTelemetry,
    sessionCatalog: {
      local,
      cloud: Array.isArray(baseTelemetry.cloudSessions) ? baseTelemetry.cloudSessions : [],
      global7dCacheHitPct: Number.isFinite(baseTelemetry.global7dCacheHitPct) ? baseTelemetry.global7dCacheHitPct : null,
      localUpdatedAt: now,
      cloudUpdatedAt,
      updatedAt: now,
    },
  };
}

async function evaluate(client, expression) {
  const target = pageTargets.get(client);
  if (target) expression = guardRendererScript(target, expression);
  const res = await client.send('Runtime.evaluate', { expression, returnByValue: true }, 15_000);
  const details = res?.exceptionDetails;
  if (details) {
    if (details.exception?.description?.includes('PRISM_RENDERER_LOADING')) throw new Error('PRISM_RENDERER_LOADING');
    if (details.exception?.description?.includes('PRISM_RENDERER_CHANGED')) {
      noteRejected(target);
      throw new Error('PRISM_RENDERER_CHANGED');
    }
    const summary = summarizeCdpError(details.exception?.description || details.text);
    throw new Error('Prism 页面脚本执行异常' + (summary ? '：' + summary : ''));
  }
  return res?.result?.value;
}

async function broadcastRefreshState(state, sessions = attachedSessions) {
  const expr = 'window.__orcaPrismQuotaRefreshState?.(' + JSON.stringify(state) + ');';
  await Promise.allSettled([...sessions.values()].map(async (session) => {
    try {
      await evaluate(session.client, expr);
    } catch {}
  }));
}

export function triggerManualQuotaRefresh({ service = quotaService, sessions = attachedSessions } = {}) {
  if (manualRefreshInFlight) {
    // 单飞进行中再次点击，同步确保当前窗口保持刷新中状态
    broadcastRefreshState({ refreshing: true, error: null }, sessions).catch(() => {});
    return manualRefreshInFlight;
  }

  manualRefreshInFlight = (async () => {
    await broadcastRefreshState({ refreshing: true, error: null }, sessions);
    const result = await service.refreshQuotaNow();
    const local = localSessionKvScanner.scanLocalSessions();
    const payload = attachSessionCatalog(result.snapshot, local);
    const digest = computeLocalKvDigest(local);
    const now = Date.now();
    const state = {
      refreshing: false,
      ok: result.ok,
      error: result.error ? summarizeCdpError(result.error) : null,
      refreshedAt: now,
    };
    const nextJson = JSON.stringify(browserTelemetry(payload));
    const stateJson = JSON.stringify(state);
    await Promise.allSettled([...sessions.values()].map(async (session) => {
      try {
        await evaluate(
          session.client,
          'window.__orcaPrismLocalTelemetry = ' + nextJson + ';'
          + 'window.__orcaPrismPushTelemetry?.(window.__orcaPrismLocalTelemetry);'
          + 'window.__orcaPrismQuotaRefreshState?.(' + stateJson + ');'
        );
        session.lastLocalKvAt = now;
        session.lastLocalKvDigest = digest;
      } catch {}
    }));
    if (result.ok) {
      log('[ok] 手动刷新远端全池配额成功 (quotaFetchedAt=' + (payload?.quotaFetchedAt || 'unknown') + ')');
    } else {
      log('[warn] 手动刷新远端额度失败（已保留上次有效快照）: ' + state.error);
    }
    return { ...result, snapshot: payload };
  })().finally(() => {
    manualRefreshInFlight = null;
  });

  return manualRefreshInFlight;
}

/**
 * 按需轻量同步云端缓存会话快照（仅请求 ?live=0，零上游查额与 AI 额度消耗，内置单飞与最小间隔防抖）
 */
export function triggerCloudSessionsSync({ service = quotaService, sessions = attachedSessions, force = false } = {}) {
  if (cloudSyncInFlight) return cloudSyncInFlight;
  cloudSyncInFlight = (async () => {
    const res = await service.refreshCachedSnapshot({ minIntervalMs: 15_000, force: Boolean(force) });
    if (!res?.snapshot || res.skipped) return res;
    const local = localSessionKvScanner.scanLocalSessions();
    const payload = attachSessionCatalog(res.snapshot, local);
    const digest = computeLocalKvDigest(local);
    const now = Date.now();
    const nextJson = JSON.stringify(browserTelemetry(payload));
    await Promise.allSettled([...sessions.values()].map(async (session) => {
      try {
        await evaluate(
          session.client,
          'window.__orcaPrismLocalTelemetry = ' + nextJson + ';'
          + 'window.__orcaPrismPushTelemetry?.(window.__orcaPrismLocalTelemetry);'
        );
        session.telemetryPushed = true;
        session.lastLocalKvAt = now;
        session.lastLocalKvDigest = digest;
      } catch {}
    }));
    return { ...res, snapshot: payload };
  })().finally(() => {
    cloudSyncInFlight = null;
  });
  return cloudSyncInFlight;
}

async function broadcastConnectivityState(state, sessions = attachedSessions) {
  const expr = 'window.__orcaPrismConnectivityState?.(' + JSON.stringify(state) + ');';
  await Promise.allSettled([...sessions.values()].map(async (session) => {
    try {
      await evaluate(session.client, expr);
    } catch {}
  }));
}

export function triggerConnectivityCheck({ service = connectivityService, sessions = attachedSessions } = {}) {
  if (connectivityInFlight) {
    broadcastConnectivityState({ checking: true }, sessions).catch(() => {});
    return connectivityInFlight;
  }

  connectivityInFlight = (async () => {
    await broadcastConnectivityState({ checking: true }, sessions);
    const result = await service.checkNow();
    await broadcastConnectivityState({ checking: false, ...result }, sessions);
    return result;
  })().finally(() => {
    connectivityInFlight = null;
  });

  return connectivityInFlight;
}

// 绑定回调本身不依赖 Runtime 域。一旦开启 Runtime 域，Orca 页面的每条 console 输出都会被序列化发过来，
// 且被打印的对象会一直被调试会话引用、无法回收；因此先不开启并自检一次，只有自检收不到回调才退回开启
// 未开启时绑定不会随页面重载自动恢复：syncOnce 每次核对页面都会检查绑定是否还在，丢失则先补绑再注入
const PROBE_BINDING = '__orcaPrismProbe';
const LOG_BINDING = '__orcaPrismLog';
const BINDINGS = [CONFIG_BINDING, PATCH_BINDING, LOG_BINDING, REFRESH_QUOTA_BINDING, CHECK_CONNECTIVITY_BINDING, SYNC_CLOUD_SESSIONS_BINDING];
const PAGE_STATE_EXPRESSION = '({ hash: window.__orcaPrismBundleHash,'
  + ' ready: document.readyState !== "loading" && !!document.body,'
  + ' bound: window.__orcaPrismBindingReady === true && ' + BINDINGS.map((name) => 'typeof window.' + name + ' === "function"').join(' && ') + ' })';
async function enableBindings(session) {
  const { client } = session;
  session.contextId = null;
  // 只用无操作的探针找出执行上下文。真正的绑定不能跟到子框架或导航后的新页面。
  await client.send('Runtime.addBinding', { name: PROBE_BINDING });
  const ping = () => new Promise((resolve) => {
    const nonce = randomBytes(12).toString('hex');
    const timer = setTimeout(() => finish(null), 1500);
    const off = client.on('Runtime.bindingCalled', (params) => {
      if (params?.name === PROBE_BINDING && params.payload === nonce) finish(params.executionContextId);
    });
    function finish(id) {
      clearTimeout(timer);
      off();
      resolve(id);
    }
    evaluate(client, 'window.' + PROBE_BINDING + '?.(' + JSON.stringify(nonce) + ')').catch(() => finish(null));
  });
  let contextId = await ping();
  if (!contextId) {
    await client.send('Runtime.enable');
    contextId = await ping();
  }
  if (!contextId) throw new Error('主窗口绑定自检失败');
  await client.send('Runtime.removeBinding', { name: PROBE_BINDING });
  for (const name of BINDINGS) {
    await client.send('Runtime.removeBinding', { name }).catch(() => {});
    await client.send('Runtime.addBinding', { name, executionContextId: contextId });
  }
  session.contextId = contextId;
  await evaluate(client, 'delete window.' + PROBE_BINDING + '; window.__orcaPrismBindingReady = true');
}

const preferenceKeys = [...Object.keys(DEFAULT_CONFIG), 'look', 'language'];
function preferencePatch(next, previous = {}) {
  if (!isPlainObject(next)) return {};
  return Object.fromEntries(preferenceKeys.filter((k) =>
    Object.hasOwn(next, k) && typeof next[k] === typeof (DEFAULT_CONFIG[k] ?? '') && next[k] !== previous[k]
  ).map((k) => [k, next[k]]));
}

// 升级到新守护进程时，旧页面仍会送出整份设置。比较它自己的状态，不能拿磁盘当基线。
export function saveLegacyConfig(session, next, configPath, userConfigPath) {
  if (!isPlainObject(session.legacyConfig) || !isPlainObject(next)) return;
  const patch = preferencePatch(next, session.legacyConfig);
  if (Object.keys(patch).length && saveConfig(patch, configPath, userConfigPath)) {
    session.legacyConfig = { ...next };
  }
}

// 确认在重载或断线时可能丢失。已提交的请求只补确认，不重放旧设置。
const savedRequests = new Set();
export function savePagePatch(request, configPath = CONFIG_PATH, userConfigPath = undefined) {
  if (!request || typeof request.id !== 'string' || !request.id || request.id.length > 80) return 'invalid';
  const key = JSON.stringify([configPath, userConfigPath, request.id]);
  if (savedRequests.has(key)) return null;
  const patch = preferencePatch(request.patch);
  if (!Object.keys(patch).length) return 'invalid';
  const result = writeSettings(patch, configPath, userConfigPath);
  if (result.error) return result.error;
  savedRequests.add(key);
  if (savedRequests.size > 512) savedRequests.delete(savedRequests.values().next().value);
  return null;
}

async function attach(target, keepSession) {
  const client = await connectCdp(target.webSocketDebuggerUrl);
  pageTargets.set(client, target);
  const session = { client, wsUrl: target.webSocketDebuggerUrl, lastLocalKvAt: 0, lastLocalKvDigest: '', telemetryPushed: false };
  try {
    if (keepSession) {
      // 仅过渡期需要读取旧窗口配置。旧版调试接口失败也不妨碍换上新版本。
      session.legacyConfig = await evaluate(client, '(() => {'
        + 'if (window.__orcaPrismConfigAck) return null;'
        + 'try { return window.__orcaPrismDebug?.getState?.()?.config ?? window.__orcaPrismInitialConfig; }'
        + 'catch { return null; } })()');
      client.on('Runtime.bindingCalled', (params) => {
        if (!session.contextId || params?.executionContextId !== session.contextId) return;
        if (params?.name === PATCH_BINDING) {
          try {
            const request = JSON.parse(params.payload);
            const error = savePagePatch(request);
            if (!error && request.patch.language) useSystemLanguage();
            evaluate(client, 'window.__orcaPrismConfigAck?.(' + JSON.stringify(request.id) + ','
              + JSON.stringify(error) + ')').catch(() => {});
          } catch {}
          return;
        }
        if (params?.name === CONFIG_BINDING) {
          try { saveLegacyConfig(session, JSON.parse(params.payload)); } catch {}
          return;
        }
        if (params?.name === LOG_BINDING) {
          // 页面里出的错（例如晨线退回经典）也记进 daemon.log；只留一行、限长
          try {
            const { level, text } = JSON.parse(params.payload);
            log('[' + (level === 'warn' ? 'warn' : 'info') + '] ' + tr(String(text || '').replace(/\s+/g, ' ')).slice(0, 400));
          } catch {}
          return;
        }
        if (params?.name === REFRESH_QUOTA_BINDING) {
          triggerManualQuotaRefresh().catch((err) => {
            log('[warn] 手动刷新额度回调异常: ' + err.message);
          });
          return;
        }
        if (params?.name === CHECK_CONNECTIVITY_BINDING) {
          triggerConnectivityCheck().catch((err) => {
            log('[warn] 双链路连接探测回调异常: ' + err.message);
          });
          return;
        }
        if (params?.name === SYNC_CLOUD_SESSIONS_BINDING) {
          let force = false;
          try { force = Boolean(JSON.parse(params.payload || '{}')?.force); } catch {}
          triggerCloudSessionsSync({ force }).catch((err) => {
            log('[warn] 按需同步云端会话缓存异常: ' + err.message);
          });
        }
      });
      await enableBindings(session);
      client.onClose = () => {
        // 出错后由 syncOnce 主动关闭的会话已先移出，按其自身的退避节奏重试，不在这里抢跑
        if (attachedSessions.get(target.id) !== session) return;
        attachedSessions.delete(target.id);
        onSessionLost?.();
      };
      attachedSessions.set(target.id, session);
    }
    return session;
  } catch (err) {
    client.close();
    throw err;
  }
}

const TEARDOWN_EXPRESSION = '(() => { const removed = typeof window.__orcaPrismTeardown === "function";'
  + 'window.__orcaPrismTeardown?.();'
  + 'for (const key of ["BindingReady","BundleHash","CssText","HostAliases","ConfigReadError","InitialConfig","InitialTelemetry","LocalTelemetry"])'
  + ' delete window["__orcaPrism" + key]; return removed; })()';

export async function teardownAllPages() {
  const port = readOrcaCdpPort();
  if (!port) return 0;
  let pages;
  try { pages = await listOrcaPages(port, noteRejected); } catch { return 0; }

  let count = 0;
  for (const page of pages) {
    let client;
    try {
      client = await connectCdp(page.webSocketDebuggerUrl);
      pageTargets.set(client, page);
      if (await evaluate(client, TEARDOWN_EXPRESSION)) count += 1;
    } catch {
      // 窗口可能在拆除过程中关闭，继续处理其余窗口。
    } finally {
      client?.close();
    }
  }
  return count;
}

/**
 * 本机会话日志增量检查：仅做 stat 比对，有变化才推送；绝不周期性自动拉取远端额度 API
 */
async function pushLocalKvIfChanged(session, getLocalSessions) {
  const now = Date.now();
  // 留出定时器误差，避免 6 秒节拍偶尔差几毫秒而整拍跳过
  const elapsed = now - (session.lastLocalKvAt || 0);
  if (elapsed >= 0 && elapsed < LOCAL_KV_INTERVAL - 200) return;
  session.lastLocalKvAt = now;
  const local = getLocalSessions();
  const digest = computeLocalKvDigest(local);
  if (digest === session.lastLocalKvDigest) return;
  session.lastLocalKvDigest = digest;
  const localJson = JSON.stringify(local);
  await evaluate(session.client, '(() => {'
    + 'const t = window.__orcaPrismLocalTelemetry;'
    + 'if (!t || typeof t !== "object") return;'
    + 'const prevCat = t.sessionCatalog || {};'
    + 't.sessionCatalog = { ...prevCat, local: ' + localJson + ', localUpdatedAt: Date.now(), updatedAt: Date.now() };'
    + 'window.__orcaPrismPushTelemetry?.(t);'
    + '})();');
}

async function syncLocalKv() {
  let local;
  const getLocalSessions = () => (local ??= localSessionKvScanner.scanLocalSessions());
  for (const [id, session] of attachedSessions) {
    try {
      await pushLocalKvIfChanged(session, getLocalSessions);
    } catch (err) {
      session.client.close();
      if (attachedSessions.get(id) === session) attachedSessions.delete(id);
      log('[warn] Prism 窗口同步失败: ' + err.message);
      onSessionLost?.();
    }
  }
}

export async function syncOnce({ keepSession = true, service = quotaService } = {}) {
  const port = readOrcaCdpPort();
  const result = { port, injected: 0, skipped: 0, pending: 0 };
  if (!port) return result;
  let pages;
  try {
    pages = await listOrcaPages(port, noteRejected);
  } catch {
    // 端口忙或列表读取失败：告诉主循环很快再来，不能当作已处理
    result.pending += 1;
    return result;
  }
  if (keepSession) {
    const ids = new Set(pages.map((page) => page.id));
    for (const id of attachedSessions.keys()) if (!ids.has(id)) detach(id);
  }
  if (!pages.length) return result;

  const bundle = bundleCache.get();
  let telemetry;
  let localSessions;
  const getLocalSessions = () => (localSessions ??= localSessionKvScanner.scanLocalSessions());
  const getTelemetry = async () => attachSessionCatalog(await (telemetry ??= service.getSnapshot()), getLocalSessions());
  for (const target of pages) {
    let session = keepSession ? attachedSessions.get(target.id) : null;
    try {
      const entry = session && pageTargets.get(session.client)?.url.split(/[?#]/)[0];
      if (session && (session.wsUrl !== target.webSocketDebuggerUrl || entry !== target.url.split(/[?#]/)[0])) {
        detach(target.id);
        session = null;
      }
      session ??= await attach(target, keepSession);
      const { client } = session;
      const page = keepSession && await evaluate(client, PAGE_STATE_EXPRESSION);
      if (page && !page.ready) {
        // 页面正在加载：稍后再来，避免在 body 出现之前注入
        result.pending += 1;
        continue;
      }
      if (page && !page.bound) await enableBindings(session);
      const pageHash = page && page.hash;

      if (pageHash !== bundle.hash) {
        const payload = await getTelemetry();
        await evaluate(client, buildInjectionBundle({ bundle, telemetry: payload }));
        session.telemetryPushed = true;
        session.lastLocalKvAt = Date.now();
        session.lastLocalKvDigest = computeLocalKvDigest(payload?.sessionCatalog?.local);
        result.injected += 1;
        log('[ok] 已向 Orca 窗口注入 Prism');
      } else {
        if (!session.telemetryPushed) {
          // 守护进程重启/升级后，即使页面 bundleHash 一致也补推一次启动只读快照（零额外远端轮询）
          const payload = await getTelemetry();
          const nextJson = JSON.stringify(browserTelemetry(payload));
          await evaluate(
            client,
            'window.__orcaPrismLocalTelemetry = ' + nextJson + ';'
            + 'window.__orcaPrismPushTelemetry?.(window.__orcaPrismLocalTelemetry);'
          );
          session.telemetryPushed = true;
          session.lastLocalKvAt = Date.now();
          session.lastLocalKvDigest = computeLocalKvDigest(payload?.sessionCatalog?.local);
        }
        await pushLocalKvIfChanged(session, getLocalSessions);
        result.skipped += 1;
      }
    } catch (err) {
      session?.client.close();
      if (attachedSessions.get(target.id) === session) attachedSessions.delete(target.id);
      if (err.message !== 'PRISM_RENDERER_CHANGED') {
        if (err.message !== 'PRISM_RENDERER_LOADING') log('[warn] Prism 窗口同步失败: ' + err.message);
        result.pending += 1;
      }
    } finally {
      if (!keepSession) session?.client.close();
    }
  }
  return result;
}

/**
 * 订阅浏览器级目标事件（新窗口、重载、关闭），代替每 3 秒拉一次页面列表
 * @returns 可关闭的句柄；端口不可达或不支持浏览器级调试端点时抛错，由调用方退回轮询
 */
async function openDiscovery(port, { onNewPage, onPageEvent, onClose }) {
  const client = await connectCdp(await readBrowserEndpoint(port));
  const handle = (info) => {
    if (!info) return;
    if (!isEligibleOrcaPage({ ...info, webSocketDebuggerUrl: 'ws' })) {
      noteRejected(info);
      detach(info.targetId);
    } else if (attachedSessions.has(info.targetId)) onPageEvent();
    else onNewPage();
  };
  client.on('Target.targetDestroyed', (p) => detach(p?.targetId));
  client.on('Target.targetCreated', (p) => handle(p?.targetInfo));
  client.on('Target.targetInfoChanged', (p) => handle(p?.targetInfo));
  client.onClose = onClose;
  try {
    await client.send('Target.setDiscoverTargets', { discover: true });
  } catch (err) {
    client.onClose = null;
    client.close();
    throw err;
  }
  return { close: () => { client.onClose = null; client.close(); } };
}

/**
 * 守护主循环：已连上时由事件驱动，只留 6 秒一次的本机日志检查与 30 秒一次的完整核对；
 * 未连上 Orca 或环境不支持目标事件时，保持原来的 3 秒轮询
 */
export function createDaemonLoop({
  syncAll, syncLocal, connect, bundleStale, readPort,
  pollMs = 3000, localMs = LOCAL_KV_INTERVAL, fullMs = 30_000, soonMs = 250,
  setTimer = setTimeout, clearTimer = clearTimeout, now = () => performance.now(), onError = () => {},
}) {
  let timer = null;
  let dueAt = Infinity;
  let stopped = false;
  let running = false;
  let dirtyAt = -Infinity;
  let lastFull = -Infinity;
  let discovery = null;

  const schedule = (delay) => {
    if (stopped) return;
    const at = now() + delay;
    if (timer !== null) {
      if (at >= dueAt) return;
      clearTimer(timer);
    }
    dueAt = at;
    timer = setTimer(run, delay);
  };
  const markDirty = (delay) => {
    dirtyAt = Math.min(dirtyAt, now() + delay);
    if (!running) schedule(delay);
  };
  const events = {
    onNewPage: () => markDirty(soonMs),
    // 标题变化也会触发，限制为最多每 pollMs 核对一次
    onPageEvent: () => markDirty(Math.max(soonMs, lastFull + pollMs - now())),
    onClose: () => {
      discovery = null;
      markDirty(soonMs);
    },
  };

  async function run() {
    timer = null;
    dueAt = Infinity;
    if (stopped || running) return;
    running = true;
    let retryMs = 0;
    try {
      if (!discovery) {
        dirtyAt = -Infinity;
        const port = readPort();
        if (port) discovery = await connect(port, events).catch(() => null);
        if (stopped) return;
      }
      if (now() >= dirtyAt || now() - lastFull >= fullMs || bundleStale()) {
        dirtyAt = Infinity;
        lastFull = now();
        const result = await syncAll();
        if (result?.pending) {
          retryMs = 500;
        }
      } else {
        await syncLocal();
      }
    } catch (err) {
      onError(err);
      retryMs = 500;
    } finally {
      running = false;
      // 连续失败（页面一直没就绪 / 同步出错）时不低于原来的轮询间隔，避免空转
      if (retryMs) retryMs = failures++ < 6 ? retryMs : pollMs;
      else failures = 0;
      if (retryMs) dirtyAt = now() + retryMs;
      schedule(Math.min(discovery ? localMs : pollMs, Math.max(0, dirtyAt - now())));
    }
  }
  let failures = 0;

  return {
    start: run,
    lost: () => markDirty(soonMs),
    stop() {
      stopped = true;
      if (timer !== null) clearTimer(timer);
      timer = null;
      discovery?.close();
      discovery = null;
    },
  };
}

export function readDaemonInfo(pidPath = PID_PATH) {
  try {
    const info = JSON.parse(fs.readFileSync(pidPath, 'utf8'));
    return Number.isSafeInteger(info?.pid) && info.pid > 0 ? info : null;
  } catch {
    return null;
  }
}

export function readDaemonPid(pidPath = PID_PATH) {
  return readDaemonInfo(pidPath)?.pid ?? null;
}

export function isProcessAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

function acquirePidLock() {
  const write = () => fs.writeFileSync(PID_PATH, JSON.stringify({
    pid: process.pid, startedAt: new Date().toISOString(), version: DAEMON_VERSION,
  }) + '\n', { encoding: 'utf8', flag: 'wx' });

  try {
    write();
  } catch (err) {
    if (err.code !== 'EEXIST') throw err;
    const pid = readDaemonPid();
    if (!pid || isProcessAlive(pid)) return false;
    fs.rmSync(PID_PATH, { force: true });
    write();
  }
  return true;
}

async function main() {
  if (process.argv.includes('--teardown')) {
    log('已从 ' + await teardownAllPages() + ' 个 Orca 窗口移除 Prism');
    return;
  }

  if (process.argv.includes('--once')) {
    const result = await syncOnce({ keepSession: false });
    log(result.port ? '单次注入完成：' + result.injected + ' 个窗口'
      : '没连上 Orca：它要带 --remote-debugging-port=0 打开，才能注入');
    if (!result.injected) process.exitCode = 2;
    return;
  }

  if (!acquirePidLock()) {
    log('检测到已有 Prism 守护进程，跳过重复启动');
    return;
  }
  log('Prism 守护进程已启动 (pid=' + process.pid + ')');

  const loop = createDaemonLoop({
    syncAll: () => syncOnce(),
    syncLocal: syncLocalKv,
    connect: openDiscovery,
    bundleStale: () => bundleCache.isStale(),
    readPort: readOrcaCdpPort,
    onError: (err) => log('[warn] Prism 守护同步失败: ' + err.message),
  });
  onSessionLost = loop.lost;
  const cleanup = () => {
    onSessionLost = null;
    loop.stop();
    for (const session of attachedSessions.values()) session.client.close();
    attachedSessions.clear();
    if (readDaemonPid() === process.pid) fs.rmSync(PID_PATH, { force: true });
    process.exit(0);
  };
  process.once('SIGINT', cleanup);
  process.once('SIGTERM', cleanup);

  await loop.start();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  useSystemLanguage();
  main().catch((err) => {
    log('[error] ' + err.message);
    process.exitCode = 1;
  });
}
