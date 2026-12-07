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

  const CORE_POOL_ORDER = ['gemini', 'claude', 'codex'];

  // 通用模型族与规格词：禁止作为 Magpie 余额池的独立命中词，避免裸 AGY Claude/Gemini 串池
  const GENERIC_MODEL_TOKENS = new Set([
    'claude', 'opus', 'sonnet', 'haiku', 'fable',
    'codex', 'gpt', 'openai', 'o1', 'o3', 'o4',
    'gemini', 'neon', 'carbon', 'hydrogen', 'argon', 'flash', 'orchestrator',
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
    if (/\b(gemini|neon|carbon|hydrogen|argon|flash|orchestrator)\b|编排/.test(rawModel)) {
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

  /**
   * 计算余额池或窗口池的紧凑状态标签（充裕 / 适中 / 紧张 / 离线）
   */
  function resolvePoolStatusTag(pool) {
    if (!pool || typeof pool !== 'object') {
      return { text: '离线', tone: 'warn' };
    }
    if (pool.kind === 'balance') {
      const balVal = typeof pool.balanceValue === 'number' && Number.isFinite(pool.balanceValue)
        ? pool.balanceValue
        : null;
      if (balVal === null) {
        if (!pool.available && formatCost7dAmount(pool) === null) {
          return { text: '离线', tone: 'warn' };
        }
        return pool.available ? { text: '在线', tone: 'ok' } : { text: '离线', tone: 'warn' };
      }
      const isCny = isCnyCurrency(pool.currency, pool.currencySymbol, pool.balanceDisplay);
      if (isCny) {
        if (balVal >= 100) return { text: '充裕', tone: 'ok' };
        if (balVal >= 30) return { text: '适中', tone: 'warn' };
        return { text: '紧张', tone: 'danger' };
      }
      if (balVal >= 20) return { text: '充裕', tone: 'ok' };
      if (balVal >= 5) return { text: '适中', tone: 'warn' };
      return { text: '紧张', tone: 'danger' };
    }

    const h5Num = pool.h5?.remainingPct;
    const weekNum = pool.weekly?.remainingPct;
    const validNums = [h5Num, weekNum].filter((x) => typeof x === 'number' && Number.isFinite(x));
    const minPoolPct = validNums.length ? Math.min(...validNums) : null;
    if (minPoolPct === null) {
      if (pool.id === 'cc-pro') {
        if (pool.ccProStatus === 'proxy_required') return { text: '需代理', tone: 'warn' };
        if (pool.ccProStatus === 'no_credentials') return { text: '未登录', tone: 'warn' };
        if (pool.ccProStatus === 'token_expired' || pool.ccProStatus === 'unauthorized') return { text: '已过期', tone: 'warn' };
        if (pool.ccProStatus === 'unreachable') return { text: '不可达', tone: 'warn' };
      }
      return { text: '离线', tone: 'warn' };
    }
    if (minPoolPct >= 60) return { text: '充裕', tone: 'ok' };
    if (minPoolPct >= 25) return { text: '适中', tone: 'warn' };
    return { text: '紧张', tone: 'danger' };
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
      if (cost7d) return `${short} 7日 ${cost7d}`;
      return `${short} —`;
    }
    const h5Pct = pool?.available && typeof pool.h5?.remainingPct === 'number' ? pool.h5.remainingPct : null;
    const weekPct = pool?.available && typeof pool.weekly?.remainingPct === 'number' ? pool.weekly.remainingPct : null;
    if (h5Pct !== null && weekPct !== null) {
      return weekPct < h5Pct ? `周 ${Math.round(weekPct)}%` : `5h ${Math.round(h5Pct)}%`;
    }
    if (h5Pct !== null) return `5h ${Math.round(h5Pct)}%`;
    if (weekPct !== null) return `周 ${Math.round(weekPct)}%`;
    return '配额 —';
  }

  function formatQuotaChipTitle(pool) {
    if (pool?.kind === 'balance') {
      const title = pool.label || pool.tabLabel || pool.magpieId || 'Magpie API';
      const bal = formatBalanceAmount(pool);
      const cost7d = formatCost7dAmount(pool);
      const parts = [];
      if (bal) parts.push(`${title} 余额 ${bal}`);
      else parts.push(`${title} 余额暂不可用`);
      if (cost7d) parts.push(`7日实扣 ${cost7d}`);
      parts.push('点击查看全部配额与手动刷新');
      return parts.join(' · ');
    }
    if (!pool?.available && pool?.ccProError) {
      return `${pool.ccProError} · 点击查看全部配额与手动刷新`;
    }
    return '点击查看全部配额与手动刷新';
  }

  function formatCost7dTooltip(pool) {
    if (!pool || pool.kind !== 'balance') return '';
    const src = pool.cost7dSource === 'provider_actual' ? '上游实扣账单' : 'Magpie 7日用量统计';
    const parts = [src];
    if (typeof pool.cost7dCalls === 'number' && Number.isFinite(pool.cost7dCalls)) {
      parts.push(`7日 ${pool.cost7dCalls} 次调用`);
    }
    if (typeof pool.costTodayDisplay === 'string' && pool.costTodayDisplay.trim()) {
      parts.push(`今日消耗 ${pool.costTodayDisplay.trim()}`);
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
      const unavailableText = '暂不可用';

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
          ? `${safePool.cost7dCalls} 次调用`
          : '';

      return {
        mode: 'balance',
        poolTitle,
        providerTitle,
        statusTag,
        kvRow1: {
          key: `余额 (${poolTitle})`,
          value: balText ?? unavailableText,
          title: balText ? `${providerTitle} 当前余额 ${balText}` : `${providerTitle} 余额暂不可用`,
        },
        kvRow2: {
          key: `7日实扣 (${poolTitle})`,
          value: cost7dText ?? (safePool.available ? '—' : unavailableText),
          title: cost7dTitle,
        },
        barRow1: {
          label: '当前余额',
          value: balText ?? unavailableText,
          subValue: '',
          pct: balPct,
          barStyle: balText ? statusTag.tone : 'muted',
          title: balText ? `${providerTitle} 当前余额 ${balText}` : '',
        },
        barRow2: {
          label: '7日实扣',
          value: cost7dText ?? '—',
          subValue: callsNote,
          pct: costBarPct,
          barStyle: costBarStyle,
          title: cost7dTitle,
        },
      };
    }

    const fmtWin = typeof formatWindowTextFn === 'function' ? formatWindowTextFn : () => '—';
    const unavailLabel = safePool.ccProStatus === 'proxy_required' ? '需配置代理' : '暂不可用';
    const h5Str = safePool.available ? fmtWin(safePool.h5) : unavailLabel;
    const weekStr = safePool.available ? fmtWin(safePool.weekly) : unavailLabel;
    const h5Num = typeof safePool.h5?.remainingPct === 'number' ? Math.max(0, Math.min(100, safePool.h5.remainingPct)) : 0;
    const weekNum = typeof safePool.weekly?.remainingPct === 'number' ? Math.max(0, Math.min(100, safePool.weekly.remainingPct)) : 0;
    const ccProNote = safePool.ccProError || '';

    return {
      mode: 'window',
      poolTitle,
      providerTitle,
      statusTag,
      kvRow1: {
        key: `5h 配额 (${poolTitle})`,
        value: h5Str,
        title: ccProNote,
      },
      kvRow2: {
        key: `周配额 (${poolTitle})`,
        value: weekStr,
        title: ccProNote,
      },
      barRow1: {
        label: '5h窗口',
        value: h5Str,
        subValue: '',
        pct: h5Num,
        barStyle: 'window',
        title: ccProNote,
      },
      barRow2: {
        label: '周额度',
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
    resolvePoolStatusTag,
    formatTightestQuotaChip,
    formatQuotaChipTitle,
    formatCost7dTooltip,
    buildPoolCardViewModel,
  };
});
