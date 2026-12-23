// SPDX-License-Identifier: GPL-3.0-or-later
// 蜡笔手感：粗糙的手描线，横竖两个方向刷出来的浅纹交叉成格（像网格布）。形状都烘成白贴图，画的时候染色：
//   ink   连描边在内的整块（先贴，染描边色）
//   body  描边里面那块（再贴，染填充色）
//   weave 浅纹（最后贴，白的、半透明：横竖浅带加纸面透出来的小白点）
// 每个形状烘三张毛边不一样的（VARIANTS），一秒换 BOIL 回，画面不动时线也是活的；只抖边和纹，形状不挪。
// 尺寸都按「手绘原稿的像素」量（一张站满画面的人像高 2500 像素上下：描边粗 14–26、浅带 52 一道、白点落在 5.65 一格的布纹上），
// g 是一个原稿像素在画面上多大：1080p 上人站满画面是 0.43，拍到半身 0.7 上下。
import { rnd } from "./features.js";

export const VARIANTS = 3, BOIL = 8;
export const boilAt = (t, phase = 0) => (((Math.floor(t * BOIL + 1e-6) + phase) % VARIANTS) + VARIANTS) % VARIANTS;

// ---------------------------------------------------------------- 噪声：512×512、四边接得上，按格子大小和种子存着
const N = 512, NM = N - 1;
const tiles = new Map();
function rng(seed) {
  let s = (seed * 2654435761) >>> 0 || 1;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let x = Math.imul(s ^ (s >>> 15), 1 | s); x ^= x + Math.imul(x ^ (x >>> 7), 61 | x); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
}
// 格子 cw × ch（像素）的值噪声，−1..1，中间平滑插
function tile(cw, ch, seed) {
  const key = cw + "|" + ch + "|" + seed;
  if (tiles.has(key)) return tiles.get(key);
  const gw = Math.max(1, Math.round(N / cw)), gh = Math.max(1, Math.round(N / ch)), R = rng(seed + 11), v = new Float32Array(gw * gh);
  for (let i = 0; i < v.length; i++) v[i] = R() * 2 - 1;
  const out = new Float32Array(N * N);
  for (let y = 0; y < N; y++) {
    const fy = (y * gh) / N, iy = Math.floor(fy), b0 = fy - iy, b = b0 * b0 * (3 - 2 * b0), r0 = iy * gw, r1 = ((iy + 1) % gh) * gw;
    for (let x = 0; x < N; x++) {
      const fx = (x * gw) / N, ix = Math.floor(fx), a0 = fx - ix, a = a0 * a0 * (3 - 2 * a0), jx = (ix + 1) % gw;
      const p = v[r0 + ix] + (v[r0 + jx] - v[r0 + ix]) * a, q = v[r1 + ix] + (v[r1 + jx] - v[r1 + ix]) * a;
      out[y * N + x] = p + (q - p) * b;
    }
  }
  tiles.set(key, out);
  return out;
}
const at = (T, x, y) => T[((y | 0) & NM) * N + ((x | 0) & NM)];

// 毛边：一排排横着的短毛刺（纸纹是横的，线不管往哪走都是横着啃），回 −1..1；第 v 张
function combAt(v) {
  const A = tile(6, 1, 100 + v), B = tile(2, 1, 200 + v);
  return (x, y) => 0.72 * at(A, x, y) + 0.4 * at(B, x, y);
}
// 手抖：线一段粗一段细、边慢慢地拱，回 −1..1；三张一样，换张时线不挪
function wobbleAt(seed) {
  const A = tile(74, 74, 300 + (seed % 7)), B = tile(26, 26, 310 + (seed % 5)), ox = (seed * 97) & NM, oy = (seed * 57) & NM;
  return (x, y) => 0.75 * at(A, x + ox, y + oy) + 0.35 * at(B, x + ox, y + oy);
}
// 笔压：哪里线干得露纸（0 实、1 干）
function dryAt(seed) {
  const A = tile(128, 128, 320 + (seed % 7)), ox = (seed * 131) & NM, oy = (seed * 73) & NM;
  return (x, y) => Math.max(0, at(A, x + ox, y + oy) - 0.25) * 1.33;
}

// 网格布那层浅纹在（x, y）有多白（0..1，原稿像素）。横的一道道、竖的淡一半，隔 52 上下；白点落在布纹的格子上，浅带里多。
// amount 整体多浓，dots 白点多少（满屏的底少一点，不然像雪花点）
export function weaveAt(seed = 1, v = 0, amount = 1, dots = 1) {
  const P = 52, bend = tile(128, 32, 401), bend2 = tile(32, 128, 402), along = tile(102.4, 25.6, 403 + (seed % 5)), up = tile(25.6, 102.4, 409 + (seed % 5));
  const grain = tile(3, 1.4, 420 + v), mott = tile(18, 9, 415), ox = Math.floor(rnd(seed, 5) * 512), oy = Math.floor(rnd(seed, 6) * 512);
  const phx = rnd(seed, 7) * P, phy = rnd(seed, 8) * P;
  const band = (d, half) => { const e = Math.abs(d) - half; return e <= -4 ? 1 : e >= 5 ? 0 : 1 - (e + 4) / 9; };   // 中间实、两边毛
  // 一道浅带、一格布纹里的随机数到处一样：换了一道、一格才重算（一个像素一个像素地扫，省掉大半时间）
  let n0 = NaN, hw = 0, hk = 0, m0 = NaN, vw = 0, vk = 0;
  const cols = [];
  return (x, y) => {
    const X = x + ox, Y = y + oy, i = ((Y | 0) & NM) * N + ((X | 0) & NM), g = grain[i];
    const yy = y + phy + 5 * bend[i] + 2.2 * g, n = Math.floor(yy / P), xx = x + phx + 5 * bend2[i] + 1.6 * g, m = Math.floor(xx / P);
    if (n !== n0) { n0 = n; hw = 5 + 4 * rnd(n, seed + 21); hk = 0.75 + 0.5 * rnd(n, seed + 23); }
    if (m !== m0) { m0 = m; vw = 4 + 3 * rnd(m, seed + 22); vk = 0.75 + 0.5 * rnd(m, seed + 24); }
    const h = band(yy - (n + 0.5) * P, hw), w = band(xx - (m + 0.5) * P, vw);
    const H = h * (0.62 + 0.38 * along[i]) * hk, V = w * (0.6 + 0.4 * up[i]) * vk;
    let a = 0.23 * H + 0.12 * V + 0.035 * Math.max(0, mott[i]);
    a *= 0.86 + 0.28 * g;
    // 白点：每 5.65 像素一根布纹的竖线，线上隔几像素露一点纸
    const cx = Math.floor(X / 5.65), c = cols[cx] || (cols[cx] = { drop: 3 * rnd(cx, 31), cy: NaN, q: 0, s: 0, a: 0 }), Yc = Y + c.drop, cy = Math.floor(Yc / 4.4);
    if (cy !== c.cy) { c.cy = cy; c.q = rnd(cx * 3 + 7, cy + 40 + (rnd(cx + 3, cy + 7) < 0.35 ? v * 0.001 : 0)); c.s = 1 + 1.6 * rnd(cx, cy + 90); c.a = 0.55 + 0.4 * rnd(cx + 5, cy); }
    if (c.q < (0.035 + 0.2 * h + 0.07 * w) * dots && X - cx * 5.65 < c.s * 1.25 && Yc - cy * 4.4 < c.s) a = Math.max(a, c.a);
    return Math.max(0, Math.min(1, a * amount));
  };
}

// ---------------------------------------------------------------- 到边的距离
// 欧氏距离变换：mask 里大于 0.5 的算里面。回每个像素到最近的「里面」的距离（inside 开着时反过来：到最近的外面）。
// 先一列列扫出到最近那格隔几行，再一行行求最近的那个（Felzenszwalb 的下包络）；整张都没有「里面」的回一个很大的数
function edt(mask, w, h, inside) {
  const INF = 1e12, n = w * h, f = new Float64Array(n), out = new Float32Array(n), g = new Float64Array(w), v = new Int32Array(w), z = new Float64Array(w + 1);
  for (let i = 0; i < n; i++) f[i] = (mask[i] > 0.5) !== !!inside ? 0 : INF;
  for (let i = w; i < n; i++) if (f[i] > f[i - w] + 1) f[i] = f[i - w] + 1;
  for (let i = n - w - 1; i >= 0; i--) if (f[i] > f[i + w] + 1) f[i] = f[i + w] + 1;
  for (let y = 0; y < h; y++) {
    const o = y * w;
    let k = -1;
    for (let q = 0; q < w; q++) {
      const a = f[o + q];
      if (a >= INF) continue;
      const G = (g[q] = a * a);
      let s = -INF;
      while (k >= 0) { const p = v[k]; s = (G + q * q - (g[p] + p * p)) / (2 * q - 2 * p); if (s > z[k]) break; k--; }
      if (k < 0) s = -INF;
      k++; v[k] = q; z[k] = s; z[k + 1] = INF;
    }
    if (k < 0) { out.fill(1e6, o, o + w); continue; }
    k = 0;
    for (let q = 0; q < w; q++) { while (z[k + 1] < q) k++; const p = v[k]; out[o + q] = Math.sqrt((q - p) * (q - p) + g[p]); }
  }
  return out;
}
export { edt };
// 有正负的距离：里面为正
function signed(mask, w, h) {
  const o = edt(mask, w, h, false), i = edt(mask, w, h, true), d = new Float32Array(w * h);
  for (let k = 0; k < d.length; k++) d[k] = mask[k] > 0.5 ? i[k] - 0.5 : 0.5 - o[k];
  return d;
}

const newCanvas = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };
function maskOf(w, h, paint) {
  const c = newCanvas(w, h), q = c.getContext("2d", { willReadFrequently: true });
  q.fillStyle = q.strokeStyle = "#fff"; q.lineJoin = "round"; q.lineCap = "round";
  paint(q);
  const p = q.getImageData(0, 0, w, h).data, m = new Uint8Array(w * h);
  for (let i = 0; i < m.length; i++) m[i] = p[i * 4 + 3] > 127 ? 1 : 0;
  return m;
}
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const byte = (x) => Math.round(Math.fround(x) * 255);

// bakeMasks 出来的贴图多大（像素），pad 是比形状每边多出几个画面像素
const maskSize = ({ w, h, q = 1.5, g = 0.6, ink = 8, rough = 1 }) => {
  const pad = Math.ceil(ink * 0.8 + 4 * g * rough + 3);
  return { pad, W: Math.max(4, Math.ceil((w + pad * 2) * q)), H: Math.max(4, Math.ceil((h + pad * 2) * q)) };
};
// 一个形状的三张手感不一样的白图。
//   w、h：形状在画面上多大（像素）；q：画面一个像素烘成几个（小东西 2、大片 1）；g：原稿像素在画面上多大（见开头）
//   ink：描边多粗（画面像素，压在形状的边上，一半在外）；0 没有描边
//   paint(c, s)：在画布 c 上把形状涂满（框 0..w·s × 0..h·s）
//   fills：[{ name, paint }]：形状里面别的颜色的块（条纹、心），边也是毛的，不出描边
//   seed；rough：毛边多毛；weave：浅纹多浓，0 不要；wobble：线粗细差多少
//   bytes：烘成字节（0..255，直接能传成贴图），不写是 0..1 的数
// 回 { v: [{ ink, body, weave, <fills 的名字> }]（每张一个数组，一格一个透明度），pad（贴图比形状每边多出几个画面像素）, gw, gh }
export function bakeMasks(o) {
  const J = planMasks(o);
  return { v: drawMasks(J), W: J.W, H: J.H, pad: J.pad, gw: J.gw, gh: J.gh };
}
// 前一半：定多大、把形状画成黑白图（要画布，只能在主线程）。names 是烘出来的每张有哪几层
function planMasks({ w, h, q = 1.5, g = 0.6, ink = 8, paint, fills = [], seed = 1, rough = 1, weave = 1, wobble = 1, variants = VARIANTS, bytes = false }) {
  const { pad, W, H } = maskSize({ w, h, q, g, ink, rough });
  const place = (p) => (c) => { c.translate(pad * q, pad * q); p(c, q); };
  return { W, H, pad, gw: W / q / w, gh: H / q / h, q, g, ink, seed, rough, weave, wobble, variants, bytes, fills: fills.map((f) => f.name),
    names: [...(ink > 0 ? ["ink"] : []), "body", ...(weave > 0 ? ["weave"] : []), ...fills.map((f) => f.name)], shape: maskOf(W, H, place(paint)), inner: fills.map((f) => maskOf(W, H, place(f.paint))) };
}
// 后一半：毛边、布纹一格格算。只吃数、吐数，哪个线程算都一样
function drawMasks({ W, H, q, g, ink, seed, rough, weave, wobble, variants, bytes, fills, shape, inner }) {
  const u = 1 / (q * g);   // 一个贴图像素合几个原稿像素
  const D = signed(shape, W, H), F = inner.map((m) => signed(m, W, H));
  const wob = wobbleAt(seed), wob2 = wobbleAt(seed + 3), dry = dryAt(seed), ox = (seed * 37) & NM, oy = (seed * 61) & NM;
  const amp = 1.5 * g * rough * q, half = (ink * q) / 2, out = [], T = bytes ? Uint8Array : Float32Array, as = bytes ? byte : (x) => x;
  for (let v = 0; v < variants; v++) {
    const comb = combAt(v), wv = weave > 0 ? weaveAt(seed, v, weave) : null;
    const A = ink > 0 ? new T(W * H) : null, B = new T(W * H), S = wv ? new T(W * H) : null, X = F.map(() => new T(W * H));
    for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) {
      const d = D[i];
      if (d < -half * 1.6 - 5 * amp - 2) continue;
      const sx = x * u, sy = y * u, deep = d > half * 1.8 + 6 * amp + 2;
      let b = 1;
      if (!deep) {
        const e = comb(sx + ox, sy + oy) * amp, k = 1 + 1.7 * dry(sx, sy);
        if (A) A[i] = as(clamp01(d + half * (1 + 0.3 * wobble * wob(sx, sy)) + e * k + 0.5));
        b = clamp01(d - half * (1 + 0.34 * wobble * wob2(sx, sy)) + comb(sx + oy + 91, sy + ox + 33) * amp * (A ? k : 1) + 0.5);
      } else if (A) A[i] = as(1);
      B[i] = as(b);
      if (b > 0) {
        for (let j = 0; j < F.length; j++) { const e = F[j][i]; X[j][i] = as(e > 6 * amp ? b : b * clamp01(e + comb(sx + 19 * j + 7, sy + 5) * amp * 0.9 + 0.5)); }
        if (S) S[i] = as(b * wv(sx, sy));
      }
    }
    const L = { ink: A, body: B, weave: S };
    fills.forEach((name, j) => { L[name] = X[j]; });
    out.push(L);
  }
  return out;
}
// 一块字（或者别的「描边全在外面」的形状）：字面、往外描 edge 的剪影、再往外描 outer 的剪影、浅纹，三张。w、h 是画布多大，
// paint(c) 在上面涂；edge、outer 是往外多少像素（outer 是从字面算起的总共多少，0 不要）
export function bakeGlyph({ w, h, paint, edge = 0, outer = 0, g = 0.6, seed = 1, rough = 1, weave = 1 }) {
  const D = signed(maskOf(w, h, paint), w, h), u = 1 / g, wob = wobbleAt(seed), wob2 = wobbleAt(seed + 3), dry = dryAt(seed), ox = (seed * 37) & NM, oy = (seed * 61) & NM, amp = 1.6 * g * rough, out = [];
  for (let v = 0; v < VARIANTS; v++) {
    const comb = combAt(v), wv = weave > 0 ? weaveAt(seed, v, weave) : null, n = w * h;
    const F = new Float32Array(n), E = edge > 0 ? new Float32Array(n) : null, O = outer > 0 ? new Float32Array(n) : null, S = wv ? new Float32Array(n) : null;
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
      const d = D[i];
      if (d < -Math.max(edge, outer) * 1.4 - 6 * amp - 2) continue;
      const sx = x * u, sy = y * u, k = 1 + 1.5 * dry(sx, sy);
      F[i] = clamp01(d + 0.9 * g * rough * wob2(sx, sy) + comb(sx + oy + 91, sy + ox + 33) * amp + 0.5);
      if (E) E[i] = clamp01(d + edge * (1 + 0.16 * wob(sx, sy)) + comb(sx + ox, sy + oy) * amp * k + 0.5);
      if (O) O[i] = clamp01(d + outer * (1 + 0.1 * wob(sx + 50, sy)) + comb(sx + oy, sy + ox) * amp * k + 0.5);
      if (S && F[i] > 0) S[i] = F[i] * wv(sx, sy);
    }
    out.push({ fill: F, sil: E, out: O, weave: S });
  }
  return out;
}
// 整屏的浅纹：白的，w × h（画面像素），三张。设置一样的几块共用同一份
const SHEETS = {};
export function weaveSheets(r, w, h, { g = 0.8, seed = 1, amount = 1, dots = 0.45 } = {}) {
  const out = [];
  for (let v = 0; v < VARIANTS; v++) out.push(r.shared(SHEETS, [w, h, g, seed, amount, dots, v].join("|"), () => {
    const t = r.mask(null, w, h);
    bake(r, [["sheet", { w, h, g, seed, amount, dots, v }]], ([a]) => { if (!t.gone) r.mask(a, w, h, false, t); });
    return t;
  }));
  return out;
}
function drawSheet({ w, h, g, seed, amount, dots, v }) {
  const u = 1 / g, wv = weaveAt(seed, v, amount, dots), a = new Uint8Array(w * h);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) a[i] = byte(wv(x * u, y * u));
  return a;
}

// ---------------------------------------------------------------- 拖滑块时接着用烘好的
// 编辑器里改一项，那一样整个重建（Scene.rebuild 先建新的、再拆旧的，旧的放在 ctx.from）。改的都是类上 LIGHT 列的（位置、时刻、
// 颜色这类不进贴图的），就把旧的手上那几样（names）接过来，不重烘。接过来的旧的不许再删（dispose 里看 lent）
const ANY = ["from", "to", "opacity", "depth", "track"];
export function inherit(me, ctx, names) {
  const was = ctx.from, light = me.constructor.LIGHT;
  if (!was || was.lent || was.constructor !== me.constructor) return false;
  for (const k of new Set([...Object.keys(was.c), ...Object.keys(me.c)])) if (!ANY.includes(k) && !light.includes(k) && JSON.stringify(was.c[k]) !== JSON.stringify(me.c[k])) return false;
  for (const n of names) me[n] = was[n];
  return (was.lent = true);
}

// ---------------------------------------------------------------- 后台线程
// 毛边、布纹一格格算很费时（一段几十样，一个线程要算一分钟），可它只吃几个数和一张黑白图、吐一堆字节，跟画面没关系，分给几个后台
// 线程（bake.js）一起烘。r.later 开着时建的就这样烘：建的人立刻往下走，烘好以前那一件画出来什么都没有，烘好了自己补上；要等齐的
// （出片、出静帧）等 r.baked()。没开 later 的当场烘完。线程起不来的，活留在主线程照样干完，画出来一样
export const KINDS = { masks: drawMasks, strip: drawStripMasks, sheet: drawSheet };
let crew = null;           // [{ w, on（手上那件）}]
const queue = [];
function hire() {
  if (crew) return;
  crew = [];
  for (let i = Math.max(1, Math.min(12, (navigator.hardwareConcurrency || 4) - 2)); i > 0; i--) {
    try {
      const c = { w: new Worker(new URL("./bake.js", import.meta.url), { type: "module" }), on: null };
      c.w.onmessage = (e) => { const q = c.on; c.on = null; pump(); q.ok(e.data); };
      c.w.onerror = () => { crew = crew.filter((x) => x !== c); c.w.terminate(); if (c.on) queue.unshift(c.on); c.on = null; pump(); };
      crew.push(c);
    } catch (e) { break; }
  }
}
function pump() {
  for (const c of crew) if (!c.on && queue.length) { c.on = queue.shift(); c.w.postMessage([c.on.kind, c.on.job]); }
  if (!crew.length) for (const q of queue.splice(0)) q.ok(KINDS[q.kind](q.job));
}
// jobs：[[哪种, 设置], …]，全烘好了拿着结果调一次 done
function bake(r, jobs, done) {
  if (!r.later) return done(jobs.map(([kind, job]) => KINDS[kind](job)));
  hire();
  const all = Promise.all(jobs.map(([kind, job]) => new Promise((ok) => queue.push({ kind, job, ok })))).then(done)
    .catch((e) => { r.bakeError = String(e.message || e); }).finally(() => r.bakes.delete(all));
  r.bakes.add(all);
  pump();
}

// 单独一件（炮筒、星、烟、大字）：每层一张贴图
export class CrayonShape {
  constructor(r, opts) {
    this.r = r;
    const J = planMasks({ ...opts, bytes: true });
    this.gw = J.gw; this.gh = J.gh; this.names = J.names;
    this.v = Array.from({ length: J.variants }, () => ({}));
    bake(r, [["masks", J]], ([v]) => { if (!this.gone) this.v = v.map((L) => Object.fromEntries(J.names.map((k) => [k, r.mask(L[k], J.W, J.H, true)]))); });
  }
  // 贴一层：w、h 是形状多大（不算贴图多出的边）
  layer(name, v, x, y, w, h, rot, col, a = 1) {
    const T = this.v[v % this.v.length][name];
    if (T) this.r.quad(T, "alpha", x, y, w * this.gw, h * this.gh, rot, [col[0] * a, col[1] * a, col[2] * a, a], 0);
  }
  // 整件：描边、填色、里面的块（cols 里写了颜色的才画）、浅纹
  draw(v, x, y, w, h, rot, body, ink, cols = null, a = 1) {
    if (ink) this.layer("ink", v, x, y, w, h, rot, ink, a);
    this.layer("body", v, x, y, w, h, rot, body, a);
    if (cols) for (const [k, c] of Object.entries(cols)) this.layer(k, v, x, y, w, h, rot, c, a);
    this.layer("weave", v, x, y, w, h, rot, [1, 1, 1], a);
  }
  dispose() {
    if (this.kept && --this.kept.n > 0) return;
    if (this.kept) this.r.shapes.delete(this.kept.key);
    this.gone = true;
    for (const L of this.v) for (const t of Object.values(L)) this.r.deleteTexture(t);
  }
  // 好几块用同一个形状的（同一颗尖角框、同一种放射条）：key 写全它长什么样，一样的只烘一份，用一回记一回，最后一块丢掉它才真删
  static of(r, key, make) {
    const all = (r.shapes = r.shapes || new Map());
    if (!all.has(key)) all.set(key, Object.assign(make(), { kept: { key, n: 0 } }));
    const it = all.get(key);
    it.kept.n++;
    return it;
  }
}

// 一条带子的料：长、宽 w（画面像素），两条长边是毛的、带描边；画的时候沿着弯弯的一串点一段段贴
function drawStripMasks({ W, H, w, ink, g, seed, edge, weave, q }) {
  const u = 1 / (q * g), amp = 1.4 * g * q, half = (ink * q) / 2, mid = H / 2, hw = (w * q) / 2, wob = wobbleAt(seed), v = [];
  for (let k = 0; k < VARIANTS; k++) {
    const comb = combAt(k), wv = weaveAt(seed, k, weave), A = new Uint8Array(W * H), B = new Uint8Array(W * H), E = new Uint8Array(W * H), S = new Uint8Array(W * H);
    for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) {
      const sx = x * u, sy = y * u, d = hw - Math.abs(y + 0.5 - mid), e = comb(sx + 13, sy + (y > mid ? 40 : 0)) * amp;
      A[i] = byte(clamp01(d + half * (1 + 0.3 * wob(sx, sy)) + e + 0.5));
      const b = clamp01(d - half * (1 + 0.3 * wob(sx + 60, sy)) + comb(sx + 71, sy + 9) * amp + 0.5);
      B[i] = byte(b); S[i] = byte(b * wv(sx, sy));
      E[i] = byte(b * clamp01(2 * hw * edge + half - (y + 0.5 - (mid - hw)) + comb(sx + 7, sy + 3) * amp + 0.5));   // 靠一边的浅边
    }
    v.push({ ink: A, body: B, edge: E, weave: S });
  }
  return v;
}

// 一大堆小件拼在一张贴图上（彩纸、彩带）：一帧上千片一回画完。add 登记一件回编号，build 才烘、才拼，之后才能画。
// size 是 1080p 上够用的边长：装不下（4K 是四倍的面积）就把贴图放大，最大到 ATLAS_MAX 和显卡收得下的那个；再装不下就每件少烘
// 一点像素（贴图倍数一档档往下降），一件都不丢
const ATLAS_MAX = 8192, ATLAS_STEPS = [1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 6, 8];
export class CrayonAtlas {
  constructor(r, size = 2048) { this.r = r; this.size = size; this.todo = []; this.items = []; this.tex = null; }
  add(opts) { return this.todo.push(opts) - 1; }
  addStrip(opts) { return this.todo.push({ ...opts, strip: true }) - 1; }
  // 往下排一块 W × H：回它的左上角，放不下回 null
  room(p, W, H, size) {
    if (p.X + W + 2 > size) { p.X = 2; p.Y += p.row + 4; p.row = 0; }
    if (p.X + W + 2 > size || p.Y + H + 2 > size) return null;
    const at = [p.X, p.Y];
    p.X += W + 4; p.row = Math.max(p.row, H);
    return at;
  }
  // 边长 size、贴图倍数打 k 折时装不装得下。只算大小，不烘
  fits(size, k) {
    const p = { X: 2, Y: 2, row: 0 };
    return this.todo.every((o) => {
      const { W, H } = o.strip ? this.stripSize(o, k, size) : maskSize({ ...o, q: (o.q ?? 1.5) * k });
      const n = VARIANTS * (o.strip ? 4 : 1 + ((o.ink ?? 8) > 0) + ((o.weave ?? 1) > 0) + (o.fills || []).length);
      for (let i = 0; i < n; i++) if (!this.room(p, W, H, size)) return false;
      return true;
    });
  }
  build() {
    const max = Math.min(ATLAS_MAX, this.r.maxTexture || ATLAS_MAX), sizes = ATLAS_STEPS.map((z) => Math.round(this.size * z)).filter((z) => z < max);
    let k = 1, size = sizes.concat(max).find((z) => this.fits(z, 1));
    if (!size) for (size = max; !this.fits(size, k);) if ((k *= 0.9) < 0.05) throw new Error("crayon atlas is full");
    this.size = size; this.at = { X: 2, Y: 2, row: 0 };
    // 先排好每件每层在哪，再烘，烘齐了一起拼上去
    const spots = [], jobs = this.todo.map((o) => (o.strip ? ["strip", this.planStrip(o, k)] : ["masks", planMasks({ ...o, q: (o.q ?? 1.5) * k, bytes: true })]));
    this.items = jobs.map(([kind, J], n) => {
      const v = Array.from({ length: J.variants }, (_, i) => Object.fromEntries(J.names.map((name) => { const at = this.put(J.W, J.H); spots.push([n, i, name, at]); return [name, [at[0] / size, at[1] / size, (at[0] + J.W) / size, (at[1] + J.H) / size]]; })));
      return kind === "strip" ? { strip: true, v, len: J.W / J.q, h: J.H / J.q, w: J.w } : { gw: J.gw, gh: J.gh, v };
    });
    this.todo = null;
    bake(this.r, jobs, (out) => {
      if (this.gone) return;
      const px = new Uint8Array(size * size);
      for (const [n, i, name, [X, Y]] of spots) { const a = out[n][i][name], { W, H } = jobs[n][1]; for (let y = 0; y < H; y++) px.set(a.subarray(y * W, (y + 1) * W), (Y + y) * size + X); }
      this.tex = this.r.mask(px, size, size, true);
    });
  }
  put(W, H) {
    const at = this.room(this.at, W, H, this.size);
    if (!at) throw new Error("crayon atlas is full");
    return at;
  }
  stripSize({ len, w, ink, g, q = 1.5 }, k, size) {
    const pad = Math.ceil(ink + 3 * g + 2);
    return { pad, W: Math.min(size - 8, Math.ceil(len * q * k)), H: Math.ceil((w + pad * 2) * q * k) };
  }
  planStrip(o, k) {
    const { w, ink, g, seed = 1, edge = 0.24, weave = 1 } = o;
    return { w, ink, g, seed, edge, weave, q: (o.q ?? 1.5) * k, ...this.stripSize(o, k, this.size), variants: VARIANTS, names: ["ink", "body", "edge", "weave"] };
  }
  layer(id, name, v, x, y, w, h, rot, col, a = 1) {
    const I = this.items[id], uv = I.v[v][name];
    if (uv && this.tex) this.r.quad(this.tex, "alpha", x, y, w * I.gw, h * I.gh, rot, [col[0] * a, col[1] * a, col[2] * a, a], 0, uv);
  }
  draw(id, v, x, y, w, h, rot, body, ink, weave = true) {
    if (ink) this.layer(id, "ink", v, x, y, w, h, rot, ink);
    this.layer(id, "body", v, x, y, w, h, rot, body);
    if (weave) this.layer(id, "weave", v, x, y, w, h, rot, [1, 1, 1]);
  }
  // 沿一串点贴带子：pts 每个 { x, y, w（这里多宽，画面像素）, back（翻到背面）}，从尾到头画，一小截一小截先描边再填色，
  // 自己跟自己绕圈交叉的地方后画的那截压在上面、描边断开前面的。cols：[正面, 背面, 浅边]
  drawStrip(id, v, pts, cols, ink) {
    const I = this.items[id], n = pts.length, L = I.v[v], r = this.r;
    if (n < 2 || !this.tex) return;
    const nx = new Float32Array(n), ny = new Float32Array(n), s = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)], dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1;
      nx[i] = -dy / d; ny[i] = dx / d;
      if (i) s[i] = s[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    }
    const seg = (i, name, col) => {
      const uv = L[name], a = pts[i], b = pts[i + 1], ka = (a.w / I.w) * I.h * 0.5, kb = (b.w / I.w) * I.h * 0.5, ds = Math.min(I.len * 0.5, s[i + 1] - s[i]);
      const u0 = (s[i] % (I.len - ds)) / I.len, du = ds / I.len, W = uv[2] - uv[0], U = [uv[0] + u0 * W, uv[1], uv[0] + (u0 + du) * W, uv[3]];
      r.quadPts(this.tex, "alpha", [[a.x + nx[i] * ka, a.y + ny[i] * ka], [b.x + nx[i + 1] * kb, b.y + ny[i + 1] * kb], [b.x - nx[i + 1] * kb, b.y - ny[i + 1] * kb], [a.x - nx[i] * ka, a.y - ny[i] * ka]],
        [col[0], col[1], col[2], 1], 0, U);
    };
    const CH = 4;
    for (let i0 = 0; i0 < n - 1; i0 += CH) {
      const i1 = Math.min(n - 1, i0 + CH);
      for (let i = i0; i < i1; i++) seg(i, "ink", ink);
      for (let i = Math.max(0, i0 - 1); i < i1; i++) seg(i, "body", pts[i].back ? cols[1] : cols[0]);
      for (let i = Math.max(0, i0 - 1); i < i1; i++) if (!pts[i].back) seg(i, "edge", cols[2]);
      for (let i = i0; i < i1; i++) seg(i, "weave", [1, 1, 1]);
    }
  }
  dispose() { this.gone = true; if (this.tex) this.r.deleteTexture(this.tex); }
}

// 线底下该是什么颜色：从线外面往里一圈圈传（最多 n 圈），回每个像素该照哪个像素的颜色、透明度（−1 是照自己）
function fillUnder(p, W, H, any, line, n) {
  const from = new Int32Array(W * H).fill(-1);
  let ring = [];
  for (let i = 0; i < from.length; i++) if (any[i] < 2 || line[i] > 0.03) from[i] = -2;   // 线和它毛掉的边：还不知道
  for (let i = 0; i < from.length; i++) if (from[i] === -2) ring.push(i);
  for (let k = 0; k < n && ring.length; k++) {
    const got = [], rest = [];
    for (const i of ring) {
      const x = i % W;
      let j = -1;
      for (const [d, ok] of [[-1, x > 0], [1, x < W - 1], [-W, i >= W], [W, i < from.length - W]]) if (ok && from[i + d] !== -2) { j = from[i + d] === -1 ? i + d : from[i + d]; if (k % 2 === 0) break; }
      if (j >= 0) got.push(i, j); else rest.push(i);
    }
    for (let q = 0; q < got.length; q += 2) from[got[q]] = got[q + 1];
    ring = rest;
  }
  for (const i of ring) from[i] = -1;
  return from;
}
// 平涂里的细花（网点、颗粒）抹平：每个像素取周围一圈里颜色跟它差不多、又不在线上的平均，色块的边不动
function smoothFill(p, W, H, line, eyes, R) {
  const src = new Uint8ClampedArray(p), K = 36, ox = new Int32Array(K), oy = new Int32Array(K);
  for (let i = 0; i < K; i++) { const r = R * Math.sqrt((i + 0.5) / K), a = i * 2.39996; ox[i] = Math.round(Math.cos(a) * r); oy[i] = Math.round(Math.sin(a) * r); }
  for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) {
    const o = i * 4;
    if (src[o + 3] < 250 || line[i] > 0.02 || eyes[i] >= 1) continue;
    const r = src[o], g = src[o + 1], b = src[o + 2];
    let n = 1, sr = r, sg = g, sb = b;
    for (let k = 0; k < K; k++) {
      const X = x + ox[k], Y = y + oy[k];
      if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
      const j = Y * W + X, q = j * 4;
      if (line[j] > 0.02 || src[q + 3] < 250) continue;
      const dr = src[q] - r, dg = src[q + 1] - g, db = src[q + 2] - b;
      if (dr * dr + dg * dg + db * db > 1500) continue;
      n++; sr += src[q]; sg += src[q + 1]; sb += src[q + 2];
    }
    p[o] = sr / n; p[o + 1] = sg / n; p[o + 2] = sb / n;
  }
}

// ---------------------------------------------------------------- 把一张干净粗线、平涂的图转成蜡笔画的样子（人物、场景的占位图）
// 粗的深色线改成描边色、一段粗一段细、边上长出毛刺；细线只带一点毛；颜色块盖上网格布的浅纹；眼睛（蓝的那一片和周围）照原样。
//   size：一个站满的人在原稿上多高（像素），图先放大到这么高再画，跟真的手绘稿一样密；半身的图自己写 scale（放大几倍）
//   grow：粗线每边再长出多少（负的是收细）；weave：浅纹多浓；rough：毛边多毛；ink：描边改成什么颜色（不写就不改色）
//   flat：平涂里的印刷网点、细颗粒抹平（多大一圈里颜色差不多的取平均，像素；0 不抹）
//   tones：对色，[["#图上的颜色", "#换成的颜色"], …]：离哪几样近就跟着往哪边挪（几样之间按远近混，渐变还是渐变），线、眼白不动
//   eyes：别的图上算好的眼睛范围（换脸的图照原来那张的，闭眼那张没有蓝的认不出来）；skip：[[x, y, 半径]] 自己圈不动的地方（占图宽、高、高的几成）
// 回 { canvas, scale, eyes }
export function crayonize(img, { size = 2500, scale = 0, grow = -1.6, weave = 1, rough = 1, ink = null, seed = 1, eyes = null, skip = [], flat = 15, tones = [], toneWidth = 26 } = {}) {
  const k = Math.min(3, scale > 0 ? scale : size / img.height), W = Math.round(img.width * k), H = Math.round(img.height * k), n = W * H;
  const cv = newCanvas(W, H), q = cv.getContext("2d", { willReadFrequently: true });
  q.imageSmoothingQuality = "high"; q.drawImage(img, 0, 0, W, H);
  const im = q.getImageData(0, 0, W, H), p = im.data, line = new Float32Array(n), blue = new Float32Array(n);
  const ramp = (x, a, b) => { const u = clamp01((x - a) / (b - a)); return u * u * (3 - 2 * u); };
  let nb = 0;
  for (let i = 0; i < n; i++) {
    const o = i * 4, r = p[o] / 255, g = p[o + 1] / 255, b = p[o + 2] / 255, a = p[o + 3] / 255;
    line[i] = a * ramp(Math.max(r, g), 0.5, 0.36) * (b > r + 0.05 ? 0 : 1);
    if (a > 0.5 && b > r + 0.13 && b > 0.26) { blue[i] = 1; nb++; }
  }
  if (!eyes) {
    eyes = new Float32Array(n);
    if (nb > 40) { const d = edt(blue, W, H, false); for (let i = 0; i < n; i++) eyes[i] = 1 - clamp01((d[i] - 40) / 8); }
    for (const [x, y, rr] of skip) for (let i = 0; i < n; i++) { const e = 1 - clamp01((Math.hypot((i % W) - x * W, Math.floor(i / W) - y * H) - rr * H) / 8); if (e > eyes[i]) eyes[i] = e; }
  }
  if (flat > 0) smoothFill(p, W, H, line, eyes, flat);
  if (tones.length) {
    const hx = (h) => { const v = parseInt(h.slice(1), 16); return [(v >> 16) & 255, (v >> 8) & 255, v & 255]; };
    const T = tones.map(([a, b]) => { const A = hx(a), B = hx(b); return [...A, B[0] - A[0], B[1] - A[1], B[2] - A[2]]; }), s2 = 2 * toneWidth * toneWidth;
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      if (p[o + 3] === 0 || line[i] > 0.98 || (eyes[i] > 0 && Math.min(p[o], p[o + 1], p[o + 2]) > 243)) continue;   // 眼白不动，眼睛周围的肤色跟脸一起换
      const r = p[o], g = p[o + 1], b = p[o + 2];
      let w = 0, dr = 0, dg = 0, db = 0;
      for (const t of T) { const e = Math.exp(-((r - t[0]) ** 2 + (g - t[1]) ** 2 + (b - t[2]) ** 2) / s2); w += e; dr += e * t[3]; dg += e * t[4]; db += e * t[5]; }
      const k = (1 - line[i]) / Math.max(w, 0.35);
      p[o] = r + dr * k; p[o + 1] = g + dg * k; p[o + 2] = b + db * k;
    }
  }
  // 粗线：往里收 3 像素还剩下的才算，再从那儿长回来
  const inD = edt(line, W, H, true), core = new Float32Array(n);
  for (let i = 0; i < n; i++) core[i] = line[i] > 0.5 && inD[i] > 3.4 ? 1 : 0;
  const thick = edt(core, W, H, false), any = edt(line, W, H, false);
  const src = new Uint8ClampedArray(p), comb = combAt(seed % VARIANTS), wob = wobbleAt(seed), dry = dryAt(seed), wv = weaveAt(seed, 0, weave), C = ink ? [ink[0] * 255, ink[1] * 255, ink[2] * 255] : null;
  const under = fillUnder(p, W, H, any, line, 8);   // 线收细、啃掉的地方露出来的颜色
  for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) {
    const o = i * 4, keep = eyes[i], a = p[o + 3] / 255;
    if (keep >= 1 || (a <= 0 && thick[i] > 24)) continue;
    let K = 0;
    if (thick[i] < 20) { const e = comb(x, y) * 2.5 * rough * (1 + 2 * dry(x, y)); K = clamp01(3.4 + grow + 2 * wob(x, y) + e - thick[i] + 0.5); }
    if (thick[i] > 5.5 && any[i] < 4) K = Math.max(K, line[i] * clamp01(1.1 - 0.8 * Math.max(0, comb(x + 31, y + 17)) * rough));   // 细线（眉、嘴、发丝）
    const U = under[i], a1 = U >= 0 ? p[U * 4 + 3] / 255 : a, w = a1 > 0 ? wv(x, y) * (1 - K) : 0;
    for (let c = 0; c < 3; c++) {
      const s0 = p[o + c], s = U >= 0 ? src[U * 4 + c] : s0;
      let v = s + (255 - s) * w;
      if (K > 0) v += ((C ? C[c] : line[i] > 0.5 ? s0 : s) - v) * K;
      p[o + c] = Math.round(s0 * (a > 0 ? keep : 0) + v * (1 - (a > 0 ? keep : 0)));
    }
    p[o + 3] = Math.round(255 * Math.max(a * keep + a1 * (1 - keep), K * (1 - keep)));
  }
  q.putImageData(im, 0, 0);
  return { canvas: cv, scale: k, eyes };
}

// 眼睛在哪（人物抖线时那块不动）：图缩小了找最大的两片蓝，回 [[中心 x, 中心 y, 半宽, 半高], …]，都占图宽、图高的几成；没有蓝眼睛回 []
const EYES = new WeakMap();      // 一张图只找一回
export function eyeSpots(img) {
  if (!EYES.has(img)) EYES.set(img, findEyes(img));
  return EYES.get(img);
}
function findEyes(img) {
  const h = 512, w = Math.max(8, Math.round((img.width / img.height) * h)), cv = newCanvas(w, h), q = cv.getContext("2d", { willReadFrequently: true });
  q.drawImage(img, 0, 0, w, h);
  const p = q.getImageData(0, 0, w, h).data, on = new Uint8Array(w * h), out = [];
  for (let i = 0; i < on.length; i++) { const r = p[i * 4], g = p[i * 4 + 1], b = p[i * 4 + 2]; on[i] = p[i * 4 + 3] > 128 && b > r + 30 && b > 66 && b >= g - 4 ? 1 : 0; }
  for (let i = 0; i < on.length; i++) if (on[i] === 1) {
    const st = [i]; let x0 = w, x1 = 0, y0 = h, y1 = 0, n = 0;
    on[i] = 2;
    while (st.length) {
      const j = st.pop(), x = j % w, y = (j / w) | 0; n++;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const X = x + dx, Y = y + dy, k = Y * w + X; if (X >= 0 && X < w && Y >= 0 && Y < h && on[k] === 1) { on[k] = 2; st.push(k); } }
    }
    if (n > 25) out.push([n, (x0 + x1) / 2 / w, (y0 + y1) / 2 / h, ((x1 - x0) / 2 + 8) / w * 1.7, ((y1 - y0) / 2 + 8) / h * 1.45]);
  }
  return out.sort((a, b) => b[0] - a[0]).slice(0, 2).map((e) => e.slice(1));
}
