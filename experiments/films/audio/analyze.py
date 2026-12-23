"""Measure a mix: analyze.py file.wav [--bpm 100] [--png out.png] [--marks 9.6,19.2]"""
import sys, argparse, numpy as np, soundfile as sf, librosa
import matplotlib; matplotlib.use("Agg"); import matplotlib.pyplot as plt
import pyloudnorm as pyln
from scipy import signal
ap = argparse.ArgumentParser(); ap.add_argument("f"); ap.add_argument("--bpm", type=float); ap.add_argument("--png"); ap.add_argument("--marks", default="")
ap.add_argument("--offset", type=float, default=0.0)
a = ap.parse_args()
y, sr = sf.read(a.f, always_2d=True); y = y[:, :2] if y.shape[1] > 1 else np.repeat(y, 2, 1)
m = y.mean(axis=1)
meter = pyln.Meter(sr)
I = meter.integrated_loudness(y)
up = signal.resample_poly(y, 4, 1, axis=0); tp = 20 * np.log10(np.abs(up).max() + 1e-12)
# short-term loudness (3 s, hop 0.5)
st = []
for s in range(0, len(y) - 3 * sr, sr // 2):
    seg = y[s:s + 3 * sr]
    z = meter.integrated_loudness(seg) if np.abs(seg).max() > 1e-4 else -70
    st.append(max(z, -70))
st = np.array(st); act = st[st > -40]
lra = np.percentile(act, 95) - np.percentile(act, 10) if len(act) else 0
rms = 20 * np.log10(np.sqrt((y ** 2).mean()) + 1e-12)
corr = np.corrcoef(y[:, 0], y[:, 1])[0, 1]
mono_drop = 20 * np.log10(np.sqrt((m ** 2).mean()) / (np.sqrt((y ** 2).mean()) + 1e-12) + 1e-12)
side = (y[:, 0] - y[:, 1]) / 2
print(f"{a.f}: dur {len(y)/sr:.2f}s  I {I:.1f} LUFS  TP {tp:.1f} dBTP  crest(PLR) {tp - I:.1f}  LRA~{lra:.1f}  L/R corr {corr:.2f}  mono drop {mono_drop:.1f} dB  side/mid {20*np.log10(np.sqrt((side**2).mean())/(np.sqrt((m**2).mean())+1e-12)+1e-12):.1f} dB")
# octave bands
f, P = signal.welch(m, sr, nperseg=8192)
bands = [(20, 60), (60, 120), (120, 250), (250, 500), (500, 1000), (1000, 2000), (2000, 4000), (4000, 8000), (8000, 16000)]
tot = P.sum()
print("bands dB rel total: " + "  ".join(f"{lo}-{hi}:{10*np.log10(P[(f>=lo)&(f<hi)].sum()/tot+1e-12):.1f}" for lo, hi in bands))
# side content below 120 Hz (should be tiny for phone/mono/vinyl safety)
fs, Ps = signal.welch(side, sr, nperseg=8192)
print(f"side energy <120Hz rel mid <120Hz: {10*np.log10(Ps[fs<120].sum()/(P[f<120].sum()+1e-20)+1e-12):.1f} dB")
if a.bpm:
    on = librosa.onset.onset_detect(y=m.astype(np.float32), sr=sr, hop_length=128, backtrack=False, units="time")
    g = 60 / a.bpm / 4
    d = ((on - 0.0063 - a.offset + g / 2) % g) - g / 2   # 6.3 ms = measured detector bias
    print(f"onsets {len(on)}: median offset to 16th grid {np.median(d)*1000:.1f} ms, MAD {np.median(np.abs(d-np.median(d)))*1000:.1f} ms, within 20ms: {np.mean(np.abs(d)<0.02)*100:.0f}%")
if a.png:
    fig, ax = plt.subplots(3, 1, figsize=(18, 10), gridspec_kw=dict(height_ratios=[3, 1, 1]))
    Sx = librosa.amplitude_to_db(np.abs(librosa.stft(m.astype(np.float32), n_fft=4096, hop_length=512)), ref=1.0)
    librosa.display.specshow(Sx, sr=sr, hop_length=512, x_axis="time", y_axis="log", ax=ax[0], vmin=-90, vmax=0, cmap="magma")
    ax[0].set_ylim(30, 20000)
    marks = [float(x) for x in a.marks.split(",") if x]
    for k in marks:
        for q in ax: q.axvline(k, color="cyan", lw=0.8)
    tt = np.arange(len(st)) * 0.5 + 1.5
    ax[1].plot(tt, st); ax[1].set_ylim(-45, -5); ax[1].set_xlim(0, len(y) / sr); ax[1].set_ylabel("short-term LUFS"); ax[1].grid(alpha=.3)
    hop = sr // 100
    e = 20 * np.log10(np.sqrt((m[: len(m) // hop * hop].reshape(-1, hop) ** 2).mean(axis=1)) + 1e-6)
    ax[2].plot(np.arange(len(e)) / 100, e, lw=0.5); ax[2].set_ylim(-80, 0); ax[2].set_xlim(0, len(y) / sr); ax[2].set_ylabel("10ms RMS dB"); ax[2].grid(alpha=.3)
    for q in ax[:1]: q.set_xlim(0, len(y) / sr)
    plt.tight_layout(); plt.savefig(a.png, dpi=70)
