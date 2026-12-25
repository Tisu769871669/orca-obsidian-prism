import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CLOUD_HEALTH_URL,
  DEFAULT_CLOUD_LABEL,
  EXTERNAL_PROBE_URL,
  createConnectivityService,
  evaluateConnectivity,
  parseProxyAddress,
} from '../src/connectivity-service.mjs';
import { triggerConnectivityCheck } from '../src/daemon.mjs';

const TEST_CLOUD_HEALTH_URL = 'http://198.51.100.10:18445/health';

test('四态判定：全绿低延迟为已连接，高延迟与单侧异常为波动中', () => {
  const online = evaluateConnectivity({
    daemonOnline: true,
    navigatorOnline: true,
    cloud: { ok: true, status: 200, latencyMs: 38, error: null },
    external: { ok: true, status: 204, latencyMs: 185, error: null, via: 'direct' },
  });
  assert.equal(online.status, 'online');
  assert.equal(online.label, '已连接');
  assert.match(online.tooltip, /云端遥测：正常 38ms/);
  assert.match(online.tooltip, /外网代理：正常 185ms/);
  assert.match(online.tooltip, /本机守护：在线/);

  const slowCloud = evaluateConnectivity({
    cloud: { ok: true, status: 200, latencyMs: 1250, error: null },
    external: { ok: true, status: 204, latencyMs: 110, error: null, via: 'direct' },
    cloudLabel: '自定义云节点',
  });
  assert.equal(slowCloud.status, 'degraded');
  assert.equal(slowCloud.label, '波动中');
  assert.match(slowCloud.tooltip, /自定义云节点：偏慢 1250ms/);

  const slowExt = evaluateConnectivity({
    cloud: { ok: true, status: 200, latencyMs: 42, error: null },
    external: { ok: true, status: 204, latencyMs: 1200, error: null, via: 'proxy' },
  });
  assert.equal(slowExt.status, 'degraded');
  assert.equal(slowExt.label, '波动中');

  const cloudOnly = evaluateConnectivity({
    cloud: { ok: true, status: 200, latencyMs: 55, error: null },
    external: { ok: false, status: null, latencyMs: 4000, error: '超时', via: 'proxy' },
  });
  assert.equal(cloudOnly.status, 'degraded');
  assert.equal(cloudOnly.label, '波动中');
  assert.match(cloudOnly.tooltip, /外网代理：异常（超时）/);

  const extOnly = evaluateConnectivity({
    cloud: { ok: false, status: null, latencyMs: 3000, error: '拒绝连接' },
    external: { ok: true, status: 204, latencyMs: 95, error: null, via: 'direct' },
  });
  assert.equal(extOnly.status, 'degraded');
  assert.equal(extOnly.label, '波动中');
  assert.match(extOnly.tooltip, /云端遥测：异常（拒绝连接）/);
});

test('四态判定：双断、系统离线或本机守护失联均为已断连', () => {
  const bothDown = evaluateConnectivity({
    cloud: { ok: false, status: null, latencyMs: 3000, error: '超时' },
    external: { ok: false, status: null, latencyMs: 4000, error: '超时', via: 'direct' },
  });
  assert.equal(bothDown.status, 'offline');
  assert.equal(bothDown.label, '已断连');

  const daemonOff = evaluateConnectivity({
    daemonOnline: false,
    cloud: { ok: true, status: 200, latencyMs: 30, error: null },
    external: { ok: true, status: 204, latencyMs: 80, error: null, via: 'direct' },
  });
  assert.equal(daemonOff.status, 'offline');
  assert.equal(daemonOff.label, '已断连');
  assert.match(daemonOff.tooltip, /本机守护：离线/);

  const sysOff = evaluateConnectivity({
    navigatorOnline: false,
    daemonOnline: true,
  });
  assert.equal(sysOff.status, 'offline');
  assert.equal(sysOff.label, '已断连');
  assert.match(sysOff.tooltip, /系统离线/);
});

test('代理地址解析兼容裸地址、URL 与 Windows 多协议注册表串', () => {
  assert.deepEqual(parseProxyAddress('127.0.0.1:7890'), { host: '127.0.0.1', port: 7890 });
  assert.deepEqual(parseProxyAddress('http://127.0.0.1:7890/'), { host: '127.0.0.1', port: 7890 });
  assert.deepEqual(parseProxyAddress('http=127.0.0.1:7890;https=127.0.0.1:7891'), { host: '127.0.0.1', port: 7891 });
  assert.equal(parseProxyAddress('socks5://127.0.0.1:1080'), null);
  assert.equal(parseProxyAddress(''), null);
});

test('开源默认未配置私有云端地址时仅探测外网与本机守护，不发私有地址请求', async () => {
  assert.equal(CLOUD_HEALTH_URL, '');
  assert.equal(DEFAULT_CLOUD_LABEL, '云端遥测');
  const urls = [];
  const service = createConnectivityService({
    fetchImpl: async (url) => {
      urls.push(String(url));
      return new Response(null, { status: 204 });
    },
    resolveProxyImpl: () => null,
  });
  const res = await service.checkNow();
  assert.equal(res.status, 'online');
  assert.equal(res.cloud.skipped, true);
  assert.deepEqual(urls, [EXTERNAL_PROBE_URL]);
  assert.match(res.tooltip, /云端遥测：未配置/);
});

test('single-flight 单飞去重：并发多次探测仅发出一组 /health 与 generate_204 请求且零额度请求', async () => {
  const urls = [];
  let release;
  const gate = new Promise((r) => { release = r; });
  const service = createConnectivityService({
    cloudUrl: TEST_CLOUD_HEALTH_URL,
    fetchImpl: async (url) => {
      urls.push(String(url));
      await gate;
      return new Response(null, { status: String(url).includes('generate_204') ? 204 : 200 });
    },
    resolveProxyImpl: () => null,
  });

  const p1 = service.checkNow();
  const p2 = service.checkNow();
  assert.equal(p1, p2, '并发探测必须共享同一 Promise');
  release();
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(r1, r2);
  assert.equal(r1.status, 'online');
  assert.equal(urls.length, 2);
  assert.ok(urls.includes(TEST_CLOUD_HEALTH_URL));
  assert.ok(urls.includes(EXTERNAL_PROBE_URL));
  assert.ok(urls.every((u) => !u.includes('/api/telemetry')), '连接探测绝不能调用额度接口');
});

test('外网直连失败时自动回退系统 HTTP 代理探测，避免纯系统代理模式误报断连', async () => {
  let proxyCalledWith = null;
  const service = createConnectivityService({
    cloudUrl: TEST_CLOUD_HEALTH_URL,
    fetchImpl: async (url) => {
      if (String(url).includes('generate_204')) throw new Error('ECONNRESET');
      return new Response('{"ok":true}', { status: 200 });
    },
    resolveProxyImpl: () => ({ host: '127.0.0.1', port: 7890 }),
    probeViaProxyImpl: async (proxy, targetUrl) => {
      proxyCalledWith = { proxy, targetUrl };
      return { ok: true, status: 204, latencyMs: 88, error: null };
    },
  });

  const res = await service.checkNow();
  assert.equal(res.status, 'online');
  assert.equal(res.external.ok, true);
  assert.equal(res.external.via, 'proxy');
  assert.equal(res.external.latencyMs, 88);
  assert.deepEqual(proxyCalledWith, { proxy: { host: '127.0.0.1', port: 7890 }, targetUrl: EXTERNAL_PROBE_URL });
});

test('守护进程连接探测通道支持单飞去重并广播检测态与结果', async () => {
  let calls = 0;
  const service = createConnectivityService({
    cloudUrl: TEST_CLOUD_HEALTH_URL,
    fetchImpl: async (url) => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 10));
      return new Response(null, { status: String(url).includes('generate_204') ? 204 : 200 });
    },
    resolveProxyImpl: () => null,
  });
  const exprs = [];
  const fakeSessions = new Map([['p1', {
    client: {
      async send(method, params) {
        if (method === 'Runtime.evaluate') exprs.push(params.expression);
        return { result: { value: true } };
      },
    },
  }]]);

  const [a, b] = await Promise.all([
    triggerConnectivityCheck({ service, sessions: fakeSessions }),
    triggerConnectivityCheck({ service, sessions: fakeSessions }),
  ]);
  assert.equal(calls, 2, '并发触发应单飞只发出 1 组（2 次）轻量探测');
  assert.equal(a.status, 'online');
  assert.equal(b.status, 'online');
  assert.ok(exprs.some((e) => e.includes('__orcaPrismConnectivityState') && e.includes('"checking":true')));
  assert.ok(exprs.some((e) => e.includes('__orcaPrismConnectivityState') && e.includes('"status":"online"')));
});
