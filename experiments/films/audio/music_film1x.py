"""Film 1x = film 1 with two more bars (46.6-50.87) after the hit; old bar 13 is now at 50.87, the last chord at 53.0; 57.33 s. Same as music_film1.py up to 46.3.
Film 1 "The clipboard", second version (part A as in music_film1_v1.py, part B new: it lifts and is triumphant on the hit).
Part A: 150 BPM, nervous percussion that stacks for 12 bars and stops dead at 19.2 s.
1 s (and more) of true silence. Part B from 21.0 s: 112.5 BPM, D major, warm, open, forward; hit on bar 12. Original piece."""
import json
import numpy as np
import synth as S, kit as K, groove as G
from synth import n2m, Human, db

T_STOP = 19.2          # 12 bars at 150 BPM
T_B = 21.0             # part B bar 1
A_BEAT = 0.4; A_BAR = 1.6; A16 = 0.1
B_BEAT = 60 / 112.5; B_BAR = 4 * B_BEAT; B16 = B_BEAT / 4
NB = 16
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
tr["timp"] = M.track("timp", "low", room=0.12, hall=0.1, gain=db(5.0), fx=lambda y: S.eq(y, ("hp", 40)))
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
tr["str"] = M.track("str", "music", room=0.05, hall=0.35, gain=db(-17.0), fx=lambda y: S.eq(y, ("hp", 100), ("pk", 2800, 1.0, -2), ("lp", 9000)))
tr["glock"] = M.track("glock", "music", room=0.1, hall=0.4, gain=db(-18.0), fx=lambda y: S.eq(y, ("hp", 800)))
tr["cym"] = M.track("cym", "perc", room=0.05, hall=0.25, gain=db(-13.0), fx=lambda y: S.eq(y, ("hp", 400)))
tr["bd"] = M.track("bd", "low", room=0.08, hall=0.12, gain=db(-10.0), fx=lambda y: S.eq(y, ("hp", 28), ("lp", 3000)))

# second version: the band of part B
kb_ = lambda: tr["dkick"].buf[: int(DUR * S.SR)]
tr["dkick"] = M.track("dkick", "low", room=0.04, gain=db(3.0), fx=lambda y: S.eq(y, ("hp", 30), ("pk", 60, 1.0, 3), ("pk", 320, 1.2, -4), ("pk", 3500, 1.0, 4)))
tr["ebass"] = M.track("ebass", "low", room=0.0, gain=db(-3.5), fx=lambda y: K.duck_by(S.sat(S.eq(y, ("hp", 36), ("pk", 110, 1.0, 2), ("pk", 800, 1.0, 3), ("lp", 5000)) * 1.6, 1.2) / 1.6, kb_(), 4.0))
tr["dsnare"] = M.track("dsnare", "perc", room=0.2, hall=0.08, gain=db(0.0), fx=lambda y: S.eq(G.par_comp(y), ("hp", 110), ("pk", 200, 1.0, 2), ("hs", 6000, 0.7, 3)))
tr["dclap"] = M.track("dclap", "perc", room=0.25, hall=0.08, gain=db(-7.0))
tr["dhat"] = M.track("dhat", "perc", room=0.08, gain=db(-5.0), fx=lambda y: S.eq(y, ("hp", 600)))
tr["dtom"] = M.track("dtom", "perc", room=0.2, hall=0.1, gain=db(-4.0))
tr["brass"] = M.track("brass", "music", room=0.12, hall=0.3, gain=db(-7.5), fx=lambda y: S.eq(y, ("hp", 120), ("pk", 2500, 0.8, 2)))
tr["fxn"] = M.track("fxn", "perc", room=0.0, hall=0.25, gain=db(-19.0))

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

# =================== PART B (second version): it lifts, and it wins on "Shipped" ===================
# D major, 112.5 BPM. Kit, electric bass, pumping piano, the marimba cell from part A now resolved, strings, horns;
# trumpets and timpani arrive on the hit at bar 12.
CH = {"D": ("D2", ["D4", "F#4", "A4", "D5"]), "G": ("G1", ["D4", "G4", "B4", "D5"]), "Bm": ("B1", ["D4", "F#4", "B4", "D5"]), "A": ("A1", ["C#4", "E4", "A4", "C#5"]),
      "D/F#": ("F#1", ["D4", "F#4", "A4", "D5"]), "Em": ("E2", ["E4", "G4", "B4", "E5"]), "Asus": ("A1", ["D4", "E4", "A4", "D5"])}
BCH = {1: "D", 2: "D", 3: "G", 4: "Bm", 5: "D/F#", 6: "G", 7: "Bm", 8: "A", 9: "G", 10: "Asus", 11: "Em", 12: "D", 13: "Bm", 14: "Em", 15: "G", 16: "D"}
ebass, rhodes, agtr = K.inst("ebass"), K.inst("rhodes"), K.inst("agtr")
tpt, tpts, tbn, tbns, horn, horns_ = K.inst("tpt_stac"), K.inst("tpt_sus"), K.inst("tbn_stac"), K.inst("tbn_sus"), K.inst("horn_sus"), K.inst("horn_stac")
dk, dsn, dstick, dhh, dhho, dcrash, dsplash, dtom, dtoml, dtamb = (K.drum(x) for x in ("br_kick", "br_snare", "br_stick", "sw_hh", "sw_hh_open", "br_crash", "sw_splash", "br_tom15", "br_tom18", "tamb"))
timpD = [S.repitch(y, 0.7) for y in P("Percussion/Timpani/Timpani3_Hit_v[34]_rr*_Sum.wav")]; timpA = [S.repitch(y, 2.8) for y in P("Percussion/Timpani/Timpani5_Hit_v[34]_rr*_Sum.wav")]
revc, revlen = G.reverse(dcrash.hit(0.9, rng), 1.8)
hk = Human(71, jitter=0.0015); hs = Human(72, jitter=0.002, lag=0.003); hh_h = Human(73, jitter=0.003, vel_sd=0.07); hb = Human(74, jitter=0.003, lag=0.003)
hpn = Human(75, jitter=0.005, lag=0.004, vel_sd=0.06); hm = Human(76, jitter=0.004, vel_sd=0.07); hbr = Human(77, jitter=0.005, lag=0.008, vel_sd=0.04)


def sus(instr, nn, t0, t1, v, attack=0.4, rel=0.6, p=0.0, g=1.0, track="str"):
    y = instr.note(n2m(nn), v, dur=t1 - t0, rel=rel, attack=attack, maxlen=t1 - t0 + rel + 0.1)
    tr[track].add(y, t0 - attack * 0.3, g, p=p)


def bdrums(bar, k="X.....x.X.......", hat="x.o.x.o.x.o.x.o.", back="stick", vs=1.0, tamb=False, openhat=False):
    t0 = TB(bar)
    G.steps(tr["dkick"], lambda v: dk.hit(v, rng), t0, B16, k, hk, vscale=vs)
    G.steps(tr["dhat"], lambda v: dhh.hit(v, rng), t0, B16, hat, hh_h, p=0.25, vscale=vs)
    for st in (4, 12):
        t = hs.t(t0 + st * B16)
        if back in ("stick", "both"):
            tr["dsnare"].add(dstick.hit(hs.v(0.7 * vs), rng), t, 0.7)
        if back in ("snare", "both", "big"):
            tr["dsnare"].add(dsn.hit(hs.v(0.88 * vs), rng), t)
        if back in ("both", "big"):
            tr["dclap"].add(K.clap(rng, 0.85 * vs, n=5), t - 0.005)
    if tamb:
        G.steps(tr["dhat"], lambda v: dtamb.hit(v, rng), t0, B16, "oxXxoxXxoxXxoxXx", hh_h, gain=0.6, p=-0.3)
    if openhat:
        tr["dhat"].add(dhho.hit(0.6, rng, dur=0.25), t0 + 14 * B16, 0.8, p=0.25)


def bbass(bar, vs=1.0, pat=None):
    root = n2m(CH[BCH[bar]][0]); nxt = n2m(CH[BCH[min(bar + 1, 16)]][0])
    seq = pat or [(i, 12 if i == 10 else 0, 0.92 if i % 4 == 0 else 0.72) for i in range(0, 14, 2)] + [(14, 7 if nxt == root else (nxt - root) - (2 if nxt > root else -2), 0.8)]
    for st, iv, v in seq:
        tr["ebass"].add(ebass.note(root + iv, hb.v(v * vs), dur=B16 * 1.7, rng=rng, rel=0.05), hb.t(TB(bar, st)))


def bpiano(bar, vs=1.0, eighths=True, hi=False):
    """pumping chords: left hand on the beats, right hand on every eighth, accent on 1 and the 'and' of 2."""
    root, tones = CH[BCH[bar]]; r = n2m(root)
    for st in (range(0, 16, 2) if eighths else (0, 8)):
        acc = 1.0 if st in (0, 6, 12) else 0.78
        t = hpn.t(TB(bar, st))
        for j, nn in enumerate(tones[1:] if not hi else tones[1:] + [tones[1][:-1] + str(int(tones[1][-1]) + 1)]):
            tr["piano"].add(piano.note(n2m(nn), hpn.v(0.62 * vs * acc), dur=B16 * 1.8, rng=rng, rel=0.12), t + 0.003 * j, 0.8, p=0.05 + 0.08 * j)
        if st % 8 == 0:
            tr["piano"].add(piano.note(r + 24, hpn.v(0.7 * vs), dur=B16 * 6, rng=rng, rel=0.2), t, 0.9, p=-0.2)


P1 = {0: (0, .78), 3: (1, .55), 6: (2, .62), 8: (3, .72), 10: (2, .45), 11: (1, .5), 14: (2, .6)}


def cell(bar, vs=1.0):
    tones = CH[BCH[bar]][1]
    for st, (ti, v) in P1.items():
        tr["mal"].add(mar.note(n2m(tones[ti]) + 12, hm.v(v * vs), rng=rng, maxlen=1.5), hm.t(TB(bar, st)), 0.8, p=-0.3)


def spic_ost(bar, vs=1.0):
    """strings driving in eighths (cellos) under everything."""
    root, tones = CH[BCH[bar]]
    for st in range(0, 16, 2):
        tr["spic"].add(spic.note(n2m(tones[0]) - 12 if st % 4 == 0 else n2m(tones[2]) - 12, hm.v((0.7 if st % 4 == 0 else 0.55) * vs), rng=rng), hm.t(TB(bar, st)), 0.9, p=0.3)


def crash_at(t, v=0.9, g=1.0, which=None):
    tr["cym"].add((which or dcrash).hit(v, rng), t, g, p=-0.2)


def timp(t, which="D", v=1.0):
    tr["timp"].add((timpD if which == "D" else timpA)[int(rng.integers(0, 2))][: int(2.5 * S.SR)], t, v)


# bar 1 (21.0) "Hand it off.": one warm wide chord, air
tr["sub"].add(S.sine_bass(n2m("D2"), 1.6, 0.9, harm=0.12), TB(1)); tr["bd"].add(P(V1 + "drums/bass/bdrum_mp*.wav")[0][: int(2.0 * S.SR)], TB(1), 0.8)
for j, nn in enumerate(("D2", "A2", "D3", "F#3", "A3", "E4", "A4")):
    tr["piano"].add(piano.note(n2m(nn), 0.72 - 0.03 * j, rng=rng, maxlen=5), TB(1) + 0.018 * j + 0.004, 1.0, p=-0.2 + 0.07 * j)
for j, nn in enumerate(("D3", "A3", "D4", "F#4", "A4", "E5")):
    tr["harp"].add(harp.note(n2m(nn), 0.55, maxlen=6), TB(1) + 0.03 + 0.03 * j, 1.2, p=-0.3 + 0.1 * j)
tr["cym"].add(cym_pp[0][: int(4 * S.SR)], TB(1), 0.5)
for j, (ins, nn) in enumerate(((cello, "D2"), (cello, "A2"), (viola, "F#3"), (violin, "D4"))):
    sus(ins, nn, TB(1), TB(3), 0.45, attack=0.8, rel=0.8, p=(-0.2, -0.3, 0.2, 0.3)[j], g=0.7)
tr["ebass"].add(ebass.note(n2m("D1"), 0.7, dur=B_BAR * 0.9, rng=rng, rel=0.3), TB(1))

# bar 2 (23.13): it starts to lean forward: piano eighths growing, kick on the beats, a fill
for i in range(8):
    v = 0.35 + 0.05 * i
    for nn in ("D4", "A4") if i % 2 == 0 else ("F#4", "A4"):
        tr["piano"].add(piano.note(n2m(nn), hpn.v(v), dur=B16 * 1.8, rng=rng, rel=0.12), hpn.t(TB(2, 2 * i)), 0.8, p=0.1)
G.steps(tr["dkick"], lambda v: dk.hit(v, rng), TB(2), B16, "o...o...x...x.x.", hk)
G.steps(tr["dhat"], lambda v: dhh.hit(v, rng), TB(2), B16, "..o...o...o.x.x.", hh_h, p=0.25)
for st, d, v in ((12, dsn, 0.6), (13, dsn, 0.7), (14, dtom, 0.85), (15, dtoml, 0.95)):
    (tr["dsnare"] if d is dsn else tr["dtom"]).add(d.hit(v, rng), hs.t(TB(2, st)), p=0 if d is dsn else 0.2)
tr["ebass"].add(ebass.note(n2m("D1"), 0.7, dur=B16 * 7, rng=rng), TB(2)); tr["ebass"].add(ebass.note(n2m("E1"), 0.75, dur=B16 * 3.5, rng=rng), TB(2, 8)); tr["ebass"].add(ebass.note(n2m("F#1"), 0.8, dur=B16 * 3.5, rng=rng), TB(2, 12))
tr["cym"].add(revc, TB(3) - revlen, 0.8)

# bars 3-6: the groove. Each two bars a step up
crash_at(TB(3), 0.85)
for b in range(3, 7):
    vs = 0.85 + 0.04 * (b - 3)
    bdrums(b, "X.....x.X......." if b % 2 else "X.....x.X..x....", back="stick" if b < 5 else "snare", vs=vs, openhat=(b % 2 == 0))
    bbass(b, vs); bpiano(b, vs); cell(b, vs)
    if b >= 5:
        spic_ost(b, vs)
crash_at(TB(5), 0.8, 0.8)
for i, (b, lo, hi_) in enumerate(((5, "F#3", "A4"), (6, "G3", "B4"))):
    sus(cello, lo, TB(b), TB(b + 1) + 0.1, 0.5, p=-0.2, g=0.8); sus(violin, hi_, TB(b), TB(b + 1) + 0.1, 0.5, p=0.25, g=0.7)
for st, d, v in ((13, dsn, 0.7), (14, dtom, 0.85), (15, dtoml, 0.95)):
    (tr["dsnare"] if d is dsn else tr["dtom"]).add(d.hit(v, rng), hs.t(TB(6, st)), p=0 if d is dsn else 0.2)
tr["cym"].add(revc, TB(7) - revlen, 0.8)

# bars 7-10: fuller: four on the floor, claps, tambourine, horns answer, strings climb
crash_at(TB(7), 0.95)
HORN = {7: [(0, "F#4", 6), (8, "B4", 6)], 8: [(0, "A4", 6), (8, "C#5", 6)], 9: [(0, "B4", 6), (8, "D5", 6)], 10: [(0, "E5", 6), (8, "D5", 3), (12, "E5", 3.5)]}
for b in range(7, 11):
    vs = 0.95 + 0.03 * (b - 7)
    bdrums(b, "X...X...X...X..." if b != 10 else "X...X...X...X.X.", hat="xgoxxgoxxgoxxgox", back="both", vs=vs, tamb=True, openhat=True)
    bbass(b, vs); bpiano(b, vs, hi=True); cell(b, vs); spic_ost(b, vs)
    for st, nn, ln in HORN[b]:
        sus(horn, nn, TB(b, st), TB(b, st + ln), 0.7, attack=0.06, rel=0.2, p=0.15, g=0.9, track="brass")
        sus(horn, nn[:-1] + str(int(nn[-1]) - 1), TB(b, st), TB(b, st + ln), 0.65, attack=0.06, rel=0.2, p=-0.15, g=0.7, track="brass")
for i, (b, lo, hi_) in enumerate(((7, "B3", "F#5"), (8, "C#4", "A5"), (9, "D4", "B5"), (10, "E4", "A5"))):
    sus(cello, lo, TB(b), TB(b + 1) + 0.1, 0.55 + 0.05 * i, p=-0.2, g=0.85); sus(violin, hi_, TB(b), TB(b + 1) + 0.1, 0.55 + 0.05 * i, p=0.25, g=0.75 + 0.05 * i)
crash_at(TB(9), 0.9)
for k in range(4):
    tr["dsnare"].add(dsn.hit(0.7 + 0.07 * k, rng), TB(10, 12 + k), 0.9)

# bar 11 (42.33): the question hangs. Drums out: held strings, a soft pulse; from the middle a timpani roll and a swell grow into the answer
for j, (ins, nn) in enumerate(((cello, "E3"), (viola, "B3"), (viola, "D4"), (violin, "G4"))):
    sus(ins, nn, TB(11), TB(11, 8), 0.45, attack=0.15, rel=0.3, p=(-0.3, -0.1, 0.15, 0.3)[j], g=0.75)
for j, (ins, nn) in enumerate(((cello, "A2"), (viola, "E4"), (viola, "A3"), (violin, "C#5"))):
    sus(ins, nn, TB(11, 8), TB(12) - 0.03, 0.55, attack=0.2, rel=0.08, p=(-0.3, -0.1, 0.15, 0.3)[j], g=0.85)
for i, st in enumerate((0, 4, 8, 12)):
    tr["pizz"].add(cpizz.note(n2m(("E3", "B3", "A2", "E3")[i]), 0.45, rng=rng), TB(11, st), 1.0, p=-0.15)
tr["piano"].add(piano.note(n2m("G4"), 0.5, rng=rng, maxlen=3), TB(11), p=0.1); tr["piano"].add(piano.note(n2m("E4"), 0.45, rng=rng, maxlen=3), TB(11, 8), p=0.1)
roll = P("Percussion/Timpani/Rolls/Timpani5_Roll_v[45]_rr1_Sum.wav")[0]
rl = B_BAR * 0.5; seg = S.repitch(roll, 2.8)[: int(rl * S.SR)].copy(); seg = G.auto(seg, [(0, -22), (rl * 0.6, -9), (rl, 0)]); seg[-200:] *= np.linspace(1, 0, 200)[:, None]
tr["timp"].add(seg, TB(12) - rl, 0.9)
for k in range(8):
    tr["dsnare"].add(dsn.hit(0.45 + 0.07 * k, rng), TB(11, 12) + k * B16 / 2, 0.5 + 0.06 * k)
tr["cym"].add(revc, TB(12) - revlen, 1.1)
tr["fxn"].add(G.noise_riser(B_BAR * 0.5, 500, 10000, seed=7), TB(11, 8), 0.9)

# bars 12-13 (44.47): THE HIT, "Shipped". Fanfare: trumpets in thirds over the whole band, timpani, cymbals
FAN = {12: [(0, "A4", 2.6), (3, "A4", 0.9), (4, "D5", 1.8), (6, "F#5", 1.8), (8, "A5", 3.6), (12, "G5", 1.8), (14, "F#5", 1.8)],
       15: [(0, "G5", 2.6), (3, "F#5", 0.9), (4, "G5", 1.8), (6, "B5", 1.8), (8, "A5", 3.6), (12, "B5", 1.8), (14, "C#6", 1.8)]}
THIRD = {"A4": "F#4", "D5": "A4", "F#5": "D5", "A5": "F#5", "G5": "D5", "B5": "G5", "C#6": "A5"}
for b in (12, 15):
    crash_at(TB(b), 1.0, 1.15); timp(TB(b), "D" if b == 12 else "A", 1.0)
    if b == 12:
        crash_at(TB(b) + 0.01, 0.95, 0.9, dsplash); tr["sub"].add(G.sub_drop(90, 37, 1.6), TB(b), 1.0); tr["dclap"].add(K.clap(rng, 1.0, n=6), TB(b))
    bdrums(b, "X...X...X...X...", hat="xgoxxgoxxgoxxgox", back="big", vs=1.0, tamb=True, openhat=True)
    if b == 15:
        BCH[15] = "G"
    bbass(b, 1.0); cell(b, 1.0); spic_ost(b, 1.0)
    bpiano(b, 1.0, hi=True)
    for st, nn, ln in FAN[b]:
        t = hbr.t(TB(b, st)); long_ = ln > 2
        for note, pan_, gg in ((nn, -0.25, 1.0), (THIRD[nn], 0.15, 0.85)):
            ins = tpts if long_ else tpt
            tr["brass"].add(ins.note(n2m(note), 0.9, dur=ln * B16 * 0.92, rng=rng, rel=0.12 if long_ else 0.07, attack=0.012 if long_ else 0), t, gg, p=pan_)
        tr["brass"].add((tbns if long_ else tbn).note(n2m(nn) - 12, 0.85, dur=ln * B16 * 0.92, rng=rng, rel=0.1, attack=0.012 if long_ else 0), t, 0.8, p=0.3)
        tr["glock"].add(glock.note(n2m(nn) + 12, 0.55, rng=rng), t, 0.9, p=-0.2)
# harmony under the fanfare: bar 13 moves G -> A on beat 3 for the cadence
for (b, st0, st1, notes) in ((12, 0, 16, ("D3", "A3", "F#4", "D5", "A5")), (15, 0, 8, ("G2", "B3", "D4", "B4", "G5")), (15, 8, 16, ("A2", "C#4", "E4", "A4", "E5"))):
    for j, nn in enumerate(notes):
        sus(cello if j < 2 else (viola if j == 2 else violin), nn, TB(b, st0), TB(b, st1) + 0.08, 0.8, attack=0.08, rel=0.25, p=(-0.3, -0.1, 0.15, 0.3, 0.2)[j], g=0.85)
for st, d, v in ((10, dtom, 0.85), (11, dtom, 0.9), (12, dsn, 0.9), (13, dsn, 0.95), (14, dtoml, 0.95), (15, dtoml, 1.0)):
    (tr["dsnare"] if d is dsn else tr["dtom"]).add(d.hit(v, rng), hs.t(TB(15, st)), p=0 if d is dsn else (-0.2 if d is dtom else 0.25))
timp(TB(15, 8), "A", 0.9); timp(TB(15, 12), "A", 0.8); timp(TB(15, 14), "A", 0.9)
tr["cym"].add(revc, TB(16) - revlen, 1.0)

# bar 14 (48.73): home. One great D major chord, rings to the end
t = TB(16)
tr["dkick"].add(dk.hit(1.0, rng), t); tr["dsnare"].add(dsn.hit(1.0, rng), t); crash_at(t, 1.0, 1.2); crash_at(t + 0.012, 0.95, 0.9, dsplash); tr["dtom"].add(dtoml.hit(1.0, rng), t, p=0.2)
timp(t, "D", 1.0); tr["sub"].add(G.sub_drop(80, 37, 2.2), t, 1.0); tr["dclap"].add(K.clap(rng, 0.9, n=6), t)
tr["ebass"].add(ebass.note(n2m("D1"), 0.95, dur=3.2, rng=rng, rel=0.6), t)
for j, nn in enumerate(("D2", "A2", "D3", "F#3", "A3", "D4", "F#4", "A4", "D5", "D6")):
    tr["piano"].add(piano.note(n2m(nn), 0.9 - 0.02 * j, rng=rng, maxlen=7), t + 0.006 * j, 1.0, p=-0.25 + 0.05 * j)
for j, nn in enumerate(("D3", "A3", "D4", "F#4", "A4", "D5", "F#5", "A5")):
    tr["harp"].add(harp.note(n2m(nn), 0.65, maxlen=7), t + 0.03 + 0.02 * j, 1.3, p=-0.3 + 0.08 * j)
for j, nn in enumerate(("D2", "A2", "F#3", "D4", "A4", "D5", "F#5")):
    sus(cello if j < 3 else (viola if j == 3 else violin), nn, t, t + 1.8, 0.75, attack=0.05, rel=2.2, p=(-0.2, -0.3, -0.05, 0.2, 0.3, 0.25, 0.3)[j], g=0.8)
for nn, ins, p_ in (("A5", tpts, -0.25), ("F#5", tpts, 0.1), ("D5", tpts, -0.1), ("D4", tbns, 0.3), ("A3", tbns, 0.2), ("D3", horn, 0.0), ("A3", horn, -0.15)):
    tr["brass"].add(ins.note(n2m(nn), 0.85, dur=2.0, attack=0.012, rel=1.2, rng=rng), t, 0.9, p=p_)
for k, nn in enumerate(("D7", "A6", "F#6")):
    tr["glock"].add(glock.note(n2m(nn), 0.55, maxlen=5), t + 0.02 + 0.27 * k, 1.0)
G.steps(tr["dhat"], lambda v: dtamb.hit(v, rng), t, B16, "XxXxXxXxoxoxo.o.", hh_h, gain=0.6, p=-0.3)

# ---- film1x: two more bars (46.6-50.87) between the hit and the end card: the crowd of new agents, under the new line ----
# Bm, then Em: the band keeps running (four on the floor, claps, tambourine), horns hold, bells count the new arrivals in. Room for the voice.
for b, (lo, hi_, h1, h2) in ((13, ("B3", "F#5", "F#4", "B4")), (14, ("E4", "G5", "G4", "B4"))):
    crash_at(TB(b), 0.9, 0.9)
    bdrums(b, "X...X...X...X..." if b == 13 else "X...X...X...X.X.", hat="xgoxxgoxxgoxxgox", back="both", vs=1.0, tamb=True, openhat=True)
    bbass(b, 1.0); bpiano(b, 0.95, hi=True); cell(b, 1.0); spic_ost(b, 1.0)
    sus(cello, lo, TB(b), TB(b + 1) + 0.1, 0.7, attack=0.1, rel=0.3, p=-0.2, g=0.85); sus(violin, hi_, TB(b), TB(b + 1) + 0.1, 0.7, attack=0.1, rel=0.3, p=0.25, g=0.9)
    for st, nn in ((0, h1), (8, h2)):
        sus(horn, nn, TB(b, st), TB(b, st + 7), 0.75, attack=0.06, rel=0.2, p=0.15, g=0.9, track="brass"); sus(horn, nn[:-1] + str(int(nn[-1]) - 1), TB(b, st), TB(b, st + 7), 0.7, attack=0.06, rel=0.2, p=-0.15, g=0.7, track="brass")
    tones = CH[BCH[b]][1]
    for k_, st in enumerate((0, 3, 6, 8, 11, 14)):
        tr["glock"].add(glock.note(n2m(tones[(k_ * 2 + (b - 13)) % 4]) + 24, 0.55, rng=rng), TB(b, st), 1.0, p=-0.3 + 0.12 * k_)
for st, d_, v in ((12, dsn, 0.8), (13, dsn, 0.85), (14, dtom, 0.9), (15, dtoml, 0.95)):
    (tr["dsnare"] if d_ is dsn else tr["dtom"]).add(d_.hit(v, rng), hs.t(TB(14, st)), p=0 if d_ is dsn else 0.2)
tr["cym"].add(revc, TB(15) - revlen, 0.9)

# ---- cuts ----
for nm, t_ in tr.items():
    s = int(T_STOP * S.SR); e = int((T_B - 0.01) * S.SR); f = int(0.004 * S.SR)
    t_.buf[s - f:s] *= np.linspace(1, 0, f)[:, None]; t_.buf[s:e] = 0


def post(stems):
    n = len(stems["music"]); t = np.arange(n) / S.SR
    # part A grows from first tick to the stop; part B climbs in steps and is loudest from the hit on
    pts = [(0, 6.5), (TA(3), 1.5), (TA(5), 1.0), (TA(9), 2.0), (T_STOP - 0.01, 4.0), (T_STOP, -60), (T_B - 0.02, -60), (T_B, -3.0), (TB(3) - 0.01, -2.5), (TB(3), -1.5), (TB(7) - 0.01, -1.0), (TB(7), 0.0),
           (TB(11) - 0.01, 0.6), (TB(11), -1.0), (TB(12) - 0.01, 0.5), (TB(12), 2.2), (TB(13) - 0.01, 2.2), (TB(13), 1.6), (TB(15) - 0.01, 1.8), (TB(15), 2.2), (TB(16), 2.2), (DUR, 2.2)]
    g = S.db(np.interp(t, [p[0] for p in pts], [p[1] for p in pts])).astype(np.float32)
    s0, s1 = int(T_STOP * S.SR), int((T_B - 0.02) * S.SR)
    for s in stems:
        stems[s] *= g[:, None]
        stems[s][s0:s1] = 0          # reverb tails too: true silence
    stems["music"] = S.width(stems["music"], 0.65); stems["perc"] = S.width(stems["perc"], 0.85); stems["low"] = S.width(stems["low"], 0.0)
    f0 = int((DUR - 1.5) * S.SR); fade = np.ones(n, np.float32); fade[f0:] = np.linspace(1, 0, n - f0) ** 2
    for s in stems:
        stems[s] *= fade[:, None]
    return stems


if __name__ == "__main__":
    stems = M.render(bus_thr=-14, bus_ratio=1.9, post=post)
    S.save_stems(stems, "film1x", target_lufs=-15.5, silences=[(T_STOP + 0.005, T_B - 0.02)], crest_db=10.5, air_db=2.0)
    cfg = dict(silences=[[T_STOP + 0.005, T_STOP + 1.0]])
    json.dump(cfg, open("film1x/mixcfg.json", "w"))
    print("T_STOP", T_STOP, "T_B", T_B, "B bars:", [round(TB(b), 3) for b in range(1, NB + 1)], "DUR", round(DUR, 2))
