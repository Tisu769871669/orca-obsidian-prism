import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { parseTelemetryApiPayload } from '../src/quota-service.mjs';
import {
  computeAgyCacheHit,
  computeClaudeCacheHit,
  computeCodexCacheHit,
  configureHostAliases,
  createLocalSessionKvScanner,
  formatCacheHitDisplay,
  formatCacheSourceLabel,
  normalizeCloudSessions,
  parseAgyTranscriptContent,
  parseClaudeTranscriptContent,
  parseCodexRolloutContent,
  resolveSessionKv,
} from '../src/session-kv-service.mjs';

test('口径校验：agy 未命中口径、Codex 包含口径（含 >100% 钳制）与 Claude 含 cache_creation 口径', () => {
  // agy: input 为未命中，总输入 = input + cache_read
  assert.equal(computeAgyCacheHit(1000, 9000), 90);
  assert.equal(computeAgyCacheHit(41200, 39100), 48.7);
  assert.equal(computeAgyCacheHit(20000, 0), 0);
  assert.equal(computeAgyCacheHit(0, 0), null);

  // codex: input 已包含 cached_input，命中 = cached / input，绝不超过 100%
  assert.equal(computeCodexCacheHit(5_109_900, 4_947_840), 96.8);
  assert.equal(computeCodexCacheHit(1000, 1250), 100);
  assert.equal(computeCodexCacheHit(1000, -50), 0);
  assert.equal(computeCodexCacheHit(0, 500), null);

  // claude: 总输入 = input + cache_creation + cache_read
  assert.equal(computeClaudeCacheHit(2, 0, 31932), 0);
  assert.equal(computeClaudeCacheHit(200, 48000, 1800), 96);
  assert.equal(computeClaudeCacheHit(0, 0, 0), null);
});

test('日志解析器：精确解析 agy / codex / claude 日志并去重 Claude 流式分片', () => {
  const agyJsonl = [
    JSON.stringify({ type: 'USER_INPUT', content: 'orca_session_id:1905e253-6196-46cc-b5f0-68f71f33eb85 D:\\workspace\\sample-project' }),
    JSON.stringify({ type: 'PLANNER_RESPONSE', model: 'gemini-4-neon-xhigh', input_tokens: 20000, cache_read_tokens: 0, output_tokens: 500, created_at: '2026-12-02T15:28:24Z' }),
    JSON.stringify({ type: 'USER_INPUT', content: '继续分析第二轮' }),
    JSON.stringify({ type: 'PLANNER_RESPONSE', model: 'gemini-4-neon-xhigh', input_tokens: 2000, cache_read_tokens: 198000, output_tokens: 1200, created_at: '2026-12-02T15:35:00Z' }),
  ].join('\n');
  const agy = parseAgyTranscriptContent(agyJsonl, '3944e14b-7d26-4a25-ab42-12dc3e53ef2b');
  assert.equal(agy.turns, 2);
  assert.equal(agy.cumHitPct, 90);
  assert.equal(agy.lastHitPct, 99);
  assert.equal(agy.lastContextTokens, 201200);
  assert.deepEqual(agy.orcaSessionIds, ['1905e253-6196-46cc-b5f0-68f71f33eb85']);
  assert.ok(agy.worktreePaths.includes('d:/workspace/sample-project'));

  const codexJsonl = [
    JSON.stringify({ type: 'session_meta', timestamp: '2026-12-02T14:12:48Z', payload: { id: '01a23719-bc09', cwd: 'D:\\workspace\\sample-project' } }),
    JSON.stringify({ type: 'turn_context', payload: { model: 'gpt-6.2-sol' } }),
    JSON.stringify({
      type: 'event_msg', timestamp: '2026-12-02T14:59:11Z',
      payload: {
        type: 'token_count',
        info: {
          total_token_usage: { input_tokens: 5_109_900, cached_input_tokens: 4_947_840, output_tokens: 41_971, total_tokens: 5_151_871 },
          last_token_usage: { input_tokens: 173_434, cached_input_tokens: 172_800, output_tokens: 204, total_tokens: 173_638 },
        },
      },
    }),
  ].join('\n');
  const codex = parseCodexRolloutContent(codexJsonl);
  assert.equal(codex.id, 'codex:01a23719-bc09');
  assert.equal(codex.cumHitPct, 96.8);
  assert.equal(codex.lastHitPct, 99.6);
  assert.equal(codex.lastContextTokens, 173_638);
  assert.deepEqual(codex.worktreePaths, ['d:/workspace/sample-project']);

  // Claude 流式同 msg_id 重复行必须去重，不能把同一轮重复累加
  const claudeJsonl = [
    JSON.stringify({ cwd: 'D:\\workspace\\sample-project', sessionId: 'cl-1', timestamp: '2026-12-02T15:00:00Z', message: { id: 'msg_1', model: 'claude-sonnet-5-5', usage: { input_tokens: 10, cache_creation_input_tokens: 9990, cache_read_input_tokens: 0, output_tokens: 50 } } }),
    JSON.stringify({ cwd: 'D:\\workspace\\sample-project', sessionId: 'cl-1', timestamp: '2026-12-02T15:00:02Z', message: { id: 'msg_1', model: 'claude-sonnet-5-5', usage: { input_tokens: 10, cache_creation_input_tokens: 9990, cache_read_input_tokens: 0, output_tokens: 220 } } }),
    JSON.stringify({ cwd: 'D:\\workspace\\sample-project', sessionId: 'cl-1', timestamp: '2026-12-02T15:01:00Z', message: { id: 'msg_2', model: 'claude-sonnet-5-5', usage: { input_tokens: 200, cache_creation_input_tokens: 800, cache_read_input_tokens: 9000, output_tokens: 300 } } }),
  ].join('\n');
  const claude = parseClaudeTranscriptContent(claudeJsonl);
  assert.equal(claude.turns, 2);
  assert.equal(claude.cumHitPct, 45);
  assert.equal(claude.lastHitPct, 90);
});

test('当前会话真实命中率严格覆盖云端零点重置的 today 均值，绝不串线', () => {
  const apiPayload = parseTelemetryApiPayload({
    quota_fetched_at: '2026-12-02T16:03:00Z',
    quota_stale: false,
    quotas: { agy: { groups: {} }, codex: { windows: [] } },
    periods: {
      today: { totals: { cache_hit_pct: 46.5, total_tokens: 80300, calls: 2 } },
      '7d': { totals: { cache_hit_pct: 94.8, total_tokens: 1_200_000_000, calls: 8000 } },
    },
    sessions: [
      { id: 'agy:cloud-bot-1', source: 'agy', host: '云端', bot: 'bot-alpha', title: '示例检测系统', model: 'gemini-4-neon-xhigh', input: 1_669_051, cache_read: 76_104_854, turns: 276, last_context: 440155, last_active: '2026-12-02T23:59:00+08:00' },
    ],
  });
  assert.equal(apiPayload.usage.cacheHitPct, 46.5);
  assert.equal(apiPayload.global7dCacheHitPct, 94.8);
  assert.equal(apiPayload.cloudSessions.length, 1);
  assert.equal(apiPayload.cloudSessions[0].cumHitPct, 97.9);

  const catalog = {
    local: [
      {
        id: 'agy:3944e14b-7d26-4a25-ab42-12dc3e53ef2b',
        source: 'agy',
        scope: 'local',
        model: 'gemini-4-neon-xhigh',
        turns: 88,
        cumHitPct: 91.2,
        lastHitPct: 98.6,
        lastContextTokens: 288000,
        lastActiveMs: Date.parse('2026-12-02T16:02:00Z'),
        orcaSessionIds: ['1905e253-6196-46cc-b5f0-68f71f33eb85'],
        worktreePaths: ['d:/workspace/sample-project'],
      },
    ],
    cloud: apiPayload.cloudSessions,
    global7dCacheHitPct: apiPayload.global7dCacheHitPct,
  };

  // 本机 sample-project 会话必须显示 91.2% / 末轮 98.6%，完全不受云端 today 46.5% 影响
  const localKv = resolveSessionKv({
    sessionId: '1905e253-6196-46cc-b5f0-68f71f33eb85',
    agent: 'antigravity',
    modelRaw: 'Gemini 4 Neon',
    worktreePath: 'D:\\workspace\\sample-project',
    isRemote: false,
    usedTokens: 286500,
    hasContextData: true,
    hasMessages: true,
  }, catalog);
  assert.equal(localKv.matched, true);
  assert.equal(localKv.cacheHitPct, 91.2);
  assert.equal(localKv.lastHitPct, 98.6);
  const localDisplay = formatCacheHitDisplay(localKv, catalog.global7dCacheHitPct);
  assert.deepEqual(localDisplay, {
    label: '缓存命中 (本会话)',
    valueText: '91.2% · 末轮 98.6%',
    barPct: 91.2,
    source: 'local-agy',
  });

  // 切换到云端 bot-alpha 会话时，匹配到云端 sessions[] 的 97.9%，不串到本机会话或 today 46.5%
  const cloudKv = resolveSessionKv({
    sessionId: 'remote-tab-1',
    agent: 'antigravity',
    modelRaw: 'Gemini 4 Neon',
    worktreePath: '/home/ubuntu/.orca/bots/bot-alpha',
    isRemote: true,
    botName: 'bot-alpha',
    tabTitle: '示例检测系统',
    usedTokens: 439800,
    hasContextData: true,
    hasMessages: true,
  }, catalog);
  assert.equal(cloudKv.matched, true);
  assert.equal(cloudKv.cacheHitPct, 97.9);
  assert.equal(cloudKv.scope, 'cloud');
  assert.equal(formatCacheHitDisplay(cloudKv, catalog.global7dCacheHitPct).barPct, 97.9);
});

test('空白 0 轮会话不回退旧会话或云端全局均值；未匹配非空白会话明确标注降级来源', () => {
  const catalog = {
    local: [
      {
        id: 'agy:old',
        source: 'agy',
        scope: 'local',
        turns: 60,
        cumHitPct: 92.4,
        lastHitPct: 98.1,
        lastContextTokens: 240000,
        lastActiveMs: Date.now(),
        orcaSessionIds: [],
        worktreePaths: ['d:/workspace/sample-project'],
      },
    ],
    cloud: normalizeCloudSessions([]),
    global7dCacheHitPct: 94.8,
  };

  // 同工作区新建空白 0 轮会话：必须识别为 blank，禁止借用同目录旧会话的 92.4% 或全局 94.8%
  const blankKv = resolveSessionKv({
    sessionId: 'brand-new-empty-session',
    agent: 'antigravity',
    modelRaw: 'Gemini 4 Neon',
    worktreePath: 'D:\\workspace\\sample-project',
    isRemote: false,
    usedTokens: 0,
    hasContextData: false,
    isWorking: false,
    hasMessages: false,
    transcriptTextLen: 0,
  }, catalog);
  assert.equal(blankKv.matched, false);
  assert.equal(blankKv.isBlank, true);
  assert.deepEqual(formatCacheHitDisplay(blankKv, catalog.global7dCacheHitPct), {
    label: '缓存命中 (本会话)',
    valueText: '—',
    barPct: null,
    source: 'blank',
  });

  // 无法匹配到底层日志的非空白会话：试管降级显示「缓存命中 (全局7日)」，底栏 barPct 必须为 null 防冒充本会话
  const unmatchedKv = resolveSessionKv({
    sessionId: 'unknown-session',
    agent: 'antigravity',
    modelRaw: 'Gemini 4 Neon',
    worktreePath: 'D:\\Other\\UnseenProject',
    isRemote: false,
    usedTokens: 52000,
    hasContextData: true,
    hasMessages: true,
  }, catalog);
  assert.equal(unmatchedKv.matched, false);
  assert.equal(unmatchedKv.isBlank, false);
  assert.deepEqual(formatCacheHitDisplay(unmatchedKv, 94.8), {
    label: '缓存命中 (全局7日)',
    valueText: '94.8%',
    barPct: null,
    source: 'global-7d',
  });
  assert.deepEqual(formatCacheHitDisplay(unmatchedKv, null), {
    label: '缓存命中',
    valueText: '—',
    barPct: null,
    source: 'none',
  });
});

test('本地扫描器按 mtime+size 增量缓存，日志新增轮次后立即刷新', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-kv-scan-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const brainDir = path.join(dir, 'brain');
  const logDir = path.join(brainDir, 'conv-test-1', '.system_generated', 'logs');
  fs.mkdirSync(logDir, { recursive: true });
  const logFile = path.join(logDir, 'transcript.jsonl');
  const turn1 = JSON.stringify({ type: 'PLANNER_RESPONSE', model: 'gemini-4-neon-xhigh', input_tokens: 10000, cache_read_tokens: 0, output_tokens: 200 });
  fs.writeFileSync(logFile, turn1 + '\n', 'utf8');

  const scanner = createLocalSessionKvScanner({
    agyBrainDir: brainDir,
    codexSessionsDir: path.join(dir, 'codex'),
    claudeProjectsDir: path.join(dir, 'claude'),
  });
  const first = scanner.scanLocalSessions();
  assert.equal(first.length, 1);
  assert.equal(first[0].turns, 1);
  assert.equal(first[0].cumHitPct, 0);

  // 未修改文件命中缓存返回同一对象引用
  const cached = scanner.scanLocalSessions();
  assert.equal(cached[0], first[0]);

  // 追加一轮高命中记录后，size 变化触发增量重解析
  const turn2 = JSON.stringify({ type: 'PLANNER_RESPONSE', model: 'gemini-4-neon-xhigh', input_tokens: 1000, cache_read_tokens: 9000, output_tokens: 300 });
  fs.appendFileSync(logFile, turn2 + '\n', 'utf8');
  const updated = scanner.scanLocalSessions();
  assert.equal(updated[0].turns, 2);
  assert.equal(updated[0].cumHitPct, 45);
  assert.equal(updated[0].lastHitPct, 90);
});

test('防串台回归：绝不因上下文 ~12% 接近把「如何压低首字延迟」错配到「隔夜复盘早报」', () => {
  const cloudPayload = parseTelemetryApiPayload({
    quota_fetched_at: '2026-12-03T03:50:00Z',
    quota_stale: false,
    quotas: { agy: { groups: {} }, codex: { windows: [] } },
    periods: {
      today: { totals: { cache_hit_pct: 91.2, total_tokens: 5_000_000, calls: 60 } },
      '7d': { totals: { cache_hit_pct: 95.1, total_tokens: 800_000_000, calls: 6000 } },
    },
    sessions: [
      {
        id: 'agy:fc6a990e-4111-4222-8333-444455556666',
        raw_id: 'fc6a990e-4111-4222-8333-444455556666',
        source: 'agy',
        host: '云端',
        bot: 'bot-alpha',
        title: '隔夜复盘早报与纠偏方案',
        model: 'gemini-4-neon-xhigh',
        turns: 7,
        input: 180_000,
        cache_read: 554_694,
        cache_hit_pct: 75.5,
        last_turn_input: 19_900,
        last_turn_cache_read: 80_100,
        last_turn_cache_hit_pct: 80.1,
        last_context: 121_000,
        last_active: '2026-12-03T11:30:00+08:00',
      },
      {
        id: 'agy:9f628715-12c6-4502-b604-c06f91c05975',
        raw_id: '9f628715-12c6-4502-b604-c06f91c05975',
        source: 'agy',
        host: '云端',
        bot: 'bot-alpha',
        title: '如何压低首字延迟',
        model: 'gemini-4-neon-xhigh',
        turns: 47,
        input: 244_983,
        cache_read: 5_362_516,
        cache_hit_pct: 95.6,
        last_turn_input: 3205,
        last_turn_cache_read: 163_681,
        last_turn_cache_hit_pct: 98.1,
        last_context: 123_000,
        last_active: '2026-12-03T11:45:00+08:00',
      },
    ],
  });

  // 1) 新字段 raw_id / cache_hit_pct / last_turn_cache_hit_pct 必须准确解析
  const targetCloud = cloudPayload.cloudSessions.find((s) => s.rawId === '9f628715-12c6-4502-b604-c06f91c05975');
  assert.ok(targetCloud);
  assert.equal(targetCloud.cumHitPct, 95.6);
  assert.equal(targetCloud.lastHitPct, 98.1);

  // 2) 优先级 1：凭借精确 providerSessionId（即使 tabTitle 为空或噪杂）秒锁 95.6% / 末轮 98.1% / 47 轮
  const exactHit = resolveSessionKv(
    {
      sessionId: 'c2d2c5b0-5635-444d-a1e3-f2c096bce6ff',
      providerSessionId: '9f628715-12c6-4502-b604-c06f91c05975',
      agent: 'antigravity',
      modelRaw: 'Gemini 4 Neon',
      isRemote: true,
      botName: 'bot-alpha',
      tabTitle: '',
      usedTokens: 123_000,
      hasContextData: true,
      hasMessages: true,
    },
    { local: [], cloud: cloudPayload.cloudSessions, global7dCacheHitPct: 95.1 }
  );
  assert.equal(exactHit.matched, true);
  assert.equal(exactHit.matchMethod, 'exact-id');
  assert.equal(exactHit.cacheHitPct, 95.6);
  assert.equal(exactHit.lastHitPct, 98.1);
  assert.equal(exactHit.turns, 47);

  // 3) 即使云端快照里暂时只有 75.5% 的「隔夜复盘早报」（上下文同样 ~12%），已知不同 providerSessionId 时严禁串台！
  const onlyUnrelatedCatalog = { local: [], cloud: [cloudPayload.cloudSessions[0]], global7dCacheHitPct: 95.1 };
  const blockedById = resolveSessionKv(
    {
      sessionId: 'c2d2c5b0-5635-444d-a1e3-f2c096bce6ff',
      providerSessionId: '9f628715-12c6-4502-b604-c06f91c05975',
      agent: 'antigravity',
      modelRaw: 'Gemini 4 Neon',
      isRemote: true,
      botName: 'bot-alpha',
      tabTitle: '如何压低首字延迟',
      usedTokens: 123_000,
      hasContextData: true,
      hasMessages: true,
    },
    onlyUnrelatedCatalog
  );
  assert.equal(blockedById.matched, false);
  assert.equal(blockedById.source, 'unmatched');

  // 4) 即使 providerSessionId 缺失且标题为空/不匹配，仅靠 ~12% 上下文接近度也严禁串台到 75.5%！
  const blockedWithoutTitle = resolveSessionKv(
    {
      sessionId: 'c2d2c5b0-5635-444d-a1e3-f2c096bce6ff',
      agent: 'antigravity',
      modelRaw: 'Gemini 4 Neon',
      isRemote: true,
      botName: 'bot-alpha',
      tabTitle: '',
      usedTokens: 121_500,
      hasContextData: true,
      hasMessages: true,
    },
    onlyUnrelatedCatalog
  );
  assert.equal(blockedWithoutTitle.matched, false);
  assert.equal(blockedWithoutTitle.source, 'unmatched');

  // 5) 优先级 2：当云端快照尚未包含该会话但实时协议流已捕获本轮 usage，直接输出零延迟精确 KV
  const liveProtoHit = resolveSessionKv(
    {
      sessionId: 'c2d2c5b0-5635-444d-a1e3-f2c096bce6ff',
      providerSessionId: '9f628715-12c6-4502-b604-c06f91c05975',
      agent: 'antigravity',
      modelRaw: 'Gemini 4 Neon',
      isRemote: true,
      botName: 'bot-alpha',
      usedTokens: 123_000,
      hasContextData: true,
      hasMessages: true,
      protocolKv: { turns: 1, cumHitPct: 97.4, lastHitPct: 97.4 },
    },
    onlyUnrelatedCatalog
  );
  assert.equal(liveProtoHit.matched, true);
  assert.equal(liveProtoHit.source, 'protocol-live');
  assert.equal(liveProtoHit.cacheHitPct, 97.4);
  assert.equal(liveProtoHit.lastHitPct, 97.4);

  // 6) 优先级 3：无 ID 冲突且具备强中文标题 2-gram 重叠（「怎么样压低我们的首字延迟？」vs「如何压低首字延迟」）+ bot + 上下文接近时仍可精准回退
  const zhTitleFallback = resolveSessionKv(
    {
      sessionId: 'remote-no-provider-id',
      agent: 'antigravity',
      modelRaw: 'Gemini 4 Neon',
      isRemote: true,
      botName: 'bot-alpha',
      tabTitle: '怎么样压低我们的首字延迟？',
      usedTokens: 124_000,
      hasContextData: true,
      hasMessages: true,
    },
    { local: [], cloud: cloudPayload.cloudSessions, global7dCacheHitPct: 95.1 }
  );
  assert.equal(zhTitleFallback.matched, true);
  assert.equal(zhTitleFallback.matchMethod, 'multi-factor-fallback');
  assert.equal(zhTitleFallback.cacheHitPct, 95.6);
  assert.equal(zhTitleFallback.lastHitPct, 98.1);

  // 7) 兼容旧版无 last_turn_* 字段的云端快照：优雅降级 lastHitPct 为 null，不报错
  const legacyCloud = normalizeCloudSessions([
    { id: 'agy:legacy-1', source: 'agy', bot: 'bot-alpha', title: '旧版会话', turns: 5, input: 1000, cache_read: 9000, last_context: 20000 },
  ]);
  assert.equal(legacyCloud.length, 1);
  assert.equal(legacyCloud[0].rawId, 'legacy-1');
  assert.equal(legacyCloud[0].cumHitPct, 90);
  assert.equal(legacyCloud[0].lastHitPct, null);
});

test('本地解析器精度边界：AGY 坏尾行保护、Codex 重复去重/重置/无末轮禁冒充、Claude 流式字段合并与 sidechain 隔离', (t) => {
  // 1) AGY：尾行全 0/缺字段不得覆盖上一有效轮次的末轮命中率，且不误吸正文里引用的其他 Codex orca_session_id
  const agyText = [
    JSON.stringify({ type: 'USER_INPUT', content: 'orca_session_id:11111111-1111-4111-8111-111111111111 主任务' }),
    JSON.stringify({ type: 'USER_INPUT', content: '同目录 Codex（orca_session_id:22222222-2222-4222-8222-222222222222）负责只读审计' }),
    JSON.stringify({ type: 'PLANNER_RESPONSE', model: 'gemini-4-neon', input_tokens: 1000, cache_read_tokens: 9000, output_tokens: 200 }),
    JSON.stringify({ type: 'PLANNER_RESPONSE', model: 'gemini-4-neon', input_tokens: 0, cache_read_tokens: 0, output_tokens: 0 }),
    JSON.stringify({ type: 'PLANNER_RESPONSE', model: 'gemini-4-neon' }),
  ].join('\n');
  const agy = parseAgyTranscriptContent(agyText, 'agy-tail-guard');
  assert.equal(agy.turns, 1);
  assert.equal(agy.userTurns, 2);
  assert.equal(agy.cumHitPct, 90);
  assert.equal(agy.lastHitPct, 90);
  assert.deepEqual(agy.orcaSessionIds, ['11111111-1111-4111-8111-111111111111']);

  // 2) Codex：重复 token_count 去重 + total 重置跨段累计 + 仅 total 无 last 时 lastHitPct 必须为 null
  const codexTotalOnly = [
    JSON.stringify({ type: 'session_meta', payload: { id: 'cx-reset', cwd: 'D:\\proj' } }),
    JSON.stringify({ type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 10000, cached_input_tokens: 8000, output_tokens: 200 } } } }),
    JSON.stringify({ type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 10000, cached_input_tokens: 8000, output_tokens: 200 } } } }),
    JSON.stringify({ type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 5000, cached_input_tokens: 4000, output_tokens: 100 } } } }),
  ].join('\n');
  const cx = parseCodexRolloutContent(codexTotalOnly);
  assert.equal(cx.turns, 2);
  assert.equal(cx.cumHitPct, 80);
  assert.equal(cx.lastHitPct, null, '缺失 last_token_usage 时绝不可把累计 total 冒充最近一轮');

  // 3) Claude：同 message.id 尾片缺失 cache_read 时保留首片非零值 + 忽略 isSidechain + 按时间戳选末轮
  const claudeText = [
    JSON.stringify({ sessionId: 'cl-main', timestamp: '2026-12-03T10:02:00Z', message: { id: 'm-new', usage: { input_tokens: 100, cache_creation_input_tokens: 900, cache_read_input_tokens: 9000, output_tokens: 10 } } }),
    JSON.stringify({ sessionId: 'cl-main', timestamp: '2026-12-03T10:02:03Z', message: { id: 'm-new', usage: { input_tokens: 100, output_tokens: 300 } } }),
    JSON.stringify({ sessionId: 'cl-main', timestamp: '2026-12-03T10:00:00Z', message: { id: 'm-old', usage: { input_tokens: 5000, cache_creation_input_tokens: 5000, cache_read_input_tokens: 0, output_tokens: 50 } } }),
    JSON.stringify({ sessionId: 'cl-main', isSidechain: true, timestamp: '2026-12-03T10:05:00Z', message: { id: 'm-side', usage: { input_tokens: 5000, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 50 } } }),
  ].join('\n');
  const cl = parseClaudeTranscriptContent(claudeText);
  assert.equal(cl.turns, 2);
  assert.equal(cl.cumHitPct, 45);
  assert.equal(cl.lastHitPct, 90, '应按较新时间戳 10:02 选 m-new 且保留首片 9000 cache_read');

  // 4) 本地扫描器支持 targetProviderIds 定向直达（不受 14 天时间窗截断影响）
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-kv-pin-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const pinnedId = '99999999-aaaa-4bbb-8ccc-dddddddddddd';
  const pinnedDir = path.join(dir, 'brain', pinnedId, '.system_generated', 'logs');
  fs.mkdirSync(pinnedDir, { recursive: true });
  const pinnedFile = path.join(pinnedDir, 'transcript.jsonl');
  fs.writeFileSync(
    pinnedFile,
    JSON.stringify({ type: 'PLANNER_RESPONSE', model: 'gemini-4-neon', input_tokens: 500, cache_read_tokens: 9500, output_tokens: 100 }) + '\n',
    'utf8'
  );
  const oldTime = new Date(Date.now() - 30 * 24 * 3600_000);
  fs.utimesSync(pinnedFile, oldTime, oldTime);
  const scanner = createLocalSessionKvScanner({
    agyBrainDir: path.join(dir, 'brain'),
    codexSessionsDir: path.join(dir, 'codex'),
    claudeProjectsDir: path.join(dir, 'claude'),
  });
  assert.equal(scanner.scanLocalSessions().length, 0);
  const pinnedFound = scanner.scanLocalSessions(Date.now(), { targetProviderIds: [pinnedId] });
  assert.equal(pinnedFound.length, 1);
  assert.equal(pinnedFound[0].rawId, pinnedId);
  assert.equal(pinnedFound[0].cumHitPct, 95);
});

test('回归 P0 #2/#3 与 P1 #6：异宿主硬隔离、普通 USER_INPUT 禁正则吸 UUID、allowBare 收紧与 AGY 用户轮标签口径', async (t) => {
  await import('../src/stream-telemetry-engine.js');
  const streamEng = globalThis.__orcaPrismStreamTelemetry;

  // 配置示例云端主机别名并在用例结束后清理，避免硬编码任何真实私有 IP
  configureHostAliases({ cloudAliases: ['198.51.100.10', 'cloud-primary'], localAliases: ['dev-local'] });
  t.after(() => configureHostAliases());

  // 1) P0 #2：已配置主云端别名 198.51.100.10 与「云端」规范化等价，同时硬拒绝异宿主（host-b / 其他 IP）同标题同 bot 撞车
  const alienHostCloud = normalizeCloudSessions([
    {
      id: 'agy:fc6a990e-49f6-4330-b3c0-9885f0172b5d',
      raw_id: 'fc6a990e-49f6-4330-b3c0-9885f0172b5d',
      source: 'agy',
      host: 'host-b',
      bot: 'bot-alpha',
      title: '如何压低首字延迟',
      turns: 7,
      cache_hit_pct: 75.5,
      last_context: 122_670,
    },
  ]);
  const blockedAlien = resolveSessionKv(
    {
      sessionId: 'c2d2c5b0-5635-444d-a1e3-f2c096bce6ff',
      agent: 'antigravity',
      isRemote: true,
      host: '198.51.100.10',
      executionHost: 'b36d1449-1c2b-4b7f-a169-0fffa8c5d7b9',
      botName: 'bot-alpha',
      tabTitle: '如何压低首字延迟',
      usedTokens: 122_670,
      hasContextData: true,
      hasMessages: true,
    },
    { local: [], cloud: alienHostCloud }
  );
  assert.equal(blockedAlien.matched, false, '异宿主同标题同 bot 候选必须被 host 守卫拦截');

  const sameCloudHost = normalizeCloudSessions([
    {
      id: 'agy:9f628715-12c6-4502-b604-c06f91c05975',
      raw_id: '9f628715-12c6-4502-b604-c06f91c05975',
      source: 'agy',
      host: '云端',
      bot: 'bot-alpha',
      title: '如何压低首字延迟',
      turns: 52,
      cache_hit_pct: 96,
      last_turn_cache_hit_pct: 97.1,
      last_context: 167_000,
    },
  ]);
  const matchedPrimaryCloud = resolveSessionKv(
    {
      sessionId: 'c2d2c5b0-5635-444d-a1e3-f2c096bce6ff',
      providerSessionId: '9f628715-12c6-4502-b604-c06f91c05975',
      agent: 'antigravity',
      isRemote: true,
      host: '198.51.100.10',
      executionHost: 'b36d1449-1c2b-4b7f-a169-0fffa8c5d7b9',
      botName: 'bot-alpha',
      usedTokens: 167_000,
      hasContextData: true,
      hasMessages: true,
    },
    { local: [], cloud: sameCloudHost }
  );
  assert.equal(matchedPrimaryCloud.matched, true);
  assert.equal(matchedPrimaryCloud.cacheHitPct, 96);

  // 2) P0 #3：第 2 条普通 USER_INPUT 及句中提及外部 UUID 绝不污染 orcaSessionIds；allowBare:false 拦截普通裸 UUID turnId
  const externalUuid = 'fc6a990e-49f6-4330-b3c0-9885f0172b5d';
  const proseLog = [
    JSON.stringify({ type: 'USER_INPUT', content: `请帮我排查同步 orca_session_id:${externalUuid} 的日志` }),
    JSON.stringify({ type: 'USER_INPUT', content: `同步 orca_session_id:${externalUuid}` }),
    JSON.stringify({ type: 'PLANNER_RESPONSE', input_tokens: 100, cache_read_tokens: 900 }),
  ].join('\n');
  const parsedProse = parseAgyTranscriptContent(proseLog, '9f628715-12c6-4502-b604-c06f91c05975');
  assert.deepEqual(parsedProse.orcaSessionIds, []);

  assert.equal(streamEng.extractProviderSessionId(externalUuid, { allowBare: false }), '');
  assert.equal(
    streamEng.extractProviderSessionId(`legacy:antigravity:c2d2c5b0-5635-444d-a1e3-f2c096bce6ff:item%3Ap%3A${externalUuid}%3A1`, { allowBare: false }),
    externalUuid
  );

  // 3) P1 #6：本机 AGY 1 个用户轮含 14 次模型调用时，来源标签以 userTurns 口径展示「本机 AGY · 1 轮 (14 步)」
  const agyMultiStep = {
    source: 'local-agy',
    turns: 14,
    modelSteps: 14,
    userTurns: 1,
  };
  assert.equal(formatCacheSourceLabel(agyMultiStep, 'local-agy'), '本机 AGY · 1 轮 (14 步)');
  assert.equal(formatCacheSourceLabel({ source: 'local-agy', turns: 2, modelSteps: 2, userTurns: 2 }, 'local-agy'), '本机 AGY · 2 轮');
  assert.equal(formatCacheSourceLabel({ source: 'cloud-session', turns: 54 }, 'cloud-session'), '云端会话 · 54 轮');
});

test('托管 claude-profiles 多账号扫描、真实 Orca Claude JSONL 解析与远端 Claude 会话匹配（含 1M 上下文）', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-claude-kv-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const appData = path.join(dir, 'AppData', 'Roaming');
  const profilesRoot = path.join(appData, 'Orca', 'claude-profiles');
  const profileUuid = '7c5997dc-1f8d-4fc4-b419-d6040729a511';
  const managedProj = path.join(profilesRoot, profileUuid, 'home', 'projects', 'D--work-app');
  const subagentsDir = path.join(managedProj, 'subagents');
  const defaultProj = path.join(dir, 'Home', '.claude', 'projects', 'D--work-other');
  fs.mkdirSync(subagentsDir, { recursive: true });
  fs.mkdirSync(defaultProj, { recursive: true });
  fs.writeFileSync(path.join(profilesRoot, 'selected-host'), path.join(profilesRoot, profileUuid, 'home'), 'utf8');

  const claudeSid = '44d1bd8d-be52-4d21-ae75-a1a448eca8e1';
  const orcaSid = '91ff6197-2aa6-47d7-98d5-257f899c77fe';
  const realClaudeJsonl = [
    JSON.stringify({ type: 'session-owner', sessionId: claudeSid }),
    JSON.stringify({ type: 'api-request-route', provider: 'anthropic', sessionId: claudeSid }),
    JSON.stringify({
      type: 'user',
      promptSource: 'sdk',
      cwd: 'D:\\work\\app',
      sessionId: claudeSid,
      message: {
        role: 'user',
        content: [{ type: 'text', text: `You are a worker.\nYour Orca session ID is: orca_session_id:${orcaSid}\nRun task.` }],
      },
    }),
    JSON.stringify({
      type: 'assistant',
      sessionId: claudeSid,
      timestamp: '2026-12-06T10:00:00Z',
      message: {
        id: 'msg_opus_1',
        model: 'claude-opus-5-5',
        usage: { input_tokens: 1000, cache_creation_input_tokens: 9000, cache_read_input_tokens: 90000, output_tokens: 400 },
      },
    }),
    // 合成/错误尾行不得覆盖真实模型名
    JSON.stringify({
      type: 'assistant',
      sessionId: claudeSid,
      timestamp: '2026-12-06T10:01:00Z',
      message: { id: 'msg_syn', model: '<synthetic>', usage: { input_tokens: 0, output_tokens: 0 } },
    }),
  ].join('\n');

  fs.writeFileSync(path.join(managedProj, `${claudeSid}.jsonl`), realClaudeJsonl, 'utf8');
  // subagents 目录下的旁支文件绝不能被当成主会话
  fs.writeFileSync(
    path.join(subagentsDir, 'agent-sub-1.jsonl'),
    JSON.stringify({
      type: 'assistant',
      sessionId: 'agent-sub-1',
      timestamp: '2026-12-06T10:05:00Z',
      message: { id: 'msg_sub', model: 'claude-haiku-5-5', usage: { input_tokens: 500, cache_read_input_tokens: 500, output_tokens: 20 } },
    }) + '\n',
    'utf8'
  );

  // 通过 discoverClaudeHomesFn 扫描托管目录
  const scanner = createLocalSessionKvScanner({
    agyBrainDir: path.join(dir, 'empty-brain'),
    codexSessionsDir: path.join(dir, 'empty-codex'),
    claudeProjectsDirs: [managedProj, defaultProj],
  });
  const localRecords = scanner.scanLocalSessions();
  assert.equal(localRecords.length, 1);
  assert.equal(localRecords[0].rawId, claudeSid);
  assert.equal(localRecords[0].model, 'claude-opus-5-5');
  assert.equal(localRecords[0].contextLimit, 1_000_000);
  assert.equal(localRecords[0].lastContextTokens, 100400);
  assert.equal(localRecords[0].cumHitPct, 90);
  assert.equal(localRecords[0].inputTokens, 1000);
  assert.equal(localRecords[0].cacheReadTokens, 90000);
  assert.equal(localRecords[0].cacheCreationTokens, 9000);
  assert.deepEqual(localRecords[0].orcaSessionIds, [orcaSid]);

  // 即使只有 Orca sessionId（无 providerSessionId），也可凭 exact-id 精准命中托管 Claude 会话
  const matchedLocal = resolveSessionKv(
    {
      sessionId: orcaSid,
      agent: 'claude',
      modelRaw: 'Opus 5.5',
      worktreePath: 'D:\\work\\app',
      isRemote: false,
      usedTokens: 0,
      hasContextData: false,
      hasMessages: true,
      transcriptTextLen: 120,
    },
    { local: localRecords, cloud: [] }
  );
  assert.equal(matchedLocal.matched, true);
  assert.equal(matchedLocal.matchMethod, 'exact-id');
  assert.equal(matchedLocal.source, 'local-claude');
  assert.equal(matchedLocal.cacheHitPct, 90);
  assert.equal(matchedLocal.cacheReadTokens, 90000);
  assert.equal(matchedLocal.cacheCreationTokens, 9000);
  assert.equal(matchedLocal.lastContextTokens, 100400);
  assert.equal(matchedLocal.contextLimit, 1_000_000);

  // pi 引擎下的 magpie-hapi/hapi/claude-opus-5-5 绝不可误匹配官方 Claude Pro 本地日志
  const piIsolation = resolveSessionKv(
    {
      sessionId: 'pi-session-1',
      agent: 'pi',
      modelRaw: 'magpie-hapi/hapi/claude-opus-5-5',
      worktreePath: 'D:\\work\\app',
      isRemote: false,
      usedTokens: 100400,
      hasContextData: true,
      hasMessages: true,
    },
    { local: localRecords, cloud: [] }
  );
  assert.equal(piIsolation.matched, false);

  // 远端遥测 API 返回 provider === "claude" 且携带 orca_session_id / worktree_path / context_limit 时精准匹配
  const remoteClaudeId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  const remoteOrcaId = '12345678-1234-4123-8123-1234567890ab';
  const cloudNormalized = normalizeCloudSessions([
    {
      id: `claude:${remoteClaudeId}`,
      raw_id: remoteClaudeId,
      provider: 'claude',
      source: 'claude',
      host: '云端',
      orca_session_id: remoteOrcaId,
      worktree_path: '/home/ubuntu/workspace/demo-repo',
      title: '远端 Claude 修复任务',
      model: 'claude-opus-5-5',
      turns: 12,
      input: 4000,
      cache_creation: 16000,
      cache_read: 180000,
      cache_hit_pct: 90,
      last_turn_cache_hit_pct: 95.5,
      last_context: 185000,
      context_limit: 1000000,
      last_active: '2026-12-06T11:30:00Z',
    },
  ]);
  assert.equal(cloudNormalized[0].source, 'claude');
  assert.equal(cloudNormalized[0].contextLimit, 1000000);
  assert.equal(cloudNormalized[0].cacheReadTokens, 180000);
  assert.equal(cloudNormalized[0].cacheCreationTokens, 16000);
  assert.deepEqual(cloudNormalized[0].orcaSessionIds, [remoteOrcaId]);
  assert.deepEqual(cloudNormalized[0].worktreePaths, ['/home/ubuntu/workspace/demo-repo']);

  // 按 Orca sessionId 精准命中远端 Claude 会话
  const remoteHit = resolveSessionKv(
    {
      sessionId: remoteOrcaId,
      agent: 'claude',
      modelRaw: 'Opus 5.5',
      worktreePath: '/home/ubuntu/workspace/demo-repo',
      isRemote: true,
      host: '云端',
      usedTokens: 185000,
      hasContextData: true,
      hasMessages: true,
    },
    { local: [], cloud: cloudNormalized }
  );
  assert.equal(remoteHit.matched, true);
  assert.equal(remoteHit.source, 'cloud-session');
  assert.equal(remoteHit.cacheHitPct, 90);
  assert.equal(remoteHit.lastHitPct, 95.5);
  assert.equal(remoteHit.cacheReadTokens, 180000);
  assert.equal(remoteHit.cacheCreationTokens, 16000);
  assert.equal(remoteHit.contextLimit, 1000000);

  // 远端会话缺失 cache_read / cache_creation 时保持 undefined（不伪造 0 tok）
  const bareCloud = normalizeCloudSessions([
    { id: 'claude:bare-1', source: 'claude', turns: 4, cache_hit_pct: 88.5 },
  ]);
  assert.equal(bareCloud[0].cacheReadTokens, undefined);
  assert.equal(bareCloud[0].cacheCreationTokens, undefined);
});
