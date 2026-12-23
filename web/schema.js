// SPDX-License-Identifier: GPL-3.0-or-later
// What the editor knows about each effect: its name, what it does, its settings.
// Defaults here must match the Object.assign defaults in elements.js.
//   kind: track (one stem), tracks (several), num, int, color (palette slot), hex, text, font, image, video,
//         style (which look: options [[id, 名字, 一句话], …], def is the original look; missing means def)
//         paint (palette slot or any colour; none: [短名, 一句话] is what leaving it empty means), corners (画面四角点选),
//         bool (开关，项目里记 1 / 0)
//   slot: short name shown on the stem's row ("圈·胀"); adv: shown under 细调
//   only: [style ids] this setting does anything for; missing means every look
//   show: (c) => 这一块现在用不用得上这一项，用不上的不列
//   cuts: 「跟着」里多一项「每段开头」（项目里记 features.js 的 CUTS）
// 名字、说明、提示都过 t()（web/i18n.js）：英文界面照 web/lang/en.json 换成英文
import { t } from "./i18n.js";
import { CUTS } from "./features.js";

export const COLOR_SLOTS = [["a", t("主色")], ["b", t("副色")], ["c", t("点缀")], ["hi", t("高光")]];
export const PALETTE_KEYS = [["bg", t("底色")], ["a", t("主色")], ["b", t("副色")], ["c", t("点缀")], ["hi", t("高光")]];

const n = (key, label, min, max, step, def, more = {}) => ({ key, label, kind: "num", min, max, step, def, ...more });
const i = (key, label, min, max, def, more = {}) => ({ key, label, kind: "int", min, max, step: 1, def, ...more });
const tr = (key, label, slot, more = {}) => ({ key, label, kind: "track", slot, ...more });
const trs = (key, label, slot, more = {}) => ({ key, label, kind: "tracks", slot, ...more });
const col = (key, label, def) => ({ key, label, kind: "color", def });
const paint = (key, label, def, more = {}) => ({ key, label, kind: "paint", def, ...more });
const bool = (key, label, def, more = {}) => ({ key, label, kind: "bool", def, ...more });
const many = (v) => Array.isArray(v) && v.length > 0;
const ownBurst = (c) => (c.items || []).length > 1 || (c.items || []).some((q) => q.x != null || q.y != null || q.size != null || q.t > 0 || q.to > 0);   // 摆在哪、几点出写在 items 里的
const ownTorch = (c) => !!c.fig || many(c.keys);
const span = (more = {}) => [n("from", t("从第几秒出现"), 0, 900, 0.01, 0, more), n("to", t("到第几秒消失"), 0, 900, 0.01, 0, { hint: t("0 是一直到结尾"), ...more })];
const sty = (def, options) => ({ key: "style", label: t("样子"), kind: "style", def, options });
const horizon = n("horizon", t("地平线高低"), 0.3, 0.9, 0.01, 0.64, { adv: true });
const depth = (def) => n("depth", t("跟镜头动多少"), 0, 1, 0.05, def, { adv: true, hint: t("0 是钉在画面上，1 是跟着推近、抖得最多") });

export const EFFECTS = {
  sky: {
    name: t("天空"), desc: t("背景：色雾、极光、落日或亮天，加上远处的星、地平线的光。跟着一条铺底的轨浓淡。"),
    params: [
      sty("fog", [
        ["fog", t("色雾"), t("几道淡淡的彩色光带横在天上慢慢漂，跟着轨浓淡")],
        ["aurora", t("极光"), t("一两层光帘垂下来，下沿一根波浪形的亮灯管、往上一排细竖线越高越淡，轨越响帘子越长越亮")],
        ["sunset", t("落日"), t("地平线上半个太阳，轮廓一根灯管、里面一条条横灯管往下流，地面上一串拉长的倒影")],
        ["light", t("亮天"), t("底色不压暗的亮天：天就是这段的底色，往地平线淡一点，远处几颗小点在眨；打击感开着背后是浅一档的放射条。地面跟着换浅色地砖")],
      ]),
      n("hit", t("打击感"), 0, 1.5, 0.05, 0, { hint: t("0 是霓虹灯：黑底，星分三档、少数带十字光会眨，铺底响起来光带和地平线变亮。开了是实心的：色雾换成背后一整片放射光条；极光成一片片硬边的帘，折子一直往旁边滑；落日成一层层色带，太阳带暗边、往外一圈圈荡环。都跟着铺底的轨，不跟鼓闪") }),
      tr("track", t("跟着"), t("色雾"), { hint: t("给铺底的轨") }), i("fog", t("色雾多密"), 0, 12, 5, { only: ["fog"], hint: t("霓虹灯：天上横着几道淡光带，5 是三道，最多四道；漫画块的天是背后一整片放射光条，不管这项") }), i("stars", t("远星数"), 0, 400, 150), horizon,
    ],
  },
  floor: {
    name: t("地面"), desc: t("透视的地面网格。超低音让它起伏，贝斯是从远处跑过来的亮线，底鼓每下往前推一格。"),
    params: [
      sty("grid", [
        ["grid", t("网格"), t("透视的网格往前走：超低音起伏，贝斯跑亮线，底鼓推一格")],
        ["ridge", t("山脊"), t("四层山的轮廓灯管，远的高而淡、近的矮而亮；贝斯沿最近那道山往两边跑")],
      ]),
      n("hit", t("打击感"), 0, 1.5, 0.05, 0, { hint: t("0 是霓虹灯：网格、山脊都是灯管，底鼓那下地面荡开一圈、近处几排烧亮，圈、光柱、落星在地上有倒影。开了是实心的：网格换成地砖，每下底鼓往前一格、近处一沉，贝斯点亮一排砖跑过来；山脊换成一层层剪纸的山，底鼓一沉一弹，贝斯沿最近那道山跑一段亮边") }),
      tr("wave", t("起伏跟着"), t("起伏"), { hint: t("给超低音") }), trs("pulse", t("亮线跟着"), t("亮线"), { hint: t("给贝斯，可以挑几条") }),
      tr("kick", t("推格跟着"), t("推格"), { hint: t("给底鼓") }),
      col("color", t("网格颜色"), "b"), col("pulseColor", t("亮线颜色"), "c"),
      n("speed", t("往前走多快"), 0, 8, 0.1, 2.2), n("waveAmp", t("起伏多高"), 0, 0.3, 0.005, 0.09),
      i("cols", t("网格列数"), 6, 40, 22, { adv: true, only: ["grid"] }), i("far", t("看多远"), 10, 60, 30, { adv: true, only: ["grid"] }), horizon,
    ],
  },
  ring: {
    name: t("中间的圈"), desc: t("画面的心脏：底鼓让它胀、放出圈波，心跳让它一下下跳，发条让内圈一格格转。"), box: "circle",
    params: [
      sty("ring", [
        ["ring", t("圈波"), t("底鼓让它胀、放出圈波，心跳让它跳，发条让内圈一格格转")],
        ["spectrum", t("频谱圈"), t("一圈圆头短条往外长：上面高音、两边中音、下面低音，底鼓把整圈往外推")],
        ["halo", t("光环"), t("几层虚线圈反着转：底鼓点亮外圈、放出一道，心跳让中圈胀，发条转内圈")],
      ]),
      tr("kick", t("胀跟着"), t("胀"), { hint: t("给底鼓") }), tr("heart", t("心跳跟着"), t("心跳")), tr("gear", t("内圈转跟着"), t("内圈转")),
      col("color", t("颜色"), "a"),
      n("hit", t("打击感"), 0, 1.5, 0.05, 0, { only: ["ring", "spectrum", "halo"], hint: t("0 是霓虹灯：粗细三档的灯管，外圈慢转、一个亮头绕着跑，底鼓那下芯变粗烧白、弹大、放一道圈波；开了是实心带暗边、一直在转的圈（频谱圈是实心圆头条，光环是实心虚线圈），鼓点弹大、咔一格、波纹推开画面") }),
      n("x", t("左右"), 0, 1, 0.005, 0.5), n("y", t("上下"), 0, 1, 0.005, 0.4), n("r", t("大小"), 0.04, 0.45, 0.005, 0.19), depth(0.6),
    ],
  },
  stars: {
    name: t("落星"), desc: t("每个音一颗星，在弹的那一下亮、落到地面溅开；音越高越靠右。这条轨带了谱（音高）才排得开。"),
    params: [
      sty("star", [
        ["star", t("落星"), t("每个音一颗星，弹的那下亮、落到地面溅开")],
        ["petal", t("花瓣"), t("每个音一片花瓣打着转飘下来，落地弹起几片小的")],
      ]),
      tr("track", t("跟着"), t("落星")), col("color", t("颜色"), "a"), n("fall", t("落多久（秒）"), 0.3, 3, 0.05, 1.15),
      n("hit", t("打击感"), 0, 1.5, 0.05, 0, { only: ["star", "petal"], hint: t("0 是霓虹灯：亮头拖一根渐细的尾灯管，正好在音上落地溅开一圈椭圆灯管，花瓣是灯管描的轮廓边落边转；开了是实心带暗边的：星在音之前落下、正好在音上砸地碎开，花在音上弹开再散落") }),
      horizon, depth(0.5)],
  },
  beams: {
    name: t("光柱"), desc: t("每个音从地面升起一根光柱，音越高越靠右，按多长亮多长。"), box: "span",
    params: [
      sty("beam", [
        ["beam", t("光柱"), t("每个音从地平线升起一根光柱")],
        ["fan", t("光扇"), t("五道光扇开往上打，换和弦扫一个角度，按住的音慢慢扫")],
      ]),
      tr("track", t("跟着"), t("光柱")), col("color", t("颜色"), "b"),
      n("x0", t("左边到"), 0, 1, 0.005, 0.3), n("x1", t("右边到"), 0, 1, 0.005, 0.7),
      n("height", t("多高"), 0.05, 0.64, 0.005, 0.36), i("width", t("多粗"), 6, 80, 30),
      n("hit", t("打击感"), 0, 1.5, 0.05, 0, { only: ["beam", "fan"], hint: t("0 是霓虹灯：光柱是立着的灯管（根部最亮）加往上散开的淡光，放手时从上往下灭；光扇是从地平线正中扇开的五道激光，扫的时候拖余辉。开了是动画那种平涂半透明的光柱、光锥（光扇是画面底下五盏舞台灯，低音往左斜、高音往右斜），音上一下顶到画面顶（张到最宽），放开收成细线，脚下扫环推画面") }),
      { ...horizon, only: ["beam"] }, depth(0.45),
    ],
  },
  lightning: {
    name: t("闪电"), desc: t("每下重音劈一道闪电，整屏不跟着亮。"),
    params: [
      tr("track", t("跟着"), t("闪电")), col("color", t("颜色"), "c"),
      n("gap", t("最少隔几秒一道"), 0.05, 2, 0.01, 0.22), n("minStrength", t("多响才劈"), 0, 1, 0.01, 0.3),
      n("life", t("留多久（秒）"), 0.05, 0.8, 0.01, 0.2),
      n("hit", t("打击感"), 0, 1.5, 0.05, 0, { hint: t("0 是霓虹灯：白芯彩晕的电弧灯管，折线带两级分叉，劈的那下连闪三帧、每帧路径略变，留 0.2 秒余辉；开了是平涂硬边的折线光，劈下来停一下收成细线，落点崩光芒、镜头一震、推画面") }),
      horizon, depth(0.3),
    ],
  },
  sparks: {
    name: t("火花"), desc: t("每一下从圈上炸开一圈火花，炸开那下起点亮一下。"),
    params: [
      sty("spark", [
        ["spark", t("火花"), t("从圈上炸开一把短灯管，带着重力往下弯、越飞越细")],
        ["stardust", t("星屑"), t("从圈上撒出一把一闪一闪的小四角星，飘得慢、留得久")],
      ]),
      tr("track", t("跟着"), t("火花")), col("color", t("颜色"), "c"),
      i("count", t("几根"), 2, 40, 16), n("flash", t("炸开那下多亮"), 0, 0.3, 0.005, 0.05, { hint: t("霓虹灯：起点那段圈和火花头刚炸开那一下亮多少（星屑是刚撒出来那下每颗多一个亮点），整屏不闪；漫画块：整屏跟着闪一下（乘 0.3）。0 是不额外亮") }),
      n("hit", t("打击感"), 0, 1.5, 0.05, 0, { only: ["spark", "stardust"], hint: t("0 是霓虹灯：短灯管拖三段余辉、星屑更细更多会眨；开了是实心带暗边的尖刺、星环，大的那下弹出爆形、推画面") }),
      n("spread", t("炸多远"), 0.3, 2.5, 0.05, 1), n("life", t("留多久（秒）"), 0.2, 1.5, 0.05, 0.6), depth(0.65),
    ],
  },
  glints: {
    name: t("小星闪"), desc: t("每一下在天上闪一颗小星。"),
    params: [tr("track", t("跟着"), t("小星闪")), col("color", t("颜色"), "hi"), n("life", t("亮多久（秒）"), 0.08, 1, 0.01, 0.28),
      n("hit", t("打击感"), 0, 1.5, 0.05, 0, { hint: t("0 是霓虹灯带十字光的小星，天上固定几处轮着闪；开了是实心带暗边的四角星，弹出来冲过头、转着缩回，开镲大一号带一圈小环、推画面") }),
      horizon, depth(0.25)],
  },
  impact: {
    name: t("重击"), desc: t("大的一下：抖、推近、色差一跳，从圈上放出冲击波。给一段只响几下的轨（段头重击这种）。"),
    params: [n("hit", t("打击感"), 0, 1.5, 0.05, 0, { hint: t("0 是霓虹灯：全场灯管一起过载 0.15 秒，圈上放一道粗圈波，色差一跳就退，过后外圈一两段灯管接触不良地闪几下；开了是集中线冲进来、波纹推开整个画面") }), 
      tr("track", t("跟着"), t("重击")), col("color", t("冲击波颜色"), "hi"),
      n("flash", t("整屏泛白多少"), 0, 1, 0.01, 0.75, { hint: t("两套画风都只在那一下整屏泛一口白、两帧就没（乘 0.12，不刷成白屏）。劲在别处：霓虹灯是全场灯管过载、粗圈波、接触不良，漫画块是集中线和波纹推画面") }), n("shake", t("抖多大"), 0, 80, 1, 24), n("zoom", t("推近多少"), 0, 0.3, 0.005, 0.07),
      n("chroma", t("色差"), 0, 30, 0.5, 10), n("gap", t("最少隔几秒"), 0.05, 2, 0.01, 0.25), n("minStrength", t("多响才算"), 0, 1, 0.01, 0.2),
    ],
  },
  beep: {
    name: t("横线"), desc: t("这条轨响着时一根横线横贯画面，每一下从左扫到右（像示波器、监护仪的哔）。"), box: "hline",
    params: [tr("track", t("跟着"), t("横线")), col("color", t("颜色"), "a"), n("y", t("上下"), 0, 1, 0.005, 0.4), n("sweep", t("扫过去要几秒"), 0.05, 2, 0.01, 0.3),
      n("hit", t("打击感"), 0, 1.5, 0.05, 0, { hint: t("0 是霓虹灯的示波器扫描线：每一下一段波形从左扫到右，后面拖荧光余辉，底下一排很淡的刻度点；开了是心电监护的走线（平涂半透明的光），每一下在走线头上画一个心跳尖峰、头一弹，响的那下崩光、推画面") })],
  },
  glitch: {
    name: t("撕画面"), desc: t("每一下把画面横着撕开几条。"),
    params: [tr("track", t("跟着"), t("撕画面")), n("amount", t("撕多狠"), 0, 1, 0.01, 0.45),
      n("hit", t("打击感"), 0, 1.5, 0.05, 0, { hint: t("0 是霓虹灯：撕一下慢慢合上，撕的那几帧随机两成粗灯管断电；开了是一帧一帧顿着撕，插进几条平涂色块每帧乱跳，带色差、镜头一震，最狠的那下画面横着一错、歪一下再弹回") })],
  },
  lyrics: {
    name: t("歌词"), desc: t("歌词一句句、一个字一个字出来，照每句结尾的标点分语气；主唱越响字越亮，喊的地方字会抖。"), box: "text",
    params: [n("hit", t("打击感"), 0, 1.5, 0.05, 0, { hint: t("0 是霓虹灯：字外面一圈灯管，一个字一个字通电：！喊的快亮、过载、抖，？问号那根一直忽明忽暗，。稳亮、底下一根灯管从左画到右，……慢慢亮、暗一档，退场是断电。开了是实心字一个个弹出来：！喊的大而歪、？问号放大在晃、。端正带下划线、……小一号慢慢浮出来") }), 
      trs("voice", t("字亮跟着"), t("字亮"), { hint: t("给主唱") }), tr("shout", t("字抖跟着"), t("字抖")),
      tr("snap", t("每句对齐到"), t("对齐"), { hint: t("每句贴到这条轨最近的一下（前后 0.3 秒内）") }),
      { key: "font", label: t("字体"), kind: "font" }, { key: "subFont", label: t("译文字体"), kind: "font" },
      col("color", t("光的颜色"), "a"),
      i("size", t("字号"), 50, 260, 150), i("subSize", t("译文字号"), 16, 110, 52),
      n("y", t("上下"), 0, 1, 0.005, 0.4), n("maxWidth", t("最宽占画面"), 0.3, 0.96, 0.01, 0.74),
      { key: "stroke", label: t("描边颜色"), kind: "hex", def: "#14061c", adv: true }, depth(0.85),
    ],
  },
  title: {
    name: t("歌名卡"), desc: t("片头在画面上方打出歌名和作者（不挡歌词）；也能在片尾、最后一句唱完以后再出一次，停到结尾。"), box: "text",
    params: [n("hit", t("打击感"), 0, 1.5, 0.05, 0, { hint: t("0 是霓虹灯的招牌：双线灯管的圆角框先通电，歌名一个字一个字亮，作者那行是框下一条小灯牌，底鼓让框过载；开了是实心的底条从左边甩进来、字一个个砸上去，落地推一下画面") }),
      { key: "text", label: t("歌名"), kind: "text", hint: t("空着就用这首歌的歌名（「整体」页里的「歌名」）") },
      { key: "by", label: t("作者那行"), kind: "text", hint: t("比如「词曲 某某」「某某 feat. 某某」；空着就只出歌名") },
      n("start", t("片头从第几秒出"), 0, 120, 0.1, 0.4),
      n("hold", t("片头停几秒"), 0, 30, 0.1, 4.5, { hint: t("0 是片头不出") }),
      n("tail", t("片尾停几秒"), 0, 30, 0.1, 0, { hint: t("0 是片尾不出；填了就在最后这几秒再出一次（等最后一句歌词唱完），停到结尾") }),
      tr("kick", t("卡跳跟着"), t("卡跳"), { hint: t("给底鼓：霓虹灯是框跟着过载，漫画块是底条跟着弹") }),
      { key: "font", label: t("字体"), kind: "font" }, { key: "subFont", label: t("作者那行的字体"), kind: "font" },
      { ...col("color", t("颜色"), "a"), hint: t("霓虹灯是招牌里面那道框和字的光，漫画块是底条") },
      i("size", t("字号"), 40, 260, 120), i("subSize", t("作者那行字号"), 16, 110, 46),
      n("y", t("上下"), 0, 1, 0.005, 0.15), n("maxWidth", t("最宽占画面"), 0.3, 0.96, 0.01, 0.82),
      { key: "stroke", label: t("描边颜色"), kind: "hex", def: "#14061c", adv: true }, depth(0.85),
    ],
  },
  image: {
    name: t("图片块"), desc: t("一张透明底的图站在画面里，顺着轮廓两道灯管（漫画块是贴纸），跟着鼓轻轻跳，歌安静时跟着暗。"), box: "image",
    params: [n("hit", t("打击感"), 0, 1.5, 0.05, 0, { hint: t("0 是霓虹灯：顺着轮廓两道灯管，底鼓那下灯管过载；开了是贴纸（浅边、暗边、硬投影），跟着底鼓弹：落下前一缩、一弹、左右轮流歪") }), 
      { key: "src", label: t("图"), kind: "image" }, tr("kick", t("跳跟着"), t("图跳")), col("rim", t("轮廓光颜色"), "a"),
      n("x", t("左右"), -0.2, 1.2, 0.005, 0.84), n("bottom", t("底边"), 0.2, 1.4, 0.005, 1.02), n("height", t("多高"), 0.03, 1.3, 0.005, 0.66),
      n("from", t("从第几秒出现"), 0, 900, 0.01, 0, { hint: t("0 是从头就在；只想让它在一段里出现时填这段开头") }),
      n("to", t("到第几秒消失"), 0, 900, 0.01, 0, { hint: t("0 是一直到结尾") }),
      n("fade", t("进出过渡几秒"), 0.05, 3, 0.05, 0.5, { adv: true }),
      n("sway", t("摇多少"), 0, 0.05, 0.001, 0.008, { adv: true }), depth(0.85),
    ],
  },
  // 人物：姿势图和时间表（poses、cues、blinks、拍速）只写在项目文件里，界面先只调这几样，挑效果的面板里不列（pick: false）
  figure: {
    name: t("人物"), desc: t("剪纸人物：一组姿势图照时间表换（时间表写在项目文件里），跟拍子轻弹、慢慢晃、会眨眼，外面一圈白边。"), pick: false,
    params: [tr("kick", t("弹跟着"), t("人物弹"), { hint: t("没挑的照项目文件里写的拍速弹") }),
      n("bounce", t("弹多高"), 0, 0.05, 0.001, 0.012), n("sway", t("晃几度"), 0, 5, 0.1, 1.2),
      n("swayPeriod", t("晃一回几秒"), 1, 12, 0.5, 5, { adv: true }),
      n("outlineWidth", t("白边多粗"), 0, 20, 0.5, 6, { hint: t("1080 高的画面上几像素；0 是不要白边") }),
      i("shot", t("跟段落镜头放大"), 0, 1, 0, { hint: t("0 是跟图片块一样不跟着段落镜头放大，1 是跟整个画面一起放大") }),
      n("shadow", t("脚下影子多浓"), 0, 1, 0.05, 0, { hint: t("0 是没有影子；影子钉在地面上，跳起来时变小变淡") }),
      n("shadowSize", t("影子多宽"), 0.1, 1.2, 0.01, 0.42, { adv: true, hint: t("占人高的几成") }),
      n("boil", t("线抖多少"), 0, 6, 0.1, 0, { hint: t("1080 高的画面上几像素，0 不抖；手绘的线一秒换几回地轻轻晃，眼睛不动") }),
      n("squash", t("每拍压扁拉长多少"), 0, 0.2, 0.005, 0, { hint: t("0 是不压；拍头上整张先压扁、再拉长，0.3 秒回来，脚底不动") }), depth(0.85)],
  },
  // 从这里到「大影子」，没写 pick: false 的是面板里「蜡笔」那一组：默认摆法在 starters.js，加上的那一下写进项目。
  // 项目文件里自己写了位置、时间表的（emitters、stars、items、keys、fig），对应的滑块不列（show）
  backdrop: {
    name: t("背景图"), desc: t("你挑的一张图铺满整个画面，慢慢推近；能压成夜里，亮着的灯和炉火留着原色。"),
    params: [{ key: "src", label: t("图"), kind: "image" },
      n("from", t("从第几秒出现"), 0, 900, 0.01, 0, { hint: t("到点直接切进来，不淡入") }),
      n("to", t("到第几秒消失"), 0, 900, 0.01, 0, { hint: t("0 是一直到结尾") }),
      n("zoom", t("开头放大多少"), 1, 3, 0.01, 1), n("zoom2", t("结尾放大多少"), 1, 3, 0.01, null, { hint: t("比开头大是慢慢推近，小是慢慢拉远") }),
      n("cx", t("对着图的左右"), 0, 1, 0.005, 0.5), n("cy", t("对着图的上下"), 0, 1, 0.005, 0.5),
      n("dark", t("压暗多少"), 0, 0.95, 0.01, 0, { hint: t("0 是原样；夜里 0.4 上下") }),
      n("tintAmount", t("往夜色偏多少"), 0, 1, 0.01, 0), { key: "tint", label: t("夜色"), kind: "hex", def: "#3b4f9c", adv: true },
      n("keep", t("亮处留多少"), 0, 1, 0.05, 1, { adv: true, hint: t("压暗时，又亮又暖的地方（灯、火）留回原色多少") }),
      n("twinkleAmount", t("灯闪多亮"), 0, 2, 0.05, 0.6, { adv: true, show: (c) => many(c.twinkle), hint: t("圈出来的那几颗灯一会儿亮一会儿暗") }), depth(0.2)],
  },
  starpop: {
    name: t("蹦星星"), desc: t("几颗胖乎乎的五角星摆在歌词两边，一颗接一颗弹出来，跟着一条轨原地一蹦一蹦。"),
    params: [tr("track", t("蹦跟着"), t("星星蹦"), { hint: t("给底鼓、拍手这类一下一下的") }),
      ...[i("count", t("几颗"), 1, 12, 0, { hint: t("左一颗右一颗，大小不一") }), n("size", t("大小"), 0.3, 3, 0.05, 1), n("gap", t("离中间多远"), 0, 0.8, 0.01, 0.4),
        n("x", t("左右"), 0, 1, 0.005, 0.5), n("y", t("上下"), 0, 1, 0.005, 0.42)].map((p) => ({ ...p, show: (c) => !many(c.stars) })),
      n("hop", t("蹦多高"), 0, 1, 0.01, 0.22, { hint: t("星星自己大小的几成") }), n("turn", t("蹦时转几度"), 0, 40, 1, 9), ...span(),
      bool("crayon", t("蜡笔的毛边"), 0, { adv: true }), n("ink", t("描边多粗"), 0, 12, 0.5, 4, { adv: true, hint: t("1080 高的画面上几像素") }), depth(0.85)],
  },
  confetti: {
    name: t("彩纸"), desc: t("画面两边各一个口，朝中间上方喷一大把彩纸片和卷彩带，纸片翻着飘下来。跟一条轨喷，或者每段开头喷一回。"),
    params: [tr("track", t("大把跟着"), t("彩纸"), { cuts: true, hint: t("给镲、拍手、重击这类响几下的；「每段开头」是换段那一下喷") }),
      n("rest", t("两把至少隔几秒"), 0, 20, 0.1, 0, { hint: t("跟着的轨响得密就调大") }),
      n("x", t("口离边多远"), 0, 0.5, 0.005, null, { show: (c) => !many(c.emitters), hint: t("左右对称两个口；拉到 0.5 并成中间一个") }),
      n("y", t("口的上下"), -0.2, 1.2, 0.005, 1.02, { show: (c) => !many(c.emitters), hint: t("1 是画面最下边") }),
      n("spread", t("散开多少度"), 10, 180, 1, 46, { show: (c) => !many(c.emitters) && !c.toward }), n("speed", t("喷多远"), 0.3, 6, 0.05, 3),
      i("big", t("一大把几片"), 0, 120, 36), i("small", t("一小把几片"), 0, 30, 5, { show: (c) => c.bpm > 0, hint: t("两大把之间每拍补一小把") }), i("ribbons", t("一大把几条彩带"), 0, 10, 3),
      n("size", t("纸片多大"), 6, 60, 1, 24), n("ribbonWidth", t("彩带多宽"), 2, 40, 1, 14), n("fall", t("落多快"), 0.02, 0.6, 0.01, 0.16),
      bool("toward", t("朝镜头喷"), 0, { hint: t("从口上往四面炸开、越飞越近越大，像冲着镜头喷过来") }),
      n("from", t("从第几秒喷"), 0, 900, 0.01, 0), n("to", t("到第几秒收"), 0, 900, 0.01, 0, { hint: t("0 是一直到结尾") }),
      n("ink", t("描边多粗"), 0, 8, 0.5, 3, { adv: true }), depth(0.85)],
  },
  halftone: {
    name: t("网点"), desc: t("圆点排成网格，从画面的角上往里由大到小，跟着一条轨轻轻一胀。"),
    params: [{ key: "corner", label: t("从哪个角"), kind: "corners", def: "tl", hint: t("点一下亮、再点一下灭，能几个角一起") },
      paint("color", t("颜色"), "", { none: [t("自动"), t("比底色深一档")] }), n("darker", t("比底色深多少"), 0, 0.6, 0.01, 0.12, { show: (c) => !c.color }),
      n("reach", t("铺多远"), 0.1, 1.5, 0.01, 0.6, { hint: t("画面对角线的几成") }), n("spacing", t("点隔多远"), 10, 80, 1, 30), n("size", t("最大的点多大"), 0.2, 1.2, 0.01, 0.82, { hint: t("占点距的几成") }),
      tr("track", t("胀跟着"), t("网点胀"), { hint: t("给底鼓、拍手这类一下一下的") }), n("swell", t("胀多少"), 0, 0.5, 0.01, 0.12), ...span(), depth(0)],
  },
  paper: {
    name: t("纸纹"), desc: t("整个画面盖一层纸：横竖的纹、细颗粒、大片的深浅。盖住排在它下面的；想让哪样干干净净，在列表里把它拖到纸纹上面。"),
    params: [n("amount", t("多浓"), 0, 1, 0.01, 0.2), n("fiber", t("横竖纹"), 0, 2, 0.05, 0.5), n("grain", t("颗粒"), 0, 2, 0.05, 0.6),
      n("blotch", t("大片深浅"), 0, 2, 0.05, 0.6, { hint: t("暗的画面上太大会像一团团脏") }), ...span()],
  },
  // 大字、幕：哪几个字、几秒出、摆在哪，幕的时间表，都写在项目文件里，挑效果的面板里不列
  words: {
    name: t("大字"), desc: t("代码写的大字：一组组字照项目文件里写的时刻一块块蹦出来，横排、竖排或排成弧，能垫一个气泡，跟着拍子一胀。"), pick: false,
    params: [{ key: "font", label: t("字体"), kind: "font" }, tr("track", t("胀跟着"), t("大字胀"), { hint: t("没挑的照项目文件里写的拍速胀") }),
      n("pulse", t("胀多少"), 0, 0.3, 0.01, 0.05), n("pop", t("蹦出来要几秒"), 0.05, 0.6, 0.01, 0.16, { adv: true }), depth(0.85)],
  },
  veil: {
    name: t("幕"), desc: t("整个画面盖一层颜色，浓淡照项目文件里的时间表变：白闪、压黑都用它。放在效果列表最后。"), pick: false,
    params: [],
  },
  // 「蜡笔」那一套（crayonfx.js、crayonnight.js）：代码画的蜡笔手感，跟手绘的人物搭
  popper: {
    name: t("拉炮"), desc: t("一门蜡笔画的拉炮：炸之前从旁边伸进来、往后缩、绷紧，炸的那一下彩纸彩带冲出去，再翻着飘下来。跟一条轨炸，或者每段开头炸一回。"),
    params: [tr("track", t("炸跟着"), t("拉炮炸"), { cuts: true, hint: t("给重击、镲这类响几下的；「每段开头」是换段那一下炸") }),
      n("rest", t("两回至少隔几秒"), 0, 20, 0.1, 0, { show: (c) => c.track && c.track !== CUTS, hint: t("跟着的轨响得密就调大，别每拍都炸") }),
      n("x", t("炮口左右"), -0.2, 1.2, 0.005, 0.2), n("y", t("炮口上下"), -0.2, 1.2, 0.005, 0.75), n("angle", t("朝哪（度）"), -180, 180, 1, -50, { hint: t("0 朝右，−90 朝上") }),
      n("size", t("炮筒多长"), 0.1, 1, 0.01, 0.34, { hint: t("占画面高的几成") }),
      bool("peek", t("平时收着"), 0, { show: (c) => c.coneFrom == null, hint: t("炮筒炸之前才伸进来，炸完缩回去") }),
      i("confetti", t("一把几片彩纸"), 0, 400, 210), i("ribbons", t("几条彩带"), 0, 16, 6), n("ribbonWidth", t("彩带多宽"), 8, 60, 1, 24),
      n("spread", t("散开多少度"), 10, 180, 1, 78), n("reach", t("喷多远"), 0.3, 2.5, 0.05, 1.15, { hint: t("占画面高的几成") }), n("fall", t("落多快"), 0.05, 0.8, 0.01, 0.22),
      n("floor", t("地面在哪"), 0, 1.2, 0.005, 0, { hint: t("占画面高的几成，彩纸落到这儿就留着；0 是没有地面，落出画面") }),
      n("shake", t("炸时画面抖多少"), 0, 40, 1, 10), n("ink", t("描边多粗"), 0, 20, 0.5, 8, { adv: true }),
      bool("toward", t("朝镜头"), 0, { hint: t("炮口冲着人炸，彩纸彩带盖满画面再往下掉光；切镜能藏在盖满的那几帧里") }),
      ...[n("coverAt", t("几秒盖满"), 0.05, 0.6, 0.01, 0.12, { adv: true }), n("coverHold", t("盖住几秒"), 0, 1, 0.01, 0.08, { adv: true }), n("clear", t("几秒掉光"), 0.15, 2, 0.01, 0.45, { adv: true })].map((p) => ({ ...p, show: (c) => c.toward > 0 })),
      ...span(), depth(0.85)],
  },
  crayonbg: {
    name: t("放射底"), desc: t("满屏一个颜色加放射条，条的边是蜡笔的毛边，慢慢转，上面一层网格布的浅纹。会盖住排在它下面的天空、地面、闪电、小星闪；想让哪样露出来，在列表里把它拖到放射底上面。"),
    params: [paint("color", t("底色"), "bg"), paint("color2", t("条的颜色"), "", { none: [t("自动"), t("比底色浅一档")] }),
      i("rays", t("几根条"), 0, 40, 14, { hint: t("0 是只要平底") }), n("turn", t("一秒转几度"), -60, 60, 1, 9), n("cx", t("放射中心左右"), 0, 1, 0.005, 0.5), n("cy", t("放射中心上下"), 0, 1, 0.005, 0.52),
      n("weave", t("浅纹多浓"), 0, 2, 0.05, 1), ...span(), depth(0.4)],
  },
  crayonburst: {
    name: t("手画冲击星"), desc: t("歌词背后炸开的一颗手画尖角星，两层各转各的，跟着一条轨一下一下胀。"),
    params: [tr("track", t("胀跟着"), t("冲击星胀"), { hint: t("给底鼓") }), n("swell", t("胀多少"), 0, 0.5, 0.01, 0.05),
      ...[n("x", t("左右"), 0, 1, 0.005, 0.5), n("y", t("上下"), 0, 1, 0.005, 0.5), n("size", t("大小"), 0.05, 2, 0.01, 0.9, { hint: t("占画面高的几成") })].map((p) => ({ ...p, show: (c) => !ownBurst(c) })),
      n("turn", t("一秒转几度"), -60, 60, 1, 14), i("spikes", t("几个角"), 5, 30, 14), ...span({ show: (c) => !ownBurst(c) }), n("ink", t("描边多粗"), 0, 20, 0.5, 9, { adv: true }), depth(0.7)],
    box: (c) => (ownBurst(c) ? null : "burst"),
  },
  crayonsheet: {
    name: t("画纸"), desc: t("钉在墙上的一张大画纸，一页一页换：到点用粗蜡笔把下一页涂出来。每页的画和字写在项目文件里。"), pick: false,
    params: [n("x", t("左右"), 0, 1, 0.005, 0.66), n("y", t("上下"), 0, 1, 0.005, 0.53), n("w", t("宽"), 0.05, 1, 0.005, 0.5), n("h", t("高"), 0.05, 1, 0.005, 0.72), n("rot", t("歪几度"), -20, 20, 0.1, 1.2),
      { key: "paper", label: t("纸的颜色"), kind: "hex", def: "#fffaf0" }, { key: "font", label: t("字体"), kind: "font" }, n("wipe", t("几秒涂出来"), 0.05, 1.5, 0.01, 0.3), i("pins", t("图钉"), 0, 1, 1),
      n("from", t("从第几秒出现"), 0, 900, 0.01, 0), n("to", t("到第几秒消失"), 0, 900, 0.01, 0, { hint: t("0 是一直到结尾") }), depth(0.7)],
  },
  garland: {
    name: t("彩灯串"), desc: t("画面上沿垂着的一串小彩灯，跟一条旋律轨：每个音点亮一颗，音越高越靠右，亮的时候胀一下、撒几颗小星。"),
    params: [tr("track", t("亮跟着"), t("彩灯"), { hint: t("给接了谱的旋律轨；没接谱的一颗挨一颗往右轮") }), i("bulbs", t("几颗灯"), 4, 60, 21), n("size", t("一颗多大"), 0.01, 0.15, 0.002, 0.058, { hint: t("占画面高的几成") }),
      n("y", t("线头上下"), -0.1, 1, 0.005, 0.012), i("swoops", t("几个弧"), 1, 8, 3), n("sag", t("往下垂多少"), 0, 0.4, 0.005, 0.085, { hint: t("占画面高的几成") }), n("decay", t("几秒暗回去"), 0.1, 2, 0.05, 0.4), i("sparks", t("撒几颗星"), 0, 8, 3),
      ...span(), depth(0.5)],
  },
  torch: {
    name: t("手电筒"), desc: t("整个画面压到深蓝，只有一个毛边的圆圈是亮的，慢慢来回照。加的时候只盖播放头所在的那一段；歌词在它上面，不会被压暗。"),
    params: [...[n("x", t("左右"), 0, 1, 0.005, 0.5), n("y", t("上下"), 0, 1, 0.005, 0.5), n("r", t("圈多大"), 0, 1, 0.005, 0.27, { hint: t("占画面高的几成；0 是灯灭，整屏都暗") })].map((p) => ({ ...p, show: (c) => !ownTorch(c) })),
      n("drift", t("来回照多远"), 0, 0.5, 0.005, 0, { hint: t("占画面高的几成；0 是停在一处") }), n("amount", t("压多暗"), 0, 1, 0.01, 0.92), ...span(),
      { key: "dark", label: t("暗处的颜色"), kind: "hex", def: "#0a1640" }, n("band", t("半亮那道多宽"), 0, 0.2, 0.005, 0.045, { hint: t("占画面高的几成") }), n("bandAmount", t("半亮那道压多暗"), 0, 1, 0.01, 0.55, { adv: true }),
      { key: "warm", label: t("圈里的暖光"), kind: "hex", def: "#ffc94a", adv: true }, n("warmAmount", t("暖光多浓"), 0, 0.6, 0.01, 0.1, { adv: true }), n("sway", t("手晃多少"), 0, 0.05, 0.001, 0.006, { adv: true }), depth(0.85)],
    box: (c) => (ownTorch(c) ? null : "torch"),
  },
  eyes: {
    name: t("黑暗里的眼睛"), desc: t("一屏黑，一双双眼睛接着睁开，各眨各的、往旁边看：圆的大眼、猫的竖瞳、小黑豆加白眉毛三种。加的时候只盖播放头所在的那一段；歌词在它上面，照样看得见。"),
    params: [...[i("pairs", t("几双"), 1, 8, 0), n("size", t("大小"), 0.3, 2.5, 0.05, 1), n("gap", t("散多开"), 0.2, 1.6, 0.01, 1), n("x", t("左右"), 0, 1, 0.005, 0.5), n("y", t("上下"), 0, 1, 0.005, 0.46)].map((p) => ({ ...p, show: (c) => !many(c.items) })),
      ...span(), { key: "dark", label: t("底色"), kind: "hex", def: "#0a1030" }, n("darkAmount", t("底铺多实"), 0, 1, 0.01, 1, { hint: t("0 是不铺底，眼睛直接压在画面上") }), n("weave", t("浅纹多浓"), 0, 2, 0.05, 0.5), depth(0.85)],
  },
  snow: {
    name: t("雪"), desc: t("三层远近的蜡笔白点慢慢飘：远的小、慢、多，近的大、快、少。飘在歌词后面；想让哪样站在雪前面，在列表里把它拖到雪上面。"),
    params: [n("amount", t("多少"), 0, 4, 0.05, 1), n("speed", t("落多快"), 0, 4, 0.05, 1), n("size", t("雪片大小"), 0.3, 3, 0.05, 1), n("wind", t("风"), -0.3, 0.3, 0.002, 0.012, { hint: t("正的往右吹，负的往左") }),
      { key: "color", label: t("颜色"), kind: "hex", def: "#ffffff" }, ...span()],
  },
  bigshadow: {
    name: t("大影子"), desc: t("一个大黑影从画面下边冒出来，边是毛的，微微抖、慢慢摇。自带一个戴尖帽的胖身影，也能换成一张透明底的图的外形。"),
    params: [{ key: "src", label: t("拿哪张图的外形"), kind: "image" },
      ...[n("x", t("左右"), -0.5, 1.5, 0.005, 0.5), n("y", t("脚底上下"), 0, 1.5, 0.005, 1), n("h", t("多高"), 0.05, 2, 0.01, 0.9, { hint: t("占画面高的几成") }),
        n("rot", t("歪几度"), -60, 60, 0.5, 0), n("skew", t("往旁边斜多少"), -1, 1, 0.01, 0, { hint: t("顶上挪出去几个自己高，正的往右") })].map((p) => ({ ...p, show: (c) => !many(c.keys) })),
      n("sway", t("摇几度"), 0, 10, 0.1, 0), bool("mirror", t("左右翻"), 0), paint("color", t("颜色"), "#101a4a"), n("amount", t("多浓"), 0, 1, 0.01, 0.62, { show: (c) => !many(c.keys) }),
      paint("edge", t("描边的颜色"), "", { none: [t("不描"), t("暗的画面里影子看不清形状，描一圈才认得出")] }), n("edgeWidth", t("描边多粗"), 0, 30, 0.5, 9, { show: (c) => !!c.edge }), ...span(),
      n("rough", t("边多毛"), 0, 6, 0.1, 1.8, { adv: true }), n("shiver", t("抖多少"), 0, 6, 0.1, 1, { adv: true }), depth(0.6)],
    box: (c) => (many(c.keys) ? null : "feet"),
  },
  marks: {
    name: t("小记号"), desc: t("贴在人物旁边跟着动的小记号：汗滴、！、？、怒气、心、Zzz、音符、惊的短线、速度线。一格就出来、两格收；几点出、贴在哪写在项目文件里。"), pick: false,
    params: [n("size", t("多大"), 0.02, 0.6, 0.005, 0.13, { hint: t("占画面高的几成") }), tr("track", t("胀跟着"), t("小记号胀"), { hint: t("没挑的照项目文件里写的拍速胀") }), n("ink", t("描边多粗"), 0, 20, 0.5, 7, { adv: true }),
      n("from", t("从第几秒出现"), 0, 900, 0.01, 0), n("to", t("到第几秒消失"), 0, 900, 0.01, 0, { hint: t("0 是一直到结尾") }), depth(0.85)],
  },
  panel: {
    name: t("视频块"), desc: t("一块屏放弹琴的片子，框是双线灯管（漫画块是实心框的卡片）；没给片子时画一排会亮的琴键占位。"), box: "rect",
    params: [n("hit", t("打击感"), 0, 1.5, 0.05, 0, { hint: t("0 是霓虹灯：双线灯管的框，底鼓那下过载；开了是实心框的卡片，跟着底鼓弹一下") }), 
      { key: "src", label: t("片子"), kind: "video" },
      n("offset", t("片子从歌的第几秒开始"), -60, 600, 0.01, 0), n("rate", t("片子快慢"), 0.5, 2, 0.001, 1, { adv: true }),
      n("from", t("从第几秒出现"), 0, 900, 0.01, 0, { hint: t("0 是从头就在；片子只拍了一段时填这段开头") }),
      n("to", t("到第几秒消失"), 0, 900, 0.01, 0, { hint: t("0 是一直到结尾") }),
      n("focusTo", t("开头放大到第几秒"), 0, 900, 0.01, 0, { hint: t("0 是不放大；填了就从出现起（从头就在的从 0 秒起）放大摆在画面下半（让开歌词），到这一秒前缩回原来的位置") }),
      n("focusW", t("放大时多宽"), 0.2, 0.95, 0.01, 0.62, { adv: true }), n("focusH", t("放大时多高"), 0.15, 0.9, 0.01, 0.36, { adv: true }),
      n("focusX", t("放大时左右"), 0, 1, 0.005, 0.5, { adv: true }), n("focusY", t("放大时上下"), 0, 1, 0.005, 0.77, { adv: true }),
      n("fade", t("进出过渡几秒"), 0.05, 3, 0.05, 0.5, { adv: true }),
      tr("kick", t("光框跳跟着"), t("框跳")), trs("tracks", t("占位琴键亮跟着"), t("琴键")),
      { key: "label", label: t("占位时写的字"), kind: "text" }, { key: "labelFont", label: t("字体"), kind: "font", adv: true },
      col("color", t("光框颜色"), "b"),
      n("x", t("左右"), 0, 1, 0.005, 0.2), n("y", t("上下"), 0, 1, 0.005, 0.8), n("w", t("宽"), 0.05, 1, 0.005, 0.33), n("h", t("高"), 0.05, 1, 0.005, 0.17),
      i("lo", t("琴键从（MIDI）"), 21, 96, 36, { adv: true }), i("hi", t("琴键到（MIDI）"), 36, 108, 96, { adv: true }), depth(0.8),
    ],
  },
};
// 每样效果的不透明度（重击、撕画面是整个画面一起动的，不给）；散在一片里的三样能框个范围，只在框里出现。
for (const [k, E] of Object.entries(EFFECTS)) {
  if (k === "impact" || k === "glitch") continue;
  E.params.push(n("opacity", t("不透明度"), 0, 1, 0.05, 1, { hint: t("1 是原样，往下拉变淡、不那么显眼；跟 PS 图层的不透明度一样") }));
}
for (const k of ["glints", "lightning", "stars"]) {
  EFFECTS[k].box = "area";
  EFFECTS[k].params.push({ key: "area", label: t("范围"), kind: "area",
    hint: t("在画面上拖这个框：挪位置、拖角改大小，这样效果只在框里出现（大小不变，只换地方）。↺ 回到原来那一整片") });
}

// The project's look (画风, project.look): which way every effect is drawn unless it says otherwise (its own 打击感),
// and the finish (the 画面 settings) that suits it. Missing or "neon" is the neon look (霓虹灯: tubes on black).
// [id, 名字, 一句话, { hit: what an effect with no 打击感 of its own gets, post: finish to set when the look is picked,
//   pump: 整屏明暗多大, set only on a project that has the screen pump }]
// Every look sets tail too, so going back from neon (0.5) to pop does not leave the neon one in the project.
export const LOOKS = [
  ["neon", t("霓虹灯"), t("黑底上一根根发光的灯管，芯烧得发白，带光晕、色差和颗粒"), { hit: 0, post: { bloom: 0.85, chroma: 0.8, vignette: 0.6, grain: 0.02, tail: 0.5 }, pump: 0.03 }],
  ["pop", t("漫画块"), t("实心的色块带暗边，平涂、硬投影；鼓点靠形状弹、波纹推画面，歌词一个字一个字弹出来"), { hit: 1, post: { bloom: 0.7, chroma: 0.3, vignette: 0.35, grain: 0, tail: 1 }, pump: 0.09 }],
];
// A section's shot (镜头, sections[i].shot): how the whole scene is framed while that section plays. The ids must match
// SHOTS in scene.js; "" is the plain framing. [id, 名字, 一句话]
export const SHOT_NAMES = [
  ["", t("正着"), t("整个场面，不动")],
  ["near", t("近一点"), t("往里走一步，圈和地面大一圈")],
  ["close", t("贴近"), t("贴到圈跟前，圈占满大半个画面")],
  ["up", t("看天"), t("镜头抬起来，天多、地少")],
  ["down", t("看地"), t("镜头压下去，地面冲着人来")],
  ["left", t("左歪"), t("整个画面往左歪一点")],
  ["right", t("右歪"), t("整个画面往右歪一点")],
  ["push", t("慢慢推近"), t("这一段从头到尾一点点往里推，适合越来越紧的段落")],
  ["pull", t("慢慢拉远"), t("从贴近慢慢退出来，适合收尾")],
  ["roll", t("慢慢转"), t("从左歪慢慢转到右歪")],
];

// A section's wipe (转场): how the picture changes over to that section. The shapes are in wipes.js.
export const WIPE_NAMES = [
  ["", t("直接切"), t("不加转场，颜色和镜头一下换过去")],
  ["slash", t("斜切 →"), t("一道斜边从左扫到右，扫过的地方已经是新一段")],
  ["slashL", t("斜切 ←"), t("从右扫到左")],
  ["rise", t("升起"), t("一道横边从下往上推")],
  ["drop", t("落下"), t("从上往下压")],
  ["burst", t("爆开"), t("新一段从中间一个爆炸框里炸出来，适合副歌、最重的那一下")],
  ["scribble", t("涂满"), t("一支粗蜡笔来回涂，先横着扫、再竖着补，把新一段涂出来")],
  ["crack", t("裂开"), t("中间一道闪电形的缝往两边撕开，适合突然断掉、换气氛的地方")],
];

export const CAMERA = {
  name: t("镜头"), params: [
    tr("kick", t("推近跟着"), t("镜头推"), { hint: t("给底鼓") }), tr("roll", t("滚奏推近跟着"), t("镜头·滚奏"), { hint: t("军鼓滚上去时越来越近") }),
    n("kickZoom", t("每下推多少"), 0, 0.05, 0.001, 0.012), n("rollZoom", t("滚奏推多少"), 0, 0.1, 0.001, 0.035),
    n("energyZoom", t("响的段落推近多少"), 0, 0.1, 0.001, 0.02), n("drift", t("慢慢漂多远"), 0, 30, 0.5, 6),
  ],
};
export const POST = {
  name: t("画面"), params: [
    n("bloom", t("发光"), 0, 2, 0.05, 1), n("exposure", t("整体亮度"), 0.3, 2, 0.05, 1), n("chroma", t("色差"), 0, 3, 0.05, 0.6),
    n("vignette", t("暗角"), 0, 1.5, 0.05, 0.55), n("grain", t("颗粒"), 0, 0.1, 0.005, 0.03),
    n("tail", t("光晕散多远"), 0, 1, 0.05, 1, { adv: true, hint: t("小了光只留在灯管边上，画面更黑、鼓点不容易闪。没调过的跟画风走：霓虹灯 0.5，漫画块 1") }),
    n("knee", t("亮处从哪起往下压"), 0.5, 1, 0.01, 0.8, { adv: true, hint: t("比这亮的颜色慢慢压暗一点，灯管烧白时不至于一片死白；1 是不压，贴画好的图、平涂的颜色照原样出") }),
  ],
};
export const PUMP = {
  name: t("整屏明暗"), params: [
    tr("track", t("跟着"), t("整屏明暗"), { hint: t("给底鼓：每下整个画面亮一下") }),
    n("amount", t("明暗多大"), 0, 0.2, 0.005, 0.09, { hint: t("过 0.1 大闪会很多，看久了累眼。霓虹灯下灯管本来顶着白，整屏提亮容易成闪，0.03 上下就够。没调过的跟画风走：霓虹灯 0.03，漫画块 0.09") }),
    n("decay", t("暗回去多快（秒）"), 0.03, 0.3, 0.01, 0.09, { adv: true }),
  ],
};

// What a stem is (guessed from its name on the server, the ids must match server.py ROLES).
export const ROLE_NAMES = [
  ["kick", t("底鼓")], ["snare", t("军鼓")], ["clap", t("拍手")], ["hat", t("踩镲、镲片")], ["sub", t("超低音")], ["bass", t("贝斯")],
  ["guitar", t("吉他")], ["vocal", t("主唱")], ["shout", t("喊着唱")], ["chorus", t("和声")], ["pad", t("铺底、弦乐")], ["keys", t("钢琴、和弦")],
  ["lead", t("旋律（八音盒、合成器……）")], ["hit", t("重击、音效")], ["beep", t("哔声")], ["heart", t("心跳")], ["gear", t("发条、滴答")],
  ["chop", t("切碎的人声")], ["other", t("别的")],
];

// 「跟着搭」: the order to build a picture in, and which kind of stem each effect suggests.
// Following every suggestion gives a whole finished picture. slots: setting key -> stem kinds to look for;
// pick: take the n-th matching stem; extra: settings the suggestion fills in.
export const GUIDE = [
  { title: t("背景：天空和地面"), desc: t("先把舞台搭出来。天空跟着铺底慢慢浓淡；地面是往远处去的网格：超低音让它起伏，贝斯是从远处跑过来的亮线，底鼓每下往前推一格。"),
    items: [{ type: "sky", slots: { track: ["pad", "keys", "chorus"] } },
      { type: "floor", slots: { wave: ["sub"], pulse: ["bass"], kick: ["kick"] } }] },
  { title: t("中间的圈"), desc: t("画面的心脏。底鼓一下它胀一下、放出一圈波；有心跳声的让它跟着一下下跳；有滴答、发条声的让里面一圈一格格转。"),
    items: [{ type: "ring", slots: { kick: ["kick"], heart: ["heart"], gear: ["gear"] } }] },
  { title: t("鼓"), desc: t("让每一下鼓都看得见：军鼓、拍手从圈上炸出火花，踩镲在天上闪小星；整个画面跟着底鼓一亮一暗，镜头跟着底鼓轻轻推、军鼓滚上去时越推越近。"),
    items: [{ type: "sparks", label: t("火花（军鼓）"), slots: { track: ["snare"] }, extra: { color: "c", flash: 0.08 } },
      { type: "sparks", label: t("火花（拍手）"), slots: { track: ["clap"] }, extra: { color: "a", count: 10, flash: 0.03 } },
      { type: "glints", slots: { track: ["hat"] } },
      { global: "pump", label: t("整屏明暗"), slots: { track: ["kick"] } },   // 明暗多大不写，跟画风走（scene.js 的 pumpDef）
      { global: "camera", label: t("镜头"), slots: { kick: ["kick"], roll: ["snare"] } }] },
  { title: t("旋律和和弦"), desc: t("旋律的每个音是一颗星，从天上落到地面溅开（音越高越靠右）；和弦从地面升起光柱；吉他的重音劈闪电。"),
    items: [{ type: "stars", label: t("落星（旋律）"), slots: { track: ["lead"] } },
      { type: "beams", label: t("光柱（钢琴、和弦）"), slots: { track: ["keys"] }, extra: { color: "b", x0: 0.33, x1: 0.67 } },
      { type: "beams", label: t("光柱（第二条和弦：宽一点、矮一点）"), slots: { track: ["keys"] }, pick: 1, extra: { color: "c", x0: 0.1, x1: 0.9, height: 0.22, width: 22 } },
      { type: "lightning", slots: { track: ["guitar"] } }] },
  { title: t("歌词"), desc: t("歌词一个字一个字出来，照标点分语气，一句完了退场、下一句接上。主唱越响字越亮，喊的地方字会抖，每句会贴到主唱最近的一下开口。片头再在画面上方打一张歌名卡：歌名和作者。"),
    lyrics: true, items: [{ type: "lyrics", slots: { voice: ["vocal", "shout"], shout: ["shout"], snap: ["vocal"] }, fonts: true },
      { type: "title", label: t("歌名卡"), slots: { kick: ["kick"] }, fonts: true }] },
  { title: t("特别的声音"), desc: t("一首里只响几下的声音最适合做大动作：段头的重击让全场一起过载、抖、放冲击波；哔声画一道横线扫过去；切碎的人声把画面撕开。没有这类声音就跳过。"),
    items: [{ type: "impact", slots: { track: ["hit"] } }, { type: "beep", slots: { track: ["beep"] } }, { type: "glitch", slots: { track: ["chop"] } }] },
  { title: t("你的图和片子"), desc: t("放一张透明底的图（比如你画的角色），和你弹琴的片子。加上以后在画面上拖着摆位置、拖角改大小；片子还没拍的先放着，会画一排会亮的琴键占位。"),
    items: [{ type: "image", label: t("图片块"), file: "image", slots: { kick: ["kick"] }, extra: { x: 0.85, bottom: 1.03, height: 0.62 } },
      { type: "panel", label: t("视频块（弹琴的片子）"), file: "video", fileOptional: true, slots: { kick: ["kick"], tracks: ["lead"] }, extra: { x: 0.19, y: 0.8, w: 0.32, h: 0.19, label: t("我弹琴") } }] },
  { title: t("颜色和分段"), desc: t("每段换一套颜色、一个镜头，画面跟着歌走。去「颜色和分段」那页点「照建议排上」：照乐器进出自动分段（切在小节头上），同一类的段配同一套颜色，再排好镜头和转场。想自己分，点「打点分段」，边放边在每段开头按 Enter。"), action: "colors" },
  { title: t("出视频"), desc: t("从头放一遍看看，满意了就出。整首 2 分多钟的歌大约 3 分钟出完。"), action: "export" },
];

// The settings of an effect that point at stems.
export function trackParams(type) {
  const E = EFFECTS[type];
  return E ? E.params.filter((p) => p.kind === "track" || p.kind === "tracks") : [];
}
export function mainTrackKey(type) {
  const p = trackParams(type)[0];
  return p ? p.key : null;
}
