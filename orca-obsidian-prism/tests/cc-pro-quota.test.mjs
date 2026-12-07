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
    endpoint: 'http://198.51.100.10:18080/api/telemetry',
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
    endpoint: 'http://198.51.100.10:18080/api/telemetry',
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
