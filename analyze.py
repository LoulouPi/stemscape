# SPDX-License-Identifier: GPL-3.0-or-later
"""Analyze the stems listed in a project file.

    python analyze.py <project.json>

Writes <project>.features.json next to the project: for every track a loudness
envelope (100 frames/s, 0-255), onsets (time, strength) and, when the track
points at a score, its notes. A track without a score gets its pitch guessed at
every onset (YIN); when most onsets have a clear pitch the guesses go in "notes"
too, marked "notesEst": true (an onset whose pitch is unclear keeps pitch null).
Drums and noise get no notes. The full mix also gets low/mid/high bands
and a smoothed "energy" curve. Needs ffmpeg on PATH and numpy.

A track with "band": [lo, hi] (Hz) is a slice of its file (normally the whole mix, when there are
no stems): the file is band-passed to lo-hi first, then measured like any stem (no pitch guessing).

A track's score ("notes") is either our score JSON or a MIDI file:
    {"file": "谱.json", "instrument": "八音盒"}
    {"file": "x.mid", "track": "Piano"}          track: name or chunk number (0 = first MTrk)
    {"file": "x.mid", "track": 3, "channel": 10} channel (1-16) when one track holds several
    "pitches": [36] keeps only those notes (one drum out of a drum track)
    "shift": 1.2 moves every note 1.2 s later (negative: earlier). Without it the score is lined up with the
    stems' onsets after analysis (auto_align: the tracks that use one score file together); how far it moved
    goes into the track's "shiftAuto" and one row per score file into "scoreAlign".
"""
import base64
import json
import os
import subprocess
import sys

import numpy as np

import i18n
import midi

SR = 24000
HOP = 240            # 100 frames per second
FPS = SR // HOP
FLUX_N = 512


def decode(path):
    """Decode to float32 at SR, both channels averaged (mono sources are duplicated first)."""
    cmd = ["ffmpeg", "-v", "error", "-i", path, "-f", "f32le", "-acodec", "pcm_f32le",
           "-ar", str(SR), "-ac", "2", "-"]
    raw = subprocess.run(cmd, capture_output=True, check=True, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)).stdout
    return np.frombuffer(raw, np.float32).reshape(-1, 2).mean(axis=1)


def fit(x, n):
    want = n * HOP
    if len(x) >= want:
        return x[:want]
    return np.pad(x, (0, want - len(x)))


def rms_db(x, n):
    pad = np.pad(x.astype(np.float64), (HOP, HOP))
    c = np.concatenate([[0.0], np.cumsum(pad * pad)])
    i = np.arange(n) * HOP
    rms = np.sqrt((c[i + 2 * HOP] - c[i]) / (2 * HOP))
    return 20 * np.log10(rms + 1e-9)


def normalize_db(db, span=42.0, gate=-62.0):
    loud = db[db > gate]
    if loud.size == 0:
        return np.zeros_like(db), -120.0
    peak = float(np.percentile(loud, 99.5))
    floor = max(peak - span, gate)
    env = np.clip((db - floor) / max(peak - floor, 1e-6), 0, 1)
    env[db < gate] = 0
    return env, peak


def stft_mag(x, n):
    pad = np.pad(x, (FLUX_N // 2, FLUX_N // 2 + HOP))
    frames = np.lib.stride_tricks.sliding_window_view(pad, FLUX_N)[::HOP][:n]
    return np.abs(np.fft.rfft(frames * np.hanning(FLUX_N).astype(np.float32), axis=1))


def moving_median(v, half):
    p = np.pad(v, (half, half), mode="edge")
    return np.median(np.lib.stride_tricks.sliding_window_view(p, 2 * half + 1), axis=1)


def find_onsets(mag, db, peak_db):
    lm = np.log1p(100.0 * mag)
    flux = np.concatenate([[0.0], np.maximum(lm[1:] - lm[:-1], 0).sum(axis=1)])
    if flux.max() <= 0:
        return []
    ref = np.percentile(flux[flux > 0], 99) or flux.max()
    thr = moving_median(flux, 30) * 1.6 + 0.08 * ref
    gate = max(peak_db - 36, -60)
    out, last = [], -999
    for i in range(3, len(flux) - 3):
        f = flux[i]
        if f <= thr[i] or f < flux[i - 3:i + 4].max():
            continue
        if db[min(i + 2, len(db) - 1)] < gate or i - last < 5:
            continue
        out.append([round(i / FPS, 3), round(float(min(f / ref, 1.0)), 3)])
        last = i
    return out


def band_db(mag, lo, hi):
    freqs = np.fft.rfftfreq(FLUX_N, 1 / SR)
    sel = (freqs >= lo) & (freqs < hi)
    p = (mag[:, sel] ** 2).sum(axis=1)
    return 10 * np.log10(p + 1e-12)


def smooth(v, half):
    k = np.ones(2 * half + 1) / (2 * half + 1)
    return np.convolve(np.pad(v, (half, half), mode="edge"), k, mode="valid")


# ---------------------------------------------------------------- 没接谱的轨估音高
EST_V = 1                       # 估法改了就加一，旧的分析结果会重估
F_LO, F_HI = 40.0, 2000.0       # 估的范围：E1 往下一点到 B6
TAU_MIN, TAU_MAX = int(SR / F_HI), int(np.ceil(SR / F_LO))
YW = 800                        # YIN 一小段的长度（样本，约 33 ms）
SEG = YW + TAU_MAX              # 一小段要用的样本数（约 58 ms）
YIN_THR = 0.12                  # 第一个低过这个的谷当周期
AP_OK = 0.2                     # 一小段的「不周期程度」低于这个才算这段有音高
AGREE = 1.0                     # 几段估的差不到这么多个半音才算对得上
EST_MIN = 0.5                   # 一条轨里有音高的起音不到这一成，整条当鼓、噪声，不记
FAR = 19                        # 离整条音高中位数超过这么多半音（一个八度加五度）的不记
DEV_MAX = 0.3                   # 离整半音超过这么多的不记（两个音叠着估到了中间）
FUND_MIN = 0.05                 # 估出的那个音在频谱上至少有最响那处的这么多（-26 dB），不然是和弦的公共周期


def yin(seg):
    """一小段的 YIN：返回 (频率 Hz, 不周期程度)；不周期程度越小越像有音高。"""
    x = seg.astype(np.float64)
    fr = np.lib.stride_tricks.sliding_window_view(x[:SEG], YW)[:TAU_MAX + 1]
    d = ((fr[0] - fr) ** 2).sum(axis=1)
    cm = np.cumsum(d[1:])
    dn = np.ones_like(d)
    dn[1:] = d[1:] * np.arange(1, len(d)) / np.maximum(cm, 1e-12)
    rng = dn[TAU_MIN:TAU_MAX]
    below = np.nonzero(rng < YIN_THR)[0]
    if below.size:
        k = below[0]
        while k + 1 < len(rng) and rng[k + 1] < rng[k]:
            k += 1
    else:
        k = int(np.argmin(rng))
    tau = k + TAU_MIN
    if 1 <= tau < TAU_MAX:                              # 抛物线插值，音高细到一个样本以内
        a, b, c = dn[tau - 1], dn[tau], dn[tau + 1]
        den = a - 2 * b + c
        tau = tau + (0.5 * (a - c) / den if abs(den) > 1e-12 else 0.0)
    return SR / tau, float(rng[k])


def pitch_at(x, t, nxt, gate):
    """一下起音（t 秒，下一下在 nxt）后面取三小段各估一回，至少两段有音高、都对得上，返回音高（MIDI 号，带小数），不然 None。"""
    t0 = t + 0.012                                      # 躲开起音那一下的杂声
    # 三小段的开头摊在 20–50 ms 里，尽量不伸进下一下；挤不下也照估（下一下要真是别的音，几段对不上就不记）
    spread = min(max(nxt - t0 - SEG / SR, 0.02), 0.05)
    starts = [t0, t0 + spread / 2, t0 + spread]
    midis = []
    for st in starts:
        i = int(round(st * SR))
        seg = x[i:i + SEG]
        if len(seg) < SEG or 20 * np.log10(np.sqrt(np.mean(seg.astype(np.float64) ** 2)) + 1e-9) < gate:
            continue
        f, ap = yin(seg)
        if ap <= AP_OK and F_LO <= f <= F_HI:
            midis.append(69 + 12 * np.log2(f / 440.0))
    if len(midis) < 2:
        return None
    med = float(np.median(midis))
    if not all(abs(m - med) < AGREE for m in midis):
        return None
    # 估出的音在频谱上得真有声音：几个音一起响（和弦）时 YIN 会估到它们的公共周期，那么低的地方其实是空的
    i = int(round(starts[0] * SR))
    seg = x[i:i + SEG].astype(np.float64)
    spec = np.abs(np.fft.rfft(seg * np.hanning(len(seg)), 8192))
    f0 = 440.0 * 2 ** ((med - 69) / 12)
    band = spec[int(f0 * 0.94 * 8192 / SR):int(np.ceil(f0 * 1.06 * 8192 / SR)) + 1]
    return med if band.size and band.max() >= FUND_MIN * spec.max() else None


def estimate_notes(x, onsets, db, peak_db):
    """没接谱的轨估每下起音的音高。返回 (notes, 有音高的下数)：notes 照谱的样子 [秒, 音高, 长短, 力度]，
    估不准的那下音高是 None；整条有音高的（筛之前、筛之后都算）不到 EST_MIN（鼓、噪声、和弦）notes 是 None。
    两个音叠着响（上一个还没落）时 YIN 会估到两音中间，或者估到低两三个八度的公共周期，所以 pitch_at 先看频谱上那个音有没有声音，
    估完整条再筛两道：离整条音高中位数超过 FAR 个半音的、离整半音（照整条的调音偏差算）超过 DEV_MAX 的都不记。"""
    gate = peak_db - 35
    frames = len(db)
    raw, out = [], []
    for k, (t, s) in enumerate(onsets):
        nxt = onsets[k + 1][0] if k + 1 < len(onsets) else len(x) / SR
        raw.append(pitch_at(x, t, nxt, gate))
        i = int(round(t * FPS))                         # 长短：响到比这下的峰低 18 dB，或者下一下起音
        end = min(int(round(nxt * FPS)), frames - 1, i + 4 * FPS)
        if i < frames:
            pk = float(db[i:min(i + 4, frames)].max())
            j = i + 2
            while j < end and db[j] >= pk - 18:
                j += 1
            ln = max(0.05, (min(j, end) - i) / FPS)
        else:
            ln = 0.05
        out.append([t, None, round(ln, 3), max(1, int(round(127 * s)))])
    got = [m for m in raw if m is not None]
    if not onsets or len(got) < EST_MIN * len(onsets):
        return None, len(got)
    center = float(np.median(got))
    dev = np.array(got) - np.round(got)
    tune = float(np.angle(np.mean(np.exp(2j * np.pi * dev))) / (2 * np.pi))   # 整条偏多少（-0.5..0.5 半音），绕一圈取平均
    pitched = 0
    for n, m in zip(out, raw):
        if m is None or abs(m - center) > FAR:
            continue
        q = m - tune
        if abs(q - round(q)) > DEV_MAX:
            continue
        n[1] = int(round(q))
        pitched += 1
    if pitched < EST_MIN * len(onsets):                 # 筛完剩得不多：也当估不准，整条不记
        return None, pitched
    return out, pitched


def band_pass(x, lo, hi):
    """只留 lo–hi Hz：整条做一次 FFT，两头各留 1/3 个八度的余弦过渡（硬切会拖出振铃）。lo ≤ 20 不切低、hi 到奈奎斯特不切高。"""
    X = np.fft.rfft(x.astype(np.float64))
    f = np.fft.rfftfreq(len(x), 1 / SR)
    g = np.ones_like(f)
    w = 2 ** (1 / 6)
    lf = np.log2(np.maximum(f, 1e-6))
    if lo > 20:
        g *= np.clip((lf - np.log2(lo / w)) / (np.log2(lo * w) - np.log2(lo / w)), 0, 1)
    if hi < SR / 2 / w:
        g *= np.clip((np.log2(hi * w) - lf) / (np.log2(hi * w) - np.log2(hi / w)), 0, 1)
    g = 0.5 - 0.5 * np.cos(np.pi * g)
    return np.fft.irfft(X * g, len(x)).astype(np.float32)


def b64(env):
    return base64.b64encode(np.round(np.clip(env, 0, 1) * 255).astype(np.uint8).tobytes()).decode()


def load_notes(spec, base, shift=None):
    """Notes from a MIDI file, or from a score JSON in this layout: {"乐器": [{"名": ..., "音": [[sec, pitch, len, vel, ...], ...]}]}
    or a plain list [[sec, pitch, len, vel], ...] under the key given by "path".
    Every note moves by `shift` seconds (default: the spec's own "shift"); one that would start before 0 is dropped."""
    shift = spec.get("shift", 0) if shift is None else shift
    notes = _read_notes(spec, base)
    if shift:
        notes = [[round(n[0] + shift, 4)] + n[1:] for n in notes if n[0] + shift >= 0]
    return notes


def _read_notes(spec, base):
    path = resolve(spec["file"], base)
    if path.lower().endswith((".mid", ".midi")):
        return midi.notes(path, spec.get("track"), spec.get("channel"), set(spec.get("pitches", [])))
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    notes = None
    if "instrument" in spec:
        for ins in data.get("乐器", data.get("instruments", [])):
            if ins.get("名", ins.get("name")) == spec["instrument"]:
                notes = ins.get("音", ins.get("notes"))
                break
        if notes is None:
            raise SystemExit(f"no instrument {spec['instrument']} in {path}")
    else:
        notes = data[spec["path"]] if "path" in spec else data
    pitches = set(spec.get("pitches", []))
    out = [[round(n[0], 4), int(n[1]), round(n[2], 4), int(n[3])] for n in notes
           if not pitches or int(n[1]) in pitches]
    out.sort(key=lambda n: n[0])
    return out


# ---------------------------------------------------------------- 谱跟声音对齐
# 谱的 0 秒不一定是音频的 0 秒（音频前面多一段空白、MIDI 带了预备拍、导出时起点不一样）。没写 "shift" 的谱，
# 拿谱上每个音开始的时刻跟这条分轨听出来的起音比：谱整体挪多少秒，落在起音上的音最多。同一份谱文件接的几条一起算
# （一份文件里的几条本来就是同一条时间线），挪的量写进分析结果（shiftAuto），项目里不写；写了 "shift" 的照写的挪、不自己算。
ALIGN_MAX = 15.0     # 最多挪这么多秒
ALIGN_SIGMA = 2.0    # 听出来的起音摊成多宽（帧，一帧 10 ms）：起音自己就有一两帧的误差
ALIGN_MIN = 0.04     # 算出来差不到这么多秒的不挪（起音的误差）
ALIGN_GAIN = 0.15    # 挪过去要比不挪多对上这么多成才挪：歌里一小节一小节差不多，挪一小节也对得上一部分
ALIGN_LOW = 0.35     # 挪到最好，比随便放能撞上的也没多出（剩下那截的）这么多成：谱跟声音对不上（速度不一样、接错了谱），不挪，报出来
ALIGN_NOTES = 8      # 谱上的音（同一时刻的算一个）少于这么多不算


def align_score(parts, frames):
    """parts: [(谱上每个音开始的秒数, 这条分轨听出来的起音 [[秒, 强], ...]), ...]，同一份谱的几条。
    返回 {"shift": 秒, "hit": 挪了以后对上几成, "hit0": 不挪对上几成, "chance": 随便放能撞上几成, "notes": 算了几个音, "ok": 对得上}。
    踩镲这种很密的轨，音随便放也能撞上三成上下的起音，所以对不对得上看比 chance 多出多少。"""
    m = int(round(ALIGN_MAX * FPS))
    size = 1
    while size < frames + 2 * m + 64:
        size *= 2
    k = np.arange(-8, 9)
    kern = np.exp(-0.5 * (k / ALIGN_SIGMA) ** 2)
    corr = np.zeros(size)
    total, chance = 0, 0.0
    for starts, onsets in parts:
        if not onsets:
            continue
        a = np.zeros(size)
        for t, _ in onsets:
            i = int(round(t * FPS))
            if 0 <= i < frames:
                lo, hi = max(0, i - 8), min(size, i + 9)
                a[lo:hi] = np.maximum(a[lo:hi], kern[lo - i + 8:hi - i + 8])
        fr = sorted({int(round(t * FPS)) for t in starts if 0 <= t * FPS < size})
        uniq = [f for j, f in enumerate(fr) if j == 0 or f - fr[j - 1] > 2]      # 和弦、装饰音挤在一起的算一下
        s = np.zeros(size)
        s[uniq] = 1
        total += len(uniq)
        chance += len(uniq) * float(a[:frames].mean())
        corr += np.fft.irfft(np.conj(np.fft.rfft(s)) * np.fft.rfft(a), size)   # corr[L] = Σ a[谱的音 + L]
    if total < ALIGN_NOTES:
        return {"shift": 0.0, "hit": 0.0, "hit0": 0.0, "chance": 0.0, "notes": total, "ok": True}
    chance /= total
    lags = np.r_[np.arange(0, m + 1), np.arange(-m, 0)]
    vals = np.r_[corr[:m + 1], corr[size - m:]] / total
    j = int(np.argmax(vals))
    best, hit, hit0 = int(lags[j]), float(vals[j]), float(corr[0] / total)
    out = {"shift": 0.0, "hit": round(hit, 3), "hit0": round(hit0, 3), "chance": round(chance, 3), "notes": total,
           "ok": hit - chance >= ALIGN_LOW * (1 - chance)}
    if out["ok"] and abs(best) >= ALIGN_MIN * FPS and hit - hit0 >= ALIGN_GAIN:
        out["shift"] = round(best / FPS, 2)
    return out


def auto_align(proj, base, feats, say=print):
    """没写 shift 的谱，同一份文件的几条一起对齐，挪好的音写回各条的 notes、挪的量写 shiftAuto；
    每份谱一行写进 feats["scoreAlign"]（编辑器照它说挪了多少、哪份对不上）。每回分析都从谱的原样重算，不跟上回的走。"""
    groups = {}
    for tr in proj["tracks"]:
        spec = tr.get("notes")
        if spec and "shift" not in spec and tr["name"] in feats["tracks"]:
            groups.setdefault(os.path.normcase(resolve(spec["file"], base)), []).append(tr)
    feats["scoreAlign"] = []
    for members in groups.values():
        raws = [load_notes(tr["notes"], base, shift=0) for tr in members]
        r = align_score([([n[0] for n in raw], feats["tracks"][tr["name"]]["onsets"]) for tr, raw in zip(members, raws)], feats["frames"])
        for tr, raw in zip(members, raws):
            e = feats["tracks"][tr["name"]]
            e["notes"] = [[round(n[0] + r["shift"], 4)] + n[1:] for n in raw if n[0] + r["shift"] >= 0] if r["shift"] else raw
            e["shiftAuto"] = r["shift"]
        file = members[0]["notes"]["file"]
        feats["scoreAlign"].append({"file": file, "tracks": [tr["name"] for tr in members], **r})
        shown = os.path.basename(file)
        if r["shift"]:
            say(i18n.t("谱「{name}」跟声音差了 {s} 秒，整体往后挪齐了" if r["shift"] > 0 else "谱「{name}」跟声音差了 {s} 秒，整体往前挪齐了",
                       name=shown, s=f"{abs(r['shift']):.2f}"))
        elif not r["ok"]:
            say(i18n.t("谱「{name}」跟声音对不太上（速度或者开头不一样？），没挪", name=shown))


def resolve(p, base):
    return p if os.path.isabs(p) else os.path.normpath(os.path.join(base, p))


def signature(path):
    st = os.stat(path)
    return f"{st.st_size}:{int(st.st_mtime)}"


def note_signature(spec, base):
    """谱文件的大小和修改时间：谱改了（项目里那句 notes 没变）也认得出来。文件不在就是 None。"""
    if not spec or not spec.get("file"):
        return None
    path = resolve(spec["file"], base)
    return signature(path) if os.path.isfile(path) else None


def analyze(proj_path, say=print):
    proj_path = os.path.abspath(proj_path)
    base = os.path.dirname(proj_path)
    with open(proj_path, encoding="utf-8") as f:
        proj = json.load(f)
    out_path = os.path.splitext(proj_path)[0] + ".features.json"
    old = {}
    if os.path.exists(out_path):
        with open(out_path, encoding="utf-8") as f:
            old = json.load(f)

    mix_path = resolve(proj["audio"], base)
    mix = decode(mix_path)
    duration = len(mix) / SR
    n = int(np.ceil(duration * FPS)) + 1
    mix = fit(mix, n)
    mag = stft_mag(mix, n)
    db = rms_db(mix, n)
    env, peak = normalize_db(db)
    feats = {
        "version": 1, "fps": FPS, "duration": round(duration, 4), "frames": n, "audio": signature(mix_path),
        "mix": {
            "env": b64(env),
            "low": b64(normalize_db(band_db(mag, 20, 150))[0]),
            "mid": b64(normalize_db(band_db(mag, 150, 2000))[0]),
            "high": b64(normalize_db(band_db(mag, 2000, 12000))[0]),
            "energy": b64(smooth(env, int(0.75 * FPS))),
        },
        "tracks": {},
    }
    say(i18n.t("整首 {s} 秒", s=f"{duration:.1f}"))

    same = lambda p: os.path.normcase(os.path.abspath(p)) == os.path.normcase(os.path.abspath(mix_path))
    for tr in proj["tracks"]:
        name = tr["name"]
        path = resolve(tr["file"], base)
        band = tr.get("band")
        sig = signature(path) + (f"|{band[0]}-{band[1]}Hz" if band else "")   # 换了频段也算声音变了
        note_spec = tr.get("notes")
        note_sig = note_signature(note_spec, base)
        prev = old.get("tracks", {}).get(name)
        if prev and prev.get("sig") == sig and prev.get("frames") == n:
            if prev.get("noteSpec") == note_spec and prev.get("noteSig") == note_sig and (note_spec or band or prev.get("estV") == EST_V):
                feats["tracks"][name] = prev
                continue
            if note_spec:                               # 声音没变，只换谱（谱拿掉了的要估音高，走下面整条重分析）
                entry = {k: v for k, v in prev.items() if k not in ("notes", "noteSpec", "noteSig", "notesEst", "estV", "shiftAuto")}
                entry.update(noteSpec=note_spec, noteSig=note_sig, notes=load_notes(note_spec, base))
                feats["tracks"][name] = entry
                say(i18n.t("  {name}：声音没变，重读谱，{n} 个音", name=name, n=len(entry["notes"])))
                continue
        say(i18n.t("分析 {name}……", name=name))
        x = mix if same(path) else fit(decode(path), n)      # 频段轨多半都指整首：别再解一遍
        if band:
            x = band_pass(x, *band)
        tdb = rms_db(x, n)
        tenv, tpeak = normalize_db(tdb)
        onsets = find_onsets(stft_mag(x, n), tdb, tpeak)
        entry = {"sig": sig, "frames": n, "peakDb": round(tpeak, 1), "env": b64(tenv), "onsets": onsets,
                 "noteSpec": note_spec, "noteSig": note_sig}
        if note_spec:
            entry["notes"] = load_notes(note_spec, base)
            extra = i18n.t("、谱上 {n} 个音", n=len(entry["notes"]))
        elif band:                                      # 整首里的一段：几样乐器混着，不估音高
            extra = i18n.t("（整首的 {lo}–{hi} Hz）", lo=band[0], hi=band[1])
        else:                                           # 没接谱：估每下的音高
            est, pitched = estimate_notes(x, onsets, tdb, tpeak)
            entry["estV"] = EST_V
            if est:
                entry.update(notes=est, notesEst=True)
                extra = i18n.t("、估出 {n} 下的音高", n=pitched)
            else:
                extra = i18n.t("、听不出音高（鼓、噪声这类），照旧只用起音") if onsets else ""
        feats["tracks"][name] = entry
        say(i18n.t("  {name}：{n} 下起音", name=name, n=len(onsets)) + extra)

    auto_align(proj, base, feats, say)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(feats, f, ensure_ascii=False, separators=(",", ":"))
    say(i18n.t("分析完了"))
    return out_path


def main():
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    sys.stdout.reconfigure(encoding="utf-8")
    analyze(sys.argv[1])


if __name__ == "__main__":
    main()
