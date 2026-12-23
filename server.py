# SPDX-License-Identifier: GPL-3.0-or-later
"""Local server for the visualizer.

    python server.py [project.json] [--open | --app]      the editor (a home screen when no project is given);
                                                          --open opens it in an Edge/Chrome app window;
                                                          --app gives it a window of its own and quits when that closes
    python server.py <project.json> --export out.mp4 [--from S] [--to S] [--fps N]
    python server.py <project.json> --shots 12.5,40,78 --out <dir>

--export and --shots start a headless Edge/Chrome (muted), render frame by frame
and quit when done. Needs ffmpeg on PATH (or in a folder "ffmpeg" beside the program).

Packed as a program (打包.py: this file in app/, python.org's Python in runtime/ beside it) it always runs like
--app: no console, its notes go to a file, its settings live in %LOCALAPPDATA%/声声入画, and it starts itself
again for exports and file dialogs.
"""
import argparse
import array
import base64
import hashlib
import json
import math
import mimetypes
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))   # where the program's own files are
if HERE not in sys.path:
    sys.path.insert(0, HERE)     # analyze.py, midi.py: the Python that travels with the packed program does not add this folder itself
import i18n                      # noqa: E402  界面的语言（中文 / English），跟 web/i18n.js 同一张表
from i18n import t               # noqa: E402
# Packed as a program (打包.py): this file is in app\ and the Python running it is the one in runtime\ beside that.
PACKED = os.path.normcase(os.path.dirname(os.path.abspath(sys.executable))) == os.path.normcase(os.path.join(os.path.dirname(HERE), "runtime"))
WEB = os.path.join(HERE, "web")
# This machine's own things (recent projects, settings, the window's browser profile, the notes file). From source they
# sit beside the program (not in git); the packed program is replaced whole by a new build, so it keeps them elsewhere.
LOCAL = os.path.join(os.environ.get("LOCALAPPDATA") or os.path.expanduser("~"), "声声入画") if PACKED else os.path.join(HERE, "本机")
SELF = [sys.executable, "-u", os.path.join(HERE, "server.py")]   # how to start this program again
if os.path.isdir(os.path.join(HERE, "ffmpeg")):      # an ffmpeg that travels with the program comes first
    os.environ["PATH"] = os.path.join(HERE, "ffmpeg") + os.pathsep + os.environ.get("PATH", "")


def build_id():
    """Which build this is (a newer one takes over from an older one still running): 打包.py writes it into 版本.txt."""
    if not PACKED:
        return "source"
    try:
        with open(os.path.join(HERE, "版本.txt"), encoding="utf-8") as f:
            return f.read().strip() or "packed"
    except OSError:
        return "packed"


BUILD = build_id()
PATH_KEYS = {"file", "src", "audio", "lyrics", "blinkSrc"}   # blinkSrc：人物块姿势的闭眼图
AUDIO_EXT = (".wav", ".flac", ".mp3", ".m4a", ".ogg", ".aif", ".aiff")
LYRIC_EXT = (".lrc", ".srt", ".vtt", ".ass", ".ssa", ".txt")
NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)
# The browser we start is ours alone. Left to itself Edge signs a new profile in with the Windows account and syncs that
# person's extensions, bookmarks and passwords into it; an extension so installed then opens a window of its own.
PRIVATE = ["--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-sync",
           "--disable-features=msImplicitSignin"]
# With two graphics cards Windows picks the browser's, and plugging a screen in can change its mind to the small one
# inside the processor: slower, and grain and cuts come out in another pattern than the fast card draws. This asks for
# the fast one always. With a single card Chromium (gpu_init.cc) takes that one before it ever looks at this.
FAST_GPU = ["--force_high_performance_gpu"]


def browser_env():
    """The environment for that browser. Windows marks a small unsigned program such as our launcher with
    __COMPAT_LAYER and everything it starts inherits the mark; an Edge that sees it (159.0.4402.72 on) starts itself
    a second time and leaves, so the process we hold on to is not the browser: its window cannot be found again, and
    the window counts as closed as soon as the page is out of touch for a moment. Without the mark it stays."""
    return {k: v for k, v in os.environ.items() if k.upper() != "__COMPAT_LAYER"}


class State:
    proj_path = None
    project = None      # project with paths replaced by /a/<i>
    assets = []         # absolute paths, index = url id
    orig = []           # what the project file says for each asset (kept when saving)
    features = None     # path
    backed_up = False
    ffmpeg = None
    export_args = None  # --export / --shots job
    begun = False       # --export: this run has started writing the film
    done = threading.Event()
    result = {}
    seen = 0.0          # last time the render page sent anything (request or frame): a stall watchdog for --export / --shots
    shots_dir = None
    log_lines = []
    task = {}           # editor background work: analyze / new / export
    child = None        # export subprocess
    made = set()        # the films this run has exported (normcase paths): the only files 「播放」 will open
    alive = 0          # editor pages holding /api/alive open: with its own window the program quits when none is left
    win = None          # the process of our own window (its browser), told to a second start so it can bring it forward
    met = False         # an editor page has connected at least once
    quit = False        # asked to stop (a newer build taking over)
    lock = threading.Lock()


def log(msg):
    line = time.strftime("%H:%M:%S ") + msg
    State.log_lines.append(line)
    del State.log_lines[:-400]
    print(line, flush=True)


# ---------------------------------------------------------------- project files and assets

def base_dir():
    return os.path.dirname(State.proj_path)


def resolve(p, base=None):
    base = base or base_dir()
    return os.path.normpath(p if os.path.isabs(p) else os.path.join(base, p))


def register(path, orig=None):
    path = os.path.normpath(path)
    if path not in State.assets:
        State.assets.append(path)
        if orig is None:
            rel = os.path.relpath(path, base_dir()) if path.lower().startswith(base_dir().lower() + os.sep) else path
            orig = rel.replace("\\", "/")
        State.orig.append(orig)
    return f"/a/{State.assets.index(path)}"


def rewrite(obj, base):
    if isinstance(obj, dict):
        out = {}
        for k, v in obj.items():
            if k in PATH_KEYS and isinstance(v, str) and not v.startswith("/a/"):
                p = resolve(v, base)
                if os.path.isfile(p):
                    out[k] = register(p, v)
                    continue
            out[k] = rewrite(v, base)
        return out
    if isinstance(obj, list):
        return [rewrite(v, base) for v in obj]
    return obj


def unrewrite(obj):
    if isinstance(obj, dict):
        out = {}
        for k, v in obj.items():
            m = re.match(r"/a/(\d+)$", v) if k in PATH_KEYS and isinstance(v, str) else None
            out[k] = State.orig[int(m.group(1))] if m and int(m.group(1)) < len(State.orig) else unrewrite(v)
        return out
    if isinstance(obj, list):
        return [unrewrite(v) for v in obj]
    return obj


def asset_path(url):
    m = re.match(r"/a/(\d+)$", url or "")
    return State.assets[int(m.group(1))] if m and int(m.group(1)) < len(State.assets) else None


def load_project(path, keep_recent=True):
    """keep_recent=False for --export / --shots: a batch job must not push its project to the front of 「最近」."""
    path = os.path.abspath(path)
    with open(path, encoding="utf-8") as f:
        raw = json.load(f)
    State.proj_path = path
    State.assets, State.orig = [], []
    State.project = rewrite(raw, os.path.dirname(path))
    State.features = os.path.splitext(path)[0] + ".features.json"
    State.backed_up = False
    if keep_recent:
        remember(path)


def dump_project(p):
    """Readable JSON: one key per line, lists of objects one object per line."""
    keys = list(p.keys())
    lines = ["{"]
    for i, k in enumerate(keys):
        v, comma = p[k], "," if i < len(keys) - 1 else ""
        kk = json.dumps(k, ensure_ascii=False)
        if isinstance(v, list) and v and all(isinstance(x, dict) for x in v):
            lines.append(f"  {kk}: [")
            for j, x in enumerate(v):
                # 里面又套着一串对象的（人物块的姿势表、时间表）分行缩进写，手改得动；别的照旧一行一个
                deep = any((isinstance(y, list) and y and all(isinstance(z, dict) for z in y))
                           or (isinstance(y, dict) and y and all(isinstance(z, dict) for z in y.values())) for y in x.values())
                s = json.dumps(x, ensure_ascii=False, indent=2).replace("\n", "\n    ") if deep else json.dumps(x, ensure_ascii=False)
                lines.append("    " + s + ("," if j < len(v) - 1 else ""))
            lines.append("  ]" + comma)
        else:
            lines.append(f"  {kk}: {json.dumps(v, ensure_ascii=False)}{comma}")
    lines.append("}")
    return "\n".join(lines) + "\n"


def write_text(path, text):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
    os.replace(tmp, path)


def save_project(body):
    proj = body["project"]
    lines = body.get("lyrics")
    if lines is not None:
        lp = asset_path(proj.get("lyrics"))
        if not lp or not lp.lower().endswith(".json"):
            lp = os.path.join(base_dir(), "歌词.json")
            write_text(lp, "[]\n")
            proj["lyrics"] = register(lp)
        rows = [json.dumps({k: v for k, v in L.items() if k in ("t", "text", "sub") and v not in (None, "")}, ensure_ascii=False)
                for L in lines]
        write_text(lp, "[\n" + ",\n".join("  " + r for r in rows) + "\n]\n")
    if not State.backed_up and os.path.isfile(State.proj_path) and not proj.get("setup"):
        bak = os.path.splitext(State.proj_path)[0] + ".改前备份.json"
        shutil.copy2(State.proj_path, bak)
        State.backed_up = True
    State.project = proj
    write_text(State.proj_path, dump_project(unrewrite(proj)))
    log("saved " + State.proj_path)
    return {"ok": True, "project": proj, "needAnalyze": features_stale()}


def features_stale():
    if not os.path.isfile(State.features):
        return True
    try:
        with open(State.features, encoding="utf-8") as f:
            feats = json.load(f)
    except Exception:
        return True
    raw = unrewrite(State.project)
    tracks = {t["name"]: t for t in raw.get("tracks", [])}
    if set(tracks) != set(feats.get("tracks", {})):
        return True
    if notes_changed(feats):
        return True
    for name, t in tracks.items():
        if feats["tracks"][name].get("noteSpec") != t.get("notes"):
            return True
    audio = asset_path(State.project.get("audio"))
    if audio and feats.get("audio") and feats["audio"] != signature(audio):
        return True
    return False


def signature(path):
    st = os.stat(path)
    return f"{st.st_size}:{int(st.st_mtime)}"


def notes_changed(feats=None):
    """谱文件（MIDI、谱 json）在分析之后改过的分轨名：项目里那句 notes 没变，谱的内容变了。"""
    if feats is None:
        try:
            with open(State.features, encoding="utf-8") as f:
                feats = json.load(f)
        except Exception:
            return []
    import analyze
    out = []
    for t in unrewrite(State.project).get("tracks", []):
        old = feats.get("tracks", {}).get(t["name"])
        # 以前分析的没记 noteSig 的不算（不然老项目一打开就说谱改过了），下回分析时记上
        if old and t.get("notes") and old.get("noteSpec") == t.get("notes") and "noteSig" in old and old["noteSig"] != analyze.note_signature(t["notes"], base_dir()):
            out.append(t["name"])
    return out


def remember(path):
    os.makedirs(LOCAL, exist_ok=True)
    f = os.path.join(LOCAL, "最近.json")
    try:
        with open(f, encoding="utf-8-sig") as fh:
            items = json.load(fh)
    except Exception:
        items = []
    items = [path] + [p for p in items if os.path.normcase(p) != os.path.normcase(path)]
    write_text(f, json.dumps(items[:12], ensure_ascii=False, indent=1))


def recent_paths():
    try:
        with open(os.path.join(LOCAL, "最近.json"), encoding="utf-8-sig") as fh:
            return json.load(fh)
    except Exception:
        return []


def thumb_of(proj):
    return os.path.splitext(proj)[0] + ".缩略图.jpg"


def recent():
    """首页的卡片：歌名、文件名、上回改的时间（项目文件的修改时间）、有没有缩略图；文件不在了 ok 为 False。"""
    out = []
    for p in recent_paths():
        title = os.path.splitext(os.path.basename(p))[0]
        row = {"path": p, "file": os.path.basename(p), "title": title, "ok": False}
        try:
            with open(p, encoding="utf-8") as fh:
                row["title"] = json.load(fh).get("title") or title
            row["ok"] = True
            row["mtime"] = os.path.getmtime(p)
            if os.path.isfile(thumb_of(p)):
                row["thumb"] = int(os.path.getmtime(thumb_of(p)))
        except Exception:
            pass
        out.append(row)
    return out


def forget(path):
    items = [p for p in recent_paths() if os.path.normcase(p) != os.path.normcase(path)]
    write_text(os.path.join(LOCAL, "最近.json"), json.dumps(items, ensure_ascii=False, indent=1))


def save_thumb(data):
    """编辑器存的时候顺手把当时的画面缩成 480×270 的 jpg 送来，放在项目文件旁边。"""
    if not State.proj_path or not data.startswith(b"\xff\xd8"):
        raise ValueError("不是 jpg")
    dest = thumb_of(State.proj_path)
    with open(dest + ".tmp", "wb") as f:
        f.write(data)
    os.replace(dest + ".tmp", dest)


# ---------------------------------------------------------------- background work for the editor

def run_task(kind, fn, *args):
    if State.task.get("running"):
        return False
    State.task = {"kind": kind, "running": True, "lines": [], "progress": 0, "error": None}

    def say(msg):
        State.task["lines"].append(str(msg))
        del State.task["lines"][:-40]
        log(f"[{kind}] {msg}")

    def go():
        try:
            State.task["result"] = fn(say, *args)
        except Exception as e:
            State.task["error"] = str(e)
            say(t("出错了：{e}", e=e))
        finally:
            State.task["running"] = False
    threading.Thread(target=go, daemon=True).start()
    return True


def do_analyze(say):
    import analyze
    analyze.analyze(State.proj_path, say)
    return {"ok": True}


DEMO_DIR = {"zh": ("示例 铃儿响叮当", "铃儿响叮当.json"), "en": ("Demo Jingle Bells", "Jingle Bells.json")}   # 英文界面另出一份英文的


def do_demo(say):
    """首页「先看个示例」: the demo song the program carries (示例\\铃儿响叮当.py). Its sound is synthesized here,
    nothing is downloaded. It goes into 「项目放在」 like any song, is analyzed and opened; once it is there, that
    one is opened as it is (whoever tried things in it finds them again)."""
    root = os.path.normpath(settings().get("项目放在") or default_root())
    lang = i18n.lang()
    folder = os.path.join(root, DEMO_DIR[lang][0])
    proj = os.path.join(folder, DEMO_DIR[lang][1])
    if not os.path.isfile(proj):
        say(t("合成示例歌的声音：八条分轨、整首、谱、歌词……"))
        import importlib.util
        spec = importlib.util.spec_from_file_location("demo_song", os.path.join(HERE, "示例", "铃儿响叮当.py"))
        m = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(m)
        proj = m.build(folder, [f for f in FONT_CANDIDATES if os.path.isfile(f[1])], lang)
        say(t("放在 {path}", path=folder))
    if not os.path.isfile(os.path.splitext(proj)[0] + ".features.json"):
        import analyze
        analyze.analyze(proj, say)
    load_project(proj)
    return {"ok": True, "path": proj}


def start_export(a):
    out = os.path.abspath(a["out"])
    os.makedirs(os.path.dirname(out), exist_ok=True)
    part = os.path.splitext(out)[0] + ".未完成.mp4"
    # --timeout: a long song at 60 fps on a slow machine can take hours; a page gone silent is caught by --stall, not by this
    cmd = SELF + [State.proj_path, "--export", part, "--port", "0", "--timeout", "21600"]
    if a.get("from") is not None:
        cmd += ["--from", str(a["from"])]
    if a.get("to") is not None:
        cmd += ["--to", str(a["to"])]
    State.task = {"kind": "export", "running": True, "lines": [], "progress": 0, "error": None, "out": out, "started": time.time()}
    env = i18n.child_env(dict(os.environ, PYTHONIOENCODING="utf-8"))
    State.child = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, encoding="utf-8", errors="replace",
                                   env=env, creationflags=NO_WINDOW)
    task = State.task

    def read():
        for line in State.child.stdout:
            line = line.rstrip()
            m = re.search(r"frame (\d+)/(\d+)", line)
            if m:
                task["progress"] = int(m.group(1)) / max(1, int(m.group(2)))
                held = task.get("held", 0)      # the film's frames: the page draws the stretch, ffmpeg adds the held ones
                task["frames"] = [int(m.group(1)) + held, int(m.group(2)) + held]
            else:
                m = re.match(r"\S+ export .*?, hold first frame \+(\d+) -> ", line)
                if m:
                    task["held"] = int(m.group(1))
                task["lines"].append(line)
                del task["lines"][:-30]
        rc = State.child.wait()
        if task.get("stopped"):
            task["error"] = t("停了")
        elif rc != 0 or not os.path.isfile(part):
            task["error"] = t("出视频没成功：{why}", why=" / ".join(task["lines"][-3:]) or t("没留下记录"))
        else:
            os.replace(part, out)
            State.made.add(os.path.normcase(out))
            task["progress"] = 1
            if a.get("small"):
                small = os.path.splitext(out)[0] + "_720p.mp4"
                task["lines"].append(t("另出 720p……"))
                subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", out, "-vf", "scale=1280:-2:flags=lanczos",
                                "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-c:a", "copy",
                                "-movflags", "+faststart+negative_cts_offsets", "-use_editlist", "0", small],
                               creationflags=NO_WINDOW)
                task["small"] = small
                State.made.add(os.path.normcase(small))
        task["seconds"] = round(time.time() - task["started"])
        task["running"] = False
        log(f"export finished: {task.get('error') or out}")
    threading.Thread(target=read, daemon=True).start()


def stop_export():
    if State.child and State.task.get("running") and State.task.get("kind") == "export":
        State.task["stopped"] = True
        subprocess.run(["taskkill", "/T", "/F", "/PID", str(State.child.pid)], capture_output=True, creationflags=NO_WINDOW)


def pick_dialog(kind, start, name):
    """A file dialog (tkinter). Runs in a copy of this program started with --pick, never in the server itself."""
    import tkinter as tk
    from tkinter import filedialog as fd
    root = tk.Tk(); root.withdraw(); root.attributes("-topmost", True)
    try:
        root.iconbitmap(default=os.path.join(WEB, "图标.ico"))      # the dialog shows our icon, not Tk's feather
    except tk.TclError:
        pass
    root.update()
    types = {
        "image": [(t("图片"), "*.png *.webp *.jpg *.jpeg")],
        "video": [(t("视频"), "*.mp4 *.mov *.mkv *.webm")],
        "audio": [(t("音频"), "*.wav *.flac *.mp3 *.m4a *.ogg *.aif *.aiff")],
        "lyrics": [(t("歌词、字幕"), "*.lrc *.srt *.vtt *.ass *.ssa *.txt *.json")],
        "project": [(t("项目"), "*.json")],
        "font": [(t("字体"), "*.ttf *.otf *.woff2 *.woff")],
        "notes": [(t("谱（MIDI 或 json）"), "*.mid *.midi *.json")],
    }
    start = start if os.path.isdir(start) else None
    if kind == "folder":
        p = fd.askdirectory(parent=root, initialdir=start, title=t("选文件夹"))
    elif kind == "save":
        p = fd.asksaveasfilename(parent=root, initialdir=start, initialfile=name, defaultextension=".mp4", filetypes=[(t("视频"), "*.mp4")], title=t("存到"))
    elif kind.endswith("-multi"):
        ps = fd.askopenfilenames(parent=root, initialdir=start, filetypes=types.get(kind[:-6], []) + [(t("全部"), "*.*")], title=t("选文件（可以选好几个）"))
        p = "\n".join(os.path.normpath(x) for x in ps)
    else:
        p = fd.askopenfilename(parent=root, initialdir=start, filetypes=types.get(kind, []) + [(t("全部"), "*.*")], title=t("选文件"))
        p = os.path.normpath(p) if p else ""
    return p or ""


def pick(kind, start="", name=""):
    # the answer comes back in a file: a program without a console may have no standard output to write it to
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as d:
        tmp = os.path.join(d, "选的.txt")
        subprocess.run(SELF + ["--pick", kind, start or "", name or "", tmp], timeout=900, creationflags=NO_WINDOW, env=i18n.child_env())
        try:
            with open(tmp, encoding="utf-8") as f:
                return f.read().strip()
        except OSError:
            return ""


# ---------------------------------------------------------------- a new song, step by step (the editor's setup pages)

SETTINGS = os.path.join(LOCAL, "设置.json")
def default_root():
    """没设过「项目放在」时项目放哪：文档里已经有 声声入画 或 Stemscape 夹就接着用那个，都没有照现在的语言起"""
    docs = os.path.join(os.path.expanduser("~"), "Documents")
    for n in ("声声入画", "Stemscape"):
        if os.path.isdir(os.path.join(docs, n)):
            return os.path.join(docs, n)
    return os.path.join(docs, "Stemscape" if i18n.lang() == "en" else "声声入画")


def settings():
    try:
        with open(SETTINGS, encoding="utf-8-sig") as f:
            return json.load(f)
    except Exception:
        return {}


def set_setting(k, v):
    s = settings()
    s[k] = v
    os.makedirs(LOCAL, exist_ok=True)
    write_text(SETTINGS, json.dumps(s, ensure_ascii=False, indent=1))


THEME_ID = re.compile(r"[a-z]{1,20}")   # 界面颜色那几套的名字（web/theme.js 的 THEMES）


def editor_page():
    """editor.html with 设置.json's 界面 (colours) and lang filled into the lines at its head, so the page starts in them.
    没设过语言：Windows 的区域或语言列表第一位是中文的填 zh（每回现看、不存，系统换了跟着变），都不是填 null，页面照 navigator.language。"""
    with open(os.path.join(WEB, "editor.html"), encoding="utf-8") as f:
        html = f.read()
    s = settings()
    v = s.get("界面")
    v = v if isinstance(v, str) and THEME_ID.fullmatch(v) else None
    lang = s.get("lang") if s.get("lang") in ("zh", "en") else "zh" if i18n.system_zh() else None
    return html.replace("/*界面*/null", "/*界面*/" + json.dumps(v), 1).replace("/*语言*/null", "/*语言*/" + json.dumps(lang), 1)


def safe_name(name):
    return re.sub(r'[\\/:*?"<>|]', "_", name).strip() or t("新歌")


def setup_new(a):
    """Make an empty project in <root>/<name>/; the setup pages fill in the song, the stems and the lyrics."""
    name = (a.get("name") or t("新歌")).strip()
    root = os.path.normpath(a.get("dir") or settings().get("项目放在") or default_root())
    folder = os.path.join(root, safe_name(name))
    k = 2
    while os.path.exists(folder):
        folder = os.path.join(root, f"{safe_name(name)}_{k}")
        k += 1
    os.makedirs(folder)
    proj_path = os.path.join(folder, safe_name(name) + ".json")
    fonts, fd = [], subdir("font", folder)
    for family, src in FONT_CANDIDATES:
        if os.path.isfile(src):
            os.makedirs(os.path.join(folder, fd), exist_ok=True)
            shutil.copyfile(src, os.path.join(folder, fd, os.path.basename(src)))
            fonts.append({"family": family, "file": fd + "/" + os.path.basename(src)})
    proj = {
        "title": name, "width": 1920, "height": 1080, "fps": 30, "setup": {"step": 1},
        "fonts": fonts,
        "palettes": DEFAULT_PALETTES,
        "sections": [{"t": 0, "palette": 0, "name": t("开头")}],
        "post": {"bloom": 0.85, "chroma": 0.8, "vignette": 0.6, "grain": 0.02},
        "tracks": [], "elements": [],
    }
    # the look the setup page starts a song with (漫画块), and that look's finish; the looks live in web/schema.js LOOKS
    if isinstance(a.get("look"), str) and a["look"] and a["look"] != "neon":
        proj["look"] = a["look"]
    if isinstance(a.get("post"), dict):
        proj["post"].update({k: v for k, v in a["post"].items() if isinstance(v, (int, float))})
    write_text(proj_path, dump_project(proj))
    load_project(proj_path)
    set_setting("项目放在", root)
    log("new project " + proj_path)
    return {"ok": True, "path": proj_path}


SUBDIR = {"mix": "", "stem": "分轨", "image": "素材", "video": "素材", "font": "素材", "notes": "谱"}
SUBDIR_EN = {"分轨": "stems", "素材": "assets", "谱": "scores", "整首": "mix"}    # 英文界面新建的项目里这几个夹、整首用这些名字


def subdir(kind, base=None):
    """项目夹里放这类文件的子夹：夹里已经有了（中文名或英文名的）就接着用那个，没有照现在的语言起名"""
    zh = SUBDIR[kind]
    if not zh:
        return ""
    base = base or base_dir()
    for name in (zh, SUBDIR_EN[zh]):
        if os.path.isdir(os.path.join(base, name)):
            return name
    return SUBDIR_EN[zh] if i18n.lang() == "en" else zh


def dest_for(kind, filename):
    name = os.path.basename(filename)
    stem, ext = os.path.splitext(name)
    if kind == "mix":       # 整首：项目夹里已经有的（整首.* 或 mix.*）就照那个名字换掉，没有照现在的语言起名
        have = {os.path.splitext(f)[0] for f in os.listdir(base_dir())}
        stem = next((s for s in ("整首", SUBDIR_EN["整首"]) if s in have), SUBDIR_EN["整首"] if i18n.lang() == "en" else "整首")
    d = os.path.join(base_dir(), subdir(kind))
    os.makedirs(d, exist_ok=True)
    dest = os.path.join(d, stem + ext)
    k = 2
    while kind != "mix" and os.path.exists(dest):
        dest = os.path.join(d, f"{stem}_{k}{ext}")
        k += 1
    return dest


def took(kind, dest, shown):
    """What the page needs after a file landed in the project."""
    if dest in State.assets:      # a re-uploaded mix: same path, new content
        url = f"/a/{State.assets.index(dest)}"
    else:
        url = register(dest)
    name = os.path.splitext(os.path.basename(shown))[0]
    out = {"ok": True, "url": url, "orig": State.orig[State.assets.index(dest)], "name": name, "path": dest}
    if kind == "stem":
        out["role"] = role_of(name) or "other"
    return out


def import_file(kind, src):
    src = os.path.normpath(src)
    if not os.path.isfile(src):
        raise ValueError(t("文件不在：{path}", path=src))
    if src.lower().startswith(base_dir().lower() + os.sep):
        return took(kind, src, src)          # 选的就是项目夹里已有的文件：直接用，不再拷一份 _2
    dest = dest_for(kind, src)
    if os.path.normcase(src) != os.path.normcase(dest):
        shutil.copy2(src, dest)
    return took(kind, dest, src)


def import_folder(src):
    files = sorted(f for f in os.listdir(src) if f.lower().endswith(AUDIO_EXT))
    return [import_file("stem", os.path.join(src, f)) for f in files]


# ---------------------------------------------------------------- what a stem is (from its name), defaults for a new song

ROLES = [
    ("kick", ["底鼓", "kick", "bd", "bassdrum", "bass drum"]),
    ("snare", ["军鼓", "snare", "sd", "rim"]),
    ("clap", ["拍手", "clap"]),
    ("hat", ["踩镲", "镲", "hat", "hh", "cymbal", "ride", "crash", "shaker", "沙锤", "perc"]),
    ("sub", ["808", "超低", "sub"]),
    ("bass", ["贝斯", "bass", "低音"]),
    ("guitar", ["吉他", "guitar", "gtr", "失真"]),
    ("shout", ["喊", "shout", "scream"]),
    ("vocal", ["主唱", "vocal", "vox", "人声", "唱", "voice"]),
    ("chorus", ["和声", "chorus", "harmony", "backing", "bgv"]),
    ("pad", ["铺底", "pad", "弦乐", "string", "长和弦", "atmos", "氛围"]),
    ("keys", ["钢琴", "piano", "电钢", "rhodes", "keys", "和弦", "chord", "organ", "风琴"]),
    ("lead", ["八音盒", "钟琴", "glock", "bell", "旋律", "melody", "lead", "arp", "琶音", "pluck", "synth", "笛", "flute"]),
    ("hit", ["重击", "impact", "hit", "boom", "riser", "fx", "效果", "sweep"]),
    ("beep", ["哔", "beep"]),
    ("heart", ["心跳", "heart"]),
    ("gear", ["发条", "clock", "tick", "钟表"]),
    ("chop", ["切碎", "chop", "glitch", "stutter"]),
]
DEFAULT_PALETTES = [
    {"bg": "#0a0412", "a": "#ff3d7f", "b": "#5ad7ff", "c": "#ffd166", "hi": "#fff4fa"},
    {"bg": "#030c16", "a": "#36d6ff", "b": "#8f7bff", "c": "#ff6fae", "hi": "#f2fbff"},
    {"bg": "#120802", "a": "#ffb627", "b": "#ff5a6a", "c": "#fff0a8", "hi": "#fffaf0"},
    {"bg": "#0a0418", "a": "#b46bff", "b": "#ff4fd8", "c": "#6fe9ff", "hi": "#fbf2ff"},
    {"bg": "#020206", "a": "#ffc4e1", "b": "#9db2ff", "c": "#ffffff", "hi": "#ffffff"},
]
# the two fonts the program carries (字体\, SIL OFL 1.1; where they come from is in 字体\说明.md):
# a new song gets its own copy in 素材\, so its folder has everything it needs on any machine
FONT_CANDIDATES = [
    ("Dela Gothic One", os.path.join(HERE, "字体", "DelaGothicOne-Regular.ttf")),
    ("RHR Heavy", os.path.join(HERE, "字体", "ResourceHanRoundedCN-Heavy.ttf")),
]


def score_tracks(path):
    """What a score file holds, for picking which part goes with a stem: one row per MIDI track (per channel when a
    track holds several) or per instrument of a score JSON. spec is what to merge into the track's "notes"."""
    import midi
    if path.lower().endswith((".mid", ".midi")):
        rows = midi.summary(path)
        for r in rows:
            r["role"] = role_of(r["trackName"])
        return {"kind": "midi", "tracks": rows}
    with open(path, encoding="utf-8-sig") as f:
        data = json.load(f)
    rows = []
    for ins in (data.get("乐器", data.get("instruments", [])) if isinstance(data, dict) else []):
        name = ins.get("名", ins.get("name", ""))
        ns = ins.get("音", ins.get("notes")) or []
        drum = str(ins.get("鼓", ins.get("drum", ""))).lower() == "true"
        rows.append({"name": name, "notes": len(ns), "lo": min((int(n[1]) for n in ns), default=None),
                     "hi": max((int(n[1]) for n in ns), default=None), "drum": drum, "role": role_of(name),
                     "spec": {"instrument": name}})
        if drum:
            rows[-1]["pitches"] = sorted({int(n[1]) for n in ns})
    if not rows and isinstance(data, list):
        rows.append({"name": os.path.splitext(os.path.basename(path))[0], "notes": len(data),
                     "lo": min((int(n[1]) for n in data), default=None), "hi": max((int(n[1]) for n in data), default=None),
                     "drum": False, "role": None, "spec": {}})
    return {"kind": "json", "tracks": rows}


def role_of(name):
    low = name.lower()
    for role, words in ROLES:
        if any(w in low for w in words):
            return role
    return None


# ---------------------------------------------------------------- http

class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *a):
        pass

    def foreign(self):
        """This request is not from one of our own pages. Any web page open in any browser on this machine can send
        requests to a port on 127.0.0.1, and a domain can be re-pointed at 127.0.0.1 so that its page counts as ours
        (DNS rebinding); unchecked, such a page could have files copied, written and opened here. Our own pages always
        name this machine as the host, and wherever the browser says who is asking (Origin on a POST or a WebSocket,
        Sec-Fetch-Site on everything) it is us. A request that carries neither is from a program on this machine, not
        from a web page: the program started a second time talks to the one already running that way."""
        port = self.server.server_address[1]
        ours = (f"127.0.0.1:{port}", f"localhost:{port}")
        if (self.headers.get("Host") or "").strip().lower() not in ours:
            return True
        origin = self.headers.get("Origin")
        if origin is not None and origin.strip().lower() not in tuple("http://" + x for x in ours):
            return True
        site = self.headers.get("Sec-Fetch-Site")
        return site is not None and site.strip().lower() not in ("same-origin", "none")

    def refuse(self):
        who = str(self.headers.get("Origin") or self.headers.get("Host") or "?")[:80]
        log(f"refused {self.command} {self.path.split('?')[0][:80]} asked by {who!r}")
        try:
            n = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            n = 0
        if 0 < n <= 1 << 20:
            self.rfile.read(n)          # a small body is read and dropped so the answer arrives cleanly; a big one is cut off
        self.send_bytes(b"not for other pages", "text/plain", 403, {"Connection": "close"})

    def send_bytes(self, data, ctype, code=200, extra=None):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(data)

    def send_json(self, obj, code=200):
        self.send_bytes(json.dumps(obj, ensure_ascii=False).encode(), "application/json; charset=utf-8", code)

    def send_file(self, path):
        size = os.path.getsize(path)
        ctype = mimetypes.guess_type(path)[0] or "application/octet-stream"
        if path.endswith(".js"):
            ctype = "text/javascript"
        rng = self.headers.get("Range")
        start, end = 0, size - 1
        code = 200
        if rng:
            m = re.match(r"bytes=(\d*)-(\d*)$", rng.strip())
            if m and (m.group(1) or m.group(2)):
                if m.group(1):
                    start = int(m.group(1))
                    end = int(m.group(2)) if m.group(2) else size - 1
                else:
                    start = max(0, size - int(m.group(2)))
                end = min(end, size - 1)
                if start > end:         # asked for a part past the end of the file
                    return self.send_bytes(b"", ctype, 416, {"Content-Range": f"bytes */{size}"})
                code = 206
        length = end - start + 1
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(length))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        if code == 206:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.end_headers()
        with open(path, "rb") as f:
            f.seek(start)
            left = length
            while left > 0:
                chunk = f.read(min(1 << 20, left))
                if not chunk:
                    break
                try:
                    self.wfile.write(chunk)
                except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                    return
                left -= len(chunk)

    def take_lang(self):
        """页面每个请求都带着 cookie lang（web/i18n.js 写的）：照它说话，后台线程接着用最近一次的"""
        m = re.search(r"(?:^|;)\s*lang=(zh|en)\b", self.headers.get("Cookie") or "")
        if m:
            i18n.use(m.group(1))

    def do_GET(self):
        if self.foreign():
            return self.refuse()
        self.take_lang()
        State.seen = time.time()
        u = urllib.parse.urlparse(self.path)
        p = urllib.parse.unquote(u.path)
        if p == "/ws" and self.headers.get("Upgrade", "").lower() == "websocket":
            return self.frames_socket()
        if p in ("/", "/index.html"):
            if State.export_args:
                return self.send_file(os.path.join(WEB, "index.html"))
            return self.send_bytes(editor_page().encode("utf-8"), "text/html; charset=utf-8")
        if p == "/play":
            return self.send_file(os.path.join(WEB, "index.html"))
        if p.startswith("/web/"):
            f = os.path.normpath(os.path.join(WEB, p[5:]))
            if f.startswith(WEB + os.sep) and os.path.isfile(f):
                return self.send_file(f)
        if p == "/api/project":
            return self.send_json(State.project)
        if p == "/api/features":
            if State.features and os.path.isfile(State.features):
                return self.send_file(State.features)
            return self.send_json({"missing": True}, 404)
        if p == "/api/job":
            return self.send_json(State.export_args or {"mode": "edit", "build": BUILD, "win": State.win})
        if p == "/api/alive":     # an editor page keeps this open for as long as it is open: that is how we know one is
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            with State.lock:
                State.alive += 1
                State.met = True
            try:
                while not State.quit:
                    self.wfile.write(b": \n\n")
                    self.wfile.flush()
                    time.sleep(1.5)
            except OSError:
                pass
            finally:
                with State.lock:
                    State.alive -= 1
            return
        if p == "/api/state":
            t = {k: v for k, v in State.task.items() if k != "result"}
            out = {"path": State.proj_path, "task": t}
            if "notes" in urllib.parse.parse_qs(u.query) and State.proj_path:   # 只有编辑器刚打开时问：谱文件改过没有
                out["notesChanged"] = notes_changed()
            return self.send_json(out)
        if p == "/api/recent":
            return self.send_json(recent())
        if p == "/api/thumb":     # 只给「最近」里的项目的缩略图
            want = urllib.parse.parse_qs(u.query).get("path", [""])[0]
            if any(os.path.normcase(want) == os.path.normcase(x) for x in recent_paths()) and os.path.isfile(thumb_of(want)):
                return self.send_file(thumb_of(want))
            return self.send_bytes(b"not found", "text/plain", 404)
        if p == "/api/assets":
            return self.send_json(State.orig)
        if p == "/api/settings":
            return self.send_json({**settings(), "默认放在": default_root()})
        m = re.match(r"/a/(\d+)$", p)
        if m and int(m.group(1)) < len(State.assets):
            ap = State.assets[int(m.group(1))]
            if ap.lower().endswith(LYRIC_EXT):     # a hand-written project may point "lyrics" at an .lrc / .srt: the pages read json
                import lyrics
                return self.send_json(lyrics.read(ap))
            return self.send_file(ap)
        self.send_bytes(b"not found", "text/plain", 404)

    # Export frames come over a WebSocket: big fetch() bodies go through the browser's blob storage,
    # which fills up after ~7.5 GB (about 900 frames at 1080p) and then the uploads stall for good.
    def frames_socket(self):
        key = self.headers["Sec-WebSocket-Key"]
        accept = base64.b64encode(hashlib.sha1((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode()).digest()).decode()
        self.send_response(101)
        self.send_header("Upgrade", "websocket")
        self.send_header("Connection", "Upgrade")
        self.send_header("Sec-WebSocket-Accept", accept)
        self.end_headers()
        self.wfile.flush()
        import numpy as np
        msg = bytearray()
        while True:
            head = self.rfile.read(2)
            if len(head) < 2:
                break
            fin, op, n = head[0] & 0x80, head[0] & 0x0F, head[1] & 0x7F
            if n == 126:
                n = int.from_bytes(self.rfile.read(2), "big")
            elif n == 127:
                n = int.from_bytes(self.rfile.read(8), "big")
            mask = self.rfile.read(4) if head[1] & 0x80 else None
            data = self.rfile.read(n)
            if mask:
                m = np.frombuffer(mask * ((n + 3) // 4), np.uint8)[:n]
                data = (np.frombuffer(data, np.uint8) ^ m).tobytes()
            if op == 8:
                self.wfile.write(b"\x88\x00")
                break
            if op == 9:
                self.wfile.write(bytes([0x8A, len(data)]) + data)
                continue
            msg += data
            State.seen = time.time()
            if not fin:
                continue
            try:
                State.ffmpeg.stdin.write(msg)
                reply = b"1"
            except Exception as e:
                log(f"ffmpeg write failed: {e}")
                reply = b"0"
            msg = bytearray()
            self.wfile.write(bytes([0x81, len(reply)]) + reply)
            self.wfile.flush()
        self.close_connection = True

    def read_body(self):
        n = int(self.headers.get("Content-Length", 0))
        buf = bytearray()
        while len(buf) < n:
            chunk = self.rfile.read(n - len(buf))
            if not chunk:
                break
            buf += chunk
        return bytes(buf)

    def do_POST(self):
        if self.foreign():
            return self.refuse()
        self.take_lang()
        State.seen = time.time()
        u = urllib.parse.urlparse(self.path)
        q = urllib.parse.parse_qs(u.query)
        if u.path == "/api/upload":     # a dropped file: stream it to disk, don't hold it in memory
            try:
                return self.send_json(self.upload(q["kind"][0], q["name"][0]))
            except Exception as e:
                log(f"upload failed: {e}")
                return self.send_json({"ok": False, "error": str(e)}, 500)
        body = self.read_body()
        try:
            return self.post(u.path, q, body)
        except Exception as e:
            log(f"{u.path} failed: {e}")
            return self.send_json({"ok": False, "error": str(e)}, 500)

    def upload(self, kind, name):
        dest = dest_for(kind, name)
        n = int(self.headers.get("Content-Length", 0))
        tmp = dest + ".传到一半"
        with open(tmp, "wb") as f:
            left = n
            while left > 0:
                chunk = self.rfile.read(min(1 << 20, left))
                if not chunk:
                    break
                f.write(chunk)
                left -= len(chunk)
        if left:
            raise ValueError(t("没传完（传到一半的留在 {path}）", path=tmp))
        os.replace(tmp, dest)
        log(f"uploaded {kind} {dest} ({n / 1e6:.1f} MB)")
        return took(kind, dest, name)

    def post(self, path, q, body):
        if path == "/api/log":
            log("[page] " + body.decode("utf-8", "replace"))
            return self.send_json({"ok": True})
        # ---- job mode (export / shots)
        if path == "/api/export/begin":
            start_ffmpeg(json.loads(body))
            return self.send_json({"ok": True})
        if path == "/api/export/end":
            rc = finish_ffmpeg()
            self.send_json({"ok": rc == 0, "rc": rc})
            State.result["rc"] = rc
            State.done.set()
            return
        if path == "/api/shot":
            save_shot(body, int(q["w"][0]), int(q["h"][0]), q["name"][0])
            return self.send_json({"ok": True})
        if path == "/api/thumb":
            save_thumb(body)
            return self.send_json({"ok": True})
        if path == "/api/done":
            State.result.update(json.loads(body or b"{}"))
            State.done.set()
            return self.send_json({"ok": True})
        # ---- editor
        a = json.loads(body or b"{}")
        if path == "/api/settings":     # 页面上只写界面颜色、语言；项目放在哪是新建一首时记的
            if "lang" in a:
                if a["lang"] not in ("zh", "en"):
                    return self.send_json({"ok": False, "error": t("语言只能是 zh 或 en")}, 400)
                set_setting("lang", a["lang"])
                i18n.use(a["lang"])
            if "界面" in a or "lang" not in a:
                v = a.get("界面")
                if not (isinstance(v, str) and THEME_ID.fullmatch(v)):
                    return self.send_json({"ok": False, "error": t("界面颜色的名字不对")}, 400)
                set_setting("界面", v)
            return self.send_json({"ok": True})
        if path == "/api/save":
            return self.send_json(save_project(a))
        if path == "/api/analyze":
            return self.send_json({"ok": run_task("analyze", do_analyze)})
        if path == "/api/open":
            load_project(a["path"])
            return self.send_json({"ok": True})
        if path == "/api/quit":   # a newer build of the program starting up asks the one still running to stop
            State.quit = True
            return self.send_json({"ok": True})
        if path == "/api/recent/remove":
            forget(a["path"])
            return self.send_json({"ok": True})
        if path == "/api/pick":
            start = a.get("start") or (base_dir() if State.proj_path else "")
            return self.send_json({"path": pick(a.get("kind", ""), start, a.get("name", ""))})
        if path == "/api/asset":
            p = os.path.normpath(a["path"])
            if not os.path.isfile(p):
                return self.send_json({"ok": False, "error": t("文件不在：{path}", path=p)})
            url = register(p)
            return self.send_json({"ok": True, "url": url, "orig": State.orig[State.assets.index(p)]})
        if path == "/api/lyrics/import":
            import lyrics
            return self.send_json({"ok": True, "lines": lyrics.read(a["path"])})
        if path == "/api/lyrics/parse":
            import lyrics          # a dropped file comes as its bytes (b64): only the server can tell GBK, Shift-JIS and the rest apart
            text = lyrics.decode(base64.b64decode(a["b64"])) if a.get("b64") else a.get("text", "")
            return self.send_json({"ok": True, "lines": lyrics.parse(text, os.path.splitext(a.get("name", ""))[1].lower())})
        if path == "/api/setup/new":
            return self.send_json(setup_new(a))
        if path == "/api/demo":         # 首页「先看个示例」; the page watches the task, then loads the editor
            return self.send_json({"ok": run_task("demo", do_demo)})
        if path == "/api/import":
            if a["kind"] == "stems-folder":
                return self.send_json({"ok": True, "files": import_folder(a["path"])})
            return self.send_json(import_file(a["kind"], a["path"]))
        if path == "/api/score":
            p = asset_path(a["path"]) or os.path.normpath(a["path"])
            if not os.path.isfile(p):
                return self.send_json({"ok": False, "error": t("文件不在：{path}", path=p)})
            return self.send_json({"ok": True, **score_tracks(p)})
        if path == "/api/role":
            return self.send_json({"role": role_of(a.get("name", "")) or "other"})
        if path == "/api/roles":
            return self.send_json({n: role_of(n) or "other" for n in a.get("names", [])})
        if path == "/api/export/start":
            if State.task.get("running"):
                return self.send_json({"ok": False, "error": t("还有一件在做")})
            start_export(a)
            return self.send_json({"ok": True})
        if path == "/api/export/stop":
            stop_export()
            return self.send_json({"ok": True})
        if path == "/api/reveal":       # 「打开所在文件夹」: a file or folder that is there, nothing else Explorer would take (a link, a program)
            target = os.path.normpath(a["path"])
            if os.path.isfile(target):
                subprocess.Popen(f'explorer /select,"{target}"')
            elif os.path.isdir(target):
                subprocess.Popen(f'explorer "{target}"')
            else:
                return self.send_json({"ok": False, "error": t("找不到：{path}", path=target)}, 400)
            return self.send_json({"ok": True})
        if path == "/api/openfile":     # 「播放」: only a film this run has exported, never whatever file a request names
            target = os.path.normcase(os.path.normpath(a["path"]))
            if target not in State.made or not os.path.isfile(target):
                return self.send_json({"ok": False, "error": t("只能播放这回出好的片子")}, 400)
            os.startfile(target)
            return self.send_json({"ok": True})
        self.send_bytes(b"not found", "text/plain", 404)


class QuietServer(ThreadingHTTPServer):
    daemon_threads = True
    # On Windows, SO_REUSEADDR (what HTTPServer sets) lets a second program bind a port that is already being listened on,
    # and the two then share its connections at random: an export next to the open editor, or two exports at once,
    # would draw into each other. There the port is bound for this program alone, so a second bind fails instead.
    allow_reuse_address = os.name != "nt"

    def server_bind(self):
        if os.name == "nt":
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()

    def handle_error(self, request, client_address):
        if isinstance(sys.exc_info()[1], (ConnectionResetError, ConnectionAbortedError, BrokenPipeError)):
            return
        super().handle_error(request, client_address)


# The AAC encoder puts 1024 samples of its own in front of the sound. An MP4 normally hides them with an edit list,
# but players that ignore edit lists (YouTube is one) then play the sound 21 ms late at 48 kHz. So the films carry
# no edit list (for the B-frames' delay either: negative_cts_offsets) and make up for those samples themselves: when
# the first 1024 samples of the stretch are silent they are cut off; when they are not (a stretch from the middle
# of a song, a song that starts at once), the first frame is held a little longer and the sound starts later by the
# rest of that time, so the film is a frame (two at 60 fps) longer than the stretch.
AAC_DELAY = 1024
QUIET = 10 ** (-60 / 20)      # "silent": peak at most -60 dBFS


def lead_is_quiet(audio, t0):
    """Whether the first AAC_DELAY samples of the audio from t0 on, at 48 kHz, stay at or below QUIET."""
    r = subprocess.run(["ffmpeg", "-v", "error", "-ss", f"{t0:.4f}", "-t", "0.1", "-i", audio,
                        "-af", f"aresample=48000,atrim=end_sample={AAC_DELAY}", "-c:a", "pcm_f32le", "-f", "f32le", "-"],
                       capture_output=True, creationflags=NO_WINDOW)
    if r.returncode != 0:
        return False
    return max(map(abs, array.array("f", r.stdout[:len(r.stdout) // 4 * 4])), default=0.0) <= QUIET


def lead_hold(fps):
    """How many frames to hold the first one for, and by how many samples to delay the sound, so that the sound
    (behind the encoder's AAC_DELAY samples) starts together with the stretch's own first frame."""
    n = math.ceil(AAC_DELAY * fps / 48000)
    return n, round(n * 48000 / fps) - AAC_DELAY


def start_ffmpeg(a):
    out = State.export_args["out"]
    w, h, fps = a["w"], a["h"], a["fps"]
    t0, t1 = a["from"], a["to"]
    audio = asset_path(State.project["audio"])
    # a project may end before its song does ("end": seconds): the sound fades over the last "endFade" seconds of the
    # film. A stretch that stops anywhere else is cut as it is
    end, fade = State.project.get("end"), State.project.get("endFade") or 0
    out_ = f",afade=t=out:st={t1 - t0 - fade:.4f}:d={fade}" if end and fade > 0 and abs(t1 - end) < 1.5 / fps else ""
    if lead_is_quiet(audio, t0):
        hold, af, lead = 0, f"aresample=48000{out_},atrim=start_sample={AAC_DELAY}", f"first {AAC_DELAY} samples cut"
    else:
        hold, delay = lead_hold(fps)
        af, lead = f"aresample=48000{out_},adelay={delay}S:all=1", f"hold first frame +{hold}"
    # the sound starts AAC_DELAY samples in, where it plays in the film: the encoder's samples then sit at 0 and not
    # before it, and -shortest ends the picture where the sound really ends, as it did with an edit list
    af += f",asetpts=PTS-STARTPTS+{AAC_DELAY}/SR/TB"
    cmd = ["ffmpeg", "-y", "-v", "error",
           "-f", "rawvideo", "-pix_fmt", "rgba", "-s", f"{w}x{h}", "-framerate", str(fps), "-i", "-",
           "-ss", f"{t0:.4f}", "-t", f"{t1 - t0:.4f}", "-i", audio,
           "-map", "0:v", "-map", "1:a",
           "-vf", "vflip,scale=out_color_matrix=bt709:out_range=tv:flags=bicubic+accurate_rnd+full_chroma_int,format=yuv420p,"
           "setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv" + (f",tpad=start={hold}:start_mode=clone" if hold else ""),
           "-af", af,
           "-c:v", "libx264", "-preset", "slow", "-crf", "17",
           "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709", "-color_range", "tv",
           # never mid/side stereo: ffmpeg 9.1, left to choose, spoils what is wide in the sound (left minus right);
           # 9.0 does not need this, and is fine with it
           "-c:a", "aac", "-aac_ms", "0", "-b:a", "320k", "-ar", "48000", "-shortest",
           "-movflags", "+faststart+negative_cts_offsets", "-use_editlist", "0", "-f", "mp4", out]
    log(f"export {w}x{h}@{fps} {t0:.2f}-{t1:.2f}s, {lead} -> {out}")
    State.ffmpeg = subprocess.Popen(cmd, stdin=subprocess.PIPE, creationflags=NO_WINDOW)
    State.begun = True


def set_half_aside():
    """An export that failed on the way leaves half a film that plays like a whole one: say so in its name."""
    if State.ffmpeg and State.ffmpeg.poll() is None:
        finish_ffmpeg()
    out = State.export_args["out"]
    half = os.path.splitext(out)[0] + ".未完成.mp4"
    if not out.endswith(".未完成.mp4") and os.path.isfile(out):
        os.replace(out, half)
        log(f"what there is of it: {half}")


def finish_ffmpeg():
    if not State.ffmpeg:
        return -1
    State.ffmpeg.stdin.close()
    rc = State.ffmpeg.wait()
    log(f"ffmpeg finished rc={rc}")
    return rc


def save_shot(raw, w, h, name):
    from PIL import Image
    im = Image.frombytes("RGBA", (w, h), raw).transpose(Image.FLIP_TOP_BOTTOM).convert("RGB")
    os.makedirs(State.shots_dir, exist_ok=True)
    path = os.path.join(State.shots_dir, name + ".png")
    im.save(path)
    log("shot " + path)


def browsers():
    """Where Edge or Chrome may be, Edge first: the usual folders on whichever drive Windows is on, a Chrome installed
    for one person only (%LOCALAPPDATA%), then wherever the registry says they were installed."""
    out = []
    bases = [os.environ.get(k) for k in ("ProgramFiles(x86)", "ProgramFiles", "ProgramW6432", "LOCALAPPDATA")]
    for rel in (r"Microsoft\Edge\Application\msedge.exe", r"Google\Chrome\Application\chrome.exe"):
        out += [os.path.join(b, rel) for b in bases if b]
    try:
        import winreg
        for exe in ("msedge.exe", "chrome.exe"):
            for hive in (winreg.HKEY_LOCAL_MACHINE, winreg.HKEY_CURRENT_USER):
                try:
                    out.append(winreg.QueryValue(hive, r"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths" + "\\" + exe))
                except OSError:
                    pass
    except ImportError:
        pass
    return out


def find_browser():
    for b in browsers():
        if b and os.path.isfile(b):
            return b
    fail(t("找不到 Edge 或 Chrome：窗口和出视频都要用它来画。装上其中一个再打开。"))


def fail(msg):
    """Stop with a message the person will see: without a console, in a box."""
    if sys.__stdout__ is None and os.name == "nt":
        import ctypes
        ctypes.windll.user32.MessageBoxW(None, msg, t("声声入画"), 0x10)
    raise SystemExit(msg)


def running(port):
    """Our own editor already answering on this port: what it says of itself (build: "" from before builds were told
    apart; win: the process of its window), or None."""
    import urllib.request
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/job", timeout=2) as r:
            job = json.loads(r.read())
            return {"build": "", **job} if job.get("mode") == "edit" else None
    except Exception:
        return None


def app_window(url, devtools=None):
    """The editor in a window of its own: an Edge/Chrome app window (no address bar) on a browser profile kept for
    this program, so the window's process is not shared with the person's browsing and ends when the window closes.
    devtools: a port the window's browser also listens on, for a test to look into the page."""
    prof = os.path.join(LOCAL, "窗口")
    os.makedirs(prof, exist_ok=True)
    return subprocess.Popen([find_browser(), f"--app={url}", f"--user-data-dir={prof}", "--window-size=1680,1000",
                             "--disable-background-mode"] + PRIVATE + FAST_GPU
                            + ([f"--remote-debugging-port={devtools}"] if devtools else []), env=browser_env())


def front(pid):
    """Bring the window of process pid forward (the program started again while it is open). False: none found."""
    if os.name != "nt" or not pid:
        return False
    import ctypes
    from ctypes import wintypes
    u = ctypes.windll.user32
    found = []

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def each(hwnd, _):
        owner = wintypes.DWORD()
        u.GetWindowThreadProcessId(hwnd, ctypes.byref(owner))
        if owner.value == pid and u.IsWindowVisible(hwnd) and u.GetWindowTextLengthW(hwnd):
            found.append(hwnd)
        return True
    u.EnumWindows(each, 0)
    for hwnd in found[:1]:
        if u.IsIconic(hwnd):
            u.ShowWindow(hwnd, 9)       # minimized: put it back
        u.SetForegroundWindow(hwnd)
    return bool(found)


def adopt_old_home():
    """Before it had its name the program was called 分轨可视化 and kept this machine's things in a folder of that
    name. Whoever used it then keeps their recent projects and settings: the folder is renamed, once. If it cannot be
    (the old program still running and holding it), the two small files that matter are copied over instead."""
    old = os.path.join(os.path.dirname(LOCAL), "分轨可视化")
    if not PACKED or os.path.exists(LOCAL) or not os.path.isdir(old):
        return
    try:
        os.rename(old, LOCAL)
    except OSError:
        os.makedirs(LOCAL, exist_ok=True)
        for n in ("最近.json", "设置.json"):
            try:
                shutil.copyfile(os.path.join(old, n), os.path.join(LOCAL, n))
            except OSError:
                pass


def setup_output():
    """With no console (the packed program) what would be printed goes to a file, the last run kept beside it."""
    if sys.stdout is not None and sys.stderr is not None:
        sys.stdout.reconfigure(encoding="utf-8")
        return
    os.makedirs(LOCAL, exist_ok=True)
    path = os.path.join(LOCAL, "运行记录.txt")
    try:
        if os.path.isfile(path):
            os.replace(path, os.path.join(LOCAL, "运行记录_上一回.txt"))
    except OSError:
        pass
    f = open(path, "a", encoding="utf-8", buffering=1)
    sys.stdout = sys.stdout or f
    sys.stderr = sys.stderr or f


class Leash:
    """The headless browser and everything it starts, ended together. The msedge.exe we launch may only start the real
    browser and leave (Edge 159.0.4402.72 does): ending our process and its children then finds nobody, and the real one
    stays, holding a gigabyte of graphics memory per run until WebGL loses its device. On Windows the process goes into
    a job object before it runs a single instruction, whatever it starts lands in the same job, and ending the job ends
    them all (so does this program going away)."""

    def __init__(self, cmd):
        self.job = None
        if os.name != "nt":
            self.proc = subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env=browser_env())
            return
        import ctypes
        from ctypes import wintypes as w

        class Basic(ctypes.Structure):
            _fields_ = [("a", w.LARGE_INTEGER), ("b", w.LARGE_INTEGER), ("LimitFlags", w.DWORD), ("c", ctypes.c_size_t), ("d", ctypes.c_size_t),
                        ("e", w.DWORD), ("f", ctypes.c_size_t), ("g", w.DWORD), ("h", w.DWORD)]

        class Extended(ctypes.Structure):
            _fields_ = [("basic", Basic), ("io", ctypes.c_ulonglong * 6), ("m", ctypes.c_size_t * 4)]

        k = self.k = ctypes.WinDLL("kernel32", use_last_error=True)
        k.CreateJobObjectW.restype = w.HANDLE
        k.CreateJobObjectW.argtypes = [ctypes.c_void_p, w.LPCWSTR]
        k.SetInformationJobObject.argtypes = [w.HANDLE, ctypes.c_int, ctypes.c_void_p, w.DWORD]
        k.AssignProcessToJobObject.argtypes = [w.HANDLE, w.HANDLE]
        k.TerminateJobObject.argtypes = [w.HANDLE, w.UINT]
        k.CloseHandle.argtypes = [w.HANDLE]
        info = Extended()
        info.basic.LimitFlags = 0x2000          # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        self.job = k.CreateJobObjectW(None, None)
        k.SetInformationJobObject(self.job, 9, ctypes.byref(info), ctypes.sizeof(info))
        self.proc = subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env=browser_env(),
                                     creationflags=0x4)     # CREATE_SUSPENDED
        h = int(self.proc._handle)
        k.AssignProcessToJobObject(self.job, h)
        ctypes.WinDLL("ntdll").NtResumeProcess(w.HANDLE(h))

    def end(self):
        if self.job:
            self.k.TerminateJobObject(self.job, 1)
            self.k.CloseHandle(self.job)
            self.job = None
        else:
            self.proc.kill()
        try:
            self.proc.wait(10)
        except subprocess.TimeoutExpired:
            self.proc.kill()


# Now and then the headless browser never gets going, or stops drawing halfway, and says nothing: if the page has
# sent nothing for `stall` seconds, close the whole browser and start again (an export starts over from frame 0).
def run_headless(port, timeout, stall=120, tries=3):
    end = time.time() + timeout
    for n in range(1, tries + 1):
        State.done.clear()
        State.seen = time.time()
        stuck = False
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as prof:
            cmd = [find_browser(), "--headless=new", "--mute-audio"] + PRIVATE + FAST_GPU + [
                   "--ignore-gpu-blocklist", "--use-angle=d3d11", "--enable-gpu-rasterization",
                   "--autoplay-policy=no-user-gesture-required", "--disable-background-timer-throttling",
                   "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows",
                   "--window-size=1920,1080", f"--user-data-dir={prof}", f"http://127.0.0.1:{port}/"]
            browser = Leash(cmd)
            while not State.done.wait(1):
                if time.time() > end:
                    break
                if time.time() - State.seen > stall:
                    stuck = True
                    break
            browser.end()
            time.sleep(1)
        if State.done.is_set():
            return True
        if not stuck:
            return False
        log(f"page silent for {stall:.0f}s, " + (f"restarting the browser ({n}/{tries - 1})" if n < tries else "giving up"))
        if State.ffmpeg:
            try:
                State.ffmpeg.kill()
                State.ffmpeg.wait(10)
            except Exception:
                pass
            State.ffmpeg = None
    return False


def main():
    if len(sys.argv) >= 6 and sys.argv[1] == "--pick":      # a file dialog for the editor: answer into the file named last
        with open(sys.argv[5], "w", encoding="utf-8") as f:
            f.write(pick_dialog(*sys.argv[2:5]))
        return
    adopt_old_home()
    if "STEMSCAPE_LANG" not in os.environ:     # 另开的子进程照开它的那头；自己开起来的照设置（没设过的看 Windows，见 i18n._system）
        i18n.use(settings().get("lang"))
    setup_output()
    ap = argparse.ArgumentParser()
    ap.add_argument("project", nargs="?")
    ap.add_argument("--port", type=int, help="default: 8812 for the editor, any free port for --export / --shots")
    ap.add_argument("--open", action="store_true")
    ap.add_argument("--app", action="store_true", help="a window of its own; quit when it is closed")
    ap.add_argument("--devtools", type=int, help=argparse.SUPPRESS)     # for tests: see app_window
    ap.add_argument("--nowin", action="store_true", help=argparse.SUPPRESS)    # for tests: the packed program serving with no window
    ap.add_argument("--export")
    ap.add_argument("--from", dest="t0", type=float)
    ap.add_argument("--to", dest="t1", type=float)
    ap.add_argument("--fps", type=float)
    ap.add_argument("--shots")
    ap.add_argument("--out")
    ap.add_argument("--timeout", type=float, default=3600)
    ap.add_argument("--stall", type=float, default=120, help="restart the browser when the page is silent this long")
    a = ap.parse_args()

    editing = not (a.export or a.shots)
    if a.port is None:
        a.port = 8812 if editing else 0     # exports and shots keep off the editor's port, so several can run at once
    app = editing and (a.app or PACKED) and not a.nowin
    there = running(a.port) if editing else None
    if there is not None and app and there["build"] != BUILD:
        # an older build (or a copy run from source) is still running: ask it to stop and take its place
        import urllib.request
        try:
            urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{a.port}/api/quit", b"{}", {"Content-Type": "application/json"}), timeout=5).read()
            for _ in range(40):
                time.sleep(0.25)
                there = running(a.port)
                if there is None:
                    break
        except Exception:
            pass                    # it does not know how to stop (from before this): use it as it is
    if there is not None:
        # already running (double-clicked twice): switch it to this project and open another window
        url = f"http://127.0.0.1:{a.port}/"
        if a.project:
            import urllib.request
            req = urllib.request.Request(url + "api/open", json.dumps({"path": os.path.abspath(a.project)}).encode(), {"Content-Type": "application/json"})
            urllib.request.urlopen(req, timeout=10).read()
        print(t("已经开着了：{url}", url=url), flush=True)
        if app:
            # its window comes forward; another one only for a project asked for by name, or when none can be found
            if a.project or not front(there.get("win")):
                app_window(url, a.devtools)
        elif a.open:
            subprocess.Popen([find_browser(), f"--app={url}", "--window-size=1680,1000"])
        return
    if not a.project and editing:
        last = next((r["path"] for r in recent() if r["ok"]), None)
        if last:
            a.project = last
    if a.project:
        load_project(a.project, keep_recent=editing)
    if a.export or a.shots:
        if not a.project:
            raise SystemExit("--export / --shots need a project")
        if not os.path.isfile(State.features):
            import analyze
            analyze.analyze(State.proj_path)
    if a.export:
        State.export_args = {"mode": "export", "out": os.path.abspath(a.export), "from": a.t0, "to": a.t1, "fps": a.fps}
    elif a.shots:
        State.shots_dir = os.path.abspath(a.out or os.path.join(base_dir(), "shots"))
        State.export_args = {"mode": "shots", "times": [float(x) for x in a.shots.split(",")]}

    try:
        httpd = QuietServer(("127.0.0.1", a.port), Handler)
    except OSError:
        if not app:
            raise
        httpd = QuietServer(("127.0.0.1", 0), Handler)      # something else has the usual port: any free one will do
    port = httpd.server_address[1]
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    if not State.export_args:
        url = f"http://127.0.0.1:{port}/"
        print(t("声声入画开好了：{url}", url=url) + ("" if app else t("  （关掉这个窗口就停）")), flush=True)
        win = None
        if app:
            win = app_window(url, a.devtools)
            State.win = win.pid
        elif a.open:
            subprocess.Popen([find_browser(), f"--app={url}", "--window-size=1680,1000"])
        # With its own window the program is over when the window is: the browser process we started has ended and
        # no editor page is connected any more (both: a page that lost its connection while the window is still open
        # must not stop us, nor must a browser that handed our window to one already running and left at once).
        # Counted in ticks, not clock time, so a computer waking from sleep does not look like a long silence.
        quiet = ticks = 0
        try:
            while not State.quit:
                time.sleep(1)
                ticks += 1
                if win is None:
                    continue
                gone = win.poll() is not None and State.alive == 0 and (State.met or ticks > 30)
                quiet = quiet + 1 if gone else 0
                if quiet >= 3:
                    break
        except KeyboardInterrupt:
            pass
        stop_export()
        log("quit")
        return
    t0 = time.time()
    ok = run_headless(port, a.timeout, a.stall)
    httpd.shutdown()
    good = ok and State.result.get("rc", 0) == 0 and not State.result.get("error")
    if a.export and not good and State.begun:
        set_half_aside()
    print(f"{'done' if ok else 'TIMEOUT'} in {time.time() - t0:.0f}s", State.result, flush=True)
    sys.exit(0 if good else 1)


if __name__ == "__main__":
    main()
