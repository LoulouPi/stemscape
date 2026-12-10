// SPDX-License-Identifier: GPL-3.0-or-later
// 界面的语言：中文、English。中文原文当键，t("新建一首")；带数的 t("第 {n} 段", { n })。英文表是 web/lang/en.json，
// server.py 也读这一份。用哪种：服务填进 editor.html 头里的 window.语言——设置.json 里的 lang；没设过、Windows 的区域
// 或语言列表第一位是中文的填 zh；都不是填 null，这时照 navigator.language（zh 开头用中文，别的都用英文）。放映页
// index.html 没有这一行，照编辑器写下的 cookie。中文时 t() 原样回（带数的照样把数填进去），所以中文界面跟没加英文
// 以前一字不差。换语言是存进设置以后重载页面。
// 只翻界面上的字：画进画面、存进项目的东西不过 t()（同一个项目换了语言照样出一样的片子）；新建的东西要跟着语言的，
// 在建的那一下用 t() 写进项目。
export const LANG = (() => {
  const v = window.语言 !== undefined ? window.语言 : (document.cookie.match(/(?:^|; )lang=(zh|en)(?:;|$)/) || [])[1];
  if (v === "zh" || v === "en") return v;
  return /^zh/i.test(navigator.language || "") ? "zh" : "en";
})();
const EN = LANG === "en" ? await fetch("/web/lang/en.json").then((r) => r.json()).catch(() => ({})) : {};
document.cookie = `lang=${LANG}; path=/; SameSite=Strict`;   // 服务照这个翻它发给页面的进度和报错

// 同一句中文在两处要两种英文：键末尾加〔说明〕分开（英文表里是两个键），中文时去掉，t("管〔分轨卡：这条轨带动哪几样效果〕")
const NOTE = /〔[^〔〕]*〕$/;
export function t(s, vars) {
  let r = LANG === "en" && Object.hasOwn(EN, s) ? EN[s] : s.replace(NOTE, "");
  if (vars) r = r.replace(/\{(\w+)\}/g, (m, k) => (Object.hasOwn(vars, k) ? String(vars[k]) : m));
  return r;
}

// 句子中间夹着一个元素（带颜色的轨名这类）：tNodes("给「{track}」加一样效果", { track: 元素 }) 回一串字和元素，给 h() 当子节点
export function tNodes(s, parts, vars) {
  return t(s, vars).split(/\{(\w+)\}/).map((x, i) => (i % 2 ? (parts[x] ?? `{${x}}`) : x)).filter((x) => x !== "");
}

// 页面上写死的字（editor.html、index.html 的字、title、placeholder、alt）：英文时整页过一遍
const HAN = /[㐀-鿿]/;
export function tDom(root) {
  if (LANG !== "en") return;
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const s = n.nodeValue.trim();
    if (HAN.test(s)) n.nodeValue = n.nodeValue.replace(s, t(s));
  }
  for (const el of root.querySelectorAll("[title], [placeholder], [alt]")) {
    for (const a of ["title", "placeholder", "alt"]) {
      const v = el.getAttribute(a);
      if (v && HAN.test(v)) el.setAttribute(a, t(v));
    }
  }
}
if (LANG === "en") {
  document.documentElement.lang = "en";
  document.title = t(document.title);
  tDom(document.body);
}

// 换语言：存进设置.json 再重载（没存的改动由叫它的地方先问）
export async function setLang(v) {
  await fetch("/api/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lang: v }) });
  location.reload();
}
