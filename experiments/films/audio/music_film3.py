"""Film 3 "2:47", second version. Still a thriller: 60 BPM, a heartbeat every second in a dark room, now F# minor, with a
string ostinato that tightens, tremolo and a rising line into the stop. True silence after "everything stops".
Then a real sunrise in A major: the pulse doubles to 120, piano, strings, horns, drums, timpani; home on the name. Times come from film3/timing.json (set from the voice). Original piece."""
import json, os
import numpy as np
import synth as S, kit as K, groove as G
from synth import Human, db

N = lambda x: S.n2m(x) if isinstance(x, str) else x
TRS = -5      # the night music was written in B minor; it now sounds in F# minor


def n2m(x):
    if not isinstance(x, str):
        return x
    m = S.n2m(x) + TRS
    return m + 12 if m < 28 else m


TM = dict(BREAK=3.6, AWAKE=7.0, HUMAN=9.6, THREAD=12.0, INV=16.0, FIX=21.5, BACK=23.5, BETTER=26.0, TESTS=29.0, PASS=30.5, STOP=35.0, CALL=37.0,
          DAWN=40.0, PRESS=47.0, SLEPT=48.0, NAME=53.0, END=58.0)
if os.path.exists("film3/timing.json"):
    TM.update(json.load(open("film3/timing.json")))
DUR = TM["END"]
rng = np.random.default_rng(33)
M = S.Mix(DUR, room=dict(rt=0.9, pre=0.01, bright=5000, seed=3, size=0.9), hall=dict(rt=4.2, pre=0.035, bright=3800, seed=5, size=1.8))
tr = {}
tr["pulse"] = M.track("pulse", "low", room=0.05, hall=0.08, gain=db(-4.0))
tr["tick"] = M.track("tick", "perc", room=0.2, hall=0.25, gain=db(-10.0), fx=lambda y: S.eq(y, ("hp", 900), ("lp", 7000)))
tr["drone"] = M.track("drone", "music", room=0.0, hall=0.3, gain=db(-18.0), fx=lambda y: S.eq(y, ("hp", 45), ("lp", 4500)))
tr["pad"] = M.track("pad", "music", room=0.0, hall=0.3, gain=db(-20.0))
tr["piano"] = M.track("piano", "music", room=0.05, hall=0.55, gain=db(-8.0), fx=lambda y: S.eq(y, ("hp", 60), ("pk", 300, 1.0, -2), ("hs", 5000, 0.7, -2)))
tr["harp"] = M.track("harp", "music", room=0.05, hall=0.45, gain=db(-9.0), fx=lambda y: S.eq(y, ("hp", 120)))
tr["str"] = M.track("str", "music", room=0.03, hall=0.45, gain=db(-10.0), fx=lambda y: S.eq(y, ("hp", 70), ("pk", 2800, 1.0, -3), ("lp", 8000)))
tr["pizz"] = M.track("pizz", "music", room=0.15, hall=0.3, gain=db(-9.0), fx=lambda y: S.eq(y, ("hp", 80)))
tr["hit"] = M.track("hit", "low", room=0.1, hall=0.3, gain=db(-7.0), fx=lambda y: S.eq(y, ("hp", 26), ("lp", 2500)))
tr["air"] = M.track("air", "perc", room=0.0, hall=0.3, gain=db(-16.0), fx=lambda y: S.eq(y, ("hp", 300)))
tr["glock"] = M.track("glock", "music", room=0.05, hall=0.5, gain=db(-14.0), fx=lambda y: S.eq(y, ("hp", 800)))
tr["dawnp"] = M.track("dawnp", "music", room=0.1, hall=0.3, gain=db(-1.5), fx=lambda y: S.eq(y, ("hp", 70), ("pk", 300, 1.0, -3), ("pk", 3000, 0.8, 2), ("hs", 7000, 0.7, 3)))

# second version: tension in the night, a band at dawn
tr["ost"] = M.track("ost", "music", room=0.18, hall=0.12, gain=db(1.0), fx=lambda y: S.eq(y, ("hp", 70), ("pk", 2200, 1.0, 3)))
tr["obass"] = M.track("obass", "low", room=0.05, gain=db(-3.0), fx=lambda y: S.eq(y, ("hp", 40), ("pk", 800, 1.0, 3), ("lp", 5000)))
tr["trem"] = M.track("trem", "music", room=0.05, hall=0.3, gain=db(-6.0), fx=lambda y: S.eq(y, ("hp", 120), ("lp", 9000)))
tr["boom"] = M.track("boom", "low", room=0.1, hall=0.25, gain=db(-3.0), fx=lambda y: S.eq(y, ("hp", 28), ("lp", 3000)))
tr["fxn"] = M.track("fxn", "perc", room=0.0, hall=0.3, gain=db(-17.0))
tr["dkick"] = M.track("dkick", "low", room=0.06, gain=db(6.0), fx=lambda y: S.eq(y, ("hp", 30), ("pk", 60, 1.0, 3), ("pk", 320, 1.2, -4), ("pk", 3500, 1.0, 3)))
tr["dbass"] = M.track("dbass", "low", room=0.0, gain=db(2.0), fx=lambda y: K.duck_by(S.eq(y, ("hp", 36), ("pk", 110, 1.0, 2), ("pk", 800, 1.0, 3), ("lp", 4500)), tr["dkick"].buf[: int(DUR * S.SR)], 4.0))
tr["dsnare"] = M.track("dsnare", "perc", room=0.2, hall=0.2, gain=db(5.0), fx=lambda y: S.eq(y, ("hp", 110), ("hs", 6000, 0.7, 3)))
tr["dhat"] = M.track("dhat", "perc", room=0.1, hall=0.05, gain=db(-3.0), fx=lambda y: S.eq(y, ("hp", 600)))
tr["dtom"] = M.track("dtom", "perc", room=0.2, hall=0.15, gain=db(-1.0))
tr["cym"] = M.track("cym", "perc", room=0.05, hall=0.3, gain=db(-3.0), fx=lambda y: S.eq(y, ("hp", 350)))
tr["timp"] = M.track("timp", "low", room=0.12, hall=0.2, gain=db(11.0), fx=lambda y: S.eq(y, ("hp", 40)))
tr["horn"] = M.track("horn", "music", room=0.1, hall=0.4, gain=db(-9.0), fx=lambda y: S.eq(y, ("hp", 90), ("pk", 1800, 0.8, 2)))
tr["dstr"] = M.track("dstr", "music", room=0.04, hall=0.4, gain=db(-20.0), fx=lambda y: S.eq(y, ("hp", 80), ("pk", 2800, 1.0, -2), ("lp", 10000)))
tr["dharp"] = M.track("dharp", "music", room=0.08, hall=0.3, gain=db(-3.0), fx=lambda y: S.eq(y, ("hp", 150), ("hs", 5000, 0.7, 3)))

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
    f = 46.25 + 40 * np.exp(-tt / 0.025)
    y = 0.55 * np.sin(2 * np.pi * np.cumsum(f) / S.SR) * np.exp(-tt / 0.11) * np.minimum(tt / 0.004, 1)
    y += 1.0 * np.sin(4 * np.pi * np.cumsum(f) / S.SR) * np.exp(-tt / 0.09) + 0.25 * np.sin(6 * np.pi * np.cumsum(f) / S.SR) * np.exp(-tt / 0.05)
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

# ---------------- second version: what makes the night tense ----------------
spic, ctrem, vtrem, ebass, horn_s = S.inst("cello_spic"), S.inst("cello_trem"), S.inst("violin_trem"), K.inst("ebass"), K.inst("horn_sus")
dk, dsn, dhh, dtamb, dcrash, dsplash, dtom, dtoml = (K.drum(x) for x in ("br_kick", "sw_snare", "sw_hh", "tamb", "br_crash", "sw_splash", "br_tom15", "br_tom18"))
timpD = [S.repitch(y, 0.7) for y in P("Percussion/Timpani/Timpani3_Hit_v[34]_rr*_Sum.wav")]; timpA = [S.repitch(y, 2.8) for y in P("Percussion/Timpani/Timpani5_Hit_v[34]_rr*_Sum.wav")]
timpE = [S.repitch(y, 0.0) for y in P("Percussion/Timpani/Timpani4_Hit_v[34]_rr*_Sum.wav")]
revc, revlen = G.reverse(dcrash.hit(0.9, rng), 2.5)
ho = Human(41, jitter=0.004, vel_sd=0.06)
# every heartbeat has its second, softer beat from the start: lub-dub
for s in range(1, int(TM["THREAD"])):
    pulse(float(s) + 0.3, 0.3)
# the ostinato: cellos, short bows, two notes a second from the moment Handoff picks up the thread; four a second from the tests on.
# F# F# A F# | F# F# G# F# with the fifth creeping in: it never rests.
OST = ["F#2", "F#2", "A2", "F#2", "F#2", "F#2", "G#2", "F#2", "F#2", "F#2", "A2", "F#2", "F#2", "C#3", "B2", "G#2"]
t = TM["THREAD"]; k = 0
while t < STOP - 0.05:
    fast = t >= TM["TESTS"]
    u = (t - TM["THREAD"]) / (STOP - TM["THREAD"])
    nn = OST[(k if not fast else k // 2) % 16]
    acc = 1.0 if (t * 2) % 2 < 0.01 else (0.8 if (t * 4) % 2 < 0.01 else 0.6)
    tr["ost"].add(spic.note(N(nn), ho.v((0.45 + 0.4 * u) * acc), dur=0.14, rel=0.05, rng=rng), ho.t(t), 0.7 + 0.5 * u, p=-0.2)
    if u > 0.3 and (t * 2) % 1 < 0.01:
        tr["ost"].add(spic.note(N(nn) + 12, ho.v((0.4 + 0.4 * u) * acc), dur=0.12, rel=0.05, rng=rng), ho.t(t), 0.5 + 0.4 * u, p=0.25)
    if (t * 2) % 2 < 0.01:
        tr["obass"].add(bassp.note(N("F#1") + 12, 0.6 + 0.3 * u, rng=rng, maxlen=1.2), t, 0.8 + 0.4 * u)
    t += 0.25 if fast else 0.5; k += 1
# the sour note at "sends it back" lands with a low drum
tr["boom"].add(bdf[0][: int(2.0 * S.SR)], TM["BACK"] + 0.45, 0.6)
# tremolo strings: from the better patch on, a cold shimmer that grows; from the tests a line climbs step by step to the stop
for ins, nn, p_, g_ in ((ctrem, "F#2", -0.25, 0.9), (vtrem, "C#5", 0.2, 0.7), (vtrem, "D5", 0.3, 0.45)):
    t0 = TM["BETTER"]; L = STOP - t0
    y = ins.note(N(nn), 0.6, dur=L, rel=0.02, attack=L * 0.85, maxlen=L + 0.2); tr["trem"].add(y, t0, g_, p=p_)
steps_ = ["F#5", "G#5", "A5", "B5", "C#6"]; t0 = TM["TESTS"] + 0.5; st = (STOP - t0) / len(steps_)
for i, nn in enumerate(steps_):
    y = vtrem.note(N(nn), 0.55 + 0.08 * i, dur=st + 0.1, rel=0.08 if i < 4 else 0.02, attack=0.15, maxlen=st + 0.4)
    tr["trem"].add(y[: int((STOP - (t0 + i * st)) * S.SR)], t0 + i * st, 0.7 + 0.12 * i, p=0.15)
# the last two seconds: a low drum that speeds up, a riser, a reversed cymbal: all of it into the wall
for i, (dt, v) in enumerate(((2.0, .5), (1.5, .55), (1.0, .65), (0.75, .7), (0.5, .78), (0.375, .84), (0.25, .9), (0.125, .96))):
    tr["boom"].add(bdf[i % len(bdf)][: int(0.9 * S.SR)], STOP - dt, v * 0.8)
tr["fxn"].add(G.noise_riser(3.0, 300, 9000, seed=9, curve=2.0), STOP - 3.0, 1.0)
tr["cym"].add(revc, STOP - revlen, 0.9)

# ---------------- dawn: A major, and it moves ----------------
assert abs(TM["PRESS"] - DAWN - 7) < 1e-6 and abs(TM["NAME"] - DAWN - 13) < 1e-6
B0 = DAWN + 1.0                      # bars of 2 s (120 BPM) start one second after the first light
BT = lambda bar, eighth=0.0: B0 + (bar - 1) * 2.0 + eighth * 0.25
DCH = {1: ("A2", ["A3", "C#4", "E4", "A4"]), 2: ("G#2", ["G#3", "B3", "E4", "G#4"]), 3: ("F#2", ["A3", "C#4", "F#4", "A4"]), 4: ("D2", ["A3", "D4", "F#4", "A4"]),
       5: ("C#2", ["A3", "C#4", "E4", "A4"]), 6: ("E2", ["B3", "E4", "A4", "B4"]), 7: ("A1", ["A3", "C#4", "E4", "A4"])}
hd = Human(51, jitter=0.005, lag=0.004, vel_sd=0.06); hdk = Human(52, jitter=0.0015); hds = Human(53, jitter=0.003, lag=0.003)


def dsus(ins, nn, t0, t1, v, attack=0.5, rel=0.8, p=0.0, g=1.0, track="dstr"):
    y = ins.note(N(nn), v, dur=t1 - t0, rel=rel, attack=attack, maxlen=t1 - t0 + rel + 0.1)
    tr[track].add(y, t0 - attack * 0.25, g, p=p)


def timp(t, which, v=1.0):
    tr["timp"].add({"D": timpD, "A": timpA, "E": timpE}[which][int(rng.integers(0, 2))][: int(2.5 * S.SR)], t, v)


# first light (40.0): one warm A major chord opens out of nothing
for j, (ins, nn) in enumerate(((bass_sus, "A1"), (cello, "A2"), (cello, "E3"), (viola, "C#4"), (violin, "E4"), (violin, "A4"))):
    dsus(ins, nn, DAWN + 0.1 * j, B0 + 2.2, 0.45, attack=1.2, rel=1.0, p=(-0.1, -0.3, -0.2, 0.15, 0.25, 0.3)[j], g=0.9)
tr["pad"].add(S.pad([N("A1"), N("E2"), N("A2"), N("C#3")], 8.0, att=2.0, rel=3.0, bright=900, seed=8), DAWN, 1.3)
for j, nn in enumerate(("A1", "A2", "E3", "A3", "C#4", "E4")):
    pno(DAWN + 0.02 + 0.03 * j, N(nn), 0.5 - 0.02 * j, p=-0.2 + 0.08 * j, track="dawnp")
for j, nn in enumerate(("A3", "E4", "A4", "C#5", "E5", "A5")):
    tr["dharp"].add(harp.note(N(nn), 0.5, maxlen=7), DAWN + 0.1 + 0.07 * j, 1.0, p=-0.3 + 0.1 * j)
tr["air"].add(cym_pp[0][: int(5 * S.SR)], DAWN, 0.5)
pno(DAWN + 0.5, N("E5"), 0.45, p=0.1, track="dawnp"); pno(DAWN + 0.75, N("A5"), 0.5, p=0.15, track="dawnp")

# bars 1-3 (41-47): it walks. Piano eighths, the heartbeat is now a warm kick, strings and a horn rise under the voice
ARP = [0, 2, 3, 2, 1, 2, 3, 2]
for bar in range(1, 7):
    root, tones = DCH[bar]
    u = (bar - 1) / 5
    full = bar >= 4
    for e in range(8):
        v = (0.45 + 0.07 * bar) * (1.0 if e % 4 == 0 else 0.8)
        tr["dawnp"].add(piano.note(N(tones[ARP[e]]) + (12 if full and e % 2 == 0 else 0), hd.v(min(v, 0.95)), dur=0.4, rel=0.15, rng=rng), hd.t(BT(bar, e)), 0.85, p=0.1 + 0.05 * (e % 4))
        if bar >= 2:
            tr["dharp"].add(harp.note(N(tones[(ARP[e] + 2) % 4]) + 12, hd.v(0.4 + 0.05 * bar), maxlen=2.5), hd.t(BT(bar, e)), 0.8, p=-0.3 + 0.08 * e)
    tr["dawnp"].add(piano.note(N(root) + 12, hd.v(0.6 + 0.05 * bar), dur=1.8, rng=rng), BT(bar), 0.9, p=-0.2)
    # drums: a kick each second, then every beat; from the press the whole kit
    for e in ((0, 4) if bar < 3 else (0, 2, 4, 6)):
        tr["dkick"].add(dk.hit(hdk.v((0.6 if bar < 4 else 0.9) + 0.03 * bar), rng), hdk.t(BT(bar, e)), 0.6 if bar < 3 else (0.8 if bar < 4 else 1.0))
    if bar >= 2:
        G.steps(tr["dhat"], lambda v: dtamb.hit(v, rng), BT(bar), 0.125, "x.o.X.o.x.o.X.o." if not full else "xoxoXoxoxoxoXoxo", hds, gain=0.5 + 0.1 * bar, p=-0.3)
    if full:
        G.steps(tr["dhat"], lambda v: dhh.hit(v, rng), BT(bar), 0.25, "xoxoxoxo", hds, p=0.25)
        for e in (2, 6):
            tr["dsnare"].add(dsn.hit(hds.v(0.85), rng), hds.t(BT(bar, e))); tr["dsnare"].add(K.clap(rng, 0.8, n=5), hds.t(BT(bar, e)) - 0.004, 0.5)
    # bass: long notes at first, eighths from the press
    if not full:
        tr["dbass"].add(ebass.note(N(root) if N(root) >= 28 else N(root) + 12, 0.7 + 0.05 * bar, dur=1.9, rng=rng, rel=0.2), BT(bar), 0.8)
    else:
        for e in range(8):
            tr["dbass"].add(ebass.note((N(root) if N(root) >= 28 else N(root) + 12) + (12 if e == 5 else 0), hd.v(0.9 if e % 2 == 0 else 0.72), dur=0.2, rng=rng, rel=0.05), hd.t(BT(bar, e)))
    # strings hold the chord, louder every bar
    for j, (ins, nn) in enumerate(((cello, root), (viola, tones[1]), (violin, tones[2]), (violin, tones[3]))):
        m = N(nn) + (12 if j == 0 else 0) + (12 if full and j == 3 else 0)
        dsus(ins, m, BT(bar), BT(bar + 1) + 0.1, 0.5 + 0.08 * bar, attack=0.3, rel=0.5, p=(-0.3, -0.1, 0.15, 0.3)[j], g=0.7 + 0.08 * bar)
# bar 6 (51-53) is the dominant: the fourth resolves on its second half
dsus(violin, "G#4", BT(6, 4), BT(7), 0.8, attack=0.15, rel=0.2, p=0.2, g=1.0); dsus(horn_s, "G#3", BT(6, 4), BT(7), 0.8, attack=0.1, rel=0.2, p=0.1, g=0.9, track="horn")
# the tune: it rises, where the night's harp line fell. Violins, with horns an octave below from bar 3
TUNE = [(1, 0, 8, "C#5"), (2, 0, 4, "B4"), (2, 4, 4, "E5"), (3, 0, 4, "A5"), (3, 4, 2, "G#5"), (3, 6, 2, "E5"),
        (4, 0, 3, "F#5"), (4, 3, 1, "A5"), (4, 4, 4, "D6"), (5, 0, 4, "C#6"), (5, 4, 2, "A5"), (5, 6, 2, "C#6"), (6, 0, 4, "B5"), (6, 4, 2, "E6"), (6, 6, 2, "D6")]
for bar, e, ln, nn in TUNE:
    t0, t1 = BT(bar, e), BT(bar, e + ln)
    v = 0.5 + 0.07 * bar
    dsus(violin, nn, t0, t1 + 0.05, v, attack=0.1, rel=0.25, p=0.25, g=0.9 + 0.08 * bar)
    tr["dawnp"].add(piano.note(N(nn), min(v + 0.1, 0.95), dur=ln * 0.25, rng=rng, rel=0.2), hd.t(t0), 0.8, p=0.2)
    if bar >= 3:
        dsus(horn_s, N(nn) - 12, t0, t1 + 0.03, min(v + 0.1, 0.9), attack=0.06, rel=0.2, p=-0.15, g=0.9, track="horn")
    if bar >= 4:
        tr["glock"].add(glock.note(N(nn) + 12 if N(nn) < 84 else N(nn), 0.5, maxlen=3), t0, 1.0, p=-0.2)
# horns fill the middle from bar 3
for bar in range(3, 7):
    root, tones = DCH[bar]
    for j, nn in enumerate(tones[:3]):
        dsus(horn_s, N(nn) - 12, BT(bar), BT(bar + 1) - 0.05, 0.6 + 0.06 * bar, attack=0.15, rel=0.25, p=(-0.2, 0.0, 0.2)[j], g=0.6, track="horn")
# into the press (47.0): cymbal swell, timpani roll, a fill; the press itself: crash, timpani, low drum
tp_ = TM["PRESS"]
roll = P("Percussion/Timpani/Rolls/Timpani3_Roll_v[45]_rr1_Sum.wav")[0]
for tt, rp in ((tp_, 0.7), (TM["NAME"], 2.8 - 5.0)):
    src = roll if tt == tp_ else P("Percussion/Timpani/Rolls/Timpani5_Roll_v[45]_rr1_Sum.wav")[0]
    seg = S.repitch(src, 0.7 if tt == tp_ else 2.8)[: int(1.0 * S.SR)].copy(); seg = G.auto(seg, [(0, -20), (0.6, -8), (1.0, 0)]); seg[-200:] *= np.linspace(1, 0, 200)[:, None]
    tr["timp"].add(seg, tt - 1.0, 0.8)
    tr["cym"].add(revc, tt - revlen, 0.9)
for e, d_, v in ((5, dsn, 0.6), (6, dtom, 0.8), (6.5, dtom, 0.85), (7, dtoml, 0.9), (7.5, dtoml, 0.95)):
    (tr["dsnare"] if d_ is dsn else tr["dtom"]).add(d_.hit(v, rng), BT(3, e), p=0 if d_ is dsn else 0.2)
    (tr["dsnare"] if d_ is dsn else tr["dtom"]).add(d_.hit(v, rng), BT(6, e), p=0 if d_ is dsn else 0.2)
tr["cym"].add(dcrash.hit(1.0, rng), tp_, 1.1, p=-0.2); timp(tp_, "D", 1.0); tr["boom"].add(bdf[0][: int(2.0 * S.SR)], tp_, 0.7); tr["hit"].add(G.sub_drop(80, 37, 1.5), tp_, 0.8)
tr["cym"].add(dcrash.hit(0.85, rng), BT(5), 0.8, p=0.2); timp(BT(5), "A", 0.7); tr["cym"].add(dcrash.hit(0.85, rng), BT(6), 0.8, p=-0.2); timp(BT(6), "E", 0.8); timp(BT(6, 4), "E", 0.7); timp(BT(6, 6), "E", 0.8)

# "Handoff." (53.0): home. A major, everyone, wide and ringing
tn = TM["NAME"]
tr["dkick"].add(dk.hit(1.0, rng), tn); tr["dsnare"].add(dsn.hit(0.95, rng), tn); tr["cym"].add(dcrash.hit(1.0, rng), tn, 1.2, p=-0.2); tr["cym"].add(dsplash.hit(0.9, rng), tn + 0.012, 0.8, p=0.3)
timp(tn, "A", 1.0); tr["boom"].add(bdf[0][: int(2.5 * S.SR)], tn, 0.8); tr["hit"].add(G.sub_drop(75, 27.5 * 2, 2.2), tn, 0.9)
tr["dbass"].add(ebass.note(N("A1"), 0.95, dur=3.0, rng=rng, rel=0.8), tn)
for j, nn in enumerate(("A1", "A2", "E3", "A3", "C#4", "E4", "A4", "C#5", "E5", "A5")):
    pno(tn + 0.008 * j, N(nn), 0.85 - 0.02 * j, p=-0.25 + 0.05 * j, track="dawnp")
for j, nn in enumerate(("A3", "E4", "A4", "C#5", "E5", "A5", "C#6", "E6")):
    tr["dharp"].add(harp.note(N(nn), 0.6, maxlen=7), tn + 0.03 + 0.03 * j, 1.2, p=-0.3 + 0.08 * j)
for j, (ins, nn) in enumerate(((bass_sus, "A1"), (cello, "A2"), (cello, "E3"), (viola, "C#4"), (violin, "A4"), (violin, "E5"), (violin, "C#6"))):
    dsus(ins, nn, tn, DUR - 2.8, 0.75, attack=0.08, rel=2.6, p=(-0.1, -0.3, -0.05, 0.2, 0.3, 0.25, 0.3)[j], g=1.0)
for j, nn in enumerate(("A2", "E3", "A3", "C#4", "E4")):
    dsus(horn_s, nn, tn, DUR - 3.2, 0.8, attack=0.03, rel=2.0, p=(-0.2, -0.1, 0.0, 0.1, 0.2)[j], g=0.8, track="horn")
for k_, nn in enumerate(("A6", "E6", "C#6", "E6", "A6")):
    tr["glock"].add(glock.note(N(nn), 0.5 - 0.04 * k_, maxlen=5), tn + 0.03 + 0.5 * k_, 1.0, p=0.2 - 0.1 * k_)
G.steps(tr["dhat"], lambda v: dtamb.hit(v, rng), tn, 0.125, "XxXxXxXxoxoxo.o.", hds, gain=0.7, p=-0.3)


def post(stems):
    n = len(stems["music"]); t = np.arange(n) / S.SR
    s0, s1 = int(STOP * S.SR), int((DAWN - 0.02) * S.SR)
    f = int(0.012 * S.SR)
    # the night leans in (about 8 dB over 30 s); the dawn starts soft, grows bar by bar, and is loudest from the press to the name
    pts = [(0, -5.0), (TM["THREAD"], -3.0), (TM["TESTS"], -0.5), (STOP - 0.01, 3.0), (STOP, -80), (DAWN - 0.02, -80), (DAWN, -2.0), (TM["PRESS"] - 0.01, 0.5), (TM["PRESS"], 2.5), (TM["NAME"], 3.0), (DUR, 3.0)]
    g = S.db(np.interp(t, [p[0] for p in pts], [p[1] for p in pts])).astype(np.float32)
    for s in stems:
        y = stems[s] * g[:, None]
        y[s0 - f:s0] *= np.linspace(1, 0, f)[:, None]; y[s0:s1] = 0
        stems[s] = y
    # dawn light: the music stem opens from dull to bright over the first 3 s of the dawn
    a, b = int(DAWN * S.SR), int((DAWN + 3) * S.SR)
    stems["music"][a:b] = S.sweep_lp(stems["music"][a:b], 1200, 16000, curve=1.3)
    stems["music"] = S.width(stems["music"], 0.7); stems["perc"] = S.width(stems["perc"], 0.8); stems["low"] = S.width(stems["low"], 0.0)
    f0 = int((DUR - 2.0) * S.SR); fade = np.ones(n, np.float32); fade[f0:] = np.linspace(1, 0, n - f0) ** 2
    for s in stems:
        stems[s] *= fade[:, None]
    return stems


if __name__ == "__main__":
    stems = M.render(bus_thr=-15, bus_ratio=1.7, post=post)
    S.save_stems(stems, "film3", target_lufs=-16.5, silences=[(STOP + 0.002, DAWN - 0.02)], crest_db=11.5, air_db=2.0)
    json.dump(dict(silences=[[STOP + 0.002, min(TM["CALL"] - 0.1, STOP + 2.0)]], duck=0.8), open("film3/mixcfg.json", "w"))
    print(TM)
