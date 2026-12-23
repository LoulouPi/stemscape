# SPDX-License-Identifier: GPL-3.0-or-later
"""改了画法先自查：没想改的地方有没有变。

    python 自查.py 记                                   没有示例就先造、先分析；出一组组静帧，存成基准
    python 自查.py 比 [--只看 <组名的一部分>]            重出一遍跟基准比：全一样退出码 0，有变 1
    python 自查.py 量 <片子.mp4> --项目 <项目.json> [--鼓 底鼓] [--起 秒]
                                                       量大闪、鼓点那帧变了的面积、平时变了的面积、平均亮度
    python 自查.py 来路                                 改了 server.py 跑一回：本地服务只认自己的页面，别的网页发来的都得拦
    python 自查.py 示例                                 改了 示例\\铃儿响叮当.py 跑一回：首页的示例歌出两遍一样、声音不破、谱和项目对得上
    python 自查.py 英文                                 改了界面上的字跑一回：漏包 t() 的、英文表缺的多的、占位写错的、t 被局部变量遮住的

基准（每张静帧像素的 sha256）在 本机/自查基准.json，图在 本机/自查基准/<组名>/；
打击感 0 的组逐字节比，开了抗锯齿的组（打击感 1、漫画块示例）每个像素差 ≤1 算一样（AA_TOL）。
比出来变了的，旧、新、哪里变了并排存到 本机/自查_不一样/<这回的时刻>/<组名>/，旧的不清。
要 numpy、Pillow；出静帧走 server.py --shots（无头 Edge/Chrome）。
"""
import argparse
import ast
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from html.parser import HTMLParser

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
LOCAL = os.path.join(HERE, "本机")
DEMO_DIR = os.path.join(HERE, "示例", "出")
DEMO = os.path.join(DEMO_DIR, "示例.json")
DEMO_POP = os.path.join(DEMO_DIR, "示例_漫画块.json")
BASE_JSON = os.path.join(LOCAL, "自查基准.json")
BASE_DIR = os.path.join(LOCAL, "自查基准")
DIFF_DIR = os.path.join(LOCAL, "自查_不一样")
PATH_KEYS = {"file", "src", "audio", "lyrics", "blinkSrc"}

# 示例小歌四段（开头、主歌、副歌、收尾）各自中间那下底鼓之后 0.05 秒；主歌那张正赶上一下重击，副歌那张正砸下一句歌词
TIMES = [4.05, 12.05, 20.05, 28.05]
# 漫画块那组再多取三张：换段那一刻，转场的边正走到画面中间（主歌斜切、副歌爆开、收尾落下）
WIPE_TIMES = [8.0, 16.0, 24.0]
# 开了抗锯齿的组（有一样效果打击感大于 0 就开：打击感 1 的组、漫画块那组），同一份程序两回出图会差末位一级，
# 跟基准每个像素差在这么多以内算一样。打击感 0 的组不开抗锯齿，照旧逐字节比
AA_TOL = 1
# 每种效果除了默认以外的样子。schema.js 里加了新样子，要来这里补一行（「记」「比」会提醒漏了哪个）。
STYLES = [("sky", "aurora"), ("sky", "sunset"), ("sky", "light"), ("floor", "ridge"), ("ring", "spectrum"), ("ring", "halo"),
          ("stars", "petal"), ("beams", "fan"), ("sparks", "stardust")]
# 一首里两种画风那组：漫画块示例主歌起换成霓虹灯（斜切换过去，8.0 秒那张缝两边各是一种），副歌接着霓虹（爆开是霓虹换霓虹），
# 收尾换回漫画块、把落下拿掉（段头那一帧直接换；24.0 秒那张上一句歌词还是霓虹灯的）。{第几段: {键: 值，None 是拿掉}}
# 每段换样子那组（sections[i].style）：主歌斜切只换样子（天空换极光，8.0 秒那张缝外色雾、缝里极光）；副歌爆开连画风一起换（霓虹灯，
# 地面换山脊）；收尾拿掉落下、段头那一帧直接换（圈换光环，天空写回 own 回到色雾）。四段四种阵容
SECTION_EDITS = {"两种画风_换过去换回来": {1: {"look": "neon"}, 3: {"look": "pop", "wipe": None}},
                 "每段样子_换来换去": {1: {"style": {"sky": "aurora"}}, 2: {"look": "neon", "style": {"floor": "ridge"}},
                                      3: {"style": {"ring": "halo", "sky": "own"}, "wipe": None}}}


def say(*a):
    print(*a, flush=True)


def groups():
    """[(组名, (type, style) 或 None, hit, 项目, 时刻, 容差)]：全部照默认样子，再每种别的样子各换一样，都分 hit 0 / hit 1；
    再是漫画块示例（画风 pop、每段排了镜头和转场，效果都不写 hit），多取换段那三刻；然后是它中间换成霓虹灯再换回来、每段换样子
    （SECTION_EDITS）。"""
    one = lambda name, style, h: (name, style, h, DEMO, TIMES, AA_TOL if h else 0)
    out = [one(f"默认_hit{h}", None, h) for h in (0, 1)]
    for typ, st in STYLES:
        out += [one(f"{typ}.{st}_hit{h}", (typ, st), h) for h in (0, 1)]
    out.append(("漫画块_镜头转场", None, 0, DEMO_POP, TIMES + WIPE_TIMES, AA_TOL))
    out.append(("两种画风_换过去换回来", None, 0, DEMO_POP, TIMES + WIPE_TIMES, AA_TOL))
    out.append(("每段样子_换来换去", None, 0, DEMO_POP, TIMES + WIPE_TIMES, AA_TOL))
    return out


def missing_styles():
    """schema.js 里有、STYLES 里没列的样子。"""
    with open(os.path.join(HERE, "web", "schema.js"), encoding="utf-8") as f:
        src = f.read()
    found = []
    for m in re.finditer(r"^  (\w+): \{(.*?)^  \},", src, re.M | re.S):
        s = re.search(r'sty\("(\w+)", \[(.*?)\]\),', m.group(2), re.S)
        if s:
            found += [(m.group(1), o) for o in re.findall(r'\["(\w+)", (?:t\()?"', s.group(2)) if o != s.group(1)]
    return [x for x in found if x not in STYLES]


# ---------------------------------------------------------------- 示例、派生项目、出静帧

def ensure_demo():
    if not (os.path.isfile(DEMO) and os.path.isfile(DEMO_POP)):
        say("还没有示例（或少了漫画块那份），先造……")   # 种子固定，重造出来跟原来逐字节一样，分析结果照用
        subprocess.run([sys.executable, os.path.join(HERE, "示例", "造示例.py")], check=True)
    feats = os.path.splitext(DEMO)[0] + ".features.json"
    if not os.path.isfile(feats):
        say("分析示例……")
        sys.path.insert(0, HERE)
        import analyze
        analyze.analyze(DEMO, lambda *_: None)
    return feats


def absolute(obj, base):
    if isinstance(obj, dict):
        return {k: (os.path.normpath(os.path.join(base, v)) if k in PATH_KEYS and isinstance(v, str) and not os.path.isabs(v)
                    else absolute(v, base)) for k, v in obj.items()}
    if isinstance(obj, list):
        return [absolute(v, base) for v in obj]
    return obj


def make_project(tmp, name, style, hit, feats, src=DEMO):
    with open(src, encoding="utf-8") as f:
        p = absolute(json.load(f), DEMO_DIR)
    for e in p["elements"]:
        if style and e["type"] == style[0]:
            e["style"] = style[1]
        if hit:
            e["hit"] = hit
    for k, edit in SECTION_EDITS.get(name, {}).items():
        for key, v in edit.items():
            if v is None:
                p["sections"][k].pop(key, None)
            else:
                p["sections"][k][key] = v
    path = os.path.join(tmp, name + ".json")
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        json.dump(p, f, ensure_ascii=False, indent=1)
    shutil.copyfile(feats, os.path.join(tmp, name + ".features.json"))   # 同一首歌，共用示例那份，不重新分析
    return path


def shots(proj, out, times=TIMES):
    r = subprocess.run([sys.executable, os.path.join(HERE, "server.py"), proj, "--shots", ",".join(f"{t:.2f}" for t in times),
                        "--out", out, "--port", "0", "--timeout", "600"],
                       cwd=HERE, capture_output=True, text=True, encoding="utf-8", errors="replace")
    if r.returncode:
        say((r.stdout + r.stderr)[-1500:])
        raise SystemExit(f"出静帧没成功：{os.path.basename(proj)}")
    return {f"t{t:.2f}": os.path.join(out, f"t{t:.2f}.png") for t in times}


def pixels(path):
    from PIL import Image
    with Image.open(path) as im:
        return np.asarray(im.convert("RGB"))


def sha(arr):
    return hashlib.sha256(arr.tobytes()).hexdigest()


def render_all(tmp, only=None):
    """出每一组的静帧，回 {组名: {时刻: png 路径}}。"""
    feats = ensure_demo()
    todo = [g for g in groups() if not only or only in g[0]]
    if not todo:
        raise SystemExit(f"没有组名里带「{only}」的；组有：" + "、".join(g[0] for g in groups()))
    out = {}
    t0 = time.time()
    for k, (name, style, hit, src, times, _) in enumerate(todo, 1):
        proj = make_project(tmp, name, style, hit, feats, src)
        out[name] = shots(proj, os.path.join(tmp, "图", name), times)
        say(f"  [{k}/{len(todo)}] {name}")
    say(f"出了 {len(todo)} 组、{sum(len(v) for v in out.values())} 张，{time.time() - t0:.0f} 秒")
    return out


# 稀的效果在取帧那一刻有没有东西：跟的那条轨在 [T + 前, T + 后] 里有没有音（落星在音之前就开始落，往后多看一点）
WINDOWS = {"lightning": (-0.25, 0), "sparks": (-0.6, 0), "glints": (-0.28, 0), "impact": (-0.6, 0), "glitch": (-0.4, 0),
           "beep": (-0.3, 0), "stars": (-0.5, 1.2), "beams": (-0.3, 0)}


def coverage(feats_path):
    """[(效果, 跟的轨, 有东西的时刻)]：每样稀的效果在 TIMES 里哪几刻有东西；歌词看那刻前 4 秒内有没有新一句。"""
    with open(DEMO, encoding="utf-8") as f:
        proj = json.load(f)
    with open(feats_path, encoding="utf-8") as f:
        tracks = json.load(f)["tracks"]
    out = []
    for e in proj["elements"]:
        typ = e["type"]
        if typ == "lyrics":
            with open(os.path.join(DEMO_DIR, proj["lyrics"]), encoding="utf-8") as f:
                starts = [L["t"] for L in json.load(f)]
            out.append(("lyrics", "歌词", [T for T in TIMES if any(T - 4 <= t <= T for t in starts)]))
            continue
        if typ not in WINDOWS:
            continue                       # 天空、地面、圈、图、视频块一直都在
        tr = tracks.get(e.get("track"), {})
        ev = tr.get("notes") or tr.get("onsets") or []
        a, b = WINDOWS[typ]
        hit = [T for T in TIMES if any(T + a <= n[0] <= T + b or (typ in ("beams", "beep") and len(n) > 2 and n[0] <= T <= n[0] + n[2]) for n in ev)]
        out.append((typ + (f".{e['style']}" if e.get("style") else ""), e.get("track"), hit))
    return out


def warn_coverage():
    thin = [(t, k, h) for t, k, h in coverage(ensure_demo()) if len(h) < 2]
    if thin:
        say("提醒：这几样在取帧的 4 个时刻里不到两刻有东西，那组等于没查：" +
            "、".join(f"{t}（跟 {k}，只有 {', '.join(f'{x:.2f}' for x in h) or '没有'}）" for t, k, h in thin))


def warn_styles():
    miss = missing_styles()
    if miss:
        say("提醒：schema.js 里这几样没列进自查（在 自查.py 的 STYLES 补上）：" + "、".join(f"{a}.{b}" for a, b in miss))


# ---------------------------------------------------------------- 记、比

def git_head():
    r = subprocess.run(["git", "-C", HERE, "log", "-1", "--format=%h %s"], capture_output=True, text=True, encoding="utf-8")
    dirty = subprocess.run(["git", "-C", HERE, "status", "--porcelain", "--untracked-files=no"], capture_output=True, text=True).stdout.strip()
    return r.stdout.strip() + ("（有没提交的改动）" if dirty else "")


def cmd_record():
    warn_styles()
    warn_coverage()
    with tempfile.TemporaryDirectory() as tmp:
        made = render_all(tmp)
        base = {"记于": time.strftime("%Y-%m-%d %H:%M:%S"), "程序": git_head(), "时刻": TIMES, "组": {}}
        for name, shots_ in made.items():
            d = os.path.join(BASE_DIR, name)
            os.makedirs(d, exist_ok=True)
            base["组"][name] = {}
            for key, p in shots_.items():
                base["组"][name][key] = sha(pixels(p))
                shutil.copyfile(p, os.path.join(d, key + ".png"))
    os.makedirs(LOCAL, exist_ok=True)
    with open(BASE_JSON, "w", encoding="utf-8", newline="\n") as f:
        json.dump(base, f, ensure_ascii=False, indent=1)
    say(f"基准记好了：{BASE_JSON}（{len(base['组'])} 组，程序 {base['程序']}）")


def font(size):
    from PIL import ImageFont
    for p in ("C:/Windows/Fonts/msyh.ttc", "/System/Library/Fonts/PingFang.ttc", "/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc"):
        if os.path.isfile(p):
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()


def side_by_side(old, new, out):
    """旧、新、哪里变了（变了的像素标红，盖在压暗的新图上）三张并排，各缩到 960 宽。"""
    from PIL import Image, ImageDraw
    diff = np.abs(old.astype(np.int16) - new.astype(np.int16)).max(axis=2)
    mark = (new * 0.25).astype(np.uint8)
    mark[diff > 0] = (255, 40, 40)
    w, h = 960, int(round(960 * old.shape[0] / old.shape[1]))
    sheet = Image.new("RGB", (3 * w + 16, h + 56), (24, 24, 28))
    dr = ImageDraw.Draw(sheet)
    f = font(28)
    for k, (arr, label) in enumerate(((old, "旧"), (new, "新"), (mark, f"哪里变了（{(diff > 0).mean() * 100:.2f}% 的像素，最多差 {int(diff.max())}）"))):
        sheet.paste(Image.fromarray(arr).resize((w, h), Image.LANCZOS), (k * (w + 8), 56))
        dr.text((k * (w + 8) + 8, 12), label, fill=(240, 240, 240), font=f)
    sheet.save(out)
    return (diff > 0).mean(), int(diff.max())


def cmd_compare(only):
    if not os.path.isfile(BASE_JSON):
        say("还没记基准：先跑 python 自查.py 记")
        return 2
    with open(BASE_JSON, encoding="utf-8") as f:
        base = json.load(f)
    say(f"基准记于 {base['记于']}（程序 {base['程序']}）")
    if base.get("时刻") != TIMES:
        say("时刻跟基准的不一样了，先重新 记")
        return 2
    warn_styles()
    stamp = time.strftime("%Y%m%d_%H%M%S")
    tol = {g[0]: g[5] for g in groups()}
    changed = 0
    lines = []
    with tempfile.TemporaryDirectory() as tmp:
        made = render_all(tmp, only)
        for name, shots_ in made.items():
            want = base["组"].get(name)
            if want is None:
                lines.append(f"{name}：基准里没有这组（新加的？重新 记）")
                changed += 1
                continue
            bad, near = [], 0
            for key, p in shots_.items():
                arr = pixels(p)
                if sha(arr) == want.get(key):
                    continue
                old_png = os.path.join(BASE_DIR, name, key + ".png")
                old = pixels(old_png) if os.path.isfile(old_png) else None
                if (old is not None and tol[name] and old.shape == arr.shape
                        and int(np.abs(old.astype(np.int16) - arr.astype(np.int16)).max()) <= tol[name]):
                    near += 1          # 抗锯齿的末位
                    continue
                d = os.path.join(DIFF_DIR, stamp, name)
                os.makedirs(d, exist_ok=True)
                if old is not None:
                    frac, most = side_by_side(old, arr, os.path.join(d, key + ".png"))
                    bad.append(f"{key}（{frac * 100:.2f}% 的像素，最多差 {most}）")
                else:
                    shutil.copyfile(p, os.path.join(d, key + "_新.png"))
                    bad.append(f"{key}（基准图不在，只存了新图）")
            note = f"（{near} 张跟基准差在 {tol[name]} 级以内，是抗锯齿的末位，算一样）" if near else ""
            if bad:
                changed += 1
                lines.append(f"{name}：变了 {len(bad)} 张 —— " + "、".join(bad) + note)
            else:
                lines.append(f"{name}：{len(shots_)} 张都一样" + note)
    if not only:
        gone = [n for n in base["组"] if n not in made]
        lines += [f"{n}：基准里有、这回没出（组被拿掉了？重新 记）" for n in gone]
        changed += len(gone)
    for L in lines:
        say(L)
    if changed:
        say(f"有 {changed} 组不一样，并排图在 {os.path.join(DIFF_DIR, stamp)}")
        return 1
    say("全一样")
    return 0


# ---------------------------------------------------------------- 量一支片子

def gray_frames(path):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-vf", "scale=320:180:flags=area,format=gray", "-f", "rawvideo", "-"],
                         capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.uint8).reshape(-1, 180, 320).astype(np.float32)


def video_fps(path):
    r = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=r_frame_rate",
                        "-of", "default=nw=1:nk=1", path], capture_output=True, text=True, check=True).stdout.strip()
    a, _, b = r.partition("/")
    return float(a) / float(b or 1)


def cmd_measure(video, proj, drum, start):
    """大闪：320×180 灰度整屏平均一帧跳 18 以上；变了的面积：一帧到下一帧灰度差 25 以上的像素占比。
    鼓点那帧取鼓点落在的那帧和前一帧里大的那个（鼓点前后哪一帧变得多说不准）。
    暗的像素：同样缩小后灰度低于 16 的占多少（整段平均），看画面留不留得住黑。"""
    feats_path = os.path.splitext(proj)[0] + ".features.json"
    if not os.path.isfile(feats_path):
        raise SystemExit(f"项目还没分析（没有 {feats_path}）：先跑 python analyze.py {proj}")
    with open(feats_path, encoding="utf-8") as f:
        feats = json.load(f)
    if drum not in feats["tracks"]:
        raise SystemExit(f"没有「{drum}」这条轨；有：" + "、".join(feats["tracks"]))
    tr = feats["tracks"][drum]
    kicks = [e[0] for e in (tr.get("notes") or tr["onsets"])]
    fps = video_fps(video)
    g = gray_frames(video)
    secs = len(g) / fps
    jump = np.abs(np.diff(g.mean(axis=(1, 2))))
    bi = np.where(jump > 18)[0]
    win = [int(((bi >= s * fps) & (bi < (s + 10) * fps)).sum()) for s in range(0, max(1, int(secs) - 9))]
    area = (np.abs(np.diff(g, axis=0)) > 25).mean(axis=(1, 2))
    hit = sorted({int(round((k - start) * fps)) for k in kicks if 1 <= round((k - start) * fps) < len(area)})
    hita = np.array([max(area[i - 1], area[i]) for i in hit]) if hit else np.zeros(1)
    med = float(np.median(area)) if len(area) else 0.0
    say(f"{os.path.basename(video)}：{secs:.1f} 秒、{len(g)} 帧，{drum} 在片子里 {len(hit)} 下")
    say(f"  大闪 {len(bi)} 回，最密的 10 秒 {max(win)} 回（从片子第 {int(np.argmax(win))} 秒起）")
    say(f"  鼓点那帧变了的面积 {hita.mean() * 100:.1f}%，平时（中位数）{med * 100:.1f}%，鼓点是平时的 {hita.mean() / max(med, 1e-9):.2f} 倍")
    say(f"  平均亮度 {g.mean():.1f}（0–255）")
    say(f"  暗的像素（缩到 320×180，灰度低于 16）{(g < 16).mean() * 100:.1f}%")
    if secs > 20:
        per = [int(((bi >= s * fps) & (bi < (s + 10) * fps)).sum()) for s in range(0, int(np.ceil(secs)), 10)]
        say(f"  每 10 秒大闪：{per}")
    return 0


def cmd_origin():
    """本地服务只认自己的页面（server.py 的 foreign）：装成别的网页发一遍，该拦的都得 403，磁盘上不多一个文件。"""
    import base64
    import http.client
    import socket
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    proc = subprocess.Popen([sys.executable, os.path.join(HERE, "server.py"), "--port", str(port)],
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))

    def req(method, path, body=None, headers=None, host=None):
        c = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
        c.putrequest(method, path, skip_host=True, skip_accept_encoding=True)
        c.putheader("Host", host or f"127.0.0.1:{port}")
        for k, v in (headers or {}).items():
            c.putheader(k, v)
        if body is not None:
            c.putheader("Content-Length", str(len(body)))
        c.endheaders()
        if body is not None:
            c.send(body)
        try:
            r = c.getresponse()
            r.read()
            return r.status
        except OSError:
            return 0            # 连接被掐了：也算没放行
        finally:
            c.close()

    try:
        for _ in range(80):
            try:
                if req("GET", "/api/job") == 200:
                    break
            except OSError:
                pass
            time.sleep(0.25)
        else:
            raise SystemExit("服务没起来")
        own, evil = f"http://127.0.0.1:{port}", "https://evil.example"
        role = json.dumps({"name": "kick"}).encode()
        plain = {"Content-Type": "text/plain"}
        rows = [
            ("自己的页面发 POST", True, req("POST", "/api/role", role, {"Origin": own, "Sec-Fetch-Site": "same-origin", "Content-Type": "application/json"})),
            ("本机的程序发 POST（不带 Origin）", True, req("POST", "/api/role", role, {"Content-Type": "application/json"})),
            ("用 localhost 这个名字开的页面", True, req("POST", "/api/role", role, {"Origin": f"http://localhost:{port}"}, host=f"localhost:{port}")),
            ("地址栏直接打开首页", True, req("GET", "/", None, {"Sec-Fetch-Site": "none"})),
            ("别的网站的页面发 POST", False, req("POST", "/api/role", role, {"Origin": evil, "Sec-Fetch-Site": "cross-site", **plain})),
            ("沙盒页面发 POST（Origin: null）", False, req("POST", "/api/role", role, {"Origin": "null", **plain})),
            ("本机别的端口上的网页发 POST", False, req("POST", "/api/role", role, {"Origin": "http://127.0.0.1:3000", "Sec-Fetch-Site": "same-site", **plain})),
            ("别的网站取 GET（<img>、no-cors）", False, req("GET", "/api/recent", None, {"Sec-Fetch-Site": "cross-site"})),
            ("域名改指到本机（Host 是别人的）", False, req("GET", "/api/recent", None, {}, host=f"evil.example:{port}")),
        ]
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
            rows.append(("别的网页叫它新建项目夹", False, req("POST", "/api/setup/new", json.dumps({"name": "x", "dir": tmp}).encode(), {"Origin": evil, **plain})))
            rows.append(("别的网页往项目夹里传文件", False, req("POST", "/api/upload?kind=stem&name=a.bat", b"echo\r\n", {"Origin": evil})))
            landed = [f for _, _, fs in os.walk(tmp) for f in fs]
        key = base64.b64encode(os.urandom(16)).decode()
        with socket.create_connection(("127.0.0.1", port), timeout=5) as w:
            w.sendall((f"GET /ws HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                       f"Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\nOrigin: {evil}\r\n\r\n").encode())
            try:
                ws = int(w.recv(200).split(b" ")[1])
            except (OSError, IndexError, ValueError):
                ws = 0
        rows.append(("别的网页连 WebSocket", False, ws))
        req("POST", "/api/quit", b"{}", {"Content-Type": "application/json"})
    finally:
        try:
            proc.wait(8)
        except subprocess.TimeoutExpired:
            proc.kill()
    bad = 0
    for what, allow, status in rows:
        ok = (status in (200, 101)) == allow
        bad += not ok
        say(("对  " if ok else "不对"), f"{status:>3}", "该放行" if allow else "该拦  ", what)
    if landed:
        say("不对：别的网页放下了文件", landed)
    say(f"{len(rows)} 项，{bad + bool(landed)} 项不对")
    return 1 if bad or landed else 0


def cmd_demo():
    """首页的示例歌（示例\\铃儿响叮当.py）：出两遍逐字节一样；每条声音一样长、不顶到头；谱读得回、每条都有音；
    项目里的轨、效果跟着的轨、分段、歌词都对得上。"""
    import importlib.util
    import wave
    import midi
    spec = importlib.util.spec_from_file_location("demo_song", os.path.join(HERE, "示例", "铃儿响叮当.py"))
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    bad = []

    def want(ok, what, extra=""):
        say("对  " if ok else "不对", what, extra)
        if not ok:
            bad.append(what)

    sha = lambda p: hashlib.sha256(open(p, "rb").read()).hexdigest()
    with tempfile.TemporaryDirectory() as tmp:
        a, b = (os.path.dirname(m.build(os.path.join(tmp, k))) for k in "一二")
        files = sorted(os.path.relpath(os.path.join(d, f), a) for d, _, fs in os.walk(a) for f in fs)
        diff = [f for f in files if sha(os.path.join(a, f)) != sha(os.path.join(b, f))]
        want(not diff, f"出两遍逐字节一样（{len(files)} 个文件）", diff or "")
        with open(os.path.join(a, m.NAME + ".json"), encoding="utf-8") as f:
            P = json.load(f)
        names = [t["name"] for t in P["tracks"]]
        want(names == list(m.TRACKS) and all(os.path.isfile(os.path.join(a, t["file"])) for t in P["tracks"]), f"项目里 {len(names)} 条分轨，文件都在")
        for rel in [P["audio"]] + [t["file"] for t in P["tracks"]]:
            with wave.open(os.path.join(a, rel)) as w:
                x = np.frombuffer(w.readframes(w.getnframes()), "<i2")
                secs = w.getnframes() / w.getframerate()
            top = int((np.abs(x.astype(np.int32)) >= 32767).sum())
            want(abs(secs - m.LENGTH) < 0.01 and top == 0 and np.abs(x).max() > 300, f"{rel}：{secs:.2f} 秒，峰 {np.abs(x.astype(np.int32)).max() / 32768:.2f}，顶到头的采样 {top}")
        rows = {r["trackName"]: r["notes"] for r in midi.summary(os.path.join(a, "谱.mid"))}
        want(all(rows.get(k, 0) > 0 for k in names), "谱读得回，每条都有音", rows)
        used = []
        for e in P["elements"]:
            for k, v in e.items():
                if k in ("track", "kick", "snap", "wave", "shout") and isinstance(v, str):
                    used.append(v)
                if k in ("voice", "pulse", "tracks") and isinstance(v, list):
                    used += v
        want(set(used) <= set(names) and set(names) <= set(used), "每条分轨都管着画面里的东西，效果跟着的轨都在", sorted(set(names) ^ set(used)) or "")
        ts = [s["t"] for s in P["sections"]]
        want(ts == sorted(ts) and ts[0] == 0 and ts[-1] < m.LENGTH and all(0 <= s["palette"] < len(P["palettes"]) for s in P["sections"]), f"{len(ts)} 段从 0 秒起、一段段往后，颜色都在那 {len(P['palettes'])} 套里")
        with open(os.path.join(a, P["lyrics"]), encoding="utf-8") as f:
            L = json.load(f)
        lt = [x["t"] for x in L]
        want(len(L) == len(m.LYRICS) and lt == sorted(lt) and 0 < lt[0] and lt[-1] < m.LENGTH and all(x["text"] and x["sub"] for x in L), f"歌词 {len(L)} 句，时间一句句往后，都带译文那行")
    say(f"{len(bad)} 项不对")
    return 1 if bad else 0


# ---------------------------------------------------------------- 英文界面：漏翻的、表对不上的、占位和翻译函数写错的
# 界面上给人看的字都过 t()（web/i18n.js、i18n.py）：中文原文当键，英文在 web/lang/en.json。「自查.py 英文」查五样：
#   1. 代码里（去掉注释）带汉字或全角标点、又没当 t() 第一个参数的字串：照 I18N_KEEP 的理由放过，剩下的就是漏翻的
#   2. 用到的键（代码里包了的 + editor.html、index.html 里 tDom 会翻的字）跟英文表比：缺英文的、表里用不上的
#   3. 英文表本身：空的、还带汉字的、占位跟键不一样的
#   4. t("…{x}…", { x }) 的占位跟给的名字对不上：键里有、没给的，屏幕上露出 {x}；给了、键里没有的，多半写错了名字
#   5. 翻译函数被同名的局部变量遮住：只在走到那一处才报错（Python 是 UnboundLocalError，JS 是 t is not a function），
#      语法检查、静帧比都查不出
I18N_PY = ["server.py", "analyze.py", "midi.py", "lyrics.py", "i18n.py", "示例/铃儿响叮当.py"]   # 造示例.py 是自查的基准，跟自查.py、打包.py 一样不翻
I18N_HTML = ["web/editor.html", "web/index.html"]
HAN = re.compile(r"[㐀-鿿]")
WIDE = re.compile(r"[　-〿＀-￯]")   # 、。「」《》，：（）？！ 这些
PLACE = re.compile(r"\{(\w+)\}")
ROLE_WORDS = "底鼓|军鼓|拍手|踩镲|镲|沙锤|超低|贝斯|低音|吉他|失真|喊|主唱|人声|唱|和声|铺底|弦乐|长和弦|氛围|钢琴|电钢|和弦|风琴|八音盒|钟琴|旋律|琶音|笛|重击|效果|哔|心跳|发条|钟表|切碎"
# 带汉字却不过 t() 的字串，各有理由：(文件或 *, 整个字串的正则, 理由)。新加的不过 t() 的字，在这里补一行理由
I18N_KEEP = [
    ("*", r".*\.(json|txt|ico|png|jpg|mp4|wav|mid|py)|/web/图标\.png|\.传到一半|示例 铃儿响叮当|示例|本机|窗口|字体|声声入画|分轨可视化|分轨|素材|谱|整首|出|分轨/\{…\}\.wav|素材/",
     "文件名、夹名（内部 id；分轨/素材/谱/整首 新建时另照 SUBDIR_EN 起英文名）"),
    ("server.py", r"/\*(界面|语言)\*/(null)?", "editor.html 里给服务填值的记号"),
    ("i18n.py", r"〔.*〕\$", "认键末尾〔说明〕的正则"),
    ("*", r"项目放在|默认放在|界面|分轨可视化\.界面|声声入画\.效果列表高", "设置.json 的键、localStorage 的键"),
    ("*", r"乐器|名|音|鼓", "谱 JSON 的键"),
    ("server.py", ROLE_WORDS, "按文件名猜分轨是什么的关键词（中文文件名也要认，英文的另有）"),
    ("server.py", r"不是 jpg", "只进运行记录（给我们查错看的）"),
    ("web/elements.js", r".*", "排歌词用的标点表（中英标点都认）"),
    ("web/picker.js", r"预览", "只进浏览器控制台"),
    ("web/theme.js", r"中文|界面换成英文（English）", "换语言钮：英文界面上的钮名、中文界面上的提示，本来就是中文"),
    ("web/wizard.js", r"新歌", "认没改过名的新歌（跟 t(\"新歌\") 两样都认，中文建的项目换了英文也认）"),
    ("lyrics.py", r".*", "认歌词文件里的署名行、「纯音乐」（中文歌词文件的内容）"),
    ("示例/铃儿响叮当.py", r".*", "示例中文那份的内容（轨名、段名、中文词；英文那份另有一套）和命令行自己跑时打的字"),
]


def i18n_kept(rel, s):
    for f, pat, why in I18N_KEEP:
        if (f == rel or f == "*") and re.fullmatch(pat, s, re.S):
            return why
    return None


def js_scan(src):
    """JS 源码里的字串 [(位置, 字, 种类)]（种类 str 引号、tpl 模板的一截静态字、re 正则），和把注释、字串里的字都换成空格的
    「只剩代码」那份（位置、换行不变；模板里 ${…} 的代码留着）"""
    ops, kw = set("(,=:[!&|?{};+-*%<>~^"), {"return", "typeof", "case", "of", "in", "else", "void", "delete", "throw", "new", "do"}
    out, blank, i, n = [], [], 0, len(src)
    stack, depth, prev, word = [], 0, "", ""
    while i < n:
        c = src[i]
        if src.startswith("//", i) or src.startswith("/*", i):
            j = src.find("\n", i) if src[i + 1] == "/" else src.find("*/", i + 2) + 2
            j = n if j < 2 else j
            blank.append((i, j))
            i = j
            continue
        if c in "\"'":
            j = i + 1
            while src[j] != c:
                j += 2 if src[j] == "\\" else 1
            out.append((i, src[i + 1:j], "str"))
            blank.append((i + 1, j))
            i, prev, word = j + 1, "a", ""
            continue
        if c == "`" or (c == "}" and stack and stack[-1] == depth):
            if c == "}":
                stack.pop()
            j = i + 1
            while True:
                if src[j] == "\\":
                    j += 2
                    continue
                if src[j] == "`" or src.startswith("${", j):
                    out.append((i, src[i + 1:j], "tpl"))
                    blank.append((i + 1, j))
                    if src[j] == "`":
                        i = j + 1
                        prev = "a"
                    else:
                        stack.append(depth)
                        i, prev = j + 2, "("
                    word = ""
                    break
                j += 1
            continue
        if c == "/" and (prev in ops or prev == "" or word in kw):
            j, cls = i + 1, False
            while True:
                ch = src[j]
                if ch == "\\":
                    j += 2
                    continue
                if ch == "[":
                    cls = True
                elif ch == "]":
                    cls = False
                elif ch == "/" and not cls:
                    break
                j += 1
            out.append((i, src[i + 1:j], "re"))
            blank.append((i + 1, j))
            i, prev, word = j + 1, "a", ""
            continue
        if c == "{":
            depth += 1
        elif c == "}":
            depth -= 1
        if c.isalnum() or c in "_$":
            word = word + c if prev == "a" else c
            prev = "a"
        elif not c.isspace():
            prev, word = c, ""
        i += 1
    code = list(src)
    for a, b in blank:
        for k in range(a, b):
            if code[k] != "\n":
                code[k] = " "
    return out, "".join(code)


def js_spans(code, i):
    """从 i 读到同一层的右括号（或分号）：回 ([(起, 止)] 按同一层逗号切开的几段, 停下的位置)。code 是 js_scan 的「只剩代码」"""
    segs, start, depth = [], i, 0
    while i < len(code):
        c = code[i]
        if c in "([{":
            depth += 1
        elif c in ")]};":
            if depth == 0:
                break
            if c == ";":
                i += 1
                continue
            depth -= 1
        elif c == "," and depth == 0:
            segs.append((start, i))
            start = i + 1
        i += 1
    segs.append((start, i))
    return segs, i


def js_given(src, code, after):
    """t("键" 后面这次调用给的名字：(名字集, 有没有算不出来的)；键后面不是直接接参数的（拼了别的字）回 None"""
    segs, _ = js_spans(code, after)
    if code[segs[0][0]:segs[0][1]].strip():
        return None
    have, dyn = set(), False
    for a, b in segs[1:]:
        text = code[a:b].strip()
        if not text:
            continue
        a += code[a:b].index(text[0])
        if text[0] != "{":
            dyn = True
            continue
        props, close = js_spans(code, a + 1)
        if code[close + 1:b].strip():
            dyn = True
            continue
        for pa, pb in props:
            m = re.match(r"\s*(?:([A-Za-z_$][\w$]*)|\"([^\"]*)\"|'([^']*)')", src[pa:pb])
            if not src[pa:pb].strip():
                continue
            if not m or src[pa:pb].lstrip().startswith(("...", "[")):
                dyn = True
                continue
            have.add(m.group(1) or m.group(2) or m.group(3))
    return have, dyn


def js_shadowed(src, code, names):
    """引入的翻译函数（names）在哪几处调用被同名局部变量遮住：[(行, 名字)]。从调用处往外一层层看包着它的块：块里直接声明的、
    块前面的函数参数、for (const …) 头、catch (…)，还有箭头函数不带 {} 的那种身子"""
    pair, owner, stack = {}, [-1] * len(code), []
    for i, c in enumerate(code):
        if c in ")]}" and stack:
            o = stack.pop()
            pair[o], pair[i] = i, o
        owner[i] = stack[-1] if stack else -1
        if c in "([{":
            stack.append(i)

    def back(j):
        while j >= 0 and code[j].isspace():
            j -= 1
        return j

    def word_before(j):
        k = j
        while k >= 0 and (code[k].isalnum() or code[k] in "_$"):
            k -= 1
        return code[k + 1:j + 1]

    def params_of(j):
        """j 是箭头 => 前面或块前面那个字的位置：回参数那截字（不是参数回 None）"""
        if code[j] == ")" and j in pair:
            return code[pair[j] + 1:j]
        w = word_before(j)
        return w or None

    def declares(text, name):
        return re.search(rf"(?<![\w$.]){re.escape(name)}(?![\w$])(?!\s*[:(])", text) is not None

    def head(o, name):
        """块 o 前面是函数参数、for、catch 的，那里有没有声明 name"""
        j = back(o - 1)
        if j >= 1 and code[j - 1:j + 1] == "=>":
            p = params_of(back(j - 2))
            return p is not None and declares(p, name)
        if j < 0 or code[j] != ")" or j not in pair:
            return False
        w = word_before(back(pair[j] - 1))
        inner = code[pair[j] + 1:j]
        if w in ("if", "while", "switch", "with"):
            return False
        if w == "for":
            m = re.match(r"\s*(?:const|let|var)\s+([^=;]*?)(?:\s+(?:of|in)\b|=|;)", inner)
            return bool(m) and declares(m.group(1), name)
        return declares(inner, name)

    def in_block(o, c, name):
        """块 o..c 里直接（不在更里一层括号里）声明了 name"""
        for m in re.finditer(r"\b(?:const|let|var)\s+|\b(?:function|class)\s+", code[o + 1:c]):
            k = o + 1 + m.start()
            if owner[k] != o:
                continue
            rest = code[o + 1 + m.end():c]
            if m.group().startswith(("function", "class")):
                if re.match(rf"{re.escape(name)}(?![\w$])", rest):
                    return True
                continue
            if rest[:1] in "{[":
                end = pair.get(o + 1 + m.end())
                if end and declares(code[o + 1 + m.end():end + 1], name):
                    return True
            elif re.match(rf"{re.escape(name)}(?![\w$])", rest):
                return True
        return False

    def in_arrow(p, name):
        """p 在一个不带 {} 的箭头函数身子里，那个箭头函数的参数叫 name"""
        for m in re.finditer(r"=>", code[:p]):
            k = m.start()
            s = m.end()
            while code[s].isspace():
                s += 1
            if code[s] == "{":
                continue
            prm = params_of(back(k - 1))
            if prm is None or not declares(prm, name):
                continue
            segs, close = js_spans(code, s)
            if s <= p < segs[0][1]:
                return True
        return False

    hits = []
    for name in names:
        for m in re.finditer(rf"(?<![\w$.]){re.escape(name)}\s*\(", code):
            p = m.start()
            if re.search(r"\bfunction\s*$", code[:p]):
                continue
            o, hit = owner[p], False
            while o >= 0 and not hit:
                if code[o] == "{":
                    hit = in_block(o, pair.get(o, len(code)), name) or head(o, name)
                o = owner[o]
            if hit or in_arrow(p, name):
                hits.append((src.count("\n", 0, p) + 1, name))
    return hits


def i18n_scan_js(rel):
    """一份 JS：用到的键 [(键, 行)]、没过 t() 的汉字字串、正则里的汉字、占位对不上的、被遮住的"""
    src = open(os.path.join(HERE, rel), encoding="utf-8").read()
    strings, code = js_scan(src)
    imp = re.search(r"import\s*\{([^}]*)\}\s*from\s*[\"']\./i18n\.js[\"']", src)
    pairs = [[y.strip() for y in x.split(" as ")] for x in imp.group(1).split(",")] if imp else []
    fns = [p[-1] for p in pairs if p[0] in ("t", "tNodes")]     # 翻译函数在这份里叫什么（editor.js 把 t 改叫 T）
    wrap = re.compile(r"(?:\bi18n\.t|(?<![\w$.])(" + ("|".join(map(re.escape, fns)) or "(?!)") + r"))\s*\(\s*$")
    keys, loose, regex, place = [], [], [], []
    for pos, s, kind in strings:
        line = src.count("\n", 0, pos) + 1
        w = kind == "str" and wrap.search(src[max(0, pos - 40):pos])
        if w:
            k = s.encode("utf-8").decode("unicode_escape").encode("latin-1").decode("utf-8") if "\\" in s else s
            keys.append((k, line))
            got = js_given(src, code, pos + 2 + len(s)) if w.group(1) else None
            if got is not None:
                have, dyn = got
                want = set(PLACE.findall(k))
                miss, extra = (set() if dyn else want - have), have - want
                if miss or extra:
                    place.append(f"{rel}:{line} {k[:50]!r} 缺 {','.join(sorted(miss)) or '-'} 多 {','.join(sorted(extra)) or '-'}")
        elif HAN.search(s) or WIDE.search(s):
            (regex if kind == "re" else loose).append((line, kind, s))
    shadow = [f"{rel}:{ln} {nm}(…) 叫到的是同名的局部变量" for ln, nm in js_shadowed(src, code, fns)]
    return keys, loose, regex, place, shadow


def i18n_scan_py(rel):
    """一份 Python：用到的键、没过 t() 的汉字字串、拿变量当键的、占位对不上的、被遮住的"""
    src = open(os.path.join(HERE, rel), encoding="utf-8").read()
    tree = ast.parse(src)
    parent = {}
    for p in ast.walk(tree):
        for c in ast.iter_child_nodes(p):
            parent[c] = p
    docs = set()
    for p in ast.walk(tree):
        if isinstance(p, (ast.Module, ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)) and p.body:
            b = p.body[0]
            if isinstance(b, ast.Expr) and isinstance(b.value, ast.Constant) and isinstance(b.value.value, str):
                docs.add(b.value)

    def is_t(call, names=("t", "en")):
        f = call.func
        return (isinstance(f, ast.Name) and f.id in names) or (isinstance(f, ast.Attribute) and f.attr in names and isinstance(f.value, ast.Name) and f.value.id == "i18n")

    keys, loose, dyn, place = [], [], [], []
    for node in ast.walk(tree):
        if isinstance(node, ast.Call) and is_t(node) and node.args and not isinstance(node.args[0], (ast.Constant, ast.IfExp)):
            dyn.append((node.lineno, ast.unparse(node)[:90]))
        if isinstance(node, ast.Call) and is_t(node, ("t",)) and node.args:
            a0 = node.args[0]
            cs = [a0] if isinstance(a0, ast.Constant) else [a0.body, a0.orelse] if isinstance(a0, ast.IfExp) else []
            if cs and all(isinstance(c, ast.Constant) and isinstance(c.value, str) for c in cs):
                have = {k.arg for k in node.keywords if k.arg}
                spread = any(k.arg is None for k in node.keywords)
                wants = [set(PLACE.findall(c.value)) for c in cs]
                miss = set() if spread else set().union(*(w - have for w in wants))
                extra = have - set().union(*wants)
                if miss or extra:
                    place.append(f"{rel}:{node.lineno} {cs[0].value[:50]!r} 缺 {','.join(sorted(miss)) or '-'} 多 {','.join(sorted(extra)) or '-'}")
        if isinstance(node, ast.JoinedStr):
            s = "".join(v.value if isinstance(v, ast.Constant) else "{…}" for v in node.values)
        elif isinstance(node, ast.Constant) and isinstance(node.value, str) and not isinstance(parent.get(node), ast.JoinedStr) and node not in docs:
            s = node.value
        else:
            continue
        p, me = parent.get(node), node
        while isinstance(p, ast.IfExp) and me is not p.test:   # t("a" if x else "b")：两头都是键
            p, me = parent.get(p), p
        if isinstance(p, ast.Call) and is_t(p) and p.args and p.args[0] is me:
            keys.append((s, node.lineno))
        elif HAN.search(s) or WIDE.search(s):
            loose.append((node.lineno, "str", s))

    # 模块里 t 是翻译函数（from i18n import t）：同一个函数里既给 t 赋值（参数、for、with、except）又调 t()
    shadow = []
    if any(isinstance(n, ast.ImportFrom) and n.module == "i18n" and any((a.asname or a.name) == "t" for a in n.names) for n in tree.body):
        for fn in ast.walk(tree):
            if not isinstance(fn, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)):
                continue
            a = fn.args
            binds = any(x.arg == "t" for x in a.posonlyargs + a.args + a.kwonlyargs + [a.vararg, a.kwarg] if x)
            calls, todo = [], list(fn.body) if isinstance(fn.body, list) else [fn.body]
            while todo:
                n = todo.pop()
                if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                    binds |= n.name == "t"
                    continue
                if isinstance(n, ast.Lambda):
                    continue
                if isinstance(n, ast.comprehension):     # 推导式里的 for 变量只在推导式里
                    todo += [n.iter] + n.ifs
                    continue
                if isinstance(n, ast.Name) and n.id == "t" and isinstance(n.ctx, (ast.Store, ast.Del)):
                    binds = True
                if isinstance(n, ast.ExceptHandler) and n.name == "t":
                    binds = True
                if isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id == "t":
                    calls.append(n.lineno)
                todo += list(ast.iter_child_nodes(n))
            if binds and calls:
                shadow.append(f"{rel}:{min(calls)} 函数「{getattr(fn, 'name', 'lambda')}」里 t 是局部变量，t(…) 调不到翻译函数")
    return keys, loose, dyn, place, shadow


class I18nHtmlKeys(HTMLParser):
    """editor.html、index.html 里 tDom 会翻的字：字节点去掉首尾空白、title/placeholder/alt（跟 web/i18n.js 的 tDom 一样认）"""
    def __init__(self):
        super().__init__()
        self.keys, self.skip = [], 0

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style"):
            self.skip += 1
        for a, v in attrs:
            if a in ("title", "placeholder", "alt") and v and HAN.search(v):
                self.keys.append((v, self.getpos()[0]))

    def handle_endtag(self, tag):
        if tag in ("script", "style"):
            self.skip -= 1

    def handle_data(self, d):
        s = d.strip()
        if not self.skip and HAN.search(s):
            self.keys.append((s, self.getpos()[0]))


def cmd_english():
    """英文界面查五样（见上面那段）：都没毛病退出码 0，有 1"""
    with open(os.path.join(HERE, "web", "lang", "en.json"), encoding="utf-8") as f:
        table = json.load(f)
    js = sorted(f"web/{f}" for f in os.listdir(os.path.join(HERE, "web")) if f.endswith(".js"))
    used, leaks, keepn, regexes, dyns, place, shadow = {}, [], {}, [], [], [], []

    def take(rel, keys, loose):
        for k, ln in keys:
            used.setdefault(k, f"{rel}:{ln}")
        for ln, kind, s in loose:
            why = i18n_kept(rel, s)
            if why:
                keepn[why] = keepn.get(why, 0) + 1
            else:
                leaks.append(f"{rel}:{ln} [{kind}] {s[:80]!r}")

    for rel in js:
        keys, loose, regex, pl, sh = i18n_scan_js(rel)
        take(rel, keys, loose)
        regexes += [f"{rel}:{ln} /{s[:60]}/" for ln, _, s in regex]
        place += pl
        shadow += sh
    for rel in I18N_PY:
        if os.path.isfile(os.path.join(HERE, rel)):
            keys, loose, dyn, pl, sh = i18n_scan_py(rel)
            take(rel, keys, loose)
            dyns += [f"{rel}:{ln} {x}" for ln, x in dyn]
            place += pl
            shadow += sh
    for rel in I18N_HTML:
        p = I18nHtmlKeys()
        with open(os.path.join(HERE, rel), encoding="utf-8") as f:
            p.feed(f.read())
        for k, ln in p.keys:
            used.setdefault(k, f"{rel}:{ln}")

    say(f"== 1. 没走 t() 的汉字字串：{len(leaks)} 处没理由" + (f"，{sum(keepn.values())} 处有理由留着" if keepn else ""))
    for x in leaks:
        say("  ", x)
    for why, n in keepn.items():
        say(f"   留 {n} 处：{why}")
    if regexes:
        say(f"   正则里的汉字 {len(regexes)} 处（标点表、认歌词，不是给人看的），不算毛病")
    if dyns:
        say(f"   拿变量当键的 {len(dyns)} 处（键在别处包好），不算毛病")
    miss = [(k, w) for k, w in used.items() if k not in table and (HAN.search(k) or WIDE.search(k))]
    unused = [k for k in table if k not in used]
    say(f"== 2. 用到 {len(used)} 个键，英文表 {len(table)} 条：缺英文 {len(miss)}，表里用不上 {len(unused)}")
    for k, w in miss:
        say(f"   缺  {w}  {k[:70]!r}")
    for k in unused:
        say(f"   多  {k[:70]!r}")
    bad = []
    for k, v in table.items():
        if not v.strip():
            bad.append(f"空的  {k[:60]!r}")
        elif HAN.search(v.replace("中文", "")):            # 换语言钮写「中文」是故意的
            bad.append(f"带汉字  {k[:40]!r} -> {v[:40]!r}")
        if k not in ("{m}月{d}日", "{y}年{m}月{d}日") and sorted(PLACE.findall(k)) != sorted(PLACE.findall(v)):
            bad.append(f"占位不同  {k[:40]!r} -> {v[:40]!r}")
    say(f"== 3. 英文表本身有毛病的 {len(bad)} 条")
    for x in bad:
        say("  ", x)
    say(f"== 4. 占位跟给的名字对不上的 {len(place)} 处")
    for x in place:
        say("  ", x)
    say(f"== 5. 翻译函数被局部变量遮住的 {len(shadow)} 处")
    for x in shadow:
        say("  ", x)
    n = len(leaks) + len(miss) + len(unused) + len(bad) + len(place) + len(shadow)
    say(f"{n} 处要改")
    return 1 if n else 0


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description="改了画法先自查")
    ap.add_argument("cmd", choices=["记", "比", "量", "来路", "示例", "英文"])
    ap.add_argument("video", nargs="?")
    ap.add_argument("--只看", dest="only")
    ap.add_argument("--项目", dest="proj")
    ap.add_argument("--鼓", dest="drum", default="底鼓")
    ap.add_argument("--起", dest="start", type=float, default=0.0, help="片子从歌的第几秒起（出的是一截时填）")
    a = ap.parse_args()
    if a.cmd == "记":
        cmd_record()
        return 0
    if a.cmd == "比":
        return cmd_compare(a.only)
    if a.cmd == "来路":
        return cmd_origin()
    if a.cmd == "示例":
        return cmd_demo()
    if a.cmd == "英文":
        return cmd_english()
    if not a.video or not a.proj:
        raise SystemExit("用法：python 自查.py 量 <片子.mp4> --项目 <项目.json> [--鼓 底鼓] [--起 秒]")
    return cmd_measure(a.video, a.proj, a.drum, a.start)


if __name__ == "__main__":
    sys.exit(main())
