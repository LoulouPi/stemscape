# SPDX-License-Identifier: GPL-3.0-or-later
"""打包.py — put the program and all it needs into one folder that runs on its own (Windows).

    python 打包.py                              -> 发行\\声声入画\\声声入画.exe (+ app\\, runtime\\)
    python 打包.py --ffmpeg D:\\x\\ffmpeg.exe     which ffmpeg travels with it (default: ffmpeg\\ffmpeg.exe here, then PATH)
    python 打包.py --zip --tag v1.0.1           also 发行\\Stemscape_Windows_v1.0.1.zip, the thing to hand out
                                                (a plain-letters name: a release page changes any other character in a
                                                file name; without --tag the name carries the UTC date)

Run it with a Python from python.org that has numpy and Pillow (a venv made from one will do): that Python is the
one that travels with the program.

    声声入画.exe   a small starter (启动器.cs, built here with the C# compiler every Windows has): it starts
                     runtime\\pythonw.exe app\\server.py with whatever it was given, and leaves
    runtime\\        that Python as python.org ships it (the very same files, so they keep the Python Software
                     Foundation's signature), its library zipped the way the "embeddable" download has it,
                     plus numpy and Pillow
    app\\            the program: server.py, analyze.py, midi.py, lyrics.py, i18n.py, web\\, 字体\\, 示例\\, ffmpeg\\ffmpeg.exe, 版本.txt
    LICENSE          this program's licence (GPL 3 or later); 第三方许可.md: what the things it carries are under.
                     ffmpeg's own licence and build notes (which say where its source is) sit beside ffmpeg.exe.

Nothing else needs installing, only Edge or Chrome (for the window and for drawing the video), which Windows has.
No console window. What belongs to one machine (recent projects, settings, the window's browser profile, the notes
file) lives in %LOCALAPPDATA%\\声声入画, so a new build can replace the whole folder.

Not one exe made by PyInstaller, on purpose: Windows Defender now and then takes such an exe for a trojan and
removes it together with the shortcuts that point at it, and its "controlled folder access" blocks it the moment
it shows a file dialog. Here the process that does the work is python.org's own pythonw.exe, which both know.

What goes out carries one time, in UTC, whatever the clock and time zone of the machine it is built on: 版本.txt, and
the time of every file inside the zip and inside the library zip. It is the moment of the build, or SOURCE_DATE_EPOCH
when that is set (the usual way to build a release again just as it was).

Nothing is deleted here: the build before this one is moved aside to 发行\\旧_<time>; throw those away yourself.
"""
import argparse
import glob
import hashlib
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = "声声入画"
OUT = os.path.join(HERE, "发行")
VER = f"{sys.version_info.major}{sys.version_info.minor}"       # 314
# parts of Python's own library the program has no use for (tests, IDLE, pip's installer, ...)
LIB_SKIP = {"site-packages", "test", "idlelib", "turtledemo", "ensurepip", "venv", "pydoc_data", "__pycache__", "__phello__"}
PROGRAM = ["server.py", "analyze.py", "midi.py", "lyrics.py", "i18n.py"]
DEMO = ["造示例.py", "铃儿响叮当.py"]      # from 示例\: the demo song (铃儿响叮当.py borrows its instruments from 造示例.py)
LEGAL = ["LICENSE", "第三方许可.md"]      # beside 声声入画.exe
# the one time everything that goes out carries, in UTC (see the top of this file)
STAMP = time.gmtime(int(os.environ.get("SOURCE_DATE_EPOCH") or time.time()))


class LibZip(zipfile.PyZipFile):
    """Python's library, compiled: every file in it with the build's one time instead of this machine's clock."""

    def write(self, filename, arcname=None, compress_type=None, compresslevel=None):
        zi = zipfile.ZipInfo.from_file(filename, arcname)
        zi.date_time, zi.compress_type = STAMP[:6], self.compression
        with open(filename, "rb") as f:
            self.writestr(zi, f.read())


def pack_zip(folder, to):
    """The folder as one zip, folders and files alike with the build's one time instead of this machine's clock."""
    top = os.path.dirname(folder)
    with zipfile.ZipFile(to, "w", zipfile.ZIP_DEFLATED) as z:
        for d, ds, fs in os.walk(folder):
            ds.sort()
            for p in [d] + [os.path.join(d, f) for f in sorted(fs)]:
                zi = zipfile.ZipInfo.from_file(p, os.path.relpath(p, top))
                zi.date_time = STAMP[:6]
                if zi.is_dir():
                    z.writestr(zi, b"")
                else:
                    zi.compress_type = zipfile.ZIP_DEFLATED
                    with open(p, "rb") as f:
                        z.writestr(zi, f.read())
    return to


def find_ffmpeg(given):
    for p in (given, os.path.join(HERE, "ffmpeg", "ffmpeg.exe"), shutil.which("ffmpeg")):
        if p and os.path.isfile(p):
            return os.path.realpath(p)
    raise SystemExit("找不到 ffmpeg.exe：装一个（winget install Gyan.FFmpeg），或者用 --ffmpeg 指给我。")


def in_use(folder):
    """The packed program still running from this folder: its programs cannot be opened for writing."""
    for f in [os.path.join(folder, NAME + ".exe"), os.path.join(folder, "runtime", "pythonw.exe")]:
        if os.path.isfile(f):
            try:
                with open(f, "ab"):
                    pass
            except OSError:
                return True
    return False


def size_mb(folder):
    return sum(os.path.getsize(os.path.join(d, f)) for d, _, fs in os.walk(folder) for f in fs) / 1e6


def no_cache(d, names):
    return [n for n in names if n == "__pycache__"]


def runtime(dst):
    """The Python this is run with, laid out like python.org's "embeddable" download, with numpy and Pillow."""
    base = sys.base_prefix
    need = ["pythonw.exe", "python.exe", f"python{VER}.dll"]
    if not all(os.path.isfile(os.path.join(base, n)) for n in need):
        raise SystemExit(f"{base} 不像 python.org 装的 Python（少 {'、'.join(need)} 里的）：换一个从 python.org 装的来跑。")
    try:
        import numpy
        import PIL
    except ImportError as e:
        raise SystemExit(f"这个 Python 里缺 {e.name}：pip install numpy pillow")
    os.makedirs(dst)
    for n in need + ["python3.dll", "vcruntime140.dll", "vcruntime140_1.dll", "LICENSE.txt"]:
        if os.path.isfile(os.path.join(base, n)):
            shutil.copy2(os.path.join(base, n), dst)
    for f in glob.glob(os.path.join(base, "DLLs", "*")):       # the compiled parts of the library, and Tcl/Tk for the file dialog
        n = os.path.basename(f).lower()
        if n.endswith((".pyd", ".dll")) and not n.startswith(("_test", "_ctypes_test", "xxlimited")):
            shutil.copy2(f, dst)
    for n in ("tcl8", "tcl8.6", "tk8.6"):
        shutil.copytree(os.path.join(base, "tcl", n), os.path.join(dst, "tcl", n), ignore=shutil.ignore_patterns("demos"))
    lib = os.path.join(base, "Lib")
    with LibZip(os.path.join(dst, f"python{VER}.zip"), "w", zipfile.ZIP_DEFLATED) as z:      # compiled, no sources
        for n in sorted(os.listdir(lib)):
            p = os.path.join(lib, n)
            if n in LIB_SKIP:
                continue
            if n.endswith(".py") or os.path.isfile(os.path.join(p, "__init__.py")):
                z.writepy(p, filterfunc=lambda q: os.path.basename(q) not in ("test", "tests", "idle_test"))
    with open(os.path.join(dst, f"python{VER}._pth"), "w", encoding="utf-8") as f:       # only these; nothing from the machine's own Python
        f.write(f"python{VER}.zip\n.\nLib\\site-packages\n")
    sp = os.path.join(dst, "Lib", "site-packages")
    for mod in (numpy, PIL):
        src = os.path.dirname(mod.__file__)
        shutil.copytree(src, os.path.join(sp, os.path.basename(src)), ignore=shutil.ignore_patterns("__pycache__", "tests"))
    there = os.path.dirname(os.path.dirname(numpy.__file__))
    for d in glob.glob(os.path.join(there, "*.libs")) + glob.glob(os.path.join(there, "numpy-*.dist-info")) + glob.glob(os.path.join(there, "pillow-*.dist-info")):
        if os.path.basename(d).split(".")[0].split("-")[0].lower() in ("numpy", "pillow"):
            # not RECORD: pip's list of what it installed, with this machine's own paths in it (only pip uninstall reads it)
            shutil.copytree(d, os.path.join(sp, os.path.basename(d)), ignore=shutil.ignore_patterns("RECORD", "direct_url.json"))


def starter(dst):
    """声声入画.exe from 启动器.cs. Built once and kept (发行\\_启动器): the same file build after build, so what
    Windows has learned about it still holds; built again only when its source or the icon changes."""
    src, ico = os.path.join(HERE, "启动器.cs"), os.path.join(HERE, "web", "图标.ico")
    mark = hashlib.sha256(open(src, "rb").read() + open(ico, "rb").read()).hexdigest()
    keep = os.path.join(OUT, "_启动器")
    exe, note = os.path.join(keep, NAME + ".exe"), os.path.join(keep, "来源.txt")
    if not (os.path.isfile(exe) and os.path.isfile(note) and open(note, encoding="utf-8").read().strip() == mark):
        csc = [p for p in (os.path.join(os.environ.get("WINDIR", r"C:\Windows"), "Microsoft.NET", fw, "v4.0.30319", "csc.exe")
                           for fw in ("Framework64", "Framework")) if os.path.isfile(p)]
        if not csc:
            raise SystemExit("找不到 csc.exe（Windows 自带的 C# 编译器，在 Windows\\Microsoft.NET\\Framework64\\v4.0.30319）。")
        os.makedirs(keep, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=keep) as tmp:
            new = os.path.join(tmp, NAME + ".exe")
            r = subprocess.run([csc[0], "/nologo", "/target:winexe", "/platform:anycpu", "/optimize+", "/codepage:65001",
                                "/win32icon:" + ico, "/out:" + new, src], capture_output=True, text=True, errors="replace")
            if r.returncode or not os.path.isfile(new):
                raise SystemExit("启动器没编成：\n" + r.stdout + r.stderr)
            os.replace(new, exe)
        with open(note, "w", encoding="utf-8") as f:
            f.write(mark)
        print("启动器新编了一个", flush=True)
    shutil.copy2(exe, dst)


def program(dst, ffmpeg):
    os.makedirs(dst)
    for n in PROGRAM:
        shutil.copy2(os.path.join(HERE, n), dst)
    shutil.copytree(os.path.join(HERE, "web"), os.path.join(dst, "web"), ignore=no_cache)
    if os.path.isdir(os.path.join(HERE, "字体")):      # fonts a new song starts with
        shutil.copytree(os.path.join(HERE, "字体"), os.path.join(dst, "字体"))
    os.makedirs(os.path.join(dst, "示例"))             # the demo song of the home page: two scripts, its sound is made on the spot
    for n in DEMO:
        shutil.copy2(os.path.join(HERE, "示例", n), os.path.join(dst, "示例"))
    os.makedirs(os.path.join(dst, "ffmpeg"))
    shutil.copy2(ffmpeg, os.path.join(dst, "ffmpeg", "ffmpeg.exe"))
    # its licence and build notes go along with it (GPL 3: say next to the program where its source is)
    for names, to in ((("LICENSE", "LICENSE.txt"), "LICENSE.txt"), (("README.txt",), "README.txt")):
        got = [os.path.join(os.path.dirname(ffmpeg), n) for n in names if os.path.isfile(os.path.join(os.path.dirname(ffmpeg), n))]
        if got:
            shutil.copy2(got[0], os.path.join(dst, "ffmpeg", to))
        else:
            print(f"  注意：{os.path.dirname(ffmpeg)} 里没有 ffmpeg 的 {names[0]}，发出去之前自己补上它的许可和源码在哪", flush=True)
    r = subprocess.run(["git", "-C", HERE, "log", "-1", "--format=%h"], capture_output=True, text=True)
    with open(os.path.join(dst, "版本.txt"), "w", encoding="utf-8") as f:       # which build this is: a newer one takes over from an older one still running
        f.write(time.strftime("%Y%m%d_%H%M%S", STAMP) + (" " + r.stdout.strip() if r.returncode == 0 and r.stdout.strip() else "") + "\n")


def check(built):
    """The folder stands on its own: its Python, started with nothing of this machine's, finds everything the program imports."""
    code = ("import sys, numpy, PIL.Image, tkinter, _tkinter, ssl, sqlite3; sys.path.insert(0, sys.argv[1]); import server, analyze, midi, lyrics; "
            "assert server.PACKED and server.BUILD not in ('source', 'packed'), (server.PACKED, server.BUILD); "
            "assert not [p for p in sys.path if not p.lower().startswith(sys.argv[2].lower())], sys.path; "
            "import os, importlib.util as u; s = u.spec_from_file_location('demo_song', os.path.join(sys.argv[1], '示例', '铃儿响叮当.py')); "
            "m = u.module_from_spec(s); s.loader.exec_module(m); assert len(m.score()) == len(m.TRACKS) == 8, '示例歌排不出谱'; "
            "import tkinter as tk; r = tk.Tk(); r.withdraw(); r.destroy(); print(sys.version.split()[0], numpy.__version__, PIL.__version__, server.BUILD)")
    env = {k: v for k, v in os.environ.items() if not k.upper().startswith("PYTHON")}
    r = subprocess.run([os.path.join(built, "runtime", "python.exe"), "-B", "-c", code, os.path.join(built, "app"), built],      # -B: leave no __pycache__ in what goes out
                       capture_output=True, text=True, errors="replace", env=env, cwd=built)
    if r.returncode:
        raise SystemExit("打出来的夹子自己跑不起来：\n" + r.stdout + r.stderr)
    print("  自己跑得起来：Python、numpy、Pillow、这一版 = " + r.stdout.strip(), flush=True)
    for n in LEGAL:
        if not os.path.isfile(os.path.join(built, n)):
            raise SystemExit(f"打出来的夹里没有 {n}，不对。")
    # what goes out must not carry this machine's own folders (the user's name is in them)
    home = os.path.expanduser("~")
    marks = {v.encode(e) for v in (home, home.replace("\\", "/")) for e in ("utf-8", "utf-16-le")}
    for d, _, fs in os.walk(built):
        for f in fs:
            data = open(os.path.join(d, f), "rb").read()
            if any(m in data for m in marks):
                raise SystemExit(f"打出来的夹里 {os.path.relpath(os.path.join(d, f), built)} 写着这台电脑的用户夹（{home}），不能发出去。")
    if not os.path.isfile(os.path.join(built, "app", "web", "editor.html")):
        raise SystemExit("打出来的夹里没有 app\\web\\editor.html，不对。")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--ffmpeg")
    ap.add_argument("--zip", action="store_true")
    ap.add_argument("--tag", help="with --zip: the version that goes into the zip's name, like v1.0.1")
    a = ap.parse_args()
    if a.tag and not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9.+-]*", a.tag):
        raise SystemExit("--tag 只能是英文字母、数字和 . + -（发行页会把别的字符换掉），比如 v1.0.1。")
    ffmpeg = find_ffmpeg(a.ffmpeg)
    final = os.path.join(OUT, NAME)
    if in_use(final):
        raise SystemExit(f"{NAME} 还开着（{final}）：先关掉它的窗口再打。")
    os.makedirs(OUT, exist_ok=True)
    t = time.time()
    # put together in a scratch folder on the same drive, moved into place only when it is whole
    with tempfile.TemporaryDirectory(dir=OUT, prefix="_打包中_", ignore_cleanup_errors=True) as tmp:
        built = os.path.join(tmp, NAME)
        os.makedirs(built)
        runtime(os.path.join(built, "runtime"))
        program(os.path.join(built, "app"), ffmpeg)
        starter(os.path.join(built, NAME + ".exe"))
        for n in LEGAL:
            shutil.copy2(os.path.join(HERE, n), built)
        check(built)
        if os.path.isdir(final):
            if in_use(final):
                raise SystemExit(f"{NAME} 打的时候又开起来了：关掉它的窗口，再打一回。")
            old = os.path.join(OUT, "旧_" + time.strftime("%Y%m%d_%H%M%S"))
            os.rename(final, old)
            print(f"上一版挪到 {old}（不要了自己删）", flush=True)
        os.rename(built, final)
    print(f"打好了：{os.path.join(final, NAME + '.exe')}", flush=True)
    print(f"  整夹 {size_mb(final):.0f} MB，其中 ffmpeg {os.path.getsize(ffmpeg) / 1e6:.0f} MB（{ffmpeg}），用了 {time.time() - t:.0f} 秒", flush=True)
    if a.zip:
        z = os.path.join(OUT, "Stemscape_Windows_" + (a.tag or time.strftime("%Y%m%d", STAMP)) + ".zip")
        if os.path.exists(z):
            old = os.path.join(OUT, "旧_" + time.strftime("%Y%m%d_%H%M%S") + "_" + os.path.basename(z))
            os.rename(z, old)
            print(f"  同名的上一个压缩包挪到 {old}（不要了自己删）", flush=True)
        pack_zip(final, z)
        print(f"  压好了：{z}（{os.path.getsize(z) / 1e6:.0f} MB），里面的时间都是 {time.strftime('%Y-%m-%d %H:%M:%S', STAMP)} UTC", flush=True)


if __name__ == "__main__":
    main()
