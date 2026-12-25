// ============================================================================
// Orca Obsidian Prism — Compact 压缩顾问纯逻辑引擎（Node / 浏览器共用）
// 依据各模型实测自动压缩红线（Gemini 1M 约 512k / Codex 约 425k / Claude 200k 约 160k）
// 提供两级提醒（温和 / 强烈）、运行态静默、热缓存 >=90% 保护、每会话独立暂缓 +100k 与草稿防覆盖决策。
// ============================================================================
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === 'object') {
    root.__orcaPrismCompactAdvisor = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';
  const { tr } = globalThis.__orcaPrismI18n;

  const SNOOZE_STEP_TOKENS = 100_000;
  const HOT_CACHE_THRESHOLD = 90;

  /**
   * 紧凑格式化 token 数量（如 512000 -> 512k，68400 -> 68.4k）
   */
  function formatCompactTokens(tokens) {
    const n = Number(tokens);
    if (!Number.isFinite(n) || n <= 0) return '0';
    if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(2)}M`;
    if (n >= 100_000) return `${Math.round(n / 1_000)}k`;
    if (n >= 1_000) return `${+(n / 1_000).toFixed(1)}k`;
    return String(Math.round(n));
  }

  /**
   * 按模型与窗口容量解析默认上下文窗口上限（支持 Claude 200k / 1M、Codex、Gemini、DeepSeek）
   */
  function resolveDefaultContextWindow({ modelRaw = '', modelName = '', agent = '', maxTokens = 0 } = {}) {
    const explicit = Number(maxTokens);
    if (Number.isFinite(explicit) && explicit >= 10_000) return Math.round(explicit);
    const model = String(modelRaw || modelName || '').trim().toLowerCase();
    const ag = String(agent || '').trim().toLowerCase();

    if (/\[1m\]|\b1m\b/.test(model)) return 1_000_000;
    if (/\b(?:deepseek)\b/.test(model)) return 128_000;
    if (/\b(?:codex|gpt|o1|o3|o4)\b/.test(model) || (!ag.includes('antigravity') && (ag.includes('codex') || ag.includes('openai')))) {
      return /\bgpt-5\b/.test(model) ? 400_000 : 475_000;
    }
    if (/\b(?:claude|opus|sonnet|haiku|fable)\b/.test(model) || (ag.includes('claude') && !ag.includes('antigravity'))) {
      // 官方 Claude Code Opus 5.5 默认 1M 窗口；AGY 与 Sonnet/Haiku/Fable 默认 200k
      if (!ag.includes('antigravity') && ag !== 'agy' && /\bopus\b/.test(model)) {
        return 1_000_000;
      }
      return 200_000;
    }
    if (/\b(?:gemini|neon|carbon|hydrogen|helium|argon|orchestrator)\b/.test(model) || ag.includes('antigravity') || ag === 'agy') {
      return 1_000_000;
    }
    return 200_000;
  }

  /**
   * 按模型与窗口容量解析自动压缩红线与两级提醒阈值
   * - Gemini (1M 窗口)：自动线 512k | 温和 320k | 强烈 440k
   * - Codex / GPT (475k~500k)：自动线 425k | 温和 240k | 强烈 340k
   * - Claude (200k 窗口)：自动线 160k | 温和 110k | 强烈 140k
   * - Claude (1M 窗口)：按 80% / 50% / 68% -> 自动线 800k | 温和 500k | 强烈 680k
   */
  function resolveCompactThresholds({ modelRaw = '', modelName = '', agent = '', maxTokens = 0 } = {}) {
    const model = String(modelRaw || modelName || '').trim().toLowerCase();
    const ag = String(agent || '').trim().toLowerCase();
    let limit = Number.isFinite(Number(maxTokens)) && Number(maxTokens) > 0 ? Number(maxTokens) : 0;
    if (limit === 0 && /\[1m\]|\b1m\b/.test(model)) limit = 1_000_000;

    const isClaudeModel = /\b(?:claude|opus|sonnet|haiku|fable)\b/.test(model);
    const isCodexModel = /\b(?:codex|gpt|o1|o3|o4)\b/.test(model);
    const isGeminiModel = /\b(?:gemini|neon|carbon|hydrogen|helium|argon|orchestrator)\b/.test(model);

    if (isClaudeModel || (!isCodexModel && !isGeminiModel && ag.includes('claude'))) {
      if (limit === 0 && !ag.includes('antigravity') && ag !== 'agy' && /\bopus\b/.test(model)) {
        limit = 1_000_000;
      }
      if (limit >= 600_000) {
        const autoLine = Math.round(limit * 0.8);
        return {
          family: 'claude',
          autoLine,
          warnAt: Math.round(limit * 0.5),
          urgentAt: Math.round(limit * 0.68),
          label: `~${formatCompactTokens(autoLine)}`,
        };
      }
      return {
        family: 'claude',
        autoLine: 160_000,
        warnAt: 110_000,
        urgentAt: 140_000,
        label: '~160k',
      };
    }

    if (isCodexModel || (!isGeminiModel && (ag.includes('codex') || ag.includes('openai')))) {
      return {
        family: 'codex',
        autoLine: 425_000,
        warnAt: 240_000,
        urgentAt: 340_000,
        label: '~425k',
      };
    }

    if (isGeminiModel || ag.includes('antigravity') || ag === 'agy') {
      return {
        family: 'gemini',
        autoLine: 512_000,
        warnAt: 320_000,
        urgentAt: 440_000,
        label: '~512k',
      };
    }

    const base = limit > 0 ? limit : 200_000;
    const autoLine = Math.round(base * 0.8);
    return {
      family: 'generic',
      autoLine,
      warnAt: Math.round(base * 0.5),
      urgentAt: Math.round(base * 0.68),
      label: `~${formatCompactTokens(autoLine)}`,
    };
  }

  /**
   * 按 sessionId 隔离的内存暂缓表（单会话暂缓 +100k，换会话绝不串扰）
   */
  function createSnoozeStore() {
    const map = new Map();
    return {
      get(sessionKey) {
        if (!sessionKey) return null;
        return map.get(String(sessionKey)) || null;
      },
      snooze(sessionKey, usedTokens, thresholds, stepTokens = SNOOZE_STEP_TOKENS) {
        const key = String(sessionKey || 'default');
        const used = Math.max(0, Number(usedTokens) || 0);
        const step = Math.max(10_000, Number(stepTokens) || SNOOZE_STEP_TOKENS);
        const prev = map.get(key) || { offsetTokens: 0, untilTokens: 0 };
        const nextOffset = prev.offsetTokens + step;
        const baseWarn = Number(thresholds?.warnAt) || 0;
        const nextUntil = Math.max(prev.untilTokens + step, used + step, baseWarn + nextOffset);
        const next = { offsetTokens: nextOffset, untilTokens: nextUntil };
        map.set(key, next);
        return next;
      },
      clear(sessionKey) {
        if (sessionKey) map.delete(String(sessionKey));
      },
      clearAll() {
        map.clear();
      },
      size() {
        return map.size;
      },
    };
  }

  /**
   * 评估当前可见会话的 Compact 压缩顾问状态与文案
   */
  function evaluateCompactAdvice({
    enabled = true,
    usedTokens = 0,
    maxTokens = 0,
    modelRaw = '',
    modelName = '',
    agent = '',
    hasContextData = false,
    isWorking = false,
    cacheHitPct = null,
    snoozeUntilTokens = 0,
    snoozeOffsetTokens = 0,
  } = {}) {
    const thresholds = resolveCompactThresholds({ modelRaw, modelName, agent, maxTokens });
    const used = Math.max(0, Number(usedTokens) || 0);
    const remainingToAuto = thresholds.autoLine - used;
    const refLabel = tr('距自动压缩 ({0})', thresholds.label);

    if (!enabled) {
      return {
        enabled: false,
        hasContextData: Boolean(hasContextData),
        thresholds,
        usedTokens: used,
        remainingToAuto,
        rawLevel: 'off',
        level: 'off',
        snoozed: false,
        isWorking: Boolean(isWorking),
        hotCache: false,
        showBanner: false,
        pillTone: 'normal',
        refTone: 'ok',
        refLabel,
        refValue: '',
        bannerTitle: '',
        bannerText: '',
        pillTooltip: '',
      };
    }

    if (!hasContextData || used <= 0) {
      return {
        enabled: true,
        hasContextData: Boolean(hasContextData),
        thresholds,
        usedTokens: used,
        remainingToAuto: thresholds.autoLine,
        rawLevel: 'ok',
        level: 'ok',
        snoozed: false,
        isWorking: Boolean(isWorking),
        hotCache: false,
        showBanner: false,
        pillTone: 'normal',
        refTone: 'ok',
        refLabel,
        refValue: tr('还剩 {0}', formatCompactTokens(thresholds.autoLine)),
        bannerTitle: '',
        bannerText: '',
        pillTooltip: tr('距自动压缩 ({0}) 还剩 {1}', thresholds.label, formatCompactTokens(thresholds.autoLine)),
      };
    }

    const rawLevel = used >= thresholds.urgentAt ? 'urgent' : used >= thresholds.warnAt ? 'warn' : 'ok';
    const snoozeFloor = Math.max(
      Number.isFinite(Number(snoozeUntilTokens)) ? Number(snoozeUntilTokens) : 0,
      Number.isFinite(Number(snoozeOffsetTokens)) && Number(snoozeOffsetTokens) > 0
        ? thresholds.warnAt + Number(snoozeOffsetTokens)
        : 0
    );
    const snoozed = rawLevel !== 'ok' && snoozeFloor > 0 && used < snoozeFloor;
    const effectiveLevel = snoozed ? 'ok' : rawLevel;
    const working = Boolean(isWorking);
    const hotCache = Number.isFinite(Number(cacheHitPct)) && Number(cacheHitPct) >= HOT_CACHE_THRESHOLD;
    // 运行态静默：正在流式输出/执行工具时不弹强提示文案，仅更新参考线数值颜色
    const showBanner = !working && !snoozed && (effectiveLevel === 'warn' || effectiveLevel === 'urgent');
    const pillTone = showBanner ? effectiveLevel : 'normal';
    const refTone = rawLevel;

    const refValue =
      remainingToAuto > 0 ? tr('还剩 {0}', formatCompactTokens(remainingToAuto)) : tr('已触及红线');

    let bannerTitle = '';
    let bannerText = '';
    if (showBanner) {
      if (effectiveLevel === 'urgent') {
        bannerTitle = tr('即将触发自动压缩');
        bannerText =
          remainingToAuto > 0
            ? tr('距自动压缩（{0}）仅剩 {1}，建议立即 /compact', thresholds.label, formatCompactTokens(remainingToAuto))
            : tr('已接近或超过自动压缩线（{0}），建议立即 /compact', thresholds.label);
      } else if (hotCache) {
        bannerTitle = tr('上下文偏高 · 热缓存保护');
        bannerText = tr('缓存仍热（{0}%），建议当前子任务完成后再 /compact', Number(cacheHitPct).toFixed(1));
      } else {
        bannerTitle = tr('可择机整理上下文');
        bannerText = tr('距自动压缩（{0}）还剩 {1}，空闲时可主动 /compact', thresholds.label, formatCompactTokens(remainingToAuto));
      }
    }

    const pillTooltip =
      showBanner && bannerText
        ? `${refLabel} ${refValue} · ${bannerText}`
        : `${refLabel} ${refValue}`;

    return {
      enabled: true,
      hasContextData: true,
      thresholds,
      usedTokens: used,
      remainingToAuto,
      rawLevel,
      level: effectiveLevel,
      snoozed,
      isWorking: working,
      hotCache,
      showBanner,
      pillTone,
      refTone,
      refLabel,
      refValue,
      bannerTitle,
      bannerText,
      pillTooltip,
    };
  }

  /**
   * 草稿保护决策：输入框为空时安全填入 /compact（绝不自动发送）；已有未发草稿时改为复制，防覆盖
   */
  function decideCompactFillAction(existingDraftText) {
    const trimmed = String(existingDraftText || '').replace(/\u200B/g, '').trim();
    if (!trimmed) {
      return { action: 'insert', text: '/compact', toast: tr('已填入 /compact') };
    }
    if (trimmed === '/compact') {
      return { action: 'focus-only', text: '/compact', toast: tr('已就绪 /compact') };
    }
    return { action: 'copy', text: '/compact', toast: tr('已复制 /compact') };
  }

  return {
    SNOOZE_STEP_TOKENS,
    HOT_CACHE_THRESHOLD,
    formatCompactTokens,
    resolveDefaultContextWindow,
    resolveCompactThresholds,
    createSnoozeStore,
    evaluateCompactAdvice,
    decideCompactFillAction,
  };
});
