"""Builds demo.mp4 with mix.py: painted states with their sounds, the brush foley alone, then all eight agents."""
import json, os, subprocess, sys
sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__)); BR = os.path.abspath(HERE+'/../../brush'); sys.path[:0] = [HERE, BR+'/src']; os.chdir(BR)
import reel, skia, kit, mix
os.chdir(HERE)
TK = 1/24; h, v = 'handoff', 'investigator'; F = []; CUES = []   # F: one draw function per tick
def cue(k, a, e, s='', **q): CUES.append(dict(t=round(k*TK, 4), agent=a, state=s, event=e, **q))
def loops(m, st, base, T):
    if m == h and st == 'working':
        for c in range(0, T, 34):
            for k, e in ((8, 'dab_throw'), (11, 'dab_catch'), (25, 'dab_throw'), (27, 'dab_catch')): cue(base+c+k, m, e, st, weight=.5)
    if st == 'question' :
        for c in range(0, T, 40):
            if base+c+36 < base+T: cue(base+c+36, m, 'dab_land', st, weight=.3)
def perform(m, plan, pal):
    name = m.title(); base = len(F); cue(base+4, m, 'state_enter', plan[0][0])
    for n, (st, T) in enumerate(plan):
        L = [i for i, t in reel.D[m]['seq'][st] for _ in range(t)]; loops(m, st, len(F), T)
        for k in range(T): F.append(lambda c, i=L[k % len(L)], s=st: big(c, m, name, i, s, pal))
        if n+1 < len(plan):
            nx = plan[n+1][0]; b = len(F); X = [i for i, t in reel.D[m]['seq'][f'{st}>{nx}'] for _ in range(t)]
            two = m == h; cue(b+2, m, 'stroke_start', nx, id='a', length=1.5, weight=.7); cue(b+12, m, 'stroke_end', nx, id='a')
            if two: cue(b+3, m, 'stroke_start', nx, id='b', length=1.1, weight=.5); cue(b+13, m, 'stroke_end', nx, id='b')
            cue(b+13, m, 'lift', nx, weight=.4); cue(b+4, m, 'dab_throw', nx, weight=.5); cue(b+12, m, 'dab_land', nx, weight=.7); cue(b+11, m, 'state_enter', nx)
            for k, i in enumerate(X): F.append(lambda c, i=i, s=st if k < 9 else nx: big(c, m, name, i, s, pal))
def big(c, m, name, i, s, p):
    c.clear(reel.col(p['bg'])); reel.mark(c, m, i, 90, 300, 900, p); reel.text(c, reel.TW[s], 90, 1470, 'SemiBold', 150, p['k']); reel.text(c, name, 90, 1580, 'Regular', 60, p['m'])
def rows(c, title, items, on, sub=None):
    p = reel.P['l']; c.clear(reel.col(p['bg'])); reel.text(c, title, 90, 330, 'SemiBold', 84, p['k'])
    for i, s in enumerate(items):
        y = 540+i*140; reel.text(c, s, 170, y, 'SemiBold' if i == on else 'Regular', 68, p['k'] if i == on else (188, 184, 176))
        if i == on: c.drawCircle(112, y-24, 21, skia.Paint(AntiAlias=True, Color=reel.col(p['o'])))
    if sub: reel.text(c, sub, 90, 1740, 'Regular', 60, p['m'])
perform(h, [('idle', 30), ('thinking', 56), ('working', 68), ('question', 40), ('waiting', 78), ('paused', 30), ('error', 25), ('done', 48), ('idle', 30)], reel.P['l'])
perform(v, [('idle', 30), ('thinking', 56), ('working', 60), ('question', 40), ('waiting', 88), ('paused', 30), ('error', 28), ('done', 48), ('idle', 30)], reel.P['d'])
P0 = len(F); FO = [('Slow stroke', 'stroke_start', dict(length=1.1, speed=1.4, weight=.7)), ('Fast stroke', 'stroke_start', dict(length=1.1, speed=3.8, weight=.6)), ('Short stroke', 'stroke_start', dict(length=.45, speed=2.2, weight=.6)),
    ('Brush lifts', 'lift', dict(weight=.7)), ('Dab thrown', 'dab_throw', dict(weight=.7)), ('Dab caught', 'dab_catch', dict(weight=.7)), ('Dab lands', 'dab_land', dict(weight=.8))]
for i, (_, e, q) in enumerate(FO):
    for r in (0, 1): cue(len(F)+8+r*18, 'handoff', e, f'foley{i}', **q)
    F += [lambda c, i=i: rows(c, 'The brush', [f[0] for f in FO], i)]*44
NAMES = ['Handoff', 'Investigator', 'Fixer', 'Reviewer', 'Security', 'Release', 'QA', 'Test writer']
for st in ('question', 'done', 'error'):
    for i, a in enumerate(NAMES):
        cue(len(F)+4, a, 'state_enter', st, force=True); F += [lambda c, i=i, st=st: rows(c, 'Eight voices', NAMES, i, reel.TW[st])]*(38 if st != 'error' else 26)
F += [F[-1]]*10
def main():
    os.makedirs('tmp', exist_ok=True); json.dump(CUES, open('demo-cues.json', 'w'), indent=0)
    ff = subprocess.Popen('ffmpeg -y -loglevel error -f rawvideo -pix_fmt rgba -s 1080x1920 -r 24 -i - -c:v libx264 -preset medium -crf 18 -pix_fmt yuv420p -colorspace bt709 -vf fps=60,scale=out_color_matrix=bt709 -movflags +faststart tmp/silent.mp4'.split(), stdin=subprocess.PIPE)
    sf = skia.Surface(1080, 1920); last = None
    for f in F:
        if f is not last: f(sf.getCanvas()); buf = sf.toarray(colorType=skia.kRGBA_8888_ColorType).tobytes(); last = f
        ff.stdin.write(buf)
    ff.stdin.close(); ff.wait(); print(len(F)/24, 's')
if __name__ == '__main__':
    if '--mix' not in sys.argv: main()
    print(mix.mix('tmp/silent.mp4', 'demo-cues.json', 'demo.mp4', wav='tmp/demo.wav'))
