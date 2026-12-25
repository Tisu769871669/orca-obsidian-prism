/* 晨线 · 两个面板的画法（window.HorizonPanels）
 *   slider(host, { levels, index, onPick })     推理强度：弯的星空玻璃管。levels 就是 effort bridge 给的 [{ value, label }]，几档都行
 *   quota(host, model)                          额度：双环 / 余额环。model 由 quotaModel() 从现有的 pool 和 view-model 算出来
 */
(() => {
'use strict';
const P = window.HorizonPaint, esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const dpr = () => Math.min(2.4, Math.max(2, devicePixelRatio || 1));
const tubes = new Map();
const tubeOf = (w, h) => { const k = w + 'x' + h + '@' + dpr(); if (!tubes.has(k)) { if (tubes.size > 2) tubes.clear(); tubes.set(k, P.tube(w, h, dpr())); } return tubes.get(k); };
const copy = (c) => { const n = P.canvas(c.width / c.dpr, c.height / c.dpr, c.dpr); n.g.setTransform(1, 0, 0, 1, 0, 0); n.g.drawImage(c, 0, 0); return n; };

function slider(host, { levels, index, onPick, locked = false }) {
  const w = Math.round(host.clientWidth) || 340, h = Math.round(w * .164 + 22), T = tubeOf(w, h), n = levels.length;
  const u = (i) => (n > 1 ? i / (n - 1) : 1);
  host.innerHTML = `<div class="hz-tube" style="height:${h + 29}px" role="slider" tabindex="0" aria-label="推理强度" aria-valuemin="0" aria-valuemax="${n - 1}"><div class="t0"></div><div class="t1"></div>${levels.map((l, i) => { const p = T.at(u(i)), q = T.at(u(i), -34); return `<i class="dot" style="left:${p[0]}px;top:${p[1]}px"></i><span class="lb" data-i="${i}" style="left:${p[0]}px;top:${q[1]}px">${esc(l.label)}</span>`; }).join('')}<span class="hz-knob">${P.star(30, 'hot')}</span></div>`;
  const root = host.firstElementChild, t1 = root.querySelector('.t1'), knob = root.querySelector('.hz-knob'), dots = [...root.querySelectorAll('.dot')], lbs = [...root.querySelectorAll('.lb')];
  root.querySelector('.t0').append(copy(T.dark)); t1.append(copy(T.lit));
  let cur = index, drag = false;
  const show = (k) => {
    const [x, y] = T.at(k), near = Math.round(k * (n - 1));
    knob.style.transform = `translate(${x}px,${y}px)`; t1.style.clipPath = `inset(0 ${Math.max(0, w - x)}px 0 0)`;
    dots.forEach((d, i) => d.classList.toggle('lit', u(i) <= k + .001)); lbs.forEach((l, i) => { l.classList.toggle('on', i === near); l.classList.toggle('past', i < near); });
    root.setAttribute('aria-valuenow', near); root.setAttribute('aria-valuetext', levels[near].label);
  };
  const set = (i, tell = true) => { cur = P.clamp(i, 0, n - 1); show(u(cur)); if (tell) onPick?.(levels[cur], cur); }; // 点在原来那档也算选：Ultracode 开着时要靠它回来
  const from = (e) => T.nearest(e.clientX - root.getBoundingClientRect().left);
  root.toggleAttribute('data-locked', locked || n < 2);
  root.addEventListener('pointerdown', (e) => { if (n < 2 || locked || e.button) return; drag = true; root.setPointerCapture(e.pointerId); root.dataset.drag = '1'; show(from(e)); });
  root.addEventListener('pointermove', (e) => { if (drag) show(from(e)); });
  const end = (e) => { if (!drag) return; drag = false; delete root.dataset.drag; set(Math.round(from(e) * (n - 1))); };
  root.addEventListener('pointerup', end); root.addEventListener('pointercancel', () => { drag = false; delete root.dataset.drag; show(u(cur)); });
  root.addEventListener('keydown', (e) => { const i = { ArrowRight: cur + 1, ArrowUp: cur + 1, ArrowLeft: cur - 1, ArrowDown: cur - 1, Home: 0, End: n - 1 }[e.key]; if (i === undefined || locked) return; e.preventDefault(); e.stopPropagation(); set(i); });
  show(u(cur)); requestAnimationFrame(() => { root.dataset.live = '1'; });
  return { set: (i) => set(i, false), get index() { return cur; }, el: root };
}

/* 现有接口 → 要画的东西。读不到就是空，不拿 0 顶 */
const until = (iso, now = Date.now()) => { const m = Math.floor((Date.parse(iso) - now) / 6e4); if (!(m > 0)) return ''; const d = Math.floor(m / 1440), h = Math.floor(m % 1440 / 60); return (d ? `${d} 天${h ? ` ${h} 小时` : ''}` : h ? `${h} 小时${m % 60 ? ` ${m % 60} 分` : ''}` : `${m} 分`) + '后重置'; };
function quotaModel({ pools, order, selected, routed, agent = '', refreshing = false, router, view }) {
  const pool = pools[selected] || null, desc = view.describePoolChannel(pool, selected), empty = view.describePoolEmptyState(pool, { poolId: selected, refreshing }), note = view.describeRouteNote({ routedPoolId: routed, selectedPoolId: selected, pools, agent });
  const vm = router.buildPoolCardViewModel(pool, () => ''), tag = router.resolvePoolStatusTag(pool), acc = router.formatCcProAccountBadge(pool);
  const m = { tabs: view.buildPoolTabs(pools, order, { routedPoolId: routed, selectedPoolId: selected }), selected, name: desc.displayName, badge: desc.badge, account: acc, empty, inUse: selected === routed, note, mode: vm.mode, at: pool?.updatedAt || '', refreshing, stale: Boolean(pool?.stale) };
  if (vm.mode === 'balance') {
    const left = typeof pool?.balanceValue === 'number' ? pool.balanceValue : null, same = typeof pool.balanceValue === 'number' && typeof pool.cost7dActual === 'number' && (pool.currency || 'USD') === (pool.cost7dCurrency || 'USD'), days = same && pool.cost7dActual > 0 ? pool.balanceValue / (pool.cost7dActual / 7) : null, gone = pool.available && left !== null && left <= 0;
    // 能算出够用几天就按天数说，算不出来才看金额；两样不会互相打架
    m.bad = Boolean(pool.available && (gone || (days !== null ? days < 3 : tag.tone === 'danger')));
    const lasts = days === null || gone ? '' : days < 1 ? '照这周的花法不到 1 天' : days >= 60 ? '照这周的花法够两个月以上' : `照这周的花法约够 ${Math.round(days)} 天`;
    m.items = [{ text: pool.available ? vm.barRow1.value : '—', label: '当前余额', sub: lasts, bad: m.bad, say: gone ? '已用完' : '快用完了' }, { text: vm.barRow2.value, label: '7 日实扣', sub: vm.barRow2.subValue }];
    m.rings = [{ pct: gone ? 0 : pool.available && days !== null ? Math.min(100, days / 30 * 100) : null, n: 60, bad: m.bad }]; m.scale = days !== null && !gone ? '满圈是 30 天' : '';
  } else {
    const win = (w) => (pool?.available && typeof w?.remainingPct === 'number' ? P.clamp(w.remainingPct, 0, 100) : null), a = win(pool?.h5), b = win(pool?.weekly);
    const item = (v, label, w) => ({ pct: v, label, sub: v === null ? '' : until(w?.resetAt), bad: v !== null && v < 25, say: v === 0 ? '用完了' : '快用完了' });
    m.items = [{ ...item(a, '五小时剩余', pool?.h5), ring: '内圈' }, { ...item(b, '每周剩余', pool?.weekly), ring: '外圈' }]; m.bad = m.items.some((i) => i.bad);
    m.rings = [{ pct: b, n: 100, bad: m.items[1].bad }, { pct: a, n: 80, bad: m.items[0].bad }];
  }
  return m;
}
const TRI = '<svg class="hz-tri" width="13" height="13" viewBox="0 0 16 16" role="img" aria-label="告急"><path d="M8 1.6 15 14H1z" fill="currentColor"/><path d="M8 6v4M8 11.8v.6" stroke="var(--hz-panel)" stroke-width="1.6" stroke-linecap="round"/></svg>';
function quota(host, m, { dark, mark, extra = '', foot = '', onTab, onNote, onRefresh }) {
  const num = (i) => (i.text !== undefined ? `<span class="hz-num txt">${esc(i.text)}</span>` : i.pct === null ? '<span class="hz-num none">—</span>' : `<span class="hz-num">${Math.round(i.pct)}<u>%</u></span>`);
  const held = host.contains(document.activeElement) ? document.activeElement.className : null;
  host.innerHTML = `<div class="hz-qh"><b>${esc(m.name)}</b><small>${esc(m.badge)}${m.account ? `，${esc(m.account.text)}` : ''}</small><span class="use" data-on="${m.inUse ? 1 : 0}">${m.inUse ? '这个会话在用' : '这个会话没在用'}</span></div>
    <div class="hz-tabs" role="tablist" aria-label="额度渠道">${m.tabs.map((t) => `<button type="button" role="tab" aria-selected="${t.id === m.selected}" tabindex="${t.id === m.selected ? 0 : -1}" data-tab="${esc(t.id)}" data-current="${t.current ? 1 : 0}" title="${esc(t.title)}">${mark(t)}<span>${esc(t.label)}</span></button>`).join('')}</div>
    <div class="hz-q" data-mode="${m.mode}" data-idle="${m.inUse ? 0 : 1}"><div class="hz-rings"><span class="core">${P.star(m.mode === 'balance' ? 58 : 46, m.empty.show ? (dark ? 'rest' : 'restDay') : 'cool')}</span>${m.scale ? `<small>${m.scale}</small>` : ''}</div>
      <div class="hz-leg">${m.items.map((i) => `<div data-bad="${i.bad ? 1 : 0}">${num(i)}${i.bad ? TRI : ''}<p>${esc(i.label)}${i.bad ? `，${i.say}` : ''}<small>${[i.ring && i.pct !== null ? i.ring : '', i.sub].filter(Boolean).map(esc).join('，') || '&nbsp;'}</small></p></div>`).join('')}</div></div>
    ${m.empty.show ? `<div class="hz-note" data-tone="${m.empty.tone}">${esc(m.empty.text)}</div>` : ''}
    ${m.note.show ? `<button type="button" class="hz-note go">${esc(m.note.text)}</button>` : ''}${extra}
    <div class="hz-foot">${foot}<button type="button" class="go" ${m.refreshing ? 'aria-busy="true"' : ''}>${m.refreshing ? '正在查…' : '↻ 刷新'}</button></div>`;
  host.querySelector('.hz-rings').prepend(P.rings(172, m.rings, dark ? P.DARK : P.LIGHT, dpr()));
  if (held !== null) (host.querySelector(held.includes('go') ? '.hz-foot .go' : '[aria-selected=true]'))?.focus({ preventScroll: true }); // 重画后焦点还在原来的地方
  const tabs = [...host.querySelectorAll('[role=tab]')];
  tabs.forEach((b, i) => { b.onclick = () => onTab?.(b.dataset.tab); b.onkeydown = (e) => { const k = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key]; if (k === undefined) return; e.preventDefault(); e.stopPropagation(); const t = tabs[(k + tabs.length) % tabs.length].dataset.tab; onTab?.(t); host.querySelector(`[data-tab="${CSS.escape(t)}"]`)?.focus(); }; });
  const g = host.querySelector('.hz-note.go'); if (g) g.onclick = () => onNote?.();
  host.querySelector('.hz-foot .go').onclick = () => onRefresh?.();
}
const warm = (w) => { tubeOf(w, Math.round(w * .164 + 22)); };
window.HorizonPanels = Object.freeze({ warm, slider, quota, quotaModel, TRI });
})();
