"""pick takes and cut a film's voice: assemble.py <film>   (plans below; overrides in PLAN entries)"""
import sys, os, json
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(HERE); sys.path.insert(0, HERE); sys.path.insert(0, ROOT)
import scripts

W = {  # what counts as a good take, per film
 1: dict(range_st=1.0, slope=0.08, e_sd=0.5, wps=1.0, oct=-12, f0=0.0),
 3: dict(range_st=0.6, slope=0.06, e_sd=0.4, wps=-1.2, oct=-12, f0=-0.03),
 5: dict(range_st=1.2, slope=0.08, e_sd=0.8, wps=-0.3, oct=-10, f0=0.0),
}


def pick(film, scores, pid, want=None):
    import score as _sc
    say = {p["id"]: p["say"] for p in scripts.FILMS[film]}.get(pid)
    if say:
        for k, v in scores.items():
            if k.startswith(pid + "_"):
                v["wer"] = float(_sc.wer(say, v.get("hyp", "")))
    c = [(k, v) for k, v in scores.items() if k.startswith(pid + "_") and v.get("wer", 1) == 0 and v.get("minp", 0) >= 0.25]
    if not c:
        c = [(k, v) for k, v in scores.items() if k.startswith(pid + "_")]
        c.sort(key=lambda kv: kv[1].get("wer", 1))
        print("   !! no clean take for", pid, "-> least bad:", c[0][0] if c else None)
        return (c[0][0] if c else None)
    w = dict(W[film]); w.update(want or {})
    def sc(v):
        return sum(w[k] * v.get(k, 0) for k in ("range_st", "slope", "e_sd", "wps", "oct", "f0")) + w.get("end_st", 0) * v.get("end_st", 0) + w.get("dur", 0) * v.get("speech", 0)
    c.sort(key=lambda kv: -sc(kv[1]))
    return c[0][0]


def assemble(film, plan, takes_dir, chain, dur, dirs=None):
    import build as B
    spec = dict(chain=chain, dur=dur, phrases=[])
    for ph in plan:
        d = ph.get("dir", takes_dir)
        scores = json.load(open(os.path.join(ROOT, d, "scores.json")))
        take = ph.get("take") or pick(film, scores, ph["id"], ph.get("want"))
        e = dict(id=ph["id"], key=ph.get("key", ph["id"]), file=os.path.join(d, take))
        for k in ("start", "end", "part", "pauses", "words", "gaps", "gain_db", "chain", "cut", "tempo", "minpause"):
            if k in ph:
                e[k] = ph[k]
        spec["phrases"].append(e)
    os.makedirs(os.path.join(ROOT, f"film{film}"), exist_ok=True)
    json.dump(spec, open(os.path.join(ROOT, f"film{film}", "voice_spec.json"), "w"), indent=1)
    B.build(film)
    return B.words(film)
