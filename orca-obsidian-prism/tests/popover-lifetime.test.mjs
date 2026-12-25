import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

const source = fs.readFileSync(new URL('../src/orca-runtime.js', import.meta.url), 'utf8');
function part(start, end) {
  const i = source.indexOf(start), j = source.indexOf(end, i);
  assert.ok(i >= 0 && j > i, start);
  return source.slice(i, j);
}

class Button extends EventTarget {
  attrs = new Map();
  isConnected = true;
  getAttribute(k) { return this.attrs.get(k) ?? null; }
  setAttribute(k, v) { this.attrs.set(k, v); }
  removeAttribute(k) { this.attrs.delete(k); }
  remove() { this.isConnected = false; }
  querySelector() { return null; }
}

function harness() {
  const ctxBtn = new Button();
  ctxBtn.setAttribute('aria-expanded', 'true');
  const doc = {
    body: { appendChild() {} },
    createElement: () => new Button(),
    querySelectorAll: (s) => s.startsWith('[data-op-vial-bound') ? [ctxBtn] : [],
  };
  // 运行和实际切换外观相同的绑定、销毁代码，只替换面板内容与布局。
  return new Function('doc', 'data', `
    const cleanups = [], config = { enabled: true }, destroyed = false, calls = [];
    const VIAL_POPOVER_ID = 'v', TELE_MINI_POPOVER_ID = 'm', horizonOn = () => true, tr = (s) => s;
    let vialInstance, vialPopoverEl, teleMiniPopoverEl, vialCurrentAnchor, teleMiniAnchor, activeTelemetryChip, vialRaf;
    function closeAllTelemetryPopovers() { calls.push('close'); activeTelemetryChip = null; }
    function openVialPopover(el, kind) { calls.push('open'); activeTelemetryChip = kind; }
    ${part('function destroyVialPopover()', 'function toggleTelemetryChip')}
    ${part('const domBindings =', 'const onVialKeyDown')}
    ${part('function ensureVialPopover()', '  /**')}
    ${part('function ensureTeleMiniPopover()', 'function renderTeleMiniPopoverData')}
    function sync() { ${part('if (data.ctxBtn &&', 'if (strip) {')} }
    return { sync, ensureVialPopover, ensureTeleMiniPopover, destroyVialPopover, cleanups, calls, button: data.ctxBtn };
  `)(doc, { ctxBtn });
}

test('同一个上下文按钮换外观只响应一次，卸载恢复原属性', () => {
  const h = harness();
  h.sync();
  h.destroyVialPopover();
  h.sync();
  h.calls.length = 0;
  h.button.dispatchEvent(new Event('click'));
  assert.deepEqual(h.calls, ['open']);
  while (h.cleanups.length) h.cleanups.pop()();
  assert.equal(h.button.getAttribute('aria-expanded'), 'true');
  assert.equal(h.button.getAttribute('data-op-vial-bound'), null);
  h.calls.length = 0;
  h.button.dispatchEvent(new Event('click'));
  assert.deepEqual(h.calls, []);
});

test('反复换外观时旧额度和速率弹窗不堆积，卸载移除最后一对', () => {
  const h = harness(), initial = h.cleanups.length;
  for (let i = 0; i < 10; i++) {
    const v = h.ensureVialPopover(), m = h.ensureTeleMiniPopover();
    h.destroyVialPopover();
    assert.ok(!v.isConnected && !m.isConnected);
  }
  assert.equal(h.cleanups.length, initial);
  const v = h.ensureVialPopover(), m = h.ensureTeleMiniPopover();
  while (h.cleanups.length) h.cleanups.pop()();
  assert.ok(!v.isConnected && !m.isConnected);
});
