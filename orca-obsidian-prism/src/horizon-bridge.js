/* 晨线外观 · 接到 Orca 的输入框上（__orcaPrismHorizonBridge）
 *
 * 只做三件事：给输入框上方留出一段天空，在它背后画一层地平线，把 Orca 自己的发送 / 停止键摆到星的位置。
 *   - 发送键还是 Orca 那一个：点击、禁用、提示、防双击、排队和插话都没有另写，这里只改它的位置和样子（horizon.css）。
 *   - 不碰编辑器里的内容和事件，输入法、粘贴、拖文件、撤销、选字都照旧。
 *   - 光层插在输入区里、排在内容后面，不接鼠标；星亮不亮、在不在干活大多由样式直接看 Orca 的属性。
 * 找不到熟悉的结构就不碰那个输入框（它保持 Orca 原样）；任何一处抛错交给 onFail，由运行时整套退回经典外观。
 * 没有定时循环：何时重看由运行时的同步节奏决定，尺寸变化靠 ResizeObserver。
 */
(function (G) {
'use strict';
const { tr } = globalThis.__orcaPrismI18n;
const doc = G.document;
const PEAK = 130;                       // 弧顶在光层里的位置，上面留给天光
const GAP = 20;                         // 弧的左端到第一行字
const HEAD = { full: 46, low: 27 };     // 弧顶以上留多少：站得下宠物 / 只放得下光
const MIN_W = 340, MIN_H = 300;
const EDITOR = '[data-native-chat-prompt-editor], [contenteditable="true"], textarea';
const EASE = 'cubic-bezier(.22,1,.36,1)';
const NOT_GROUND = 'p, span, img, svg, a, button, input, textarea, select, li, label, [role], [contenteditable], [data-orca-prism-ignore]';

function createHorizonBridge({ onFail, onNote = () => {}, isExcluded = () => false, canAnimate = () => true }) {
  const P = G.__orcaPrismHorizonPaint;
  if (!P) throw new Error(tr('晨线画法模块没有载入'));
  const cards = doc.getElementsByClassName('native-chat-composer-card');
  const live = new Map();
  // 位置怎么都对不上的输入框：放过它，保持 Orca 原样；接连好几个都这样才算晨线本身坏了
  const givenUp = new WeakSet();
  let gaveUp = 0;
  let drawnLook = '';
  let dead = false, dark = true, primary = null, ctx = { known: false }, petsOn = false, petHost = null, petWatch = null, under = null;
  const dpr = () => Math.min(2.4, Math.max(1.5, G.devicePixelRatio || 1)), pal = () => (dark ? P.DARK : P.LIGHT);
  const guard = (fn) => (...a) => { if (dead) return undefined; try { return fn(...a); } catch (err) { dead = true; onFail(err); return undefined; } };
  const div = (cls) => { const e = doc.createElement('div'); e.className = cls; return e; };
  const setA = (el, k, v) => { if (el.getAttribute(k) !== String(v)) el.setAttribute(k, v); };
  const setV = (el, k, v) => { if (el.style.getPropertyValue(k) !== v) el.style.setProperty(k, v); };

  /* ---- 画好的底图按尺寸留几张：切会话、并排两个一样宽的输入框时直接拿来用 ---- */
  const kept = new Map();
  const nameOf = (kind, geo) => [kind, geo.width, geo.left, Math.round(geo.col[0]), Math.round(geo.col[1]), dark, dpr()].join();
  function picture(kind, geo, make) {
    const key = nameOf(kind, geo);
    let c = kept.get(key);
    if (c) kept.delete(key); else c = make();
    kept.set(key, c);
    if (kept.size > 6) kept.delete(kept.keys().next().value);
    const n = P.canvas(c.width / c.dpr, c.height / c.dpr, c.dpr);
    n.g.setTransform(1, 0, 0, 1, 0, 0); n.g.drawImage(c, 0, 0);
    return n;
  }

  /* ---- 认结构：全都对得上才动手 ---- */
  function anatomy(card) {
    if (card.closest('[data-native-chat-composer-tray-stack]') || isExcluded(card)) return null; // 改排队消息的小输入框保持原样
    const field = card.closest('[data-composer-field]'), root = card.closest('[data-native-chat-root], .native-chat-appearance');
    const editor = card.querySelector(EDITOR) || card.querySelector('[contenteditable]');
    const model = card.querySelector('[data-composer-control]');
    const bar = card.querySelector('[class~="group/toolbar"]') || model?.parentElement?.parentElement;
    const slot = bar?.lastElementChild?.lastElementChild, button = slot?.querySelector('button');
    if (!field || !root || !editor || !button || !card.contains(bar) || bar === card || slot.contains(model) || slot.querySelector('[data-composer-control]')) return null;
    return { card, field, root, bar, slot };
  }
  // 每次现找：Orca 把会话藏起来再露出来时，输入卡片还是原来那个，里面的编辑器却换了新的
  const editorOf = (it) => it.card.querySelector(EDITOR) || it.card.querySelector('[contenteditable]');
  const button = (it) => it.slot.querySelector('button');

  function mount(card) {
    const parts = anatomy(card);
    if (!parts) return; // 认不出来就不碰；下次同步再看（可能只是还没长全）
    if (givenUp.has(card)) return;
    const fr = parts.field.getBoundingClientRect(), rr = parts.root.getBoundingClientRect();
    if (fr.width < MIN_W || rr.height < MIN_H) return; // 太小：先不画，变大了再说
    const it = { ...parts, geo: null, key: '', rulerKey: '', head: 0, mode: '', lift: null, box: '', off: 0, recheck: 0, star: '', later: 0, paintedSun: false, roll: 0 };
    const layer = (it.layer = div('hz-layer'));
    layer.setAttribute('data-orca-prism-ignore', '1'); layer.setAttribute('aria-hidden', 'true');
    layer.innerHTML = '<div class="hz-move"><div class="hz-earth"></div><div class="hz-art"></div><div class="hz-sun"></div><div class="hz-shade"></div><div class="hz-glass"></div><div class="hz-edge"></div><div class="hz-ruler"></div><i class="hz-spark"></i></div>';
    for (const k of ['move', 'earth', 'art', 'sun', 'shade', 'glass', 'edge', 'ruler', 'spark']) it[k] = layer.querySelector('.hz-' + k);
    it.resize = new ResizeObserver(guard(() => refit(it)));
    it.watch = new MutationObserver(guard(() => syncStar(it)));
    it.press = guard((ev) => pressGround(it, ev));
    it.wheel = guard((ev) => rollText(it, ev));
    live.set(card, it);
    for (const [el, k] of [[parts.root, 'data-hz-root'], [parts.field, 'data-hz-field'], [parts.bar, 'data-hz-bar'], [card, 'data-hz-card']]) el.setAttribute(k, '1');
    parts.field.append(layer);
    refit(it);
    it.watch.observe(parts.slot, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'data-native-chat-critical-action'] });
    parts.field.addEventListener('mousedown', it.press);
    parts.field.addEventListener('wheel', it.wheel, { passive: true });
    it.resize.observe(card); it.resize.observe(parts.field); it.resize.observe(parts.root);
    syncStar(it);
  }
  function unmount(it) {
    live.delete(it.card);
    it.resize.disconnect(); it.watch.disconnect(); clearTimeout(it.later); clearTimeout(it.recheck);
    it.field.removeEventListener('mousedown', it.press); it.field.removeEventListener('wheel', it.wheel);
    it.layer.remove();
    for (const el of [it.card, it.slot]) el.getAnimations?.({ subtree: true }).forEach((a) => a.id === 'hz-rise' && a.cancel());
    it.card.removeAttribute('data-hz-card'); it.card.removeAttribute('data-hz-fit'); it.field.removeAttribute('data-hz-field'); it.bar.removeAttribute('data-hz-bar'); it.root.removeAttribute('data-hz-root');
    for (const v of ['--hz-head', '--hz-sx', '--hz-sy']) it.card.style.removeProperty(v);
    if (primary === it) { primary = null; under?.remove(); under = null; releasePets(); }
  }

  /* ---- 位置 ----
   * 上方留多少只看「不算这段留白时，正文还剩多高」，和现在留了多少无关，所以不会来回跳。 */
  function pickHead(it, geo, cr, rr) {
    const dock = it.field.closest('[data-native-chat-dock]'), used = (dock ? dock.getBoundingClientRect().height : it.field.getBoundingClientRect().height) - it.head;
    const room = rr.height - used - geo.low - GAP, floor = Math.min(260, Math.max(80, rr.height * .4)) + 8;
    return room - HEAD.full >= floor ? 'full' : 'low';
  }
  function refit(it) {
    if (!it.card.isConnected) return;
    let fr = it.field.getBoundingClientRect(), cr = it.card.getBoundingClientRect();
    const rr = it.root.getBoundingClientRect();
    if (!fr.width || !cr.width) return; // 藏起来的会话：露出来时尺寸会变，到时再量
    if (fr.width < MIN_W || rr.height < MIN_H) { unmount(it); return; }
    const width = Math.round(fr.width), col = [cr.left - fr.left + 8, cr.right - fr.left - 8], geo = P.arc({ width, left: 0, col, peak: PEAK });
    geo.h = Math.ceil(Math.min(430, Math.max(geo.y(0), geo.y(width)) + 46));
    const mode = pickHead(it, geo, cr, rr), top = HEAD[mode], head = Math.round(top + geo.low + GAP);
    const sx = Math.round(geo.sun - (cr.left - fr.left)), sy = Math.round(top + geo.y(geo.sun) - PEAK);
    if (head !== it.head) { it.head = head; setV(it.card, '--hz-head', head + 'px'); fr = it.field.getBoundingClientRect(); cr = it.card.getBoundingClientRect(); }
    // 读数按宽度收：宽变窄时当场就收，不等下一次同步
    setA(it.card, 'data-hz-fit', cr.width >= 716 ? 3 : cr.width >= 640 ? 2 : cr.width >= 540 ? 1 : 0);
    setV(it.card, '--hz-sx', sx + 'px'); setV(it.card, '--hz-sy', sy + 'px');
    it.geo = geo; it.mode = mode; it.top = top;
    const y = Math.round(cr.top - fr.top + top - PEAK);
    setV(it.layer, 'top', y + 'px'); it.y = y;
    verify(it);
    // 弧离底边多高变了、而窗口没变：是在打字换行，平着滑过去
    const lift = Math.round(fr.bottom - cr.top - top), box = [width, Math.round(rr.height), mode].join(), moved = it.lift === null ? 0 : lift - it.lift, same = it.box === box;
    it.lift = lift; it.box = box;
    if (moved && same) glide(it, moved);
    draw(it);
    // 位置真的变了才告诉运行时去挪宠物和弹窗；每次同步都说一声会白跑一遍排版
    const spot = [fr.left, fr.top + y, geo.sun, geo.R, mode].map((v) => (typeof v === 'number' ? Math.round(v) : v)).join();
    if (it === primary) { placeUnder(it); if (spot !== it.spot) { it.spot = spot; carryPets(); it.onMove?.(); } }
  }
  /* 星和输入框必须真的在该在的地方。祖先正在做动画时量到的会偏，所以隔一会儿重新摆一次再看，连着三次不对才放手 */
  function verify(it) {
    if (!live.has(it.card) || !it.card.isConnected) return;
    const cr = it.card.getBoundingClientRect(), b = button(it), br = b?.getBoundingClientRect(), er = editorOf(it)?.getBoundingClientRect(), sx = parseFloat(it.card.style.getPropertyValue('--hz-sx')), sy = parseFloat(it.card.style.getPropertyValue('--hz-sy'));
    if (!cr.width || !br?.width || !er || b.getAnimations().some((a) => a.id === 'hz-rise')) return;
    const wrong = Math.abs(br.left + br.width / 2 - cr.left - sx) > 6 || Math.abs(br.top + br.height / 2 - cr.top - sy) > 6 ? tr('发送键没有落在星的位置') : er.height < 16 ? tr('输入框被压没了') : '';
    if (!wrong) { it.off = 0; gaveUp = 0; return; }
    if (it.recheck) return;
    it.off += 1;
    if (it.off < 3) { it.recheck = G.setTimeout(guard(() => { it.recheck = 0; if (live.has(it.card)) refit(it); }), it.off * it.off * 150); return; }
    unmount(it); givenUp.add(it.card); gaveUp += 1; onNote(tr('有个输入框没接上晨线，保持 Orca 原样：{0}', wrong));
    if (gaveUp >= 3) throw new Error(wrong);
  }
  const shift = (el) => { const t = getComputedStyle(el).translate; return t && t !== 'none' ? parseFloat(t.split(' ')[1] || 0) || 0 : 0; };
  /* 从眼前的位置接着滑；一次跳很多行时只滑最后一段，免得光从字上面扫过去 */
  function glide(it, delta) {
    if (!canAnimate()) return;
    const list = [it.move, button(it), it === primary ? petHost : null, it === primary ? under : null].filter(Boolean), from = Math.max(-48, Math.min(48, delta + shift(it.move)));
    for (const el of list) {
      el.getAnimations().forEach((a) => a.id === 'hz-rise' && a.cancel());
      el.animate([{ translate: `0 ${from}px` }, { translate: '0 0' }], { duration: 160 + Math.abs(from) * 2, easing: EASE, id: 'hz-rise' });
    }
  }

  /* ---- 画 ---- */
  function draw(it) {
    const { geo } = it, key = [geo.width, Math.round(geo.col[0]), Math.round(geo.col[1]), dark, dpr()].join();
    if (key !== it.key) {
      const fresh = !it.art.firstChild || it.key.split(',').slice(3).join() !== key.split(',').slice(3).join();
      it.key = key; it.rulerKey = '';
      const path = `path("${P.arcPath(geo, 1400)}")`, x1 = geo.sun - 34, sy = geo.y(geo.sun);
      for (const e of [it.glass, it.shade]) e.style.clipPath = path;
      setV(it.layer, '--x0', geo.col[0] - 70 + 'px'); setV(it.layer, '--x1', geo.col[1] + 60 + 'px'); setV(it.layer, '--top', PEAK + 'px');
      it.edge.innerHTML = `<svg width="${geo.width}" height="${geo.h}" fill="none"><path d="M${geo.col[0]} ${geo.y(geo.col[0]) + 1.5}A${geo.R} ${geo.R} 0 0 1 ${x1} ${geo.y(x1) + 1.5}" stroke="currentColor" stroke-width="2"/></svg>`;
      it.earth.style.top = geo.h + 'px';
      it.sun.style.left = geo.sun - 450 + 'px'; it.sun.style.top = sy - 130 + 'px'; it.spark.style.left = geo.sun + 'px'; it.spark.style.top = sy + 'px';
      clearTimeout(it.later); it.paintedSun = false;
      // 拖着改宽度时先把旧图拉宽顶着，停手再画清楚的
      if (fresh) paint(it); else { it.art.firstChild.style.width = geo.width + 'px'; it.later = setTimeout(guard(() => paintSoon(it)), 150); }
    }
    drawRuler(it);
  }
  function paint(it) {
    it.later = 0; if (!it.geo || !it.layer.isConnected) return;
    it.job = null;
    it.art.replaceChildren(picture('sky', it.geo, () => P.skyline(it.geo, it.geo.h, pal(), dpr())));
    if (it.star === 'ready') paintSun(it);
    else (G.requestIdleCallback || G.setTimeout)(guard(() => { if (live.has(it.card)) paintSun(it); }));
    if (it === primary) placeUnder(it);
  }
  /* 改过宽度后重画：一段一段画，每段不超过 8 毫秒，画好了再一次换上；中途又变了就作废 */
  function paintSoon(it, job = null) {
    it.later = 0; if (!it.geo || !it.layer.isConnected) return;
    if (!job) { if (kept.has(nameOf('sky', it.geo))) { paint(it); return; } job = it.job = { name: nameOf('sky', it.geo), c: P.skyline(it.geo, it.geo.h, pal(), dpr(), true) }; }
    if (it.job !== job || job.name !== nameOf('sky', it.geo)) return;
    if (job.c.work(8)) { kept.set(job.name, job.c); paint(it); } else it.later = G.setTimeout(guard(() => paintSoon(it, job)), 4);
  }
  // 暖光等星第一次亮起来才画
  function paintSun(it) { if (it.paintedSun || !it.geo || it.later) return; it.paintedSun = true; it.sun.replaceChildren(picture('sun', it.geo, () => P.sunlight(it.geo, pal(), dpr()))); }
  function drawRuler(it) {
    const { pct = 0, known = false, tick = 0, tone = '' } = it === primary ? ctx : {}, key = [it.key, it === primary, Math.round(pct), known, Math.round(tick), tone].join('|');
    if (key === it.rulerKey) return; it.rulerKey = key;
    if (it !== primary) { it.ruler.replaceChildren(); return; } // 并排的其他会话没有读数，不画刻度
    const c = P.ruler(it.geo, pal(), { pct, known, tick, tone }, dpr()); c.style.top = c.y + 'px'; it.ruler.replaceChildren(c);
  }

  /* ---- 星 ---- */
  function syncStar(it) {
    const b = button(it); if (!b) { unmount(it); return; }
    const next = b.getAttribute('data-native-chat-critical-action') === 'stop' ? 'busy' : b.disabled ? 'empty' : 'ready', was = it.star;
    if (next === was) return;
    it.star = next; setA(it.layer, 'data-star', next);
    if (next === 'ready') paintSun(it);
    if (next === 'busy' && was && !doc.hidden && canAnimate()) flash(it);
    if (it === primary) it.onStar?.(next);
  }
  /* 发出去的那一下：亮一亮，一颗小星飞上去。播一次就停 */
  function flash(it) {
    it.sun.animate([{ opacity: 1, filter: 'brightness(1.8)' }, { opacity: .2, filter: 'brightness(1)' }], { duration: 620, easing: 'ease-out' });
    it.spark.animate([{ opacity: 0, translate: '0 0', scale: .5 }, { opacity: 1, translate: '0 -26px', scale: 1, offset: .2 }, { opacity: 0, translate: '0 -110px', scale: .35 }], { duration: 640, easing: 'cubic-bezier(.3,.1,.3,1)' });
  }

  /* ---- 点弧线下面的空地也能开始打字。点在字、按钮、图片、编辑器上都不管 ---- */
  function pressGround(it, ev) {
    if (ev.button || ev.defaultPrevented || !it.geo || !(ev.target instanceof G.Element) || ev.target.closest(NOT_GROUND)) return;
    const fr = it.field.getBoundingClientRect();
    if (ev.clientY < fr.top + it.y + it.geo.y(ev.clientX - fr.left)) return;
    const editor = editorOf(it);
    if (!editor || editor.getAttribute('contenteditable') === 'false' || editor.disabled) return;
    ev.preventDefault(); // 焦点留在输入框，选区和正在组的字不受影响
    if (!editor.contains(doc.activeElement)) editor.focus({ preventScroll: true });
  }

  /* ---- 天空占的是正文的地方：在那儿滚滚轮，正文照样翻。往下输入框那一段是 Orca 自己的，不管 ----
   * 只改正文的滚动位置，和拖滚动条一样，Orca 会当成是人在翻，不会硬拉回底部。 */
  function rollText(it, ev) {
    const y = ev.clientY - it.card.getBoundingClientRect().top;
    if (!ev.deltaY || ev.ctrlKey || ev.defaultPrevented || y < 0 || y >= it.head) return;
    const dock = it.field.closest('[data-native-chat-dock]'), text = it.root.querySelector('[data-native-chat-scroll]');
    if (!text || (dock && dock.scrollHeight > dock.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(dock).overflowY))) return; // 窗格很矮、输入区自己能滚时归它
    const step = Math.trunc(it.roll += ev.deltaY); // 触控板一次可能不到一个像素，攒够了再走
    it.roll -= step; text.scrollTop += step;
  }

  /* ---- 宠物：用原来那座舞台，只按脚下的弧补高低差 ----
   * 位置是宠物自己写在 transform 里的，在它外层再转，会连位移一起转歪。所以外层只补位移，倾斜交给里面的画布和影子（horizon.css），都绕脚底转。 */
  const placeOf = (el) => { const m = /translate3d\(([-\d.]+)px, ([-\d.]+)px/.exec(el.style.transform); return m && { x: Number(m[1]), y: Number(m[2]) }; };
  const slope = (x) => Math.asin(Math.max(-1, Math.min(1, (x - primary.geo.cx) / primary.geo.R)));
  const liftAt = (x, up, a = slope(x)) => `${(up * Math.sin(a)).toFixed(1)}px ${(primary.geo.y(x) - PEAK + up * (1 - Math.cos(a))).toFixed(1)}px`;
  function ground(el, x, up = 0) { setV(el, '--hz-lift', liftAt(x, up)); setV(el, '--hz-tilt', `${(slope(x) * 180 / Math.PI).toFixed(2)}deg`); }
  const stopFar = (el) => el.getAnimations().forEach((a) => a.id === 'hz-far' && a.cancel());
  function stand(el, snap = false) {
    const at = primary?.geo && placeOf(el); if (!at) return;
    const was = el.style.getPropertyValue('--hz-lift'), z = Number(el.style.zIndex);
    let up = 0;
    // 叠在别人头上的（层级 25 到 37）：顺着坡的方向往上叠，不是垂直往上
    if (z > 24 && z < 38) for (const o of petHost.querySelectorAll('.ag-v2-mascot-actor')) { const b = placeOf(o); if (b && Math.abs(b.x - at.x) <= 1) up = Math.max(up, b.y - at.y); }
    const base = petHost.__hzLeft + 48, far = !snap && was && el.style.transition !== 'none' && Math.abs(at.x - el.__hzX) > 100;
    if (el.__hzFar && at.x !== el.__hzX) { el.__hzFar = false; stopFar(el); }
    el.__hzX = at.x;
    ground(el, base + at.x, up);
    // 走动时高低差跟着位移一起过渡；弧自己变了、刚出来的，当场就位
    if ((snap || !was) && el.style.getPropertyValue('--hz-lift') !== was) el.getAnimations().forEach((a) => a.transitionProperty === 'translate' && a.finish());
    // 一次滑很远：两点之间走直线会离开弧，改成沿着弧走
    if (far) {
      const from = new DOMMatrix(getComputedStyle(el).transform).e;
      el.__hzFar = true;
      el.animate(Array.from({ length: 9 }, (_, i) => ({ translate: liftAt(base + from + (at.x - from) * i / 8, up) })), { duration: el.style.transition.includes('320ms') ? 320 : 220, easing: EASE, id: 'hz-far' });
    }
  }
  function standAll() {
    if (!petHost || !primary?.geo) return;
    petHost.querySelectorAll('.ag-v2-mascot-actor').forEach((el) => stand(el, true));
    const prop = petHost.querySelector('.ag-v2-habitat-prop');
    if (prop) ground(prop, petHost.__hzLeft + petHost.__hzWidth - 40);
  }
  function releasePets() {
    petWatch?.disconnect(); petWatch = null;
    petHost?.querySelectorAll('.ag-v2-mascot-actor, .ag-v2-habitat-prop').forEach((el) => { stopFar(el); for (const v of ['--hz-lift', '--hz-tilt']) el.style.removeProperty(v); });
    petHost?.removeAttribute('data-hz-pets'); petHost = null;
  }
  /* 弧一挪，舞台当场跟上：等运行时排队的那次布局会晚几帧，宠物会从弧上甩开一下。算法和运行时一样，它再来时就没有东西要改 */
  function carryPets() {
    const s = petHost?.isConnected && petSpot(petHost); if (!s || s.hide) return;
    for (const k of ['left', 'top', 'width']) { const v = Math.round(s[k]) + 'px'; if (petHost.style[k] !== v) petHost.style[k] = v; }
  }
  /** 宠物该站在哪：{ left, top, width }（窗口坐标）；没有晨线或上方放不下时返回 null / { hide } */
  function petSpot(host) {
    const it = primary;
    if (!it?.geo || !host || !it.field.offsetWidth) { releasePets(); return null; }
    if (host !== petHost) { releasePets(); petHost = host; host.setAttribute('data-hz-pets', '1'); petWatch = new MutationObserver(guard((l) => { for (const m of l) if (m.target.classList?.contains('ag-v2-mascot-actor')) stand(m.target); })); petWatch.observe(host, { subtree: true, attributes: true, attributeFilter: ['style'] }); }
    const fr = it.field.getBoundingClientRect(), left = it.geo.col[0] - 4, width = Math.max(200, it.geo.sun - 96 - left);
    host.__hzLeft = left; host.__hzWidth = width; standAll();
    return it.mode === 'full' ? { left: fr.left + left, top: fr.top + it.y + PEAK - 81, width } : { hide: true };
  }

  /* ---- 侧栏透得出背景时，地平线接着往左画到窗口边。Orca 平时侧栏不透明，这一层就不存在 ---- */
  const alphaOf = (el) => { const m = /rgba?\(([^)]+)\)|\/\s*([\d.]+)(%?)\s*\)/.exec(getComputedStyle(el).backgroundColor); if (!m) return 1; if (m[2]) return m[3] ? m[2] / 100 : Number(m[2]); const p = m[1].split(/[\s,/]+/); return p.length > 3 ? parseFloat(p[3]) : 1; };
  function seeThrough(it) {
    const rr = it.root.getBoundingClientRect(); if (rr.left < 60) return false;
    let el = doc.elementFromPoint(rr.left - 24, rr.bottom - 60);
    if (!el?.closest('aside, nav, [data-worktree-sidebar], .worktree-sidebar-scrollbar')) return false;
    for (; el && el !== doc.body; el = el.parentElement) if (alphaOf(el) > .5) return false;
    return true;
  }
  function placeUnder(it) {
    const on = it.geo && it.art.firstChild && seeThrough(it);
    if (!on) { under?.remove(); under = null; return; }
    const fr = it.field.getBoundingClientRect(), left = Math.round(fr.left), geo = P.arc({ width: Math.round(fr.width) + left, left, col: [it.geo.col[0] + left, it.geo.col[1] + left], peak: PEAK });
    geo.h = Math.ceil(geo.y(0) + 46);
    if (!under) { under = div('hz-under'); under.setAttribute('data-orca-prism-ignore', '1'); under.setAttribute('aria-hidden', 'true'); doc.body.prepend(under); }
    const key = [geo.width, left, dark, dpr()].join();
    if (under.__hzKey !== key) { under.__hzKey = key; under.replaceChildren(picture('sky', geo, () => P.skyline(geo, geo.h, pal(), dpr()))); }
    setV(under, 'width', left + 'px'); setV(under, 'top', Math.round(fr.top + it.y) + 'px');
  }

  const eligible = (card) => { const r = card.getBoundingClientRect(); return r.width >= 260 && r.height >= 30; };
  return {
    /** 每次同步叫一次：新出现的输入框接上，没了的放掉。next.card 是带读数和宠物的那个 */
    sync: guard((next) => {
      const look = [next.dark, dpr()].join(), redo = look !== drawnLook;
      if (redo) { drawnLook = look; dark = next.dark; for (const it of live.values()) { it.key = ''; it.art.replaceChildren(); } }
      ctx = next.ctx || ctx; petsOn = Boolean(next.pets);
      for (const it of [...live.values()]) if (!it.card.isConnected || !it.field.isConnected || !it.bar.isConnected || !it.slot.isConnected || !it.layer.isConnected || it.card.getAttribute('data-hz-card') !== '1') unmount(it);
      for (let i = 0; i < cards.length; i += 1) if (!live.has(cards[i]) && eligible(cards[i])) mount(cards[i]);
      const it = live.get(next.card) || null;
      if (it !== primary) { const old = primary; primary = it; if (old && live.has(old.card)) drawRuler(old); if (!it) { under?.remove(); under = null; releasePets(); } }
      if (it) { it.onMove = next.onMove; it.onStar = next.onStar; setA(it.layer, 'data-pets', petsOn ? 1 : 0); refit(it); }
      if (redo) for (const other of [...live.values()]) if (other !== it) refit(other);
    }),
    setContext: guard((next) => { ctx = next; if (primary?.geo) drawRuler(primary); }),
    petSpot: guard(petSpot),
    releasePets,
    star: () => primary?.star || '',
    sunX: () => (primary?.geo && petHost ? primary.geo.sun - petHost.__hzLeft : -9999),
    isLive: (card) => live.has(card),
    get size() { return live.size; },
    /** 故意弄坏一次，只给测试用 */
    breakForTest() { guard(() => { throw new Error(tr('测试：晨线出错')); })(); },
    destroy() {
      dead = true;
      for (const it of [...live.values()]) unmount(it);
      releasePets(); under?.remove(); under = null; kept.clear();
      for (const el of doc.querySelectorAll('.hz-layer, .hz-under')) el.remove();
    },
  };
}
G.__orcaPrismHorizonBridge = Object.freeze({ createHorizonBridge });
})(typeof globalThis !== 'undefined' ? globalThis : window);
