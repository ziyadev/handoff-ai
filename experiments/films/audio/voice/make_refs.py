import numpy as np, soundfile as sf, onnxruntime as ort
from kokoro_onnx import Kokoro
so = ort.SessionOptions(); so.intra_op_num_threads = 2
k = Kokoro.from_session(ort.InferenceSession("dl/kokoro/kokoro-v1.0.onnx", so, providers=["CPUExecutionProvider"]), "dl/kokoro/voices-v1.0.bin")
txt = {
 "energetic": "Okay, listen. This is the part I love! You say it once, just once, and the whole thing starts moving. No waiting. No chasing. Honestly? It's kind of wonderful.",
 "low": "It's late. The building is quiet, and the only light is the one on your desk. Somewhere, a small thing goes wrong. And nobody notices. Not yet.",
 "smug": "Oh, hello. Yes, it's me. I've been here for weeks, actually. Lovely spot. Nobody bothers me. Well. Nobody did, until this morning. Rude, really.",
}
cast = {"energetic": ["am_michael", "am_puck", "am_fenrir", "am_eric", "am_liam", "af_heart", "af_bella", "af_nova", "bm_fable"],
        "low": ["am_onyx", "bm_george", "bm_lewis", "am_adam", "am_michael", "af_heart"],
        "smug": ["bm_fable", "bm_george", "bm_lewis", "bm_daniel", "am_puck", "am_echo", "bf_emma", "am_santa"]}
for style, vs in cast.items():
    for v in vs:
        s, sr = k.create(txt[style], voice=v, speed=1.05 if style == "energetic" else (0.92 if style == "low" else 1.0), lang="en-gb" if v[0] == "b" else "en-us")
        sf.write(f"voice/refs/{v}_{style}.wav", s, sr)
        print(v, style, round(len(s) / sr, 1))
