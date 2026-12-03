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
    let auraRaf = 0;
    let auraLastDraw = 0;
    let auraPhase = 'idle';
    let auraPhaseAt = performance.now();
    let auraWasRunning = false;
    let winBlurred = false;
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
      if (auraRaf) {
        cancelAnimationFrame(auraRaf);
        auraRaf = 0;
      }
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
          });
        } catch {
          horizonGlow = null;
        }
      }
      kickAura();
    }

    function layoutAuraLayer() {
      if (!auraLayer) return;
      const pane = G.__orcaPrismHostBridge?.findVisibleChatPane?.(doc);
      if (pane) {
        const r = pane.getBoundingClientRect();
        if (r.width >= 320 && r.height >= 240) {
          auraLayer.style.left = `${Math.round(r.left)}px`;
          auraLayer.style.width = `${Math.round(r.width)}px`;
          auraLayer.style.right = 'auto';
        } else {
          auraLayer.style.left = '0';
          auraLayer.style.right = '0';
          auraLayer.style.width = 'auto';
        }
      } else {
        auraLayer.style.left = '0';
        auraLayer.style.right = '0';
        auraLayer.style.width = 'auto';
      }
      const w = Math.max(120, Math.round(auraLayer.clientWidth || window.innerWidth));
      const h = Math.max(120, Math.round(auraLayer.clientHeight || 260));
      if (horizonGlow) {
        horizonGlow.resize(w, h, Math.min(1.5, window.devicePixelRatio || 1));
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
      const now = performance.now();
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

    function drawAuraFrame(now) {
      auraRaf = 0;
      if (destroyed || !auraLayer) return;
      const cfg = getCfg();
      const amb = Number(cfg.ambientIntensity ?? 1);
      const show = Boolean(cfg.enabled) && cfg.convAura !== false && amb > 0.01;
      auraLayer.style.display = show ? 'block' : 'none';
      if (topSheen) topSheen.style.display = Boolean(cfg.enabled) && amb > 0.01 ? 'block' : 'none';
      if (!show) return;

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
      const gap = motionOff ? 1200 : Math.max(24, opticsBuf.frameMs || 36);
      if (now - auraLastDraw >= gap) {
        auraLastDraw = now;
        layoutAuraLayer();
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
      }

      if (!doc.hidden && !winBlurred && !motionOff) {
        auraRaf = requestAnimationFrame(drawAuraFrame);
      }
    }

    function kickAura() {
      if (destroyed || auraRaf || !auraLayer) return;
      auraLastDraw = 0;
      auraRaf = requestAnimationFrame(drawAuraFrame);
    }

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
    let rippleRaf = 0;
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

    function detectHostSurfaceDark(fallbackDark) {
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
      if (destroyed || rippleRaf || !glyphField || !waveField || !rippleLayer?.isConnected || doc.hidden) return;
      rippleLastStepMs = performance.now();
      rippleRaf = requestAnimationFrame(stepMatrixRipple);
    }

    const onRipplePointerMove = (ev) => {
      if (destroyed || !glyphField || !waveField || !rippleCanvas || !rippleLayer?.isConnected || isMotionOff()) return;
      if (doc.hidden) return;
      if (winBlurred) winBlurred = false;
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
      if (!doc.hidden && winBlurred) winBlurred = false;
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
      if (rippleRaf) {
        cancelAnimationFrame(rippleRaf);
        rippleRaf = 0;
      }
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
      const dtSec = rippleLastStepMs > 0 ? Math.min(0.05, Math.max(0, (now - rippleLastStepMs) / 1000)) : 0.016;
      rippleLastStepMs = now;
      rippleAnimTime = rippleAnimTime ? rippleAnimTime + dtSec * 1000 : now;
      try {
        waveField.advance?.(dtSec, 12);
      } catch {}
      const pal = buildRipplePalette(rippleAnimTime);
      const isBusy = Boolean(waveField.active?.() || glyphField.busy?.() || pal.aura?.active);
      const minGap = isBusy ? 16 : 42;
      if (!forceDraw && rippleLastDrawMs > 0 && now - rippleLastDrawMs < minGap) {
        return false;
      }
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
      if (!rippleRaf && !doc.hidden && (!winBlurred || waveField?.active?.())) {
        kickMatrixRipple();
      }
    }

    function stepMatrixRipple(now) {
      rippleRaf = 0;
      if (destroyed || !glyphField || !waveField || !rippleLayer?.isConnected) return;
      const cfg = getCfg();
      if (!cfg.enabled || !cfg.convRipple || Number(cfg.ambientIntensity ?? 1) <= 0.01 || isMotionOff()) {
        disposeMatrixRipple();
        return;
      }
      drawMatrixRippleFrame(now, false);
      const stillActive = Boolean(waveField?.active?.() || glyphField?.busy?.() || cursorAura.active);
      if (!doc.hidden && (!winBlurred || stillActive)) {
        rippleRaf = requestAnimationFrame(stepMatrixRipple);
      }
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
      if (!hlSupported || !textNode || end <= start) return;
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
        if (!auraWasRunning || isMotionOff()) return;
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

    /**
     * 标注 Orca 对话区内的思考过程折叠块与用户消息气泡（由 CSS 施加光学左侧发光竖线与玻璃倒角）
     */
    function syncThoughtAndBubbleOptics() {
      if (!isActive()) {
        for (const el of doc.querySelectorAll('[data-orca-prism-thought], [data-orca-prism-thought-body]')) {
          el.removeAttribute('data-orca-prism-thought');
          el.removeAttribute('data-orca-prism-thought-body');
        }
        return;
      }
      const pane = G.__orcaPrismHostBridge?.findVisibleChatPane?.(doc);
      if (!pane) return;
      for (const btn of pane.querySelectorAll('button[aria-expanded]')) {
        if (btn.closest('.native-chat-composer-card')) continue;
        const txt = (btn.textContent || '').trim();
        if (/^(已思考|思考中|思考过程|Thought|Thinking|Worked for|推理)/i.test(txt)) {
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
      }
    }

    // ------------------------------------------------------------------------
    // 5. 官方模型晶石徽标与动态图标（复用 model-glyph-crystal.js & animated-icons.js）
    // ------------------------------------------------------------------------
    function buildOfficialGlyphHtml(rawLabel, size = 14) {
      const mg = G.__agPrismModelGlyphCrystal;
      const ai = G.__agAnimatedIcons;
      const info = mg?.parseModelLabelInfo ? mg.parseModelLabelInfo(rawLabel) : { brand: 'gemini', tier: 'high', isOrchestrator: false };
      const isMono = html.getAttribute('data-ag-cs-accent') === 'mono';
      const isLight = html.getAttribute('data-ag-cs-theme') === 'light';

      if ((info.brand === 'gemini' || info.brand === 'antigravity' || info.isOrchestrator) && ai?.renderGoogleSparkOrbitSvg) {
        return {
          brand: info.brand,
          tier: info.tier || 'high',
          html: ai.renderGoogleSparkOrbitSvg({ size, tier: info.tier || 'high', monochrome: isMono, className: 'op-official-glyph-svg' }),
        };
      }
      const pathD = mg?.BRAND_PATHS?.[info.brand] || mg?.BRAND_PATHS?.gemini || '';
      const fillMap = isLight
        ? {
            claude: '#C25934',
            openai: '#475569',
            deepseek: '#2563EB',
            zcode: '#6D28D9',
            gemini: '#2563EB',
          }
        : {
            claude: '#D97757',
            openai: '#CBD5E1',
            deepseek: '#669DF6',
            zcode: '#A58AF8',
            gemini: '#669DF6',
          };
      const fill = isMono ? 'currentColor' : fillMap[info.brand] || 'currentColor';
      return {
        brand: info.brand,
        tier: info.tier || 'default',
        html: `<svg class="op-official-glyph-svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="${pathD}" fill="${fill}" fill-rule="evenodd"/></svg>`,
      };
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
      for (const dlg of doc.querySelectorAll('[role="dialog"]')) {
        if (!dlg.querySelector('input[placeholder*="搜索模型" i], input[placeholder*="Search model" i]')) continue;
        for (const opt of dlg.querySelectorAll('[role="option"]')) {
          const txt = (opt.textContent || '').trim();
          if (!/gemini|orchestrator|claude|gpt|codex|deepseek|opus|sonnet|haiku/i.test(txt)) continue;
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
      winBlurred = true;
      if (isActive()) html.setAttribute('data-ag-cs-win-blur', '1');
      if (auraRaf) {
        cancelAnimationFrame(auraRaf);
        auraRaf = 0;
      }
      if (rippleRaf) {
        cancelAnimationFrame(rippleRaf);
        rippleRaf = 0;
      }
    };
    const onFocus = () => {
      winBlurred = false;
      if (isActive()) {
        html.setAttribute('data-ag-cs-win-blur', '0');
        kickAura();
        syncMatrixRipple();
      }
    };
    const onVis = () => {
      if (doc.hidden) onBlur();
      else onFocus();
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

    if (isActive()) mountHorizonAura();

    function suspendVisuals() {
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
        mountHorizonAura();
        kickAura();
        syncMatrixRipple();
        if (glyphField && rippleLayer?.isConnected && !doc.hidden) {
          drawMatrixRippleFrame(performance.now(), true);
        }
        syncStreamObserver();
        syncThoughtAndBubbleOptics();
      },
      sync(composerEl) {
        if (destroyed) return;
        if (!isActive()) {
          suspendVisuals();
          return;
        }
        mountHorizonAura();
        layoutAuraLayer();
        syncMatrixRipple(composerEl);
        syncStreamObserver();
        syncThoughtAndBubbleOptics();
        syncModelGlyphsAndDropdownRows(composerEl);
      },
      getDebugState() {
        return {
          auraMode: horizonGlow?.mode || 'none',
          auraPhase,
          matrixRippleActive: Boolean(glyphField && rippleLayer?.isConnected),
          matrixRippleMode: glyphField?.mode || 'none',
          matrixRippleRafActive: Boolean(rippleRaf),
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
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
