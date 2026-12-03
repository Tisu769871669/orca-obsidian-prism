// 一键安装 Orca Obsidian Prism 皮肤守护套件（无侵入 Orca 本体，卸载可 100% 还原）
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { listOrcaPages, readOrcaCdpPort } from './src/cdp-client.mjs';
import { DAEMON_SCRIPT, DAEMON_VERSION, isProcessAlive, readDaemonInfo } from './src/daemon.mjs';
import { patchOrcaShortcuts, POWERSHELL_UTF8, resolveStartupVbsPath } from './src/shortcuts.mjs';
import { stopDaemonByPidFile } from './uninstall.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export { DAEMON_SCRIPT, resolveStartupVbsPath };

/**
 * 创建极简静默自启脚本（开机自动后台监听 Orca 窗口，无黑框弹窗）
 */
export function buildStartupVbsContent(nodeExe = process.execPath, daemonScript = DAEMON_SCRIPT) {
  const command = ('"' + nodeExe + '" "' + daemonScript + '"').replace(/"/g, '""');
  return [
    'Set WshShell = CreateObject("WScript.Shell")',
    'WshShell.Run "' + command + '", 0, False',
    '',
  ].join('\r\n');
}

function writeStartupVbs() {
  if (process.platform !== 'win32') return null;
  const vbsPath = resolveStartupVbsPath();
  // Windows Script Host 使用带 BOM 的 UTF-16LE 识别中文路径。
  fs.writeFileSync(vbsPath, '\uFEFF' + buildStartupVbsContent(), 'utf16le');
  return vbsPath;
}

/**
 * 在后台静默启动守护进程（Windows 下通过 WMI 脱离当前终端 Job Object，防止终端退出时连带终止）
 */
function startDaemonBackground() {
  if (process.platform === 'win32') {
    const cmdLine = `"${process.execPath}" "${DAEMON_SCRIPT}"`;
    const ps = [
      POWERSHELL_UTF8,
      "$ErrorActionPreference = 'Stop'",
      '$si = New-CimInstance -ClassName Win32_ProcessStartup -Property @{ ShowWindow = [uint16]0 } -ClientOnly',
      '$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $env:ORCA_PRISM_CMD; CurrentDirectory = $env:ORCA_PRISM_CWD; ProcessStartupInformation = $si }',
      'Write-Output $r.ProcessId',
    ].join('; ');
    try {
      const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
        encoding: 'utf8',
        windowsHide: true,
        env: { ...process.env, ORCA_PRISM_CMD: cmdLine, ORCA_PRISM_CWD: __dirname },
      }).trim();
      const pid = Number(out);
      if (Number.isInteger(pid) && pid > 0) return pid;
    } catch {}
  }
  const child = spawn(process.execPath, [DAEMON_SCRIPT], {
    cwd: __dirname,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  child.unref();
  return child.pid;
}

async function waitForDaemonState(check, failure) {
  const until = Date.now() + 5000;
  while (!check()) {
    if (Date.now() >= until) throw new Error(failure);
    await delay(100);
  }
}

async function ensureDaemonRunning() {
  const running = readDaemonInfo();
  if (running && isProcessAlive(running.pid)) {
    if (running.version === DAEMON_VERSION) {
      console.log('  [ok] Prism 守护进程 v' + running.version + ' 已在运行 (PID=' + running.pid + ')');
      return;
    }
    const stopped = stopDaemonByPidFile();
    if (!stopped && isProcessAlive(running.pid)) {
      throw new Error('无法核验或停止旧 Prism 守护进程 (PID=' + running.pid + ')');
    }
    await waitForDaemonState(() => !isProcessAlive(running.pid), '旧 Prism 守护进程退出超时');
    console.log('  [ok] 旧 Prism 守护进程已退出 (PID=' + running.pid + ')');
  }

  const pid = startDaemonBackground();
  await waitForDaemonState(() => {
    const info = readDaemonInfo();
    return info?.pid === pid && info.version === DAEMON_VERSION && isProcessAlive(pid);
  }, 'Prism 守护进程未成功登记启动状态');
  console.log('  [ok] Prism 守护进程 v' + DAEMON_VERSION + ' 已启动 (PID=' + pid + ')');
}

async function main() {
  console.log('=== 1. 为 Orca 快捷方式配置本地调试端口 (--remote-debugging-port=0) ===');
  const patched = patchOrcaShortcuts();
  for (const item of patched) {
    console.log(`  [${item.status}] ${item.path}`);
  }

  if (!process.argv.includes('--no-startup')) {
    console.log('\n=== 2. 配置开机静默守护自启 ===');
    const vbs = writeStartupVbs();
    if (vbs) console.log(`  [ok] 已写入自启脚本: ${vbs}`);
  }

  console.log('\n=== 3. 启动后台光学皮肤守护进程 ===');
  await ensureDaemonRunning();

  const port = readOrcaCdpPort();
  const pages = port ? await listOrcaPages(port).catch(() => null) : null;
  if (pages) {
    console.log(`\n[✓] Orca 本地调试端口可达 (${port})，可注入窗口 ${pages.length} 个。`);
  } else {
    console.log('\n[!] 当前运行的 Orca 尚未开启本地调试端口。');
    console.log('    请关闭当前 Orca 后通过桌面/任务栏快捷方式重新打开以启用调试端口。');
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    const daemonError = /^(Prism 守护进程|无法核验|旧 Prism)/.test(err?.message);
    console.error('[error] Prism 安装失败：' + (daemonError ? err.message : '安装步骤未完成'));
    process.exitCode = 1;
  });
}
