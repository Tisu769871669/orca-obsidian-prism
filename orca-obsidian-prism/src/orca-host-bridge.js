// ============================================================================
// Orca Obsidian Prism — Orca 宿主桥接层（React Fiber 会话选项桥 + 2D/3D 元素周期表适配）
// 职责：
//   1. 在 upstream-client.js 加载前关闭其 Antigravity 自动启动钩子；
//   2. 从 Orca 可见聊天窗 React Fiber 读取真实 sessionOptionsSurface（模型、推理强度、上下文、运行态、Agent）；
//   3. 为上游 vendor/periodic-picker/* 提供标准 __agPeriodicMockHost 桥接，实现点选元素键帽真实切换 Orca 模型；
//   4. 管理 2D 扁平周期表与 3D WebGL2 机械键盘模式无损热切换与一键模式切换胶囊。
// ============================================================================
(function (G) {
  'use strict';
  const { tr, later } = globalThis.__orcaPrismI18n;

  // 必须在 vendor/effort-slider/upstream-client.js 加载前声明，防止挂载 Antigravity 独占监听器
  G.__agCodexEffortSliderDisableAutoBoot = true;

  const MODE_SWITCH_ATTR = 'data-orca-pp-mode-switch';
  const TRIGGER_MARK_ATTR = 'data-ag-pp-trigger';
  // 兼容旧版「搜索模型… / Search model...」与新版「搜索所有模型和智能体… / Search all models and agents...」
  const MODEL_SEARCH_TEXT_RE = /搜索.*模型|search.*model/i;

  function findModelSelectorSearchInput(scope = document) {
    if (!scope || typeof scope.querySelectorAll !== 'function') return null;
    for (const input of scope.querySelectorAll('input')) {
      const ph = input.getAttribute?.('placeholder') || input.placeholder || '';
      const aria = input.getAttribute?.('aria-label') || '';
      if (MODEL_SEARCH_TEXT_RE.test(ph) || MODEL_SEARCH_TEXT_RE.test(aria)) {
        return input;
      }
    }
    return null;
  }

  const EFFORT_CANONICAL_LABELS = {
    adaptive: 'Adaptive',
    auto: 'Auto',
    off: 'Off',
    minimal: 'Minimal',
    low: 'Low',
    medium: 'Medium',
    high: 'High',
    xhigh: 'Extra',
    max: 'Max',
  };

  const EFFORT_ZH_LABELS = {
    adaptive: later('自适应'),
    auto: later('自动'),
    off: later('关闭'),
    minimal: later('极低'),
    low: later('低'),
    medium: later('中'),
    high: later('高'),
    xhigh: later('超高'),
    max: later('极高'),
  };

  const EFFORT_SORT_RANK = {
    adaptive: 0,
    auto: 1,
    off: 2,
    minimal: 3,
    low: 4,
    medium: 5,
    high: 6,
    xhigh: 7,
    max: 8,
  };

  function isVisibleElement(el) {
    if (!el || !el.isConnected) return false;
    const rect = el.getBoundingClientRect?.();
    if (!rect || rect.width < 8 || rect.height < 8) return false;
    const cs = getComputedStyle(el);
    return cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) > 0.05;
  }

  /**
   * 标准化推理强度键名（支持中英文与自适应）
   */
  function normalizeEffortKey(raw) {
    const s = String(raw || '')
      .trim()
      .toLowerCase()
      .replace(/[\s_-]+/g, '');
    if (!s) return '';
    if (s === 'adaptive' || s === '自适应' || s === '自適應') return 'adaptive';
    if (s === 'auto' || s === '自动' || s === '自動') return 'auto';
    if (s === 'off' || s === 'none' || s === 'disabled' || s === '关闭') return 'off';
    if (s === 'minimal' || s === 'min' || s === '极低' || s === '最低') return 'minimal';
    if (s === 'low' || s === '低') return 'low';
    if (s === 'medium' || s === 'med' || s === '中' || s === '中等') return 'medium';
    if (s === 'high' || s === '高') return 'high';
    if (s === 'xhigh' || s === 'extrahigh' || s === 'extra' || s === '超高' || s === '极高') return 'xhigh';
    if (s === 'max' || s === '最大' || s === '最高') return 'max';
    return s;
  }

  /**
   * 判断选项是否为「自适应」（若存在自适应，必须排在第一位）
   */
  function isAdaptiveChoice(choice) {
    if (!choice) return false;
    const val = normalizeEffortKey(choice.value ?? choice.effort ?? choice.id ?? '');
    const lbl = normalizeEffortKey(choice.label ?? '');
    return val === 'adaptive' || lbl === 'adaptive';
  }

  /**
   * 对推理强度选项排序：若存在「自适应」强制置顶第一位，其余按强度从低到高有序排列
   */
  function sortEffortChoicesAdaptiveFirst(choices) {
    if (!Array.isArray(choices) || !choices.length) return [];
    return choices
      .map((ch, idx) => ({
        raw: ch,
        value: String(ch?.value ?? ch?.effort ?? ch?.id ?? ''),
        key: normalizeEffortKey(ch?.value ?? ch?.effort ?? ch?.label ?? ''),
        label: String(ch?.label ?? ch?.value ?? ''),
        adaptive: isAdaptiveChoice(ch),
        idx,
      }))
      .sort((a, b) => {
        if (a.adaptive !== b.adaptive) return a.adaptive ? -1 : 1;
        const ra = EFFORT_SORT_RANK[a.key] ?? 50;
        const rb = EFFORT_SORT_RANK[b.key] ?? 50;
        if (ra !== rb) return ra - rb;
        return a.idx - b.idx;
      });
  }

  /**
   * 查找当前可见的 Orca 主聊天 Composer 卡片（严格排除隐藏标签页和右侧评论框）
   */
  function findVisibleComposerCard(doc = document) {
    const nativeCards = doc.querySelectorAll('.native-chat-composer-card');
    for (const card of nativeCards) {
      if (isVisibleElement(card)) return card;
    }
    return null;
  }

  /**
   * 查找当前可见的 Orca 模型选择按钮
   */
  function findVisibleModelButton(scope = document) {
    const selectors = [
      '[data-composer-control="model"] button:not(.op-ctx-trigger)',
      'button[aria-label^="模型 "]',
      'button[aria-label^="Model "]',
    ];
    for (const sel of selectors) {
      const list = scope.querySelectorAll?.(sel) || [];
      for (const btn of list) {
        if (btn.closest?.('[data-orca-prism-ignore="1"], .op-telemetry-strip')) continue;
        if (isVisibleElement(btn)) return btn;
      }
    }
    return null;
  }

  /**
   * 查找当前可见的 Orca 对话主视口容器（.native-chat-appearance）
   */
  function findVisibleChatPane(doc = document) {
    const panes = doc.querySelectorAll('.native-chat-appearance');
    for (const pane of panes) {
      if (isVisibleElement(pane)) return pane;
    }
    return null;
  }

  /**
   * 读取元素挂载的当前活跃 React Fiber 节点
   */
  function getReactFiber(el) {
    if (!el || typeof el !== 'object') return null;
    const keys = Object.keys(el);
    let raw = null;
    for (let i = 0; i < keys.length; i += 1) {
      if (keys[i].startsWith('__reactFiber$') || keys[i].startsWith('__reactInternalInstance$')) {
        raw = el[keys[i]];
        break;
      }
    }
    if (!raw) return null;
    if (raw.alternate) {
      let root = raw;
      for (let g = 0; root.return && g < 80; g += 1) root = root.return;
      if (root?.stateNode?.current && root.stateNode.current !== root) return raw.alternate;
    }
    return raw;
  }

  /**
   * 从 Orca 模型按钮沿 React Fiber 向上提取完整会话选项接口与上下文遥测
   */
  function readOrcaFiberState(anchorBtn) {
    const btn = anchorBtn && anchorBtn.isConnected ? anchorBtn : findVisibleModelButton(document);
    if (!btn) return null;
    let fiber = getReactFiber(btn);
    if (!fiber) return null;

    let surface = null;
    let snapshot = null;
    let bsProps = null;
    let popoverOnOpenChange = null;
    let popoverOpen = false;
    let agent = '';
    let contextUsage = null;
    let isWorking = false;
    let sessionId = '';
    let tabId = '';
    let roomId = '';
    let botGroup = '';
    let worktreePath = '';
    let runtimeEnvironmentId = null;
    let attachmentEnvironmentId = '';
    let providerSessionId = '';
    let conversationName = '';
    let botName = '';

    const extractProviderId = (val, { allowBare = false } = {}) => {
      if (!val) return '';
      if (G.__orcaPrismStreamTelemetry?.extractProviderSessionId) {
        return G.__orcaPrismStreamTelemetry.extractProviderSessionId(val, { allowBare });
      }
      const s = String(val);
      const m = /(?:^|[:/]|%3A)p(?:%3A|:)([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(s);
      return m ? m[1].toLowerCase() : '';
    };

    for (let step = 0; fiber && step < 58; step += 1, fiber = fiber.return) {
      const p = fiber.memoizedProps;
      if (!p || typeof p !== 'object') continue;

      if (!popoverOnOpenChange && typeof p.onOpenChange === 'function' && 'open' in p) {
        popoverOnOpenChange = p.onOpenChange;
        popoverOpen = Boolean(p.open);
      }
      if (!bsProps && typeof p.onSet === 'function' && p.model && Array.isArray(p.options)) {
        bsProps = p;
        if (typeof p.isWorking === 'boolean') isWorking = p.isWorking;
      }
      if (!surface && p.surface && typeof p.surface.setOption === 'function') {
        surface = p.surface;
        snapshot = typeof p.surface.getSnapshot === 'function' ? p.surface.getSnapshot() : p.snapshot;
      }
      if (!surface && p.sessionOptionsSurface && typeof p.sessionOptionsSurface.setOption === 'function') {
        surface = p.sessionOptionsSurface;
        snapshot =
          typeof p.sessionOptionsSurface.getSnapshot === 'function'
            ? p.sessionOptionsSurface.getSnapshot()
            : p.sessionOptionsSnapshot;
      }
      if (!agent && typeof p.agent === 'string' && p.agent) {
        agent = p.agent;
      }
      if (!agent && typeof p.provider === 'string' && p.provider) {
        agent = p.provider;
      }
      if (!agent && typeof p.engine === 'string' && p.engine) {
        agent = p.engine;
      }
      if (!contextUsage && p.contextUsage && typeof p.contextUsage === 'object') {
        contextUsage = p.contextUsage;
      }
      if (!providerSessionId && p.providerSession) {
        providerSessionId = extractProviderId(p.providerSession, { allowBare: true });
      }
      if (!providerSessionId && typeof p.providerSessionId === 'string' && p.providerSessionId) {
        providerSessionId = extractProviderId(p.providerSessionId, { allowBare: true });
      }
      if (!attachmentEnvironmentId && typeof p.attachmentEnvironmentId === 'string' && p.attachmentEnvironmentId) {
        attachmentEnvironmentId = p.attachmentEnvironmentId;
      }
      if (!sessionId && typeof p.sessionId === 'string' && p.sessionId) {
        sessionId = p.sessionId;
      }
      if (!tabId && typeof p.tabId === 'string' && p.tabId) {
        tabId = p.tabId;
      }
      if (!tabId && typeof p.terminalTabId === 'string' && p.terminalTabId) {
        tabId = p.terminalTabId;
      }
      if (typeof p.isWorking === 'boolean' && p.isWorking) {
        isWorking = true;
      }
      if (surface && bsProps && agent && contextUsage) break;
    }

    // 从可见对话面板向上做轻量遍历，提取 sessionId / providerSessionId / conversationName / worktreePath / 远端宿主标识
    const paneEl = btn.closest?.('.native-chat-appearance') || findVisibleChatPane(document);
    let paneFiber = paneEl ? getReactFiber(paneEl) : null;
    for (let step = 0; paneFiber && step < 42; step += 1, paneFiber = paneFiber.return) {
      const p = paneFiber.memoizedProps;
      if (p && typeof p === 'object') {
        if (!sessionId && typeof p.sessionId === 'string' && p.sessionId) sessionId = p.sessionId;
        if (!agent && typeof p.agent === 'string' && p.agent) agent = p.agent;
        if (!agent && typeof p.provider === 'string' && p.provider) agent = p.provider;
        if (!agent && typeof p.engine === 'string' && p.engine) agent = p.engine;
        if (!agent && typeof p.fileLinkContext?.agent === 'string' && p.fileLinkContext.agent) agent = p.fileLinkContext.agent;
        if (!contextUsage && p.contextUsage && typeof p.contextUsage === 'object') contextUsage = p.contextUsage;
        if (!tabId && typeof p.tabId === 'string' && p.tabId) tabId = p.tabId;
        if (!roomId && typeof p.roomId === 'string' && p.roomId) roomId = p.roomId;
        if (!botGroup && typeof p['data-bot-group'] === 'string' && p['data-bot-group']) botGroup = p['data-bot-group'];
        if (!worktreePath && typeof p.worktreePath === 'string' && p.worktreePath) worktreePath = p.worktreePath;
        if (!worktreePath && typeof p.fileLinkContext?.worktreePath === 'string' && p.fileLinkContext.worktreePath) {
          worktreePath = p.fileLinkContext.worktreePath;
        }
        if (runtimeEnvironmentId === null && p.fileLinkContext && p.fileLinkContext.runtimeEnvironmentId) {
          runtimeEnvironmentId = String(p.fileLinkContext.runtimeEnvironmentId);
        }
        if (!tabId && typeof p.fileLinkContext?.sourceTabId === 'string' && p.fileLinkContext.sourceTabId) {
          tabId = p.fileLinkContext.sourceTabId;
        }
        if (!providerSessionId && p.providerSession) {
          providerSessionId = extractProviderId(p.providerSession, { allowBare: true });
        }
        if (!providerSessionId && typeof p.providerSessionId === 'string' && p.providerSessionId) {
          providerSessionId = extractProviderId(p.providerSessionId, { allowBare: true });
        }
        if (!providerSessionId && Array.isArray(p.messages) && p.messages.length) {
          const tailStart = Math.max(0, p.messages.length - 6);
          for (let mi = p.messages.length - 1; mi >= tailStart; mi -= 1) {
            const msg = p.messages[mi];
            // 非显式 provider 字段的普通 turn/item/message ID 严禁走 bare 兜底，只提取规范编码（p:<uuid>: / provider:id）
            const found = extractProviderId(msg?.turnId || msg?.itemId || msg?.id, { allowBare: false });
            if (found) {
              providerSessionId = found;
              break;
            }
          }
        }
        if (!conversationName && typeof p.conversationName === 'string' && p.conversationName.trim()) {
          conversationName = p.conversationName.trim().slice(0, 100);
        }
        if (!conversationName && typeof p.tabMeta?.label === 'string' && p.tabMeta.label.trim()) {
          conversationName = p.tabMeta.label.trim().slice(0, 100);
        }
        if (!botName && typeof p.worktreeMeta?.name === 'string' && p.worktreeMeta.name.trim()) {
          botName = p.worktreeMeta.name.trim().slice(0, 48);
        }
      }
      // 同步轻量读取当前 Fiber 链上常见的 session/tabMeta hook（限定步数，零性能压力）
      if (!providerSessionId || !conversationName || !agent || !contextUsage) {
        let hook = paneFiber.memoizedState;
        for (let hi = 0; hook && hi < 18; hi += 1, hook = hook.next) {
          const ms = hook.memoizedState;
          if (!ms || typeof ms !== 'object' || ms instanceof Node) continue;
          if (!providerSessionId && ms.providerSession) {
            providerSessionId = extractProviderId(ms.providerSession, { allowBare: true });
          }
          if (!providerSessionId && typeof ms.providerSessionId === 'string' && ms.providerSessionId) {
            providerSessionId = extractProviderId(ms.providerSessionId, { allowBare: true });
          }
          if (!providerSessionId && Array.isArray(ms.messages) && ms.messages.length) {
            const lastMsg = ms.messages[ms.messages.length - 1];
            providerSessionId = extractProviderId(lastMsg?.turnId || lastMsg?.itemId || lastMsg?.id, { allowBare: false });
          }
          if (!agent && typeof ms.agent === 'string' && ms.agent) agent = ms.agent;
          if (!contextUsage && ms.contextUsage && typeof ms.contextUsage === 'object') contextUsage = ms.contextUsage;
          if (!conversationName && typeof ms.conversationName === 'string' && ms.conversationName.trim()) {
            conversationName = ms.conversationName.trim().slice(0, 100);
          }
          if (!conversationName && typeof ms.label === 'string' && ms.id && (ms.id === tabId || ms.entityId === sessionId)) {
            conversationName = ms.label.trim().slice(0, 100);
          }
        }
      }
      if (sessionId && worktreePath && tabId && providerSessionId && conversationName) break;
    }

    if (!runtimeEnvironmentId && attachmentEnvironmentId && !/^local$/i.test(attachmentEnvironmentId)) {
      runtimeEnvironmentId = attachmentEnvironmentId.replace(/^runtime:/i, '');
    }

    // 注意：Fiber contextUsage 属于单点窗口快照，无多轮累计语义且可能缺省 cache_creation，严禁冒充会话级 KV 累计命中率
    const directCacheHitPct = null;

    const snapList = Array.isArray(snapshot) ? snapshot : [];
    const modelOption =
      bsProps?.model || snapList.find((item) => item?.category === 'model' || item?.id === 'model') || null;
    const effortOption =
      (Array.isArray(bsProps?.options)
        ? bsProps.options.find((item) => item?.category === 'thought_level' || item?.id === 'effort')
        : null) ||
      snapList.find((item) => item?.category === 'thought_level' || item?.id === 'effort') ||
      null;

    return {
      btn,
      surface,
      snapshot: snapList,
      modelOption,
      effortOption,
      onSet: typeof bsProps?.onSet === 'function' ? bsProps.onSet : null,
      popoverOpen,
      onOpenChange: popoverOnOpenChange,
      agent: agent || '',
      contextUsage,
      isWorking,
      sessionId,
      tabId,
      roomId,
      botGroup,
      worktreePath,
      runtimeEnvironmentId,
      attachmentEnvironmentId,
      providerSessionId,
      conversationName,
      botName,
      directCacheHitPct,
    };
  }

  /**
   * 收集读取会话状态所经过的 Fiber 节点引用。React 只有重新渲染才会换掉 props / hook 对象，
   * 因此两次引用全部相同即可断定没有变化，不必重算整套遥测
   */
  function collectFiberStamp(btn, paneEl, usageBtn, out = []) {
    const walk = (el, maxSteps, withHooks) => {
      let fiber = el ? getReactFiber(el) : null;
      for (let step = 0; fiber && step < maxSteps; step += 1, fiber = fiber.return) {
        const p = fiber.memoizedProps;
        out.push(p);
        if (withHooks) out.push(fiber.memoizedState);
        const surface = p && typeof p === 'object' ? p.surface || p.sessionOptionsSurface : null;
        if (surface && typeof surface.getSnapshot === 'function') out.push(surface.getSnapshot());
      }
    };
    walk(btn, 58, false);
    walk(paneEl, 42, true);
    walk(usageBtn, 40, true);
    return out;
  }

  /**
   * 通过 Orca 原生 sessionOptionsSurface 原子切换模型与/或推理强度
   */
  async function commitOrcaOption(state, modelValue, effortValue) {
    const st = state || readOrcaFiberState();
    if (!st) return false;
    let changed = false;

    const setSingle = async (optObj, optId, val) => {
      if (!val) return false;
      if (st.onSet && optObj) {
        await st.onSet(optObj, val);
        return true;
      }
      if (st.surface && typeof st.surface.setOption === 'function') {
        await st.surface.setOption(optId, val);
        return true;
      }
      return false;
    };

    try {
      const curModel = st.modelOption?.kind?.currentValue || '';
      if (modelValue && modelValue !== curModel) {
        changed = (await setSingle(st.modelOption, st.modelOption?.id || 'model', modelValue)) || changed;
      }
      if (effortValue && st.effortOption) {
        const curEff = st.effortOption?.kind?.currentValue || '';
        const choices = Array.isArray(st.effortOption?.kind?.choices) ? st.effortOption.kind.choices : [];
        const matched = choices.find(
          (c) =>
            String(c.value) === String(effortValue) ||
            normalizeEffortKey(c.value) === normalizeEffortKey(effortValue) ||
            normalizeEffortKey(c.label) === normalizeEffortKey(effortValue)
        );
        const targetVal = matched ? matched.value : effortValue;
        if (targetVal && targetVal !== curEff) {
          changed = (await setSingle(st.effortOption, st.effortOption?.id || 'effort', targetVal)) || changed;
        }
      }
    } catch (err) {
      console.warn(tr('[Orca Obsidian Prism] 切换模型或推理强度失败:'), err);
    }
    return changed;
  }

  function isOrchestratorChoice(choice) {
    const s = `${choice?.label || ''} ${choice?.value || ''}`;
    return /\borchestrator\b|编排|调度器/i.test(s);
  }

  /**
   * 提取 Orchestrator 变体中的规划核名称（如 "Orchestrator (Neon)" -> "Gemini 4 Neon"）
   */
  function resolveOrchestratorPlannerLabel(choice) {
    const raw = String(choice?.label || '');
    const m = /\(([^)]+)\)/.exec(raw);
    const inner = m ? m[1].trim() : '';
    if (/^(neon|carbon|hydrogen|argon)$/i.test(inner)) {
      return `Gemini 4 ${inner.charAt(0).toUpperCase()}${inner.slice(1).toLowerCase()}`;
    }
    if (/^helium$/i.test(inner)) {
      return 'Gemini Helium';
    }
    if (inner) return inner;
    return 'Gemini 4 Carbon';
  }

  /**
   * 组装上游 vendor/periodic-picker/* 所需的完整宿主模型上下文（__agPeriodicMockHost）
   */
  function buildPeriodicHostContext(anchorBtn) {
    const st = readOrcaFiberState(anchorBtn);
    if (!st || !st.modelOption?.kind?.choices) return null;

    const modelChoices = st.modelOption.kind.choices;
    const currentModelVal = String(st.modelOption.kind.currentValue || '');
    const rawEffortChoices = Array.isArray(st.effortOption?.kind?.choices) ? st.effortOption.kind.choices : [];
    const sortedEfforts = sortEffortChoicesAdaptiveFirst(rawEffortChoices);
    const currentEffortVal = String(st.effortOption?.kind?.currentValue || '');
    const currentEffortKey = normalizeEffortKey(currentEffortVal) || 'high';

    const modelOptions = [];
    const effortIndex = new Map();
    const orchestratorPlanners = [];
    const orchestratorPlannerIndex = new Map();
    let selectedModel = null;
    let activeOrchChoice = null;
    let defaultOrchChoice = null;

    // 供周期表使用的标准思考档位列表（过滤 adaptive 避免上游周期表无法识别，自适应交由星空滑块直接控制）
    const pickerEfforts = sortedEfforts.filter((e) => e.key && EFFORT_CANONICAL_LABELS[e.key] && e.key !== 'adaptive' && e.key !== 'auto');

    const orchChoices = [];
    const normalChoices = [];
    for (const ch of modelChoices) {
      if (!ch || !ch.label) continue;
      if (isOrchestratorChoice(ch)) orchChoices.push(ch);
      else normalChoices.push(ch);
    }

    // 1) 普通元素模型与副盘模型（Claude / GPT / Codex 等）
    for (const ch of normalChoices) {
      const baseLabel = String(ch.label).trim();
      const val = String(ch.value || baseLabel);
      const isCurModel = val === currentModelVal;

      if (pickerEfforts.length >= 2) {
        const effMap = new Map();
        for (const eff of pickerEfforts) {
          const effCap = EFFORT_CANONICAL_LABELS[eff.key] || eff.label;
          const opt = {
            label: `${baseLabel} (${effCap})`,
            modelId: val,
            value: `${val}::${eff.value}`,
            _orcaModelValue: val,
            _orcaEffortValue: eff.value,
          };
          modelOptions.push(opt);
          effMap.set(eff.key, opt);
          if (isCurModel && (eff.value === currentEffortVal || eff.key === currentEffortKey)) {
            selectedModel = opt;
          }
        }
        effortIndex.set(baseLabel, effMap);
        if (isCurModel && !selectedModel) {
          selectedModel = effMap.get('high') || effMap.values().next().value || null;
        }
      } else {
        const opt = {
          label: baseLabel,
          modelId: val,
          value: val,
          _orcaModelValue: val,
          _orcaEffortValue: '',
        };
        modelOptions.push(opt);
        if (isCurModel) selectedModel = opt;
      }
    }

    // 2) Orchestrator 变体映射为 #0 ORCH + 规划核白名单
    if (orchChoices.length > 0) {
      defaultOrchChoice = orchChoices[0];
      for (const oc of orchChoices) {
        if (String(oc.value) === currentModelVal) activeOrchChoice = oc;
        const plannerBase = resolveOrchestratorPlannerLabel(oc);
        const effMap = new Map();
        const effList = pickerEfforts.length > 0 ? pickerEfforts : [{ key: 'high', value: currentEffortVal || 'high', label: 'High' }];
        for (const eff of effList) {
          const effCap = EFFORT_CANONICAL_LABELS[eff.key] || eff.label;
          const pOpt = {
            label: `${plannerBase} (${effCap})`,
            modelId: String(oc.value),
            value: String(oc.value),
            _orcaModelValue: String(oc.value),
            _orcaEffortValue: eff.value,
          };
          orchestratorPlanners.push(pOpt);
          effMap.set(eff.key, pOpt);
        }
        orchestratorPlannerIndex.set(plannerBase, effMap);
      }

      const orchRootOpt = {
        label: 'Orchestrator',
        modelId: String((activeOrchChoice || defaultOrchChoice).value),
        value: String((activeOrchChoice || defaultOrchChoice).value),
        _orcaModelValue: String((activeOrchChoice || defaultOrchChoice).value),
        _orcaIsOrchRoot: true,
      };
      modelOptions.push(orchRootOpt);
      if (activeOrchChoice) {
        selectedModel = orchRootOpt;
      }
    }

    const activePlannerBase = resolveOrchestratorPlannerLabel(activeOrchChoice || defaultOrchChoice);
    const activePlannerMap = orchestratorPlannerIndex.get(activePlannerBase);
    const activePlannerOpt =
      (activePlannerMap && (activePlannerMap.get(currentEffortKey) || activePlannerMap.get('high') || activePlannerMap.values().next().value)) ||
      orchestratorPlanners[0] ||
      null;

    const orchestratorPick = orchChoices.length
      ? {
          model: activePlannerOpt,
          select: (val, plannerOpt) => {
            const targetModel = plannerOpt?._orcaModelValue || (typeof val === 'string' && val ? val : defaultOrchChoice?.value);
            const targetEffort = plannerOpt?._orcaEffortValue || '';
            commitOrcaOption(st, targetModel, targetEffort);
          },
        }
      : null;

    return {
      modelOptions,
      effortIndex,
      selectedModel,
      orchestratorPlanners: orchestratorPlanners.length ? orchestratorPlanners : null,
      orchestratorPlannerIndex: orchestratorPlannerIndex.size ? orchestratorPlannerIndex : null,
      orchestratorDefaultPlanner: orchestratorPlanners[0] || null,
      orchestratorPick,
      onSelectModel: (targetOpt) => {
        if (!targetOpt) return;
        const mVal = targetOpt._orcaModelValue || targetOpt.modelId || '';
        const eVal = targetOpt._orcaEffortValue || '';
        if (mVal) commitOrcaOption(st, mVal, eVal);
      },
      setIsOpen: (nextOpen) => {
        if (typeof st.onOpenChange === 'function') {
          try {
            st.onOpenChange(Boolean(nextOpen));
          } catch {}
        }
      },
    };
  }

  /**
   * 标记 Orca 可见模型按钮供上游周期表识别，并在关闭时彻底清除标记
   */
  function markVisibleModelButtons(enabled) {
    const allMarked = document.querySelectorAll(`[${TRIGGER_MARK_ATTR}]`);
    if (!enabled) {
      for (const el of allMarked) el.removeAttribute(TRIGGER_MARK_ATTR);
      return null;
    }
    const visibleBtn = findVisibleModelButton(document);
    for (const el of allMarked) {
      if (el !== visibleBtn) el.removeAttribute(TRIGGER_MARK_ATTR);
    }
    if (visibleBtn && visibleBtn.getAttribute(TRIGGER_MARK_ATTR) !== '1') {
      visibleBtn.setAttribute(TRIGGER_MARK_ATTR, '1');
    }
    return visibleBtn;
  }

  /**
   * 创建 2D / 3D 元素周期表统一桥接控制器
   */
  function createPeriodicPickerBridge({ getConfig, onModeSwitch, onOpenStateChange } = {}) {
    let instance = null;
    let activeMode = 'off';
    let lastOpen = false;
    let modeBtnObs = null;
    let lastMiniKeycapDownMs = 0;

    // 统一增强 .ag-pp-mini-keycap 点击体验：3D 模式也支持单击迷你键帽瞬间展开，并兼容程序触发的 click 事件
    const onMiniKeycapPointerDown = (ev) => {
      if (!instance || activeMode === 'off' || ev.button !== 0) return;
      const badge = ev.target?.closest?.('.ag-pp-mini-keycap');
      if (!badge) return;
      lastMiniKeycapDownMs = Date.now();
      if (activeMode === 'keyboard3d' && !instance.isOpen?.()) {
        const btn = badge.closest('button') || findVisibleModelButton(document);
        ev.preventDefault();
        ev.stopPropagation();
        ev.stopImmediatePropagation?.();
        instance.open?.(btn);
        setTimeout(syncOpenState, 30);
      }
    };
    const onMiniKeycapClick = (ev) => {
      if (!instance || activeMode === 'off') return;
      const badge = ev.target?.closest?.('.ag-pp-mini-keycap');
      if (!badge) return;
      if (Date.now() - lastMiniKeycapDownMs < 350) {
        // 刚由真实 pointerdown 处理过，拦截 click 防止冒泡打开 Orca 原生模型弹窗
        ev.preventDefault();
        ev.stopPropagation();
        ev.stopImmediatePropagation?.();
        return;
      }
      const btn = badge.closest('button') || findVisibleModelButton(document);
      ev.preventDefault();
      ev.stopPropagation();
      ev.stopImmediatePropagation?.();
      if (instance.isOpen?.()) instance.close?.(false);
      else instance.open?.(btn);
      setTimeout(syncOpenState, 30);
    };
    document.addEventListener('pointerdown', onMiniKeycapPointerDown, true);
    document.addEventListener('click', onMiniKeycapClick, true);

    // 注册全局宿主桥接，使上游 vendor/periodic-picker/host-bridge.js 直接读取 Orca Fiber 会话模型
    G.__agPeriodicMockHost = {
      getContext: (btn) => buildPeriodicHostContext(btn),
    };

    const cleanupStyleAndRoot = () => {
      try {
        document.getElementById('ag-prism-periodic-picker-css')?.remove();
        document.getElementById('ag-prism-periodic-picker-root')?.remove();
        for (const el of document.querySelectorAll('.ag-pp-mini-keycap, .ag-pp-hold-ring')) el.remove();
        document.documentElement.removeAttribute('data-ag-prism-periodic-picker');
        document.documentElement.removeAttribute('data-ag-pp-open');
        document.documentElement.removeAttribute('data-ag-pp-holding');
      } catch {}
    };

    /**
     * 在打开的 2D 或 3D 周期表内注入「2D / 3D 一键切换」胶囊按钮
     */
    const ensureModeSwitchButton = () => {
      const rootEl = document.getElementById('ag-prism-periodic-picker-root');
      if (!rootEl || rootEl.getAttribute('data-open') === '0') return;
      if (rootEl.querySelector(`[${MODE_SWITCH_ATTR}="1"]`)) return;

      const is3d = activeMode === 'keyboard3d';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'op-pp-mode-switch';
      btn.setAttribute(MODE_SWITCH_ATTR, '1');
      btn.setAttribute('data-orca-prism-ignore', '1');
      btn.title = is3d ? tr('切换至轻量 2D 扁平元素周期表') : tr('切换至 3D WebGL2 机械键盘模式');
      btn.textContent = is3d ? tr('切至 2D 扁平') : tr('切至 3D 键盘');
      btn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const nextMode = is3d ? 'standard' : 'keyboard3d';
        if (typeof onModeSwitch === 'function') {
          onModeSwitch(nextMode, { reopen: true });
        } else {
          setMode(nextMode, { reopen: true });
        }
      });

      // 2D 模式挂载到 aux-meta；3D 模式优先挂载到右翼 MOD-02 顶栏，保证清晰可见与一键切回
      const slot2d = rootEl.querySelector('.ag-pp2d-aux-meta');
      if (slot2d) {
        slot2d.insertBefore(btn, slot2d.firstChild);
        return;
      }
      const slot3d =
        rootEl.querySelector('.ag-pp-right-wing .ag-pp-cnc-header') ||
        rootEl.querySelector('.ag-pp-compact-ctrls') ||
        rootEl.querySelector('.ag-pp-machined-ctrls');
      if (slot3d) {
        slot3d.appendChild(btn);
        return;
      }
      rootEl.appendChild(btn);
    };

    const syncOpenState = () => {
      const openNow = Boolean(instance && typeof instance.isOpen === 'function' && instance.isOpen());
      if (openNow) ensureModeSwitchButton();
      if (openNow !== lastOpen) {
        lastOpen = openNow;
        if (typeof onOpenStateChange === 'function') {
          try {
            onOpenStateChange(openNow);
          } catch {}
        }
      }
    };

    let rootAttrObs = null;
    let observedRootEl = null;

    const attachRootAttrObs = () => {
      const rootEl = document.getElementById('ag-prism-periodic-picker-root');
      if (rootEl === observedRootEl) return;
      if (rootAttrObs) {
        rootAttrObs.disconnect();
        rootAttrObs = null;
      }
      observedRootEl = rootEl;
      if (rootEl) {
        rootAttrObs = new MutationObserver(() => syncOpenState());
        rootAttrObs.observe(rootEl, { attributes: true, attributeFilter: ['data-open'] });
      }
    };

    const startObserver = () => {
      if (modeBtnObs) return;
      modeBtnObs = new MutationObserver(() => {
        attachRootAttrObs();
        syncOpenState();
      });
      // 仅监听 document.body 直接子节点的增删，零全局 subtree 性能开销
      modeBtnObs.observe(document.body, { childList: true });
      attachRootAttrObs();
    };

    const stopObserver = () => {
      if (modeBtnObs) {
        modeBtnObs.disconnect();
        modeBtnObs = null;
      }
      if (rootAttrObs) {
        rootAttrObs.disconnect();
        rootAttrObs = null;
      }
      observedRootEl = null;
    };

    function mountMode(mode) {
      if (instance) {
        try {
          instance.destroy?.();
        } catch {}
        instance = null;
      }
      cleanupStyleAndRoot();

      const cfg = typeof getConfig === 'function' ? getConfig() : null;
      if (!cfg?.enabled || mode === 'off') {
        activeMode = 'off';
        markVisibleModelButtons(false);
        stopObserver();
        syncOpenState();
        return null;
      }

      markVisibleModelButtons(true);
      const factory =
        mode === 'keyboard3d'
          ? G.__agPrismPeriodicPickerFactory
          : G.__agPeriodic2dPicker || G.__agPrismPeriodicPickerFactory;

      if (!factory || typeof factory.mountPeriodicPicker !== 'function') {
        activeMode = 'off';
        return null;
      }

      try {
        instance = factory.mountPeriodicPicker({
          root: G,
          doc: document,
          mode: 'on',
        });
        activeMode = mode;
        startObserver();
        // 立即同步迷你键帽
        instance?.syncBadges?.();
      } catch (err) {
        console.warn(tr('[Orca Obsidian Prism] 挂载元素周期表失败:'), err);
        activeMode = 'off';
        instance = null;
      }
      syncOpenState();
      return instance;
    }

    function setMode(nextMode, { reopen = false } = {}) {
      const normalized = nextMode === 'keyboard3d' ? 'keyboard3d' : nextMode === 'off' ? 'off' : 'standard';
      const wasOpen = reopen || Boolean(instance?.isOpen?.());
      if (normalized === activeMode && instance) {
        instance.syncBadges?.();
        return instance;
      }
      mountMode(normalized);
      if (wasOpen && instance && normalized !== 'off') {
        setTimeout(() => {
          try {
            const btn = findVisibleModelButton(document);
            instance?.open?.(btn);
            syncOpenState();
          } catch {}
        }, 40);
      }
      return instance;
    }

    return {
      setMode,
      open(anchorBtn) {
        const cfg = typeof getConfig === 'function' ? getConfig() : null;
        if (!cfg?.enabled) return false;
        const wantMode = cfg.periodicPickerMode === 'keyboard3d' ? 'keyboard3d' : 'standard';
        if (!instance || activeMode === 'off') mountMode(wantMode);
        const btn = anchorBtn || findVisibleModelButton(document);
        const ok = Boolean(instance?.open?.(btn));
        setTimeout(syncOpenState, 30);
        return ok;
      },
      close(immediate = false) {
        try {
          instance?.close?.(immediate);
        } catch {}
        syncOpenState();
      },
      isOpen() {
        return Boolean(instance && typeof instance.isOpen === 'function' && instance.isOpen());
      },
      sync() {
        const cfg = typeof getConfig === 'function' ? getConfig() : null;
        if (!cfg?.enabled || cfg.periodicPickerMode === 'off') {
          if (instance || activeMode !== 'off') mountMode('off');
          return;
        }
        const wantMode = cfg.periodicPickerMode === 'keyboard3d' ? 'keyboard3d' : 'standard';
        if (!instance || activeMode !== wantMode) {
          mountMode(wantMode);
          return;
        }
        markVisibleModelButtons(true);
        try {
          instance.syncBadges?.();
        } catch {}
        syncOpenState();
      },
      getStatus() {
        const inner = instance?.getStatus?.() || null;
        return {
          mode: activeMode,
          open: Boolean(instance?.isOpen?.()),
          rendererMode: inner?.rendererMode || (activeMode === 'standard' ? '2d-dom' : 'none'),
          availableCount: inner?.availableCount ?? 0,
          inner,
        };
      },
      destroy() {
        document.removeEventListener('pointerdown', onMiniKeycapPointerDown, true);
        document.removeEventListener('click', onMiniKeycapClick, true);
        stopObserver();
        if (instance) {
          try {
            instance.destroy?.();
          } catch {}
          instance = null;
        }
        activeMode = 'off';
        lastOpen = false;
        markVisibleModelButtons(false);
        cleanupStyleAndRoot();
        try {
          delete G.__agPeriodicMockHost;
        } catch {}
      },
    };
  }

  // --------------------------------------------------------------------------
  // 输入区几何失效总线（对应上游 v1.0.9 stream-choreography 的 onComposerGeomChange → ui-runtime notifyComposerGeomDirty）
  // v1.0.9 的 prism-rim-canvas / crystal-prism-core / smooth-caret 均监听 window 上的 ag-prism-composer-geom-dirty
  // 以作废缓存的几何矩形；Orca 适配层不实例化上游流式编排控制器，因此在自身引起输入区位移（切换输入区、弹层变换动画结束）
  // 时由此统一派发。同一微任务内多次调用只派发一次，最后一次的 reason 生效。
  // --------------------------------------------------------------------------
  const COMPOSER_GEOM_DIRTY_EVENT = 'ag-prism-composer-geom-dirty';
  let geomDirtyQueued = false;
  let geomDirtyReason = 'layout';

  function notifyComposerGeomDirty(reason = 'layout', win = typeof window !== 'undefined' ? window : G) {
    geomDirtyReason = String(reason || 'layout');
    if (geomDirtyQueued) return false;
    geomDirtyQueued = true;
    const flush = () => {
      geomDirtyQueued = false;
      const why = geomDirtyReason;
      if (!win || typeof win.dispatchEvent !== 'function') return;
      try {
        const evt =
          typeof win.CustomEvent === 'function'
            ? new win.CustomEvent(COMPOSER_GEOM_DIRTY_EVENT, { detail: { reason: why } })
            : typeof CustomEvent === 'function'
            ? new CustomEvent(COMPOSER_GEOM_DIRTY_EVENT, { detail: { reason: why } })
            : { type: COMPOSER_GEOM_DIRTY_EVENT, detail: { reason: why } };
        win.dispatchEvent(evt);
      } catch {}
    };
    if (typeof queueMicrotask === 'function') queueMicrotask(flush);
    else Promise.resolve().then(flush);
    return true;
  }

  let cachedLocalClaudeAccounts = null;
  let localClaudeAccountsPromise = null;
  let localClaudeAccountsSeq = 0;
  let lastLocalClaudeAccountsFetchAt = 0;

  function toClaudeWindowFromOrca(win) {
    if (!win || typeof win !== 'object') return null;
    const used = typeof win.usedPercent === 'number' && Number.isFinite(win.usedPercent) ? win.usedPercent : null;
    if (used === null) return null;
    const remainingPct = Math.round(Math.min(100, Math.max(0, 100 - used)) * 10) / 10;
    let resetAt = null;
    if (typeof win.resetsAt === 'number' && Number.isFinite(win.resetsAt) && win.resetsAt > 0) {
      // 同时兼容 Unix 秒级与毫秒级时间戳
      const ms = win.resetsAt < 1e12 ? win.resetsAt * 1000 : win.resetsAt;
      const d = new Date(ms);
      if (d.getUTCFullYear() > 1971) resetAt = d.toISOString();
    } else if (typeof win.resetsAt === 'string' && win.resetsAt.trim()) {
      const ts = Date.parse(win.resetsAt);
      if (Number.isFinite(ts) && new Date(ts).getUTCFullYear() > 1971) resetAt = new Date(ts).toISOString();
    }
    return {
      remainingPct,
      usedPct: Math.round((100 - remainingPct) * 10) / 10,
      resetAt,
      resetText: '',
    };
  }

  function sanitizeClaudeAccountList(rawAccounts) {
    if (!Array.isArray(rawAccounts)) return [];
    const out = [];
    for (const acc of rawAccounts) {
      if (!acc || typeof acc !== 'object') continue;
      const id = typeof acc.id === 'string' ? acc.id.trim() : '';
      const email = typeof acc.email === 'string' ? acc.email.trim() : '';
      if (!id && !email) continue;
      out.push({ id: id || null, email: email || null });
    }
    return out;
  }

  function extractAccountCatalogShape(obj) {
    if (!obj || typeof obj !== 'object' || !Array.isArray(obj.accounts)) return null;
    if (!('activeAccountId' in obj) && !('activeAccountIdsByRuntime' in obj)) return null;
    const accounts = sanitizeClaudeAccountList(obj.accounts);
    const activeByHost =
      obj.activeAccountIdsByRuntime && typeof obj.activeAccountIdsByRuntime === 'object'
        ? obj.activeAccountIdsByRuntime.host
        : null;
    const activeRaw = typeof obj.activeAccountId === 'string' && obj.activeAccountId.trim()
      ? obj.activeAccountId.trim()
      : typeof activeByHost === 'string' && activeByHost.trim()
      ? activeByHost.trim()
      : null;
    const isSystemDefault = activeRaw === null || activeRaw === 'claude-system-default';
    return {
      accounts,
      activeAccountId: isSystemDefault ? null : activeRaw,
      isSystemDefault,
    };
  }

  function extractNativeClaudeRateLimit(rawClaude, scope, accountCatalog) {
    if (!rawClaude || typeof rawClaude !== 'object' || rawClaude.provider !== 'claude') return null;
    const meta = rawClaude.usageMetadata && typeof rawClaude.usageMetadata === 'object' ? rawClaude.usageMetadata : null;
    const provenance = typeof meta?.authProvenance === 'string' ? meta.authProvenance.trim() : '';
    const readingId = typeof meta?.readingAccount?.accountId === 'string' ? meta.readingAccount.accountId.trim() : '';
    const attemptedId = typeof meta?.attemptedAccount?.accountId === 'string' ? meta.attemptedAccount.accountId.trim() : '';
    let accountId = readingId || attemptedId || '';
    if (!accountId && provenance.startsWith('profile:')) {
      accountId = provenance.slice('profile:'.length).trim();
    }
    const isSystemDefault =
      provenance === 'system' ||
      accountId === 'claude-system-default' ||
      (!accountId && Boolean(accountCatalog?.isSystemDefault));
    const matchedAcc =
      !isSystemDefault && accountId && Array.isArray(accountCatalog?.accounts)
        ? accountCatalog.accounts.find((a) => a.id && a.id.toLowerCase() === accountId.toLowerCase()) || null
        : null;
    const h5 = toClaudeWindowFromOrca(rawClaude.session);
    const weekly = toClaudeWindowFromOrca(rawClaude.weekly);
    return {
      scope,
      accountId: isSystemDefault ? null : accountId || null,
      email: matchedAcc?.email || null,
      isSystemDefault,
      status: typeof rawClaude.status === 'string' ? rawClaude.status.trim().toLowerCase() : 'error',
      failureKind: typeof meta?.failureKind === 'string' ? meta.failureKind.trim().toLowerCase() : null,
      error: typeof rawClaude.error === 'string' && rawClaude.error.trim() ? rawClaude.error.trim() : null,
      plan: typeof rawClaude.planType === 'string' && rawClaude.planType.trim() ? rawClaude.planType.trim() : null,
      h5,
      weekly,
      updatedAt: typeof rawClaude.updatedAt === 'number' && Number.isFinite(rawClaude.updatedAt) ? rawClaude.updatedAt : null,
    };
  }

  function refreshLocalClaudeAccountsSnapshot({ force = false, onUpdated = null } = {}) {
    const listFn = G.api?.claudeAccounts?.list;
    if (typeof listFn !== 'function') return Promise.resolve(cachedLocalClaudeAccounts);
    const now = Date.now();
    if (!force && localClaudeAccountsPromise) {
      return localClaudeAccountsPromise.then((parsed) => {
        if (parsed && typeof onUpdated === 'function') {
          try { onUpdated(parsed); } catch {}
        }
        return parsed;
      });
    }
    if (!force && cachedLocalClaudeAccounts && now - lastLocalClaudeAccountsFetchAt < 10_000) {
      return Promise.resolve(cachedLocalClaudeAccounts);
    }
    const seq = ++localClaudeAccountsSeq;
    const req = Promise.resolve()
      .then(() => listFn())
      .then((res) => {
        const parsed = extractAccountCatalogShape(res);
        if (parsed && seq >= localClaudeAccountsSeq) {
          cachedLocalClaudeAccounts = parsed;
          lastLocalClaudeAccountsFetchAt = Date.now();
          if (typeof onUpdated === 'function') {
            try { onUpdated(parsed); } catch {}
          }
        }
        return cachedLocalClaudeAccounts;
      })
      .catch(() => cachedLocalClaudeAccounts)
      .finally(() => {
        if (localClaudeAccountsPromise === req) localClaudeAccountsPromise = null;
      });
    localClaudeAccountsPromise = req;
    return req;
  }

  function findUsageButton(doc = document) {
    return (
      doc.querySelector('button[data-usage-trigger]') ||
      doc.querySelector('button[aria-label="使用量"], button[aria-label="Usage"]')
    );
  }

  /**
   * 纯只读提取 Orca 原生当前环境与选中的 Claude 账号上下文（基于语义特征匹配，严禁读取任何凭据字段）
   */
  function readOrcaClaudeAccountContext(doc = document, { isRemote = null } = {}) {
    if (!doc || typeof doc.querySelector !== 'function') return null;
    const usageBtn = findUsageButton(doc);

    let resolvedSource = null;
    let remoteCatalog = null;
    let remoteRateLimitsClaude = null;
    let localRateLimitsClaude = null;
    let localCatalog = cachedLocalClaudeAccounts;

    if (usageBtn) {
      let fiber = getReactFiber(usageBtn);
      for (let step = 0; fiber && step < 40; step += 1, fiber = fiber.return) {
        let hook = fiber.memoizedState;
        for (let hi = 0; hook && hi < 95; hi += 1, hook = hook.next) {
          const rawState = hook.memoizedState;
          const val = Array.isArray(rawState) && rawState.length === 2 ? rawState[0] : rawState;
          if (!val || typeof val !== 'object' || val instanceof Node || 'tag' in val) continue;

          // 1) Orca 原生已裁决的当前活跃使用量来源（{ kind: 'remote' | 'local', rateLimits: { claude, ... } }）
          if (
            !resolvedSource &&
            (val.kind === 'remote' || val.kind === 'local') &&
            val.rateLimits &&
            typeof val.rateLimits === 'object' &&
            val.rateLimits.claude?.provider === 'claude'
          ) {
            resolvedSource = {
              kind: val.kind,
              ownerLabel: typeof val.ownerLabel === 'string' ? val.ownerLabel.trim() : '',
              claude: val.rateLimits.claude,
            };
          }

          // 2) 远端快照对象（{ snapshot: { claude: { accounts, activeAccountId }, rateLimits: { claude } } }）
          if (!remoteCatalog && val.snapshot && typeof val.snapshot === 'object') {
            const cat = extractAccountCatalogShape(val.snapshot.claude);
            if (cat) remoteCatalog = cat;
            if (!remoteRateLimitsClaude && val.snapshot.rateLimits?.claude?.provider === 'claude') {
              remoteRateLimitsClaude = val.snapshot.rateLimits.claude;
            }
          }

          // 3) 本地使用量对象（{ claude: { provider: 'claude' }, claudeTarget: ... }，不含 kind 包装）
          if (
            !localRateLimitsClaude &&
            !('kind' in val) &&
            val.claude?.provider === 'claude' &&
            val.claudeTarget &&
            typeof val.claudeTarget === 'object'
          ) {
            localRateLimitsClaude = val.claude;
          }
        }
        if (resolvedSource && remoteCatalog && localRateLimitsClaude) break;
      }
    }

    // 优先信任 Orca 原生 Usage 组件的远端判定，防止远端 Linux 工作区因 Fiber 提前退出而误判为本机（假阴性）
    const envScope =
      resolvedSource?.kind === 'remote'
        ? 'remote'
        : isRemote === true
        ? 'remote'
        : resolvedSource?.kind === 'local'
        ? 'local'
        : isRemote === false
        ? 'local'
        : '';

    if (envScope === 'local' && !localCatalog) {
      refreshLocalClaudeAccountsSnapshot();
    }

    const activeCatalog = envScope === 'remote' ? remoteCatalog : envScope === 'local' ? localCatalog : remoteCatalog || localCatalog;
    const rawNativeClaude =
      envScope === 'remote'
        ? resolvedSource?.kind === 'remote'
          ? resolvedSource.claude
          : remoteRateLimitsClaude
        : envScope === 'local'
        ? resolvedSource?.kind === 'local'
          ? resolvedSource.claude
          : localRateLimitsClaude
        : resolvedSource?.claude || remoteRateLimitsClaude || localRateLimitsClaude;

    const nativeScope = envScope || resolvedSource?.kind || '';
    const orcaNativeUsage = rawNativeClaude
      ? extractNativeClaudeRateLimit(rawNativeClaude, nativeScope || 'local', activeCatalog)
      : null;

    let isSystemDefault = Boolean(activeCatalog?.isSystemDefault);
    let selectedAccountId = activeCatalog?.activeAccountId || null;
    if (!selectedAccountId && !isSystemDefault && orcaNativeUsage) {
      if (orcaNativeUsage.isSystemDefault) isSystemDefault = true;
      else if (orcaNativeUsage.accountId) selectedAccountId = orcaNativeUsage.accountId;
    }

    let selectedEmail = null;
    if (!isSystemDefault && selectedAccountId && Array.isArray(activeCatalog?.accounts)) {
      const hit = activeCatalog.accounts.find((a) => a.id && a.id.toLowerCase() === selectedAccountId.toLowerCase());
      if (hit?.email) selectedEmail = hit.email;
    }
    if (!selectedEmail && !isSystemDefault && orcaNativeUsage?.email) {
      selectedEmail = orcaNativeUsage.email;
    }

    if (!envScope && !selectedAccountId && !selectedEmail && !isSystemDefault && !orcaNativeUsage) {
      return null;
    }

    return {
      envScope,
      ownerLabel: resolvedSource?.ownerLabel || '',
      selectedAccountId: isSystemDefault ? null : selectedAccountId,
      selectedEmail: isSystemDefault ? null : selectedEmail,
      isSystemDefault,
      orcaNativeUsage,
    };
  }

  G.__orcaPrismHostBridge = {
    COMPOSER_GEOM_DIRTY_EVENT,
    notifyComposerGeomDirty,
    EFFORT_CANONICAL_LABELS,
    EFFORT_ZH_LABELS,
    isVisibleElement,
    normalizeEffortKey,
    isAdaptiveChoice,
    sortEffortChoicesAdaptiveFirst,
    findVisibleComposerCard,
    findVisibleModelButton,
    findModelSelectorSearchInput,
    findVisibleChatPane,
    getReactFiber,
    readOrcaFiberState,
    collectFiberStamp,
    findUsageButton,
    readOrcaClaudeAccountContext,
    refreshLocalClaudeAccountsSnapshot,
    commitOrcaOption,
    buildPeriodicHostContext,
    markVisibleModelButtons,
    createPeriodicPickerBridge,
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
