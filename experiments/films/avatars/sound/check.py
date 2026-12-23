"""Measures the kit. python3 check.py [plots]"""
import glob, json, os, sys, itertools
sys.dont_write_bytecode = True
import numpy as np, kit
from scipy.io import wavfile
from scipy.signal import stft
SR = 48000
def load(p): return wavfile.read(p)[1]/32768
def feats(x, loop=False):
    X = np.abs(np.fft.rfft(x*1.))**2; F = np.fft.rfftfreq(len(x), 1/SR); E = X.sum(); b = lambda a, c: X[(F >= a) & (F < c)].sum()/E
    f, tt, Z = stft(x, SR, nperseg=2048, noverlap=1800); Z = np.abs(Z)**2; Z = Z[(f > 100)]; f = f[f > 100]; p = Z.sum(0); ok = p > p.max()*.03; c = np.convolve((f[:, None]*Z).sum(0)/(p+1e-20), np.ones(3)/3, 'same')[ok]; arc = np.percentile(c, 95)/np.percentile(c, 8)
    k = int(.005*SR); e = np.sqrt(np.convolve(x**2, np.ones(k)/k, 'same')); pk = e.argmax(); on = np.where(e > e.max()*.1)[0][0]
    f1 = np.where(e > e.max()*.5)[0][0]; tail = np.where(e > e.max()*db40)[0][-1]
    d2 = np.abs(np.diff(x, 2)); click = d2.max()/np.abs(x).max()
    seam = max(abs(x[0]-x[-1]), abs((x[1]-x[0])-(x[0]-x[-1])))/np.abs(np.diff(x)).max() if loop else max(abs(x[0]), abs(x[-1]))
    fm = e[::240]; act = fm[fm > fm.max()*.05]
    ph = kit.filt(x, 380, None, 2)
    return dict(arc=arc, phone=kit.momentary(ph)-kit.momentary(x), s=len(x)/SR, peak=20*np.log10(np.abs(x).max()), M=kit.momentary(x), cen=(F*X).sum()/E, lo=100*b(0, 250), h25=100*b(2000, 5000), h5=100*b(5000, 24000), att=1000*(f1-on)/SR, tail=(tail-pk)/SR, click=click, seam=seam, crest=20*np.log10(np.abs(x).max()/np.sqrt((x**2).mean())), rough=float(np.std(np.diff(20*np.log10(act)))) if len(act) > 3 else 0)
db40 = 10**(-40/20)
def group(n):
    p = n.split('/'); return p[1].rsplit('-', 1)[0] if p[0] == 'foley' else p[2]
if __name__ == '__main__':
    M = json.load(open('manifest.json'))['sounds']; G = {}
    for n, m in M.items(): G.setdefault(group(n), []).append((n, feats(load(f'wav/{n}.wav'), m.get('loop'))))
    keys = ['s', 'peak', 'M', 'phone', 'cen', 'lo', 'h25', 'h5', 'att', 'tail', 'arc', 'click', 'crest', 'rough']
    print(f'{"group":18}'+''.join(f'{k:>15}' for k in keys))
    for g, L in G.items(): print(f'{g:18}'+''.join(f'{min(f[k] for _, f in L):8.3g}{max(f[k] for _, f in L):7.3g}' for k in keys))
    bad = [(n, k) for g, L in G.items() for n, f in L for k, t in (('peak', f['peak'] > -5.9), ('harsh', f['h25'] > (20 if 'foley' in n or 'working' in n else 3)), ('click', f['click'] > .35), ('seam', f['seam'] > (1.0 if M[n].get('loop') else .002))) if t]
    print('flags', bad)

    # tone colour per agent, and rubbing between signatures that may overlap
    def rough(x):
        X = np.abs(np.fft.rfft(x*np.hanning(len(x)))); F = np.fft.rfftfreq(len(x), 1/SR); i = [k for k in range(2, len(X)-2) if X[k] > X.max()*.02 and X[k] == X[k-2:k+3].max() and 80 < F[k] < 3000]
        r = 0
        for a, b in itertools.combinations(i, 2):
            s = .24/(.021*F[a]+19); d = F[b]-F[a]; r += X[a]*X[b]*(np.exp(-3.5*s*d)-np.exp(-5.75*s*d))
        return r/sum(X[k]**2 for k in i)
    def steady(n, at=.0):
        x = load(f'wav/{n}.wav'); e = np.abs(x); k = e.argmax(); return x[k:k+12000] if len(x) >= k+12000 else np.pad(x[k:], (0, 12000-len(x[k:])))
    t = np.arange(12000)/SR; ref = {q: rough(sum(np.sin(2*np.pi*k*f*t)/k**2*np.exp(-t/.3) for f in (293.66, 293.66*2**(q/12)) for k in (1, 2, 3))) for q in (1, 2, 5, 7)}
    print('roughness reference: minor 2nd %.2f major 2nd %.2f fourth %.2f fifth %.2f' % tuple(ref.values()))
    one = max((rough(steady(f'state/{a}/{s}')), a, s) for a in kit.AGENTS for s in ('question', 'done', 'error', 'paused')); print('roughest single', one)
    for s, u in itertools.combinations_with_replacement(('question', 'done', 'error'), 2):
        v = [rough(steady(f'state/{a}/{s}')+.63*steady(f'state/{b}/{u}')) for a in kit.AGENTS for b in kit.AGENTS if a != b]; print(f'overlap {s}+{u}: mean {np.mean(v):.2f} max {max(v):.2f}')
