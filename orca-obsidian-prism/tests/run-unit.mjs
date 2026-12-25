import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const suiteDir = new URL('./', import.meta.url);
const tests = readdirSync(suiteDir).filter((name) => name.endsWith('.test.mjs')).sort();
const { stdout, stderr, status, error } = spawnSync(process.execPath, [
  '--test', '--test-reporter=tap', ...tests,
], { cwd: fileURLToPath(suiteDir), encoding: 'utf8', windowsHide: true });

if (stdout) process.stdout.write(stdout);
if (stderr) process.stderr.write(stderr);
if (error) console.error('启动单元测试失败:', error.message);
const passed = stdout?.match(/^# pass (\d+)$/m)?.[1] ?? '0';
const failed = stdout?.match(/^# fail (\d+)$/m)?.[1] ?? '0';
console.log('单元测试汇总　' + tests.length + ' 套，' + passed + ' 项通过，' + failed + ' 项失败。');
process.exitCode = tests.length ? status ?? 1 : 1;
