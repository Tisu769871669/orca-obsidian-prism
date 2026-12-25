/* 三种外观共用的零件。全部是「画一次就停」：数据、尺寸或主题变了才重画，没有常驻循环。 */
const TAU = Math.PI * 2, clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v)), lerp = (a, b, k) => a + (b - a) * k;
const ss = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const mix3 = (a, b, k) => [0, 1, 2].map(i => lerp(a[i], b[i], k));
const rnd = n => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
const G1 = [127, 227, 255], G2 = [167, 139, 255], AM = [242, 184, 75], WH = [255, 255, 255];
const rgba = (c, a = 1) => `rgba(${c.map(v => Math.round(v)).join(",")},${a})`;

const ICON = {
  plus: "M5 12h14M12 5v14", x: "M18 6 6 18M6 6l12 12", left: "M12 19l-7-7 7-7M19 12H5", right: "M5 12h14M12 5l7 7-7 7", down: "M6 9l6 6 6-6", chev: "M9 18l6-6-6-6",
  panel: "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM9 3v18", min: "M5 12h14", max: "M6 5h12a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z",
  layers: "M12 2 2 7l10 5 10-5zM2 12l10 5 10-5M2 17l10 5 10-5", bell: "M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a2 2 0 0 0 3.4 0", list: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
  cal: "M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z", blocks: "M10 22V7a1 1 0 0 0-1-1H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5a1 1 0 0 0-1-1H2M15 2h6a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-6a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z",
  search: "M11 3a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM21 21l-4.3-4.3", copy: "M10 8h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2zM4 16a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2",
  shield: "M20 13c0 5-3.5 7.5-7.7 9a1 1 0 0 1-.6 0C7.500 20.500 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.500-1.200 6.200-2.700a1.200 1.200 0 0 1 1.600 0C14.500 3.800 17 5 19 5a1 1 0 0 1 1 1z", mic: "M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3zM19 10v2a7 7 0 0 1-14 0v-2M12 19v3",
  branch: "M6 3v12M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 9a9 9 0 0 1-9 9", check: "M20 6 9 17l-5-5", refresh: "M21 12a9 9 0 1 1-2.640-6.360M21 3v6h-6",
};
const icon = (n, s = 16, w = 1.7) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"><path d="${ICON[n]}"/></svg>`;

/* 四芒星：八个刻面，迎光面白、背光面带色 */
function star(size, warm = 0, vb = 1.02) {
  const tip = [[0, -1], [.80, 0], [0, 1], [-.80, 0]], q = .17, inn = [[q, -q], [q, q], [-q, q], [-q, -q]];
  const cool = ["#ffffff", "#bfe9ff", "#8fb4ff", "#b9a6ff", "#a78bff", "#cfe4ff", "#7fd6ff", "#f4fbff"], hot = ["#fffaf0", "#ffdf9c", "#f2b04a", "#d98a2c", "#c9762a", "#f7c469", "#ffd98a", "#fffdf6"];
  const pick = k => (warm === .5 ? (k > 1 && k < 6 ? hot : cool) : warm ? hot : cool)[k]; let s = "";
  tip.forEach((t, i) => { const a = inn[(i + 3) % 4], b = inn[i]; s += `<path d="M0 0L${a}L${t}z" fill="${pick((i * 2 + 7) % 8)}"/><path d="M0 0L${b}L${t}z" fill="${pick(i * 2)}"/>`; });
  return `<svg class="star" width="${size}" height="${size}" viewBox="${-vb} ${-vb} ${vb * 2} ${vb * 2}">${s}</svg>`;
}

function canvas(w, h, dpr = Math.max(2, devicePixelRatio)) { const c = document.createElement("canvas"); c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); c.style.cssText = `width:${w}px;height:${h}px`; const g = c.getContext("2d"); g.scale(dpr, dpr); c.g = g; c.dpr = dpr; return c; }
/* 逐像素画一张图：fn(x, y) → [r, g, b, a]，颜色已乘透明度，0–255 */
function shade(w, h, fn, dpr = 2) {
  const c = canvas(w, h, dpr), W = c.width, H = c.height, im = c.g.createImageData(W, H), d = im.data;
  for (let y = 0, k = 0; y < H; y++) for (let x = 0; x < W; x++, k += 4) { const v = fn((x + .5) / dpr, (y + .5) / dpr); if (!v) continue; const a = clamp(Math.max(v[3], v[0] / 255, v[1] / 255, v[2] / 255)), n = (rnd(x * 1.7 + y * 311.3) - .5) * 1.6; d[k] = v[0] / (a || 1) + n; d[k + 1] = v[1] / (a || 1) + n; d[k + 2] = v[2] / (a || 1) + n; d[k + 3] = a * 255; }
  c.g.putImageData(im, 0, 0); return c;
}
const vn = (x, y) => { const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, f = (a, b) => rnd(a * 57.3 + b * 131.7), s = u * u * (3 - 2 * u), t = v * v * (3 - 2 * v); return lerp(lerp(f(i, j), f(i + 1, j), s), lerp(f(i, j + 1), f(i + 1, j + 1), s), t); };
const fbm = (x, y) => .52 * vn(x, y) + .28 * vn(x * 2.1 + 7, y * 2.1) + .20 * vn(x * 4.3, y * 4.3 + 3);
function speck(g, n, w, h, seed, a = 1, warm = 0) { // 星点：少数几颗带十字芒
  for (let i = 0; i < n; i++) { const x = rnd(seed + i) * w, y = rnd(seed + i + 99) * h, m = rnd(seed + i + 199) ** 6, r = .35 + m * .9; g.fillStyle = rgba(mix3([200, 220, 255], warm ? [255, 220, 170] : WH, m), a * (.22 + .75 * m)); g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); }
}

/* ---- 甲：环上的刻度。和 bake/ring.glsl 用同一个镜头，算出每一格落在哪 ---- */
function ringTicks(w, h, pct) {
  const c = canvas(w, h), g = c.g, el = .215, D = 6, F = D * .46, ro = [0, Math.sin(el) * D, Math.cos(el) * D], f = ro.map(v => -v / D), u = [0, -f[2], f[1]];
  const at = (a, r) => { const p = [Math.sin(a) * r, .027, Math.cos(a) * r], v = p.map((q, i) => q - ro[i]), z = v[0] * f[0] + v[1] * f[1] + v[2] * f[2]; return [w / 2 + v[0] / z * F * w, h / 2 - (v[1] * u[1] + v[2] * u[2]) / z * F * w]; };
  const A = 60, N = 60, cut = pct / 100 * N;
  for (let i = 0; i <= N; i++) {
    const a = (i / N * 2 - 1) * A * Math.PI / 180, on = i <= cut, big = i % 6 === 0, r0 = big ? .902 : .912, r1 = .955, p = at(a, r0), q = at(a, r1), k = cut ? i / cut : 0;
    g.strokeStyle = on ? rgba(mix3(G1, G2, k), .55 + .45 * k) : "rgba(169,196,255,.17)"; g.lineWidth = on ? 2 : 1.4; g.lineCap = "butt";
    if (on) { g.shadowColor = rgba(mix3(G1, G2, k), .9); g.shadowBlur = 6 * c.dpr; } else g.shadowBlur = 0;
    g.beginPath(); g.moveTo(...p); g.lineTo(...q); g.stroke();
  }
  c.bead = at((pct / 100 * 2 - 1) * A * Math.PI / 180, .932); return c;
}

/* ---- 甲：弯的玻璃管，左边亮着星云，右边是没点亮的夜空 ---- */
function tube(w, h, { R = 520, r = 15, pad = 24, top = 22, val = .75 }) {
  const cx = w / 2, cy = top + R, half = Math.asin((w / 2 - pad) / R), at = u => { const a = lerp(-half, half, u); return [cx + Math.sin(a) * R, cy - Math.cos(a) * R]; };
  const c = shade(w, h, (x, y) => {
    const dx = x - cx, dy = cy - y, rad = Math.hypot(dx, dy), a = Math.atan2(dx, dy), u = (a + half) / (2 * half); let s = (R - rad) / r, e = 0; // s>0 朝下
    if (u < 0 || u > 1) { const p = at(u < 0 ? 0 : 1); e = Math.hypot(x - p[0], y - p[1]) / r; s = (y - p[1]) / r; }
    const m = Math.max(Math.abs(s), e); if (m > 1.06) return;
    const cov = ss(1.06, .97, m), sr = s * (1 - .30 * s * s), U = u * 9.5 + sr * .5, n = fbm(U, sr * 1.3 + 4), n2 = fbm(U * 1.7 + 11, sr * 2.2), lit = ss(val + .012, val - .012, u), k = clamp(u / val);
    let col = mix3([8, 12, 30], [26, 30, 66], n * .8);
    const neb = mix3(mix3(G1, G2, ss(.15, .95, k + (n2 - .5) * .5)), [244, 150, 220], ss(.62, .82, n2) * .45), glow = (.26 + 1.35 * ss(.34, .74, n)) * (1 - .5 * Math.abs(s)) * (.55 + .45 * k);
    col = mix3(col, col.map((v, i) => v * .8 + neb[i] * glow), lit);
    const q = rnd(Math.floor(x * 1.6) * 7.7 + Math.floor(y * 1.6) * 91.3); if (q > .975) col = mix3(col, WH, (q - .975) * 40 * (.25 + .6 * lit) * (1 - Math.abs(s)));
    // 玻璃：上沿一道窄高光，下沿一道反光，边缘透亮
    const f = Math.pow(m, 5), hi = Math.exp(-(((s + .62) / .10) ** 2)) * (.55 + .3 * Math.sin(u * 9)) * ss(-.004, .05, u) * ss(1.004, .95, u), lo = Math.exp(-(((s - .74) / .16) ** 2)) * .30;
    col = col.map((v, i) => v + f * mix3(G1, G2, u)[i] * .42 + hi * 235 + lo * mix3(G1, G2, u)[i]);
    return [...col.map(v => v * cov), cov * .96];
  }, 3);
  c.at = at; c.under = (u, d) => { const a = lerp(-half, half, u); return [cx + Math.sin(a) * (R - d), cy - Math.cos(a) * (R - d)]; }; return c;
}

/* ---- 乙：切面边。沿外框切成长短不一的小刻面，朝光的亮、背光的暗 ---- */
let fid = 0;
function facets(w, h, { cut = 14, bev = 4, lx = w * .8, ly = -160, seed = 1, power = 1, corners = [1, 1, 1, 1] } = {}) {
  const [a, b, c, d] = corners.map(v => v * cut), P = [[a, 0], [w - b, 0], [w, b], [w, h - c], [w - c, h], [d, h], [0, h - d], [0, a]].filter((p, i, l) => { const q = l[(i + 1) % l.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > .5; });
  const [hx, hy] = P.reduce((m, p) => (Math.hypot(p[0] - lx, p[1] - ly) < Math.hypot(m[0] - lx, m[1] - ly) ? p : m)), n = P.length, inner = P.map((p, i) => { const q = P[(i + n - 1) % n], r = P[(i + 1) % n], u = [p[0] - q[0], p[1] - q[1]], v = [r[0] - p[0], r[1] - p[1]], lu = Math.hypot(...u), lv = Math.hypot(...v), nu = [-u[1] / lu, u[0] / lu], nv = [-v[1] / lv, v[0] / lv], m = [nu[0] + nv[0], nu[1] + nv[1]], k = bev / (1 + nu[0] * nv[0] + nu[1] * nv[1]); return [p[0] + m[0] * k, p[1] + m[1] * k]; });
  let s = "", id = seed * 100;
  for (let i = 0; i < n; i++) {
    const p = P[i], q = P[(i + 1) % n], pi = inner[i], qi = inner[(i + 1) % n], L = Math.hypot(q[0] - p[0], q[1] - p[1]), nx = (q[1] - p[1]) / L, ny = -(q[0] - p[0]) / L; let t = 0, prev = [p, pi];
    while (t < 1) {
      id++; let e = Math.min(1, t + (22 + 64 * rnd(id)) / L); if ((1 - e) * L < 16) e = 1;
      const o = [lerp(p[0], q[0], e), lerp(p[1], q[1], e)], wob = e < 1 ? (rnd(id + .5) - .5) * bev * .6 : 0, z = [lerp(pi[0], qi[0], e) - nx * wob, lerp(pi[1], qi[1], e) - ny * wob];
      const mx = (o[0] + prev[0][0]) / 2, my = (o[1] + prev[0][1]) / 2, dx = lx - mx, dy = ly - my, D = Math.hypot(dx, dy), face = (nx * dx + ny * dy) / D, r = rnd(id + .2);
      const lum = clamp((.10 + .34 * ss(-.35, 1, face)) * (.86 + .28 * r) * power + .5 * Math.exp(-(((mx - hx) ** 2 + (my - hy) ** 2) / 5200)) * power, 0, .62), col = mix3(mix3(G1, G2, clamp(mx / w * .8 + rnd(id + .7) * .4 - .1)), WH, ss(.25, .6, lum) * .8);
      s += `<path d="M${prev[0]}L${o}L${z}L${prev[1]}z" fill="${rgba(col, +(lum * .92).toFixed(3))}"/>`; prev = [o, z]; t = e;
    }
  }
  const poly = l => l.map(([x, y]) => `${x.toFixed(1)}px ${y.toFixed(1)}px`).join(",");
  return { clip: `polygon(${poly(P)})`, svg: `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" style="position:absolute;inset:0;pointer-events:none">${s}</svg>` };
}

/* ---- 丙：行星的边。大圆的一段弧，上面是大气，下面是夜里的地面；光从弧上那颗星来 ---- */
function limb(w, h, { top, R = 2300, cx = w / 2, sun, power = 1, thick = 1, warm = 1, day = 1, fall = null, pane = null, halo = 1 }, dpr = 1.5) {
  const cy = top + R, yAt = x => cy - Math.sqrt(R * R - (x - cx) ** 2), sy = yAt(sun);
  const c = shade(w, h, (x, y) => {
    const d = R - Math.hypot(x - cx, y - cy), al = Math.abs(x - sun), dim = fall ? 1 - .95 * ss(fall[0], fall[1], x) : 1, near = Math.exp(-al / 74) * dim, mid = Math.exp(-al / 300) * dim, H = d < 0 ? -d : 0, D = d > 0 ? d : 0; // d>0 地面
    const far = mix3(G1, G2, ss(120, 560, al)), hot = mix3([255, 214, 150], [255, 160, 70], ss(0, 40, H)), tint = mix3(mix3(far, [250, 238, 220], ss(230, 40, al) * .75), hot, near * warm);
    let v = [0, 0, 0], a = 0, sky, soil = ss(-.55, .55, d * dpr * .8);
    { // 天：贴着地面的一线最亮，往上很快淡掉
      const line = Math.exp(-H / (1.1 * thick)) * (.30 * dim + .52 * mid + .95 * near), haze = Math.exp(-H / (9 * thick)) * (.12 * dim + .36 * mid + .34 * near), glow = Math.exp(-H / (34 * thick)) * (.035 * dim + .15 * mid) * day;
      v = tint.map((t, i) => (t * line + mix3(tint, far, .45)[i] * haze + mix3(far, tint, near)[i] * glow) * power); sky = v;
    } { // 地：光擦过地面，薄薄一层
      const skim = Math.exp(-D / (5 * thick)) * (.10 + .34 * mid + .34 * near) + Math.exp(-D / (30 * thick)) * (.015 + .07 * mid);
      v = tint.map(t => t * skim * power); a = ss(0, 3, D) * .97; const pn = pane ? ss(pane[0] - 70, pane[0] + 40, x) * ss(pane[1] + 60, pane[1] - 40, x) * (.55 * Math.exp(-D / 60) + .45 * Math.exp(-D / 9)) : 0, gd = [5 + 22 * pn, 8 + 30 * pn, 19 + 50 * pn]; v = v.map((q, i) => q + gd[i] * a); a = soil * ss(-1, 3, D + soil); v = mix3(sky, v, soil);
    }
    const r = Math.hypot(x - sun, (y - sy) * 1.25), flare = (Math.exp(-r / 13) * .55 + Math.exp(-r / 34) * .20) * halo; // 星周围的晕
    const fl = mix3(mix3([255, 240, 214], [250, 170, 80], ss(6, 80, r)), G1, 1 - warm);
    v = v.map((q, i) => q + fl[i] * flare * power * (1 - .45 * soil));
    return [...v, a];
  }, dpr);
  c.yAt = yAt; return c;
}
/* 丙：刻在地平线下面的光尺，跟着弧走 */
function limbRuler(w, h, { top, R, cx, x0, x1, pct, off = 9 }) {
  const c = canvas(w, h), g = c.g, cy = top + R, N = Math.round((x1 - x0) / 7);
  for (let i = 0; i <= N; i++) { const x = lerp(x0, x1, i / N), a = Math.asin((x - cx) / R), on = i / N <= pct / 100, k = i / N / (pct / 100), p = r => [cx + Math.sin(a) * r, cy - Math.cos(a) * r]; g.strokeStyle = on ? rgba(mix3(G1, G2, k), .35 + .6 * k) : "rgba(169,196,255,.16)"; g.lineWidth = 1.7; g.beginPath(); g.moveTo(...p(R - off)); g.lineTo(...p(R - off - (i % 10 ? 6 : 9))); g.stroke(); }
  return c;
}

/* ---- 宠物：原来的像素骨架，只加一层打光。side 光从哪边来 ---- */
function pets(cv, { side = 1, rim = G1, pose = ["idle", "idle"], gap = 74, floor = null }) {
  const art = window.__agPrismMascotArt, px = 3, dpr = Math.max(2, devicePixelRatio), W = 200, H = 100, B = 90; cv.width = W * dpr; cv.height = H * dpr; cv.style.cssText = `width:${W}px;height:${H}px`;
  const g = cv.getContext("2d");
  ["cat", "clawd"].forEach((kind, i) => {
    const t = document.createElement("canvas"); t.width = cv.width; t.height = cv.height; const q = t.getContext("2d"); q.scale(dpr, dpr); q.imageSmoothingEnabled = false;
    const dy = floor ? floor[i] : 0; q.save(); q.translate(16 + i * gap, B - 30 + dy); art.drawMainActor(q, kind, pose[i], 0, 0, 0, px); q.restore();
    // 顶光和侧光：只染在像素上，不糊边
    q.globalCompositeOperation = "source-atop"; const x0 = 16 + i * gap, l = q.createLinearGradient(side > 0 ? x0 + 52 : x0 - 4, 0, side > 0 ? x0 + 14 : x0 + 34, 0); l.addColorStop(0, rgba(rim, .55)); l.addColorStop(.25, rgba(rim, .22)); l.addColorStop(1, rgba(rim, 0)); q.fillStyle = l; q.fillRect(0, 0, W, H);
    const b = q.createLinearGradient(0, B - 34 + dy, 0, B + dy); b.addColorStop(0, "rgba(255,255,255,.10)"); b.addColorStop(.4, "rgba(6,8,24,0)"); b.addColorStop(1, "rgba(6,8,24,.42)"); q.fillStyle = b; q.fillRect(0, 0, W, H);
    g.save(); g.scale(dpr, dpr); const cx = x0 + 24, y = B + dy, s = g.createRadialGradient(0, 0, 0, 0, 0, 26); s.addColorStop(0, "rgba(0,0,10,.6)"); s.addColorStop(1, "rgba(0,0,10,0)"); g.translate(cx - side * 5, y); g.scale(1, .14); g.fillStyle = s; g.fillRect(-30, -30, 60, 60); g.restore();
    g.drawImage(t, 0, 0);
  });
}
