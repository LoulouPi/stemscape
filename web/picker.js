// SPDX-License-Identifier: GPL-3.0-or-later
// 挑效果的面板：每样一张卡，卡上是拿这首歌自己的分析画出来的样子；点一张，右边放大、照这首歌循环着动；
// 有几种「样子」的在右边挑；按「加上」（或双击卡片、回车）才放进画面。
// 预览用一个单独的 Scene（同一套画面引擎、1920×1080 画，缩小贴到卡上），只在面板开着时画。
import { Scene } from "./scene.js";
import { EFFECTS } from "./schema.js";
import { h, fmt } from "./ui.js";
import { CUTS } from "./features.js";
import { CRAYON } from "./starters.js";
import { t, tNodes } from "./i18n.js";

const GROUPS = [
  [t("背景"), t("画面最底下那层：天和地"), ["sky", "floor"]],
  [t("画面中间"), t("跟着旋律、和弦、鼓在画面里动的主角"), ["ring", "stars", "beams", "lightning"]],
  [t("跟着每一下"), t("一下一下的小动作，给鼓、拍手、哔声这类"), ["sparks", "glints", "beep"]],
  [t("大动作"), t("整个画面一起动，给一首里只响几下的声音"), ["impact", "glitch"]],
  [t("蜡笔"), t("手画的蜡笔样子，加上就摆好了，位置、大小在右边调"), CRAYON],
  [t("字和图"), t("歌词、歌名卡、你的图、弹琴的片子"), ["lyrics", "title", "image", "panel"]],
];
const LOOP = 4;                       // 大预览循环几秒
const TW = 384, TH = 216;             // 卡片缩略图的像素
const BW = 880, BH = 495;             // 大预览的像素

let PV = null;                        // { scene, cv }：预览用的那个画面，整个编辑器只开一个（WebGL 画布有数量上限）

export const styleParam = (type) => (EFFECTS[type]?.params || []).find((p) => p.kind === "style") || null;
export const styleName = (c) => {
  const sp = styleParam(c.type);
  if (!sp) return "";
  const o = sp.options.find((x) => x[0] === (c.style || sp.def));
  return o ? o[1] : "";
};

function trackKeys(type) { return (EFFECTS[type]?.params || []).filter((p) => p.kind === "track" || p.kind === "tracks"); }

// 这一样跟着的分轨在这首歌里哪 4 秒最热闹（照响度加起来最大的那段）
function busiest(F, names) {
  const fps = F.fps, n = Math.round(LOOP * fps);
  let best = -1, at = 0;
  for (const name of names) {
    const env = F.tracks[name]?.env;
    if (!env || env.length <= n) continue;
    let s = 0;
    for (let i = 0; i < n; i++) s += env[i];
    for (let i = n; i < env.length; i++) {
      s += env[i] - env[i - n];
      if (s > best) { best = s; at = (i - n + 1) / fps; }
    }
  }
  if (best < 0) {   // 没跟分轨的：照整首最响的那段
    const e = F.mix.energy || F.mix.env;
    let m = -1;
    for (let i = 0; i < e.length; i += 10) if (e[i] > m) { m = e[i]; at = i / fps; }
    at = Math.max(0, at - LOOP / 2);
  }
  return Math.max(0, Math.min(at, F.duration - LOOP - 0.1));
}

// 背景图还没挑图时，预览里垫的示意画：傍晚、远山、一间亮着灯的小屋。只在面板里画，不进项目
const DEMO = "demo:scene";
let demoArt = null;
function demoScene() {
  if (demoArt) return demoArt;
  const cv = document.createElement("canvas"), g = cv.getContext("2d"), W = (cv.width = 1600), H = (cv.height = 900);
  const sky = g.createLinearGradient(0, 0, 0, H * 0.72);
  sky.addColorStop(0, "#3d3a78"); sky.addColorStop(0.55, "#c76b8f"); sky.addColorStop(1, "#ffc58a");
  g.fillStyle = sky; g.fillRect(0, 0, W, H);
  g.fillStyle = "#fff0c4"; g.beginPath(); g.arc(1130, 470, 82, 0, 7); g.fill();
  for (const [y, a, k, c] of [[560, 70, 0.0052, "#8a5a8e"], [650, 55, 0.0075, "#5b4a86"], [745, 34, 0.0043, "#2f3563"]]) {   // 三层山
    g.fillStyle = c; g.beginPath(); g.moveTo(0, H);
    for (let x = 0; x <= W; x += 8) g.lineTo(x, y - a * Math.sin(x * k + y) - a * 0.4 * Math.sin(x * k * 2.7 + 1));
    g.lineTo(W, H); g.fill();
  }
  g.fillStyle = "#20244a"; g.fillRect(420, 610, 190, 140); g.beginPath(); g.moveTo(395, 616); g.lineTo(515, 520); g.lineTo(635, 616); g.fill(); g.fillRect(565, 530, 24, 60);
  g.fillStyle = "#ffd36b"; g.fillRect(450, 645, 46, 46); g.fillRect(535, 645, 46, 46);
  for (const [x, s] of [[250, 1.1], [330, 0.8], [720, 0.95], [1390, 1.25], [1480, 0.9]]) { g.fillStyle = "#1b2146"; for (let i = 0; i < 3; i++) { g.beginPath(); g.moveTo(x, 590 - 60 * s + i * 45 * s); g.lineTo(x - (34 + i * 16) * s, 660 + i * 45 * s); g.lineTo(x + (34 + i * 16) * s, 660 + i * 45 * s); g.fill(); } }
  return (demoArt = cv);
}

export function openFxPicker(ctx) {
  // ctx: { P, features, assets, lyrics, key, track, suggest(type) -> cfg, standIn(type) -> 拿来演示的分轨名, backdrop(type) -> [cfg], count(type), onAdd(type, cfg), colorOf(name) }
  document.getElementById("fxpick")?.remove();
  if (!PV) {
    const cv = document.createElement("canvas");
    PV = { cv, key: ctx.key, scene: new Scene({ width: 1920, height: 1080, fps: 30, elements: [] }, ctx.features, ctx.assets, cv, (m) => console.warn("预览", m)) };
  }
  const sc = PV.scene;
  // 换了项目、改了颜色和分段、换了画风、换了歌词：每回打开照现在的来。
  // 每段的镜头、转场不带：卡片上要看的是这一样本身，镜头一放大一歪，东西就挪出小框了。每段挑的画风、样子也不带：卡片都照
  // 整首的画风、卡上那个样子画
  if (PV.key !== ctx.key) { sc.setFeatures(ctx.features); PV.key = ctx.key; }
  const sections = (ctx.P.sections || []).map(({ shot, wipe, look, style, ...s }) => s);
  // 光晕散多远没写的，照这首歌算（跟画风、看这首歌里有没有写打击感的），不照卡上那几样重算
  const post = { ...(ctx.P.post || {}), tail: ctx.P.post?.tail ?? Scene.prototype.tailDef.call({ P: ctx.P }) };
  Object.assign(sc.P, { palettes: ctx.P.palettes, sections, post, fonts: ctx.P.fonts, look: ctx.P.look, palFade: ctx.P.palFade, title: ctx.P.title, elements: [] });
  sc.applyGlobals();
  sc.assets = ctx.assets; sc.ctx.images = { ...ctx.assets.images, [DEMO]: demoScene() }; sc.ctx.videos = ctx.assets.videos;
  sc.setLyrics(ctx.lyrics || []);
  const F = sc.F;

  const types = Object.keys(EFFECTS).filter((ty) => EFFECTS[ty].pick !== false && (!ctx.track || trackKeys(ty).length));
  const groups = GROUPS.map(([name, desc, list]) => [name, desc, list.filter((ty) => types.includes(ty))]).filter((g) => g[2].length);
  const rest = types.filter((ty) => !GROUPS.some((g) => g[2].includes(ty)));
  if (rest.length) groups.push([t("别的"), "", rest]);

  const st = { sel: null, style: {}, cfg: {}, t0: {}, th: {}, open: true, raf: 0, start: performance.now(), cards: {} };
  // 这一样拿来预览、加进去用的设置：照猜的分轨配好；预览时没猜到的分轨拿最热闹的一条顶上
  const cfgOf = (ty) => {
    if (!st.cfg[ty]) {
      const cfg = ctx.suggest(ty) || {};
      const demo = { ...cfg };
      for (const p of trackKeys(ty).slice(0, 1)) if (demo[p.key] == null || (Array.isArray(demo[p.key]) && !demo[p.key].length)) {
        const s = ctx.standIn(ty);
        if (s) demo[p.key] = p.kind === "tracks" ? [s] : s;
      }
      if (ty === "image" && !demo.src && ctx.imageSrc) demo.src = ctx.imageSrc;   // 项目里已经有图的，拿它演示
      if (ty === "backdrop" && !demo.src) demo.src = ctx.sceneSrc || DEMO;
      if (ty === "torch" || ty === "eyes") { delete demo.from; delete demo.to; }   // 加的时候只给一段，预览里一直在
      const names = trackKeys(ty).flatMap((p) => [].concat(demo[p.key] || [])).filter((n) => n !== CUTS);
      st.cfg[ty] = { cfg, demo, names };
      st.t0[ty] = ty === "title" ? 0 : ty === "lyrics" && ctx.lyrics?.length ? lyricStart(ctx.lyrics) : busiest(F, names.slice(0, 1));   // 歌名卡在片头
      if (ty === "eyes") st.t0[ty] = Math.max(st.t0[ty], Math.min(3, F.duration - LOOP));   // 从头睁起的，等都睁开
    }
    return st.cfg[ty];
  };
  const withStyle = (ty, cfg) => {
    const sp = styleParam(ty), s = st.style[ty];
    return sp && s && s !== sp.def ? { ...cfg, style: s } : { ...cfg };
  };
  const sceneFor = (ty) => [...ctx.backdrop(ty), { type: ty, ...withStyle(ty, cfgOf(ty).demo) }];
  // 画面里摆两摞：选中的那样（右边大的）在前，正在画缩略图的那样在后，画的时候只露一摞（sc.view）。蜡笔的贴图交给后台线程
  // 烘（r.later），翻着卡片不卡；没烘好以前那一样画出来什么都没有
  const pile = { big: 0, small: 0 };
  const put = (which, list) => {
    const els = sc.P.elements, at = which === "big" ? 0 : pile.big;
    for (; pile[which] > 0; pile[which]--) { els.splice(at, 1); sc.removeEl(at); }
    sc.r.later = true;
    try { for (const c of list) { els.splice(at + pile[which], 0, c); sc.insertEl(at + pile[which]); pile[which]++; } } finally { sc.r.later = false; }
  };
  const show = (which, t) => {
    const at = which === "big" ? 0 : pile.big;
    sc.view = { els: new Set(Array.from({ length: pile[which] }, (_, i) => at + i)) };
    sc.render(t);
  };
  // 摆好这一样。拉炮、彩纸隔好几秒才来一回：循环从炸之前一秒起，缩略图取炸开以后
  const setUp = (which, ty) => {
    put(which, sceneFor(ty));
    if ((ty !== "popper" && ty !== "confetti") || st.th[ty] != null) return;
    const inst = sc.elements[(which === "big" ? 0 : pile.big) + pile[which] - 1], all = (inst?.shots || inst?.bursts || []).map((b) => b.t).filter((x) => x < F.duration - 1.5);
    const at = all.find((x) => x >= Math.max(1, st.t0[ty])) ?? all[all.length - 1];
    if (at == null) return;
    st.t0[ty] = Math.max(0, at - 1); st.th[ty] = at - st.t0[ty] + (ty === "popper" ? 0.2 : 0.45);
  };

  // ---- 画面
  const big = h("canvas", { width: BW, height: BH });
  const side = h("div", { class: "side" });
  const grid = h("div", { class: "grid" });
  const close = () => { st.open = false; cancelAnimationFrame(st.raf); box.remove(); document.removeEventListener("keydown", onKey, true); };
  const add = (ty) => { close(); ctx.onAdd(ty, withStyle(ty, cfgOf(ty).cfg)); };
  const onKey = (e) => {
    if (e.code === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
    else if ((e.code === "Enter" || e.code === "NumpadEnter") && st.sel) { e.preventDefault(); e.stopPropagation(); add(st.sel); }
  };

  for (const [name, desc, list] of groups) {
    grid.append(h("div", { class: "grp" }, h("h4", {}, name, desc ? h("small", {}, desc) : null),
      h("div", { class: "cards" }, list.map((ty) => {
        const E = EFFECTS[ty], sp = styleParam(ty), n = ctx.count(ty), fit = ctx.track && ctx.suits(ty);
        const cv = h("canvas", { width: TW, height: TH });
        const card = h("button", { class: "fxc" + (fit ? " fit" : ""), title: t("点一下在右边看大的；双击直接加上"), onclick: () => pick(ty), ondblclick: () => add(ty) },
          h("div", { class: "th" }, cv, fit ? h("span", { class: "fitb" }, t("适合")) : null, sp ? h("span", { class: "many" }, t("{n} 种样子", { n: sp.options.length })) : null),
          h("div", { class: "nm" }, E.name, n ? h("small", {}, t("画面里有 {n} 个", { n })) : null),
          h("div", { class: "ds" }, E.desc));
        st.cards[ty] = { card, cv, drawn: false };
        return card;
      }))));
  }

  const title = ctx.track ? h("span", {}, tNodes("给「{track}」加一样效果", { track: h("b", { style: `color:${ctx.colorOf(ctx.track)}` }, ctx.track) })) : t("加一样效果");
  const box = h("div", { id: "fxpick", onclick: close },
    h("div", { class: "card fxp", onclick: (e) => e.stopPropagation() },
      h("div", { class: "hd" }, h("h2", {}, title),
        h("small", {}, t("卡片上就是这首歌放进去的样子；点一张在右边放大看，双击或按「加上」放进画面")),
        h("span", { class: "sp" }), h("button", { class: "ghost", title: t("关上（Esc）"), onclick: close }, "✕")),
      grid, side));
  document.body.append(box);
  document.addEventListener("keydown", onKey, true);

  function pick(ty) {
    st.sel = ty; st.start = performance.now();
    for (const [k, c] of Object.entries(st.cards)) c.card.classList.toggle("on", k === ty);
    const E = EFFECTS[ty], sp = styleParam(ty), info = cfgOf(ty);
    const follows = trackKeys(ty).map((p) => [p, [].concat(info.cfg[p.key] || [])]).filter(([, v]) => v.length);
    const demoOnly = !follows.length && info.names.length;
    side.replaceChildren(...[
      big,
      h("h3", {}, E.name),
      h("p", { class: "desc" }, E.desc),
      sp ? h("div", { class: "styles" }, h("div", { class: "lab" }, t("样子")), sp.options.map(([id, nm, ds]) => h("button", {
        class: (st.style[ty] || sp.def) === id ? "on" : "", title: ds || "",
        onclick: () => { st.style[ty] = id; st.cards[ty].drawn = false; st.next = null; pick(ty); },
      }, nm, ds ? h("small", {}, ds) : null))) : null,
      follows.length
        ? h("div", { class: "follow" }, follows.map(([p, v]) => h("div", {}, t("{label}：", { label: p.label }), v.map((n, i) => [i ? t("、") : "", n === CUTS ? h("b", {}, t("每段开头")) : h("b", { style: `color:${ctx.colorOf(n)}` }, n)]))))
        : h("div", { class: "follow" }, demoOnly ? t("这首歌里没找到它最适合跟的那类分轨，预览先拿「{name}」演示；加上以后在右边挑跟哪条。", { name: info.names[0] }) : t("不跟分轨。")),
      ty === "image" && !info.cfg.src ? h("p", { class: "hint" }, info.demo.src ? t("预览借了项目里已有的那张图；加上以后在右边「图」那里放你要的图。") : t("加上以后在右边「图」那里放一张透明底的图。")) : null,
      ty === "backdrop" ? h("p", { class: "hint" }, info.demo.src === DEMO ? t("这张画只是示意；加上以后在右边「图」那里挑你自己的，没挑之前画面上什么都不画。") : t("预览借了项目里已有的那张图；加上以后在右边「图」那里放你要的图。")) : null,
      info.cfg.to > 0 ? h("p", { class: "hint" }, t("加上以后只在播放头这一段出现（{a}–{b}），在右边能改。", { a: fmt(info.cfg.from), b: fmt(info.cfg.to) })) : null,
      h("div", { class: "acts" }, h("button", { onclick: close }, t("算了")), h("button", { class: "hot", onclick: () => add(ty) }, t("加上"))),
    ].filter(Boolean));   // replaceChildren 见到 null 会写成「null」
    setUp("big", ty);
  }

  // 卡片缩略图一帧画一张，不一下卡住（贴图没烘好的等烘好）；大预览每帧照循环的时刻画
  const queue = groups.flatMap((g) => g[2]);
  const tick = () => {
    if (!st.open) return;
    const next = queue.find((ty) => !st.cards[ty].drawn);
    if (next && st.next !== next) { setUp("small", next); st.next = next; }
    if (next && !sc.r.bakes.size) {
      const t = st.t0[next];
      show("small", t + (st.th[next] ?? thumbAt(F, cfgOf(next).names[0], t)));
      const c = st.cards[next];
      c.cv.getContext("2d").drawImage(PV.cv, 0, 0, TW, TH);
      c.drawn = true; c.card.classList.add("ready");
      st.next = null;
      if (!queue.some((ty) => !st.cards[ty].drawn)) put("small", []);
    }
    if (st.sel) {
      const t = st.t0[st.sel] + ((performance.now() - st.start) / 1000) % LOOP;
      show("big", t);
      big.getContext("2d").drawImage(PV.cv, 0, 0, BW, BH);
    }
    st.raf = requestAnimationFrame(tick);
  };
  pick(ctx.first && types.includes(ctx.first) ? ctx.first : (ctx.track && queue.find((ty) => ctx.suits(ty))) || queue[0]);
  st.raf = requestAnimationFrame(tick);
}

// 缩略图在循环里哪一刻截：跟着的那条轨在这 4 秒里第一下响过之后一点点（火花、闪电这类正炸开）
function thumbAt(F, name, t0) {
  const evs = name ? F.events(name) : [];
  const e = evs.find((x) => x.t > t0 + 0.8 && x.t < t0 + LOOP - 0.3);
  return e ? e.t - t0 + 0.07 : LOOP / 2;
}
function lyricStart(lines) {
  const L = lines.find((l) => l.t > 20) || lines[0];
  return Math.max(0, L.t - 0.5);
}
