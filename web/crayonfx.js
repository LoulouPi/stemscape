// SPDX-License-Identifier: GPL-3.0-or-later
// 「蜡笔」那一套特效：全部代码画，手感在 crayon.js。每样都只看时间（同一刻画出来一定一样），跟别的效果同一个接口
// （constructor(c, ctx)、draw(f)、dispose()，要推镜头的再加 pre(f)）。
import { rnd, CUTS } from "./features.js";
import { shade, tint } from "./color.js";
import { CrayonShape, CrayonAtlas, boilAt, weaveSheets, bakeGlyph, crayonize, inherit } from "./crayon.js";
import { flatCol, beatArc } from "./elements.js";
import { scribble } from "./wipes.js";

const TAU = Math.PI * 2, FR = 1 / 30;
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const lerp = (a, b, k) => a + (b - a) * k;
const smooth = (x) => { const u = clamp(x); return u * u * (3 - 2 * u); };
const backOut = (x, s = 1.70158) => { const u = clamp(x) - 1; return 1 + (s + 1) * u * u * u + s * u * u; };
// 一串 [第几帧, 值] 之间照直线走
const keyed = (K, f) => {
  if (f <= K[0][0]) return K[0][1];
  for (let i = 1; i < K.length; i++) if (f < K[i][0]) return lerp(K[i - 1][1], K[i][1], (f - K[i - 1][0]) / (K[i][0] - K[i - 1][0]));
  return K[K.length - 1][1];
};
const INK = "#64251e";
// 翻到背面的颜色：深一档；奶白这类很浅的往暖里走，压深了会发灰
const TAN = [0.93, 0.77, 0.58];
const backOf = (c, k = 0.16) => (Math.min(c[0], c[1], c[2]) > 0.72 ? c.map((v, i) => lerp(v, TAN[i], k * 2.6)) : shade(c, k));

// ---------------------------------------------------------------- 形状
const poly = (c, pts, s) => { c.beginPath(); pts.forEach(([x, y], i) => c[i ? "lineTo" : "moveTo"](x * s, y * s)); c.closePath(); c.fill(); };
// 尖角框的点：n 个角，外径 1，长短不齐；长角、短角隔着来（alt 是短的那排短多少），中心 (0,0)
export function spikePts(n, inner, seed, alt = 0, jag = 0.1) {
  const out = [];
  for (let i = 0; i < n * 2; i++) {
    const a = (i / (n * 2)) * TAU - TAU / 4 + (rnd(i, seed) - 0.5) * (TAU / n) * 0.2;
    const r = i % 2 ? inner * (1 - jag * 0.6 + jag * 1.2 * rnd(i, seed + 1)) : (1 - alt * ((i / 2) % 2)) * (1 - jag * rnd(i, seed + 2));
    out.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  return out;
}
// 彩纸的几种形状：在 w × w 的框里（s 倍）涂满，手剪的样子（不方不圆）
const PIECES = {
  rect: (w, k) => (c, s) => poly(c, [[0.04 + 0.05 * rnd(k, 1), 0.2], [0.97, 0.17 + 0.05 * rnd(k, 2)], [0.95, 0.8], [0.02, 0.83 - 0.04 * rnd(k, 3)]].map(([x, y]) => [x * w, y * w]), s),
  circle: (w) => (c, s) => { c.beginPath(); c.ellipse(w * 0.5 * s, w * 0.5 * s, w * 0.44 * s, w * 0.41 * s, 0.4, 0, TAU); c.fill(); },
  tri: (w, k) => (c, s) => poly(c, [[0.5 + 0.08 * (rnd(k, 4) - 0.5), 0.06], [0.96, 0.88], [0.05, 0.84]].map(([x, y]) => [x * w, y * w]), s),
  star: (w, k) => (c, s) => poly(c, spikePts(5, 0.52, 40 + k, 0, 0.06).map(([x, y]) => [(0.5 + x * 0.52) * w, (0.53 + y * 0.52) * w]), s),
  flake: (w) => (c, s) => {
    c.lineWidth = w * 0.17 * s; c.beginPath();
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI + 0.26, x = Math.cos(a) * w * 0.42, y = Math.sin(a) * w * 0.42;
      c.moveTo((w / 2 - x) * s, (w / 2 - y) * s); c.lineTo((w / 2 + x) * s, (w / 2 + y) * s);
    }
    c.stroke();
  },
  curl: (w) => (c, s) => { c.lineWidth = w * 0.27 * s; c.beginPath(); c.arc(w * 0.5 * s, w * 0.62 * s, w * 0.34 * s, Math.PI * 1.06, Math.PI * 1.98); c.stroke(); },
};
const PIECE_NAMES = Object.keys(PIECES);

// ---------------------------------------------------------------- 拉炮
// 一个区块画整件：炮筒、拉绳、炸的那一下（冲击星、尖角碎片、烟）、彩带、彩纸，全是代码。
//   at：几点炸（秒，一个数或一串）；写了 track 的跟那条轨的起音（隔 gap 秒以内的几下算一回；写了 rest 的改成离上一回至少隔这么久），
//     track 写 "@sections" 是每段开头炸
//   x、y：炮口在画面哪（占宽、高的几成）；angle：朝哪（度，0 朝右、−90 朝上）；size：炮筒多长（占画面高）
//   pieces：只用哪几种碎片（rect、circle、tri、star、flake、curl；不写全用），喷饼干渣、灰这类用
//   cone：{ src, tail, mouth }，炮筒用一张画好的图（炮口朝右、轴水平；tail、mouth 是尾巴和炮口正中在图上的像素），缩、伸、抖、拉绳照旧；朝左的上下翻过来
//   toward：1 朝镜头：炮口冲着人，外加「盖屏」：coverAt 秒里彩纸、彩带盖满画面，盖住 coverHold 秒，再用 clear 秒往下掉光；
//     切镜藏在盖住那几帧里（切点写在 at + coverAt 之后、at + coverAt + coverHold 之前：默认 0.12 盖满、0.15 切、0.20 开始掉）。
//     两门一起炸的各盖一半：coverArea 写这门管画面宽的哪一截（[0, 0.55]、[0.45, 1]）；cover: 0 是只炸不盖
//   ribbonColors：彩带单独的颜色（底色是金黄就别放黄的，看不清）；不写跟 colors
//   floor：地面在画面多高（占高的几成；0 没有，彩纸从画面下边出去），落到的彩纸留在地上，彩带照样落出画面
//   peek：1 是炮筒平时不在，每回炸之前 0.75 秒伸进来、炸完一会儿缩回去
//   coneFrom：炮筒几点伸进来（coneIn 秒到位；不写是一开始就在）；coneTo：几点拿走（切镜那一刻；不写一直在）；from、to：整块从几点到几点
//   part：同一把彩纸拆前后两层（两块写一样的设置和 seed）：back 画全部彩带和四成多的彩纸（列在人物之前，压在人后面），front 画别的彩纸、炮筒、星和烟（列在
//     人物之后）；avoid：[x, y, 半宽, 半高]（占画面的几成），这一圈里（眼睛和嘴）身前不落中片、大片
// 时间按帧排（1/30 秒一帧，炸的那帧是 0）：前 6 帧炮筒往后缩、绷紧乱抖；0 猛地伸长，炮口一颗冲击星，彩纸已经散开在头两成路上；
// 1 往后顿，星涨大、心和边对调颜色，画面抖；2–5 星裂成尖角飞没、烟鼓起来；4–10 彩纸冲到最远、烟收没；往后翻着飘下来。
export class Popper {
  static LIGHT = ["at", "gap", "rest", "x", "y", "angle", "coneFrom", "coneTo", "coneIn", "peek", "colors", "stripe", "paper", "rim", "inside", "star", "inkColor", "ribbonColors", "smokeShade", "confetti", "ribbons",
    "spread", "reach", "fall", "life", "floor", "smoke", "shake", "punch", "coverAt", "coverHold", "clear", "coverArea", "avoid", "bpm", "beat0", "bounce"];
  constructor(c, ctx) {
    this.c = Object.assign({ at: [], track: "", gap: 0.6, rest: 0, x: 0.2, y: 0.75, angle: -50, size: 0.34, toward: 0, from: 0, to: 0, coneFrom: null, coneTo: 0, peek: 0,
      colors: ["#e8425a", "#25a35c", "#ffe066", "#fff6e8", "#fb93b3", "#6cc3ec"], stripe: "#e23f55", paper: "#fff3e2", rim: "#ffb92e", inside: "#8e3242",
      star: ["#ffffff", "#ffe04d", "#ee3a45"], ink: 8, inkColor: INK, grain: 0.55, confetti: 210, ribbonColors: null, ribbons: 6, ribbonWidth: 24, spread: 78, reach: 1.15,
      fall: 0.22, life: 6, floor: 0, smoke: 6, smokeShade: "#f3d2ae", flash: 0.45, shake: 10, punch: 0.02, coverAt: 0.12, coverHold: 0.08, clear: 0.45, avoid: null, cover: 1, coverArea: [0, 1], coneIn: 0.16, part: "", cone: null, pieces: null,
      bpm: 0, beat0: 0, bounce: 0.05, depth: 0.85, seed: 7 }, c);
    const c0 = this.c, { W, H } = ctx, S = (this.S = H / 1080), r = (this.r = ctx.r);
    this.W = W; this.H = H; this.spb = c0.bpm > 0 ? 60 / c0.bpm : 0;
    this.F = ctx.F; this.cuts = c0.track === CUTS ? ctx.cuts : null;
    const th = (c0.angle * Math.PI) / 180;
    this.dir = [Math.cos(th), Math.sin(th)]; this.th = th;
    this.M = [c0.x * W, c0.y * H];
    const pic = c0.cone && ctx.images[c0.cone.src], got = inherit(this, ctx, ["pic", "cone", "mouth", "starD", "star", "shardL", "shardW", "shard", "puffD", "puff", "atlas", "tiers", "big", "strip", "wide", "cord"]);
    if (!got) this.pic = pic ? { tex: r.texture(pic, true), w: pic.width, h: pic.height, a: c0.cone.tail, k: 1 / (c0.cone.mouth[0] - c0.cone.tail[0]) } : null;
    this.L = c0.size * H * (c0.toward && !pic ? 0.62 : 1);                          // 看得见的炮筒长（朝镜头的缩短了）
    this.R = c0.size * H * (c0.toward ? 0.4 : 0.31);                        // 炮口半径
    this.rx = this.R * (c0.toward ? 0.86 : 0.34);                           // 炮口椭圆的短半径
    if (!got) { if (c0.part !== "back") this.bakeCone(); this.bakePieces(); }
    this.resolve();
  }
  // 几点炸，每一回怎么走
  resolve() {
    const c = this.c, at = Array.isArray(c.at) ? c.at.slice() : typeof c.at === "number" ? [c.at] : [], inside = (t) => t >= c.from && !(c.to > 0 && t >= c.to);
    if (this.cuts) at.push(...(this.seen = this.cuts()).filter(inside));
    else if (c.track) {
      let last = -9, shot = -1e9;
      for (const e of this.F.events(c.track, "onsets")) { if ((c.rest > 0 ? e.t - shot >= c.rest : e.t - last > c.gap) && inside(e.t)) at.push((shot = e.t)); last = e.t; }
    }
    this.shots = at.sort((a, b) => a - b).map((t, i) => this.plan(t, i));
  }
  // 炮筒、炮口、冲击星、尖角碎片、烟：各一张
  bakeCone() {
    const { r, L, R, rx, S, H } = this, c = this.c, ink = c.ink * S, g = c.grain * S, tail = 0.17;
    // 侧面看：尾巴在 (0, R)，炮口中心在 (L, R)；t 是从尾到口的几成，v 是从上到下（−1..1）。红条照炮口的弧弯、再斜一点
    const edge = (t) => R * lerp(tail, 1, t), on = (t, v) => [L * (t + 0.11 * v) - rx * t * Math.sqrt(Math.max(0, 1 - v * v)) * 0.9, R + v * edge(clamp(t + 0.11 * v))];
    const band = (t0, t1) => (q, s) => {
      const p = [];
      for (let i = 0; i <= 14; i++) p.push(on(t0, -1.25 + (2.5 * i) / 14));
      for (let i = 14; i >= 0; i--) p.push(on(t1, -1.25 + (2.5 * i) / 14));
      poly(q, p, s);
    };
    this.cone = new CrayonShape(r, { w: L + rx, h: 2 * R, q: 1.5, g, ink, seed: c.seed,
      paint: (q, s) => {
        poly(q, [[0, R - edge(0)], [L, 0], [L, 2 * R], [0, R + edge(0)]], s);
        q.beginPath(); q.ellipse(L * s, R * s, rx * s, R * s, 0, 0, TAU); q.fill();
        q.beginPath(); q.arc(0, R * s, edge(0) * s, 0, TAU); q.fill();
      },
      fills: [{ name: "stripe", paint: (q, s) => { for (const [a, b] of [[-0.1, 0.17], [0.34, 0.52], [0.69, 0.87]]) band(a, b)(q, s); } }] });
    this.mouth = new CrayonShape(r, { w: 2 * rx, h: 2 * R, q: 1.5, g, ink, seed: c.seed + 1, weave: 0.5,
      paint: (q, s) => { q.beginPath(); q.ellipse(rx * s, R * s, rx * s, R * s, 0, 0, TAU); q.fill(); },
      fills: [{ name: "hole", paint: (q, s) => { q.beginPath(); q.ellipse(rx * s, R * s, Math.max(4, rx - R * 0.15) * s, R * 0.83 * s, 0, 0, TAU); q.fill(); } },
        { name: "deep", paint: (q, s) => { q.beginPath(); q.ellipse(rx * (c.toward ? 0.86 : 0.8) * s, R * s, Math.max(3, (rx - R * 0.15) * 0.62) * s, R * 0.55 * s, 0, 0, TAU); q.fill(); } }] });
    // 冲击星：八角，三层套着，两张（炸开那帧、涨大那帧各一张）
    const D = (this.starD = (c.toward ? 0.95 : c.flash) * H);
    this.star = [0, 1].map((k) => {
      const pts = spikePts(8, 0.46, c.seed + 60 + k * 9, 0.26, 0.16), at = (z) => (q, s) => poly(q, pts.map(([x, y]) => [D / 2 + (x * z * D) / 2, D / 2 + (y * z * D) / 2]), s);
      return new CrayonShape(r, { w: D, h: D, q: 1, g, ink, seed: c.seed + 2 + k, rough: 1.4, weave: 0.9, paint: at(1), fills: [{ name: "mid", paint: at(0.74) }, { name: "core", paint: at(0.44) }] });
    });
    const sl = (this.shardL = 0.2 * H), sw = (this.shardW = 0.062 * H);
    this.shard = new CrayonShape(r, { w: sl, h: sw, q: 1.5, g, ink: ink * 0.8, seed: c.seed + 5, paint: (q, s) => poly(q, [[0, sw * 0.1], [sl, sw * 0.46], [sl * 0.03, sw * 0.9]], s) });
    const pd = (this.puffD = 0.19 * H);
    this.puff = [0, 1, 2].map((k) => new CrayonShape(r, { w: pd, h: pd, q: 1.2, g, ink, seed: c.seed + 8 + k, variants: 3,
      paint: (q, s) => {
        for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU + rnd(i, k + 3), d = pd * 0.21; q.beginPath(); q.arc((pd / 2 + Math.cos(a) * d) * s, (pd / 2 + Math.sin(a) * d) * s, pd * (0.23 + 0.05 * rnd(i, k + 9)) * s, 0, TAU); q.fill(); }
      },
      fills: [{ name: "shade", paint: (q, s) => { q.lineWidth = pd * 0.075 * s; q.beginPath(); q.arc(pd * 0.5 * s, pd * 0.47 * s, pd * 0.31 * s, 0.35, 1.75); q.stroke(); } }] }));
  }
  // 彩纸、彩带、拉绳的料，全拼在一张贴图上
  bakePieces() {
    const c = this.c, S = this.S, g = c.grain * S, A = (this.atlas = new CrayonAtlas(this.r, c.toward && c.cover ? 4096 : 3072));
    // 三档大小 [多大, 描边, 贴图倍数]；盖屏那档更大
    this.tiers = [[23, 0, 2.5], [53, 3.6, 1.5], [84, 5.4, 1.1]].map(([w, ink, q], ti) => ({ w: w * S,
      ids: (c.pieces ? PIECE_NAMES.filter((n) => c.pieces.includes(n)) : PIECE_NAMES).map((n) => [n, PIECE_NAMES.indexOf(n)]).map(([n, k]) => A.add({ w: w * S, h: w * S, q, g: g * (ti ? 0.8 : 0.6), ink: n === "flake" ? 0 : ink * S, seed: c.seed + 20 + ti * 7 + k, rough: ti ? 1 : 0.8, weave: ti ? 1 : 0, paint: PIECES[n](w * S, k) })) }));
    if (c.toward && c.cover) this.big = { w: 112 * S, ids: ["rect", "circle", "tri", "star"].map((n, k) => A.add({ w: 112 * S, h: 112 * S, q: 1, g, ink: 6 * S, seed: c.seed + 50 + k, paint: PIECES[n](112 * S, k + 3) })) };
    this.strip = A.addStrip({ len: 660 * S, w: c.ribbonWidth * S, ink: 4.6 * S, g: g * 0.8, seed: c.seed + 70 });
    if (c.toward && c.cover) this.wide = A.addStrip({ len: 760 * S, w: 52 * S, ink: 6 * S, g, q: 1, seed: c.seed + 74 });
    if (c.part !== "back") this.cord = A.addStrip({ len: 300 * S, w: 9 * S, ink: 5 * S, g: g * 0.8, seed: c.seed + 78, weave: 0, edge: 0 });
    A.build();
  }
  // 一回炸：每片彩纸、每条彩带的走法（炸开之前就全定好）
  plan(t, bi) {
    const c = this.c, { W, H, S, th } = this, [mx, my] = this.M, n = c.confetti, nc = c.colors.length;
    const R = (j, k) => rnd(bi * 7919 + j * 53 + k, c.seed);
    const bits = [], half = ((c.spread * Math.PI) / 180) / 2;
    const big = Math.min(12, Math.round(n * 0.08)), mid = Math.round((n - big) * 0.42);
    for (let j = 0; j < n; j++) {
      const tier = j < big ? 2 : j < big + mid ? 1 : 0;
      const ang = c.toward ? R(j, 0) * TAU : th + (R(j, 0) + R(j, 14) - 1) * half * 1.25, out = Math.sqrt(lerp(0.04, 1, R(j, 1)));
      const far = c.reach * H * out * (c.toward ? 0.8 : 1 - 0.3 * Math.abs(Math.sin(ang - th)) / Math.max(0.2, Math.sin(Math.min(1.5, half)))) * (tier === 2 ? 0.85 : 1);
      const p = { x: mx + Math.cos(ang) * this.R * 0.4 * (R(j, 15) - 0.5), y: my + Math.sin(ang) * this.R * 0.4 * (R(j, 16) - 0.5), dx: Math.cos(ang) * far, dy: Math.sin(ang) * far,
        p0: 0.08 + 0.28 * R(j, 2), tau: 0.055 + 0.045 * R(j, 3), vt: c.fall * H * lerp(0.75, 1.3, R(j, 4)) * [0.85, 1, 1.15][tier], sw: [(0.008 + 0.02 * R(j, 5)) * H, 2.6 + 3 * R(j, 6), R(j, 7) * TAU],
        rot: R(j, 8) * TAU, w1: (R(j, 9) - 0.5) * 14, w2: (R(j, 10) - 0.5) * 5, fl: 3 + 5 * R(j, 11), fp: R(j, 12) * TAU, tier, id: this.tiers[tier].ids[Math.floor(R(j, 13) * this.tiers[0].ids.length)],
        z: this.tiers[tier].w * lerp(0.8, 1.2, R(j, 17)), col: Math.floor(R(j, 18) * nc), ph: j % 3, back: R(j, 19) < 0.45, land: Infinity };
      if (c.floor > 0) {
        const fy = c.floor * H + (R(j, 20) - 0.5) * 0.05 * H;
        if (this.bitY(p, 30) > fy) { let lo = 0.1, hi = 30; for (let k = 0; k < 26; k++) { const m = (lo + hi) / 2; if (this.bitY(p, m) > fy && m > 0.35) hi = m; else lo = m; } p.land = hi; p.fy = fy; }
      }
      // 脸那一圈（avoid）不落中片、大片：会从那儿过的挪到人后面那层
      if (c.avoid && tier && !p.back) {
        const [ax, ay, rx, ry] = c.avoid, pad = p.z / 2;
        for (let a = 0; a < 4 && !p.back; a += 0.05) if (((p.x + p.dx * (1 - (1 - p.p0) * Math.exp(-a / p.tau)) - ax * W) / (rx * W + pad)) ** 2 + ((this.bitY(p, a) - ay * H) / (ry * H + pad)) ** 2 < 1) p.back = true;
      }
      bits.push(p);
    }
    bits.sort((a, b) => a.tier - b.tier);
    const rib = [];
    for (let j = 0; j < c.ribbons; j++) rib.push(this.planRibbon((k) => rnd(bi * 7919 + j * 131 + k, c.seed + 500), j, c.ribbons));
    const cov = c.toward && c.cover ? this.planCover(bi) : null;
    return { t, bits, rib, cov };
  }
  bitY(p, a) { return p.y + p.dy * (1 - (1 - p.p0) * Math.exp(-a / p.tau)) + p.vt * (a - 0.45 * (1 - Math.exp(-a / 0.45))); }
  // 一条彩带：头走的那道弧先算成一串点（弯着出去），身子沿着这道弧拖在后面
  planRibbon(Q, j, n) {
    const c = this.c, { H, W, th } = this, half = ((c.spread * Math.PI) / 180) / 2;
    // 朝旁边的：从炮的朝向一直排到正上方再往外 25 度，越靠外的越往外弯，整把散在外上方，不往中间那个人头上聚
    const side = Math.cos(th) >= 0 ? 1 : -1, wd = n > 1 ? (j + 0.2 + 0.6 * Q(0)) / n : 0.5, up = -TAU / 4 - side * 0.44;
    const a0 = c.toward ? ((j + Q(0) * 0.7) / n) * TAU : lerp(th, up, 0.12 + 0.88 * wd);
    const far = (c.toward ? 1.45 : c.reach * lerp(0.72, 1.12, Q(1))) * H, bend = (c.toward ? (Q(2) - 0.5) * 1.6 : side * lerp(0.4, -0.9, wd) + (Q(2) - 0.5) * 0.3) , K = 48;
    // 朝镜头的头一两帧彩带先窜出来：会横过脸（avoid）的转开，换个方向
    const lay = (a1) => { let x = this.M[0], y = this.M[1]; const P = [[x, y]]; for (let i = 1; i <= K; i++) { const a = a1 + bend * Math.pow(i / K, 1.4); x += (Math.cos(a) * far) / K; y += (Math.sin(a) * far) / K; P.push([x, y]); } return P; };
    const A = c.avoid, hits = (P) => A && P.some(([x, y], i) => i < K * 0.75 && ((x - A[0] * W) / ((A[2] + 0.07) * W)) ** 2 + ((y - A[1] * H) / ((A[3] + 0.1) * H)) ** 2 < 1);
    let path = lay(a0);
    if (c.toward) for (let k = 1; k < 20 && hits(path); k++) path = lay(a0 + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.32);
    return { path, K, far, len: lerp(0.62, 0.85, Q(3)), turns: lerp(4.6, 6, Q(4)), ph: Q(5) * TAU, amp: lerp(0.046, 0.058, Q(6)) * H * (c.toward ? 1.7 : 1), om: lerp(3, 6, Q(7)) * (Q(8) < 0.5 ? -1 : 1), tau: lerp(0.1, 0.15, Q(9)),
      vt: c.fall * H * lerp(1.7, 2.4, Q(10)), sag: Q(11) * TAU, col: Math.floor(((j + Q(12) * 0.9) / n) * 12) % (c.ribbonColors || c.colors).length, back: true, ph3: j % 3 };
  }
  // 盖屏：一格一片铺两层半（隔行错半格、每片再随机挪一点；上面那半层大小不一）。每片从炮口往自己那格飞，一片片差不多快，
  // 所以是一个圆往外推；far 是自己那格离炮口多远
  planCover() {
    const c = this.c, { W, H, S } = this, [mx, my] = this.M, out = [];
    const R = (j, k) => rnd(j * 61 + k, c.seed + 900);
    let j = 0;
    for (let lay = 0; lay < 3; lay++) {
      const cs = (lay < 2 ? 68 : 104) * S;
      for (let iy = -1; iy * cs < H + cs * 1.5; iy++) for (let ix = -1; ix * cs < W + cs * 1.5; ix++, j++) {
        const tx = (ix + (iy % 2 ? 0.5 : 0) + lay * 0.33 + (R(j, 0) - 0.5) * 0.7) * cs, ty = (iy + lay * 0.5 + (R(j, 1) - 0.5) * 0.7) * cs, pick = R(j, 2);
        if (tx < c.coverArea[0] * W - cs || tx > c.coverArea[1] * W + cs) continue;
        out.push({ mx: mx + (R(j, 11) - 0.5) * this.R, my: my + (R(j, 12) - 0.5) * this.R, tx, ty, far: Math.hypot(tx - mx, ty - my), id: this.big.ids[pick < 0.46 ? 0 : pick < 0.74 ? 1 : pick < 0.88 ? 2 : 3],
          z: this.big.w * (lay < 2 ? lerp(0.84, 1.12, R(j, 3)) : lerp(0.45, 1.1, R(j, 3))), rot: R(j, 4) * TAU, w: (R(j, 5) - 0.5) * 9, fl: 5 + 7 * R(j, 6), col: Math.floor(R(j, 7) * c.colors.length), ph: j % 3,
          v: lerp(0.8, 1.25, R(j, 8)), dl: 0.08 * R(j, 9), g: lerp(0.85, 1.3, R(j, 10)), top: lay === 2 ? R(j, 13) < 0.5 : R(j, 13) < 0.1 });
      }
    }
    // 打乱先后，一层层压着的次序跟位置无关；top 的画在彩带上面
    this.reachAll = Math.max(...out.map((p) => p.far));
    return out.map((p, i) => [(p.top ? 9 : 0) + rnd(i, c.seed + 901), p]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  }
  dispose() {
    if (this.lent) return;
    for (const s of [this.cone, this.mouth, this.shard, ...(this.star || []), ...(this.puff || [])]) if (s) s.dispose();
    this.atlas.dispose(); if (this.pic) this.r.deleteTexture(this.pic.tex);
  }
  last(t) { let q = null; for (const s of this.shots) if (s.t <= t + 1e-4) q = s; return q; }
  next(t) { return this.shots.find((s) => s.t > t + 1e-4) || null; }
  on(t) { const c = this.c; return t >= c.from && !(c.to > 0 && t >= c.to - 1e-6); }
  // 炸的时候整个画面跟着一顿：往后坐的方向先推一下再回，外加一小下推近
  pre(f) {
    if (this.cuts && this.cuts() !== this.seen) this.resolve();
    const c = this.c, q = this.last(f.t);
    if (!q || c.part === "back" || !this.on(f.t)) return;
    const k = (f.t - q.t) * 30;
    if (k > 9) return;
    const m = c.shake * this.S * keyed([[0, 0.25], [1, -1], [2, 0.65], [3, -0.4], [4, 0.2], [6, 0]], k);
    f.cam.x += this.dir[0] * m; f.cam.y += (c.toward ? 1 : this.dir[1]) * m;
    f.cam.zoom += c.punch * keyed([[0, 1], [1, 1.2], [4, 0.3], [9, 0]], k);
  }
  draw(f) {
    const { r, t } = f, c = this.c;
    if (!this.on(t)) return;
    const cols = c.colors.map((v) => flatCol(f, v)), ink = flatCol(f, c.inkColor);
    r.setXf(f.xf(c.depth));
    if (c.part !== "back") this.drawCone(f, ink);
    for (const q of this.shots) {
      const a = t - q.t + 1e-4;
      if (a < 0 || (a > c.life && !(c.floor > 0))) continue;
      const front = c.toward && a < FR;   // 朝镜头的头一帧星在最前面，下一帧彩纸再冲过来
      if (c.part !== "back") { this.drawSmoke(f, a, ink); if (!front) this.drawStar(f, a, ink); }
      if (q.cov) this.drawCover(f, q, a, cols, ink, false);
      this.drawRibbons(f, q, a, cols, ink);
      if (q.cov) this.drawCover(f, q, a, cols, ink, true);
      this.drawBits(f, q, a, cols, ink);
      if (front && c.part !== "back") this.drawStar(f, a, ink);
    }
  }
  drawCone(f, ink) {
    const { t, F } = f, c = this.c, { dir, th, L, R, rx, S, H } = this;
    if ((c.coneFrom != null && t < c.coneFrom) || (c.coneTo > 0 && t >= c.coneTo - 1e-6)) return;
    const prev = this.last(t), next = this.next(t), fr = Math.floor(t * 30 + 1e-4), soon = next && next.t - t <= 0.75, still = prev && t - prev.t < 1.5;
    if (c.peek && !soon && !still) return;
    let sx = 1, off = 0, jx = 0, jy = 0, jr = 0, taut = 0, loose = 0;
    if (prev) {
      const k = (t - prev.t) * 30;
      sx = keyed([[0, 1.2], [1, 0.93], [2, 1.07], [3, 0.98], [4.5, 1.02], [6.5, 1]], k); off = keyed([[0, 0.05], [1, -0.06], [2, -0.02], [3, 0.012], [5, 0]], k);
      loose = clamp((t - prev.t) / 0.1);
      if (k > 7) sx += c.bounce * beatArc(F, "", this.spb, c.beat0, t)[0];
    }
    if (next && next.t - t < 6.5 * FR) {   // 炸之前六帧：往后缩、绷紧、乱抖
      const u = clamp((6.5 * FR - (next.t - t)) / (3 * FR)), m = 4 * S * u;
      sx = lerp(sx, 0.85, smooth(u)); off -= 0.03 * u; taut = u;
      jx = (rnd(fr, 11) - 0.5) * 2 * m; jy = (rnd(fr, 12) - 0.5) * 2 * m; jr = (rnd(fr, 13) - 0.5) * 0.05 * u;
    }
    let slide = 0;
    if (c.coneFrom != null) slide = 1 - backOut((t - c.coneFrom) / c.coneIn);   // 顺着自己的朝向从后面伸进来
    else if (c.peek) slide = still ? (soon ? 0 : smooth((t - prev.t - 1.15) / 0.35)) : 1 - backOut((t - next.t + 0.75) / 0.2);
    const Lx = L * sx, sy = 1 + (1 - sx) * 0.45, a = th + jr, d = [Math.cos(a), Math.sin(a)], n = [-d[1], d[0]];
    const T = [this.M[0] - dir[0] * L * (1 - off + slide * 1.6) + jx, this.M[1] - dir[1] * L * (1 - off + slide * 1.6) + jy], v = boilAt(t);
    // 拉绳：平时垂着，拉的时候绷直，松开以后甩两下
    if (!c.toward) {
      const len = 0.34 * L * (1 + 0.18 * taut), sag = (1 - taut) * (0.16 + 0.1 * (prev ? Math.exp(-(t - prev.t) / 0.25) * Math.sin((t - prev.t) * 22) : 0)) * L, w = 9 * S, P = [];
      const at = (s) => ({ x: T[0] - d[0] * len * s, y: T[1] - d[1] * len * s + sag * s * s, w });
      for (let i = 0; i <= 8; i++) P.push(at(i / 8));
      const e = P[8], e0 = P[7], ux = e.x - e0.x, uy = e.y - e0.y, ul = Math.hypot(ux, uy) || 1, rr = 0.062 * L, cx = e.x + (ux / ul) * rr, cy = e.y + (uy / ul) * rr, th0 = Math.atan2(-uy, -ux), ring = [];
      for (let i = 0; i <= 16; i++) { const b = th0 + (i / 16) * TAU; ring.push({ x: cx + Math.cos(b) * rr, y: cy + Math.sin(b) * rr, w }); }
      const pc = flatCol(f, c.paper);
      this.atlas.drawStrip(this.cord, v, P, [pc, pc, pc], ink); this.atlas.drawStrip(this.cord, v, ring, [pc, pc, pc], ink);
    }
    if (this.pic) {
      const p = this.pic, k = p.k * L, fl = d[0] < 0 ? -1 : 1, ox = (p.w / 2 - p.a[0]) * k * sx, oy = (p.h / 2 - p.a[1]) * k * sy * fl, r = this.r;
      r.flush(); r.boil = { amp: (1.5 * S) / k, cell: (34 * S) / k, k: Math.floor(t * 4 + 1e-6) % 5, still: null };
      r.quad(p.tex, "alpha", T[0] + d[0] * ox + n[0] * oy, T[1] + d[1] * ox + n[1] * oy, p.w * k * sx, p.h * k * sy, a, [1, 1, 1, 1], 0, fl < 0 ? [0, 1, 1, 0] : [0, 0, 1, 1]);
      r.flush(); r.boil = null;
      return;
    }
    const w = (L + rx) * sx, h = 2 * R * sy, m = [T[0] + d[0] * Lx, T[1] + d[1] * Lx];
    this.cone.draw(v, T[0] + d[0] * w / 2, T[1] + d[1] * w / 2, w, h, a, flatCol(f, c.paper), ink, { stripe: flatCol(f, c.stripe) });
    this.mouth.draw(boilAt(t, 1), m[0], m[1], 2 * rx * sx, h, a, flatCol(f, c.rim), ink, { hole: flatCol(f, c.inside), deep: shade(flatCol(f, c.inside), 0.35) });
  }
  drawStar(f, a, ink) {
    const c = this.c, k = a * 30, D = this.starD, [w, y, e] = c.star.map((v) => flatCol(f, v)), x = this.M[0] + this.dir[0] * D * (c.toward ? 0 : 0.16), yy = this.M[1] + this.dir[1] * D * (c.toward ? 0 : 0.16);
    if (k < 1) this.star[0].draw(0, x, yy, D, D, this.th, e, ink, { mid: y, core: w });
    else if (k < 2) this.star[1].draw(1, x, yy, D * 1.34, D * 1.34, this.th + 0.42, w, ink, { mid: y, core: e });
    else if (k < 6) {   // 裂成八片尖角往外飞，一边飞一边变短
      const u = (k - 1.6) / 4.4;
      for (let i = 0; i < 8; i++) {
        const b = this.th + 0.42 + (i / 8) * TAU + (rnd(i, c.seed + 3) - 0.5) * 0.3, d = D * (0.62 + 0.62 * (1 - (1 - u) * (1 - u)) * lerp(0.75, 1.2, rnd(i, c.seed + 4))), z = (1 - u * u) * lerp(0.8, 1.25, rnd(i, c.seed + 5));
        const sx = x + Math.cos(b) * d, sy = yy + Math.sin(b) * d, A = c.avoid;
        if (A && ((sx - A[0] * this.W) / (A[2] * this.W + this.shardL / 2)) ** 2 + ((sy - A[1] * this.H) / (A[3] * this.H + this.shardL / 2)) ** 2 < 1) continue;   // 飞过脸的那片不画
        this.shard.draw(boilAt(f.t, i), sx, sy, this.shardL * z, this.shardW * Math.sqrt(z), b, [y, w, e][i % 3], ink);
      }
    }
  }
  // 圆烟：先贴全部的描边、再贴全部的填色，几团就连成一朵
  drawSmoke(f, a, ink) {
    const c = this.c, k = a * 30;
    if (k < 1 || k > 13 || !(c.smoke > 0)) return;
    const n = c.toward ? c.smoke + 4 : c.smoke, col = flatCol(f, c.paper), warm = flatCol(f, c.smokeShade), all = [];
    for (let i = 0; i < n; i++) {
      const R = (q) => rnd(i * 17 + q, c.seed + 300), born = 0.9 + R(0) * 0.9, u = k - born;
      if (u < 0) continue;
      const z = Math.min(backOut((u + 0.5) / 2.2), 1) * (u > 3.5 ? 1 - smooth((u - 3.5) / lerp(4, 7.5, R(1))) : 1) * lerp(0.7, 1.15, R(2)) * (c.toward ? 1.7 : 1);
      if (z < 0.06) continue;
      const b = c.toward ? (i / n) * TAU + R(3) : this.th + ((i + 0.5) / n * 2 - 1) * 1.15 + (R(3) - 0.5) * 0.3, d = (c.toward ? 0.3 : 0.13) * this.H * lerp(0.6, 1.25, R(4)) * (1 - Math.exp(-u / 2.2));
      all.push([this.puff[i % 3], boilAt(f.t, i), this.M[0] + Math.cos(b) * d, this.M[1] + Math.sin(b) * d - 0.004 * this.H * u, this.puffD * z, R(5) * TAU + u * 0.04]);
    }
    for (const [P, v, x, y, z, ro] of all) P.layer("ink", v, x, y, z, z, ro, ink);
    for (const [P, v, x, y, z, ro] of all) { P.layer("body", v, x, y, z, z, ro, col); P.layer("shade", v, x, y, z, z, 0, warm); }
  }
  drawBits(f, q, a, cols, ink) {
    const { W, H, t } = f, A = this.atlas, part = this.c.part, out = 60 * this.S;
    for (const p of q.bits) {
      if (part && (part === "back") !== p.back) continue;
      const down = a >= p.land, b = down ? p.land : a, e = 1 - (1 - p.p0) * Math.exp(-b / p.tau);
      const x = p.x + p.dx * e + p.sw[0] * Math.min(1, b / 0.8) * Math.sin(p.sw[1] * b + p.sw[2]), y = down ? p.fy : this.bitY(p, b);
      if (y > H + out || x < -out || x > W + out) continue;
      const rot = p.rot + p.w1 * (1 - Math.exp(-b / 0.22)) + p.w2 * b, cs = Math.cos(p.fl * b + p.fp), back = cs < 0, col = cols[p.col];
      const wd = p.z * (down ? 1 : Math.max(0.36, Math.abs(cs))), ht = p.z * (down ? 0.42 : 1), z = Math.min(1, 0.65 + a * 10);
      A.draw(p.id, boilAt(t, p.ph), x, y, wd * z, ht * z, down ? 0.25 * Math.sin(rot) : rot, back && !down ? backOf(col) : col, p.tier ? ink : null, p.tier > 0);
    }
  }
  drawRibbons(f, q, a, cols, ink) {
    const { H, W, t } = f, c = this.c, S = this.S, n = 150, part = c.part, cover = !!q.cov, tc = c.coverAt + c.coverHold;
    for (const b of q.rib) {
      if (part && (part === "back") !== b.back) continue;
      const tau = cover ? 0.045 : b.tau, head = 1 - 0.86 * Math.exp(-a / tau), pts = [], open = clamp(0.25 + a / (cover ? 0.08 : 0.22)), w0 = (cover ? 52 : c.ribbonWidth) * S;
      const a1 = Math.max(0, a - 0.1), drop = b.vt * (a1 - 0.4 * (1 - Math.exp(-a1 / 0.4))), loose = smooth((a - 0.15) / 0.9), fc = cover && a > tc ? 11 * H * (a - tc) * (a - tc) : 0;
      let seen = false;
      for (let i = 0; i <= n; i++) {
        const s = 1 - i / n, u = head - s * b.len;   // s：0 头、1 尾；从尾画到头
        if (u < 0) continue;
        const k = u * b.K, i0 = Math.min(b.K - 1, Math.floor(k)), k1 = k - i0, P = b.path[i0], P1 = b.path[i0 + 1];
        const tx = P1[0] - P[0], ty = P1[1] - P[1], tl = Math.hypot(tx, ty) || 1, ux = tx / tl, uy = ty / tl;
        const am = b.amp * lerp(0.42, 1.1, Math.pow(s, 0.8)) * open * (1 + 0.25 * loose), an = TAU * b.turns * s + b.ph + b.om * a, sn = Math.sin(an), cn = Math.cos(an);
        let x = P[0] + tx * k1 - uy * am * cn + ux * am * sn, y = P[1] + ty * k1 + ux * am * cn + uy * am * sn;
        // 到顶以后整条软下来：每一处落得有快有慢，横着慢慢荡
        y += drop * (1 + 0.28 * Math.sin(s * 4.2 + b.sag) + 0.12 * s) + fc * (1 + 0.2 * Math.sin(s * 5 + b.sag)); x += loose * 0.022 * H * Math.sin(1.8 * a + s * 4 + b.sag);
        if (y < H + 40 * S && y > -200 * S) seen = true;
        pts.push({ x, y, w: w0 * (0.62 + 0.38 * Math.abs(cn)), back: cn < 0 });
      }
      if (!seen || pts.length < 3) continue;
      const col = c.ribbonColors ? flatCol(f, c.ribbonColors[b.col]) : cols[b.col];
      this.atlas.drawStrip(cover ? this.wide : this.strip, boilAt(t, b.ph3), pts, [col, backOf(col, 0.24), tint(col, 0.42)], ink);
    }
  }
  drawCover(f, q, a, cols, ink, top) {
    const c = this.c, { H, t } = f, A = this.atlas, tc = c.coverAt + c.coverHold, T = Math.max(0.12, c.clear - 0.08), v0 = 0.9 * H, G = (2 * (1.14 * H - v0 * T)) / (T * T);
    if (a > tc + c.clear + 0.25) return;
    // 往外推的圆：coverAt 那一刻最慢的那些也到了画面最远的角
    const u = clamp((a + 0.012) / (c.coverAt * 1.2 + 0.012)), F = (this.reachAll / 0.8) * (0.3 * u + 0.7 * u * u * (2 - u)), push = 1 + 0.1 * clamp((a - c.coverAt * 0.6) / 0.25);
    for (const p of q.cov) {
      if (p.top !== top) continue;
      const go = F * p.v, e = p.far > 1 ? Math.min(1, go / p.far) : 1, b = Math.max(0, a - tc - p.dl);
      const [mx, my] = this.M, x0 = p.mx + (p.tx - p.mx) * e, y0 = p.my + (p.ty - p.my) * e;
      const x = mx + (x0 - mx) * push, y = my + (y0 - my) * push + (b > 0 ? v0 * b + 0.5 * G * p.g * b * b : 0);
      if (y > H + 90 * this.S || y < -90 * this.S) continue;
      const cs = b > 0 ? Math.cos(p.fl * b) : 1, z = p.z * (0.25 + 0.75 * Math.min(1, u * 1.15)) * push, col = cols[p.col];
      A.draw(p.id, boilAt(t, p.ph), x, y, z * Math.max(0.25, Math.abs(cs)), z, p.rot + p.w * (a * 0.9 + b), cs < 0 ? backOf(col) : col, ink);
    }
  }
}

// ---------------------------------------------------------------- 放射底
// 满屏一个颜色加放射条（同色系深浅两档），条的边是毛的，慢慢转；上面盖一层网格布的浅纹（钉在画面上，不跟着条转）。
//   color 底色；color2 条的颜色（不写照底色浅一档）；rays 几根条（0 只要平底）；cx、cy 从画面哪里放射；turn 一秒转几度；
//   floor：[从画面多高起, 颜色, 描边颜色]，下面一截地板（墙和地）
//   keys：一拍一换颜色，[{ t, color, color2, rays, cx, cy, floor }]，到点直接切，没写的照上面；from、to 从几点到几点
export class CrayonBg {
  static LIGHT = [];   // 条、浅纹本来就记着份数共用，先建后拆就接得上
  constructor(c, ctx) {
    this.c = Object.assign({ color: "bg", color2: "", rays: 14, cx: 0.5, cy: 0.52, turn: 9, keys: [], floor: null, from: 0, to: 0, weave: 1, grain: 0.85, depth: 0.4, seed: 5 }, c);
    const c0 = this.c, { W, H } = ctx;
    this.r = ctx.r;
    this.keys = (c0.keys || []).slice().sort((a, b) => a.t - b.t);
    this.L = Math.hypot(W, H) * 1.05;
    this.wedges = new Map();
    for (const n of new Set([c0.rays, ...this.keys.map((k) => k.rays ?? c0.rays)])) if (n > 0) this.wedges.set(n, this.wedge(n, H));
    const fl = [c0.floor, ...this.keys.map((k) => k.floor)].find((q) => q);
    if (fl) { const w = W * 1.1, h = H * 1.1; this.ground = CrayonShape.of(this.r, ["ground", w, h, c0.grain, c0.seed].join("|"), () => Object.assign(new CrayonShape(this.r, { w, h, q: 0.6, g: c0.grain * (H / 1080), ink: 8 * (H / 1080), seed: c0.seed + 9, rough: 1.4, weave: 0, paint: (q, s) => q.fillRect(-w * s, 0, w * 3 * s, h * 2 * s) }), { w, h })); }
    this.sheets = c0.weave > 0 ? weaveSheets(this.r, W, H, { g: c0.grain * (H / 1080), seed: c0.seed, amount: c0.weave }) : [];
  }
  wedge(n, H) {   // 一根条：尖在左边正中、往右张开。贴图按画面的一半大烘，条很大、边上的毛刺也看得见
    const L = this.L, w = 2 * L * Math.tan(Math.PI / (2 * n));
    return CrayonShape.of(this.r, ["wedge", L, H, n, this.c.grain, this.c.seed].join("|"), () => Object.assign(new CrayonShape(this.r, { w: L, h: w, q: 0.7, g: this.c.grain * (H / 1080), ink: 0, seed: this.c.seed + n, rough: 2.4, weave: 0, paint: (q, s) => poly(q, [[0, w / 2], [L, 0], [L, w]], s) }), { h: w }));
  }
  dispose() { for (const w of this.wedges.values()) w.dispose(); if (this.ground) this.ground.dispose(); for (const t of this.sheets) this.r.deleteTexture(t); }
  at(t) {
    const c = this.c;
    let q = null;
    for (const k of this.keys) if (k.t <= t + 1e-6) q = k; else break;
    return q ? { ...c, color2: "", floor: null, ...Object.fromEntries(Object.entries(q).filter(([, v]) => v != null)) } : c;
  }
  draw(f) {
    const { r, W, H, t } = f, c = this.c;
    if (t < c.from || (c.to > 0 && t >= c.to - 1e-6)) return;
    const q = this.at(t), a = flatCol(f, q.color), b = q.color2 ? flatCol(f, q.color2) : tint(a, 0.24), m = 1.06, v = boilAt(t);
    r.setXf(f.xf(c.depth));
    r.quad(r.white, "alpha", W / 2, H / 2, W * m, H * m, 0, [a[0], a[1], a[2], 1], 0);
    const S = this.wedges.get(q.rays), x = q.cx * W, y = q.cy * H;
    if (S) for (let i = 0; i < q.rays; i++) {
      const th = ((q.turn * t) / 360 + i / q.rays) * TAU;
      S.layer("body", (v + i) % 3, x + (Math.cos(th) * this.L) / 2, y + (Math.sin(th) * this.L) / 2, this.L, S.h, th, b);
    }
    if (q.floor && this.ground) { const G = this.ground, y = q.floor[0] * H + G.h / 2, fc = flatCol(f, q.floor[1]); G.layer("ink", v, W / 2, y, G.w, G.h, 0, flatCol(f, q.floor[2] || INK)); G.layer("body", v, W / 2, y, G.w, G.h, 0, fc); }
    if (this.sheets.length) r.quad(this.sheets[v], "alpha", W / 2, H / 2, W * m, H * m, 0, [1, 1, 1, 1], 0);
  }
}

// ---------------------------------------------------------------- 冲击星（人背后那颗）
// 手画的尖角框，长短不齐，两层套着、各转各的。到点那一帧就是满的，下一帧冲过一成，两帧落回来，之后每拍胀一下。
//   items：[{ t, to, x, y, size（占画面高）, colors: [外层, 里层], spikes, rot, seed }]，没写的照块上的；to 到点硬切（不写到下一条）；
//     块上的 from 写了，比它早的那条等到 from 才出来
export class CrayonBurst {
  static LIGHT = [];   // 同上
  constructor(c, ctx) {
    this.c = Object.assign({ items: [], x: 0.5, y: 0.5, size: 0.9, colors: ["#fff3e2", "#ff8f5a"], spikes: 14, turn: 14, swell: 0.05, bpm: 0, beat0: 0, track: "", ink: 9, inkColor: INK, grain: 0.7, depth: 0.7, seed: 3, from: 0, to: 0 }, c);
    const c0 = this.c, S = ctx.H / 1080;
    this.r = ctx.r; this.spb = c0.bpm > 0 ? 60 / c0.bpm : 0;
    this.items = (c0.items || []).map((q) => ({ ...c0, ...q, t: Math.max(q.t, c0.from) })).sort((a, b) => a.t - b.t);
    this.items.forEach((q, i) => { if (!(q.to > 0)) q.to = i + 1 < this.items.length ? this.items[i + 1].t : 1e9; });
    this.shapes = new Map();
    for (const q of this.items) {
      const D = q.size * ctx.H, key = (q.key = [Math.round(D), q.spikes, q.seed].join("|"));
      if (this.shapes.has(key)) continue;
      const one = (k, z, inner) => {
        const d = D * z, pts = spikePts(q.spikes, inner, q.seed * 13 + k * 7, 0.12, 0.2);
        return CrayonShape.of(this.r, ["burst", d, S, q.spikes, inner, q.seed, k, q.grain, c0.ink].join("|"), () => Object.assign(new CrayonShape(this.r, { w: d, h: d, q: 1, g: q.grain * S, ink: c0.ink * S * (k ? 0.85 : 1), seed: q.seed + k * 3, rough: 1.2, paint: (g, s) => poly(g, pts.map(([x, y]) => [d / 2 + (x * d) / 2, d / 2 + (y * d) / 2]), s) }), { d }));
      };
      this.shapes.set(key, [one(0, 1, 0.62), one(1, 0.74, 0.62)]);
    }
  }
  dispose() { for (const p of this.shapes.values()) for (const s of p) s.dispose(); }
  draw(f) {
    const { r, W, H, t, F } = f, c = this.c;
    let q = null;
    for (const k of this.items) if (k.t <= t + 1e-6 && t < k.to - 1e-6) q = k;
    if (!q) return;
    const age = t - q.t, z = keyed([[0, 1], [1, 1.1], [3, 0.985], [5, 1]], age * 30) * (1 + (age > 0.2 ? c.swell * beatArc(F, c.track, this.spb, c.beat0, t)[0] : 0));
    const [A, B] = this.shapes.get(q.key), ink = flatCol(f, c.inkColor), rot = ((q.rot || 0) * Math.PI) / 180, w = (c.turn * Math.PI) / 180;
    r.setXf(f.xf(c.depth));
    A.draw(boilAt(t), q.x * W, q.y * H, A.d * z, A.d * z, rot + w * age, flatCol(f, q.colors[0]), ink);
    B.draw(boilAt(t, 1), q.x * W, q.y * H, B.d * z * z, B.d * z * z, rot + 0.2 - w * 1.4 * age, flatCol(f, q.colors[1] || q.colors[0]), ink);
  }
}

// ---------------------------------------------------------------- 画纸
// 钉在墙上的一张大画纸，一页一页换：到点用粗蜡笔把下一页涂出来（wipe 秒）。
//   x、y 纸的中心，w、h 多宽多高（占画面宽、高），rot 歪几度；paper 纸的颜色，ink 描边；pins 上面两角的图钉（0 不要）；
//   pages：[{ t, src, fit, texts }]，t 几点换成这一页（头一页写它几点出现），src 画（按 fit 占纸的几成居中摆，透明底、白底都行），
//     texts：[{ text, x, y, size, color, edge, edgeWidth, font, rot }]，x、y 占纸的宽、高，size 占纸高，蜡笔手感；
//   sway、swayPeriod、jolt：拿在手里的那种晃，换页时一抖；hands：{ src, size, y, out, leave, top, raw }，两边从后面捏着纸边的手（一张手指朝下的图；已经是蜡笔的写 raw: 1，原样用，不再转一遍），leave 几点松手、换成一只扒着上沿（top）
//   页上还能写 stars（[[x, y, 多大, 颜色]]，一笔画的小星）；keys：[{ t, x, y, w, glide }]，到点挪到、放大到（glide 秒里缓过去，不写直接切；w 写了 h 照比例跟着）；from、to 从几点到几点
export class CrayonSheet {
  constructor(c, ctx) {
    this.c = Object.assign({ x: 0.66, y: 0.53, w: 0.5, h: 0.72, rot: 1.2, paper: "#fffaf0", ink: 9, inkColor: INK, pages: [], keys: [], wipe: 0.3, font: "", from: 0, to: 0, pins: 1, sway: 0, swayPeriod: 3, jolt: 0, hands: null, grain: 0.7, depth: 0.7, seed: 4 }, c);
    const c0 = this.c, { W, H } = ctx, S = H / 1080, r = (this.r = ctx.r); this.H = H;
    const w = (this.pw = c0.w * W), h = (this.ph = c0.h * H);
    this.frame = new CrayonShape(r, { w, h, q: 1, g: c0.grain * S, ink: c0.ink * S, seed: c0.seed, weave: 0.7, wobble: 1.3,
      paint: (q, s) => poly(q, [[w * 0.004, h * 0.006], [w * 0.996, 0], [w, h * 0.994], [0, h]], s) });
    const pd = (this.pin = 0.03 * H);
    this.pinShape = c0.pins ? new CrayonShape(r, { w: pd, h: pd, q: 2, g: 0.5 * S, ink: c0.ink * S * 0.7, seed: 6, paint: (q, s) => { q.beginPath(); q.arc((pd / 2) * s, (pd / 2) * s, (pd / 2) * s, 0, TAU); q.fill(); } }) : null;
    this.pages = (c0.pages || []).slice().sort((a, b) => a.t - b.t).map((p, i) => ({ t: p.t, tex: r.texture(this.page(p, i, w, h, S, ctx.images[p.src]), true) }));
    this.keys = (c0.keys || []).slice().sort((a, b) => a.t - b.t);
    const hd = c0.hands && ctx.images[c0.hands.src];
    if (hd) { const M = c0.hands.raw ? hd : crayonize(hd, { ink: [100 / 255, 37 / 255, 30 / 255], seed: 3, scale: c0.hands.scale || 1.4 }).canvas; this.hand = { tex: r.texture(M, true), k: M.width / M.height }; }
  }
  // 一页画成一张图：只有画和字，纸在底下另画，透明的地方露纸
  page(p, i, w, h, S, img) {
    const c = this.c, cv = document.createElement("canvas"), k = 1.25;   // 推近也不糊
    cv.width = Math.round(w * k); cv.height = Math.round(h * k);
    const g = cv.getContext("2d");
    if (img) {
      img = this.whiten(img, p.crop);
      const z = (p.fit ?? 0.86) * Math.min(cv.width / img.width, cv.height / img.height), iw = img.width * z, ih = img.height * z;
      g.imageSmoothingQuality = "high";
      g.drawImage(img, (p.px ?? 0.5) * cv.width - iw / 2, (p.py ?? 0.5) * cv.height - ih / 2, iw, ih);
    }
    // 手画的小星（stars：[[x, y, 多大（占纸高）, 颜色, 歪几度]]）：一笔画五角星，跟涂鸦一样的粗线
    for (const [j, [sx, sy, z, col, ro]] of (p.stars || []).entries()) {
      const d = Math.ceil(z * cv.height * 1.3), L = bakeGlyph({ w: d, h: d, g: c.grain * S * 0.9, rough: 1.6, weave: 0, seed: j + 3, paint: (m) => { m.lineWidth = d * 0.085; m.lineJoin = "round"; m.beginPath(); for (let i = 0; i < 6; i++) { const a = -TAU / 4 + (i * 2 * TAU) / 5 + ((ro || 0) * Math.PI) / 180, rr = d * (0.37 + 0.03 * rnd(i, j)); m[i ? "lineTo" : "moveTo"](d / 2 + Math.cos(a) * rr, d / 2 + Math.sin(a) * rr); } m.stroke(); } })[0];
      const one = document.createElement("canvas"); one.width = one.height = d;
      const o = one.getContext("2d"), im = o.createImageData(d, d), F = [1, 3, 5].map((a) => parseInt(col.slice(a, a + 2), 16));
      for (let n = 0; n < d * d; n++) { im.data[n * 4] = F[0]; im.data[n * 4 + 1] = F[1]; im.data[n * 4 + 2] = F[2]; im.data[n * 4 + 3] = L.fill[n] * 255; }
      o.putImageData(im, 0, 0); g.drawImage(one, sx * cv.width - d / 2, sy * cv.height - d / 2);
    }
    for (const [j, q] of (p.texts || []).entries()) {
      const px = Math.max(10 * S, q.size * cv.height), ew = (q.edge ? q.edgeWidth ?? 0.12 : 0) * px, fs = `${px}px "${q.font || c.font}", "Microsoft YaHei", "PingFang SC", sans-serif`;
      g.font = fs;
      const tw = Math.ceil(g.measureText(q.text).width + ew * 2 + px * 0.3), th = Math.ceil(px * 1.4 + ew * 2);
      const L = bakeGlyph({ w: tw, h: th, edge: ew, g: c.grain * S * k * Math.min(1, 0.45 + px / (260 * S)), seed: i * 5 + j + 2, paint: (m) => { m.font = fs; m.textAlign = "center"; m.textBaseline = "middle"; m.fillText(q.text, tw / 2, th / 2); } })[0];
      const one = document.createElement("canvas"); one.width = tw; one.height = th;
      const o = one.getContext("2d"), im = o.createImageData(tw, th), hex = (v) => [1, 3, 5].map((a) => parseInt(v.slice(a, a + 2), 16)), F = hex(q.color || c.inkColor), E = q.edge ? hex(q.edge) : null;
      for (let n = 0; n < tw * th; n++) {
        const f = L.fill[n], e = E ? Math.max(L.sil[n], f) : f, u = L.weave ? L.weave[n] : 0;
        for (let a = 0; a < 3; a++) { const top = F[a] + (255 - F[a]) * u; im.data[n * 4 + a] = E ? E[a] + (top - E[a]) * f : top; }
        im.data[n * 4 + 3] = e * 255;
      }
      o.putImageData(im, 0, 0);
      g.save(); g.translate(q.x * cv.width, q.y * cv.height); g.rotate(((q.rot || 0) * Math.PI) / 180); g.drawImage(one, -tw / 2, -th / 2); g.restore();
    }
    return cv;
  }
  // 裁出 crop（[左, 上, 右, 下]，占图的几成）那块；白底、灰白底的画把底提到纯白再抠成透明，贴在纸上看不出一个方框
  whiten(img, crop) {
    const [a, b, c, d] = crop || [0, 0, 1, 1], x = Math.round(a * img.width), y = Math.round(b * img.height), w = Math.round(c * img.width) - x, h = Math.round(d * img.height) - y;
    const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
    const q = cv.getContext("2d", { willReadFrequently: true }); q.drawImage(img, x, y, w, h, 0, 0, w, h);
    const im = q.getImageData(0, 0, w, h), p = im.data, hist = [0, 1, 2].map(() => new Uint32Array(256));
    if (p[3] < 250) return cv;
    for (let i = 0; i < p.length; i += 4) if (p[i] > 190 && p[i + 1] > 190 && p[i + 2] > 190) for (let k = 0; k < 3; k++) hist[k][p[i + k]]++;
    const lv = hist.map((H) => { const n = H.reduce((s, v) => s + v, 0); let s = 0; for (let v = 0; v < 256; v++) { s += H[v]; if (s >= n * 0.3) return Math.max(200, v); } return 255; });
    for (let i = 0; i < p.length; i += 4) {   // 提白以后，白的那部分变透明，底下的纸自己透上来
      const c3 = [0, 1, 2].map((k) => Math.min(1, p[i + k] / lv[k])), al = 1 - Math.min(...c3);
      for (let k = 0; k < 3; k++) p[i + k] = al > 0.004 ? Math.round((255 * (c3[k] - (1 - al))) / al) : 255;
      p[i + 3] = Math.round(al * 255);
    }
    q.putImageData(im, 0, 0);
    return cv;
  }
  // 两边从后面伸过来捏着纸边的手（图上手指朝下，这里转成朝里）
  drawHands(f, x, y, w, h, rot) {
    const q = this.c.hands;
    if (!this.hand || !q) return;
    const c = Math.cos(rot), s = Math.sin(rot), z = (w / this.pw) * (q.size || 0.16) * this.H;
    for (const side of [-1, 1]) {
      if (q.leave != null && f.t >= q.leave) continue;
      const u = side * (w / 2 + z * (q.out ?? 0.12)), v = ((q.y ?? 0.1) + 0) * h;
      this.r.quad(this.hand.tex, "alpha", x + u * c - v * s, y + u * s + v * c, z, z / this.hand.k, rot + (side * Math.PI) / 2, [1, 1, 1, 1], 0, side > 0 ? [1, 0, 0, 1] : [0, 0, 1, 1]);
    }
  }
  // 松手以后（leave）改成一只手从后面扒着纸的上沿：top 是 [离纸中间多远（占纸宽，右为正）, 手多大（占画面高）]
  drawTop(f, x, y, w, h, rot) {
    const q = this.c.hands;
    if (!this.hand || !q || !q.top || q.leave == null || f.t < q.leave) return;
    const c = Math.cos(rot), s = Math.sin(rot), z = q.top[1] * this.H, u = q.top[0] * w, v = -h / 2 + (z / this.hand.k) * 0.22;
    this.r.quad(this.hand.tex, "alpha", x + u * c - v * s, y + u * s + v * c, z, z / this.hand.k, rot, [1, 1, 1, 1], 0);
  }
  drawPins(f, x, y, w, h, rot) {
    this.drawTop(f, x, y, w, h, rot);
    this.drawHands(f, x, y, w, h, rot);
    if (!this.pinShape) return;
    const c = Math.cos(rot), s = Math.sin(rot), z = (w / this.pw) * this.pin;
    for (const [a, b, col] of [[-0.5, -0.5, "#e8425a"], [0.5, -0.5, "#25a35c"]]) { const u = a * w - Math.sign(a) * z, v = b * h + z; this.pinShape.draw(boilAt(f.t, a > 0 ? 1 : 0), x + u * c - v * s, y + u * s + v * c, z, z, 0, flatCol(f, col), flatCol(f, this.c.inkColor)); }
  }
  dispose() { this.frame.dispose(); if (this.pinShape) this.pinShape.dispose(); if (this.hand) this.r.deleteTexture(this.hand.tex); for (const p of this.pages) this.r.deleteTexture(p.tex); }
  pose(t) {
    const c = this.c;
    let a = { x: c.x, y: c.y, w: c.w };
    for (const k of this.keys) {
      if (k.t > t + 1e-6) break;
      const b = { x: k.x ?? a.x, y: k.y ?? a.y, w: k.w ?? a.w }, u = k.glide > 0 ? backOut((t - k.t) / k.glide, 1.1) : 1;
      a = { x: lerp(a.x, b.x, u), y: lerp(a.y, b.y, u), w: lerp(a.w, b.w, u) };
    }
    return a;
  }
  draw(f) {
    const { r, W, H, t } = f, c = this.c;
    if (t < c.from || (c.to > 0 && t >= c.to - 1e-6)) return;
    const q = this.pose(t), z = q.w / c.w, w = this.pw * z, h = this.ph * z, x = q.x * W, y = q.y * H;
    let i = -1;
    while (i + 1 < this.pages.length && this.pages[i + 1].t <= t + 1e-6) i++;
    // 拿在手里的纸：慢慢晃（sway 度、swayPeriod 秒），换页那下一抖（jolt 度）
    const pa = i > 0 ? t - this.pages[i].t : 9, rot = ((c.rot + c.sway * Math.sin((TAU * t) / c.swayPeriod) + (pa < 0.3 ? c.jolt * Math.sin(pa * 30) * (1 - pa / 0.3) : 0)) * Math.PI) / 180;
    r.setXf(f.xf(c.depth));
    this.frame.draw(boilAt(t), x, y, w, h, rot, flatCol(f, c.paper), flatCol(f, c.inkColor));
    if (i < 0) return this.drawPins(f, x, y, w, h, rot);
    const show = (p) => r.quad(p.tex, "alpha", x, y, w, h, rot, [1, 1, 1, 1], 0), u = i > 0 ? (t - this.pages[i].t) / c.wipe : 1;
    // 换页那几帧：旧的一页照画，涂到的地方换成纸和新的一页。整屏正在涂满换段时（模板缓冲占着）直接换
    if (u < 1 && !r.parted) {
      show(this.pages[i - 1]);
      const m = f.xf(c.depth), e = c.ink * (H / 1080);   // 让开边上那圈描边
      r.split(); r.setXf(m); scribble(r, u, [x - w / 2 + e, y - h / 2 + e, w - e * 2, h - e * 2, rot], 11 + i); r.part(1); r.setXf(m);
      r.quad(r.white, "alpha", x, y, w - e * 2, h - e * 2, rot, [...flatCol(f, c.paper), 1], 0); this.frame.layer("weave", boilAt(t), x, y, w, h, rot, [1, 1, 1]);
      show(this.pages[i]);
      r.part(null); r.setXf(m);
    } else show(this.pages[i]);
    this.drawPins(f, x, y, w, h, rot);
  }
}

// ---------------------------------------------------------------- 彩灯串
// 画面上沿垂着的一串小彩灯。跟一条轨的每个音：音高从低到高对应灯从左到右，响一个亮一颗，亮的时候胀一下、撒几颗蜡笔小星，
// decay 秒暗回去；不响时暗着，看得出是什么颜色的灯。
//   track：跟哪条轨（接了谱的照音高，没接谱的一颗挨一颗往右轮）；notes：[[秒, 音高], …] 直接给音，写了就不看 track
//   y 线头在画面多高，sag 往下垂多少，swoops 几个弧，bulbs 几颗，size 一颗多大（都占画面高的几成）；colors 灯的颜色轮着来
export class Garland {
  constructor(c, ctx) {
    this.c = Object.assign({ track: "", notes: null, y: 0.012, sag: 0.085, swoops: 3, bulbs: 21, size: 0.058, colors: ["#e8425a", "#ffc531", "#2fb36a", "#5fb8ee"], wire: "#2f6b47", decay: 0.4, sparks: 3,
      ink: 5, inkColor: INK, from: 0, to: 0, grain: 0.5, depth: 0.5, seed: 9 }, c);
    const c0 = this.c, { W, H } = ctx, S = H / 1080, r = (this.r = ctx.r), g = c0.grain * S, n = Math.max(2, c0.bulbs | 0);
    this.S = S;
    const line = (u) => { const k = u * c0.swoops, f = k - Math.floor(k); return [u * W * 1.04 - 0.02 * W, (c0.y + c0.sag * (1 - (2 * f - 1) * (2 * f - 1))) * H]; };
    this.wire = [];
    for (let i = 0; i <= 159; i++) { const [x, y] = line(i / 159.01); this.wire.push({ x, y, w: 6 * S }); }
    this.spots = Array.from({ length: n }, (_, i) => line((i + 0.5) / n));
    const w = (this.w = c0.size * H * 0.62), h = (this.h = c0.size * H);
    this.bulb = new CrayonShape(r, { w, h, q: 2, g, ink: c0.ink * S, seed: c0.seed,
      paint: (q, s) => { q.beginPath(); q.moveTo(w * 0.32 * s, 0); q.bezierCurveTo(-w * 0.16 * s, h * 0.42 * s, w * 0.02 * s, h * s, w * 0.5 * s, h * s); q.bezierCurveTo(w * 0.98 * s, h * s, w * 1.16 * s, h * 0.42 * s, w * 0.68 * s, 0); q.closePath(); q.fill(); },
      fills: [{ name: "shine", paint: (q, s) => { q.beginPath(); q.ellipse(w * 0.33 * s, h * 0.52 * s, w * 0.11 * s, h * 0.17 * s, 0.25, 0, TAU); q.fill(); } }] });
    const cw = (this.cw = w * 0.56), ch = (this.ch = h * 0.24);
    this.cap = new CrayonShape(r, { w: cw, h: ch, q: 2, g, ink: c0.ink * S * 0.8, seed: c0.seed + 1, weave: 0, paint: (q, s) => q.fillRect(0, 0, cw * s, ch * s) });
    const gd = (this.gd = h * 4.2);
    this.glow = new CrayonShape(r, { w: gd, h: gd, q: 0.8, g: g * 1.6, ink: 0, seed: c0.seed + 2, rough: 2, paint: (q, s) => poly(q, spikePts(9, 0.6, c0.seed + 5, 0, 0.16).map(([x, y]) => [gd / 2 + (x * gd) / 2, gd / 2 + (y * gd) / 2]), s) });
    const sd = (this.sd = h * 0.46);
    this.spark = new CrayonShape(r, { w: sd, h: sd, q: 2.5, g: g * 0.7, ink: c0.ink * S * 0.5, seed: c0.seed + 3, weave: 0, paint: PIECES.star(sd, 2) });
    this.atlas = new CrayonAtlas(r, 1024); this.cord = this.atlas.addStrip({ len: 300 * S, w: 6 * S, ink: 4 * S, g: g * 0.8, seed: c0.seed + 4, weave: 0, edge: 0 }); this.atlas.build();
    // 每颗灯几点亮
    const ev = Array.isArray(c0.notes) ? c0.notes.map(([t, p]) => ({ t, p })) : c0.track ? ctx.F.events(c0.track) : [];
    const ps = ev.map((e) => e.p).filter((p) => p != null), lo = Math.min(...ps), hi = Math.max(...ps);
    this.lit = this.spots.map(() => []);
    ev.forEach((e, i) => this.lit[e.p != null && hi > lo ? Math.round(((e.p - lo) / (hi - lo)) * (n - 1)) : (i * 1) % n].push(e.t));
    for (const L of this.lit) L.sort((a, b) => a - b);
  }
  dispose() { for (const s of [this.bulb, this.cap, this.glow, this.spark, this.atlas]) s.dispose(); }
  draw(f) {
    const { r, t } = f, c = this.c;
    if (t < c.from || (c.to > 0 && t >= c.to - 1e-6)) return;
    const ink = flatCol(f, c.inkColor), v = boilAt(t), wc = flatCol(f, c.wire), late = [];
    r.setXf(f.xf(c.depth));
    const age = this.lit.map((L) => { let a = 9; for (const s of L) if (s <= t + 1e-4) a = t - s; else break; return a; });
    // 光晕在线和灯后面：一团毛边的浅黄，跟着暗回去缩小（不淡，蜡笔没有半透明）
    this.spots.forEach(([x, y], i) => { const a = age[i] / c.decay; if (a < 1) { const z = this.gd * (0.55 + 0.45 * backOut(age[i] / 0.07)) * (1 - a * a); if (z > 8 * this.S) this.glow.draw(boilAt(t, i), x, y + this.ch + this.h * 0.55, z, z, i + 0.2 * age[i], [1, 0.96, 0.72], null); } });
    this.atlas.drawStrip(this.cord, v, this.wire, [wc, wc, wc], ink);
    this.spots.forEach(([x, y], i) => {
      const a = age[i] / c.decay, on = a < 1 ? 1 - a * a : 0, col = flatCol(f, c.colors[i % c.colors.length]), dark = shade(col, 0.42), sw = 0.05 * Math.sin(t * 1.6 + i * 1.9) + (a < 1 ? 0.22 * Math.exp(-age[i] / 0.12) * Math.sin(age[i] * 40) : 0);
      const z = 1 + 0.55 * (a < 1 ? keyed([[0, 1], [1, 1.12], [5, 0.9], [12, 0]], age[i] * 30) : 0), cs = Math.cos(sw), sn = Math.sin(sw), at = (d) => [x - sn * d, y + cs * d];
      const [bx, by] = at(this.ch * 0.8 + (this.h * z) / 2), [cx, cy] = at(this.ch * 0.45);
      this.bulb.draw(boilAt(t, i), bx, by, this.w * z, this.h * z, sw, col.map((q, k) => lerp(dark[k], lerp(q, 1, 0.42), Math.min(1, on * 1.3))), ink, { shine: col.map((q, k) => lerp(lerp(dark[k], 1, 0.3), 1, on)) });
      this.cap.draw(v, cx, cy, this.cw, this.ch, sw, wc, ink);
      for (let k = 0; k < c.sparks && age[i] < 0.42; k++) late.push([i, k, bx, by]);
    });
    for (const [i, k, bx, by] of late) {   // 撒出来的小星：往下边两侧蹦开、缩没
      const a = age[i], b = TAU / 4 + ((k + 0.5) / c.sparks - 0.5) * 2.4 + (rnd(i * 7 + k, c.seed) - 0.5) * 0.5, d = this.h * 1.5 * (1 - Math.exp(-a / 0.09)) + this.h * 0.5, z = this.sd * (1 - smooth((a - 0.16) / 0.26)) * lerp(0.75, 1.2, rnd(i + k * 5, c.seed + 1));
      if (z > 3 * this.S) this.spark.draw(boilAt(f.t, k), bx + Math.cos(b) * d, by + Math.sin(b) * d + 260 * this.S * a * a, z, z, k + a * 6, k % 2 ? [1, 1, 1] : [1, 0.88, 0.36], ink);
    }
  }
}
