"""Film 5b "I'm a bug", fast cut: "Bug Chase". 150 BPM straight, 19 bars = 30.4 s. A minor, lifts to B minor for the chase
(bar 9, 12.8 s) and to C sharp minor for the drop (bar 14, 20.8 s), button in E major on the end card (bar 18, 27.2 s).
Big dry rock kit with floor toms, electric bass riff with octave pops, brass stabs, claps, xylophone + piano hook.
True silence 20.4-20.8. Original piece, played note by note with the CC0 samples in dl/ (see LICENCES.md).
Run from audio/:  .venv/bin/python film5b/music_film5b.py"""
import json, os, sys
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT); os.chdir(ROOT)
import numpy as np
import synth as S, kit as K, groove as G
from synth import Human, db

BAR = 1.6; S16 = 0.1; E8 = 0.2
PLAN = dict(end_hit=33.0, dur=33.6, stop=20.4, drop=20.8)
if os.path.exists("film5b/timing.json"):
    PLAN.update(json.load(open("film5b/timing.json")))
DUR = PLAN["dur"]
rng = np.random.default_rng(5150)
T = lambda bar, s16=0.0: (bar - 1) * BAR + s16 * S16

M = S.Mix(DUR, room=dict(rt=0.45, pre=0.004, bright=8500, seed=13, size=0.6), hall=dict(rt=1.3, pre=0.02, bright=5500, seed=15, size=1.1))
tr = {}
kickbuf = lambda: tr["kick"].buf[: int(DUR * S.SR)]
duck = lambda y, d=3.0: K.duck_by(y, kickbuf(), d, rel=0.09)
tr["kick"] = M.track("kick", "low", room=0.06, gain=db(-3.0), fx=lambda y: S.eq(y, ("hp", 36), ("pk", 65, 1.0, 3), ("pk", 320, 1.2, -4), ("pk", 3800, 1.0, 4)))
tr["bass"] = M.track("bass", "low", room=0.0, gain=db(-1.5), fx=lambda y: duck(S.sat(S.eq(y, ("hp", 40), ("pk", 100, 1.0, 2), ("pk", 800, 1.0, 4), ("pk", 2600, 0.9, 7), ("lp", 7500)) * 2.4, 1.7) / 2.4, 3.0))
tr["sub"] = M.track("sub", "low", room=0, gain=db(-7.0))
tr["snare"] = M.track("snare", "perc", room=0.22, hall=0.04, gain=db(1.5), fx=lambda y: S.eq(G.par_comp(y, mix=0.6), ("hp", 110), ("pk", 200, 1.0, 3), ("hs", 6000, 0.7, 3)))
tr["tom"] = M.track("tom", "perc", room=0.25, gain=db(-0.5), fx=lambda y: S.eq(G.par_comp(y, mix=0.5), ("hp", 60), ("pk", 3500, 0.9, 3)))
tr["hat"] = M.track("hat", "perc", room=0.08, gain=db(-9.0), fx=lambda y: S.eq(y, ("hp", 700)))
tr["cym"] = M.track("cym", "perc", room=0.05, hall=0.12, gain=db(-9.0), fx=lambda y: S.eq(y, ("hp", 350)))
tr["clap"] = M.track("clap", "perc", room=0.3, gain=db(-2.5))
tr["tamb"] = M.track("tamb", "perc", room=0.12, gain=db(-13.0), fx=lambda y: S.eq(y, ("hp", 1500)))
tr["bell"] = M.track("bell", "perc", room=0.2, gain=db(-9.0), fx=lambda y: S.eq(y, ("hp", 400)))
tr["fxn"] = M.track("fxn", "perc", room=0.0, hall=0.2, gain=db(-17.0))
tr["horns"] = M.track("horns", "music", room=0.18, hall=0.1, gain=db(-4.5), fx=lambda y: S.sat(S.eq(y, ("hp", 130), ("pk", 400, 1.0, -2), ("pk", 2600, 0.8, 3)) * 1.6, 1.3) / 1.6)
tr["piano"] = M.track("piano", "music", room=0.12, hall=0.04, gain=db(-4.0), fx=lambda y: S.eq(y, ("hp", 90), ("pk", 350, 1.0, -2), ("pk", 3000, 0.8, 4), ("hs", 7000, 0.7, 3)))
tr["xyl"] = M.track("xyl", "music", room=0.2, hall=0.06, gain=db(-5.0), fx=lambda y: S.eq(y, ("hp", 300), ("hs", 4500, 0.7, 3)))
tr["glock"] = M.track("glock", "music", room=0.1, hall=0.25, gain=db(-9.0), fx=lambda y: S.eq(y, ("hp", 800)))
tr["pizz"] = M.track("pizz", "music", room=0.2, hall=0.05, gain=db(-4.0), fx=lambda y: S.eq(y, ("hp", 150)))

ebass, estac, piano, xylo, glock, vpizz = K.inst("ebass"), K.inst("ebass_stac"), S.inst("piano"), S.inst("xylo"), S.inst("glock"), S.inst("violin_pizz")
tpt, tbn, tpts, tbns, tuba, hrn = K.inst("tpt_stac"), K.inst("tbn_stac"), K.inst("tpt_sus"), K.inst("tbn_sus"), K.inst("tuba_stac"), K.inst("horn_stac")
kick, snare, rim, stick, tomh, toml, crash = (K.drum(x) for x in ("br_kick", "br_snare", "br_rim", "br_stick", "br_tom15", "br_tom18", "br_crash"))
hh, hho, splash, tamb, cowbell, tri, vibra = (K.drum(x) for x in ("sw_hh", "sw_hh_open", "sw_splash", "tamb", "cowbell", "triangle", "vibraslap"))
revc, revlen = G.reverse(crash.hit(0.9, rng), 1.2)
hk = Human(1, jitter=0.0012); hs = Human(2, jitter=0.0018, lag=0.002); hh_h = Human(3, jitter=0.0025, vel_sd=0.08)
hb = Human(4, jitter=0.002); hc = Human(5, jitter=0.004, vel_sd=0.08); hn = Human(7, jitter=0.003, lag=0.003, vel_sd=0.05); hx = Human(8, jitter=0.003, vel_sd=0.06)

# ---------- harmony ----------
CH = {"i": (0, (0, 3, 7)), "iv": (5, (0, 3, 7)), "V": (7, (0, 4, 7, 10)), "VI": (8, (0, 4, 7)), "VII": (10, (0, 4, 7)), "I": (0, (0, 4, 7)), "IV": (5, (0, 4, 7))}
KEY = lambda bar: 57 if bar <= 8 else (59 if bar <= 13 else (61 if bar <= 17 else 64))          # A3, B3, C#4, E4 (major)
HARM = {1: "i i", 2: "i i", 3: "iv V", 4: "i i", 5: "iv V", 6: "i i", 7: "VI VI", 8: "V V", 9: "i i", 10: "iv V", 11: "i i", 12: "iv V", 13: "i V",
        14: "i i", 15: "iv V", 16: "i i", 17: "VII V", 18: "I I", 19: "IV V"}
HOOK_A = [7, 7, 10, 7, 12, None, 10, 7]
HOOK_B = [5, 5, 8, 5, 7, 11, 12, None]


def chord(bar, half):
    off, iv = CH[HARM[bar].split()[half]]
    return KEY(bar) + off, iv


def tones(root, iv, lo, hi):
    pcs = {(root + i) % 12 for i in iv}
    return [m for m in range(lo, hi + 1) if m % 12 in pcs]


# ---------- players ----------
def drums(bar, k, sn, tm="", hat="", vs=1.0, clap="", ohat="", n16=16):
    t0 = T(bar)
    cut = lambda p: p.replace(" ", "")[:n16]
    G.steps(tr["kick"], lambda v: kick.hit(v, rng), t0, S16, cut(k), hk, vscale=vs)
    G.steps(tr["snare"], lambda v: snare.hit(v, rng), t0, S16, cut(sn), hs, vscale=vs)
    for i, ch in enumerate(cut(tm)):                       # toms: upper case = floor tom, lower = rack tom
        if ch in "Xx":
            tr["tom"].add((toml if ch == "X" else tomh).hit(hs.v(0.8 * vs), rng), hs.t(t0 + i * S16), p=0.3 if ch == "X" else -0.2)
    G.steps(tr["hat"], lambda v: hh.hit(v, rng), t0, S16, cut(hat), hh_h, p=0.3, vscale=vs)
    G.steps(tr["hat"], lambda v: hho.hit(v, rng, dur=0.18), t0, S16, cut(ohat), hh_h, p=0.3, vscale=vs)
    G.steps(tr["clap"], lambda v: K.clap(rng, v, n=5), t0, S16, cut(clap), hc, vscale=vs)


def bass(bar, pat, vs=1.0, octave=0, n8=8):
    """pat: 8 offsets from the chord root (None = rest); 12 = the octave pop, played short and bright."""
    for i, o in enumerate(pat[:n8]):
        if o is None:
            continue
        root, _ = chord(bar, i // 4)
        m = root - 24 + o + octave
        while m < 28:
            m += 12
        pop = o >= 10
        y = (estac if pop else ebass).note(m, hb.v((0.95 if pop else 0.85) * vs), dur=0.11 if pop else 0.17, rel=0.04, rng=rng)
        tr["bass"].add(y, hb.t(T(bar, 2 * i)), 1.15 if pop else 1.0)


RIFF = [0, 0, 12, 0, 10, 12, 7, 10]
RUN = [0, 3, 5, 6, 7, 6, 5, 3]
RUN2 = [0, 12, 7, 12, 0, 12, 10, 11]


def hook(bar, notes, ins="xp", vs=1.0, octave=0, n8=8, double=True):
    for i, o in enumerate(notes[:n8]):
        if o is None:
            continue
        m = KEY(bar) + 12 + o + octave; t = T(bar, 2 * i); acc = 1.0 if i in (0, 4) else 0.85
        if "x" in ins:
            tr["xyl"].add(xylo.note(m, hx.v(0.85 * vs * acc), rng=rng, maxlen=0.6), hx.t(t), p=-0.25)
            if double:
                tr["xyl"].add(xylo.note(m + 12, hx.v(0.6 * vs * acc), rng=rng, maxlen=0.5), hx.t(t), 0.6, p=-0.1)
        if "p" in ins:
            for mm, g in ((m, 1.0), (m - 12, 0.8)):
                tr["piano"].add(piano.note(mm, hx.v(0.85 * vs * acc), dur=0.15, rel=0.06, rng=rng), hx.t(t), g, p=0.2)
        if "b" in ins:                                      # brass in octaves: trumpets on top, trombone under
            tr["horns"].add(tpt.note(m, hn.v(0.9 * vs * acc), dur=0.15, rel=0.05, rng=rng), hn.t(t), 1.0, p=-0.3)
            tr["horns"].add(tbn.note(m - 12, hn.v(0.9 * vs * acc), dur=0.15, rel=0.05, rng=rng), hn.t(t), 1.0, p=0.3)
        if "h" in ins:
            tr["horns"].add(hrn.note(m - 12, hn.v(0.85 * vs * acc), dur=0.15, rel=0.05, rng=rng), hn.t(t), 0.9, p=0.1)
        if "z" in ins:
            tr["pizz"].add(vpizz.note(m, hx.v(0.8 * vs * acc), rng=rng, maxlen=0.5), hx.t(t), p=-0.2)
        if "g" in ins:
            tr["glock"].add(glock.note(m + 12, hx.v(0.6 * vs * acc), rng=rng, maxlen=0.8), hx.t(t), p=0.1)


def stab(bar, s16, v=0.9, dur=0.11, long=False, half=None, g=1.0, t=None):
    root, iv = chord(bar, (s16 // 8) if half is None else half)
    t = T(bar, s16) if t is None else t
    hi = tones(root, iv, 70, 81)[-3:]; lo = tones(root, iv, 55, 66)[-2:]
    for k, m in enumerate(hi):
        ins = tpts if long else tpt
        tr["horns"].add(ins.note(m, hn.v(v), dur=dur, rel=0.3 if long else 0.05, attack=0.01 if long else 0, rng=rng), hn.t(t), g, p=-0.35 + 0.2 * k)
    for k, m in enumerate(lo):
        ins = tbns if long else tbn
        tr["horns"].add(ins.note(m, hn.v(v), dur=dur, rel=0.3 if long else 0.05, attack=0.01 if long else 0, rng=rng), hn.t(t), g, p=0.2 + 0.15 * k)
    tr["horns"].add(tuba.note(root - 24 if root - 24 >= 34 else root - 12, hn.v(v), dur=dur + 0.03, rel=0.06, rng=rng), hn.t(t), 0.9 * g, p=0.05)


def skank(bar, vs=0.7, n8=8):
    """piano on every off-beat eighth: the chase lilt."""
    for i in range(1, n8, 2):
        root, iv = chord(bar, i // 4)
        for k, m in enumerate(tones(root, iv, 60, 72)[:3]):
            tr["piano"].add(piano.note(m, hx.v(vs), dur=0.09, rel=0.05, rng=rng), hx.t(T(bar, 2 * i)) + 0.002 * k, 0.8, p=0.3)


def bang(t, v=1.0, sub=True, choke=None):
    tr["kick"].add(kick.hit(v, rng), t); tr["snare"].add(rim.hit(v, rng), t, 0.9)
    tr["cym"].add(crash.hit(v, rng, dur=choke), t, 1.1, p=-0.2); tr["cym"].add(splash.hit(0.9 * v, rng, dur=choke), t + 0.008, 0.7, p=0.3)
    tr["tom"].add(toml.hit(v, rng), t, p=0.3); tr["clap"].add(K.clap(rng, v, n=6), t)
    if sub:
        tr["sub"].add(G.sub_drop(95, 45, 1.0), t, v)


def tambo(bar, pat="x.xxx.xxx.xxx.xx", vs=1.0, n16=16):
    G.steps(tr["tamb"], lambda v: tamb.hit(v, rng), T(bar), S16, pat[:n16], hc, p=-0.35, vscale=vs)


# ---------- the tune ----------
KA = "X.....x.X..x..x."; SN = "....X.......X..."; TA = "..X...x...X.X.x."; HT = "X.x.X.x.X.x.X.x."; CL = "....X.......X..."
# bars 1-6, A minor: in at full tilt on frame 0
bang(T(1), 1.0); stab(1, 0, 1.0, 0.14)
for b in range(1, 7):
    drums(b, KA, SN, TA, HT, clap=CL, ohat="..............x." if b % 2 == 0 else "")
    bass(b, RIFF)
    if b >= 4:
        tambo(b)
stab(1, 6, 0.8); stab(1, 12, 0.85); stab(1, 14, 0.9)
hook(2, HOOK_A); stab(2, 10, 0.85); stab(2, 14, 0.7)
hook(3, HOOK_B); stab(3, 14, 0.9)
tr["cym"].add(crash.hit(0.8, rng), T(4), 0.8, p=0.2)
hook(4, HOOK_A, "xpg"); stab(4, 10, 0.9); stab(4, 12, 0.8); stab(4, 14, 0.9)
hook(5, HOOK_B, "xpg"); stab(5, 0, 0.8); stab(5, 8, 0.85); stab(5, 14, 0.95)
hook(6, HOOK_A, "xpb"); G.steps(tr["tom"], lambda v: toml.hit(v, rng), T(6, 12), S16, "X.XX", hs, p=0.3)
G.steps(tr["bell"], lambda v: cowbell.hit(v, rng), T(4), E8, "x.x.x.x.x.x.x.x.x.x.x.x.", hc, p=0.35, gain=0.6)
# bar 7: the floor drops out: one line is typed (xylophone taps like keys), bar 8: roll and climb into the chase
tr["kick"].add(kick.hit(0.95, rng), T(7)); tr["cym"].add(splash.hit(0.7, rng, dur=0.5), T(7), 0.7, p=0.3)
G.steps(tr["hat"], lambda v: hh.hit(v, rng), T(7), S16, "x.xxx.xxx.xxx.xx", hh_h, p=0.3)
G.steps(tr["snare"], lambda v: stick.hit(v, rng), T(7), S16, "....x..x....x.x.", hs)
bass(7, [0, None, 0, 0, None, 0, 12, 0], 0.85)
for i, ch in enumerate("xxx.xx.xxxx.xxx."):
    if ch == "x":
        tr["xyl"].add(xylo.note(KEY(7) + 24 + (3 if i % 5 == 4 else 0), hx.v(0.5), rng=rng, maxlen=0.2), hx.t(T(7, i)), 0.8, p=-0.3 + 0.04 * i)
for i in range(16):
    u = i / 15
    tr["snare"].add(snare.hit(0.3 + 0.65 * u, rng), hs.t(T(8, i)), 0.5 + 0.5 * u)
    if i % 4 == 0:
        tr["kick"].add(kick.hit(0.8 + 0.2 * u, rng), hk.t(T(8, i)))
        root, iv = chord(8, 0)
        for m, ins, p in ((root + 12 + i // 4, tpt, -0.3), (root + i // 4, tbn, 0.3)):       # brass climbs by semitones on every beat
            tr["horns"].add(ins.note(m, 0.75 + 0.2 * u, dur=0.14, rel=0.05, rng=rng), hn.t(T(8, i)), 1.0, p=p)
        tr["horns"].add(ins.note(m, 0.7 + 0.2 * u, dur=0.1, rel=0.05, rng=rng), hn.t(T(8, i + 2)), 0.8, p=p)
    if i >= 12:
        tr["tom"].add((tomh if i < 14 else toml).hit(0.9, rng), hs.t(T(8, i)), p=0.2)
bass(8, [0, 0, 0, 0, 0, 0, 0, 0], 0.9)
tr["fxn"].add(G.noise_riser(1.5, 600, 11000, seed=5), T(8) + 0.05, 1.0)
tr["cym"].add(revc, T(9) - revlen, 0.9)
# bars 9-10, B minor: THE CHASE. Kick on every beat, snare on every off-beat, running bass, piano skank, brass shouts the tune
KC = "X...X...X...X..."; SC = "..X...X...X...X."; HC = "xxxxxxxxxxxxxxxx"
bang(T(9), 1.0)
for b in (9, 10):
    drums(b, KC, SC, "", HC, clap="....X.......X...", ohat="")
    bass(b, RUN if b == 9 else RUN2); skank(b); tambo(b)
hook(9, HOOK_A, "xb"); hook(10, HOOK_B, "xb"); stab(10, 14, 0.95)
tr["bell"].add(vibra.hit(0.8, rng), T(9, 8), 0.7, p=0.4)
# bars 11-13: the same chase on smaller and smaller screens
drums(11, KC, SC, "", HC, vs=0.8); bass(11, RUN, 0.8, octave=12); skank(11, 0.6); hook(11, HOOK_A, "xz", 0.85, double=False)
G.steps(tr["hat"], lambda v: hh.hit(v, rng), T(12), S16, "x.xxx.xxx.xxx.xx", hh_h, p=0.3, vscale=0.7)
G.steps(tr["snare"], lambda v: stick.hit(v, rng), T(12), S16, "..x...x...x...x.", hs, vscale=0.8)
hook(12, HOOK_B, "z", 0.75, octave=12)
for i in range(0, 8, 2):
    tr["pizz"].add(vpizz.note(chord(12, i // 4)[0] - 12, 0.6, rng=rng, maxlen=0.4), hx.t(T(12, 2 * i)), 0.8, p=0.2)
STOP16 = (PLAN["stop"] - T(13)) / S16                       # sixteenths of bar 13 before the silence
hook(13, [7, 7, 10, 7, 12, None, None, None], "g", 0.6, octave=12, n8=int(STOP16 // 2))
G.steps(tr["bell"], lambda v: tri.hit(v * 0.5, rng, dur=0.15), T(13), E8, "x.x.x.", hc, p=0.3, gain=0.5)
tr["glock"].add(glock.note(KEY(13) + 36 + 11, 0.5, rng=rng, maxlen=0.25), T(13, 10), 0.8, p=0.2)       # one small question mark
# bar 14, C sharp minor, 20.8: THE DROP. Everything, and the brass has the tune
KD = "X...X...X.x.X..."; SD = "....X.......X..X"; TD = "..X...Xx..X...X."; CD = "X...X...X...X..."
D = int(round(PLAN["drop"] / BAR)) + 1
for b in range(D, D + 4):
    bang(T(b), 1.0, sub=b in (D, D + 2))
    drums(b, KD, SD, TD, "", clap=CD, ohat="..x...x...x...x.")
    bass(b, RUN if b % 2 == 0 else RUN2, 1.0); skank(b, 0.8); tambo(b, "xxxxxxxxxxxxxxxx")
    tr["bass"].add(ebass.note(chord(b, 0)[0] - 36 + 12, 0.9, dur=0.3, rng=rng), T(b), 0.6)
hook(D, HOOK_A, "xpbh"); stab(D, 10, 1.0); stab(D, 14, 0.9)
hook(D + 1, HOOK_B, "xpbh"); stab(D + 1, 14, 1.0)
stab(D + 2, 0, 1.0, 0.5, long=True, g=0.9)                # 24.0: the Approve button
hook(D + 2, [None, None, 10, 7, 12, None, 10, 7], "xpb", octave=0); hook(D + 2, HOOK_A, "g")
# bar 17: swept off: brass and xylophone run up the scale in sixteenths, snare roll, into the end card
SCALE = [0, 2, 3, 5, 7, 8, 10, 12, 14, 15, 17, 19, 20, 22, 23, 24]
for i in range(16):
    u = i / 15; m = KEY(D + 3) + SCALE[i] + (0 if i < 12 else 0)
    tr["xyl"].add(xylo.note(m + 12, 0.6 + 0.35 * u, rng=rng, maxlen=0.3), hx.t(T(D + 3, i)), p=-0.3 + 0.5 * u)
    tr["horns"].add((tpt if i % 2 == 0 else hrn).note(m if m <= 80 else m - 12, 0.7 + 0.3 * u, dur=0.09, rel=0.04, rng=rng), hn.t(T(D + 3, i)), 0.9, p=-0.2)
    if i >= 8:
        tr["snare"].add(snare.hit(0.5 + 0.5 * (i - 8) / 7, rng), hs.t(T(D + 3, i)), 0.8)
tr["fxn"].add(G.noise_riser(1.2, 900, 12000, seed=9), T(D + 3) + 0.35, 1.0)
tr["cym"].add(revc, T(D + 4) - revlen, 1.0)
# bars 18-19, E major, 27.2: THE CROWD. The tune turns major, new agents pop up on every sixteenth, then it all folds into the end card
MAJ_A = [7, 7, 9, 7, 12, None, 9, 7]; MAJ_B = [5, 5, 9, 5, 7, 11, 12, None]; RIFFM = [0, 0, 12, 0, 9, 12, 7, 9]
for b in (D + 4, D + 5):
    last = b == D + 5
    bang(T(b), 1.0, sub=not last)
    drums(b, KD, SD if not last else "....X...", TD if not last else "..X...Xx", "", clap=CD, ohat="..x...x...x...x.", n16=16 if not last else 8)
    bass(b, RIFFM, 1.0); skank(b, 0.85); tambo(b, "xxxxxxxxxxxxxxxx")
    hook(b, MAJ_B if last else MAJ_A, "xp"); hook(b, MAJ_B if last else MAJ_A, "bh", octave=-12)
PENT = [0, 4, 7, 9, 12, 16, 19, 21, 24, 28, 31, 33]
for i in range(24):                                          # one pop per new agent, climbing
    m = 64 + 12 + PENT[(i * 5) % 12] if i % 3 else 64 + 12 + PENT[i // 2]
    tr["glock"].add(glock.note(m, 0.45 + 0.02 * i, rng=rng, maxlen=0.5), hx.t(T(D + 4, i)), 0.9, p=(-0.6 + 1.2 * ((i * 7) % 12) / 11))
stab(D + 4, 10, 1.0); stab(D + 4, 14, 0.9); stab(D + 5, 6, 1.0)
for i in range(8, 16):                                       # the fold: everything tumbles down the scale into one point
    u = (i - 8) / 7; m = 64 + 24 - [0, 1, 3, 5, 7, 8, 10, 12][i - 8]
    tr["xyl"].add(xylo.note(m, 0.9 - 0.2 * u, rng=rng, maxlen=0.3), hx.t(T(D + 5, i)), p=0.4 - 0.6 * u)
    tr["horns"].add(tbn.note(m - 24, 0.9, dur=0.09, rel=0.04, rng=rng), hn.t(T(D + 5, i)), 0.9, p=0.2)
    tr["snare"].add(snare.hit(0.5 + 0.5 * u, rng), hs.t(T(D + 5, i)), 0.9)
    if i % 2 == 0:
        tr["tom"].add((tomh if i < 12 else toml).hit(0.9, rng), hs.t(T(D + 5, i)), p=0.2)
tr["cym"].add(revc, T(D + 6) - revlen, 1.0)
# bar 20, E major, 30.4: the end card. One big clean chord, a light strut under the name, and a two-note button
E = KEY(D) + 3                                               # E4
EB = D + 6


def emaj(t, v=1.0, dur=0.5, big=True, choke=0.9):
    for m, ins, p in ((E + 16, tpts, -0.35), (E + 12, tpts, -0.1), (E + 7, tpts, 0.1), (E, tbns, 0.3), (E - 5, tbns, 0.4)):
        tr["horns"].add(ins.note(m, v, dur=dur, attack=0.008, rel=0.12, rng=rng), t, 1.0, p=p)
    tr["horns"].add(tuba.note(E - 24, v, dur=min(dur, 0.3), rel=0.08, rng=rng), t, 0.9)
    for m in (E - 24, E - 12, E - 5, E, E + 4, E + 7, E + 12):
        tr["piano"].add(piano.note(m, v, dur=dur + 0.2, rel=0.2, rng=rng), t, 1.0)
    for k, m in enumerate((E + 24, E + 28, E + 31)):
        tr["glock"].add(glock.note(m, 0.6, rng=rng, maxlen=1.2), t + 0.05 * k, 1.0, p=0.2)
        tr["xyl"].add(xylo.note(m - 12, 0.8, rng=rng, maxlen=0.6), t + 0.004 * k, 0.9, p=-0.2)
    tr["bass"].add(ebass.note(E - 36, 1.0, dur=dur, rel=0.1, rng=rng), t, 1.2)
    if big:
        bang(t, v, choke=choke)


emaj(T(EB), 1.0, 0.36)
t_end = PLAN["end_hit"]; n8 = int(round((t_end - 0.2 - T(EB)) / E8))     # eighths of strut before the pick-up
for i in range(2, n8):
    t = T(EB) + i * E8; o = [0, 0, 12, 0, 9, 12, 7, 9][i % 8]
    pop = o >= 9
    tr["bass"].add((estac if pop else ebass).note(E - 24 + o, hb.v(0.7), dur=0.11 if pop else 0.16, rel=0.04, rng=rng), hb.t(t), 0.8)
    tr["hat"].add(hh.hit(hh_h.v(0.6 if i % 2 == 0 else 0.4), rng), hh_h.t(t), p=0.3)
    if i % 4 == 2:
        tr["clap"].add(K.clap(rng, 0.7, n=4), hc.t(t), 0.7); tr["snare"].add(stick.hit(0.7, rng), hs.t(t), 0.8)
    if i % 4 == 0:
        tr["kick"].add(kick.hit(0.75, rng), hk.t(t))
for m, ins, p in ((E + 11, tpt, -0.3), (E + 6, tpt, 0.0), (E - 1, tbn, 0.3)):                       # pick-up: the dominant, short
    tr["horns"].add(ins.note(m, 0.85, dur=0.1, rel=0.04, rng=rng), t_end - 0.2, 1.0, p=p)
tr["snare"].add(snare.hit(0.9, rng), t_end - 0.2); tr["tom"].add(tomh.hit(0.9, rng), t_end - 0.1, p=-0.2)
emaj(t_end, 1.0, 0.45, choke=0.7)

stems = M.render(bus_thr=-12, bus_ratio=2.0)
ARC = [(0, 0.0), (9.5, 0.0), (9.6, -0.5), (12.7, 0.0), (12.8, 0.6), (15.9, 0.6), (16.0, 0.0), (20.4, -1.0), (20.8, 1.6), (27.1, 1.8), (27.2, 2.0), (30.3, 2.2), (30.4, 1.0), (DUR, 1.0)]
stems = {k: G.auto(v, ARC) for k, v in stems.items()}
f = int(0.12 * S.SR)
for s in stems:
    stems[s][-f:] *= np.linspace(1, 0, f)[:, None]
if __name__ == "__main__":
    SIL = [(PLAN["stop"], PLAN["drop"] - 0.012)]
    S.save_stems(stems, "film5b", target_lufs=-15.0, silences=SIL, crest_db=9.0, air_db=2.5)
    cfg = json.load(open("film5b/mixcfg.json")) if os.path.exists("film5b/mixcfg.json") else {}
    cfg.setdefault("voice_gain", 1.0); cfg.setdefault("max_extra_duck", 13.0)
    cfg["silences"] = [[PLAN["stop"] + 0.005, PLAN["drop"] - 0.012]]
    json.dump(cfg, open("film5b/mixcfg.json", "w"))
