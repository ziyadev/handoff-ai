import sys, glob, json, os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import score as sc
refs = json.loads(sys.argv[2]) if len(sys.argv) > 2 else {}
cache_p = "voice/score_cache3.json"; cache = json.load(open(cache_p)) if os.path.exists(cache_p) else {}
for f in sorted(glob.glob(sys.argv[1])):
    key = f + str(os.path.getmtime(f))
    if key not in cache:
        ref = next((v for k, v in refs.items() if os.path.basename(f).startswith(k)), None)
        p, w = sc.score(f, ref); p["words"] = w; cache[key] = p
    p = cache[key]
    print(f"{p['file']:30s} f0 {p['f0']:6.1f} rng {p['range_st']:5.1f} sd {p['sd_st']:5.2f} slope {p.get('slope',0):5.1f} oct {p.get('oct',0):.2f} e_sd {p.get('e_sd',0):4.1f} dur {p['dur']:5.2f} wps {p.get('wps',0):4.2f} wer {p.get('wer',-1):.2f} | {p['hyp'][:80]}")
json.dump(cache, open(cache_p, "w"))
