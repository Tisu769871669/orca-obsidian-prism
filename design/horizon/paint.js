/* 晨线 · 画法（window.HorizonPaint）
 * 地平线、星光、刻度、星空管、双环额度。每样都是画一次就停：宽度、主题或数据变了才重画，没有循环。
 * 只收参数、返回画布，不认识 Orca，也不读设置。
 */
(() => {
'use strict';
const TAU = Math.PI * 2;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a, b, k) => a + (b - a) * k;
const ss = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const mix = (a, b, k) => [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];
const rnd = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
const rgba = (c, a = 1) => `rgba(${c.map((v) => Math.round(v)).join(',')},${a})`;

/* 两套颜色。冷光是环境和数据，琥珀只给「你的手在这里」，告警是珊瑚红（见 README） */
const DARK = {
  day: 0, g1: [127, 227, 255], g2: [167, 139, 255], amber: [242, 184, 75], hot: [255, 160, 70], cream: [255, 226, 171],
  ground: [5, 8, 19], bg0: [4, 6, 15], bg1: [7, 11, 27], bad: [255, 134, 112], off: 'rgba(169,196,255,.30)',
  // 右栏画面最左一列和最上一行的颜色，用来把两边接成一间屋子
  hubLeft: [[9, 11, 19], [9, 11, 19]],
  hubTop: [[9, 11, 19], [9, 11, 19]],
};
const LIGHT = {
  day: 1, g1: [8, 145, 201], g2: [106, 77, 240], amber: [214, 140, 20], hot: [255, 150, 60], cream: [255, 205, 130],
  ground: [250, 251, 255], bg0: [230, 235, 248], bg1: [236, 240, 251], bad: [200, 52, 30], off: 'rgba(60,80,150,.42)',
  hubLeft: null, hubTop: null,
};

function canvas(w, h, dpr) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * dpr)); c.height = Math.max(1, Math.round(h * dpr));
  c.style.width = w + 'px'; c.style.height = h + 'px'; c.setAttribute('aria-hidden', 'true');
  const g = c.getContext('2d'); g.scale(dpr, dpr); c.dpr = dpr; c.g = g; return c;
}
/* 逐像素：fn(x, y, out) 往 out 里写 r g b（已乘透明度）和 a；带一点抖动，暗处没有色带 */
function shade(w, h, dpr, fn) {
  const c = canvas(w, h, dpr), W = c.width, H = c.height, im = c.g.createImageData(W, H), d = im.data, o = [0, 0, 0, 0];
  let seed = 1;
  for (let y = 0, k = 0; y < H; y++) for (let x = 0; x < W; x++, k += 4) {
    o[0] = o[1] = o[2] = o[3] = 0; fn((x + .5) / dpr, (y + .5) / dpr, o);
    const a = Math.min(1, Math.max(o[3], o[0] / 255, o[1] / 255, o[2] / 255)); if (a <= .002) continue;
    seed = (seed * 16807) % 2147483647; const n = (seed / 2147483647 - .5) * 1.7;
    d[k] = o[0] / a + n; d[k + 1] = o[1] / a + n; d[k + 2] = o[2] / a + n; d[k + 3] = a * 255 + n * .6;
  }
  c.g.putImageData(im, 0, 0); return c;
}

/* ---- 弧：整个外观只有这一条线，别的都从它上面量 ----
 * width 是整层的宽，col 是正文那一栏的左右边；窄窗口里半径跟着变小，弧度看着一样。 */
function arc({ width, left, col, peak }) {
  const cw = col[1] - col[0], cx = left + (width - left) / 2, sag = clamp(cw * .046, 21, 33);
  const reach = Math.max(cx, width - cx), R = Math.max((cw * cw) / (8 * sag), reach * 1.08);
  const y = (x) => peak + R - Math.sqrt(Math.max(0, R * R - (x - cx) ** 2));
  const sun = col[1] - Math.max(44, cw * .165);
  // 过了星往右，光在接缝前自己落下去；窄窗口里这一段很短
  const fall = [Math.min(sun + 50, width - 64), width - 6];
  return { width, left, col, peak, R, cx, sun, y, fall, low: y(col[0]) - peak };
}
const arcPath = (a, bottom) => `M0 ${a.y(0).toFixed(2)}A${a.R.toFixed(1)} ${a.R.toFixed(1)} 0 0 1 ${a.width} ${a.y(a.width).toFixed(2)}V${bottom}H0Z`;

/* 按列画弧附近的一条：每列先算好弧在哪、各种光有多强，往下走只查表，不逐点开方。
 * col(x) 给这一列的系数，px(col, d, out) 给离弧 d（往下为正）处的颜色（已乘透明度）和透明度 */
function band(w, h, dpr, yAt, cosAt, up, col, px) {
  const c = canvas(w, h, dpr), W = c.width, H = c.height, im = c.g.createImageData(W, H), v = im.data, o = [0, 0, 0, 0]; let seed = 1;
  for (let i = 0; i < W; i++) {
    const x = (i + .5) / dpr, k = col(x), y0 = yAt(x), cs = cosAt(x) / dpr;
    for (let j = Math.max(0, Math.floor((y0 - up) * dpr)); j < H; j++) {
      px(k, (j + .5 - y0 * dpr) * cs, o); const a = Math.min(1, Math.max(o[3], o[0] / 255, o[1] / 255, o[2] / 255)); if (a <= .002) continue;
      const q = (j * W + i) * 4; seed = (seed * 16807) % 2147483647; const n = (seed / 2147483647 - .5) * 1.7;
      v[q] = o[0] / a + n; v[q + 1] = o[1] / a + n; v[q + 2] = o[2] / a + n; v[q + 3] = a * 255 + n * .6;
    }
  }
  c.g.putImageData(im, 0, 0); return c;
}
const table = (len, n = 1200, step = .25) => { const t = new Float32Array(n + 1); for (let i = 0; i < n; i++) t[i] = Math.exp(-i * step / len); return t; };
const slot = (d) => (d <= 0 ? 0 : d >= 300 ? 1200 : (d * 4) | 0);

/* 平时的光：天、线、地。一直在，和星亮不亮无关。到了侧栏底下只留四成，不从人家的字里划过去 */
function skyline(a, h, pal, dpr) {
  const W = a.width, day = pal.day, gd = pal.ground, eL = table(1.55), eH = table(13), eG = table(day ? 34 : 50), e1 = table(7), e2 = table(42), edge = dpr * .8;
  const col = (x) => {
    const al = Math.abs(x - a.sun), dim = 1 - .95 * ss(a.fall[0], a.fall[1], x), mid = Math.exp(-al / 300) * dim, side = a.left ? lerp(.4, 1, ss(a.left - 80, a.left + 16, x)) : 1;
    // 白天星旁边先垫一段很淡的紫：琥珀盖在青色上会发绿
    const far = day ? mix([176, 170, 238], mix(pal.g2, pal.g1, ss(330, 760, al)), ss(60, 360, al)) : mix(pal.g1, pal.g2, ss(120, 560, al)), t = day ? far : mix(far, [235, 246, 255], ss(260, 40, al) * .5);
    const L = (.30 * dim + .40 * mid) * (day ? 1.15 : 1) * side, Z = (.12 * dim + .24 * mid) * (day ? .85 : 1) * side, G = (.036 * dim + .085 * mid) * (day ? 1.5 : 1) * side;
    return { t, far, L, Z, G, s1: day ? 0 : (.10 * dim + .22 * mid) * side, s2: day ? 0 : (.015 * dim + .05 * mid) * side, g: side };
  };
  return band(W, h, dpr, a.y, (x) => Math.sqrt(1 - ((x - a.cx) / a.R) ** 2), 235, col, (k, d, o) => {
    const soil = d > 1 ? 1 : d < -1 ? 0 : ss(-.55, .55, d * edge), u = slot(-d), v = slot(d);
    const l = d < 1 ? k.L * eL[u] : 0, z = d < 1 ? k.Z * eH[u] : 0, w = d < 1 ? k.G * eG[u] : 0, s = d > -1 ? k.s1 * e1[v] + k.s2 * e2[v] : 0;
    for (let j = 0; j < 3; j++) { const sky = k.t[j] * l + k.far[j] * (z + w); o[j] = sky + (k.t[j] * s + gd[j] * k.g - sky) * soil; }
    o[3] = day ? Math.max(soil * k.g, Math.min(1, l + z + w)) : soil * k.g;
  });
}
/* 星亮起来时的光：只盖住星附近一段，单独一层，亮灭只改这一层的透明度 */
function sunlight(a, pal, dpr) {
  const w = 900, h = 250, x0 = a.sun - w / 2, y0 = a.y(a.sun) - 130, day = pal.day, eL = table(1.6), eH = table(13), eG = table(48), e1 = table(7), e2 = table(42), f1 = table(13), f2 = table(34), edge = dpr * .8;
  const white = day ? [255, 196, 120] : [250, 238, 220], hots = Array.from({ length: 1201 }, (_, i) => mix(pal.cream, pal.hot, ss(0, 40, i / 4))), fl = Array.from({ length: 1201 }, (_, i) => mix(day ? pal.cream : [255, 240, 214], [250, 170, 80], ss(6, 80, i / 4)));
  const c = band(w, h, dpr, (px) => a.y(px + x0) - y0, (px) => Math.sqrt(1 - ((px + x0 - a.cx) / a.R) ** 2), 130, (px) => {
    const x = px + x0, al = Math.abs(x - a.sun), k = ss(0, 90, px) * ss(w, w - 90, px) * (1 - .95 * ss(a.fall[0], a.fall[1], x));
    return { near: Math.exp(-al / 74) * k, mid: Math.exp(-al / 210) * k, al };
  }, (k, d, o) => {
    const soil = d > 1 ? 1 : d < -1 ? 0 : ss(-.55, .55, d * edge), u = slot(-d), v = slot(d), hot = hots[u], r = slot(Math.sqrt(k.al * k.al + d * d * 1.56));
    const A = (eL[u] * (.34 * k.mid + .92 * k.near) + eH[u] * (.14 * k.mid + .34 * k.near)) * (1 - soil) + (e1[v] * (.10 * k.mid + .34 * k.near) + e2[v] * .05 * k.mid) * soil, B = eG[u] * (.05 * k.mid + .13 * k.near) * (1 - soil), F = (f1[r] * .55 + f2[r] * .20) * (1 - .45 * soil) * (day ? .8 : 1);
    for (let j = 0; j < 3; j++) o[j] = lerp(white[j], hot[j], k.near) * A + hot[j] * B + fl[r][j] * F;
    o[3] = day ? clamp(A + B + F * .9) : 0;
  });
  c.x = x0; c.y = y0; return c;
}
/* 刻在地平线下面的光尺：上下文用了多少。tick 是自动压缩的位置，tone 只在告急时用 */
function ruler(a, pal, { pct = 0, known = true, tick = 0, tone = '' }, dpr) {
  const x0 = a.col[0] + 2, x1 = a.sun - 72, h = Math.ceil(a.low + 30), c = canvas(a.width, h, dpr), g = c.g, cy = a.R + 6, N = Math.round((x1 - x0) / 7);
  const at = (x, r) => { const t = Math.asin((x - a.cx) / a.R); return [a.cx + Math.sin(t) * (a.R - r), cy - Math.cos(t) * (a.R - r)]; };
  for (let i = 0; i <= N; i++) {
    const k = i / N, on = known && k <= pct / 100 && pct > 0, z = k / (pct / 100 || 1), x = lerp(x0, x1, k), big = i % 10 === 0;
    g.strokeStyle = on ? (tone ? rgba(pal.bad, .5 + .5 * z) : rgba(mix(pal.g1, pal.g2, z), .4 + .6 * z)) : pal.off; g.lineWidth = 1.7;
    if (!known && i % 2) continue;
    g.beginPath(); g.moveTo(...at(x, 9)); g.lineTo(...at(x, big ? 18 : 15)); g.stroke();
  }
  if (tick) { const x = lerp(x0, x1, tick / 100); g.strokeStyle = rgba(pal.day ? [60, 70, 110] : [225, 234, 255], .75); g.lineWidth = 1.4; g.beginPath(); g.moveTo(...at(x, 7)); g.lineTo(...at(x, 21)); g.stroke(); }
  c.y = a.peak - 6; return c;
}

/* 整个窗口的底色 */
function room(w, h, hubW, pal) {
  const at = (list, k) => { const f = clamp(k) * (list.length - 1), i = Math.min(list.length - 2, Math.floor(f)); return mix(list[i], list[i + 1], f - i); };
  const seam = w - hubW, bar = 40, end = h - 24;
  return shade(w, h, 1, (x, y, o) => {
    let c = mix(pal.bg0, pal.bg1, ss(-200, 900, x) * ss(1300, 200, y));
    if (pal.hubLeft && hubW && y < end) c = x >= seam ? at(pal.hubTop, (x - seam) / hubW) : mix(c, at(pal.hubLeft, (y - bar) / 1003), .92 * clamp((x - seam + 600) / 600) ** 1.8);
    o[0] = c[0]; o[1] = c[1]; o[2] = c[2]; o[3] = 1;
  });
}

/* ---- 弯的星空玻璃管。一次画两张：整根点亮的和整根没亮的，滑动时只裁点亮那张，不重画 ---- */
const vn = (x, y) => { const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, f = (a, b) => rnd(a * 57.3 + b * 131.7), s = u * u * (3 - 2 * u), t = v * v * (3 - 2 * v); return lerp(lerp(f(i, j), f(i + 1, j), s), lerp(f(i, j + 1), f(i + 1, j + 1), s), t); };
const fbm = (x, y) => .52 * vn(x, y) + .28 * vn(x * 2.1 + 7, y * 2.1) + .20 * vn(x * 4.3, y * 4.3 + 3);
function tube(w, h, dpr, { r = 15, pad = 24, top = 22 } = {}) {
  const R = w * 1.46, cx = w / 2, cy = top + R, half = Math.asin((w / 2 - pad) / R), G1 = DARK.g1, G2 = DARK.g2;
  const at = (u, off = 0) => { const t = lerp(-half, half, u); return [cx + Math.sin(t) * (R + off), cy - Math.cos(t) * (R + off)]; };
  const draw = (lit) => shade(w, h, dpr, (x, y, o) => {
    const dx = x - cx, dy = cy - y, rad = Math.hypot(dx, dy), u = (Math.atan2(dx, dy) + half) / (2 * half); let s = (R - rad) / r, e = 0;
    if (u < 0 || u > 1) { const p = at(u < 0 ? 0 : 1); e = Math.hypot(x - p[0], y - p[1]) / r; s = (y - p[1]) / r; }
    const m = Math.max(Math.abs(s), e); if (m > 1.06) return;
    const cov = ss(1.06, .97, m), sr = s * (1 - .3 * s * s), U = u * 9.5 + sr * .5, n = fbm(U, sr * 1.3 + 4), n2 = fbm(U * 1.7 + 11, sr * 2.2), k = clamp(u);
    let c = mix([8, 12, 30], [26, 30, 66], n * .8);
    if (lit) { const neb = mix(mix(G1, G2, ss(.10, .85, k + (n2 - .5) * .5)), [244, 150, 220], ss(.62, .82, n2) * .45), q = (.26 + 1.35 * ss(.34, .74, n)) * (1 - .5 * Math.abs(s)) * (.62 + .38 * k); c = c.map((v, i) => v * .8 + neb[i] * q); }
    const q = rnd(Math.floor(x * 1.6) * 7.7 + Math.floor(y * 1.6) * 91.3); if (q > .975) c = mix(c, [255, 255, 255], (q - .975) * 40 * (lit ? .85 : .25) * (1 - Math.abs(s)));
    const f = m ** 5, hi = Math.exp(-(((s + .62) / .10) ** 2)) * (.55 + .3 * Math.sin(u * 9)) * ss(-.004, .05, u) * ss(1.004, .95, u) * 235, lo = Math.exp(-(((s - .74) / .16) ** 2)) * .30, tint = mix(G1, G2, k);
    for (let j = 0; j < 3; j++) o[j] = (c[j] + (f * .42 + lo) * tint[j] + hi) * cov; o[3] = cov * .97;
  });
  return { at, lit: draw(true), dark: draw(false), nearest(x) { const t = Math.asin(clamp((x - cx) / R, -1, 1)); return clamp((t + half) / (2 * half)); } };
}

/* ---- 额度的刻度环。rings：[{ pct（空是没读到）, n, bad }]，外圈在前 ---- */
function rings(size, list, pal, dpr) {
  const c = canvas(size, size, dpr), g = c.g, day = pal.day; g.translate(size / 2, size / 2);
  const metal = day ? [[0, '#fff'], [.1, '#b9c4e2'], [.3, '#e6ecfb'], [.42, '#8ccbe4'], [.55, '#cfd8f0'], [.75, '#b5a6f0'], [.9, '#dbe3f7'], [1, '#fff']]
    : [[0, '#c9d8f5'], [.07, '#3b4766'], [.2, '#1a2138'], [.36, '#7fc9e6'], [.42, '#232b46'], [.6, '#141a2e'], [.74, '#8d7fd6'], [.82, '#20263f'], [.95, '#5d6b90'], [1, '#c9d8f5']];
  list.forEach(({ pct, n, bad }, i) => {
    const wd = i ? 13 : 17, r = i ? size * .297 : size * .43, m = g.createConicGradient(-1.9, 0, 0), known = typeof pct === 'number'; metal.forEach(([p, q]) => m.addColorStop(p, q));
    g.shadowBlur = 0; g.lineWidth = wd; g.strokeStyle = day ? '#eef2fd' : '#0d1326'; g.beginPath(); g.arc(0, 0, r, 0, TAU); g.stroke();
    g.lineWidth = 1.6; g.strokeStyle = m; g.globalAlpha = known ? 1 : .5; for (const q of [r - wd / 2, r + wd / 2]) { g.beginPath(); g.arc(0, 0, q, 0, TAU); g.stroke(); } g.globalAlpha = 1;
    for (let k = 0; k < n; k++) {
      const t = k / n * TAU - TAU / 4, on = known && k / n < pct / 100, z = known ? k / n / (pct / 100 || 1) : 0, reach = wd * (k % (n / 10) === 0 ? .30 : .22), col = bad ? pal.bad : mix(pal.g1, pal.g2, z);
      if (!known && k % 2) continue;
      g.lineWidth = on ? 1.8 : 1.2; g.strokeStyle = on ? rgba(col, .6 + .4 * z) : pal.off; g.shadowBlur = on && !day ? 5 * dpr : 0; g.shadowColor = rgba(col, .8);
      g.beginPath(); g.moveTo(Math.cos(t) * (r - reach), Math.sin(t) * (r - reach)); g.lineTo(Math.cos(t) * (r + reach), Math.sin(t) * (r + reach)); g.stroke();
    }
  });
  return c;
}

/* 四芒星：八个刻面，迎光面白、背光面带色 */
const FACETS = {
  cool: ['#ffffff', '#bfe9ff', '#8fb4ff', '#b9a6ff', '#a78bff', '#cfe4ff', '#7fd6ff', '#f4fbff'],
  hot: ['#fffaf0', '#ffdf9c', '#f2b04a', '#d98a2c', '#c9762a', '#f7c469', '#ffd98a', '#fffdf6'],
  rest: ['#a9b6d6', '#7f8db3', '#5b688f', '#4b5680', '#46507a', '#7482a9', '#66749c', '#98a6c9'],
  restDay: ['#ffffff', '#c3cde6', '#97a5cb', '#8593bd', '#7d8bb6', '#b1bedd', '#a3b1d4', '#eef2fb'],
  bad: ['#fff1ec', '#ffc0ae', '#ff8670', '#e2573f', '#c94530', '#ff9d88', '#ffb09c', '#fff6f2'],
};
function star(size, tone = 'cool') {
  const vb = 1.02, tip = [[0, -1], [.8, 0], [0, 1], [-.8, 0]], q = .17, inn = [[q, -q], [q, q], [-q, q], [-q, -q]], c = FACETS[tone]; let s = '';
  tip.forEach((t, i) => { s += `<path d="M0 0L${inn[(i + 3) % 4]}L${t}z" fill="${c[(i * 2 + 7) % 8]}"/><path d="M0 0L${inn[i]}L${t}z" fill="${c[i * 2]}"/>`; });
  return `<svg class="hz-star-art" data-tone="${tone}" width="${size}" height="${size}" viewBox="${-vb} ${-vb} ${vb * 2} ${vb * 2}" aria-hidden="true">${s}</svg>`;
}
window.HorizonPaint = Object.freeze({ DARK, LIGHT, clamp, lerp, mix, rgba, canvas, shade, arc, arcPath, skyline, sunlight, ruler, room, tube, rings, star });
})();
