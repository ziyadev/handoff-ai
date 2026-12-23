"""Film 3 "2:47". 60 BPM: one pulse a second, like a clock in a dark room. B minor, long notes.
True silence after "everything stops". Dawn in D major. Times come from film3/timing.json (set from the voice). Original piece."""
import json, os
import numpy as np
import synth as S
from synth import n2m, Human, db

TM = dict(BREAK=3.6, AWAKE=7.0, HUMAN=9.6, THREAD=12.0, INV=16.0, FIX=21.5, BACK=23.5, BETTER=26.0, TESTS=29.0, PASS=30.5, STOP=35.0, CALL=37.0,
          DAWN=40.0, PRESS=47.0, SLEPT=48.0, NAME=53.0, END=58.0)
if os.path.exists("film3/timing.json"):
    TM.update(json.load(open("film3/timing.json")))
DUR = TM["END"]
rng = np.random.default_rng(33)
M = S.Mix(DUR, room=dict(rt=0.9, pre=0.01, bright=5000, seed=3, size=0.9), hall=dict(rt=4.2, pre=0.035, bright=3800, seed=5, size=1.8))
tr = {}
tr["pulse"] = M.track("pulse", "low", room=0.05, hall=0.08, gain=db(-4.0))
tr["tick"] = M.track("tick", "perc", room=0.2, hall=0.25, gain=db(-16.0), fx=lambda y: S.eq(y, ("hp", 900), ("lp", 7000)))
tr["drone"] = M.track("drone", "music", room=0.0, hall=0.3, gain=db(-18.0), fx=lambda y: S.eq(y, ("hp", 45), ("lp", 4500)))
tr["pad"] = M.track("pad", "music", room=0.0, hall=0.3, gain=db(-20.0))
tr["piano"] = M.track("piano", "music", room=0.05, hall=0.55, gain=db(-8.0), fx=lambda y: S.eq(y, ("hp", 60), ("pk", 300, 1.0, -2), ("hs", 5000, 0.7, -2)))
tr["harp"] = M.track("harp", "music", room=0.05, hall=0.45, gain=db(-9.0), fx=lambda y: S.eq(y, ("hp", 120)))
tr["str"] = M.track("str", "music", room=0.03, hall=0.45, gain=db(-10.0), fx=lambda y: S.eq(y, ("hp", 70), ("pk", 2800, 1.0, -3), ("lp", 8000)))
tr["pizz"] = M.track("pizz", "music", room=0.15, hall=0.3, gain=db(-9.0), fx=lambda y: S.eq(y, ("hp", 80)))
tr["hit"] = M.track("hit", "low", room=0.1, hall=0.3, gain=db(-7.0), fx=lambda y: S.eq(y, ("hp", 26), ("lp", 2500)))
tr["air"] = M.track("air", "perc", room=0.0, hall=0.3, gain=db(-16.0), fx=lambda y: S.eq(y, ("hp", 300)))
tr["glock"] = M.track("glock", "music", room=0.05, hall=0.5, gain=db(-20.0), fx=lambda y: S.eq(y, ("hp", 800)))
tr["dawnp"] = M.track("dawnp", "music", room=0.1, hall=0.3, gain=db(-6.5), fx=lambda y: S.eq(y, ("hp", 70), ("pk", 300, 1.0, -3), ("pk", 3000, 0.8, 2), ("hs", 7000, 0.7, 3)))

piano, harp, cello, viola, violin, bass_sus, cpizz, glock, bassp = (S.inst(x) for x in ("piano", "harp", "cello_sus", "viola_sus", "violin_sus", "bass_sus", "cello_pizz", "glock", "bass_pizz"))
P = S.perc; V1 = "VSCO 1 Percussion/"
bd_pp = P(V1 + "drums/bass/bdrum_pp*.wav") + P(V1 + "drums/bass/bdrum_p_*.wav") if True else None
bdf = P(V1 + "drums/bass/bdrum_f*.wav"); wclick = P(V1 + "varWood/wood_click2_mp.wav"); clv = P(V1 + "varWood/claves_pp1.wav")
cym_pp = P("Percussion/susCymb1-hit_pp_rr*.wav"); bow = P("Percussion/susCymb1-bow-*.wav"); cresc_m = P("Percussion/susCymb1-cresc-Median_v1.wav")[0]
gscrape = P("Percussion/gongscrape_pp.wav"); gong_p = P("Percussion/gongHit_p.wav")


def sus(instr, nn, t0, t1, v, attack=1.5, rel=2.0, p=0.0, g=1.0, track="str"):
    y = instr.note(n2m(nn), v, dur=t1 - t0, rel=rel, attack=attack, maxlen=t1 - t0 + rel + 0.1)
    tr[track].add(y, t0 - attack * 0.25, g, p=p)


def looped(instr, nn, t0, t1, v, attack=2.0, rel=2.5, p=0.0, g=1.0, track="drone"):
    """long drone: overlap-add of bows with crossfades (the samples are shorter than the note)."""
    L = len(instr.note(n2m(nn), v, maxlen=9.0)) / S.SR
    seg = min(6.0, L - 0.15); xf = min(2.2, seg * 0.42)
    t = t0; k = 0
    while t < t1:
        last = t + seg - xf >= t1
        d = min(seg - xf, t1 - t) if last else seg - xf
        a = min(attack, seg * 0.6) if k == 0 else xf
        y = instr.note(n2m(nn), v, dur=d, rel=(min(rel, L - d - 0.05) if last else xf), attack=a, maxlen=9.0)
        tr[track].add(y, t, g, p=p)
        t += seg - xf; k += 1


def pulse(t, v=1.0, dub=False):
    """the heartbeat: a soft low thump on B, felt more than heard."""
    n = int(0.5 * S.SR); tt = np.arange(n) / S.SR
    f = 61.7 + 30 * np.exp(-tt / 0.02)
    y = np.sin(2 * np.pi * np.cumsum(f) / S.SR) * np.exp(-tt / 0.11) * np.minimum(tt / 0.004, 1)
    y += 0.3 * np.sin(4 * np.pi * np.cumsum(f) / S.SR) * np.exp(-tt / 0.05)
    tr["pulse"].add(np.stack([y, y], 1).astype(np.float32) * 0.5 * v, t)
    tr["pulse"].add(bd_pp[int(rng.integers(0, len(bd_pp)))][: int(0.6 * S.SR)], t + rng.normal(0, 0.003), 0.5 * v)
    if dub:
        tr["pulse"].add(np.stack([y, y], 1).astype(np.float32) * 0.22 * v, t + 0.3)


def pno(t, nn, v, p=0.0, g=1.0, maxlen=7.0, track="piano"):
    tr[track].add(piano.note(n2m(nn), v, rng=rng, maxlen=maxlen), t + rng.normal(0, 0.008), g, p=p)


STOP, DAWN = TM["STOP"], TM["DAWN"]
# ---------------- the dark ----------------
# pulse every second from 1.0; grows a "dub" when the work starts, steadier and a touch louder towards the stop
for s in range(1, int(STOP)):
    v = 0.55 if s < TM["BREAK"] else (0.75 if s < TM["THREAD"] else (0.9 if s < TM["TESTS"] else 1.0))
    pulse(float(s), v, dub=(TM["THREAD"] <= s < STOP - 1))
# the clock: a very quiet tick each second, alternating sides a little
for s in range(0, int(STOP)):
    tr["tick"].add(wclick[0][: int(0.06 * S.SR)], s + rng.normal(0, 0.002), 0.9 if s % 2 == 0 else 0.6, p=-0.25 if s % 2 == 0 else 0.25)
# from the tests on, the tick doubles (time is passing faster)
for s in range(int(TM["TESTS"]), int(STOP)):
    tr["tick"].add(clv[0][: int(0.05 * S.SR)], s + 0.5 + rng.normal(0, 0.002), 0.5, p=0.0)
# drone: low B (bass + cello), fifth joins when Handoff wakes
looped(bass_sus, "B1", 0.3, STOP, 0.5, attack=3.0, rel=0.05, g=0.9)
looped(cello, "B2", 2.0, STOP, 0.35, attack=3.0, rel=0.05, p=-0.2, g=0.7)
looped(cello, "F#3", TM["THREAD"], STOP, 0.35, attack=2.5, rel=0.05, p=0.25, g=0.55)
tr["pad"].add(S.pad([n2m("B1"), n2m("F#2"), n2m("B2")], STOP - 0.5, att=4.0, rel=0.02, bright=420, seed=4), 0.5)
# "Something breaks": a low hit and a note that does not belong (C natural over B)
tb = TM["BREAK"]
tr["hit"].add(bdf[0][: int(2.5 * S.SR)], tb, 0.9); tr["hit"].add(S.sine_bass(n2m("B1") - 12 + 12, 1.6, 0.9, harm=0.1), tb)
pno(tb, "B0", 0.8, g=1.0); pno(tb, "B1", 0.7); pno(tb + 0.02, "C5", 0.5, p=0.2, g=0.9); pno(tb + 0.05, "F#5", 0.35, p=-0.2, g=0.8)
tr["air"].add(gscrape[0][: int(5 * S.SR)], tb - 0.4, 0.5)
# long single piano notes, far away
for t, nn, v in ((TM["AWAKE"] + 0.2, "F#5", .42), (TM["HUMAN"] + 1.2, "D5", .4), (TM["HUMAN"] + 1.9, "C#5", .34)):
    pno(t, nn, v, p=0.15)
# Handoff sees it: the first sign of order: two soft plucks, a fifth
for i, (dt, nn) in enumerate(((0.0, "B3"), (1.0, "F#4"), (2.0, "B3"), (3.0, "F#4"))):
    tr["pizz"].add(cpizz.note(n2m(nn), 0.5, rng=rng), TM["THREAD"] + dt + 0.5, 1.0, p=-0.2 + 0.4 * (i % 2))
pno(TM["THREAD"] + 0.02, "B4", 0.45, p=-0.1); pno(TM["THREAD"] + 2.0, "D5", 0.42, p=0.1)
# Investigator follows it back: a harp line stepping down, one note a second, to "one line"
for i, nn in enumerate(("F#5", "E5", "D5", "C#5", "B4")):
    tr["harp"].add(harp.note(n2m(nn), 0.55 - 0.03 * i, maxlen=6), TM["INV"] + 0.5 + i * 1.0 + rng.normal(0, 0.01), 1.0, p=0.25 - 0.1 * i)
    tr["pizz"].add(cpizz.note(n2m("B3"), 0.4, rng=rng), TM["INV"] + i * 1.0, 0.8, p=-0.25)
sus(viola, "F#4", TM["INV"], TM["FIX"], 0.3, attack=2.0, rel=1.5, p=0.2, g=0.6)
# Fixer writes a patch: cellos rise a step (B -> C# -> D). Reviewer sends it back: it falls onto a sour F natural.
sus(cello, "B3", TM["FIX"], TM["FIX"] + 1.1, 0.55, attack=0.25, rel=0.4, p=-0.15, g=0.9)
sus(cello, "C#4", TM["FIX"] + 1.0, TM["BACK"], 0.6, attack=0.25, rel=0.4, p=-0.15, g=0.9)
sus(cello, "D4", TM["BACK"] - 0.1, TM["BACK"] + 0.5, 0.6, attack=0.2, rel=0.3, p=-0.15, g=0.9)
sus(cello, "F3", TM["BACK"] + 0.45, TM["BETTER"] - 0.3, 0.6, attack=0.3, rel=1.0, p=-0.15, g=0.95)
pno(TM["BACK"] + 0.45, "F4", 0.4, p=0.2); pno(TM["BACK"] + 0.47, "C5", 0.3, p=0.25)
for i in range(int(TM["BETTER"] - TM["FIX"])):
    tr["pizz"].add(cpizz.note(n2m("B3" if i % 2 == 0 else "F#3"), 0.45, rng=rng), TM["FIX"] + i + 0.5, 0.8, p=0.25)
# Fixer writes a better one: the same rise, and this time it lands (B -> C# -> D -> F#), with a viola third on top
tbt = TM["BETTER"]
for i, (nn, d) in enumerate((("B3", 0.7), ("C#4", 0.7), ("D4", 0.7), ("F#4", TM["TESTS"] - tbt - 2.1 + 1.5))):
    sus(cello, nn, tbt + 0.7 * i, tbt + 0.7 * i + d + 0.1, 0.6 + 0.03 * i, attack=0.2, rel=0.5 if i < 3 else 2.0, p=-0.15, g=0.9)
sus(viola, "A4", tbt + 2.1, TM["TESTS"] + 1.0, 0.45, attack=0.6, rel=2.0, p=0.25, g=0.7)
pno(tbt + 2.1, "F#5", 0.45, p=0.1)
# Four ten. The tests pass: small bright plucks, one per test, on the half seconds; a high line starts to climb
tp = TM["PASS"]
for i in range(int((STOP - 1.5 - tp) * 2)):
    nn = ("B4", "D5", "F#5", "A5", "B5", "D6")[i % 6]
    tr["harp"].add(harp.note(n2m(nn), 0.4 + 0.02 * i, maxlen=3), tp + 0.5 * i + rng.normal(0, 0.006), 0.8, p=-0.3 + 0.1 * (i % 6))
sus(violin, "F#5", TM["TESTS"], STOP, 0.3, attack=3.0, rel=0.02, p=0.2, g=0.6)
sus(violin, "B4", TM["TESTS"] + 1.0, STOP, 0.3, attack=3.0, rel=0.02, p=-0.2, g=0.55)
sus(viola, "D4", TM["TESTS"] + 2.0, STOP, 0.35, attack=2.5, rel=0.02, p=0.0, g=0.55)
env = np.abs(cresc_m).max(axis=1); pk = int(np.argmax(env))
seg = cresc_m[max(pk - int(3.5 * S.SR), 0): pk].copy(); seg[:24000] *= np.linspace(0, 1, 24000)[:, None]
tr["air"].add(seg, STOP - len(seg) / S.SR, 0.7)
# ---- everything stops: all tracks to zero at STOP (done in post, including reverb tails) ----

# ---------------- dawn ----------------
# one warm D major chord that opens slowly; pulse returns as a soft pluck; then it starts to walk
for j, (ins, nn) in enumerate(((bass_sus, "D2"), (cello, "A2"), (cello, "D3"), (viola, "F#3"), (viola, "A3"), (violin, "D4"), (violin, "A4"))):
    looped(ins, nn, DAWN + 0.12 * j, TM["SLEPT"] - 0.5, 0.4 + 0.02 * j, attack=3.5, rel=2.5, p=(-0.1, -0.3, -0.2, 0.15, 0.25, 0.3, -0.25)[j], g=0.7, track="str")
tr["pad"].add(S.pad([n2m("D2"), n2m("A2"), n2m("D3"), n2m("F#3")], TM["NAME"] - DAWN + 2, att=5.0, rel=3.0, bright=900, seed=8), DAWN, 1.3)
for j, nn in enumerate(("D2", "A2", "D3", "F#3", "A3", "E4")):
    pno(DAWN + 0.02 + 0.03 * j, nn, 0.5 - 0.02 * j, p=-0.2 + 0.08 * j, track="dawnp")
for j, nn in enumerate(("D3", "A3", "D4", "F#4", "A4", "E5", "F#5")):
    tr["harp"].add(harp.note(n2m(nn), 0.5, maxlen=7), DAWN + 0.1 + 0.07 * j, 1.0, p=-0.3 + 0.1 * j)
tr["air"].add(cym_pp[0][: int(5 * S.SR)], DAWN, 0.5)
# the pulse again, now a warm plucked D each second, with a rocking harp between the beats (so it walks at 120)
CHD = lambda s: ("D", ("D3", "A3", "F#4", "A4")) if s < TM["PRESS"] else (("G", ("G2", "D3", "B3", "D4")) if s < TM["PRESS"] + 2 else (("A", ("A2", "E3", "C#4", "E4")) if s < TM["SLEPT"] + 1 else (("Bm", ("B2", "F#3", "D4", "F#4")) if s < TM["SLEPT"] + 3 else ("G", ("G2", "D3", "B3", "D4")))))
for s in range(int(DAWN) + 1, int(TM["NAME"])):
    name, (b0, b1, h0, h1) = CHD(s)
    u = (s - DAWN) / (TM["NAME"] - DAWN)
    tr["pizz"].add(cpizz.note(n2m(b0), 0.5 + 0.2 * u, rng=rng), s + rng.normal(0, 0.006), 1.0, p=-0.15)
    tr["pulse"].add(S.sine_bass(n2m(b0) if n2m(b0) >= 38 else n2m(b0) + 12, 0.35, 0.5, harm=0.15), s, 0.5)
    if s >= DAWN + 3:
        tr["harp"].add(harp.note(n2m(h0), 0.42 + 0.15 * u, maxlen=3), s + 0.5 + rng.normal(0, 0.008), 0.9, p=0.25)
        tr["pizz"].add(cpizz.note(n2m(b1), 0.38 + 0.15 * u, rng=rng), s + 0.5 + rng.normal(0, 0.006), 0.7, p=0.2)
    if s >= TM["PRESS"]:
        tr["harp"].add(harp.note(n2m(h1) + 12, 0.4, maxlen=3), s + 0.25 + rng.normal(0, 0.008), 0.7, p=-0.25)
        tr["harp"].add(harp.note(n2m(h0) + 12, 0.38, maxlen=3), s + 0.75 + rng.normal(0, 0.008), 0.7, p=0.3)
# a simple tune in the piano that answers the falling harp line of the night by rising: B4 C#5 D5 F#5 ... A5
tune = [(DAWN + 3.0, "F#4", .5), (DAWN + 4.0, "A4", .52), (DAWN + 5.0, "D5", .58), (DAWN + 6.0, "E5", .55)]
for t, nn, v in tune:
    pno(t, nn, v, p=0.1, track="dawnp")
# one button: a soft, sure hit, the chord moves to G
tpz = TM["PRESS"]
tr["hit"].add(P(V1 + "drums/bass/bdrum_mp*.wav")[0][: int(2.5 * S.SR)], tpz, 0.8); tr["hit"].add(S.sine_bass(n2m("G1") + 12, 1.2, 0.7, harm=0.1), tpz)
for j, nn in enumerate(("G2", "D3", "G3", "B3", "D4", "A4", "B4")):
    pno(tpz + 0.012 * j, nn, 0.66 - 0.02 * j, p=-0.2 + 0.07 * j, track="dawnp")
tr["glock"].add(glock.note(n2m("D6"), 0.45, maxlen=4), tpz, 1.0, p=0.2); tr["air"].add(cym_pp[1][: int(4 * S.SR)], tpz, 0.5)
for j, (ins, nn) in enumerate(((cello, "G2"), (cello, "D3"), (viola, "B3"), (violin, "D4"), (violin, "B4"))):
    sus(ins, nn, tpz, TM["PRESS"] + 2.1, 0.55, attack=0.3, rel=1.0, p=(-0.3, -0.15, 0.1, 0.25, -0.2)[j], g=0.75)
ts = TM["SLEPT"]
for j, (ins, nn) in enumerate(((cello, "A2"), (cello, "E3"), (viola, "C#4"), (violin, "E4"), (violin, "A4"))):
    sus(ins, nn, TM["PRESS"] + 2.0, ts + 1.1, 0.55, attack=0.4, rel=0.8, p=(-0.3, -0.15, 0.1, 0.25, -0.2)[j], g=0.75)
for j, (ins, nn) in enumerate(((cello, "B2"), (cello, "F#3"), (viola, "D4"), (violin, "F#4"), (violin, "B4"))):
    sus(ins, nn, ts + 1.0, ts + 3.1, 0.55, attack=0.4, rel=0.8, p=(-0.3, -0.15, 0.1, 0.25, -0.2)[j], g=0.78)
for j, (ins, nn) in enumerate(((cello, "G2"), (cello, "D3"), (viola, "B3"), (violin, "E4"), (violin, "B4"))):
    sus(ins, nn, ts + 3.0, TM["NAME"] + 0.1, 0.55, attack=0.4, rel=0.6, p=(-0.3, -0.15, 0.1, 0.25, -0.2)[j], g=0.8)
for t, nn, v in ((tpz + 1.0, "B4", .5), (tpz + 2.0, "C#5", .55), (ts + 1.0, "D5", .6), (ts + 2.0, "F#5", .62), (ts + 3.0, "E5", .58), (ts + 4.0, "D5", .55)):
    if t < TM["NAME"] - 0.4:
        pno(t, nn, v, p=0.1, track="dawnp")
# "Handoff.": home. D major, wide, ringing
tn = TM["NAME"]
tr["hit"].add(P(V1 + "drums/bass/bdrum_mp*.wav")[0][: int(2.5 * S.SR)], tn, 0.7); tr["hit"].add(S.sine_bass(n2m("D2"), 1.5, 0.8, harm=0.1), tn)
for j, nn in enumerate(("D2", "A2", "D3", "F#3", "A3", "E4", "F#4", "A4", "D5")):
    pno(tn + 0.014 * j, nn, 0.68 - 0.02 * j, p=-0.25 + 0.06 * j, track="dawnp")
for j, nn in enumerate(("D3", "A3", "D4", "F#4", "A4", "D5", "E5", "A5")):
    tr["harp"].add(harp.note(n2m(nn), 0.55, maxlen=7), tn + 0.04 + 0.03 * j, 1.1, p=-0.3 + 0.08 * j)
for j, (ins, nn) in enumerate(((bass_sus, "D2"), (cello, "A2"), (cello, "F#3"), (viola, "D4"), (violin, "A4"))):
    sus(ins, nn, tn, DUR - 2.8, 0.55, attack=0.15, rel=2.6, p=(-0.1, -0.3, -0.05, 0.2, 0.3)[j], g=0.8)
tr["glock"].add(glock.note(n2m("F#6"), 0.4, maxlen=5), tn + 0.03, 1.0); tr["air"].add(cym_pp[0][: int(5 * S.SR)], tn, 0.6)


def post(stems):
    n = len(stems["music"]); t = np.arange(n) / S.SR
    s0, s1 = int(STOP * S.SR), int((DAWN - 0.02) * S.SR)
    f = int(0.012 * S.SR)
    # dark half slowly leans in (about 6 dB over 30 s); dawn opens from soft to full
    pts = [(0, -5.0), (TM["THREAD"], -3.5), (TM["TESTS"], -1.5), (STOP - 0.01, 1.5), (STOP, -80), (DAWN - 0.02, -80), (DAWN, -3.0), (TM["PRESS"] - 0.01, -1.0), (TM["PRESS"], 0.5), (TM["NAME"], 1.0), (DUR, 0)]
    g = S.db(np.interp(t, [p[0] for p in pts], [p[1] for p in pts])).astype(np.float32)
    for s in stems:
        y = stems[s] * g[:, None]
        y[s0 - f:s0] *= np.linspace(1, 0, f)[:, None]; y[s0:s1] = 0
        stems[s] = y
    # dawn light: the music stem opens from dull to bright over the first 6 s of the dawn
    a, b = int(DAWN * S.SR), int((DAWN + 6) * S.SR)
    stems["music"][a:b] = S.sweep_lp(stems["music"][a:b], 900, 15000, curve=1.3)
    stems["music"] = S.width(stems["music"], 0.7); stems["perc"] = S.width(stems["perc"], 0.8); stems["low"] = S.width(stems["low"], 0.0)
    f0 = int((DUR - 2.0) * S.SR); fade = np.ones(n, np.float32); fade[f0:] = np.linspace(1, 0, n - f0) ** 2
    for s in stems:
        stems[s] *= fade[:, None]
    return stems


if __name__ == "__main__":
    stems = M.render(bus_thr=-16, bus_ratio=1.6, post=post)
    S.save_stems(stems, "film3", target_lufs=-18.0, silences=[(STOP + 0.002, DAWN - 0.02)], crest_db=13)
    json.dump(dict(silences=[[STOP + 0.002, min(TM["CALL"] - 0.1, STOP + 2.0)]], duck=0.8), open("film3/mixcfg.json", "w"))
    print(TM)
