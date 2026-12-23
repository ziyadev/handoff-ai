import sys, time, numpy as np, soundfile as sf, onnxruntime as ort
from kokoro_onnx import Kokoro
so = ort.SessionOptions(); so.intra_op_num_threads = 2; so.inter_op_num_threads = 1
sess = ort.InferenceSession("dl/kokoro/kokoro-v1.0.onnx", so, providers=["CPUExecutionProvider"])
k = Kokoro.from_session(sess, "dl/kokoro/voices-v1.0.bin")
print(sorted(k.get_voices()))
t = time.time()
s, sr = k.create("You've got five AI agents. Which means you've got a new job.", voice="am_michael", speed=1.0, lang="en-us")
print(sr, len(s) / sr, time.time() - t)
sf.write("probe.wav", s, sr)
