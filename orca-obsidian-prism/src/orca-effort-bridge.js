// ============================================================================
// Orca Obsidian Prism — 星空粒子推理强度滑块 + WebGL2 切面水晶条桥接器
// 直接驱动上游 vendor/effort-slider/upstream-client.js（22 颗黄金比例星尘物理滑块）
// 与 vendor/crystal-prism-core.js（WebGL2 Voronoi 切面折射水晶条 + 4 路异步星芒）
// 铁律：当选项包含「自适应 / Adaptive」时，强制排在第一位！
// ============================================================================
(function (G) {
  'use strict';

  const POPOVER_ID = 'orca-prism-effort-popover';
  const TRIGGER_CLASS = 'op-effort-trigger';
  const NATIVE_SLOT_ATTR = 'data-orca-prism-effort-slot';
  const NATIVE_HOST_ATTR = 'data-orca-prism-native-effort-host';

  function createEffortSliderBridge({ getConfig, isDarkTheme, onOpenStateChange } = {}) {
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
     * 读取当前 Orca 活跃会话的推理强度快照（自适应强制排第一位）
     */
    function readEffortSnapshot() {
      const br = getBridge();
      if (!br) return null;
      const st = br.readOrcaFiberState();
      if (!st?.effortOption?.kind?.choices?.length) return null;

      const sorted = br.sortEffortChoicesAdaptiveFirst(st.effortOption.kind.choices);
      const curVal = String(st.effortOption.kind.currentValue || '');
      const curKey = br.normalizeEffortKey(curVal);
      const modelVal = String(st.modelOption?.kind?.currentValue || '');
      const modelChoice = (st.modelOption?.kind?.choices || []).find((c) => String(c.value) === modelVal);
      const modelLabel = String(modelChoice?.label || modelVal || 'Model');

      const levels = sorted.map((item) => {
        const zhLbl = br.EFFORT_ZH_LABELS[item.key] || item.label;
        return {
          effort: item.key || item.value,
          value: item.value,
          label: item.adaptive ? '自适应' : zhLbl,
          rawLabel: item.label,
          adaptive: item.adaptive,
        };
      });

      let currentIndex = levels.findIndex((lv) => lv.value === curVal || lv.effort === curKey);
      if (currentIndex < 0) currentIndex = 0;

      return {
        fiberState: st,
        modelLabel,
        isClaude: /claude|opus|sonnet|haiku/i.test(modelLabel),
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
      if (!doc.hidden && !isMotionOff()) {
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
      if (!doc.hidden && !isMotionOff()) {
        nativeRaf = requestAnimationFrame(stepNativeCrystal);
      }
    }

    /**
     * 在给定容器内挂载「星空 22 粒子滑块 + WebGL2 切面水晶条 + 快捷档位按钮」
     */
    function mountSliderInto(container, valueEl, chipsEl, isPopover) {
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
        setTimeout(() => handle?.refresh?.(), 40);
        (isPopover ? popoverCrystal : nativeCrystal)?.wake?.();
      });

      return handle;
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
      pop.innerHTML = `
        <div class="op-effort-pop-head">
          <div class="op-effort-pop-title">
            <span class="op-effort-pop-dot"></span>
            <span>推理强度 · 星空水晶轨</span>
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
      const r = popoverAnchor?.getBoundingClientRect?.() || { left: window.innerWidth - 360, right: window.innerWidth - 40, top: window.innerHeight - 100, bottom: window.innerHeight - 70 };
      const popW = 312;
      const popH = 148;
      const left = Math.max(12, Math.min(window.innerWidth - popW - 12, r.right - popW));
      const preferTop = r.top - popH - 10;
      const top = preferTop >= 12 ? preferTop : Math.min(window.innerHeight - popH - 12, r.bottom + 10);
      pop.style.left = `${Math.round(left)}px`;
      pop.style.top = `${Math.round(top)}px`;
      if (typeof onOpenStateChange === 'function') onOpenStateChange(true);

      popoverSlider = mountSliderInto(hostEl, valEl, chipsEl, true);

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
    // B. 自动增强 Orca 原生模型弹窗内的「推理强度」区域（整行通栏替换，隐藏原生重复按钮）
    // ------------------------------------------------------------------------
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
      if (nativeContainerEl) {
        nativeContainerEl.removeAttribute(NATIVE_HOST_ATTR);
        nativeContainerEl = null;
      }
      for (const staleHost of doc.querySelectorAll(`[${NATIVE_HOST_ATTR}]`)) {
        staleHost.removeAttribute(NATIVE_HOST_ATTR);
      }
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
      for (const dlg of dialogs) {
        if (dlg.id === POPOVER_ID) continue;
        const radios = dlg.querySelectorAll('button[role="radio"]');
        const hasSearch = dlg.querySelector('input[placeholder*="搜索模型" i], input[placeholder*="Search model" i]');
        if (radios.length >= 2 && hasSearch && getBridge()?.isVisibleElement(dlg)) {
          targetDialog = dlg;
          break;
        }
      }

      if (!targetDialog) {
        if (nativeHostEl || nativeContainerEl) disposeNativeEnhancement();
        return;
      }

      const snap = readEffortSnapshot();
      if (!snap || snap.levels.length < 2) {
        if (nativeHostEl || nativeContainerEl) disposeNativeEnhancement();
        return;
      }

      const levelsSig = `${snap.modelLabel}|${snap.levels.map((lv) => lv.value).join(',')}`;
      const curVal = String(snap.current?.value || '');

      if (nativeHostEl && targetDialog.contains(nativeHostEl) && levelsSig === lastNativeSig) {
        if (curVal !== lastNativeVal) {
          lastNativeVal = curVal;
          const valEl = nativeHostEl.querySelector('[data-ef="val"]');
          const chipsEl = nativeHostEl.querySelector('[data-ef="chips"]');
          if (valEl && snap.current) valEl.textContent = snap.current.label;
          if (chipsEl) syncChipsActive(chipsEl, curVal);
        }
        nativeSlider?.refresh?.();
        return;
      }

      disposeNativeEnhancement();
      const radios = targetDialog.querySelectorAll('button[role="radio"]');
      const radioGroup =
        targetDialog.querySelector('[role="radiogroup"]') ||
        radios[0]?.closest?.('[role="radiogroup"]') ||
        radios[0]?.parentElement;
      const footerHost = radioGroup?.parentElement;
      if (!footerHost) return;

      // 在原生底部容器打标：由 CSS 切换为通栏块级布局并无损隐藏原生标题与重复单选按钮
      footerHost.setAttribute(NATIVE_HOST_ATTR, '1');
      nativeContainerEl = footerHost;

      const slot = doc.createElement('div');
      slot.className = 'op-native-effort-slot';
      slot.setAttribute(NATIVE_SLOT_ATTR, '1');
      slot.setAttribute('data-orca-prism-ignore', '1');
      slot.innerHTML = `
        <div class="op-effort-pop-head op-native-effort-head">
          <span class="op-effort-pop-title"><span class="op-effort-pop-dot"></span>推理强度 · 星空水晶轨</span>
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
        if (!popoverRaf && !doc.hidden && !isMotionOff()) {
          popoverLastMs = performance.now();
          popoverRaf = requestAnimationFrame(stepPopoverCrystal);
        }
      }
      if (nativeCrystal && nativeHostEl?.isConnected) {
        nativeCrystal.setPointerClient?.(ev.clientX, ev.clientY);
        if (!nativeRaf && !doc.hidden && !isMotionOff()) {
          nativeLastMs = performance.now();
          nativeRaf = requestAnimationFrame(stepNativeCrystal);
        }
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
      for (const el of doc.querySelectorAll(`[${NATIVE_HOST_ATTR}]`)) el.removeAttribute(NATIVE_HOST_ATTR);
      doc.getElementById('ag-codex-effort-slider-styles')?.remove();
    }

    return {
      openPopover,
      closePopover,
      suspend: suspendAll,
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
          nativeCrystalMode: nativeCrystal?.getDebugState?.()?.rendererMode || 'idle',
          hasTrigger: Boolean(doc.querySelector(`.${TRIGGER_CLASS}`)),
        };
      },
      destroy() {
        if (destroyed) return;
        destroyed = true;
        window.removeEventListener('pointermove', onPointerMove, { capture: true });
        doc.removeEventListener('click', onDocClick, true);
        doc.removeEventListener('keydown', onKeyDown, true);
        closePopover();
        disposeNativeEnhancement();
        popoverEl?.remove();
        popoverEl = null;
        for (const el of doc.querySelectorAll(`.${TRIGGER_CLASS}, [${NATIVE_SLOT_ATTR}]`)) el.remove();
        for (const el of doc.querySelectorAll(`[${NATIVE_HOST_ATTR}]`)) el.removeAttribute(NATIVE_HOST_ATTR);
        doc.getElementById('ag-codex-effort-slider-styles')?.remove();
      },
    };
  }

  G.__orcaPrismEffortBridge = {
    createEffortSliderBridge,
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
