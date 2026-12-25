// 上游 RMvdesi/obsidian-prism v1.0.9（f7568cea）C 级变更适配回归单测：
//   1. model-glyph-crystal 移除 BRAND_PATHS、控制器改收单个 opts 对象；周期表锚点改为 model-selector-icon
//   2. ripple-core computeHorizonUniforms 新增 cp0 / convMode 尾参
//   3. stream-choreography 新增 onComposerGeomChange（几何失效总线）
//   4. 新增 vendor/effort-slider/model-sync-helper.js 及其注入顺序
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { inspectVendor, verifyLock } from '../scripts/sync-upstream.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const read = (rel) => fs.readFileSync(new URL('../' + rel, import.meta.url), 'utf8');
const readJson = (rel) => JSON.parse(read(rel));
const V109 = { repository: 'RMvdesi/obsidian-prism', tag: 'v1.0.9', sha: 'f7568cea57672d0d51dcee96d4f2e52b4a87601e' };
const HELPER = 'vendor/effort-slider/model-sync-helper.js';

// 加载全部 vendor 与指定适配层脚本到同一沙箱，返回可执行探针代码的 run(JSON 字符串结果)。
function sandbox(...srcFiles) {
  const { modules, run } = inspectVendor(ROOT);
  for (const file of srcFiles) run(read(file), file);
  return { modules, evalJson: (code) => JSON.parse(run('JSON.stringify((() => {' + code + '})())', 'v109-probe.js')), run };
}

test('锁文件保留 v1.0.9 新增模块且 v1.0.9 历史适配登记保持完整一致', () => {
  const lock = verifyLock(ROOT);
  assert.equal(lock.upstream.repository, V109.repository);
  assert.ok(Object.keys(lock.upstreamTree).length >= 760, 'upstreamTree 须保留完整上游文件树');
  const helper = lock.files.find((file) => file.localPath === HELPER);
  assert.ok(helper && helper.upstreamPath === HELPER, '锁文件须继续纳入上游模块 model-sync-helper.js');
  assert.match(lock.upstreamTree[HELPER], /^[0-9a-f]{40}$/);

  const { adaptations } = readJson('upstream-adaptations.json');
  const entry = adaptations.find((item) => item.sha === V109.sha);
  assert.ok(entry, 'upstream-adaptations.json 须登记 v1.0.9 适配');
  assert.equal(entry.tag, V109.tag);
  assert.deepEqual(entry.addedFiles, { [HELPER]: HELPER });
  const notes = Object.entries(entry.acceptedBlockers);
  assert.equal(notes.length, 21);
  for (const [blocker, note] of notes) assert.ok(note.trim().length >= 8, '适配说明过短：' + blocker);
  for (const key of [
    'added: ' + HELPER,
    'vendor/model-glyph-crystal.js.__agPrismModelGlyphCrystal.BRAND_PATHS',
    'vendor/model-glyph-crystal.js.__agPrismModelGlyphCrystal.createModelGlyphCrystalController',
    'vendor/ripple-core.js.__agCsRippleCore.computeHorizonUniforms',
    'vendor/stream-choreography.js.__agPrismStreamChoreography.createStreamChoreographyController',
  ]) {
    assert.ok(Object.hasOwn(entry.acceptedBlockers, key), '缺少 C 级登记：' + key);
  }
});

test('C1 BRAND_PATHS 移除后：本地路径表逐字保留 beta.2 并输出 Claude/GPT/DeepSeek/智谱徽标，控制器仍收单个 opts 对象', () => {
  const { evalJson } = sandbox('src/orca-optics-bridge.js');
  const r = evalJson(`
    const mg = __agPrismModelGlyphCrystal, ob = __orcaPrismOpticsBridge;
    const attrs = (map) => ({ getAttribute: (k) => (k in map ? map[k] : null) });
    const out = {};
    for (const label of ['Claude Opus 5.5', 'GPT-5 Codex', 'DeepSeek V4', 'GLM-5 智谱', 'Gemini 3 Pro (High)', 'Unknown Local Model']) {
      out[label] = ob.buildOfficialGlyph(label, 14, attrs({ 'data-ag-cs-theme': 'dark', 'data-ag-cs-accent': 'follow' }));
    }
    const ctl = mg.createModelGlyphCrystalController({ animatedIcons: __agAnimatedIcons, setAttrIfChanged() {} });
    return {
      upstreamHasBrandPaths: Object.prototype.hasOwnProperty.call(mg, 'BRAND_PATHS'),
      paths: ob.BRAND_GLYPH_PATHS,
      frozen: Object.isFrozen(ob.BRAND_GLYPH_PATHS),
      out,
      light: ob.buildOfficialGlyph('Claude Opus 5.5', 14, attrs({ 'data-ag-cs-theme': 'light' })).html,
      mono: ob.buildOfficialGlyph('DeepSeek V4', 14, attrs({ 'data-ag-cs-accent': 'mono' })).html,
      noHtml: ob.buildOfficialGlyph('Claude Opus 5.5', 12).html,
      ctlKeys: Object.keys(ctl),
      triggerBrand: ctl.parseModelTriggerInfo({ textContent: 'Claude Opus 5.5', getAttribute: () => null }).brand,
      sparkSvg: ctl.buildBrandMarkSvg('claude', 14).includes('<svg'),
    };
  `);

  assert.equal(r.upstreamHasBrandPaths, false, '上游 v1.0.9 已移除 BRAND_PATHS（适配层不得再依赖）');
  assert.equal(r.frozen, true);
  const digest = (text) => createHash('sha256').update(text).digest('hex');
  assert.deepEqual(Object.fromEntries(Object.entries(r.paths).map(([k, v]) => [k, digest(v)])), {
    gemini: '17ac2eafea882f677144d319ca1cb08cf7eacda5c75993676aff5aa0ee840290',
    claude: 'cfafd2650598ee82d66efd1d25bb2bc992ef91a37592a56cf7e284a8da7c4c19',
    openai: 'e9599675a7669584b32c6dc95ba57ebbfcd6e76a1b5e8050a09288c7f647d721',
    zcode: 'ba2a2bd2935755a86d8735c7a33f6bf8174a50c3a4daf06fcb66cb6a46c52c60',
    deepseek: '7c1670252992bf37e9666319d57180023b4db69fccf29de396c5c724cc1d51eb',
  }, '本地路径表须与上游 beta.2 BRAND_PATHS 逐字一致');

  const expected = {
    'Claude Opus 5.5': ['claude', '#D97757'],
    'GPT-5 Codex': ['openai', '#CBD5E1'],
    'DeepSeek V4': ['deepseek', '#669DF6'],
    'GLM-5 智谱': ['zcode', '#A58AF8'],
  };
  for (const [label, [brand, fill]] of Object.entries(expected)) {
    const glyph = r.out[label];
    assert.equal(glyph.brand, brand, label);
    assert.ok(r.paths[brand].length > 60);
    assert.ok(glyph.html.includes(`d="${r.paths[brand]}"`), label + ' 徽标必须使用非空品牌路径');
    assert.ok(glyph.html.includes(`fill="${fill}"`), label + ' 深色填充色');
  }
  assert.equal(r.out['Gemini 3 Pro (High)'].brand, 'gemini');
  assert.match(r.out['Gemini 3 Pro (High)'].html, /<svg/);
  assert.ok(!r.out['Gemini 3 Pro (High)'].html.includes(r.paths.gemini), 'Gemini 仍走 animated-icons 四色星芒');
  assert.match(r.out['Unknown Local Model'].html, /<svg/);
  assert.ok(r.light.includes('fill="#C25934"'), '浅色主题 Claude 填充色');
  assert.ok(r.mono.includes('fill="currentColor"'), '单色强调色时跟随文字色');
  assert.ok(r.noHtml.includes(`d="${r.paths.claude}"`), '未传根节点时按深色非单色渲染');
  for (const key of ['parseModelTriggerInfo', 'buildBrandMarkSvg', 'syncModelSelectorPanel', 'teardownCrystalMount']) {
    assert.ok(r.ctlKeys.includes(key), '单 opts 对象实例化后缺少 ' + key);
  }
  assert.equal(r.triggerBrand, 'claude');
  assert.equal(r.sparkSvg, true);
});

test('C1 周期表锚点迁移到 model-selector-icon：适配层徽标容器带该 testid 时迷你键帽紧随徽标插入', () => {
  for (const file of ['vendor/periodic-picker/host-bridge.js', 'vendor/periodic-picker/periodic-2d-view.js', 'vendor/periodic-picker/periodic-picker.js']) {
    const src = read(file);
    assert.ok(src.includes('[data-testid="model-selector-icon"]'), file + ' 须以 model-selector-icon 为锚点（v1.0.9 契约）');
    assert.ok(!src.includes(".querySelector('.ag-cs-model-glyph')"), file + ' 已不再识别 .ag-cs-model-glyph');
  }
  const optics = read('src/orca-optics-bridge.js');
  assert.match(optics, /const MODEL_ICON_TESTID = 'model-selector-icon';/);
  assert.match(optics, /wrap\.setAttribute\('data-testid', MODEL_ICON_TESTID\)/);
  assert.ok(!/op-dropdown-glyph[\s\S]{0,200}MODEL_ICON_TESTID/.test(optics), '下拉行徽标不得冒充模型按钮锚点');

  const { evalJson } = sandbox();
  const r = evalJson(`
    const el = (tag, attrs = {}) => {
      const e = {
        tagName: tag.toUpperCase(), nodeType: 1, children: [], parentNode: null, attrs: { ...attrs },
        getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; },
        setAttribute(k, v) { this.attrs[k] = String(v); },
        get firstChild() { return this.children[0] || null; },
        get nextSibling() { const p = this.parentNode; return p ? p.children[p.children.indexOf(this) + 1] || null : null; },
        removeChild(c) { this.children.splice(this.children.indexOf(c), 1); c.parentNode = null; return c; },
        appendChild(c) { if (c.parentNode) c.parentNode.removeChild(c); c.parentNode = this; this.children.push(c); return c; },
        insertBefore(c, ref) {
          if (c.parentNode) c.parentNode.removeChild(c);
          const i = ref ? this.children.indexOf(ref) : -1;
          c.parentNode = this;
          if (i < 0) this.children.push(c); else this.children.splice(i, 0, c);
          return c;
        },
        querySelector(sel) {
          const m = /^\\[data-testid="([^"]+)"\\]$/.exec(sel);
          const walk = (n) => { for (const c of n.children) { if (m && c.getAttribute('data-testid') === m[1]) return c; const d = walk(c); if (d) return d; } return null; };
          return m ? walk(this) : null;
        },
      };
      return e;
    };
    const order = (btn) => btn.children.map((c) => c.attrs.role);
    const build = (withTestId) => {
      const btn = el('button');
      btn.appendChild(el('span', withTestId ? { role: 'glyph', 'data-testid': 'model-selector-icon' } : { role: 'glyph' }));
      btn.appendChild(el('span', { role: 'label' }));
      __agPeriodic2dView.placeMiniBadge(btn, el('span', { role: 'keycap' }));
      return order(btn);
    };
    return { anchored: build(true), legacy: build(false) };
  `);
  assert.deepEqual(r.anchored, ['glyph', 'keycap', 'label'], '带 testid 时键帽紧随品牌徽标（✦ [10Ne] 模型名）');
  assert.deepEqual(r.legacy, ['keycap', 'glyph', 'label'], '缺少 testid 时 v1.0.9 会把键帽插到最前（说明补齐 testid 的必要性）');
});

test('C2 computeHorizonUniforms 新增 cp0/convMode 可选尾参：7 参旧调用等价，conv:false 锁定适配层光晕为非对话模式', () => {
  const { evalJson } = sandbox();
  const r = evalJson(`
    const core = __agCsRippleCore;
    const args = [true, 0.8, 0.5, 0.1, 1.2, 0, 0];
    const legacy = core.computeHorizonUniforms(...args);
    const explicit = core.computeHorizonUniforms(...args, null, false);
    const conv = core.computeHorizonUniforms(...args, null, true);
    const shorthand = core.computeHorizonUniforms(...args, true);
    const wp = core.computeHorizonUniforms(...args, { colors: ['#112233', '#445566', '#778899', '#aabbcc'] }, false);
    const captured = {};
    const probe = (key, opts, className) => {
      const canvas = node('canvas');
      canvas.className = className;
      const ext = {
        mode: 'webgl2', canDraw: () => true, resize: () => true, isContextLost: () => false, dispose() {}, clear() {},
        draw() { captured[key] = core.computeHorizonUniforms(...args).pre1[0]; },
      };
      const glow = core.mountBrandHorizonGlow(canvas, { width: 320, height: 120, externalRenderer: ext, ...opts });
      glow.draw(100, { dark: true, strength: 0.6, reach: 0.5, prism: 0.4, surge: 0, speed: 1 });
      glow.dispose();
    };
    probe('pinnedOff', { conv: false }, 'ag-cs-conv-glow');
    probe('inferredConv', {}, 'ag-cs-conv-glow');
    probe('plain', {}, '');
    return { legacy, explicit, conv, shorthand, wp, captured, restored: core.computeHorizonUniforms(...args).pre1[0] };
  `);
  assert.deepEqual(r.explicit, r.legacy, '7 参旧调用与显式 (null, false) 等价');
  assert.equal(r.conv.pre1[0], r.legacy.pre1[0] + 8, 'convMode 仅以 +8 标志位编码进 pre1.x');
  assert.deepEqual({ ...r.conv, pre1: r.conv.pre1.slice(1) }, { ...r.legacy, pre1: r.legacy.pre1.slice(1) });
  assert.deepEqual(r.shorthand, r.conv, '布尔 cp0 简写等价于 convMode');
  assert.deepEqual(r.wp.modes, [1, 1, 4, 0], '壁纸调色板经 cp0 生效');
  assert.equal(r.captured.inferredConv, r.legacy.pre1[0] + 8, '未声明 conv 时按 ag-cs-conv-glow 类名推断为对话模式');
  assert.equal(r.captured.pinnedOff, r.legacy.pre1[0], 'conv:false 即使类名命中也保持非对话模式');
  assert.equal(r.captured.plain, r.legacy.pre1[0]);
  assert.equal(r.restored, r.legacy.pre1[0], '绘制结束后模块状态复位');

  const optics = read('src/orca-optics-bridge.js');
  assert.match(optics, /core\.mountBrandHorizonGlow\(auraCanvas, \{[\s\S]{0,400}?\bconv: false,[\s\S]{0,40}?\}\);/,
    '适配层地平线光晕须显式传入 conv:false');
});

test('C3 onComposerGeomChange 几何失效总线：notifyComposerGeomDirty 合并派发并驱动 v1.0.9 水晶条重新测量', () => {
  const { modules, evalJson, run } = sandbox('src/i18n.js', 'src/orca-host-bridge.js');
  const sig = modules['vendor/stream-choreography.js'].__agPrismStreamChoreography.createStreamChoreographyController;
  assert.equal(sig[0], 'function');
  assert.match(sig[1], /\bonComposerGeomChange\b/, 'v1.0.9 流式编排控制器新增 onComposerGeomChange 依赖');
  assert.match(read('vendor/stream-choreography.js'), /if \(!h \|\| !isF\(onComposerGeomChange\)\) return h;/, '上游以 isF 守卫该可选依赖');
  for (const file of ['vendor/crystal-prism-core.js', 'vendor/prism-rim-canvas.js', 'vendor/smooth-caret.js']) {
    assert.ok(read(file).includes("'ag-prism-composer-geom-dirty'"), file + ' 须订阅几何失效事件');
  }

  run(`
    const v109Listeners = new Map();
    globalThis.addEventListener = (type, fn) => { if (!v109Listeners.has(type)) v109Listeners.set(type, new Set()); v109Listeners.get(type).add(fn); };
    globalThis.removeEventListener = (type, fn) => { v109Listeners.get(type)?.delete(fn); };
    globalThis.dispatchEvent = (evt) => { for (const fn of [...(v109Listeners.get(evt.type) || [])]) fn(evt); return true; };
    globalThis.__v109Events = [];
    globalThis.__v109ListenerCount = () => v109Listeners.get('ag-prism-composer-geom-dirty')?.size || 0;
    addEventListener('ag-prism-composer-geom-dirty', (evt) => __v109Events.push(evt.detail.reason));
    globalThis.__v109RectCalls = 0;
    globalThis.__v109Canvas = node('canvas');
    __v109Canvas.getBoundingClientRect = () => { __v109RectCalls += 1; return { width: 240, height: 20, left: 40, top: 300, right: 280, bottom: 320, x: 40, y: 300 }; };
    globalThis.__v109Crystal = __agCrystalPrismCore.mountCrystalPrismBar(__v109Canvas, { force2D: true, getState: () => ({ isDark: true, prismStrength: 1 }) });
    __v109Crystal.setPointerClient(60, 310);
    globalThis.__v109Before = __v109RectCalls;
    const hb = __orcaPrismHostBridge;
    globalThis.__v109First = hb.notifyComposerGeomDirty('composer-switch');
    globalThis.__v109Second = hb.notifyComposerGeomDirty('effort-popover-open');
    globalThis.__v109SyncEvents = __v109Events.length;
  `, 'v109-geom-setup.js');
  const r = evalJson(`
    const out = {
      event: __orcaPrismHostBridge.COMPOSER_GEOM_DIRTY_EVENT, first: __v109First, second: __v109Second, syncEvents: __v109SyncEvents,
      events: [...__v109Events], before: __v109Before, after: __v109RectCalls, listeners: __v109ListenerCount(),
    };
    __v109Crystal.dispose();
    out.listenersAfterDispose = __v109ListenerCount();
    return out;
  `);
  assert.equal(r.event, 'ag-prism-composer-geom-dirty');
  assert.equal(r.first, true);
  assert.equal(r.second, false, '同一微任务内重复调用只排队一次');
  assert.equal(r.syncEvents, 0, '事件在微任务中异步派发，不阻塞调用方');
  assert.deepEqual(r.events, ['effort-popover-open'], '合并后仅派发一次且取最后一次 reason');
  assert.ok(r.after > r.before, 'v1.0.9 水晶条收到几何失效后须立即重新测量 canvas 矩形');
  assert.equal(r.listeners, 2, '水晶条挂载期间订阅几何失效事件');
  assert.equal(r.listenersAfterDispose, 1, '水晶条销毁后退订');

  const runtime = read('src/orca-runtime.js');
  assert.equal((runtime.match(/notifyComposerGeomDirty\?\.\('composer-switch'\)/g) || []).length, 2, '输入区切换两处入口均须派发');
  assert.match(read('src/orca-effort-bridge.js'), /anim\.finished\.then\(settle, settle\)/);
});

test('C4 新增 model-sync-helper：按上游 effortSlider 通道顺序先于 upstream-client 注入并暴露 __agPrismModelSync', () => {
  const manifest = readJson('src/bundle-manifest.json');
  const idx = (file) => manifest.scripts.indexOf(file);
  assert.ok(idx(HELPER) > 0, 'bundle-manifest 须注入 model-sync-helper.js');
  assert.equal(manifest.scripts.filter((file) => file === HELPER).length, 1);
  assert.ok(idx('vendor/effort-slider/effort-i18n.js') < idx(HELPER));
  assert.equal(idx(HELPER) + 1, idx('vendor/effort-slider/upstream-client.js'), 'helper 须紧邻并先于 upstream-client.js（工厂执行时读取 _MS）');
  assert.ok(idx(HELPER) < idx('src/orca-effort-bridge.js'));
  assert.match(read('vendor/effort-slider/upstream-client.js'), /var _MS = globalRoot\?\.__agPrismModelSync;/);
  const helperSrc = read(HELPER);
  assert.ok(helperSrc.trimStart().startsWith('(function (root, factory) {') && /\}\);\s*$/.test(helperSrc), '纯 UMD 包裹，拼接注入时不泄漏顶层声明');

  const { modules, evalJson } = sandbox();
  const api = modules[HELPER].__agPrismModelSync;
  for (const name of ['isPanelOpenCandidate', 'findOpenPanel', 'readScope', 'areLinkedTriggers', 'resolveActiveTrigger', 'syncTriggerBtnVisual',
    'syncAllVisibleTriggers', 'observeMultiSeats', 'findPanelShell', 'hasVisibleNestedSubmenu', 'releasePanelInertLock',
    'closeSubmenuStore', 'dismissNestedSubmenu', 'createUsageHoverGuard']) {
    assert.equal(api?.[name]?.[0], 'function', '__agPrismModelSync 缺少 ' + name);
  }
  const r = evalJson(`
    const ms = __agPrismModelSync;
    const closed = node('div'); closed.setAttribute('data-state', 'closed');
    return {
      sameAsWindow: globalThis.__agPrismModelSync === window.__agPrismModelSync,
      noPanel: ms.findOpenPanel(doc, '[data-testid="model-selector-panel"]'),
      closedPanel: ms.isPanelOpenCandidate(closed),
      effortMounted: typeof AntigravityCodexEffortSlider.mountCodexEffortSlider === 'function',
    };
  `);
  assert.deepEqual(r, { sameAsWindow: true, noPanel: null, closedPanel: false, effortMounted: true });
});
