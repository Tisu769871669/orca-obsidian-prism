import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { test } from 'node:test';
import * as daemon from '../src/daemon.mjs';

function fixture(t) {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-settings-'));
  t.after(() => fs.rmSync(rootDir, { recursive: true, force: true }));
  const template = path.join(rootDir, 'config.json');
  const user = path.join(rootDir, 'user-config.state.json');
  fs.writeFileSync(template, '{"enabled":true,"look":"horizon"}');
  const load = () => daemon.readConfig(template, user);
  const save = (patch) => daemon.saveConfig(patch, template, user);
  const inject = () => {
    const window = {};
    vm.runInNewContext(daemon.buildInjectionBundle({ rootDir, bundle: { css: '', scripts: [] } }), { window });
    return window;
  };
  return { template, user, load, save, inject };
}

test('旧设置支持 BOM，局部保存不把模板默认值写入已有文件', (t) => {
  const { user, load, save } = fixture(t);
  for (const encoding of ['utf8', 'utf16le']) {
    fs.writeFileSync(user, '\uFEFF{"look":"classic","extra":{"a":1}}', encoding);
    assert.equal(load().look, 'classic');
    assert.ok(save({ smoothCaret: false }));
    assert.deepEqual(JSON.parse(fs.readFileSync(user, 'utf8')), { look: 'classic', extra: { a: 1 }, smoothCaret: false });
  }
});

test('缺损、非对象或无效编码的设置保留原字节，并让面板知道不能写', (t) => {
  const { user, save, inject } = fixture(t);
  for (const bad of ['', '{', 'null', '[]', '"hello"', Buffer.from([123,34,97,34,58,34,255,34,125])]) {
    fs.writeFileSync(user, bad);
    const before = fs.readFileSync(user);
    assert.equal(save({ enabled: false }), null);
    assert.deepEqual(fs.readFileSync(user), before);
    assert.equal(inject().__orcaPrismConfigReadError, true);
  }
  fs.writeFileSync(user, '{}');
  assert.equal(inject().__orcaPrismConfigReadError, false);
  assert.ok(save({ enabled: false }));
});

const runtime = fs.readFileSync(new URL('../src/orca-runtime.js', import.meta.url), 'utf8');
function settingsPage(initial, storage = new Map()) {
  const messages = [];
  const G = {
    __orcaPrismInitialConfig: initial,
    __orcaPrismSaveConfig: (text) => messages.push(JSON.parse(text)),
    __orcaPrismSavePatch: (text) => messages.push(JSON.parse(text)),
  };
  const store = {
    getItem: (k) => storage.get(k), setItem: (k, v) => storage.set(k, v), removeItem: (k) => storage.delete(k),
  };
  const setup = runtime.slice(runtime.indexOf('const DEFAULT_CONFIG ='), runtime.indexOf('let telemetryPayload ='));
  const persist = runtime.slice(runtime.indexOf('function flushPendingConfig()'), runtime.indexOf('function syncControlPanelInputs()'));
  const status = {};
  const page = new Function('G', 'localStorage', 'sessionStorage', 'status', `
    let destroyed = false;
    const ctrlPanelEl = { querySelector: () => status }, html = { getAttribute: () => 'zh' }, tr = (s) => s;
    const I18N = { language: 'zh', resolveLanguage: () => 'zh' };
    ${setup}
    ${persist}
    return { change(patch) { Object.assign(config, patch); persistConfig(); }, config, flushPendingConfig };
  `)(G, store, store, status);
  return { ...page, G, messages, status };
}

test('两扇窗口只发自己改过的字段，包括遥测栏联动开关', (t) => {
  const { user, load, save } = fixture(t);
  fs.writeFileSync(user, '{"look":"classic","extra":{"keep":1}}');
  const a = settingsPage(load()), b = settingsPage(load());
  a.change({ look: 'horizon' });
  b.change({ telemetryBar: false, modelBadge: false });
  assert.deepEqual(a.messages[0].patch, { look: 'horizon' });
  assert.deepEqual(b.messages[0].patch, { telemetryBar: false, modelBadge: false });
  save(a.messages[0].patch);
  save(b.messages[0].patch);
  assert.equal(load().look, 'horizon');
  assert.deepEqual(load().extra, { keep: 1 });
});

test('升级时旧页面发来的全量设置按该窗口的上次状态求差', (t) => {
  const { template, user, load, save } = fixture(t);
  const old = load();
  const session = { legacyConfig: { ...old } };
  save({ look: 'classic', accentTone: 'amber' });
  old.effortSlider = false;
  daemon.saveLegacyConfig(session, old, template, user);
  assert.equal(load().look, 'classic');
  assert.equal(load().effortSlider, false);
  save({ effortSlider: true });
  old.enabled = false;
  daemon.saveLegacyConfig(session, old, template, user);
  assert.equal(load().effortSlider, true);
  assert.equal(load().accentTone, 'amber');
  assert.equal(load().enabled, false);
  daemon.saveLegacyConfig({}, old, template, user);
  assert.equal(load().effortSlider, true);
});

test('调用成功不代表写入成功，重载、重连、迟到确认都不能吞掉修改', () => {
  const store = new Map(), initial = { look: 'classic' };
  const a = settingsPage(initial, store);
  a.change({ look: 'horizon' });
  const first = a.messages[0];
  assert.equal(store.size, 1);
  a.G.__orcaPrismConfigAck(first.id, 'read');
  assert.match(a.status.textContent, /保留原文件/);
  assert.equal(store.size, 1);
  const b = settingsPage(initial, store);
  assert.equal(b.config.look, 'horizon');
  delete b.G.__orcaPrismSavePatch;
  b.flushPendingConfig();
  b.change({ motionLevel: 'off' });
  b.G.__orcaPrismSavePatch = (json) => b.messages.push(JSON.parse(json));
  b.flushPendingConfig();
  assert.deepEqual(b.messages[0], first);
  b.G.__orcaPrismConfigAck(first.id, null);
  const second = b.messages.at(-1);
  assert.notEqual(first.id, second.id);
  assert.deepEqual(second.patch, { motionLevel: 'off' });
  b.G.__orcaPrismConfigAck(first.id, null);
  assert.equal(store.size, 1);
  b.G.__orcaPrismConfigAck(second.id, null);
  assert.equal(store.size, 0);
  assert.equal(b.status.hidden, true);
});

test('守护进程只确认真正写好的请求，确认丢失重发也不覆盖其他窗口的新值', (t) => {
  const { template, user, save, load } = fixture(t);
  const request = { id: 'fixture-ack', patch: { look: 'classic' } };
  const send = () => daemon.savePagePatch(request, template, user);
  fs.writeFileSync(user, '{');
  assert.equal(send(), 'read');
  fs.writeFileSync(user, '{}');
  fs.mkdirSync(user + '.' + process.pid + '.tmp');
  assert.equal(send(), 'write');
  fs.rmdirSync(user + '.' + process.pid + '.tmp');
  assert.equal(send(), null);
  assert.equal(load().look, 'classic');
  save({ look: 'horizon' });
  assert.equal(send(), null);
  assert.equal(load().look, 'horizon');
});
