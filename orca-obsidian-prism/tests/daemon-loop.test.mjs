import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createBundleCache, createDaemonLoop } from '../src/daemon.mjs';

// 假时钟：按到期时间推进，回调之间让微任务跑完
function harness(overrides = {}) {
  let now = 0;
  let seq = 0;
  const timers = new Map();
  const calls = [];
  let events = null;
  const state = { port: 9222, connectOk: true, pending: 0, stale: false, closed: 0 };
  const loop = createDaemonLoop({
    syncAll: async () => { calls.push(['all', now]); return { pending: state.pending }; },
    syncLocal: async () => { calls.push(['local', now]); },
    connect: async (_port, ev) => { if (!state.connectOk) throw new Error('refused'); events = ev; return { close: () => { state.closed += 1; } }; },
    bundleStale: () => state.stale,
    readPort: () => state.port,
    setTimer: (fn, ms) => { timers.set(++seq, { fn, at: now + ms }); return seq; },
    clearTimer: (id) => timers.delete(id),
    now: () => now,
    ...overrides,
  });
  const flush = async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); };
  const advance = async (ms) => {
    const end = now + ms;
    await flush();
    for (;;) {
      const next = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      timers.delete(next[0]);
      now = Math.max(now, next[1].at);
      next[1].fn();
      await flush();
    }
    now = end;
  };
  return { loop, calls, state, advance, flush, timers, events: () => events, take: () => calls.splice(0) };
}

test('已连上时：6 秒一次本机日志检查，30 秒一次完整核对', async () => {
  const h = harness();
  h.loop.start();
  await h.flush();
  assert.deepEqual(h.take(), [['all', 0]]);
  await h.advance(29_000);
  assert.deepEqual(h.take().map((c) => c[0]), ['local', 'local', 'local', 'local']);
  await h.advance(2_000);
  assert.deepEqual(h.take().map((c) => c[0]), ['all']);
});

test('新窗口立即处理；已接管窗口的重载 / 标题变化限频到最多每 3 秒一次', async () => {
  const h = harness();
  h.loop.start();
  await h.advance(10_000);
  h.take();
  h.events().onNewPage();
  await h.advance(300);
  assert.deepEqual(h.take(), [['all', 10_250]]);
  for (let i = 0; i < 20; i += 1) { h.events().onPageEvent(); await h.advance(100); }
  assert.deepEqual(h.take(), []);
  await h.advance(2_000);
  assert.deepEqual(h.take().filter((c) => c[0] === 'all'), [['all', 13_250]]);
});

test('Orca 退出后退回 3 秒轮询，重新打开后恢复事件驱动', async () => {
  const h = harness();
  h.loop.start();
  await h.flush();
  h.state.connectOk = false;
  h.events().onClose();
  h.take();
  await h.advance(9_500);
  assert.equal(h.take().filter((c) => c[0] === 'all').length, 4);
  h.state.connectOk = true;
  await h.advance(3_000);
  h.take();
  await h.advance(12_000);
  assert.deepEqual(h.take().map((c) => c[0]), ['local', 'local']);
});

test('页面还没就绪时很快重试，持续失败则退到 3 秒；停止后不再有定时器', async () => {
  const h = harness();
  h.state.pending = 1;
  h.loop.start();
  await h.advance(3_100);
  assert.equal(h.take().length, 7);
  await h.advance(9_000);
  assert.equal(h.take().length, 3);
  h.loop.stop();
  assert.equal(h.timers.size, 0);
  assert.equal(h.state.closed, 1);
});

test('注入包缓存：文件没变不重读，内容变化后哈希更新', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-bundle-cache-'));
  try {
    fs.mkdirSync(path.join(dir, 'src'));
    fs.writeFileSync(path.join(dir, 'src/bundle-manifest.json'), JSON.stringify({ css: ['src/a.css'], scripts: ['src/a.js'] }));
    fs.writeFileSync(path.join(dir, 'src/a.css'), 'a{}');
    fs.writeFileSync(path.join(dir, 'src/a.js'), '1;');
    const cache = createBundleCache(dir);
    const first = cache.get();
    assert.equal(cache.get(), first);
    assert.equal(cache.isStale(), false);
    fs.writeFileSync(path.join(dir, 'src/a.js'), '1;2;');
    assert.equal(cache.isStale(), true);
    const second = cache.get();
    assert.notEqual(second.hash, first.hash);
    // 读取失败一次后不能把旧包当成最新
    fs.writeFileSync(path.join(dir, 'src/a.js'), '1;2;3;');
    fs.renameSync(path.join(dir, 'src/a.css'), path.join(dir, 'src/a.css.bak'));
    assert.throws(() => cache.get());
    fs.renameSync(path.join(dir, 'src/a.css.bak'), path.join(dir, 'src/a.css'));
    assert.equal(cache.isStale(), true);
    assert.notEqual(cache.get().hash, second.hash);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('完整同步中收到标题变化仍等满三秒，新窗口可以提前唤醒', async () => {
  let count = 0;
  const h = harness({ syncAll: async () => { count++; h.events().onPageEvent(); } });
  await h.loop.start();
  await h.advance(2999);
  assert.equal(count, 1);
  await h.advance(1);
  assert.equal(count, 2);
  h.events().onNewPage();
  await h.advance(250);
  assert.equal(count, 3);
  h.loop.stop();
});
