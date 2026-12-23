"""python3 mix.py silent.mp4 cues.json out.mp4 [--lufs -19] [--no-loops] [--wav mix.wav]
Lays the Handoff sound kit under a silent film. Cue format and meaning: KIT.md"""
import argparse, json, os, re, subprocess, sys, tempfile
import numpy as np
from scipy.ndimage import maximum_filter1d, uniform_filter1d
from scipy.io import wavfile
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import kit
from kit import SR, db
ALIAS = {'needs you': 'question', 'needs-you': 'question', 'questioning': 'question', 'errored': 'error', 'failed': 'error', 'complete': 'done', 'completed': 'done', 'pause': 'paused'}
EVENTS = {'stroke_start', 'stroke_end', 'dab_land', 'dab_throw', 'dab_catch', 'lift', 'state_enter'}
MAX_STROKES, MAX_FOLEY, MAX_LOOPS, MAX_SIGS, CEIL = 3, 5, 2, 2, -5.5
warn = lambda s: print('note:', s, file=sys.stderr)
def slug(a):
    a = re.sub(r'[^a-z0-9]+', '-', str(a or 'handoff').lower()).strip('-')
    a = {'tests': 'test-writer', 'test': 'test-writer', 'testwriter': 'test-writer', 'tester': 'test-writer'}.get(a, a)
    if a not in kit.AGENTS: warn(f'unknown agent {a}, using handoff'); a = 'handoff'
    return a
def duration(path):
    j = json.loads(subprocess.check_output(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=duration:format=duration', '-of', 'json', path]))
    return float((j['streams'][0] if j['streams'] else {}).get('duration') or j['format']['duration'])
def clean(cues, T):
    out = []
    for c in cues:
        e = c.get('event')
        if e not in EVENTS: warn(f'unknown event {e!r} skipped'); continue
        if not 0 <= float(c['t']) < T: warn(f'{e} at {c["t"]} is outside the film, skipped'); continue
        s = ALIAS.get(str(c.get('state', '')).lower(), str(c.get('state', '')).lower())
        out.append(dict(c, t=float(c['t']), agent=slug(c.get('agent')), state=s))
    return sorted(out, key=lambda c: c['t'])
def foley_plan(cues):
    """turn events into sounds with a start, a length and a weight, then thin them out"""
    ev = []; ends = [c for c in cues if c['event'] == 'stroke_end']; used = set(); seen = {}
    for c in cues:
        e = c['event']; w = float(np.clip(c.get('weight', .6), 0, 1))
        if e in ('state_enter', 'stroke_end'): continue
        if e == 'stroke_start':
            ln, sp = c.get('length'), c.get('speed'); d = c.get('dur')
            m = next((k for k, x in enumerate(ends) if k not in used and x['agent'] == c['agent'] and x.get('id') == c.get('id') and x['t'] > c['t']), None)
            if m is not None: used.add(m); d = ends[m]['t']-c['t']
            if d is None: d = float(ln or 1)/max(.2, float(sp or 2.5))
            sp = float(sp) if sp else (float(ln)/d if ln else 2.5)
            d = float(np.clip(d, .10, 4)); amp = (.62+.38*min(1.5, float(ln if ln else sp*d)))
        else: d, sp, amp = .2, float(c.get('speed', 2.5)), 1.
        # a gesture that keeps repeating inside one state steps back
        k = (c['agent'], c['state'], e); a, last = seen.get(k, (0, -9)); a = a+1 if c['t']-last < 2.5 else 0; seen[k] = (a, c['t'])
        ev.append(dict(c, d=d, sp=sp, w=w, amp=amp*db(-min(6, max(0, a-2)*1.5))))
    keep = []
    for x in sorted(ev, key=lambda x: -x['w']*x['amp']-(.3 if x['event'] == 'dab_land' else 0)):
        near = [y for y in keep if y['event'] == x['event'] and abs(y['t']-x['t']) < .03]
        live = [y for y in keep if y['t'] < x['t']+x['d'] and x['t'] < y['t']+y['d']]
        if near or len(live) >= MAX_FOLEY or (x['event'] == 'stroke_start' and sum(y['event'] == 'stroke_start' for y in live) >= MAX_STROKES): continue
        x['amp'] *= [1, .8, .66, .58, .5][len(live)]; keep.append(x)
    return sorted(keep, key=lambda x: x['t']), len(ev)
REF = db(kit.TARGET['foley']-kit.heard(kit.stroke(.45, 2.5, .6, 1)))     # one fixed gain, so stronger strokes stay stronger
DREF = {k: db(kit.TARGET['foley']-kit.heard(f(1, .6))) for k, f in (('dab_land', kit.dab_land), ('dab_throw', kit.dab_throw), ('dab_catch', kit.dab_catch), ('lift', kit.lift))}
def foley_sound(x):
    sd = kit.seed_of(x['agent'], x['event'], round(x['t']*1000))
    if x['event'] == 'stroke_start':
        return kit.stroke(x['d'], x['sp'], x['w'], sd, dry=float(x.get('dry', .5)), shape=x.get('shape'))*REF*kit.GAIN['stroke']*x['amp']
    f = {'dab_land': kit.dab_land, 'dab_throw': kit.dab_throw, 'dab_catch': kit.dab_catch, 'lift': kit.lift}[x['event']]
    return f(sd, x['w'])*DREF[x['event']]*kit.GAIN[x['event'].replace('_', '-')]*x['amp']
def add(bus, y, t, pan=.0):
    i = int(round(t*SR)); y = y[:max(0, len(bus)-i)]; th = (pan+1)*np.pi/4
    bus[i:i+len(y)] += y[:, None]*np.array([np.cos(th), np.sin(th)])*np.sqrt(2)
def panof(c): return .5*(float(np.clip(c['x'], 0, 1))-.5) if 'x' in c else 0.
def state_wav(a, s):
    sr, x = wavfile.read(f'{kit.HERE}/wav/state/{a}/{s}.wav'); return x/32768*kit.GAIN[s]
def smooth_env(points, n, a=.05, r=.30):
    """gain in dB that dips at the given (start, end, depth) spans"""
    g = np.zeros(n); t = np.arange(n)/SR
    for s, e, d in points: g = np.minimum(g, -d*np.clip((t-(s-a))/a, 0, 1)*np.clip(1-(t-e)/r, 0, 1))
    return db(g)
def limiter(x, ceil):
    pk = np.abs(x).max(1); w = int(.006*SR); need = np.minimum(1, ceil/np.maximum(maximum_filter1d(pk, 2*w+1), 1e-9))
    rel = np.exp(-1/(.12*SR)); g = need.copy(); cur = 1.
    if need.min() < 1:
        for i in range(len(g)):   # instant down (look-ahead smooths it), slow up
            cur = need[i] if need[i] < cur else 1-(1-cur)*rel if 1-(1-cur)*rel < need[i] else need[i]; g[i] = cur
        g = uniform_filter1d(g, w)
    return x*g[:, None], 20*np.log10(g.min())
def integrated(x):
    y = (kit.kweight(x)**2).sum(1); c = np.concatenate([[0], np.cumsum(y)]); n, h = int(.4*SR), int(.1*SR)
    if len(y) < n: return -99.
    i = np.arange(0, len(y)-n+1, h); z = (c[i+n]-c[i])/n; l = -.691+10*np.log10(z+1e-12); k = l > -70
    if not k.any(): return -99.
    k &= l > -.691+10*np.log10(z[k].mean())-10; return -.691+10*np.log10(z[k].mean())
def render(cues, T, lufs=-19., loops=True):
    cues = clean(cues, T); n = int(round(T*SR)); fol, sig, lp = (np.zeros((n, 2)) for _ in range(3)); 
    plan, total = foley_plan(cues)
    for x in plan: add(fol, foley_sound(x), x['t'], panof(x))
    # states: one signature each; loops run until that agent changes state
    ent = {}; one = []; run = []
    for c in cues:
        if c['event'] != 'state_enter': continue
        if c['state'] not in kit.STATES: warn(f'unknown state {c["state"]!r} skipped'); continue
        p = ent.get(c['agent'])
        if p and p['state'] == c['state'] and not c.get('force'): continue
        if p and p['state'] in kit.LOOPS: run.append((p, c['t']))
        ent[c['agent']] = c
        if c['state'] not in kit.LOOPS: one.append(c)
    run += [(p, T) for p in ent.values() if p['state'] in kit.LOOPS]
    rank = {'question': 0, 'error': 0, 'done': 1, 'paused': 2, 'idle': 3}; kept = []
    for c in sorted(one, key=lambda c: (rank[c['state']], c['t'])):
        close = [k for k in kept if abs(k['t']-c['t']) < .7]
        if len(close) >= MAX_SIGS or any(abs(k['t']-c['t']) < .15 and k['state'] != c['state'] for k in close): continue
        if rank[c['state']] and any(abs(k['t']-c['t']) < .35 for k in close) and not c.get('force'): continue
        kept.append(dict(c, g=db(-4*len(close))))
    duck = []; hush = []; kept.sort(key=lambda c: c['t'])
    for i, c in enumerate(kept):
        y = state_wav(c['agent'], c['state'])
        if i+1 < len(kept):    # a newer signature takes over: the older one is damped, so two phrases never rub
            y = y*np.exp(-np.clip(np.arange(len(y))/SR-max(.12, kept[i+1]['t']-c['t']), 0, 9)/.07)
        add(sig, y*c['g'], c['t'], panof(c))
        if rank[c['state']] < 2: duck.append((c['t'], c['t']+.55, 4.)); hush.append((c['t'], c['t']+.9, 8.))
    act = []; heard = 0
    for c, end in sorted(run, key=lambda q: q[0]['t']) if loops else []:
        act = [(o, e) for o, e in act if e > c['t']]
        if len(act) >= MAX_LOOPS: continue
        s = c['t']+.30; L = min(end, T)-s
        if L < .5: continue
        act.append((c, end)); heard += 1; tone = c['state'] == 'working' and any(x['agent'] == c['agent'] and x['state'] in ('', c['state']) and c['t']+.35 < x['t'] < end-.2 for x in plan)
        full = state_wav(c['agent'], c['state'])
        if tone:    # the film supplies its own strokes: keep only the notes
            g = db(kit.TARGET['loop']-3-kit.heard(y := kit.loop(c['agent'], c['state'], False)))*kit.GAIN[c['state']]; full = y*g
        m = int(L*SR); y = np.tile(full, m//len(full)+1)[:m]; fi, fo = min(m//2, int(.35*SR)), min(m//2, int(.22*SR))
        y[:fi] *= np.sin(np.linspace(0, np.pi/2, fi))**2; y[-fo:] *= np.cos(np.linspace(0, np.pi/2, fo))**2; add(lp, y*(.75 if len(act) > 1 else 1), s, panof(c))
    x = fol*smooth_env(duck, n)[:, None]+lp*smooth_env(hush, n)[:, None]+sig
    if plan or kept or heard:      # room tone, far below everything, so the gaps are quiet and not dead
        r = np.random.default_rng(9); air = np.stack([kit.filt(r.standard_normal(n), 120, 900, 1) for _ in (0, 1)], 1); x = x+air/air.std()*db(-66)
    x = np.stack([kit.filt(x[:, i], 65, None, 1) for i in (0, 1)], 1)
    l = integrated(x); g = float(np.clip(lufs-l, -12, 14)) if l > -90 else 0
    if l > -90: g = min(g, CEIL+3-20*np.log10(np.abs(x).max()))      # never ask the limiter for more than 3 dB
    x, gr = limiter(x*db(g), db(CEIL)); k = int(.08*SR)
    if n > 2*k: x[-k:] *= np.cos(np.linspace(0, np.pi/2, k))[:, None]**2
    rep = dict(seconds=round(T, 3), foley=len(plan), foley_thinned=total-len(plan), signatures=len(kept), loops=heard, gain_db=round(g, 1), limiter_db=round(float(gr), 1), lufs=round(integrated(x), 1), peak_db=round(20*np.log10(np.abs(x).max()+1e-9), 1))
    return x, rep
def mix(video, cues, out, lufs=-19., loops=True, wav=None):
    if isinstance(cues, str): cues = json.load(open(cues))
    if isinstance(cues, dict): cues = cues['cues']
    if os.path.abspath(video) == os.path.abspath(out): raise ValueError('out must differ from the input film')
    if not os.path.exists(f'{kit.HERE}/wav/state/handoff/done.wav'): kit.build(False)
    T = duration(video); x, rep = render(cues, T, lufs, loops); f = wav or tempfile.mktemp('.wav')
    wavfile.write(f, SR, x.astype(np.float32))
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', video, '-i', f, '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', out], check=True)
    if not wav: os.remove(f)
    return rep
if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter); p.add_argument('video'); p.add_argument('cues'); p.add_argument('out')
    p.add_argument('--lufs', type=float, default=-19); p.add_argument('--no-loops', action='store_true'); p.add_argument('--wav'); a = p.parse_args()
    print(json.dumps(mix(a.video, a.cues, a.out, a.lufs, not a.no_loops, a.wav)))
