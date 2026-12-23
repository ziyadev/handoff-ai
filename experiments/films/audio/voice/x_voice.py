"""Variants of a finished voice track: move lines, insert time, add one new line.
make(base, out, lang, dur, moves=[(t0, t1, new_t0)], insert=(at, length), new=dict(id, text, file, start, chain, cut, tempo, pauses))"""
import os, sys, json, re
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(HERE); sys.path.insert(0, HERE); sys.path.insert(0, ROOT)
import numpy as np, soundfile as sf
import build as B, synth as S
SR = B.SR


def act_rms(y):
    m = np.abs(y).max(axis=1) if y.ndim > 1 else np.abs(y)
    e = B.envdb(m.astype(np.float32), 0.03); a = e > np.percentile(e, 95) - 25
    return float(np.sqrt((y[a] ** 2).mean()))


def make(base, out, lang, dur, moves=(), insert=None, new=None):
    bd, od = os.path.join(ROOT, base), os.path.join(ROOT, out); os.makedirs(od, exist_ok=True)
    v, sr = sf.read(os.path.join(bd, "voice.wav"), dtype="float32", always_2d=True); assert sr == SR
    wj = json.load(open(os.path.join(bd, "words.json"))); ph = json.load(open(os.path.join(bd, "voice_phrases.json")))
    n = int(dur * SR); o = np.zeros((n, 2), np.float32)

    def tmap(t):
        for t0, t1, nt in moves:
            if t0 <= t < t1:
                return t - t0 + nt
        if insert and t >= insert[0]:
            return t + insert[1]
        return t
    # audio: everything outside the moved ranges, shifted after the insert; then the moved ranges
    keep = v.copy(); f = int(0.02 * SR)
    for t0, t1, nt in moves:
        a, b = int(t0 * SR), int(t1 * SR); seg = v[a:b].copy(); seg[:f] *= np.linspace(0, 1, f)[:, None]; seg[-f:] *= np.linspace(1, 0, f)[:, None]
        keep[a:b] = 0
        s = int(nt * SR); o[s:s + len(seg)] += seg[: n - s]
    if insert:
        a = int(insert[0] * SR); L = int(insert[1] * SR)
        o[:a] += keep[:a]; m = min(len(keep) - a, n - a - L); o[a + L:a + L + m] += keep[a:a + m]
    else:
        m = min(len(keep), n); o[:m] += keep[:m]
    words = [dict(w, t0=round(tmap(w["t0"]), 3), t1=round(tmap(w["t0"]) + w["t1"] - w["t0"], 3)) for w in wj["words"]]
    phrases = [dict(p, t0=round(tmap(p["t0"]), 3), t1=round(tmap(p["t0"]) + p["t1"] - p["t0"], 3)) for p in wj["phrases"]]
    for p in ph:
        d_ = p["end"] - p["start"]; p["start"] = round(tmap(p["start"]), 3); p["end"] = round(p["start"] + d_, 3)
    if new:
        y = B.trim(B.load_take(os.path.join(ROOT, new["file"])))
        if new.get("cut"):
            a, b = new["cut"]; y = y[int(a * SR): int(b * SR)].copy(); y[-int(0.03 * SR):] *= np.linspace(1, 0, int(0.03 * SR)); y = np.concatenate([y, np.zeros(int(0.16 * SR), np.float32)])
        if new.get("pauses"):
            y, _ = B.set_pauses(y, new["pauses"], minlen=0.15)
        if new.get("tempo", 1.0) != 1.0:
            import librosa
            y = librosa.effects.time_stretch(y, rate=new["tempo"]).astype(np.float32)
        y = y * (0.07 / (B.active_rms(y) + 1e-9))
        y2, _, _ = B.process(y, new.get("chain", "warm"))
        c = B.CHAINS[new.get("chain", "warm")]
        wet = np.zeros((len(y2) + SR, 2), np.float32); wet[:len(y2)] = y2 * c["room"]
        y3 = np.concatenate([y2, np.zeros((SR, 2), np.float32)]) + S.reverb(wet, rt=c["rt"], pre=0.004, bright=7000, seed=21, size=0.5)
        y3 = y3 * (act_rms(v) / act_rms(y2)) * S.db(new.get("gain_db", 0.0))
        s = int(new["start"] * SR) - int(0.025 * SR); e = min(s + len(y3), n); o[s:e] += y3[: e - s]
        t0 = new["start"]; t1 = round(t0 + len(y) / SR - 0.185, 3)
        # words of the new line
        import librosa
        clip = np.concatenate([np.zeros(4000, np.float32), librosa.resample(y, orig_sr=SR, target_sr=16000), np.zeros(4000, np.float32)])
        if lang == "ar":
            import ar_score as A
            ws = A.transcribe(clip); heard = " ".join(w["w"] for w in ws)
        else:
            import score as sc
            tmp = os.path.join(od, "_x.wav"); sf.write(tmp, clip, 16000); ws = sc.transcribe(tmp); os.remove(tmp); heard = " ".join(w["w"] for w in ws)
        sw = [w for w in re.sub(r"[.؟!،:…]", " ", new["text"]).split() if w] if lang == "ar" else new["text"].split()
        if len(ws) == len(sw):
            ts = [(t0 + w["t0"] - 0.25 - 0.025, t0 + w["t1"] - 0.25 - 0.025, w["p"]) for w in ws]
        else:
            tot = sum(len(w) + 1 for w in sw); t = t0; ts = []
            for w in sw:
                dt = (t1 - t0) * (len(w) + 1) / tot; ts.append((t, t + dt, 0.0)); t += dt
        nw = []
        for k, (w, (a, b, p)) in enumerate(zip(sw, ts)):
            a = t0 if k == 0 else min(max(a, t0), t1); b = t1 if k == len(sw) - 1 else max(min(b, t1), a + 0.04)
            nw.append(dict(w=w, t0=round(a, 3), t1=round(b, 3), phrase=new["id"], conf=p))
        words += nw; phrases.append(dict(id=new["id"], text=new["text"], t0=t0, t1=t1, heard=heard))
        ph.append(dict(id=new["id"], key=new["id"], start=t0, end=t1, file=new["file"]))
        print("new line", new["id"], t0, t1, "| heard:", heard)
    words.sort(key=lambda w: w["t0"]); phrases.sort(key=lambda p: p["t0"]); ph.sort(key=lambda p: p["start"])
    pk = np.abs(o).max()
    if pk > 0.64:
        o, _ = S.limiter(o, ceiling_db=-4.0, rel=0.08)
    S.write(os.path.join(od, "voice.wav"), o)
    wj.update(film=out.replace("film", ""), words=words, phrases=phrases)
    wj["script"] = " ".join(p["text"] for p in phrases); wj.pop("heard_in_one_pass", None); wj.pop("wer_one_pass", None)
    json.dump(wj, open(os.path.join(od, "words.json"), "w"), ensure_ascii=False, indent=1)
    json.dump(ph, open(os.path.join(od, "voice_phrases.json"), "w"), ensure_ascii=False, indent=1)
    print(out, "voice %.1f LUFS, %.2f s" % (S.lufs(o), len(o) / SR)); print([(p["id"], p["t0"], p["t1"]) for p in phrases][-6:])
