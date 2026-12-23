import time, torch, soundfile as sf, sys
torch.set_num_threads(2)
from chatterbox.tts import ChatterboxTTS
t=time.time(); m = ChatterboxTTS.from_pretrained(device="cpu"); print("load", time.time()-t, m.sr)
for i,(txt,ex,cfg) in enumerate([("You've got five AI agents. Which means, you've got a new job.",0.7,0.4),("Hi. I'm a bug. I live in the checkout button. Three weeks now. Nice place. Quiet.",0.9,0.3)]):
    t=time.time(); w = m.generate(txt, exaggeration=ex, cfg_weight=cfg, temperature=0.8)
    w=w.squeeze().numpy(); print(i, len(w)/m.sr, "s audio in", time.time()-t); sf.write(f"cb_probe{i}.wav", w, m.sr)
