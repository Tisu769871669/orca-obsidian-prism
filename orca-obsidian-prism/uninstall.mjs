import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DAEMON_SCRIPT, isProcessAlive, PID_PATH, readDaemonPid, teardownAllPages } from './src/daemon.mjs';
import { POWERSHELL_UTF8, resolveStartupVbsPath, restoreOrcaShortcuts } from './src/shortcuts.mjs';

function isPrismDaemon(pid) {
  if (process.platform === 'linux') {
    const [exe, script, ...args] = fs.readFileSync('/proc/' + pid + '/cmdline', 'utf8').split('\0');
    return path.basename(exe) === 'node' && script === DAEMON_SCRIPT && !args.includes('--once');
  }

  if (process.platform === 'win32') {
    const ps = [
      POWERSHELL_UTF8,
      "$ErrorActionPreference = 'Stop'",
      '$p = Get-CimInstance Win32_Process -Filter ("ProcessId=" + $env:ORCA_PRISM_STOP_PID)',
      '$script = [Regex]::Escape($env:ORCA_PRISM_DAEMON_SCRIPT)',
      '$pattern = ' + "'^(?:\"[^\"]+\"|\\S+)\\s+(?:\"'" + ' + $script + ' + "'\"|'" + ' + $script + ' + "')(?:\\s|$)'",
      '$isDaemon = $p.Name -eq "node.exe" -and $p.CommandLine -match $pattern',
      'if ($isDaemon -and $p.CommandLine -notmatch "\\s--once(\\s|$)") { "yes" }',
    ].join('; ');
    return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
      encoding: 'utf8', windowsHide: true,
      env: { ...process.env, ORCA_PRISM_STOP_PID: String(pid), ORCA_PRISM_DAEMON_SCRIPT: DAEMON_SCRIPT },
    }).trim() === 'yes';
  }

  const command = execFileSync('ps', ['-p', String(pid), '-o', 'comm=', '-o', 'args='], { encoding: 'utf8' });
  return /^(?:.*\/)?node\s/.test(command.trim()) && command.trimEnd().endsWith(' ' + DAEMON_SCRIPT);
}

export function stopDaemonByPidFile(pidPath = PID_PATH, {
  isAlive = isProcessAlive, verifyProcess = isPrismDaemon, terminate = process.kill,
} = {}) {
  const pid = readDaemonPid(pidPath);
  if (!pid) return false;
  if (!isAlive(pid)) {
    fs.rmSync(pidPath, { force: true });
    return false;
  }
  // PID 可能已被系统复用，确认进程入口后才发送终止信号。
  try {
    if (pid === process.pid || !verifyProcess(pid)) return false;
    terminate(pid);
  } catch {
    return false;
  }
  if (readDaemonPid(pidPath) === pid) fs.rmSync(pidPath, { force: true });
  return true;
}

async function main() {
  console.log(stopDaemonByPidFile() ? '[ok] 已停止 Prism 守护进程' : '[skip] 无可停止的 Prism 守护进程');
  console.log('[ok] 已清理 ' + await teardownAllPages() + ' 个 Orca 窗口');

  const vbsPath = resolveStartupVbsPath();
  fs.rmSync(vbsPath, { force: true });
  console.log('[ok] 已清理 Prism 自启脚本');

  for (const item of restoreOrcaShortcuts()) {
    console.log('  [' + item.status + '] ' + item.path);
  }
  console.log('[ok] Prism 卸载步骤执行完毕');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(() => {
    console.error('[error] Prism 卸载失败');
    process.exitCode = 1;
  });
}
