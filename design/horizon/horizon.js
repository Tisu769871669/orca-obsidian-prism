/* 晨线 · 地平线（window.Horizon.mount）
 * 一层东西：光、刻度、宠物、星都放在同一个层里。输入变高时整层平移，弧度和光一点不变，也不用重画。
 * 它只需要知道三件事：输入内容有多高、星该是什么状态、宠物怎么摆。
 *
 *   const h = Horizon.mount({ pane, composer, body, scroller, onSend, onStop, onQueue });
 *   body 是输入框里会变高的那一块（报错、图片、文字包在一起），不含最底下的工具栏
 *   h.setState({ star, focused, queued, ctx, dark, span, pets });   h.refit();   h.flash();   h.dispose();
 */
(() => {
'use strict';
const P = window.HorizonPaint;
const EASE = 'cubic-bezier(.22,1,.36,1)';
const PEAK = 130;          // 弧顶在这一层里的位置，上面留给天光
const GAP = 24;            // 弧的左端到第一行字
const div = (cls, html = '') => { const e = document.createElement('div'); e.className = cls; e.innerHTML = html; return e; };
const setA = (el, k, v) => { if (el.getAttribute(k) !== String(v)) el.setAttribute(k, v); };

const TIPS = { empty: '先写点什么', ready: '发送', queue: '排队发送', busy: '停止', error: '再发一次' };

function mount({ pane, composer, body, scroller, onSend, onStop, onFocusRequest, onQueue, mountPets }) {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const layer = div('hz-layer'); layer.setAttribute('data-orca-prism-ignore', '1');
  layer.innerHTML = `<div class="hz-earth"></div><div class="hz-art"></div><div class="hz-sun"></div><div class="hz-shade"></div><div class="hz-glass"></div><div class="hz-edge"></div><div class="hz-hit"></div>
    <div class="hz-ruler"></div><div class="hz-pets"></div><button type="button" class="hz-queue" hidden></button><i class="hz-spark" aria-hidden="true"></i>
    <button type="button" class="hz-stop2" tabindex="-1" aria-label="停止" data-tip="停止"><b></b></button>
    <button type="button" class="hz-star"><span class="hz-hoop"></span>${P.star(50, 'rest')}${P.star(50, 'hot')}${P.star(50, 'bad')}<b class="hz-square"></b></button>`;
  // 光层比窗口高：外面套一个裁切框，不然焦点落到星上时浏览器会把整页滚过去
  const frame = div('hz-frame'); frame.append(layer); pane.append(frame);
  const $ = (s) => layer.querySelector(s), art = $('.hz-art'), sunBox = $('.hz-sun'), glass = $('.hz-glass'), shadeBox = $('.hz-shade'), edge = $('.hz-edge'), hit = $('.hz-hit'), earth = $('.hz-earth'), rulerBox = $('.hz-ruler'), petBox = $('.hz-pets'), queue = $('.hz-queue'), star = $('.hz-star'), stop2 = $('.hz-stop2'), spark = $('.hz-spark');

  const S = { star: 'empty', focused: false, queued: 0, ctx: { pct: 0, known: true }, dark: true, span: 'full', pets: 'composer' };
  let geo = null, peak = null, artKey = '', rulerKey = '', editorH = 0, guardUntil = 0, dead = false;
  const pal = () => (S.dark ? P.DARK : P.LIGHT), dpr = () => Math.min(2.4, Math.max(1.5, devicePixelRatio || 1));

  /* 位置每次都算（便宜）；画布只在宽度停下来或深浅变了才重画，拖动时先把旧的拉宽顶着 */
  let paintLater = 0;
  function paint() {
    paintLater = 0; if (dead || !geo) return;
    const sun = P.sunlight(geo, pal(), dpr()), sky = P.skyline(geo, geo.h, pal(), dpr());
    art.replaceChildren(sky); sunBox.replaceChildren(sun);
  }
  function draw() {
    const paneR = pane.getBoundingClientRect(), left = S.span === 'full' ? Math.round(paneR.left - pane.parentElement.getBoundingClientRect().left) : 0;
    const cw = Math.min(708, paneR.width - (paneR.width < 640 ? 32 : 60)), c0 = left + (paneR.width - cw) / 2, width = Math.round(paneR.width + left);
    if (!(cw > 200)) return false;
    const look = [S.dark, dpr(), S.span].join(), key = [width, left, Math.round(cw), look].join();
    if (key === artKey) { drawRuler(); return true; }
    geo = P.arc({ width, left, col: [c0, c0 + cw], peak: PEAK }); geo.h = Math.ceil(Math.min(430, Math.max(geo.y(0), geo.y(width)) + 46));
    composer.style.left = c0 - left + 'px'; composer.style.width = cw + 'px';
    const fresh = !art.firstChild || look !== artKey.split(',').slice(-3).join(); artKey = key; rulerKey = '';
    frame.style.left = -left + 'px'; frame.style.width = width + 'px';
    const path = P.arcPath(geo, 1400), sy = geo.y(geo.sun), x1 = geo.sun - 34;
    for (const e of [hit, glass, shadeBox]) e.style.clipPath = `path("${path}")`;
    for (const [k, v] of [['--x0', c0 - 70], ['--x1', c0 + cw + 60], ['--top', PEAK], ['--left', left]]) layer.style.setProperty(k, v + 'px');
    edge.innerHTML = `<svg width="${width}" height="${geo.h}" fill="none"><path d="M${c0} ${geo.y(c0) + 1.5}A${geo.R} ${geo.R} 0 0 1 ${x1} ${geo.y(x1) + 1.5}" stroke="currentColor" stroke-width="2"/></svg>`;
    earth.style.top = geo.h + 'px';
    for (const e of [star, spark]) { e.style.left = geo.sun + 'px'; e.style.top = sy + 'px'; }
    const s2 = geo.sun - 54; stop2.style.left = s2 + 'px'; stop2.style.top = geo.y(s2) + 'px';
    queue.style.right = width - (c0 + cw) + 'px'; queue.style.top = PEAK + geo.low + 3 + 'px'; queue.classList.toggle('tight', cw < 600);
    sunBox.style.left = geo.sun - 450 + 'px'; sunBox.style.top = sy - 130 + 'px';
    layoutPets(); clearTimeout(paintLater);
    if (fresh) paint(); else { art.firstChild.style.width = width + 'px'; paintLater = setTimeout(paint, 150); }
    drawRuler(); return true;
  }
  function drawRuler() {
    if (!geo) return;
    const { pct = 0, known = true, tick = 0, tone = '' } = S.ctx, key = [artKey, Math.round(pct), known, tick, tone].join('|');
    if (key === rulerKey) return; rulerKey = key;
    const c = P.ruler(geo, pal(), { pct, known, tick, tone }, dpr()); c.style.top = c.y + 'px'; rulerBox.replaceChildren(c);
  }

  /* ---- 宠物：用原来的活动脚本。它们自己走平地，这里只按脚下的弧补一个高低差 ---- */
  let stage = null, petWatch = null;
  const footing = (el) => { const m = /translate3d\(([-\d.]+)px/.exec(el.style.transform); return m ? Number(m[1]) + 48 : null; };
  function stand(el) {
    const x = footing(el); if (x === null || !geo) return;
    const px = petBox.offsetLeft + x, y = geo.y(px) - PEAK, tilt = Math.atan((px - geo.cx) / geo.R) * 180 / Math.PI;
    const t = `0px ${y.toFixed(1)}px`, r = `${tilt.toFixed(2)}deg`;
    if (el.style.translate !== t) el.style.translate = t; if (el.style.rotate !== r) el.style.rotate = r;
  }
  function layoutPets() {
    if (!geo) return;
    const x0 = geo.col[0] - 4, w = Math.max(200, geo.sun - 96 - x0);
    petBox.style.left = x0 + 'px'; petBox.style.width = w + 'px'; petBox.style.top = PEAK - 81 + 'px';
    petBox.querySelectorAll('.ag-v2-mascot-actor').forEach(stand);
    const prop = petBox.querySelector('.ag-v2-habitat-prop'); if (prop) prop.style.translate = `0 ${(geo.y(x0 + w - 40) - PEAK).toFixed(1)}px`;
  }
  function syncPets() {
    const on = S.pets === 'composer';
    if (on && !stage && mountPets) {
      stage = mountPets(petBox);
      petWatch = new MutationObserver((l) => { for (const m of l) if (m.target.classList?.contains('ag-v2-mascot-actor')) stand(m.target); });
      petWatch.observe(petBox, { subtree: true, attributes: true, attributeFilter: ['style'] });
      layoutPets(); rim();
    } else if (!on && stage) { petWatch?.disconnect(); petWatch = null; stage.dispose?.(); stage = null; petBox.replaceChildren(); }
  }
  // 星亮着时，宠物朝星的一侧染上暖光
  const rim = () => stage?.setRimLight?.({ active: S.star === 'ready' || S.star === 'queue', strength: .7, localX: geo ? geo.sun - petBox.offsetLeft : 400, toneKey: 'amber', dark: S.dark });

  /* ---- 高低：量输入内容有多高，把整层放到那个位置；从眼前的位置接着动，不会跳 ---- */
  const shown = (el) => { const t = getComputedStyle(el).translate; return t === 'none' ? 0 : parseFloat(t.split(' ')[1] || 0) || 0; };
  function glide(el, from, ms, clip = 0) {
    el.getAnimations().forEach((a) => a.id === 'hz-rise' && a.cancel());
    if (reduce.matches || Math.abs(from) < .5) return;
    const k = [{ translate: `0 ${from}px` }, { translate: '0 0' }];
    if (clip > 0) { k[0].clipPath = `inset(-40px -40px ${clip}px -40px)`; k[1].clipPath = 'inset(-40px -40px 0px -40px)'; }
    el.animate(k, { duration: ms, easing: EASE, id: 'hz-rise' });
  }
  function refit({ still = false } = {}) {
    if (dead || !draw()) return;
    const H = pane.clientHeight, next = Math.round(H - composer.offsetHeight - geo.low - GAP - PEAK), eh = body.offsetHeight;
    // 正文最后一行停在宠物（或弧顶的光）上面
    const head = S.pets === 'composer' ? 46 : 22, dock = Math.round(H - (next + PEAK) + head);
    if (peak === next && editorH === eh) { if (scroller) scroller.style.bottom = dock + 'px'; return; }
    const was = peak, wasE = editorH, pinned = scroller && scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 24;
    const moved = was === null ? 0 : was + shown(layer) - next, moveE = was === null ? 0 : eh - wasE + shown(body);
    peak = next; editorH = eh;
    layer.style.transform = `translate3d(0,${next}px,0)`;
    if (scroller) { scroller.style.bottom = dock + 'px'; if (pinned) scroller.scrollTop = 1e7; }
    if (still || was === null) { for (const e of [layer, body, scroller]) e?.getAnimations().forEach((a) => a.id === 'hz-rise' && a.cancel()); return; }
    const ms = Math.min(340, 170 + Math.abs(moved) * .8);
    glide(layer, moved, ms); glide(body, moveE, ms, moveE); if (scroller && pinned) glide(scroller, moved, ms);
  }

  /* ---- 星的状态 ---- */
  function setState(next = {}) {
    const before = { ...S }; Object.assign(S, next);
    if (S.star !== before.star) guardUntil = clicked && (before.star === 'busy' || S.star === 'busy') ? performance.now() + 600 : 0; // 用鼠标点出来的切换：挡掉双击的第二下，不会发出去又马上停掉
    setA(layer, 'data-star', S.star); setA(layer, 'data-focus', S.focused ? 1 : 0); setA(layer, 'data-dark', S.dark ? 1 : 0);
    const tip = TIPS[S.star], key = S.star === 'busy' ? 'Esc' : S.star === 'empty' ? '' : 'Enter'; setA(star, 'aria-label', tip); setA(star, 'data-tip', key ? tip + '  ' + key : tip);
    setA(star, 'aria-disabled', S.star === 'empty'); stop2.tabIndex = S.star === 'queue' ? 0 : -1;
    if (queue.dataset.n !== String(S.queued)) { queue.dataset.n = S.queued; queue.hidden = !S.queued; queue.innerHTML = P.star(11, 'cool').repeat(Math.min(3, S.queued)) + `<em>${S.queued}<span> 条排队</span></em>`; setA(queue, 'aria-label', `${S.queued} 条在排队，点开看`); }
    if (S.pets !== before.pets || (S.pets === 'composer' && !stage)) syncPets();
    if (S.star !== before.star || S.dark !== before.dark) rim();
    if (S.dark !== before.dark || S.span !== before.span || S.pets !== before.pets) refit({ still: true }); else drawRuler();
  }
  /* 发送时亮一下，一颗小星飞上去。播一次就停 */
  function flash() {
    if (reduce.matches) return;
    sunBox.animate([{ filter: 'brightness(1)' }, { filter: 'brightness(1.9)', offset: .22 }, { filter: 'brightness(1)' }], { duration: 620, easing: 'ease-out' });
    spark.animate([{ opacity: 0, translate: '0 0', scale: .5 }, { opacity: 1, translate: '0 -26px', scale: 1, offset: .2 }, { opacity: 0, translate: '0 -190px', scale: .35 }], { duration: 640, easing: 'cubic-bezier(.3,.1,.3,1)' });
  }

  let clicked = false;
  const act = (ev) => { ev.preventDefault(); if (performance.now() < guardUntil) return; clicked = ev.detail > 0; try { run(); } finally { clicked = false; } };
  const run = () => { if (S.star === 'busy') onStop?.(); else if (S.star === 'empty') onFocusRequest?.(); else onSend?.(); };
  star.addEventListener('click', act);
  star.addEventListener('mousedown', (e) => e.preventDefault()); // 点星不丢输入焦点
  stop2.addEventListener('mousedown', (e) => e.preventDefault());
  stop2.addEventListener('click', () => { if (performance.now() >= guardUntil) onStop?.(); });
  queue.addEventListener('click', () => onQueue?.(queue));
  // 弧线、宠物和输入区上滚滚轮也能翻正文；输入框自己能滚时归它
  const wheel = (e) => { if (!scroller || e.defaultPrevented) return; for (let n = e.target; n && n !== pane; n = n.parentElement) if (n === scroller || (n.scrollHeight > n.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(n).overflowY))) return; scroller.scrollTop += e.deltaMode ? e.deltaY * 24 : e.deltaY; };
  pane.addEventListener('wheel', wheel, { passive: true });
  hit.addEventListener('mousedown', (e) => { e.preventDefault(); onFocusRequest?.(); });
  const ro = new ResizeObserver((list) => refit({ still: list.some((e) => e.target === pane) }));
  ro.observe(pane); ro.observe(composer);
  setState({}); refit({ still: true });
  return {
    setState, refit, flash, get geo() { return geo; }, get peak() { return peak; }, layer, star,
    dispose() { dead = true; clearTimeout(paintLater); pane.removeEventListener('wheel', wheel); ro.disconnect(); petWatch?.disconnect(); stage?.dispose?.(); frame.remove(); },
  };
}
window.Horizon = Object.freeze({ mount });
})();
