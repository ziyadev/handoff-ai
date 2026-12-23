"""Film 5 "I'm a bug", second version: a small swing band. 90 BPM, C minor, hard swing: upright bass walking, ride and
brushes, finger snaps, piano stabs, muted trumpet, clarinet, trombone. Cheeky, lively, with the same dead stops for the jokes.
The plan (in beats, 1 beat = 0.6667 s = 40 frames) is in film5/timing.json so it can follow the voice edit. Original piece."""
import json, os
import numpy as np
import synth as S, kit as K, groove as G
from synth import n2m, Human, db

BEAT = 60 / 90
PLAN = dict(
    # (kind, start_beat, end_beat)   kinds: tiptoe, hide, suspense, chase
    vamps=[["tiptoe", 5, 10.5], ["tiptoe2", 15, 21.5], ["suspense", 26, 32], ["tiptoe3", 34.5, 38.5], ["hide", 44, 50.5], ["chase", 55, 65.5]],
    # (kind, beat)
    licks=[["open", 0], ["clar_answer", 14], ["bsn_blip", 25], ["plink", 34], ["lens", 38.5], ["bsn_fall", 43], ["sting", 54.5], ["sweep", 65.5], ["button", 71]],
    end_beat=74.0)
if os.path.exists("film5/timing.json"):
    PLAN.update(json.load(open("film5/timing.json")))
DUR = PLAN["end_beat"] * BEAT
rng = np.random.default_rng(55)


def T(beat):
    """swing: the off-eighth sits at 0.66 of the beat (triplet swing)."""
    b = np.floor(beat); fr = beat - b
    if abs(fr - 0.5) < 1e-6:
        fr = 0.66
    return (b + fr) * BEAT



M = S.Mix(DUR, room=dict(rt=0.5, pre=0.006, bright=7500, seed=3, size=0.6), hall=dict(rt=1.4, pre=0.02, bright=5000, seed=5, size=1.1))
tr = {}
tr["bass"] = M.track("bass", "low", room=0.08, gain=db(-7.5), fx=lambda y: S.sat(S.eq(y, ("hp", 38), ("pk", 90, 1.0, 2), ("pk", 800, 1.0, 4), ("pk", 2200, 1.0, 4), ("lp", 7000)) * 1.5, 1.2) / 1.5)
tr["kick"] = M.track("kick", "low", room=0.1, gain=db(0.0), fx=lambda y: S.eq(y, ("hp", 35), ("lp", 5000)))
tr["ride"] = M.track("ride", "perc", room=0.1, gain=db(-8.0), fx=lambda y: S.eq(y, ("hp", 500)))
tr["hat"] = M.track("hat", "perc", room=0.1, gain=db(-5.0), fx=lambda y: S.eq(y, ("hp", 500)))
tr["brush"] = M.track("brush", "perc", room=0.2, gain=db(0.0), fx=lambda y: S.eq(y, ("hp", 150), ("hs", 6000, 0.7, 2)))
tr["snap"] = M.track("snap", "perc", room=0.3, gain=db(-2.0))
tr["tom"] = M.track("tom", "perc", room=0.2, gain=db(-4.0))
tr["wood"] = M.track("wood", "perc", room=0.2, gain=db(-3.0), fx=lambda y: S.eq(y, ("hp", 250)))
tr["perc"] = M.track("perc", "perc", room=0.15, gain=db(-6.0), fx=lambda y: S.eq(y, ("hp", 300)))
tr["piano"] = M.track("piano", "music", room=0.18, hall=0.05, gain=db(2.0), fx=lambda y: S.eq(y, ("hp", 120), ("pk", 350, 1.0, -2), ("pk", 3000, 0.8, 3), ("hs", 7000, 0.7, 3)))
tr["tpt"] = M.track("tpt", "music", room=0.2, hall=0.1, gain=db(-5.0), fx=lambda y: S.eq(y, ("hp", 250), ("pk", 2200, 0.8, 2)))
tr["reed"] = M.track("reed", "music", room=0.2, hall=0.08, gain=db(0.0), fx=lambda y: S.eq(y, ("hp", 120), ("pk", 2000, 1.0, 2)))
tr["bone"] = M.track("bone", "music", room=0.2, hall=0.08, gain=db(-3.0), fx=lambda y: S.eq(y, ("hp", 70), ("pk", 1800, 0.8, 2)))
tr["trem"] = M.track("trem", "music", room=0.1, hall=0.2, gain=db(-17.0), fx=lambda y: S.eq(y, ("hp", 120), ("lp", 9000)))
tr["glock"] = M.track("glock", "music", room=0.1, hall=0.3, gain=db(-16.0), fx=lambda y: S.eq(y, ("hp", 800)))
tr["mal"] = M.track("mal", "music", room=0.2, hall=0.08, gain=db(-5.0), fx=lambda y: S.eq(y, ("hp", 200), ("hs", 4000, 0.7, 2)))

ubass, piano, clar, glock, xyl, vtrem, ctrem = K.inst("ubass"), S.inst("piano"), S.inst("clar_stac"), S.inst("glock"), S.inst("xylo"), S.inst("violin_trem"), S.inst("cello_trem")
tptm, tpt, tbn, tbns, tuba = K.inst("tpt_mute"), K.inst("tpt_stac"), K.inst("tbn_stac"), K.inst("tbn_sus"), K.inst("tuba_stac")
ride, hfoot, brush, ftom, dkick, splash, crash, cowbell, tri_, vibra, claves, hhc = (K.drum(x) for x in (
    "sw_ride", "sw_hh_foot", "br_brush", "sw_tom", "br_kick", "sw_splash", "sw_crash", "cowbell", "triangle", "vibraslap", "claves", "sw_hh_tight"))
P = S.perc; V1 = "VSCO 1 Percussion/"
wclick = S.tuned(P(V1 + "varWood/wood_click*.wav"), pcs=(0, 3, 7))
hb = Human(1, .005, .004, .06); hp = Human(2, .006, .004, .07); hw = Human(3, .004, 0, .08); hr = Human(4, .007, .006, .06)


def pick(lst):
    return lst[int(rng.integers(0, len(lst)))]


def bnote(beat, nn, v=0.8, dur=0.45, g=1.0):
    m = n2m(nn) if isinstance(nn, str) else nn
    tr["bass"].add(ubass.note(m, hb.v(v), dur=dur, rel=0.08, rng=rng, maxlen=1.6), hb.t(T(beat)), g)


def comp(beat, notes, v=0.6, dur=0.12, g=1.0):
    for j, nn in enumerate(notes):
        tr["piano"].add(piano.note(n2m(nn), hp.v(v), dur=dur, rel=0.07, rng=rng), hp.t(T(beat)) + 0.003 * j, g, p=0.1 + 0.08 * j)


def snap(beat, v=0.8, p=-0.3):
    tr["snap"].add(K.snap(rng, hw.v(v)), hw.t(T(beat)), p=p)


def horn(beat, ins, nn, v=0.75, dur=0.15, track="tpt", p=-0.25, g=1.0, attack=0.0, rel=0.06):
    tr[track].add(ins.note(n2m(nn), hr.v(v), dur=dur, rel=rel, attack=attack, rng=rng), hr.t(T(beat)), g, p=p)


def stop_tick(beat, v=0.6):
    tr["wood"].add(claves.hit(v, rng), T(beat), p=0.0); tr["hat"].add(hhc.hit(v, rng), T(beat), 0.8, p=0.25)


# the sneaking walk: C minor, creeping by semitones, two bars (8 beats)
WALK = ["C2", "D#2", "G2", "F#2", "F2", "G#2", "B1", "C2"]
WALK2 = ["C2", "D2", "D#2", "E2", "F2", "F#2", "G2", "B1"]
STAB = [("D#4", "G4", "A4"), ("D4", "F4", "A#4"), ("D#4", "F#4", "A4"), ("B3", "D#4", "G#4")]
RIFF = {1: [(1.66, "G4"), (2.0, "A#4"), (2.66, "C5")], 5: [(5.66, "D#5"), (6.0, "D5"), (6.66, "C5"), (7.0, "G4")]}


def tiptoe(b0, b1, variant=0, lvl=1.0):
    walk = WALK if variant % 2 == 0 else WALK2
    start = np.ceil(b0); b = start
    while b < b1 - 1e-6:
        i = int(b - start) % 8
        bnote(b, walk[i], 0.8 * lvl, 0.42)
        if b + 0.5 < b1 and (i in (3, 7) or (variant >= 2 and i in (1, 5))):      # skip notes: the bass hops into the next beat
            bnote(b + 0.5, walk[i], 0.5 * lvl, 0.12, g=0.8)
        if i % 2 == 1:                                    # 2 and 4: snap and the hi-hat foot
            snap(b, 0.8 * lvl); tr["hat"].add(hfoot.hit(hw.v(0.7 * lvl), rng), hw.t(T(b)), p=0.25)
        tr["brush"].add(brush.hit(hw.v((0.45 if i % 2 == 0 else 0.7) * lvl), rng), hw.t(T(b)), 0.8, p=0.15)
        if variant >= 1:                                  # ride: ding, ding-a-ding
            tr["ride"].add(ride.hit(hw.v(0.7 * lvl), rng), hw.t(T(b)), p=0.3)
            if i % 2 == 1 and b + 0.5 < b1:
                tr["ride"].add(ride.hit(hw.v(0.5 * lvl), rng), hw.t(T(b + 0.5)), p=0.3)
        if b + 0.5 < b1 and i in (0, 2, 4, 6):            # piano answers on the swung off-beats
            comp(b + 0.5, STAB[i // 2], 0.55 * lvl)
        if variant >= 1 and i in RIFF:                    # muted trumpet, a smirk every bar
            for bb, nn in RIFF[i]:
                if start + (b - start) // 8 * 8 + bb < b1 - 0.4:
                    horn(start + (b - start) // 8 * 8 + bb, tptm, nn, 0.7 * lvl, 0.16, p=-0.3)
        if variant >= 2 and i in (2, 6) and b + 0.5 < b1:
            tr["wood"].add(pick(wclick)[: int(0.3 * S.SR)], hw.t(T(b + 0.5)), 0.5 * lvl, p=-0.3)
        b += 1
    stop_tick(b1)


def hide(b0, b1):
    """the bug hides: the same walk two octaves up on the piano, tiny; snaps whispered."""
    notes = ["C5", "D#5", "G5", "F#5", "F5", "G#5", "B4", "C5"]
    b = np.ceil(b0)
    while b < b1 - 1e-6:
        i = int(b - np.ceil(b0)) % 8
        tr["piano"].add(piano.note(n2m(notes[i]) + 12, hp.v(0.4), dur=0.12, rel=0.06, rng=rng), hp.t(T(b)), 0.8, p=0.25)
        if i % 2 == 1:
            snap(b, 0.4); tr["perc"].add(tri_.hit(0.35, rng, dur=0.4), T(b), 0.5, p=0.3)
        if i in (2, 5) and b + 0.5 < b1:
            tr["piano"].add(piano.note(n2m(notes[(i + 2) % 8]) + 12, hp.v(0.3), dur=0.1, rel=0.06, rng=rng), hp.t(T(b + 0.5)), 0.7, p=0.35)
        if i % 4 == 0:
            bnote(b, "C3", 0.4, 0.2, g=0.7)
        tr["brush"].add(brush.hit(hw.v(0.3), rng), hw.t(T(b)), 0.5, p=0.15)
        b += 1
    stop_tick(b1, 0.4)


def suspense(b0, b1):
    """something is coming: a dominant pedal, floor tom swinging and growing, tremolo strings, a trumpet that leans on the wrong note."""
    t0, t1 = T(b0), T(b1)
    for j, (ins, nn, p) in enumerate(((ctrem, "G2", -0.2), (vtrem, "D4", 0.2), (vtrem, "G#4", 0.3))):
        y = ins.note(n2m(nn), 0.5, dur=t1 - t0, rel=0.03, attack=(t1 - t0) * 0.8, maxlen=t1 - t0 + 0.2)
        tr["trem"].add(y, t0, 0.8 if j < 2 else 0.55, p=p)
    b = b0
    while b < b1 - 1e-6:
        u = (b - b0) / (b1 - b0)
        bnote(b, "G1", 0.55 + 0.35 * u, 0.3)
        tr["tom"].add(ftom.hit(0.4 + 0.5 * u, rng), hw.t(T(b)), 0.5 + 0.5 * u, p=0.2)
        tr["ride"].add(ride.hit(0.4 + 0.3 * u, rng), hw.t(T(b)), p=0.3)
        if u > 0.3 and b + 0.5 < b1:
            tr["tom"].add(ftom.hit(0.3 + 0.5 * u, rng), hw.t(T(b + 0.5)), 0.4 + 0.5 * u, p=0.2)
        if int(b - b0) % 2 == 1:
            snap(b, 0.5 + 0.3 * u)
        b += 1
    half = (b0 + b1) / 2
    horn(np.floor(half), tptm, "G#4", 0.6, (t1 - T(np.floor(half))) * 0.95, p=-0.3, attack=0.3, rel=0.03, g=0.3)
    tr["kick"].add(dkick.hit(0.9, rng), t1); stop_tick(b1)


def chase(b0, b1):
    """double time: the bass runs in eighths and climbs a semitone every two beats; ride, snare brush, shouts from the horns."""
    b = b0; k = 0
    base = n2m("C2")
    while b < b1 - 1e-6:
        u = (b - b0) / (b1 - b0)
        up = int((b - b0) // 2)
        m = base + up + [0, 3, 7, 6][k % 4]
        tr["bass"].add(ubass.note(m, hb.v(0.7 + 0.25 * u), dur=0.2, rel=0.05, rng=rng), hb.t(T(b)))
        tr["ride"].add(ride.hit(hw.v((0.75 if k % 2 == 0 else 0.5) + 0.2 * u), rng), hw.t(T(b)), 1.0 + 0.5 * u, p=0.3)
        if k % 2 == 0:
            for j, iv in enumerate((15, 19, 22)):
                tr["piano"].add(piano.note(m + iv + 12, hp.v(0.5 + 0.3 * u), dur=0.1, rel=0.06, rng=rng), hp.t(T(b)), 0.9, p=0.15 + 0.08 * j)
        else:
            tr["brush"].add(brush.hit(hw.v(0.6 + 0.35 * u), rng), hw.t(T(b)), 1.0 + 0.4 * u, p=0.15)
        if k % 4 == 2:
            snap(b, 0.7 + 0.2 * u); tr["hat"].add(hfoot.hit(0.7, rng), T(b), p=0.25)
        if k % 4 == 0:
            tr["kick"].add(dkick.hit(0.55 + 0.3 * u, rng), hw.t(T(b)), 0.7)
        if k % 8 in (3, 4, 6):                           # horn shout, climbing with the bass
            mm = m + 24 + (7 if k % 8 == 4 else 3 if k % 8 == 3 else 10)
            tr["tpt"].add(tpt.note(mm, hr.v(0.65 + 0.3 * u), dur=0.1, rng=rng, rel=0.05), hr.t(T(b)), 0.7 + 0.4 * u, p=-0.3)
            tr["bone"].add(tbn.note(mm - 12, hr.v(0.65 + 0.3 * u), dur=0.1, rng=rng, rel=0.05), hr.t(T(b)), 0.7 + 0.4 * u, p=0.3)
        if k % 4 == 3:
            tr["mal"].add(xyl.note(m + 36, 0.5 + 0.3 * u, rng=rng), hp.t(T(b)), 0.7, p=-0.3)
        b += 0.5; k += 1
    t0, t1 = T(b0), T(b1)
    for ins, nn, p in ((vtrem, "G4", 0.2), (ctrem, "C3", -0.2)):
        y = ins.note(n2m(nn), 0.6, dur=t1 - t0, rel=0.03, attack=(t1 - t0) * 0.9, maxlen=t1 - t0 + 0.2); tr["trem"].add(y, t0, 0.8, p=p)
    for i in range(6):                                   # last beat and a half: a snare-brush run into the sweep
        tr["brush"].add(brush.hit(0.6 + 0.07 * i, rng), t1 - (6 - i) * BEAT / 4, 1.2, p=0.15)


def lick(kind, b):
    if kind == "open":            # bom ... bom-bom, a snap: here is the bug
        bnote(b, "C2", 0.85, 0.35); bnote(b + 1, "G2", 0.75, 0.25); bnote(b + 1.5, "C2", 0.85, 0.35)
        snap(b + 1, 0.8); comp(b + 1.5, ("D#4", "G4", "A4"), 0.55); tr["hat"].add(hfoot.hit(0.7, rng), T(b + 1), p=0.25)
    elif kind == "clar_answer":   # a small shrug
        for i, (db_, nn) in enumerate(((0, "G4"), (0.5, "D#4"), (1, "C4"))):
            tr["reed"].add(clar.note(n2m(nn), hr.v(0.65 - 0.05 * i), dur=0.16, rel=0.06, rng=rng), hr.t(T(b + db_)), p=0.25)
        bnote(b + 1, "C2", 0.65, 0.3); snap(b + 1, 0.6)
    elif kind == "bsn_blip":      # one smug low note from the tuba, a trombone nods
        tr["bone"].add(tuba.note(n2m("C2"), 0.85, dur=0.28, rng=rng, rel=0.08), T(b), 1.1, p=0.0); horn(b + 0.5, tbn, "G2", 0.7, 0.14, track="bone", p=0.3)
        tr["perc"].add(cowbell.hit(0.6, rng), T(b + 0.5), 0.8, p=-0.3)
    elif kind == "plink":
        tr["piano"].add(piano.note(n2m("G6"), 0.6, dur=0.3, rng=rng), T(b), p=0.2); tr["perc"].add(tri_.hit(0.5, rng, dur=0.8), T(b), 0.6, p=-0.2)
    elif kind == "lens":          # caught in the glass: a cold little cluster and a shiver
        for nn in ("C6", "C#6", "G6"):
            tr["glock"].add(glock.note(n2m(nn), 0.5, maxlen=2.5), T(b) + rng.uniform(0, 0.01), 1.0, p=0.2)
        y = vtrem.note(n2m("C#5"), 0.5, dur=1.0, rel=0.3, attack=0.05, maxlen=1.5); tr["trem"].add(y, T(b), 0.6, p=0.2)
        bnote(b, "C#2", 0.75, 0.45)
    elif kind == "bsn_fall":      # the bug's heart sinking: the trombone slumps down the chord
        for i, nn in enumerate(("D#3", "C3", "G#2", "G2")):
            tr["bone"].add((tbn if i < 3 else tbns).note(n2m(nn), 0.75 - 0.04 * i, dur=0.2 if i < 3 else 0.45, rng=rng, rel=0.1, attack=0 if i < 3 else 0.02), hr.t(T(b + 0.5 * i)), p=0.3)
        tr["perc"].add(cowbell.hit(0.5, rng), T(b + 1.5), 0.7, p=-0.3)
    elif kind == "sting":         # they check small screens: the whole band, one bite
        for nn, ins, trk, p in (("F#5", tpt, "tpt", -0.3), ("C5", tpt, "tpt", -0.1), ("G#3", tbn, "bone", 0.3), ("D3", tbn, "bone", 0.15)):
            tr[trk].add(ins.note(n2m(nn), 0.9, dur=0.14, rng=rng, rel=0.06), T(b), 1.0, p=p)
        comp(b, ("D3", "G#3", "C4", "F#4"), 0.85, dur=0.2); bnote(b, "D2", 0.9, 0.3)
        tr["kick"].add(dkick.hit(0.95, rng), T(b)); tr["perc"].add(splash.hit(0.8, rng, dur=0.35), T(b), 0.9, p=0.2)
        y = vtrem.note(n2m("F#5"), 0.55, dur=0.9, rel=0.3, attack=0.02, maxlen=1.4); tr["trem"].add(y, T(b), 0.6, p=0.25)
    elif kind == "sweep":         # swept away: a run up to nothing, and a thump
        scale = ["C4", "D4", "D#4", "F4", "G4", "G#4", "B4", "C5", "D5", "D#5", "F5", "G5", "G#5", "B5", "C6", "D#6", "G6", "C7"]
        for i, nn in enumerate(scale):
            t = T(b) - 0.55 + 0.03 * i
            tr["piano"].add(piano.note(n2m(nn), 0.5 + 0.02 * i, dur=0.2, rng=rng), t, 0.9, p=-0.4 + 0.8 * i / len(scale))
            if i % 2 == 0:
                tr["mal"].add(xyl.note(n2m(nn) + 12, 0.5 + 0.02 * i, rng=rng), t, 0.6, p=0.3)
        tr["kick"].add(dkick.hit(1.0, rng), T(b), 1.2); tr["tom"].add(ftom.hit(1.0, rng), T(b), p=0.2)
        tr["perc"].add(vibra.hit(0.7, rng, dur=1.0), T(b) + 0.02, 0.5, p=0.3); tr["perc"].add(crash.hit(0.7, rng, dur=0.5), T(b), 0.6, p=-0.2)
        bnote(b, "C2", 0.95, 0.5)
        for nn, ins, trk, p in (("C5", tpt, "tpt", -0.3), ("G3", tbn, "bone", 0.3)):
            tr[trk].add(ins.note(n2m(nn), 0.9, dur=0.12, rng=rng, rel=0.06), T(b), 1.0, p=p)
    elif kind == "button":        # gone. The band's last word, in C major: "ba-dap!" The room is tidy again
        for bb, v, notes, bass_ in ((b, 0.9, ("E3", "A3", "D4", "G4", "C5"), "C2"), ):
            comp(bb, notes, v, dur=0.12 if bb < b else 1.2); bnote(bb, bass_, v, 0.15 if bb < b else 0.9)
            for nn, ins, trk, p in ((notes[-1][:-1] + str(int(notes[-1][-1]) + (0 if bb < b else 1)), tpt, "tpt", -0.3), (notes[1], tbn, "bone", 0.3)):
                tr[trk].add(ins.note(n2m(nn), v, dur=0.13, rng=rng, rel=0.06), T(bb), 0.9, p=p)
        snap(b, 0.9); tr["kick"].add(dkick.hit(0.9, rng), T(b)); tr["perc"].add(splash.hit(0.8, rng, dur=0.6), T(b), 0.8, p=0.2)
        tr["glock"].add(glock.note(n2m("E6"), 0.5, maxlen=3), T(b) + 0.01, 1.0, p=0.2); tr["glock"].add(glock.note(n2m("G6"), 0.4, maxlen=3), T(b) + 0.14, 0.8, p=-0.2)


for kind, b0, b1 in PLAN["vamps"]:
    if kind.startswith("tiptoe"):
        tiptoe(b0, b1, variant=int(kind[6:] or 1) - 1, lvl=1.0)
    elif kind == "hide":
        hide(b0, b1)
    elif kind == "suspense":
        suspense(b0, b1)
    elif kind == "chase":
        chase(b0, b1)
for kind, b in PLAN["licks"]:
    lick(kind, b)
# dead stops: every vamp is cut clean at its end (strings damped by the hand, cymbal choked), room tail dies naturally
for kind, b0, b1 in PLAN["vamps"]:
    for nm in ("bass", "piano", "trem", "mal", "reed", "tpt", "bone", "ride", "brush", "tom"):
        t = tr[nm]; s = int((T(b1) + 0.09) * S.SR); f = int(0.05 * S.SR)
        nxt = min([T(x[1]) for x in PLAN["licks"] if T(x[1]) > T(b1) + 0.05] + [T(x[1]) for x in PLAN["vamps"] if T(x[1]) > T(b1) + 0.05] + [DUR])
        if kind == "chase":
            continue                  # the chase runs straight into the sweep
        e = int((nxt - 0.6) * S.SR) if nm == "piano" and any(k == "sweep" and abs(T(x) - nxt) < 0.01 for k, x in PLAN["licks"]) else int((nxt - 0.03) * S.SR)
        if e > s:
            t.buf[s - f:s] *= np.linspace(1, 0, f)[:, None]; t.buf[s:e] = 0


def post(stems):
    n = len(stems["music"])
    stems["music"] = S.width(stems["music"], 0.75); stems["perc"] = S.width(stems["perc"], 0.8); stems["low"] = S.width(stems["low"], 0.0)
    f0 = int((DUR - 1.0) * S.SR); fade = np.ones(n, np.float32); fade[f0:] = np.linspace(1, 0, n - f0) ** 2
    for s in stems:
        stems[s] *= fade[:, None]
    return stems


if __name__ == "__main__":
    stems = M.render(bus_thr=-15, bus_ratio=1.7, post=post)
    S.save_stems(stems, "film5", target_lufs=-16.5, crest_db=10, air_db=0.0)
    json.dump(dict(duck=0.7), open("film5/mixcfg.json", "w"))
    print("beat", BEAT, "dur", DUR)
