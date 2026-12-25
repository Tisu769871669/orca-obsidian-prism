import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const SRC_DIR = fileURLToPath(new URL('../src/', import.meta.url));
const VENDOR_DIR = fileURLToPath(new URL('../vendor/', import.meta.url));

/**
 * 轻量 DOM 模拟器：支持选择器匹配（标签、#id、.class、[attr]、:not()、后代/子代组合），
 * 以便在纯 Node 环境真实加载并运行 orca-host-bridge.js、upstream-client.js 与 orca-effort-bridge.js。
 */
function createMockDom() {
  const splitTopLevel = (str, sepChar) => {
    const out = [];
    let cur = '';
    let depthBracket = 0;
    let depthParen = 0;
    let quote = '';
    for (let i = 0; i < str.length; i += 1) {
      const ch = str[i];
      if (quote) {
        cur += ch;
        if (ch === quote && str[i - 1] !== '\\') quote = '';
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        cur += ch;
        continue;
      }
      if (ch === '[') depthBracket += 1;
      else if (ch === ']') depthBracket = Math.max(0, depthBracket - 1);
      else if (ch === '(') depthParen += 1;
      else if (ch === ')') depthParen = Math.max(0, depthParen - 1);
      if (ch === sepChar && depthBracket === 0 && depthParen === 0) {
        if (cur.trim()) out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  };

  const matchCompound = (el, compound) => {
    if (!el || el.nodeType !== 1) return false;
    let rest = compound.trim();
    if (!rest) return false;
    // 提取 :not(...)
    while (true) {
      const notIdx = rest.indexOf(':not(');
      if (notIdx < 0) break;
      let depth = 0;
      let end = notIdx + 4;
      for (; end < rest.length; end += 1) {
        if (rest[end] === '(') depth += 1;
        else if (rest[end] === ')') {
          depth -= 1;
          if (depth === 0) break;
        }
      }
      const inner = rest.slice(notIdx + 5, end);
      const innerList = splitTopLevel(inner, ',');
      if (innerList.some((sub) => matchSelector(el, sub))) return false;
      rest = (rest.slice(0, notIdx) + rest.slice(end + 1)).trim();
    }
    if (!rest) return true;

    // 解析标签 / #id / .class / [attr...]
    const tagMatch = /^([a-zA-Z0-9_-]+)/.exec(rest);
    if (tagMatch) {
      if (el.tagName.toLowerCase() !== tagMatch[1].toLowerCase()) return false;
      rest = rest.slice(tagMatch[0].length);
    }
    const tokenRe = /#([a-zA-Z0-9_-]+)|\.([a-zA-Z0-9_-]+)|\[([^\]]+)\]/g;
    let m;
    let matchedLen = 0;
    while ((m = tokenRe.exec(rest))) {
      matchedLen += m[0].length;
      if (m[1]) {
        if (el.id !== m[1]) return false;
      } else if (m[2]) {
        const clsList = String(el.className || '').split(/\s+/).filter(Boolean);
        if (!clsList.includes(m[2])) return false;
      } else if (m[3]) {
        const expr = m[3].trim();
        const attrM = /^([a-zA-Z0-9_:-]+)\s*(?:([*^$|~]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\s]+))(?:\s+(i))?)?$/.exec(expr);
        if (!attrM) return false;
        const [, attrName, op, dq, sq, bare, flagI] = attrM;
        const has = el.hasAttribute(attrName);
        if (!op) {
          if (!has) return false;
        } else {
          if (!has) return false;
          let actual = String(el.getAttribute(attrName) ?? '');
          let expected = String(dq ?? sq ?? bare ?? '');
          if (flagI) {
            actual = actual.toLowerCase();
            expected = expected.toLowerCase();
          }
          if (op === '=' && actual !== expected) return false;
          if (op === '*=' && !actual.includes(expected)) return false;
          if (op === '^=' && !actual.startsWith(expected)) return false;
          if (op === '$=' && !actual.endsWith(expected)) return false;
        }
      }
    }
    return matchedLen === rest.length;
  };

  const matchSelector = (el, sel) => {
    const branches = splitTopLevel(sel, ',');
    for (const branch of branches) {
      const parts = splitTopLevel(branch.trim(), ' ');
      if (!parts.length) continue;
      if (!matchCompound(el, parts[parts.length - 1])) continue;
      let cur = el.parentElement;
      let ok = true;
      for (let i = parts.length - 2; i >= 0; i -= 1) {
        const part = parts[i];
        while (cur && !matchCompound(cur, part)) {
          cur = cur.parentElement;
        }
        if (!cur) {
          ok = false;
          break;
        }
        cur = cur.parentElement;
      }
      if (ok) return true;
    }
    return false;
  };

  const collectDescendants = (root, out = []) => {
    for (const child of root.children || []) {
      out.push(child);
      collectDescendants(child, out);
    }
    return out;
  };

  class MockElement {
    constructor(tag, doc) {
      this.tagName = String(tag).toUpperCase();
      this.nodeType = 1;
      this.ownerDocument = doc;
      this.children = [];
      this.parentNode = null;
      this.attrs = new Map();
      this.listeners = new Map();
      this.dataset = {};
      this.clientWidth = 360;
      this.clientHeight = 28;
      this.offsetLeft = 0;
      this.width = 360;
      this.height = 28;
      this._rect = { left: 0, top: 0, right: 360, bottom: 28, width: 360, height: 28 };
      this._textContent = '';
      const styleMap = new Map();
      this.style = new Proxy(
        {
          setProperty: (k, v) => styleMap.set(k, String(v)),
          getPropertyValue: (k) => styleMap.get(k) || '',
          removeProperty: (k) => styleMap.delete(k),
        },
        {
          get(target, prop) {
            if (prop in target) return target[prop];
            return styleMap.get(prop) || '';
          },
          set(target, prop, value) {
            styleMap.set(prop, String(value));
            return true;
          },
        }
      );
      this.classList = {
        add: (...names) => {
          const cur = new Set(String(this.className || '').split(/\s+/).filter(Boolean));
          for (const n of names) cur.add(n);
          this.className = [...cur].join(' ');
        },
        remove: (...names) => {
          const cur = new Set(String(this.className || '').split(/\s+/).filter(Boolean));
          for (const n of names) cur.delete(n);
          this.className = [...cur].join(' ');
        },
        toggle: (n, force) => {
          const has = this.classList.contains(n);
          const next = force === undefined ? !has : Boolean(force);
          if (next) this.classList.add(n);
          else this.classList.remove(n);
          return next;
        },
        contains: (n) => String(this.className || '').split(/\s+/).filter(Boolean).includes(n),
      };
    }

    get parentElement() {
      return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null;
    }

    get firstChild() {
      return this.children[0] || null;
    }

    get isConnected() {
      let cur = this;
      while (cur) {
        if (cur === this.ownerDocument.documentElement) return true;
        cur = cur.parentNode;
      }
      return false;
    }

    get id() {
      return this.attrs.get('id') || '';
    }
    set id(val) {
      this.setAttribute('id', val);
    }

    get className() {
      return this.attrs.get('class') || '';
    }
    set className(val) {
      this.attrs.set('class', String(val || ''));
    }

    get textContent() {
      if (this.children.length === 0) return this._textContent;
      return this.children.map((c) => c.textContent).join('');
    }
    set textContent(val) {
      this.children = [];
      this._textContent = String(val ?? '');
    }

    get innerHTML() {
      return this._innerHTML || '';
    }
    set innerHTML(html) {
      this._innerHTML = String(html || '');
      this.children = [];
      this._textContent = '';
      if (!this._innerHTML.trim()) return;
      // 最小化解析器，足以构建 orca-effort-bridge 的弹窗与 slot HTML 结构
      const stack = [this];
      const tagRe = /<\/?([a-zA-Z0-9_-]+)([^>]*)>|([^<]+)/g;
      let m;
      while ((m = tagRe.exec(this._innerHTML))) {
        if (m[3]) {
          const txt = m[3].trim();
          if (txt && stack[stack.length - 1]) {
            stack[stack.length - 1]._textContent += txt;
          }
          continue;
        }
        const full = m[0];
        const tagName = m[1];
        const attrStr = m[2] || '';
        if (full.startsWith('</')) {
          if (stack.length > 1) stack.pop();
          continue;
        }
        const child = this.ownerDocument.createElement(tagName);
        const attrRe = /([a-zA-Z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/g;
        let am;
        while ((am = attrRe.exec(attrStr))) {
          if (am[1] === '/') continue;
          child.setAttribute(am[1], am[2] ?? am[3] ?? '');
        }
        stack[stack.length - 1].appendChild(child);
        if (!full.endsWith('/>')) stack.push(child);
      }
    }

    setAttribute(k, v) {
      this.attrs.set(k, String(v));
    }
    getAttribute(k) {
      return this.attrs.has(k) ? this.attrs.get(k) : null;
    }
    hasAttribute(k) {
      return this.attrs.has(k);
    }
    removeAttribute(k) {
      this.attrs.delete(k);
    }
    appendChild(child) {
      if (child.parentNode) child.parentNode.removeChild(child);
      this.children.push(child);
      child.parentNode = this;
      return child;
    }
    insertBefore(newNode, refNode) {
      if (!refNode) return this.appendChild(newNode);
      if (newNode.parentNode) newNode.parentNode.removeChild(newNode);
      const idx = this.children.indexOf(refNode);
      if (idx < 0) return this.appendChild(newNode);
      this.children.splice(idx, 0, newNode);
      newNode.parentNode = this;
      return newNode;
    }
    removeChild(child) {
      this.children = this.children.filter((c) => c !== child);
      if (child.parentNode === this) child.parentNode = null;
      return child;
    }
    replaceChildren(...nodes) {
      for (const c of this.children) c.parentNode = null;
      this.children = [];
      for (const n of nodes) this.appendChild(n);
    }
    remove() {
      this.parentNode?.removeChild(this);
    }
    contains(other) {
      let cur = other;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    }
    matches(sel) {
      return matchSelector(this, sel);
    }
    closest(sel) {
      let cur = this;
      while (cur && cur.nodeType === 1) {
        if (matchSelector(cur, sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    querySelectorAll(sel) {
      return collectDescendants(this).filter((el) => matchSelector(el, sel));
    }
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) {
      this.listeners.get(type)?.delete(fn);
    }
    click() {
      const ev = {
        type: 'click',
        target: this,
        currentTarget: this,
        preventDefault() {},
        stopPropagation() {},
      };
      for (const fn of this.listeners.get('click') || []) fn(ev);
    }
    getBoundingClientRect() {
      return { ...this._rect };
    }
    getContext() {
      return null;
    }
  }

  const doc = {
    hidden: false,
    listeners: new Map(),
    createElement(tag) {
      return new MockElement(tag, doc);
    },
    getElementById(id) {
      return doc.documentElement.querySelector('#' + id);
    },
    querySelector(sel) {
      return doc.documentElement.querySelector(sel);
    },
    querySelectorAll(sel) {
      return doc.documentElement.querySelectorAll(sel);
    },
    addEventListener(type, fn) {
      if (!doc.listeners.has(type)) doc.listeners.set(type, new Set());
      doc.listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      doc.listeners.get(type)?.delete(fn);
    },
  };
  doc.documentElement = new MockElement('html', doc);
  doc.head = new MockElement('head', doc);
  doc.body = new MockElement('body', doc);
  doc.documentElement.appendChild(doc.head);
  doc.documentElement.appendChild(doc.body);
  doc.defaultView = null;

  const getComputedStyle = (el) => ({
    display: el?.style?.display || (el?.classList?.contains?.('contents') ? 'contents' : 'block'),
    visibility: el?.style?.visibility || (el?.classList?.contains?.('invisible') ? 'hidden' : 'visible'),
    opacity: el?.style?.opacity || '1',
    getPropertyValue: (k) => el?.style?.getPropertyValue?.(k) || '',
  });

  return { doc, getComputedStyle };
}

function createBridgeHarness({ modelLabel, modelValue, choices, currentValue }) {
  const { doc, getComputedStyle } = createMockDom();
  let curModel = modelValue;
  let curModelLabel = modelLabel;
  let curChoices = choices;
  let curEffort = currentValue;
  const committedCalls = [];

  const ctx = {
    document: doc,
    getComputedStyle,
    performance: { now: () => 100 },
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => {},
    setTimeout,
    clearTimeout,
    innerWidth: 1280,
    innerHeight: 800,
    addEventListener: () => {},
    removeEventListener: () => {},
    Node: function Node() {},
    __agCodexEffortSliderDisableAutoBoot: true,
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  doc.defaultView = ctx;

  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(SRC_DIR + 'i18n.js', 'utf8'), ctx, { filename: 'i18n.js' });
  vm.runInContext(fs.readFileSync(SRC_DIR + 'orca-host-bridge.js', 'utf8'), ctx, { filename: 'orca-host-bridge.js' });
  // 与 bundle-manifest 保持一致：v1.0.9 起 model-sync-helper.js 必须先于 upstream-client.js 加载（工厂执行时读取 __agPrismModelSync）
  vm.runInContext(fs.readFileSync(VENDOR_DIR + 'effort-slider/model-sync-helper.js', 'utf8'), ctx, { filename: 'model-sync-helper.js' });
  vm.runInContext(fs.readFileSync(VENDOR_DIR + 'effort-slider/upstream-client.js', 'utf8'), ctx, { filename: 'upstream-client.js' });

  // 注入轻量切面水晶条替身 + 覆盖读/提交 Fiber 状态，确保单测只测桥接契约与 DOM 挂载
  ctx.__agCrystalPrismCore = {
    mountCrystalPrismBar() {
      return {
        setPointerClient() {},
        wake() {},
        step() {},
        dispose() {},
        getDebugState: () => ({ rendererMode: 'webgl2' }),
      };
    },
  };

  const realHostBridge = ctx.__orcaPrismHostBridge;
  ctx.__orcaPrismHostBridge = {
    ...realHostBridge,
    isVisibleElement: (el) => {
      if (!el || !el.isConnected) return false;
      const cs = getComputedStyle(el);
      return cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) > 0.05;
    },
    readOrcaFiberState: () => ({
      modelOption: {
        id: 'model',
        category: 'model',
        kind: { type: 'select', currentValue: curModel, choices: [{ value: curModel, label: curModelLabel }] },
      },
      effortOption: {
        id: 'effort',
        category: 'thought_level',
        kind: { type: 'select', currentValue: curEffort, choices: curChoices },
      },
    }),
    commitOrcaOption: async (_st, _modelVal, effortVal) => {
      committedCalls.push(effortVal);
      curEffort = effortVal;
      return true;
    },
  };

  vm.runInContext(fs.readFileSync(SRC_DIR + 'orca-effort-bridge.js', 'utf8'), ctx, { filename: 'orca-effort-bridge.js' });

  const config = { enabled: true, effortSlider: true, motionLevel: 'ultra', ambientIntensity: 1 };
  const bridge = ctx.__orcaPrismEffortBridge.createEffortSliderBridge({
    getConfig: () => config,
    isDarkTheme: () => true,
  });

  return {
    doc,
    ctx,
    config,
    bridge,
    committedCalls,
    setState(next) {
      if (next.modelLabel !== undefined) curModelLabel = next.modelLabel;
      if (next.modelValue !== undefined) curModel = next.modelValue;
      if (next.choices !== undefined) curChoices = next.choices;
      if (next.currentValue !== undefined) curEffort = next.currentValue;
    },
  };
}

function buildNewOrcaDialog(doc, { withToggles = false } = {}) {
  const el = (tag, cls = '', attrs = {}) => {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    return node;
  };

  const dlg = el('div', 'flex w-96 flex-col', { role: 'dialog', 'data-state': 'open' });
  const top = el('div', 'flex h-full w-full flex-col');
  const searchBar = el('div', 'flex items-center px-3 py-1');
  const searchInput = el('input', '', { placeholder: '搜索模型…', role: 'combobox', type: 'text' });
  searchBar.appendChild(searchInput);
  const listbox = el('div', '', { role: 'listbox' });
  top.appendChild(searchBar);
  top.appendChild(listbox);

  const viewport = el('div', 'h-(--option-rows-height) shrink-0 overflow-clip');
  viewport.style.setProperty('--option-rows-height', '37px');
  const measured = el('div');
  const borderBox = el('div', 'border-t border-border p-1');
  const rowsCol = el('div', 'flex flex-col gap-0.5');
  const rowSection = el('div');
  const inlineRow = el('div', 'flex items-center gap-2.5 min-h-7 pl-2 pr-1');

  const effortWrap = el('div', 'contents', { 'data-option-id': 'effort' });
  const effortGroup = el('div', 'flex min-w-0 flex-1', { role: 'group' });
  const effortInner = el('div', 'flex min-w-0 flex-1 items-center gap-2');
  const effortLabel = el('span', 'relative grid shrink-0 text-xs font-medium', { 'aria-hidden': 'true' });
  effortLabel.textContent = 'XHigh';
  const nativeSlider = el('div', 'group/effort relative h-7 min-w-0 flex-1', {
    role: 'slider',
    'aria-label': '推理强度',
    'aria-valuemin': '0',
    'aria-valuemax': '3',
    'aria-valuenow': '3',
  });
  effortInner.appendChild(effortLabel);
  effortInner.appendChild(nativeSlider);
  effortGroup.appendChild(effortInner);
  effortWrap.appendChild(effortGroup);

  const togglesGrid = el('div', 'grid shrink-0');
  const sizerRow = el('div', 'flex gap-1.5');
  const sizerFastWrap = el('span', 'invisible inline-flex');
  const sizerFastBtn = el('button', '', { type: 'button', 'data-slot': 'toggle', disabled: '' });
  sizerFastWrap.appendChild(sizerFastBtn);
  const sizerUltraWrap = el('span', 'invisible inline-flex');
  const sizerUltraBtn = el('button', '', { type: 'button', 'data-slot': 'toggle', disabled: '' });
  sizerUltraWrap.appendChild(sizerUltraBtn);
  sizerUltraBtn.textContent = 'Ultracode';
  sizerRow.appendChild(sizerFastWrap);
  sizerRow.appendChild(sizerUltraWrap);

  const activeTogglesRow = el('div', 'flex items-center gap-1.5');
  let fastBtn = null;
  let ultracodeBtn = null;
  if (withToggles) {
    const fastWrap = el('div', '', { 'data-option-id': 'fastMode' });
    fastBtn = el('button', 'inline-flex', { type: 'button', 'data-slot': 'toggle', 'aria-pressed': 'false' });
    fastBtn.textContent = '快速';
    fastWrap.appendChild(fastBtn);
    ultracodeBtn = el('button', 'inline-flex', { type: 'button', 'data-slot': 'toggle', 'aria-pressed': 'false' });
    ultracodeBtn.textContent = 'Ultracode';
    activeTogglesRow.appendChild(fastWrap);
    activeTogglesRow.appendChild(ultracodeBtn);
  }
  togglesGrid.appendChild(sizerRow);
  togglesGrid.appendChild(activeTogglesRow);

  inlineRow.appendChild(effortWrap);
  inlineRow.appendChild(togglesGrid);
  rowSection.appendChild(inlineRow);
  rowsCol.appendChild(rowSection);
  borderBox.appendChild(rowsCol);
  measured.appendChild(borderBox);
  viewport.appendChild(measured);

  dlg.appendChild(top);
  dlg.appendChild(viewport);
  doc.body.appendChild(dlg);

  return { dlg, viewport, rowsCol, inlineRow, effortWrap, nativeSlider, togglesGrid, activeTogglesRow, fastBtn, ultracodeBtn };
}

test('新版 Orca 原生胶囊滑块 DOM 挂载星空水晶轨（Gemini 场景折叠空占位行且解除高度裁切）', () => {
  const h = createBridgeHarness({
    modelLabel: 'Gemini 4 Neon',
    modelValue: 'gemini-4-neon',
    choices: [
      { value: 'low', label: 'Low' },
      { value: 'medium', label: 'Medium' },
      { value: 'high', label: 'High' },
      { value: 'xhigh', label: 'Extra' },
    ],
    currentValue: 'xhigh',
  });

  const ui = buildNewOrcaDialog(h.doc, { withToggles: false });
  h.bridge.sync();

  const dbg = h.bridge.getDebugState();
  assert.equal(dbg.nativeEnhanced, true);
  assert.equal(dbg.nativeMode, 'slider');
  assert.equal(dbg.nativeCrystalMode, 'webgl2');

  const slot = ui.rowsCol.querySelector('[data-orca-prism-effort-slot="1"]');
  assert.ok(slot, '新版弹窗底部必须挂载星空水晶槽位');
  assert.equal(ui.viewport.getAttribute('data-orca-prism-native-viewport'), '1', '须标记外层 overflow-clip 容器避免 37px 裁切');
  assert.equal(ui.effortWrap.getAttribute('data-orca-prism-native-effort-control'), '1', '仅精准隐藏原生 [data-option-id="effort"] 控件');
  assert.equal(ui.inlineRow.getAttribute('data-orca-prism-native-effort-empty-row'), '1', 'Gemini 无可见开关时折叠空占位行');

  const chips = slot.querySelectorAll('.op-effort-chip');
  assert.deepEqual(chips.map((c) => c.textContent), ['低', '中', '高', '超高']);
  assert.equal(chips[3].getAttribute('data-active'), '1');

  chips[1].click();
  assert.deepEqual(h.committedCalls, ['medium']);
  assert.equal(chips[1].getAttribute('data-active'), '1');
});

test('Claude 场景保留 Ultracode 与 ⚡ 快速按钮可见可点，并剥离非滑块档位', () => {
  const h = createBridgeHarness({
    modelLabel: 'Claude Opus 5.5',
    modelValue: 'claude-opus-5-5',
    choices: [
      { value: 'low', label: 'Low' },
      { value: 'medium', label: 'Medium' },
      { value: 'high', label: 'High' },
      { value: 'xhigh', label: 'Extra' },
      { value: 'max', label: 'Max' },
      { value: 'ultracode', label: 'Ultracode' },
      { value: 'arguments', label: 'Arguments' },
    ],
    currentValue: 'ultracode',
  });

  const ui = buildNewOrcaDialog(h.doc, { withToggles: true });
  h.bridge.sync();

  const slot = ui.rowsCol.querySelector('[data-orca-prism-effort-slot="1"]');
  assert.ok(slot);
  assert.equal(slot.getAttribute('data-ultracode'), '1');

  // 滑块档位不得混入 ultracode / arguments
  const chips = slot.querySelectorAll('.op-effort-chip');
  assert.deepEqual(chips.map((c) => c.textContent), ['低', '中', '高', '超高', '极高']);
  assert.ok(chips.every((c) => c.getAttribute('data-active') === '0'), 'Ultracode 激活时普通档位不高亮');

  // 关键防误隐保护：Ultracode 与 快速 按钮及所有祖先链绝对不可被标记隐藏
  assert.equal(ui.inlineRow.getAttribute('data-orca-prism-native-effort-row'), '1');
  assert.equal(ui.inlineRow.hasAttribute('data-orca-prism-native-effort-empty-row'), false);
  for (const btn of [ui.fastBtn, ui.ultracodeBtn]) {
    let cur = btn;
    while (cur) {
      assert.equal(cur.hasAttribute('data-orca-prism-native-effort-control'), false, '绝不可误隐 Ultracode/快速 及其祖先');
      assert.equal(cur.hasAttribute('data-orca-prism-native-effort-empty-row'), false, '绝不可误折叠包含开关的容器');
      cur = cur.parentElement;
    }
  }

  // 点击普通档位应退出 Ultracode 并提交真实档位
  chips[2].click();
  assert.deepEqual(h.committedCalls, ['high']);
  h.bridge.sync();
  assert.equal(slot.hasAttribute('data-ultracode'), false);
  assert.equal(chips[2].getAttribute('data-active'), '1');
});

test('含「自适应 / Adaptive」档位时严守强制排第一位铁律', () => {
  const h = createBridgeHarness({
    modelLabel: 'Gemini 4 Carbon',
    modelValue: 'gemini-4-carbon',
    choices: [
      { value: 'high', label: 'High' },
      { value: 'low', label: 'Low' },
      { value: 'adaptive', label: 'Adaptive' },
      { value: 'medium', label: 'Medium' },
    ],
    currentValue: 'adaptive',
  });

  const ui = buildNewOrcaDialog(h.doc, { withToggles: false });
  h.bridge.sync();

  const chips = ui.rowsCol.querySelectorAll('[data-orca-prism-effort-slot="1"] .op-effort-chip');
  assert.deepEqual(chips.map((c) => c.textContent), ['自适应', '低', '中', '高']);
  assert.equal(chips[0].getAttribute('data-active'), '1');
});

test('向下兼容旧版 button[role="radio"] / [role="radiogroup"] DOM 且不误隐相邻开关', () => {
  const h = createBridgeHarness({
    modelLabel: 'Claude Opus 5.5',
    modelValue: 'claude-opus-5-5',
    choices: [
      { value: 'low', label: 'Low' },
      { value: 'medium', label: 'Medium' },
      { value: 'high', label: 'High' },
    ],
    currentValue: 'high',
  });

  const dlg = h.doc.createElement('div');
  dlg.setAttribute('role', 'dialog');
  const search = h.doc.createElement('input');
  search.setAttribute('placeholder', 'Search model...');
  const footer = h.doc.createElement('div');
  const title = h.doc.createElement('div');
  title.textContent = '推理强度';
  const rg = h.doc.createElement('div');
  rg.setAttribute('role', 'radiogroup');
  for (const label of ['Low', 'Medium', 'High']) {
    const r = h.doc.createElement('button');
    r.setAttribute('role', 'radio');
    r.textContent = label;
    rg.appendChild(r);
  }
  const extraToggle = h.doc.createElement('button');
  extraToggle.setAttribute('data-slot', 'toggle');
  extraToggle.textContent = 'Ultracode';

  footer.appendChild(title);
  footer.appendChild(rg);
  footer.appendChild(extraToggle);
  dlg.appendChild(search);
  dlg.appendChild(footer);
  h.doc.body.appendChild(dlg);

  h.bridge.sync();

  assert.equal(h.bridge.getDebugState().nativeEnhanced, true);
  assert.equal(h.bridge.getDebugState().nativeMode, 'legacy');
  assert.equal(rg.getAttribute('data-orca-prism-native-effort-control'), '1');
  assert.equal(title.getAttribute('data-orca-prism-native-effort-control'), '1');
  assert.equal(extraToggle.hasAttribute('data-orca-prism-native-effort-control'), false, '旧版下相邻开关也不得被误隐');
});

test('关闭 effortSlider 或 enabled 时完整还原原生 DOM，0 残留节点与属性', () => {
  const h = createBridgeHarness({
    modelLabel: 'Claude Opus 5.5',
    modelValue: 'claude-opus-5-5',
    choices: [
      { value: 'low', label: 'Low' },
      { value: 'high', label: 'High' },
    ],
    currentValue: 'high',
  });

  buildNewOrcaDialog(h.doc, { withToggles: true });
  h.bridge.sync();
  assert.equal(h.bridge.getDebugState().nativeEnhanced, true);

  // 1) 关闭 effortSlider 开关
  h.config.effortSlider = false;
  h.bridge.sync();

  const assertZeroResiduals = () => {
    assert.equal(h.bridge.getDebugState().nativeEnhanced, false);
    const residueSelectors = [
      '[data-orca-prism-effort-slot]',
      '[data-orca-prism-native-effort-host]',
      '[data-orca-prism-native-effort-mode]',
      '[data-orca-prism-native-effort-control]',
      '[data-orca-prism-native-effort-row]',
      '[data-orca-prism-native-effort-empty-row]',
      '[data-orca-prism-native-viewport]',
      '#ag-codex-effort-slider-styles',
    ];
    for (const sel of residueSelectors) {
      assert.equal(h.doc.querySelectorAll(sel).length, 0, '卸载后仍残留: ' + sel);
    }
  };
  assertZeroResiduals();

  // 2) 重新开启后再次通过总开关关闭
  h.config.effortSlider = true;
  h.bridge.sync();
  assert.equal(h.bridge.getDebugState().nativeEnhanced, true);

  h.config.enabled = false;
  h.bridge.sync();
  assertZeroResiduals();
});

test('CSS 契约：精准隐藏原生推理控件与解除视口裁切，绝不使用通配全隐规则', () => {
  const css = fs.readFileSync(SRC_DIR + 'orca-prism.css', 'utf8');
  assert.match(css, /data-orca-prism-native-effort-control="1"/);
  assert.match(css, /data-orca-prism-native-effort-empty-row="1"/);
  assert.match(css, /data-orca-prism-native-effort-row="1"/);
  assert.match(css, /data-orca-prism-native-viewport="1"/);
  assert.doesNotMatch(
    css,
    /\[data-orca-prism-native-effort-host="1"\]\s*>\s*:not\(\[data-orca-prism-effort-slot="1"\]\)/,
    '不得保留会误隐右侧 Ultracode / 快速 按钮的通配子元素隐藏规则'
  );
});

test('推理强度弹层弹簧动画结束后派发 v1.0.9 输入区几何失效事件（对齐上游 onComposerGeomChange）', async () => {
  const h = createBridgeHarness({
    modelLabel: 'Gemini 4 Neon',
    modelValue: 'gemini-4-neon',
    choices: [
      { value: 'low', label: 'Low' },
      { value: 'medium', label: 'Medium' },
      { value: 'high', label: 'High' },
    ],
    currentValue: 'high',
  });
  assert.equal(typeof h.ctx.__agPrismModelSync?.findOpenPanel, 'function', 'harness 须按清单顺序加载 model-sync-helper');
  const reasons = [];
  const springs = [];
  let release = null;
  h.ctx.__agMotionEngine = {
    spring(el, frames, opts) {
      springs.push({ id: el.id, opts });
      return { finished: new Promise((resolve) => { release = resolve; }) };
    },
  };
  h.ctx.__orcaPrismHostBridge.notifyComposerGeomDirty = (reason) => reasons.push(reason);

  assert.equal(h.bridge.openPopover(null), true);
  assert.equal(springs.length, 1);
  assert.equal(springs[0].id, 'orca-prism-effort-popover');
  assert.deepEqual(reasons, [], '动画进行中不得提前派发');
  release();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(reasons, ['effort-popover-open']);

  // 动画结束前已关闭弹层时不再派发
  h.bridge.closePopover?.();
  h.bridge.openPopover(null);
  h.bridge.closePopover?.();
  release();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(reasons, ['effort-popover-open']);
});

test('兼容新版 Orca「搜索所有模型和智能体…」占位符与外层 h-[38px] 固定高度容器防裁切', () => {
  for (const placeholder of ['搜索所有模型和智能体…', 'Search all models and agents…']) {
    const h = createBridgeHarness({
      modelLabel: 'Gemini 4 Neon',
      modelValue: 'gemini-4-neon',
      choices: [
        { value: 'low', label: 'Low' },
        { value: 'medium', label: 'Medium' },
        { value: 'high', label: 'High' },
        { value: 'xhigh', label: 'Extra' },
      ],
      currentValue: 'xhigh',
    });

    const ui = buildNewOrcaDialog(h.doc, { withToggles: false });
    const searchInput = ui.dlg.querySelector('input');
    searchInput.setAttribute('placeholder', placeholder);
    searchInput.setAttribute('aria-label', placeholder);

    // 复刻新版 Orca 实机 DOM：外层固定高度容器 flex h-[38px] 包裹 --option-rows-height 视口
    const outerBar = h.doc.createElement('div');
    outerBar.className = 'flex h-[38px] shrink-0 flex-col justify-center border-t border-border px-2.5';
    const flexRow = h.doc.createElement('div');
    flexRow.className = 'flex min-w-0 items-center';
    const flexGrow = h.doc.createElement('div');
    flexGrow.className = 'min-w-0 flex-1';
    ui.dlg.removeChild(ui.viewport);
    flexGrow.appendChild(ui.viewport);
    flexRow.appendChild(flexGrow);
    outerBar.appendChild(flexRow);
    ui.dlg.appendChild(outerBar);
    h.doc.body.appendChild(ui.dlg);

    h.bridge.sync();

    assert.equal(h.bridge.getDebugState().nativeEnhanced, true, '须识别新版占位符: ' + placeholder);
    assert.equal(h.bridge.getDebugState().nativeMode, 'slider');
    assert.equal(ui.viewport.getAttribute('data-orca-prism-native-viewport'), '1', '内层 --option-rows-height 视口须解除裁切');
    assert.equal(outerBar.getAttribute('data-orca-prism-native-viewport'), '1', '外层 h-[38px] 固定高度容器须解除高度截断');
    assert.equal(ui.effortWrap.getAttribute('data-orca-prism-native-effort-control'), '1');

    // 关闭开关时全部标记必须彻底清理
    h.config.effortSlider = false;
    h.bridge.sync();
    assert.equal(ui.viewport.hasAttribute('data-orca-prism-native-viewport'), false);
    assert.equal(outerBar.hasAttribute('data-orca-prism-native-viewport'), false);
    assert.equal(h.bridge.getDebugState().nativeEnhanced, false);
  }
});
