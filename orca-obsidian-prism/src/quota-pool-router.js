// ============================================================================
// Orca Obsidian Prism — 动态多池模型路由与配额视图格式化引擎（Node / 浏览器共用）
// 支持 AGY / Codex 订阅窗口池与 Magpie 动态余额/订阅池的零串池路由及双形态渲染。
// ============================================================================
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === 'object') {
    root.__orcaPrismPoolRouter = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';
  const { tr } = globalThis.__orcaPrismI18n;

  const CORE_POOL_ORDER = ['gemini', 'claude', 'codex'];

  // 通用模型族与规格词：禁止作为 Magpie 余额池的独立命中词，避免裸 AGY Claude/Gemini 串池
  const GENERIC_MODEL_TOKENS = new Set([
    'claude', 'opus', 'sonnet', 'haiku', 'fable',
    'codex', 'gpt', 'openai', 'o1', 'o3', 'o4',
    'gemini', 'neon', 'carbon', 'hydrogen', 'helium', 'argon', 'flash', 'orchestrator',
    'pro', 'max', 'mini', 'nano', 'lite', 'fast', 'ultra', 'plus',
    'thinking', 'adaptive', 'low', 'medium', 'high', 'xhigh',
    'auto', 'standard', 'preview', 'latest', 'chat', 'code', 'instruct', 'base',
    'v1', 'v2', 'v3', 'v4', 'v5', 'v6',
  ]);

  function normalizePhrase(value) {
    return String(value || '')
      .toLowerCase()
      .replace(/[^a-z0-9\u4e00-\u9fff]+/g, ' ')
      .trim();
  }

  function hasWordPhrase(haystackNorm, phraseNorm) {
    if (!haystackNorm || !phraseNorm) return false;
    return (` ${haystackNorm} `).includes(` ${phraseNorm} `);
  }

  function isGenericToken(tokenNorm) {
    if (!tokenNorm) return true;
    if (GENERIC_MODEL_TOKENS.has(tokenNorm)) return true;
    const parts = tokenNorm.split(/\s+/).filter(Boolean);
    if (!parts.length) return true;
    return parts.every((part) => GENERIC_MODEL_TOKENS.has(part) || /^\d+$/.test(part));
  }

  function escapeRegExp(text) {
    return String(text || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function stripProviderAndEffort(modelLabel) {
    return String(modelLabel || '')
      .trim()
      .toLowerCase()
      .replace(/\s*[·•]\s*(?:adaptive|自适应|low|低|medium|中|high|高|xhigh|max|极高)\s*$/i, '')
      .replace(/^(?:auto|default)\//i, '')
      .trim();
  }

  /**
   * 规范化配额池展示顺序：固定核心三池在前，动态 Magpie 池按原序跟随
   */
  function normalizePoolOrder(pools, poolOrder) {
    const map = pools && typeof pools === 'object' ? pools : {};
    const seen = new Set();
    const out = [];
    const push = (id) => {
      if (typeof id !== 'string' || !id || seen.has(id)) return;
      if (!(id in map) && !CORE_POOL_ORDER.includes(id)) return;
      seen.add(id);
      out.push(id);
    };
    for (const id of CORE_POOL_ORDER) push(id);
    if ('cc-pro' in map) push('cc-pro');
    if (Array.isArray(poolOrder)) {
      for (const id of poolOrder) push(id);
    }
    for (const id of Object.keys(map)) push(id);
    return out;
  }

  function listOrderedPools(pools, poolOrder) {
    const map = pools && typeof pools === 'object' ? pools : {};
    return normalizePoolOrder(map, poolOrder)
      .map((id) => map[id])
      .filter((pool) => pool && typeof pool === 'object');
  }

  function extractDistinctiveModelTokens(modelEntry) {
    const raw = String(modelEntry || '').trim().toLowerCase();
    if (!raw) return [];
    const out = [];
    const slashIdx = raw.indexOf('/');
    const candidates = slashIdx > 0 ? [raw.slice(0, slashIdx), raw.slice(slashIdx + 1)] : [raw];
    for (const part of candidates) {
      const norm = normalizePhrase(part);
      if (!norm) continue;
      const filtered = norm
        .split(/\s+/)
        .filter((tok) => tok && !GENERIC_MODEL_TOKENS.has(tok) && !/^\d+$/.test(tok));
      if (filtered.length) out.push(filtered.join(' '));
    }
    return out;
  }

  function matchesBalancePool(rawModel, normModel, pool) {
    if (!pool || pool.kind !== 'balance') return false;
    const rawTokens = [];
    if (pool.magpieId) rawTokens.push(String(pool.magpieId));
    if (Array.isArray(pool.matchTokens)) {
      for (const tok of pool.matchTokens) rawTokens.push(String(tok));
    }
    if (rawTokens.length === 0 && pool.label) rawTokens.push(String(pool.label));

    for (const tok of rawTokens) {
      const tokLower = tok.trim().toLowerCase();
      if (!tokLower) continue;
      // 显式前缀（如 hapi/claude-opus-5-5、magpie-hapi/hapi/...、magpie/deepseek/...）优先直接命中
      if (rawModel.startsWith(`${tokLower}/`) || new RegExp(`(?:^|[\\s(/])${escapeRegExp(tokLower)}/`).test(rawModel)) {
        return true;
      }
      const tokNorm = normalizePhrase(tokLower);
      if (!isGenericToken(tokNorm) && hasWordPhrase(normModel, tokNorm)) {
        return true;
      }
    }

    if (Array.isArray(pool.models)) {
      for (const modelEntry of pool.models) {
        const entryLower = String(modelEntry || '').trim().toLowerCase();
        if (!entryLower) continue;
        if (rawModel === entryLower || rawModel.startsWith(`${entryLower} `)) return true;
        for (const distinctive of extractDistinctiveModelTokens(entryLower)) {
          if (!isGenericToken(distinctive) && hasWordPhrase(normModel, distinctive)) {
            return true;
          }
        }
      }
    }
    return false;
  }

  function matchesExplicitWindowMagpiePrefix(rawModel, pool) {
    if (!pool || pool.kind === 'balance' || !String(pool.id || '').startsWith('magpie:')) return false;
    const tokens = new Set();
    if (pool.magpieId) tokens.add(String(pool.magpieId).trim().toLowerCase());
    if (Array.isArray(pool.matchTokens)) {
      for (const tok of pool.matchTokens) {
        const s = String(tok || '').trim().toLowerCase();
        if (s) tokens.add(s);
      }
    }
    for (const tok of tokens) {
      if (rawModel.startsWith(`${tok}/`) || new RegExp(`(?:^|[\\s(])${escapeRegExp(tok)}/`).test(rawModel)) {
        return true;
      }
    }
    return false;
  }

  function poolSupportsClaudeModel(pool, modelLabel) {
    if (!pool || !Array.isArray(pool.models) || !pool.models.length) return false;
    const cleaned = normalizePhrase(stripProviderAndEffort(modelLabel));
    if (!cleaned) return false;
    return pool.models.some((entry) => {
      const rawEntry = String(entry || '').trim().toLowerCase();
      const slashIdx = rawEntry.indexOf('/');
      const base = slashIdx >= 0 ? rawEntry.slice(slashIdx + 1) : rawEntry;
      const baseNorm = normalizePhrase(base);
      if (!baseNorm) return false;
      return baseNorm === cleaned || hasWordPhrase(cleaned, baseNorm) || hasWordPhrase(baseNorm, cleaned);
    });
  }

  function isClaudeCodeAgent(agentName) {
    const a = String(agentName || '').trim().toLowerCase();
    if (!a || a.includes('antigravity') || a === 'pi') return false;
    return a.includes('claude');
  }

  /**
   * 严格高确定性模型 -> 配额池路由，彻底消除 Magpie API (pi)、官方 CC Pro (claude) 与 AGY/Codex 串池
   */
  function resolveActivePoolId(modelLabel, agentName, pools = {}, poolOrder = null) {
    const rawModel = String(modelLabel || '').trim().toLowerCase();
    const normModel = normalizePhrase(rawModel);
    const ordered = listOrderedPools(pools, poolOrder);
    const agentLower = String(agentName || '').trim().toLowerCase();

    // 1. 动态 Magpie 余额池优先（pi 引擎的 magpie/deepseek/*、magpie-hapi/hapi/*、openrouter/* 等）
    for (const pool of ordered) {
      if (pool.kind === 'balance' && matchesBalancePool(rawModel, normModel, pool)) {
        return pool.id;
      }
    }

    // 2. 显式非 balance 的 Magpie 订阅前缀
    for (const pool of ordered) {
      if (matchesExplicitWindowMagpiePrefix(rawModel, pool)) {
        if (pool.id === 'magpie:claude' && pools?.['cc-pro']) return 'cc-pro';
        return pool.id;
      }
    }

    // 3. Codex / GPT 系列
    if (/\b(codex|gpt|openai|o[134])\b/.test(rawModel)) {
      return 'codex';
    }

    // 4. AGY Gemini 系列（DeepSeek Flash 已在第 1 步优先拦截）
    if (/\b(gemini|neon|carbon|hydrogen|helium|argon|flash|orchestrator)\b|编排/.test(rawModel)) {
      return 'gemini';
    }

    const claudeCodeAgent = isClaudeCodeAgent(agentName);
    const ccProPool = pools?.['cc-pro'] || null;
    const legacyMagpieClaude = pools?.['magpie:claude'] || null;

    // 5. Claude 系模型严格区分官方 Claude Code (CC Pro) 与 Antigravity (AGY · Claude)
    //    绝不把官方 claude 引擎会话串池到 AGY claude、Hapi 或 DS！
    if (/\b(claude|opus|sonnet|haiku|fable)\b/.test(rawModel)) {
      if (claudeCodeAgent) {
        if (ccProPool) return 'cc-pro';
        if (legacyMagpieClaude) return 'magpie:claude';
        return 'cc-pro';
      }
      return 'claude';
    }

    // 6. 兜底按 agentName 归类
    if (agentLower.includes('codex')) return 'codex';
    if (agentLower === 'pi') {
      const lastBalance = ordered.find((pool) => pool.kind === 'balance' && pool.last === true);
      if (lastBalance) return lastBalance.id;
      const anyBalance = ordered.find((pool) => pool.kind === 'balance');
      if (anyBalance) return anyBalance.id;
    }
    if (claudeCodeAgent) {
      if (ccProPool) return 'cc-pro';
      if (legacyMagpieClaude) return 'magpie:claude';
      return 'cc-pro';
    }
    if (agentLower.includes('claude')) return 'claude';
    return 'gemini';
  }

  function formatBalanceAmount(pool) {
    if (!pool) return null;
    if (typeof pool.balanceDisplay === 'string' && pool.balanceDisplay.trim()) {
      return pool.balanceDisplay.trim();
    }
    if (typeof pool.balanceValue === 'number' && Number.isFinite(pool.balanceValue)) {
      const sym = pool.currencySymbol || (pool.currency === 'CNY' ? '¥' : '$');
      return `${sym}${pool.balanceValue.toFixed(2)}`;
    }
    return null;
  }

  function formatCost7dAmount(pool) {
    if (!pool) return null;
    if (typeof pool.cost7dDisplay === 'string' && pool.cost7dDisplay.trim()) {
      return pool.cost7dDisplay.trim();
    }
    if (typeof pool.cost7dActual === 'number' && Number.isFinite(pool.cost7dActual)) {
      const sym = pool.cost7dCurrency === 'CNY' ? '¥' : '$';
      return `${sym}${pool.cost7dActual.toFixed(2)}`;
    }
    return null;
  }

  function isCnyCurrency(currency, symbol, displayText) {
    const cur = String(currency || '').toUpperCase();
    if (cur === 'CNY' || cur === 'RMB') return true;
    if (symbol === '¥' || symbol === '￥') return true;
    return /[¥￥]/.test(String(displayText || ''));
  }

  function cleanIdent(value) {
    return typeof value === 'string' && value.trim() ? value.trim() : '';
  }

  function normIdent(value) {
    return cleanIdent(value).toLowerCase();
  }

  function emailPrefix(email) {
    const clean = cleanIdent(email);
    if (!clean) return '';
    const at = clean.indexOf('@');
    return at > 0 ? clean.slice(0, at) : clean;
  }

  function normalizeCcProStatus(rawStatus, available) {
    const s = normIdent(rawStatus);
    if (s === 'auth_error' || s === 'unauthorized' || s === 'invalid_auth') return 'unauthorized';
    if (s === 'token_expired' || s === 'expired') return 'token_expired';
    if (s === 'no_credentials' || s === 'unconfigured' || s === 'missing_credentials' || s === 'unavailable') return 'no_credentials';
    if (s === 'proxy_required') return 'proxy_required';
    if (s === 'unreachable' || s === 'network' || s === 'network_error' || s === 'timeout') return 'unreachable';
    if (s === 'ok' && available) return 'ok';
    if (s === 'error') return 'error';
    return available ? 'ok' : 'error';
  }

  // 沿用原来的本机/远端和系统默认路由，只在入口处把比较对象换成同一批代号。
  const codedPools = new WeakMap();
  function codedPool(pool) {
    if (!pool) return pool;
    if (codedPools.has(pool)) return codedPools.get(pool);
    const copy = { ...pool, codedAccount: true, ccProProfileId: pool.profileCode, ccProAccountEmail: pool.mailCode };
    if (pool.ccProSources) copy.ccProSources = {
      local: codedPool(pool.ccProSources.local), remote: codedPool(pool.ccProSources.remote),
    };
    if (pool.ccProAccounts) copy.ccProAccounts = pool.ccProAccounts.map((a) =>
      ({ ...a, profileId: a.profileCode, email: a.mailCode }));
    codedPools.set(pool, copy);
    return copy;
  }

  async function codeFor(salt, value) {
    const key = normIdent(value);
    if (!key) return null;
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(salt + ':' + key));
    return Array.from(new Uint8Array(bytes, 0, 8), (n) => n.toString(16).padStart(2, '0')).join('');
  }

  // Orca 自身的选择只在本页做比较。等待代号期间不借用另一个账号的额度。
  const codes = new Map();
  function resolveCodedPool(pool, ctx, onReady, salt = pool?.codeSalt) {
    if (!salt) return resolveEffectiveCcProPool(pool, ctx);
    const native = ctx?.orcaNativeUsage;
    const values = [ctx?.selectedAccountId, ctx?.selectedEmail, native?.accountId, native?.email];
    if (!values.some(Boolean)) return resolveEffectiveCcProPool(codedPool(pool), ctx);
    const key = JSON.stringify([salt, ...values]);
    if (!codes.has(key)) {
      const record = {};
      if (codes.size >= 12) codes.delete(codes.keys().next().value);
      codes.set(key, record);
      Promise.all(values.map((v) => codeFor(salt, v))).then((result) => {
        record.result = result;
        record.onReady?.();
        record.onReady = null;
      }).catch(() => { record.onReady = null; });
    }
    const current = codes.get(key);
    if (!current.result) {
      current.onReady = onReady;
      return { ...pool, available: false, h5: null, weekly: null, readDeferred: true };
    }
    const [selectedAccountId, selectedEmail, accountId, email] = current.result;
    return resolveEffectiveCcProPool(codedPool(pool), {
      ...ctx, selectedAccountId, selectedEmail, orcaNativeUsage: native && { ...native, accountId, email },
    });
  }

  function sameAccountIdOrEmail(cand, targetId, targetEmail) {
    if (!cand || typeof cand !== 'object') return false;
    const cid = normIdent(cand.profileId || cand.ccProProfileId || cand.accountId || cand.id);
    const cemail = normIdent(cand.email || cand.ccProAccountEmail);
    const tid = normIdent(targetId);
    const temail = normIdent(targetEmail);
    if (tid && cid && tid === cid) return true;
    if (temail && cemail && temail === cemail) return true;
    return false;
  }

  function hasConflictingAccountIdentity(cand, targetId, targetEmail) {
    if (!cand || typeof cand !== 'object') return false;
    const cid = normIdent(cand.profileId || cand.ccProProfileId || cand.accountId);
    const cemail = normIdent(cand.email || cand.ccProAccountEmail);
    const tid = normIdent(targetId);
    const temail = normIdent(targetEmail);
    if (tid && cid) return tid !== cid;
    if (temail && cemail) return temail !== cemail;
    return false;
  }

  function buildCcProPoolFromAccount(basePool, account, { scope = 'remote', source = 'remote-cc-pro' } = {}) {
    const hasWin = Boolean(account?.h5 || account?.weekly);
    const status = normalizeCcProStatus(account?.status, Boolean(account?.available && hasWin));
    const authBroken = status === 'unauthorized' || status === 'token_expired' || status === 'no_credentials';
    const available = !authBroken && Boolean(account?.available && hasWin);
    return {
      ...(basePool && typeof basePool === 'object' ? basePool : {}),
      id: 'cc-pro',
      magpieId: null,
      kind: 'window',
      label: cleanIdent(basePool?.label) || 'Claude Code',
      tabLabel: cleanIdent(basePool?.tabLabel) || 'CC Pro',
      provider: cleanIdent(basePool?.provider) || 'Claude Code · Official',
      available,
      h5: available ? account.h5 || null : null,
      weekly: available ? account.weekly || null : null,
      plan: cleanIdent(account?.plan) || cleanIdent(basePool?.plan) || null,
      readDeferred: false,
      readAt: cleanIdent(account?.readAt) || (available ? cleanIdent(basePool?.readAt) || null : null),
      ccProStatus: status,
      ccProError: available ? null : cleanIdent(account?.error) || null,
      ccProSource: source,
      ccProScope: scope,
      ccProStale: Boolean(account?.stale),
      ccProProfileId: cleanIdent(account?.profileId) || null,
      ccProAccountEmail: cleanIdent(account?.email) || null,
      ccProAccountRegion: cleanIdent(account?.region) || null,
      ccProSystemDefault: Boolean(account?.isSystemDefault),
    };
  }

  function buildCcProPoolFromNative(basePool, nativeUsage, { scope, fallbackAccount = null, selectedId = null, selectedEmail = null, isSystemDefault = false } = {}) {
    const hasWin = Boolean(nativeUsage?.h5 || nativeUsage?.weekly);
    const rawStatus = nativeUsage?.failureKind === 'missing-credentials'
      ? 'no_credentials'
      : nativeUsage?.failureKind === 'network'
      ? 'unreachable'
      : nativeUsage?.status;
    const status = normalizeCcProStatus(rawStatus, Boolean(nativeUsage?.status === 'ok' && hasWin));
    const available = status === 'ok' && hasWin;
    const readAtIso =
      typeof nativeUsage?.updatedAt === 'number' && Number.isFinite(nativeUsage.updatedAt) && nativeUsage.updatedAt > 0
        ? new Date(nativeUsage.updatedAt).toISOString()
        : null;
    return {
      ...(basePool && typeof basePool === 'object' ? basePool : {}),
      id: 'cc-pro',
      magpieId: null,
      kind: 'window',
      label: cleanIdent(basePool?.label) || 'Claude Code',
      tabLabel: cleanIdent(basePool?.tabLabel) || 'CC Pro',
      provider: cleanIdent(basePool?.provider) || 'Claude Code · Official',
      available,
      h5: available ? nativeUsage.h5 || null : null,
      weekly: available ? nativeUsage.weekly || null : null,
      plan: cleanIdent(nativeUsage?.plan) || cleanIdent(fallbackAccount?.plan) || cleanIdent(basePool?.plan) || null,
      readDeferred: false,
      readAt: readAtIso || (available ? cleanIdent(basePool?.readAt) || null : null),
      ccProStatus: status,
      ccProError: available ? null : cleanIdent(nativeUsage?.error) || cleanIdent(fallbackAccount?.error) || null,
      ccProSource: 'orca-native',
      ccProScope: scope || nativeUsage?.scope || null,
      ccProStale: false,
      ccProProfileId: isSystemDefault ? 'default' : cleanIdent(nativeUsage?.accountId || selectedId || fallbackAccount?.profileId) || null,
      ccProAccountEmail: isSystemDefault ? null : cleanIdent(nativeUsage?.email || selectedEmail || fallbackAccount?.email) || null,
      ccProAccountRegion: isSystemDefault ? null : cleanIdent(fallbackAccount?.region) || null,
      ccProSystemDefault: Boolean(isSystemDefault || nativeUsage?.isSystemDefault),
    };
  }

  function buildUnmatchedCcProPool(basePool, { scope, status = 'error', error = null, profileId = null, email = null, region = null, isSystemDefault = false } = {}) {
    return {
      ...(basePool && typeof basePool === 'object' ? basePool : {}),
      id: 'cc-pro',
      magpieId: null,
      kind: 'window',
      label: cleanIdent(basePool?.label) || 'Claude Code',
      tabLabel: cleanIdent(basePool?.tabLabel) || 'CC Pro',
      provider: cleanIdent(basePool?.provider) || 'Claude Code · Official',
      available: false,
      h5: null,
      weekly: null,
      readDeferred: false,
      ccProStatus: status,
      ccProError: error,
      ccProSource: 'none',
      ccProScope: scope || null,
      ccProStale: false,
      ccProProfileId: isSystemDefault ? 'default' : cleanIdent(profileId) || null,
      ccProAccountEmail: isSystemDefault ? null : cleanIdent(email) || null,
      ccProAccountRegion: isSystemDefault ? null : cleanIdent(region) || null,
      ccProSystemDefault: Boolean(isSystemDefault),
    };
  }

  function parseTimestampMs(value) {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim()) {
      const ts = Date.parse(value);
      return Number.isFinite(ts) ? ts : 0;
    }
    return 0;
  }

  /**
   * 依据当前活跃会话环境（remote / local）与 Orca 当前选中的 Claude 账号，
   * 从多源（Orca 原生实时快照 / 云端多账号目录 / 本机 OAuth 直采）中精准解析有效 CC Pro 池。
   * 铁律：远端会话绝不被本机残留账号覆盖；选中账号绝不被未选中账号覆盖。
   */
  function resolveEffectiveCcProPool(basePool, context = null) {
    const safeBase = basePool && typeof basePool === 'object' ? basePool : null;
    const ctx = context && typeof context === 'object' ? context : null;
    const sources = safeBase?.ccProSources && typeof safeBase.ccProSources === 'object' ? safeBase.ccProSources : null;

    const remotePool =
      sources?.remote ||
      (safeBase && (safeBase.ccProSource === 'remote-cc-pro' || safeBase.ccProScope === 'remote') ? safeBase : null);
    const localPool =
      sources?.local ||
      (safeBase && (safeBase.ccProSource === 'local-oauth' || safeBase.ccProScope === 'local') ? safeBase : null);
    const remoteAccounts = Array.isArray(remotePool?.ccProAccounts)
      ? remotePool.ccProAccounts
      : Array.isArray(safeBase?.ccProAccounts)
      ? safeBase.ccProAccounts
      : [];

    const nativeUsage = ctx?.orcaNativeUsage && typeof ctx.orcaNativeUsage === 'object' ? ctx.orcaNativeUsage : null;
    const targetScope =
      ctx?.envScope === 'remote' || ctx?.envScope === 'local'
        ? ctx.envScope
        : nativeUsage?.scope === 'remote' || nativeUsage?.scope === 'local'
        ? nativeUsage.scope
        : '';

    const isSystemDefault = Boolean(ctx?.isSystemDefault);
    const selectedId = isSystemDefault ? '' : cleanIdent(ctx?.selectedAccountId);
    const selectedEmail = isSystemDefault ? '' : cleanIdent(ctx?.selectedEmail);

    const nativeMatchesScope = Boolean(nativeUsage && (!targetScope || nativeUsage.scope === targetScope));
    const nativeMatchesAccount = Boolean(
      nativeMatchesScope &&
        (isSystemDefault
          ? Boolean(nativeUsage.isSystemDefault)
          : !selectedId && !selectedEmail
          ? true
          : sameAccountIdOrEmail(nativeUsage, selectedId, selectedEmail))
    );

    if (targetScope === 'remote') {
      // 1) 远端选中「系统默认」账号：优先使用 Orca 远端原生状态，绝不用托管账号冒充
      if (isSystemDefault) {
        if (nativeMatchesAccount) {
          return buildCcProPoolFromNative(remotePool || safeBase, nativeUsage, {
            scope: 'remote',
            isSystemDefault: true,
          });
        }
        return buildUnmatchedCcProPool(remotePool || safeBase, {
          scope: 'remote',
          status: 'no_credentials',
          error: tr('远端系统默认账号未配置 Claude Pro 订阅凭证'),
          isSystemDefault: true,
        });
      }

      // 2) 远端明确选中了某个托管账号：在云端 accounts[] 与 Orca 原生快照间精准对齐
      if (selectedId || selectedEmail) {
        const matchedAcc = remoteAccounts.find((acc) => sameAccountIdOrEmail(acc, selectedId, selectedEmail)) || null;
        if (matchedAcc) {
          const remoteAccPool = buildCcProPoolFromAccount(remotePool || safeBase, matchedAcc, {
            scope: 'remote',
            source: 'remote-cc-pro',
          });
          if (nativeMatchesAccount && nativeUsage.status === 'ok' && (nativeUsage.h5 || nativeUsage.weekly)) {
            const nativeTs = parseTimestampMs(nativeUsage.updatedAt);
            const remoteTs = parseTimestampMs(matchedAcc.readAt);
            // 若云端对应账号不可用或 Orca 实时快照更新，则采用 Orca 实时窗口并保留云端区服/邮箱元信息
            if (!remoteAccPool.available || nativeTs > remoteTs) {
              return buildCcProPoolFromNative(remotePool || safeBase, nativeUsage, {
                scope: 'remote',
                fallbackAccount: matchedAcc,
                selectedId,
                selectedEmail,
              });
            }
          }
          return remoteAccPool;
        }
        // 云端尚未收录该选中账号时，若 Orca 原生有同账号快照直接采用
        if (nativeMatchesAccount) {
          return buildCcProPoolFromNative(remotePool || safeBase, nativeUsage, {
            scope: 'remote',
            selectedId,
            selectedEmail,
          });
        }
        // 云端顶层 remotePool 若不冲突（同一账号）则采用，否则绝不拿未选中账号顶替
        if (remotePool && !hasConflictingAccountIdentity(remotePool, selectedId, selectedEmail)) {
          return {
            ...remotePool,
            ccProScope: 'remote',
            ccProProfileId: remotePool.ccProProfileId || selectedId || null,
            ccProAccountEmail: remotePool.ccProAccountEmail || selectedEmail || null,
          };
        }
        return buildUnmatchedCcProPool(remotePool || safeBase, {
          scope: 'remote',
          status: 'error',
          error: tr('暂未获取到当前选中远端账号的配额，请点 ↻ 刷新重试'),
          profileId: selectedId,
          email: selectedEmail,
        });
      }

      // 3) 远端未读取到具体选中账号时的兜底：优先云端 active 账号，其次 Orca 原生远端快照，绝不回落本机残留号
      if (remotePool) {
        if (remoteAccounts.length) {
          const activeAcc = remoteAccounts.find((acc) => acc.active) || null;
          if (activeAcc) {
            return buildCcProPoolFromAccount(remotePool, activeAcc, { scope: 'remote', source: 'remote-cc-pro' });
          }
        }
        return { ...remotePool, ccProScope: 'remote' };
      }
      if (nativeMatchesScope) {
        return buildCcProPoolFromNative(safeBase, nativeUsage, { scope: 'remote' });
      }
      return buildUnmatchedCcProPool(safeBase, {
        scope: 'remote',
        status: 'error',
        error: tr('暂未获取到远端环境的 CC Pro 配额'),
      });
    }

    if (targetScope === 'local') {
      // 1) 本机选中「系统默认」账号
      if (isSystemDefault) {
        if (localPool && localPool.ccProSystemDefault) {
          return { ...localPool, ccProScope: 'local' };
        }
        if (nativeMatchesAccount) {
          return buildCcProPoolFromNative(localPool || safeBase, nativeUsage, {
            scope: 'local',
            isSystemDefault: true,
          });
        }
        return buildUnmatchedCcProPool(localPool || safeBase, {
          scope: 'local',
          status: 'no_credentials',
          error: tr('本机系统默认账号未配置 Claude Pro 订阅凭证'),
          isSystemDefault: true,
        });
      }

      // 2) 本机明确选中了某个托管账号
      if (selectedId || selectedEmail) {
        const localConflict = localPool && hasConflictingAccountIdentity(localPool, selectedId, selectedEmail);
        if (localPool && !localConflict && localPool.available) {
          const enriched = {
            ...localPool,
            ccProScope: 'local',
            ccProProfileId: localPool.ccProProfileId || selectedId || null,
            ccProAccountEmail: localPool.ccProAccountEmail || selectedEmail || null,
          };
          if (nativeMatchesAccount && nativeUsage.status === 'ok' && (nativeUsage.h5 || nativeUsage.weekly)) {
            const nativeTs = parseTimestampMs(nativeUsage.updatedAt);
            const localTs = parseTimestampMs(localPool.readAt);
            if (nativeTs > localTs) {
              return buildCcProPoolFromNative(localPool, nativeUsage, {
                scope: 'local',
                selectedId,
                selectedEmail,
              });
            }
          }
          return enriched;
        }
        // 本机缓存仍是切换前的旧账号，或本机代理未配而 Orca 原生已有该账号实时额度
        if (nativeMatchesAccount && (localConflict || nativeUsage.status === 'ok')) {
          return buildCcProPoolFromNative(localPool || safeBase, nativeUsage, {
            scope: 'local',
            selectedId,
            selectedEmail,
          });
        }
        if (localPool && !localConflict) {
          return {
            ...localPool,
            ccProScope: 'local',
            ccProProfileId: localPool.ccProProfileId || selectedId || null,
            ccProAccountEmail: localPool.ccProAccountEmail || selectedEmail || null,
          };
        }
        return buildUnmatchedCcProPool(localPool || safeBase, {
          scope: 'local',
          status: 'error',
          error: tr('本机账号已切换，请点 ↻ 刷新拉取新账号额度'),
          profileId: selectedId,
          email: selectedEmail,
        });
      }

      // 3) 本机未读取到选中账号 ID 时：使用本机直采或本机原生快照，绝不拿远端账号冒充
      if (localPool) {
        if (!localPool.available && nativeMatchesScope && nativeUsage.status === 'ok' && (nativeUsage.h5 || nativeUsage.weekly)) {
          return buildCcProPoolFromNative(localPool, nativeUsage, { scope: 'local' });
        }
        return { ...localPool, ccProScope: 'local' };
      }
      if (nativeMatchesScope) {
        return buildCcProPoolFromNative(safeBase, nativeUsage, { scope: 'local' });
      }
      return safeBase || buildUnmatchedCcProPool(null, { scope: 'local', status: 'no_credentials' });
    }

    // 无明确环境上下文时：若当前池自带多账号目录且存在 active 账号，按 active 对齐；否则保持原池
    if (safeBase && Array.isArray(safeBase.ccProAccounts) && safeBase.ccProAccounts.length > 0 && !safeBase.ccProAccountEmail) {
      const activeAcc = safeBase.ccProAccounts.find((acc) => acc.active);
      if (activeAcc) {
        return buildCcProPoolFromAccount(safeBase, activeAcc, {
          scope: safeBase.ccProScope || 'remote',
          source: safeBase.ccProSource || 'remote-cc-pro',
        });
      }
    }
    return safeBase;
  }

  /**
   * 格式化 CC Pro 账号展示标识（如 "TW · alice" / "本机 · bob" / "系统默认"），无任何硬编码账号信息
   */
  function formatCcProAccountBadge(pool) {
    if (!pool || typeof pool !== 'object' || pool.id !== 'cc-pro') return null;
    const isSystemDefault = Boolean(pool.ccProSystemDefault);
    const email = cleanIdent(pool.ccProAccountEmail);
    const region = cleanIdent(pool.ccProAccountRegion).toUpperCase();
    const profileId = cleanIdent(pool.ccProProfileId);
    const scope = cleanIdent(pool.ccProScope).toLowerCase();
    const scopeText = scope === 'remote' ? tr('远端') : scope === 'local' ? tr('本机') : '';

    let text = '';
    if (isSystemDefault) {
      text = tr('系统默认');
    } else if (pool.codedAccount && (email || profileId)) {
      text = tr('{0}账号 {1}', region ? region + ' · ' : '', (email || profileId).slice(0, 8));
    } else if (email) {
      const prefix = emailPrefix(email);
      text = region ? `${region} · ${prefix}` : prefix;
    } else if (region) {
      text = tr('{0} 账号', region);
    } else if (profileId && profileId !== 'default') {
      text = tr('账号 {0}', profileId.slice(0, 8));
    } else {
      return null;
    }

    const titleParts = [];
    if (isSystemDefault) titleParts.push(tr('当前账号：系统默认'));
    else if (pool.codedAccount) titleParts.push(text);
    else if (email) titleParts.push(tr('当前账号：{0}', email));
    else if (profileId) titleParts.push(tr('当前账号：{0}', profileId));
    if (region) titleParts.push(tr('区域 {0}', region));
    if (scopeText) titleParts.push(tr('{0}环境', scopeText));
    if (pool.ccProSource === 'orca-native') titleParts.push(tr('Orca 实时同步'));
    else if (pool.ccProSource === 'remote-cc-pro') titleParts.push(tr('云端遥测'));
    else if (pool.ccProSource === 'local-oauth') titleParts.push(tr('本机直采'));

    const tone = !pool.available
      ? ['unauthorized', 'token_expired', 'no_credentials', 'proxy_required'].includes(pool.ccProStatus)
        ? 'warn'
        : 'muted'
      : 'ok';

    return {
      text,
      scopeText,
      title: titleParts.join(' · '),
      tone,
    };
  }

  /**
   * 计算余额池或窗口池的紧凑状态标签（充裕 / 适中 / 紧张 / 离线）
   */
  function resolvePoolStatusTag(pool) {
    if (!pool || typeof pool !== 'object') {
      return { text: tr('离线'), tone: 'warn' };
    }
    if (pool.kind === 'balance') {
      const balVal = typeof pool.balanceValue === 'number' && Number.isFinite(pool.balanceValue)
        ? pool.balanceValue
        : null;
      if (balVal === null) {
        if (!pool.available && formatCost7dAmount(pool) === null) {
          return { text: tr('离线'), tone: 'warn' };
        }
        return pool.available ? { text: tr('在线'), tone: 'ok' } : { text: tr('离线'), tone: 'warn' };
      }
      const isCny = isCnyCurrency(pool.currency, pool.currencySymbol, pool.balanceDisplay);
      if (isCny) {
        if (balVal >= 100) return { text: tr('充裕'), tone: 'ok' };
        if (balVal >= 30) return { text: tr('适中'), tone: 'warn' };
        return { text: tr('紧张'), tone: 'danger' };
      }
      if (balVal >= 20) return { text: tr('充裕'), tone: 'ok' };
      if (balVal >= 5) return { text: tr('适中'), tone: 'warn' };
      return { text: tr('紧张'), tone: 'danger' };
    }

    const h5Num = pool.h5?.remainingPct;
    const weekNum = pool.weekly?.remainingPct;
    const validNums = [h5Num, weekNum].filter((x) => typeof x === 'number' && Number.isFinite(x));
    const minPoolPct = validNums.length ? Math.min(...validNums) : null;
    if (minPoolPct === null) {
      if (pool.id === 'cc-pro') {
        if (pool.ccProStatus === 'proxy_required') return { text: tr('需代理'), tone: 'warn' };
        if (pool.ccProStatus === 'no_credentials') return { text: tr('未登录'), tone: 'warn' };
        if (pool.ccProStatus === 'token_expired' || pool.ccProStatus === 'unauthorized' || pool.ccProStatus === 'auth_error') return { text: tr('已过期'), tone: 'warn' };
        if (pool.ccProStatus === 'unreachable') return { text: tr('不可达'), tone: 'warn' };
      }
      return { text: tr('离线'), tone: 'warn' };
    }
    if (minPoolPct >= 60) return { text: tr('充裕'), tone: 'ok' };
    if (minPoolPct >= 25) return { text: tr('适中'), tone: 'warn' };
    return { text: tr('紧张'), tone: 'danger' };
  }

  /**
   * 格式化底栏遥测配额胶囊：窗口池取最紧百分比，余额池展示 缩写 + 余额（或 7 日实扣）
   */
  function formatTightestQuotaChip(pool) {
    if (pool?.kind === 'balance') {
      const short = pool.tabLabel || pool.label || pool.magpieId || 'API';
      const bal = formatBalanceAmount(pool);
      if (bal) return `${short} ${bal}`;
      const cost7d = formatCost7dAmount(pool);
      if (cost7d) return tr('{0} 7日 {1}', short, cost7d);
      return `${short} —`;
    }
    const h5Pct = pool?.available && typeof pool.h5?.remainingPct === 'number' ? pool.h5.remainingPct : null;
    const weekPct = pool?.available && typeof pool.weekly?.remainingPct === 'number' ? pool.weekly.remainingPct : null;
    if (h5Pct !== null && weekPct !== null) {
      return weekPct < h5Pct ? tr('周 {0}%', Math.round(weekPct)) : `5h ${Math.round(h5Pct)}%`;
    }
    if (h5Pct !== null) return `5h ${Math.round(h5Pct)}%`;
    if (weekPct !== null) return tr('周 {0}%', Math.round(weekPct));
    return tr('配额 —');
  }

  function formatQuotaChipTitle(pool) {
    if (pool?.kind === 'balance') {
      const title = pool.label || pool.tabLabel || pool.magpieId || 'Magpie API';
      const bal = formatBalanceAmount(pool);
      const cost7d = formatCost7dAmount(pool);
      const parts = [];
      if (bal) parts.push(tr('{0} 余额 {1}', title, bal));
      else parts.push(tr('{0} 余额暂不可用', title));
      if (cost7d) parts.push(tr('7日实扣 {0}', cost7d));
      parts.push(tr('点击查看全部配额与手动刷新'));
      return parts.join(' · ');
    }
    const accountBadge = formatCcProAccountBadge(pool);
    const parts = [];
    if (accountBadge?.title) parts.push(accountBadge.title);
    if (!pool?.available && pool?.ccProError) {
      parts.push(tr(pool.ccProError));
    }
    parts.push(tr('点击查看全部配额与手动刷新'));
    return parts.join(' · ');
  }

  function formatCost7dTooltip(pool) {
    if (!pool || pool.kind !== 'balance') return '';
    const src = pool.cost7dSource === 'provider_actual' ? tr('上游实扣账单') : tr('Magpie 7日用量统计');
    const parts = [src];
    if (typeof pool.cost7dCalls === 'number' && Number.isFinite(pool.cost7dCalls)) {
      parts.push(tr('7日 {0} 次调用', pool.cost7dCalls));
    }
    if (typeof pool.costTodayDisplay === 'string' && pool.costTodayDisplay.trim()) {
      parts.push(tr('今日消耗 {0}', pool.costTodayDisplay.trim()));
    }
    return parts.join(' · ');
  }

  /**
   * 生成试管弹窗双形态展示模型（窗口型 vs 余额型）
   */
  function buildPoolCardViewModel(pool, formatWindowTextFn) {
    const safePool = pool && typeof pool === 'object' ? pool : { id: 'gemini', kind: 'window', label: 'Gemini', available: false };
    const poolTitle = safePool.label || safePool.tabLabel || safePool.magpieId || 'Gemini';
    const providerTitle = safePool.provider || poolTitle;
    const statusTag = resolvePoolStatusTag(safePool);

    if (safePool.kind === 'balance') {
      const balText = formatBalanceAmount(safePool);
      const cost7dText = formatCost7dAmount(safePool);
      const cost7dTitle = formatCost7dTooltip(safePool);
      const unavailableText = tr('暂不可用');

      const balPct = balText
        ? statusTag.tone === 'ok'
          ? 88
          : statusTag.tone === 'warn'
          ? 52
          : 22
        : 0;

      const balCny = isCnyCurrency(safePool.currency, safePool.currencySymbol, balText);
      const costCny = isCnyCurrency(safePool.cost7dCurrency, null, cost7dText);
      const balNum = typeof safePool.balanceValue === 'number' && Number.isFinite(safePool.balanceValue) ? safePool.balanceValue : null;
      const costNum = typeof safePool.cost7dActual === 'number' && Number.isFinite(safePool.cost7dActual) ? safePool.cost7dActual : null;
      const sameCurrency = balNum !== null && balNum >= 0 && costNum !== null && costNum >= 0 && balCny === costCny;

      let costBarPct = 0;
      let costBarStyle = 'muted';
      if (sameCurrency) {
        const denom = balNum + costNum;
        costBarPct = denom > 0 && costNum > 0 ? Math.min(100, Math.max(4, Math.round((costNum / denom) * 1000) / 10)) : 0;
        costBarStyle = 'ratio';
      } else if (cost7dText) {
        // 异币种（如 ¥ 余额配 $ 实扣）展示低饱和轻量指示条，绝不误算比例
        costBarPct = 28;
        costBarStyle = 'cross';
      }

      const callsNote =
        typeof safePool.cost7dCalls === 'number' && Number.isFinite(safePool.cost7dCalls)
          ? tr('{0} 次调用', safePool.cost7dCalls)
          : '';

      return {
        mode: 'balance',
        poolTitle,
        providerTitle,
        statusTag,
        kvRow1: {
          key: tr('余额 ({0})', poolTitle),
          value: balText ?? unavailableText,
          title: balText ? tr('{0} 当前余额 {1}', providerTitle, balText) : tr('{0} 余额暂不可用', providerTitle),
        },
        kvRow2: {
          key: tr('7日实扣 ({0})', poolTitle),
          value: cost7dText ?? (safePool.available ? '—' : unavailableText),
          title: cost7dTitle,
        },
        barRow1: {
          label: tr('当前余额'),
          value: balText ?? unavailableText,
          subValue: '',
          pct: balPct,
          barStyle: balText ? statusTag.tone : 'muted',
          title: balText ? tr('{0} 当前余额 {1}', providerTitle, balText) : '',
        },
        barRow2: {
          label: tr('7日实扣'),
          value: cost7dText ?? '—',
          subValue: callsNote,
          pct: costBarPct,
          barStyle: costBarStyle,
          title: cost7dTitle,
        },
      };
    }

    const fmtWin = typeof formatWindowTextFn === 'function' ? formatWindowTextFn : () => '—';
    const unavailLabel = safePool.ccProStatus === 'proxy_required' ? tr('需配置代理') : tr('暂不可用');
    const h5Str = safePool.available ? fmtWin(safePool.h5) : unavailLabel;
    const weekStr = safePool.available ? fmtWin(safePool.weekly) : unavailLabel;
    const h5Num = typeof safePool.h5?.remainingPct === 'number' ? Math.max(0, Math.min(100, safePool.h5.remainingPct)) : 0;
    const weekNum = typeof safePool.weekly?.remainingPct === 'number' ? Math.max(0, Math.min(100, safePool.weekly.remainingPct)) : 0;
    const accountBadge = formatCcProAccountBadge(safePool);
    const ccProNote = [accountBadge?.title || '', tr(safePool.ccProError || '')].filter(Boolean).join(' · ');

    return {
      mode: 'window',
      poolTitle,
      providerTitle,
      statusTag,
      accountBadge,
      kvRow1: {
        key: tr('5h 配额 ({0})', poolTitle),
        value: h5Str,
        title: ccProNote,
      },
      kvRow2: {
        key: tr('周配额 ({0})', poolTitle),
        value: weekStr,
        title: ccProNote,
      },
      barRow1: {
        label: tr('5h窗口'),
        value: h5Str,
        subValue: '',
        pct: h5Num,
        barStyle: 'window',
        title: ccProNote,
      },
      barRow2: {
        label: tr('周额度'),
        value: weekStr,
        subValue: '',
        pct: weekNum,
        barStyle: 'window',
        title: ccProNote,
      },
    };
  }

  return {
    CORE_POOL_ORDER,
    normalizePoolOrder,
    listOrderedPools,
    resolveActivePoolId,
    resolveEffectiveCcProPool,
    resolveCodedPool,
    formatCcProAccountBadge,
    resolvePoolStatusTag,
    formatTightestQuotaChip,
    formatQuotaChipTitle,
    formatCost7dTooltip,
    buildPoolCardViewModel,
  };
});
