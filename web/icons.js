// SPDX-License-Identifier: GPL-3.0-or-later
// 每种效果一个小图标（「效果」页列表用）。写法照 theme.js：24×24、不填色、线条用当前文字颜色、粗 2、圆头圆角。
// 加了新的效果，在这里补一个；没有的显示一个圆点。
const S = (body) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

const FX = {
  sky: S('<path d="M3 18h18"/><path d="M6.5 18a5.5 5.5 0 0 1 11 0"/><path d="M12 6.5V9M5.8 9.8l1.6 1.6M18.2 9.8l-1.6 1.6"/>'),                     // 地平线上的太阳
  floor: S('<path d="M2 20h20M5.5 15.5h13M8.5 11.5h7"/><path d="M12 11.5V20M8.5 11.5 4 20M15.5 11.5 20 20"/>'),                                    // 透视的网格
  ring: S('<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4"/>'),                                                                        // 两圈
  stars: S('<path d="m16 3 1.1 2.4 2.6.3-1.9 1.8.5 2.6-2.3-1.3-2.3 1.3.5-2.6-1.9-1.8 2.6-.3z"/><path d="M4.5 20.5 10 15M3.5 15.5l3-3M9.5 21.5l3-3"/>'), // 拖着尾巴落下来的星
  beams: S('<path d="M3 20.5h18"/><path d="M7 20.5V10M12 20.5V4M17 20.5V13"/>'),                                                                     // 从地面升起的几根
  lightning: S('<path d="M13.5 2.5 5.5 13h6l-1 8.5 8-10.5h-6z"/>'),                                                                                  // 闪电
  sparks: S('<path d="M12 2.5v4.5M12 17v4.5M2.5 12H7M17 12h4.5M5.3 5.3l3.2 3.2M15.5 15.5l3.2 3.2M18.7 5.3l-3.2 3.2M8.5 15.5l-3.2 3.2"/>'),             // 往外炸开
  glints: S('<path d="M10 3.5c.6 4.4 1.6 5.4 6 6-4.4.6-5.4 1.6-6 6-.6-4.4-1.6-5.4-6-6 4.4-.6 5.4-1.6 6-6z"/><path d="M18.5 14.5c.3 1.9.8 2.4 2.5 2.7-1.7.3-2.2.8-2.5 2.7-.3-1.9-.8-2.4-2.5-2.7 1.7-.3 2.2-.8 2.5-2.7z"/>'), // 一大一小两颗闪
  impact: S('<path d="m12 2.5 1.9 4.6 4.8-1.8-1.8 4.8 4.6 1.9-4.6 1.9 1.8 4.8-4.8-1.8L12 21.5l-1.9-4.6-4.8 1.8 1.8-4.8L2.5 12l4.6-1.9-1.8-4.8 4.8 1.8z"/>'), // 炸开的一下
  beep: S('<path d="M2 12.5h5l2-5.5 3.2 11 2.3-7.5 1.5 2H22"/>'),                                                                                     // 心电的走线
  glitch: S('<path d="M3 5.5h11M8 10h13M3 14.5h8M10 19h11"/>'),                                                                                       // 错开的几条
  lyrics: S('<path d="M5 6.5V4h14v2.5M12 4v16M9 20h6"/>'),                                                                                            // 字
  title: S('<path d="M3.5 6.5h17l-1.5 7h-17z"/><path d="M11 17.5h9.5"/>'),                                                                    // 斜着的底条，下面一行小字
  image: S('<rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="9" cy="10" r="1.8"/><path d="m21 15.5-5-5L6.5 20"/>'),                    // 一张图
  panel: S('<rect x="2.5" y="4.5" width="19" height="13" rx="2.5"/><path d="m10 8.3 4.6 2.7-4.6 2.7z"/><path d="M8 21h8"/>'),                       // 放片子的屏
};
const DOT = S('<circle cx="12" cy="12" r="3.5"/>');

export function fxIcon(type) {
  const s = document.createElement("span");
  s.className = "fxi";
  s.innerHTML = FX[type] || DOT;
  return s;
}
