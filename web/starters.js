// SPDX-License-Identifier: GPL-3.0-or-later
// 「蜡笔」那组效果的默认摆法：在「加效果」面板里点「加上」的那一下写进项目，一加就看得见，再拿右边的滑块挪。
// 引擎里没写时的默认值（crayonfx.js、crayonnight.js、elements.js）不照这里改：老项目没写的字段还是原来的意思。
import { CUTS } from "./features.js";

// 面板里「蜡笔」那一组，次序就是卡片的次序
export const CRAYON = ["backdrop", "crayonbg", "halftone", "paper", "garland", "snow", "popper", "confetti", "starpop", "crayonburst", "torch", "eyes", "bigshadow"];
// 跟着的那条轨找哪几类声音（写法同 schema.js 的 GUIDE，排前面的先挑）；拉炮不找，跟每段开头
export const FITS = { halftone: ["kick", "clap", "snare"], garland: ["lead", "keys", "vocal"], confetti: ["hit", "clap"], starpop: ["kick", "clap", "snare"], crayonburst: ["kick", "clap", "snare"], popper: ["hit"] };

// q：{ t 播放头在几秒, cuts 每段从几秒起, duration 整首多长, find(roles) 这几类声音里找一条分轨（没有回 ""）, pop 整首是不是漫画块 }
// depth 写 0.8 的：跟歌词、图片块一样不跟着段落镜头放大，贴近的段里也不出框
export function starter(type, q) {
  const track = FITS[type] && type !== "popper" ? q.find(FITS[type]) : "";
  switch (type) {
    case "backdrop": return { zoom: 1, zoom2: 1.08 };
    case "crayonbg": return { color: "b", rays: 14, turn: 6, cy: 0.62, ...(q.pop ? {} : { opacity: 0.55 }) };   // 霓虹灯下淡一点，底下的灯管透得上来
    case "halftone": return { corner: "tl,br", color: "a", size: 0.7, reach: 0.42, swell: 0.3, opacity: 0.6, track };
    case "paper": return { amount: 0.42, blotch: 0.2, fiber: 1.4, grain: 0.9, depth: 1 };   // 靠横竖纹和颗粒，大片深浅收着：暗底上不发灰一团团的。depth 1：换段的转场里跟歌词一样只盖一遍，歌词不被切开
    case "garland": return { track, colors: ["a", "c", "b", "hi"], bulbs: 19, size: 0.066, sag: 0.075, y: 0.035, depth: 0.8 };
    case "snow": return { amount: 1, size: 1.15 };
    // 拉炮：每段开头炸一回，炮筒到时候才伸进来。立在画面角上，炮口那团圆烟蹲在筒口像冰淇淋球，不要
    case "popper": return { track: CUTS, peek: 1, x: 0.17, y: 0.76, angle: -52, size: 0.34, rest: 4, colors: ["a", "c", "hi", "b", "#fff6e8"], confetti: 170, smoke: 0 };
    case "confetti": return { track: track || CUTS, rest: 3, x: 0.02, y: 1.02, big: 56, ribbons: 5, speed: 4.6, size: 30, ribbonWidth: 18 };
    case "starpop": return { track, count: 5, crayon: 1, hop: 0.3, gap: 0.36 };   // 再往外，贴近的段里最边上那颗会被切掉半颗
    case "crayonburst": return { items: [{ t: 0 }], track, x: 0.5, y: 0.42, size: 0.76, colors: ["hi", "a"], swell: 0.1, turn: 8, depth: 0.8 };
    // 这两样盖满整个画面：只给播放头所在的那一段
    case "torch": return { ...around(q), x: 0.5, y: 0.42, r: 0.3, drift: 0.16, ...(q.pop ? {} : { warmAmount: 0.02 }) };
    case "eyes": return { ...around(q), pairs: 4 };
    case "bigshadow": return { x: 0.21, y: 1.05, h: 0.9, skew: 0.05, sway: 1.6, depth: 0.8, color: "bg", amount: 0.95, edge: "b", edgeWidth: 11 };
  }
  return {};
}

// 播放头所在的那一段；整首只有一段的，从播放头起八秒
function around({ t, cuts, duration }) {
  const r = (x) => Math.round(x * 100) / 100;
  if (cuts.length < 2) { const a = Math.max(0, Math.min(t, duration - 8)); return { from: r(a), to: r(Math.min(duration, a + 8)) }; }
  let i = 0;
  while (i + 1 < cuts.length && cuts[i + 1] <= t + 1e-3) i++;
  return { from: r(cuts[i]), to: r(cuts[i + 1] ?? duration) };
}

// 加上那一刻播放头停在它还没出来的地方，画面上什么都不变：回该跳到几秒（眼睛还没睁开的，等睁开；彩纸、拉炮，等下一把喷出来），不用跳的回 null
export function firstSight(type, c, t, bursts = []) {
  if (type === "eyes") { const s = c.from + 0.12 + 0.34 * c.pairs + 0.4; return t < s && s < c.to ? s : null; }
  if (type === "confetti" || type === "popper") {
    if (bursts.some((b) => t > b + 0.1 && t < b + 1.4)) return null;
    const next = bursts.find((b) => b > t) ?? bursts[0];
    return next == null ? null : next + (type === "popper" ? 0.2 : 0.45);
  }
  return null;
}
