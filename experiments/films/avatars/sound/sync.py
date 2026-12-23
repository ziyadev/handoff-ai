"""Sync, codec and robustness checks on finished files."""
import json, subprocess, sys; sys.dont_write_bytecode = True
import numpy as np, kit, mix
SR = 48000
def dec(p):
    b = subprocess.check_output(['ffmpeg', '-v', 'error', '-i', p, '-vn', '-ac', '1', '-ar', '48000', '-f', 'f32le', '-']); return np.frombuffer(b, np.float32).astype(float)
def onset(x, t):
    a = int((t-.06)*SR); w = x[a:a+int(.3*SR)]; k = 96; e = np.sqrt(np.convolve(w*w, np.ones(k)/k, 'same')); return (np.where(e > .12*e.max())[0][0]+a)/SR-t
subprocess.run('ffmpeg -y -v error -f lavfi -i color=c=white:s=320x568:r=60:d=12.4 -c:v libx264 -pix_fmt yuv420p tmp/blank.mp4', shell=True, check=True)
q = []; T = .5
for e in ('dab_land', 'dab_catch', 'lift', 'dab_throw', 'stroke_start', 'state_enter'):
    for s in range(2): q.append(dict(t=round(T, 3), agent=['Handoff', 'QA'][s], state='done' if e == 'state_enter' else f's{s}', event=e, length=1, speed=3, weight=.7)); T += .95 if e != 'state_enter' else 1.4
print(mix.mix('tmp/blank.mp4', q, 'tmp/sync.mp4', wav='tmp/sync.wav')); x = dec('tmp/sync.mp4')
for c in q: print(f"{c['event']:13}{c['agent']:9} onset {1000*onset(x, c['t']):+.1f} ms")
from scipy.io import wavfile
y = wavfile.read('tmp/sync.wav')[1].mean(1); n = 2**20; X = np.fft.irfft(np.fft.rfft(x, n)*np.conj(np.fft.rfft(y, n))); k = X.argmax(); print('AAC file vs mix: shift', k if k < n/2 else k-n, 'samples')
