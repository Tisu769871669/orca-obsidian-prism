// 优雅重启 Orca（携带 --remote-debugging-port=0）并等待皮肤自动注入完成
import { execFileSync, spawn } from 'node:child_process';
import { listOrcaPages, readOrcaCdpPort } from './src/cdp-client.mjs';
import { say, tr, useSystemLanguage } from './src/i18n-node.mjs';
import { CDP_FLAG, manualLaunchHint, resolveOrcaExePath } from './src/shortcuts.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  if (process.platform !== 'win32') {
    throw new Error('这个命令只支持 Windows。请完全退出 Orca，再运行：' + manualLaunchHint());
  }
  const exePath = resolveOrcaExePath();
  if (!exePath) {
    throw new Error('未找到本机 Orca.exe。请完全退出 Orca，再用自己的安装路径加上 ' + CDP_FLAG + ' 打开它');
  }

  say('=== 1. 正在关闭当前 Orca 进程 ===');
  try {
    execFileSync('taskkill.exe', ['/IM', 'Orca.exe', '/F'], { stdio: 'ignore', windowsHide: true });
  } catch {}
  await sleep(1400);

  say(`=== 2. 以 CDP 模式启动 Orca (${CDP_FLAG}) ===`);
  // 清除父进程可能继承的 ELECTRON_RUN_AS_NODE，避免 Electron 误以 Node CLI 模式启动
  const cleanEnv = { ...process.env };
  delete cleanEnv.ELECTRON_RUN_AS_NODE;

  let launched = false;
  if (process.platform === 'win32') {
    // 使用 WMI 创建独立进程（不继承终端 Job Object 与 ELECTRON_RUN_AS_NODE）
    const cmdLine = `"${exePath}" ${CDP_FLAG}`;
    const ps = [
      '$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $env:ORCA_LAUNCH_CMD }',
      'if ($r.ReturnValue -ne 0) { throw "WMI Create failed: $($r.ReturnValue)" }',
      'Write-Output $r.ProcessId',
    ].join('; ');
    try {
      execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
        encoding: 'utf8',
        windowsHide: true,
        env: { ...cleanEnv, ORCA_LAUNCH_CMD: cmdLine },
      });
      launched = true;
    } catch {}
  }
  if (!launched) {
    const child = spawn(exePath, [CDP_FLAG], {
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
      env: cleanEnv,
    });
    child.unref();
  }

  say('=== 3. 等待 Orca 渲染窗口与调试端口就绪 ===');
  let port = null;
  let pages = [];
  for (let i = 0; i < 30; i += 1) {
    await sleep(500);
    port = readOrcaCdpPort();
    if (!port) continue;
    try {
      pages = await listOrcaPages(port);
      if (pages.length > 0) break;
    } catch {}
  }

  if (!port || pages.length === 0) {
    throw new Error('等待 Orca CDP 端口或页面就绪超时');
  }
  say(`[✓] Orca 已就绪 (CDP port=${port}, pages=${pages.length})，守护进程将自动挂载 Obsidian Prism。`);
}

useSystemLanguage();
main().catch((err) => {
  console.error('[error]', tr(err.message));
  process.exitCode = 1;
});
