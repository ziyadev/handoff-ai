// The bug of film 5: a ladybird in ink. Domed shell in two halves (the split is the background showing through), two spots,
// a small round head at the front, two short bent antennae with dots, six short legs. No face: it acts with posture.
import { lerp, h } from '../studio/studio.js';
const { PI, sin, cos, max, min, abs } = Math;
const circ = (c, r) => `M${(c[0] - r).toFixed(2)} ${c[1].toFixed(2)}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;
const VAR = { a: { rx: 47, H: 60, spots: 2, head: 13 }, b: { rx: 58, H: 46, spots: 0, head: 12 }, c: { rx: 42, H: 66, spots: 3, head: 15 } };
/** pose -> [fill (even-odd), legs (stroke), antennae (stroke)] in a 240 x 240 box; the ground contact is (120, 190).
 *  sx, sy squash; lean; dir; phase (gait); legL 0..1; rear (front leg up, waving); flat (above 0.5 it lies on its back, legs in the air);
 *  ant -1 droop .. 1 perked; spread; shake (the shell halves lift and flutter); wob; twitch (a back leg kicks) */
export const bugPaths = ({ sx = 1, sy = 1, lean = 0, dir = 1, phase = 0, legL = 1, rear = 0, flat: fl = 0, ant = 0.3, spread = 1, shake = 0, wob = 0, twitch = 0, open, variant = 'a' }) => {
  const V = VAR[variant]; const back = fl > 0.5; const fk = abs(1 - 2 * min(fl, 1)) * 0.8 + 0.2; const rx = V.rx * sx * (1 + 0.1 * (1 - fk)); const Hh = V.H * sy * fk; const lift = 13 * legL * (back ? 0.9 : 1) + 1; const tot = Hh + lift; const g = 3.2; const op = open ?? shake; const flut = op * (0.13 + 0.07 * sin(wob * 55));
  const T = (x, y) => { const yy = back ? -(tot + (y - lift)) : y - lift; return [120 + x + lean * -yy * 0.5, 190 + yy]; };
  // on its back the dome rests on the ground: y' = -(tot + y) maps the top of the dome (y = -tot) to 0 and the feet (y = 0+) into the air
  const half = (s) => { const pts = []; const hinge = [s * g, -Hh]; const rot = s * dir > 0 ? -flut * 0.5 : flut; const n = 26; const cy = -Hh * 0.3; const ry = Hh * 0.7;
    for (let i = 0; i <= n; i++) { const a = PI / 2 - s * (i / n) * (PI / 2 + 0.44); let x = rx * cos(a); let y = cy - ry * sin(a); if (y > 0) { y = 0; } if (s * x < g) { x = s * g; } pts.push([x, y]); } pts.push([s * g, 0]);
    return pts.map(([x, y]) => { const dx = x - hinge[0]; const dy = y - hinge[1]; const c = cos(rot * -dir); const sn = sin(rot * -dir); return T(hinge[0] + dx * c - dy * sn, hinge[1] + dx * sn + dy * c); }); };
  let fill = ''; for (const s of [-1, 1]) { const p = half(s); fill += `M${p.map((q) => `${q[0].toFixed(2)} ${q[1].toFixed(2)}`).join('L')}Z`; }
  const spot = (x, y, r) => { fill += circ(T(x, y), r); }; if (V.spots === 2) { spot(-rx * 0.5, -Hh * 0.46, 7.5 * min(1, fk * 1.4)); spot(rx * 0.5, -Hh * 0.46, 7.5 * min(1, fk * 1.4)); } if (V.spots === 3) { spot(-rx * 0.52, -Hh * 0.36, 6); spot(rx * 0.52, -Hh * 0.36, 6); spot(-rx * 0.36, -Hh * 0.7, 4.5); }
  const hr = V.head; const hc = [dir * (rx * 0.9 + hr + 1.5), -hr + 1 - 3 * ant * (ant > 0 ? 1 : 0)]; fill += circ(T(hc[0], hc[1]), hr);
  let ants = ''; for (let j = 0; j < 2; j++) { const a0 = -PI / 2 + dir * (0.75 - 0.55 * ant - (j - 0.5) * 0.7 * spread) + shake * 0.1 * sin(wob * 50 + j * 2); const L = 15; const k = [hc[0] + (hr - 1) * cos(a0), hc[1] + (hr - 1) * sin(a0)]; const m = [k[0] + L * cos(a0), k[1] + L * sin(a0)]; const a1 = a0 + dir * (0.9 + 0.5 * max(0, -ant)); const e = [m[0] + L * 0.8 * cos(a1), m[1] + L * 0.8 * sin(a1)];
    const A = T(k[0], k[1]); const M = T(m[0], m[1]); const Ee = T(e[0], e[1]); ants += `M${A[0].toFixed(2)} ${A[1].toFixed(2)}L${M[0].toFixed(2)} ${M[1].toFixed(2)}L${Ee[0].toFixed(2)} ${Ee[1].toFixed(2)}`; fill += circ(Ee, 4.2); }
  let legs = ''; if (legL > 0.03) { for (let k = 0; k < 6; k++) { const u = (k - 2.5) / 2.5; const bx = rx * u * 0.74; const by = -1; const ph = phase + (k % 2) * PI + k * 0.5; const wig = back ? 1.5 : 1; const swing = sin(ph) * 6 * legL * wig; const up = max(0, cos(ph)) * 5 * legL; let fx = back ? bx + u * 17 + swing * 0.3 : bx + u * 6 + swing; let fy = lift - (back ? 0 : up); let b0 = [bx, by];
      if (k === (dir > 0 ? 5 : 0) && rear > 0 && !back) { const wv = sin(phase * 1.6) * 7; b0 = [bx + dir * 3 * rear, by - 6 * rear]; fx = lerp(fx, bx + dir * (20 + wv * 0.3), rear); fy = lerp(fy, by - 34 - wv, rear); }
      if (k === (dir > 0 ? 0 : 5) && twitch) { fx -= dir * 14 * abs(twitch); fy -= 6 * abs(twitch); if (back) { fy += 12 * abs(twitch); } }
      const a = T(b0[0], b0[1]); const bb = T(fx, min(fy, lift)); legs += `M${a[0].toFixed(2)} ${a[1].toFixed(2)}L${bb[0].toFixed(2)} ${bb[1].toFixed(2)}`; } }
  return [fill, legs, ants]; };
export const makeBug = (stage, { base = 1300, order = 5000, col = '#1C1B19', variant = 'a' } = {}) => { const el = h('div'); el.innerHTML = `<svg viewBox="0 0 240 240" width="${base}" height="${base}" style="display:block;overflow:visible"><g fill="none" stroke="${col}" stroke-linecap="round" stroke-linejoin="round"><path stroke-width="7"/><path stroke-width="4.6"/></g><path fill="${col}" fill-rule="evenodd"/></svg>`;
  const [legs, ants, body] = el.querySelectorAll('path'); const g = el.querySelector('g'); const s = stage.sheet(el, { w: base, h: base, space: 'screen', order, anchor: [0.5, 190 / 240], visible: false }); let last = ''; let lc = col;
  s.pose = (p) => { const d = bugPaths({ variant, ...p }); const k = d.join('|'); if (k !== last) { last = k; body.setAttribute('d', d[0]); legs.setAttribute('d', d[1]); ants.setAttribute('d', d[2]); } const c = p.col ?? col; if (c !== lc) { lc = c; body.setAttribute('fill', c); g.setAttribute('stroke', c); }
    s.pos = [p.x, p.y, 0]; s.rot = [0, 0, p.rot ?? 0]; s.scale = p.sc ?? 1; s.visible = p.visible ?? true; }; return s; };
export const POSES = { proud: { sy: 1.12, sx: 0.94, lean: -0.12, ant: 1, spread: 0.7 }, lounging: { flat: 0.9, ant: -0.2, phase: 1 }, bored: { sy: 0.9, sx: 1.06, ant: -1, spread: 0.5 }, listening: { lean: 0.28, ant: 0.9, spread: 1.5, sy: 1.04 },
  alarmed: { sy: 1.25, sx: 0.88, ant: 1, spread: 2.2, rear: 1, phase: 1, shake: 1, wob: 1 }, sneaking: { sy: 0.8, sx: 1.12, lean: 0.3, ant: -0.6, phase: 2, legL: 0.75 }, squeezed: { sx: 0.6, sy: 1.5, ant: 0.2, spread: 0.3, legL: 0.3 }, innocent: { sy: 1.02, lean: -0.2, ant: 0.5, spread: 0.2, dir: -1 },
  running: { sx: 1.2, sy: 0.84, lean: 0.4, ant: -0.9, spread: 0.6, phase: 0.6 }, begging: { sy: 1.18, sx: 0.9, lean: -0.06, rear: 1, phase: 2.6, ant: 0.7, spread: 1.2 }, swept: { sx: 1.25, sy: 0.8, lean: -0.5, ant: -1, rear: 1, phase: 4, rot: -24 }, peeking: { sy: 1.1, lean: 0.2, ant: 1, spread: 1.4, legL: 0.1 } };
