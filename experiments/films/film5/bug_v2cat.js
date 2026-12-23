// The bug of film 5: a clean ink drop with two antenna strokes and four quick legs. No face: it acts with posture.
import { lerp, h } from '../studio/studio.js';
const { PI, sin, cos, max, abs, exp } = Math;
const smooth = (p) => { const n = p.length; let d = ''; for (let i = 0; i < n; i++) { const a = p[(i - 1 + n) % n]; const b = p[i]; const c = p[(i + 1) % n]; const e = p[(i + 2) % n];
  if (i === 0) { d += `M${b[0].toFixed(2)} ${b[1].toFixed(2)}`; } d += `C${(b[0] + (c[0] - a[0]) / 6).toFixed(2)} ${(b[1] + (c[1] - a[1]) / 6).toFixed(2)} ${(c[0] - (e[0] - b[0]) / 6).toFixed(2)} ${(c[1] - (e[1] - b[1]) / 6).toFixed(2)} ${c[0].toFixed(2)} ${c[1].toFixed(2)}`; } return `${d}Z`; };
/** pose -> [body, legs, antennae] path data in a 240 x 240 box; the ground contact is (120, 190).
 *  sx, sy squash; lean; dir (which way it faces); phase (gait); legL 0..1; rear (front leg up, waving); flat (lying); ant -1 droop .. 1 perked; spread; shake; wob; twitch (back leg kick) */
export const bugPaths = ({ sx = 1, sy = 1, lean = 0, dir = 1, phase = 0, legL = 1, rear = 0, flat: fl = 0, ant = 0.3, spread = 1, shake = 0, wob = 0, twitch = 0 }) => {
  const rx = 44 * sx * (1 + 0.38 * fl); const ry = 35 * sy * (1 - 0.48 * fl); const lift = 15 * legL * (1 - 0.85 * fl) + 1; const N = 48; const pts = []; const tip = -PI / 2 - dir * (0.62 + 0.25 * fl); const sk = (x, y) => [120 + x + lean * -y * 0.5, 190 - lift + y];
  for (let i = 0; i < N; i++) { const a = (i / N) * 2 * PI; const dt = abs((((a - tip + PI) % (2 * PI)) + 2 * PI) % (2 * PI) - PI);
    const r = 1 + 0.5 * (1 - 0.55 * fl) * exp(-(dt * dt) / 0.045) + 0.07 * exp(-(dt * dt) / 0.5) + 0.012 * sin(3 * a + wob) + shake * 0.03 * sin(a * 9 + wob * 40);
    let x = rx * r * cos(a); let y = -ry + ry * r * sin(a); if (y > -4) { y = -4 + (y + 4) * 0.25; } pts.push(sk(x, y)); }
  let legs = '';
  if (legL > 0.03) { for (let k = 0; k < 4; k++) { const u = (k - 1.5) / 1.5; const bx = rx * u * 0.62; const by = -5; const swing = sin(phase + k * PI * 0.75) * 9 * legL; const up = max(0, cos(phase + k * PI * 0.75)) * 6 * legL; let fx = bx + u * 5 + swing + u * 12 * fl; let fy = lift - up * (1 - fl);
      const front = (u * dir > 0.5); let b0x = bx; let b0y = by; if (front && rear > 0) { const wv = sin(phase * 1.6) * 8; b0x = bx + dir * 9 * rear; b0y = by - 20 * rear; fx = lerp(fx, bx + dir * (38 + wv * 0.3), rear); fy = lerp(fy, by - 40 - wv, rear); }
      if (u * dir < -0.5 && twitch) { fx -= dir * 20 * abs(twitch); fy -= 10 * abs(twitch); }
      const a = sk(b0x, b0y); const b = sk(fx, fy); legs += `M${a[0].toFixed(2)} ${a[1].toFixed(2)}L${b[0].toFixed(2)} ${(190 - lift + fy > 190 ? 190 : b[1]).toFixed(2)}`; } }
  const ha = -PI / 2 + dir * 0.95; const hx = rx * cos(ha) * 0.92; const hy = -ry + ry * sin(ha) * 0.92; let ants = '';
  for (let j = 0; j < 2; j++) { const ang = -PI / 2 + dir * (0.5 - 0.5 * ant + j * 0.5 * spread) + shake * 0.08 * sin(wob * 50 + j); const L = 33 * (1 + 0.12 * ant) * (1 - 0.2 * fl); const ex = hx + L * cos(ang); const ey = hy + L * sin(ang);
    const cx = hx + L * 0.5 * cos(ang) - dir * 9 * sin(ang) * (ant < 0 ? 1.6 : 1) * (j ? 1 : 0.6); const cy = hy + L * 0.5 * sin(ang) + dir * 9 * cos(ang) * (ant < 0 ? 1.6 : 1) * (j ? 1 : 0.6); const a = sk(hx, hy); const c = sk(cx, cy); const e = sk(ex, ey);
    ants += `M${a[0].toFixed(2)} ${a[1].toFixed(2)}Q${c[0].toFixed(2)} ${c[1].toFixed(2)} ${e[0].toFixed(2)} ${e[1].toFixed(2)}`; }
  return [smooth(pts), legs, ants]; };
export const makeBug = (stage, { base = 1300, order = 5000, col = '#1C1B19' } = {}) => { const el = h('div'); el.innerHTML = `<svg viewBox="0 0 240 240" width="${base}" height="${base}" style="display:block;overflow:visible"><g fill="none" stroke="${col}" stroke-linecap="round"><path stroke-width="7.5"/><path stroke-width="6.5"/></g><path fill="${col}"/></svg>`;
  const [legs, ants, body] = el.querySelectorAll('path'); const g = el.querySelector('g'); const s = stage.sheet(el, { w: base, h: base, space: 'screen', order, anchor: [0.5, 190 / 240], visible: false }); let last = ''; let lc = col;
  s.pose = (p) => { const d = bugPaths(p); const k = d.join('|'); if (k !== last) { last = k; body.setAttribute('d', d[0]); legs.setAttribute('d', d[1]); ants.setAttribute('d', d[2]); } const c = p.col ?? col; if (c !== lc) { lc = c; body.setAttribute('fill', c); g.setAttribute('stroke', c); }
    s.pos = [p.x, p.y, 0]; s.rot = [0, 0, p.rot ?? 0]; s.scale = p.sc ?? 1; s.visible = p.visible ?? true; }; return s; };
/** twelve attitudes, for the pose sheet and as starting points for the acting */
export const POSES = { proud: { sy: 1.12, sx: 0.94, lean: -0.12, ant: 1, spread: 0.7 }, lounging: { flat: 0.85, ant: -0.2, lean: 0.1, legL: 0.6 }, bored: { sy: 0.9, sx: 1.06, ant: -1, spread: 0.5 }, listening: { lean: 0.28, ant: 0.9, spread: 1.5, sy: 1.04 },
  alarmed: { sy: 1.32, sx: 0.84, ant: 1, spread: 2.2, rear: 1, phase: 1, shake: 1, wob: 1 }, sneaking: { sy: 0.8, sx: 1.12, lean: 0.3, ant: -0.6, phase: 2, legL: 0.75 }, squeezed: { sx: 0.6, sy: 1.5, ant: 0.2, spread: 0.3, legL: 0.3 }, innocent: { sy: 1.02, lean: -0.2, ant: 0.5, spread: 0.2, dir: -1 },
  running: { sx: 1.2, sy: 0.84, lean: 0.4, ant: -0.9, spread: 0.6, phase: 0.6 }, begging: { sy: 1.18, sx: 0.9, lean: -0.06, rear: 1, phase: 2.6, ant: 0.7, spread: 1.2 }, swept: { sx: 1.25, sy: 0.8, lean: -0.5, ant: -1, rear: 1, phase: 4, rot: -24 }, peeking: { sy: 1.1, lean: 0.2, ant: 1, spread: 1.4, legL: 0.1 } };
