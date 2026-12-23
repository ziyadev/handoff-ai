"""trackdbg.py music_filmN t0 t1 [t0 t1 ...]: level of every track (after its own effects and gain) in the windows, and its spectral centre."""
import sys, importlib, numpy as np
import synth as S
mod = importlib.import_module(sys.argv[1]); M = mod.M
wins = [(float(sys.argv[i]), float(sys.argv[i + 1])) for i in range(2, len(sys.argv) - 1, 2)]
n = int(M.dur * S.SR)
print("track".ljust(10), "stem ", " ".join(f"{a:5.1f}-{b:<5.1f}" for a, b in wins), " hi(>4k) share")
for name, d in M.tr.items():
    y = d["t"].buf[:n]
    y = (d["fx"](y)[:n] if d["fx"] else y) * d["gain"]
    lv = []
    for a, b in wins:
        seg = y[int(a * S.SR):int(b * S.SR)]; lv.append(20 * np.log10(np.sqrt((seg ** 2).mean()) + 1e-9))
    hi = S.hp(y, 4000, 2); sh = 10 * np.log10(((hi ** 2).mean() + 1e-12) / ((y ** 2).mean() + 1e-12))
    print(name.ljust(10), d["stem"].ljust(5), " ".join(f"{v:11.1f}" for v in lv), f"  {sh:6.1f} dB")
