// SPDX-License-Identifier: GPL-3.0-or-later
// The render page: export frame by frame, take shots, or just play (no editing). The editor is editor.js.
import { Scene, loadFonts, loadAssets } from "./scene.js";
import { t } from "./i18n.js";

const $ = (id) => document.getElementById(id);

async function post(url, body, type = "application/json") {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": type }, body });
  return r.json();
}
function report(msg) { post("/api/log", String(msg), "text/plain").catch(() => {}); }
window.addEventListener("error", (e) => report("error: " + e.message + " @" + e.filename + ":" + e.lineno));
window.addEventListener("unhandledrejection", (e) => report("rejection: " + (e.reason && (e.reason.stack || e.reason.message) || e.reason)));

async function main() {
  const job = await (await fetch("/api/job")).json();
  const project = await (await fetch("/api/project")).json();
  const features = await (await fetch("/api/features")).json();
  await loadFonts(project);
  const assets = await loadAssets(project);
  const scene = new Scene(project, features, assets, $("view"), report);
  window.scene = scene;

  if (job.mode === "export") return exportVideo(scene, job);
  if (job.mode === "shots") return shots(scene, job);
  preview(scene, project);
}

async function exportVideo(scene, job) {
  try {
    const fps = job.fps || scene.fps;
    const t0 = job.from ?? 0, t1 = job.to ?? scene.duration;
    const n = Math.round((t1 - t0) * fps);
    await post("/api/export/begin", JSON.stringify({ w: scene.W, h: scene.H, fps, from: t0, to: t0 + n / fps }));
    // frames go over a WebSocket (fetch bodies pile up in the browser's blob storage and stall after ~900 frames)
    const ws = new WebSocket(`ws://${location.host}/ws`);
    ws.binaryType = "arraybuffer";
    await new Promise((ok, bad) => { ws.onopen = ok; ws.onerror = () => bad(new Error("websocket failed")); });
    let ack = null;
    ws.onmessage = (m) => { const a = ack; ack = null; if (a) a(m.data); };
    const send = (buf) => new Promise((ok) => { ack = ok; ws.send(buf); });
    const start = performance.now();
    report(`frame 0/${n}`);
    for (let i = 0; i < n; i++) {
      const t = t0 + i / fps;
      await scene.seekVideos(t);
      scene.render(t);
      const px = scene.r.readPixels();
      if ((await send(px)) !== "1") throw new Error("frame upload failed at " + i);
      if (i % fps === 0 && i > 0) {
        const mem = performance.memory ? ` heap ${(performance.memory.usedJSHeapSize / 1048576).toFixed(0)}MB` : "";
        report(`frame ${i}/${n} t=${t.toFixed(1)} ${((performance.now() - start) / 1000).toFixed(0)}s${mem}`);
      }
    }
    report(`frame ${n}/${n}`);
    ws.close();
    await post("/api/export/end", "{}");
  } catch (e) {
    report("export failed: " + (e.stack || e));
    await post("/api/done", JSON.stringify({ error: String(e) }));
  }
}

async function shots(scene, job) {
  try {
    for (const t of job.times) {
      await scene.seekVideos(t);
      scene.render(t);
      const px = scene.r.readPixels();
      await fetch(`/api/shot?w=${scene.W}&h=${scene.H}&name=${encodeURIComponent("t" + t.toFixed(2))}`, { method: "POST", body: px });
    }
    await post("/api/done", JSON.stringify({ shots: job.times.length, hdr: scene.r.hdr }));
  } catch (e) {
    report("shots failed: " + (e.stack || e));
    await post("/api/done", JSON.stringify({ error: String(e) }));
  }
}

function preview(scene, project) {
  const audio = $("audio");
  audio.src = project.audio;
  const seek = $("seek"), time = $("time"), play = $("play");
  seek.max = scene.duration;
  play.onclick = () => (audio.paused ? audio.play() : audio.pause());
  audio.onplay = () => (play.textContent = t("暂停"));
  audio.onpause = () => (play.textContent = t("播放"));
  seek.oninput = () => { audio.currentTime = +seek.value; };
  document.addEventListener("keydown", (e) => {
    if (e.code === "Space") { e.preventDefault(); play.onclick(); }
    if (e.code === "ArrowRight") audio.currentTime += 5;
    if (e.code === "ArrowLeft") audio.currentTime -= 5;
  });
  const loop = () => {
    const t = audio.currentTime;
    scene.syncVideos(t, audio.paused);
    scene.render(t);
    if (document.activeElement !== seek) seek.value = t;
    time.textContent = `${fmt(t)} / ${fmt(scene.duration)}`;
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
const fmt = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`;

main().catch((e) => { report("startup failed: " + (e.stack || e)); post("/api/done", JSON.stringify({ error: String(e) })); const m = $("msg"); if (m) m.textContent = String(e); });
