import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DAEMON_SCRIPT, isProcessAlive, PID_PATH, readDaemonPid, teardownAllPages } from './src/daemon.mjs';
import { say, sayError, useSystemLanguage } from './src/i18n-node.mjs';
import { POWERSHELL_UTF8, resolveStartupVbsPath, restoreOrcaShortcuts } from './src/shortcuts.mjs';

// npm run daemon 的命令行里是相对路径，也要认得，否则卸载停不掉它，窗口会被重新注入。
const NPM_DAEMON_SCRIPT = './src/daemon.mjs';

function isPrismDaemon(pid) {
  if (process.platform === 'linux') {
    const [exe, script, ...args] = fs.readFileSync('/proc/' + pid + '/cmdline', 'utf8').split('\0');
    return path.basename(exe) === 'node' && Boolean(script) && !args.includes('--once')
      && path.resolve(fs.readlinkSync('/proc/' + pid + '/cwd'), script) === DAEMON_SCRIPT;
  }

  if (process.platform === 'win32') {
    const ps = [
      POWERSHELL_UTF8,
      "$ErrorActionPreference = 'Stop'",
      '$p = Get-CimInstance Win32_Process -Filter ("ProcessId=" + $env:ORCA_PRISM_STOP_PID)',
      '$script = "(?:" + [Regex]::Escape($env:ORCA_PRISM_DAEMON_SCRIPT) + "|" + [Regex]::Escape($env:ORCA_PRISM_NPM_SCRIPT) + ")"',
      '$pattern = ' + "'^(?:\"[^\"]+\"|\\S+)\\s+(?:\"'" + ' + $script + ' + "'\"|'" + ' + $script + ' + "')(?:\\s|$)'",
      '$isDaemon = $p.Name -eq "node.exe" -and $p.CommandLine -match $pattern',
      'if ($isDaemon -and $p.CommandLine -notmatch "\\s--once(\\s|$)") { "yes" }',
    ].join('; ');
    return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
      encoding: 'utf8', windowsHide: true,
      env: { ...process.env, ORCA_PRISM_STOP_PID: String(pid), ORCA_PRISM_DAEMON_SCRIPT: DAEMON_SCRIPT, ORCA_PRISM_NPM_SCRIPT: NPM_DAEMON_SCRIPT },
    }).trim() === 'yes';
  }

  const command = execFileSync('ps', ['-p', String(pid), '-o', 'comm=', '-o', 'args='], { encoding: 'utf8' });
  return /^(?:.*\/)?node\s/.test(command.trim()) && [DAEMON_SCRIPT, NPM_DAEMON_SCRIPT].some((script) => command.trimEnd().endsWith(' ' + script));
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
  say(stopDaemonByPidFile() ? '[ok] 已停止 Prism 守护进程' : '[skip] 无可停止的 Prism 守护进程');
  say('[ok] 已清理 ' + await teardownAllPages() + ' 个 Orca 窗口');

  const vbsPath = resolveStartupVbsPath();
  fs.rmSync(vbsPath, { force: true });
  say('[ok] 已清理 Prism 自启脚本');

  for (const item of restoreOrcaShortcuts()) {
    console.log('  [' + item.status + '] ' + item.path);
  }
  say('[ok] Prism 卸载步骤执行完毕');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  useSystemLanguage();
  main().catch(() => {
    sayError('[error] Prism 卸载失败');
    process.exitCode = 1;
  });
}
