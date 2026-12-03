// ============================================================================
// Orca Obsidian Prism v2.0 — 渲染进程主协调运行时
// 统一编排：
//   - 2D 扁平 & 3D WebGL2 机械键盘元素周期表模型选择器（vendor/periodic-picker/*）
//   - 星空 22 粒子推理强度滑块 + WebGL2 切面水晶条（自适应强制第一位）
//   - 对话区 WebGL2 地平线光晕、矩阵波纹、丝绒流式羽化、思考光学分隔线与品牌晶石徽标
//   - 全套 6 主题 × 4 强调色光学表面材质
//   - 三池严格隔离（Gemini / Claude / Codex）实体物理液体试管与紧凑遥测条
//   - 严守 3 条体验铁律：Prism 一键总开关零残留 / 弹窗零遮挡 / 流光严格仅限聊天输入框
// ============================================================================
(function (G) {
  'use strict';

  const VERSION = '2.0.0';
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

  let config = {
    ...DEFAULT_CONFIG,
    ...(G.__orcaPrismInitialConfig && typeof G.__orcaPrismInitialConfig === 'object'
      ? G.__orcaPrismInitialConfig
      : {}),
  };

  let telemetryPayload = {
    version: 2,
    updatedAt: Date.now(),
    quotaFetchedAt: null,
    source: 'local-only',
    stale: false,
    pools: {
      gemini: { id: 'gemini', label: 'Gemini', provider: 'AGY · Gemini', available: false, h5: null, weekly: null },
      claude: { id: 'claude', label: 'Claude', provider: 'AGY · Claude & GPT', available: false, h5: null, weekly: null },
      codex: { id: 'codex', label: 'Codex', provider: 'Codex / ChatGPT', available: false, h5: null, weekly: null },
    },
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
      telemetryPayload = {
        ...telemetryPayload,
        ...raw,
        pools: {
          gemini: raw.pools.gemini || telemetryPayload.pools.gemini,
          claude: raw.pools.claude || telemetryPayload.pools.claude,
          codex: raw.pools.codex || telemetryPayload.pools.codex,
        },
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
  }

  mergeTelemetryPayload(G.__orcaPrismInitialTelemetry || G.__orcaPrismLocalTelemetry);

  // 方案 A（只读协议流旁路）+ 方案 B（DOM MutationObserver 兜底）按 sessionId 彻底隔离的流式遥测引擎
  const streamLib = G.__orcaPrismStreamTelemetry || null;
  const streamTracker = streamLib?.createSessionStreamTracker?.({ pauseGapMs: 1500, maxSessions: 32 }) || null;
  const statusSubEntries = new Map();
  const runtimeEnvNameMap = new Map();
  let runtimeEnvListLoading = false;
  let statusSubGen = 0;
  const activeSessionSub = {
    key: '',
    sessionId: '',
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
  let planBDirtyThinkingOrTool = false;
  let activeSessionKeyForPlanB = '';
  let userSubmitBound = false;

  const hostBridge = () => G.__orcaPrismHostBridge;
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
    label: '检测中',
    checking: false,
    checkedAt: 0,
    tooltip: '正在检测双链路连接状态…（点击立即重测）',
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

  function detectOrcaThemeInfo() {
    let dark = true;
    let warm = false;
    try {
      const cls = `${html.className || ''} ${doc.body?.className || ''}`;
      const cs = getComputedStyle(html);
      const bgVal = cs.getPropertyValue('--background').trim() || getComputedStyle(doc.body).backgroundColor;
      const probe = doc.createElement('span');
      probe.style.color = bgVal || '#0e0e11';
      probe.style.display = 'none';
      doc.body.appendChild(probe);
      const rgb = parseRgb(getComputedStyle(probe).color);
      probe.remove();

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
      html.setAttribute('data-ag-cs-lang', 'zh-CN');
      html.setAttribute('data-orca-prism-glass', config.glassSurface ? '1' : '0');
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
        'data-orca-prism-surface',
        'data-orca-prism-popup-open',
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

  function mountStyleSheet() {
    let st = doc.getElementById(STYLE_ID);
    if (!st) {
      st = doc.createElement('style');
      st.id = STYLE_ID;
      st.setAttribute('data-orca-prism-owned', '1');
      (doc.head || html).appendChild(st);
    }
    st.textContent = String(G.__orcaPrismCssText || '');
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
      return null;
    }
    const marked = new Set();
    let primaryComposer = null;
    let bestScore = -1;

    // 优先匹配 Orca 官方聊天 Composer 卡片类名（100% 精准排除左侧栏与右侧评论框）
    const nativeCards = doc.querySelectorAll('.native-chat-composer-card');
    for (const card of nativeCards) {
      if (isInsideExcludedZone(card) || !isElVisible(card)) continue;
      const r = card.getBoundingClientRect();
      if (r.width < 260 || r.height < 52 || r.left < 220) continue;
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

    const rimEnabled = Boolean(config.enabled) && Boolean(config.prismRim);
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

    const modelSearch = doc.querySelector('input[placeholder*="搜索模型" i], input[placeholder*="Search model" i]');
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
    if (!config.enabled) return false;
    const mascotRect = getMascotAvoidanceRect();
    if (!mascotRect) return false;
    const popupRects = collectOpenPopupRects();
    for (let i = 0; i < popupRects.length; i += 1) {
      if (rectsOverlap(popupRects[i], mascotRect)) return true;
    }
    return false;
  }

  function syncPopupAvoidance() {
    const overlapped = hasOverlappingPopupOrMenu();
    if (overlapped) {
      if (html.getAttribute('data-orca-prism-popup-open') !== '1') {
        html.setAttribute('data-orca-prism-popup-open', '1');
      }
    } else if (html.hasAttribute('data-orca-prism-popup-open')) {
      html.removeAttribute('data-orca-prism-popup-open');
    }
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
   * 严格按当前模型名与 Orca Fiber agent 归类所属配额池，绝不串池
   */
  function resolveActivePoolId(modelLabel, agentName) {
    const m = String(modelLabel || '').toLowerCase();
    if (/\b(claude|opus|sonnet|haiku)\b/.test(m)) return 'claude';
    if (/\b(codex|gpt|openai|o[134])\b/.test(m)) return 'codex';
    if (/\b(gemini|neon|carbon|hydrogen|argon|flash|orchestrator)\b|编排/.test(m)) return 'gemini';
    const a = String(agentName || '').toLowerCase();
    if (a.includes('codex')) return 'codex';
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

  function getPoolData(poolId) {
    const key = poolId === 'claude' || poolId === 'codex' ? poolId : 'gemini';
    return (
      telemetryPayload.pools?.[key] || {
        id: key,
        label: key === 'claude' ? 'Claude' : key === 'codex' ? 'Codex' : 'Gemini',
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
  function collectLiveTelemetry(composerEl) {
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

    const activePoolId = resolveActivePoolId(modelRaw || modelName, fiberState?.agent);
    const activePool = getPoolData(activePoolId);

    // 2) 当前上下文窗口（优先读可见会话的 Fiber contextUsage，其次读可见上下文按钮 aria）
    let usedTokens = 0;
    let maxTokens = 512_000;
    let usedPct = 0;
    let hasContextData = false;

    const ctxBtn =
      [...(scope.querySelectorAll?.('button[aria-label^="上下文 "], button[aria-label^="Context "]') || [])].find(isElVisible) ||
      [...doc.querySelectorAll('button[aria-label^="上下文 "], button[aria-label^="Context "]')].find(isElVisible) ||
      null;

    if (fiberState?.contextUsage && typeof fiberState.contextUsage.windowTokens === 'number' && fiberState.contextUsage.windowTokens > 0) {
      usedTokens = Math.max(0, Math.round(Number(fiberState.contextUsage.usedTokens) || 0));
      maxTokens = Math.max(1000, Math.round(fiberState.contextUsage.windowTokens));
      usedPct =
        typeof fiberState.contextUsage.percentage === 'number'
          ? Math.max(0, Math.min(100, Math.round(fiberState.contextUsage.percentage)))
          : Math.max(0, Math.min(100, Math.round((usedTokens / maxTokens) * 100)));
      hasContextData = true;
    } else if (ctxBtn) {
      const aria = ctxBtn.getAttribute('aria-label') || '';
      const mTok = /([\d.]+\s*[kKmM]?)\s*\/\s*([\d.]+\s*[kKmM]?)/.exec(aria);
      const mPct = /已用\s*(\d+(?:\.\d+)?)%/.exec(aria) || /(\d+(?:\.\d+)?)%/.exec(aria);
      if (mTok) {
        usedTokens = parseTokenAmount(mTok[1]);
        maxTokens = Math.max(1000, parseTokenAmount(mTok[2]));
        hasContextData = true;
      }
      if (mPct) {
        usedPct = Math.max(0, Math.min(100, Math.round(Number(mPct[1]))));
        hasContextData = true;
      } else if (usedTokens > 0 && maxTokens > 0) {
        usedPct = Math.max(0, Math.min(100, Math.round((usedTokens / maxTokens) * 100)));
      }
    }

    // 3) 绑定当前可见会话的方案 A 只读协议旁路与按 sessionId 隔离的流式遥测
    const usage = telemetryPayload.usage || {};
    const liveSessionId = String(fiberState?.sessionId || '');
    const liveEnvId = fiberState?.runtimeEnvironmentId ? String(fiberState.runtimeEnvironmentId) : '';
    const sessionKey =
      liveSessionId ||
      String(fiberState?.tabId || '') ||
      `${fiberState?.worktreePath || 'local'}|${modelRaw || modelName || 'default'}`;

    if (config.enabled && !destroyed) {
      syncActiveProtocolSubscription(liveSessionId, liveEnvId);
    }

    const streamMeta = streamTracker?.getSessionMetrics?.(sessionKey) || null;
    const sessionContext = buildVisibleSessionContext(composerEl, fiberState, modelRaw, usedTokens, hasContextData, streamMeta);
    const kvLib = G.__orcaPrismSessionKv;
    const catalog = telemetryPayload.sessionCatalog || {
      local: [],
      cloud: Array.isArray(telemetryPayload.cloudSessions) ? telemetryPayload.cloudSessions : [],
      global7dCacheHitPct: Number.isFinite(telemetryPayload.global7dCacheHitPct) ? telemetryPayload.global7dCacheHitPct : null,
    };
    const sessionKv = kvLib?.resolveSessionKv
      ? kvLib.resolveSessionKv(sessionContext, catalog)
      : { matched: false, isBlank: !sessionContext.hasMessages, cacheHitPct: null, lastHitPct: null, source: 'none' };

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
      : { label: '缓存命中', valueText: '—', barPct: null, source: 'none' };

    const cacheHitPct = typeof kvDisplay.barPct === 'number' ? kvDisplay.barPct : null;

    // 仅从当前 sessionKey 专属桶读取实测 TTFT 与纯吐字 TPS，跨会话零串台
    const liveTps = typeof streamMeta?.tps === 'number' && streamMeta.tps > 0 ? streamMeta.tps : null;
    const liveTtftRaw = typeof streamMeta?.ttftRawSec === 'number' && streamMeta.ttftRawSec > 0 ? streamMeta.ttftRawSec : null;
    const liveTtftVisible = typeof streamMeta?.ttftVisibleSec === 'number' && streamMeta.ttftVisibleSec > 0 ? streamMeta.ttftVisibleSec : null;
    const liveTtft = liveTtftVisible ?? liveTtftRaw;
    const hasLiveSpeed = Boolean(liveTps !== null || liveTtft !== null);
    const cloudAvgTps = typeof usage.avgTps === 'number' && usage.avgTps > 0 ? usage.avgTps : null;
    const cloudAvgTtft = typeof usage.avgTtftSec === 'number' && usage.avgTtftSec > 0 ? usage.avgTtftSec : null;
    const effectiveTps = liveTps ?? cloudAvgTps;
    const effectiveTtft = liveTtft ?? cloudAvgTtft;
    const speedSourceLabel = streamLib?.formatStreamSourceLabel
      ? streamLib.formatStreamSourceLabel(hasLiveSpeed ? streamMeta : null, Boolean(!hasLiveSpeed && (cloudAvgTps || cloudAvgTtft)))
      : hasLiveSpeed
      ? '实时观测 (估算)'
      : cloudAvgTps || cloudAvgTtft
      ? '云端均值'
      : '待机';

    // 4) Compact 压缩顾问评估（按真实自动压缩红线、运行态静默、热缓存 >=90% 保护、按 sessionId 独立暂缓）
    const snoozeState = compactSnoozeStore?.get?.(sessionKey) || null;
    const advisor = G.__orcaPrismCompactAdvisor;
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
        : Boolean(streamMeta?.active || fiberState?.isWorking);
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
          agent: fiberState?.agent || '',
          hasContextData: effectiveHasCtx,
          isWorking: effectiveWorking,
          cacheHitPct: effectiveCachePct,
          snoozeUntilTokens: snoozeState?.untilTokens || 0,
          snoozeOffsetTokens: snoozeState?.offsetTokens || 0,
        })
      : { enabled: false, showBanner: false, pillTone: 'normal', refTone: 'ok', refLabel: '', refValue: '', pillTooltip: '' };

    // 同步暴露标准上下文遥测对象给上游 2D/3D 元素周期表 MOD-02 OLED 副屏读取
    G.__agPrismTelemetry = hasContextData
      ? {
          enabled: Boolean(config.enabled) && Boolean(config.telemetryBar),
          usedTokens,
          maxTokens,
          kvCacheRate: typeof cacheHitPct === 'number' ? cacheHitPct : undefined,
          tps: typeof effectiveTps === 'number' ? effectiveTps : undefined,
        }
      : { enabled: false };

    return {
      modelName,
      modelRaw,
      agent: fiberState?.agent || '',
      isWorking: Boolean(fiberState?.isWorking || streamMeta?.active),
      activePoolId,
      activePool,
      badge: resolvePeriodicBadge(modelRaw || modelName),
      usedTokens,
      maxTokens,
      usedPct,
      hasContextData,
      cacheHitPct,
      cacheHitLabel: kvDisplay.label,
      cacheHitText: kvDisplay.valueText,
      cacheHitSource: kvDisplay.source,
      sessionKv,
      sessionContext,
      sessionKey,
      compactAdvice,
      tps: effectiveTps,
      tpsIsLive: Boolean(liveTps),
      ttftSec: effectiveTtft,
      ttftRawSec: liveTtftRaw,
      ttftVisibleSec: liveTtftVisible,
      speedSource: hasLiveSpeed ? streamMeta?.source || 'dom-observer' : cloudAvgTps || cloudAvgTtft ? 'cloud-avg' : 'idle',
      speedSourceLabel,
      streamQuality: streamMeta?.quality || 'idle',
      streaming: Boolean(streamMeta?.active || fiberState?.isWorking),
      stale: Boolean(telemetryPayload.stale),
      quotaFetchedAt: telemetryPayload.quotaFetchedAt || null,
      source: telemetryPayload.source || 'local-only',
      modelBtn,
      ctxBtn,
    };
  }

  // --------------------------------------------------------------------------
  // 5. 底栏无框微遥测流（4 项独立可点按钮）与模型静态徽章
  // --------------------------------------------------------------------------
  function clearModelBadgeAndTelemetryStrip() {
    for (const el of doc.querySelectorAll('.op-model-badge-wrap, .op-telemetry-strip, #' + VIAL_POPOVER_ID + ', #' + TELE_MINI_POPOVER_ID + ', #' + MASCOT_STAGE_ID + ', #orca-prism-effort-popover, #orca-prism-aura-layer, #orca-prism-top-sheen, #orca-prism-matrix-ripple-layer')) el.remove();
  }

  /**
   * 1:1 对齐上游 inline-fallback.js:518：在 5h 与周窗口中自动展示更紧（剩余百分比更低）的窗口
   */
  function formatTightestQuotaChip(pool) {
    const h5Pct = pool?.available && typeof pool.h5?.remainingPct === 'number' ? pool.h5.remainingPct : null;
    const weekPct = pool?.available && typeof pool.weekly?.remainingPct === 'number' ? pool.weekly.remainingPct : null;
    if (h5Pct !== null && weekPct !== null) {
      return weekPct < h5Pct ? `周 ${Math.round(weekPct)}%` : `5h ${Math.round(h5Pct)}%`;
    }
    if (h5Pct !== null) return `5h ${Math.round(h5Pct)}%`;
    if (weekPct !== null) return `周 ${Math.round(weekPct)}%`;
    return '配额 —';
  }

  function formatCacheSourceLabel(sessionKv, cacheHitSource) {
    if (G.__orcaPrismSessionKv?.formatCacheSourceLabel) {
      return G.__orcaPrismSessionKv.formatCacheSourceLabel(sessionKv, cacheHitSource);
    }
    const src = sessionKv?.source || cacheHitSource || 'none';
    const turns = Number(sessionKv?.turns) || 0;
    const suffix = turns > 0 ? ` · ${turns} 轮` : '';
    if (src === 'protocol-live') return `协议直采${suffix}`;
    if (src === 'local-agy') {
      const userTurns = Number(sessionKv?.userTurns) || 0;
      const modelSteps = Number(sessionKv?.modelSteps) || turns;
      if (userTurns > 0) {
        return modelSteps > userTurns ? `本机 AGY · ${userTurns} 轮 (${modelSteps} 步)` : `本机 AGY · ${userTurns} 轮`;
      }
      return `本机 AGY${suffix}`;
    }
    if (src === 'local-codex') return `本机 Codex${suffix}`;
    if (src === 'local-claude') return `本机 Claude${suffix}`;
    if (src === 'cloud-session') return `云端会话${suffix}`;
    if (src === 'fiber' || src === 'fiber-direct') return '实时会话统计';
    if (src === 'blank') return '空白会话';
    if (src === 'unmatched') return '未匹配到当前会话';
    if (src === 'global-7d' || src === 'global-7d-fallback') return '全局7日';
    return '暂无数据';
  }

  function syncModelBadgeAndTelemetryStrip(composerEl) {
    if (!config.enabled) {
      clearModelBadgeAndTelemetryStrip();
      closeAllTelemetryPopovers();
      return;
    }
    if (!composerEl) return;
    const data = collectLiveTelemetry(composerEl);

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
      strip.setAttribute('aria-label', '实时遥测与配额');
      strip.setAttribute('data-orca-prism-ignore', '1');
      strip.setAttribute('data-testid', 'composer-telemetry-stream');
      anchorRow.insertBefore(strip, modelControlWrap);
      bindTelemetryStripDelegation(strip);
    }

    if (data.ctxBtn && !data.ctxBtn.getAttribute('data-op-vial-bound')) {
      data.ctxBtn.setAttribute('data-op-vial-bound', '1');
      data.ctxBtn.setAttribute('aria-expanded', 'false');
      bindNativeContextVialTrigger(data.ctxBtn);
    }

    if (strip) {
      const pool = data.activePool;
      const quotaText = formatTightestQuotaChip(pool);

      const speedHtml =
        typeof data.tps === 'number' && data.tps > 0
          ? `<span class="op-tel-num">${data.tps.toFixed(1)}</span> <span class="op-tele-dim">tok/s</span>`
          : `<span class="op-tele-dim">待机</span>`;

      const cacheHtml =
        typeof data.cacheHitPct === 'number'
          ? `<span class="op-tele-dim">缓存</span> <span class="op-tel-num">${data.cacheHitPct.toFixed(1)}%</span>`
          : `<span class="op-tele-dim">缓存 —</span>`;

      // 16×16 SVG 环形上下文进度条（圆弧半径 5.5，周长 34.56）
      const ringPct = Math.max(0, Math.min(100, Math.round(data.usedPct || 0)));
      const circumference = 2 * Math.PI * 5.5;
      const dashOffset = (circumference * (1 - ringPct / 100)).toFixed(2);
      const adv = data.compactAdvice;
      const warnTone =
        adv?.enabled && (adv.pillTone === 'warn' || adv.pillTone === 'urgent')
          ? adv.pillTone
          : 'false';
      const ctxTitle =
        adv?.enabled && adv.pillTooltip
          ? `点击展开上下文窗口与实体试管 ｜ ${adv.pillTooltip}`
          : '点击展开上下文窗口与实体试管';

      const exp = (k) => (activeTelemetryChip === k ? 'true' : 'false');

      const nextHtml =
        `<button type="button" class="op-tele-chip op-tele-quota" data-tele-chip="quota" data-pool="${pool?.id || 'gemini'}" aria-expanded="${exp('quota')}" title="点击查看三池配额与手动刷新">${quotaText}</button>` +
        `<span class="op-tel-sep op-tele-sep-speed" aria-hidden="true">·</span>` +
        `<button type="button" class="op-tele-chip op-tele-item op-tele-speed" data-tele-chip="speed" data-tele="speed" aria-expanded="${exp('speed')}" title="点击查看吞吐速率与首字延迟">${speedHtml}</button>` +
        `<span class="op-tel-sep op-tele-sep-cache" aria-hidden="true">·</span>` +
        `<button type="button" class="op-tele-chip op-tele-item op-tele-cache" data-tele-chip="cache" data-tele="cache" aria-expanded="${exp('cache')}" title="点击查看本会话缓存命中详情">${cacheHtml}</button>` +
        `<span class="op-tel-sep" aria-hidden="true">·</span>` +
        `<button type="button" class="op-tele-chip op-ctx-trigger ag-v2-ctx-trigger" data-tele-chip="ctx" data-warn="${warnTone}" aria-expanded="${exp('ctx')}" title="${ctxTitle}">` +
        `<svg class="op-ring-svg ag-v2-ring-svg" viewBox="0 0 16 16" aria-hidden="true">` +
        `<circle class="op-ring-track" cx="8" cy="8" r="5.5" />` +
        `<circle class="op-ring-arc" cx="8" cy="8" r="5.5" stroke-dasharray="${circumference.toFixed(2)}" stroke-dashoffset="${dashOffset}" />` +
        `</svg>` +
        `<span class="op-ctx-pct">${ringPct}%</span>` +
        `</button>`;

      if (strip.getAttribute('data-html') !== nextHtml) {
        strip.setAttribute('data-html', nextHtml);
        strip.innerHTML = nextHtml;
      }

      // 按输入卡片真实渲染底色自适应文字明暗，避免浅色宿主覆写暗色材质时出现白底白字
      const hostTheme = detectElementOnDarkBg(composerEl) ? 'dark' : 'light';
      if (strip.getAttribute('data-host-theme') !== hostTheme) {
        strip.setAttribute('data-host-theme', hostTheme);
      }

      // 窄窗口防溢出分级隐藏（大窗全显 / 中窗省 tok/s / 窄窗仅留 配额 · ◯ XX%）
      const cardW = composerEl.clientWidth || composerEl.getBoundingClientRect?.().width || 720;
      const density = cardW < 460 ? 'compact' : cardW < 600 ? 'medium' : 'full';
      if (strip.getAttribute('data-density') !== density) {
        strip.setAttribute('data-density', density);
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

  // --------------------------------------------------------------------------
  // 6. 实体物理液体试管 + 吞吐速率 / 缓存命中 1:1 迷你小卡（4 项按钮互斥管理）
  // --------------------------------------------------------------------------
  let vialPopoverEl = null;
  let vialInstance = null;
  let vialRaf = 0;
  let vialLastMs = 0;
  let vialActiveTab = 'gemini';
  let vialUserPinnedTab = false;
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
    pop.innerHTML = `
      <div class="op-vial-left">
        <div class="op-vial-left-head">
          <span>CTX</span>
          <span class="op-vial-left-pct" data-v="pct">0%</span>
        </div>
        <canvas class="op-vial-canvas" width="96" height="212"></canvas>
        <div class="op-vial-left-foot" data-v="leftFoot">待机</div>
      </div>
      <div class="op-vial-right">
        <div class="op-vial-head">
          <span class="op-vial-head-title">上下文窗口</span>
          <div class="op-vial-head-badges">
            <button type="button" class="op-vial-conn-chip" data-v="connChip" data-state="checking" aria-busy="false" title="正在检测双链路连接状态…（点击立即重测）">
              <span class="op-vial-conn-dot" aria-hidden="true"></span>
              <span data-v="connLabel">检测中</span>
            </button>
            <span class="op-vial-chip"><span class="op-vial-chip-dot"></span>实体试管</span>
          </div>
        </div>
        <div class="op-vial-big" data-v="bigPct">0% 已用 · 100% 剩余</div>
        <div class="op-vial-sub" data-v="tokRange">0 / 512k tok</div>
        <div class="op-vial-bar-track"><div class="op-vial-bar-fill" data-v="ctxBar" style="width:0%"></div></div>
        <div class="op-vial-meta-line">
          <span data-v="perfMeta">TTFT — · TPS —</span>
          <span data-v="tokShort">0 / 512k</span>
        </div>
        <div class="op-vial-compact-ref" data-v="compactRef" data-show="0" data-tone="ok">
          <span class="op-vial-compact-ref-k" data-v="compactRefKey">距自动压缩 (~512k)</span>
          <span class="op-vial-compact-ref-v" data-v="compactRefVal">—</span>
        </div>
        <div class="op-compact-card" data-v="compactCard" data-show="0" data-tone="warn">
          <div class="op-compact-head">
            <span class="op-compact-dot" aria-hidden="true"></span>
            <span class="op-compact-title" data-v="compactTitle">—</span>
          </div>
          <div class="op-compact-desc" data-v="compactDesc">—</div>
          <div class="op-compact-actions">
            <button type="button" class="op-compact-btn op-compact-btn-primary" data-compact-act="fill">填入 /compact</button>
            <button type="button" class="op-compact-btn op-compact-btn-ghost" data-compact-act="snooze">暂缓 +100k</button>
          </div>
        </div>
        <div class="op-vial-kv">
          <div class="op-vial-kv-row"><span class="op-vial-kv-k">当前模型</span><span class="op-vial-kv-v" data-v="model">—</span></div>
          <div class="op-vial-kv-row"><span class="op-vial-kv-k" data-v="h5Key">5h 配额</span><span class="op-vial-kv-v" data-v="h5">—</span></div>
          <div class="op-vial-kv-row"><span class="op-vial-kv-k" data-v="weekKey">周配额</span><span class="op-vial-kv-v" data-v="week">—</span></div>
          <div class="op-vial-kv-row"><span class="op-vial-kv-k">吞吐速率</span><span class="op-vial-kv-v" data-v="speed">待机</span></div>
          <div class="op-vial-kv-row"><span class="op-vial-kv-k" data-v="cacheKey">缓存命中</span><span class="op-vial-kv-v" data-v="cache">—</span></div>
        </div>
        <div class="op-vial-quota-head">
          <div class="op-vial-quota-left">
            <span data-v="poolName">Gemini</span>
            <span class="op-vial-status-tag" data-v="poolTag">充裕</span>
            <span class="op-vial-stale-tag" data-v="staleTag" data-show="0">缓存</span>
          </div>
          <div class="op-vial-tabs" role="tablist">
            <button type="button" class="op-vial-tab" data-tab="gemini" data-active="1">Gemini</button>
            <button type="button" class="op-vial-tab" data-tab="claude" data-active="0">Claude</button>
            <button type="button" class="op-vial-tab" data-tab="codex" data-active="0">Codex</button>
          </div>
        </div>
        <div class="op-vial-qrow">
          <span class="op-vial-qlabel">5h窗口</span>
          <div class="op-vial-bar-track"><div class="op-vial-bar-fill op-vial-qfill" data-v="h5Bar" style="width:0%"></div></div>
          <span class="op-vial-qval" data-v="h5Val">—</span>
        </div>
        <div class="op-vial-qrow">
          <span class="op-vial-qlabel">周额度</span>
          <div class="op-vial-bar-track"><div class="op-vial-bar-fill op-vial-qfill" data-v="weekBar" style="width:0%"></div></div>
          <span class="op-vial-qval" data-v="weekVal">—</span>
        </div>
        <div class="op-vial-quota-foot">
          <span class="op-vial-quota-time" data-v="quotaTime" data-tone="stale">缓存 · 点↻查最新</span>
          <button type="button" class="op-vial-refresh-btn" data-v="refreshBtn" data-refreshing="0" aria-busy="false" title="手动刷新最新 Gemini / Claude / Codex 实时额度 · 同步云端缓存">
            <svg class="op-vial-refresh-icon" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M13.5 8a5.5 5.5 0 1 1-1.45-3.72" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
              <path d="M13.5 2.75v2.9h-2.9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
            <span data-v="refreshLabel">刷新</span>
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
          showCompactFillFeedback(compactBtn, outcome.toast || '已填入 /compact');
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

    doc.body.appendChild(pop);
    vialPopoverEl = pop;

    const cv = pop.querySelector('.op-vial-canvas');
    if (cv && G.__agVialCore?.mountPhysicalWaterVial) {
      vialInstance = G.__agVialCore.mountPhysicalWaterVial(cv, {
        isDark: effectiveSurface.dark,
        fill: 0.25,
        maxTokens: 512_000,
        streaming: false,
        getState: () => {
          const d = collectLiveTelemetry(currentComposerEl);
          return {
            isDark: effectiveSurface.dark,
            lightPreset: effectiveSurface.lightPreset,
            accentTone: config.accentTone || 'follow',
            camp: vialActiveTab === 'claude' ? 'claude' : 'gemini',
            critical: d.usedPct >= 85,
            fill: Math.max(0.06, Math.min(0.95, d.usedPct / 100 || 0.08)),
            maxTokens: d.maxTokens || 512_000,
            hoveredSlice: -1,
            streaming: Boolean(d.streaming),
          };
        },
      });
    }

    cleanups.push(() => {
      if (vialRaf) cancelAnimationFrame(vialRaf);
      try {
        vialInstance?.dispose?.();
      } catch {}
      vialInstance = null;
      pop.remove();
      vialPopoverEl = null;
    });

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
      : { action: existingText.trim() ? 'copy' : 'insert', text: '/compact', toast: existingText.trim() ? '已复制 /compact' : '已填入 /compact' };

    if (!editor || decision.action === 'copy') {
      copyTextSafely(decision.text);
      return { ...decision, action: 'copy', toast: '已复制 /compact' };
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
      return { action: 'copy', text: decision.text, toast: '已复制 /compact' };
    }
  }

  function resolveDisplayedConnectivity() {
    if (connectivityTestOverride && typeof connectivityTestOverride === 'object') {
      const ov = connectivityTestOverride;
      const st = ['online', 'degraded', 'offline', 'checking'].includes(ov.status) ? ov.status : 'offline';
      const fallbackLabel = st === 'online' ? '已连接' : st === 'degraded' ? '波动中' : st === 'checking' ? '检测中' : '已断连';
      return {
        status: st,
        label: ov.label || fallbackLabel,
        checking: st === 'checking' || Boolean(ov.checking),
        tooltip: ov.tooltip || `${fallbackLabel}（点击立即重测）`,
        checkedAt: ov.checkedAt || Date.now(),
        cloud: ov.cloud || null,
        external: ov.external || null,
        daemonOnline: ov.daemonOnline !== false,
      };
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return {
        status: 'offline',
        label: '已断连',
        checking: false,
        tooltip: '本机网络：系统离线｜本机守护：待网络恢复（点击立即重测）',
        checkedAt: Date.now(),
        cloud: { ok: false, latencyMs: null, error: '系统离线' },
        external: { ok: false, latencyMs: null, error: '系统离线', via: 'none' },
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
    chip.title = st.tooltip || '双链路连接状态（点击立即重测）';
    labelEl.textContent = st.checking && visualState === 'checking' ? '检测中' : st.label;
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
      connectivityState.label = '已断连';
      connectivityState.checking = false;
      connectivityState.checkedAt = Date.now();
      connectivityState.tooltip = '本机网络：系统离线｜本机守护：待网络恢复（点击立即重测）';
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
      connectivityState.label = '已断连';
      connectivityState.checking = false;
      connectivityState.daemonOnline = false;
      connectivityState.checkedAt = Date.now();
      connectivityState.tooltip = '本机守护：离线（未连接 CDP 通道）｜请运行 install.mjs 恢复守护（点击立即重测）';
      renderConnectivityChip();
      return false;
    }

    connectivityState.checking = true;
    if (showChecking || connectivityState.checkedAt === 0) {
      connectivityState.status = 'checking';
      connectivityState.label = '检测中';
      connectivityState.tooltip = '正在检测云端与外网代理链路…';
    }
    renderConnectivityChip();

    clearTimeout(connectivityGuardTimer);
    // 8 秒防卡死兜底（单链路超时 3s/4s 并发最慢约 8s）
    connectivityGuardTimer = setTimeout(() => {
      if (!destroyed && connectivityState.checking) {
        connectivityState.checking = false;
        connectivityState.status = 'offline';
        connectivityState.label = '已断连';
        connectivityState.daemonOnline = false;
        connectivityState.checkedAt = Date.now();
        connectivityState.tooltip = '本机守护：响应超时｜连接探测未返回（点击立即重测）';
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
      connectivityState.label = '已断连';
      connectivityState.daemonOnline = false;
      connectivityState.checkedAt = Date.now();
      connectivityState.tooltip = '本机守护：离线｜无法触发探测（点击立即重测）';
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
    connectivityState.label = '已断连';
    connectivityState.checkedAt = Date.now();
    connectivityState.tooltip = '本机网络：系统离线｜本机守护：待网络恢复（点击立即重测）';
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
      quotaRefreshState.error = '守护进程未连接，已保留缓存';
      renderVialPopoverData();
      return false;
    }

    // 48 秒防卡死兜底（云端 ?live=1 超时为 45 秒），避免守护进程异常断开导致按钮永久禁用
    quotaRefreshGuardTimer = setTimeout(() => {
      if (!destroyed && quotaRefreshState.refreshing) {
        quotaRefreshState.refreshing = false;
        quotaRefreshState.error = '刷新响应超时，已保留上次快照';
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
      quotaRefreshState.error = '触发手动刷新失败，已保留缓存';
      renderVialPopoverData();
      return false;
    }
  }

  function showCompactFillFeedback(btn, text) {
    if (!btn) return;
    clearTimeout(compactToastTimer);
    btn.textContent = text;
    compactToastTimer = setTimeout(() => {
      if (btn.isConnected) btn.textContent = '填入 /compact';
    }, 2200);
  }

  function setVialActiveTab(poolId) {
    const normalized = poolId === 'claude' || poolId === 'codex' ? poolId : 'gemini';
    vialActiveTab = normalized;
    if (vialPopoverEl) {
      vialPopoverEl.setAttribute('data-pool', normalized);
      for (const b of vialPopoverEl.querySelectorAll('.op-vial-tab')) {
        b.setAttribute('data-active', b.getAttribute('data-tab') === normalized ? '1' : '0');
      }
    }
    renderVialPopoverData();
  }

  function renderVialPopoverData() {
    if (destroyed) return;
    const pop = ensureVialPopover();
    if (!pop) return;
    const d = collectLiveTelemetry(currentComposerEl);
    if (!vialUserPinnedTab && vialActiveTab !== d.activePoolId) {
      vialActiveTab = d.activePoolId;
      pop.setAttribute('data-pool', vialActiveTab);
      for (const b of pop.querySelectorAll('.op-vial-tab')) {
        b.setAttribute('data-active', b.getAttribute('data-tab') === vialActiveTab ? '1' : '0');
      }
    }

    const setT = (k, val) => {
      const el = pop.querySelector(`[data-v="${k}"]`);
      if (el) el.textContent = val;
    };

    const remainPct = Math.max(0, 100 - d.usedPct);
    const usedStr = formatTokCompact(d.usedTokens);
    const maxStr = formatTokCompact(d.maxTokens);

    setT('pct', `${d.usedPct}%`);
    setT('bigPct', `${d.usedPct}% 已用 · ${remainPct}% 剩余`);
    setT('tokRange', `${usedStr} / ${maxStr} tok`);
    setT('tokShort', `${usedStr} / ${maxStr}`);
    setT('model', d.modelName || '—');

    const tpsText = typeof d.tps === 'number' && d.tps > 0 ? `${d.tps.toFixed(1)} tok/s` : '待机';
    const hasSplitTtft =
      typeof d.ttftRawSec === 'number' &&
      typeof d.ttftVisibleSec === 'number' &&
      d.ttftVisibleSec - d.ttftRawSec >= 0.08;
    const ttftText = typeof d.ttftSec === 'number' && d.ttftSec > 0 ? `${d.ttftSec.toFixed(2)}s` : '—';
    setT('leftFoot', tpsText);
    setT(
      'perfMeta',
      hasSplitTtft
        ? `首包 ${d.ttftRawSec.toFixed(2)}s · 正文 ${d.ttftVisibleSec.toFixed(2)}s · ${tpsText}`
        : `TTFT ${ttftText} · TPS ${tpsText}`
    );
    setT(
      'speed',
      hasSplitTtft
        ? `${tpsText} · 正文 ${d.ttftVisibleSec.toFixed(2)}s`
        : d.ttftSec
        ? `${tpsText} · TTFT ${ttftText}`
        : tpsText
    );
    const speedRowEl = pop.querySelector('[data-v="speed"]');
    if (speedRowEl) {
      speedRowEl.title = hasSplitTtft
        ? `首包 ${d.ttftRawSec.toFixed(2)}s · 首正文 ${d.ttftVisibleSec.toFixed(2)}s · ${tpsText}（${d.speedSourceLabel}）`
        : `${tpsText} · TTFT ${ttftText}（${d.speedSourceLabel}）`;
    }
    setT('cacheKey', d.cacheHitLabel || '缓存命中');
    setT('cache', d.cacheHitText || '—');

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

    // 严格按当前选中的 Tab 渲染该池的真实 5h / 周剩余配额，彻底杜绝跨池串联！
    const selectedPool = getPoolData(vialActiveTab);
    const poolTitle = selectedPool.label || (vialActiveTab === 'claude' ? 'Claude' : vialActiveTab === 'codex' ? 'Codex' : 'Gemini');
    const h5Str = selectedPool.available ? formatQuotaWindowText(selectedPool.h5) : '暂不可用';
    const weekStr = selectedPool.available ? formatQuotaWindowText(selectedPool.weekly) : '暂不可用';

    setT('h5Key', `5h 配额 (${poolTitle})`);
    setT('weekKey', `周配额 (${poolTitle})`);
    setT('h5', h5Str);
    setT('week', weekStr);
    setT('h5Val', h5Str);
    setT('weekVal', weekStr);
    setT('poolName', selectedPool.provider || poolTitle);

    const h5Num = selectedPool.h5?.remainingPct;
    const weekNum = selectedPool.weekly?.remainingPct;
    const validNums = [h5Num, weekNum].filter((x) => typeof x === 'number' && Number.isFinite(x));
    const minPoolPct = validNums.length ? Math.min(...validNums) : null;

    const tagEl = pop.querySelector('[data-v="poolTag"]');
    if (tagEl) {
      if (minPoolPct === null) {
        tagEl.textContent = '离线';
        tagEl.setAttribute('data-tone', 'warn');
      } else if (minPoolPct >= 60) {
        tagEl.textContent = '充裕';
        tagEl.setAttribute('data-tone', 'ok');
      } else if (minPoolPct >= 25) {
        tagEl.textContent = '适中';
        tagEl.setAttribute('data-tone', 'warn');
      } else {
        tagEl.textContent = '紧张';
        tagEl.setAttribute('data-tone', 'danger');
      }
    }

    const staleEl = pop.querySelector('[data-v="staleTag"]');
    if (staleEl) {
      staleEl.setAttribute('data-show', d.stale ? '1' : '0');
    }

    renderConnectivityChip(pop);

    // 配额页脚：实测时间 / 缓存提示 + 手动刷新按钮（加载旋转防连点，失败保留缓存轻提示）
    const timeEl = pop.querySelector('[data-v="quotaTime"]');
    const refreshBtn = pop.querySelector('[data-v="refreshBtn"]');
    const refreshLabel = pop.querySelector('[data-v="refreshLabel"]');
    const fetchedHm = formatQuotaFetchedTime(d.quotaFetchedAt);
    if (timeEl) {
      if (quotaRefreshState.refreshing) {
        timeEl.setAttribute('data-tone', 'loading');
        timeEl.textContent = fetchedHm ? `实测 ${fetchedHm} · 刷新中…` : '正在同步云端最新额度…';
        timeEl.title = '正在请求云端实时三池额度（最长约 45 秒）';
      } else if (quotaRefreshState.error) {
        timeEl.setAttribute('data-tone', 'error');
        timeEl.textContent = quotaRefreshState.error;
        timeEl.title = fetchedHm ? `${quotaRefreshState.error}（上次实测 ${fetchedHm}）` : quotaRefreshState.error;
      } else if (fetchedHm && !d.stale) {
        timeEl.setAttribute('data-tone', 'normal');
        timeEl.textContent = `实测 ${fetchedHm}`;
        timeEl.title = `云端实时额度快照时间：${d.quotaFetchedAt}`;
      } else if (fetchedHm) {
        timeEl.setAttribute('data-tone', 'stale');
        timeEl.textContent = `缓存 ${fetchedHm} · 点↻查最新`;
        timeEl.title = `当前展示缓存快照（${d.quotaFetchedAt}），点击右侧刷新按钮拉取最新实时额度`;
      } else {
        timeEl.setAttribute('data-tone', 'stale');
        timeEl.textContent = '缓存 · 点↻查最新';
        timeEl.title = '当前无最新实时快照，点击右侧刷新按钮拉取云端三池额度';
      }
    }
    if (refreshBtn) {
      const busy = Boolean(quotaRefreshState.refreshing);
      refreshBtn.disabled = busy;
      refreshBtn.setAttribute('data-refreshing', busy ? '1' : '0');
      refreshBtn.setAttribute('aria-busy', busy ? 'true' : 'false');
    }
    if (refreshLabel) {
      refreshLabel.textContent = quotaRefreshState.refreshing ? '刷新中…' : '刷新';
    }

    const ctxBar = pop.querySelector('[data-v="ctxBar"]');
    if (ctxBar) ctxBar.style.width = `${Math.max(2, d.usedPct)}%`;
    const h5Bar = pop.querySelector('[data-v="h5Bar"]');
    if (h5Bar) h5Bar.style.width = `${typeof h5Num === 'number' ? Math.max(0, Math.min(100, h5Num)) : 0}%`;
    const weekBar = pop.querySelector('[data-v="weekBar"]');
    if (weekBar) weekBar.style.width = `${typeof weekNum === 'number' ? Math.max(0, Math.min(100, weekNum)) : 0}%`;

    if (vialInstance) {
      vialInstance.setLevel(Math.max(0.06, Math.min(0.95, d.usedPct / 100 || 0.08)));
    }
  }

  function stepVialLoop(now) {
    vialRaf = 0;
    if (destroyed || !vialPopoverEl || vialPopoverEl.getAttribute('data-open') !== '1') return;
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
      <div class="op-mini-title" data-m="title">吞吐速率</div>
      <div class="op-mini-rows" data-m="rows"></div>
    `;
    pop.addEventListener('click', (ev) => {
      ev.stopPropagation();
    });
    doc.body.appendChild(pop);
    teleMiniPopoverEl = pop;
    cleanups.push(() => {
      pop.remove();
      teleMiniPopoverEl = null;
    });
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
    if (!titleEl || !rowsEl) return;

    if (teleMiniKind === 'speed') {
      const hasSplitTtft =
        typeof d.ttftRawSec === 'number' &&
        typeof d.ttftVisibleSec === 'number' &&
        d.ttftVisibleSec - d.ttftRawSec >= 0.08;
      const ttftText = typeof d.ttftSec === 'number' && d.ttftSec > 0 ? `${d.ttftSec.toFixed(2)}s` : '—';
      const tpsText = typeof d.tps === 'number' && d.tps > 0 ? `${d.tps.toFixed(1)} tok/s` : '待机';
      const srcText = d.speedSourceLabel || '待机';
      titleEl.textContent = '吞吐速率';
      const ttftRows = hasSplitTtft
        ? `<div class="op-mini-row"><span class="op-mini-k">首包延迟</span><span class="op-mini-v" data-mk="ttft-raw">${d.ttftRawSec.toFixed(2)}s</span></div>` +
          `<div class="op-mini-row"><span class="op-mini-k">首正文延迟</span><span class="op-mini-v" data-mk="ttft">${d.ttftVisibleSec.toFixed(2)}s</span></div>`
        : `<div class="op-mini-row"><span class="op-mini-k">首字延迟</span><span class="op-mini-v" data-mk="ttft">${ttftText}</span></div>`;
      const htmlStr =
        ttftRows +
        `<div class="op-mini-row"><span class="op-mini-k">最近速率</span><span class="op-mini-v" data-mk="tps">${tpsText}</span></div>` +
        `<div class="op-mini-row"><span class="op-mini-k">统计来源</span><span class="op-mini-v op-mini-v-muted" data-mk="speed-source">${srcText}</span></div>`;
      if (rowsEl.getAttribute('data-html') !== htmlStr) {
        rowsEl.setAttribute('data-html', htmlStr);
        rowsEl.innerHTML = htmlStr;
        if (pop.getAttribute('data-open') === '1' && teleMiniAnchor) {
          positionTeleMiniPopover(pop, teleMiniAnchor);
        }
      }
      return;
    }

    const kv = d.sessionKv || {};
    const matchedSession = Boolean(kv.matched);
    const cumVal = matchedSession && typeof kv.cacheHitPct === 'number' ? `${kv.cacheHitPct.toFixed(1)}%` : '—';
    const lastVal = matchedSession && typeof kv.lastHitPct === 'number' ? `${kv.lastHitPct.toFixed(1)}%` : '—';
    const srcLabel = formatCacheSourceLabel(kv, d.cacheHitSource);
    titleEl.textContent = '缓存命中';
    const htmlStr =
      `<div class="op-mini-row"><span class="op-mini-k">本会话累计</span><span class="op-mini-v" data-mk="cum">${cumVal}</span></div>` +
      `<div class="op-mini-row"><span class="op-mini-k">最近一轮</span><span class="op-mini-v" data-mk="last">${lastVal}</span></div>` +
      `<div class="op-mini-row"><span class="op-mini-k">统计来源</span><span class="op-mini-v op-mini-v-muted" data-mk="source">${srcLabel}</span></div>`;
    if (rowsEl.getAttribute('data-html') !== htmlStr) {
      rowsEl.setAttribute('data-html', htmlStr);
      rowsEl.innerHTML = htmlStr;
      if (pop.getAttribute('data-open') === '1' && teleMiniAnchor) {
        positionTeleMiniPopover(pop, teleMiniAnchor);
      }
    }
  }

  function positionTeleMiniPopover(pop, anchorEl) {
    const r = anchorEl?.getBoundingClientRect?.() || {
      left: window.innerWidth - 320,
      right: window.innerWidth - 260,
      width: 60,
      top: window.innerHeight - 100,
      bottom: window.innerHeight - 76,
    };
    const popW = pop.offsetWidth || 268;
    const popH = pop.offsetHeight || 108;
    const idealLeft = r.left + r.width / 2 - popW / 2;
    const left = Math.max(12, Math.min(window.innerWidth - popW - 12, idealLeft));
    const preferTop = r.top - popH - 10;
    const top = preferTop >= 12 ? preferTop : Math.min(window.innerHeight - popH - 12, r.bottom + 10);
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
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
    teleMiniAnchor = anchorEl || doc.querySelector(`.op-tele-chip[data-tele-chip="${teleMiniKind}"]`) || ctrlFabEl;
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
    const r = anchorEl?.getBoundingClientRect?.() || { right: window.innerWidth - 24, top: window.innerHeight - 100, bottom: window.innerHeight - 70 };
    const popW = pop.offsetWidth || 504;
    const popH = pop.offsetHeight || 320;
    const left = Math.max(12, Math.min(window.innerWidth - popW - 12, r.right - popW + 24));
    const preferTop = r.top - popH - 12;
    const top = preferTop >= 12 ? preferTop : Math.min(window.innerHeight - popH - 12, r.bottom + 10);
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
  }

  function openVialPopover(anchorEl, chipKind = 'ctx') {
    if (destroyed || !config.enabled) return;
    closeTeleMiniPopover({ sync: false });
    vialUserPinnedTab = false;
    const pop = ensureVialPopover();
    if (!pop) return;
    vialCurrentAnchor = anchorEl || doc.querySelector(`.op-tele-chip[data-tele-chip="${chipKind}"]`) || doc.querySelector('.op-ctx-trigger') || doc.getElementById('orca-prism-ctrl-fab');
    activeTelemetryChip = chipKind;
    renderVialPopoverData();
    pop.setAttribute('data-open', '1');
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
    closeAllTelemetryPopovers();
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
    for (const el of doc.querySelectorAll('[data-op-vial-bound]')) {
      el.removeAttribute('data-op-vial-bound');
      el.removeAttribute('aria-expanded');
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
  function bindTelemetryStripDelegation(stripEl) {
    const onClick = (ev) => {
      if (destroyed || !config.enabled) return;
      const chip = ev.target?.closest?.('button.op-tele-chip[data-tele-chip]');
      if (!chip || !stripEl.contains(chip)) return;
      ev.stopPropagation();
      toggleTelemetryChip(chip.getAttribute('data-tele-chip'), chip);
    };
    stripEl.addEventListener('click', onClick);
    cleanups.push(() => {
      stripEl.removeEventListener('click', onClick);
    });
  }

  /**
   * 原生上下文按钮点击联动主试管弹窗（仅点击触发）
   */
  function bindNativeContextVialTrigger(el) {
    const onToggle = (ev) => {
      if (destroyed || !config.enabled) return;
      ev.stopPropagation();
      if (activeTelemetryChip === 'native-ctx') closeAllTelemetryPopovers();
      else openVialPopover(el, 'native-ctx');
    };
    el.addEventListener('click', onToggle);
    cleanups.push(() => {
      el.removeEventListener('click', onToggle);
    });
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
      isDarkTheme: () => effectiveSurface.dark,
      motionReduced: () => !config.enabled || !config.prismRim || config.motionLevel === 'off',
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

  function positionMascotStage() {
    if (!mascotHostEl || destroyed) return;
    const active = Boolean(config.enabled) && config.mascot && config.mascot !== 'off';
    if (!active) {
      mascotHostEl.style.display = 'none';
      return;
    }
    mascotHostEl.style.display = 'block';

    if (config.mascotDock === 'composer' && currentComposerEl && isElVisible(currentComposerEl)) {
      const r = currentComposerEl.getBoundingClientRect();
      const stageW = Math.max(260, Math.min(r.width - 16, 740));
      const left = Math.max(12, Math.min(window.innerWidth - stageW - 60, r.left + 8));
      const top = Math.max(36, r.top - 82);
      mascotHostEl.style.left = `${Math.round(left)}px`;
      mascotHostEl.style.top = `${Math.round(top)}px`;
      mascotHostEl.style.width = `${Math.round(stageW)}px`;
      return;
    }

    if (config.mascotDock === 'right') {
      const dockW = Math.min(340, Math.max(240, window.innerWidth - 180));
      mascotHostEl.style.left = `${Math.round(Math.max(260, window.innerWidth - dockW - 110))}px`;
      mascotHostEl.style.top = `${Math.round(window.innerHeight - 114)}px`;
      mascotHostEl.style.width = `${Math.round(dockW)}px`;
      return;
    }

    const dockW = Math.min(360, Math.max(240, window.innerWidth * 0.28));
    mascotHostEl.style.left = '316px';
    mascotHostEl.style.top = `${Math.round(window.innerHeight - 114)}px`;
    mascotHostEl.style.width = `${Math.round(dockW)}px`;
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
      if (mascotStage && config.habitatMode && config.habitatMode !== 'auto') {
        mascotStage.setHabitatPreview?.(config.habitatMode);
      }
    } catch (err) {
      console.warn('[Orca Obsidian Prism] 挂载像素宠物失败:', err);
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

  function scheduleProtocolUiSync() {
    if (destroyed || !config.enabled || protocolUiTimer) return;
    protocolUiTimer = setTimeout(() => {
      protocolUiTimer = 0;
      if (destroyed || !config.enabled) return;
      syncModelBadgeAndTelemetryStrip(currentComposerEl);
      if (vialPopoverEl?.getAttribute('data-open') === '1') renderVialPopoverData();
      if (teleMiniPopoverEl?.getAttribute('data-open') === '1') renderTeleMiniPopoverData();
    }, 120);
  }

  function ingestStatusResponse(resp) {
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
      streamTracker.updateSessionMeta(s.sessionId, {
        providerSession: s.providerSession,
        conversationName: s.conversationName,
        agent: s.agent,
        model: s.model,
        status: s.status,
        statusStartedAt: s.statusStartedAt,
      });
      if (s.sessionId === activeSessionSub.sessionId) touchedActive = true;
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
      ingestStatusResponse(resp);
    };
    const onDrop = () => {
      if (statusSubEntries.get(envKey) === entry) {
        statusSubEntries.delete(envKey);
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
    activeSessionSub.envId = '';
    activeSessionSub.active = false;
    if (h && typeof h.unsubscribe === 'function') {
      try {
        h.unsubscribe();
      } catch {}
    }
  }

  function syncActiveProtocolSubscription(sessionId, envId) {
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

    const nextKey = `${envId || 'local'}:${sessionId}`;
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
    activeSessionSub.envId = envId || '';

    const onResp = (resp) => {
      if (destroyed || !config.enabled || activeSessionSub.gen !== gen) return;
      protocolEventCount += 1;
      streamTracker.ingestProtocolEvent(sessionId, resp, Date.now());
      scheduleProtocolUiSync();
    };
    const onDrop = () => {
      if (activeSessionSub.gen === gen) {
        activeSessionSub.key = '';
        activeSessionSub.active = false;
        activeSessionSub.retryAfterMs = Date.now() + 3000;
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
    const candidates = doc.querySelectorAll(
      'button[aria-label*="Stop" i], button[aria-label*="停止"], button[title*="Stop" i], button[title*="停止"], [data-state="streaming"], [data-streaming="true"]'
    );
    for (const el of candidates) {
      if (!isInsideExcludedZone(el) && isElVisible(el)) return true;
    }
    return false;
  }

  function measureVisibleTranscriptLen(pane, composerEl) {
    if (!pane || !pane.isConnected) return 0;
    let total = 0;
    for (let i = 0; i < pane.children.length; i += 1) {
      const ch = pane.children[i];
      if (!ch || ch.getAttribute?.('data-orca-prism-ignore') === '1') continue;
      if (composerEl && (ch === composerEl || ch.contains(composerEl))) continue;
      if (ch.classList?.contains?.('native-chat-composer-card')) continue;
      total += (ch.textContent || '').length;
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
    if (planBRafId) {
      cancelAnimationFrame(planBRafId);
      planBRafId = 0;
    }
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
      if (planBRafId) return;
      planBRafId = requestAnimationFrame(() => {
        planBRafId = 0;
        if (destroyed || !config.enabled || !streamTracker || !activeSessionKeyForPlanB) return;
        const thinkingOrTool = planBDirtyThinkingOrTool;
        planBDirtyThinkingOrTool = false;
        const running = detectAgentRunningByDom(false);
        const visibleTextLen = measureVisibleTranscriptLen(pane, currentComposerEl);
        streamTracker.ingestDomMutation(activeSessionKeyForPlanB, {
          running,
          visibleTextLen,
          hasThinkingOrToolMutation: thinkingOrTool,
          nowMs: Date.now(),
        });
        if (running) scheduleProtocolUiSync();
      });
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
  }

  cleanups.push(() => {
    teardownProtocolAndPlanB();
    streamTracker?.clearAll?.();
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
          visibleTextLen: measureVisibleTranscriptLen(pane, currentComposerEl),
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
  let ctrlPanelEl = null;
  let ctrlFabEl = null;

  function persistConfig() {
    try {
      if (typeof G.__orcaPrismSaveConfig === 'function') {
        G.__orcaPrismSaveConfig(JSON.stringify(config));
      }
    } catch {}
  }

  function syncControlPanelInputs() {
    if (!ctrlPanelEl || !ctrlFabEl) return;
    const on = Boolean(config.enabled);
    ctrlFabEl.setAttribute('data-active', on ? '1' : '0');
    ctrlPanelEl.setAttribute('data-master-off', on ? '0' : '1');
    const badge = ctrlPanelEl.querySelector('[data-master-badge]');
    if (badge) badge.textContent = on ? '已开启' : '已关闭';
    for (const el of ctrlPanelEl.querySelectorAll('[data-k]')) {
      const k = el.getAttribute('data-k');
      if (el.type === 'checkbox') el.checked = Boolean(config[k]);
      else el.value = String(config[k] ?? '');
    }
  }

  function applyAllChanges({ rebuildMascot = false, periodicReopen = false } = {}) {
    syncRootAttributes();
    currentComposerEl = scanOrcaComposerBoxes();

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
      if (config.prismRim) {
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
    persistConfig();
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
    fab.title = 'Obsidian Prism 皮肤控制台（点击展开 / 顶部开关一键总控）';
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
          <span class="op-badge" data-master-badge>${config.enabled ? '已开启' : '已关闭'}</span>
        </div>
        <input class="op-switch" type="checkbox" data-k="enabled" title="一键总开关（关闭即清空全部特效零残留）" />
      </div>

      <div class="op-panel-body">
        <div class="op-section-cap">光学表面 · 6 主题 × 4 强调色</div>
        <div class="op-row">
          <span class="op-label">光学材质预设</span>
          <select class="op-select" data-k="surfacePreset">
            <option value="auto">跟随 Orca 主题</option>
            <option value="obsidian-dark">Obsidian · 深空黑曜</option>
            <option value="warm-dark">Warm · 暖炭玄岩</option>
            <option value="titanium-dark">Titanium · 钛金深蓝</option>
            <option value="crystal-light">Daylight · 白昼冷晶</option>
            <option value="alabaster-light">Alabaster · 暖白画册</option>
            <option value="nebula-light">Nebula · 星云钛白</option>
          </select>
        </div>

        <div class="op-row">
          <span class="op-label">强调与棱镜色系</span>
          <select class="op-select" data-k="accentTone">
            <option value="follow">跟随主题棱镜</option>
            <option value="cobalt">深海钴蓝 Cobalt</option>
            <option value="iris">星云鸢尾 Iris</option>
            <option value="amber">鎏金暖光 Amber</option>
            <option value="mono">极简冷灰 Mono</option>
            <option value="warm">暖炭琥珀 Warm</option>
          </select>
        </div>

        <div class="op-row">
          <span class="op-label">光学光晕强度</span>
          <select class="op-select" data-k="ambientIntensity">
            <option value="1">100% 饱满</option>
            <option value="0.7">70% 均衡</option>
            <option value="0.35">35% 轻柔</option>
            <option value="0">0% 关闭</option>
          </select>
        </div>

        <div class="op-row">
          <span class="op-label">圆角曲率风格</span>
          <select class="op-select" data-k="cornerStyle">
            <option value="balanced">均衡 Balanced</option>
            <option value="sharp">锐利 Sharp</option>
            <option value="soft">柔和 Soft</option>
          </select>
        </div>

        <div class="op-section-cap">模型选择与推理强度</div>
        <div class="op-row">
          <span class="op-label">元素周期表选择器</span>
          <select class="op-select" data-k="periodicPickerMode">
            <option value="standard">2D 扁平周期表（推荐）</option>
            <option value="keyboard3d">3D WebGL 机械键盘</option>
            <option value="off">关闭</option>
          </select>
        </div>

        <div class="op-row">
          <span class="op-label">星空推理滑块 & 水晶条</span>
          <input class="op-switch" type="checkbox" data-k="effortSlider" />
        </div>

        <div class="op-section-cap">光学氛围与动效</div>
        <div class="op-row">
          <span class="op-label">输入框棱镜流光</span>
          <input class="op-switch" type="checkbox" data-k="prismRim" />
        </div>

        <div class="op-row">
          <span class="op-label">对话地平线呼吸光晕</span>
          <input class="op-switch" type="checkbox" data-k="convAura" />
        </div>

        <div class="op-row">
          <span class="op-label">对话矩阵字符波纹</span>
          <input class="op-switch" type="checkbox" data-k="convRipple" />
        </div>

        <div class="op-row">
          <span class="op-label">流式羽化 & 思考分隔线</span>
          <input class="op-switch" type="checkbox" data-k="streamChoreography" />
        </div>

        <div class="op-row">
          <span class="op-label">晶石徽标与底栏遥测条</span>
          <input class="op-switch" type="checkbox" data-k="telemetryBar" />
        </div>

        <div class="op-row">
          <span class="op-label">Compact 压缩顾问</span>
          <input class="op-switch" type="checkbox" data-k="compactAdvisor" />
        </div>

        <div class="op-row">
          <span class="op-label">物理阻尼动效</span>
          <select class="op-select" data-k="motionLevel">
            <option value="ultra">极速弹性 Ultra</option>
            <option value="standard">标准 Standard</option>
            <option value="subtle">轻柔 Subtle</option>
            <option value="off">关闭 Off</option>
          </select>
        </div>

        <div class="op-section-cap">像素桌宠与栖息地</div>
        <div class="op-row">
          <span class="op-label">像素宠物阵容</span>
          <select class="op-select" data-k="mascot">
            <option value="r:c1,w1">螃蟹 + 虎鲸（推荐）</option>
            <option value="r:c1,k1">螃蟹 + 小猫</option>
            <option value="r:c1,k1,d1,w1">四宠全家桶</option>
            <option value="r:c1,w1+m">螃蟹 + 虎鲸 + 迷你蟹</option>
            <option value="r:w1">仅小虎鲸</option>
            <option value="r:c1">仅小螃蟹</option>
            <option value="r:k1">仅小猫</option>
            <option value="r:d1">仅小龙</option>
            <option value="off">隐藏宠物</option>
          </select>
        </div>

        <div class="op-row">
          <span class="op-label">宠物停靠位置</span>
          <select class="op-select" data-k="mascotDock">
            <option value="composer">贴合输入框顶部</option>
            <option value="dock">固定主工作区底部</option>
            <option value="right">固定窗口右下角</option>
          </select>
        </div>

        <div class="op-row">
          <span class="op-label">栖息地小道具灯</span>
          <select class="op-select" data-k="habitatMode">
            <option value="auto">按早中晚自动切换</option>
            <option value="crystal">棱镜水晶（彩光）</option>
            <option value="starjar">星光瓶（彩光）</option>
            <option value="campfire">温暖篝火</option>
            <option value="lamp">桌面小台灯</option>
            <option value="coffee">热咖啡杯</option>
            <option value="vinyl">黑胶唱片</option>
          </select>
        </div>

        <div class="op-btn-grid">
          <button type="button" class="op-btn" data-act="periodic">打开元素周期表</button>
          <button type="button" class="op-btn" data-act="effort">打开推理水晶轨</button>
          <button type="button" class="op-btn" data-act="vial">打开实体试管</button>
          <button type="button" class="op-btn" data-act="feed">投喂像素宠物</button>
        </div>

        <div class="op-panel-credit" data-credit="gpl3" title="非官方社区适配项目，遵循 GPL-3.0-only 开源协议，与 RMvdesi 及 Stably AI 无官方背书关系">
          <span>Orca 非官方社区适配 · GPL-3.0-only</span>
          <span>上游致谢：Obsidian Prism (RMvdesi)</span>
        </div>
      </div>
    `;

    ctrlPanelEl = panel;
    ctrlFabEl = fab;
    syncControlPanelInputs();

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
        openVialPopover(doc.querySelector('.op-ctx-trigger') || doc.querySelector('.op-telemetry-strip') || fab, 'ctx');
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

    cleanups.push(() => {
      doc.removeEventListener('click', onDocClick, true);
      root.remove();
      ctrlPanelEl = null;
      ctrlFabEl = null;
    });
  }

  // --------------------------------------------------------------------------
  // 11. 统一挂载与高频响应监听
  // --------------------------------------------------------------------------
  mountStyleSheet();
  syncRootAttributes();

  if (G.__orcaPrismOpticsBridge?.createOpticsBridge) {
    opticsBridge = G.__orcaPrismOpticsBridge.createOpticsBridge({
      getConfig: () => config,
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

  if (config.enabled && config.prismRim) {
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
  syncPopupAvoidance();

  if (rimController) {
    rimController.mountNewBoxes?.();
    rimController.rescanNow?.();
  }

  let popObsTimer = 0;
  const popObserver = new MutationObserver((records) => {
    if (destroyed) return;
    // 忽略 Prism 自身浮层/舞台/光晕内部的 DOM 变化，杜绝自激循环
    let relevant = false;
    for (let i = 0; i < records.length; i += 1) {
      const t = records[i].target;
      const el = t && t.nodeType === 1 ? t : t?.parentElement;
      if (
        el &&
        el.closest?.(
          '#' + CTRL_ROOT_ID + ', #' + VIAL_POPOVER_ID + ', #' + MASCOT_STAGE_ID + ', #orca-prism-effort-popover, #orca-prism-aura-layer, #orca-prism-matrix-ripple-layer, #ag-prism-periodic-picker-root'
        )
      ) {
        continue;
      }
      relevant = true;
      break;
    }
    if (!relevant) return;
    if (popObsTimer) return;
    popObsTimer = setTimeout(() => {
      popObsTimer = 0;
      if (destroyed) return;
      syncPopupAvoidance();
      if (config.enabled) {
        const nextComposer = scanOrcaComposerBoxes();
        if (nextComposer !== currentComposerEl) {
          currentComposerEl = nextComposer;
          rimController?.mountNewBoxes?.();
          syncModelBadgeAndTelemetryStrip(currentComposerEl);
          if (vialPopoverEl?.getAttribute('data-open') === '1') renderVialPopoverData();
        }
        effortBridge?.sync?.(currentComposerEl);
        opticsBridge?.sync?.(currentComposerEl);
      }
    }, 60);
  });
  popObserver.observe(doc.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['aria-expanded', 'data-state'],
  });

  const syncTimer = setInterval(() => {
    if (destroyed || doc.hidden) return;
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
    if (!config.enabled) return;

    const nextComposer = scanOrcaComposerBoxes();
    if (nextComposer !== currentComposerEl) {
      currentComposerEl = nextComposer;
      rimController?.mountNewBoxes?.();
    }

    const liveData = collectLiveTelemetry(currentComposerEl);
    syncModelBadgeAndTelemetryStrip(currentComposerEl);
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
  }, 650);

  const onResizeOrScroll = () => {
    if (!destroyed) {
      positionMascotStage();
      syncPopupAvoidance();
    }
  };
  window.addEventListener('resize', onResizeOrScroll, { passive: true });
  doc.addEventListener('scroll', onResizeOrScroll, { passive: true, capture: true });

  cleanups.push(() => {
    if (popObsTimer) {
      clearTimeout(popObsTimer);
      popObsTimer = 0;
    }
    popObserver.disconnect();
    clearInterval(syncTimer);
    window.removeEventListener('resize', onResizeOrScroll);
    doc.removeEventListener('scroll', onResizeOrScroll, { capture: true });
  });

  // --------------------------------------------------------------------------
  // 12. 暴露给守护进程的热更新、遥测推送、调试断言与无损卸载钩子
  // --------------------------------------------------------------------------
  G.__orcaPrismVersion = VERSION;

  G.__orcaPrismPushTelemetry = (tel) => {
    if (destroyed || !tel || typeof tel !== 'object') return;
    mergeTelemetryPayload(tel);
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
        quotaRefreshState.error = String(state.error || '刷新失败，已保留上次快照');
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
        connectivityState.label = '检测中';
      }
    } else {
      clearTimeout(connectivityGuardTimer);
      connectivityGuardTimer = 0;
      connectivityState.checking = false;
      connectivityState.status = ['online', 'degraded', 'offline'].includes(state.status) ? state.status : 'offline';
      connectivityState.label =
        state.label ||
        (connectivityState.status === 'online' ? '已连接' : connectivityState.status === 'degraded' ? '波动中' : '已断连');
      connectivityState.checkedAt = Number(state.checkedAt) || Date.now();
      connectivityState.tooltip = String(state.tooltip || '');
      connectivityState.cloud = state.cloud || null;
      connectivityState.external = state.external || null;
      connectivityState.daemonOnline = state.daemonOnline !== false;
    }
    if (vialPopoverEl?.getAttribute('data-open') === '1') renderConnectivityChip();
  };

  G.__orcaPrismUpdateConfig = (nextCfg) => {
    if (destroyed || !nextCfg || typeof nextCfg !== 'object') return;
    const prevMascot = config.mascot;
    const prevEnabled = config.enabled;
    config = { ...config, ...nextCfg };
    applyAllChanges({
      rebuildMascot: config.mascot !== prevMascot || config.enabled !== prevEnabled,
    });
  };

  G.__orcaPrismDebug = {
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
        },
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
    openVial: () => openVialPopover(doc.querySelector('.op-ctx-trigger') || ctrlFabEl, 'ctx'),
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
      'data-orca-prism-surface',
      'data-orca-prism-popup-open',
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
    delete G.__orcaPrismUpdateConfig;
    delete G.__orcaPrismDebug;
    delete G.__orcaPrismTeardown;
    try {
      delete G.__agPrismTelemetry;
    } catch {}
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
