import subprocess, numpy as np
def dec(p):
    b = subprocess.check_output(['ffmpeg', '-v', 'error', '-i', p, '-vn', '-ac', '1', '-ar', '48000', '-f', 'f32le', '-']); return np.frombuffer(b, np.float32).astype(float)
