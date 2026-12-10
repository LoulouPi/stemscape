# SPDX-License-Identifier: GPL-3.0-or-later
"""Read lyrics files into [{"t": seconds or None, "text": ..., "sub": translation (optional)}].

    import lyrics
    lyrics.read(path)              # .lrc .srt .vtt .ass .ssa .txt .json, any of the usual text encodings
    lyrics.parse(text, ext="")     # the same from text (pasted, or already decoded)
    lyrics.decode(raw_bytes)       # bytes -> str: BOM, UTF-8, else GB18030 / Big5 / Shift-JIS / Windows-1252

LRC: several time tags at the head of a line repeat it; tags inside the line (word timing, <mm:ss.xx> or
[mm:ss.xx]) are dropped; [offset:+ms] moves every line earlier by that much; [mm:ss:xx] (centiseconds after a
colon) reads like [mm:ss.xx]. Two lines at the same time are an original and its translation (the second goes
into "sub"). Subtitles (srt, vtt, ass): one cue is one line, a second text line is its translation.
Credit lines ("作词 : ...", "Composed by: ...") are left out; plain text gets no times (t: None) and loses lines
that are only a section name ([Chorus], 【副歌】).
"""
import json
import os
import re

# ---------------------------------------------------------------- bytes -> text
BOMS = ((b"\xef\xbb\xbf", "utf-8"), (b"\xff\xfe", "utf-16-le"), (b"\xfe\xff", "utf-16-be"))
LEGACY = ("gb18030", "big5", "cp932")     # tried in this order; the most readable result wins, ties go to the earlier


def _common(c):
    """How much one non-ASCII character looks like real text: +1 kana, common hanzi / kanji, CJK punctuation;
    -1 rare hanzi, half-width katakana, private use (what a wrong guess turns two bytes into)."""
    o = ord(c)
    if 0x3040 <= o <= 0x30FF or 0x3000 <= o <= 0x303F or 0xFF01 <= o <= 0xFF5E or o in (0x2026, 0x2014, 0x2018, 0x2019, 0x201C, 0x201D, 0x00B7):
        return 1
    if 0xFF61 <= o <= 0xFF9F or 0xE000 <= o <= 0xF8FF or o == 0xFFFD:
        return -1
    if 0x4E00 <= o <= 0x9FFF:
        for enc, lo, hi in (("gb2312", 0xB0, 0xD7), ("big5", 0xA4, 0xC6), ("cp932", 0x88, 0x98)):   # level-1 (frequent) characters
            try:
                b = c.encode(enc)
            except UnicodeEncodeError:
                continue
            if lo <= b[0] <= hi:
                return 1
        return -1
    return 0


def _single_byte(raw):
    """True when nearly every byte above 0x7F stands alone (Windows-1252 text: café, don’t); double-byte encodings
    put them in pairs."""
    hi = [i for i, b in enumerate(raw) if b >= 0x80]
    if not hi:
        return False
    alone = sum(1 for i in hi if (i == 0 or raw[i - 1] < 0x80) and (i + 1 == len(raw) or raw[i + 1] < 0x80))
    return alone >= 0.9 * len(hi)


def decode(raw):
    for bom, enc in BOMS:
        if raw.startswith(bom):
            return raw[len(bom):].decode(enc, "replace")
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError:
        pass
    if len(raw) >= 4 and raw.count(b"\x00") >= len(raw) // 4:      # UTF-16 without a BOM: every other byte is 0 in ASCII
        return raw.decode("utf-16-le" if raw[1::2].count(0) > raw[0::2].count(0) else "utf-16-be", "replace")
    if _single_byte(raw):
        return raw.decode("cp1252", "replace")
    best = None
    for enc in LEGACY:
        try:
            s = raw.decode(enc)
        except UnicodeDecodeError:
            continue
        score = sum(_common(c) for c in s if ord(c) > 127)
        if best is None or score > best[0]:
            best = (score, s)
    return best[1] if best else raw.decode("gb18030", "replace")


def read(path):
    with open(path, "rb") as f:
        return parse(decode(f.read()), os.path.splitext(path)[1].lower())


# ---------------------------------------------------------------- text -> lines
CREDIT = re.compile(
    r"^\s*(作词|作曲|编曲|作編曲|作编曲|填词|词|曲|原唱|演唱|歌手|翻唱|和声|和音|制作人|制作|监制|录音|混音|母带|缩混|混缩|吉他|贝斯|鼓|键盘|弦乐|"
    r"出品|发行|企划|策划|统筹|调教|调校|曲绘|视频|PV|OP|SP|ISRC|作詞|編曲|歌|唄|"
    r"vocals?|lyrics( by)?|lyricist|written by|composer|composed by|music( by)?|arranger|arranged by|producer|produced by|"
    r"mix(ed by)?|mixing|mastering|mastered by)\s*[:：]", re.I)
INSTRUMENTAL = re.compile(r"纯音乐.{0,8}欣赏")
LABEL = re.compile(r"^(\[[^\]]*\]|【[^】]*】)$")      # a section name on its own line in plain text: [Chorus], 【副歌】
TAG = r"\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?"
HEAD = re.compile(r"\s*((?:\[" + TAG + r"\]\s*)+)(.*)$")
INLINE = re.compile(r"<" + TAG + r">|\[" + TAG + r"\]")
META = re.compile(r"\s*\[([A-Za-z#]+)\s*:([^\]]*)\]\s*$")


def _sec(tag):
    """mm:ss, mm:ss.xx, mm:ss.xxx, mm:ss:xx -> seconds."""
    mm, rest = tag.split(":", 1)
    ss, _, frac = rest.replace(":", ".").partition(".")
    return int(mm) * 60 + int(ss) + (int(frac) / 10 ** len(frac) if frac else 0)


def _keep(text):
    return bool(text) and not CREDIT.match(text) and not INSTRUMENTAL.search(text)


def _merge(out):
    """Sort by time; a line at the same time as the one before is its translation."""
    out.sort(key=lambda L: L["t"])
    merged = []
    for L in out:
        p = merged[-1] if merged else None
        if p and abs(p["t"] - L["t"]) < 0.005:
            p["sub"] = (p["sub"] + " / " if p.get("sub") else "") + L["text"] + (" / " + L["sub"] if L.get("sub") else "")
        else:
            merged.append(L)
    return merged


def _clean(s):
    return re.sub(r"\s{2,}", " ", s).strip()


def parse_lrc(text):
    out, offset = [], 0.0
    for line in text.splitlines():
        m = HEAD.match(line)
        if not m:
            meta = META.match(line)
            if meta and meta.group(1).lower() == "offset":
                try:
                    offset = int(meta.group(2).strip()) / 1000      # positive: lyrics come sooner
                except ValueError:
                    pass
            continue
        words = _clean(INLINE.sub("", m.group(2)))
        if not _keep(words):
            continue
        for tag in re.findall(TAG, m.group(1)):
            out.append({"t": _sec(tag), "text": words})
    for L in out:
        L["t"] = round(max(0.0, L["t"] - offset), 3)
    return _merge(out)


CUE = re.compile(r"(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})\s*-->")


def parse_subtitles(text):
    """SRT / WebVTT: blocks split by blank lines, the time line, then the text (tags and {\\an8}-style codes dropped)."""
    out = []
    for block in re.split(r"\n\s*\n", text.replace("\r\n", "\n").replace("\r", "\n")):
        rows = block.strip().split("\n")
        k = next((i for i, r in enumerate(rows) if CUE.search(r)), None)
        if k is None:
            continue
        hh, mm, ss, frac = CUE.search(rows[k]).groups()
        t = int(hh or 0) * 3600 + int(mm) * 60 + int(ss) + int(frac) / 10 ** len(frac)
        words = [w for w in (_clean(re.sub(r"<[^>]*>|\{[^}]*\}", "", r)) for r in rows[k + 1:]) if w]
        if words and _keep(words[0]):
            L = {"t": round(t, 3), "text": words[0]}
            if len(words) > 1:
                L["sub"] = " ".join(words[1:])
            out.append(L)
    return _merge(out)


def parse_ass(text):
    """ASS / SSA: the Dialogue lines of [Events], read with that section's Format line."""
    fmt, out = None, []
    for line in text.splitlines():
        s = line.strip()
        if s.lower().startswith("format:"):
            fmt = [x.strip().lower() for x in s[7:].split(",")]
        elif s.lower().startswith("dialogue:"):
            f = fmt or ["layer", "start", "end", "style", "name", "marginl", "marginr", "marginv", "effect", "text"]
            parts = s[9:].split(",", len(f) - 1)
            if len(parts) < len(f) or "start" not in f or "text" not in f:
                continue
            try:
                h, m, sec = parts[f.index("start")].strip().split(":")
                t = int(h) * 3600 + int(m) * 60 + float(sec)
            except ValueError:
                continue
            words = _clean(re.sub(r"\{[^}]*\}", "", parts[f.index("text")]).replace("\\N", " ").replace("\\n", " ").replace("\\h", " "))
            if _keep(words):
                out.append({"t": round(t, 3), "text": words})
    return _merge(out)


def parse(text, ext=""):
    text = text.lstrip("﻿")
    if ext == ".json" or text.lstrip().startswith("["):
        try:
            return [L for L in json.loads(text) if isinstance(L, dict) and L.get("text")]
        except ValueError:
            pass
    if ext in (".srt", ".vtt") or CUE.search(text):
        return parse_subtitles(text)
    if ext in (".ass", ".ssa") or re.search(r"^\s*Dialogue\s*:", text, re.M | re.I):
        return parse_ass(text)
    if ext == ".lrc" or re.search(r"^\s*\[" + TAG + r"\]", text, re.M):
        return parse_lrc(text)
    return [{"t": None, "text": w} for w in (_clean(l) for l in text.splitlines()) if _keep(w) and not LABEL.match(w)]
