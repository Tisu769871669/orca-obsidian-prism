// ============================================================================
// Orca Obsidian Prism — 星空粒子推理强度滑块 + WebGL2 切面水晶条桥接器
// 直接驱动上游 vendor/effort-slider/upstream-client.js（22 颗黄金比例星尘物理滑块）
// 与 vendor/crystal-prism-core.js（WebGL2 Voronoi 切面折射水晶条 + 4 路异步星芒）
// 铁律：当选项包含「自适应 / Adaptive」时，强制排在第一位！
// ============================================================================
(function (G) {
  'use strict';
  const { tr } = globalThis.__orcaPrismI18n;

  const POPOVER_ID = 'orca-prism-effort-popover';
  const TRIGGER_CLASS = 'op-effort-trigger';
  const NATIVE_SLOT_ATTR = 'data-orca-prism-effort-slot';
  const NATIVE_HOST_ATTR = 'data-orca-prism-native-effort-host';
  const NATIVE_HOST_MODE_ATTR = 'data-orca-prism-native-effort-mode';
  const NATIVE_CONTROL_ATTR = 'data-orca-prism-native-effort-control';
  const NATIVE_ROW_ATTR = 'data-orca-prism-native-effort-row';
  const NATIVE_EMPTY_ROW_ATTR = 'data-orca-prism-native-effort-empty-row';
  const NATIVE_VIEWPORT_ATTR = 'data-orca-prism-native-viewport';

  function createEffortSliderBridge({ getConfig, isHorizon, isDarkTheme, onOpenStateChange } = {}) {
    const inHorizon = () => typeof isHorizon === 'function' && isHorizon();
    const doc = document;
    let destroyed = false;

    // 独立浮层实例
    let popoverEl = null;
    let popoverOpen = false;
    let popoverAnchor = null;
    let popoverSlider = null;
    let popoverCrystal = null;
    let popoverCrystalCv = null;
    let popoverCrystalTrk = null;
    let popoverRaf = 0;
    let popoverLastMs = 0;

    // 增强 Orca 原生弹窗内推理强度区块的实例
    let nativeHostEl = null;
    let nativeContainerEl = null;
    let nativeSlider = null;
    let nativeCrystal = null;
    let nativeCrystalCv = null;
    let nativeCrystalTrk = null;
    let nativeRaf = 0;
    let nativeLastMs = 0;
    let lastNativeSig = '';
    let lastNativeVal = '';
    let lastNonUltracodeVal = '';

    let lastPtr = { x: -9999, y: -9999 };
    let lastPopoverSig = '';

    const getBridge = () => G.__orcaPrismHostBridge;
    const isEnabled = () => {
      const cfg = typeof getConfig === 'function' ? getConfig() : null;
      return Boolean(cfg?.enabled) && cfg?.effortSlider !== false;
    };
    const isMotionOff = () => {
      const cfg = typeof getConfig === 'function' ? getConfig() : null;
      return !cfg?.enabled || cfg?.motionLevel === 'off';
    };

    // 窗口失焦或隐藏时水晶条停在当前帧，重新获得焦点后接着动
    const isPaused = () =>
      doc.hidden ||
      (doc.documentElement?.getAttribute?.('data-ag-cs-win-blur') === '1' && !(typeof doc.hasFocus === 'function' && doc.hasFocus()));

    const resolveCrystalAccent = () => {
      const html = doc.documentElement;
      const acc = html.getAttribute('data-ag-cs-accent') || 'follow';
      if (/^(mono|cobalt|iris|amber)$/.test(acc)) return acc;
      const pal = html.getAttribute('data-ag-cs-palette') || 'obsidian';
      if (pal === 'warm' || html.getAttribute('data-ag-cs-light-preset') === 'alabaster') return 'warm';
      return 'default';
    };

    const readTrackFillRatio = (trk) => {
      if (!trk) return 0.5;
      const w = trk.clientWidth || trk.getBoundingClientRect?.().width || 220;
      const fillCss = trk.style?.getPropertyValue?.('--ces-fill')?.trim() || '';
      if (fillCss && w > 4) {
        const m = /calc\(\s*([0-9.]+)px\s*\+\s*\(100%\s*-\s*([0-9.]+)px\)\s*\*\s*([0-9.eE+-]+)\s*\)/.exec(fillCss);
        if (m) {
          const r = parseFloat(m[1]);
          const sp = parseFloat(m[2]);
          const p = parseFloat(m[3]);
          if (Number.isFinite(r) && Number.isFinite(sp) && Number.isFinite(p)) {
            return Math.max(0.06, Math.min(1, (r + (w - sp) * p) / w));
          }
        }
      }
      const knob = trk.querySelector('.ces-knob');
      if (knob && knob.offsetLeft > 0 && w > 4) {
        return Math.max(0.06, Math.min(1, knob.offsetLeft / w));
      }
      return 0.65;
    };

    /**
     * 读取当前 Orca 活跃会话的推理强度快照（自适应强制排第一位，剥离 Ultracode / arguments 非档位项）
     */
    function readEffortSnapshot() {
      const br = getBridge();
      if (!br) return null;
      const st = br.readOrcaFiberState();
      const rawChoices = st?.effortOption?.kind?.choices;
      if (!Array.isArray(rawChoices) || !rawChoices.length) return null;

      // 新版 Orca（如 Claude 模型）会在 effort choices 中混入 ultracode / arguments，
      // 与 Orca 原生 iHe() 保持一致，将其从滑块档位中剥离，保留原生 Ultracode 开关独立控制
      const sliderChoices = rawChoices.filter((ch) => {
        const v = String(ch?.value ?? ch?.effort ?? ch?.id ?? '').trim().toLowerCase();
        return v !== 'ultracode' && v !== 'arguments';
      });
      const effectiveChoices = sliderChoices.length >= 2 ? sliderChoices : rawChoices;

      const sorted = br.sortEffortChoicesAdaptiveFirst(effectiveChoices);
      const curVal = String(st.effortOption.kind.currentValue || '');
      const isUltracodeActive = curVal.trim().toLowerCase() === 'ultracode';
      if (!isUltracodeActive && curVal) {
        lastNonUltracodeVal = curVal;
      }
      const curKey = br.normalizeEffortKey(curVal);
      const modelVal = String(st.modelOption?.kind?.currentValue || '');
      const modelChoice = (st.modelOption?.kind?.choices || []).find((c) => String(c.value) === modelVal);
      const modelLabel = String(modelChoice?.label || modelVal || 'Model');

      const levels = sorted.map((item) => {
        const zhLbl = br.EFFORT_ZH_LABELS[item.key] ? tr(br.EFFORT_ZH_LABELS[item.key]) : item.label;
        return {
          effort: item.key || item.value,
          value: item.value,
          label: item.adaptive ? tr('自适应') : zhLbl,
          rawLabel: item.label,
          adaptive: item.adaptive,
        };
      });

      let currentIndex = -1;
      if (isUltracodeActive) {
        if (lastNonUltracodeVal) {
          currentIndex = levels.findIndex((lv) => lv.value === lastNonUltracodeVal);
        }
        if (currentIndex < 0) {
          currentIndex = levels.findIndex((lv) => lv.effort === 'xhigh' || lv.value === 'xhigh');
        }
        if (currentIndex < 0) {
          currentIndex = Math.max(0, levels.length - 1);
        }
      } else {
        currentIndex = levels.findIndex((lv) => lv.value === curVal || lv.effort === curKey);
      }
      if (currentIndex < 0) currentIndex = 0;

      return {
        fiberState: st,
        modelLabel,
        isClaude: /claude|opus|sonnet|haiku/i.test(modelLabel),
        isUltracodeActive,
        levels,
        currentIndex,
        current: levels[currentIndex] || levels[0],
      };
    }

    /**
     * 将上游 WebGL2 切面水晶条挂载到星空滑块轨道（.ces-track）内
     */
    function mountCrystalOnTrack(trackEl, isPopover) {
      const core = G.__agCrystalPrismCore;
      if (!trackEl || !core || typeof core.mountCrystalPrismBar !== 'function') return null;

      trackEl.classList.add('ag-cs-orch-track', 'op-crystal-track');
      let cv = trackEl.querySelector('canvas[data-orch-crystal-canvas="true"]');
      if (!cv) {
        cv = doc.createElement('canvas');
        cv.className = 'ag-cs-orch-canvas op-crystal-canvas';
        cv.setAttribute('data-orch-crystal-canvas', 'true');
        cv.setAttribute('aria-hidden', 'true');
        cv.setAttribute('data-ag-owned', '1');
        trackEl.insertBefore(cv, trackEl.firstChild);
      }

      const inst = core.mountCrystalPrismBar(cv, {
        reduceMotion: isMotionOff(),
        getState: () => {
          const cfg = typeof getConfig === 'function' ? getConfig() : null;
          return {
            isDark: typeof isDarkTheme === 'function' ? isDarkTheme() : true,
            ambientIntensity: cfg?.enabled ? Number(cfg.ambientIntensity ?? 1) : 0,
            accentTone: resolveCrystalAccent(),
            reduceMotion: isMotionOff(),
            hideLock: true,
            prismStrength: 1,
            fillRatio: readTrackFillRatio(trackEl),
          };
        },
      });

      if (inst) {
        inst.setPointerClient?.(lastPtr.x, lastPtr.y);
        if (!isMotionOff()) inst.wake?.();
        try {
          inst.step?.(0.016);
        } catch {}
      }

      const kickLoop = () => {
        if (destroyed || doc.hidden) return;
        if (isPopover) {
          if (popoverRaf || !popoverOpen || !popoverCrystal) return;
          popoverLastMs = performance.now();
          popoverRaf = requestAnimationFrame(stepPopoverCrystal);
        } else {
          if (nativeRaf || !nativeCrystal || !nativeHostEl?.isConnected) return;
          nativeLastMs = performance.now();
          nativeRaf = requestAnimationFrame(stepNativeCrystal);
        }
      };

      trackEl.addEventListener(
        'pointerdown',
        (ev) => {
          inst?.setPointerClient?.(ev.clientX, ev.clientY);
          inst?.wake?.();
          kickLoop();
        },
        { passive: true }
      );

      if (isPopover) {
        popoverCrystal = inst;
        popoverCrystalCv = cv;
        popoverCrystalTrk = trackEl;
        kickLoop();
      } else {
        nativeCrystal = inst;
        nativeCrystalCv = cv;
        nativeCrystalTrk = trackEl;
        kickLoop();
      }
      return inst;
    }

    function stepPopoverCrystal(now) {
      popoverRaf = 0;
      if (destroyed || !popoverOpen || !popoverCrystal || !popoverCrystalTrk?.isConnected) return;
      const dt = popoverLastMs ? Math.min(0.05, Math.max(0.004, (now - popoverLastMs) / 1000)) : 0.016;
      popoverLastMs = now;
      popoverCrystal.setPointerClient?.(lastPtr.x, lastPtr.y);
      try {
        popoverCrystal.step?.(dt);
      } catch {}
      if (!isPaused() && !isMotionOff()) {
        popoverRaf = requestAnimationFrame(stepPopoverCrystal);
      }
    }

    function stepNativeCrystal(now) {
      nativeRaf = 0;
      if (destroyed || !nativeCrystal || !nativeCrystalTrk?.isConnected) return;
      const dt = nativeLastMs ? Math.min(0.05, Math.max(0.004, (now - nativeLastMs) / 1000)) : 0.016;
      nativeLastMs = now;
      nativeCrystal.setPointerClient?.(lastPtr.x, lastPtr.y);
      try {
        nativeCrystal.step?.(dt);
      } catch {}
      if (!isPaused() && !isMotionOff()) {
        nativeRaf = requestAnimationFrame(stepNativeCrystal);
      }
    }

    /**
     * 在给定容器内挂载「星空 22 粒子滑块 + WebGL2 切面水晶条 + 快捷档位按钮」
     */
    function mountSliderInto(container, valueEl, chipsEl, isPopover) {
      if (inHorizon()) return mountHorizonSlider(container, valueEl);
      const lib = G.AntigravityCodexEffortSlider;
      const snap = readEffortSnapshot();
      if (!lib || typeof lib.mountCodexEffortSlider !== 'function' || !snap) return null;

      const br = getBridge();
      const seat = {
        _read: () => {
          const cur = readEffortSnapshot() || snap;
          return {
            baseName: cur.modelLabel,
            isClaude: cur.isClaude,
            theme: cur.isClaude ? 'claude' : 'codex',
            effortLevels: cur.levels,
            currentEffort: cur.current?.effort || '',
            locked: cur.levels.length <= 1,
          };
        },
        baseName: snap.modelLabel,
        isClaude: snap.isClaude,
        effortLevels: snap.levels,
        currentEffort: snap.current?.effort || '',
        selectEffort: (effortKeyOrItem) => {
          const cur = readEffortSnapshot() || snap;
          const targetKey =
            typeof effortKeyOrItem === 'object'
              ? effortKeyOrItem.value || effortKeyOrItem.effort
              : String(effortKeyOrItem || '');
          const hit = cur.levels.find(
            (lv) => lv.effort === targetKey || lv.value === targetKey || br.normalizeEffortKey(lv.label) === br.normalizeEffortKey(targetKey)
          );
          if (hit) {
            br.commitOrcaOption(cur.fiberState, null, hit.value);
            syncChipsActive(chipsEl, hit.value);
            if (nativeHostEl && !isPopover) nativeHostEl.removeAttribute('data-ultracode');
            (isPopover ? popoverCrystal : nativeCrystal)?.wake?.();
          }
        },
      };

      const handle = lib.mountCodexEffortSlider({
        container,
        seat,
        document: doc,
        window: G,
        valueElement: valueEl,
        onVisualChange: (info) => {
          if (chipsEl && info) {
            const cur = readEffortSnapshot() || snap;
            if (cur.isUltracodeActive) {
              syncChipsActive(chipsEl, '__none__');
              return;
            }
            const lv = cur.levels[info.index];
            if (lv) syncChipsActive(chipsEl, lv.value);
          }
        },
      });

      const trackEl = container.querySelector('.ces-track');
      if (trackEl) mountCrystalOnTrack(trackEl, isPopover);

      renderChips(chipsEl, snap, (lv) => {
        const cur = readEffortSnapshot() || snap;
        br.commitOrcaOption(cur.fiberState, null, lv.value);
        syncChipsActive(chipsEl, lv.value);
        if (nativeHostEl && !isPopover) nativeHostEl.removeAttribute('data-ultracode');
        setTimeout(() => handle?.refresh?.(), 40);
        (isPopover ? popoverCrystal : nativeCrystal)?.wake?.();
      });

      if (snap.isUltracodeActive) {
        syncChipsActive(chipsEl, '__none__');
      }

      return handle;
    }

    /** 晨线：弯的星空玻璃管。档位和提交仍走同一份快照与 commitOrcaOption */
    function mountHorizonSlider(container, valueEl) {
      const panels = G.__orcaPrismHorizonPanels;
      const snap = readEffortSnapshot();
      if (!panels || !snap) return null;
      const br = getBridge();
      container.textContent = '';
      const tube = panels.slider(container, {
        levels: snap.levels,
        index: snap.currentIndex,
        locked: snap.levels.length <= 1,
        onPick: (lv) => {
          const cur = readEffortSnapshot() || snap;
          br.commitOrcaOption(cur.fiberState, null, lv.value);
          if (valueEl) valueEl.textContent = lv.label;
          nativeHostEl?.removeAttribute('data-ultracode');
        },
      });
      return {
        refresh() {
          const cur = readEffortSnapshot();
          if (cur && tube.index !== cur.currentIndex) tube.set(cur.currentIndex);
        },
        unmount: () => tube.unmount(),
      };
    }

    function syncChipsActive(chipsEl, activeVal) {
      if (!chipsEl) return;
      for (const b of chipsEl.querySelectorAll('.op-effort-chip')) {
        b.setAttribute('data-active', b.getAttribute('data-val') === String(activeVal) ? '1' : '0');
      }
    }

    function renderChips(chipsEl, snap, onPick) {
      if (!chipsEl || !snap) return;
      chipsEl.innerHTML = '';
      for (const lv of snap.levels) {
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = 'op-effort-chip';
        btn.setAttribute('data-val', lv.value);
        btn.setAttribute('data-effort', lv.effort);
        btn.setAttribute('data-active', lv.value === snap.current?.value ? '1' : '0');
        btn.textContent = lv.label;
        btn.addEventListener('click', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          onPick(lv);
        });
        chipsEl.appendChild(btn);
      }
    }

    // ------------------------------------------------------------------------
    // A. Composer 快捷推理强度晶石胶囊 + 独立星空水晶浮层
    // ------------------------------------------------------------------------
    function disposePopoverInstances() {
      if (popoverRaf) {
        cancelAnimationFrame(popoverRaf);
        popoverRaf = 0;
      }
      try {
        popoverCrystal?.dispose?.();
      } catch {}
      try {
        popoverSlider?.unmount?.();
      } catch {}
      popoverCrystal = null;
      popoverCrystalCv = null;
      popoverCrystalTrk = null;
      popoverSlider = null;
    }

    function ensurePopover() {
      if (popoverEl && popoverEl.isConnected) return popoverEl;
      const pop = doc.createElement('div');
      pop.id = POPOVER_ID;
      pop.setAttribute('data-open', '0');
      pop.setAttribute('data-orca-prism-ignore', '1');
      if (inHorizon()) pop.setAttribute('data-hz', '1');
      pop.innerHTML = `
        <div class="op-effort-pop-head">
          <div class="op-effort-pop-title">
            <span class="op-effort-pop-dot"></span>
            <span>${tr('推理强度')}${inHorizon() ? '' : tr(' · 星空水晶轨')}</span>
          </div>
          <span class="op-effort-pop-val" data-ef="val">—</span>
        </div>
        <div class="op-effort-pop-model" data-ef="model">—</div>
        <div class="op-effort-slider-host" data-ef="sliderHost"></div>
        <div class="op-effort-chips" data-ef="chips"></div>
      `;
      pop.addEventListener('click', (ev) => ev.stopPropagation());
      doc.body.appendChild(pop);
      popoverEl = pop;
      return pop;
    }

    function openPopover(anchorEl) {
      if (!isEnabled()) return false;
      const snap = readEffortSnapshot();
      if (!snap) return false;

      const pop = ensurePopover();
      popoverAnchor = anchorEl || getBridge()?.findVisibleModelButton(doc) || doc.getElementById('orca-prism-ctrl-fab');
      disposePopoverInstances();

      const valEl = pop.querySelector('[data-ef="val"]');
      const modelEl = pop.querySelector('[data-ef="model"]');
      const hostEl = pop.querySelector('[data-ef="sliderHost"]');
      const chipsEl = pop.querySelector('[data-ef="chips"]');
      if (valEl) valEl.textContent = snap.current?.label || '—';
      if (modelEl) modelEl.textContent = snap.modelLabel;

      popoverOpen = true;
      lastPopoverSig = `${snap.modelLabel}|${snap.current?.value || ''}|${snap.levels.length}`;
      pop.setAttribute('data-open', '1');

      // 定位：优先弹出在锚点上方，锚点在顶栏时向下弹出（先完成定位再通知宿主做真实几何重叠避让）
      repositionPopover();
      if (typeof onOpenStateChange === 'function') onOpenStateChange(true);

      popoverSlider = mountSliderInto(hostEl, valEl, chipsEl, true);
      // 滑块挂载后按实测高度再校准一次，避免弹窗下缘压住锚点
      repositionPopover();

      if (G.__agMotionEngine?.spring) {
        const anim = G.__agMotionEngine.spring(
          pop,
          [
            { opacity: 0, transform: 'translateY(6px) scale(0.97)' },
            { opacity: 1, transform: 'translateY(0) scale(1)' },
          ],
          { preset: 'snappy' }
        );
        // 对齐上游 v1.0.9 onComposerGeomChange：变换动画结束后作废水晶条等缓存的几何矩形，指针高光立即对准。
        const settle = () => {
          if (popoverOpen && popoverEl === pop) getBridge()?.notifyComposerGeomDirty?.('effort-popover-open');
        };
        if (anim?.finished && typeof anim.finished.then === 'function') anim.finished.then(settle, settle);
      }
      return true;
    }

    /**
     * 与底栏胶囊弹窗共用同一套锚点几何引擎：锚点脱离文档 / 隐藏 / 零矩形时改用可见模型按钮或右上角总开关，
     * 均不可用时退回视口右下角，绝不被夹取到左上角
     */
    function repositionPopover() {
      if (!popoverOpen || !popoverEl || !popoverEl.isConnected) return false;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const geo = G.__orcaPrismPopoverGeometry;
      const candidates = [popoverAnchor, getBridge()?.findVisibleModelButton?.(doc), doc.getElementById('orca-prism-ctrl-fab')];
      const opts = {
        align: 'end',
        alignOffset: 0,
        gap: 10,
        popWidth: popoverEl.offsetWidth || 312,
        popHeight: popoverEl.offsetHeight || 148,
        viewportWidth: vw,
        viewportHeight: vh,
      };
      if (geo?.computePopoverPosition) {
        const picked = geo.pickUsableAnchor(candidates, { width: vw, height: vh });
        if (picked) popoverAnchor = picked.el;
        geo.applyPopoverPosition(popoverEl, geo.computePopoverPosition({ ...opts, anchorRect: picked?.rect || null }));
        return true;
      }
      // 几何模块缺失时的最小安全兜底：仅接受活体非零矩形锚点
      let r = null;
      for (const el of candidates) {
        const rr = el?.isConnected ? el.getBoundingClientRect?.() : null;
        if (rr && rr.width >= 1 && rr.height >= 1) {
          r = rr;
          break;
        }
      }
      r = r || { left: vw - 360, right: vw - 40, top: vh - 100, bottom: vh - 70 };
      const left = Math.max(12, Math.min(vw - opts.popWidth - 12, r.right - opts.popWidth));
      const preferTop = r.top - opts.popHeight - 10;
      const top = Math.max(12, preferTop >= 12 ? preferTop : Math.min(vh - opts.popHeight - 12, r.bottom + 10));
      popoverEl.style.left = `${Math.round(left)}px`;
      popoverEl.style.top = `${Math.round(top)}px`;
      return true;
    }

    function closePopover() {
      if (!popoverOpen && popoverEl?.getAttribute('data-open') !== '1') return;
      popoverOpen = false;
      if (popoverEl) popoverEl.setAttribute('data-open', '0');
      disposePopoverInstances();
      if (typeof onOpenStateChange === 'function') onOpenStateChange(false);
    }

    /**
     * 输入框底栏不再挂载重复的独立思考强度按钮（模型按钮已展示当前强度，下拉内已通栏集成水晶轨）
     */
    function clearLegacyComposerTrigger() {
      for (const el of doc.querySelectorAll(`.${TRIGGER_CLASS}`)) el.remove();
    }

    // ------------------------------------------------------------------------
    // B. 自动增强 Orca 原生模型弹窗内的「推理强度」区域（兼容新版胶囊滑块与旧版单选组，零误伤相邻开关）
    // ------------------------------------------------------------------------
    function isInsidePrismOwned(el) {
      return Boolean(
        el?.closest?.(`[${NATIVE_SLOT_ATTR}="1"], #${POPOVER_ID}, [data-orca-prism-ignore="1"], .ces-root`)
      );
    }

    function readStyleSafe(el) {
      try {
        return typeof G.getComputedStyle === 'function' ? G.getComputedStyle(el) : el?.style || null;
      } catch {
        return el?.style || null;
      }
    }

    const INTERACTIVE_CONTROL_SEL =
      'button, [role="switch"], [role="checkbox"], [role="radio"], [role="button"], input, select, a[href]';

    function isInteractiveVisible(el, excludedEl) {
      if (!el) return false;
      if (excludedEl && (el === excludedEl || excludedEl.contains?.(el))) return false;
      if (isInsidePrismOwned(el)) return false;
      if (el.closest?.('.invisible, [hidden], [aria-hidden="true"]')) return false;
      const cs = readStyleSafe(el);
      if (cs) {
        if (cs.display === 'none' || cs.visibility === 'hidden') return false;
        if (cs.opacity !== undefined && cs.opacity !== '' && Number(cs.opacity) <= 0.05) return false;
      }
      return true;
    }

    function hasVisibleInteractiveControls(container, excludedEl) {
      if (!container) return false;
      if (container.matches?.(INTERACTIVE_CONTROL_SEL) && isInteractiveVisible(container, excludedEl)) {
        return true;
      }
      if (typeof container.querySelectorAll !== 'function') return false;
      const candidates = container.querySelectorAll(INTERACTIVE_CONTROL_SEL);
      for (const el of candidates) {
        if (isInteractiveVisible(el, excludedEl)) return true;
      }
      return false;
    }

    const MODEL_SEARCH_TEXT_RE = /搜索.*模型|search.*model/i;
    function findModelSearchInput(scope) {
      const bridgeFinder = getBridge()?.findModelSelectorSearchInput;
      if (typeof bridgeFinder === 'function') return bridgeFinder(scope);
      if (!scope || typeof scope.querySelectorAll !== 'function') return null;
      for (const input of scope.querySelectorAll('input')) {
        const ph = input.getAttribute?.('placeholder') || input.placeholder || '';
        const aria = input.getAttribute?.('aria-label') || '';
        if (MODEL_SEARCH_TEXT_RE.test(ph) || MODEL_SEARCH_TEXT_RE.test(aria)) return input;
      }
      return null;
    }

    function isFooterOnlyContainer(el, dlg) {
      if (!el || el === dlg || !dlg?.contains?.(el)) return false;
      if (el.querySelector?.('[role="listbox"]')) return false;
      if (findModelSearchInput(el)) return false;
      return true;
    }

    function findNativeSliderElement(dlg) {
      const selectorGroups = [
        '[data-option-id="effort"] [role="slider"], [data-option-id="effort"] input[type="range"]',
        '[role="slider"][aria-label*="推理" i], [role="slider"][aria-label*="effort" i], [role="slider"][aria-label*="thinking" i], input[type="range"][aria-label*="推理" i], input[type="range"][aria-label*="effort" i]',
        '[role="slider"], input[type="range"]',
      ];
      for (const sel of selectorGroups) {
        const list = dlg.querySelectorAll?.(sel) || [];
        for (const el of list) {
          if (isInsidePrismOwned(el)) continue;
          if (el.closest?.('[role="listbox"]')) continue;
          return el;
        }
      }
      return null;
    }

    function resolveSliderEffortTarget(dlg, nativeSliderEl) {
      if (!nativeSliderEl) return null;
      // 优先精确锁定 Orca 新版 [data-option-id="effort"] 包裹层（仅覆盖左侧标签+胶囊滑块，绝不包含右侧开关）
      let effortControlEl = nativeSliderEl.closest?.('[data-option-id="effort"]');
      if (!effortControlEl || !dlg.contains(effortControlEl)) {
        effortControlEl = nativeSliderEl;
        let cur = nativeSliderEl.parentElement;
        for (let i = 0; i < 3 && isFooterOnlyContainer(cur, dlg); i += 1, cur = cur.parentElement) {
          if (cur.querySelector?.('button[data-slot="toggle"], [data-option-id]:not([data-option-id="effort"])')) {
            break;
          }
          effortControlEl = cur;
          if (cur.getAttribute?.('role') === 'group') break;
        }
      }

      const parentRow = isFooterOnlyContainer(effortControlEl.parentElement, dlg) ? effortControlEl.parentElement : null;
      // 如果 parentRow 同级还有开关容器（例如 Ultracode / 快速），将其标记为可排布的 inlineRowEl
      const inlineRowEl =
        parentRow &&
        (parentRow.querySelector?.('button[data-slot="toggle"], [data-option-id]:not([data-option-id="effort"]), .invisible') ||
          /\bflex\b/.test(String(parentRow.className || '')))
          ? parentRow
          : null;

      const rowSection = inlineRowEl && isFooterOnlyContainer(inlineRowEl.parentElement, dlg) ? inlineRowEl.parentElement : null;
      const rowsCol = rowSection && isFooterOnlyContainer(rowSection.parentElement, dlg) ? rowSection.parentElement : null;
      const footerHost = rowsCol || rowSection || inlineRowEl || parentRow || effortControlEl.parentElement;
      if (!footerHost || footerHost === dlg) return null;

      const viewportEls = [];
      for (let cur = footerHost; isFooterOnlyContainer(cur, dlg); cur = cur.parentElement) {
        const cls = String(cur.className || '');
        const hasVar = Boolean(cur.style?.getPropertyValue?.('--option-rows-height'));
        // 同时解除内层 --option-rows-height 视口与新版外层固定高度容器（如 h-[38px]）的高度截断
        const hasFixedHeight = /(?:^|\s)h-\[\d+(?:\.\d+)?px\](?=\s|$)/.test(cls);
        if (hasVar || cls.includes('option-rows-height') || cls.includes('overflow-clip') || hasFixedHeight) {
          viewportEls.push(cur);
        }
      }

      return {
        mode: 'slider',
        footerHost,
        inlineRowEl,
        effortControlEl,
        controlsToHide: [effortControlEl],
        viewportEl: viewportEls[0] || null,
        viewportEls,
      };
    }

    function resolveLegacyRadioTarget(dlg) {
      const radios = Array.from(dlg.querySelectorAll?.('button[role="radio"]') || []).filter(
        (el) => !isInsidePrismOwned(el)
      );
      if (radios.length < 2) return null;

      const rgCandidates = Array.from(dlg.querySelectorAll?.('[role="radiogroup"]') || []).filter(
        (el) => !isInsidePrismOwned(el)
      );
      const radioGroup = rgCandidates[0] || radios[0].closest?.('[role="radiogroup"]') || radios[0].parentElement;
      const footerHost = radioGroup?.parentElement;
      if (!footerHost || footerHost === dlg) return null;

      const controlsToHide = [radioGroup];
      // 仅隐藏纯文本标题等非交互节点，严禁误隐旧版布局下可能并存的功能开关按钮
      for (const child of Array.from(footerHost.children || [])) {
        if (child === radioGroup || isInsidePrismOwned(child)) continue;
        if (child.getAttribute?.(NATIVE_SLOT_ATTR) === '1') continue;
        if (hasVisibleInteractiveControls(child, radioGroup)) continue;
        const toggleSel = '[data-slot="toggle"], [data-option-id]:not([data-option-id="effort"])';
        if (child.matches?.(toggleSel) || child.querySelector?.(toggleSel)) continue;
        controlsToHide.push(child);
      }

      return {
        mode: 'legacy',
        footerHost,
        inlineRowEl: null,
        effortControlEl: radioGroup,
        controlsToHide,
        viewportEl: null,
      };
    }

    function findNativeEffortTarget(dlg) {
      const sliderEl = findNativeSliderElement(dlg);
      if (sliderEl) {
        const resolved = resolveSliderEffortTarget(dlg, sliderEl);
        if (resolved) return resolved;
      }
      return resolveLegacyRadioTarget(dlg);
    }

    function clearNativeEnhancementAttrs() {
      const attrs = [
        NATIVE_HOST_ATTR,
        NATIVE_HOST_MODE_ATTR,
        NATIVE_CONTROL_ATTR,
        NATIVE_ROW_ATTR,
        NATIVE_EMPTY_ROW_ATTR,
        NATIVE_VIEWPORT_ATTR,
      ];
      for (const attr of attrs) {
        for (const el of doc.querySelectorAll(`[${attr}]`)) {
          el.removeAttribute(attr);
        }
      }
    }

    function applyNativeEnhancementMarks(target) {
      if (!target) return;
      target.footerHost.setAttribute(NATIVE_HOST_ATTR, '1');
      target.footerHost.setAttribute(NATIVE_HOST_MODE_ATTR, target.mode);
      const vpList = Array.isArray(target.viewportEls) && target.viewportEls.length
        ? target.viewportEls
        : target.viewportEl
        ? [target.viewportEl]
        : [];
      for (const vp of vpList) {
        vp?.setAttribute?.(NATIVE_VIEWPORT_ATTR, '1');
      }
      for (const ctrl of target.controlsToHide) {
        ctrl?.setAttribute?.(NATIVE_CONTROL_ATTR, '1');
      }
      if (target.inlineRowEl && target.inlineRowEl !== target.effortControlEl && target.inlineRowEl !== target.footerHost) {
        const hasOtherControls = hasVisibleInteractiveControls(target.inlineRowEl, target.effortControlEl);
        if (hasOtherControls) {
          target.inlineRowEl.removeAttribute(NATIVE_EMPTY_ROW_ATTR);
          target.inlineRowEl.setAttribute(NATIVE_ROW_ATTR, '1');
        } else {
          target.inlineRowEl.removeAttribute(NATIVE_ROW_ATTR);
          target.inlineRowEl.setAttribute(NATIVE_EMPTY_ROW_ATTR, '1');
        }
      }
    }

    function disposeNativeEnhancement() {
      if (nativeRaf) {
        cancelAnimationFrame(nativeRaf);
        nativeRaf = 0;
      }
      try {
        nativeCrystal?.dispose?.();
      } catch {}
      try {
        nativeSlider?.unmount?.();
      } catch {}
      nativeCrystal = null;
      nativeCrystalCv = null;
      nativeCrystalTrk = null;
      nativeSlider = null;
      if (nativeHostEl) {
        nativeHostEl.remove();
        nativeHostEl = null;
      }
      nativeContainerEl = null;
      clearNativeEnhancementAttrs();
      lastNativeSig = '';
      lastNativeVal = '';
    }

    function syncNativePopoverEnhancement() {
      if (!isEnabled()) {
        disposeNativeEnhancement();
        return;
      }
      const dialogs = doc.querySelectorAll('[role="dialog"]');
      let targetDialog = null;
      let nativeTarget = null;
      for (const dlg of dialogs) {
        if (dlg.id === POPOVER_ID) continue;
        const hasSearch = findModelSearchInput(dlg);
        if (!hasSearch || !getBridge()?.isVisibleElement(dlg)) continue;
        const resolved = findNativeEffortTarget(dlg);
        if (resolved) {
          targetDialog = dlg;
          nativeTarget = resolved;
          break;
        }
      }

      if (!targetDialog || !nativeTarget) {
        if (nativeHostEl || nativeContainerEl) disposeNativeEnhancement();
        return;
      }

      const snap = readEffortSnapshot();
      if (!snap || snap.levels.length < 2) {
        if (nativeHostEl || nativeContainerEl) disposeNativeEnhancement();
        return;
      }

      const levelsSig = `${snap.modelLabel}|${nativeTarget.mode}|${snap.levels.map((lv) => lv.value).join(',')}`;
      const curVal = snap.isUltracodeActive ? 'ultracode' : String(snap.current?.value || '');

      if (
        nativeHostEl &&
        targetDialog.contains(nativeHostEl) &&
        nativeContainerEl === nativeTarget.footerHost &&
        levelsSig === lastNativeSig
      ) {
        // React 重渲染或切换模型开关时，实时同步隐藏标记与右侧开关行显隐状态
        applyNativeEnhancementMarks(nativeTarget);
        if (snap.isUltracodeActive) nativeHostEl.setAttribute('data-ultracode', '1');
        else nativeHostEl.removeAttribute('data-ultracode');

        if (curVal !== lastNativeVal) {
          lastNativeVal = curVal;
          const valEl = nativeHostEl.querySelector('[data-ef="val"]');
          const chipsEl = nativeHostEl.querySelector('[data-ef="chips"]');
          if (valEl && snap.current) valEl.textContent = snap.current.label;
          if (chipsEl) syncChipsActive(chipsEl, snap.isUltracodeActive ? '__none__' : curVal);
        }
        nativeSlider?.refresh?.();
        return;
      }

      disposeNativeEnhancement();
      const { footerHost } = nativeTarget;
      if (!footerHost) return;

      // 在原生底部容器与推理控件精准打标：保留右侧 Ultracode / 快速 等独立开关可见可点
      nativeContainerEl = footerHost;
      applyNativeEnhancementMarks(nativeTarget);

      const slot = doc.createElement('div');
      slot.className = 'op-native-effort-slot';
      slot.setAttribute(NATIVE_SLOT_ATTR, '1');
      slot.setAttribute('data-orca-prism-ignore', '1');
      if (inHorizon()) slot.setAttribute('data-hz', '1');
      if (snap.isUltracodeActive) slot.setAttribute('data-ultracode', '1');
      slot.innerHTML = `
        <div class="op-effort-pop-head op-native-effort-head">
          <span class="op-effort-pop-title"><span class="op-effort-pop-dot"></span>${tr('推理强度')}${inHorizon() ? '' : tr(' · 星空水晶轨')}</span>
          <span class="op-effort-pop-val" data-ef="val">${snap.current?.label || '—'}</span>
        </div>
        <div class="op-effort-slider-host" data-ef="sliderHost"></div>
        <div class="op-effort-chips op-native-effort-chips" data-ef="chips"></div>
      `;
      slot.addEventListener('click', (ev) => ev.stopPropagation());
      footerHost.insertBefore(slot, footerHost.firstChild);
      nativeHostEl = slot;
      lastNativeSig = levelsSig;
      lastNativeVal = curVal;

      const valEl = slot.querySelector('[data-ef="val"]');
      const hostEl = slot.querySelector('[data-ef="sliderHost"]');
      const chipsEl = slot.querySelector('[data-ef="chips"]');
      nativeSlider = mountSliderInto(hostEl, valEl, chipsEl, false);
    }

    const onPointerMove = (ev) => {
      lastPtr.x = ev.clientX;
      lastPtr.y = ev.clientY;
      if (popoverOpen && popoverCrystal) {
        popoverCrystal.setPointerClient?.(ev.clientX, ev.clientY);
        if (!popoverRaf && !isPaused() && !isMotionOff()) {
          popoverLastMs = performance.now();
          popoverRaf = requestAnimationFrame(stepPopoverCrystal);
        }
      }
      if (nativeCrystal && nativeHostEl?.isConnected) {
        nativeCrystal.setPointerClient?.(ev.clientX, ev.clientY);
        if (!nativeRaf && !isPaused() && !isMotionOff()) {
          nativeLastMs = performance.now();
          nativeRaf = requestAnimationFrame(stepNativeCrystal);
        }
      }
    };

    const onWindowWake = () => {
      if (destroyed || isPaused() || isMotionOff()) return;
      if (popoverOpen && popoverCrystal && !popoverRaf) {
        popoverLastMs = 0;
        popoverRaf = requestAnimationFrame(stepPopoverCrystal);
      }
      if (nativeCrystal && nativeHostEl?.isConnected && !nativeRaf) {
        nativeLastMs = 0;
        nativeRaf = requestAnimationFrame(stepNativeCrystal);
      }
    };

    const onDocClick = (ev) => {
      if (!popoverOpen) return;
      if (popoverEl && popoverEl.contains(ev.target)) return;
      if (ev.target?.closest?.(`.${TRIGGER_CLASS}`)) return;
      closePopover();
    };

    const onKeyDown = (ev) => {
      if (ev.key === 'Escape' && popoverOpen) closePopover();
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true, capture: true });
    window.addEventListener('focus', onWindowWake);
    doc.addEventListener('visibilitychange', onWindowWake);
    doc.addEventListener('click', onDocClick, true);
    doc.addEventListener('keydown', onKeyDown, true);

    function suspendAll() {
      closePopover();
      disposeNativeEnhancement();
      if (popoverEl) {
        popoverEl.remove();
        popoverEl = null;
      }
      for (const el of doc.querySelectorAll(`.${TRIGGER_CLASS}, [${NATIVE_SLOT_ATTR}]`)) el.remove();
      clearNativeEnhancementAttrs();
      doc.getElementById('ag-codex-effort-slider-styles')?.remove();
    }

    return {
      openPopover,
      closePopover,
      repositionPopover,
      suspend: suspendAll,
      wake: onWindowWake,
      isOpen: () => popoverOpen,
      sync() {
        if (destroyed) return;
        if (!isEnabled()) {
          suspendAll();
          return;
        }
        clearLegacyComposerTrigger();
        syncNativePopoverEnhancement();
        if (popoverOpen) {
          const snap = readEffortSnapshot();
          if (!snap) {
            closePopover();
          } else {
            const sig = `${snap.modelLabel}|${snap.current?.value || ''}|${snap.levels.length}`;
            if (sig !== lastPopoverSig) {
              lastPopoverSig = sig;
              const valEl = popoverEl?.querySelector('[data-ef="val"]');
              const modelEl = popoverEl?.querySelector('[data-ef="model"]');
              const chipsEl = popoverEl?.querySelector('[data-ef="chips"]');
              if (valEl && snap.current) valEl.textContent = snap.current.label;
              if (modelEl) modelEl.textContent = snap.modelLabel;
              if (chipsEl && snap.current) syncChipsActive(chipsEl, snap.current.value);
              popoverSlider?.refresh?.();
            }
          }
        }
      },
      getDebugState() {
        const snap = readEffortSnapshot();
        return {
          enabled: isEnabled(),
          popoverOpen,
          levels: snap ? snap.levels.map((l) => ({ effort: l.effort, label: l.label, adaptive: l.adaptive })) : [],
          current: snap?.current?.effort || null,
          crystalMode: popoverCrystal?.getDebugState?.()?.rendererMode || nativeCrystal?.getDebugState?.()?.rendererMode || 'idle',
          nativeEnhanced: Boolean(nativeHostEl && nativeHostEl.isConnected),
          nativeMode: nativeContainerEl?.getAttribute?.(NATIVE_HOST_MODE_ATTR) || null,
          nativeCrystalMode: nativeCrystal?.getDebugState?.()?.rendererMode || 'idle',
          hasTrigger: Boolean(doc.querySelector(`.${TRIGGER_CLASS}`)),
        };
      },
      destroy() {
        if (destroyed) return;
        destroyed = true;
        window.removeEventListener('pointermove', onPointerMove, { capture: true });
        window.removeEventListener('focus', onWindowWake);
        doc.removeEventListener('visibilitychange', onWindowWake);
        doc.removeEventListener('click', onDocClick, true);
        doc.removeEventListener('keydown', onKeyDown, true);
        closePopover();
        disposeNativeEnhancement();
        popoverEl?.remove();
        popoverEl = null;
        for (const el of doc.querySelectorAll(`.${TRIGGER_CLASS}, [${NATIVE_SLOT_ATTR}]`)) el.remove();
        clearNativeEnhancementAttrs();
        doc.getElementById('ag-codex-effort-slider-styles')?.remove();
      },
    };
  }

  G.__orcaPrismEffortBridge = {
    createEffortSliderBridge,
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
