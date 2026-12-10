// SPDX-License-Identifier: GPL-3.0-or-later
// The scene: builds a project's elements and draws frame t.
// Shared by the render page (export, shots) and the editor.
import { Renderer } from "./engine.js";
import { Features } from "./features.js";
import { TYPES, LYRIC_SNAP } from "./elements.js";
import { WIPES } from "./wipes.js";
import { LOOKS, EFFECTS } from "./schema.js";
export { WIPES };

export const hex = (h) => { const n = parseInt(String(h).replace("#", ""), 16) || 0; return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };
const smooth = (a, b, x) => { const u = Math.max(0, Math.min(1, (x - a) / (b - a))); return u * u * (3 - 2 * u); };
// 两种画风各自带的后期和整屏明暗（schema.js 的 LOOKS）：一段挑的画风跟整首不一样时，那段用这套
const LOOK_OWN = Object.fromEntries(LOOKS.map((l) => [l[0], l[3]]));
// 歌词、歌名卡：一句（歌名卡是一回）从出来到退场用同一种画风画完，照它出来后 LYRIC_SNAP 秒（歌词对齐找音的范围）那一刻
// 所在的段：段头多半正好压在一句开头，歌词对齐到音以后常早几毫秒，转场的缝也在段头前就动了，这样出来的那句算新一段的
const PER_LINE = new Set(["lyrics", "title"]);
// 能在段上换样子的效果种类：schema 里带「样子」（kind: "style"）参数的，种类 → 那个参数。歌词、歌名卡没有样子
export const STYLE_KINDS = Object.fromEntries(Object.entries(EFFECTS).flatMap(([type, E]) => {
  const p = E.params.find((q) => q.kind === "style");
  return p && !PER_LINE.has(type) ? [[type, p]] : [];
}));
const mixPost = (a, b, k) => Object.fromEntries(Object.entries(b).map(([key, v]) => [key, typeof v === "number" && typeof a[key] === "number" ? a[key] + (v - a[key]) * k : v]));

export const DEFAULT_PALETTE = { bg: "#08060f", a: "#ff4f9a", b: "#4fd8ff", c: "#ffd166", hi: "#ffffff" };
export const DEFAULT_POST = { bloom: 1.0, exposure: 1.0, chroma: 0.6, vignette: 0.55, grain: 0.03 };

// A section's shot (镜头): how the whole scene is framed while that section plays, so a song is not one composition
// from start to end. Each is [zoom, x, y, turn in degrees] or a pair of those (start of the section -> its end, a slow
// move). Zoom and the x / y shift (fractions of the picture) act like a camera moving in: near layers grow and slide
// more than far ones. The turn rolls every layer alike. Lyrics and the picture / footage blocks keep their place and
// size (they only lean with the turn), so they stay readable.
export const SHOTS = {
  near: [1.35, 0, 0.02, 0],
  close: [1.9, 0, 0.05, 0],
  up: [1.3, 0, 0.2, 0],
  down: [1.4, 0, -0.18, 0],
  left: [1.25, -0.03, 0, -5.5],
  right: [1.25, 0.03, 0, 5.5],
  push: [[1, 0, 0, 0], [1.5, 0, 0.03, 0]],
  pull: [[1.6, 0, 0.04, 0], [1.05, 0, 0, 0]],
  roll: [[1.25, 0, 0, -4], [1.25, 0, 0, 4]],
};
const REST = [1, 0, 0, 0];
const lerp4 = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
const outCubic = (u) => 1 - Math.pow(1 - Math.max(0, Math.min(1, u)), 3);
const outBack = (u) => { const x = Math.max(0, Math.min(1, u)) - 1; return 1 + 2.2 * x * x * x + 1.2 * x * x; };
// The pose of shot `id` at progress u (0..1) through its section.
function shotPose(id, u) {
  const s = SHOTS[id];
  if (!s) return REST;
  return Array.isArray(s[0]) ? lerp4(s[0], s[1], u) : s;
}

export async function loadImage(url) {
  // onload, not decode(): decode() can stall for seconds while the page is in the background
  const img = new Image();
  await new Promise((ok, bad) => { img.onload = ok; img.onerror = () => bad(new Error("image " + url)); img.src = url; });
  return img;
}
export async function loadVideo(url) {
  const v = document.createElement("video");
  v.src = url; v.muted = true; v.playsInline = true; v.preload = "auto";
  await new Promise((ok, bad) => { v.onloadeddata = ok; v.onerror = () => bad(new Error("video " + url)); });
  return v;
}
export async function loadFonts(project) {
  for (const f of project.fonts || []) {
    if (!f.file || [...document.fonts].some((x) => x.family === f.family)) continue;
    try { const ff = new FontFace(f.family, `url(${f.file})`); await ff.load(); document.fonts.add(ff); }
    catch (e) { console.warn("font", f.family, e); }
  }
}
// Images and videos the elements point at, plus the lyric lines.
export async function loadAssets(project, have = { images: {}, videos: {} }) {
  const images = have.images, videos = have.videos;
  for (const el of project.elements || []) {
    try {
      if (el.type === "image" && el.src && !images[el.src]) images[el.src] = await loadImage(el.src);
      if (el.type === "panel" && el.src && !videos[el.src]) videos[el.src] = await loadVideo(el.src);
    } catch (e) { console.warn(e); }
  }
  let lyrics = [];
  if (project.lyrics) {
    try { lyrics = await (await fetch(project.lyrics)).json(); } catch (e) { console.warn("lyrics", e); }
  }
  return { images, videos, lyrics };
}

export class Scene {
  constructor(project, features, assets, canvas, onError = () => {}) {
    this.P = project;
    this.W = project.width || 1920; this.H = project.height || 1080;
    this.fps = project.fps || 30;
    this.onError = onError;
    this.F = new Features(features);
    this.r = new Renderer(canvas, this.W, this.H);
    this.assets = assets;
    this.ctx = { r: this.r, F: this.F, W: this.W, H: this.H, images: assets.images, videos: assets.videos, lyrics: assets.lyrics,
      title: () => this.P.title || "" };   // the song's name as it is now (the title card shows it unless it has its own)
    this.camera = null;
    this.elements = [];
    this.inst = null;   // 每样效果建好的几个（照哪种画风、换成哪个样子各一个，只建段上用得到的），见 syncLines
    // The editor's 单看: null draws everything; { els: Set of element indices, cam, pump } draws only those. Only the
    // editor sets it — the export page builds its own Scene from the saved project, so a video is always the whole.
    this.view = null;
    this.applyGlobals();
    this.rebuildAll();
    this.duration = this.F.duration;
  }

  // Palettes, sections, post: cheap, re-read whenever they change.
  applyGlobals() {
    const P = this.P;
    const pals = P.palettes && P.palettes.length ? P.palettes : [DEFAULT_PALETTE];
    this.palettes = pals.map((p) => Object.fromEntries(Object.entries({ ...DEFAULT_PALETTE, ...p }).map(([k, v]) => [k, hex(v)])));
    this.sections = (P.sections && P.sections.length ? P.sections : [{ t: 0, palette: 0 }]).slice().sort((a, b) => a.t - b.t);
    this.post0 = Object.assign({}, DEFAULT_POST, P.post || {});
    this.hasWipes = this.sections.some((x, i) => i > 0 && WIPES[x.wipe]);
    this.hasShots = this.hasWipes || this.sections.some((x) => SHOTS[x.shot]);
    // How long a new section takes to change colour. The glowing-line look drifts over (0.6 s); with the solid look or
    // with shots a section lands like a cut, and a slow mix of two flat colours is a moment of grey in between.
    this.palFade = P.palFade ?? (P.look === "pop" || this.hasShots ? 0.12 : 0.6);
    this.sectionLooks();
  }

  // 每段的画风（sections[i].look）：从写了的那段起换成那种，一直用到下一个写了的段；前面都没写的段跟整首（null）。
  // keys[i]：这段照哪种画风建效果，"pop" 是没写打击感的照 1 画，"neon" 照 0 画（项目画风写 pop 的整首是 pop，别的是 neon）。
  // 每段的样子（sections[i].style，{种类: 样子 id 或 "own"}）：一种一种接着前面，写了的那种从这段起照它画，"own" 回到每样
  // 效果自己设置里的；认不得的种类、id 当没写。secStyle[i] 是第 i 段接着下来的那张表
  sectionLooks() {
    let cur = null;
    this.secLook = this.sections.map((s) => (cur = LOOK_OWN[s.look] ? s.look : cur));
    this.baseKey = this.P.look === "pop" ? "pop" : "neon";
    this.keys = this.secLook.map((l) => l || this.baseKey);
    this.altKey = this.keys.find((k) => k !== this.baseKey) || null;
    const carry = {};
    this.secStyle = this.sections.map((s) => {
      for (const [type, v] of Object.entries((s && s.style) || {})) {
        const p = STYLE_KINDS[type];
        if (p && (v === "own" || p.options.some((o) => o[0] === v))) carry[type] = v;
      }
      return { ...carry };
    });
    if (this.built) this.syncLines();
  }
  // 整首的画风：项目写的，没写的照 popish
  wholeLook() { return LOOK_OWN[this.P.look] ? this.P.look : Scene.popish(this.P) ? "pop" : "neon"; }
  lookAt(i) { return this.secLook[i] || this.wholeLook(); }
  // 段 i 换了画风进来（效果那套或画风跟前一段不一样）
  turns(i) { return i > 0 && (this.keys[i] !== this.keys[i - 1] || this.lookAt(i) !== this.lookAt(i - 1)); }
  // 段 i 的画面那几样（光晕、色差、暗角、颗粒、光晕散多远）和整屏明暗多大：画风跟整首一样用项目自己写的（没写的照默认），
  // 不一样用那种画风自带的
  postOf(i) {
    const L = this.secLook[i];
    if (!L || L === this.wholeLook()) return { ...this.post0, tail: this.post0.tail ?? this.tailDef() };
    return { ...this.post0, ...LOOK_OWN[L].post };
  }
  pumpOf(i) {
    const L = this.secLook[i];
    if (!L || L === this.wholeLook()) return (this.P.pump && this.P.pump.amount) ?? this.pumpDef();
    return LOOK_OWN[L].pump;
  }
  keyAt(t) { return this.keys[this.sectionAt(t)]; }
  // 效果 c 在画风 key、样子表 styles 下建成哪一个：key + "|" + 换成的样子（跟它自己设置里的一样就空着）；关着的是 ""
  idOf(c, key, styles) {
    if (!c || c.off) return "";
    const p = STYLE_KINDS[c.type], v = p ? styles[c.type] : null;
    return key + "|" + (v && v !== "own" && v !== (c.style || p.def) ? v : "");
  }
  // 每段的阵容：每样效果照哪种画风、哪个样子画（lineOf[i] = { key, ids, set }，set[j] 是第 j 样建好的那个）。每样效果画法都
  // 一样的段共用一份；每样效果只建段上用得到的那几个，阵容之间画法一样的共用同一个。整首那套（整首的画风、效果自己的样子）
  // 一直建着，就是 elements。没写过画风、样子的项目只有整首那一份，只写了画风的是原来的两套
  syncLines() {
    const els = this.P.elements || [], lines = new Map();
    if (!this.inst || this.inst.length !== els.length) {   // 效果整张换了（挑效果的预览）：全建
      for (const m of this.inst || []) for (const e of m.values()) this.dispose(e);
      this.inst = els.map(() => new Map());
    }
    this.lineOf = this.sections.map((s, i) => {
      const ids = els.map((c) => this.idOf(c, this.keys[i], this.secStyle[i]));
      const sig = this.keys[i] + "#" + ids.join(",");
      if (!lines.has(sig)) lines.set(sig, { key: this.keys[i], ids });
      return lines.get(sig);
    });
    const base = els.map((c) => this.idOf(c, this.baseKey, {}));
    const want = base.map((id) => new Set([id]));
    for (const L of lines.values()) L.ids.forEach((id, j) => want[j].add(id));
    this.inst.forEach((m, j) => { for (const [id, e] of m) if (!want[j].has(id)) { this.dispose(e); m.delete(id); } });
    // 先建整首那套、再建别的，跟原来先整首、再另一种画风一个次序
    const build = (j, id) => { if (!this.inst[j].has(id)) { const [key, style] = id.split("|"); this.inst[j].set(id, id ? this.make(els[j], key, style) : null); } };
    base.forEach((id, j) => build(j, id));
    want.forEach((ids, j) => { for (const id of ids) build(j, id); });
    const pick = (ids) => ids.map((id, j) => this.inst[j].get(id) || null);
    this.elements = pick(base);
    this.lines = [...lines.values()];
    for (const L of this.lines) L.set = pick(L.ids);
    this.syncAA();
  }
  // 段 i 换了样子进来：有哪样效果的样子跟前一段不一样（只看样子，画风换没换是 turns）
  restyles(i) {
    if (!(i > 0) || !this.lineOf) return false;
    const a = this.lineOf[i - 1].ids, b = this.lineOf[i].ids, sty = (id) => id.slice(id.indexOf("|") + 1);
    return b.some((id, j) => sty(id) !== sty(a[j]));
  }
  // 效果 c 在第 i 段照哪个样子画（不能换样子的是 null）
  styleIn(i, c) {
    const p = c && STYLE_KINDS[c.type];
    if (!p) return null;
    const v = (this.secStyle[i] || {})[c.type];
    return v && v !== "own" ? v : c.style || p.def;
  }
  // 编辑器加、删、挪效果（P.elements 已经改好了）：阵容跟着重排
  insertEl(at) { this.inst.splice(at, 0, new Map()); this.syncLines(); }
  removeEl(i) { for (const e of this.inst[i].values()) this.dispose(e); this.inst.splice(i, 1); this.syncLines(); }
  moveEl(from, to) { const [m] = this.inst.splice(from, 1); this.inst.splice(to, 0, m); this.syncLines(); }

  // The project's look (画风): "pop" draws everything solid (打击感 1) unless an element says otherwise; without it
  // an element with no 打击感 of its own is the glowing-line drawing it always was.
  hitOf(c) { return c.hit ?? (this.P.look === "pop" ? 1 : 0); }
  // 几样「没写时跟画风走」的默认共用这一个判断：这张画按漫画块算还是霓虹灯算。画风 pop 是漫画块、neon 是霓虹灯；没写画风的，
  // 有哪样效果写了打击感（没关着、大于 0）按漫画块（「不写画风、每样打击感 1」的项目照原来那样），一样都没写的就是霓虹灯
  static popish(P) {
    if (P.look === "pop") return true;
    if (P.look === "neon") return false;
    return (P.elements || []).some((c) => c && !c.off && c.hit > 0);
  }
  // 光晕散多远（post.tail）没写时：漫画块 1，霓虹灯 0.5
  tailDef() { return Scene.popish(this.P) ? 1 : 0.5; }
  // 整屏明暗多大（pump.amount）没写时：漫画块 0.09，霓虹灯 0.03（灯管本来顶着白，每下底鼓整屏提亮 9% 就成了闪）
  pumpDef() { return Scene.popish(this.P) ? 0.09 : 0.03; }
  shown(i) { return !this.view || this.view.els.has(i); }
  // One element, at its 不透明度 (opacity: every vertex colour scaled, so glowing lines fade exactly like a layer's opacity).
  drawEl(i, f, E = this.elements) { this.drawOne(E[i], i, f); }
  drawOne(e, i, f) {
    if (!e || !this.shown(i)) return;
    const o = e.c ? e.c.opacity : null;
    if (o == null || o >= 1) return e.draw(f);
    this.r.fade = Math.max(0, o);
    try { e.draw(f); } finally { this.r.fade = 1; }
  }
  // 第 i 样照阵容 E 画；有段换了画风时歌词、歌名卡两种画风都画（各画自己那几句，keep 管）
  drawAt(i, f, E) {
    if (this.altKey && PER_LINE.has(this.P.elements[i] && this.P.elements[i].type)) { this.drawOne(this.elements[i], i, f); this.drawOne(this.inst[i].get(this.altKey + "|"), i, f); }
    else this.drawOne(E[i], i, f);
  }
  // key：照哪种画风建（"pop" 没写打击感的照 1 画，"neon" 照 0 画）；style：换成哪个样子，空着是效果自己的
  make(c, key = this.baseKey, style = "") {
    if (!c || c.off) return null;
    const T = TYPES[c.type];
    if (!T) { this.onError("unknown element " + c.type); return null; }
    if (c.hit == null && key === "pop") c = { ...c, hit: 1 };
    if (style) c = { ...c, style };
    try {
      const e = new T(c, this.ctx);
      // 这一句（这一回）归不归这种画风画：整首只有一种画风时全画
      if (PER_LINE.has(c.type)) e.keep = (t0) => !this.altKey || this.keyAt(t0 + LYRIC_SNAP) === key;
      return e;
    } catch (e) { this.onError(`element ${c.type}: ${e.stack || e}`); return null; }
  }
  // Solid shapes need their edges antialiased; glowing lines are soft already, and a project with none of the solid
  // drawings renders exactly as before. 有段换成漫画块的，那几段里没写打击感的也是实心（换样子不换实心不实心）
  syncAA() {
    const solid = (c) => this.hitOf(c) > 0 || (this.altKey === "pop" && c.hit == null);
    this.r.setMsaa((this.P.elements || []).some((c) => c && !c.off && solid(c)) ? 4 : 0);
  }
  dispose(e) { if (e && e.dispose) e.dispose(); }

  rebuildAll() {
    this.dispose(this.camera);
    for (const m of this.inst || []) for (const e of m.values()) this.dispose(e);
    this.inst = (this.P.elements || []).map(() => new Map());
    this.camera = this.P.camera ? new TYPES.camera(this.P.camera, this.ctx) : null;
    this.built = true;
    this.syncLines();
  }
  rebuild(i) {
    for (const e of this.inst[i].values()) this.dispose(e);
    this.inst[i] = new Map();
    this.syncLines();
  }
  rebuildCamera() { this.camera = this.P.camera ? new TYPES.camera(this.P.camera, this.ctx) : null; }
  setFeatures(json) {
    this.F = new Features(json); this.ctx.F = this.F; this.duration = this.F.duration;
    this.rebuildAll();
  }
  setLyrics(lines) { this.assets.lyrics = lines; this.ctx.lyrics = lines; }

  sectionAt(t) {
    const S = this.sections;
    let i = 0;
    while (i + 1 < S.length && S[i + 1].t <= t) i++;
    return i;
  }
  palAt(t) {
    const S = this.sections, i = this.sectionAt(t), n = this.palettes.length;
    const cur = this.palettes[(S[i].palette || 0) % n];
    const prev = i > 0 ? this.palettes[(S[i - 1].palette || 0) % n] : cur;
    // a wipe changes the colours itself; 不带转场换了画风的段，段头直接换，颜色照快的那档
    const k = i > 0 && WIPES[S[i].wipe] ? 1 : smooth(0, this.turns(i) ? Math.min(this.palFade, 0.12) : this.palFade, t - S[i].t);
    const out = {};
    for (const key of Object.keys(cur)) out[key] = prev[key] ? prev[key].map((v, j) => v + (cur[key][j] - v) * k) : cur[key];
    return out;
  }

  // The shot at time t: the section's own, reached from the previous section's in a quick move (0.32 s, the zoom
  // going a little past and settling, so a new section lands like a cut with a punch).
  shotAt(t) {
    const S = this.sections, i = this.sectionAt(t);
    const cur = this.poseOf(i, t);
    const u = (t - S[i].t) / 0.32;
    if (i === 0 || u >= 1 || WIPES[S[i].wipe]) return cur;
    const prev = shotPose(S[i - 1].shot, 1), k = outCubic(u), kz = outBack(u);
    return [prev[0] + (cur[0] - prev[0]) * kz, prev[1] + (cur[1] - prev[1]) * k, prev[2] + (cur[2] - prev[2]) * k, prev[3] + (cur[3] - prev[3]) * k];
  }

  // The shot of section i at time t (t may run a little past either end of the section while a wipe is going on).
  // A section that comes in with a wipe arrives a touch closer and settles.
  poseOf(i, t) {
    const S = this.sections, end = i + 1 < S.length ? S[i + 1].t : this.duration || S[i].t + 1;
    const p = shotPose(S[i].shot, (t - S[i].t) / Math.max(0.01, end - S[i].t));
    const w = i > 0 && WIPES[S[i].wipe];
    if (!w) return p;
    return [p[0] * (1 + 0.045 * (1 - outCubic((t - (S[i].t - w.lead)) / 0.45))), p[1], p[2], p[3]];
  }

  // The wipe going on at time t, if any: the section it leads into (j) and how far along it is (p, 0..1).
  wipeAt(t) {
    const S = this.sections, i = this.sectionAt(t);
    for (const j of [i + 1, i]) {
      const w = j > 0 && j < S.length ? WIPES[S[j].wipe] : null;
      if (!w) continue;
      const u = (t - (S[j].t - w.lead)) / w.dur;
      if (u > 0 && u < 1) return { j, w, p: w.ease(u), u };
    }
    return null;
  }

  // A frame in the middle of a wipe: outside the moving shape the scene is drawn as the section before (its colours,
  // its shot), inside it as the new section, and the strips of the wipe ride on the seam. Lyrics and the picture /
  // footage blocks (the last things in the list) are drawn once, on top: a line that lands on the cut is never cut.
  // 两边阵容不一样（split：换了画风或样子）：缝外面照前一段的阵容画、里面照这一段的；前一段那份的 pre 也算，layout 各用
  // 各的，它往镜头、后期里推的丢掉。图片块、视频块也跟着缝分两边画，歌词、歌名卡照旧只画一遍、压在最上面
  drawWipe(f, wipe, frame, split) {
    const { j, p, w } = wipe, S = this.sections, r = this.r, n = this.palettes.length, W = this.W, H = this.H;
    const EB = this.lineOf[j].set, EA = split ? this.lineOf[j - 1].set : EB;
    const palA = this.palettes[(S[j - 1].palette || 0) % n], palB = this.palettes[(S[j].palette || 0) % n];
    let layoutA = f.layout;
    if (split) {
      layoutA = {};
      const pre = frame(palA, this.poseOf(j - 1, f.t), { ...f.post, waves: [] }, layoutA, { ...f.cam });
      for (let i = 0; i < EA.length; i++) if (EA[i] && EA[i].pre && this.shown(i)) EA[i].pre(pre);
    }
    const A = frame(palA, this.poseOf(j - 1, f.t), { ...f.post, waves: [] }, layoutA);   // what the old part pushes at the picture is dropped
    const B = frame(palB, this.poseOf(j, f.t), f.post, f.layout);
    let hud = EB.length;
    while (hud > 0 && (!EB[hud - 1] || (EB[hud - 1].c && EB[hud - 1].c.depth >= 0.78))) hud--;
    const inPart = (i) => i < hud || (split && !PER_LINE.has(this.P.elements[i] && this.P.elements[i].type));
    r.begin(palA.bg);
    r.split();
    w.mask(r, p, W, H);
    r.part(0);
    for (let i = 0; i < EB.length; i++) if (inPart(i)) this.drawAt(i, A, EA);
    r.part(1);
    r.setXf(null);
    r.quad(r.white, "alpha", W / 2, H / 2, W, H, 0, [palB.bg[0], palB.bg[1], palB.bg[2], 1], 0);
    for (let i = 0; i < EB.length; i++) if (inPart(i)) this.drawAt(i, B, EB);
    r.part(null);
    r.setXf(null);
    // 缝上的边照换进来的那段：漫画块是实心带黑边的带子；霓虹灯是两根灯管，最后三帧断电（离走完还有几秒）
    if (this.keys[j] === "pop") w.trim(r, p, W, H, { a: palB.a, b: palB.b, hi: palB.hi, ink: palB.bg.map((v) => v * 0.3) });
    else w.neon(f, p, W, H, { a: palB.a, b: palB.b }, (1 - wipe.u) * w.dur);
    for (let i = 0; i < EB.length; i++) if (!inPart(i)) this.drawAt(i, f, EB);
  }

  render(t) {
    const W = this.W, H = this.H;
    const pal = this.palAt(t);
    const shot = this.hasShots ? this.shotAt(t) : null;
    const I = smooth(0.12, 0.75, this.F.mixAt("energy", t));
    const cam = { zoom: 1, shake: 0, rot: 0, x: 0, y: 0 };
    // 这一刻照哪段的阵容画：转场里是换进来的那段。转场两边画风不一样时，画面那几样和整屏明暗照缝走到哪混过去（只换样子的不动）
    const wipe = this.hasWipes ? this.wipeAt(t) : null, k = wipe ? wipe.j : this.sectionAt(t);
    const split = !!wipe && this.lineOf[k] !== this.lineOf[k - 1];
    let own = this.postOf(k), amount = this.pumpOf(k);
    if (wipe && this.turns(k)) { const a = this.pumpOf(k - 1); own = mixPost(this.postOf(k - 1), own, wipe.p); amount = a + (amount - a) * wipe.p; }
    const post = { ...own, flash: 0, flashCol: pal.hi, time: t, glitch: 0, glitchSeed: 0, waves: [] };
    // 全场一起过载（霓虹灯：每根灯管的过载都加上它）：平时 0，重击在 pre 里写；转场那一帧画两遍也是同一个数
    // 接触不良（霓虹灯）：重击过后、撕画面那几帧，抽一些灯管这一帧变暗或断电（几条 { hit, k }，平时 null），同样两遍共用
    const live = { surge: 0, fault: null };
    // One way of drawing this moment: its colours and its shot (a wipe draws the scene two ways in one frame).
    // cam：转场里前一段那套的 pre 推的镜头记在一份抄的上面，丢掉
    const cam0 = cam;
    const frame = (pal, shot, post, layout, cam = cam0) => {
      // a rolled picture must still cover the frame: every scene layer is scaled up just enough for its corners
      const turn = shot ? (shot[3] * Math.PI) / 180 : 0, cover = shot ? Math.cos(Math.abs(turn)) + (W / H) * Math.sin(Math.abs(turn)) : 1;
      const cache = new Map();
      return {
        r: this.r, t, F: this.F, W, H, pal, I, cam, post, layout,
        get surge() { return live.surge; }, set surge(v) { live.surge = v; },
        get fault() { return live.fault; }, set fault(v) { live.fault = v; },
        xf: (depth) => {
          const key = Math.round(depth * 100);
          if (cache.has(key)) return cache.get(key);
          let z = 1 + (cam.zoom - 1) * depth, rot = cam.rot * depth;
          let sx = (cam.x + cam.shake * (Math.sin(t * 91.3) + Math.sin(t * 57.1 + 1.3)) * 0.5) * depth;
          let sy = (cam.y + cam.shake * (Math.sin(t * 77.7 + 2.1) + Math.sin(t * 43.9)) * 0.5) * depth;
          if (shot) {
            if (depth >= 0.78) z *= 1 + (shot[0] - 1) * 0.08;   // lyrics, picture and footage blocks stay put
            else { z *= (1 + (shot[0] - 1) * depth) * cover; sx += shot[1] * W * depth; sy += shot[2] * H * depth; }
            rot += turn;
          }
          const a = z * Math.cos(rot), b = z * Math.sin(rot), c = -b, d = a, cx = W / 2, cy = H / 2;
          const m = [a, b, 0, c, d, 0, cx - a * cx - c * cy + sx, cy - b * cx - d * cy + sy, 1];
          cache.set(key, m);
          return m;
        },
      };
    };
    const f = frame(pal, shot, post, {});
    const V = this.view, E = this.lineOf[k].set;
    if (this.camera && (!V || V.cam)) this.camera.pre(f);
    for (let i = 0; i < E.length; i++) if (E[i] && E[i].pre && this.shown(i)) E[i].pre(f);   // a hidden one's flash and shake go too
    const pump = this.P.pump;
    if (pump && pump.track && (!V || V.pump)) post.exposure *= 1 + amount * Math.min(1.5, this.F.punch(pump.track, t, pump.decay || 0.09)) * (0.4 + 0.6 * I);
    if (wipe) this.drawWipe(f, wipe, frame, split);
    else {
      this.r.begin(pal.bg);
      for (let i = 0; i < E.length; i++) this.drawAt(i, f, E);
    }
    post.flash = Math.min(post.flash, 0.85);
    this.r.end(post);
    this.layout = f.layout;
    this.xf = f.xf;   // this frame's camera, so the editor's selection box can follow the shot
    this.t = t;       // and its moment (a footage block sits big, then slides back, at set times)
  }

  // While playing live: keep footage in step with the song.
  syncVideos(t, paused) {
    for (const el of this.elements) {
      if (!el || !el.video) continue;
      if (el.visible && !el.visible(t)) { if (!el.video.paused) el.video.pause(); continue; }
      const want = Math.max(0, t - (el.c.offset || 0)) * (el.c.rate || 1);
      if (paused) { if (Math.abs(el.video.currentTime - want) > 0.05) el.video.currentTime = want; el.video.pause(); }
      else { if (el.video.paused) el.video.play().catch(() => {}); if (Math.abs(el.video.currentTime - want) > 0.15) el.video.currentTime = want; }
    }
  }

  async seekVideos(t) {
    for (const el of this.elements) {
      if (!el || !el.video) continue;
      if (el.visible && !el.visible(t)) continue;
      const v = el.video, want = Math.max(0, t - (el.c.offset || 0)) * (el.c.rate || 1);
      if (Math.abs(v.currentTime - want) < 0.5 / this.fps) continue;
      await new Promise((ok) => { v.onseeked = ok; v.currentTime = want; });
    }
  }
}
