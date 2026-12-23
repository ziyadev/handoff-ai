"""Sound effects for the films. Each maker returns (stereo float32 array, sync) where `sync` is the
index of the sample that should sit on the cue time. Sources: CC0 recordings (Kenney packs, VSCO 2 CE),
the Handoff brush kit, and synthesis."""
import os, glob, json, math
import numpy as np
import soundfile as sf
from scipy import signal
import synth as S

SR = S.SR
HERE = os.path.dirname(os.path.abspath(__file__))
K = os.path.join(HERE, "dl/kenney")
KIT = os.path.abspath(os.path.join(HERE, "../../hand/final/sound"))
_c = {}


def L(pat, trim=True):
    key = (pat, trim)
    if key not in _c:
        ps = sorted(p for p in glob.glob(os.path.join(K, pat)) if p.lower().endswith((".ogg", ".wav")))
        if not ps:
            raise FileNotFoundError(pat)
        _c[key] = [S.load(p, trim=trim) for p in ps]
    return _c[key]


def _st(y):
    return np.stack([y, y], axis=1).astype(np.float32) if y.ndim == 1 else y.astype(np.float32)


def _fade(y, a=0.002, r=0.01):
    y = y.copy(); na = min(int(a * SR), len(y) // 2); nr = min(int(r * SR), len(y) // 2)
    if na: y[:na] *= np.linspace(0, 1, na)[:, None]
    if nr: y[-nr:] *= np.linspace(1, 0, nr)[:, None]
    return y


def _norm(y, pk=0.5):
    return y * (pk / (np.abs(y).max() + 1e-9))


def _pick(lst, rng, last={}):
    i = int(rng.integers(0, len(lst)))
    k = id(lst)
    if len(lst) > 1 and last.get(k) == i:
        i = (i + 1) % len(lst)
    last[k] = i
    return lst[i]


def _onset(y, frac=0.5):
    e = np.abs(y).max(axis=1)
    return max(int(np.argmax(e >= e.max() * frac)) - 24, 0)


def _thock(rng, f=220, dec=0.018, lvl=1.0):
    n = int(0.09 * SR); t = np.arange(n) / SR
    f = f * rng.uniform(0.9, 1.12)
    y = np.sin(2 * np.pi * f * t + rng.uniform(0, 1)) * np.exp(-t / dec)
    y += 0.5 * np.sin(2 * np.pi * f * 2.31 * t) * np.exp(-t / (dec * 0.5))
    nz = rng.standard_normal(n) * np.exp(-t / 0.0035)
    nz = signal.sosfilt(signal.butter(2, [1800, 7000], "bp", fs=SR, output="sos"), nz)
    return _st((y * 0.6 + nz * 0.55) * lvl)


def key(strength=0.6, rng=None, char="a", **kw):
    """keyboard: a real switch click (CC0) over a synthesised low 'thock', small random pitch/level."""
    pool = [y for y in L("x_UI_SFX_Set/switch*.wav") if len(y) < 0.16 * SR]
    y = _pick(pool, rng)
    y = S.repitch(y, rng.uniform(-3, 2))
    y = _norm(y[: int(0.12 * SR)], 0.35)
    if char == " ":
        th = _thock(rng, 150, 0.028, 0.5); y = S.lp(y, 3500) * 0.9
    elif char in ("\n", "enter"):
        th = _thock(rng, 130, 0.035, 0.65); y = S.lp(y, 4500) * 1.1
    else:
        th = _thock(rng, 240, 0.016, 0.38)
    n = max(len(y), len(th)); out = np.zeros((n, 2), np.float32)
    out[: len(y)] += y; out[: len(th)] += th
    out = S.eq(out, ("hp", 110), ("pk", 3000, 1.0, -2))
    return _fade(out) * (0.45 + 0.55 * strength) * rng.uniform(0.75, 1.0), int(0.003 * SR)


def click(strength=0.7, rng=None, **kw):
    d = L("x_UI_SFX_Set/mouseclick1.wav")[0]; u = L("x_UI_SFX_Set/mouserelease1.wav")[0]
    gap = int((0.085 + 0.03 * strength) * SR)
    n = gap + len(u) + 100
    out = np.zeros((max(n, len(d)), 2), np.float32)
    out[: len(d)] += _norm(d, 0.5)
    out[gap: gap + len(u)] += _norm(u, 0.28)
    th = _thock(rng, 170, 0.02, 0.25 + 0.45 * strength)
    out[: len(th)] += th
    return _fade(out) * (0.5 + 0.5 * strength), int(0.003 * SR)


def press(strength=0.7, rng=None, **kw):
    """soft physical press: low thud, a little skin/cloth, release tick."""
    n = int(0.35 * SR); t = np.arange(n) / SR
    f = 62 + 70 * np.exp(-t / 0.02)
    th = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / 0.07)
    out = _st(th * 0.6)
    c = _pick(L("x_RPGsounds_Kenney/OGG/cloth*.ogg"), rng)
    c = _norm(S.lp(c[: int(0.2 * SR)], 3000), 0.18)
    out[: len(c)] += c
    u = _norm(L("x_UI_SFX_Set/mouserelease1.wav")[0], 0.14)
    g = int(0.16 * SR); out[g: g + len(u)] += u[: n - g]
    return _fade(out) * (0.5 + 0.5 * strength), int(0.004 * SR)


def whoosh(strength=0.6, rng=None, dur=0.6, x=0.5, papery=False, **kw):
    dur = float(np.clip(dur, 0.2, 2.5))
    n = int(dur * SR); t = np.arange(n) / SR; u = t / dur
    peak = 0.55
    env = np.exp(-((u - peak) / (0.19 if not papery else 0.15)) ** 2)
    nz = rng.standard_normal((n, 2))
    fc = (500 if not papery else 1400) * 2 ** (2.3 * np.exp(-((u - peak) / 0.3) ** 2))
    out = np.zeros((n, 2)); blk = 256
    zi = np.zeros((2, 2)); zi2 = np.zeros((2, 2))
    for s in range(0, n, blk):
        f = float(fc[s])
        b, a = S.bq("bp", f, 0.9); seg, zi = signal.lfilter(b, a, nz[s:s + blk], axis=0, zi=zi)
        b2, a2 = S.bq("lp", min(f * 3, 16000), 0.7); seg, zi2 = signal.lfilter(b2, a2, seg, axis=0, zi=zi2)
        out[s:s + blk] = seg
    # the pass moves a little across the stereo field
    pn = (u - peak) * 0.9 * (1 if rng.random() < 0.5 else -1)
    out[:, 0] *= env * np.sqrt(np.clip(0.5 - pn / 2, 0, 1)); out[:, 1] *= env * np.sqrt(np.clip(0.5 + pn / 2, 0, 1))
    if not papery:
        lo = np.sin(2 * np.pi * np.cumsum(70 + 50 * env) / SR) * env ** 2 * 0.25
        out += lo[:, None]
    out = _norm(out.astype(np.float32), 0.45) * (0.4 + 0.6 * strength)
    return _fade(out, 0.01, 0.02), int(peak * n)


def flyby(strength=0.6, rng=None, dur=0.45, **kw):
    w, s = whoosh(strength, rng, dur=dur, papery=True)
    fl = _pick(L("x_RPGsounds_Kenney/OGG/bookFlip*.ogg") + L("x_casino/Audio/card-fan-*.ogg"), rng)
    fl = _norm(S.eq(S.repitch(fl, rng.uniform(-3, 3)), ("hp", 500)), 0.3)[: len(w)]
    st = max(0, s - len(fl) // 2)
    k = min(len(fl), len(w) - st)
    w[st: st + k] += fl[:k] * (0.4 + 0.5 * strength)
    return w, s


def land(strength=0.6, rng=None, **kw):
    """paper/card settles: real card/book contact + a small low thump that scales with size."""
    src = L("x_casino/Audio/card-place-*.ogg") + L("x_RPGsounds_Kenney/OGG/bookPlace*.ogg") if strength > 0.45 else L("x_casino/Audio/card-place-*.ogg") + L("x_casino/Audio/card-shove-*.ogg")
    y = _norm(S.repitch(_pick(src, rng), rng.uniform(-3, 2) - 2 * strength), 0.4)
    n = max(len(y), int(0.25 * SR)); out = np.zeros((n, 2), np.float32); out[: len(y)] += y
    t = np.arange(int(0.2 * SR)) / SR
    th = np.sin(2 * np.pi * np.cumsum(70 + 60 * np.exp(-t / 0.015)) / SR) * np.exp(-t / (0.03 + 0.04 * strength))
    out[: len(th)] += _st(th) * (0.1 + 0.5 * strength ** 1.5)
    out_ = _fade(S.eq(out, ("hp", 45), ("hs", 7000, 0.7, -2))) * (0.4 + 0.6 * strength)
    return out_, _onset(out_)


def fold(strength=0.6, rng=None, **kw):
    src = L("x_casino/Audio/card-slide-*.ogg") + L("x_RPGsounds_Kenney/OGG/bookFlip*.ogg")
    y = _norm(S.repitch(_pick(src, rng), rng.uniform(0, 5)), 0.4)[: int(0.28 * SR)]
    y = S.eq(y, ("hp", 700), ("pk", 4500, 1.0, 3))
    # crease: a tiny tick at the end of the motion
    tk = _thock(rng, 900, 0.004, 0.25)
    pos = int(len(y) * 0.6)
    out = np.zeros((max(len(y), pos + len(tk)), 2), np.float32); out[: len(y)] += y; out[pos: pos + len(tk)] += tk
    return _fade(out) * (0.4 + 0.6 * strength), pos


def rustle(strength=0.5, rng=None, dur=0.8, **kw):
    pool = L("x_casino/Audio/card-shuffle.ogg") + L("x_casino/Audio/card-fan-*.ogg") + L("x_RPGsounds_Kenney/OGG/bookFlip*.ogg") + L("x_casino/Audio/card-slide-*.ogg")
    n = int(dur * SR); out = np.zeros((n + SR, 2), np.float32)
    t = 0.0
    while t < dur:
        y = _norm(S.repitch(_pick(pool, rng), rng.uniform(-4, 4)), 0.3)[: int(0.5 * SR)]
        s = int(t * SR); out[s: s + len(y)] += S.pan(_fade(y, 0.01, 0.05), rng.uniform(-0.5, 0.5)) * rng.uniform(0.5, 1)
        t += rng.uniform(0.08, 0.22)
    out = out[:n]
    return _fade(S.eq(out, ("hp", 400)), 0.03, 0.12) * (0.35 + 0.65 * strength), 0


def impact(strength=0.8, rng=None, **kw):
    bd = S.perc("VSCO 1 Percussion/drums/bass/bdrum_f*.wav")[0][: int(1.6 * SR)].copy()
    n = len(bd); t = np.arange(n) / SR
    sub = np.sin(2 * np.pi * np.cumsum(38 + 75 * np.exp(-t / 0.05)) / SR) * np.exp(-t / 0.28)
    out = _norm(S.lp(bd, 2500), 0.5) + _st(sub) * 0.45
    bc = _norm(L("x_RPGsounds_Kenney/OGG/bookClose.ogg")[0], 0.35)
    out[: len(bc)] += S.eq(bc, ("hs", 5000, 0.7, -4))
    out = S.sat(out * 1.3, 1.2)
    out_ = _fade(out, 0.001, 0.2) * (0.35 + 0.65 * strength)
    return out_, _onset(out_)


def stamp(strength=0.7, rng=None, **kw):
    """a stamp coming down on paper: short woody thump, a slap of paper, no long tail."""
    n = int(0.28 * SR); t = np.arange(n) / SR
    f = 95 + 110 * np.exp(-t / 0.012)
    th = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / (0.035 + 0.03 * strength))
    out = _st(th * (0.35 + 0.35 * strength))
    kn = _norm(S.lp(_pick(S.perc("Percussion/LogDrumLo_MedM_v2_rr*_Sum.wav"), rng)[:n], 1500), 0.22)
    out[: len(kn)] += kn
    pp = _norm(S.repitch(_pick(L("x_RPGsounds_Kenney/OGG/bookPlace*.ogg") + L("x_RPGsounds_Kenney/OGG/bookClose.ogg"), rng), rng.uniform(-2, 2)), 0.3)[:n]
    out[: len(pp)] += S.eq(pp, ("hp", 300), ("hs", 6000, 0.7, -3))
    out_ = _fade(out, 0.001, 0.05) * (0.45 + 0.55 * strength)
    return out_, _onset(out_)




def tick(strength=0.5, rng=None, **kw):
    y = _pick(L("x_kenney_interfaceSounds/Audio/tick_*.ogg"), rng)
    y = _norm(S.repitch(y, rng.uniform(-1, 1)), 0.3)[: int(0.1 * SR)]
    out_ = _fade(S.eq(y, ("hp", 700))) * (0.4 + 0.6 * strength)
    return out_, _onset(out_)


def lens(strength=0.6, rng=None, dur=0.6, **kw):
    """glassy: a real glass tap, a soft glock A, and a thin rising ring."""
    g = _norm(_pick(L("x_kenney_interfaceSounds/Audio/glass_*.ogg"), rng), 0.25)
    n = int(max(dur, 0.4) * SR) + SR
    out = np.zeros((n, 2), np.float32); out[: len(g)] += g[:n]
    gl = S.inst("glock").note(S.n2m("A6"), 0.4, maxlen=1.5)
    out[: len(gl)] += gl[:n] * 0.5
    t = np.arange(int(dur * SR)) / SR; u = t / dur
    ring = np.sin(2 * np.pi * np.cumsum(1760 * 2 ** (u * 0.5)) / SR) * np.sin(np.pi * u) ** 2 * 0.05
    out[: len(ring)] += _st(ring)
    out_ = _fade(out, 0.002, 0.3) * (0.4 + 0.6 * strength)
    return out_, _onset(out_)


def wrench(strength=0.6, rng=None, dur=0.4, **kw):
    r = _pick(S.perc("VSCO 1 Percussion/varWood/ratchet*.wav"), rng)
    n = int(np.clip(dur, 0.12, 1.5) * SR)
    s = int(rng.uniform(0.05, 0.3) * SR)
    y = r[s: s + n]
    if len(y) < n:
        y = r[:n]
    y = S.eq(_norm(y, 0.4), ("hp", 300), ("hs", 6000, 0.7, -3))
    return _fade(y, 0.004, 0.03) * (0.4 + 0.6 * strength), 0


def lock(strength=0.7, rng=None, **kw):
    a = _norm(L("x_RPGsounds_Kenney/OGG/metalLatch.ogg")[0], 0.45)
    b = _norm(L("x_RPGsounds_Kenney/OGG/metalClick.ogg")[0], 0.3)
    n = max(len(a), int(0.3 * SR)); out = np.zeros((n, 2), np.float32); out[: len(a)] += a
    out[: min(len(b), n)] += b[:n] * 0.6
    t = np.arange(int(0.18 * SR)) / SR
    th = np.sin(2 * np.pi * np.cumsum(85 + 80 * np.exp(-t / 0.012)) / SR) * np.exp(-t / 0.05)
    out[: len(th)] += _st(th) * 0.45
    out_ = _fade(out) * (0.4 + 0.6 * strength)
    return out_, _onset(out_)


def boat(strength=0.6, rng=None, dur=1.2, **kw):
    """water lapping (filtered noise with slow swells and a few bubbles) and a soft wooden knock."""
    dur = float(np.clip(dur, 0.5, 4)); n = int(dur * SR); t = np.arange(n) / SR
    nz = rng.standard_normal((n, 2))
    lo = signal.sosfilt(signal.butter(2, [250, 1400], "bp", fs=SR, output="sos"), nz, axis=0)
    hi = signal.sosfilt(signal.butter(2, [2500, 7000], "bp", fs=SR, output="sos"), nz, axis=0)
    sw = (0.5 + 0.5 * np.sin(2 * np.pi * (1.1 * t + 0.2 * np.sin(2 * np.pi * 0.7 * t)) - 1.2)) ** 2
    sw2 = (0.5 + 0.5 * np.sin(2 * np.pi * 1.7 * t + 1.0)) ** 3
    out = lo * sw[:, None] * 0.5 + hi * sw2[:, None] * 0.18
    for _ in range(int(5 * dur)):
        b0 = int(rng.uniform(0, max(n - 4000, 1))); bl = int(rng.uniform(0.02, 0.05) * SR)
        tt = np.arange(bl) / SR; f0 = rng.uniform(350, 900)
        bub = np.sin(2 * np.pi * np.cumsum(f0 * (1 + 6 * tt)) / SR) * np.sin(np.pi * tt / tt[-1]) ** 2 * rng.uniform(0.1, 0.3)
        e = min(b0 + bl, n); out[b0:e] += S.pan(_st(bub), rng.uniform(-0.5, 0.5))[: e - b0]
    out = _norm(out.astype(np.float32), 0.3)
    kn = S.perc("Percussion/LogDrumLo_MedM_v1_rr1_Sum.wav")[0][: int(0.5 * SR)]
    kn = _norm(S.lp(kn, 1800), 0.3)
    k = min(len(kn), n); out[:k] += kn[:k]
    return _fade(out, 0.03, 0.3) * (0.4 + 0.6 * strength), 0


def pop(strength=0.5, rng=None, **kw):
    n = int(0.07 * SR); t = np.arange(n) / SR
    f0 = rng.uniform(380, 520)
    y = np.sin(2 * np.pi * np.cumsum(f0 * (1 + 9 * t)) / SR) * np.exp(-t / 0.014) * np.minimum(t / 0.002, 1)
    return _st(y * 0.4) * (0.4 + 0.6 * strength), int(0.002 * SR)


def swell(strength=0.6, rng=None, dur=1.5, **kw):
    """reverse-feel cymbal swell that ends on the cue."""
    c = S.perc("Percussion/susCymb1-cresc-Median_v1.wav")[0]
    env = np.abs(c).max(axis=1); pk = int(np.argmax(signal.fftconvolve(env, np.ones(2400) / 2400, "same")))
    n = int(dur * SR)
    y = c[max(pk - n, 0): pk + int(0.03 * SR)].copy()
    y = _fade(y, min(dur * 0.5, 0.6), 0.03)
    return _norm(S.eq(y, ("hp", 500)), 0.35) * (0.4 + 0.6 * strength), len(y) - int(0.03 * SR)


def sub(strength=0.7, rng=None, **kw):
    n = int(1.4 * SR); t = np.arange(n) / SR
    y = np.sin(2 * np.pi * np.cumsum(36 + 60 * np.exp(-t / 0.12)) / SR) * np.exp(-t / 0.4) * np.minimum(t / 0.004, 1)
    y += 0.2 * np.sin(4 * np.pi * np.cumsum(36 + 60 * np.exp(-t / 0.12)) / SR) * np.exp(-t / 0.2)
    return _st(np.tanh(y * 1.5) * 0.5) * (0.4 + 0.6 * strength), 0


# ---------- the Handoff brush kit ----------
_man = None
AG = {"handoff": "handoff", "investigator": "investigator", "fixer": "fixer", "reviewer": "reviewer", "security": "security",
      "release": "release", "qa": "qa", "test writer": "test-writer", "test-writer": "test-writer", "testwriter": "test-writer"}


def _kit(rel):
    global _man
    if _man is None:
        _man = json.load(open(os.path.join(KIT, "manifest.json")))["sounds"]
    y = S.load(os.path.join(KIT, "wav", rel + ".wav"), trim=False)
    return y * _man.get(rel, {}).get("gain", 0.6)


def state(strength=0.7, rng=None, agent="Handoff", state="done", dur=None, **kw):
    y = _kit(f"state/{AG[agent.lower()]}/{state}")
    if dur:
        n = int(dur * SR)
        if len(y) < n:
            y = np.concatenate([y] * (n // len(y) + 1))
        y = _fade(y[:n], 0.01, 0.4)
    elif state in ("thinking", "working", "waiting"):
        y = _fade(y[: int(2.0 * SR)], 0.01, 0.6)   # loops: one short phrase unless dur is given
    return y * (0.5 + 0.7 * strength), 0


def _kf(name):
    def f(strength=0.6, rng=None, **kw):
        return _kit(f"foley/{name}-{int(rng.integers(1, 5))}") * (0.5 + 0.8 * strength), 0
    return f


dab_throw, dab_catch, dab_land, lift = _kf("dab-throw"), _kf("dab-catch"), _kf("dab-land"), _kf("lift")


def stroke(strength=0.6, rng=None, dur=0.45, **kw):
    nm = ("stroke-short-" if dur < 0.55 else "stroke-long-") + ("fast" if strength > 0.55 else "slow")
    return _kit(f"foley/{nm}-{int(rng.integers(1, 5))}") * (0.5 + 0.8 * strength), 0


KINDS = dict(key=key, click=click, press=press, whoosh=whoosh, flyby=flyby, land=land, fold=fold, rustle=rustle, stamp=stamp,
             impact=impact, tick=tick, lens=lens, wrench=wrench, lock=lock, boat=boat, pop=pop, swell=swell, sub=sub, state=state,
             dab_throw=dab_throw, dab_catch=dab_catch, dab_land=dab_land, lift=lift, stroke=stroke)
# how loud each family sits in the effects bus (dB) and how much room it gets
LEVEL = dict(key=-4, click=1, press=0, whoosh=-3, flyby=-4, land=-1, fold=1, rustle=-7, stamp=-1, impact=2, tick=3, lens=-4, wrench=-4, lock=0, boat=1, pop=4, swell=-5, sub=0, state=-2, dab_throw=-3, dab_catch=-3, dab_land=-2, lift=-5, stroke=-4)
ROOM = dict(key=0.10, click=0.12, press=0.10, whoosh=0.15, flyby=0.15, land=0.2, fold=0.15, rustle=0.15, stamp=0.25, impact=0.25, tick=0.2,
            lens=0.35, wrench=0.15, lock=0.25, boat=0.2, pop=0.2, swell=0.2, sub=0.0, state=0.18, dab_throw=0.15, dab_catch=0.15, dab_land=0.15, lift=0.1, stroke=0.1)


def typing_times(t0, dur, n, rng):
    """human typing rhythm: bursts, a few hesitations."""
    gaps = rng.lognormal(0, 0.45, n)
    for i in range(n):
        if rng.random() < 0.12:
            gaps[i] *= 2.2
    ts = np.cumsum(gaps); ts = (ts - ts[0]) / max(ts[-1] - ts[0], 1e-6) * dur
    return t0 + ts
