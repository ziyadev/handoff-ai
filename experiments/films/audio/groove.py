"""Sequencing helpers shared by the second versions of the film scores."""
import numpy as np
from scipy import signal
import synth as S

SR = S.SR
VEL = {".": 0, "-": 0, "g": 0.22, "o": 0.42, "x": 0.62, "X": 0.82, "A": 0.97}


def steps(track, fn, t0, step, pattern, human=None, gain=1.0, p=0.0, swing=0.0, vscale=1.0, rng=None):
    """pattern: one char per step (see VEL). fn(vel) -> stereo sample. swing: fraction of a step that odd steps are late."""
    for i, ch in enumerate(pattern.replace(" ", "").replace("|", "")):
        v = VEL.get(ch, 0)
        if not v:
            continue
        t = t0 + i * step + (swing * step if i % 2 else 0.0)
        vv = min(v * vscale, 1.0)
        if human:
            t = human.t(t); vv = human.v(vv)
        track.add(fn(vv), t, gain, p=p)


def strum(track, instr, midis, t, vel=0.7, up=False, spread=0.012, dur=None, rng=None, gain=1.0, p=0.0, rel=0.1):
    """a chord across the strings: low to high (down-stroke) or high to low, a few ms apart, top strings a touch quieter on up-strokes."""
    rng = rng or np.random.default_rng(0)
    order = list(midis)[::-1] if up else list(midis)
    for k, m in enumerate(order):
        v = float(np.clip(vel * (1.0 - 0.05 * k) + rng.normal(0, 0.04), 0.08, 1))
        track.add(instr.note(m, v, dur=dur, rng=rng, rel=rel), t + k * spread * (0.8 + 0.4 * rng.random()), gain, p=p)


def noise_riser(dur, f0=400, f1=9000, seed=0, curve=2.0, q=1.2):
    """filtered noise sweeping up and growing: the classic build-up riser."""
    rng = np.random.default_rng(seed); n = int(dur * SR)
    y = rng.standard_normal((n, 2)).astype(np.float32)
    out = np.zeros_like(y); blk = 512; zi = None
    for i in range(0, n, blk):
        x = (i / n) ** 1.0; f = f0 * (f1 / f0) ** x
        sos = signal.butter(2, [f / 1.5, min(f * 1.5, SR / 2.2)], "bp", fs=SR, output="sos")
        if zi is None:
            zi = np.zeros((sos.shape[0], 2, 2))
        seg, zi = signal.sosfilt(sos, y[i:i + blk], axis=0, zi=zi)
        out[i:i + blk] = seg
    e = (np.arange(n) / n) ** curve
    return (out * e[:, None] * 0.5).astype(np.float32)


def reverse(y, dur=None, fade=0.02):
    """a sample played backwards so that it swells INTO a moment; returns (audio, length in s): add it at t - length."""
    z = y[: int(dur * SR)] if dur else y
    z = z[::-1].copy(); f = int(fade * SR); z[:f] *= np.linspace(0, 1, f)[:, None]; z[-64:] *= np.linspace(1, 0, 64)[:, None]
    return z, len(z) / SR


def sub_drop(f0=90, f1=32, dur=1.2, amp=0.8):
    t = np.arange(int(dur * SR)) / SR
    f = f1 + (f0 - f1) * np.exp(-t / (dur * 0.25))
    y = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / (dur * 0.35)) * amp
    y[:48] *= np.linspace(0, 1, 48); y[-480:] *= np.linspace(1, 0, 480)
    return np.stack([y, y], 1).astype(np.float32)


def tremolo(y, rate, depth=0.3, stereo=True):
    """slow level wobble, opposite in the two channels (electric piano 'vibrato' switch)."""
    t = np.arange(len(y)) / SR; l = 1 - depth * (0.5 + 0.5 * np.sin(2 * np.pi * rate * t))
    r = 1 - depth * (0.5 + 0.5 * np.sin(2 * np.pi * rate * t + (np.pi if stereo else 0)))
    return (y * np.stack([l, r], 1)).astype(np.float32)


def gate(y, t_on, t_off, fade=0.004):
    s, e, f = int(t_on * SR), int(t_off * SR), int(fade * SR)
    out = y.copy(); out[:max(s - f, 0)] = 0; out[e + f:] = 0
    return out


def auto(y, points):
    """gain automation in dB: points [(t, dB), ...], linear between."""
    t = np.arange(len(y)) / SR
    g = np.interp(t, [p[0] for p in points], [p[1] for p in points])
    return (y * S.db(g)[:, None]).astype(np.float32)


def par_comp(y, thr=-28, ratio=6, mix=0.5, att=0.004, rel=0.09, makeup=8):
    """parallel ('New York') compression for drums: the squashed copy under the clean one adds body without losing the hit."""
    return (y + mix * S.comp(y, thr=thr, ratio=ratio, att=att, rel=rel, makeup=makeup)).astype(np.float32)
