import json,sys,subprocess; sys.dont_write_bytecode=True
import numpy as np, check
from sync_dec import dec
M=json.load(open('manifest.json'))['sounds']; w=[]
for n,m in M.items():
    for e in ('webm','m4a'):
        x=dec(f'web/{n}.{e}'); o=check.load(f'wav/{n}.wav')
        if m.get('loop'):
            a,b=round(m['loopStart']*48000),round(m['loopEnd']*48000); pk=np.abs(x).max(); step=20*np.log10(abs(x[b]-x[a])/pk+1e-9); near=20*np.log10(np.sqrt(((x[b-240:b+240]-x[a-240:a+240])**2).mean())/pk+1e-9); w.append((round(step,1),round(near,1),n,e,len(x)/48000>=m['loopEnd']))
w.sort(reverse=True); print('worst waveform step at the loop point, dB below the sound peak:',w[:4],'all long enough',all(q[4] for q in w))
B=[m['bytes'] for m in M.values()]; print('webm',sum(b['webm'] for b in B),'m4a',sum(b['m4a'] for b in B))
