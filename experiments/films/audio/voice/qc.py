"""qc.py <film>: clicks, noise floor between phrases, per-phrase pitch and pace of the finished voice track."""
import sys, os, json, numpy as np, soundfile as sf, parselmouth
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
film = int(sys.argv[1]); d = os.path.join(ROOT, f"film{film}")
y, sr = sf.read(os.path.join(d, "voice.wav")); m = y.mean(axis=1)
info = json.load(open(os.path.join(d, "voice_phrases.json"))); W = json.load(open(os.path.join(d, "words.json")))
# clicks: a jump between neighbouring samples far above what the local signal does
dif = np.abs(np.diff(m)); hop = 480
loc = np.array([dif[i:i + hop].mean() for i in range(0, len(dif) - hop, hop)]) + 1e-7
pk = np.array([dif[i:i + hop].max() for i in range(0, len(dif) - hop, hop)])
ratio = pk / np.convolve(loc, np.ones(9) / 9, "same")
bad = [(round(i * hop / sr, 3), round(float(ratio[i]), 1)) for i in np.where((ratio > 25) & (pk > 0.02))[0]]
print("click suspects (time, ratio):", bad[:12])
gaps = np.ones(len(m), bool)
for ph in info:
    gaps[int((ph["start"] - 0.1) * sr): int((ph["end"] + 0.6) * sr)] = False
print("level between phrases: %.1f dBFS (peak %.1f)" % (20 * np.log10(np.sqrt((m[gaps] ** 2).mean()) + 1e-9), 20 * np.log10(np.abs(m[gaps]).max() + 1e-9)))
snd = parselmouth.Sound(m, sr)
fl, ce = (120, 600) if film == 1 else (55, 400)
pit = snd.to_pitch_ac(time_step=0.01, pitch_floor=fl, pitch_ceiling=ce); t = pit.xs(); f0 = pit.selected_array["frequency"]
meds = []
for ph in info:
    sel = (t >= ph["start"]) & (t <= ph["end"]) & (f0 > 0); ff = f0[sel]
    nw = len([x for x in W["words"] if x["phrase"] == ph.get("key", ph["id"])])
    if len(ff) < 5:
        continue
    st = 12 * np.log2(ff / np.median(ff)); meds.append(np.median(ff))
    print(f"  {ph.get('key', ph['id']):3s} {ph['start']:6.2f}-{ph['end']:6.2f}  f0 med {np.median(ff):4.0f} Hz  range(p5-p95) {np.percentile(st,95)-np.percentile(st,5):4.1f} st  last-200ms vs median {12*np.log2(np.median(ff[-12:])/np.median(ff)):+5.1f} st  {nw/(ph['end']-ph['start']):.1f} words/s")
meds = np.array(meds)
print("phrase medians spread: %.1f st (flat delivery would be near 0-1)" % (12 * np.log2(meds.max() / meds.min())))
