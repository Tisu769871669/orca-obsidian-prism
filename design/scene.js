const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const Q = new URLSearchParams(location.search), LOOK = Q.get("look") || "ring", OPEN = Q.has("open");
document.documentElement.dataset.look = LOOK;
if (OPEN) document.documentElement.dataset.open = "1";
const el = (c, h = "", css = "") => { const e = document.createElement("div"); e.className = c; e.innerHTML = h; if (css) e.style.cssText = css; return e; };
const mark = k => HK_MARKS[k], DATA = { h5: 72, week: 58, ctx: 38, cache: 91, speed: 62, level: 3 }, LEVELS = ["低", "中", "高", "超高", "极高"];

$("#code").innerHTML = `<span class="c">// 换会话时先收尾，再挂新的监听</span>
<span class="k">function</span> <span class="fn">switchSession</span>(next) {
  <span class="k">if</span> (current && current.phase === <span class="s">'live'</span>) {
    <span class="fn">settle</span>(current, { reason: <span class="s">'switched'</span>, at: <span class="fn">now</span>() });
  }
  current = sessions.<span class="fn">get</span>(next) ?? <span class="fn">createIdle</span>(next);
  <span class="k">return</span> <span class="fn">subscribe</span>(next, (ev) =&gt; {
    <span class="k">if</span> (ev.session !== next) <span class="k">return</span>;   <span class="c">// 迟到的事件不算数</span>
    <span class="fn">apply</span>(current, ev);
  });
}`;

/* 弹层内容：三种外观字一样，图形不一样 */
$(".menu").innerHTML = `<div class="find">${icon("search", 15)}搜索所有模型和智能体…</div>
 <div class="body"><div class="prov"><span class="on">${mark("claude")}</span><span>${mark("openai")}</span><span>${mark("antigravity")}</span><span>${mark("gemini")}</span></div>
 <div>${["Opus 5.6", "Fable 5.2", "Sonnet 5.6", "Haiku 5.5", "Opus 5.5"].map((n, i) => `<div class="item${i ? "" : " on"}">${mark("claude")}${n}${i ? "" : `<span class="sp"></span>${icon("check", 15)}`}</div>`).join("")}</div></div>
 <div class="eff"><div class="eff-h">推理强度</div><div class="stage"></div><div class="stops"></div></div>
 <div class="ultra">Ultracode<span class="sw"></span></div>`;
$(".pop").innerHTML = `<div class="ph">${mark("claude")}Claude<small>官方订阅，正在用</small><div class="chs"><span>${mark("gemini")}</span><span class="on">${mark("claude")}</span><span>${mark("openai")}</span></div></div>
 <div class="viz"></div>
 <div class="pair"><div class="kv"><span class="num">62</span><small>tok/s，首字 0.9 秒</small></div><div class="kv"><span class="num">91<u>%</u></span><small>缓存命中</small></div><div class="kv ctxkv"><span class="num">38<u>%</u></span><small>上下文 76k / 200k</small></div></div>
 <div class="pf"><span><b class="led"></b>两条线路正常</span><span>14:34 更新</span><span class="go">刷新</span></div>`;
const stops = pos => { $(".stops").innerHTML = LEVELS.map((n, i) => { const [x, y] = pos(i); return `<span class="${i === DATA.level ? "on" : i < DATA.level ? "past" : ""}" style="left:${x}px;top:${y}px">${n}</span>`; }).join(""); };

$$("[data-i]").forEach(e => { e.innerHTML = icon(e.dataset.i, e.closest(".rail") ? 18 : e.closest(".code,.status,.worked,.wt") ? 13 : e.closest(".perm,.model") ? 14 : 16); });
$$("[data-m]").forEach(e => { e.innerHTML = mark(e.dataset.m); });

/* 整个窗口的底色：一张带抖动的静图，没有色带。
 * hub 给值时，右栏的底色漏到对话区这边来：接着右栏画面最左一列的颜色往左淡掉，两边成一间屋子。
 * （真机上右栏可能在独立的框里，取不到像素，改用固定的几档颜色。） */
async function room({ hub = 0, reach = 760, glow = () => [0, 0, 0] } = {}) {
  let L = null, T = null;
  if (hub) {
    const img = $(".hub img"); await img.decode(); const t = document.createElement("canvas"); t.width = 540; t.height = 1003; const g = t.getContext("2d");
    try { g.drawImage(img, 0, 0, 540, 1003); L = g.getImageData(1, 0, 1, 1003).data; T = g.getImageData(0, 1, 540, 1).data; } catch { L = T = null; }
  }
  const left = y => { if (!L) return mix3([19, 26, 42], [5, 7, 17], ss(200, 950, y)); let s = [0, 0, 0], n = 0; for (let k = -24; k <= 24; k += 4) { const i = clamp(Math.round(y + k), 0, 1002) * 4; s = s.map((v, j) => v + L[i + j]); n++; } return s.map(v => v / n); };
  const rows = Array.from({ length: 1067 }, (_, y) => left(clamp(y - 40, 0, 1002)));
  $("#sky").append(put(shade(1707, 1067, (x, y) => {
    let c = mix3([4, 6, 15], [7, 11, 27], ss(-200, 900, x) * ss(1300, 200, y)); const add = glow(x, y); c = c.map((v, i) => v + add[i]);
    if (hub && y < 1043) { if (x >= 1167) { const i = Math.min(539, Math.floor(x - 1167)) * 4; c = T ? [T[i], T[i + 1], T[i + 2]] : rows[0]; } else c = mix3(c, rows[Math.floor(y)], hub * clamp((x - 1167 + reach) / reach) ** 1.8); }
    return [...c, 1];
  }, 1), 0, 0));
}
const put = (e, x, y) => { e.style.position = "absolute"; e.style.left = x + "px"; e.style.top = y + "px"; return e; };
const V = $(".pop .viz"), stage = $(".eff .stage"), back = $(".deco.back"), front = $(".deco.front");
const LOOKS = {
  /* ---------------- 甲 · 星环 ---------------- */
  async ring() {
    $(".hub img").src = "assets/side-dark.webp"; await room({ hub: 1 });
    const w = 850, h = w * 520 / 1800, x = (867 - w) / 2, y = 103 - h / 2, at = `left:${x}px;top:${y}px;width:${w}px`;
    back.innerHTML = `<img src="assets/ring.webp" style="${at}">`;
    // 输入框背后那段环：同一张图先糊好放在框里，不用实时的背景模糊
    $(".edge").innerHTML = `<img src="assets/ring.webp" style="position:absolute;left:${x - 75}px;top:${y - 4}px;width:${w}px;filter:blur(9px) saturate(1.5)">`;
    const t = put(ringTicks(w, h, DATA.ctx), x, y);
    front.append(el("lake"), t, put(el("bead"), x + t.bead[0], y + t.bead[1]));
    const ctx = $(".read .ctx"); $(".dock").append(put(ctx, x + t.bead[0], y + t.bead[1] - 25)); // 读数跟着指针走
    $(".send").innerHTML = `<span class="hoop"></span>${star(23, .5)}`;
    pets($(".pets canvas"), { side: 1, rim: G1 });
    const c = put(tube(356, 78, { val: DATA.level / 4 }), 0, 4); stage.style.height = "70px"; stage.append(c);
    for (let i = 0; i < 5; i++) { const q = c.at(i / 4); if (i !== DATA.level) stage.append(put(el("stop" + (i < DATA.level ? " lit" : "")), q[0], q[1] + 4)); }
    const p = c.at(DATA.level / 4); stage.append(put(el("knob", star(30, 1)), p[0], p[1] + 4));
    stops(i => [c.at(i / 4)[0], c.under(i / 4, 31)[1] - 76]);
    // 额度：两道同心的刻度环，正中是星
    const S = 172, k = canvas(S, S), g = k.g; g.translate(S / 2, S / 2);
    const metal = [[0, "#c9d8f5"], [.07, "#3b4766"], [.2, "#1a2138"], [.36, "#7fc9e6"], [.42, "#232b46"], [.6, "#141a2e"], [.74, "#8d7fd6"], [.82, "#20263f"], [.95, "#5d6b90"], [1, "#c9d8f5"]];
    const dial = (r, wd, pct, n) => {
      const m = g.createConicGradient(-1.9, 0, 0); metal.forEach(([a, b]) => m.addColorStop(a, b));
      g.shadowBlur = 0; g.lineWidth = wd; g.strokeStyle = "#0d1326"; g.beginPath(); g.arc(0, 0, r, 0, TAU); g.stroke();
      g.lineWidth = 1.6; g.strokeStyle = m; for (const q of [r - wd / 2, r + wd / 2]) { g.beginPath(); g.arc(0, 0, q, 0, TAU); g.stroke(); }
      for (let i = 0; i < n; i++) {
        const a = i / n * TAU - TAU / 4, on = i / n < pct / 100, z = i / n / (pct / 100), reach = wd * (i % (n / 10) === 0 ? .30 : .22);
        g.lineWidth = on ? 1.8 : 1.2; g.strokeStyle = on ? rgba(mix3(G1, G2, z), .6 + .4 * z) : "rgba(169,196,255,.18)"; g.shadowBlur = on ? 5 * k.dpr : 0; g.shadowColor = rgba(mix3(G1, G2, z), .8);
        g.beginPath(); g.moveTo(Math.cos(a) * (r - reach), Math.sin(a) * (r - reach)); g.lineTo(Math.cos(a) * (r + reach), Math.sin(a) * (r + reach)); g.stroke();
      }
    };
    dial(74, 17, DATA.week, 100); dial(51, 13, DATA.h5, 80);
    V.append(k, el("core", star(50)), el("legend", `<div><span class="num">72<u>%</u></span><p>五小时<small>内圈，2 小时 10 分后重置</small></p></div><div><span class="num">58<u>%</u></span><p>每周<small>外圈，12月27日重置</small></p></div>`));
  },

  /* ---------------- 乙 · 晶岛 ---------------- */
  async isle() {
    $(".hub img").src = "assets/side-dark.webp"; await room({ glow: (x, y) => { const a = 15 * Math.exp(-(((x - 1180) / 460) ** 2 + ((y - 40) / 430) ** 2)), b = 17 * Math.exp(-(((x - 733) / 520) ** 2 + ((y - 1090) / 230) ** 2)); return [a * .8 + b * .5, a + b * .85, a * 1.45 + b * 1.5]; } });
    frame($(".side"), { cut: 18, bev: 2, seed: 3 });
    $$(".user").forEach((e, i) => frame(e, { cut: 11, bev: 1.2, seed: 7 + i, corners: [1, 0, 1, 1], power: .8 }));
    frame($(".code"), { cut: 14, bev: 1, seed: 11, power: .55 });
    frame($(".wt.on"), { cut: 9, bev: 1.5, seed: 13 });
    const f = facets(742, 128, { cut: 20, bev: 2.6, lx: 1000, ly: -160, seed: 21, power: 1.15 });
    $(".composer").style.clipPath = f.clip; $(".edge").innerHTML = f.svg;
    back.innerHTML = `<div class="under"></div><img class="isle" src="assets/isle.webp"><img class="clu" src="assets/cluster.webp">`;
    $(".send").innerHTML = `<span class="gem"></span><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#2a1705" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg>`;
    pets($(".pets canvas"), { side: 1, rim: [150, 200, 255] });
    const vals = { quota: [], cache: [], ctx: [DATA.ctx], speed: [] };
    $$(".read .r").forEach(e => { const v = vals[e.classList[1]]; $$("b", e).forEach((b, i) => v[i] != null && b.before(el("shard", "", `--v:${v[i]}%`))); });
    stage.style.height = "146px";
    const X = i => 356 * (.5 + (i - 2) * .42 / 2.208), edge = i => (i < 0 ? 0 : i > 3 ? 356 : lerp(X(i), X(i + 1), .46));
    for (let i = 0; i < 5; i++) { const n = i === DATA.level ? "amber" : i < DATA.level ? "lit" : "dim", cell = `inset:0 13px;clip-path:inset(-20px ${(356 - edge(i)) * .927}px 0 ${edge(i - 1) * .927}px)`, art = f => `background:url(assets/${f}.webp) 0 100%/330px auto no-repeat`;
      // 选中的一档：冷水晶里透出琥珀的芯
      stage.append(el("rock " + n, `<div style="${cell};${art("rail-lit")}"></div>` + (n === "amber" ? `<div style="${cell};${art("rail-amber")};-webkit-mask:radial-gradient(34px 78px at ${X(i) * .927}px 100%,#000 35%,transparent)"></div>` : ""))); }
    stage.append(el("pool", "", `left:${13 + X(DATA.level) * .927}px`)); stops(i => [13 + X(i) * .927, 0]);
    V.innerHTML = [["五小时", 72, "2 小时 10 分后重置"], ["每周", 58, "12月27日重置"], ["上下文", 38, "76k / 200k"]].map(([n, p, s]) => `<div class="colm"><div class="xt" style="--p:${p}"><img class="off" src="assets/column-lit.webp"><span class="lit"><img src="assets/column-lit.webp"></span></div><div><span class="num">${p}<u>%</u></span><p>${n}<small>${s}</small></p></div></div>`).join("");
    $(".ctxkv").remove();
    if (OPEN) { frame($(".menu"), { cut: 18, bev: 2.2, seed: 31, lx: 460, ly: -160 }); frame($(".pop"), { cut: 18, bev: 2.2, seed: 33, lx: 460, ly: -160 }); }
  },

  /* ---------------- 丙 · 晨线 ---------------- */
  async dawn() {
    $(".hub img").src = "assets/side-dark.webp"; await room({ hub: .92, reach: 600 });
    // 星在对话区 x=694 的地平线上，它就是发送键
    const SUN = 660, OFF = 300, UP = 84, R = 1900, c = put(limb(1167, 330, { top: 114, R, cx: 733, sun: OFF + SUN, power: .95, thick: 1.5, fall: [OFF + SUN + 50, OFF + 828], pane: [OFF + 80, OFF + 788] }, Math.max(2, devicePixelRatio)), 0, 1043 - 206 - UP); $("#sky").append(c);
    const ground = x => c.yAt(OFF + x) - UP;
    const stars = put(canvas(1167, 800, 2), 0, 40); speck(stars.g, 60, 1167, 800, 5, .34); $("#sky").append(stars);
    front.append(put(limbRuler(867, 120, { top: 30, R, cx: 433, x0: 82, x1: 586, pct: DATA.ctx }), 0, 0));
    const send = $(".send"); send.innerHTML = star(50, 1); $(".composer").append(send); send.prepend(el("hoop")); put(send, SUN - 80 - 25, ground(SUN) - 25);
    pets($(".pets canvas"), { side: 1, rim: [255, 200, 120], floor: [ground(130) - ground(204), 0] }); $(".pets").style.top = ground(204) - 90 + "px";
    // 滑块：同一条地平线，星升得越高，想得越深
    const W = 356, H = 118, X = i => 34 + i * 72, Y = i => 88 - 62 * Math.sin((i + .12) / 4.6 * Math.PI / 2) ** 1.15, sx = X(DATA.level), sy = Y(DATA.level); stage.style.height = H + "px";
    const night = canvas(W, H); speck(night.g, 90, W, 84, 41, .9); night.style.cssText += ";-webkit-mask:radial-gradient(62% 90% at 55% 60%,#000 45%,transparent)";
    const sky = shade(W, H, (x, y) => { const d = Math.hypot(x - sx, (y - sy) * 1.1), a = Math.exp(-d / 20) * .60 + Math.exp(-d / 52) * .40, v = mix3(mix3([255, 214, 150], [150, 170, 255], ss(0, 130, d)), G2, ss(120, 300, d)); const e = ss(0, 78, x) * ss(W, W - 78, x) * ss(0, 40, y); return [...v.map(q => q * a * e), 0]; });
    stage.append(put(sky, 0, 0), put(night, 0, 0), put(Object.assign(limb(W, H, { top: 92, R: 900, sun: sx, power: .9, warm: .75 }, Math.max(2.4, devicePixelRatio)), { className: "mini" }), 0, 0));
    const path = Array.from({ length: 60 }, (_, k) => { const i = k / 59 * 4; return [X(i).toFixed(1), Y(i).toFixed(1)]; }), cut = Math.round(DATA.level / 4 * 59);
    const dots = [0, 1, 2, 4].map(i => `<circle cx="${X(i)}" cy="${Y(i)}" r="2.6" fill="${i < DATA.level ? "#ffe2ab" : "#04060f"}" stroke="${i < DATA.level ? "none" : "rgba(169,196,255,.7)"}"/>`).join("");
    stage.append(el("orbit", `<svg width="${W}" height="${H}" fill="none"><path d="M${path.slice(0, cut + 1).join("L")}" stroke="rgba(255,226,171,.75)" stroke-width="1.3"/><path d="M${path.slice(cut).join("L")}" stroke="rgba(169,196,255,.35)" stroke-width="1.2" stroke-dasharray="1.5 5" stroke-linecap="round"/>${dots}</svg>`), put(el("sunk", star(40, 1)), sx, sy));
    stops(i => [X(i), 2]);
    // 额度：每段一条晨线，星停在还剩多少的地方
    V.innerHTML = [["五小时", 72, "2 小时 10 分后重置"], ["每周", 58, "12月27日重置"]].map(([n, p, s]) => `<div class="hz"><div class="t"><span class="num">${p}<u>%</u></span><p>${n}<small>${s}</small></p></div><div class="ln" style="--p:${p}%"><i></i>${star(20)}</div></div>`).join("");
  },
};
function frame(e, o = {}) {
  const r = e.getBoundingClientRect(), f = facets(e.offsetWidth, e.offsetHeight, { lx: 1439 - r.left, ly: 130 - r.top, ...o });
  e.style.clipPath = f.clip; e.append(el("fx", f.svg, "position:absolute;inset:0;pointer-events:none;z-index:3"));
}

(async () => {
  if (OPEN) $(".menu").hidden = $(".pop").hidden = false;
  await document.fonts.ready; await LOOKS[LOOK]();
  await Promise.all([...document.images].map(i => i.decode().catch(() => console.error("图没载入 " + i.src))));
  document.documentElement.dataset.ready = "1";
})().catch(e => { console.error(e.stack); document.documentElement.dataset.ready = "1"; });
