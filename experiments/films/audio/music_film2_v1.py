"""Film 2 "One sentence": 100 BPM, D major, 20 bars = 48 s. One long arc. Original piece."""
import numpy as np
import synth as S
from synth import n2m, Human, db

BPM = 100; BEAT = 60 / BPM; BAR = 4 * BEAT; S16 = BEAT / 4
DUR = 20 * BAR
rng = np.random.default_rng(22)


def T(bar, step=0.0):
    """bar 1-based, step in sixteenths (0..15)"""
    return (bar - 1) * BAR + step * S16


M = S.Mix(DUR, room=dict(rt=0.8, pre=0.008, bright=7500, seed=3, size=0.8),
          hall=dict(rt=2.6, pre=0.025, bright=4800, seed=5, size=1.5))
tr = {}
tr["kick"] = M.track("kick", "low", room=0.03, gain=db(-12.0))
tr["bass"] = M.track("bass", "low", room=0.06, gain=db(-7.5), fx=lambda y: S.eq(y, ("hp", 40), ("pk", 800, 1.0, 3.0), ("pk", 2200, 1.0, 2.0), ("lp", 6000)))
tr["sub"] = M.track("sub", "low", room=0, gain=db(-19.0))
tr["shaker"] = M.track("shaker", "perc", room=0.10, gain=db(-11.0), fx=lambda y: S.eq(y, ("hp", 2500)))
tr["click"] = M.track("click", "perc", room=0.22, hall=0.05, gain=db(-10.0), fx=lambda y: S.eq(y, ("hp", 250), ("hs", 5000, 0.7, 3)))
tr["tick"] = M.track("tick", "perc", room=0.25, hall=0.1, gain=db(-13.0), fx=lambda y: S.eq(y, ("hp", 600)))
tr["mar1"] = M.track("mar1", "music", room=0.20, hall=0.08, gain=db(-5.0), fx=lambda y: S.eq(y, ("hp", 120), ("pk", 350, 1.0, -2.0), ("hs", 4000, 0.7, 3.0)))
tr["mar2"] = M.track("mar2", "music", room=0.22, hall=0.10, gain=db(-8.0), fx=lambda y: S.eq(y, ("hp", 200), ("pk", 350, 1.0, -2.0), ("hs", 4000, 0.7, 3.0)))
tr["pizz"] = M.track("pizz", "music", room=0.22, hall=0.12, gain=db(-6.5), fx=lambda y: S.eq(y, ("hp", 90), ("pk", 2500, 1.0, 3), ("hs", 6000, 0.7, 3)))
tr["harp"] = M.track("harp", "music", room=0.10, hall=0.25, gain=db(-8.5), fx=lambda y: S.eq(y, ("hp", 150), ("hs", 5000, 0.7, 3)))
tr["piano"] = M.track("piano", "music", room=0.12, hall=0.22, gain=db(-7.0), fx=lambda y: S.eq(y, ("hp", 70), ("pk", 300, 1.0, -3), ("pk", 3000, 0.8, 2.5), ("hs", 7000, 0.7, 3)))
tr["str"] = M.track("str", "music", room=0.05, hall=0.35, gain=db(-12.0), fx=lambda y: S.eq(y, ("hp", 100), ("pk", 2800, 1.0, -2), ("lp", 9000)))
tr["glock"] = M.track("glock", "music", room=0.1, hall=0.4, gain=db(-18.0), fx=lambda y: S.eq(y, ("hp", 800)))
tr["cym"] = M.track("cym", "perc", room=0.05, hall=0.3, gain=db(-15.0), fx=lambda y: S.eq(y, ("hp", 400)))
tr["bd"] = M.track("bd", "low", room=0.08, hall=0.15, gain=db(-10.0), fx=lambda y: S.eq(y, ("hp", 28), ("lp", 3000)))

mar, pizzc, bassp, harp, piano = S.inst("marimba"), S.inst("cello_pizz"), S.inst("bass_pizz"), S.inst("harp"), S.inst("piano")
vpizz, cello, viola, violin, glock = S.inst("violin_pizz"), S.inst("cello_sus"), S.inst("viola_sus"), S.inst("violin_sus"), S.inst("glock")

shakes = S.perc("VSCO 1 Percussion/varWood/Camo's Shaker/shake*.wav")
clicks = S.perc("VSCO 1 Percussion/drums/snare/drum1/snare1_click*.wav")
claves = S.tuned(S.perc("VSCO 1 Percussion/varWood/claves_mp.wav") + S.perc("VSCO 1 Percussion/varWood/claves_pp1.wav"))
wood = S.tuned(S.perc("VSCO 1 Percussion/varWood/wood_click2_mp.wav"))
cresc_s = S.perc("Percussion/susCymb1-cresc-Short_v1.wav")[0]
cresc_m = S.perc("Percussion/susCymb1-cresc-Median_v1.wav")[0]
cym_pp = S.perc("Percussion/susCymb1-hit_pp_rr*.wav")
cym_mp = S.perc("Percussion/susCymb1-hit_mp_rr*.wav")
bdrum = S.perc("VSCO 1 Percussion/drums/bass/bdrum_muted_mp*.wav") + S.perc("VSCO 1 Percussion/drums/bass/bdrum_mp*.wav")
tri = S.perc("Percussion/Triangle6-HitM_v1_rr*.wav")

# chords per bar (midi sets used by the parts). D major.
D2, E2, Fs2, G2, A2, B2 = n2m("D2"), n2m("E2"), n2m("F#2"), n2m("G2"), n2m("A2"), n2m("B2")
CH = {
    "D":   dict(root=n2m("D2"), tones=[n2m(x) for x in ("D4", "E4", "F#4", "A4", "D5", "E5", "F#5", "A5")]),
    "Bm":  dict(root=n2m("B1"), tones=[n2m(x) for x in ("D4", "F#4", "A4", "B4", "D5", "F#5", "A5", "B5")]),
    "G":   dict(root=n2m("G1"), tones=[n2m(x) for x in ("D4", "F#4", "G4", "B4", "D5", "F#5", "G5", "B5")]),
    "A":   dict(root=n2m("A1"), tones=[n2m(x) for x in ("D4", "E4", "A4", "B4", "D5", "E5", "A5", "B5")]),   # Asus4(add9): no C#, stays pentatonic-friendly
    "A7":  dict(root=n2m("A1"), tones=[n2m(x) for x in ("C#4", "E4", "G4", "A4", "C#5", "E5", "G5", "A5")]),
    "D/F#": dict(root=n2m("F#2"), tones=[n2m(x) for x in ("D4", "E4", "F#4", "A4", "D5", "E5", "F#5", "A5")]),
    "Em":  dict(root=n2m("E2"), tones=[n2m(x) for x in ("E4", "G4", "B4", "D5", "E5", "G5", "B5", "D6")]),
}
BARCH = {1: "D", 2: "D", 3: "D", 4: "D", 5: "D", 6: "Bm", 7: "G", 8: "A", 9: "Bm", 10: "G", 11: "D/F#", 12: "A",
         13: "G", 14: "A", 15: "A", 16: "D", 17: "G", 18: "D", 19: "D", 20: "D"}

h_mar = Human(1, jitter=0.005, lag=0.000, vel_sd=0.07)
h_mar2 = Human(2, jitter=0.006, lag=0.004, vel_sd=0.07)
h_bass = Human(3, jitter=0.005, lag=0.008, vel_sd=0.05)
h_shk = Human(4, jitter=0.004, lag=-0.004, vel_sd=0.08)
h_pz = Human(5, jitter=0.006, lag=0.002, vel_sd=0.06)
h_harp = Human(6, jitter=0.007, lag=0.006, vel_sd=0.07)
h_pno = Human(7, jitter=0.008, lag=0.010, vel_sd=0.06)
h_clk = Human(8, jitter=0.004, lag=0.006, vel_sd=0.06)

# ---------- bars 1-2: emptiness ----------
tr["piano"].add(piano.note(n2m("D2"), 0.30, maxlen=7), 0.02, 0.9)
tr["harp"].add(harp.note(n2m("D3"), 0.35, maxlen=7), 0.03, 0.8)
tr["harp"].add(harp.note(n2m("A4"), 0.22, maxlen=5), T(2, 0) + 0.01, 0.7, p=0.2)
# ---------- bars 3-4: the pulse enters (one note per beat, rising) ----------
line = ["D4", "D4", "E4", "D4", "F#4", "E4", "A4", "F#4"]
for i, nn in enumerate(line):
    v = 0.34 + 0.035 * i
    tr["pizz"].add(pizzc.note(n2m(nn), h_pz.v(v), rng=rng), h_pz.t(T(3, 4 * i)), 1.0, p=-0.15)
tr["harp"].add(harp.note(n2m("D3"), 0.4, maxlen=6), T(3, 0), 0.8)
tr["harp"].add(harp.note(n2m("A3"), 0.42, maxlen=6), T(4, 0), 0.8, p=0.15)
# swell into hit 1
tr["cym"].add(cresc_s, T(5) - len(cresc_s) / S.SR + 0.25, 0.55)

# ---------- marimba figure (groove A onwards) ----------
# 16-step pattern: tone index into chord tones, velocity. Interlocking second part enters at bar 9.
P1 = {0: (0, .78), 3: (3, .55), 6: (2, .62), 8: (4, .70), 10: (3, .45), 11: (1, .50), 14: (3, .60)}
P1b = {0: (0, .78), 3: (3, .55), 6: (4, .62), 8: (5, .72), 10: (4, .45), 11: (3, .52), 13: (2, .42), 14: (4, .62)}
P2 = {2: (5, .50), 5: (6, .46), 7: (4, .40), 9: (6, .52), 12: (7, .56), 15: (5, .42)}


def marimba_bar(bar, pat, track, hum, lvl=1.0, octv=0, pn=-0.25):
    tones = CH[BARCH[bar]]["tones"]
    for st, (ti, v) in pat.items():
        y = mar.note(tones[ti] + octv, hum.v(v * lvl), rng=rng, maxlen=1.6)
        tr[track].add(y, hum.t(T(bar, st)), 1.0, p=pn)


for b in range(5, 15):
    lvl = {5: .78, 6: .82, 7: .86, 8: .9, 9: .9, 10: .92, 11: .95, 12: 1.0, 13: 1.0, 14: 1.05}[b]
    marimba_bar(b, P1 if b % 2 else P1b, "mar1", h_mar, lvl)
    if b >= 9:
        marimba_bar(b, P2, "mar2", h_mar2, lvl * (0.8 if b < 11 else 0.95), pn=0.35)
for b in (16, 17):
    marimba_bar(b, P1b, "mar1", h_mar, 1.05)
    marimba_bar(b, P2, "mar2", h_mar2, 1.0, pn=0.35)

# ---------- bass: pizzicato contrabass + a little sine under it ----------
def bass_note(t, midi, v, dur=0.5):
    tt = h_bass.t(t)
    tr["bass"].add(bassp.note(midi, h_bass.v(v), rng=rng, maxlen=1.6), tt)
    tr["sub"].add(S.sine_bass(midi if midi >= 35 else midi + 12, dur, v, harm=0.15), tt)


BP_A = [(0, 0, .80, .55), (6, 0, .50, .25), (8, 0, .70, .5), (14, 7, .52, .25)]      # (step, interval, vel, dur)
BP_B = [(0, 0, .85, .55), (3, 0, .45, .2), (6, 7, .55, .25), (8, 0, .74, .5), (11, 12, .5, .2), (14, 7, .58, .25)]
BP_C = [(0, 0, .9, .4), (4, 0, .7, .3), (6, 7, .55, .2), (8, 0, .8, .4), (10, 12, .55, .2), (12, 0, .72, .3), (14, 7, .62, .2)]
for b in range(5, 15):
    pat = BP_A if b < 9 else (BP_B if b < 13 else BP_C)
    root = CH[BARCH[b]]["root"] + 12
    for st, iv, v, d in pat:
        bass_note(T(b, st), root + iv - (12 if iv == 12 else 0) + (0 if iv != 12 else 12), v, d * BEAT * 2)
for b in (16, 17):
    root = CH[BARCH[b]]["root"] + 12
    for st, iv, v, d in BP_C:
        bass_note(T(b, st), root + iv, min(v + 0.06, 1), d * BEAT * 2)
# walk-ups into bar lines (ties the long arc together)
bass_note(T(8, 12), n2m("B2"), .5, .2); bass_note(T(12, 12), n2m("B2"), .55, .2); bass_note(T(12, 14), n2m("C#3"), .6, .2)
bass_note(T(14, 15), n2m("C#3"), .6, .15)

# ---------- kick (soft, felt), wood click backbeat, shaker ----------
for b in range(5, 15):
    steps = [0, 8] if b < 9 else ([0, 8, 11] if b < 13 else [0, 4, 8, 12])
    for st in steps:
        v = 0.75 if st in (0, 8) else 0.55
        k = S.kick(120, 55, 0.30, click=0.25, tone=v, seed=b * 16 + st)
        tr["kick"].add(k, T(b, st) + rng.normal(0, 0.002))
        tr["bd"].add(bdrum[rng.integers(0, len(bdrum))][: int(0.5 * S.SR)], T(b, st) + rng.normal(0, 0.002), 0.25 * v)
for b in (16, 17):
    for st in (0, 4, 8, 12):
        tr["kick"].add(S.kick(125, 55, 0.32, click=0.3, tone=0.9, seed=b + st), T(b, st))
        tr["bd"].add(bdrum[rng.integers(0, len(bdrum))][: int(0.5 * S.SR)], T(b, st), 0.3)
for b in list(range(7, 15)) + [16, 17]:
    for st in (4, 12):
        c = clicks[rng.integers(0, len(clicks))]
        tr["click"].add(c, h_clk.t(T(b, st)), h_clk.v(0.7 if b < 9 else 0.85), p=0.12)
        if b >= 13:
            tr["click"].add(claves[0], h_clk.t(T(b, st)) + 0.004, 0.25, p=-0.3)
    if b >= 11:  # ghost
        tr["click"].add(clicks[rng.integers(0, len(clicks))], h_clk.t(T(b, 15)), 0.3, p=0.12)
        tr["click"].add(wood[0], h_clk.t(T(b, 7)), 0.22, p=-0.35)

for b in list(range(5, 15)) + [16, 17]:
    sixteenths = b >= 9
    for st in range(16):
        if not sixteenths and st % 2:
            continue
        acc = 1.0 if st % 4 == 0 else (0.62 if st % 2 == 0 else 0.38)
        if st % 4 == 2:
            acc = 0.8  # off-beat eighth lift
        lvl = {5: .5, 6: .6, 7: .7, 8: .8}.get(b, 1.0)
        y = shakes[(st * 3 + b) % len(shakes)]
        tr["shaker"].add(y[: int(0.16 * S.SR)], h_shk.t(T(b, st)), h_shk.v(acc * 0.8) * lvl, p=0.3)
# sixteenth ticks in groove C (tests passing), rising in level
for b in (13, 14):
    for st in range(16):
        u = ((b - 13) * 16 + st) / 31
        tr["tick"].add(claves[1][: int(0.08 * S.SR)], T(b, st) + rng.normal(0, 0.003), (0.25 + 0.6 * u) * (1.0 if st % 2 == 0 else 0.6), p=-0.4 + 0.8 * u)

# ---------- harp: rolling broken chords from bar 9 ----------
HP = [0, 2, 4, 5, 4, 2, 3, 5, 6, 5, 4, 2, 3, 4, 5, 7]
for b in list(range(9, 15)) + [16, 17]:
    tones = CH[BARCH[b]]["tones"]
    for st in range(16):
        if b < 11 and st % 2:
            continue
        v = 0.36 + 0.12 * (st % 4 == 0) + 0.03 * (b - 9)
        tr["harp"].add(harp.note(tones[HP[st]] + (12 if b >= 13 else 0), h_harp.v(min(v, .8)), rng=rng, maxlen=3.0),
                       h_harp.t(T(b, st)), 1.0, p=0.25 * np.sin(st * 0.8))

# ---------- strings: one long climbing line (cello), viola/violin joining ----------
def sus(instr, midi, t0, t1, v, attack=0.5, rel=0.6, p=0.0, g=1.0):
    y = instr.note(midi, v, dur=t1 - t0, rel=rel, attack=attack, maxlen=t1 - t0 + rel + 0.1, dark=True)
    tr["str"].add(y, t0 - attack * 0.3, g, p=p)


cl = [(9, "B2"), (10, "D3"), (11, "F#3"), (12, "A3"), (13, "B3"), (14, "C#4")]
for i, (b, nn) in enumerate(cl):
    sus(cello, n2m(nn), T(b), T(b + 1) + 0.15, 0.45 + 0.07 * i, p=-0.2, g=0.8 + 0.06 * i)
va = [(11, "A3"), (12, "E4"), (13, "D4"), (14, "E4")]
for i, (b, nn) in enumerate(va):
    sus(viola, n2m(nn), T(b), T(b + 1) + 0.15, 0.4 + 0.08 * i, p=0.25, g=0.6 + 0.08 * i)
vl = [(13, "B4"), (14, "A4")]
for i, (b, nn) in enumerate(vl):
    sus(violin, n2m(nn), T(b), T(b + 1) + 0.1, 0.5 + 0.1 * i, p=0.1, g=0.6)
# bar 15: the held moment: one high note, very soft, plus a barely-there low fifth
sus(violin, n2m("A5"), T(15) - 0.05, T(16) + 0.05, 0.30, attack=0.02, rel=0.25, g=0.55, p=0.05)
sus(viola, n2m("E4"), T(15) + 0.3, T(16), 0.25, attack=1.2, rel=0.2, g=0.35, p=-0.1)
tr["tick"].add(claves[1][: int(0.08 * S.SR)], T(15, 8), 0.5)
# bars 16-17 full: warm chord beds
for (b, notes) in ((16, ("D3", "A3", "F#4", "D5")), (17, ("G2", "B3", "D4", "B4"))):
    for j, nn in enumerate(notes):
        instr = cello if j < 2 else (viola if j == 2 else violin)
        sus(instr, n2m(nn), T(b), T(b + 1) + 0.1, 0.75, attack=0.12, rel=0.4, p=(-0.3, -0.1, 0.15, 0.3)[j], g=0.85)
# bar 18: resolve chord, long
for j, nn in enumerate(("D2", "A2", "F#3", "D4", "A4")):
    instr = cello if j < 3 else (viola if j == 3 else violin)
    sus(instr, n2m(nn), T(18), T(19, 8), 0.6, attack=0.08, rel=2.6, p=(-0.2, -0.3, -0.05, 0.2, 0.3)[j], g=0.8)

# ---------- piano: the tune. Sparse answer phrases, then full in 16-17 ----------
def pn(t, nn, v, p=0.05, maxlen=4.0, g=1.0):
    tr["piano"].add(piano.note(n2m(nn), h_pno.v(v), rng=rng, maxlen=maxlen), h_pno.t(t), g, p=p)


# motif (2 bars): A4 . D5 E5 | F#5 . . E5 D5 . . A4 -> answered a third higher later
MOT = [(0, "F#5", .62), (3, "E5", .5), (6, "D5", .55), (8, "A4", .6), (14, "B4", .48)]
MOT2 = [(0, "D5", .6), (3, "E5", .52), (6, "F#5", .6), (8, "A5", .68), (12, "F#5", .5), (14, "E5", .5)]
for st, nn, v in MOT:
    pn(T(7, st), nn, v * 0.8)
for st, nn, v in MOT:
    pn(T(9, st), nn, v)
for st, nn, v in MOT2:
    pn(T(10, st), nn, v)
for st, nn, v in MOT:
    pn(T(11, st), nn, v + .05)
for st, nn, v in [(0, "E5", .62), (3, "F#5", .55), (6, "A5", .66), (8, "B5", .72), (12, "A5", .6), (14, "E5", .55)]:
    pn(T(12, st), nn, v)
# groove C: octave line rising
for st, nn, v in [(0, "B4", .6), (4, "D5", .62), (8, "F#5", .66), (12, "G5", .7)]:
    pn(T(13, st), nn, v); pn(T(13, st), nn[:-1] + str(int(nn[-1]) + 1), v - .15, p=0.2)
for st, nn, v in [(0, "A5", .72), (4, "B5", .74), (8, "C#6", .78), (11, "D6", .7), (12, "E6", .84)]:
    pn(T(14, st), nn, v); pn(T(14, st), nn[:-1] + str(int(nn[-1]) - 1), v - .12, p=-0.1)
# left hand roots from bar 9
for b in range(9, 15):
    r = CH[BARCH[b]]["root"] + 12
    tr["piano"].add(piano.note(r, h_pno.v(0.5), rng=rng, maxlen=3.5), h_pno.t(T(b)), 0.8, p=-0.15)
    tr["piano"].add(piano.note(r + 7, h_pno.v(0.4), rng=rng, maxlen=3.0), h_pno.t(T(b, 8)), 0.7, p=-0.1)
# HIT 3 + full section: tune in octaves with violin pizz + glock
FULL = [(16, 0, "F#5", .9), (16, 3, "E5", .7), (16, 6, "D5", .74), (16, 8, "A5", .88), (16, 12, "F#5", .7), (16, 14, "E5", .7),
        (17, 0, "D5", .85), (17, 3, "E5", .7), (17, 6, "G5", .8), (17, 8, "B5", .9), (17, 11, "A5", .74), (17, 14, "E5", .72)]
for b, st, nn, v in FULL:
    pn(T(b, st), nn, v); pn(T(b, st), nn[:-1] + str(int(nn[-1]) - 1), v - .2, p=-0.1)
    tr["pizz"].add(vpizz.note(n2m(nn), h_pz.v(v * .8), rng=rng), h_pz.t(T(b, st)), 0.8, p=0.3)
    if st in (0, 8):
        tr["glock"].add(glock.note(n2m(nn) + 12, 0.5, maxlen=3), T(b, st) + 0.005, 1.0, p=0.2)
for b, ch in ((16, ("D2", "D3", "A3", "D4", "F#4")), (17, ("G2", "G3", "B3", "D4"))):
    for j, nn in enumerate(ch):
        pn(T(b) + 0.006 * j, nn, .8 - 0.04 * j, p=-0.2 + 0.08 * j, maxlen=5)
    for nn in ch[1:]:
        pn(T(b, 8), nn, .5, p=-0.1)
# pizz cello offbeats in groove B/C
for b in range(9, 15):
    tones = CH[BARCH[b]]["tones"]
    for st, ti in ((2, 0), (10, 1)) if b < 13 else ((2, 0), (6, 2), (10, 1), (14, 3)):
        tr["pizz"].add(pizzc.note(tones[ti] - 12, h_pz.v(.5), rng=rng), h_pz.t(T(b, st)), 0.7, p=-0.3)

# ---------- hits ----------
def hit(t, size, notes, crash=True):
    tr["bd"].add(S.perc("VSCO 1 Percussion/drums/bass/bdrum_f*.wav")[0][: int(2.0 * S.SR)], t, size)
    tr["sub"].add(S.sine_bass(n2m("D1") + 12, 0.9, size, harm=0.1), t)
    for nn in notes:
        tr["piano"].add(piano.note(n2m(nn), 0.55 + 0.35 * size, maxlen=6), t + rng.uniform(0, 0.006), 1.0)
    if crash:
        c = cym_mp[0] if size > 0.8 else cym_pp[0]
        tr["cym"].add(c[: int(4 * S.SR)], t, 0.5 + 0.5 * size, p=0.2)


hit(T(5), 0.6, ("D2", "D3"))
hit(T(9), 0.7, ("B1", "B2"), crash=True)
tr["cym"].add(cresc_s, T(9) - len(cresc_s) / S.SR + 0.25, 0.6, p=-0.2)
# crescendo to the stop
tr["cym"].add(cresc_m, T(15) - len(cresc_m) / S.SR + 0.30, 0.8)
# HIT 3
hit(T(16), 1.0, ("D1", "D2"))
tr["glock"].add(glock.note(n2m("A6"), 0.6, maxlen=4), T(16), 1.0, p=-0.2)
tr["cym"].add(tri[0][: int(3 * S.SR)], T(16), 0.35, p=0.4)
# HIT 4: the resolve. Dadd9 spread, soft and warm
tr["bd"].add(S.perc("VSCO 1 Percussion/drums/bass/bdrum_mp*.wav")[0][: int(2.5 * S.SR)], T(18), 0.8)
tr["sub"].add(S.sine_bass(n2m("D2"), 1.4, 0.8, harm=0.1), T(18))
for j, nn in enumerate(("D2", "A2", "D3", "F#3", "A3", "E4", "F#4", "A4", "D5")):
    pn(T(18) + 0.012 * j, nn, .7 - 0.02 * j, p=-0.25 + 0.06 * j, maxlen=7)
for j, nn in enumerate(("D3", "A3", "D4", "F#4", "A4", "D5", "E5", "A5")):
    tr["harp"].add(harp.note(n2m(nn), 0.6, maxlen=7), T(18) + 0.03 + 0.022 * j, 1.3, p=-0.3 + 0.08 * j)
tr["glock"].add(glock.note(n2m("F#6"), 0.45, maxlen=5), T(18) + 0.02, 1.0)
tr["cym"].add(cym_pp[1][: int(5 * S.SR)], T(18), 0.7)
# bars 18-19: the opening pulse returns, thinning
back = [(18, 8, "D4", .40), (18, 12, "E4", .36), (19, 0, "F#4", .40), (19, 4, "E4", .33), (19, 8, "D4", .34), (19, 12, "A3", .28)]
for b, st, nn, v in back:
    tr["pizz"].add(pizzc.note(n2m(nn), h_pz.v(v), rng=rng), h_pz.t(T(b, st)), 1.0, p=-0.15)
tr["harp"].add(harp.note(n2m("A4"), 0.3, maxlen=5), T(19, 6), 0.8, p=0.2)
# bar 20: the last low D
tr["piano"].add(piano.note(n2m("D2"), 0.32, maxlen=5), T(20) + 0.01, 0.9)
tr["harp"].add(harp.note(n2m("D3"), 0.36, maxlen=5), T(20) + 0.02, 0.8)
tr["harp"].add(harp.note(n2m("D5"), 0.2, maxlen=4), T(20, 8), 0.6, p=0.2)

# hard stops: groove cuts dead at bar 15 and at bar 18 (only the held notes / the chord remain)
for name in ("kick", "bass", "sub", "shaker", "click", "mar1", "mar2", "harp", "piano", "pizz", "bd", "cym"):
    t = tr[name]
    s = int(T(15) * S.SR); e = int((T(16) - 0.02) * S.SR); f = int(0.03 * S.SR)
    t.buf[s - f:s] *= np.linspace(1, 0, f)[:, None]
    keep = 0.0
    t.buf[s:e] *= keep
for name in ("kick", "bass", "shaker", "click", "mar1", "mar2"):
    t = tr[name]
    s = int(T(18) * S.SR); f = int(0.02 * S.SR)
    t.buf[s - f:s] *= np.linspace(1, 0, f)[:, None]
    t.buf[s:] = 0


def post(stems):
    n = len(stems["music"]); t = np.arange(n) / S.SR
    # the long arc: music stem opens up gradually (filter) through groove A, fully open at HIT 2
    a, b = int(T(5) * S.SR), int(T(9) * S.SR)
    seg = S.sweep_lp(stems["music"][a:b], 2200, 14000, curve=1.6)
    stems["music"][a:b] = seg
    # arc level automation (dB) across sections
    pts = [(0, 9.0), (T(5) - 0.02, 8.0), (T(5), -3.0), (T(9), -2.0), (T(13), -1.0), (T(15) - 0.01, 0.5), (T(15), 3.0), (T(16) - 0.01, 3.0), (T(16), 1.0), (T(18), 0.0), (DUR, -1.0)]
    g = S.db(np.interp(t, [p[0] for p in pts], [p[1] for p in pts])).astype(np.float32)
    for s in stems:
        stems[s] *= g[:, None]
    stems["music"] = S.eq(S.width(stems["music"], 0.55), ("hs", 9000, 0.7, 2.5))
    stems["perc"] = S.width(stems["perc"], 0.6)
    stems["low"] = S.width(stems["low"], 0.0)
    # final fade
    f0 = int((DUR - 1.2) * S.SR)
    fade = np.ones(n, np.float32); fade[f0:] = np.linspace(1, 0, n - f0) ** 2
    for s in stems:
        stems[s] *= fade[:, None]
    return stems


if __name__ == "__main__":
    stems = M.render(bus_thr=-15, bus_ratio=1.7, post=post)
    S.save_stems(stems, "film2", target_lufs=-16.0)
