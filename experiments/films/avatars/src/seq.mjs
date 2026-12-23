// node src/seq.mjs in out : {tracks:[{a, first, go:[[t,state]...], t0, t1, small}]} → per track {ids:[tick→index], frames:[paint...], cues:[...]}
import { readFileSync, writeFileSync } from 'node:fs';
import { AGENTS } from '../app/agents.js'; import { PASS, paint, play } from '../app/engine.js';
for (const a of Object.values(AGENTS)) { const f = a.states.idle.f; a.states.blank = { T: 2, cues: [], f: () => ({ s: [], d: f(0).d.map((d) => ({ ...d, r: 0.3 })) }) }; }
const ALL = { states: Object.fromEntries(Object.entries(AGENTS).flatMap(([k, a]) => Object.entries(a.states).map(([s, v]) => [`${k}/${s}`, v]))) };
const out = JSON.parse(readFileSync(process.argv[2], 'utf8')).map((T) => {
  const A = T.a === 'all' ? ALL : AGENTS[T.a]; const P = play(A, T.first); const cues = []; const who = (s) => (s.includes('/') ? AGENTS[s.split('/')[0]].name : A.name); const st = (s) => s.split('/').at(-1);
  const add = (t, state, event, o = {}) => { if (st(state) !== 'blank') { cues.push({ t: +t.toFixed(4), agent: who(state), state: st(state), event, ...(T.x === undefined ? {} : { x: T.x }), ...o }); } };
  for (const [t, s] of T.go) {
    const e = P.go(s, t); if (!e) { continue; }
    e.p.s.forEach(({ m, w }, i) => { const a = t + (w[0] + 0.06) * PASS; const b = t + (m.lift ? w[1] : w[0] + (w[1] - w[0]) * 0.74) * PASS; const l = +(m.length / 100).toFixed(2); if (l < 0.15) { return; } const id = `${T.a}${t}-${i}`; const o = { id, length: l, speed: +(l / (b - a)).toFixed(2), weight: +Math.min(1, m.weight / 26).toFixed(2) }; add(a, s, 'stroke_start', o); add(b, s, 'stroke_end', o); if (i === 0) { add(b, s, 'lift', { weight: 0.35 }); } });
    e.p.d.forEach((m, i) => { if (m.dist > 9 && i === 0) { const w = +(0.35 + 0.5 * Math.min(1, m.dist / 70)).toFixed(2); add(t + 0.17 * PASS, s, 'dab_throw', { weight: w * 0.8 }); add(t + 0.76 * PASS, s, 'dab_land', { weight: w }); } });
    add(t + 0.66 * PASS, s, 'state_enter');
  }
  P.log.forEach((l, i) => { const end = P.log[i + 1]?.t ?? T.t1; const t0 = l.t + (l.p ? PASS : 0); const S = A.states[l.to]; for (let n = 0; t0 + n * S.T < end; n++) { for (const [u, ev, w] of S.cues) { const t = t0 + (n + u) * S.T; if (t < end - 0.04 && ev !== 'stroke_end' && ev !== 'lift') { add(t, l.to, ev, ev === 'stroke_start' ? { weight: w, length: 0.6, speed: 2.4 } : { weight: w }); } else if (t < end - 0.04) { add(t, l.to, ev === 'stroke_end' ? 'dab_land' : ev, { weight: w }); } } } });
  const ids = []; const frames = []; const seen = new Map();
  for (let k = Math.round(T.t0 * 24); k <= Math.ceil(T.t1 * 24); k++) { const f = paint(P.at(k / 24 + 1e-4), { small: T.small }); const h = JSON.stringify(f); if (!seen.has(h)) { seen.set(h, frames.length); frames.push(f); } ids.push(seen.get(h)); }
  return { ids, frames, cues };
});
writeFileSync(process.argv[3], JSON.stringify(out));
