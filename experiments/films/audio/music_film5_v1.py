"""Film 5 "I'm a bug". 90 BPM, swung, pizzicato and low reeds: sneaky, dry, with dead stops for the jokes.
The plan (in beats, 1 beat = 0.6667 s = 40 frames) is in film5/timing.json so it can follow the voice edit. Original piece."""
import json, os
import numpy as np
import synth as S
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
    """swing: the off-eighth sits at 0.62 of the beat."""
    b = np.floor(beat); fr = beat - b
    if abs(fr - 0.5) < 1e-6:
        fr = 0.62
    return (b + fr) * BEAT


M = S.Mix(DUR, room=dict(rt=0.55, pre=0.006, bright=7000, seed=3, size=0.6), hall=dict(rt=1.5, pre=0.02, bright=5000, seed=5, size=1.1))
tr = {}
tr["bass"] = M.track("bass", "low", room=0.1, gain=db(-4.0), fx=lambda y: S.eq(y, ("hp", 40), ("pk", 800, 1.0, 3), ("pk", 2200, 1.0, 3), ("lp", 7000)))
tr["pizz"] = M.track("pizz", "music", room=0.22, hall=0.06, gain=db(-4.5), fx=lambda y: S.eq(y, ("hp", 100), ("pk", 2500, 1.0, 3), ("hs", 6000, 0.7, 3)))
tr["reed"] = M.track("reed", "music", room=0.2, hall=0.08, gain=db(-6.0), fx=lambda y: S.eq(y, ("hp", 60), ("pk", 2000, 1.0, 2)))
tr["wood"] = M.track("wood", "perc", room=0.2, gain=db(-8.0), fx=lambda y: S.eq(y, ("hp", 250)))
tr["mal"] = M.track("mal", "music", room=0.2, hall=0.08, gain=db(-6.0), fx=lambda y: S.eq(y, ("hp", 200), ("hs", 4000, 0.7, 2)))
tr["trem"] = M.track("trem", "music", room=0.1, hall=0.2, gain=db(-17.0), fx=lambda y: S.eq(y, ("hp", 120), ("lp", 9000)))
tr["harp"] = M.track("harp", "music", room=0.1, hall=0.2, gain=db(-7.0), fx=lambda y: S.eq(y, ("hp", 150), ("hs", 5000, 0.7, 3)))
tr["low"] = M.track("low", "low", room=0.1, hall=0.1, gain=db(-8.0), fx=lambda y: S.eq(y, ("hp", 30), ("lp", 3000)))
tr["perc"] = M.track("perc", "perc", room=0.15, gain=db(-8.0), fx=lambda y: S.eq(y, ("hp", 300)))
tr["glock"] = M.track("glock", "music", room=0.1, hall=0.3, gain=db(-16.0), fx=lambda y: S.eq(y, ("hp", 800)))

bassp, cpizz, vapizz, vpizz, clar, bsn, xyl, harp, glock, vtrem, ctrem, mar = (S.inst(x) for x in (
    "bass_pizz", "cello_pizz", "viola_pizz", "violin_pizz", "clar_stac", "bsn_stac", "xylo", "harp", "glock", "violin_trem", "cello_trem", "marimba"))
P = S.perc; V1 = "VSCO 1 Percussion/"
logh = S.tuned(P("Percussion/LogDrumHi_MedM_v*_rr*_Sum.wav")); logl = S.tuned(P("Percussion/LogDrumLo_MedM_v*_rr*_Sum.wav")); wclick = S.tuned(P(V1 + "varWood/wood_click*.wav"))
tri = P("Percussion/Triangle3-Hit_v1_rr*_Sum.wav"); shk = P(V1 + "varWood/Camo's Shaker/shake*.wav"); bd = P(V1 + "drums/bass/bdrum_mp*.wav") + P(V1 + "drums/bass/bdrum_muted_mf*.wav")
vslap = P(V1 + "varWood/vibraslap1.wav"); clv = S.tuned(P("Percussion/Claves1_Hit_v2_rr*_Sum.wav")); guiro = P("Percussion/Guiro-Hit_v1_rr*_Sum.wav")
sn_click = P(V1 + "drums/snare/drum1/snare1_click*.wav"); cym_pp = P("Percussion/susCymb1-hit_pp_rr*.wav")
hb = Human(1, .006, .006, .06); hp = Human(2, .007, .002, .07); hw = Human(3, .005, 0, .08); hr = Human(4, .008, .004, .06)


def pick(lst):
    return lst[int(rng.integers(0, len(lst)))]


def bnote(beat, nn, v=0.75, dur=0.4):
    tr["bass"].add(bassp.note(n2m(nn), hb.v(v), dur=dur, rel=0.1, rng=rng, maxlen=1.5), hb.t(T(beat)))


def pz(beat, nn, v=0.6, ins=None, p=0.2, g=1.0):
    tr["pizz"].add((ins or vapizz).note(n2m(nn), hp.v(v), rng=rng), hp.t(T(beat)), g, p=p)


def chord_pz(beat, notes, v=0.6, g=1.0):
    for j, nn in enumerate(notes):
        ins = cpizz if n2m(nn) < 55 else (vapizz if n2m(nn) < 67 else vpizz)
        tr["pizz"].add(ins.note(n2m(nn), hp.v(v), rng=rng), hp.t(T(beat)) + 0.004 * j, g, p=-0.3 + 0.6 * j / max(len(notes) - 1, 1))


def wood(beat, src, v=0.6, p=0.3):
    tr["wood"].add(pick(src)[: int(0.3 * S.SR)], hw.t(T(beat)), hw.v(v), p=p)


def reed(beat, ins, nn, v=0.7, dur=0.2, p=-0.2, g=1.0):
    tr["reed"].add(ins.note(n2m(nn), hr.v(v), dur=dur, rel=0.06, rng=rng), hr.t(T(beat)), g, p=p)


# the sneaking bass: B minor, creeping by semitones; two-bar pattern (8 beats), each note short and dry
WALK = ["B1", "D2", "F#2", "F2", "E2", "G2", "A#1", "B1"]
WALK2 = ["B1", "D2", "E2", "F2", "F#2", "A2", "G2", "F#2"]
STAB = [("D4", "F#4"), ("B3", "F#4"), ("C#4", "E4"), ("B3", "D4")]


def tiptoe(b0, b1, variant=0, lvl=1.0):
    walk = WALK if variant % 2 == 0 else WALK2
    n = 0; b = b0
    while b < b1 - 1e-6:
        if float(b).is_integer():
            i = int(b - np.ceil(b0)) % 8
            bnote(b, walk[i], 0.72 * lvl, 0.32)
            if i % 2 == 1:
                wood(b, logh if i % 4 == 1 else logl, 0.5 * lvl)
            # swung off-beat answers, very light
            if b + 0.5 < b1 and i in (1, 3, 5, 6):
                a, c = STAB[(i // 2) % 4]
                pz(b + 0.5, a, 0.45 * lvl, p=0.3); pz(b + 0.5, c, 0.4 * lvl, ins=vpizz, p=0.4)
            if variant >= 1 and i in (2, 6) and b + 0.5 < b1:
                wood(b + 0.5, wclick, 0.35 * lvl, p=-0.3)
            if variant >= 2 and b + 0.5 < b1:      # eighth-note bass: more hurried
                bnote(b + 0.5, walk[i], 0.5 * lvl, 0.2)
        b += 0.5
    # the stop: one dry tick on the cut
    tr["wood"].add(pick(clv)[: int(0.15 * S.SR)], T(b1), 0.5, p=0.0)


def hide(b0, b1):
    """the bug hides: everything an octave or two up, tiny."""
    notes = ["B4", "D5", "F#5", "F5", "E5", "G5", "A#4", "B4"]
    b = np.ceil(b0)
    while b < b1 - 1e-6:
        i = int(b - np.ceil(b0)) % 8
        pz(b, notes[i], 0.38, ins=vpizz, p=0.25, g=0.8)
        if i % 2 == 1:
            tr["perc"].add(pick(tri)[: int(0.5 * S.SR)], T(b), 0.22, p=-0.3)
        if i in (2, 5) and b + 0.5 < b1:
            pz(b + 0.5, notes[(i + 2) % 8], 0.3, ins=vpizz, p=0.35, g=0.7)
        if i % 4 == 0:
            bnote(b, "B2", 0.35, 0.2)
        b += 1
    tr["wood"].add(pick(clv)[: int(0.15 * S.SR)], T(b1), 0.35)


def suspense(b0, b1):
    """something is coming: low pedal, tremolo swelling, a ticking that tightens."""
    t0, t1 = T(b0), T(b1)
    for j, (ins, nn, p) in enumerate(((ctrem, "B2", -0.2), (vtrem, "F#4", 0.2), (vtrem, "C5", 0.3))):
        y = ins.note(n2m(nn), 0.5, dur=t1 - t0, rel=0.03, attack=(t1 - t0) * 0.8, maxlen=t1 - t0 + 0.2)
        tr["trem"].add(y, t0, 0.8 if j < 2 else 0.55, p=p)
    b = b0
    while b < b1 - 1e-6:
        u = (b - b0) / (b1 - b0)
        bnote(b, "B1", 0.5 + 0.3 * u, 0.3)
        wood(b, wclick, 0.3 + 0.4 * u, p=0.3)
        if u > 0.4:
            wood(b + 0.5, wclick, 0.25 + 0.3 * u, p=-0.3)
        b += 1
    tr["low"].add(pick(bd)[: int(0.8 * S.SR)], t1, 0.6); tr["wood"].add(pick(clv)[: int(0.15 * S.SR)], t1, 0.5)


def chase(b0, b1):
    """double time: the walk in eighths, snare clicks, rising by a semitone every two beats, crescendo."""
    b = b0; k = 0
    base = n2m("B1")
    while b < b1 - 1e-6:
        u = (b - b0) / (b1 - b0)
        up = int((b - b0) // 2)                       # creep up chromatically
        seq = [0, 3, 7, 6]
        m = base + up + seq[k % 4]
        tr["bass"].add(bassp.note(m, hb.v(0.65 + 0.3 * u), dur=0.2, rel=0.06, rng=rng), hb.t(T(b)))
        if k % 2 == 0:
            for j, iv in enumerate((12 + 3, 12 + 7)):
                tr["pizz"].add(vapizz.note(m + iv + 12, hp.v(0.45 + 0.3 * u), rng=rng), hp.t(T(b)), 0.9, p=0.25 + 0.1 * j)
        else:
            tr["perc"].add(pick(sn_click)[: int(0.2 * S.SR)], hw.t(T(b)), 0.4 + 0.4 * u, p=-0.2)
        tr["perc"].add(shk[k % len(shk)][: int(0.1 * S.SR)], hw.t(T(b)), 0.3 + 0.3 * u, p=0.35)
        if k % 4 == 2:
            tr["mal"].add(xyl.note(m + 36, 0.5 + 0.3 * u, rng=rng), hp.t(T(b)), 0.7, p=-0.3)
        b += 0.5; k += 1
    t0, t1 = T(b0), T(b1)
    y = vtrem.note(n2m("F#4"), 0.6, dur=t1 - t0, rel=0.03, attack=(t1 - t0) * 0.9, maxlen=t1 - t0 + 0.2)
    tr["trem"].add(y, t0, 0.8, p=0.2)
    y = ctrem.note(n2m("B2"), 0.6, dur=t1 - t0, rel=0.03, attack=(t1 - t0) * 0.9, maxlen=t1 - t0 + 0.2)
    tr["trem"].add(y, t0, 0.8, p=-0.2)


def lick(kind, b):
    if kind == "open":            # bom ... bom-bom, and a wooden knock: here is the bug
        bnote(b, "B1", 0.8, 0.3); bnote(b + 1, "F#2", 0.7, 0.25); bnote(b + 1.5, "B1", 0.8, 0.3)
        chord_pz(b + 1.5, ("D4", "F#4"), 0.5); wood(b + 1, logh, 0.5)
    elif kind == "clar_answer":   # a small shrug
        for i, (db_, nn) in enumerate(((0, "F#4"), (0.5, "D4"), (1, "B3"))):
            reed(b + db_, clar, nn, 0.6 - 0.05 * i, 0.16, p=0.25)
        bnote(b + 1, "B1", 0.6, 0.3)
    elif kind == "bsn_blip":      # one smug low note
        reed(b, bsn, "B1", 0.8, 0.28); reed(b + 0.5, bsn, "F#2", 0.6, 0.14); wood(b + 0.5, logl, 0.4)
    elif kind == "plink":
        pz(b, "F#6", 0.55, ins=vpizz, p=0.2); tr["perc"].add(pick(tri)[: int(0.8 * S.SR)], T(b), 0.25, p=-0.2)
    elif kind == "lens":          # caught in the glass: a cold little cluster and a shiver
        for nn in ("B5", "C6", "F#6"):
            tr["glock"].add(glock.note(n2m(nn), 0.5, maxlen=2.5), T(b) + rng.uniform(0, 0.01), 1.0, p=0.2)
        y = vtrem.note(n2m("C5"), 0.5, dur=1.0, rel=0.3, attack=0.05, maxlen=1.5); tr["trem"].add(y, T(b), 0.6, p=0.2)
        bnote(b, "C2", 0.7, 0.4)
    elif kind == "bsn_fall":      # the bug's heart sinking
        for i, nn in enumerate(("F#2", "F2", "E2", "B1")):
            reed(b + 0.5 * i, bsn, nn, 0.7 - 0.04 * i, 0.2 if i < 3 else 0.4)
        wood(b + 1.5, logl, 0.5)
    elif kind == "sting":         # they check small screens
        chord_pz(b, ("B2", "F3", "B3", "F4", "B4"), 0.85)
        tr["low"].add(pick(bd)[: int(0.8 * S.SR)], T(b), 0.8)
        y = vtrem.note(n2m("F5"), 0.55, dur=0.9, rel=0.3, attack=0.02, maxlen=1.4); tr["trem"].add(y, T(b), 0.6, p=0.25)
    elif kind == "sweep":         # swept away: a run up to nothing, and a thump
        scale = ["B3", "C#4", "D4", "E4", "F#4", "G4", "A4", "B4", "C#5", "D5", "E5", "F#5", "G5", "A5", "B5", "D6", "F#6", "B6"]
        for i, nn in enumerate(scale):
            t = T(b) - 0.55 + 0.03 * i
            tr["harp"].add(harp.note(n2m(nn), 0.5 + 0.02 * i, maxlen=1.2), t, 1.0, p=-0.4 + 0.8 * i / len(scale))
            if i % 2 == 0:
                tr["mal"].add(xyl.note(n2m(nn) + 12, 0.5 + 0.02 * i, rng=rng), t, 0.6, p=0.3)
        tr["low"].add(P(V1 + "drums/bass/bdrum_f*.wav")[0][: int(1.2 * S.SR)], T(b), 0.9)
        tr["perc"].add(vslap[0][: int(1.0 * S.SR)], T(b) + 0.02, 0.35, p=0.3)
        chord_pz(b, ("B2", "F#3", "B3"), 0.9)
    elif kind == "button":        # gone. One clean D major pluck and a bell: the room is tidy again
        chord_pz(b, ("D3", "A3", "D4", "F#4", "A4", "D5"), 0.7, g=1.1); bnote(b, "D2", 0.8, 0.8)
        tr["glock"].add(glock.note(n2m("D6"), 0.5, maxlen=3), T(b) + 0.01, 1.0, p=0.2); tr["glock"].add(glock.note(n2m("A6"), 0.4, maxlen=3), T(b) + 0.14, 0.8, p=-0.2)
        for j, nn in enumerate(("D4", "F#4", "A4", "D5")):
            tr["harp"].add(harp.note(n2m(nn), 0.5, maxlen=4), T(b) + 0.02 + 0.03 * j, 0.9, p=-0.2 + 0.15 * j)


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
# dead stops: every vamp is cut clean at its end (strings damped by the hand), room tail allowed to die naturally
for kind, b0, b1 in PLAN["vamps"]:
    for nm in ("bass", "pizz", "trem", "mal", "reed"):
        t = tr[nm]; s = int((T(b1) + 0.09) * S.SR); f = int(0.05 * S.SR)
        nxt = min([T(x[1]) for x in PLAN["licks"] if T(x[1]) > T(b1) + 0.05] + [T(x[1]) for x in PLAN["vamps"] if T(x[1]) > T(b1) + 0.05] + [DUR])
        e = int((nxt - 0.03) * S.SR)
        if e > s:
            t.buf[s - f:s] *= np.linspace(1, 0, f)[:, None]; t.buf[s:e] = 0


def post(stems):
    n = len(stems["music"])
    stems["music"] = S.width(stems["music"], 0.7); stems["perc"] = S.width(stems["perc"], 0.75); stems["low"] = S.width(stems["low"], 0.0)
    f0 = int((DUR - 1.0) * S.SR); fade = np.ones(n, np.float32); fade[f0:] = np.linspace(1, 0, n - f0) ** 2
    for s in stems:
        stems[s] *= fade[:, None]
    return stems


if __name__ == "__main__":
    stems = M.render(bus_thr=-15, bus_ratio=1.7, post=post)
    S.save_stems(stems, "film5", target_lufs=-17.0, crest_db=12)
    json.dump(dict(duck=0.7), open("film5/mixcfg.json", "w"))
    print("beat", BEAT, "dur", DUR)
