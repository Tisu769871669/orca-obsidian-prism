import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { blobId, describeBytes, inspectVendor, verifyLock } from '../scripts/sync-upstream.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const LOCK = 'upstream-lock.json';
const GATES = ['tests/vendor-contract.test.mjs', 'tests/run-unit.mjs'];
const LEGAL = ['LICENSE', 'NOTICE', 'THIRD_PARTY_NOTICES.md'];

export function checkVendorContract(root = ROOT) {
  const lock = verifyLock(root);
  const { modules, instances, run } = inspectVendor(root);
  const factories = {
    'vendor/motion-engine.js': ['__agMotionEngine', 'spring', 'bindMicroInteractions'],
    'vendor/prism-rim-canvas.js': ['__agPrismRimCanvas', 'createPrismRimCanvasController'],
    'vendor/smooth-caret.js': ['__agPrismSmoothCaret', 'createSmoothCaretController'],
    'vendor/dual-mascot-rig.js': ['__agDualMascotRig', 'mountDualMascotStage'],
    'vendor/vial-core.js': ['__agVialCore', 'mountPhysicalWaterVial'],
    'vendor/crystal-prism-core.js': ['__agCrystalPrismCore', 'mountCrystalPrismBar'],
    'vendor/effort-slider/upstream-client.js': ['AntigravityCodexEffortSlider', 'mountCodexEffortSlider'],
    'vendor/effort-slider/model-sync-helper.js': ['__agPrismModelSync', 'findOpenPanel', 'resolveActiveTrigger', 'syncAllVisibleTriggers'],
    'vendor/periodic-picker/model-catalog.js': ['__agPeriodicModelCatalog', 'parseElementModelLabel'],
    'vendor/periodic-picker/host-bridge.js': ['__agPeriodicHostBridge', 'formatOrchElementCompactBadge'],
    'vendor/periodic-picker/periodic-2d-view.js': ['__agPeriodic2dView', 'createPeriodic2dView', 'classifyDirectAuxBadge', 'placeMiniBadge', 'getI18nPack'],
    'vendor/periodic-picker/periodic-2d-picker.js': ['__agPeriodic2dPicker', 'mountPeriodicPicker'],
    'vendor/periodic-picker/periodic-picker.js': ['__agPrismPeriodicPickerFactory', 'mountPeriodicPicker'],
    'vendor/ripple-core.js': ['__agCsRippleCore', 'createWaveField', 'createGlyphField', 'mountBrandHorizonGlow', 'parseCssColorToRgb'],
    'vendor/conv-aura.js': ['__agPrismConvAura', 'computeConvAuraOptics'],
    'vendor/model-glyph-crystal.js': ['__agPrismModelGlyphCrystal', 'parseModelLabelInfo'],
    'vendor/animated-icons.js': ['__agAnimatedIcons', 'renderGoogleSparkOrbitSvg'],
    'vendor/stream-choreography.js': ['__agPrismStreamChoreography', 'createStreamChoreographyController'],
  };
  for (const [file, [global, ...methods]] of Object.entries(factories)) {
    for (const method of methods) {
      assert.equal(modules[file]?.[global]?.[method]?.[0], 'function', file + ' 缺少 ' + global + '.' + method);
    }
  }

  const picker = ['open', 'close', 'isOpen', 'syncBadges', 'getStatus', 'destroy'];
  const handleMethods = {
    motion: ['unbind'],
    rim: ['onPointerMove', 'mountNewBoxes', 'rescanNow', 'teardown'],
    caretaker: ['teardown'],
    vial: ['setLevel', 'agitate', 'step', 'dispose'],
    mascots: ['setRimLight', 'onUserType', 'setHabitatPreview', 'poke', 'feed', 'dispose'],
    crystal: ['setPointerClient', 'wake', 'step', 'getDebugState', 'dispose'],
    effort: ['refresh', 'unmount'],
    picker2d: picker,
    picker3d: picker,
    glow: ['resize', 'draw', 'dispose'],
    wave: ['disturb', 'skimmer', 'advance', 'active'],
    glyph: ['resize', 'draw', 'triggerLiftoffBurst', 'invalidate', 'busy', 'isContextLost', 'dispose'],
  };
  for (const [handle, methods] of Object.entries(handleMethods)) {
    for (const method of methods) {
      assert.equal(instances[handle]?.[method]?.[0], 'function', handle + ' 实例缺少 ' + method);
    }
  }

  const behavior = JSON.parse(run(`
    const { wave, glyph, glow, crystal, vial, effort } = probes;
    wave.disturb(2, 1);
    wave.skimmer(1, 1, 0.5);
    wave.advance(0.024, 12);
    const waveEnergy = Array.from(wave.height).some((height) => Number.isFinite(height) && height !== 0);
    const burst = glyph.triggerLiftoffBurst(0.5, 0.45);
    const resized = glyph.resize(5, 4, __agCsRippleCore.createWaveField(5, 4), 1);
    const ink = __agCsRippleCore.parseCssColorToRgb('#aabbcc');
    glyph.invalidate();
    glyph.draw(100, { dark: true, ink, wave: [64, 128, 192], fontFamily: 'monospace' }, false);
    glow.resize(320, 80, 1);
    glow.draw(100, { dark: true, width: 320, height: 80, prism: 0.5 });
    const cellDimensions = [__agCsRippleCore.RIPPLE.cellWidth, __agCsRippleCore.RIPPLE.cellHeight];
    const style = __agPrismConvAura.computeConvAuraOptics('idle', 0, 100, true, false, {}, 'subtle');
    const model = __agPrismModelGlyphCrystal.parseModelLabelInfo('Gemini 3 Pro (High)');
    const neon = __agPeriodicModelCatalog.parseElementModelLabel({ label: 'Gemini 4 Neon XHigh' });
    const helium = __agPeriodicModelCatalog.parseElementModelLabel({ label: 'Gemini Helium (High)' });
    const unknownElem = __agPeriodicModelCatalog.parseElementModelLabel({ label: 'Unknown Custom Model' });
    const orchBadges = [2, 10, 18].map((z) => __agPeriodicHostBridge.formatOrchElementCompactBadge(z));
    const i18nLocales = Object.keys(__agPeriodic2dView.I18N_PACKS || {});
    const svg = __agAnimatedIcons.renderGoogleSparkOrbitSvg({ size: 14, tier: 'high' });
    const picker3dActive = probes.picker3d.getStatus().status === 'active';
    const result = {
      waveEnergy, burst, resized, cellDimensions, ink, glyphMode: glyph.mode, glowMode: glow.mode,
      crystalMode: crystal.getDebugState().rendererMode,
      aura: Boolean(style && typeof style === 'object'), brand: model.brand, svg: svg.includes('<svg'),
      neonBadge: neon ? String(neon.slotZ) + neon.symbol : null,
      heliumBadge: helium ? String(helium.slotZ) + helium.symbol : null,
      orchBadges,
      hasViAndPtBr: i18nLocales.includes('vi') && i18nLocales.includes('pt-BR'),
      unknownElemIsNull: unknownElem === null,
      picker3dActive,
    };
    vial.setLevel(0.4); vial.agitate(0.95); vial.step(0.016);
    crystal.setPointerClient(15, 12); crystal.wake(); crystal.step(0.016);
    effort.refresh(); effort.unmount(); vial.dispose(); crystal.dispose(); glyph.dispose(true); glow.dispose();
    probes.picker3d.destroy();
    const picker2d = __agPeriodic2dPicker.mountPeriodicPicker({ root: globalThis, doc, mode: 'on' });
    result.picker2dMode = picker2d.getStatus().rendererMode;
    picker2d.destroy();
    JSON.stringify(result);
  `, 'bridge-contract-probe.js'));

  assert.equal(behavior.waveEnergy, true, '波场必须接收扰动、掠过及步进');
  assert.equal(behavior.burst, true, '字符场必须接收归一化坐标点火');
  assert.equal(behavior.resized, true, '字符场必须接收新网格、波场和 DPR');
  assert.ok(behavior.cellDimensions.every((value) => Number.isFinite(value) && value > 0));
  assert.deepEqual(behavior.ink, [170, 187, 204]);
  assert.equal(behavior.glyphMode, '2d');
  assert.equal(behavior.glowMode, '2d');
  assert.equal(behavior.crystalMode, '2d');
  assert.equal(behavior.aura, true);
  assert.equal(behavior.brand, 'gemini');
  assert.equal(behavior.neonBadge, '10Ne');
  assert.equal(behavior.heliumBadge, '2He');
  assert.deepEqual(behavior.orchBadges, ['0·2He', '0·10Ne', '0·18Ar']);
  assert.equal(behavior.hasViAndPtBr, true);
  assert.equal(behavior.unknownElemIsNull, true);
  assert.equal(behavior.svg, true);
  assert.equal(behavior.picker3dActive, true);
  assert.equal(behavior.picker2dMode, '2d-dom');
  return { files: lock.files.length, factories: Object.keys(factories).length, instances: Object.keys(handleMethods).length };
}

function git(repo, ...args) {
  return execFileSync('git', args, { cwd: repo, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function put(root, file, bytes) {
  const target = path.join(root, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, bytes);
}

const baseApi = 'globalThis.__agFixtureEngine = { mount(canvas, options = {}) { return 1; } };\n';

function fixture(t) {
  const tmp = path.resolve(os.tmpdir());
  const dir = fs.mkdtempSync(path.join(tmp, 'Prism 上游同步-'));
  assert.equal(path.dirname(path.resolve(dir)), tmp);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const local = path.join(dir, 'local');
  const upstream = path.join(dir, 'upstream');
  for (const repo of [local, upstream]) {
    fs.mkdirSync(repo);
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'config', 'user.name', 'Prism Fixture');
    git(repo, 'config', 'user.email', 'prism-fixture@example.invalid');
    git(repo, 'config', 'core.autocrlf', 'false');
  }
  put(upstream, 'engine.js', baseApi);
  put(upstream, 'README.md', '基础说明\n');
  for (const file of LEGAL) {
    put(upstream, file, '上游 GPL 声明 ' + file + '\n');
    put(local, file, '本地 GPL 归属 ' + file + '\n');
  }
  const commitUpstream = () => {
    git(upstream, 'add', '.');
    git(upstream, 'commit', '-qm', 'fixture upstream');
    return git(upstream, 'rev-parse', 'HEAD');
  };
  const sha = commitUpstream();
  put(local, 'vendor/engine.js', baseApi);
  put(local, 'src/bundle-manifest.json', JSON.stringify({ css: [], scripts: ['vendor/engine.js'] }));
  put(local, 'scripts/sync-upstream.mjs', fs.readFileSync(path.join(ROOT, 'scripts/sync-upstream.mjs')));
  put(local, GATES[0], `
    import assert from 'node:assert/strict';
    import { inspectVendor, verifyLock } from '../scripts/sync-upstream.mjs';
    verifyLock();
    const { run } = inspectVendor(process.cwd());
    assert.ok(run('__agFixtureEngine.mount({}, {}) > 0'), 'fixture instance behavior');
  `);
  put(local, GATES[1], 'import fs from "node:fs";\nif (fs.existsSync("fail-gate")) process.exitCode = 2;\n');
  const files = [...LEGAL, 'vendor/engine.js'].map((localPath) => ({
    upstreamPath: localPath.replace(/^vendor\//, ''), localPath, ...describeBytes(fs.readFileSync(path.join(local, localPath))),
  }));
  const upstreamTree = Object.fromEntries(['engine.js', 'README.md', ...LEGAL].map((file) =>
    [file, blobId(fs.readFileSync(path.join(upstream, file)))]));
  put(local, LOCK, JSON.stringify({ upstream: { repository: 'fixture', tag: 'v1', sha }, files, upstreamTree }));
  git(local, 'add', '.');
  git(local, 'commit', '-qm', 'fixture local');
  const head = () => git(local, 'rev-parse', 'HEAD');
  const branch = () => git(local, 'branch', '--show-current');
  const clean = () => git(local, 'status', '--porcelain=v1', '--untracked-files=all') === '';
  const invoke = (mode, extra = [], source = upstream) => {
    const result = spawnSync(process.execPath, ['./scripts/sync-upstream.mjs', mode, '--upstream-dir', source, ...extra], {
      cwd: local, encoding: 'utf8', windowsHide: true,
    });
    return { status: result.status, json: JSON.parse(result.stdout), stderr: result.stderr };
  };
  return { dir, local, upstream, commitUpstream, sha, head, branch, clean, invoke };
}

function afterRollback(f, branch, head, originalLock) {
  assert.equal(f.branch(), 'main');
  assert.equal(f.head(), head);
  assert.equal(git(f.local, 'branch', '--list', branch), '');
  assert.equal(f.clean(), true);
  assert.deepEqual(fs.readFileSync(path.join(f.local, LOCK)), originalLock);
  assert.equal(fs.readFileSync(path.join(f.local, 'vendor/engine.js'), 'utf8'), baseApi);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  test('实测桥接层使用的上游全局 API、挂载实例、波场/字符场与全量锁文件', () => {
    const coverage = checkVendorContract();
    assert.ok(coverage.files > 20);
    assert.ok(coverage.factories >= 13);
  });

  test('check 区分基线与 A 级文档变化，普通目录和 Git 来源均返回真实路径', (t) => {
    const f = fixture(t);
    assert.deepEqual(f.invoke('--check').json, { upToDate: true, localSha: f.sha, remoteSha: f.sha, changedFiles: [] });
    const extracted = path.join(f.dir, 'extract');
    fs.mkdirSync(extracted);
    for (const file of ['engine.js', 'README.md', ...LEGAL]) {
      put(extracted, file, fs.readFileSync(path.join(f.upstream, file)));
    }
    assert.equal(f.invoke('--check', [], extracted).json.upToDate, true);
    put(extracted, 'README.md', '普通目录文档变更\n');
    const plain = f.invoke('--triage', [], extracted).json;
    assert.equal(plain.level, 'A');
    assert.equal(plain.changedFiles[0].upstreamPath, 'README.md');
    assert.notEqual(plain.remoteSha, f.sha);
    put(f.upstream, 'README.md', 'Git 上游文档变更\n');
    const remote = f.commitUpstream();
    const report = f.invoke('--triage').json;
    assert.equal(report.level, 'A');
    assert.equal(report.remoteSha, remote);
    assert.deepEqual(report.changedFiles, [{ upstreamPath: 'README.md', status: 'modified', localPath: null, kind: 'other' }]);
  });

  test('B 级试运行无写入，实际同步新建分支、通过两道门禁并保留本地 GPL 归属', (t) => {
    const f = fixture(t);
    const original = f.head();
    const revised = baseApi.replace('return 1', 'return 2');
    put(f.upstream, 'engine.js', revised);
    put(f.upstream, 'NOTICE', '更新后的上游 GPL 说明\n');
    const remote = f.commitUpstream();
    const dry = f.invoke('--sync', ['--dry-run']);
    assert.equal(dry.status, 0);
    assert.equal(dry.json.level, 'B');
    assert.equal(dry.json.dryRun, true);
    assert.equal(f.head(), original);
    assert.equal(f.clean(), true);

    const result = f.invoke('--sync', ['--branch', 'sync/fixture']);
    assert.equal(result.status, 0);
    assert.equal(result.json.synced, true);
    assert.equal(result.json.commit, f.head());
    assert.equal(f.branch(), 'sync/fixture');
    assert.equal(git(f.local, 'rev-parse', 'main'), original);
    assert.equal(f.clean(), true);
    assert.equal(fs.readFileSync(path.join(f.local, 'vendor/engine.js'), 'utf8'), revised);
    const notice = fs.readFileSync(path.join(f.local, 'NOTICE'), 'utf8');
    assert.match(notice, /本地 GPL 归属 NOTICE/);
    assert.match(notice, /更新后的上游 GPL 说明/);
    assert.equal(verifyLock(f.local).upstream.sha, remote);
    assert.equal(f.invoke('--check').json.upToDate, true);
  });

  test('C 级拦截新增、删除模块及导出签名变动，禁止创建同步分支', (t) => {
    const f = fixture(t);
    const original = f.head();
    const requireC = (needle) => {
      const result = f.invoke('--sync');
      assert.equal(result.status, 1);
      assert.equal(result.json.level, 'C');
      assert.ok(result.json.blockers.some((item) => item.includes(needle)));
      assert.equal(git(f.local, 'branch', '--list', 'sync/*'), '');
      assert.equal(f.branch(), 'main');
      assert.equal(f.head(), original);
      assert.equal(f.clean(), true);
    };
    put(f.upstream, 'extra.js', 'globalThis.__agExtra = {};\n');
    f.commitUpstream();
    requireC('added: extra.js');
    fs.rmSync(path.join(f.upstream, 'extra.js'));
    fs.rmSync(path.join(f.upstream, 'engine.js'));
    f.commitUpstream();
    requireC('deleted: engine.js');
    put(f.upstream, 'engine.js', baseApi.replace('options = {}', 'options = null'));
    f.commitUpstream();
    requireC('__agFixtureEngine.mount');
    put(f.upstream, 'engine.js', 'globalThis.__agFixtureEngine = {};\n');
    f.commitUpstream();
    requireC('__agFixtureEngine.mount');
  });

  test('签名不变但契约失败时回滚全部同步文件并删除失败分支', (t) => {
    const f = fixture(t);
    const original = f.head();
    const lock = fs.readFileSync(path.join(f.local, LOCK));
    put(f.upstream, 'engine.js', baseApi.replace('return 1', 'return -1'));
    f.commitUpstream();
    const result = f.invoke('--sync', ['--branch', 'sync/failing-contract']);
    assert.equal(result.status, 1);
    assert.equal(result.json.level, 'B');
    assert.equal(result.json.rolledBack, true);
    assert.match(result.json.error, /vendor-contract\.test\.mjs/);
    afterRollback(f, 'sync/failing-contract', original, lock);
  });

  test('全量单测门禁失败同样回滚，脏工作区拒绝同步与试运行', (t) => {
    const f = fixture(t);
    put(f.local, 'fail-gate', '模拟门禁失败\n');
    put(f.upstream, 'engine.js', baseApi.replace('return 1', 'return 2'));
    f.commitUpstream();
    for (const flags of [[], ['--dry-run']]) {
      const dirty = f.invoke('--sync', flags);
      assert.equal(dirty.status, 1);
      assert.match(dirty.json.error, /工作区有未提交变更/);
    }
    git(f.local, 'add', 'fail-gate');
    git(f.local, 'commit', '-qm', 'fixture failing gate');
    const original = f.head();
    const lock = fs.readFileSync(path.join(f.local, LOCK));
    const result = f.invoke('--sync', ['--branch', 'sync/failing-unit']);
    assert.equal(result.status, 1);
    assert.equal(result.json.rolledBack, true);
    assert.match(result.json.error, /run-unit\.mjs/);
    afterRollback(f, 'sync/failing-unit', original, lock);
  });
  const tagUpstream = (f, name) => git(f.upstream, 'tag', '-a', name, '-m', 'fixture ' + name);
  const registerAdaptation = (f, entry) => {
    put(f.local, 'upstream-adaptations.json', JSON.stringify({ schemaVersion: 1, adaptations: [entry] }, null, 2) + '\n');
    git(f.local, 'add', 'upstream-adaptations.json');
    git(f.local, 'commit', '-qm', 'fixture adaptation');
  };

  test('--tag/--sha 精确锁定：拒绝 HEAD 漂移、缺失或错指 tag、半截 SHA 与普通目录来源', (t) => {
    const f = fixture(t);
    put(f.upstream, 'README.md', '稳定版文档\n');
    const stable = f.commitUpstream();
    tagUpstream(f, 'v2');
    const ok = f.invoke('--check', ['--tag', 'v2', '--sha', stable]);
    assert.equal(ok.status, 0);
    assert.equal(ok.json.remoteSha, stable);
    assert.equal(ok.json.remoteTag, 'v2');
    assert.equal(ok.json.localTag, 'v1');
    assert.equal(ok.json.upToDate, false);

    put(f.upstream, 'README.md', '稳定版之后的新提交\n');
    const drift = f.commitUpstream();
    const moved = f.invoke('--check', ['--tag', 'v2', '--sha', stable]);
    assert.equal(moved.status, 1);
    assert.match(moved.json.error, /拒绝漂移/);
    const wrongTag = f.invoke('--triage', ['--tag', 'v2', '--sha', drift]);
    assert.equal(wrongTag.status, 1);
    assert.match(wrongTag.json.error, /tag v2 不存在或未指向锁定 SHA/);
    assert.match(f.invoke('--check', ['--tag', 'v9', '--sha', drift]).json.error, /tag v9 不存在/);
    assert.match(f.invoke('--check', ['--tag', 'v2']).json.error, /必须同时提供/);
    assert.match(f.invoke('--check', ['--tag', 'v2', '--sha', drift.slice(0, 12)]).json.error, /40 位完整/);

    const extracted = path.join(f.dir, 'extract-pinned');
    fs.mkdirSync(extracted);
    for (const file of ['engine.js', 'README.md', ...LEGAL]) put(extracted, file, fs.readFileSync(path.join(f.upstream, file)));
    const plain = f.invoke('--check', ['--tag', 'v2', '--sha', drift], extracted);
    assert.equal(plain.status, 1);
    assert.match(plain.json.error, /普通目录无法校验提交身份/);
  });

  test('C 级变更须对锁定 tag+SHA 逐条登记适配，新增上游模块落入 vendor 并写入锁文件', (t) => {
    const f = fixture(t);
    put(f.upstream, 'engine.js', baseApi.replace('options = {}', 'options = {}, extra = 0'));
    const helper = 'globalThis.__agFixtureHelper = { ping() { return 1; } };\n';
    put(f.upstream, 'helper.js', helper);
    const stable = f.commitUpstream();
    tagUpstream(f, 'v2');
    const pin = ['--tag', 'v2', '--sha', stable];
    const expected = ['added: helper.js', 'vendor/engine.js.__agFixtureEngine.mount'];
    const accepted = { [expected[0]]: '新增辅助模块按上游原样落入 vendor', [expected[1]]: '新增可选尾参，桥接层调用不受影响' };

    const blocked = f.invoke('--sync', pin);
    assert.equal(blocked.status, 1);
    assert.equal(blocked.json.level, 'C');
    assert.deepEqual(blocked.json.blockers, expected);
    assert.match(blocked.json.error, /逐条登记/);

    const entry = { tag: 'v2', sha: stable, acceptedBlockers: { [expected[0]]: accepted[expected[0]] }, addedFiles: { 'helper.js': 'vendor/helper.js' } };
    registerAdaptation(f, entry);
    const partial = f.invoke('--sync', pin);
    assert.equal(partial.status, 1);
    assert.deepEqual(partial.json.adaptation.unresolved, [expected[1]]);
    assert.match(partial.json.error, /未登记适配/);

    registerAdaptation(f, { ...entry, acceptedBlockers: { ...accepted, 'vendor/engine.js.__agFixtureEngine.ghost': '多余登记' } });
    assert.match(f.invoke('--sync', pin).json.error, /适配登记与实际 C 级变更不一致/);

    registerAdaptation(f, { ...entry, acceptedBlockers: accepted, addedFiles: {} });
    assert.deepEqual(f.invoke('--sync', pin).json.adaptation.unresolved, [expected[0]]);

    registerAdaptation(f, { ...entry, acceptedBlockers: accepted });
    const unpinned = f.invoke('--sync');
    assert.equal(unpinned.status, 1);
    assert.equal(unpinned.json.adaptation, undefined);
    assert.equal(f.branch(), 'main');

    const original = f.head();
    const result = f.invoke('--sync', [...pin, '--branch', 'sync/fixture-v2']);
    assert.equal(result.status, 0, JSON.stringify(result.json));
    assert.equal(result.json.synced, true);
    assert.equal(result.json.adaptation.accepted, 2);
    assert.equal(f.branch(), 'sync/fixture-v2');
    assert.equal(git(f.local, 'rev-parse', 'main'), original);
    assert.equal(git(f.local, 'log', '-1', '--format=%s'), 'chore(prism): sync upstream v2 ' + stable.slice(0, 12));
    assert.equal(f.clean(), true);
    assert.equal(fs.readFileSync(path.join(f.local, 'vendor/helper.js'), 'utf8'), helper);
    const lock = verifyLock(f.local);
    assert.deepEqual(lock.upstream, { repository: 'fixture', tag: 'v2', sha: stable });
    assert.ok(lock.files.some((file) => file.upstreamPath === 'helper.js' && file.localPath === 'vendor/helper.js'));
    assert.deepEqual(lock.files.map((file) => file.localPath), [...lock.files.map((file) => file.localPath)].sort());
    const after = f.invoke('--check', pin);
    assert.equal(after.json.upToDate, true);
    assert.equal(after.json.localTag, 'v2');
  });

  test('含新增模块的同步门禁失败时删除新增文件与空目录、回滚锁文件并删除失败分支', (t) => {
    const f = fixture(t);
    put(f.local, 'fail-gate', '模拟门禁失败\n');
    git(f.local, 'add', 'fail-gate');
    git(f.local, 'commit', '-qm', 'fixture failing gate');
    put(f.upstream, 'helper.js', 'globalThis.__agFixtureHelper = {};\n');
    const stable = f.commitUpstream();
    tagUpstream(f, 'v2');
    registerAdaptation(f, {
      tag: 'v2', sha: stable,
      acceptedBlockers: { 'added: helper.js': '新增辅助模块' },
      addedFiles: { 'helper.js': 'vendor/nested/helper.js' },
    });
    const original = f.head();
    const lock = fs.readFileSync(path.join(f.local, LOCK));
    const result = f.invoke('--sync', ['--tag', 'v2', '--sha', stable, '--branch', 'sync/failing-added']);
    assert.equal(result.status, 1);
    assert.equal(result.json.rolledBack, true, JSON.stringify(result.json));
    assert.match(result.json.error, /run-unit\.mjs/);
    assert.equal(fs.existsSync(path.join(f.local, 'vendor/nested')), false);
    afterRollback(f, 'sync/failing-added', original, lock);
  });
}
