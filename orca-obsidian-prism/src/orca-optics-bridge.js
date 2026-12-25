// ============================================================================
// Orca Obsidian Prism — 对话光晕、矩阵波纹、流式编排与光学微交互桥接器
// 直接驱动上游：
//   - vendor/ripple-core.js（WebGL2/2D 地平线光晕 + 字符波纹场）
//   - vendor/conv-aura.js（对话呼吸光晕状态机光学曲线）
//   - vendor/model-glyph-crystal.js & vendor/animated-icons.js（品牌晶石徽标 + 微动效图标）
//   - CSS Custom Highlight API 丝绒流式文字羽化渐显（零 React DOM 侵入）
// ============================================================================
(function (G) {
  'use strict';

  const AURA_LAYER_ID = 'orca-prism-aura-layer';
  const TOP_SHEEN_ID = 'orca-prism-top-sheen';
  const RIPPLE_LAYER_ID = 'orca-prism-matrix-ripple-layer';
  const RIPPLE_HOST_ATTR = 'data-orca-prism-ripple-host';
  const CONV_RIPPLE_HTML_ATTR = 'data-ag-cs-conv-ripple';
  const HIGHLIGHT_NAMES = ['ag-stream-f0', 'ag-stream-f1', 'ag-stream-f2', 'ag-stream-f3', 'ag-stream-f4'];

  // 品牌晶石徽标矢量路径（逐字保留自上游 RMvdesi/obsidian-prism v1.0.9-beta.2 model-glyph-crystal.js 的 BRAND_PATHS，GPL-3.0-only）。
  // 上游 v1.0.9 为削减主包体积移除了 BRAND_PATHS，改用 Antigravity 原生 model-selector-icon；Orca 宿主没有原生品牌图标，
  // 因此由适配层自持这份路径表，保证 Claude / GPT / DeepSeek / 智谱徽标升级后不退化为空图标。
  const BRAND_GLYPH_PATHS = Object.freeze({
    gemini:
      'M24 12.024c-6.437.388-11.59 5.539-11.977 11.976h-.047C11.588 17.563 6.436 12.412 0 12.024v-.047C6.437 11.588 11.588 6.437 11.976 0h.047c.388 6.437 5.54 11.588 11.977 11.977z',
    claude:
      'm4.714 15.956l4.718-2.648l.079-.23l-.08-.128h-.23l-.79-.048l-2.695-.073l-2.337-.097l-2.265-.122l-.57-.121l-.535-.704l.055-.353l.48-.321l.685.06l1.518.104l2.277.157l1.651.098l2.447.255h.389l.054-.158l-.133-.097l-.103-.098l-2.356-1.596l-2.55-1.688l-1.336-.972l-.722-.491L2 6.223l-.158-1.008l.656-.722l.88.06l.224.061l.893.686l1.906 1.476l2.49 1.833l.364.304l.146-.104l.018-.072l-.164-.274l-1.354-2.446l-1.445-2.49l-.644-1.032l-.17-.619a3 3 0 0 1-.103-.729L6.287.133L6.7 0l.995.134l.42.364l.619 1.415L9.735 4.14l1.555 3.03l.455.898l.243.832l.09.255h.159V9.01l.127-1.706l.237-2.095l.23-2.695l.08-.76l.376-.91l.747-.492l.583.28l.48.685l-.067.444l-.286 1.851l-.558 2.903l-.365 1.942h.213l.243-.242l.983-1.306l1.652-2.064l.728-.82l.85-.904l.547-.431h1.032l.759 1.129l-.34 1.166l-1.063 1.347l-.88 1.142l-1.263 1.7l-.79 1.36l.074.11l.188-.02l2.853-.606l1.542-.28l1.84-.315l.832.388l.09.395l-.327.807l-1.967.486l-2.307.462l-3.436.813l-.043.03l.049.061l1.548.146l.662.036h1.62l3.018.225l.79.522l.473.638l-.08.485l-1.213.62l-1.64-.389l-3.825-.91l-1.31-.329h-.183v.11l1.093 1.068l2.003 1.81l2.508 2.33l.127.578l-.321.455l-.34-.049l-2.204-1.657l-.85-.747l-1.925-1.62h-.127v.17l.443.649l2.343 3.521l.122 1.08l-.17.353l-.607.213l-.668-.122l-1.372-1.924l-1.415-2.168l-1.141-1.943l-.14.08l-.674 7.254l-.316.37l-.728.28l-.607-.461l-.322-.747l.322-1.476l.388-1.924l.316-1.53l.285-1.9l.17-.632l-.012-.042l-.14.018l-1.432 1.967l-2.18 2.945l-1.724 1.845l-.413.164l-.716-.37l.066-.662l.401-.589l2.386-3.036l1.439-1.882l.929-1.086l-.006-.158h-.055L4.138 18.56l-1.13.146l-.485-.456l.06-.746l.231-.243l1.907-1.312Z',
    openai:
      'M20.562 10.188c.25-.688.313-1.376.25-2.063c-.062-.687-.312-1.375-.625-2c-.562-.937-1.375-1.687-2.312-2.125c-1-.437-2.063-.562-3.125-.312c-.5-.5-1.063-.938-1.688-1.25S11.687 2 11 2a5.17 5.17 0 0 0-3 .938c-.875.624-1.5 1.5-1.813 2.5c-.75.187-1.375.5-2 .875c-.562.437-1 1-1.375 1.562c-.562.938-.75 2-.625 3.063a5.44 5.44 0 0 0 1.25 2.874a4.7 4.7 0 0 0-.25 2.063c.063.688.313 1.375.625 2c.563.938 1.375 1.688 2.313 2.125c1 .438 2.062.563 3.125.313c.5.5 1.062.937 1.687 1.25S12.312 22 13 22a5.17 5.17 0 0 0 3-.937c.875-.625 1.5-1.5 1.812-2.5a4.54 4.54 0 0 0 1.938-.875c.562-.438 1.062-.938 1.375-1.563c.562-.937.75-2 .625-3.062c-.125-1.063-.5-2.063-1.188-2.876m-7.5 10.5c-1 0-1.75-.313-2.437-.875c0 0 .062-.063.125-.063l4-2.312a.5.5 0 0 0 .25-.25a.57.57 0 0 0 .062-.313V11.25l1.688 1v4.625a3.685 3.685 0 0 1-3.688 3.813M5 17.25c-.438-.75-.625-1.625-.438-2.5c0 0 .063.063.125.063l4 2.312a.56.56 0 0 0 .313.063c.125 0 .25 0 .312-.063l4.875-2.812v1.937l-4.062 2.375A3.7 3.7 0 0 1 7.312 19c-1-.25-1.812-.875-2.312-1.75M3.937 8.563a3.8 3.8 0 0 1 1.938-1.626v4.751c0 .124 0 .25.062.312a.5.5 0 0 0 .25.25l4.875 2.813l-1.687 1l-4-2.313a3.7 3.7 0 0 1-1.75-2.25c-.25-.937-.188-2.062.312-2.937M17.75 11.75l-4.875-2.812l1.687-1l4 2.312c.625.375 1.125.875 1.438 1.5s.5 1.313.437 2.063a3.7 3.7 0 0 1-.75 1.937c-.437.563-1 1-1.687 1.25v-4.75c0-.125 0-.25-.063-.312c0 0-.062-.126-.187-.188m1.687-2.5s-.062-.062-.125-.062l-4-2.313c-.125-.062-.187-.062-.312-.062s-.25 0-.313.062L9.812 9.688V7.75l4.063-2.375c.625-.375 1.312-.5 2.062-.5c.688 0 1.375.25 2 .688c.563.437 1.063 1 1.313 1.625s.312 1.375.187 2.062m-10.5 3.5l-1.687-1V7.063c0-.688.187-1.438.562-2C8.187 4.438 8.75 4 9.375 3.688a3.37 3.37 0 0 1 2.062-.313c.688.063 1.375.375 1.938.813c0 0-.063.062-.125.062l-4 2.313a.5.5 0 0 0-.25.25c-.063.125-.063.187-.063.312zm.875-2L12 9.5l2.187 1.25v2.5L12 14.5l-2.188-1.25z',
    zcode:
      'M12.082 4.2L10.383 6.503H3.149L4.847 4.2zM20.778 17.497L19.081 19.8H11.872L13.568 17.497zM21.36 4.2L9.866 19.8H2.64L14.134 4.2z',
    deepseek:
      'M22 5c0 0-1 1-1 1-1 0-2 1-2 1 0-1-1-1-1-1-1 0-1-1-2-2 0 0-1 1-1 2 0 1 1 2 2 3 0 0-1 0-2 0-1-1-1-2-2-2 0 0-1-2-1-2 1 0-2 0-3 0 0 0-2 0-3 0-1 0-3 1-4 2 0 2-1 4 0 6 0 2 1 3 3 5 1 1 3 2 5 2 2-1 3-1 5-2 0 0 1 0 1 0 1 0 1 0 2 0 0 0-1-1-2-1 1-2 3-3 3-7 0 0 1-1 2-1 1-1 2-2 2-3 0 0 0 0 0-1zM12 17c-2-1-3-2-3-2-1 0 0 2 0 2 0 0-2 0-2 0-1 0-2-1-3-3-1-1-1-2-1-4 0 0 1 0 2 0 1 0 3 1 4 2 1 1 2 2 2 3 1 1 2 2 2 2 1 1-1 1-1 1zM12.5 11.6a.3.3 0 1 1 .6 0 .3.3 0 1 1-.6 0z',
  });
  // 上游 v1.0.9 周期表（host-bridge / periodic-2d-view / periodic-picker）以该 testid 识别模型按钮并把迷你键帽插在其后。
  const MODEL_ICON_TESTID = 'model-selector-icon';
  const BRAND_FILL = Object.freeze({
    light: Object.freeze({ claude: '#C25934', openai: '#475569', deepseek: '#2563EB', zcode: '#6D28D9', gemini: '#2563EB' }),
    dark: Object.freeze({ claude: '#D97757', openai: '#CBD5E1', deepseek: '#669DF6', zcode: '#A58AF8', gemini: '#669DF6' }),
  });

  /**
   * 生成模型按钮 / 下拉行使用的官方品牌晶石徽标（纯函数，便于单测）。
   * Gemini / Antigravity / 编排器沿用上游 animated-icons 四色星芒；其余品牌使用本地路径表。
   */
  function buildOfficialGlyph(rawLabel, size = 14, htmlEl = null) {
    const mg = G.__agPrismModelGlyphCrystal;
    const ai = G.__agAnimatedIcons;
    const info = mg?.parseModelLabelInfo ? mg.parseModelLabelInfo(rawLabel) : { brand: 'gemini', tier: 'high', isOrchestrator: false };
    const isMono = htmlEl?.getAttribute?.('data-ag-cs-accent') === 'mono';
    const isLight = htmlEl?.getAttribute?.('data-ag-cs-theme') === 'light';

    if ((info.brand === 'gemini' || info.brand === 'antigravity' || info.isOrchestrator) && ai?.renderGoogleSparkOrbitSvg) {
      return {
        brand: info.brand,
        tier: info.tier || 'high',
        html: ai.renderGoogleSparkOrbitSvg({ size, tier: info.tier || 'high', monochrome: isMono, className: 'op-official-glyph-svg' }),
      };
    }
    const pathD = BRAND_GLYPH_PATHS[info.brand] || BRAND_GLYPH_PATHS.gemini;
    const fillMap = isLight ? BRAND_FILL.light : BRAND_FILL.dark;
    const fill = isMono ? 'currentColor' : fillMap[info.brand] || 'currentColor';
    return {
      brand: info.brand,
      tier: info.tier || 'default',
      html: `<svg class="op-official-glyph-svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="${pathD}" fill="${fill}" fill-rule="evenodd"/></svg>`,
    };
  }

  function createOpticsBridge({ getConfig, isDarkTheme, isWarmTheme } = {}) {
    const doc = document;
    const html = doc.documentElement;
    let destroyed = false;

    const getCfg = () => (typeof getConfig === 'function' ? getConfig() : null) || {};
    const isActive = () => Boolean(getCfg().enabled);
    const isMotionOff = () => !isActive() || getCfg().motionLevel === 'off';

    // ------------------------------------------------------------------------
    // 1. 底部光学地平线光晕（驱动上游 WebGL2/2D mountBrandHorizonGlow + conv-aura 光学状态机）
    // ------------------------------------------------------------------------
    let auraLayer = null;
    let auraCanvas = null;
    let topSheen = null;
    let horizonGlow = null;
    let auraResizeObs = null;
    let auraObservedPane = null;
    let auraBox = '';
    let auraLastDraw = -Infinity;
    let auraGapMs = 0;
    let auraPending = false;
    let auraPhase = 'idle';
    let auraWasRunning = false;
    // 注入时窗口可能本来就没有焦点（用户在别的程序里），此时不会再收到 blur 事件，须按真实焦点初始化
    let winBlurred = typeof doc.hasFocus === 'function' ? !doc.hasFocus() : false;
    // 焦点在页内 iframe 时 window 也会 blur，但用户仍在看 Orca：文字羽化照常
    const isAway = () => winBlurred && !(typeof doc.hasFocus === 'function' && doc.hasFocus());
    // 光晕动画时钟：失焦暂停期间不走表，回到窗口时从停下的那一刻接着动，不跳相位
    let auraClockSkew = 0;
    let auraFrozenAt = winBlurred ? performance.now() : 0;
    const auraNow = (now = performance.now()) => (auraFrozenAt || now) - auraClockSkew;
    let auraPhaseAt = auraNow();
    const opticsBuf = { strength: 0.4, reach: 0.5, prism: 0.3, surge: 0, speed: 0.7, semantic: 'none', frameMs: 42 };

    function resolveSpectrumName() {
      const acc = getCfg().accentTone || 'follow';
      if (acc !== 'follow') return acc;
      const preset = html.getAttribute('data-ag-cs-palette') || 'obsidian';
      if (preset === 'warm' || html.getAttribute('data-ag-cs-light-preset') === 'alabaster' || isWarmTheme?.()) {
        return 'warm';
      }
      return 'default';
    }

    function unmountHorizonAura() {
      auraPending = false;
      auraResizeObs?.disconnect();
      auraResizeObs = null;
      auraObservedPane = null;
      auraBox = '';
      try {
        horizonGlow?.dispose?.();
      } catch {}
      horizonGlow = null;
      auraLayer?.remove();
      topSheen?.remove();
      auraLayer = null;
      auraCanvas = null;
      topSheen = null;
    }

    function mountHorizonAura() {
      if (!isActive()) {
        unmountHorizonAura();
        return;
      }
      if (auraLayer && auraLayer.isConnected) return;
      auraLayer = doc.createElement('div');
      auraLayer.id = AURA_LAYER_ID;
      auraLayer.setAttribute('aria-hidden', 'true');
      auraLayer.setAttribute('data-orca-prism-ignore', '1');

      auraCanvas = doc.createElement('canvas');
      auraCanvas.id = 'orca-prism-aura-canvas';
      auraLayer.appendChild(auraCanvas);

      topSheen = doc.createElement('div');
      topSheen.id = TOP_SHEEN_ID;
      topSheen.setAttribute('aria-hidden', 'true');
      topSheen.setAttribute('data-orca-prism-ignore', '1');

      doc.body.appendChild(auraLayer);
      doc.body.appendChild(topSheen);

      const core = G.__agCsRippleCore;
      if (core && typeof core.mountBrandHorizonGlow === 'function') {
        try {
          horizonGlow = core.mountBrandHorizonGlow(auraCanvas, {
            width: Math.max(320, window.innerWidth),
            height: Math.max(200, auraLayer.clientHeight || 280),
            dpr: Math.min(1.5, window.devicePixelRatio || 1),
            // v1.0.9 新增 conv 对话聚焦分支（computeHorizonUniforms 的 convMode）；显式关闭以保持升级前观感且不依赖类名推断。
            conv: false,
          });
        } catch {
          horizonGlow = null;
        }
      }
      kickAura();
    }

    // 只在对话面板尺寸变化、窗口缩放和同步时重新布局；绘制循环里不再逐帧读几何、写样式
    function layoutAuraLayer() {
      if (!auraLayer) return;
      const pane = G.__orcaPrismHostBridge?.findVisibleChatPane?.(doc) || null;
      if (pane !== auraObservedPane) {
        auraResizeObs?.disconnect();
        auraResizeObs = null;
        auraObservedPane = pane;
        if (pane && typeof ResizeObserver === 'function') {
          auraResizeObs = new ResizeObserver(() => {
            if (!destroyed) layoutAuraLayer();
          });
          auraResizeObs.observe(pane);
        }
      }
      const r = pane ? pane.getBoundingClientRect() : null;
      const fit = Boolean(r && r.width >= 320 && r.height >= 240);
      const dpr = Math.min(1.5, window.devicePixelRatio || 1);
      const box = `${fit ? `${Math.round(r.left)}|${Math.round(r.width)}` : 'full'}|${window.innerWidth}|${window.innerHeight}|${dpr}`;
      if (box === auraBox) return;
      auraBox = box;
      auraLayer.style.left = fit ? `${Math.round(r.left)}px` : '0';
      auraLayer.style.width = fit ? `${Math.round(r.width)}px` : 'auto';
      auraLayer.style.right = fit ? 'auto' : '0';
      const w = Math.max(120, Math.round(auraLayer.clientWidth || window.innerWidth));
      const h = Math.max(120, Math.round(auraLayer.clientHeight || 260));
      if (horizonGlow) {
        const pw = auraCanvas.width;
        const ph = auraCanvas.height;
        horizonGlow.resize(w, h, dpr);
        // 画布换尺寸会清空内容：暂停状态下补画一帧，避免光晕留白
        if (auraCanvas.width !== pw || auraCanvas.height !== ph) kickAura();
      } else if (auraCanvas) {
        const pw = Math.max(1, Math.floor(w * 0.5));
        const ph = Math.max(1, Math.floor(h * 0.5));
        if (auraCanvas.width !== pw || auraCanvas.height !== ph) {
          auraCanvas.width = pw;
          auraCanvas.height = ph;
        }
      }
    }

    function setAgentRunning(running) {
      const next = Boolean(running);
      const now = auraNow();
      if (next && !auraWasRunning) {
        auraPhase = 'start';
        auraPhaseAt = now;
        auraWasRunning = true;
        kickAura();
      } else if (!next && auraWasRunning) {
        auraPhase = 'complete';
        auraPhaseAt = now;
        auraWasRunning = false;
        kickAura();
      }
    }

    const setDisplay = (el, value) => {
      if (el && el.style.display !== value) el.style.display = value;
    };

    /**
     * 绘制一帧光晕，返回距下一帧的间隔；返回 -1 表示画完这一帧后停下（关闭 / 失焦 / 隐藏 / 动效关闭）
     */
    function drawAuraFrame(rafNow) {
      if (destroyed || !auraLayer) return -1;
      const cfg = getCfg();
      const amb = Number(cfg.ambientIntensity ?? 1);
      const show = Boolean(cfg.enabled) && cfg.convAura !== false && amb > 0.01;
      const wasHidden = auraLayer.style.display === 'none';
      setDisplay(auraLayer, show ? 'block' : 'none');
      if (show && wasHidden) {
        // 隐藏期间量不到真实尺寸，重新显示时强制布局一次
        auraBox = '';
        layoutAuraLayer();
      }
      setDisplay(topSheen, Boolean(cfg.enabled) && amb > 0.01 ? 'block' : 'none');
      if (!show) return -1;
      const now = auraNow(rafNow);

      // 推进阶段状态机
      if (auraPhase === 'start' && now - auraPhaseAt >= 1150) {
        auraPhase = auraWasRunning ? 'running' : 'idle';
        auraPhaseAt = now;
      } else if (auraPhase === 'complete' && now - auraPhaseAt >= 1400) {
        auraPhase = 'idle';
        auraPhaseAt = now;
      }

      const dark = typeof isDarkTheme === 'function' ? isDarkTheme() : true;
      const styleMode = cfg.auraStyle || 'vivid';
      if (G.__agPrismConvAura?.computeConvAuraOptics) {
        G.__agPrismConvAura.computeConvAuraOptics(auraPhase, auraPhaseAt, now, dark, auraWasRunning, opticsBuf, styleMode);
      } else {
        opticsBuf.strength = auraWasRunning ? 0.72 : 0.48;
        opticsBuf.reach = auraWasRunning ? 0.82 : 0.62;
        opticsBuf.prism = auraWasRunning ? 0.85 : 0.52;
        opticsBuf.surge = auraWasRunning ? 0.12 : 0;
        opticsBuf.speed = auraWasRunning ? 1.45 : 0.65;
        opticsBuf.frameMs = 34;
      }

      const motionOff = isMotionOff();
      if (horizonGlow) {
        horizonGlow.draw(now, {
          dark,
          strength: Math.min(1, opticsBuf.strength),
          reach: opticsBuf.reach,
          prism: opticsBuf.prism,
          surge: opticsBuf.surge,
          speed: motionOff ? 0 : opticsBuf.speed,
          spectrum: resolveSpectrumName(),
          semantic: opticsBuf.semantic || 'none',
          ambientIntensity: amb,
          still: motionOff,
          continuous: !motionOff,
        });
      }
      return doc.hidden || winBlurred || motionOff ? -1 : Math.max(24, opticsBuf.frameMs || 36);
    }

    function kickAura() {
      if (destroyed || !auraLayer) return;
      auraPending = true;
      auraGapMs = 0;
      auraLastDraw = -Infinity;
      opticsPacer.kick();
    }

    /**
     * 光晕与波纹共用一个节拍器：两者都有各自的绘制间隔，没有到点就整体睡眠；
     * 光晕若会在下一次波纹绘制之前到点，就并到当前帧一起画，少出一次屏
     */
    function stepOptics(now) {
      let next = Infinity;
      let ripplePeriod = 0;
      if (rippleLive) {
        ripplePeriod = stepMatrixRipple(now);
        if (ripplePeriod < 0) rippleLive = false;
        else next = ripplePeriod;
      }
      if (auraPending) {
        const since = now - auraLastDraw;
        const slack = rippleLive && ripplePeriod > 0 ? Math.min(ripplePeriod, auraGapMs * 0.4) : 0.5;
        if (since >= auraGapMs - slack) {
          auraLastDraw = now;
          auraGapMs = drawAuraFrame(now);
          if (auraGapMs < 0) auraPending = false;
          else next = Math.min(next, auraGapMs);
        } else {
          next = Math.min(next, auraGapMs - since);
        }
      }
      return next === Infinity ? -1 : next;
    }
    const opticsPacer = G.__orcaPrismRenderScheduler.createFramePacer(stepOptics);

    // ------------------------------------------------------------------------
    // 2. 对话背景矩阵字符波纹（1:1 复刻上游 ripple-core.js + home-ripple-host.js）
    // ------------------------------------------------------------------------
    let rippleHostEl = null;
    let rippleHostInPane = false;
    let rippleLayer = null;
    let rippleCanvas = null;
    let rippleResizeObs = null;
    let glyphField = null;
    let waveField = null;
    let rippleCols = 0;
    let rippleRows = 0;
    let rippleDpr = 0;
    // 波纹是否挂在共用节拍器上
    let rippleLive = false;
    let rippleHostDark = null;
    let rippleLastStepMs = 0;
    let rippleLastDrawMs = 0;
    let rippleAnimTime = 0;
    let rippleDrawCount = 0;
    let rippleTokens = null;
    let rippleTokensKey = '';
    let rippleRecoverCount = 0;
    let rippleRecoverTimer = 0;
    let ripplePrefer2D = false;
    let rippleBurstPending = false;
    const cursorAura = { x: 0, y: 0, active: false, f: 0, lastMoveAt: 0, wakeAt: 0 };
    const pointerTrack = { lx: null, ly: null, lastAt: 0, carry: 0 };
    const auraUniform = { x: 0, y: 0, radius: 230, strength: 0, active: false };

    function isIgnoredRippleTarget(target, isPress) {
      if (!target || !target.closest) return false;
      if (
        target.closest(
          '#orca-prism-ctrl-root, #orca-prism-vial-popover, #orca-prism-effort-popover, #ag-prism-periodic-picker-root, #orca-prism-mascot-stage, [role="dialog"], [role="menu"], [role="listbox"], [data-radix-popper-content-wrapper]'
        )
      ) {
        return true;
      }
      if (!isPress) return false;
      return Boolean(
        target.closest(
          'button, a, input, textarea, select, label, summary, [contenteditable="true"], [data-lexical-editor="true"], .native-chat-composer-card, .pane-title-bar, [role="button"], [role="textbox"], [role="menuitem"], [role="tab"], [role="switch"]'
        )
      );
    }

    function findRippleHostPane(composerEl) {
      const isVis = (el) => {
        if (!el || !el.isConnected) return false;
        const r = el.getBoundingClientRect?.();
        if (!r || r.width < 200 || r.height < 160) return false;
        const cs = getComputedStyle(el);
        return cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) > 0.05;
      };
      if (composerEl?.isConnected) {
        const ownPane = composerEl.closest?.('.native-chat-appearance');
        if (isVis(ownPane)) return { host: ownPane, inPane: true };
      }
      let bestPane = null;
      let bestArea = 0;
      for (const p of doc.querySelectorAll('.native-chat-appearance')) {
        if (!isVis(p)) continue;
        const r = p.getBoundingClientRect();
        const area = r.width * r.height;
        if (area > bestArea) {
          bestArea = area;
          bestPane = p;
        }
      }
      if (bestPane) return { host: bestPane, inPane: true };

      // 兼容空会话页或其它未挂载 .native-chat-appearance 的主工作区容器
      let bestIso = null;
      let bestIsoArea = 0;
      for (const el of doc.querySelectorAll('.isolate')) {
        if (!isVis(el)) continue;
        if (el.closest('aside, nav, [data-worktree-sidebar], .worktree-sidebar-scrollbar')) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 300 || r.height < 220) continue;
        const area = r.width * r.height;
        if (area > bestIsoArea) {
          bestIsoArea = area;
          bestIso = el;
        }
      }
      if (bestIso) return { host: bestIso, inPane: true };
      return { host: doc.body, inPane: false };
    }

    function parseRenderedBgRgb(colorStr) {
      if (!colorStr || colorStr === 'transparent') return null;
      const rgbMatch = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i.exec(colorStr.trim());
      if (rgbMatch) {
        const aRaw = rgbMatch[4];
        const a = aRaw === undefined ? 1 : aRaw.endsWith('%') ? parseFloat(aRaw) / 100 : parseFloat(aRaw);
        if (!Number.isFinite(a) || a < 0.35) return null;
        return [Number(rgbMatch[1]) / 255, Number(rgbMatch[2]) / 255, Number(rgbMatch[3]) / 255];
      }
      const srgbMatch = /^color\(\s*srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+%?))?\s*\)$/i.exec(colorStr.trim());
      if (srgbMatch) {
        const aRaw = srgbMatch[4];
        const a = aRaw === undefined ? 1 : aRaw.endsWith('%') ? parseFloat(aRaw) / 100 : parseFloat(aRaw);
        if (!Number.isFinite(a) || a < 0.35) return null;
        return [Number(srgbMatch[1]), Number(srgbMatch[2]), Number(srgbMatch[3])];
      }
      return null;
    }

    // 宿主底色明暗只在同步 / 换主题时重新读取（见 syncMatrixRipple 与 refresh），绘制帧内直接用上次结果
    function detectHostSurfaceDark(fallbackDark) {
      if (rippleHostDark !== null) return rippleHostDark;
      rippleHostDark = readHostSurfaceDark(fallbackDark);
      return rippleHostDark;
    }

    function readHostSurfaceDark(fallbackDark) {
      let cur = rippleHostEl;
      for (let depth = 0; cur && depth < 4 && cur !== doc; depth += 1, cur = cur.parentElement) {
        try {
          const rgb = parseRenderedBgRgb(getComputedStyle(cur).backgroundColor);
          if (rgb) {
            const lum = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
            return lum < 0.5;
          }
        } catch {}
      }
      return Boolean(fallbackDark);
    }

    function sampleRippleTokens(dark, spectrumName) {
      const cssThemeDark = html.getAttribute('data-ag-cs-theme') !== 'light';
      const key = `${dark ? 'd' : 'l'}|${cssThemeDark ? 'd' : 'l'}|${spectrumName}|${html.getAttribute('data-ag-cs-palette') || ''}|${
        html.getAttribute('data-ag-cs-light-preset') || ''
      }|${html.getAttribute('data-ag-cs-accent') || ''}`;
      if (rippleTokens && rippleTokensKey === key) return rippleTokens;
      const core = G.__agCsRippleCore;
      const fallbackInk = dark ? [146, 148, 156] : [82, 98, 126];
      const fallbackWave = dark
        ? [214, 218, 228]
        : spectrumName === 'mono'
        ? [51, 65, 85]
        : spectrumName === 'iris'
        ? [124, 58, 237]
        : spectrumName === 'amber'
        ? [217, 119, 6]
        : spectrumName === 'warm'
        ? [194, 89, 52]
        : [37, 99, 235];
      let ink = fallbackInk;
      let wave = fallbackWave;
      let fontFamily = 'ui-monospace, "Cascadia Code", Consolas, monospace';
      try {
        const cs = getComputedStyle(rippleCanvas || rippleHostEl || html);
        if (cssThemeDark === dark) {
          ink = core?.parseCssColorToRgb?.(cs.getPropertyValue('--ag-cs-ripple-ink')) || fallbackInk;
          wave = core?.parseCssColorToRgb?.(cs.getPropertyValue('--ag-cs-ripple-wave')) || fallbackWave;
        }
        const mono = cs.getPropertyValue('--font-mono').trim();
        if (mono) fontFamily = mono;
      } catch {}
      rippleTokens = { ink, wave, dark, fontFamily };
      rippleTokensKey = key;
      return rippleTokens;
    }

    function buildRipplePalette(nowMs) {
      const cfg = getCfg();
      const fallbackDark = typeof isDarkTheme === 'function' ? isDarkTheme() : true;
      const dark = detectHostSurfaceDark(fallbackDark);
      const spectrum = resolveSpectrumName();
      const amb = Math.max(0, Math.min(1, Number(cfg.ambientIntensity ?? 1)));
      const tok = sampleRippleTokens(dark, spectrum);

      if (cursorAura.active && cursorAura.lastMoveAt > 0) {
        const age = Math.max(0, nowMs - cursorAura.lastMoveAt);
        if (age >= 1200) {
          cursorAura.active = false;
          cursorAura.f = 0;
        } else {
          const u = age <= 750 ? 1 : (1200 - age) / 450;
          const wakeRamp =
            cursorAura.wakeAt && nowMs - cursorAura.wakeAt < 180
              ? Math.max(0.15, Math.min(1, (nowMs - cursorAura.wakeAt) / 180))
              : 1;
          cursorAura.f = u * u * (3 - 2 * u) * wakeRamp;
        }
      }
      const auraOn = Boolean(cursorAura.active && cursorAura.f > 0.005 && amb > 0.001);
      auraUniform.x = auraOn ? cursorAura.x : 0;
      auraUniform.y = auraOn ? cursorAura.y : 0;
      auraUniform.radius = 230;
      auraUniform.strength = auraOn ? amb * cursorAura.f : 0;
      auraUniform.active = auraOn;

      return {
        ink: tok.ink,
        wave: tok.wave,
        dark,
        fontFamily: tok.fontFamily,
        conv: true,
        alphaScale: amb <= 0.001 ? 0 : dark ? 0.85 : 0.76,
        nebulaLiftScale: 0.75,
        auraLiftScale: dark ? 0.75 : 0.65,
        prismStrength: amb * (spectrum === 'mono' ? 0.45 : 1),
        ambientIntensity: amb,
        spectrum,
        nebula: amb <= 0.001 ? false : undefined,
        aura: auraUniform,
        auraPhase: (nowMs || 0) * 0.0006,
      };
    }

    function kickMatrixRipple() {
      if (destroyed || !glyphField || !waveField || !rippleLayer?.isConnected || doc.hidden) return;
      if (!rippleLive) {
        rippleLive = true;
        rippleLastStepMs = performance.now();
      }
      opticsPacer.kick();
    }

    const onRipplePointerMove = (ev) => {
      if (destroyed || !glyphField || !waveField || !rippleCanvas || !rippleLayer?.isConnected || isMotionOff()) return;
      if (doc.hidden) return;
      if (isIgnoredRippleTarget(ev.target, false)) return;
      const r = rippleCanvas.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const x = ev.clientX - r.left;
      const y = ev.clientY - r.top;
      if (x < 0 || y < 0 || x > r.width || y > r.height) {
        pointerTrack.lx = pointerTrack.ly = null;
        pointerTrack.carry = 0;
        if (cursorAura.active) {
          cursorAura.active = false;
          glyphField.invalidate?.();
        }
        return;
      }
      const now = performance.now();
      const core = G.__agCsRippleCore;
      const CW = core?.RIPPLE?.cellWidth || 7;
      const CH = core?.RIPPLE?.cellHeight || 15;
      if (pointerTrack.lx !== null && pointerTrack.ly !== null && now - pointerTrack.lastAt >= 16) {
        const dist = Math.hypot(x - pointerTrack.lx, y - pointerTrack.ly);
        const spd = dist / Math.max(0.004, (now - pointerTrack.lastAt) / 1000);
        if (spd >= 180) {
          pointerTrack.carry += dist;
          if (pointerTrack.carry >= 36) {
            pointerTrack.carry = Math.min(18, pointerTrack.carry - 36);
            try {
              waveField.skimmer?.(Math.floor(x / CW), Math.floor(y / CH), Math.max(0.08, Math.min(1, (spd - 180) / 1600)));
            } catch {}
          }
        } else {
          pointerTrack.carry *= 0.85;
        }
        pointerTrack.lx = x;
        pointerTrack.ly = y;
        pointerTrack.lastAt = now;
      } else if (pointerTrack.lx === null) {
        pointerTrack.lx = x;
        pointerTrack.ly = y;
        pointerTrack.lastAt = now;
      }
      if (!cursorAura.active) cursorAura.wakeAt = now;
      cursorAura.x = x;
      cursorAura.y = y;
      cursorAura.active = true;
      cursorAura.lastMoveAt = now;
      kickMatrixRipple();
    };

    const onRipplePointerLeave = () => {
      pointerTrack.lx = pointerTrack.ly = null;
      pointerTrack.carry = 0;
      if (cursorAura.active) {
        cursorAura.active = false;
        glyphField?.invalidate?.();
      }
    };

    const onRippleHostPointerDown = (ev) => {
      if (ev.button !== 0 || destroyed || !glyphField || !waveField || !rippleCanvas || !rippleLayer?.isConnected || isMotionOff()) {
        return;
      }
      if (isIgnoredRippleTarget(ev.target, true)) return;
      const r = rippleCanvas.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const x = ev.clientX - r.left;
      const y = ev.clientY - r.top;
      if (x < 0 || y < 0 || x > r.width || y > r.height) return;
      const core = G.__agCsRippleCore;
      const CW = core?.RIPPLE?.cellWidth || 7;
      const CH = core?.RIPPLE?.cellHeight || 15;
      try {
        waveField.disturb?.(Math.floor(x / CW), Math.floor(y / CH));
      } catch {}
      const now = performance.now();
      cursorAura.x = x;
      cursorAura.y = y;
      cursorAura.active = true;
      cursorAura.lastMoveAt = now;
      cursorAura.wakeAt = now;
      glyphField.invalidate?.();
      kickMatrixRipple();
    };

    function detachRippleHost() {
      if (rippleResizeObs) {
        try {
          rippleResizeObs.disconnect();
        } catch {}
        rippleResizeObs = null;
      }
      if (rippleHostEl) {
        rippleHostEl.removeEventListener('pointermove', onRipplePointerMove);
        rippleHostEl.removeEventListener('pointerleave', onRipplePointerLeave);
        rippleHostEl.removeEventListener('pointerdown', onRippleHostPointerDown);
        rippleHostEl.removeAttribute(RIPPLE_HOST_ATTR);
        rippleHostEl = null;
        rippleHostInPane = false;
      }
      for (const staleHost of doc.querySelectorAll(`[${RIPPLE_HOST_ATTR}]`)) {
        staleHost.removeAttribute(RIPPLE_HOST_ATTR);
      }
    }

    function disposeMatrixRipple() {
      rippleLive = false;
      rippleHostDark = null;
      if (rippleRecoverTimer) {
        clearTimeout(rippleRecoverTimer);
        rippleRecoverTimer = 0;
      }
      try {
        glyphField?.dispose?.();
      } catch {}
      glyphField = null;
      waveField = null;
      rippleLayer?.remove();
      rippleLayer = null;
      rippleCanvas = null;
      detachRippleHost();
      html.removeAttribute(CONV_RIPPLE_HTML_ATTR);
      rippleCols = 0;
      rippleRows = 0;
      rippleDpr = 0;
      rippleLastStepMs = 0;
      rippleLastDrawMs = 0;
      rippleTokens = null;
      rippleTokensKey = '';
      rippleBurstPending = false;
      cursorAura.active = false;
      cursorAura.f = 0;
      pointerTrack.lx = pointerTrack.ly = null;
      pointerTrack.carry = 0;
    }

    function createFreshRippleCanvas() {
      const cv = doc.createElement('canvas');
      cv.className = 'op-matrix-ripple-canvas';
      cv.setAttribute('aria-hidden', 'true');
      return cv;
    }

    function scheduleRippleContextRecover() {
      if (destroyed || rippleRecoverTimer || rippleRecoverCount >= 3) return;
      rippleRecoverTimer = setTimeout(() => {
        rippleRecoverTimer = 0;
        if (destroyed || !rippleLayer?.isConnected) return;
        rippleRecoverCount += 1;
        ripplePrefer2D = rippleRecoverCount >= 2;
        try {
          glyphField?.dispose?.(true);
        } catch {}
        glyphField = null;
        waveField = null;
        rippleCols = 0;
        rippleRows = 0;
        if (rippleCanvas) {
          const fresh = createFreshRippleCanvas();
          rippleCanvas.replaceWith(fresh);
          rippleCanvas = fresh;
        }
        syncMatrixRipple();
      }, 60);
    }

    function drawMatrixRippleFrame(now, forceDraw = false) {
      if (destroyed || !glyphField || !waveField || !rippleLayer?.isConnected || doc.hidden) return false;
      // 静置时约 42ms 画一次，高于旧的 50ms 封顶会让动画时间变慢，因此放宽到 120ms（波场自带子步长，不受影响）
      const dtSec = rippleLastStepMs > 0 ? Math.min(0.12, Math.max(0, (now - rippleLastStepMs) / 1000)) : 0.016;
      rippleLastStepMs = now;
      rippleAnimTime = rippleAnimTime ? rippleAnimTime + dtSec * 1000 : now;
      try {
        waveField.advance?.(dtSec, 12);
      } catch {}
      const pal = buildRipplePalette(rippleAnimTime);
      try {
        if (forceDraw) glyphField.invalidate?.();
        glyphField.draw?.(rippleAnimTime, pal, false);
        rippleLastDrawMs = now;
        rippleDrawCount += 1;
        return true;
      } catch {
        return false;
      }
    }

    function syncMatrixRipple(composerEl, { triggerBurst = false } = {}) {
      const cfg = getCfg();
      const want =
        Boolean(cfg.enabled) && Boolean(cfg.convRipple) && Number(cfg.ambientIntensity ?? 1) > 0.01 && !isMotionOff();
      if (!want) {
        if (rippleLayer || rippleHostEl || html.hasAttribute(CONV_RIPPLE_HTML_ATTR)) disposeMatrixRipple();
        return;
      }

      const core = G.__agCsRippleCore;
      if (!core || typeof core.createGlyphField !== 'function' || typeof core.createWaveField !== 'function') return;

      const resolved = findRippleHostPane(composerEl);
      const targetHost = resolved.host;
      if (!targetHost || !targetHost.isConnected) return;

      const wasMounted = Boolean(glyphField && rippleLayer?.isConnected);
      const hostChanged = rippleHostEl !== targetHost || !rippleLayer?.isConnected;

      if (hostChanged) {
        detachRippleHost();
        if (!rippleLayer) {
          rippleLayer = doc.createElement('div');
          rippleLayer.id = RIPPLE_LAYER_ID;
          rippleLayer.setAttribute('aria-hidden', 'true');
          rippleLayer.setAttribute('data-orca-prism-ignore', '1');
          rippleCanvas = createFreshRippleCanvas();
          rippleLayer.appendChild(rippleCanvas);
        }
        rippleHostEl = targetHost;
        rippleHostInPane = resolved.inPane;
        if (resolved.inPane) {
          rippleHostEl.setAttribute(RIPPLE_HOST_ATTR, '1');
          rippleLayer.removeAttribute('data-fallback-fixed');
          rippleLayer.style.left = '';
          rippleLayer.style.top = '';
          rippleLayer.style.width = '';
          rippleLayer.style.height = '';
          rippleHostEl.appendChild(rippleLayer);
        } else {
          rippleLayer.setAttribute('data-fallback-fixed', '1');
          doc.body.appendChild(rippleLayer);
        }
        rippleHostEl.addEventListener('pointermove', onRipplePointerMove, { passive: true });
        rippleHostEl.addEventListener('pointerleave', onRipplePointerLeave, { passive: true });
        rippleHostEl.addEventListener('pointerdown', onRippleHostPointerDown, { passive: true });
        if (typeof ResizeObserver === 'function' && resolved.inPane) {
          rippleResizeObs = new ResizeObserver(() => {
            if (!destroyed && rippleLayer?.isConnected) syncMatrixRipple();
          });
          rippleResizeObs.observe(rippleHostEl);
        }
      }

      if (html.getAttribute(CONV_RIPPLE_HTML_ATTR) !== '1') {
        html.setAttribute(CONV_RIPPLE_HTML_ATTR, '1');
      }

      let w = 0;
      let h = 0;
      if (rippleHostInPane && rippleHostEl) {
        const r = rippleHostEl.getBoundingClientRect();
        w = Math.max(0, Math.round(rippleHostEl.clientWidth || r.width));
        h = Math.max(0, Math.round(rippleHostEl.clientHeight || r.height));
      } else {
        const left = Math.min(340, Math.round(window.innerWidth * 0.2));
        w = Math.max(240, Math.round(window.innerWidth - left));
        h = Math.max(240, Math.round(window.innerHeight - 64));
        rippleLayer.style.left = `${left}px`;
        rippleLayer.style.top = '36px';
        rippleLayer.style.width = `${w}px`;
        rippleLayer.style.height = `${h}px`;
      }
      if (w < 40 || h < 40) return;

      const CW = core.RIPPLE.cellWidth;
      const CH = core.RIPPLE.cellHeight;
      const cols = Math.max(1, Math.ceil(w / CW));
      const rows = Math.max(1, Math.ceil(h / CH));
      const dpr = Math.min(1.5, Math.max(1, window.devicePixelRatio || 1));
      const pw = Math.max(1, Math.round(cols * CW * dpr));
      const ph = Math.max(1, Math.round(rows * CH * dpr));

      const ctxLost = Boolean(glyphField?.isContextLost?.());
      const needInit = !glyphField || !waveField || ctxLost;
      const sizeChanged = cols !== rippleCols || rows !== rippleRows || dpr !== rippleDpr || rippleCanvas.width !== pw || rippleCanvas.height !== ph;

      if (needInit) {
        if (ctxLost && rippleCanvas) {
          try {
            glyphField?.dispose?.(true);
          } catch {}
          const fresh = createFreshRippleCanvas();
          rippleCanvas.replaceWith(fresh);
          rippleCanvas = fresh;
        }
        rippleCols = cols;
        rippleRows = rows;
        rippleDpr = dpr;
        rippleCanvas.width = pw;
        rippleCanvas.height = ph;
        rippleCanvas.style.width = `${cols * CW}px`;
        rippleCanvas.style.height = `${rows * CH}px`;
        try {
          waveField = core.createWaveField(cols, rows);
          glyphField = core.createGlyphField(rippleCanvas, cols, rows, waveField, {
            prefer2D: ripplePrefer2D,
            onContextLost: scheduleRippleContextRecover,
          });
          if ((!glyphField || glyphField.mode === 'none') && !ripplePrefer2D) {
            try {
              glyphField?.dispose?.(true);
            } catch {}
            const fresh = createFreshRippleCanvas();
            rippleCanvas.replaceWith(fresh);
            rippleCanvas = fresh;
            rippleCanvas.width = pw;
            rippleCanvas.height = ph;
            rippleCanvas.style.width = `${cols * CW}px`;
            rippleCanvas.style.height = `${rows * CH}px`;
            glyphField = core.createGlyphField(rippleCanvas, cols, rows, waveField, {
              prefer2D: true,
              onContextLost: scheduleRippleContextRecover,
            });
          }
        } catch {
          disposeMatrixRipple();
          return;
        }
        if (!glyphField || glyphField.mode === 'none') {
          disposeMatrixRipple();
          return;
        }
      } else if (sizeChanged) {
        rippleCols = cols;
        rippleRows = rows;
        rippleDpr = dpr;
        rippleCanvas.width = pw;
        rippleCanvas.height = ph;
        rippleCanvas.style.width = `${cols * CW}px`;
        rippleCanvas.style.height = `${rows * CH}px`;
        waveField = core.createWaveField(cols, rows);
        const ok = glyphField.resize?.(cols, rows, waveField, dpr);
        if (!ok) {
          try {
            glyphField.dispose?.(true);
          } catch {}
          glyphField = core.createGlyphField(rippleCanvas, cols, rows, waveField, {
            prefer2D: ripplePrefer2D,
            onContextLost: scheduleRippleContextRecover,
          });
        }
      }

      if (triggerBurst || (!wasMounted && !rippleBurstPending)) {
        rippleBurstPending = true;
        try {
          glyphField.triggerLiftoffBurst?.(0.5, 0.45);
          // 轻微预推 24ms，让刚打开开关的首帧就呈现清晰扩散中的初始水波
          waveField.advance?.(0.024, 16);
        } catch {}
      }

      // 挂载或尺寸变更时立即同步渲染首帧，避免未聚焦窗口下画布空白
      if (!doc.hidden && (needInit || sizeChanged || triggerBurst || rippleDrawCount === 0)) {
        drawMatrixRippleFrame(performance.now(), true);
      }
      if (!rippleLive && !doc.hidden && (!winBlurred || waveField?.active?.())) {
        kickMatrixRipple();
      }
    }

    const isRippleBusy = () => Boolean(waveField?.active?.() || glyphField?.busy?.() || cursorAura.active);

    /**
     * 到点绘制一帧波纹，返回距下一帧的间隔（有水波 / 光标时逐帧，静置时 42ms）；-1 表示停下
     */
    function stepMatrixRipple(now) {
      if (destroyed || !glyphField || !waveField || !rippleLayer?.isConnected) return -1;
      const cfg = getCfg();
      if (!cfg.enabled || !cfg.convRipple || Number(cfg.ambientIntensity ?? 1) <= 0.01 || isMotionOff()) {
        disposeMatrixRipple();
        return -1;
      }
      const since = now - rippleLastDrawMs;
      const period = isRippleBusy() ? 16 : 42;
      if (rippleLastDrawMs > 0 && since >= 0 && since < period - 0.5) return period - since;
      drawMatrixRippleFrame(now, false);
      const busy = isRippleBusy();
      if (doc.hidden || (winBlurred && !busy)) return -1;
      return busy ? 16 : 42;
    }

    function triggerRippleBurst(nx = 0.5, ny = 0.45) {
      if (destroyed) return false;
      if (!glyphField || !waveField || !rippleLayer?.isConnected) {
        syncMatrixRipple(undefined, { triggerBurst: true });
        return Boolean(glyphField && rippleLayer?.isConnected);
      }
      try {
        glyphField.triggerLiftoffBurst?.(nx, ny);
        waveField.advance?.(0.024, 16);
        glyphField.invalidate?.();
        if (!doc.hidden) {
          drawMatrixRippleFrame(performance.now(), true);
          kickMatrixRipple();
        }
        return true;
      } catch {
        return false;
      }
    }

    function injectRippleAt(clientX, clientY) {
      if (destroyed || !glyphField || !waveField || !rippleCanvas || !rippleLayer?.isConnected) return false;
      const r = rippleCanvas.getBoundingClientRect();
      if (!r.width || !r.height) return false;
      const x = Math.max(0, Math.min(r.width - 1, clientX - r.left));
      const y = Math.max(0, Math.min(r.height - 1, clientY - r.top));
      const core = G.__agCsRippleCore;
      const CW = core?.RIPPLE?.cellWidth || 7;
      const CH = core?.RIPPLE?.cellHeight || 15;
      try {
        waveField.disturb?.(Math.floor(x / CW), Math.floor(y / CH));
        waveField.advance?.(0.028, 18);
        const now = performance.now();
        cursorAura.x = x;
        cursorAura.y = y;
        cursorAura.active = true;
        cursorAura.lastMoveAt = now;
        cursorAura.wakeAt = now;
        if (!doc.hidden) {
          drawMatrixRippleFrame(now, true);
          kickMatrixRipple();
        }
        return true;
      } catch {
        return false;
      }
    }

    function probeMatrixRipplePixels() {
      if (destroyed || !glyphField || !waveField || !rippleCanvas || !rippleLayer?.isConnected) {
        return { active: false, mode: 'none', width: 0, height: 0, nonZeroAlpha: 0, visibleContrast: 0, maxAlpha: 0, drawCount: rippleDrawCount };
      }
      const now = performance.now();
      const pal = buildRipplePalette(now);
      try {
        glyphField.invalidate?.();
        glyphField.draw?.(rippleAnimTime || now, pal, false);
      } catch {}
      const w = rippleCanvas.width || 0;
      const h = rippleCanvas.height || 0;
      if (!w || !h) {
        return { active: true, mode: glyphField.mode || 'none', dark: Boolean(pal.dark), width: w, height: h, nonZeroAlpha: 0, visibleContrast: 0, maxAlpha: 0, drawCount: rippleDrawCount };
      }
      const sw = Math.min(480, w);
      const sh = Math.min(360, h);
      const dpr = rippleDpr || 1;
      const cx = cursorAura.active ? Math.round(cursorAura.x * dpr) : Math.round(w * 0.5);
      const cy = cursorAura.active ? Math.round(cursorAura.y * dpr) : Math.round(h * 0.45);
      const sx = Math.max(0, Math.min(w - sw, cx - Math.floor(sw / 2)));
      const sy = Math.max(0, Math.min(h - sh, cy - Math.floor(sh / 2)));
      const probe = doc.createElement('canvas');
      probe.width = sw;
      probe.height = sh;
      const pctx = probe.getContext('2d', { willReadFrequently: true });
      pctx.clearRect(0, 0, sw, sh);
      pctx.drawImage(rippleCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
      const img = pctx.getImageData(0, 0, sw, sh).data;
      let nonZeroAlpha = 0;
      let visibleContrast = 0;
      let maxAlpha = 0;
      const dark = Boolean(pal.dark);
      for (let i = 0; i < img.length; i += 4) {
        const a = img[i + 3];
        if (a > 0) {
          nonZeroAlpha += 1;
          if (a > maxAlpha) maxAlpha = a;
          if (a >= 18) {
            const lum = 0.2126 * img[i] + 0.7152 * img[i + 1] + 0.0722 * img[i + 2];
            if (dark ? lum >= 70 : lum <= 215) visibleContrast += 1;
          }
        }
      }
      return {
        active: true,
        mode: glyphField.mode || 'none',
        dark,
        width: w,
        height: h,
        samplePixels: sw * sh,
        nonZeroAlpha,
        visibleContrast,
        maxAlpha,
        drawCount: rippleDrawCount,
      };
    }

    // ------------------------------------------------------------------------
    // 3. 光学按键水波纹点击微交互（不拦截任何原生事件）
    // ------------------------------------------------------------------------
    const onPointerDown = (ev) => {
      if (destroyed || !isActive() || isMotionOff() || ev.button !== 0) return;

      // 按钮光学水波纹
      const targetBtn = ev.target?.closest?.(
        '.native-chat-composer-card button, #orca-prism-ctrl-fab, .op-btn, .op-effort-chip, .op-vial-tab, .op-telemetry-strip'
      );
      if (!targetBtn || targetBtn.disabled) return;
      const r = targetBtn.getBoundingClientRect();
      if (r.width < 12 || r.height < 12) return;

      const wave = doc.createElement('span');
      wave.className = 'op-click-ripple';
      wave.setAttribute('aria-hidden', 'true');
      const sz = Math.max(r.width, r.height) * 1.45;
      wave.style.width = `${Math.round(sz)}px`;
      wave.style.height = `${Math.round(sz)}px`;
      wave.style.left = `${Math.round(ev.clientX - r.left - sz / 2)}px`;
      wave.style.top = `${Math.round(ev.clientY - r.top - sz / 2)}px`;

      const prevPos = getComputedStyle(targetBtn).position;
      if (prevPos === 'static') {
        targetBtn.setAttribute('data-op-rip-rel', '1');
      }
      targetBtn.appendChild(wave);
      setTimeout(() => {
        wave.remove();
        if (targetBtn.getAttribute('data-op-rip-rel') === '1' && !targetBtn.querySelector('.op-click-ripple')) {
          targetBtn.removeAttribute('data-op-rip-rel');
        }
      }, 420);
    };

    // ------------------------------------------------------------------------
    // 4. 丝绒流式文字渐显（CSS Custom Highlight API，零 React DOM 修改）+ 思考光学分隔线
    // ------------------------------------------------------------------------
    let streamObserver = null;
    let observedPane = null;
    const fadeQueue = [];
    let fadeTimer = 0;
    const textPrevLen = new WeakMap();
    const hlSupported = typeof G.Highlight === 'function' && typeof CSS !== 'undefined' && Boolean(CSS.highlights);

    function clearHighlights() {
      fadeQueue.length = 0;
      if (fadeTimer) {
        clearTimeout(fadeTimer);
        fadeTimer = 0;
      }
      if (hlSupported) {
        for (const name of HIGHLIGHT_NAMES) {
          try {
            CSS.highlights.delete(name);
          } catch {}
        }
      }
    }

    function tickHighlights() {
      fadeTimer = 0;
      if (destroyed || !hlSupported || !isActive() || isMotionOff() || !fadeQueue.length) {
        clearHighlights();
        return;
      }
      const now = performance.now();
      const buckets = [[], [], [], [], []];
      let writeIdx = 0;
      for (let i = 0; i < fadeQueue.length; i += 1) {
        const item = fadeQueue[i];
        const age = now - item.at;
        if (age >= 300 || !item.node?.isConnected) continue;
        const step = Math.min(4, Math.floor(age / 60));
        try {
          const maxLen = (item.node.nodeValue || '').length;
          const s = Math.min(item.start, maxLen);
          const e = Math.min(item.end, maxLen);
          if (e > s) {
            const rng = doc.createRange();
            rng.setStart(item.node, s);
            rng.setEnd(item.node, e);
            buckets[step].push(rng);
            fadeQueue[writeIdx++] = item;
          }
        } catch {}
      }
      fadeQueue.length = writeIdx;

      for (let b = 0; b < 5; b += 1) {
        if (buckets[b].length) {
          CSS.highlights.set(HIGHLIGHT_NAMES[b], new G.Highlight(...buckets[b]));
        } else {
          CSS.highlights.delete(HIGHLIGHT_NAMES[b]);
        }
      }
      if (fadeQueue.length > 0) {
        fadeTimer = setTimeout(tickHighlights, 58);
      }
    }

    function enqueueTextFeather(textNode, start, end) {
      if (!hlSupported || isAway() || !textNode || end <= start) return;
      if (fadeQueue.length >= 42) fadeQueue.shift();
      fadeQueue.push({ node: textNode, start, end, at: performance.now() });
      if (!fadeTimer) fadeTimer = setTimeout(tickHighlights, 16);
    }

    function syncStreamObserver() {
      const cfg = getCfg();
      const want = Boolean(cfg.enabled) && cfg.streamChoreography !== false && !isMotionOff();
      const pane = want ? G.__orcaPrismHostBridge?.findVisibleChatPane?.(doc) : null;
      if (!want || !pane) {
        if (streamObserver) {
          streamObserver.disconnect();
          streamObserver = null;
          observedPane = null;
        }
        clearHighlights();
        return;
      }
      if (observedPane === pane && streamObserver) return;
      if (streamObserver) streamObserver.disconnect();
      observedPane = pane;
      streamObserver = new MutationObserver((records) => {
        if (!auraWasRunning || isAway() || isMotionOff()) return;
        for (const rec of records) {
          if (rec.type === 'characterData' && rec.target?.nodeType === 3) {
            if (rec.target.parentElement?.closest?.('.native-chat-composer-card, pre, code')) continue;
            const curLen = (rec.target.nodeValue || '').length;
            const prev = textPrevLen.get(rec.target) ?? Math.max(0, curLen - 18);
            textPrevLen.set(rec.target, curLen);
            if (curLen > prev) enqueueTextFeather(rec.target, prev, curLen);
          } else if (rec.type === 'childList') {
            for (const n of rec.addedNodes) {
              if (n.nodeType === 3 && n.nodeValue?.trim()) {
                if (n.parentElement?.closest?.('.native-chat-composer-card, pre, code')) continue;
                const len = n.nodeValue.length;
                textPrevLen.set(n, len);
                enqueueTextFeather(n, 0, len);
              }
            }
          }
        }
      });
      streamObserver.observe(pane, { childList: true, subtree: true, characterData: true });
    }

    const THOUGHT_BTN_SEL = 'button[aria-expanded]';

    function markThoughtButton(btn) {
      if (btn.closest('.native-chat-composer-card')) return;
      const txt = (btn.textContent || '').trim();
      if (!/^(已思考|思考中|思考过程|Thought|Thinking|Reasoning|Worked for|推理)/i.test(txt)) return;
      if (btn.getAttribute('data-orca-prism-thought') !== '1') {
        btn.setAttribute('data-orca-prism-thought', '1');
      }
      const sib = btn.nextElementSibling;
      if (sib && btn.getAttribute('aria-expanded') === 'true') {
        if (sib.getAttribute('data-orca-prism-thought-body') !== '1') {
          sib.setAttribute('data-orca-prism-thought-body', '1');
        }
      } else if (sib && sib.hasAttribute('data-orca-prism-thought-body')) {
        sib.removeAttribute('data-orca-prism-thought-body');
      }
    }

    /** 只处理刚变化的节点（折叠按钮自身、新插入的消息，以及紧跟在折叠按钮后面插入的正文） */
    function syncThoughtRoots(roots) {
      if (destroyed || !isActive()) return;
      for (const el of roots) {
        if (!el?.isConnected) continue;
        const own = el.closest(THOUGHT_BTN_SEL);
        if (own) markThoughtButton(own);
        const prev = el.previousElementSibling;
        if (prev?.matches(THOUGHT_BTN_SEL)) markThoughtButton(prev);
        for (const btn of el.querySelectorAll(THOUGHT_BTN_SEL)) markThoughtButton(btn);
      }
    }

    /**
     * 标注 Orca 对话区内的思考过程折叠块与用户消息气泡（由 CSS 施加光学左侧发光竖线与玻璃倒角）
     * @param deep 完整扫描；默认只看还没标注过的按钮
     */
    function syncThoughtAndBubbleOptics(deep = true) {
      if (!isActive()) {
        for (const el of doc.querySelectorAll('[data-orca-prism-thought], [data-orca-prism-thought-body]')) {
          el.removeAttribute('data-orca-prism-thought');
          el.removeAttribute('data-orca-prism-thought-body');
        }
        return;
      }
      const pane = G.__orcaPrismHostBridge?.findVisibleChatPane?.(doc);
      if (!pane) return;
      for (const btn of pane.querySelectorAll(deep ? THOUGHT_BTN_SEL : THOUGHT_BTN_SEL + ':not([data-orca-prism-thought])')) {
        markThoughtButton(btn);
      }
    }

    // ------------------------------------------------------------------------
    // 5. 官方模型晶石徽标与动态图标（复用 model-glyph-crystal.js & animated-icons.js）
    // ------------------------------------------------------------------------
    function buildOfficialGlyphHtml(rawLabel, size = 14) {
      return buildOfficialGlyph(rawLabel, size, html);
    }

    function syncModelGlyphsAndDropdownRows(composerEl) {
      if (!isActive() || getCfg().modelBadge === false) {
        for (const el of doc.querySelectorAll('.op-official-glyph-wrap, .op-dropdown-glyph')) el.remove();
        return;
      }

      // 1) 主模型按钮内嵌原版品牌晶格图标（始终位于按钮最前端，紧邻 .ag-pp-mini-keycap 拼出 ✦ [10Ne] 样式）
      const btn = G.__orcaPrismHostBridge?.findVisibleModelButton?.(composerEl || doc);
      if (btn) {
        const aria = btn.getAttribute('aria-label') || btn.textContent || '';
        const gInfo = buildOfficialGlyphHtml(aria, 14);
        const themeKey = html.getAttribute('data-ag-cs-theme') || 'dark';
        const sig = `${gInfo.brand}|${gInfo.tier}|${themeKey}|${html.getAttribute('data-ag-cs-accent') || 'follow'}`;
        // 幂等防重复：确保每个模型按钮内仅保留单一晶格图标 span 节点
        const existingWraps = btn.querySelectorAll('.op-official-glyph-wrap');
        for (let i = 1; i < existingWraps.length; i += 1) existingWraps[i].remove();
        let wrap = existingWraps[0] || null;
        if (!wrap) {
          wrap = doc.createElement('span');
          wrap.className = 'op-official-glyph-wrap ag-cs-model-glyph';
          wrap.setAttribute('aria-hidden', 'true');
          wrap.setAttribute('data-ag-owned', '1');
          btn.insertBefore(wrap, btn.firstChild);
        } else if (btn.firstChild !== wrap) {
          btn.insertBefore(wrap, btn.firstChild);
        }
        if (wrap.getAttribute('data-testid') !== MODEL_ICON_TESTID) wrap.setAttribute('data-testid', MODEL_ICON_TESTID);
        // 确保元素周期表小方标（.ag-pp-mini-keycap）始终紧跟晶格图标之后，形成 ✦ [10Ne] 模型名 顺序
        const miniKeycap = btn.querySelector('.ag-pp-mini-keycap');
        if (miniKeycap && miniKeycap.parentNode === btn && wrap.nextSibling !== miniKeycap) {
          btn.insertBefore(miniKeycap, wrap.nextSibling);
        }
        if (wrap.getAttribute('data-sig') !== sig) {
          wrap.setAttribute('data-sig', sig);
          wrap.setAttribute('data-brand', gInfo.brand);
          wrap.setAttribute('data-tier', gInfo.tier || 'default');
          wrap.innerHTML = gInfo.html;
        }
      }

      // 2) Orca 原生模型选择器弹窗列表项（div[role="option"]）品牌晶石徽标
      const findModelSearch = (dlg) => {
        const fn = G.__orcaPrismHostBridge?.findModelSelectorSearchInput;
        if (typeof fn === 'function') return fn(dlg);
        for (const input of dlg.querySelectorAll?.('input') || []) {
          const ph = input.getAttribute?.('placeholder') || input.placeholder || '';
          const aria = input.getAttribute?.('aria-label') || '';
          if (/搜索.*模型|search.*model/i.test(ph) || /搜索.*模型|search.*model/i.test(aria)) return input;
        }
        return null;
      };
      for (const dlg of doc.querySelectorAll('[role="dialog"]')) {
        if (!findModelSearch(dlg)) continue;
        for (const opt of dlg.querySelectorAll('[role="option"]')) {
          const txt = (opt.textContent || '').trim();
          if (!/gemini|orchestrator|claude|gpt|codex|deepseek|opus|sonnet|haiku|neon|carbon|hydrogen|helium|argon/i.test(txt)) continue;
          let gEl = opt.querySelector('.op-dropdown-glyph');
          const gInfo = buildOfficialGlyphHtml(txt, 14);
          const sig = `${gInfo.brand}|${html.getAttribute('data-ag-cs-accent') || 'follow'}`;
          if (!gEl) {
            gEl = doc.createElement('span');
            gEl.className = 'op-dropdown-glyph';
            gEl.setAttribute('aria-hidden', 'true');
            gEl.setAttribute('data-ag-owned', '1');
            opt.insertBefore(gEl, opt.firstChild);
          }
          if (gEl.getAttribute('data-sig') !== sig) {
            gEl.setAttribute('data-sig', sig);
            gEl.innerHTML = gInfo.html;
          }
        }
      }
    }

    // ------------------------------------------------------------------------
    // 窗口焦点与可见性监听
    // ------------------------------------------------------------------------
    const onBlur = () => {
      if (!winBlurred) auraFrozenAt = performance.now();
      winBlurred = true;
      if (isActive()) html.setAttribute('data-ag-cs-win-blur', '1');
      auraPending = false;
      if (isAway()) clearHighlights();
      // 正在扩散的水波播完再停，避免停在半圈；隐藏时立即停
      if (doc.hidden || !isRippleBusy()) rippleLive = false;
      if (!rippleLive) opticsPacer.stop();
    };
    const onFocus = () => {
      if (winBlurred && auraFrozenAt) {
        auraClockSkew += performance.now() - auraFrozenAt;
        auraFrozenAt = 0;
      }
      winBlurred = false;
      if (isActive()) {
        html.setAttribute('data-ag-cs-win-blur', '0');
        kickAura();
        syncMatrixRipple();
      }
    };
    const onVis = () => {
      if (doc.hidden) onBlur();
      // 恢复可见不等于拿到焦点（例如从最小化还原到后台），没有焦点时只补一帧，不启动循环
      else if (typeof doc.hasFocus !== 'function' || doc.hasFocus()) onFocus();
      else if (isActive()) kickAura();
    };
    const onResize = () => {
      if (!isActive()) return;
      layoutAuraLayer();
      syncMatrixRipple();
    };

    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    window.addEventListener('resize', onResize, { passive: true });
    doc.addEventListener('visibilitychange', onVis);
    doc.addEventListener('pointerdown', onPointerDown, { passive: true, capture: true });

    if (isActive()) {
      if (winBlurred) html.setAttribute('data-ag-cs-win-blur', '1');
      mountHorizonAura();
    }

    function suspendVisuals() {
      opticsPacer.stop();
      unmountHorizonAura();
      disposeMatrixRipple();
      if (streamObserver) {
        streamObserver.disconnect();
        streamObserver = null;
        observedPane = null;
      }
      clearHighlights();
      for (const el of doc.querySelectorAll('.op-official-glyph-wrap, .op-dropdown-glyph, .op-click-ripple')) el.remove();
      for (const el of doc.querySelectorAll('[data-orca-prism-thought], [data-orca-prism-thought-body], [data-op-rip-rel]')) {
        el.removeAttribute('data-orca-prism-thought');
        el.removeAttribute('data-orca-prism-thought-body');
        el.removeAttribute('data-op-rip-rel');
      }
    }

    return {
      setAgentRunning,
      triggerRippleBurst,
      injectRippleAt,
      probeMatrixRipplePixels,
      refresh() {
        if (destroyed) return;
        if (!isActive()) {
          suspendVisuals();
          return;
        }
        rippleTokens = null;
        rippleTokensKey = '';
        rippleHostDark = null;
        mountHorizonAura();
        kickAura();
        syncMatrixRipple();
        if (glyphField && rippleLayer?.isConnected && !doc.hidden) {
          drawMatrixRippleFrame(performance.now(), true);
        }
        syncStreamObserver();
        syncThoughtAndBubbleOptics();
      },
      syncThoughtRoots,
      sync(composerEl, { deep = true } = {}) {
        if (destroyed) return;
        if (!isActive()) {
          suspendVisuals();
          return;
        }
        rippleHostDark = null;
        mountHorizonAura();
        layoutAuraLayer();
        syncMatrixRipple(composerEl);
        syncStreamObserver();
        syncThoughtAndBubbleOptics(deep);
        syncModelGlyphsAndDropdownRows(composerEl);
      },
      getDebugState() {
        return {
          auraMode: horizonGlow?.mode || 'none',
          auraPhase,
          matrixRippleActive: Boolean(glyphField && rippleLayer?.isConnected),
          matrixRippleMode: glyphField?.mode || 'none',
          matrixRippleRafActive: Boolean(rippleLive),
          matrixRippleDrawCount: rippleDrawCount,
          matrixRippleCanvasSize: rippleCanvas ? { width: rippleCanvas.width, height: rippleCanvas.height } : null,
          matrixRippleHostAttached: Boolean(rippleHostEl && rippleHostEl.getAttribute(RIPPLE_HOST_ATTR) === '1'),
          streamHighlightSupported: hlSupported,
        };
      },
      destroy() {
        if (destroyed) return;
        destroyed = true;
        window.removeEventListener('blur', onBlur);
        window.removeEventListener('focus', onFocus);
        window.removeEventListener('resize', onResize);
        doc.removeEventListener('visibilitychange', onVis);
        doc.removeEventListener('pointerdown', onPointerDown, { capture: true });
        suspendVisuals();
      },
    };
  }

  G.__orcaPrismOpticsBridge = {
    createOpticsBridge,
    buildOfficialGlyph,
    BRAND_GLYPH_PATHS,
    MODEL_ICON_TESTID,
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
