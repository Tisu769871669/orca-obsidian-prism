// 上游 RMvdesi/obsidian-prism v1.1.1（438dad0ed3）C 级变更与新特性适配回归单测：
//   1. 锁文件精确锁定 v1.1.1 + 438dad0ed3eea93115b9219ac2013acd6ad77091，适配登记与锁定目标一致
//   2. motion-engine.js：O.freeze 别名压缩后运行时全局导出 __agMotionEngine 与全部 12 项 API 契约完整
//   3. prism-rim-canvas.js：新增可选回调 isAllowed 缺省放行、显式门控生效且 orca-runtime 已显式传入
//   4. periodic-2d-view.js：UMD 参数 root→r 压缩后 __agPeriodic2dView 导出完整、11 语种与 model-selector-icon 锚点正常
//   5. Gemini Helium (2He)（501.6nm）与统一 0·10Ne / 0·18Ar / 0·2He 编排器徽章、多模块路由与 2D/3D 切换完整适配
//   6. user-config.state.json 用户偏好持久化 100% 向后兼容（零丢失、零回退默认值）
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { inspectVendor, verifyLock } from '../scripts/sync-upstream.mjs';
import { buildInjectionBundle, DEFAULT_CONFIG, readConfig, saveConfig } from '../src/daemon.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const read = (rel) => fs.readFileSync(new URL('../' + rel, import.meta.url), 'utf8');
const readJson = (rel) => JSON.parse(read(rel));
const V111 = {
  repository: 'RMvdesi/obsidian-prism',
  tag: 'v1.1.1',
  sha: '438dad0ed3eea93115b9219ac2013acd6ad77091',
};

// 加载全部 vendor 与指定适配层脚本到同一沙箱，返回可执行探针代码的 evalJson。
function sandbox(...srcFiles) {
  const { modules, instances, run } = inspectVendor(ROOT);
  for (const file of srcFiles) run(read(file), file);
  return {
    modules,
    instances,
    evalJson: (code) => JSON.parse(run('JSON.stringify((() => {' + code + '})())', 'v111-probe.js')),
    run,
  };
}

test('v1.1.1 锁文件精确锁定正式稳定版完整 SHA 与适配登记', () => {
  const lock = verifyLock(ROOT);
  assert.deepEqual(lock.upstream, V111);
  assert.equal(lock.files.length, 31);
  assert.equal(Object.keys(lock.upstreamTree).length, 918, 'upstreamTree 须为 v1.1.1 完整树（918 个文件）');

  const { adaptations } = readJson('upstream-adaptations.json');
  const entry = adaptations.find((item) => item.sha === V111.sha);
  assert.ok(entry, 'upstream-adaptations.json 须登记 v1.1.1 适配');
  assert.equal(entry.tag, V111.tag);
  assert.deepEqual(entry.addedFiles, {});
  assert.deepEqual(Object.keys(entry.acceptedBlockers), [
    'vendor/prism-rim-canvas.js.__agPrismRimCanvas.createPrismRimCanvasController',
  ]);
  assert.ok(entry.acceptedBlockers['vendor/prism-rim-canvas.js.__agPrismRimCanvas.createPrismRimCanvasController'].includes('isAllowed'));
});

test('C1 motion-engine.js：O.freeze 压缩不破坏运行时导出契约，12 项导出与微交互绑定正常', () => {
  const { modules, evalJson } = sandbox();
  const api = modules['vendor/motion-engine.js'].__agMotionEngine;
  const expectedKeys = [
    'SPRING_PRESETS', 'prefersReducedMotion', 'getMotionTier', 'springLinear',
    'spring', 'stagger', 'glideIndicator', 'drawStroke',
    'bindMicroInteractions', 'triggerIcon', 'isThoughtExcluded', 'invalidateExclusionCache',
  ];
  for (const key of expectedKeys) {
    assert.ok(Object.hasOwn(api, key), '__agMotionEngine 缺少导出 ' + key);
  }
  const r = evalJson(`
    const me = __agMotionEngine;
    const solved = me.springLinear({ preset: 'snappy' });
    const el = node('div');
    const handle = me.spring(el, [{ opacity: 0 }, { opacity: 1 }], { preset: 'snappy', motionTier: 'standard' });
    const binding = me.bindMicroInteractions(doc, { cooldownMs: 120 });
    const okUnbind = typeof binding?.unbind === 'function';
    binding.unbind();
    return {
      frozen: Object.isFrozen(me),
      keys: Object.keys(me),
      hasPresets: Boolean(me.SPRING_PRESETS?.snappy && me.SPRING_PRESETS?.indicator),
      easingStartsWithLinear: solved.easing.startsWith('linear('),
      durationValid: Number.isFinite(solved.durationMs) && solved.durationMs >= 80,
      handleHasCancel: typeof handle.cancel === 'function',
      okUnbind,
    };
  `);
  assert.equal(r.frozen, true, '__agMotionEngine 须保持冻结对象');
  assert.deepEqual(r.keys.sort(), [...expectedKeys].sort());
  assert.equal(r.hasPresets, true);
  assert.equal(r.easingStartsWithLinear, true);
  assert.equal(r.durationValid, true);
  assert.equal(r.handleHasCancel, true);
  assert.equal(r.okUnbind, true);
});

test('C2 prism-rim-canvas.js：isAllowed 缺省安全放行、false 门控抑制绘制，且 orca-runtime 显式传入', () => {
  const runtimeSrc = read('src/orca-runtime.js');
  assert.match(
    runtimeSrc,
    /createPrismRimCanvasController\(\{[\s\S]{0,240}isAllowed:\s*\(\)\s*=>\s*Boolean\(config\.enabled\)\s*&&\s*Boolean\(config\.prismRim\)/,
    'src/orca-runtime.js 须向 createPrismRimCanvasController 显式传入 isAllowed'
  );

  const { evalJson } = sandbox();
  const r = evalJson(`
    let rafCount = 0;
    const prevRaf = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = () => { rafCount += 1; return rafCount; };
    const runProbe = (opts) => {
      rafCount = 0;
      const box = node('div');
      box.setAttribute('data-ag-cs-prism-box', '1');
      doc.body.appendChild(box);
      const prevQsa = doc.querySelectorAll;
      doc.querySelectorAll = (sel) => (sel.includes('prism-box') ? [box] : []);
      const ctrl = __agPrismRimCanvas.createPrismRimCanvasController({
        isDestroyed: () => false,
        isDarkTheme: () => true,
        motionReduced: () => false,
        getMinFrameGapMs: () => 16,
        getAmbientIntensity: () => 1,
        getAccentTone: () => 'follow',
        canMountRealCanvas: () => true,
        setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
        runGuardedMut: (fn) => fn(),
        ...opts,
      });
      ctrl.mountNewBoxes();
      ctrl.onPointerMove({ clientX: 60, clientY: 60 });
      const scheduled = rafCount;
      ctrl.teardown();
      doc.querySelectorAll = prevQsa;
      box.remove();
      return scheduled;
    };
    const omitted = runProbe({});
    const denied = runProbe({ isAllowed: () => false });
    const allowed = runProbe({ isAllowed: () => true });
    globalThis.requestAnimationFrame = prevRaf;
    return { omitted, denied, allowed };
  `);
  assert.ok(r.omitted > 0, '缺省 isAllowed 时应保持向后兼容允许调度绘制');
  assert.equal(r.denied, 0, 'isAllowed 返回 false 时须抑制流光绘制调度');
  assert.ok(r.allowed > 0, 'isAllowed 返回 true 时须正常调度绘制');
});

test('C3 periodic-2d-view.js：UMD 参数压缩后导出完整、支持 11 语种与 Helium 2He 描述，并保持 model-selector-icon 锚点', () => {
  const { modules, evalJson } = sandbox('src/orca-optics-bridge.js');
  const api = modules['vendor/periodic-picker/periodic-2d-view.js'].__agPeriodic2dView;
  for (const key of ['I18N_PACKS', 'normalizePeriodicLang', 'resolveLocale', 'getI18nPack', 'createPeriodic2dView', 'classifyDirectAuxBadge', 'placeMiniBadge']) {
    assert.ok(Object.hasOwn(api, key), '__agPeriodic2dView 缺少导出 ' + key);
  }
  const r = evalJson(`
    const view = __agPeriodic2dView;
    const locales = Object.keys(view.I18N_PACKS);
    const zhPack = view.getI18nPack('zh-CN');
    const twPack = view.getI18nPack('zh-TW');
    const enPack = view.getI18nPack('en');
    const viPack = view.getI18nPack('vi');
    const ptPack = view.getI18nPack('pt-BR');
    // 验证 placeMiniBadge 在带有 data-testid="model-selector-icon" 的品牌徽标后紧跟插入键帽
    const btn = node('button');
    const glyph = node('span');
    glyph.setAttribute('data-testid', 'model-selector-icon');
    const label = node('span');
    const keycap = node('span');
    btn.querySelector = (sel) => (sel === '[data-testid="model-selector-icon"]' ? glyph : null);
    btn.insertBefore = function (child, ref) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) this.children.splice(idx, 1);
      const refIdx = ref ? this.children.indexOf(ref) : -1;
      child.parentNode = this;
      if (refIdx < 0) this.children.push(child);
      else this.children.splice(refIdx, 0, child);
      return child;
    };
    Object.defineProperty(glyph, 'nextSibling', {
      get() { return btn.children[btn.children.indexOf(glyph) + 1] || null; },
    });
    btn.appendChild(glyph);
    btn.appendChild(label);
    view.placeMiniBadge(btn, keycap);
    return {
      sameGlobalAndWindow: globalThis.__agPeriodic2dView === window.__agPeriodic2dView,
      localeCount: locales.length,
      locales,
      zhHeliumSub: zhPack.elSub[2],
      twHeliumSub: twPack.elSub[2],
      enHeliumSub: enPack.elSub[2],
      viTitle: viPack.pickerAria,
      ptTitle: ptPack.pickerAria,
      placedAfterGlyph: btn.children[0] === glyph && btn.children[1] === keycap && btn.children[2] === label,
      brandPathsPreserved: Object.keys(__orcaPrismOpticsBridge.BRAND_GLYPH_PATHS).sort(),
    };
  `);
  assert.equal(r.sameGlobalAndWindow, true);
  assert.equal(r.localeCount, 11, 'v1.1.1 须覆盖 11 语种');
  assert.ok(r.locales.includes('vi') && r.locales.includes('pt-BR') && r.locales.includes('zh-TW'));
  assert.ok(r.zhHeliumSub && r.twHeliumSub && r.enHeliumSub, '2He Helium 在各语种 elSub 中均须存在');
  assert.ok(r.viTitle && r.ptTitle);
  assert.equal(r.placedAfterGlyph, true, '迷你键帽须紧随 data-testid="model-selector-icon" 徽标插入');
  assert.deepEqual(r.brandPathsPreserved, ['claude', 'deepseek', 'gemini', 'openai', 'zcode']);
});

test('Gemini Helium (2He · 501.6nm)、统一 0·10Ne/0·18Ar/0·2He 编排器徽章与全链路路由无串池适配', () => {
  const { evalJson } = sandbox(
    'src/i18n.js', 'src/orca-host-bridge.js',
    'src/orca-optics-bridge.js',
    'src/quota-pool-router.js',
    'src/compact-advisor.js',
    'src/session-kv-matcher.js',
    'src/stream-telemetry-engine.js',
    'src/telemetry-view-model.js'
  );
  const r = evalJson(`
    const cat = __agPeriodicModelCatalog;
    const hb = __agPeriodicHostBridge;
    const ob = __orcaPrismOpticsBridge;
    const router = __orcaPrismPoolRouter;
    const advisor = __orcaPrismCompactAdvisor;
    const kv = __orcaPrismSessionKv;
    const stream = __orcaPrismStreamTelemetry;
    const view = __orcaPrismTelemetryView;

    const heHigh = cat.parseElementModelLabel({ label: 'Gemini Helium (High)' });
    const heExtra = cat.parseElementModelLabel({ label: 'Gemini 4 Helium (Extra High)' });
    const heGlyph = ob.buildOfficialGlyph('Gemini Helium (High)', 14);
    const hePool = router.resolveActivePoolId('Gemini Helium (High)', 'antigravity', {
      gemini: { id: 'gemini', kind: 'window', available: true },
      claude: { id: 'claude', kind: 'window', available: true },
      codex: { id: 'codex', kind: 'window', available: true },
      'magpie:deepseek': { id: 'magpie:deepseek', kind: 'balance', matchTokens: ['deepseek'], models: ['deepseek/deepseek-chat'] },
    });
    const heCompact = advisor.resolveCompactThresholds({ modelRaw: 'Gemini Helium (High)' });
    const heContextScale = view.resolveContextScale({ modelRaw: 'Gemini Helium (High)' });
    const heKvProvider = kv.inferSourceKind('', 'Gemini Helium (High)');
    const heBareKvProvider = kv.inferSourceKind('', 'Helium');
    const heStreamProvider = stream.normalizeProviderKey('', 'Gemini Helium (High)');
    const heBareStreamProvider = stream.normalizeProviderKey('', 'Helium');

    // 验证 2D 与 3D 周期表挂载与状态切换
    const p2d = __agPeriodic2dPicker.mountPeriodicPicker({ root: globalThis, doc, mode: 'on' });
    const p2dStatus = p2d.getStatus();
    p2d.destroy();
    const p3d = __agPrismPeriodicPickerFactory.mountPeriodicPicker({ root: globalThis, doc, mode: 'on' });
    const p3dStatus = p3d.getStatus();
    p3d.destroy();

    return {
      heHigh: heHigh ? { z: heHigh.slotZ, sym: heHigh.symbol, name: heHigh.name, effort: heHigh.effort } : null,
      heExtra: heExtra ? { z: heExtra.slotZ, sym: heExtra.symbol, effort: heExtra.effort } : null,
      orchCompact: {
        h: hb.formatOrchElementCompactBadge(1),
        he: hb.formatOrchElementCompactBadge(2),
        c: hb.formatOrchElementCompactBadge(6),
        ne: hb.formatOrchElementCompactBadge(10),
        ar: hb.formatOrchElementCompactBadge(18),
      },
      heGlyphBrand: heGlyph.brand,
      heGlyphSvg: heGlyph.html.includes('<svg'),
      hePool,
      heCompactFamily: heCompact.family,
      heCompactAutoLine: heCompact.autoLine,
      heContextFamily: heContextScale.family,
      heKvProvider,
      heBareKvProvider,
      heStreamProvider,
      heBareStreamProvider,
      p2dMode: p2dStatus.rendererMode,
      p3dActive: p3dStatus.status === 'active',
    };
  `);
  assert.deepEqual(r.heHigh, { z: 2, sym: 'He', name: 'Helium', effort: 'high' });
  assert.deepEqual(r.heExtra, { z: 2, sym: 'He', effort: 'xhigh' });
  assert.deepEqual(r.orchCompact, { h: '0·1H', he: '0·2He', c: '0·6C', ne: '0·10Ne', ar: '0·18Ar' });
  assert.equal(r.heGlyphBrand, 'gemini');
  assert.equal(r.heGlyphSvg, true);
  assert.equal(r.hePool, 'gemini', 'Gemini Helium 须路由至 gemini 配额池，禁止串池');
  assert.equal(r.heCompactFamily, 'gemini');
  assert.equal(r.heCompactAutoLine, 512_000);
  assert.equal(r.heContextFamily, 'gemini');
  assert.equal(r.heKvProvider, 'agy');
  assert.equal(r.heBareKvProvider, 'agy');
  assert.equal(r.heStreamProvider, 'agy');
  assert.equal(r.heBareStreamProvider, 'agy');
  assert.equal(r.p2dMode, '2d-dom');
  assert.equal(r.p3dActive, true);

  // 确认 2D/3D 上游样式与源码完整包含 2He 501.6nm 翡翠青碧色板与 Orchestrator(Helium) 桥接
  assert.ok(read('vendor/periodic-picker/periodic-2d-style.js').includes('elDef(2,'), '2D 样式表须包含 2He 色板');
  assert.ok(read('vendor/periodic-picker/keyboard-3d-gl.js').includes('501.6nm'), '3D 键盘着色器须包含 2He 501.6nm 丝带');
  assert.ok(read('src/orca-host-bridge.js').includes("return 'Gemini Helium';"), 'Orca 宿主桥接须识别 Orchestrator (Helium)');
});

test('用户持久化铁律：v2.8.1 升级后 user-config.state.json 全字段 100% 向后兼容零丢失', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-v111-cfg-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const templatePath = path.join(dir, 'config.json');
  const userPath = path.join(dir, 'user-config.state.json');

  // 模拟升级后的默认模板（默认 2D 扁平周期表 standard）
  fs.writeFileSync(templatePath, JSON.stringify(DEFAULT_CONFIG, null, 2) + '\n', 'utf8');
  // 模拟用户在 v2.8.x 已经保存的非默认偏好（含 3D 键盘、自定义桌宠、关闭波纹、嵌套私有扩展字段）
  const legacySaved = {
    enabled: true,
    surfacePreset: 'titanium-dark',
    accentTone: 'cobalt',
    ambientIntensity: 0.72,
    cornerStyle: 'crisp',
    motionLevel: 'standard',
    periodicPickerMode: 'keyboard3d',
    convRipple: false,
    prismRim: false,
    mascot: 'r:c1,w1,d1',
    mascotDock: 'right',
    habitatMode: 'starjar',
    ccProProxy: 'socks5h://127.0.0.1:7890',
    customNested: { keepA: true, keepB: 42 },
  };
  const savedRaw = JSON.stringify(legacySaved, null, 2) + '\n';
  fs.writeFileSync(userPath, savedRaw, 'utf8');

  const merged = readConfig(templatePath, userPath);
  for (const [key, val] of Object.entries(legacySaved)) {
    assert.deepEqual(merged[key], val, '升级读取不得丢失或重置已保存字段: ' + key);
  }
  for (const key of Object.keys(DEFAULT_CONFIG)) {
    assert.ok(key in merged, '缺失默认补齐字段: ' + key);
  }

  // 增量修改单个字段时，旧偏好与嵌套字段保持完整无损
  saveConfig({ accentTone: 'iris' }, templatePath, userPath);
  const afterPatch = readConfig(templatePath, userPath);
  assert.equal(afterPatch.accentTone, 'iris');
  assert.equal(afterPatch.periodicPickerMode, 'keyboard3d');
  assert.equal(afterPatch.surfacePreset, 'titanium-dark');
  assert.equal(afterPatch.convRipple, false);
  assert.equal(afterPatch.prismRim, false);
  assert.equal(afterPatch.ccProProxy, 'socks5h://127.0.0.1:7890');
  assert.deepEqual(afterPatch.customNested, { keepA: true, keepB: 42 });

  // 验证真实注入包读取的是 user-config.state.json 而非模板默认值
  fs.mkdirSync(path.join(dir, 'src'));
  fs.writeFileSync(path.join(dir, 'src', 'bundle-manifest.json'), JSON.stringify({ css: ['src/t.css'], scripts: ['src/t.js'] }));
  fs.writeFileSync(path.join(dir, 'src', 't.css'), 'body{}');
  fs.writeFileSync(path.join(dir, 'src', 't.js'), 'window.__ok = true;');
  const win = {};
  vm.runInNewContext(buildInjectionBundle({ rootDir: dir }), { window: win });
  assert.equal(win.__orcaPrismInitialConfig.periodicPickerMode, 'keyboard3d');
  assert.equal(win.__orcaPrismInitialConfig.surfacePreset, 'titanium-dark');
  assert.equal(win.__orcaPrismInitialConfig.accentTone, 'iris');
  assert.equal(win.__orcaPrismInitialConfig.prismRim, false);
});
