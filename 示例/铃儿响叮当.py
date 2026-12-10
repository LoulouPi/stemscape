# SPDX-License-Identifier: GPL-3.0-or-later
"""首页「先看个示例」用的示例歌：《铃儿响叮当》（Jingle Bells，J. L. Pierpont，1857 年出版，公有领域的曲子）。

    python 示例/铃儿响叮当.py [出到哪个夹] [--en]        不给夹就出到 示例/出/铃儿响叮当/（--en：示例/出/Jingle Bells/）

编配是这里自己排的，声音用 numpy 合成（几样乐器的做法借 造示例.py 的），不用任何人的录音。出八条分轨
（底鼓、军鼓、雪橇铃、贝斯、八音盒、铺底、和弦、重击）、整首.wav、谱.mid、歌词.json 和搭好画面的项目文件。
歌词的中文是这里自己写的（通行的那版中文译词还在版权期里，没用），译文那行是原来的英文词。
英文界面出的是英文那份（build 的 lang="en"）：轨名、段名、文件名是英文，原来的英文词当主句、不带译文；
声音、谱、画面跟中文那份一样。
种子固定，两次出来逐字节一样。40 小节、每分钟 132 拍，一分十四秒：前奏 4 小节、主歌 16、副歌 16、尾 4。

这份脚本照 GPL；它出的这首示例歌本身（编配、声音、谱、中文词）另外照 CC0 1.0 放弃权利，随便用
（https://creativecommons.org/publicdomain/zero/1.0/）。
"""
import json
import os
import shutil
import struct
import sys
import wave

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import 造示例 as base      # 只借它合成乐器的函数（底鼓、军鼓、贝斯、八音盒、铺底、和弦、重击）；那份是自查的基准，不动它

SR = base.SR
BPM = 132
BEAT = 60 / BPM
BAR = 4 * BEAT
BARS = 40
LENGTH = BARS * BAR + 1.6                  # 最后一个音留一截余音
N = int(round(LENGTH * SR))
SEED = 18570916                            # 这首歌出版的日子
NAME = "铃儿响叮当"
TRACKS = ["底鼓", "军鼓", "雪橇铃", "贝斯", "八音盒", "铺底", "和弦", "重击"]
ROLES = {"底鼓": "kick", "军鼓": "snare", "雪橇铃": "hat", "贝斯": "bass", "八音盒": "lead", "铺底": "pad", "和弦": "keys", "重击": "hit"}
DRUM_PITCH = {"底鼓": 36, "军鼓": 38, "雪橇铃": 83, "重击": 49}
INTRO, VERSE, CHORUS, TAG = 0, 4, 20, 36   # 各段从第几小节起

P = {"G4": 67, "A4": 69, "B4": 71, "C5": 72, "D5": 74, "E5": 76, "F5": 77, "G5": 79, "A5": 81, "C6": 84}
THIRD = {67: 71, 69: 72, 71: 74, 72: 76, 74: 77, 76: 79, 77: 81, 79: 83, 81: 84}      # C 大调里往上三度：副歌后半加的那个声部
# 旋律：一小节一行，(音, 几拍)
A1 = [("E5", 1), ("E5", 1), ("E5", 2)]
A3 = [("E5", 1), ("G5", 1), ("C5", 1.5), ("D5", 0.5)]
B1 = [("F5", 1), ("F5", 1), ("F5", 1.5), ("F5", 0.5)]
B2 = [("F5", 1), ("E5", 1), ("E5", 1), ("E5", 0.5), ("E5", 0.5)]
V1 = [("G4", 1), ("E5", 1), ("D5", 1), ("C5", 1)]
V5 = [("A4", 1), ("F5", 1), ("E5", 1), ("D5", 1)]
MELODY_CHORUS = [A1, A1, A3, [("E5", 4)], B1, B2, [("E5", 1), ("D5", 1), ("D5", 1), ("E5", 1)], [("D5", 2), ("G5", 2)],
                 A1, A1, A3, [("E5", 4)], B1, B2, [("G5", 1), ("G5", 1), ("F5", 1), ("D5", 1)], [("C5", 4)]]
MELODY_VERSE = [V1, [("G4", 3), ("G4", 0.5), ("G4", 0.5)], V1, [("A4", 4)], V5, [("B4", 4)], [("G5", 1), ("G5", 1), ("F5", 1), ("D5", 1)], [("E5", 4)],
                V1, [("G4", 4)], V1, [("A4", 3), ("A4", 1)], V5, [("G5", 1), ("G5", 1), ("G5", 1), ("G5", 1)],
                [("A5", 1), ("G5", 1), ("F5", 1), ("D5", 1)], [("C5", 2), ("G5", 2)]]
# 和弦：三个音、贝斯的根音、贝斯的五音
CH = {"C": ([60, 64, 67], 36, 43), "F": ([60, 65, 69], 41, 36), "G": ([59, 62, 67], 43, 38),
      "G7": ([59, 62, 65, 67], 43, 38), "D7": ([60, 62, 66, 69], 38, 45)}
CHORDS_VERSE = ["C", "C", "C", "F", "F", "G", "G7", "C", "C", "C", "C", "F", "F", "C", "G7", "C"]
CHORDS_CHORUS = ["C", "C", "C", "C", "F", "C", "D7", "G7", "C", "C", "C", "C", "F", "C", "G7", "C"]
CHORDS = ["C"] * 4 + CHORDS_VERSE + CHORDS_CHORUS + ["G7", "C", "C", "C"]

# 歌词：(第几小节, 第几拍, 中文, 原来的英文词)。中文句尾的标点照语气写：软件照它排版（！喊、？问、。平着说、……和——拖着）
LYRICS = [
    (4, 0, "冲过一片白茫茫的雪。", "Dashing through the snow"),
    (5, 3, "一匹马，拉着敞篷的雪橇！", "In a one-horse open sleigh"),
    (8, 0, "越过田野……", "O'er the fields we go"),
    (10, 0, "一路笑个不停！", "Laughing all the way"),
    (12, 0, "马尾巴上铃铛在响。", "Bells on bobtail ring"),
    (14, 0, "听得人心里亮堂堂！", "Making spirits bright"),
    (15, 3, "坐着雪橇唱着歌，多开心！", "What fun it is to ride and sing"),
    (18, 0, "就唱今晚这首雪橇歌。", "A sleighing song tonight"),
    (20, 0, "叮铃铃！叮铃铃！", "Jingle bells, jingle bells"),
    (22, 0, "铃儿一路响！", "Jingle all the way"),
    (24, 0, "你说坐上去多开心？", "Oh what fun it is to ride"),
    (25, 3, "一匹马拉的敞篷雪橇！", "In a one-horse open sleigh"),
    (28, 0, "叮铃铃！叮铃铃！", "Jingle bells, jingle bells"),
    (30, 0, "铃儿一路响！", "Jingle all the way"),
    (32, 0, "啊，多开心……", "Oh what fun it is to ride"),
    (33, 3, "一匹马拉的敞篷雪橇！", "In a one-horse open sleigh"),
    (36, 0, "一匹马拉的敞篷雪橇——", "In a one-horse open sleigh"),
]
# 英文那份：词跟上面一句对一句，句尾标点照中文那句的语气补（! 喊、… 和 — 拖着；软件照它排版）
LYRICS_EN = [
    "Dashing through the snow", "In a one-horse open sleigh!", "O'er the fields we go…", "Laughing all the way!",
    "Bells on bobtail ring", "Making spirits bright!", "What fun it is to ride and sing!", "A sleighing song tonight",
    "Jingle bells, jingle bells!", "Jingle all the way!", "Oh what fun it is to ride", "In a one-horse open sleigh!",
    "Jingle bells, jingle bells!", "Jingle all the way!", "Oh what fun it is to ride…", "In a one-horse open sleigh!",
    "In a one-horse open sleigh—",
]
EN = {
    "name": "Jingle Bells",
    "tracks": {"底鼓": "Kick", "军鼓": "Snare", "雪橇铃": "Bells", "贝斯": "Bass", "八音盒": "Melody", "铺底": "Pad",
               "和弦": "Chords", "重击": "Impact"},
    "sections": {"前奏": "Intro", "主歌": "Verse", "主歌后半": "Verse B", "副歌": "Chorus", "副歌后半": "Chorus B", "收尾": "Outro"},
    "files": {"分轨": "stems", "素材": "assets", "整首.wav": "mix.wav", "谱.mid": "score.mid", "歌词.json": "lyrics.json"},
}
# 四套颜色：雪夜的蓝、圣诞的红、松树的绿、灯的金
PALETTES = [
    {"bg": "#050d1c", "a": "#6fd0ff", "b": "#b9a4ff", "c": "#ffe08a", "hi": "#f3fbff"},
    {"bg": "#1a0407", "a": "#ff4b5c", "b": "#39d98a", "c": "#ffd166", "hi": "#fff5ee"},
    {"bg": "#03140b", "a": "#35e08c", "b": "#ff5a6a", "c": "#ffe9a3", "hi": "#f7fff4"},
    {"bg": "#170c02", "a": "#ffc04d", "b": "#ff6b6b", "c": "#fff2c2", "hi": "#fffaf0"},
]
POST = {"bloom": 0.7, "chroma": 0.3, "vignette": 0.35, "grain": 0}       # 漫画块那套后期，照 web/schema.js 的 LOOKS


def score():
    notes = {k: [] for k in TRACKS}      # [秒, 音高, 长, 力度]

    def add(k, bar, beat, p, beats, v):
        notes[k].append([round((bar * 4 + beat) * BEAT, 4), int(p), round(beats * BEAT, 4), int(v)])

    def tune(k, bar, line, v, third=False):
        beat = 0
        for name, ln in line:
            p = P[name]
            add(k, bar, beat, p, ln * 0.92, v + (10 if beat == 0 else 0))
            if third:
                add(k, bar, beat, THIRD[p], ln * 0.92, v - 34)
            beat += ln

    def roll(bar):                       # 一小节最后一拍，军鼓滚四下，越来越响
        for k in range(4):
            add("军鼓", bar, 3 + k / 4, 38, 0.2, 66 + 14 * k)

    for bar in range(BARS):
        tones, root, fifth = CH[CHORDS[bar]]
        if bar < VERSE:                                          # 前奏：八音盒自己把副歌头四小节轻轻弹一遍
            tune("八音盒", bar, MELODY_CHORUS[bar], 76)
            for p in tones:
                add("铺底", bar, 0, p, 4, 58)
            if bar >= 2:
                for b in range(4):
                    add("雪橇铃", bar, b, 83, 0.2, 52 + 8 * (bar - 2) * 2 + 4 * b)
            if bar == 3:
                roll(bar)
        elif bar < CHORUS:                                       # 主歌：一拍三拍底鼓和贝斯，二拍四拍军鼓和和弦
            tune("八音盒", bar, MELODY_VERSE[bar - VERSE], 92)
            for b in (0, 2):
                add("底鼓", bar, b, 36, 0.25, 112 if b == 0 else 100)
                add("贝斯", bar, b, root if b == 0 else fifth, 0.9, 104 if b == 0 else 92)
            if bar == CHORUS - 1:
                add("底鼓", bar, 3.5, 36, 0.25, 96)
                roll(bar)
            for b in (1, 3):
                if not (bar == CHORUS - 1 and b == 3):
                    add("军鼓", bar, b, 38, 0.2, 94)
                for p in tones:
                    add("和弦", bar, b, p + 12, 0.3, 86)
            for k in range(8):
                add("雪橇铃", bar, k / 2, 83, 0.2, 92 if k % 2 == 0 else 64)
            for p in tones:
                add("铺底", bar, 0, p, 4, 70)
        elif bar < TAG:                                          # 副歌：四拍都有底鼓，贝斯八分，和弦在反拍；后半八音盒加一个高三度的声部
            late = bar >= CHORUS + 8
            tune("八音盒", bar, MELODY_CHORUS[bar - CHORUS], 104, third=late)
            for b in range(4):
                add("底鼓", bar, b, 36, 0.25, 118 if b == 0 else 104)
            fill = bar in (CHORUS + 7, TAG - 1)
            for b in (1, 3):
                if not (fill and b == 3):
                    add("军鼓", bar, b, 38, 0.2, 110)
            if fill:
                roll(bar)
            for k, p in enumerate([root, root, fifth, fifth, root, root, fifth, root + 12]):
                add("贝斯", bar, k / 2, p, 0.42, 108 if k % 2 == 0 else 88)
            step = 4 if late else 2
            for k in range(4 * step):
                add("雪橇铃", bar, k / step, 83, 0.15, [104, 60, 80, 60][k % 4] if late else (104 if k % 2 == 0 else 76))
            for b in (0.5, 1.5, 2.5, 3.5):
                for p in tones:
                    add("和弦", bar, b, p + 12, 0.3, 96)
            for p in tones:
                add("铺底", bar, 0, p, 4, 82)
        else:                                                    # 尾：最后一句再来一遍，三下收住
            if bar == TAG:
                tune("八音盒", bar, MELODY_CHORUS[14], 104, third=True)
            elif bar == TAG + 1:
                tune("八音盒", bar, [("C5", 4)], 104, third=True)
            if bar < TAG + 2:
                for b in range(4):
                    add("底鼓", bar, b, 36, 0.25, 118 if b == 0 else 104)
                for b in (1, 3):
                    if not (bar == TAG + 1 and b == 3):
                        add("军鼓", bar, b, 38, 0.2, 110)
                if bar == TAG + 1:
                    roll(bar)
                for k, p in enumerate([root, root, fifth, fifth, root, root, fifth, root + 12]):
                    add("贝斯", bar, k / 2, p, 0.42, 108 if k % 2 == 0 else 88)
                for k in range(16):
                    add("雪橇铃", bar, k / 4, 83, 0.15, [104, 60, 80, 60][k % 4])
                for b in (0.5, 1.5, 2.5, 3.5):
                    for p in tones:
                        add("和弦", bar, b, p + 12, 0.3, 96)
                for p in tones:
                    add("铺底", bar, 0, p, 4, 82)
            elif bar == TAG + 2:                                  # C、G7、C 三下
                for b, name in ((0, "C"), (1, "G7"), (2, "C")):
                    tn, rt, _ = CH[name]
                    add("底鼓", bar, b, 36, 0.25, 120)
                    add("军鼓", bar, b, 38, 0.2, 112)
                    add("贝斯", bar, b, rt, 0.8 if b < 2 else 5.5, 110)
                    for p in tn:
                        add("和弦", bar, b, p + 12, 0.3, 104)
                add("八音盒", bar, 0, P["E5"], 0.9, 104)
                add("八音盒", bar, 1, P["D5"], 0.9, 104)
                add("八音盒", bar, 2, P["C6"], 6, 112)
                add("八音盒", bar, 2, P["E5"], 6, 84)
                for p in CH["C"][0]:
                    add("铺底", bar, 2, p, 5.5, 80)
                for k in range(12):                               # 铃越摇越轻
                    add("雪橇铃", bar, 2 + k / 4, 83, 0.15, 96 - 6 * k)
    for bar, v in ((VERSE, 108), (CHORUS, 124), (CHORUS + 8, 110)):      # 重击：进主歌、进副歌、副歌过半
        add("重击", bar, 0, 49, 3, v)
    add("重击", TAG + 2, 2, 49, 3, 122)                                  # 最后一下
    for k in notes:
        notes[k].sort(key=lambda n: (n[0], n[1]))
    return notes


def sleigh(rng, v):
    """雪橇铃：几颗小铃一起晃。几个不成倍数的高音各带一点随机的偏差，加一点沙沙声；两颗铃前后差十来毫秒，听着是「沙铃」一下。"""
    m = int(0.16 * SR)
    t = np.arange(m) / SR
    x = np.zeros(m)
    for f in (2350, 3120, 3960, 4870, 6240, 7480):
        f *= 1 + 0.015 * rng.standard_normal()
        x += rng.uniform(0.5, 1.0) * np.sin(2 * np.pi * f * t + rng.uniform(0, 6.28)) * np.exp(-t / (0.035 + 0.03 * rng.random()))
    hiss = np.diff(rng.standard_normal(m), prepend=0.0)
    x = x / 6 + 0.22 * hiss * np.exp(-t / 0.02)
    k = int(0.012 * SR)
    y = x.copy()
    y[k:] += 0.6 * x[:-k]
    return v * 0.5 * y * np.clip(t / 0.001, 0, 1)


def place(buf, t, sig):
    i = int(round(t * SR))
    j = min(len(buf), i + len(sig))
    if j > i:
        buf[i:j] += sig[: j - i]


def render(notes):
    rng = np.random.default_rng(SEED)
    gain = {"底鼓": 0.6, "军鼓": 0.4, "雪橇铃": 0.42, "贝斯": 0.46, "八音盒": 0.9, "铺底": 0.5, "和弦": 0.5, "重击": 0.4}      # 八音盒是主角，鼓和贝斯托着
    voice = {"底鼓": lambda p, ln, v: base.kick(v), "军鼓": lambda p, ln, v: base.snare(rng, v), "雪橇铃": lambda p, ln, v: sleigh(rng, v),
             "贝斯": base.bass, "八音盒": lambda p, ln, v: base.musicbox(p, v), "铺底": base.pad,
             "和弦": lambda p, ln, v: base.stab(p, v), "重击": lambda p, ln, v: base.boom(rng, v)}
    out = {}
    for k in TRACKS:
        buf = np.zeros(N)
        for t, p, ln, v in notes[k]:
            place(buf, t, voice[k](p, ln, v / 127))
        out[k] = buf * gain[k]
    mix = sum(out.values())
    scale = 0.89 / max(np.abs(mix).max(), 1e-9)
    tail = np.clip((LENGTH - np.arange(N) / SR) / 0.4, 0, 1)             # 末尾 0.4 秒淡出
    return {k: v * scale * tail for k, v in out.items()}, mix * scale * tail


def write_wav(path, x):
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(np.round(np.clip(x, -1, 1) * 32767).astype("<i2").tobytes())


def write_mid(path, notes, title=NAME, tn=lambda k: k):
    """format 1，一条乐器一条轨，鼓在第 10 通道。title：歌名；tn：轨名（英文那份换英文）"""
    tpq = 480
    tick = lambda sec: int(round(sec / BEAT * tpq))

    def chunk(events):
        data, last = b"", 0
        for t, ev in sorted(events, key=lambda e: (e[0], e[1][0] & 0xF0 == 0x90, e[1])):
            data += base.vlq(t - last) + ev
            last = t
        return b"MTrk" + struct.pack(">I", len(data) + 4) + data + base.vlq(0) + b"\xff\x2f\x00"

    def named(name):
        b = name.encode("utf-8")
        return b"\xff\x03" + base.vlq(len(b)) + b

    tracks = [chunk([(0, named(title)),(0, b"\xff\x51\x03" + int(round(BEAT * 1e6)).to_bytes(3, "big")), (0, b"\xff\x58\x04\x04\x02\x18\x08")])]
    ch = 0
    for k in TRACKS:
        c = 9 if k in DRUM_PITCH else ch
        if k not in DRUM_PITCH:
            ch += 1 + (ch + 1 == 9)
        ev = [(0, named(tn(k)))]
        for t, p, ln, v in notes[k]:
            ev.append((tick(t), bytes([0x90 | c, p, v])))
            ev.append((tick(t + ln), bytes([0x80 | c, p, 0])))
        tracks.append(chunk(ev))
    with open(path, "wb") as f:
        f.write(b"MThd" + struct.pack(">IHHH", 6, 1, len(tracks), tpq) + b"".join(tracks))


def at(bar, beat=0.0):
    return round((bar * 4 + beat) * BEAT, 3)


# 画面：照「全部照建议加上」搭出来的那一套，再挑了极光的天、排好六段的颜色、镜头和转场
SECTIONS = [
    {"t": 0, "palette": 0, "name": "前奏", "shot": "push"},
    {"t": at(VERSE), "palette": 1, "name": "主歌", "shot": "left", "wipe": "slash"},
    {"t": at(VERSE + 8), "palette": 2, "name": "主歌后半", "shot": "right", "wipe": "slashL"},
    {"t": at(CHORUS), "palette": 1, "name": "副歌", "shot": "close", "wipe": "burst"},
    {"t": at(CHORUS + 8), "palette": 3, "name": "副歌后半", "shot": "near", "wipe": "rise"},
    {"t": at(TAG + 2, 2), "palette": 0, "name": "收尾", "shot": "pull", "wipe": "drop"},
]
ELEMENTS = [                                                # 先画的在下面；歌词、歌名卡放最后，盖在最上面
    {"type": "sky", "style": "aurora", "track": "铺底"},
    {"type": "glints", "track": "雪橇铃"},
    {"type": "floor", "pulse": ["贝斯"], "kick": "底鼓"},
    {"type": "beams", "color": "b", "x0": 0.33, "x1": 0.67, "track": "和弦"},
    {"type": "stars", "track": "八音盒"},
    {"type": "ring", "kick": "底鼓"},
    {"type": "sparks", "color": "c", "flash": 0.08, "track": "军鼓"},
    {"type": "impact", "track": "重击"},
    {"type": "lyrics", "voice": ["八音盒"], "snap": "八音盒"},
    {"type": "title", "by": "J. L. Pierpont · 1857", "kick": "底鼓"},
]


def names(lang):
    """(歌名, 轨名, 文件名)：中文那份原样，英文那份照 EN 换"""
    if lang != "en":
        return NAME, (lambda k: k), (lambda f: f)
    return EN["name"], EN["tracks"].__getitem__, EN["files"].__getitem__


def project(fonts, lang="zh"):
    title, tn, fn = names(lang)

    def rename(v):                                          # 效果里跟的轨名（字或一串字）换成这份的轨名
        return [rename(x) for x in v] if isinstance(v, list) else tn(v) if isinstance(v, str) and v in ROLES else v
    elements = [{k: rename(v) for k, v in e.items()} for e in ELEMENTS]
    fams = [f["family"] for f in fonts]
    if fams:                                                # 歌词是简体中文：两行都用带简中全字库的那种（排在后面的圆体）；英文那份照用
        for e in elements:
            if e["type"] in ("lyrics", "title"):
                e["font"] = e["subFont"] = fams[-1]
    sections = SECTIONS if lang != "en" else [dict(s, name=EN["sections"][s["name"]]) for s in SECTIONS]
    return {
        "title": title,
        "width": 1920, "height": 1080, "fps": 30,
        "look": "pop",
        "audio": fn("整首.wav"),
        "lyrics": fn("歌词.json"),
        "fonts": fonts,
        "palettes": PALETTES,
        "sections": sections,
        "post": dict(POST),
        "pump": {"track": tn("底鼓"), "amount": 0.09},
        "camera": {"kick": tn("底鼓"), "roll": tn("军鼓")},
        "tracks": [{"name": tn(k), "file": f"{fn('分轨')}/{tn(k)}.wav", "role": ROLES[k], "notes": {"file": fn("谱.mid"), "track": tn(k)}}
                   for k in TRACKS],
        "elements": elements,
    }


def build(out, fonts=(), lang="zh"):
    """把示例出到 out 夹，回项目文件的路径。fonts：[(字体名, 字体文件)]，拷进 素材\\ 给歌词、歌名卡用。
    lang="en"：英文那份（轨名、段名、文件名英文，英文词当主句）。"""
    title, tn, fn = names(lang)
    os.makedirs(os.path.join(out, fn("分轨")), exist_ok=True)
    notes = score()
    stems, mix = render(notes)
    for k in TRACKS:
        write_wav(os.path.join(out, fn("分轨"), tn(k) + ".wav"), stems[k])
    write_wav(os.path.join(out, fn("整首.wav")), mix)
    write_mid(os.path.join(out, fn("谱.mid")), notes, title, tn)
    if lang == "en":
        lines = [{"t": at(bar, beat), "text": line} for (bar, beat, _, _), line in zip(LYRICS, LYRICS_EN, strict=True)]
    else:
        lines = [{"t": at(bar, beat), "text": zh, "sub": en} for bar, beat, zh, en in LYRICS]
    base.dump(os.path.join(out, fn("歌词.json")), lines)
    got = []
    for family, src in fonts:
        os.makedirs(os.path.join(out, fn("素材")), exist_ok=True)
        shutil.copyfile(src, os.path.join(out, fn("素材"), os.path.basename(src)))
        got.append({"family": family, "file": fn("素材") + "/" + os.path.basename(src)})
    path = os.path.join(out, title + ".json")
    base.dump(path, project(got, lang))
    return path


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    lang = "en" if "--en" in sys.argv else "zh"
    args = [a for a in sys.argv[1:] if a != "--en"]
    where = os.path.abspath(args[0]) if args else os.path.join(HERE, "出", names(lang)[0])
    print("示例歌出好了：", build(where, lang=lang))
    for k, v in score().items():
        print(f"  {k}：{len(v)} 个音")
