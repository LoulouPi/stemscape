# SPDX-License-Identifier: GPL-3.0-or-later
"""造一首不带任何人素材的示例小歌，给自查和公开用。

    python 示例/造示例.py

numpy 合成 32 秒（120 BPM、16 小节，开头、主歌、副歌、收尾各 4 小节），出到 示例/出/：
分轨/ 下八条 wav（44.1k 16 位单声道）、整首.wav、谱.json、谱.mid（同样的音）、歌词.json、图.png、示例.json，
还有 示例_漫画块.json：同一首、同一套效果（撕画面除外），画风是漫画块，每段排了镜头和转场。
种子固定，两次跑出来逐字节一样。
"""
import json
import os
import struct
import sys
import wave
import zlib

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "出")
SR = 44100
BPM = 120
BEAT = 60 / BPM
BAR = 4 * BEAT
BARS = 16
LENGTH = BARS * BAR                      # 32 秒
N = int(round(LENGTH * SR))
SEED = 20261207
SECTIONS = [("开头", 0), ("主歌", 4), ("副歌", 8), ("收尾", 12)]   # 每段从第几小节起
MARKS = (2, 6, 10, 14)                   # 各段中间那一小节：头一拍底鼓、军鼓、和弦一齐下（自查在这几刻取帧，稀的效果也得有东西）
CHORDS = [[60, 64, 67], [57, 60, 64], [53, 57, 60], [55, 59, 62]]   # C Am F G，一小节一个
ROOTS = [36, 45, 41, 43]
DRUM_PITCH = {"底鼓": 36, "军鼓": 38, "踩镲": 42, "重击": 49}
TRACKS = ["底鼓", "军鼓", "踩镲", "贝斯", "旋律", "铺底", "和弦", "重击"]


def section_of(bar):
    return max(i for i, (_, b) in enumerate(SECTIONS) if bar >= b)


def hz(p):
    return 440.0 * 2 ** ((p - 69) / 12)


# ---------------------------------------------------------------- 谱：先排音，再照音合成声音

def score(rng):
    notes = {k: [] for k in TRACKS}      # [秒, 音高, 长, 力度]

    def add(k, t, p, ln, v):
        notes[k].append([round(t, 4), int(p), round(ln, 4), int(v)])

    for bar in range(BARS):
        s = section_of(bar)
        t0 = bar * BAR
        chord = CHORDS[bar % 4]
        # 底鼓：开头、收尾一拍三拍，主歌四下，副歌四下加反拍前的一下
        kicks = [0, 2] if s in (0, 3) else [0, 1, 2, 3]
        if s == 2:
            kicks = [0, 1, 2, 2.75, 3]
        if bar == BARS - 1:
            kicks = [0]
        for b in kicks:
            add("底鼓", t0 + b * BEAT, 36, 0.12, 118 if b == 0 else 104)
        # 军鼓：主歌、副歌二四拍；开头最后一拍滚四下；收尾前两小节
        if s in (1, 2) or (s == 3 and bar < 14):
            for b in (1, 3):
                add("军鼓", t0 + b * BEAT, 38, 0.1, 112)
        if bar in MARKS:
            add("军鼓", t0, 38, 0.1, 120)
        if bar == 3:
            for k in range(4):
                add("军鼓", t0 + 3 * BEAT + k * BEAT / 4, 38, 0.08, 70 + 12 * k)
        # 踩镲：开头四分、主歌八分、副歌十六分、收尾八分（最后一小节不打）
        step = {0: 1, 1: 0.5, 2: 0.25, 3: 0.5}[s]
        if bar < BARS - 1:
            for k in range(int(4 / step)):
                b = k * step
                add("踩镲", t0 + b * BEAT, 42, 0.05, 96 if b == int(b) else 72)
        # 贝斯：开头、收尾一小节一个长音，主歌、副歌八分
        root = ROOTS[bar % 4]
        if s in (0, 3):
            add("贝斯", t0, root, BAR * 0.95, 100)
        else:
            for k in range(8):
                add("贝斯", t0 + k * BEAT / 2, root + (12 if (s == 2 and k % 4 == 3) else 0), BEAT / 2 * 0.8, 108 if k % 2 == 0 else 88)
        # 铺底：每小节一个和弦，按满一小节
        for p in chord:
            add("铺底", t0, p, BAR, 80)
        # 和弦：主歌、副歌和收尾前两小节，反拍一下
        stabs = (0.5, 1.5, 2.5, 3.5) if s in (1, 2) or (s == 3 and bar < 14) else ()
        for b in ((0,) if bar in MARKS else ()) + stabs:
            for p in chord:
                add("和弦", t0 + b * BEAT, p + 12, 0.14, 110 if b == 0 else 96)
        # 重击：每段开头，主歌、副歌中间各加一下
        if bar in (0, 4, 8, 12) or bar in (6, 10):
            add("重击", t0, 49, 1.5, 124)

    # 旋律（八音盒）：照和弦音走，开头二分、主歌四分、副歌八分、收尾二分
    scale = [72, 74, 76, 77, 79, 81, 83, 84]
    cur = 76
    for bar in range(BARS):
        s = section_of(bar)
        t0 = bar * BAR
        tones = sorted({p + 12 * k for p in CHORDS[bar % 4] for k in (0, 1)} & set(range(72, 85)))
        step = {0: 2, 1: 1, 2: 0.5, 3: 2}[s]
        for k in range(int(4 / step)):
            b = k * step
            if s == 2 and k % 4 == 3:
                continue                                    # 副歌每拍留个空
            pool = tones if b == int(b) else scale
            near = sorted(pool, key=lambda p: (abs(p - cur), p))[:3]
            cur = int(near[int(rng.integers(0, len(near)))])
            add("旋律", t0 + b * BEAT, cur, step * BEAT * 0.9, 100 if b == 0 else 84)
    for k in notes:
        notes[k].sort(key=lambda n: (n[0], n[1]))
    return notes


# ---------------------------------------------------------------- 合成

def env_ad(n, attack, decay):
    t = np.arange(n) / SR
    a = np.clip(t / max(attack, 1e-4), 0, 1)
    return a * np.exp(-t / decay)


def place(buf, t, sig):
    i = int(round(t * SR))
    j = min(N, i + len(sig))
    if j > i:
        buf[i:j] += sig[: j - i]


def kick(v):
    m = int(0.45 * SR)
    t = np.arange(m) / SR
    f = 48 + 110 * np.exp(-t / 0.035)
    ph = 2 * np.pi * np.cumsum(f) / SR
    return v * np.sin(ph) * env_ad(m, 0.002, 0.16)


def box(x, n):
    """n 点滑动平均：简单的低通（第一个零点在 SR/n）。"""
    return np.convolve(x, np.ones(n) / n, mode="same")


def snare(rng, v):
    m = int(0.25 * SR)
    t = np.arange(m) / SR
    noise = rng.standard_normal(m)
    noise = 2.5 * (box(noise, 5) - box(noise, 60))                    # 留 700 Hz–8 kHz 那段，不刺耳
    body = 0.5 * np.sin(2 * np.pi * 190 * t) * np.exp(-t / 0.05)
    return v * (0.55 * noise * np.exp(-t / 0.07) + body) * np.clip(t / 0.001, 0, 1)


def hat(rng, v):
    m = int(0.09 * SR)
    noise = rng.standard_normal(m)
    hp = np.diff(noise, prepend=0.0)                                   # 高通
    hp = np.convolve(hp, [0.25, 0.5, 0.25], mode="same")             # 磨掉最刺的那一点
    return v * 0.35 * hp * env_ad(m, 0.0005, 0.018)


def bass(p, ln, v):
    m = int((ln + 0.08) * SR)
    t = np.arange(m) / SR
    f = hz(p)
    x = np.sin(2 * np.pi * f * t) + 0.25 * np.sin(4 * np.pi * f * t)
    e = np.clip(t / 0.006, 0, 1) * np.clip((ln + 0.08 - t) / 0.08, 0, 1)
    return v * 0.55 * x * e


def musicbox(p, v):
    m = int(1.6 * SR)
    t = np.arange(m) / SR
    f = hz(p)
    x = (np.sin(2 * np.pi * f * t) * np.exp(-t / 0.55)
         + 0.22 * np.sin(2 * np.pi * 2 * f * t) * np.exp(-t / 0.25)
         + 0.08 * np.sin(2 * np.pi * 3.98 * f * t) * np.exp(-t / 0.09))
    return v * 0.32 * x * np.clip(t / 0.002, 0, 1)


def pad(p, ln, v):
    m = int((ln + 0.6) * SR)
    t = np.arange(m) / SR
    f = hz(p)
    x = sum(np.sin(2 * np.pi * f * d * t + ph) for d, ph in ((1.0, 0), (1.004, 1.3), (0.996, 2.1)))
    x += 0.18 * sum(np.sin(4 * np.pi * f * d * t) for d in (1.0, 1.003))
    attack = np.clip(t / 0.9, 0, 1) ** 2                                # 慢起
    release = np.clip((ln + 0.6 - t) / 0.6, 0, 1)
    return v * 0.07 * x * attack * release


def stab(p, v):
    m = int(0.3 * SR)
    t = np.arange(m) / SR
    f = hz(p)
    tri = 2 / np.pi * np.arcsin(np.sin(2 * np.pi * f * t))
    return v * 0.16 * tri * env_ad(m, 0.003, 0.07)


def boom(rng, v):
    m = int(1.8 * SR)
    t = np.arange(m) / SR
    f = 38 + 70 * np.exp(-t / 0.12)
    low = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / 0.5)
    noise = 3 * box(rng.standard_normal(m), 40)                        # 闷一点的风声
    return v * (0.9 * low + 0.5 * noise * np.exp(-t / 0.35)) * np.clip(t / 0.002, 0, 1)


def render(notes, rng):
    gain = {"底鼓": 0.9, "军鼓": 0.5, "踩镲": 0.35, "贝斯": 0.5, "旋律": 0.45, "铺底": 0.5, "和弦": 0.35, "重击": 0.55}
    out = {}
    for k in TRACKS:
        buf = np.zeros(N)
        for t, p, ln, v in notes[k]:
            vv = v / 127
            if k == "底鼓":
                sig = kick(vv)
            elif k == "军鼓":
                sig = snare(rng, vv)
            elif k == "踩镲":
                sig = hat(rng, vv)
            elif k == "贝斯":
                sig = bass(p, ln, vv)
            elif k == "旋律":
                sig = musicbox(p, vv)
            elif k == "铺底":
                sig = pad(p, ln, vv)
            elif k == "和弦":
                sig = stab(p, vv)
            else:
                sig = boom(rng, vv)
            place(buf, t, sig)
        out[k] = buf * gain[k]
    mix = sum(out[k] for k in TRACKS)
    scale = 0.89 / max(np.abs(mix).max(), 1e-9)
    tail = np.clip((LENGTH - np.arange(N) / SR) / 0.05, 0, 1)        # 末尾 50 毫秒淡出，别咔一下
    return {k: v * scale * tail for k, v in out.items()}, mix * scale * tail


def write_wav(path, x):
    pcm = np.round(np.clip(x, -1, 1) * 32767).astype("<i2").tobytes()
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm)


# ---------------------------------------------------------------- MIDI（format 1，一条乐器一条轨，鼓在第 10 通道）

def vlq(n):
    out = [n & 0x7F]
    n >>= 7
    while n:
        out.append(0x80 | (n & 0x7F))
        n >>= 7
    return bytes(reversed(out))


def write_mid(path, notes):
    tpq = 480
    tick = lambda sec: int(round(sec / BEAT * tpq))

    def chunk(events):
        data, last = b"", 0
        for t, ev in sorted(events, key=lambda e: (e[0], e[1][0] & 0xF0 == 0x90, e[1])):
            data += vlq(t - last) + ev
            last = t
        data += vlq(0) + b"\xff\x2f\x00"
        return b"MTrk" + struct.pack(">I", len(data)) + data

    tempo = int(round(BEAT * 1e6))
    tracks = [chunk([(0, b"\xff\x03" + vlq(len("示例".encode())) + "示例".encode()),
                     (0, b"\xff\x51\x03" + tempo.to_bytes(3, "big")),
                     (0, b"\xff\x58\x04\x04\x02\x18\x08")])]
    ch = 0
    for k in TRACKS:
        c = 9 if k in DRUM_PITCH else ch
        if k not in DRUM_PITCH:
            ch += 1 + (ch + 1 == 9)
        name = k.encode()
        ev = [(0, b"\xff\x03" + vlq(len(name)) + name)]
        for t, p, ln, v in notes[k]:
            ev.append((tick(t), bytes([0x90 | c, p, v])))
            ev.append((tick(t + ln), bytes([0x80 | c, p, 0])))
        tracks.append(chunk(ev))
    with open(path, "wb") as f:
        f.write(b"MThd" + struct.pack(">IHHH", 6, 1, len(tracks), tpq) + b"".join(tracks))


# ---------------------------------------------------------------- 图（透明底，给「图片块」用）

def write_png(path, rgba):
    h, w, _ = rgba.shape
    raw = b"".join(b"\x00" + rgba[y].tobytes() for y in range(h))

    def part(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
    png = b"\x89PNG\r\n\x1a\n" + part(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0))
    png += part(b"IDAT", zlib.compress(raw, 9)) + part(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(png)


def picture():
    """一个站着的小音箱：圆角的身子，两个喇叭，顶上一根天线。"""
    w, h = 400, 640
    y, x = np.mgrid[0:h, 0:w].astype(np.float64) + 0.5
    img = np.zeros((h, w, 4))

    def over(mask, color):
        a = np.clip(mask, 0, 1)[..., None]
        img[..., :3] = img[..., :3] * (1 - a) + np.array(color)[None, None, :] * a
        img[..., 3:] = img[..., 3:] * (1 - a) + a

    def rrect(x0, y0, x1, y1, r):
        dx = np.maximum(np.maximum(x0 + r - x, x - (x1 - r)), 0)
        dy = np.maximum(np.maximum(y0 + r - y, y - (y1 - r)), 0)
        return np.clip(r - np.hypot(dx, dy) + 0.5, 0, 1) * (x > x0 - 1) * (x < x1 + 1) * (y > y0 - 1) * (y < y1 + 1)

    def disc(cx, cy, r):
        return np.clip(r - np.hypot(x - cx, y - cy) + 0.5, 0, 1)

    over(rrect(193, 40, 207, 150, 7), (60, 52, 90))
    over(disc(200, 40, 22), (255, 120, 170))
    over(rrect(40, 130, 360, 620, 48), (60, 52, 90))
    over(rrect(56, 146, 344, 604, 36), (245, 236, 255))
    for cy, r in ((290, 100), (500, 70)):
        over(disc(200, cy, r), (60, 52, 90))
        over(disc(200, cy, r * 0.72), (120, 200, 255))
        over(disc(200, cy, r * 0.3), (60, 52, 90))
    return np.round(np.clip(img * [1, 1, 1, 255], 0, 255)).astype(np.uint8)


# ---------------------------------------------------------------- 项目

LYRICS = [
    ("你听见了吗", "Can you hear it"), ("一下一下的心跳", "One beat after another"),
    ("星星落在地上", "Stars falling to the ground"), ("光从地面升起来", "Light rising from the floor"),
    ("跟着鼓点一起跳", "Jump along with the drums"), ("把声音画出来", "Draw the sound out"),
    ("每一条轨都在发光", "Every track is shining"), ("再来一遍", "One more time"),
]
PALETTES = [
    {"bg": "#0a0412", "a": "#ff3d7f", "b": "#5ad7ff", "c": "#ffd166", "hi": "#fff4fa"},
    {"bg": "#030c16", "a": "#36d6ff", "b": "#8f7bff", "c": "#ff6fae", "hi": "#f2fbff"},
    {"bg": "#120802", "a": "#ffb627", "b": "#ff5a6a", "c": "#fff0a8", "hi": "#fffaf0"},
    {"bg": "#0a0418", "a": "#b46bff", "b": "#ff4fd8", "c": "#6fe9ff", "hi": "#fbf2ff"},
]
ROLES = {"底鼓": "kick", "军鼓": "snare", "踩镲": "hat", "贝斯": "bass", "旋律": "lead", "铺底": "pad", "和弦": "keys", "重击": "hit"}


def project():
    return {
        "title": "示例小歌",
        "width": 1920, "height": 1080, "fps": 30,
        "audio": "整首.wav",
        "lyrics": "歌词.json",
        "palettes": PALETTES,
        "sections": [{"t": b * BAR, "palette": i, "name": name} for i, (name, b) in enumerate(SECTIONS)],
        "post": {"bloom": 0.85, "chroma": 0.8, "vignette": 0.6, "grain": 0.02},
        "pump": {"track": "底鼓", "amount": 0.09},
        "camera": {"kick": "底鼓", "roll": "军鼓"},
        "tracks": [{"name": k, "file": f"分轨/{k}.wav", "role": ROLES[k], "notes": {"file": "谱.mid", "track": k}} for k in TRACKS],
        # 14 种效果都摆上，搭法照「跟着搭」的建议：先画的在下面
        "elements": [
            {"type": "sky", "track": "铺底"},
            {"type": "lightning", "track": "和弦"},
            {"type": "glints", "track": "踩镲"},
            {"type": "floor", "wave": "贝斯", "pulse": ["贝斯"], "kick": "底鼓"},
            {"type": "beams", "track": "和弦", "color": "b", "x0": 0.33, "x1": 0.67},
            {"type": "stars", "track": "旋律"},
            {"type": "ring", "kick": "底鼓"},
            {"type": "beep", "track": "旋律"},
            {"type": "sparks", "track": "军鼓", "color": "c", "flash": 0.08},
            {"type": "impact", "track": "重击"},
            {"type": "glitch", "track": "重击"},
            {"type": "panel", "x": 0.19, "y": 0.8, "w": 0.32, "h": 0.19, "kick": "底鼓", "label": "示例（占位）", "tracks": ["旋律"]},
            {"type": "image", "src": "图.png", "x": 0.85, "bottom": 1.03, "height": 0.62, "kick": "底鼓"},
            {"type": "lyrics", "voice": ["旋律"], "snap": "旋律"},
        ],
    }


# 漫画块那份：后期照 web/schema.js LOOKS 里 pop 那套；四段的镜头、后三段的转场各挑一种不一样的
POP_POST = {"bloom": 0.7, "chroma": 0.3, "vignette": 0.35, "grain": 0}
POP_SHOTS = ["push", "left", "close", "up"]
POP_WIPES = [None, "slash", "burst", "drop"]


def project_pop():
    p = project()
    p["title"] = "示例小歌（漫画块）"
    p["look"] = "pop"
    p["post"] = dict(POP_POST)
    # 不放撕画面：重击落在每段开头，撕画面从那一下起把整屏撕 0.4 秒，正好盖住转场（撕画面在另一份示例里照样查）
    p["elements"] = [e for e in p["elements"] if e["type"] != "glitch"]
    for s, shot, wipe in zip(p["sections"], POP_SHOTS, POP_WIPES):
        s["shot"] = shot
        if wipe:
            s["wipe"] = wipe
    return p


def dump(path, obj):
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(json.dumps(obj, ensure_ascii=False, indent=1) + "\n")


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    rng = np.random.default_rng(SEED)
    os.makedirs(os.path.join(OUT, "分轨"), exist_ok=True)
    notes = score(rng)
    stems, mix = render(notes, rng)
    for k in TRACKS:
        write_wav(os.path.join(OUT, "分轨", k + ".wav"), stems[k])
    write_wav(os.path.join(OUT, "整首.wav"), mix)
    dump(os.path.join(OUT, "谱.json"), {"曲名": "示例小歌", "长": LENGTH, "每小节几拍": 4,
                                         "小节": [round(b * BAR, 4) for b in range(BARS)],
                                         "乐器": [{"名": k, "鼓": k in DRUM_PITCH, "音": notes[k]} for k in TRACKS]})
    write_mid(os.path.join(OUT, "谱.mid"), notes)
    dump(os.path.join(OUT, "歌词.json"), [{"t": 8 + 2 * i, "text": a, "sub": b} for i, (a, b) in enumerate(LYRICS)])
    write_png(os.path.join(OUT, "图.png"), picture())
    dump(os.path.join(OUT, "示例.json"), project())
    dump(os.path.join(OUT, "示例_漫画块.json"), project_pop())
    print("示例出好了：", OUT)
    for k in TRACKS:
        print(f"  {k}：{len(notes[k])} 个音")


if __name__ == "__main__":
    main()
