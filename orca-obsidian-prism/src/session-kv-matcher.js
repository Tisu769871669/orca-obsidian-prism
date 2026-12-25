// ============================================================================
// Orca Obsidian Prism — 会话级 KV 缓存命中率口径计算、精准匹配与诚实展示（Node / 浏览器共用）
// 核心优先级：
//   0. 空白 0 轮会话 → 直接返回 blank，严禁借用旧会话或全局均值；
//   1. 精确 ID 匹配（providerSessionId / rawId / orcaSessionIds）→ 零误判锁定目标会话，并可叠加实时流最新末轮；
//   2. 实时协议流 response_completed.usage 直采（protocolKv / fiberDirect）→ 零延迟输出本会话累计与最近一轮；
//   3. 强约束多因子回退（云端强校验 bot + 标题相似度 + 上下文接近度，本机强校验工作区路径 + 上下文接近度），
//      严禁仅凭 context_pct 接近就撞车串台；已知 providerSessionId 与候选 ID 冲突时硬性拦截；
//      不满足置信门槛时诚实返回 unmatched，宁可显「— / 未匹配到当前会话」也绝不张冠李戴！
// ============================================================================
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === 'object') {
    root.__orcaPrismSessionKv = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';
  const { tr } = globalThis.__orcaPrismI18n;

  const UUID_RE = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;
  const LEGACY_P_RE = /(?:^|[:/])p:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?::|$)/i;

  function round1(value) {
    return Math.round(value * 10) / 10;
  }

  function clampPct(value) {
    if (!Number.isFinite(value)) return null;
    return round1(Math.min(100, Math.max(0, value)));
  }

  function nonNeg(value) {
    return Number.isFinite(value) && value > 0 ? value : 0;
  }

  /**
   * Antigravity (agy) 口径：input_tokens 仅为未命中部分，总输入 = input + cache_read
   */
  function computeAgyCacheHit(inputTokens, cacheReadTokens) {
    const inp = nonNeg(Number(inputTokens));
    const cr = nonNeg(Number(cacheReadTokens));
    const denom = inp + cr;
    if (denom <= 0) return null;
    return clampPct((cr / denom) * 100);
  }

  /**
   * Codex / OpenAI 口径：input_tokens 已包含 cached_input_tokens，总输入 = input_tokens，上限钳制 100%
   */
  function computeCodexCacheHit(inputTokens, cachedInputTokens) {
    const inp = nonNeg(Number(inputTokens));
    const cached = nonNeg(Number(cachedInputTokens));
    if (inp <= 0) return null;
    return clampPct((cached / inp) * 100);
  }

  /**
   * Claude / Anthropic 口径：总输入 = input_tokens + cache_creation_input_tokens + cache_read_input_tokens
   */
  function computeClaudeCacheHit(inputTokens, cacheReadTokens, cacheCreationTokens = 0) {
    const inp = nonNeg(Number(inputTokens));
    const cr = nonNeg(Number(cacheReadTokens));
    const cc = nonNeg(Number(cacheCreationTokens));
    const denom = inp + cr + cc;
    if (denom <= 0) return null;
    return clampPct((cr / denom) * 100);
  }

  /**
   * 规范化会话 ID 令牌：统一去除 agy:/codex:/claude: 前缀、解码 p:<uuid>: 并小写
   */
  function normalizeSessionIdToken(raw) {
    if (!raw || typeof raw !== 'string') return '';
    let s = raw.trim();
    if (!s) return '';
    for (let i = 0; i < 2 && s.includes('%'); i += 1) {
      try {
        const next = decodeURIComponent(s);
        if (next === s) break;
        s = next;
      } catch {
        break;
      }
    }
    const pHit = LEGACY_P_RE.exec(s);
    if (pHit) return pHit[1].toLowerCase();
    const stripped = s.replace(/^(?:agy|antigravity|codex|claude|claude-code|pi):/i, '').trim();
    if (!stripped || stripped === 'local') return '';
    const uuidHit = !s.startsWith('legacy:') ? UUID_RE.exec(stripped) : null;
    if (uuidHit && stripped.length === uuidHit[1].length) return uuidHit[1].toLowerCase();
    return stripped.toLowerCase();
  }

  /**
   * 规范化路径用于跨盘符/斜杠一致性比对
   */
  function normalizePathForMatch(rawPath) {
    if (!rawPath || typeof rawPath !== 'string') return '';
    return rawPath
      .trim()
      .replace(/^["'`]+|["'`]+$/g, '')
      .replace(/\\/g, '/')
      .replace(/\/+/g, '/')
      .replace(/\/$/, '')
      .toLowerCase();
  }

  function normalizeTextForMatch(raw) {
    return String(raw || '')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, ' ');
  }

  function stripTitlePunctuation(str) {
    return normalizeTextForMatch(str).replace(/[\s·\-_/(),，。：:？?！!【】\[\]「」"'`~]+/g, '');
  }

  function buildCharBigrams(cleanStr) {
    const set = new Set();
    if (!cleanStr || cleanStr.length < 2) return set;
    for (let i = 0; i < cleanStr.length - 1; i += 1) {
      set.add(cleanStr.slice(i, i + 2));
    }
    return set;
  }

  /**
   * 从 agent 名称或当前模型名称归一化提供方类型（agy / codex / claude / pi / ''）
   */
  function inferSourceKind(agent, modelRaw) {
    const a = String(agent || '').trim().toLowerCase();
    const m = String(modelRaw || '').trim().toLowerCase();
    // 显式余额/路由前缀（magpie/deepseek/*、magpie-hapi/hapi/*、hapi/*、deepseek/*）归属 pi，绝不混入官方 Claude Pro
    if (a === 'pi' || /(?:^|[\s(/])(?:magpie|magpie-hapi|hapi|deepseek)\//i.test(m)) {
      return 'pi';
    }
    if (a.includes('antigravity') || a === 'agy' || a.includes('gemini')) return 'agy';
    if (a.includes('codex') || a.includes('openai')) return 'codex';
    if (a.includes('claude')) return 'claude';
    if (!m) return '';
    if (/\b(?:gpt|codex|o1|o3|o4)\b/.test(m)) return 'codex';
    if (/\b(?:claude|opus|sonnet|haiku|fable)\b/.test(m)) return 'claude';
    if (/\b(?:gemini|neon|carbon|hydrogen|helium|argon|orchestrator)\b/.test(m)) return 'agy';
    return '';
  }

  /**
   * 计算上下文 token 相对偏差（用于严格过滤与微调，绝不允许单靠上下文接近度过线）
   */
  function computeContextRatio(usedTokens, candidateTokens) {
    if (!Number.isFinite(usedTokens) || usedTokens <= 0 || !Number.isFinite(candidateTokens) || candidateTokens <= 0) {
      return null;
    }
    const diff = Math.abs(usedTokens - candidateTokens);
    const ratio = diff / Math.max(usedTokens, candidateTokens);
    return { diff, ratio };
  }

  function scoreContextProximity(usedTokens, candidateTokens) {
    const info = computeContextRatio(usedTokens, candidateTokens);
    if (!info) return 0;
    if (info.ratio <= 0.03 || info.diff <= 4000) return 85;
    if (info.ratio <= 0.08 || info.diff <= 14000) return 60;
    if (info.ratio <= 0.16 || info.diff <= 26000) return 35;
    if (info.ratio <= 0.25) return 15;
    return -120;
  }

  /**
   * 标题相似度打分（支持完全一致、子串包含、多词重合与中文 2-gram 重叠）
   */
  function scoreTitleOverlap(tabTitle, candidateTitle) {
    const a = normalizeTextForMatch(tabTitle);
    const b = normalizeTextForMatch(candidateTitle);
    if (!a || !b || a.length < 2 || b.length < 2) return 0;
    if (a === b) return 220;

    const ca = stripTitlePunctuation(a);
    const cb = stripTitlePunctuation(b);
    if (ca.length >= 3 && cb.length >= 3) {
      if (ca === cb) return 210;
      if (ca.includes(cb) || cb.includes(ca)) return 160;
    }

    // 英文/带分隔符标题拆词重合
    const tokensA = a.split(/[\s·\-_/(),，。：:？?！!]+/).filter((t) => t.length >= 2);
    if (tokensA.length >= 2) {
      let hits = 0;
      for (const tok of tokensA) {
        if (b.includes(tok)) hits += 1;
      }
      if (hits >= 2) return 125;
    }

    // 中文无空格标题 2-gram 重叠检测（例如「怎么样压低我们的首字延迟？」vs「如何压低首字延迟」）
    if (ca.length >= 4 && cb.length >= 4) {
      const bgA = buildCharBigrams(ca);
      const bgB = buildCharBigrams(cb);
      if (bgA.size >= 3 && bgB.size >= 3) {
        let shared = 0;
        for (const g of bgA) {
          if (bgB.has(g)) shared += 1;
        }
        const denom = Math.min(bgA.size, bgB.size);
        const overlap = denom > 0 ? shared / denom : 0;
        if (shared >= 3 && overlap >= 0.45) return 135;
        if (shared >= 2 && overlap >= 0.35) return 75;
      }
    }
    return 0;
  }

  function isPathMatched(worktreePath, candidatePaths) {
    const target = normalizePathForMatch(worktreePath);
    if (!target || !Array.isArray(candidatePaths) || !candidatePaths.length) return false;
    const base = target.split('/').pop() || '';
    for (const item of candidatePaths) {
      const p = normalizePathForMatch(item);
      if (!p) continue;
      if (p === target || p.startsWith(target + '/') || target.startsWith(p + '/')) return true;
      if (base.length >= 4 && p.endsWith('/' + base)) return true;
    }
    return false;
  }

  function isBotMatched(botName, candBot) {
    if (!botName || !candBot) return false;
    return botName === candBot || botName.includes(candBot) || candBot.includes(botName);
  }

  /**
   * 判定规范化后的会话 ID 是否具备强唯一性（禁止 8 位短 ID 充当强身份匹配）
   */
  function isStrongSessionId(token) {
    if (!token || typeof token !== 'string') return false;
    if (UUID_RE.test(token) && token.length >= 32) return true;
    return token.length >= 12;
  }

  // 运行时可选主机别名表（通过 configureHostAliases 或渲染进程 window.__orcaPrismHostAliases 注入，源码不硬编码私有地址）
  const configuredAliases = {
    cloud: new Set(),
    local: new Set(),
  };

  function configureHostAliases({ cloudAliases = [], localAliases = [] } = {}) {
    configuredAliases.cloud = new Set(
      (Array.isArray(cloudAliases) ? cloudAliases : []).map(normalizeTextForMatch).filter(Boolean)
    );
    configuredAliases.local = new Set(
      (Array.isArray(localAliases) ? localAliases : []).map(normalizeTextForMatch).filter(Boolean)
    );
  }

  function getActiveHostAliases() {
    const cloud = new Set(configuredAliases.cloud);
    const local = new Set(configuredAliases.local);
    try {
      const injected = typeof globalThis !== 'undefined' ? globalThis.__orcaPrismHostAliases : null;
      if (injected && typeof injected === 'object') {
        for (const item of Array.isArray(injected.cloudAliases) ? injected.cloudAliases : []) {
          const norm = normalizeTextForMatch(item);
          if (norm) cloud.add(norm);
        }
        for (const item of Array.isArray(injected.localAliases) ? injected.localAliases : []) {
          const norm = normalizeTextForMatch(item);
          if (norm) local.add(norm);
        }
      }
    } catch {}
    return { cloud, local };
  }

  /**
   * 规范化宿主/租户标识：将已配置的主云端别名与通用「云端/cloud」对齐，同时严格区分一切不同租户/异宿主（host-a vs host-b / 其他 IP）
   */
  function normalizeHostForMatch(raw, options = null) {
    const s = normalizeTextForMatch(raw);
    if (!s) return '';
    const active = getActiveHostAliases();
    if (options && typeof options === 'object') {
      for (const item of Array.isArray(options.cloudAliases) ? options.cloudAliases : []) {
        const norm = normalizeTextForMatch(item);
        if (norm) active.cloud.add(norm);
      }
      for (const item of Array.isArray(options.localAliases) ? options.localAliases : []) {
        const norm = normalizeTextForMatch(item);
        if (norm) active.local.add(norm);
      }
    }
    if (s === '云端' || s === 'cloud' || active.cloud.has(s)) {
      return 'cloud:primary';
    }
    if (s === 'local' || s === '本机' || s === 'desktop' || active.local.has(s)) {
      return 'local';
    }
    return s;
  }

  function isHostMatched(ctxHost, candHost) {
    const a = normalizeHostForMatch(ctxHost);
    const b = normalizeHostForMatch(candHost);
    if (!a || !b) return true;
    return a === b;
  }

  /**
   * 判定当前可见会话是否为空白 0 轮会话
   */
  function isBlankSessionContext(context) {
    if (!context || typeof context !== 'object') return false;
    if (context.isBlank === true) return true;
    const used = Number(context.usedTokens) || 0;
    if (used > 0 || context.hasContextData === true || context.isWorking === true) return false;
    if (context.protocolKv && Number(context.protocolKv.turns) > 0) return false;
    if (context.hasMessages === false) return true;
    // 本机会话若无上下文统计且未在运行且无对话文本，视为新建空白会话
    if (!context.isRemote && Number(context.transcriptTextLen || 0) < 40) return true;
    return false;
  }

  function getCandidateNormalizedId(cand) {
    return normalizeSessionIdToken(cand?.rawId || cand?.raw_id || cand?.id || '');
  }

  function getCandidateOrcaIds(cand) {
    if (!Array.isArray(cand?.orcaSessionIds)) return [];
    return cand.orcaSessionIds.map(normalizeSessionIdToken).filter(Boolean);
  }

  function attachTokenBreakdown(target, src, fallbackSrc = null) {
    const pickNonNeg = (key) => {
      for (const obj of [src, fallbackSrc]) {
        if (!obj || typeof obj !== 'object') continue;
        const raw = obj[key];
        if (raw === undefined || raw === null || raw === '') continue;
        const n = Number(raw);
        if (Number.isFinite(n) && n >= 0) return Math.round(n);
      }
      return null;
    };
    const inp = pickNonNeg('inputTokens');
    const cr = pickNonNeg('cacheReadTokens');
    const cc = pickNonNeg('cacheCreationTokens');
    if (inp !== null) target.inputTokens = inp;
    if (cr !== null) target.cacheReadTokens = cr;
    if (cc !== null) target.cacheCreationTokens = cc;
    return target;
  }

  function buildProtocolKvResult(context, scope) {
    const pkv = context.protocolKv;
    if (!pkv || typeof pkv !== 'object') return null;
    if (!(Number(pkv.turns) > 0) || !Number.isFinite(pkv.cumHitPct)) return null;
    return attachTokenBreakdown({
      matched: true,
      isBlank: false,
      cacheHitPct: clampPct(pkv.cumHitPct),
      lastHitPct: Number.isFinite(pkv.lastHitPct) ? clampPct(pkv.lastHitPct) : clampPct(pkv.cumHitPct),
      turns: Number(pkv.turns),
      matchedId: normalizeSessionIdToken(context.providerSessionId) || context.sessionId || 'protocol-live',
      matchMethod: 'protocol-live',
      scope,
      source: 'protocol-live',
      sourceLabel: tr('本会话'),
    }, pkv);
  }

  /**
   * 为当前可见 Orca 会话精准匹配真实 KV 缓存命中率（防串台三层严格优先级）
   */
  function resolveSessionKv(context, catalog) {
    const empty = {
      matched: false,
      isBlank: false,
      cacheHitPct: null,
      lastHitPct: null,
      turns: 0,
      matchedId: null,
      matchMethod: 'none',
      scope: 'none',
      source: 'none',
      sourceLabel: '',
    };
    if (!context || typeof context !== 'object') return empty;

    const isRemote = Boolean(context.isRemote);
    const scope = isRemote ? 'cloud' : 'local';

    // 优先级 0：空白 0 轮会话严禁回退任何旧会话或云端全局均值
    if (isBlankSessionContext(context)) {
      return {
        ...empty,
        isBlank: true,
        scope,
        source: 'blank',
        sourceLabel: tr('本会话'),
      };
    }

    const cat = catalog && typeof catalog === 'object' ? catalog : {};
    const pool = isRemote ? (Array.isArray(cat.cloud) ? cat.cloud : []) : Array.isArray(cat.local) ? cat.local : [];

    const wantSource = inferSourceKind(context.agent, context.modelRaw);
    const providerId = normalizeSessionIdToken(context.providerSessionId || '');
    const sessId = normalizeSessionIdToken(context.sessionId || '');
    const tabId = normalizeSessionIdToken(context.tabId || '');
    const strongProviderId = isStrongSessionId(providerId) ? providerId : '';
    const strongSessId = isStrongSessionId(sessId) ? sessId : '';
    const strongTabId = isStrongSessionId(tabId) ? tabId : '';
    const usedTokens = Number(context.usedTokens) || 0;
    const ctxHost = normalizeTextForMatch(context.host || context.executionHost || '');
    const botName = normalizeTextForMatch(context.botName);
    const tabTitle = normalizeTextForMatch(context.tabTitle);
    const modelNorm = normalizeTextForMatch(context.modelRaw);

    let newestMs = 0;
    for (const cand of pool) {
      if (Number(cand?.lastActiveMs) > newestMs) newestMs = Number(cand.lastActiveMs);
    }

    // ------------------------------------------------------------------------
    // 优先级 1：精确强 ID 匹配（providerSessionId / rawId / orcaSessionIds）
    // 硬性守卫：
    //   1. 已知 providerSessionId 与候选 rawId 冲突时第一时间硬拒，绝不允许 Orca/tab 别名兜底放行；
    //   2. 远端明确存在 host 时严格校验租户/host 一致，禁止跨 host 匹配；
    //   3. 禁止短 ID（<12 位且非 UUID）充当强身份精确匹配。
    // ------------------------------------------------------------------------
    let exactBest = null;
    let exactBestScore = -Infinity;

    for (const cand of pool) {
      if (!cand || typeof cand !== 'object') continue;
      if (!(Number(cand.turns) > 0) || !Number.isFinite(cand.cumHitPct)) continue;

      const candSrc = String(cand.source || '').toLowerCase();
      if (wantSource && candSrc && wantSource !== candSrc) continue;

      const candHost = normalizeTextForMatch(cand.host || '');
      if (isRemote && ctxHost && candHost && !isHostMatched(ctxHost, candHost)) continue;

      const candRawId = getCandidateNormalizedId(cand);
      if (providerId && candRawId && candRawId !== providerId) continue;

      const candStrongRawId = isStrongSessionId(candRawId) ? candRawId : '';
      const orcaIds = getCandidateOrcaIds(cand).filter(isStrongSessionId);

      let idScore = 0;
      if (strongProviderId && candStrongRawId && candStrongRawId === strongProviderId) {
        idScore = 2000;
      } else if (strongSessId && (candStrongRawId === strongSessId || orcaIds.includes(strongSessId))) {
        idScore = 1500;
      } else if (strongTabId && (candStrongRawId === strongTabId || orcaIds.includes(strongTabId))) {
        idScore = 1200;
      }
      if (idScore <= 0) continue;

      // 同 orcaSessionId 下可能跨重连对应多条底层日志，结合上下文接近度与活跃时间锁定最新一条
      let tieScore = idScore + Math.max(0, scoreContextProximity(usedTokens, Number(cand.lastContextTokens) || 0));
      if (newestMs > 0 && Number(cand.lastActiveMs) > 0) {
        const ageHours = Math.max(0, (newestMs - Number(cand.lastActiveMs)) / 3600_000);
        tieScore += Math.round(45 / (1 + ageHours * 0.5));
      }
      if (tieScore > exactBestScore) {
        exactBestScore = tieScore;
        exactBest = cand;
      }
    }

    if (exactBest) {
      const pkv = context.protocolKv && typeof context.protocolKv === 'object' ? context.protocolKv : null;
      const hasLiveLast = pkv && Number(pkv.turns) > 0 && Number.isFinite(pkv.lastHitPct);
      const useLiveCum = pkv && Number(pkv.turns) >= Number(exactBest.turns) && Number.isFinite(pkv.cumHitPct);
      return attachTokenBreakdown({
        matched: true,
        isBlank: false,
        cacheHitPct: useLiveCum ? clampPct(pkv.cumHitPct) : clampPct(exactBest.cumHitPct),
        lastHitPct: hasLiveLast
          ? clampPct(pkv.lastHitPct)
          : Number.isFinite(exactBest.lastHitPct)
          ? clampPct(exactBest.lastHitPct)
          : null,
        turns: useLiveCum ? Number(pkv.turns) : Number(exactBest.turns) || 0,
        modelSteps: Number(exactBest.modelSteps) || undefined,
        userTurns: Number(exactBest.userTurns) || undefined,
        lastContextTokens: Number(exactBest.lastContextTokens) || 0,
        contextLimit: Number(exactBest.contextLimit) || 0,
        matchedId: exactBest.id || exactBest.rawId || null,
        matchMethod: 'exact-id',
        scope,
        source: isRemote ? 'cloud-session' : 'local-' + (exactBest.source || 'session'),
        sourceLabel: tr('本会话'),
        score: exactBestScore,
      }, useLiveCum ? pkv : exactBest, exactBest);
    }

    // ------------------------------------------------------------------------
    // 优先级 2：实时协议流 response_completed.usage 直采 / Fiber 直采（零延迟）
    // ------------------------------------------------------------------------
    const protoHit = buildProtocolKvResult(context, scope);
    if (protoHit) return protoHit;

    if (Number.isFinite(context.directCacheHitPct)) {
      return {
        matched: true,
        isBlank: false,
        cacheHitPct: clampPct(context.directCacheHitPct),
        lastHitPct: Number.isFinite(context.directLastHitPct) ? clampPct(context.directLastHitPct) : null,
        turns: Number(context.directTurns) || 1,
        matchedId: providerId || context.sessionId || 'fiber',
        matchMethod: 'fiber-direct',
        scope,
        source: 'fiber',
        sourceLabel: tr('本会话'),
      };
    }

    if (!pool.length) {
      return { ...empty, scope, source: 'unmatched' };
    }

    // ------------------------------------------------------------------------
    // 优先级 3：强约束多因子回退（严禁仅凭 context_pct 接近撞车！）
    // ------------------------------------------------------------------------
    let best = null;
    let bestScore = -Infinity;
    let secondBestScore = -Infinity;

    for (const cand of pool) {
      if (!cand || typeof cand !== 'object') continue;
      if (!(Number(cand.turns) > 0) || !Number.isFinite(cand.cumHitPct)) continue;

      const candSrc = String(cand.source || '').toLowerCase();
      if (wantSource && candSrc && wantSource !== candSrc) continue;

      // 已知当前会话 providerSessionId 时，严禁回退到明确属于其他 ID 的会话（彻底杜绝跨会话串台）
      const candRawId = getCandidateNormalizedId(cand);
      if (providerId && candRawId && candRawId !== providerId) continue;

      // 远端明确携带 host 时严格执行租户/主机隔离，禁止跨 host 回退命中
      const candHost = normalizeTextForMatch(cand.host || '');
      if (isRemote && ctxHost && candHost && !isHostMatched(ctxHost, candHost)) continue;

      let score = 0;

      if (isRemote) {
        // 云端非 ID 回退必须同时强校验：bot 不冲突 + （强标题相似 或 远端工作区路径命中）+ 上下文不背离
        const candBot = normalizeTextForMatch(cand.bot);
        if (botName && candBot) {
          if (!isBotMatched(botName, candBot)) continue;
          score += 95;
        }

        const candPaths = Array.isArray(cand.worktreePaths) ? cand.worktreePaths : (cand.cwd ? [cand.cwd] : []);
        const remotePathHit = isPathMatched(context.worktreePath, candPaths);
        const titleScore = scoreTitleOverlap(tabTitle, cand.title);
        if (titleScore < 110 && !(remotePathHit && usedTokens > 0)) continue;
        score += titleScore >= 110 ? titleScore : 0;
        if (remotePathHit) score += 200;

        const ctxInfo = computeContextRatio(usedTokens, Number(cand.lastContextTokens) || 0);
        if (ctxInfo && ctxInfo.ratio > 0.18 && ctxInfo.diff > 20000) continue;
        score += scoreContextProximity(usedTokens, Number(cand.lastContextTokens) || 0);
      } else {
        // 本机非 ID 回退必须命中工作区路径 + 紧密上下文接近（严禁跨项目或同目录多会话盲猜撞车）
        const pathHit = isPathMatched(context.worktreePath, cand.worktreePaths || (cand.cwd ? [cand.cwd] : []));
        if (!pathHit) continue;
        score += 200;

        const ctxInfo = computeContextRatio(usedTokens, Number(cand.lastContextTokens) || 0);
        if (ctxInfo && ctxInfo.ratio > 0.16 && ctxInfo.diff > 18000) continue;
        score += scoreContextProximity(usedTokens, Number(cand.lastContextTokens) || 0);
      }

      if (modelNorm && cand.model) {
        const cm = normalizeTextForMatch(cand.model);
        if (cm && (modelNorm.includes(cm) || cm.includes(modelNorm.split('·')[0].trim()))) {
          score += 35;
        }
      }

      if (newestMs > 0 && Number(cand.lastActiveMs) > 0) {
        const ageHours = Math.max(0, (newestMs - Number(cand.lastActiveMs)) / 3600_000);
        score += Math.round(35 / (1 + ageHours * 0.5));
      }

      if (score > bestScore) {
        secondBestScore = bestScore;
        bestScore = score;
        best = cand;
      } else if (score > secondBestScore) {
        secondBestScore = score;
      }
    }

    const minThreshold = isRemote ? 210 : 250;
    // 非 ID 模糊回退下若前两名候选分差 <= 20（无论云端或本机同工作区多会话），一律拒绝盲猜
    const ambiguous = Number.isFinite(secondBestScore) && bestScore - secondBestScore <= 20;
    if (!best || bestScore < minThreshold || ambiguous) {
      return {
        ...empty,
        scope,
        source: 'unmatched',
      };
    }

    return attachTokenBreakdown({
      matched: true,
      isBlank: false,
      cacheHitPct: clampPct(best.cumHitPct),
      lastHitPct: Number.isFinite(best.lastHitPct) ? clampPct(best.lastHitPct) : null,
      turns: Number(best.turns) || 0,
      modelSteps: Number(best.modelSteps) || undefined,
      userTurns: Number(best.userTurns) || undefined,
      lastContextTokens: Number(best.lastContextTokens) || 0,
      contextLimit: Number(best.contextLimit) || 0,
      matchedId: best.id || best.rawId || null,
      matchMethod: 'multi-factor-fallback',
      scope,
      source: isRemote ? 'cloud-session' : 'local-' + (best.source || 'session'),
      sourceLabel: tr('本会话'),
      score: bestScore,
    }, best);
  }

  /**
   * 统一格式化试管弹窗与底栏胶囊的缓存命中显示（严格遵守诚实降级与来源标注）
   * - 命中当前会话：试管显示「缓存命中 (本会话)」「93.1% · 末轮 98.9%」，底栏显示 `缓存 93.1%`
   * - 空白 0 轮会话：试管显示「缓存命中 (本会话)」「—」，底栏不显示假 KV（barPct = null）
   * - 未匹配的非空白会话：若存在稳定全局7日均值，试管明确标注「缓存命中 (全局7日)」，底栏不冒充本会话 KV（barPct = null）；无均值时显示「—」
   */
  function formatCacheHitDisplay(sessionKv, fallbackGlobal7dPct) {
    if (sessionKv?.isBlank) {
      return {
        label: tr('缓存命中 (本会话)'),
        valueText: '—',
        barPct: null,
        source: 'blank',
      };
    }
    if (sessionKv?.matched && Number.isFinite(sessionKv.cacheHitPct)) {
      const cum = clampPct(sessionKv.cacheHitPct);
      const hasLast = Number.isFinite(sessionKv.lastHitPct);
      const last = hasLast ? clampPct(sessionKv.lastHitPct) : null;
      return {
        label: tr('缓存命中 (本会话)'),
        valueText: hasLast ? tr('{0}% · 末轮 {1}%', cum.toFixed(1), last.toFixed(1)) : `${cum.toFixed(1)}%`,
        barPct: cum,
        source: sessionKv.source || 'session',
      };
    }
    if (Number.isFinite(fallbackGlobal7dPct)) {
      const g7 = clampPct(fallbackGlobal7dPct);
      return {
        label: tr('缓存命中 (全局7日)'),
        valueText: `${g7.toFixed(1)}%`,
        barPct: null,
        source: 'global-7d',
      };
    }
    return {
      label: tr('缓存命中'),
      valueText: '—',
      barPct: null,
      source: 'none',
    };
  }

  /**
   * 统一格式化「缓存命中」迷你小卡来源标签：
   * - 本机 AGY 优先使用 userTurns（用户轮次），与按用户轮加权汇总的末轮命中率保持口径一致，多步调用时清晰附注步数
   */
  function formatCacheSourceLabel(sessionKv, cacheHitSource) {
    const src = sessionKv?.source || cacheHitSource || 'none';
    const turns = Number(sessionKv?.turns) || 0;
    const suffix = turns > 0 ? tr(' · {0} 轮', turns) : '';
    if (src === 'protocol-live') return tr('协议直采{0}', suffix);
    if (src === 'local-agy') {
      const userTurns = Number(sessionKv?.userTurns) || 0;
      const modelSteps = Number(sessionKv?.modelSteps) || turns;
      if (userTurns > 0) {
        return modelSteps > userTurns
          ? tr('本机 AGY · {0} 轮 ({1} 步)', userTurns, modelSteps)
          : tr('本机 AGY · {0} 轮', userTurns);
      }
      return tr('本机 AGY{0}', suffix);
    }
    if (src === 'local-codex') return tr('本机 Codex{0}', suffix);
    if (src === 'local-claude') return tr('本机 Claude{0}', suffix);
    if (src === 'cloud-session') return tr('云端会话{0}', suffix);
    if (src === 'fiber' || src === 'fiber-direct') return tr('实时会话统计');
    if (src === 'blank') return tr('空白会话');
    if (src === 'unmatched') return tr('未匹配到当前会话');
    if (src === 'global-7d' || src === 'global-7d-fallback') return tr('全局7日');
    return tr('暂无数据');
  }

  return {
    computeAgyCacheHit,
    computeCodexCacheHit,
    computeClaudeCacheHit,
    configureHostAliases,
    normalizeSessionIdToken,
    normalizeHostForMatch,
    normalizePathForMatch,
    inferSourceKind,
    scoreTitleOverlap,
    resolveSessionKv,
    formatCacheHitDisplay,
    formatCacheSourceLabel,
  };
});
