import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';
import * as cdp from '../src/cdp-client.mjs';
import * as daemon from '../src/daemon.mjs';
import '../src/i18n.js';
import '../src/quota-pool-router.js';

const target = (url) => ({ type: 'page', id: 'p', title: 'Orca private title', url, webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/p' });
test('主窗口、Space 和 popout 只接受桌面入口或本机开发入口', () => {
  for (const entry of ['index.html', 'space.html', 'popout.html']) {
    for (const base of ['file:///C:/Program%20Files/Orca/resources/app.asar/out/renderer/', 'file:///opt/Orca/out/renderer/',
      'http://127.0.0.1:5173/', 'http://localhost:5174/', 'http://[::1]:5173/']) {
      assert.ok(cdp.isEligibleOrcaPage(target(base + entry + '?x=1#chat')), base + entry);
    }
  }
  assert.ok(cdp.isEligibleOrcaPage(target('http://localhost:5173/')));
  for (const url of ['https://example.invalid/index.html', 'file:///tmp/index.html', 'file://other/share/out/renderer/index.html',
    'http://localhost.example.invalid:5173/', 'https://example.invalid/?next=space.html', 'file:///opt/out/renderer/pet-window.html',
    'http://127.0.0.1:5173/docs/index.html', 'http://x@localhost:5173/', 'file:///tmp/out/renderer/index.html.bak',
    'file:///tmp/renderer/index.html', 'about:blank', 'devtools://devtools/index.html']) {
    assert.equal(cdp.isEligibleOrcaPage(target(url)), false, url);
  }
  assert.equal(cdp.isEligibleOrcaPage({ ...target('http://localhost:5173/'), type: 'iframe' }), false);
});

test('拒绝日志只含协议和文件名，重复检查同一目标只记一次', () => {
  const lines = [], note = cdp.createRejectionReporter((line) => lines.push(line));
  const page = target('https://example.invalid/private/index.html?private#private');
  note(page); note(page);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /https:.*index\.html/);
  assert.doesNotMatch(lines[0], /private|example|title/);
});

test('同一目标导航离开或开发页没有 Orca 预加载 API 时不执行推送', () => {
  const page = target('http://localhost:5173/');
  const expression = cdp.guardRendererScript(page, 'window.received = true');
  const window = {};
  const run = (url) => vm.runInNewContext(expression, { window, location: new URL(url) });
  assert.throws(() => run(page.url));
  assert.throws(() => vm.runInNewContext(expression, {
    window, location: new URL(page.url), document: { readyState: 'loading' },
  }), /PRISM_RENDERER_LOADING/);
  window.api = { runtime: { subscribe() {} } };
  assert.throws(() => run('http://localhost:5174/'));
  assert.throws(() => run('http://other@localhost:5173/'));
  assert.throws(() => run('https://example.invalid/index.html'));
  assert.equal(window.received, undefined);
  run(page.url + '?mode=dev#workspace');
  assert.equal(window.received, true);
  const file = target('file:///C:/Program%20Files/Orca/resources/app.asar/out/renderer/space.html?space=1');
  assert.equal(vm.runInNewContext(cdp.guardRendererScript(file, 'true'), {
    window, location: new URL(file.url + '#tab'),
  }), true);
});

test('安装版入口只凭网址放行：Orca 以后改了接口名，外观也不会整个消失', () => {
  const run = (url, at = url) => vm.runInNewContext(cdp.guardRendererScript(target(url), 'true'), { window: {}, location: new URL(at) });
  const packaged = 'file:///C:/Program%20Files/Orca/resources/app.asar/out/renderer/index.html';
  assert.equal(run(packaged), true);
  assert.equal(run('file:///Applications/Orca.app/Contents/Resources/app.asar/out/renderer/popout.html'), true);
  assert.throws(() => run(packaged, 'file:///tmp/index.html'));
  assert.throws(() => run('file:///opt/Orca/out/renderer/index.html'));
  assert.throws(() => run('http://127.0.0.1:5173/app.asar/out/renderer/index.html'));
});

const account = { profileId: 'fixture-id', email: 'demo@example.invalid', active: true, available: true, h5: { remainingPct: 42 } };
const pool = { id: 'cc-pro', ccProProfileId: account.profileId, ccProAccountEmail: account.email, ccProAccounts: [account] };
const snapshot = { pools: { 'cc-pro': { ...pool, ccProSources: { remote: pool, local: pool } } } };
const privateValues = /fixture-id|demo@example|ccProAccountEmail|ccProProfileId|"email"|"profileId"/i;

test('初次注入和刷新都只发账号代号，原始快照不动，代号仍可区分账号', async () => {
  const window = {};
  const expression = daemon.buildInjectionBundle({
    config: { enabled: true, ccProProxy: 'fixture-id', email: account.email },
    telemetry: snapshot, bundle: { css: '', scripts: [] },
  });
  assert.doesNotMatch(expression, privateValues);
  vm.runInNewContext(expression, { window });
  const safe = window.__orcaPrismInitialTelemetry.pools['cc-pro'];
  const remote = safe.ccProSources.remote;
  assert.ok(remote.profileCode && remote.mailCode);
  assert.equal(remote.profileCode, remote.ccProAccounts[0].profileCode);
  assert.equal(safe.mailCode, remote.ccProAccounts[0].mailCode);
  assert.equal(pool.ccProAccounts[0].email, account.email);
  const expressions = [];
  const sessions = new Map([['p', { client: { send: async (_, params) => { expressions.push(params.expression); return {}; } } }]]);
  await daemon.triggerCloudSessionsSync({ sessions, service: { refreshCachedSnapshot: async () => ({ snapshot }) } });
  assert.equal(expressions.length, 1);
  assert.doesNotMatch(expressions[0], privateValues);
  assert.ok(expressions[0].includes(remote.profileCode));
  const router = globalThis.__orcaPrismPoolRouter;
  const ctx = { envScope: 'remote', selectedAccountId: 'FIXTURE-ID', selectedEmail: 'DEMO@example.invalid' };
  const resolve = (context) => router.resolveCodedPool(safe, context, () => {});
  assert.equal(resolve(ctx).available, false);
  await new Promise((done) => router.resolveCodedPool(safe, ctx, done));
  assert.equal(resolve(ctx).h5.remainingPct, 42);
  assert.match(router.formatCcProAccountBadge(resolve(ctx)).text, /^账号 [a-f0-9]{8}$/);
  const other = { ...ctx, selectedAccountId: 'other', selectedEmail: null };
  assert.equal(resolve(other).available, false);
  await new Promise((done) => router.resolveCodedPool(safe, other, done));
  assert.equal(resolve(other).available, false);
  const native = { ...ctx, envScope: 'local', orcaNativeUsage: {
    scope: 'local', status: 'ok', accountId: 'fixture-id', email: account.email, h5: { remainingPct: 77 },
  } };
  await new Promise((done) => router.resolveCodedPool(safe, native, done));
  assert.equal(resolve(native).h5.remainingPct, 77);
  assert.doesNotMatch(JSON.stringify(resolve(native)), /fixture-id|demo@example/);
});
