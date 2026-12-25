// ============================================================================
// Orca Obsidian Prism — 渲染节流与增量计量工具（纯适配层，不依赖任何 vendor 模块）
//   1. createFramePacer：按目标间隔唤醒动画。两次绘制之间用定时器睡过去，只在目标帧前请求 rAF，
//      画面节奏与「每帧 rAF + 判断间隔」一致，但不再让浏览器按显示器刷新率空跑主线程帧；
//   2. createTranscriptMeter：对话正文长度增量计量，只重算有变化的分支，数值与逐个读 textContent 相同；
//   3. buildSteppedKeyframes：把常驻呼吸动画离散成固定帧率，避免合成器每个刷新周期都重画整窗。
// ============================================================================
(function (root, factory) {
  const api = factory(root);
  root.__orcaPrismRenderScheduler = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (G) {
  'use strict';

  const CALIBRATE_FRAMES = 6;
  const RECALIBRATE_MS = 30_000;

  /**
   * @param step(now) 在目标帧执行一次绘制，返回距下一次绘制的毫秒数；0 表示下一帧继续；null / 负数表示停止
   */
  function createFramePacer(step, env = {}) {
    const raf = env.requestAnimationFrame || ((fn) => G.requestAnimationFrame(fn));
    const caf = env.cancelAnimationFrame || ((id) => G.cancelAnimationFrame(id));
    const setT = env.setTimeout || ((fn, ms) => G.setTimeout(fn, ms));
    const clearT = env.clearTimeout || ((id) => G.clearTimeout(id));
    const clock = env.now || (() => G.performance.now());

    let rafId = 0;
    let timerId = 0;
    let running = false;
    let lastDraw = -Infinity;
    let gap = 0;
    let prevTick = 0;
    let frameMs = 0;
    let probe = 0;
    let probeMin = Infinity;
    let probedAt = -Infinity;
    // 定时器在电池模式下精度可能降到约 16ms：定时器自身连续迟到、会错过目标帧时提前一帧醒来，恢复准时后再收回
    let lead = 0;
    let lateHits = 0;
    let goodHits = 0;

    const requestFrame = () => {
      if (!rafId) rafId = raf(onFrame);
    };

    function plan() {
      if (!running || rafId || timerId) return;
      if (gap <= 0 || probe > 0 || !frameMs) return requestFrame();
      const frames = Math.max(1, Math.ceil((gap - 0.25) / frameMs));
      const wakeAt = lastDraw + (frames - 1 - lead) * frameMs + Math.min(2, frameMs * 0.25);
      const delay = wakeAt - clock();
      if (delay < 3) return requestFrame();
      timerId = setT(() => {
        timerId = 0;
        if (!running) return;
        noteTimerLateness(clock() - wakeAt);
        requestFrame();
      }, delay);
    }

    function noteTimerLateness(late) {
      if (late > frameMs * 0.7) {
        goodHits = 0;
        lateHits += 1;
        if (lateHits >= 4) {
          lateHits = 0;
          lead = Math.min(3, lead + 1);
        }
        return;
      }
      lateHits = 0;
      goodHits += 1;
      if (goodHits >= 120) {
        goodHits = 0;
        lead = Math.max(0, lead - 1);
      }
    }

    function onFrame(ts) {
      rafId = 0;
      if (!running) return;
      const now = Number.isFinite(ts) ? ts : clock();
      if (probe > 0) {
        const delta = now - prevTick;
        if (prevTick > 0 && delta > 1 && delta < probeMin) probeMin = delta;
        probe -= 1;
        if (probe === 0) {
          if (probeMin < 120) frameMs = probeMin;
          probedAt = now;
        }
      }
      prevTick = now;
      if (now - lastDraw < gap - 0.05) return plan();
      lastDraw = now;
      const next = step(now);
      if (next === null || !(next >= 0)) {
        running = false;
        return;
      }
      gap = next;
      if (probe === 0 && now - probedAt > RECALIBRATE_MS) startProbe();
      plan();
    }

    function startProbe() {
      probe = CALIBRATE_FRAMES;
      probeMin = Infinity;
      prevTick = 0;
    }

    return {
      /** 启动或立即唤醒：下一帧必定执行一次 step */
      kick() {
        if (!running) {
          running = true;
          lead = 0;
          lateHits = 0;
          startProbe();
        }
        gap = 0;
        lastDraw = -Infinity;
        if (timerId) {
          clearT(timerId);
          timerId = 0;
        }
        requestFrame();
      },
      stop() {
        running = false;
        if (rafId) caf(rafId);
        if (timerId) clearT(timerId);
        rafId = 0;
        timerId = 0;
      },
      isRunning: () => running,
      frameMs: () => frameMs,
    };
  }

  let paintQueue = [];
  /** 等当前帧排版绘制完再执行：此时读几何不会触发强制同步布局。页面隐藏期间不执行，恢复可见后补上 */
  function afterPaint(fn) {
    G.requestAnimationFrame(() => {
      paintQueue.push(fn);
      if (paintQueue.length > 1) return;
      if (typeof MessageChannel !== 'function') {
        G.setTimeout(drainPaintQueue, 0);
        return;
      }
      // 用完即关：端口开着会一直引用整份脚本，热更新重新注入后旧版本无法回收
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        channel.port1.close();
        drainPaintQueue();
      };
      channel.port2.postMessage(0);
    });
  }
  function drainPaintQueue() {
    const jobs = paintQueue;
    paintQueue = [];
    for (const job of jobs) {
      try {
        job();
      } catch {}
    }
  }

  // 超过该深度直接取 textContent，避免为极深的代码高亮节点逐个建缓存
  const METER_MAX_DEPTH = 16;

  function createTranscriptMeter() {
    let cache = new WeakMap();

    function lengthOf(node, depth) {
      const type = node.nodeType;
      if (type === 3 || type === 4) return node.data.length;
      if (type !== 1) return 0;
      const hit = cache.get(node);
      if (hit !== undefined) return hit;
      let total = 0;
      if (!node.firstElementChild || depth >= METER_MAX_DEPTH) {
        total = (node.textContent || '').length;
      } else {
        for (let c = node.firstChild; c; c = c.nextSibling) total += lengthOf(c, depth + 1);
      }
      cache.set(node, total);
      return total;
    }

    function dropSubtree(node) {
      cache.delete(node);
      for (let c = node.firstElementChild; c; c = c.nextElementSibling) dropSubtree(c);
    }

    return {
      measure: (el) => (el ? lengthOf(el, 0) : 0),
      /** 按变更记录作废从变化节点到根的整条路径；被移动过的旧节点连同子树一起作废 */
      invalidate(record) {
        for (let n = record.target; n; n = n.parentNode) if (n.nodeType === 1) cache.delete(n);
        const added = record.addedNodes;
        if (added) for (let i = 0; i < added.length; i += 1) if (added[i].nodeType === 1 && cache.has(added[i])) dropSubtree(added[i]);
      },
      reset() {
        cache = new WeakMap();
      },
    };
  }

  const cubicBezierEaseInOut = (() => {
    // CSS ease-in-out = cubic-bezier(.42, 0, .58, 1)
    const axis = (a, b) => (t) => 3 * a * (1 - t) * (1 - t) * t + 3 * b * (1 - t) * t * t + t * t * t;
    const x = axis(0.42, 0.58);
    const y = axis(0, 1);
    return (p) => {
      if (p <= 0) return 0;
      if (p >= 1) return 1;
      let lo = 0;
      let hi = 1;
      for (let i = 0; i < 24; i += 1) {
        const mid = (lo + hi) / 2;
        if (x(mid) < p) lo = mid;
        else hi = mid;
      }
      return y((lo + hi) / 2);
    };
  })();

  /**
   * 生成与「0%/100% → 50% → 100%，ease-in-out」同曲线的离散关键帧
   * @param frame(k) k 为 0（起点）到 1（50% 处）的缓动进度，返回该时刻的声明文本
   */
  function buildSteppedKeyframes(name, frame, stepsPerHalf) {
    const n = Math.max(2, Math.round(stepsPerHalf));
    const stops = [];
    for (let i = 0; i < n * 2; i += 1) {
      const local = (i % n) / n;
      const eased = cubicBezierEaseInOut(local + 0.5 / n);
      const k = i < n ? eased : 1 - eased;
      stops.push(`${((i / (n * 2)) * 100).toFixed(3)}%{${frame(k)};animation-timing-function:steps(1,end)}`);
    }
    stops.push(`100%{${frame(cubicBezierEaseInOut(0.5 / n))}}`);
    return `@keyframes ${name}{${stops.join('')}}`;
  }

  return { createFramePacer, afterPaint, createTranscriptMeter, buildSteppedKeyframes, cubicBezierEaseInOut };
});
