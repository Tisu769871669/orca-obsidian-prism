import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import {
  discoverClaudeHomes,
  parseExplicitProxyUrl,
  readClaudeCredentials,
  resolveExplicitCcProProxy,
  resolveOrcaClaudeProfilesDirs,
} from '../src/claude-profiles.mjs';
import {
  createCcProQuotaService,
  fetchHttpsJsonViaExplicitProxy,
  parseAnthropicUsagePayload,
} from '../src/cc-pro-quota-service.mjs';
import { buildInjectionBundle, readConfig, saveConfig } from '../src/daemon.mjs';
import { createQuotaService, parseTelemetryApiPayload } from '../src/quota-service.mjs';
import { assertSnapshotNoSensitiveFields } from './cdp-e2e-verify.mjs';

const ROOT_DIR = fileURLToPath(new URL('../', import.meta.url));
const NOW = Date.parse('2026-12-06T12:00:00Z');

function makeTempDir(t, prefix = 'prism-cc-pro-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('resolveOrcaClaudeProfilesDirs 与 discoverClaudeHomes 按 selected-host > mtime 降序 > ~/.claude 发现托管目录', (t) => {
  const root = makeTempDir(t);
  const appData = path.join(root, 'AppData', 'Roaming');
  const homeDir = path.join(root, 'Home');
  const profilesRoot = path.join(appData, 'Orca', 'claude-profiles');

  const idA = '11111111-1111-4111-8111-111111111111';
  const idB = '22222222-2222-4222-8222-222222222222';
  const homeA = path.join(profilesRoot, idA, 'home');
  const homeB = path.join(profilesRoot, idB, 'home');
  const defaultClaude = path.join(homeDir, '.claude');

  for (const h of [homeA, homeB, defaultClaude]) {
    fs.mkdirSync(path.join(h, 'projects'), { recursive: true });
  }
  fs.writeFileSync(path.join(homeA, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'tok-a', expiresAt: NOW + 3600_000 } }));
  fs.writeFileSync(path.join(homeB, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'tok-b', expiresAt: NOW + 3600_000 } }));

  // homeB 更新时间更晚，但 selected-host 指向 homeA（绝对路径形式）时，homeA 必须排第一
  const oldT = new Date(NOW - 3600_000);
  const newT = new Date(NOW - 60_000);
  fs.utimesSync(path.join(homeA, '.credentials.json'), oldT, oldT);
  fs.utimesSync(path.join(homeB, '.credentials.json'), newT, newT);
  fs.writeFileSync(path.join(profilesRoot, 'selected-host'), homeA + '\n', 'utf8');

  const winDirs = resolveOrcaClaudeProfilesDirs({ platform: 'win32', homeDir, appData });
  assert.equal(winDirs[0], profilesRoot);
  const linuxDirs = resolveOrcaClaudeProfilesDirs({ platform: 'linux', homeDir: '/home/demo', xdgConfigHome: '' });
  assert.equal(linuxDirs[0], path.join('/home/demo', '.config', 'orca', 'claude-profiles'));

  const homes = discoverClaudeHomes({ platform: 'win32', homeDir, appData });
  assert.equal(homes.length, 3);
  assert.equal(homes[0].homeDir, path.resolve(homeA));
  assert.equal(homes[0].sourceType, 'managed-selected');
  assert.equal(homes[1].homeDir, path.resolve(homeB));
  assert.equal(homes[1].sourceType, 'managed');
  assert.equal(homes[2].homeDir, path.resolve(defaultClaude));
  assert.equal(homes[2].sourceType, 'default');

  // selected-host 写 UUID 时同样正确置顶 homeB
  fs.writeFileSync(path.join(profilesRoot, 'selected-host'), idB, 'utf8');
  const homesUuid = discoverClaudeHomes({ platform: 'win32', homeDir, appData });
  assert.equal(homesUuid[0].homeDir, path.resolve(homeB));
  assert.equal(homesUuid[0].sourceType, 'managed-selected');
  assert.equal(homesUuid[0].selected, true);
});

test('CC Pro 本机严格锁定 selected-host：选中号失效绝不回落未选中残留号，切号立即失效旧缓存', async (t) => {
  const root = makeTempDir(t);
  const appData = path.join(root, 'AppData', 'Roaming');
  const homeDir = path.join(root, 'Home');
  const profilesRoot = path.join(appData, 'Orca', 'claude-profiles');

  const idAu = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const idTw = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const homeAu = path.join(profilesRoot, idAu, 'home');
  const homeTw = path.join(profilesRoot, idTw, 'home');
  fs.mkdirSync(homeAu, { recursive: true });
  fs.mkdirSync(homeTw, { recursive: true });

  fs.writeFileSync(path.join(profilesRoot, idAu, 'profile.json'), JSON.stringify({ version: 1, accountId: idAu, runtime: 'host' }));
  fs.writeFileSync(path.join(profilesRoot, idTw, 'profile.json'), JSON.stringify({ version: 1, accountId: idTw, runtime: 'host' }));
  fs.writeFileSync(path.join(homeAu, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: 'au-demo@example.com' } }));
  fs.writeFileSync(path.join(homeTw, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: 'tw-demo@example.com' } }));
  // AU 凭证有效，TW 凭证过期
  fs.writeFileSync(path.join(homeAu, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'tok-au', expiresAt: NOW + 3600_000, subscriptionType: 'pro' } }));
  fs.writeFileSync(path.join(homeTw, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'tok-tw', expiresAt: NOW - 1000, subscriptionType: 'pro' } }));

  // 1. 选中 TW（已过期）时，绝不能偷偷回落去采未选中的 AU 凭证
  fs.writeFileSync(path.join(profilesRoot, 'selected-host'), idTw, 'utf8');
  let requests = [];
  const svc = createCcProQuotaService({
    ttlMs: 300_000,
    discoverHomes: () => discoverClaudeHomes({ platform: 'win32', homeDir, appData }),
    resolveProxy: () => parseExplicitProxyUrl('http://127.0.0.1:7890'),
    requestImpl: async ({ headers }) => {
      requests.push(headers.Authorization);
      if (headers.Authorization === 'Bearer tok-au') {
        return {
          status: 200,
          headers: {},
          bodyText: JSON.stringify({
            five_hour: { utilization: 0, resets_at: null },
            seven_day: { utilization: 9, resets_at: '2026-12-13T02:00:00Z' },
          }),
        };
      }
      return {
        status: 200,
        headers: {},
        bodyText: JSON.stringify({
          five_hour: { utilization: 6, resets_at: '2026-12-06T16:40:00Z' },
          seven_day: { utilization: 41, resets_at: '2026-12-08T00:00:00Z' },
        }),
      };
    },
  });

  const expiredRes = await svc.getQuota({ force: false, nowMs: NOW });
  assert.equal(requests.length, 0, '选中账号凭证过期时不得越权请求未选中账号');
  assert.equal(expiredRes.available, false);
  assert.equal(expiredRes.ccProStatus, 'token_expired');
  assert.equal(expiredRes.ccProProfileId, idTw);
  assert.equal(expiredRes.ccProAccountEmail, 'tw-demo@example.com');

  // 2. 切回 AU 后立即拉取 AU 额度并缓存
  fs.writeFileSync(path.join(profilesRoot, 'selected-host'), idAu, 'utf8');
  const auRes = await svc.getQuota({ force: false, nowMs: NOW + 1000 });
  assert.equal(requests.length, 1);
  assert.equal(auRes.available, true);
  assert.equal(auRes.ccProProfileId, idAu);
  assert.equal(auRes.ccProAccountEmail, 'au-demo@example.com');
  assert.equal(auRes.weekly.remainingPct, 91);

  // 3. 修复 TW 凭证并从 AU 切到 TW：即使仍在 5 分钟 TTL 内，切号必须立即失效 AU 缓存并拉取 TW
  fs.writeFileSync(path.join(homeTw, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'tok-tw-fresh', expiresAt: NOW + 3600_000, subscriptionType: 'pro' } }));
  fs.writeFileSync(path.join(profilesRoot, 'selected-host'), idTw, 'utf8');
  const twRes = await svc.getQuota({ force: false, nowMs: NOW + 5000 });
  assert.equal(requests.length, 2);
  assert.equal(twRes.available, true);
  assert.equal(twRes.ccProProfileId, idTw);
  assert.equal(twRes.ccProAccountEmail, 'tw-demo@example.com');
  assert.equal(twRes.h5.remainingPct, 94);
  assert.equal(twRes.weekly.remainingPct, 59);
});

test('远端多账号 cc_pro 按 active 对齐且不被本机残留 AU 覆盖，支持双源持久化与切号防旧缓存倒灌', async (t) => {
  const dir = makeTempDir(t);
  const cachePath = path.join(dir, 'qcache.json');
  const rollupPath = path.join(dir, 'rollup.json');
  const idLocalAu = '11111111-1111-4111-8111-111111111111';
  const idRemoteAu = '22222222-2222-4222-8222-222222222222';
  const idRemoteTw = '33333333-3333-4333-8333-333333333333';

  const localAuPool = parseAnthropicUsagePayload(
    {
      five_hour: { utilization: 0, resets_at: null },
      seven_day: { utilization: 9, resets_at: '2026-12-13T02:00:00Z' },
    },
    {
      nowMs: NOW,
      plan: 'pro',
      profileId: idLocalAu,
      accountEmail: 'au-demo@example.com',
      scope: 'local',
      source: 'local-oauth',
      proxyScheme: 'http',
    }
  );

  let activeRemoteMode = 'tw';
  const quotaSvc = createQuotaService({
    endpoint: 'http://198.51.100.10:18445/api/telemetry',
    cachePath,
    rollupPath,
    ccProService: {
      getQuota: async () => localAuPool,
      getCachedPool: () => localAuPool,
    },
    fetchImpl: async () => Response.json({
      quota_fetched_at: '2026-12-06T12:00:00Z',
      quotas: {
        agy: { groups: {} },
        codex: { windows: [] },
        cc_pro: activeRemoteMode === 'tw'
          ? {
              available: true,
              status: 'ok',
              plan: 'pro',
              h5: { remaining_pct: 94, resets_at: '2026-12-06T16:42:00Z' },
              weekly: { remaining_pct: 59, resets_at: '2026-12-07T23:00:00Z' },
              fetched_at: '2026-12-06T12:00:00Z',
              stale: false,
              accounts: [
                {
                  profile_uuid: idRemoteAu,
                  email: 'au-demo@example.com',
                  region: 'AU',
                  active: false,
                  available: true,
                  status: 'auth_error',
                  stale: true,
                  error: '官方 OAuth 凭证无效或已过期（HTTP 401）',
                  plan: 'pro',
                  h5: { remaining_pct: 89, resets_at: '2026-12-06T12:10:00Z' },
                  weekly: { remaining_pct: 98, resets_at: '2026-12-13T02:00:00Z' },
                  fetched_at: '2026-12-06T07:23:00Z',
                },
                {
                  profile_uuid: idRemoteTw,
                  email: 'tw-demo@example.com',
                  region: 'TW',
                  active: true,
                  available: true,
                  status: 'ok',
                  stale: false,
                  plan: 'pro',
                  h5: { remaining_pct: 94, resets_at: '2026-12-06T16:42:00Z' },
                  weekly: { remaining_pct: 59, resets_at: '2026-12-07T23:00:00Z' },
                  fetched_at: '2026-12-06T12:00:00Z',
                },
              ],
            }
          : {
              available: false,
              status: 'auth_error',
              plan: 'pro',
              stale: true,
              error: '官方 OAuth 凭证无效或已过期（HTTP 401）',
              accounts: [
                {
                  profile_uuid: idRemoteAu,
                  email: 'au-demo@example.com',
                  region: 'AU',
                  active: true,
                  available: true,
                  status: 'auth_error',
                  stale: true,
                  error: '官方 OAuth 凭证无效或已过期（HTTP 401）',
                  plan: 'pro',
                  h5: { remaining_pct: 89, resets_at: '2026-12-06T12:10:00Z' },
                  weekly: { remaining_pct: 98, resets_at: '2026-12-13T02:00:00Z' },
                  fetched_at: '2026-12-06T07:23:00Z',
                },
                {
                  profile_uuid: idRemoteTw,
                  email: 'tw-demo@example.com',
                  region: 'TW',
                  active: false,
                  available: true,
                  status: 'ok',
                  stale: false,
                  plan: 'pro',
                  h5: { remaining_pct: 94, resets_at: '2026-12-06T16:42:00Z' },
                  weekly: { remaining_pct: 59, resets_at: '2026-12-07T23:00:00Z' },
                  fetched_at: '2026-12-06T12:00:00Z',
                },
              ],
            },
      },
    }),
  });

  // 1. 远端 active 为 TW 且本机残留 AU：顶层必须对齐 TW，同时无损保留 local + remote 双源
  const snapTw = await quotaSvc.getSnapshot({ nowMs: NOW });
  const ccTw = snapTw.pools['cc-pro'];
  assert.equal(ccTw.available, true);
  assert.equal(ccTw.ccProSource, 'remote-cc-pro');
  assert.equal(ccTw.ccProScope, 'remote');
  assert.equal(ccTw.ccProProfileId, idRemoteTw);
  assert.equal(ccTw.ccProAccountEmail, 'tw-demo@example.com');
  assert.equal(ccTw.ccProAccountRegion, 'TW');
  assert.equal(ccTw.h5.remainingPct, 94);
  assert.equal(ccTw.weekly.remainingPct, 59);
  assert.equal(ccTw.ccProAccounts.length, 2);
  assert.equal(ccTw.ccProAccounts[0].available, false, 'auth_error 账号不得把过期数据当健康窗口');
  assert.equal(ccTw.ccProAccounts[0].status, 'unauthorized');
  assert.equal(ccTw.ccProSources.local.ccProProfileId, idLocalAu);
  assert.equal(ccTw.ccProSources.local.weekly.remainingPct, 91);
  assert.equal(ccTw.ccProSources.remote.ccProProfileId, idRemoteTw);

  // 2. 重启从磁盘缓存重建：ccProSources 与 ccProAccounts 无损恢复
  const diskReloaded = createQuotaService({
    endpoint: '',
    cachePath,
    rollupPath,
  });
  const snapDisk = await diskReloaded.getSnapshot({ nowMs: NOW + 10_000 });
  assert.equal(snapDisk.pools['cc-pro'].ccProAccountEmail, 'tw-demo@example.com');
  assert.equal(snapDisk.pools['cc-pro'].ccProAccountRegion, 'TW');
  assert.equal(snapDisk.pools['cc-pro'].ccProAccounts.length, 2);
  assert.equal(snapDisk.pools['cc-pro'].ccProSources.local.ccProProfileId, idLocalAu);
  assert.equal(snapDisk.pools['cc-pro'].ccProSources.remote.ccProProfileId, idRemoteTw);

  // 3. 远端切回 AU（auth_error）后强制刷新：绝不被上次 TW 缓存或本机 AU 覆盖
  activeRemoteMode = 'au';
  const resAu = await quotaSvc.refreshQuotaNow({ nowMs: NOW + 20_000 });
  const ccAu = resAu.snapshot.pools['cc-pro'];
  assert.equal(ccAu.ccProProfileId, idRemoteAu);
  assert.equal(ccAu.ccProAccountEmail, 'au-demo@example.com');
  assert.equal(ccAu.ccProAccountRegion, 'AU');
  assert.equal(ccAu.available, false);
  assert.equal(ccAu.ccProStatus, 'unauthorized');
});

test('orca-host-bridge readOrcaClaudeAccountContext 语义提取远端/本机选中账号、防远端假阴性、兼容秒级时间戳与异步刷新回调', async () => {
  const bridgeSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'orca-host-bridge.js'), 'utf8');
  const idTw = '33333333-3333-4333-8333-333333333333';
  const idAu = '22222222-2222-4222-8222-222222222222';
  const idLocal = '11111111-1111-4111-8111-111111111111';
  const idLocalNext = '44444444-4444-4444-8444-444444444444';

  let mockLocalListResult = {
    accounts: [{ id: idLocal, email: 'local-au@example.com' }],
    activeAccountId: idLocal,
    activeAccountIdsByRuntime: { host: idLocal, wsl: {} },
  };
  const win = {
    document: { querySelector: () => null },
    api: {
      claudeAccounts: {
        list: async () => mockLocalListResult,
      },
    },
  };
  win.__orcaPrismI18n = globalThis.__orcaPrismI18n;
  vm.runInNewContext(bridgeSrc, {
    window: win,
    globalThis: win,
    document: win.document,
    Node: function FakeNode() {},
    Date,
    Math,
    Number,
    String,
    Array,
    Object,
    Promise,
    setTimeout,
    clearTimeout,
  });
  const bridge = win.__orcaPrismHostBridge;
  assert.equal(typeof bridge.readOrcaClaudeAccountContext, 'function');

  const resetSecTs = Math.floor((NOW + 16_000_000) / 1000);
  const resetMsTs = NOW + 120_000_000;

  const makeMockDoc = (activeRemoteId, resolvedKind = 'remote', { sessionResetVal = resetMsTs, weeklyResetVal = resetMsTs } = {}) => {
    const hookResolved = {
      memoizedState: [
        {
          kind: resolvedKind,
          ownerLabel: resolvedKind === 'remote' ? 'remote-host' : 'local',
          rateLimits: {
            claude:
              resolvedKind === 'remote'
                ? {
                    provider: 'claude',
                    status: activeRemoteId === idTw ? 'ok' : activeRemoteId === null ? 'unavailable' : 'error',
                    planType: 'pro',
                    updatedAt: NOW + 5000,
                    session: activeRemoteId === idTw ? { usedPercent: 6, resetsAt: sessionResetVal } : null,
                    weekly: activeRemoteId === idTw ? { usedPercent: 41, resetsAt: weeklyResetVal } : null,
                    error: activeRemoteId === idAu ? 'Claude usage is unavailable.' : null,
                    usageMetadata: {
                      credentialSource: 'SECRET_SHOULD_NEVER_APPEAR',
                      authProvenance: activeRemoteId ? `profile:${activeRemoteId}` : 'system',
                      failureKind: activeRemoteId === idAu ? 'network' : activeRemoteId === null ? 'missing-credentials' : null,
                      readingAccount: { accountId: activeRemoteId },
                    },
                  }
                : {
                    provider: 'claude',
                    status: 'ok',
                    planType: 'pro',
                    updatedAt: NOW + 2000,
                    session: { usedPercent: 0, resetsAt: null },
                    weekly: { usedPercent: 9, resetsAt: NOW + 500_000_000 },
                    usageMetadata: {
                      credentialSource: 'LOCAL_SECRET_SHOULD_NEVER_APPEAR',
                      authProvenance: `profile:${idLocal}`,
                      readingAccount: { accountId: idLocal },
                    },
                  },
          },
        },
        [],
      ],
      next: null,
    };
    const hookRemoteSnap = {
      memoizedState: {
        snapshot: {
          claude: {
            accounts: [
              { id: idTw, email: 'tw-demo@example.com' },
              { id: idAu, email: 'au-demo@example.com' },
            ],
            activeAccountId: activeRemoteId,
            activeAccountIdsByRuntime: { host: activeRemoteId, wsl: {} },
          },
          rateLimits: {
            claude: hookResolved.memoizedState[0].rateLimits.claude,
          },
        },
      },
      next: hookResolved,
    };
    const hookLocalRl = {
      memoizedState: {
        claude: {
          provider: 'claude',
          status: 'ok',
          planType: 'pro',
          updatedAt: NOW + 2000,
          session: { usedPercent: 0, resetsAt: null },
          weekly: { usedPercent: 9, resetsAt: NOW + 500_000_000 },
          usageMetadata: {
            credentialSource: 'LOCAL_SECRET_SHOULD_NEVER_APPEAR',
            authProvenance: `profile:${idLocal}`,
            readingAccount: { accountId: idLocal },
          },
        },
        claudeTarget: { runtime: 'host', wslDistro: null },
      },
      next: hookRemoteSnap,
    };
    const usageBtn = {
      __reactFiber$test: {
        memoizedState: hookLocalRl,
        return: null,
      },
    };
    return {
      querySelector: (sel) => (sel.includes('data-usage-trigger') ? usageBtn : null),
    };
  };

  // 1) 远端选中 TW，同时验证 Unix 秒级与毫秒级 resetsAt 均正确归一化为 ISO 时间
  const ctxTw = bridge.readOrcaClaudeAccountContext(
    makeMockDoc(idTw, 'remote', { sessionResetVal: resetSecTs, weeklyResetVal: resetMsTs }),
    { isRemote: true }
  );
  assert.equal(ctxTw.envScope, 'remote');
  assert.equal(ctxTw.selectedAccountId, idTw);
  assert.equal(ctxTw.selectedEmail, 'tw-demo@example.com');
  assert.equal(ctxTw.isSystemDefault, false);
  assert.equal(ctxTw.orcaNativeUsage.h5.remainingPct, 94);
  assert.equal(ctxTw.orcaNativeUsage.h5.resetAt, new Date(resetSecTs * 1000).toISOString());
  assert.equal(ctxTw.orcaNativeUsage.weekly.remainingPct, 59);
  assert.equal(ctxTw.orcaNativeUsage.weekly.resetAt, new Date(resetMsTs).toISOString());
  assert.doesNotMatch(JSON.stringify(ctxTw), /SECRET_SHOULD_NEVER_APPEAR/);

  // 2) 【关键边界】远端假阴性防护：resolvedSource.kind === 'remote' 且传入 { isRemote: false } 时仍判为 'remote'
  const ctxRemoteGuard = bridge.readOrcaClaudeAccountContext(makeMockDoc(idTw, 'remote'), { isRemote: false });
  assert.equal(ctxRemoteGuard.envScope, 'remote', 'Orca 原生明确为 remote 时不得被 isRemote=false 覆写成 local');
  assert.equal(ctxRemoteGuard.selectedAccountId, idTw);
  assert.equal(ctxRemoteGuard.selectedEmail, 'tw-demo@example.com');

  // 3) 远端切到系统默认
  const ctxSys = bridge.readOrcaClaudeAccountContext(makeMockDoc(null, 'remote'), { isRemote: true });
  assert.equal(ctxSys.envScope, 'remote');
  assert.equal(ctxSys.isSystemDefault, true);
  assert.equal(ctxSys.selectedAccountId, null);
  assert.equal(ctxSys.orcaNativeUsage.isSystemDefault, true);

  // 4) 切回本机会话（resolvedSource.kind === 'local'）与 refreshLocalClaudeAccountsSnapshot 异步回调
  const ctxLocal = bridge.readOrcaClaudeAccountContext(makeMockDoc(idTw, 'local'), { isRemote: false });
  assert.equal(ctxLocal.envScope, 'local');
  assert.equal(ctxLocal.selectedAccountId, idLocal);
  assert.equal(ctxLocal.orcaNativeUsage.weekly.remainingPct, 91);

  mockLocalListResult = {
    accounts: [{ id: idLocalNext, email: 'local-next@example.com' }],
    activeAccountId: idLocalNext,
    activeAccountIdsByRuntime: { host: idLocalNext, wsl: {} },
  };
  let callbackCatalog = null;
  const refreshed = await bridge.refreshLocalClaudeAccountsSnapshot({
    force: true,
    onUpdated: (cat) => {
      callbackCatalog = cat;
    },
  });
  assert.equal(refreshed.activeAccountId, idLocalNext);
  assert.equal(callbackCatalog?.activeAccountId, idLocalNext);
  const ctxLocalAfterSwitch = bridge.readOrcaClaudeAccountContext(makeMockDoc(idTw, 'local'), { isRemote: false });
  assert.equal(ctxLocalAfterSwitch.envScope, 'local');
  assert.equal(ctxLocalAfterSwitch.selectedAccountId, idLocalNext);
  assert.equal(ctxLocalAfterSwitch.selectedEmail, 'local-next@example.com');

  // 5) 运行时页脚优先对齐 CC Pro 的 readAt
  const runtimeSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'orca-runtime.js'), 'utf8');
  assert.match(runtimeSrc, /selectedPool\?\.id === 'cc-pro' && selectedPool\.readAt \? selectedPool\.readAt : d\.quotaFetchedAt/);
});

test('显式代理 Fail-Closed 解析：支持 user-config / local.config / settings.json / env，无配置返回 null', (t) => {
  const dir = makeTempDir(t);
  const userCfg = path.join(dir, 'user-config.state.json');
  const localCfg = path.join(dir, 'local.config.json');
  const settingsPath = path.join(dir, 'settings.json');

  // 1. 全未配置时严格返回 null（绝不触碰系统注册表或回退直连）
  assert.equal(
    resolveExplicitCcProProxy({ userConfigPath: userCfg, localConfigPath: localCfg, claudeHomes: [{ settingsPath }], env: {} }),
    null
  );

  // 2. 支持 socks5h:// / socks5:// / http:// 与脱敏 safeLabel
  const s5 = parseExplicitProxyUrl('socks5h://user:pass@127.0.0.1:1080');
  assert.equal(s5.kind, 'socks5h');
  assert.equal(s5.host, '127.0.0.1');
  assert.equal(s5.port, 1080);
  assert.equal(s5.username, 'user');
  assert.equal(s5.password, 'pass');
  assert.equal(s5.safeLabel, 'socks5h://127.0.0.1:1080');
  assert.doesNotMatch(s5.safeLabel, /user|pass/);

  // 3. 优先级：user-config > local-config > settings.json env > process.env
  fs.writeFileSync(settingsPath, JSON.stringify({ env: { HTTPS_PROXY: 'http://127.0.0.1:7891' } }));
  const fromSettings = resolveExplicitCcProProxy({
    userConfigPath: userCfg,
    localConfigPath: localCfg,
    claudeHomes: [{ profileId: 'p1', settingsPath }],
    env: { HTTPS_PROXY: 'http://127.0.0.1:7899' },
  });
  assert.equal(fromSettings.port, 7891);
  assert.equal(fromSettings.source, 'claude-settings:p1');

  fs.writeFileSync(localCfg, JSON.stringify({ ccProProxyUrl: 'socks5h://127.0.0.1:7892' }));
  const fromLocal = resolveExplicitCcProProxy({
    userConfigPath: userCfg,
    localConfigPath: localCfg,
    claudeHomes: [{ profileId: 'p1', settingsPath }],
    env: {},
  });
  assert.equal(fromLocal.kind, 'socks5h');
  assert.equal(fromLocal.port, 7892);

  fs.writeFileSync(userCfg, JSON.stringify({ ccProProxyUrl: 'http://127.0.0.1:7890' }));
  const fromUser = resolveExplicitCcProProxy({
    userConfigPath: userCfg,
    localConfigPath: localCfg,
    claudeHomes: [{ profileId: 'p1', settingsPath }],
    env: {},
  });
  assert.equal(fromUser.kind, 'http');
  assert.equal(fromUser.port, 7890);
  assert.equal(fromUser.source, 'user-config');
});

test('CC Pro 配额采集器：Fail-Closed 防直连、TTL 缓存、手动刷新、与远程 ccPro 兜底协同', async (t) => {
  const dir = makeTempDir(t);
  const credPath = path.join(dir, '.credentials.json');
  fs.writeFileSync(credPath, JSON.stringify({
    claudeAiOauth: {
      accessToken: 'dummy-oauth-token',
      expiresAt: NOW + 3600_000,
      subscriptionType: 'pro',
    },
  }));

  let requestCount = 0;
  let proxyRef = null;
  let mockStatus = 200;
  let mockUtil5h = 22;

  const ccPro = createCcProQuotaService({
    ttlMs: 300_000,
    discoverHomes: () => [{ homeDir: dir, profileId: 'prof-1', credentialsPath: credPath, settingsPath: '' }],
    resolveProxy: () => proxyRef,
    requestImpl: async ({ headers }) => {
      requestCount += 1;
      assert.equal(headers.Authorization, 'Bearer dummy-oauth-token');
      assert.equal(headers['anthropic-beta'], 'oauth-2025-04-20');
      if (mockStatus === 'throw') throw new Error('ECONNREFUSED');
      return {
        status: mockStatus,
        headers: {},
        bodyText: JSON.stringify({
          five_hour: { utilization: mockUtil5h, resets_at: '2026-12-06T16:00:00Z' },
          seven_day: { utilization: 41.5, resets_at: '2026-12-10T00:00:00Z' },
        }),
      };
    },
  });

  // 1. 无显式代理时严格 Fail-Closed，0 网络请求，返回 proxy_required
  const noProxy = await ccPro.getQuota({ force: false, nowMs: NOW });
  assert.equal(requestCount, 0);
  assert.equal(noProxy.available, false);
  assert.equal(noProxy.ccProStatus, 'proxy_required');

  // 2. 配置显式代理后正常拉取，且 TTL 内重复初始化不重复请求（防风控）
  proxyRef = parseExplicitProxyUrl('http://127.0.0.1:7890');
  const first = await ccPro.getQuota({ force: false, nowMs: NOW + 1000 });
  assert.equal(requestCount, 1);
  assert.equal(first.available, true);
  assert.equal(first.id, 'cc-pro');
  assert.equal(first.tabLabel, 'CC Pro');
  assert.equal(first.h5.remainingPct, 78);
  assert.equal(first.weekly.remainingPct, 58.5);
  assert.equal(first.plan, 'pro');

  const cached = await ccPro.getQuota({ force: false, nowMs: NOW + 60_000 });
  assert.equal(requestCount, 1);
  assert.equal(cached.h5.remainingPct, 78);

  // 3. 用户点击手动刷新 force=true 触发单次更新
  mockUtil5h = 30;
  const refreshed = await ccPro.getQuota({ force: true, nowMs: NOW + 61_000 });
  assert.equal(requestCount, 2);
  assert.equal(refreshed.h5.remainingPct, 70);

  // 4. 代理突然不可达时保留上次可用窗口并附加 unreachable 诊断提示
  mockStatus = 'throw';
  const unreach = await ccPro.getQuota({ force: true, nowMs: NOW + 62_000 });
  assert.equal(unreach.available, true);
  assert.equal(unreach.h5.remainingPct, 70);
  assert.equal(unreach.ccProStatus, 'unreachable');

  // 5. 与 quota-service 协同：远端有官方 cc_pro 兜底，但本机可采时本机优先，且忽略旧/空 magpie:claude
  mockStatus = 200;
  const quotaSvc = createQuotaService({
    endpoint: 'http://198.51.100.10:18445/api/telemetry',
    cachePath: path.join(dir, 'qcache.json'),
    rollupPath: path.join(dir, 'rollup.json'),
    ccProService: ccPro,
    fetchImpl: async () => Response.json({
      quota_fetched_at: '2026-12-06T12:00:00Z',
      quotas: {
        agy: { groups: {} },
        codex: { windows: [] },
        cc_pro: {
          available: true,
          h5: { remaining_pct: 55, resets_at: '2026-12-06T16:00:00Z' },
          weekly: { remaining_pct: 40, resets_at: '2026-12-10T00:00:00Z' },
        },
        magpie_providers: [
          { id: 'claude', kind: 'subscription', read_deferred: true, available: false, windows: [] },
          { id: 'hapi', kind: 'balance', available: true, balance_display: '$80.00' },
        ],
      },
    }),
  });
  const snap = await quotaSvc.getSnapshot({ nowMs: NOW + 63_000 });
  assert.equal(snap.pools['magpie:claude'], undefined, '旧/空 magpie:claude 不得出现或阻塞 CC Pro');
  assert.equal(snap.pools['cc-pro'].available, true);
  assert.equal(snap.pools['cc-pro'].ccProSource, 'local-oauth');
  assert.equal(snap.pools['cc-pro'].h5.remainingPct, 70);

  // 若本机无代理（proxy_required），则优雅兜底使用远端官方 cc_pro
  proxyRef = null;
  const ccProNoProxy = createCcProQuotaService({
    discoverHomes: () => [{ homeDir: dir, profileId: 'prof-1', credentialsPath: credPath, settingsPath: '' }],
    resolveProxy: () => null,
  });
  const quotaRemoteFallback = createQuotaService({
    endpoint: 'http://198.51.100.10:18445/api/telemetry',
    cachePath: path.join(dir, 'qcache2.json'),
    rollupPath: path.join(dir, 'rollup.json'),
    ccProService: ccProNoProxy,
    fetchImpl: async () => Response.json({
      quotas: {
        agy: { groups: {} },
        codex: { windows: [] },
        cc_pro: {
          available: true,
          h5: { remaining_pct: 55, resets_at: '2026-12-06T16:00:00Z' },
          weekly: { remaining_pct: 40, resets_at: '2026-12-10T00:00:00Z' },
        },
      },
    }),
  });
  const snapFallback = await quotaRemoteFallback.getSnapshot({ nowMs: NOW + 64_000 });
  assert.equal(snapFallback.pools['cc-pro'].available, true);
  assert.equal(snapFallback.pools['cc-pro'].ccProSource, 'remote-cc-pro');
  assert.equal(snapFallback.pools['cc-pro'].h5.remainingPct, 55);
});

test('本地 HTTP CONNECT 与 SOCKS5h 代理隧道握手验证（ATYP=0x03 远端域名解析，零本地 DNS 泄漏）', async (t) => {
  // 1) Mock HTTP CONNECT 代理：验证发送 CONNECT api.anthropic.com:443
  let connectTarget = '';
  const httpProxy = http.createServer();
  httpProxy.on('connect', (req, clientSocket) => {
    connectTarget = req.url || '';
    clientSocket.write('HTTP/1.1 502 Bad Gateway\r\n\r\n');
    clientSocket.destroy();
  });
  await new Promise((resolve) => httpProxy.listen(0, '127.0.0.1', resolve));
  t.after(() => httpProxy.close());
  const httpPort = httpProxy.address().port;

  await assert.rejects(
    () => fetchHttpsJsonViaExplicitProxy({
      proxy: parseExplicitProxyUrl(`http://127.0.0.1:${httpPort}`),
      timeoutMs: 2000,
    }),
    /CONNECT HTTP 502/
  );
  assert.equal(connectTarget, 'api.anthropic.com:443');

  // 2) Mock SOCKS5h 代理：验证发送 ATYP=0x03 域名 api.anthropic.com:443
  let socksHost = '';
  let socksPort = 0;
  const socksServer = net.createServer((sock) => {
    let stage = 0;
    let buf = Buffer.alloc(0);
    sock.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (stage === 0 && buf.length >= 3) {
        assert.equal(buf[0], 0x05);
        buf = buf.subarray(2 + buf[1]);
        stage = 1;
        sock.write(Buffer.from([0x05, 0x00]));
      }
      if (stage === 1 && buf.length >= 5) {
        assert.equal(buf[0], 0x05);
        assert.equal(buf[1], 0x01); // CONNECT
        assert.equal(buf[3], 0x03); // DOMAINNAME (socks5h)
        const len = buf[4];
        if (buf.length >= 5 + len + 2) {
          socksHost = buf.subarray(5, 5 + len).toString('utf8');
          socksPort = buf.readUInt16BE(5 + len);
          // 返回拒绝码 0x05 终止后续 TLS，已验证完整 SOCKS5h 握手
          sock.end(Buffer.from([0x05, 0x05, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
        }
      }
    });
  });
  await new Promise((resolve) => socksServer.listen(0, '127.0.0.1', resolve));
  t.after(() => socksServer.close());
  const sPort = socksServer.address().port;

  await assert.rejects(
    () => fetchHttpsJsonViaExplicitProxy({
      proxy: parseExplicitProxyUrl(`socks5h://127.0.0.1:${sPort}`),
      timeoutMs: 2000,
    }),
    /SOCKS5 CONNECT 失败/
  );
  assert.equal(socksHost, 'api.anthropic.com');
  assert.equal(socksPort, 443);
});

test('user-config.state.json 无损保留 ccProProxyUrl 且注入渲染进程时自动剥离', (t) => {
  const dir = makeTempDir(t);
  const templatePath = path.join(dir, 'config.json');
  const userConfigPath = path.join(dir, 'user-config.state.json');
  fs.writeFileSync(templatePath, JSON.stringify({ enabled: true }), 'utf8');
  fs.writeFileSync(userConfigPath, JSON.stringify({ ccProProxyUrl: 'socks5h://127.0.0.1:7890', mascot: 'r:c1,w1' }), 'utf8');

  // 保存面板开关不得抹掉 ccProProxyUrl
  const saved = saveConfig({ prismRim: false }, templatePath, userConfigPath);
  assert.equal(saved.ccProProxyUrl, 'socks5h://127.0.0.1:7890');
  assert.equal(readConfig(templatePath, userConfigPath).ccProProxyUrl, 'socks5h://127.0.0.1:7890');

  // 注入包必须剥离 ccProProxyUrl，绝不暴露给浏览器窗口
  fs.mkdirSync(path.join(dir, 'src'));
  fs.writeFileSync(path.join(dir, 'src', 'bundle-manifest.json'), JSON.stringify({ css: [], scripts: ['src/a.js'] }));
  fs.writeFileSync(path.join(dir, 'src', 'a.js'), 'window.__orcaPrismVersion = "test";');
  const win = {};
  vm.runInNewContext(buildInjectionBundle({ rootDir: dir }), { window: win });
  assert.equal('ccProProxyUrl' in win.__orcaPrismInitialConfig, false);
  assert.equal(win.__orcaPrismInitialConfig.prismRim, false);
});

test('cdp-e2e-verify 敏感字段守卫：仅放行合法 CC Pro 账号展示邮箱，严格拦截其余 email/user 及全部凭据字段', () => {
  const validSnap = {
    version: 2,
    pools: {
      gemini: { id: 'gemini', kind: 'window', available: true, h5: { remainingPct: 90, usedPct: 10 } },
      'cc-pro': {
        id: 'cc-pro',
        kind: 'window',
        available: true,
        ccProAccountEmail: 'tw-demo@example.com',
        ccProAccounts: [
          { profileId: 'p-au', email: 'au-demo@example.com', region: 'AU', active: false, available: false, status: 'unauthorized' },
          { profileId: 'p-tw', email: 'tw-demo@example.com', region: 'TW', active: true, available: true, status: 'ok' },
        ],
        ccProSources: {
          remote: {
            id: 'cc-pro',
            ccProAccountEmail: 'tw-demo@example.com',
            ccProAccounts: [{ profileId: 'p-tw', email: 'tw-demo@example.com', region: 'TW', active: true }],
          },
          local: {
            id: 'cc-pro',
            ccProAccountEmail: 'local-demo@example.com',
            ccProAccounts: [{ profileId: 'p-local', email: null, region: null, active: true }],
          },
        },
      },
    },
    usage: { cacheHitPct: 88.5, todayTokens: 12000 },
  };
  // 合法 CC Pro 多账号展示邮箱（含 ccProSources.remote/local）应顺利通过且不篡改原对象
  assert.doesNotThrow(() => assertSnapshotNoSensitiveFields(validSnap));
  assert.equal(validSnap.pools['cc-pro'].ccProAccounts[0].email, 'au-demo@example.com');
  assert.equal(validSnap.pools['cc-pro'].ccProSources.remote.ccProAccounts[0].email, 'tw-demo@example.com');

  // 非白名单路径的 email/user 以及任意位置的 token/cookie/oauthToken/secret 必须继续被严格拦截
  const badCases = [
    { ...structuredClone(validSnap), email: 'leak@example.com' },
    (() => { const s = structuredClone(validSnap); s.pools.gemini.email = 'leak@example.com'; return s; })(),
    (() => { const s = structuredClone(validSnap); s.pools['cc-pro'].ccProAccounts[0].user = 'alice'; return s; })(),
    (() => { const s = structuredClone(validSnap); s.pools['cc-pro'].ccProAccounts[0].token = 'abc'; return s; })(),
    (() => { const s = structuredClone(validSnap); s.pools['cc-pro'].ccProSources.remote.ccProAccounts[0].oauthToken = 'xyz'; return s; })(),
    (() => { const s = structuredClone(validSnap); s.usage.cookie = 'sid=1'; return s; })(),
    (() => { const s = structuredClone(validSnap); s.usage.secret = 'top-secret'; return s; })(),
    (() => { const s = structuredClone(validSnap); s.pools['cc-pro'].ccProAccounts[0].email = 'Bearer ' + 'synthetic-jwt'; return s; })(),
    (() => { const s = structuredClone(validSnap); s.pools['cc-pro'].ccProAccounts[0].email = 'sk-' + 'ant-synthetic'; return s; })(),
  ];
  for (const bad of badCases) {
    assert.throws(() => assertSnapshotNoSensitiveFields(bad), '非法敏感字段未被守卫拦截: ' + JSON.stringify(bad));
  }
});

test('开源脱敏静态红线检查：orca-obsidian-prism 全部 Git 跟踪文件零私有 IP、真实密钥与个人敏感信息', () => {
  const tracked = execFileSync('git', ['ls-files', '--', 'orca-obsidian-prism'], {
    cwd: path.resolve(ROOT_DIR, '..'),
    encoding: 'utf8',
    windowsHide: true,
  })
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);

  assert.ok(tracked.length > 10);
  const forbiddenPatterns = [
    // Tailscale CGNAT / 私网 IPv4（允许文档/测试示例 RFC 5737 198.51.100.x 与 127.0.0.1）
    /\b100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}\b/,
    /\b192\.168\.\d{1,3}\.\d{1,3}\b/,
    /\b10\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/,
    // 真实 API Token / JWT / OAuth 密钥前缀
    /\bsk-ant-[A-Za-z0-9_-]{12,}/,
    /\bsk-[A-Za-z0-9]{24,}/,
    /\bya29\.[A-Za-z0-9._-]{16,}/,
    /\bghp_[A-Za-z0-9]{20,}/,
  ];

  const repoRoot = path.resolve(ROOT_DIR, '..');
  for (const rel of tracked) {
    const abs = path.join(repoRoot, rel);
    if (!fs.existsSync(abs) || fs.statSync(abs).isDirectory()) continue;
    if (/\.(?:png|jpg|jpeg|webp|ico|woff2?)$/i.test(rel)) continue;
    const text = fs.readFileSync(abs, 'utf8');
    for (const re of forbiddenPatterns) {
      assert.equal(re.test(text), false, `发现疑似未脱敏敏感模式 (${re}) 于 ${rel}`);
    }
  }
});
