// SPDX-License-Identifier: GPL-3.0-or-later
// Wipes (转场): how the picture changes over to a new section (sections[i].wipe).
// The frame is split in two by a moving shape. Outside the shape the scene is still drawn as the section before
// (its colours, its shot); inside it as the new one; a few flat strips ride on the seam. Nothing ever covers the whole
// frame with one colour, so a wipe is not a flash: the picture changes part by part, in a quarter of a second.
//   lead: how long before the section starts the wipe begins; dur: how long it takes in all (seconds).
//   ease(u): progress 0..1 from time 0..1.
//   mask(r, p, W, H): the shape of the new part at progress p, drawn as plain quads (any colour).
//   trim(r, p, W, H, c): what rides on the seam. c = { a, b, hi, ink }: colours of the new section, [r, g, b].
//   neon(f, p, W, H, c, left): the same seam in a neon project (画风 not pop): see neonEdges. left: seconds to the end.
import { rnd } from "./features.js";
import { tube, POWER_OFF } from "./elements.js";

const flat = (c) => [c[0], c[1], c[2], 1];

// 霓虹灯项目的边：带子两条边各一根灯管，外边（朝老画面那边）主色、粗一档，里边（朝新画面）副色，中间不填实。
// 过的那几帧一直过载（跟全场过载合起来至少 1），最后三帧照断电那样闪一下就灭。outer、inner 是几条点列。
function neonEdges(f, H, outer, inner, c, left) {
  const S = H / 1080, k = POWER_OFF[Math.floor(left * 30)] ?? 1, hot = Math.max(0, 1 - f.surge);
  for (const pts of outer) tube(f, pts, 4 * S, c.a, 0.9 * k, hot, 0.55);
  for (const pts of inner) tube(f, pts, 2 * S, c.b, 0.8 * k, hot, 0.55);
}

// ---- a straight seam that sweeps across, leaning forward. (u, v): u along the sweep, v across it.
function sweep(axis, dir, lean) {
  const at = (W, H) => (axis === "x" ? [W, H, (u, v) => [dir > 0 ? u : W - u, v]] : [H, W, (u, v) => [v, dir > 0 ? u : H - u]]);
  // strips on the seam, in px at 1920 wide: [from, to, colour key, dark edge px]. From behind the seam to ahead of it.
  const STRIPS = [[-168, -128, "b", 6], [-46, 118, "a", 8], [150, 162, "hi", 5]];
  const ahead = 175, behind = 180;
  const geom = (p, W, H) => {
    const [Lu, Lv, map] = at(W, H), k = W / 1920, tilt = lean * Lv / 2;
    const s = -(tilt + ahead * k) + p * (Lu + 2 * tilt + (ahead + behind) * k);
    const quad = (o0, o1) => [map(s + tilt + o0, 0), map(s + tilt + o1, 0), map(s - tilt + o1, Lv), map(s - tilt + o0, Lv)];
    return { quad, k };
  };
  return {
    lead: 0.15, dur: 0.34,
    ease: (u) => 1 - Math.pow(1 - u, 1.15),
    mask(r, p, W, H) { const g = geom(p, W, H); r.quadPts(r.white, "alpha", g.quad(-4000 * g.k, 0), [1, 1, 1, 1], 0); },
    neon(f, p, W, H, c, left) {
      const [Lu, Lv, map] = at(W, H), k = W / 1920, tilt = lean * Lv / 2;
      const s = -(tilt + ahead * k) + p * (Lu + 2 * tilt + (ahead + behind) * k);
      // 里边那根压在新老画面的分界线上（跟爆开、裂开一样，不露硬切的缝），外边那根在前面 63 像素；伸出画面上下各一成，不露灯管的头
      const edge = (o) => [map(s + tilt * 1.2 + o * k, -0.1 * Lv), map(s - tilt * 1.2 + o * k, 1.1 * Lv)];
      neonEdges(f, H, [edge(63)], [edge(3)], c, left);
    },
    trim(r, p, W, H, c) {
      const g = geom(p, W, H);
      for (const [o0, o1, key, e] of STRIPS) {
        r.quadPts(r.white, "alpha", g.quad((o0 - e) * g.k, (o1 + e) * g.k), flat(c.ink), 0);
        r.quadPts(r.white, "alpha", g.quad(o0 * g.k, o1 * g.k), flat(c[key]), 0);
      }
    },
  };
}

// ---- a comic burst that opens from the middle: the new section breaks out through it.
const SPIKES = 15;
function burstPts(p, W, H) {
  const R = Math.hypot(W, H) * 0.5 / 0.7 * p, cx = W / 2, cy = H / 2, turn = 0.35 * p - 0.2, out = [];
  for (let i = 0; i < SPIKES * 2; i++) {
    const a = (i / (SPIKES * 2)) * Math.PI * 2 + turn + (rnd(i, 71) - 0.5) * 0.09;
    const q = i % 2 ? 0.72 + 0.06 * rnd(i, 72) : 0.94 + 0.12 * rnd(i, 73);
    out.push([Math.cos(a) * q, Math.sin(a) * q]);
  }
  return { R, cx, cy, dirs: out };
}
const burst = {
  lead: 0.05, dur: 0.34,
  ease: (u) => 1 - Math.pow(1 - u, 1.7),
  mask(r, p, W, H) {
    const { R, cx, cy, dirs } = burstPts(p, W, H), n = dirs.length, c = [cx, cy];
    for (let i = 0; i < n; i++) {
      const a = dirs[i], b = dirs[(i + 1) % n], pa = [cx + a[0] * R, cy + a[1] * R], pb = [cx + b[0] * R, cy + b[1] * R];
      r.quadPts(r.white, "alpha", [c, pa, pb, pb], [1, 1, 1, 1], 0);
    }
  },
  trim(r, p, W, H, c) {
    const { R, cx, cy, dirs } = burstPts(p, W, H), n = dirs.length, k = W / 1920;
    const at = (d, scale, px) => { const L = Math.hypot(d[0], d[1]) || 1; return [cx + d[0] * R * scale + (d[0] / L) * px * k, cy + d[1] * R * scale + (d[1] / L) * px * k]; };
    // rings between two outlines of the burst, from the outside in: dark edge, colour, dark edge on the seam
    const ring = (s0, p0, s1, p1, col) => {
      for (let i = 0; i < n; i++) {
        const a = dirs[i], b = dirs[(i + 1) % n];
        r.quadPts(r.white, "alpha", [at(a, s0, p0), at(b, s0, p0), at(b, s1, p1), at(a, s1, p1)], flat(col), 0);
      }
    };
    ring(1, -5, 1.085, 30, c.ink);
    ring(1, 4, 1.085, 21, c.a);
    ring(1.15, 30, 1.165, 44, c.ink);
    ring(1.15, 35, 1.165, 39, c.hi);
  },
  neon(f, p, W, H, c, left) {
    const { R, cx, cy, dirs } = burstPts(p, W, H), k = W / 1920;
    const outline = (scale, px) => {
      const pts = dirs.map((d) => { const L = Math.hypot(d[0], d[1]) || 1; return [cx + d[0] * R * scale + (d[0] / L) * px * k, cy + d[1] * R * scale + (d[1] / L) * px * k]; });
      return [...pts, pts[0]];
    };
    neonEdges(f, H, [outline(1.085, 21)], [outline(1, 4)], c, left);
  },
};

// ---- a crack: a jagged seam down the middle tears open to both sides.
const TEETH = 9;
function crackAt(p, W, H) {
  const k = W / 1920, pts = [];
  for (let i = 0; i <= TEETH; i++) {
    const y = -40 * k + (i / TEETH) * (H + 80 * k);
    pts.push([W / 2 + (i % 2 ? 1 : -1) * (46 + 70 * rnd(i, 81)) * k + (0.5 - i / TEETH) * 150 * k, y + (rnd(i, 82) - 0.5) * 40 * k]);
  }
  return { pts, k, gap: p * (W / 2 + 330 * k) };
}
const crack = {
  lead: 0.06, dur: 0.32,
  ease: (u) => 1 - Math.pow(1 - u, 1.6),
  mask(r, p, W, H) {
    const { pts, gap } = crackAt(p, W, H);
    for (let i = 0; i < TEETH; i++) {
      const a = pts[i], b = pts[i + 1];
      r.quadPts(r.white, "alpha", [[a[0] - gap, a[1]], [a[0] + gap, a[1]], [b[0] + gap, b[1]], [b[0] - gap, b[1]]], [1, 1, 1, 1], 0);
    }
  },
  trim(r, p, W, H, c) {
    const { pts, k, gap } = crackAt(p, W, H);
    // on each lip of the crack, outward from the seam: dark edge, colour, dark edge; then a thin light line further out
    const band = (side, o0, o1, col) => {
      for (let i = 0; i < TEETH; i++) {
        const a = pts[i], b = pts[i + 1], x0 = side * (gap + o0 * k), x1 = side * (gap + o1 * k);
        r.quadPts(r.white, "alpha", [[a[0] + x0, a[1]], [a[0] + x1, a[1]], [b[0] + x1, b[1]], [b[0] + x0, b[1]]], flat(col), 0);
      }
    };
    for (const side of [-1, 1]) {
      band(side, -6, 62, c.ink);
      band(side, 3, 53, side < 0 ? c.a : c.b);
      band(side, 92, 110, c.ink);
      band(side, 97, 105, c.hi);
    }
  },
  neon(f, p, W, H, c, left) {
    const { pts, k, gap } = crackAt(p, W, H), edge = (side, o) => pts.map(([x, y]) => [x + side * (gap + o * k), y]);
    neonEdges(f, H, [edge(-1, 53), edge(1, 53)], [edge(-1, 3), edge(1, 3)], c, left);
  },
};

// ---- 涂满：一支看不见的粗蜡笔来回涂，把新的一段涂出来。先横着四笔从上到下来回扫，再竖着三笔补满。
// 一笔拆成很多条细的（像笔头的一排毛）：每条伸得有长有短、粗细不一，靠边的几条缺着，所以边是毛的，头几笔之间露着旧画面，
// 竖着那几笔再补上。box：[x, y, w, h, 歪几弧度]，只涂画面里这一块（换画纸上的一页也用它）
export function scribble(r, p, box, seed = 1) {
  const [X, Y, W, H, rot = 0] = box, cs = Math.cos(rot), sn = Math.sin(rot), cx = X + W / 2, cy = Y + H / 2;
  const at = (x, y) => [cx + (x - W / 2) * cs - (y - H / 2) * sn, cy + (x - W / 2) * sn + (y - H / 2) * cs];
  // 每笔 [横 1 / 竖 0, 从几成到几成（时间）, 正着 1 / 倒着 0, 这一笔的中线从哪斜到哪（占另一边的几成）, 多宽]
  const S = [[1, 0, 0.2, 1, 0.1, 0.2, 0.36], [1, 0.16, 0.36, 0, 0.32, 0.44, 0.38], [1, 0.32, 0.52, 1, 0.54, 0.68, 0.4], [1, 0.48, 0.66, 0, 0.8, 0.92, 0.4],
    [0, 0.62, 0.78, 1, 0.14, 0.2, 0.42], [0, 0.73, 0.89, 0, 0.44, 0.52, 0.42], [0, 0.84, 1, 1, 0.8, 0.86, 0.46]];
  S.forEach(([hor, t0, t1, fwd, m0, m1, wide], k) => {
    const u = Math.max(0, Math.min(1, (p - t0) / (t1 - t0)));
    if (u <= 0) return;
    const L = hor ? W : H, A = hor ? H : W, n = Math.max(10, Math.round((wide * A) / Math.max(5 * (r.h / 1080), A / 130))), lane = (wide * A) / n, e = u < 0.5 ? u * (1 + u) * 0.6667 : 1 - (1 - u) * (1.3333 - 0.6667 * u) * 1.0;
    for (let i = 0; i < n; i++) {
      const q = rnd(i, seed + k * 7), edge = Math.min(i, n - 1 - i) / n;
      if (p < 0.985 && edge < 0.08 && q < 0.5 - edge * 5) continue;                    // 靠边的缺几条
      const lead = (rnd(i >> 2, seed + k * 7 + 1) * 0.06 + q * 0.05), a = -0.03, b = Math.min(1.03, a + (1.12 + lead) * e - (1 - e) * lead);
      if (b <= a) continue;
      const o = (i + 0.5) * lane - (wide * A) / 2, th = lane * (0.62 + 0.4 * rnd(i, seed + k * 7 + 2)) * 0.62;
      const mid = (s) => (m0 + (m1 - m0) * s) * A + o + Math.sin(s * 9 + k) * A * 0.006, s0 = fwd ? a : 1 - a, s1 = fwd ? b : 1 - b, y0 = mid(a), y1 = mid(b);
      const P = hor ? [[s0 * L, y0 - th], [s1 * L, y1 - th], [s1 * L, y1 + th], [s0 * L, y0 + th]] : [[y0 - th, s0 * L], [y1 - th, s1 * L], [y1 + th, s1 * L], [y0 + th, s0 * L]];
      r.quadPts(r.white, "alpha", P.map(([x, y]) => at(x, y)), [1, 1, 1, 1], 0);
    }
  });
  if (p >= 0.999) r.quadPts(r.white, "alpha", [at(0, 0), at(W, 0), at(W, H), at(0, H)], [1, 1, 1, 1], 0);
}
const scrub = {
  lead: 0.06, dur: 0.3,
  ease: (u) => u,
  mask(r, p, W, H) { scribble(r, p, [0, 0, W, H], 5); },
  trim() {},
  neon() {},
};

export const WIPES = {
  slash: sweep("x", 1, 0.34),     // a leaning cut, left to right
  slashL: sweep("x", -1, 0.34),   // right to left
  drop: sweep("y", 1, 0.09),      // top to bottom
  rise: sweep("y", -1, 0.09),     // bottom to top
  burst,                          // a comic burst opening from the middle
  crack,                          // a jagged seam tearing open to both sides
  scribble: scrub,                // a fat crayon scrubs the new section in: across, then down
};
