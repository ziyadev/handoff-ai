"""Arabic checking: Whisper (multilingual, language forced to Arabic) + text normalisation + character error rate."""
import os, re, sys, json, unicodedata
import numpy as np
_m = None
DIAC = re.compile(r"[\u064b-\u0652\u0670\u0640]")


def norm(s):
    s = DIAC.sub("", s)
    s = re.sub("[إأآٱ]", "ا", s); s = s.replace("ى", "ي").replace("ة", "ه").replace("ؤ", "و").replace("ئ", "ي")
    s = re.sub(r"[^\u0621-\u064a0-9a-zA-Z ]", " ", s)
    return re.sub(r"\s+", " ", s).strip().lower()


def model():
    global _m
    if _m is None:
        from faster_whisper import WhisperModel
        _m = WhisperModel(os.environ.get("AR_WHISPER", "large-v3-turbo"), device="cpu", compute_type="int8", cpu_threads=2)
    return _m


def transcribe(a16, prompt=None):
    segs, _ = model().transcribe(a16, language="ar", word_timestamps=True, beam_size=5, initial_prompt=prompt, condition_on_previous_text=False, vad_filter=False)
    out = []
    for s in segs:
        for w in s.words:
            out.append(dict(w=w.word.strip(), t0=float(w.start), t1=float(w.end), p=round(float(w.probability), 2)))
    return out


def lev(a, b):
    d = np.arange(len(b) + 1)
    for i in range(1, len(a) + 1):
        p = d.copy(); d[0] = i
        for j in range(1, len(b) + 1):
            d[j] = min(p[j] + 1, d[j - 1] + 1, p[j - 1] + (a[i - 1] != b[j - 1]))
    return int(d[-1])


def cer(ref, hyp):
    r, h = norm(ref).replace(" ", ""), norm(hyp).replace(" ", "")
    return lev(r, h) / max(len(r), 1)


def wer(ref, hyp):
    r, h = norm(ref).split(), norm(hyp).split()
    return lev(r, h) / max(len(r), 1)


if __name__ == "__main__":
    import librosa
    for p in sys.argv[1:]:
        a, _ = librosa.load(p, sr=16000)
        ws = transcribe(a)
        print(p, round(len(a) / 16000, 2), "|", " ".join(w["w"] for w in ws), "| minp", min([w["p"] for w in ws] or [0]))
