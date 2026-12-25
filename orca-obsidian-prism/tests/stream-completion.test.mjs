import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import '../src/i18n.js';
import '../src/stream-telemetry-engine.js';
import '../src/telemetry-view-model.js';

const engine = globalThis.__orcaPrismStreamTelemetry;
const view = globalThis.__orcaPrismTelemetryView;
const provider = '11111111-2222-4333-8444-555555555555';
const sessionId = 'session-completion';
const hostStart = 1_700_000_000_000;
const lifecycleId = (agent, turnId) =>
  `legacy:${agent}:${agent === 'claude' ? provider : sessionId}:${encodeURIComponent(`turn-lifecycle:${turnId}`)}`;

function runningTurn(agent = 'claude', turnId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee') {
  const tracker = engine.createSessionStreamTracker();
  tracker.updateSessionMeta(sessionId, { agent, providerSessionId: provider });
  const itemId = lifecycleId(agent, turnId);
  const send = (payload, elapsed) => tracker.ingestProtocolEvent(sessionId, payload, 10_000 + elapsed);
  const batch = (items, elapsed, extra = {}) => send({
    type: 'batch', hostNow: hostStart + elapsed, working: true,
    latestTurn: { itemId, turn: { turnId, state: 'running', requestedAt: hostStart } },
    batch: { items }, ...extra,
  }, elapsed);
  batch([{ itemId, observedAt: hostStart, body: { kind: 'turn', turnId, state: 'running', requestedAt: hostStart } }], 0);
  const message = (role, text, elapsed) => ({
    itemId: `${role}-message`, observedAt: hostStart + elapsed,
    turnScope: { turnItemId: itemId }, body: { kind: 'message', role, text },
  });
  batch([message('reasoning', '思考', 10)], 10);
  batch([message('assistant', '本轮正文'.repeat(15), 29_300)], 29_300);
  batch([message('assistant', '本轮正文'.repeat(30), 30_300)], 30_300);
  return { tracker, turnId, itemId, send, batch };
}

for (const [agent, turnId] of [
  ['claude', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'],
  // AGY 的原始 turnId 自带编码，必须只移除生命周期 itemId 的外层编码。
  ['antigravity', `p:${provider}:prompt%3A12345-test`],
]) {
  test(`${agent} 生命周期 itemId 与原始 turnId 共用起表、完成与迟到 usage 去重`, () => {
    const { tracker, itemId, batch, send } = runningTurn(agent, turnId);
    let metrics = tracker.getSessionMetrics(sessionId);
    assert.equal(metrics.active, true);
    assert.equal(metrics.ttftRawSec, 0.01);
    assert.equal(metrics.ttftVisibleSec, 29.3);
    assert.ok(metrics.tps > 0, 'latestTurn 不得重置或封闭同轮正文计时');
    const estimate = { used: { kind: 'estimate', usage: { inputTokens: 100, outputTokens: 0 } } };
    batch([{ itemId, body: { kind: 'turn', turnId, state: 'completed', contextUsage: estimate } }], 30_400, {
      working: false, latestTurn: { itemId, turn: { turnId, state: 'completed', contextUsage: estimate } },
    });
    metrics = tracker.getSessionMetrics(sessionId);
    assert.equal(metrics.active, false);
    assert.equal(metrics.ttftVisibleSec, 29.3);
    assert.equal(metrics.source, 'protocol');
    assert.equal(metrics.exactTokens, false);
    assert.equal(metrics.liveKv, null);
    const usage = { input_tokens: 100, cache_read_input_tokens: 900, visible_output_tokens: 100, output_tokens: 100 };
    send({ type: 'response_completed', turnId, usage }, 31_000);
    const exact = tracker.getSessionMetrics(sessionId);
    assert.equal(exact.exactTokens, true);
    assert.equal(exact.liveKv.turns, 1);
    assert.equal(exact.liveKv.lastHitPct, 90);
    send({ type: 'response_completed', turnId: itemId, usage }, 31_100);
    assert.equal(tracker.getSessionMetrics(sessionId).liveKv.turns, 1);
    batch([{ itemId: 'late-message', turnScope: { turnItemId: itemId }, body: { kind: 'message', role: 'assistant', text: '迟到正文' } }], 31_200);
    assert.equal(tracker.getSessionMetrics(sessionId).active, false);
  });
}

for (const path of ['latestTurn', 'item', 'response_completed', 'turn_completed', 'snapshot', 'snapshot-item', 'working=false', 'working=false-no-latest', 'status=idle', 'status-working=false']) {
  test(`协议估算轮次通过 ${path} 确定结单，无须精确 usage`, () => {
    const { tracker, turnId, itemId, send } = runningTurn();
    const terminal = { itemId, turn: { turnId, state: 'completed' } };
    if (path === 'latestTurn') send({ type: 'batch', latestTurn: terminal, batch: { items: [] } }, 31_000);
    else if (path === 'item') send({ type: 'batch', batch: { items: [{ itemId, body: { kind: 'turn', turnId, state: 'completed' } }] } }, 31_000);
    else if (path === 'snapshot') send({ type: 'snapshot', page: { working: false, latestTurn: terminal, items: [{ itemId, body: { kind: 'turn', turnId, state: 'completed' } }] } }, 31_000);
    else if (path === 'snapshot-item') send({ type: 'snapshot', page: { items: [{ itemId, body: { kind: 'turn', turnId, state: 'completed' } }] } }, 31_000);
    else if (path === 'working=false') send({ type: 'batch', working: false, latestTurn: { itemId, turn: { turnId, state: 'running' } } }, 31_000);
    else if (path === 'working=false-no-latest') send({ type: 'batch', working: false }, 31_000);
    else if (path === 'status=idle') tracker.updateSessionMeta(sessionId, { status: 'idle' }, 41_000);
    else if (path === 'status-working=false') tracker.updateSessionMeta(sessionId, { working: false }, 41_000);
    else send({ type: path, turnId }, 31_000);
    const metrics = tracker.getSessionMetrics(sessionId);
    assert.equal(metrics.active, false);
    assert.equal(metrics.ttftRawSec, 0.01);
    assert.equal(metrics.ttftVisibleSec, 29.3);
    assert.equal(metrics.source, 'protocol');
    assert.equal(metrics.exactTokens, false);
    assert.ok(metrics.tps > 0);
    assert.equal(metrics.liveKv, null);
  });
}

test('完成快照后的编码 scope 正文不得重开；旧轮完成不得关闭新轮', () => {
  const { tracker, itemId, turnId, send } = runningTurn();
  send({ type: 'snapshot', page: { working: false, latestTurn: { itemId, turn: { turnId, state: 'completed' } } } }, 31_000);
  send({ type: 'batch', batch: { items: [{ itemId: 'late', turnScope: { turnItemId: itemId }, body: { kind: 'message', role: 'assistant', text: '迟到' } }] } }, 31_100);
  assert.equal(tracker.getSessionMetrics(sessionId).active, false);
  send({ type: 'turn_start', turnId: 'new-turn' }, 32_000);
  send({ type: 'response_completed', turnId: itemId, usage: { input_tokens: 1, cache_read_input_tokens: 999 } }, 33_000);
  assert.equal(tracker.getSessionMetrics(sessionId).active, true);
  assert.equal(tracker.getSessionMetrics(sessionId).liveKv, null);
});

test('过期或重复广播的 idle 不误杀新轮，当前 idle 与显式停止仍正常结单', () => {
  const oldStatusAt = hostStart - 1000;
  for (const formatTime of [(ms) => ms, (ms) => new Date(ms).toISOString()]) {
    for (const withHostClock of [true, false]) {
      const tracker = engine.createSessionStreamTracker();
      tracker.updateSessionMeta(sessionId, { status: 'idle', statusStartedAt: formatTime(oldStatusAt) }, 9000);
      tracker.ingestProtocolEvent(sessionId, {
        type: 'turn_start', turnId: 'new-turn', ...(withHostClock ? { timestamp: hostStart } : {}),
      }, 10_000);
      tracker.updateSessionMeta(sessionId, { agent: 'claude' }, 10_010);
      tracker.updateSessionMeta(sessionId, { status: 'idle', statusStartedAt: formatTime(oldStatusAt) }, 10_020);
      assert.equal(tracker.getSessionMetrics(sessionId).active, true, '旧 idle 重播不能结束新轮，即使尚无主机起表时间');
      tracker.ingestProtocolEvent(sessionId, { type: 'agent_message_chunk', turnId: 'new-turn', text: '本轮正文' }, 10_100);
      assert.equal(tracker.getSessionMetrics(sessionId).ttftVisibleSec, 0.1, '后续正文仍可进入状态机');
      tracker.updateSessionMeta(sessionId, { status: 'idle', statusStartedAt: formatTime(hostStart + 1000) }, 11_000);
      assert.equal(tracker.getSessionMetrics(sessionId).active, false, '本轮之后的新 idle 正常结单');
    }
    const tracker = engine.createSessionStreamTracker();
    tracker.ingestProtocolEvent(sessionId, { type: 'turn_start', turnId: 'fresh', timestamp: hostStart }, 10_000);
    tracker.updateSessionMeta(sessionId, { status: 'idle', statusStartedAt: formatTime(oldStatusAt) }, 10_010);
    assert.equal(tracker.getSessionMetrics(sessionId).active, true, '首次收到但早于本轮的 idle 也应忽略');
    tracker.updateSessionMeta(sessionId, { status: 'idle', statusStartedAt: formatTime(oldStatusAt), working: false }, 10_020);
    assert.equal(tracker.getSessionMetrics(sessionId).active, false, '显式 working=false 仍可确定结单');
    tracker.ingestProtocolEvent(sessionId, { type: 'turn_start', turnId: 'equal-time', timestamp: hostStart }, 11_000);
    tracker.updateSessionMeta(sessionId, { status: 'idle', statusStartedAt: formatTime(hostStart) }, 11_010);
    assert.equal(tracker.getSessionMetrics(sessionId).active, false, '时间戳等于本轮起表时仍正常结单');
    tracker.ingestProtocolEvent(sessionId, { type: 'turn_start', turnId: 'no-time' }, 12_000);
    tracker.updateSessionMeta(sessionId, { status: 'idle' }, 12_010);
    assert.equal(tracker.getSessionMetrics(sessionId).active, false, '无状态时间戳的现有结单行为保持不变');
  }
});

test('snapshot 历史 completed item 不误关空 turnId 活跃轮，历史 usage 与匹配轮次结单仍保留', () => {
  const tracker = engine.createSessionStreamTracker();
  tracker.updateSessionMeta(sessionId, { agent: 'claude' });
  tracker.ingestProtocolEvent(sessionId, { type: 'turn_start' }, 10_000);
  tracker.ingestProtocolEvent(sessionId, {
    type: 'snapshot', page: { items: [{
      itemId: lifecycleId('claude', 'history'),
      body: { kind: 'turn', turnId: 'history', state: 'completed', contextUsage: {
        input_tokens: 100, cache_read_input_tokens: 900,
      } },
    }] },
  }, 10_010);
  let metrics = tracker.getSessionMetrics(sessionId);
  assert.equal(metrics.active, true);
  assert.equal(metrics.liveKv.turns, 1);
  assert.equal(metrics.liveKv.lastHitPct, 90);
  tracker.ingestProtocolEvent(sessionId, { type: 'agent_message_chunk', turnId: 'new-turn', text: '本轮正文' }, 10_100);
  metrics = tracker.getSessionMetrics(sessionId);
  assert.equal(metrics.active, true);
  assert.equal(metrics.ttftVisibleSec, 0.1, '历史快照不能重置原有活跃轮次的起表');
  tracker.ingestProtocolEvent(sessionId, { type: 'snapshot', page: { items: [{
    itemId: lifecycleId('claude', 'new-turn'), body: { kind: 'turn', turnId: 'new-turn', state: 'completed' },
  }] } }, 10_200);
  assert.equal(tracker.getSessionMetrics(sessionId).active, false);
  tracker.ingestProtocolEvent(sessionId, { type: 'agent_message_chunk', turnId: 'history', text: '迟到历史正文' }, 10_300);
  assert.equal(tracker.getSessionMetrics(sessionId).active, false, '历史已完成轮次仍登记封口，迟到分片不能重开');
});

for (const validRate of [false, true]) {
  test(`胶囊与吞吐弹窗共用完成态：${validRate ? '有效速率显示末轮' : '无有效速率退出生成中且不借用云端均值'}`, () => {
    const { tracker, turnId, send } = validRate ? runningTurn() : (() => {
      const tracker = engine.createSessionStreamTracker();
      tracker.ingestProtocolEvent(sessionId, { type: 'turn_start', turnId: 'short' }, 10_000);
      tracker.ingestProtocolEvent(sessionId, { type: 'agent_message_chunk', turnId: 'short', text: '简短回复' }, 39_300);
      return { tracker, turnId: 'short', send: (event) => tracker.ingestProtocolEvent(sessionId, event, 40_000) };
    })();
    send({ type: 'response_completed', turnId }, 31_000);
    const metrics = tracker.getSessionMetrics(sessionId);
    const speed = view.resolveSessionSpeed({ streamMeta: metrics, isWorking: metrics.active, formatSourceLabel: engine.formatStreamSourceLabel });
    const display = view.buildSpeedView(speed, { cloudAvgTps: 244, cloudAvgTtftSec: 1.15 });
    assert.equal(display.chip.state, validRate ? 'last' : 'idle');
    assert.notEqual(display.chip.text, '生成中');
    assert.notEqual(display.badge, '生成中');
    assert.notEqual(display.tpsText, '生成中');
    assert.equal(speed.sourceLabel, '协议直采 (估算)');
    assert.equal(speed.ttftVisibleSec, 29.3);
    assert.ok(display.cloudNote.includes('非本会话，仅供参考'));
    if (!validRate) assert.equal(speed.tps, null);
  });
}

test('标准化轮次键前仍检查异源/重放归属，DOM 不接管活跃协议轮次', () => {
  const turnId = `p:${provider}:prompt%3A12345-test`;
  const { tracker, itemId, send } = runningTurn('antigravity', turnId);
  const foreign = '99999999-8888-4777-8666-555555555555';
  for (const event of [
    { type: 'response_completed', turnId: lifecycleId('antigravity', `p:${foreign}:prompt%3A12345-test`) },
    { type: 'batch', working: false, providerSessionId: foreign },
    { type: 'batch', working: false, latestTurn: { itemId: lifecycleId('antigravity', `p:${foreign}:prompt%3A12345-test`), turn: { state: 'completed' } } },
    { type: 'batch', working: false, batch: { items: [{ itemId, replay: true, body: { kind: 'turn', turnId, state: 'completed' } }] } },
    { type: 'batch', working: false, latestTurn: { itemId, replay: true, turn: { turnId, state: 'completed' } } },
  ]) {
    send(event, 31_000);
    assert.equal(tracker.getSessionMetrics(sessionId).active, true);
  }
  tracker.ingestDomMutation(sessionId, { running: false, nowMs: 41_000 });
  assert.equal(tracker.getSessionMetrics(sessionId).active, true);
  send({ type: 'response_completed', turnId }, 32_000);
  assert.equal(tracker.getSessionMetrics(sessionId).active, false);
});

const source = readFileSync(new URL('../src/orca-runtime.js', import.meta.url), 'utf8');
function runtimeFunction(start, end) {
  const first = source.indexOf(`  function ${start}(`);
  const last = source.indexOf(`  function ${end}(`, first + 1);
  assert.ok(first >= 0 && last > first);
  return source.slice(first, last);
}

test('官方 idle 按来源环境与 provider 桶结单，切走/隐藏面板不漏收且同 ID 跨环境隔离', () => {
  const tracker = engine.createSessionStreamTracker();
  const key = (sid, env) => engine.buildScopedSessionKey(sid, 'claude', '', env);
  for (const bucket of [key('active', 'remote'), key('hidden', 'remote'), key('active', '')]) {
    tracker.updateSessionMeta(bucket, { agent: 'claude', providerSessionId: provider });
    tracker.ingestProtocolEvent(bucket, { type: 'turn_start', turnId: bucket }, 10_000);
  }
  let synced = 0;
  const ingest = runInNewContext(`${runtimeFunction('ingestStatusResponse', 'refreshRuntimeEnvironmentNames')}; ingestStatusResponse;`, {
    streamTracker: tracker, streamLib: engine,
    activeSessionSub: { sessionId: 'active', envId: 'remote', bucketKey: key('active', 'remote') },
    scheduleProtocolUiSync() { synced += 1; },
  });
  ingest({ sessions: [{ sessionId: 'active', agent: 'claude', status: 'idle' }] }, '');
  assert.equal(tracker.getSessionMetrics(key('active', '')).active, false);
  assert.equal(tracker.getSessionMetrics(key('active', 'remote')).active, true);
  assert.equal(synced, 0);
  ingest({ result: { sessions: [
    { sessionId: 'active', agent: 'claude', status: 'idle' },
    { sessionId: 'hidden', agent: 'claude', working: false },
  ] } }, 'remote');
  assert.equal(tracker.getSessionMetrics(key('active', 'remote')).active, false);
  assert.equal(tracker.getSessionMetrics(key('hidden', 'remote')).active, false);
  assert.equal(synced, 1);
  assert.equal(tracker.size(), 3, '状态事件不再创建未隔离的裸 sessionId 桶');
});

test('远端状态订阅回调保留环境来源', async () => {
  let response;
  const received = [];
  const ensure = runInNewContext(`${runtimeFunction('ensureStatusSubscription', 'unsubscribeActiveSession')}; ensureStatusSubscription;`, {
    destroyed: false, config: { enabled: true }, streamTracker: {}, statusSubEntries: new Map(), statusSubGen: 0, protocolEventCount: 0,
    G: { api: { runtimeEnvironments: { subscribe(_args, handlers) { response = handlers.onResponse; return {}; } } } },
    ingestStatusResponse: (...args) => received.push(args),
  });
  ensure('remote');
  response({ sessions: [] });
  assert.equal(received[0][1], 'remote');
});
