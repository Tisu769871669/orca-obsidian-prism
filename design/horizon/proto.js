/* 原型的假 Orca：对话、输入框、模型、额度数据都是编的。只有原型用，不搬进 src/。
 * 地址后面能直接带状态：?theme=light&span=pane&pets=off&hub=700&quota=low&ctx=91&text=…&bare */
(() => {
'use strict';
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)], Q = new URLSearchParams(location.search), root = document.documentElement;
const P = window.HorizonPaint, router = window.__orcaPrismPoolRouter, view = window.__orcaPrismTelemetryView, mark = (k) => HK_MARKS[k] || HK_MARKS.deepseek;
$$('[data-i]').forEach((e) => { e.innerHTML = icon(e.dataset.i, e.closest('.rail') ? 18 : e.closest('.status,.wt') ? 13 : e.closest('.perm,.model') ? 14 : 16); });
$$('[data-m]').forEach((e) => { e.innerHTML = mark(e.dataset.m); });
if (Q.has('bare')) root.dataset.bare = '1';

/* ---- 数据 ---- */
const soon = (h) => new Date(Date.now() + h * 36e5 + 30e3).toISOString(), W = (p, h) => ({ remainingPct: p, resetAt: soon(h) });
const POOLS = {
  'cc-pro': { id: 'cc-pro', kind: 'window', label: 'Claude Code Pro', tabLabel: 'Claude', available: true, ccProStatus: 'ok', ccProAccountRegion: 'TW', h5: W(72, 2.17), weekly: W(58, 76) },
  codex: { id: 'codex', kind: 'window', label: 'Codex', tabLabel: 'GPT', available: true, h5: W(100, 5), weekly: W(86, 120) },
  gemini: { id: 'gemini', kind: 'window', label: 'Gemini', tabLabel: 'Gemini', available: true, h5: W(91, 3), weekly: W(64, 70) },
  'magpie:deepseek': { id: 'magpie:deepseek', kind: 'balance', label: 'DeepSeek', tabLabel: 'DeepSeek', provider: 'DeepSeek', available: true, balanceValue: 46.2, currency: 'CNY', currencySymbol: '¥', cost7dActual: 27.3, cost7dCurrency: 'CNY', cost7dCalls: 412 },
};
const CASES = {
  ok: ['正常', 'cc-pro', {}], low: ['五小时快用完', 'cc-pro', { 'cc-pro': { h5: W(9, 1.4), weekly: W(41, 76) } }],
  unread: ['还没读到', 'cc-pro', { 'cc-pro': { available: false, readDeferred: true, h5: null, weekly: null } }],
  logout: ['没登录', 'cc-pro', { 'cc-pro': { available: false, ccProStatus: 'no_credentials', ccProAccountRegion: '', h5: null, weekly: null } }],
  api: ['按余额计费', 'magpie:deepseek', {}], apilow: ['余额快没了', 'magpie:deepseek', { 'magpie:deepseek': { balanceValue: 3.6 } }],
};
const S = { theme: Q.get('theme') || 'dark', span: Q.get('span') || 'full', pets: Q.get('pets') || 'composer', quota: Q.get('quota') || 'ok', ctx: Q.has('ctx') ? Number(Q.get('ctx')) : 38, ctxKnown: Q.get('ctx') !== 'none', net: 'ok', tab: null, level: Number(Q.get('level') ?? 3), ultra: false, model: 0, tps: 0, running: false, failed: '', queue: [], pics: [], refreshing: false };
const LV = (s) => s.split(' ').map((label, i) => ({ value: ['low', 'medium', 'high', 'xhigh', 'max'][i], label }));
const MODELS = [['Opus 5.6', LV('低 中 高 超高 极高')], ['Fable 5.2', LV('低 中 高 超高 极高')], ['Sonnet 5.6', LV('低 中 高 超高')], ['Haiku 5.5', LV('低 中 高')], ['Opus 5.5', []]];
const pools = () => { const over = CASES[S.quota][2]; return Object.fromEntries(Object.entries(POOLS).map(([k, p]) => [k, { ...p, ...over[k] }])); };
const routed = () => CASES[S.quota][1];

/* ---- 界面 ---- */
const pane = $('.chat'), scroller = $('.scroll'), col = $('.col'), composer = $('.composer'), editor = $('.editor'), chips = $('.chips'), fail = $('.fail'), read = $('.read'), menu = $('.menu'), pop = $('.pop'), add = $('.addmenu'), queued = $('.queued'), hubBox = $('.hub');
const CODE = `<figure class="code"><figcaption>stream-telemetry-engine.js<span class="sp"></span></figcaption><pre><span class="k">function</span> <span class="fn">switchSession</span>(next) {
  <span class="k">if</span> (current?.phase === <span class="s">'live'</span>) <span class="fn">settle</span>(current, { reason: <span class="s">'switched'</span> });
  current = sessions.<span class="fn">get</span>(next) ?? <span class="fn">createIdle</span>(next);
  <span class="k">return</span> <span class="fn">subscribe</span>(next, (ev) =&gt; {
    <span class="k">if</span> (ev.session !== next) <span class="k">return</span>;   <span class="c">// 迟到的事件不算数</span>
    <span class="fn">apply</span>(current, ev);
  });
}</pre></figure>`;
col.innerHTML = `<div class="user">切会话以后，底栏一直停在「生成中」。看一下是哪里没收到结束信号。</div>
<p>找到了。切走时旧会话的监听被拆掉，结束事件没人接，状态就留在 <code>live</code>。改成换会话时由引擎自己收尾：</p>${CODE}
<p>改完试了三种情况，都对：</p><ul><li>生成到一半切走再切回来，显示的是真实状态</li><li>原会话在后台结束，底栏回到待机</li><li>速率只算这一轮，<strong>不会接着上一轮的数</strong></li></ul>
<div class="user">额度会不会串到别的账号？</div>
<p>不会。额度按会话所属的账号取，切换时先清空再写入；读不到就显示「待读取」，不会拿上一个账号的数来顶。</p>`;

const hz = window.Horizon.mount({
  pane, composer, body: $('.body'), scroller, onSend: send, onStop: stop, onFocusRequest: () => { focusEnd(); }, onQueue: (b) => toggle(queued, b, drawQueue),
  mountPets: (host) => window.__agDualMascotRig?.mountDualMascotStage(host, { mascot: 'r:c1,k1', camp: 'split', reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches }),
});
const text = () => editor.innerText.replace(/\u200b/g, '').replace(/\n$/, ''), filled = () => Boolean(text().trim() || S.pics.length);
function focusEnd() { if (document.activeElement === editor) return; editor.focus(); const s = getSelection(); s.selectAllChildren(editor); s.collapseToEnd(); }
function edges() { const up = editor.scrollTop > 2, down = editor.scrollTop + editor.clientHeight < editor.scrollHeight - 3; editor.dataset.up = up ? 1 : 0; editor.dataset.down = down ? 1 : 0; }

function sync() {
  const has = filled(); editor.dataset.empty = text() || $('.ref', editor) ? 0 : 1;
  const star = S.failed ? 'error' : S.running ? (has ? 'queue' : 'busy') : has ? 'ready' : 'empty', tight = S.ctx >= 85;
  fail.hidden = !S.failed; if (S.failed) fail.innerHTML = `${window.HorizonPanels.TRI}${S.failed}<button type="button">再发一次</button>`, $('button', fail).onclick = send;
  // 整个输入区最高占中间栏的 45%，图片和报错占掉的从文字里扣
  composer.style.setProperty('--room', Math.floor(pane.clientHeight * .45 - 60 - chips.offsetHeight - fail.offsetHeight) + 'px');
  hz.setState({ star, focused: document.activeElement === editor, queued: S.queue.length, dark: S.theme === 'dark', span: S.span, pets: S.pets, ctx: { pct: S.ctx, known: S.ctxKnown, tick: tight || S.ctx > 60 ? 83 : 0, tone: tight ? 'bad' : '' } });
  $('.wt-st').textContent = S.running ? '正在写' : S.failed ? '没发出去' : '等你说话'; $('.wt-run').className = 'wt-run' + (S.running ? ' run' : '');
  readouts(); edges();
}
function readouts() {
  const id = routed(), p = pools()[id], chip = view.buildQuotaChipView({ pool: p, poolId: id, chipText: router.formatTightestQuotaChip(p) }), TRI = window.HorizonPanels.TRI, logo = mark({ 'cc-pro': 'claude', codex: 'openai', gemini: 'gemini' }[id] || 'deepseek');
  let q, bad = false;
  if (chip.state !== 'ok') q = `<b class="txt">${chip.valueText}</b><small>额度</small>`;
  else if (p.kind === 'balance') { bad = window.HorizonPanels.quotaModel({ pools: pools(), order: [id], selected: id, routed: id, router, view }).bad; const c = bad ? 'bad' : ''; q = `<b class="${c}">¥${p.balanceValue.toFixed(2)}</b><small class="${c}">余额</small><b class="second">¥${p.cost7dActual.toFixed(2)}</b><small class="second">7 日</small>`; }
  else { const a = p.h5.remainingPct, b = p.weekly.remainingPct, cell = (v, n, second) => { const c = [second ? 'second' : '', v < 25 ? 'bad' : ''].join(' '); return `<b class="${c}">${Math.round(v)}<u>%</u></b><small class="${c}">${n}</small>`; }; bad = Math.min(a, b) < 25; q = '<small>剩</small>' + cell(a, '五小时', b < a) + cell(b, '每周', a <= b); }
  const tight = S.ctx >= 85, html = `<button type="button" class="r quota" data-bad="${bad ? 1 : 0}" title="${chip.title}"><span data-m>${logo}</span>${bad ? TRI : ''}${q}</button><button type="button" class="r speed">${S.tps ? `<b>${S.tps}</b><small>tok/s</small>` : '<b class="txt">待机</b>'}</button><button type="button" class="r cache"><b>91<u>%</u></b><small>缓存</small></button><button type="button" class="r ctx" data-bad="${tight ? 1 : 0}" title="上下文用了多少，也就是弧线下面那排刻度">${tight ? TRI : ''}${S.ctxKnown ? `<b class="${tight ? 'bad' : ''}">${S.ctx}<u>%</u></b>` : '<b class="txt">—</b>'}<small class="${tight ? 'bad' : ''}">上下文<span class="used">已用</span></small></button>`;
  if (read.dataset.html !== html) { read.dataset.html = html; read.innerHTML = html; $$('.r', read).forEach((b) => { b.onclick = () => toggle(pop, b, drawPop); }); }
}

/* ---- 发送、停止、排队 ---- */
const REPLY = '好，三种情况各写一条：生成到一半切走再切回来、原会话在后台结束、换会话后速率重新算。先写第一条，用一个假的事件源把结束信号推迟到切走之后，看状态是不是自己收了尾。';
let timer = 0;
const bottom = () => { scroller.scrollTop = 1e7; };
function post(msg) {
  const u = document.createElement('div'); u.className = 'user'; if (msg.pics.length) { const d = document.createElement('div'); d.className = 'pics'; d.innerHTML = msg.pics.map((p) => `<i style="background-image:url(${p})"></i>`).join(''); u.append(d); }
  u.append(msg.text.length > 420 ? msg.text.slice(0, 420) + '…' : msg.text); col.append(u);
  const p = document.createElement('p'); p.className = 'live'; p.innerHTML = '<span></span><span class="nib"></span>'; col.append(p); bottom();
  S.running = true; let i = 0; const at = performance.now();
  timer = setInterval(() => { i += 2; p.firstChild.textContent = REPLY.slice(0, i); S.tps = 58 + Math.round((performance.now() - at) / 700) % 7; readouts(); bottom(); if (i >= REPLY.length) finish(p); }, Q.has('slow') ? 600 : 90);
  sync();
}
function finish(p = $('.live:last-child', col), stopped = false) {
  clearInterval(timer); S.running = false; S.tps = 0; $('.nib', p)?.remove(); if (stopped) { const e = document.createElement('p'); e.className = 'ended'; e.textContent = '已停止'; col.append(e); bottom(); }
  if (S.queue.length && !stopped) post(S.queue.shift()); else sync();
}
function stop() { // 停下来时，排着的也不发了：放回输入框，要不要发你再定
  if (!S.running) return; const back = S.queue.splice(0); finish(undefined, true);
  if (back.length) { S.pics.unshift(...back.flatMap((m) => m.pics)); drawChips(); const now = text(); editor.textContent = [...back.map((m) => m.text), now].filter(Boolean).join('\n'); editor.blur(); focusEnd(); sync(); }
}
function drawQueue() { queued.innerHTML = S.queue.map((m, i) => `<div><span></span><button type="button" class="ib" aria-label="不发这条" data-q="${i}">${icon('x', 13)}</button></div>`).join(''); $$('span', queued).forEach((e, i) => { e.textContent = S.queue[i].text || '一张图片'; }); $$('[data-q]', queued).forEach((b) => { b.onclick = () => { S.queue.splice(+b.dataset.q, 1); sync(); if (S.queue.length) drawQueue(); else close(false); }; }); }
function send() {
  if (!filled()) return;
  if (S.net === 'fail') { S.failed = '没发出去：网络断了，内容还在'; S.net = 'ok'; const n = $('.try [data-k=net]'); if (n) n.value = 'ok'; sync(); return; }
  const msg = { text: text(), pics: S.pics.slice() }; S.failed = ''; S.pics = []; editor.replaceChildren(); drawChips(); hz.flash();
  if (S.running) { S.queue.push(msg); sync(); } else post(msg);
}

/* ---- 输入 ---- */
editor.addEventListener('input', () => { S.failed = ''; if (editor.innerText === '\n') editor.replaceChildren(); sync(); });
editor.addEventListener('scroll', edges, { passive: true });
editor.addEventListener('focus', sync); editor.addEventListener('blur', () => setTimeout(sync));
editor.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } });
editor.addEventListener('paste', (e) => { const f = [...e.clipboardData.files].find((x) => x.type.startsWith('image/')); if (f) { e.preventDefault(); addPic(URL.createObjectURL(f)); } });
composer.addEventListener('dragover', (e) => e.preventDefault()); composer.addEventListener('drop', (e) => { const f = e.dataTransfer.files[0]; if (f?.type.startsWith('image/')) { e.preventDefault(); addPic(URL.createObjectURL(f)); } });
function drawChips() { chips.hidden = !S.pics.length; chips.innerHTML = S.pics.map((p, i) => `<div class="chip" style="background-image:url(${p})"><button type="button" aria-label="去掉这张图" data-x="${i}">${icon('x', 11)}</button></div>`).join(''); $$('[data-x]', chips).forEach((b) => { b.onclick = () => { S.pics.splice(+b.dataset.x, 1); drawChips(); sync(); focusEnd(); }; }); }
function addPic(url) { S.pics.push(url || hubBox.querySelector('img').src); S.failed = ''; drawChips(); sync(); }
function addRef() { focusEnd(); const r = document.createElement('span'); r.className = 'ref'; r.contentEditable = 'false'; r.textContent = '@stream-telemetry-engine.js'; const s = getSelection(), g = s.getRangeAt(0); g.collapse(false); const sp = document.createTextNode('\u00a0'); g.insertNode(sp); g.insertNode(r); s.collapse(sp, 1); editor.dispatchEvent(new Event('input')); }
const LONG = Array.from({ length: 16 }, (_, i) => `${i + 1}. ${['切走时把旧会话的监听留着，等结束事件', '结束事件迟到就按会话编号丢掉', '底栏只认当前会话的速率', '额度读不到时写「待读取」'][i % 4]}`).join('\n');
const paste = (t) => { focusEnd(); document.execCommand('insertText', false, t); editor.scrollTop = 1e7; };

/* ---- 弹层 ---- */
let opened = null, anchor = null;
function place() { if (!opened) return; const a = anchor.getBoundingClientRect(), b = pane.getBoundingClientRect(), w = opened.offsetWidth; opened.style.left = P.clamp(a.left + a.width / 2 - b.left - w / 2, 10, Math.max(10, b.width - w - 10)) + 'px'; opened.style.bottom = b.bottom - a.top + 8 + 'px'; opened.style.maxHeight = a.top - 52 + 'px'; opened.style.overflow = 'auto'; opened.dataset.over = opened.scrollHeight > opened.clientHeight + 1 ? 1 : 0; }
function close(back = true) { if (!opened) return; const a = anchor; opened.hidden = true; a.setAttribute('aria-expanded', 'false'); opened = anchor = null; if (back && a.isConnected) a.focus({ preventScroll: true }); }
function toggle(p, by, paint) { const same = opened === p; close(false); if (same) return; S.tab = null; anchor = by; opened = p; p.hidden = false; by.setAttribute('aria-expanded', 'true'); paint?.(); place(); p.querySelector('[role=slider],[aria-selected=true],[role=menuitem]')?.focus({ preventScroll: true }); }
document.addEventListener('pointerdown', (e) => { if (opened && !opened.contains(e.target) && !anchor.contains(e.target)) close(false); }, true);
document.addEventListener('keydown', (e) => { if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229) return; /* 拼音按 Esc 是取消候选词，不能当停止 */ if (opened) close(); else if (S.running) stop(); });

function drawMenu() {
  const [, levels] = MODELS[S.model]; S.level = Math.min(S.level, Math.max(0, levels.length - 1));
  menu.innerHTML = `<div class="find">${icon('search', 15)}搜索所有模型和智能体…</div><div class="body"><div class="prov">${['claude', 'openai', 'antigravity', 'gemini'].map((k, i) => `<button type="button" class="${i ? '' : 'on'}">${mark(k)}</button>`).join('')}</div><div>${MODELS.map(([n], i) => `<button type="button" class="item${i === S.model ? ' on' : ''}" data-n="${i}">${mark('claude')}${n}<span class="sp"></span>${i === S.model ? icon('check', 15) : ''}</button>`).join('')}</div></div>
    <div class="eff" data-ultra="${S.ultra ? 1 : 0}"><div class="eff-h">推理强度</div>${levels.length > 1 ? '<div class="host"></div>' : '<div class="none">这个模型不能调</div>'}</div><div class="ultra">Ultracode<button type="button" class="sw" role="switch" aria-label="Ultracode" aria-checked="${S.ultra}"></button></div>`;
  $$('[data-n]', menu).forEach((b) => { b.onclick = () => { S.model = +b.dataset.n; drawMenu(); label(); place(); $(`[data-n="${S.model}"]`, menu).focus(); }; });
  $('.sw', menu).onclick = () => { S.ultra = !S.ultra; drawMenu(); label(); $('.sw', menu).focus(); };
  const host = $('.host', menu); if (host) window.HorizonPanels.slider(host, { levels, index: S.level, onPick: (l, i) => { S.level = i; if (S.ultra) { S.ultra = false; drawMenu(); $('.hz-tube', menu).focus(); } label(); } });
}
function label() { const [n, l] = MODELS[S.model]; $('.model .mn').textContent = n; $('.model em').textContent = S.ultra ? 'Ultracode' : l[S.level]?.label || ''; editor.setAttribute('aria-label', `给 ${n} 写点什么`); }
function drawPop() {
  const all = pools(), id = S.tab || Q.get('tab') || routed(), m = window.HorizonPanels.quotaModel({ pools: all, order: Object.keys(all), selected: id, routed: routed(), agent: 'claude', refreshing: S.refreshing, router, view });
  const n = (v, u = '') => `<span class="hz-num">${v}${u ? `<u>${u}</u>` : ''}</span>`, used = Math.round(S.ctx * 2);
  const extra = !m.inUse ? '' : `<div class="facts"><h4>这个会话</h4><div>${n(S.tps || '—')}<small>${S.tps ? 'tok/s，首字 0.9 秒' : '速率，现在待机'}</small></div><div>${n(91, '%')}<small>缓存命中</small></div><div>${S.ctxKnown ? n(S.ctx, '%') : n('—')}<small>上下文已用${S.ctxKnown ? ` ${used}k / 200k` : '，还没有数'}</small></div></div>${S.ctx >= 75 ? `<div class="compact">${used < 166 ? `离自动压缩还剩 ${166 - used}k` : '上下文快满了，随时会自动压缩'}<button type="button">填入 /compact</button></div>` : ''}`;
  window.HorizonPanels.quota(pop, m, { dark: S.theme === 'dark', mark: (t) => mark({ claude: 'claude', codex: 'openai', gemini: 'gemini' }[t.family] || 'deepseek'), extra, foot: (m.empty.show ? '' : '<span><b class="led"></b> 两条线路正常</span>') + '<span>' + (m.empty.show ? '还没读到过' : '14:34 更新') + '</span>', onTab: (t) => { S.tab = t; drawPop(); place(); }, onNote: () => { S.tab = routed(); drawPop(); place(); }, onRefresh: () => { S.refreshing = true; drawPop(); setTimeout(() => { S.refreshing = false; if (opened === pop) drawPop(); }, 900); } });
  const c = $('.compact button', pop); if (c) c.onclick = () => { close(false); paste('/compact'); };
}
$('.model').onclick = (e) => toggle(menu, e.currentTarget, drawMenu); $('.add').onclick = (e) => toggle(add, e.currentTarget);
$$('[data-add]').forEach((b) => { b.onclick = () => { close(false); ({ img: () => addPic(), file: addRef, long: () => paste(LONG) })[b.dataset.add](); focusEnd(); }; });

/* ---- 外壳：主题、宽度、宠物停在别处 ---- */
let away = null;
function theme() { root.dataset.hz = S.theme; root.dataset.span = S.span; const im = $('.hub img'), src = S.theme === 'dark' ? '../assets/side-dark.webp' : '../assets/side-light.webp'; if (!im.src.endsWith(src.replace('../', ''))) im.src = src; }
function sky() { const w = innerWidth, h = innerHeight; $('#sky').replaceChildren(P.room(w, h, hubBox.offsetWidth, S.theme === 'dark' ? P.DARK : P.LIGHT)); }
function dockPets() {
  away?.dispose?.(); away = null; $('.petdock')?.remove(); if (S.pets !== 'right') return;
  const d = document.createElement('div'); d.className = 'petdock'; d.style.cssText = 'right:110px;width:340px;bottom:30px' /* 和现在的 right 停靠位置一样 */; $('#win').append(d); away = window.__agDualMascotRig?.mountDualMascotStage(d, { mascot: 'r:c1,k1', camp: 'split' });
}
const setHub = (w) => root.style.setProperty('--hub', P.clamp(w, 0, innerWidth - 300 - 440) + 'px');
function shell() { theme(); sync(); sky(); dockPets(); if (opened === menu) drawMenu(); if (opened === pop) drawPop(); place(); }
$('.hub .drag').addEventListener('pointerdown', (e) => { e.preventDefault(); const t = e.target; t.setPointerCapture(e.pointerId); const mv = (m) => setHub(innerWidth - m.clientX); t.addEventListener('pointermove', mv); t.addEventListener('pointerup', () => { t.removeEventListener('pointermove', mv); sky(); }, { once: true }); });
let later = 0; addEventListener('resize', () => { clearTimeout(later); later = setTimeout(() => { sky(); place(); }, 120); });

const box = $('.try'), sel = (k, name, list) => `<label>${name}<select data-k="${k}">${list.map(([v, t]) => `<option value="${v}"${String(S[k]) === v ? ' selected' : ''}>${t}</option>`).join('')}</select></label>`;
box.innerHTML = sel('theme', '深浅', [['dark', '深色'], ['light', '浅色']]) + sel('span', '侧栏', [['full', '透出背景'], ['pane', '不透明']]) + sel('pets', '宠物', [['composer', '站在弧上'], ['right', '停在右下角'], ['off', '关掉']]) + sel('quota', '额度', Object.entries(CASES).map(([k, v]) => [k, v[0]])) + sel('net', '下一次发送', [['ok', '成功'], ['fail', '失败']]) + `<label>上下文<input type="range" min="0" max="100" value="${S.ctx}" data-r="ctx"></label><label>右边面板<input type="range" min="0" max="960" value="540" data-r="hub"></label>`;
$$('[data-k]', box).forEach((e) => { e.onchange = () => { S[e.dataset.k] = e.value; S.tab = null; shell(); }; });
$('[data-r=ctx]', box).oninput = (e) => { S.ctx = +e.target.value; sync(); }; $('[data-r=hub]', box).oninput = (e) => { setHub(+e.target.value); }; $('[data-r=hub]', box).onchange = sky;
$('.try-btn').onclick = (e) => { box.hidden = !box.hidden; e.currentTarget.setAttribute('aria-expanded', String(!box.hidden)); };

if (Q.has('hub')) setHub(+Q.get('hub'));
label(); theme();
document.fonts.ready.then(async () => {
  shell(); if (Q.has('text')) paste(Q.get('text')); if (Q.has('long')) paste(LONG); if (Q.has('pics')) for (let i = 0; i < +Q.get('pics'); i++) addPic(); if (Q.has('ref')) addRef(); if (Q.has('blur')) editor.blur();
  if (Q.get('open') === 'menu') $('.model').click(); if (Q.get('open') === 'quota') $('.r.quota').click();
  bottom(); hz.refit({ still: true }); await $('.hub img').decode().catch(() => {}); root.dataset.ready = '1';
  (window.requestIdleCallback || setTimeout)(() => window.HorizonPanels.warm(348)); // 星空管趁空闲先画好，第一次打开菜单不等
});
window.__proto = { S, hz, sync, shell, send, stop, paste, addPic, addRef, LONG, editor };
})();
