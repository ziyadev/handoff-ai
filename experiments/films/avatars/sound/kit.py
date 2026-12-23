"""Handoff sound kit: every sound is computed here, nothing is sampled.
python3 kit.py  renders wav/, web/ and manifest.json"""
import json, os, subprocess, sys, zlib
import numpy as np
from scipy.signal import butter, sosfiltfilt, sosfilt, fftconvolve, lfilter
SR = 48000
HERE = os.path.dirname(os.path.abspath(__file__))
STATES = ['idle', 'thinking', 'working', 'question', 'waiting', 'done', 'error', 'paused']
AGENTS = ['handoff', 'investigator', 'fixer', 'reviewer', 'security', 'release', 'qa', 'test-writer']
LOOPS = {'thinking': 112/24, 'working': 96/24, 'waiting': 144/24}   # seconds, whole animation ticks
TICK = 1/24
def seed_of(*a): return zlib.crc32('|'.join(map(str, a)).encode())
def db(x): return 10**(x/20)
def filt(x, lo=None, hi=None, order=2):
    if lo and hi: return sosfiltfilt(butter(order, [lo, hi], 'band', fs=SR, output='sos'), x)
    if lo: return sosfiltfilt(butter(order, lo, 'high', fs=SR, output='sos'), x)
    return sosfiltfilt(butter(order, hi, 'low', fs=SR, output='sos'), x)
def fades(x, a=.002, r=.012):
    x = x.copy(); na, nr = max(2, int(a*SR)), max(2, int(r*SR))
    x[:na] *= .5-.5*np.cos(np.pi*np.arange(na)/na); x[-nr:] *= .5+.5*np.cos(np.pi*np.arange(1, nr+1)/nr)
    return x
# ---------------------------------------------------------------- loudness (BS.1770)
_K = [([1.53512485958697, -2.69169618940638, 1.19839281085285], [1, -1.69065929318241, .73248077421585]),
      ([1., -2., 1.], [1, -1.99004745483398, .99007225036621])]
def kweight(x):
    for b, a in _K: x = lfilter(b, a, x, axis=0)
    return x
def momentary(x):
    """loudest 400 ms window, LUFS; short sounds are padded so a tick is not judged louder than a phrase"""
    n = int(.4*SR); y = kweight(np.concatenate([np.zeros(n), x, np.zeros(n)]))**2
    c = np.concatenate([[0], np.cumsum(y)]); return -.691+10*np.log10((c[n:]-c[:-n]).max()/n+1e-12)
# ---------------------------------------------------------------- the room: one small, soft room for everything
def _room():
    r = np.random.default_rng(5); n = int(.26*SR); t = np.arange(n)/SR
    h = filt(r.standard_normal(n)*np.exp(-t/.045), 180, 2200)*np.clip((t-.006)/.012, 0, 1); h /= np.sqrt((h**2).sum()); return h
ROOM = _room()
def room(x, wet=.16, loop=False):
    if loop:
        n = len(x); h = np.zeros(n); h[:len(ROOM)] = ROOM
        return x+wet*np.fft.irfft(np.fft.rfft(x)*np.fft.rfft(h), n)
    return fftconvolve(np.concatenate([x, np.zeros(len(ROOM))]), np.concatenate([[1], np.zeros(len(ROOM)-1)])+wet*ROOM)[:len(x)+len(ROOM)]
D3, E3, Fs3, A3, B3, D4, E4, Fs4, A4, B4 = 50, 52, 54, 57, 59, 62, 64, 66, 69, 71
def hz(m): return 440*2**((m-69)/12)
# ---------------------------------------------------------------- foley: brush on paper
BANDS = np.array([170, 300, 500, 800, 1250, 1900, 3000, 6500.])
def smooth_random(r, n, hz):
    k = max(4, int(n/SR*hz)+4); p = r.standard_normal(k); x = np.linspace(1, k-2.001, n); i = x.astype(int); f = x-i
    a, b, c, d = p[i-1], p[i], p[np.minimum(i+1, k-1)], p[np.minimum(i+2, k-1)]
    return b+.5*f*(c-a+f*(2*a-5*b+4*c-d+f*(3*(b-c)+d-a)))
def bands(r, n):
    w = r.standard_normal(n+2*2400); out = []
    for f in BANDS:
        b = filt(w, f/1.32, min(f*1.32, 20000), 1)[2400:-2400]; out.append(b/(b.std()+1e-9))
    return np.array(out)
def stroke(dur=.45, speed=2.5, weight=.6, seed=0, dry=.5, shape=None, touch=1.):
    """dur seconds; speed in mark-heights per second; weight 0..1 brush pressure; dry 0..1 how empty the brush ends;
    shape: optional list of relative speeds along the stroke, for a hand-timed stroke"""
    dur = float(np.clip(dur, .10, 4)); r = np.random.default_rng(seed); n = int((dur+.05)*SR); t = np.arange(n)/SR; u = np.clip(t/dur, 0, 1)
    if shape is not None and len(shape) > 1: v = np.interp(u, np.linspace(0, 1, len(shape)), np.maximum(shape, 0))+.03
    else: pk = r.uniform(.36, .5); v = (u+.03)**(2.6*pk)*(1.03-u)**(2.6*(1-pk))
    v = v/v.mean(); s = np.clip(speed*v*(1+.10*smooth_random(r, n, 7)), .05, 9)
    # pressure: the tuft presses in, carries, then thins out as the hand leaves
    a = min(.045+.03*weight, dur*.3); p = np.clip(t/a, 0, 1); p = p*p*(3-2*p); q = np.clip((dur-t)/(dur*.42), 0, 1); p = p*np.sin(q*np.pi/2)**1.2
    p *= 1+.12*smooth_random(r, n, 5)
    level = p*(s/2.5)**.62*(.45+.55*weight)
    fc = 920*(s/2.5)**.58*(1.30-.5*weight)*r.uniform(.93, 1.07)
    B = bands(r, n); y = np.zeros(n); emp = np.clip((u-.55)/.45, 0, 1)*dry
    for i, f in enumerate(BANDS):
        g = np.exp(-.5*(np.log2(f/fc)/1.15)**2)
        if f > 2500: g = g*.30 if f < 5000 else g*.8+.012
        # separate tufts of hair: each band flutters on its own, faster when the hand is faster
        tuft = 1+.42*smooth_random(r, n, 14+7*speed)+.30*smooth_random(r, n, 55+22*speed)
        gate = np.clip((tuft-.70*emp-.05)/(1-.45*emp), 0, 2.4)
        y += B[i]*g*gate
    # paper tooth: sparse soft grains, more as the paint runs out
    flick = np.tanh(1.3*smooth_random(r, n, 24+9*speed))          # hairs catching and letting go together, across all bands
    y = y*(1+.42*flick)
    rate = (110+240*s)*(.6+emp); g = (r.random(n) < rate/SR)*r.gamma(3, .3, n)*r.choice([-1, 1], n)
    y += 5.2*filt(g, 420, 1900, 1)*(.7+.9*emp)
    y = y*level*.22
    # the heel of the brush touching the table through the paper
    k = np.exp(-t/.030)*np.clip(t/.008, 0, 1); y += touch*.10*weight*k*np.sin(2*np.pi*(150*t-90*t*t))
    y = filt(filt(y, None, 8500, 1), 130, None, 1)
    return fades(y, .004, .03)
def lift(seed=0, weight=.5):
    r = np.random.default_rng(seed); n = int(.2*SR); t = np.arange(n)/SR; B = bands(r, n); c = np.clip(t/.13, 0, 1)
    e = np.clip(t/.036, 0, 1)**1.6*np.exp(-np.clip(t-.03, 0, 1)/.034)
    y = sum(B[i]*np.exp(-.5*(np.log2(f/(620+650*c))/.8)**2) for i, f in enumerate(BANDS[:6]))
    y *= e*(1+.5*smooth_random(r, n, 90))*.12*(.5+.7*weight); return fades(y, .003, .04)
def dab_land(seed=0, weight=.6):
    """a full brush tip meeting paper: a soft low pat, a small falling pitch, a wet seal closing"""
    r = np.random.default_rng(seed); n = int(.26*SR); t = np.arange(n)/SR; f1 = hz(A3 if weight > .55 else D4)*r.uniform(.992, 1.008)   # in key: a heavy dab is A, a light one D
    f = f1*(1+.42*np.exp(-t/.018)); ph = 2*np.pi*np.cumsum(f)/SR; a = np.clip(t/.013, 0, 1); a = a*a*(3-2*a)
    y = .42*np.sin(ph)*a*np.exp(-t/.040)+.24*np.sin(2.02*ph+.4)*a*np.exp(-t/.026)+.07*np.sin(3.1*ph+1)*a*np.exp(-t/.014)
    B = bands(r, n); y += .10*(B[1]+.9*B[2]+.6*B[3]+.25*B[4])*a*np.exp(-t/.024)
    d = r.uniform(.045, .06); w = np.clip((t-d)/.006, 0, 1)*np.exp(-np.clip(t-d, 0, 1)/.016)   # wet seal
    fw = r.uniform(430, 520); y += .07*w*np.sin(2*np.pi*(fw*(t-d)+2600*(t-d)**2))+.03*w*(B[2]+B[3])
    return fades(y*(.55+.6*weight), .002, .05)
def dab_throw(seed=0, weight=.5, dur=.24):
    r = np.random.default_rng(seed); n = int((dur+.06)*SR); t = np.arange(n)/SR; u = np.clip(t/dur, 0, 1); B = bands(r, n)
    e = np.sin(np.pi*u**.75)**2; fc = 330+520*np.sin(np.pi*u**.8)
    y = sum(B[i]*np.exp(-.5*(np.log2(f/fc)/.62)**2) for i, f in enumerate(BANDS[:6]))*e*.11*(1+.15*smooth_random(r, n, 25))
    k = np.clip(t/.006, 0, 1)*np.exp(-t/.018); y += .12*k*np.sin(2*np.pi*(210*t+900*t*t))       # paint letting go
    return fades(y*(.6+.7*weight), .003, .05)
def dab_catch(seed=0, weight=.5):
    r = np.random.default_rng(seed); n = int(.22*SR); t = np.arange(n)/SR; B = bands(r, n); a = np.clip(t/.016, 0, 1); a = a*a*(3-2*a)
    f1 = (205-35*weight)*r.uniform(.96, 1.04); y = .30*a*np.exp(-t/.034)*np.sin(2*np.pi*(f1*t+.6*np.exp(-t/.02)))
    y += .13*(B[1]+B[2]+.45*B[3])*a*np.exp(-t/.030); return fades(filt(y*(.6+.6*weight), 110, None, 1), .003, .05)
# ---------------------------------------------------------------- one instrument in three touches
def felt(m, vel=.6, ring=1., seed=0):
    r = np.random.default_rng(seed); f = hz(m); T = ring*.70*(60/m)**1.5; n = int(min(2.2, T*2.2+.1)*SR); t = np.arange(n)/SR; y = np.zeros(n)
    for k in range(1, 9):
        fk = f*k*np.sqrt(1+.0004*k*k)
        if fk > 2300: break
        amp = np.exp(-(k-1)*(1.02-.40*vel)*min(1, (f/262)**.9))/(1+(fk/1400)**2)*(1 if k > 1 else min(1, (f/262)**.6)); tau = T*.36/(1+.42*(k-1)); d = .35+.12*k
        for s in (-d, d): y += .5*amp*np.exp(-t/tau)*np.sin(2*np.pi*(fk+s*.5)*t+r.uniform(0, .5))
    a = np.clip(t/(.022-.008*vel), 0, 1); y *= a*a*(3-2*a)
    th = filt(r.standard_normal(n), 130, 520, 1)*np.exp(-t/.016)*np.clip(t/.004, 0, 1); y += .16*vel*th/ (th.std()*18+1e-9)*.25
    return fades(y*vel, .002, .08)
def mallet(m, vel=.6, ring=1., seed=0):
    r = np.random.default_rng(seed); f = hz(m); T = ring*.54*(60/m)**1.6; n = int(min(1.8, T*2.4+.1)*SR); t = np.arange(n)/SR
    lowk = float(np.clip((262/f-.9)/.9, 0, 1)); y = np.exp(-t/(T*.40))*np.sin(2*np.pi*f*t)*(1-.35*lowk)+(.34+.26*lowk)*np.exp(-t/(T*.26))*np.sin(2*np.pi*2*f*t+.3)
    if 3.93*f < 2100: y += (.20+.36*lowk)*vel*np.exp(-t/(T*(.085+.08*lowk)))*np.sin(2*np.pi*3.93*f*t)
    a = np.clip(t/.013, 0, 1); y *= a*a*(3-2*a); th = filt(r.standard_normal(n), 220, 900, 1)*np.exp(-t/.011)*np.clip(t/.003, 0, 1)
    return fades((y+.10*th)*vel, .002, .06)
def pluck(m, vel=.6, ring=1., seed=0):
    r = np.random.default_rng(seed); f = hz(m); T = ring*.60*(60/m)**1.4; n = int(min(1.8, T*2.4+.1)*SR); t = np.arange(n)/SR; y = np.zeros(n)
    for k in range(1, 12):
        fk = f*k*np.sqrt(1+.00025*k*k)
        if fk > 2400: break
        amp = abs(np.sin(np.pi*k*.29))/k**1.25/(1+(fk/1500)**2.2); y += amp*np.exp(-t/(T*.34/(1+.10*k*k)))*np.sin(2*np.pi*fk*t+r.uniform(-.3, .3))
    a = np.clip(t/.011, 0, 1); y *= a*a*(3-2*a); th = filt(r.standard_normal(n), 260, 1100, 1)*np.exp(-t/.007)*np.clip(t/.002, 0, 1)
    return fades((y*1.15+.09*th)*vel, .002, .06)
def damp(x, at, over=.05):
    """a hand laid on the string"""
    t = np.arange(len(x))/SR; return (x*np.exp(-np.clip(t-at, 0, 9)/over))[:int((at+over*7)*SR)]
# who plays: touch, octave, and a personal way of placing notes
# play: (touch, octave shift, level)
WHO = {
 'handoff':      dict(play=[(felt, 0, 1)],                  feel='felt piano, two hands: the second answers the first'),
 'investigator': dict(play=[(pluck, 12, 1)],                feel='high plucked wood, a searching grace note'),
 'fixer':        dict(play=[(mallet, 0, 1)],                feel='muted mallet, square and even'),
 'reviewer':     dict(play=[(felt, 0, 1), (pluck, -12, .45)], feel='piano with a low string under it, slow, few notes'),
 'security':     dict(play=[(mallet, 0, 1), (mallet, -12, .5)], feel='mallet in octaves, open fifths'),
 'release':      dict(play=[(pluck, 0, 1), (felt, 12, .3)], feel='pluck with a light upper piano, spreads upward'),
 'qa':           dict(play=[(mallet, 12, 1)],               feel='high mallet, checks twice'),
 'test-writer':  dict(play=[(pluck, 0, 1), (mallet, 12, .35)], feel='light pluck and mallet, quick threes')}
def score(agent, state):
    """[(seconds, midi, velocity, ring)] in D, using only D E F# A B"""
    w = agent; T = {'reviewer': 1.25, 'security': 1.15, 'test-writer': .85, 'qa': .9}.get(w, 1.)
    if state == 'question':   # rises and stops on E: the sentence is not finished
        q = {'handoff': [(0, A3, .5, .8), (.17, D4, .55, .8), (.40, E4, .68, 1.25)],
             'investigator': [(0, A3, .5, .6), (.07, B3, .42, .6), (.32, E4, .7, 1.4)],
             'fixer': [(0, A3, .55, .8), (.20, A3, .45, .8), (.40, E4, .68, 1.3)],
             'reviewer': [(0, A3, .5, 1), (.36, E4, .66, 1.2)],
             'security': [(0, A3, .55, 1), (.34, E4, .7, 1.1), (.34, B4, .16, .8)],
             'release': [(0, A3, .5, .8), (.12, D4, .5, .8), (.25, E4, .55, .9), (.44, B4, .5, 1.1)],
             'qa': [(0, A3, .5, .8), (.24, E4, .62, .9), (.40, E4, .5, 1.3)],
             'test-writer': [(0, A3, .45, .7), (.11, B3, .45, .7), (.22, D4, .5, .7), (.46, E4, .66, 1.4)]}[w]
    elif state == 'done':     # E falls home to D, with the chord under it
        q = {'handoff': [(0, E4, .5, .6), (.17, D4, .68, 1.2), (.175, A3, .42, 1.1), (.19, D3, .42, 1.1)],
             'investigator': [(0, Fs4, .42, .5), (.07, E4, .46, .5), (.22, D4, .7, 1.4), (.23, A3, .4, 1.2)],
             'fixer': [(0, E4, .55, .7), (.18, D4, .7, 1.3), (.18, D3, .5, 1.2)],
             'reviewer': [(0, E4, .5, .7), (.26, D4, .64, 1.1), (.27, Fs4, .34, 1), (.28, A3, .3, .9)],
             'security': [(0, A3, .5, .8), (.22, D4, .66, 1.1), (.23, A4, .34, 1)],
             'release': [(0, D3+12, .48, .8), (.09, Fs4, .46, .8), (.18, A4, .5, .9), (.30, D4+12, .5, 1.1), (.30, D4, .4, 1.2)],
             'qa': [(0, E4, .48, .6), (.15, D4, .6, .9), (.29, D4, .5, 1.2), (.29, A3, .4, 1.1)],
             'test-writer': [(0, A3, .42, .6), (.09, Fs4, .44, .6), (.18, E4, .44, .6), (.32, D4, .7, 1.4), (.33, A3, .36, 1)]}[w]
    elif state == 'error':    # falls a fourth and is stopped by the hand
        q = [(0, A3, .62, .55), (.21*T, E3, .72, .6)]
        if w == 'qa': q = [(0, A3, .55, .5), (.13, A3, .45, .5), (.31, E3, .7, .6)]
        if w == 'test-writer': q = [(0, B3, .45, .4), (.09, A3, .5, .5), (.27, E3, .72, .6)]
        if w == 'release': q = [(0, A3, .6, .55), (.10, Fs3, .4, .4), (.24, E3, .7, .6)]
    elif state == 'paused':   # settles onto A, each note softer and later
        q = [(0, D4, .5, .7), (.20*T, B3, .42, .7), (.50*T, A3, .36, 1.1)]
        if w in ('security', 'reviewer'): q = [(0, D4, .5, .9), (.42, A3, .36, 1.1)]
    elif state == 'idle': q = [(.02, D4 if w != 'investigator' else A3, .3, .7)]
    else: raise KeyError(state)
    return q
def place(buf, x, at, gain=1., loop=False):
    i = int(round(at*SR))
    if loop: np.add.at(buf, (i+np.arange(len(x))) % len(buf), x*gain)
    else: buf[i:i+len(x)] += x[:max(0, len(buf)-i)]*gain
def note(agent, m, vel, ring, seed, stop=None):
    y = np.zeros(0)
    for j, (f, o, g) in enumerate(WHO[agent]['play']):
        x = f(m+o, vel, ring, seed+j)*g; k = max(len(x), len(y)); y = np.pad(y, (0, k-len(y)))+np.pad(x, (0, k-len(x)))
    return damp(y, *stop) if stop else y
def dampers(q, L=None):
    """a note is lifted when a neighbour one or two semitones away begins, so seconds never rub"""
    out = []
    for i, x in enumerate(q):
        at, m = x[0], x[1]; g = [y[0]-at for y in q if (y[1]-m) % 12 in (1, 2, 10, 11) and y[0] > at]
        if L: g += [y[0]+L-at for y in q if (y[1]-m) % 12 in (1, 2, 10, 11) and y[0] <= at]
        out.append((min(g), .03) if g else None)
    return out
def signature(agent, state, brush=True):
    s0 = seed_of(agent, state); r = np.random.default_rng(s0)
    if state in LOOPS: return loop(agent, state, brush)
    q = score(agent, state); buf = np.zeros(int(3*SR))
    D = dampers(q)
    for i, (at, m, v, ring) in enumerate(q):
        at += abs(r.normal(0, .004)) if i else 0
        stop = (.10, .035) if state == 'error' else ((.22, .10) if state == 'paused' and i < len(q)-1 else D[i])
        place(buf, note(agent, m, v, ring, s0+i, stop), at)
    if state == 'error':      # a dry knuckle on the table, under the last note
        at = q[-1][0]; n = int(.12*SR); t = np.arange(n)/SR
        k = np.sin(2*np.pi*(185*t+1.2*np.exp(-t/.01)))*np.exp(-t/.020)*np.clip(t/.005, 0, 1)+.5*filt(r.standard_normal(n), 350, 900, 1)*np.exp(-t/.014)*np.clip(t/.004, 0, 1)
        place(buf, fades(k, .002, .03), at, .34)
    if state == 'paused': buf = filt(buf, None, 1100, 1)
    if state == 'idle': place(buf, stroke(.55, .9, .35, s0, touch=0), 0, .9); buf = filt(buf, None, 1500, 1)
    buf = room(buf, .10 if state == 'error' else .18); e = np.abs(buf); last = np.where(e > e.max()*db(-50))[0][-1]
    return fades(buf[:min(len(buf), last+int(.04*SR))], .002, .06)
RHY = {  # working: (sixteenth of the bar 0..31, velocity) for brush, and notes
 'handoff':      ([(0, 1), (6, .7), (16, .95), (22, .7)], [(0, D4, .5), (6, A3, .4), (16, D4, .45), (22, B3, .36)]),
 'investigator': ([(0, .9), (5, .6), (8, .8), (16, .9), (21, .6), (24, .8)], [(5, A3, .42), (8, D4, .45), (21, B3, .4), (24, A3, .4)]),
 'fixer':        ([(0, 1), (8, .8), (16, 1), (24, .8)], [(0, D4, .5), (8, D4, .38), (16, A3, .48), (24, D4, .38)]),
 'reviewer':     ([(0, 1), (16, .9)], [(0, D4, .5), (12, A3, .36), (16, E4, .42)]),
 'security':     ([(0, 1), (10, .6), (16, .95)], [(0, D4, .5), (10, A3, .38), (16, D4, .42)]),
 'release':      ([(0, .9), (4, .6), (8, .75), (16, .9), (20, .6), (24, .75)], [(0, D4, .45), (4, Fs4, .36), (8, A4, .4), (24, Fs4, .34)]),
 'qa':           ([(0, .9), (3, .7), (16, .9), (19, .7)], [(0, A3, .46), (3, A3, .34), (16, D4, .44), (19, D4, .32)]),
 'test-writer':  ([(0, .8), (3, .55), (6, .7), (16, .8), (19, .55), (22, .7)], [(0, A3, .42), (3, B3, .34), (6, D4, .4), (22, B3, .34)])}
MUR = {'handoff': [(0, D4), (2.1, A3)], 'investigator': [(.3, A3), (1.5, B3), (3.2, D4)], 'fixer': [(0, D4), (2.33, D4)], 'reviewer': [(.2, A3)], 'security': [(0, D4), (.0, A3)],
       'release': [(0, D4), (1.17, Fs4), (3.0, A3)], 'qa': [(0, A3), (.28, A3), (2.6, D4)], 'test-writer': [(.2, B3), (.75, A3), (2.9, D4)]}
def loop(agent, state, brush=True):
    L = LOOPS[state]; n = int(round(L*SR)); s0 = seed_of(agent, state); r = np.random.default_rng(s0); buf = np.zeros(n); t = np.arange(n)/SR
    if state == 'thinking':
        D = dampers(MUR[agent], L)
        for i, (at, m) in enumerate(MUR[agent]): place(buf, note(agent, m, .34-.05*i, 1.2, s0+i, D[i]), at, 1, True)
        if brush:   # a brush stirred slowly in a circle, four turns to the loop
            F = np.fft.rfftfreq(n, 1/SR); w = np.fft.rfft(r.standard_normal(n))
            for c, a, k in ((260, 1, 0), (480, .8, .9), (860, .42, 1.9)):
                x = np.fft.irfft(w*np.exp(-.5*(np.log2(np.maximum(F, 1)/c)/.55)**2), n); x /= x.std()
                ph = 2*np.pi*4*t/L; e = .52+.36*np.sin(ph+k)+.12*np.sin(ph/2+k*1.7)
                buf += .020*a*x*e
    elif state == 'working':
        B, N = RHY[agent]; st = L/32; D = dampers([(k*st, m) for k, m, _ in N], L)
        for i, (k, v) in enumerate(B):
            if brush: place(buf, stroke(.24+.08*r.random(), 2.0+.7*v, .35+.2*v, s0+i, touch=.5), k*st+r.normal(0, .005), .75*v, True)
        for i, (k, m, v) in enumerate(N): place(buf, note(agent, m, v*.8, .62, s0+50+i, D[i]), k*st+.012+abs(r.normal(0, .004)), 1, True)
    elif state == 'waiting':   # a fingertip on wood, twice in six seconds, 2.3 s apart, never quite even
        for i, (at, m, v) in enumerate([(.0, A3, .42), (2.3, D4 if agent in ('release', 'handoff', 'fixer') else A3, .30)]):
            place(buf, note(agent, m, v, .42, s0+i, (.05, .04)), at+.02, 1, True)
            if agent == 'qa': place(buf, note(agent, m, v*.5, .4, s0+9+i, (.05, .04)), at+.17, 1, True)
            place(buf, lift(s0+i, .3), at, .5, True)
        buf = np.fft.irfft(np.fft.rfft(buf)/(1+(np.fft.rfftfreq(n, 1/SR)/1300)**2), n)
    return room(buf, .16, True)
# ---------------------------------------------------------------- foley set for the web
FOLEY = {}
for ln, d in (('short', .24), ('long', .62)):
    for sp, k in (('slow', 1.5), ('fast', 3.2)):
        for i in range(1, 5): FOLEY[f'stroke-{ln}-{sp}-{i}'] = (lambda d=d, k=k, s=(ln, sp, i): stroke(d*(1.25 if k < 2 else .85), k, .6, seed_of(*s)))
for nm, f in (('lift', lift), ('dab-land', dab_land), ('dab-throw', dab_throw), ('dab-catch', dab_catch)):
    for i in range(1, 5): FOLEY[f'{nm}-{i}'] = (lambda f=f, s=(nm, i): f(seed_of(*s)))
# file loudness targets (loudest 400 ms) and suggested playback gain
TARGET = {'foley': -27.5, 'sig': -23.5, 'loop': -29.}
GAIN = {'question': 1., 'done': .9, 'error': .8, 'paused': .6, 'idle': .22, 'thinking': .8, 'working': .6, 'waiting': .55,
        'stroke': .55, 'lift': .35, 'dab-land': .45, 'dab-throw': .4, 'dab-catch': .5}
def heard(x):
    """halfway between full speakers and a phone, which hears little below 380 Hz"""
    return .5*(momentary(x)+momentary(filt(x, 380, None, 2)))
def level(x, target, ceil=-6.):
    g = db(target-heard(x)); return x*min(g, db(ceil)/np.abs(x).max())
def trim(x, floor=-54):
    e = np.abs(x); return fades(x[:np.where(e > e.max()*db(floor))[0][-1]+1], .002, .03)
def save(path, x):
    from scipy.io import wavfile
    os.makedirs(os.path.dirname(path), exist_ok=True); d = np.random.default_rng(1); y = np.round(x*32767+(d.random(len(x))-d.random(len(x)))*.5)
    y[np.abs(x) < 1e-7] = 0; wavfile.write(path, SR, np.clip(y, -32768, 32767).astype(np.int16))
def encode(src, dst, pad=None):
    """loops get 0.2 s of themselves on both sides, so codec padding never lands on the loop point"""
    from scipy.io import wavfile
    if pad:
        _, x = wavfile.read(src); k = int(.2*SR); tmp = dst+'.tmp.wav'; wavfile.write(tmp, SR, np.concatenate([x[-k:], x, x[:k]])); src = tmp
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', src, '-c:a', 'libopus', '-b:a', '40k', '-vbr', 'on', dst+'.webm'], check=True)
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', src, '-c:a', 'aac', '-b:a', '64k', '-movflags', '+faststart', dst+'.m4a'], check=True)
    if pad: os.remove(src)
def build(web=True):
    from concurrent.futures import ThreadPoolExecutor
    jobs = []; M = {'sampleRate': SR, 'key': 'D (D E F# A B)', 'sounds': {}}
    def add(name, x, kind, gk, loop=False):
        x = level(x, TARGET[kind]); save(f'{HERE}/wav/{name}.wav', x); L = len(x)/SR
        M['sounds'][name] = dict(seconds=round(L, 3), gain=GAIN[gk], **(dict(loop=True, loopStart=.2, loopEnd=round(.2+L, 6)) if loop else {})); jobs.append((name, loop))
    for k, f in FOLEY.items(): add(f'foley/{k}', trim(room(f(), .10)), 'foley', k.split('-')[0] if k[0] in 'sl' else k[:-2])
    for a in AGENTS:
        for s in STATES: add(f'state/{a}/{s}', signature(a, s), 'loop' if s in LOOPS else 'sig', s, s in LOOPS)
    if web:
        for n, _ in jobs: os.makedirs(os.path.dirname(f'{HERE}/web/{n}'), exist_ok=True)
        with ThreadPoolExecutor(4) as ex: list(ex.map(lambda j: encode(f'{HERE}/wav/{j[0]}.wav', f'{HERE}/web/{j[0]}', j[1]), jobs))
        for n, _ in jobs: M['sounds'][n]['bytes'] = {e: os.path.getsize(f'{HERE}/web/{n}.{e}') for e in ('webm', 'm4a')}
    json.dump(M, open(f'{HERE}/manifest.json', 'w'), indent=1); return M
if __name__ == '__main__':
    m = build('--no-web' not in sys.argv); print(len(m['sounds']), 'sounds')
