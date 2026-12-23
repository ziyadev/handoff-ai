"""score takes of film 5b: score5b.py <voice-dir>...   writes takes/<voice>/scores.json, prints a table. Run from audio/film5b with ../.venv/bin/python"""
import sys, os, glob, json
sys.path.insert(0, "../voice"); sys.path.insert(0, "..")
import score as sc
from faster_whisper import WhisperModel
sc._m = WhisperModel("small.en", device="cpu", compute_type="int8", cpu_threads=1)
from lines import LINES, ALT
for v in sys.argv[1:]:
    d = f"takes/{v}"; p = f"{d}/scores.json"; cache = json.load(open(p)) if os.path.exists(p) else {}
    for f in sorted(glob.glob(f"{d}/*_[0-9]*.wav")):
        k = os.path.basename(f)
        if k not in cache:
            ref = LINES[k[0]].replace("A I", "AI")
            pr, w = sc.score(f, ref); pr["words"] = w; pr["ref"] = ref
            for alt in ALT.get(k[0], []):
                e = round(float(sc.wer(alt, pr["hyp"])), 2)
                if e < pr["wer"]:
                    pr["wer"] = e; pr["ref"] = alt; pr["wps"] = round(len(sc.norm(alt)) / max(pr["speech"], 0.1), 2)
            # speech rate from first to last word, as recognised
            pr["span"] = round(w[-1]["t1"] - w[0]["t0"], 2) if w else 0; pr["nw"] = len(sc.norm(ref))
            cache[k] = pr
        q = cache[k]
        print(f"{v:10s} {k:9s} f0 {q['f0']:6.1f} rng {q['range_st']:5.1f} slope {q.get('slope',0):5.1f} oct {q.get('oct',0):.2f} e_sd {q.get('e_sd',0):4.1f} speech {q['speech']:5.2f} wps {q.get('wps',0):4.2f} wer {q.get('wer',-1):.2f} minp {q['minp']:.2f} | {q['hyp'][:90]}")
    json.dump(cache, open(p, "w"))
