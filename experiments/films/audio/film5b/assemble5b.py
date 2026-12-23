"""Cut the film 5b voice. Run from audio/:  .venv/bin/python film5b/assemble5b.py [line=take.wav ...]
Picks one take per line by measurement (takes/<voice>/scores.json), tightens inner pauses, lays the lines on the 150 BPM grid,
writes film5b/voice.wav, words.json, voice_spec.json, voice_phrases.json, voice_report.txt."""
import sys, os, json
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(HERE)
sys.path.insert(0, os.path.join(ROOT, "voice")); sys.path.insert(0, ROOT); sys.path.insert(0, HERE); os.chdir(ROOT)
import numpy as np
import build as B, scripts, score as sc
from faster_whisper import WhisperModel
sc._m = WhisperModel("small.en", device="cpu", compute_type="int8", cpu_threads=2)
from lines import LINES
SR = B.SR
VOICE = "am_fenrir"; VOICE2 = "af_heart"
SAY = {k: v.replace("A I", "AI") for k, v in LINES.items()}
scripts.FILMS["5b"] = [dict(id=k, say=v) for k, v in SAY.items()]
B.EXTRA_SAY["5b"] = {}
# layout: "at" = first sound at this time; "after" = seconds after the previous line; "end" = last sound at this time
LAY = dict(a=dict(at=0.20), b=dict(at=1.45), c=dict(after=0.30), d=dict(after=0.25), e=dict(end=12.72), f=dict(at=12.82), g=dict(end=20.30),
           h=dict(at=20.80), i=dict(at=24.12), j=dict(after=0.28), k=dict(at=27.25), z=dict(at=30.50))
MAXPAUSE = dict(default=0.20, e=0.30, z=0.30, g=0.12)
OVR = dict(x.split("=") for x in sys.argv[1:] if "=" in x)
TEMPO = {k[6:]: float(v) for k, v in OVR.items() if k.startswith("tempo_")}


def pick(line):
    d = f"film5b/takes/{VOICE2 if line == 'z' else VOICE}"
    s = json.load(open(f"{d}/scores.json"))
    if line in OVR:
        return d, OVR[line], s.get(OVR[line], {})
    c = [(k, v) for k, v in s.items() if k.startswith(line + "_") and v["wer"] == 0 and v["minp"] >= 0.3]
    if not c:
        c = sorted(((k, v) for k, v in s.items() if k.startswith(line + "_")), key=lambda kv: kv[1]["wer"])[:1]
        print("  !! no clean take for", line, "-> least bad", c[0][0])
    def val(v):
        w = v["wps"]; pace = -3.0 * max(3.3 - w, 0) - 0.8 * max(w - 5.2, 0)
        return v["range_st"] * (0.5 if line == "z" else 1.0) + 0.08 * v["slope"] + 0.8 * v["e_sd"] + pace - 10 * v["oct"] + 2 * v["minp"]
    c.sort(key=lambda kv: -val(kv[1]))
    return d, c[0][0], c[0][1]


def prep(path, line, tempo=1.0):
    y = B.trim(B.load_take(path))
    ps = B.find_pauses(y)
    mx = MAXPAUSE.get(line, MAXPAUSE["default"])
    pauses = [min((b - a) / SR, mx) for a, b in ps]
    y2, _ = B.set_pauses(y, pauses) if ps else (y, None)
    return pauses, (len(y2) / SR - 0.185) / tempo, [round((b - a) / SR, 2) for a, b in ps]


spec = dict(chain="comic", dur=33.6, phrases=[]); prev_end = 0.0; rep = []
for line in "abcdefghijkz":
    d, take, s = pick(line)
    tempo = TEMPO.get(line, 1.0)
    if s.get('ref'):
        SAY[line] = s['ref']; scripts.FILMS['5b'] = [dict(id=k_, say=v_) for k_, v_ in SAY.items()]
    pauses, dur, raw = prep(os.path.join(d, take), line, tempo)
    L = LAY[line]
    start = L["at"] if "at" in L else (prev_end + L["after"] if "after" in L else L["end"] - dur)
    ph = dict(id=line, key=line, file=os.path.join(d, take), start=round(start, 3), pauses=pauses)
    if tempo != 1.0:
        ph["tempo"] = tempo
    if line == "z":
        ph["chain"] = "warm"
    spec["phrases"].append(ph)
    nw = len(sc.norm(SAY[line]))
    rep.append(f"{line} {take:8s} start {start:6.2f} end {start + dur:6.2f} gap_before {start - prev_end:5.2f} dur {dur:4.2f} words/s {nw / dur:4.2f} tempo {tempo:.2f} "
               f"range {s.get('range_st', 0):4.1f} st  f0 {s.get('f0', 0):5.1f} Hz  loud_sd {s.get('e_sd', 0):3.1f} dB  inner pauses {raw}->{[round(p, 2) for p in pauses]} | {SAY[line]}")
    prev_end = start + dur
json.dump(spec, open("film5b/voice_spec.json", "w"), indent=1)
B.build("5b")
res = B.words("5b")
rep.append(f"recognised, line by line: WER {res['wer']}; whole track in one pass: WER {res['wer_one_pass']}")
rep.append("heard: " + res["heard"])
open("film5b/voice_report.txt", "w").write("\n".join(rep) + "\n"); print("\n".join(rep))
