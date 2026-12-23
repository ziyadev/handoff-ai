"""Second sample set for the Handoff films: drum kits, electric and upright bass, electric piano, guitars.
All CC0 (see LICENCES.md), in dl/sfz. Used together with synth.py."""
import os, re, glob
import numpy as np
from scipy import signal
import synth as S

SR = S.SR
Z = os.path.join(S.HERE, "dl/sfz")
BR = "karoryfer.big-rusty-drums/Samples/"; VD = "virtuosity_drums/Samples/"; SW = "karoryfer.swirly-drums/Samples/"


class Drum:
    """velocity-layered, round-robin one-shot. mics: [(glob with {v} for the layer token, gain)], first is the reference."""

    def __init__(self, pattern, extra=(), gain=1.0, tune=0.0, maxlen=None, norm=True):
        files = sorted(glob.glob(os.path.join(Z, pattern)))
        if not files:
            raise FileNotFoundError(pattern)
        lay = {}
        for f in files:
            m = re.search(r"vl(\d+)", os.path.basename(f)) or re.search(r"_v(\d+)[_.]", os.path.basename(f))
            lay.setdefault(int(m.group(1)) if m else 1, []).append(f)
        self.layers = [lay[k] for k in sorted(lay)]
        self.extra = extra; self.gain = gain; self.tune = tune; self.maxlen = maxlen
        self._rr = {}
        top = self._get(self.layers[-1][0])
        self.scale = (0.5 / (np.abs(top).max() + 1e-9)) if norm else 1.0

    def _get(self, f):
        y = S.load(f, tight=True)
        for (a, b, g) in self.extra:          # other microphones of the same hit: same file name in another folder
            f2 = f.replace(a, b)
            if os.path.exists(f2):
                z = S.load(f2, tight=True)
                n = max(len(y), len(z)); o = np.zeros((n, 2), np.float32); o[:len(y)] += y; o[:len(z)] += z * g
                y = o
        return y

    def hit(self, vel=0.8, rng=None, tune=None, dur=None):
        rng = rng or np.random.default_rng(0)
        nl = len(self.layers)
        li = min(nl - 1, int(vel * nl * 0.999))
        i = self._rr.get(li, int(rng.integers(0, len(self.layers[li])))); self._rr[li] = (i + 1) % len(self.layers[li])
        y = self._get(self.layers[li][i]) * self.scale * self.gain * (0.45 + 0.55 * vel)
        tn = self.tune if tune is None else tune
        if tn:
            y = S.repitch(y, tn)
        ml = dur or self.maxlen
        if ml and len(y) > int(ml * SR):
            y = y[: int(ml * SR)].copy(); f = min(int(0.03 * SR), len(y)); y[-f:] *= np.linspace(1, 0, f)[:, None] ** 2
        return y


_d = {}


def drum(name):
    if name in _d:
        return _d[name]
    D = Drum
    table = {
        # big rusty: a big dry rock kit
        "br_kick": lambda: D(BR + "kick_24/kick/kick/*.flac", extra=[("/kick/kick/kick/", "/kick/kick/oh/", 0.35)], maxlen=0.45),
        "br_snare": lambda: D(BR + "snare_14/center/top/*.flac", extra=[("/top/", "/btm/", 0.5), ("/top/", "/oh/", 0.45)], maxlen=0.6),
        "br_rim": lambda: D(BR + "snare_14/rimshot/top/*.flac", extra=[("/top/", "/btm/", 0.4), ("/top/", "/oh/", 0.45)], maxlen=0.6),
        "br_stick": lambda: D(BR + "snare_14/sidestick/top/*.flac", extra=[("/top/", "/oh/", 0.4)], maxlen=0.3),
        "br_brush": lambda: D(BR + "snare_14/brush/top/*.flac", extra=[("/top/", "/oh/", 0.5)], maxlen=0.5),
        "br_bdig": lambda: D(BR + "snare_14/bdig/top/*.flac", extra=[("/top/", "/oh/", 0.5)], maxlen=0.5),
        "br_tom15": lambda: D(BR + "tom_15/center/cl/*.flac", extra=[("/cl/", "/oh/", 0.4)], maxlen=0.9),
        "br_tom18": lambda: D(BR + "tom_18/center/cl/*.flac", extra=[("/cl/", "/oh/", 0.4)], maxlen=1.1),
        "br_crash": lambda: D(BR + "crash_17/cr/oh/*.flac", maxlen=3.5),
        # virtuosity: a tight jazz/funk kit
        "vd_kick": lambda: D(VD + "kickmic/kick/kickmic_kick_snoff_*.flac", extra=[("kickmic/kick/kickmic_", "mid/kick/mid_", 0.5)], maxlen=0.4),
        "vd_snare": lambda: D(VD + "mid/snare/mid_snare_center_*.flac", maxlen=0.5),
        "vd_rim": lambda: D(VD + "mid/snare/mid_snare_rimshot_*.flac", maxlen=0.5),
        "vd_stick": lambda: D(VD + "mid/snare/mid_snare_crossstick_*.flac", maxlen=0.3),
        "vd_ghost": lambda: D(VD + "mid/snare/mid_snare_offcenter_*.flac", maxlen=0.35),
        "vd_hh": lambda: D(VD + "mid/hh/mid_hh_closed_*.flac", maxlen=0.25),
        "vd_hh_half": lambda: D(VD + "mid/hh/mid_hh_half_*.flac", maxlen=0.5),
        "vd_hh_open": lambda: D(VD + "mid/hh/mid_hh_open_*.flac", maxlen=0.9),
        "vd_hh_pedal": lambda: D(VD + "mid/hh/mid_hh_pedal_*.flac", maxlen=0.25),
        "vd_ride": lambda: D(VD + "mid/ride/mid_ride_ride_*.flac", maxlen=1.6),
        "vd_bell": lambda: D(VD + "mid/ride/mid_ride_bell_*.flac", maxlen=1.6),
        "vd_crash": lambda: D(VD + "mid/crash/mid_crash_crash_*.flac", maxlen=3.5),
        "vd_htom": lambda: D(VD + "mid/htom/*.flac", maxlen=0.8),
        "vd_ltom": lambda: D(VD + "mid/ltom/*.flac", maxlen=1.0),
        # swirly: bright modern kit
        "sw_snare": lambda: D(SW + "snare_main/snare_hit_*_top.wav", extra=[("_top.wav", "_btm.wav", 0.6)], maxlen=0.5),
        "sw_hh": lambda: D(SW + "hat_closed/*.wav", maxlen=0.22),
        "sw_hh_tight": lambda: D(SW + "hat_tight/*.wav", maxlen=0.18),
        "sw_hh_open": lambda: D(SW + "hat_open/*.wav", maxlen=0.8),
        "sw_hh_foot": lambda: D(SW + "hat_foot/*.wav", maxlen=0.2),
        "sw_crash": lambda: D(SW + "crash/*.wav", maxlen=3.5),
        "sw_splash": lambda: D(SW + "splash/*.wav", maxlen=1.6),
        "sw_tom": lambda: D(SW + "tom_floor/*.wav", maxlen=1.0),
        "sw_cowbell": lambda: D(SW + "cowbell/*.wav", maxlen=0.5),
        "sw_ride": lambda: D(SW + "ride/*.wav", maxlen=1.6),
        # hand percussion
        "tamb": lambda: D(VD + "perc/close/tambourine/Tamb1_Shake_*.wav", maxlen=0.25),
        "shaker_d": lambda: D(VD + "perc/close/shaker/LShaker_Shake1D_*.wav", maxlen=0.2),
        "shaker_u": lambda: D(VD + "perc/close/shaker/LShaker_Shake1U_*.wav", maxlen=0.2),
        "cabasa": lambda: D(VD + "perc/close/cabasa/*.wav", maxlen=0.25),
        "cowbell": lambda: D(VD + "perc/close/cowbell/Cowbell1_Normal_*.wav", maxlen=0.5),
        "conga": lambda: D(VD + "perc/close/conga/Conga_22_HitN_*.wav", maxlen=0.6),
        "conga_hi": lambda: D(VD + "perc/close/conga/Conga_17_*.wav", maxlen=0.5),
        "tumba": lambda: D(VD + "perc/close/tumba/*.wav", maxlen=0.7),
        "bongo_h": lambda: D(VD + "perc/close/bongoh/*.wav", maxlen=0.4),
        "bongo_l": lambda: D(VD + "perc/close/bongol/*.wav", maxlen=0.4),
        "claves": lambda: D(VD + "perc/close/claves/*.wav", maxlen=0.3),
        "triangle": lambda: D(VD + "perc/close/triangle/Triangle1_Hit_*.wav", maxlen=1.2),
        "agogo_h": lambda: D(VD + "perc/close/agogo/Agogo_High_*.wav", maxlen=0.5),
        "agogo_l": lambda: D(VD + "perc/close/agogo/Agogo_Low_*.wav", maxlen=0.5),
        "vibraslap": lambda: D(VD + "perc/close/vibraslap/*.wav", maxlen=1.5),
    }
    _d[name] = table[name]()
    return _d[name]


def clap(rng, vel=0.8, n=4, spread=0.011, tail=0.11, f=(900, 3200)):
    """several hands: short noise bursts a few ms apart, then a short room tail. Different every time."""
    L = int((0.03 + n * spread + tail * 3) * SR); y = np.zeros((L, 2), np.float32)
    t = np.arange(L) / SR
    for k in range(n):
        t0 = k * spread * (0.6 + 0.8 * rng.random()) if k else 0.0
        e = np.where(t >= t0, np.exp(-(t - t0) / (0.0045 if k < n - 1 else tail * (0.8 + 0.4 * rng.random()))), 0)
        for c in range(2):
            y[:, c] += rng.standard_normal(L) * e * (0.7 + 0.5 * rng.random())
    fc = np.array(f) * (0.94 + 0.12 * rng.random())
    y = signal.sosfilt(signal.butter(2, fc, "bp", fs=SR, output="sos"), y, axis=0)
    y = y + 0.35 * signal.sosfilt(signal.butter(2, [3500, 9000], "bp", fs=SR, output="sos"), y, axis=0)
    y = np.tanh(y * 1.4) * 0.5 * (0.4 + 0.6 * vel)
    y[-200:] *= np.linspace(1, 0, 200)[:, None]
    return y.astype(np.float32)


def snap(rng, vel=0.8):
    """finger snap: a tight click with a small resonant body."""
    L = int(0.12 * SR); t = np.arange(L) / SR
    y = rng.standard_normal((L, 2)) * np.exp(-t / 0.006)[:, None]
    y = signal.sosfilt(signal.butter(2, [1800 * (0.95 + 0.1 * rng.random()), 4200], "bp", fs=SR, output="sos"), y, axis=0)
    y += 0.25 * np.sin(2 * np.pi * 2300 * t)[:, None] * np.exp(-t / 0.012)[:, None]
    return (np.tanh(y * 2) * 0.4 * (0.4 + 0.6 * vel)).astype(np.float32)


_i = {}
BRASS = {  # VSCO 2 CE brass: (files, octave correction, short notes?)
    "tpt_stac": ("Brass/Trumpet/stac/*.wav", 12, True), "tpt_sus": ("Brass/Trumpet/sus/*.wav", 12, False), "tpt_vib": ("Brass/Trumpet/susvib/*.wav", 12, False),
    "tpt_mute": ("Brass/Trumpet/harmonM-sus/*.wav", 12, False),
    "tbn_stac": ("Brass/Tenor Trombone/stac/*.wav", 12, True), "tbn_sus": ("Brass/Tenor Trombone/sus/*.wav", 12, False),
    "horn_sus": ("Brass/F Horn/sus/*.wav", 12, False), "horn_stac": ("Brass/F Horn/stac/*.wav", 12, True), "tuba_stac": ("Brass/Tuba/stac/*.wav", 12, True),
    "oboe_sus": ("Woodwinds/Oboe/Sus/*.wav", 0, False),
}


def _ent(pattern, rx, lmap=None, shift=0):
    out = []
    for p in sorted(glob.glob(os.path.join(Z, pattern))):
        m = re.search(rx, os.path.basename(p))
        if not m:
            continue
        d = m.groupdict()
        midi = int(d["m"]) if d.get("m") else S.n2m(d["n"][0].upper() + d["n"][1:])
        v = d.get("v")
        out.append((p, midi + shift, (lmap or {}).get(v, int(v) if v and v.isdigit() else 0)))
    return out


def inst(name):
    if name in _i:
        return _i[name]
    N = r"(?P<n>[a-g]b?\d)"
    if name == "ebass":          # electric bass, fingered, sustained
        i = S.Inst(_ent("karoryfer.growlybass/sustain/*.wav", "^" + N + r"_(?P<v>pp|p|f|ff)_", dict(pp=0, p=1, f=2, ff=3), shift=-12), tight=True)   # files are named an octave above what sounds
    elif name == "ebass_stac":
        i = S.Inst(_ent("karoryfer.growlybass/staccato/*.wav", "^" + N + "_staccato", shift=-12), tight=True)
    elif name == "ubass":        # upright bass, plucked
        i = S.Inst(_ent("karoryfer.meatbass/Samples/pizz/*.wav", "^" + N + r"_vl(?P<v>\d)"), tight=True)
    elif name == "rhodes":
        i = S.Inst(_ent("jlearman.jRhodes3d/jRhodes3d-st/*.flac", r"A_(?P<m>\d\d\d)__\w+?_(?P<v>\d)-ST"), tight=True)
    elif name == "agtr":         # steel-string acoustic guitar
        i = S.Inst(_ent("karoryfer.emilyguitar/notes/*.wav", "^" + N + r"_(?P<v>p|mp|mf|f)_", dict(p=0, mp=1, mf=2, f=3)), tight=True)
    elif name == "egtr":         # clean electric guitar, short notes
        i = S.Inst(_ent("karoryfer.black-and-green-guitars/Samples/green/stac/*.wav", "staccato_" + N), tight=True)
    elif name == "egtr2":
        i = S.Inst(_ent("karoryfer.black-and-green-guitars/Samples/black/stac/*.wav", "staccato_" + N), tight=True)
    elif name in BRASS:
        pat, sh, tight = BRASS[name]
        i = S.Inst([(p_, m_ + sh, l_) for p_, m_, l_ in S.scan(pat, r"_(?P<n>[A-G]#?\d)_v(?P<v>\d)")], tight=tight)
    else:
        raise KeyError(name)
    if not i.midis:
        raise RuntimeError("no samples for " + name)
    _i[name] = i
    return i


def duck_by(y, trig, depth_db=4.0, att=0.004, rel=0.16):
    """the kick makes room for itself: y dips by depth_db whenever trig (the kick track) hits."""
    e = S.env_follow(np.abs(trig).max(axis=1), att, rel)
    e = np.clip(e / (np.percentile(e[e > 1e-4], 90) + 1e-9), 0, 1) if (e > 1e-4).any() else e
    return y * S.db(-depth_db * e)[:, None].astype(np.float32)
