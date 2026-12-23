"""Chatterbox Multilingual batch worker (Arabic). usage: ar_worker.py jobs.json  (skips outputs that exist)"""
import os, sys, json, time, warnings
os.environ["TQDM_DISABLE"] = "1"
warnings.filterwarnings("ignore")
import logging; logging.disable(logging.WARNING)
import torch, soundfile as sf, numpy as np
torch.set_num_threads(2)
from chatterbox.mtl_tts import ChatterboxMultilingualTTS as C
jobs = [j for j in json.load(open(sys.argv[1])) if not os.path.exists(j["out"])]
jobs.sort(key=lambda j: j.get("ref") or "")
m = C.from_pretrained(device="cpu")
for i, j in enumerate(jobs):
    t = time.time()
    try:
        torch.manual_seed(j.get("seed", 0))
        kw = dict(temperature=j.get("temp", 0.8), exaggeration=j.get("ex", 0.5), cfg_weight=j.get("cfg", 0.5))
        if j.get("ref"): kw["audio_prompt_path"] = j["ref"]
        w = m.generate(j["text"], language_id=j.get("lang", "ar"), **kw).squeeze().numpy()
        os.makedirs(os.path.dirname(j["out"]), exist_ok=True)
        sf.write(j["out"], w, m.sr)
        print(f"{i+1}/{len(jobs)} {j['out']} {len(w)/m.sr:.2f}s in {time.time()-t:.0f}s", flush=True)
    except Exception as e:
        print("FAIL", j["out"], repr(e)[:300], flush=True)
