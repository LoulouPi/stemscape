// SPDX-License-Identifier: GPL-3.0-or-later
// 界面颜色：几套里挑一套，存在服务端的 设置.json（键「界面」），换端口、换浏览器、打好的软件窗口都还是它。
// 只换编辑器、首页、新建一首这些界面；出来的视频是 WebGL 照项目里的颜色画的，不受影响。
// 每套的颜色在 editor.css 的 [data-theme="…"] 里。服务端发 editor.html 时把存着的那套填进头里那句（window.界面），
// 开页面就是它，不先闪一下默认的。以前存在浏览器的 localStorage 里：服务端还没有、浏览器里有的，搬过去一次。
import { h, api } from "./ui.js";
import { t, LANG, setLang } from "./i18n.js";

export const THEMES = [
  ["jelly", t("樱花果冻"), t("粉紫渐变，背后有光慢慢飘，放歌时跟着鼓点胀")],
  ["cream", t("奶油"), t("暖暖的米白，像纸，柔和")],
  ["white", t("清爽白"), t("干净的白和浅灰，最素")],
  ["sea", t("海盐"), t("浅蓝白，清凉透亮")],
  ["night", t("夜晚"), t("原来的深色")],
];
const OLD_KEY = "分轨可视化.界面";
const known = (id) => THEMES.some((t) => t[0] === id);
const save = (id) => api("/api/settings", { 界面: id }).catch(() => { /* 存不上就下回再弹 */ });
let picked = known(window.界面) ? window.界面 : null;
if (!picked) {
  let old = null;
  try { old = localStorage.getItem(OLD_KEY); } catch (e) { /* 读不了就当没有 */ }
  if (known(old)) { picked = old; save(old); }
}

export const themeId = () => document.documentElement.dataset.theme || "jelly";
export const firstTime = () => !picked;

export function setTheme(id) {
  document.documentElement.dataset.theme = id;
  save(id);
  picked = id;
  window.dispatchEvent(new CustomEvent("themechange", { detail: id }));
}

// 这一套给分轨用的十种颜色（一条轨一种，按顺序轮着用）
export function trackColors(el = document.documentElement) {
  return getComputedStyle(el).getPropertyValue("--tracks").split(",").map((s) => s.trim()).filter(Boolean);
}
export const cssVar = (name, el = document.documentElement) => getComputedStyle(el).getPropertyValue(name).trim();

const SVG = {
  eye: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/></svg>',
  headphones: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3" y="14" width="5" height="7" rx="2"/><rect x="16" y="14" width="5" height="7" rx="2"/></svg>',
  palette: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.6-.8 1.6-1.6 0-.5-.2-.9-.5-1.2-.3-.3-.5-.7-.5-1.2 0-.9.7-1.6 1.6-1.6H16a5 5 0 0 0 5-5C21 6.6 17 3 12 3z"/><circle cx="7.5" cy="11" r="1.2"/><circle cx="10" cy="7" r="1.2"/><circle cx="14.5" cy="7" r="1.2"/></svg>',
};
export function icon(name) {
  const s = h("span", { class: "ico" });
  s.innerHTML = SVG[name] || "";
  return s;
}

// 顶栏、首页、新建一首上的「换颜色」钮：前面三个小圆点是这一套的颜色
export function themeButton(btn) {
  const paint = () => {
    const c = trackColors();
    btn.replaceChildren(h("span", { class: "sw3" }, [c[0], c[5], c[7]].map((x) => h("i", { style: `background:${x}` }))), t("换颜色"));
  };
  paint();
  window.addEventListener("themechange", paint);
  btn.title = btn.title || t("换界面的颜色（出来的视频不受影响）");
  btn.onclick = () => openPicker();
  return btn;
}

// 「换颜色」旁边的换语言钮（顶栏、首页、新建一首都有）：钮上写换过去的那种语言。换是存进设置再重载页面；
// before()：叫它的地方先办的事（编辑器有没存的改动要先问），回 false 就不换
export function langButton(before) {
  const to = LANG === "en" ? "zh" : "en";
  return h("button", { class: "ghost lang", title: LANG === "en" ? t("界面换成中文") : "界面换成英文（English）",
    onclick: async () => { if (before && !(await before())) return; setLang(to); } }, LANG === "en" ? "中文" : "English");
}

// 挑颜色的窗：每套一张卡，卡上画的就是那一套的样子，点了马上换
export function openPicker(first = false) {
  document.getElementById("tpick")?.remove();
  const box = h("div", { id: "tpick" });
  // 第一次的板：「就用这个」、Esc、回车、点板外面，怎么关都算挑了现在这套，存下来，下回不再弹
  const close = () => { if (first && !picked) setTheme(themeId()); box.remove(); document.removeEventListener("keydown", esc, true); };
  const esc = (e) => { if (e.code === "Escape" || ((e.code === "Enter" || e.code === "NumpadEnter") && first)) { e.preventDefault(); e.stopPropagation(); close(); } };
  const render = () => {
    const cur = themeId();
    const cards = THEMES.map(([id, name, desc]) => h("button", { class: "th" + (id === cur ? " on" : ""), "data-theme": id, onclick: () => { setTheme(id); render(); } },
      h("div", { class: "mock" },
        h("div", { class: "mt" }, h("i")),
        h("div", { class: "ml" }, h("i"), h("i"), h("i"), h("i")),
        h("div", { class: "mc" }, h("i")),
        h("div", { class: "mr" }, h("i"), h("i"), h("i"), h("i"))),
      h("div", { class: "tnm" }, name, id === cur ? h("span", { class: "ok" }, t("✓ 在用")) : null),
      h("small", {}, desc)));
    box.replaceChildren(h("div", { class: "card wide", onclick: (e) => e.stopPropagation() },
      h("h2", {}, first ? t("先挑一套界面颜色") : t("界面颜色")),
      h("p", { class: "desc" }, first
        ? t("点一下马上换，挑你看着舒服的。以后右上角「换颜色」随时能换；只换软件的样子，出来的视频不变。")
        : t("点一下马上换，记在这台电脑上，下回打开还是它。只换软件的样子，出来的视频不变。")),
      h("div", { class: "themes" }, cards),
      h("div", { class: "btns" }, h("button", { class: "hot big", onclick: close }, t("就用这个")))));
    // 卡片小样里左边那几条分轨，用那一套自己的分轨颜色
    for (const card of box.querySelectorAll(".th")) {
      const c = trackColors(card);
      card.querySelectorAll(".ml i").forEach((i, k) => i.style.setProperty("--c", c[[0, 2, 5, 7][k]]));
    }
  };
  box.addEventListener("click", close);
  document.addEventListener("keydown", esc, true);
  document.body.append(box);
  render();
}
