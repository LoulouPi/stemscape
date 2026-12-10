// SPDX-License-Identifier: GPL-3.0-or-later
// Tones for the solid drawings (打击感 above 0), worked out in OKLCH so a colour stays clean when it gets darker
// or lighter. Mixing a colour toward the dark background in RGB turns gold into olive and pink into grey-brown;
// here the darker tone keeps its saturation and its hue leans the way a painter shades it (yellow and orange toward
// red, green toward teal, blue toward indigo, pink toward wine).
// Colours are [r, g, b] in 0..1 (sRGB), as everywhere else.
const lin = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
const enc = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
const c01 = (x) => Math.max(0, Math.min(1, x));

export function toLch(c) {
  const r = lin(c[0]), g = lin(c[1]), b = lin(c[2]);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [L, Math.hypot(A, B), ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360];
}

// Back to sRGB; a chroma the screen cannot show is pulled in until it fits (lightness and hue kept).
export function fromLch(lch) {
  const L = lch[0], h = (lch[2] * Math.PI) / 180;
  let C = lch[1], out = [0, 0, 0];
  for (let i = 0; i < 40; i++) {
    const a = C * Math.cos(h), b = C * Math.sin(h);
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    out = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
    if ((Math.min(...out) >= -0.0005 && Math.max(...out) <= 1.0005) || C < 0.003) break;
    C *= 0.94;
  }
  return out.map((v) => enc(c01(v)));
}

// Which way a hue leans as it gets darker: the hue it heads for.
const deepHue = (h) => (h >= 12 && h <= 115 ? 24 : h > 115 && h <= 200 ? 235 : h > 200 && h <= 320 ? 282 : 342);

// A darker tone of c: k = 0 is c itself, 1 is nearly black. The hue turns toward its deep side by up to `turn` degrees
// (scaled by k); saturation is kept (and pulled in only where the screen cannot show it).
export function shade(c, k, turn = 34) {
  const [L, C, h] = toLch(c);
  if (C < 0.025) return fromLch([L * (1 - 0.8 * k), C, h]);
  const d = ((deepHue(h) - h + 540) % 360) - 180;
  return fromLch([L * (1 - 0.74 * k), C * (1 + 0.1 * k), h + Math.sign(d) * Math.min(Math.abs(d), turn) * k]);
}

// A lighter tone of c: k = 0 is c itself, 1 is nearly white; the hue warms a little on the way.
export function tint(c, k) {
  const [L, C, h] = toLch(c);
  if (C < 0.025) return fromLch([L + (0.985 - L) * k, C, h]);
  const d = ((95 - h + 540) % 360) - 180;
  return fromLch([L + (0.985 - L) * k, C * (1 - 0.72 * k), h + Math.sign(d) * Math.min(Math.abs(d), 14) * k]);
}

// The same hue at a set lightness (0..1) with as much colour as that lightness can hold: for big quiet areas that
// must sit dark behind everything yet still read as a colour, not as black.
export function atLight(c, L, chroma = 1, turn = 34) {
  const [, C, h] = toLch(c);
  if (C < 0.004) return fromLch([L, C, h]);
  const d = ((deepHue(h) - h + 540) % 360) - 180, far = c01((0.75 - L) / 0.6);
  return fromLch([L, Math.max(C, 0.09) * chroma, h + Math.sign(d) * Math.min(Math.abs(d), turn) * far]);
}

// Between two colours by hue (the short way round the wheel), not through the grey that lies between them in RGB.
// `avoid`: a hue the way must not cross (a sunset goes from blue to gold through purple and red, never through green);
// if the short way crosses it, go the long way round.
export function mixLch(c1, c2, q, avoid = null) {
  const a = toLch(c1), b = toLch(c2);
  if (a[1] < 0.025) return fromLch([a[0] + (b[0] - a[0]) * q, b[1] * q, b[2]]);
  if (b[1] < 0.025) return fromLch([a[0] + (b[0] - a[0]) * q, a[1] * (1 - q), a[2]]);
  let d = ((b[2] - a[2] + 540) % 360) - 180;
  if (avoid != null) { const u = (((avoid - a[2]) * Math.sign(d) % 360) + 360) % 360; if (u < Math.abs(d)) d -= Math.sign(d) * 360; }
  return fromLch([a[0] + (b[0] - a[0]) * q, a[1] + (b[1] - a[1]) * q, a[2] + d * q]);
}
