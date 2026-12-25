import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import '../src/i18n.js';
import '../src/stream-telemetry-engine.js';
import '../src/session-kv-matcher.js';
import '../src/compact-advisor.js';
import '../src/quota-pool-router.js';
import '../src/telemetry-view-model.js';

const tv = globalThis.__orcaPrismTelemetryView;
const engine = globalThis.__orcaPrismStreamTelemetry;
const kvLib = globalThis.__orcaPrismSessionKv;
const advisor = globalThis.__orcaPrismCompactAdvisor;
const router = globalThis.__orcaPrismPoolRouter;

// 统一构造 6 渠道配额池（Gemini / Claude(AGY) / Codex / Hapi / DS / CC Pro）
function makeSixPools({ ccPro = 'available' } = {}) {
  const pools = {
    gemini: {
      id: 'gemini', kind: 'window', label: 'Gemini', tabLabel: 'Gemini', provider: 'AGY · Gemini', available: true,
      h5: { remainingPct: 97.4, resetText: '3h 30m' }, weekly: { remainingPct: 98.7, resetText: '6d 17h' },
    },
    claude: {
      id: 'claude', kind: 'window', label: 'Claude', tabLabel: 'Claude', provider: 'AGY · Claude & GPT', available: true,
      h5: { remainingPct: 100, resetText: '' }, weekly: { remainingPct: 37.1, resetText: '2d 20h' },
    },
    codex: {
      id: 'codex', kind: 'window', label: 'Codex', tabLabel: 'Codex', provider: 'Codex / ChatGPT', available: true,
      h5: { remainingPct: 99, resetText: '2h 52m' }, weekly: { remainingPct: 82, resetText: '5d 21h' },
    },
    'magpie:hapi': {
      id: 'magpie:hapi', magpieId: 'hapi', kind: 'balance', label: 'Hapi', tabLabel: 'Hapi', provider: 'Hapi · Magpie API',
      available: true, balanceDisplay: '$95.74', balanceValue: 95.74, currency: 'USD', currencySymbol: '$',
      cost7dActual: 3.88, cost7dDisplay: '$3.88', cost7dCurrency: 'USD', last: false,
      models: ['hapi/claude-opus-5-5'], matchTokens: ['hapi'],
    },
    'magpie:deepseek': {
      id: 'magpie:deepseek', magpieId: 'deepseek', kind: 'balance', label: 'DeepSeek', tabLabel: 'DS', provider: 'DeepSeek · Magpie API',
      available: true, balanceDisplay: '¥1514.16', balanceValue: 1514.16, currency: 'CNY', currencySymbol: '¥', last: false,
      models: ['deepseek/deepseek-chat'], matchTokens: ['deepseek'],
    },
  };
  if (ccPro !== 'absent') {
    const deferred = ccPro === 'deferred';
    pools['cc-pro'] = {
      id: 'cc-pro', magpieId: null, kind: 'window', label: 'Claude Code', tabLabel: 'CC Pro', provider: 'Claude Code · Official',
      available: !deferred, readDeferred: deferred,
      ccProStatus: deferred ? 'none' : 'ok',
      ccProError: null,
      h5: deferred ? null : { remainingPct: 87.5, resetText: '3h 10m' },
      weekly: deferred ? null : { remainingPct: 64, resetText: '4d 12h' },
      models: [], matchTokens: [],
    };
  }
  return pools;
}

function feedCompletedTurn(tracker, sid, t0 = 10_000) {
  tracker.ingestProtocolEvent(sid, { type: 'turn_start', turnId: 'g-1' }, t0);
  tracker.ingestProtocolEvent(sid, { type: 'agent_message_chunk', text: '第一段可见正文输出，开始解释原因。' }, t0 + 400);
  tracker.ingestProtocolEvent(sid, { type: 'agent_message_chunk', text: '继续输出第二段关键结论与修复步骤。' }, t0 + 1_400);
  tracker.ingestProtocolEvent(sid, { type: 'agent_message_chunk', text: '最后给出验收结果与注意事项。' }, t0 + 2_400);
  tracker.ingestProtocolEvent(
    sid,
    {
      type: 'response_completed',
      turnId: 'g-1',
      usage: { input_tokens: 2000, cache_read_input_tokens: 98000, output_tokens: 160 },
    },
    t0 + 2_500
  );
}

test('会话作用域键：与协议订阅键同构，缺失身份时按工作区 + 模型兜底隔离', () => {
  assert.equal(tv.buildConversationKey({ sessionId: 'sess-claude-0001' }), 'local:sess-claude-0001');
  assert.equal(tv.buildConversationKey({ sessionId: 'sess-a', envId: 'env-remote-1' }), 'env-remote-1:sess-a');
  assert.equal(tv.buildConversationKey({ tabId: 'tab-9' }), 'local:tab:tab-9');
  assert.equal(
    tv.buildConversationKey({ worktreePath: 'D:/work/demo', modelRaw: 'Opus 5.5' }),
    'local:wt:D:/work/demo|Opus 5.5'
  );
  assert.equal(tv.buildConversationKey({}), '');
  assert.equal(tv.normalizeModelScope('Opus 5.5 · High'), 'opus 5.5');
  assert.equal(tv.normalizeModelScope('Gemini 4 Neon · 高'), 'gemini 4 neon');
});

test('作用域状态机：切会话进入宽限同步期，同会话切模型压制上一模型残留速率直至新样本到达', () => {
  const scope = tv.createConversationScope({ settleMs: 1600 });
  const first = scope.observe({ baseKey: 'local:gem-1', modelKey: 'gemini 4 neon', fingerprint: '222.5|0.4|0.6', nowMs: 1_000 });
  assert.equal(first.changed, true);
  assert.equal(first.generation, 1);
  assert.equal(first.settling, false, '首次挂载不应闪烁同步中');
  assert.equal(first.suppressCarryover, false);

  const same = scope.observe({ baseKey: 'local:gem-1', modelKey: 'gemini 4 neon', fingerprint: '222.5|0.4|0.6', nowMs: 1_200 });
  assert.equal(same.changed, false, '同一作用域重复观测必须幂等');

  // 切会话：新会话自身历史数据合法，不压制，但进入宽限期
  const sw = scope.observe({ baseKey: 'local:cc-1', modelKey: 'opus 5.5', fingerprint: '', nowMs: 2_000 });
  assert.equal(sw.changed, true);
  assert.equal(sw.sessionChanged, true);
  assert.equal(sw.generation, 2);
  assert.equal(sw.settling, true);
  assert.equal(sw.suppressCarryover, false);
  assert.equal(scope.observe({ baseKey: 'local:cc-1', modelKey: 'opus 5.5', fingerprint: '', nowMs: 3_700 }).settling, false);

  // 同会话切模型：上一模型末轮速率指纹被压制
  scope.observe({ baseKey: 'local:agy-2', modelKey: 'gemini 4 neon', fingerprint: '210.0|0.3|0.5', nowMs: 5_000 });
  const mc = scope.observe({ baseKey: 'local:agy-2', modelKey: 'claude opus 5.5', fingerprint: '210.0|0.3|0.5', nowMs: 6_000 });
  assert.equal(mc.modelChanged, true);
  assert.equal(mc.sessionChanged, false);
  assert.equal(mc.suppressCarryover, true);
  assert.equal(
    scope.observe({ baseKey: 'local:agy-2', modelKey: 'claude opus 5.5', fingerprint: '210.0|0.3|0.5', nowMs: 6_500 }).suppressCarryover,
    true
  );
  // 新模型首轮样本到达后立即解除压制
  const fresh = scope.observe({ baseKey: 'local:agy-2', modelKey: 'claude opus 5.5', fingerprint: '48.2|1.1|1.9', nowMs: 9_000 });
  assert.equal(fresh.suppressCarryover, false);
  assert.equal(
    scope.observe({ baseKey: 'local:agy-2', modelKey: 'claude opus 5.5', fingerprint: '210.0|0.3|0.5', nowMs: 9_500 }).suppressCarryover,
    false,
    '解除后不得重新压制'
  );
});

test('Gemini → Claude 切会话：底栏速率绝不残留上一会话或全局云端均值（222.5 tok/s）', () => {
  const tracker = engine.createSessionStreamTracker({ pauseGapMs: 1500 });
  feedCompletedTurn(tracker, 'gem-session-0001');
  const gemMeta = tracker.getSessionMetrics('gem-session-0001');
  assert.ok(gemMeta.tps > 0, 'Gemini 会话应产生实测速率');

  const scope = tv.createConversationScope();
  scope.observe({ baseKey: 'local:gem-session-0001', modelKey: 'gemini 4 neon', fingerprint: tv.metricsFingerprint(gemMeta), nowMs: 1 });

  const ccMeta = tracker.getSessionMetrics('cc-session-0001');
  const sw = scope.observe({ baseKey: 'local:cc-session-0001', modelKey: 'opus 5.5', fingerprint: tv.metricsFingerprint(ccMeta), nowMs: 2 });
  const speed = tv.resolveSessionSpeed({ streamMeta: ccMeta, ext: null, suppressCarryover: sw.suppressCarryover, isWorking: false });
  assert.equal(speed.tps, null);
  assert.equal(speed.state, 'idle');
  assert.equal(speed.source, 'idle');

  const view = tv.buildSpeedView(speed, { cloudAvgTps: 222.5, cloudAvgTtftSec: 0.84 });
  assert.equal(view.chip.state, 'idle');
  assert.equal(view.chip.text, '待机');
  assert.equal(view.chip.value, null);
  assert.ok(!view.chip.text.includes('222.5') && !view.chip.title.includes('222.5'), '底栏胶囊严禁出现全局均值');
  assert.match(view.cloudNote, /222\.5 tok\/s/);
  assert.match(view.cloudNote, /非本会话/);

  // 回到 Gemini 会话：其自身数据完整保留，跨会话零污染
  const back = tracker.getSessionMetrics('gem-session-0001');
  const backSpeed = tv.resolveSessionSpeed({ streamMeta: back, isWorking: false });
  assert.equal(backSpeed.tps, gemMeta.tps);
  assert.equal(tv.buildSpeedView(backSpeed).chip.state, 'last');
});

test('速率分态：实时 / 生成中 / 末轮 / 守护进程每会话扩展回退 / 切模型残留压制', () => {
  const live = tv.resolveSessionSpeed({ streamMeta: { active: true, tps: 61.25, ttftRawSec: 0.5, ttftVisibleSec: 1.2, source: 'protocol' } });
  assert.equal(live.state, 'live');
  assert.equal(tv.buildSpeedView(live).chip.value, '61.3');
  assert.equal(tv.buildSpeedView(live).badge, '实时');

  const waiting = tv.resolveSessionSpeed({ streamMeta: { active: false, tps: null }, isWorking: true });
  assert.equal(waiting.state, 'waiting');
  assert.equal(tv.buildSpeedView(waiting).chip.text, '生成中');
  assert.equal(waiting.sourceLabel, '等待首字');

  const ext = tv.normalizeSessionExtension({ sessionId: 'cc-session-0001', tps: 47.8, ttftMs: 1350 });
  const daemon = tv.resolveSessionSpeed({ streamMeta: null, ext });
  assert.equal(daemon.source, 'daemon');
  assert.equal(daemon.tps, 47.8);
  assert.equal(daemon.ttftSec, 1.35);
  assert.equal(daemon.sourceLabel, '守护进程 · 本会话');

  const carry = tv.resolveSessionSpeed({
    streamMeta: { active: false, tps: 222.5, ttftRawSec: 0.4, ttftVisibleSec: 0.6, source: 'protocol' },
    ext,
    suppressCarryover: true,
  });
  assert.equal(carry.tps, null, '切模型后上一模型末轮速率必须压制');
  assert.equal(carry.source, 'idle', '压制期间不得以守护进程扩展冒充');
  assert.match(tv.buildSpeedView(carry).chip.title, /已切换模型/);

  // NaN / 负数 / 字符串垃圾值一律降级
  const junk = tv.resolveSessionSpeed({ streamMeta: { tps: NaN, ttftRawSec: -1, ttftVisibleSec: 'abc', source: 'protocol' } });
  assert.equal(junk.tps, null);
  assert.equal(junk.ttftSec, null);
  assert.equal(junk.state, 'idle');
});

test('后端每会话扩展：严格身份校验，异会话 / 无身份 / provider 冲突一律拒收，非法字段降级为 null', () => {
  const payload = {
    sessionTelemetry: {
      'cc-session-0001': {
        providerSessionId: '9f628715-12c6-4502-b604-c06f91c05975',
        tps: 52.4,
        ttft: 1.6,
        contextUsed: 84_000,
        contextMax: 200_000,
        cacheHit: 93.14,
        lastTurnCacheHit: 101,
        cacheReadTokens: 812_000,
        cacheCreationTokens: 15_200,
        cacheSource: 'local-claude',
        sessionMatched: true,
        quotaSource: 'cc-pro',
      },
      'gem-session-0001': { tps: 222.5, cacheHit: 77 },
    },
    activeSession: { tps: 999 },
  };
  const ext = tv.pickSessionExtension(payload, {
    conversationKey: 'local:cc-session-0001',
    sessionId: 'cc-session-0001',
    providerSessionId: '9f628715-12c6-4502-b604-c06f91c05975',
  });
  assert.ok(ext);
  assert.equal(ext.tps, 52.4);
  assert.equal(ext.ttftSec, 1.6);
  assert.equal(ext.contextUsed, 84_000);
  assert.equal(ext.contextMax, 200_000);
  assert.equal(ext.cacheHitPct, 93.1);
  assert.equal(ext.lastTurnCacheHitPct, 100, '超界百分比钳制到 100');
  assert.equal(ext.cacheReadTokens, 812_000);
  assert.equal(ext.cacheCreationTokens, 15_200);
  assert.equal(ext.sessionMatched, true);
  assert.equal(ext.quotaSource, 'cc-pro');

  // 当前会话不在映射中：绝不借用 Gemini 会话或无身份 activeSession 的数据
  assert.equal(tv.pickSessionExtension(payload, { conversationKey: 'local:other-session-9', sessionId: 'other-session-9' }), null);

  // sessionId 命中但 providerSessionId 冲突：硬拒
  assert.equal(
    tv.pickSessionExtension(payload, { sessionId: 'cc-session-0001', providerSessionId: '00000000-0000-4000-8000-000000000000' }),
    null
  );

  // 弱身份（local / cloud）不得撞车
  assert.equal(tv.pickSessionExtension({ sessionTelemetry: { local: { tps: 10 } } }, { sessionId: 'local' }), null);

  // 数组形态 + providerSessionId 身份 + 毫秒 ttft 自动换算 + 垃圾值降级
  const arr = tv.pickSessionExtension(
    { sessionTelemetry: [{ providerSessionId: 'abcdef12-3456-4789-8abc-def012345678', ttft: 2400, contextMax: 'NaN', cacheHit: null, tps: -3 }] },
    { providerSessionId: 'claude:abcdef12-3456-4789-8abc-def012345678' }
  );
  assert.ok(arr);
  assert.equal(arr.ttftSec, 2.4);
  assert.equal(arr.contextMax, null);
  assert.equal(arr.cacheHitPct, null);
  assert.equal(arr.tps, null);
  assert.equal(arr.sessionMatched, null);
});

test('会话阶段分类：已匹配 / 待首轮 / 生成中 / 远端同步中 / 远端未收录 / 本机待写入 / 未识别 / 切换宽限期', () => {
  const p = (o) => tv.classifySessionPhase(o).phase;
  assert.equal(p({ sessionKv: { matched: true } }), 'matched');
  assert.equal(p({ sessionKv: { isBlank: true } }), 'blank');
  assert.equal(p({ sessionKv: {}, isWorking: true }), 'working');
  assert.equal(p({ sessionKv: {}, isRemote: true, cloudSyncPending: true }), 'remote-syncing');
  assert.equal(p({ sessionKv: {}, isRemote: true }), 'remote-unmatched');
  assert.equal(p({ sessionKv: {} }), 'local-pending');
  assert.equal(p({ hasIdentity: false, sessionKv: {} }), 'detached');
  assert.equal(p({ sessionKv: { isBlank: true }, settling: true }), 'switching');
  assert.equal(p({ sessionKv: { matched: true }, settling: true }), 'matched', '已有数据时不显示同步中');
  assert.equal(p({ sessionKv: {}, isWorking: true, settling: true }), 'working');
  assert.equal(tv.classifySessionPhase({ sessionKv: { isBlank: true } }).label, '新会话 · 暂未产生首轮统计');

  assert.equal(tv.isCloudSyncPending({ lastRequestAt: 10_000, cloudUpdatedAt: 5_000, nowMs: 12_000 }), true);
  assert.equal(tv.isCloudSyncPending({ lastRequestAt: 10_000, cloudUpdatedAt: 11_000, nowMs: 12_000 }), false, '云端已刷新');
  assert.equal(tv.isCloudSyncPending({ lastRequestAt: 10_000, cloudUpdatedAt: 5_000, nowMs: 40_001 }), false, '超时后不再显示同步中');
  assert.equal(tv.isCloudSyncPending({ lastRequestAt: 0, cloudUpdatedAt: 0, nowMs: 1 }), false);
});

test('缓存命中视图：已匹配展示读取 / 写入分项，未匹配以分态引导替代生硬「未匹配到当前会话」', () => {
  // 1) Claude 协议直采：累计 + 末轮 + cache read / creation 分项
  const tracker = engine.createSessionStreamTracker({ pauseGapMs: 1500 });
  const sid = 'cc-session-kv-01';
  tracker.ingestProtocolEvent(sid, { type: 'turn_start', turnId: 'c-1' }, 1_000);
  tracker.ingestProtocolEvent(sid, { type: 'agent_message_chunk', text: '好的，开始分析。' }, 1_500);
  tracker.ingestProtocolEvent(
    sid,
    {
      type: 'response_completed',
      turnId: 'c-1',
      usage: { input_tokens: 1200, cache_read_input_tokens: 84_000, cache_creation_input_tokens: 6_000, output_tokens: 80 },
    },
    2_000
  );
  const meta = tracker.getSessionMetrics(sid);
  const ctx = {
    sessionId: sid, agent: 'claude', modelRaw: 'Opus 5.5', isRemote: false, usedTokens: 91_200,
    hasContextData: true, isWorking: false, hasMessages: true, protocolKv: meta.liveKv,
  };
  const kv = kvLib.resolveSessionKv(ctx, { local: [], cloud: [] });
  assert.equal(kv.source, 'protocol-live');
  const display = kvLib.formatCacheHitDisplay(kv, null);
  const breakdown = tv.resolveCacheBreakdown({ liveKv: meta.liveKv, family: 'claude' });
  assert.equal(breakdown.origin, 'protocol');
  assert.equal(breakdown.readText, '84k tok');
  assert.equal(breakdown.creationText, '6k tok');
  const view = tv.buildCacheView({
    sessionKv: kv,
    kvDisplay: display,
    phase: tv.classifySessionPhase({ sessionKv: kv }),
    breakdown,
    matchedSourceLabel: kvLib.formatCacheSourceLabel(kv, display.source),
  });
  assert.equal(view.chip.state, 'value');
  assert.equal(view.chip.text, `缓存 ${kv.cacheHitPct.toFixed(1)}%`);
  assert.equal(view.vialKey, '缓存命中 (本会话)');
  assert.deepEqual(view.mini.rows.map((r) => r.key), ['cum', 'last', 'read', 'create', 'source']);
  assert.equal(view.mini.badge, '已匹配');
  assert.equal(view.mini.note, '');

  // 2) 无分项时平滑降级为累计 + 末轮 + 来源 3 行（与原 E2E 版式一致）
  const plain = tv.buildCacheView({
    sessionKv: { matched: true, cacheHitPct: 91.24, lastHitPct: 97.5, turns: 6, source: 'cloud-session' },
    kvDisplay: { label: '缓存命中 (本会话)', valueText: '91.2% · 末轮 97.5%', barPct: 91.2, source: 'cloud-session' },
    matchedSourceLabel: '云端会话 · 6 轮',
  });
  assert.deepEqual(plain.mini.rows.map((r) => [r.key, r.value]), [
    ['cum', '91.2%'],
    ['last', '97.5%'],
    ['source', '云端会话 · 6 轮'],
  ]);
  assert.equal(plain.vialValue, '91.2% · 末轮 97.5%');

  // 3) 空白新会话：待首轮，不借用任何全局均值
  const blankKv = { matched: false, isBlank: true, source: 'blank' };
  const blank = tv.buildCacheView({
    sessionKv: blankKv,
    kvDisplay: kvLib.formatCacheHitDisplay(blankKv, 88.8),
    phase: tv.classifySessionPhase({ sessionKv: blankKv }),
  });
  assert.equal(blank.chip.text, '缓存 待首轮');
  assert.equal(blank.chip.state, 'empty');
  assert.equal(blank.mini.badge, '待首轮');
  assert.match(blank.mini.note, /首条消息/);
  assert.equal(blank.vialValue, '新会话 · 暂未产生首轮统计');
  assert.ok(!JSON.stringify(blank).includes('88.8'), '空白会话严禁出现全局均值');

  // 4) 远端未匹配 + 全局 7 日兜底：试管保留明确标注，底栏胶囊不冒充本会话
  const remoteKv = { matched: false, isBlank: false, source: 'unmatched' };
  const remote = tv.buildCacheView({
    sessionKv: remoteKv,
    kvDisplay: kvLib.formatCacheHitDisplay(remoteKv, 91.2),
    phase: tv.classifySessionPhase({ sessionKv: remoteKv, isRemote: true, cloudSyncPending: true }),
  });
  assert.equal(remote.chip.text, '缓存 同步中');
  assert.equal(remote.chip.state, 'pending');
  assert.equal(remote.vialKey, '缓存命中 (全局7日)');
  assert.equal(remote.vialValue, '91.2%');
  assert.match(remote.mini.reference, /全局 7 日均值 91\.2%（非本会话/);
  assert.equal(remote.mini.rows.find((r) => r.key === 'source').value, '远端会话 · 云端同步中…');
  assert.ok(!remote.mini.rows.some((r) => r.value === '未匹配到当前会话'));

  // 5) 分项降级：Gemini 无写入不显示写入行；matchedKv 透传；全部缺失 / 非法返回 null
  const gem = tv.resolveCacheBreakdown({ liveKv: { turns: 2, cacheReadTokens: 98_000, cacheCreationTokens: 0 }, family: 'gemini' });
  assert.equal(gem.readText, '98k tok');
  assert.equal(gem.creationText, null);
  const fromMatchedKv = tv.resolveCacheBreakdown({
    matchedKv: { matched: true, cacheReadTokens: 180_000, cacheCreationTokens: 16_000, inputTokens: 4_000 },
    family: 'claude',
  });
  assert.equal(fromMatchedKv.origin, 'matched');
  assert.equal(fromMatchedKv.readText, '180k tok');
  assert.equal(fromMatchedKv.creationText, '16k tok');
  assert.equal(tv.resolveCacheBreakdown({ ext: { cacheReadTokens: null, cacheCreationTokens: NaN }, liveKv: { turns: 0 } }), null);
  assert.equal(tv.resolveCacheBreakdown({}), null);
});

test('守护进程每会话缓存扩展并入：仅在前端未命中且后端未否认匹配时采纳', () => {
  const ext = tv.normalizeSessionExtension({ sessionId: 'cc-session-0001', cacheHit: 92.5, lastTurnCacheHit: 99.1, turns: 7, cacheSource: 'local-claude' });
  const merged = tv.mergeExtensionIntoSessionKv({ matched: false, isBlank: false, source: 'unmatched' }, ext, 'cloud');
  assert.equal(merged.matched, true);
  assert.equal(merged.source, 'daemon-session');
  assert.equal(merged.cacheHitPct, 92.5);
  assert.equal(merged.lastHitPct, 99.1);
  const view = tv.buildCacheView({ sessionKv: merged, kvDisplay: kvLib.formatCacheHitDisplay(merged, null) });
  assert.equal(view.mini.rows.find((r) => r.key === 'source').value, '本机 Claude · 7 轮');

  const denied = tv.mergeExtensionIntoSessionKv({ matched: false, source: 'unmatched' }, { ...ext, sessionMatched: false });
  assert.equal(denied.matched, false);
  const blank = tv.mergeExtensionIntoSessionKv({ matched: false, isBlank: true, source: 'blank' }, ext);
  assert.equal(blank.isBlank, true, '空白会话绝不采纳任何扩展命中率');
  const already = { matched: true, cacheHitPct: 50, source: 'cloud-session' };
  assert.equal(tv.mergeExtensionIntoSessionKv(already, ext), already);
  assert.equal(tv.mergeExtensionIntoSessionKv({ matched: false }, { ...ext, cacheHitPct: null }).matched, false);
});

test('上下文刻度：Claude 无实测按 200k / 1M 推断并叠加自动压缩刻线，实测窗口优先，无统计显示「—」而非 0%', () => {
  const claude200 = tv.resolveContextScale({ modelRaw: 'Opus 5.5', agent: 'claude', maxTokens: 512_000, hasContextData: false });
  assert.deepEqual([claude200.family, claude200.windowTokens, claude200.windowLabel, claude200.known], ['claude', 200_000, '200k', false]);
  const claude1m = tv.resolveContextScale({ modelRaw: 'Claude Opus 5.5 [1m]', hasContextData: false });
  assert.deepEqual([claude1m.windowTokens, claude1m.windowLabel, claude1m.oneMillion], [1_000_000, '1M', true]);
  const measured = tv.resolveContextScale({ modelRaw: 'Opus 5.5', maxTokens: 1_000_000, hasContextData: true });
  assert.deepEqual([measured.windowTokens, measured.known, measured.oneMillion], [1_000_000, true, true]);
  const gemini = tv.resolveContextScale({ modelRaw: 'Gemini 4 Neon', hasContextData: false });
  assert.equal(gemini.windowTokens, 512_000, '非 Claude 无实测沿用原默认刻度');

  const th200 = advisor.resolveCompactThresholds({ modelRaw: 'Opus 5.5', maxTokens: 200_000 });
  const empty = tv.buildContextView({
    usedTokens: 0, maxTokens: 200_000, usedPct: 0, hasContextData: false, scale: claude200, thresholds: th200,
    phase: tv.classifySessionPhase({ sessionKv: { isBlank: true } }),
  });
  assert.equal(empty.pctText, '—');
  assert.equal(empty.state, 'empty');
  assert.equal(empty.rangeText, '— / 200k tok');
  assert.equal(empty.scaleText, '200k 窗口 · 预估');
  assert.equal(empty.bigText, '新会话 · 尚未占用上下文');
  assert.equal(empty.tickPct, 80, 'Claude 200k 自动压缩线 160k 位于 80%');

  const th1m = advisor.resolveCompactThresholds({ modelRaw: 'Opus 5.5', maxTokens: 1_000_000 });
  const full = tv.buildContextView({
    usedTokens: 312_400, maxTokens: 1_000_000, usedPct: 31.2, hasContextData: true, scale: measured, thresholds: th1m,
  });
  assert.equal(full.pctText, '31%');
  assert.equal(full.rangeText, '312k / 1M tok');
  assert.equal(full.scaleText, '1M 窗口');
  assert.equal(full.tickPct, 80);
  assert.equal(full.bigText, '31% 已用 · 69% 剩余');
});

test('配额胶囊：CC Pro vs Claude(AGY) 渠道标签与加载中 / 待读取 / 未接入 / 不可用 / ccProStatus 分态', () => {
  const pools = makeSixPools();
  const chip = (poolId, extra = {}) =>
    tv.buildQuotaChipView({
      pool: pools[poolId] || null,
      poolId,
      poolExists: Boolean(pools[poolId]),
      chipText: router.formatTightestQuotaChip(pools[poolId]),
      chipTitle: router.formatQuotaChipTitle(pools[poolId]),
      statusTone: router.resolvePoolStatusTag(pools[poolId]).tone,
      ...extra,
    });

  const cc = chip('cc-pro');
  assert.deepEqual([cc.tag, cc.valueText, cc.state, cc.family, cc.channel], ['CC Pro', '周 64%', 'ok', 'claude', 'official']);
  assert.match(cc.title, /Claude Code Pro（官方订阅）/);

  const agy = chip('claude');
  assert.deepEqual([agy.tag, agy.valueText, agy.channel, agy.tone], ['Claude', '周 37%', 'agy', 'warn']);
  assert.match(agy.title, /Claude · AGY（共享额度）/);

  const hapi = chip('magpie:hapi');
  assert.deepEqual([hapi.tag, hapi.valueText, hapi.kind], ['', 'Hapi $95.74', 'balance']);

  const deferredPools = makeSixPools({ ccPro: 'deferred' });
  const deferred = tv.buildQuotaChipView({ pool: deferredPools['cc-pro'], poolId: 'cc-pro', chipText: '配额 —' });
  assert.deepEqual([deferred.tag, deferred.valueText, deferred.state, deferred.tone], ['CC Pro', '待读取', 'deferred', 'muted']);

  const refreshing = tv.buildQuotaChipView({ pool: { ...pools.claude, available: false }, poolId: 'claude', refreshing: true });
  assert.deepEqual([refreshing.valueText, refreshing.state], ['同步中', 'loading']);
  const booting = tv.buildQuotaChipView({ pool: { ...pools.gemini, available: false }, poolId: 'gemini', neverFetched: true });
  assert.deepEqual([booting.valueText, booting.state], ['加载中', 'loading']);
  const unavailable = tv.buildQuotaChipView({ pool: { ...pools.claude, available: false }, poolId: 'claude', chipText: '配额 —' });
  assert.deepEqual([unavailable.tag, unavailable.valueText, unavailable.state], ['Claude', '—', 'unavailable']);
  const missing = tv.buildQuotaChipView({ pool: null, poolId: 'cc-pro', poolExists: false });
  assert.deepEqual([missing.tag, missing.valueText, missing.state], ['CC Pro', '未接入', 'unconfigured']);

  // ccProStatus 全量状态映射到胶囊文本与空态引导文案
  const statusCases = [
    ['proxy_required', '需代理', '未配置显式代理（CC Pro 禁止无代理直连）'],
    ['no_credentials', '未登录', '未发现有效的 Claude Pro 登录凭证'],
    ['token_expired', '已过期', 'Claude Pro OAuth 凭证已过期，请在 Orca 中重新登录'],
    ['unauthorized', '已失效', 'Claude Pro OAuth 凭证已失效（HTTP 401）'],
    ['unreachable', '不可达', '显式代理或官方配额接口不可达'],
    ['error', '异常', '官方配额接口返回异常'],
  ];
  for (const [st, expectedChip, expectedErr] of statusCases) {
    const diagPool = { ...pools['cc-pro'], available: false, h5: null, weekly: null, ccProStatus: st, ccProError: expectedErr };
    const cv = tv.buildQuotaChipView({ pool: diagPool, poolId: 'cc-pro', neverFetched: true, chipText: '配额 —' });
    assert.deepEqual([cv.tag, cv.valueText, cv.state], ['CC Pro', expectedChip, 'unavailable']);
    assert.ok(cv.title.includes(expectedErr));
    const emp = tv.describePoolEmptyState(diagPool, { poolId: 'cc-pro', neverFetched: true });
    assert.equal(emp.show, true);
    assert.ok(emp.text.includes(expectedErr));
  }
  const staleWarn = tv.buildQuotaChipView({
    pool: { ...pools['cc-pro'], available: true, ccProStatus: 'unreachable', ccProError: '代理不可达' },
    poolId: 'cc-pro',
    chipText: '周 64%',
  });
  assert.equal(staleWarn.state, 'ok');
  assert.match(staleWarn.title, /代理不可达/);

  const tight = tv.buildQuotaChipView({
    pool: { ...pools.codex, h5: { remainingPct: 12 } },
    poolId: 'codex',
    chipText: '5h 12%',
  });
  assert.equal(tight.tone, 'danger');
});

test('6 渠道标签自动路由：Claude Code 会话高亮 CC Pro，AGY 会话高亮 Claude，并标记当前会话所用池', () => {
  const pools = makeSixPools();
  const order = router.normalizePoolOrder(pools, ['gemini', 'claude', 'codex', 'cc-pro', 'magpie:deepseek', 'magpie:hapi']);

  const ccRouted = router.resolveActivePoolId('Opus 5.5', 'claude', pools, order);
  assert.equal(ccRouted, 'cc-pro');
  const agyRouted = router.resolveActivePoolId('Claude Opus 5.5', 'antigravity', pools, order);
  assert.equal(agyRouted, 'claude');

  const tabs = tv.buildPoolTabs(pools, order, { routedPoolId: ccRouted, selectedPoolId: ccRouted });
  assert.deepEqual(tabs.map((t) => t.label), ['Gemini', 'Claude', 'Codex', 'CC Pro', 'DS', 'Hapi']);
  assert.deepEqual(tabs.filter((t) => t.current).map((t) => t.id), ['cc-pro']);
  const ccTab = tabs.find((t) => t.id === 'cc-pro');
  const agyTab = tabs.find((t) => t.id === 'claude');
  assert.deepEqual([ccTab.family, ccTab.channel], ['claude', 'official']);
  assert.deepEqual([agyTab.family, agyTab.channel], ['claude', 'agy']);
  assert.match(ccTab.title, /当前会话/);
  assert.deepEqual(
    tabs.filter((t) => t.kind === 'balance').map((t) => [t.id, t.family]),
    [['magpie:deepseek', 'api'], ['magpie:hapi', 'api']]
  );

  // 手动查看其他池：提示当前会话计费池并可一键切回
  const follow = tv.describeRouteNote({ routedPoolId: ccRouted, selectedPoolId: 'claude', pools, agent: 'claude' });
  assert.deepEqual([follow.show, follow.action], [true, 'follow']);
  assert.match(follow.text, /当前会话计费：CC Pro（官方订阅）/);
  assert.equal(tv.describeRouteNote({ routedPoolId: ccRouted, selectedPoolId: ccRouted, pools, agent: 'claude' }).show, false);

  // Claude Code 会话即使缺失 CC Pro 池：仍路由到 cc-pro，绝不串池回退 AGY Claude
  const noCc = makeSixPools({ ccPro: 'absent' });
  const fallback = router.resolveActivePoolId('Opus 5.5', 'claude', noCc);
  assert.equal(fallback, 'cc-pro');
  const warn = tv.describeRouteNote({ routedPoolId: 'claude', selectedPoolId: 'claude', pools: noCc, agent: 'claude' });
  assert.deepEqual([warn.show, warn.tone], [true, 'warn']);
  assert.match(warn.text, /未获取到 CC Pro/);
  assert.equal(tv.describeRouteNote({ routedPoolId: 'claude', selectedPoolId: 'claude', pools: noCc, agent: 'antigravity' }).show, false);
});

test('ccPro 官方订阅额度对象适配：补齐缺失 / 延迟读取的 CC Pro 池，绝不覆盖已有可用 cc-pro 数据', () => {
  const noCc = makeSixPools({ ccPro: 'absent' });
  const merged = tv.applyCcProPool(noCc, {
    available: true,
    plan: 'pro',
    five_hour: { utilization: 12.5, resets_at: '2026-12-06T18:00:00Z' },
    seven_day: { utilization: 36 },
    fetchedAt: '2026-12-06T12:00:00Z',
    source: 'anthropic-oauth',
  });
  const cc = merged['cc-pro'];
  assert.equal(cc.id, 'cc-pro');
  assert.equal(cc.tabLabel, 'CC Pro');
  assert.equal(cc.kind, 'window');
  assert.equal(cc.available, true);
  assert.equal(cc.ccProStatus, 'ok');
  assert.equal(cc.h5.remainingPct, 87.5);
  assert.equal(cc.h5.resetAt, '2026-12-06T18:00:00Z');
  assert.equal(cc.weekly.remainingPct, 64);
  assert.equal(cc.quotaSource, 'anthropic-oauth');
  assert.equal(noCc['cc-pro'], undefined, '不得原地修改入参');
  // 合成后 Claude Code 会话精准路由到 cc-pro，且底栏标签为 CC Pro
  assert.equal(router.resolveActivePoolId('Opus 5.5', 'claude', merged), 'cc-pro');
  assert.equal(router.formatTightestQuotaChip(cc), '周 64%');

  // 已有可用 cc-pro：原样保留
  const live = makeSixPools();
  assert.equal(tv.applyCcProPool(live, { h5: { remainingPct: 5 } }), live);

  // 延迟读取：以 ccPro 实测窗口补齐，并清理空/旧 magpie:claude
  const deferred = makeSixPools({ ccPro: 'deferred' });
  deferred['magpie:claude'] = { id: 'magpie:claude', available: false, readDeferred: true };
  const filled = tv.applyCcProPool(deferred, { h5: { remainingPct: 70 }, weekly: { remaining_pct: 55 } });
  assert.equal(filled['cc-pro'].available, true);
  assert.equal(filled['cc-pro'].readDeferred, false);
  assert.equal(filled['cc-pro'].weekly.remainingPct, 55);
  assert.equal(filled['magpie:claude'], undefined);

  // 无有效窗口：生成带诊断态占位池（空态提示），configured:false 时不生成
  const placeholder = tv.applyCcProPool(noCc, { available: false, status: 'no_credentials', error: '凭据未配置' });
  assert.equal(placeholder['cc-pro'].available, false);
  assert.equal(placeholder['cc-pro'].placeholder, true);
  assert.equal(placeholder['cc-pro'].ccProStatus, 'no_credentials');
  const empty = tv.describePoolEmptyState(placeholder['cc-pro'], { poolId: 'cc-pro' });
  assert.equal(empty.show, true);
  assert.match(empty.text, /Claude Code Pro.*凭据未配置/);
  assert.equal(tv.applyCcProPool(noCc, { configured: false }), noCc);
  assert.equal(tv.applyCcProPool(noCc, null), noCc);
  assert.equal(tv.applyCcProPool(noCc, ['bad']), noCc);
});

test('后端会话级配额归属覆写与选中池空态提示', () => {
  const pools = makeSixPools();
  assert.equal(tv.resolveQuotaPoolOverride({ quotaSource: 'cc-pro' }, pools), 'cc-pro');
  assert.equal(tv.resolveQuotaPoolOverride({ quotaSource: 'agy-claude' }, pools), 'claude');
  assert.equal(tv.resolveQuotaPoolOverride({ quotaSource: 'hapi' }, pools), 'magpie:hapi');
  assert.equal(tv.resolveQuotaPoolOverride({ quotaPoolId: 'magpie:deepseek', quotaSource: 'cc-pro' }, pools), 'magpie:deepseek');
  assert.equal(tv.resolveQuotaPoolOverride({ quotaSource: 'cc-pro' }, makeSixPools({ ccPro: 'absent' })), '', '池不存在时不覆写');
  assert.equal(tv.resolveQuotaPoolOverride({ quotaSource: 'unknown-x' }, pools), '');
  assert.equal(tv.resolveQuotaPoolOverride(null, pools), '');

  assert.equal(tv.describePoolEmptyState(pools.claude, { poolId: 'claude' }).show, false);
  const deferred = makeSixPools({ ccPro: 'deferred' })['cc-pro'];
  assert.match(tv.describePoolEmptyState(deferred, { poolId: 'cc-pro' }).text, /尚未读取/);
  assert.equal(tv.describePoolEmptyState({ ...pools.gemini, available: false }, { poolId: 'gemini', refreshing: true }).tone, 'pending');
  assert.match(tv.describePoolEmptyState(null, { poolId: 'cc-pro' }).text, /未接入/);
  assert.match(tv.describePoolEmptyState({ ...pools['magpie:hapi'], available: false }, { poolId: 'magpie:hapi' }).text, /余额暂不可用/);
});

test('渠道描述：6 渠道家族 / 渠道 / 徽章精确，未知 Magpie 池优雅降级', () => {
  const pools = makeSixPools();
  const d = (id) => {
    const x = tv.describePoolChannel(pools[id], id);
    return [x.tabLabel, x.family, x.channel, x.badge];
  };
  assert.deepEqual(d('gemini'), ['Gemini', 'gemini', 'agy', '共享额度']);
  assert.deepEqual(d('claude'), ['Claude', 'claude', 'agy', '共享额度']);
  assert.deepEqual(d('codex'), ['Codex', 'codex', 'chatgpt', 'ChatGPT 订阅']);
  assert.deepEqual(d('cc-pro'), ['CC Pro', 'claude', 'official', '官方订阅']);
  assert.deepEqual(d('magpie:hapi'), ['Hapi', 'api', 'api', 'API 余额']);
  assert.deepEqual(d('magpie:deepseek'), ['DS', 'api', 'api', 'API 余额']);
  const future = tv.describePoolChannel({ id: 'magpie:kimi', kind: 'window', label: 'Kimi' });
  assert.deepEqual([future.family, future.channel, future.badge, future.tabLabel], ['other', 'magpie', 'Magpie 订阅', 'Kimi']);
  assert.equal(tv.describePoolChannel(null, 'cc-pro').tabLabel, 'CC Pro');
  assert.equal(tv.describePoolChannel(null, 'magpie:claude').tabLabel, 'CC Pro');
});

test('运行时契约：视图模型先于运行时注入，速率不再回退全局均值，cc-pro 合并与配置持久化红线保持不变', () => {
  const manifest = JSON.parse(fs.readFileSync(new URL('../src/bundle-manifest.json', import.meta.url), 'utf8'));
  const idxRouter = manifest.scripts.indexOf('src/quota-pool-router.js');
  const idxView = manifest.scripts.indexOf('src/telemetry-view-model.js');
  const idxRuntime = manifest.scripts.indexOf('src/orca-runtime.js');
  assert.ok(idxRouter >= 0 && idxView > idxRouter && idxRuntime > idxView, '视图模型须位于路由器之后、运行时之前');

  const src = fs.readFileSync(new URL('../src/orca-runtime.js', import.meta.url), 'utf8');
  assert.ok(!/liveTps\s*\?\?\s*cloudAvgTps/.test(src), '严禁以全局云端均值回退本会话速率');
  assert.match(src, /tps:\s*speed\.tps,/);
  assert.match(src, /conversationScope\.observe\(/);
  assert.match(src, /pickSessionExtension\(telemetryPayload/);
  assert.ok(!/mergedPools\['cc-pro'\]\s*=/.test(src), 'mergeTelemetryPayload 不得在声明 mergedPools 前引用它');
  assert.match(src, /basePools\['cc-pro'\]\s*=/);

  // 实测 mergeTelemetryPayload：cc-pro 作为第一顺位池，绝不被空/旧 magpie:claude 覆盖
  const mergeStart = src.indexOf('  function mergeTelemetryPayload(raw) {');
  const mergeEnd = src.indexOf('  mergeTelemetryPayload(', mergeStart);
  assert.ok(mergeStart > 0 && mergeEnd > mergeStart);
  const ctx = {
    telemetryPayload: {
      version: 2,
      pools: {
        gemini: { id: 'gemini' },
        claude: { id: 'claude' },
        codex: { id: 'codex' },
        'cc-pro': { id: 'cc-pro', available: false, ccProStatus: 'none', ccProError: null },
      },
      poolOrder: ['gemini', 'claude', 'codex', 'cc-pro'],
      usage: {},
      sessionCatalog: { local: [], cloud: [], global7dCacheHitPct: null, localUpdatedAt: 0, cloudUpdatedAt: 0, updatedAt: 0 },
    },
    telemetryView: () => tv,
    poolRouter: () => router,
  };
  vm.runInNewContext(src.slice(mergeStart, mergeEnd), ctx);
  ctx.mergeTelemetryPayload({
    pools: {
      gemini: { id: 'gemini', available: true },
      claude: { id: 'claude', available: true },
      codex: { id: 'codex', available: true },
      'cc-pro': { id: 'cc-pro', kind: 'window', available: true, h5: { remainingPct: 82 }, ccProStatus: 'ok', ccProError: null },
      'magpie:claude': { id: 'magpie:claude', available: false, readDeferred: true },
      'magpie:hapi': { id: 'magpie:hapi', kind: 'balance', available: true },
    },
  });
  assert.equal(ctx.telemetryPayload.pools['cc-pro'].available, true);
  assert.equal(ctx.telemetryPayload.pools['cc-pro'].h5.remainingPct, 82);
  assert.equal(ctx.telemetryPayload.pools['magpie:claude'], undefined);
  assert.deepEqual(ctx.telemetryPayload.poolOrder, ['gemini', 'claude', 'codex', 'cc-pro', 'magpie:hapi']);

  // 配置持久化红线：暂停开关、persist:false 透传、暂存兜底与 22 项默认偏好均原样保留
  assert.match(src, /function flushPendingConfig\(\) \{\r?\n\s+if \(destroyed \|\| G\.__orcaPrismPausePersist\) return false;/);
  assert.match(src, /function persistConfig\(\) \{\r?\n\s+if \(G\.__orcaPrismPausePersist\) return;/);
  assert.match(src, /const shouldPersist = options\?\.persist !== false;/);
  assert.match(src, /if \(persist !== false\) persistConfig\(\);/);
  const block = src.match(/const DEFAULT_CONFIG = (\{[\s\S]*?\n\s*\});/);
  assert.ok(block);
  assert.equal(Object.keys(Function('return ' + block[1])()).length, 22);
});
