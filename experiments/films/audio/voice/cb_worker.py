"""Chatterbox batch worker. usage: cb_worker.py jobs.json   (jobs: list of dicts; skips outputs that exist)"""
import os, sys, json, time, warnings
os.environ["TQDM_DISABLE"] = "1"
warnings.filterwarnings("ignore")
import logging; logging.disable(logging.WARNING)
import torch, soundfile as sf, numpy as np
torch.set_num_threads(2)
jobs = json.load(open(sys.argv[1]))
jobs = [j for j in jobs if not os.path.exists(j["out"])]
jobs.sort(key=lambda j: (j.get("engine", "cb"), j.get("ref") or ""))
models = {}
def get(engine):
    if engine not in models:
        models.clear()
        if engine == "turbo":
            from chatterbox.tts_turbo import ChatterboxTurboTTS as C
        else:
            from chatterbox.tts import ChatterboxTTS as C
        models[engine] = C.from_pretrained(device="cpu")
    return models[engine]
for i, j in enumerate(jobs):
    t = time.time()
    try:
        m = get(j.get("engine", "cb"))
        torch.manual_seed(j.get("seed", 0))
        kw = dict(temperature=j.get("temp", 0.8))
        if j.get("ref"): kw["audio_prompt_path"] = j["ref"]
        if j.get("engine", "cb") == "cb":
            kw.update(exaggeration=j.get("ex", 0.5), cfg_weight=j.get("cfg", 0.5))
        w = m.generate(j["text"], **kw).squeeze().numpy()
        os.makedirs(os.path.dirname(j["out"]), exist_ok=True)
        sf.write(j["out"], w, m.sr)
        print(f"{i+1}/{len(jobs)} {j['out']} {len(w)/m.sr:.2f}s in {time.time()-t:.0f}s", flush=True)
    except Exception as e:
        print("FAIL", j["out"], repr(e)[:300], flush=True)
