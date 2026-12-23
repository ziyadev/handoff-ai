"""Film 4x = film 4 with two more bars after the press (30.0-34.0, G major) and the last chord at 34.0; 37.5 s. Same as music_film4.py up to 30.0.
Film 4 "The team", second version: funk. 120 BPM, G dorian, 16 bars = 32 s. No voice.
Same grid as version 1 (music_film4_v1.py): a new colour on every bar line, lock on 9.0, double hits in bar 6, air 15.5-16.0,
fullest at 16.0, run 18-26, DEAD STOP 26.0 (true silence to 27.5), pick-up 27.5, groove 28.0, final hit 30.0.
Original piece: tight kit, electric bass riff, electric piano, horn section, congas, cowbell."""
import json
import numpy as np
import synth as S, kit as K, groove as G
from synth import n2m, Human, db

BPM = 120; BEAT = 0.5; BAR = 2.0; S16 = 0.125
DUR = 37.5
rng = np.random.default_rng(404)
T = lambda bar, step=0.0: (bar - 1) * BAR + step * S16

M = S.Mix(DUR, room=dict(rt=0.4, pre=0.004, bright=8500, seed=3, size=0.55), hall=dict(rt=1.4, pre=0.02, bright=5500, seed=5, size=1.1))
tr = {}
kickbuf = lambda: tr["kick"].buf[: int(DUR * S.SR)]
duck = lambda y, d=3.0: K.duck_by(y, kickbuf(), d, rel=0.11)
tr["kick"] = M.track("kick", "low", room=0.05, gain=db(-5.5), fx=lambda y: S.eq(y, ("hp", 34), ("pk", 70, 1.0, 3), ("pk", 350, 1.2, -4), ("pk", 4000, 1.0, 4)))
tr["bass"] = M.track("bass", "low", room=0.0, gain=db(-2.0), fx=lambda y: duck(S.sat(S.eq(y, ("hp", 38), ("pk", 100, 1.0, 2), ("pk", 900, 1.0, 5), ("pk", 2400, 1.0, 4), ("lp", 6500)) * 2.0, 1.5) / 2.0, 3.5))
tr["sub"] = M.track("sub", "low", room=0, gain=db(-8.0))
tr["snare"] = M.track("snare", "perc", room=0.2, hall=0.04, gain=db(1.0), fx=lambda y: S.eq(G.par_comp(y, mix=0.6), ("hp", 120), ("pk", 220, 1.0, 3), ("hs", 6000, 0.7, 3)))
tr["hat"] = M.track("hat", "perc", room=0.08, gain=db(-2.0), fx=lambda y: S.eq(y, ("hp", 700)))
tr["tom"] = M.track("tom", "perc", room=0.2, gain=db(-4.0))
tr["cym"] = M.track("cym", "perc", room=0.05, hall=0.15, gain=db(-10.0), fx=lambda y: S.eq(y, ("hp", 350)))
tr["conga"] = M.track("conga", "perc", room=0.2, gain=db(-9.0), fx=lambda y: S.eq(y, ("hp", 120), ("pk", 3000, 0.8, 2)))
tr["bell"] = M.track("bell", "perc", room=0.2, gain=db(-10.0), fx=lambda y: S.eq(y, ("hp", 400)))
tr["shake"] = M.track("shake", "perc", room=0.1, gain=db(-22.0), fx=lambda y: S.eq(y, ("hp", 2000)))
tr["clap"] = M.track("clap", "perc", room=0.25, gain=db(-6.5))
tr["fxn"] = M.track("fxn", "perc", room=0.0, hall=0.2, gain=db(-19.0))
tr["rhodes"] = M.track("rhodes", "music", room=0.1, hall=0.05, gain=db(-7.0), fx=lambda y: duck(S.sat(S.eq(y, ("hp", 160), ("pk", 500, 1.0, -2), ("pk", 1800, 0.8, 4), ("hs", 5000, 0.7, 3)) * 2.2, 1.6) / 2.2, 2.0))
tr["chk"] = M.track("chk", "music", room=0.12, gain=db(-8.0), fx=lambda y: S.eq(y, ("hp", 300), ("pk", 2500, 0.8, 3), ("hs", 7000, 0.7, 3)))
tr["horns"] = M.track("horns", "music", room=0.16, hall=0.12, gain=db(-8.0), fx=lambda y: S.eq(y, ("hp", 140), ("pk", 400, 1.0, -2), ("pk", 2600, 0.8, 2.5)))
tr["piano"] = M.track("piano", "music", room=0.1, hall=0.1, gain=db(-8.0), fx=lambda y: S.eq(y, ("hp", 60), ("pk", 3000, 0.8, 3)))
tr["mar"] = M.track("mar", "music", room=0.16, gain=db(-9.0), fx=lambda y: S.eq(y, ("hp", 200), ("hs", 4000, 0.7, 3)))
tr["glock"] = M.track("glock", "music", room=0.1, hall=0.3, gain=db(-17.0), fx=lambda y: S.eq(y, ("hp", 800)))

ebass, estac, rhodes, gtr, piano, mar, glock = K.inst("ebass"), K.inst("ebass_stac"), K.inst("rhodes"), K.inst("agtr"), S.inst("piano"), S.inst("marimba"), S.inst("glock")
tpt, tbn, tpts, tbns, tuba = K.inst("tpt_stac"), K.inst("tbn_stac"), K.inst("tpt_sus"), K.inst("tbn_sus"), K.inst("tuba_stac")
kick, snare, ghost, rim, stick, hh, hho, crash, htom, ltom = (K.drum(x) for x in ("vd_kick", "vd_snare", "vd_ghost", "vd_rim", "vd_stick", "vd_hh", "vd_hh_open", "vd_crash", "vd_htom", "vd_ltom"))
conga, congah, tumba, cowbell, shd, shu, tamb, claves, agogo, tri = (K.drum(x) for x in ("conga", "conga_hi", "tumba", "cowbell", "shaker_d", "shaker_u", "tamb", "claves", "agogo_h", "triangle"))
revc, revlen = G.reverse(crash.hit(0.9, rng), 1.4)

hk = Human(1, jitter=0.0012); hs = Human(2, jitter=0.0018, lag=0.004); hh_h = Human(3, jitter=0.0025, vel_sd=0.08)
hb = Human(4, jitter=0.0025, lag=0.002); hc = Human(5, jitter=0.004, vel_sd=0.08); hr = Human(6, jitter=0.003, lag=0.003); hn = Human(7, jitter=0.004, lag=0.006, vel_sd=0.05)
SW = 0.12   # a little sixteenth swing: the funk lilt

# ---------- drums ----------
KICK = {"a": "X..x..x...x.X...", "b": "X..x..x..x..X.x.", "half": "X.......X.......", "four": "X...X...X...X..."}
SNARE = "....X.......X..."
GHOST = ".g.....g.g....g."
HAT = "XoxoXoxoXoxoXox."


def drums(bar, k="a", sn=SNARE, gh=GHOST, hat=HAT, openhat=True, vs=1.0, snd=None):
    t0 = T(bar)
    G.steps(tr["kick"], lambda v: kick.hit(v, rng), t0, S16, KICK.get(k, k), hk, swing=SW, vscale=vs)
    G.steps(tr["snare"], lambda v: (snd or snare).hit(v, rng), t0, S16, sn, hs, swing=SW, vscale=vs)
    G.steps(tr["snare"], lambda v: ghost.hit(v, rng), t0, S16, gh, hs, swing=SW, gain=0.8)
    G.steps(tr["hat"], lambda v: hh.hit(v, rng), t0, S16, hat, hh_h, swing=SW, p=0.3, vscale=vs)
    if openhat:
        tr["hat"].add(hho.hit(0.7 * vs, rng, dur=0.2), hh_h.t(t0 + 15 * S16 + SW * S16), 0.85, p=0.3)


def congas(bar, pat="o.xo.xX.o.xoX.xo", vs=1.0):
    t0 = T(bar)
    for i, c in enumerate(pat):
        v = G.VEL.get(c, 0)
        if v:
            d = congah if c in "X" else (tumba if i in (6, 14) else conga)
            tr["conga"].add(d.hit(hc.v(v * vs), rng), hc.t(t0 + i * S16 + (SW * S16 if i % 2 else 0)), p=-0.4 if d is not tumba else -0.2)


def shaker(bar, vs=1.0):
    G.steps(tr["shake"], lambda v: (shd if rng.random() < 0.5 else shu).hit(v, rng), T(bar), S16, "XoxoXoxoXoxoXoxo", hh_h, swing=SW, p=0.45, vscale=vs)


# ---------- bass riff (G dorian) ----------
# (step, note, velocity, length in sixteenths, short?)
RIFF_A = [(0, "G1", 0.95, 2.2, 0), (3, "G1", 0.8, 0.8, 1), (6, "F1", 0.7, 0.8, 1), (7, "G1", 0.9, 1.6, 0), (10, "A#1", 0.8, 0.8, 1), (11, "C2", 0.85, 0.9, 1), (14, "D2", 0.8, 0.8, 1), (15, "F2", 0.75, 0.8, 1)]
RIFF_B = [(0, "G1", 0.95, 2.2, 0), (3, "G1", 0.8, 0.8, 1), (6, "A#1", 0.8, 0.8, 1), (7, "C2", 0.9, 1.6, 0), (10, "C2", 0.75, 0.8, 1), (11, "D2", 0.85, 0.9, 1), (13, "F2", 0.8, 0.8, 1), (14, "G2", 0.95, 1.4, 0)]
RIFF_C = [(0, "C2", 0.95, 2.2, 0), (3, "C2", 0.8, 0.8, 1), (6, "A#1", 0.7, 0.8, 1), (7, "C2", 0.9, 1.6, 0), (10, "D2", 0.8, 0.8, 1), (11, "E2", 0.85, 0.9, 1), (14, "F2", 0.8, 0.8, 1), (15, "F#2", 0.8, 0.8, 1)]


def bass(bar, riff=RIFF_A, vs=1.0, only=None):
    t0 = T(bar)
    for st, nn, v, ln, short in riff:
        if only and st not in only:
            continue
        ins = estac if short else ebass
        tr["bass"].add(ins.note(n2m(nn), hb.v(v * vs), dur=ln * S16, rng=rng, rel=0.03), hb.t(t0 + st * S16 + (SW * S16 if st % 2 else 0)))


# ---------- chords ----------
GM7 = ["F3", "A#3", "D4"]; C9 = ["E3", "A#3", "D4"]; GM9 = ["A#3", "D4", "F4", "A4"]; C13 = ["A#3", "E4", "A4"]; D7s9 = ["F#3", "C4", "F4"]


def comp(bar, pat=((3, GM7), (6, GM7), (10, C9), (13, C9)), vs=1.0, ln=1.0):
    for st, chord in pat:
        t = hr.t(T(bar, st) + (SW * S16 if st % 2 else 0))
        for m in chord:
            tr["rhodes"].add(rhodes.note(n2m(m), hr.v(0.78 * vs), dur=ln * S16, rng=rng, rel=0.04), t, p=-0.25)


def chicka(bar, pat="..x.x.xx..x.x.xx", vs=1.0):
    """muted guitar sixteenths, the scratch that glues a funk groove."""
    t0 = T(bar)
    for i, c in enumerate(pat):
        v = G.VEL.get(c, 0)
        if v:
            for m in (("D4", "G4") if i % 4 < 2 else ("F4", "A#4")):
                tr["chk"].add(gtr.note(n2m(m), hc.v(v * vs * 0.8), dur=0.045, rng=rng, rel=0.02), hc.t(t0 + i * S16 + (SW * S16 if i % 2 else 0)), p=0.45)


def horns(t, notes, v=0.85, dur=0.14, g=1.0, sus=False):
    """section voiced top-down: trumpet, trumpet, trombone (an octave below the lowest written note)."""
    ins = [(tpts if sus else tpt), (tpts if sus else tpt), (tbns if sus else tbn)]
    for nn, i, p in zip(notes, ins, (-0.3, 0.05, 0.3)):
        if nn:
            tr["horns"].add(i.note(n2m(nn), hn.v(v), dur=dur, rng=rng, rel=0.06 if not sus else 0.2, attack=0.0 if not sus else 0.015), hn.t(t), g, p=p)


def hline(bar, line, vs=1.0):
    """unison horn riff: trumpet with trombone an octave below."""
    for st, nn, ln, v in line:
        t = T(bar, st) + (SW * S16 if st % 2 else 0)
        sus = ln > 2
        horns(t, [nn, None, nn[:-1] + str(int(nn[-1]) - 1)], v * vs, dur=ln * S16 * 0.9, sus=sus)


HL_A = [(0, "G4", 1, 0.85), (2, "A#4", 1, 0.8), (3, "C5", 1, 0.85), (6, "D5", 3.5, 0.9), (11, "F5", 1, 0.9), (12, "D5", 1, 0.8), (14, "C5", 1.5, 0.85)]
HL_B = [(0, "A#4", 1, 0.85), (3, "C5", 1, 0.85), (4, "D5", 4, 0.9), (10, "F5", 1, 0.9), (11, "G5", 1.5, 0.95), (14, "F5", 1.5, 0.85)]
HL_C = [(0, "G4", 1, 0.85), (2, "A#4", 1, 0.8), (3, "C5", 1, 0.85), (6, "D5", 1, 0.9), (7, "F5", 1, 0.9), (10, "G5", 3, 0.95), (14, "A#5", 1.5, 0.95)]


def hit(t, chord=GM9, v=0.95, low="G1", cr=True, g=1.0, dur=0.16):
    """the whole band on one sixteenth."""
    tr["kick"].add(kick.hit(1.0, rng), t, g); tr["snare"].add(rim.hit(v, rng), t + 0.002, g)
    if cr:
        tr["cym"].add(crash.hit(v, rng), t, g, p=-0.2)
    tr["bass"].add(ebass.note(n2m(low), v, dur=dur * 1.4, rng=rng, rel=0.04), t, g)
    horns(t, [chord[-1][:-1] + str(int(chord[-1][-1]) + 1), chord[-2][:-1] + str(int(chord[-2][-1]) + 1), chord[0]], v, dur=dur, g=g)
    for m in chord:
        tr["rhodes"].add(rhodes.note(n2m(m), v, dur=dur * 1.3, rng=rng, rel=0.05), t, g, p=-0.25)


def fill(bar, start=12, kind="snare"):
    seq = {"snare": [(12, snare, 0.6), (13, snare, 0.7), (14, htom, 0.85), (15, ltom, 0.95)],
           "roll": [(8 + i, snare, 0.45 + 0.065 * i) for i in range(8)],
           "toms": [(10, htom, 0.8), (11, htom, 0.85), (12, snare, 0.85), (13, ltom, 0.9), (14, ltom, 0.95), (15, snare, 1.0)]}[kind]
    for st, d, v in seq:
        if st >= start:
            (tr["snare"] if d in (snare,) else tr["tom"]).add(d.hit(v, rng), hs.t(T(bar, st) + (SW * S16 if st % 2 else 0)), p=0 if d is snare else (-0.25 if d is htom else 0.25))


# =========================== the piece ===========================
# bar 1 (0-2) "Meet the team": band hit on 0.0, the drums alone set the groove, fill on beat 4
hit(T(1), GM9, 1.0); tr["sub"].add(G.sub_drop(85, 49, 0.7), T(1), 0.8)
drums(1, "a", hat=".oxoXoxoXoxoXox.", openhat=False); shaker(1)
bass(1, RIFF_A, only=(7, 10, 11, 14, 15))
fill(1, 12, "snare")

# bar 2 (2-4) Investigator: bass riff in; electric piano stab; congas "searching"; grace note before beat 3
hit(T(2), GM7, 0.85, cr=False, g=0.8)
drums(2, "a"); bass(2, RIFF_A); congas(2); shaker(2); comp(2)
tr["mar"].add(mar.note(n2m("D5"), 0.6, rng=rng), T(2, 7) + 0.03, p=0.3); tr["mar"].add(mar.note(n2m("G5"), 0.75, rng=rng), T(2, 8), p=0.3)
tr["mar"].add(mar.note(n2m("F5"), 0.6, rng=rng), T(2, 11), p=0.3); tr["mar"].add(mar.note(n2m("D5"), 0.6, rng=rng), T(2, 14), p=0.3)

# bar 3 (4-6) Fixer: trombones dig in, cowbell (the hammer) on beats 2 and 4 (4.5, 5.5)
hit(T(3), C9, 0.9, low="C2", cr=False, g=0.85)
drums(3, "b"); bass(3, RIFF_C); congas(3); shaker(3); comp(3, ((3, C9), (6, C9), (10, C13), (13, C13))); chicka(3)
for st in (4, 12):
    tr["bell"].add(cowbell.hit(0.95, rng), T(3, st), 1.6, p=0.25)
for st, nn in ((2, "C3"), (3, "E3"), (6, "G3"), (10, "A#3"), (11, "G3")):
    tr["horns"].add(tbn.note(n2m(nn), 0.85, dur=0.12, rng=rng), hn.t(T(3, st) + (SW * S16 if st % 2 else 0)), 0.9, p=0.3)

# bar 4 (6-8) Reviewer: everything drops out. Only beats 1 and 3: a low piano note, the bass, a side-stick. Reading.
tr["kick"].add(kick.hit(0.9, rng), T(4)); tr["kick"].add(kick.hit(0.85, rng), T(4, 8))
for st, nn in ((0, "G1"), (8, "F1")):
    tr["bass"].add(ebass.note(n2m(nn), 0.85, dur=3.0 * S16, rng=rng, rel=0.1), T(4, st))
    tr["piano"].add(piano.note(n2m(nn) + 12, 0.75, dur=0.9, rng=rng, rel=0.3), T(4, st), p=-0.1)
G.steps(tr["snare"], lambda v: stick.hit(v, rng), T(4), S16, "....x.......x.x.", hs, swing=SW)
G.steps(tr["hat"], lambda v: hh.hit(v, rng), T(4), S16, "x...x...x...x...", hh_h, p=0.3, vscale=0.7)
for st, nn in ((2, "D5"), (10, "C5")):
    tr["rhodes"].add(rhodes.note(n2m(nn), 0.5, dur=0.5, rng=rng, rel=0.2), T(4, st), 1.2, p=-0.25)
tr["cym"].add(revc, T(5) - revlen, 0.7)

# bar 5 (8-10) Security: open fifths in the horns, the LOCK on beat 3 (9.0): the band shuts with it
hit(T(5), ["D3", "G3", "D4"], 0.9, cr=True, g=0.9)
drums(5, "X..x..x.X.....x.", sn="....X.......X...", hat="XoxoXox.XoxoXox."); bass(5, RIFF_A, only=(0, 3, 6, 7)); congas(5, "o.xo.xX.....X.xo"); shaker(5)
hit(T(5, 8), ["D3", "G3", "D4"], 1.0, cr=False, dur=0.1)
tr["bell"].add(claves.hit(0.9, rng), T(5, 8), 1.4, p=0.2)
bass(5, RIFF_A, only=(10, 11, 14, 15))
horns(T(5, 3) + SW * S16, ["D5", "G4", "D3"], 0.8); horns(T(5, 6), ["D5", "G4", "D3"], 0.85)

# bar 6 (10-12) QA: everything twice. Double hits 10.5+10.75 and a sixteenth run 11.0-11.375, landing on 12.0
hit(T(6), GM7, 0.85, cr=False, g=0.8)
drums(6, "X.......X.......", sn="................", gh="................", hat="X.x.....X.x.....", openhat=False); shaker(6)
for st in (4, 6):
    hit(T(6, st), C9, 0.95, low="C2", cr=False, dur=0.09)
    tr["clap"].add(K.clap(rng, 0.9), T(6, st))
for k, st in enumerate((8, 9, 10, 11)):
    tr["snare"].add(snare.hit(0.7 + 0.08 * k, rng), T(6, st)); tr["bass"].add(estac.note(n2m(("G1", "A#1", "C2", "D2")[k]), 0.85, dur=0.1, rng=rng), T(6, st))
    horns(T(6, st), [("G4", "A#4", "C5", "D5")[k], None, ("G3", "A#3", "C4", "D4")[k]], 0.8 + 0.04 * k, dur=0.09)
for st in (12, 14):
    hit(T(6, st), GM9, 0.95, cr=False, dur=0.09); tr["clap"].add(K.clap(rng, 0.9), T(6, st))

# bar 7 (12-14) Test writer: quick threes (eighth-note triplets) on marimba and agogo over the groove
hit(T(7), GM9, 0.95, cr=True)
drums(7, "a", hat="X.x.X.x.X.x.X.x.", openhat=False); bass(7, RIFF_B); shaker(7)
TRIP = BEAT / 3
tn = ["G4", "A#4", "D5", "G5", "D5", "A#4", "A4", "C5", "E5", "A5", "E5", "C5"]
for k in range(12):
    t = T(7) + k * TRIP
    tr["mar"].add(mar.note(n2m(tn[k]), 0.6 + (0.2 if k % 3 == 0 else 0), rng=rng), hc.t(t), p=0.3)
    tr["bell"].add(agogo.hit(0.5 + (0.3 if k % 3 == 0 else 0), rng), hc.t(t), 0.7, p=-0.35)

# bar 8 (14-16) Release: the groove thins, one held chord swells and STOPS at 15.5. Half a beat of air: it waits.
tr["kick"].add(kick.hit(0.9, rng), T(8)); tr["cym"].add(crash.hit(0.6, rng), T(8), 0.6)
bass(8, [(0, "D2", 0.9, 11.5, 0)])
G.steps(tr["hat"], lambda v: hh.hit(v, rng), T(8), S16, "x.x.x.x.x.xx", hh_h, p=0.3)
sw = np.zeros((int(1.5 * S.SR) + 4800, 2), np.float32)
for nn, i, p in (("C5", tpts, -0.3), ("F#4", tpts, 0.05), ("D3", tbns, 0.3), ("A3", tbns, 0.15)):
    y = i.note(n2m(nn), 0.8, dur=1.5, attack=0.4, rel=0.02, rng=rng); sw[:len(y)] += S.pan(y, p)[: len(sw)]
sw = G.auto(sw, [(0, -14), (1.45, 0), (1.5, 0)])
tr["horns"].add(sw, T(8), 1.0)
for m in D7s9:
    tr["rhodes"].add(rhodes.note(n2m(m), 0.7, dur=1.5, rng=rng, rel=0.02), T(8), p=-0.25)
G.steps(tr["snare"], lambda v: snare.hit(v, rng), T(8), S16, "........ooxxxXXA"[:12], hs)
tr["fxn"].add(G.noise_riser(1.5, 600, 9000, seed=3), T(8), 1.0)

# bar 9 (16-18) Handoff: the fullest bar, everyone in
hit(T(9), GM9, 1.0); tr["sub"].add(G.sub_drop(90, 49, 0.9), T(9), 1.0)
tr["piano"].add(piano.note(n2m("G2"), 0.95, dur=1.5, rng=rng), T(9)); tr["piano"].add(piano.note(n2m("G3"), 0.9, dur=1.5, rng=rng), T(9))
drums(9, "b"); bass(9, RIFF_B); congas(9); shaker(9); comp(9); chicka(9); hline(9, HL_A)
fill(9, 14, "snare")

# bars 10-13 (18-26) the run: all of them on one thread. Horn riff, cowbell on every beat, building through bar 13
for bar, riff, hl, k in ((10, RIFF_A, HL_A, "a"), (11, RIFF_C, HL_B, "b"), (12, RIFF_A, HL_A, "a"), (13, RIFF_B, HL_C, "four")):
    vs = 0.92 + 0.03 * (bar - 10)
    if bar != 13:
        hit(T(bar), GM9 if riff is not RIFF_C else C13, 0.9, low="G1" if riff is not RIFF_C else "C2", cr=(bar == 10 or bar == 12), g=0.85)
    drums(bar, k, vs=vs, sn=SNARE if bar != 13 else "....X.......X.X.")
    bass(bar, riff, vs); congas(bar, vs=vs); shaker(bar)
    comp(bar, ((3, GM7), (6, GM7), (10, C9), (13, C9)) if riff is not RIFF_C else ((3, C9), (6, C9), (10, C13), (13, C13)), vs)
    chicka(bar, vs=vs); hline(bar, hl, vs)
    G.steps(tr["bell"], lambda v: cowbell.hit(v, rng), T(bar), S16, "X...x...X...x...", hc, p=0.25, vscale=vs)
    if bar >= 12:
        G.steps(tr["clap"], lambda v: K.clap(rng, v), T(bar), S16, "....X.......X...", hs, gain=0.8)
    if bar in (10, 12):
        fill(bar, 14, "snare")
fill(11, 10, "toms")
for k in range(8):          # the last second: sixteenths on snare and toms, rising, into the wall
    t = T(13, 8 + k)
    tr["snare"].add(snare.hit(0.6 + 0.05 * k, rng), t, 0.9); tr["tom"].add((htom if k < 4 else ltom).hit(0.7 + 0.04 * k, rng), t, 0.7, p=-0.25 if k < 4 else 0.25)
tr["fxn"].add(G.noise_riser(3.9, 400, 11000, seed=4, curve=2.2), T(12) + 0.1, 1.4)

# bar 14 (26-28) "And you?": DEAD STOP at 26.0. Nothing until the pick-up at 27.5
STOP = 26.0
for name in tr:
    tr[name].cut(STOP - 0.002, 27.5 - 0.002)
t = 27.5
for k, (d, v) in enumerate(((snare, 0.75), (snare, 0.8), (htom, 0.9), (ltom, 1.0))):
    (tr["snare"] if d is snare else tr["tom"]).add(d.hit(v, rng), t + k * S16, p=0 if d is snare else (-0.25 if d is htom else 0.25))
for k, nn in enumerate(("D2", "E2", "F2", "F#2")):
    tr["bass"].add(estac.note(n2m(nn), 0.85 + 0.03 * k, dur=0.1, rng=rng), t + k * S16)

# bars 15 (28-30) "You get the good part": the groove is back, the horns climb to the button
hit(T(15), GM9, 1.0); tr["sub"].add(G.sub_drop(90, 49, 0.9), T(15), 0.9)
drums(15, "four", sn="....X.......X.XX", hat="XxXxXxXxXxXxXxXx", openhat=False); bass(15, RIFF_B); congas(15); shaker(15); comp(15); chicka(15)
G.steps(tr["bell"], lambda v: cowbell.hit(v, rng), T(15), S16, "X...x...X...x...", hc, p=0.25)
G.steps(tr["clap"], lambda v: K.clap(rng, v), T(15), S16, "....X.......X...", hs, gain=0.9)
hline(15, [(0, "G4", 1, 0.85), (2, "A#4", 1, 0.85), (3, "C5", 1, 0.85), (6, "D5", 1, 0.9), (7, "F5", 1, 0.9), (10, "G5", 1, 0.95), (11, "A5", 1, 0.95), (12, "A#5", 1, 0.95), (14, "C6", 1.5, 1.0)], 1.0)
tr["fxn"].add(G.noise_riser(1.9, 800, 12000, seed=5), T(15) + 0.1, 1.0)
tr["cym"].add(revc, T(16) - revlen, 1.0)

# ---- film4x: the press at 30.0 starts two more bars (the crowd of new agents), in bright G major; the big chord is now at 34.0 ----
GMAJ = ["G3", "B3", "D4", "A4"]; G69 = ["B3", "E4", "A4"]; CG = ["C4", "E4", "G4"]; CADD = ["D4", "E4", "G4"]; DMAJ = ["F#4", "A4", "D5"]
RIFF_M1 = [(0, "G1", 0.95, 2.2, 0), (3, "G1", 0.8, 0.8, 1), (6, "E1", 0.7, 0.8, 1), (7, "G1", 0.9, 1.6, 0), (10, "B1", 0.8, 0.8, 1), (11, "D2", 0.85, 0.9, 1), (14, "E2", 0.8, 0.8, 1), (15, "G2", 0.8, 0.8, 1)]
RIFF_M2 = [(0, "C2", 0.95, 2.2, 0), (3, "C2", 0.8, 0.8, 1), (4, "E2", 0.8, 0.8, 1), (6, "G2", 0.85, 1.5, 0), (8, "D2", 0.95, 1.6, 0), (10, "D2", 0.8, 0.8, 1), (11, "E2", 0.85, 0.8, 1), (12, "F#2", 0.9, 0.8, 1), (13, "A2", 0.9, 0.8, 1), (14, "D2", 0.95, 1.6, 0)]
HLM_A = [(0, "B4", 1, .9), (2, "D5", 1, .85), (3, "E5", 1, .9), (6, "G5", 3.5, .95), (11, "A5", 1, .9), (12, "G5", 1, .85), (14, "E5", 1.5, .9)]
HLM_B = [(0, "E5", 1, .9), (2, "G5", 1, .9), (3, "A5", 1, .9), (6, "G5", 1.5, .9), (8, "A5", 1, .95), (10, "B5", 1, .95), (11, "A5", 1, .95), (12, "B5", 1, 1.0), (14, "D6", 1.8, 1.0)]
# bar 16 (30.0-32.0): THE PRESS is a band hit, and the groove goes straight on, major now
hit(T(16), GMAJ, 1.0); tr["sub"].add(G.sub_drop(95, 49, 1.2), T(16), 1.0); tr["clap"].add(K.clap(rng, 1.0, n=6), T(16)); tr["cym"].add(K.drum("sw_splash").hit(0.9, rng), T(16) + 0.01, 0.8, p=0.3)
drums(16, "four", sn="....X.......X.XX", hat="XxXxXxXxXxXxXxXx", openhat=False); bass(16, RIFF_M1); congas(16); shaker(16); comp(16, ((3, G69), (6, G69), (10, CG), (13, CG))); chicka(16)
G.steps(tr["bell"], lambda v: cowbell.hit(v, rng), T(16), S16, "X...x...X...x...", hc, p=0.25)
G.steps(tr["clap"], lambda v: K.clap(rng, v), T(16), S16, "....X.......X...", hs, gain=0.9)
hline(16, HLM_A, 1.0)
# bar 17 (32.0-34.0): C, then D: the climb. Snare run, riser, horns to the top
hit(T(17), CADD, 1.0, low="C2"); hit(T(17, 8), DMAJ, 1.0, low="D2", cr=False)
drums(17, "four", sn="....X.......X...", hat="XxXxXxXxXxXxXxXx", openhat=False); bass(17, RIFF_M2); congas(17); shaker(17); comp(17, ((3, CADD), (6, CADD), (10, DMAJ), (13, DMAJ))); chicka(17)
G.steps(tr["bell"], lambda v: cowbell.hit(v, rng), T(17), S16, "X...x...X...x...", hc, p=0.25)
G.steps(tr["clap"], lambda v: K.clap(rng, v), T(17), S16, "....X.......X...", hs, gain=0.9)
hline(17, HLM_B, 1.0)
for k in range(8):
    tr["snare"].add(snare.hit(0.6 + 0.05 * k, rng), T(17, 8 + k), 0.85); tr["tom"].add((htom if k < 4 else ltom).hit(0.7 + 0.04 * k, rng), T(17, 8 + k), 0.6, p=-0.25 if k < 4 else 0.25)
tr["fxn"].add(G.noise_riser(1.9, 800, 12000, seed=6), T(17) + 0.1, 1.0)
tr["cym"].add(revc, T(18) - revlen, 1.0)

# bar 18 (34.0): THE END CARD. One big bright G major chord, rings out to 37.5
t = T(18)
tr["kick"].add(kick.hit(1.0, rng), t); tr["snare"].add(rim.hit(1.0, rng), t); tr["cym"].add(crash.hit(1.0, rng), t, 1.2, p=-0.2); tr["cym"].add(K.drum("sw_splash").hit(0.9, rng), t + 0.01, 0.8, p=0.3)
tr["tom"].add(ltom.hit(1.0, rng), t, p=0.25); tr["sub"].add(G.sub_drop(95, 49, 1.6), t, 1.0); tr["clap"].add(K.clap(rng, 1.0, n=6), t)
tr["bass"].add(ebass.note(n2m("G1"), 1.0, dur=1.5, rng=rng, rel=0.4), t)
for nn, i, p in (("D6", tpts, -0.3), ("B5", tpts, 0.05), ("G4", tbns, 0.3), ("G3", tbns, 0.1)):
    tr["horns"].add(i.note(n2m(nn), 0.9, dur=1.3, attack=0.01, rel=0.4, rng=rng), t, 1.0, p=p)
for m in ("G3", "B3", "D4", "A4", "B4"):
    tr["rhodes"].add(rhodes.note(n2m(m), 0.9, dur=1.6, rng=rng, rel=0.3), t, 1.2, p=-0.25)
for m in ("G2", "G3", "D4", "B4", "D5", "G5"):
    tr["piano"].add(piano.note(n2m(m), 0.9, dur=1.8, rng=rng, rel=0.4), t)
for k, nn in enumerate(("G6", "D6", "B6")):
    tr["glock"].add(glock.note(n2m(nn), 0.6, rng=rng), t + 0.125 * k)
tr["bell"].add(tri.hit(0.8, rng), t, 1.2, p=0.3)
G.steps(tr["conga"], lambda v: conga.hit(v, rng), t + 0.5, S16, "x.xx.x..o...", hc, p=-0.4)

stems = M.render(bus_thr=-12, bus_ratio=2.0)
ARC = [(0, -0.8), (15.9, -0.8), (16.0, 0.3), (17.9, 0.3), (18.0, 0.0), (24.0, 0.8), (26.0, 1.2), (27.9, 0.8), (28.0, 1.2), (29.9, 1.2), (30.0, 1.8), (37.5, 1.8)]
stems = {k: G.auto(v, ARC) for k, v in stems.items()}
f = int(1.2 * S.SR)
for s in stems:
    stems[s][-f:] *= np.linspace(1, 0, f)[:, None]
if __name__ == "__main__":
    S.save_stems(stems, "film4x", target_lufs=-15.0, silences=[(26.03, 27.49)], crest_db=9.0, air_db=2.5)
    json.dump(dict(silences=[[26.04, 27.49]]), open("film4x/mixcfg.json", "w"))
