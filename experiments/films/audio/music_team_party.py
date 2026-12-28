"""Film 2x = film 2 with an encore of two bars (45.6-50.4, F# major) before the last chord (50.4); 52.8 s. Same as music_film2.py up to 45.0.
Film 2 "One sentence", second version: uplifting, driving pop. 100 BPM, E major, 20 bars = 48 s.
Same grid and hit times as version 1 (music_film2_v1.py): groove in at 4.8, hits 9.6 and 19.2, build 26.4-33.6, stop 33.6,
drop 36.0, bright ending 40.8, final hit 43.2, tag 45.6. Original piece: drum kit, electric bass, acoustic guitar,
electric piano, piano + glockenspiel hook, strings, claps."""
import numpy as np
import synth as S, kit as K, groove as G
from synth import Human, db
KEY = [5]            # semitones added to every pitched note: the encore lifts a whole tone, to F# major


def n2m(x):
    return S.n2m(x) + KEY[0]


G.steps.__defaults__ = tuple(0.0 if n == 'swing' else d for n, d in zip(G.steps.__code__.co_varnames[G.steps.__code__.co_argcount - len(G.steps.__defaults__):], G.steps.__defaults__))
BPM = 100; BEAT = 60 / BPM; BAR = 4 * BEAT; S16 = BEAT / 4
DUR = 22 * BAR
rng = np.random.default_rng(207)
SW = 0.0
sw = lambda x: x + SW * (x % 2)


def T(bar, step=0.0):
    """bar 1-based, step in sixteenths (0..15)"""
    return (bar - 1) * BAR + step * S16


M = S.Mix(DUR, room=dict(rt=0.55, pre=0.006, bright=8000, seed=3, size=0.7), hall=dict(rt=2.2, pre=0.025, bright=5500, seed=5, size=1.4))
tr = {}
kickbuf = lambda: tr["kick"].buf[: int(DUR * S.SR)]
duck = lambda y, d=3.5: K.duck_by(y, kickbuf(), d)
tr["kick"] = M.track("kick", "low", room=0.04, gain=db(2.5), fx=lambda y: S.eq(y, ("hp", 30), ("pk", 60, 1.0, 3), ("pk", 320, 1.2, -4), ("pk", 3500, 1.0, 4)))
tr["bass"] = M.track("bass", "low", room=0.0, gain=db(-4.0), fx=lambda y: duck(S.sat(S.eq(y, ("hp", 36), ("pk", 110, 1.0, 2), ("pk", 800, 1.0, 3), ("pk", 2000, 1.0, 2), ("lp", 5500)) * 1.6, 1.2) / 1.6, 4.5))
tr["sub"] = M.track("sub", "low", room=0, gain=db(-8.0))
tr["snare"] = M.track("snare", "perc", room=0.16, hall=0.05, gain=db(-1.5), fx=lambda y: S.eq(G.par_comp(y), ("hp", 110), ("pk", 200, 1.0, 2), ("hs", 6000, 0.7, 3)))
tr["clap"] = M.track("clap", "perc", room=0.22, hall=0.08, gain=db(-5.5), fx=lambda y: S.width(y, 1.3))
tr["hat"] = M.track("hat", "perc", room=0.08, gain=db(-4.0), fx=lambda y: S.eq(y, ("hp", 600), ("hs", 8000, 0.7, 2)))
tr["tamb"] = M.track("tamb", "perc", room=0.12, gain=db(-15.0), fx=lambda y: S.eq(y, ("hp", 1500)))
tr["shaker"] = M.track("shaker", "perc", room=0.10, gain=db(-25.0), fx=lambda y: S.eq(y, ("hp", 2000)))
tr["tom"] = M.track("tom", "perc", room=0.2, hall=0.08, gain=db(-5.0), fx=lambda y: S.eq(y, ("hp", 60)))
tr["cym"] = M.track("cym", "perc", room=0.05, hall=0.2, gain=db(-9.0), fx=lambda y: S.eq(y, ("hp", 350)))
tr["fxn"] = M.track("fxn", "perc", room=0.0, hall=0.25, gain=db(-19.0))
tr["gtr"] = M.track("gtr", "music", room=0.14, hall=0.06, gain=db(-10.5), fx=lambda y: duck(S.eq(y, ("hp", 130), ("pk", 250, 1.0, -3), ("pk", 3200, 0.8, 2.5), ("hs", 7000, 0.7, 2)), 2.0))
tr["gtr2"] = M.track("gtr2", "music", room=0.14, hall=0.06, gain=db(-12.0), fx=lambda y: duck(S.eq(y, ("hp", 180), ("pk", 3200, 0.8, 2.5), ("hs", 7000, 0.7, 3)), 2.0))
tr["rhodes"] = M.track("rhodes", "music", room=0.08, hall=0.18, gain=db(-9.0), fx=lambda y: duck(G.tremolo(S.eq(y, ("hp", 140), ("pk", 400, 1.0, -2), ("pk", 2500, 0.8, 2)), 100 / 60 * 2, 0.18), 3.0))
tr["piano"] = M.track("piano", "music", room=0.12, hall=0.2, gain=db(-5.5), fx=lambda y: S.eq(y, ("hp", 180), ("pk", 350, 1.0, -3), ("pk", 3000, 0.8, 3), ("hs", 7000, 0.7, 4)))
tr["glock"] = M.track("glock", "music", room=0.1, hall=0.35, gain=db(-15.5), fx=lambda y: S.eq(y, ("hp", 800)))
tr["mar"] = M.track("mar", "music", room=0.18, hall=0.1, gain=db(-11.0), fx=lambda y: S.eq(y, ("hp", 200), ("hs", 4000, 0.7, 3)))
tr["str"] = M.track("str", "music", room=0.04, hall=0.35, gain=db(-23.5), fx=lambda y: duck(S.eq(y, ("hp", 180), ("pk", 2800, 1.0, -3), ("lp", 7500)), 1.5))
tr["brass"] = M.track("brass", "music", room=0.12, hall=0.22, gain=db(-7.5), fx=lambda y: S.eq(y, ("hp", 150), ("pk", 2500, 0.8, 2)))

ebass, gtr, rhodes, piano, glock, mar = K.inst("ebass"), K.inst("agtr"), K.inst("rhodes"), S.inst("piano"), S.inst("glock"), S.inst("marimba")
violin, viola, cello = S.inst("violin_sus"), S.inst("viola_sus"), S.inst("cello_sus")
tpt, tbn = K.inst("tpt_stac"), K.inst("tbn_stac")
kick, snare, stick, hh, hho, crash, splash, tom, tomlo = (K.drum(x) for x in ("br_kick", "sw_snare", "br_stick", "sw_hh", "sw_hh_open", "sw_crash", "sw_splash", "br_tom15", "br_tom18"))
tamb, shd, shu = K.drum("tamb"), K.drum("shaker_d"), K.drum("shaker_u")
revc, revlen = G.reverse(crash.hit(0.9, rng), 1.9)

hk = Human(1, jitter=0.0015); hs = Human(2, jitter=0.002, lag=0.003); hh_h = Human(3, jitter=0.003, lag=0.002, vel_sd=0.07)
hb = Human(4, jitter=0.003, lag=0.004); hg = Human(5, jitter=0.005, vel_sd=0.07); hp = Human(6, jitter=0.004, vel_sd=0.05)


class Lead:
    """an instrument set to the same loudness as the piano"""
    def __init__(self, ins, up=0.0, shift=0):
        r = lambda i, m: float(np.sqrt(np.mean(np.square(i.note(m, 0.8, dur=0.4, rng=np.random.default_rng(1))[: int(0.3 * S.SR)]))) + 1e-9)
        self.i, self.shift = ins, shift; self.g = np.mean([r(piano, m) / r(ins, m + shift) for m in (76, 80, 83, 86)]) * db(up)
    def note(self, m, v=0.8, **k):
        return self.i.note(m + self.shift, v, **k) * self.g

LEAD = Lead(S.inst("violin_pizz"), 2)
BELL = Lead(S.inst("marimba"), -4)
# ---------- harmony ----------
CH = {
    "E":   dict(root="E1", gtr=["E2", "B2", "E3", "G#3", "B3", "E4"], keys=["G#3", "B3", "E4", "F#4"], pad=["E4", "G#4", "B4"]),
    "A":   dict(root="A1", gtr=["A2", "E3", "A3", "C#4", "E4"], keys=["A3", "C#4", "E4", "B4"], pad=["E4", "A4", "C#5"]),
    "B":   dict(root="B1", gtr=["B2", "F#3", "B3", "D#4", "F#4"], keys=["A3", "B3", "D#4", "F#4"], pad=["F#4", "B4", "D#5"]),
    "C#m": dict(root="C#2", gtr=["C#3", "G#3", "C#4", "E4", "G#4"], keys=["G#3", "B3", "C#4", "E4"], pad=["E4", "G#4", "C#5"]),
    "F#m": dict(root="F#1", gtr=["F#2", "C#3", "F#3", "A3", "C#4"], keys=["A3", "C#4", "E4", "F#4"], pad=["F#4", "A4", "C#5"]),
}
#          1    2    3    4    5    6    7     8     9    10   11   12     13   14   15   16   17   18   19   20
BARCH = ['E', 'E', 'E', 'B', 'E', 'A', 'E', 'B', 'A', 'E', 'B', 'C#m', 'A', 'B', 'B', 'E', 'A', 'A', 'E', 'E', 'A', 'E']
ch = lambda bar: CH[BARCH[bar - 1]]

# ---------- drums ----------
K_A = "X.......X.x....."      # verse kick
K_B = "X.......X.x...x."      # with a push
K_4 = "X...X...X...X..."      # four on the floor
H_8 = "x.o.x.o.x.o.x.o."
H_16 = "xgoxxgoxxgoxxgox"


def drums(bar, k=K_A, hat=H_8, clap=True, sn=False, openhat=True, tamb16=False, vs=1.0):
    t0 = T(bar)
    G.steps(tr["kick"], lambda v: kick.hit(v, rng), t0, S16, k, hk, vscale=vs)
    G.steps(tr["hat"], lambda v: hh.hit(v, rng), t0, S16, hat if not openhat else hat[:14] + "..", hh_h, p=0.25, vscale=vs)
    if openhat:
        tr["hat"].add(hho.hit(0.6 * vs, rng, dur=0.28), hh_h.t(t0 + 14 * S16), 0.8, p=0.25)
    for st in (4, 12):
        if clap and sn:
            tr["clap"].add(K.clap(rng, hs.v(0.85 * vs)), hs.t(t0 + sw(st) * S16) - 0.006)
            tr["snare"].add(stick.hit(hs.v(0.7 * vs), rng), hs.t(t0 + sw(st) * S16), 0.6)
        if sn:
            tr["snare"].add(snare.hit(hs.v(0.88 * vs), rng), hs.t(t0 + sw(st) * S16))
    for st, d, vv, p in ((0, tomlo, .85, .1), (2, tom, .6, -.2), (6, tom, .72, -.2), (8, tomlo, .8, .1), (12, tom, .72, -.2), (15, tom, .4, -.2)):
        tr["tom"].add(d.hit(hs.v(vv * vs), rng), hs.t(t0 + st * S16), 0.75, p=p)
    for st, vv in ((2, .6), (6, .8), (12, .8)):
        tr["clap"].add(K.clap(rng, hs.v(vv * vs)), hs.t(t0 + st * S16) - 0.006, 0.8)
    if tamb16:
        G.steps(tr["tamb"], lambda v: tamb.hit(v, rng), t0, S16, "oxXxoxXxoxXxoxXx", hh_h, p=-0.3)
    G.steps(tr["shaker"], lambda v: (shd if rng.random() < 0.5 else shu).hit(v, rng), t0, S16, "XoxoXoxoXoxoXoxo", hh_h, p=-0.35)


def fill(bar, kind="toms"):
    t0 = T(bar)
    if kind == "toms":
        for st, d, v in ((12, snare, 0.7), (13, snare, 0.8), (14, tom, 0.85), (15, tomlo, 0.95)):
            (tr["snare"] if d is snare else tr["tom"]).add(d.hit(v, rng), hs.t(t0 + sw(st) * S16), p=(0.0 if d is snare else (-0.2 if d is tom else 0.25)))
    elif kind == "snare":
        for st, v in ((13, 0.55), (14, 0.75), (15, 0.9)):
            tr["snare"].add(snare.hit(v, rng), hs.t(t0 + sw(st) * S16))


def crash_at(t, v=0.85, which=None, g=1.0):
    tr["cym"].add((which or crash).hit(v, rng), t, g, p=-0.2)


def swell_into(t, g=0.8):
    tr["cym"].add(revc, t - revlen, g, p=0.2)


# ---------- bass ----------
def bass(bar, pat="drive", vs=1.0):
    t0 = T(bar); r = n2m(ch(bar)["root"])
    nxt = n2m(ch(min(bar + 1, 20))["root"])
    if pat == "drive":       # eighths with an octave pop and a walk-up into the next bar
        seq = [(0, 0, 0.95, 1.7), (2, 0, 0.6, 0.9), (3, 0, 0.75, 0.9), (6, 0, 0.9, 1.6), (8, 0, 0.85, 1.7), (10, 12, 0.8, 0.8), (11, 0, 0.7, 0.9), (14, (nxt - r) - (1 if nxt >= r else -1) * 2 if nxt != r else 7, 0.8, 1.7)]
    elif pat == "four":      # straight driving eighths
        seq = [(i, 12 if i in (6, 14) else 0, 0.92 if i % 4 == 0 else 0.72, 1.6) for i in range(0, 16, 2)]
    elif pat == "long":
        seq = [(0, 0, 0.9, 14)]
    else:
        seq = pat
    for st, iv, v, ln in seq:
        tr["bass"].add(ebass.note(r + iv, hb.v(v * vs), dur=ln * S16 * 0.92, rng=rng, rel=0.05), hb.t(t0 + sw(st) * S16))


# ---------- guitar ----------
G_PAT = "D.dud.duD.dud.du"      # D = accented down, d = down, u = up


def guitar(bar, pat=G_PAT, vs=1.0, track="gtr", p=-0.35, top=None):
    t0 = T(bar); notes = [n2m(x) for x in ch(bar)["gtr"]]
    if top:
        notes = notes[-top:]
    for i, c in enumerate(pat):
        if c == ".":
            continue
        up = c == "u"; v = {"D": 0.85, "d": 0.6, "u": 0.5}[c] * vs
        ns = notes[-3:] if up else notes
        G.strum(tr[track], gtr, ns, hg.t(t0 + sw(i) * S16), vel=hg.v(v), up=up, spread=0.009 if up else 0.013, dur=S16 * (2.6 if c == "D" else 1.4), rng=rng, p=p)


# ---------- keys / pads ----------
def keys(bar, vs=1.0, pat=(0, 6, 11)):
    t0 = T(bar)
    for st in pat:
        for m in ch(bar)["keys"]:
            tr["rhodes"].add(rhodes.note(n2m(m), hp.v(0.55 * vs), dur=S16 * (5 if st != pat[-1] else 4.5), rng=rng, rel=0.15), hp.t(t0 + sw(st) * S16), p=0.2)


def strings(bar0, bar1, notes, v=0.5, g=1.0, attack=0.5, rel=0.8):
    c = CH[BARCH[int(bar0) - 1]]; notes = (c["pad"][2], c["pad"][0], c["gtr"][1]) if bar0 not in (19, 22) else notes
    for nn, ins, p in zip(notes, (violin, viola, cello), (-0.3, 0.1, 0.35)):
        if nn:
            nn = nn[:-1] + str(int(nn[-1]) - (1 if ins is violin else 0))
            tr["str"].add(ins.note(n2m(nn), v, dur=T(bar1) - T(bar0), attack=attack, rel=rel, rng=rng, maxlen=14), T(bar0), g, p=p)


# ---------- the hook: 3-3-2 rhythm, twice a bar ----------
HOOK = {'E': ['B5', 'C#6', 'B5', 'A5', 'G#5', 'E5'], 'A': ['C#6', 'D6', 'C#6', 'B5', 'A5', 'E5'], 'B': ['B5', 'C#6', 'B5', 'A5', 'F#5', 'D#5'], 'C#m': ['C#6', 'D#6', 'C#6', 'B5', 'G#5', 'E5'], 'F#m': ['A5', 'B5', 'A5', 'G#5', 'F#5', 'C#5']}
HSTEPS = (0, 2, 3, 6, 8, 12)


def hook(bar, vs=1.0, octave=False, glk=True, marimba=False, notes=None):
    t0 = T(bar); ns = notes or HOOK[BARCH[bar - 1]]
    for st, nn in zip(HSTEPS, ns):
        if nn is None:
            continue
        m = n2m(nn); acc = 1.0 if st in (HSTEPS[0], HSTEPS[3]) else 0.85
        t = hp.t(t0 + sw(st) * S16)
        tr["piano"].add(LEAD.note(m, hp.v(0.8 * vs * acc), dur=S16 * 2.8, rng=rng, rel=0.2), t, p=0.1)
        if octave:
            tr["piano"].add(piano.note(m - 12, hp.v(0.7 * vs * acc), dur=S16 * 2.8, rng=rng, rel=0.2), t + 0.004, 0.8, p=-0.05)
        if glk:
            tr["glock"].add(BELL.note(m - 12, 0.55 * vs * acc, rng=rng), t, p=-0.2)
        if marimba:
            tr["mar"].add(mar.note(m - 12, 0.7 * vs * acc, rng=rng), t, p=0.3)


def stab(t, chord, v=0.85, dur=0.22, g=1.0):
    """whole band on one chord: brass, piano, guitar."""
    c = CH[chord]
    for nn, ins, p in ((c["pad"][2], tpt, -0.25), (c["pad"][1], tpt, 0.1), (c["pad"][0], tbn, 0.3)):
        tr["brass"].add(ins.note(n2m(nn) - (12 if ins is tbn else 0), v, dur=dur, rng=rng, rel=0.08), t, g, p=p)
    for m in c["keys"]:
        tr["piano"].add(piano.note(n2m(m) + 12, v * 0.9, dur=dur * 1.5, rng=rng, rel=0.15), t, 0.6 * g)
    G.strum(tr["gtr"], gtr, [n2m(x) for x in c["gtr"]], t, vel=v, dur=dur * 1.6, rng=rng, p=-0.35)


# =========================== the piece ===========================
# bars 1-2 (0-4.8): someone types one sentence. Light, expectant: muted guitar eighths, a soft chord, shaker; swell into 4.8
for bar in (1, 2):
    t0 = T(bar)
    for i in range(8):
        v = 0.42 + 0.05 * i * (bar - 1) + (0.12 if i % 4 == 0 else 0)
        for m in ("E3", "B3") if i % 2 == 0 else ("B3", "E4"):
            tr["gtr"].add(gtr.note(n2m(m), hg.v(v), dur=S16 * 1.1, rng=rng, rel=0.04), hg.t(t0 + i * 2 * S16), 0.9, p=-0.35)
    G.steps(tr["shaker"], lambda v: (shd if rng.random() < 0.5 else shu).hit(v, rng), t0, S16, "XoxoXoxoXoxoXoxo", hh_h, p=-0.35, vscale=0.8)
    for m in CH["E"]["keys"]:
        tr["rhodes"].add(rhodes.note(n2m(m), 0.45, dur=BAR * 0.95, rng=rng, rel=0.3), t0, p=0.2)
    if bar == 2:
        G.steps(tr["kick"], lambda v: kick.hit(v, rng), t0, S16, "X.......X...X.X.", hk, vscale=0.8)
        fill(2, "snare")
tr["piano"].add(piano.note(n2m("E5"), 0.5, dur=1.5, rng=rng), T(1), 0.8); tr["glock"].add(glock.note(n2m("E6"), 0.4, rng=rng), T(1))
tr["piano"].add(piano.note(n2m("B5"), 0.5, dur=1.5, rng=rng), T(2), 0.8); tr["glock"].add(glock.note(n2m("B6"), 0.4, rng=rng), T(2))
swell_into(T(3), 0.9)
tr["fxn"].add(G.noise_riser(2.2, 500, 8000, seed=1), T(3) - 2.2, 0.7)

# bars 3-4 (4.8-9.6): THE GROOVE arrives with the first orange screen
crash_at(T(3), 0.9); tr["sub"].add(G.sub_drop(80, 41, 1.0), T(3), 0.8)
for bar in (3, 4):
    drums(bar, k=K_A if bar == 3 else K_B, clap=True)
    bass(bar); guitar(bar); keys(bar)
hook(4, vs=0.8, glk=False, notes=[None, None, None, "E5", "G#5", "B5"])      # the hook's pick-up
fill(4, "toms")

# bars 5-8 (9.6-19.2): the hook
crash_at(T(5), 0.95)
for bar in range(5, 9):
    drums(bar, k=K_A if bar % 2 else K_B, clap=True, sn=True)
    bass(bar); guitar(bar); keys(bar)
    hook(bar, glk=True)
fill(8, "toms"); swell_into(T(9), 0.8)

# bars 9-11 (19.2-26.4): second time, bigger: tambourine sixteenths, strings answer, marimba doubles, guitar an octave up as well
crash_at(T(9), 1.0); tr["sub"].add(G.sub_drop(80, 55, 0.8), T(9), 0.6)
for bar in range(9, 12):
    drums(bar, k=K_B, hat=H_16, clap=True, sn=True, tamb16=True)
    bass(bar, "drive"); guitar(bar); guitar(bar, pat="..du..du..du..du", track="gtr2", p=0.4, top=3); keys(bar)
    hook(bar, octave=True, marimba=True)
strings(9, 10, ("C#6", "E5", "A3"), 0.5); strings(10, 11, ("B5", "E5", "G#3"), 0.5); strings(11, 12, ("D#6", "F#5", "B3"), 0.55)
fill(11, "snare")

# bars 12-14 (26.4-33.6): THE BUILD. Four on the floor, snare doubling up, everything climbing, a riser
for bar, hatp, vs in ((12, H_8, 0.9), (13, H_16, 1.0), (14, H_16, 1.0)):
    t0 = T(bar)
    G.steps(tr["kick"], lambda v: kick.hit(v, rng), t0, S16, K_4, hk)
    G.steps(tr["hat"], lambda v: hh.hit(v, rng), t0, S16, hatp, hh_h, p=0.25)
    bass(bar, "four", vs); guitar(bar, pat="D.dud.duD.dud.du"); keys(bar, pat=(0, 4, 8, 12))
    G.steps(tr["tamb"], lambda v: tamb.hit(v, rng), t0, S16, "oxXxoxXxoxXxoxXx", hh_h, p=-0.3)
sn_steps = [(12, i, 0.5 + 0.02 * i) for i in range(0, 16, 4)] + [(13, i, 0.55 + 0.015 * i) for i in range(0, 16, 2)] + [(14, i, 0.6 + 0.022 * i) for i in range(0, 12)]
for bar, st, v in sn_steps:
    tr["snare"].add(snare.hit(min(v, 0.95), rng), hs.t(T(bar, st)), 0.9)
for k in range(8):   # last beat of the build: 32nds
    tr["snare"].add(snare.hit(0.8 + 0.02 * k, rng), T(14, 12) + k * S16 / 2, 0.95)
    tr["tom"].add((tom if k < 4 else tomlo).hit(0.8 + 0.02 * k, rng), T(14, 12) + k * S16 / 2, 0.7, p=-0.2 if k < 4 else 0.25)
for bar in (12, 13, 14):
    for b in range(4):
        tr["clap"].add(K.clap(rng, 0.6 + 0.05 * (bar - 12) * 2), T(bar, 4 * b), 0.55 + 0.15 * (bar - 12))
hook(12, octave=True, marimba=True)
hook(13, octave=True, marimba=True, notes=["E5", "A5", "C#6", "E6", "C#6", "A5"])
hook(14, octave=True, marimba=True, notes=["F#5", "B5", "D#6", "F#6", "B5", "F#6"])
strings(12, 13, ("E6", "G#5", "C#4"), 0.55, attack=0.3); strings(13, 14, ("E6", "A5", "C#4"), 0.62, attack=0.3); strings(14, 15, ("F#6", "B5", "D#4"), 0.72, attack=0.3, rel=0.15)
tr["fxn"].add(G.noise_riser(7.1, 300, 11000, seed=2, curve=2.2), T(12), 1.6)
swell_into(T(15), 1.0)

# bar 15 (33.6-36.0): STOP. One hit, then air: a held chord, the question in the room; a pick-up fill into the drop
tr["kick"].add(kick.hit(1.0, rng), T(15)); crash_at(T(15), 1.0, g=1.1); tr["sub"].add(G.sub_drop(90, 36, 1.6), T(15), 1.0)
stab(T(15), "B", 0.9, dur=0.3)
for m in ("B3", "E4", "F#4", "A4"):
    tr["rhodes"].add(rhodes.note(n2m(m), 0.5, dur=BAR * 0.8, rng=rng, rel=0.3), T(15, 1), 1.2, p=0.2)
tr["glock"].add(glock.note(n2m("B6"), 0.45, rng=rng), T(15, 4)); tr["glock"].add(glock.note(n2m("F#6"), 0.4, rng=rng), T(15, 8))
for st, d, v, p in ((12, snare, 0.8, 0), (13, snare, 0.85, 0), (14, tom, 0.9, -0.2), (15, tomlo, 1.0, 0.25)):
    (tr["snare"] if d is snare else tr["tom"]).add(d.hit(v, rng), T(15, st), p=p)
tr["bass"].add(ebass.note(n2m("B1"), 0.8, dur=S16 * 0.9, rng=rng), T(15, 14)); tr["bass"].add(ebass.note(n2m("G#1"), 0.85, dur=S16 * 0.9, rng=rng), T(15, 15))
swell_into(T(16), 1.1)

# bars 16-17 (36.0-40.8): THE DROP. Everything, hook in octaves with brass on top
crash_at(T(16), 1.0, g=1.15); crash_at(T(16) + 0.01, 0.9, splash, 0.8); tr["sub"].add(G.sub_drop(95, 41, 1.4), T(16), 1.0)
for bar in (16, 17):
    drums(bar, k="X.....x.X.x...x.", hat=H_16, clap=True, sn=True, tamb16=True)
    bass(bar, "drive"); guitar(bar, pat="D.dudud.D.dudud."); guitar(bar, pat="..du..du..du..du", track="gtr2", p=0.4, top=3); keys(bar)
    hook(bar, octave=True, marimba=True)
    for st, nn in zip(HSTEPS, HOOK[BARCH[bar - 1]]):
        if HSTEPS.index(st) in (0, 2, 3, 5):
            tr["brass"].add(tpt.note(n2m(nn) - 12, 0.8, dur=0.2, rng=rng, rel=0.08), T(bar, st), 0.9, p=-0.2)
            tr["brass"].add(tbn.note(n2m(nn) - 24, 0.8, dur=0.2, rng=rng, rel=0.08), T(bar, st), 0.8, p=0.3)
strings(16, 17, ("C#6", "E5", "A3"), 0.7, attack=0.15); strings(17, 18, ("B5", "G#5", "E3"), 0.7, attack=0.15, rel=0.3)
crash_at(T(17), 0.85)
fill(17, "toms")

# bar 18 (40.8-43.2): THE BRIGHT ENDING. The band plays one rising figure together
crash_at(T(18), 1.0, g=1.1); tr["sub"].add(G.sub_drop(90, 55, 0.9), T(18), 0.8)
drums(18, k="X..X..X.X..X..X.", hat=H_16, clap=True, sn=True, tamb16=True, openhat=False)
bass(18, pat=[(0, 0, 0.95, 2.6), (3, 0, 0.9, 2.6), (6, 0, 0.9, 1.7), (8, 2, 0.95, 2.6), (11, 2, 0.9, 2.6), (14, 2, 0.95, 1.7)])
for st, c in ((0, "A"), (3, "A"), (6, "A"), (8, "B"), (11, "B"), (14, "B")):
    stab(T(18, st), c, 0.85 if st not in (0, 8) else 0.95, dur=0.2)
hook(18, octave=True, marimba=True, notes=["A5", "C#6", "E6", "B5", "D#6", "F#6"])
strings(18, 19, ("E6", "A5", "C#4"), 0.75, attack=0.1, rel=0.1)
for k in range(4):
    tr["snare"].add(snare.hit(0.75 + 0.06 * k, rng), T(18, 12 + k), 0.9)
swell_into(T(19), 1.0)

# bar 19 (43.2): the final chord, held
t = T(19)
tr["kick"].add(kick.hit(1.0, rng), t); tr["snare"].add(snare.hit(1.0, rng), t); crash_at(t, 1.0, g=1.2); crash_at(t + 0.012, 0.95, splash, 0.9)
tr["tom"].add(tomlo.hit(1.0, rng), t, p=0.2); tr["sub"].add(G.sub_drop(82, 41, 2.2), t, 1.0)
tr["bass"].add(ebass.note(n2m("E1"), 0.95, dur=3.6, rng=rng, rel=0.6), t)
G.strum(tr["gtr"], gtr, [n2m(x) for x in CH["E"]["gtr"]], t, vel=0.95, rng=rng, p=-0.35, spread=0.02)
for nn, ins, p in (("B5", tpt, -0.25), ("G#5", tpt, 0.1), ("E4", tbn, 0.3), ("E3", tbn, 0.0)):
    tr["brass"].add(K.inst("tpt_sus" if ins is tpt else "tbn_sus").note(n2m(nn) - (0 if ins is tpt else 0), 0.75, dur=2.2, attack=0.02, rel=0.5, rng=rng), t, 0.9, p=p)
for m in ("E3", "B3", "E4", "G#4", "B4", "E5", "E6"):
    tr["piano"].add(piano.note(n2m(m), 0.9, dur=4.0, rng=rng, rel=0.8), t + 0.003 * rng.random(), 0.8)
strings(19, 20.6, ("E6", "B5", "E4"), 0.75, attack=0.05, rel=1.5)
tr["glock"].add(glock.note(n2m("E7"), 0.6, rng=rng), t); tr["glock"].add(glock.note(n2m("B6"), 0.55, rng=rng), t + 0.3); tr["glock"].add(glock.note(n2m("G#6"), 0.5, rng=rng), t + 0.6)
G.steps(tr["tamb"], lambda v: tamb.hit(v, rng), t, S16, "XxXxXxXxoxoxo.o.", hh_h, p=-0.3)

# ---- film2x: THE ENCORE (the crowd of new agents). The last chord rings, a fill, and the band is back a whole tone higher ----
for name_, t_ in tr.items():           # the E major chord is damped before the key lifts
    a_, b_ = int((T(20) - 0.14) * S.SR), int(T(20) * S.SR)
    t_.buf[a_:b_] *= np.linspace(1, 0, b_ - a_)[:, None] ** 2; t_.buf[b_:] = 0
fill(19, "toms"); swell_into(T(20), 1.0)
KEY[0] = 7
# bar 20 (45.6-48.0): everything, the hook in octaves, brass on top, in F# major
crash_at(T(20), 1.0, g=1.15); crash_at(T(20) + 0.01, 0.9, splash, 0.8); tr["sub"].add(G.sub_drop(100, 46, 1.4), T(20), 1.0)
drums(20, k="X.....x.X.x...x.", hat=H_16, clap=True, sn=True, tamb16=True)
bass(20, "drive"); guitar(20, pat="D.dudud.D.dudud."); guitar(20, pat="..du..du..du..du", track="gtr2", p=0.4, top=3); keys(20)
hook(20, octave=True, marimba=True)
for st, nn in zip(HSTEPS, HOOK["E"]):
    if HSTEPS.index(st) in (0, 2, 3, 5):
        tr["brass"].add(tpt.note(n2m(nn) - 12, 0.85, dur=0.2, rng=rng, rel=0.08), T(20, st), 0.9, p=-0.2)
        tr["brass"].add(tbn.note(n2m(nn) - 24, 0.85, dur=0.2, rng=rng, rel=0.08), T(20, st), 0.8, p=0.3)
strings(20, 21, ("B5", "G#5", "E3"), 0.75, attack=0.1, rel=0.3)
fill(20, "toms")
# bar 21 (48.0-50.4): the rising figure once more, the whole band together, snare run into the last chord
crash_at(T(21), 1.0, g=1.1); tr["sub"].add(G.sub_drop(95, 58, 0.9), T(21), 0.8)
drums(21, k="X..X..X.X..X..X.", hat=H_16, clap=True, sn=True, tamb16=True, openhat=False)
bass(21, pat=[(0, 0, 0.95, 2.6), (3, 0, 0.9, 2.6), (6, 0, 0.9, 1.7), (8, 2, 0.95, 2.6), (11, 2, 0.9, 2.6), (14, 2, 0.95, 1.7)])
for st, c in ((0, "A"), (3, "A"), (6, "A"), (8, "B"), (11, "B"), (14, "B")):
    stab(T(21, st), c, 0.9 if st not in (0, 8) else 1.0, dur=0.2)
hook(21, octave=True, marimba=True, notes=["A5", "C#6", "E6", "B5", "D#6", "F#6"])
strings(21, 22, ("E6", "A5", "C#4"), 0.8, attack=0.1, rel=0.1)
for k in range(8):
    tr["snare"].add(snare.hit(0.6 + 0.05 * k, rng), T(21, 12) + k * S16 / 2, 0.9)
swell_into(T(22), 1.0)
# bar 22 (50.4): the last chord, F# major, on the end card; three bells; rings to 52.8
t = T(22)
tr["kick"].add(kick.hit(1.0, rng), t); tr["snare"].add(snare.hit(1.0, rng), t); crash_at(t, 1.0, g=1.2); crash_at(t + 0.012, 0.95, splash, 0.9)
tr["tom"].add(tomlo.hit(1.0, rng), t, p=0.2); tr["sub"].add(G.sub_drop(88, 46, 2.2), t, 1.0)
tr["bass"].add(ebass.note(n2m("E1"), 0.95, dur=2.2, rng=rng, rel=0.4), t)
G.strum(tr["gtr"], gtr, [n2m(x) for x in CH["E"]["gtr"]], t, vel=0.95, rng=rng, p=-0.35, spread=0.02)
for nn, ins, p in (("B5", tpt, -0.25), ("G#5", tpt, 0.1), ("E4", tbn, 0.3), ("E3", tbn, 0.0)):
    tr["brass"].add(K.inst("tpt_sus" if ins is tpt else "tbn_sus").note(n2m(nn), 0.8, dur=1.6, attack=0.02, rel=0.5, rng=rng), t, 0.9, p=p)
for m in ("E3", "B3", "E4", "G#4", "B4", "E5", "E6"):
    tr["piano"].add(piano.note(n2m(m), 0.9, dur=2.4, rng=rng, rel=0.5), t + 0.003 * rng.random(), 0.8)
strings(22, 22.7, ("E6", "B5", "E4"), 0.8, attack=0.05, rel=0.7)
for k, nn in enumerate(("E7", "B6", "G#6")):
    tr["glock"].add(glock.note(n2m(nn), 0.6 - 0.05 * k, rng=rng), t + 0.3 * k)
G.steps(tr["tamb"], lambda v: tamb.hit(v, rng), t, S16, "XxXxXxXxoxoxo.o.", hh_h, p=-0.3)
KEY[0] = 5

stems = M.render(bus_thr=-13, bus_ratio=2.0)
# the arc: each section a step up, the drop and the ending on top
ARC = [(0, 0), (4.7, 0), (4.8, -2.0), (9.5, -2.0), (9.6, -1.2), (19.1, -1.2), (19.2, -0.3), (26.4, -1.0), (33.5, 0.8), (33.6, 0.0), (35.9, 0.0), (36.0, 1.3), (40.7, 1.3), (40.8, 1.8), (45.5, 1.8), (45.6, 2.4), (52.8, 2.4)]
stems = {k: G.auto(v, ARC) for k, v in stems.items()}
f = int(0.5 * S.SR)
for s in stems:
    stems[s][-f:] *= np.linspace(1, 0, f)[:, None]
if __name__ == "__main__":
    S.save_stems(stems, "team_party", target_lufs=-15.0, crest_db=8.5, air_db=1.0)
