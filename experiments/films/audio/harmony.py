"""harmony.py file.wav --scale D:maj [--from t0 --to t1]: how much pitched energy is outside the scale, and a roughness curve."""
import sys, argparse, numpy as np, soundfile as sf, librosa, warnings
warnings.filterwarnings("ignore")
ap = argparse.ArgumentParser(); ap.add_argument("f"); ap.add_argument("--scale", default="D:maj"); ap.add_argument("--from", dest="t0", type=float, default=0); ap.add_argument("--to", dest="t1", type=float)
a = ap.parse_args()
y, sr = librosa.load(a.f, sr=22050, mono=True, offset=a.t0, duration=(a.t1 - a.t0) if a.t1 else None)
yh = librosa.effects.harmonic(y, margin=3)
C = librosa.feature.chroma_cqt(y=yh, sr=sr, hop_length=1024, bins_per_octave=36, fmin=130.81, n_octaves=5)
root, mode = a.scale.split(":")
r = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"].index(root)
steps = {"maj": [0, 2, 4, 5, 7, 9, 11], "min": [0, 2, 3, 5, 7, 8, 10], "pent": [0, 2, 4, 7, 9]}[mode]
inscale = np.zeros(12, bool); inscale[[(r + s) % 12 for s in steps]] = True
e = (C ** 2)
rms = librosa.feature.rms(y=y, hop_length=1024)[0][: C.shape[1]]
w = rms / (rms.sum() + 1e-9)
out = (e[~inscale].sum(0) / (e.sum(0) + 1e-9))
print(f"{a.f} [{a.t0}-{a.t1}] scale {a.scale}: energy outside scale, loudness-weighted mean {100*(out*w).sum():.1f}%   90th pct {100*np.percentile(out[rms>rms.max()*0.05],90):.1f}%")
names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
tot = (e * w).sum(1); tot /= tot.sum()
print("  pitch-class share: " + " ".join(f"{names[i]}{'' if inscale[i] else '*'}:{100*tot[i]:.0f}" for i in range(12)))
t = np.arange(C.shape[1]) * 1024 / sr + a.t0
bad = [(round(float(t[i]), 1), round(float(100 * out[i]))) for i in range(len(out)) if out[i] > 0.45 and rms[i] > rms.max() * 0.15]
print("  moments with >45% outside:", bad[:30], "..." if len(bad) > 30 else "")
