"""Arabic voices: score takes, choose, cut to the English slots, write filmNar/voice.wav, voice_phrases.json, words.json.
usage: ar_build.py score N | ar_build.py build N"""
import os, sys, json, glob, re
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(HERE); sys.path.insert(0, HERE); sys.path.insert(0, ROOT)
import numpy as np
import build as B, ar_score as A, scripts_ar as SA
SR = B.SR
HAND = re.compile(r"handoff|hand off|هاند\s?[اأ]?و?ف+|هند\s?[اأ]?وف+|هاندو?ف")
W = {1: dict(range_st=1.0, slope=0.08, e_sd=0.5, wps=1.0, oct=-12), 3: dict(range_st=0.6, slope=0.06, e_sd=0.4, wps=-1.2, oct=-12, f0=-0.03), 5: dict(range_st=1.2, slope=0.08, e_sd=0.8, wps=-0.3, oct=-10)}
CHAIN = {1: "warm", 3: "close", 5: "comic"}
DUR = {1: 53.07, 3: 58.0, 5: 49.333}


def refhyp(say, hyp):
    return HAND.sub("handoff", A.norm(say)), HAND.sub("handoff", A.norm(hyp))


def pieces(y, minlen=0.15):
    ps = B.find_pauses(y, minlen=minlen); cuts = [0] + [(a + b) // 2 for a, b in ps] + [len(y)]
    return [round(len(B.trim(y[cuts[i]:cuts[i + 1]].copy())) / SR - 0.185, 3) for i in range(len(cuts) - 1)], [round((b - a) / SR, 2) for a, b in ps]


def score(film, tag=""):
    import score as sc, librosa
    d = os.path.join(ROOT, f"voice/ar/takes/f{film}{tag}"); cp = os.path.join(d, "scores.json")
    cache = json.load(open(cp)) if os.path.exists(cp) else {}
    say = {p["id"]: p["say"] for p in SA.FILMS[film]}; say.update(EXTRA.get(film, {}))
    for f in sorted(glob.glob(d + "/*.wav")):
        k = os.path.basename(f)
        if k in cache:
            continue
        y = B.trim(B.load_take(f))
        a16 = librosa.resample(y, orig_sr=SR, target_sr=16000)
        ws = A.transcribe(np.concatenate([np.zeros(4000, np.float32), a16, np.zeros(4000, np.float32)]))
        for w in ws:
            w["t0"] -= 0.25; w["t1"] -= 0.25
        # the model sometimes repeats the last word or babbles on after the line: keep the shortest run of words that matches the script best
        r0 = refhyp(say[k.split("_")[0]], "")[0].replace(" ", "")
        best = (9, len(ws))
        for n_ in range(1, len(ws) + 1):
            h_ = refhyp("", " ".join(w["w"] for w in ws[:n_]))[1].replace(" ", "")
            c_ = A.lev(r0, h_) / max(len(r0), 1)
            if c_ < best[0] - 1e-9:
                best = (c_, n_)
        cut = None
        if ws and best[1] < len(ws):
            t1 = ws[best[1] - 1]["t1"]; t2 = ws[best[1]]["t0"]
            e = B.envdb(y, 0.02); ref_ = np.percentile(e, 95)
            i0, i1 = int(max(t1 - 0.05, 0) * SR), int(min(max(t2, t1 + 0.1) + 0.05, len(y) / SR) * SR)
            ic = i0 + int(np.argmin(e[i0:i1])) if i1 > i0 else i0
            cut = [0.0, round(ic / SR, 3)]
            y = y[:ic].copy(); f2 = int(0.03 * SR); y[-f2:] *= np.linspace(1, 0, f2); y = np.concatenate([y, np.zeros(int(0.16 * SR), np.float32)])
            ws = ws[:best[1]]
        elif ws and len(y) / SR - 0.16 - ws[-1]["t1"] > 0.45:      # sound goes on after the last word: breath, hum, babble
            t1 = ws[-1]["t1"]
            e = B.envdb(y, 0.02)
            i0, i1 = int(max(t1 - 0.03, 0) * SR), int(min(t1 + 0.35, len(y) / SR) * SR)
            ic = i0 + int(np.argmin(e[i0:i1]))
            cut = [0.0, round(ic / SR, 3)]
            y = y[:ic].copy(); f2 = int(0.03 * SR); y[-f2:] *= np.linspace(1, 0, f2); y = np.concatenate([y, np.zeros(int(0.16 * SR), np.float32)])
        hyp = " ".join(w["w"] for w in ws)
        r, h = refhyp(say[k.split("_")[0]], hyp)
        import soundfile as _sf, tempfile
        tmpf = os.path.join(d, "_tmp_prosody.wav"); _sf.write(tmpf, y, SR)
        p = sc.prosody(tmpf); os.remove(tmpf)
        pc, pauses = pieces(y)
        p["cut"] = cut
        p.update(hyp=hyp, minp=min([w["p"] for w in ws], default=0), cer=round(A.lev(r.replace(" ", ""), h.replace(" ", "")) / max(len(r.replace(" ", "")), 1), 3),
                 wer=round(A.lev(r.split(), h.split()) / max(len(r.split()), 1), 3), len=round(len(y) / SR - 0.185, 3), pieces=pc, pauses=pauses, wps=round(len(r.split()) / max(p["speech"], 0.1), 2))
        cache[k] = p
        print(f"{k:12s} cut {str(cut):14s} len {p['len']:5.2f} cer {p['cer']:.2f} wer {p['wer']:.2f} minp {p['minp']:.2f} rng {p['range_st']:4.1f} f0 {p['f0']:5.0f} oct {p['oct']:.2f} pieces {pc} | {hyp}", flush=True)
        json.dump(cache, open(cp, "w"), ensure_ascii=False, indent=0)
    return cache


EXTRA = {}
# slots: id -> list of parts (start, latest end) or ("end", end) for a part anchored by its end. From the English cut.
SLOTS = {
 1: dict(a=[(0.55, 3.1)], b=[(3.25, 5.12)], c=[(5.2, 10.3)], d=[(10.5, 14.9)], e=[(15.1, 19.05)], f=[(20.27, 20.93), (21.0, 24.9)], g=[(25.2, 30.1)], h=[(30.2, 34.9)],
         i=[(35.0, 38.05)], j=[(38.15, 41.03)], k=[(41.1, 42.85)], lm=[(42.95, 43.8), ("end", 44.42)], n=[(46.65, 51.0)]),
 3: dict(a=[(0.3, 3.5), (3.7, 6.6)], b=[(7.0, 9.4)], c=[(9.6, 12.0)], d=[(12.2, 16.0)], e=[(16.2, 21.3)], f=[(21.5, 23.4), (23.5, 26.0)], g=[(26.2, 28.8)], h=[(29.0, 30.6), (30.7, 32.55)],
         i=[(32.68, 34.75)], j=[(37.2, 40.2)], k=[(40.6, 47.5)], l=[(48.0, 52.7)], m=[(53.05, 56.0)]),
 5: dict(a=[(1.3, 3.5)], b=[(3.6, 7.15)], c=[(7.25, 9.9)], d=[(10.0, 14.7)], e=[(14.8, 17.5)], f=[(17.6, 21.6)], g=[(21.7, 22.9)], h=[(23.0, 26.4)], i=[(26.5, 29.4)], j=[(29.5, 34.5)],
         k=[(34.6, 37.1)], l=[(37.2, 40.1)], m=[(40.2, 44.9)], z=[(45.0, 47.25)]),
}
# the English line lengths: an Arabic line of about the same length keeps the comic stops and the picture's rhythm
MAXT = 1.08
MAXPAUSE = {1: 0.3, 3: 0.5, 5: 0.38}


def choose(film, pid, scores, slots, over):
    cands = [(k, v) for k, v in scores.items() if k.split("_")[0] == pid]
    if over.get("take"):
        cands = [(k, v) for k, v in cands if k == over["take"]]
    n = len(slots)
    out = []
    for k, v in cands:
        pc = v["pieces"]
        if n > 1 and len(pc) != n:
            # join neighbouring pieces at the shortest pauses until the count fits
            if len(pc) < n:
                continue
            ps = list(v["pauses"]); pc = list(pc); split = sorted(sorted(range(len(ps)), key=lambda i: -ps[i])[: n - 1])
            parts = []; a = 0
            for s in split + [len(pc) - 1]:
                parts.append(round(sum(pc[a:s + 1]) + sum(ps[a:s]), 3)); a = s + 1
            part_idx = [[0 if i == 0 else split[i - 1] + 1, s] for i, s in enumerate(split + [len(pc) - 1])]
        else:
            parts = pc if n > 1 else [v["len"] - sum(max(x - MAXPAUSE.get(film, 0.32), 0) for x in v["pauses"])]; part_idx = [[i, i] for i in range(n)] if n > 1 else None
        need = 1.0
        for (a, b), L in zip(slots, parts):
            room = (b - a) if a != "end" else 9
            need = max(need, L / room)
        w = W[film]
        live = sum(w[q] * v.get(q, 0) for q in w)
        bad = 100 * max(v["cer"] - 0.04, 0) + 30 * max(need - 1.0, 0) + (100 if need > MAXT else 0) + (6 if v["minp"] < 0.3 else 0)
        out.append((live - bad, k, need, parts, part_idx, v))
    out.sort(key=lambda x: -x[0])
    return out


def build(film, plan=None):
    plan = plan or {}
    scores = json.load(open(os.path.join(ROOT, f"voice/ar/takes/f{film}/scores.json")))
    spec = dict(chain=CHAIN[film], dur=DUR[film], phrases=[]); notes = []
    for pid, slots in SLOTS[film].items():
        over = plan.get(pid, {})
        c = choose(film, pid, scores, over.get("slots", slots), over)
        slots = over.get("slots", slots)
        if not c:
            print("!! nothing usable for", pid); notes.append(f"{pid}: NO TAKE"); continue
        sc_, k, need, parts, part_idx, v = c[0]
        tempo = round(min(max(need, 1.0), MAXT), 3) if need > 1.005 else 1.0
        print(f"{pid:3s} {k:10s} score {sc_:6.2f} cer {v['cer']:.2f} need x{need:.2f} parts {parts} rng {v['range_st']} | {v['hyp']}")
        if need > MAXT or v["cer"] > 0.12:
            notes.append(f"{pid}: {k} cer {v['cer']} needs x{need:.2f}")
        ph = next(p for p in SA.FILMS[film] if p["id"] == pid)
        for i, (a, b) in enumerate(slots):
            e = dict(id=pid, key=pid if len(slots) == 1 else f"{pid}{i + 1}", file=f"voice/ar/takes/f{film}/{k}", minpause=0.15)
            if len(slots) > 1:
                e["part"] = part_idx[i]
            if a == "end":
                e["end"] = b
            else:
                e["start"] = a
            if v.get("cut"):
                e["cut"] = v["cut"]
            if tempo != 1.0:
                e["tempo"] = tempo
            if len(slots) == 1 and v["pauses"] and "pauses" not in over:
                e["pauses"] = [min(x, MAXPAUSE.get(film, 0.32)) for x in v["pauses"]]
            for q in ("pauses", "gain_db", "chain"):
                if q in over:
                    e[q] = over[q]
            if ph.get("voice2"):
                e["chain"] = "calm"
            spec["phrases"].append(e)
    name = f"{film}ar"
    os.makedirs(os.path.join(ROOT, f"film{name}"), exist_ok=True)
    json.dump(spec, open(os.path.join(ROOT, f"film{name}", "voice_spec.json"), "w"), indent=1)
    out, info = B.build(name)
    words(film, info, notes)
    return notes


def split_say(say, n):
    """the script line cut into n parts at its sentence marks."""
    bits = [b.strip() for b in re.split(r"(?<=[.؟!،…])\s+", say.replace("...", "…")) if b.strip()]
    while len(bits) > n:      # join the shortest neighbours
        i = min(range(len(bits) - 1), key=lambda j: len(bits[j]) + len(bits[j + 1])); bits[i:i + 2] = [bits[i] + " " + bits[i + 1]]
    return [b.replace("…", "...") for b in bits]


def words(film, info, notes):
    import librosa
    d = os.path.join(ROOT, f"film{film}ar")
    a16, _ = librosa.load(os.path.join(d, "voice.wav"), sr=16000)
    say = {p["id"]: p["say"] for p in SA.FILMS[film]}
    groups = {}
    for ph in info:
        groups.setdefault(ph["id"], []).append(ph)
    out = []; phrases = []; heard_all = []; errs = []
    for pid, phs in groups.items():
        texts = split_say(say[pid], len(phs)) if len(phs) > 1 else [say[pid]]
        for ph, text in zip(phs, texts):
            i0 = max(int((ph["start"] - 0.03) * 16000), 0); i1 = int((ph["end"] + 0.04) * 16000)
            clip = np.concatenate([np.zeros(4000, np.float32), a16[i0:i1], np.zeros(4000, np.float32)])
            ws = A.transcribe(clip); off = i0 / 16000 - 0.25
            hyp = " ".join(w["w"] for w in ws); heard_all.append(hyp)
            r, h = refhyp(text, hyp)
            cer = A.lev(r.replace(" ", ""), h.replace(" ", "")) / max(len(r.replace(" ", "")), 1); errs.append((len(r), cer))
            sw = [w for w in re.sub(r"[.؟!،:…]", " ", text.replace("...", " ")).split() if w]
            if len(ws) == len(sw):
                ts = [(w["t0"] + off, w["t1"] + off, w["p"]) for w in ws]
            else:     # the recogniser split the words differently: spread the script's words over the phrase by their length
                tot = sum(len(A.norm(w)) + 1 for w in sw); t = ph["start"]; ts = []
                for w in sw:
                    dt = (ph["end"] - ph["start"]) * (len(A.norm(w)) + 1) / tot; ts.append((t, t + dt, 0.0)); t += dt
            for n_, (w, (t0, t1, p)) in enumerate(zip(sw, ts)):
                if n_ == 0:
                    t0 = ph["start"]
                if n_ == len(sw) - 1:
                    t1 = ph["end"]
                t0 = min(max(t0, ph["start"]), ph["end"]); t1 = max(min(t1, ph["end"]), t0 + 0.04)
                out.append(dict(w=w, t0=round(t0, 3), t1=round(t1, 3), phrase=ph["key"], conf=p))
            phrases.append(dict(id=ph["key"], text=text, t0=ph["start"], t1=ph["end"], heard=hyp, cer=round(cer, 3)))
            print(f"  {ph['key']:4s} {ph['start']:6.2f}-{ph['end']:6.2f} cer {cer:.2f} | {text} | {hyp}")
    tot = sum(n for n, _ in errs); cer_all = sum(n * c for n, c in errs) / max(tot, 1)
    whole = " ".join(w["w"] for w in A.transcribe(a16))
    script = " ".join(p["say"] for p in SA.FILMS[film])
    r, h = refhyp(script, whole)
    res = dict(film=f"{film}ar", language="ar", script=script, heard=" ".join(heard_all), heard_in_one_pass=whole, cer=round(cer_all, 3),
               wer_one_pass=round(A.lev(r.split(), h.split()) / max(len(r.split()), 1), 3), notes=notes, phrases=phrases, words=out)
    json.dump(res, open(os.path.join(d, "words.json"), "w"), ensure_ascii=False, indent=1)
    print("CER per phrase (weighted):", res["cer"], " WER whole track one pass:", res["wer_one_pass"]); print("one pass:", whole)


if __name__ == "__main__":
    cmd, film = sys.argv[1], int(sys.argv[2])
    if cmd == "score":
        score(film, sys.argv[3] if len(sys.argv) > 3 else "")
    else:
        import importlib
        try:
            plan = importlib.import_module(f"plan_ar{film}").PLAN
        except ModuleNotFoundError:
            plan = {}
        print("notes:", build(film, plan))
