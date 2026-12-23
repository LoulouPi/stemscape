// SPDX-License-Identifier: GPL-3.0-or-later
// The editor: stems on the left, the picture in the middle, settings on the right.
// Every change goes straight into the project object and rebuilds only what it touches,
// so the picture updates while you drag a slider. "存" writes the project file.
import { Scene, STYLE_KINDS, loadFonts, loadAssets, loadImage, loadVideo } from "./scene.js";
import { EFFECTS, CAMERA, POST, PUMP, COLOR_SLOTS, PALETTE_KEYS, GUIDE, ROLE_NAMES, LOOKS, SHOT_NAMES, WIPE_NAMES, trackParams, mainTrackKey } from "./schema.js";
import { $, sleep, clamp, fmt, rgb, rgbHex, base, r3, h, selectEl, api, report, toast, upload, dropZone, partInfo, matchPart, bestPart, GM_DRUMS, bandRoles, bandWhat, trackAudio, alignNews } from "./ui.js";
import { runWizard } from "./wizard.js";
import { themeButton, langButton, openPicker, firstTime, trackColors, cssVar, icon } from "./theme.js";
// 界面的字过翻译（web/i18n.js）。这份里 t 是到处用的局部变量（时刻、分轨、任务），翻译叫 T
import { t as T, tNodes, LANG } from "./i18n.js";
import { openFxPicker, styleParam, styleName } from "./picker.js";
import { fxIcon } from "./icons.js";
import { CUTS } from "./features.js";
import { CRAYON, FITS, starter, firstSight } from "./starters.js";
import { autoSections, morePalettes } from "./sections.js";

window.addEventListener("error", (e) => report("editor error: " + e.message + " @" + e.filename + ":" + e.lineno));
window.addEventListener("unhandledrejection", (e) => { report("editor rejection: " + (e.reason && (e.reason.stack || e.reason.message) || e.reason)); toast(String(e.reason && e.reason.message || e.reason), "err"); });

// ---------------------------------------------------------------- state
const S = {
  P: null, scene: null, lyrics: [], names: [], projPath: "",
  sel: null, tab: "fx", redraw: true, tlBg: null, focus: null, pin: null, css: null,
  hist: [], fut: [], last: null, dirty: false, savedLyrics: "",
  solo: new Map(), look: new Set(), sparks: new Map(), tap: false, lyrSel: -1, tapSec: false, roles: {}, gsel: {},
  secSel: null, secHover: null,   // 时间条上点中的、鼠标停着的分界线（第几段的开头，≥1）
  styOpen: null, styNote: null,   // 分段表里点开了样子面板的那段；效果设置里「样子」那栏旁边那句（见 markStyle）
};
const audio = () => $("#audio");
const W = () => S.scene.W, H = () => S.scene.H;
const defOf = (type, key) => { const p = (EFFECTS[type]?.params || []).find((q) => q.key === key); return p ? p.def : undefined; };
const val = (c, key) => c[key] ?? defOf(c.type, key);
const lyrJSON = (L = S.lyrics) => JSON.stringify(L.map(({ t, text, sub }) => ({ t, text, sub })));
const assetName = (url) => { const m = /^\/a\/(\d+)$/.exec(url || ""); return m ? base(S.names[+m[1]]) : base(url); };

// ---------------------------------------------------------------- history
const snap = () => JSON.stringify({ P: S.P, L: S.lyrics.map(({ t, text, sub }) => ({ t, text, sub })) });
function commit() {
  const s = snap();
  if (s === S.last) return;
  if (S.last) S.hist.push(S.last);
  if (S.hist.length > 300) S.hist.shift();
  S.fut = [];
  S.last = s;
  setDirty(true);
}
async function restore(s) {
  const o = JSON.parse(s);
  S.P = o.P;
  if (lyrJSON(o.L) !== lyrJSON()) S.lyrics = o.L;
  await loadAssets(S.P, S.scene.assets);
  if (S.P !== o.P) return;   // 等图的工夫又撤了一步：画面由后来的那步换
  const lyr = S.scene.ctx.lyrics !== S.lyrics;
  if (lyr) S.scene.setLyrics(S.lyrics);
  S.scene.swap(S.P, lyr);
  if (S.sel && !S.P.elements[S.sel.i]) S.sel = null;
  S.secSel = S.secHover = null;
  refreshAll();
  setDirty(true);
}
function undo() { if (!S.hist.length) return; S.fut.push(S.last); S.last = S.hist.pop(); restore(S.last); }
function redo() { if (!S.fut.length) return; S.hist.push(S.last); S.last = S.fut.pop(); restore(S.last); }
function setDirty(d) {
  S.dirty = d;
  $("#dirty").hidden = !d;
  $("#bUndo").disabled = !S.hist.length; $("#bRedo").disabled = !S.fut.length;
}

// ---------------------------------------------------------------- boot
async function boot() {
  wireStatic();
  if (firstTime()) openPicker(true);
  const P = await api("/api/project");
  const st = await api("/api/state?notes=1");
  if (!P || new URLSearchParams(location.search).has("home")) return showHome(!!P);
  if (P.setup || !P.audio) return runWizard(P);
  S.projPath = st.path || "";
  S.names = await api("/api/assets");
  const fr = await fetch("/api/features");
  if (!fr.ok) {
    await api("/api/analyze", {});
    const t = await waitTask(T("第一次打开，先分析分轨"));
    if (t.error) return;
    return location.reload();
  }
  if (st.notesChanged && st.notesChanged.length) {   // 谱文件在上回分析之后改过（项目里那句没变）：先重读
    await api("/api/analyze", {});
    const t = await waitTask(T("谱改过了（{list}），先重新读一遍", { list: st.notesChanged.join(T("、")) }));
    if (t.error) return;
    return location.reload();
  }
  const features = await fr.json();
  S.featJSON = features;
  await loadFonts(P);
  const assets = await loadAssets(P);
  S.P = P;
  S.P.elements = S.P.elements || [];
  S.lyrics = assets.lyrics || [];
  S.savedLyrics = lyrJSON();
  S.scene = new Scene(P, features, assets, $("#view"), (m) => { report(m); toast(m, "err"); });
  S.scene.paced = true;   // 几百样的长项目：先画出来，差的一帧补几样
  window.scene = S.scene;
  document.title = `${P.title || base(S.projPath)} · ${T("声声入画")}`;
  $("#ptitle").textContent = P.title || base(S.projPath);
  audio().src = P.audio;
  S.last = snap();
  setDirty(false);
  await loadRoles();
  refreshAll();
  showTab(P.guide ? "guide" : "fx");
  requestAnimationFrame(loop);
  if (st.task && st.task.running && st.task.kind === "export") watchExport();
}

function refreshAll() {
  renderTracks();
  renderPane();
  S.tlBg = null; S.redraw = true;
  placeOverlay();
}

// ---------------------------------------------------------------- the loop
let rows = [];     // 左边每条分轨：{ name, row, lit, phd, lv }
let calm = true;   // 分轨卡、播放钮、背景光团是不是已经静下来了（停着时只静一回）
function loop() {
  const a = audio(), t = a.currentTime;
  if (!a.paused || S.redraw) {
    S.scene.syncVideos(t, a.paused);
    S.scene.view = lookView();
    S.scene.render(t);
    S.drawn = true;
    S.redraw = S.scene.busy;   // 还有没备好的：停着也接着画，备好一样补一样
    wait();
    drawTimeline(t);
    if (S.sel && S.tab === "fx") placeOverlay();   // 选中框跟着这一帧的镜头
    $("#time").textContent = `${fmt(t)} / ${fmt(S.scene.duration)}`;
    const p = 100 * t / S.scene.duration, pct = p.toFixed(3) + "%", clip = `inset(0 ${(100 - p).toFixed(3)}% 0 0)`;
    for (const r of rows) { r.phd.style.left = pct; r.lit.style.clipPath = clip; }
    if (S.tab === "lyr") markLyric(t);
    if (S.tab === "fx") markStyle(t);
  }
  pulse(a, t);
  syncSolo();
  requestAnimationFrame(loop);
}
// 画面角上那句：这一刻还差几样没画好。贴图没烘成的当场说，出片时同一处会停下
function wait() {
  const n = S.scene.lack, w = $("#wait"), r = S.scene.r;
  if (n) w.textContent = T("正在画，还差 {n} 样", { n });
  w.classList.toggle("on", n > 0);
  if (r.bakeError) { report(r.bakeError); toast(T("有贴图没画出来：{e}", { e: r.bakeError }), "err"); r.bakeError = ""; }
}
// 放歌时界面跟着歌动：每条分轨卡左边那道色条照这条轨此刻多响亮起来，播放钮和背景光团跟着整首的低频（鼓、贝斯）胀
function pulse(a, t) {
  const F = S.scene.F;
  if (a.paused) {
    if (calm) return;
    for (const r of rows) { r.row.style.setProperty("--lv", "0"); r.lv = 0; }
    $("#bPlay").style.setProperty("--beat", "0"); $("#fxbg").style.setProperty("--beat", "0");
    calm = true;
    return;
  }
  calm = false;
  for (const r of rows) {
    const v = Math.round(F.hold(r.name, t, 0.18) * 20) / 20;
    if (v !== r.lv) { r.row.style.setProperty("--lv", String(v)); r.lv = v; }
  }
  let low = 0;
  for (let k = 0; k < 12; k++) low = Math.max(low, F.mixAt("low", t - k / 60) * Math.exp(-k / 9));
  const beat = clamp((low - 0.45) * 2.2).toFixed(2);
  $("#bPlay").style.setProperty("--beat", beat); $("#fxbg").style.setProperty("--beat", beat);
}
function seek(t) { audio().currentTime = clamp(t, 0, S.scene.duration); S.redraw = true; }
function togglePlay() { const a = audio(); if (a.paused) a.play(); else a.pause(); }

function syncSolo() {
  const a = audio();
  if (!S.scene) return;
  a.muted = S.solo.size > 0;
  for (const el of S.solo.values()) {
    if (a.paused) { if (!el.paused) el.pause(); if (Math.abs(el.currentTime - a.currentTime) > 0.03) el.currentTime = a.currentTime; }
    else { if (el.paused) el.play().catch(() => {}); if (Math.abs(el.currentTime - a.currentTime) > 0.08) el.currentTime = a.currentTime; }
  }
}
function toggleSolo(t) {
  if (S.solo.has(t.name)) { const el = S.solo.get(t.name); el.pause(); el.src = ""; S.solo.delete(t.name); }
  else { const el = trackAudio(t); el.preload = "auto"; el.currentTime = audio().currentTime; S.solo.set(t.name, el); }
  renderTracks();
}
// 「单看」：画面里只留单看的这几条轨管的效果（镜头、整屏明暗挂在它们上的也留），别的先藏起来。
// 只管编辑器里的预览：不存进项目，出视频照常是全部。
function toggleLook(name) {
  if (S.look.has(name)) S.look.delete(name); else S.look.add(name);
  renderTracks();
}
function lookView() {
  if (!S.look.size) return null;
  const on = (v) => (Array.isArray(v) ? v : v ? [v] : []).some((n) => S.look.has(n));
  const els = new Set();
  S.P.elements.forEach((c, i) => { if (trackParams(c.type).some((p) => on(c[p.key]))) els.add(i); });
  const cam = !!S.P.camera && CAMERA.params.some((p) => p.kind === "track" && on(S.P.camera[p.key]));
  return { els, cam, pump: !!(S.P.pump && on(S.P.pump.track)) };
}

// ---------------------------------------------------------------- timeline
function drawTimeline(t) {
  const cv = $("#tl"), dpr = window.devicePixelRatio || 1;
  const w = Math.max(50, Math.round(cv.clientWidth * dpr)), hh = Math.round(cv.clientHeight * dpr);
  if (cv.width !== w || cv.height !== hh) { cv.width = w; cv.height = hh; S.tlBg = null; }
  const g = cv.getContext("2d");
  const mk = S.scene.sections.map((_, i) => (S.scene.turns(i) ? 1 : 0) + (S.scene.restyles(i) ? 2 : 0)).join("");   // 段上的记号变了（加删效果、换样子）重画
  if (mk !== S.tlMk) { S.tlMk = mk; S.tlBg = null; }
  if (!S.tlBg) S.tlBg = timelineBg(w, hh, dpr);
  g.clearRect(0, 0, w, hh);
  g.drawImage(S.tlBg, 0, 0);
  const secs = S.P.sections || [], sc = S.scene;
  for (const k of new Set([S.secHover, S.secSel])) {   // 鼠标停着的、点中的分界线：加粗，顶上一个小把手；点中的描一圈
    if (k == null || k < 1 || !secs[k]) continue;
    const bx = Math.round(w * secs[k].t / sc.duration), pal = sc.palettes[(secs[k].palette || 0) % sc.palettes.length];
    g.fillStyle = rgb(pal.a); g.fillRect(bx - 1.5 * dpr, 0, 3 * dpr, hh);
    g.beginPath(); g.roundRect(bx - 4 * dpr, 1 * dpr, 8 * dpr, 14 * dpr, 3 * dpr); g.fill();
    if (k === S.secSel) { g.strokeStyle = themeCss().head; g.lineWidth = 1.5 * dpr; g.stroke(); }
  }
  const x = Math.round(w * t / S.scene.duration);
  g.fillStyle = themeCss().head; g.fillRect(x - dpr, 0, 2 * dpr, hh);
}
// 这一套界面颜色里时间条要用的几样（换颜色时清掉重取）
function themeCss() {
  if (!S.css) S.css = { head: cssVar("--tl-head") || "#fff", mix: cssVar("--tl-mix") || "#6d6880", cool: cssVar("--cool") || "#5ad7ff", tracks: trackColors() };
  return S.css;
}
const colorOf = (name) => { const C = themeCss().tracks, i = S.P.tracks.findIndex((t) => t.name === name); return C.length ? C[Math.max(0, i) % C.length] : "#ff3d7f"; };
function timelineBg(w, hh, dpr) {
  const cv = document.createElement("canvas"); cv.width = w; cv.height = hh;
  const g = cv.getContext("2d"), D = S.scene.duration, sc = S.scene, X = (t) => w * t / D, css = themeCss();
  const secs = sc.sections;
  secs.forEach((s, i) => {
    const x0 = X(s.t), x1 = X(i + 1 < secs.length ? secs[i + 1].t : D);
    const p = sc.palettes[(s.palette || 0) % sc.palettes.length];
    g.fillStyle = rgb(p.a); g.globalAlpha = 0.28; g.fillRect(x0, 0, x1 - x0, 16 * dpr);
    g.globalAlpha = 1; g.fillStyle = rgb(p.a); g.fillRect(x0, 0, Math.max(1, dpr), hh);
    // 从这段起换了画风、换了样子：段名前小记号，「霓」霓虹灯、「漫」漫画块，「样」换了样子（两样都换的画风在前）
    let nx = x0 + 4 * dpr;
    const marks = [sc.turns(i) ? (sc.lookAt(i) === "pop" ? T("漫") : T("霓")) : null, sc.restyles(i) ? T("样") : null].filter(Boolean);
    if (marks.length && x1 - x0 > (3 + 15 * marks.length) * dpr) {
      g.font = `bold ${9 * dpr}px "Microsoft YaHei UI", sans-serif`; g.textBaseline = "middle"; g.textAlign = "center";
      marks.forEach((m, n) => {
        const bx = x0 + (3 + 15 * n) * dpr;
        g.fillStyle = "rgba(0,0,0,0.6)"; g.beginPath(); g.roundRect(bx, 2 * dpr, 13 * dpr, 12 * dpr, 3 * dpr); g.fill();
        g.fillStyle = "#fff"; g.fillText(m, bx + 6.5 * dpr, 8.5 * dpr);
      });
      g.textAlign = "start";
      nx += 15 * dpr * marks.length;
    }
    if (s.name && x1 - nx > 26 * dpr) {
      g.save(); g.beginPath(); g.rect(x0, 0, x1 - x0 - 2, 16 * dpr); g.clip();
      g.fillStyle = css.head; g.font = `${11 * dpr}px "Microsoft YaHei UI", sans-serif`; g.textBaseline = "middle"; g.fillText(s.name, nx, 8.5 * dpr);
      g.restore();
    }
  });
  const top = 18 * dpr, ht = hh - top - 8 * dpr;
  const curve = (arr, color, alpha) => {
    if (!arr) return;
    g.fillStyle = color; g.globalAlpha = alpha;
    for (let x = 0; x < w; x++) {
      const i0 = Math.floor(arr.length * x / w), i1 = Math.max(i0 + 1, Math.floor(arr.length * (x + 1) / w));
      let m = 0; for (let i = i0; i < i1; i++) if (arr[i] > m) m = arr[i];
      const v = (m / 255) * ht; g.fillRect(x, top + ht - v, 1, v);
    }
    g.globalAlpha = 1;
  };
  curve(sc.F.mix.env, css.mix, 0.55);
  const f = S.focus || S.pin;
  if (f && sc.F.tracks[f]) curve(sc.F.tracks[f].env, colorOf(f), 0.9);
  g.fillStyle = css.cool;
  for (const L of S.lyrics) g.fillRect(X(L.t), hh - 6 * dpr, Math.max(1, dpr), 6 * dpr);
  return cv;
}
// 时间条上的分段：第 k 段（k≥1）开头那条分界线拖着改它从哪开始，右键或点中后按 Delete 拿掉；上面段名那条上双击加一条
const SEC_GRAB = 5;   // 离分界线几个像素以内算点中它
const SEC_MIN = 0.25;   // 一段至少几秒（拖、加分界都照这个，免得两条挤在一个像素上抓不开）
function secHit(e) {
  const secs = S.P.sections;
  if (!secs || !secs.length) return null;
  secs.sort((a, b) => a.t - b.t);
  const r = $("#tl").getBoundingClientRect();
  let best = null, bd = SEC_GRAB + 0.5;
  secs.forEach((s, k) => { const d = Math.abs(r.left + r.width * s.t / S.scene.duration - e.clientX); if (d < bd) { bd = d; best = k; } });
  return best;
}
function secChanged(live) {
  S.P.sections.sort((a, b) => a.t - b.t);
  S.scene.applyGlobals(); S.tlBg = null; S.redraw = true;
  if (live) return setDirty(true);
  commit();
  if (S.tab === "col") renderPane();
}
function addSection(t) {
  const P = S.P;
  P.sections ||= [{ t: 0, palette: 0 }];
  t = r3(clamp(t, 0, S.scene.duration));
  if (P.sections.some((s) => Math.abs(s.t - t) < SEC_MIN)) return toast(T("离一段的开头太近了"));
  const prev = P.sections.filter((s) => s.t <= t).sort((a, b) => a.t - b.t).pop() || P.sections[0];
  const s = { t, palette: prev.palette || 0 };   // 颜色先跟前一段一样，要换去「颜色和分段」挑
  P.sections.push(s);
  secChanged(false);
  S.secSel = P.sections.indexOf(s);
  toast(T("在 {time} 加了一条分界，颜色先跟前一段一样", { time: fmt(t) }));
}
function removeSection(k) {
  const secs = S.P.sections;
  if (!secs || !secs[k]) return;
  if (k < 1) return toast(T("第一段的开头拿不掉"));
  const [s] = secs.splice(k, 1), prev = secs[k - 1];
  S.secSel = null;
  secChanged(false);
  const a = s.name ? T("「{name}」", { name: s.name }) : T("这段");
  toast(prev.name ? T("拿掉了 {time} 那条分界：{a}并进了前一段「{b}」", { time: fmt(s.t), a, b: prev.name }) : T("拿掉了 {time} 那条分界：{a}并进了前一段", { time: fmt(s.t), a }));
}
function wireTimeline() {
  const cv = $("#tl");
  const tAt = (e) => { const r = cv.getBoundingClientRect(); return S.scene.duration * clamp((e.clientX - r.left) / r.width); };
  cv.title = T("点或拖着跳到那里。分界线能左右拖，改这段从哪开始；右键分界线拿掉它。上面段名那条上双击，在那儿加一条分界");
  cv.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || !S.scene) return;
    cv.setPointerCapture(e.pointerId);
    const k = secHit(e);
    let mv, done;
    if (k != null && k >= 1) {   // 抓住第 k 段开头的分界：只在前后两条分界之间挪，画面跟着跳到那一刻，松手算一步
      const secs = S.P.sections, s = secs[k], t0 = s.t;
      const lo = secs[k - 1].t + SEC_MIN, hi = (k + 1 < secs.length ? secs[k + 1].t : S.scene.duration) - SEC_MIN;
      S.secSel = k; S.redraw = true;
      seek(s.t);
      mv = (ev) => { const t = r3(clamp(tAt(ev), lo, hi)); if (t === s.t) return; s.t = t; secChanged(true); seek(t); };
      done = () => { if (s.t !== t0) secChanged(false); };
    } else {
      if (S.secSel != null) { S.secSel = null; S.redraw = true; }
      seek(tAt(e));
      mv = (ev) => seek(tAt(ev));
    }
    cv.addEventListener("pointermove", mv);
    cv.addEventListener("lostpointercapture", () => { cv.removeEventListener("pointermove", mv); if (done) done(); }, { once: true });
  });
  cv.addEventListener("pointermove", (e) => {   // 鼠标停在分界线上：变成左右拖的箭头，线加粗
    if (e.buttons || !S.scene) return;
    const k = secHit(e), hv = k != null && k >= 1 ? k : null;
    cv.style.cursor = hv != null ? "ew-resize" : "";
    if (hv !== S.secHover) { S.secHover = hv; S.redraw = true; }
  });
  cv.addEventListener("pointerleave", () => { cv.style.cursor = ""; if (S.secHover != null) { S.secHover = null; S.redraw = true; } });
  cv.addEventListener("dblclick", (e) => {
    if (!S.scene || e.clientY - cv.getBoundingClientRect().top > 18 || secHit(e) != null) return;   // 只认上面段名那条、不在已有分界线上
    addSection(tAt(e));
  });
  cv.addEventListener("contextmenu", (e) => {
    if (!S.scene) return;
    const k = secHit(e);
    if (k == null) return;
    e.preventDefault();
    if (k < 1) return toast(T("第一段的开头拿不掉"));
    S.secSel = k; S.redraw = true;
    const s = S.P.sections[k], prev = S.P.sections[k - 1];
    showMenu(e.clientX, e.clientY, [{ label: T("拿掉这条分界"), desc: prev.name ? T("{a}并进前一段「{b}」（Ctrl+Z 能撤回）", { a: s.name ? T("「{name}」", { name: s.name }) : T("这段"), b: prev.name }) : T("{a}并进前一段（Ctrl+Z 能撤回）", { a: s.name ? T("「{name}」", { name: s.name }) : T("这段") }), on: () => removeSection(k) }]);
  });
}

// ---------------------------------------------------------------- stems (left)
function bindings() {
  const map = new Map(S.P.tracks.map((t) => [t.name, []]));
  const add = (name, label, target) => { if (map.has(name)) map.get(name).push({ label, target }); };
  S.P.elements.forEach((c, i) => {
    const E = EFFECTS[c.type]; if (!E) return;
    const tps = trackParams(c.type);
    for (const p of tps) {
      const v = c[p.key];
      for (const n of Array.isArray(v) ? v : v ? [v] : []) add(n, tps.length > 1 ? `${E.name}·${p.slot}` : E.name, { kind: "el", i, off: !!c.off });
    }
  });
  if (S.P.camera) for (const p of CAMERA.params) if (p.kind === "track" && S.P.camera[p.key]) add(S.P.camera[p.key], p.slot, { kind: "all" });
  if (S.P.pump && S.P.pump.track) add(S.P.pump.track, T("整屏明暗"), { kind: "all" });
  return map;
}
// 一条轨整首哪里响：一根根圆头的细条，上下对称，用这条轨的颜色。画两份：淡的垫底，亮的照放到哪剪着露出来
function sparkCanvas(name, color) {
  const key = name + "|" + color;
  if (S.sparks.has(key)) return S.sparks.get(key);
  const W0 = 600, H0 = 60, bw = 3, gap = 2;
  const make = () => { const c = document.createElement("canvas"); c.width = W0; c.height = H0; return c; };
  const dim = make(), lit = make();
  dim.className = "dim";
  const tr = S.scene.F.tracks[name];
  if (tr) {
    const g = lit.getContext("2d"), arr = tr.env, n = Math.floor(W0 / (bw + gap));
    g.fillStyle = color;
    for (let k = 0; k < n; k++) {
      const i0 = Math.floor(arr.length * k / n), i1 = Math.max(i0 + 1, Math.floor(arr.length * (k + 1) / n));
      let m = 0; for (let i = i0; i < i1; i++) if (arr[i] > m) m = arr[i];
      if (!m) continue;
      const v = Math.max(bw, Math.pow(m / 255, 1.3) * (H0 - 6));
      g.beginPath(); g.roundRect(k * (bw + gap), (H0 - v) / 2, bw, v, bw / 2); g.fill();
    }
    dim.getContext("2d").drawImage(lit, 0, 0);
  }
  const sp = { dim, lit };
  S.sparks.set(key, sp);
  return sp;
}
// 分轨卡头的单看、单听：英文的字长，卡头挤，只留图标、字放进提示里（中文照旧图标加字）
function soloButton(on, ic, label, desc, onclick) {
  const en = LANG === "en";
  return h("button", { class: "solo" + (on ? " on" : ""), title: en ? T("{what}：{desc}", { what: label, desc }) : desc, onclick }, icon(ic), en ? null : label);
}
function renderTracks() {
  const box = $("#tracks"); box.replaceChildren();
  const B = bindings();
  $("#ntr").textContent = T("{n} 条", { n: S.P.tracks.length });
  const missing = S.P.tracks.filter((t) => !S.scene.F.has(t.name));
  const ban = $("#banner");
  ban.hidden = !missing.length;
  if (missing.length) ban.replaceChildren(T("有 {n} 条分轨还没分析（新加的或改了名的），先存一下再分析才会动。", { n: missing.length }), h("br"),
    h("button", { class: "small", onclick: () => save(true) }, T("存一下并分析")));
  box.classList.toggle("anysolo", S.solo.size > 0);
  box.classList.toggle("anylook", S.look.size > 0);
  const stop = (fn) => (e) => { e.stopPropagation(); fn(e); };
  rows = [];
  for (const t of S.P.tracks) {
    const name = t.name, used = B.get(name) || [], tc = colorOf(name), sp = sparkCanvas(name, tc), solo = S.solo.has(name), look = S.look.has(name);
    const phd = h("i", { class: "phd" });
    const row = h("div", { class: "tr" + (S.focus === name ? " focus" : "") + (S.pin === name ? " pin" : "") + (solo ? " soloed" : "") + (look ? " looked" : ""), style: `--tc:${tc}`, "data-name": name,
      title: T("点一下把这条挑出来（右边「效果」里标出它管的几样，时间条上画它哪里响）；再点一下放下"),
      onmouseenter: () => setFocus(name), onmouseleave: () => setFocus(null), onclick: () => pinTrack(name) },
      h("div", { class: "trh" },
        h("span", { class: "tn", title: T("{name}（双击改名）", { name }), ondblclick: stop(() => renameTrack(name)) }, name),
        t.band ? h("span", { class: "tag band", title: T("没有分轨，这条是从整首里滤出来的 {lo}–{hi} Hz（{what}都在这一段）。「跟着搭」拿它当这几类分轨配效果；「单听」放的是滤过的整首，听个大概", { lo: t.band[0], hi: t.band[1], what: bandWhat(t) }) }, `${t.band[0]}–${t.band[1]} Hz`) :
        h("button", { class: "tag score" + (t.notes ? " has" : ""), onclick: stop((e) => scoreMenu(e, t)),
          title: t.notes ? T("带了谱（{score}）：知道每个音的音高和长短。{shift}。点一下换、去掉、挪早挪晚", { score: scoreLabel(t.notes), shift: shiftDesc(t) })
            : T("接一份谱（MIDI 或谱 json）：落星、光柱这些就知道每个音的音高和长短。") + (S.featJSON?.tracks?.[name]?.notesEst
              ? T("现在没接，每下的音高是从声音里估的（估不准的那几下没有音高），接了谱更准")
              : T("现在没接，只有听出来的起音（这条听不出音高：鼓、噪声、和弦这类）")) },
          t.notes ? T("♪ 谱") : T("♪ 接谱")),
        h("span", { class: "sp" }),
        soloButton(look, "eye", look ? T("在单看") : T("单看"), T("画面里只看这一条管的效果，别的先藏起来；能多开几条一起看（再点一下回到全部）。只管这里看，出的视频照常是全部"),
          stop(() => toggleLook(name))),
        soloButton(solo, "headphones", solo ? T("在单听") : T("单听"), T("只听这一条（再点一下回到整首）"), stop(() => toggleSolo(t)))),
      h("div", { class: "spk", title: T("这条轨整首哪里响；点一下跳过去"), onclick: stop((e) => { const r = e.currentTarget.getBoundingClientRect(); seek(S.scene.duration * (e.clientX - r.left) / r.width); }) },
        sp.dim, sp.lit, phd),
      h("div", { class: "chips" }, used.length
        ? [h("span", { class: "lead" }, T("管〔分轨卡：这条轨带动哪几样效果〕")), used.map((u) => h("span", { class: "chip" + (u.target.off ? " off" : ""), title: T("点一下去调它"), onclick: stop(() => (u.target.kind === "el" ? select(u.target.i) : showTab("all"))) }, u.label))]
        : h("span", { class: "none" }, S.scene.F.has(name) ? T("还没管画面里的东西，点右边 + 给它一样") : T("还没分析")),
        h("span", { class: "sp" }),
        h("button", { class: "mini", title: T("让这条轨再管一样东西"), onclick: (e) => addFxMenu(e, name) }, "+"),
        h("button", { class: "mini x", title: T("去掉这条分轨"), onclick: stop(() => removeTrack(name)) }, "✕")));
    box.append(row);
    rows.push({ name, row, lit: sp.lit, phd, lv: 0 });
  }
  calm = false;
  S.redraw = true;
}
// ---------------------------------------------------------------- 给分轨接谱（MIDI 或我们的谱 json）
function scoreLabel(n) {
  const part = n.track != null ? T("「{name}」轨", { name: n.track }) : n.instrument ? T("「{name}」", { name: n.instrument }) : "";
  return assetName(n.file) + (part ? T(" 的{part}", { part }) : "") + (n.channel ? T("、第 {n} 通道", { n: n.channel }) : "") + (n.pitches ? T("，只取 {list} 号音", { list: n.pitches.join(T("、")) }) : "");
}
// 谱跟声音挪了多少：手动写的 shift，不然是分析时自动对齐算出来的（features 里的 shiftAuto、scoreAlign）
const sec2 = (v) => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(2);
function shiftDesc(t) {
  if (!t.notes) return "";
  if (t.notes.shift != null) return t.notes.shift ? T("手动挪了 {s} 秒", { s: sec2(t.notes.shift) }) : T("手动定了不挪");
  const a = S.featJSON?.tracks?.[t.name]?.shiftAuto, row = (S.featJSON?.scoreAlign || []).find((r) => r.tracks.includes(t.name));
  if (row && !row.ok) return T("跟声音对不太上，没挪（速度或者开头可能不一样）");
  return a ? (a > 0 ? T("自动对齐：整份往后挪了 {s} 秒", { s: Math.abs(a).toFixed(2) }) : T("自动对齐：整份往前挪了 {s} 秒", { s: Math.abs(a).toFixed(2) })) : a === 0 ? T("自动对齐：本来就齐，没挪") : T("还没分析，分析时自动对齐");
}
function scoreMenu(e, t) {
  if (!t.notes) return attachScore(t);
  showMenu(e.clientX, e.clientY, [
    { label: T("换一份谱…"), desc: T("选别的 MIDI 或谱 json"), on: () => attachScore(t) },
    { label: T("换这份谱里的一条…"), desc: scoreLabel(t.notes), on: () => chooseScorePart(t, t.notes.file) },
    { label: T("挪早挪晚…"), desc: shiftDesc(t), on: () => shiftScore(t) },
    { label: T("去掉谱"), desc: T("落星、光柱这些改用听出来的起音（没有音高）"), on: () => setScore(t, null) },
  ]);
}
async function attachScore(t) {
  const r = await api("/api/pick", { kind: "notes" });
  if (!r.path) return;
  const a = await api("/api/import", { kind: "notes", path: r.path });   // 拷进项目的「谱」夹（已经在项目夹里的不拷）
  if (!a.ok) return toast(a.error || T("接不上"), "err");
  S.names = await api("/api/assets");
  await chooseScorePart(t, a.url);
}
// 一份谱里有好几条（MIDI 的轨、谱 json 的乐器）：弹个小窗挑；默认挑名字跟分轨最像的，没有像的挑音最多的
async function chooseScorePart(t, url) {
  const sc = await api("/api/score", { path: url });
  if (!sc.ok) return toast(sc.error || T("读不了这份谱"), "err");
  const rows = sc.tracks || [];
  if (!rows.length) return toast(T("这份谱里一个音都没有"), "err");
  if (rows.length === 1 && sc.kind === "json") return setScore(t, { file: url, ...rows[0].spec });
  const role = roleOf(t), roleName = (ROLE_NAMES.find(([id]) => id === role) || [])[1] || "";
  let sel = bestPart(rows, t.name, role);
  const cur = t.notes && t.notes.file === url ? rows.findIndex((r) => JSON.stringify(r.spec) === JSON.stringify({ ...(t.notes.track != null ? { track: t.notes.track } : {}), ...(t.notes.channel ? { channel: t.notes.channel } : {}), ...(t.notes.instrument ? { instrument: t.notes.instrument } : {}) })) : -1;
  if (cur >= 0) sel = cur;
  const only = h("input", { type: "checkbox", checked: true });
  const onlyRow = h("label", { class: "only" }, only, h("span", {}));
  const list = h("div", { class: "parts" });
  const draw = () => {
    list.replaceChildren(...rows.map((r, i) => h("button", { class: "part" + (i === sel ? " on" : ""), onclick: () => { sel = i; draw(); }, ondblclick: () => ok() },
      h("b", {}, r.name || T("（没名字）")), h("small", {}, partInfo(r)),
      matchPart(r, t.name, role).score >= 1.5 ? h("span", { class: "tag" }, T("像")) : null)));
    const m = matchPart(rows[sel], t.name, role), gm = GM_DRUMS[role];
    const ps = rows[sel].drum && gm && rows[sel].pitches ? gm.filter((p) => rows[sel].pitches.includes(p)) : [];
    onlyRow.hidden = !(ps.length && rows[sel].pitches.some((p) => !ps.includes(p)));
    onlyRow.lastChild.textContent = T(" 这条鼓轨里只要{role}的音（{list} 号）", { role: roleName, list: ps.join(T("、")) });
    only.checked = !!m.pitches || only.checked;
    onlyRow.dataset.ps = ps.join(",");
  };
  const ok = () => {
    const r = rows[sel], spec = { file: url, ...r.spec };
    if (!onlyRow.hidden && only.checked) spec.pitches = onlyRow.dataset.ps.split(",").map(Number);
    closeModal();
    setScore(t, spec);
  };
  draw();
  openModal(h("h2", {}, T("「{name}」接哪一条", { name: t.name })), h("p", { class: "desc" }, T("{file} 里有 {n} 条。挑跟这条分轨弹的是同一样的那条（双击直接接上）。", { file: assetName(url), n: rows.length })),
    list, onlyRow, h("div", { class: "btns" }, h("button", { onclick: closeModal }, T("算了")), h("button", { class: "hot", onclick: ok }, T("接上"))));
}
// 谱跟歌开头不齐：同一份谱接的几条一起挪（一份谱就是一条时间线）。「自动对齐」是去掉手写的 shift，分析时照声音算
function shiftScore(t) {
  const same = S.P.tracks.filter((x) => x.notes && x.notes.file === t.notes.file);
  const auto = S.featJSON?.tracks?.[t.name]?.shiftAuto;
  const inp = h("input", { type: "number", step: "0.01", style: "width:8em", value: String(t.notes.shift ?? auto ?? 0) });
  const nudge = (d) => h("button", { class: "small", onclick: () => { inp.value = (Math.round((+inp.value + d) * 100) / 100).toFixed(2); } }, (d > 0 ? "+" : "−") + Math.abs(d));
  const apply = async (v) => {
    for (const x of same) { if (v == null) delete x.notes.shift; else x.notes.shift = v; }
    closeModal(); commit(); renderTracks();
    await save();
  };
  openModal(h("h2", {}, T("「{name}」的谱挪早挪晚", { name: t.name })),
    h("p", { class: "desc" }, T("谱跟歌开头不齐时（音频前面多一段空白、谱带了预备拍），整份谱一起挪：正数往后挪（音出得晚一点），负数往前挪。") +
      (same.length > 1 ? T("同一份谱接的 {n} 条（{list}）一起挪。", { n: same.length, list: same.map((x) => x.name).join(T("、")) }) : "")),
    h("p", { class: "desc" }, T("现在：{s}", { s: shiftDesc(t) })),
    h("div", { style: "display:flex;gap:6px;align-items:center;margin:8px 0" }, nudge(-0.1), nudge(-0.01), inp, h("span", {}, T("秒")), nudge(0.01), nudge(0.1)),
    h("div", { class: "btns" }, h("button", { onclick: closeModal }, T("算了")),
      h("button", { title: T("去掉手动挪的，分析时照声音自己对齐"), onclick: () => apply(null) }, T("自动对齐")),
      h("button", { class: "hot", onclick: () => apply(Math.round((+inp.value || 0) * 100) / 100) }, T("照这个挪"))));
  inp.focus();
}
// 写进项目、存一下：谱变了服务那边算出要重新分析，存完自动分析
async function setScore(t, spec) {
  const sib = spec && S.P.tracks.find((x) => x !== t && x.notes && x.notes.file === spec.file && x.notes.shift != null);
  if (sib) spec.shift = sib.notes.shift;                // 这份谱别的条手动挪过：新接的一条跟着挪一样多
  if (spec) t.notes = spec; else delete t.notes;
  commit(); renderTracks();
  await save();
}

function setFocus(name) { if (S.focus === name) return; S.focus = name; S.tlBg = null; S.redraw = true; }
// 点一条分轨把它挑出来：卡片描边，时间条上画它，右边「效果」里它管的那几样左边标上它的颜色
function pinTrack(name) {
  S.pin = S.pin === name ? null : name;
  for (const r of rows) r.row.classList.toggle("pin", r.name === S.pin);
  S.tlBg = null; S.redraw = true;
  if (S.tab === "fx") renderPane();
}

// 新加的一样排在第几层（数大的盖住数小的）。歌词、歌名卡差不多排在最后：盖在最上面，转场时不被切；只有纸纹盖着它们。
// 蜡笔那一组：铺底的三样盖住天空、地面，垫在别的底下；手电筒、眼睛盖住整个画面，只留歌词；拉炮在图片块、视频块前面，炮筒才露得出来
const RANK = { sky: 0, lightning: 1, glints: 1, floor: 2, backdrop: 2.2, crayonbg: 2.4, halftone: 2.6, beams: 3, stars: 4, crayonburst: 4.5, ring: 5, bigshadow: 5.5, beep: 6, snow: 6.4, garland: 6.6, starpop: 6.8,
  sparks: 7, confetti: 7.6, impact: 8, glitch: 8, panel: 9, image: 9, popper: 9.2, torch: 9.4, eyes: 9.6, lyrics: 10, title: 10, paper: 11 };
function addElement(type, track, opts = {}) {
  const c = { type, ...(opts.cfg || (CRAYON.includes(type) ? suggestCfg(type, track) : {})) };
  const k = mainTrackKey(type);
  if (track && k && c[k] == null) c[k] = trackParams(type)[0].kind === "tracks" ? [track] : track;
  if (type === "panel" && c.label == null) c.label = T("我弹琴");
  const rank = RANK[type] ?? 5;
  let at = S.P.elements.length;
  for (let i = S.P.elements.length - 1; i >= 0; i--) { if ((RANK[S.P.elements[i].type] ?? 5) <= rank) { at = i + 1; break; } if (i === 0) at = 0; }
  S.P.elements.splice(at, 0, c);
  S.scene.insertEl(at, c);
  if (S.sel && S.sel.i >= at) S.sel.i++;
  commit();
  renderTracks();
  if (opts.stay) { renderPane(); S.redraw = true; } else select(at);
  if (CRAYON.includes(type)) showFirst(at);
  return at;
}
// 加上的那一刻播放头停在它还没出来的地方：跳到看得见的那一下（正在放的不动）
function showFirst(i) {
  const c = S.P.elements[i], inst = S.scene.elements[i];
  if (!audio().paused || !inst) return;
  const at = firstSight(c.type, c, audio().currentTime, (inst.shots || inst.bursts || []).map((b) => b.t));
  if (at != null) seek(at);
}
function fxMenuItems(track) {
  return Object.entries(EFFECTS).filter(([type, E]) => E.pick !== false && (!track || mainTrackKey(type))).map(([type, E]) => ({ label: E.name, desc: E.desc, on: () => addElement(type, track) }));
}
function addFxMenu(e, track) { e.stopPropagation(); fxPicker(track); }
// 挑效果的面板（picker.js）要的东西：照「跟着搭」的规矩猜跟哪几条分轨、预览垫在底下的天空和圈、加进去。
// 蜡笔那一组：默认摆法整个写进项目（starters.js），从一条分轨的「+」来的跟那条轨
function suggestCfg(type, track) {
  if (CRAYON.includes(type)) {
    const cfg = starter(type, { t: audio().currentTime, cuts: S.scene.sections.map((s) => s.t), duration: S.scene.duration, find: (roles) => candidates(roles)[0] || "", pop: S.scene.hitOf({}) > 0 });
    const p = track && fitParam(type, track);
    if (p) cfg[p.key] = track;
    for (const k of Object.keys(cfg)) if (cfg[k] === "") delete cfg[k];
    return cfg;
  }
  const it = GUIDE.flatMap((s) => s.items || []).find((x) => x.type === type);
  let cfg = {};
  if (it) {
    const sel = {};
    for (const p of itemParams(it)) { const c = candidates(it.slots[p.key]); sel[p.key] = p.kind === "tracks" ? c.slice(0, 3) : c[it.pick || 0] || ""; }
    cfg = guideCfg(it, sel);
  }
  const p = track && fitParam(type, track);
  if (p) cfg[p.key] = p.kind === "tracks" ? [track] : track;
  return cfg;
}
// 从一条分轨的「+」来的：这条放进哪一项。「跟着搭」里哪项找的是这类分轨（底鼓 → 地面的推格），没有就放第一项
function fitParam(type, track, strict = false) {
  const it = GUIDE.flatMap((s) => s.items || []).find((x) => x.type === type);
  const t = S.P.tracks.find((x) => x.name === track), roles = t ? rolesOf(t) : [];
  const keys = trackParams(type), slots = it ? it.slots : FITS[type] ? { track: FITS[type] } : null;
  const fit = slots && keys.find((q) => (slots[q.key] || []).some((r) => roles.includes(r)));
  return strict ? fit || null : fit || keys[0] || null;
}
function busiestTrack() {
  if (S.busy === undefined) {
    let best = -1; S.busy = null;
    for (const t of S.P.tracks) { const e = S.scene.F.tracks[t.name]?.env; if (!e) continue; let s = 0; for (let i = 0; i < e.length; i += 4) s += e[i]; if (s > best) { best = s; S.busy = t.name; } }
  }
  return S.busy;
}
function backdropFor(type) {
  const first = (ty) => S.P.elements.find((c) => c.type === ty && !c.off);
  const own = (ty) => ({ ...(first(ty) || { type: ty, ...suggestCfg(ty) }) });
  const out = type === "sky" ? [] : [own("sky")];
  if (type === "glitch") out.push(own("floor"));
  // 霓虹灯：圈、落星、光柱在地面上有倒影，要有地面才画。这首歌有地面的就垫上它，卡上是加进去以后的样子（漫画块照旧不垫）
  else if (["ring", "stars", "beams"].includes(type) && first("floor") && !(S.scene.hitOf({}) > 0)) out.push(own("floor"));
  if (["paper", "torch"].includes(type)) out.push(own("floor"));                   // 盖在别的东西上面的，底下得有东西
  if (["sparks", "impact", "glitch", "paper", "torch"].includes(type)) out.push(own("ring"));
  return out;
}
function fxPicker(track, first) {
  if (!S.scene || !S.featJSON) return;
  openFxPicker({
    P: S.P, features: S.featJSON, assets: S.scene.assets, lyrics: S.lyrics, key: S.projPath, track, first,
    imageSrc: (S.P.elements.find((c) => c.type === "image" && c.src) || {}).src, sceneSrc: (S.P.elements.find((c) => c.type === "backdrop" && c.src) || {}).src,
    suggest: (type) => suggestCfg(type, track), standIn: () => track || busiestTrack(), backdrop: backdropFor,
    suits: (type) => !!(track && fitParam(type, track, true)),
    count: (type) => S.P.elements.filter((c) => c.type === type).length, colorOf,
    onAdd: (type, cfg) => { addElement(type, null, { cfg }); toast(type === "backdrop" && !cfg.src ? T("加上了「{name}」：先在右边挑一张图，画面上才有东西", { name: EFFECTS[type].name }) : T("加上了「{name}」，右边能接着调", { name: EFFECTS[type].name + (cfg.style ? " · " + styleName({ type, ...cfg }) : "") }), "ok"); },
  });
}

function eachRef(fn) {   // fn(obj, key, isList)
  for (const c of S.P.elements) for (const p of trackParams(c.type)) if (c[p.key] != null) fn(c, p.key, p.kind === "tracks");
  if (S.P.camera) for (const k of ["kick", "roll"]) if (S.P.camera[k]) fn(S.P.camera, k, false);
  if (S.P.pump && S.P.pump.track) fn(S.P.pump, "track", false);
}
function renameTrack(old) {
  const nn = (prompt(T("改成什么名字？"), old) || "").trim();
  if (!nn || nn === old) return;
  if (S.P.tracks.some((t) => t.name === nn)) return toast(T("已经有一条叫这个名字了"), "err");
  S.P.tracks.find((t) => t.name === old).name = nn;
  if (S.look.delete(old)) S.look.add(nn);
  eachRef((o, k, list) => { if (list) o[k] = o[k].map((x) => (x === old ? nn : x)); else if (o[k] === old) o[k] = nn; });
  afterTracks();
}
function removeTrack(name) {
  if (!confirm(T("去掉「{name}」这条分轨？\n画面里跟着它的效果会变成不跟任何轨（效果本身留着）。可以撤销。", { name }))) return;
  S.P.tracks = S.P.tracks.filter((t) => t.name !== name);
  S.look.delete(name);
  eachRef((o, k, list) => { if (list) o[k] = o[k].filter((x) => x !== name); else if (o[k] === name) delete o[k]; });
  afterTracks();
}
async function addTrack() {
  const a = await pickAsset("audio");
  if (!a) return;
  let name = a.name;
  while (S.P.tracks.some((t) => t.name === name)) name += "_2";
  S.P.tracks.push({ name, file: a.url, role: a.role });
  afterTracks();
}
async function loadRoles() {
  const names = S.P.tracks.filter((t) => !t.role).map((t) => t.name);
  S.roles = names.length ? await api("/api/roles", { names }) : {};
}
const roleOf = (t) => t.role || S.roles[t.name] || "other";
const rolesOf = (t) => bandRoles(t) || [roleOf(t)];   // 频段轨兼几种（低频当底鼓、贝斯……）
function afterTracks() {
  S.scene.rebuildAll(); S.scene.rebuildCamera();
  commit(); renderTracks(); renderPane(); placeOverlay(); S.redraw = true;
}

// ---------------------------------------------------------------- right side
function showTab(tab) {
  if (!S.scene) return;
  const swap = S.tab !== tab;
  S.tab = tab;
  for (const b of document.querySelectorAll("#tabs button")) b.classList.toggle("on", b.dataset.tab === tab);
  const pane = $("#pane");
  if (swap) { pane.classList.add("swap"); clearTimeout(showTab.tm); showTab.tm = setTimeout(() => pane.classList.remove("swap"), 320); }
  renderPane();
  placeOverlay();
}
function renderPane() {
  const pane = $("#pane"), top = pane.scrollTop;
  pane.replaceChildren();
  pane.classList.toggle("fxmode", S.tab === "fx");                           // 效果页：列表和参数各自滚，不跟着整栏滚
  pane.classList.toggle("hassel", S.tab === "fx" && !!(S.sel && S.P.elements[S.sel.i]));
  if (S.tab === "guide") renderGuide(pane);
  else if (S.tab === "fx") renderFx(pane);
  else if (S.tab === "col") renderColors(pane);
  else if (S.tab === "lyr") renderLyrics(pane);
  else renderAll(pane);
  pane.scrollTop = top;
}

function select(i) {
  if (!S.sel || S.sel.i !== i) S.inspTop = 0;
  S.sel = i == null ? null : { i };
  if (S.tab !== "fx") showTab("fx"); else renderPane();
  placeOverlay();
}
// 「效果」页：上面是画面里摆了哪些东西（上面的盖住下面的），选中一样时下面是它的参数，中间那道线拖着改列表多高
const LIST_H = "声声入画.效果列表高";
function renderFx(pane) {
  if (S.P.guide) pane.append(h("button", { class: "small", style: "margin-bottom:8px; align-self:flex-start", onclick: () => showTab("guide") }, T("← 回到「跟着搭」")));
  pane.append(h("div", { class: "sec" }, h("b", {}, T("画面里的东西")), h("small", {}, T("上面的盖住下面的，拖着换上下")), h("span", { class: "sp" }),
    h("button", { class: "small hot", onclick: () => fxPicker(null) }, T("+ 加一样"))));
  const els = S.P.elements, has = !!(S.sel && els[S.sel.i]);
  const list = h("div", { class: "fxlist", onscroll: () => (S.fxTop = list.scrollTop) });
  let saved = 0;
  try { saved = +localStorage.getItem(LIST_H) || 0; } catch (e) { /* 记不住就用默认的高 */ }
  if (has) list.style.height = (saved || 250) + "px";
  for (let i = els.length - 1; i >= 0; i--) list.append(fxRow(i));
  if (!els.length) list.append(h("p", { class: "hint", style: "padding:10px 12px" }, T("画面里还什么都没有：点「+ 加一样」，或者去「跟着搭」一步步加。")));
  pane.append(list);
  requestAnimationFrame(() => {   // 接着上回滚到的地方；选中的那行要是被收矮的列表挡住了，滚到看得见
    list.scrollTop = S.fxTop || 0;
    const on = list.querySelector(".fx.sel");
    if (on) {
      const r = on.getBoundingClientRect(), L = list.getBoundingClientRect();
      if (r.top < L.top || r.bottom > L.bottom) list.scrollTop += r.top < L.top ? r.top - L.top - 6 : r.bottom - L.bottom + 6;
    }
  });
  if (!has) {
    pane.append(h("p", { class: "hint fxhint" }, T("点一样东西来调它（也可以点左边分轨下面的小标签）。图片块、视频块、圈、歌词、光柱、横线选中后，画面上会出一个框，拖着摆、拖角改大小。")));
    return;
  }
  const split = h("div", { class: "split", title: T("上下拖着改列表多高") }, h("i"));
  split.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    split.setPointerCapture(e.pointerId);
    const y0 = e.clientY, h0 = list.getBoundingClientRect().height, maxH = pane.getBoundingClientRect().height - 170;
    const mv = (ev) => { list.style.height = Math.round(clamp(h0 + ev.clientY - y0, 96, Math.max(96, maxH))) + "px"; };
    split.addEventListener("pointermove", mv);
    split.addEventListener("pointerup", () => {
      split.removeEventListener("pointermove", mv);
      try { localStorage.setItem(LIST_H, String(parseInt(list.style.height))); } catch (err) { /* 同上 */ }
    }, { once: true });
  });
  const insp = h("div", { class: "insp", onscroll: () => (S.inspTop = insp.scrollTop) });
  pane.append(split, insp);
  requestAnimationFrame(() => { insp.scrollTop = S.inspTop || 0; });
  const i = S.sel.i, c = els[i], E = EFFECTS[c.type];
  if (!E) { insp.append(h("p", {}, T("认不得的效果：{type}", { type: c.type }))); return; }
  insp.append(h("h3", {}, E.name), h("p", { class: "desc" }, E.desc));
  const onSet = (p) => (live) => {
    S.scene.rebuild(i); S.redraw = true; placeOverlay();
    if (!live) { commit(); renderTracks(); if (["style", "track", "tracks", "color", "paint", "corners", "bool", "font", "image", "video", "area"].includes(p.kind)) renderPane(); }
    else setDirty(true);
  };
  const look = c.style || styleParam(c.type)?.def;
  const shown = E.params.filter((q) => (!q.only || q.only.includes(look)) && (!q.show || q.show(c)));   // 只对别的样子有用的、这一块用不上的不列
  if (c.type === "backdrop" && !c.src) insp.append(h("p", { class: "hint need" }, T("还没挑图，画面上先什么都不画。点「图」下面的「选…」挑一张，jpg、png 都行。")));
  const lookHit = LOOKS.find((l) => l[0] === S.P.look)?.[3].hit;            // 漫画块：没写打击感的照画风画 1
  const home = CRAYON.includes(c.type) ? suggestCfg(c.type) : null;          // 蜡笔那一组：↺ 回到加上时的样子，不是引擎里没写时的值（几点到几点除外）
  const opt = (p) => (p.key === "hit" && lookHit ? { def: S.scene.hitOf({}), tag: T("跟画风"), what: T("画风") }
    : p.key === "zoom2" ? { def: c.zoom ?? 1, tag: T("跟开头"), what: T("开头那项") }
    : home && home[p.key] != null && p.key !== "from" && p.key !== "to" ? { back: home[p.key] } : undefined);
  // 这一样自己的画风：这个样子两种都画得出才列；霓虹灯没有打击感可调，打击感只在漫画块时列
  const lookCtl = !NO_LOOK.has(c.type) && shown.some((q) => q.key === "hit") ? lookControl(c, onSet({ kind: "style" })) : null;
  if (lookCtl && !shown.some((q) => q.kind === "style" && !q.adv)) insp.append(lookCtl);
  for (const p of shown.filter((q) => !q.adv)) {
    if (p.key === "hit" && lookCtl && !(S.scene.hitOf(c) > 0)) continue;
    const ctl = control(p, c, onSet(p), opt(p));
    if (p.kind === "style") secNote(ctl, c);
    insp.append(ctl);
    if (p.kind === "style" && lookCtl) insp.append(lookCtl);
  }
  const adv = shown.filter((q) => q.adv);
  if (adv.length) insp.append(h("details", {}, h("summary", {}, T("细调")), adv.map((p) => control(p, c, onSet(p), opt(p)))));
}
// 效果设置里「样子」那栏是这一样自己的；播放头所在的段把这一种换了样子时，旁边淡淡提一句，省得改了画面不变以为坏了
function secNote(ctl, c) {
  const note = h("span", { class: "secnote", hidden: true });
  ctl.querySelector("label").append(note);
  S.styNote = { note, c };
  styNoteSay(S.styNote, audio().currentTime);   // 这时那栏还没放进页面，当场就算一回
}
function markStyle(t) { const n = S.styNote; if (n && n.note.isConnected) styNoteSay(n, t); }
function styNoteSay(n, t) {
  const p = STYLE_KINDS[n.c.type], v = S.scene.styleIn(S.scene.sectionAt(t), n.c);
  const nm = p && v !== (n.c.style || p.def) ? p.options.find((o) => o[0] === v)?.[1] : null;
  const txt = nm ? T("这一段换成了「{name}」（在分段里改）", { name: nm }) : "";
  if (n.note.textContent !== txt) { n.note.textContent = txt; n.note.hidden = !txt; }
}
// 图片块、视频块的打击感是跟着底鼓弹不弹，不是两种画法：不列画风，打击感照旧
const NO_LOOK = new Set(["image", "panel"]);
// 一样效果自己的画风（编辑器里叫画风，项目里就是它的打击感 hit）：跟整体是不写，霓虹灯是 0，漫画块大于 0（没调过的给 1）
function lookControl(c, onSet) {
  const whole = LOOKS.find((l) => l[0] === (S.P.look || "neon")) || LOOKS[0];
  const cur = c.hit == null ? "" : c.hit > 0 ? "pop" : "neon";
  const set = (v) => {
    if (v === "") delete c.hit; else if (v === "neon") c.hit = 0; else if (!(c.hit > 0)) c.hit = 1;
    onSet(false);
  };
  const opts = [["", T("跟整体"), T("现在整体是「{name}」（在「整体」页换）", { name: whole[1] })], ["neon", T("霓虹灯"), T("黑底上发光的灯管")], ["pop", T("漫画块"), T("实心的色块带暗边，打击感能调多猛")]];
  return h("div", { class: "pr" }, h("label", {}, T("画风"), h("i", {}, T("这一样单独挑，能跟别的混着搭；整张画的发光、颗粒这些后期照「整体」页"))),
    h("div", { class: "styles" }, opts.map(([id, nm, ds]) => h("button", { class: cur === id ? "on" : "", title: ds, onclick: () => set(id) }, nm, h("small", {}, ds)))));
}
// 这一样单独挑的画风跟整体不一样时，列表那行标出来（这个样子画不出两种的不标）
function ownLook(c) {
  if (c.hit == null || NO_LOOK.has(c.type)) return null;
  const look = c.style || styleParam(c.type)?.def;
  if (!(EFFECTS[c.type]?.params || []).some((q) => q.key === "hit" && (!q.only || q.only.includes(look)))) return null;
  const mine = c.hit > 0 ? "pop" : "neon";
  return mine === (S.P.look || "neon") ? null : LOOKS.find((l) => l[0] === mine)[1];
}
// 效果跟着的那条轨怎么叫：「每段开头」在项目里记的是 CUTS
const trackName = (n) => (n === CUTS ? T("每段开头") : n);
// 列表里的一行：图标、名字和样子、跟着哪几条轨（各带那条轨的颜色点）、行尾开关；能拖着换上下层，上移下移那几个钮照旧
// 时间写在项目文件里的块（人物、背景图、拉炮、大字……）常常一样的有几十上百个：列表里报上几点到几点、用的哪几张图或写的什么字
function whenOf(c) {
  const list = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]), nums = (...a) => a.flat(2).filter((v) => typeof v === "number" && isFinite(v));
  const span = (a, b) => (a == null ? "" : b != null && b > a ? `${fmt(a)}–${fmt(b)}` : `${fmt(a)}–`);
  if (c.type === "figure") {
    const on = list(c.cues).filter((q) => !q.hide), last = Math.max(...nums(on.map((q) => q.t)));
    const out = list(c.cues).find((q) => q.hide && q.t > last), names = [...new Set(on.map((q) => q.pose).filter(Boolean))];
    return [span(nums(on.map((q) => q.t))[0], out && out.t), names.join(" / ")];
  }
  const ts = nums(list(c.at), list(c.items).map((q) => [q.t, q.at]), list(c.pages).map((q) => q.t), list(c.keys).map((q) => q.t));
  const ends = list(c.items).map((q) => q.to), a = c.from != null ? c.from : ts.length ? Math.min(...ts) : null;
  const b = c.to > 0 ? c.to : ends.length && nums(ends).length === ends.length ? Math.max(...ends) : null;
  const name = c.src ? assetName(c.src).replace(/\.[^.]+$/, "") : list(c.items).map((q) => q.text).filter(Boolean).join(" / ");
  return [a === 0 && b == null ? "" : span(a, b), name];
}
function fxRow(i) {
  const c = S.P.elements[i], E = EFFECTS[c.type] || { name: c.type };
  const tps = trackParams(c.type), tracks = [...new Set(tps.flatMap((p) => [].concat(c[p.key] || [])))];
  const stop = (fn) => (e) => { e.stopPropagation(); fn(); };
  const mine = S.pin && tracks.includes(S.pin);
  const what = tracks.length ? tracks.map((n) => h("span", { class: "tk" }, n === CUTS ? null : h("i", { style: `background:${colorOf(n)}` }), trackName(n)))
    : [h("span", { class: "tk none" }, ["image", "panel", "backdrop"].includes(c.type) ? assetName(c.src) || T("还没放东西") : tps.length ? T("还没跟哪条轨") : T("整首都在"))];
  const when = E.pick === false || CRAYON.includes(c.type) ? whenOf(c).filter(Boolean) : [];
  if (when.length) what.splice(tracks.length ? what.length : 0, tracks.length ? 0 : 1, h("span", { class: "when", title: when.join("  ") }, when.join("  ")));
  const row = h("div", { class: "fx" + (S.sel && S.sel.i === i ? " sel" : "") + (c.off ? " off" : "") + (mine ? " mine" : ""), style: mine ? `--pc:${colorOf(S.pin)}` : null,
    draggable: "true", "data-i": String(i), onclick: () => select(i) },
    fxIcon(c.type),
    h("div", { class: "nm" }, h("div", { class: "t1" }, h("b", {}, E.name), styleName(c) && styleParam(c.type)?.options.length > 1 ? h("span", { class: "sty" }, styleName(c)) : null,
      ownLook(c) ? h("span", { class: "sty", title: T("这一样单独挑的画风，跟整体不一样") }, ownLook(c)) : null),
      h("div", { class: "t2" }, what)),
    h("div", { class: "tools" },
      h("button", { title: T("往上一层（盖住别的）"), onclick: stop(() => moveEl(i, 1)) }, "↑"),
      h("button", { title: T("往下一层"), onclick: stop(() => moveEl(i, -1)) }, "↓"),
      h("button", { title: T("复制一份"), onclick: stop(() => dupEl(i)) }, "⧉"),
      h("button", { title: T("删掉（可以撤销）"), onclick: stop(() => delEl(i)) }, "✕")),
    h("button", { class: "switch" + (c.off ? "" : " on"), role: "switch", "aria-checked": c.off ? "false" : "true",
      title: c.off ? T("关着：点一下打开") : T("开着：点一下先关掉（不删）"), onclick: stop(() => toggleOff(i)) }, h("i")));
  // 拖着换层：放在哪一行的上半截就摆在它上面（盖住它），下半截就摆在它下面
  row.addEventListener("dragstart", (e) => { e.dataTransfer.setData("text/plain", String(i)); e.dataTransfer.effectAllowed = "move"; S.dragFx = i; requestAnimationFrame(() => row.classList.add("dragging")); });
  row.addEventListener("dragend", () => { row.classList.remove("dragging"); S.dragFx = null; for (const r of document.querySelectorAll(".fx.above, .fx.below")) r.classList.remove("above", "below"); });
  row.addEventListener("dragover", (e) => {
    if (S.dragFx == null) return;
    e.preventDefault();
    const r = row.getBoundingClientRect(), up = e.clientY < r.top + r.height / 2;
    row.classList.toggle("above", up); row.classList.toggle("below", !up);
  });
  row.addEventListener("dragleave", () => row.classList.remove("above", "below"));
  row.addEventListener("drop", (e) => {
    e.preventDefault();
    const up = row.classList.contains("above");
    row.classList.remove("above", "below");
    if (S.dragFx != null && S.dragFx !== i) moveTo(S.dragFx, up ? i + 1 : i);
  });
  return row;
}
// 把第 from 个挪到第 to 个的位置（to 是挪之前数的；数大的画在上面）
function moveTo(from, to) {
  const A = S.P.elements;
  if (to > from) to--;
  if (to === from) return;
  const [a] = A.splice(from, 1);
  A.splice(to, 0, a); S.scene.moveEl(from, to);
  if (S.sel) {
    const k = S.sel.i;
    if (k === from) S.sel.i = to;
    else { const k1 = k > from ? k - 1 : k; S.sel.i = k1 >= to ? k1 + 1 : k1; }
  }
  S.redraw = true; commit(); renderTracks(); renderPane(); placeOverlay();
}
function toggleOff(i) { const c = S.P.elements[i]; if (c.off) delete c.off; else c.off = true; S.scene.rebuild(i); commit(); renderTracks(); renderPane(); placeOverlay(); }
function moveEl(i, d) {
  const j = i + d, A = S.P.elements;
  if (j < 0 || j >= A.length) return;
  [A[i], A[j]] = [A[j], A[i]]; S.scene.moveEl(i, j);   // 挨着的两个：挪过去就是对调
  if (S.sel && S.sel.i === i) S.sel.i = j;
  S.redraw = true; commit(); renderTracks(); renderPane();
}
function dupEl(i) {
  const c = JSON.parse(JSON.stringify(S.P.elements[i]));
  S.P.elements.splice(i + 1, 0, c); S.scene.insertEl(i + 1, c);
  commit(); select(i + 1); renderTracks();
}
function delEl(i) {
  const type = S.P.elements[i].type;
  S.P.elements.splice(i, 1); S.scene.removeEl(i);
  if (STYLE_KINDS[type] && !S.P.elements.some((c) => c.type === type)) {   // 这一种的最后一样：各段里这一种的样子一起清掉
    for (const s of S.P.sections || []) if (s.style && type in s.style) { delete s.style[type]; if (!Object.keys(s.style).length) delete s.style; }
    S.scene.applyGlobals();
  }
  S.sel = null; S.redraw = true;
  commit(); renderTracks(); renderPane(); placeOverlay();
  toast(T("删了，Ctrl+Z 能找回来"));
}

// One setting row. obj[p.key] is the value; missing means the default. opt.def / opt.tag: a default that follows
// something else (打击感 follows the project's 画风) and the word shown next to it while the value is not written.
// opt.back: what ↺ writes, when going back is not the same as leaving it out.
function control(p, obj, onSet, opt = {}) {
  const def = opt.def ?? p.def;
  const cur = () => obj[p.key] ?? def;
  const set = (v, live = false) => {
    if (v === undefined || v === "" || v === null || (Array.isArray(v) && !v.length)) delete obj[p.key]; else obj[p.key] = v;
    onSet(live);
  };
  const label = h("label", {}, p.label, p.hint ? h("i", {}, p.hint) : null);
  // 参数名、数值在一行的几种：中文说明跟参数名叠在左栏；英文说明长，左栏会挤成又窄又高的一条，挪到整行下面占满宽
  const row = (...kids) => LANG === "en" && p.hint
    ? [h("div", { class: "row" }, h("label", {}, p.label), ...kids), h("i", { class: "under" }, p.hint)]
    : [h("div", { class: "row" }, label, ...kids)];
  const wrap = h("div", { class: "pr" });
  switch (p.kind) {
    case "style":
      wrap.append(label, h("div", { class: "styles" }, p.options.map(([id, nm, ds]) =>
        h("button", { class: (cur() || p.def) === id ? "on" : "", title: ds || "", onclick: () => set(id === p.def ? undefined : id) }, nm, ds ? h("small", {}, ds) : null))));
      break;
    case "track":
      wrap.append(label, selectEl([["", T("（不跟）")], ...(p.cuts ? [[CUTS, trackName(CUTS)]] : []), ...S.P.tracks.map((t) => [t.name, t.name])], cur() || "", (v) => set(v || undefined)));
      break;
    case "tracks": {
      const list = [].concat(cur() || []);
      wrap.append(label,
        h("div", { class: "chips" }, list.map((n) => h("span", { class: "chip" }, n, h("b", { title: T("不跟这条了"), onclick: () => set(list.filter((x) => x !== n)) }, "×")))),
        selectEl([["", T("+ 再跟一条")], ...S.P.tracks.filter((t) => !list.includes(t.name)).map((t) => [t.name, t.name])], "", (v) => v && set([...list, v])));
      break;
    }
    case "num": case "int": {
      const dec = (String(p.step).split(".")[1] || "").length;
      const show = (v) => (p.kind === "int" ? String(Math.round(v)) : (+v).toFixed(dec));
      const v0 = +cur();
      const box = h("input", { type: "number", class: "nv", step: String(p.step), value: show(v0) });
      const rng = h("input", { type: "range", min: String(p.min), max: String(p.max), step: String(p.step), value: String(v0) });
      const fill = () => rng.style.setProperty("--p", `${(100 * (+rng.value - p.min)) / (p.max - p.min || 1)}%`);   // 浅色几套画拖过的那截
      const tag = opt.tag ? h("span", { class: "follow", title: T("没单独调过，照{what}来；拖了就是这一样自己的", { what: opt.what || opt.tag.slice(1) }) }, opt.tag) : null;
      const mine = (yes) => { if (tag) tag.hidden = yes; };
      mine(obj[p.key] != null);
      fill();
      rng.addEventListener("input", () => { fill(); mine(true); box.value = show(+rng.value); set(+rng.value, true); });
      rng.addEventListener("change", () => set(+rng.value));
      box.addEventListener("change", () => { let v = +box.value; if (!isFinite(v)) return; if (p.kind === "int") v = Math.round(v); rng.value = v; fill(); mine(true); set(v); });
      const rs = h("button", { class: "rs", title: opt.tag ? T("回到默认（{tag}：{v}）", { tag: opt.tag, v: def }) : T("回到默认（{v}）", { v: opt.back ?? p.def }), onclick: () => { const v = opt.back ?? def; rng.value = v; fill(); box.value = show(v); mine(false); set(opt.back); } }, "↺");
      wrap.append(...row(tag, box, rs), rng);
      break;
    }
    case "color": {
      const pal = S.scene.palAt(audio().currentTime);
      wrap.append(label, h("div", { class: "sw" }, COLOR_SLOTS.map(([k, name]) =>
        h("button", { class: cur() === k ? "on" : "", title: T("这一段的{name}（每段换颜色时跟着换）", { name }), style: `background:${rgb(pal[k])}`, onclick: () => set(k) }, name))));
      break;
    }
    case "paint": {   // 配色里的几格（每段换颜色时跟着换）、自己挑一个死的；写了 none 的头一格是空着
      const pal = S.scene.palAt(audio().currentTime), v = cur() || "", own = v.startsWith("#");
      const inp = h("input", { type: "color", value: own ? v : rgbHex(pal[v] || pal.a) });
      inp.addEventListener("input", () => set(inp.value, true));
      inp.addEventListener("change", () => set(inp.value));
      wrap.append(label, h("div", { class: "sw paint" }, p.none ? h("button", { class: "none" + (v ? "" : " on"), title: p.none[1], onclick: () => set(undefined) }, p.none[0]) : null,
        PALETTE_KEYS.map(([k, name]) => h("button", { class: (v === k ? "on" : "") + (0.3 * pal[k][0] + 0.6 * pal[k][1] + 0.1 * pal[k][2] < 0.3 ? " dk" : ""), title: T("这一段的{name}（每段换颜色时跟着换）", { name }), style: `background:${rgb(pal[k])}`, onclick: () => set(k) }, name)),
        h("label", { class: "own" + (own ? " on" : ""), title: T("自己挑一个颜色，不跟配色换") }, inp, T("自己挑"))));
      break;
    }
    case "corners": {
      const on = new Set(String(cur() || "").split(",").map((x) => x.trim()).filter(Boolean));
      const flip = (k) => { if (on.has(k)) on.delete(k); else on.add(k); if (on.size) set(["tl", "tr", "bl", "br"].filter((x) => on.has(x)).join(",")); };   // 至少留一个
      wrap.append(...row(h("div", { class: "corners" }, [["tl", T("左上")], ["tr", T("右上")], ["bl", T("左下")], ["br", T("右下")]].map(([k, name]) =>
        h("button", { class: k + (on.has(k) ? " on" : ""), title: name, "aria-label": name, "aria-pressed": on.has(k) ? "true" : "false", onclick: () => flip(k) })))));
      break;
    }
    case "bool": {
      const on = !!cur();
      wrap.append(...row(h("button", { class: "switch" + (on ? " on" : ""), role: "switch", "aria-checked": on ? "true" : "false", "aria-label": p.label, onclick: () => set(on ? 0 : 1) }, h("i"))));
      break;
    }
    case "area": {   // 范围框：在画面上拖；这里只说框没框过，↺ 回到原来那一整片
      const has = Array.isArray(obj[p.key]);
      wrap.append(...row(h("span", { class: "follow" }, has ? T("框了一块") : T("整片（在画面上拖框改）")),
        has ? h("button", { class: "rs", title: T("回到原来那一整片"), onclick: () => set(undefined) }, "↺") : null));
      break;
    }
    case "hex": {
      const inp = h("input", { type: "color", value: cur() || "#000000" });
      inp.addEventListener("input", () => set(inp.value, true));
      inp.addEventListener("change", () => set(inp.value));
      wrap.append(...row(inp));
      break;
    }
    case "text": {
      const inp = h("input", { type: "text", value: cur() || "" });
      inp.addEventListener("change", () => set(inp.value));
      wrap.append(label, inp);
      break;
    }
    case "font": {
      const fams = (S.P.fonts || []).map((f) => f.family);
      wrap.append(label, selectEl([["", T("（系统字体）")], ...fams.map((f) => [f, f]), ["+", T("+ 加一个字体文件…")]], cur() || "", async (v) => {
        if (v !== "+") return set(v || undefined);
        const a = await pickAsset("font");
        if (!a) return renderPane();
        const family = base(a.path).replace(/\.[^.]+$/, "");
        (S.P.fonts ||= []).push({ family, file: a.url });
        await loadFonts(S.P);
        set(family);
      }));
      break;
    }
    case "image": case "video": {
      const has = cur();
      wrap.append(label, h("div", { class: "file" },
        h("span", { title: has ? S.names[+/\d+$/.exec(has)] || has : "" }, has ? assetName(has) : T("（还没放）")),
        h("button", { class: "small", onclick: async () => {
          const a = await pickAsset(p.kind);
          if (!a) return;
          try {
            if (p.kind === "image") S.scene.assets.images[a.url] = await loadImage(a.url);
            else S.scene.assets.videos[a.url] = await loadVideo(a.url);
          } catch (e) { return toast(T("打不开这个文件：{name}", { name: base(a.path) }), "err"); }
          set(a.url);
        } }, has ? T("换…") : T("选…")),
        has ? h("button", { class: "small", onclick: () => set(undefined) }, T("去掉")) : null));
      break;
    }
  }
  return wrap;
}

// Picked files are copied into the project folder (素材\, 分轨\), like dropped ones.
async function pickAsset(kind) {
  const r = await api("/api/pick", { kind });
  if (!r.path) return null;
  const a = await api("/api/import", { kind: kind === "audio" ? "stem" : kind, path: r.path });
  if (!a.ok) { toast(a.error || T("加不进来"), "err"); return null; }
  S.names = await api("/api/assets");
  return a;
}

// ---------------------------------------------------------------- 「跟着搭」: build the picture one step at a time
function candidates(roles) {
  const out = [];
  for (const r of roles) for (const t of S.P.tracks) if (rolesOf(t).includes(r) && !out.includes(t.name)) out.push(t.name);
  return out;
}
function itemParams(it) {
  const all = it.global === "pump" ? PUMP.params : it.global === "camera" ? CAMERA.params : EFFECTS[it.type].params;
  return Object.keys(it.slots).map((k) => all.find((p) => p.key === k)).filter(Boolean);
}
function guideSel(key, it) {
  if (!S.gsel[key]) {
    const sel = {};
    for (const p of itemParams(it)) {
      const c = candidates(it.slots[p.key]);
      sel[p.key] = p.kind === "tracks" ? c.slice(0, 3) : c[it.pick || 0] || "";
    }
    S.gsel[key] = sel;
  }
  return S.gsel[key];
}
function guideCfg(it, sel) {
  const cfg = { ...(it.extra || {}) };
  for (const [k, v] of Object.entries(sel)) if (v && (!Array.isArray(v) || v.length)) cfg[k] = Array.isArray(v) ? [...v] : v;
  const fams = (S.P.fonts || []).map((f) => f.family);
  if (it.fonts && fams.length) { cfg.font = bigFont(fams, it.type === "title" ? (S.P.title || "") : ""); cfg.subFont = fams[fams.length - 1]; }
  if (it.type === "panel" && fams.length) cfg.labelFont = fams[fams.length - 1];
  return cfg;
}
// 大字用哪套字体：照这首的字挑。自带的日文展示体只有日文用的字，简体字它大半没有（缺的字掉成系统的细体，一句里粗细混着）；
// 圆体是简体的整套。歌词（歌名卡再加上歌名）里有假名的当日文；没有假名、有汉字的当中文，用圆体。
const KANA = /[぀-ヿ]/, HAN = /[㐀-鿿]/;
function bigFont(fams, more) {
  const text = S.lyrics.map((L) => L.text || "").join("") + more;
  if (KANA.test(text) || !HAN.test(text)) return fams[0];
  return fams.includes("RHR Heavy") ? "RHR Heavy" : fams[fams.length - 1];
}
function guideIndex(it) {     // the how-many-th guide item of this type (two kinds of 光柱, two kinds of 火花)
  let n = 0;
  for (const st of GUIDE) for (const x of st.items || []) { if (x === it) return n; if (x.type && x.type === it.type) n++; }
  return n;
}
function guideDone(it) {
  if (it.global === "pump") return !!(S.P.pump && S.P.pump.track);
  if (it.global === "camera") return !!(S.P.camera && (S.P.camera.kick || S.P.camera.roll));
  return S.P.elements.filter((c) => c.type === it.type).length > guideIndex(it);
}
function guideFind(it) {
  const idx = guideIndex(it);
  let n = -1;
  return S.P.elements.findIndex((c) => c.type === it.type && ++n === idx);
}
async function guideAdd(it, sel, asset) {
  const label = it.label || (it.global ? "" : EFFECTS[it.type].name);
  if (it.global === "pump") { S.P.pump = { ...(it.extra || {}), ...guideCfg({}, sel) }; S.scene.applyGlobals(); }
  else if (it.global === "camera") { S.P.camera = { ...(S.P.camera || {}), ...guideCfg({}, sel) }; S.scene.rebuildCamera(); }
  else {
    const cfg = guideCfg(it, sel);
    if (asset) {
      try {
        if (it.file === "image") S.scene.assets.images[asset.url] = await loadImage(asset.url);
        else S.scene.assets.videos[asset.url] = await loadVideo(asset.url);
      } catch (e) { return toast(T("打不开这个文件"), "err"); }
      cfg.src = asset.url;
    }
    addElement(it.type, null, { cfg, stay: true });
  }
  if (it.global) { commit(); renderTracks(); renderPane(); S.redraw = true; }
  toast(T("加上了：{name}", { name: label }), "ok");
}
function guideAll() {
  let n = 0;
  for (const st of GUIDE) {
    for (const it of st.items || []) {
      if (it.file || guideDone(it)) continue;
      if (it.type === "lyrics" && !S.lyrics.length) continue;       // 没有歌词的歌不加歌词，歌名卡照加
      const sel = guideSel(GUIDE.indexOf(st) + "." + st.items.indexOf(it), it);
      const any = Object.values(sel).some((v) => (Array.isArray(v) ? v.length : v));
      // 没有配得上的分轨也加的几样：背景、圈、歌词、歌名卡不跟着哪条轨也成立（没有人声轨的歌照样要出歌词）
      if (!any && !["sky", "floor", "ring", "lyrics", "title"].includes(it.type)) continue;
      if (it.global === "pump") S.P.pump = { ...(it.extra || {}), ...guideCfg({}, sel) };
      else if (it.global === "camera") S.P.camera = { ...(S.P.camera || {}), ...guideCfg({}, sel) };
      else { const c = { type: it.type, ...guideCfg(it, sel) }; const rank = RANK[it.type] ?? 5; let at = S.P.elements.length; for (let i = S.P.elements.length - 1; i >= 0; i--) { if ((RANK[S.P.elements[i].type] ?? 5) <= rank) { at = i + 1; break; } if (i === 0) at = 0; } S.P.elements.splice(at, 0, c); }
      n++;
    }
  }
  const cut = autoSplit(), shots = arrangeShots();   // 还只有一段的：分段、配颜色；镜头、转场只填空着的段
  S.sel = null; S.tlBg = null; S.secSel = null;
  S.scene.applyGlobals(); S.scene.rebuildAll(); S.scene.rebuildCamera();
  commit(); renderTracks(); renderPane(); S.redraw = true;
  const did = [n ? T("照建议加上了 {n} 样", { n }) : "", cut ? T("照乐器进出分了 {n} 段、同一类的段配同一套颜色", { n: cut + 1 }) : "", shots ? T("给 {n} 段排了镜头和转场", { n: shots }) : ""].filter(Boolean);
  toast(did.length ? did.join(T("，")) : T("能加的都加过了"), "ok");
}
function renderGuide(pane) {
  pane.append(h("div", { class: "sec" }, h("b", {}, T("跟着搭")), h("span", { class: "sp" }),
    h("button", { class: "small", title: T("下面每一步照建议都加上（图和片子除外）；还只有一段的歌，也照乐器进出分段、配颜色、排镜头"), onclick: () => { if (confirm(T("照建议把还没加的都加上？还只有一段的话，也照乐器进出分段、同一类的段配同一套颜色、排好镜头和转场。加完都还能改，Ctrl+Z 能撤回。"))) guideAll(); } }, T("全部照建议加上"))));
  pane.append(h("p", { class: "desc" }, T("照顺序一样样加，每加一样画面里马上就有。每样建议跟哪条分轨，是照分轨「是什么」猜的，可以换。全照建议加完，就是一整套搭好的画面。加上以后点「去调」能细调。")));
  GUIDE.forEach((st, si) => {
    const items = st.items || [];
    const allDone = items.length && items.every(guideDone);
    const card = h("div", { class: "gstep" + (allDone ? " done" : "") },
      h("div", { class: "gt" }, h("b", { class: "gn" }, allDone ? "✓" : String(si + 1)), h("b", {}, st.title)),
      h("p", { class: "desc" }, st.desc));
    items.forEach((it, ii) => {
      if (it.type === "lyrics" && !S.lyrics.length) {       // 没有歌词：这一样先不给加，歌名卡照样能加
        card.append(h("p", { class: "hint" }, T("这首还没有歌词。")), h("button", { class: "small", onclick: () => showTab("lyr") }, T("去放歌词")));
        return;
      }
      const key = si + "." + ii, done = guideDone(it), sel = guideSel(key, it);
      const label = it.label || (it.global ? "" : EFFECTS[it.type].name);
      const row = h("div", { class: "gi" + (done ? " done" : "") });
      const head = h("div", { class: "gh" }, h("b", {}, label), h("span", { class: "sp" }));
      row.append(head);
      if (done) {
        head.append(h("span", { class: "ok" }, T("✓ 加上了")), it.global
          ? h("button", { class: "small", onclick: () => showTab("all") }, T("去调"))
          : h("button", { class: "small", onclick: () => select(guideFind(it)) }, T("去调")));
        card.append(row);
        return;
      }
      for (const p of itemParams(it)) {
        const c = candidates(it.slots[p.key]);
        const names = S.P.tracks.map((t) => t.name);
        if (p.kind === "tracks") {
          const list = sel[p.key];
          row.append(h("div", { class: "gs" }, h("span", {}, p.label),
            h("div", { class: "chips" }, list.map((n) => h("span", { class: "chip" }, n, h("b", { onclick: () => { sel[p.key] = list.filter((x) => x !== n); renderPane(); } }, "×"))),
              selectEl([["", list.length ? T("+ 再跟一条") : T("（不跟，点这里挑）")], ...names.filter((n) => !list.includes(n)).map((n) => [n, n])], "", (v) => { if (v) { sel[p.key] = [...list, v]; renderPane(); } }))));
        } else {
          row.append(h("div", { class: "gs" }, h("span", {}, p.label),
            selectEl([["", T("（不跟）")], ...names.map((n) => [n, n])], sel[p.key] || "", (v) => { sel[p.key] = v; })));
        }
        if (!c.length) row.append(h("div", { class: "gnone" }, T("这首没认出「{kinds}」这类分轨，可以自己挑一条，或者不跟。", { kinds: it.slots[p.key].map((r) => (ROLE_NAMES.find((x) => x[0] === r) || [r, r])[1]).join(T("、")) })));
      }
      if (it.file) {
        const kind = it.file;
        const take = async (a) => { if (a) await guideAdd(it, sel, a); };
        head.append(
          it.fileOptional ? h("button", { class: "small", title: T("先放琴键占位，片子拍了再换"), onclick: () => guideAdd(it, sel, null) }, T("先加占位")) : null,
          h("button", { class: "small hot", onclick: async () => take(await pickAsset(kind)) }, kind === "image" ? T("选图…") : T("选片子…")));
        row.append(dropZone(kind === "image" ? T("或者把图拖到这里（透明底的 png 最好）") : T("或者把片子拖到这里"), kind === "image" ? /\.(png|webp|jpe?g)$/i : /\.(mp4|mov|mkv|webm)$/i,
          async (files) => { try { toast(T("在传……")); const a = await upload(kind, files[0]); S.names = await api("/api/assets"); await take(a); } catch (e) { toast(e.message, "err"); } }));
      } else {
        head.append(h("button", { class: "small hot", onclick: () => guideAdd(it, sel) }, it.global ? T("打开") : T("加上")));
      }
      card.append(row);
    });
    if (st.action === "colors") card.append(h("button", { class: "small hot", onclick: () => showTab("col") }, T("去分段")));
    if (st.action === "export") card.append(h("button", { class: "small hot", onclick: exportDialog }, T("出视频…")));
    pane.append(card);
  });
  pane.append(h("p", { style: "margin-top:14px" }, h("button", { class: "small", onclick: () => { delete S.P.guide; commit(); showTab("fx"); } }, T("搭好了，以后打开先看「效果」页"))));
}

// ---------------------------------------------------------------- colors and sections
const SEC_LEAD = 0.8;   // a section's ▶ starts this far before it, so the change-over is seen
// 「照建议排上」: by where each section sits in the whole song's loudness, not by the one before it (the loud choruses of
// a song are a few dB over its verses whatever came just before). A section's loudness is the mix's energy curve
// (features mix.energy: dB under the song's peak, 42 dB spread over 0–255, smoothed) averaged over it, so sections
// differ in dB. Five kinds, looked for in this order; each takes its shots and its wipes in turn.
const SUGGEST_DB = 42 / 255;          // one step of mix.energy in dB (analyze.py normalize_db: span 42)
const SUGGEST_LOW = 2, SUGGEST_CLIFF = 10, SUGGEST_SHORT = 4;   // 比中间那段轻这么多 dB 算轻；比上一段一下掉这么多 dB 算突然静；不到这么多秒算短
const SUGGEST = {
  high: { name: T("最响的几段"), how: T("比起中间那段更靠近最响那段，多半是副歌"), shots: ["close", "near"], wipes: ["burst"] },
  cliff: { name: T("突然静下来的"), how: T("比上一段一下轻了 {db} dB 以上", { db: SUGGEST_CLIFF }), shots: ["close"], wipes: ["crack", ""] },
  build: { name: T("蓄力的"), how: T("不到 {s} 秒、后面紧接着最响的段", { s: SUGGEST_SHORT }), shots: ["push"], wipes: [""] },
  low: { name: T("轻的"), how: T("比中间那段轻 {db} dB 以上", { db: SUGGEST_LOW }), shots: ["up", "pull"], wipes: ["rise", "drop"] },
  mid: { name: T("其余的"), how: "", shots: ["left", "right"], wipes: ["slash", "slashL"] },
};
const SUGGEST_FIRST = "push", SUGGEST_END = "pull";   // 第一段只排这个镜头；最后两段里轻的那段镜头用这个
const nameOf = (names, id) => names.find(([v]) => v === id)?.[1] || id;
const namesOf = (names, ids) => ids.map((x) => nameOf(names, x)).join(T("、"));
const SUGGEST_TIP = T("还只有一段的歌，先照乐器进出自动分段（切在小节头上），同一类的段配同一套颜色。然后照每段在整首里多响来排。")
  + Object.values(SUGGEST).map((g) => { const v = { name: g.name, how: g.how, shots: namesOf(SHOT_NAMES, g.shots), wipes: namesOf(WIPE_NAMES, g.wipes) };
    return g.how ? T("{name}（{how}）：镜头 {shots}，转场 {wipes}", v) : T("{name}：镜头 {shots}，转场 {wipes}", v); }).join(T("；"))
  + T("。有几样的轮着来。第一段只排镜头「{first}」，最后两段里轻的那段用「{end}」。", { first: nameOf(SHOT_NAMES, SUGGEST_FIRST), end: nameOf(SHOT_NAMES, SUGGEST_END) })
  + T("只给镜头、转场都还空着的段排，排过的不动；不合适的在下拉里换，或者撤销。");
// 每段多响：整首的能量曲线在这段里的平均
function sectionLoudness() {
  const F = S.scene.F, e = F.mix.energy, secs = S.P.sections;
  return secs.map((s, k) => {
    const end = k + 1 < secs.length ? secs[k + 1].t : S.scene.duration;
    const i0 = Math.max(0, Math.floor(s.t * F.fps)), i1 = Math.min(e.length, Math.ceil(end * F.fps));
    let sum = 0;
    for (let i = i0; i < i1; i++) sum += e[i];
    return i1 > i0 ? sum / (i1 - i0) : 0;
  });
}
// 每段的画风（sections[k].look）：从这段起换一种，一直用到下一个挑了画风的段；不挑的接着前面。「照建议排上」不排这个，留给人挑
const SEC_LOOKS = [["", T("接着前面"), T("跟前一段一样；前面都没挑的，是整首的画风（在「整体」页换）")], ...LOOKS.map(([id, nm, ds]) => [id, nm, ds])];
const SEC_LOOK_TIP = T("从这段起换一种画风，一直用到下一个挑了画风的段；这段有转场就跟着那道缝换过去");
// 挑了画风、样子以后要看得到：播放头不在这一段就挪到段头过了转场的地方（段头 + min(0.8 秒, 段长一半)），在这段里不挪；放着的接着放、停着的还停着
function showSec(k) {
  const secs = S.P.sections, s = secs[k];
  if (!s || S.scene.sectionAt(audio().currentTime) === k) return;
  const end = k + 1 < secs.length ? secs[k + 1].t : S.scene.duration;
  seek(s.t + Math.min(0.8, (end - s.t) / 2));
}
function secLookCtl(s, k, pick) {
  const sel = namedSelect(SEC_LOOKS, s.look, SEC_LOOK_TIP, (v) => { showSec(k); pick("look", v); });
  sel.title = SEC_LOOK_TIP + (k > 0 && !s.wipe ? T("。这段没有转场，段头那一帧直接换；要一道缝换过去，在「转场」里挑一个") : "");
  if (s.look) return sel;
  const now = LOOKS.find((l) => l[0] === S.scene.lookAt(k));   // 接着前面的：现在实际是哪种，淡一点写在旁边
  return [sel, now ? h("span", { class: "none" }, T("现在是{name}", { name: now[1] })) : null];
}
// 每段的样子（sections[k].style，{种类: 样子 id 或 "own"}）：从这段起这一种效果都换成挑的样子，一直用到下一个挑了这一种的段。
// 「照建议排上」不排这个。这首里有、又不止一种样子的效果才列；同一种的几样自己的样子都一样时（只有一样也是），「效果自己的」
// 后面写出是哪个，那个样子不再单列
const SEC_STYLE_TIP = T("点开给这段换样子：从这段起，这一种效果都照挑的样子画，一直用到下一个换了这一种的段；「效果自己的」回到每样效果自己设置里的样子");
function secStyleKinds() {
  return Object.entries(STYLE_KINDS).filter(([type, p]) => p.options.length > 1 && S.P.elements.some((c) => c.type === type)).map(([type, p]) => {
    const owns = [...new Set(S.P.elements.filter((c) => c.type === type).map((c) => c.style || p.def))];
    return { type, p, one: owns.length === 1 ? p.options.find((o) => o[0] === owns[0]) : null };   // one：几样自己的都是这个样子
  });
}
const secStyleOf = (s, K) => { const v = s.style && s.style[K.type]; return v === "own" || K.p.options.some((o) => o[0] === v) ? v : undefined; };   // 认不得的当没写
const styleWord = (K, v) => (!v || v === "own" || (K.one && v === K.one[0]) ? (K.one ? T("效果自己的（{name}）", { name: K.one[1] }) : T("效果自己的")) : K.p.options.find((o) => o[0] === v)[1]);
// 「样子」那个钮：没写时淡淡写「接着前面」，写了的写这段改了什么（太长省略，title 里写全）；点开下面的小面板
function secStyleBtn(s, k, kinds) {
  const text = kinds.map((K) => [K, secStyleOf(s, K)]).filter(([, v]) => v).map(([K, v]) => `${EFFECTS[K.type].name} ${styleWord(K, v)}`).join(" · ");
  const tip = SEC_STYLE_TIP + (k > 0 && !s.wipe ? T("。这段没有转场，段头那一帧直接换；要一道缝换过去，在「转场」里挑一个") : "");
  return h("button", { class: "stybtn" + (text ? "" : " none") + (S.styOpen === k ? " open" : ""), title: (text ? text + "\n" : "") + tip,
    onclick: () => { S.styOpen = S.styOpen === k ? null : k; renderPane(); } }, text || T("接着前面"));
}
// 小面板：一种一行，名字加一排小钮（接着前面、效果自己的、这种效果的每个样子），挑一下算一步撤销，播放头照挑画风那样挪进这段
function secStylePanel(s, k, kinds, picked) {
  return h("div", { class: "stypan" }, kinds.map((K) => {
    const v = secStyleOf(s, K), prev = k > 0 ? (S.scene.secStyle[k - 1] || {})[K.type] : undefined;
    const set = (x) => {
      if (x) (s.style ||= {})[K.type] = x; else if (s.style) delete s.style[K.type];
      if (s.style && !Object.keys(s.style).length) delete s.style;
      showSec(k);
      picked();
    };
    const btn = (label, on, title, x) => h("button", { class: on ? "on" : "", title, onclick: () => set(x) }, label);
    return h("div", { class: "k" }, h("b", {}, EFFECTS[K.type].name),
      btn(T("接着前面"), !v, T("跟前一段一样；前面都没换过这一种的，是每样效果自己的"), undefined),
      v ? null : h("span", { class: "now" }, T("现在是{name}", { name: styleWord(K, prev) })),
      btn(styleWord(K, "own"), v === "own" || !!(K.one && v === K.one[0]), K.one ? K.one[2] : T("回到每样效果自己设置里的样子"), "own"),
      K.p.options.filter((o) => !K.one || o[0] !== K.one[0]).map(([id, nm, ds]) => btn(nm, v === id, ds, id)));
  }));
}
// A dropdown of [id, 名字, 一句话]: the 一句话 shows on hovering an option, and on the dropdown for the one picked.
function namedSelect(names, cur, what, onchange) {
  const s = selectEl(names.map(([id, nm]) => [id, nm]), cur || "", onchange);
  [...s.options].forEach((o, j) => (o.title = names[j][2]));
  const d = names.find(([id]) => id === (cur || ""));
  s.title = d ? T("{what}：{desc}", { what, desc: d[2] }) : what;
  return s;
}
// 每段算哪一类（"first" 或 SUGGEST 里的一个）
function suggestKinds() {
  const L = sectionLoudness().map((v) => v * SUGGEST_DB), secs = S.P.sections, n = L.length;
  const up = [...L].sort((x, y) => x - y), top = up[n - 1], med = n % 2 ? up[(n - 1) / 2] : (up[n / 2 - 1] + up[n / 2]) / 2;
  // 最响的几段：离最响那段比离中间那段近；整首都差不多响的歌也最多占三分之一的段
  const loudest = L.map((_, k) => k).sort((x, y) => L[y] - L[x]).slice(0, Math.ceil(n / 3));
  const high = new Set(loudest.filter((k) => L[k] >= (top + med) / 2));
  return secs.map((s, k) => {
    if (k === 0) return "first";
    const len = (k + 1 < n ? secs[k + 1].t : S.scene.duration) - s.t;
    if (high.has(k) && !(high.has(k - 1) && L[k] - L[k - 1] < 1)) return "high";   // 接着上一段最响的、没更响：不再炸一回
    if (L[k - 1] - L[k] >= SUGGEST_CLIFF) return "cliff";
    if (len < SUGGEST_SHORT && high.has(k + 1)) return "build";
    if (med - L[k] >= SUGGEST_LOW) return "low";
    return "mid";
  });
}
// 还只有一段的歌：照分轨里乐器进出切段，同一类的段配同一套颜色（做法在 web/sections.js）。回切了几刀
function autoSplit() {
  const P = S.P, F = S.scene && S.scene.F, pals = P.palettes || [];
  if (!F || !P.tracks.length || (P.sections || []).length > 1) return 0;
  const kinds = pals.length >= 2 ? Math.min(5, pals.length) : 5;
  const r = autoSections(F, P.tracks.map((t) => t.name), kinds);
  if (!r || !r.cuts.length) return 0;
  if (pals.length < 2) P.palettes = morePalettes(pals[0], kinds);
  const first = (P.sections && P.sections[0]) || {};
  P.sections = [{ ...first, t: 0, palette: r.kinds[0] }, ...r.cuts.map((t, k) => ({ t: Math.round(t * 100) / 100, palette: r.kinds[k + 1] }))];
  return r.cuts.length;
}
// 给镜头、转场都空着的段排上（只有一段的不排）。回排了几段
function arrangeShots() {
  if ((S.P.sections || []).length < 2) return 0;
  const kinds = suggestKinds(), n = kinds.length, turn = {};   // turn：每一类轮到第几个镜头、第几个转场
  let done = 0;
  S.P.sections.forEach((s, k) => {
    if (s.shot || s.wipe) return;
    done++;
    if (kinds[k] === "first") { s.shot = SUGGEST_FIRST; return; }
    const g = SUGGEST[kinds[k]], c = turn[kinds[k]] || (turn[kinds[k]] = [0, 0]);
    s.shot = kinds[k] === "low" && k >= n - 2 ? SUGGEST_END : g.shots[c[0]++ % g.shots.length];
    const wipe = g.wipes[c[1]++ % g.wipes.length];
    if (wipe) s.wipe = wipe;
  });
  return done;
}
function suggestShots(globals) {
  const cut = autoSplit(), done = arrangeShots();
  if (!cut && !done) return toast(S.P.sections.length < 2 ? T("听不出哪里换段：点「打点分段」自己分，再点这个") : T("每段都排过镜头或转场了，没动"));
  globals(false); renderPane();
  toast((cut ? T("照乐器进出分了 {n} 段、同一类的段配同一套颜色；", { n: cut + 1 }) : "") + T("照每段在整首里多响，给 {n} 段排上了镜头和转场，▶ 能一段段看", { n: done }), "ok");
}
function renderColors(pane) {
  const P = S.P;
  if (!P.palettes || !P.palettes.length) P.palettes = [{ bg: "#08060f", a: "#ff4f9a", b: "#4fd8ff", c: "#ffd166", hi: "#ffffff" }];
  const globals = (live) => { S.scene.applyGlobals(); S.tlBg = null; S.redraw = true; S.secSel = null; if (!live) commit(); else setDirty(true); };
  pane.append(h("h3", {}, T("几套颜色")), h("p", { class: "desc" }, T("每段用其中一套。效果里挑的「主色 / 副色 / 点缀 / 高光」就是这里的颜色，换段时会慢慢过渡。")));
  const tbl = h("div", { class: "tbl" });
  P.palettes.forEach((pal, k) => {
    tbl.append(h("div", { class: "r pal" }, h("b", { style: "width:52px" }, T("第 {n} 套", { n: k + 1 })),
      PALETTE_KEYS.map(([key, name]) => {
        const inp = h("input", { type: "color", title: name, value: pal[key] || "#000000" });
        inp.addEventListener("input", () => { pal[key] = inp.value; globals(true); });
        inp.addEventListener("change", () => { pal[key] = inp.value; globals(false); });
        return inp;
      }),
      h("span", { class: "sp" }),
      P.palettes.length > 1 ? h("button", { title: T("删掉这套"), onclick: () => {
        P.palettes.splice(k, 1);
        for (const s of P.sections || []) if ((s.palette || 0) >= k && s.palette > 0) s.palette--;
        globals(false); renderPane();
      } }, "✕") : null));
  });
  pane.append(tbl, h("small", {}, T("顺序：底色 · 主色 · 副色 · 点缀 · 高光")), h("div", { style: "margin:6px 0 4px" },
    h("button", { class: "small", onclick: () => { P.palettes.push({ ...P.palettes[P.palettes.length - 1] }); globals(false); renderPane(); } }, T("+ 再加一套（先照抄最后一套）"))));

  P.sections ||= [{ t: 0, palette: 0 }];
  P.sections.sort((a, b) => a.t - b.t);
  const cur = S.scene.sectionAt(audio().currentTime);
  pane.append(h("div", { class: "sec", style: "margin-top:14px" }, h("b", {}, T("分段")), h("span", { class: "sp" }),
    h("button", { class: "small", title: SUGGEST_TIP, onclick: () => suggestShots(globals) }, T("照建议排上")),
    h("button", { class: "small tap" + (S.tapSec ? " on" : ""), onclick: () => { S.tapSec = !S.tapSec; renderPane(); } }, S.tapSec ? T("打点中") : T("打点分段"))),
    h("p", { class: "desc" }, S.tapSec
      ? T("播放，每到新的一段开头按一下 Enter：在那儿分一段，颜色换下一套。按错了点那一行后面的 ✕。再点「打点中」停。")
      : T("每段从第几秒起、用哪套颜色、什么镜头、怎么换进来（转场）、从这段起换不换画风（前后半各用一种，时间条上段名前标「霓」「漫」）、换不换样子（天空、地面、圈这些换一种画法，标「样」）；▶ 从这段开头前一点放，看它怎么换过来。名字只是给自己看的，会显示在下面的时间条上。时间条上的分界线也能直接拖；在段名那条上双击加一条，分界线上右键拿掉。")));
  const st = h("div", { class: "tbl" }), kinds = secStyleKinds();
  P.sections.forEach((s, k) => {
    const t = h("input", { type: "number", class: "t", step: "0.01", value: (+s.t).toFixed(2) });
    t.addEventListener("change", () => { s.t = Math.max(0, +t.value || 0); globals(false); renderPane(); });
    const nm = h("input", { type: "text", class: "w", value: s.name || "", placeholder: T("名字") });
    nm.addEventListener("change", () => { s.name = nm.value || undefined; if (!s.name) delete s.name; globals(false); });
    const pick = (key, v) => { if (v) s[key] = v; else delete s[key]; globals(false); renderPane(); };
    st.append(h("div", { class: "r two" + (k === cur ? " cur" : "") },
      h("div", { class: "ln" },
        h("button", { title: T("从这段开头前 {s} 秒放起，看它怎么换进来", { s: SEC_LEAD }), onclick: () => { seek(s.t - SEC_LEAD); audio().play(); } }, "▶"), t, nm,
        selectEl(P.palettes.map((_, j) => [j, T("第 {n} 套", { n: j + 1 })]), s.palette || 0, (v) => { s.palette = +v; globals(false); }),
        P.sections.length > 1 ? h("button", { title: T("删掉这段（并进上一段）"), onclick: () => { P.sections.splice(k, 1); globals(false); renderPane(); } }, "✕") : null),
      h("div", { class: "ln ln2" },
        h("span", {}, T("镜头")), namedSelect(SHOT_NAMES, s.shot, T("这段的镜头"), (v) => pick("shot", v)),
        k > 0 ? [h("span", {}, T("转场")), namedSelect(WIPE_NAMES, s.wipe, T("怎么换进这段"), (v) => pick("wipe", v))]
          : h("span", { class: "none" }, T("第一段不用转场"))),
      h("div", { class: "ln ln2 ln3" }, h("span", {}, T("画风")), secLookCtl(s, k, pick)),
      kinds.length ? h("div", { class: "ln ln2 ln3 ln4" }, h("span", {}, T("样子")), secStyleBtn(s, k, kinds)) : null,
      kinds.length && S.styOpen === k ? secStylePanel(s, k, kinds, () => { globals(false); renderPane(); }) : null));
  });
  pane.append(st, h("button", { class: "small", onclick: () => {
    const t = r3(audio().currentTime);
    if (P.sections.some((s) => Math.abs(s.t - t) < 0.05)) return toast(T("这里已经是一段的开头了"));
    const prev = P.sections[S.scene.sectionAt(t)];
    P.sections.push({ t, palette: ((prev.palette || 0) + 1) % P.palettes.length, name: "" });
    P.sections.forEach((s) => { if (!s.name) delete s.name; });
    globals(false); renderPane();
  } }, T("+ 在播放头（{time}）这里分一段", { time: fmt(audio().currentTime) })));
}

// ---------------------------------------------------------------- lyrics
function tapSection() {
  const P = S.P, t = r3(audio().currentTime);
  if (P.sections.some((s) => Math.abs(s.t - t) < 0.3)) return;
  const prev = P.sections[S.scene.sectionAt(t)];
  P.sections.push({ t, palette: ((prev.palette || 0) + 1) % P.palettes.length });
  P.sections.sort((a, b) => a.t - b.t);
  S.scene.applyGlobals(); S.tlBg = null; S.redraw = true;
  commit(); renderPane();
  toast(T("在 {time} 分了一段", { time: fmt(t) }));
}
function lyrChanged(live) {
  S.lyrics.sort((a, b) => a.t - b.t);
  S.scene.setLyrics(S.lyrics);
  S.P.elements.forEach((c, i) => { if (c.type === "lyrics") S.scene.rebuild(i); });
  S.tlBg = null; S.redraw = true;
  if (!live) commit();
}
function renderLyrics(pane) {
  pane.append(h("div", { class: "sec" }, h("b", {}, T("歌词 {n} 句", { n: S.lyrics.length })), h("span", { class: "sp" }),
    h("button", { class: "small", title: T("读 .lrc、.srt、.vtt、.ass（带时间，同一时间的两行当原文和译文）、.txt（一行一句，时间之后打点）"), onclick: importLyrics }, T("从文件读…")),
    h("button", { class: "small", title: T("粘贴一段歌词，一行一句"), onclick: pasteLyrics }, T("粘贴…")),
    h("button", { class: "small tap" + (S.tap ? " on" : ""), onclick: () => { S.tap = !S.tap; if (S.tap && S.lyrSel < 0) S.lyrSel = 0; renderPane(); } }, S.tap ? T("打点中") : T("打点"))));
  pane.append(h("p", { class: "desc" }, S.tap
    ? T("播放，每句开唱时按一下 Enter：选中这句的开始时间就定在那一刻，自动跳到下一句。再点「打点中」停。")
    : T("改时间、原文、译文；▶ 从这句前面一点开始放。要一句句重新对时间，点「打点」。")));
  const tbl = h("div", { class: "tbl", id: "lyrtbl" });
  S.lyrics.forEach((L, k) => {
    const t = h("input", { type: "number", class: "t", step: "0.01", value: (+L.t).toFixed(2) });
    t.addEventListener("change", () => { L.t = Math.max(0, +t.value || 0); lyrChanged(); renderPane(); });
    const tx = h("input", { type: "text", class: "w", value: L.text || "", placeholder: T("原文") });
    tx.addEventListener("change", () => { L.text = tx.value; lyrChanged(); });
    const sb = h("input", { type: "text", class: "w", value: L.sub || "", placeholder: T("译文（可空）") });
    sb.addEventListener("change", () => { if (sb.value) L.sub = sb.value; else delete L.sub; lyrChanged(); });
    tbl.append(h("div", { class: "r" + (k === S.lyrSel ? " sel" : ""), "data-k": String(k), onclick: () => { S.lyrSel = k; for (const r of tbl.children) r.classList.toggle("sel", r === tbl.children[k]); } },
      h("button", { title: T("从这句前面一点开始放"), onclick: () => { seek(L.t - 1); audio().play(); } }, "▶"), t,
      h("div", { style: "flex:1;display:flex;flex-direction:column;gap:2px;min-width:0" }, tx, sb),
      h("button", { title: T("删掉这句"), onclick: (e) => { e.stopPropagation(); S.lyrics.splice(k, 1); lyrChanged(); renderPane(); } }, "✕")));
  });
  pane.append(tbl, h("button", { class: "small", onclick: () => {
    S.lyrics.push({ t: r3(audio().currentTime), text: T("新的一句") }); lyrChanged(); renderPane();
  } }, T("+ 在播放头（{time}）加一句", { time: fmt(audio().currentTime) })));
}
let lastLyr = -2;
function markLyric(t) {
  const tbl = $("#lyrtbl"); if (!tbl) return;
  let k = -1; for (let i = 0; i < S.lyrics.length; i++) if (S.lyrics[i].t <= t) k = i;
  if (k === lastLyr) return;
  lastLyr = k;
  [...tbl.children].forEach((r, i) => r.classList.toggle("cur", i === k));
  if (!audio().paused && tbl.children[k]) tbl.children[k].scrollIntoView({ block: "nearest" });
}
function tapLyric() {
  const k = S.lyrSel;
  if (k < 0 || k >= S.lyrics.length) return toast(T("没有选中的句子了"));
  const L = S.lyrics[k];
  L.t = r3(audio().currentTime);
  const keep = L;
  lyrChanged();
  S.lyrSel = Math.min(S.lyrics.indexOf(keep) + 1, S.lyrics.length);
  renderPane();
  const row = $(`#lyrtbl [data-k="${S.lyrSel}"]`); if (row) row.scrollIntoView({ block: "center" });
}
async function importLyrics() {
  const r = await api("/api/pick", { kind: "lyrics" });
  if (!r.path) return;
  const j = await api("/api/lyrics/import", { path: r.path });
  takeLyrics(j.lines, base(r.path));
}
function pasteLyrics() {
  const ta = h("textarea", { rows: 14, style: "width:100%", placeholder: T("一行一句") });
  openModal(h("h2", {}, T("粘贴歌词")), h("p", { class: "desc" }, T("一行一句。用了以后会开「打点」：播放，每句开唱时按 Enter。")), ta,
    h("div", { class: "btns" }, h("button", { onclick: closeModal }, T("算了")), h("button", { class: "hot", onclick: async () => {
      const j = await api("/api/lyrics/parse", { text: ta.value });
      if (!j.lines.length) return toast(T("没读到歌词"), "err");
      closeModal(); takeLyrics(j.lines, T("粘贴的"));
    } }, T("用这些"))));
  ta.focus();
}
function takeLyrics(lines, from) {
  if (!lines.length) return toast(T("没读到歌词"), "err");
  if (S.lyrics.length && !confirm(T("用{from}这 {n} 句换掉现在的 {m} 句？（可以撤销）", { from, n: lines.length, m: S.lyrics.length }))) return;
  let last = 0, first = -1;
  S.lyrics = lines.map((L, i) => {
    if (typeof L.t === "number") { last = L.t; return L; }
    if (first < 0) first = i;
    last += 3;
    return { ...L, t: r3(last) };
  });
  if (!S.P.elements.some((c) => c.type === "lyrics")) {
    const st = GUIDE.find((g) => g.lyrics), it = st.items[0];
    addElement("lyrics", null, { cfg: guideCfg(it, guideSel(GUIDE.indexOf(st) + ".0", it)), stay: true });
  }
  lyrChanged();
  if (first >= 0) { S.tap = true; S.lyrSel = first; toast(T("还没有时间的句子，播放着按 Enter 一句句打点")); }
  else toast(T("读进来 {n} 句", { n: lines.length }), "ok");
  showTab("lyr");
}

// ---------------------------------------------------------------- whole picture
function renderAll(pane) {
  const P = S.P;
  const g = (live) => { S.scene.applyGlobals(); S.scene.rebuildCamera(); S.redraw = true; if (!live) { commit(); renderTracks(); } else setDirty(true); };
  const cur = P.look || "neon";
  pane.append(h("h3", { style: "margin-top:0" }, T("画风")),
    h("div", { class: "styles looks" }, LOOKS.map(([id, nm, ds]) => h("button", { class: cur === id ? "on" : "", title: ds, onclick: () => setLook(id) }, nm, h("small", {}, ds)))),
    h("p", { class: "desc" }, T("这是整张画的：管发光、颗粒这些后期，也是每样效果的默认。每样效果在「效果」页它自己的设置里，还能单独挑霓虹灯或漫画块，混着搭。")));
  const title = h("input", { type: "text", value: P.title || "" });
  title.addEventListener("change", () => { P.title = title.value; $("#ptitle").textContent = P.title; commit(); });
  pane.append(h("div", { class: "pr" }, h("label", {}, T("歌名（出视频时当文件名）")), title));
  P.post ||= {};
  pane.append(h("h3", {}, T("画面")));
  for (const p of POST.params.filter((q) => !q.adv)) pane.append(control(p, P.post, g));
  const postAdv = POST.params.filter((q) => q.adv);
  const postOpt = (p) => (p.key === "tail" ? { def: S.scene.tailDef(), tag: T("跟画风"), what: T("画风") } : undefined);   // 没写时跟画风走
  if (postAdv.length) pane.append(h("details", {}, h("summary", {}, T("细调")), postAdv.map((p) => control(p, P.post, g, postOpt(p)))));
  pane.append(h("h3", {}, T("整屏明暗")), h("p", { class: "desc" }, T("整个画面跟着一条轨一亮一暗，鼓点会更有劲。")));
  P.pump ||= {};
  const pumpOpt = (p) => (p.key === "amount" ? { def: S.scene.pumpDef(), tag: T("跟画风"), what: T("画风") } : undefined);   // 没写时跟画风走
  for (const p of PUMP.params.filter((q) => !q.adv)) pane.append(control(p, P.pump, g, pumpOpt(p)));
  pane.append(h("h3", {}, T("镜头")), h("p", { class: "desc" }, T("整个画面跟着推近、慢慢漂。重击的抖在「重击」效果里调。")));
  P.camera ||= {};
  for (const p of CAMERA.params) pane.append(control(p, P.camera, g));
  pane.append(h("h3", {}, T("输出")), h("p", { class: "desc" }, T("{w}×{h}，", { w: S.scene.W, h: S.scene.H })),
    h("div", { class: "pr" }, h("label", {}, T("每秒几帧")), selectEl([[24, "24"], [30, "30"], [60, T("60（出得慢一倍）")]], P.fps || 30, (v) => { P.fps = +v; S.scene.fps = +v; commit(); })),
    h("p", { class: "desc" }, T("项目文件：{path}", { path: S.projPath })));
}

// 换画风：写 P.look（霓虹灯是不写），这套的后期只改它列的那几项；没单独调过打击感的效果跟着重画
function setLook(id) {
  const P = S.P, L = LOOKS.find((l) => l[0] === id);
  if (!L) return;
  if (id === "neon") delete P.look; else P.look = id;
  P.post = { ...(P.post || {}), ...L[3].post };
  if (P.pump && P.pump.track) P.pump.amount = L[3].pump;   // 设了整屏明暗的才改它多大，别的不动
  S.scene.applyGlobals(); S.scene.rebuildAll(); S.redraw = true;
  commit(); renderTracks(); renderPane(); placeOverlay();
  toast(T("换成「{name}」：没单独挑过画风的效果都跟着换", { name: L[1] }), "ok");
}

// ---------------------------------------------------------------- boxes on the picture
const BOX = {
  circle: {
    get: (c) => { const r = val(c, "r") * H(); return { x: val(c, "x") * W() - r, y: val(c, "y") * H() - r, w: 2 * r, h: 2 * r }; },
    set: (c, b) => { c.x = (b.x + b.w / 2) / W(); c.y = (b.y + b.h / 2) / H(); c.r = b.w / 2 / H(); },
  },
  rect: {
    get: (c) => { const w = val(c, "w") * W(), hh = val(c, "h") * H(); return { x: val(c, "x") * W() - w / 2, y: val(c, "y") * H() - hh / 2, w, h: hh }; },
    set: (c, b) => { c.x = (b.x + b.w / 2) / W(); c.y = (b.y + b.h / 2) / H(); c.w = b.w / W(); c.h = b.h / H(); },
  },
  image: {
    get: (c, inst) => { const hh = val(c, "height") * H(), w = hh * ((inst && inst.aspect) || 0.7); return { x: val(c, "x") * W() - w / 2, y: val(c, "bottom") * H() - hh, w, h: hh }; },
    set: (c, b) => { c.height = b.h / H(); c.x = (b.x + b.w / 2) / W(); c.bottom = (b.y + b.h) / H(); },
  },
  text: {
    get: (c) => { const w = val(c, "maxWidth") * W(), hh = val(c, "size") * 1.25 + val(c, "subSize") * 1.4; return { x: (W() - w) / 2, y: val(c, "y") * H() - val(c, "size") * 0.65, w, h: hh }; },
    set: (c, b) => { c.y = (b.y + val(c, "size") * 0.65) / H(); c.maxWidth = clamp(b.w / W(), 0.2, 1); },
  },
  hline: {
    get: (c) => ({ x: 0, y: val(c, "y") * H() - 14, w: W(), h: 28 }),
    set: (c, b) => { c.y = (b.y + 14) / H(); },
  },
  // 范围框（小星闪、闪电、落星）：没框过的照这样效果原来铺的那一片画；拖了就记 area = [左, 右, 上, 下]
  area: {
    get: (c, inst) => {
      const [x0, x1, y0, y1] = c.area ? [c.area[0] * W(), c.area[1] * W(), c.area[2] * H(), c.area[3] * H()] : inst && inst.home ? inst.home(W(), H()) : [0, W(), 0, H()];
      return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    },
    set: (c, b) => { c.area = [b.x / W(), (b.x + b.w) / W(), b.y / H(), (b.y + b.h) / H()].map(r3); },
  },
  span: {
    get: (c) => { const hz = val(c, "horizon") * H(), hh = val(c, "height") * H(); return { x: val(c, "x0") * W(), y: hz - hh, w: (val(c, "x1") - val(c, "x0")) * W(), h: hh }; },
    set: (c, b) => { c.x0 = b.x / W(); c.x1 = (b.x + b.w) / W(); c.height = b.h / H(); },
  },
};
// 蜡笔那几样：拖起来跟圈、图片块一样，写进项目的是另外几项。手电筒的圈一直在来回照，框跟着它走，记的是来回的正中间
const CRAYON_BOX = {
  torch: (c, inst) => {
    const [dx, dy] = inst && inst.wander ? inst.wander(S.scene.t ?? audio().currentTime) : [0, 0];
    return { kind: "circle", keys: ["x", "y", "r"], B: {
      get: (c) => { const r = val(c, "r") * H(); return { x: val(c, "x") * W() + dx * H() - r, y: (val(c, "y") + dy) * H() - r, w: 2 * r, h: 2 * r }; },
      set: (c, b) => { c.x = (b.x + b.w / 2 - dx * H()) / W(); c.y = (b.y + b.h / 2) / H() - dy; c.r = b.w / 2 / H(); },
    } };
  },
  burst: () => ({ kind: "circle", keys: ["x", "y", "size"], B: {
    get: (c) => { const d = val(c, "size") * H(); return { x: val(c, "x") * W() - d / 2, y: val(c, "y") * H() - d / 2, w: d, h: d }; },
    set: (c, b) => { c.x = (b.x + b.w / 2) / W(); c.y = (b.y + b.h / 2) / H(); c.size = b.w / H(); },
  } }),
  feet: () => ({ kind: "image", keys: ["x", "y", "h"], B: {
    get: (c, inst) => { const hh = val(c, "h") * H(), w = hh * ((inst && inst.aspect) || 0.86); return { x: val(c, "x") * W() - w / 2, y: val(c, "y") * H() - hh, w, h: hh }; },
    set: (c, b) => { c.h = b.h / H(); c.x = (b.x + b.w / 2) / W(); c.y = (b.y + b.h) / H(); },
  } }),
};
function dragBox(b0, hd, dx, dy, kind, inst) {
  if (hd === "move") {
    if (kind === "hline" || kind === "text") return { ...b0, y: b0.y + dy };
    if (kind === "span") return { ...b0, x: b0.x + dx };
    return { ...b0, x: b0.x + dx, y: b0.y + dy };
  }
  const L = hd.includes("w"), T = hd.includes("n");
  let x = b0.x, y = b0.y, x1 = b0.x + b0.w, y1 = b0.y + b0.h;
  if (L) x += dx; else x1 += dx;
  if (T) y += dy; else y1 += dy;
  let nw = Math.max(12, x1 - x), nh = Math.max(12, y1 - y);
  if (kind === "text") { const cx = b0.x + b0.w / 2; nw = Math.max(60, 2 * Math.abs((L ? x : x1) - cx)); return { x: cx - nw / 2, y: b0.y, w: nw, h: b0.h }; }
  if (kind === "span") { const bottom = b0.y + b0.h; nh = Math.max(12, bottom - (T ? b0.y + dy : b0.y)); return { x: L ? x1 - nw : b0.x, y: bottom - nh, w: nw, h: nh }; }
  if (kind === "circle" || kind === "image") {
    const asp = kind === "circle" ? 1 : (inst && inst.aspect) || 0.7;
    if (nw / b0.w > nh / b0.h) nh = nw / asp; else nw = nh * asp;
  }
  const ax = L ? b0.x + b0.w : b0.x, ay = T ? b0.y + b0.h : b0.y;
  return { x: L ? ax - nw : ax, y: T ? ay - nh : ay, w: nw, h: nh };
}
function selBox() {
  if (!S.sel || S.tab !== "fx") return null;
  const c = S.P.elements[S.sel.i];
  let kind = c && !c.off && EFFECTS[c.type] && EFFECTS[c.type].box;
  if (typeof kind === "function") kind = kind(c);
  if (!kind) return null;
  const inst = S.scene.elements[S.sel.i];
  if (CRAYON_BOX[kind]) return { c, inst, ...CRAYON_BOX[kind](c, inst) };
  if (inst && inst.place) return { c, kind, inst, ...panelBox(inst) };
  return { c, kind, B: BOX[kind], inst };
}
// 视频块：填了「开头放大到第几秒」的，放大那段摆在 focusX/Y/W/H，最后 0.6 秒滑回 x/y/w/h，出现、消失时还整块缩放。
// 选中框照这一帧画出来的那块放（跟 Panel.place 同一份算法）。放大那段拖改放大时的四项，平时改平时的四项；
// 滑回去那 0.6 秒两套都不是，框锁住不让拖。这一刻没画出来（还没出现、已经消失）的，框放在平时的位置。
const PANEL_LOCK_TIP = T("这 0.6 秒视频块正从放大缩回平时的位置，这时的位置是算出来的，拖不了。放大时的位置到前面放大那段里拖，平时的位置到缩回去以后拖。");
function panelBox(inst) {
  const t = S.scene.t ?? audio().currentTime, p = inst.place(t, W(), H()), c = inst.c;
  const drawn = inst.visible(t) && p.a > 0.002, sc = drawn ? p.sc : 1, mode = drawn ? p.mode : "own";
  const zooms = c.focusTo > 0;
  const tag = mode === "slide" ? T("正在缩回去，拖不了") : mode === "focus" ? T("放大时的位置") : zooms ? T("平时的位置") : "";
  if (mode === "slide") return { mode, tag, keys: [], B: { get: () => ({ x: p.cx - p.w / 2, y: p.cy - p.h / 2, w: p.w, h: p.h }), set: null } };
  const keys = mode === "focus" ? ["focusX", "focusY", "focusW", "focusH"] : ["x", "y", "w", "h"], [kx, ky, kw, kh] = keys;
  return { mode, tag, keys, B: {
    get: (c) => { const w = val(c, kw) * W() * sc, hh = val(c, kh) * H() * sc; return { x: val(c, kx) * W() - w / 2, y: val(c, ky) * H() - hh / 2, w, h: hh }; },
    set: (c, b) => { c[kx] = (b.x + b.w / 2) / W(); c[ky] = (b.y + b.h / 2) / H(); c[kw] = b.w / sc / W(); c[kh] = b.h / sc / H(); },
  } };
}
// 这个效果在刚画的那一帧里跟着镜头怎么动（[a,b,0,c,d,0,tx,ty,1]）；还没画过是 null。
// 横线画的时候写死 0.6，没有「跟镜头动多少」这一项
const boxXf = (c) => (S.scene.xf ? S.scene.xf(val(c, "depth") ?? 0.6) : null);
function placeOverlay() {
  const ov = $("#ov"), s = selBox();
  if (!s) { ov.hidden = true; return; }
  const r = $("#view").getBoundingClientRect(), sr = $("#stage").getBoundingClientRect(), k = r.width / W();
  const b = s.B.get(s.c, s.inst), m = boxXf(s.c);
  // 推近、歪着的段：框的中心照这一帧的镜头挪到画面上，宽高跟着放大，整个框跟着转
  let cx = b.x + b.w / 2, cy = b.y + b.h / 2, z = 1, turn = 0;
  if (m) { [cx, cy] = [m[0] * cx + m[3] * cy + m[6], m[1] * cx + m[4] * cy + m[7]]; z = Math.hypot(m[0], m[1]); turn = Math.atan2(m[1], m[0]); }
  const w = b.w * z, hh = b.h * z;
  ov.hidden = false;
  ov.dataset.kind = s.kind;
  ov.toggleAttribute("data-lock", !s.B.set);
  ov.title = s.B.set ? "" : PANEL_LOCK_TIP;
  Object.assign(ov.style, {
    left: r.left - sr.left + (cx - w / 2) * k + "px", top: r.top - sr.top + (cy - hh / 2) * k + "px", width: w * k + "px", height: hh * k + "px",
    transform: Math.abs(turn) > 1e-4 ? `rotate(${turn}rad)` : "",
  });
  $("#ovl").textContent = EFFECTS[s.c.type].name + (s.tag ? " · " + s.tag : "");
}
function wireOverlay() {
  const ov = $("#ov");
  ov.addEventListener("pointerdown", (e) => {
    const s = selBox(); if (!s) return;
    e.preventDefault();
    if (!s.B.set) { toast(PANEL_LOCK_TIP); return; }
    const hd = e.target.dataset.h || "move";
    const k = $("#view").getBoundingClientRect().width / W();
    const b0 = s.B.get(s.c, s.inst), x0 = e.clientX, y0 = e.clientY, i = S.sel.i;
    const keys = s.keys || { circle: ["x", "y", "r"], rect: ["x", "y", "w", "h"], image: ["x", "bottom", "height"], text: ["y", "maxWidth"], hline: ["y"], span: ["x0", "x1", "height"], area: [] }[s.kind];
    // 照按下那一刻的镜头，把屏幕上拖的距离换回效果自己的坐标（推近了拖得少、歪着的照歪的方向）
    const m0 = boxXf(s.c), det = m0 ? m0[0] * m0[4] - m0[1] * m0[3] : 1;
    const back = (X, Y) => (m0 ? [(m0[4] * X - m0[3] * Y) / det, (-m0[1] * X + m0[0] * Y) / det] : [X, Y]);
    ov.setPointerCapture(e.pointerId);
    let moved = false;
    const mv = (ev) => {
      moved = true;
      const [dx, dy] = back((ev.clientX - x0) / k, (ev.clientY - y0) / k);
      const b = dragBox(b0, hd, dx, dy, s.kind, s.inst);
      s.B.set(s.c, b);
      for (const key of keys) s.c[key] = r3(s.c[key]);
      S.scene.rebuild(i); s.inst = S.scene.elements[i];
      S.redraw = true; placeOverlay(); setDirty(true);
    };
    ov.addEventListener("pointermove", mv);
    ov.addEventListener("pointerup", () => { ov.removeEventListener("pointermove", mv); if (moved) { commit(); renderPane(); } }, { once: true });
  });
}

// ---------------------------------------------------------------- save, analyze, export
async function save(analyzeToo = false) {
  const lyr = lyrJSON() !== S.savedLyrics ? S.lyrics.map(({ t, text, sub }) => ({ t, text, sub })) : null;
  const r = await api("/api/save", { project: S.P, lyrics: lyr });
  if (!r.ok) { toast(T("没存上：{e}", { e: r.error || "" }), "err"); return false; }
  if (r.project && r.project.lyrics !== S.P.lyrics) S.P.lyrics = r.project.lyrics;
  S.savedLyrics = lyrJSON();
  setDirty(false);
  toast(T("存好了"), "ok");
  saveThumb();
  if (r.needAnalyze || analyzeToo) {
    if (r.needAnalyze) await runAnalyze();
  }
  return true;
}
// 存的时候把画面上现在这一帧缩成 480×270 的 jpg，存在项目文件旁边（首页卡片上用）；刚打开还没画过就不存
async function saveThumb() {
  if (!S.scene || !S.drawn || S.scene.lack) return;   // 还差几样没画好的那一帧也不存
  try {
    const src = $("#view"), c = h("canvas", { width: 480, height: 270 }), g = c.getContext("2d");
    const k = Math.max(480 / src.width, 270 / src.height), w = src.width * k, hh = src.height * k;   // 铺满、多的裁掉
    g.imageSmoothingQuality = "high";
    g.drawImage(src, (480 - w) / 2, (270 - hh) / 2, w, hh);
    const blob = await new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.86));
    if (blob) await fetch("/api/thumb", { method: "POST", body: blob });
  } catch (e) { report("thumb failed: " + e); }
}
// 首页卡片上「上回改的」：今天 14:02、昨天 09:30、3 天前、11月20日
function ago(sec) {
  const d = new Date(sec * 1000), now = new Date();
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const n = Math.round((day(now) - day(d)) / 86400000);
  const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  if (n <= 0) return T("今天 {hm}", { hm });
  if (n === 1) return T("昨天 {hm}", { hm });
  if (n < 30) return T("{n} 天前", { n });
  const v = { y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate(), mon: d.toLocaleString("en", { month: "short" }) };   // mon 给英文用
  return d.getFullYear() === now.getFullYear() ? T("{m}月{d}日", v) : T("{y}年{m}月{d}日", v);
}
async function runAnalyze() {
  await api("/api/analyze", {});
  const t = await waitTask(T("分析分轨"));
  if (t.error) return;
  const feats = await (await fetch("/api/features")).json(), before = S.featJSON;
  S.featJSON = feats;
  S.scene.setFeatures(feats);
  S.sparks.clear();
  closeModal();
  refreshAll();
  toast(T("分析好了"), "ok");
  alignNews(feats, before);
}
async function waitTask(title) {
  const lines = h("div", { class: "lines" }), bar = h("i");
  openModal(h("h2", {}, title), h("div", { class: "bar" }, bar), lines);
  for (;;) {
    const s = await api("/api/state"), t = s.task || {};
    lines.textContent = (t.lines || []).join("\n");
    lines.scrollTop = lines.scrollHeight;
    if (t.progress) bar.style.width = (100 * t.progress) + "%";
    if (!t.running) {
      if (t.error) $("#mcard").append(h("div", { class: "btns" }, h("button", { onclick: closeModal }, T("关上"))));
      return t;
    }
    await sleep(400);
  }
}
function openModal(...kids) { $("#mcard").replaceChildren(...kids.filter((k) => k != null && k !== false)); $("#modal").hidden = false; }   // 跟 h() 一样跳过 null（replaceChildren 会把它写成字）
function closeModal() { $("#modal").hidden = true; }

function exportDialog() {
  const sc = S.scene, t = audio().currentTime, si = sc.sectionAt(t), secs = sc.sections;
  const segFrom = secs[si].t, segTo = si + 1 < secs.length ? secs[si + 1].t : sc.duration;
  const dir = S.projPath.replace(/[\\/][^\\/]*$/, "");
  const d = new Date(), stamp = `${d.getMonth() + 1}${String(d.getDate()).padStart(2, "0")}-${String(d.getHours()).padStart(2, "0")}${String(d.getMinutes()).padStart(2, "0")}`;
  const outDir = dir + "\\" + T("出");   // 默认存到项目夹里的「出」（英文界面是 Exports）
  const name = (S.P.title || T("视频")).replace(/[\\/:*?"<>|]/g, "_");
  const out = h("input", { type: "text", style: "width:100%", value: `${outDir}\\${name}_${stamp}.mp4` });
  let range = "all";
  const from = h("input", { type: "number", step: "0.1", value: segFrom.toFixed(1) }), to = h("input", { type: "number", step: "0.1", value: segTo.toFixed(1) });
  const radio = (v, label) => h("label", {}, h("input", { type: "radio", name: "rg", checked: v === "all", onchange: () => (range = v) }), " " + label);
  const small = h("input", { type: "checkbox", checked: true });
  const est = Math.round(sc.duration * 1.05);
  openModal(h("h2", {}, T("出视频")),
    h("div", { class: "opt" }, h("b", {}, T("出哪一截 ")), radio("all", T("整首（{len}）", { len: fmt(sc.duration) })), radio("seg", secs[si].name ? T("播放头这一段「{name}」", { name: secs[si].name }) : T("播放头这一段")), radio("pick", T("自己填"))),
    h("div", { class: "opt" }, tNodes("自己填：从 {from} 秒 到 {to} 秒", { from, to })),
    h("div", { class: "opt" }, h("b", {}, T("存到")), h("div", { class: "file" }, out, h("button", { class: "small", onclick: async () => {
      const r = await api("/api/pick", { kind: "save", start: outDir, name: base(out.value) });
      if (r.path) out.value = r.path;
    } }, T("换…")))),
    h("div", { class: "opt" }, h("label", {}, small, T(" 另出一份 720p（手机看，小很多）"))),
    h("p", { class: "desc" }, T("{w}×{h}、每秒 {fps} 帧。整首大约 {min} 分钟出完，出的时候可以接着在这里看、改（改的不影响这次出的）。出之前会先存一下。", { w: sc.W, h: sc.H, fps: S.P.fps || 30, min: Math.ceil(est / 60) })),
    h("div", { class: "btns" }, h("button", { onclick: closeModal }, T("算了")), h("button", { class: "hot", onclick: async () => {
      const a = { out: out.value, small: small.checked };
      if (range === "seg") { a.from = segFrom; a.to = segTo; }
      if (range === "pick") { a.from = +from.value; a.to = +to.value; }
      if (S.dirty && !(await save())) return;
      const r = await api("/api/export/start", a);
      if (!r.ok) return toast(r.error || T("出不了"), "err");
      watchExport();
    } }, T("开始出"))));
}
let watching = false;
async function watchExport() {
  if (watching) return;
  watching = true;
  const pill = $("#pill"), bar = h("i"), info = h("div", { class: "desc" }), lines = h("div", { class: "lines", style: "max-height:90px" });
  const card = () => openModal(h("h2", {}, T("正在出视频")), h("div", { class: "bar" }, bar), info, lines,
    h("div", { class: "btns" }, h("button", { onclick: async () => { if (confirm(T("停掉这次？出了一半的不要了。"))) await api("/api/export/stop", {}); } }, T("停")), h("button", { onclick: closeModal }, T("先关上（在后台接着出）"))));
  card();
  pill.onclick = card;
  pill.hidden = false;
  let t;
  for (;;) {
    t = (await api("/api/state")).task || {};
    const p = t.progress || 0, el = (Date.now() / 1000 - (t.started || Date.now() / 1000));
    const eta = p > 0.02 ? Math.max(0, el / p - el) : null;
    bar.style.width = (100 * p) + "%";
    pill.textContent = T("出视频 {p}%", { p: Math.floor(100 * p) });
    info.textContent = (t.frames ? T("第 {a} / {b} 帧 · ", { a: t.frames[0], b: t.frames[1] }) : "") + T("出了 {time}", { time: fmt(el) }) + (eta != null ? T(" · 还要大约 {time}", { time: fmt(eta) }) : "");
    lines.textContent = (t.lines || []).slice(-6).join("\n");
    if (!t.running) break;
    await sleep(700);
  }
  watching = false;
  pill.hidden = true;
  if (t.error) { openModal(h("h2", {}, T("没出完")), h("p", {}, t.error), h("div", { class: "lines" }, (t.lines || []).join("\n")), h("div", { class: "btns" }, h("button", { onclick: closeModal }, T("关上")))); return; }
  openModal(h("h2", {}, T("出好了")), h("p", {}, t.out), t.small ? h("p", { class: "desc" }, T("手机看的：{path}", { path: t.small })) : null, h("p", { class: "desc" }, T("用了 {time}", { time: fmt(t.seconds || 0) })),
    h("div", { class: "btns" }, h("button", { onclick: () => api("/api/reveal", { path: t.out }) }, T("打开所在文件夹")), h("button", { class: "hot", onclick: () => api("/api/openfile", { path: t.out }) }, T("播放")), h("button", { onclick: closeModal }, T("关上"))));
}

// ---------------------------------------------------------------- home: open / new
async function showHome(back) {
  const home = $("#home"); home.hidden = false;
  const rec = await api("/api/recent");
  const open = async (path) => {
    if (S.dirty && !confirm(T("现在的改动还没存，直接打开别的？"))) return;
    await api("/api/open", { path }); location.href = "/";
  };
  const C = trackColors();
  let k = 0;
  const rise = () => ({ class: "rise", style: `animation-delay:${(k++) * 45}ms` });
  home.replaceChildren(h("div", { class: "hcard" },
    h("div", { class: "htop rise" }, h("img", { src: "/web/图标.png", alt: "" }), h("h1", {}, T("声声入画")), h("span", { class: "sp" }),
      themeButton(h("button", { class: "ghost" })), langButton(langBefore)),
    h("p", { class: "desc rise" }, T("把一首歌的分轨做成一整张会动的画：每条轨管画面里的一样东西，加上歌词、自己的图和片子，出 1080p 视频。画面全是照着声音画的。")),
    back ? h("button", { ...rise(), onclick: () => { home.hidden = true; history.replaceState(null, "", "/"); if (!S.scene) location.href = "/"; } }, T("← 回到正在编的")) : null,
    h("button", { class: "hot huge rise", style: "margin-top:22px", onclick: () => {
      if (S.dirty && !confirm(T("现在的改动还没存，直接新建？"))) return;
      runWizard(null);
    } }, T("＋ 新建一首")),
    h("p", { class: "hint rise" }, T("一步步来：放整首 → 放分轨 → 放歌词 → 跟着一样样加效果 → 出视频。")),
    h("button", { class: "rise", style: "margin-top:14px", onclick: async () => {
      if (S.dirty && !confirm(T("现在的改动还没存，直接打开示例？"))) return;
      await api("/api/demo", {});
      const t = await waitTask(T("准备示例：《铃儿响叮当》"));
      if (!t.error) location.href = "/";
    } }, T("先看个示例：《铃儿响叮当》")),
    h("p", { class: "hint rise" }, T("手边没有分轨也能先玩：一首程序自己合成的小曲（八条分轨、谱、歌词），画面已经搭好，能放、能改、能出视频。头一回点要现做，等几秒。")),
    h("h2", { class: "rise" }, T("最近的项目")),
    rec.length
      ? h("div", { class: "recs" }, rec.map((r, i) => h("div", { ...rise(), class: "rec rise" + (r.ok ? "" : " gone"), title: r.path, role: "button", tabindex: r.ok ? 0 : -1,
        onclick: r.ok ? () => open(r.path) : null, onkeydown: (e) => { if (r.ok && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); open(r.path); } } },
        r.thumb ? h("img", { class: "thumb", src: `/api/thumb?path=${encodeURIComponent(r.path)}&v=${r.thumb}`, alt: "" })
          : h("span", { class: "ini", style: `--ic:${C[(i * 3) % (C.length || 1)] || "var(--hot)"}` }, [...String(r.title || "?").trim()][0] || "?"),
        h("span", { class: "rt" }, h("b", {}, r.title),
          h("small", { class: "meta" }, h("span", { class: "fn" }, r.file), r.ok ? ` · ${ago(r.mtime)}` : null),
          r.ok ? null : h("span", { class: "lost" }, h("small", {}, T("找不到了")),
            h("button", { class: "small", onclick: async (e) => { e.stopPropagation(); await api("/api/recent/remove", { path: r.path }); showHome(back); } }, T("从列表里拿掉")))))))
      : h("p", { class: "hint" }, T("还没有。")),
    h("button", { class: "more rise", onclick: async () => { const r = await api("/api/pick", { kind: "project" }); if (r.path) open(r.path); } }, T("打开别的项目文件…"))));
}

// ---------------------------------------------------------------- menu, keys, wiring
function showMenu(x, y, items) {
  const m = $("#menu");
  m.replaceChildren(...items.map((it) => h("button", { onclick: () => { m.hidden = true; it.on(); } }, it.label, it.desc ? h("small", {}, it.desc) : null)));
  m.hidden = false;
  const r = m.getBoundingClientRect();
  m.style.left = Math.min(x, innerWidth - r.width - 8) + "px";
  m.style.top = Math.min(y, innerHeight - r.height - 8) + "px";
}
// 换语言要重载页面：有没存的改动先问，点「确定」先存再换
const langBefore = async () => !S.dirty || (confirm(T("换语言要重新载入页面。现在的改动先存上再换？")) && await save());
function wireStatic() {
  document.addEventListener("pointerdown", (e) => { const m = $("#menu"); if (!m.hidden && !m.contains(e.target)) m.hidden = true; }, true);
  // a clicked button keeps focus and would swallow the space bar (play / pause)
  document.addEventListener("click", (e) => { const b = e.target.closest && e.target.closest("button"); if (b) b.blur(); });
  for (const b of document.querySelectorAll("#tabs button")) b.onclick = () => showTab(b.dataset.tab);
  $("#bPlay").onclick = togglePlay;
  $("#bSave").onclick = () => save();
  $("#bUndo").onclick = undo;
  $("#bRedo").onclick = redo;
  $("#bExport").onclick = exportDialog;
  $("#bHome").onclick = () => { history.replaceState(null, "", "/?home"); showHome(true); };
  $("#bAddTrack").onclick = addTrack;
  themeButton($("#bTheme"));
  $("#bTheme").after(langButton(langBefore));
  window.addEventListener("themechange", () => {   // 换了颜色：分轨的颜色、波形、时间条都照新的一套重画
    S.css = null; S.sparks.clear(); S.tlBg = null; S.redraw = true;
    if (S.scene) { renderTracks(); if (S.tab === "fx") renderPane(); }
  });
  const a = audio();
  a.onplay = () => ($("#bPlay").textContent = "❚❚");
  a.onpause = () => { $("#bPlay").textContent = "▶"; S.redraw = true; };
  a.onseeked = () => (S.redraw = true);
  wireTimeline();
  wireOverlay();
  window.addEventListener("resize", () => { S.tlBg = null; S.redraw = true; placeOverlay(); });
  new ResizeObserver(() => { placeOverlay(); S.redraw = true; }).observe($("#stage"));
  window.addEventListener("beforeunload", (e) => { if (S.dirty) { e.preventDefault(); e.returnValue = ""; } });
  document.addEventListener("keydown", (e) => {
    if (!S.scene || !$("#home").hidden || document.getElementById("fxpick") || document.getElementById("tpick")) return;
    if (!$("#modal").hidden && e.code !== "Escape") return;   // 弹窗开着：空格、方向键这些不动播放
    const typing = /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement.tagName) && document.activeElement.type !== "range";
    if ((e.ctrlKey || e.metaKey) && e.code === "KeyS") { e.preventDefault(); save(); return; }
    if (typing) return;
    if ((e.ctrlKey || e.metaKey) && e.code === "KeyZ") { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
    if ((e.ctrlKey || e.metaKey) && e.code === "KeyY") { e.preventDefault(); redo(); return; }
    if (e.code === "Space") { e.preventDefault(); togglePlay(); }
    else if (e.code === "ArrowRight") { e.preventDefault(); seek(audio().currentTime + (e.shiftKey ? 1 : 5)); }
    else if (e.code === "ArrowLeft") { e.preventDefault(); seek(audio().currentTime - (e.shiftKey ? 1 : 5)); }
    else if (e.code === "Home") seek(0);
    else if (e.code === "Delete" && S.secSel != null) { e.preventDefault(); removeSection(S.secSel); }
    else if ((e.code === "Enter" || e.code === "NumpadEnter") && S.tap && S.tab === "lyr") { e.preventDefault(); tapLyric(); }
    else if ((e.code === "Enter" || e.code === "NumpadEnter") && S.tapSec && S.tab === "col") { e.preventDefault(); tapSection(); }
    else if (e.code === "Escape") { $("#menu").hidden = true; if (S.secSel != null) { S.secSel = null; S.redraw = true; } if (!$("#modal").hidden && !watching) closeModal(); }
  });
}

boot().catch((e) => { report("editor startup failed: " + (e.stack || e)); toast(T("打不开：{e}", { e: e.message }), "err"); });
