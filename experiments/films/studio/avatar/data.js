// Agents as plain JSON, so one can be stored in a table or written by a model. No code is ever run from it.
import { curve, ease, lerp, strip } from './engine.js';
const num = (v, lo, hi, d) => (Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
const KINDS = ['disc', 'key', 'bar', 'dome', 'half', 'hex', 'sand', 'tick', 'cross', 'tube'];
const STATES = ['idle', 'thinking', 'working', 'question', 'waiting', 'paused', 'error', 'done'];
const mixn = (a, b, t) => a.map((r, i) => r.map((v, j) => lerp(v, b[i][j], t)));
/** problems in an agent, as sentences; an empty list means it can be drawn */
export const check = (a) => {
  const out = []; const say = (s) => out.push(s);
  if (typeof a?.name !== 'string') { say('name is missing'); }
  for (const s of STATES) {
    const S = a?.states?.[s]; if (!S?.keys?.length) { say(`${s} has no keys`); continue; }
    const f = S.keys[0];
    for (const k of S.keys) {
      if (!Array.isArray(k.s) || k.s.length < 1 || k.s.length > 4) { say(`${s}: use 1 to 4 strokes`); continue; }
      if (k.s.length !== f.s?.length || (k.d ?? []).length !== (f.d ?? []).length) { say(`${s}: every key needs the same strokes and dabs`); }
      if ((k.d ?? []).length < 1 || k.d.length > 3) { say(`${s}: use 1 to 3 dabs`); }
      k.s.forEach((q, i) => { const p = q.p ?? q.r; if (!Array.isArray(p) || p.length < 2 || p.length > 24 || p.some((v) => !Array.isArray(v) || v.length !== 4 || v.some((n) => !Number.isFinite(n)))) { say(`${s}: stroke ${i + 1} needs 2 to 24 points of 4 numbers`); } else { const p0 = f.s?.[i]?.p ?? f.s?.[i]?.r; if (p0?.length !== p.length) { say(`${s}: stroke ${i + 1} changes its number of points`); } if (p.some((v) => v[0] < -6 || v[0] > 106 || v[1] < -6 || v[1] > 106)) { say(`${s}: stroke ${i + 1} leaves the box`); } } });
      for (const d of k.d ?? []) { if (!Number.isFinite(d.x) || !Number.isFinite(d.y) || !Number.isFinite(d.r)) { say(`${s}: a dab needs x, y and r`); } if (d.k && !KINDS.includes(d.k)) { say(`${s}: unknown dab ${d.k}`); } }
    }
  }
  return out;
};
/** JSON → an agent the engine can play */
export const fromData = (a) => {
  const bad = check(a); if (bad.length) { throw new Error(bad.join('; ')); }
  const one = (S) => { const K = S.keys; return (u) => {
    let i = 0; while (i < K.length - 1 && (K[i + 1].u ?? 0) <= u) { i++; } const A = K[i]; const B = K[(i + 1) % K.length]; const u1 = i + 1 < K.length ? B.u : 1; const t = K.length > 1 ? ease((u - (A.u ?? 0)) / (u1 - (A.u ?? 0) || 1), 2) : 0;
    return { top: S.top === 's' ? 's' : 'd', s: A.s.map((q, j) => { const o = { dry: num(q.dry, 0, 1, 0), seed: j }; return q.p ? curve(mixn(q.p, B.s[j].p, t), o) : strip(mixn(q.r, B.s[j].r, t), o); }), d: A.d.map((d, j) => { const e = B.d[j]; const v = (k, z) => lerp(d[k] ?? z, e[k] ?? z, t); return { k: d.k ?? 'disc', x: v('x'), y: v('y'), r: v('r'), a: v('a', 0), sx: v('sx', 1), sy: v('sy', 1) }; }) };
  }; };
  return { name: a.name, states: Object.fromEntries(STATES.map((s) => [s, { T: num(a.states[s].T, 0.8, 6, 2), cues: [], f: one(a.states[s]) }])) };
};
