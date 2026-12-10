# SPDX-License-Identifier: GPL-3.0-or-later
"""Read standard MIDI files (format 0 and 1) with no extra packages.

    import midi
    midi.summary(path)                          # one row per track (per channel when a track holds several):
                                                #   index, name, channel, notes, lo, hi, drum
    midi.notes(path, track, channel=None, pitches=None)
                                                # [[sec, pitch, len, vel], ...] sorted by time; track is the chunk
                                                # number (0 = first MTrk), the track name, or None for every track

Handles running status, note-on with velocity 0 as note-off, tempo changes anywhere (one tempo map for the
whole file), SMPTE time division, and the same pitch overlapping itself (offs close the earliest open note).
"""
import bisect
import os

import i18n


class MidiError(ValueError):
    pass


def _vlq(data, pos):
    n = 0
    for _ in range(4):
        if pos >= len(data):
            raise MidiError(i18n.t("文件读到一半断了"))
        b = data[pos]
        pos += 1
        n = (n << 7) | (b & 0x7F)
        if not b & 0x80:
            return n, pos
    raise MidiError(i18n.t("长度写坏了"))


def _text(b):
    for enc in ("utf-8", "gbk", "shift_jis"):
        try:
            return b.decode(enc).strip("\x00 ").strip()
        except UnicodeDecodeError:
            pass
    return b.decode("latin-1").strip("\x00 ").strip()


def _track(data):
    """Events of one MTrk chunk: (name, tempos [(tick, us)], notes [(tick_on, tick_off, ch, pitch, vel)], end tick)."""
    pos, tick, status = 0, 0, None
    name, tempos, notes, open_ = None, [], [], {}
    while pos < len(data):
        delta, pos = _vlq(data, pos)
        tick += delta
        if pos >= len(data):
            break
        b = data[pos]
        if b & 0x80:
            pos += 1
            if b < 0xF0:
                status = b           # channel messages set running status; meta and sysex leave it alone
        elif status is None:
            raise MidiError(i18n.t("开头就省了状态字节（running status 没有可接的）"))
        else:
            b = status
        if b == 0xFF:
            kind = data[pos]
            n, pos = _vlq(data, pos + 1)
            body = data[pos:pos + n]
            pos += n
            if kind == 0x2F:
                break
            if kind == 0x03 and name is None:
                name = _text(body)
            elif kind == 0x51 and n == 3:
                tempos.append((tick, int.from_bytes(body, "big")))
            continue
        if b in (0xF0, 0xF7):
            n, pos = _vlq(data, pos)
            pos += n
            continue
        if b >= 0xF0:            # system common / real time: not allowed in files, skip their data
            pos += {0xF1: 1, 0xF2: 2, 0xF3: 1}.get(b, 0)
            continue
        hi, ch = b & 0xF0, b & 0x0F
        if hi in (0xC0, 0xD0):
            pos += 1
            continue
        if pos + 2 > len(data):
            raise MidiError(i18n.t("文件读到一半断了"))
        p, v = data[pos], data[pos + 1]
        pos += 2
        if hi == 0x90 and v > 0:
            open_.setdefault((ch, p), []).append((tick, v))
        elif hi == 0x80 or hi == 0x90:
            q = open_.get((ch, p))
            if q:
                t0, v0 = q.pop(0)
                notes.append((t0, tick, ch, p, v0))
    for (ch, p), q in open_.items():          # never closed: end where the track ends
        for t0, v0 in q:
            notes.append((t0, tick, ch, p, v0))
    return name, tempos, notes, tick


def read(path):
    with open(path, "rb") as f:
        data = f.read()
    if data[:4] != b"MThd":
        raise MidiError(i18n.t("不是 MIDI 文件：{name}", name=os.path.basename(path)))
    hlen = int.from_bytes(data[4:8], "big")
    fmt, ntrk, div = int.from_bytes(data[8:10], "big"), int.from_bytes(data[10:12], "big"), int.from_bytes(data[12:14], "big")
    if fmt not in (0, 1):
        raise MidiError(i18n.t("只认 format 0、1，这份是 format {n}", n=fmt))
    pos = 8 + hlen
    tracks = []
    while pos + 8 <= len(data) and len(tracks) < ntrk:
        tag, n = data[pos:pos + 4], int.from_bytes(data[pos + 4:pos + 8], "big")
        body = data[pos + 8:pos + 8 + n]
        pos += 8 + n
        if tag != b"MTrk":
            continue
        tracks.append(_track(body))
    # one tempo map for the whole file (format 1 keeps it in the first track, but take changes from anywhere)
    if div & 0x8000:
        fps = 256 - (div >> 8)
        fps = 29.97 if fps == 29 else fps
        per_tick = 1.0 / (fps * (div & 0xFF))
        to_sec = lambda t: t * per_tick
    else:
        if not div:
            raise MidiError(i18n.t("每拍几个 tick 写的是 0"))
        changes = {}
        for _, tempos, _, _ in tracks:
            for t, us in tempos:
                changes[t] = us                     # 同一刻几回变速，取最后一回
        marks, secs, rates = [0], [0.0], [500000 / div / 1e6]   # 没写速度就是 120 BPM
        for t in sorted(changes):
            r = changes[t] / div / 1e6
            if t == marks[-1]:
                rates[-1] = r
            else:
                secs.append(secs[-1] + (t - marks[-1]) * rates[-1])
                marks.append(t)
                rates.append(r)

        def to_sec(t):
            i = bisect.bisect_right(marks, t) - 1
            return secs[i] + (t - marks[i]) * rates[i]
    out = []
    for i, (name, _, notes, _) in enumerate(tracks):
        rows = [[to_sec(a), p, to_sec(b) - to_sec(a), v, ch] for a, b, ch, p, v in notes]
        rows.sort(key=lambda r: (r[0], r[1]))
        out.append({"index": i, "name": name or "", "notes": rows})
    return {"format": fmt, "tracks": out}


def _clean(rows):
    return [[round(r[0], 4), int(r[1]), round(r[2], 4), int(r[3])] for r in rows]


def summary(path):
    m = read(path)
    names = [t["name"] for t in m["tracks"]]
    out = []
    for t in m["tracks"]:
        chans = sorted({r[4] for r in t["notes"]})
        if not chans:
            continue
        split = len(chans) > 1
        for ch in (chans if split else [None]):
            rows = [r for r in t["notes"] if ch is None or r[4] == ch]
            base = t["name"] or i18n.t("第 {n} 轨", n=t["index"])
            row = {"index": t["index"], "name": base + (i18n.t(" · 通道 {n}", n=ch + 1) if split else ""), "trackName": t["name"],
                   "notes": len(rows), "lo": min(r[1] for r in rows), "hi": max(r[1] for r in rows),
                   "drum": all(r[4] == 9 for r in rows)}
            if row["drum"]:
                row["pitches"] = sorted({r[1] for r in rows})    # 一条鼓轨里有哪几种鼓（底鼓 36、军鼓 38……）
            # what to write into the project: the name when it is unique, else the chunk number
            spec = {"track": t["name"] if t["name"] and names.count(t["name"]) == 1 else t["index"]}
            if split:
                spec["channel"] = ch + 1
                row["channel"] = ch + 1
            row["spec"] = spec
            out.append(row)
    return out


def notes(path, track, channel=None, pitches=None):
    """channel counts from 1 like in a DAW (10 = drums)."""
    m = read(path)
    if track is None:
        pool = sorted((r for x in m["tracks"] for r in x["notes"]), key=lambda r: (r[0], r[1]))
    else:
        t = next((x for x in m["tracks"] if (x["index"] if isinstance(track, int) else x["name"]) == track), None)
        if t is None:
            have = i18n.t("、").join(i18n.t("{n}「{name}」", n=x["index"], name=x["name"]) for x in m["tracks"] if x["notes"])
            raise MidiError(i18n.t("{file} 里没有轨 {track}；有音的轨：{have}", file=os.path.basename(path), track=repr(track), have=have))
        pool = t["notes"]
    return _clean([r for r in pool if (channel is None or r[4] == channel - 1) and (not pitches or r[1] in pitches)])
