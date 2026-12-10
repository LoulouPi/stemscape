// SPDX-License-Identifier: GPL-3.0-or-later
// Cut a song into sections from its stems, and sort the sections into kinds (one palette per kind).
// Used by 「全部照建议加上」 and 「照建议排上」 when the song is still one section. Only reads the features.
//
// 1 Where: each stem's loudness (0–1 against its own peak) averaged in 0.2 s cells; the stems' loudness over the
//   2 bars before a point against the 2 bars after it. Peaks of that difference are the candidates. Windows go by
//   bars, not seconds: call-and-response that swaps every bar evens out inside 2 bars (18's chorus swaps lead and
//   group shouts bar by bar, and 1-bar windows called every bar a new section).
// 2 Exactly where: within ¾ bar of a candidate, the frame where the 2 bars after differ most from the 2 bars
//   before, then the strongest onset within 0.06 s. Not by counting onsets: in four-on-the-floor every beat has
//   six to eight stems hitting, and a section often starts where stems stop.
// 3 Which: by how much the 4 bars after differ from the 4 bars before (an intro to a chorus beats the one-bar stop
//   before it), strongest first, at least 2 bars apart, one per 8 s of song; then a section longer than twice
//   the average gets its strongest inside candidate.
// 4 Kinds: each section is its stems' mean loudness; merge the two closest groups (average distance) until
//   there are as many as palettes (at most 5); number the groups by first appearance.
// Measured on two songs against hand-made sections: about 3 in 4 found, 9 in 10 on a bar line (设计.md「自动分段」).
import { toLch, fromLch } from "./color.js";

const HOP = 0.2, WIN = 2, REF = 0.75, BW = 2, BIG = 4, SNAP = 0.06, CAND = 0.12, MINBAR = 2, PER = 8, LONG = 2, KINDS = 5;

// Beat length in frames (0.30–0.76 s) from the onset votes in [a, b): the autocorrelation's highest lag.
function beatOf(O, a, b) {
  let mean = 0;
  for (let i = a; i < b; i++) mean += O[i];
  mean /= Math.max(1, b - a);
  let best = -Infinity, lag = 30;
  for (let L = 30; L <= 76; L++) {
    let s = 0;
    for (let i = a; i + L < b; i++) s += (O[i] - mean) * (O[i + L] - mean);
    if (s > best) { best = s; lag = L; }
  }
  return lag;
}

// F: Features (web/features.js); names: the stems to use. Returns { cuts: [seconds], kinds: [kind of each section] }
// (kinds has cuts.length + 1 entries, the first section starting at 0), or null when there is nothing to go on.
export function autoSections(F, names, kinds = KINDS) {
  const fps = F.fps, E = names.filter((k) => F.tracks[k]).map((k) => F.tracks[k].env);
  if (!E.length) return null;
  const n = Math.min(...E.map((e) => e.length)), dur = Math.min(F.duration, n / fps), K = E.length;
  if (n < fps * 4) return null;
  // running sums of each stem's loudness (0–1), for the mean over any stretch
  const CS = E.map((e) => { const c = new Float64Array(n + 1); for (let i = 0; i < n; i++) c[i + 1] = c[i] + e[i] / 255; return c; });
  const mean = (k, a, b) => (CS[k][b] - CS[k][a]) / (b - a);
  const steep = (tau, B) => { let s = 0; for (let k = 0; k < K; k++) { const d = mean(k, tau, tau + B) - mean(k, tau - B, tau); s += d * d; } return Math.sqrt(s); };

  // onset votes: one per stem per onset, summed over 5 frames
  const raw = new Float64Array(n);
  for (const k of names) for (const o of F.tracks[k]?.onsets || []) { const i = Math.round(o.t * fps); if (i >= 0 && i < n) raw[i] += 1; }
  const O = new Float64Array(n);
  for (let i = 0; i < n; i++) for (let j = i - 2; j <= i + 2; j++) if (j >= 0 && j < n) O[i] += raw[j];
  const GBAR = 4 * beatOf(O, 0, n) / fps;

  // 1 candidates
  const h = Math.round(HOP * fps), m = Math.floor(n / h), W = Math.max(1, Math.round(WIN * GBAR / HOP));
  const XC = E.map((_, k) => { const c = new Float64Array(m + 1); for (let t = 0; t < m; t++) c[t + 1] = c[t] + mean(k, t * h, t * h + h); return c; });
  const nov = new Float64Array(m);
  for (let t = 1; t < m; t++) {
    const w = Math.min(W, t, m - t);
    let s = 0;
    for (let k = 0; k < K; k++) { const d = (XC[k][t + w] - XC[k][t]) / w - (XC[k][t] - XC[k][t - w]) / w; s += d * d; }
    nov[t] = Math.sqrt(s) * Math.sqrt(w / W);
  }
  const top = Math.max(...nov) || 1;
  for (let t = 0; t < m; t++) nov[t] /= top;

  // 2 place each candidate
  const cands = [];
  for (let t = 1; t < m - 1; t++) {
    if (!(nov[t] >= CAND && nov[t] >= nov[t - 1] && nov[t] >= nov[t + 1])) continue;
    const c = t * h, bar = 4 * beatOf(O, Math.max(0, c - 800), Math.min(n, c + 800)), B = Math.round(BW * bar), R = Math.round(REF * bar);
    const lo = Math.max(B, c - R), hi = Math.min(n - B, c + R + 1);
    if (hi <= lo) continue;
    let bt = lo, sv = -1;
    for (let tau = lo; tau < hi; tau++) { const v = steep(tau, B); if (v > sv) { sv = v; bt = tau; } }
    const s2 = Math.round(SNAP * fps), a2 = Math.max(0, bt - s2), b2 = Math.min(n, bt + s2 + 1);
    let om = 0, oi = -1;
    for (let i = a2; i < b2; i++) if (O[i] > om) { om = O[i]; oi = i; }
    if (oi >= 0) bt = oi;
    const BL = Math.min(Math.round(BIG * bar), bt, n - bt - 1);
    cands.push({ t: bt / fps, big: BL > 0 ? steep(bt, BL) : 0, bar: bar / fps });
  }
  if (!cands.length) return { cuts: [], kinds: [0] };

  // 3 pick
  const mb = Math.max(...cands.map((c) => c.big)) || 1;
  for (const c of cands) c.s = c.big / mb;
  const cap = Math.max(0, Math.round(dur / PER) - 1), pick = [];
  for (const c of [...cands].sort((a, b) => b.s - a.s)) {
    if (pick.length >= cap) break;
    if (c.t < 0.5 * c.bar || c.t > dur - c.bar) continue;
    if (pick.every((q) => Math.abs(c.t - q.t) >= MINBAR * c.bar - 0.05)) pick.push(c);
  }
  pick.sort((a, b) => a.t - b.t);
  const mxlen = LONG * dur / (cap + 1);
  for (;;) {
    const edges = [0, ...pick.map((c) => c.t), dur];
    const longs = [];
    for (let i = 0; i + 1 < edges.length; i++) if (edges[i + 1] - edges[i] > mxlen) longs.push([edges[i + 1] - edges[i], edges[i], edges[i + 1]]);
    longs.sort((x, y) => y[0] - x[0] || y[1] - x[1]);
    let added = false;
    for (const [, a, b] of longs) {
      const inner = cands.filter((c) => c.t >= a + MINBAR * c.bar - 0.05 && c.t <= b - MINBAR * c.bar + 0.05);
      if (!inner.length) continue;
      pick.push(inner.reduce((x, y) => (y.s > x.s ? y : x)));
      added = true;
      break;
    }
    if (!added) break;
    pick.sort((a, b) => a.t - b.t);
  }
  const cuts = pick.map((c) => c.t);

  // 4 kinds
  const bounds = [0, ...cuts, dur], vecs = [];
  for (let i = 0; i + 1 < bounds.length; i++) {
    const i0 = Math.min(n - 1, Math.floor(bounds[i] * fps)), i1 = Math.min(n, Math.max(i0 + 1, Math.floor(bounds[i + 1] * fps)));
    vecs.push(E.map((_, k) => mean(k, i0, i1)));
  }
  const dist = (a, b) => { let s = 0; for (let k = 0; k < K; k++) { const d = vecs[a][k] - vecs[b][k]; s += d * d; } return Math.sqrt(s / K); };
  const groups = vecs.map((_, i) => [i]);
  while (groups.length > Math.max(1, kinds)) {
    let best = null;
    for (let x = 0; x < groups.length; x++) for (let y = x + 1; y < groups.length; y++) {
      let s = 0;
      for (const a of groups[x]) for (const b of groups[y]) s += dist(a, b);
      const d = s / (groups[x].length * groups[y].length);
      if (!best || d < best[0]) best = [d, x, y];
    }
    groups[best[1]].push(...groups[best[2]]);
    groups.splice(best[2], 1);
  }
  groups.sort((x, y) => Math.min(...x) - Math.min(...y));
  const kindOf = vecs.map((_, i) => groups.findIndex((g) => g.includes(i)));
  return { cuts, kinds: kindOf };
}

const fromHex = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16) / 255);
const toHex = (c) => "#" + c.map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, "0")).join("");
// A song left with one palette gets n: that one, and n − 1 more with every colour turned round the hue circle
// in equal steps (lightness and saturation kept, so the dark background stays dark).
export function morePalettes(p, n) {
  const p0 = p || { bg: "#08060f", a: "#ff4f9a", b: "#4fd8ff", c: "#ffd166", hi: "#ffffff" }, out = [p0];
  for (let k = 1; k < n; k++) {
    const q = {};
    for (const [key, v] of Object.entries(p0)) {
      if (typeof v !== "string" || !/^#[0-9a-f]{6}$/i.test(v)) { q[key] = v; continue; }
      const [L, C, hue] = toLch(fromHex(v));
      q[key] = toHex(fromLch([L, C, (hue + (360 * k) / n) % 360]));
    }
    out.push(q);
  }
  return out;
}
