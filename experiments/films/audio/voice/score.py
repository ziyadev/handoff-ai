"""score takes: transcript match, pitch range, energy variation, pace. usage: score.py <glob-or-files...> [--ref "expected text"]"""
import sys, glob, re, json, os, numpy as np, soundfile as sf, librosa, warnings
warnings.filterwarnings("ignore")
from faster_whisper import WhisperModel
_m = None
def model():
    global _m
    if _m is None:
        _m = WhisperModel("small.en", device="cpu", compute_type="int8", cpu_threads=2)
    return _m
NUM = {"0": "zero", "1": "one", "2": "two", "3": "three", "4": "four", "5": "five", "7": "seven", "10": "ten", "30": "thirty", "40": "forty", "47": "forty seven"}
def norm(t):
    t = t.lower().replace("a.m.", "a m").replace("-", " ").replace("hand off", "handoff").replace("2:47", "two forty seven").replace("4:10", "four ten").replace("7:30", "seven thirty")
    t = t.replace("730", "seven thirty").replace("410", "four ten").replace("247", "two forty seven").replace(" 's", "'s").replace("a .m", "a m")
    t = re.sub(r"\bam\b", "a m", t).replace("okay", "ok").replace("a.i.", "ai")
    w = re.sub(r"[^a-z0-9' ]", " ", t).split()
    out = []
    for x in w:
        out += NUM.get(x, x).split()
    return out
def transcribe(path, prompt=None):
    import librosa as _l
    if isinstance(path, str):
        _a, _ = _l.load(path, sr=16000)
    else:
        _a = path
    segs, _ = model().transcribe(_a, word_timestamps=True, beam_size=5, initial_prompt=prompt, condition_on_previous_text=False, vad_filter=False)
    words = []
    for s in segs:
        for w in s.words:
            words.append(dict(w=w.word.strip(), t0=round(w.start, 3), t1=round(w.end, 3), p=round(w.probability, 2)))
    return words
def wer(ref, hyp):
    r, h = norm(ref), norm(hyp)
    d = np.zeros((len(r) + 1, len(h) + 1), int); d[:, 0] = range(len(r) + 1); d[0, :] = range(len(h) + 1)
    for i in range(1, len(r) + 1):
        for j in range(1, len(h) + 1):
            d[i, j] = min(d[i - 1, j] + 1, d[i, j - 1] + 1, d[i - 1, j - 1] + (r[i - 1] != h[j - 1]))
    return d[-1, -1] / max(len(r), 1)
def prosody(path):
    import parselmouth
    y, sr = librosa.load(path, sr=16000)
    snd = parselmouth.Sound(path)
    f0 = snd.to_pitch_ac(time_step=0.01, pitch_floor=60, pitch_ceiling=450).selected_array["frequency"]
    v = f0[f0 > 0]
    rms = librosa.feature.rms(y=y, frame_length=640, hop_length=160)[0]
    act = rms > rms.max() * 0.05
    e = 20 * np.log10(rms[act] + 1e-6)
    sp = float(act.mean() * len(y) / sr)
    if len(v) < 10:
        return dict(f0=0, range_st=0, sd_st=0, slope=0, oct=1.0, e_sd=0, dur=round(len(y) / sr, 2), speech=round(sp, 2))
    med = np.median(v); st_all = 12 * np.log2(v / med); good = np.abs(st_all) < 11
    st = st_all[good]
    # movement: mean absolute pitch slope (semitones per second) inside voiced runs
    idx = np.where(f0 > 0)[0][good]; d = np.diff(st); run = np.diff(idx) == 1
    slope = float(np.abs(d[run]).mean() * 100) if run.any() else 0.0
    return dict(f0=round(float(med), 1), range_st=round(float(np.percentile(st, 95) - np.percentile(st, 5)), 1), sd_st=round(float(st.std()), 2),
                slope=round(slope, 1), oct=round(float(1 - good.mean()), 2), e_sd=round(float(e.std()), 1), dur=round(len(y) / sr, 2), speech=round(sp, 2),
                end_st=round(float(np.median(st[-8:])), 1))
def score(path, ref=None):
    w = transcribe(path, None)
    hyp = " ".join(x["w"] for x in w)
    p = prosody(path)
    p.update(file=os.path.basename(path), hyp=hyp, minp=min([x["p"] for x in w], default=0))
    if ref:
        p["wer"] = round(float(wer(ref, hyp)), 2)
        nw = len(norm(ref)); p["wps"] = round(nw / max(p["speech"], 0.1), 2)
    return p, w
if __name__ == "__main__":
    ref = None; files = []
    a = sys.argv[1:]
    while a:
        x = a.pop(0)
        if x == "--ref": ref = a.pop(0)
        else: files += sorted(glob.glob(x))
    for f in files:
        p, w = score(f, ref)
        print(json.dumps(p))
