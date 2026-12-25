// ============================================================================
// Orca Obsidian Prism — 渲染进程主协调运行时
// 统一编排：
//   - 2D 扁平 & 3D WebGL2 机械键盘元素周期表模型选择器（vendor/periodic-picker/*）
//   - 星空 22 粒子推理强度滑块 + WebGL2 切面水晶条（自适应强制第一位）
//   - 对话区 WebGL2 地平线光晕、矩阵波纹、丝绒流式羽化、思考光学分隔线与品牌晶石徽标
//   - 全套 6 主题 × 4 强调色光学表面材质
//   - 多渠道严格隔离（Gemini / Claude·AGY / Codex / DS / Hapi / CC Pro）实体物理液体试管与紧凑遥测条，
//     按 conversationKey 会话作用域隔离速率 / 缓存 / 上下文展示（视图模型见 telemetry-view-model.js）
//   - 严守 3 条体验铁律：Prism 一键总开关零残留 / 弹窗零遮挡 / 流光严格仅限聊天输入框
// ============================================================================
(function (G) {
  'use strict';
  const I18N = G.__orcaPrismI18n;
  const { tr, later } = I18N;

  const VERSION = '2.12.0';
  const STYLE_ID = 'orca-obsidian-prism-style';
  const MASCOT_STAGE_ID = 'orca-prism-mascot-stage';
  const CTRL_ROOT_ID = 'orca-prism-ctrl-root';
  const VIAL_POPOVER_ID = 'orca-prism-vial-popover';
  const TELE_MINI_POPOVER_ID = 'orca-prism-tele-mini-popover';

  if (typeof G.__orcaPrismTeardown === 'function') {
    try {
      G.__orcaPrismTeardown();
    } catch {}
  }

  const doc = document;
  const html = doc.documentElement;
  const cleanups = [];
  let destroyed = false;

  const DEFAULT_CONFIG = {
    enabled: true,
    surfacePreset: 'auto',
    ambientIntensity: 1,
    auraStyle: 'vivid',
    accentTone: 'follow',
    cornerStyle: 'balanced',
    motionLevel: 'ultra',
    periodicPickerMode: 'standard',
    effortSlider: true,
    convAura: true,
    convRipple: false,
    streamChoreography: true,
    prismRim: true,
    glassSurface: true,
    smoothCaret: true,
    telemetryBar: true,
    modelBadge: true,
    compactAdvisor: true,
    mascot: 'r:c1,w1',
    mascotDock: 'composer',
    habitatMode: 'auto',
    showControlPill: true,
  };

  // 每个窗口单独暂存差量。刷新和热注入保留，其他同源窗口不能替它清除。
  const PENDING_CONFIG_STORAGE_KEY = '__orcaPrismPendingConfigV2';
  function readPendingConfig() {
    try {
      const saved = JSON.parse(sessionStorage.getItem(PENDING_CONFIG_STORAGE_KEY));
      if (typeof saved?.request?.id === 'string' && saved.request.patch && saved.queued) return saved;
    } catch {}
    return { request: null, queued: {} };
  }
  const pending = readPendingConfig();
  let hasPendingConfigPersist = Boolean(pending.request);
  let retryAfter = 0;
  let config = {
    ...DEFAULT_CONFIG,
    ...G.__orcaPrismInitialConfig,
    ...pending.request?.patch,
    ...pending.queued,
  };
  let previousConfig = { ...config };

  // --------------------------------------------------------------------------
  // 0. 界面语言：手动选的 > Orca 的界面语言 > 系统语言。没存过就是自动，只在读的时候这么算，不写回设置
  // --------------------------------------------------------------------------
  const resolveLang = (cfg) => (cfg?.language === 'zh' || cfg?.language === 'en' ? cfg.language : 'auto');
  // Orca 1.4.319 起把界面语言写在 <html lang>；更早的版本没有，从它的设置里只读这一项
  let hostUiLanguage = '';
  /** 按当前设置和 Orca 的语言更新；变了返回 true */
  function syncLanguage() {
    const next = I18N.resolveLanguage({
      setting: resolveLang(config),
      host: html.getAttribute('lang') || hostUiLanguage,
      system: navigator.language || '',
    });
    if (next === I18N.language) return false;
    I18N.setLanguage(next);
    return true;
  }
  syncLanguage();

  function watchHostLanguage() {
    const refresh = () => {
      if (!destroyed && I18N.resolveLanguage({ setting: resolveLang(config), host: html.getAttribute('lang') || hostUiLanguage, system: navigator.language || '' }) !== I18N.language) {
        applyAllChanges({ persist: false });
      }
    };
    const obs = new MutationObserver(refresh);
    obs.observe(html, { attributes: true, attributeFilter: ['lang'] });
    cleanups.push(() => obs.disconnect());
    if (html.getAttribute('lang')) return;
    try {
      const settings = window.api?.settings;
      const take = (next) => {
        if (typeof next?.uiLanguage !== 'string') return;
        hostUiLanguage = next.uiLanguage;
        refresh();
      };
      settings?.get?.()?.then?.(take, () => {});
      const off = settings?.onChanged?.(take);
      if (typeof off === 'function') cleanups.push(off);
    } catch {}
  }

  function stageConfig() {
    hasPendingConfigPersist = Boolean(pending.request);
    try {
      if (pending.request) sessionStorage.setItem(PENDING_CONFIG_STORAGE_KEY, JSON.stringify(pending));
      else sessionStorage.removeItem(PENDING_CONFIG_STORAGE_KEY);
    } catch {} // 存储不可用时，仍在本窗口内存中保留并重试
  }

  let telemetryPayload = {
    version: 2,
    updatedAt: Date.now(),
    quotaFetchedAt: null,
    source: 'local-only',
    stale: false,
    pools: {
      gemini: { id: 'gemini', kind: 'window', label: 'Gemini', tabLabel: 'Gemini', provider: 'AGY · Gemini', available: false, h5: null, weekly: null },
      claude: { id: 'claude', kind: 'window', label: 'Claude', tabLabel: 'Claude', provider: 'AGY · Claude & GPT', available: false, h5: null, weekly: null },
      codex: { id: 'codex', kind: 'window', label: 'Codex', tabLabel: 'Codex', provider: 'Codex / ChatGPT', available: false, h5: null, weekly: null },
      'cc-pro': { id: 'cc-pro', kind: 'window', label: 'Claude Code', tabLabel: 'CC Pro', provider: 'Claude Code · Official', available: false, h5: null, weekly: null, ccProStatus: 'none', ccProError: null },
    },
    poolOrder: ['gemini', 'claude', 'codex', 'cc-pro'],
    usage: {
      cacheHitPct: null,
      todayTokens: 0,
      todayCalls: 0,
      recentCacheHitPct: null,
      avgTps: null,
      avgTtftSec: null,
      source: 'none',
    },
    global7dCacheHitPct: null,
    cloudSessions: [],
    sessionCatalog: {
      local: [],
      cloud: [],
      global7dCacheHitPct: null,
      localUpdatedAt: 0,
      cloudUpdatedAt: 0,
      updatedAt: 0,
    },
  };

  const hostBridge = () => G.__orcaPrismHostBridge;
  function poolRouter() {
    return G.__orcaPrismPoolRouter;
  }
  // 纯前端遥测视图模型（会话作用域隔离 / 分态展示 / 渠道描述），缺失时自动回退旧版展示逻辑
  function telemetryView() {
    return G.__orcaPrismTelemetryView || null;
  }
  // 底栏悬浮弹窗锚点几何引擎（活体锚点甄选 / 零矩形拦截 / 视口防裁切），缺失时退回内置安全兜底
  function popoverGeometry() {
    return G.__orcaPrismPopoverGeometry || null;
  }
  const RUNTIME_STARTED_AT = Date.now();
  // 首次注入后额度快照仍未到达的「加载中」宽限期（超时后如实降级为不可用，绝不无限转圈）
  const QUOTA_BOOT_LOADING_MS = 15_000;

  let lastCloudSyncRequestAt = 0;
  let lastCloudSyncSessionKey = '';

  function mergeTelemetryPayload(raw) {
    if (!raw || typeof raw !== 'object') return;
    if (raw.pools && typeof raw.pools === 'object') {
      const prevCat = telemetryPayload.sessionCatalog || {
        local: [],
        cloud: [],
        global7dCacheHitPct: null,
        localUpdatedAt: 0,
        cloudUpdatedAt: 0,
        updatedAt: 0,
      };
      const rawCat = raw.sessionCatalog && typeof raw.sessionCatalog === 'object' ? raw.sessionCatalog : null;
      const nextCloud = Array.isArray(rawCat?.cloud)
        ? rawCat.cloud
        : Array.isArray(raw.cloudSessions)
        ? raw.cloudSessions
        : prevCat.cloud;
      const nextLocal = Array.isArray(rawCat?.local) ? rawCat.local : prevCat.local;
      const nextG7 = Number.isFinite(rawCat?.global7dCacheHitPct)
        ? rawCat.global7dCacheHitPct
        : Number.isFinite(raw.global7dCacheHitPct)
        ? raw.global7dCacheHitPct
        : prevCat.global7dCacheHitPct;
      const nextCloudUpdatedAt = Number.isFinite(rawCat?.cloudUpdatedAt)
        ? rawCat.cloudUpdatedAt
        : Number.isFinite(raw.cloudUpdatedAt)
        ? raw.cloudUpdatedAt
        : prevCat.cloudUpdatedAt || 0;
      const nextLocalUpdatedAt = Number.isFinite(rawCat?.localUpdatedAt)
        ? rawCat.localUpdatedAt
        : prevCat.localUpdatedAt || Date.now();
      const basePools = {
        gemini: raw.pools.gemini || telemetryPayload.pools.gemini,
        claude: raw.pools.claude || telemetryPayload.pools.claude,
        codex: raw.pools.codex || telemetryPayload.pools.codex,
      };
      if (raw.pools['cc-pro'] && typeof raw.pools['cc-pro'] === 'object') {
        basePools['cc-pro'] = raw.pools['cc-pro'];
      } else if (telemetryPayload.pools['cc-pro']) {
        basePools['cc-pro'] = telemetryPayload.pools['cc-pro'];
      }
      for (const [k, v] of Object.entries(raw.pools)) {
        if (!k.startsWith('magpie:') || k === 'magpie:codex' || !v || typeof v !== 'object') continue;
        // 绝不让空/旧 magpie:claude 覆盖或重复阻塞第一顺位 cc-pro 池
        if (k === 'magpie:claude' && (!v.available || v.readDeferred || (raw.pools['cc-pro'] && typeof raw.pools['cc-pro'] === 'object') || basePools['cc-pro']?.available)) {
          continue;
        }
        basePools[k] = v;
      }
      // 可选后端扩展：ccPro 官方订阅额度对象并入 CC Pro（cc-pro）池，缺省时零影响
      const ccProRaw = raw.ccPro !== undefined ? raw.ccPro : telemetryPayload.ccPro;
      const mergedPools = telemetryView()?.applyCcProPool ? telemetryView().applyCcProPool(basePools, ccProRaw) : basePools;
      const nextPoolOrder = poolRouter()?.normalizePoolOrder
        ? poolRouter().normalizePoolOrder(mergedPools, raw.poolOrder)
        : [
            'gemini',
            'claude',
            'codex',
            ...Object.keys(mergedPools).filter((k) => k !== 'gemini' && k !== 'claude' && k !== 'codex'),
          ];
      telemetryPayload = {
        ...telemetryPayload,
        ...raw,
        pools: mergedPools,
        poolOrder: nextPoolOrder,
        usage: {
          ...telemetryPayload.usage,
          ...(raw.usage && typeof raw.usage === 'object' ? raw.usage : {}),
        },
        global7dCacheHitPct: nextG7,
        cloudSessions: nextCloud,
        sessionCatalog: {
          local: nextLocal,
          cloud: nextCloud,
          global7dCacheHitPct: nextG7,
          localUpdatedAt: nextLocalUpdatedAt,
          cloudUpdatedAt: nextCloudUpdatedAt,
          updatedAt: rawCat?.updatedAt || Date.now(),
        },
      };
    } else if (raw.sessionCatalog && typeof raw.sessionCatalog === 'object') {
      telemetryPayload.sessionCatalog = {
        ...(telemetryPayload.sessionCatalog || {}),
        ...raw.sessionCatalog,
      };
    } else if (telemetryPayload.usage?.source !== 'telemetry-api') {
      // 向下兼容旧版局部遥测结构（绝不覆盖已有的 telemetry-api 权威实时统计）
      telemetryPayload.usage = {
        ...telemetryPayload.usage,
        cacheHitPct: raw.cacheHitPct ?? telemetryPayload.usage.cacheHitPct,
        recentCacheHitPct: raw.recentCacheHitPct ?? telemetryPayload.usage.recentCacheHitPct,
        todayTokens: raw.todayTokens ?? telemetryPayload.usage.todayTokens,
        todayCalls: raw.todayCalls ?? telemetryPayload.usage.todayCalls,
      };
    }

    // 局部推送（无 pools）也透传每会话扩展与 ccPro 对象，确保后端增量字段即时生效
    if (!raw.pools || typeof raw.pools !== 'object') {
      if (raw.sessionTelemetry !== undefined) telemetryPayload.sessionTelemetry = raw.sessionTelemetry;
      if (raw.activeSession !== undefined) telemetryPayload.activeSession = raw.activeSession;
      if (raw.ccPro !== undefined) {
        telemetryPayload.ccPro = raw.ccPro;
        if (telemetryView()?.applyCcProPool) {
          telemetryPayload.pools = telemetryView().applyCcProPool(telemetryPayload.pools || {}, raw.ccPro);
          telemetryPayload.poolOrder = poolRouter()?.normalizePoolOrder
            ? poolRouter().normalizePoolOrder(telemetryPayload.pools, telemetryPayload.poolOrder)
            : telemetryPayload.poolOrder;
        }
      }
    }
  }

  mergeTelemetryPayload(G.__orcaPrismInitialTelemetry || G.__orcaPrismLocalTelemetry);

  // 方案 A（只读协议流旁路）+ 方案 B（DOM MutationObserver 兜底）按 sessionId 彻底隔离的流式遥测引擎
  const streamLib = G.__orcaPrismStreamTelemetry || null;
  const streamTracker = streamLib?.createSessionStreamTracker?.({ pauseGapMs: 1500, maxSessions: 32 }) || null;
  // 按 conversationKey + 模型维度隔离的展示作用域状态机（切会话 / 切模型 / 切工作区即时作废上一作用域展示）
  const conversationScope = telemetryView()?.createConversationScope?.() || null;
  let lastConversationInfo = null;
  let lastScopeHadIdentity = false;
  const statusSubEntries = new Map();
  const runtimeEnvNameMap = new Map();
  let runtimeEnvListLoading = false;
  let statusSubGen = 0;
  const activeSessionSub = {
    key: '',
    sessionId: '',
    bucketKey: '',
    envId: '',
    gen: 0,
    handle: null,
    active: false,
    retryAfterMs: 0,
  };
  let protocolEventCount = 0;
  let protocolUiTimer = 0;
  let planBObserver = null;
  let planBObservedPane = null;
  let planBRafId = 0;
  let planBTimer = 0;
  let planBSampledAt = -Infinity;
  let planBDirtyThinkingOrTool = false;
  let activeSessionKeyForPlanB = '';
  let userSubmitBound = false;

  const compactSnoozeStore = G.__orcaPrismCompactAdvisor?.createSnoozeStore?.() || null;
  let compactTestOverride = null;
  let compactToastTimer = 0;
  let quotaRefreshGuardTimer = 0;
  const quotaRefreshState = {
    refreshing: false,
    error: '',
    lastOkAt: 0,
  };
  let connectivityPollTimer = 0;
  let connectivityGuardTimer = 0;
  let connectivityTestOverride = null;
  const connectivityState = {
    status: 'checking',
    label: later('检测中'),
    checking: false,
    checkedAt: 0,
    tooltip: later('正在检测双链路连接状态…（点击立即重测）'),
    cloud: null,
    external: null,
    daemonOnline: true,
  };

  // --------------------------------------------------------------------------
  // 1. 主题明暗、6 套光学材质预设与根属性同步
  // --------------------------------------------------------------------------
  function parseRgb(str) {
    if (!str) return null;
    const m = /rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+))?/i.exec(str);
    return m ? [Number(m[1]), Number(m[2]), Number(m[3]), m[4] == null ? 1 : Number(m[4])] : null;
  }

  function detectElementOnDarkBg(el) {
    try {
      let cur = el;
      for (let i = 0; i < 6 && cur && cur !== doc.documentElement; i += 1) {
        const bg = getComputedStyle(cur).backgroundColor;
        const rgba = parseRgb(bg);
        if (rgba && rgba[3] > 0.14) {
          const lum = (0.2126 * rgba[0] + 0.7152 * rgba[1] + 0.0722 * rgba[2]) / 255;
          return lum < 0.5;
        }
        cur = cur.parentElement;
      }
    } catch {}
    return Boolean(themeInfo.dark);
  }

  // --background 可能是 oklch / color-mix 等写法，需借临时节点让浏览器解析；同一取值只解析一次，
  // 避免每轮同步都往 body 插删节点（会触发整页样式失效，并惊动自己的 body 监听）
  let themeProbeKey = null;
  let themeProbeRgb = null;
  function resolveCssColor(value) {
    if (value === themeProbeKey) return themeProbeRgb;
    const probe = doc.createElement('span');
    probe.setAttribute('data-orca-prism-ignore', '1');
    probe.style.color = value;
    probe.style.display = 'none';
    doc.body.appendChild(probe);
    themeProbeRgb = parseRgb(getComputedStyle(probe).color);
    themeProbeKey = value;
    probe.remove();
    return themeProbeRgb;
  }

  function detectOrcaThemeInfo() {
    let dark = true;
    let warm = false;
    try {
      const cls = `${html.className || ''} ${doc.body?.className || ''}`;
      const cs = getComputedStyle(html);
      const bgVal = cs.getPropertyValue('--background').trim() || getComputedStyle(doc.body).backgroundColor;
      // 取值引用其他变量或系统色时，字面相同也可能换色，不能缓存
      if (/var\(|light-dark|canvas/i.test(bgVal)) themeProbeKey = null;
      const rgb = resolveCssColor(bgVal || '#0e0e11');

      if (rgb) {
        const lum = (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
        dark = lum < 0.5;
      } else if (/\blight\b/i.test(cls) && !/\bdark\b/i.test(cls)) {
        dark = false;
      }

      const primary = cs.getPropertyValue('--primary').trim().toLowerCase();
      if (primary.includes('d97757') || primary.includes('c25934') || primary.includes('217, 119, 87')) {
        warm = true;
      }
    } catch {}
    return { dark, warm };
  }

  let themeInfo = detectOrcaThemeInfo();

  // --------------------------------------------------------------------------
  // 1b. 外观：晨线（horizon，默认）/ 经典（classic）
  //   没存过就当晨线，只在读的时候这么算，不写回设置；晨线出过错时本次运行改用经典，同样不动设置。
  // --------------------------------------------------------------------------
  const resolveLook = (cfg) => (cfg?.look === 'classic' ? 'classic' : 'horizon');
  let horizon = null;
  let horizonError = '';
  let horizonShown = null;
  // 首次挂载时后面的调度还没建好，位置跟随等它就绪
  let syncReady = false;
  let lookCfgBase = null;
  let lookCfgView = null;
  const horizonOn = () =>
    Boolean(config.enabled) && !horizonError && resolveLook(config) === 'horizon' &&
    Boolean(G.__orcaPrismHorizonBridge && G.__orcaPrismHorizonPanels);
  /** 晨线下这几样光效由静图代替，不启动；设置里的值照旧，切回经典马上生效 */
  function lookConfig() {
    if (!horizonOn()) return config;
    if (lookCfgBase !== config) {
      lookCfgBase = config;
      lookCfgView = Object.create(config, {
        convAura: { value: false, enumerable: true },
        convRipple: { value: false, enumerable: true },
        prismRim: { value: false, enumerable: true },
      });
    }
    return lookCfgView;
  }

  function destroyHorizon() {
    const old = horizon;
    horizon = null;
    try {
      old?.destroy?.();
    } catch {}
  }

  /** 晨线任何一处出错：马上撤掉，换回经典外观，记一条日志。输入框本身从头到尾是 Orca 自己的 */
  function failHorizon(err) {
    if (horizonError) return;
    const text = String(err?.message || err || tr('未知错误'));
    horizonError = text;
    destroyHorizon();
    syncRootAttributes();
    const line = tr('晨线外观出错，已退回经典外观：{0} {1}', text, String(err?.stack || '').split('\n')[1]?.trim() || '').trim();
    console.warn('[Orca Obsidian Prism] ' + line);
    try {
      G.__orcaPrismLog?.(JSON.stringify({ level: 'warn', text: line }));
    } catch {}
    setTimeout(() => {
      if (!destroyed) applyAllChanges({ rebuildMascot: true, persist: false });
    }, 0);
  }

  function syncHorizon(composerEl) {
    if (!horizonOn()) {
      if (horizon) destroyHorizon();
      return;
    }
    try {
      if (!horizon) {
        horizon = G.__orcaPrismHorizonBridge.createHorizonBridge({
          onFail: failHorizon,
          onNote: (text) => {
            try {
              G.__orcaPrismLog?.(JSON.stringify({ level: 'info', text }));
            } catch {}
          },
          isExcluded: isInsideExcludedZone,
          canAnimate: () => config.motionLevel !== 'off' && !isWindowIdle() && !matchMedia('(prefers-reduced-motion: reduce)').matches,
        });
      }
      horizon.sync({
        card: composerEl,
        dark: effectiveSurface.dark,
        pets: config.mascot !== 'off' && config.mascotDock === 'composer',
        onMove: () => syncReady && scheduleFloatingLayout(),
        onStar: syncStarOnPets,
      });
    } catch (err) {
      failHorizon(err);
    }
  }

  /** 星亮着时，宠物朝星的一侧染上暖光 */
  function syncStarOnPets() {
    try {
      const star = horizon?.star();
      mascotStage?.setRimLight?.({ active: star === 'ready', strength: 0.7, localX: horizon?.sunX() ?? -9999, toneKey: 'amber', dark: effectiveSurface.dark });
    } catch {}
  }

  function resolveEffectiveSurface() {
    themeInfo = detectOrcaThemeInfo();
    const p = config.surfacePreset || 'auto';
    if (p === 'obsidian-dark') return { dark: true, palette: 'obsidian', lightPreset: 'crystal', surface: 'obsidian-dark' };
    if (p === 'warm-dark') return { dark: true, palette: 'warm', lightPreset: 'crystal', surface: 'warm-dark' };
    if (p === 'titanium-dark') return { dark: true, palette: 'obsidian', lightPreset: 'crystal', surface: 'titanium-dark' };
    if (p === 'crystal-light') return { dark: false, palette: 'obsidian', lightPreset: 'crystal', surface: 'crystal-light' };
    if (p === 'alabaster-light') return { dark: false, palette: 'warm', lightPreset: 'alabaster', surface: 'alabaster-light' };
    if (p === 'nebula-light') return { dark: false, palette: 'obsidian', lightPreset: 'crystal', surface: 'nebula-light' };
    return {
      dark: themeInfo.dark,
      palette: themeInfo.warm ? 'warm' : 'obsidian',
      lightPreset: themeInfo.warm ? 'alabaster' : 'crystal',
      surface: 'auto',
    };
  }

  let effectiveSurface = resolveEffectiveSurface();

  function syncRootAttributes() {
    effectiveSurface = resolveEffectiveSurface();
    const active = Boolean(config.enabled);
    if (active) {
      html.setAttribute('data-orca-prism', '1');
      html.setAttribute('data-ag-cs-style', '1');
      html.setAttribute('data-ag-cs-theme', effectiveSurface.dark ? 'dark' : 'light');
      html.setAttribute('data-ag-cs-palette', effectiveSurface.palette);
      html.setAttribute('data-ag-cs-light-preset', effectiveSurface.lightPreset);
      html.setAttribute('data-ag-cs-accent', config.accentTone || 'follow');
      html.setAttribute('data-ag-cs-corners', config.cornerStyle || 'balanced');
      html.setAttribute('data-ag-cs-motion', config.motionLevel || 'ultra');
      html.setAttribute('data-ag-cs-ambient', String(config.ambientIntensity ?? 1));
      html.setAttribute('data-ag-cs-lang', I18N.language === 'zh' ? 'zh-CN' : 'en'); // 上游的周期表和滑块自带中英文，看这个属性
      html.setAttribute('data-orca-prism-glass', config.glassSurface && !horizonOn() ? '1' : '0');
      if (horizonOn()) html.setAttribute('data-orca-prism-look', 'horizon');
      else html.removeAttribute('data-orca-prism-look');
      if (effectiveSurface.surface !== 'auto') {
        html.setAttribute('data-orca-prism-surface', effectiveSurface.surface);
      } else {
        html.removeAttribute('data-orca-prism-surface');
      }
      html.style.setProperty('--op-ambient-mul', String(config.ambientIntensity ?? 1));
    } else {
      // 总开关关闭：彻底清理全部根属性（含 data-ag-cs-theme），确保 <html> 0 残留
      for (const attr of [
        'data-orca-prism',
        'data-orca-prism-glass',
        'data-orca-prism-look',
        'data-orca-prism-surface',
        'data-orca-prism-popup-open',
        'data-orca-prism-idle',
        'data-ag-cs-style',
        'data-ag-cs-theme',
        'data-ag-cs-palette',
        'data-ag-cs-light-preset',
        'data-ag-cs-accent',
        'data-ag-cs-corners',
        'data-ag-cs-motion',
        'data-ag-cs-ambient',
        'data-ag-cs-lang',
        'data-ag-cs-win-blur',
        'data-ag-cs-conv-ripple',
      ]) {
        html.removeAttribute(attr);
      }
      html.style.removeProperty('--op-ambient-mul');
    }
    const ctrlRoot = doc.getElementById(CTRL_ROOT_ID);
    if (ctrlRoot) {
      ctrlRoot.setAttribute('data-op-theme', (active ? effectiveSurface.dark : themeInfo.dark) ? 'dark' : 'light');
    }
  }

  /**
   * 常驻呼吸动画离散化：透明度动画会让合成器按显示器刷新率整窗重画，即使画面几乎没变。
   * 曲线、周期与幅度不变，只把取值固定到每秒约 12（道具灯）/ 24（底栏）步，相邻两步肉眼不可分辨
   */
  function buildBreathingOverrides() {
    const build = G.__orcaPrismRenderScheduler?.buildSteppedKeyframes;
    if (!build) return '';
    const mix = (a, b) => (k) => (a + (b - a) * k).toFixed(4);
    const lamp = mix(0.78, 1);
    const breathe = mix(0.95, 0.48);
    const pulse = mix(1, 0.45);
    const shrink = mix(1, 0.78);
    return (
      '\n' +
      build('op-hab-breath-stepped', (k) => `opacity:${lamp(k)}`, 29) +
      build('op-tele-breathe', (k) => `opacity:${breathe(k)}`, 19) +
      build('op-tele-live-pulse', (k) => `opacity:${pulse(k)};transform:scale(${shrink(k)})`, 17) +
      'html[data-orca-prism="1"] .ag-v2-habitat-prop[data-habitat-light]::before,' +
      'html[data-orca-prism="1"] .ag-v2-habitat-prop[data-habitat-light]::after{animation-name:op-hab-breath-stepped}'
    );
  }

  function mountStyleSheet() {
    let st = doc.getElementById(STYLE_ID);
    if (!st) {
      st = doc.createElement('style');
      st.id = STYLE_ID;
      st.setAttribute('data-orca-prism-owned', '1');
      (doc.head || html).appendChild(st);
    }
    st.textContent = String(G.__orcaPrismCssText || '') + buildBreathingOverrides();
    cleanups.push(() => {
      try {
        doc.getElementById(STYLE_ID)?.remove();
      } catch {}
    });
  }

  // --------------------------------------------------------------------------
  // 2. 严格精准的聊天输入区扫描（铁律：sidebarRimCount === 0，绝不误伤左侧栏与评论框）
  // --------------------------------------------------------------------------
  function isInsideExcludedZone(el) {
    if (!el || !el.closest) return true;
    return Boolean(
      el.closest(
        '.xterm, .monaco-editor, .cm-editor, aside, nav, [data-worktree-sidebar], .worktree-sidebar-scrollbar, #' +
          CTRL_ROOT_ID +
          ', #' +
          MASCOT_STAGE_ID +
          ', #' +
          VIAL_POPOVER_ID +
          ', #' +
          TELE_MINI_POPOVER_ID +
          ', #orca-prism-effort-popover, #ag-prism-periodic-picker-root, [data-orca-prism-ignore="1"]'
      )
    );
  }

  function isElVisible(el) {
    if (!el || !el.isConnected) return false;
    const rect = el.getBoundingClientRect();
    if (!rect || rect.width < 20 || rect.height < 14) return false;
    const cs = getComputedStyle(el);
    return cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) > 0.05;
  }

  /**
   * 仅认领真正的可见聊天 Composer 卡片（.native-chat-composer-card 或含模型按钮的主输入卡片）
   */
  function scanOrcaComposerBoxes() {
    if (!config.enabled) {
      for (const prev of doc.querySelectorAll('[data-ag-cs-prism-box="1"], [data-orca-prism-composer="1"]')) {
        prev.removeAttribute('data-ag-cs-prism-box');
        prev.removeAttribute('data-orca-prism-composer');
      }
      syncHorizon(null);
      return null;
    }
    const marked = new Set();
    let primaryComposer = null;
    let bestScore = -1;
    // 晨线不靠「离左边多远」排除侧栏（侧栏收起时对话会贴左），结构不对的由接入层自己放过
    const minLeft = horizonOn() ? 0 : 220;

    // 优先匹配 Orca 官方聊天 Composer 卡片类名（100% 精准排除左侧栏与右侧评论框）
    const nativeCards = doc.querySelectorAll('.native-chat-composer-card');
    for (const card of nativeCards) {
      if (isInsideExcludedZone(card) || !isElVisible(card)) continue;
      const r = card.getBoundingClientRect();
      if (r.width < 260 || r.height < 52 || r.left < minLeft) continue;
      marked.add(card);
      card.setAttribute('data-orca-prism-composer', '1');
      const score = r.bottom * 1.4 + Math.min(r.width, 960) * 0.5;
      if (score > bestScore) {
        bestScore = score;
        primaryComposer = card;
      }
    }

    // 回退路径：若 Orca 未来更换类名，仅匹配包含模型按钮的可见输入卡片
    if (marked.size === 0) {
      const mBtn = hostBridge()?.findVisibleModelButton?.(doc);
      if (mBtn && !isInsideExcludedZone(mBtn)) {
        let cur = mBtn.parentElement;
        for (let d = 0; cur && d < 6 && cur !== doc.body; d += 1, cur = cur.parentElement) {
          const r = cur.getBoundingClientRect();
          if (r.width >= 280 && r.height >= 56 && r.height < window.innerHeight * 0.5 && r.left >= 220) {
            if (cur.querySelector('textarea, [contenteditable="true"], [data-lexical-editor="true"]')) {
              marked.add(cur);
              cur.setAttribute('data-orca-prism-composer', '1');
              primaryComposer = cur;
              break;
            }
          }
        }
      }
    }

    const rimEnabled = Boolean(config.enabled) && Boolean(lookConfig().prismRim);
    for (const prev of doc.querySelectorAll('[data-ag-cs-prism-box="1"], [data-orca-prism-composer="1"]')) {
      if (prev.closest?.('#ag-prism-periodic-picker-root')) continue;
      if (!rimEnabled || !marked.has(prev)) {
        prev.removeAttribute('data-ag-cs-prism-box');
        if (!config.enabled || !marked.has(prev)) prev.removeAttribute('data-orca-prism-composer');
      }
    }
    if (rimEnabled) {
      for (const box of marked) {
        if (box.getAttribute('data-ag-cs-prism-box') !== '1') {
          box.setAttribute('data-ag-cs-prism-box', '1');
        }
      }
    }

    syncHorizon(primaryComposer);
    return primaryComposer;
  }

  // --------------------------------------------------------------------------
  // 3. 弹窗避让守卫（基于真实几何矩形交集：仅当浮层确实遮挡宠物区域时才隐退，打开右上角 Prism 设置面板时宠物全程所见即所得）
  // --------------------------------------------------------------------------
  let periodicBridge = null;
  let effortBridge = null;
  let opticsBridge = null;
  const POPUP_AVOID_PAD_PX = 4;

  function rectsOverlap(a, b, pad = POPUP_AVOID_PAD_PX) {
    if (!a || !b || a.width <= 0 || a.height <= 0 || b.width <= 0 || b.height <= 0) return false;
    return !(
      a.right + pad <= b.left ||
      a.left - pad >= b.right ||
      a.bottom + pad <= b.top ||
      a.top - pad >= b.bottom
    );
  }

  function getMascotAvoidanceRect() {
    if (!mascotHostEl || !mascotHostEl.isConnected) return null;
    if (mascotHostEl.style.display === 'none') return null;
    const r = mascotHostEl.getBoundingClientRect();
    return r && r.width > 0 && r.height > 0 ? r : null;
  }

  function collectOpenPopupRects() {
    const rects = [];
    const pushElRect = (el) => {
      if (!el || !el.isConnected) return;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return;
      const r = el.getBoundingClientRect();
      if (r && r.width > 0 && r.height > 0) rects.push(r);
    };

    const vialEl = vialPopoverEl?.isConnected ? vialPopoverEl : doc.getElementById(VIAL_POPOVER_ID);
    if (vialEl && vialEl.getAttribute('data-open') === '1') pushElRect(vialEl);

    const miniEl = teleMiniPopoverEl?.isConnected ? teleMiniPopoverEl : doc.getElementById(TELE_MINI_POPOVER_ID);
    if (miniEl && miniEl.getAttribute('data-open') === '1') pushElRect(miniEl);

    // 顶部 Prism 设置面板严格按真实几何位置判断，常规窗口不覆盖宠物区时保持宠物可见
    const ctrlPanel = doc.getElementById('orca-prism-ctrl-panel');
    if (ctrlPanel && ctrlPanel.getAttribute('data-open') === '1') pushElRect(ctrlPanel);

    const periodicRoot = doc.getElementById('ag-prism-periodic-picker-root');
    if (periodicRoot && (periodicRoot.getAttribute('data-open') === '1' || periodicBridge?.isOpen?.())) {
      const innerPanel =
        periodicRoot.querySelector('.ag-pp2d-panel, .ag-pp-panel, .ag-pp-stage, .ag-pp-drawer') || periodicRoot;
      pushElRect(innerPanel);
    }

    const effortEl = doc.getElementById('orca-prism-effort-popover');
    if (effortEl && (effortEl.getAttribute('data-open') === '1' || effortBridge?.isOpen?.())) {
      pushElRect(effortEl);
    }

    const modelSearch =
      hostBridge()?.findModelSelectorSearchInput?.(doc) ||
      doc.querySelector('input[placeholder*="搜索模型" i], input[placeholder*="Search model" i]');
    if (modelSearch && isElVisible(modelSearch)) {
      const container =
        modelSearch.closest?.('[data-radix-popper-content-wrapper], [role="dialog"], [role="menu"]') ||
        modelSearch.parentElement?.parentElement ||
        modelSearch;
      pushElRect(container);
    }

    const overlays = doc.querySelectorAll(
      '[data-radix-popper-content-wrapper], [role="menu"], [role="dialog"], [aria-modal="true"]'
    );
    for (const el of overlays) {
      if (
        el.id === CTRL_ROOT_ID ||
        el.id === VIAL_POPOVER_ID ||
        el.id === TELE_MINI_POPOVER_ID ||
        el.id === 'orca-prism-effort-popover' ||
        el.closest?.('#' + CTRL_ROOT_ID)
      ) {
        continue;
      }
      if (isElVisible(el)) pushElRect(el);
    }

    return rects;
  }

  function hasOverlappingPopupOrMenu() {
    if (!config.enabled) {
      anyPopupOpen = false;
      return false;
    }
    const popupRects = collectOpenPopupRects();
    anyPopupOpen = popupRects.length > 0;
    if (!anyPopupOpen) return false;
    const mascotRect = getMascotAvoidanceRect();
    if (!mascotRect) return false;
    for (let i = 0; i < popupRects.length; i += 1) {
      if (rectsOverlap(popupRects[i], mascotRect)) return true;
    }
    return false;
  }

  // 最近一次检查时是否有任何浮层开着；没有浮层时对话区滚动与宠物避让无关，可以整段跳过
  let anyPopupOpen = false;

  function enqueueLayoutWrite(write) {
    const geo = popoverGeometry();
    return geo?.enqueueWrite ? geo.enqueueWrite(write) : write();
  }

  function syncPopupAvoidance() {
    const overlapped = hasOverlappingPopupOrMenu();
    enqueueLayoutWrite(() => {
      if (overlapped) {
        if (html.getAttribute('data-orca-prism-popup-open') !== '1') {
          html.setAttribute('data-orca-prism-popup-open', '1');
        }
      } else if (html.hasAttribute('data-orca-prism-popup-open')) {
        html.removeAttribute('data-orca-prism-popup-open');
      }
      return false;
    });
  }

  // --------------------------------------------------------------------------
  // 4. 三池配额解析、动态倒计时与实时上下文采集（彻底消灭串池！）
  // --------------------------------------------------------------------------
  function parseTokenAmount(str) {
    if (!str) return 0;
    const m = /([\d.]+)\s*([kKmM])?/.exec(String(str));
    if (!m) return 0;
    const n = Number(m[1]);
    const unit = (m[2] || '').toLowerCase();
    if (unit === 'm') return Math.round(n * 1_000_000);
    if (unit === 'k') return Math.round(n * 1_000);
    return Math.round(n);
  }

  function formatTokCompact(n) {
    if (!Number.isFinite(n) || n <= 0) return '0';
    if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(2)}M`;
    if (n >= 1_000) return `${+(n / 1_000).toFixed(1)}k`;
    return String(Math.round(n));
  }

  function formatLiveCountdown(resetAtIso, fallbackText) {
    if (resetAtIso) {
      const ts = Date.parse(resetAtIso);
      if (Number.isFinite(ts) && new Date(ts).getUTCFullYear() > 1971) {
        const diffMs = ts - Date.now();
        if (diffMs <= 0) return '';
        const totalMins = Math.floor(diffMs / 60_000);
        const days = Math.floor(totalMins / 1440);
        const hours = Math.floor((totalMins % 1440) / 60);
        const mins = totalMins % 60;
        if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
        if (hours > 0) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
        return `${Math.max(1, mins)}m`;
      }
    }
    return String(fallbackText || '').trim();
  }

  function formatPctNum(v) {
    if (typeof v !== 'number' || !Number.isFinite(v)) return null;
    const clamped = Math.max(0, Math.min(100, v));
    return Math.abs(clamped - Math.round(clamped)) < 0.05 ? String(Math.round(clamped)) : clamped.toFixed(1);
  }

  function formatQuotaFetchedTime(isoStr) {
    if (!isoStr || typeof isoStr !== 'string') return '';
    const ts = Date.parse(isoStr);
    if (!Number.isFinite(ts) || new Date(ts).getUTCFullYear() <= 1971) return '';
    const d = new Date(ts);
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    const sameDay =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate();
    return sameDay ? hm : `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${hm}`;
  }

  function formatQuotaWindowText(win) {
    if (!win || typeof win.remainingPct !== 'number') return '—';
    const pctStr = formatPctNum(win.remainingPct);
    const rst = formatLiveCountdown(win.resetAt, win.resetText);
    return rst ? `${pctStr}% · ${rst}` : `${pctStr}%`;
  }

  /**
   * 严格按当前模型名、Orca Fiber agent 与动态 Magpie 配额池归类所属配额池，绝不串池
   */
  function resolveActivePoolId(modelLabel, agentName) {
    const router = poolRouter();
    if (router && typeof router.resolveActivePoolId === 'function') {
      return router.resolveActivePoolId(modelLabel, agentName, telemetryPayload.pools, telemetryPayload.poolOrder);
    }
    const m = String(modelLabel || '').toLowerCase();
    const a = String(agentName || '').toLowerCase();
    if (/\b(codex|gpt|openai|o[134])\b/.test(m)) return 'codex';
    if (/\b(gemini|neon|carbon|hydrogen|helium|argon|flash|orchestrator)\b|编排/.test(m)) return 'gemini';
    if (/\b(claude|opus|sonnet|haiku|fable)\b/.test(m)) {
      return a.includes('claude') && !a.includes('antigravity') && a !== 'pi' ? 'cc-pro' : 'claude';
    }
    if (a.includes('codex')) return 'codex';
    if (a.includes('claude') && !a.includes('antigravity') && a !== 'pi') return 'cc-pro';
    if (a.includes('claude')) return 'claude';
    return 'gemini';
  }

  /**
   * 仅通过上游 vendor/periodic-picker/model-catalog.js 查表解析周期表元素方标；未知模型返回 null（绝不虚构假元素）
   */
  function resolvePeriodicBadge(rawLabel) {
    const label = String(rawLabel || '').trim();
    if (!label) return null;
    const cat = G.__agPeriodicModelCatalog;
    if (cat && typeof cat.parseElementModelLabel === 'function') {
      try {
        const hit = cat.parseElementModelLabel({ label });
        if (hit && hit.slotZ && hit.symbol) {
          return { brand: 'gemini', num: String(hit.slotZ), sym: String(hit.symbol) };
        }
      } catch {}
    }
    return null;
  }

  function getOrderedPoolIds() {
    const router = poolRouter();
    if (router && typeof router.normalizePoolOrder === 'function') {
      return router.normalizePoolOrder(telemetryPayload.pools, telemetryPayload.poolOrder);
    }
    return ['gemini', 'claude', 'codex'];
  }

  function readCcProAccountContext(sessionContext = null) {
    const hasActiveSessionHint = Boolean(
      sessionContext &&
        (sessionContext.isRemote ||
          sessionContext.sessionId ||
          sessionContext.tabId ||
          sessionContext.worktreePath)
    );
    const isRemoteOpt = hasActiveSessionHint ? Boolean(sessionContext.isRemote) : null;
    const bridgeCtx = hostBridge()?.readOrcaClaudeAccountContext?.(doc, { isRemote: isRemoteOpt }) || null;
    if (bridgeCtx) return bridgeCtx;
    if (hasActiveSessionHint) {
      return {
        envScope: sessionContext.isRemote ? 'remote' : 'local',
        selectedAccountId: null,
        selectedEmail: null,
        isSystemDefault: false,
        orcaNativeUsage: null,
      };
    }
    return null;
  }

  function getPoolData(poolId, ccProContext = null) {
    const pools = telemetryPayload.pools || {};
    if (poolId === 'cc-pro') {
      const rawCc = pools['cc-pro'] || {
        id: 'cc-pro',
        kind: 'window',
        label: 'Claude Code',
        tabLabel: 'CC Pro',
        provider: 'Claude Code · Official',
        available: false,
        h5: null,
        weekly: null,
        ccProStatus: 'none',
        ccProError: null,
      };
      const router = poolRouter();
      const salt = rawCc.codeSalt || telemetryPayload.accountCodeSalt;
      if (salt && router?.resolveCodedPool) {
        return router.resolveCodedPool(rawCc, ccProContext, () => {
          if (!destroyed && config.enabled) scheduleProtocolUiSync();
        }, salt);
      }
      if (router && typeof router.resolveEffectiveCcProPool === 'function') {
        return router.resolveEffectiveCcProPool(rawCc, ccProContext) || rawCc;
      }
      return rawCc;
    }
    if (poolId && pools[poolId]) return pools[poolId];
    return (
      pools.gemini || {
        id: 'gemini',
        kind: 'window',
        label: 'Gemini',
        tabLabel: 'Gemini',
        provider: 'AGY · Gemini',
        available: false,
        h5: null,
        weekly: null,
      }
    );
  }

  /**
   * 采集当前可见会话的定位上下文（严格区分本机工作区会话、远端 Bot 会话与空白 0 轮会话）
   */
  function buildVisibleSessionContext(composerEl, fiberState, modelRaw, usedTokens, hasContextData, streamMeta) {
    const pane = composerEl?.closest?.('.native-chat-appearance') || hostBridge()?.findVisibleChatPane?.(doc) || null;
    const worktreePath = String(fiberState?.worktreePath || '');

    // 读取输入框正下方的轻量宿主/Bot 信息条（如 "198.51.100.10 bot-alpha" 或 "local my-project"）
    let footerText = '';
    try {
      const stripParent = composerEl?.parentElement;
      if (stripParent) {
        for (const ch of stripParent.children) {
          if (ch === composerEl || ch.contains(composerEl)) continue;
          const t = (ch.textContent || '').trim();
          if (t && t.length <= 140) footerText += ' ' + t;
        }
      }
      footerText = footerText.trim();
    } catch {}

    const hasWinLocalPath = /^[a-z]:[\\/]/i.test(worktreePath);
    const hasRemoteEnv = Boolean(
      fiberState?.runtimeEnvironmentId && !/^(?:local|desktop|host)$/i.test(String(fiberState.runtimeEnvironmentId).trim())
    );
    const remoteIpMatch = /\b\d{1,3}(?:\.\d{1,3}){3}\b/.exec(footerText);
    const isRemote = Boolean(
      hasRemoteEnv ||
        fiberState?.botGroup ||
        fiberState?.roomId ||
        (!hasWinLocalPath && Boolean(remoteIpMatch))
    );

    let botName = String(fiberState?.botName || '').trim();
    if (isRemote && !botName) {
      if (remoteIpMatch) {
        const afterIp = footerText.slice(remoteIpMatch.index + remoteIpMatch[0].length).trim();
        botName = (afterIp.split(/[\s·|]+/)[0] || '').replace(/(?:Google|Claude|Codex|OpenAI|账号)+$/i, '').trim();
      }
      if (!botName) {
        const replyMatch = /回复[：:]\s*([^\s·|]{1,24})/.exec(footerText);
        if (replyMatch) botName = replyMatch[1];
      }
    }

    // 优先采用协议层 subscribeStatus / Fiber 的官方 conversationName，绝不误取无关侧边栏标题
    let tabTitle = String(streamMeta?.conversationName || fiberState?.conversationName || '').trim().slice(0, 100);
    if (!tabTitle) {
      try {
        const activeItem =
          doc.querySelector('[role="tab"][aria-selected="true"]') ||
          doc.querySelector('aside [aria-selected="true"], aside [data-active="true"], aside [data-selected="true"]');
        tabTitle = (activeItem?.textContent || '').trim().slice(0, 80);
      } catch {}
    }

    const providerSessionId = String(streamMeta?.providerSessionId || fiberState?.providerSessionId || '').trim();

    // 仅在无上下文统计且未运行时检查正文区域长度，避免每轮扫大段文本
    let transcriptTextLen = 0;
    let hasMessages = Boolean(hasContextData || usedTokens > 0 || fiberState?.isWorking || streamMeta?.liveKv?.turns > 0);
    if (!hasMessages && pane) {
      try {
        for (const ch of pane.children) {
          if (!ch || ch.getAttribute?.('data-orca-prism-ignore') === '1') continue;
          if (composerEl && (ch === composerEl || ch.contains(composerEl))) continue;
          const len = (ch.textContent || '').trim().length;
          transcriptTextLen += len;
          if (transcriptTextLen >= 80) {
            hasMessages = true;
            break;
          }
        }
      } catch {}
    }

    const envId = fiberState?.runtimeEnvironmentId ? String(fiberState.runtimeEnvironmentId).trim() : '';
    const envHostName = envId ? runtimeEnvNameMap.get(envId) || '' : '';
    if (isRemote && envId && !envHostName && !runtimeEnvListLoading && config.enabled && !destroyed) {
      refreshRuntimeEnvironmentNames();
    }
    // 明确透传 host / executionHost，确保 session-kv-matcher.js 的租户/异宿主硬守卫在实机生效
    const executionHost = isRemote ? envId || remoteIpMatch?.[0] || 'cloud' : 'local';
    const host = isRemote ? envHostName || remoteIpMatch?.[0] || envId || 'cloud' : 'local';

    return {
      sessionId: String(fiberState?.sessionId || ''),
      providerSessionId,
      tabId: String(fiberState?.tabId || ''),
      agent: String(fiberState?.agent || ''),
      modelRaw: String(modelRaw || ''),
      worktreePath,
      isRemote,
      host,
      executionHost,
      botName,
      tabTitle,
      usedTokens,
      hasContextData,
      isWorking: Boolean(fiberState?.isWorking || streamMeta?.active),
      hasMessages,
      transcriptTextLen,
      protocolKv: streamMeta?.liveKv || null,
      directCacheHitPct: Number.isFinite(fiberState?.directCacheHitPct) ? fiberState.directCacheHitPct : null,
    };
  }

  /**
   * 采集当前可见会话的模型、Fiber 真实上下文窗口、对应真实配额池、吞吐速率与真实会话级缓存命中率
   */
  let lastLive = null;
  let lastLiveAt = 0;
  // 试管动画逐帧取数时复用最近一次采集结果（弹窗打开期间每 650ms 与每次协议事件都会重新采集）
  function recentLiveTelemetry() {
    return lastLive && performance.now() - lastLiveAt < 700 ? lastLive : collectLiveTelemetry(currentComposerEl);
  }

  function collectLiveTelemetry(composerEl) {
    lastLive = collectLiveTelemetryNow(composerEl);
    lastLiveAt = performance.now();
    return lastLive;
  }

  function collectLiveTelemetryNow(composerEl) {
    const scope = composerEl || doc;
    const br = hostBridge();
    const modelBtn = br?.findVisibleModelButton?.(scope) || br?.findVisibleModelButton?.(doc) || null;
    const fiberState = modelBtn ? br?.readOrcaFiberState?.(modelBtn) : null;

    // 1) 当前模型与推理强度
    let modelName = '—';
    let modelRaw = '';
    if (fiberState?.modelOption?.kind?.currentValue) {
      const curVal = fiberState.modelOption.kind.currentValue;
      const hit = (fiberState.modelOption.kind.choices || []).find((c) => c.value === curVal);
      const effVal = fiberState.effortOption?.kind?.currentValue || '';
      const effHit = (fiberState.effortOption?.kind?.choices || []).find((c) => c.value === effVal);
      modelRaw = String(hit?.label || curVal);
      modelName = effHit?.label ? `${modelRaw} · ${effHit.label}` : modelRaw;
    } else if (modelBtn) {
      const aria = modelBtn.getAttribute('aria-label') || '';
      const m = /模型\s+([^,，]+)/.exec(aria);
      modelRaw = (m ? m[1] : modelBtn.textContent || '').trim();
      modelName = modelRaw.replace(/\s*·\s*/g, ' · ');
    }

    // 2) 配额池路由：模型 + agent 精确归类（官方 claude 引擎 → cc-pro；pi 引擎 → Magpie 余额池），稍后可被守护进程会话级归属覆写
    const tv = telemetryView();
    const agentName = String(fiberState?.agent || '');
    let activePoolId = resolveActivePoolId(modelRaw || modelName, agentName);

    // 3) 当前上下文窗口：Fiber contextUsage → 上下文按钮 aria → 协议流 usage_update → 守护进程每会话扩展 → 已匹配会话目录
    const advisor = G.__orcaPrismCompactAdvisor;
    const defaultWindowTokens = advisor?.resolveDefaultContextWindow
      ? advisor.resolveDefaultContextWindow({ modelRaw, modelName, agent: agentName })
      : 512_000;
    let usedTokens = 0;
    let maxTokens = defaultWindowTokens;
    let hasExplicitMax = false;
    let usedPct = 0;
    let hasContextData = false;
    let contextSource = 'none';
    const recomputeUsedPct = () =>
      maxTokens > 0 ? Math.max(0, Math.min(100, Math.round((usedTokens / maxTokens) * 100))) : 0;

    const ctxBtn =
      [...(scope.querySelectorAll?.('button[data-native-chat-context-usage], button[aria-label^="上下文 "], button[aria-label^="Context "]') || [])].find(isElVisible) ||
      [...doc.querySelectorAll('button[data-native-chat-context-usage], button[aria-label^="上下文 "], button[aria-label^="Context "]')].find(isElVisible) ||
      null;

    const fiberCtx = fiberState?.contextUsage && typeof fiberState.contextUsage === 'object' ? fiberState.contextUsage : null;
    const fiberWinRaw = Number(fiberCtx?.windowTokens ?? fiberCtx?.maxTokens ?? fiberCtx?.contextWindow ?? fiberCtx?.limit);
    const fiberUsedRaw = Number(fiberCtx?.usedTokens ?? fiberCtx?.used);
    if (fiberCtx && ((Number.isFinite(fiberWinRaw) && fiberWinRaw > 0) || (Number.isFinite(fiberUsedRaw) && fiberUsedRaw > 0))) {
      usedTokens = Number.isFinite(fiberUsedRaw) && fiberUsedRaw > 0 ? Math.round(fiberUsedRaw) : 0;
      if (Number.isFinite(fiberWinRaw) && fiberWinRaw > 0) {
        maxTokens = Math.max(1000, Math.round(fiberWinRaw));
        hasExplicitMax = true;
      }
      usedPct =
        typeof fiberCtx.percentage === 'number'
          ? Math.max(0, Math.min(100, Math.round(fiberCtx.percentage)))
          : recomputeUsedPct();
      hasContextData = true;
      contextSource = 'fiber';
    } else if (ctxBtn) {
      const aria = ctxBtn.getAttribute('aria-label') || '';
      const mTok = /([\d.]+\s*[kKmM]?)\s*\/\s*([\d.]+\s*[kKmM]?)/.exec(aria);
      const mPct = /已用\s*(\d+(?:\.\d+)?)%/.exec(aria) || /(\d+(?:\.\d+)?)%/.exec(aria);
      if (mTok) {
        usedTokens = parseTokenAmount(mTok[1]);
        maxTokens = Math.max(1000, parseTokenAmount(mTok[2]));
        hasExplicitMax = true;
        hasContextData = true;
      }
      if (mPct) {
        usedPct = Math.max(0, Math.min(100, Math.round(Number(mPct[1]))));
        hasContextData = true;
      } else if (usedTokens > 0 && maxTokens > 0) {
        usedPct = recomputeUsedPct();
      }
      if (hasContextData) contextSource = 'aria';
    }

    // 4) 绑定当前可见会话的方案 A 只读协议旁路与按 envId + sessionId + provider 隔离的流式遥测
    const usage = telemetryPayload.usage || {};
    const liveSessionId = String(fiberState?.sessionId || '');
    const liveEnvId = fiberState?.runtimeEnvironmentId ? String(fiberState.runtimeEnvironmentId) : '';
    const baseSessionKey =
      liveSessionId ||
      String(fiberState?.tabId || '') ||
      `${fiberState?.worktreePath || 'local'}|${modelRaw || modelName || 'default'}`;
    const liveProviderKey =
      streamLib?.normalizeProviderKey?.(agentName, modelRaw || modelName) ||
      agentName.trim().toLowerCase() ||
      activePoolId;
    const sessionKey =
      streamLib?.buildScopedSessionKey?.(baseSessionKey, liveProviderKey, modelRaw, liveEnvId) ||
      `${liveEnvId || 'local'}::${baseSessionKey}::${liveProviderKey}`;

    if (config.enabled && !destroyed) {
      syncActiveProtocolSubscription(liveSessionId, liveEnvId, sessionKey);
    }

    if (streamTracker && sessionKey && (agentName || modelRaw || fiberState?.providerSessionId)) {
      streamTracker.updateSessionMeta?.(sessionKey, {
        agent: agentName,
        provider: liveProviderKey,
        model: modelRaw || '',
        providerSessionId: fiberState?.providerSessionId || '',
      });
    }

    const streamMeta = streamTracker?.getSessionMetrics?.(sessionKey) || null;
    if (!hasExplicitMax && typeof streamMeta?.contextMax === 'number' && streamMeta.contextMax > 0) {
      maxTokens = Math.max(1000, Math.round(streamMeta.contextMax));
      hasExplicitMax = true;
      if (hasContextData && usedTokens > 0) usedPct = recomputeUsedPct();
    }
    if ((!hasContextData || usedTokens <= 0) && typeof streamMeta?.contextUsed === 'number' && streamMeta.contextUsed > 0) {
      usedTokens = Math.round(streamMeta.contextUsed);
      usedPct = recomputeUsedPct();
      hasContextData = true;
      contextSource = 'protocol';
    }
    const providerSessionId = String(streamMeta?.providerSessionId || fiberState?.providerSessionId || '').trim();

    // 4.1) 会话作用域：按 conversationKey + 模型维度隔离，切会话 / 切模型 / 切工作区瞬间作废上一作用域展示
    const conversationKey =
      tv?.buildConversationKey?.({
        sessionId: liveSessionId,
        tabId: fiberState?.tabId,
        envId: liveEnvId,
        worktreePath: fiberState?.worktreePath,
        modelRaw: modelRaw || modelName,
      }) || sessionKey;
    // 身份门控：已锁定有身份会话后，单帧 Fiber 读取失败（按钮重渲染）不得被误判为切会话，避免钉选标签被重置与「同步中」闪烁
    const scopeHasIdentity = Boolean(liveSessionId || fiberState?.tabId);
    const canObserveScope = Boolean(conversationScope) && (scopeHasIdentity || !lastScopeHadIdentity);
    if (canObserveScope) lastScopeHadIdentity = scopeHasIdentity;
    const scopeInfo = canObserveScope
      ? conversationScope.observe({
          baseKey: conversationKey,
          modelKey: tv?.normalizeModelScope ? tv.normalizeModelScope(modelRaw || modelName) : String(modelRaw || modelName),
          fingerprint: tv?.metricsFingerprint ? tv.metricsFingerprint(streamMeta) : '',
          nowMs: Date.now(),
        })
      : {
          conversationKey,
          changed: false,
          sessionChanged: false,
          modelChanged: false,
          generation: 0,
          settling: false,
          suppressCarryover: false,
          sinceSwitchMs: Infinity,
        };
    if (scopeInfo.changed && scopeInfo.generation > 1) onConversationScopeChanged(scopeInfo);

    // 4.2) 守护进程每会话扩展字段（严格身份校验：异会话 / 无身份 / 非法数值一律拒收）
    const sessionExt = tv?.pickSessionExtension
      ? tv.pickSessionExtension(telemetryPayload, { conversationKey, sessionId: liveSessionId, providerSessionId })
      : null;
    if (sessionExt) {
      if (!hasExplicitMax && sessionExt.contextMax !== null) {
        maxTokens = Math.max(1000, Math.round(sessionExt.contextMax));
        hasExplicitMax = true;
        if (hasContextData && usedTokens > 0) usedPct = recomputeUsedPct();
      }
      if ((!hasContextData || usedTokens <= 0) && sessionExt.contextUsed !== null && sessionExt.contextUsed > 0) {
        usedTokens = Math.round(sessionExt.contextUsed);
        usedPct = recomputeUsedPct();
        hasContextData = true;
        contextSource = 'daemon';
      }
    }

    // 4.3) 守护进程会话级 quotaPoolId / quotaSource 命中真实存在的池时优先于模型路由
    const quotaOverride = tv?.resolveQuotaPoolOverride ? tv.resolveQuotaPoolOverride(sessionExt, telemetryPayload.pools) : '';
    if (quotaOverride) activePoolId = quotaOverride;
    const sessionContext = buildVisibleSessionContext(composerEl, fiberState, modelRaw, usedTokens, hasContextData, streamMeta);
    const ccProContext = readCcProAccountContext(sessionContext);
    const activePoolExists = Boolean(telemetryPayload.pools && telemetryPayload.pools[activePoolId]);
    const activePool = getPoolData(activePoolId, ccProContext);
    const kvLib = G.__orcaPrismSessionKv;
    const catalog = telemetryPayload.sessionCatalog || {
      local: [],
      cloud: Array.isArray(telemetryPayload.cloudSessions) ? telemetryPayload.cloudSessions : [],
      global7dCacheHitPct: Number.isFinite(telemetryPayload.global7dCacheHitPct) ? telemetryPayload.global7dCacheHitPct : null,
    };
    const matcherKv = kvLib?.resolveSessionKv
      ? kvLib.resolveSessionKv(sessionContext, catalog)
      : { matched: false, isBlank: !sessionContext.hasMessages, cacheHitPct: null, lastHitPct: null, source: 'none' };
    const sessionKv = tv?.mergeExtensionIntoSessionKv
      ? tv.mergeExtensionIntoSessionKv(matcherKv, sessionExt, sessionContext.isRemote ? 'cloud' : 'local')
      : matcherKv;

    // 已匹配会话目录补全上下文窗口上限（如 Opus 1M）与最近一轮上下文用量
    if (!hasExplicitMax && sessionKv?.matched && typeof sessionKv.contextLimit === 'number' && sessionKv.contextLimit > 0) {
      maxTokens = Math.max(1000, Math.round(sessionKv.contextLimit));
      hasExplicitMax = true;
      if (hasContextData && usedTokens > 0) usedPct = recomputeUsedPct();
    }
    if ((!hasContextData || usedTokens <= 0) && sessionKv?.matched && typeof sessionKv.lastContextTokens === 'number' && sessionKv.lastContextTokens > 0) {
      usedTokens = Math.round(sessionKv.lastContextTokens);
      usedPct = recomputeUsedPct();
      hasContextData = true;
      contextSource = 'catalog';
      sessionContext.usedTokens = usedTokens;
      sessionContext.hasContextData = true;
    }
    // 窗口刻度：实测上限为准；否则按模型推断（官方 Claude Code Opus 1M / 其余 Claude 200k 等，见 compact-advisor）
    const contextScale = tv?.resolveContextScale
      ? tv.resolveContextScale({
          modelRaw: modelRaw || modelName,
          agent: agentName,
          maxTokens,
          hasContextData,
          measured: hasExplicitMax,
          defaultTokens: defaultWindowTokens,
        })
      : null;
    if (!hasExplicitMax && contextScale?.windowTokens && contextScale.windowTokens !== maxTokens) {
      maxTokens = contextScale.windowTokens;
      if (hasContextData && usedTokens > 0) usedPct = recomputeUsedPct();
    }

    // 按需触发一次轻量 ?live=0 云端会话列表同步（零额度探测）：仅在远端未命中且云端快照陈旧 >15s 时单飞拉取
    if (
      config.enabled &&
      !destroyed &&
      sessionContext.isRemote &&
      !sessionKv.matched &&
      !sessionKv.isBlank &&
      sessionContext.providerSessionId &&
      typeof G.__orcaPrismSyncCloudSessions === 'function'
    ) {
      const now = Date.now();
      const cloudAgeMs = now - (Number(catalog.cloudUpdatedAt) || 0);
      const syncKey = `${sessionKey}:${sessionContext.providerSessionId}`;
      if (cloudAgeMs > 15_000 && (syncKey !== lastCloudSyncSessionKey || now - lastCloudSyncRequestAt > 30_000)) {
        lastCloudSyncSessionKey = syncKey;
        lastCloudSyncRequestAt = now;
        try {
          G.__orcaPrismSyncCloudSessions(JSON.stringify({ reason: 'unmatched-remote', force: false }));
        } catch {}
      }
    }
    const fallbackGlobal7dPct = Number.isFinite(catalog.global7dCacheHitPct)
      ? catalog.global7dCacheHitPct
      : Number.isFinite(telemetryPayload.global7dCacheHitPct)
      ? telemetryPayload.global7dCacheHitPct
      : null;
    const kvDisplay = kvLib?.formatCacheHitDisplay
      ? kvLib.formatCacheHitDisplay(sessionKv, fallbackGlobal7dPct)
      : { label: tr('缓存命中'), valueText: '—', barPct: null, source: 'none' };

    const cacheHitPct = typeof kvDisplay.barPct === 'number' ? kvDisplay.barPct : null;

    // 4.4) 会话阶段（同步中 / 待首轮 / 生成中 / 远端云端同步 / 远端未收录 / 本机待写入 / 已匹配）
    const cloudSyncPending = tv?.isCloudSyncPending
      ? tv.isCloudSyncPending({ lastRequestAt: lastCloudSyncRequestAt, cloudUpdatedAt: catalog.cloudUpdatedAt, nowMs: Date.now() })
      : false;
    const phase = tv?.classifySessionPhase
      ? tv.classifySessionPhase({
          hasIdentity: Boolean(liveSessionId || fiberState?.tabId || providerSessionId),
          sessionKv,
          isWorking: sessionContext.isWorking,
          isRemote: sessionContext.isRemote,
          settling: Boolean(scopeInfo.settling),
          cloudSyncPending: Boolean(sessionContext.isRemote && cloudSyncPending),
        })
      : null;

    // 4.5) 吞吐速率：严格只取当前会话作用域实测（协议 / DOM / 守护进程每会话扩展），
    //      全局云端均值（usage.avgTps 为全渠道当日均值）绝不冒充本会话速率，仅作为标注清晰的参考注记
    const cloudAvgTps = typeof usage.avgTps === 'number' && usage.avgTps > 0 ? usage.avgTps : null;
    const cloudAvgTtft = typeof usage.avgTtftSec === 'number' && usage.avgTtftSec > 0 ? usage.avgTtftSec : null;
    const isWorkingNow = Boolean(streamMeta?.active || fiberState?.isWorking);
    const speed = tv?.resolveSessionSpeed
      ? tv.resolveSessionSpeed({
          streamMeta,
          ext: sessionExt,
          suppressCarryover: Boolean(scopeInfo.suppressCarryover),
          isWorking: isWorkingNow,
          formatSourceLabel: (meta) =>
            streamLib?.formatStreamSourceLabel ? streamLib.formatStreamSourceLabel(meta, false) : tr('实时观测 (估算)'),
        })
      : resolveLegacySessionSpeed(streamMeta);

    // 5) Compact 压缩顾问评估（按真实自动压缩红线、运行态静默、热缓存 >=90% 保护、按 sessionId 独立暂缓）
    const snoozeState = compactSnoozeStore?.get?.(sessionKey) || null;
    const effectiveUsed =
      compactTestOverride && Number.isFinite(Number(compactTestOverride.usedTokens))
        ? Number(compactTestOverride.usedTokens)
        : usedTokens;
    const effectiveHasCtx =
      compactTestOverride && typeof compactTestOverride.hasContextData === 'boolean'
        ? compactTestOverride.hasContextData
        : hasContextData;
    const effectiveWorking =
      compactTestOverride && typeof compactTestOverride.isWorking === 'boolean'
        ? compactTestOverride.isWorking
        : isWorkingNow;
    const effectiveCachePct =
      compactTestOverride && 'cacheHitPct' in compactTestOverride
        ? compactTestOverride.cacheHitPct
        : cacheHitPct;
    const effectiveModelRaw =
      compactTestOverride && typeof compactTestOverride.modelRaw === 'string'
        ? compactTestOverride.modelRaw
        : modelRaw;
    const effectiveMaxTokens =
      compactTestOverride && Number.isFinite(Number(compactTestOverride.maxTokens))
        ? Number(compactTestOverride.maxTokens)
        : maxTokens;

    const compactAdvice = advisor?.evaluateCompactAdvice
      ? advisor.evaluateCompactAdvice({
          enabled: Boolean(config.enabled) && config.compactAdvisor !== false,
          usedTokens: effectiveUsed,
          maxTokens: effectiveMaxTokens,
          modelRaw: effectiveModelRaw,
          modelName,
          agent: agentName,
          hasContextData: effectiveHasCtx,
          isWorking: effectiveWorking,
          cacheHitPct: effectiveCachePct,
          snoozeUntilTokens: snoozeState?.untilTokens || 0,
          snoozeOffsetTokens: snoozeState?.offsetTokens || 0,
        })
      : { enabled: false, showBanner: false, pillTone: 'normal', refTone: 'ok', refLabel: '', refValue: '', pillTooltip: '' };

    // 6) 底栏 4 胶囊与浮层的分态展示模型（视图模型模块缺失时回退旧版等价展示）
    const quotaChipText = formatTightestQuotaChip(activePool);
    const quotaChipTitle = poolRouter()?.formatQuotaChipTitle?.(activePool) || tr('点击查看全部配额与手动刷新');
    let views;
    if (tv?.buildSpeedView && tv?.buildCacheView && tv?.buildContextView && tv?.buildQuotaChipView) {
      const kvSrc = String(sessionKv?.source || '');
      const breakdown =
        sessionKv?.matched && tv.resolveCacheBreakdown
          ? tv.resolveCacheBreakdown({
              ext: kvSrc === 'protocol-live' || sessionExt?.sessionMatched === false ? null : sessionExt,
              liveKv: kvSrc === 'protocol-live' ? streamMeta?.liveKv : null,
              matchedEntry:
                kvSrc === 'protocol-live' || kvSrc === 'daemon-session' ? null : tv.lookupCatalogEntry?.(catalog, sessionKv.matchedId),
              matchedKv: kvSrc === 'protocol-live' || kvSrc === 'daemon-session' ? null : sessionKv,
              family: tv.inferModelFamily?.(modelRaw || modelName, agentName) || '',
            })
          : null;
      views = {
        quota: tv.buildQuotaChipView({
          pool: activePoolExists ? activePool : null,
          poolId: activePoolId,
          poolExists: activePoolExists,
          chipText: quotaChipText,
          chipTitle: quotaChipTitle,
          refreshing: Boolean(quotaRefreshState.refreshing),
          neverFetched: isQuotaSnapshotBooting(),
          statusTone: poolRouter()?.resolvePoolStatusTag?.(activePool)?.tone || '',
        }),
        speed: tv.buildSpeedView(speed, { cloudAvgTps, cloudAvgTtftSec: cloudAvgTtft }),
        cache: tv.buildCacheView({
          sessionKv,
          kvDisplay,
          phase,
          breakdown,
          matchedSourceLabel: formatCacheSourceLabel(sessionKv, kvDisplay.source),
        }),
        ctx: tv.buildContextView({
          usedTokens,
          maxTokens,
          usedPct,
          hasContextData,
          scale: contextScale,
          thresholds: compactAdvice?.thresholds || null,
          phase,
        }),
      };
    } else {
      views = buildLegacyTelemetryViews({
        speed,
        kvDisplay,
        usedTokens,
        maxTokens,
        usedPct,
        hasContextData,
        quotaText: quotaChipText,
        quotaTitle: quotaChipTitle,
        pool: activePool,
      });
    }

    // 同步暴露标准上下文遥测对象给上游 2D/3D 元素周期表 MOD-02 OLED 副屏读取（速率仅限本会话实测）
    G.__agPrismTelemetry = hasContextData
      ? {
          enabled: Boolean(config.enabled) && Boolean(config.telemetryBar),
          usedTokens,
          maxTokens,
          kvCacheRate: typeof cacheHitPct === 'number' ? cacheHitPct : undefined,
          tps: typeof speed.tps === 'number' ? speed.tps : undefined,
        }
      : { enabled: false };

    return {
      modelName,
      modelRaw,
      agent: agentName,
      provider: liveProviderKey,
      isWorking: isWorkingNow,
      activePoolId,
      activePool,
      activePoolExists,
      ccProContext,
      ccProStatus: activePool?.id === 'cc-pro' ? activePool.ccProStatus || null : null,
      ccProError: activePool?.id === 'cc-pro' ? activePool.ccProError || null : null,
      badge: resolvePeriodicBadge(modelRaw || modelName),
      usedTokens,
      maxTokens,
      contextUsed: usedTokens,
      contextMax: maxTokens,
      contextMaxMeasured: hasExplicitMax,
      usedPct,
      hasContextData,
      contextSource,
      sessionMatched: Boolean(sessionKv?.matched),
      cacheHitPct,
      cacheHit: cacheHitPct,
      lastTurnCacheHit: typeof sessionKv?.lastHitPct === 'number' ? sessionKv.lastHitPct : null,
      cacheSource: kvDisplay.source,
      cacheHitLabel: kvDisplay.label,
      cacheHitText: kvDisplay.valueText,
      cacheHitSource: kvDisplay.source,
      sessionKv,
      sessionContext,
      sessionKey,
      conversationKey,
      scopeInfo,
      sessionExt,
      phase,
      compactAdvice,
      tps: speed.tps,
      tpsIsLive: Boolean(speed.isLive),
      ttft: speed.ttftSec,
      ttftSec: speed.ttftSec,
      ttftRawSec: speed.ttftRawSec,
      ttftVisibleSec: speed.ttftVisibleSec,
      speedSource: speed.source,
      speedSourceLabel: speed.sourceLabel,
      speedState: speed.state,
      cloudAvgTps,
      cloudAvgTtftSec: cloudAvgTtft,
      streamQuality: streamMeta?.quality || 'idle',
      cloudSyncPending: Boolean(sessionContext.isRemote && cloudSyncPending),
      streaming: isWorkingNow,
      stale: Boolean(telemetryPayload.stale),
      quotaFetchedAt: telemetryPayload.quotaFetchedAt || null,
      source: telemetryPayload.source || 'local-only',
      views,
      modelBtn,
      ctxBtn,
    };
  }

  /**
   * 会话 / 模型 / 工作区切换回调：浮层标签自动跟随新作用域所用配额池（速率 / 缓存 / 上下文按新键重新取数）
   */
  function onConversationScopeChanged(info) {
    lastConversationInfo = {
      conversationKey: info.conversationKey,
      generation: info.generation,
      sessionChanged: Boolean(info.sessionChanged),
      modelChanged: Boolean(info.modelChanged),
      at: Date.now(),
    };
    vialUserPinnedTab = false;
  }

  /**
   * 首次注入后额度快照尚未到达（仅限宽限期内），用于区分「加载中」与「不可用」
   */
  function isQuotaSnapshotBooting() {
    if (telemetryPayload.quotaFetchedAt) return false;
    if (telemetryPayload.source && telemetryPayload.source !== 'local-only') return false;
    return Date.now() - RUNTIME_STARTED_AT < QUOTA_BOOT_LOADING_MS;
  }

  /**
   * 视图模型模块缺失时的会话级速率回退（同样严禁回退全局云端均值）
   */
  function resolveLegacySessionSpeed(streamMeta) {
    const tps = typeof streamMeta?.tps === 'number' && streamMeta.tps > 0 ? streamMeta.tps : null;
    const raw = typeof streamMeta?.ttftRawSec === 'number' && streamMeta.ttftRawSec > 0 ? streamMeta.ttftRawSec : null;
    const vis = typeof streamMeta?.ttftVisibleSec === 'number' && streamMeta.ttftVisibleSec > 0 ? streamMeta.ttftVisibleSec : null;
    const has = tps !== null || raw !== null || vis !== null;
    return {
      tps,
      ttftSec: vis ?? raw,
      ttftRawSec: raw,
      ttftVisibleSec: vis,
      source: has ? streamMeta?.source || 'dom-observer' : 'idle',
      sourceLabel: has
        ? streamLib?.formatStreamSourceLabel
          ? streamLib.formatStreamSourceLabel(streamMeta, false)
          : tr('实时观测 (估算)')
        : tr('待机'),
      state: has ? (streamMeta?.active && tps !== null ? 'live' : 'last') : 'idle',
      isLive: Boolean(streamMeta?.active && tps !== null),
      suppressed: false,
    };
  }

  /**
   * 视图模型模块缺失时的旧版等价展示模型
   */
  function buildLegacyTelemetryViews({ speed, kvDisplay, usedTokens, maxTokens, usedPct, hasContextData, quotaText, quotaTitle, pool }) {
    const hasTps = typeof speed.tps === 'number' && speed.tps > 0;
    const tpsText = hasTps ? `${speed.tps.toFixed(1)} tok/s` : tr('待机');
    const ringPct = Math.max(0, Math.min(100, Math.round(usedPct || 0)));
    const hasCache = typeof kvDisplay.barPct === 'number';
    return {
      quota: {
        poolId: pool?.id || 'gemini',
        kind: pool?.kind === 'balance' ? 'balance' : 'window',
        family: '',
        channel: '',
        tag: '',
        valueText: quotaText,
        state: 'ok',
        tone: 'ok',
        title: quotaTitle,
      },
      speed: {
        chip: { state: hasTps ? 'last' : 'idle', value: hasTps ? speed.tps.toFixed(1) : null, text: tpsText, title: tr('点击查看吞吐速率与首字延迟') },
        tpsText,
        badge: '',
        badgeTone: 'idle',
        cloudNote: '',
      },
      cache: {
        matched: hasCache,
        phase: '',
        chip: hasCache
          ? { state: 'value', text: tr('缓存 {0}%', kvDisplay.barPct.toFixed(1)), value: `${kvDisplay.barPct.toFixed(1)}%`, title: tr('点击查看本会话缓存命中详情') }
          : { state: 'empty', text: tr('缓存 —'), value: null, title: tr('点击查看本会话缓存命中详情') },
        vialKey: kvDisplay.label,
        vialValue: kvDisplay.valueText,
        mini: null,
      },
      ctx: {
        hasData: Boolean(hasContextData),
        state: 'value',
        ringPct,
        pctText: `${ringPct}%`,
        bigText: tr('{0}% 已用 · {1}% 剩余', ringPct, 100 - ringPct),
        rangeText: `${formatTokCompact(usedTokens)} / ${formatTokCompact(maxTokens)} tok`,
        shortRange: `${formatTokCompact(usedTokens)} / ${formatTokCompact(maxTokens)}`,
        scaleText: '',
        scaleKnown: true,
        tickPct: null,
        tickTitle: '',
        title: tr('点击展开上下文窗口与实体试管'),
      },
    };
  }

  // --------------------------------------------------------------------------
  // 5. 底栏无框微遥测流（4 项独立可点按钮）与模型静态徽章
  // --------------------------------------------------------------------------
  function clearModelBadgeAndTelemetryStrip() {
    for (const el of doc.querySelectorAll('.op-model-badge-wrap, .op-telemetry-strip, #' + VIAL_POPOVER_ID + ', #' + TELE_MINI_POPOVER_ID + ', #' + MASCOT_STAGE_ID + ', #orca-prism-effort-popover, #orca-prism-aura-layer, #orca-prism-top-sheen, #orca-prism-matrix-ripple-layer')) el.remove();
  }

  function escapeHtmlAttr(text) {
    return String(text ?? '')
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  /**
   * 窗口池取最紧窗口百分比；余额型 Magpie API 池直接展示紧凑余额或 7 日实扣
   */
  function formatTightestQuotaChip(pool) {
    const router = poolRouter();
    if (router && typeof router.formatTightestQuotaChip === 'function') {
      return router.formatTightestQuotaChip(pool);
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

  function formatCacheSourceLabel(sessionKv, cacheHitSource) {
    if (G.__orcaPrismSessionKv?.formatCacheSourceLabel) {
      return G.__orcaPrismSessionKv.formatCacheSourceLabel(sessionKv, cacheHitSource);
    }
    const src = sessionKv?.source || cacheHitSource || 'none';
    const turns = Number(sessionKv?.turns) || 0;
    const suffix = turns > 0 ? tr(' · {0} 轮', turns) : '';
    if (src === 'protocol-live') return tr('协议直采{0}', suffix);
    if (src === 'local-agy') {
      const userTurns = Number(sessionKv?.userTurns) || 0;
      const modelSteps = Number(sessionKv?.modelSteps) || turns;
      if (userTurns > 0) {
        return modelSteps > userTurns ? tr('本机 AGY · {0} 轮 ({1} 步)', userTurns, modelSteps) : tr('本机 AGY · {0} 轮', userTurns);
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

  function syncModelBadgeAndTelemetryStrip(composerEl, liveData = null) {
    if (!config.enabled) {
      clearModelBadgeAndTelemetryStrip();
      closeAllTelemetryPopovers();
      return;
    }
    if (!composerEl) return;
    const data = liveData || collectLiveTelemetry(composerEl);

    // 当周期表关闭但仍勾选 modelBadge 时，展示基于 model-catalog.js 的静态元素方标（未知模型优雅降级仅保留品牌晶格图标）
    const needStaticBadge = Boolean(config.modelBadge) && config.periodicPickerMode === 'off' && Boolean(data.badge);
    if (!needStaticBadge) {
      for (const el of composerEl.querySelectorAll('.op-model-badge-wrap')) el.remove();
    } else if (data.modelBtn && isElVisible(data.modelBtn)) {
      const sig = `${data.badge.brand}|${data.badge.num}|${data.badge.sym}`;
      const existingBadges = data.modelBtn.querySelectorAll('.op-model-badge-wrap');
      for (let i = 1; i < existingBadges.length; i += 1) existingBadges[i].remove();
      let wrap = existingBadges[0] || null;
      if (!wrap) {
        wrap = doc.createElement('span');
        wrap.className = 'op-model-badge-wrap';
        wrap.setAttribute('aria-hidden', 'true');
        wrap.setAttribute('data-ag-owned', '1');
      }
      // 严格紧跟在品牌晶格图标（.ag-cs-model-glyph）后方，与模型名垂直居中对齐
      const glyph = data.modelBtn.querySelector('.ag-cs-model-glyph');
      if (glyph && glyph.parentNode === data.modelBtn) {
        if (glyph.nextSibling !== wrap) data.modelBtn.insertBefore(wrap, glyph.nextSibling);
      } else if (data.modelBtn.firstChild !== wrap) {
        data.modelBtn.insertBefore(wrap, data.modelBtn.firstChild);
      }
      if (wrap.getAttribute('data-sig') !== sig) {
        wrap.setAttribute('data-sig', sig);
        wrap.innerHTML =
          `<span class="op-model-keycap" data-brand="${data.badge.brand}">` +
          `<span class="op-model-keycap-num">${data.badge.num}</span><span>${data.badge.sym}</span>` +
          `</span>`;
      }
    }

    // 1:1 对齐原版 Obsidian Prism 无框微遥测流（4 项独立可点按钮）：
    // [5h/周 XX%] · [XX.X tok/s] · [缓存 XX.X%] · [16px 环形上下文 XX%]
    const existingStrip = composerEl.querySelector('.op-telemetry-strip');
    if (!config.telemetryBar || !data.modelBtn) {
      existingStrip?.remove();
      return;
    }

    let strip = existingStrip;
    const modelControlWrap = data.modelBtn.closest?.('[data-composer-control="model"]') || data.modelBtn;
    const anchorRow = modelControlWrap.parentElement;
    if (strip && anchorRow && strip.parentElement !== anchorRow) {
      anchorRow.insertBefore(strip, modelControlWrap);
    }
    if (!strip && anchorRow) {
      strip = doc.createElement('div');
      strip.className = 'op-telemetry-strip ag-v2-telemetry-stream';
      strip.setAttribute('role', 'group');
      strip.setAttribute('aria-label', tr('实时遥测与配额'));
      strip.setAttribute('data-orca-prism-ignore', '1');
      strip.setAttribute('data-testid', 'composer-telemetry-stream');
      anchorRow.insertBefore(strip, modelControlWrap);
      bindTelemetryStripDelegation(strip);
    }

    if (data.ctxBtn && !data.ctxBtn.getAttribute('data-op-vial-bound')) {
      bindNativeContextVialTrigger(data.ctxBtn);
    }

    if (strip) {
      const pool = data.activePool;
      const views = data.views || {};
      const qv = views.quota || { tag: '', valueText: formatTightestQuotaChip(pool), state: 'ok', tone: 'ok', title: tr('点击查看全部配额与手动刷新') };
      const sv = views.speed?.chip || { state: 'idle', value: null, text: tr('待机'), title: tr('点击查看吞吐速率与首字延迟') };
      const cv = views.cache?.chip || { state: 'empty', text: tr('缓存 —'), value: null, title: tr('点击查看本会话缓存命中详情') };
      const ctxv = views.ctx || { hasData: Boolean(data.hasContextData), ringPct: Math.round(data.usedPct || 0), pctText: `${Math.round(data.usedPct || 0)}%`, title: '' };

      // ① 配额：窗口池前置渠道标签（CC Pro / Claude / Gemini / Codex），数值按松紧着色；余额池原文已含渠道缩写
      const quotaHtml =
        (qv.tag
          ? `<span class="op-tele-pool-tag" data-family="${escapeHtmlAttr(qv.family || '')}" data-channel="${escapeHtmlAttr(qv.channel || '')}">${escapeHtmlAttr(qv.tag)}</span> `
          : '') + `<span class="op-tele-quota-val">${escapeHtmlAttr(qv.valueText)}</span>`;

      // ② 速率：仅本会话实测；生成中 / 待机以分态文案呈现，绝不借用全局均值
      const speedHtml = sv.value
        ? (sv.state === 'live' ? `<span class="op-tele-live-dot" aria-hidden="true"></span>` : '') +
          `<span class="op-tel-num">${escapeHtmlAttr(sv.value)}</span> <span class="op-tele-dim">tok/s</span>`
        : `<span class="op-tele-dim op-tele-state">${escapeHtmlAttr(sv.text)}</span>`;

      // ③ 缓存：已匹配显示本会话命中率，否则显示阶段短语（待首轮 / 统计中 / 同步中 / 未收录 / 待同步）
      const cacheHtml =
        cv.state === 'value' && cv.value
          ? `<span class="op-tele-dim">${tr('缓存')}</span> <span class="op-tel-num">${escapeHtmlAttr(cv.value)}</span>`
          : `<span class="op-tele-dim">${tr('缓存')}</span> <span class="op-tele-state">${escapeHtmlAttr(cv.short || '—')}</span>`;

      // ④ 16×16 SVG 环形上下文进度条（圆弧半径 5.5，周长 34.56）；无统计时虚线空环 + 「—」
      const ringPct = Math.max(0, Math.min(100, Math.round(ctxv.ringPct || 0)));
      const circumference = 2 * Math.PI * 5.5;
      const dashOffset = (circumference * (1 - ringPct / 100)).toFixed(2);
      const adv = data.compactAdvice;
      const warnTone =
        adv?.enabled && (adv.pillTone === 'warn' || adv.pillTone === 'urgent')
          ? adv.pillTone
          : 'false';
      const ctxBaseTitle = ctxv.title || tr('点击展开上下文窗口与实体试管');
      const ctxTitle = adv?.enabled && adv.pillTooltip ? tr('{0} ｜ {1}', ctxBaseTitle, adv.pillTooltip) : ctxBaseTitle;

      const exp = (k) => (activeTelemetryChip === k ? 'true' : 'false');
      const calm = horizon?.isLive(composerEl) ? horizonStripParts(data, qv, sv, cv, ctxv, warnTone) : null;

      const nextHtml =
        `<button type="button" class="op-tele-chip op-tele-quota" data-tele-chip="quota" data-pool="${escapeHtmlAttr(data.activePoolId || pool?.id || 'gemini')}" data-pool-kind="${escapeHtmlAttr(qv.kind || pool?.kind || 'window')}" data-family="${escapeHtmlAttr(qv.family || '')}" data-state="${escapeHtmlAttr(qv.state || 'ok')}" data-tone="${escapeHtmlAttr(qv.tone || 'ok')}" aria-expanded="${exp('quota')}" title="${escapeHtmlAttr(qv.title)}">${calm ? calm.quota : quotaHtml}</button>` +
        (calm ? '' : `<span class="op-tel-sep op-tele-sep-speed" aria-hidden="true">·</span>`) +
        `<button type="button" class="op-tele-chip op-tele-item op-tele-speed" data-tele-chip="speed" data-tele="speed" data-state="${escapeHtmlAttr(sv.state)}" aria-expanded="${exp('speed')}" title="${escapeHtmlAttr(sv.title)}">${calm ? calm.speed : speedHtml}</button>` +
        (calm ? '' : `<span class="op-tel-sep op-tele-sep-cache" aria-hidden="true">·</span>`) +
        `<button type="button" class="op-tele-chip op-tele-item op-tele-cache" data-tele-chip="cache" data-tele="cache" data-state="${escapeHtmlAttr(cv.state)}" aria-expanded="${exp('cache')}" title="${escapeHtmlAttr(cv.title)}">${calm ? calm.cache : cacheHtml}</button>` +
        (calm ? '' : `<span class="op-tel-sep" aria-hidden="true">·</span>`) +
        `<button type="button" class="op-tele-chip op-ctx-trigger ag-v2-ctx-trigger" data-tele-chip="ctx" data-warn="${warnTone}" data-ctx-state="${ctxv.hasData ? 'value' : 'empty'}" aria-expanded="${exp('ctx')}" title="${escapeHtmlAttr(ctxTitle)}">` +
        (calm ? calm.ctx :
        `<svg class="op-ring-svg ag-v2-ring-svg" viewBox="0 0 16 16" aria-hidden="true">` +
        `<circle class="op-ring-track" cx="8" cy="8" r="5.5" />` +
        `<circle class="op-ring-arc" cx="8" cy="8" r="5.5" stroke-dasharray="${circumference.toFixed(2)}" stroke-dashoffset="${dashOffset}" />` +
        `</svg>` +
        `<span class="op-ctx-pct">${escapeHtmlAttr(ctxv.pctText || `${ringPct}%`)}</span>`) +
        `</button>`;
      if (calm) {
        horizon?.setContext({ pct: ringPct, known: Boolean(ctxv.hasData), tick: ringPct >= 60 && ctxv.tickPct > 0 && ctxv.tickPct < 100 ? ctxv.tickPct : 0, tone: warnTone === 'urgent' ? 'bad' : '' });
      }

      // 按输入卡片真实渲染底色自适应文字明暗，避免浅色宿主覆写暗色材质时出现白底白字（先读完底色与宽度，再写底栏）
      const hostTheme = detectElementOnDarkBg(composerEl) ? 'dark' : 'light';
      const cardW = composerEl.clientWidth || composerEl.getBoundingClientRect?.().width || 720;

      if (strip.getAttribute('data-html') !== nextHtml) {
        strip.setAttribute('data-html', nextHtml);
        strip.innerHTML = nextHtml;
      }

      if (strip.getAttribute('data-host-theme') !== hostTheme) {
        strip.setAttribute('data-host-theme', hostTheme);
      }

      // 窄窗口防溢出分级隐藏（大窗全显 / 中窗省 tok/s / 窄窗仅留 配额 · ◯ XX%）
      // 英文的词比中文长，早一档收；最窄时只留上下文，不把 Orca 自己的按钮挤出去
      const density = I18N.language === 'zh'
        ? cardW < 460 ? 'compact' : cardW < 600 ? 'medium' : 'full'
        : cardW < 420 ? 'tiny' : cardW < 560 ? 'compact' : cardW < 680 ? 'medium' : 'full';
      if (strip.getAttribute('data-density') !== density) {
        strip.setAttribute('data-density', density);
      }
      // 渠道标签仅在宽卡片展示，避免中窄窗口挤压模型按钮
      const poolTagMode = cardW >= 640 ? 'show' : 'hide';
      if (strip.getAttribute('data-pool-tag') !== poolTagMode) {
        strip.setAttribute('data-pool-tag', poolTagMode);
      }

      // 同步 Compact 顾问警示色属性（绝不增加底栏宽度）
      if (warnTone === 'warn' || warnTone === 'urgent') {
        if (strip.getAttribute('data-compact-tone') !== warnTone) {
          strip.setAttribute('data-compact-tone', warnTone);
        }
      } else if (strip.hasAttribute('data-compact-tone')) {
        strip.removeAttribute('data-compact-tone');
      }
    }
  }

  /** 晨线底栏的四段文字：数据和经典同一份，额度写明是「剩」，上下文写明是「已用」 */
  function horizonStripParts(data, qv, sv, cv, ctxv, warnTone) {
    const panels = G.__orcaPrismHorizonPanels;
    const pool = data.activePool;
    const e = escapeHtmlAttr;
    const cell = (value, unit, label, { bad = false, second = false } = {}) => {
      const cls = [second ? 'second' : '', bad ? 'bad' : ''].join(' ').trim();
      return `<b class="${cls}">${e(value)}${unit ? `<u>${unit}</u>` : ''}</b><small class="${cls}">${label}</small>`;
    };
    const logo = panels.markOf({ family: qv.family || '', id: qv.poolId || '', label: qv.tag || '' });
    const pct = (w) => (typeof w?.remainingPct === 'number' ? Math.max(0, Math.min(100, w.remainingPct)) : null);
    const h5 = pct(pool?.h5);
    const week = pct(pool?.weekly);
    let quota = `<b class="txt">${e(qv.valueText)}</b><small>${tr('额度')}</small>`;
    let bad = false;
    if (qv.state === 'ok' && pool?.kind === 'balance') {
      const m = panels.quotaModel({ pools: { [pool.id]: pool }, order: [pool.id], selected: pool.id, routed: pool.id, router: poolRouter(), view: telemetryView() });
      bad = m.bad;
      quota = cell(m.items[0].text, '', tr('余额'), { bad }) + (pool.cost7dDisplay || typeof pool.cost7dActual === 'number' ? cell(m.items[1].text, '', tr('7 日'), { second: true }) : '');
    } else if (qv.state === 'ok' && (h5 !== null || week !== null)) {
      bad = Math.min(h5 ?? 100, week ?? 100) < 25;
      const left = `<small>${tr('剩')}</small>`;
      const cells =
        (h5 !== null ? cell(Math.round(h5), '%', tr('五小时'), { bad: h5 < 25, second: week !== null && week < h5 }) : '') +
        (week !== null ? cell(Math.round(week), '%', tr('每周'), { bad: week < 25, second: h5 !== null && h5 <= week }) : '');
      quota = I18N.language === 'zh' ? left + cells : cells + left; // 62% 5h 79% week left
    }
    const tight = warnTone === 'urgent';
    return {
      quota: logo + (bad ? panels.tri() : '') + quota,
      speed: sv.value ? cell(sv.value, '', 'tok/s') : `<b class="txt op-tele-state">${e(sv.text)}</b>`,
      cache: cv.state === 'value' && cv.value ? cell(String(cv.value).replace(/%$/, ''), '%', tr('缓存##晨线')) : `<b class="txt op-tele-state">${e(cv.short || '—')}</b><small>${tr('缓存##晨线')}</small>`,
      ctx: (tight ? panels.tri() : '') + (ctxv.hasData ? cell(String(ctxv.pctText || '').replace(/%$/, ''), '%', tr('上下文') + '<span class="used">' + tr('已用') + '</span>', { bad: tight }) : '<b class="txt">—</b><small>' + tr('上下文') + '</small>'),
    };
  }

  // --------------------------------------------------------------------------
  // 6. 实体物理液体试管 + 吞吐速率 / 缓存命中 1:1 迷你小卡（4 项按钮互斥管理）
  // --------------------------------------------------------------------------
  let vialPopoverEl = null;
  let vialInstance = null;
  let vialRaf = 0;
  let vialLastMs = 0;
  let vialActiveTab = 'gemini';
  let vialUserPinnedTab = false;
  // 最近一次渲染时当前会话实际路由到的配额池（用于标签「当前会话」标记）
  let lastRoutedPoolId = '';
  let vialCurrentAnchor = null;
  let teleMiniPopoverEl = null;
  let teleMiniKind = 'speed';
  let teleMiniAnchor = null;
  // 当前唯一激活的底栏遥测按钮：null | 'quota' | 'speed' | 'cache' | 'ctx' | 'native-ctx'
  let activeTelemetryChip = null;

  function syncTelemetryExpandedState() {
    for (const btn of doc.querySelectorAll('.op-tele-chip[data-tele-chip]')) {
      const kind = btn.getAttribute('data-tele-chip');
      btn.setAttribute('aria-expanded', activeTelemetryChip === kind ? 'true' : 'false');
    }
    for (const el of doc.querySelectorAll('[data-op-vial-bound="1"]')) {
      el.setAttribute('aria-expanded', activeTelemetryChip === 'native-ctx' ? 'true' : 'false');
    }
  }

  function ensureVialPopover() {
    if (destroyed) return null;
    if (vialPopoverEl && vialPopoverEl.isConnected) return vialPopoverEl;
    for (const stale of doc.querySelectorAll('#' + VIAL_POPOVER_ID)) {
      if (stale !== vialPopoverEl) stale.remove();
    }
    const pop = doc.createElement('div');
    pop.id = VIAL_POPOVER_ID;
    pop.setAttribute('data-open', '0');
    pop.setAttribute('data-pool', 'gemini');
    pop.setAttribute('data-orca-prism-ignore', '1');
    if (horizonOn()) pop.setAttribute('data-hz', '1');
    pop.innerHTML = `
      <div class="op-vial-left">
        <div class="op-vial-left-head">
          <span>CTX</span>
          <span class="op-vial-left-pct" data-v="pct">0%</span>
        </div>
        <canvas class="op-vial-canvas" width="96" height="212"></canvas>
        <div class="op-vial-left-foot" data-v="leftFoot">${tr('待机')}</div>
      </div>
      <div class="op-vial-right">
        <div class="op-vial-head">
          <span class="op-vial-head-title">${tr('上下文窗口')}</span>
          <div class="op-vial-head-badges">
            <button type="button" class="op-vial-conn-chip" data-v="connChip" data-state="checking" aria-busy="false" title="${tr('正在检测双链路连接状态…（点击立即重测）')}">
              <span class="op-vial-conn-dot" aria-hidden="true"></span>
              <span data-v="connLabel">${tr('检测中')}</span>
            </button>
            <span class="op-vial-chip"><span class="op-vial-chip-dot"></span>${tr('实体试管')}</span>
          </div>
        </div>
        <div class="op-vial-big" data-v="bigPct">${tr('0% 已用 · 100% 剩余')}</div>
        <div class="op-vial-sub">
          <span class="op-vial-sub-range" data-v="tokRange">0 / 512k tok</span>
          <span class="op-vial-scale-chip" data-v="ctxScale" data-known="0">${tr('512k 窗口')}</span>
        </div>
        <div class="op-vial-bar-track op-vial-ctx-track">
          <div class="op-vial-bar-fill" data-v="ctxBar" style="width:0%"></div>
          <span class="op-vial-ctx-tick" data-v="ctxTick" data-show="0" aria-hidden="true"></span>
        </div>
        <div class="op-vial-meta-line">
          <span data-v="perfMeta">TTFT — · TPS —</span>
          <span data-v="tokShort">0 / 512k</span>
        </div>
        <div class="op-vial-compact-ref" data-v="compactRef" data-show="0" data-tone="ok">
          <span class="op-vial-compact-ref-k" data-v="compactRefKey">${tr('距自动压缩 (~512k)')}</span>
          <span class="op-vial-compact-ref-v" data-v="compactRefVal">—</span>
        </div>
        <div class="op-compact-card" data-v="compactCard" data-show="0" data-tone="warn">
          <div class="op-compact-head">
            <span class="op-compact-dot" aria-hidden="true"></span>
            <span class="op-compact-title" data-v="compactTitle">—</span>
          </div>
          <div class="op-compact-desc" data-v="compactDesc">—</div>
          <div class="op-compact-actions">
            <button type="button" class="op-compact-btn op-compact-btn-primary" data-compact-act="fill">${tr('填入 /compact')}</button>
            <button type="button" class="op-compact-btn op-compact-btn-ghost" data-compact-act="snooze">${tr('暂缓 +100k')}</button>
          </div>
        </div>
        <div class="op-vial-kv">
          <div class="op-vial-kv-row"><span class="op-vial-kv-k">${tr('当前模型')}</span><span class="op-vial-kv-v" data-v="model">—</span></div>
          <div class="op-vial-kv-row" data-v="h5Row"><span class="op-vial-kv-k" data-v="h5Key">${tr('5h 配额')}</span><span class="op-vial-kv-v" data-v="h5">—</span></div>
          <div class="op-vial-kv-row" data-v="weekRow"><span class="op-vial-kv-k" data-v="weekKey">${tr('周配额')}</span><span class="op-vial-kv-v" data-v="week">—</span></div>
          <div class="op-vial-kv-row"><span class="op-vial-kv-k">${tr('吞吐速率')}</span><span class="op-vial-kv-v" data-v="speed">${tr('待机')}</span></div>
          <div class="op-vial-kv-row"><span class="op-vial-kv-k" data-v="cacheKey">${tr('缓存命中')}</span><span class="op-vial-kv-v" data-v="cache">—</span></div>
        </div>
        <div class="op-vial-quota-head">
          <div class="op-vial-quota-left">
            <span class="op-vial-pool-name" data-v="poolName">Gemini</span>
            <span class="op-vial-pool-channel" data-v="poolChannel" data-channel="agy" data-family="gemini">${tr('AGY 渠道')}</span>
            <span class="op-vial-status-tag" data-v="poolTag">${tr('充裕')}</span>
            <span class="op-vial-stale-tag" data-v="staleTag" data-show="0">${tr('缓存##快照')}</span>
          </div>
          <div class="op-vial-account-bar" data-v="accountBar" data-show="0" data-tone="ok">
            <span class="op-vial-account-dot" aria-hidden="true"></span>
            <span class="op-vial-account-label" data-v="accountLabel"></span>
            <span class="op-vial-account-scope" data-v="accountScope" data-show="0"></span>
          </div>
          <div class="op-vial-tabs" role="tablist" aria-label="${tr('配额渠道')}" data-v="tabs"></div>
          <div class="op-vial-route-note" data-v="routeNote" data-show="0" data-tone="info" data-action=""></div>
        </div>
        <div class="op-vial-qrow" data-v="qRow1">
          <span class="op-vial-qlabel" data-v="qLabel1">${tr('5h窗口')}</span>
          <div class="op-vial-bar-track"><div class="op-vial-bar-fill op-vial-qfill" data-v="h5Bar" style="width:0%"></div></div>
          <span class="op-vial-qval-wrap"><span class="op-vial-qval" data-v="h5Val">—</span><span class="op-vial-qsub" data-v="h5Sub"></span></span>
        </div>
        <div class="op-vial-qrow" data-v="qRow2">
          <span class="op-vial-qlabel" data-v="qLabel2">${tr('周额度')}</span>
          <div class="op-vial-bar-track"><div class="op-vial-bar-fill op-vial-qfill" data-v="weekBar" style="width:0%"></div></div>
          <span class="op-vial-qval-wrap"><span class="op-vial-qval" data-v="weekVal">—</span><span class="op-vial-qsub" data-v="weekSub"></span></span>
        </div>
        <div class="op-vial-pool-empty" data-v="poolEmpty" data-show="0" data-tone="muted" role="status"></div>
        <div class="op-vial-quota-foot">
          <span class="op-vial-quota-time" data-v="quotaTime" data-tone="stale">${tr('缓存##快照')}${tr(' · 点↻查最新')}</span>
          <button type="button" class="op-vial-refresh-btn" data-v="refreshBtn" data-refreshing="0" aria-busy="false" title="${tr('手动刷新全部订阅与 Magpie 实时配额 · 同步云端缓存')}">
            <svg class="op-vial-refresh-icon" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M13.5 8a5.5 5.5 0 1 1-1.45-3.72" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
              <path d="M13.5 2.75v2.9h-2.9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
            <span data-v="refreshLabel">${tr('刷新')}</span>
          </button>
        </div>
      </div>
    `;

    pop.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const connChip = ev.target?.closest?.('.op-vial-conn-chip');
      if (connChip) {
        requestConnectivityCheck({ force: true, showChecking: true });
        return;
      }
      const refreshBtn = ev.target?.closest?.('.op-vial-refresh-btn');
      if (refreshBtn) {
        requestManualQuotaRefresh();
        return;
      }
      const routeNote = ev.target?.closest?.('.op-vial-route-note[data-action="follow"]');
      if (routeNote) {
        followRoutedPoolTab();
        return;
      }
      const tabBtn = ev.target?.closest?.('.op-vial-tab');
      if (tabBtn) {
        vialUserPinnedTab = true;
        setVialActiveTab(tabBtn.getAttribute('data-tab') || 'gemini');
        vialInstance?.agitate?.(0.95);
        return;
      }
      const compactBtn = ev.target?.closest?.('[data-compact-act]');
      if (compactBtn) {
        const act = compactBtn.getAttribute('data-compact-act');
        if (act === 'fill') {
          const outcome = fillOrCopyCompactCommand(currentComposerEl);
          showCompactFillFeedback(compactBtn, outcome.toast || tr('已填入 /compact'));
        } else if (act === 'snooze') {
          const live = collectLiveTelemetry(currentComposerEl);
          if (compactSnoozeStore && live.compactAdvice?.thresholds) {
            compactSnoozeStore.snooze(live.sessionKey, live.compactAdvice.usedTokens, live.compactAdvice.thresholds);
          }
          syncModelBadgeAndTelemetryStrip(currentComposerEl);
          renderVialPopoverData();
        }
      }
    });

    // 路由提示条支持键盘 Enter / Space 切回当前会话所用池
    pop.addEventListener('keydown', (ev) => {
      // 渠道标签条 roving tabindex：← → Home End 切换并聚焦
      const tabBtn = ev.target?.closest?.('.op-vial-tab');
      if (tabBtn && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(ev.key)) {
        const listEl = tabBtn.closest('[role="tablist"]') || pop;
        const tabs = [...listEl.querySelectorAll('.op-vial-tab')];
        const inHorizon = Boolean(tabBtn.closest('.hz-quota'));
        const idx = tabs.indexOf(tabBtn);
        if (idx < 0 || !tabs.length) return;
        const nextIdx =
          ev.key === 'Home' ? 0 : ev.key === 'End' ? tabs.length - 1 : (idx + (ev.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
        ev.preventDefault();
        ev.stopPropagation();
        vialUserPinnedTab = true;
        setVialActiveTab(tabs[nextIdx].getAttribute('data-tab') || 'gemini');
        pop.querySelector(`${inHorizon ? '.hz-quota ' : ''}.op-vial-tab[data-tab="${CSS.escape(tabs[nextIdx].getAttribute('data-tab') || '')}"]`)?.focus?.();
        return;
      }
      if (ev.key !== 'Enter' && ev.key !== ' ') return;
      const routeNote = ev.target?.closest?.('.op-vial-route-note[data-action="follow"]');
      if (!routeNote) return;
      ev.preventDefault();
      ev.stopPropagation();
      followRoutedPoolTab();
    });

    doc.body.appendChild(pop);
    vialPopoverEl = pop;

    const cv = pop.querySelector('.op-vial-canvas');
    if (cv && !horizonOn() && G.__agVialCore?.mountPhysicalWaterVial) {
      vialInstance = G.__agVialCore.mountPhysicalWaterVial(cv, {
        isDark: effectiveSurface.dark,
        fill: 0.25,
        maxTokens: 512_000,
        streaming: false,
        getState: () => {
          const d = recentLiveTelemetry();
          return {
            isDark: effectiveSurface.dark,
            lightPreset: effectiveSurface.lightPreset,
            accentTone: config.accentTone || 'follow',
            camp: vialActiveTab === 'claude' || vialActiveTab === 'cc-pro' || vialActiveTab === 'magpie:claude' ? 'claude' : 'gemini',
            critical: d.usedPct >= 85,
            fill: Math.max(0.06, Math.min(0.95, d.usedPct / 100 || 0.08)),
            maxTokens: d.maxTokens || 512_000,
            hoveredSlice: -1,
            streaming: Boolean(d.streaming),
          };
        },
      });
    }

    return pop;
  }

  /**
   * 复制文本到剪贴板（支持非聚焦环境回退，绝不干扰页面焦点）
   */
  function copyTextSafely(text) {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(text).catch(() => {});
        return true;
      }
    } catch {}
    try {
      const ta = doc.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '1');
      ta.style.cssText = 'position:fixed;left:-9999px;top:-9999px;opacity:0;';
      doc.body.appendChild(ta);
      ta.select();
      doc.execCommand('copy');
      ta.remove();
      return true;
    } catch {
      return false;
    }
  }

  /**
   * 将 /compact 安全填入当前可见会话输入框（绝不自动按回车发送；若存在草稿则仅复制不覆盖）
   */
  function fillOrCopyCompactCommand(composerEl) {
    const card = (composerEl && composerEl.isConnected ? composerEl : null) || hostBridge()?.findVisibleComposerCard?.(doc);
    const editor = card?.querySelector?.('[data-lexical-editor="true"], [contenteditable="true"], textarea') || null;
    const isTextarea = editor && editor.tagName === 'TEXTAREA';
    const existingText = editor ? (isTextarea ? editor.value : editor.textContent || '') : '';
    const advisor = G.__orcaPrismCompactAdvisor;
    const decision = advisor?.decideCompactFillAction
      ? advisor.decideCompactFillAction(existingText)
      : { action: existingText.trim() ? 'copy' : 'insert', text: '/compact', toast: existingText.trim() ? tr('已复制 /compact') : tr('已填入 /compact') };

    if (!editor || decision.action === 'copy') {
      copyTextSafely(decision.text);
      return { ...decision, action: 'copy', toast: tr('已复制 /compact') };
    }

    if (decision.action === 'focus-only') {
      try {
        editor.focus();
      } catch {}
      return decision;
    }

    try {
      editor.focus();
      if (isTextarea) {
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
        if (setter) setter.call(editor, decision.text);
        else editor.value = decision.text;
        editor.dispatchEvent(new Event('input', { bubbles: true }));
      } else {
        // Lexical 富文本输入框通过 Selection + execCommand('insertText') 原生写入，绝不触发回车发送
        const sel = window.getSelection?.();
        if (sel) {
          const range = doc.createRange();
          range.selectNodeContents(editor);
          range.collapse(false);
          sel.removeAllRanges();
          sel.addRange(range);
        }
        const ok = typeof doc.execCommand === 'function' && doc.execCommand('insertText', false, decision.text);
        if (!ok && !(editor.textContent || '').trim()) {
          editor.textContent = decision.text;
          editor.dispatchEvent(new Event('input', { bubbles: true }));
        }
      }
      return decision;
    } catch {
      copyTextSafely(decision.text);
      return { action: 'copy', text: decision.text, toast: tr('已复制 /compact') };
    }
  }

  function resolveDisplayedConnectivity() {
    if (connectivityTestOverride && typeof connectivityTestOverride === 'object') {
      const ov = connectivityTestOverride;
      const st = ['online', 'degraded', 'offline', 'checking'].includes(ov.status) ? ov.status : 'offline';
      const fallbackLabel = st === 'online' ? tr('已连接') : st === 'degraded' ? tr('波动中') : st === 'checking' ? tr('检测中') : tr('已断连');
      return {
        status: st,
        label: ov.label || fallbackLabel,
        checking: st === 'checking' || Boolean(ov.checking),
        tooltip: ov.tooltip || tr('{0}（点击立即重测）', fallbackLabel),
        checkedAt: ov.checkedAt || Date.now(),
        cloud: ov.cloud || null,
        external: ov.external || null,
        daemonOnline: ov.daemonOnline !== false,
      };
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return {
        status: 'offline',
        label: tr('已断连'),
        checking: false,
        tooltip: tr('本机网络：系统离线｜本机守护：待网络恢复（点击立即重测）'),
        checkedAt: Date.now(),
        cloud: { ok: false, latencyMs: null, error: tr('系统离线') },
        external: { ok: false, latencyMs: null, error: tr('系统离线'), via: 'none' },
        daemonOnline: typeof G.__orcaPrismCheckConnectivity === 'function',
      };
    }
    return connectivityState;
  }

  function renderConnectivityChip(pop) {
    const targetPop = pop || vialPopoverEl;
    if (!targetPop) return;
    const chip = targetPop.querySelector('[data-v="connChip"]');
    const labelEl = targetPop.querySelector('[data-v="connLabel"]');
    if (!chip || !labelEl) return;
    const st = resolveDisplayedConnectivity();
    const visualState = st.checking && st.status === 'checking' ? 'checking' : st.status;
    chip.setAttribute('data-state', visualState);
    chip.setAttribute('aria-busy', st.checking ? 'true' : 'false');
    chip.disabled = Boolean(st.checking);
    chip.title = tr(st.tooltip) || tr('双链路连接状态（点击立即重测）');
    labelEl.textContent = st.checking && visualState === 'checking' ? tr('检测中') : tr(st.label);
    const hzChip = targetPop.querySelector('.hz-quota .op-vial-conn-chip');
    if (hzChip) {
      hzChip.setAttribute('data-state', visualState);
      hzChip.title = chip.title;
      hzChip.lastElementChild.textContent = labelEl.textContent;
    }
  }

  function stopConnectivityPolling() {
    if (connectivityPollTimer) {
      clearInterval(connectivityPollTimer);
      connectivityPollTimer = 0;
    }
    if (connectivityGuardTimer) {
      clearTimeout(connectivityGuardTimer);
      connectivityGuardTimer = 0;
    }
  }

  function requestConnectivityCheck({ force = false, showChecking = false } = {}) {
    if (destroyed || !config.enabled) return false;
    if (connectivityTestOverride) {
      renderConnectivityChip();
      return false;
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      connectivityState.status = 'offline';
      connectivityState.label = later('已断连');
      connectivityState.checking = false;
      connectivityState.checkedAt = Date.now();
      connectivityState.tooltip = later('本机网络：系统离线｜本机守护：待网络恢复（点击立即重测）');
      renderConnectivityChip();
      return false;
    }

    if (connectivityState.checking) return false;

    // 3 秒短期防抖：反复开关试管弹窗时不重复打探测接口
    if (!force && connectivityState.checkedAt > 0 && Date.now() - connectivityState.checkedAt < 3_000) {
      renderConnectivityChip();
      return false;
    }

    if (typeof G.__orcaPrismCheckConnectivity !== 'function') {
      connectivityState.status = 'offline';
      connectivityState.label = later('已断连');
      connectivityState.checking = false;
      connectivityState.daemonOnline = false;
      connectivityState.checkedAt = Date.now();
      connectivityState.tooltip = later('本机守护：离线（未连接 CDP 通道）｜请运行 install.mjs 恢复守护（点击立即重测）');
      renderConnectivityChip();
      return false;
    }

    connectivityState.checking = true;
    if (showChecking || connectivityState.checkedAt === 0) {
      connectivityState.status = 'checking';
      connectivityState.label = later('检测中');
      connectivityState.tooltip = later('正在检测云端与外网代理链路…');
    }
    renderConnectivityChip();

    clearTimeout(connectivityGuardTimer);
    // 8 秒防卡死兜底（单链路超时 3s/4s 并发最慢约 8s）
    connectivityGuardTimer = setTimeout(() => {
      if (!destroyed && connectivityState.checking) {
        connectivityState.checking = false;
        connectivityState.status = 'offline';
        connectivityState.label = later('已断连');
        connectivityState.daemonOnline = false;
        connectivityState.checkedAt = Date.now();
        connectivityState.tooltip = later('本机守护：响应超时｜连接探测未返回（点击立即重测）');
        renderConnectivityChip();
      }
    }, 8_500);

    try {
      G.__orcaPrismCheckConnectivity(JSON.stringify({ force: Boolean(force), requestedAt: Date.now() }));
      return true;
    } catch {
      clearTimeout(connectivityGuardTimer);
      connectivityGuardTimer = 0;
      connectivityState.checking = false;
      connectivityState.status = 'offline';
      connectivityState.label = later('已断连');
      connectivityState.daemonOnline = false;
      connectivityState.checkedAt = Date.now();
      connectivityState.tooltip = later('本机守护：离线｜无法触发探测（点击立即重测）');
      renderConnectivityChip();
      return false;
    }
  }

  function startConnectivityPolling() {
    stopConnectivityPolling();
    if (destroyed || !config.enabled) return;
    requestConnectivityCheck({ force: false, showChecking: connectivityState.checkedAt === 0 });
    connectivityPollTimer = setInterval(() => {
      if (destroyed || !config.enabled || doc.hidden) return;
      if (vialPopoverEl?.getAttribute('data-open') !== '1') {
        stopConnectivityPolling();
        return;
      }
      requestConnectivityCheck({ force: false, showChecking: false });
    }, 15_000);
  }

  const onBrowserOffline = () => {
    if (destroyed) return;
    connectivityState.checking = false;
    connectivityState.status = 'offline';
    connectivityState.label = later('已断连');
    connectivityState.checkedAt = Date.now();
    connectivityState.tooltip = later('本机网络：系统离线｜本机守护：待网络恢复（点击立即重测）');
    if (vialPopoverEl?.getAttribute('data-open') === '1') renderConnectivityChip();
  };
  const onBrowserOnline = () => {
    if (destroyed) return;
    if (vialPopoverEl?.getAttribute('data-open') === '1') {
      requestConnectivityCheck({ force: true, showChecking: true });
    }
  };
  window.addEventListener('offline', onBrowserOffline);
  window.addEventListener('online', onBrowserOnline);
  cleanups.push(() => {
    stopConnectivityPolling();
    window.removeEventListener('offline', onBrowserOffline);
    window.removeEventListener('online', onBrowserOnline);
  });

  function requestManualQuotaRefresh() {
    if (destroyed || !config.enabled || quotaRefreshState.refreshing) return false;
    quotaRefreshState.refreshing = true;
    quotaRefreshState.error = '';
    clearTimeout(quotaRefreshGuardTimer);
    renderVialPopoverData();

    if (typeof G.__orcaPrismRefreshQuota !== 'function') {
      quotaRefreshState.refreshing = false;
      quotaRefreshState.error = later('守护进程未连接，已保留缓存');
      renderVialPopoverData();
      return false;
    }

    // 48 秒防卡死兜底（云端 ?live=1 超时为 45 秒），避免守护进程异常断开导致按钮永久禁用
    quotaRefreshGuardTimer = setTimeout(() => {
      if (!destroyed && quotaRefreshState.refreshing) {
        quotaRefreshState.refreshing = false;
        quotaRefreshState.error = later('刷新响应超时，已保留上次快照');
        renderVialPopoverData();
      }
    }, 48_000);

    try {
      G.__orcaPrismRefreshQuota(JSON.stringify({ requestedAt: Date.now() }));
      return true;
    } catch {
      clearTimeout(quotaRefreshGuardTimer);
      quotaRefreshGuardTimer = 0;
      quotaRefreshState.refreshing = false;
      quotaRefreshState.error = later('触发手动刷新失败，已保留缓存');
      renderVialPopoverData();
      return false;
    }
  }

  function showCompactFillFeedback(btn, text) {
    if (!btn) return;
    clearTimeout(compactToastTimer);
    btn.textContent = text;
    compactToastTimer = setTimeout(() => {
      if (btn.isConnected) btn.textContent = tr('填入 /compact');
    }, 2200);
  }

  function scrollActiveTabIntoView(pop, smooth = false) {
    if (!pop || pop.getAttribute('data-open') !== '1') return;
    const activeBtn = pop.querySelector('.op-vial-tab[data-active="1"]');
    if (!activeBtn || typeof activeBtn.scrollIntoView !== 'function') return;
    try {
      activeBtn.scrollIntoView({
        block: 'nearest',
        inline: 'nearest',
        behavior: smooth ? 'smooth' : 'auto',
      });
    } catch {}
  }

  function syncVialTabs(pop, activePoolId, { smoothScroll = false, routedPoolId = '' } = {}) {
    if (!pop) return;
    const tabsEl = pop.querySelector('[data-v="tabs"]') || pop.querySelector('.op-vial-tabs');
    if (!tabsEl) return;
    const order = getOrderedPoolIds();
    const pools = telemetryPayload.pools || {};
    const tv = telemetryView();
    const tabModels = tv?.buildPoolTabs
      ? tv.buildPoolTabs(pools, order, { routedPoolId, selectedPoolId: activePoolId })
      : order
          .filter((id) => pools[id])
          .map((id) => {
            const p = pools[id] || {};
            return {
              id,
              label: p.tabLabel || p.label || id,
              kind: p.kind === 'balance' ? 'balance' : 'window',
              family: '',
              channel: '',
              current: id === routedPoolId,
              title: p.provider || p.label || p.tabLabel || id,
            };
          });
    const sig = tabModels.map((t) => `${t.id}:${t.label}:${t.kind}:${t.family}:${t.channel}`).join('|');
    if (tabsEl.getAttribute('data-sig') !== sig) {
      tabsEl.setAttribute('data-sig', sig);
      tabsEl.innerHTML = tabModels
        .map(
          (t) =>
            `<button type="button" class="op-vial-tab" role="tab" data-tab="${escapeHtmlAttr(t.id)}" data-kind="${t.kind === 'balance' ? 'balance' : 'window'}" data-family="${escapeHtmlAttr(t.family || '')}" data-channel="${escapeHtmlAttr(t.channel || '')}" data-current="0" data-active="0" aria-selected="false" title="${escapeHtmlAttr(t.title)}">` +
            `<span class="op-vial-tab-dot" aria-hidden="true"></span><span class="op-vial-tab-label">${escapeHtmlAttr(t.label)}</span>` +
            `</button>`
        )
        .join('');
    }
    // 超过 6 个渠道时收紧内距并隐藏圆点，保证单行不换行（溢出时横向滚动）
    const dense = tabModels.length >= 7 ? '1' : '0';
    if (tabsEl.getAttribute('data-dense') !== dense) tabsEl.setAttribute('data-dense', dense);
    const titleById = new Map(tabModels.map((t) => [t.id, t.title]));
    const prevTab = pop.getAttribute('data-pool');
    pop.setAttribute('data-pool', activePoolId);
    for (const b of tabsEl.querySelectorAll('.op-vial-tab')) {
      const id = b.getAttribute('data-tab');
      const isAct = id === activePoolId;
      const isCur = Boolean(routedPoolId) && id === routedPoolId;
      if (b.getAttribute('data-active') !== (isAct ? '1' : '0')) b.setAttribute('data-active', isAct ? '1' : '0');
      if (b.getAttribute('aria-selected') !== (isAct ? 'true' : 'false')) b.setAttribute('aria-selected', isAct ? 'true' : 'false');
      if (b.getAttribute('data-current') !== (isCur ? '1' : '0')) b.setAttribute('data-current', isCur ? '1' : '0');
      b.tabIndex = isAct ? 0 : -1;
      const nextTitle = titleById.get(id);
      if (nextTitle && b.title !== nextTitle) b.title = nextTitle;
    }
    if (prevTab !== activePoolId) {
      scrollActiveTabIntoView(pop, smoothScroll);
    }
  }

  /**
   * 路由提示条「点此切回」：解除手动钉选，浮层标签回到当前会话实际所用配额池
   */
  function followRoutedPoolTab() {
    vialUserPinnedTab = false;
    renderVialPopoverData();
    scrollActiveTabIntoView(vialPopoverEl, true);
    vialInstance?.agitate?.(0.8);
  }

  function setVialActiveTab(poolId) {
    const pools = telemetryPayload.pools || {};
    const normalized = poolId && pools[poolId] ? poolId : 'gemini';
    vialActiveTab = normalized;
    if (vialPopoverEl) {
      syncVialTabs(vialPopoverEl, normalized, { smoothScroll: true, routedPoolId: lastRoutedPoolId });
    }
    renderVialPopoverData();
    scrollActiveTabIntoView(vialPopoverEl, true);
  }

  /** 晨线的额度弹窗：双环 / 余额环。文字和时间直接取经典弹窗刚算好的那一份，口径不会走样 */
  function renderHorizonQuota(pop, d, { pools, routedPoolId, selectedPool, views, adv }) {
    const panels = G.__orcaPrismHorizonPanels;
    let host = pop.querySelector('.hz-quota');
    if (!host) {
      host = doc.createElement('div');
      host.className = 'hz-quota';
      pop.appendChild(host);
    }
    const e = escapeHtmlAttr;
    const text = (k) => pop.querySelector(`[data-v="${k}"]`)?.textContent || '';
    // 账号归属以 getPoolData 按当前会话算出来的那份为准，不直接用总表里的
    const shown = pools[vialActiveTab] ? { ...pools, [vialActiveTab]: { ...selectedPool, id: vialActiveTab } } : pools;
    const m = panels.quotaModel({
      pools: shown, order: getOrderedPoolIds(), selected: vialActiveTab, routed: routedPoolId, agent: d.agent,
      refreshing: Boolean(quotaRefreshState.refreshing), neverFetched: isQuotaSnapshotBooting(), router: poolRouter(), view: telemetryView(),
    });
    const ctxv = views.ctx || {};
    const num = (v, unit, plain) => `<span class="hz-num${plain ? ' txt' : ''}">${e(v)}${unit ? `<u>${unit}</u>` : ''}</span>`;
    const speed = views.speed?.chip || {};
    const cache = views.cache?.chip || {};
    const ttft = typeof d.ttftSec === 'number' && d.ttftSec > 0 ? tr('，首字 {0} 秒', d.ttftSec.toFixed(1)) : '';
    let extra = '';
    // 看别的渠道时不显示这个会话的读数，免得当成那个渠道的
    if (m.inUse || !routedPoolId) {
      extra =
        '<div class="hz-facts"><h4>' + tr('这个会话') + '</h4>' +
        `<div>${speed.value ? num(speed.value) : num(speed.text || tr('待机'), '', true)}<small>${speed.value ? 'tok/s' : tr('速率')}${ttft}</small></div>` +
        `<div title="${e(cache.title || '')}">${cache.state === 'value' && cache.value ? num(String(cache.value).replace(/%$/, ''), '%') : num(cache.short || '—', '', true)}<small>${tr('缓存命中')}</small></div>` +
        `<div>${ctxv.hasData ? num(String(ctxv.pctText || '').replace(/%$/, ''), '%') : num('—')}<small>${tr('上下文##会话')}${ctxv.hasData ? tr('已用 {0}', e(ctxv.shortRange || '')) : tr('，还没有数')}</small></div></div>`;
      if (config.enabled && adv?.enabled && (adv.showBanner || adv.refValue)) {
        extra += `<div class="hz-compact" data-tone="${adv.level === 'urgent' ? 'urgent' : 'warn'}"><p>${adv.level === 'urgent' ? panels.tri() + ' ' : ''}${adv.showBanner ? tr('{0}。{1}', e(adv.bannerTitle), e(adv.bannerText)) : `${e(adv.refLabel)} ${e(adv.refValue)}`}</p>` +
          (adv.showBanner ? '<button type="button" class="op-compact-btn" data-compact-act="fill">' + tr('填入 /compact') + '</button><button type="button" class="op-compact-btn" data-compact-act="snooze">' + tr('暂缓 +100k') + '</button>' : '') + '</div>';
      }
    }
    const foot =
      `<button type="button" class="op-vial-conn-chip" data-state="${e(pop.querySelector('[data-v="connChip"]')?.getAttribute('data-state') || '')}"><i></i><span>${e(text('connLabel'))}</span></button>` +
      `<span title="${e(pop.querySelector('[data-v="quotaTime"]')?.title || '')}">${e(text('quotaTime').replace(tr(' · 点↻查最新'), ''))}</span>`;
    panels.quota(host, m, { dark: effectiveSurface.dark, extra, foot });
  }

  function renderVialPopoverData() {
    if (destroyed) return;
    const pop = ensureVialPopover();
    if (!pop) return;
    const d = collectLiveTelemetry(currentComposerEl);
    const pools = telemetryPayload.pools || {};
    const routedPoolId = pools[d.activePoolId] ? d.activePoolId : '';
    lastRoutedPoolId = routedPoolId;
    if (!vialUserPinnedTab) {
      vialActiveTab = routedPoolId || (pools[vialActiveTab] ? vialActiveTab : 'gemini');
    } else if (!pools[vialActiveTab]) {
      vialActiveTab = routedPoolId || 'gemini';
    }
    syncVialTabs(pop, vialActiveTab, { routedPoolId });

    const setT = (k, val) => {
      const el = pop.querySelector(`[data-v="${k}"]`);
      if (el && el.textContent !== val) el.textContent = val;
    };
    const setAttr = (el, k, v) => {
      if (el && el.getAttribute(k) !== v) el.setAttribute(k, v);
    };

    const views = d.views || {};
    const ctxv = views.ctx || {};
    const spv = views.speed || {};
    const cav = views.cache || {};

    // 上下文：无统计时显示阶段文案与按模型推断的窗口刻度（Claude 200k / 1M），并标注自动压缩刻线
    pop.setAttribute('data-ctx-state', ctxv.hasData ? 'value' : 'empty');
    setT('pct', ctxv.pctText || `${d.usedPct}%`);
    setT('bigPct', ctxv.bigText || tr('{0}% 已用 · {1}% 剩余', d.usedPct, Math.max(0, 100 - d.usedPct)));
    setT('tokRange', ctxv.rangeText || `${formatTokCompact(d.usedTokens)} / ${formatTokCompact(d.maxTokens)} tok`);
    setT('tokShort', ctxv.shortRange || `${formatTokCompact(d.usedTokens)} / ${formatTokCompact(d.maxTokens)}`);
    setT('model', d.modelName || '—');
    const scaleEl = pop.querySelector('[data-v="ctxScale"]');
    if (scaleEl) {
      setT('ctxScale', ctxv.scaleText || '');
      setAttr(scaleEl, 'data-known', ctxv.scaleKnown ? '1' : '0');
      setAttr(scaleEl, 'data-show', ctxv.scaleText ? '1' : '0');
      scaleEl.title = ctxv.scaleKnown
        ? tr('当前会话实测上下文窗口')
        : tr('尚无实测窗口：按模型推断（Claude 默认 200k，模型标识含 1M 时按 1M）');
    }
    const tickEl = pop.querySelector('[data-v="ctxTick"]');
    if (tickEl) {
      const showTick = typeof ctxv.tickPct === 'number' && ctxv.tickPct > 0 && ctxv.tickPct < 100;
      setAttr(tickEl, 'data-show', showTick ? '1' : '0');
      if (showTick) {
        tickEl.style.left = `${ctxv.tickPct}%`;
        tickEl.title = ctxv.tickTitle || '';
      }
    }

    // 速率：严格本会话作用域；切会话 / 切模型后上一作用域的数值绝不残留
    const tpsText = spv.tpsText || (typeof d.tps === 'number' && d.tps > 0 ? `${d.tps.toFixed(1)} tok/s` : tr('待机'));
    const hasSplitTtft =
      typeof d.ttftRawSec === 'number' &&
      typeof d.ttftVisibleSec === 'number' &&
      d.ttftVisibleSec - d.ttftRawSec >= 0.08;
    const ttftText = typeof d.ttftSec === 'number' && d.ttftSec > 0 ? `${d.ttftSec.toFixed(2)}s` : '—';
    setT('leftFoot', tpsText);
    const leftFootEl = pop.querySelector('[data-v="leftFoot"]');
    setAttr(leftFootEl, 'data-state', spv.chip?.state || 'idle');
    setT(
      'perfMeta',
      hasSplitTtft
        ? tr('首包 {0}s · 正文 {1}s · {2}', d.ttftRawSec.toFixed(2), d.ttftVisibleSec.toFixed(2), tpsText)
        : `TTFT ${ttftText} · TPS ${tpsText}`
    );
    setT(
      'speed',
      hasSplitTtft
        ? tr('{0} · 正文 {1}s', tpsText, d.ttftVisibleSec.toFixed(2))
        : d.ttftSec
        ? `${tpsText} · TTFT ${ttftText}`
        : tpsText
    );
    const speedRowEl = pop.querySelector('[data-v="speed"]');
    if (speedRowEl) {
      speedRowEl.title = hasSplitTtft
        ? tr('首包 {0}s · 首正文 {1}s · {2}（{3}）', d.ttftRawSec.toFixed(2), d.ttftVisibleSec.toFixed(2), tpsText, d.speedSourceLabel)
        : tr('{0} · TTFT {1}（{2}）', tpsText, ttftText, d.speedSourceLabel);
    }
    // 缓存：已匹配显示本会话累计与末轮；未匹配以阶段文案替代生硬的「—」，全局 7 日兜底保持明确标注
    setT('cacheKey', cav.vialKey || d.cacheHitLabel || tr('缓存命中'));
    setT('cache', cav.vialValue || d.cacheHitText || '—');
    const cacheValEl = pop.querySelector('[data-v="cache"]');
    setAttr(cacheValEl, 'data-state', cav.matched ? 'value' : 'empty');
    if (cacheValEl) cacheValEl.title = cav.chip?.title || '';

    // 更新 Compact 压缩顾问参考线与提醒卡片（关闭总开关或单开关时彻底隐藏）
    const adv = d.compactAdvice;
    const refEl = pop.querySelector('[data-v="compactRef"]');
    const cardEl = pop.querySelector('[data-v="compactCard"]');
    if (refEl) {
      const showRef = Boolean(config.enabled && adv?.enabled && adv.refValue);
      refEl.setAttribute('data-show', showRef ? '1' : '0');
      refEl.setAttribute('data-tone', adv?.refTone || 'ok');
      if (showRef) {
        setT('compactRefKey', adv.refLabel);
        setT('compactRefVal', adv.refValue);
      }
    }
    if (cardEl) {
      const showCard = Boolean(config.enabled && adv?.enabled && adv.showBanner);
      cardEl.setAttribute('data-show', showCard ? '1' : '0');
      cardEl.setAttribute('data-tone', adv?.level === 'urgent' ? 'urgent' : 'warn');
      if (showCard) {
        setT('compactTitle', adv.bannerTitle);
        setT('compactDesc', adv.bannerText);
      }
    }

    // 严格按当前选中的 Tab 与当前活跃环境/Orca 选中账号渲染该池的真实配额，彻底杜绝跨池与跨账号串台！
    const selectedPool = getPoolData(vialActiveTab, d.ccProContext);
    const router = poolRouter();
    const vm = router?.buildPoolCardViewModel
      ? router.buildPoolCardViewModel(selectedPool, formatQuotaWindowText)
      : {
          mode: 'window',
          poolTitle: selectedPool.label || 'Gemini',
          providerTitle: selectedPool.provider || selectedPool.label || 'Gemini',
          statusTag: { text: tr('离线'), tone: 'warn' },
          accountBadge: null,
          kvRow1: { key: tr('5h 配额'), value: selectedPool.available ? formatQuotaWindowText(selectedPool.h5) : tr('暂不可用'), title: '' },
          kvRow2: { key: tr('周配额'), value: selectedPool.available ? formatQuotaWindowText(selectedPool.weekly) : tr('暂不可用'), title: '' },
          barRow1: { label: tr('5h窗口'), value: '—', subValue: '', pct: 0, barStyle: 'window', title: '' },
          barRow2: { label: tr('周额度'), value: '—', subValue: '', pct: 0, barStyle: 'window', title: '' },
        };

    pop.setAttribute('data-pool-mode', vm.mode);
    setT('h5Key', vm.kvRow1.key);
    setT('weekKey', vm.kvRow2.key);
    setT('h5', vm.kvRow1.value);
    setT('week', vm.kvRow2.value);
    setT('qLabel1', vm.barRow1.label);
    setT('qLabel2', vm.barRow2.label);
    setT('h5Val', vm.barRow1.value);
    setT('weekVal', vm.barRow2.value);
    setT('h5Sub', vm.barRow1.subValue || '');
    setT('weekSub', vm.barRow2.subValue || '');
    setT('poolName', vm.providerTitle);

    const accountBarEl = pop.querySelector('[data-v="accountBar"]');
    if (accountBarEl) {
      const badge = vm.accountBadge || null;
      const showAcc = Boolean(badge?.text);
      setAttr(accountBarEl, 'data-show', showAcc ? '1' : '0');
      setAttr(accountBarEl, 'data-tone', badge?.tone || 'ok');
      accountBarEl.title = badge?.title || '';
      if (showAcc) {
        setT('accountLabel', badge.text);
        const scopeEl = pop.querySelector('[data-v="accountScope"]');
        if (scopeEl) {
          const hasScope = Boolean(badge.scopeText);
          setAttr(scopeEl, 'data-show', hasScope ? '1' : '0');
          if (hasScope) setT('accountScope', badge.scopeText);
        }
      }
    }

    // 渠道副标题徽章：一眼区分 Claude（AGY 渠道共享池）与 CC Pro（Claude 官方订阅）等全部渠道
    const tv = telemetryView();
    const selectedExists = Boolean(pools[vialActiveTab]);
    const channelDesc = tv?.describePoolChannel ? tv.describePoolChannel(selectedExists ? selectedPool : null, vialActiveTab) : null;
    const channelEl = pop.querySelector('[data-v="poolChannel"]');
    if (channelEl) {
      setAttr(channelEl, 'data-show', channelDesc ? '1' : '0');
      if (channelDesc) {
        setT('poolChannel', channelDesc.badge);
        setAttr(channelEl, 'data-channel', channelDesc.channel);
        setAttr(channelEl, 'data-family', channelDesc.family);
        channelEl.title = channelDesc.tooltip;
      }
    }
    setAttr(pop, 'data-pool-family', channelDesc?.family || '');

    // 路由提示条：手动选中其他池时提示当前会话所用池（可点切回）；Claude Code 未获取 CC Pro 时如实提示
    const routeEl = pop.querySelector('[data-v="routeNote"]');
    if (routeEl) {
      const note = tv?.describeRouteNote
        ? tv.describeRouteNote({ routedPoolId, selectedPoolId: vialActiveTab, pools, agent: d.agent })
        : { show: false, action: '', tone: 'info', text: '' };
      setAttr(routeEl, 'data-show', note.show ? '1' : '0');
      setAttr(routeEl, 'data-tone', note.tone || 'info');
      setAttr(routeEl, 'data-action', note.action || '');
      if (note.action === 'follow') {
        setAttr(routeEl, 'role', 'button');
        setAttr(routeEl, 'tabindex', '0');
      } else {
        routeEl.removeAttribute('role');
        routeEl.removeAttribute('tabindex');
      }
      setT('routeNote', note.text || '');
    }

    // 选中池空态 / 未配置提示（加载中 / 待读取 / 未接入 / 不可用）
    const emptyEl = pop.querySelector('[data-v="poolEmpty"]');
    const emptyState = tv?.describePoolEmptyState
      ? tv.describePoolEmptyState(selectedExists ? selectedPool : null, {
          poolId: vialActiveTab,
          refreshing: Boolean(quotaRefreshState.refreshing),
          neverFetched: isQuotaSnapshotBooting(),
        })
      : { show: false, tone: 'ok', text: '' };
    if (emptyEl) {
      setAttr(emptyEl, 'data-show', emptyState.show ? '1' : '0');
      setAttr(emptyEl, 'data-tone', emptyState.tone || 'muted');
      setT('poolEmpty', emptyState.text || '');
    }
    setAttr(pop, 'data-pool-empty', emptyState.show ? '1' : '0');

    const h5RowEl = pop.querySelector('[data-v="h5Row"]');
    const weekRowEl = pop.querySelector('[data-v="weekRow"]');
    const qRow1El = pop.querySelector('[data-v="qRow1"]');
    const qRow2El = pop.querySelector('[data-v="qRow2"]');
    const h5El = pop.querySelector('[data-v="h5"]');
    const weekEl = pop.querySelector('[data-v="week"]');
    if (h5RowEl) h5RowEl.title = vm.kvRow1.title || '';
    if (h5El) h5El.title = vm.kvRow1.title || '';
    if (weekRowEl) weekRowEl.title = vm.kvRow2.title || '';
    if (weekEl) weekEl.title = vm.kvRow2.title || '';
    if (qRow1El) qRow1El.title = vm.barRow1.title || '';
    if (qRow2El) qRow2El.title = vm.barRow2.title || '';

    const tagEl = pop.querySelector('[data-v="poolTag"]');
    if (tagEl) {
      // 延迟读取 / 占位池如实标注「待读取 / 未获取」，避免与底栏胶囊状态矛盾地显示「离线」
      let tagText = vm.statusTag.text;
      let tagTone = vm.statusTag.tone;
      if (selectedExists && !selectedPool.available) {
        if (quotaRefreshState.refreshing) {
          tagText = tr('同步中');
          tagTone = 'warn';
        } else if (selectedPool.readDeferred) {
          tagText = tr('待读取');
          tagTone = 'warn';
        } else if (selectedPool.placeholder) {
          tagText = tr('未获取');
          tagTone = 'warn';
        }
      }
      if (tagEl.textContent !== tagText) tagEl.textContent = tagText;
      tagEl.setAttribute('data-tone', tagTone);
    }

    const staleEl = pop.querySelector('[data-v="staleTag"]');
    if (staleEl) {
      const isStale = Boolean(d.stale || (selectedPool?.id === 'cc-pro' && selectedPool.ccProStale));
      staleEl.setAttribute('data-show', isStale ? '1' : '0');
    }

    renderConnectivityChip(pop);

    // 配额页脚：实测时间 / 缓存提示 + 手动刷新按钮（加载旋转防连点，失败保留缓存轻提示）
    const timeEl = pop.querySelector('[data-v="quotaTime"]');
    const refreshBtn = pop.querySelector('[data-v="refreshBtn"]');
    const refreshLabel = pop.querySelector('[data-v="refreshLabel"]');
    // CC Pro 池（特别是实时 orca-native 窗口）优先展示该池自身实测时间，回退全局快照时间
    const effectiveFetchedAt =
      selectedPool?.id === 'cc-pro' && selectedPool.readAt ? selectedPool.readAt : d.quotaFetchedAt;
    const fetchedHm = formatQuotaFetchedTime(effectiveFetchedAt);
    const effectiveStale =
      selectedPool?.id === 'cc-pro' && selectedPool.readAt && selectedPool.available
        ? Boolean(selectedPool.ccProStale)
        : Boolean(d.stale);
    if (timeEl) {
      if (quotaRefreshState.refreshing) {
        timeEl.setAttribute('data-tone', 'loading');
        timeEl.textContent = fetchedHm ? tr('实测 {0} · 刷新中…', fetchedHm) : tr('正在同步云端最新额度…');
        timeEl.title = tr('正在请求云端实时全池配额（最长约 45 秒）');
      } else if (quotaRefreshState.error) {
        timeEl.setAttribute('data-tone', 'error');
        timeEl.textContent = tr(quotaRefreshState.error);
        timeEl.title = fetchedHm ? tr('{0}（上次实测 {1}）', tr(quotaRefreshState.error), fetchedHm) : tr(quotaRefreshState.error);
      } else if (fetchedHm && !effectiveStale) {
        timeEl.setAttribute('data-tone', 'normal');
        timeEl.textContent = tr('实测 {0}', fetchedHm);
        timeEl.title = tr('实时额度快照时间：{0}', effectiveFetchedAt);
      } else if (fetchedHm) {
        timeEl.setAttribute('data-tone', 'stale');
        timeEl.textContent = tr('缓存 {0}##快照时间', fetchedHm) + tr(' · 点↻查最新');
        timeEl.title = tr('当前展示缓存快照（{0}），点击右侧刷新按钮拉取最新实时额度', effectiveFetchedAt);
      } else {
        timeEl.setAttribute('data-tone', 'stale');
        timeEl.textContent = tr('缓存##快照') + tr(' · 点↻查最新');
        timeEl.title = tr('当前无最新实时快照，点击右侧刷新按钮拉取全部配额');
      }
    }
    if (refreshBtn) {
      const busy = Boolean(quotaRefreshState.refreshing);
      refreshBtn.disabled = busy;
      refreshBtn.setAttribute('data-refreshing', busy ? '1' : '0');
      refreshBtn.setAttribute('aria-busy', busy ? 'true' : 'false');
    }
    if (refreshLabel) {
      refreshLabel.textContent = quotaRefreshState.refreshing ? tr('刷新中…') : tr('刷新');
    }

    const ctxBar = pop.querySelector('[data-v="ctxBar"]');
    if (ctxBar) ctxBar.style.width = ctxv.hasData === false ? '0%' : `${Math.max(2, d.usedPct)}%`;
    const h5Bar = pop.querySelector('[data-v="h5Bar"]');
    if (h5Bar) {
      h5Bar.style.width = `${vm.barRow1.pct}%`;
      h5Bar.setAttribute('data-bar-style', vm.barRow1.barStyle || 'window');
    }
    const weekBar = pop.querySelector('[data-v="weekBar"]');
    if (weekBar) {
      weekBar.style.width = `${vm.barRow2.pct}%`;
      weekBar.setAttribute('data-bar-style', vm.barRow2.barStyle || 'window');
    }

    if (vialInstance) {
      vialInstance.setLevel(Math.max(0.06, Math.min(0.95, d.usedPct / 100 || 0.08)));
    }

    if (pop.hasAttribute('data-hz')) {
      try {
        renderHorizonQuota(pop, d, { pools, routedPoolId, selectedPool, views, adv });
      } catch (err) {
        failHorizon(err);
        return;
      }
    }

    if (pop.getAttribute('data-open') === '1') {
      // 每拍按活体可见锚点重新定位（数值不变时不写样式），底栏整段重绘 / 侧栏宽度变化后都能立即回到胶囊正上方
      positionVialPopover(pop, vialCurrentAnchor);
    }
  }

  function stepVialLoop(now) {
    vialRaf = 0;
    if (!vialInstance || destroyed || !vialPopoverEl || vialPopoverEl.getAttribute('data-open') !== '1') return;
    if (isWindowIdle()) {
      vialLastMs = 0;
      return;
    }
    const dt = vialLastMs ? Math.min(0.05, Math.max(0.004, (now - vialLastMs) / 1000)) : 0.016;
    vialLastMs = now;
    try {
      vialInstance?.step?.(dt);
    } catch {}
    vialRaf = requestAnimationFrame(stepVialLoop);
  }

  function ensureTeleMiniPopover() {
    if (destroyed) return null;
    if (teleMiniPopoverEl && teleMiniPopoverEl.isConnected) return teleMiniPopoverEl;
    for (const stale of doc.querySelectorAll('#' + TELE_MINI_POPOVER_ID)) {
      if (stale !== teleMiniPopoverEl) stale.remove();
    }
    const pop = doc.createElement('div');
    pop.id = TELE_MINI_POPOVER_ID;
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('data-open', '0');
    pop.setAttribute('data-kind', 'speed');
    pop.setAttribute('data-orca-prism-ignore', '1');
    pop.innerHTML = `
      <div class="op-mini-head">
        <div class="op-mini-title" data-m="title">${tr('吞吐速率')}</div>
        <span class="op-mini-badge" data-m="badge" data-tone="idle" data-show="0"></span>
      </div>
      <div class="op-mini-rows" data-m="rows"></div>
      <div class="op-mini-note" data-m="note" data-show="0"></div>
    `;
    pop.addEventListener('click', (ev) => {
      ev.stopPropagation();
    });
    doc.body.appendChild(pop);
    teleMiniPopoverEl = pop;
    return pop;
  }

  function renderTeleMiniPopoverData() {
    if (destroyed) return;
    const pop = ensureTeleMiniPopover();
    if (!pop) return;
    const d = collectLiveTelemetry(currentComposerEl);
    pop.setAttribute('data-kind', teleMiniKind);
    const titleEl = pop.querySelector('[data-m="title"]');
    const rowsEl = pop.querySelector('[data-m="rows"]');
    const badgeEl = pop.querySelector('[data-m="badge"]');
    const noteEl = pop.querySelector('[data-m="note"]');
    if (!titleEl || !rowsEl) return;
    const views = d.views || {};

    const rowHtml = (label, key, value, { muted = false, empty = false } = {}) =>
      `<div class="op-mini-row"><span class="op-mini-k">${escapeHtmlAttr(label)}</span>` +
      `<span class="op-mini-v${muted ? ' op-mini-v-muted' : ''}" data-mk="${escapeHtmlAttr(key)}"${empty ? ' data-empty="1"' : ''}>${escapeHtmlAttr(value)}</span></div>`;

    let htmlStr = '';
    let badge = { text: '', tone: 'idle' };
    let noteLines = [];

    if (teleMiniKind === 'speed') {
      const spv = views.speed || {};
      const hasSplitTtft =
        typeof d.ttftRawSec === 'number' &&
        typeof d.ttftVisibleSec === 'number' &&
        d.ttftVisibleSec - d.ttftRawSec >= 0.08;
      const ttftText = typeof d.ttftSec === 'number' && d.ttftSec > 0 ? `${d.ttftSec.toFixed(2)}s` : '—';
      const tpsText = spv.tpsText || (typeof d.tps === 'number' && d.tps > 0 ? `${d.tps.toFixed(1)} tok/s` : tr('待机'));
      const srcText = d.speedSourceLabel || tr('待机');
      titleEl.textContent = tr('吞吐速率');
      const ttftRows = hasSplitTtft
        ? rowHtml(tr('首包延迟'), 'ttft-raw', `${d.ttftRawSec.toFixed(2)}s`) + rowHtml(tr('首正文延迟'), 'ttft', `${d.ttftVisibleSec.toFixed(2)}s`)
        : rowHtml(tr('首字延迟'), 'ttft', ttftText, { empty: ttftText === '—' });
      htmlStr =
        ttftRows +
        rowHtml(tr('最近速率'), 'tps', tpsText, { empty: !(typeof d.tps === 'number' && d.tps > 0) }) +
        rowHtml(tr('统计来源'), 'speed-source', srcText, { muted: true });
      badge = { text: spv.badge || '', tone: spv.badgeTone || 'idle' };
      // 全局云端均值仅作标注清晰的参考注记，绝不冒充本会话速率
      if (spv.cloudNote) noteLines.push(spv.cloudNote);
    } else {
      const cav = views.cache || {};
      titleEl.textContent = tr('缓存命中');
      if (cav.mini && Array.isArray(cav.mini.rows)) {
        htmlStr = cav.mini.rows
          .map((r) => rowHtml(r.label, r.key, r.value, { muted: r.key === 'source', empty: r.value === '—' }))
          .join('');
        badge = { text: cav.mini.badge || '', tone: cav.mini.badgeTone || 'idle' };
        if (cav.mini.note) noteLines.push(cav.mini.note);
        if (cav.mini.reference) noteLines.push(cav.mini.reference);
      } else {
        // 视图模型模块缺失时回退旧版 3 行展示
        const kv = d.sessionKv || {};
        const matchedSession = Boolean(kv.matched);
        const cumVal = matchedSession && typeof kv.cacheHitPct === 'number' ? `${kv.cacheHitPct.toFixed(1)}%` : '—';
        const lastVal = matchedSession && typeof kv.lastHitPct === 'number' ? `${kv.lastHitPct.toFixed(1)}%` : '—';
        htmlStr =
          rowHtml(tr('本会话累计'), 'cum', cumVal) +
          rowHtml(tr('最近一轮'), 'last', lastVal) +
          rowHtml(tr('统计来源'), 'source', formatCacheSourceLabel(kv, d.cacheHitSource), { muted: true });
      }
    }

    if (badgeEl) {
      if (badgeEl.textContent !== badge.text) badgeEl.textContent = badge.text;
      badgeEl.setAttribute('data-tone', badge.tone || 'idle');
      badgeEl.setAttribute('data-show', badge.text ? '1' : '0');
    }
    if (noteEl) {
      const noteHtml = noteLines.map((line) => `<span class="op-mini-note-line">${escapeHtmlAttr(line)}</span>`).join('');
      if (noteEl.getAttribute('data-html') !== noteHtml) {
        noteEl.setAttribute('data-html', noteHtml);
        noteEl.innerHTML = noteHtml;
        noteEl.setAttribute('data-show', noteLines.length ? '1' : '0');
      }
    }
    if (rowsEl.getAttribute('data-html') !== htmlStr) {
      rowsEl.setAttribute('data-html', htmlStr);
      rowsEl.innerHTML = htmlStr;
    }
    if (pop.getAttribute('data-open') === '1') {
      // 内容变化仅影响弹窗高度，每拍统一交给定位引擎按实测尺寸与活体锚点重算
      positionTeleMiniPopover(pop, teleMiniAnchor);
    }
  }

  // 底栏弹窗布局参数：试管主弹窗右缘对齐触发胶囊（向右延伸 24px），速率 / 缓存迷你卡水平居中
  const VIAL_POPOVER_LAYOUT = { align: 'end', alignOffset: 24, gap: 12, defaultWidth: 520, defaultHeight: 320 };
  const TELE_MINI_POPOVER_LAYOUT = { align: 'center', alignOffset: 0, gap: 10, defaultWidth: 268, defaultHeight: 108 };

  function currentViewport() {
    return { width: window.innerWidth, height: window.innerHeight };
  }

  /**
   * 内置兜底：几何模块缺失时仍保证锚点必须连接文档且为非零矩形
   */
  function readAnchorRectFallback(el) {
    if (!el || !el.isConnected || typeof el.getBoundingClientRect !== 'function') return null;
    const r = el.getBoundingClientRect();
    return r && r.width >= 1 && r.height >= 1 ? r : null;
  }

  /**
   * 按优先级列出锚点候选：调用方传入的按钮 → 当前可见输入卡片内同类胶囊 → 全文档同类胶囊 → 同排其他胶囊。
   * Orca 会把非激活聊天面板以 display:none 保留在 DOM 中，旧实现按文档顺序取到隐藏面板里的全零矩形按钮，
   * 弹窗因此被夹取到左上角 (12px, 10px)；此处所有候选都必须经过「活体 + 可见 + 非零矩形」甄选。
   */
  function telemetryAnchorCandidates(anchorEl, chipKind) {
    const list = [anchorEl];
    const scope = currentComposerEl && currentComposerEl.isConnected ? currentComposerEl : null;
    const kind = chipKind === 'native-ctx' ? '' : String(chipKind || '');
    if (kind) {
      const sel = `.op-telemetry-strip .op-tele-chip[data-tele-chip="${kind}"]`;
      if (scope) list.push(scope.querySelector(sel));
      list.push(doc.querySelectorAll(sel));
    } else {
      if (scope) list.push(scope.querySelector('[data-op-vial-bound="1"]'));
      list.push(doc.querySelectorAll('[data-op-vial-bound="1"]'));
      if (scope) list.push(scope.querySelector('.op-telemetry-strip .op-ctx-trigger'));
    }
    // 同类胶囊因窄窗密度被隐藏时，退回同排其他可见胶囊，保证仍贴在底栏上方
    if (scope) list.push(scope.querySelectorAll('.op-telemetry-strip .op-tele-chip[data-tele-chip]'));
    list.push(doc.querySelectorAll('.op-telemetry-strip .op-tele-chip[data-tele-chip]'));
    return list;
  }

  /**
   * 解析活体可见锚点；全部失效时返回 null（由定位引擎退回输入卡片 / 视口右下角兜底，绝不落到左上角）
   */
  function resolveLiveAnchor(anchorEl, chipKind) {
    const candidates = telemetryAnchorCandidates(anchorEl, chipKind);
    const geo = popoverGeometry();
    if (geo?.pickUsableAnchor) return geo.pickUsableAnchor(candidates, currentViewport())?.el || null;
    for (const item of candidates) {
      const els = item && typeof item.length === 'number' && typeof item.getBoundingClientRect !== 'function' ? Array.from(item) : [item];
      for (const el of els) if (readAnchorRectFallback(el)) return el;
    }
    return null;
  }

  /**
   * 次级兜底锚点：当前可见输入卡片矩形，其次右上角 Prism 总开关
   */
  function popoverFallbackRect() {
    const geo = popoverGeometry();
    const vp = currentViewport();
    for (const el of [currentComposerEl, ctrlFabEl]) {
      const r = geo?.readUsableAnchorRect ? geo.readUsableAnchorRect(el, vp) : readAnchorRectFallback(el);
      if (r) return r;
    }
    return null;
  }

  /**
   * 底栏全部胶囊弹窗共用的统一定位入口：甄选活体锚点 → 计算翻转 + 四边防裁切位置 → 仅在变化时写入样式
   * @returns 实际使用的活体锚点（可能为 null）
   */
  function placeTelemetryPopover(pop, anchorEl, chipKind, layout) {
    if (!pop) return null;
    const live = resolveLiveAnchor(anchorEl, chipKind);
    const vp = currentViewport();
    const geo = popoverGeometry();
    const opts = {
      ...layout,
      anchorRect: live ? live.getBoundingClientRect() : null,
      fallbackRect: popoverFallbackRect(),
      popWidth: pop.offsetWidth || 0,
      popHeight: pop.offsetHeight || 0,
      viewportWidth: vp.width,
      viewportHeight: vp.height,
    };
    if (geo?.computePopoverPosition) {
      geo.applyPopoverPosition(pop, geo.computePopoverPosition(opts));
      return live;
    }
    // 几何模块缺失时的最小安全兜底：无可信锚点则贴视口右下角
    const r = (live && readAnchorRectFallback(live)) || opts.fallbackRect || {
      left: vp.width - 84, right: vp.width - 24, width: 60, top: vp.height - 100, bottom: vp.height - 70,
    };
    const popW = opts.popWidth || layout.defaultWidth;
    const popH = opts.popHeight || layout.defaultHeight;
    const ideal = layout.align === 'end' ? r.right - popW + (layout.alignOffset || 0) : r.left + r.width / 2 - popW / 2;
    const left = Math.max(12, Math.min(vp.width - popW - 12, ideal));
    const preferTop = r.top - popH - layout.gap;
    const top = Math.max(12, preferTop >= 12 ? preferTop : Math.min(vp.height - popH - 12, r.bottom + layout.gap));
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
    return live;
  }

  function positionTeleMiniPopover(pop, anchorEl) {
    const live = placeTelemetryPopover(pop, anchorEl, teleMiniKind, TELE_MINI_POPOVER_LAYOUT);
    if (live) teleMiniAnchor = live;
  }

  function closeTeleMiniPopover({ sync = true } = {}) {
    if (teleMiniPopoverEl) {
      teleMiniPopoverEl.setAttribute('data-open', '0');
    }
    teleMiniAnchor = null;
    if (activeTelemetryChip === 'speed' || activeTelemetryChip === 'cache') {
      activeTelemetryChip = null;
    }
    if (sync) {
      syncTelemetryExpandedState();
      syncPopupAvoidance();
    }
  }

  function openTeleMiniPopover(kind, anchorEl) {
    if (destroyed || !config.enabled) return;
    closeVialPopover({ sync: false });
    teleMiniKind = kind === 'cache' ? 'cache' : 'speed';
    const pop = ensureTeleMiniPopover();
    if (!pop) return;
    teleMiniAnchor = resolveLiveAnchor(anchorEl, teleMiniKind) || anchorEl || null;
    activeTelemetryChip = teleMiniKind;
    if (teleMiniKind === 'cache' && typeof G.__orcaPrismSyncCloudSessions === 'function') {
      const liveNow = collectLiveTelemetry(currentComposerEl);
      const now = Date.now();
      const cloudAgeMs = now - (Number(telemetryPayload.sessionCatalog?.cloudUpdatedAt) || 0);
      if (liveNow.sessionContext?.isRemote && cloudAgeMs > 15_000 && now - lastCloudSyncRequestAt > 15_000) {
        lastCloudSyncRequestAt = now;
        try {
          G.__orcaPrismSyncCloudSessions(JSON.stringify({ reason: 'open-cache-mini', force: false }));
        } catch {}
      }
    }
    renderTeleMiniPopoverData();
    pop.setAttribute('data-open', '1');
    syncTelemetryExpandedState();
    positionTeleMiniPopover(pop, teleMiniAnchor);
    syncPopupAvoidance();

    if (G.__agMotionEngine?.spring) {
      G.__agMotionEngine.spring(
        pop,
        [
          { opacity: 0, transform: 'translateY(6px) scale(0.97)' },
          { opacity: 1, transform: 'translateY(0) scale(1)' },
        ],
        { preset: 'snappy' }
      );
    }
  }

  function positionVialPopover(pop, anchorEl) {
    const live = placeTelemetryPopover(pop, anchorEl, activeTelemetryChip || 'ctx', VIAL_POPOVER_LAYOUT);
    if (live) vialCurrentAnchor = live;
  }

  /**
   * 窗口缩放 / 侧栏拖拽 / 滚动时重定位所有已打开的底栏弹窗
   */
  function repositionOpenTelemetryPopovers() {
    if (destroyed) return;
    if (vialPopoverEl?.getAttribute('data-open') === '1') positionVialPopover(vialPopoverEl, vialCurrentAnchor);
    if (teleMiniPopoverEl?.getAttribute('data-open') === '1') positionTeleMiniPopover(teleMiniPopoverEl, teleMiniAnchor);
  }

  function openVialPopover(anchorEl, chipKind = 'ctx') {
    if (destroyed || !config.enabled) return;
    closeTeleMiniPopover({ sync: false });
    vialUserPinnedTab = false;
    const pop = ensureVialPopover();
    if (!pop) return;
    activeTelemetryChip = chipKind;
    vialCurrentAnchor = resolveLiveAnchor(anchorEl, chipKind) || anchorEl || null;
    renderVialPopoverData();
    pop.setAttribute('data-open', '1');
    scrollActiveTabIntoView(pop, false);
    syncTelemetryExpandedState();
    positionVialPopover(pop, vialCurrentAnchor);
    syncPopupAvoidance();

    if (G.__agMotionEngine?.spring) {
      G.__agMotionEngine.spring(
        pop,
        [
          { opacity: 0, transform: 'translateY(8px) scale(0.97)' },
          { opacity: 1, transform: 'translateY(0) scale(1)' },
        ],
        { preset: 'snappy' }
      );
    }
    vialInstance?.agitate?.(1.3);
    vialLastMs = 0;
    if (!vialRaf) vialRaf = requestAnimationFrame(stepVialLoop);
    startConnectivityPolling();
  }

  function closeVialPopover({ sync = true } = {}) {
    stopConnectivityPolling();
    if (vialPopoverEl) {
      vialPopoverEl.setAttribute('data-open', '0');
    }
    vialUserPinnedTab = false;
    if (vialRaf) {
      cancelAnimationFrame(vialRaf);
      vialRaf = 0;
    }
    if (activeTelemetryChip === 'quota' || activeTelemetryChip === 'ctx' || activeTelemetryChip === 'native-ctx') {
      activeTelemetryChip = null;
    }
    if (sync) {
      syncTelemetryExpandedState();
      syncPopupAvoidance();
    }
  }

  function closeAllTelemetryPopovers() {
    closeVialPopover({ sync: false });
    closeTeleMiniPopover({ sync: false });
    activeTelemetryChip = null;
    syncTelemetryExpandedState();
    syncPopupAvoidance();
  }

  function destroyVialPopover() {
    if (destroyed) closeVialPopover({ sync: false });
    else closeAllTelemetryPopovers();
    if (vialInstance) {
      try {
        vialInstance.dispose?.();
      } catch {}
      vialInstance = null;
    }
    if (vialPopoverEl) {
      vialPopoverEl.remove();
      vialPopoverEl = null;
    }
    if (teleMiniPopoverEl) {
      teleMiniPopoverEl.remove();
      teleMiniPopoverEl = null;
    }
    for (const stale of doc.querySelectorAll('#' + VIAL_POPOVER_ID + ', #' + TELE_MINI_POPOVER_ID)) stale.remove();
    vialCurrentAnchor = null;
    teleMiniAnchor = null;
    for (const binding of domBindings) {
      if (!binding.nativeContext) continue;
      binding.off();
      domBindings.delete(binding);
    }
  }

  function toggleTelemetryChip(kind, anchorBtn) {
    if (destroyed || !config.enabled) return;
    if (activeTelemetryChip === kind) {
      closeAllTelemetryPopovers();
      return;
    }
    if (kind === 'speed' || kind === 'cache') {
      openTeleMiniPopover(kind, anchorBtn);
      return;
    }
    if (kind === 'quota' || kind === 'ctx') {
      const wasVialOpen = vialPopoverEl?.getAttribute('data-open') === '1';
      if (wasVialOpen) {
        // 已打开主弹窗时，在 ① 配额 与 ④ 上下文环之间切换仅转移高亮与锚点对齐
        vialCurrentAnchor = anchorBtn || vialCurrentAnchor;
        activeTelemetryChip = kind;
        renderVialPopoverData();
        syncTelemetryExpandedState();
        positionVialPopover(vialPopoverEl, vialCurrentAnchor);
        syncPopupAvoidance();
        vialInstance?.agitate?.(0.85);
      } else {
        openVialPopover(anchorBtn, kind);
      }
    }
  }

  /**
   * 4 项独立遥测按钮点击事件委托（彻底保持纯点击触发，无任何悬停自动弹窗）
   */
  // Orca 切换会话会重建输入区：旧底栏上的监听随节点一起回收，不能一直攒到卸载时才清
  const domBindings = new Set();
  function trackBinding(el, off, nativeContext = false) {
    for (const b of domBindings) {
      if (b.el.isConnected) continue;
      b.off();
      domBindings.delete(b);
    }
    domBindings.add({ el, off, nativeContext });
  }
  cleanups.push(() => {
    for (const b of domBindings) b.off();
    domBindings.clear();
  });
  // 卸载时只处理当前弹窗，不把已移除的节点留在闭包里。
  cleanups.push(destroyVialPopover);

  function bindTelemetryStripDelegation(stripEl) {
    const onClick = (ev) => {
      if (destroyed || !config.enabled) return;
      const chip = ev.target?.closest?.('button.op-tele-chip[data-tele-chip]');
      if (!chip || !stripEl.contains(chip)) return;
      ev.stopPropagation();
      toggleTelemetryChip(chip.getAttribute('data-tele-chip'), chip);
    };
    stripEl.addEventListener('click', onClick);
    trackBinding(stripEl, () => {
      stripEl.removeEventListener('click', onClick);
      stripEl.remove();
    });
  }

  /**
   * 原生上下文按钮点击联动主试管弹窗（仅点击触发）
   */
  function bindNativeContextVialTrigger(el) {
    const expanded = el.getAttribute('aria-expanded');
    el.setAttribute('data-op-vial-bound', '1');
    el.setAttribute('aria-expanded', 'false');
    const onToggle = (ev) => {
      if (destroyed || !config.enabled) return;
      ev.stopPropagation();
      if (activeTelemetryChip === 'native-ctx') closeAllTelemetryPopovers();
      else openVialPopover(el, 'native-ctx');
    };
    el.addEventListener('click', onToggle);
    trackBinding(el, () => {
      el.removeEventListener('click', onToggle);
      el.removeAttribute('data-op-vial-bound');
      if (expanded === null) el.removeAttribute('aria-expanded');
      else el.setAttribute('aria-expanded', expanded);
    }, true);
  }

  const onVialKeyDown = (ev) => {
    if (destroyed) return;
    if (
      ev.key === 'Escape' &&
      (vialPopoverEl?.getAttribute('data-open') === '1' || teleMiniPopoverEl?.getAttribute('data-open') === '1')
    ) {
      closeAllTelemetryPopovers();
    }
  };
  doc.addEventListener('keydown', onVialKeyDown, true);
  cleanups.push(() => {
    doc.removeEventListener('keydown', onVialKeyDown, true);
  });

  // --------------------------------------------------------------------------
  // 7. GPU Canvas 棱镜流光边框、弹簧动效与丝滑光标
  // --------------------------------------------------------------------------
  let mascotStage = null;
  let rimController = null;
  let rimPointerHandler = null;
  let caretController = null;

  function disposePrismRimController() {
    if (rimPointerHandler) {
      window.removeEventListener('pointermove', rimPointerHandler, { capture: true });
      rimPointerHandler = null;
    }
    if (rimController) {
      try {
        rimController.teardown?.();
      } catch {}
      rimController = null;
    }
  }

  function mountPrismRimController() {
    if (rimController) return rimController;
    const api = G.__agPrismRimCanvas;
    if (!api || typeof api.createPrismRimCanvasController !== 'function') return null;
    const ctrl = api.createPrismRimCanvasController({
      isDestroyed: () => destroyed,
      // 对齐上游 v1.1.1 新增的 isAllowed 选项，由总开关与 prismRim 单开关共同门控
      isAllowed: () => Boolean(config.enabled) && Boolean(config.prismRim) && !horizonOn(),
      isDarkTheme: () => effectiveSurface.dark,
      motionReduced: () => !config.enabled || !lookConfig().prismRim || config.motionLevel === 'off',
      getMinFrameGapMs: () => (config.motionLevel === 'ultra' ? 16 : 28),
      getAmbientIntensity: () => (config.enabled ? config.ambientIntensity : 0),
      getAccentTone: () => config.accentTone || 'follow',
      canMountRealCanvas: (el) => Boolean(el && el.isConnected && !isInsideExcludedZone(el)),
      setAttrIfChanged: (el, k, v) => {
        if (el && el.getAttribute?.(k) !== v) el.setAttribute(k, v);
      },
      runGuardedMut: (fn) => {
        try {
          fn();
        } catch {}
      },
      onComposerRimUpdate: (info) => {
        if (mascotStage && typeof mascotStage.setRimLight === 'function') {
          try {
            mascotStage.setRimLight(info);
          } catch {}
        }
      },
    });

    rimPointerHandler = (ev) => ctrl.onPointerMove(ev);
    window.addEventListener('pointermove', rimPointerHandler, { passive: true, capture: true });
    rimController = ctrl;
    return ctrl;
  }

  function disposeSmoothCaretController() {
    if (caretController) {
      try {
        caretController.teardown?.();
      } catch {}
      caretController = null;
    }
  }

  function mountSmoothCaretController() {
    if (caretController) return caretController;
    const caretApi = G.__agPrismSmoothCaret;
    if (caretApi && typeof caretApi.createSmoothCaretController === 'function') {
      caretController = caretApi.createSmoothCaretController({
        isDestroyed: () => destroyed,
        isEnabled: () => Boolean(config.enabled) && Boolean(config.smoothCaret) && config.motionLevel !== 'off',
        setAttrIfChanged: (el, k, v) => {
          if (el && el.getAttribute?.(k) !== v) el.setAttribute(k, v);
        },
        runGuardedMut: (fn) => {
          try {
            fn();
          } catch {}
        },
      });
    }
    return caretController;
  }

  function mountMotionAndCaret() {
    const motion = G.__agMotionEngine;
    if (motion && typeof motion.bindMicroInteractions === 'function') {
      const binding = motion.bindMicroInteractions(doc, { cooldownMs: 120 });
      cleanups.push(() => {
        try {
          binding.unbind();
        } catch {}
      });
    }
    if (config.enabled && config.smoothCaret) {
      mountSmoothCaretController();
    }
    cleanups.push(() => {
      disposePrismRimController();
      disposeSmoothCaretController();
    });
  }

  // --------------------------------------------------------------------------
  // 8. 像素双宠 / 四宠舞台
  // --------------------------------------------------------------------------
  let mascotHostEl = null;
  let currentComposerEl = null;
  // 同步调度标志（见第 11 节）：下一拍必须完整同步 / 接下来还要连续完整同步几拍
  let needFullSync = false;
  let hotTicks = 0;

  function positionMascotStage() {
    if (!mascotHostEl || destroyed) return;
    const host = mascotHostEl;
    const active = Boolean(config.enabled) && config.mascot && config.mascot !== 'off';
    let box = null;
    if (active) {
      const spot = config.mascotDock === 'composer' ? horizon?.petSpot(host) : null;
      if (config.mascotDock !== 'composer') horizon?.releasePets();
      // 晨线下输入框不在（提问卡片代替了它、在设置页等）：宠物先躲起来，不去挡别的按钮
      const homeless = config.mascotDock === 'composer' && horizonOn() && !spot && !(currentComposerEl && isElVisible(currentComposerEl));
      if (spot?.hide || homeless) {
        box = null;
      } else if (spot) {
        box = [spot.left, spot.top, spot.width];
      } else if (config.mascotDock === 'composer' && currentComposerEl && isElVisible(currentComposerEl)) {
        const r = currentComposerEl.getBoundingClientRect();
        const stageW = Math.max(260, Math.min(r.width - 16, 740));
        const left = Math.max(12, Math.min(window.innerWidth - stageW - 60, r.left + 8));
        box = [left, Math.max(36, r.top - 82), stageW];
      } else if (config.mascotDock === 'right') {
        const dockW = Math.min(340, Math.max(240, window.innerWidth - 180));
        box = [Math.max(260, window.innerWidth - dockW - 110), window.innerHeight - 114, dockW];
      } else {
        box = [316, window.innerHeight - 114, Math.min(360, Math.max(240, window.innerWidth * 0.28))];
      }
    }
    // 先算后写：数值没变就不碰样式
    enqueueLayoutWrite(() => {
      let changed = false;
      const set = (k, v) => {
        if (host.style[k] === v) return;
        host.style[k] = v;
        changed = true;
      };
      set('display', active && box ? 'block' : 'none');
      if (box) {
        set('left', `${Math.round(box[0])}px`);
        set('top', `${Math.round(box[1])}px`);
        set('width', `${Math.round(box[2])}px`);
      }
      return changed;
    });
  }

  function rebuildMascotStage() {
    if (mascotStage) {
      try {
        mascotStage.dispose();
      } catch {}
      mascotStage = null;
    }
    if (mascotHostEl) {
      mascotHostEl.remove();
      mascotHostEl = null;
    }

    const active = Boolean(config.enabled) && config.mascot && config.mascot !== 'off';
    const rig = G.__agDualMascotRig;
    if (!active || !rig || typeof rig.mountDualMascotStage !== 'function') return;

    mascotHostEl = doc.createElement('div');
    mascotHostEl.id = MASCOT_STAGE_ID;
    mascotHostEl.setAttribute('data-orca-prism-ignore', '1');
    doc.body.appendChild(mascotHostEl);

    positionMascotStage();

    try {
      mascotStage = rig.mountDualMascotStage(mascotHostEl, {
        mascot: config.mascot,
        camp: 'split',
        reducedMotion: config.motionLevel === 'off',
      });
      if (horizonOn()) {
        positionMascotStage();
        syncStarOnPets();
      }
      if (mascotStage && config.habitatMode && config.habitatMode !== 'auto') {
        mascotStage.setHabitatPreview?.(config.habitatMode);
      }
    } catch (err) {
      console.warn(tr('[Orca Obsidian Prism] 挂载像素宠物失败:'), err);
    }
  }

  const onUserInput = (ev) => {
    if (destroyed || !mascotStage || typeof mascotStage.onUserType !== 'function') return;
    const t = ev.target;
    if (!t || isInsideExcludedZone(t)) return;
    const tag = (t.tagName || '').toUpperCase();
    if (tag !== 'TEXTAREA' && tag !== 'INPUT' && !t.isContentEditable) return;
    const text = tag === 'TEXTAREA' || tag === 'INPUT' ? t.value || '' : t.textContent || '';
    try {
      mascotStage.onUserType(text);
    } catch {}
  };
  doc.addEventListener('input', onUserInput, { passive: true, capture: true });
  cleanups.push(() => {
    doc.removeEventListener('input', onUserInput, { capture: true });
    if (mascotStage) {
      try {
        mascotStage.dispose();
      } catch {}
      mascotStage = null;
    }
    mascotHostEl?.remove();
    mascotHostEl = null;
  });

  // --------------------------------------------------------------------------
  // 9. 方案 A（只读协议流旁路）+ 方案 B（聊天区 MutationObserver 兜底）实时运行态引擎
  // --------------------------------------------------------------------------
  const THINKING_OR_TOOL_SELECTOR =
    '[data-testid*="think" i], [data-testid*="reason" i], [data-testid*="tool" i], details, [class*="thought" i], [class*="reasoning" i], [class*="tool-call" i], [class*="toolCall" i]';

  // 窗口失焦（用户在别的程序里）或隐藏：动画停下，界面刷新降到低频，数据照常记账
  // 焦点落在页内 iframe 时 window 也会收到 blur，但用户仍在 Orca 里（hasFocus 为真），不降频
  function isWindowIdle() {
    if (doc.hidden) return true;
    return html.getAttribute('data-ag-cs-win-blur') === '1' && !(typeof doc.hasFocus === 'function' && doc.hasFocus());
  }

  function syncIdleAttribute() {
    const idle = Boolean(config.enabled) && isWindowIdle();
    if (idle !== html.hasAttribute('data-orca-prism-idle')) {
      if (idle) html.setAttribute('data-orca-prism-idle', '1');
      else html.removeAttribute('data-orca-prism-idle');
      // 焦点直接回到页内 iframe 时主窗口收不到 focus 事件，由这里唤醒水晶条
      if (!idle) effortBridge?.wake?.();
    }
    if (!idle && !vialRaf && vialPopoverEl?.getAttribute('data-open') === '1') vialRaf = requestAnimationFrame(stepVialLoop);
  }

  // 流式输出时 DOM 一直在变，等当帧排版完再读几何，避免强制同步布局；页面隐藏时直接执行（回调只会打标记）
  function afterPaint(fn) {
    const wait = G.__orcaPrismRenderScheduler?.afterPaint;
    if (wait && !doc.hidden) wait(fn);
    else fn();
  }

  function scheduleProtocolUiSync() {
    if (destroyed || !config.enabled || protocolUiTimer) return;
    protocolUiTimer = setTimeout(() => afterPaint(() => {
      protocolUiTimer = 0;
      if (destroyed || !config.enabled) return;
      if (doc.hidden) {
        needFullSync = true;
        return;
      }
      // 输入卡片刚变过（换模型 / 强度等）：底栏、徽标、滑块同一帧一起更新，不分两拍
      if (needFullSync) {
        runFullSync();
        return;
      }
      syncModelBadgeAndTelemetryStrip(currentComposerEl);
      if (vialPopoverEl?.getAttribute('data-open') === '1') renderVialPopoverData();
      if (teleMiniPopoverEl?.getAttribute('data-open') === '1') renderTeleMiniPopoverData();
    }), isWindowIdle() ? 1000 : 120);
  }

  function ingestStatusResponse(resp, envId = '') {
    if (!streamTracker || !resp || typeof resp !== 'object') return;
    const res = resp.result && typeof resp.result === 'object' ? resp.result : resp;
    const list = Array.isArray(res.sessions)
      ? res.sessions
      : res.session && typeof res.session === 'object'
      ? [res.session]
      : res.sessionId
      ? [res]
      : [];
    let touchedActive = false;
    for (let i = 0; i < list.length; i += 1) {
      const s = list[i];
      if (!s || !s.sessionId) continue;
      const isActiveSession = s.sessionId === activeSessionSub.sessionId && (envId || '') === activeSessionSub.envId;
      const bucketKey = isActiveSession && activeSessionSub.bucketKey
        ? activeSessionSub.bucketKey
        : streamLib?.buildScopedSessionKey?.(s.sessionId, s.agent || '', s.model || '', envId) || s.sessionId;
      // 状态订阅覆盖所有已知会话，按来源环境写入同一个桶，切走/隐藏的面板也能结单。
      streamTracker.updateSessionMeta(bucketKey, {
        providerSession: s.providerSession,
        conversationName: s.conversationName,
        agent: s.agent,
        model: s.model,
        status: s.status,
        working: s.working,
        statusStartedAt: s.statusStartedAt,
      });
      if (isActiveSession) touchedActive = true;
    }
    if (touchedActive) scheduleProtocolUiSync();
  }

  function refreshRuntimeEnvironmentNames() {
    if (destroyed || !config.enabled || runtimeEnvListLoading) return;
    const listFn = G.api?.runtimeEnvironments?.list;
    if (typeof listFn !== 'function') return;
    runtimeEnvListLoading = true;
    Promise.resolve(listFn())
      .then((envs) => {
        if (destroyed || !config.enabled || !Array.isArray(envs)) return;
        let changed = false;
        for (let i = 0; i < envs.length; i += 1) {
          const item = envs[i];
          const id = String(item?.id || '').trim();
          const name = String(item?.name || '').trim();
          if (id && name && runtimeEnvNameMap.get(id) !== name) {
            runtimeEnvNameMap.set(id, name);
            changed = true;
          }
        }
        if (changed) scheduleProtocolUiSync();
      })
      .catch(() => {})
      .finally(() => {
        runtimeEnvListLoading = false;
      });
  }

  function ensureStatusSubscription(envId) {
    if (destroyed || !config.enabled || !streamTracker) return;
    const envKey = envId || 'local';
    if (statusSubEntries.has(envKey)) return;

    const api = G.api;
    const isRemote = Boolean(envId);
    const subFn = isRemote ? api?.runtimeEnvironments?.subscribe : api?.runtime?.subscribe;
    if (typeof subFn !== 'function') return;

    const entry = { gen: ++statusSubGen, handle: null, active: false };
    statusSubEntries.set(envKey, entry);

    const onResp = (resp) => {
      if (destroyed || !config.enabled || statusSubEntries.get(envKey) !== entry) return;
      protocolEventCount += 1;
      ingestStatusResponse(resp, envId);
    };
    const onDrop = () => {
      if (statusSubEntries.get(envKey) === entry) {
        statusSubEntries.delete(envKey);
        // 断线后由同步循环重新订阅
        needFullSync = true;
      }
    };

    try {
      const promise = isRemote
        ? api.runtimeEnvironments.subscribe(
            { selector: envId, method: 'agentSession.subscribeStatus', params: {}, timeoutMs: 15000 },
            { onResponse: onResp, onError: onDrop, onClose: onDrop }
          )
        : api.runtime.subscribe({ method: 'agentSession.subscribeStatus', params: {} }, onResp);

      Promise.resolve(promise)
        .then((handle) => {
          if (destroyed || !config.enabled || statusSubEntries.get(envKey) !== entry) {
            try {
              handle?.unsubscribe?.();
            } catch {}
            return;
          }
          entry.handle = handle || null;
          entry.active = true;
        })
        .catch(() => {
          onDrop();
        });
    } catch {
      onDrop();
    }
  }

  function unsubscribeActiveSession() {
    activeSessionSub.gen += 1;
    const h = activeSessionSub.handle;
    activeSessionSub.handle = null;
    activeSessionSub.key = '';
    activeSessionSub.sessionId = '';
    activeSessionSub.bucketKey = '';
    activeSessionSub.envId = '';
    activeSessionSub.active = false;
    if (h && typeof h.unsubscribe === 'function') {
      try {
        h.unsubscribe();
      } catch {}
    }
  }

  function syncActiveProtocolSubscription(sessionId, envId, bucketKey = '') {
    if (destroyed || !config.enabled || !streamTracker) {
      teardownProtocolAndPlanB();
      return;
    }
    ensureStatusSubscription('');
    if (envId) ensureStatusSubscription(envId);

    if (!sessionId) {
      unsubscribeActiveSession();
      return;
    }

    const targetBucketKey = bucketKey || sessionId;
    const nextKey = `${envId || 'local'}:${sessionId}:${targetBucketKey}`;
    if (activeSessionSub.key === nextKey) return;
    if (Date.now() < activeSessionSub.retryAfterMs && activeSessionSub.sessionId === sessionId) return;

    const api = G.api;
    const isRemote = Boolean(envId);
    const subFn = isRemote ? api?.runtimeEnvironments?.subscribe : api?.runtime?.subscribe;
    if (typeof subFn !== 'function') return;

    unsubscribeActiveSession();
    const gen = ++activeSessionSub.gen;
    activeSessionSub.key = nextKey;
    activeSessionSub.sessionId = sessionId;
    activeSessionSub.bucketKey = targetBucketKey;
    activeSessionSub.envId = envId || '';

    const onResp = (resp) => {
      if (destroyed || !config.enabled || activeSessionSub.gen !== gen) return;
      protocolEventCount += 1;
      streamTracker.ingestProtocolEvent(targetBucketKey, resp, Date.now());
      scheduleProtocolUiSync();
    };
    const onDrop = () => {
      if (activeSessionSub.gen === gen) {
        activeSessionSub.key = '';
        activeSessionSub.active = false;
        activeSessionSub.retryAfterMs = Date.now() + 3000;
        hotTicks = Math.max(hotTicks, 7);
      }
    };

    try {
      const promise = isRemote
        ? api.runtimeEnvironments.subscribe(
            { selector: envId, method: 'agentSession.subscribe', params: { sessionId }, timeoutMs: 15000 },
            { onResponse: onResp, onError: onDrop, onClose: onDrop }
          )
        : api.runtime.subscribe({ method: 'agentSession.subscribe', params: { sessionId } }, onResp);

      Promise.resolve(promise)
        .then((handle) => {
          if (destroyed || !config.enabled || activeSessionSub.gen !== gen) {
            try {
              handle?.unsubscribe?.();
            } catch {}
            return;
          }
          activeSessionSub.handle = handle || null;
          activeSessionSub.active = true;
        })
        .catch(() => {
          onDrop();
        });
    } catch {
      onDrop();
    }
  }

  function detectAgentRunningByDom(fiberRunning) {
    if (fiberRunning) return true;
    const sel =
      'button[aria-label*="Stop" i], button[aria-label*="停止"], button[title*="Stop" i], button[title*="停止"], [data-state="streaming"], [data-streaming="true"]';
    // 停止按钮几乎总在当前输入卡片里，先看这里，找不到再扫整页
    for (const scope of [currentComposerEl, doc]) {
      for (const el of scope?.querySelectorAll?.(sel) || []) {
        if (!isInsideExcludedZone(el) && isElVisible(el)) return true;
      }
    }
    return false;
  }

  // 正文长度只对变化的分支重算；协议流计量期间不需要正文长度，期间的变更不逐条作废，恢复使用时整体重建一次
  const transcriptMeter = G.__orcaPrismRenderScheduler?.createTranscriptMeter?.() || null;
  let transcriptMeterStale = false;

  function measureVisibleTranscriptLen(pane, composerEl) {
    if (!pane || !pane.isConnected) return 0;
    let total = 0;
    for (let i = 0; i < pane.children.length; i += 1) {
      const ch = pane.children[i];
      if (!ch || ch.getAttribute?.('data-orca-prism-ignore') === '1') continue;
      if (composerEl && (ch === composerEl || ch.contains(composerEl))) continue;
      if (ch.classList?.contains?.('native-chat-composer-card')) continue;
      total += transcriptMeter ? transcriptMeter.measure(ch) : (ch.textContent || '').length;
    }
    return total;
  }

  function isThinkingOrToolMutationRecord(rec, pane) {
    const t = rec?.target;
    const el = t && t.nodeType === 1 ? t : t?.parentElement;
    if (el && el.closest?.(THINKING_OR_TOOL_SELECTOR)) return true;
    if (rec?.addedNodes?.length) {
      for (let i = 0; i < rec.addedNodes.length; i += 1) {
        const n = rec.addedNodes[i];
        if (n && n.nodeType === 1 && (n.matches?.(THINKING_OR_TOOL_SELECTOR) || n.querySelector?.(THINKING_OR_TOOL_SELECTOR))) {
          return true;
        }
      }
    }
    return Boolean(pane && el && el.closest?.('[data-message-role="reasoning"], [data-role="reasoning"]'));
  }

  const onComposerSubmitKeyDown = (ev) => {
    if (destroyed || !config.enabled || !streamTracker) return;
    if (ev.key !== 'Enter' || ev.shiftKey || ev.ctrlKey || ev.altKey || ev.metaKey || ev.isComposing) return;
    const card = ev.target?.closest?.('.native-chat-composer-card');
    if (!card || !activeSessionKeyForPlanB) return;
    streamTracker.notifyUserSubmit(activeSessionKeyForPlanB, Date.now());
  };

  const onComposerSubmitClick = (ev) => {
    if (destroyed || !config.enabled || !streamTracker) return;
    const btn = ev.target?.closest?.('button');
    if (!btn || !btn.closest?.('.native-chat-composer-card')) return;
    const aria = String(btn.getAttribute('aria-label') || btn.getAttribute('title') || '');
    if (/发送|send|submit/i.test(aria) && activeSessionKeyForPlanB) {
      streamTracker.notifyUserSubmit(activeSessionKeyForPlanB, Date.now());
    }
  };

  function bindUserSubmitListeners() {
    if (userSubmitBound) return;
    doc.addEventListener('keydown', onComposerSubmitKeyDown, true);
    doc.addEventListener('click', onComposerSubmitClick, true);
    userSubmitBound = true;
  }

  function unbindUserSubmitListeners() {
    if (!userSubmitBound) return;
    doc.removeEventListener('keydown', onComposerSubmitKeyDown, true);
    doc.removeEventListener('click', onComposerSubmitClick, true);
    userSubmitBound = false;
  }

  function stopPlanBObserver() {
    planBRafId = 0;
    if (planBTimer) {
      clearTimeout(planBTimer);
      planBTimer = 0;
    }
    transcriptMeter?.reset();
    transcriptMeterStale = false;
    if (planBObserver) {
      planBObserver.disconnect();
      planBObserver = null;
    }
    planBObservedPane = null;
    planBDirtyThinkingOrTool = false;
  }

  function syncPlanBObserver(pane, sessionKey) {
    if (destroyed || !config.enabled || !streamTracker || !pane) {
      stopPlanBObserver();
      if (!config.enabled || destroyed) unbindUserSubmitListeners();
      return;
    }
    activeSessionKeyForPlanB = sessionKey || '';
    bindUserSubmitListeners();
    if (planBObserver && planBObservedPane === pane) return;

    stopPlanBObserver();
    planBObservedPane = pane;
    planBObserver = new MutationObserver((records) => {
      if (destroyed || !config.enabled || !streamTracker || !activeSessionKeyForPlanB) return;
      // 协议流正在计量本轮时，方案 B 的观察结果会被引擎忽略（见 ingestDomMutation），不必逐帧测量整段正文
      if (streamTracker.isProtocolTracking?.(activeSessionKeyForPlanB)) {
        transcriptMeterStale = true;
        return;
      }
      if (transcriptMeterStale) {
        transcriptMeter?.reset();
        transcriptMeterStale = false;
      } else if (transcriptMeter) {
        for (let i = 0; i < records.length; i += 1) transcriptMeter.invalidate(records[i]);
      }
      let relevant = false;
      let hasThinkingOrTool = false;
      for (let i = 0; i < records.length; i += 1) {
        const rec = records[i];
        const t = rec.target;
        const el = t && t.nodeType === 1 ? t : t?.parentElement;
        if (el && (el.closest?.('[data-orca-prism-ignore="1"]') || el.closest?.('.native-chat-composer-card'))) {
          continue;
        }
        relevant = true;
        if (isThinkingOrToolMutationRecord(rec, pane)) hasThinkingOrTool = true;
      }
      if (!relevant) return;
      if (hasThinkingOrTool) planBDirtyThinkingOrTool = true;
      if (planBRafId || planBTimer) return;
      const sample = () => {
        planBRafId = 0;
        planBTimer = 0;
        planBSampledAt = performance.now();
        if (planBObservedPane !== pane) return;
        if (destroyed || !config.enabled || !streamTracker || !activeSessionKeyForPlanB) return;
        const thinkingOrTool = planBDirtyThinkingOrTool;
        planBDirtyThinkingOrTool = false;
        const running = detectAgentRunningByDom(false);
        const visibleTextLen = running ? measureVisibleTranscriptLen(pane, currentComposerEl) : 0;
        streamTracker.ingestDomMutation(activeSessionKeyForPlanB, {
          running,
          visibleTextLen,
          hasThinkingOrToolMutation: thinkingOrTool,
          nowMs: Date.now(),
        });
        if (running) scheduleProtocolUiSync();
      };
      // 失焦时降到每 400ms 一次；正文刚开始（或停顿后重新开始）时仍逐帧采样，起点记准，速率才不会偏高
      const slow = !doc.hidden && isWindowIdle() && streamTracker.isDomStreaming?.(activeSessionKeyForPlanB);
      const wait = slow ? planBSampledAt + 400 - performance.now() : 0;
      if (wait > 0) planBTimer = setTimeout(sample, wait);
      else {
        planBRafId = -1;
        afterPaint(sample);
      }
    });
    planBObserver.observe(pane, { childList: true, subtree: true, characterData: true });
  }

  function teardownProtocolAndPlanB() {
    if (protocolUiTimer) {
      clearTimeout(protocolUiTimer);
      protocolUiTimer = 0;
    }
    unsubscribeActiveSession();
    for (const entry of statusSubEntries.values()) {
      try {
        entry.handle?.unsubscribe?.();
      } catch {}
    }
    statusSubEntries.clear();
    runtimeEnvNameMap.clear();
    runtimeEnvListLoading = false;
    stopPlanBObserver();
    unbindUserSubmitListeners();
    streamTracker?.clearAll?.();
  }

  cleanups.push(() => {
    teardownProtocolAndPlanB();
  });

  function updateAgentRunningAndTps(liveData) {
    const running = detectAgentRunningByDom(Boolean(liveData?.isWorking));
    const pane = currentComposerEl?.closest?.('.native-chat-appearance') || hostBridge()?.findVisibleChatPane?.(doc) || null;
    if (config.enabled && !destroyed) {
      syncPlanBObserver(pane, liveData?.sessionKey || '');
      if (streamTracker && liveData?.sessionKey && !running) {
        // 停止瞬间触发一次方案 B 兜底收尾，防止停止按钮位于观察容器外部导致轮次未封口
        streamTracker.ingestDomMutation(liveData.sessionKey, {
          running: false,
          visibleTextLen: 0,
          hasThinkingOrToolMutation: false,
          nowMs: Date.now(),
        });
      }
    }
    return running;
  }

  // --------------------------------------------------------------------------
  // 10. 标题栏右上角 Prism 一键总开关与完整分层控制台
  // --------------------------------------------------------------------------
  let ctrlRootEl = null;
  let ctrlPanelEl = null;
  let ctrlFabEl = null;
  let unmountControlPill = null;

  function flushPendingConfig() {
    if (destroyed || G.__orcaPrismPausePersist) return false;
    if (!pending.request || performance.now() < retryAfter) return false;
    if (retryAfter && !G.__orcaPrismConfigReadError) showSaveStatus('timeout');
    try {
      if (typeof G.__orcaPrismSavePatch === 'function') {
        retryAfter = performance.now() + 2500;
        G.__orcaPrismSavePatch(JSON.stringify(pending.request));
        return true;
      }
    } catch {}
    if (!G.__orcaPrismConfigReadError) showSaveStatus('offline');
    return false;
  }

  function sendNextPatch() {
    if (!pending.request && Object.keys(pending.queued).length) {
      pending.request = { id: crypto.randomUUID(), patch: pending.queued };
      pending.queued = {};
    }
    stageConfig();
    if (pending.request) flushPendingConfig();
  }

  function persistConfig() {
    if (G.__orcaPrismPausePersist) return;
    for (const key of [...Object.keys(DEFAULT_CONFIG), 'look', 'language']) {
      if (previousConfig[key] !== config[key]) pending.queued[key] = config[key];
    }
    previousConfig = { ...config };
    sendNextPatch();
  }

  G.__orcaPrismConfigAck = (id, error) => {
    if (destroyed || !pending.request || id !== pending.request.id) return;
    G.__orcaPrismConfigReadError = error === 'read';
    showSaveStatus(error);
    if (error) return;
    pending.request = null;
    retryAfter = 0;
    sendNextPatch();
  };

  function showSaveStatus(reason) {
    const status = ctrlPanelEl?.querySelector('[data-op-save-status]');
    if (!status) return;
    status.hidden = !reason;
    status.textContent = reason === 'read'
      ? tr('无法读取设置，已保留原文件。请检查 user-config.state.json 后重载窗口。')
      : reason ? tr('设置尚未保存，将自动重试。') : '';
  }

  function syncControlPanelInputs() {
    if (!ctrlPanelEl || !ctrlFabEl) return;
    const on = Boolean(config.enabled);
    if (ctrlRootEl) {
      ctrlRootEl.style.display = config.showControlPill === false ? 'none' : '';
      ctrlRootEl.setAttribute('data-op-theme', (on ? effectiveSurface.dark : themeInfo.dark) ? 'dark' : 'light');
    }
    ctrlFabEl.setAttribute('data-active', on ? '1' : '0');
    ctrlPanelEl.setAttribute('data-master-off', on ? '0' : '1');
    const badge = ctrlPanelEl.querySelector('[data-master-badge]');
    if (badge) badge.textContent = on ? tr('已开启') : tr('已关闭');
    const lookEl = ctrlPanelEl.querySelector('[data-op-look]');
    if (lookEl) lookEl.value = horizonError ? 'classic' : resolveLook(config);
    const langEl = ctrlPanelEl.querySelector('[data-op-lang]');
    if (langEl) langEl.value = resolveLang(config);
    for (const el of ctrlPanelEl.querySelectorAll('[data-k]')) {
      const k = el.getAttribute('data-k');
      if (el.type === 'checkbox') el.checked = Boolean(config[k]);
      else el.value = String(config[k] ?? '');
    }
  }

  function applyAllChanges({ rebuildMascot = false, periodicReopen = false, persist = true } = {}) {
    if (syncLanguage()) {
      // 换语言：带字的都拆掉重做，和换外观一样；设置面板开着就留在原处
      destroyVialPopover();
      effortBridge?.suspend?.();
      periodicBridge?.setMode?.('off');
      for (const el of doc.querySelectorAll('.op-telemetry-strip')) el.remove();
      remountControlPill();
    }
    syncRootAttributes();
    if (horizonShown !== horizonOn()) {
      // 换外观：两边各自的弹窗、滑块、底栏都拆掉重做，不留上一套的东西
      if (horizonShown !== null) {
        destroyVialPopover();
        effortBridge?.suspend?.();
        for (const el of doc.querySelectorAll('.op-telemetry-strip')) el.remove();
        horizon?.releasePets();
        try {
          mascotStage?.setRimLight?.(null);
        } catch {}
      }
      horizonShown = horizonOn();
    }
    const nextComposer = scanOrcaComposerBoxes();
    if (nextComposer !== currentComposerEl) {
      currentComposerEl = nextComposer;
      watchComposer();
    }
    needFullSync = true;

    if (!config.enabled) {
      teardownProtocolAndPlanB();
      destroyVialPopover();
      effortBridge?.suspend?.();
      periodicBridge?.setMode?.('off');
      disposePrismRimController();
      disposeSmoothCaretController();
      clearModelBadgeAndTelemetryStrip();
      opticsBridge?.refresh?.();
      rebuildMascotStage();
    } else {
      periodicBridge?.setMode?.(config.periodicPickerMode || 'standard', { reopen: periodicReopen });
      if (lookConfig().prismRim) {
        if (!rimController) mountPrismRimController();
        rimController?.mountNewBoxes?.();
        rimController?.rescanNow?.();
      } else {
        disposePrismRimController();
      }
      if (config.smoothCaret && config.motionLevel !== 'off') {
        if (!caretController) mountSmoothCaretController();
      } else {
        disposeSmoothCaretController();
      }
      syncModelBadgeAndTelemetryStrip(currentComposerEl);
      updateAgentRunningAndTps(collectLiveTelemetry(currentComposerEl));
      effortBridge?.sync?.(currentComposerEl);
      opticsBridge?.refresh?.();
      opticsBridge?.sync?.(currentComposerEl);
      if (rebuildMascot || !mascotHostEl) rebuildMascotStage();
      else positionMascotStage();
    }

    syncPopupAvoidance();
    syncControlPanelInputs();
    if (persist !== false) persistConfig();
    else previousConfig = { ...config };
  }

  function mountControlPill() {
    const root = doc.createElement('div');
    root.id = CTRL_ROOT_ID;
    root.setAttribute('data-orca-prism-ignore', '1');
    root.setAttribute('data-op-theme', (config.enabled ? effectiveSurface.dark : themeInfo.dark) ? 'dark' : 'light');
    if (!config.showControlPill) root.style.display = 'none';

    const fab = doc.createElement('button');
    fab.id = 'orca-prism-ctrl-fab';
    fab.type = 'button';
    fab.title = tr('Obsidian Prism 皮肤控制台（点击展开 / 顶部开关一键总控）');
    fab.setAttribute('data-active', config.enabled ? '1' : '0');
    fab.innerHTML =
      '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
      '<polygon points="12,2 21,9 17.5,21 6.5,21 3,9" stroke="url(#opPrismGrad)" stroke-width="2" fill="rgba(102,157,246,0.18)"/>' +
      '<polyline points="3,9 12,13 21,9" stroke="url(#opPrismGrad)" stroke-width="1.5" opacity="0.9"/>' +
      '<line x1="12" y1="2" x2="12" y2="21" stroke="url(#opPrismGrad)" stroke-width="1.4" opacity="0.72"/>' +
      '<defs><linearGradient id="opPrismGrad" x1="2" y1="2" x2="22" y2="22">' +
      '<stop offset="0%" stop-color="#669DF6"/><stop offset="45%" stop-color="#9B72CB"/>' +
      '<stop offset="78%" stop-color="#EA4335"/><stop offset="100%" stop-color="#FBBC04"/>' +
      '</linearGradient></defs></svg>' +
      '<span>Prism</span>';

    const panel = doc.createElement('div');
    panel.id = 'orca-prism-ctrl-panel';
    panel.setAttribute('data-open', '0');
    panel.setAttribute('data-master-off', config.enabled ? '0' : '1');

    panel.innerHTML = `
      <div class="op-panel-head">
        <div class="op-panel-title">
          <span>Obsidian Prism</span>
          <span class="op-badge" data-master-badge>${config.enabled ? tr('已开启') : tr('已关闭')}</span>
        </div>
        <input class="op-switch" type="checkbox" data-k="enabled" title="${tr('一键总开关（关闭即清空全部特效零残留）')}" />
      </div>

      <div role="status" data-op-save-status hidden></div>
      <div class="op-row" data-op-look-row>
        <span class="op-label">${tr('外观')}</span>
        <select class="op-select" data-op-look title="${tr('晨线下，光晕、波纹、流光边由静图代替；这几个开关的设置保留，换回经典照旧生效')}">
          <option value="horizon">${tr('晨线')}</option>
          <option value="classic">${tr('经典')}</option>
        </select>
      </div>
      <div class="op-row" data-op-lang-row>
        <span class="op-label">${tr('语言')}</span>
        <select class="op-select" data-op-lang title="${tr('自动：跟着 Orca 的界面语言')}">
          <option value="auto">${tr('自动')}</option>
          <option value="zh">${tr('中文')}</option>
          <option value="en">English</option>
        </select>
      </div>

      <div class="op-panel-body">
        <div class="op-section-cap">${tr('光学表面 · 6 主题 × 4 强调色')}</div>
        <div class="op-row">
          <span class="op-label">${tr('光学材质预设')}</span>
          <select class="op-select" data-k="surfacePreset">
            <option value="auto">${tr('跟随 Orca 主题')}</option>
            <option value="obsidian-dark">${tr('Obsidian · 深空黑曜')}</option>
            <option value="warm-dark">${tr('Warm · 暖炭玄岩')}</option>
            <option value="titanium-dark">${tr('Titanium · 钛金深蓝')}</option>
            <option value="crystal-light">${tr('Daylight · 白昼冷晶')}</option>
            <option value="alabaster-light">${tr('Alabaster · 暖白画册')}</option>
            <option value="nebula-light">${tr('Nebula · 星云钛白')}</option>
          </select>
        </div>

        <div class="op-row">
          <span class="op-label">${tr('强调与棱镜色系')}</span>
          <select class="op-select" data-k="accentTone">
            <option value="follow">${tr('跟随主题棱镜')}</option>
            <option value="cobalt">${tr('深海钴蓝 Cobalt')}</option>
            <option value="iris">${tr('星云鸢尾 Iris')}</option>
            <option value="amber">${tr('鎏金暖光 Amber')}</option>
            <option value="mono">${tr('极简冷灰 Mono')}</option>
            <option value="warm">${tr('暖炭琥珀 Warm')}</option>
          </select>
        </div>

        <div class="op-row">
          <span class="op-label">${tr('光学光晕强度')}</span>
          <select class="op-select" data-k="ambientIntensity">
            <option value="1">${tr('100% 饱满')}</option>
            <option value="0.7">${tr('70% 均衡')}</option>
            <option value="0.35">${tr('35% 轻柔')}</option>
            <option value="0">${tr('0% 关闭')}</option>
          </select>
        </div>

        <div class="op-row">
          <span class="op-label">${tr('圆角曲率风格')}</span>
          <select class="op-select" data-k="cornerStyle">
            <option value="balanced">${tr('均衡 Balanced')}</option>
            <option value="sharp">${tr('锐利 Sharp')}</option>
            <option value="soft">${tr('柔和 Soft')}</option>
          </select>
        </div>

        <div class="op-section-cap">${tr('模型选择与推理强度')}</div>
        <div class="op-row">
          <span class="op-label">${tr('元素周期表选择器')}</span>
          <select class="op-select" data-k="periodicPickerMode">
            <option value="standard">${tr('2D 扁平周期表（推荐）')}</option>
            <option value="keyboard3d">${tr('3D WebGL 机械键盘')}</option>
            <option value="off">${tr('关闭')}</option>
          </select>
        </div>

        <div class="op-row">
          <span class="op-label">${tr('星空推理滑块 & 水晶条')}</span>
          <input class="op-switch" type="checkbox" data-k="effortSlider" />
        </div>

        <div class="op-section-cap">${tr('光学氛围与动效')}</div>
        <div class="op-row">
          <span class="op-label">${tr('输入框棱镜流光')}</span>
          <input class="op-switch" type="checkbox" data-k="prismRim" />
        </div>

        <div class="op-row">
          <span class="op-label">${tr('对话地平线呼吸光晕')}</span>
          <input class="op-switch" type="checkbox" data-k="convAura" />
        </div>

        <div class="op-row">
          <span class="op-label">${tr('对话矩阵字符波纹')}</span>
          <input class="op-switch" type="checkbox" data-k="convRipple" />
        </div>

        <div class="op-row">
          <span class="op-label">${tr('流式羽化 & 思考分隔线')}</span>
          <input class="op-switch" type="checkbox" data-k="streamChoreography" />
        </div>

        <div class="op-row">
          <span class="op-label">${tr('晶石徽标与底栏遥测条')}</span>
          <input class="op-switch" type="checkbox" data-k="telemetryBar" />
        </div>

        <div class="op-row">
          <span class="op-label">${tr('Compact 压缩顾问')}</span>
          <input class="op-switch" type="checkbox" data-k="compactAdvisor" />
        </div>

        <div class="op-row">
          <span class="op-label">${tr('物理阻尼动效')}</span>
          <select class="op-select" data-k="motionLevel">
            <option value="ultra">${tr('极速弹性 Ultra')}</option>
            <option value="standard">${tr('标准 Standard')}</option>
            <option value="subtle">${tr('轻柔 Subtle')}</option>
            <option value="off">${tr('关闭 Off')}</option>
          </select>
        </div>

        <div class="op-section-cap">${tr('像素桌宠与栖息地')}</div>
        <div class="op-row">
          <span class="op-label">${tr('像素宠物阵容')}</span>
          <select class="op-select" data-k="mascot">
            <option value="r:c1,w1">${tr('螃蟹 + 虎鲸（推荐）')}</option>
            <option value="r:c1,k1">${tr('螃蟹 + 小猫')}</option>
            <option value="r:c1,k1,d1,w1">${tr('四宠全家桶')}</option>
            <option value="r:c1,w1+m">${tr('螃蟹 + 虎鲸 + 迷你蟹')}</option>
            <option value="r:w1">${tr('仅小虎鲸')}</option>
            <option value="r:c1">${tr('仅小螃蟹')}</option>
            <option value="r:k1">${tr('仅小猫')}</option>
            <option value="r:d1">${tr('仅小龙')}</option>
            <option value="off">${tr('隐藏宠物')}</option>
          </select>
        </div>

        <div class="op-row">
          <span class="op-label">${tr('宠物停靠位置')}</span>
          <select class="op-select" data-k="mascotDock">
            <option value="composer">${tr('贴合输入框顶部')}</option>
            <option value="dock">${tr('固定主工作区底部')}</option>
            <option value="right">${tr('固定窗口右下角')}</option>
          </select>
        </div>

        <div class="op-row">
          <span class="op-label">${tr('栖息地小道具灯')}</span>
          <select class="op-select" data-k="habitatMode">
            <option value="auto">${tr('按早中晚自动切换')}</option>
            <option value="crystal">${tr('棱镜水晶（彩光）')}</option>
            <option value="starjar">${tr('星光瓶（彩光）')}</option>
            <option value="campfire">${tr('温暖篝火')}</option>
            <option value="lamp">${tr('桌面小台灯')}</option>
            <option value="coffee">${tr('热咖啡杯')}</option>
            <option value="vinyl">${tr('黑胶唱片')}</option>
          </select>
        </div>

        <div class="op-btn-grid">
          <button type="button" class="op-btn" data-act="periodic">${tr('打开元素周期表')}</button>
          <button type="button" class="op-btn" data-act="effort">${tr('打开推理水晶轨')}</button>
          <button type="button" class="op-btn" data-act="vial">${tr('打开实体试管')}</button>
          <button type="button" class="op-btn" data-act="feed">${tr('投喂像素宠物')}</button>
        </div>

        <div class="op-panel-credit" data-credit="gpl3" title="${tr('非官方社区适配项目，遵循 GPL-3.0-only 开源协议，与 RMvdesi 及 Stably AI 无官方背书关系')}">
          <span>${tr('Orca 非官方社区适配 · GPL-3.0-only')}</span>
          <span>${tr('上游致谢：Obsidian Prism (RMvdesi)')}</span>
        </div>
      </div>
    `;

    ctrlRootEl = root;
    ctrlPanelEl = panel;
    ctrlFabEl = fab;
    syncControlPanelInputs();
    if (G.__orcaPrismConfigReadError) showSaveStatus('read');

    fab.addEventListener('click', (e) => {
      e.stopPropagation();
      const open = panel.getAttribute('data-open') === '1';
      panel.setAttribute('data-open', open ? '0' : '1');
      syncPopupAvoidance();
      if (!open && G.__agMotionEngine?.spring) {
        G.__agMotionEngine.spring(
          panel,
          [
            { opacity: 0, transform: 'translateY(-6px) scale(0.97)' },
            { opacity: 1, transform: 'translateY(0) scale(1)' },
          ],
          { preset: 'snappy' }
        );
      }
    });

    panel.addEventListener('change', (ev) => {
      const t = ev.target;
      if (t?.hasAttribute?.('data-op-look')) {
        horizonError = '';
        config.look = t.value === 'classic' ? 'classic' : 'horizon';
        applyAllChanges();
        return;
      }
      if (t?.hasAttribute?.('data-op-lang')) {
        config.language = t.value;
        applyAllChanges();
        return;
      }
      const k = t?.getAttribute?.('data-k');
      if (!k) return;
      if (t.type === 'checkbox') {
        config[k] = Boolean(t.checked);
        if (k === 'telemetryBar') config.modelBadge = Boolean(t.checked);
      } else if (k === 'ambientIntensity') {
        config[k] = Number(t.value);
      } else {
        config[k] = t.value;
      }
      const needMascotRebuild = k === 'enabled' || k === 'mascot' || k === 'motionLevel';
      applyAllChanges({ rebuildMascot: needMascotRebuild });
      if (k === 'convRipple' && config.enabled && config.convRipple) {
        opticsBridge?.triggerRippleBurst?.(0.5, 0.45);
      }
      if (k === 'habitatMode' && mascotStage?.setHabitatPreview) {
        mascotStage.setHabitatPreview(config.habitatMode);
      }
    });

    panel.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const act = ev.target?.getAttribute?.('data-act');
      if (!act) return;
      if (act === 'periodic') {
        panel.setAttribute('data-open', '0');
        periodicBridge?.open?.();
      } else if (act === 'effort') {
        panel.setAttribute('data-open', '0');
        effortBridge?.openPopover?.(hostBridge()?.findVisibleModelButton?.(doc) || fab);
      } else if (act === 'vial') {
        panel.setAttribute('data-open', '0');
        openVialPopover(resolveLiveAnchor(null, 'ctx'), 'ctx');
      } else if (act === 'feed' && mascotStage) {
        const ok =
          mascotStage.feed?.('clawd', 'donut') ||
          mascotStage.feed?.('whale', 'donut') ||
          mascotStage.feed?.('cat', 'donut');
        if (!ok) mascotStage.poke?.();
      }
    });

    const onDocClick = (ev) => {
      if (!root.contains(ev.target)) {
        panel.setAttribute('data-open', '0');
      }
      if (
        (vialPopoverEl || teleMiniPopoverEl) &&
        !vialPopoverEl?.contains?.(ev.target) &&
        !teleMiniPopoverEl?.contains?.(ev.target) &&
        !ev.target?.closest?.('.op-telemetry-strip, [data-op-vial-bound="1"]')
      ) {
        closeAllTelemetryPopovers();
      }
      setTimeout(syncPopupAvoidance, 30);
    };
    doc.addEventListener('click', onDocClick, true);

    root.appendChild(panel);
    root.appendChild(fab);
    doc.body.appendChild(root);

    unmountControlPill = () => {
      doc.removeEventListener('click', onDocClick, true);
      root.remove();
      ctrlRootEl = null;
      ctrlPanelEl = null;
      ctrlFabEl = null;
    };
  }
  cleanups.push(() => unmountControlPill?.());

  function remountControlPill() {
    if (!ctrlPanelEl) return;
    const open = ctrlPanelEl.getAttribute('data-open');
    const top = ctrlPanelEl.querySelector('.op-panel-body').scrollTop;
    const status = ctrlPanelEl.querySelector('[data-op-save-status]');
    const picking = doc.activeElement?.hasAttribute?.('data-op-lang') && ctrlPanelEl.contains(doc.activeElement);
    unmountControlPill();
    mountControlPill();
    ctrlPanelEl.setAttribute('data-open', open);
    ctrlPanelEl.querySelector('.op-panel-body').scrollTop = top;
    if (!status.hidden && !G.__orcaPrismConfigReadError) showSaveStatus('retry');
    if (picking) ctrlPanelEl.querySelector('[data-op-lang]').focus({ preventScroll: true });
  }

  // --------------------------------------------------------------------------
  // 11. 统一挂载与高频响应监听
  // --------------------------------------------------------------------------
  mountStyleSheet();
  syncRootAttributes();
  horizonShown = horizonOn();

  if (G.__orcaPrismOpticsBridge?.createOpticsBridge) {
    opticsBridge = G.__orcaPrismOpticsBridge.createOpticsBridge({
      getConfig: lookConfig,
      isDarkTheme: () => effectiveSurface.dark,
      isWarmTheme: () => effectiveSurface.palette === 'warm',
    });
    cleanups.push(() => {
      try {
        opticsBridge?.destroy?.();
      } catch {}
      opticsBridge = null;
    });
  }

  if (config.enabled && lookConfig().prismRim) {
    rimController = mountPrismRimController();
  }
  mountMotionAndCaret();
  currentComposerEl = scanOrcaComposerBoxes();

  if (hostBridge()?.createPeriodicPickerBridge) {
    periodicBridge = hostBridge().createPeriodicPickerBridge({
      getConfig: () => config,
      onModeSwitch: (nextMode, opts) => {
        config.periodicPickerMode = nextMode;
        applyAllChanges({ periodicReopen: Boolean(opts?.reopen) });
      },
      onOpenStateChange: () => syncPopupAvoidance(),
    });
    cleanups.push(() => {
      try {
        periodicBridge?.destroy?.();
      } catch {}
      periodicBridge = null;
    });
    if (config.enabled && config.periodicPickerMode !== 'off') {
      periodicBridge.setMode(config.periodicPickerMode);
    }
  }

  if (G.__orcaPrismEffortBridge?.createEffortSliderBridge) {
    effortBridge = G.__orcaPrismEffortBridge.createEffortSliderBridge({
      getConfig: () => config,
      isHorizon: horizonOn,
      isDarkTheme: () => effectiveSurface.dark,
      onOpenStateChange: () => syncPopupAvoidance(),
    });
    cleanups.push(() => {
      try {
        effortBridge?.destroy?.();
      } catch {}
      effortBridge = null;
    });
  }

  syncModelBadgeAndTelemetryStrip(currentComposerEl);
  if (config.enabled) updateAgentRunningAndTps(collectLiveTelemetry(currentComposerEl));
  effortBridge?.sync?.(currentComposerEl);
  opticsBridge?.sync?.(currentComposerEl);
  rebuildMascotStage();
  mountControlPill();
  watchHostLanguage();
  syncPopupAvoidance();

  if (rimController) {
    rimController.mountNewBoxes?.();
    rimController.rescanNow?.();
  }

  // --------------------------------------------------------------------------
  // 同步调度：变化由事件驱动，650ms 只做一次轻量探测；确有变化（或到兜底时间）才整套重算
  // --------------------------------------------------------------------------
  const TICK_MS = 650;
  const TICK_IDLE_WINDOW_MS = 2600;
  // 兜底：Orca 没有任何事件、探测也看不出变化时，仍定期完整重算一次（倒计时文案、原地改写的内部状态等）
  const FULL_SYNC_MS = 5200;
  const FULL_SYNC_IDLE_WINDOW_MS = 15600;

  const PRISM_OWNED_SEL =
    '#' + CTRL_ROOT_ID + ', #' + VIAL_POPOVER_ID + ', #' + TELE_MINI_POPOVER_ID + ', #' + MASCOT_STAGE_ID +
    ', #orca-prism-effort-popover, #orca-prism-aura-layer, #orca-prism-matrix-ripple-layer, #ag-prism-periodic-picker-root, .op-telemetry-strip' +
    ', .hz-layer, [data-orca-prism-ignore="1"], [data-ag-owned="1"], .ag-pp-mini-keycap, .ag-pp-hold-ring, .ag-cs-prism-rim-cv, .op-click-ripple';
  // 终端与代码编辑器会高频改写 DOM，但与输入区、弹窗、会话身份都无关
  const NOISY_HOST_SEL = '.xterm, .monaco-editor, .cm-editor';
  const SIDEBAR_SEL = 'aside, nav, [data-worktree-sidebar], .worktree-sidebar-scrollbar';
  // 出现在正文区内、但会影响弹窗避让或输入区认领的节点
  const STREAMING_SEL = '[data-state="streaming"], [data-streaming="true"]';
  const STRUCTURAL_SEL =
    STREAMING_SEL + ', ' +
    '[data-radix-popper-content-wrapper], [role="menu"], [role="dialog"], [aria-modal="true"], .native-chat-composer-card, .native-chat-appearance';

  let popObsTimer = 0;
  // 会话标签 / 侧栏选中态变化（aria-selected / aria-current）即视为可能切换会话，下一拍立即刷新底栏，无需等待 650ms 轮询
  let popObsIdentityHint = false;
  let popObsStructDirty = false;
  const thoughtRoots = new Set();

  function isOwnOnlyChildList(rec) {
    if (rec.type !== 'childList') return false;
    for (const list of [rec.addedNodes, rec.removedNodes]) {
      for (let i = 0; i < list.length; i += 1) {
        if (list[i].nodeType !== 1 || !list[i].matches(PRISM_OWNED_SEL)) return false;
      }
    }
    return rec.addedNodes.length + rec.removedNodes.length > 0;
  }

  /** 正文区内的变化只关心两件事：新出现的思考折叠块，以及内联弹窗 / 输入卡片 */
  function noteTranscriptMutation(rec, el) {
    if (rec.type !== 'childList') {
      thoughtRoots.add(el);
      if (el.matches(STREAMING_SEL)) popObsStructDirty = true;
      return;
    }
    if (el.closest('button[aria-expanded]')) thoughtRoots.add(el);
    for (let i = 0; i < rec.addedNodes.length; i += 1) {
      const n = rec.addedNodes[i];
      if (n.nodeType !== 1) continue;
      thoughtRoots.add(n);
      if (n.matches(STRUCTURAL_SEL) || (n.firstElementChild && n.querySelector(STRUCTURAL_SEL))) popObsStructDirty = true;
    }
    if (!popObsStructDirty && anyPopupOpen && rec.removedNodes.length) popObsStructDirty = true;
  }

  const popObserver = new MutationObserver((records) => {
    if (destroyed) return;
    if (doc.hidden) {
      needFullSync = true;
      return;
    }
    // 忽略 Prism 自身浮层/舞台/光晕内部的 DOM 变化，杜绝自激循环
    let skipEl = null;
    for (let i = 0; i < records.length; i += 1) {
      const rec = records[i];
      const t = rec.target;
      const el = t && t.nodeType === 1 ? t : t?.parentElement;
      if (!el || el === skipEl) continue;
      if (el.closest(PRISM_OWNED_SEL) || el.closest(NOISY_HOST_SEL)) {
        skipEl = el;
        continue;
      }
      if (isOwnOnlyChildList(rec)) continue;
      const attr = rec.attributeName;
      if (attr === 'aria-selected' || attr === 'aria-current') {
        popObsIdentityHint = true;
        popObsStructDirty = true;
        continue;
      }
      if (popObsStructDirty && rec.type !== 'childList') continue;
      const inTranscript =
        currentComposerEl?.isConnected &&
        !el.contains(currentComposerEl) &&
        !el.closest('.native-chat-composer-card') &&
        el.closest('.native-chat-appearance');
      if (inTranscript) noteTranscriptMutation(rec, el);
      else if (!currentComposerEl?.isConnected || !el.closest(SIDEBAR_SEL)) popObsStructDirty = true;
    }
    if (!popObsStructDirty && !thoughtRoots.size) return;
    if (popObsTimer) return;
    popObsTimer = setTimeout(() => {
      popObsTimer = 0;
      if (destroyed) return;
      if (doc.hidden) {
        needFullSync = true;
        return;
      }
      if (thoughtRoots.size) {
        const roots = [...thoughtRoots];
        thoughtRoots.clear();
        opticsBridge?.syncThoughtRoots?.(roots);
      }
      if (!popObsStructDirty) return;
      popObsStructDirty = false;
      const identityHint = popObsIdentityHint;
      popObsIdentityHint = false;
      // 弹窗有进出场动画，结构变化后的一小段时间内保持完整同步，直到位置稳定
      hotTicks = Math.max(hotTicks, 3);
      syncPopupAvoidance();
      if (config.enabled) {
        const nextComposer = scanOrcaComposerBoxes();
        if (nextComposer !== currentComposerEl || identityHint) {
          if (nextComposer !== currentComposerEl) {
            adoptComposer(nextComposer);
            G.__orcaPrismHostBridge?.notifyComposerGeomDirty?.('composer-switch');
          }
          syncModelBadgeAndTelemetryStrip(currentComposerEl);
          if (vialPopoverEl?.getAttribute('data-open') === '1') renderVialPopoverData();
          if (teleMiniPopoverEl?.getAttribute('data-open') === '1') renderTeleMiniPopoverData();
        }
        effortBridge?.sync?.(currentComposerEl);
        opticsBridge?.sync?.(currentComposerEl, { deep: false });
      }
    }, isWindowIdle() ? 500 : 60);
  });
  popObserver.observe(doc.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['aria-expanded', 'data-state', 'data-streaming', 'aria-selected', 'aria-current'],
  });

  // 当前输入卡片：模型名、推理强度、上下文读数变化时立刻刷新底栏；尺寸变化时宠物当帧跟随
  const composerObserver = new MutationObserver((records) => {
    if (destroyed || !config.enabled) return;
    for (const rec of records) {
      const el = rec.target.nodeType === 1 ? rec.target : rec.target.parentElement;
      if (!el || el.closest(PRISM_OWNED_SEL) || el.closest('[contenteditable="true"], textarea') || isOwnOnlyChildList(rec)) continue;
      needFullSync = true;
      scheduleProtocolUiSync();
      return;
    }
  });
  const composerResizeObserver =
    typeof ResizeObserver === 'function' ? new ResizeObserver(() => scheduleFloatingLayout()) : null;

  function watchComposer() {
    composerObserver.disconnect();
    composerResizeObserver?.disconnect();
    if (!currentComposerEl) return;
    composerObserver.observe(currentComposerEl, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['aria-label', 'title'],
    });
    composerResizeObserver?.observe(currentComposerEl);
  }

  function adoptComposer(next) {
    currentComposerEl = next;
    rimController?.mountNewBoxes?.();
    watchComposer();
  }
  watchComposer();

  if (typeof G.api?.claudeAccounts?.onSelectedElsewhere === 'function') {
    try {
      const offClaudeSel = G.api.claudeAccounts.onSelectedElsewhere(() => {
        if (destroyed) return;
        const redraw = () => {
          if (destroyed || !config.enabled) return;
          syncModelBadgeAndTelemetryStrip(currentComposerEl);
          if (vialPopoverEl?.getAttribute('data-open') === '1') renderVialPopoverData();
        };
        redraw();
        hostBridge()?.refreshLocalClaudeAccountsSnapshot?.({ force: true, onUpdated: redraw });
      });
      if (typeof offClaudeSel === 'function') {
        cleanups.push(() => {
          try { offClaudeSel(); } catch {}
        });
      }
    } catch {}
  }

  let syncTimer = 0;
  let lastFullSyncAt = -Infinity;
  let lastSessionKey = '';
  let layoutStamp = [];
  let fiberStamp = [];
  let fiberSignature = '';
  const composerCards = doc.getElementsByClassName('native-chat-composer-card');

  const sameItems = (a, b) => {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
    return true;
  };

  /** 主题类名与底色、底栏是否还在、窗口尺寸、各输入卡片与对话面板位置：全部是值比较 */
  function readLayoutStamp() {
    const out = [
      getComputedStyle(html).getPropertyValue('--background'),
      currentComposerEl?.querySelector('.op-telemetry-strip') || null,
      html.className, html.getAttribute('style'), html.getAttribute('data-theme'), doc.body.className, window.innerWidth, window.innerHeight];
    const push = (el) => {
      const r = el.getBoundingClientRect();
      out.push(r.left, r.top, r.width, r.height);
    };
    for (let i = 0; i < composerCards.length; i += 1) push(composerCards[i]);
    const pane = currentComposerEl?.closest('.native-chat-appearance');
    if (pane) push(pane);
    return out;
  }

  function readFiberStamp() {
    const btn = lastLive?.modelBtn?.isConnected ? lastLive.modelBtn : null;
    const pane = currentComposerEl?.closest('.native-chat-appearance') || null;
    return hostBridge()?.collectFiberStamp?.(btn, pane, hostBridge()?.findUsageButton?.(doc)) || [];
  }

  /** React 重新渲染会换引用但数值常常没变，引用不同时再比一次真正用到的字段 */
  function readFiberSignature() {
    const st = lastLive?.modelBtn?.isConnected ? hostBridge()?.readOrcaFiberState?.(lastLive.modelBtn) : null;
    const pick = (opt) => [opt?.kind?.currentValue, (opt?.kind?.choices || []).map((c) => [c?.value, c?.label])];
    try {
      return JSON.stringify([
        st && [
          pick(st.modelOption), pick(st.effortOption), st.agent, st.contextUsage, st.isWorking, st.sessionId, st.tabId, st.roomId, st.botGroup,
          st.worktreePath, st.runtimeEnvironmentId, st.providerSessionId, st.conversationName, st.botName, st.popoverOpen,
        ],
        hostBridge()?.readOrcaClaudeAccountContext?.(doc, { isRemote: lastLive?.sessionContext ? Boolean(lastLive.sessionContext.isRemote) : null }),
      ]);
    } catch {
      return 'unreadable-' + performance.now();
    }
  }

  function inputsUnchanged() {
    if (currentComposerEl && !currentComposerEl.isConnected) return false;
    if (lastLive?.modelBtn && !lastLive.modelBtn.isConnected) return false;
    if (!sameItems(readLayoutStamp(), layoutStamp)) return false;
    const refs = readFiberStamp();
    if (sameItems(refs, fiberStamp)) return true;
    if (readFiberSignature() !== fiberSignature) return false;
    fiberStamp = refs;
    return true;
  }

  function runFullSync() {
    needFullSync = false;
    lastFullSyncAt = performance.now();
    const prevDark = themeInfo.dark;
    const prevWarm = themeInfo.warm;
    const nextInfo = detectOrcaThemeInfo();
    if (nextInfo.dark !== prevDark || nextInfo.warm !== prevWarm) {
      syncRootAttributes();
      if (config.enabled) {
        opticsBridge?.refresh?.();
        rimController?.rescanNow?.();
      }
    }
    if (!config.enabled) {
      layoutStamp = readLayoutStamp();
      return;
    }

    const nextComposer = scanOrcaComposerBoxes();
    if (nextComposer !== currentComposerEl) {
      adoptComposer(nextComposer);
      G.__orcaPrismHostBridge?.notifyComposerGeomDirty?.('composer-switch');
    }

    const liveData = collectLiveTelemetry(currentComposerEl);
    lastSessionKey = liveData.sessionKey || '';
    syncModelBadgeAndTelemetryStrip(currentComposerEl, liveData);
    periodicBridge?.sync?.();
    effortBridge?.sync?.(currentComposerEl);
    opticsBridge?.sync?.(currentComposerEl);
    positionMascotStage();
    syncPopupAvoidance();

    const running = updateAgentRunningAndTps(liveData);
    opticsBridge?.setAgentRunning?.(running);

    if (vialPopoverEl?.getAttribute('data-open') === '1') {
      renderVialPopoverData();
    }
    if (teleMiniPopoverEl?.getAttribute('data-open') === '1') {
      renderTeleMiniPopoverData();
    }

    // 随时间推进的状态（生成中、切换后的同步宽限、云端同步、首次加载、手动刷新、弹窗开着）继续按 650ms 完整同步；
    // 结束后多留两拍，保证收尾状态也刷新到界面
    if (
      running ||
      liveData.isWorking ||
      liveData.scopeInfo?.settling ||
      liveData.cloudSyncPending ||
      isQuotaSnapshotBooting() ||
      quotaRefreshState.refreshing ||
      hasOpenFloating() ||
      periodicBridge?.isOpen?.()
    ) {
      hotTicks = Math.max(hotTicks, 2);
    }

    // 下一拍本来就要完整同步时，不必为「有没有变化」留底
    if (hotTicks > 0) {
      layoutStamp = [];
      return;
    }

    layoutStamp = readLayoutStamp();
    fiberStamp = readFiberStamp();
    fiberSignature = readFiberSignature();
  }

  function runTick() {
    // 可能由定时器、等待排版的回调或窗口唤醒进入：先取消已排的下一拍，保证始终只有一条循环
    clearTimeout(syncTimer);
    syncTimer = 0;
    if (destroyed) return;
    syncIdleAttribute();
    try {
      if (hasPendingConfigPersist) flushPendingConfig();
      if (doc.hidden) return;
      // 单调时钟：系统校时回拨不会让兜底失效
      const now = performance.now();
      const fallbackMs = isWindowIdle() ? FULL_SYNC_IDLE_WINDOW_MS : FULL_SYNC_MS;
      if (hotTicks > 0) {
        hotTicks -= 1;
      } else if (!needFullSync && now - lastFullSyncAt < fallbackMs && inputsUnchanged()) {
        streamTracker?.touch?.(lastSessionKey);
        return;
      }
      runFullSync();
    } finally {
      scheduleTick();
    }
  }

  function scheduleTick() {
    if (syncTimer) clearTimeout(syncTimer);
    syncTimer = 0;
    // 隐藏或最小化时完全停表，恢复可见时由 onWindowWake 立即补一次；仅当设置还没落盘时继续重试
    if (destroyed || (doc.hidden && !hasPendingConfigPersist)) return;
    const idle = isWindowIdle();
    syncTimer = setTimeout(hotTicks > 0 && !idle ? () => afterPaint(runTick) : runTick, idle ? TICK_IDLE_WINDOW_MS : TICK_MS);
  }

  const onWindowWake = () => {
    if (destroyed || doc.hidden) return;
    needFullSync = true;
    runTick();
  };
  const onVisibilityChange = () => {
    if (doc.hidden) scheduleTick();
    else onWindowWake();
  };
  window.addEventListener('focus', onWindowWake);
  const onWindowBlur = () => {
    if (destroyed) return;
    syncIdleAttribute();
    scheduleTick();
  };
  window.addEventListener('blur', onWindowBlur);
  doc.addEventListener('visibilitychange', onVisibilityChange);
  // 换主题不等轮询
  const themeObserver = new MutationObserver(() => {
    if (destroyed || needFullSync) return;
    needFullSync = true;
    setTimeout(() => {
      if (!destroyed && needFullSync && !doc.hidden) onWindowWake();
    }, 30);
  });
  themeObserver.observe(html, { attributes: true, attributeFilter: ['class', 'data-theme'] });
  themeObserver.observe(doc.body, { attributes: true, attributeFilter: ['class', 'data-theme'] });
  syncIdleAttribute();
  scheduleTick();

  let floatingRaf = 0;
  // 每帧最多一次：先读完输入卡片、弹窗锚点与浮层矩形，再统一写样式
  const onResizeOrScroll = () => {
    floatingRaf = 0;
    if (destroyed || !config.enabled) return;
    const pass = () => {
      positionMascotStage();
      repositionOpenTelemetryPopovers();
      effortBridge?.repositionPopover?.();
      syncPopupAvoidance();
    };
    const geo = popoverGeometry();
    // 位置真的变了才再校一帧，让避让判断用上写入后的新位置
    if (geo?.batchWrites) {
      if (geo.batchWrites(pass)) scheduleFloatingLayout();
    } else pass();
  };
  function scheduleFloatingLayout() {
    if (!floatingRaf && !destroyed) floatingRaf = requestAnimationFrame(onResizeOrScroll);
  }
  const hasOpenFloating = () =>
    anyPopupOpen ||
    vialPopoverEl?.getAttribute('data-open') === '1' ||
    teleMiniPopoverEl?.getAttribute('data-open') === '1' ||
    Boolean(effortBridge?.isOpen?.());
  // capture 监听会收到页面里每个滚动容器的事件；只有带动输入卡片的滚动、或有浮层开着时才需要重算
  const onAnyScroll = (ev) => {
    if (destroyed || floatingRaf) return;
    const t = ev.target;
    if (t && t.nodeType === 1 && !hasOpenFloating() && !(currentComposerEl && t.contains(currentComposerEl))) return;
    scheduleFloatingLayout();
  };
  syncReady = true;
  window.addEventListener('resize', scheduleFloatingLayout, { passive: true });
  doc.addEventListener('scroll', onAnyScroll, { passive: true, capture: true });

  cleanups.push(destroyHorizon);
  cleanups.push(() => {
    if (popObsTimer) {
      clearTimeout(popObsTimer);
      popObsTimer = 0;
    }
    popObserver.disconnect();
    composerObserver.disconnect();
    composerResizeObserver?.disconnect();
    themeObserver.disconnect();
    clearTimeout(syncTimer);
    window.removeEventListener('focus', onWindowWake);
    window.removeEventListener('blur', onWindowBlur);
    doc.removeEventListener('visibilitychange', onVisibilityChange);
    lastLive = null;
    if (floatingRaf) cancelAnimationFrame(floatingRaf);
    window.removeEventListener('resize', scheduleFloatingLayout);
    doc.removeEventListener('scroll', onAnyScroll, { capture: true });
  });

  // --------------------------------------------------------------------------
  // 12. 暴露给守护进程的热更新、遥测推送、调试断言与无损卸载钩子
  // --------------------------------------------------------------------------
  G.__orcaPrismVersion = VERSION;

  G.__orcaPrismPushTelemetry = (tel) => {
    if (destroyed || !tel || typeof tel !== 'object') return;
    mergeTelemetryPayload(tel);
    if (doc.hidden) {
      needFullSync = true;
      return;
    }
    syncModelBadgeAndTelemetryStrip(currentComposerEl);
    if (vialPopoverEl?.getAttribute('data-open') === '1') renderVialPopoverData();
    if (teleMiniPopoverEl?.getAttribute('data-open') === '1') renderTeleMiniPopoverData();
  };

  G.__orcaPrismQuotaRefreshState = (state) => {
    if (destroyed || !state || typeof state !== 'object') return;
    const refreshing = Boolean(state.refreshing);
    quotaRefreshState.refreshing = refreshing;
    if (!refreshing) {
      clearTimeout(quotaRefreshGuardTimer);
      quotaRefreshGuardTimer = 0;
      if (state.ok === false) {
        quotaRefreshState.error = String(state.error || later('刷新失败，已保留上次快照'));
      } else {
        quotaRefreshState.error = '';
        quotaRefreshState.lastOkAt = Number(state.refreshedAt) || Date.now();
        vialInstance?.agitate?.(0.75);
      }
    } else {
      quotaRefreshState.error = '';
    }
    syncModelBadgeAndTelemetryStrip(currentComposerEl);
    if (vialPopoverEl?.getAttribute('data-open') === '1') renderVialPopoverData();
  };

  G.__orcaPrismConnectivityState = (state) => {
    if (destroyed || !state || typeof state !== 'object') return;
    if (state.checking) {
      connectivityState.checking = true;
      if (connectivityState.checkedAt === 0) {
        connectivityState.status = 'checking';
        connectivityState.label = later('检测中');
      }
    } else {
      clearTimeout(connectivityGuardTimer);
      connectivityGuardTimer = 0;
      connectivityState.checking = false;
      connectivityState.status = ['online', 'degraded', 'offline'].includes(state.status) ? state.status : 'offline';
      connectivityState.label =
        state.label ||
        (connectivityState.status === 'online' ? later('已连接') : connectivityState.status === 'degraded' ? later('波动中') : later('已断连'));
      connectivityState.checkedAt = Number(state.checkedAt) || Date.now();
      connectivityState.tooltip = String(state.tooltip || '');
      connectivityState.cloud = state.cloud || null;
      connectivityState.external = state.external || null;
      connectivityState.daemonOnline = state.daemonOnline !== false;
    }
    if (vialPopoverEl?.getAttribute('data-open') === '1') renderConnectivityChip();
  };

  G.__orcaPrismUpdateConfig = (nextCfg, options = {}) => {
    if (destroyed || !nextCfg || typeof nextCfg !== 'object') return;
    const prevMascot = config.mascot;
    const prevEnabled = config.enabled;
    const prevMotionLevel = config.motionLevel;
    const prevHabitatMode = config.habitatMode;
    config = { ...DEFAULT_CONFIG, ...config, ...nextCfg };
    const needMascotRebuild =
      config.mascot !== prevMascot ||
      config.enabled !== prevEnabled ||
      config.motionLevel !== prevMotionLevel;
    const shouldPersist = options?.persist !== false;
    applyAllChanges({
      rebuildMascot: needMascotRebuild,
      persist: shouldPersist,
    });
    if (config.enabled && !needMascotRebuild && config.habitatMode !== prevHabitatMode && mascotStage?.setHabitatPreview) {
      mascotStage.setHabitatPreview(config.habitatMode || 'auto');
    }
  };

  G.__orcaPrismDebug = {
    getHorizon: () => ({ on: horizonOn(), live: horizon?.size || 0, error: horizonError }),
    breakHorizon: () => horizon?.breakForTest(),
    getState: () => {
      const live = collectLiveTelemetry(currentComposerEl);
      return {
        version: VERSION,
        config: { ...config },
        surface: { ...effectiveSurface },
        telemetry: telemetryPayload,
        sessionKv: live.sessionKv,
        sessionContext: live.sessionContext,
        compactAdvice: live.compactAdvice,
        cacheHitDisplay: {
          label: live.cacheHitLabel,
          text: live.cacheHitText,
          source: live.cacheHitSource,
          barPct: live.cacheHitPct,
        },
        vial: {
          open: vialPopoverEl?.getAttribute('data-open') === '1',
          activeTab: vialActiveTab,
          activePoolId: live.activePoolId,
          activePoolExists: Boolean(live.activePoolExists),
          userPinnedTab: Boolean(vialUserPinnedTab),
          poolOrder: getOrderedPoolIds(),
          ccProResolved: (() => {
            const cc = getPoolData('cc-pro', live.ccProContext);
            return cc
              ? {
                  available: Boolean(cc.available),
                  source: cc.ccProSource || null,
                  scope: cc.ccProScope || null,
                  status: cc.ccProStatus || null,
                  profileId: cc.ccProProfileId || null,
                  email: cc.ccProAccountEmail || null,
                  region: cc.ccProAccountRegion || null,
                  systemDefault: Boolean(cc.ccProSystemDefault),
                }
              : null;
          })(),
        },
        conversation: {
          conversationKey: live.conversationKey || '',
          scope: live.scopeInfo
            ? {
                generation: live.scopeInfo.generation,
                settling: Boolean(live.scopeInfo.settling),
                suppressCarryover: Boolean(live.scopeInfo.suppressCarryover),
              }
            : null,
          lastSwitch: lastConversationInfo ? { ...lastConversationInfo } : null,
          phase: live.phase ? { phase: live.phase.phase, label: live.phase.label } : null,
          contextSource: live.contextSource || 'none',
          sessionExtension: live.sessionExt ? { ...live.sessionExt } : null,
        },
        views: live.views
          ? {
              quota: { ...live.views.quota },
              speed: { chip: { ...(live.views.speed?.chip || {}) }, badge: live.views.speed?.badge || '', cloudNote: live.views.speed?.cloudNote || '' },
              cache: {
                matched: Boolean(live.views.cache?.matched),
                phase: live.views.cache?.phase || '',
                chip: { ...(live.views.cache?.chip || {}) },
                vialKey: live.views.cache?.vialKey || '',
                vialValue: live.views.cache?.vialValue || '',
              },
              ctx: { ...live.views.ctx },
            }
          : null,
        telemetryPop: {
          activeChip: activeTelemetryChip,
          miniOpen: teleMiniPopoverEl?.getAttribute('data-open') === '1',
          miniKind: teleMiniPopoverEl?.getAttribute('data-kind') || null,
        },
        quotaRefresh: {
          ...quotaRefreshState,
          hasBinding: typeof G.__orcaPrismRefreshQuota === 'function',
          quotaFetchedAt: telemetryPayload.quotaFetchedAt || null,
        },
        connectivity: {
          ...resolveDisplayedConnectivity(),
          hasBinding: typeof G.__orcaPrismCheckConnectivity === 'function',
          pollActive: Boolean(connectivityPollTimer),
        },
        streamTelemetry: {
          activeSessionKey: live.sessionKey,
          providerSessionId: live.sessionContext?.providerSessionId || '',
          conversationName: live.sessionContext?.tabTitle || '',
          protocolActive: Boolean(activeSessionSub.active),
          protocolSubKey: activeSessionSub.key || '',
          protocolStatusSubs: statusSubEntries.size,
          protocolEventCount,
          planBMounted: Boolean(planBObserver),
          userSubmitBound,
          tps: live.tps,
          ttftSec: live.ttftSec,
          ttftRawSec: live.ttftRawSec,
          ttftVisibleSec: live.ttftVisibleSec,
          speedSource: live.speedSource,
          speedSourceLabel: live.speedSourceLabel,
          speedState: live.speedState || 'idle',
          cloudAvgTps: live.cloudAvgTps ?? null,
          cloudAvgTtftSec: live.cloudAvgTtftSec ?? null,
          quality: live.streamQuality,
          metrics: streamTracker?.getSessionMetrics?.(live.sessionKey) || null,
        },
        periodic: periodicBridge?.getStatus?.() || null,
        effort: effortBridge?.getDebugState?.() || null,
        optics: opticsBridge?.getDebugState?.() || null,
        popupOpen: html.getAttribute('data-orca-prism-popup-open') === '1',
        sidebarRimCount: doc.querySelectorAll('aside [data-ag-cs-prism-box="1"], nav [data-ag-cs-prism-box="1"], .worktree-sidebar-scrollbar [data-ag-cs-prism-box="1"]').length,
        composerRimCount: doc.querySelectorAll('[data-orca-prism-composer="1"][data-ag-cs-prism-box="1"]').length,
      };
    },
    openVial: () => openVialPopover(resolveLiveAnchor(null, 'ctx'), 'ctx'),
    closeVial: () => closeAllTelemetryPopovers(),
    setVialTab: (tab) => {
      vialUserPinnedTab = true;
      setVialActiveTab(tab);
    },
    openPeriodic: (mode) => {
      if (mode && mode !== config.periodicPickerMode) {
        config.periodicPickerMode = mode;
        applyAllChanges({ periodicReopen: true });
        return true;
      }
      return periodicBridge?.open?.() || false;
    },
    closePeriodic: () => periodicBridge?.close?.(true),
    openEffort: () => effortBridge?.openPopover?.() || false,
    closeEffort: () => effortBridge?.closePopover?.(),
    openPanel: () => {
      ctrlPanelEl?.setAttribute('data-open', '1');
      syncPopupAvoidance();
    },
    closePanel: () => {
      ctrlPanelEl?.setAttribute('data-open', '0');
      syncPopupAvoidance();
    },
    triggerRippleBurst: (nx, ny) => opticsBridge?.triggerRippleBurst?.(nx, ny) || false,
    injectRippleAt: (x, y) => opticsBridge?.injectRippleAt?.(x, y) || false,
    probeRipplePixels: () => opticsBridge?.probeMatrixRipplePixels?.() || null,
    setCompactTestOverride: (next) => {
      compactTestOverride = next && typeof next === 'object' ? { ...next } : null;
      syncModelBadgeAndTelemetryStrip(currentComposerEl);
      if (vialPopoverEl?.getAttribute('data-open') === '1') renderVialPopoverData();
      return Boolean(compactTestOverride);
    },
    snoozeCompact: () => {
      const live = collectLiveTelemetry(currentComposerEl);
      const res = compactSnoozeStore?.snooze?.(live.sessionKey, live.compactAdvice?.usedTokens || 0, live.compactAdvice?.thresholds) || null;
      syncModelBadgeAndTelemetryStrip(currentComposerEl);
      if (vialPopoverEl?.getAttribute('data-open') === '1') renderVialPopoverData();
      return res;
    },
    resetCompactSnooze: () => {
      compactSnoozeStore?.clearAll?.();
      syncModelBadgeAndTelemetryStrip(currentComposerEl);
      if (vialPopoverEl?.getAttribute('data-open') === '1') renderVialPopoverData();
    },
    triggerCompactFill: () => fillOrCopyCompactCommand(currentComposerEl),
    setConnectivityTestOverride: (next) => {
      connectivityTestOverride = next && typeof next === 'object' ? { ...next } : null;
      if (vialPopoverEl?.getAttribute('data-open') === '1') renderConnectivityChip();
      return Boolean(connectivityTestOverride);
    },
    ingestTestProtocolEvent: (sessionId, event, nowMs) => {
      const targetId = sessionId || collectLiveTelemetry(currentComposerEl).sessionKey;
      const res = streamTracker?.ingestProtocolEvent?.(targetId, event, nowMs ?? Date.now()) || null;
      syncModelBadgeAndTelemetryStrip(currentComposerEl);
      if (vialPopoverEl?.getAttribute('data-open') === '1') renderVialPopoverData();
      if (teleMiniPopoverEl?.getAttribute('data-open') === '1') renderTeleMiniPopoverData();
      return res;
    },
    resetTestStreamSession: (sessionId) => {
      const targetId = sessionId || collectLiveTelemetry(currentComposerEl).sessionKey;
      if (typeof streamTracker?.resetMetrics === 'function') streamTracker.resetMetrics(targetId);
      else streamTracker?.resetSession?.(targetId);
      syncModelBadgeAndTelemetryStrip(currentComposerEl);
      if (vialPopoverEl?.getAttribute('data-open') === '1') renderVialPopoverData();
      if (teleMiniPopoverEl?.getAttribute('data-open') === '1') renderTeleMiniPopoverData();
    },
  };

  G.__orcaPrismTeardown = () => {
    if (destroyed) return;
    destroyed = true;
    clearTimeout(compactToastTimer);
    clearTimeout(quotaRefreshGuardTimer);
    quotaRefreshGuardTimer = 0;
    quotaRefreshState.refreshing = false;
    quotaRefreshState.error = '';
    stopConnectivityPolling();
    connectivityTestOverride = null;
    connectivityState.checking = false;
    connectivityState.checkedAt = 0;
    compactTestOverride = null;
    compactSnoozeStore?.clearAll?.();
    while (cleanups.length) {
      const fn = cleanups.pop();
      try {
        fn();
      } catch {}
    }
    for (const el of doc.querySelectorAll('.op-model-badge-wrap, .op-telemetry-strip, #' + VIAL_POPOVER_ID + ', #' + TELE_MINI_POPOVER_ID + ', #' + MASCOT_STAGE_ID + ', #orca-prism-effort-popover, #orca-prism-aura-layer, #orca-prism-top-sheen, #orca-prism-matrix-ripple-layer')) el.remove();
    for (const el of doc.querySelectorAll('[data-op-vial-bound]')) el.removeAttribute('data-op-vial-bound');
    for (const el of doc.querySelectorAll('[data-ag-cs-prism-box="1"], [data-orca-prism-composer="1"]')) {
      el.removeAttribute('data-ag-cs-prism-box');
      el.removeAttribute('data-orca-prism-composer');
    }
    for (const el of doc.querySelectorAll('[data-orca-prism-ripple-host], [data-orca-prism-native-effort-host]')) {
      el.removeAttribute('data-orca-prism-ripple-host');
      el.removeAttribute('data-orca-prism-native-effort-host');
    }
    for (const attr of [
      'data-orca-prism',
      'data-orca-prism-glass',
      'data-orca-prism-look',
      'data-orca-prism-surface',
      'data-orca-prism-popup-open',
      'data-orca-prism-idle',
      'data-ag-cs-style',
      'data-ag-cs-theme',
      'data-ag-cs-palette',
      'data-ag-cs-light-preset',
      'data-ag-cs-accent',
      'data-ag-cs-corners',
      'data-ag-cs-motion',
      'data-ag-cs-ambient',
      'data-ag-cs-lang',
      'data-ag-cs-win-blur',
      'data-ag-cs-conv-ripple',
    ]) {
      html.removeAttribute(attr);
    }
    html.style.removeProperty('--op-ambient-mul');
    delete G.__orcaPrismVersion;
    delete G.__orcaPrismPushTelemetry;
    delete G.__orcaPrismQuotaRefreshState;
    delete G.__orcaPrismConnectivityState;
    delete G.__orcaPrismConfigAck;
    delete G.__orcaPrismUpdateConfig;
    delete G.__orcaPrismDebug;
    delete G.__orcaPrismTeardown;
    try {
      delete G.__agPrismTelemetry;
    } catch {}
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
