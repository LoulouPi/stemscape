// SPDX-License-Identifier: GPL-3.0-or-later
// Scene elements. Each one is driven by one or more tracks and draws one part of the picture.
// Every element is a pure function of time: rendering frame t never depends on frame t-1,
// so preview can seek anywhere and export gives the same picture.
import { rnd } from "./features.js";
import { shade, tint, atLight, toLch, mixLch } from "./color.js";

const TAU = Math.PI * 2;
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const mixc = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
const add = (c, k) => [c[0] * k, c[1] * k, c[2] * k, 1];           // for additive draws
const over = (c, o) => [c[0] * o, c[1] * o, c[2] * o, o];          // premultiplied for alpha draws
const easeOutBack = (x) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); };
const pc = (f, key) => f.pal[key] || f.pal.a;
// pow that never sees a negative base (an age can overshoot its life by 1e-15 on a bar line)
const pw = (x, e) => Math.pow(Math.max(0, x), e);
const hexOf = (h) => { const n = parseInt(String(h).replace("#", ""), 16) || 0; return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };
// How bright the solid drawings (打击感 above 0) stand: close to the palette's own colour, a little down while the
// song is quiet. A flat colour pulled far down just looks dirty; the quiet comes from less movement, not from mud.
const solidK = (f) => 0.74 + 0.26 * f.I;
// The picture's own dark behind the solid drawings: the background colour's hue (the main colour's if the background
// is plain black or grey) at lightness L, holding as much colour as that lightness can.
const deepBase = (pal, L) => (toLch(pal.bg)[1] >= 0.012 ? atLight(pal.bg, L, 1.15, 0) : atLight(pal.a, L));

function circle(cx, cy, r, n = 128, deform = null) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * TAU, rr = deform ? r * deform(a) : r;
    pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
  }
  return pts;
}
function ellipse(cx, cy, rx, ry, n = 48) {
  const pts = [];
  for (let i = 0; i <= n; i++) { const a = (i / n) * TAU; pts.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]); }
  return pts;
}
function pitchRange(evs) {
  let lo = 1e9, hi = -1e9;
  for (const e of evs) if (e.p != null) { lo = Math.min(lo, e.p); hi = Math.max(hi, e.p); }
  return lo > hi ? [0, 1] : [lo, Math.max(hi, lo + 1)];
}
const smooth01 = (x) => { const u = clamp(x); return u * u * (3 - 2 * u); };
// ---------------------------------------------------------------- 霓虹灯（hit 0 那条路）公用的几样
// 一根灯管从下往上四层：暗缝（一道黑，把它从背后的光里托出来）、彩晕、灯身、亮芯（往白里烧）。w 是亮芯看上去的粗细
// （像素，1080p 上主角 5–6、配角 2.5、细节 1），k 亮度，hot 过载（0–1.5：鼓点那下芯变粗、灯身往白里烧），ink 暗缝多重
// （0 不要），alphas 每个点各自的浓淡。f.surge 是全场一起过载（平时 0，重击写它），每根灯管都加上。
// 过载靠变粗、变白，亮度只加一点，进泛光的量反而收（gd）：芯本来就顶着白，再加的亮度屏上看不见，全进了泛光，糊成一片、
// 整屏跟着闪（量过：芯加 1.0 倍、不收泛光时，光一个圈每下底鼓就把整屏平均亮度抬 20 级）。
const WHITE = [1, 1, 1];
// 四层各自的 [宽, 颜色, 进泛光多少, 叠法]
function tubeLayers(f, w, col, k, hot, ink) {
  hot += f.surge;
  const wc = w * (1 + 0.6 * hot), gd = 1 / (1 + 0.5 * hot), out = [];
  if (ink > 0) out.push([wc * 11, [0, 0, 0, ink], 0, "alpha"]);
  out.push([wc * 18, add(col, 0.06 * k * (1 + 0.25 * hot)), 0.2 * gd, "add"]);
  out.push([wc * 6.5, add(mixc(col, WHITE, 0.35 * Math.min(1, hot)), 0.5 * k * (1 + 0.2 * hot)), 0.7 * gd, "add"]);
  out.push([wc * 2.6, add(mixc(col, WHITE, 0.78), (0.95 + 0.45 * hot) * k), 0.8 * gd, "add"]);
  return out;
}
export function tube(f, pts, w, col, k = 1, hot = 0, ink = 0.55, alphas = null) {
  if (f.fault) k *= faultK(f, pts[pts.length >> 1], w);
  for (const [lw, lc, glow, blend] of tubeLayers(f, w, col, k, hot, ink)) f.r.line(pts, lw, lc, glow, blend, alphas);
}
// 一小段两头圆的灯管（频谱的短灯管、头上的亮点）：四层跟 tube 一样，每层两头各补半个圆光，不是平头
function tubeBar(f, x0, y0, x1, y1, w, col, k = 1, hot = 0, ink = 0.55) {
  if (f.fault) k *= faultK(f, [(x0 + x1) / 2, (y0 + y1) / 2], w);
  for (const [lw, lc, glow, blend] of tubeLayers(f, w, col, k, hot, ink)) capsule(f.r, x0, y0, x1, y1, lw, lc, glow, blend);
}
// 一层：中间是画线的软边，两头各接半个圆光（跟 pill 一样的拼法，pill 是实心的）
function capsule(r, x0, y0, x1, y1, w, col, glow, blend) {
  const dx = x1 - x0, dy = y1 - y0, L = Math.hypot(dx, dy);
  if (L < 0.5) { r.quad(r.dot, blend, x0, y0, w, w, 0, col, glow); return; }
  const ux = dx / L, uy = dy / L, rot = Math.atan2(uy, ux) + Math.PI / 2;
  r.line([[x0, y0], [x1, y1]], w, col, glow, blend);
  r.quad(r.dot, blend, x1 + (ux * w) / 4, y1 + (uy * w) / 4, w, w / 2, rot, col, glow, [0, 0, 1, 0.5]);
  r.quad(r.dot, blend, x0 - (ux * w) / 4, y0 - (uy * w) / 4, w, w / 2, rot, col, glow, [0, 0.5, 1, 1]);
}
// 圆角矩形的点（闭合，从右上角那段弧起），每个角 6 段：招牌、视频块的框
function rrect(cx, cy, w, h, rad) {
  rad = Math.min(rad, w / 2, h / 2);
  const x0 = cx - w / 2 + rad, x1 = cx + w / 2 - rad, y0 = cy - h / 2 + rad, y1 = cy + h / 2 - rad, pts = [];
  for (const [ox, oy, a0] of [[x1, y0, -Math.PI / 2], [x1, y1, 0], [x0, y1, Math.PI / 2], [x0, y0, Math.PI]])
    for (let i = 0; i <= 6; i++) { const a = a0 + (i / 6) * (Math.PI / 2); pts.push([ox + Math.cos(a) * rad, oy + Math.sin(a) * rad]); }
  pts.push(pts[0]);
  return pts;
}
// 一个字外面那一圈灯管的贴图：粗描边里挖掉细一点的描边和字面。w、h 跟这个字的 glyph 一样大（四周留的边够描边伸出去）
function neonRingTex(r, font, ch, size, w, h) {
  const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
  const q = cv.getContext("2d");
  q.font = font; q.textAlign = "center"; q.textBaseline = "middle"; q.lineJoin = "round"; q.strokeStyle = q.fillStyle = "#fff";
  const wo = size * 0.21, wi = wo - Math.max(3, size * 0.036) * 2;
  q.lineWidth = wo; q.strokeText(ch, w / 2, h / 2);
  q.globalCompositeOperation = "destination-out";
  q.lineWidth = wi; q.strokeText(ch, w / 2, h / 2); q.fillText(ch, w / 2, h / 2);
  return r.texture(cv, true);
}
// 霓虹灯的几个字（歌词、歌名卡）：先把每个字后面压暗（vis 字在不在），再画外面那圈灯管（rc），再是字面的晕（col）和烧白的
// 字面。k 这一帧亮几成（通电、断电、忽明忽暗都在里面），heat 过载。分几遍画，后一个字的暗边盖不到前一个字的灯管
function neonChars(f, parts) {
  const r = f.r, sg = f.surge;
  for (const q of parts) r.quad(q.G.sil, "alpha", q.x, q.y, q.w, q.h, 0, [0, 0, 0, 0.7 * q.vis], 0);
  for (const q of parts) if (q.ring && q.k > 0) r.quad(q.ring, "add", q.x, q.y, q.w, q.h, 0, add(q.rc, (0.9 + 0.4 * (q.heat + sg)) * q.k), 0.8);
  for (const q of parts) if (q.k > 0) r.quad(q.G.fill, "add", q.x, q.y, q.w, q.h, 0, add(q.col, 0.3 * (1 + sg) * q.k), 0.8);
  for (const q of parts) { const v = 0.96 * (0.35 * q.vis + 0.65 * q.k); r.quad(q.G.fill, "alpha", q.x, q.y, q.w, q.h, 0, [v, v, v, v], 0.08); }
}
// 灯管映在地面上的倒影：只有发虚的两层，没有芯。点（上下翻过去、压扁）和越往下越淡的浓淡由画它的那样算好。
function tubeGhost(f, pts, w, col, k, alphas) {
  f.r.line(pts, w * 16, add(col, 0.07 * k), 0.3, "add", alphas);
  f.r.line(pts, w * 5, add(col, 0.22 * k), 0.6, "add", alphas);
}
// 通电、断电：刚通上电闪两下才稳住，快灭时抖一下。age 亮了多久、left 离灭掉还有多久（秒），回这一帧的亮度倍数
// （一格是 1/30 秒）。
export const POWER_ON = [1, 0.12, 1, 0.45, 1, 1, 0.7], POWER_OFF = [0.2, 0.9, 0.3];
const powerFlick = (age, left) => POWER_ON[Math.floor(age * 30)] ?? POWER_OFF[Math.floor(left * 30)] ?? 1;
// 接触不良：f.fault 是这一帧的几条（重击过后、撕画面那几帧在 pre 里写，平时 null）。每条 { hit(m), k }：灯管中间那一点 m
// 被它抽中，这一帧亮度乘 k（0 是断电，只剩暗缝）。只抽亮芯 2 像素以上的（主角、配角那两档）：细的混在网格、刻度里，
// 断了也看不出来
function faultK(f, m, w) {
  if (w < (2 * f.H) / 1080) return 1;
  let k = 1;
  for (const q of f.fault) if (q.hit(m)) k *= q.k;
  return k;
}
function addFault(f, hit, k) { (f.fault || (f.fault = [])).push({ hit, k }); }
// 按格子（64 像素）随机抽 p 成：同一个 seed 抽中同一批
const faultCells = (p, seed) => (m) => rnd(Math.round(m[0] / 64) * 157 + Math.round(m[1] / 64), seed) < p;
// 按方向抽：中间那一点在 (cx, cy) 看过去落在这几个方向 ±wd 弧度以内的（圈外那一圈短灯管一个方向正好一段）
const faultDirs = (cx, cy, dirs, wd) => (m) => {
  const a = Math.atan2(m[1] - cy, m[0] - cx);
  return dirs.some((d) => Math.abs(Math.atan2(Math.sin(a - d), Math.cos(a - d))) < wd);
};
// 重击过后一两段灯管接触不良，0.7 秒里闪的样子（一格 1/30 秒）
const BAD_CONTACT = [0, 1, 0, 0, 1, 0.3, 1, 1, 0, 1, 1, 1, 0.2, 1, 1, 1, 1, 0, 1, 1, 1];
// 范围框（小星闪、闪电、落星；c.area = [左, 右, 上, 下]，占画面宽、高的几成）。home 是这样效果原来铺的那一片（像素
// [x0, x1, y0, y1]）：照原来算出的位置，按它在 home 里的几成，放进框里同样的几成。没框就原样；只挪位置，大小不跟着缩。
function areaMap(c, home, W, H) {
  const a = c.area;
  if (!a) return { x: (x) => x, y: (y) => y };
  const [hx0, hx1, hy0, hy1] = home, sx = ((a[1] - a[0]) * W) / (hx1 - hx0), sy = ((a[3] - a[2]) * H) / (hy1 - hy0);
  return { x: (x) => a[0] * W + (x - hx0) * sx, y: (y) => a[2] * H + (y - hy0) * sy };
}
// Running integral of a track's loudness: a phase that moves faster while the track is loud, yet depends on t alone.
function loudPhase(F, name) {
  const tr = F.tracks[name];
  if (!tr) return null;
  const env = tr.env, n = env.length, fps = F.fps, cum = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) cum[i + 1] = cum[i] + env[i] / 255 / fps;
  return (t) => {
    const x = clamp(t * fps, 0, n), i = Math.min(n - 1, Math.floor(x));
    return cum[i] + (cum[i + 1] - cum[i]) * (x - i);
  };
}
// F.hold for the full-mix bands (low / mid / high).
function mixHold(F, key, t, release) {
  const arr = F.mix[key];
  if (!arr) return 0;
  const steps = Math.ceil(release * 4 * F.fps);
  let best = 0;
  for (let k = 0; k <= steps; k++) {
    const v = F.sample(arr, t - k / F.fps) * Math.exp(-k / F.fps / release);
    if (v > best) best = v;
  }
  return best;
}
// A bar with round ends: the disc texture's middle row for the body, half discs for the caps.
function pill(r, x0, y0, x1, y1, w, col, glow, blend = "add") {
  const dx = x1 - x0, dy = y1 - y0, L = Math.hypot(dx, dy);
  if (L < 0.5) { r.quad(r.disc, blend, x0, y0, w, w, 0, col, glow); return; }
  const ux = dx / L, uy = dy / L, rot = Math.atan2(uy, ux) + Math.PI / 2;
  r.quad(r.disc, blend, (x0 + x1) / 2, (y0 + y1) / 2, w, L, rot, col, glow, [0, 0.5, 1, 0.5]);
  r.quad(r.disc, blend, x1 + (ux * w) / 4, y1 + (uy * w) / 4, w, w / 2, rot, col, glow, [0, 0, 1, 0.5]);
  r.quad(r.disc, blend, x0 - (ux * w) / 4, y0 - (uy * w) / 4, w, w / 2, rot, col, glow, [0, 0.5, 1, 1]);
}
const arcPts = (cx, cy, rad, a0, a1) => {
  const m = Math.max(2, Math.ceil((Math.abs(a1 - a0) * rad) / 9)), pts = [];
  for (let q = 0; q <= m; q++) { const a = a0 + ((a1 - a0) * q) / m; pts.push([cx + Math.cos(a) * rad, cy + Math.sin(a) * rad]); }
  return pts;
};

// ---------------------------------------------------------------- camera (runs first)
class Camera {
  constructor(c) { this.c = Object.assign({ kickZoom: 0.012, drift: 6, rollZoom: 0.035, energyZoom: 0.02 }, c); }
  pre(f) {
    const c = this.c, F = f.F, t = f.t;
    f.cam.zoom += c.energyZoom * f.I;
    if (c.kick) f.cam.zoom += c.kickZoom * Math.min(1.5, F.punch(c.kick, t, 0.1));
    if (c.roll) {
      const n = F.between(F.events(c.roll), t - 1.0, t).length;
      f.cam.zoom += c.rollZoom * clamp(n / 12);
    }
    f.cam.x += Math.sin(t * 0.27) * c.drift;
    f.cam.y += Math.cos(t * 0.21) * c.drift * 0.6;
    f.cam.rot += Math.sin(t * 0.13) * 0.004;
  }
  draw() {}
}

// ---------------------------------------------------------------- sky: background, fog, far stars, horizon glow
// style: fog (colour fog drifting), aurora (curtains of light), sunset (striped retro sun with afterglow)
class Sky {
  constructor(c, ctx) {
    this.c = Object.assign({ horizon: 0.64, stars: 150, fog: 5 }, c);
    this.style = this.c.style || "fog";
    if (this.c.track) this.phase = loudPhase(ctx.F, this.c.track);
  }
  // 霓虹灯的落日坐在哪、多大，先告诉地面：地面画完底色照着画倒影（没有地面就没有倒影）
  pre(f) { if (!(this.c.hit > 0) && this.style === "sunset") f.layout.sun = this.sunAt(f); }
  sunAt(f) {
    const env = this.c.track ? f.F.hold(this.c.track, f.t, 0.4) : 0.5;
    return { x: f.W / 2, R: f.H * 0.26 * (1 + 0.04 * env), env, flow: 0.3 * f.t + (this.phase ? 0.5 * this.phase(f.t) : 0) };
  }
  draw(f) {
    const { r, W, H, t, F, pal } = f, c = this.c, hz = c.horizon * H;
    const env = c.track ? F.hold(c.track, t, 0.4) : 0.5;
    r.setXf(f.xf(0.1));
    // hit > 0 (the rays): the sky itself is a deep colour, not near-black with something faint laid over it
    const deep = c.hit > 0;
    // 霓虹灯：上头压到近黑，地平线上只微微透一点主色（大片的光把整幅画抬成一片雾，灯管就立不起来）
    const top = deep ? deepBase(pal, 0.15) : mixc(pal.bg, [0, 0, 0], 0.62), low = deep ? deepBase(pal, 0.2 + 0.03 * f.I) : mixc(pal.bg, pal.a, 0.03 + 0.05 * f.I);
    r.quadPts(r.white, "alpha", [[-60, -60], [W + 60, -60], [W + 60, hz + 40], [-60, hz + 40]],
      [over(top, 1), over(top, 1), over(low, 1), over(low, 1)], 0);
    if (deep) {
      if (this.style === "aurora") this.curtains(f, hz, env);
      else if (this.style === "sunset") this.bands(f, hz, env);
      else this.rays(f, hz, env);
    } else if (this.style === "aurora") this.neonAurora(f, hz, env);
    else if (this.style !== "sunset") this.mist(f, hz, env);
    r.setXf(f.xf(0.05));
    if (deep) {
      for (let i = 0; i < c.stars; i++) {
        const x = ((rnd(i, 1) * W + t * (2 + 6 * rnd(i, 3))) % (W + 40)) - 20, y = rnd(i, 2) * hz * 0.96;
        const k = 0.25 + 0.25 * Math.sin(t * (0.8 + 2 * rnd(i, 4)) + i);
        const s = 3 + 4 * rnd(i, 5);
        r.quad(r.dot, "add", x, y, s, s, 0, add(pal.hi, k), 0.6);
      }
    } else this.neonStars(f, hz);
    if (this.style === "sunset") { if (deep) this.sun(f, hz, env); else this.neonSun(f, hz); }
    r.setXf(f.xf(0.2));
    const low2 = F.mixAt("low", t);
    if (deep) r.quad(r.dot, "add", W / 2, hz, W * 2.4, H * 0.18, 0, add(pal.a, (0.1 + 0.28 * env + 0.2 * low2) * (0.4 + 0.6 * f.I)), 0.5);
    else r.quad(r.dot, "add", W / 2, hz, W * 2.0, H * 0.075, 0, add(pal.a, (0.05 + 0.12 * env + 0.07 * low2) * (0.4 + 0.6 * f.I)), 0.15);     // 霓虹灯：地平线只留窄窄一道
  }

  // hit > 0: a big structure behind everything instead of drifting fog. Solid rays from the heart of the picture
  // (the ring if there is one), two tones, with a slow living twist; they turn faster and stand out more while the
  // pad is loud. They never jump with a beat: the whole background flashing is the cheapest effect there is.
  rays(f, hz, env) {
    const { r, W, H, t, pal } = f, c = this.c, L = f.layout.ring || { x: W / 2, y: H * 0.4 };
    const N = 18, span = TAU / N, Rm = Math.hypot(W, H) * 1.2, M = 10;
    const turn = t * 0.03 + (this.phase ? 0.35 * this.phase(t) : 0), twist = 0.12 + 0.08 * Math.sin(t * 0.21);
    // the lit rays are one tone up from the sky they lie on, in the main colour's deep tone; a loud pad parts the two
    // tones further. Opaque and flat: a faint see-through ray over near-black is just grey.
    const cl = atLight(pal.a, 0.245 + 0.05 * env + 0.03 * f.I), base = deepBase(pal, 0.17);
    const at = (a, rad) => { const b = a + twist * Math.log(1 + rad / 120); return [L.x + Math.cos(b) * rad, L.y + Math.sin(b) * rad]; };
    for (let i = 0; i < N; i += 2) {
      const a0 = turn + i * span, a1 = a0 + span;
      for (let q = 0; q < M; q++) {
        const r0 = 30 + (Rm * q * q) / (M * M), r1 = 30 + (Rm * (q + 1) * (q + 1)) / (M * M);
        const c0 = over(mixc(cl, base, 0.55 * (q / M)), 1), c1 = over(mixc(cl, base, 0.55 * ((q + 1) / M)), 1);
        r.quadPts(r.white, "alpha", [at(a0, r0), at(a1, r0), at(a1, r1), at(a0, r1)], [c0, c0, c1, c1], 0);
      }
    }
  }

  // hit > 0, aurora: curtains with weight instead of soft light. Each is a solid sheet in hard steps (a light hem with
  // a dark edge under it, the body, a darker upper part that thins out upward in broad round folds); its folds are
  // two-tone stripes that keep sliding sideways. The louder the pad, the taller the folds and the faster the slide.
  // No beat ever flashes it. (Sharp spikes on top read as a spectrum graph, not an aurora.)
  curtains(f, hz, env) {
    const { r, W, t, pal } = f;
    const ph = 0.06 * t + (this.phase ? 0.3 * this.phase(t) : 0.2 * t);
    const dim = 0.72 + 0.28 * f.I, ink = mixc(pal.bg, [0, 0, 0], 0.7);
    const NC = 320, x0 = -80, step = (W + 160) / NC, hm = 9;
    // tones of the two ends (main colour, second colour), worked out once a frame; each column mixes between them
    const T = [pal.a, pal.b].map((cc) => ({ hem: tint(cc, 0.4), body0: shade(cc, 0.5), body1: shade(cc, 0.28), top0: shade(cc, 0.74), top1: shade(cc, 0.52) }));
    const tone = (key, w) => mixc(T[0][key], T[1][key], w);
    // [hem height (of the sky), curtain height (of the sky), weight, seed]; the faint ones behind
    for (const [by, bh, bk, s] of [[0.3, 0.3, 0.45, 3.7], [0.55, 0.3, 0.6, 1.9], [0.42, 0.42, 1, 0]]) {
      const P = [];
      for (let i = 0; i <= NC; i++) {
        const x = x0 + i * step, u = (x - W / 2) / (W / 2);
        const yb = hz * (by + 0.12 * u * u) + hz * 0.05 * Math.sin(x * 0.0035 + ph * 1.3 + s) + hz * 0.02 * Math.sin(x * 0.009 - ph * 0.8 + s * 2);
        const ray = pw(0.5 + 0.5 * Math.sin(x * 0.042 + ph * 1.6 + s * 3), 2.5) * (0.6 + 0.4 * Math.sin(x * 0.11 - ph * 1.1 + s * 5));
        const swell = 0.5 + 0.5 * Math.sin(x * 0.011 + ph * 1.2 + s * 3);   // broad round folds for the height
        const fold = clamp(ray), h = hz * bh * (0.45 + 0.6 * swell + 0.15 * fold) * (0.75 + 0.45 * env);
        const o = smooth01((1.12 - Math.abs(u)) / 0.45) * (0.55 + 0.45 * bk);
        const wq = 0.5 + 0.5 * Math.sin(x * 0.0024 + ph * 0.4 + s);
        const st = smooth01((fold - 0.3) / 0.12);   // stripes: nearly hard edges that still slide smoothly
        P.push({
          x, yb, h,
          ink: over(ink, 0.8 * o),
          hem: over(tone("hem", wq).map((v) => v * dim), o),
          body: over(mixc(tone("body0", wq), tone("body1", wq), st).map((v) => v * dim), o),
          top: over(mixc(tone("top0", wq), tone("top1", wq), st).map((v) => v * dim), o * 0.85),
          tip: [0, 0, 0, 0],
        });
      }
      for (let i = 0; i < NC; i++) {
        const A = P[i], B = P[i + 1], ma = A.yb - A.h * 0.38, mb = B.yb - B.h * 0.38;
        r.quadPts(r.white, "alpha", [[A.x, A.yb], [B.x, B.yb], [B.x, B.yb + 6], [A.x, A.yb + 6]], [A.ink, B.ink, B.ink, A.ink], 0);
        r.quadPts(r.white, "alpha", [[A.x, A.yb - hm], [B.x, B.yb - hm], [B.x, B.yb], [A.x, A.yb]], [A.hem, B.hem, B.hem, A.hem], 0);
        r.quadPts(r.white, "alpha", [[A.x, ma], [B.x, mb], [B.x, B.yb - hm], [A.x, A.yb - hm]], [A.body, B.body, B.body, A.body], 0);
        r.quadPts(r.white, "alpha", [[A.x, A.yb - A.h], [B.x, B.yb - B.h], [B.x, mb], [A.x, ma]], [A.tip, B.tip, B.top, A.top], 0);
      }
    }
  }

  // hit > 0, sunset: a poster sky instead of a soft afterglow. Solid bands step from cool at the top to warm at the
  // horizon, their edges slow waves rolling sideways (faster and deeper while the pad is loud), a faint dark seam on each.
  bands(f, hz, env) {
    const { r, W, t, pal } = f, ink = mixc(pal.bg, [0, 0, 0], 0.7);
    const ph = 0.12 * t + (this.phase ? 0.6 * this.phase(t) : 0);
    const Q = [0.3, 0.48, 0.63, 0.76, 0.88], NC = 120, x0 = -80, step = (W + 160) / NC;
    const warm = mixc(pal.c, pal.a, 0.35), lift = 0.03 * env + 0.03 * f.I;
    // edge 0 is above the picture, edge Q.length + 1 just under the horizon
    const edge = (i, x) => (i === 0 ? -80 : i > Q.length ? hz + 4
      : hz * Q[i - 1] + hz * 0.022 * (1 + 0.6 * env) * Math.sin(x * 0.004 * (1 + 0.35 * i) + ph * (0.7 + 0.3 * i) + i * 1.3));
    for (let i = 0; i <= Q.length; i++) {
      const q = i / Q.length, cl = atLight(mixLch(pal.b, warm, q, 150), 0.16 + 0.3 * q * q + lift, 1, 34 * (1 - q));
      for (let k = 0; k < NC; k++) {
        const xa = x0 + k * step, xb = xa + step;
        r.quadPts(r.white, "alpha", [[xa, edge(i, xa)], [xb, edge(i, xb)], [xb, edge(i + 1, xb)], [xa, edge(i + 1, xa)]], over(cl, 1), 0);
      }
    }
    for (let i = 1; i <= Q.length; i++) {
      const pts = [];
      for (let k = 0; k <= NC; k++) { const x = x0 + k * step; pts.push([x, edge(i, x)]); }
      r.line(pts, 3, over(ink, 0.35), 0, "alpha", null, r.band);
    }
  }

  // 霓虹灯的星分三档：七成是针尖大的暗星、几乎不动；两成多亮一点、慢慢眨；剩下几颗大星带十字光，眨得明显。都慢慢往右漂
  neonStars(f, hz) {
    const { r, W, H, t, pal } = f, c = this.c, S = H / 1080;
    for (let i = 0; i < c.stars; i++) {
      const x = ((rnd(i, 1) * W + t * (2 + 6 * rnd(i, 3))) % (W + 40)) - 20, y = rnd(i, 2) * hz * 0.96;
      const tier = rnd(i, 9), tw = 0.5 + 0.5 * Math.sin(t * (0.8 + 2 * rnd(i, 4)) + i);
      if (tier < 0.7) {
        const s = (2.6 + 1.2 * rnd(i, 5)) * S;
        r.quad(r.dot, "add", x, y, s, s, 0, add(pal.hi, 0.32 + 0.08 * tw), 0.1);
      } else if (tier < 0.94) {
        const s = (3.8 + 1.6 * rnd(i, 5)) * S;
        r.quad(r.dot, "add", x, y, s, s, 0, add(pal.hi, 0.3 + 0.35 * tw), 0.35);
      } else {
        const tw3 = pw(0.5 + 0.5 * Math.sin(t * (1.1 + 1.7 * rnd(i, 8)) + i * 2.3), 3), g = (22 + 26 * rnd(i, 6)) * S * (0.6 + 0.6 * tw3);
        r.quad(r.dot, "add", x, y, 6.5 * S, 6.5 * S, 0, add(pal.hi, 0.6 + 0.3 * tw3), 0.6);
        r.quad(r.spark, "add", x, y, g, g, 0, add(mixc(i % 2 ? pal.b : pal.a, WHITE, 0.6), 0.25 + 0.75 * tw3), 0.7);
      }
    }
  }

  // 霓虹灯的色雾：几条很淡的光带横在天上慢慢漂，浓淡沿着走起伏，主色、副色错开；一条宽的软光里裹一条窄一点的。亮度封顶、
  // 不进泛光（大片的软光一进泛光整幅就灰了）。铺底响起来光带亮一点。条数照「色雾多密」（fog）：5 是三条，最多四条
  mist(f, hz, env) {
    const { r, W, H, t, pal } = f, nb = Math.min(4, Math.round(this.c.fog * 0.6)), NP = 40;
    const k = Math.min(0.085, (0.03 + 0.055 * env) * (0.5 + 0.5 * f.I)), ph = this.phase ? 0.12 * this.phase(t) : 0;
    for (let i = 0; i < nb; i++) {
      const yc = hz * (nb > 1 ? 0.2 + (0.45 * i) / (nb - 1) : 0.4), pts = [], aw = [], an = [];
      for (let q = 0; q <= NP; q++) {
        const x = -240 + ((W + 480) * q) / NP, end = q === 0 || q === NP ? 0 : 1;
        pts.push([x, yc + hz * 0.06 * Math.sin(x * 0.0016 + t * 0.03 * (1 + 0.4 * i) + i * 2.1) + hz * 0.025 * Math.sin(x * 0.0043 - t * 0.05 + i)]);
        aw.push(end * (0.35 + 0.65 * pw(0.5 + 0.5 * Math.sin(x * 0.0019 - t * 0.04 * (1 + 0.3 * i) - ph + i * 1.3), 1.5)));
        an.push(end * pw(0.5 + 0.5 * Math.sin(x * 0.0031 + t * 0.06 * (1 + 0.2 * i) + ph + i * 2.7), 2.5));
      }
      const col = i % 2 ? pal.b : pal.a;
      r.line(pts, H * 0.13, add(col, 0.55 * k), 0, "add", aw);
      r.line(pts, H * 0.035, add(mixc(col, WHITE, 0.15), k), 0, "add", an);
    }
  }

  // 霓虹灯的极光：两层光帘上下错开、中间留黑。各自一根波浪形的亮灯管当下沿，慢慢游；往上一簇簇竖线，主的几根粗、亮、高，
  // 中间夹细的矮的；每簇后面垫一片很淡的光，从下沿往上渐隐（亮度封顶、不进泛光），是一片帘子，不是灯管上长了一排刺。
  // 竖线下半截主色渐到副色，上半截副色淡到没有。铺底越响帘子越高越亮（前面那层最高到 0.2 屏高），不响时矮回去；不跟鼓闪
  neonAurora(f, hz, env) {
    const { r, W, H, t, pal } = f, S = H / 1080, z = [0, 0, 0, 1];
    const ph = 0.05 * t + (this.phase ? 0.25 * this.phase(t) : 0.15 * t), lit = (0.3 + 0.7 * env) * (0.45 + 0.55 * f.I);
    const ca = mixc(pal.a, WHITE, 0.2), cb = pal.b;
    // [下沿高低（天空高的几成）, 帘子最高（屏高的几成）, 亮度, 下沿亮芯粗细（像素）, 竖线隔多远（像素）, 种子]；远的那层先画
    for (const [by, bh, bk, w, gap, s] of [[0.14, 0.12, 0.55, 1.2, 15, 3.7], [0.46, 0.2, 1, 2.2, 10, 0]]) {
      const n = Math.ceil((W + 160) / (gap * S)), C = [], hem = [], al = [];
      for (let q = 0; q <= n; q++) {
        const x = -80 + q * gap * S, u = (x - W / 2) / (W / 2);
        const y = hz * (by + 0.1 * u * u) + hz * 0.03 * Math.sin(x * 0.004 + ph * 1.3 + s) + hz * 0.012 * Math.sin(x * 0.011 - ph * 0.9 + s * 2);
        const edge = smooth01((1.1 - Math.abs(u)) / 0.4);
        // 褶：一簇簇亮的竖线又高又亮，簇和簇之间暗下去
        const fold = clamp(pw(0.5 + 0.5 * Math.sin(x * 0.022 + ph * 1.4 + s * 3), 2.2) * (0.55 + 0.45 * Math.sin(x * 0.006 - ph * 0.7 + s * 5)) * 1.25);
        C.push({ x, y, h: H * bh * (0.25 + 0.75 * fold) * (0.3 + 0.7 * env), k: bk * lit * edge * (0.12 + 0.88 * fold) });
        hem.push([x, y]); al.push(edge * (0.55 + 0.45 * fold));
      }
      // 帘子那片淡光：下半截主色渐到副色，上半截副色淡到没有
      for (let q = 0; q < n; q++) {
        const A = C[q], B = C[q + 1], la = Math.min(0.14, 0.35 * A.k), lb = Math.min(0.14, 0.35 * B.k);
        const ma = A.y - 0.4 * A.h, mb = B.y - 0.4 * B.h, A1 = add(cb, 0.6 * la), B1 = add(cb, 0.6 * lb);
        r.quadPts(r.white, "add", [[A.x, ma], [B.x, mb], [B.x, B.y], [A.x, A.y]], [A1, B1, add(ca, lb), add(ca, la)], 0);
        r.quadPts(r.white, "add", [[A.x, A.y - A.h], [B.x, B.y - B.h], [B.x, mb], [A.x, ma]], [z, z, B1, A1], 0);
      }
      // 竖线：隔一根是主的（亮芯 1.8 像素、亮一档、全高），中间夹细的（0.8 像素、矮一半、暗）。一根两层（软的宽一点、亮的细一点）
      C.forEach((P, q) => {
        const main = q % 2 === 0, h = P.h * (main ? 1 : 0.5), k = P.k * (main ? 1.25 : 0.6);
        if (k < 0.01 || h < 2) return;
        const ym = P.y - 0.4 * h, yt = P.y - h, x = P.x;
        for (const [lw, m, g] of main ? [[11.5 * S, 0.5, 0], [4.7 * S, 2.2, 0.2]] : [[5 * S, 0.3, 0], [2.1 * S, 1.4, 0.15]]) {
          const hw = lw / 2, a0 = add(ca, k * m), a1 = add(cb, 0.45 * k * m);
          r.quadPts(r.lineTex, "add", [[x + hw, P.y], [x + hw, ym], [x - hw, ym], [x - hw, P.y]], [a0, a1, a1, a0], g);
          r.quadPts(r.lineTex, "add", [[x + hw, ym], [x + hw, yt], [x - hw, yt], [x - hw, ym]], [a1, z, z, a1], g);
        }
      });
      tube(f, hem, w * S, ca, 1.1 * bk * lit, 0, 0, al);
    }
  }

  // 霓虹灯的落日：坐在地平线上的半个太阳。轮廓一根灯管；里面一条条横灯管，越往下越粗、隔得越开，慢慢往下流（铺底响时流得快、
  // 亮一点），颜色从顶上的点缀色往下渐到主色。里面压黑，挡住后面的星；背后只垫一层很淡、不进泛光的光。倒影归地面画（sunGhost）。
  // 太阳坐在地平线上，跟地面同一个景深（0.55）：镜头推近时底边还贴着地平线，不浮起来
  neonSun(f, hz) {
    const { r, H, pal } = f, L = f.layout.sun || this.sunAt(f), S = H / 1080, cx = L.x, R = L.R;
    r.setXf(f.xf(0.55));
    const lit = (0.55 + 0.45 * L.env) * (0.5 + 0.5 * f.I), warm = mixc(pal.c, pal.a, 0.45);
    r.quad(r.dot, "add", cx, hz, R * 3, R * 2.2, 0, add(warm, 0.06 * lit), 0);
    r.quad(r.disc, "alpha", cx, hz - R / 2, 2 * R, R, 0, [0, 0, 0, 0.82], 0, [0, 0, 1, 0.5]);
    const N = 8, frac = ((L.flow % 1) + 1) % 1;
    for (let k = -1; k < N; k++) {
      const q = (k + frac) / N;
      if (q <= 0 || q >= 1) continue;
      const u = 0.2 + 0.8 * pw(q, 1.5), dy = (1 - u) * R, half = Math.sqrt(Math.max(0, R * R - dy * dy)) * 0.94 - 4 * S;
      if (half < 4 * S) continue;
      const o = smooth01(q / 0.15) * smooth01((1 - q) / 0.06), col = mixc(mixc(pal.c, WHITE, 0.15), pal.a, u);
      tubeBar(f, cx - half, hz - dy, cx + half, hz - dy, (0.9 + 3.2 * u) * S, col, (0.55 + 0.35 * u) * lit * o, 0, 0);
    }
    tube(f, arcPts(cx, hz, R, Math.PI, TAU), 3.2 * S, warm, 0.95 * lit, 0, 0.5);
  }

  // hit > 0: a retro sun sitting on the horizon, its lower half cut by bars that thicken downward and drift down slowly;
  // solid rings roll out of it like heat (faster while the pad is loud), a dark rim behind it.
  sun(f, hz, env) {
    const { r, W, H, t, pal } = f;
    r.setXf(f.xf(0.08));
    const R = H * 0.19 * (1 + 0.05 * env), cx = W / 2, cy = hz - R * (0.42 + 0.1 * env), top = cy - R;
    const lit = 0.6 + 0.12 * f.I + 0.1 * env;
    const ink = mixc(pal.bg, [0, 0, 0], 0.7), dim = 0.45 + 0.55 * f.I, cl = mixc(pal.c, pal.a, 0.5).map((v) => v * dim);
    const u = t * 0.35 + (this.phase ? 0.9 * this.phase(t) : 0);
    for (let k = 0; k < 4; k++) {
      const a = (((u + k / 4) % 1) + 1) % 1, ring = circle(cx, cy, R * (1.08 + 1.9 * a), 128);
      const w = R * 0.1 * pw(1 - a, 1.2) + 2, o = pw(1 - a, 1.5) * smooth01(a / 0.08);
      r.line(ring, w + 8, over(ink, 0.7 * o), 0, "alpha", null, r.band);
      r.line(ring, w, over(cl, 0.85 * o), 0, "alpha", null, r.band);
    }
    r.quad(r.disc, "alpha", cx, cy, 2 * R + 14, 2 * R + 14, 0, over(ink, 1), 0);
    const vmax = (hz - top) / (2 * R), sp = 0.085, frac = ((t * 0.035) % sp) / sp;
    const pieces = [];
    let v = 0;
    for (let k = -1; k < 12 && v < vmax; k++) {
      const vc = 0.3 + (k + frac) * sp, th = sp * 0.7 * clamp((vc - 0.3) / 0.42);
      if (th < 0.002) continue;
      if (vc - th / 2 > v) pieces.push([v, Math.min(vc - th / 2, vmax)]);
      v = Math.max(v, vc + th / 2);
    }
    if (v < vmax) pieces.push([v, vmax]);
    const colAt = (q) => (q < 0.3 ? mixc(mixc(pal.c, pal.hi, 0.3), pal.c, q / 0.3) : mixc(pal.c, pal.a, Math.min(1, (q - 0.3) / 0.25)));
    for (const [a, b] of pieces) {
      const n = Math.ceil((b - a) / 0.06);
      for (let k = 0; k < n; k++) {
        const qa = a + ((b - a) * k) / n, qb = a + ((b - a) * (k + 1)) / n;
        const ya = top + qa * 2 * R, yb = top + qb * 2 * R, ca = add(colAt(qa), lit), cb = add(colAt(qb), lit);
        r.quad(r.disc, "alpha", cx, (ya + yb) / 2, 2 * R, yb - ya, 0, [ca, ca, cb, cb], 0, [0, qa, 1, qb]);
      }
    }
  }
}

// 霓虹灯落日的倒影：太阳正下方一串横的光条，越往眼前隔得越开、越短、越淡，左右轻轻晃、一截截明暗闪（水面那样）。只有发虚的
// 两层，没有芯。太阳跟地面同一个景深，倒影照地面的画。天空在 pre 里写 f.layout.sun（不是霓虹的落日就没有）
function sunGhost(f, hz, K) {
  const L = f.layout.sun;
  if (!L) return;
  const { r, t, pal, H } = f, S = H / 1080, lit = (0.55 + 0.45 * L.env) * (0.5 + 0.5 * f.I);
  for (let j = 0; j < 11; j++) {
    const q = (j + 0.6) / 11, y = hz + K * 0.75 * pw(q, 1.6) + 3 * S;
    const half = L.R * (0.95 - 0.55 * q) * (0.85 + 0.15 * Math.sin(t * 1.1 + j * 2.3)), cx = L.x + L.R * 0.04 * Math.sin(t * 0.8 + j * 1.7);
    const pts = [], al = [];
    for (let m = 0; m <= 10; m++) {
      const x = cx - half + (2 * half * m) / 10;
      pts.push([x, y]);
      al.push((m === 0 || m === 10 ? 0 : 1) * (0.35 + 0.65 * pw(0.5 + 0.5 * Math.sin(x * 0.03 + t * 2.6 + j * 1.9), 2)));
    }
    tubeGhost(f, pts, (1.6 + 2.4 * q) * S, mixc(pal.c, pal.a, 0.15 + 0.5 * q), 1.8 * lit * pw(1 - q, 1.3), al);
  }
}

// ---------------------------------------------------------------- floor: perspective grid; sub bass lifts it, bass notes run along it
class Floor {
  constructor(c, ctx) {
    this.c = Object.assign({ horizon: 0.64, color: "b", pulseColor: "c", speed: 2.2, waveAmp: 0.09, far: 30, cols: 22, pulse: [] }, c);
    const F = ctx.F;
    // thin the pulses: at most one per 0.11 s across all pulse tracks
    let all = [];
    for (const tr of this.c.pulse) all = all.concat(F.events(tr).map((e) => ({ ...e, tr })));
    all.sort((a, b) => a.t - b.t);
    this.pulses = [];
    let last = -1;
    for (const e of all) if (e.t - last >= 0.11) { this.pulses.push(e); last = e.t; }
  }
  // 霓虹灯：地平线在哪先告诉别样（圈的倒影照它翻），不论谁先画
  pre(f) { if (!(this.c.hit > 0)) f.layout.hz = this.c.horizon * f.H; }
  draw(f) {
    if ((this.c.style || "grid") === "ridge") return this.c.hit > 0 ? this.peaks(f) : this.ridge(f);
    if (this.c.hit > 0) return this.tiles(f);
    const { r, W, H, t, F, pal } = f, c = this.c, hz = c.horizon * H, K = H - hz, K2 = W * 0.042;
    const col = pc(f, c.color), dim = 0.15 + 0.85 * f.I;
    let scroll = t * c.speed;
    if (c.kick) {
      const evs = F.events(c.kick), n = F.count(evs, t);
      scroll += n * 0.35;
      if (n > 0) scroll -= 0.35 * Math.exp(-(t - evs[n - 1].t) / 0.07);
    }
    const lift = (z, xw) => {
      if (!c.wave) return 0;
      const e = F.env(c.wave, t - (z - 1) * 0.03);
      return (c.waveAmp * H * e * (0.65 + 0.35 * Math.cos(xw * 0.22 + t * 1.7))) / z;
    };
    const px = (xw, z) => W / 2 + (xw * K2 * 1.0) / z * 1.0;
    const py = (z, xw) => hz + K / z - lift(z, xw);
    r.setXf(f.xf(0.55));
    // 霓虹灯：黑亮的地面上一张灯管的网。近的粗、亮，远的细、暗（雾），不在地平线上糊成一条光带
    const S = H / 1080, fog = (z) => Math.exp(-(z - 1) / 7.5);
    const fl = mixc(pal.bg, [0, 0, 0], 0.78), top = mixc(pal.bg, pal.a, 0.04);
    r.quadPts(r.white, "alpha", [[-80, hz], [W + 80, hz], [W + 80, H + 80], [-80, H + 80]], [over(top, 1), over(top, 1), over(fl, 1), over(fl, 1)], 0);
    sunGhost(f, hz, K);
    const subK = c.wave ? F.hold(c.wave, t, 0.2) : 0;
    const kickP = c.kick ? Math.min(1.5, F.punch(c.kick, t, 0.09)) : 0;
    // 横线
    const dz = 1, off = scroll % dz;
    for (let j = 0; j < c.far; j++) {
      const z = 1 + j * dz - off;
      if (z < 0.85) continue;
      const pts = [];
      for (let xi = -c.cols; xi <= c.cols; xi += 2) pts.push([px(xi * 1.6, z), py(z, xi)]);
      const near = Math.exp(-(z - 1) / 1.1);                      // 最近的两三排：底鼓那下跟着烧亮
      const k = fog(z) * (0.5 + 0.7 * subK + 0.8 * kickP * near) * dim * clamp((c.far - z) / 6);
      tube(f, pts, (0.7 + 1.9 / z) * S, col, k, 0.5 * kickP * near, 0);
    }
    // 纵线：中间的亮，往两边淡下去
    const zs = [0.9, 1.3, 1.7, 2.2, 3, 4, 5.5, 7.5, 10, 14, 20, 30];
    for (let xi = -c.cols; xi <= c.cols; xi++) {
      const pts = zs.map((z) => [px(xi, z), py(z, xi)]);
      const side = Math.exp(-Math.pow(xi / (c.cols * 0.75), 2));
      const al = zs.map((z) => fog(z) * clamp((c.far - z) / 6));
      tube(f, pts, 1.0 * S, col, 0.42 * dim * side * (0.7 + 0.6 * subK), 0, 0, al);
    }
    // 底鼓：圈正下方的地面上荡开一圈
    if (c.kick) {
      for (const e of F.between(F.events(c.kick), t - 0.5, t)) {
        const a = (t - e.t) / 0.5, ea = 1 - Math.pow(1 - a, 2.5);
        tube(f, ellipse(W / 2, hz + K / 2.6, (0.05 + 0.5 * ea) * W, (0.012 + 0.11 * ea) * H, 64), (3.2 * (1 - a) + 0.8) * S, pal.a, 0.8 * e.s * pw(1 - a, 1.6) * dim, 0, 0);
      }
    }
    // 贝斯：一道道光顺着纵线从远处冲到眼前，音高定它走哪一条，头上一颗亮点
    const life = 0.8, pcol = pc(f, c.pulseColor);
    const [plo, phi] = this.prange || (this.prange = pitchRange(this.pulses));
    for (const e of F.between(this.pulses, t - life, t)) {
      const a = (t - e.t) / life;
      const lane = e.p != null ? Math.round(((e.p - plo) / (phi - plo) - 0.5) * 14) : Math.round((rnd(e.i || 0, 7) - 0.5) * 14);
      const zh = c.far * Math.pow(1 - a, 2.2) + 0.9, zt = Math.min(c.far, zh * 1.9 + 0.6);
      const pts = [zh, zh * 1.2, zh * 1.45, zt].map((z) => [px(lane, z), py(z, lane)]);
      const kk = 1.5 * (0.45 + 0.55 * e.s) * dim * fog(zh * 0.5);
      tube(f, pts, (1.2 + 3.4 / zh) * S, pcol, kk, 0.3, 0, [1, 0.6, 0.3, 0]);
      const sz = (110 * S) / Math.sqrt(zh);
      r.quad(r.spark, "add", pts[0][0], pts[0][1], sz, sz, 0, add(mixc(pcol, WHITE, 0.6), 0.9 * kk), 1);
    }
    // 地平线：一根细灯管加窄窄一道晕
    r.quad(r.dot, "add", W / 2, hz, W * 1.5, H * 0.04, 0, add(pal.a, 0.14 * dim), 0.2);
    tube(f, [[-40, hz], [W + 40, hz]], 1.2 * S, pal.a, 0.6 * (0.4 + 0.6 * f.I), 0.3 * kickP, 0);
  }

  // hit > 0: a floor with weight instead of glowing lines. Solid tiles in two tones with dark seams run toward the
  // viewer and click forward a row on every kick (the near rows sink and spring back); sub bass heaves the whole floor;
  // a bass note lights a whole row that runs in from the horizon. Tiles cast no bloom (big lit areas read as flashes).
  tiles(f) {
    const { r, W, H, t, F, pal } = f, c = this.c, h = c.hit, hz = c.horizon * H, K = H - hz, K2 = W * 0.042;
    const col = pc(f, c.color), dim = 0.25 + 0.75 * f.I, ink = mixc(pal.bg, [0, 0, 0], 0.7);
    let rows = t * c.speed, sink = 0;
    if (c.kick) {
      const evs = F.events(c.kick), n = F.count(evs, t);
      rows += n * 0.5 - (n > 0 ? 0.5 * (1 - easeOutBack(clamp((t - evs[n - 1].t) / 0.16))) : 0);
      sink = clamp(kickSpring(F, c.kick, t), -0.45, 1.6) * h;
    }
    const lift = (z, xw) => {
      if (!c.wave) return 0;
      const e = F.env(c.wave, t - (z - 1) * 0.03);
      return (c.waveAmp * H * e * (0.65 + 0.35 * Math.cos(xw * 0.22 + t * 1.7))) / z;
    };
    const px = (xw, z) => W / 2 + (xw * K2) / z;
    const py = (z, xw) => hz + K / z - lift(z, xw) + (sink * 14) / (z * z);
    r.setXf(f.xf(0.55));
    r.quadPts(r.white, "alpha", [[-80, hz], [W + 80, hz], [W + 80, H + 80], [-80, H + 80]], over(ink, 1), 0);
    const off = rows % 1, base = Math.floor(rows), cols = c.cols, toneA = shade(col, 0.56), toneB = shade(col, 0.78);
    const lit = [];
    for (const e of F.between(this.pulses, t - 0.85, t)) { const a = (t - e.t) / 0.85; lit.push([c.far * (1 - a) + a, (0.4 + 0.6 * e.s) * (1 - a)]); }
    const hot = pc(f, c.pulseColor), inset = 0.09;
    for (let j = c.far - 1; j >= 0; j--) {
      const z0 = 1 + j - off, z1 = z0 + 1;
      if (z1 < 0.85) continue;
      const za = Math.max(z0, 0.85), fade = clamp((c.far - za) / 8) * (0.35 + 0.65 / Math.sqrt(za));
      let glow = 0;
      for (const [zp, k] of lit) glow = Math.max(glow, k * Math.max(0, 1 - Math.abs(zp - (z0 + 0.5))));   // slides from row to row, no steps
      for (let xi = -cols; xi < cols; xi++) {
        const parity = (xi + j + base) & 1;
        let cl = parity ? toneA : toneB;
        if (glow > 0) cl = mixc(cl, hot, 0.6 * glow);
        const u0 = xi + inset, u1 = xi + 1 - inset, w0 = za + inset * (z1 - za), w1 = z1 - inset * (z1 - za);
        const quad = [[px(u0, w1), py(w1, u0)], [px(u1, w1), py(w1, u1)], [px(u1, w0), py(w0, u1)], [px(u0, w0), py(w0, u0)]];
        r.quadPts(r.white, "alpha", quad, over(cl.map((v) => v * (0.5 + 0.5 * dim) * fade), 1), 0);
      }
    }
    // the horizon: a solid band of the main colour, a thin hot line on top
    r.quadPts(r.white, "alpha", [[-80, hz - 3], [W + 80, hz - 3], [W + 80, hz + 10], [-80, hz + 10]], over(mixc(pal.a, pal.bg, 0.3).map((v) => v * (0.5 + 0.5 * dim)), 1), 0);
    r.line([[-40, hz - 2], [W + 40, hz - 2]], 3, add(mixc(pal.a, pal.hi, 0.4), 0.9 * (0.4 + 0.6 * f.I)), 0.4);
  }

  // hit > 0, ridge: mountains cut from paper instead of glowing outlines. Four solid layers, the far ones pale and close
  // to the sky, the near ones dark; slopes facing left are lit, slopes facing right in shadow, a dark edge on every crest.
  // Layers slide outward at different speeds; sub bass lifts them; a kick drops the near two and lets them spring back;
  // a bass note runs a solid lit edge along the nearest crest from the middle out. The plain in front is solid strips
  // that click toward the viewer on each kick. No big area glows.
  peaks(f) {
    const { r, W, H, t, F, pal } = f, c = this.c, h = c.hit, hz = c.horizon * H, K = H - hz;
    const col = pc(f, c.color), dim = 0.35 + 0.65 * f.I, ink = mixc(pal.bg, [0, 0, 0], 0.7);
    r.setXf(f.xf(0.55));
    r.quadPts(r.white, "alpha", [[-80, hz], [W + 80, hz], [W + 80, H + 80], [-80, H + 80]], over(ink, 1), 0);
    let rows = t * c.speed * 0.4, spring = 0;
    if (c.kick) {
      const evs = F.events(c.kick), n = F.count(evs, t);
      rows += n * 0.5 - (n > 0 ? 0.5 * (1 - easeOutBack(clamp((t - evs[n - 1].t) / 0.16))) : 0);
      spring = clamp(kickSpring(F, c.kick, t), -0.45, 1.6) * h;
    }
    const off = rows % 1, base = Math.floor(rows);
    for (let j = 13; j >= 0; j--) {
      const z0 = 1 + j - off, z1 = z0 + 1;
      if (z1 < 0.85) continue;
      const za = Math.max(z0, 0.85), yf = hz + K / z1, yn = hz + K / za - (1.5 + 5 / za);
      if (yn <= yf) continue;
      const tone = shade(col, (j + base) & 1 ? 0.7 : 0.84).map((v) => v * (0.6 + 0.4 * dim) * clamp((14 - za) / 4));
      r.quadPts(r.white, "alpha", [[-80, yf], [W + 80, yf], [W + 80, yn], [-80, yn]], over(tone, 1), 0);
    }
    r.quadPts(r.white, "alpha", [[-80, hz - 3], [W + 80, hz - 3], [W + 80, hz + 8], [-80, hz + 8]], over(mixc(pal.a, pal.bg, 0.3).map((v) => v * (0.5 + 0.5 * dim)), 1), 0);
    const peak = (x) => pw(1 - Math.abs(Math.sin(Math.PI * x)), 1.6);
    const NP = 240, xs = [];
    for (let q = 0; q <= NP; q++) xs.push(-60 + ((W + 120) * q) / NP);
    let nearY = null;
    // [base (of the floor's depth), height (of the picture), peaks per half]
    [[0, 0.2, 2.5], [0.04, 0.19, 2.2], [0.1, 0.18, 1.9], [0.18, 0.17, 1.6]].forEach(([b, hh, fr], i) => {
      const sub = c.wave ? F.hold(c.wave, t - (3 - i) * 0.05, 0.2) : 0.4;
      const amp = H * hh * (0.55 + 6 * c.waveAmp * sub) * (1 - (i === 3 ? 0.1 : i === 2 ? 0.06 : 0) * spring);
      const scr = t * c.speed * 0.05 * (0.35 + 0.65 * (i / 3)), y0 = hz + K * b;
      const y = (s) => {
        const u = s * fr - scr, m = 0.78 * peak(u + i * 0.37) + 0.22 * peak(u * 2.1 + i * 0.71 + 0.2);
        return y0 - amp * (0.12 + 0.88 * smooth01((s - 0.04) / 0.55)) * m;
      };
      if (i === 3) nearY = y;
      const pts = xs.map((x) => { const d = (x - W / 2) / (W / 2); return [x, y(Math.sqrt(d * d + 0.0009))]; });
      // far layers pale and near the sky's colour, near ones deep in the floor's colour
      const body = mixc(atLight(pal.a, 0.44), atLight(col, 0.25), i / 3), dk = 0.65 + 0.35 * dim;
      const litC = tint(body, 0.16).map((v) => v * dk), shC = shade(body, 0.42).map((v) => v * dk);
      const foot = over(shade(body, 0.62).map((v) => v * dk), 1);
      // lit where the slope rises to the right (faces the light from the left); blended over a segment or two at a crest
      const facing = pts.map((_, q) => { const a = pts[Math.max(0, q - 1)], e = pts[Math.min(NP, q + 1)]; return smooth01(0.5 - ((e[1] - a[1]) / (e[0] - a[0])) * 3); });
      for (let q = 0; q < NP; q++) {
        const A = pts[q], B = pts[q + 1];
        r.quadPts(r.white, "alpha", [A, B, [B[0], y0 + 6], [A[0], y0 + 6]],
          [over(mixc(shC, litC, facing[q]), 1), over(mixc(shC, litC, facing[q + 1]), 1), foot, foot], 0);
      }
      r.line(pts, 3 + i, over(ink, 0.9), 0, "alpha", null, r.band);
    });
    // bass: a solid lit edge running from the middle out to both sides along the nearest crest
    const life = 0.85, hot = mixc(pc(f, c.pulseColor), pal.hi, 0.2).map((v) => v * (0.5 + 0.5 * dim));
    for (const e of F.between(this.pulses, t - life, t)) {
      const a = (t - e.t) / life, head = 0.02 + 1.1 * a, tail = Math.max(0.02, head - 0.3), k = (0.4 + 0.6 * e.s) * (1 - a);
      for (const sg of [-1, 1]) {
        const pts = [], al = [];
        for (let q = 0; q <= 24; q++) { const s = tail + ((head - tail) * q) / 24; pts.push([W / 2 + (sg * s * W) / 2, nearY(s) - 1]); al.push((k * q) / 24); }
        r.line(pts, 12, over(ink, 1), 0, "alpha", al, r.band);
        r.line(pts, 6, over(hot, 1), 0.3, "alpha", al, r.band);
      }
    }
  }

  // 霓虹灯的山脊：四道远近叠着的山脊灯管，远的细、暗、偏主色 a，近的粗、亮、偏这样自己的颜色（默认副色 b）；每道山脊
  // 下面填黑，挡住后面的山、地平线和地上的线。贝斯一下，山脊像示波器的波形那样抖起来：音高定波有多密，从中间往两边跑，
  // 近的先动、远的晚一点小一点；超低音让整片山涨落。底鼓那下最近一道烧亮、往前一推再弹回，近处几排地上的线也跟着烧亮。
  ridge(f) {
    const { r, W, H, t, F, pal } = f, c = this.c, hz = c.horizon * H, K = H - hz, S = H / 1080;
    const col = pc(f, c.color), dim = 0.15 + 0.85 * f.I;
    r.setXf(f.xf(0.55));
    const fl = mixc(pal.bg, [0, 0, 0], 0.78), top = mixc(pal.bg, pal.a, 0.04);
    r.quadPts(r.white, "alpha", [[-80, hz], [W + 80, hz], [W + 80, H + 80], [-80, H + 80]], [over(top, 1), over(top, 1), over(fl, 1), over(fl, 1)], 0);
    sunGhost(f, hz, K);
    const kickP = c.kick ? Math.min(1.5, F.punch(c.kick, t, 0.09)) : 0, sp = c.kick ? clamp(kickSpring(F, c.kick, t), -0.45, 1.6) : 0;
    // 地平线：一根细灯管加窄窄一道晕，在最远那道山后面
    r.quad(r.dot, "add", W / 2, hz, W * 1.5, H * 0.04, 0, add(pal.a, 0.14 * dim), 0.2);
    tube(f, [[-40, hz], [W + 40, hz]], 1.2 * S, pal.a, 0.6 * (0.4 + 0.6 * f.I), 0.3 * kickP, 0);
    // 山前的平地：一排排横灯管慢慢往眼前走，每下底鼓进半排（跟网格地面的横线一个走法）。近的粗、亮，远的细、暗（网格
    // 那个雾）；最近两排底鼓那下跟着烧亮，数照网格（按排算：网格一排隔 1，这里隔 dz，烧亮往远处退得也照排数）。山后面的几排让山挡掉
    let rows = t * c.speed * 0.25;
    if (c.kick) {
      const evs = F.events(c.kick), n = F.count(evs, t);
      rows += n * 0.5;
      if (n > 0) rows -= 0.5 * Math.exp(-(t - evs[n - 1].t) / 0.07);
    }
    const off = rows % 1, dz = 0.65, NR = 14, zFar = 1 + (NR - 1) * dz, subK = c.wave ? F.hold(c.wave, t, 0.2) : 0;
    for (let j = NR - 1; j >= 0; j--) {
      const z = 1 + (j - off) * dz;
      if (z < 0.85) continue;
      const y = hz + K / z, near = Math.exp(-(z - 1) / (1.1 * dz)), fog = Math.exp(-(z - 1) / 7.5);
      const k = fog * (0.5 + 0.7 * subK + 0.2 * kickP * near) * dim * clamp((zFar - z) / 1.5);
      tube(f, [[-40, y], [W + 40, y]], (0.6 + 1.9 / z) * S, col, k, 0.25 * kickP * near, 0);
    }
    // 贝斯：最近一秒里的每个音，各出一段从中间往两边跑的波；音越高，半边里的波越多
    const [plo, phi] = this.prange || (this.prange = pitchRange(this.pulses));
    const bass = F.between(this.pulses, t - 1, t).map((e) => ({ t: e.t, s: e.s, cyc: 5 + 10 * (e.p != null ? (e.p - plo) / (phi - plo) : rnd(e.i || 0, 7)) }));
    const scope = (s, lag) => {   // s：离画面正中几个半宽；lag：这道山晚多少秒动
      let v = 0;
      for (const e of bass) {
        const a = t - lag - e.t;
        if (a > 0) v += (0.45 + 0.55 * e.s) * Math.exp(-a / 0.22) * Math.sin(TAU * (e.cyc * s - 4 * a)) * smooth01(a / 0.03);
      }
      return v * smooth01((s - 0.04) / 0.2);   // 正中那段路不抖
    };
    const peak = (x) => pw(1 - Math.abs(Math.sin(Math.PI * x)), 1.6);
    // [底边（地面深处的几成）, 山多高（画面高的几成）, 亮度, 亮芯粗细（像素）, 半边几座山]
    const LAY = [[0, 0.2, 0.3, 0.9, 2.5], [0.04, 0.19, 0.45, 1.3, 2.2], [0.1, 0.18, 0.65, 2, 1.9], [0.18, 0.17, 1, 3.2, 1.6]];
    const NP = 240;
    LAY.forEach(([b, h, k, w, fr], i) => {
      const nearest = i === 3, sub = c.wave ? F.hold(c.wave, t - (3 - i) * 0.05, 0.2) : 0.4;
      const amp = H * h * (0.55 + 6 * c.waveAmp * sub) * (nearest ? 1 + 0.1 * sp : 1);
      const base = hz + K * (b + (nearest ? 0.03 * sp : 0));
      const scr = t * c.speed * 0.05 * (0.35 + 0.65 * (i / 3)), wob = H * 0.018 * (0.35 + 0.65 * (i / 3)), lag = (3 - i) * 0.05;
      const pts = [];
      for (let q = 0; q <= NP; q++) {
        const x = -60 + ((W + 120) * q) / NP, d = (x - W / 2) / (W / 2), s = Math.sqrt(d * d + 0.0009), u = s * fr - scr;
        const m = 0.78 * peak(u + i * 0.37) + 0.22 * peak(u * 2.1 + i * 0.71 + 0.2);
        pts.push([x, base - amp * (0.12 + 0.88 * smooth01((s - 0.04) / 0.55)) * m - wob * scope(s, lag)]);
      }
      // 山下填黑到它的底边，挡住后面的山和线（底边往前的地面照旧看得见）
      for (let q = 0; q < NP; q++) {
        const [x0, y0] = pts[q], [x1, y1] = pts[q + 1];
        r.quadPts(r.white, "alpha", [[x0, y0], [x1, y1], [x1, base], [x0, base]], [over(top, 1), over(top, 1), over(fl, 1), over(fl, 1)], 0);
      }
      const lc = mixc(pal.a, col, 0.3 + 0.7 * (i / 3));
      tube(f, pts, w * S, lc, k * (0.6 + 0.5 * sub) * dim * (nearest ? 1 + 0.4 * kickP : 1), nearest ? kickP : 0, i >= 2 ? 0.5 : 0);
    });
  }
}

// A kick as a spring: draws in just before it lands, jumps out at once, swings back a little past rest, settles.
function kickSpring(F, name, t) {
  const evs = F.events(name);
  let s = 0;
  for (const e of F.between(evs, t - 0.8, t)) { const a = t - e.t; s += e.s * Math.exp(-a / 0.12) * Math.cos((a * TAU) / 0.42); }
  for (const e of F.between(evs, t, t + 0.07)) if (e.t > t) s -= 0.3 * e.s * smooth01(1 - (e.t - t) / 0.07);
  return s;
}
// 霓虹灯频谱每根短灯管有多长（主灯管半径的几成）：半圈 25 根（0 在正上，24 在正下），另半圈照镜子。高频在上、中频在
// 两边、低频在下；上头晚 0.16 秒，涨起来像往上爬；各根带一点起伏，不是一排一样长。
function specLens(F, t) {
  const half = 24, out = [];
  for (let j = 0; j <= half; j++) {
    const u = j / half, tl = t - 0.16 * (1 - u);
    const lo = mixHold(F, "low", tl, 0.12), mi = mixHold(F, "mid", tl, 0.12), hi = mixHold(F, "high", tl, 0.12);
    const v = pw(((u > 0.5 ? mi + (lo - mi) * (u - 0.5) * 2 : hi + (mi - hi) * u * 2) - 0.4) / 0.6, 1.6);
    const ripple = 0.7 + 0.3 * Math.sin(j * 1.37 + t * 2.1) * Math.cos(j * 0.53 - t * 1.3);
    out.push(0.04 + 0.46 * v * ripple);
  }
  return out;
}
// 头上的亮点在哪：顶上去停 0.15 秒，再每秒落 0.5 个半径。往回看 1.2 秒（一格 1/30 秒）取最高的，跟哪一帧先画没关系
function specPeaks(F, t, now) {
  const out = now.slice();
  for (let q = 1; q <= 36; q++) {
    const back = q / 30, drop = 0.5 * Math.max(0, back - 0.15), L = specLens(F, t - back);
    for (let j = 0; j < out.length; j++) out[j] = Math.max(out[j], L[j] - drop);
  }
  return out;
}
// 霓虹灯光环的三道环：[半径（主灯管的几倍）, 环面斜多少（弧度，越大越扁）, 在画面上歪多少, 慢慢摆多大, 亮珠每秒转几圈
// （负的反着转）, 亮芯粗细（像素）]
const HALO_RINGS = [[1.32, 1.22, -0.3, 0.06, 0.23, 3.2], [1.56, 1.33, 0.22, 0.05, -0.17, 2.0], [1.8, 1.15, -0.06, 0.04, 0.12, 1.2]];

// Where a point drawn under xf lands on screen, and how much it is scaled.
const onScreen = (m, x, y) => [m[0] * x + m[3] * y + m[6], m[1] * x + m[4] * y + m[7], Math.hypot(m[0], m[1])];

// ---------------------------------------------------------------- ring: the heart in the middle, punched by kick and heartbeat
// hit (打击感): 0 is the neon look (霓虹灯: a tube ring with a turning outer ring of short tubes, ticks inside, a spring on the
// kick, a ring of light thrown out and a reflection on the floor); above 0 it is a solid, moving ring and each kick lands like a blow
// (spring, a wave front that pushes the picture, blocks clicking round, the camera punching in), scaled by hit. The
// spectrum and halo looks get their own solid versions (spectrumHit, haloHit) with the same spring, front and camera.
class Ring {
  constructor(c, ctx) {
    this.c = Object.assign({ x: 0.5, y: 0.4, r: 0.19, color: "a", depth: 0.6, hit: 0 }, c);
    // which kicks send a wave: at most one every 0.28 s, so a run of 16ths doesn't strobe
    this.sweeps = new Set();
    if (this.c.kick && ctx) { let last = -1e9; for (const e of ctx.F.events(this.c.kick)) if (e.t - last >= 0.28) { this.sweeps.add(e.i); last = e.t; } }
  }
  pre(f) {
    const c = this.c, F = f.F, t = f.t;
    this.punch = (c.kick ? F.punch(c.kick, t, 0.11) : 0) + (c.heart ? 0.8 * F.punch(c.heart, t, 0.14, "onsets") : 0);
    let R = c.r * f.H * (1 + 0.07 * Math.min(1.5, this.punch));
    if (!(c.hit > 0)) {     // 霓虹灯（三种样子都是）：圈照弹簧弹，心跳那下小弹一下，镜头轻轻跟一下
      this.spring = c.kick ? kickSpring(F, c.kick, t) : 0;
      this.thump = c.kick ? Math.min(1.5, F.punch(c.kick, t, 0.07)) : 0;
      this.heartP = c.heart ? 0.8 * F.punch(c.heart, t, 0.14, "onsets") : 0;
      R = c.r * f.H * (1 + 0.11 * clamp(this.spring, -0.45, 1.6) + 0.07 * Math.min(1.5, this.heartP));
      f.cam.zoom += 0.022 * this.thump;
      f.cam.shake += 3 * this.thump;
    }
    if (c.hit > 0) {
      const h = c.hit, heart = c.heart ? 0.8 * F.punch(c.heart, t, 0.14, "onsets") : 0;
      this.spring = c.kick ? kickSpring(F, c.kick, t) : 0;
      this.thump = c.kick ? Math.min(1.5, F.punch(c.kick, t, 0.07)) : 0;
      R = c.r * f.H * (1 + 0.07 * Math.min(1.5, heart) + 0.22 * h * clamp(this.spring, -0.45, 1.6));
      f.cam.zoom += 0.05 * h * this.thump;
      f.cam.shake += 8 * h * this.thump;
    }
    f.layout.ring = { x: c.x * f.W, y: c.y * f.H, R };
  }
  draw(f) {
    const style = this.c.style || "ring";
    if (style === "spectrum") return this.c.hit > 0 ? this.spectrumHit(f) : this.spectrum(f);
    if (style === "halo") return this.c.hit > 0 ? this.haloHit(f) : this.halo(f);
    const { r, t, F, pal } = f, c = this.c, L = f.layout.ring, col = pc(f, c.color);
    const high = F.mixAt("high", t);
    r.setXf(f.xf(c.depth));
    const dim = 0.3 + 0.7 * f.I;
    if (c.hit > 0) { this.solidRing(f, L, col, dim); if (c.gear) this.gearTicks(f, L, dim); return; }
    // 霓虹灯。hot 是过载（neonHot）；圈里那层光不是灯管，自己加上全场一起的过载
    const S = f.H / 1080, hot = this.neonHot(f), hotAll = hot + f.surge, cb = pc(f, "b"), acc = pc(f, "c");
    this.neonWindow(f, L, col, hotAll, dim);
    // 外圈：一段段的短灯管，慢慢转，每下底鼓咔地进半格；一个亮头绕着跑，高频让它零星地闪
    const N = 24, seg = TAU / N;
    let turn = t * 0.1;
    if (c.kick) { const evs = F.events(c.kick), n = F.count(evs, t); turn += n * seg * 0.5; if (n > 0) turn -= seg * 0.5 * Math.exp(-(t - evs[n - 1].t) / 0.06); }
    const head = (t * 0.55) % 1;
    for (let i = 0; i < N; i++) {
      const a0 = turn + i * seg + seg * 0.2, a1 = turn + (i + 1) * seg - seg * 0.2;
      let d = Math.abs(i / N - head); d = Math.min(d, 1 - d);
      const chase = Math.exp(-d * d * 260);
      const k = (0.32 + 0.9 * chase + 0.5 * high * rnd(i, Math.floor(t * 12))) * dim;
      tube(f, arcPts(L.x, L.y, L.R * 1.2, a0, a1), 2.6 * S, cb, k, 0.5 * hot + 0.4 * chase, 0.4);
    }
    // 里圈：一根细灯管加一圈刻度，反着转；刻度跟着低、中、高频亮
    const ri = L.R * 0.84;
    tube(f, circle(L.x, L.y, ri, 120), 1.1 * S, col, 0.5 * dim, 0, 0);
    for (let i = 0; i < 60; i++) {
      const a = -t * 0.07 + (i * TAU) / 60, big = i % 5 === 0, ca = Math.cos(a), sa = Math.sin(a);
      const r0 = ri - (big ? 0.07 : 0.035) * L.R, r1 = ri - 0.012 * L.R;
      const lvl = F.mixAt(i % 3 === 0 ? "low" : i % 3 === 1 ? "mid" : "high", t);
      tube(f, [[L.x + ca * r0, L.y + sa * r0], [L.x + ca * r1, L.y + sa * r1]], (big ? 1.5 : 1) * S, big ? acc : col, (big ? 0.9 : 0.3 + 0.6 * lvl) * dim, 0, 0);
    }
    // 主灯管
    const main = circle(L.x, L.y, L.R, 160);
    tube(f, main, 5.5 * S, col, (0.85 + 0.25 * f.I) * dim, hot, 0.6);
    this.neonWave(f, L, col, dim);
    this.neonGhost(f, main, col, dim);
    if (c.gear) this.gearTicks(f, L, dim);
  }
  // ---- 霓虹灯的圈三种样子共用的几样
  // 过载多少：底鼓那下、心跳那下的六成、火花往圈上加的那下（ringBoost，火花在 pre 里写，所以画的时候才算），封顶 1.5
  neonHot(f) { return Math.min(1.5, (this.thump || 0) + 0.6 * (this.heartP || 0) + (f.layout.ringBoost || 0)); }
  // 圈里压暗一点、垫一层很淡的光：圈是一扇窗，不是一条线。hotAll 是过载加上全场一起的过载
  neonWindow(f, L, col, hotAll, dim) {
    const r = f.r;
    r.quad(r.disc, "alpha", L.x, L.y, L.R * 2, L.R * 2, 0, [0, 0, 0, 0.42], 0);
    r.quad(r.dot, "add", L.x, L.y, L.R * 3.4, L.R * 3.4, 0, add(col, (0.05 + 0.03 * hotAll) * dim), 0.25);
  }
  // 底鼓：一圈光从圈上炸出去，后面拖两道余辉（0.28 秒里最多一回，连着的十六分不会糊成一片）
  neonWave(f, L, col, dim) {
    const { t, F, pal } = f, c = this.c, S = f.H / 1080;
    if (!c.kick) return;
    for (const e of F.between(F.events(c.kick), t - 0.75, t)) {
      if (!this.sweeps.has(e.i)) continue;
      for (let g = 0; g < 3; g++) {
        const a = (t - e.t - g * 0.045) / 0.55;
        if (a <= 0 || a >= 1) continue;
        const ea = 1 - Math.pow(1 - a, 3);
        tube(f, circle(L.x, L.y, L.R * (1 + ea * 1.5), 120), ((5 * (1 - a) + 1) * S) / (1 + g), mixc(col, pal.hi, 0.3), (0.4 * e.s * pw(1 - a, 2) * dim) / (1 + g * 1.5), 0, g ? 0 : 0.3);
      }
    }
  }
  // 倒影：主灯管（main 是它的点）映在地面上，压扁、发虚、越往下越淡。霓虹灯的地面在 pre 里写下地平线；没有就是没地面，不画。
  // 倒影是一大片软光，不跟底鼓过载（跟着过载时全套底鼓那下整屏多抬 1–1.4 级）
  neonGhost(f, main, col, dim) {
    const hz = f.layout.hz, S = f.H / 1080;
    if (hz == null) return;
    const ref = main.map(([x, y]) => [x, hz + (hz - y) * 0.42]);
    const al = ref.map(([, y]) => clamp(1 - (y - hz) / (0.3 * f.H)) * 0.9);
    tubeGhost(f, ref, 6.5 * S, col, 0.8 * dim, al);
  }

  // Solid and never still: a band of arc segments with dark edges that drifts round and clicks forward half a segment
  // on every kick, each segment swelling with its part of the mix (highs on top, mids at the sides, lows at the bottom);
  // a light runs round it; a thinner dashed band turns the other way inside. On a kick it springs out, fills, and sends
  // a wave front that pushes the picture; blocks outside click round a notch.
  // Nothing big and solid glows: a fat bright ring lifts the whole frame through the bloom and reads as a flash.
  solidRing(f, L, col, dim) {
    const { r, t, F, pal, W, H } = f, c = this.c, h = c.hit, th = this.thump;
    const hot = mixc(col, pal.hi, 0.4), ink = mixc(pal.bg, [0, 0, 0], 0.7), k = solidK(f);
    const evs = c.kick ? F.events(c.kick) : [], n = c.kick ? F.count(evs, t) : 0;
    const click = n - (n > 0 ? 1 - easeOutBack(clamp((t - evs[n - 1].t) / 0.14)) : 0);   // kicks so far, eased in
    const NS = 26, span = TAU / NS, bw = L.R * (0.12 + 0.08 * th);
    if (c.kick) {
      const fill = Math.min(1, F.punch(c.kick, t, 0.08));
      if (fill > 0.02) r.quad(r.disc, "alpha", L.x, L.y, (L.R - bw) * 2, (L.R - bw) * 2, 0, over(shade(col, 0.5), 0.3 * fill), 0);
    }
    // the band
    const lo = mixHold(F, "low", t, 0.12), mi = mixHold(F, "mid", t, 0.12), hi = mixHold(F, "high", t, 0.12);
    const turn = t * 0.22 + click * span * 0.5, segs = [];
    for (let i = 0; i < NS; i++) {
      const a0 = turn + i * span, a1 = a0 + span * 0.8, x = (((a0 + a1) / 2 + Math.PI / 2) % TAU + TAU) % TAU;
      const d = (x > Math.PI ? TAU - x : x) / Math.PI;                 // 0 at the top, 1 at the bottom
      const v = d < 0.5 ? hi + (mi - hi) * d * 2 : mi + (lo - mi) * (d - 0.5) * 2;
      segs.push([arcPts(L.x, L.y, L.R, a0, a1), bw * (0.55 + 0.9 * pw((v - 0.35) / 0.65, 1.3)), i % 2 ? shade(col, 0.36) : col]);
    }
    for (const [pts, w] of segs) r.line(pts, w + 10, over(ink, 0.92), 0, "alpha", null, r.band);
    for (const [pts, w, cl] of segs) r.line(pts, w, over(cl.map((v) => v * k), 1), 0, "alpha", null, r.band);
    // a light running round it
    const s0 = t * 1.3 + click * span * 1.5, sheen = arcPts(L.x, L.y, L.R, s0, s0 + 1.1);
    r.line(sheen, bw * 0.4, add(pal.hi, (0.4 + 0.9 * th) * dim), 0.3, "add", sheen.map((_, q) => Math.sin((Math.PI * q) / (sheen.length - 1))));
    // a thinner dashed band inside, turning the other way
    const R2 = L.R * 0.8, w2 = L.R * 0.045, turn2 = -t * 0.35 - click * span;
    const dash = [];
    for (let i = 0; i < 10; i++) { const a0 = turn2 + (i / 10) * TAU; dash.push(arcPts(L.x, L.y, R2, a0, a0 + (TAU / 10) * 0.6)); }
    for (const pts of dash) r.line(pts, w2 + 8, over(ink, 0.9), 0, "alpha", null, r.band);
    for (const pts of dash) r.line(pts, w2, over(mixc(col, pal.hi, 0.25).map((v) => v * k), 1), 0, "alpha", null, r.band);
    if (!c.kick) return;
    // the wave front: thin and bright with a dark edge, pushing the picture as it passes (a body of colour covering a
    // third of the frame and leaving again reads as a flash)
    const m = f.xf(c.depth), waves = [], R0 = c.r * f.H, Rmax = Math.hypot(W, H) * 0.62;
    for (const e of F.between(evs, t - 0.45, t)) {
      if (!this.sweeps.has(e.i)) continue;
      const a = (t - e.t) / 0.45, rad = R0 * 1.1 + (Rmax - R0) * (1 - pw(1 - a, 2));
      const o = e.s * pw(1 - a, 1.5), fw = 6 + 12 * pw(1 - a, 1.2), ring = circle(L.x, L.y, rad, 180);
      r.line(ring, fw + 8, over(ink, 0.7 * o), 0, "alpha", null, r.band);
      r.line(ring, fw, over(hot, 1.1 * o), 0, "alpha", null, r.band);
      const [sx, sy, z] = onScreen(m, L.x, L.y);
      waves.push({ x: sx, y: sy, r: rad * z, amp: 60 * h * e.s * pw(1 - a, 1.6) * smooth01((t - e.t) / 0.06), w: 130 });
    }
    f.post.waves.push(...waves.slice(-2));
    // blocks outside, one notch per kick
    const RT = L.R * 1.24, bl = 0.1 * L.R, bt = 12, ang = click * (TAU / 32);
    for (let i = 0; i < 16; i++) {
      const a0 = ang + (i / 16) * TAU, ca = Math.cos(a0), sa = Math.sin(a0), x = L.x + ca * (RT + bl / 2), y = L.y + sa * (RT + bl / 2);
      r.quad(r.band, "alpha", x, y, bt + 8, bl + 8, a0 + Math.PI / 2, over(ink, 0.9), 0);
      r.quad(r.band, "alpha", x, y, bt, bl, a0 + Math.PI / 2, over(mixc(hot, pal.hi, 0.3 * th).map((v) => v * k), 1), 0);
    }
  }

  // The inner ring of ticks that the clockwork track steps round.
  gearAngle(f) {
    const F = f.F, t = f.t, evs = F.events(this.c.gear, "onsets"), n = F.count(evs, t);
    let ang = t * 0.05 + n * (TAU / 64);
    if (n > 0) ang -= (TAU / 64) * Math.exp(-(t - evs[n - 1].t) / 0.05);
    return ang;
  }
  gearTicks(f, L, dim) {
    const { r, t, F, pal } = f, c = this.c;
    const ang = this.gearAngle(f);
    const ge = F.hold(c.gear, t, 0.3);
    const R2 = L.R * 0.8;
    for (let i = 0; i < 48; i++) {
      const a0 = ang + (i / 48) * TAU, a1 = a0 + TAU / 48 * 0.45;
      r.line([[L.x + Math.cos(a0) * R2, L.y + Math.sin(a0) * R2], [L.x + Math.cos(a1) * R2, L.y + Math.sin(a1) * R2]], 4,
        add(pal.b, (0.25 + 1.2 * ge) * dim), 1);
    }
  }

  // 霓虹灯的频谱：主灯管外一圈 48 根圆头短灯管（副色 b），长短跟整首的频谱、左右对称；每根头上留一颗亮点（点缀色 c），
  // 顶上去停一下再慢慢落；底鼓那下整圈往外一顶再落回（半径照弹簧，短灯管跟着伸长、过载），圈里一根细灯管。
  spectrum(f) {
    const { r, t, F } = f, c = this.c, L = f.layout.ring, col = pc(f, c.color), cb = pc(f, "b"), acc = pc(f, "c");
    const S = f.H / 1080, dim = 0.3 + 0.7 * f.I, hot = this.neonHot(f), hotAll = hot + f.surge;
    const sp = clamp(this.spring || 0, -0.45, 1.6);
    r.setXf(f.xf(c.depth));
    this.neonWindow(f, L, col, hotAll, dim);
    tube(f, circle(L.x, L.y, L.R * 0.86, 120), 1.1 * S, col, 0.45 * dim, 0, 0);
    if (c.gear) this.gearTicks(f, L, dim);
    const main = circle(L.x, L.y, L.R, 160);
    tube(f, main, 5.5 * S, col, (0.85 + 0.25 * f.I) * dim, hot, 0.6);
    const now = specLens(F, t), peak = specPeaks(F, t, now), half = now.length - 1;
    const R0 = L.R * 1.12, grow = 1 + 0.3 * sp, gap = L.R * 0.045, dl = 2.5 * S;
    for (let j = 0; j <= half; j++) {
      const len = Math.max(0.01, L.R * now[j] * grow), v = now[j] / 0.5, rp = R0 + Math.max(len, L.R * peak[j] * grow) + gap;
      for (const sg of j === 0 || j === half ? [1] : [1, -1]) {
        const a = -Math.PI / 2 + sg * (j / half) * Math.PI, ca = Math.cos(a), sa = Math.sin(a);
        tubeBar(f, L.x + ca * R0, L.y + sa * R0, L.x + ca * (R0 + len), L.y + sa * (R0 + len), 2.5 * S, cb, (0.5 + 0.7 * v) * dim, 0.25 * hot, 0.45);
        tubeBar(f, L.x + ca * rp, L.y + sa * rp, L.x + ca * (rp + dl), L.y + sa * (rp + dl), 1.3 * S, acc, dim, 0, 0);
      }
    }
    this.neonWave(f, L, col, dim);
    this.neonGhost(f, main, col, dim);
  }

  // 霓虹灯的光环：三道斜着的椭圆灯管（副色 b）像行星环套在主灯管外。每道环后半先画，主灯管和圈里压暗的那层挡掉它一截；
  // 前半最后画，带暗缝压在主灯管前面。各自慢慢摆，亮度沿环起伏着转（看得出在转），环上一颗亮珠（点缀色 c）拖着尾巴跑；
  // 底鼓那下环面照弹簧翻开再落回，一道比一道晚一点，环跟着过载。
  halo(f) {
    const { r, t, F } = f, c = this.c, L = f.layout.ring, col = pc(f, c.color), cb = pc(f, "b"), acc = pc(f, "c");
    const S = f.H / 1080, dim = 0.3 + 0.7 * f.I, hot = this.neonHot(f), hotAll = hot + f.surge;
    r.setXf(f.xf(c.depth));
    const rings = HALO_RINGS.map(([rad, tilt, roll, sway, beadV, w], i) => {
      const sp = c.kick ? clamp(kickSpring(F, c.kick, t - 0.035 * i), -0.45, 1.6) : 0;
      const cosP = Math.cos(clamp(tilt - 0.3 * sp, 0.3, 1.45));
      const psi = roll + sway * Math.sin(t * (0.21 + 0.07 * i) + i * 1.9), cs = Math.cos(psi), sn = Math.sin(psi), R = L.R * rad;
      const at = (th) => { const x = R * Math.cos(th), y = R * Math.sin(th) * cosP; return [L.x + x * cs - y * sn, L.y + x * sn + y * cs]; };
      const turn = t * (0.35 + 0.1 * i) * (i % 2 ? -1 : 1);
      const arc = (a0, a1) => {
        const pts = [], al = [];
        for (let q = 0; q <= 64; q++) { const th = a0 + ((a1 - a0) * q) / 64; pts.push(at(th)); al.push(0.55 + 0.45 * pw(0.5 + 0.5 * Math.cos(2 * (th - turn)), 2)); }
        return [pts, al];
      };
      const bead = ((((beadV * t + i * 0.37) % 1) + 1) % 1) * TAU;
      return { at, arc, w: w * S, bead, dir: Math.sign(beadV), front: Math.sin(bead) >= 0 };
    });
    const drawBead = (R, k) => {
      const trail = [], al = [];
      for (let q = 0; q <= 12; q++) { trail.push(R.at(R.bead - R.dir * 0.6 * (1 - q / 12))); al.push(pw(q / 12, 1.6)); }
      tube(f, trail, 1.3 * S, acc, 0.9 * k * dim, 0.3 * hot, 0, al);
      const [x, y] = R.at(R.bead), g = 30 * S;
      r.quad(r.spark, "add", x, y, g, g, 0, add(mixc(acc, WHITE, 0.5), k * dim), 0.8);
    };
    for (const R of rings) { const [pts, al] = R.arc(Math.PI, TAU); tube(f, pts, R.w, cb, 0.6 * dim, 0.3 * hot, 0.3, al); if (!R.front) drawBead(R, 0.55); }
    this.neonWindow(f, L, col, hotAll, dim);
    if (c.gear) this.gearTicks(f, L, dim);
    const main = circle(L.x, L.y, L.R, 160);
    tube(f, main, 5.5 * S, col, (0.85 + 0.25 * f.I) * dim, hot, 0.6);
    for (const R of rings) { const [pts, al] = R.arc(0, Math.PI); tube(f, pts, R.w, cb, 1.3 * dim, 0.4 * hot, 0.55, al); if (R.front) drawBead(R, 1); }
    this.neonWave(f, L, col, dim);
    this.neonGhost(f, main, col, dim);
  }

  // Kicks so far, the last one eased in past its place: what the solid looks click round by.
  clicks(f) {
    const { t, F } = f, c = this.c, evs = c.kick ? F.events(c.kick) : [], n = c.kick ? F.count(evs, t) : 0;
    return n - (n > 0 ? 1 - easeOutBack(clamp((t - evs[n - 1].t) / 0.14)) : 0);
  }
  // The kick's wave front (as in solidRing): thin and bright with a dark edge, pushing the picture as it passes.
  kickFront(f, L, hot, ink) {
    const { r, t, F, W, H } = f, c = this.c, h = c.hit;
    if (!c.kick) return;
    const m = f.xf(c.depth), waves = [], R0 = c.r * f.H, Rmax = Math.hypot(W, H) * 0.62;
    for (const e of F.between(F.events(c.kick), t - 0.45, t)) {
      if (!this.sweeps.has(e.i)) continue;
      const a = (t - e.t) / 0.45, rad = R0 * 1.1 + (Rmax - R0) * (1 - pw(1 - a, 2));
      const o = e.s * pw(1 - a, 1.5), fw = 6 + 12 * pw(1 - a, 1.2), ring = circle(L.x, L.y, rad, 180);
      r.line(ring, fw + 8, over(ink, 0.7 * o), 0, "alpha", null, r.band);
      r.line(ring, fw, over(hot, 1.1 * o), 0, "alpha", null, r.band);
      const [sx, sy, z] = onScreen(m, L.x, L.y);
      waves.push({ x: sx, y: sy, r: rad * z, amp: 60 * h * e.s * pw(1 - a, 1.6) * smooth01((t - e.t) / 0.06), w: 130 });
    }
    f.post.waves.push(...waves.slice(-2));
  }

  // hit: solid, dark-edged round-ended bars (fewer, so the edges don't run together) on a solid dashed band that drifts
  // round and clicks a notch on every kick; the kick springs the bars in and then out past their length.
  spectrumHit(f) {
    const { r, t, F, pal } = f, c = this.c, L = f.layout.ring, col = pc(f, c.color), dim = 0.3 + 0.7 * f.I, h = c.hit;
    const hot = mixc(col, pal.hi, 0.4), ink = over(inkOf(pal), 0.92), k = solidK(f), th = this.thump;
    const sp = clamp(this.spring, -0.45, 1.6), click = this.clicks(f);
    r.setXf(f.xf(c.depth));
    const ND = 16, bw = L.R * (0.09 + 0.05 * th), turn = t * 0.2 + click * (TAU / ND) * 0.5, dash = [];
    for (let i = 0; i < ND; i++) { const a0 = turn + (i / ND) * TAU; dash.push(arcPts(L.x, L.y, L.R * 0.96, a0, a0 + (TAU / ND) * 0.72)); }
    for (const pts of dash) r.line(pts, bw + 10, ink, 0, "alpha", null, r.band);
    dash.forEach((pts, q) => r.line(pts, bw, over((q % 2 ? shade(col, 0.36) : col).map((v) => v * k), 1), 0, "alpha", null, r.band));
    if (c.gear) this.gearTicks(f, L, dim);
    const N = 48, half = N / 2, R0 = L.R * 1.1 + bw * 0.5, w = ((TAU * L.R) / N) * 0.5, bars = [];
    const band = (v) => pw((v - 0.4) / 0.6, 1.6);
    for (let j = 0; j <= half; j++) {
      const u = j / half, tl = t - 0.16 * (1 - u);
      const lo = mixHold(F, "low", tl, 0.12), mi = mixHold(F, "mid", tl, 0.12), hi = mixHold(F, "high", tl, 0.12);
      const v = band(u > 0.5 ? mi + (lo - mi) * (u - 0.5) * 2 : hi + (mi - hi) * u * 2);
      const ripple = 0.7 + 0.3 * Math.sin(j * 1.37 + t * 2.1) * Math.cos(j * 0.53 - t * 1.3);
      const len = Math.max(0, L.R * (0.04 + 0.55 * v * ripple) * (1 + 0.6 * h * sp));
      for (const sg of j === 0 || j === half ? [1] : [1, -1]) {
        const a = -Math.PI / 2 + sg * u * Math.PI, ca = Math.cos(a), sa = Math.sin(a);
        bars.push([L.x + ca * R0, L.y + sa * R0, L.x + ca * (R0 + len), L.y + sa * (R0 + len), mixc(col, pal.hi, 0.1 + 0.45 * v)]);
      }
    }
    for (const [x0, y0, x1, y1] of bars) pill(r, x0, y0, x1, y1, w + 9, ink, 0, "alpha");
    for (const [x0, y0, x1, y1, bc] of bars) pill(r, x0, y0, x1, y1, w, over(bc.map((v) => v * k), 1), 0, "alpha");
    this.kickFront(f, L, hot, inkOf(pal));
  }

  // hit: the gauge in solid, dark-edged dashes. The outer ring clicks half a dash on every kick and fills out on it, the
  // ticks are kicked back two notches, the heartbeat ring swells like a spring, the clockwork steps the inner one.
  haloHit(f) {
    const { r, t, F, pal } = f, c = this.c, L = f.layout.ring, col = pc(f, c.color), dim = 0.3 + 0.7 * f.I;
    const R = L.R, sc = (c.r * f.H) / 205, th = Math.min(1, this.thump), k = solidK(f);
    const ink = over(inkOf(pal), 0.92), hot = mixc(col, pal.hi, 0.4), click = this.clicks(f);
    let hs = 0;
    if (c.heart) for (const e of F.between(F.events(c.heart, "onsets"), t - 0.8, t)) { const a = t - e.t; hs += e.s * Math.exp(-a / 0.12) * Math.cos((a * TAU) / 0.4); }
    r.setXf(f.xf(c.depth));
    const solidDash = (rad, nD, duty, a0, width, cl, grow) => {
      const arcs = [];
      for (let d = 0; d < nD; d++) { const s = a0 + (d / nD) * TAU; arcs.push(arcPts(L.x, L.y, rad, s, s + (duty / nD) * TAU)); }
      for (const pts of arcs) r.line(pts, width + grow, ink, 0, "alpha", null, r.band);
      for (const pts of arcs) r.line(pts, width, over(cl.map((v) => v * k), 1), 0, "alpha", null, r.band);
    };
    // the outer ring fills out on the kick but keeps its colour: the punch is the shape, not a light-up
    solidDash(R, 18, 0.62 + 0.2 * th, t * 0.1 + click * (TAU / 36), (14 + 8 * th) * sc, col, 10);
    const tick0 = -t * 0.15 - click * (TAU / 72) * 2, R2 = R * 0.86, ticks = [];
    for (let i = 0; i < 72; i++) {
      const a = tick0 + (i / 72) * TAU, l = (i % 6 ? 0.045 : 0.1) * R, ca = Math.cos(a), sa = Math.sin(a);
      ticks.push([L.x + ca * R2, L.y + sa * R2, L.x + ca * (R2 - l), L.y + sa * (R2 - l), (i % 6 ? 3 : 5) * sc]);
    }
    for (const [x0, y0, x1, y1, w] of ticks) taper(r, x0, y0, x1, y1, w, w, ink, 3);
    const tc = over(mixc(pal.b, pal.hi, 0.25).map((v) => v * k), 1);
    for (const [x0, y0, x1, y1, w] of ticks) taper(r, x0, y0, x1, y1, w, w, tc);
    solidDash(R * 0.7 * (1 + 0.1 * clamp(hs, -0.5, 1.5)), 3, 0.78, t * 0.22 + 0.5, (16 + 6 * Math.max(0, hs)) * sc, mixc(col, pal.hi, 0.3), 10);
    solidDash(R * 0.55, 24, 0.5, -t * 0.07 - (c.gear ? this.gearAngle(f) : 0), 6 * sc, pal.c, 7);
    this.kickFront(f, L, hot, inkOf(pal));
  }
}

// ---------------------------------------------------------------- shared by the hit (打击感) drawings below
// Which events of a track get the big push (a wave through the picture): at most one every `gap` seconds, so a fast run
// doesn't strobe. Chosen once from the whole track, so it depends on nothing but the track.
function pickSweeps(evs, gap = 0.28) {
  const out = new Set();
  let last = -1e9;
  for (const e of evs) if (e.t - last >= gap) { out.add(e.i); last = e.t; }
  return out;
}
const inkOf = (pal) => mixc(pal.bg, [0, 0, 0], 0.7);
// A solid shape with a dark edge: the grown texture in ink first, then the body on top. Nothing big glows.
function solid(r, tex, inkTex, x, y, w, h, rot, ink, body, edge = 1) {
  r.quad(inkTex, "alpha", x, y, w * edge, h * edge, rot, ink, 0);
  r.quad(tex, "alpha", x, y, w, h, rot, body, 0);
}

// ---------------------------------------------------------------- stars: one per note, flash where it is played and fall to the floor
// hit (打击感) above 0: the star falls before the note and lands on it — squashes, shatters into solid shards that
// jump up, a solid ring runs out along the floor and (at most every 0.28 s) a ripple pushes the picture.
class Stars {
  constructor(c, ctx) {
    this.c = Object.assign({ color: "a", fall: 1.15, horizon: 0.64, depth: 0.5, hit: 0 }, c);
    this.range = pitchRange(ctx.F.events(this.c.track));
    this.sweeps = this.c.hit > 0 ? pickSweeps(ctx.F.events(this.c.track)) : null;
    this.maxLen = Math.min(4, Math.max(0, ...ctx.F.events(this.c.track).map((e) => e.len || 0)));   // 霓虹灯：长音落地后的光柱亮多久
  }
  // 原来铺的那一片：左右照音高排在 6%–94%，从画面上头落到地平线（范围框照它换算）
  home(W, H) { return [0.06 * W, 0.94 * W, 0.05 * H, this.c.horizon * H]; }
  map(f) { return areaMap(this.c, this.home(f.W, f.H), f.W, f.H); }
  draw(f) {
    if (this.c.hit > 0) return (this.c.style || "star") === "petal" ? this.petalsHit(f) : this.starsHit(f);
    return (this.c.style || "star") === "petal" ? this.neonPetals(f) : this.neonStars(f);
  }

  // 霓虹灯的落星：每个音一颗流星，斜着越落越快，音响那一下正好落到地面。亮头是十字光加一道横的拉丝，后面拖一根渐细的尾灯管；
  // 落地那下亮头一闪，溅开一圈椭圆灯管，三四根短火花往上弹再落下；长音落地后留一根细光柱亮到音停。音高定左右，颜色从这样
  // 自己的颜色（默认主色）往点缀色偏。有霓虹的地面（f.layout.hz）就在地上映出倒影
  neonStars(f) {
    const { r, t, F, pal, H } = f, c = this.c, S = H / 1080, fall = c.fall, after = 0.6, [lo, hi] = this.range, base = pc(f, c.color);
    const ground = f.layout.hz != null, dim = 0.5 + 0.5 * f.I;
    r.setXf(f.xf(c.depth));
    for (const e of F.between(F.events(c.track), t - Math.max(after, this.maxLen + 0.15), t + fall)) {
      const a = t - e.t, i = e.i, P = this.spot(f, e), q = ((e.p ?? (lo + hi) / 2) - lo) / (hi - lo), sc = P.sc * S;
      const col = mixc(base, pal.c, 0.15 + 0.5 * q), hot = mixc(col, WHITE, 0.6), k0 = (0.6 + 0.4 * e.s) * dim;
      const dir = rnd(i, 5) < 0.5 ? -1 : 1, dx = dir * (90 + 160 * rnd(i, 6)) * P.sc;
      const pos = (v) => [P.x - dx * (1 - v), P.ys + (P.y - P.ys) * v * v];
      if (a < 0) {
        const u = 1 + a / fall, on = smooth01(u / 0.12), k = k0 * on, pts = [];
        for (let m = 0; m <= 9; m++) pts.push(pos(Math.max(0, u - 0.24 * (m / 9))));
        // 尾巴三截，一截比一截细、淡：靠头那截是配角那档（亮芯 2.5 像素），往后到 0.8；旋律每个音都得看得见，比别的配角亮一档
        const kt = 1.35 * k;
        tube(f, pts.slice(0, 4), 2.5 * sc, col, kt, 0, 0, [1, 0.92, 0.82, 0.7]);
        tube(f, pts.slice(3, 7), 1.5 * sc, col, kt, 0, 0, [0.7, 0.56, 0.44, 0.32]);
        tube(f, pts.slice(6), 0.8 * sc, col, kt, 0, 0, [0.32, 0.18, 0.07, 0]);
        // 亮头：十字光、横的拉丝，中间一颗实的亮点
        const [x, y] = pts[0], g = (51 + 27 * e.s) * sc;
        r.quad(r.spark, "add", x, y, g, g, 0, add(hot, 1.2 * k), 0.7);
        r.quad(r.dot, "add", x, y, g * 2.1, g * 0.13, 0, add(mixc(col, WHITE, 0.4), 0.9 * k), 0.5);
        r.quad(r.disc, "add", x, y, 8 * sc, 8 * sc, 0, add(mixc(hot, WHITE, 0.6), 1.1 * k), 0.4);
        if (ground) {   // 倒影：照落点那条地面翻下去、压扁，离地越远越淡
          const ref = pts.map(([px, py]) => [px, P.y + (P.y - py) * 0.42]), al = pts.map(([, py]) => clamp(1 - (P.y - py) / (0.3 * H)) * 0.8);
          tubeGhost(f, ref, 1.6 * sc, col, k, al);
        }
        continue;
      }
      if (a < after) {
        const u = a / after, ea = 1 - pw(1 - u, 2.5), rx = (14 + 150 * ea) * sc;
        tube(f, ellipse(P.x, P.y, rx, rx * 0.22, 48), (2.4 * (1 - u) + 0.6) * S, col, 0.9 * k0 * pw(1 - u, 1.6), 0.5 * pw(1 - u, 3), 0);
        if (a < 0.12) { const g = (34 + 18 * e.s) * sc * (1.8 - 4 * a); r.quad(r.spark, "add", P.x, P.y, g, g, 0, add(hot, 1.3 * k0 * (1 - a / 0.12)), 0.6); }
        const n = 3 + (rnd(i, 12) < 0.5 ? 1 : 0), G = 1400 * sc;
        for (let m = 0; m < n; m++) {   // 往上弹的短火花：带重力，越飞越淡
          const ang = -Math.PI / 2 + (m - (n - 1) / 2) * 0.42 + (rnd(i, 40 + m) - 0.5) * 0.3, sp = (300 + 250 * rnd(i, 50 + m)) * sc;
          const at = (b) => [P.x + Math.cos(ang) * sp * b, P.y + Math.sin(ang) * sp * b + 0.5 * G * b * b];
          const h = at(a), tl = at(Math.max(0, a - 0.035));
          if (h[1] > P.y + 4) continue;
          tube(f, [tl, h], 1.1 * S, mixc(col, WHITE, 0.3), k0 * pw(1 - u, 1.2), 0.3 * pw(1 - u, 2), 0);
        }
      }
      if (e.len > 0.25 && a < e.len + 0.15) {   // 长音：落地后一根细光柱亮到音停，放手时从上往下灭
        const off = smooth01((a - e.len) / 0.15), top = P.y - 0.14 * H * P.sc * (1 - off);
        if (P.y - top > 2) tube(f, [[P.x, P.y], [P.x, top]], 1.2 * S, col, 0.7 * k0 * smooth01(a / 0.08), 0, 0, [1, 0.2]);
      }
    }
  }

  // 霓虹灯的花瓣：灯管描的花瓣轮廓（尖头朝外），在音响的地方开出来，边落边转、左右飘；落到地上碎成几片小的往两边跳开，
  // 地上荡开一圈细的椭圆灯管
  neonPetals(f) {
    const { r, W, H, t, F, pal } = f, c = this.c, M = this.map(f), hz = M.y(c.horizon * H), col = pc(f, c.color), S = H / 1080;
    const [lo, hi] = this.range, fall = c.fall * 1.6, rest = 0.9, tip = mixc(WHITE, col, 0.55), dim = 0.5 + 0.5 * f.I;
    const outline = (x, y, w, h, rot) => {
      const pts = [], cr = Math.cos(rot), sr = Math.sin(rot);
      for (let m = 0; m <= 24; m++) {
        const s = (m / 24) * TAU, lx = 0.5 * w * Math.sin(s) * pw((1 - Math.cos(s)) / 2, 0.6), ly = -0.5 * h * Math.cos(s);
        pts.push([x + lx * cr - ly * sr, y + lx * sr + ly * cr]);
      }
      return pts;
    };
    r.setXf(f.xf(c.depth));
    for (const e of F.between(F.events(c.track), t - fall - rest, t)) {
      const age = t - e.t, i = e.i;
      const x0 = M.x(W * (0.06 + 0.88 * ((e.p ?? (lo + hi) / 2) - lo) / (hi - lo)) + (rnd(i, 1) - 0.5) * 40);
      const ys = M.y(H * (0.07 + 0.22 * rnd(i, 2)));
      const sw = 16 + 22 * rnd(i, 4), wf = 2.6 + 1.4 * rnd(i, 5), wp = rnd(i, 6) * TAU, spin = (rnd(i, 7) < 0.5 ? -1 : 1) * (0.8 + 1.2 * rnd(i, 8));
      const sway = (a) => sw * (Math.sin(a * wf + wp) - Math.sin(wp)) * Math.min(1, a / 0.35);
      const k0 = (0.6 + 0.4 * e.s) * dim;
      if (age < fall) {
        const u = age / fall, y = ys + (hz - ys) * pw(u, 1.15), x = x0 + sway(age), fl = Math.exp(-age / 0.08);
        const sz = (42 + 20 * e.s) * S * (1 + 0.4 * fl), rot = rnd(i, 3) * TAU + age * spin + 0.3 * Math.sin(age * wf + wp);
        const flip = 0.35 + 0.65 * Math.abs(Math.cos(age * (1.6 + rnd(i, 9)) + rnd(i, 10) * 3));
        tube(f, outline(x, y, sz * 0.625 * flip, sz, rot), 1.8 * S, col, k0 * powerFlick(age, 9), fl, 0.4);
        if (fl > 0.05) r.quad(r.spark, "add", x, y, sz * 1.4, sz * 1.4, 0, add(tip, 1.2 * fl * k0), 0.6);
        if (e.len > 0.25 && age < e.len) r.quad(r.spark, "add", x, y, 26 * S, 26 * S, 0, add(tip, 0.7 * k0), 0.6);
      } else {
        const a = (age - fall) / rest, x = x0 + sway(fall), fade = pw(1 - a, 1.5);
        tube(f, ellipse(x, hz + 6, (16 + 80 * a) * S, (16 + 80 * a) * 0.2 * S, 40), 1.2 * S, col, 0.7 * k0 * pw(1 - a, 2), 0, 0);
        for (let m = 0; m < 5; m++) {
          const dir = (m - 2) * 0.5 + (rnd(i, m + 20) - 0.5) * 0.3;
          const d = (36 + 46 * rnd(i, m + 30)) * (1 - Math.exp(-a * 3.5)) * S;
          const hop = (14 + 14 * rnd(i, m + 40)) * 4 * a * (1 - a) * S;
          const sz = (14 + 8 * rnd(i, m + 50)) * S, rot = rnd(i, m + 60) * TAU + a * 3 * (m % 2 ? 1 : -1);
          tube(f, outline(x + Math.sin(dir) * d * 1.8, hz + 2 - hop, sz * 0.625, sz, rot), 1 * S, mixc(tip, col, 0.5), 0.8 * k0 * fade, 0, 0);
        }
      }
    }
  }

  // Where note e lands and how big it is there: higher notes further right, and a nearer spot is lower and bigger.
  spot(f, e) {
    const { W, H } = f, c = this.c, M = this.map(f), [lo, hi] = this.range, hz = c.horizon * H, i = e.i, d = rnd(i, 11);
    const x = M.x(W * (0.06 + 0.88 * ((e.p ?? (lo + hi) / 2) - lo) / (hi - lo)) + (rnd(i, 1) - 0.5) * 40);
    return { x, y: M.y(hz + (H - hz) * (0.05 + 0.3 * d)), sc: 0.75 + 0.6 * d, ys: M.y(H * (0.03 + 0.2 * rnd(i, 2))) };
  }

  starsHit(f) {
    const { r, t, F, pal } = f, c = this.c, h = c.hit, col = pc(f, c.color);
    const ink = over(inkOf(pal), 0.92), k = solidK(f);
    const body = over(col.map((v) => v * k), 1), hot = over(mixc(col, pal.hi, 0.55).map((v) => v * k), 1);
    const fall = c.fall, after = 0.7, stars = [], shards = [], rings = [], flares = [];
    const m = f.xf(c.depth);
    for (const e of F.between(F.events(c.track), t - after, t + fall)) {
      const a = t - e.t, i = e.i, P = this.spot(f, e), S = (64 + 36 * e.s) * P.sc;
      const dir = rnd(i, 5) < 0.5 ? -1 : 1, dx = dir * (80 + 160 * rnd(i, 6)) * P.sc;
      if (a < 0) {
        // falling slantwise, faster and faster, turning; a solid streak behind along the path
        const u = 1 + a / fall, y = P.ys + (P.y - P.ys) * u * u, x = P.x - dx * (1 - u), sz = S * smooth01(u / 0.15);
        const back = Math.max(0, u - 0.18), bx = P.x - dx * (1 - back), by = P.ys + (P.y - P.ys) * back * back;
        stars.push([x, y, sz, sz, rnd(i, 3) * TAU + dir * u * (2 + 2 * rnd(i, 4)), [bx, by], S]);
        continue;
      }
      const q = a / after, big = this.sweeps.has(i);
      // the blow: squashed flat for a moment, then gone into shards
      if (a < 0.1) { const s = a / 0.1; stars.push([P.x, P.y - S * 0.12, S * (1.8 - 0.8 * s), S * (0.4 + 0.25 * s), 0, null, S]); }
      for (let j = 0; j < 5; j++) {
        const ang = -Math.PI * (0.12 + 0.76 * (j + rnd(i, 20 + j)) / 5), sp = (420 + 360 * rnd(i, 30 + j)) * P.sc;
        const g = 1700 * P.sc, x = P.x + Math.cos(ang) * sp * a, y = P.y + Math.sin(ang) * sp * a + 0.5 * g * a * a;
        if (y > P.y + 6) continue;
        const sz = S * (0.5 + 0.18 * rnd(i, 40 + j)) * (1 - 0.5 * q);
        shards.push([x, y, sz, rnd(i, 50 + j) * TAU + a * 12 * (j % 2 ? 1 : -1)]);
      }
      // the ring along the floor: wide for the notes that push the picture, small and short for the rest
      const life = big ? 0.5 : 0.28;
      if (a < life) rings.push([P.x, P.y, P.sc * (big ? 1 : 0.4), a / life]);
      if (a < 0.16) flares.push([P.x, P.y, P.sc, a / 0.16]);
    }
    r.setXf(m);
    // the ring running out along the floor: flat, solid, thinning
    for (const [x, y, sc, q] of rings) {
      const rx = (40 + 420 * (1 - pw(1 - q, 2.2))) * sc, w = (24 * pw(1 - q, 1.3) + 1) * sc, pts = ellipse(x, y, rx, rx * 0.22, 64);
      r.line(pts, w + 8, over(inkOf(pal), 0.85 * pw(1 - q, 0.7)), 0, "alpha", null, r.band);
      r.line(pts, w, over(mixc(col, pal.hi, 0.3).map((v) => v * k), pw(1 - q, 0.7)), 0, "alpha", null, r.band);
    }
    for (const [x, y, sc, u] of flares) r.line(ellipse(x, y, (20 + 140 * u) * sc, (20 + 140 * u) * sc * 0.22, 48), 3, add(pal.hi, 1.6 * (1 - u)), 0.6);
    // streaks, then stars on top
    for (const [x, y, w, , , tail, S] of stars) if (tail && Math.hypot(x - tail[0], y - tail[1]) > 6) {
      const pts = [tail, [(tail[0] + x) / 2, (tail[1] + y) / 2], [x, y]], al = [0, 0.6, 1];
      r.line(pts, S * 0.26 + 8, over(inkOf(pal), 0.8), 0, "alpha", al, r.band);
      r.line(pts, S * 0.26, over(col.map((v) => v * k * 0.8), 1), 0, "alpha", al, r.band);
    }
    for (const [x, y, sz, rot] of shards) solid(r, r.star, r.starInk, x, y, sz, sz, rot, ink, hot);
    for (const [x, y, w, hh, rot] of stars) {
      solid(r, r.star, r.starInk, x, y, w, hh, rot, ink, body);
      r.quad(r.star, "alpha", x, y, w * 0.42, hh * 0.42, rot, hot, 0);
    }
  }

  // hit: each note blooms where it sits — a bud just before, then a solid five-petal flower springs open past full size
  // and settles, turning; after a moment the petals let go and drift down, swaying and turning. The notes that may push
  // the picture send a ripple out from the bloom.
  petalsHit(f) {
    const { r, W, H, t, F, pal } = f, c = this.c, h = c.hit, col = pc(f, c.color), [lo, hi] = this.range, M = this.map(f);
    const k = solidK(f), ink = over(inkOf(pal), 0.92);
    const body = over(col.map((v) => v * k), 1), fresh = over(mixc(col, pal.hi, 0.45).map((v) => v * k), 1);
    const hold = 0.32, drift = c.fall * 1.4, m = f.xf(c.depth);
    const falling = [], blooms = [], hearts = [], flares = [];
    for (const e of F.between(F.events(c.track), t - hold - drift, t + 0.06)) {
      const a = t - e.t, i = e.i;
      const x0 = M.x(W * (0.06 + 0.88 * ((e.p ?? (lo + hi) / 2) - lo) / (hi - lo)) + (rnd(i, 1) - 0.5) * 40);
      const y0 = M.y(H * (0.08 + 0.24 * rnd(i, 2))), S = (62 + 30 * e.s) * (0.8 + 0.4 * rnd(i, 3));
      const spin0 = rnd(i, 4) * TAU, dir = rnd(i, 5) < 0.5 ? -1 : 1;
      if (a < 0) { hearts.push([x0, y0, S * 0.3 * (1 + a / 0.06)]); continue; }
      if (a < hold) {
        const sc = a < 0.14 ? easeOutBack(a / 0.14) : 1, len = S * sc, rot = spin0 + dir * a * 2.2;
        for (let p = 0; p < 5; p++) {
          const th = rot + (p / 5) * TAU;
          blooms.push([x0 + Math.cos(th) * len * 0.42, y0 + Math.sin(th) * len * 0.42, len * 0.6, len, th + Math.PI / 2, a < 0.12]);
        }
        hearts.push([x0, y0, S * 0.34 * sc]);
        // a ring of small petals thrown off as it opens, gone in 0.3 s
        if (a < 0.3) {
          const u = a / 0.3, d = S * (0.55 + 1.5 * (1 - pw(1 - u, 2.5))), sz = S * 0.42 * (1 - u);
          for (let p = 0; p < 8; p++) {
            const th = rot + ((p + 0.5) / 8) * TAU;
            if (sz > 2) flares.push([x0 + Math.cos(th) * d, y0 + Math.sin(th) * d, sz * 0.6, sz, th + Math.PI / 2]);
          }
        }
        continue;
      }
      const b = a - hold, u = b / drift, fade = 1 - smooth01((u - 0.7) / 0.3);
      for (let p = 0; p < 5; p++) {
        const th = spin0 + dir * hold * 2.2 + (p / 5) * TAU, sw = 18 + 22 * rnd(i, 60 + p), wf = 2.4 + 1.4 * rnd(i, 70 + p);
        const out = S * 0.42 + 110 * (1 - Math.exp(-b * 3));
        const x = x0 + Math.cos(th) * out + sw * Math.sin(b * wf + p), y = y0 + Math.sin(th) * out * 0.6 + 60 * b + 130 * b * b;
        const len = S * (1 - 0.3 * u) * fade, flip = 0.35 + 0.65 * Math.abs(Math.cos(b * (2 + rnd(i, 80 + p)) + p));
        if (len > 2) falling.push([x, y, len * 0.6 * flip, len, th + Math.PI / 2 + dir * b * (1.5 + rnd(i, 90 + p))]);
      }
    }
    r.setXf(m);
    for (const [x, y, w, hh, rot] of falling) solid(r, r.leaf, r.leafInk, x, y, w, hh, rot, ink, body);
    for (const [x, y, w, hh, rot] of flares) solid(r, r.leaf, r.leafInk, x, y, w, hh, rot, ink, fresh);
    for (const [x, y, w, hh, rot, hot] of blooms) solid(r, r.leaf, r.leafInk, x, y, w, hh, rot, ink, hot ? fresh : body);
    for (const [x, y, s] of hearts) if (s > 1) {
      r.quad(r.disc, "alpha", x, y, s + 12, s + 12, 0, ink, 0);
      r.quad(r.disc, "alpha", x, y, s, s, 0, over(mixc(pal.hi, col, 0.2).map((v) => v * k), 1), 0);
    }
  }
}

// A solid strip from a to b, wa wide at a and wb wide at b (the band texture runs across the width, so the long sides are
// smooth), grown by `grow` px all round.
function taper(r, ax, ay, bx, by, wa, wb, col, grow = 0, tex = null, blend = "alpha") {
  const L = Math.hypot(bx - ax, by - ay) || 1, ux = (bx - ax) / L, uy = (by - ay) / L, nx = -uy, ny = ux;
  const A = [ax - ux * grow, ay - uy * grow], B = [bx + ux * grow, by + uy * grow], ha = wa / 2 + grow, hb = wb / 2 + grow;
  r.quadPts(tex || r.band, blend, [[A[0] + nx * ha, A[1] + ny * ha], [B[0] + nx * hb, B[1] + ny * hb], [B[0] - nx * hb, B[1] - ny * hb], [A[0] - nx * ha, A[1] - ny * ha]], col, 0);
}
// Light drawn the way cartoons draw it: flat and hard-edged (the white texture, no soft line, no dark edge), added onto
// what is behind it — light only ever brightens; laid over a dark picture as a see-through colour it turns grey-brown.
// A wide pale body, a narrow bright core, and a few faint bands rolling from a toward b so it never sits still.
function lightBeam(r, ax, ay, bx, by, wa, wb, t, speed, body, core, band) {
  const L = Math.hypot(bx - ax, by - ay);
  if (L < 2 || Math.max(wa, wb) < 0.5) return;
  taper(r, ax, ay, bx, by, wa, wb, body, 0, r.white, "add");
  const gap = 170, len = 60, at = (s) => [ax + ((bx - ax) * s) / L, ay + ((by - ay) * s) / L], wAt = (s) => wa + ((wb - wa) * s) / L;
  for (let s = ((t * speed) % gap) - gap; s < L; s += gap) {
    const s0 = Math.max(0, s), s1 = Math.min(L, s + len);
    if (s1 - s0 < 1) continue;
    const p0 = at(s0), p1 = at(s1);
    taper(r, p0[0], p0[1], p1[0], p1[1], wAt(s0) * 0.9, wAt(s1) * 0.9, band, 0, r.white, "add");
  }
  taper(r, ax, ay, bx, by, wa * 0.24, wb * 0.18, core, 0, r.white, "add");
}

// ---------------------------------------------------------------- beams: chords rise from the floor as light columns
// hit (打击感) above 0: light drawn the cartoon way — flat, see-through, hard-edged, a bright core in a pale body with
// faint bands rolling up. On the note it shoots to the top of the picture in 0.06 s, its width jumping past full and
// settling, breathing with the track; on release it pinches into a thin line and is gone. The solid ring at its foot and
// (fan) the lamp kicking back are things, so they keep a dark edge. The notes that may push the picture send a ripple.
class Beams {
  constructor(c, ctx) {
    this.c = Object.assign({ color: "b", x0: 0.3, x1: 0.7, height: 0.36, width: 30, horizon: 0.64, depth: 0.45, hit: 0 }, c);
    const evs = ctx.F.events(this.c.track);
    this.range = pitchRange(evs);
    this.maxLen = Math.min(3, Math.max(0.2, ...evs.map((e) => e.len || 0.2)));
    this.sweeps = this.c.hit > 0 ? pickSweeps(evs) : null;
    // 霓虹灯的扇：同一下按下的几个音（0.06 秒里）算一个和弦，每个和弦扇面转到自己的角度
    this.chords = [];
    let g = null;
    for (const e of evs) {
      if (!g || e.t - g.t > 0.06) { g = { t: e.t, end: e.t, s: 0 }; this.chords.push(g); }
      g.end = Math.max(g.end, e.t + Math.max(0.12, e.len || 0.12)); g.s = Math.max(g.s, e.s);
    }
    this.chords.forEach((ch, j) => { ch.ang = (rnd(j, 31) - 0.5) * 0.9; });
  }
  // The colours of a beam of light (see-through, flat), and the level of its track (for the breathing width).
  hitLook(f) {
    const { pal } = f, c = this.c, col = pc(f, c.color), k = solidK(f);
    return { k, col, ink: over(inkOf(pal), 0.92), body: add(col, 0.24 * k), band: add(mixc(col, pal.hi, 0.5), 0.07 * k),
      core: add(mixc(col, pal.hi, 0.6), 0.5 * k), ring: mixc(col, pal.hi, 0.4).map((v) => v * k), lv: f.F.hold(c.track, f.t, 0.15) };
  }
  // A note's light: shoots out in 0.06 s (reach 0..1), its width jumping past full and settling; held while the note is;
  // on release it pinches sideways into a thin line and is gone (width 0) — it never fades.
  hitShape(e, a) {
    const len = Math.max(0.1, e.len || 0.12);
    if (a < 0) return null;
    const reach = 1 - pw(1 - clamp(a / 0.06), 2.5);
    let wide = a < 0.16 ? easeOutBack(clamp(a / 0.16)) : 1;
    if (a > len) wide *= 1 - smooth01((a - len) / 0.12);
    return wide <= 0.002 ? null : { reach, wide };
  }
  draw(f) {
    if (this.c.hit > 0) return (this.c.style || "beam") === "fan" ? this.fanHit(f) : this.beamsHit(f);
    return (this.c.style || "beam") === "fan" ? this.neonFan(f) : this.neonBeams(f);
  }

  // 霓虹灯的光柱：每个音一根立在地平线上的灯管，根部最亮、往上淡；后面一束往上散开的淡光（不进泛光），脚下一摊光，有霓虹的
  // 地面就映出倒影。通电闪两下才稳住，刚亮那下过载一点；按多长亮多长，放手时从上往下灭
  neonBeams(f) {
    const { r, W, H, t, F } = f, c = this.c, hz = c.horizon * H, col = pc(f, c.color), S = H / 1080, [lo, hi] = this.range;
    const ground = f.layout.hz != null, dim = 0.4 + 0.6 * f.I;
    r.setXf(f.xf(c.depth));
    for (const e of F.between(F.events(c.track), t - this.maxLen - 0.3, t)) {
      const age = t - e.t, len = Math.max(0.12, e.len || 0.12), off = smooth01((age - len) / 0.22);
      if (off >= 1) continue;
      const x = W * (c.x0 + (c.x1 - c.x0) * ((e.p ?? lo) - lo) / (hi - lo)) + (rnd(e.i, 9) - 0.5) * 16;
      const full = c.height * H * (0.7 + 0.3 * e.s), top = hz - full * (1 - off), k = (0.55 + 0.45 * e.s) * dim * powerFlick(age, 9);
      if (hz - top < 3) continue;
      const wb = 6 * S, wt = c.width * 1.6 * S, z = [0, 0, 0, 1], cb = add(col, 0.1 * k);
      r.quadPts(r.lineTex, "add", [[x - wb, hz], [x - wt, top], [x + wt, top], [x + wb, hz]], [cb, z, z, cb], 0);
      tube(f, [[x, hz], [x, (hz + top) / 2], [x, top]], 2.6 * S, col, k, 0.4 * Math.exp(-age / 0.1), 0.4, [1, 0.7, 0.25]);
      r.quad(r.dot, "add", x, hz + 2 * S, 110 * S, 16 * S, 0, add(col, 0.3 * k), 0.15);
      if (ground) tubeGhost(f, [[x, hz], [x, hz + (hz - top) * 0.42]], 2.6 * S, col, 0.8 * k, [0.9, 0]);
    }
  }

  // 霓虹灯的扇：从地平线正中一点扇开的五道激光。每换一个和弦，扇面 0.3 秒里扫到新的角度，扫的时候后面拖两道余辉；
  // 和弦按多长亮多长，放手后慢慢暗下去。五道一齐通电，单看时整屏抬得多：亮度收到七成、余辉淡，那一下 3 级以内
  neonFan(f) {
    const { r, W, H, t, pal } = f, c = this.c, hz = c.horizon * H, col = pc(f, c.color), S = H / 1080, C = this.chords;
    let j = -1;
    for (let lo = 0, hi = C.length - 1; lo <= hi;) { const m = (lo + hi) >> 1; if (C[m].t <= t) { j = m; lo = m + 1; } else hi = m - 1; }
    if (j < 0) return;
    const g = C[j], age = t - g.t, on = t < g.end ? 1 : Math.exp(-(t - g.end) / 0.25);
    if (on < 0.01) return;
    const prev = j > 0 ? C[j - 1].ang : g.ang, angAt = (tt) => prev + (g.ang - prev) * smooth01((tt - g.t) / 0.3);
    const k = 0.7 * (0.5 + 0.5 * g.s) * (0.4 + 0.6 * f.I) * on * powerFlick(age, 9);
    const ox = W * (c.x0 + c.x1) / 2, L = H * 1.5, NL = 5, spread = 0.2;
    const fanAt = (a0, kk, w) => {
      for (let m = 0; m < NL; m++) {
        const th = -Math.PI / 2 + a0 + (m - (NL - 1) / 2) * spread, ca = Math.cos(th), sa = Math.sin(th);
        tube(f, [[ox, hz], [ox + ca * L * 0.4, hz + sa * L * 0.4], [ox + ca * L, hz + sa * L]], w, col, kk, 0, 0, [1, 0.5, 0.05]);
      }
    };
    r.setXf(f.xf(c.depth));
    const now = angAt(t);
    for (const [lag, m] of [[0.12, 0.1], [0.06, 0.25]]) { const a0 = angAt(Math.max(g.t, t - lag)); if (Math.abs(a0 - now) > 0.01) fanAt(a0, k * m, 1.2 * S); }
    fanAt(now, k, 1.8 * S);
    r.quad(r.spark, "add", ox, hz, 60 * S, 60 * S, 0, add(mixc(col, WHITE, 0.5), k), 0.6);
  }

  beamsHit(f) {
    const { r, W, H, t, F, pal } = f, c = this.c, h = c.hit, hz = c.horizon * H, [lo, hi] = this.range, S = this.hitLook(f);
    const m = f.xf(c.depth), slots = new Map(), shocks = [], topY = -60;
    // one column of light per pitch: as far up and as wide as its notes make it now
    for (const e of F.between(F.events(c.track), t - this.maxLen - 0.3, t)) {
      const a = t - e.t, sh = this.hitShape(e, a), x = W * (c.x0 + (c.x1 - c.x0) * ((e.p ?? lo) - lo) / (hi - lo));
      if (sh) {
        const s = slots.get(x) || { x, reach: 0, wide: 0 };
        s.reach = Math.max(s.reach, sh.reach); s.wide = Math.max(s.wide, sh.wide * (0.7 + 0.3 * e.s));
        slots.set(x, s);
      }
      if (a < 0.3) shocks.push([x, a / 0.3, e.s]);
    }
    r.setXf(m);
    const breathe = 0.85 + 0.35 * S.lv;
    for (const s of slots.values()) {
      const w = c.width * 2.2 * breathe * s.wide, top = hz + (topY - hz) * s.reach;
      lightBeam(r, s.x, hz, s.x, top, w, w * 1.25, t, 420, S.body, S.core, S.band);
    }
    // the ring at the foot is a thing, not light: solid with a dark edge
    for (const [x, u, s] of shocks) {
      const rx = (c.width * 0.8 + 150 * (1 - pw(1 - u, 2.2))) * (0.7 + 0.5 * s), pts = ellipse(x, hz, rx, rx * 0.2, 48), o = pw(1 - u, 0.8);
      r.line(pts, 4 + 8 * (1 - u) + 6, over(inkOf(pal), 0.8 * o), 0, "alpha", null, r.band);
      r.line(pts, 4 + 8 * (1 - u), over(S.ring, o), 0, "alpha", null, r.band);
    }
  }

  fanHit(f) {
    const { r, W, H, t, F, pal } = f, c = this.c, h = c.hit, [lo, hi] = this.range, S = this.hitLook(f);
    const NL = 5, ys = H + 8, len = H * 1.6, lampX = (j) => W * (c.x0 + ((c.x1 - c.x0) * j) / (NL - 1));
    const m = f.xf(c.depth), lamps = Array.from({ length: NL }, () => ({ wide: 0, ang: 0, kick: 0 }));
    // one cone per lamp: opened as wide as its notes make it now, pointing where its newest note points
    for (const e of F.between(F.events(c.track), t - this.maxLen - 0.3, t)) {
      const a = t - e.t, sh = this.hitShape(e, a);
      const q = ((e.p ?? lo) - lo) / (hi - lo), j = Math.round(q * (NL - 1)), held = Math.min(a, e.len || 0), L = lamps[j];
      if (sh) {
        L.ang = (q - 0.5) * 0.8 + (q < 0.5 ? -1 : 1) * 0.2 * Math.sin(held * 0.9) * Math.min(1, held / 0.5);
        L.wide = Math.max(L.wide, sh.wide * sh.reach * (0.7 + 0.3 * e.s));
      }
      L.kick = Math.max(L.kick, Math.exp(-a / 0.08) * Math.sin(Math.min(Math.PI, a * 30)) * e.s);
    }
    r.setXf(m);
    const breathe = 0.85 + 0.35 * S.lv;
    lamps.forEach((L, j) => {
      if (L.wide < 0.003) return;
      const x = lampX(j), w0 = c.width * 0.9 * breathe * L.wide, w1 = c.width * 9 * breathe * L.wide;
      lightBeam(r, x, ys, x + Math.sin(L.ang) * len, ys - Math.cos(L.ang) * len, w0, w1, t, 520, S.body, S.core, S.band);
    });
    // the lamps are things: solid blocks with a dark edge that kick down on the note and spring back
    lamps.forEach((L, j) => {
      const x = lampX(j), y = H - 26 + 16 * L.kick;
      taper(r, x - 46, y, x + 46, y, 34, 34, S.ink, 5);
      taper(r, x - 46, y, x + 46, y, 34, 34, over(shade(S.col, 0.36).map((v) => v * S.k), 1));
      taper(r, x - 30, y - 12, x + 30, y - 12, 8, 8, over(mixc(S.col, pal.hi, 0.55).map((v) => v * S.k), 1));
    });
  }
}

// ---------------------------------------------------------------- lightning: distorted guitar hits crack the sky
// hit (打击感) above 0: a big cartoon bolt from the top edge to the horizon, landing in the middle half of the picture —
// straight zigzag strokes of flat, hard-edged light (a body in the palette's brightest colour round a near-white core a
// third as wide, 30–40 px at the top and thinner down, with a short fork or two) — cracks down in 0.03 s, holds, and
// pinches into a thin line and is gone. For its first 0.08 s the same bolt three times wider in pale flat light closes
// in behind it. Where it strikes a ring of solid, dark-edged spikes snaps out and back, the camera jolts and (at most
// every 0.28 s) a ripple pushes the picture. No whole-screen brightening.
class Lightning {
  constructor(c, ctx) {
    this.c = Object.assign({ color: "c", gap: 0.22, life: 0.2, minStrength: 0.3, horizon: 0.64, depth: 0.3, hit: 0 }, c);
    this.bolts = [];
    let last = -1;
    for (const e of ctx.F.events(this.c.track)) if (e.t - last >= this.c.gap && e.s >= this.c.minStrength) { this.bolts.push(e); last = e.t; }
    this.sweeps = this.c.hit > 0 ? pickSweeps(this.bolts) : null;
  }
  // 原来铺的那一片：差不多整个画面宽，从顶上劈到地平线（范围框照它换算；只换算两头，闪电本身的折法、粗细不变）
  home(W, H) { return [0.05 * W, 0.95 * W, 0, this.c.horizon * H]; }
  pre(f) {
    if (!(this.c.hit > 0)) return;
    for (const e of f.F.between(this.bolts, f.t - 0.3, f.t)) {
      const a = f.t - e.t, h = this.c.hit * e.s;
      f.cam.shake += 12 * h * Math.exp(-a / 0.06);
      f.cam.zoom += 0.025 * h * smooth01(a / 0.03) * Math.exp(-a / 0.1);   // a jolt in instead of a white flash
    }
  }
  path(i, x0, y0, x1, y1) {
    let pts = [[x0, y0], [x1, y1]];
    let amp = Math.hypot(x1 - x0, y1 - y0) * 0.22;
    for (let lv = 0; lv < 5; lv++) {
      const np = [pts[0]];
      for (let k = 0; k < pts.length - 1; k++) {
        const a = pts[k], b = pts[k + 1];
        const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
        const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
        const o = (rnd(i * 97 + lv, k) - 0.5) * amp;
        np.push([mx - (dy / L) * o, my + (dx / L) * o], b);
      }
      pts = np; amp *= 0.5;
    }
    return pts;
  }
  // 霓虹灯的闪电：一道电弧灯管，白芯彩晕，折线带两级分叉。劈的那下连闪三帧（亮、暗一点、亮），每帧路径略抖；之后定住，
  // c.life 秒里暗下去（余辉）。吉他响着时，最近劈过的地方一直有一小段电弧在爬，越响越亮。不往整屏铺光
  draw(f) {
    if (this.c.hit > 0) return this.drawHit(f);
    const { W, H, t, F } = f, c = this.c, col = pc(f, c.color), M = areaMap(c, this.home(W, H), W, H), S = H / 1080, dim = 0.5 + 0.5 * f.I;
    f.r.setXf(f.xf(c.depth));
    const shake = (pts, seed, amt) => pts.map(([x, y], q) => (q === 0 || q === pts.length - 1 ? [x, y] : [x + (rnd(seed, q) - 0.5) * amt, y + (rnd(seed, q + 500) - 0.5) * amt]));
    const bolt = (i, fr, x0, y0, x1, y1, w, k, hot) => {
      const jit = fr < 3 ? 10 * S : 0, pts = shake(this.path(i, x0, y0, x1, y1), i * 31 + fr, jit);
      tube(f, pts, w, col, k, hot, 0.4);
      const b0 = pts[Math.floor(pts.length * (0.3 + 0.3 * rnd(i, 4)))];
      const br = shake(this.path(i + 5000, b0[0], b0[1], b0[0] + (rnd(i, 5) - 0.5) * 360 * S, b0[1] + (80 + 160 * rnd(i, 6)) * S).slice(0, 20), i * 37 + fr, jit);
      tube(f, br, w * 0.55, col, 0.8 * k, 0.5 * hot, 0);
      const b1 = br[Math.floor(br.length * 0.5)];
      const br2 = shake(this.path(i + 9000, b1[0], b1[1], b1[0] + (rnd(i, 7) - 0.5) * 200 * S, b1[1] + (50 + 90 * rnd(i, 8)) * S).slice(0, 12), i * 41 + fr, jit);
      tube(f, br2, w * 0.35, col, 0.6 * k, 0, 0);
    };
    const where = (e) => { const i = e.i, x0 = M.x(W * (0.08 + 0.84 * rnd(i, 1))); return [x0, M.y(-30), x0 + (rnd(i, 2) - 0.5) * 520, M.y(c.horizon * H * (0.5 + 0.45 * rnd(i, 3)))]; };
    for (const e of F.between(this.bolts, t - 0.1 - c.life, t)) {
      const age = t - e.t, fr = Math.floor(age * 30), s = 0.6 + 0.4 * e.s;
      const k = (fr < 3 ? [1, 0.55, 1][fr] : 0.8 * pw(1 - (age - 0.1) / c.life, 1.4)) * s * dim;
      if (k > 0.01) bolt(e.i, fr, ...where(e), 2.8 * S, k, fr < 3 ? 1 : 0);
    }
    // 吉他响着：最近劈过那一道的下半截，一小段电弧在爬（每 0.07 秒换一回路径，慢慢挪）
    const env = F.hold(c.track, t, 0.2), B = this.bolts;
    let j = -1;
    for (let lo = 0, hi = B.length - 1; lo <= hi;) { const m = (lo + hi) >> 1; if (B[m].t <= t) { j = m; lo = m + 1; } else hi = m - 1; }
    if (env > 0.05 && j >= 0) {
      const [x0, y0, x1, y1] = where(B[j]), u = 0.55 + 0.25 * Math.sin(t * 0.9 + j), step = Math.floor(t / 0.07);
      const ax = x0 + (x1 - x0) * u, ay = y0 + (y1 - y0) * u, len = 130 * S;
      const pts = this.path(90000 + step, ax, ay, ax + (rnd(step, 1) - 0.5) * len, ay + (0.4 + 0.6 * rnd(step, 2)) * len).slice(0, 16);
      tube(f, pts, 1.2 * S, col, 0.6 * env * dim, 0, 0);
    }
  }

  // A comic bolt: n straight segments zigzagging left and right of the line from (x0, y0) to (x1, y1).
  zig(i, x0, y0, x1, y1, n, ampK) {
    const dx = x1 - x0, dy = y1 - y0, L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L, pts = [[x0, y0]];
    for (let q = 1; q < n; q++) {
      const u = q / n, side = (q % 2 ? 1 : -1) * (0.6 + 0.8 * rnd(i, 400 + q)) * L * ampK;
      pts.push([x0 + dx * u + nx * side, y0 + dy * u + ny * side]);
    }
    pts.push([x1, y1]);
    return pts;
  }

  drawHit(f) {
    const { r, W, H, t, F, pal } = f, c = this.c, h = c.hit;
    // the body in the brightest of the palette's colours, the core near white, both at full strength in quiet parts
    // too (dimmed they turn a murky beige); the pale flash behind it leans to white. (A big see-through pale shape round
    // the bolt was tried and dropped: white or the bolt's colour at 0.25 over the dark sky reads as a grey or brown slab.)
    const lum = (q) => 0.3 * q[0] + 0.59 * q[1] + 0.11 * q[2];
    const bright = ["a", "b", "c"].map((s) => pc(f, s)).reduce((p, q) => (lum(q) > lum(p) ? q : p));
    const ink = over(inkOf(pal), 0.92), body = over(bright, 1), core = over(mixc(pal.hi, bright, 0.05), 1);
    const pale = mixc(pal.hi, bright, 0.3), spikeC = mixc(bright, pal.hi, 0.15);
    const life = Math.max(0.26, c.life * 1.5), m = f.xf(c.depth), M = areaMap(c, this.home(W, H), W, H);
    const bolts = [], flashes = [], bursts = [];
    for (const e of F.between(this.bolts, t - life, t)) {
      const age = t - e.t, i = e.i;
      // cracks down in 0.03 s, holds, then pinches sideways into a thin line and is gone
      const pinch = 1 - smooth01((age - life * 0.55) / (life * 0.45)), w = (32 + 10 * e.s) * Math.min(1.3, h) * pinch;
      if (w < 0.5) continue;
      // from the top edge down to the horizon, landing in the middle half of the picture
      const x1 = M.x(W * (0.25 + 0.5 * rnd(i, 1))), y1 = M.y(c.horizon * H), x0 = x1 + (rnd(i, 2) - 0.5) * 560, y0 = M.y(-40);
      const pts = this.zig(i, x0, y0, x1, y1, 7, 0.07);
      const lines = [[pts, w, 0.45]];
      const jb = 2 + Math.floor(2 * rnd(i, 4)), sb = rnd(i, 5) < 0.5 ? -1 : 1;
      lines.push([this.zig(i + 5000, pts[jb][0], pts[jb][1], pts[jb][0] + sb * (130 + 120 * rnd(i, 6)), pts[jb][1] + 100 + 90 * rnd(i, 7), 3, 0.12), w * 0.5, 0.2]);
      if (rnd(i, 8) < 0.6) {
        const j2 = jb + 2;
        lines.push([this.zig(i + 7000, pts[j2][0], pts[j2][1], pts[j2][0] - sb * (90 + 90 * rnd(i, 9)), pts[j2][1] + 70 + 70 * rnd(i, 10), 3, 0.12), w * 0.4, 0.2]);
      }
      lines.forEach(([P, w0, tipK], q) => {
        const n = P.length - 1, grow = clamp((age - (q ? 0.015 : 0)) / 0.03) * n;
        if (grow <= 0) return;
        const nShow = Math.ceil(grow), frac = grow - Math.floor(grow) || 1, show = P.slice(0, nShow + 1).map((p) => [...p]);
        if (frac < 1) { const A = P[nShow - 1], B = P[nShow]; show[nShow] = [A[0] + (B[0] - A[0]) * frac, A[1] + (B[1] - A[1]) * frac]; }
        const ws = show.map((_, s) => w0 * (1 - (1 - tipK) * Math.min(1, s / n)));
        bolts.push([show, ws]);
        // the moment it strikes: the same bolt three times wider in pale flat light behind it, closing in with it
        if (age < 0.08) flashes.push([show, ws.map((v) => v * (3 - 1.6 * (age / 0.08)))]);
      });
      // where it strikes: a ring of solid, dark-edged spikes snaps out and back (flattened below, it is the ground)
      if (age >= 0.02 && age < 0.24) {
        const u = (age - 0.02) / 0.22, s = easeOutBack(Math.min(1, u / 0.3)) * (1 - pw(u, 2)) * (0.7 + 0.3 * e.s) * Math.min(1.3, h);
        for (let q = 0; q < 12; q++) {
          const th = (q / 12) * TAU + (rnd(i, 300 + q) - 0.5) * 0.35, L = (180 + 160 * rnd(i, 310 + q)) * s, below = Math.sin(th) > 0;
          bursts.push([x1, y1, th, below ? L * 0.45 : L, 36 * s + 2]);
        }
      }
    }
    r.setXf(m);
    for (const [P, ws] of flashes) strip(r, P, ws, over(pale, 0.3), r.white);
    for (const [P, ws] of bolts) strip(r, P, ws, body, r.white);
    for (const [P, ws] of bolts) strip(r, P, ws.map((v) => v / 3), core, r.white);
    for (const [x, y, th, L, w] of bursts) {
      const ca = Math.cos(th), sa = Math.sin(th), squash = sa > 0 ? 0.45 : 1;
      spike(r, x, y, Math.atan2(sa * squash, ca), 14, 14 + L, w, 2, ink, spikeC, 1);
    }
  }
}
// A polyline of flat colour with its own width at each point: neighbouring pieces share their edge (mitred), so a
// see-through stroke has no doubled joints.
function strip(r, pts, ws, col, tex) {
  const n = pts.length, N = [];
  if (n < 2) return;
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(i - 1, 0)], b = pts[Math.min(i + 1, n - 1)];
    let dx = b[0] - a[0], dy = b[1] - a[1];
    const L = Math.hypot(dx, dy) || 1; dx /= L; dy /= L;
    const nx = -dy, ny = dx;
    let m = 1;
    if (i > 0 && i < n - 1) {
      const p0 = pts[i - 1], p1 = pts[i];
      let ex = p1[0] - p0[0], ey = p1[1] - p0[1];
      const E = Math.hypot(ex, ey) || 1; ex /= E; ey /= E;
      m = 1 / Math.max(0.35, nx * -ey + ny * ex);
    }
    N.push([(nx * m * ws[i]) / 2, (ny * m * ws[i]) / 2]);
  }
  for (let i = 0; i < n - 1; i++) {
    const a = pts[i], b = pts[i + 1], na = N[i], nb = N[i + 1];
    r.quadPts(tex, "alpha", [[a[0] + na[0], a[1] + na[1]], [b[0] + nb[0], b[1] + nb[1]], [b[0] - nb[0], b[1] - nb[1]], [a[0] - na[0], a[1] - na[1]]], col, 0);
  }
}

// ---------------------------------------------------------------- sparks: snare / clap bursts off the ring
// hit (打击感) above 0: solid, dark-edged wedges (sparks) or a ring of solid stars (stardust) burst off the ring; the
// whole-screen flash drops to a third, a shake and (at most every 0.28 s) a ripple through the picture take its place.
class Sparks {
  constructor(c, ctx) {
    this.c = Object.assign({ color: "c", count: 16, life: 0.6, flash: 0.05, spread: 1, depth: 0.65, hit: 0 }, c);
    this.sweeps = this.c.hit > 0 && ctx ? pickSweeps(ctx.F.events(this.c.track)) : null;
  }
  pre(f) {
    const c = this.c, F = f.F, t = f.t, h = c.hit;
    for (const e of F.between(F.events(c.track), t - 0.3, t)) {
      const age = t - e.t;
      if (h > 0) f.post.flash += 0.3 * c.flash * e.s * Math.exp(-age / 0.05);   // 霓虹灯不整屏闪：flash 管起点那一下（neonSparks、neonDust）
      f.layout.ringBoost = (f.layout.ringBoost || 0) + 0.5 * e.s * Math.exp(-age / 0.1);
      if (h > 0) f.cam.shake += 7 * h * e.s * Math.exp(-age / 0.06);
    }
  }
  // Where the burst comes from, and the ripple it may send.
  burstWaves(f, L, list) {
    if (!this.sweeps) return;
    const m = f.xf(this.c.depth), out = [];
    for (const e of list) {
      const a = f.t - e.t;
      if (!this.sweeps.has(e.i) || a > 0.4) continue;
      const [sx, sy, z] = onScreen(m, L.x, L.y), w = a / 0.4;
      out.push({ x: sx, y: sy, r: (L.R + 700 * (1 - pw(1 - w, 2))) * z, amp: 45 * this.c.hit * e.s * pw(1 - w, 1.5), w: 120 });
    }
    f.post.waves.push(...out.slice(-1));
  }
  draw(f) {
    if (this.c.hit > 0) return (this.c.style || "spark") === "stardust" ? this.stardustHit(f) : this.sparksHit(f);
    return (this.c.style || "spark") === "stardust" ? this.neonDust(f) : this.neonSparks(f);
  }

  // 霓虹灯的火花：从圈沿炸开一把短灯管，带重力往下弯，越飞越细，后面拖三段一段比一段淡的余辉；起点那一段圈跟着闪一下。
  // 霓虹下不整屏闪，flash 管局部那一下：起点那段圈闪多亮、火花头刚炸开头两帧多亮（0 不额外闪，0.08 算一份）
  neonSparks(f) {
    const { t, F, H } = f, c = this.c, L = f.layout.ring || { x: f.W / 2, y: f.H * 0.4, R: f.H * 0.19 }, col = pc(f, c.color), S = H / 1080;
    const dim = 0.5 + 0.5 * f.I, hot = mixc(col, WHITE, 0.4), G = 520 * S, g = clamp(c.flash / 0.08, 0, 2.5);
    f.r.setXf(f.xf(c.depth));
    for (const e of F.between(F.events(c.track), t - c.life, t)) {
      const age = t - e.t, i = e.i, k0 = (0.45 + 0.55 * e.s) * dim, pop = g * Math.exp(-age / 0.03);
      for (let j = 0; j < c.count; j++) {
        const life = c.life * (0.55 + 0.45 * rnd(i, j + 200));
        if (age > life) continue;
        const th = rnd(i, j) * TAU, sp = (380 + 700 * rnd(i, j + 50)) * c.spread * S, dir = th + (rnd(i, j + 99) - 0.5) * 0.5;
        const ox = L.x + Math.cos(th) * L.R, oy = L.y + Math.sin(th) * L.R;
        const at = (a) => { a = Math.max(0, a); const d = (sp * (1 - Math.exp(-a * 3))) / 3; return [ox + Math.cos(dir) * d, oy + Math.sin(dir) * d + 0.5 * G * a * a]; };
        const u = age / life, w = (1.6 - 1.1 * u) * S, k = k0 * pw(1 - u, 1.2), p = [0, 1, 2, 3, 4].map((m) => at(age - 0.025 * m));
        tube(f, [p[1], p[0]], w, hot, k * (1 + 0.8 * pop), 0.3 * pw(1 - u, 3) + 0.5 * pop, 0);
        tube(f, [p[2], p[1]], w * 0.8, col, 0.55 * k, 0, 0);
        tube(f, [p[3], p[2]], w * 0.6, col, 0.3 * k, 0, 0);
        tube(f, [p[4], p[3]], w * 0.45, col, 0.15 * k, 0, 0);
      }
      if (age < 0.14 && g > 0) {
        const q = 1 - age / 0.14;
        for (let j = 0; j < c.count; j += 2) { const th = rnd(i, j) * TAU; tube(f, arcPts(L.x, L.y, L.R, th - 0.09, th + 0.09), 3 * S, hot, k0 * q * g, 0.6 * q * Math.min(1, g), 0); }
      }
    }
  }

  // 霓虹灯的星尘：比火花细、多（多六成），飘得慢、待得久，一闪一闪的；每颗是一小段细灯管加一个小十字光。
  // 不整屏闪，flash 管刚撒出来那下每颗多一个一闪就退的亮点（0 不额外闪，0.08 算一份）
  neonDust(f) {
    const { r, t, F, H } = f, c = this.c, L = f.layout.ring || { x: f.W / 2, y: f.H * 0.4, R: f.H * 0.19 }, col = pc(f, c.color), S = H / 1080;
    const lifeMax = c.life * 1.9, n = Math.round(c.count * 1.6), dim = 0.5 + 0.5 * f.I, cl = mixc(col, WHITE, 0.5), g = clamp(c.flash / 0.08, 0, 2.5);
    r.setXf(f.xf(c.depth));
    for (const e of F.between(F.events(c.track), t - lifeMax, t)) {
      const age = t - e.t, i = e.i;
      for (let j = 0; j < n; j++) {
        const life = lifeMax * (0.6 + 0.4 * rnd(i, j + 200));
        if (age > life) continue;
        const th = rnd(i, j) * TAU, sp = (170 + 320 * rnd(i, j + 50)) * c.spread * S, dir = th + (rnd(i, j + 99) - 0.5) * 0.6;
        const ox = L.x + Math.cos(th) * L.R, oy = L.y + Math.sin(th) * L.R;
        const at = (a) => { a = Math.max(0, a); const d = (sp * (1 - Math.exp(-a * 2.2))) / 2.2; return [ox + Math.cos(dir) * d, oy + Math.sin(dir) * d + 90 * S * a * a]; };
        const fade = pw(1 - age / life, 1.2) * Math.min(1, age / 0.04);
        const tw = 0.55 + 0.45 * Math.sin(age * (14 + 10 * rnd(i, j + 300)) + rnd(i, j + 301) * TAU), k = fade * tw * (0.5 + 0.5 * e.s) * dim;
        const [x, y] = at(age), sz = (14 + 12 * rnd(i, j + 400)) * S * (0.55 + 0.45 * fade);
        tube(f, [at(age - 0.04), [x, y]], 0.7 * S, col, k, 0, 0);
        r.quad(r.spark, "add", x, y, sz, sz, 0.3 * Math.sin(age * 1.5 + j), add(cl, 1.2 * k), 0.6);
        const pop = g * Math.exp(-age / 0.04) * (0.5 + 0.5 * e.s) * dim;
        if (pop > 0.02) r.quad(r.spark, "add", x, y, 1.6 * sz, 1.6 * sz, 0, add(cl, 0.8 * pop), 0.5);
      }
    }
  }

  // hit: on the hit a jagged solid star snaps out behind the ring; wedges (thick at the base, sharp at the tip) shoot
  // off the ring's edge, fast at first, shortening as they go.
  sparksHit(f) {
    const { r, t, F, pal } = f, c = this.c, L = f.layout.ring || { x: f.W / 2, y: f.H * 0.4, R: f.H * 0.19 }, col = pc(f, c.color);
    const k = solidK(f), ink = over(inkOf(pal), 0.92);
    const body = over(mixc(col, pal.hi, 0.2).map((v) => v * k), 1), hot = over(mixc(col, pal.hi, 0.55).map((v) => v * k), 1);
    // the pow is another colour of the palette, deepened: a deep yellow or orange turns olive-brown, so take the one
    // whose hue is furthest from those, saturated and held dark enough not to light up the screen
    const powCol = deepOf(pal, col, 0.66 + 0.1 * f.I);
    const list = F.between(F.events(c.track), t - c.life, t), pows = [], wedges = [];
    for (const e of list) {
      const age = t - e.t, i = e.i;
      const big = this.sweeps.has(i), nj = big ? c.count : Math.ceil(c.count / 4);   // a roll: only the big ones burst whole
      if (age < 0.13 && big) pows.push([e, age / 0.13]);
      for (let j = 0; j < nj; j++) {
        const life = c.life * (0.55 + 0.45 * rnd(i, j + 200));
        if (age > life) continue;
        const u = age / life, th = rnd(i, j) * TAU, sp = (900 + 900 * rnd(i, j + 50)) * c.spread;
        const d = (sp * (1 - Math.exp(-age * 7))) / 7, len = (90 + 100 * rnd(i, j + 60)) * (1 - u) * (0.6 + 0.4 * e.s);
        const r0 = L.R * 1.02 + d, w = (20 + 14 * rnd(i, j + 70)) * (1 - 0.5 * u);
        if (len > 3) wedges.push([th, r0, len, w, j % 3 === 0]);
      }
    }
    r.setXf(f.xf(c.depth));
    // the pow: a jagged star around the ring, snapping out and gone in 0.13 s
    for (const [e, u] of pows) {
      const n = 14, rot = rnd(e.i, 7) * TAU, s = easeOutBack(Math.min(1, u / 0.45)) * (1 - pw(u, 3));
      for (let q = 0; q < n; q++) {
        const th = rot + (q / n) * TAU, out = L.R * (1.12 + (0.24 + 0.22 * rnd(e.i, q + 10)) * s);
        spike(r, L.x, L.y, th, L.R * 0.9, out, L.R * 0.34 * s + 2, 2, ink, powCol, 1);
      }
    }
    for (const [th, r0, len, w, isHot] of wedges) spike(r, L.x, L.y, th, r0, r0 + len, w, 1, ink, (isHot ? hot : body).slice(0, 3), 1);
    this.burstWaves(f, L, list);
  }

  // hit: a ring of solid four-pointed stars bursts out from the ring's edge together, the whole ring turning; then they
  // part, sink and fade. They twinkle by size, not by brightness.
  stardustHit(f) {
    const { r, t, F, pal } = f, c = this.c, L = f.layout.ring || { x: f.W / 2, y: f.H * 0.4, R: f.H * 0.19 }, col = pc(f, c.color);
    const k = solidK(f), ink = over(inkOf(pal), 0.92);
    const body = over(mixc(col, pal.hi, 0.35).map((v) => v * k), 1), core = over(mixc(pal.hi, col, 0.2).map((v) => v * k), 1);
    const lifeMax = c.life * 1.6, list = F.between(F.events(c.track), t - lifeMax, t), stars = [];
    for (const e of list) {
      const a = t - e.t, i = e.i, n = this.sweeps.has(i) ? c.count : Math.ceil(c.count / 4), rot0 = rnd(i, 1) * TAU, dir = rnd(i, 2) < 0.5 ? -1 : 1;
      const R = L.R * (1.05 + 1.6 * (1 - Math.exp(-a * 5)) * c.spread), turn = rot0 + dir * (1 - Math.exp(-a * 3)) * 0.9;
      for (let j = 0; j < n; j++) {
        const life = lifeMax * (0.65 + 0.35 * rnd(i, j + 200));
        if (a > life) continue;
        const u = a / life, th = turn + (j / n) * TAU + (rnd(i, j) - 0.5) * 0.25 * u;
        const part = 90 * rnd(i, j + 50) * u, x = L.x + Math.cos(th) * (R + part), y = L.y + Math.sin(th) * (R + part) + 140 * a * a;
        const pop = a < 0.12 ? easeOutBack(a / 0.12) : 1, tw = 0.8 + 0.2 * Math.sin(a * (12 + 8 * rnd(i, j + 300)) + rnd(i, j + 301) * TAU);
        const s = (62 + 34 * rnd(i, j + 400)) * (0.6 + 0.4 * e.s) * pop * tw * (1 - pw(u, 2));
        if (s > 2) stars.push([x, y, s, th + a * 3 * dir]);
      }
    }
    r.setXf(f.xf(c.depth));
    for (const [x, y, s, rot] of stars) {
      solid(r, r.star, r.starInk, x, y, s, s, rot, ink, body);
      r.quad(r.star, "alpha", x, y, s * 0.4, s * 0.4, rot, core, 0);
    }
    this.burstWaves(f, L, list);
  }
}

// A solid wedge pointing out from (cx, cy) along angle th, from radius r0 to r1: w0 wide at the base, w1 at the tip,
// with a dark edge `grow` px wider all round. The band texture runs across the width, so the long sides are smooth.
function hueOf(c) {
  const mx = Math.max(...c), mn = Math.min(...c), d = mx - mn;
  if (d < 1e-4) return -1;   // grey: no hue
  const h = mx === c[0] ? ((c[1] - c[2]) / d + 6) % 6 : mx === c[1] ? (c[2] - c[0]) / d + 2 : (c[0] - c[1]) / d + 4;
  return h * 60;
}
// A deep, saturated colour from the palette other than `col`, for a solid shape that sits behind `col`.
function deepOf(pal, col, v) {
  const far = (c) => { const h = hueOf(c); return h < 0 ? -1 : Math.min(Math.abs(h - 45), 360 - Math.abs(h - 45)); };
  const pick = [pal.a, pal.b, pal.c].filter((c) => c && c.join() !== col.join()).sort((x, y) => far(y) - far(x))[0] || col;
  const mx = Math.max(...pick, 1e-4), mn = Math.min(...pick);
  return pick.map((x) => Math.max(0, mx - (mx - x) * 1.25 - 0.25 * mn) / mx * v);
}

function spike(r, cx, cy, th, r0, r1, w0, w1, ink, col, alpha) {
  const ca = Math.cos(th), sa = Math.sin(th), nx = -sa, ny = ca;
  const pts = (g) => {
    const b0 = r0 - g, b1 = r1 + g, h0 = w0 / 2 + g, h1 = w1 / 2 + g;
    return [[cx + ca * b0 + nx * h0, cy + sa * b0 + ny * h0], [cx + ca * b1 + nx * h1, cy + sa * b1 + ny * h1],
      [cx + ca * b1 - nx * h1, cy + sa * b1 - ny * h1], [cx + ca * b0 - nx * h0, cy + sa * b0 - ny * h0]];
  };
  r.quadPts(r.band, "alpha", pts(5), ink, 0);
  r.quadPts(r.band, "alpha", pts(0), over(col, alpha), 0);
}

// ---------------------------------------------------------------- glints: hi-hats twinkle in the sky
// hit (打击感) above 0: each hat pops a solid, dark-edged four-point star that springs past full size, turns, and spins
// as it shrinks away; louder hats are bigger. An open hat is bigger still and throws a small solid ring, and (at most
// every 0.28 s) an open hat pushes a small ripple through the picture.
class Glints {
  constructor(c, ctx) {
    this.c = Object.assign({ color: "hi", life: 0.28, horizon: 0.64, depth: 0.25, hit: 0 }, c);
    this.sweeps = this.c.hit > 0 && ctx ? pickSweeps(ctx.F.events(this.c.track).filter((e) => e.p === 46)) : null;
  }
  // 原来铺的那一片：地平线以上整片天（范围框照它换算）
  home(W, H) { const hz = this.c.horizon * H; return this.c.hit > 0 ? [0.03 * W, 0.97 * W, 0.16 * hz, 0.88 * hz] : [0, W, 0.04 * hz, 0.89 * hz]; }
  drawHit(f) {
    const { r, W, H, t, F, pal } = f, c = this.c, h = c.hit, col = pc(f, c.color);
    const k = solidK(f), ink = over(inkOf(pal), 0.92);
    const bodyC = mixc(col, pc(f, "a"), 0.2).map((v) => v * k), body = over(bodyC, 1), hot = over(mixc(col, pal.hi, 0.6).map((v) => v * k), 1);
    const m = f.xf(c.depth), stars = [], rings = [], pops = [], M = areaMap(c, this.home(W, H), W, H);
    for (const e of F.between(F.events(c.track), t - c.life * 1.8, t)) {
      const a = t - e.t, i = e.i, open = e.p === 46, L = c.life * (open ? 1.8 : 1);
      if (a >= L) continue;
      const x = M.x((0.03 + 0.94 * rnd(i, 1)) * W), y = M.y((0.16 + 0.72 * rnd(i, 2)) * c.horizon * H);
      const S = (88 + 76 * e.s) * (open ? 1.6 : 1) * (0.85 + 0.3 * rnd(i, 4)), dir = rnd(i, 5) < 0.5 ? -1 : 1;
      const u = smooth01((a - 0.4 * L) / (0.6 * L)), sz = S * easeOutBack(clamp(a / 0.07)) * (1 - u), rot0 = rnd(i, 3) * TAU;
      if (sz > 1) stars.push([x, y - 30 * a, sz, rot0 + dir * (0.8 * a + 2.4 * u * u)]);
      if (a < 0.05) pops.push([x, y, S * (1.1 - 6 * a), 1 - a / 0.05]);
      if (open && a < 0.24) rings.push([x, y, S, a / 0.24, rot0 + Math.PI / 4]);
    }
    r.setXf(m);
    // an open hat throws six short solid spikes out between the star's points
    for (const [x, y, S, q, th0] of rings) {
      const d = S * (0.3 + 0.75 * (1 - pw(1 - q, 2.2))), len = S * 0.42 * (1 - q), w = 16 * (1 - q) + 2;
      for (let j = 0; j < 6; j++) spike(r, x, y, th0 + (j / 6) * TAU, d, d + len, w, 2, ink, bodyC, 1);
    }
    for (const [x, y, sz, rot] of stars) {
      solid(r, r.star, r.starInk, x, y, sz, sz, rot, ink, body);
      r.quad(r.star, "alpha", x, y, sz * 0.45, sz * 0.45, rot, hot, 0);
    }
    // the glint itself: a small hard spark for the first frames only
    for (const [x, y, s, q] of pops) r.quad(r.spark, "add", x, y, s, s, 0, add(pal.hi, 0.9 * q), 0.4);
  }
  // 霓虹灯的小星闪：天上固定十二处，排成一道起伏的弧；每一下轮到下一处闪，连着的十六分看着是一串跑过去的闪。每处是一个
  // 小十字光，中间两根细灯管搭的十字；开镲大一些
  draw(f) {
    if (this.c.hit > 0) return this.drawHit(f);
    const { r, W, H, t, F, pal } = f, c = this.c, col = pc(f, c.color), M = areaMap(c, this.home(W, H), W, H), S = H / 1080, N = 12;
    const hot = mixc(col, WHITE, 0.3), dim = 0.4 + 0.6 * f.I;
    r.setXf(f.xf(c.depth));
    for (const e of F.between(F.events(c.track), t - c.life, t)) {
      const age = t - e.t, j = e.i % N, k = pw(1 - age / c.life, 2) * (0.4 + 0.6 * e.s) * dim;
      const x = M.x(W * (0.08 + (0.84 * j) / (N - 1))), y = M.y(c.horizon * H * (0.3 + 0.12 * Math.sin(j * 1.3) + 0.08 * Math.cos(j * 0.7)));
      const sz = (24 + 22 * e.s) * S * (e.p === 46 ? 1.7 : 1) * (1 + 0.5 * Math.exp(-age / 0.04)), l = sz * 0.32;
      r.quad(r.spark, "add", x, y, sz, sz, 0, add(hot, 1.2 * k), 0.6);
      tube(f, [[x - l, y], [x + l, y]], 0.8 * S, col, 0.8 * k, 0, 0);
      tube(f, [[x, y - l], [x, y + l]], 0.8 * S, col, 0.8 * k, 0, 0);
    }
  }
}

// ---------------------------------------------------------------- impact: section-opening hits flash, shake and send a shockwave
class Impact {
  constructor(c, ctx) {
    this.c = Object.assign({ flash: 0.75, shake: 24, zoom: 0.07, chroma: 10, gap: 0.25, minStrength: 0.2, color: "hi", hit: 0 }, c);
    this.hits = [];
    let last = -1;
    for (const e of ctx.F.events(this.c.track, "onsets")) if (e.t - last >= this.c.gap && e.s >= this.c.minStrength) { this.hits.push(e); last = e.t; }
  }
  pre(f) {
    const c = this.c, t = f.t;
    for (const e of f.F.between(this.hits, t - 1.2, t)) {
      const age = t - e.t, s = Math.min(1, e.s * 1.4);
      // only a breath of white over the whole frame, for two frames (the punch comes from the lines, the push and the
      // section's wipe; a frame that jumps to white is a flash, however short). 霓虹灯也一样只留一口白
      f.post.flash += 0.12 * c.flash * s * Math.exp(-age / 0.05);
      f.cam.shake += c.shake * s * Math.exp(-age / 0.22);
      f.cam.zoom += c.zoom * s * Math.exp(-age / 0.25);
      f.post.chroma += c.chroma * s * Math.exp(-age / (c.hit > 0 ? 0.3 : 0.1));   // 霓虹灯：色差一跳就退
      if (!(c.hit > 0)) this.neonPre(f, e, age, s);
    }
  }
  draw(f) {
    const { r, W, t, F, pal } = f, c = this.c, L = f.layout.ring || { x: W / 2, y: f.H * 0.4 };
    if (c.hit > 0) return this.burst(f, L);
    // 霓虹灯：圈上放一道粗的圈波（起头比圈的主灯管粗一倍，越走越细），后面拖两道余辉，0.6 秒铺到画面外
    const S = f.H / 1080, col = mixc(pc(f, c.color), pal.a, 0.3), Rm = Math.hypot(W, f.H) * 0.75, R0 = L.R || f.H * 0.19;
    r.setXf(f.xf(0.7));
    for (const e of F.between(this.hits, t - 0.8, t)) {
      const s = Math.min(1, e.s * 1.4);
      for (let g = 0; g < 3; g++) {
        const a = (t - e.t - g * 0.05) / 0.6;
        if (a <= 0 || a >= 1) continue;
        const rad = R0 + (Rm - R0) * (1 - pw(1 - a, 2.5));
        tube(f, circle(L.x, L.y, rad, 180), ((9 * (1 - a) + 2) * S) / (1 + g), col, (0.9 * s * pw(1 - a, 1.5)) / (1 + 1.5 * g), g ? 0 : 0.8 * (1 - a), g ? 0 : 0.5);
      }
    }
  }
  // 霓虹灯：全场灯管一起过载 0.15 秒（头一帧半档，过了 0.15 秒两三帧退掉）；过后 0.2–0.9 秒一两段灯管接触不良地闪几下
  neonPre(f, e, age, s) {
    f.surge += 0.9 * s * (age < 0.15 ? Math.min(1, 0.5 + age * 30) : Math.exp(-(age - 0.15) / 0.05));
    if (age > 0.2 && age < 0.9) {   // 抽两个方向：圈外一两段（碰上的话主灯管、地平线也算）
      const L = f.layout.ring || { x: f.W / 2, y: f.H * 0.4 };
      addFault(f, faultDirs(L.x, L.y, [rnd(e.i, 71) * TAU, rnd(e.i, 72) * TAU], 0.14), BAD_CONTACT[Math.floor((age - 0.2) * 30)] ?? 1);
    }
  }
}

// hit > 0 (method of Impact, kept beside it): speed lines rush in from the edges toward the heart of the picture and
// a thick wave front with a dark edge flies out, pushing the whole picture hard.
Impact.prototype.burst = function (f, L) {
  const { r, W, H, t, F, pal } = f, c = this.c, h = c.hit, ink = mixc(pal.bg, [0, 0, 0], 0.7), hi = mixc(pc(f, c.color), pal.hi, 0.5);
  r.setXf(f.xf(0.7));
  const m = f.xf(0.7), Rm = Math.hypot(W, H) * 0.75, waves = [];
  for (const e of F.between(this.hits, t - 0.6, t)) {
    const age = t - e.t, s = Math.min(1, e.s * 1.4);
    if (age < 0.35) {
      const u = age / 0.35, k = s * pw(1 - u, 1.4);
      for (let i = 0; i < 56; i++) {
        const a = (i / 56) * TAU + (rnd(e.i, i) - 0.5) * 0.08, wd = 0.012 + 0.02 * rnd(e.i, i + 60);
        const inner = H * (0.3 + 0.22 * rnd(e.i, i + 120)) * (1.35 - 0.5 * u);
        const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(a + wd), sb = Math.sin(a + wd);
        const tip = [L.x + Math.cos(a + wd / 2) * inner, L.y + Math.sin(a + wd / 2) * inner];
        r.quadPts(r.white, "alpha", [tip, tip, [L.x + cb * Rm * 1.3, L.y + sb * Rm * 1.3], [L.x + ca * Rm * 1.3, L.y + sa * Rm * 1.3]], over(i % 3 ? hi : ink, 0.85 * k), 0);
      }
    }
    const u = age / 0.6, rad = L.R ? L.R + (Rm - L.R) * (1 - pw(1 - u, 2)) : Rm * (1 - pw(1 - u, 2)), fw = 10 + 26 * pw(1 - u, 1.3), ring = circle(L.x, L.y, rad, 180);
    r.line(ring, fw + 12, over(ink, 0.8 * s * pw(1 - u, 1.4)), 0, "alpha", null, r.band);
    r.line(ring, fw, over(hi, s * pw(1 - u, 1.4)), 0, "alpha", null, r.band);
    const [sx, sy, z] = onScreen(m, L.x, L.y);
    waves.push({ x: sx, y: sy, r: rad * z, amp: 90 * h * s * pw(1 - u, 1.5) * smooth01(age / 0.06), w: 160 });
  }
  f.post.waves.push(...waves.slice(-2));
};

// ---------------------------------------------------------------- beep: the monitor beep draws a bright line across
// hit (打击感) above 0: a heart-monitor trace of flat, hard-edged light (a pale body round a bright core) is written
// across the picture by a head that crosses every 2.4 s, with a gap ahead of it eating the old trace. Each beep writes a
// heartbeat spike at the head and the head jumps; the louder beeps (at most every 0.28 s) snap out short rays and push
// a ripple through the picture. The trace's thickness breathes with the track; between runs of beeps it is eaten away.
const tri = (x, w) => Math.max(0, 1 - Math.abs(x) / w);
const bump = (x, w) => Math.exp(-(x * x) / (2 * w * w));
const ecg = (u) => 0.1 * bump(u + 0.1, 0.025) - 0.14 * tri(u + 0.02, 0.012) + tri(u, 0.014) - 0.38 * tri(u - 0.02, 0.012) + 0.2 * bump(u - 0.15, 0.04);
const ECG_KEYS = [-0.032, -0.02, -0.014, -0.008, 0, 0.008, 0.014, 0.02, 0.032];
class Beep {
  constructor(c, ctx) {
    this.c = Object.assign({ y: 0.4, color: "a", sweep: 0.3, hit: 0 }, c);
    if (this.c.hit > 0 && ctx) {
      const evs = ctx.F.events(this.c.track, "onsets");
      this.sweeps = pickSweeps(evs.filter((e) => e.s >= 0.5));
      // beeps less than 1.5 s apart are one run; the trace is written from a moment before a run to a moment after
      const runs = [];
      for (const e of evs) { const L = runs[runs.length - 1]; if (L && e.t - L[1] < 1.5) L[1] = e.t; else runs.push([e.t, e.t]); }
      this.runs = runs.map(([a, b]) => [a - 0.6, b + 0.8]);
    }
  }
  drawHit(f) {
    const { r, W, H, t, F, pal } = f, c = this.c, h = c.hit, y0 = c.y * H, col = pc(f, c.color);
    const P = 2.4, gap = 0.25, k = solidK(f), m = f.xf(0.6);
    const segs = this.runs.filter(([a, b]) => a < t && b > t - P + gap).map(([a, b]) => [Math.max(a, t - P + gap), Math.min(b, t)]);
    if (!segs.length) return;
    const evs = F.events(c.track, "onsets"), near = F.between(evs, t - P - 0.3, t + 0.3);
    const xs = (u) => -30 + (W + 60) * ((((u / P) % 1) + 1) % 1);
    const amp = (e) => H * 0.15 * (0.25 + 0.75 * e.s);
    // the core follows the heartbeat; the pale body only swells softly under each spike, so it never folds at the tips
    const ys = (u, soft) => {
      let y = y0 + 1.5 * Math.sin(u * 47) + Math.sin(u * 83);
      for (const e of near) if (Math.abs(u - e.t) < 0.3) y -= amp(e) * (soft ? 0.3 * bump(u - e.t, 0.035) : ecg(u - e.t));
      return y;
    };
    const lines = [], softs = [];
    for (const [ta, tb] of segs) {
      const us = [];
      for (let u = ta; u < tb; u += 1 / 240) us.push(u);
      us.push(tb);
      for (const e of near) for (const d of ECG_KEYS) if (e.t + d > ta && e.t + d < tb) us.push(e.t + d);
      us.sort((p, q) => p - q);
      let cur = [], soft = [];
      for (const u of us) {
        const x = xs(u);
        if (cur.length && x < cur[cur.length - 1][0] - 1) { lines.push(cur); softs.push(soft); cur = []; soft = []; }
        cur.push([x, ys(u, false)]);
        soft.push([x, ys(u, true)]);
      }
      lines.push(cur); softs.push(soft);
    }
    const lv = F.hold(c.track, t, 0.3), wb = 16 + 16 * lv, wc = 5 + 3 * lv;
    const body = over(mixc(col, pal.hi, 0.3).map((v) => v * k), 0.42), core = over(mixc(pal.hi, col, 0.2).map((v) => v * k), 1);
    r.setXf(m);
    for (const L of softs) if (L.length > 1) r.line(L, wb, body, 0, "alpha", null, r.white);
    for (const L of lines) if (L.length > 1) r.line(L, wc, core, 0, "alpha", null, r.white);
    if (!this.runs.some(([a, b]) => t >= a && t <= b)) return;
    // the head: jumps on each beep
    const hx = xs(t), hy = ys(t);
    let pop = 0;
    for (const e of F.between(evs, t - 0.4, t)) pop = Math.max(pop, e.s * Math.exp(-(t - e.t) / 0.08));
    const hs = 16 + 10 * lv + 40 * pop;
    r.quad(r.disc, "alpha", hx, hy, hs * 2.2, hs * 2.2, 0, body, 0);
    r.quad(r.disc, "alpha", hx, hy, hs, hs, 0, core, 0);
    for (const e of F.between(evs, t - 0.45, t)) {
      if (!this.sweeps.has(e.i)) continue;
      const a = t - e.t, px = xs(e.t), py = y0 - amp(e);
      if (a < 0.16) {
        const u = a / 0.16, s = easeOutBack(Math.min(1, u / 0.35)) * (1 - pw(u, 2));
        for (let q = 0; q < 7; q++) {
          const th = -Math.PI * (0.1 + 0.8 * q / 6) + (rnd(e.i, 300 + q) - 0.5) * 0.25, L = (60 + 60 * rnd(e.i, 310 + q)) * s * (0.5 + 0.5 * e.s);
          taper(r, px + Math.cos(th) * 14, py + Math.sin(th) * 14, px + Math.cos(th) * (14 + L), py + Math.sin(th) * (14 + L), 16 * s + 1, 1, core, 0, r.white);
        }
      }
    }
  }
  draw(f) {
    if (this.c.hit > 0) return this.drawHit(f);
    return this.neonScope(f);
  }
  // 霓虹灯：示波器的扫描线。一根灯管横贯（这条轨响着时亮一点）；每一下，亮头 sweep 秒里从左扫到右，扫过的地方写下一段
  // 波形，荧光余辉 0.22 秒退平（退的是亮度：波形那根越来越淡，底下那根平的跟着亮回来）；底下一排很淡的刻度点
  neonScope(f) {
    const { r, W, H, t, F, pal } = f, c = this.c, y0 = c.y * H, col = pc(f, c.color), S = H / 1080, dim = 0.4 + 0.6 * f.I;
    const x0 = -40, x1 = W + 40, N = 240, env = F.env(c.track, t);
    const evs = F.between(F.events(c.track, "onsets"), t - c.sweep - 1, t);
    const flat = [], wave = [], aw = [], af = [];
    for (let j = 0; j <= N; j++) {
      const x = x0 + ((x1 - x0) * j) / N;
      let d = 0, g = 0;
      for (const e of evs) {
        const tw = e.t + (c.sweep * (x - x0)) / (x1 - x0);   // 亮头扫到这里那一刻
        if (tw > t) continue;
        const fade = Math.exp(-(t - tw) / 0.22);
        d += H * 0.06 * (0.4 + 0.6 * e.s) * fade * Math.sin((x - x0) * 0.09 + e.i * 1.7);
        g = Math.max(g, fade * (0.5 + 0.5 * e.s));
      }
      flat.push([x, y0]); wave.push([x, y0 - d]); af.push(1 - 0.85 * g); aw.push(g);
    }
    r.setXf(f.xf(0.6));
    tube(f, flat, 2.6 * S, col, (0.45 + 0.4 * env) * dim, 0, 0.4, af);
    if (aw.some((v) => v > 0.02)) tube(f, wave, 3 * S, mixc(col, pal.c, 0.25), dim, 0.3, 0, aw);
    for (const e of evs) {   // 亮头：十字光
      const u = (t - e.t) / c.sweep;
      if (u >= 1) continue;
      const hx = x0 + (x1 - x0) * u, j = Math.round((N * (hx - x0)) / (x1 - x0)), sz = (34 + 20 * e.s) * S;
      r.quad(r.spark, "add", hx, wave[j][1], sz, sz, 0, add(mixc(col, WHITE, 0.6), (0.6 + 0.6 * e.s) * dim), 0.5);
    }
    for (let i = 0; i <= 24; i++) {   // 刻度点：每 4 个一个大点
      const big = i % 4 === 0, sz = (big ? 5 : 3) * S;
      r.quad(r.dot, "add", (W * i) / 24, y0 + 0.05 * H, sz, sz, 0, add(col, (big ? 0.16 : 0.1) * dim), 0);
    }
  }
}

// ---------------------------------------------------------------- glitch: chopped vocals tear the picture
// hit (打击感) above 0: the tear stutters frame by frame (on, on, off, on …) instead of fading; flat hard-edged bars of
// the palette and of ink jump to a new place every frame, the bright ones with a colour-split ghost beside them; colour
// fringes and a jolt of the camera; the hardest chop (at most every 0.28 s) slips the picture sideways and tilts it for
// three frames, then snaps back.
const STUTTER = [1, 1, 0, 1, 0, 1, 1];
class Glitch {
  constructor(c, ctx) {
    this.c = Object.assign({ amount: 0.45, hit: 0 }, c);
    this.sweeps = this.c.hit > 0 && ctx ? pickSweeps(ctx.F.events(this.c.track, "onsets")) : null;
  }
  preHit(f) {
    const c = this.c, h = c.hit, t = f.t;
    for (const e of f.F.between(f.F.events(c.track, "onsets"), t - 0.3, t)) {
      const a = t - e.t, fr = Math.floor(a * 30), big = this.sweeps.has(e.i);
      if (a < (big ? 0.24 : 0.15) && STUTTER[fr % 7]) {
        const g = Math.min(1, c.amount * Math.min(1.5, h) * (0.7 + 0.6 * e.s) * (big ? 1.4 : 1));
        if (g > f.post.glitch) { f.post.glitch = g; f.post.glitchSeed = e.i * 7 + fr; }
      }
      f.post.chroma += 14 * h * e.s * Math.exp(-a / 0.08);
      f.cam.shake += 12 * h * e.s * Math.exp(-a / 0.06);
      if (big && a < 0.1) { const d = rnd(e.i, 900) < 0.5 ? -1 : 1; f.cam.x += d * 46 * h * e.s; f.cam.rot += d * 0.018 * h * e.s; }
    }
  }
  draw(f) {
    if (!(this.c.hit > 0)) return;
    const { r, W, H, t, F, pal } = f, c = this.c, h = c.hit, k = solidK(f);
    const cols = ["a", "b", "c", "hi"].map((s) => pc(f, s).map((v) => v * k)), ink = over(inkOf(pal), 0.92);
    r.setXf(f.xf(0));
    for (const e of F.between(F.events(c.track, "onsets"), t - 0.3, t)) {
      const a = t - e.t, fr = Math.floor(a * 30), big = this.sweeps.has(e.i);
      if (a >= (big ? 0.24 : 0.15)) continue;
      const n = Math.round((2 + 4 * e.s) * (big ? 1.5 : 1) * Math.min(1.5, h));
      // the hardest chops open with a thick drop-out for their first two frames
      if (big && fr < 2) r.quad(r.white, "alpha", W * (0.3 + 0.4 * rnd(e.i, 950)), H * (0.12 + 0.3 * rnd(e.i, 951 + fr)), W * (0.5 + 0.4 * rnd(e.i, 952)), 50 + 40 * rnd(e.i, 953 + fr), 0, ink, 0);
      for (let q = 0; q < n; q++) {
        const s = e.i * 31 + q, y = rnd(s, 100 + fr) * H, bh = 3 + 40 * pw(rnd(s, 200 + fr), 2) * (big ? 1.4 : 1);
        const full = rnd(s, 300) < 0.3, w = full ? W + 40 : W * (0.12 + 0.45 * rnd(s, 400 + fr)), x = full ? W / 2 : rnd(s, 500 + fr) * W;
        if (q % 2) { r.quad(r.white, "alpha", x, y, w, bh, 0, ink, 0); continue; }
        // the bright bars come in over two frames; the ink ones are there at once, so the chop lands as a drop-out
        const cl = cols[Math.floor(rnd(s, 600) * 4)], on = 0.2 + 0.8 * smooth01((a - 0.02) / 0.05);
        r.quad(r.white, "alpha", x, y, w, bh, 0, over(cl, 0.75 * on), 0);
        r.quad(r.white, "alpha", x + (rnd(s, 700 + fr) < 0.5 ? -1 : 1) * (14 + 20 * rnd(s, 800 + fr)), y + bh * 0.5, w * 0.8, Math.max(2, bh * 0.35), 0, over(cols[2], 0.5 * on), 0);
      }
    }
  }
  pre(f) {
    if (this.c.hit > 0) return this.preHit(f);
    const c = this.c, t = f.t;
    for (const e of f.F.between(f.F.events(c.track, "onsets"), t - 0.25, t)) {
      const age = t - e.t, g = c.amount * (0.5 + 0.5 * e.s) * Math.exp(-age / 0.06);
      if (g > f.post.glitch) { f.post.glitch = g; f.post.glitchSeed = e.i * 7 + Math.floor(age * 30); }
    }
    // 霓虹灯：撕的那几帧随机两成灯管断电，每帧换一批
    if (f.post.glitch > 0.1) addFault(f, faultCells(0.22, f.post.glitchSeed * 3 + 1), 0);
  }
}

// The tone of a lyric line (solid drawing only), read off its punctuation: a shout (！), a question (？), a flat
// statement (。) or a trailing voice (…… —— 〜). Each tone is set its own way, so a song of calls and answers looks
// like several voices and not one caption style: k = size, tilt / shake / wave = how much of the lean, the shiver and
// the push on the picture it gets, dy = how far below the usual place it sits (fraction of the height).
// A line with no such punctuation is a shout: the drawing every line had before.
const TONE = {
  shout: { k: 1, tilt: 1, shake: 1, wave: 1, dy: -0.006, pop: true },
  ask: { k: 0.95, tilt: 1, shake: 0.5, wave: 0.6, dy: -0.003, pop: true },
  calm: { k: 0.9, tilt: 0, shake: 0.2, wave: 0.45, dy: 0.004 },
  trail: { k: 0.8, tilt: 0.4, shake: 0, wave: 0, dy: 0.026, soft: true },
};
const TONE_MARKS = { shout: "！!", ask: "？?", trail: "…‥—―〜～~", calm: "。．" };
// Cut a line into pieces, each ending with its run of marks (the last mark of a run decides: 「……？」 asks). Marks
// before any words (「……まだ？」) are set small, like a trailing voice. Returns [{ tone, chars: [{ ch, mark, lead }] }].
function tonePieces(text) {
  const src = [...text], out = [];
  let cur = [], tone = null, words = false, ended = false;
  const close = () => { if (cur.length) out.push({ tone: tone || "shout", chars: cur }); cur = []; tone = null; words = false; ended = false; };
  src.forEach((ch, i) => {
    let mt = null;
    for (const k in TONE_MARKS) if (TONE_MARKS[k].includes(ch)) mt = k;
    if (ch === ".") mt = src[i + 1] === "." || src[i - 1] === "." ? "trail" : /\s|^$/.test(src[i + 1] || "") ? "calm" : null;
    if (mt) {
      if (words) { ended = true; tone = mt; cur.push({ ch, mark: mt }); } else cur.push({ ch, mark: mt, lead: true });
      return;
    }
    if (ended && !"」』）)”’\"' 　".includes(ch)) close();
    cur.push({ ch });
    if (ch.trim()) words = true;
  });
  close();
  return out;
}

// ---------------------------------------------------------------- lyrics: each line slams in, the last one falls back
// 歌词对齐到音（snap）：一句的时刻前后这么多秒以内找最近的那个音。一首里前后两种画风时，一句照它出来后这么多秒那一刻
// 所在的段定画风（scene.js），用的同一个数
export const LYRIC_SNAP = 0.3;
class Lyrics {
  constructor(c, ctx) {
    this.c = Object.assign({ y: 0.4, size: 150, subSize: 52, color: "a", maxWidth: 0.74, depth: 0.85, stroke: "#14061c", hit: 0 }, c);
    this.lines = ctx.lyrics || [];
    const F = ctx.F;
    if (this.c.snap && F.has(this.c.snap)) {
      const ons = F.events(this.c.snap, "onsets");
      for (const L of this.lines) {
        const near = F.between(ons, L.t - LYRIC_SNAP, L.t + LYRIC_SNAP);
        let best = null;
        for (const o of near) if (!best || Math.abs(o.t - L.t) < Math.abs(best.t - L.t)) best = o;
        L.ts = best ? best.t : L.t;
      }
    } else for (const L of this.lines) L.ts = L.t;
    this.cache = new Map();
    this.r = ctx.r;
  }
  make(idx, which) {
    const key = idx + which;
    if (this.cache.has(key)) return this.cache.get(key);
    const c = this.c, L = this.lines[idx], W = this.r.w;
    const text = which === "sub" ? L.sub : L.text;
    const family = which === "sub" ? c.subFont : c.font;
    let size = which === "sub" ? c.subSize : c.size;
    const g0 = document.createElement("canvas").getContext("2d");
    const fontStr = (s) => `${s}px ${family ? `"${family}", ` : ""}"Microsoft YaHei", "PingFang SC", "Hiragino Sans", sans-serif`;
    g0.font = fontStr(size);
    let rows = [text];
    let w = g0.measureText(text).width;
    const maxW = W * c.maxWidth;
    if (w > maxW) {
      const shrink = Math.max(0.62, maxW / w);
      size = Math.floor(size * shrink); g0.font = fontStr(size); w = g0.measureText(text).width;
      if (w > maxW) {
        const mid = text.length / 2;
        let cut = -1, bestD = 1e9;
        for (let i = 1; i < text.length - 1; i++) if ("！？、。 　…".includes(text[i - 1])) { const d = Math.abs(i - mid); if (d < bestD) { bestD = d; cut = i; } }
        if (cut < 0) cut = Math.round(mid);
        rows = [text.slice(0, cut).trim(), text.slice(cut).trim()];
        w = Math.max(...rows.map((s) => g0.measureText(s).width));
      }
    }
    const pad = Math.ceil(size * 0.35), lh = size * 1.12;
    const cw = Math.ceil(w + pad * 2), ch = Math.ceil(lh * rows.length + pad * 2);
    const mk = (fill) => {
      const cv = document.createElement("canvas"); cv.width = cw; cv.height = ch;
      const g = cv.getContext("2d");
      g.font = fontStr(size); g.textAlign = "center"; g.textBaseline = "middle"; g.lineJoin = "round";
      rows.forEach((s, k) => {
        const y = pad + lh * (k + 0.5);
        g.lineWidth = size * (which === "sub" ? 0.22 : 0.16); g.strokeStyle = fill ? c.stroke : "#fff"; g.strokeText(s, cw / 2, y);
        g.fillStyle = "#fff"; g.fillText(s, cw / 2, y);
      });
      return cv;
    };
    // 霓虹灯：字面（只填不描）和字外面那一圈灯管（粗描边里挖掉细一点的描边和字面）
    const mkNeon = (ring) => {
      const cv = document.createElement("canvas"); cv.width = cw; cv.height = ch;
      const g = cv.getContext("2d");
      g.font = fontStr(size); g.textAlign = "center"; g.textBaseline = "middle"; g.lineJoin = "round";
      const wo = size * 0.21, wi = wo - Math.max(3, size * 0.036) * 2;
      const each = (fn) => rows.forEach((s, k) => fn(s, pad + lh * (k + 0.5)));
      g.fillStyle = g.strokeStyle = "#fff";
      if (!ring) { each((s, y) => g.fillText(s, cw / 2, y)); return cv; }
      g.lineWidth = wo; each((s, y) => g.strokeText(s, cw / 2, y));
      g.globalCompositeOperation = "destination-out";
      g.lineWidth = wi; each((s, y) => { g.strokeText(s, cw / 2, y); g.fillText(s, cw / 2, y); });
      return cv;
    };
    const out = { body: this.r.texture(mk(true), true), sil: this.r.texture(mk(false), true), w: cw, h: ch };
    if (!(c.hit > 0)) { out.face = this.r.texture(mkNeon(false), true); if (which !== "sub") out.ring = this.r.texture(mkNeon(true), true); }
    this.cache.set(key, out);
    if (this.cache.size > 24) { const k0 = this.cache.keys().next().value; this.dropTextures(this.cache.get(k0)); this.cache.delete(k0); }
    return out;
  }
  dropTextures(o) { for (const n of ["body", "sil", "face", "ring"]) if (o[n]) this.r.deleteTexture(o[n]); }
  dispose() {
    for (const o of this.cache.values()) this.dropTextures(o);
    this.cache.clear();
    if (this.glyphs) { for (const g of this.glyphs.values()) { this.r.deleteTexture(g.sil); this.r.deleteTexture(g.fill); } this.glyphs.clear(); }
    if (this.nglyphs) { for (const g of this.nglyphs.values()) this.r.deleteTexture(g); this.nglyphs.clear(); }
  }

  // ---- hit > 0: every character is its own solid piece, so a line can arrive (and leave) one character at a time.
  // One character at one size: its face, and its face grown by the dark edge (drawn first, in the edge colour).
  glyph(ch, size) {
    const G = this.glyphs || (this.glyphs = new Map()), key = size + ch;
    let g = G.get(key);
    if (g) { G.delete(key); G.set(key, g); return g; }   // most recently used last
    const fontStr = `${size}px ${this.c.font ? `"${this.c.font}", ` : ""}"Microsoft YaHei", "PingFang SC", "Hiragino Sans", sans-serif`;
    const g0 = this.measure || (this.measure = document.createElement("canvas").getContext("2d"));
    g0.font = fontStr;
    const adv = g0.measureText(ch).width, pad = Math.ceil(size * 0.2), w = Math.ceil(adv + pad * 2), h = Math.ceil(size * 1.12 + pad * 2);
    const mk = (edge) => {
      const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
      const q = cv.getContext("2d");
      q.font = fontStr; q.textAlign = "center"; q.textBaseline = "middle"; q.lineJoin = "round"; q.fillStyle = "#fff";
      if (edge) { q.lineWidth = size * 0.16; q.strokeStyle = "#fff"; q.strokeText(ch, w / 2, h / 2); }
      q.fillText(ch, w / 2, h / 2);
      return this.r.texture(cv, true);
    };
    g = { adv, w, h, sil: ch.trim() ? mk(true) : null, fill: ch.trim() ? mk(false) : null };
    G.set(key, g);
    if (G.size > 260) { const k0 = G.keys().next().value, o = G.get(k0); if (o.sil) { this.r.deleteTexture(o.sil); this.r.deleteTexture(o.fill); } G.delete(k0); }
    return g;
  }
  // Where each character of a line sits (relative to the line's middle) and how it is set: the line is cut into
  // pieces by its punctuation and each piece is set in its tone (TONE above the class) - its size, its colour, the
  // way its characters arrive. Wrapped like the one-piece line: shrunk first, then broken in two rows.
  lineLayout(idx) {
    const LC = this.layouts || (this.layouts = new Map());
    if (LC.has(idx)) return LC.get(idx);
    const c = this.c, text = this.lines[idx].text || "", W = this.r.w;
    const g0 = this.measure || (this.measure = document.createElement("canvas").getContext("2d"));
    const fontStr = (z) => `${z}px ${c.font ? `"${c.font}", ` : ""}"Microsoft YaHei", "PingFang SC", "Hiragino Sans", sans-serif`;
    const pieces = tonePieces(text), tones = new Set(pieces.map((q) => q.tone));
    const tone = ["shout", "ask", "calm", "trail"].find((k) => tones.has(k)) || "shout";
    const chars = [];
    pieces.forEach((pc_, pi) => pc_.chars.forEach((q) => {
      const T = TONE[q.lead ? "trail" : pc_.tone], big = q.mark === "shout" ? 1.3 : q.mark === "ask" ? 1.42 : 1;
      chars.push({ ch: q.ch, tone: q.lead ? "trail" : pc_.tone, mark: q.mark, pi, k: T.k * big, col: big > 1 ? "accent" : T.soft ? "soft" : "" });
    }));
    let size = c.size;
    const widths = (z) => { g0.font = fontStr(z); return chars.map((q) => g0.measureText(q.ch).width * q.k); };
    let advs = widths(size), w = advs.reduce((x, y) => x + y, 0), rows = [chars.map((_, i) => i)];
    const maxW = W * c.maxWidth;
    if (w > maxW) {
      size = Math.floor(size * Math.max(0.62, maxW / w)); advs = widths(size); w = advs.reduce((x, y) => x + y, 0);
      if (w > maxW) {   // two rows: cut between two pieces if one such cut is near the middle, else after punctuation, else in the middle
        let cut = -1, bestD = 1e9, acc = 0;
        for (let i = 1; i < chars.length; i++) {
          acc += advs[i - 1];
          const edge = chars[i].pi !== chars[i - 1].pi ? 0 : "、， 　".includes(chars[i - 1].ch) ? 0.12 * w : 1e9, d = Math.abs(acc - w / 2) + edge;
          if (d < bestD) { bestD = d; cut = i; }
        }
        if (cut < 0 || bestD > 0.4 * w) cut = Math.round(chars.length / 2);
        rows = [rows[0].slice(0, cut), rows[0].slice(cut)];
      }
    }
    const kmax = Math.max(...chars.map((q) => Math.min(q.k, 1)), 0.5), lh = size * 1.12 * kmax, out = { size, tone, g: [], rows: [], h: lh * rows.length };
    const n = chars.filter((q) => q.ch.trim()).length, step = Math.min(0.045, 0.3 / Math.max(1, n));
    let at = 0;
    rows.forEach((row, k) => {
      while (row.length && !chars[row[0]].ch.trim()) row.shift();
      while (row.length && !chars[row[row.length - 1]].ch.trim()) row.pop();
      const rw = row.reduce((x, i) => x + advs[i], 0), y = (k - (rows.length - 1) / 2) * lh;
      let x = -rw / 2;
      out.rows.push({ x0: x, x1: x + rw, y });
      for (const i of row) {
        const q = chars[i];
        if (q.ch.trim()) {
          // smaller characters stand on the same line as the big ones, not in mid-air
          out.g.push({ ch: q.ch, x: x + advs[i] / 2, y: y + (kmax - q.k) * size * 0.4, gs: Math.max(8, Math.round(size * q.k)), tone: q.tone, mark: q.mark, col: q.col, at });
          at += q.tone === "trail" ? Math.min(0.085, 0.75 / Math.max(1, n)) : q.tone === "calm" ? step * 0.4 : step;
        }
        x += advs[i];
      }
    });
    const cap = Math.min(0.9, 0.5 * this.visibleFor(idx));   // the whole line is up within 0.9 s, and within half the time it stays
    if (at > cap) for (const q of out.g) q.at *= cap / at;
    LC.set(idx, out);
    if (LC.size > 64) LC.delete(LC.keys().next().value);
    return out;
  }
  // One line in pieces. age: seconds since it started; out: seconds since it began to leave (<= 0: staying).
  popLine(f, idx, age, out, jx, jy, shout, voice) {
    const { W, H, r, pal } = f, c = this.c, LL = this.lineLayout(idx), T = TONE[LL.tone];
    // lines take turns: one leans left and sits a little left, the next leans right and sits a little right, so a
    // call and its answer never land on the same spot
    const side = idx % 2 ? 1 : -1, tilt = 0.03 * side * T.tilt, ct = Math.cos(tilt), st = Math.sin(tilt);
    const x0 = W / 2 + 0.025 * W * side + jx * T.shake, y0 = (c.y + T.dy) * H + jy * T.shake;
    const S = (T.pop && age < 0.16 ? 1.12 - 0.12 * easeOutBack(age / 0.16) : 1) * (1 + 0.02 * voice + 0.05 * shout * T.shake);
    const col = pc(f, c.color), k = solidK(f), gone = out > 0 ? smooth01(out / 0.08) : 0;   // leaves at once, upward, in two or three frames
    const shadow = shade(col, 0.42).map((x) => x * k), ink = hexOf(c.stroke), d = LL.size * 0.05 * S;
    const fills = { "": [1, 1, 1], accent: pc(f, "c"), soft: mixc(pal.hi, pal.b, 0.32) }, parts = [];
    const place = (px, py) => [x0 + px * S * ct - py * S * st, y0 + px * S * st + py * S * ct];
    if (LL.tone === "calm") {   // a flat statement is underlined: a bar drawn under it from left to right as it lands
      const row = LL.rows[LL.rows.length - 1], u = (1 - pw(1 - clamp((age - 0.04) / 0.18), 3)) * (1 - gone), bw = (row.x1 - row.x0) * u, th = LL.size * 0.085 * S;
      if (bw > 2) {
        const [bx, by] = place(row.x0 + bw / 2, row.y + LL.size * 0.5 - LL.size * 0.45 * gone);
        r.quad(r.white, "alpha", bx + d, by + d * 1.15, bw * S + th * 0.5, th + 8, tilt, over(shadow, 1), 0);
        r.quad(r.white, "alpha", bx, by, bw * S + 8, th + 8, tilt, over(ink, 1), 0);
        r.quad(r.white, "alpha", bx, by, bw * S, th, tilt, over(col, k), 0);
      }
    }
    LL.g.forEach((q, i) => {
      const a = age - q.at;
      if (a <= 0) return;
      let sc = 1, gy = q.y, rot = tilt, al = 1, heat = 1;
      if (q.tone === "trail") {          // a trailing voice: each character comes up softly from below and keeps drifting
        const u = smooth01(a / 0.22);
        sc = 0.72 + 0.28 * u; al = smooth01(a / 0.16);
        gy += LL.size * (0.2 * (1 - u) + 0.028 * Math.sin(f.t * 2.4 + i * 0.8));
      } else if (q.tone === "calm") {    // a flat statement: set down from above, straight, no bounce
        gy -= LL.size * 0.3 * pw(1 - clamp(a / 0.12), 3); al = smooth01(a / 0.05); heat = 1 + 0.5 * Math.exp(-a / 0.08);
      } else {                           // a shout or a question: popped in, each character settling from a random lean
        sc = a < 0.15 ? easeOutBack(a / 0.15) : 1; gy -= LL.size * 0.3 * (1 - smooth01(a / 0.09));
        rot += (rnd(idx * 31 + i, 5) - 0.5) * 0.7 * (1 - smooth01(a / 0.2)); heat = 1 + 0.9 * Math.exp(-a / 0.08);
        if (q.mark === "ask") rot += (0.12 + 0.13 * Math.sin(f.t * 7)) * smooth01(a / 0.25);   // the question mark never stops rocking
        if (q.mark === "shout") { rot += 0.09 * side; sc *= 1 + 0.3 * Math.exp(-a / 0.1); }
      }
      if (gone > 0) { sc *= 1 - gone; gy -= LL.size * 0.45 * gone; }
      if (sc <= 0.01 || al <= 0.01) return;
      const G = this.glyph(q.ch, q.gs), [x, y] = place(q.x, gy), fc = fills[q.col];
      parts.push([G, x, y, G.w * S * sc, G.h * S * sc, rot, al, [fc[0] * heat * al, fc[1] * heat * al, fc[2] * heat * al, al], q.gs * 0.05 * S]);
    });
    for (const [G, x, y, w, h, rot, al, , dd] of parts) r.quad(G.sil, "alpha", x + dd, y + dd * 1.15, w, h, rot, over(shadow, al), 0);
    for (const [G, x, y, w, h, rot, al] of parts) r.quad(G.sil, "alpha", x, y, w, h, rot, over(ink, al), 0);
    for (const [G, x, y, w, h, rot, , fill] of parts) r.quad(G.fill, "alpha", x, y, w, h, rot, fill, 0.06);
    return { x0, y0, S, tilt, h: LL.h + (LL.tone === "calm" ? LL.size * 0.3 : 0), col, T };   // the underline of a flat statement counts as part of its height
  }
  drawPop(f) {
    const { t, F } = f, c = this.c;
    const idx = this.current(t);
    if (idx < 0) return;
    f.r.setXf(f.xf(c.depth));
    const voice = c.voice ? Math.max(...c.voice.map((v) => F.hold(v, t, 0.2))) : 0.5;
    const shout = c.shout ? F.hold(c.shout, t, 0.15) : 0;
    const L = this.lines[idx], age = t - L.ts, vis = this.visibleFor(idx), prev = idx - 1;
    // the line before leaves piece by piece as this one arrives (if it was still up). Its leave carries on from however long it
    // had already been leaving on its own (a line that ran out before this one came), so one that is already gone never pops back
    if (prev >= 0 && this.mine(prev)) {
      const gap = L.ts - this.lines[prev].ts, gone = gap - this.visibleFor(prev) + age;
      if (gone < 0.09) this.popLine(f, prev, gap + age, gone + 0.001, 0, 0, 0, voice);
    }
    if (age > vis + 0.09 || !this.mine(idx)) return;
    const frame = Math.floor(t * 30), sh = 10 * Math.exp(-age / 0.12) + 7 * shout;
    const jx = (rnd(idx, frame) - 0.5) * sh, jy = (rnd(idx + 1, frame) - 0.5) * sh;
    const P = this.popLine(f, idx, age, age - vis, jx, jy, shout, voice);
    if (age < 0.4 && P.T.wave > 0) {   // the line lands like a blow: a wave from under it pushes the picture (a trailing voice pushes nothing)
      const [sx, sy, z] = onScreen(f.xf(c.depth), P.x0, P.y0);
      f.post.waves.push({ x: sx, y: sy, r: (60 + age * 1700) * z, amp: 45 * c.hit * P.T.wave * pw(1 - age / 0.4, 1.6) * smooth01(age / 0.06), w: 110 });
    }
    if (L.sub) {   // the translation: one piece, sliding in under the line, leaning with it
      const T = this.make(idx, "sub"), r = f.r, dy = P.h * 0.5 * P.S + c.subSize * 0.62;
      const a = smooth01((age - 0.06) / 0.14) * (age > vis ? 1 - smooth01((age - vis) / 0.12) : 1);
      if (a > 0.01) {
        const x = P.x0 - Math.sin(P.tilt) * dy, y = P.y0 + Math.cos(P.tilt) * dy + (1 - a) * 14, dd = c.subSize * 0.085;
        r.quad(T.sil, "alpha", x + dd, y + dd * 1.15, T.w, T.h * a, P.tilt, over(shade(P.col, 0.42).map((q) => q * solidK(f)), 1), 0);
        r.quad(T.body, "alpha", x, y, T.w, T.h * a, P.tilt, [1, 1, 1, 1], 0);
      }
    }
  }
  // 一首里前后两种画风时（scene.js 给 keep）：这一句归不归这一套画，照它出来那一刻所在的段
  mine(idx) { return !this.keep || this.keep(this.lines[idx].ts); }
  current(t) {
    let lo = 0, hi = this.lines.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (this.lines[m].ts <= t) lo = m + 1; else hi = m; }
    return lo - 1;
  }
  visibleFor(idx) {
    const L = this.lines[idx], next = this.lines[idx + 1];
    const est = 2.2 + 0.14 * L.text.length;
    return next ? Math.min(next.ts - L.ts, Math.max(est, 1)) : est;
  }
  // fl：霓虹灯刚通电、快断电时那几下闪（powerFlick），平时 1
  drawLine(f, idx, x, y, s, alpha, heat, glowK, which, fl = 1) {
    const T = this.make(idx, which), r = f.r, col = pc(f, this.c.color);
    if (this.c.hit > 0) {
      const d = (which === "sub" ? this.c.subSize * 0.085 : this.c.size * 0.05) * s;
      r.quad(T.sil, "alpha", x + d, y + d * 1.15, T.w * s, T.h * s, 0, over(shade(col, 0.42).map((v) => v * solidK(f)), alpha), 0);
      r.quad(T.body, "alpha", x, y, T.w * s, T.h * s, 0, [heat * alpha, heat * alpha, heat * alpha, alpha], 0.06);
      return;
    }
    // 霓虹灯：招牌字。字后面先垫一条软的暗带、字的轮廓再压暗（不然圈的光从字缝里透出来），外面一圈灯管（副色），
    // 字面烧白、带主色的晕
    const w = T.w * s, h = T.h * s, sg = f.surge;
    r.quad(r.dot, "alpha", x, y, w * 1.25, h * 1.7, 0, [0, 0, 0, 0.62 * alpha], 0);
    r.quad(T.sil, "alpha", x, y, w, h, 0, [0, 0, 0, 0.7 * alpha], 0);
    if (T.ring) r.quad(T.ring, "add", x, y, w, h, 0, add(pc(f, "b"), (0.9 + 0.4 * (heat + sg)) * alpha * fl), 0.8);
    r.quad(T.face, "add", x, y, w, h, 0, add(col, (which === "sub" ? 0.2 : 0.3) * (1 + sg) * alpha * fl), 0.8);
    const v = (which === "sub" ? 0.9 : 0.96) * alpha * (0.35 + 0.65 * fl);
    r.quad(T.face, "alpha", x, y, w, h, 0, [v, v, v, v], 0.08);
  }
  // ---- 霓虹灯（hit 0）：逐字通电，照标点分语气（每个字怎么排、几时轮到它，跟打击感那条共用 lineLayout、TONE）。
  // 喊的一个字一个字快快通电（亮、暗、亮）、过载、抖；问的问号那根一直忽明忽暗；平着说的稳稳亮起，底下一根灯管从左画到右；
  // 拖着的一个字一个字慢慢亮、暗一档。left 离整句断电还有几秒：最后三帧照断电那样闪一下就灭。回这句的位置和高（给译文）
  neonLine(f, idx, age, left, jx, jy, shout, voice) {
    if (left <= 0) return null;
    const { W, H, r, t } = f, c = this.c, LL = this.lineLayout(idx), T = TONE[LL.tone], S = H / 1080;
    const x0 = W / 2 + jx * T.shake, y0 = (c.y + T.dy) * H + jy * T.shake;
    const s = (T.pop && age < 0.16 ? 1.1 - 0.1 * easeOutBack(age / 0.16) : 1) * (1 + 0.02 * voice + 0.04 * shout * T.shake);
    const off = left < 0.1 ? POWER_OFF[Math.floor(left * 30)] ?? 0 : 1, col = pc(f, c.color), rc = pc(f, "b"), acc = pc(f, "c");
    const rw = Math.max(...LL.rows.map((q) => q.x1 - q.x0)), fr = Math.floor(t * 30);
    r.quad(r.dot, "alpha", x0, y0, rw * s * 1.25 + LL.size, LL.h * s * 1.7, 0, [0, 0, 0, 0.62 * smooth01(age / 0.06)], 0);   // 字后面一条软的暗带
    if (LL.tone === "calm") {   // 平着说的：底下一根灯管从左画到右，画到的那头一颗亮点
      const row = LL.rows[LL.rows.length - 1], u = 1 - pw(1 - clamp((age - 0.04) / 0.35), 3), yy = y0 + (row.y + LL.size * 0.62) * s;
      const xa = x0 + row.x0 * s, xb = xa + (row.x1 - row.x0) * s * u;
      if (xb - xa > 2) {
        tube(f, [[xa, yy], [xb, yy]], 2.5 * S, col, 0.9 * off, 0.5 * Math.exp(-age / 0.12), 0.55);
        if (u < 1) r.quad(r.spark, "add", xb, yy, 40 * S, 40 * S, 0, add(mixc(col, WHITE, 0.6), off), 0.5);
      }
    }
    const parts = [];
    LL.g.forEach((q, i) => {
      const a = age - q.at;
      if (a <= 0) return;
      let vis = 1, k = 1, heat = 1, dx = 0, dy = 0;
      if (q.tone === "trail") { vis = smooth01(a / 0.3); k = 0.7 * vis; }
      else if (q.tone === "calm") { vis = k = smooth01(a / 0.08); heat = 1 + 0.4 * Math.exp(-a / 0.1); }
      else {
        k = [1, 0.25, 1][Math.floor(a * 30)] ?? 1; heat = 1 + 0.9 * Math.exp(-a / 0.08);
        const sh = LL.size * 0.05 * Math.exp(-a / 0.1);
        dx = (rnd(idx * 31 + i, fr) - 0.5) * sh; dy = (rnd(idx * 31 + i, fr + 7) - 0.5) * sh;
        if (q.mark === "ask") k *= rnd(idx * 31 + i, Math.floor(t * 12)) < 0.3 ? 0.2 : 0.8 + 0.2 * Math.sin(t * 9 + i);   // 问号那根一直忽明忽暗
      }
      const G = this.glyph(q.ch, q.gs);
      parts.push({ G, ring: this.neonRing(q.ch, q.gs), x: x0 + q.x * s + dx, y: y0 + q.y * s + dy, w: G.w * s, h: G.h * s, vis, k: k * off, heat, col, rc: q.col === "accent" ? acc : rc });
    });
    neonChars(f, parts);
    return { x0, y0, s, off, h: LL.h + (LL.tone === "calm" ? LL.size * 0.3 : 0) };
  }
  // 霓虹灯：一个字外面那圈灯管的贴图（跟 glyph 一样大）
  neonRing(ch, size) {
    const G = this.nglyphs || (this.nglyphs = new Map()), key = size + ch;
    let g = G.get(key);
    if (g) { G.delete(key); G.set(key, g); return g; }
    const base = this.glyph(ch, size);
    g = neonRingTex(this.r, `${size}px ${this.c.font ? `"${this.c.font}", ` : ""}"Microsoft YaHei", "PingFang SC", "Hiragino Sans", sans-serif`, ch, size, base.w, base.h);
    G.set(key, g);
    if (G.size > 260) { const k0 = G.keys().next().value; this.r.deleteTexture(G.get(k0)); G.delete(k0); }
    return g;
  }
  draw(f) {
    if (this.c.hit > 0) return this.drawPop(f);
    const { t, F } = f, c = this.c, idx = this.current(t);
    if (idx < 0) return;
    f.r.setXf(f.xf(c.depth));
    const voice = c.voice ? Math.max(...c.voice.map((v) => F.hold(v, t, 0.2))) : 0.5;
    const shout = c.shout ? F.hold(c.shout, t, 0.15) : 0;
    const L = this.lines[idx], age = t - L.ts, vis = this.visibleFor(idx);
    // 断电（三帧）在这一句自己的最后 0.1 秒里：visibleFor 最长到下一句开头，下一句通电时这句已经灭了，两句不叠在一处
    if (age >= vis || !this.mine(idx)) return;
    const fr = Math.floor(t * 30), sh = 5 * Math.exp(-age / 0.12) + 7 * shout;
    const P = this.neonLine(f, idx, age, vis - age, (rnd(idx, fr) - 0.5) * sh, (rnd(idx + 1, fr) - 0.5) * sh, shout, voice);
    if (L.sub && P) {   // 译文：细一档（没有外面那圈灯管）、通电时不闪，整句断电那几帧跟着闪灭
      const sa = clamp((age - 0.05) / 0.12);
      if (sa > 0) this.drawLine(f, idx, P.x0, P.y0 + P.h * 0.5 * P.s + c.subSize * 0.55, 1, sa, 1, 0.15, "sub", P.off);
    }
  }
}

// ---------------------------------------------------------------- title card: the song's name (and who made it), at the start and / or the end
// Up from `start` for `hold` seconds, high in the picture (lyrics sit in the middle, the picture and footage blocks
// low, so up there it is in nobody's way even when the singing starts at once); with `tail` it comes again for the
// last seconds, once the last line has been sung, and stays to the end. With no name of its own it shows
// the project's title. Solid (hit > 0): a slab slams in from the left, the name lands on it one character at a time
// (the last one pushes the picture), the credit line slides in under it on a dark strip; the slab rides the kick and
// a row of dashes keeps running along its top, so it is never a still sticker. Glowing (hit 0): the name glowing, a
// line drawn in under it, the credit line below.
class Title {
  constructor(c, ctx) {
    this.c = Object.assign({ text: "", by: "", start: 0.4, hold: 4.5, tail: 0, y: 0.15, size: 120, subSize: 46, maxWidth: 0.82, color: "a", depth: 0.85, stroke: "#14061c", hit: 0 }, c);
    this.r = ctx.r; this.W = ctx.W;
    this.title = ctx.title || (() => "");
    this.lines = (ctx.lyrics || []).filter((L) => Number.isFinite(L.t));
    this.glyphs = new Map();
    this.measure = document.createElement("canvas").getContext("2d");
  }
  dispose() {
    for (const g of this.glyphs.values()) if (g.sil) { this.r.deleteTexture(g.sil); this.r.deleteTexture(g.fill); }
    this.glyphs.clear();
    if (this.rings) { for (const x of this.rings.values()) this.r.deleteTexture(x); this.rings.clear(); }
  }
  fontStr(size, sub) {
    const fam = sub ? this.c.subFont : this.c.font;
    return `${size}px ${fam ? `"${fam}", ` : ""}"Microsoft YaHei", "PingFang SC", "Hiragino Sans", sans-serif`;
  }
  // One character: its face, and its face grown by the dark edge (as the lyrics draw theirs).
  glyph(ch, size, sub) {
    const key = (sub ? "s" : "t") + size + ch;
    let g = this.glyphs.get(key);
    if (g) return g;
    const font = this.fontStr(size, sub), g0 = this.measure;
    g0.font = font;
    const adv = g0.measureText(ch).width, pad = Math.ceil(size * 0.2), w = Math.ceil(adv + pad * 2), h = Math.ceil(size * 1.12 + pad * 2);
    const mk = (edge) => {
      const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
      const q = cv.getContext("2d");
      q.font = font; q.textAlign = "center"; q.textBaseline = "middle"; q.lineJoin = "round"; q.fillStyle = "#fff";
      if (edge) { q.lineWidth = size * 0.16; q.strokeStyle = "#fff"; q.strokeText(ch, w / 2, h / 2); }
      q.fillText(ch, w / 2, h / 2);
      return this.r.texture(cv, true);
    };
    g = { w, h, sil: ch.trim() ? mk(true) : null, fill: ch.trim() ? mk(false) : null };
    this.glyphs.set(key, g);
    return g;
  }
  // The times it is up: [from, to, leaves]; leaves is false for the end card, which runs to the end of the song.
  windows(dur) {
    const c = this.c, L = this.lines, out = [];
    if (c.hold > 0) out.push([c.start, c.start + c.hold, true]);
    if (c.tail > 0 && dur > 0) {
      let a = Math.max(0, dur - c.tail);
      const last = L[L.length - 1];
      if (last) {   // after the last line has had its time (the lyrics' own estimate of it)
        const end = (last.ts ?? last.t) + 2.2 + 0.14 * String(last.text || "").length + 0.2;
        if (end > a && dur - end >= 1.5) a = end;
      }
      out.push([a, dur + 1, false]);
    }
    return out;
  }
  // The name in one row (shrunk to fit), the credit line under it; when each character comes in.
  layout(text, by) {
    const key = text + "\u0001" + by + "\u0001" + this.c.size + "\u0001" + this.c.subSize + "\u0001" + this.c.maxWidth + "\u0001" + this.c.font + "\u0001" + this.c.subFont;
    if (this.lay && this.lay.key === key) return this.lay;
    const c = this.c, g0 = this.measure;
    const row = (s, size, sub, maxW) => {
      const chars = [...s];
      g0.font = this.fontStr(size, sub);
      let advs = chars.map((ch) => g0.measureText(ch).width), w = advs.reduce((x, y) => x + y, 0);
      if (w > maxW) {
        size = Math.max(8, Math.floor(size * maxW / w));
        g0.font = this.fontStr(size, sub);
        advs = chars.map((ch) => g0.measureText(ch).width); w = advs.reduce((x, y) => x + y, 0);
      }
      const g = [];
      let x = -w / 2;
      chars.forEach((ch, i) => { if (ch.trim()) g.push({ ch, x: x + advs[i] / 2 }); x += advs[i]; });
      return { size, w, g };
    };
    const maxW = this.W * c.maxWidth, T = row(text, c.size, false, maxW - c.size * 0.9), B = by ? row(by, c.subSize, true, maxW * 0.8) : null;
    const n = T.g.length, step = Math.min(0.055, 0.45 / Math.max(1, n));   // the whole name is down within half a second
    T.g.forEach((q, i) => (q.at = 0.12 + i * step));
    if (B) { const bs = Math.min(0.03, 0.35 / Math.max(1, B.g.length)); B.g.forEach((q, i) => (q.at = 0.44 + i * bs)); }
    this.lay = { key, T, B, land: 0.12 + Math.max(0, n - 1) * step + 0.09 };
    return this.lay;
  }
  draw(f) {
    const { t, F } = f, c = this.c;
    const text = String(c.text || this.title() || "").trim();
    if (!text) return;
    const win = this.windows(F.duration || 0).find(([a, b]) => t >= a && t < b);
    if (!win) return;
    const [a, b, leaves] = win;
    if (this.keep && !this.keep(a)) return;   // 前后两种画风时：这一回照它出来那一刻所在的段画
    f.r.setXf(f.xf(c.depth));
    const L = this.layout(text, String(c.by || "").trim());
    if (c.hit > 0) this.drawSolid(f, L, t - a, leaves ? smooth01((t - (b - 0.14)) / 0.14) : 0);
    else this.drawGlow(f, L, t - a, leaves ? b - t : 1e9);
  }
  drawSolid(f, L, age, gone) {
    const { W, H, r, pal, t, F } = f, c = this.c, T = L.T, B = L.B, z = T.size;
    if (gone >= 1) return;
    const col = pc(f, c.color), k = solidK(f), ink = hexOf(c.stroke), shadow = shade(col, 0.42).map((x) => x * k);
    const spring = c.kick && F.has(c.kick) ? clamp(kickSpring(F, c.kick, t), -0.45, 1.6) * Math.min(1, c.hit) : 0;
    const tilt = -0.045, ct = Math.cos(tilt), st = Math.sin(tilt), S = 1 + 0.035 * spring;
    const x0 = W / 2, y0 = c.y * H;
    const place = (px, py) => [x0 + px * S * ct - py * S * st, y0 + px * S * st + py * S * ct];
    // the slab: slams in from the left (a little past its length, then back), leaves to the right
    const sw = T.w + z * 0.9, sh = z * 1.32, u = clamp(age / 0.2);
    const lft = -sw / 2 + sw * gone, rgt = -sw / 2 + sw * (u < 1 ? easeOutBack(u) : 1), bw = rgt - lft;
    if (bw > 2) {
      const [cx, cy] = place((lft + rgt) / 2, 0), d = z * 0.07 * S;
      r.quad(r.white, "alpha", cx + d, cy + d * 1.15, bw * S + 12, sh * S + 12, tilt, over(shadow, 1), 0);
      r.quad(r.white, "alpha", cx, cy, bw * S + 12, sh * S + 12, tilt, over(ink, 1), 0);
      r.quad(r.white, "alpha", cx, cy, bw * S, sh * S, tilt, over(col, k), 0);
      // a row of dashes always running along its top
      const dl = z * 0.32, per = dl + z * 0.22, th = Math.max(3, z * 0.045), yy = -sh / 2 + z * 0.13;
      const off = (((t * z * 0.9) % per) + per) % per, dash = over(mixc(pal.hi, col, 0.25), 0.9 * k);
      for (let x = lft - per + off; x < rgt; x += per) {
        const s0 = Math.max(x, lft + z * 0.12), s1 = Math.min(x + dl, rgt - z * 0.12);
        if (s1 - s0 > 1) { const [qx, qy] = place((s0 + s1) / 2, yy); r.quad(r.white, "alpha", qx, qy, (s1 - s0) * S, th * S, tilt, dash, 0); }
      }
    }
    // the name, one character at a time: dropped in from a random lean, popped, settled; then a small hop keeps
    // running along it
    const parts = [];
    T.g.forEach((q, i) => {
      const a = age - q.at;
      if (a <= 0) return;
      let sc = (a < 0.15 ? easeOutBack(a / 0.15) : 1) * (1 + 0.05 * spring), gy = -z * 0.3 * (1 - smooth01(a / 0.09));
      const rot = tilt + (rnd(i * 17 + 3, 7) - 0.5) * 0.7 * (1 - smooth01(a / 0.2)), heat = 1 + 0.9 * Math.exp(-a / 0.08);
      gy -= z * 0.06 * pw(Math.sin(t * 3.1 - i * 0.5), 6) * smooth01((a - 0.3) / 0.3);
      if (gone > 0) { sc *= 1 - gone; gy -= z * 0.45 * gone; }
      if (sc <= 0.01) return;
      const G = this.glyph(q.ch, T.size, false), [x, y] = place(q.x, gy);
      parts.push([G, x, y, G.w * S * sc, G.h * S * sc, rot, [heat, heat, heat, 1], z * 0.05 * S]);
    });
    for (const [G, x, y, w, h, rot, , dd] of parts) r.quad(G.sil, "alpha", x + dd, y + dd * 1.15, w, h, rot, over(shadow, 1), 0);
    for (const [G, x, y, w, h, rot] of parts) r.quad(G.sil, "alpha", x, y, w, h, rot, over(ink, 1), 0);
    for (const [G, x, y, w, h, rot, fill] of parts) r.quad(G.fill, "alpha", x, y, w, h, rot, fill, 0.06);
    const la = age - L.land;   // the last character lands like a blow: a wave from under the name pushes the picture
    if (la > 0 && la < 0.4 && gone <= 0) {
      const [sx, sy, zz] = onScreen(f.xf(c.depth), x0, y0);
      f.post.waves.push({ x: sx, y: sy, r: (60 + la * 1700) * zz, amp: 45 * Math.min(1.5, c.hit) * pw(1 - la / 0.4, 1.6) * smooth01(la / 0.06), w: 110 });
    }
    // the credit line: a dark strip with an edge in the accent colour, sliding in from the right under the slab's end
    if (B) {
      const bz = B.size, bw2 = B.w + bz * 1.1, bh = bz * 1.5, v = 1 - pw(1 - clamp((age - 0.36) / 0.22), 3), al = 1 - gone;
      if (v > 0 && al > 0) {
        const cxl = sw / 2 + z * 0.25 - bw2 / 2 + (1 - v + gone) * (bw2 + z), cyl = sh / 2 + bh * 0.3;
        const [sx, sy] = place(cxl, cyl), dd = bz * 0.08 * S, fc = mixc(pal.hi, pc(f, "c"), 0.35);
        r.quad(r.white, "alpha", sx + dd, sy + dd * 1.15, bw2 * S + 8, bh * S + 8, tilt, over(shadow, al), 0);
        r.quad(r.white, "alpha", sx, sy, bw2 * S + 8, bh * S + 8, tilt, over(pc(f, "c"), k * al), 0);
        r.quad(r.white, "alpha", sx, sy, bw2 * S, bh * S, tilt, over(ink, al), 0);
        for (const q of B.g) {
          const a = age - q.at;
          if (a <= 0) continue;
          const qa = smooth01(a / 0.06) * al, G = this.glyph(q.ch, B.size, true), [x, y] = place(cxl + q.x, cyl);
          r.quad(G.fill, "alpha", x, y, G.w * S, G.h * S, tilt, [fc[0] * qa, fc[1] * qa, fc[2] * qa, qa], 0);
        }
      }
    }
  }
  // 霓虹灯：一块招牌。双线灯管的圆角框先通电（闪两下才稳），歌名一个字一个字通电（亮、暗、亮，刚亮那下过载），作者那行是
  // 框下面一条小灯牌；底鼓让框过载。left 离断电还有几秒：最后三帧照断电那样闪一下就灭（片尾那张一直亮到完）
  drawGlow(f, L, age, left) {
    if (left <= 0) return;
    const { W, H, r, t, F } = f, c = this.c, T = L.T, B = L.B, z = T.size, S = H / 1080, col = pc(f, c.color), rc = pc(f, "b"), acc = pc(f, "c");
    const off = left < 0.1 ? POWER_OFF[Math.floor(left * 30)] ?? 0 : 1, x0 = W / 2, y0 = c.y * H;
    const kick = c.kick && F.has(c.kick) ? Math.min(1.2, F.punch(c.kick, t, 0.1)) : 0;
    const s = (age < 0.16 ? 1.12 - 0.12 * easeOutBack(age / 0.16) : 1) * (1 + 0.02 * kick);
    const fw = (T.w + z * 0.9) * s, fh = z * 1.5 * s, on = powerFlick(age, 9) * off;
    r.quad(r.dot, "alpha", x0, y0, fw * 1.25, fh * 1.7, 0, [0, 0, 0, 0.6 * smooth01(age / 0.05)], 0);   // 招牌后面压暗
    tube(f, rrect(x0, y0, fw, fh, z * 0.32 * s), 3 * S, rc, 0.95 * on, kick, 0.55);
    tube(f, rrect(x0, y0, fw - z * 0.24 * s, fh - z * 0.24 * s, z * 0.2 * s), 1.3 * S, col, 0.8 * on, 0.6 * kick, 0);
    const parts = [];
    for (const q of T.g) {
      const a = age - q.at;
      if (a <= 0) continue;
      const G = this.glyph(q.ch, T.size, false), k = ([1, 0.25, 1][Math.floor(a * 30)] ?? 1) * off;
      parts.push({ G, ring: this.neonRing(q.ch, T.size), x: x0 + q.x * s, y: y0, w: G.w * s, h: G.h * s, vis: 1, k, heat: 1 + 0.9 * Math.exp(-a / 0.08), col, rc });
    }
    neonChars(f, parts);
    const ba = age - 0.44;
    if (B && ba > 0) {   // 作者那行：框下面一条小灯牌，细灯管的圆角框（点缀色），字不带外圈、暗一档
      const bw = B.w + B.size * 1.2, bh = B.size * 1.6, by = y0 + fh / 2 + bh / 2 + z * 0.12, bk = powerFlick(ba, 9) * off;
      r.quad(r.dot, "alpha", x0, by, bw * 1.2, bh * 1.6, 0, [0, 0, 0, 0.5], 0);
      tube(f, rrect(x0, by, bw, bh, bh * 0.3), 1.2 * S, acc, 0.8 * bk, 0, 0.4);
      const bp = [];
      for (const q of B.g) { const G = this.glyph(q.ch, B.size, true); bp.push({ G, ring: null, x: x0 + q.x, y: by, w: G.w, h: G.h, vis: smooth01(ba / 0.1), k: 0.75 * bk, heat: 1, col: rc, rc }); }
      neonChars(f, bp);
    }
  }
  // 霓虹灯：歌名一个字外面那圈灯管的贴图
  neonRing(ch, size) {
    const R = this.rings || (this.rings = new Map()), key = size + ch;
    if (!R.has(key)) { const base = this.glyph(ch, size, false); R.set(key, neonRingTex(this.r, this.fontStr(size, false), ch, size, base.w, base.h)); }
    return R.get(key);
  }
}

// ---------------------------------------------------------------- image block: a picture standing in the scene, lit by it
class ImageBlock {
  constructor(c, ctx) {
    this.c = Object.assign({ x: 0.84, bottom: 1.02, height: 0.66, rim: "a", depth: 0.85, sway: 0.008, hit: 0, from: 0, to: 0, fade: 0.5 }, c);
    const img = ctx.images[this.c.src];
    this.ok = !!img;
    if (!img) return;
    this.tex = ctx.r.texture(img, true);
    const cv = document.createElement("canvas"); cv.width = img.width; cv.height = img.height;
    const g = cv.getContext("2d"); g.drawImage(img, 0, 0); g.globalCompositeOperation = "source-in"; g.fillStyle = "#fff"; g.fillRect(0, 0, cv.width, cv.height);
    this.sil = ctx.r.texture(cv, true);
    this.aspect = img.width / img.height;
    this.r = ctx.r;
    if (this.c.hit > 0) {
      // the silhouette grown outward by a fixed width all round (drawn 28 times on a circle): the sticker's edges
      const pad = Math.ceil(img.height * 0.035), grown = (px) => {
        const o = document.createElement("canvas"); o.width = img.width + pad * 2; o.height = img.height + pad * 2;
        const q = o.getContext("2d");
        for (let k = 0; k < 28; k++) q.drawImage(cv, pad + Math.cos((k / 28) * TAU) * px, pad + Math.sin((k / 28) * TAU) * px);
        q.drawImage(cv, pad, pad);
        return ctx.r.texture(o, true);
      };
      this.rimIn = grown(img.height * 0.012); this.rimOut = grown(img.height * 0.021);
      this.growX = (img.width + pad * 2) / img.width; this.growY = (img.height + pad * 2) / img.height;
    } else {
      // 霓虹灯：顺着图的轮廓两道灯管。轮廓往外长出去两圈、里面那圈挖掉，剩一条带；芯是硬边的带，晕是同一条带模糊过的
      const pad = Math.ceil(img.height * 0.06), hh = img.height, band = (d0, d1, blur) => {
        const o = document.createElement("canvas"); o.width = img.width + pad * 2; o.height = img.height + pad * 2;
        const q = o.getContext("2d"), stamp = (px) => { for (let k = 0; k < 28; k++) q.drawImage(cv, pad + Math.cos((k / 28) * TAU) * px, pad + Math.sin((k / 28) * TAU) * px); q.drawImage(cv, pad, pad); };
        stamp(d1); q.globalCompositeOperation = "destination-out"; stamp(d0);
        if (!blur) return ctx.r.texture(o, true);
        const o2 = document.createElement("canvas"); o2.width = o.width; o2.height = o.height;
        const q2 = o2.getContext("2d"); q2.filter = `blur(${blur}px)`; q2.drawImage(o, 0, 0);
        return ctx.r.texture(o2, true);
      };
      this.neon = [band(hh * 0.03, hh * 0.037, 0), band(hh * 0.03, hh * 0.037, hh * 0.014), band(hh * 0.011, hh * 0.014, 0), band(hh * 0.011, hh * 0.014, hh * 0.008)];
      this.growX = (img.width + pad * 2) / img.width; this.growY = (img.height + pad * 2) / img.height;
    }
  }
  dispose() { if (this.ok) { [this.tex, this.sil, this.rimIn, this.rimOut, ...(this.neon || [])].forEach((x) => x && this.r.deleteTexture(x)); } }
  // 只在 from 到 to 之间出现（0 是一直在），进出照 fade 淡入淡出；容差跟视频块（Panel.visible）一样
  visible(t) {
    const c = this.c;
    return !(c.from > 0 && t < c.from - 0.05) && !(c.to > 0 && t > c.to + 0.05);
  }
  alphaAt(t) {
    const c = this.c;
    if (!(c.from > 0 || c.to > 0)) return 1;
    const fd = Math.max(0.01, c.fade), ain = c.from > 0 ? smooth01((t - c.from) / fd) : 1, aout = c.to > 0 ? smooth01((c.to - t) / fd) : 1;
    return Math.min(ain, aout);
  }
  draw(f) {
    if (!this.ok || !this.visible(f.t)) return;
    const a = this.alphaAt(f.t);   // 灯管、贴纸的边和投影、图本身都乘它
    if (a <= 0.002) return;
    const { r, W, H, t, F } = f, c = this.c, col = pc(f, c.rim);
    const p = c.kick ? Math.min(1.2, F.punch(c.kick, t, 0.1)) : 0;
    let h = c.height * H * (1 + 0.02 * p), w = h * this.aspect;
    let cx = c.x * W, cy = c.bottom * H - h / 2 - 10 * p, rot = Math.sin(t * 0.9) * c.sway;
    if (c.hit > 0 && c.kick) {   // dances to the kick: squash before it lands, stretch up on it, tip left and right in turn
      const s = clamp(kickSpring(F, c.kick, t), -0.45, 1.6) * c.hit, n = F.count(F.events(c.kick), t);
      h = c.height * H * (1 + 0.05 * s); w = c.height * H * this.aspect * (1 - 0.03 * s);
      cy = c.bottom * H - h / 2 - 22 * s; rot += (n % 2 ? 1 : -1) * 0.025 * Math.max(0, s);
    }
    r.setXf(f.xf(c.depth));
    if (c.hit > 0) {   // a sticker: hard shadow, dark edge, light edge, then the picture at its own brightness
      const ew = w * this.growX, eh = h * this.growY, off = h * 0.016, k = solidK(f), lit = 0.9 + 0.1 * f.I;
      r.quad(this.rimOut, "alpha", cx + off, cy + off * 1.2, ew, eh, rot, over(shade(col, 0.55).map((v) => v * k), a), 0);
      r.quad(this.rimOut, "alpha", cx, cy, ew, eh, rot, over(inkOf(f.pal), a), 0);
      r.quad(this.rimIn, "alpha", cx, cy, ew, eh, rot, over(tint(col, 0.82).map((v) => v * (0.9 + 0.1 * f.I)), a), 0);
      r.quad(this.tex, "alpha", cx, cy, w, h, rot, [lit * a, lit * a, lit * a, a], 0);
      return;
    }
    // 霓虹灯：顺着轮廓两道灯管（外面那道轮廓光的颜色、粗，里面那道副色、细），底鼓那下往白里烧，不铺大片的光
    const [oc, og, ic, ig] = this.neon, ew = w * this.growX, eh = h * this.growY, k = 0.8 + 0.2 * f.I, hot = Math.min(1.5, 0.6 * p + f.surge), cb = pc(f, "b");
    r.quad(og, "add", cx, cy, ew, eh, rot, add(col, 0.45 * k * (1 + 0.3 * hot) * a), 0.5);
    r.quad(oc, "add", cx, cy, ew, eh, rot, add(mixc(col, WHITE, 0.55 + 0.3 * Math.min(1, hot)), k * (1 + 0.25 * hot) * a), 0.6);
    r.quad(ig, "add", cx, cy, ew, eh, rot, add(cb, 0.3 * k * (1 + 0.3 * hot) * a), 0.5);
    r.quad(ic, "add", cx, cy, ew, eh, rot, add(mixc(cb, WHITE, 0.45), 0.8 * k * (1 + 0.2 * hot) * a), 0.6);
    const lit = 0.6 + 0.4 * f.I;   // 图本身是一大片，不跟底鼓变亮（劲在灯管上）
    r.quad(this.tex, "alpha", cx, cy, w, h, rot, [lit * a, lit * a, lit * a, a], 0);
  }
}

// ---------------------------------------------------------------- panel block: a framed screen for footage (or a keyboard stand-in)
class Panel {
  constructor(c, ctx) {
    this.c = Object.assign({ x: 0.2, y: 0.8, w: 0.33, h: 0.17, color: "b", depth: 0.8, lo: 36, hi: 96, tracks: [], label: "",
      from: 0, to: 0, fade: 0.5, focusTo: 0, focusX: 0.5, focusY: 0.77, focusW: 0.62, focusH: 0.36 }, c);
    this.video = this.c.src ? ctx.videos[this.c.src] : null;
    this.vtex = null;
    this.r = ctx.r;
    if (this.c.label) {
      const cv = document.createElement("canvas"); cv.width = 520; cv.height = 64;
      const g = cv.getContext("2d"); g.font = `34px "${this.c.labelFont || "sans-serif"}"`; g.fillStyle = "#fff"; g.textBaseline = "middle"; g.fillText(this.c.label, 8, 32);
      this.labelTex = ctx.r.texture(cv, true);
    }
    const white = [];
    for (let m = this.c.lo; m <= this.c.hi; m++) if (![1, 3, 6, 8, 10].includes(m % 12)) white.push(m);
    this.white = white;
  }
  dispose() {
    if (this.labelTex) this.r.deleteTexture(this.labelTex);
    if (this.vtex) this.r.deleteTexture(this.vtex);
  }
  keyRect(m, x0, y0, w, h) {
    const nW = this.white.length, kw = w / nW;
    const isBlack = [1, 3, 6, 8, 10].includes(m % 12);
    if (!isBlack) { const i = this.white.indexOf(m); return [x0 + kw * (i + 0.5), y0 + h / 2, kw * 0.9, h * 0.96, false]; }
    const i = this.white.indexOf(m - 1);
    return [x0 + kw * (i + 1), y0 + h * 0.31, kw * 0.6, h * 0.6, true];
  }
  // Shown only between `from` and `to` (0 = to the end), fading in and out; from `from` (or the start) until `focusTo`
  // it sits big in the lower half (under the lyrics), then slides back to its own place over the last 0.6 s before focusTo.
  visible(t) {
    const c = this.c;
    return !(c.from > 0 && t < c.from - 0.05) && !(c.to > 0 && t > c.to + 0.05);
  }
  // Where the block sits at time t, in pixels, before the kick bounce: what draw() puts on screen and what the editor's
  // selection box follows. mode: "own" at x/y/w/h, "focus" sitting big at focusX/Y/W/H, "slide" in the 0.6 s sliding
  // back between the two; sc is the grow-in / shrink-out scale already in w and h.
  place(t, W, H) {
    const c = this.c;
    let cx = c.x * W, cy = c.y * H, w = c.w * W, h = c.h * H, a = 1, sc = 1, mode = "own";
    if (c.focusTo > 0) {   // a block that's there from the start sits big from 0 s
      const m = smooth01((t - (c.focusTo - 0.6)) / 0.6), lerp = (u, v) => u + (v - u) * m;   // m: 0 big, 1 back in place
      cx = lerp(c.focusX * W, cx); cy = lerp(c.focusY * H, cy); w = lerp(c.focusW * W, w); h = lerp(c.focusH * H, h);
      mode = m <= 0 ? "focus" : m >= 1 ? "own" : "slide";
    }
    if (c.from > 0 || c.to > 0) {
      const fd = Math.max(0.01, c.fade), ain = c.from > 0 ? smooth01((t - c.from) / fd) : 1, aout = c.to > 0 ? smooth01((c.to - t) / fd) : 1;
      a = Math.min(ain, aout);
      sc = (0.86 + 0.14 * easeOutBack(clamp(ain))) * (0.92 + 0.08 * aout);
      w *= sc; h *= sc;
    }
    return { cx, cy, w, h, a, sc, mode };
  }
  draw(f) {
    const { r, W, H, t, F, pal } = f, c = this.c, col = pc(f, c.color);
    if (!this.visible(t)) return;
    let { cx, cy, w, h, a } = this.place(t, W, H);
    if (a <= 0.002) return;
    const p = c.kick ? Math.min(1.2, F.punch(c.kick, t, 0.1)) : 0;
    if (c.hit > 0 && c.kick) {   // bounces on the kick like the picture block
      const s = clamp(kickSpring(F, c.kick, t), -0.45, 1.6) * c.hit;
      cy -= 12 * s; w *= 1 + 0.025 * s; h *= 1 + 0.04 * s;
    }
    r.setXf(f.xf(c.depth));
    const solidFrame = c.hit > 0;
    if (solidFrame) {   // a card: hard shadow, dark edge, a solid frame in the block's colour
      const k = solidK(f), fw = Math.max(6, h * 0.022), off = Math.max(8, h * 0.035);
      r.quad(r.white, "alpha", cx + off, cy + off * 1.2, w + fw * 2 + 10, h + fw * 2 + 10, 0, over(shade(col, 0.6).map((v) => v * k), a), 0);
      r.quad(r.white, "alpha", cx, cy, w + fw * 2 + 10, h + fw * 2 + 10, 0, over(inkOf(pal), a), 0);
      r.quad(r.white, "alpha", cx, cy, w + fw * 2, h + fw * 2, 0, over(col.map((v) => v * k), a), 0);
      r.quad(r.white, "alpha", cx, cy, w + 6, h + 6, 0, over(inkOf(pal), a), 0);
      r.quad(r.white, "alpha", cx, cy, w, h, 0, over(shade(col, 0.9), a), 0);
    } else {   // 霓虹灯：框里压暗（不铺大片的光）
      r.quad(r.white, "alpha", cx, cy, w, h, 0, over([0.02, 0.02, 0.05], 0.82 * a), 0);
    }
    if (this.video && this.video.readyState >= 2) {
      this.vtex = r.texture(this.video, false, this.vtex);
      // fill the frame keeping the footage's shape: crop the sides or the top and bottom, never stretch
      const bw = w - 8, bh = h - 8, va = (this.video.videoWidth || 16) / (this.video.videoHeight || 9), ba = bw / bh;
      const uw = va > ba ? ba / va : 1, vh = va > ba ? 1 : va / ba;
      r.quad(this.vtex, "alpha", cx, cy, bw, bh, 0, [a, a, a, a], 0.05, [(1 - uw) / 2, (1 - vh) / 2, (1 + uw) / 2, (1 + vh) / 2]);
    } else {
      const kx = cx - w / 2 + 14, ky = cy - h / 2 + h * 0.3, kw = w - 28, kh = h * 0.62;
      const active = new Map();
      c.tracks.forEach((tr, ti) => {
        for (const e of F.between(F.events(tr), t - 4, t)) {
          if (t > e.t + Math.max(e.len, 0.12)) continue;
          let m = e.p;
          if (m == null) continue;
          while (m < c.lo) m += 12;
          while (m > c.hi) m -= 12;
          active.set(m, Math.max(active.get(m) || 0, Math.exp(-(t - e.t) / 0.25) * 0.6 + 0.6));
        }
      });
      for (const pass of [false, true]) {
        for (let m = c.lo; m <= c.hi; m++) {
          const [x, y, kw2, kh2, black] = this.keyRect(m, kx, ky, kw, kh);
          if (black !== pass) continue;
          const on = active.get(m) || 0;
          const base = black ? [0.05, 0.05, 0.07] : [0.75, 0.76, 0.82];
          r.quad(r.white, "alpha", x, y, kw2, kh2, 0, over(mixc(base, mixc(pal.hi, col, 0.5), clamp(on)), a), 0);
          if (on > 0 && !solidFrame) r.quad(r.dot, "add", x, y - kh2 * 0.2, kw2 * 3, kh2 * 1.4, 0, add(col, 0.8 * on * a), 1);
        }
      }
      if (this.labelTex) r.quad(this.labelTex, "alpha", cx - w / 2 + 14 + 130, cy - h / 2 + 30, 260, 32, 0, [0.85 * a, 0.85 * a, 0.85 * a, 0.85 * a], 0);
    }
    if (solidFrame) return;
    // 霓虹灯：双线灯管的框（外面一道这块的颜色、粗，里面一道主色、细），底鼓那下过载
    const S = H / 1080;
    tube(f, rrect(cx, cy, w + 32 * S, h + 32 * S, 16 * S), 3 * S, col, 0.95 * a, 0.6 * p, 0.5);
    tube(f, rrect(cx, cy, w + 8 * S, h + 8 * S, 6 * S), 1.2 * S, pc(f, "a"), 0.8 * a, 0.4 * p, 0);
  }
}

export const TYPES = {
  camera: Camera, sky: Sky, floor: Floor, ring: Ring, stars: Stars, beams: Beams, lightning: Lightning,
  sparks: Sparks, glints: Glints, impact: Impact, beep: Beep, glitch: Glitch, lyrics: Lyrics, title: Title, image: ImageBlock, panel: Panel,
};
