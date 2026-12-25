import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import {
  normalizeCloudSessions, resolveSessionKv, formatCacheHitDisplay,
  parseAgyTranscriptContent, parseCodexRolloutContent, parseClaudeTranscriptContent,
} from '../src/session-kv-service.mjs';
import '../src/i18n.js';
import '../src/stream-telemetry-engine.js';
import '../src/compact-advisor.js';

const engine = globalThis.__orcaPrismStreamTelemetry;
const TARGET = '9f628715-12c6-4502-b604-c06f91c05975';
const OTHER = 'fc6a990e-49f6-4330-b3c0-9885f0172b5d';
const ORCA = 'c2d2c5b0-5635-444d-a1e3-f2c096bce6ff';
const target = { id: 'agy:' + TARGET, raw_id: TARGET, source: 'agy', host: 'host-a', bot: 'bot-alpha',
  title: '如何压低首字延迟', turns: 33, last_context: 122670, cache_hit_pct: 94, last_turn_cache_hit_pct: 98.1 };
const other = { ...target, id: 'agy:' + OTHER, raw_id: OTHER, host: 'host-b', bot: 'bot-beta',
  title: '隔夜复盘早报与纠偏方案', turns: 7, last_context: 120524, cache_hit_pct: 75.5 };
const context = { isRemote: true, hasMessages: true, sessionId: ORCA, usedTokens: 122670, agent: 'antigravity' };
const match = (ctx, cloud) => resolveSessionKv({ ...context, ...ctx }, { cloud });
const view = (kv) => [kv.matchedId, kv.cacheHitPct, kv.lastHitPct, kv.turns];

test('QA-KV-01 历史同上下文占比双云精确选中，缺目标时不得回退另一会话', () => {
  const [a, b] = normalizeCloudSessions([target, other]);
  for (const order of [[a, b], [b, a]]) {
    assert.deepEqual(view(match({ providerSessionId: TARGET }, order)), [target.id, 94, 98.1, 33]);
  }
  assert.equal(match({ providerSessionId: TARGET }, [b]).matched, false);
  assert.equal(match({}, [b]).matched, false);
});

test('QA-KV-02 已知 provider ID 冲突时，旧 Orca ID 或 tab 别名不能替代', () => {
  const [b] = normalizeCloudSessions([other]);
  const conflict = match({ providerSessionId: TARGET, tabId: OTHER }, [{ ...b, orcaSessionIds: [ORCA] }]);
  assert.equal(conflict.matched, false, '明确的 provider ID 冲突必须优先于 Orca/session/tab 别名');
});

test('QA-KV-03 同名同 bot 跨 host 时，即使短 ID 和上下文一致也不得选中', () => {
  const [b] = normalizeCloudSessions([{ ...other, title: target.title, bot: target.bot,
    raw_id: OTHER.slice(0, 8), last_context: target.last_context }]);
  assert.equal(match({ host: target.host, botName: target.bot, tabTitle: target.title, tabId: OTHER.slice(0, 8) }, [b]).matched, false);
});

test('QA-KV-04 云端显式末轮 0、缺失、null 与超界值分别处理', () => {
  const values = [0, undefined, null, -10, 110];
  assert.deepEqual(normalizeCloudSessions(values.map((last_turn_cache_hit_pct) => ({ ...target, last_turn_cache_hit_pct })))
    .map((row) => row.lastHitPct), [0, null, null, 0, 100]);
});

test('QA-KV-05 云端 Codex 单轮原始 token 的分母必须包含缓存一次', () => {
  const [row] = normalizeCloudSessions([{ id: 'codex:' + TARGET, source: 'codex', turns: 1, cache_hit_pct: 90,
    last_turn_input: 1000, last_turn_cache_read: 900, last_turn_output: 30, last_turn_total_tokens: 1030 }]);
  assert.equal(row.lastHitPct, 90);
});

test('QA-KV-06 引用其他 ID 的助手正文不能成为当前日志的硬关联', () => {
  const log = [
    { type: 'PLANNER_RESPONSE', content: '记录 orca_session_id:' + OTHER, input_tokens: 100, cache_read_tokens: 900 },
    { type: 'PLANNER_RESPONSE', input_tokens: 0, cache_read_tokens: 0 },
  ].map((row) => JSON.stringify(row)).join('\n') + '\n{"type":"PLANNER_RESPONSE"';
  const row = parseAgyTranscriptContent(log, TARGET);
  assert.deepEqual([row.cumHitPct, row.lastHitPct], [90, 90]);
  assert.deepEqual(row.orcaSessionIds, []);
});

test('QA-KV-07 本地三家 token 加权与真实最近有效模型步骤', () => {
  const jsonl = (events) => events.map((e) => JSON.stringify(e)).join('\n');
  const agy = parseAgyTranscriptContent(jsonl([
    { type: 'USER_INPUT' }, { type: 'PLANNER_RESPONSE', input_tokens: 1000, cache_read_tokens: 0 },
    { type: 'USER_INPUT' }, { type: 'PLANNER_RESPONSE', input_tokens: 100, cache_read_tokens: 1900 },
    { type: 'PLANNER_RESPONSE', input_tokens: 0, cache_read_tokens: 0 },
  ]) + '\n{"type":"PLANNER_RESPONSE"', TARGET);
  const count = (input_tokens, cached_input_tokens) => ({ type: 'event_msg', payload: { type: 'token_count',
    info: { total_token_usage: { input_tokens, cached_input_tokens } } } });
  const codex = parseCodexRolloutContent(jsonl([count(1000, 0), count(3000, 1900), count(3000, 1900), count(200, 100)]), TARGET);
  const cl = (id, time, usage, isSidechain = false) => ({
    type: 'assistant', sessionId: TARGET, timestamp: time, isSidechain, message: { id, usage },
  });
  const claude = parseClaudeTranscriptContent(jsonl([
    cl('last', '2026-01-02T03:00:00Z', { output_tokens: 20 }),
    cl('first', '2026-01-02T01:00:00Z', { input_tokens: 100, cache_creation_input_tokens: 900 }),
    cl('last', '2026-01-02T02:00:00Z', { input_tokens: 50, cache_read_input_tokens: 900, cache_creation_input_tokens: 50 }),
    cl('side', '2026-01-02T04:00:00Z', { input_tokens: 9000 }, true),
  ]), TARGET);
  assert.deepEqual([agy.cumHitPct, agy.lastHitPct, agy.turns], [63.3, 95, 2]);
  assert.deepEqual([codex.cumHitPct, codex.lastHitPct], [62.5, null]);
  assert.deepEqual([claude.cumHitPct, claude.lastHitPct], [45, 90]);
});

test('QA-KV-08 全局降级隔离 Compact 的热缓存保护', () => {
  const display = formatCacheHitDisplay(match({}, []), 98);
  assert.equal(display.barPct, null);
  const advisor = globalThis.__orcaPrismCompactAdvisor;
  if (!advisor) assert.fail('Compact 顾问未加载');
  const base = { enabled: true, usedTokens: 900000, maxTokens: 1000000, hasContextData: true, agent: 'antigravity' };
  assert.deepEqual(advisor.evaluateCompactAdvice({ ...base, cacheHitPct: display.barPct }),
    advisor.evaluateCompactAdvice({ ...base, cacheHitPct: null }));
});

test('QA-KV-09 usage_update 和 estimate 不计 KV，真实缓存零值仍计量', () => {
  const tracker = engine.createSessionStreamTracker();
  const estimated = { used: { kind: 'estimate', usage: { inputTokens: 1000, cacheReadInputTokens: 0 } } };
  tracker.ingestProtocolEvent(ORCA, { type: 'usage_update', usage: estimated }, 10000);
  tracker.ingestProtocolEvent(ORCA, { type: 'response_completed', turnId: 'est', usage: estimated }, 11000);
  assert.equal(tracker.getSessionMetrics(ORCA).liveKv, null);
  tracker.ingestProtocolEvent(ORCA, { type: 'response_completed', turnId: 'real',
    usage: { input_tokens: 1000, cache_read_tokens: 0 } }, 12000);
  assert.equal(tracker.getSessionMetrics(ORCA).liveKv.lastHitPct, 0);
});

test('QA-KV-10 AGY 最近一轮应按同一用户轮的多次模型调用加权', () => {
  const log = [
    { type: 'USER_INPUT' },
    { type: 'PLANNER_RESPONSE', input_tokens: 20, cache_read_tokens: 80 },
    { type: 'USER_INPUT' },
    { type: 'PLANNER_RESPONSE', input_tokens: 1000, cache_read_tokens: 0 },
    { type: 'PLANNER_RESPONSE', input_tokens: 100, cache_read_tokens: 900 },
  ].map((row) => JSON.stringify(row)).join('\n');
  assert.equal(parseAgyTranscriptContent(log, TARGET).lastHitPct, 45);
});

function track() {
  const tracker = engine.createSessionStreamTracker();
  const send = (type, timestamp, props = {}, sid = ORCA) => tracker.ingestProtocolEvent(sid, { type, timestamp, ...props }, timestamp);
  const start = (id = 't1', timestamp = 10000) => send('turn.open', timestamp, { turnId: id });
  const delta = (at, channel = 'assistant', id = 't1') => send('text.delta', at,
    { turnId: id, channel, text: '可见响应片段'.repeat(10) });
  const end = (at, id = 't1', visible_output_tokens = 100) => send('turn.end', at,
    { turnId: id, usage: { input_tokens: 100, cache_read_tokens: 900, visible_output_tokens } });
  return { tracker, send, start, delta, end, get: (sid = ORCA) => tracker.getSessionMetrics(sid) };
}

test('QA-A-01 同一轮 input.accepted 与 turn.open 不重置首字起表', () => {
  const t = track();
  t.send('input.accepted', 10000, { turnId: 't1' });
  t.start('t1', 10400);
  t.delta(10800, 'reasoning');
  t.send('tool_call', 10900, { status: 'in_progress', turnId: 't1' });
  t.delta(13000);
  t.delta(14100);
  t.end(14100);
  const result = t.get();
  assert.deepEqual({ raw: result.ttftRawSec, visible: result.ttftVisibleSec, tps: result.tps },
    { raw: 0.8, visible: 3, tps: 90.9 });
});

test('QA-A-02 明确后台并行工具期间正文持续时不扣吐字时长', () => {
  const t = track();
  t.start();
  t.delta(11000);
  t.send('tool_call', 11500, { background: true, blocking: false, turnId: 't1', status: 'in_progress' });
  t.delta(12200);
  t.end(12200);
  assert.equal(t.get().tps, 83.3);
});

test('QA-A-03 旧轮结束事件迟到不得结束新轮，也不得把其 usage 当作当前末轮', () => {
  const t = track();
  t.start('t1', 10000);
  t.delta(10200);
  t.end(11600);
  t.start('t2', 12000);
  t.delta(12500, 'assistant', 't2');
  t.end(12700, 't1');
  assert.equal(t.get().active, true);
  assert.equal(t.get().liveKv.turns, 1);
});

test('QA-A-04 取消后即使收到晚到的正文分片也不重新打开同一轮', () => {
  const t = track();
  t.start();
  t.delta(10200);
  t.send('turn.end', 12000, { turnId: 't1', stopReason: 'cancelled' });
  t.send('text.delta', 12400, { turnId: 't1', channel: 'assistant', text: '已取消后的残留', replay: true });
  assert.equal(t.get().active, false);
});

test('QA-A-05 回放快照与实时完成同一轮只计算一次 KV', () => {
  const t = track();
  t.send('snapshot', 10000, { page: { items: [{
    itemId: 'turn-t1', body: { kind: 'turn', turnId: 't1', state: 'completed',
      contextUsage: { inputTokens: 100, cacheReadInputTokens: 900 } },
  }] } });
  t.end(11000);
  assert.equal(t.get().liveKv.turns, 1);
});

test('QA-A-06 结构化窗口复用但 provider 身份跨重连变化时清空旧会话 KV', () => {
  const t = track();
  t.tracker.updateSessionMeta(ORCA, { providerSessionId: TARGET }, 10000);
  t.end(11000);
  t.tracker.updateSessionMeta(ORCA, { providerSessionId: OTHER }, 12000);
  assert.equal(t.get().providerSessionId, OTHER);
  assert.equal(t.get().liveKv, null);
});

test('QA-A-07 工具正文与空思考都不能算作首字，纯思考轮没有正文首字', () => {
  const t = track();
  t.start();
  t.send('agent_thought_chunk', 10100, { turnId: 't1', text: '' });
  t.send('text.delta', 10300, { turnId: 't1', channel: 'tool', text: '进程状态' });
  t.delta(10600, 'reasoning');
  t.end(12000, 't1', 0);
  assert.deepEqual([t.get().ttftRawSec, t.get().ttftVisibleSec, t.get().tps], [0.6, null, null]);
});

test('QA-A-08 短工具窗、MAD样本不足与MAD为零按固定门限处理', () => {
  const classify = engine.classifyRateSample;
  assert.equal(classify({ outputTokens: 80, streamingSec: 0.8, hasToolCall: true }).quality, 'short-tool-window');
  assert.equal(classify({ outputTokens: 240, streamingSec: 2, historyRates: [50, 50, 50] }).quality, 'ok');
  assert.equal(classify({ outputTokens: 240, streamingSec: 2, historyRates: [50, 50, 50, 50] }).quality, 'short-outlier');
  assert.equal(classify({ outputTokens: 100, streamingSec: 2, historyRates: [50, 50, 50, 50] }).quality, 'ok');
});

test('QA-A-09 B 启动后 A 接管，同一轮 DOM 片段和其他会话均不计入 A', () => {
  const t = track();
  t.tracker.notifyUserSubmit(ORCA, 10000);
  const dom = (nowMs, deltaText) => t.tracker.ingestDomMutation(ORCA, { running: true, deltaText, nowMs });
  dom(10400, '旧 DOM 片段'.repeat(25));
  assert.equal(t.get().source, 'dom-observer');
  t.start('t1', 10500);
  t.delta(11000);
  dom(11500, '额外 DOM 片段'.repeat(100));
  t.delta(12200);
  t.end(12200);
  assert.equal(t.get().tps, 83.3);
  assert.deepEqual([t.get(OTHER).tps, t.get(OTHER).liveKv], [null, null]);
  t.tracker.clearAll();
  assert.equal(t.tracker.size(), 0);
});

test('QA-A-10 同一接收批次的多条正文仍按各事件宿主时钟计速', () => {
  const t = track();
  const turn = { turnId: 't1', state: 'running', requestedAt: 10000 };
  t.send('batch', 12400, { batch: { items: [
    { itemId: 'turn-t1', observedAt: 10000, body: { kind: 'turn', ...turn } },
    { itemId: 'msg', observedAt: 11000, turnScope: { turnItemId: 't1' },
      body: { kind: 'message', role: 'assistant', text: '第一段正文'.repeat(15) } },
    { itemId: 'msg', observedAt: 12200, turnScope: { turnItemId: 't1' },
      body: { kind: 'message', role: 'assistant', text: '第一段正文'.repeat(15) + '第二段正文'.repeat(15) } },
  ] } });
  t.send('turn.end', 12400, { timestamp: 12200, turnId: 't1', usage: { visible_output_tokens: 100 } });
  assert.equal(t.get().tps, 83.3);
});

test('QA-A-11 关闭后拒绝旧订阅回调并回收异步迟到的订阅句柄', async () => {
  const source = readFileSync(new URL('../src/orca-runtime.js', import.meta.url), 'utf8');
  const slice = (start, end) => {
    const first = source.indexOf('  function ' + start + '(');
    const last = source.indexOf('  function ' + end + '(', first + 1);
    assert.ok(first >= 0 && last > first, '未找到渲染器订阅生命周期');
    return source.slice(first, last);
  };
  let resolveHandle;
  let callback;
  let unsubscribes = 0;
  const events = [];
  const config = { enabled: true };
  const streamTracker = { ingestProtocolEvent: (...args) => events.push(args) };
  const api = { runtime: { subscribe(_args, cb) {
    callback = cb;
    return new Promise((resolve) => { resolveHandle = resolve; });
  } } };
  const program = [
    'const activeSessionSub = { gen: 0, retryAfterMs: 0 };',
    'let protocolEventCount = 0;',
    'function teardownProtocolAndPlanB() { unsubscribeActiveSession(); }',
    slice('unsubscribeActiveSession', 'detectAgentRunningByDom'),
    '({ syncActiveProtocolSubscription, activeSessionSub });',
  ].join('\n');
  const { syncActiveProtocolSubscription, activeSessionSub } = runInNewContext(program, {
    config, destroyed: false, streamTracker, G: { api }, ensureStatusSubscription() {}, scheduleProtocolUiSync() {},
  });
  syncActiveProtocolSubscription(ORCA, '');
  callback({ type: 'snapshot' });
  assert.equal(events.length, 1);
  config.enabled = false;
  syncActiveProtocolSubscription(ORCA, '');
  callback({ type: 'batch' });
  resolveHandle({ unsubscribe() { unsubscribes += 1; } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(events.length, 1);
  assert.equal(activeSessionSub.active, false);
  assert.equal(unsubscribes, 1);
});
