import assert from 'node:assert/strict';
import { test } from 'node:test';
import '../src/i18n.js';
import '../src/stream-telemetry-engine.js';

const engine = globalThis.__orcaPrismStreamTelemetry;

test('extractProviderSessionId：准确提取底层提供方会话 ID 且绝不误取 Orca sessionId', () => {
  const legacyTurn =
    'legacy:antigravity:c2d2c5b0-5635-444d-a1e3-f2c096bce6ff:turn-lifecycle%3Ap%3A9f628715-12c6-4502-b604-c06f91c05975%3Aprompt%253A1796270737148';
  assert.equal(engine.extractProviderSessionId(legacyTurn), '9f628715-12c6-4502-b604-c06f91c05975');

  const legacyWithoutProvider = 'legacy:antigravity:c2d2c5b0-5635-444d-a1e3-f2c096bce6ff:misc-item';
  assert.equal(engine.extractProviderSessionId(legacyWithoutProvider), '');

  assert.equal(
    engine.extractProviderSessionId({ key: 'agy', id: '3944e14b-7d26-4a25-ab42-12dc3e53ef2b' }),
    '3944e14b-7d26-4a25-ab42-12dc3e53ef2b'
  );
  assert.equal(engine.extractProviderSessionId('agy:9F628715-12C6-4502-B604-C06F91C05975'), '9f628715-12c6-4502-b604-c06f91c05975');
  assert.equal(engine.extractProviderSessionId('codex:01a23719-bc09'), '01a23719-bc09');
});

test('方案 A：思写分离双口径 TTFT + 剔除思考与工具停顿的纯吐字 TPS + 精确 output_tokens', () => {
  const tracker = engine.createSessionStreamTracker({ pauseGapMs: 1500 });
  const sid = 'sess-plan-a-1';

  // t=0: 用户发起轮次
  tracker.ingestProtocolEvent(sid, { type: 'turn_start', turnId: 't-1' }, 10_000);
  // t=0.42s: 首个思考块到达 -> 记录 ttftRawSec = 0.42s，不记录 ttftVisibleSec
  tracker.ingestProtocolEvent(sid, { type: 'agent_thought_chunk', text: '正在规划架构...' }, 10_420);
  // t=3.20s: 思考持续到 3.2s，不计入吐字时间
  tracker.ingestProtocolEvent(sid, { type: 'agent_thought_chunk', text: '确认实现细节...' }, 13_200);
  // t=4.10s: 首个可见正文到达 -> ttftVisibleSec = 4.10s
  tracker.ingestProtocolEvent(sid, { type: 'agent_message_chunk', text: '第一段可见正文输出，开始解释原因。' }, 14_100);
  // t=5.10s: 连续吐字 1.0s
  tracker.ingestProtocolEvent(sid, { type: 'agent_message_chunk', text: '继续输出第二段关键结论与修复步骤。' }, 15_100);
  // t=5.15s: 发起工具调用并耗时 8.5s -> 立刻暂停吐字计时，这 8.5s 绝不计入 TPS！
  tracker.ingestProtocolEvent(sid, { type: 'tool_call', name: 'read_file' }, 15_150);
  tracker.ingestProtocolEvent(sid, { type: 'tool_call_update', status: 'running' }, 20_000);
  // t=13.65s: 工具返回，继续吐字 1.0s
  tracker.ingestProtocolEvent(sid, { type: 'agent_message_chunk', text: '工具核对完成，补充第三段总结内容。' }, 23_650);
  tracker.ingestProtocolEvent(sid, { type: 'agent_message_chunk', text: '最后给出验收结果与注意事项。' }, 24_650);
  // t=24.75s: 轮次完成，附带精确 usage（总 output=560，其中 reasoning=400，可见正文=160；纯吐字时间约 2.15s）
  tracker.ingestProtocolEvent(
    sid,
    {
      type: 'response_completed',
      turnId: 't-1',
      usage: {
        input_tokens: 2000,
        cache_read_input_tokens: 98000,
        output_tokens: 560,
        reasoning_tokens: 400,
      },
    },
    24_750
  );

  const m = tracker.getSessionMetrics(sid);
  assert.equal(m.source, 'protocol');
  assert.equal(m.ttftRawSec, 0.42);
  assert.equal(m.ttftVisibleSec, 4.1);
  // 纯吐字时长 = 1.0s + 0.05s(尾段) + 1.0s + 0.1s(尾段) = 2.15s；160 / 2.15 ≈ 74.4 tok/s（若未剔除 8.5s 工具停顿会跌至 ~15 tok/s）
  assert.ok(m.tps >= 70 && m.tps <= 80, `期望纯吐字 TPS 约 74.4 tok/s，实得 ${m.tps}`);
  assert.equal(m.exactTokens, true);
  assert.equal(m.quality, 'ok');
  // 同时直采了本轮精确 KV（98000 / 100000 = 98.0%）
  assert.equal(m.liveKv?.turns, 1);
  assert.equal(m.liveKv?.lastHitPct, 98);
  assert.equal(m.liveKv?.cumHitPct, 98);
});

test('方案 A：Orca 原生 agentSession.subscribe snapshot + batch 增量流与时钟去偏', () => {
  const tracker = engine.createSessionStreamTracker({ pauseGapMs: 1500 });
  const sid = 'c2d2c5b0-5635-444d-a1e3-f2c096bce6ff';

  // 首帧历史快照：包含旧消息和全零 estimate，绝不把历史文本当新吐字，也绝不把全零 estimate 当真实 KV
  tracker.ingestProtocolEvent(
    sid,
    {
      type: 'snapshot',
      hostNow: 1_700_000_000_000,
      page: {
        working: false,
        latestTurn: {
          itemId: 'legacy:antigravity:c2d2c5b0-5635-444d-a1e3-f2c096bce6ff:turn-lifecycle%3Ap%3A9f628715-12c6-4502-b604-c06f91c05975%3Aprompt%253A1',
          turn: {
            turnId: 'p:9f628715-12c6-4502-b604-c06f91c05975:prompt:1',
            state: 'completed',
            contextUsage: { used: { kind: 'estimate', usage: { inputTokens: 120000, cacheReadInputTokens: 0, outputTokens: 0 } } },
          },
        },
        items: [
          {
            itemId: 'hist-msg-1',
            observedAt: 1_699_999_990_000,
            body: { kind: 'message', role: 'assistant', blocks: [{ text: '历史旧消息文本，不应触发新轮次' }] },
          },
        ],
      },
    },
    100_000
  );

  let m = tracker.getSessionMetrics(sid);
  assert.equal(m.providerSessionId, '9f628715-12c6-4502-b604-c06f91c05975');
  assert.equal(m.tps, null);
  assert.equal(m.ttftSec, null);
  assert.equal(m.liveKv, null);

  // 新一轮实时 batch（模拟云端 hostNow 与本地时钟差 10 秒，但同域 hostTs 差值准确）
  const hostBase = 1_700_000_010_000;
  tracker.ingestProtocolEvent(
    sid,
    {
      type: 'batch',
      hostNow: hostBase,
      working: true,
      latestTurn: { turn: { turnId: 'p:9f628715-12c6-4502-b604-c06f91c05975:prompt:2', state: 'running', requestedAt: hostBase } },
      batch: { items: [] },
    },
    105_000
  );
  tracker.ingestProtocolEvent(
    sid,
    {
      type: 'batch',
      hostNow: hostBase + 600,
      working: true,
      batch: {
        items: [{ itemId: 'r-2', observedAt: hostBase + 600, body: { kind: 'message', role: 'reasoning', blocks: [{ text: '先核查日志' }] } }],
      },
    },
    105_600
  );
  tracker.ingestProtocolEvent(
    sid,
    {
      type: 'batch',
      hostNow: hostBase + 2200,
      working: true,
      batch: {
        items: [
          {
            itemId: 'a-2',
            observedAt: hostBase + 2200,
            body: { kind: 'message', role: 'assistant', blocks: [{ text: '第一批增量文本到达，内容足够长以开始流畅计时。' }] },
          },
        ],
      },
    },
    107_200
  );
  // 同一 itemId revision 递增，携带累计全文，必须按增量差值计算且中间停顿 2.5s 自动剔除
  tracker.ingestProtocolEvent(
    sid,
    {
      type: 'batch',
      hostNow: hostBase + 3500,
      working: true,
      batch: {
        items: [
          {
            itemId: 'a-2',
            observedAt: hostBase + 3500,
            body: {
              kind: 'message',
              role: 'assistant',
              blocks: [{ text: '第一批增量文本到达，内容足够长以开始流畅计时。第二批追加更多中文正文内容用于稳定吞吐采样。' }],
            },
          },
        ],
      },
    },
    108_500
  );
  tracker.ingestProtocolEvent(
    sid,
    {
      type: 'batch',
      hostNow: hostBase + 3600,
      working: false,
      latestTurn: { turn: { turnId: 'p:9f628715-12c6-4502-b604-c06f91c05975:prompt:2', state: 'completed' } },
      batch: { items: [] },
    },
    108_600
  );

  m = tracker.getSessionMetrics(sid);
  assert.equal(m.source, 'protocol');
  assert.equal(m.ttftRawSec, 0.6);
  assert.equal(m.ttftVisibleSec, 2.2);
  assert.ok(typeof m.tps === 'number' && m.tps > 15, `期望有效估算 TPS，实得 ${m.tps}`);
});

test('速率质检门禁：隔离 <1s 短工具窗口（short-tool-window）与 MAD 极端毛刺（short-outlier）', () => {
  // <1s 短窗口必须标记为 short-tool-window 并拒绝污染 TPS
  const shortWin = engine.classifyRateSample({ outputTokens: 42, streamingSec: 0.35, hasToolCall: true, historyRates: [65, 68, 70, 66] });
  assert.equal(shortWin.valid, false);
  assert.equal(shortWin.quality, 'short-tool-window');

  // 历史中位数约 68 tok/s，短窗口（<3s）突发 260 tok/s 极端毛刺必须被 MAD 门禁拦截
  const outlier = engine.classifyRateSample({
    outputTokens: 390,
    streamingSec: 1.5,
    hasToolCall: false,
    historyRates: [64, 68, 71, 67, 69, 66],
  });
  assert.equal(outlier.valid, false);
  assert.equal(outlier.quality, 'short-outlier');

  // 正常样本放行
  const normal = engine.classifyRateSample({
    outputTokens: 140,
    streamingSec: 2.0,
    hasToolCall: false,
    historyRates: [64, 68, 71, 67, 69, 66],
  });
  assert.equal(normal.valid, true);
  assert.equal(normal.quality, 'ok');
  assert.equal(normal.tps, 70);
});

test('方案 B 兜底：无协议事件时自动降级 DOM MutationObserver 观测并诚实标注来源，思考/工具期暂停计时', () => {
  const tracker = engine.createSessionStreamTracker({ pauseGapMs: 1500 });
  const sid = 'sess-plan-b-fallback';

  tracker.notifyUserSubmit(sid, 50_000);
  tracker.ingestDomMutation(sid, { running: true, visibleTextLen: 0, nowMs: 50_050 });
  // 思考块展开持续 3s：暂停吐字计时
  tracker.ingestDomMutation(sid, { running: true, visibleTextLen: 20, hasThinkingOrToolMutation: true, nowMs: 50_400 });
  tracker.ingestDomMutation(sid, { running: true, visibleTextLen: 50, hasThinkingOrToolMutation: true, nowMs: 53_000 });
  // 正文连续输出 1.6s
  tracker.ingestDomMutation(sid, {
    running: true,
    visibleTextLen: 110,
    deltaText: '这是一段由方案B实时观测到的清晰中文回复内容。',
    nowMs: 53_400,
  });
  tracker.ingestDomMutation(sid, {
    running: true,
    visibleTextLen: 185,
    deltaText: '继续平稳输出第二段正文，验证不含思考停顿时的纯吐字速率估算。',
    nowMs: 54_800,
  });
  tracker.ingestDomMutation(sid, { running: false, visibleTextLen: 185, nowMs: 54_900 });

  const m = tracker.getSessionMetrics(sid);
  assert.equal(m.source, 'dom-observer');
  assert.equal(engine.formatStreamSourceLabel(m, false), '实时观测 (估算)');
  assert.equal(m.ttftRawSec, 0.4);
  assert.equal(m.ttftVisibleSec, 3.4);
  assert.ok(typeof m.tps === 'number' && m.tps >= 15 && m.tps <= 90, `期望合理方案 B TPS，实得 ${m.tps}`);
});

test('跨会话严格隔离：会话 A 的速率与首字绝不泄漏到会话 B', () => {
  const tracker = engine.createSessionStreamTracker();
  const sessA = 'session-A';
  const sessB = 'session-B';

  tracker.ingestProtocolEvent(sessA, { type: 'turn_start', turnId: 'a1' }, 1000);
  tracker.ingestProtocolEvent(sessA, { type: 'agent_message_chunk', text: '会话 A 的第一批正文内容输出。' }, 1500);
  tracker.ingestProtocolEvent(sessA, { type: 'agent_message_chunk', text: '会话 A 的第二批正文内容输出。' }, 2800);
  tracker.ingestProtocolEvent(
    sessA,
    { type: 'response_completed', turnId: 'a1', usage: { input_tokens: 1000, cache_read_input_tokens: 9000, output_tokens: 104 } },
    2900
  );

  const mA = tracker.getSessionMetrics(sessA);
  const mB = tracker.getSessionMetrics(sessB);

  assert.equal(mA.source, 'protocol');
  assert.equal(mA.ttftVisibleSec, 0.5);
  assert.ok(mA.tps > 60);

  // 切到全新会话 B：所有实时遥测必须完全隔离归零
  assert.equal(mB.source, 'idle');
  assert.equal(mB.tps, null);
  assert.equal(mB.ttftRawSec, null);
  assert.equal(mB.ttftVisibleSec, null);
  assert.equal(mB.liveKv, null);
});

test('Orca 投射事件（input.accepted / turn.open / text.delta / turn.end）兼容与 usage_update 0 缓存估算拦截', () => {
  const tracker = engine.createSessionStreamTracker({ pauseGapMs: 1500 });
  const sid = 'sess-projected-1';

  tracker.ingestProtocolEvent(sid, { type: 'input.accepted', turnId: 'tp-1' }, 20_000);
  // 严禁把 usage_update 里的 0 缓存估算喂进 liveKv！
  tracker.ingestProtocolEvent(
    sid,
    { type: 'usage_update', usage: { input_tokens: 180000, cache_read_input_tokens: 0, output_tokens: 0 } },
    20_100
  );
  tracker.ingestProtocolEvent(sid, { type: 'text.delta', role: 'reasoning', delta: '思考步骤...' }, 20_350);
  tracker.ingestProtocolEvent(sid, { type: 'text.delta', role: 'assistant', delta: '正文首句已开始输出，内容清晰完整。' }, 21_850);
  tracker.ingestProtocolEvent(sid, { type: 'text.delta', role: 'assistant', delta: '继续第二段正文输出以跨过一秒有效窗口。' }, 23_150);
  tracker.ingestProtocolEvent(sid, { type: 'turn.end', turnId: 'tp-1' }, 23_250);

  const m = tracker.getSessionMetrics(sid);
  assert.equal(m.source, 'protocol');
  assert.equal(m.exactTokens, false);
  assert.equal(engine.formatStreamSourceLabel(m, false), '协议直采 (估算)');
  assert.equal(m.ttftRawSec, 0.35);
  assert.equal(m.ttftVisibleSec, 1.85);
  assert.ok(typeof m.tps === 'number' && m.tps > 10);
  assert.equal(m.liveKv, null, 'usage_update 的 0 缓存估算绝不可污染 liveKv');
});

test('回归 P0 #1：batch 中的 replay=true 旧编码帧与历史 snapshot 头不得篡改显式 provider 与活跃轮次', () => {
  const tracker = engine.createSessionStreamTracker();
  const sid = 'c2d2c5b0-5635-444d-a1e3-f2c096bce6ff';
  const provA = '9f628715-12c6-4502-b604-c06f91c05975';
  const provB = 'fc6a990e-49f6-4330-b3c0-9885f0172b5d';

  tracker.updateSessionMeta(sid, { providerSessionId: provA }, 10_000);
  tracker.ingestProtocolEvent(sid, { type: 'turn.open', turnId: 't-live', timestamp: 10_000 }, 10_000);
  tracker.ingestProtocolEvent(sid, { type: 'text.delta', turnId: 't-live', channel: 'assistant', text: '活跃新轮正文', timestamp: 10_500 }, 10_500);

  // 收到携带旧 provider B 编码的 replay=true batch item 与历史 latestTurn，严禁覆盖显式 provA 或打断活跃轮
  tracker.ingestProtocolEvent(
    sid,
    {
      type: 'batch',
      hostNow: 10_800,
      latestTurn: { itemId: `legacy:antigravity:${sid}:turn-lifecycle%3Ap%3A${provB}%3Aprompt%253A1`, replay: true },
      batch: {
        items: [
          {
            itemId: `legacy:antigravity:${sid}:item%3Ap%3A${provB}%3Aold`,
            replay: true,
            observedAt: 9_000,
            body: { kind: 'message', role: 'assistant', text: '历史回放旧消息' },
          },
        ],
      },
    },
    10_800
  );

  // 再收到含旧 provider B 编码的 snapshot 头，也不得覆盖显式 provA
  tracker.ingestProtocolEvent(
    sid,
    {
      type: 'snapshot',
      hostNow: 10_900,
      page: {
        latestTurn: { itemId: `legacy:antigravity:${sid}:turn-lifecycle%3Ap%3A${provB}%3Aprompt%253A1` },
        items: [],
      },
    },
    10_900
  );

  const m = tracker.getSessionMetrics(sid);
  assert.equal(m.providerSessionId, provA);
  assert.equal(m.active, true);
});

test('回归 P1 #4：turn.end 无 usage 先封口后，同轮首次 response_completed.usage 补录精确 TPS 与 KV 且不重复计费', () => {
  const tracker = engine.createSessionStreamTracker();
  const sid = 'sess-late-usage';

  tracker.ingestProtocolEvent(sid, { type: 'turn.open', turnId: 't1', timestamp: 10_000 }, 10_000);
  tracker.ingestProtocolEvent(sid, { type: 'text.delta', turnId: 't1', channel: 'assistant', text: '第一段可见正文内容。'.repeat(4), timestamp: 11_000 }, 11_000);
  tracker.ingestProtocolEvent(sid, { type: 'text.delta', turnId: 't1', channel: 'assistant', text: '第二段可见正文内容。'.repeat(4), timestamp: 12_200 }, 12_200);
  // 先到达不含 usage 的 turn.end
  tracker.ingestProtocolEvent(sid, { type: 'turn.end', turnId: 't1', timestamp: 12_200 }, 12_200);

  const mid = tracker.getSessionMetrics(sid);
  assert.equal(mid.active, false);
  assert.equal(mid.exactTokens, false);
  assert.equal(mid.liveKv, null);

  // 紧接着到达同轮权威 response_completed.usage（90 可见 token / 1.2s = 75.0 tok/s，KV = 90%）
  tracker.ingestProtocolEvent(
    sid,
    {
      type: 'response_completed',
      turnId: 't1',
      timestamp: 12_300,
      usage: { input_tokens: 100, cache_read_tokens: 900, visible_output_tokens: 90 },
    },
    12_300
  );

  let after = tracker.getSessionMetrics(sid);
  assert.equal(after.tps, 75);
  assert.equal(after.exactTokens, true);
  assert.equal(engine.formatStreamSourceLabel(after, false), '协议直采 · 本会话');
  assert.equal(after.liveKv?.turns, 1);
  assert.equal(after.liveKv?.lastHitPct, 90);
  assert.equal(after.liveKv?.cumHitPct, 90);

  // 再次收到重复的同轮 response_completed 必须防重复计费
  tracker.ingestProtocolEvent(
    sid,
    {
      type: 'response_completed',
      turnId: 't1',
      timestamp: 12_400,
      usage: { input_tokens: 100, cache_read_tokens: 900, visible_output_tokens: 90 },
    },
    12_400
  );
  after = tracker.getSessionMetrics(sid);
  assert.equal(after.liveKv?.turns, 1);
});

test('回归 P1 #5：新 turn.open 隐式封口未闭合旧轮，旧轮迟到正文绝不可顶掉新轮', () => {
  const tracker = engine.createSessionStreamTracker();
  const sid = 'sess-implicit-close';

  // 旧轮 t1 未收到 turn.end，新轮 t2 直接开启
  tracker.ingestProtocolEvent(sid, { type: 'turn.open', turnId: 't1', timestamp: 10_000 }, 10_000);
  tracker.ingestProtocolEvent(sid, { type: 'text.delta', turnId: 't1', channel: 'assistant', text: '旧轮开头', timestamp: 10_400 }, 10_400);
  tracker.ingestProtocolEvent(sid, { type: 'turn.open', turnId: 't2', timestamp: 12_000 }, 12_000);

  // 旧轮 t1 迟到一条正文分片，必须直接丢弃不得顶掉 t2
  tracker.ingestProtocolEvent(sid, { type: 'text.delta', turnId: 't1', channel: 'assistant', text: '旧轮迟到残留', timestamp: 12_300 }, 12_300);

  // 新轮 t2 正常输出并完成
  tracker.ingestProtocolEvent(sid, { type: 'text.delta', turnId: 't2', channel: 'assistant', text: '新轮首句正文'.repeat(8), timestamp: 12_600 }, 12_600);
  tracker.ingestProtocolEvent(sid, { type: 'text.delta', turnId: 't2', channel: 'assistant', text: '新轮第二段正文'.repeat(8), timestamp: 13_800 }, 13_800);
  tracker.ingestProtocolEvent(
    sid,
    { type: 'turn.end', turnId: 't2', timestamp: 13_800, usage: { input_tokens: 200, cache_read_tokens: 1800, visible_output_tokens: 96 } },
    13_800
  );

  const m = tracker.getSessionMetrics(sid);
  assert.equal(m.active, false);
  assert.equal(m.ttftVisibleSec, 0.6);
  assert.equal(m.tps, 80);
  assert.equal(m.liveKv?.turns, 1);
  assert.equal(m.liveKv?.lastHitPct, 90);
});

test('回归 R3-P0：异 provider 历史 snapshot（items 与 latestTurn）不得将旧 B 的 usage/封口写入显式 A 桶', () => {
  const tracker = engine.createSessionStreamTracker();
  const sid = 'c2d2c5b0-5635-444d-a1e3-f2c096bce6ff';
  const provA = '9f628715-12c6-4502-b604-c06f91c05975';
  const provB = 'fc6a990e-49f6-4330-b3c0-9885f0172b5d';

  tracker.updateSessionMeta(sid, { providerSessionId: provA }, 10_000);
  tracker.ingestProtocolEvent(sid, { type: 'turn.open', turnId: 't-live', timestamp: 10_000 }, 10_000);

  // 送入编码为旧 B 且带 75.5% contextUsage 的 completed 快照（含 items 与 latestTurn 双入口）
  tracker.ingestProtocolEvent(
    sid,
    {
      type: 'snapshot',
      hostNow: 10_500,
      page: {
        latestTurn: {
          itemId: `legacy:antigravity:${sid}:turn-lifecycle%3Ap%3A${provB}%3Aprompt%253A1`,
          turn: {
            turnId: `p:${provB}:prompt:1`,
            state: 'completed',
            contextUsage: { inputTokens: 245, cacheReadInputTokens: 755 },
          },
        },
        items: [
          {
            itemId: `legacy:antigravity:${sid}:item%3Ap%3A${provB}%3Aturn1`,
            body: {
              kind: 'turn',
              turnId: `p:${provB}:prompt:2`,
              state: 'completed',
              contextUsage: { inputTokens: 245, cacheReadInputTokens: 755 },
            },
          },
        ],
      },
    },
    10_500
  );

  const m = tracker.getSessionMetrics(sid);
  assert.equal(m.providerSessionId, provA);
  assert.equal(m.active, true);
  assert.equal(m.liveKv, null, '异 provider 快照中的 75.5% usage 绝不可污染当前 A 桶 liveKv');
});

test('回归 R3-P1：turn.end 携带 kind=estimate 时不可提前占用 usageAppliedTurnIds，后续权威 response_completed 须正常补录精确 TPS 与 KV', () => {
  const tracker = engine.createSessionStreamTracker();
  const sid = 'sess-estimate-then-exact';

  tracker.ingestProtocolEvent(sid, { type: 'turn.open', turnId: 't1', timestamp: 10_000 }, 10_000);
  tracker.ingestProtocolEvent(sid, { type: 'text.delta', turnId: 't1', channel: 'assistant', text: '第一段可见正文内容。'.repeat(4), timestamp: 11_000 }, 11_000);
  tracker.ingestProtocolEvent(sid, { type: 'text.delta', turnId: 't1', channel: 'assistant', text: '第二段可见正文内容。'.repeat(4), timestamp: 12_200 }, 12_200);
  // turn.end 仅带 kind=estimate（outputTokens=125），绝不可提前占用 usageAppliedTurnIds
  tracker.ingestProtocolEvent(
    sid,
    {
      type: 'turn.end',
      turnId: 't1',
      timestamp: 12_200,
      usage: { used: { kind: 'estimate', usage: { inputTokens: 1000, cacheReadInputTokens: 0, outputTokens: 125 } } },
    },
    12_200
  );

  const mid = tracker.getSessionMetrics(sid);
  assert.equal(mid.exactTokens, false);
  assert.equal(mid.liveKv, null);

  // 紧接着同轮权威 response_completed 到达：必须补录为 75.0 tok/s 精确 + 90.0% KV
  tracker.ingestProtocolEvent(
    sid,
    {
      type: 'response_completed',
      turnId: 't1',
      timestamp: 12_300,
      usage: { input_tokens: 100, cache_read_tokens: 900, visible_output_tokens: 90 },
    },
    12_300
  );

  const after = tracker.getSessionMetrics(sid);
  assert.equal(after.tps, 75);
  assert.equal(after.exactTokens, true);
  assert.equal(engine.formatStreamSourceLabel(after, false), '协议直采 · 本会话');
  assert.equal(after.liveKv?.turns, 1);
  assert.equal(after.liveKv?.lastHitPct, 90);
  assert.equal(after.liveKv?.cumHitPct, 90);
});

test('回归 R4-P0：异 provider batch（latestTurnForeign + working=false + 顶层 contextUsage）绝不可穿透误封口当前 A 轮或错记 75.5% KV', () => {
  const tracker = engine.createSessionStreamTracker();
  const sid = 'c2d2c5b0-5635-444d-a1e3-f2c096bce6ff';
  const provA = '9f628715-12c6-4502-b604-c06f91c05975';
  const provB = 'fc6a990e-49f6-4330-b3c0-9885f0172b5d';

  // 先确立显式 A 并打开正在运行的 A 轮次
  tracker.updateSessionMeta(sid, { providerSessionId: provA }, 10_000);
  tracker.ingestProtocolEvent(sid, { type: 'turn.open', turnId: 't-a1', timestamp: 10_000 }, 10_000);
  tracker.ingestProtocolEvent(sid, { type: 'text.delta', turnId: 't-a1', channel: 'assistant', text: 'A 轮正常流式输出中。'.repeat(5), timestamp: 11_000 }, 11_000);

  // 收到异 provider B 的 batch（latestTurnForeign=true, working=false, 顶层带 75.5% contextUsage）
  tracker.ingestProtocolEvent(
    sid,
    {
      type: 'batch',
      hostNow: 11_500,
      working: false,
      contextUsage: { inputTokens: 245, cacheReadInputTokens: 755 },
      latestTurn: {
        itemId: `legacy:antigravity:${sid}:turn-lifecycle%3Ap%3A${provB}%3Aprompt%253A1`,
        turn: { turnId: `p:${provB}:prompt:1`, state: 'completed' },
      },
      batch: { items: [] },
    },
    11_500
  );

  // 当前 A 轮次必须仍处于活跃运行态且未被污染
  let mid = tracker.getSessionMetrics(sid);
  assert.equal(mid.providerSessionId, provA);
  assert.equal(mid.active, true, '异 provider batch 绝不可穿透落入兜底分支关闭当前 A 轮');
  assert.equal(mid.liveKv, null, '异 provider batch 顶层 75.5% contextUsage 绝不可按 A 轮入账');

  // 再送一帧无 latestTurn、仅含异 provider items 且 working=false + 顶层 75.5% contextUsage 的 batch，同样不得穿透误封口
  tracker.ingestProtocolEvent(
    sid,
    {
      type: 'batch',
      hostNow: 11_700,
      working: false,
      contextUsage: { inputTokens: 245, cacheReadInputTokens: 755 },
      batch: {
        items: [
          {
            itemId: `legacy:antigravity:${sid}:turn-lifecycle%3Ap%3A${provB}%3Aprompt%253A2`,
            body: { kind: 'turn', turnId: `p:${provB}:prompt:2`, state: 'completed' },
          },
        ],
      },
    },
    11_700
  );

  mid = tracker.getSessionMetrics(sid);
  assert.equal(mid.providerSessionId, provA);
  assert.equal(mid.active, true, '无 latestTurn 但全为异 provider items 的 batch 同样不可穿透误封口 A 轮');
  assert.equal(mid.liveKv, null, '无 latestTurn 但全为异 provider items 的 batch 不可写入顶层 KV');

  // 随后 A 轮真正完成（携带 90% KV 与 96 可见 token / 1.2s = 80.0 tok/s）必须正常入账，不被去重误拒
  tracker.ingestProtocolEvent(sid, { type: 'text.delta', turnId: 't-a1', channel: 'assistant', text: 'A 轮第二段流式输出。'.repeat(5), timestamp: 12_200 }, 12_200);
  tracker.ingestProtocolEvent(
    sid,
    {
      type: 'turn.end',
      turnId: 't-a1',
      timestamp: 12_200,
      usage: { input_tokens: 100, cache_read_tokens: 900, visible_output_tokens: 96 },
    },
    12_200
  );

  const after = tracker.getSessionMetrics(sid);
  assert.equal(after.active, false);
  assert.equal(after.tps, 80);
  assert.equal(after.liveKv?.turns, 1);
  assert.equal(after.liveKv?.lastHitPct, 90);
  assert.equal(after.liveKv?.cumHitPct, 90);
});

test('回归 R5-P1 #1：合法 A 的 latestTurn 完成帧混有旧 B 唯一子项时，不得被 itemsOnlyForeignOrReplay 误丢弃', () => {
  const tracker = engine.createSessionStreamTracker();
  const sid = 'c2d2c5b0-5635-444d-a1e3-f2c096bce6ff';
  const provA = '9f628715-12c6-4502-b604-c06f91c05975';
  const provB = 'fc6a990e-49f6-4330-b3c0-9885f0172b5d';
  const turnA = `p:${provA}:prompt:1`;

  // 先确立显式 A 并正常流出正文，使首字和耗时达标（1.2s）
  tracker.updateSessionMeta(sid, { providerSessionId: provA }, 10_000);
  tracker.ingestProtocolEvent(sid, { type: 'turn.open', turnId: turnA, timestamp: 10_000 }, 10_000);
  tracker.ingestProtocolEvent(sid, { type: 'text.delta', turnId: turnA, channel: 'assistant', text: 'A 轮第一段输出。'.repeat(6), timestamp: 11_000 }, 11_000);
  tracker.ingestProtocolEvent(sid, { type: 'text.delta', turnId: turnA, channel: 'assistant', text: 'A 轮第二段输出。'.repeat(6), timestamp: 12_200 }, 12_200);

  // 收到 batch：items 内只有一条异 provider B 子项（itemsOnlyForeignOrReplay=true），但 latestTurn 是合法 A 的 completed 完成帧
  tracker.ingestProtocolEvent(
    sid,
    {
      type: 'batch',
      hostNow: 12_200,
      working: false,
      latestTurn: {
        itemId: `legacy:antigravity:${sid}:turn-lifecycle%3Ap%3A${provA}%3Aprompt%253A1`,
        turn: {
          turnId: turnA,
          state: 'completed',
          contextUsage: {
            inputTokens: 100,
            cacheReadInputTokens: 900,
            outputTokens: 96,
          },
        },
      },
      batch: {
        items: [
          {
            itemId: `legacy:antigravity:${sid}:turn-lifecycle%3Ap%3A${provB}%3Aprompt%253A9`,
            body: {
              kind: 'turn',
              turnId: `p:${provB}:prompt:9`,
              state: 'completed',
              contextUsage: { inputTokens: 245, cacheReadInputTokens: 755 },
            },
          },
        ],
      },
    },
    12_200
  );

  // 旧 B 子项必须被过滤（75.5% 未入账），同时 A 自己的 latestTurn 完成帧必须正常结算（非活跃、80 tok/s、90% KV）
  const after = tracker.getSessionMetrics(sid);
  assert.equal(after.providerSessionId, provA);
  assert.equal(after.active, false, '合法 A 的 latestTurn 完成帧绝不能被 itemsOnlyForeignOrReplay 误丢弃');
  assert.equal(after.tps, 80);
  assert.equal(after.liveKv?.turns, 1);
  assert.equal(after.liveKv?.lastHitPct, 90);
  assert.equal(after.liveKv?.cumHitPct, 90);
});

test('回归 R5-P1 #2：异源 envelope 含无归属正文子项须在最顶部直接早退，绝不污染当前 A 轮首答/TPS', () => {
  const tracker = engine.createSessionStreamTracker();
  const sid = 'c2d2c5b0-5635-444d-a1e3-f2c096bce6ff';
  const provA = '9f628715-12c6-4502-b604-c06f91c05975';
  const provB = 'fc6a990e-49f6-4330-b3c0-9885f0172b5d';

  // 先确立显式 A 并仅打开新轮（尚未出现 A 的首字）
  tracker.updateSessionMeta(sid, { providerSessionId: provA }, 10_000);
  tracker.ingestProtocolEvent(sid, { type: 'turn.open', turnId: 't-a2', timestamp: 10_000 }, 10_000);

  // 收到异源 B envelope（顶层 turnId 编码为 B），但 batch.items 内带无归属普通 assistant 正文
  tracker.ingestProtocolEvent(
    sid,
    {
      type: 'batch',
      hostNow: 10_300,
      working: true,
      turnId: `p:${provB}:prompt:3`,
      batch: {
        items: [
          {
            itemId: 'plain-assistant-msg-without-provider',
            observedAt: 10_300,
            body: {
              kind: 'message',
              role: 'assistant',
              text: '这是异源包里夹带的无归属正文，绝不可提前点亮 A 的首字或污染速率。'.repeat(4),
            },
          },
        ],
      },
    },
    10_300
  );

  const mid = tracker.getSessionMetrics(sid);
  assert.equal(mid.providerSessionId, provA);
  assert.equal(mid.active, true);
  assert.equal(mid.ttftSec, null, '异源 envelope 必须在处理 batch.items 前直接早退，绝不可提前点亮首字延迟');
  assert.equal(mid.ttftVisibleSec, null, '异源 envelope 绝不可提前点亮可见首答时刻');
  assert.equal(mid.tps, null, '异源 envelope 绝不可污染当前 A 轮 TPS');

  // 随后 A 轮在 11_000ms 真正输出首字并在 12_200ms 完成（TTFT 必为 1.0s，而非被污染成 0.3s；可见流时长 1.2s，96 / 1.2 = 80 tok/s）
  tracker.ingestProtocolEvent(sid, { type: 'text.delta', turnId: 't-a2', channel: 'assistant', text: 'A 轮真实首字输出。'.repeat(5), timestamp: 11_000 }, 11_000);
  tracker.ingestProtocolEvent(sid, { type: 'text.delta', turnId: 't-a2', channel: 'assistant', text: 'A 轮第二段真实输出。'.repeat(5), timestamp: 12_200 }, 12_200);
  tracker.ingestProtocolEvent(
    sid,
    {
      type: 'turn.end',
      turnId: 't-a2',
      timestamp: 12_200,
      usage: { input_tokens: 100, cache_read_tokens: 900, visible_output_tokens: 96 },
    },
    12_200
  );

  const after = tracker.getSessionMetrics(sid);
  assert.equal(after.active, false);
  assert.equal(after.ttftSec, 1);
  assert.equal(after.ttftVisibleSec, 1);
  assert.equal(after.tps, 80);
  assert.equal(after.liveKv?.lastHitPct, 90);
});

test('跨引擎/跨会话 TPS/TTFT/KV/Context 零串台与 Claude WS 用量直采（1M 上下文）', () => {
  const tracker = engine.createSessionStreamTracker();
  const sharedOrcaId = '77777777-8888-4999-8aaa-bbbbbbbbbbbb';
  const keyGemini = engine.buildScopedSessionKey(sharedOrcaId, 'antigravity', 'Gemini 4 Neon', 'local');
  const keyClaude = engine.buildScopedSessionKey(sharedOrcaId, 'claude', 'Opus 5.5', 'local');
  assert.notEqual(keyGemini, keyClaude);

  // 1) Gemini 会话测出 222.5 tok/s 与 94% KV
  tracker.updateSessionMeta(keyGemini, { agent: 'antigravity', model: 'Gemini 4 Neon' }, 1000);
  tracker.ingestProtocolEvent(keyGemini, { type: 'turn.open', turnId: 'g-1' }, 10_000);
  tracker.ingestProtocolEvent(keyGemini, { type: 'text.delta', turnId: 'g-1', channel: 'assistant', text: 'A'.repeat(100) }, 10_500);
  tracker.ingestProtocolEvent(keyGemini, { type: 'text.delta', turnId: 'g-1', channel: 'assistant', text: 'B'.repeat(100) }, 11_500);
  tracker.ingestProtocolEvent(keyGemini, { type: 'text.delta', turnId: 'g-1', channel: 'assistant', text: 'C'.repeat(100) }, 12_500);
  tracker.ingestProtocolEvent(
    keyGemini,
    { type: 'turn.end', turnId: 'g-1', usage: { input_tokens: 600, cache_read_tokens: 9400, visible_output_tokens: 445, windowTokens: 1_000_000 } },
    12_500
  );
  const gMetrics = tracker.getSessionMetrics(keyGemini);
  assert.equal(gMetrics.tps, 222.5);
  assert.equal(gMetrics.liveKv?.cumHitPct, 94);
  assert.equal(gMetrics.contextMax, 1_000_000);

  // 2) 切换到官方 Claude 会话（即使同 tab/sessionId）：所有指标必须纯净归零，绝不可残留 Gemini 的 222.5 tok/s
  const cEmpty = tracker.getSessionMetrics(keyClaude);
  assert.equal(cEmpty.tps, null);
  assert.equal(cEmpty.ttftSec, null);
  assert.equal(cEmpty.liveKv, null);
  assert.equal(cEmpty.contextUsed, null);
  assert.equal(cEmpty.source, 'idle');

  // 3) 即使同桶 updateSessionMeta 从 antigravity 切到 claude，也会立刻清空旧引擎 TPS/KV
  const singleBucket = 'same-bucket-switch';
  tracker.updateSessionMeta(singleBucket, { agent: 'antigravity', model: 'Gemini 4 Neon' }, 1000);
  tracker.ingestProtocolEvent(singleBucket, { type: 'turn.open', turnId: 'g-2' }, 20_000);
  tracker.ingestProtocolEvent(singleBucket, { type: 'text.delta', turnId: 'g-2', channel: 'assistant', text: 'X'.repeat(60) }, 20_500);
  tracker.ingestProtocolEvent(singleBucket, { type: 'text.delta', turnId: 'g-2', channel: 'assistant', text: 'Y'.repeat(60) }, 21_500);
  tracker.ingestProtocolEvent(singleBucket, { type: 'text.delta', turnId: 'g-2', channel: 'assistant', text: 'Z'.repeat(60) }, 22_500);
  tracker.ingestProtocolEvent(singleBucket, { type: 'turn.end', turnId: 'g-2', usage: { input_tokens: 100, cache_read_tokens: 900, visible_output_tokens: 200 } }, 22_500);
  assert.equal(tracker.getSessionMetrics(singleBucket).tps, 100);
  tracker.updateSessionMeta(singleBucket, { agent: 'claude', model: 'Opus 5.5' }, 25_000);
  assert.equal(tracker.getSessionMetrics(singleBucket).tps, null);
  assert.equal(tracker.getSessionMetrics(singleBucket).liveKv, null);

  // 4) Claude WS usage_update 仅补全 contextUsed / contextMax（不污染 liveKv），turn.end / response_completed 再精准记录 KV
  tracker.updateSessionMeta(keyClaude, { agent: 'claude', model: 'Opus 5.5' }, 30_000);
  tracker.ingestProtocolEvent(
    keyClaude,
    {
      type: 'usage_update',
      usage: { input_tokens: 2000, cache_creation_input_tokens: 8000, cache_read_input_tokens: 140000, output_tokens: 500, windowTokens: 1_000_000 },
    },
    30_100
  );
  const afterUsageUpdate = tracker.getSessionMetrics(keyClaude);
  assert.equal(afterUsageUpdate.liveKv, null, 'usage_update 不得喂入 liveKv');
  assert.equal(afterUsageUpdate.contextUsed, 150500);
  assert.equal(afterUsageUpdate.contextMax, 1_000_000);

  tracker.ingestProtocolEvent(keyClaude, { type: 'turn.open', turnId: 'c-1' }, 31_000);
  tracker.ingestProtocolEvent(keyClaude, { type: 'text.delta', turnId: 'c-1', channel: 'assistant', text: 'Claude 正常首字输出。'.repeat(6) }, 31_800);
  tracker.ingestProtocolEvent(keyClaude, { type: 'text.delta', turnId: 'c-1', channel: 'assistant', text: '继续第二段正文。'.repeat(6) }, 33_000);
  tracker.ingestProtocolEvent(
    keyClaude,
    {
      type: 'response_completed',
      turnId: 'c-1',
      usage: {
        input_tokens: 500,
        cache_creation: { ephemeral_5m_input_tokens: 1500, ephemeral_1h_input_tokens: 0 },
        cache_read_input_tokens: 148000,
        visible_output_tokens: 96,
        windowTokens: 1_000_000,
      },
    },
    33_000
  );
  const cDone = tracker.getSessionMetrics(keyClaude);
  assert.equal(cDone.tps, 80);
  assert.equal(cDone.ttftVisibleSec, 0.8);
  assert.equal(cDone.liveKv?.cumHitPct, 98.7);
  assert.equal(cDone.contextUsed, 150096);
  assert.equal(cDone.contextMax, 1_000_000);
});

test('orca-runtime.js 不再回退全局 avgTps 且暴露标准会话契约字段', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/orca-runtime.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /\beffectiveTps\s*=\s*liveTps\s*\?\?\s*cloudAvgTps\b/, '严禁将全局 cloudAvgTps 混入当前会话 TPS');
  assert.doesNotMatch(src, /\beffectiveTtft\s*=\s*liveTtft\s*\?\?\s*cloudAvgTtft\b/, '严禁将全局 cloudAvgTtft 混入当前会话 TTFT');
  for (const field of ['sessionMatched', 'contextUsed', 'contextMax', 'cacheHit', 'lastTurnCacheHit', 'cacheSource', 'ccProStatus', 'ccProError']) {
    assert.ok(src.includes(field), `orca-runtime.js 缺少契约字段: ${field}`);
  }
});
