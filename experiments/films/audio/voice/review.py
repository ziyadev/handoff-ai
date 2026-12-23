"""review takes of a film: review.py <film> <takes_dir>  -> table per phrase, writes <dir>/scores.json"""
import sys, os, glob, json
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import score as sc, scripts
film = int(sys.argv[1]); d = sys.argv[2]
cp = os.path.join(d, "scores.json"); cache = json.load(open(cp)) if os.path.exists(cp) else {}
for ph in scripts.FILMS[film]:
    fs = sorted(glob.glob(os.path.join(d, ph["id"] + "_*.wav")))
    if not fs: continue
    print(f"--- {ph['id']}: {ph['say']}")
    for f in fs:
        k = os.path.basename(f)
        if k not in cache:
            p, w = sc.score(f, ph["say"]); p["words"] = w; cache[k] = p
        p = cache[k]
        print(f"   {k:14s} wer {p['wer']:.2f} minp {p['minp']:.2f} dur {p['dur']:5.2f} speech {p['speech']:5.2f} wps {p['wps']:4.2f} f0 {p['f0']:5.0f} rng {p['range_st']:4.1f} sd {p['sd_st']:4.2f} slope {p['slope']:5.1f} oct {p['oct']:.2f} e_sd {p['e_sd']:4.1f} end {p.get('end_st',0):5.1f} | {p['hyp']}")
json.dump(cache, open(cp, "w"))
