// ============================================================================
// Orca Obsidian Prism — 前端遥测视图模型与会话作用域状态机（Node / 浏览器共用，纯函数零 DOM 依赖）
// 职责：
//   1. 按 conversationKey（环境 + 会话身份）与模型维度隔离展示作用域：切会话 / 切模型 / 切工作区时
//      立即作废上一作用域的吞吐速率、首字延迟、缓存与上下文展示，彻底杜绝跨会话数字串台；
//   2. 严格校验后端扩展的每会话字段（tps / ttft / context / cache 分项 / sessionMatched / quotaSource），
//      身份不符或字段非法（null / NaN / 负数）一律拒收并平滑降级；
//   3. 底栏 4 胶囊（配额 / 速率 / 缓存 / 上下文环）与浮层的分态展示模型：
//      加载中 / 同步中 / 待首轮 / 首轮进行中 / 远端未收录 / 本机待写入 / 已匹配；
//   4. Gemini / Claude（AGY 渠道）/ Codex / DS / Hapi / CC Pro（官方订阅）全渠道标签描述、空态与未配置提示；
//   5. Claude 200k / 1M 上下文刻度推断与自动压缩阈值刻线。
// ============================================================================
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === 'object') {
    root.__orcaPrismTelemetryView = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';
  const { tr, later } = globalThis.__orcaPrismI18n;

  // 切换会话后的「同步中」宽限期：新会话数据尚未到达时优先展示同步态，而不是武断的「—」
  const DEFAULT_SETTLE_MS = 1600;
  // 发起云端会话同步后，在该时间窗内若云端快照尚未刷新则视为「同步中」
  const CLOUD_SYNC_PENDING_MS = 20_000;
  // 后端扩展身份标识的最短有效长度（拒绝 local / cloud 等弱标识撞车）
  const MIN_IDENT_LEN = 6;

  const CC_PRO_POOL_ID = 'cc-pro';
  const LEGACY_CC_PRO_POOL_ID = 'magpie:claude';

  // ---------------------------------------------------------------------------
  // 基础数值工具：一切非有限数 / 空串 / 负值统一降级为 null，绝不输出 NaN
  // ---------------------------------------------------------------------------
  function toFiniteNumber(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value === 'string' && value.trim() !== '') {
      const n = Number(value.trim());
      return Number.isFinite(n) ? n : null;
    }
    return null;
  }

  function positiveOrNull(value) {
    const n = toFiniteNumber(value);
    return n !== null && n > 0 ? n : null;
  }

  function nonNegativeOrNull(value) {
    const n = toFiniteNumber(value);
    return n !== null && n >= 0 ? n : null;
  }

  function round1(value) {
    return Math.round(value * 10) / 10;
  }

  function pctOrNull(value) {
    const n = toFiniteNumber(value);
    if (n === null) return null;
    return round1(Math.min(100, Math.max(0, n)));
  }

  function cleanString(value, maxLen = 120) {
    return typeof value === 'string' && value.trim() ? value.trim().slice(0, maxLen) : '';
  }

  function firstDefined(...values) {
    for (const v of values) {
      if (v !== undefined && v !== null) return v;
    }
    return null;
  }

  /**
   * 紧凑格式化 token 数量（512000 -> 512k，68400 -> 68.4k，1000000 -> 1M）
   */
  function formatTokenCount(value) {
    const n = toFiniteNumber(value);
    if (n === null || n <= 0) return '0';
    if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(2)}M`;
    if (n >= 100_000) return `${Math.round(n / 1_000)}k`;
    if (n >= 1_000) return `${+(n / 1_000).toFixed(1)}k`;
    return String(Math.round(n));
  }

  function formatPct1(value) {
    const n = pctOrNull(value);
    return n === null ? null : `${n.toFixed(1)}%`;
  }

  // ---------------------------------------------------------------------------
  // 1. 会话作用域键与作用域状态机
  // ---------------------------------------------------------------------------

  /**
   * 生成稳定的会话作用域键（与协议订阅键 `${envId || 'local'}:${sessionId}` 同构）
   * - 有 Orca sessionId：`local:<sessionId>` / `<envId>:<sessionId>`
   * - 仅有 tabId：`<env>:tab:<tabId>`
   * - 均缺失：`<env>:wt:<worktree>|<model>`（无身份时模型也参与隔离，防止同目录不同模型串台）
   */
  function buildConversationKey({ sessionId = '', tabId = '', envId = '', worktreePath = '', modelRaw = '' } = {}) {
    const env = cleanString(String(envId || ''), 160) || 'local';
    const sid = cleanString(String(sessionId || ''), 200);
    if (sid) return `${env}:${sid}`;
    const tab = cleanString(String(tabId || ''), 200);
    if (tab) return `${env}:tab:${tab}`;
    const wt = cleanString(String(worktreePath || ''), 260);
    const model = cleanString(String(modelRaw || ''), 120);
    if (wt || model) return `${env}:wt:${wt || '-'}|${model || '-'}`;
    return '';
  }

  /**
   * 规范化模型作用域（剔除推理强度后缀，仅保留模型本体），用于检测同一会话内的切模型
   */
  function normalizeModelScope(modelLabel) {
    return String(modelLabel || '')
      .trim()
      .toLowerCase()
      .replace(/\s*[·•]\s*(?:adaptive|自适应|low|低|medium|中|high|高|xhigh|max|极高|minimal|最低)\s*$/i, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * 流式指标指纹：用于识别「切模型后仍残留的上一模型末轮速率」
   */
  function metricsFingerprint(metrics) {
    if (!metrics || typeof metrics !== 'object') return '';
    const tps = toFiniteNumber(metrics.tps);
    const raw = toFiniteNumber(metrics.ttftRawSec);
    const vis = toFiniteNumber(metrics.ttftVisibleSec);
    if (tps === null && raw === null && vis === null) return '';
    return `${tps ?? '-'}|${raw ?? '-'}|${vis ?? '-'}`;
  }

  /**
   * 创建会话作用域状态机：
   * - observe() 幂等：同一作用域重复调用只在首次切换时返回 changed=true；
   * - 切会话：作用域代际 +1，进入宽限期（同步中），新会话自身的历史数据视为合法；
   * - 同会话切模型：记录切换瞬间的速率指纹，指纹未变化（即上一模型的末轮残留）前一律压制速率展示。
   */
  function createConversationScope({ settleMs = DEFAULT_SETTLE_MS } = {}) {
    const state = {
      baseKey: '',
      modelKey: '',
      generation: 0,
      switchedAt: 0,
      carryFingerprint: '',
      lastSessionChanged: false,
      lastModelChanged: false,
    };

    function observe({ baseKey = '', modelKey = '', fingerprint = '', nowMs = Date.now() } = {}) {
      const nextBase = String(baseKey || '');
      const nextModel = String(modelKey || '');
      const isFirst = state.generation === 0;
      const sessionChanged = !isFirst && nextBase !== state.baseKey;
      const modelChanged = !isFirst && !sessionChanged && nextModel !== state.modelKey;
      const changed = isFirst || sessionChanged || modelChanged;

      if (changed) {
        state.generation += 1;
        state.baseKey = nextBase;
        state.modelKey = nextModel;
        state.lastSessionChanged = sessionChanged;
        state.lastModelChanged = modelChanged;
        if (isFirst) {
          // 首次挂载不进入宽限期，避免注入瞬间闪烁「同步中」
          state.switchedAt = 0;
          state.carryFingerprint = '';
        } else {
          state.switchedAt = nowMs;
          state.carryFingerprint = modelChanged ? String(fingerprint || '') : '';
        }
      } else if (state.carryFingerprint && String(fingerprint || '') !== state.carryFingerprint) {
        // 新模型产生了新的速率样本，解除残留压制
        state.carryFingerprint = '';
      }

      const sinceSwitchMs = state.switchedAt > 0 ? Math.max(0, nowMs - state.switchedAt) : Infinity;
      return {
        conversationKey: nextBase,
        scopeKey: `${nextBase}#${nextModel}`,
        changed,
        sessionChanged: changed ? state.lastSessionChanged : false,
        modelChanged: changed ? state.lastModelChanged : false,
        generation: state.generation,
        sinceSwitchMs,
        settling: sinceSwitchMs < settleMs,
        suppressCarryover: Boolean(state.carryFingerprint) && String(fingerprint || '') === state.carryFingerprint,
      };
    }

    function reset() {
      state.baseKey = '';
      state.modelKey = '';
      state.generation = 0;
      state.switchedAt = 0;
      state.carryFingerprint = '';
      state.lastSessionChanged = false;
      state.lastModelChanged = false;
    }

    return {
      observe,
      reset,
      current: () => ({ baseKey: state.baseKey, modelKey: state.modelKey, generation: state.generation }),
    };
  }

  // ---------------------------------------------------------------------------
  // 2. 后端扩展的每会话字段：严格身份校验 + 字段规范化
  // ---------------------------------------------------------------------------
  function identVariants(raw) {
    const s = String(raw || '').trim().toLowerCase();
    if (!s) return [];
    const out = new Set([s]);
    const stripped = s.replace(/^(?:agy|antigravity|codex|claude|local|cloud):/i, '');
    if (stripped) out.add(stripped);
    return [...out].filter((v) => v.length >= MIN_IDENT_LEN);
  }

  function resolveTtftSec(entry) {
    const sec = positiveOrNull(entry.ttftSec);
    if (sec !== null) return sec;
    const ms = positiveOrNull(entry.ttftMs);
    if (ms !== null) return ms / 1000;
    const generic = positiveOrNull(entry.ttft);
    if (generic === null) return null;
    // 约定 ttft 为秒；若数值明显为毫秒（>600，即超过 10 分钟）则按毫秒换算
    return generic > 600 ? generic / 1000 : generic;
  }

  /**
   * 规范化单条后端每会话扩展（任何字段缺失 / null / NaN 均降级为 null）
   */
  function normalizeSessionExtension(entry, mapKey = '') {
    if (!entry || typeof entry !== 'object') return null;
    const sessionMatchedRaw = entry.sessionMatched;
    return {
      key: cleanString(String(mapKey || entry.conversationKey || entry.sessionId || entry.providerSessionId || ''), 200),
      tps: positiveOrNull(entry.tps),
      ttftSec: resolveTtftSec(entry),
      contextUsed: nonNegativeOrNull(entry.contextUsed),
      contextMax: positiveOrNull(entry.contextMax),
      cacheHitPct: pctOrNull(firstDefined(entry.cacheHit, entry.cacheHitPct)),
      lastTurnCacheHitPct: pctOrNull(firstDefined(entry.lastTurnCacheHit, entry.lastTurnCacheHitPct)),
      cacheReadTokens: nonNegativeOrNull(entry.cacheReadTokens),
      cacheCreationTokens: nonNegativeOrNull(entry.cacheCreationTokens),
      inputTokens: nonNegativeOrNull(entry.inputTokens),
      turns: nonNegativeOrNull(entry.turns),
      cacheSource: cleanString(entry.cacheSource, 48),
      sessionMatched: typeof sessionMatchedRaw === 'boolean' ? sessionMatchedRaw : null,
      quotaSource: cleanString(entry.quotaSource, 48),
      quotaPoolId: cleanString(entry.quotaPoolId, 64),
      updatedAt: positiveOrNull(entry.updatedAt),
    };
  }

  /**
   * 从遥测载荷中挑选「严格属于当前会话」的后端扩展字段：
   * - 支持 payload.sessionTelemetry（对象映射或数组）与 payload.activeSession 单对象；
   * - 必须至少一个身份标识（映射键 / conversationKey / sessionId / providerSessionId）与当前会话一致；
   * - 双方均携带 providerSessionId 且不一致时硬性拒收（杜绝跨会话串台）；无任何身份标识的条目一律拒收。
   */
  function pickSessionExtension(payload, ident = {}) {
    if (!payload || typeof payload !== 'object') return null;
    const wanted = new Set();
    for (const raw of [ident.conversationKey, ident.sessionId, ident.providerSessionId]) {
      for (const v of identVariants(raw)) wanted.add(v);
    }
    if (!wanted.size) return null;
    const wantProvider = identVariants(ident.providerSessionId);

    const candidates = [];
    const st = payload.sessionTelemetry;
    if (Array.isArray(st)) {
      for (const entry of st) candidates.push(['', entry]);
    } else if (st && typeof st === 'object') {
      for (const [k, v] of Object.entries(st)) candidates.push([k, v]);
    }
    if (payload.activeSession && typeof payload.activeSession === 'object') {
      candidates.push(['', payload.activeSession]);
    }

    for (const [mapKey, entry] of candidates) {
      if (!entry || typeof entry !== 'object') continue;
      const ids = [mapKey, entry.conversationKey, entry.sessionId, entry.providerSessionId].filter(Boolean);
      if (!ids.length) continue;
      const hit = ids.some((id) => identVariants(id).some((v) => wanted.has(v)));
      if (!hit) continue;
      if (wantProvider.length && entry.providerSessionId) {
        const entryProvider = identVariants(entry.providerSessionId);
        if (!entryProvider.some((v) => wantProvider.includes(v))) continue;
      }
      return normalizeSessionExtension(entry, mapKey);
    }
    return null;
  }

  // ---------------------------------------------------------------------------
  // 3. 渠道描述（6 标签：Gemini / Claude(AGY) / Codex / DS / Hapi / CC Pro）与 CC Pro 额度对象适配
  // ---------------------------------------------------------------------------
  const KNOWN_TAB_LABELS = {
    gemini: 'Gemini',
    claude: 'Claude',
    codex: 'Codex',
    'cc-pro': 'CC Pro',
    'magpie:claude': 'CC Pro',
    'magpie:hapi': 'Hapi',
    'magpie:deepseek': 'DS',
  };

  /**
   * 描述配额池所属渠道：一眼区分 Claude（AGY 渠道共享池）与 CC Pro（Claude 官方订阅）
   */
  function describePoolChannel(pool, poolId = '') {
    const id = String(pool?.id || poolId || '');
    const kind = pool?.kind === 'balance' ? 'balance' : 'window';
    const fallbackLabel = KNOWN_TAB_LABELS[id] || id.replace(/^magpie:/, '') || 'Gemini';
    const tabLabel = cleanString(pool?.tabLabel, 24) || cleanString(pool?.label, 24) || fallbackLabel;
    const label = cleanString(pool?.label, 48) || tabLabel;

    if (id === 'gemini') {
      return { id, kind, tabLabel, family: 'gemini', channel: 'agy', badge: tr('共享额度'), displayName: 'Gemini · AGY', tooltip: tr('Antigravity（AGY 渠道）内置 Gemini 模型共享额度（5h / 周窗口）') };
    }
    if (id === 'claude') {
      return { id, kind, tabLabel, family: 'claude', channel: 'agy', badge: tr('共享额度'), displayName: 'Claude · AGY', tooltip: tr('Antigravity（AGY 渠道）内置 Claude & GPT 共享额度（非 Claude 官方订阅）') };
    }
    if (id === 'codex') {
      return { id, kind, tabLabel, family: 'codex', channel: 'chatgpt', badge: tr('ChatGPT 订阅'), displayName: 'Codex', tooltip: tr('Codex / ChatGPT 订阅 5h 与周窗口额度') };
    }
    if (id === CC_PRO_POOL_ID || id === LEGACY_CC_PRO_POOL_ID) {
      return { id, kind, tabLabel, family: 'claude', channel: 'official', badge: tr('官方订阅'), displayName: 'Claude Code Pro', tooltip: tr('Claude 官方订阅（Claude Code）5h 与周窗口额度') };
    }
    if (kind === 'balance') {
      return { id, kind, tabLabel, family: 'api', channel: 'api', badge: tr('API 余额'), displayName: label, tooltip: tr('{0} · Magpie API 按量余额与 7 日实扣', label) };
    }
    return { id, kind, tabLabel, family: 'other', channel: 'magpie', badge: tr('Magpie 订阅'), displayName: label, tooltip: tr('{0} · Magpie 订阅窗口额度', label) };
  }

  function isValidIsoString(value) {
    if (typeof value !== 'string' || !value.trim()) return false;
    const ts = Date.parse(value);
    return Number.isFinite(ts) && new Date(ts).getUTCFullYear() > 1971;
  }

  /**
   * 规范化 CC Pro 单个额度窗口：兼容 remainingPct / remaining_pct / utilization（已用百分比）等写法
   */
  function normalizeQuotaWindow(win) {
    if (!win || typeof win !== 'object') return null;
    let remaining = toFiniteNumber(firstDefined(win.remainingPct, win.remaining_pct, win.remaining));
    if (remaining === null) {
      const used = toFiniteNumber(firstDefined(win.usedPct, win.used_pct, win.utilization));
      if (used !== null) remaining = 100 - used;
    }
    if (remaining === null) return null;
    const remainingPct = round1(Math.min(100, Math.max(0, remaining)));
    const resetRaw = firstDefined(win.resetAt, win.resets_at, win.reset_at);
    return {
      remainingPct,
      usedPct: round1(100 - remainingPct),
      resetAt: isValidIsoString(resetRaw) ? resetRaw : null,
      resetText: cleanString(win.resetText, 32),
    };
  }

  /**
   * 将后端 ccPro 额度对象并入 cc-pro（CC Pro 官方订阅）池：
   * - 已有可用的 cc-pro 池时以其为准，绝不覆盖；
   * - 缺失 / 不可用 / 延迟读取时以 ccPro 实测窗口补齐，并清理空/旧 magpie:claude 避免串台；
   * - ccPro 无有效窗口且无既有池时生成带诊断状态的占位池，保证 Claude Code 会话展示 CC Pro 空态而非误串 AGY Claude。
   */
  function applyCcProPool(pools, ccPro) {
    const base = pools && typeof pools === 'object' ? pools : {};
    if (!ccPro || typeof ccPro !== 'object' || Array.isArray(ccPro)) return base;
    // 后端明确声明未开通 CC Pro 时不生成占位池，避免多余的空标签
    if (ccPro.configured === false) return base;
    const existing = base[CC_PRO_POOL_ID] && typeof base[CC_PRO_POOL_ID] === 'object' ? base[CC_PRO_POOL_ID] : null;
    if (existing && existing.available && !existing.readDeferred) return base;

    const legacy = base[LEGACY_CC_PRO_POOL_ID] && typeof base[LEGACY_CC_PRO_POOL_ID] === 'object' ? base[LEGACY_CC_PRO_POOL_ID] : null;
    const h5 = normalizeQuotaWindow(firstDefined(ccPro.h5, ccPro.fiveHour, ccPro.five_hour));
    const weekly = normalizeQuotaWindow(firstDefined(ccPro.weekly, ccPro.sevenDay, ccPro.seven_day));
    const hasWindows = Boolean(h5 || weekly);
    if (!hasWindows && existing) return base;

    const available = hasWindows && ccPro.available !== false;
    const statusRaw = cleanString(firstDefined(ccPro.ccProStatus, ccPro.status), 32).toLowerCase();
    const errRaw = cleanString(firstDefined(ccPro.ccProError, ccPro.error), 120);
    const next = {
      ...(existing || {}),
      id: CC_PRO_POOL_ID,
      magpieId: null,
      kind: 'window',
      label: cleanString(existing?.label, 48) || cleanString(ccPro.label, 48) || 'Claude Code',
      tabLabel: cleanString(existing?.tabLabel, 24) || cleanString(ccPro.tabLabel, 24) || 'CC Pro',
      provider: cleanString(existing?.provider, 64) || cleanString(ccPro.provider, 64) || 'Claude Code · Official',
      available,
      h5: hasWindows ? h5 : null,
      weekly: hasWindows ? weekly : null,
      plan: cleanString(ccPro.plan, 32) || existing?.plan || null,
      readDeferred: hasWindows ? false : Boolean(ccPro.readDeferred),
      quotaSource: cleanString(ccPro.source, 32) || 'cc-pro',
      readAt: isValidIsoString(ccPro.fetchedAt) ? ccPro.fetchedAt : existing?.readAt || null,
      ccProStatus: available ? 'ok' : statusRaw || (errRaw ? 'error' : existing?.ccProStatus || 'none'),
      ccProError: available ? null : errRaw || existing?.ccProError || null,
      quotaError: errRaw,
      placeholder: !hasWindows,
      models: Array.isArray(existing?.models) ? existing.models : [],
      matchTokens: Array.isArray(existing?.matchTokens) ? existing.matchTokens : [],
    };
    const out = { ...base, [CC_PRO_POOL_ID]: next };
    if (legacy && (!legacy.available || legacy.readDeferred || available)) {
      delete out[LEGACY_CC_PRO_POOL_ID];
    }
    return out;
  }

  const QUOTA_SOURCE_ALIASES = {
    'cc-pro': CC_PRO_POOL_ID,
    ccpro: CC_PRO_POOL_ID,
    'claude-official': CC_PRO_POOL_ID,
    'claude-code': CC_PRO_POOL_ID,
    official: CC_PRO_POOL_ID,
    'agy-claude': 'claude',
    'antigravity-claude': 'claude',
    'agy-gemini': 'gemini',
    'antigravity-gemini': 'gemini',
    codex: 'codex',
    chatgpt: 'codex',
    hapi: 'magpie:hapi',
    deepseek: 'magpie:deepseek',
  };

  /**
   * 后端会话级配额归属覆写：quotaPoolId / quotaSource 命中且该池真实存在时优先，否则沿用前端模型路由
   */
  function resolveQuotaPoolOverride(ext, pools) {
    if (!ext || !pools || typeof pools !== 'object') return '';
    const direct = cleanString(ext.quotaPoolId, 64);
    if (direct && pools[direct]) return direct;
    const src = cleanString(ext.quotaSource, 48).toLowerCase();
    if (!src) return '';
    if (pools[src]) return src;
    const alias = QUOTA_SOURCE_ALIASES[src];
    if (alias && pools[alias]) return alias;
    if (alias === CC_PRO_POOL_ID && pools[LEGACY_CC_PRO_POOL_ID]) return LEGACY_CC_PRO_POOL_ID;
    if (pools[`magpie:${src}`]) return `magpie:${src}`;
    return '';
  }

  // ---------------------------------------------------------------------------
  // 4. 会话阶段分类（加载 / 同步 / 待首轮 / 首轮进行中 / 远端未收录 / 本机待写入 / 已匹配）
  // ---------------------------------------------------------------------------
  const PHASE_META = {
    matched: { short: '', label: later('已匹配本会话'), hint: '', tone: 'ok' },
    switching: { short: later('同步中'), label: later('切换会话 · 同步中…'), hint: later('正在载入当前会话的统计数据'), tone: 'pending' },
    blank: { short: later('待首轮'), label: later('新会话 · 暂未产生首轮统计'), hint: later('发送首条消息并完成回复后自动统计'), tone: 'idle' },
    working: { short: later('统计中'), label: later('回复生成中 · 本轮结束后统计'), hint: later('本轮回复结束后自动刷新缓存命中与上下文统计'), tone: 'pending' },
    'remote-syncing': { short: later('同步中'), label: later('远端会话 · 云端同步中…'), hint: later('已请求云端同步本会话统计，完成后自动显示'), tone: 'pending' },
    'remote-unmatched': { short: later('未收录'), label: later('远端会话 · 云端暂未收录'), hint: later('云端会话目录尚未包含本会话，守护进程同步后自动显示'), tone: 'muted' },
    'local-pending': { short: later('待同步'), label: later('本机记录 · 等待写入'), hint: later('本机会话记录写入并被守护进程扫描后自动匹配'), tone: 'muted' },
    detached: { short: '—', label: later('未识别当前会话'), hint: later('未读取到会话身份，切换到具体会话后自动显示'), tone: 'muted' },
  };

  function classifySessionPhase({
    hasIdentity = true,
    sessionKv = null,
    isWorking = false,
    isRemote = false,
    settling = false,
    cloudSyncPending = false,
  } = {}) {
    let phase;
    if (sessionKv?.matched) phase = 'matched';
    else if (!hasIdentity && !isWorking) phase = 'detached';
    else if (isWorking) phase = 'working';
    else if (sessionKv?.isBlank) phase = 'blank';
    else if (isRemote) phase = cloudSyncPending ? 'remote-syncing' : 'remote-unmatched';
    else phase = 'local-pending';

    if (settling && phase !== 'matched' && phase !== 'working') phase = 'switching';
    const meta = PHASE_META[phase] || PHASE_META.detached;
    return { phase, short: tr(meta.short), label: tr(meta.label), hint: tr(meta.hint), tone: meta.tone };
  }

  /**
   * 判定云端会话同步是否仍在进行中（已发起请求且云端快照尚未刷新）
   */
  function isCloudSyncPending({ lastRequestAt = 0, cloudUpdatedAt = 0, nowMs = Date.now(), windowMs = CLOUD_SYNC_PENDING_MS } = {}) {
    const req = Number(lastRequestAt) || 0;
    if (req <= 0 || nowMs - req > windowMs) return false;
    return (Number(cloudUpdatedAt) || 0) < req;
  }

  // ---------------------------------------------------------------------------
  // 5. 吞吐速率：仅采用当前会话作用域的实测数据，全局云端均值只作为明确标注的参考
  // ---------------------------------------------------------------------------
  function resolveSessionSpeed({ streamMeta = null, ext = null, suppressCarryover = false, isWorking = false, formatSourceLabel = null } = {}) {
    const meta = streamMeta && typeof streamMeta === 'object' ? streamMeta : null;
    const active = Boolean(meta?.active);
    let tps = suppressCarryover && !active ? null : positiveOrNull(meta?.tps);
    let ttftRawSec = suppressCarryover && !active ? null : positiveOrNull(meta?.ttftRawSec);
    let ttftVisibleSec = suppressCarryover && !active ? null : positiveOrNull(meta?.ttftVisibleSec);
    let source = tps !== null || ttftRawSec !== null || ttftVisibleSec !== null ? meta?.source || 'dom-observer' : 'idle';

    if (source === 'idle' && ext && !suppressCarryover) {
      const extTps = positiveOrNull(ext.tps);
      const extTtft = positiveOrNull(ext.ttftSec);
      if (extTps !== null || extTtft !== null) {
        tps = extTps;
        ttftRawSec = null;
        ttftVisibleSec = extTtft;
        source = 'daemon';
      }
    }

    const ttftSec = ttftVisibleSec ?? ttftRawSec;
    const working = Boolean(isWorking || active);
    let state = 'idle';
    if (active && tps !== null) state = 'live';
    else if (working) state = 'waiting';
    else if (tps !== null) state = 'last';

    let sourceLabel = tr('待机');
    if (source === 'daemon') sourceLabel = tr('守护进程 · 本会话');
    else if (source !== 'idle') {
      sourceLabel = typeof formatSourceLabel === 'function'
        ? formatSourceLabel(meta)
        : source === 'protocol'
        ? tr('协议直采')
        : tr('实时观测 (估算)');
    } else if (working) sourceLabel = tr('等待首字');

    return {
      tps,
      ttftSec: ttftSec ?? null,
      ttftRawSec,
      ttftVisibleSec,
      source,
      sourceLabel,
      state,
      isLive: state === 'live',
      suppressed: Boolean(suppressCarryover),
    };
  }

  function buildSpeedView(speed, { cloudAvgTps = null, cloudAvgTtftSec = null } = {}) {
    const sp = speed || { tps: null, state: 'idle', source: 'idle', sourceLabel: tr('待机') };
    const tpsText = positiveOrNull(sp.tps) !== null ? `${sp.tps.toFixed(1)} tok/s` : null;
    const chip =
      sp.state === 'waiting'
        ? { state: 'waiting', value: null, text: tr('生成中') }
        : tpsText
        ? { state: sp.state === 'live' ? 'live' : 'last', value: sp.tps.toFixed(1), text: tpsText }
        : { state: 'idle', value: null, text: tr('待机') };

    const titleParts = [];
    if (chip.state === 'live') titleParts.push(tr('本会话实时速率 {0}', tpsText));
    else if (chip.state === 'last') titleParts.push(tr('本会话最近一轮 {0}', tpsText));
    else if (chip.state === 'waiting') titleParts.push(tr('本会话生成中，等待首字统计'));
    else titleParts.push(sp.suppressed ? tr('已切换模型，等待新模型首轮统计') : tr('本会话暂无吞吐统计'));
    titleParts.push(tr('点击查看吞吐速率与首字延迟'));

    const cloudTps = positiveOrNull(cloudAvgTps);
    const cloudTtft = positiveOrNull(cloudAvgTtftSec);
    let cloudNote = '';
    if (cloudTps !== null || cloudTtft !== null) {
      const parts = [];
      if (cloudTps !== null) parts.push(`${cloudTps.toFixed(1)} tok/s`);
      if (cloudTtft !== null) parts.push(tr('首字 {0}s', cloudTtft.toFixed(2)));
      cloudNote = tr('今日全渠道均值 {0}（非本会话，仅供参考）', parts.join(' · '));
    }

    return {
      chip: { ...chip, title: titleParts.join(tr(' ｜ ')) },
      tpsText: tpsText || (chip.state === 'waiting' ? tr('生成中') : tr('待机')),
      badge: chip.state === 'live' ? tr('实时') : chip.state === 'last' ? tr('本会话') : chip.state === 'waiting' ? tr('生成中') : tr('待机'),
      badgeTone: chip.state === 'live' ? 'live' : chip.state === 'last' ? 'ok' : chip.state === 'waiting' ? 'pending' : 'idle',
      cloudNote,
    };
  }

  // ---------------------------------------------------------------------------
  // 6. 缓存命中：本会话累计 / 末轮 / 读取与写入分项 + 分态引导
  // ---------------------------------------------------------------------------
  function pickBreakdownFields(src) {
    if (!src || typeof src !== 'object') return null;
    const read = nonNegativeOrNull(firstDefined(src.cacheReadTokens, src.cache_read));
    const creation = nonNegativeOrNull(firstDefined(src.cacheCreationTokens, src.cache_creation));
    const input = nonNegativeOrNull(firstDefined(src.inputTokens, src.input));
    if (read === null && creation === null) return null;
    return { read, creation, input };
  }

  /**
   * 解析缓存读取 / 写入分项：后端每会话扩展 > 实时协议流 liveKv > 已匹配会话目录条目 > 已匹配 KV 结果；均缺失时返回 null（平滑降级）
   */
  function resolveCacheBreakdown({ ext = null, liveKv = null, matchedEntry = null, matchedKv = null, family = '' } = {}) {
    const candidates = [
      ['daemon', pickBreakdownFields(ext)],
      ['protocol', Number(liveKv?.turns) > 0 ? pickBreakdownFields(liveKv) : null],
      ['catalog', pickBreakdownFields(matchedEntry)],
      ['matched', pickBreakdownFields(matchedKv)],
    ];
    for (const [origin, fields] of candidates) {
      if (!fields) continue;
      const { read, creation, input } = fields;
      const showCreation = creation !== null && (creation > 0 || family === 'claude');
      if (read === null && !showCreation) continue;
      return {
        origin,
        readTokens: read,
        creationTokens: showCreation ? creation : null,
        inputTokens: input,
        readText: read === null ? null : `${formatTokenCount(read)} tok`,
        creationText: showCreation ? `${formatTokenCount(creation)} tok` : null,
      };
    }
    return null;
  }

  function lookupCatalogEntry(catalog, matchedId) {
    const id = String(matchedId || '').trim();
    if (!id || !catalog || typeof catalog !== 'object') return null;
    for (const list of [catalog.local, catalog.cloud]) {
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        if (item && (item.id === id || item.rawId === id)) return item;
      }
    }
    return null;
  }

  const DAEMON_CACHE_SOURCE_LABELS = {
    'local-claude': later('本机 Claude'),
    'local-agy': later('本机 AGY'),
    'local-codex': later('本机 Codex'),
    'cloud-session': later('云端会话'),
    cloud: later('云端会话'),
    transcript: later('本机记录'),
    protocol: later('协议直采'),
  };

  /**
   * 合并后端每会话缓存扩展：前端匹配器未命中、后端明确未否认匹配且给出有效命中率时采纳
   */
  function mergeExtensionIntoSessionKv(sessionKv, ext, scope = 'local') {
    const kv = sessionKv && typeof sessionKv === 'object' ? sessionKv : { matched: false, isBlank: false };
    if (kv.matched || kv.isBlank || !ext || ext.sessionMatched === false) return kv;
    if (ext.cacheHitPct === null || ext.cacheHitPct === undefined) return kv;
    const out = {
      matched: true,
      isBlank: false,
      cacheHitPct: ext.cacheHitPct,
      lastHitPct: ext.lastTurnCacheHitPct ?? null,
      turns: Number(ext.turns) || 0,
      matchedId: ext.key || null,
      matchMethod: 'daemon-session',
      scope,
      source: 'daemon-session',
      daemonSource: ext.cacheSource || '',
      sourceLabel: tr('本会话'),
    };
    if (ext.inputTokens !== null && ext.inputTokens !== undefined) out.inputTokens = ext.inputTokens;
    if (ext.cacheReadTokens !== null && ext.cacheReadTokens !== undefined) out.cacheReadTokens = ext.cacheReadTokens;
    if (ext.cacheCreationTokens !== null && ext.cacheCreationTokens !== undefined) out.cacheCreationTokens = ext.cacheCreationTokens;
    return out;
  }

  function formatDaemonCacheSource(kv) {
    const turns = Number(kv?.turns) || 0;
    const suffix = turns > 0 ? tr(' · {0} 轮', turns) : '';
    const base = tr(DAEMON_CACHE_SOURCE_LABELS[String(kv?.daemonSource || '').toLowerCase()] || later('守护进程直采'));
    return `${base}${suffix}`;
  }

  /**
   * 生成缓存命中胶囊 / 试管行 / 迷你小卡的完整展示模型
   */
  function buildCacheView({ sessionKv = null, kvDisplay = null, phase = null, breakdown = null, matchedSourceLabel = '' } = {}) {
    const kv = sessionKv || {};
    const ph = phase || classifySessionPhase({ sessionKv: kv });
    const matched = Boolean(kv.matched) && Number.isFinite(kv.cacheHitPct);
    const cum = matched ? formatPct1(kv.cacheHitPct) : null;
    const last = matched && Number.isFinite(kv.lastHitPct) ? formatPct1(kv.lastHitPct) : null;

    const sourceText = matched
      ? kv.source === 'daemon-session'
        ? formatDaemonCacheSource(kv)
        : matchedSourceLabel || tr('本会话')
      : ph.label;

    const chip = matched
      ? { state: 'value', text: tr('缓存 {0}', cum), value: cum, title: tr('本会话缓存命中 {0}{1}（{2}）｜ 点击查看详情', cum, last ? tr(' · 末轮 {0}', last) : '', sourceText) }
      : {
          state: ph.phase === 'switching' || ph.phase === 'remote-syncing' || ph.phase === 'working' ? 'pending' : 'empty',
          text: tr('缓存 {0}', ph.short || '—'),
          short: ph.short || '—',
          value: null,
          title: tr('{0}{1} ｜ 点击查看详情', ph.label, ph.hint ? tr(' ｜ ') + ph.hint : ''),
        };

    let vialKey = kvDisplay?.label || tr('缓存命中');
    let vialValue = kvDisplay?.valueText || '—';
    if (matched) {
      vialKey = tr('缓存命中 (本会话)');
      vialValue = last ? tr('{0} · 末轮 {1}', cum, last) : cum;
    } else if (kvDisplay?.source !== 'global-7d') {
      // 非全局兜底的未匹配态：试管行以阶段短语替代生硬的「—」
      vialKey = tr('缓存命中 (本会话)');
      vialValue = ph.phase === 'detached' ? '—' : ph.label;
    }

    const rows = [
      { key: 'cum', label: tr('本会话累计'), value: cum || '—', muted: !cum },
      { key: 'last', label: tr('最近一轮'), value: last || '—', muted: !last },
    ];
    if (breakdown?.readText) rows.push({ key: 'read', label: tr('缓存读取'), value: breakdown.readText, muted: false });
    if (breakdown?.creationText) rows.push({ key: 'create', label: tr('缓存写入'), value: breakdown.creationText, muted: false });
    rows.push({ key: 'source', label: tr('统计来源'), value: sourceText, muted: true });

    return {
      matched,
      phase: ph.phase,
      chip,
      vialKey,
      vialValue,
      mini: {
        badge: matched ? tr('已匹配') : ph.short || '—',
        badgeTone: matched ? 'ok' : ph.tone,
        rows,
        note: matched ? '' : ph.hint,
        reference: !matched && kvDisplay?.source === 'global-7d' && kvDisplay?.valueText
          ? tr('全局 7 日均值 {0}（非本会话，仅供参考）', kvDisplay.valueText)
          : '',
      },
    };
  }

  // ---------------------------------------------------------------------------
  // 7. 上下文窗口刻度（Claude 200k / 1M）与自动压缩刻线
  // ---------------------------------------------------------------------------
  function inferModelFamily(modelRaw, agent) {
    const m = String(modelRaw || '').toLowerCase();
    if (/\b(?:claude|opus|sonnet|haiku|fable)\b/.test(m)) return 'claude';
    if (/\b(?:codex|gpt|o1|o3|o4)\b/.test(m)) return 'codex';
    if (/\b(?:gemini|neon|carbon|hydrogen|helium|argon|orchestrator|flash)\b/.test(m)) return 'gemini';
    const a = String(agent || '').toLowerCase();
    if (a.includes('codex') || a.includes('openai')) return 'codex';
    if (a.includes('claude') && !a.includes('antigravity')) return 'claude';
    if (a.includes('antigravity') || a === 'agy' || a.includes('gemini')) return 'gemini';
    return '';
  }

  /**
   * 推断上下文窗口刻度：有实测窗口时以实测为准；Claude 无实测时按模型标识推断 200k / 1M，其余沿用原默认值
   */
  function resolveContextScale({ modelRaw = '', agent = '', maxTokens = 0, hasContextData = false, defaultTokens = 512_000 } = {}) {
    const family = inferModelFamily(modelRaw, agent);
    const measured = positiveOrNull(maxTokens);
    if (hasContextData && measured !== null) {
      return { family, windowTokens: measured, windowLabel: formatTokenCount(measured), known: true, oneMillion: measured >= 600_000 };
    }
    if (family === 'claude') {
      const oneM = /(?:\[1m\]|\b1m\b|1m\s*context|1,?000k|百万)/i.test(String(modelRaw || ''));
      const windowTokens = oneM ? 1_000_000 : 200_000;
      return { family, windowTokens, windowLabel: oneM ? '1M' : '200k', known: false, oneMillion: oneM };
    }
    const fallback = positiveOrNull(defaultTokens) || 512_000;
    return { family, windowTokens: fallback, windowLabel: formatTokenCount(fallback), known: false, oneMillion: fallback >= 600_000 };
  }

  function buildContextView({ usedTokens = 0, maxTokens = 0, usedPct = 0, hasContextData = false, scale = null, thresholds = null, phase = null } = {}) {
    const sc = scale || resolveContextScale({ maxTokens, hasContextData });
    const max = positiveOrNull(maxTokens) || sc.windowTokens;
    const used = nonNegativeOrNull(usedTokens) || 0;
    const pctNum = hasContextData ? Math.max(0, Math.min(100, Math.round(Number(usedPct) || 0))) : 0;
    const autoLine = positiveOrNull(thresholds?.autoLine);
    const tickPct = autoLine !== null && max > 0 && autoLine < max ? round1((autoLine / max) * 100) : null;
    const scaleText = tr('{0} 窗口{1}', sc.windowLabel, sc.known ? '' : tr(' · 预估'));
    const ph = phase || null;

    if (!hasContextData) {
      const emptyLabel =
        ph?.phase === 'working'
          ? tr('生成中 · 等待上下文统计')
          : ph?.phase === 'blank'
          ? tr('新会话 · 尚未占用上下文')
          : ph?.phase === 'switching'
          ? tr('切换会话 · 同步中…')
          : tr('暂无上下文统计');
      return {
        hasData: false,
        state: 'empty',
        ringPct: 0,
        pctText: '—',
        bigText: emptyLabel,
        rangeText: `— / ${formatTokenCount(max)} tok`,
        shortRange: `— / ${formatTokenCount(max)}`,
        scaleText,
        scaleKnown: Boolean(sc.known),
        tickPct,
        tickTitle: tickPct !== null ? tr('自动压缩线 {0}', thresholds?.label || `~${formatTokenCount(autoLine)}`) : '',
        title: tr('{0}（{1}）｜ 点击展开上下文窗口与实体试管', emptyLabel, scaleText),
      };
    }

    return {
      hasData: true,
      state: pctNum >= 85 ? 'critical' : 'value',
      ringPct: pctNum,
      pctText: `${pctNum}%`,
      bigText: tr('{0}% 已用 · {1}% 剩余', pctNum, 100 - pctNum),
      rangeText: `${formatTokenCount(used)} / ${formatTokenCount(max)} tok`,
      shortRange: `${formatTokenCount(used)} / ${formatTokenCount(max)}`,
      scaleText,
      scaleKnown: Boolean(sc.known),
      tickPct,
      tickTitle: tickPct !== null ? tr('自动压缩线 {0}', thresholds?.label || `~${formatTokenCount(autoLine)}`) : '',
      title: tr('上下文已用 {0}%（{1} / {2}）｜ 点击展开上下文窗口与实体试管', pctNum, formatTokenCount(used), formatTokenCount(max)),
    };
  }

  // ---------------------------------------------------------------------------
  // 8. 配额胶囊与 6 渠道标签视图模型
  // ---------------------------------------------------------------------------
  function windowRemaining(pool) {
    if (!pool?.available) return null;
    const vals = [pool.h5?.remainingPct, pool.weekly?.remainingPct].filter((v) => typeof v === 'number' && Number.isFinite(v));
    return vals.length ? Math.min(...vals) : null;
  }

  const CC_PRO_STATUS_META = {
    proxy_required: {
      chipText: later('需代理'),
      chipHint: later('未配置显式代理（CC Pro 禁止无代理直连）'),
      emptyText: later('未配置显式代理（CC Pro 禁止无代理直连），请在本地配置 ccProProxyUrl 或环境变量 HTTPS_PROXY 后点 ↻ 重试'),
    },
    no_credentials: {
      chipText: later('未登录'),
      chipHint: later('未发现有效的 Claude Pro 登录凭证'),
      emptyText: later('未发现有效的 Claude Pro 登录凭证，请在 Orca 中完成 Claude Code 登录后点 ↻ 刷新'),
    },
    token_expired: {
      chipText: later('已过期'),
      chipHint: later('Claude Pro OAuth 凭证已过期，请在 Orca 中重新登录'),
      emptyText: later('Claude Pro OAuth 凭证已过期，请在 Orca 中重新登录后点 ↻ 刷新'),
    },
    unauthorized: {
      chipText: later('已失效'),
      chipHint: later('Claude Pro OAuth 凭证已失效（HTTP 401）'),
      emptyText: later('Claude Pro OAuth 凭证已失效（HTTP 401），请在 Orca 中重新登录后点 ↻ 刷新'),
    },
    unreachable: {
      chipText: later('不可达'),
      chipHint: later('显式代理或官方配额接口不可达'),
      emptyText: later('显式代理或官方配额接口不可达，请检查代理连通性后点 ↻ 刷新重试'),
    },
    error: {
      chipText: later('异常'),
      chipHint: later('官方配额接口返回异常'),
      emptyText: later('官方配额接口返回异常，请稍后点 ↻ 刷新重试'),
    },
  };

  function resolveCcProDiagnostics(pool, desc) {
    if (!pool || typeof pool !== 'object') return null;
    const isCcPro = desc?.channel === 'official' || pool.id === CC_PRO_POOL_ID || pool.id === LEGACY_CC_PRO_POOL_ID;
    if (!isCcPro) return null;
    const status = cleanString(pool.ccProStatus, 32).toLowerCase();
    const meta = CC_PRO_STATUS_META[status] || null;
    const error = cleanString(firstDefined(pool.ccProError, pool.quotaError), 120);
    return { status, meta, error };
  }

  /**
   * 底栏配额胶囊：窗口池前置渠道标签（CC Pro / Claude / Gemini / Codex），并区分加载中 / 待读取 / 未接入 / 不可用 / CC Pro 诊断态
   */
  function buildQuotaChipView({
    pool = null,
    poolId = '',
    poolExists = true,
    chipText = '',
    chipTitle = '',
    refreshing = false,
    neverFetched = false,
    statusTone = '',
  } = {}) {
    const desc = describePoolChannel(pool, poolId);
    const isBalance = desc.kind === 'balance';
    const minPct = isBalance ? null : windowRemaining(pool);
    const baseText = cleanString(chipText, 48) || tr('配额 —');
    const ccDiag = resolveCcProDiagnostics(pool, desc);

    let state = 'ok';
    let valueText = baseText;
    if (!poolExists) {
      state = 'unconfigured';
      valueText = tr('未接入');
    } else if (!pool?.available) {
      if (refreshing) {
        state = 'loading';
        valueText = tr('同步中');
      } else if (ccDiag?.meta) {
        state = 'unavailable';
        valueText = tr(ccDiag.meta.chipText);
      } else if (neverFetched && !pool?.readDeferred) {
        state = 'loading';
        valueText = tr('加载中');
      } else if (pool?.readDeferred) {
        state = 'deferred';
        valueText = tr('待读取');
      } else if (!isBalance) {
        state = 'unavailable';
        valueText = '—';
      } else {
        state = 'unavailable';
      }
    }

    // 窗口池数值部分不重复渠道名（标签单独渲染）；余额池原文已含渠道缩写
    if (!isBalance && state === 'ok') {
      valueText = baseText;
    } else if (isBalance && state !== 'ok' && state !== 'unavailable') {
      valueText = `${desc.tabLabel} ${valueText}`;
    }

    const tone =
      state !== 'ok'
        ? 'muted'
        : minPct !== null
        ? minPct < 25
          ? 'danger'
          : minPct < 60
          ? 'warn'
          : 'ok'
        : statusTone || 'ok';

    let stateHint = {
      unconfigured: tr('{0} 未接入：守护进程尚未上报该额度池', desc.displayName),
      loading: refreshing ? tr('正在同步云端最新额度…') : tr('正在加载额度快照…'),
      deferred: tr('{0} 额度尚未读取（下一次调用后自动同步，可在浮层中点 ↻ 立即刷新）', desc.displayName),
      unavailable: tr('{0} 额度暂不可用', desc.displayName),
    }[state];

    if (ccDiag?.meta) {
      if (state === 'unavailable') {
        stateHint = tr('{0}：{1}', desc.displayName, tr(ccDiag.error || ccDiag.meta.chipHint));
      } else if (state === 'ok' && (ccDiag.status === 'unreachable' || ccDiag.status === 'error')) {
        stateHint = tr('上次刷新异常（{0}），当前展示缓存快照', tr(ccDiag.error || ccDiag.meta.chipHint));
      }
    }

    const title = [
      tr('{0}（{1}）', desc.displayName, desc.badge),
      stateHint || '',
      cleanString(chipTitle, 160) || tr('点击查看全部配额与手动刷新'),
    ]
      .filter(Boolean)
      .join(tr(' ｜ '));

    return {
      poolId: desc.id || poolId,
      kind: desc.kind,
      family: desc.family,
      channel: desc.channel,
      tag: isBalance ? '' : desc.tabLabel,
      valueText,
      state,
      tone,
      title,
    };
  }

  /**
   * 试管浮层渠道标签条：顺序沿用规范化池序，标记当前会话所用池（current）与选中池（selected）
   */
  function buildPoolTabs(pools, order, { routedPoolId = '', selectedPoolId = '' } = {}) {
    const map = pools && typeof pools === 'object' ? pools : {};
    const ids = Array.isArray(order) && order.length ? order : Object.keys(map);
    return ids
      .filter((id) => map[id] && typeof map[id] === 'object')
      .map((id) => {
        const pool = map[id];
        const desc = describePoolChannel(pool, id);
        return {
          id,
          label: desc.tabLabel,
          kind: desc.kind,
          family: desc.family,
          channel: desc.channel,
          current: id === routedPoolId,
          selected: id === selectedPoolId,
          title: `${desc.displayName} · ${desc.badge}${id === routedPoolId ? tr(' · 当前会话') : ''}`,
        };
      });
  }

  /**
   * 选中池的空态 / 未配置 / CC Pro 诊断引导提示（有可用数据时返回空串）
   */
  function describePoolEmptyState(pool, { poolId = '', refreshing = false, neverFetched = false } = {}) {
    const desc = describePoolChannel(pool, poolId);
    if (!pool) return { show: true, tone: 'muted', text: tr('{0} 未接入：守护进程尚未上报该额度池', desc.displayName) };
    if (pool.available) return { show: false, tone: 'ok', text: '' };
    if (refreshing) return { show: true, tone: 'pending', text: tr('正在同步 {0} 最新额度…', desc.displayName) };
    if (pool.readDeferred) {
      return { show: true, tone: 'pending', text: tr('{0} 额度尚未读取：下一次调用后自动同步，也可点 ↻ 立即刷新', desc.displayName) };
    }
    const ccDiag = resolveCcProDiagnostics(pool, desc);
    if (ccDiag?.meta) {
      if (ccDiag.error) {
        const suffix =
          ccDiag.status === 'proxy_required'
            ? tr('（可在本地配置 ccProProxyUrl 或 HTTPS_PROXY）')
            : ccDiag.status === 'unreachable' || ccDiag.status === 'error'
            ? tr('，点 ↻ 刷新重试')
            : '';
        return { show: true, tone: 'muted', text: tr('{0}：{1}{2}', desc.displayName, tr(ccDiag.error), suffix) };
      }
      return { show: true, tone: 'muted', text: tr('{0}：{1}', desc.displayName, tr(ccDiag.meta.emptyText)) };
    }
    if (neverFetched) return { show: true, tone: 'pending', text: tr('正在加载额度快照…') };
    const err = cleanString(firstDefined(pool.ccProError, pool.quotaError), 80);
    if (desc.kind === 'balance') {
      return { show: true, tone: 'muted', text: tr('{0} 余额暂不可用{1}，点 ↻ 刷新重试', desc.displayName, err ? tr('（{0}）', tr(err)) : '') };
    }
    return { show: true, tone: 'muted', text: tr('暂未获取到 {0} 额度{1}，点 ↻ 刷新重试', desc.displayName, err ? tr('（{0}）', tr(err)) : '') };
  }

  /**
   * 路由提示：浮层手动选中其他池时提示当前会话所用池；Claude Code 会话回退 AGY Claude 时提示 CC Pro 未接入
   */
  function describeRouteNote({ routedPoolId = '', selectedPoolId = '', pools = {}, agent = '' } = {}) {
    const map = pools && typeof pools === 'object' ? pools : {};
    const a = String(agent || '').toLowerCase();
    const isClaudeCode = a.includes('claude') && !a.includes('antigravity') && a !== 'pi';
    if (routedPoolId && selectedPoolId && routedPoolId !== selectedPoolId) {
      const desc = describePoolChannel(map[routedPoolId], routedPoolId);
      return { show: true, action: 'follow', tone: 'info', text: tr('当前会话计费：{0}（{1}）· 点此切回', desc.tabLabel, desc.badge) };
    }
    if (isClaudeCode && routedPoolId === 'claude' && !map[CC_PRO_POOL_ID] && !map[LEGACY_CC_PRO_POOL_ID]) {
      return { show: true, action: '', tone: 'warn', text: tr('Claude Code 会话未获取到 CC Pro 额度池，暂按 AGY Claude 展示') };
    }
    return { show: false, action: '', tone: 'info', text: '' };
  }

  return {
    DEFAULT_SETTLE_MS,
    CLOUD_SYNC_PENDING_MS,
    CC_PRO_POOL_ID,
    formatTokenCount,
    buildConversationKey,
    normalizeModelScope,
    metricsFingerprint,
    createConversationScope,
    normalizeSessionExtension,
    pickSessionExtension,
    describePoolChannel,
    normalizeQuotaWindow,
    applyCcProPool,
    resolveQuotaPoolOverride,
    classifySessionPhase,
    isCloudSyncPending,
    resolveSessionSpeed,
    buildSpeedView,
    resolveCacheBreakdown,
    lookupCatalogEntry,
    mergeExtensionIntoSessionKv,
    buildCacheView,
    inferModelFamily,
    resolveContextScale,
    buildContextView,
    buildQuotaChipView,
    buildPoolTabs,
    describePoolEmptyState,
    describeRouteNote,
  };
});
