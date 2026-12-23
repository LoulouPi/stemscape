// SPDX-License-Identifier: GPL-3.0-or-later
// Small helpers shared by the editor and the new-song pages.
import { t } from "./i18n.js";
export const $ = (s, el = document) => el.querySelector(s);
export const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
export const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
export const fmt = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`;
export const rgb = (c) => `rgb(${c.map((v) => Math.round(clamp(v) * 255)).join(",")})`;
export const rgbHex = (c) => "#" + c.slice(0, 3).map((v) => Math.round(clamp(v) * 255).toString(16).padStart(2, "0")).join("");
export const base = (p) => String(p || "").split(/[\\/]/).pop();
export const r3 = (v) => Math.round(v * 1000) / 1000;

export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "style") el.style.cssText = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (typeof v !== "string" && k in el) el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}
export function selectEl(opts, cur, onchange) {
  const s = h("select", { onchange: () => { s.blur(); onchange(s.value); } }, opts.map(([v, l]) => h("option", { value: String(v) }, l)));
  s.value = String(cur ?? "");
  return s;
}
export async function api(path, body) {
  const r = await fetch(path, body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok && j && j.error) throw new Error(j.error);
  return j;
}
// 一个文件的原始字节转成 base64：歌词文件交给服务那边认编码（浏览器只会当 UTF-8 读，GBK 的会变乱码）
export async function fileB64(file) {
  const u = new Uint8Array(await file.arrayBuffer());
  let s = "";
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}
export function report(msg) { fetch("/api/log", { method: "POST", body: String(msg) }).catch(() => {}); }
export function toast(msg, kind = "", ms = 0) {
  const d = h("div", { class: kind }, msg);
  $("#toast").append(d);
  setTimeout(() => d.remove(), ms || (kind === "err" ? 6000 : 2600));
}
// 分析完，谱跟声音对齐的结果说一声：哪份自动挪了多少、哪份对不上（跟上一回分析一样的不再说）
export function alignNews(feats, before) {
  const old = new Map((before?.scoreAlign || []).map((r) => [r.file, r]));
  const out = [];
  for (const r of feats?.scoreAlign || []) {
    const o = old.get(r.file);
    if (o && o.shift === r.shift && o.ok === r.ok) continue;
    const v = { name: base(r.file), s: Math.abs(r.shift).toFixed(2) };
    if (r.shift) out.push([r.shift > 0 ? t("谱「{name}」跟声音差了 {s} 秒，整份往后挪齐了。不对的话在分轨卡「♪ 谱」里改", v) : t("谱「{name}」跟声音差了 {s} 秒，整份往前挪齐了。不对的话在分轨卡「♪ 谱」里改", v), "ok"]);
    else if (!r.ok) out.push([t("谱「{name}」跟声音对不太上（速度或者开头可能不一样），落星、光柱这些会跟歌错开。分轨卡「♪ 谱」里能手动挪", v), "err"]);
  }
  for (const [m, k] of out) toast(m, k, 9000);
}
// A file dropped on the page goes into the project folder (streamed, not held in memory).
export async function upload(kind, file) {
  const r = await fetch(`/api/upload?kind=${kind}&name=${encodeURIComponent(file.name)}`, { method: "POST", body: file });
  const j = await r.json().catch(() => ({}));
  if (!j.ok) throw new Error(j.error || t("没传上：{name}", { name: file.name }));
  return j;
}
// A drop area that also has a "选…" button (the button opens the system file dialog on the server side).
export function dropZone(text, accept, onFiles, pickKind, onPicked) {
  const z = h("div", { class: "drop" }, h("div", { class: "dt" }, text),
    pickKind ? h("button", { class: "small", onclick: async (e) => {
      e.stopPropagation();
      const r = await api("/api/pick", { kind: pickKind });
      if (r.path) onPicked(r.path.split("\n").filter(Boolean));
    } }, t("选文件…")) : null);
  z.addEventListener("dragover", (e) => { e.preventDefault(); z.classList.add("over"); });
  z.addEventListener("dragleave", () => z.classList.remove("over"));
  z.addEventListener("drop", async (e) => {
    e.preventDefault(); z.classList.remove("over");
    // 拖进来的是文件夹：照里面的文件算（items 要在这一下同步取出来，await 以后就读不到了）
    const entries = [...(e.dataTransfer.items || [])].map((it) => it.webkitGetAsEntry?.()).filter(Boolean);
    let all = [...e.dataTransfer.files];
    if (entries.some((en) => en.isDirectory)) {
      toast(t("在读文件夹……"));
      all = (await Promise.all(entries.map(entryFiles))).flat().sort((a, b) => a.name.localeCompare(b.name, "zh"));
    }
    const files = all.filter((f) => !accept || accept.test(f.name));
    if (!files.length) return toast(entries.some((en) => en.isDirectory) ? t("文件夹里没有能放这里的文件") : t("这里放不了这种文件"), "err");
    onFiles(files);
  });
  return z;
}
// 拖进来的一项（文件或文件夹）里所有的文件；文件夹一层层往下读，readEntries 一回最多给 100 个，读到空为止
function entryFiles(en) {
  if (en.isFile) return new Promise((ok) => en.file(ok, () => ok(null))).then((f) => (f ? [f] : []));
  if (!en.isDirectory) return Promise.resolve([]);
  const rd = en.createReader(), got = [];
  return new Promise((ok) => {
    const more = () => rd.readEntries(async (es) => {
      if (!es.length) return ok((await Promise.all(got.map(entryFiles))).flat());
      got.push(...es); more();
    }, () => ok([]));
    more();
  });
}

// ---------------------------------------------------------------- 谱（MIDI 或我们的谱 json）配分轨
// 打击乐通道（第 10 通道）里各种鼓的音号：一条鼓轨里只取这条分轨那种鼓
export const GM_DRUMS = { kick: [35, 36], snare: [37, 38, 40], clap: [39], hat: [42, 44, 46], hit: [49, 52, 55, 57] };
const DRUM_NAMES = [[[35, 36], t("底鼓")], [[37, 38, 40], t("军鼓")], [[39], t("拍手")], [[42, 44, 46], t("踩镲")], [[49, 52, 55, 57], t("镲片")], [[41, 43, 45, 47, 48, 50], t("通鼓")]];
const NOTE = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
export const noteName = (p) => NOTE[p % 12] + (Math.floor(p / 12) - 1);
// 一行谱的大白话：多少个音、音域（鼓轨写里面有哪几种鼓）
export function partInfo(r) {
  if (r.drum && r.pitches) {
    const kinds = DRUM_NAMES.filter(([ps]) => ps.some((p) => r.pitches.includes(p))).map(([, n]) => n);
    return kinds.length ? t("{n} 个音 · 鼓（{kinds}）", { n: r.notes, kinds: kinds.join(t("、")) }) : t("{n} 个音 · 鼓", { n: r.notes });
  }
  return t("{n} 个音", { n: r.notes }) + (r.lo != null ? ` · ${noteName(r.lo)}–${noteName(r.hi)}` : "") + (r.drum ? t(" · 鼓") : "");
}
const norm = (s) => String(s || "").toLowerCase().replace(/[\s_\-·.,()（）[\]【】0-9]+/g, "");
// 一行谱跟一条分轨有多配：名字一样 3、一个包着另一个 2、中文字有两个以上、占一半以上相同 1.5 起、猜的「是什么」一样 1.5、
// 鼓轨里有这种鼓 1.2（带上 pitches 只取这种鼓）。回 { score, pitches }
export function matchPart(r, stemName, stemRole) {
  const a = norm(r.trackName ?? r.name), b = norm(stemName);
  let score = 0;
  if (a && b) {
    if (a === b) score = 3;
    else if (a.includes(b) || b.includes(a)) score = 2;
    else {
      const wide = (s) => new Set([...s].filter((c) => c.charCodeAt(0) > 127));
      const A = wide(a), B = wide(b), same = [...B].filter((c) => A.has(c)).length;
      const ratio = same / Math.max(1, Math.max(A.size, B.size));
      if (same >= 2 && ratio >= 0.5) score = 1 + ratio;   // 只同一个「鼓」字的（底鼓、军鼓）不算
    }
  }
  if (r.role && r.role === stemRole) score = Math.max(score, 1.5);
  const gm = GM_DRUMS[stemRole];
  if (score < 2 && r.drum && gm && r.pitches) {
    const ps = gm.filter((p) => r.pitches.includes(p));
    if (ps.length && r.pitches.some((p) => !ps.includes(p))) return { score: Math.max(score, 1.2), pitches: ps };
  }
  return { score, pitches: null };
}
// 给一条分轨挑默认的那行：最配的；都不配就挑音最多的
// ---------------------------------------------------------------- 没有分轨：整首按频段分成三条
// 项目里照普通分轨记：file 指整首，多一个 band: [低, 高]（Hz）；analyze 拿整首滤出这一段，再照常量响度、起音。
// 一条频段轨兼几种「是什么」，「跟着搭」照这个配：低的当底鼓、贝斯，中间当人声、旋律、和弦，高的当踩镲、军鼓。
export const BANDS = [
  { name: t("低频"), band: [20, 150], role: "kick", what: t("底鼓、贝斯这些") },     // name 是新建时写进项目的轨名：跟着语言
  { name: t("中频"), band: [150, 2000], role: "keys", what: t("人声、旋律、和弦这些") },
  { name: t("高频"), band: [2000, 12000], role: "hat", what: t("踩镲、军鼓这些") },
];
const BAND_ROLES = { low: ["kick", "sub", "bass"], mid: ["pad", "keys", "lead", "vocal", "chorus", "guitar"], high: ["hat", "snare", "clap"] };
const bandKind = ([lo, hi]) => (hi <= 250 ? "low" : lo >= 1500 ? "high" : "mid");
export const bandTracks = (audio) => BANDS.map((b) => ({ name: b.name, file: audio, band: [...b.band], role: b.role }));
export const bandRoles = (t) => (t && t.band ? BAND_ROLES[bandKind(t.band)] : null);
export const bandWhat = (t) => BANDS.find((b) => bandKind(b.band) === bandKind(t.band)).what;
// 只听一条分轨。频段轨是整首过两道高通、两道低通（浏览器自带的滤波，听个大概）
let actx = null;
export function trackAudio(t) {
  const el = new Audio(t.file);
  if (t.band) {
    actx ||= new AudioContext();
    let node = actx.createMediaElementSource(el);
    for (const [type, f] of [["highpass", t.band[0]], ["highpass", t.band[0]], ["lowpass", t.band[1]], ["lowpass", t.band[1]]]) {
      const b = actx.createBiquadFilter();
      b.type = type; b.frequency.value = f;
      node.connect(b); node = b;
    }
    node.connect(actx.destination);
    if (actx.state === "suspended") actx.resume();
  }
  return el;
}

export function bestPart(rows, stemName, stemRole) {
  let best = -1, bi = 0;
  rows.forEach((r, i) => { const s = matchPart(r, stemName, stemRole).score * 1e6 + r.notes; if (s > best) { best = s; bi = i; } });
  return bi;
}
