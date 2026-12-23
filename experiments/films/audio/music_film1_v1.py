"""Film 1 "The clipboard". Part A: 150 BPM, nervous percussion that stacks for 12 bars and stops dead at 19.2 s.
1 s (and more) of true silence. Part B from 21.0 s: 112.5 BPM, D major, warm, open, forward; hit on bar 12. Original piece."""
import json
import numpy as np
import synth as S
from synth import n2m, Human, db

T_STOP = 19.2          # 12 bars at 150 BPM
T_B = 21.0             # part B bar 1
A_BEAT = 0.4; A_BAR = 1.6; A16 = 0.1
B_BEAT = 60 / 112.5; B_BAR = 4 * B_BEAT; B16 = B_BEAT / 4
NB = 14
DUR = T_B + NB * B_BAR + 2.2
rng = np.random.default_rng(11)


def TA(bar, step=0.0):
    return (bar - 1) * A_BAR + step * A16


def TB(bar, step=0.0):
    return T_B + (bar - 1) * B_BAR + step * B16


M = S.Mix(DUR, room=dict(rt=0.6, pre=0.006, bright=7500, seed=3, size=0.6), hall=dict(rt=2.4, pre=0.025, bright=5000, seed=5, size=1.4))
dr = lambda y: S.sat(S.comp(y, thr=-20, ratio=3, att=0.01, rel=0.09, makeup=2, mix=0.5), 1.0)
tr = {}
tr["kick"] = M.track("kick", "low", room=0.04, gain=db(-12.0), fx=lambda y: S.sat(y * 1.5, 1.3) / 1.3)
tr["bass"] = M.track("bass", "low", room=0.06, gain=db(-7.5), fx=lambda y: S.eq(y, ("hp", 40), ("pk", 800, 1.0, 3), ("pk", 2200, 1.0, 2), ("lp", 6000)))
tr["sub"] = M.track("sub", "low", room=0, gain=db(-19.0))
tr["timp"] = M.track("timp", "low", room=0.12, hall=0.1, gain=db(-8.0), fx=lambda y: S.eq(y, ("hp", 40)))
tr["wood"] = M.track("wood", "perc", room=0.2, gain=db(-6.0), fx=lambda y: S.eq(y, ("hp", 250)))
tr["shk"] = M.track("shk", "perc", room=0.08, gain=db(-8.0), fx=lambda y: S.eq(y, ("hp", 2500)))
tr["skin"] = M.track("skin", "perc", room=0.15, gain=db(-6.0), fx=lambda y: dr(S.eq(y, ("hp", 110), ("pk", 3500, 1.0, 2))))
tr["snare"] = M.track("snare", "perc", room=0.16, gain=db(-6.0), fx=lambda y: dr(S.eq(y, ("hp", 130), ("hs", 6000, 0.7, 2))))
tr["click"] = M.track("click", "perc", room=0.2, hall=0.04, gain=db(-9.0), fx=lambda y: S.eq(y, ("hp", 250), ("hs", 5000, 0.7, 3)))
tr["spic"] = M.track("spic", "music", room=0.2, hall=0.05, gain=db(-7.0), fx=lambda y: S.eq(y, ("hp", 80), ("pk", 2500, 1.0, 3)))
tr["trem"] = M.track("trem", "music", room=0.1, hall=0.25, gain=db(-10.0), fx=lambda y: S.eq(y, ("hp", 120), ("lp", 9000)))
tr["mal"] = M.track("mal", "music", room=0.2, hall=0.08, gain=db(-4.5), fx=lambda y: S.eq(y, ("hp", 130), ("pk", 350, 1.0, -2), ("hs", 4000, 0.7, 3)))
tr["pizz"] = M.track("pizz", "music", room=0.22, hall=0.1, gain=db(-6.5), fx=lambda y: S.eq(y, ("hp", 90), ("pk", 2500, 1.0, 3), ("hs", 6000, 0.7, 3)))
tr["harp"] = M.track("harp", "music", room=0.1, hall=0.25, gain=db(-9.0), fx=lambda y: S.eq(y, ("hp", 150), ("hs", 5000, 0.7, 3)))
tr["piano"] = M.track("piano", "music", room=0.12, hall=0.2, gain=db(-5.5), fx=lambda y: S.eq(y, ("hp", 70), ("pk", 300, 1.0, -3), ("pk", 3000, 0.8, 2.5), ("hs", 7000, 0.7, 3)))
tr["str"] = M.track("str", "music", room=0.05, hall=0.35, gain=db(-10.5), fx=lambda y: S.eq(y, ("hp", 100), ("pk", 2800, 1.0, -2), ("lp", 9000)))
tr["glock"] = M.track("glock", "music", room=0.1, hall=0.4, gain=db(-18.0), fx=lambda y: S.eq(y, ("hp", 800)))
tr["cym"] = M.track("cym", "perc", room=0.05, hall=0.25, gain=db(-13.0), fx=lambda y: S.eq(y, ("hp", 400)))
tr["bd"] = M.track("bd", "low", room=0.08, hall=0.12, gain=db(-10.0), fx=lambda y: S.eq(y, ("hp", 28), ("lp", 3000)))

P = S.perc; V1 = "VSCO 1 Percussion/"
wclick = S.tuned(P(V1 + "varWood/wood_click*.wav")); clv = S.tuned(P("Percussion/Claves1_Hit_v[123]_rr*_Sum.wav"))
logh = S.tuned(P("Percussion/LogDrumHi_MedM_v*_rr*_Sum.wav")); logl = S.tuned(P("Percussion/LogDrumLo_MedM_v*_rr*_Sum.wav"))
shk = P(V1 + "varWood/Camo's Shaker/shake*.wav"); tamb = P("Percussion/Tamb1-Hit_v*_rr*_Sum.wav")
conga = S.tuned(P("Percussion/Conga-HitN_v*_rr*_Sum.wav")); quinto = S.tuned(P("Percussion/Quinto-HitN_v*_rr*_Sum.wav")); tumba = S.tuned(P("Percussion/Tumba-HitN_v*_rr*_Sum.wav"))
ctap = S.tuned(P("Percussion/Conga-Tap1_v1_rr*_Sum.wav") + P("Percussion/Quinto-Tap1_v1_rr*_Sum.wav"))
sn_pp = P(V1 + "drums/snare/drum1/snare1_pp*_*.wav"); sn_mp = P(V1 + "drums/snare/drum1/snare1_mp_[12].wav"); sn_f = P(V1 + "drums/snare/drum1/snare1_f_*.wav")
sn_click = P(V1 + "drums/snare/drum1/snare1_click*.wav"); sn_rim = P(V1 + "drums/snare/drum1/snare1_rimshot_*.wav")
bdm = P(V1 + "drums/bass/bdrum_muted_mf*.wav") + P(V1 + "drums/bass/bdrum_muted_mp*.wav"); bdf = P(V1 + "drums/bass/bdrum_f*.wav")
cresc_s = P("Percussion/susCymb1-cresc-Short_v1.wav")[0]; cresc_m = P("Percussion/susCymb1-cresc-Median_v1.wav")[0]
cym_mp = P("Percussion/susCymb1-hit_mp_rr*.wav"); cym_pp = P("Percussion/susCymb1-hit_pp_rr*.wav"); tri = P("Percussion/Triangle6-HitM_v1_rr*.wav")
cow = S.tuned(P("Percussion/Cowbell1_Hit_v2_rr*_Sum.wav")); ratch = P(V1 + "varWood/ratchet*.wav")
timp = S.Inst(S.scan("Percussion/Timpani/*.wav", r"(?P<n>[A-G]#?\d)"), tight=True) if False else None
mar, xyl, piano, bassp, harp, glock = S.inst("marimba"), S.inst("xylo"), S.inst("piano"), S.inst("bass_pizz"), S.inst("harp"), S.inst("glock")
spic, ctrem, vtrem, cpizz, vpizz = S.inst("cello_spic"), S.inst("cello_trem"), S.inst("violin_trem"), S.inst("cello_pizz"), S.inst("violin_pizz")
cello, viola, violin = S.inst("cello_sus"), S.inst("viola_sus"), S.inst("violin_sus")


def pick(lst):
    return lst[int(rng.integers(0, len(lst)))]


hA = {k: Human(i + 30, jitter=j, lag=l, vel_sd=v) for i, (k, j, l, v) in enumerate([
    ("wood", .003, 0, .08), ("shk", .003, -.003, .08), ("skin", .004, .002, .08), ("snare", .003, .003, .07), ("spic", .004, .003, .06), ("mal", .004, 0, .07)])}

# =================== PART A: stacking, nervous. 12 bars, each one adds or tightens something ===================
# layer 1 (bar 1-): the tick. Uneven accents, like someone copy-pasting: 3+3+2+3+3+2
ACC = [1, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 0, 0, 1, 0]
for b in range(1, 13):
    lvl = min(0.6 + 0.04 * b, 1.0)
    for st in range(0, 16, 1 if b >= 5 else 2):
        a = ACC[st]
        v = (0.85 if a else 0.38) * lvl
        tr["wood"].add(pick(wclick)[: int(0.12 * S.SR)], hA["wood"].t(TA(b, st)), hA["wood"].v(v), p=-0.3)
    # soft low pulse on 1 (and later on more beats)
    for st in ([0] if b < 5 else ([0, 10] if b < 9 else [0, 6, 10] if b < 11 else [0, 4, 8, 12])):
        tr["kick"].add(S.kick(140, 55, 0.25, click=0.4, tone=0.6 + 0.03 * b, seed=b * 16 + st), TA(b, st))
        tr["bd"].add(pick(bdm)[: int(0.4 * S.SR)], TA(b, st), 0.3)
# layer 2 (bar 3-): shaker sixteenths + spiccato cellos on B, a semitone neighbour creeping in
for b in range(3, 13):
    lvl = min(0.5 + 0.06 * (b - 3), 1.0)
    for st in range(16):
        acc = {0: .6, 1: .32, 2: .85, 3: .4}[st % 4]
        tr["shk"].add(shk[(st * 3 + b) % len(shk)][: int(0.1 * S.SR)], hA["shk"].t(TA(b, st)), hA["shk"].v(acc * .85) * lvl, p=0.3)
    notes = ["B2"] * 8
    if b >= 5:
        notes[3] = "C3"; notes[7] = "A2" if b % 2 else "C3"
    if b >= 9:
        notes = ["B2", "B2", "C3", "B2", "D3", "C3", "B2", "C3"] if b % 2 else ["B2", "D3", "C3", "B2", "F3", "E3", "C3", "B2"]
    for i, nn in enumerate(notes):
        v = (0.7 if i % 2 == 0 else 0.5) * (0.55 + 0.045 * b)
        tr["spic"].add(spic.note(n2m(nn), hA["spic"].v(min(v, 1)), dur=0.14, rel=0.05, rng=rng), hA["spic"].t(TA(b, 2 * i)), 1.0, p=-0.15)
        if b >= 7:
            tr["spic"].add(spic.note(n2m(nn) + 12, hA["spic"].v(min(v * .8, 1)), dur=0.12, rel=0.05, rng=rng), hA["spic"].t(TA(b, 2 * i)), 0.6, p=0.25)
# layer 3 (bar 5-): hand drums, syncopated; claves 3-3-2
CG = [(1, "t", .45), (3, "q", .75), (4, "t", .4), (6, "c", .8), (9, "q", .6), (11, "c", .75), (13, "t", .45), (14, "u", .85)]
for b in range(5, 13):
    for st, k, v in CG:
        src = {"t": ctap, "q": quinto, "c": conga, "u": tumba}[k]
        tr["skin"].add(pick(src)[: int(0.5 * S.SR)], hA["skin"].t(TA(b, st)), hA["skin"].v(v) * min(0.7 + 0.05 * (b - 5), 1), p={"t": .15, "q": .35, "c": .25, "u": .1}[k])
    for st in (0, 3, 6, 8, 11, 14):
        tr["wood"].add(pick(clv)[: int(0.2 * S.SR)], hA["wood"].t(TA(b, st)), 0.5, p=0.4)
# layer 4 (bar 7-): snare ghosts and rims, a nervous marimba cell that never resolves (B D F# C)
CELL = [(0, "B4"), (2, "D5"), (3, "F#5"), (5, "C5"), (6, "B4"), (8, "D5"), (10, "C5"), (11, "F#5"), (13, "C5"), (14, "B4")]
for b in range(7, 13):
    for st in (4, 12):
        tr["snare"].add(pick(sn_click if b < 9 else sn_rim)[: int(0.4 * S.SR)], hA["snare"].t(TA(b, st)), 0.7)
    for st in (7, 9, 15) if b < 10 else (3, 7, 9, 13, 15):
        tr["snare"].add(pick(sn_pp)[: int(0.3 * S.SR)], hA["snare"].t(TA(b, st)), 0.6, p=0.1)
    for st, nn in CELL:
        up = 12 if b >= 11 else 0
        tr["mal"].add(mar.note(n2m(nn) + up, hA["mal"].v(0.55 + 0.04 * (b - 7) + (0.15 if st in (0, 8) else 0)), dur=0.1, rng=rng), hA["mal"].t(TA(b, st)), 1.0, p=0.3)
        if b >= 10:
            tr["mal"].add(xyl.note(n2m(nn) + 12, hA["mal"].v(0.5), rng=rng), hA["mal"].t(TA(b, st)) + 0.004, 0.5, p=-0.35)
# layer 5 (bar 9-): tremolo strings climbing by semitones, tambourine, low hits
def trem(instr, nn, t0, t1, v, p, g=1.0):
    y = instr.note(n2m(nn), v, dur=t1 - t0, rel=0.05, attack=min(1.0, (t1 - t0) * 0.6), maxlen=t1 - t0 + 0.2)
    tr["trem"].add(y, t0, g, p=p)


for b, nn in ((9, "B3"), (10, "C4"), (11, "D4"), (12, "E4")):
    trem(ctrem if b < 11 else vtrem, nn, TA(b), TA(b + 1), 0.45 + 0.13 * (b - 9), -0.2, 0.7 + 0.15 * (b - 9))
    trem(vtrem, {"B3": "F#4", "C4": "G4", "D4": "A4", "E4": "C5"}[nn], TA(b), TA(b + 1), 0.4 + 0.13 * (b - 9), 0.25, 0.6 + 0.15 * (b - 9))
    for st in range(16):
        tr["shk"].add(pick(tamb)[: int(0.1 * S.SR)], hA["shk"].t(TA(b, st)), (0.3 if st % 2 else 0.55) * (0.6 + 0.13 * (b - 9)), p=-0.35)
    for st in ((0,) if b < 11 else (0, 8)):
        tr["bd"].add(bdf[0][: int(1.2 * S.SR)], TA(b, st), 0.5 + 0.1 * (b - 9))
# bars 11-12: everything tightens: snare sixteenths crescendo, then thirty-seconds in the last half bar; cymbal swell
for i in range(16):
    tr["snare"].add(pick(sn_mp)[: int(0.25 * S.SR)], TA(12, i) + rng.normal(0, 0.002), 0.3 + 0.035 * i, p=0.05)
for i in range(16):
    tr["snare"].add(pick(sn_mp if i < 10 else sn_f)[: int(0.2 * S.SR)], TA(12, 8) + i * 0.05 + rng.normal(0, 0.002), 0.45 + 0.035 * i, p=0.05)
for st in range(8, 16, 2):
    tr["skin"].add(pick(tumba), TA(12, st), 0.9, p=0.1); tr["metal" if False else "wood"].add(pick(cow)[: int(0.25 * S.SR)], TA(12, st), 0.5, p=-0.4)
env = np.abs(cresc_m).max(axis=1); pk = int(np.argmax(env))
seg = cresc_m[max(pk - int(3.0 * S.SR), 0): pk].copy(); seg[:9600] *= np.linspace(0, 1, 9600)[:, None]
tr["cym"].add(seg, T_STOP - len(seg) / S.SR, 1.2)
r = ratch[0]; tr["wood"].add(S.eq(r[: int(1.5 * S.SR)], ("hp", 400)), T_STOP - 1.55, 0.35, p=0.3)

# =================== PART B: warm, open, forward ===================
CH = {"D": ("D2", ["D4", "E4", "F#4", "A4", "D5", "E5", "F#5", "A5"]), "G": ("G1", ["D4", "G4", "A4", "B4", "D5", "G5", "A5", "B5"]),
      "Bm": ("B1", ["D4", "F#4", "A4", "B4", "D5", "F#5", "A5", "B5"]), "A": ("A1", ["C#4", "E4", "A4", "B4", "C#5", "E5", "A5", "B5"]),
      "D/F#": ("F#2", ["D4", "E4", "F#4", "A4", "D5", "E5", "F#5", "A5"]), "Em": ("E2", ["E4", "G4", "B4", "D5", "E5", "G5", "B5", "D6"]),
      "Asus": ("A1", ["D4", "E4", "A4", "B4", "D5", "E5", "A5", "B5"])}
BCH = {1: "D", 2: "D", 3: "G", 4: "Bm", 5: "D/F#", 6: "G", 7: "Bm", 8: "A", 9: "G", 10: "Asus", 11: "Em", 12: "D", 13: "G", 14: "D"}
hB = {k: Human(i + 60, jitter=j, lag=l, vel_sd=v) for i, (k, j, l, v) in enumerate([
    ("mal", .005, 0, .07), ("bass", .005, .008, .05), ("shk", .004, -.004, .08), ("pno", .008, .008, .06), ("harp", .007, .005, .07), ("clk", .004, .006, .06), ("pz", .006, .002, .06)])}


def pn(t, nn, v, p=0.0, maxlen=4.5, g=1.0):
    tr["piano"].add(piano.note(n2m(nn), hB["pno"].v(v), rng=rng, maxlen=maxlen), hB["pno"].t(t), g, p=p)


def sus(instr, nn, t0, t1, v, attack=0.4, rel=0.6, p=0.0, g=1.0):
    y = instr.note(n2m(nn), v, dur=t1 - t0, rel=rel, attack=attack, maxlen=t1 - t0 + rel + 0.1)
    tr["str"].add(y, t0 - attack * 0.3, g, p=p)


def chord_piano(bar, v=0.7, voicing=None, roll=0.012):
    root, tones = CH[BCH[bar]]
    r = n2m(root)
    notes = voicing or [r + 12, r + 19, tones[0] if n2m(tones[0]) > r + 20 else tones[1], tones[2], tones[3]]
    for j, m in enumerate(notes):
        m = n2m(m) if isinstance(m, str) else m
        tr["piano"].add(piano.note(m, hB["pno"].v(v - 0.03 * j), rng=rng, maxlen=5), TB(bar) + roll * j + 0.004, 1.0, p=-0.2 + 0.1 * j)


# bars 1-2: "Hand it off." One warm chord, air.
tr["sub"].add(S.sine_bass(n2m("D2"), 1.6, 0.9, harm=0.12), TB(1)); tr["bd"].add(P(V1 + "drums/bass/bdrum_mp*.wav")[0][: int(2.0 * S.SR)], TB(1), 0.8)
chord_piano(1, 0.72, ["D2", "A2", "D3", "F#3", "A3", "E4", "A4"], roll=0.018)
for j, nn in enumerate(("D3", "A3", "D4", "F#4", "A4", "E5")):
    tr["harp"].add(harp.note(n2m(nn), 0.55, maxlen=6), TB(1) + 0.03 + 0.03 * j, 1.2, p=-0.3 + 0.1 * j)
tr["cym"].add(cym_pp[0][: int(4 * S.SR)], TB(1), 0.5)
for j, (ins, nn) in enumerate(((cello, "D2"), (cello, "A2"), (viola, "F#3"), (violin, "D4"))):
    sus(ins, nn, TB(1), TB(3), 0.45, attack=0.8, rel=0.8, p=(-0.2, -0.3, 0.2, 0.3)[j], g=0.7)
# a light pulse that leans forward through bar 2
for i, st in enumerate((0, 4, 8, 12)):
    tr["pizz"].add(cpizz.note(n2m(("D3", "A3", "D3", "E3")[i]), 0.4 + 0.05 * i, rng=rng), hB["pz"].t(TB(2, st)), 1.0, p=-0.15)
pn(TB(2, 8), "F#4", 0.45, 0.1); pn(TB(2, 12), "A4", 0.5, 0.15)
# the marimba cell from part A, now resolved (B D F# -> D E F# A), drives bars 3-10 and 12-13
P1 = {0: (0, .78), 3: (3, .55), 6: (2, .62), 8: (4, .72), 10: (3, .45), 11: (1, .5), 14: (3, .6)}
P2 = {2: (5, .5), 5: (6, .46), 7: (4, .4), 9: (6, .52), 12: (7, .56), 15: (5, .42)}
BA = [(0, 0, .85, .5), (6, 0, .5, .2), (8, 0, .72, .4), (11, 12, .5, .2), (14, 7, .58, .2)]
BF = [(0, 0, .9, .4), (4, 0, .7, .3), (6, 7, .55, .2), (8, 0, .8, .4), (10, 12, .55, .2), (12, 0, .72, .3), (14, 7, .62, .2)]
MOT = {3: [(0, "B4", .6), (4, "D5", .6), (8, "A4", .55)], 4: [(0, "F#5", .62), (6, "D5", .5), (8, "B4", .55)],
       5: [(0, "A4", .6), (3, "D5", .55), (6, "F#5", .62), (8, "A5", .7), (14, "F#5", .5)], 6: [(0, "G5", .62), (6, "B4", .5), (8, "D5", .6), (12, "E5", .55)],
       7: [(0, "F#5", .66), (3, "E5", .55), (6, "D5", .58), (8, "B4", .6), (14, "D5", .5)], 8: [(0, "E5", .66), (6, "C#5", .55), (8, "A4", .6), (12, "B4", .55), (14, "C#5", .6)],
       9: [(0, "D5", .7), (3, "G5", .62), (6, "B5", .7), (8, "A5", .7), (12, "G5", .6)], 10: [(0, "A5", .72), (4, "B5", .7), (8, "E5", .66), (12, "D5", .6)]}
for b in list(range(3, 11)) + [12, 13]:
    root, tones = CH[BCH[b]]; r = n2m(root) + 12
    full = b >= 7
    lvl = {3: .8, 4: .85, 5: .9, 6: .95}.get(b, 1.0)
    for st, (ti, v) in P1.items():
        tr["mal"].add(mar.note(n2m(tones[ti]), hB["mal"].v(v * lvl), rng=rng, maxlen=1.5), hB["mal"].t(TB(b, st)), 0.8, p=-0.25)
    if b >= 5:
        for st, (ti, v) in P2.items():
            tr["mal"].add(mar.note(n2m(tones[ti]), hB["mal"].v(v * lvl * .9), rng=rng, maxlen=1.5), hB["mal"].t(TB(b, st)), 0.6, p=0.35)
    for st, iv, v, d in (BF if b >= 12 else BA):
        t = hB["bass"].t(TB(b, st))
        tr["bass"].add(bassp.note(r + iv, hB["bass"].v(v), rng=rng, maxlen=1.5), t); tr["sub"].add(S.sine_bass(r + iv if r + iv >= 35 else r + iv + 12, d * B_BEAT * 2, v, harm=0.15), t)
    for st in ((0, 8) if b < 7 else (0, 6, 8) if b < 12 else (0, 4, 8, 12)):
        tr["kick"].add(S.kick(125, 55, 0.3, click=0.28, tone=0.8 if st in (0, 8) else 0.6, seed=b * 16 + st), TB(b, st) + rng.normal(0, 0.002))
        tr["bd"].add(pick(bdm)[: int(0.45 * S.SR)], TB(b, st), 0.28)
    if b >= 5:
        for st in (4, 12):
            tr["click"].add(pick(sn_click), hB["clk"].t(TB(b, st)), hB["clk"].v(0.75), p=0.12)
    for st in range(16):
        if b < 5 and st % 2:
            continue
        acc = 1.0 if st % 4 == 0 else (0.8 if st % 4 == 2 else 0.38)
        tr["shk"].add(shk[(st * 3 + b) % len(shk)][: int(0.15 * S.SR)], hB["shk"].t(TB(b, st)), hB["shk"].v(acc * .8) * lvl, p=0.3)
    chord_piano(b, 0.55 if b < 12 else 0.8)
    if full or b >= 12:
        HP = [0, 2, 4, 5, 4, 2, 3, 5, 6, 5, 4, 2, 3, 4, 5, 7]
        for st in range(16):
            tr["harp"].add(harp.note(n2m(tones[HP[st]]), hB["harp"].v(0.4 + 0.12 * (st % 4 == 0)), rng=rng, maxlen=3), hB["harp"].t(TB(b, st)), 1.0, p=0.25 * np.sin(st * .8))
    for st, nn, v in MOT.get(b, []):
        pn(TB(b, st), nn, v + 0.05, 0.1)
# strings: one long climbing line through bars 5-10
for i, (b, nn) in enumerate(((5, "F#3"), (6, "G3"), (7, "B3"), (8, "C#4"), (9, "D4"), (10, "E4"))):
    sus(cello if i < 3 else viola, nn, TB(b), TB(b + 1) + 0.12, 0.5 + 0.06 * i, p=-0.2, g=0.8 + 0.05 * i)
    sus(viola if i < 3 else violin, {"F#3": "A3", "G3": "B3", "B3": "D4", "C#4": "E4", "D4": "B4", "E4": "A4"}[nn], TB(b), TB(b + 1) + 0.12, 0.45 + 0.06 * i, p=0.25, g=0.6 + 0.05 * i)
tr["cym"].add(cresc_s, TB(7) - len(cresc_s) / S.SR + 0.25, 0.5); tr["cym"].add(cym_pp[1][: int(3 * S.SR)], TB(7), 0.5)
# bar 11: the question. Everything lifts off the ground: held strings, a soft pulse, no drums.
for j, (ins, nn) in enumerate(((cello, "E3"), (viola, "B3"), (viola, "D4"), (violin, "G4"))):
    sus(ins, nn, TB(11), TB(11, 8), 0.45, attack=0.15, rel=0.3, p=(-0.3, -0.1, 0.15, 0.3)[j], g=0.75)
for j, (ins, nn) in enumerate(((cello, "A2"), (viola, "E4"), (viola, "A3"), (violin, "A4"))):
    sus(ins, nn, TB(11, 8), TB(12) - 0.03, 0.5, attack=0.2, rel=0.08, p=(-0.3, -0.1, 0.15, 0.3)[j], g=0.75)
for i, st in enumerate((0, 4, 8, 12)):
    tr["pizz"].add(cpizz.note(n2m(("E3", "B3", "A2", "E3")[i]), 0.45, rng=rng), hB["pz"].t(TB(11, st)), 1.0, p=-0.15)
pn(TB(11), "G4", 0.5, 0.1); pn(TB(11, 8), "E4", 0.45, 0.1)
# bar 12: the hit ("Ship it."), full band; bar 13; bar 14: last chord
def hit(t, size, low=("D1", "D2")):
    tr["bd"].add(bdf[0][: int(2.0 * S.SR)], t, size); tr["sub"].add(S.sine_bass(n2m("D2"), 1.0, size, harm=0.1), t)
    for nn in low:
        tr["piano"].add(piano.note(n2m(nn), 0.6 + 0.3 * size, maxlen=6), t, 1.0)
    tr["cym"].add(cym_mp[0][: int(4 * S.SR)], t, 0.5 + 0.5 * size, p=0.2)


hit(TB(12), 1.0)
tr["glock"].add(glock.note(n2m("A6"), 0.6, maxlen=4), TB(12), 1.0, p=-0.2); tr["cym"].add(tri[0][: int(3 * S.SR)], TB(12), 0.35, p=0.4)
FULL = [(12, 0, "F#5", .9), (12, 3, "E5", .7), (12, 6, "D5", .74), (12, 8, "A5", .88), (12, 12, "F#5", .7), (12, 14, "E5", .7),
        (13, 0, "D5", .85), (13, 3, "E5", .7), (13, 6, "G5", .8), (13, 8, "B5", .9), (13, 11, "A5", .74), (13, 14, "E5", .72)]
for b, st, nn, v in FULL:
    pn(TB(b, st), nn, v, 0.1); pn(TB(b, st), nn[:-1] + str(int(nn[-1]) - 1), v - .2, -0.1)
    tr["pizz"].add(vpizz.note(n2m(nn), hB["pz"].v(v * .8), rng=rng), hB["pz"].t(TB(b, st)), 0.8, p=0.3)
for (b, notes) in ((12, ("D3", "A3", "F#4", "D5")), (13, ("G2", "B3", "D4", "B4"))):
    for j, nn in enumerate(notes):
        sus(cello if j < 2 else (viola if j == 2 else violin), nn, TB(b), TB(b + 1) + 0.1, 0.75, attack=0.12, rel=0.4, p=(-0.3, -0.1, 0.15, 0.3)[j], g=0.85)
# bar 14: resolve and ring
tr["bd"].add(P(V1 + "drums/bass/bdrum_mp*.wav")[0][: int(2.5 * S.SR)], TB(14), 0.8); tr["sub"].add(S.sine_bass(n2m("D2"), 1.4, 0.8, harm=0.1), TB(14))
for j, nn in enumerate(("D2", "A2", "D3", "F#3", "A3", "E4", "F#4", "A4", "D5")):
    pn(TB(14) + 0.012 * j, nn, .7 - 0.02 * j, p=-0.25 + 0.06 * j, maxlen=7)
for j, nn in enumerate(("D3", "A3", "D4", "F#4", "A4", "D5", "E5", "A5")):
    tr["harp"].add(harp.note(n2m(nn), 0.6, maxlen=7), TB(14) + 0.03 + 0.022 * j, 1.3, p=-0.3 + 0.08 * j)
for j, nn in enumerate(("D2", "A2", "F#3", "D4", "A4")):
    sus(cello if j < 3 else (viola if j == 3 else violin), nn, TB(14), TB(14, 12), 0.6, attack=0.08, rel=2.4, p=(-0.2, -0.3, -0.05, 0.2, 0.3)[j], g=0.8)
tr["glock"].add(glock.note(n2m("F#6"), 0.45, maxlen=5), TB(14) + 0.02, 1.0); tr["cym"].add(cym_pp[1][: int(5 * S.SR)], TB(14), 0.7)

# ---- cuts ----
for nm, t in tr.items():
    s = int(T_STOP * S.SR); e = int((T_B - 0.01) * S.SR); f = int(0.004 * S.SR)
    t.buf[s - f:s] *= np.linspace(1, 0, f)[:, None]; t.buf[s:e] = 0
for nm in ("kick", "bass", "shk", "click", "mal", "harp", "piano", "sub", "bd"):
    for (a, b_) in ((TB(11), TB(12) - 0.02), ):
        if nm in ("piano",):
            continue
        t = tr[nm]; s = int(a * S.SR); e = int(b_ * S.SR); f = int(0.03 * S.SR)
        t.buf[s - f:s] *= np.linspace(1, 0, f)[:, None]; t.buf[s:e] = 0
for nm in ("kick", "bass", "shk", "click", "mal"):
    t = tr[nm]; s = int(TB(14) * S.SR); f = int(0.02 * S.SR)
    t.buf[s - f:s] *= np.linspace(1, 0, f)[:, None]; t.buf[s:] = 0


def post(stems):
    n = len(stems["music"]); t = np.arange(n) / S.SR
    # part A grows about 9 dB from first tick to the stop; part B has its own gentler arc
    pts = [(0, 2.0), (TA(3), -3.0), (TA(5), -3.5), (TA(9), -2.0), (T_STOP - 0.01, 1.0), (T_STOP, -60), (T_B - 0.02, -60), (T_B, -3.5), (TB(3) - 0.01, -3.5), (TB(3), 0.5), (TB(7), 1.0), (TB(11) - 0.01, 1.5),
           (TB(11), 2.0), (TB(12) - 0.01, 2.0), (TB(12), 1.5), (TB(14), 0.5), (DUR, 0)]
    g = S.db(np.interp(t, [p[0] for p in pts], [p[1] for p in pts])).astype(np.float32)
    s0, s1 = int(T_STOP * S.SR), int((T_B - 0.02) * S.SR)
    for s in stems:
        stems[s] *= g[:, None]
        stems[s][s0:s1] = 0          # reverb tails too: true silence
    stems["music"] = S.eq(S.width(stems["music"], 0.6), ("hs", 9000, 0.7, 2.0)); stems["perc"] = S.width(stems["perc"], 0.75); stems["low"] = S.width(stems["low"], 0.0)
    f0 = int((DUR - 1.5) * S.SR); fade = np.ones(n, np.float32); fade[f0:] = np.linspace(1, 0, n - f0) ** 2
    for s in stems:
        stems[s] *= fade[:, None]
    return stems


if __name__ == "__main__":
    stems = M.render(bus_thr=-15, bus_ratio=1.8, post=post)
    S.save_stems(stems, "film1", target_lufs=-16.0, silences=[(T_STOP + 0.005, T_B - 0.02)], crest_db=12)
    cfg = dict(silences=[[T_STOP + 0.005, T_STOP + 1.0]])
    json.dump(cfg, open("film1/mixcfg.json", "w"))
    print("T_STOP", T_STOP, "T_B", T_B, "B bars:", [round(TB(b), 3) for b in range(1, NB + 1)], "DUR", round(DUR, 2))
