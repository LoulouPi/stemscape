// SPDX-License-Identifier: GPL-3.0-or-later
// Read-only access to what analyze.py measured: per-track loudness, onsets, notes.

// 「跟着」那格里除了分轨还能挑「每段开头」：项目里写这个名字（分轨没有这么叫的），几点由 Scene 的分段给（ctx.cuts()）
export const CUTS = "@sections";

function decode(b64) {
  const s = atob(b64), a = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i);
  return a;
}

export class Features {
  constructor(json) {
    this.fps = json.fps;
    this.duration = json.duration;
    this.mix = {};
    for (const [k, v] of Object.entries(json.mix)) this.mix[k] = decode(v);
    this.tracks = {};
    for (const [name, t] of Object.entries(json.tracks)) {
      const ev = t.notes
        ? t.notes.map((n, i) => ({ t: n[0], p: n[1], len: n[2], s: n[3] / 127, i }))
        : t.onsets.map((o, i) => ({ t: o[0], p: null, len: 0.12, s: o[1], i }));
      this.tracks[name] = { env: decode(t.env), events: ev, onsets: t.onsets.map((o, i) => ({ t: o[0], s: o[1], i })) };
    }
  }

  has(name) { return !!this.tracks[name]; }

  sample(arr, t) {
    if (!arr) return 0;
    const x = t * this.fps, i = Math.floor(x);
    if (i < 0) return arr[0] / 255;
    if (i >= arr.length - 1) return arr[arr.length - 1] / 255;
    const f = x - i;
    return (arr[i] * (1 - f) + arr[i + 1] * f) / 255;
  }

  env(name, t) { const tr = this.tracks[name]; return tr ? this.sample(tr.env, t) : 0; }

  // Peak hold with exponential release (seconds): reacts at once, falls smoothly.
  hold(name, t, release = 0.15) {
    const tr = this.tracks[name];
    if (!tr) return 0;
    const steps = Math.ceil(release * 4 * this.fps);
    let best = 0;
    for (let k = 0; k <= steps; k++) {
      const v = this.sample(tr.env, t - k / this.fps) * Math.exp(-k / this.fps / release);
      if (v > best) best = v;
    }
    return best;
  }

  mixAt(key, t) { return this.sample(this.mix[key], t); }

  events(name, kind = "events") { const tr = this.tracks[name]; return tr ? tr[kind] : []; }

  // Events with t0 <= e.t <= t1 (events sorted by time).
  between(evs, t0, t1) {
    let lo = 0, hi = evs.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (evs[m].t < t0) lo = m + 1; else hi = m; }
    const out = [];
    for (let i = lo; i < evs.length && evs[i].t <= t1; i++) out.push(evs[i]);
    return out;
  }

  // How many events happened at or before t.
  count(evs, t) {
    let lo = 0, hi = evs.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (evs[m].t <= t) lo = m + 1; else hi = m; }
    return lo;
  }

  // Sum of strength * exp(-age/decay) over recent events: a punch that stacks.
  punch(name, t, decay = 0.12, kind = "events") {
    const evs = this.events(name, kind);
    let s = 0;
    for (const e of this.between(evs, t - decay * 5, t)) s += e.s * Math.exp(-(t - e.t) / decay);
    return s;
  }
}

// Deterministic pseudo-random in [0,1) from integers.
export function rnd(a, b = 0) {
  const x = Math.sin(a * 12.9898 + b * 78.233 + 0.123) * 43758.5453;
  return x - Math.floor(x);
}
