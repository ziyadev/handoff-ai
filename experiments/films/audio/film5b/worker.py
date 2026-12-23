"""Chatterbox worker for film 5b. usage: worker.py jobs.json nthreads [shard k/n]. Skips outputs that exist."""
import os, sys, json, time, warnings
os.environ["TQDM_DISABLE"] = "1"
warnings.filterwarnings("ignore")
import logging; logging.disable(logging.WARNING)
import torch, soundfile as sf
torch.set_num_threads(int(sys.argv[2])); torch.set_num_interop_threads(1)
jobs = json.load(open(sys.argv[1]))
if len(sys.argv) > 3:
    k, n = map(int, sys.argv[3].split("/")); jobs = jobs[k::n]
from chatterbox.tts import ChatterboxTTS as C
m = C.from_pretrained(device="cpu")
for i, j in enumerate(jobs):
    if os.path.exists(j["out"]): continue
    t = time.time()
    try:
        torch.manual_seed(j["seed"])
        w = m.generate(j["text"], audio_prompt_path=j["ref"], temperature=j["temp"], exaggeration=j["ex"], cfg_weight=j["cfg"]).squeeze().numpy()
        sf.write(j["out"] + ".tmp.wav", w, m.sr); os.rename(j["out"] + ".tmp.wav", j["out"])
        print(f"{i+1}/{len(jobs)} {j['out']} {len(w)/m.sr:.2f}s in {time.time()-t:.0f}s", flush=True)
    except Exception as e:
        print("FAIL", j["out"], repr(e)[:300], flush=True)
