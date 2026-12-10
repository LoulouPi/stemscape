// SPDX-License-Identifier: GPL-3.0-or-later
// A new song, step by step: 1 the whole song, 2 the stems, 3 the lyrics; then the editor's 「跟着搭」 takes over.
// Every file dropped or picked is copied into the song's own project folder.
import { $, h, api, toast, upload, dropZone, selectEl, fmt, base, sleep, matchPart, bandTracks, bandWhat, trackAudio, fileB64, alignNews } from "./ui.js";
import { ROLE_NAMES, LOOKS } from "./schema.js";
import { themeButton, langButton } from "./theme.js";
import { t } from "./i18n.js";

const STEPS = [[t("歌"), t("整首歌")], [t("分轨"), t("每条分轨")], [t("歌词"), t("歌词和时间")], [t("开始搭"), t("一样样加效果")]];
// 新建的一首默认漫画块：项目一建好就写上 look 和这套画风的后期（老项目不动，没写 look 的照旧是霓虹灯）
const NEW_LOOK = LOOKS.find((l) => l[0] === "pop");
const AUDIO = /\.(wav|flac|mp3|m4a|ogg|aiff?)$/i;
const W = { P: null, step: 1, el: null, lines: null, playing: null, tapK: 0, score: null };

export async function runWizard(P) {
  W.P = P;
  W.step = P && P.setup ? P.setup.step || 1 : 1;
  W.el = $("#wizard");
  W.el.hidden = false;
  $("#home").hidden = true;
  if (P && P.lyrics) { try { W.lines = await (await fetch(P.lyrics)).json(); } catch (e) { W.lines = null; } }
  document.addEventListener("keydown", onKey);
  render();
}

// 往页面里放一串东西，空的（条件不成立给的 null）先滤掉：append 收到 null 会把它写成字「null」
const put = (el, ...kids) => el.append(...kids.filter((k) => k != null));

async function reload() { W.P = await api("/api/project"); }
async function save(lyrics) {
  const r = await api("/api/save", { project: W.P, lyrics: lyrics || null });
  if (!r.ok) throw new Error(r.error || t("没存上"));
  if (r.project) W.P.lyrics = r.project.lyrics;
}
async function go(step) {
  if (W.P) { W.P.setup = { step }; await save(); }
  W.step = step;
  stopAll();
  render();
}
function stopAll() {
  const a = $("#audio"); a.pause();
  if (W.playing) { W.playing.pause(); W.playing = null; }
}

function render() {
  const rail = h("div", { class: "wrail" }, h("div", { class: "logo" }, t("声声入画")), h("div", { class: "wsub" }, t("新的一首")),
    STEPS.map(([name, sub], i) => h("div", { class: "wst" + (i + 1 === W.step ? " on" : i + 1 < W.step ? " done" : "") },
      h("b", {}, i + 1 < W.step ? "✓" : String(i + 1)), h("div", {}, name, h("small", {}, sub)))),
    h("span", { class: "sp" }),
    themeButton(h("button", { class: "ghost small" })),
    langButton(),
    h("button", { class: "small", onclick: () => { location.href = "/?home"; } }, t("回首页（做到这一步的都存着）")));
  const body = h("div", { class: "wbody" });
  W.el.replaceChildren(rail, body);
  [step1, step2, step3][W.step - 1](body);
}
const nav = (back, next, nextLabel = t("下一步"), ok = true) => h("div", { class: "wnav" },
  back ? h("button", { onclick: back }, t("← 上一步")) : h("span"), h("span", { class: "sp" }),
  h("button", { class: "hot big", disabled: !ok, onclick: next }, nextLabel));

// ---------------------------------------------------------------- 1 the whole song
async function step1(body) {
  const st = await api("/api/settings");
  const P = W.P;
  const name = h("input", { type: "text", class: "big", value: P ? P.title || "" : "", placeholder: t("歌名") , disabled: false });
  const dir = h("input", { type: "text", value: st["项目放在"] || st["默认放在"], disabled: !!P });
  const where = h("small", {});
  const showWhere = () => { where.textContent = P ? t("项目在：{path}", { path: await_path || "" }) : t("会建在：{path}", { path: `${dir.value}\\${name.value.trim() || t("新歌")}\\` }); };
  let await_path = (await api("/api/state")).path;
  showWhere();
  name.addEventListener("input", showWhere);
  dir.addEventListener("input", showWhere);
  const has = P && P.audio;
  const info = h("div", { class: "got" }, has ? songInfo() : null);
  const ensure = async () => {
    if (W.P) {
      if (name.value.trim() && name.value.trim() !== W.P.title) W.P.title = name.value.trim();
      return;
    }
    if (!name.value.trim()) { name.focus(); throw new Error(t("先写歌名")); }
    await api("/api/setup/new", { name: name.value.trim(), dir: dir.value.trim(), look: NEW_LOOK[0], post: NEW_LOOK[3].post });
    await reload();
  };
  const took = async (r) => {
    W.P.audio = r.url;
    for (const t of W.P.tracks || []) if (t.band) t.file = r.url;   // 频段轨跟着换的整首走
    if (!W.P.title || W.P.title === "新歌" || W.P.title === t("新歌")) W.P.title = name.value.trim() || r.name;   // 服务建项目时没给名字用的那个
    await save();
    toast(t("整首放进来了"), "ok");
    render();
  };
  body.append(
    h("h1", {}, t("1 · 先放整首歌")),
    h("p", { class: "desc" }, t("整首混好的那个音频（wav、mp3 都行）。画面整体的明暗跟着它走，出视频时也用它的声音。")),
    h("div", { class: "pr" }, h("label", {}, t("歌名")), name),
    h("div", { class: "pr" }, h("label", {}, t("项目放在哪个文件夹")), h("div", { class: "file" }, dir,
      P ? null : h("button", { class: "small", onclick: async () => { const r = await api("/api/pick", { kind: "folder", start: dir.value }); if (r.path) { dir.value = r.path; showWhere(); } } }, t("换…"))), where),
    dropZone(has ? t("换一个整首：拖进来") : t("把整首歌拖到这里"), AUDIO, async (files) => {
      try { await ensure(); toast(t("在传……")); await took(await upload("mix", files[0])); } catch (e) { toast(e.message, "err"); }
    }, "audio", async (paths) => {
      try { await ensure(); await took(await api("/api/import", { kind: "mix", path: paths[0] })); } catch (e) { toast(e.message, "err"); }
    }),
    info,
    nav(null, async () => { try { await ensure(); await save(); go(2); } catch (e) { toast(e.message, "err"); } }, t("下一步：分轨"), !!has));
}
function songInfo() {
  const a = $("#audio");
  if (a.getAttribute("src") !== W.P.audio) a.src = W.P.audio;
  const len = h("span", {});
  a.onloadedmetadata = () => (len.textContent = t("，{len}", { len: fmt(a.duration) }));
  if (a.duration) len.textContent = t("，{len}", { len: fmt(a.duration) });
  return [h("b", {}, t("✓ 整首")), h("span", {}, W.P.title), len, h("button", { class: "small", onclick: (e) => {
    if (a.paused) { a.play(); e.target.textContent = t("停"); } else { a.pause(); e.target.textContent = t("听一下"); }
  } }, t("听一下"))];
}

// ---------------------------------------------------------------- 2 the stems
function step2(body) {
  const P = W.P;
  const list = h("div", { class: "stems" });
  const add = async (r) => {
    let name = r.name;
    while (P.tracks.some((t) => t.name === name)) name += "_2";
    P.tracks.push({ name, file: r.url, role: r.role });
  };
  const after = async () => { autoScore(); await save(); render(); };
  const drawList = () => {
    list.replaceChildren(...(P.tracks.length ? P.tracks.map((tk, i) => {
      const nm = h("input", { type: "text", value: tk.name });
      nm.addEventListener("change", async () => {
        const v = nm.value.trim();
        if (!v || P.tracks.some((x, j) => j !== i && x.name === v)) { nm.value = tk.name; return toast(t("名字空了或者重了"), "err"); }
        tk.name = v;
        const g = await api("/api/role", { name: v });
        if (!tk.roleSet) tk.role = g.role;
        await save(); drawList();
      });
      return h("div", { class: "stem" },
        h("button", { class: "small", title: tk.band ? t("只听这一段频率（整首滤出来的，听个大概）") : t("只听这一条"), onclick: (e) => listen(tk, e.target) }, "▶"),
        nm,
        h("span", { class: "is" }, tk.band ? t("管") : t("是")),
        tk.band ? h("span", { class: "band", title: t("从整首里滤出来的这一段频率；「跟着搭」会拿它当这几类分轨配效果") }, t("{what}（整首的 {lo}–{hi} Hz）", { what: bandWhat(tk), lo: tk.band[0], hi: tk.band[1] }))
          : selectEl(ROLE_NAMES, tk.role || "other", async (v) => { tk.role = v; tk.roleSet = true; await save(); }),
        tk.notes ? h("span", { class: "tag", title: t("谱：{name}", { name: partName(tk.notes) }) }, t("有谱")) : null,
        h("button", { class: "small x", title: t("不要这条"), onclick: async () => { P.tracks.splice(i, 1); await save(); drawList(); } }, "✕"));
    }) : [h("p", { class: "hint" }, t("还没有分轨。"))]));
  };
  drawList();
  put(body,
    h("h1", {}, t("2 · 放分轨")),
    h("p", { class: "desc" }, t("一首歌拆开的各条（底鼓、贝斯、主唱、钢琴……），每条一个音频文件。画面里每样东西跟着其中一条动。")),
    h("p", { class: "desc" }, t("每条后面先猜好了它「是什么」，下一步「跟着搭」会照这个建议哪条轨配哪样效果；猜错了就改。▶ 只放这一条，听不出是什么就点一下。")),
    h("p", { class: "desc" }, t("手上没有分轨也行：点下面「没有分轨，只用整首」，从整首里按高低分出三条——低频（底鼓、贝斯这些）、中频（人声、旋律、和弦）、高频（踩镲、军鼓）。效果照样一样样加，只是分得没有真分轨清楚。")),
    dropZone(t("把分轨拖到这里（可以一次拖好几个）"), AUDIO, async (files) => {
      for (const [k, f] of files.entries()) {
        toast(t("在传 {k}/{n}：{name}", { k: k + 1, n: files.length, name: f.name }));
        try { await add(await upload("stem", f)); } catch (e) { toast(e.message, "err"); }
      }
      await after();
    }, "audio-multi", async (paths) => {
      for (const p of paths) { try { await add(await api("/api/import", { kind: "stem", path: p })); } catch (e) { toast(e.message, "err"); } }
      await after();
    }),
    h("div", { class: "or" }, h("button", { class: "small", onclick: async (e) => {
      const b = e.currentTarget, 字 = b.textContent;
      const r = await api("/api/pick", { kind: "folder" });
      if (!r.path) return;
      // 拷几个 G 要等一会儿：钮上一直写着在拷，出错、没有音频都说出来（以前这里出错页面上什么都不显示）
      b.disabled = true; b.textContent = t("在拷整个文件夹，大的要等一会儿……");
      try {
        const j = await api("/api/import", { kind: "stems-folder", path: r.path });
        if (!Array.isArray(j.files)) throw new Error(j.error || t("拷文件夹没成"));
        if (!j.files.length) return toast(t("这个文件夹里没有音频文件（wav、mp3、flac……）：{path}", { path: r.path }), "err");
        for (const f of j.files) await add(f);
        await after();
        toast(t("放进来 {n} 条", { n: j.files.length }), "ok");
      } catch (err) { toast(t("拷文件夹没成：{e}", { e: err.message }), "err"); }
      finally { if (b.isConnected) { b.disabled = false; b.textContent = 字; } }
    } }, t("或者选一整个文件夹…")), " ",
      h("button", { class: "small", title: t("从整首里按高低分出低频、中频、高频三条，当分轨用"), onclick: async () => {
        if (P.tracks.length && !confirm(t("把现在这 {n} 条分轨换成从整首分出来的低频、中频、高频三条？", { n: P.tracks.length }))) return;
        P.tracks = bandTracks(P.audio);
        await save(); render();
        toast(t("从整首分出了低频、中频、高频三条"), "ok");
      } }, t("没有分轨，只用整首"))),
    h("h3", {}, t("分轨 {n} 条", { n: P.tracks.length })), list,
    h("h3", {}, t("谱（可以不放）")),
    h("p", { class: "desc" }, t("有这首的 MIDI 就放进来：照名字配到各条分轨，配上的后面标「有谱」，落星、光柱这些就知道每个音的音高和长短。没配上的，进编辑器后在分轨卡上点「♪ 接谱」自己挑。")),
    dropZone(W.score ? t("换一份：拖进来") : t("把 MIDI 拖到这里（.mid）"), /\.(mid|midi|json)$/i, async (files) => {
      try { toast(t("在传……")); await useScore(await upload("notes", files[0])); } catch (e) { toast(e.message, "err"); }
    }, "notes", async (paths) => {
      try { await useScore(await api("/api/import", { kind: "notes", path: paths[0] })); } catch (e) { toast(e.message, "err"); }
    }),
    W.score ? h("div", { class: "got" }, h("b", {}, t("✓ 谱")), h("span", {}, t("{name}，里面 {rows} 条，配上了 {n} 条分轨", { name: W.score.name, rows: W.score.rows.length, n: P.tracks.filter((x) => x.notes && x.notes.file === W.score.url).length }))) : null,
    nav(() => go(1), async () => {
      if (!P.tracks.length) {
        if (!confirm(t("一条分轨都没有：就从整首里按高低分出低频、中频、高频三条来用？"))) return;
        P.tracks = bandTracks(P.audio);
      }
      await save();
      const ok = await analyze();
      if (ok) go(3);
    }, t("下一步：分析分轨，然后放歌词")));
}
// 放进来一份谱：列出里面有哪几条，照名字配给还没谱的分轨
async function useScore(r) {
  if (!r.ok) throw new Error(r.error || t("放不进来"));
  const sc = await api("/api/score", { path: r.url });
  if (!sc.ok) throw new Error(sc.error || t("读不了这份谱"));
  if (!sc.tracks.length) throw new Error(t("这份谱里一个音都没有"));
  const old = W.score;
  if (old) for (const t of W.P.tracks) if (t.notes && t.notes.file === old.url) delete t.notes;   // 换一份：先拿掉旧那份配的
  W.score = { url: r.url, name: base(r.path || r.name), rows: sc.tracks };
  const n = autoScore();
  await save();
  toast(n ? t("配上了 {n} 条分轨", { n }) : t("名字一条都对不上，进编辑器后在分轨卡上自己挑"), n ? "ok" : "");
  render();
}
// 一条谱只配一条分轨（鼓轨里分着取各种鼓的不算），从最像的配起；已经有谱的分轨不动
function autoScore() {
  const sc = W.score;
  if (!sc) return 0;
  const P = W.P, pairs = [], usedRow = new Set();
  P.tracks.forEach((t, i) => {
    if (t.band) return;                                  // 频段轨是整首里的一段，不配谱
    if (t.notes) {
      const j = sc.rows.findIndex((r) => t.notes.file === sc.url && !t.notes.pitches && Object.entries(r.spec).every(([k, v]) => t.notes[k] === v));
      if (j >= 0) usedRow.add(j);
      return;
    }
    sc.rows.forEach((r, j) => { const m = matchPart(r, t.name, t.role); if (m.score >= 1.2) pairs.push({ i, j, ...m }); });
  });
  pairs.sort((a, b) => b.score - a.score || a.i - b.i);
  const done = new Set();
  for (const p of pairs) {
    if (done.has(p.i) || (!p.pitches && usedRow.has(p.j))) continue;
    P.tracks[p.i].notes = { file: sc.url, ...sc.rows[p.j].spec, ...(p.pitches ? { pitches: p.pitches } : {}) };
    done.add(p.i);
    if (!p.pitches) usedRow.add(p.j);
  }
  return done.size;
}
function partName(n) {
  const file = W.score && n.file === W.score.url ? W.score.name : base(n.file);
  const part = n.track != null ? n.track : n.instrument || null;
  return (part != null ? t("{file}「{name}」", { file, name: part }) : file) + (n.pitches ? t("，只取 {list} 号音", { list: n.pitches.join(t("、")) }) : "");
}
function listen(t, btn) {
  const a = $("#audio"); a.pause();
  if (W.playing && W.playing.dataset.n === t.name) { W.playing.pause(); W.playing = null; btn.textContent = "▶"; return; }
  if (W.playing) W.playing.pause();
  for (const b of document.querySelectorAll(".stem button.small")) if (b.textContent === "■") b.textContent = "▶";
  const el = trackAudio(t); el.dataset.n = t.name; el.play(); W.playing = el; btn.textContent = "■";
  el.onended = () => { btn.textContent = "▶"; };
}
async function analyze() {
  await api("/api/analyze", {});
  const lines = h("div", { class: "lines" });
  W.el.querySelector(".wbody").append(h("h3", {}, t("在分析……（一条几秒）")), lines);
  for (;;) {
    const tk = (await api("/api/state")).task || {};
    lines.textContent = (tk.lines || []).join("\n"); lines.scrollTop = lines.scrollHeight;
    if (!tk.running) {
      if (tk.error) { toast(t("分析出错：{e}", { e: tk.error }), "err"); return false; }
      try { alignNews(await (await fetch("/api/features")).json()); } catch (e) { /* 只是说一声 */ }
      return true;
    }
    await sleep(400);
  }
}

// ---------------------------------------------------------------- 3 the lyrics
function step3(body) {
  const lines = W.lines;
  const timed = lines && lines.length && lines.every((L) => typeof L.t === "number");
  const use = (ls) => { W.lines = ls; W.tapK = Math.max(0, ls.findIndex((L) => typeof L.t !== "number")); render(); };
  body.append(h("h1", {}, t("3 · 放歌词")),
    h("p", { class: "desc" }, t("带时间的歌词文件（.lrc）、字幕文件（.srt、.vtt、.ass）直接就能用，同一时间的两行当原文和译文；只有字的，粘贴进来以后边放歌边按 Enter，一句句定从哪开始唱。没有歌词也可以跳过。")));
  if (!lines) {
    const ta = h("textarea", { rows: 10, placeholder: t("把歌词粘贴在这里，一行一句。\n要带译文的话，先打好时间，进编辑器的「歌词」页再加。") });
    body.append(
      dropZone(t("把歌词或字幕文件拖到这里（.lrc、.srt、.vtt、.ass、.txt）"), /\.(lrc|srt|vtt|ass|ssa|txt|json)$/i, async (files) => {
        const j = await api("/api/lyrics/parse", { name: files[0].name, b64: await fileB64(files[0]) });
        if (!j.lines.length) return toast(t("这个文件里没读到歌词"), "err");
        use(j.lines);
      }, "lyrics", async (paths) => {
        const j = await api("/api/lyrics/import", { path: paths[0] });
        use(j.lines);
      }),
      h("div", { class: "or" }, t("或者粘贴：")), ta,
      h("div", { style: "margin-top:8px" }, h("button", { onclick: async () => {
        const j = await api("/api/lyrics/parse", { text: ta.value });
        if (!j.lines.length) return toast(t("还没粘贴歌词"), "err");
        use(j.lines);
      } }, t("用这些歌词"))),
      nav(() => go(2), finish, t("这首不要歌词，开始搭 →")));
    return;
  }
  if (timed) {
    body.append(h("div", { class: "got" }, h("b", {}, t("✓ 歌词 {n} 句，都有时间", { n: lines.length }))),
      h("div", { class: "lyrprev" }, lines.slice(0, 12).map((L) => h("div", {}, h("span", {}, fmt(L.t)), L.text)), lines.length > 12 ? h("div", {}, "……") : null),
      h("div", { style: "margin:10px 0" }, h("button", { class: "small", onclick: () => { W.lines = lines.map((L) => ({ ...L, t: null })); W.tapK = 0; render(); } }, t("时间不对，重新打一遍")),
        " ", h("button", { class: "small", onclick: () => { W.lines = null; render(); } }, t("换别的歌词"))),
      nav(() => go(2), finish, t("开始搭 →")));
    return;
  }
  // tapping
  const a = $("#audio");
  if (a.getAttribute("src") !== W.P.audio) a.src = W.P.audio;
  const k = W.tapK, L = lines[k];
  const big = h("div", { class: "tapbox" },
    h("div", { class: "tprev" }, k > 0 ? lines[k - 1].text : t("（开头）")),
    h("div", { class: "tnow" }, L ? L.text : t("打完了")),
    h("div", { class: "tnext" }, lines[k + 1] ? lines[k + 1].text : ""));
  const time = h("span", { class: "ttime" }, fmt(a.currentTime || 0));
  const tick = () => { if (!W.el.isConnected || W.step !== 3) return; time.textContent = fmt(a.currentTime || 0); requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  put(body,
    h("p", { class: "desc" }, t("点「从头放」，每句开唱的那一下按 Enter（或点大按钮）。按早了晚了没关系，之后能在编辑器里拖；按错了按 ← 退回一句重按。")),
    h("div", { class: "tapctl" }, h("button", { onclick: () => { a.currentTime = 0; a.play(); } }, t("从头放")),
      h("button", { onclick: () => { if (a.paused) a.play(); else a.pause(); } }, t("暂停 / 接着放")),
      h("button", { onclick: () => back() }, t("← 退回一句")), time,
      h("span", { class: "sp" }), h("small", {}, t("第 {k} / {n} 句", { k: Math.min(k + 1, lines.length), n: lines.length }))),
    big,
    L ? h("button", { class: "hot huge", onclick: tap }, t("这一句开始唱了（Enter）")) : null,
    nav(() => go(2), finish, L ? t("先不打了，开始搭 →") : t("开始搭 →"), true));
}
function tap() {
  const a = $("#audio"), L = W.lines[W.tapK];
  if (!L) return;
  if (a.paused) return toast(t("先点「从头放」"));
  L.t = Math.round(a.currentTime * 1000) / 1000;
  W.tapK++;
  render();
}
function back() {
  const a = $("#audio");
  if (W.tapK <= 0) return;
  W.tapK--;
  const prev = W.lines[W.tapK];
  a.currentTime = Math.max(0, (W.tapK > 0 && typeof W.lines[W.tapK - 1].t === "number" ? W.lines[W.tapK - 1].t : (prev.t || a.currentTime)) - 1);
  prev.t = null;
  render();
}
function onKey(e) {
  if (W.el.hidden || W.step !== 3) return;
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) return;
  if (e.code === "Enter" || e.code === "NumpadEnter") { e.preventDefault(); tap(); }
  else if (e.code === "ArrowLeft") { e.preventDefault(); back(); }
  else if (e.code === "Space") { e.preventDefault(); const a = $("#audio"); if (a.paused) a.play(); else a.pause(); }
}
async function finish() {
  stopAll();
  let lyrics = null;
  if (W.lines && W.lines.length) {
    // untapped lines get spread after the last tapped one so nothing is lost; they can be moved in the editor
    let last = 0;
    lyrics = W.lines.map((L) => { if (typeof L.t === "number") { last = L.t; return L; } last += 3; return { ...L, t: Math.round(last * 1000) / 1000 }; });
  }
  delete W.P.setup;
  W.P.guide = true;
  await save(lyrics);
  location.href = "/";
}
