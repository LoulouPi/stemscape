// SPDX-License-Identifier: GPL-3.0-or-later
// 「蜡笔」那一套里夜里用的：手电筒、黑暗里的眼睛、雪、大影子。手感在 crayon.js，接口跟 crayonfx.js 一样
// （constructor(c, ctx)、draw(f)、dispose()），每样都只看时间。
import { rnd } from "./features.js";
import { shade } from "./color.js";
import { CrayonShape, CrayonAtlas, bakeMasks, boilAt, weaveSheets, inherit } from "./crayon.js";
import { flatCol } from "./elements.js";

const TAU = Math.PI * 2;
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const lerp = (a, b, k) => a + (b - a) * k;
const smooth = (x) => { const u = clamp(x); return u * u * (3 - 2 * u); };
const backOut = (x, s = 1.70158) => { const u = clamp(x) - 1; return 1 + (s + 1) * u * u * u + s * u * u; };
const EASE = { smooth, out: (x) => 1 - Math.pow(1 - clamp(x), 3), in: (x) => clamp(x) ** 2, back: backOut, linear: clamp };
const keyed = (K, f) => {
  if (f <= K[0][0]) return K[0][1];
  for (let i = 1; i < K.length; i++) if (f < K[i][0]) return lerp(K[i - 1][1], K[i][1], (f - K[i - 1][0]) / (K[i][0] - K[i - 1][0]));
  return K[K.length - 1][1];
};
const over = (c, a) => [c[0] * a, c[1] * a, c[2] * a, a];
const on = (c, t) => t >= c.from - 1e-6 && !(c.to > 0 && t >= c.to - 1e-6);
// 时间表 [{ t, 几样数…, glide, ease }]：到点往这一条写的数去，glide 秒里缓过去（不写直接到）；没写的数照上一条
function follow(keys, base, t) {
  let now = { ...base };
  for (const k of keys) {
    if (k.t > t + 1e-6) break;
    const u = k.glide > 0 ? (EASE[k.ease] || smooth)((t - k.t) / k.glide) : 1, next = { ...now };
    for (const n of Object.keys(base)) if (typeof k[n] === "number") next[n] = lerp(now[n], k[n], u);
    now = next;
  }
  return now;
}

// ---------------------------------------------------------------- 手电筒
// 整屏压到深蓝，只有一个圆圈是亮的，圈边是蜡笔的毛边，外面一道窄的半亮。
//   fig：跟着哪个人物块走（那块写了一样的 id，列在这块之前），u、v 是照在那张图的哪儿（图宽、高的几成）；不写 fig 照 x、y
//   r 圈多大（占画面高）；band 半亮那道多宽（占画面高）；dark 压成什么颜色，amount 压多狠、bandAmount 半亮那道压多少；
//   warm、warmAmount 圈里罩一层淡淡的暖光；sway 手拿着的那点晃；drift 慢慢来回照多远（占画面高，横着走得多、竖着走得少）
//   keys：[{ t, x, y, r, fig, u, v, glide, ease }]，到点挪、变大变小；r 写 0 是灯灭（整屏都暗），从 0 变大就是打开手电；写 fig 是从这一刻起改跟那个人（glide 秒里扫过去）
export class Torch {
  constructor(c, ctx) {
    this.c = Object.assign({ fig: "", u: 0.5, v: 0.4, x: 0.5, y: 0.5, r: 0.27, keys: [], dark: "#0a1640", amount: 0.92, band: 0.045, bandAmount: 0.55, warm: "#ffc94a", warmAmount: 0.1, sway: 0.006, drift: 0,
      from: 0, to: 0, grain: 0.85, depth: 0.85, seed: 5 }, c);
    const c0 = this.c, H = ctx.H, r = (this.r = ctx.r);
    this.keys = (c0.keys || []).slice().sort((a, b) => a.t - b.t);
    const d = (this.d = 2 * H * Math.max(0.05, c0.r, ...this.keys.map((k) => k.r || 0)));
    // 手画的圆：不太圆，一圈里鼓两三下
    const M = bakeMasks({ w: d, h: d, q: 0.75, g: c0.grain * (H / 1080), ink: 0, seed: c0.seed, rough: 2.8, weave: 0, paint: (q, s) => {
      q.beginPath();
      for (let i = 0; i <= 120; i++) { const a = (i / 120) * TAU, k = 0.487 * (1 + 0.012 * Math.sin(3 * a + c0.seed) + 0.009 * Math.sin(5 * a + 2)); q[i ? "lineTo" : "moveTo"]((0.5 + Math.cos(a) * k) * d * s, (0.5 + Math.sin(a) * k) * d * s); }
      q.closePath(); q.fill();
    } });
    this.gw = M.gw;
    this.disc = M.v.map((L) => r.mask(L.body, M.W, M.H));
    this.hole = M.v.map((L) => r.mask(L.body.map((a) => 1 - a), M.W, M.H));
  }
  dispose() { for (const t of [...this.disc, ...this.hole]) this.r.deleteTexture(t); }
  // 一张中间有洞的深色大纸：洞那块贴图，四边拿平的补满
  sheet(f, v, x, y, R, col) {
    const { r, W, H } = f, m = 0.12 * W, h = R * this.gw, L = -m, T = -m, B = H + m, Q = W + m;
    const box = (x0, y0, x1, y1) => { if (x1 > x0 && y1 > y0) r.quadPts(r.white, "alpha", [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], col, 0); };
    if (R < 3) { box(L, T, Q, B); return; }
    const x0 = clamp(x - h, L, Q), x1 = clamp(x + h, L, Q), y0 = clamp(y - h, T, B), y1 = clamp(y + h, T, B);
    box(L, T, Q, y0); box(L, y1, Q, B); box(L, y0, x0, y1); box(x1, y0, Q, y1);
    if (x1 > x0 && y1 > y0) r.quad(this.hole[v], "alpha", x, y, h * 2, h * 2, 0, col, 0);
  }
  // 慢慢来回照：这一刻离 x、y 多远（占画面高）
  wander(t) { const d = this.c.drift; return [d * Math.sin(t * 0.62), d * 0.42 * Math.sin(t * 0.97 + 0.8)]; }
  draw(f) {
    const { r, W, H, t } = f, c = this.c;
    if (!on(c, t)) return;
    const q = follow(this.keys, { x: c.x, y: c.y, r: c.r }, t), G = c.fig && f.figs ? f.figs[c.fig] : null;
    let [x, y] = G ? G.at(c.u, c.v) : [q.x * W, q.y * H];
    for (const k of this.keys) {
      if (k.t > t + 1e-6) break;
      const g = k.fig && f.figs ? f.figs[k.fig] : null;
      if (!g) continue;
      const [a, b] = g.at(k.u ?? c.u, k.v ?? c.v), u = k.glide > 0 ? (EASE[k.ease] || smooth)((t - k.t) / k.glide) : 1;
      x = lerp(x, a, u); y = lerp(y, b, u);
    }
    const [wx, wy] = this.wander(t);
    x += c.sway * H * Math.sin(t * 2.3) + wx * H; y += c.sway * H * Math.sin(t * 3.1 + 1) + wy * H;
    const R = q.r * H, v = boilAt(t), dk = flatCol(f, c.dark), a1 = c.band > 0 ? c.bandAmount : 0, a2 = 1 - (1 - c.amount) / (1 - a1);
    r.setXf(f.xf(c.depth));
    if (R > 3 && c.warmAmount > 0) r.quad(this.disc[v], "alpha", x, y, R * 2 * this.gw, R * 2 * this.gw, 0, over(flatCol(f, c.warm), c.warmAmount), 0);
    if (a1 > 0) this.sheet(f, v, x, y, R, over(dk, a1));
    this.sheet(f, (v + 1) % 3, x, y, R < 3 ? R : R + c.band * H, over(dk, a2));
  }
}

// ---------------------------------------------------------------- 黑暗里的眼睛
// 一屏黑，一双双眼睛点名几点睁开、几点眨、往哪边看。
//   items：[{ t, to, kind, x, y, size, gap, rot, color, blinks, look, u, v, fig }]
//     t 几点睁开、to 几点闭上（不写一直睁着）；x、y 两只眼中间在画面哪；size 一只眼多高（占画面高）；gap 两只眼中心隔几个眼高（不写照样子自带的）
//     kind：round 圆的大眼、cat 竖瞳、bean 小黑豆加两条白眉毛；color 眼珠（cat 是整只眼）的颜色
//     blinks：[秒, …] 眨一下；look：[[秒, 左右, 上下], …] 从这一刻起往哪边看（−1..1）
//   没写 items、写了 pairs（几双）的照 PAIR_SPOTS 排：三种都有、大小不一，中间空着给歌词；从 from 起一双接一双睁开，各眨各的、一会儿看这边一会儿
//     看那边，到 to 之前一双双闭上。x、y 整把的中间，gap 铺多开，size 放大几倍
//   dark：底的颜色（空着是不铺底，压在别的画面上）；darkAmount 铺多实；weave 底上的浅纹
const EYES = {
  round: { w: 0.86, gap: 1.3, tilt: 0, color: "#2b3f97" },
  cat: { w: 1.22, gap: 1.62, tilt: 0.17, color: "#b4e04a" },
  bean: { w: 0.86, gap: 1.8, tilt: 0, color: "#1c0f12" },
};
// [往左右多少（画面宽）, 往上下多少（画面高）, 多大, 哪种, 歪几度]。只往后加，别改前面的：做好的项目照它排
const PAIR_SPOTS = [[-0.27, 0.3, 0.18, "round", -4], [0.29, -0.28, 0.135, "cat", 6], [0.3, 0.31, 0.1, "bean", 3], [-0.31, -0.27, 0.12, "round", 7],
  [0.03, 0.38, 0.1, "cat", -5], [-0.02, -0.34, 0.075, "bean", -4], [-0.43, 0.02, 0.075, "cat", 4], [0.44, 0.06, 0.09, "round", -6]];
const PAIR_COLORS = { round: ["#2b3f97", "#7a3b8f", "#2a7d72"], cat: ["#b4e04a", "#ffc94a", "#7fd6e8"], bean: ["#1c0f12"] };
const LOOKS = [[0, 0], [-0.9, 0.1], [0.9, 0.05], [0, 0.7], [-0.6, -0.5], [0.7, -0.5]];
function pairsOf(c, dur) {
  const end = c.to > 0 ? c.to : dur, out = [], n = Math.min(PAIR_SPOTS.length, c.pairs);
  for (let i = 0; i < n; i++) {
    const [a, b, z, kind, rot] = PAIR_SPOTS[i], R = (k) => rnd(i * 41 + k, c.seed + 7), P = PAIR_COLORS[kind], t = c.from + 0.12 + 0.34 * i, blinks = [], look = [];
    for (let s = t + 1.1 + 1.6 * R(0), k = 1; s < end; s += 2.2 + 3.2 * R(k++)) { blinks.push(s); if (R(k + 300) < 0.22) blinks.push(s + 0.3); }   // 有时连眨两下
    for (let s = t + 0.8 + R(1), k = 1; s < end; s += 1.3 + 2.4 * R(600 + k++)) { const d = LOOKS[Math.floor(R(900 + k) * LOOKS.length)]; look.push([s, d[0], d[1]]); }
    out.push({ t, to: c.to > 0 ? Math.max(t + 0.4, c.to - 0.05 - 0.1 * ((i * 3) % n)) : 0, kind, x: c.x + a * c.gap, y: c.y + b * c.gap, size: z * c.size, rot, color: P[Math.floor(i / 2) % P.length], blinks, look });
  }
  return out;
}
export class Eyes {
  static LIGHT = ["items", "pairs", "x", "y", "gap", "dark", "darkAmount", "weave"];
  constructor(c, ctx) {
    this.c = Object.assign({ items: [], dark: "#0a1030", darkAmount: 1, weave: 0.5, from: 0, to: 0, grain: 0.6, depth: 0.85, seed: 3, pairs: 0, x: 0.5, y: 0.46, gap: 1, size: 1 }, c);
    const c0 = this.c, { W, H } = ctx, S = H / 1080, r = (this.r = ctx.r);
    this.items = (c0.items && c0.items.length ? c0.items : pairsOf(c0, ctx.F.duration || 600)).map((q) => ({ kind: "round", x: 0.5, y: 0.5, size: 0.14, rot: 0, blinks: [], look: [], ...q })).filter((q) => EYES[q.kind]);
    if (!inherit(this, ctx, ["sets"])) this.sets = new Map();
    for (const q of this.items) {
      const h = q.size * H, K = EYES[q.kind], w = h * K.w, key = (q.key = q.kind + Math.round(h)), g = c0.grain * S * clamp(h / S / 150, 0.6, 1.3);
      if (this.sets.has(key)) continue;
      const mk = (w, h, paint, fills = [], o = {}) => Object.assign(new CrayonShape(r, { w, h, q: 1.6, g, ink: 0, seed: c0.seed + this.sets.size * 7 + Math.round(w / S), rough: 1.1, weave: 0.6, paint, fills, ...o }), { w, h });
      const oval = (cx, cy, rx, ry, rot = 0) => (q, s) => { q.beginPath(); q.ellipse(cx * s, cy * s, rx * s, ry * s, rot, 0, TAU); q.fill(); };
      const E = { w, h };
      if (q.kind === "round") {
        E.white = mk(w, h, oval(w / 2, h / 2, w * 0.49, h * 0.49));
        const iw = w * 0.7, ih = h * 0.88;
        E.iris = mk(iw, ih, oval(iw / 2, ih / 2, iw * 0.49, ih * 0.49), [{ name: "mid", paint: oval(iw / 2, ih * 0.62, iw * 0.4, ih * 0.31) }, { name: "low", paint: oval(iw / 2, ih * 0.77, iw * 0.31, ih * 0.155) }]);
        E.glint = mk(h * 0.27, h * 0.3, oval(h * 0.135, h * 0.15, h * 0.13, h * 0.145), [], { weave: 0 });
      } else if (q.kind === "cat") {
        E.white = mk(w, h, (q, s) => { q.beginPath(); q.moveTo(0, h * 0.56 * s); q.bezierCurveTo(w * 0.2 * s, -h * 0.12 * s, w * 0.8 * s, -h * 0.12 * s, w * s, h * 0.4 * s); q.bezierCurveTo(w * 0.84 * s, h * 1.1 * s, w * 0.2 * s, h * 1.16 * s, 0, h * 0.56 * s); q.fill(); },
          [{ name: "ring", paint: (q, s) => { q.lineWidth = h * 0.11 * s; q.beginPath(); q.ellipse(w * 0.5 * s, h * 0.5 * s, h * 0.37 * s, h * 0.42 * s, 0, 0, TAU); q.stroke(); } }]);
        E.iris = mk(h * 0.27, h * 0.86, (q, s) => { const a = h * 0.27, b = h * 0.86; q.beginPath(); q.moveTo(a / 2 * s, 0); q.quadraticCurveTo(a * 1.08 * s, b / 2 * s, a / 2 * s, b * s); q.quadraticCurveTo(-a * 0.08 * s, b / 2 * s, a / 2 * s, 0); q.fill(); }, [], { weave: 0 });
        E.glint = mk(h * 0.2, h * 0.22, oval(h * 0.1, h * 0.11, h * 0.095, h * 0.105), [], { weave: 0 });
      } else {
        E.white = mk(w, h, oval(w / 2, h / 2, w * 0.48, h * 0.48), [], { ink: h * 0.17, weave: 0 });
        E.glint = mk(h * 0.34, h * 0.36, oval(h * 0.17, h * 0.18, h * 0.16, h * 0.17), [], { weave: 0 });
        E.brow = mk(h * 1.35, h * 0.62, (q, s) => { q.lineWidth = h * 0.4 * s; q.beginPath(); q.moveTo(h * 0.24 * s, h * 0.36 * s); q.quadraticCurveTo(h * 0.68 * s, h * 0.16 * s, h * 1.11 * s, h * 0.36 * s); q.stroke(); });
      }
      E.lid = mk(w * 1.05, h * 0.3, (q, s) => { q.lineWidth = h * 0.085 * s; q.beginPath(); q.moveTo(w * 0.06 * s, h * 0.07 * s); q.quadraticCurveTo(w * 0.52 * s, h * 0.36 * s, w * 0.99 * s, h * 0.07 * s); q.stroke(); }, [], { weave: 0 });
      this.sets.set(key, E);
    }
    this.sheets = c0.dark && c0.weave > 0 ? weaveSheets(r, W, H, { g: 0.85 * S, seed: c0.seed + 3, amount: c0.weave, dots: 0.2 }) : [];
  }
  dispose() { if (!this.lent) for (const E of this.sets.values()) for (const s of Object.values(E)) if (s.dispose) s.dispose(); for (const t of this.sheets) this.r.deleteTexture(t); }
  // 睁多大：睁开三帧冲过一点，眨一下五帧，到 to 两帧闭上
  open(q, t) {
    const a = (t - q.t) * 30;
    if (a < -1e-3) return -1;
    let o = keyed([[0, 0.3], [1, 0.85], [2, 1.12], [4, 1]], a + 1e-3);
    if (q.to > 0) { const b = (q.to - t) * 30; if (b <= 1e-3) return -1; o = Math.min(o, keyed([[0, 0], [1, 0.12], [2, 0.6], [3, 1.12]], b)); }
    for (const s of q.blinks) o = Math.min(o, keyed([[-3, 1.2], [-2, 0.62], [-1, 0], [1, 0], [2, 0.6], [3.2, 1.2]], (t - s) * 30 + 1e-3));
    return o;
  }
  draw(f) {
    const { r, W, H, t } = f, c = this.c;
    if (!on(c, t)) return;
    r.setXf(null);
    if (c.dark && c.darkAmount > 0) {
      r.quad(r.white, "alpha", W / 2, H / 2, W, H, 0, over(flatCol(f, c.dark), c.darkAmount), 0);
      if (this.sheets.length) r.quad(this.sheets[boilAt(t)], "alpha", W / 2, H / 2, W, H, 0, over([0.55, 0.65, 1], 0.55 * c.darkAmount), 0);
    }
    r.setXf(f.xf(c.depth));
    this.items.forEach((q, qi) => {
      const o = this.open(q, t);
      if (o < 0) return;
      const E = this.sets.get(q.key), K = EYES[q.kind], G = q.fig && f.figs ? f.figs[q.fig] : null, [x, y] = G ? G.at(q.u ?? 0.5, q.v ?? 0.5) : [q.x * W, q.y * H];
      const rot = (q.rot * Math.PI) / 180, cs = Math.cos(rot), sn = Math.sin(rot), h = E.h, gap = (q.gap ?? K.gap) * h;
      let dx = 0, dy = 0;
      for (const [s, a, b] of q.look) if (t >= s - 1e-4) { const u = smooth((t - s) / 0.08); dx = lerp(dx, a, u); dy = lerp(dy, b || 0, u); }
      const col = flatCol(f, q.color || K.color), v = boilAt(t, qi), white = [1, 0.985, 0.95];
      for (const sd of [-1, 1]) {
        const at = (ax, ay) => { const X = (sd * gap) / 2 + ax, Y = ay; return [x + X * cs - Y * sn, y + X * sn + Y * cs]; };
        if (o < 0.16) { E.lid.draw(v, ...at(0, h * 0.12), E.lid.w, E.lid.h, rot, q.kind === "cat" ? shade(col, 0.25) : [0.8, 0.82, 0.92], null); }
        else if (q.kind === "round") {
          const Y = h * 0.08 * (1 - o), ix = dx * E.w * 0.14, iy = dy * h * 0.07;
          E.white.draw(v, ...at(0, Y), E.w, h * o, rot, white, null);
          E.iris.draw(v, ...at(ix, Y + iy * o), E.iris.w, E.iris.h * o, rot, col, null, { mid: [0.36, 0.55, 0.92].map((x, i) => lerp(col[i], x, 0.55)), low: [0.5, 0.83, 0.97] });
          E.glint.draw(v, ...at(ix - E.w * 0.15, Y + (iy - h * 0.2) * o), E.glint.w, E.glint.h * o, rot, [1, 1, 1], null);
          E.glint.draw(v, ...at(ix + E.w * 0.17, Y + (iy + h * 0.17) * o), E.glint.w * 0.42, E.glint.h * 0.42 * o, rot, [1, 1, 1], null);
        } else if (q.kind === "cat") {
          const er = rot - sd * K.tilt, fl = sd < 0 ? -1 : 1;
          E.white.draw(v, ...at(0, h * 0.06 * (1 - o)), E.w * fl, h * o, er, col, null, { ring: shade(col, 0.2) });
          E.iris.draw(v, ...at(dx * E.w * 0.17, dy * h * 0.08), E.iris.w * (1 + 0.5 * clamp(1.12 - o)), E.iris.h * o, rot, [0.07, 0.07, 0.12], null);
          E.glint.draw(v, ...at(dx * E.w * 0.17 - h * 0.17, dy * h * 0.08 - h * 0.2 * o), E.glint.w, E.glint.h * o, rot, [1, 1, 1], null);
        } else {
          E.white.draw(v, ...at(dx * h * 0.14, dy * h * 0.1), E.w, h * o, rot, col, [1, 0.93, 0.84]);
          E.glint.draw(v, ...at(dx * h * 0.14 - E.w * 0.17, dy * h * 0.1 - h * 0.17 * o), E.glint.w, E.glint.h * o, rot, [1, 1, 1], null);
        }
        if (E.brow) E.brow.draw(v, ...at(sd * h * 0.1, -h * (0.86 + 0.16 * o)), E.brow.w, E.brow.h, rot + sd * 0.26, [1, 1, 1], null);
      }
    });
  }
}

// ---------------------------------------------------------------- 雪
// 三层远近的蜡笔白点，慢慢飘：远的小、慢、多，近的大、快、少，左右各晃各的。
//   amount 多少（1 是一屏两百来片）；speed 快慢；wind 往右吹多少（占画面宽每秒；负的往左）；size 大小倍数
//   layers：画哪几层（0 远、1 中、2 近）：想让人站在雪里，远中两层列在人物之前、近的那层另写一块列在之后
export class Snow {
  constructor(c, ctx) {
    this.c = Object.assign({ amount: 1, speed: 1, wind: 0.012, size: 1, layers: [0, 1, 2], color: "#ffffff", from: 0, to: 0, grain: 0.7, seed: 7 }, c);
    const c0 = this.c, { W, H } = ctx, S = H / 1080, r = (this.r = ctx.r), A = (this.atlas = new CrayonAtlas(r, 1024));
    // 每层 [几片, 多大（像素）, 一秒落多少像素, 晃多宽, 镜头深浅]
    this.L = [[120, 8, 62, 10, 0.3], [64, 17, 104, 20, 0.6], [22, 34, 178, 38, 0.95]].map(([n, z, vy, sw, depth], li) => {
      const w = z * S * c0.size, ids = [0, 1, 2, 3].map((k) => A.add({ w, h: w, q: li ? 1.6 : 2.4, g: c0.grain * S * [0.5, 0.7, 1][li], ink: 0, seed: c0.seed + li * 9 + k, rough: [1, 1.5, 2][li], weave: li === 2 ? 0.5 : 0,
        paint: li === 2 && k === 3 ? (q, s) => { q.lineWidth = w * 0.15 * s; q.beginPath(); for (let i = 0; i < 3; i++) { const a = (i / 3) * Math.PI + 0.2, x = Math.cos(a) * w * 0.42, y = Math.sin(a) * w * 0.42; q.moveTo((w / 2 - x) * s, (w / 2 - y) * s); q.lineTo((w / 2 + x) * s, (w / 2 + y) * s); } q.stroke(); }
          : (q, s) => { q.beginPath(); q.ellipse(w / 2 * s, w / 2 * s, w * (0.42 + 0.06 * rnd(k, 3)) * s, w * (0.38 + 0.08 * rnd(k, 4)) * s, k, 0, TAU); q.fill(); } }));
      return { n: Math.round(n * c0.amount), w, vy: vy * S * c0.speed, sw: sw * S, depth, ids };
    });
    A.build();
  }
  dispose() { this.atlas.dispose(); }
  draw(f) {
    const { r, W, H, t } = f, c = this.c;
    if (!on(c, t)) return;
    const col = flatCol(f, c.color);
    this.L.forEach((L, li) => {
      if (!c.layers.includes(li)) return;
      const m = L.w * 2, HH = H + m * 2, WW = W + m * 2 + L.sw * 2;
      r.setXf(f.xf(L.depth));
      for (let i = 0; i < L.n; i++) {
        const R = (k) => rnd(i * 13 + k, c.seed + li * 101), vy = L.vy * lerp(0.78, 1.25, R(1)), y = ((R(0) * HH + vy * t) % HH) - m;
        const lap = Math.floor((R(0) * HH + vy * t) / HH), x0 = (R(2) + 0.37 * lap) * WW + c.wind * W * (li + 1) * 0.6 * t, x = (((x0 % WW) + WW) % WW) - m - L.sw + L.sw * Math.sin(t * lerp(0.7, 1.5, R(3)) + R(4) * TAU);
        this.atlas.draw(L.ids[Math.floor(R(5) * 4)], boilAt(t, i), x, y, L.w * lerp(0.75, 1.2, R(6)), L.w * lerp(0.75, 1.2, R(6)), R(7) * TAU + (R(8) - 0.5) * t, col, null, li === 2);
      }
    });
  }
}

// ---------------------------------------------------------------- 大影子
// 一个形状从画面边上盖过来，边是毛的，微微抖。
//   src：拿哪张透明底的图的外形当影子（只要外形，不看颜色）；不写是自带的一个戴软尖帽、举着两只手的胖身影
//   color、amount：影子的颜色、多浓；rough 边多毛；edge 描一圈的颜色、edgeWidth 多粗（暗屋子里影子看不清形状时用；不写不描）
//   x、y 脚底中间在画面哪，h 多高（占画面高），rot 歪几度，skew 往旁边斜多少（顶上挪出去几个自己高：正的往右），mirror 左右翻
//   keys：[{ t, x, y, h, rot, skew, amount, glide, ease }]，到点盖过来、长高；shiver 抖多少；sway 绕着脚底慢慢摇几度
export class BigShadow {
  static LIGHT = ["color", "amount", "x", "y", "rot", "skew", "mirror", "shiver", "sway"];
  constructor(c, ctx) {
    this.c = Object.assign({ src: "", color: "#101a4a", amount: 0.62, x: 0.5, y: 1, h: 0.9, rot: 0, skew: 0, mirror: 0, keys: [], rough: 1.8, edge: "", edgeWidth: 9, shiver: 1, sway: 0, from: 0, to: 0, grain: 1, depth: 0.6, seed: 4 }, c);
    const c0 = this.c, H = ctx.H, img = c0.src && ctx.images[c0.src];
    this.keys = (c0.keys || []).slice().sort((a, b) => a.t - b.t);
    this.r = ctx.r;
    if (inherit(this, ctx, ["aspect", "M", "body", "ring"])) return;
    const top = Math.max(c0.h, ...this.keys.map((k) => k.h || 0)) * H, h = Math.min(top, 1.2 * H), w = (this.aspect = img ? img.width / img.height : 0.86) * h;
    const M = (this.M = bakeMasks({ w, h, q: 0.75, g: c0.grain * (H / 1080), ink: c0.edge ? c0.edgeWidth * (H / 1080) : 0, seed: c0.seed, rough: c0.rough, weave: 0, paint: img ? (q, s) => q.drawImage(img, 0, 0, w * s, h * s) : (q, s) => BigShadow.hat(q, w * s, h * s) }));
    const tex = (a) => ctx.r.mask(a, M.W, M.H, true);
    this.body = M.v.map((L) => tex(L.body)); this.ring = c0.edge ? M.v.map((L) => tex(L.ink.map((a, i) => a * (1 - L.body[i])))) : null;
    M.v = null;
  }
  // 自带的：软尖帽歪到一边、帽尖垂着一个球，毛茸茸的帽檐，大胡子圆脑袋，往下越来越宽的胖身子，两只手套举在肩膀边
  static hat(q, w, h) {
    const X = (u) => u * w, Y = (v) => v * h, blob = (u, v, a, b = a) => { q.beginPath(); q.ellipse(X(u), Y(v), a * h, b * h, 0, 0, TAU); q.fill(); };
    q.beginPath(); q.moveTo(X(0.27), Y(0.36)); q.bezierCurveTo(X(0.3), Y(0.14), X(0.45), Y(0.005), X(0.66), Y(0.015)); q.bezierCurveTo(X(0.82), Y(0.025), X(0.91), Y(0.09), X(0.93), Y(0.19));
    q.lineTo(X(0.86), Y(0.2)); q.bezierCurveTo(X(0.83), Y(0.14), X(0.74), Y(0.15), X(0.72), Y(0.22)); q.lineTo(X(0.735), Y(0.36)); q.closePath(); q.fill();
    blob(0.9, 0.225, 0.05);
    for (let i = 0; i < 7; i++) blob(0.23 + i * 0.09, 0.365 + 0.01 * (i % 2), 0.052, 0.046);
    blob(0.5, 0.49, 0.228, 0.15); for (const u of [0.34, 0.5, 0.66]) blob(u, 0.6, 0.075, 0.062);
    q.beginPath(); q.moveTo(X(0.36), Y(0.57)); q.bezierCurveTo(X(0.16), Y(0.62), X(0.12), Y(0.82), X(0.1), Y(1)); q.lineTo(X(0.9), Y(1)); q.bezierCurveTo(X(0.88), Y(0.82), X(0.84), Y(0.62), X(0.64), Y(0.57)); q.closePath(); q.fill();
    q.lineWidth = 0.105 * h;
    for (const d of [-1, 1]) { q.beginPath(); q.moveTo(X(0.5 + d * 0.27), Y(0.76)); q.quadraticCurveTo(X(0.5 + d * 0.43), Y(0.78), X(0.5 + d * 0.425), Y(0.62)); q.stroke(); blob(0.5 + d * 0.42, 0.575, 0.06, 0.066); blob(0.5 + d * 0.345, 0.605, 0.03, 0.036); }
  }
  dispose() { if (!this.lent) for (const t of [...this.body, ...(this.ring || [])]) this.r.deleteTexture(t); }
  draw(f) {
    const { r, W, H, t } = f, c = this.c;
    if (!on(c, t)) return;
    const q = follow(this.keys, { x: c.x, y: c.y, h: c.h, rot: c.rot, skew: c.skew, amount: c.amount }, t);
    if (q.amount <= 0.003 || q.h <= 0.01) return;
    const n = Math.floor(t * 8 + 1e-6), j = (k) => (rnd(n, k + c.seed) - 0.5) * c.shiver * 0.004 * H, h = q.h * H, w = h * this.aspect, P = this.M, gx = (w * (P.gw - 1)) / 2, gy = (h * (P.gh - 1)) / 2, a = ((q.rot + c.sway * Math.sin(t * 1.3)) * Math.PI) / 180, cs = Math.cos(a), sn = Math.sin(a);
    const at = (dx, dy) => { const x = dx - dy * q.skew; return [q.x * W + x * cs - dy * sn + j(1), q.y * H + x * sn + dy * cs + j(2)]; };
    const sd = c.mirror ? -1 : 1, L = -w / 2 - gx, R = w / 2 + gx;
    r.setXf(f.xf(c.depth));
    const pts = [at(L * sd, -h - gy), at(R * sd, -h - gy), at(R * sd, gy), at(L * sd, gy)], v = boilAt(t);
    r.quadPts(this.body[v], "alpha", pts, over(flatCol(f, c.color), q.amount), 0);
    if (this.ring) r.quadPts(this.ring[v], "alpha", pts, over(flatCol(f, c.edge), Math.min(1, q.amount * 1.3)), 0);
  }
}
