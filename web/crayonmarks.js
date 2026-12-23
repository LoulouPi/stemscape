// SPDX-License-Identifier: GPL-3.0-or-later
// 「蜡笔」那一套里的小记号：汗滴、！、？、怒气、心、Zzz、音符、惊的三道短线、速度线，贴在人物旁边跟着人物动。
// 一格就出来（头一帧大一点，下一帧落回），收的时候两格缩没。
//   items：[{ t, to, kind, fig, u, v, x, y, size, color, rot, flip }]
//     fig：贴在哪个人物块上（那块写了一样的 id，列在这块之前），u、v 是那张图上的哪儿（图宽、高的几成，可以出图外），人物挪、镜像、弹都跟着；
//       不写 fig 照 x、y 摆在画面上
//     kind：sweat 汗滴、bang ！、what ？、anger 怒气、heart 心、zzz、note 音符、gasp 惊的三道短线、speed 速度线
//     sweat 往下滑：slide 滑自己的几个高、slow 几秒滑到（不写 0.42、1.1）
//     size 多高（占画面高）；rot 歪几度（speed 是线往哪边拖：0 往左拖，人往右跑）；flip 1 左右翻
//   color、size 整块写了是大家默认的；bpm、beat0：心、怒气跟着拍子一胀一胀
import { rnd } from "./features.js";
import { CrayonShape, boilAt } from "./crayon.js";
import { flatCol, beatArc } from "./elements.js";

const TAU = Math.PI * 2, INK = "#64251e";
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const smooth = (x) => { const u = clamp(x); return u * u * (3 - 2 * u); };
const line = (q, s, w, pts) => { q.lineWidth = w * s; q.beginPath(); pts(q, s); q.stroke(); };
const dot = (q, s, x, y, a, b = a, rot = 0) => { q.beginPath(); q.ellipse(x * s, y * s, a * s, b * s, rot, 0, TAU); q.fill(); };
// 每样：[宽是高的几成, 默认颜色, 画法（框 0..w × 0..1，s 是一个高合几个像素）, 里面的亮块]
const KINDS = {
  sweat: [0.72, "#8ed6f7", (q, s) => { q.beginPath(); q.moveTo(0.4 * s, 0.02 * s); q.bezierCurveTo(0.46 * s, 0.3 * s, 0.7 * s, 0.44 * s, 0.69 * s, 0.68 * s); q.bezierCurveTo(0.68 * s, 1.08 * s, 0.05 * s, 1.08 * s, 0.05 * s, 0.68 * s); q.bezierCurveTo(0.06 * s, 0.44 * s, 0.34 * s, 0.3 * s, 0.4 * s, 0.02 * s); q.fill(); },
    (q, s) => line(q, s, 0.085, (q, s) => { q.moveTo(0.19 * s, 0.62 * s); q.quadraticCurveTo(0.18 * s, 0.82 * s, 0.32 * s, 0.86 * s); })],
  bang: [0.5, "#e8425a", (q, s) => { q.beginPath(); q.moveTo(0.09 * s, 0.06 * s); q.quadraticCurveTo(0.27 * s, -0.03 * s, 0.45 * s, 0.05 * s); q.lineTo(0.355 * s, 0.63 * s); q.quadraticCurveTo(0.27 * s, 0.69 * s, 0.185 * s, 0.63 * s); q.closePath(); q.fill(); dot(q, s, 0.265, 0.87, 0.115, 0.108); }],
  what: [0.72, "#fff3e2", (q, s) => { line(q, s, 0.2, (q, s) => { q.moveTo(0.14 * s, 0.29 * s); q.bezierCurveTo(0.12 * s, 0.02 * s, 0.62 * s, 0.02 * s, 0.6 * s, 0.31 * s); q.bezierCurveTo(0.59 * s, 0.47 * s, 0.36 * s, 0.44 * s, 0.36 * s, 0.63 * s); }); dot(q, s, 0.36, 0.88, 0.115, 0.108); }],
  anger: [1, "#e8425a", (q, s) => { for (let i = 0; i < 4; i++) { q.save(); q.translate(0.5 * s, 0.5 * s); q.rotate((i * TAU) / 4 + 0.12); line(q, s, 0.16, (q, s) => { q.moveTo(0.13 * s, -0.42 * s); q.quadraticCurveTo(0.12 * s, -0.13 * s, 0.42 * s, -0.13 * s); }); q.restore(); } }],
  heart: [1.06, "#fb7f9c", (q, s) => { q.beginPath(); q.moveTo(0.53 * s, 0.97 * s); q.bezierCurveTo(-0.14 * s, 0.52 * s, 0.02 * s, -0.02 * s, 0.32 * s, 0.05 * s); q.quadraticCurveTo(0.48 * s, 0.09 * s, 0.54 * s, 0.28 * s); q.quadraticCurveTo(0.61 * s, 0.07 * s, 0.78 * s, 0.05 * s); q.bezierCurveTo(1.1 * s, 0.03 * s, 1.18 * s, 0.55 * s, 0.53 * s, 0.97 * s); q.fill(); },
    (q, s) => line(q, s, 0.09, (q, s) => { q.moveTo(0.18 * s, 0.4 * s); q.quadraticCurveTo(0.18 * s, 0.24 * s, 0.3 * s, 0.21 * s); })],
  zzz: [0.95, "#a9c8ff", (q, s) => line(q, s, 0.2, (q, s) => { q.moveTo(0.14 * s, 0.17 * s); q.lineTo(0.8 * s, 0.14 * s); q.lineTo(0.15 * s, 0.84 * s); q.lineTo(0.83 * s, 0.82 * s); })],
  note: [0.8, "#6cc3ec", (q, s) => { dot(q, s, 0.24, 0.82, 0.21, 0.155, -0.35); line(q, s, 0.105, (q, s) => { q.moveTo(0.41 * s, 0.76 * s); q.lineTo(0.41 * s, 0.08 * s); }); q.beginPath(); q.moveTo(0.37 * s, 0.03 * s); q.bezierCurveTo(0.44 * s, 0.24 * s, 0.86 * s, 0.24 * s, 0.68 * s, 0.6 * s); q.bezierCurveTo(0.7 * s, 0.42 * s, 0.52 * s, 0.36 * s, 0.39 * s, 0.35 * s); q.closePath(); q.fill(); }],
  gasp: [1.5, "#fff3e2", (q, s) => { for (const [a, r0, r1, w] of [[-0.8, 0.36, 0.98, 0.24], [0, 0.3, 0.98, 0.27], [0.8, 0.36, 0.98, 0.24]]) { const x = Math.sin(a), y = -Math.cos(a), n = [Math.cos(a) * w, Math.sin(a) * w]; q.beginPath(); q.moveTo((0.75 + x * r0) * s, (1 + y * r0) * s); q.lineTo((0.75 + x * r1 * 0.94 + n[0] / 2) * s, (1 + y * r1 * 0.94 + n[1] / 2) * s); q.lineTo((0.75 + x * r1 * 0.94 - n[0] / 2) * s, (1 + y * r1 * 0.94 - n[1] / 2) * s); q.closePath(); q.fill(); } }],
};
// 速度线：几道两头尖、靠人那头粗的横条，长短、高低错开；烘三套，两帧换一套
const STREAKS = (k) => (q, s) => {
  for (let i = 0; i < 5; i++) {
    const y = 0.08 + 0.21 * i + 0.05 * (rnd(i, k * 7 + 1) - 0.5), L = 0.75 + 1.05 * rnd(i, k * 7 + 2), x1 = 1.96 - 0.5 * rnd(i, k * 7 + 3), w = 0.022 + 0.014 * rnd(i, k * 7 + 4);
    q.beginPath(); q.moveTo(x1 * s, y * s); q.quadraticCurveTo((x1 - 0.12) * s, (y - w * 1.1) * s, (x1 - 0.32) * s, (y - w) * s); q.lineTo(Math.max(0.02, x1 - L) * s, y * s); q.lineTo((x1 - 0.32) * s, (y + w) * s); q.quadraticCurveTo((x1 - 0.12) * s, (y + w * 1.1) * s, x1 * s, y * s); q.closePath(); q.fill();
  }
};

export class Marks {
  constructor(c, ctx) {
    this.c = Object.assign({ items: [], size: 0.13, color: "", ink: 7, inkColor: INK, bpm: 0, beat0: 0, track: "", from: 0, to: 0, grain: 0.55, depth: 0.85, seed: 2 }, c);
    const c0 = this.c, S = ctx.H / 1080, r = ctx.r;
    this.spb = c0.bpm > 0 ? 60 / c0.bpm : 0;
    this.items = (c0.items || []).map((q) => ({ ...q })).filter((q) => KINDS[q.kind] || q.kind === "speed");
    this.sets = new Map();
    for (const q of this.items) {
      const h = (q.h = (q.size ?? c0.size) * ctx.H), key = (q.key = q.kind + Math.round(h));
      if (this.sets.has(key)) continue;
      const hs = h / S / 140, g = c0.grain * S * clamp(hs, 0.6, 1.4), ink = c0.ink * S * clamp(hs, 0.65, 1.5), seed = c0.seed + this.sets.size * 5;
      if (q.kind === "speed") { this.sets.set(key, { w: h * 2, h, P: [0, 1, 2].map((k) => new CrayonShape(r, { w: h * 2, h, q: 1.2, g, ink: ink * 0.55, seed: seed + k, rough: 1.3, weave: 0, paint: (a, s) => STREAKS(k)(a, h * s) })) }); continue; }
      const [ar, , paint, shine] = KINDS[q.kind];
      this.sets.set(key, { w: h * ar, h, P: [new CrayonShape(r, { w: h * ar, h, q: 1.6, g, ink, seed, paint: (a, s) => paint(a, h * s), fills: shine ? [{ name: "hi", paint: (a, s) => shine(a, h * s) }] : [] })] });
    }
  }
  dispose() { for (const E of this.sets.values()) for (const p of E.P) p.dispose(); }
  draw(f) {
    const { r, W, H, t, F } = f, c = this.c;
    if (t < c.from - 1e-6 || (c.to > 0 && t >= c.to - 1e-6)) return;
    const ink = flatCol(f, c.inkColor), [beat] = beatArc(F, c.track, this.spb, c.beat0, t);
    r.setXf(f.xf(c.depth));
    this.items.forEach((q, i) => {
      const age = t - q.t + 1e-4, left = q.to > 0 ? q.to - t : 9;
      if (age < 0 || left <= 1e-4) return;
      const G = q.fig ? (f.figs || {})[q.fig] : null;
      if (q.fig && !G) return;   // 人不在画面里，记号也不在
      const [X, Y] = G ? G.at(q.u ?? 0.5, q.v ?? 0) : [(q.x ?? 0.5) * W, (q.y ?? 0.5) * H], sd = (q.flip ? -1 : 1) * (G && G.mir ? -1 : 1);
      const E = this.sets.get(q.key), k = age * 30, h = E.h, col = flatCol(f, q.color || c.color || (KINDS[q.kind] || [0, "#ffffff"])[1]), hi = { hi: [1, 1, 1] }, v = boilAt(t, i);
      // 一格出（大一圈、下一格落回），两格收
      const z = (k < 1 ? 1.22 : k < 2 ? 0.93 : 1) * (left * 30 <= 1.001 ? 0.34 : left * 30 <= 2.001 ? 0.7 : 1), lean = ((q.rot || 0) * Math.PI) / 180;
      const put = (x, y, zz, rot, P = E.P[0], vv = v) => P.draw(vv, X + x, Y + y, E.w * zz * sd, h * zz, rot, col, ink, KINDS[q.kind] && KINDS[q.kind][3] ? hi : null);
      if (q.kind === "sweat") put(0, h * (q.slide ?? 0.42) * smooth(age / (q.slow ?? 1.1)), z, lean + sd * 0.12);
      else if (q.kind === "bang") put(0, 0, z * (1 + 0.05 * beat), lean + sd * 0.14 + 0.32 * Math.exp(-age / 0.09) * Math.sin(age * 44));
      else if (q.kind === "what") put(0, -h * 0.03 * Math.sin(t * 3), z, lean + sd * 0.1 + 0.12 * Math.sin(t * 3.4));
      else if (q.kind === "anger") put(0, 0, z * (1 + 0.16 * beat), lean + 0.05 * Math.sin(age * 30) * Math.exp(-age / 0.2));
      else if (q.kind === "heart") put(sd * h * 0.05 * Math.sin(t * 2.6), -h * 0.28 * smooth(age / 1.6), z * (1 + 0.13 * beat), lean + sd * 0.14);
      else if (q.kind === "note") put(sd * h * 0.1 * Math.sin(age * 4.2), -h * 0.36 * smooth(age / 1.6), z, lean + 0.2 * Math.sin(age * 4.2 + 0.6));
      else if (q.kind === "gasp") put(0, -h * 0.1 * (1 - Math.exp(-age / 0.06)), z * (1 + 0.06 * beat), lean);
      else if (q.kind === "speed") put(sd * h * 0.08 * (rnd(Math.floor(k / 2), i) - 0.5), 0, z, lean * sd, E.P[Math.floor(k / 2 + 1e-3) % 3], 0);
      else for (let j = 0; j < 3; j++) {   // Zzz：三个一个接一个从小到大往斜上飘，到头缩没再来
        const a = age / 1.5 + 0.22 - j / 3;
        if (a < 0) continue;
        const u = a % 1, zz = z * (0.42 + 0.62 * u) * Math.min(1, (j || a >= 1 ? u : u + 1) * 9, (1 - u) * 7);
        if (zz > 0.04) put(sd * h * 1.25 * u, -h * 1.7 * u, zz, 0.16 * Math.sin(u * 6 + j), E.P[0], boilAt(t, i + j));
      }
    });
  }
}
