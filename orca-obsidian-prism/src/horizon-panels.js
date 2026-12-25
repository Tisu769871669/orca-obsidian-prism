/* 晨线外观 · 推理强度滑块和额度面板的画法（__orcaPrismHorizonPanels）
 * 只管画：选档、切渠道、刷新都交回 Orca 或运行时已有的处理，点击靠类名走原来的事件代理。
 *   slider(host, { levels, index, onPick })     推理强度：弯的星空玻璃管。levels 就是 effort bridge 给的 [{ value, label }]，几档都行
 *   quota(host, model)                          额度：双环 / 余额环。model 由 quotaModel() 从现有的 pool 和 view-model 算出来
 */
(function (G) {
'use strict';
const P = G.__orcaPrismHorizonPaint, doc = G.document, { tr } = G.__orcaPrismI18n;
if (!P) return;
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
// 品牌图标取自 LobeHub Icons（MIT，见 licenses/），商标归各自所有者。来源说不清的渠道只写名字，不画图标
const MARKS = {
gemini: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z" fill="#3186FF"/><path d="M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z" fill="url(#p-gem0)"/><path d="M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z" fill="url(#p-gem1)"/><path d="M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z" fill="url(#p-gem2)"/><defs><linearGradient gradientUnits="userSpaceOnUse" id="p-gem0" x1="7" x2="11" y1="15.5" y2="12"><stop stop-color="#08B962"/><stop offset="1" stop-color="#08B962" stop-opacity="0"/></linearGradient><linearGradient gradientUnits="userSpaceOnUse" id="p-gem1" x1="8" x2="11.5" y1="5.5" y2="11"><stop stop-color="#F94543"/><stop offset="1" stop-color="#F94543" stop-opacity="0"/></linearGradient><linearGradient gradientUnits="userSpaceOnUse" id="p-gem2" x1="3.5" x2="17.5" y1="13.5" y2="12"><stop stop-color="#FABC12"/><stop offset=".46" stop-color="#FABC12" stop-opacity="0"/></linearGradient></defs></svg>',
claude: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z" fill="#D97757"/></svg>',
openai: '<svg viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd" aria-hidden="true"><path d="M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z"/></svg>',
deepseek: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M23.748 4.482c-.254-.124-.364.113-.512.234-.051.039-.094.09-.137.136-.372.397-.806.657-1.373.626-.829-.046-1.537.214-2.163.848-.133-.782-.575-1.248-1.247-1.548-.352-.156-.708-.311-.955-.65-.172-.241-.219-.51-.305-.774-.055-.16-.11-.323-.293-.35-.2-.031-.278.136-.356.276-.313.572-.434 1.202-.422 1.84.027 1.436.633 2.58 1.838 3.393.137.093.172.187.129.323-.082.28-.18.552-.266.833-.055.179-.137.217-.329.14a5.526 5.526 0 01-1.736-1.18c-.857-.828-1.631-1.742-2.597-2.458a11.365 11.365 0 00-.689-.471c-.985-.957.13-1.743.388-1.836.27-.098.093-.432-.779-.428-.872.004-1.67.295-2.687.684a3.055 3.055 0 01-.465.137 9.597 9.597 0 00-2.883-.102c-1.885.21-3.39 1.102-4.497 2.623C.082 8.606-.231 10.684.152 12.85c.403 2.284 1.569 4.175 3.36 5.653 1.858 1.533 3.997 2.284 6.438 2.14 1.482-.085 3.133-.284 4.994-1.86.47.234.962.327 1.78.397.63.059 1.236-.03 1.705-.128.735-.156.684-.837.419-.961-2.155-1.004-1.682-.595-2.113-.926 1.096-1.296 2.746-2.642 3.392-7.003.05-.347.007-.565 0-.845-.004-.17.035-.237.23-.256a4.173 4.173 0 001.545-.475c1.396-.763 1.96-2.015 2.093-3.517.02-.23-.004-.467-.247-.588zM11.581 18c-2.089-1.642-3.102-2.183-3.52-2.16-.392.024-.321.471-.235.763.09.288.207.486.371.739.114.167.192.416-.113.603-.673.416-1.842-.14-1.897-.167-1.361-.802-2.5-1.86-3.301-3.307-.774-1.393-1.224-2.887-1.298-4.482-.02-.386.093-.522.477-.592a4.696 4.696 0 011.529-.039c2.132.312 3.946 1.265 5.468 2.774.868.86 1.525 1.887 2.202 2.891.72 1.066 1.494 2.082 2.48 2.914.348.292.625.514.891.677-.802.09-2.14.11-3.054-.614zm1-6.44a.306.306 0 01.415-.287.302.302 0 01.2.288.306.306 0 01-.31.307.303.303 0 01-.304-.308zm3.11 1.596c-.2.081-.399.151-.59.16a1.245 1.245 0 01-.798-.254c-.274-.23-.47-.358-.552-.758a1.73 1.73 0 01.016-.588c.07-.327-.008-.537-.239-.727-.187-.156-.426-.199-.688-.199a.559.559 0 01-.254-.078c-.11-.054-.2-.19-.114-.358.028-.054.16-.186.192-.21.356-.202.767-.136 1.146.016.352.144.618.408 1.001.782.391.451.462.576.685.914.176.265.336.537.445.848.067.195-.019.354-.25.452z" fill="#4D6BFE"/></svg>',
};
const markOf = (t) => MARKS[{ claude: 'claude', codex: 'openai', gemini: 'gemini' }[t.family]] || (/deepseek/i.test(t.id + t.label) ? MARKS.deepseek : '');
const dpr = () => Math.min(2.4, Math.max(2, G.devicePixelRatio || 1));
const tubes = new Map();
const tubeOf = (w, h) => { const k = w + 'x' + h + '@' + dpr(); if (!tubes.has(k)) { if (tubes.size > 2) tubes.clear(); tubes.set(k, P.tube(w, h, dpr())); } return tubes.get(k); };
const copy = (c) => { const n = P.canvas(c.width / c.dpr, c.height / c.dpr, c.dpr); n.g.setTransform(1, 0, 0, 1, 0, 0); n.g.drawImage(c, 0, 0); return n; };

function slider(host, { levels, index, onPick, locked = false }) {
  const w = Math.round(host.clientWidth) || 340, h = Math.round(w * .164 + 22), T = tubeOf(w, h), n = levels.length;
  const u = (i) => (n > 1 ? i / (n - 1) : 1);
  host.innerHTML = `<div class="hz-tube" style="height:${h + 29}px" role="slider" tabindex="0" aria-label="${tr('推理强度')}" aria-valuemin="0" aria-valuemax="${n - 1}"><div class="t0"></div><div class="t1"></div>${levels.map((l, i) => { const p = T.at(u(i)), q = T.at(u(i), -34); return `<i class="dot" style="left:${p[0]}px;top:${p[1]}px"></i><span class="lb" data-i="${i}" style="left:${p[0]}px;top:${q[1]}px">${esc(l.label)}</span>`; }).join('')}<span class="hz-knob">${P.star(30, 'hot')}</span></div>`;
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
  show(u(cur)); G.requestAnimationFrame(() => { root.dataset.live = '1'; });
  return { set: (i) => { if (!drag) set(i, false); }, get index() { return cur; }, el: root, unmount() { root.remove(); } };
}

/* 现有接口 → 要画的东西。读不到就是空，不拿 0 顶 */
const until = (iso, now = Date.now()) => { const m = Math.floor((Date.parse(iso) - now) / 6e4); if (!(m > 0)) return ''; const d = Math.floor(m / 1440), h = Math.floor(m % 1440 / 60); return tr('{0}后重置', d ? tr('{0} 天{1}', d, h ? tr(' {0} 小时', h) : '') : h ? tr('{0} 小时{1}', h, m % 60 ? tr(' {0} 分', m % 60) : '') : tr('{0} 分', m)); };
function quotaModel({ pools, order, selected, routed, agent = '', refreshing = false, neverFetched = false, router, view }) {
  const pool = pools[selected] || null, desc = view.describePoolChannel(pool, selected), empty = view.describePoolEmptyState(pool, { poolId: selected, refreshing, neverFetched }), note = view.describeRouteNote({ routedPoolId: routed, selectedPoolId: selected, pools, agent });
  const vm = router.buildPoolCardViewModel(pool, () => ''), tag = router.resolvePoolStatusTag(pool), acc = router.formatCcProAccountBadge(pool);
  const m = { tabs: view.buildPoolTabs(pools, order, { routedPoolId: routed, selectedPoolId: selected }), selected, name: desc.displayName, badge: desc.badge, account: acc, empty, inUse: selected === routed, note, mode: vm.mode, at: pool?.updatedAt || '', refreshing, stale: Boolean(pool?.stale) };
  if (vm.mode === 'balance') {
    const left = typeof pool?.balanceValue === 'number' ? pool.balanceValue : null, same = typeof pool.balanceValue === 'number' && typeof pool.cost7dActual === 'number' && (pool.currency || 'USD') === (pool.cost7dCurrency || 'USD'), days = same && pool.cost7dActual > 0 ? pool.balanceValue / (pool.cost7dActual / 7) : null, gone = pool.available && left !== null && left <= 0;
    // 能算出够用几天就按天数说，算不出来才看金额；两样不会互相打架
    m.bad = Boolean(pool.available && (gone || (days !== null ? days < 3 : tag.tone === 'danger')));
    const lasts = days === null || gone ? '' : days < 1 ? tr('照这周的花法不到 1 天') : days >= 60 ? tr('照这周的花法够两个月以上') : tr('照这周的花法约够 {0} 天', Math.round(days));
    m.items = [{ text: pool.available ? vm.barRow1.value : '—', label: tr('当前余额'), sub: lasts, bad: m.bad, say: gone ? tr('已用完') : tr('快用完了') }, { text: vm.barRow2.value, label: tr('7 日实扣'), sub: vm.barRow2.subValue }];
    m.rings = [{ pct: gone ? 0 : pool.available && days !== null ? Math.min(100, days / 30 * 100) : null, n: 60, bad: m.bad }]; m.scale = days !== null && !gone ? tr('满圈是 30 天') : '';
  } else {
    const win = (w) => (pool?.available && typeof w?.remainingPct === 'number' ? P.clamp(w.remainingPct, 0, 100) : null), a = win(pool?.h5), b = win(pool?.weekly);
    const item = (v, label, w) => ({ pct: v, label, sub: v === null ? '' : until(w?.resetAt), bad: v !== null && v < 25, say: v === 0 ? tr('用完了') : tr('快用完了') });
    m.items = [{ ...item(a, tr('五小时剩余'), pool?.h5), ring: tr('内圈') }, { ...item(b, tr('每周剩余'), pool?.weekly), ring: tr('外圈') }]; m.bad = m.items.some((i) => i.bad);
    m.rings = [{ pct: b, n: 100, bad: m.items[1].bad }, { pct: a, n: 80, bad: m.items[0].bad }];
  }
  return m;
}
const tri = () => `<svg class="hz-tri" width="13" height="13" viewBox="0 0 16 16" role="img" aria-label="${tr('告急')}"><path d="M8 1.6 15 14H1z" fill="currentColor"/><path d="M8 6v4M8 11.8v.6" stroke="var(--hz-panel)" stroke-width="1.6" stroke-linecap="round"/></svg>`;
/* 数据没变就不动 DOM：弹窗开着时每 650 毫秒会叫一次，重写会打断悬停、焦点和选中 */
function quota(host, m, { dark, extra = '', foot = '' }) {
  const num = (i) => (i.text !== undefined ? `<span class="hz-num txt">${esc(i.text)}</span>` : i.pct === null ? '<span class="hz-num none">—</span>' : `<span class="hz-num">${Math.round(i.pct)}<u>%</u></span>`);
  const html = `<div class="hz-qh"><b>${esc(m.name)}</b><small title="${esc(m.account?.title)}">${esc(m.badge)}${m.account ? tr('，') + esc(m.account.text) : ''}</small><span class="use" data-on="${m.inUse ? 1 : 0}">${m.inUse ? tr('这个会话在用') : tr('这个会话没在用')}</span></div>
    <div class="hz-tabs" role="tablist" aria-label="${tr('额度渠道')}">${m.tabs.map((t) => `<button type="button" class="op-vial-tab" role="tab" aria-selected="${t.id === m.selected}" tabindex="${t.id === m.selected ? 0 : -1}" data-tab="${esc(t.id)}" data-current="${t.current ? 1 : 0}" title="${esc(t.title)}">${markOf(t)}<span>${esc(t.label)}</span></button>`).join('')}</div>
    <div class="hz-q" data-mode="${m.mode}" data-idle="${m.inUse ? 0 : 1}"><div class="hz-rings"><span class="core">${P.star(m.mode === 'balance' ? 58 : 46, m.empty.show ? (dark ? 'rest' : 'restDay') : 'cool')}</span>${m.scale ? `<small>${m.scale}</small>` : ''}</div>
      <div class="hz-leg">${m.items.map((i) => `<div data-bad="${i.bad ? 1 : 0}">${num(i)}${i.bad ? tri() : ''}<p>${esc(i.label)}${i.bad ? tr('，') + i.say : ''}<small>${[i.ring && i.pct !== null ? i.ring : '', i.sub].filter(Boolean).map(esc).join(tr('，')) || '&nbsp;'}</small></p></div>`).join('')}</div></div>
    ${m.empty.show ? `<div class="hz-note" data-tone="${esc(m.empty.tone)}">${esc(m.empty.text)}</div>` : ''}
    ${m.note.show ? `<button type="button" class="hz-note op-vial-route-note${m.note.action === 'follow' ? ' go' : ''}" data-show="1" data-action="${esc(m.note.action)}">${esc(m.note.text)}</button>` : ''}${extra}
    <div class="hz-foot">${foot}<button type="button" class="go op-vial-refresh-btn"${m.refreshing ? ' aria-busy="true" disabled' : ''}>${m.refreshing ? tr('正在查…') : tr('↻ 刷新')}</button></div>`;
  const sig = html + dark + dpr();
  if (host.__hzSig === sig) return false;
  const at = host.contains(doc.activeElement) ? doc.activeElement : null, back = at && (at.matches('.hz-foot .go') ? '.hz-foot .go' : '[aria-selected=true]');
  host.__hzSig = sig; host.innerHTML = html;
  host.querySelector('.hz-rings').prepend(P.rings(172, m.rings, dark ? P.DARK : P.LIGHT, dpr()));
  if (back) host.querySelector(back)?.focus({ preventScroll: true });
  return true;
}
const warm = (w) => { tubeOf(w, Math.round(w * .164 + 22)); };
G.__orcaPrismHorizonPanels = Object.freeze({ warm, slider, quota, quotaModel, markOf, tri });
})(typeof globalThis !== 'undefined' ? globalThis : window);
