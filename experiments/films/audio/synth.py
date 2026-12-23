"""Small sample player and mixing toolbox for the Handoff films.
All sample material: VSCO 2 CE (CC0) in dl/vsco/repo. Everything else is computed here."""
import os, re, glob, hashlib, math
from fractions import Fraction
import numpy as np
import soundfile as sf
from scipy import signal

SR = 48000
HERE = os.path.dirname(os.path.abspath(__file__))
VS = os.path.join(HERE, "dl/vsco/repo")
CACHE = os.path.join(HERE, "cache")
os.makedirs(CACHE, exist_ok=True)

NOTE = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}


def n2m(name):
    m = re.fullmatch(r"([A-Ga-g])([#b]?)(-?\d)", name)
    v = NOTE[m.group(1).upper()] + {"#": 1, "b": -1, "": 0}[m.group(2)]
    return v + 12 * (int(m.group(3)) + 1)


def db(x):
    return 10 ** (x / 20)


# ---------- loading ----------
_mem = {}


def load(path, trim=True, norm=None, tight=False):
    """48 kHz stereo float32, start trimmed to the onset. tight: the attack (25% of peak) sits 4 ms in."""
    key = (path, trim, tight)
    if key in _mem:
        return _mem[key]
    h = hashlib.md5((path + str(trim) + str(tight) + str(os.path.getmtime(path))).encode()).hexdigest()
    cp = os.path.join(CACHE, h + ".npy")
    if os.path.exists(cp):
        y = np.load(cp)
    else:
        y, sr = sf.read(path, dtype="float32", always_2d=True)
        if y.shape[1] == 1:
            y = np.repeat(y, 2, axis=1)
        y = y[:, :2]
        if sr != SR:
            fr = Fraction(SR, sr)
            y = signal.resample_poly(y, fr.numerator, fr.denominator, axis=0).astype(np.float32)
        if trim and len(y):
            env = np.abs(y).max(axis=1)
            pk = env.max() + 1e-9
            # first sample above -34 dB of peak, back off 3 ms
            idx = np.argmax(env > pk * 0.02)
            s = max(0, idx - int(0.003 * SR))
            if tight:
                s = max(s, int(np.argmax(env > pk * 0.25)) - int(0.004 * SR))
            y = y[s:]
            # trim tail below -70 dB
            last = len(env[s:]) - np.argmax(env[s:][::-1] > pk * 0.0003)
            y = y[: max(last, 1)]
            y[: min(48, len(y))] *= np.linspace(0, 1, min(48, len(y)))[:, None]
        np.save(cp, y)
    _mem[key] = y
    return y


def repitch(y, semis):
    if abs(semis) < 1e-6:
        return y
    ratio = 2 ** (semis / 12)
    fr = Fraction(1 / ratio).limit_denominator(128)
    return signal.resample_poly(y, fr.numerator, fr.denominator, axis=0).astype(np.float32)


# ---------- filters / fx ----------
def bq(kind, f, q=0.707, g=0.0):
    w = 2 * math.pi * f / SR
    a = math.sin(w) / (2 * q)
    c = math.cos(w)
    A = 10 ** (g / 40)
    if kind == "lp":
        b = [(1 - c) / 2, 1 - c, (1 - c) / 2]; aa = [1 + a, -2 * c, 1 - a]
    elif kind == "hp":
        b = [(1 + c) / 2, -(1 + c), (1 + c) / 2]; aa = [1 + a, -2 * c, 1 - a]
    elif kind == "bp":
        b = [a, 0, -a]; aa = [1 + a, -2 * c, 1 - a]
    elif kind == "pk":
        b = [1 + a * A, -2 * c, 1 - a * A]; aa = [1 + a / A, -2 * c, 1 - a / A]
    elif kind == "ls":
        s = 2 * math.sqrt(A) * a
        b = [A * ((A + 1) - (A - 1) * c + s), 2 * A * ((A - 1) - (A + 1) * c), A * ((A + 1) - (A - 1) * c - s)]
        aa = [(A + 1) + (A - 1) * c + s, -2 * ((A - 1) + (A + 1) * c), (A + 1) + (A - 1) * c - s]
    elif kind == "hs":
        s = 2 * math.sqrt(A) * a
        b = [A * ((A + 1) + (A - 1) * c + s), -2 * A * ((A - 1) + (A + 1) * c), A * ((A + 1) + (A - 1) * c - s)]
        aa = [(A + 1) - (A - 1) * c + s, 2 * ((A - 1) - (A + 1) * c), (A + 1) - (A - 1) * c - s]
    b = np.array(b) / aa[0]; aa = np.array(aa) / aa[0]
    return b, aa


def eq(y, *bands):
    """bands: (kind, f, q, gain)"""
    for band in bands:
        kind, f = band[0], band[1]
        q = band[2] if len(band) > 2 else 0.707
        g = band[3] if len(band) > 3 else 0.0
        b, a = bq(kind, f, q, g)
        y = signal.lfilter(b, a, y, axis=0)
    return y.astype(np.float32)


def lp(y, f, order=2):
    sos = signal.butter(order, min(f, SR * 0.49), "lp", fs=SR, output="sos")
    return signal.sosfilt(sos, y, axis=0).astype(np.float32)


def hp(y, f, order=2):
    sos = signal.butter(order, f, "hp", fs=SR, output="sos")
    return signal.sosfilt(sos, y, axis=0).astype(np.float32)


def sweep_lp(y, f0, f1, curve=1.0, block=256, q=0.8):
    """time-varying low-pass (block-wise biquad with state carried)."""
    out = np.zeros_like(y)
    n = len(y)
    zi = np.zeros((2, y.shape[1]))
    for s in range(0, n, block):
        u = (s / max(n - 1, 1)) ** curve
        f = f0 * (f1 / f0) ** u
        b, a = bq("lp", min(f, SR * 0.45), q)
        seg, zi = signal.lfilter(b, a, y[s:s + block], axis=0, zi=zi)
        out[s:s + block] = seg
    return out.astype(np.float32)


def pan(y, p):
    """p -1..1, constant power; keeps stereo samples' width."""
    if y.ndim == 1:
        y = np.stack([y, y], axis=1)
    a = (p + 1) * math.pi / 4
    l, r = math.cos(a) * 1.4142, math.sin(a) * 1.4142
    return (y * np.array([l, r], dtype=np.float32)).astype(np.float32)


def width(y, w):
    m = (y[:, 0] + y[:, 1]) / 2; s = (y[:, 0] - y[:, 1]) / 2 * w
    return np.stack([m + s, m - s], axis=1).astype(np.float32)


def sat(y, drive=1.0):
    return (np.tanh(y * drive) / math.tanh(drive) if drive > 0 else y).astype(np.float32)


def env_follow(x, att, rel):
    """peak envelope with attack/release (seconds) on mono abs signal; vectorised in blocks via python loop on decimated signal."""
    d = 16
    xa = np.abs(x)
    pad = (-len(xa)) % d
    xd = np.pad(xa, (0, pad)).reshape(-1, d).max(axis=1)
    ca = math.exp(-1 / (att * SR / d + 1e-9)); cr = math.exp(-1 / (rel * SR / d + 1e-9))
    e = np.empty_like(xd); v = 0.0
    for i, s in enumerate(xd):
        v = ca * v + (1 - ca) * s if s > v else cr * v + (1 - cr) * s
        e[i] = v
    return np.repeat(e, d)[: len(x)]


def comp(y, thr=-18, ratio=3, att=0.01, rel=0.15, makeup=0.0, knee=6, sc=None, mix=1.0):
    key = sc if sc is not None else y
    m = np.abs(key).max(axis=1) if key.ndim == 2 else np.abs(key)
    e = 20 * np.log10(env_follow(m, att, rel) + 1e-7)
    over = e - thr
    gr = np.where(over <= -knee / 2, 0, np.where(over >= knee / 2, over * (1 - 1 / ratio), (1 - 1 / ratio) * (over + knee / 2) ** 2 / (2 * knee)))
    g = db(-gr + makeup).astype(np.float32)
    out = y * g[: len(y), None]
    return (mix * out + (1 - mix) * y).astype(np.float32)


_ir = {}


def make_ir(rt=1.6, pre=0.012, bright=6000, dark=1800, seed=1, size=1.0, er=True):
    """Stereo room impulse: sparse early reflections + velvet-ish noise tail, highs decay faster."""
    k = (rt, pre, bright, dark, seed, size, er)
    if k in _ir:
        return _ir[k]
    rng = np.random.default_rng(seed)
    n = int((rt * 1.5 + pre) * SR)
    t = np.arange(n) / SR
    ir = np.zeros((n, 2), dtype=np.float64)
    noise = rng.standard_normal((n, 2))
    # frequency dependent decay: split into 3 bands
    lo = signal.sosfilt(signal.butter(2, 400, "lp", fs=SR, output="sos"), noise, axis=0)
    mid = signal.sosfilt(signal.butter(2, [400, 3000], "bp", fs=SR, output="sos"), noise, axis=0)
    hi = signal.sosfilt(signal.butter(2, [3000, bright * 2], "bp", fs=SR, output="sos"), noise, axis=0)
    dec = lambda r: np.exp(-6.91 * t / r)[:, None]
    tail = lo * dec(rt * 1.15) * 0.9 + mid * dec(rt) + hi * dec(rt * 0.45) * 0.8
    build = np.clip(t / (0.03 * size), 0, 1)[:, None] ** 1.5
    tail *= build
    if er:
        for i in range(14):
            d = pre + rng.uniform(0.004, 0.07) * size
            for ch in range(2):
                dd = int((d + rng.uniform(0, 0.002)) * SR)
                ir[dd, ch] += rng.choice([-1, 1]) * 0.5 * 0.82 ** i * rng.uniform(0.5, 1)
        ir = signal.sosfilt(signal.butter(1, bright, "lp", fs=SR, output="sos"), ir, axis=0)
    p = int(pre * SR)
    ir[p:] += tail[: n - p] * 0.11
    ir = signal.sosfilt(signal.butter(2, 180, "hp", fs=SR, output="sos"), ir, axis=0)
    ir /= np.sqrt((ir ** 2).sum(axis=0)).mean()
    _ir[k] = ir.astype(np.float32)
    return _ir[k]


def reverb(y, **kw):
    ir = make_ir(**kw)
    out = np.stack([signal.fftconvolve(y[:, c], ir[:, c]) for c in range(2)], axis=1)
    return out[: len(y)].astype(np.float32)


def delay(y, time, fb=0.35, mixv=1.0, lpf=3500, ping=True):
    n = len(y); d = int(time * SR)
    out = np.zeros_like(y)
    cur = lp(y, lpf)
    k = 0
    while np.abs(cur).max() > 1e-4 and k < 12:
        k += 1
        sh = np.zeros_like(y)
        if d * k >= n:
            break
        seg = cur[: n - d * k]
        if ping and k % 2 == 1:
            seg = seg[:, ::-1]
        sh[d * k:] = seg
        out += sh * (fb ** (k - 1))
        cur = lp(cur, lpf * 0.85)
    return (out * mixv).astype(np.float32)


# ---------- instruments ----------
class Inst:
    """Pitched multisample. files: list of (path, midi, layer_index 0..1, rr)."""

    def __init__(self, entries, gain=1.0, ref_rms=0.1, tune=0.0, tight=False):
        self.tight = tight
        self.by = {}
        for path, midi, layer in entries:
            self.by.setdefault(midi, {}).setdefault(layer, []).append(path)
        self.midis = sorted(self.by)
        self.gain = gain
        self.ref = ref_rms
        self.tune = tune
        self._rr = {}
        self._norm = {}

    def sample(self, midi, vel, rng):
        src = min(self.midis, key=lambda m: (abs(m - midi), m))
        layers = sorted(self.by[src])
        li = layers[min(len(layers) - 1, int(vel * len(layers) * 0.999))]
        paths = self.by[src][li]
        k = (src, li)
        i = self._rr.get(k, rng.integers(0, len(paths)))
        self._rr[k] = (i + 1) % len(paths)
        p = paths[i]
        y = load(p, tight=self.tight)
        if p not in self._norm:
            seg = y[: int(0.25 * SR)]
            self._norm[p] = self.ref / (np.sqrt((seg ** 2).mean()) + 1e-6)
        y = y * self._norm[p]
        return repitch(y, midi - src + self.tune), len(layers)

    def note(self, midi, vel=0.7, dur=None, rng=None, rel=0.08, dark=True, maxlen=8.0, attack=0.0):
        rng = rng or np.random.default_rng(0)
        y, nl = self.sample(midi, vel, rng)
        y = y[: int(maxlen * SR)].copy()
        # velocity: level and tone. with few layers, lean more on tone shaping
        g = 0.16 + 0.84 * vel ** 1.4
        y *= g * self.gain
        if dark:
            fc = 1400 * 2 ** (vel * 4.2 + (midi - 48) / 24)
            if fc < 16000:
                y = lp(y, fc, 1)
        if attack > 0:
            a = min(int(attack * SR), len(y))
            y[:a] *= (np.linspace(0, 1, a) ** 1.5)[:, None]
        if dur is not None:
            n = int(dur * SR); r = int(rel * SR)
            if n < len(y):
                y = y[: n + r]
                rr = len(y) - n
                if rr > 0:
                    y[n:] *= (np.linspace(1, 0, rr) ** 2)[:, None]
        else:
            r = min(int(0.03 * SR), len(y))
            y[-r:] *= np.linspace(1, 0, r)[:, None]
        return y


def scan(pattern, rx, layer_map=None):
    """rx must capture note name (group 'n') and optionally layer (group 'v')."""
    out = []
    for p in sorted(glob.glob(os.path.join(VS, pattern))):
        m = re.search(rx, os.path.basename(p))
        if not m:
            continue
        d = m.groupdict()
        midi = n2m(d["n"])
        v = d.get("v")
        layer = (layer_map or {}).get(v, int(v) if v and v.isdigit() else 0)
        out.append((p, midi, layer))
    return out


_insts = {}


def inst(name):
    if name in _insts:
        return _insts[name]
    R = r"_(?P<n>[A-G]#?\d)_v(?P<v>\d)"
    if name == "cello_pizz":
        i = Inst(scan("Strings/Cello Section/pizzT/*.wav", R))
    elif name == "bass_pizz":
        i = Inst(scan("Strings/Solo Contrabass/Pizz/*.wav", R))
    elif name == "violin_pizz":
        i = Inst(scan("Strings/Violin Section/Pizz/*.wav", R))
    elif name == "viola_pizz":
        i = Inst(scan("Strings/Viola Section/pizz/*.wav", R))
    elif name == "cello_sus":
        i = Inst(scan("Strings/Cello Section/susvib/*.wav", R))
    elif name == "viola_sus":
        i = Inst(scan("Strings/Viola Section/susvib/*.wav", R))
    elif name == "violin_sus":
        i = Inst(scan("Strings/Violin Section/susVib/*.wav", R))
    elif name == "bass_sus":
        i = Inst(scan("Strings/Solo Contrabass/SusNV/*.wav", R))
    elif name == "cello_spic":
        i = Inst(scan("Strings/Cello Section/spic/*.wav", R))
    elif name == "cello_trem":
        i = Inst(scan("Strings/Cello Section/trem/*.wav", R))
    elif name == "violin_trem":
        i = Inst(scan("Strings/Violin Section/Trem/*.wav", R))
    elif name == "harp":
        i = Inst(scan("Strings/Harp/*.wav", r"_(?P<n>[A-G]#?\d)_"))
    elif name == "marimba":
        i = Inst(scan("Percussion/Marimba/*.wav", r"_(?P<n>[A-G]#?\d)_"))
    elif name == "xylo":
        i = Inst(scan("Percussion/Xylo/*.wav", r"_(?P<n>[A-G]#?\d)_"))
    elif name == "glock":
        i = Inst(scan("Percussion/Glock/*.wav", r"_(?P<n>[A-G]#?\d)\."))
    elif name == "clar_stac":
        i = Inst(scan("Woodwinds/Clarinet/stac/*.wav", R))
    elif name == "clar_sus":
        i = Inst(scan("Woodwinds/Clarinet/susLong/*.wav", R))
    elif name == "bsn_stac":
        i = Inst(scan("Woodwinds/Bassoon/stac/*.wav", R))
    elif name == "flute_sus":
        i = Inst(scan("Woodwinds/Flute/susvib/*.wav", R))
    elif name == "piano":
        ent = []
        for p in sorted(glob.glob(os.path.join(VS, "Keys/Upright Piano/Player_dyn*_rr1_*.wav"))):
            m = re.search(r"dyn(\d)_rr1_(\d+)", p)
            ent.append((p, min(21 + 2 * int(m.group(2)), 108), int(m.group(1))))
        i = Inst(ent)
    else:
        raise KeyError(name)
    if not i.midis:
        raise RuntimeError("no samples for " + name)
    i.tight = name in ("cello_pizz", "bass_pizz", "violin_pizz", "viola_pizz", "harp", "marimba", "xylo", "glock", "piano", "clar_stac", "bsn_stac", "cello_spic")
    _insts[name] = i
    return i


def perc(rel):
    """one-shot by relative path (glob ok -> list)."""
    ps = sorted(glob.glob(os.path.join(VS, rel)))
    if not ps:
        raise FileNotFoundError(rel)
    return [load(p, tight=True) for p in ps]


# ---------- track / timeline ----------
class Track:
    def __init__(self, dur, name=""):
        self.buf = np.zeros((int(dur * SR) + SR * 6, 2), dtype=np.float32)
        self.name = name

    def add(self, y, t, gain=1.0, p=0.0):
        if y.ndim == 1:
            y = np.stack([y, y], axis=1)
        s = int(round(t * SR))
        if s < 0:
            y = y[-s:]; s = 0
        e = min(s + len(y), len(self.buf))
        if e <= s:
            return
        seg = y[: e - s]
        if p != 0.0:
            seg = pan(seg, p)
        self.buf[s:e] += seg * gain

    def cut(self, t0, t1=None, fade=0.004):
        """hard silence from t0 (to t1) with a tiny fade to avoid clicks."""
        s = int(t0 * SR); f = int(fade * SR)
        e = len(self.buf) if t1 is None else int(t1 * SR)
        self.buf[max(s - f, 0):s] *= np.linspace(1, 0, s - max(s - f, 0))[:, None]
        self.buf[s:e] = 0


def kick(f0=150, f1=48, dur=0.32, click=0.5, tone=1.0, seed=0):
    t = np.arange(int(dur * SR)) / SR
    f = f1 + (f0 - f1) * np.exp(-t / 0.028)
    ph = 2 * np.pi * np.cumsum(f) / SR
    y = np.sin(ph) * np.exp(-t / (dur * 0.33)) * tone
    rng = np.random.default_rng(seed)
    c = rng.standard_normal(len(t)) * np.exp(-t / 0.004) * click
    c = signal.sosfilt(signal.butter(2, [1500, 6000], "bp", fs=SR, output="sos"), c)
    y = np.tanh((y + c * 0.5) * 1.6) / 1.2
    y[-200:] *= np.linspace(1, 0, 200)
    return np.stack([y, y], axis=1).astype(np.float32)


def sine_bass(midi, dur, vel=0.7, harm=0.25, att=0.006, rel=0.06):
    f = 440 * 2 ** ((midi - 69) / 12)
    n = int((dur + rel) * SR); t = np.arange(n) / SR
    y = np.sin(2 * np.pi * f * t) + harm * np.sin(4 * np.pi * f * t) + harm * 0.4 * np.sin(6 * np.pi * f * t)
    e = np.minimum(t / att, 1) * np.exp(-t / max(dur * 1.2, 0.2))
    e[int(dur * SR):] *= np.linspace(1, 0, n - int(dur * SR))
    y = np.tanh(y * e * 1.3) * vel
    return np.stack([y, y], axis=1).astype(np.float32)


def pad(midis, dur, att=1.5, rel=2.0, bright=1200, detune=0.06, seed=0, vib=0.0):
    """soft warm pad: detuned saws through low-pass, slow drift."""
    rng = np.random.default_rng(seed)
    n = int((dur + rel) * SR); t = np.arange(n) / SR
    out = np.zeros((n, 2))
    for m in midis:
        f = 440 * 2 ** ((m - 69) / 12)
        for k in range(4):
            det = 2 ** (rng.uniform(-detune, detune) / 12)
            drift = 1 + 0.0015 * np.sin(2 * np.pi * rng.uniform(0.08, 0.3) * t + rng.uniform(0, 6.28))
            ph = 2 * np.pi * np.cumsum(f * det * drift) / SR + rng.uniform(0, 6.28)
            saw = np.zeros(n)
            for h in range(1, int(min(14, (SR / 2.5) / f)) + 1):
                saw += np.sin(h * ph) / h * (1.0 if h % 2 else 0.6)
            pp = rng.uniform(-0.8, 0.8)
            out[:, 0] += saw * (1 - pp) / 2; out[:, 1] += saw * (1 + pp) / 2
    e = np.minimum(t / att, 1) ** 1.5
    r0 = int(dur * SR)
    e[r0:] *= np.linspace(1, 0, n - r0) ** 2
    out = lp((out * e[:, None]).astype(np.float32), bright, 2)
    return out / (len(midis) * 2.5)


def limiter(y, ceiling_db=-1.2, look=0.004, rel=0.12):
    """look-ahead peak limiter on 4x oversampled peak estimate."""
    c = db(ceiling_db)
    up = signal.resample_poly(y, 4, 1, axis=0)
    pk = np.abs(up).max(axis=1)
    pk = pk[: len(y) * 4].reshape(-1, 4).max(axis=1)
    L = int(look * SR)
    need = np.minimum(1.0, c / (pk + 1e-9))
    # min over lookahead window then smooth
    from scipy.ndimage import minimum_filter1d, uniform_filter1d
    g = minimum_filter1d(need, size=2 * L + 1, mode="nearest")
    # release smoothing
    cr = math.exp(-1 / (rel * SR))
    d = 32
    gd = g[: len(g) // d * d].reshape(-1, d).min(axis=1)
    out = np.empty_like(gd); v = 1.0
    crd = cr ** d
    for i, s in enumerate(gd):
        v = s if s < v else crd * v + (1 - crd) * s
        out[i] = v
    gs = np.repeat(out, d)
    gs = np.pad(gs, (0, len(y) - len(gs)), mode="edge")
    gs = np.minimum(uniform_filter1d(gs, size=L, mode="nearest"), g)
    return (y * gs[:, None]).astype(np.float32), float(20 * np.log10(gs.min() + 1e-9))


def true_peak_db(y):
    up = signal.resample_poly(y, 4, 1, axis=0)
    return float(20 * np.log10(np.abs(up).max() + 1e-12))


def lufs(y):
    import pyloudnorm as pyln
    return float(pyln.Meter(SR).integrated_loudness(y.astype(np.float64)))


def write(path, y, bits="PCM_24"):
    sf.write(path, y, SR, subtype=bits)


class Human:
    """timing and velocity like a player: slight drift, push/pull per instrument, accents."""

    def __init__(self, seed=0, jitter=0.006, lag=0.0, vel_sd=0.06):
        self.rng = np.random.default_rng(seed)
        self.jitter = jitter; self.lag = lag; self.vel_sd = vel_sd
        self.drift = 0.0

    def t(self, t):
        self.drift = 0.85 * self.drift + self.rng.normal(0, self.jitter * 0.5)
        return t + self.lag + self.drift + self.rng.normal(0, self.jitter * 0.6)

    def v(self, v):
        return float(np.clip(v + self.rng.normal(0, self.vel_sd), 0.05, 1.0))


def comp_gain(y, thr=-18, ratio=2, att=0.03, rel=0.25, knee=6):
    m = np.abs(y).max(axis=1)
    e = 20 * np.log10(env_follow(m, att, rel) + 1e-7)
    over = e - thr
    gr = np.where(over <= -knee / 2, 0, np.where(over >= knee / 2, over * (1 - 1 / ratio), (1 - 1 / ratio) * (over + knee / 2) ** 2 / (2 * knee)))
    return db(-gr).astype(np.float32)


class Mix:
    """tracks -> stems (with their own reverb returns) -> shared bus gain."""
    STEMS = ("perc", "low", "music")

    def __init__(self, dur, room=None, hall=None):
        self.dur = dur
        self.tr = {}
        self.room = room or dict(rt=0.9, pre=0.008, bright=7000, seed=3, size=0.8)
        self.hall = hall or dict(rt=2.4, pre=0.022, bright=5000, seed=5, size=1.4)

    def track(self, name, stem="music", room=0.12, hall=0.0, gain=1.0, fx=None):
        t = Track(self.dur, name)
        self.tr[name] = dict(t=t, stem=stem, room=room, hall=hall, gain=gain, fx=fx)
        return t

    def render(self, bus_thr=-16, bus_ratio=1.8, post=None):
        n = int(self.dur * SR)
        stems = {s: np.zeros((n, 2), np.float32) for s in self.STEMS}
        rin = {s: np.zeros((n, 2), np.float32) for s in self.STEMS}
        hin = {s: np.zeros((n, 2), np.float32) for s in self.STEMS}
        for name, d in self.tr.items():
            y = d["t"].buf[:n]
            if d["fx"]:
                y = d["fx"](y)[:n]
            y = y * d["gain"]
            stems[d["stem"]] += y
            if d["room"]:
                rin[d["stem"]] += y * d["room"]
            if d["hall"]:
                hin[d["stem"]] += y * d["hall"]
        for s in self.STEMS:
            if np.abs(rin[s]).max() > 0:
                stems[s] += reverb(rin[s], **self.room)
            if np.abs(hin[s]).max() > 0:
                stems[s] += reverb(hin[s], **self.hall)
        if post:
            stems = post(stems)
        full = sum(stems.values())
        g = comp_gain(full, thr=bus_thr, ratio=bus_ratio)
        for s in stems:
            stems[s] = stems[s] * g[:, None]
        return stems


def softclip(y, thr):
    """transparent below ~0.6*thr, rounds peaks off above."""
    return (thr * np.tanh(y / thr)).astype(np.float32)


def tame(stems, crest_db=13.0):
    """round off stray transients per stem so the music has the density of a finished record (PLR about 10-13)."""
    for k, y in stems.items():
        m = np.abs(y).max(axis=1)
        act = m > 10 ** (-50 / 20)
        if act.sum() < SR:
            continue
        rms = np.sqrt((y[act] ** 2).mean())
        stems[k] = softclip(y, rms * 10 ** (crest_db / 20))
    return stems


def save_stems(stems, outdir, target_lufs=-16.0, silences=(), crest_db=13.0, air_db=3.5):
    """normalise the sum to target loudness (same gain on every stem), write stems + music.wav"""
    os.makedirs(outdir, exist_ok=True)
    if air_db:   # the samples are close and dark; a broad shelf brings the top octave to where finished records have it
        stems = {k: (eq(v, ("hs", 6500, 0.7, air_db)) if k != "low" else v) for k, v in stems.items()}
    if crest_db:
        stems = tame(stems, crest_db)
    full = sum(stems.values())
    L = lufs(full)
    g = db(target_lufs - L)
    pk = np.abs(full).max() * g
    if pk > 0.89:
        g *= 0.89 / pk
    for s in stems:
        y = stems[s] * g
        for (a, b) in silences:
            i0 = int(a * SR); f = min(int(0.012 * SR), i0)
            y[i0 - f:i0] *= (np.linspace(1, 0, f) ** 2)[:, None]
            y[i0:int(b * SR)] = 0
        stems[s] = y
        write(os.path.join(outdir, f"stem_{s}.wav"), y)
    full = sum(stems.values())
    write(os.path.join(outdir, "music.wav"), full)
    print(outdir, "LUFS %.1f peak %.1f dBFS dur %.2f" % (lufs(full), 20 * np.log10(np.abs(full).max()), len(full) / SR))
    return full


def dom_pitch(y, lo=60, hi=3000):
    """dominant spectral peak (Hz) of a one-shot, by parabolic interpolation."""
    m = y.mean(axis=1)[: int(0.6 * SR)]
    n = 1 << 16
    sp = np.abs(np.fft.rfft(m * np.hanning(len(m)), n)); fr = np.fft.rfftfreq(n, 1 / SR)
    sel = (fr >= lo) & (fr <= hi)
    i = np.argmax(sp * sel)
    if 0 < i < len(sp) - 1:
        a, b, c = np.log(sp[i - 1] + 1e-12), np.log(sp[i] + 1e-12), np.log(sp[i + 1] + 1e-12)
        i = i + 0.5 * (a - c) / (a - 2 * b + c)
    return float(i * SR / n)


def tuned(samples, pcs=(2, 4, 6, 9, 11), lo=60, hi=3000, maxshift=2.5):
    """shift each one-shot by the smallest amount that puts its dominant pitch on one of the pitch classes (default D E F# A B)."""
    out = []
    for y in samples:
        f = dom_pitch(y, lo, hi)
        midi = 69 + 12 * math.log2(f / 440)
        best = min((d for d in ((pc - midi) % 12 for pc in pcs)), key=lambda d: min(d, 12 - d))
        sh = best if best <= 6 else best - 12
        out.append(repitch(y, sh) if abs(sh) <= maxshift and abs(sh) > 0.08 else y)
    return out
