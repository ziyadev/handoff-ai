import re
"""Assemble a film's voice track from chosen takes.  build.py <film>   (reads film<N>/voice_spec.json)
spec: {"chain": "warm"|"close"|"comic", "dur": 50.0, "phrases": [{"id": "a", "file": "...wav", "start": 0.8, "gain_db": 0, "pauses": [0.3, 0.25], "chain": optional}]}
start = time of the first sound of the phrase. pauses = new lengths for the pauses found inside the take, in order (null = leave)."""
import sys, os, json, re
import numpy as np, soundfile as sf
from scipy import signal
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT); sys.path.insert(0, HERE)
import synth as S
SR = S.SR


def load_take(path):
    y, sr = sf.read(path, dtype="float32", always_2d=True); y = y.mean(axis=1)
    if sr != SR:
        y = signal.resample_poly(y, SR, sr).astype(np.float32)
    return y - y.mean()


def envdb(y, win=0.02):
    n = int(win * SR)
    e = np.sqrt(signal.fftconvolve(y ** 2, np.ones(n) / n, "same").clip(1e-12))
    return 20 * np.log10(e + 1e-9)


def trim(y, thr=-42, pre=0.025, post=0.16):
    e = envdb(y); ref = np.percentile(e, 95)
    on = np.where(e > ref + thr + 20)[0]
    act = np.where(e > ref + thr)[0]
    if len(act) == 0:
        return y
    s = max(act[0] - int(pre * SR), 0); t = min(act[-1] + int(post * SR), len(y))
    y = y[s:t].copy()
    f = int(0.012 * SR); y[:f] *= np.linspace(0, 1, f); f2 = int(0.08 * SR); y[-f2:] *= np.linspace(1, 0, f2) ** 1.5
    return y


def find_pauses(y, thr=-34, minlen=0.10):
    """inner silences: list of (start, end) samples."""
    e = envdb(y, 0.015); ref = np.percentile(e, 95)
    q = e < ref + thr
    out = []; i = 0; n = len(q)
    while i < n:
        if q[i]:
            j = i
            while j < n and q[j]:
                j += 1
            if (j - i) >= minlen * SR and i > 0.05 * SR and j < n - 0.05 * SR:
                out.append((i, j))
            i = j
        else:
            i += 1
    return out


def set_pauses(y, pauses, minlen=0.10):
    """give the pauses inside a take new lengths (seconds, in order; None = leave)."""
    ps = find_pauses(y, minlen=minlen)
    out = []; cur = 0
    for k, (a, b) in enumerate(ps):
        seg = y[a:b]
        want = int(pauses[k] * SR) if k < len(pauses) and pauses[k] is not None else len(seg)
        out.append(y[cur:a])
        if want >= len(seg):
            mid = len(seg) // 2; f = max(min(int(0.01 * SR), mid), 1)
            left = seg[:mid].copy(); left[-f:] *= np.linspace(1, 0, f)
            right = seg[mid:].copy(); right[:f] *= np.linspace(0, 1, f)
            out += [left, np.zeros(want - len(seg), np.float32), right]
        else:
            h = want // 2
            left = seg[:h].copy(); right = seg[len(seg) - (want - h):].copy()
            f = min(int(0.006 * SR), len(left), len(right))
            if f > 0:
                left[-f:] *= np.linspace(1, 0, f); right[:f] *= np.linspace(0, 1, f)
            out += [left, right]
        cur = b
    out.append(y[cur:])
    return np.concatenate(out).astype(np.float32), ps


def deess(y, f1=5200, f2=9500, thr_rel=-9.0, maxcut=9.0):
    """turn the sibilance band down only when it sticks out against the body of the voice."""
    sos = signal.butter(4, [f1, f2], "bp", fs=SR, output="sos")
    band = signal.sosfiltfilt(sos, y)
    eb = S.env_follow(band, 0.002, 0.04); ea = S.env_follow(signal.sosfiltfilt(signal.butter(2, [200, 4000], "bp", fs=SR, output="sos"), y), 0.01, 0.08)
    ref = np.percentile(ea[ea > 1e-4], 80) if (ea > 1e-4).any() else 1
    over = 20 * np.log10((eb + 1e-7) / ref) - thr_rel
    cut = np.clip(over * 0.7, 0, maxcut)
    g = 10 ** (-cut / 20)
    return (y - band + band * g).astype(np.float32), float(cut.max()), float((cut > 1).mean())


CHAINS = {
    # eq bands, compression, room amount/rt
    "warm":  dict(eq=[("hp", 85, 0.7), ("pk", 180, 0.9, 1.5), ("pk", 320, 1.2, -2.0), ("pk", 3200, 0.9, 2.0), ("hs", 9000, 0.7, 2.5)], thr=-22, ratio=3.0, room=0.07, rt=0.35),
    "close": dict(eq=[("hp", 65, 0.7), ("ls", 160, 0.7, 3.0), ("pk", 350, 1.2, -2.0), ("pk", 2800, 0.9, 1.5), ("hs", 9000, 0.7, 2.0)], thr=-24, ratio=3.5, room=0.035, rt=0.28),
    "comic": dict(eq=[("hp", 95, 0.7), ("pk", 300, 1.2, -2.0), ("pk", 1400, 1.0, 1.0), ("pk", 3500, 0.9, 2.5), ("hs", 9000, 0.7, 2.0)], thr=-22, ratio=3.0, room=0.09, rt=0.4),
    "calm":  dict(eq=[("hp", 85, 0.7), ("pk", 320, 1.2, -2.0), ("pk", 3200, 0.9, 1.5), ("hs", 9000, 0.7, 2.5)], thr=-22, ratio=3.0, room=0.06, rt=0.35),
}


def process(y, chain):
    c = CHAINS[chain]
    y2 = np.stack([y, y], axis=1)
    y2 = S.eq(y2, *c["eq"])
    m, dmax, dfrac = deess(y2[:, 0])
    y2 = np.stack([m, m], axis=1)
    y2 = S.comp(y2, thr=c["thr"], ratio=c["ratio"], att=0.008, rel=0.12, knee=8)
    y2 = S.comp(y2, thr=-10, ratio=8, att=0.001, rel=0.06, knee=3)        # catch peaks
    return y2, dmax, dfrac


def active_rms(y):
    e = envdb(y); ref = np.percentile(e, 95)
    m = e > ref - 25
    return float(np.sqrt((y[m] ** 2).mean()))


def word_cuts(y):
    """cut point (sample) before every recognised word: the quietest instant around the recogniser's word boundary."""
    import score as sc, librosa
    ws = sc.transcribe(np.concatenate([np.zeros(3200, np.float32), librosa.resample(y, orig_sr=SR, target_sr=16000), np.zeros(3200, np.float32)]))
    e = envdb(y, 0.012)
    cuts = [0]
    for i in range(1, len(ws)):
        a_ = int((ws[i - 1]["t1"] - 0.2 - 0.10) * SR); b_ = int((ws[i]["t0"] - 0.2 + 0.10) * SR)
        a_ = max(a_, cuts[-1] + int(0.05 * SR)); b_ = min(max(b_, a_ + int(0.02 * SR)), len(y) - 1)
        cuts.append(a_ + int(np.argmin(e[a_:b_]))) if b_ > a_ else cuts.append(a_)
    cuts.append(len(y))
    return cuts, [w["w"] for w in ws]


def _gap_abs(y, cuts, wi, sec):
    """open the gap before word wi; later cut points move by the change in length (called from last to first, so earlier ones stay valid)."""
    n0 = len(y); y2 = open_gap(y, cuts[wi], sec); d = len(y2) - n0
    for j in range(wi + 1, len(cuts)):
        cuts[j] += d
    return y2


def open_gap(y, c, want):
    """make the dip at sample c into a silence of `want` seconds (the quiet stretch around c is replaced)."""
    e = envdb(y, 0.012); thr = max(e[c] + 6, np.percentile(e, 95) - 32)
    a_ = c
    while a_ > 0 and e[a_] < thr and c - a_ < 0.5 * SR:
        a_ -= 1
    b_ = c
    while b_ < len(y) - 1 and e[b_] < thr and b_ - c < 0.5 * SR:
        b_ += 1
    f = int(0.012 * SR)
    left = y[:a_ + f].copy(); right = y[max(b_ - f, 0):].copy()
    left[-f:] *= np.linspace(1, 0, f) ** 2; right[:f] *= np.linspace(0, 1, f) ** 2
    return np.concatenate([left, np.zeros(max(int(want * SR) - 2 * f, 0), np.float32), right]).astype(np.float32)


def build(film):
    d = os.path.join(ROOT, f"film{film}")
    spec = json.load(open(os.path.join(d, "voice_spec.json")))
    n = int(spec["dur"] * SR)
    dry = np.zeros((n, 2), np.float32); wet = np.zeros((n, 2), np.float32)
    info = []
    for ph in spec["phrases"]:
        y = trim(load_take(os.path.join(ROOT, ph["file"])))
        if ph.get("cut"):     # keep only [t0, t1] seconds of the trimmed take
            a, b = ph["cut"]; y = y[int(a * SR): int(b * SR)].copy(); f = int(0.01 * SR); y[:f] *= np.linspace(0, 1, f); y[-f:] *= np.linspace(1, 0, f)
        if ph.get("part") is not None:   # split the take at its inner pauses, keep one piece
            ps = find_pauses(y, minlen=ph.get("minpause", 0.10)); cuts = [0] + [(a_ + b_) // 2 for a_, b_ in ps] + [len(y)]
            k = ph["part"]
            if isinstance(k, int):
                k = [k, k]
            y = trim(y[cuts[k[0]]: cuts[k[1] + 1]].copy())
        if ph.get("words") is not None or ph.get("gaps"):
            cuts, heard_w = word_cuts(y)
            w0, w1 = ph.get("words") or [0, len(cuts) - 2]
            w1 = min(w1, len(cuts) - 2)
            def _wi(key):
                if str(key).lstrip("-").isdigit():
                    return int(key)
                name, _, nth = str(key).partition("#"); nth = int(nth or 1)
                hits = [i_ for i_, w_ in enumerate(heard_w) if re.sub(r"[^a-z0-9']", "", w_.lower()) == name.lower()]
                if len(hits) < nth:
                    print("   !! gap word not found:", key, heard_w); return -1
                return hits[nth - 1]
            for wi, sec in sorted(((_wi(k_), v_) for k_, v_ in (ph.get("gaps") or {}).items()), reverse=True):
                if w0 < wi <= w1:
                    y = np.concatenate([y[:cuts[w0]], open_gap(y[cuts[w0]:cuts[w1 + 1]], cuts[wi] - cuts[w0], sec), y[cuts[w1 + 1]:]]) if False else _gap_abs(y, cuts, wi, sec)
            y = y[cuts[w0]: (cuts[w1 + 1] if w1 + 1 < len(cuts) - 1 else len(y))].copy()
            f = int(0.008 * SR); y[:f] *= np.linspace(0, 1, f); y[-f:] *= np.linspace(1, 0, f)
            y = trim(y); ph["_heard"] = heard_w[w0:w1 + 1]
        if ph.get("pauses"):
            y, _ = set_pauses(y, ph["pauses"], minlen=ph.get("minpause", 0.10))
        if ph.get("tempo", 1.0) != 1.0:
            import librosa
            y = librosa.effects.time_stretch(y, rate=ph["tempo"]).astype(np.float32)
        y = y * (0.07 / (active_rms(y) + 1e-9))
        chain = ph.get("chain", spec.get("chain", "warm"))
        y2, dmax, dfrac = process(y, chain)
        y2 = y2 * S.db(ph.get("gain_db", 0.0))
        if "start" not in ph:           # anchored by its end instead
            ph["start"] = round(ph["end"] - (len(y) / SR - 0.16 - 0.025), 3)
        s = int(ph["start"] * SR) - int(0.025 * SR)
        e = min(s + len(y2), n)
        dry[s:e] += y2[: e - s]
        c = CHAINS[chain]
        wet[s:e] += y2[: e - s] * c["room"]
        info.append(dict(id=ph["id"], key=ph.get("key", ph["id"]), start=ph["start"], end=round(ph["start"] + len(y) / SR - 0.16 - 0.025, 3), file=ph["file"], deess_max_db=round(dmax, 1), pauses=[round((b - a) / SR, 2) for a, b in find_pauses(y)]))
    rt = CHAINS[spec.get("chain", "warm")]["rt"]
    out = dry + S.reverb(wet, rt=rt, pre=0.004, bright=7000, seed=21, size=0.5) if np.abs(wet).max() > 0 else dry
    # level: speech at about -19 LUFS, peaks under -4 dBFS
    L = S.lufs(out)
    out = out * S.db(-19.0 - L)
    pk = np.abs(out).max()
    if pk > 0.63:
        out, _ = S.limiter(out, ceiling_db=-4.0, rel=0.08)
    S.write(os.path.join(d, "voice.wav"), out)
    json.dump(info, open(os.path.join(d, "voice_phrases.json"), "w"), indent=1)
    print(f"film{film}/voice.wav  {S.lufs(out):.1f} LUFS  peak {20*np.log10(np.abs(out).max()):.1f} dBFS")
    for i in info:
        print(i)
    return out, info


def words(film):
    """word-level times: each phrase is recognised on its own (its start and end are known exactly from the edit),
    word edges inside it come from the recogniser and are snapped to the nearest dip in loudness."""
    import score as sc, librosa
    from scripts import FILMS
    d = os.path.join(ROOT, f"film{film}")
    a16, _ = librosa.load(os.path.join(d, "voice.wav"), sr=16000)
    info = json.load(open(os.path.join(d, "voice_phrases.json")))
    say = {p["id"]: p["say"] for p in FILMS[film]}
    for k_, v_ in EXTRA_SAY.get(film, {}).items():
        say[k_] = v_
    out = []
    for ph in info:
        i0 = max(int((ph["start"] - 0.03) * 16000), 0); i1 = int((ph["end"] + 0.04) * 16000)
        clip = np.concatenate([np.zeros(4000, np.float32), a16[i0:i1], np.zeros(4000, np.float32)])
        ws = sc.transcribe(clip)
        off = i0 / 16000 - 0.25
        for n_, x in enumerate(ws):
            t0 = x["t0"] + off; t1 = x["t1"] + off
            if n_ == 0:
                t0 = ph["start"]
            if n_ == len(ws) - 1:
                t1 = ph["end"]
            t0 = min(max(t0, ph["start"]), ph["end"]); t1 = max(min(t1, ph["end"]), t0 + 0.04)
            out.append(dict(w=x["w"].strip(), t0=round(t0, 3), t1=round(t1, 3), phrase=ph.get("key", ph["id"]), conf=x["p"]))
    heard = " ".join(x["w"] for x in out)
    whole = " ".join(x["w"] for x in sc.transcribe(a16))
    ids = [i["id"] for k, i in enumerate(info) if k == 0 or info[k - 1]["id"] != i["id"]]
    script = " ".join(say[i] for i in ids)
    res = dict(film=film, script=script, heard=heard, heard_in_one_pass=whole, wer=round(float(sc.wer(script, heard)), 3), wer_one_pass=round(float(sc.wer(script, whole)), 3),
               phrases=[dict(id=i.get("key", i["id"]), text=say[i["id"]], t0=i["start"], t1=i["end"]) for i in info], words=out)
    json.dump(res, open(os.path.join(d, "words.json"), "w"), indent=1)
    print("WER per phrase:", res["wer"], " whole track in one pass:", res["wer_one_pass"]); print("heard:", heard); print("one pass:", whole)
    return res


EXTRA_SAY = {}

if __name__ == "__main__":
    f = int(sys.argv[1]); build(f)
    if "--nowords" not in sys.argv:
        words(f)
