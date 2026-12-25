import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildInjectionBundle, DEFAULT_CONFIG, readConfig, saveConfig } from '../src/daemon.mjs';

const read = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const RUNTIME = read('src/orca-runtime.js');
const resolveLook = new Function('return ' + RUNTIME.match(/const resolveLook = (.*);/)[1])();

globalThis.document ??= {};
await import('../src/quota-pool-router.js');
await import('../src/telemetry-view-model.js');
await import('../src/horizon-paint.js');
await import('../src/horizon-panels.js');
const router = globalThis.__orcaPrismPoolRouter;
const view = globalThis.__orcaPrismTelemetryView;
const { quotaModel } = globalThis.__orcaPrismHorizonPanels;

test('外观没存过就是晨线，只有明确选了经典才是经典', () => {
  for (const cfg of [undefined, null, {}, { look: undefined }, { look: '' }, { look: 'horizon' }, { look: '乱写的' }]) assert.equal(resolveLook(cfg), 'horizon');
  assert.equal(resolveLook({ look: 'classic' }), 'classic');
});

test('默认值不写回设置；选过之后原样保留，其他设置一个不动', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-look-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const template = path.join(dir, 'config.json'), user = path.join(dir, 'user-config.state.json');
  fs.writeFileSync(template, JSON.stringify(DEFAULT_CONFIG));
  const owner = { surfacePreset: 'titanium-dark', accentTone: 'amber', convAura: true, convRipple: true, prismRim: true, mascot: 'r:c1,k1', auraStyle: 'vivid', 私有: { a: 1 } };
  fs.writeFileSync(user, JSON.stringify(owner));
  assert.ok(!('look' in DEFAULT_CONFIG), '默认配置里不能有 look，否则会随任何一次保存写进用户的设置');
  assert.ok(!('look' in readConfig(template, user)));
  assert.ok(!('look' in saveConfig({ ...readConfig(template, user), glassSurface: false }, template, user)), '改别的设置时不能顺手写入 look');
  const before = JSON.parse(fs.readFileSync(user, 'utf8'));
  saveConfig({ look: 'classic' }, template, user);
  assert.deepEqual(JSON.parse(fs.readFileSync(user, 'utf8')), { ...before, look: 'classic' });
  for (const [k, v] of Object.entries(owner)) assert.deepEqual(readConfig(template, user)[k], v, k);
  assert.equal(readConfig(template, user).look, 'classic');
});

test('晨线样式全部关在自己的开关里，经典外观下一条都不生效', () => {
  const css = read('src/horizon.css').replace(/\/\*[\s\S]*?\*\//g, '');
  let depth = 0, head = '';
  const tops = [];
  for (const ch of css) {
    if (ch === '{') { if (!depth) tops.push(head.trim()); depth += 1; head = ''; } else if (ch === '}') { depth -= 1; head = ''; } else head += ch;
    assert.ok(depth >= 0);
  }
  assert.equal(depth, 0);
  assert.deepEqual(tops, ['@font-face', 'html[data-orca-prism-look="horizon"]', '@keyframes hz-turn', '@media (prefers-reduced-motion:reduce)']);
});

test('注入包里带上晨线的文件，且排在运行时前面', () => {
  const { css, scripts } = JSON.parse(read('src/bundle-manifest.json'));
  assert.ok(css.includes('src/horizon.css'));
  for (const f of ['src/horizon-paint.js', 'src/horizon-panels.js', 'src/horizon-bridge.js']) assert.ok(scripts.indexOf(f) >= 0 && scripts.indexOf(f) < scripts.indexOf('src/orca-runtime.js'), f);
  assert.match(buildInjectionBundle({ config: { ...DEFAULT_CONFIG } }), /__orcaPrismHorizonBridge/);
});

test('接入层不自己开循环，星不另写一套发送', () => {
  const src = read('src/horizon-bridge.js');
  assert.ok(!/setInterval|requestAnimationFrame/.test(src));
  assert.ok(!/\.click\(\)|KeyboardEvent|dispatchEvent/.test(src));
});

const win = (p, h = 3) => ({ remainingPct: p, resetAt: new Date(Date.now() + h * 36e5).toISOString() });
const model = (pool, extra = {}) => quotaModel({ pools: { [pool.id]: pool }, order: [pool.id], selected: pool.id, routed: pool.id, router, view, ...extra });

test('额度：读不到就是空，不拿 0 顶；快用完按 25% 算', () => {
  const none = model({ id: 'cc-pro', kind: 'window', label: 'CC Pro', available: false, readDeferred: true, h5: win(50), weekly: null });
  assert.deepEqual(none.items.map((i) => i.pct), [null, null]);
  assert.ok(none.empty.show && !none.bad);
  const low = model({ id: 'cc-pro', kind: 'window', label: 'CC Pro', available: true, h5: win(9), weekly: win(41) });
  assert.deepEqual(low.items.map((i) => i.bad), [true, false]);
  assert.match(low.items[0].sub, /后重置$/);
  assert.equal(model({ id: 'cc-pro', kind: 'window', label: 'CC Pro', available: true, h5: win(0), weekly: win(41) }).items[0].say, '用完了');
});

test('余额：能算出够用几天就按天数告警，算不出来才看金额', () => {
  const bal = (balanceValue, cost7dActual, more) => model({ id: 'magpie:x', kind: 'balance', label: 'X', available: true, balanceValue, currency: 'CNY', cost7dActual, cost7dCurrency: 'CNY', ...more });
  assert.equal(bal(25, 1.2).bad, false);
  assert.equal(bal(60, 300).bad, true);
  assert.equal(bal(0, 30).items[0].say, '已用完');
  assert.match(bal(3.6, 27.3).items[0].sub, /不到 1 天/);
  assert.equal(bal(3, 10, { cost7dCurrency: 'USD' }).bad, true, '币种不同不换算，退回看金额');
  assert.equal(bal(3, 10, { cost7dCurrency: 'USD' }).rings[0].pct, null);
});

test('看别的渠道时说清楚这个会话没在用', () => {
  const a = { id: 'cc-pro', kind: 'window', label: 'CC Pro', available: true, h5: win(60), weekly: win(70) }, b = { id: 'codex', kind: 'window', label: 'Codex', available: true, h5: win(44), weekly: win(90) };
  const m = quotaModel({ pools: { 'cc-pro': a, codex: b }, order: ['cc-pro', 'codex'], selected: 'codex', routed: 'cc-pro', router, view });
  assert.equal(m.inUse, false);
  assert.equal(m.note.action, 'follow');
  assert.deepEqual(m.items.map((i) => i.pct), [44, 90]);
});
