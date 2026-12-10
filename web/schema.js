// SPDX-License-Identifier: GPL-3.0-or-later
// What the editor knows about each effect: its name, what it does, its settings.
// Defaults here must match the Object.assign defaults in elements.js.
//   kind: track (one stem), tracks (several), num, int, color (palette slot), hex, text, font, image, video,
//         style (which look: options [[id, 名字, 一句话], …], def is the original look; missing means def)
//   slot: short name shown on the stem's row ("圈·胀"); adv: shown under 细调
//   only: [style ids] this setting does anything for; missing means every look

export const COLOR_SLOTS = [["a", "主色"], ["b", "副色"], ["c", "点缀"], ["hi", "高光"]];
export const PALETTE_KEYS = [["bg", "底色"], ["a", "主色"], ["b", "副色"], ["c", "点缀"], ["hi", "高光"]];

const n = (key, label, min, max, step, def, more = {}) => ({ key, label, kind: "num", min, max, step, def, ...more });
const i = (key, label, min, max, def, more = {}) => ({ key, label, kind: "int", min, max, step: 1, def, ...more });
const tr = (key, label, slot, more = {}) => ({ key, label, kind: "track", slot, ...more });
const trs = (key, label, slot, more = {}) => ({ key, label, kind: "tracks", slot, ...more });
const col = (key, label, def) => ({ key, label, kind: "color", def });
const sty = (def, options) => ({ key: "style", label: "样子", kind: "style", def, options });
const horizon = n("horizon", "地平线高低", 0.3, 0.9, 0.01, 0.64, { adv: true });
const depth = (def) => n("depth", "跟镜头动多少", 0, 1, 0.05, def, { adv: true, hint: "0 是钉在画面上，1 是跟着推近、抖得最多" });

export const EFFECTS = {
  sky: {
    name: "天空", desc: "背景：色雾、极光或落日，加上远处的星、地平线的光。跟着一条铺底的轨浓淡。",
    params: [
      sty("fog", [
        ["fog", "色雾", "几道淡淡的彩色光带横在天上慢慢漂，跟着轨浓淡"],
        ["aurora", "极光", "一两层光帘垂下来，下沿一根波浪形的亮灯管、往上一排细竖线越高越淡，轨越响帘子越长越亮"],
        ["sunset", "落日", "地平线上半个太阳，轮廓一根灯管、里面一条条横灯管往下流，地面上一串拉长的倒影"],
      ]),
      n("hit", "打击感", 0, 1.5, 0.05, 0, { hint: "0 是霓虹灯：黑底，星分三档、少数带十字光会眨，铺底响起来光带和地平线变亮。开了是实心的：色雾换成背后一整片放射光条；极光成一片片硬边的帘，折子一直往旁边滑；落日成一层层色带，太阳带暗边、往外一圈圈荡环。都跟着铺底的轨，不跟鼓闪" }),
      tr("track", "跟着", "色雾", { hint: "给铺底的轨" }), i("fog", "色雾多密", 0, 12, 5, { only: ["fog"], hint: "霓虹灯：天上横着几道淡光带，5 是三道，最多四道；漫画块的天是背后一整片放射光条，不管这项" }), i("stars", "远星数", 0, 400, 150), horizon,
    ],
  },
  floor: {
    name: "地面", desc: "透视的地面网格。超低音让它起伏，贝斯是从远处跑过来的亮线，底鼓每下往前推一格。",
    params: [
      sty("grid", [
        ["grid", "网格", "透视的网格往前走：超低音起伏，贝斯跑亮线，底鼓推一格"],
        ["ridge", "山脊", "四层山的轮廓灯管，远的高而淡、近的矮而亮；贝斯沿最近那道山往两边跑"],
      ]),
      n("hit", "打击感", 0, 1.5, 0.05, 0, { hint: "0 是霓虹灯：网格、山脊都是灯管，底鼓那下地面荡开一圈、近处几排烧亮，圈、光柱、落星在地上有倒影。开了是实心的：网格换成地砖，每下底鼓往前一格、近处一沉，贝斯点亮一排砖跑过来；山脊换成一层层剪纸的山，底鼓一沉一弹，贝斯沿最近那道山跑一段亮边" }),
      tr("wave", "起伏跟着", "起伏", { hint: "给超低音" }), trs("pulse", "亮线跟着", "亮线", { hint: "给贝斯，可以挑几条" }),
      tr("kick", "推格跟着", "推格", { hint: "给底鼓" }),
      col("color", "网格颜色", "b"), col("pulseColor", "亮线颜色", "c"),
      n("speed", "往前走多快", 0, 8, 0.1, 2.2), n("waveAmp", "起伏多高", 0, 0.3, 0.005, 0.09),
      i("cols", "网格列数", 6, 40, 22, { adv: true, only: ["grid"] }), i("far", "看多远", 10, 60, 30, { adv: true, only: ["grid"] }), horizon,
    ],
  },
  ring: {
    name: "中间的圈", desc: "画面的心脏：底鼓让它胀、放出圈波，心跳让它一下下跳，发条让内圈一格格转。", box: "circle",
    params: [
      sty("ring", [
        ["ring", "圈波", "底鼓让它胀、放出圈波，心跳让它跳，发条让内圈一格格转"],
        ["spectrum", "频谱圈", "一圈圆头短条往外长：上面高音、两边中音、下面低音，底鼓把整圈往外推"],
        ["halo", "光环", "几层虚线圈反着转：底鼓点亮外圈、放出一道，心跳让中圈胀，发条转内圈"],
      ]),
      tr("kick", "胀跟着", "胀", { hint: "给底鼓" }), tr("heart", "心跳跟着", "心跳"), tr("gear", "内圈转跟着", "内圈转"),
      col("color", "颜色", "a"),
      n("hit", "打击感", 0, 1.5, 0.05, 0, { only: ["ring", "spectrum", "halo"], hint: "0 是霓虹灯：粗细三档的灯管，外圈慢转、一个亮头绕着跑，底鼓那下芯变粗烧白、弹大、放一道圈波；开了是实心带暗边、一直在转的圈（频谱圈是实心圆头条，光环是实心虚线圈），鼓点弹大、咔一格、波纹推开画面" }),
      n("x", "左右", 0, 1, 0.005, 0.5), n("y", "上下", 0, 1, 0.005, 0.4), n("r", "大小", 0.04, 0.45, 0.005, 0.19), depth(0.6),
    ],
  },
  stars: {
    name: "落星", desc: "每个音一颗星，在弹的那一下亮、落到地面溅开；音越高越靠右。这条轨带了谱（音高）才排得开。",
    params: [
      sty("star", [
        ["star", "落星", "每个音一颗星，弹的那下亮、落到地面溅开"],
        ["petal", "花瓣", "每个音一片花瓣打着转飘下来，落地弹起几片小的"],
      ]),
      tr("track", "跟着", "落星"), col("color", "颜色", "a"), n("fall", "落多久（秒）", 0.3, 3, 0.05, 1.15),
      n("hit", "打击感", 0, 1.5, 0.05, 0, { only: ["star", "petal"], hint: "0 是霓虹灯：亮头拖一根渐细的尾灯管，正好在音上落地溅开一圈椭圆灯管，花瓣是灯管描的轮廓边落边转；开了是实心带暗边的：星在音之前落下、正好在音上砸地碎开，花在音上弹开再散落" }),
      horizon, depth(0.5)],
  },
  beams: {
    name: "光柱", desc: "每个音从地面升起一根光柱，音越高越靠右，按多长亮多长。", box: "span",
    params: [
      sty("beam", [
        ["beam", "光柱", "每个音从地平线升起一根光柱"],
        ["fan", "光扇", "五道光扇开往上打，换和弦扫一个角度，按住的音慢慢扫"],
      ]),
      tr("track", "跟着", "光柱"), col("color", "颜色", "b"),
      n("x0", "左边到", 0, 1, 0.005, 0.3), n("x1", "右边到", 0, 1, 0.005, 0.7),
      n("height", "多高", 0.05, 0.64, 0.005, 0.36), i("width", "多粗", 6, 80, 30),
      n("hit", "打击感", 0, 1.5, 0.05, 0, { only: ["beam", "fan"], hint: "0 是霓虹灯：光柱是立着的灯管（根部最亮）加往上散开的淡光，放手时从上往下灭；光扇是从地平线正中扇开的五道激光，扫的时候拖余辉。开了是动画那种平涂半透明的光柱、光锥（光扇是画面底下五盏舞台灯，低音往左斜、高音往右斜），音上一下顶到画面顶（张到最宽），放开收成细线，脚下扫环推画面" }),
      { ...horizon, only: ["beam"] }, depth(0.45),
    ],
  },
  lightning: {
    name: "闪电", desc: "每下重音劈一道闪电，整屏不跟着亮。",
    params: [
      tr("track", "跟着", "闪电"), col("color", "颜色", "c"),
      n("gap", "最少隔几秒一道", 0.05, 2, 0.01, 0.22), n("minStrength", "多响才劈", 0, 1, 0.01, 0.3),
      n("life", "留多久（秒）", 0.05, 0.8, 0.01, 0.2),
      n("hit", "打击感", 0, 1.5, 0.05, 0, { hint: "0 是霓虹灯：白芯彩晕的电弧灯管，折线带两级分叉，劈的那下连闪三帧、每帧路径略变，留 0.2 秒余辉；开了是平涂硬边的折线光，劈下来停一下收成细线，落点崩光芒、镜头一震、推画面" }),
      horizon, depth(0.3),
    ],
  },
  sparks: {
    name: "火花", desc: "每一下从圈上炸开一圈火花，炸开那下起点亮一下。",
    params: [
      sty("spark", [
        ["spark", "火花", "从圈上炸开一把短灯管，带着重力往下弯、越飞越细"],
        ["stardust", "星屑", "从圈上撒出一把一闪一闪的小四角星，飘得慢、留得久"],
      ]),
      tr("track", "跟着", "火花"), col("color", "颜色", "c"),
      i("count", "几根", 2, 40, 16), n("flash", "炸开那下多亮", 0, 0.3, 0.005, 0.05, { hint: "霓虹灯：起点那段圈和火花头刚炸开那一下亮多少（星屑是刚撒出来那下每颗多一个亮点），整屏不闪；漫画块：整屏跟着闪一下（乘 0.3）。0 是不额外亮" }),
      n("hit", "打击感", 0, 1.5, 0.05, 0, { only: ["spark", "stardust"], hint: "0 是霓虹灯：短灯管拖三段余辉、星屑更细更多会眨；开了是实心带暗边的尖刺、星环，大的那下弹出爆形、推画面" }),
      n("spread", "炸多远", 0.3, 2.5, 0.05, 1), n("life", "留多久（秒）", 0.2, 1.5, 0.05, 0.6), depth(0.65),
    ],
  },
  glints: {
    name: "小星闪", desc: "每一下在天上闪一颗小星。",
    params: [tr("track", "跟着", "小星闪"), col("color", "颜色", "hi"), n("life", "亮多久（秒）", 0.08, 1, 0.01, 0.28),
      n("hit", "打击感", 0, 1.5, 0.05, 0, { hint: "0 是霓虹灯带十字光的小星，天上固定几处轮着闪；开了是实心带暗边的四角星，弹出来冲过头、转着缩回，开镲大一号带一圈小环、推画面" }),
      horizon, depth(0.25)],
  },
  impact: {
    name: "重击", desc: "大的一下：抖、推近、色差一跳，从圈上放出冲击波。给一段只响几下的轨（段头重击这种）。",
    params: [n("hit", "打击感", 0, 1.5, 0.05, 0, { hint: "0 是霓虹灯：全场灯管一起过载 0.15 秒，圈上放一道粗圈波，色差一跳就退，过后外圈一两段灯管接触不良地闪几下；开了是集中线冲进来、波纹推开整个画面" }), 
      tr("track", "跟着", "重击"), col("color", "冲击波颜色", "hi"),
      n("flash", "整屏泛白多少", 0, 1, 0.01, 0.75, { hint: "两套画风都只在那一下整屏泛一口白、两帧就没（乘 0.12，不刷成白屏）。劲在别处：霓虹灯是全场灯管过载、粗圈波、接触不良，漫画块是集中线和波纹推画面" }), n("shake", "抖多大", 0, 80, 1, 24), n("zoom", "推近多少", 0, 0.3, 0.005, 0.07),
      n("chroma", "色差", 0, 30, 0.5, 10), n("gap", "最少隔几秒", 0.05, 2, 0.01, 0.25), n("minStrength", "多响才算", 0, 1, 0.01, 0.2),
    ],
  },
  beep: {
    name: "横线", desc: "这条轨响着时一根横线横贯画面，每一下从左扫到右（像示波器、监护仪的哔）。", box: "hline",
    params: [tr("track", "跟着", "横线"), col("color", "颜色", "a"), n("y", "上下", 0, 1, 0.005, 0.4), n("sweep", "扫过去要几秒", 0.05, 2, 0.01, 0.3),
      n("hit", "打击感", 0, 1.5, 0.05, 0, { hint: "0 是霓虹灯的示波器扫描线：每一下一段波形从左扫到右，后面拖荧光余辉，底下一排很淡的刻度点；开了是心电监护的走线（平涂半透明的光），每一下在走线头上画一个心跳尖峰、头一弹，响的那下崩光、推画面" })],
  },
  glitch: {
    name: "撕画面", desc: "每一下把画面横着撕开几条。",
    params: [tr("track", "跟着", "撕画面"), n("amount", "撕多狠", 0, 1, 0.01, 0.45),
      n("hit", "打击感", 0, 1.5, 0.05, 0, { hint: "0 是霓虹灯：撕一下慢慢合上，撕的那几帧随机两成粗灯管断电；开了是一帧一帧顿着撕，插进几条平涂色块每帧乱跳，带色差、镜头一震，最狠的那下画面横着一错、歪一下再弹回" })],
  },
  lyrics: {
    name: "歌词", desc: "歌词一句句、一个字一个字出来，照每句结尾的标点分语气；主唱越响字越亮，喊的地方字会抖。", box: "text",
    params: [n("hit", "打击感", 0, 1.5, 0.05, 0, { hint: "0 是霓虹灯：字外面一圈灯管，一个字一个字通电：！喊的快亮、过载、抖，？问号那根一直忽明忽暗，。稳亮、底下一根灯管从左画到右，……慢慢亮、暗一档，退场是断电。开了是实心字一个个弹出来：！喊的大而歪、？问号放大在晃、。端正带下划线、……小一号慢慢浮出来" }), 
      trs("voice", "字亮跟着", "字亮", { hint: "给主唱" }), tr("shout", "字抖跟着", "字抖"),
      tr("snap", "每句对齐到", "对齐", { hint: "每句贴到这条轨最近的一下（前后 0.3 秒内）" }),
      { key: "font", label: "字体", kind: "font" }, { key: "subFont", label: "译文字体", kind: "font" },
      col("color", "光的颜色", "a"),
      i("size", "字号", 50, 260, 150), i("subSize", "译文字号", 16, 110, 52),
      n("y", "上下", 0, 1, 0.005, 0.4), n("maxWidth", "最宽占画面", 0.3, 0.96, 0.01, 0.74),
      { key: "stroke", label: "描边颜色", kind: "hex", def: "#14061c", adv: true }, depth(0.85),
    ],
  },
  title: {
    name: "歌名卡", desc: "片头在画面上方打出歌名和作者（不挡歌词）；也能在片尾、最后一句唱完以后再出一次，停到结尾。", box: "text",
    params: [n("hit", "打击感", 0, 1.5, 0.05, 0, { hint: "0 是霓虹灯的招牌：双线灯管的圆角框先通电，歌名一个字一个字亮，作者那行是框下一条小灯牌，底鼓让框过载；开了是实心的底条从左边甩进来、字一个个砸上去，落地推一下画面" }),
      { key: "text", label: "歌名", kind: "text", hint: "空着就用这首歌的歌名（「整体」页里的「歌名」）" },
      { key: "by", label: "作者那行", kind: "text", hint: "比如「词曲 某某」「某某 feat. 某某」；空着就只出歌名" },
      n("start", "片头从第几秒出", 0, 120, 0.1, 0.4),
      n("hold", "片头停几秒", 0, 30, 0.1, 4.5, { hint: "0 是片头不出" }),
      n("tail", "片尾停几秒", 0, 30, 0.1, 0, { hint: "0 是片尾不出；填了就在最后这几秒再出一次（等最后一句歌词唱完），停到结尾" }),
      tr("kick", "卡跳跟着", "卡跳", { hint: "给底鼓：霓虹灯是框跟着过载，漫画块是底条跟着弹" }),
      { key: "font", label: "字体", kind: "font" }, { key: "subFont", label: "作者那行的字体", kind: "font" },
      { ...col("color", "颜色", "a"), hint: "霓虹灯是招牌里面那道框和字的光，漫画块是底条" },
      i("size", "字号", 40, 260, 120), i("subSize", "作者那行字号", 16, 110, 46),
      n("y", "上下", 0, 1, 0.005, 0.15), n("maxWidth", "最宽占画面", 0.3, 0.96, 0.01, 0.82),
      { key: "stroke", label: "描边颜色", kind: "hex", def: "#14061c", adv: true }, depth(0.85),
    ],
  },
  image: {
    name: "图片块", desc: "一张透明底的图站在画面里，顺着轮廓两道灯管（漫画块是贴纸），跟着鼓轻轻跳，歌安静时跟着暗。", box: "image",
    params: [n("hit", "打击感", 0, 1.5, 0.05, 0, { hint: "0 是霓虹灯：顺着轮廓两道灯管，底鼓那下灯管过载；开了是贴纸（浅边、暗边、硬投影），跟着底鼓弹：落下前一缩、一弹、左右轮流歪" }), 
      { key: "src", label: "图", kind: "image" }, tr("kick", "跳跟着", "图跳"), col("rim", "轮廓光颜色", "a"),
      n("x", "左右", -0.2, 1.2, 0.005, 0.84), n("bottom", "底边", 0.2, 1.4, 0.005, 1.02), n("height", "多高", 0.03, 1.3, 0.005, 0.66),
      n("from", "从第几秒出现", 0, 900, 0.01, 0, { hint: "0 是从头就在；只想让它在一段里出现时填这段开头" }),
      n("to", "到第几秒消失", 0, 900, 0.01, 0, { hint: "0 是一直到结尾" }),
      n("fade", "进出过渡几秒", 0.05, 3, 0.05, 0.5, { adv: true }),
      n("sway", "摇多少", 0, 0.05, 0.001, 0.008, { adv: true }), depth(0.85),
    ],
  },
  panel: {
    name: "视频块", desc: "一块屏放弹琴的片子，框是双线灯管（漫画块是实心框的卡片）；没给片子时画一排会亮的琴键占位。", box: "rect",
    params: [n("hit", "打击感", 0, 1.5, 0.05, 0, { hint: "0 是霓虹灯：双线灯管的框，底鼓那下过载；开了是实心框的卡片，跟着底鼓弹一下" }), 
      { key: "src", label: "片子", kind: "video" },
      n("offset", "片子从歌的第几秒开始", -60, 600, 0.01, 0), n("rate", "片子快慢", 0.5, 2, 0.001, 1, { adv: true }),
      n("from", "从第几秒出现", 0, 900, 0.01, 0, { hint: "0 是从头就在；片子只拍了一段时填这段开头" }),
      n("to", "到第几秒消失", 0, 900, 0.01, 0, { hint: "0 是一直到结尾" }),
      n("focusTo", "开头放大到第几秒", 0, 900, 0.01, 0, { hint: "0 是不放大；填了就从出现起（从头就在的从 0 秒起）放大摆在画面下半（让开歌词），到这一秒前缩回原来的位置" }),
      n("focusW", "放大时多宽", 0.2, 0.95, 0.01, 0.62, { adv: true }), n("focusH", "放大时多高", 0.15, 0.9, 0.01, 0.36, { adv: true }),
      n("focusX", "放大时左右", 0, 1, 0.005, 0.5, { adv: true }), n("focusY", "放大时上下", 0, 1, 0.005, 0.77, { adv: true }),
      n("fade", "进出过渡几秒", 0.05, 3, 0.05, 0.5, { adv: true }),
      tr("kick", "光框跳跟着", "框跳"), trs("tracks", "占位琴键亮跟着", "琴键"),
      { key: "label", label: "占位时写的字", kind: "text" }, { key: "labelFont", label: "字体", kind: "font", adv: true },
      col("color", "光框颜色", "b"),
      n("x", "左右", 0, 1, 0.005, 0.2), n("y", "上下", 0, 1, 0.005, 0.8), n("w", "宽", 0.05, 1, 0.005, 0.33), n("h", "高", 0.05, 1, 0.005, 0.17),
      i("lo", "琴键从（MIDI）", 21, 96, 36, { adv: true }), i("hi", "琴键到（MIDI）", 36, 108, 96, { adv: true }), depth(0.8),
    ],
  },
};
// 每样效果的不透明度（重击、撕画面是整个画面一起动的，不给）；散在一片里的三样能框个范围，只在框里出现。
for (const [k, E] of Object.entries(EFFECTS)) {
  if (k === "impact" || k === "glitch") continue;
  E.params.push(n("opacity", "不透明度", 0, 1, 0.05, 1, { hint: "1 是原样，往下拉变淡、不那么显眼；跟 PS 图层的不透明度一样" }));
}
for (const k of ["glints", "lightning", "stars"]) {
  EFFECTS[k].box = "area";
  EFFECTS[k].params.push({ key: "area", label: "范围", kind: "area",
    hint: "在画面上拖这个框：挪位置、拖角改大小，这样效果只在框里出现（大小不变，只换地方）。↺ 回到原来那一整片" });
}

// The project's look (画风, project.look): which way every effect is drawn unless it says otherwise (its own 打击感),
// and the finish (the 画面 settings) that suits it. Missing or "neon" is the neon look (霓虹灯: tubes on black).
// [id, 名字, 一句话, { hit: what an effect with no 打击感 of its own gets, post: finish to set when the look is picked,
//   pump: 整屏明暗多大, set only on a project that has the screen pump }]
// Every look sets tail too, so going back from neon (0.5) to pop does not leave the neon one in the project.
export const LOOKS = [
  ["neon", "霓虹灯", "黑底上一根根发光的灯管，芯烧得发白，带光晕、色差和颗粒", { hit: 0, post: { bloom: 0.85, chroma: 0.8, vignette: 0.6, grain: 0.02, tail: 0.5 }, pump: 0.03 }],
  ["pop", "漫画块", "实心的色块带暗边，平涂、硬投影；鼓点靠形状弹、波纹推画面，歌词一个字一个字弹出来", { hit: 1, post: { bloom: 0.7, chroma: 0.3, vignette: 0.35, grain: 0, tail: 1 }, pump: 0.09 }],
];
// A section's shot (镜头, sections[i].shot): how the whole scene is framed while that section plays. The ids must match
// SHOTS in scene.js; "" is the plain framing. [id, 名字, 一句话]
export const SHOT_NAMES = [
  ["", "正着", "整个场面，不动"],
  ["near", "近一点", "往里走一步，圈和地面大一圈"],
  ["close", "贴近", "贴到圈跟前，圈占满大半个画面"],
  ["up", "看天", "镜头抬起来，天多、地少"],
  ["down", "看地", "镜头压下去，地面冲着人来"],
  ["left", "左歪", "整个画面往左歪一点"],
  ["right", "右歪", "整个画面往右歪一点"],
  ["push", "慢慢推近", "这一段从头到尾一点点往里推，适合越来越紧的段落"],
  ["pull", "慢慢拉远", "从贴近慢慢退出来，适合收尾"],
  ["roll", "慢慢转", "从左歪慢慢转到右歪"],
];

// A section's wipe (转场): how the picture changes over to that section. The shapes are in wipes.js.
export const WIPE_NAMES = [
  ["", "直接切", "不加转场，颜色和镜头一下换过去"],
  ["slash", "斜切 →", "一道斜边从左扫到右，扫过的地方已经是新一段"],
  ["slashL", "斜切 ←", "从右扫到左"],
  ["rise", "升起", "一道横边从下往上推"],
  ["drop", "落下", "从上往下压"],
  ["burst", "爆开", "新一段从中间一个爆炸框里炸出来，适合副歌、最重的那一下"],
  ["crack", "裂开", "中间一道闪电形的缝往两边撕开，适合突然断掉、换气氛的地方"],
];

export const CAMERA = {
  name: "镜头", params: [
    tr("kick", "推近跟着", "镜头推", { hint: "给底鼓" }), tr("roll", "滚奏推近跟着", "镜头·滚奏", { hint: "军鼓滚上去时越来越近" }),
    n("kickZoom", "每下推多少", 0, 0.05, 0.001, 0.012), n("rollZoom", "滚奏推多少", 0, 0.1, 0.001, 0.035),
    n("energyZoom", "响的段落推近多少", 0, 0.1, 0.001, 0.02), n("drift", "慢慢漂多远", 0, 30, 0.5, 6),
  ],
};
export const POST = {
  name: "画面", params: [
    n("bloom", "发光", 0, 2, 0.05, 1), n("exposure", "整体亮度", 0.3, 2, 0.05, 1), n("chroma", "色差", 0, 3, 0.05, 0.6),
    n("vignette", "暗角", 0, 1.5, 0.05, 0.55), n("grain", "颗粒", 0, 0.1, 0.005, 0.03),
    n("tail", "光晕散多远", 0, 1, 0.05, 1, { adv: true, hint: "小了光只留在灯管边上，画面更黑、鼓点不容易闪。没调过的跟画风走：霓虹灯 0.5，漫画块 1" }),
  ],
};
export const PUMP = {
  name: "整屏明暗", params: [
    tr("track", "跟着", "整屏明暗", { hint: "给底鼓：每下整个画面亮一下" }),
    n("amount", "明暗多大", 0, 0.2, 0.005, 0.09, { hint: "过 0.1 大闪会很多，看久了累眼。霓虹灯下灯管本来顶着白，整屏提亮容易成闪，0.03 上下就够。没调过的跟画风走：霓虹灯 0.03，漫画块 0.09" }),
    n("decay", "暗回去多快（秒）", 0.03, 0.3, 0.01, 0.09, { adv: true }),
  ],
};

// What a stem is (guessed from its name on the server, the ids must match server.py ROLES).
export const ROLE_NAMES = [
  ["kick", "底鼓"], ["snare", "军鼓"], ["clap", "拍手"], ["hat", "踩镲、镲片"], ["sub", "超低音"], ["bass", "贝斯"],
  ["guitar", "吉他"], ["vocal", "主唱"], ["shout", "喊着唱"], ["chorus", "和声"], ["pad", "铺底、弦乐"], ["keys", "钢琴、和弦"],
  ["lead", "旋律（八音盒、合成器……）"], ["hit", "重击、音效"], ["beep", "哔声"], ["heart", "心跳"], ["gear", "发条、滴答"],
  ["chop", "切碎的人声"], ["other", "别的"],
];

// 「跟着搭」: the order to build a picture in, and which kind of stem each effect suggests.
// Following every suggestion gives a whole finished picture. slots: setting key -> stem kinds to look for;
// pick: take the n-th matching stem; extra: settings the suggestion fills in.
export const GUIDE = [
  { title: "背景：天空和地面", desc: "先把舞台搭出来。天空跟着铺底慢慢浓淡；地面是往远处去的网格：超低音让它起伏，贝斯是从远处跑过来的亮线，底鼓每下往前推一格。",
    items: [{ type: "sky", slots: { track: ["pad", "keys", "chorus"] } },
      { type: "floor", slots: { wave: ["sub"], pulse: ["bass"], kick: ["kick"] } }] },
  { title: "中间的圈", desc: "画面的心脏。底鼓一下它胀一下、放出一圈波；有心跳声的让它跟着一下下跳；有滴答、发条声的让里面一圈一格格转。",
    items: [{ type: "ring", slots: { kick: ["kick"], heart: ["heart"], gear: ["gear"] } }] },
  { title: "鼓", desc: "让每一下鼓都看得见：军鼓、拍手从圈上炸出火花，踩镲在天上闪小星；整个画面跟着底鼓一亮一暗，镜头跟着底鼓轻轻推、军鼓滚上去时越推越近。",
    items: [{ type: "sparks", label: "火花（军鼓）", slots: { track: ["snare"] }, extra: { color: "c", flash: 0.08 } },
      { type: "sparks", label: "火花（拍手）", slots: { track: ["clap"] }, extra: { color: "a", count: 10, flash: 0.03 } },
      { type: "glints", slots: { track: ["hat"] } },
      { global: "pump", label: "整屏明暗", slots: { track: ["kick"] } },   // 明暗多大不写，跟画风走（scene.js 的 pumpDef）
      { global: "camera", label: "镜头", slots: { kick: ["kick"], roll: ["snare"] } }] },
  { title: "旋律和和弦", desc: "旋律的每个音是一颗星，从天上落到地面溅开（音越高越靠右）；和弦从地面升起光柱；吉他的重音劈闪电。",
    items: [{ type: "stars", label: "落星（旋律）", slots: { track: ["lead"] } },
      { type: "beams", label: "光柱（钢琴、和弦）", slots: { track: ["keys"] }, extra: { color: "b", x0: 0.33, x1: 0.67 } },
      { type: "beams", label: "光柱（第二条和弦：宽一点、矮一点）", slots: { track: ["keys"] }, pick: 1, extra: { color: "c", x0: 0.1, x1: 0.9, height: 0.22, width: 22 } },
      { type: "lightning", slots: { track: ["guitar"] } }] },
  { title: "歌词", desc: "歌词一个字一个字出来，照标点分语气，一句完了退场、下一句接上。主唱越响字越亮，喊的地方字会抖，每句会贴到主唱最近的一下开口。片头再在画面上方打一张歌名卡：歌名和作者。",
    lyrics: true, items: [{ type: "lyrics", slots: { voice: ["vocal", "shout"], shout: ["shout"], snap: ["vocal"] }, fonts: true },
      { type: "title", label: "歌名卡", slots: { kick: ["kick"] }, fonts: true }] },
  { title: "特别的声音", desc: "一首里只响几下的声音最适合做大动作：段头的重击让全场一起过载、抖、放冲击波；哔声画一道横线扫过去；切碎的人声把画面撕开。没有这类声音就跳过。",
    items: [{ type: "impact", slots: { track: ["hit"] } }, { type: "beep", slots: { track: ["beep"] } }, { type: "glitch", slots: { track: ["chop"] } }] },
  { title: "你的图和片子", desc: "放一张透明底的图（比如你画的角色），和你弹琴的片子。加上以后在画面上拖着摆位置、拖角改大小；片子还没拍的先放着，会画一排会亮的琴键占位。",
    items: [{ type: "image", label: "图片块", file: "image", slots: { kick: ["kick"] }, extra: { x: 0.85, bottom: 1.03, height: 0.62 } },
      { type: "panel", label: "视频块（弹琴的片子）", file: "video", fileOptional: true, slots: { kick: ["kick"], tracks: ["lead"] }, extra: { x: 0.19, y: 0.8, w: 0.32, h: 0.19, label: "我弹琴" } }] },
  { title: "颜色和分段", desc: "每段换一套颜色、一个镜头，画面跟着歌走。去「颜色和分段」那页点「照建议排上」：照乐器进出自动分段（切在小节头上），同一类的段配同一套颜色，再排好镜头和转场。想自己分，点「打点分段」，边放边在每段开头按 Enter。", action: "colors" },
  { title: "出视频", desc: "从头放一遍看看，满意了就出。整首 2 分多钟的歌大约 3 分钟出完。", action: "export" },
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
