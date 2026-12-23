import sys, os, json, subprocess, numpy as np
sys.path.insert(0, "voice"); sys.path.insert(0, ".")
import build as B, score as sc, synth as S
SR = S.SR
clips = [  # (label, file, last word to keep, chain)
 ("Film 1, option A (af_bella timbre)", "voice/aud1/f1_af_bella_cb.wav", "job", "warm"),
 ("Film 1, option B (am_puck timbre)", "voice/aud1/f1_am_puck_turbo.wav", "job", "warm"),
 ("Film 5, option A (bm_george timbre)", "voice/aud1/f5_bm_george_cb.wav", "button", "comic"),
 ("Film 5, option B (am_puck timbre)", "voice/aud1/f5_am_puck_cb.wav", "button", "comic"),
 ("Film 3, option A (am_onyx timbre)", "voice/aud1/f3_am_onyx_cb.wav", None, "close"),
 ("Film 3, option B (bm_lewis timbre)", "voice/aud1/f3_bm_lewis_cb.wav", None, "close"),
]
out = []; t = 0.3; marks = []
for label, f, last, chain in clips:
    y = B.load_take(f)
    if last:
        w = sc.transcribe(f)
        ends = [x["t1"] for x in w if x["w"].lower().strip(".,!?") == last]
        if ends:
            y = y[: int((ends[0] + 0.12) * SR)]
    y = B.trim(y); y = y * (0.07 / B.active_rms(y))
    y2, _, _ = B.process(y, chain)
    marks.append((round(t, 2), round(t + len(y2) / SR, 2), label, f))
    out.append((t, y2)); t += len(y2) / SR + 0.55
n = int((t + 0.2) * SR); mix = np.zeros((n, 2), np.float32)
for t0, y in out:
    s = int(t0 * SR); mix[s:s + len(y)] += y
mix += S.reverb(mix * 0.06, rt=0.35, pre=0.004, bright=7000, seed=21, size=0.5)
mix *= S.db(-17 - S.lufs(mix)); mix, _ = S.limiter(mix, -2.0)
S.write("voice/casting.wav", mix)
subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", "voice/casting.wav", "-codec:a", "libmp3lame", "-b:a", "192k", "casting.mp3"], check=True)
json.dump(marks, open("voice/casting_marks.json", "w"), indent=1)
for m in marks: print(m)
print("total", round(n / SR, 1))
