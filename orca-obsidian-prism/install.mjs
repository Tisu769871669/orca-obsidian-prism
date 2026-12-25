// 一键安装 Orca Obsidian Prism 皮肤守护套件（无侵入 Orca 本体，卸载可 100% 还原）
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { listOrcaPages, readOrcaCdpPort } from './src/cdp-client.mjs';
import { DAEMON_SCRIPT, DAEMON_VERSION, isProcessAlive, readDaemonInfo } from './src/daemon.mjs';
import { say, sayError, tr, useSystemLanguage } from './src/i18n-node.mjs';
import { manualLaunchHint, patchOrcaShortcuts, POWERSHELL_UTF8, resolveStartupVbsPath } from './src/shortcuts.mjs';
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
      say('  [ok] Prism 守护进程 v' + running.version + ' 已在运行 (PID=' + running.pid + ')');
      return;
    }
    const stopped = stopDaemonByPidFile();
    if (!stopped && isProcessAlive(running.pid)) {
      throw new Error('无法核验或停止旧 Prism 守护进程 (PID=' + running.pid + ')');
    }
    await waitForDaemonState(() => !isProcessAlive(running.pid), '旧 Prism 守护进程退出超时');
    say('  [ok] 旧 Prism 守护进程已退出 (PID=' + running.pid + ')');
  }

  const pid = startDaemonBackground();
  await waitForDaemonState(() => {
    const info = readDaemonInfo();
    return info?.pid === pid && info.version === DAEMON_VERSION && isProcessAlive(pid);
  }, 'Prism 守护进程未成功登记启动状态');
  say('  [ok] Prism 守护进程 v' + DAEMON_VERSION + ' 已启动 (PID=' + pid + ')');
}

async function main() {
  const windows = process.platform === 'win32';
  say('=== 1. 为 Orca 快捷方式配置本地调试端口 (--remote-debugging-port=0) ===');
  const patched = windows ? patchOrcaShortcuts() : [];
  for (const item of patched) {
    console.log(`  [${item.status}] ${item.path}`);
  }
  if (!windows) say('  [跳过] 只有 Windows 会改快捷方式，这里需要你自己带参数打开 Orca（见最后一步）');
  else if (!patched.length) say('  [注意] 没找到 Orca 的快捷方式，需要你自己带参数打开 Orca（见最后一步）');

  if (!process.argv.includes('--no-startup')) {
    say('\n=== 2. 配置开机静默守护自启 ===');
    const vbs = writeStartupVbs();
    console.log(vbs ? tr('  [ok] 已写入自启脚本: {0}', vbs) : tr('  [跳过] 只有 Windows 会写自启脚本；重启电脑后再运行一次本命令即可'));
  }

  say('\n=== 3. 启动后台光学皮肤守护进程 ===');
  await ensureDaemonRunning();

  const port = readOrcaCdpPort();
  const pages = port ? await listOrcaPages(port).catch(() => null) : null;
  if (pages) {
    say(`\n[✓] Orca 本地调试端口可达 (${port})，可注入窗口 ${pages.length} 个。`);
  } else {
    say('\n[!] 当前运行的 Orca 尚未开启本地调试端口。');
    if (patched.length) {
      say('    等 Orca 里的任务跑完，完全退出它，再从桌面或任务栏的快捷方式打开，外观会自动出现。');
    } else {
      say('    等 Orca 里的任务跑完，完全退出它，再用这条命令打开，外观会自动出现：');
      console.log('    ' + tr(manualLaunchHint()));
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  useSystemLanguage();
  if (typeof WebSocket !== 'function') {
    sayError('[error] 需要 Node.js 22 或更新的版本，当前是 ' + process.version + '。请从 https://nodejs.org 更新后重试。');
    process.exit(1);
  }
  main().catch((err) => {
    const daemonError = /^(Prism 守护进程|无法核验|旧 Prism)/.test(err?.message);
    sayError('[error] Prism 安装失败：' + (daemonError ? err.message : '安装步骤未完成'));
    process.exitCode = 1;
  });
}
