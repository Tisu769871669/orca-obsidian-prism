import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildStartupVbsContent } from '../install.mjs';
import { stopDaemonByPidFile } from '../uninstall.mjs';
import { summarizeCdpError } from '../src/cdp-client.mjs';
import { buildInjectionBundle, readConfig, saveConfig } from '../src/daemon.mjs';
import { readLocalConfig } from '../src/local-config.mjs';
import { CDP_FLAG, findOrcaShortcuts, patchOrcaShortcuts, POWERSHELL_UTF8, restoreOrcaShortcuts } from '../src/shortcuts.mjs';

function tempDir(t) {
  const parent = path.resolve(os.tmpdir());
  const dir = fs.mkdtempSync(path.join(parent, '棱镜安装-'));
  assert.equal(path.dirname(path.resolve(dir)), parent);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('总开关往返和新旧配置字段合并持久化', (t) => {
  const dir = tempDir(t);
  const configPath = path.join(dir, 'config.json');
  assert.equal(readConfig(configPath).enabled, true);
  const options = {
    periodicPickerMode: '3d', effortSlider: true, convAura: false, convRipple: true,
    streamChoreography: true, animatedIcons: false, surfacePreset: 'obsidian', cornerStyle: 'soft',
    futureField: { enabled: true, strength: 7 },
  };
  saveConfig({ ...options, enabled: false }, configPath);
  assert.equal(readConfig(configPath).enabled, false);
  assert.equal(saveConfig(null, configPath), null);
  saveConfig({ enabled: true, glassSurface: false }, configPath);
  const actual = readConfig(configPath);
  assert.equal(actual.enabled, true);
  assert.equal(actual.glassSurface, false);
  for (const [key, value] of Object.entries(options)) assert.deepEqual(actual[key], value);
  assert.deepEqual(fs.readdirSync(dir), ['config.json']);
});

test('按清单顺序拼接 CSS 和脚本，任意资源或清单更新改变签名', (t) => {
  const dir = tempDir(t);
  fs.mkdirSync(path.join(dir, 'src'));
  const put = (file, contents) => fs.writeFileSync(path.join(dir, file), contents, 'utf8');
  const manifest = { css: ['src/b.css', 'src/a.css'], scripts: ['src/a.js', 'src/b.js'] };
  put('src/bundle-manifest.json', JSON.stringify(manifest));
  put('src/a.css', '.a {}');
  put('src/b.css', '.b {}');
  put('src/a.js', 'window.events = ["first"];');
  put('src/b.js', 'window.events.push("second"); window.__orcaPrismVersion = "test";');
  const telemetry = { version: 2, pools: {} };
  const options = { rootDir: dir, config: { enabled: false }, telemetry };
  const execute = () => {
    const window = { __orcaPrismTeardown: () => { delete window.__orcaPrismTeardown; } };
    const result = vm.runInNewContext(buildInjectionBundle(options), { window });
    assert.equal(result.ok, true);
    assert.equal(result.hash, window.__orcaPrismBundleHash);
    assert.equal(window.__orcaPrismTeardown, undefined);
    assert.equal(window.__orcaPrismInitialTelemetry, window.__orcaPrismLocalTelemetry);
    assert.equal(window.__orcaPrismInitialTelemetry.version, 2);
    assert.equal(window.__orcaPrismInitialConfig.enabled, false);
    return window;
  };
  const before = execute();
  assert.equal(before.__orcaPrismCssText, '.b {}\n.a {}');
  assert.equal(before.events.join(','), 'first,second');
  put('src/a.css', '.a {color:red}');
  const changed = execute();
  assert.notEqual(changed.__orcaPrismBundleHash, before.__orcaPrismBundleHash);
  put('src/bundle-manifest.json', JSON.stringify({ ...manifest, version: 2 }));
  assert.notEqual(execute().__orcaPrismBundleHash, changed.__orcaPrismBundleHash);
  assert.doesNotThrow(() => new vm.Script(buildInjectionBundle({ rootDir: fileURLToPath(new URL('../', import.meta.url)) })));
});

test('清单缺失时沿用原版注入顺序', (t) => {
  const dir = tempDir(t);
  for (const name of ['src', 'vendor']) fs.mkdirSync(path.join(dir, name));
  for (const file of ['motion-engine', 'prism-rim-canvas', 'dual-mascot-rig', 'smooth-caret', 'vial-core']) {
    fs.writeFileSync(path.join(dir, 'vendor', file + '.js'), 'window.order.push(' + JSON.stringify(file) + ');');
  }
  fs.writeFileSync(path.join(dir, 'src/orca-prism.css'), '.css {}');
  fs.writeFileSync(path.join(dir, 'src/orca-runtime.js'), 'window.order.push("runtime");');
  const window = { order: [] };
  vm.runInNewContext(buildInjectionBundle({ rootDir: dir }), { window });
  assert.deepEqual(window.order, ['motion-engine', 'prism-rim-canvas', 'dual-mascot-rig', 'smooth-caret', 'vial-core', 'runtime']);
});

test('静默自启 VBS 正确引用含空格和中文的启动路径', () => {
  const output = buildStartupVbsContent('C:\\程序 目录\\node.exe', 'D:\\示例工作区\\黑曜棱镜\\src\\daemon.mjs');
  assert.equal(output, [
    'Set WshShell = CreateObject("WScript.Shell")',
    'WshShell.Run """C:\\程序 目录\\node.exe"" ""D:\\示例工作区\\黑曜棱镜\\src\\daemon.mjs""", 0, False',
    '',
  ].join('\r\n'));
});

test('可选本地配置支持安全默认值、文件覆盖、环境变量优先与非法 URL 拦截', (t) => {
  const dir = tempDir(t);
  const missing = readLocalConfig({ configPath: path.join(dir, 'missing.json'), env: {} });
  assert.deepEqual(missing, {
    telemetryEndpoint: '',
    cloudHealthUrl: '',
    cloudLabel: '云端遥测',
    cloudHostAliases: [],
    localHostAliases: [],
  });

  const cfgPath = path.join(dir, 'local.config.json');
  fs.writeFileSync(cfgPath, JSON.stringify({
    telemetryEndpoint: 'http://198.51.100.10:18445/api/telemetry/',
    cloudHealthUrl: 'ftp://invalid.example/health',
    cloudLabel: '节点 A',
    cloudHostAliases: ['node-a', '198.51.100.10'],
    localHostAliases: ['workstation'],
  }), 'utf8');
  const fromFile = readLocalConfig({ configPath: cfgPath, env: {} });
  assert.equal(fromFile.telemetryEndpoint, 'http://198.51.100.10:18445/api/telemetry');
  assert.equal(fromFile.cloudHealthUrl, '');
  assert.equal(fromFile.cloudLabel, '节点 A');
  assert.deepEqual(fromFile.cloudHostAliases, ['node-a', '198.51.100.10']);
  assert.deepEqual(fromFile.localHostAliases, ['workstation']);

  const fromEnv = readLocalConfig({
    configPath: cfgPath,
    env: {
      ORCA_PRISM_CLOUD_HEALTH_URL: 'https://telemetry.example.invalid/health',
      ORCA_PRISM_CLOUD_HOSTS: 'edge-1, edge-2',
      ORCA_PRISM_LOCAL_HOSTS: 'devbox',
    },
  });
  assert.equal(fromEnv.cloudHealthUrl, 'https://telemetry.example.invalid/health');
  assert.deepEqual(fromEnv.cloudHostAliases, ['edge-1', 'edge-2']);
  assert.deepEqual(fromEnv.localHostAliases, ['devbox']);
});

test('PID 文件仅能停止已核验的守护进程，重复卸载无副作用', (t) => {
  const pidPath = path.join(tempDir(t), '.daemon.pid');
  const calls = [];
  fs.writeFileSync(pidPath, JSON.stringify({ pid: 42_424 }));
  const hooks = { isAlive: () => true, verifyProcess: () => false, terminate: (pid) => calls.push(pid) };
  assert.equal(stopDaemonByPidFile(pidPath, hooks), false);
  assert.equal(stopDaemonByPidFile(pidPath, { ...hooks, verifyProcess: () => true }), true);
  assert.deepEqual(calls, [42_424]);
  assert.equal(stopDaemonByPidFile(pidPath, hooks), false);
  assert.equal(fs.existsSync(pidPath), false);
});

test('发现桌面、开始菜单及两个固定位置的 Orca 快捷方式', (t) => {
  const home = tempDir(t);
  const appData = path.join(home, 'AppData', 'Roaming');
  const pinned = path.join(appData, 'Microsoft', 'Internet Explorer', 'Quick Launch', 'User Pinned');
  const existing = [
    path.join(home, 'Desktop', 'Orca.lnk'),
    path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Orca', 'Orca.lnk'),
    path.join(pinned, 'TaskBar', 'Orca.lnk'),
    path.join(pinned, 'StartMenu', 'Orca.lnk'),
  ];
  for (const file of existing) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '');
  }
  assert.deepEqual(findOrcaShortcuts({ home, appData }), existing);
});

test('CDP 异常首行保留故障摘要，并隐藏敏感内容与堆栈', () => {
  const summary = summarizeCdpError(
    'TypeError: 渲染失败 https://example.invalid/path?sig=fake ' +
    'user@example.invalid access_token="fake token" Cookie: private=sentinel\n堆栈信息',
  );
  assert.match(summary, /^TypeError: 渲染失败/);
  assert.doesNotMatch(summary, /example\.invalid|fake|sentinel|堆栈信息/);
  assert.equal(summarizeCdpError('示'.repeat(300)).length, 200);
});

test('临时真实快捷方式中文参数、工作目录、图标和描述无损往返', {
  skip: process.platform !== 'win32',
}, (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, '棱镜 测试.lnk');
  const stateFile = path.join(dir, '状态.json');
  const original = '--label="中文 测试"  --option=保留';
  const invoke = (commands) => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', [
    POWERSHELL_UTF8,
    "$ErrorActionPreference = 'Stop'",
    '$sh = New-Object -ComObject WScript.Shell',
    '$link = $sh.CreateShortcut($env:ORCA_PRISM_TEST_LINK)',
    ...commands,
  ].join('; ')], {
    encoding: 'utf8', windowsHide: true, env: {
      ...process.env, ORCA_PRISM_TEST_LINK: file, ORCA_PRISM_TEST_TARGET: process.execPath,
      ORCA_PRISM_TEST_DIR: dir, ORCA_PRISM_TEST_ARGS: original, ORCA_PRISM_TEST_DESC: '原始 中文 描述',
    },
  }).trim();
  invoke([
    '$link.TargetPath = $env:ORCA_PRISM_TEST_TARGET',
    '$link.Arguments = $env:ORCA_PRISM_TEST_ARGS',
    '$link.WorkingDirectory = $env:ORCA_PRISM_TEST_DIR',
    '$link.IconLocation = $env:ORCA_PRISM_TEST_TARGET + ",0"',
    '$link.Description = $env:ORCA_PRISM_TEST_DESC',
    '$link.Save()',
  ]);
  const read = () => JSON.parse(invoke([
    '$link | Select-Object TargetPath,Arguments,WorkingDirectory,IconLocation,Description | ConvertTo-Json -Compress',
  ]));
  const before = read();
  const options = { stateFile, shortcutPaths: [file, file, file.toLowerCase()] };
  assert.equal(before.Arguments, original);
  assert.equal(before.Description, '原始 中文 描述');
  assert.deepEqual(patchOrcaShortcuts(options).map(({ status }) => status), ['patched']);
  assert.deepEqual(read(), { ...before, Arguments: original + ' ' + CDP_FLAG });
  assert.deepEqual(patchOrcaShortcuts(options).map(({ status }) => status), ['already-set']);
  const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  assert.deepEqual(Object.keys(state.entries), [file]);
  assert.equal(state.entries[file].originalArguments, original);
  assert.equal(restoreOrcaShortcuts({ stateFile, shortcutPaths: [file.toLowerCase()] })[0].status, 'restored');
  assert.deepEqual(read(), before);
  assert.deepEqual(restoreOrcaShortcuts(options), []);
  assert.equal(fs.existsSync(stateFile), false);
});
