import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const LOCK = 'upstream-lock.json';
const LEGAL = ['LICENSE', 'NOTICE', 'THIRD_PARTY_NOTICES.md'];
const JS = /\.[cm]?js$/i;
const sort = (items) => [...items].sort();
const hash = (bytes, algorithm = 'sha256') => createHash(algorithm).update(bytes).digest('hex');
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const git = (cwd, args, binary = false) => execFileSync('git', args, {
  cwd, encoding: binary ? null : 'utf8', maxBuffer: 32 * 1024 * 1024, windowsHide: true,
  stdio: ['ignore', 'pipe', 'pipe'],
});

function canonical(bytes) {
  const text = bytes.toString('utf8');
  return text.includes('\0') || !Buffer.from(text).equals(bytes)
    ? bytes : Buffer.from(text.replace(/\r\n/g, '\n'));
}

export function describeBytes(bytes) {
  const result = { sha256: hash(bytes), bytes: bytes.length };
  const lf = canonical(bytes);
  if (!lf.includes(0) && Buffer.from(lf.toString('utf8')).equals(lf)) {
    const crlf = Buffer.from(lf.toString('utf8').replace(/\n/g, '\r\n'));
    const other = bytes.equals(lf) ? crlf : lf;
    if (!bytes.equals(other)) result.alternateCheckout = { sha256: hash(other), bytes: other.length };
  }
  return result;
}

export function blobId(bytes) {
  return createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
}

function scopedPath(root, name) {
  assert.equal(typeof name, 'string');
  assert.ok(name && !/[\\:\0]/.test(name) && name.split('/').every((part) => part && part !== '.' && part !== '..'),
    '非法相对路径 ' + name);
  return path.join(root, ...name.split('/'));
}

function scanFiles(root, directory = '') {
  const dir = directory ? scopedPath(root, directory) : root;
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((item) => {
    const file = (directory ? directory + '/' : '') + item.name;
    if (item.isFile()) return item.name === '.git' ? [] : [file];
    if (item.isDirectory() && !['.git', 'node_modules'].includes(item.name)) return scanFiles(root, file);
    return [];
  });
}

export function verifyLock(root = ROOT, lock = readJson(path.join(root, LOCK))) {
  const actual = sort([...scanFiles(root, 'vendor'), ...LEGAL]);
  assert.deepEqual(sort(lock.files.map((file) => file.localPath)), actual, '锁文件必须覆盖全部 vendor 与声明文件');
  assert.equal(new Set(lock.files.map((file) => file.upstreamPath)).size, actual.length, '上游路径重复');
  for (const file of lock.files) {
    const bytes = fs.readFileSync(scopedPath(root, file.localPath));
    const digest = hash(bytes);
    assert.ok([file, file.alternateCheckout].some((entry) => entry?.sha256 === digest && entry.bytes === bytes.length),
      file.localPath + ' 的 SHA256 或字节数与锁文件不一致');
    assert.match(lock.upstreamTree[file.upstreamPath] || '', /^[a-f0-9]{40,64}$/);
  }
  const manifest = readJson(path.join(root, 'src', 'bundle-manifest.json'));
  for (const file of [...manifest.css, ...manifest.scripts].filter((name) => name.startsWith('vendor/'))) {
    assert.ok(actual.includes(file), '注入清单引用未锁定资源 ' + file);
  }
  return lock;
}

function upstreamSnapshot(root, lock) {
  if (fs.existsSync(path.join(root, '.git'))) {
    assert.equal(git(root, ['rev-parse', '--show-prefix']).trim(), '', '--upstream-dir 必须指向上游仓库根目录');
    assert.equal(git(root, ['status', '--porcelain=v1', '--untracked-files=all']).trim(), '',
      '上游 Git 工作区有未提交变更');
    const sha = git(root, ['rev-parse', '--verify', 'HEAD']).trim();
    const records = git(root, ['ls-tree', '-rz', sha]).split('\0').filter(Boolean);
    const objects = Object.fromEntries(records.map((record) => {
      const tab = record.indexOf('\t');
      return [record.slice(tab + 1), record.slice(0, tab).split(' ').at(-1)];
    }));
    return { sha, objects, read: (name) => git(root, ['cat-file', 'blob', sha + ':' + name], true) };
  }
  const read = (name) => canonical(fs.readFileSync(scopedPath(root, name)));
  const objects = Object.fromEntries(sort(scanFiles(root)).map((file) => [file, blobId(read(file))]));
  const unchanged = objectDiff(lock.upstreamTree, objects).length === 0;
  return { sha: unchanged ? lock.upstream.sha : hash(JSON.stringify(objects)), objects, read };
}

function objectDiff(before, after) {
  return sort(new Set([...Object.keys(before), ...Object.keys(after)])).flatMap((name) => {
    if (before[name] === after[name]) return [];
    return [{ upstreamPath: name, status: !Object.hasOwn(before, name) ? 'added' : !Object.hasOwn(after, name) ? 'deleted' : 'modified' }];
  });
}

function isNewModule(name, files) {
  if (!JS.test(name)) return false;
  if (!name.includes('/')) return true;
  return files.some(({ upstreamPath }) => upstreamPath.startsWith('vendor/')
    && name.startsWith(path.posix.dirname(upstreamPath) + '/'));
}

const READ_API = 'JSON.stringify(Object.fromEntries(Object.entries(globalThis)'
  + '.filter(([name]) => /^(__ag|AntigravityCodexEffortSlider$)/.test(name))'
  + '.map(([name, value]) => [name, describe(value)])))';

const VM_BOOT = `
  globalThis.window = globalThis;
  globalThis.__agCodexEffortSliderDisableAutoBoot = true;
  globalThis.setTimeout = globalThis.setInterval = globalThis.requestAnimationFrame = () => 0;
  globalThis.clearTimeout = globalThis.clearInterval = globalThis.cancelAnimationFrame = () => {};
  const describe = (value) => {
    if (typeof value === 'function') return { type: 'function', source: Function.prototype.toString.call(value) };
    if (!value || typeof value !== 'object') return { type: typeof value };
    return Object.fromEntries(Object.entries(Object.getOwnPropertyDescriptors(value)).map(([name, prop]) => [
      name, typeof prop.value === 'function' ? describe(prop.value) : { type: prop.get ? 'getter' : typeof prop.value },
    ]));
  };
`;

const VM_DOM = `
globalThis.addEventListener = globalThis.removeEventListener = () => {};
globalThis.performance = {now:()=>100};
const gradient=()=>({addColorStop(){}});
const imageData = (width, height) => ({ data: new Uint8ClampedArray(width * height * 4), width, height });
const context2d = new Proxy({
  createLinearGradient: gradient,
  createRadialGradient: gradient,
  measureText: (text) => ({ width: text.length * 8 }),
  getImageData: (_x, _y, width, height) => imageData(width, height),
  createImageData: imageData,
}, {
  get: (target, key) => target[key] ?? (() => {}),
});
function node(tag) {
  const attrs = new Map();
  return {
    tagName: tag.toUpperCase(), ownerDocument: globalThis.document, nodeType: 1, isConnected: true,
    children: [], dataset: {}, clientWidth: 320, clientHeight: 200, width: 320, height: 200,
    style: {setProperty(){}, removeProperty(){}}, classList: {add(){}, remove(){}, toggle(){}, contains(){return false}},
    getContext(type) { return type === '2d' ? context2d : null; },
    setAttribute(key,value) { attrs.set(key, String(value)); }, getAttribute(key) { return attrs.get(key) ?? null; },
    hasAttribute(key) { return attrs.has(key); }, removeAttribute(key) { attrs.delete(key); },
    replaceChildren() { this.children=[]; }, appendChild(child) { this.children.push(child); child.parentNode=this; return child; },
    removeChild(child) { this.children=this.children.filter((el)=>el!==child); return child; },
    remove() { this.parentNode?.removeChild(this); },
    addEventListener(){}, removeEventListener(){}, querySelector(){return null}, querySelectorAll(){return []},
    getBoundingClientRect(){return {width:320,height:200,x:0,y:0,top:0,left:0,bottom:200,right:320}},
    matches(){return false}, closest(){return null}, contains(){return false},
  };
}
const doc = globalThis.document = {createElement:node, createElementNS:(_,tag)=>node(tag), defaultView: globalThis,
  getElementById(){return null}, querySelector(){return null}, querySelectorAll(){return []},
  addEventListener(){}, removeEventListener(){},
};
doc.documentElement=node('html');doc.body=node('body');doc.head=node('head');
globalThis.getComputedStyle=()=>({getPropertyValue(){return ''}});
const wiring = {isDestroyed:()=>false,isEnabled:()=>true,runGuardedMut:(fn)=>fn(),setAttrIfChanged(){},motionReduced:()=>false,isDarkTheme:()=>true};
`;

const INSTANCE_PROBES = {
  motion: ['__agMotionEngine', '__agMotionEngine.bindMicroInteractions(doc, { cooldownMs: 120 })'],
  rim: ['__agPrismRimCanvas', '__agPrismRimCanvas.createPrismRimCanvasController(wiring)'],
  caretaker: ['__agPrismSmoothCaret', '__agPrismSmoothCaret.createSmoothCaretController(wiring)'],
  vial: ['__agVialCore', '__agVialCore.mountPhysicalWaterVial(node("canvas"), { getState: () => ({ fill: 0.3, camp: "gemini" }) })'],
  mascots: ['__agDualMascotRig', '__agDualMascotRig.mountDualMascotStage(node("div"), {})'],
  crystal: ['__agCrystalPrismCore', '__agCrystalPrismCore.mountCrystalPrismBar(node("canvas"), { force2D: true, getState: () => ({ isDark: true, prismStrength: 1 }) })'],
  effort: ['AntigravityCodexEffortSlider', 'AntigravityCodexEffortSlider.mountCodexEffortSlider({ container: node("div"), document: doc, window: globalThis })'],
  picker2d: ['__agPeriodic2dPicker', '__agPeriodic2dPicker.mountPeriodicPicker({ root: globalThis, doc, mode: "on" })'],
  picker3d: ['__agPrismPeriodicPickerFactory', '__agPrismPeriodicPickerFactory.mountPeriodicPicker({ root: globalThis, doc, mode: "on" })'],
  glow: ['__agCsRippleCore', '__agCsRippleCore.mountBrandHorizonGlow(node("canvas"), { force2D: true })'],
  wave: ['__agCsRippleCore', '__agCsRippleCore.createWaveField(4, 3, () => 0.5)'],
  glyph: ['__agCsRippleCore', '__agCsRippleCore.createGlyphField(node("canvas"), 4, 3, probes.wave, { force2D: true })'],
};

function probeInstances(run) {
  run(VM_DOM + '\nconst probes = {};', 'vendor-probe.js');
  for (const [key, [name, expression]] of Object.entries(INSTANCE_PROBES)) {
    run('if (globalThis.' + name + ') probes.' + key + ' = ' + expression + ';', 'vendor-probe-' + key + '.js');
  }
  return cleanApi(JSON.parse(run('JSON.stringify(Object.fromEntries(Object.entries(probes).map(([k, v]) => [k, describe(v)])))',
    'vendor-probe.js')));
}

function signature(source) {
  // 保留参数顺序、默认值与解构结构，忽略空白和注释。
  const tokens = source.match(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|=>|[\w$]+|[^\s]/g) || [];
  const code = tokens.filter((token) => !token.startsWith('//') && !token.startsWith('/*'));
  const arrow = code.indexOf('=>');
  const paren = code.indexOf('(');
  if (arrow >= 0 && (paren < 0 || arrow < paren)) return code.slice(0, arrow).join(' ');
  assert.ok(paren >= 0, '无法读取导出函数签名');
  let depth = 0;
  let end = paren;
  for (; end < code.length; end += 1) {
    if (code[end] === '(') depth += 1;
    if (code[end] === ')' && --depth === 0) break;
  }
  return code.slice(paren + 1, end).join(' ');
}

function cleanApi(snapshot) {
  return Object.fromEntries(Object.entries(snapshot).map(([name, entry]) => [
    name, entry.type ? normalize(entry) : Object.fromEntries(Object.entries(entry).map(([member, value]) => [member, normalize(value)])),
  ]));
}

function normalize(value) {
  return value.type === 'function' ? ['function', signature(value.source)] : [value.type];
}

export function inspectVendor(root, readSource = (name) => fs.readFileSync(scopedPath(root, name), 'utf8')) {
  const vmOptions = { timeout: 1000 };
  const context = vm.createContext(Object.create(null), {
    codeGeneration: { strings: false, wasm: false }, microtaskMode: 'afterEvaluate',
  });
  const run = (code, filename) => vm.runInContext(code, context, { ...vmOptions, filename });
  run(VM_BOOT, 'vendor-probe.js');
  const manifest = readJson(path.join(root, 'src', 'bundle-manifest.json'));
  const modules = {};
  let last = {};
  for (const name of manifest.scripts.filter((file) => file.startsWith('vendor/'))) {
    run(String(readSource(name)), name);
    const snapshot = cleanApi(JSON.parse(run(READ_API, 'vendor-probe.js')));
    modules[name] = Object.fromEntries(Object.entries(snapshot).filter(([global, value]) =>
      JSON.stringify(last[global]) !== JSON.stringify(value)));
    last = snapshot;
  }
  return { modules, instances: probeInstances(run), run };
}

function compareApis(before, target, symbol = '') {
  if (Array.isArray(before)) return JSON.stringify(before) === JSON.stringify(target) ? [] : [symbol];
  return Object.entries(before).flatMap(([key, value]) => {
    const name = symbol ? symbol + '.' + key : key;
    return target && Object.hasOwn(target, key) ? compareApis(value, target[key], name) : [name];
  });
}

function inspectChanges(lock, upstream) {
  const index = new Map(lock.files.map((item) => [item.upstreamPath, item]));
  const changedFiles = objectDiff(lock.upstreamTree, upstream.objects).map((change) => {
    const file = index.get(change.upstreamPath);
    return { ...change, localPath: file?.localPath ?? null, kind: file?.localPath.startsWith('vendor/') ? 'vendor'
      : file ? 'legal' : change.status === 'added' && isNewModule(change.upstreamPath, lock.files) ? 'vendor' : 'other' };
  });
  const report = {
    upToDate: changedFiles.length === 0 && upstream.sha === lock.upstream.sha,
    localSha: lock.upstream.sha, remoteSha: upstream.sha, changedFiles,
  };
  return report;
}

function triage(root, report, upstream) {
  const blockers = [];
  const protectedFiles = report.changedFiles.filter((file) => file.kind !== 'other');
  for (const entry of protectedFiles) {
    if (entry.status !== 'modified') blockers.push(entry.status + ': ' + entry.upstreamPath);
  }
  if (protectedFiles.some(({ kind }) => kind === 'vendor') && !blockers.length) {
    const sources = new Map();
    for (const { kind, upstreamPath, localPath } of protectedFiles) {
      if (kind !== 'vendor') continue;
      const bytes = upstream.read(upstreamPath);
      assert.equal(blobId(bytes), upstream.objects[upstreamPath], '上游文件在扫描后发生变化：' + upstreamPath);
      sources.set(localPath, bytes);
    }
    // 基线先独立执行，区分本地清单问题与候选上游不兼容。
    const before = inspectVendor(root);
    try {
      const after = inspectVendor(root, (file) => sources.get(file) ?? fs.readFileSync(scopedPath(root, file)));
      blockers.push(...compareApis(before.modules, after.modules));
      blockers.push(...compareApis(before.instances, after.instances, 'instance'));
    } catch (err) {
      blockers.push('无法加载候选 vendor 接口：' + err.message.split('\n', 1)[0]);
    }
  }
  return { ...report, level: blockers.length ? 'C' : protectedFiles.length ? 'B' : 'A', blockers };
}

function legalNotice(local, upstream) {
  const marker = '\n\n--- BEGIN UPSTREAM GPL NOTICE ---\n';
  return Buffer.concat([
    Buffer.from(local.toString('utf8').split(marker, 1)[0].trimEnd() + marker),
    upstream, Buffer.from('\n--- END UPSTREAM GPL NOTICE ---\n'),
  ]);
}

function updates(root, lock, upstream, changedFiles) {
  const files = new Map();
  const changed = new Set(changedFiles.filter((item) => item.localPath).map((item) => item.upstreamPath));
  const next = lock.files.map((file) => {
    if (!changed.has(file.upstreamPath)) return file;
    const source = upstream.read(file.upstreamPath);
    assert.equal(blobId(source), upstream.objects[file.upstreamPath], '上游文件在扫描后发生变化');
    const current = fs.readFileSync(scopedPath(root, file.localPath));
    let contents = file.localPath === 'NOTICE' || file.localPath === 'THIRD_PARTY_NOTICES.md'
      ? legalNotice(canonical(current), source) : source;
    if (!current.equals(canonical(current))) {
      const lf = canonical(contents);
      contents = Buffer.from(lf.toString('utf8').replace(/\n/g, '\r\n'));
    }
    const { upstreamPath, localPath } = file;
    files.set(localPath, contents);
    return { upstreamPath, localPath, ...describeBytes(contents) };
  });
  files.set(LOCK, Buffer.from(JSON.stringify({
    ...lock,
    upstream: { repository: lock.upstream.repository, tag: upstream.sha === lock.upstream.sha ? lock.upstream.tag : null, sha: upstream.sha },
    files: next,
    upstreamTree: Object.fromEntries(sort(Object.keys(upstream.objects)).map((name) => [name, upstream.objects[name]])),
  }, null, 2) + '\n'));
  return files;
}

function runGate(root, test) {
  const result = spawnSync(process.execPath, [test], { cwd: root, windowsHide: true, encoding: 'utf8', timeout: 120_000 });
  if (result.status === 0) return;
  const tail = (result.stderr || result.stdout || result.error?.message || '').trim().slice(-2500);
  throw new Error(test + ' 未通过' + (tail ? '\n' + tail : ''));
}

export function syncUpstream({ root = ROOT, upstreamDir, mode, dryRun = false, branch } = {}) {
  assert.ok(['check', 'triage', 'sync'].includes(mode), '无效同步模式');
  if (mode === 'sync') assert.equal(git(root, ['status', '--porcelain=v1', '--untracked-files=all']).trim(), '',
    '工作区有未提交变更，请先提交或暂存');
  const lock = verifyLock(root);
  const upstream = upstreamSnapshot(path.resolve(upstreamDir), lock);
  const report = inspectChanges(lock, upstream);
  if (mode === 'check') return report;
  const result = triage(root, report, upstream);
  if (mode === 'triage') return result;
  if (result.level === 'C') return { ...result, ok: false, error: '存在不兼容变更，须先适配桥接层' };
  if (result.upToDate) return { ...result, ok: true, synced: false };

  const nextBranch = branch ?? 'sync/upstream-' + upstream.sha.slice(0, 12);
  git(root, ['check-ref-format', '--branch', nextBranch]);
  assert.ok(!nextBranch.startsWith('-'), '同步分支名无效');
  if (dryRun) return { ...result, ok: true, synced: false, dryRun, branch: nextBranch };

  const original = git(root, ['symbolic-ref', '--short', 'HEAD']).trim();
  const files = updates(root, lock, upstream, result.changedFiles);
  git(root, ['switch', '-c', nextBranch]);
  const paths = [...files.keys()];
  try {
    for (const [file, bytes] of files) fs.writeFileSync(scopedPath(root, file), bytes);
    runGate(root, './tests/vendor-contract.test.mjs');
    runGate(root, './tests/run-unit.mjs');
    git(root, ['add', '--', ...paths]);
    git(root, ['commit', '-m', 'chore(prism): sync upstream ' + upstream.sha.slice(0, 12), '--', ...paths]);
    return { ...result, ok: true, synced: true, branch: nextBranch, commit: git(root, ['rev-parse', 'HEAD']).trim() };
  } catch (err) {
    try {
      git(root, ['restore', '--source=HEAD', '--staged', '--worktree', '--', ...paths]);
      git(root, ['switch', original]);
      git(root, ['branch', '-D', nextBranch]);
    } catch (rollbackError) {
      return { ...result, ok: false, branch: nextBranch, rolledBack: false, error: err.message, rollbackError: rollbackError.message };
    }
    return { ...result, ok: false, branch: nextBranch, rolledBack: true, error: err.message };
  }
}

function parseArgs(args) {
  const options = {};
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (['--check', '--triage', '--sync'].includes(arg) && !options.mode) options.mode = arg.slice(2);
    else if (arg === '--dry-run' && !options.dryRun) options.dryRun = true;
    else if (arg === '--upstream-dir' && !options.upstreamDir) {
      options.upstreamDir = args[++index];
      assert.ok(options.upstreamDir && !options.upstreamDir.startsWith('--'), '--upstream-dir 缺少参数值');
    } else if (arg === '--branch' && !options.branch) {
      options.branch = args[++index];
      assert.ok(options.branch && !options.branch.startsWith('-'), '--branch 缺少参数值');
    }
    else throw new Error('未知或重复参数 ' + arg);
  }
  assert.ok(options.mode && options.upstreamDir, '用法：--check|--triage|--sync --upstream-dir <目录> [--dry-run] [--branch <名称>]');
  assert.ok(options.mode === 'sync' || (!options.dryRun && !options.branch), '--dry-run 与 --branch 仅适用于 --sync');
  return options;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = syncUpstream(parseArgs(process.argv.slice(2)));
    console.log(JSON.stringify(result, null, 2));
    if (result.ok === false) process.exitCode = 1;
  } catch (err) {
    console.log(JSON.stringify({ ok: false, error: err.message }, null, 2));
    process.exitCode = 1;
  }
}
