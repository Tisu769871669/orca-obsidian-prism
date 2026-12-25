// ============================================================================
// Orca Obsidian Prism — 方案 A（协议事件只读旁路）+ 方案 B（DOM 变更兜底）精准遥测引擎
// 设计原则（Node 单元测试 / 浏览器渲染进程共用）：
//   1. 思写分离双口径 TTFT：区分「首包/思考启动延迟 ttftRawSec」与「首正文延迟 ttftVisibleSec」；
//   2. 纯吐字 TPS：仅在可见正文活跃输出窗口累计 streamingSec，收到思考块、工具调用或 >1.5s 停顿立即暂停计时；
//   3. 速率质检（借鉴 AG Pulse rate-quality）：隔离 <1s 短工具窗口（short-tool-window）与 MAD 极端毛刺（short-outlier）；
//   4. 协议直采精确 usage（output_tokens / cache_read）优先，缺失时按中英文混合词元模型估算，绝不把 0 估算值冒充真值；
//   5. 严格按 sessionId 分桶隔离，切换会话/工作区绝不串台，无协议事件时自动无缝降级到方案 B 并诚实标注来源。
// ============================================================================
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === 'object') {
    root.__orcaPrismStreamTelemetry = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';
  const { tr } = globalThis.__orcaPrismI18n;

  const DEFAULT_PAUSE_GAP_MS = 1500;
  const DEFAULT_MAX_SESSIONS = 32;
  const MAX_HISTORY_RATES = 20;
  const MIN_VALID_STREAMING_SEC = 1.0;
  const MIN_VALID_TOKENS = 12;
  const MIN_SANE_TPS = 2;
  const MAX_SANE_TPS = 500;
  const MAX_REASONABLE_TTFT_SEC = 600;

  const UUID_RE = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;
  const PREFIX_PROVIDER_RE = /(?:^|[:/])(?:agy|antigravity|codex|claude|claude-code|pi):([a-z0-9._-]{6,120})/i;
  const LEGACY_P_RE = /(?:^|[:/])p:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?::|$)/i;
  const CJK_CHAR_RE = /[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/;

  function normalizeProviderKey(agent, modelRaw = '') {
    const a = String(agent || '').trim().toLowerCase();
    const m = String(modelRaw || '').trim().toLowerCase();
    if (a === 'pi' || /(?:^|[\s(/])(?:magpie|magpie-hapi|hapi|deepseek)\//i.test(m)) return 'pi';
    if (a.includes('antigravity') || a === 'agy' || a.includes('gemini')) return 'agy';
    if (a.includes('codex') || a.includes('openai')) return 'codex';
    if (a.includes('claude')) return 'claude';
    if (!m) return '';
    if (/\b(?:gpt|codex|o1|o3|o4)\b/.test(m)) return 'codex';
    if (/\b(?:claude|opus|sonnet|haiku|fable)\b/.test(m)) return 'claude';
    if (/\b(?:gemini|neon|carbon|hydrogen|helium|argon|orchestrator)\b/.test(m)) return 'agy';
    return '';
  }

  function buildScopedSessionKey(sessionId, providerOrAgent = '', modelRaw = '', envId = '') {
    const sid = String(sessionId || '').trim();
    if (!sid) return '';
    const prov = normalizeProviderKey(providerOrAgent, modelRaw) || String(providerOrAgent || '').trim().toLowerCase();
    const env = String(envId || '').trim().toLowerCase();
    if (env && prov) return `${env}::${sid}::${prov}`;
    if (prov) return `${sid}::${prov}`;
    return sid;
  }

  function round1(val) {
    return Math.round(val * 10) / 10;
  }

  function round2(val) {
    return Math.round(val * 100) / 100;
  }

  function clampPct(val) {
    if (!Number.isFinite(val)) return null;
    return round1(Math.min(100, Math.max(0, val)));
  }

  function nonNeg(val) {
    const n = Number(val);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }

  function safeDecodeMulti(str) {
    let cur = String(str || '').trim();
    for (let i = 0; i < 2; i += 1) {
      if (!cur.includes('%')) break;
      try {
        const next = decodeURIComponent(cur);
        if (next === cur) break;
        cur = next;
      } catch {
        break;
      }
    }
    return cur;
  }

  // turnScope 引用生命周期 itemId，完成帧引用原始 turnId；两者必须共用同一个状态机键。
  // 只解码 itemId 的外层编码一次，保留原始 turnId 内部的 %3A 等内容。
  function normalizeTurnId(value) {
    const id = String(value || '').trim();
    const match = /^legacy:[^:]+:[^:]+:(turn-lifecycle(?:%3a|:).+)$/i.exec(id);
    if (!match) return id;
    try {
      const lifecycle = match[1].startsWith('turn-lifecycle:') ? match[1] : decodeURIComponent(match[1]);
      return lifecycle.slice('turn-lifecycle:'.length);
    } catch {
      return id;
    }
  }

  /**
   * 从 Orca providerSession / turnId / itemId / cloud id 中提取底层提供方会话 ID（如 AGY convId / Codex sessionId）
   * @param {any} input
   * @param {{ allowBare?: boolean }} [opts] 仅当来源本身明确为 providerSessionId 字段时才允许裸串，避免把普通 turnId 误认成 providerId
   */
  function extractProviderSessionId(input, { allowBare = true } = {}) {
    if (!input) return '';
    if (typeof input === 'object') {
      const direct = String(
        input.id || input.rawId || input.raw_id || input.sessionId || input.session_id || input.conversationId || ''
      ).trim();
      if (direct) return extractProviderSessionId(direct, { allowBare: true }) || direct.toLowerCase();
      if (input.key) return extractProviderSessionId(String(input.key), { allowBare: false });
      return '';
    }
    const decoded = safeDecodeMulti(input);
    if (!decoded) return '';

    // 1. Orca legacy turn/item 中的 p:<uuid>: 格式（优先级最高，绝不误取前段的 orcaSessionId）
    const pMatch = LEGACY_P_RE.exec(decoded);
    if (pMatch) return pMatch[1].toLowerCase();

    // 2. 带提供方前缀的 ID（agy:<id> / codex:<id> / claude:<id>）
    const prefMatch = PREFIX_PROVIDER_RE.exec(decoded);
    if (prefMatch) {
      const token = prefMatch[1];
      if (!decoded.startsWith('legacy:')) return token.toLowerCase();
    }

    // 3. 仅在明确来源（allowBare=true）且不含 legacy: 前缀时接收裸 UUID 或标识符
    if (allowBare && !decoded.startsWith('legacy:')) {
      const uuidMatch = UUID_RE.exec(decoded);
      if (uuidMatch) return uuidMatch[1].toLowerCase();
      if (/^[a-z0-9._-]{6,120}$/i.test(decoded)) return decoded.toLowerCase();
    }
    return '';
  }

  /**
   * 中英文混排词元估算（替代粗糙的 len / 2.4）：
   * - 中日韩字符约 0.87 tok/char
   * - 空白与常见标点约 0.25 tok/char
   * - 英文单词/代码字符约 0.27 tok/char（~3.7 字符/tok）
   */
  function estimateTokensFromText(text) {
    if (!text || typeof text !== 'string') return 0;
    let tokens = 0;
    for (let i = 0; i < text.length; i += 1) {
      const ch = text[i];
      if (CJK_CHAR_RE.test(ch)) {
        tokens += 0.87;
      } else if (/\s/.test(ch)) {
        tokens += 0.22;
      } else {
        tokens += 0.27;
      }
    }
    return tokens;
  }

  function computeMedian(values) {
    if (!Array.isArray(values) || !values.length) return null;
    const sorted = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
    if (!sorted.length) return null;
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }

  /**
   * AG Pulse 风格速率质检：
   * - 隔离 <1.0s 的短工具调用前置输出窗口（short-tool-window）
   * - 过滤词元过少的碎片吐字（too-short）
   * - 基于滚动历史中位数与 MAD 抑制 <3.0s 短窗极端毛刺（short-outlier）
   */
  function classifyRateSample({ outputTokens, streamingSec, hasToolCall = false, historyRates = [] }) {
    const tok = Number(outputTokens);
    const sec = Number(streamingSec);
    if (!Number.isFinite(sec) || sec <= 0 || !Number.isFinite(tok) || tok <= 0) {
      return { tps: null, valid: false, quality: 'too-short' };
    }
    if (sec < MIN_VALID_STREAMING_SEC) {
      return {
        tps: round1(tok / sec),
        valid: false,
        quality: hasToolCall || tok < 45 ? 'short-tool-window' : 'short-tool-window',
      };
    }
    if (tok < MIN_VALID_TOKENS) {
      return { tps: round1(tok / sec), valid: false, quality: 'too-short' };
    }
    const rawTps = tok / sec;
    if (!Number.isFinite(rawTps) || rawTps < MIN_SANE_TPS || rawTps > MAX_SANE_TPS) {
      return { tps: round1(rawTps), valid: false, quality: 'out-of-range' };
    }

    const validHistory = Array.isArray(historyRates)
      ? historyRates.filter((r) => Number.isFinite(r) && r >= MIN_SANE_TPS && r <= MAX_SANE_TPS)
      : [];
    if (validHistory.length >= 4 && sec < 3.0) {
      const med = computeMedian(validHistory);
      const absDevs = validHistory.map((r) => Math.abs(r - med));
      const mad = computeMedian(absDevs) || 0;
      const robustSigma = Math.max(mad * 1.4826, 8);
      const devLimit = Math.max(3.5 * robustSigma, 45);
      if (Math.abs(rawTps - med) > devLimit) {
        return { tps: round1(rawTps), valid: false, quality: 'short-outlier' };
      }
    }

    return { tps: round1(rawTps), valid: true, quality: 'ok' };
  }

  /**
   * 提取 Orca message item 中的可见文本（自动忽略纯控制哨兵 NO_REPLY 与非文本块）
   */
  function extractVisibleTextFromMessageBody(body) {
    if (!body || typeof body !== 'object') return '';
    let text = '';
    if (Array.isArray(body.blocks)) {
      const parts = [];
      for (let i = 0; i < body.blocks.length; i += 1) {
        const blk = body.blocks[i];
        if (!blk || typeof blk !== 'object') continue;
        if (blk.kind === 'tool-call' || blk.kind === 'image' || blk.kind === 'attachment') continue;
        if (typeof blk.text === 'string' && blk.text) parts.push(blk.text);
        else if (typeof blk.content === 'string' && blk.content) parts.push(blk.content);
      }
      text = parts.join('\n');
    } else if (typeof body.text === 'string') {
      text = body.text;
    } else if (typeof body.content === 'string') {
      text = body.content;
    }
    if (text.trim() === 'NO_REPLY') return '';
    return text;
  }

  /**
   * 解析协议层精确 usage（兼容 Orca contextUsage.used 与 ACP response_completed.usage）
   * 严禁把全零 estimate 当作真实缓存命中或输出词元。
   */
  function extractProtocolUsage(rawUsageContainer, agentHint = '') {
    if (!rawUsageContainer || typeof rawUsageContainer !== 'object') return null;

    const usedNode = rawUsageContainer.used && typeof rawUsageContainer.used === 'object' ? rawUsageContainer.used : null;
    const kind = String(usedNode?.kind || rawUsageContainer.kind || '').toLowerCase();
    const usage =
      (usedNode?.usage && typeof usedNode.usage === 'object' ? usedNode.usage : null) ||
      (rawUsageContainer.usage && typeof rawUsageContainer.usage === 'object' ? rawUsageContainer.usage : null) ||
      rawUsageContainer;

    const inputTokens = nonNeg(usage.input_tokens ?? usage.inputTokens ?? usage.prompt_tokens ?? usage.promptTokens);
    const cachedInputTokens = nonNeg(usage.cached_input_tokens ?? usage.cachedInputTokens);
    const cacheReadTokens = nonNeg(
      usage.cache_read_input_tokens ?? usage.cacheReadInputTokens ?? usage.cache_read_tokens ?? usage.cacheReadTokens ?? cachedInputTokens
    );
    let cacheCreationTokens = nonNeg(
      usage.cache_creation_input_tokens ?? usage.cacheCreationInputTokens ?? usage.cache_creation_tokens ?? usage.cacheCreationTokens
    );
    if (cacheCreationTokens === 0 && usage.cache_creation && typeof usage.cache_creation === 'object') {
      cacheCreationTokens =
        nonNeg(usage.cache_creation.ephemeral_5m_input_tokens) +
        nonNeg(usage.cache_creation.ephemeral_1h_input_tokens);
    }
    const outputTokens = nonNeg(usage.output_tokens ?? usage.outputTokens ?? usage.completion_tokens ?? usage.completionTokens);
    const reasoningTokens = nonNeg(
      usage.reasoning_tokens ?? usage.reasoningTokens ?? usage.thought_tokens ?? usage.thoughtTokens ?? usage.thinking_tokens ?? usage.thinkingTokens
    );
    const explicitVisibleOutput = nonNeg(
      usage.visible_output_tokens ?? usage.visibleOutputTokens ?? usage.text_output_tokens ?? usage.textOutputTokens
    );
    const explicitUsedTokens = nonNeg(
      rawUsageContainer.usedTokens ?? rawUsageContainer.used_tokens ?? usedNode?.usedTokens ?? usedNode?.tokens ?? usage.usedTokens ?? usage.used_tokens
    );
    const explicitWindowTokens = nonNeg(
      rawUsageContainer.windowTokens ?? rawUsageContainer.window_tokens ?? rawUsageContainer.contextWindow ?? rawUsageContainer.context_window ?? rawUsageContainer.maxTokens ?? rawUsageContainer.max_tokens ?? rawUsageContainer.contextLimit ?? rawUsageContainer.context_limit ??
      usage.windowTokens ?? usage.window_tokens ?? usage.contextWindow ?? usage.context_window ?? usage.maxTokens ?? usage.max_tokens
    );

    const hasCacheSignal = cacheReadTokens > 0 || cacheCreationTokens > 0 || cachedInputTokens > 0;
    const isExplicitEstimate = kind === 'estimate';
    // 估算结构且无任何缓存/输出/上下文信号时，拒绝充当真值
    if (isExplicitEstimate && !hasCacheSignal && outputTokens <= 0 && explicitUsedTokens <= 0 && inputTokens <= 0) {
      return null;
    }

    const agentLower = String(agentHint || '').toLowerCase();
    const isCodex = agentLower.includes('codex') || agentLower.includes('openai') || (cachedInputTokens > 0 && !cacheCreationTokens && usage.cache_read_input_tokens === undefined && usage.cacheReadInputTokens === undefined);
    const isClaude = agentLower.includes('claude') || cacheCreationTokens > 0;

    let contextUsed = 0;
    if (explicitUsedTokens > 0) {
      contextUsed = explicitUsedTokens;
    } else if (isCodex) {
      contextUsed = nonNeg(usage.total_tokens ?? usage.totalTokens) || (inputTokens + (outputTokens || explicitVisibleOutput));
    } else {
      contextUsed = inputTokens + cacheReadTokens + cacheCreationTokens + (outputTokens || explicitVisibleOutput);
    }

    let hitPct = null;
    const canTrustKv = !isExplicitEstimate && (inputTokens > 0 || cacheReadTokens > 0 || cacheCreationTokens > 0);
    if (canTrustKv) {
      if (isCodex) {
        const denom = inputTokens;
        if (denom > 0) hitPct = clampPct((cacheReadTokens / denom) * 100);
      } else if (isClaude) {
        const denom = inputTokens + cacheReadTokens + cacheCreationTokens;
        if (denom > 0) hitPct = clampPct((cacheReadTokens / denom) * 100);
      } else {
        const denom = inputTokens + cacheReadTokens + cacheCreationTokens;
        if (denom > 0) hitPct = clampPct((cacheReadTokens / denom) * 100);
      }
    }

    let visibleOutputTokens = 0;
    if (explicitVisibleOutput > 0) {
      visibleOutputTokens = explicitVisibleOutput;
    } else if (outputTokens > 0 && reasoningTokens > 0 && outputTokens >= reasoningTokens) {
      visibleOutputTokens = outputTokens - reasoningTokens;
    } else if (outputTokens > 0) {
      visibleOutputTokens = outputTokens;
    }

    return {
      exact: !isExplicitEstimate,
      isCodex,
      inputTokens,
      cacheReadTokens,
      cacheCreationTokens,
      outputTokens,
      reasoningTokens,
      visibleOutputTokens,
      contextUsed,
      contextMax: explicitWindowTokens,
      hitPct,
    };
  }

  /**
   * 格式化「吞吐速率」来源标签（诚实区分协议精确词元、协议估算词元、DOM 实时估算与云端均值）
   */
  function formatStreamSourceLabel(metrics, hasCloudFallback = false) {
    const src = metrics?.source || 'idle';
    if (src === 'protocol') {
      return metrics?.exactTokens ? tr('协议直采 · 本会话') : tr('协议直采 (估算)');
    }
    if (src === 'dom-observer') return tr('实时观测 (估算)');
    if (hasCloudFallback) return tr('云端均值');
    return tr('待机');
  }

  /**
   * 创建按 sessionId 彻底隔离的流式遥测追踪器（方案 A 主通道 + 方案 B 自动兜底）
   */
  function createSessionStreamTracker({
    pauseGapMs = DEFAULT_PAUSE_GAP_MS,
    maxSessions = DEFAULT_MAX_SESSIONS,
  } = {}) {
    const sessions = new Map();

    function evictIfNeeded() {
      if (sessions.size <= maxSessions) return;
      let oldestKey = null;
      let oldestMs = Infinity;
      for (const [key, b] of sessions.entries()) {
        if (b.currentTurn && !b.currentTurn.finalized) continue;
        if (b.lastTouchedMs < oldestMs) {
          oldestMs = b.lastTouchedMs;
          oldestKey = key;
        }
      }
      if (oldestKey) sessions.delete(oldestKey);
    }

    function createEmptyLiveKv() {
      return {
        turns: 0,
        sumInput: 0,
        sumCacheRead: 0,
        sumCacheCreation: 0,
        isCodex: false,
        cumHitPct: null,
        lastHitPct: null,
        seenUsageKeys: new Set(),
      };
    }

    function resetBucketRuntimeState(bucket) {
      if (!bucket) return;
      bucket.knownItemLengths.clear();
      bucket.seenTurnIds.clear();
      bucket.closedTurnIds.clear();
      bucket.usageAppliedTurnIds.clear();
      bucket.closedTurnSnapshots.clear();
      bucket.historyRates = [];
      bucket.pendingUserSubmitMs = 0;
      bucket.currentTurn = null;
      bucket.lastCompleted = null;
      bucket.liveKv = createEmptyLiveKv();
      bucket.liveContext = null;
    }

    function canonicalTurnUsageKey(turnId, fallback = '') {
      const t = normalizeTurnId(turnId);
      if (t) return `turn:${t}`;
      return String(fallback || '');
    }

    function isNonBlockingToolEvent(obj) {
      if (!obj || typeof obj !== 'object') return false;
      const body = obj.body && typeof obj.body === 'object' ? obj.body : obj;
      if (obj.blocking === false || body.blocking === false) return true;
      if (obj.background === true || body.background === true) return true;
      if (obj.parallel === true || body.parallel === true) return true;
      return false;
    }

    function isCancelledOutcome(obj) {
      if (!obj || typeof obj !== 'object') return false;
      const reason = String(obj.stopReason ?? obj.stop_reason ?? obj.outcome ?? obj.state ?? '').trim().toLowerCase();
      return reason === 'cancelled' || reason === 'canceled' || reason === 'aborted' || reason === 'abort';
    }

    function ensureBucket(sessionId, nowMs = Date.now()) {
      const key = String(sessionId || '').trim();
      if (!key) return null;
      let bucket = sessions.get(key);
      if (!bucket) {
        bucket = {
          sessionId: key,
          providerSessionId: '',
          providerSessionExplicit: false,
          providerKey: '',
          conversationName: '',
          agent: '',
          model: '',
          status: '',
          statusStartedAtMs: 0,
          protocolConnected: false,
          knownItemLengths: new Map(),
          seenTurnIds: new Set(),
          closedTurnIds: new Set(),
          usageAppliedTurnIds: new Set(),
          closedTurnSnapshots: new Map(),
          historyRates: [],
          pendingUserSubmitMs: 0,
          currentTurn: null,
          lastCompleted: null,
          liveKv: createEmptyLiveKv(),
          liveContext: null,
          lastTouchedMs: nowMs,
        };
        sessions.set(key, bucket);
        evictIfNeeded();
      } else {
        bucket.lastTouchedMs = nowMs;
      }
      return bucket;
    }

    function switchProviderSessionIfChanged(bucket, nextProviderId, { explicit = false } = {}) {
      if (!bucket || !nextProviderId) return;
      // 严禁历史编码帧（非显式来源）覆盖已由 updateSessionMeta / subscribeStatus 确立的显式 providerSessionId
      if (!explicit && bucket.providerSessionExplicit && bucket.providerSessionId) {
        return;
      }
      if (bucket.providerSessionId && bucket.providerSessionId !== nextProviderId) {
        // 同一结构化窗口跨重连切换底层 providerSessionId 时，立刻清空旧会话的 liveKv 与速率缓存防串号
        resetBucketRuntimeState(bucket);
      }
      bucket.providerSessionId = nextProviderId;
      if (explicit) bucket.providerSessionExplicit = true;
    }

    function pauseVisibleStream(turn, nowMs, hostTs = 0) {
      if (!turn || turn.isPaused) return;
      const useHostClock = Number.isFinite(hostTs) && hostTs > 0 && turn.lastVisibleChunkHostMs > 0;
      const dt = useHostClock
        ? hostTs - turn.lastVisibleChunkHostMs
        : turn.lastVisibleChunkMs > 0
        ? nowMs - turn.lastVisibleChunkMs
        : 0;
      // 仅补记极短尾段，绝不把停顿本身算进吐字时间
      if (dt > 0 && dt <= 250) {
        turn.streamingSec += dt / 1000;
      }
      turn.isPaused = true;
      turn.activeVisibleStartMs = 0;
    }

    function recordVisibleDelta(bucket, turn, deltaText, nowMs, hostTs) {
      if (!turn || !deltaText || !deltaText.trim()) return;
      const ttftSec = computeTurnElapsedSec(turn, nowMs, hostTs);
      if (ttftSec !== null) {
        if (turn.ttftRawSec === null) turn.ttftRawSec = ttftSec;
        if (turn.ttftVisibleSec === null) turn.ttftVisibleSec = ttftSec;
      }

      const hasHostTs = Number.isFinite(hostTs) && hostTs > 0;
      const canUseHostDelta = hasHostTs && turn.lastVisibleChunkHostMs > 0;
      const gapMs = canUseHostDelta
        ? hostTs - turn.lastVisibleChunkHostMs
        : turn.lastVisibleChunkMs > 0
        ? nowMs - turn.lastVisibleChunkMs
        : Infinity;

      if (turn.isPaused || !turn.activeVisibleStartMs || gapMs < 0 || gapMs > pauseGapMs) {
        // 开始一段新的纯吐字活跃窗口（保留宿主单调时钟，支持同 batch 多条事件的真实间隔计速）
        turn.activeVisibleStartMs = nowMs;
        turn.lastVisibleChunkMs = nowMs;
        turn.lastVisibleChunkHostMs = hasHostTs ? hostTs : 0;
        turn.isPaused = false;
      } else {
        turn.streamingSec += gapMs / 1000;
        turn.lastVisibleChunkMs = nowMs;
        if (hasHostTs) turn.lastVisibleChunkHostMs = hostTs;
      }

      turn.hasVisibleOutput = true;
      turn.visibleChars += deltaText.length;
      turn.visibleTokensEst += estimateTokensFromText(deltaText);

      // 实时刷新当前吐字速率（受最小 1s 窗口与质检门禁约束）
      const check = classifyRateSample({
        outputTokens: turn.visibleTokensEst,
        streamingSec: turn.streamingSec,
        hasToolCall: turn.sawTool,
        historyRates: bucket.historyRates,
      });
      if (check.valid) {
        turn.liveTps = check.tps;
        turn.liveQuality = check.quality;
      }
    }

    function recordReasoningChunk(turn, nowMs, hostTs) {
      if (!turn) return;
      turn.sawReasoning = true;
      const ttftSec = computeTurnElapsedSec(turn, nowMs, hostTs);
      if (ttftSec !== null && turn.ttftRawSec === null) {
        turn.ttftRawSec = ttftSec;
      }
      pauseVisibleStream(turn, nowMs, hostTs);
    }

    function computeTurnElapsedSec(turn, nowMs, hostTs) {
      // 优先同域时钟计算（主机事件时间戳 - 主机起始时间戳），消除本地与云端机器时钟偏差
      if (Number.isFinite(hostTs) && hostTs > 0 && Number.isFinite(turn.hostStartedAtMs) && turn.hostStartedAtMs > 0) {
        const diffSec = (hostTs - turn.hostStartedAtMs) / 1000;
        if (diffSec >= 0 && diffSec <= MAX_REASONABLE_TTFT_SEC) {
          return round2(Math.max(0.01, diffSec));
        }
      }
      if (Number.isFinite(nowMs) && Number.isFinite(turn.startedAtMs) && turn.startedAtMs > 0) {
        const diffSec = (nowMs - turn.startedAtMs) / 1000;
        if (diffSec >= 0 && diffSec <= MAX_REASONABLE_TTFT_SEC) {
          return round2(Math.max(0.01, diffSec));
        }
      }
      return null;
    }

    function startNewTurn(bucket, { mode, turnId = '', startedAtMs, hostStartedAtMs = 0, seededFromRunningSnapshot = false }) {
      const nextTurnId = normalizeTurnId(turnId);
      // 新轮次开启时，将此前尚未显式封口的旧 turnId 立即隐式封口，防止旧轮迟到正文顶掉新轮
      const prev = bucket.currentTurn;
      if (prev && !prev.finalized && prev.turnId && (!nextTurnId || prev.turnId !== nextTurnId)) {
        prev.finalized = true;
        bucket.closedTurnIds.add(prev.turnId);
      }
      const startLocal = Number.isFinite(startedAtMs) && startedAtMs > 0 ? startedAtMs : Date.now();
      bucket.currentTurn = {
        turnId: nextTurnId,
        mode,
        startedAtMs: startLocal,
        hostStartedAtMs: Number.isFinite(hostStartedAtMs) && hostStartedAtMs > 0 ? hostStartedAtMs : 0,
        seededFromRunningSnapshot: Boolean(seededFromRunningSnapshot),
        ttftRawSec: null,
        ttftVisibleSec: null,
        streamingSec: 0,
        activeVisibleStartMs: 0,
        lastVisibleChunkMs: 0,
        lastVisibleChunkHostMs: 0,
        isPaused: true,
        visibleChars: 0,
        visibleTokensEst: 0,
        liveTps: null,
        liveQuality: 'pending',
        sawReasoning: false,
        sawTool: false,
        hasVisibleOutput: false,
        finalized: false,
      };
      if (nextTurnId) bucket.seenTurnIds.add(nextTurnId);
      bucket.pendingUserSubmitMs = 0;
      return bucket.currentTurn;
    }

    function ingestLiveKvUsage(bucket, parsedUsage, usageKey) {
      if (!parsedUsage || !parsedUsage.exact || parsedUsage.hitPct === null) return false;
      const dedupKey = String(usageKey || `turn:${bucket.liveKv.turns + 1}:${parsedUsage.inputTokens}:${parsedUsage.cacheReadTokens}`);
      if (bucket.liveKv.seenUsageKeys.has(dedupKey)) return false;
      bucket.liveKv.seenUsageKeys.add(dedupKey);
      if (bucket.liveKv.seenUsageKeys.size > 200) {
        const first = bucket.liveKv.seenUsageKeys.values().next().value;
        bucket.liveKv.seenUsageKeys.delete(first);
      }

      bucket.liveKv.turns += 1;
      bucket.liveKv.isCodex = bucket.liveKv.isCodex || parsedUsage.isCodex;
      bucket.liveKv.sumInput += parsedUsage.inputTokens;
      bucket.liveKv.sumCacheRead += parsedUsage.cacheReadTokens;
      bucket.liveKv.sumCacheCreation += parsedUsage.cacheCreationTokens;
      bucket.liveKv.lastHitPct = parsedUsage.hitPct;

      if (bucket.liveKv.isCodex) {
        bucket.liveKv.cumHitPct =
          bucket.liveKv.sumInput > 0 ? clampPct((bucket.liveKv.sumCacheRead / bucket.liveKv.sumInput) * 100) : null;
      } else {
        const denom = bucket.liveKv.sumInput + bucket.liveKv.sumCacheRead + bucket.liveKv.sumCacheCreation;
        bucket.liveKv.cumHitPct = denom > 0 ? clampPct((bucket.liveKv.sumCacheRead / denom) * 100) : null;
      }
      return true;
    }

    function ingestContextSnapshot(bucket, rawUsageContainer, nowMs = Date.now()) {
      if (!bucket || !rawUsageContainer || typeof rawUsageContainer !== 'object') return;
      const parsed = extractProtocolUsage(rawUsageContainer, bucket.agent || bucket.providerKey);
      if (!parsed) return;
      if (parsed.contextUsed > 0 || parsed.contextMax > 0) {
        const prevMax = bucket.liveContext?.maxTokens || 0;
        const prevUsed = bucket.liveContext?.usedTokens || 0;
        bucket.liveContext = {
          usedTokens: parsed.contextUsed > 0 ? Math.round(parsed.contextUsed) : prevUsed,
          maxTokens: parsed.contextMax > 0 ? Math.round(parsed.contextMax) : prevMax,
          exact: Boolean(parsed.exact),
          updatedAt: nowMs,
        };
      }
    }

    function resolveFinalOutputTokens(turnInfo, parsedUsage) {
      let finalTokens = turnInfo.visibleTokensEst;
      let usedExactTokens = false;
      if (parsedUsage && parsedUsage.exact && parsedUsage.visibleOutputTokens > 0) {
        const hasSplitReasoning = parsedUsage.reasoningTokens > 0 || parsedUsage.visibleOutputTokens !== parsedUsage.outputTokens;
        if (!turnInfo.sawReasoning || hasSplitReasoning) {
          finalTokens = parsedUsage.visibleOutputTokens;
          usedExactTokens = true;
        } else if (turnInfo.visibleTokensEst > 0) {
          if (parsedUsage.outputTokens <= turnInfo.visibleTokensEst * 1.45) {
            finalTokens = parsedUsage.outputTokens;
            usedExactTokens = true;
          }
        }
      }
      return { finalTokens, usedExactTokens };
    }

    function saveClosedTurnSnapshot(bucket, turnId, snap) {
      if (!turnId) return;
      bucket.closedTurnSnapshots.set(turnId, snap);
      if (bucket.closedTurnSnapshots.size > 32) {
        const oldest = bucket.closedTurnSnapshots.keys().next().value;
        bucket.closedTurnSnapshots.delete(oldest);
      }
    }

    function settleLateTurnUsage(bucket, evtTurnId, parsedUsage, nowMs, cancelled) {
      if (!evtTurnId || !parsedUsage || !parsedUsage.exact || cancelled) return;
      if (bucket.usageAppliedTurnIds.has(evtTurnId)) return;

      const snap = bucket.closedTurnSnapshots.get(evtTurnId);
      if (snap?.cancelled) {
        bucket.usageAppliedTurnIds.add(evtTurnId);
        return;
      }
      // 若已有更新轮次正在运行或已完成，绝不用旧轮晚到的 usage 覆盖新轮指标
      const cur = bucket.currentTurn;
      if (cur && !cur.finalized && cur.turnId && cur.turnId !== evtTurnId) {
        bucket.usageAppliedTurnIds.add(evtTurnId);
        return;
      }
      if (bucket.lastCompleted?.turnId && bucket.lastCompleted.turnId !== evtTurnId) {
        bucket.usageAppliedTurnIds.add(evtTurnId);
        return;
      }

      bucket.usageAppliedTurnIds.add(evtTurnId);
      ingestLiveKvUsage(
        bucket,
        parsedUsage,
        canonicalTurnUsageKey(evtTurnId, `done:${nowMs}:${parsedUsage.inputTokens}:${parsedUsage.cacheReadTokens}`)
      );

      if (!snap) return;
      const { finalTokens, usedExactTokens } = resolveFinalOutputTokens(snap, parsedUsage);
      if (!usedExactTokens) return;

      // 用精确输出词元替换该轮在 turn.end 阶段产生的临时估算速率
      const historyWithoutSelf = snap.pushedHistoryRate ? bucket.historyRates.slice(0, -1) : bucket.historyRates;
      const rateCheck = classifyRateSample({
        outputTokens: finalTokens,
        streamingSec: snap.streamingSec,
        hasToolCall: snap.sawTool,
        historyRates: historyWithoutSelf,
      });

      let committedTps = snap.prevTpsBeforeTurn;
      if (rateCheck.valid) {
        committedTps = rateCheck.tps;
        if (snap.pushedHistoryRate && bucket.historyRates.length > 0) {
          bucket.historyRates[bucket.historyRates.length - 1] = rateCheck.tps;
        } else {
          bucket.historyRates.push(rateCheck.tps);
          if (bucket.historyRates.length > MAX_HISTORY_RATES) bucket.historyRates.shift();
          snap.pushedHistoryRate = true;
        }
      } else if (snap.pushedHistoryRate && bucket.historyRates.length > 0) {
        bucket.historyRates.pop();
        snap.pushedHistoryRate = false;
      }

      const hasAnyMeasure = snap.ttftRawSec !== null || snap.ttftVisibleSec !== null || rateCheck.valid;
      if (hasAnyMeasure) {
        bucket.lastCompleted = {
          turnId: evtTurnId,
          ttftRawSec: snap.ttftRawSec,
          ttftVisibleSec: snap.hasVisibleOutput ? (snap.ttftVisibleSec ?? snap.ttftRawSec) : null,
          tps: committedTps,
          source: snap.mode === 'protocol' ? 'protocol' : 'dom-observer',
          quality: rateCheck.quality,
          exactTokens: true,
          streamingSec: round2(snap.streamingSec),
          outputTokens: round1(finalTokens),
          completedAtMs: nowMs,
        };
      }
    }

    function finalizeTurn(bucket, nowMs, rawUsageContainer = null, turnId = '', hostTs = 0, { cancelled = false } = {}) {
      const evtTurnId = normalizeTurnId(turnId);
      const turn = bucket.currentTurn;
      const parsedUsage = rawUsageContainer ? extractProtocolUsage(rawUsageContainer, bucket.agent || bucket.providerKey) : null;
      if (rawUsageContainer && parsedUsage && (!evtTurnId || !turn || turn.finalized || !turn.turnId || turn.turnId === evtTurnId)) {
        ingestContextSnapshot(bucket, rawUsageContainer, nowMs);
      }

      // 1) 已封口轮次：禁止文本/状态重开或重复计费；但若此前 turn.end 无 usage，允许该轮首次权威 usage 补录精确 TPS 与 KV
      if (evtTurnId && bucket.closedTurnIds.has(evtTurnId)) {
        if (parsedUsage && parsedUsage.exact && !cancelled && !bucket.usageAppliedTurnIds.has(evtTurnId)) {
          settleLateTurnUsage(bucket, evtTurnId, parsedUsage, nowMs, cancelled);
        }
        return;
      }

      // 2) 若当前已有不同 turnId 的活跃轮次，旧轮迟到的结束帧绝不可关闭新轮或污染当前末轮 KV
      if (evtTurnId && turn && !turn.finalized && turn.turnId && turn.turnId !== evtTurnId) {
        bucket.closedTurnIds.add(evtTurnId);
        return;
      }

      const finalTurnId = evtTurnId || turn?.turnId || '';
      if (finalTurnId) bucket.closedTurnIds.add(finalTurnId);

      // 仅在权威 exact usage 真实入账时登记 usageAppliedTurnIds，严禁 kind=estimate 提前占位拦截后续权威 response_completed
      if (parsedUsage && parsedUsage.exact && !cancelled) {
        const recordedKv = ingestLiveKvUsage(
          bucket,
          parsedUsage,
          canonicalTurnUsageKey(finalTurnId, `done:${nowMs}:${parsedUsage.inputTokens}:${parsedUsage.cacheReadTokens}`)
        );
        if (finalTurnId && (recordedKv || parsedUsage.visibleOutputTokens > 0)) {
          bucket.usageAppliedTurnIds.add(finalTurnId);
        }
      }
      if (!turn || turn.finalized) return;

      pauseVisibleStream(turn, nowMs, hostTs);
      turn.finalized = true;
      const prevTpsBeforeTurn = bucket.lastCompleted?.tps ?? null;
      if (cancelled) {
        saveClosedTurnSnapshot(bucket, finalTurnId, { cancelled: true });
        return;
      }

      const { finalTokens, usedExactTokens } = resolveFinalOutputTokens(turn, parsedUsage);

      const rateCheck = classifyRateSample({
        outputTokens: finalTokens,
        streamingSec: turn.streamingSec,
        hasToolCall: turn.sawTool,
        historyRates: bucket.historyRates,
      });

      let committedTps = prevTpsBeforeTurn;
      let pushedHistoryRate = false;
      if (rateCheck.valid) {
        committedTps = rateCheck.tps;
        bucket.historyRates.push(rateCheck.tps);
        pushedHistoryRate = true;
        if (bucket.historyRates.length > MAX_HISTORY_RATES) {
          bucket.historyRates.shift();
        }
      }

      saveClosedTurnSnapshot(bucket, finalTurnId, {
        cancelled: false,
        mode: turn.mode,
        streamingSec: turn.streamingSec,
        sawReasoning: turn.sawReasoning,
        sawTool: turn.sawTool,
        visibleTokensEst: turn.visibleTokensEst,
        ttftRawSec: turn.ttftRawSec,
        ttftVisibleSec: turn.ttftVisibleSec,
        hasVisibleOutput: turn.hasVisibleOutput,
        prevTpsBeforeTurn,
        pushedHistoryRate,
      });

      // 若本轮既无首字也无有效速率（例如纯取消或无输出轮次），保留上次有效已完成指标
      const hasAnyMeasure =
        turn.ttftRawSec !== null ||
        turn.ttftVisibleSec !== null ||
        rateCheck.valid;

      if (hasAnyMeasure) {
        bucket.lastCompleted = {
          turnId: finalTurnId,
          ttftRawSec: turn.ttftRawSec,
          ttftVisibleSec: turn.hasVisibleOutput ? (turn.ttftVisibleSec ?? turn.ttftRawSec) : null,
          tps: committedTps,
          source: turn.mode === 'protocol' ? 'protocol' : 'dom-observer',
          quality: rateCheck.quality,
          exactTokens: usedExactTokens,
          streamingSec: round2(turn.streamingSec),
          outputTokens: round1(finalTokens),
          completedAtMs: nowMs,
        };
      }
    }

    function ensureProtocolTurn(bucket, { turnId = '', nowMs, hostTs = 0, preferAnchor = true } = {}) {
      const tId = normalizeTurnId(turnId);
      // 已封口/取消的 turnId 严禁被回放或迟到分片重新打开
      if (tId && bucket.closedTurnIds.has(tId)) return null;

      const cur = bucket.currentTurn;
      if (cur && !cur.finalized && cur.mode === 'protocol') {
        if (tId && cur.turnId && cur.turnId !== tId) {
          // 若该 turnId 此前已出现过（旧轮迟到分片），立即封口并丢弃，绝不可顶掉当前活跃新轮
          if (bucket.seenTurnIds.has(tId)) {
            bucket.closedTurnIds.add(tId);
            return null;
          }
          return startNewTurn(bucket, {
            mode: 'protocol',
            turnId: tId,
            startedAtMs: preferAnchor && bucket.pendingUserSubmitMs > 0 && nowMs - bucket.pendingUserSubmitMs < 15_000
              ? bucket.pendingUserSubmitMs
              : nowMs,
            hostStartedAtMs: hostTs,
          });
        }
        if (tId && !cur.turnId) {
          cur.turnId = tId;
          bucket.seenTurnIds.add(tId);
        }
        if (!cur.hostStartedAtMs && hostTs) cur.hostStartedAtMs = hostTs;
        return cur;
      }
      // 若此前暂由方案 B 启动了兜底轮次，一旦协议事件到达立即由方案 A 无缝接管（沿用起表时刻并清零 DOM 估算，防混算）
      const inheritedStart =
        cur && !cur.finalized && cur.mode === 'dom-observer' && nowMs - cur.startedAtMs < 15_000
          ? cur.startedAtMs
          : preferAnchor && bucket.pendingUserSubmitMs > 0 && nowMs - bucket.pendingUserSubmitMs < 15_000
          ? bucket.pendingUserSubmitMs
          : nowMs;
      return startNewTurn(bucket, {
        mode: 'protocol',
        turnId: tId,
        startedAtMs: inheritedStart,
        hostStartedAtMs: hostTs,
      });
    }

    function isForeignEncodedProvider(bucket, ...encodedCandidates) {
      if (!bucket || !bucket.providerSessionExplicit || !bucket.providerSessionId) return false;
      for (let i = 0; i < encodedCandidates.length; i += 1) {
        const extracted = extractProviderSessionId(encodedCandidates[i], { allowBare: false });
        if (extracted && extracted !== bucket.providerSessionId) return true;
      }
      return false;
    }

    function hydrateProviderIdFromStructured(bucket, explicitProvider, { allowOverwriteImplicit = true } = {}, ...encodedCandidates) {
      const direct = explicitProvider ? extractProviderSessionId(explicitProvider, { allowBare: true }) : '';
      if (direct) {
        switchProviderSessionIfChanged(bucket, direct, { explicit: true });
        return;
      }
      // 仅在尚未确立显式 providerSessionId（且非历史快照覆盖已有值）时，才从编码字段补充 providerSessionId
      if (bucket.providerSessionExplicit && bucket.providerSessionId) return;
      if (!allowOverwriteImplicit && bucket.providerSessionId) return;
      for (let i = 0; i < encodedCandidates.length; i += 1) {
        const extracted = extractProviderSessionId(encodedCandidates[i], { allowBare: false });
        if (extracted) {
          switchProviderSessionIfChanged(bucket, extracted, { explicit: false });
          return;
        }
      }
    }

    function ingestOrcaItem(bucket, item, nowMs, hostNow, isSnapshot) {
      if (!item || typeof item !== 'object') return 'ignored';
      const body = item.body && typeof item.body === 'object' ? item.body : null;
      // 第一时间拦截回放帧（先于任何 providerSessionId 提取与状态修改，防旧回放篡改当前活跃轮与 provider）
      if (!isSnapshot && (item.replay === true || item.isReplay === true || body?.replay === true || body?.isReplay === true)) {
        return 'replay';
      }

      const itemId = String(item.itemId || '');
      const itemTs = Number(item.observedAt) || Number(hostNow) || 0;
      const itemTurnId = normalizeTurnId(body?.turnId || item.turnScope?.turnItemId);
      // 严禁异 provider 的快照或批次条目向当前显式 provider 桶写入任何基线、封口或 KV usage
      if (isForeignEncodedProvider(bucket, itemId, body?.turnId, item.turnScope?.turnItemId)) {
        return 'foreign';
      }
      if (!isSnapshot && itemTurnId && bucket.closedTurnIds.has(itemTurnId) && !(body?.kind === 'turn' && (body?.contextUsage || body?.usage))) {
        return 'closed';
      }

      hydrateProviderIdFromStructured(
        bucket,
        null,
        { allowOverwriteImplicit: !isSnapshot },
        itemId,
        body?.turnId,
        item.turnScope?.turnItemId
      );

      if (!body) return 'ignored';
      const kind = String(body.kind || '');
      const role = String(body.role || '');

      if (isSnapshot) {
        // 首帧历史快照：建立 itemId 文本长度基线与已结束轮次去重集合，绝不把历史消息误算成新吐字
        if (kind === 'message') {
          const txt = extractVisibleTextFromMessageBody(body);
          if (itemId) bucket.knownItemLengths.set(itemId, txt.length);
        } else if (kind === 'turn' && body.turnId) {
          const tId = normalizeTurnId(body.turnId);
          const st = String(body.state || '').toLowerCase();
          bucket.seenTurnIds.add(tId);
          if (st === 'completed' || st === 'failed' || st === 'canceled' || st === 'cancelled') {
            const turn = bucket.currentTurn;
            if (turn && !turn.finalized && turn.turnId && turn.turnId === tId) {
              finalizeTurn(bucket, nowMs, body.contextUsage || body.usage || null, tId, itemTs, {
                cancelled: isCancelledOutcome(body),
              });
            } else {
              bucket.closedTurnIds.add(tId);
            }
          }
          if (body.contextUsage) {
            ingestContextSnapshot(bucket, body.contextUsage, nowMs);
            const parsed = extractProtocolUsage(body.contextUsage, bucket.agent || bucket.providerKey);
            if (parsed && parsed.exact) {
              const recordedKv = ingestLiveKvUsage(bucket, parsed, canonicalTurnUsageKey(tId, `snap:${itemId}`));
              if (tId && recordedKv) bucket.usageAppliedTurnIds.add(tId);
            }
          }
        }
        return;
      }

      // 增量 batch 实时事件
      if (kind === 'turn') {
        const tId = normalizeTurnId(body.turnId || itemId);
        const state = String(body.state || '').toLowerCase();
        const reqAt = Number(body.requestedAt) || Number(body.startedAt) || itemTs;
        if (state === 'running') {
          ensureProtocolTurn(bucket, { turnId: tId, nowMs, hostTs: reqAt, preferAnchor: true });
        } else if (state === 'completed' || state === 'failed' || state === 'canceled' || state === 'cancelled') {
          finalizeTurn(bucket, nowMs, body.contextUsage || body.usage || null, tId, itemTs, {
            cancelled: isCancelledOutcome(body),
          });
        }
        return;
      }

      if (kind === 'message' && role === 'user') {
        const isKnown = itemId && bucket.knownItemLengths.has(itemId);
        const txt = extractVisibleTextFromMessageBody(body);
        if (itemId) bucket.knownItemLengths.set(itemId, txt.length);
        if (!isKnown) {
          const scopeTurnId = normalizeTurnId(item.turnScope?.turnItemId);
          if (scopeTurnId && bucket.closedTurnIds.has(scopeTurnId)) return;
          const anchorLocal =
            bucket.pendingUserSubmitMs > 0 && nowMs - bucket.pendingUserSubmitMs < 5_000
              ? bucket.pendingUserSubmitMs
              : nowMs;
          startNewTurn(bucket, {
            mode: 'protocol',
            turnId: scopeTurnId,
            startedAtMs: anchorLocal,
            hostStartedAtMs: itemTs,
          });
        }
        return;
      }

      if (kind === 'message' && role === 'reasoning') {
        const txt = extractVisibleTextFromMessageBody(body);
        const prevLen = itemId ? bucket.knownItemLengths.get(itemId) || 0 : 0;
        if (itemId) bucket.knownItemLengths.set(itemId, Math.max(prevLen, txt.length));
        const delta = txt.slice(prevLen);
        if (delta.trim().length > 0) {
          const turn = ensureProtocolTurn(bucket, {
            turnId: String(item.turnScope?.turnItemId || ''),
            nowMs,
            hostTs: itemTs,
            preferAnchor: true,
          });
          if (turn) recordReasoningChunk(turn, nowMs, itemTs);
        }
        return;
      }

      if (kind === 'tool-call' || kind === 'diff' || kind === 'approval' || kind === 'question') {
        if (bucket.currentTurn && !bucket.currentTurn.finalized) {
          if (!isNonBlockingToolEvent(item) && !isNonBlockingToolEvent(body)) {
            bucket.currentTurn.sawTool = true;
            pauseVisibleStream(bucket.currentTurn, nowMs, itemTs);
          }
        }
        return;
      }

      if (kind === 'message' && role === 'assistant') {
        const txt = extractVisibleTextFromMessageBody(body);
        const prevLen = itemId ? bucket.knownItemLengths.get(itemId) || 0 : 0;
        if (itemId) bucket.knownItemLengths.set(itemId, Math.max(prevLen, txt.length));
        if (txt.length > prevLen) {
          const delta = txt.slice(prevLen);
          if (delta.trim().length > 0) {
            const turn = ensureProtocolTurn(bucket, {
              turnId: String(item.turnScope?.turnItemId || ''),
              nowMs,
              hostTs: itemTs,
              preferAnchor: true,
            });
            if (turn) recordVisibleDelta(bucket, turn, delta, nowMs, itemTs);
          }
        }
      }
    }

    /**
     * 方案 A：摄入只读协议流事件（同时兼容 Orca 原生 agentSession.subscribe 与扁平/投射 ACP 事件格式）
     */
    function ingestProtocolEvent(sessionId, event, nowMs = Date.now()) {
      const bucket = ensureBucket(sessionId, nowMs);
      if (!bucket || !event || typeof event !== 'object') return null;

      const payload = event.result && typeof event.result === 'object' ? event.result : event;
      const type = String(payload.type || payload.event || '').toLowerCase();
      bucket.protocolConnected = true;

      // 1) Orca 原生 agentSession.subscribe：snapshot / batch
      if (type === 'snapshot') {
        const page = payload.page && typeof payload.page === 'object' ? payload.page : payload;
        const hostNow = Number(payload.hostNow) || 0;
        const latestTurn = page.latestTurn || payload.latestTurn || null;
        const latestTurnForeign = latestTurn
          ? isForeignEncodedProvider(bucket, latestTurn.itemId, latestTurn.turn?.turnId)
          : false;
        // 重订阅可只收到已完成快照；必须先结单，再建立历史去重基线。
        if (latestTurn?.turn && !latestTurnForeign && latestTurn.replay !== true && latestTurn.turn.replay !== true) {
          const t = latestTurn.turn;
          const state = String(t.state || '').toLowerCase();
          if (page.working === false || ['completed', 'failed', 'canceled', 'cancelled'].includes(state)) {
            finalizeTurn(bucket, nowMs, t.contextUsage || page.contextUsage || null, t.turnId || latestTurn.itemId, hostNow, {
              cancelled: isCancelledOutcome(t),
            });
          }
        }
        // 历史快照严禁覆盖已有 providerSessionId（仅在尚未得知 providerSessionId 时补充）
        if (!latestTurnForeign) {
          hydrateProviderIdFromStructured(bucket, null, { allowOverwriteImplicit: false }, latestTurn?.itemId, latestTurn?.turn?.turnId);
        }
        const items = Array.isArray(page.items) ? page.items : [];
        for (let i = 0; i < items.length; i += 1) {
          ingestOrcaItem(bucket, items[i], nowMs, hostNow, true);
        }
        if (latestTurn?.turn && !latestTurnForeign) {
          const t = latestTurn.turn;
          const tId = normalizeTurnId(t.turnId);
          const st = String(t.state || '').toLowerCase();
          if (tId && (st === 'completed' || st === 'failed' || st === 'canceled' || st === 'cancelled')) {
            bucket.closedTurnIds.add(tId);
          }
          if (t.contextUsage) {
            ingestContextSnapshot(bucket, t.contextUsage, nowMs);
            const parsed = extractProtocolUsage(t.contextUsage, bucket.agent || bucket.providerKey);
            if (parsed && parsed.exact) {
              const recordedKv = ingestLiveKvUsage(bucket, parsed, canonicalTurnUsageKey(tId, `snap:${latestTurn.itemId || 'latest'}`));
              if (tId && recordedKv) bucket.usageAppliedTurnIds.add(tId);
            }
          } else if (page.contextUsage || payload.contextUsage) {
            ingestContextSnapshot(bucket, page.contextUsage || payload.contextUsage, nowMs);
          }
          if (page.working === true && st === 'running') {
            if (!bucket.currentTurn || bucket.currentTurn.finalized) {
              startNewTurn(bucket, {
                mode: 'protocol',
                turnId: tId,
                startedAtMs: nowMs,
                hostStartedAtMs: Number(t.requestedAt) || Number(t.startedAt) || hostNow,
                seededFromRunningSnapshot: true,
              });
            }
          }
        }
        return getSessionMetrics(sessionId);
      }

      if (type === 'batch') {
        if (payload.replay === true || payload.isReplay === true) {
          return getSessionMetrics(sessionId);
        }
        const batch = payload.batch && typeof payload.batch === 'object' ? payload.batch : {};
        const hostNow = Number(payload.hostNow) || 0;
        // 1) 最顶部先判 envelope 头部归属：若显式指向异 provider，在处理 batch.items 前直接早退，堵死包内无归属条目污染首答/TPS
        const envelopeProvider = payload.providerSession || payload.providerSessionId || payload.provider_session_id;
        const envelopeDirectId = envelopeProvider ? extractProviderSessionId(envelopeProvider, { allowBare: true }) : '';
        const envelopeForeign =
          (Boolean(envelopeDirectId) &&
            Boolean(bucket.providerSessionExplicit) &&
            Boolean(bucket.providerSessionId) &&
            envelopeDirectId !== bucket.providerSessionId) ||
          isForeignEncodedProvider(bucket, payload.itemId, payload.turnId, batch.itemId, batch.turnId);
        if (envelopeForeign) {
          return getSessionMetrics(sessionId);
        }

        const latestTurn = payload.latestTurn || null;
        const latestTurnForeign = latestTurn
          ? isForeignEncodedProvider(bucket, latestTurn.itemId, latestTurn.turn?.turnId)
          : false;
        const latestTurnReplay = Boolean(latestTurn && (latestTurn.replay === true || latestTurn.turn?.replay === true));
        // 仅当 latestTurn 不是历史回放且未与显式 provider 冲突时，才按编码补充
        if (latestTurn && !latestTurnForeign && !latestTurnReplay) {
          hydrateProviderIdFromStructured(
            bucket,
            null,
            { allowOverwriteImplicit: false },
            latestTurn?.itemId,
            latestTurn?.turn?.turnId
          );
        }

        // 2) 遍历处理 batch.items（逐条跳过异 provider / replay 子项，并统计是否全部被拦截）
        const items = Array.isArray(batch.items) ? batch.items : [];
        let acceptedItems = 0;
        let droppedForeignOrReplayItems = 0;
        for (let i = 0; i < items.length; i += 1) {
          const itemStatus = ingestOrcaItem(bucket, items[i], nowMs, hostNow, false);
          if (itemStatus === 'foreign' || itemStatus === 'replay') {
            droppedForeignOrReplayItems += 1;
          } else if (itemStatus !== 'ignored' && itemStatus !== 'closed') {
            acceptedItems += 1;
          }
        }
        const itemsOnlyForeignOrReplay =
          items.length > 0 && acceptedItems === 0 && droppedForeignOrReplayItems > 0;

        // 3) 处理 latestTurn：若其为异 provider 或回放则直接阻断返回；若其合法则照常结算（即使 itemsOnlyForeignOrReplay 也不得误丢当前轮完成帧）
        if (latestTurnForeign || latestTurnReplay) {
          return getSessionMetrics(sessionId);
        }
        if (latestTurn?.turn) {
          const t = latestTurn.turn;
          const state = String(t.state || '').toLowerCase();
          const tId = normalizeTurnId(t.turnId || latestTurn.itemId);
          const reqAt = Number(t.requestedAt) || Number(t.startedAt) || hostNow;
          if (state === 'running' && payload.working === true) {
            ensureProtocolTurn(bucket, { turnId: tId, nowMs, hostTs: reqAt, preferAnchor: true });
          } else if (payload.working === false || state === 'completed' || state === 'failed' || state === 'canceled' || state === 'cancelled') {
            finalizeTurn(bucket, nowMs, t.contextUsage || payload.contextUsage || null, tId, hostNow, {
              cancelled: isCancelledOutcome(t),
            });
          }
          return getSessionMetrics(sessionId);
        }

        // 4) 仅当不存在 latestTurn 时：若子项全为异 provider/回放则直接返回，否则走正常无 latestTurn 兜底封口逻辑
        if (itemsOnlyForeignOrReplay) {
          return getSessionMetrics(sessionId);
        }
        if (payload.working === false && bucket.currentTurn && !bucket.currentTurn.finalized) {
          finalizeTurn(bucket, nowMs, payload.contextUsage || null, bucket.currentTurn.turnId, hostNow);
        }
        return getSessionMetrics(sessionId);
      }

      // 2) 标准扁平/投射分阶段协议事件
      // 严禁把 usage_update（常含 0 缓存估算）喂入 KV 缓存统计！但允许提取上下文 token 用量用于上下文环展示
      if (type === 'usage_update' || type === 'usage.update' || type === 'context_usage') {
        const ctxContainer = payload.contextUsage || payload.usage || payload;
        ingestContextSnapshot(bucket, ctxContainer, nowMs);
        return getSessionMetrics(sessionId);
      }

      // 严禁回放事件重新激活或污染流式统计
      if (payload.replay === true || payload.isReplay === true) {
        return getSessionMetrics(sessionId);
      }

      const evtTs = Number(payload.timestamp || payload.observedAt) || 0;
      const rawTurnId = String(payload.turnId || payload.turn_id || '').trim();
      const evtTurnId = normalizeTurnId(rawTurnId);
      const explicitFlatProvider = payload.providerSession || payload.providerSessionId || payload.provider_session_id;
      if (!explicitFlatProvider && isForeignEncodedProvider(bucket, rawTurnId)) {
        return getSessionMetrics(sessionId);
      }
      hydrateProviderIdFromStructured(
        bucket,
        explicitFlatProvider,
        { allowOverwriteImplicit: false },
        rawTurnId
      );

      if (type === 'turn_start' || type === 'turn.open' || type === 'input.accepted' || type === 'user_message' || type === 'prompt_submitted') {
        if (evtTurnId && bucket.closedTurnIds.has(evtTurnId)) {
          return getSessionMetrics(sessionId);
        }
        const cur = bucket.currentTurn;
        // 同一轮先收到 input.accepted 再收到 turn.open 时绝不重置首字起表锚点
        if (
          cur &&
          !cur.finalized &&
          cur.mode === 'protocol' &&
          (!evtTurnId || !cur.turnId || cur.turnId === evtTurnId)
        ) {
          if (evtTurnId && !cur.turnId) cur.turnId = evtTurnId;
          if (!cur.hostStartedAtMs && evtTs > 0) cur.hostStartedAtMs = evtTs;
        } else {
          startNewTurn(bucket, {
            mode: 'protocol',
            turnId: evtTurnId,
            startedAtMs: nowMs,
            hostStartedAtMs: evtTs,
          });
        }
      } else if (type === 'text.delta') {
        const deltaRole = String(payload.role || payload.channel || payload.stream || '').trim().toLowerCase();
        const delta = String(payload.delta ?? payload.text ?? payload.content ?? '');
        if (deltaRole === 'reasoning' || deltaRole === 'thought' || deltaRole === 'thinking') {
          if (delta.trim().length > 0) {
            const turn = ensureProtocolTurn(bucket, {
              turnId: evtTurnId,
              nowMs,
              hostTs: evtTs,
              preferAnchor: true,
            });
            if (turn) recordReasoningChunk(turn, nowMs, evtTs);
          }
        } else if (deltaRole === '' || deltaRole === 'assistant' || deltaRole === 'message' || deltaRole === 'text') {
          if (delta.trim().length > 0 && delta.trim() !== 'NO_REPLY') {
            const turn = ensureProtocolTurn(bucket, {
              turnId: evtTurnId,
              nowMs,
              hostTs: evtTs,
              preferAnchor: true,
            });
            if (turn) recordVisibleDelta(bucket, turn, delta, nowMs, evtTs);
          }
        }
        // tool / system / status 等非正文通道一律忽略，绝不误触发首字延迟或计入正文速率
      } else if (type === 'agent_thought_chunk' || type === 'thought_chunk' || type === 'reasoning_chunk') {
        const thoughtText = String(payload.delta ?? payload.text ?? payload.content ?? '');
        if (thoughtText.trim().length > 0) {
          const turn = ensureProtocolTurn(bucket, {
            turnId: evtTurnId,
            nowMs,
            hostTs: evtTs,
            preferAnchor: true,
          });
          if (turn) recordReasoningChunk(turn, nowMs, evtTs);
        }
      } else if (type === 'tool_call' || type === 'tool_call_update' || type === 'tool_use' || type === 'tool.call') {
        if (evtTurnId && bucket.closedTurnIds.has(evtTurnId)) {
          return getSessionMetrics(sessionId);
        }
        if (bucket.currentTurn && !bucket.currentTurn.finalized) {
          // 后台并行/非阻塞工具不暂停正文吐字计时；仅确认阻塞工具立即暂停计时
          if (!isNonBlockingToolEvent(payload)) {
            bucket.currentTurn.sawTool = true;
            pauseVisibleStream(bucket.currentTurn, nowMs, evtTs);
          }
        }
      } else if (type === 'agent_message_chunk' || type === 'message_chunk' || type === 'text_delta') {
        const delta = String(payload.text ?? payload.delta ?? payload.content ?? '');
        if (delta.trim().length > 0 && delta.trim() !== 'NO_REPLY') {
          const turn = ensureProtocolTurn(bucket, {
            turnId: evtTurnId,
            nowMs,
            hostTs: evtTs,
            preferAnchor: true,
          });
          if (turn) recordVisibleDelta(bucket, turn, delta, nowMs, evtTs);
        }
      } else if (type === 'response_completed' || type === 'turn_completed' || type === 'turn_end' || type === 'turn.end') {
        finalizeTurn(
          bucket,
          nowMs,
          payload.usage || payload.contextUsage || null,
          evtTurnId,
          evtTs,
          { cancelled: isCancelledOutcome(payload) }
        );
      }

      return getSessionMetrics(sessionId);
    }

    /**
     * 捕获用户在输入框提交消息的精确毫秒时刻（供方案 B 与无 requestedAt 场景起表）
     */
    function notifyUserSubmit(sessionId, nowMs = Date.now()) {
      const bucket = ensureBucket(sessionId, nowMs);
      if (!bucket) return;
      bucket.pendingUserSubmitMs = nowMs;
    }

    /**
     * 方案 B 兜底：由聊天区 MutationObserver 毫秒触发（仅在方案 A 未接管当前轮次时激活）
     */
    function ingestDomMutation(
      sessionId,
      { running = false, visibleTextLen = 0, deltaText = '', hasThinkingOrToolMutation = false, nowMs = Date.now() } = {}
    ) {
      const bucket = ensureBucket(sessionId, nowMs);
      if (!bucket) return null;

      // 若方案 A 正在追踪本轮，方案 B 严禁介入干扰
      if (bucket.currentTurn && !bucket.currentTurn.finalized && bucket.currentTurn.mode === 'protocol') {
        return getSessionMetrics(sessionId);
      }

      const len = Math.max(0, Number(visibleTextLen) || 0);

      if (running) {
        if (!bucket.currentTurn || bucket.currentTurn.finalized) {
          const anchor =
            bucket.pendingUserSubmitMs > 0 && nowMs - bucket.pendingUserSubmitMs < 15_000
              ? bucket.pendingUserSubmitMs
              : nowMs;
          const t = startNewTurn(bucket, {
            mode: 'dom-observer',
            startedAtMs: anchor,
          });
          t._domLastLen = len;
        }
        const turn = bucket.currentTurn;
        if (hasThinkingOrToolMutation) {
          turn.sawTool = true;
          if (turn.ttftRawSec === null) {
            turn.ttftRawSec = computeTurnElapsedSec(turn, nowMs, 0);
          }
          pauseVisibleStream(turn, nowMs);
          turn._domLastLen = Math.max(turn._domLastLen || 0, len);
          return getSessionMetrics(sessionId);
        }

        const prevLen = Number.isFinite(turn._domLastLen) ? turn._domLastLen : len;
        const diffLen = len - prevLen;
        if (len > prevLen) turn._domLastLen = len;

        const effectiveDelta =
          typeof deltaText === 'string' && deltaText.trim()
            ? deltaText
            : diffLen > 0
            ? 'a'.repeat(diffLen)
            : '';

        if (effectiveDelta) {
          // 若仅提供字符长度差值（无原文），按混合估算 ~2.8 chars/tok（比粗暴 2.4 更稳健）
          if (!deltaText && diffLen > 0) {
            const ttftSec = computeTurnElapsedSec(turn, nowMs, 0);
            if (ttftSec !== null) {
              if (turn.ttftRawSec === null) turn.ttftRawSec = ttftSec;
              if (turn.ttftVisibleSec === null) turn.ttftVisibleSec = ttftSec;
            }
            if (turn.isPaused || !turn.activeVisibleStartMs || nowMs - turn.lastVisibleChunkMs > pauseGapMs) {
              turn.activeVisibleStartMs = nowMs;
              turn.lastVisibleChunkMs = nowMs;
              turn.isPaused = false;
            } else {
              turn.streamingSec += Math.max(0, nowMs - turn.lastVisibleChunkMs) / 1000;
              turn.lastVisibleChunkMs = nowMs;
            }
            turn.hasVisibleOutput = true;
            turn.visibleChars += diffLen;
            turn.visibleTokensEst += diffLen / 2.8;
            const check = classifyRateSample({
              outputTokens: turn.visibleTokensEst,
              streamingSec: turn.streamingSec,
              hasToolCall: turn.sawTool,
              historyRates: bucket.historyRates,
            });
            if (check.valid) {
              turn.liveTps = check.tps;
              turn.liveQuality = check.quality;
            }
          } else {
            recordVisibleDelta(bucket, turn, effectiveDelta, nowMs, 0);
          }
        }
      } else if (bucket.currentTurn && !bucket.currentTurn.finalized && bucket.currentTurn.mode === 'dom-observer') {
        finalizeTurn(bucket, nowMs, null, '');
      }

      return getSessionMetrics(sessionId);
    }

    /**
     * 更新来自 agentSession.subscribeStatus 的官方会话元信息（providerSessionId / conversationName / status）
     */
    function updateSessionMeta(sessionId, meta = {}, nowMs = Date.now()) {
      const bucket = ensureBucket(sessionId, nowMs);
      if (!bucket || !meta || typeof meta !== 'object') return null;
      const nextAgent = typeof meta.agent === 'string' && meta.agent ? meta.agent : bucket.agent;
      const nextModel = typeof meta.model === 'string' && meta.model ? meta.model : bucket.model;
      const nextProvKey = normalizeProviderKey(meta.provider || nextAgent, nextModel);
      if (bucket.providerKey && nextProvKey && bucket.providerKey !== nextProvKey) {
        // 引擎/提供商切换时立即清空旧引擎速率、首字、上下文与 KV 缓存，彻底杜绝跨引擎串台
        resetBucketRuntimeState(bucket);
      }
      if (nextProvKey) bucket.providerKey = nextProvKey;
      const pId = extractProviderSessionId(meta.providerSession || meta.providerSessionId, { allowBare: true });
      if (pId) switchProviderSessionIfChanged(bucket, pId, { explicit: true });
      if (typeof meta.conversationName === 'string' && meta.conversationName.trim()) {
        bucket.conversationName = meta.conversationName.trim().slice(0, 120);
      }
      if (typeof meta.agent === 'string' && meta.agent) bucket.agent = meta.agent;
      if (typeof meta.model === 'string' && meta.model) bucket.model = meta.model;
      const prevStatus = bucket.status;
      const prevStatusAtMs = bucket.statusStartedAtMs;
      const statusAtMs = nonNeg(typeof meta.statusStartedAt === 'number' ? meta.statusStartedAt : Date.parse(meta.statusStartedAt));
      if (typeof meta.status === 'string') bucket.status = meta.status;
      if (typeof meta.status === 'string' || meta.statusStartedAt !== undefined) bucket.statusStartedAtMs = statusAtMs;
      const turn = bucket.currentTurn;
      // 全量状态广播可能仍携带新轮开始前的 idle，不能据此封口新轮。
      const staleIdle = statusAtMs > 0 && (
        (turn?.hostStartedAtMs > 0 && statusAtMs < turn.hostStartedAtMs) ||
        (meta.working !== false && prevStatus === 'idle' && statusAtMs === prevStatusAtMs)
      );
      // 官方会话状态独立于正文/usage 流；缺失完成帧时仍可确定结单，不伪造精确 usage。
      if (meta.working === false || (meta.status === 'idle' && !staleIdle)) {
        finalizeTurn(bucket, nowMs, null, bucket.currentTurn?.turnId || '');
      }
      return bucket;
    }

    /**
     * 读取指定 sessionId 的隔离遥测视图（绝不读取或混入其他会话的数据）
     */
    function getSessionMetrics(sessionId) {
      const key = String(sessionId || '').trim();
      const bucket = key ? sessions.get(key) : null;
      if (!bucket) {
        return {
          sessionId: key,
          providerSessionId: '',
          provider: '',
          model: '',
          conversationName: '',
          protocolConnected: false,
          active: false,
          tps: null,
          ttftRawSec: null,
          ttftVisibleSec: null,
          ttftSec: null,
          source: 'idle',
          quality: 'idle',
          exactTokens: false,
          liveKv: null,
          contextUsed: null,
          contextMax: null,
        };
      }

      const turn = bucket.currentTurn && !bucket.currentTurn.finalized ? bucket.currentTurn : null;
      const last = bucket.lastCompleted;

      const active = Boolean(turn);
      const tps = (turn && Number.isFinite(turn.liveTps) ? turn.liveTps : null) ?? (Number.isFinite(last?.tps) ? last.tps : null);
      const ttftRawSec =
        (turn && Number.isFinite(turn.ttftRawSec) ? turn.ttftRawSec : null) ??
        (Number.isFinite(last?.ttftRawSec) ? last.ttftRawSec : null);
      const ttftVisibleSec =
        (turn && Number.isFinite(turn.ttftVisibleSec) ? turn.ttftVisibleSec : null) ??
        (Number.isFinite(last?.ttftVisibleSec) ? last.ttftVisibleSec : null);
      const ttftSec = ttftVisibleSec ?? ttftRawSec;

      let source = 'idle';
      if (turn && (turn.liveTps !== null || turn.ttftRawSec !== null || turn.ttftVisibleSec !== null)) {
        source = turn.mode === 'protocol' ? 'protocol' : 'dom-observer';
      } else if (last) {
        source = last.source || 'idle';
      }

      const liveKv =
        bucket.liveKv.turns > 0 && Number.isFinite(bucket.liveKv.cumHitPct)
          ? {
              turns: bucket.liveKv.turns,
              cumHitPct: bucket.liveKv.cumHitPct,
              lastHitPct: bucket.liveKv.lastHitPct,
              inputTokens: bucket.liveKv.sumInput,
              cacheReadTokens: bucket.liveKv.sumCacheRead,
              cacheCreationTokens: bucket.liveKv.sumCacheCreation,
            }
          : null;

      return {
        sessionId: bucket.sessionId,
        providerSessionId: bucket.providerSessionId,
        provider: bucket.providerKey || '',
        model: bucket.model || '',
        conversationName: bucket.conversationName,
        protocolConnected: bucket.protocolConnected,
        active,
        tps,
        ttftRawSec,
        ttftVisibleSec,
        ttftSec,
        source,
        quality: turn ? turn.liveQuality : last?.quality || 'idle',
        exactTokens: Boolean(last?.exactTokens && !turn),
        liveKv,
        contextUsed: bucket.liveContext?.usedTokens > 0 ? bucket.liveContext.usedTokens : null,
        contextMax: bucket.liveContext?.maxTokens > 0 ? bucket.liveContext.maxTokens : null,
      };
    }

    /** 本轮是否正由协议流计量：此时 DOM 观察结果会被忽略，调用方可以省掉整段正文测量 */
    function isProtocolTracking(sessionId) {
      const turn = sessions.get(String(sessionId || '').trim())?.currentTurn;
      return Boolean(turn && !turn.finalized && turn.mode === 'protocol');
    }

    /** DOM 兜底计量已经进入连续计时：此后降低采样频率不影响速率；首段正文与停顿后的第一段不计时长，必须及时采样 */
    function isDomStreaming(sessionId, nowMs = Date.now()) {
      const turn = sessions.get(String(sessionId || '').trim())?.currentTurn;
      return Boolean(
        turn && !turn.finalized && turn.mode === 'dom-observer' && turn.activeVisibleStartMs && !turn.isPaused &&
          nowMs - turn.lastVisibleChunkMs <= pauseGapMs
      );
    }

    /** 仅刷新最近使用时间，防止当前会话在长时间无变化时被淘汰 */
    function touch(sessionId, nowMs = Date.now()) {
      const bucket = sessions.get(String(sessionId || '').trim());
      if (bucket) bucket.lastTouchedMs = nowMs;
    }

    function resetMetrics(sessionId) {
      if (!sessionId) return;
      const bucket = sessions.get(String(sessionId).trim());
      if (!bucket) return;
      bucket.currentTurn = null;
      bucket.lastCompleted = null;
      bucket.historyRates = [];
      bucket.pendingUserSubmitMs = 0;
      bucket.closedTurnIds.clear();
      bucket.usageAppliedTurnIds.clear();
      bucket.closedTurnSnapshots.clear();
      bucket.liveKv = createEmptyLiveKv();
      bucket.liveContext = null;
    }

    function resetSession(sessionId) {
      if (!sessionId) return;
      sessions.delete(String(sessionId).trim());
    }

    function clearAll() {
      sessions.clear();
    }

    return {
      ingestProtocolEvent,
      ingestDomMutation,
      notifyUserSubmit,
      updateSessionMeta,
      getSessionMetrics,
      isProtocolTracking,
      isDomStreaming,
      touch,
      resetMetrics,
      resetSession,
      clearAll,
      size: () => sessions.size,
    };
  }

  return {
    normalizeProviderKey,
    buildScopedSessionKey,
    extractProviderSessionId,
    estimateTokensFromText,
    classifyRateSample,
    extractVisibleTextFromMessageBody,
    extractProtocolUsage,
    formatStreamSourceLabel,
    createSessionStreamTracker,
  };
});
