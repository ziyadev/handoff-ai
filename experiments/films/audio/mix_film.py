#!/usr/bin/env python3
"""Final mixer for the Handoff films.

  .venv/bin/python mix_film.py --film 2 --cues ../film2/cues.json --out film2/mix.wav
  .venv/bin/python mix_film.py --music-dir film1 --voice film1/voice.wav --cues ../film1/cues.json --out film1/mix.wav

Takes the music stems (stem_perc/low/music.wav in the music dir), the voice (optional) and the picture's
cues.json ([{t, kind, strength, x, ...}], see AUDIO.md) and writes mix.wav: voice on top (the music ducks,
most in the speech band), effects in sync and tucked in, about -14 LUFS integrated, true peak below -1 dBTP,
bass in mono, stereo that folds down safely. Prints a report and writes <out>.report.json."""
import os, sys, json, argparse, shutil, subprocess
import numpy as np
from scipy import signal
import soundfile as sf
import synth as S
import sfx as X

SR = S.SR
HERE = os.path.dirname(os.path.abspath(__file__))


def rd(path, n=None):
    y, sr = sf.read(path, dtype="float32", always_2d=True)
    if sr != SR:
        y = signal.resample_poly(y, SR, sr, axis=0).astype(np.float32)
    if y.shape[1] == 1:
        y = np.repeat(y, 2, axis=1)
    if n is not None:
        y = y[:n] if len(y) >= n else np.pad(y, ((0, n - len(y)), (0, 0)))
    return y


def speech_env(v, look=0.06, att=0.03, rel=0.35):
    """0..1 smooth 'someone is speaking' curve, opening a little before each word."""
    m = np.abs(v).max(axis=1)
    e = S.env_follow(m, att, rel)
    ref = np.percentile(e[e > 1e-4], 70) if (e > 1e-4).any() else 1.0
    g = np.clip(e / (ref * 0.35), 0, 1)
    k = int(look * SR)
    g = np.concatenate([g[k:], np.zeros(k)])
    from scipy.ndimage import maximum_filter1d, uniform_filter1d
    g = maximum_filter1d(g, size=int(0.12 * SR))          # hold across syllable gaps
    g = uniform_filter1d(g, size=int(0.10 * SR))
    return g.astype(np.float32)


def band_split(y, f1=250, f2=5000):
    lo = S.lp(y, f1, 2); hi = S.hp(y, f2, 2)
    return lo, y - lo - hi, hi


# where each family should sit against the music at its moment (dB, 0.5-8 kHz); the mixer moves each cue at most +-9 dB to get there
TARGET = dict(key=-5, click=0, press=-3, whoosh=-5, flyby=-6, land=-5, fold=-6, rustle=-9, stamp=-3, impact=2, tick=-8, lens=-5, wrench=-6, lock=-2,
              boat=-7, pop=-7, swell=-8, sub=0, state=-6, dab_throw=-8, dab_catch=-7, dab_land=-6, lift=-10, stroke=-8)
SHORT = ("key", "click", "tick", "land", "stamp", "lock", "pop", "fold", "impact", "press")


def render_cues(cues, n, seed=7, bed=None):
    rng = np.random.default_rng(seed)
    dry = np.zeros((n, 2), np.float32); wet_in = np.zeros((n, 2), np.float32)
    skipped = []; counts = {}; silences = []; adjs = {}
    exp = []
    for c in cues:
        if c.get("kind") == "typing":
            nn = int(c.get("n") or max(2, round(float(c.get("dur", 1.0)) * 7.5)))
            for t in X.typing_times(float(c["t"]), float(c.get("dur", 1.0)), nn, rng):
                exp.append(dict(t=float(t), kind="key", strength=c.get("strength", 0.6), x=c.get("x", 0.5)))
        else:
            exp.append(c)
    exp.sort(key=lambda c: c.get("t", 0))
    recent = []
    for c in exp:
        kind = c.get("kind"); t = float(c.get("t", -1))
        if kind == "silence":
            silences.append((t, t + float(c.get("dur", 1.0)))); continue
        if kind not in X.KINDS or t < 0 or t > n / SR:
            skipped.append(c); continue
        recent = [r for r in recent if t - r < 1.0]
        if len(recent) >= 14 and kind not in ("click", "impact", "stamp", "press", "state"):
            skipped.append(dict(c, why="too dense")); continue
        recent.append(t)
        st = float(np.clip(c.get("strength", 0.6), 0, 1)); x = float(np.clip(c.get("x", 0.5), 0, 1))
        kw = {k: v for k, v in c.items() if k not in ("t", "kind", "strength", "x")}
        try:
            y, sync = X.KINDS[kind](strength=st, rng=rng, x=x, **kw)
        except Exception as e:  # a bad cue must never stop a mix
            skipped.append(dict(c, why=repr(e)[:80])); continue
        y = S.pan(y, (x - 0.5) * 0.9) * S.db(X.LEVEL.get(kind, -8))      # narrow panning: +-0.45
        if bed is not None:
            w0 = int(round(t * SR)); w1 = w0 + int((0.04 if kind in SHORT else 0.3) * SR)
            if kind in ("whoosh", "flyby", "swell"):
                w0 -= int(0.15 * SR); w1 = w0 + int(0.3 * SR)
            w0 = max(w0, 0); w1 = min(w1, n)
            a0 = max(sync - (int(round(t * SR)) - w0), 0)
            seg = signal.sosfilt(_SOSB, y[a0: a0 + (w1 - w0)].mean(axis=1)) if w1 > w0 else np.zeros(1)
            ef = 10 * np.log10((seg ** 2).mean() + 1e-12)
            em = 10 * np.log10(max((bed[w0:w1] ** 2).mean() if w1 > w0 else 0, 10 ** (-52 / 10)))
            adj = float(np.clip(TARGET.get(kind, -6) + 6 * (st - 0.6) - (ef - em), -9, 9))
            # no single effect may poke far out of the mix, however loud the music is there: cap the thump (below 250 Hz) and the click
            pk = float(np.abs(y).max()) + 1e-9; pkl = float(np.abs(S.lp(y, 250, 2)).max()) + 1e-9
            lim = min(20 * np.log10((0.45 + 0.2 * st) / pk), 20 * np.log10((0.14 + 0.10 * st) / pkl))
            adj = min(adj, max(lim, 0.0)) if adj > 0 else adj
            y = y * S.db(adj); adjs.setdefault(kind, []).append(adj)
        s = int(round(t * SR)) - sync
        if s < 0:
            y = y[-s:]; s = 0
        e = min(s + len(y), n)
        if e > s:
            dry[s:e] += y[: e - s]; wet_in[s:e] += y[: e - s] * X.ROOM.get(kind, 0.15)
        counts[kind] = counts.get(kind, 0) + 1
    wet = S.reverb(wet_in, rt=0.7, pre=0.006, bright=6500, seed=11, size=0.7) if np.abs(wet_in).max() > 0 else 0
    return dry + wet, counts, skipped, silences, {k: round(float(np.median(v)), 1) for k, v in adjs.items()}


_SOSB = signal.butter(2, [500, 8000], "bp", fs=SR, output="sos")


def mono_bass(y, f=120):
    lo = S.lp(y, f, 4); hi = y - lo
    m = lo.mean(axis=1, keepdims=True)
    return hi + np.repeat(m, 2, axis=1)


def phone_sim(y):
    """small phone speaker: mono, nothing below ~350 Hz, rolled off top."""
    m = y.mean(axis=1)
    sos = signal.butter(3, [350, 9000], "bp", fs=SR, output="sos")
    return signal.sosfilt(sos, m)


def bandrms(x, lo, hi, mask=None):
    sos = signal.butter(4, [lo, hi], "bp", fs=SR, output="sos")
    z = signal.sosfilt(sos, x if x.ndim == 1 else x.mean(axis=1))
    if mask is not None:
        z = z[mask[: len(z)]]
    return 20 * np.log10(np.sqrt((z ** 2).mean() + 1e-14))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--film", type=int); ap.add_argument("--music-dir"); ap.add_argument("--voice"); ap.add_argument("--cues")
    ap.add_argument("--out"); ap.add_argument("--lufs", type=float, default=-14.0); ap.add_argument("--tp", type=float, default=-2.0)
    ap.add_argument("--dur", type=float, help="length in seconds (default: music length)")
    ap.add_argument("--music-gain", type=float, default=0.0); ap.add_argument("--sfx-gain", type=float, default=0.0); ap.add_argument("--voice-gain", type=float, default=0.0)
    ap.add_argument("--duck", type=float, default=1.0, help="scale of ducking under the voice (1 = default)")
    ap.add_argument("--no-sfx", action="store_true")
    a = ap.parse_args()
    md = a.music_dir or os.path.join(HERE, f"film{a.film}")
    if a.film and not a.voice and os.path.exists(os.path.join(md, "voice.wav")):
        a.voice = os.path.join(md, "voice.wav")
    if a.film and not a.cues:
        cand = os.path.join(HERE, f"../film{a.film}/cues.json")
        a.cues = cand if os.path.exists(cand) else None
    out = a.out or os.path.join(md, "mix.wav")
    stems = {s: rd(os.path.join(md, f"stem_{s}.wav")) for s in ("perc", "low", "music")}
    n = int(a.dur * SR) if a.dur else max(len(v) for v in stems.values())
    for s in stems:
        y = stems[s]; stems[s] = (y[:n] if len(y) >= n else np.pad(y, ((0, n - len(y)), (0, 0)))) * S.db(a.music_gain)
    cfg = {}
    cp = os.path.join(md, "mixcfg.json")
    if os.path.exists(cp):
        cfg = json.load(open(cp))
    rep = dict(out=out)
    # ----- voice -----
    has_voice = bool(a.voice)
    if has_voice:
        v = rd(a.voice, n) * S.db(a.voice_gain + cfg.get("voice_gain", 0.0))
        g = speech_env(v)
        d = a.duck * cfg.get("duck", 1.0)
        # music: 250-5000 Hz ducks most (that is where the words live), the rest less
        lo, mid, hi = band_split(stems["music"])
        stems["music"] = lo * S.db(-2.5 * d * g)[:, None] + mid * S.db(-8.0 * d * g)[:, None] + hi * S.db(-4.0 * d * g)[:, None]
        stems["perc"] = stems["perc"] * S.db(-3.0 * d * g)[:, None]
        stems["low"] = stems["low"] * S.db(-1.5 * d * g)[:, None]
        # adaptive part: wherever the words would still be less than `want` dB clear of the music (1-4 kHz, where consonants
        # live, and 300-1000 Hz, where vowels live), pull the music down further, slowly, at most 9 dB
        from scipy.ndimage import uniform_filter1d
        def lvl(x, lo_, hi_, win=0.5):
            y_ = signal.sosfilt(signal.butter(2, [lo_, hi_], "bandpass", fs=SR, output="sos"), x.mean(axis=1))
            return 10 * np.log10(uniform_filter1d(y_ ** 2, int(win * SR)) + 1e-12)
        mus = stems["perc"] + stems["low"] + stems["music"]
        want = cfg.get("clear_db", 8.0)
        need = np.maximum(want - (lvl(v, 1000, 4000) - lvl(mus, 1000, 4000)), (want - 2) - (lvl(v, 300, 1000) - lvl(mus, 300, 1000)))
        extra = np.clip(need, 0, cfg.get("max_extra_duck", 11.0)) * (g > 0.3)
        extra = uniform_filter1d(uniform_filter1d(extra, int(0.35 * SR)), int(0.25 * SR)).astype(np.float32)
        # the body of the voice (120-300 Hz) against bass instruments: the low stem gives way too, at most 6 dB
        needl = np.clip((want - 4) - (lvl(v, 120, 300) - lvl(mus, 120, 300)), 0, 6.0) * (g > 0.3)
        needl = uniform_filter1d(uniform_filter1d(needl, int(0.35 * SR)), int(0.25 * SR)).astype(np.float32)
        lo, mid, hi = band_split(stems["low"])       # kick click and bass growl live in the word band too
        stems["low"] = lo * S.db(-needl)[:, None] + mid * S.db(-np.maximum(extra, needl))[:, None] + hi * S.db(-0.6 * extra)[:, None]
        rep["extra_low_duck_db_mean"] = round(float(needl[g > 0.5].mean()), 1) if (g > 0.5).any() else 0.0
        lo, mid, hi = band_split(stems["music"])
        stems["music"] = lo * S.db(-np.maximum(0.3 * extra, 0.8 * needl))[:, None] + mid * S.db(-extra)[:, None] + hi * S.db(-0.6 * extra)[:, None]
        lo, mid, hi = band_split(stems["perc"])
        stems["perc"] = lo * S.db(-0.3 * extra)[:, None] + mid * S.db(-extra)[:, None] + hi * S.db(-0.6 * extra)[:, None]
        rep["extra_duck_db_mean_max"] = [round(float(extra[g > 0.5].mean()), 1) if (g > 0.5).any() else 0.0, round(float(extra.max()), 1)]
    else:
        v = np.zeros((n, 2), np.float32); g = np.zeros(n, np.float32)
    # ----- effects -----
    cues = []
    if a.cues and not a.no_sfx:
        cues = json.load(open(a.cues))
        if isinstance(cues, dict):
            cues = cues.get("cues", [])
    music = stems["perc"] + stems["low"] + stems["music"]
    bed = signal.sosfilt(_SOSB, (music + v).mean(axis=1))
    fx, counts, skipped, silences, adjs = render_cues(cues, n, bed=bed)
    fx = fx * S.db(a.sfx_gain + cfg.get("sfx_gain", 0.0))
    if has_voice:
        fx = fx * S.db(-2.5 * g)[:, None]
    silences += [tuple(x) for x in cfg.get("silences", [])]
    rep["fx_auto_gain_db"] = adjs
    # big effects push the music down a touch (they read as part of the track, not on top of it)
    if np.abs(fx).max() > 0:
        fe = S.env_follow(np.abs(S.lp(fx, 200)).max(axis=1), 0.005, 0.25)
        k = np.clip(fe / 0.25, 0, 1)
        # the low stem gives way most (a kick and a sub drop on the same frame otherwise add up to one big peak)
        music = (stems["perc"] + stems["music"]) * S.db(-3.0 * k)[:, None] + stems["low"] * S.db(-8.0 * k)[:, None]
        # and the effects bus never peaks above the music's own peaks
        fx = S.softclip(fx, max(float(np.abs(music).max()), 1e-3) * 1.1)
    mix = music + fx + v
    mix = S.hp(mix, 28, 2)
    mix = mono_bass(mix, 120)
    # ----- loudness: glue, then gain + limiter, twice to converge -----
    gcurve = S.comp_gain(mix, thr=-14, ratio=1.6, att=0.03, rel=0.3)
    mix = mix * gcurve[:, None]
    for (t0, t1) in silences:
        s, e = int(t0 * SR), int(t1 * SR); f = int(0.006 * SR)
        mix[max(s - f, 0):s] *= np.linspace(1, 0, s - max(s - f, 0))[:, None]
        mix[s:e] = 0
    gr = 0.0
    y = mix
    for _ in range(4):
        L = S.lufs(y)
        mix = mix * S.db(a.lufs - L)
        # gentle clip first (4x oversampled): drum peaks are rounded off instead of making the limiter pump; the limiter then has at most 2.5 dB to do
        k_, c_ = float(S.db(a.tp - 1.0)), float(S.db(a.tp + 2.5))
        up = signal.resample_poly(mix, 4, 1, axis=0); ab = np.abs(up)
        clip_db = round(float(20 * np.log10(max(ab.max(), 1e-9) / min(max(ab.max(), 1e-9), k_ + (c_ - k_) * np.tanh((max(ab.max(), k_) - k_) / (c_ - k_))))), 1)
        clip_share = round(float((ab.max(axis=1) > k_).mean() * 100), 2)
        up = np.where(ab > k_, np.sign(up) * (k_ + (c_ - k_) * np.tanh((ab - k_) / (c_ - k_))), up)
        clipped = signal.resample_poly(up, 1, 4, axis=0)[: len(mix)].astype(np.float32)
        y, gr = S.limiter(clipped, ceiling_db=a.tp)
        if abs(S.lufs(y) - a.lufs) < 0.15:
            break
    for (t0, t1) in silences:
        y[int(t0 * SR):int(t1 * SR)] = 0
    f = int((0.4 if a.dur else 0.01) * SR); y[-f:] *= np.linspace(1, 0, f)[:, None]
    S.write(out, y)
    # ----- AAC safety: lossy coding can overshoot at single spots. Encode, decode, and dip the gain there (30 ms windows) -----
    aac_peak = None
    if shutil.which("ffmpeg"):
        tmp = out + ".aacchk"
        for _ in range(4):
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-threads", "2", "-i", out, "-c:a", "aac", "-b:a", "192k", tmp + ".m4a"], check=True)
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-threads", "2", "-i", tmp + ".m4a", tmp + ".wav"], check=True)
            d, _sr = sf.read(tmp + ".wav", always_2d=True)
            pk = np.abs(d[: len(y)]).max(axis=1); pk = np.pad(pk, (0, max(0, len(y) - len(pk))))
            aac_peak = round(float(20 * np.log10(pk.max() + 1e-9)), 2)
            lim = float(S.db(-1.3))
            if pk.max() <= lim:
                break
            w = int(0.03 * SR)
            need = np.minimum(1.0, lim / np.maximum(pk, 1e-6)) * np.where(pk > lim, 0.96, 1.0)
            gmin = -signal.fftconvolve(-np.minimum.reduceat(np.pad(need, (0, (-len(need)) % 64), constant_values=1.0), np.arange(0, len(need) + (-len(need)) % 64, 64)).repeat(64)[: len(need)] + 1.0, np.hanning(2 * w) / np.hanning(2 * w).sum(), mode="same") + 1.0
            gmin = np.minimum(gmin, need)
            y = y * gmin[:, None].astype(np.float32)
            S.write(out, y)
        for e in (".m4a", ".wav"):
            if os.path.exists(tmp + e):
                os.remove(tmp + e)
    rep["aac_192k_sample_peak_db"] = aac_peak
    # ----- report -----
    rep.update(lufs=round(S.lufs(y), 2), true_peak_db=round(S.true_peak_db(y), 2), max_limiter_gr_db=round(gr, 1), clip_max_db=clip_db, clip_time_percent=clip_share, dur=round(n / SR, 3),
               cues=counts, skipped=skipped[:40], silences=silences)
    m = y.mean(axis=1)
    rep["mono_drop_db"] = round(float(20 * np.log10(np.sqrt((m ** 2).mean()) / np.sqrt((y ** 2).mean()))), 2)
    rep["lr_corr"] = round(float(np.corrcoef(y[:, 0], y[:, 1])[0, 1]), 2)
    ph = phone_sim(y)
    rep["phone_rms_drop_db"] = round(float(20 * np.log10(np.sqrt((ph ** 2).mean()) / np.sqrt((m ** 2).mean()))), 1)
    for (t0, t1) in silences:
        seg = y[int(t0 * SR):int(t1 * SR)]
        rep.setdefault("silence_peak", []).append(float(np.abs(seg).max()) if len(seg) else 0.0)
    if has_voice:
        sp = g > 0.5
        bed = (music + fx) * gcurve[:, None]
        # the same final gain applies to both, so the difference is what counts
        for lo_, hi_ in ((300, 1000), (1000, 4000), (4000, 8000)):
            rep[f"voice_minus_bed_{lo_}_{hi_}_db"] = round(float(bandrms(v, lo_, hi_, sp) - bandrms(bed, lo_, hi_, sp)), 1)
        rep["voice_minus_bed_broadband_db"] = round(float(bandrms(v, 100, 10000, sp) - bandrms(bed, 100, 10000, sp)), 1)
        rep["speech_fraction"] = round(float(sp.mean()), 2)
        pj = os.path.join(os.path.dirname(os.path.abspath(a.voice)), "voice_phrases.json")
        if os.path.exists(pj):          # per phrase: is the voice clear of the bed where consonants live (1-4 kHz)? want > about 6 dB
            worst = []
            for ph in json.load(open(pj)):
                i0, i1 = int(ph["start"] * SR), int(ph["end"] * SR)
                if i1 - i0 < SR // 10:
                    continue
                d = bandrms(v[i0:i1], 1000, 4000) - bandrms(bed[i0:i1], 1000, 4000)
                worst.append((round(float(d), 1), ph["id"], ph["start"]))
            rep["phrase_voice_minus_bed_1k_4k_db"] = sorted(worst)[:6]
    # how each effect family sits against the music at its moment (0.5-8 kHz, 150 ms): about -12..+3 dB = heard but tucked in
    if cues:
        sosb = signal.butter(2, [500, 8000], "bp", fs=SR, output="sos")
        fb = signal.sosfilt(sosb, fx.mean(axis=1)); mb = signal.sosfilt(sosb, (music + v).mean(axis=1))
        per = {}
        for c in cues:
            t = c.get("t", -1); k = c.get("kind")
            if k not in X.KINDS or not (0 <= t < n / SR - 0.2):
                continue
            a0 = int(t * SR); b0 = a0 + int(0.15 * SR)
            if k in ("whoosh", "flyby", "swell"):
                a0 = max(a0 - int(0.1 * SR), 0)
            d = 10 * np.log10(((fb[a0:b0] ** 2).mean() + 1e-12) / ((mb[a0:b0] ** 2).mean() + 1e-12))
            per.setdefault(k, []).append(d)
        rep["fx_minus_music_db"] = {k: [round(float(np.median(x)), 1), round(float(np.min(x)), 1), round(float(np.max(x)), 1)] for k, x in per.items()}
    json.dump(rep, open(out + ".report.json", "w"), indent=1)
    print(json.dumps({k: v_ for k, v_ in rep.items() if k != "skipped"}, indent=1))
    if skipped:
        print(f"skipped {len(skipped)} cues, first:", skipped[:5])


if __name__ == "__main__":
    main()
