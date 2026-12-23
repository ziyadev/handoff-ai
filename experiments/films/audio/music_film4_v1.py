"""Film 4 "The team": 120 BPM, 16 bars = 32 s. Percussion led, funky, minimal, a hard cut on every bar. Original piece."""
import json
import numpy as np
import synth as S
from synth import n2m, Human, db

BPM = 120; BEAT = 0.5; BAR = 2.0; S16 = 0.125
DUR = 32.0
SWING = 0.014      # seconds the off-sixteenths are late
rng = np.random.default_rng(44)


def T(bar, step=0.0):
    sw = SWING if (int(round(step * 2)) % 4 == 2 and float(step).is_integer() and int(step) % 2 == 1) else 0.0
    return (bar - 1) * BAR + step * S16 + sw


M = S.Mix(DUR, room=dict(rt=0.45, pre=0.004, bright=8000, seed=3, size=0.5), hall=dict(rt=1.6, pre=0.02, bright=5500, seed=5, size=1.2))
dr = lambda y: S.sat(S.comp(y, thr=-20, ratio=3, att=0.012, rel=0.09, makeup=3, mix=0.6), 1.1)
tr = {}
tr["kick"] = M.track("kick", "low", room=0.04, gain=db(-12.0), fx=lambda y: S.sat(y * 1.6, 1.4) / 1.3)
tr["bass"] = M.track("bass", "low", room=0.05, gain=db(-7.0), fx=lambda y: S.sat(S.eq(y, ("hp", 40), ("pk", 800, 1.0, 4), ("pk", 2000, 1.0, 3), ("lp", 6000)) * 1.5, 1.3) / 1.5)
tr["sub"] = M.track("sub", "low", room=0, gain=db(-21.0))
tr["snare"] = M.track("snare", "perc", room=0.16, gain=db(-4.0), fx=lambda y: dr(S.eq(y, ("hp", 130), ("pk", 220, 1.0, 2), ("hs", 6000, 0.7, 2))))
tr["hat"] = M.track("hat", "perc", room=0.08, gain=db(-5.5), fx=lambda y: S.eq(y, ("hp", 3000)))
tr["conga"] = M.track("conga", "perc", room=0.15, gain=db(-4.5), fx=lambda y: dr(S.eq(y, ("hp", 110), ("pk", 3500, 1.0, 2))))
tr["wood"] = M.track("wood", "perc", room=0.2, gain=db(-5.0), fx=lambda y: S.eq(y, ("hp", 200)))
tr["metal"] = M.track("metal", "perc", room=0.18, hall=0.05, gain=db(-8.0), fx=lambda y: S.eq(y, ("hp", 300)))
tr["mal"] = M.track("mal", "music", room=0.16, gain=db(-2.5), fx=lambda y: S.eq(y, ("hp", 130), ("hs", 4000, 0.7, 3)))
tr["piano"] = M.track("piano", "music", room=0.12, hall=0.08, gain=db(-3.0), fx=lambda y: S.sat(S.eq(y, ("hp", 60), ("pk", 300, 1.0, -3), ("pk", 2500, 0.8, 3), ("hs", 7000, 0.7, 3)), 1.0))
tr["pizz"] = M.track("pizz", "music", room=0.18, gain=db(-3.0), fx=lambda y: S.eq(y, ("hp", 150), ("hs", 5000, 0.7, 3)))
tr["cym"] = M.track("cym", "perc", room=0.05, hall=0.15, gain=db(-9.0), fx=lambda y: S.eq(y, ("hp", 500)))
tr["fx"] = M.track("fx", "perc", room=0.15, gain=db(-5.0), fx=lambda y: S.eq(y, ("hp", 250)))

P = S.perc
V1 = "VSCO 1 Percussion/"
sn_f = P(V1 + "drums/snare/drum1/snare1_f_*.wav"); sn_ff = P(V1 + "drums/snare/drum1/snare1_ff_*.wav"); sn_mp = P(V1 + "drums/snare/drum1/snare1_mp_[12].wav")
sn_pp = P(V1 + "drums/snare/drum1/snare1_pp*_*.wav"); sn_rim = P(V1 + "drums/snare/drum1/snare1_rimshot_*.wav"); sn_click = P(V1 + "drums/snare/drum1/snare1_click*.wav")
bdm = P(V1 + "drums/bass/bdrum_muted_f*.wav") + P(V1 + "drums/bass/bdrum_muted_mf*.wav")
shk = P(V1 + "varWood/Camo's Shaker/shake*.wav"); cab = P(V1 + "varMetal/various/cabasa_[1-6].wav")
conga = S.tuned(P("Percussion/Conga-HitN_v*_rr*_Sum.wav")); quinto = S.tuned(P("Percussion/Quinto-HitN_v*_rr*_Sum.wav")); tumba = S.tuned(P("Percussion/Tumba-HitN_v*_rr*_Sum.wav"))
ctap = S.tuned(P("Percussion/Conga-Tap1_v1_rr*_Sum.wav") + P("Percussion/Quinto-Tap1_v1_rr*_Sum.wav"))
cow = S.tuned(P("Percussion/Cowbell1_Hit_v[23]_rr*_Sum.wav")); clv = S.tuned(P("Percussion/Claves1_Hit_v[23]_rr*_Sum.wav"))
logh = S.tuned(P("Percussion/LogDrumHi_MedM_v*_rr*_Sum.wav")); logl = S.tuned(P("Percussion/LogDrumLo_MedM_v*_rr*_Sum.wav"))
tamb = P("Percussion/Tamb1-Hit_v*_rr*_Sum.wav"); slap = P(V1 + "varWood/slapstick_quiet*.wav") + P(V1 + "varWood/slapstick[12].wav")
ratch = P(V1 + "varWood/ratchet*.wav"); anvil = S.tuned(P("Percussion/Anvil_Hit1_v[12]_Sum.wav")); brake = S.tuned(P("Percussion/BrakeDrum1_Hammer_v[12]_Sum.wav"))
crash = P("Percussion/cymbal-crashshort_v1.wav") + P("Percussion/susCymb1-hit_f_rr1.wav"); cresc = P("Percussion/susCymb1-cresc-Short_v1.wav")[0]
tri = P("Percussion/Triangle6-HitM_v1_rr*.wav"); vslap = P(V1 + "varWood/vibraslap1.wav")
mar, xyl, piano, bassp, vpizz, glock = S.inst("marimba"), S.inst("xylo"), S.inst("piano"), S.inst("bass_pizz"), S.inst("violin_pizz"), S.inst("glock")

h = {k: Human(i + 10, jitter=j, lag=l, vel_sd=v) for i, (k, j, l, v) in enumerate([
    ("kick", .0015, 0, .03), ("snare", .003, .004, .05), ("hat", .004, -.003, .08), ("conga", .005, .002, .08), ("bass", .004, .006, .05), ("mal", .005, .002, .06), ("wood", .004, 0, .07)])}


def pick(lst):
    return lst[int(rng.integers(0, len(lst)))]


def kick(bar, steps, v=0.9):
    for st in steps:
        t = h["kick"].t(T(bar, st))
        tr["kick"].add(S.kick(165, 55, 0.24, click=0.6, tone=v, seed=int(bar * 16 + st)), t)
        tr["kick"].add(pick(bdm)[: int(0.3 * S.SR)], t, 0.35 * v)


def snare(bar, steps, v=0.85, kind="f"):
    for st in steps:
        src = {"f": sn_f, "ff": sn_ff, "mp": sn_mp, "pp": sn_pp, "rim": sn_rim, "click": sn_click}[kind]
        tr["snare"].add(pick(src)[: int(0.5 * S.SR)], h["snare"].t(T(bar, st)), h["snare"].v(v), p=0.05)
        if kind in ("f", "ff"):
            tr["snare"].add(pick(slap)[: int(0.25 * S.SR)], h["snare"].t(T(bar, st)) + 0.006, 0.28 * v, p=-0.15)


def hats(bar, lvl=1.0, steps=range(16), src=None):
    for st in steps:
        acc = {0: .55, 1: .3, 2: .9, 3: .36}[st % 4]
        y = (src or shk)[(st * 5 + bar) % len(src or shk)]
        tr["hat"].add(y[: int(0.11 * S.SR)], h["hat"].t(T(bar, st)), h["hat"].v(acc * 0.85) * lvl, p=0.28)


def congas(bar, pat=((2, "t", .5), (3, "q", .75), (6, "c", .8), (9, "t", .4), (11, "c", .7), (14, "u", .85), (15, "t", .45)), lvl=1.0):
    for st, k, v in pat:
        src = {"t": ctap, "q": quinto, "c": conga, "u": tumba}[k]
        tr["conga"].add(pick(src)[: int(0.6 * S.SR)], h["conga"].t(T(bar, st)), h["conga"].v(v) * lvl, p={"t": -0.2, "q": -0.35, "c": -0.25, "u": -0.1}[k])


RA = [(0, "D2", .95, .28), (3, "D2", .55, .1), (6, "A1", .72, .12), (7, "B1", .62, .2), (10, "D2", .85, .22), (13, "A1", .5, .1), (14, "B1", .68, .12)]
RB = [(0, "D2", .95, .28), (3, "D2", .55, .1), (6, "A1", .72, .12), (7, "B1", .62, .2), (10, "D2", .8, .14), (12, "E2", .7, .12), (14, "F#2", .75, .12), (15, "A2", .7, .1)]


def bass(bar, riff=RA, lvl=1.0):
    for st, nn, v, d in riff:
        t = h["bass"].t(T(bar, st)); m = n2m(nn)
        tr["bass"].add(bassp.note(m, h["bass"].v(v) * lvl, dur=d + 0.1, rel=0.08, rng=rng, maxlen=1.2), t)
        tr["sub"].add(S.sine_bass(m + 12 if m < 36 else m, d, v * lvl, harm=0.2, rel=0.04), t)


def stab(bar, st, notes=("D3", "A3", "B3", "E4", "F#4"), v=0.85, dur=0.16):
    for j, nn in enumerate(notes):
        tr["piano"].add(piano.note(n2m(nn), v - 0.03 * j, dur=dur, rel=0.07, rng=rng), T(bar, st) + 0.003 * j, 1.0, p=-0.2 + 0.1 * j)


def groove(bar, k=(0, 7, 10), s=(4, 12), ghosts=(9, 15), hat=1.0, cg=None, riff=RA, blvl=1.0):
    kick(bar, k); snare(bar, s)
    if ghosts:
        snare(bar, ghosts, 0.45, "pp")
    if hat:
        hats(bar, hat)
    if cg is not None:
        congas(bar, lvl=cg)
    if riff:
        bass(bar, riff, blvl)


# ---- bar 1: "Meet the team." ----
kick(1, [0], 1.0); stab(1, 0, v=0.9, dur=0.3); bass(1, [(0, "D2", 1.0, .4), (6, "A1", .7, .12), (7, "B1", .6, .15), (10, "D2", .8, .2)])
tr["cym"].add(crash[0][: int(1.2 * S.SR)], T(1), 0.8, p=0.2)
snare(1, [4], 0.6, "click"); snare(1, [8], 0.6, "click"); kick(1, [10], 0.8)
hats(1, 0.8, steps=range(4, 12))
for i, st in enumerate((12, 13, 14, 15)):   # fill on beat 4
    snare(1, [st], 0.45 + 0.13 * i, "mp" if i < 3 else "f")
tr["conga"].add(pick(tumba), T(1, 14), 0.7, p=-0.2); tr["conga"].add(pick(quinto), T(1, 15), 0.8, p=-0.3)

# ---- bar 2: Investigator. Woody, searching; grace note before beat 3 ----
kick(2, [0, 10]); hats(2, 0.9); snare(2, [4, 12], 0.7, "click")
for st, src, v, pn in ((0, logl, .8, -.3), (3, logh, .7, .3), (6, logl, .6, -.3), (7, logh, .75, .3), (10, logh, .6, .3), (13, logl, .7, -.3), (14, logh, .8, .3)):
    tr["wood"].add(pick(src)[: int(0.5 * S.SR)], h["wood"].t(T(2, st)), h["wood"].v(v), p=pn)
tr["mal"].add(xyl.note(n2m("E6"), 0.5, rng=rng), T(2, 8) - 0.07, 0.8, p=0.25)          # grace
tr["mal"].add(xyl.note(n2m("F#6"), 0.8, rng=rng), T(2, 8), 1.0, p=0.25)
tr["mal"].add(xyl.note(n2m("A5"), 0.6, rng=rng), T(2, 11), 0.8, p=0.25); tr["mal"].add(xyl.note(n2m("B5"), 0.65, rng=rng), T(2, 14), 0.8, p=0.25)
bass(2, [(0, "D2", .9, .25), (10, "D2", .7, .2), (14, "B1", .6, .12)])

# ---- bar 3: Fixer. Square hits, ratchet turns on beats 2 and 4 ----
groove(3, k=(0, 8), s=(4, 12), ghosts=None, hat=0.9, riff=None)
for st in range(0, 16, 2):
    tr["mal"].add(mar.note(n2m("D3") if st % 8 else n2m("D2") + 12, h["mal"].v(.8 if st % 4 == 0 else .6), dur=0.09, rel=0.04, rng=rng), h["mal"].t(T(3, st)), 1.0, p=-0.2)
    m = n2m("D2") if st % 8 == 0 else n2m("A1")
    tr["bass"].add(bassp.note(m, 0.8, dur=0.15, rng=rng), T(3, st)); tr["sub"].add(S.sine_bass(m + 12, 0.1, 0.7), T(3, st))
for st in (4, 12):
    r = ratch[0]; s0 = int(0.1 * S.SR)
    y = r[s0: s0 + int(0.24 * S.SR)].copy(); y[-600:] *= np.linspace(1, 0, 600)[:, None]
    tr["fx"].add(S.eq(y, ("hp", 400)), T(3, st), 0.9, p=0.3)

# ---- bar 4: Reviewer. Sparse: beats 1 and 3 only, low piano ----
for st, nn in ((0, ("D1", "D2")), (8, ("A0", "A1"))):
    for q in nn:
        tr["piano"].add(piano.note(n2m(q), 0.75, rng=rng, maxlen=1.1, dur=0.9, rel=0.15), T(4, st), 1.1)
    kick(4, [st], 0.7)
hats(4, 0.45, steps=(2, 6, 10, 14))
tr["piano"].add(piano.note(n2m("F#4"), 0.4, rng=rng, maxlen=1.0), T(4, 12), 0.7, p=0.2)

# ---- bar 5: Security. Open fifths, the lock shuts on beat 3 ----
groove(5, k=(0, 7, 10), s=(4, 12), ghosts=(15,), hat=0.9, riff=[(0, "D2", .95, .3), (6, "A1", .7, .15), (10, "D2", .8, .2), (14, "A1", .7, .15)])
for st in (0, 6, 14):
    for nn in ("D4", "A4", "D5"):
        tr["mal"].add(mar.note(n2m(nn), .8, dur=0.14, rng=rng), h["mal"].t(T(5, st)), 0.9, p=0.2)
tr["metal"].add(anvil[0][: int(0.5 * S.SR)], T(5, 8), 0.9, p=0.1); tr["metal"].add(brake[0][: int(0.35 * S.SR)], T(5, 8) + 0.012, 0.5, p=-0.1)
tr["kick"].add(S.kick(120, 55, 0.3, click=0.9, tone=1.0, seed=5), T(5, 8))

# ---- bar 6: QA. Presses everything. Twice: 10.5+10.75, 11.5+11.75 ----
kick(6, [0, 8]); hats(6, 0.9); bass(6, [(0, "D2", .9, .25), (8, "D2", .8, .2)])
for st in (4, 6, 12, 14):
    snare(6, [st], 0.9, "rim"); tr["metal"].add(pick(cow)[: int(0.3 * S.SR)], T(6, st), 0.75, p=0.3)
    tr["mal"].add(xyl.note(n2m("A6") if st in (4, 6) else n2m("B6"), .75, rng=rng), T(6, st), 0.8, p=-0.3)
    kick(6, [st], 0.65)

# ---- bar 7: Test writer. Quick threes (eighth-note triplets) ----
kick(7, [0, 8]); snare(7, [4, 12], 0.7, "click")
for i in range(12):
    t = (7 - 1) * BAR + i * BAR / 12
    src = (quinto, ctap, ctap)[i % 3] if i < 9 else (quinto, conga, tumba)[i % 3]
    tr["conga"].add(pick(src)[: int(0.4 * S.SR)], t + rng.normal(0, 0.004), (0.85 if i % 3 == 0 else 0.5) + 0.03 * i, p=-0.3 + 0.05 * i)
    nn = ("D5", "F#5", "A5", "E5", "F#5", "B5", "D5", "A5", "B5", "F#5", "A5", "D6")[i]
    tr["pizz"].add(vpizz.note(n2m(nn), 0.55 + 0.25 * (i % 3 == 0), rng=rng), t + 0.004 + rng.normal(0, 0.004), 0.9, p=0.3)
bass(7, [(0, "D2", .9, .25), (8, "B1", .8, .25)])

# ---- bar 8: Release. Thins; a held swell that stops at 15.5; air ----
bass(8, [(0, "D2", .9, 1.2)]); kick(8, [0], 0.9)
hats(8, 0.6, steps=(0, 2, 4, 6, 8, 10))
c = cresc[-int(1.5 * S.SR) - int(0.1 * S.SR): -int(0.1 * S.SR)] if False else cresc
env = np.abs(cresc).max(axis=1); pk = int(np.argmax(env))
seg = cresc[max(pk - int(1.45 * S.SR), 0): pk].copy(); seg[:4800] *= np.linspace(0, 1, 4800)[:, None]; seg[-150:] *= np.linspace(1, 0, 150)[:, None]
tr["cym"].add(seg, 15.5 - len(seg) / S.SR, 1.3)
for j, nn in enumerate(("D3", "A3", "E4", "F#4")):
    tr["piano"].add(piano.note(n2m(nn), 0.55, rng=rng, maxlen=1.5, dur=1.3, rel=0.1), T(8) + 0.01 * j, 0.8, p=-0.15 + 0.1 * j)

# ---- bar 9: Handoff. Fullest bar, piano chord on 16.0 ----
groove(9, cg=1.0, riff=RB)
stab(9, 0, v=0.95, dur=0.5); stab(9, 6, v=0.6, dur=0.1); stab(9, 10, v=0.75, dur=0.12)
tr["cym"].add(crash[0][: int(1.0 * S.SR)], T(9), 0.7, p=-0.2)
tr["metal"].add(pick(cow)[: int(0.3 * S.SR)], T(9, 2), 0.5, p=0.3); tr["metal"].add(pick(cow)[: int(0.3 * S.SR)], T(9, 10), 0.5, p=0.3)

# ---- bars 10-13: the run ----
MR = [(0, "D4", .8), (3, "F#4", .6), (4, "A4", .7), (7, "B4", .75), (10, "A4", .7), (11, "F#4", .55), (14, "E4", .7)]
for b in (10, 11, 12, 13):
    groove(b, k=(0, 7, 10) if b % 2 == 0 else (0, 3, 8, 10), cg=0.9 + 0.05 * (b - 10), riff=RA if b % 2 == 0 else RB, hat=1.0)
    kick(b, [4, 12], 0.5)                      # every beat is strong
    if b >= 11:
        for st in (2, 6, 10, 14):
            tr["metal"].add(pick(cow)[: int(0.3 * S.SR)], h["wood"].t(T(b, st)), 0.5, p=0.3)
        for st, nn, v in MR:
            tr["mal"].add(mar.note(n2m(nn) + (12 if b == 13 else 0), h["mal"].v(v), dur=0.12, rng=rng), h["mal"].t(T(b, st)), 1.0, p=-0.25)
    if b >= 12:
        for st in range(16):
            tr["hat"].add(pick(tamb)[: int(0.12 * S.SR)], h["hat"].t(T(b, st)), 0.35 if st % 2 else 0.6, p=-0.3)
        stab(b, 0, v=0.85, dur=0.12); stab(b, 6, v=0.7, dur=0.1); stab(b, 11, v=0.75, dur=0.1)
    tr["wood"].add(pick(clv)[: int(0.2 * S.SR)], T(b, 3), 0.5, p=0.35); tr["wood"].add(pick(clv)[: int(0.2 * S.SR)], T(b, 11), 0.5, p=0.35)
for st in range(8, 16):                         # snare build into the stop
    snare(13, [st], 0.4 + 0.07 * (st - 8), "mp" if st < 13 else "f")
tr["cym"].add(seg[-int(0.9 * S.SR):], 26.0 - 0.9, 1.0)

# ---- bar 14: "And you?"  dead stop 26.0-27.5, pickup fill 27.5-28.0 ----
for i, (src, v) in enumerate(((tumba, .7), (conga, .75), (quinto, .85), (sn_f, .95))):
    t = 27.5 + i * 0.125
    (tr["snare"] if src is sn_f else tr["conga"]).add(pick(src)[: int(0.4 * S.SR)], t + rng.normal(0, 0.003), v, p=-0.2 + 0.1 * i)
tr["snare"].add(pick(sn_mp)[: int(0.3 * S.SR)], 27.875 - 0.03, 0.5)   # flam

# ---- bars 15-16: "You get the good part."  full groove; final hit at 30.0, ring to 32 ----
groove(15, k=(0, 3, 7, 10), cg=1.0, riff=RB)
kick(15, [4, 12], 0.5)
stab(15, 0, v=0.95, dur=0.3); stab(15, 6, v=0.7, dur=0.1); stab(15, 10, v=0.8, dur=0.1)
for st, nn, v in MR:
    tr["mal"].add(mar.note(n2m(nn) + 12, h["mal"].v(v), dur=0.12, rng=rng), h["mal"].t(T(15, st)), 1.0, p=-0.25)
for st in range(16):
    tr["hat"].add(pick(tamb)[: int(0.12 * S.SR)], h["hat"].t(T(15, st)), 0.35 if st % 2 else 0.6, p=-0.3)
tr["cym"].add(crash[0][: int(1.0 * S.SR)], T(15), 0.7)
# final hit
tr["kick"].add(S.kick(150, 55, 0.5, click=0.8, tone=1.0, seed=99), 30.0)
tr["kick"].add(P(V1 + "drums/bass/bdrum_f*.wav")[0][: int(1.8 * S.SR)], 30.0, 0.6)
tr["sub"].add(S.sine_bass(n2m("D2"), 1.0, 1.0, harm=0.15), 30.0); tr["bass"].add(bassp.note(n2m("D2"), 1.0, rng=rng, maxlen=2), 30.0)
for j, nn in enumerate(("D2", "A2", "D3", "A3", "B3", "E4", "F#4", "A4", "D5")):
    tr["piano"].add(piano.note(n2m(nn), 0.92 - 0.02 * j, rng=rng, maxlen=2.4), 30.0 + 0.004 * j, 1.0, p=-0.25 + 0.06 * j)
tr["cym"].add(crash[1][: int(2.0 * S.SR)], 30.0, 0.9, p=0.15); snare(16, [0], 0.95, "ff")
tr["mal"].add(glock.note(n2m("A6"), 0.6, maxlen=2), 30.0, 0.3); tr["metal"].add(tri[0][: int(1.8 * S.SR)], 30.0, 0.4, p=0.3)

# ---- hard cuts ----
def cut(names, t0, t1, fade=0.004):
    for nm in names:
        b = tr[nm].buf; s = int(t0 * S.SR); e = int(t1 * S.SR); f = int(fade * S.SR)
        b[s - f:s] *= np.linspace(1, 0, f)[:, None]; b[s:e] = 0


ALL = list(tr)
# clean bar lines: ring-over from the previous bar is choked just before each downbeat (the "cut")
for b in range(2, 16):
    t = (b - 1) * BAR
    for nm in ("mal", "piano", "pizz", "wood", "metal", "fx", "conga"):
        bb = tr[nm].buf; s = int((t - 0.012) * S.SR); e = int(t * S.SR)
        bb[s:e] *= np.linspace(1, 0.15, e - s)[:, None]
        # tails that started before the bar line are faded quickly after it
        tail = bb[e: e + int(0.25 * S.SR)]
        # (only the part that is pure tail: handled by keeping note durations short)
cut(ALL, 15.5, 16.0)     # Release waits: air
cut(ALL, 26.0, 27.5)     # And you?


def post(stems):
    n = len(stems["music"])
    for s in stems:
        y = stems[s]
        for (a, b) in ((15.5, 16.0), (26.0, 27.5)):
            # reverb tails: let 15.5 ring down fast, 26.0 goes to true zero
            i0, i1 = int(a * S.SR), int(b * S.SR)
            if a == 26.0:
                f = int(0.03 * S.SR); y[i0:i0 + f] *= np.linspace(1, 0, f)[:, None]; y[i0 + f:i1] = 0
            else:
                f = int(0.2 * S.SR); y[i0:i0 + f] *= (np.linspace(1, 0, f) ** 2)[:, None]; y[i0 + f:i1] = 0
        f0 = int(31.2 * S.SR); y[f0:] *= (np.linspace(1, 0, n - f0) ** 2)[:, None]
    stems["music"] = S.width(stems["music"], 1.0); stems["perc"] = S.width(stems["perc"], 1.0); stems["low"] = S.width(stems["low"], 0.0)
    return stems


if __name__ == "__main__":
    stems = M.render(bus_thr=-13, bus_ratio=2.0, post=post)
    S.save_stems(stems, "film4", target_lufs=-15.0, silences=[(26.04, 27.49)], crest_db=10.5)
    json.dump(dict(silences=[[26.04, 27.49]]), open("film4/mixcfg.json", "w"))
