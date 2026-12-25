// Windows Orca 快捷方式（.lnk）安全读写模块：自动记录原始参数，卸载时 100% 还原
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const STATE_FILE = path.join(ROOT_DIR, '.patched-shortcuts.json');
export const CDP_FLAG = '--remote-debugging-port=0';
export const POWERSHELL_UTF8 = '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)';

/** 不用快捷方式时，怎样带着调试端口打开 Orca */
export function manualLaunchHint(platform = process.platform) {
  if (platform === 'darwin') return 'open -a Orca --args ' + CDP_FLAG;
  if (platform === 'win32') return '"%LOCALAPPDATA%\\Programs\\orca\\Orca.exe" ' + CDP_FLAG;
  return 'orca-ide ' + CDP_FLAG + '（AppImage 则是 ./orca-linux.AppImage ' + CDP_FLAG + '）';
}

export function resolveStartupVbsPath() {
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  return path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'orca-obsidian-prism-daemon.vbs');
}

function shortcutKey(file) {
  const absolute = path.resolve(file);
  return process.platform === 'win32' ? absolute.toLowerCase() : absolute;
}

/**
 * 查找桌面、开始菜单和固定位置的 Orca 快捷方式
 */
export function findOrcaShortcuts({
  home = os.homedir(),
  appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming'),
  oneDrive = process.env.OneDrive,
} = {}) {
  const pinned = path.join(appData, 'Microsoft', 'Internet Explorer', 'Quick Launch', 'User Pinned');
  const candidates = [
    path.join(home, 'Desktop', 'Orca.lnk'),
    // 桌面交给 OneDrive 同步时，真正的桌面在它的目录里
    ...(oneDrive ? [path.join(oneDrive, 'Desktop', 'Orca.lnk'), path.join(oneDrive, '桌面', 'Orca.lnk')] : []),
    path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Orca.lnk'),
    path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Orca', 'Orca.lnk'),
    path.join(pinned, 'TaskBar', 'Orca.lnk'),
    path.join(pinned, 'StartMenu', 'Orca.lnk'),
  ];
  return candidates.filter((p) => fs.existsSync(p));
}

/**
 * 通过 Windows WScript.Shell 安全读取 .lnk 快捷方式目标与参数（经环境变量传参避免路径空格与注入问题）
 */
function readShortcut(lnkPath) {
  const ps = [
    POWERSHELL_UTF8,
    "$ErrorActionPreference = 'Stop'",
    '$sh = New-Object -ComObject WScript.Shell',
    '$sc = $sh.CreateShortcut($env:ORCA_PRISM_LNK_PATH)',
    '[PSCustomObject]@{ Target = $sc.TargetPath; Arguments = $sc.Arguments } | ConvertTo-Json -Compress',
  ].join('; ');
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
    encoding: 'utf8',
    windowsHide: true,
    env: { ...process.env, ORCA_PRISM_LNK_PATH: lnkPath },
  }).trim();
  return JSON.parse(out);
}

/**
 * 通过 Windows WScript.Shell 更新 .lnk 快捷方式参数（不破坏图标与工作目录）
 */
function writeShortcutArguments(lnkPath, newArgs) {
  const ps = [
    POWERSHELL_UTF8,
    "$ErrorActionPreference = 'Stop'",
    '$sh = New-Object -ComObject WScript.Shell',
    '$sc = $sh.CreateShortcut($env:ORCA_PRISM_LNK_PATH)',
    '$sc.Arguments = [string]$env:ORCA_PRISM_LNK_ARGS',
    '$sc.Save()',
  ].join('; ');
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
    encoding: 'utf8',
    windowsHide: true,
    env: { ...process.env, ORCA_PRISM_LNK_PATH: lnkPath, ORCA_PRISM_LNK_ARGS: newArgs },
  });
}

/**
 * 为所有找到的 Orca 快捷方式追加 --remote-debugging-port=0，并保存原始参数以便还原
 */
function writeState(stateFile, state) {
  const tempFile = stateFile + '.' + process.pid + '.tmp';
  try {
    fs.writeFileSync(tempFile, JSON.stringify(state, null, 2) + '\n', 'utf8');
    fs.renameSync(tempFile, stateFile);
  } finally {
    fs.rmSync(tempFile, { force: true });
  }
}

export function patchOrcaShortcuts({ stateFile = STATE_FILE, shortcutPaths = findOrcaShortcuts() } = {}) {
  const state = fs.existsSync(stateFile)
    ? JSON.parse(fs.readFileSync(stateFile, 'utf8'))
    : { entries: {} };
  const saved = new Set(Object.keys(state.entries).map(shortcutKey));
  const seen = new Set();
  const results = [];

  for (const file of shortcutPaths) {
    const lnkPath = path.resolve(file);
    const key = shortcutKey(lnkPath);
    if (seen.has(key)) continue;
    seen.add(key);
    const info = readShortcut(lnkPath);
    const oldArgs = String(info.Arguments ?? '');
    if (/(^|\s)"?--remote-debugging-port(?==|\s|"|$)/.test(oldArgs)) {
      results.push({ path: lnkPath, status: 'already-set', arguments: oldArgs });
      continue;
    }
    if (!saved.has(key)) {
      state.entries[lnkPath] = { originalArguments: oldArgs, target: info.Target || '' };
      state.updatedAt = new Date().toISOString();
      // 先保存原始参数，再变更快捷方式，以便失败后重试或还原。
      writeState(stateFile, state);
    }
    const separator = oldArgs && !/\s$/.test(oldArgs) ? ' ' : '';
    const nextArgs = oldArgs + separator + CDP_FLAG;
    writeShortcutArguments(lnkPath, nextArgs);
    results.push({ path: lnkPath, status: 'patched', arguments: nextArgs });
  }

  return results;
}

/**
 * 将所有被修改过的 Orca 快捷方式无损恢复为原始参数
 */
export function restoreOrcaShortcuts({ stateFile = STATE_FILE, shortcutPaths } = {}) {
  if (!fs.existsSync(stateFile)) return [];
  const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  const selected = shortcutPaths && new Set(shortcutPaths.map(shortcutKey));
  const results = [];

  for (const [lnkPath, meta] of Object.entries(state.entries || {})) {
    if (selected && !selected.has(shortcutKey(lnkPath))) continue;
    if (fs.existsSync(lnkPath)) {
      const orig = String(meta.originalArguments ?? '');
      if (readShortcut(lnkPath).Arguments !== orig) writeShortcutArguments(lnkPath, orig);
      results.push({ path: lnkPath, status: 'restored', arguments: orig });
    }
    delete state.entries[lnkPath];
  }

  if (Object.keys(state.entries || {}).length) writeState(stateFile, state);
  else fs.rmSync(stateFile, { force: true });
  return results;
}

/**
 * 解析当前本机 Orca.exe 路径
 */
export function resolveOrcaExePath() {
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const standard = path.join(localAppData, 'Programs', 'orca', 'Orca.exe');
  if (fs.existsSync(standard)) return standard;
  for (const lnkPath of findOrcaShortcuts()) {
    const info = readShortcut(lnkPath);
    if (info.Target && fs.existsSync(info.Target)) return info.Target;
  }
  return null;
}
