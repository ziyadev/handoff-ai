// Brush engine. A stroke is a strip of ribs [leftX, leftY, rightX, rightY]; the paint is what the ribs sweep over.
// Every drawing is computed, so any state can turn into any other from wherever the brush happens to be.
const { abs, atan2, cos, exp, hypot, max, min, PI, sin } = Math;
export const clamp = (v, a = 0, b = 1) => max(a, min(b, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const ease = (t, p = 2.2) => { const c = clamp(t); return c ** p / (c ** p + (1 - c) ** p); };
/** keyframes [[u, value], ...] with an eased move between each pair; values may be arrays */
export const key = (u, k, p = 2) => {
  if (u <= k[0][0]) { return k[0][1]; }
  for (let i = 1; i < k.length; i++) {
    if (u <= k[i][0]) {
      const t = ease((u - k[i - 1][0]) / (k[i][0] - k[i - 1][0] || 1), k[i][2] ?? p);
      const [a, b] = [k[i - 1][1], k[i][1]];
      return Array.isArray(a) ? a.map((v, j) => lerp(v, b[j], t)) : lerp(a, b, t);
    }
  }
  return k.at(-1)[1];
};
export const wave = (u, o = 0) => sin(2 * PI * (u + o));
const mid = (r) => [(r[0] + r[2]) / 2, (r[1] + r[3]) / 2];
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const lens = (r) => { const s = [0]; for (let i = 1; i < r.length; i++) { const a = mid(r[i - 1]); const b = mid(r[i]); s.push(s[i - 1] + hypot(b[0] - a[0], b[1] - a[1])); } return s; };
const rib = (r, s, q) => {
  if (q <= 0) { return r[0]; }
  let i = 1; while (i < s.length - 1 && s[i] < q) { i++; }
  return mix(r[i - 1], r[i], clamp((q - s[i - 1]) / (s[i] - s[i - 1] || 1)));
};
const cutStrip = (r, a, b) => { const s = lens(r); const o = [rib(r, s, a)]; for (let i = 0; i < r.length; i++) { if (s[i] > a + 0.05 && s[i] < b - 0.05) { o.push(r[i]); } } o.push(rib(r, s, b)); return o; };
const flip = (r) => r.map((v) => [v[2], v[3], v[0], v[1]]).reverse();
const resample = (r, n) => { const s = lens(r); return Array.from({ length: n }, (_, i) => rib(r, s, (s.at(-1) * i) / (n - 1))); };

// ---- authoring helpers ------------------------------------------------------------------
/** centreline points [x, y, leftWidth, rightWidth] through a taut curve */
export const curve = (p, o = {}) => {
  const n = p.length; const c = []; const steps = 7;
  const tan = p.map((_, i) => { const a = p[max(0, i - 1)]; const b = p[min(n - 1, i + 1)]; const l1 = hypot(p[i][0] - a[0], p[i][1] - a[1]) || 1; const l2 = hypot(b[0] - p[i][0], b[1] - p[i][1]) || 1;
    if (i === 0 || i === n - 1) { return [(b[0] - a[0]) / (i === 0 ? l2 : l1), (b[1] - a[1]) / (i === 0 ? l2 : l1)]; }
    const x = ((p[i][0] - a[0]) / l1) * l2 + ((b[0] - p[i][0]) / l2) * l1; const y = ((p[i][1] - a[1]) / l1) * l2 + ((b[1] - p[i][1]) / l2) * l1; const l = hypot(x, y) || 1; return [x / l, y / l]; });
  if (n > 2) { for (const [e, f] of [[0, 1], [n - 1, n - 2]]) { const d = [p[f][0] - p[e][0], p[f][1] - p[e][1]]; const l = hypot(...d) || 1; const g = e ? -1 : 1; const k = [d[0] / l * g, d[1] / l * g]; const dot = k[0] * tan[f][0] + k[1] * tan[f][1]; tan[e] = [2 * dot * k[0] - tan[f][0], 2 * dot * k[1] - tan[f][1]]; } }
  const ds = p.map((q, i) => (i ? hypot(q[0] - p[i - 1][0], q[1] - p[i - 1][1]) : 0));
  const slope = (k) => { const g = (i) => ((p[i][k] ?? p[i][2]) - (p[i - 1][k] ?? p[i - 1][2])) / (ds[i] || 1); return p.map((_, i) => { if (i === 0) { return g(1); } if (i === n - 1) { return g(i); } const [a, b] = [g(i), g(i + 1)]; return a * b <= 0 ? 0 : (2 * a * b) / (a + b); }); };
  const ws = [slope(2), slope(3)];
  for (let i = 0; i < n - 1; i++) {
    const l = hypot(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1]);
    for (let j = i ? 1 : 0; j <= steps; j++) {
      const t = j / steps; const t2 = t * t; const t3 = t2 * t; const h = [2 * t3 - 3 * t2 + 1, (t3 - 2 * t2 + t) * l, -2 * t3 + 3 * t2, (t3 - t2) * l];
      c.push([0, 1].map((k) => h[0] * p[i][k] + h[1] * tan[i][k] + h[2] * p[i + 1][k] + h[3] * tan[i + 1][k]).concat([2, 3].map((k) => max(0, h[0] * (p[i][k] ?? p[i][2]) + h[1] * ws[k - 2][i] + h[2] * (p[i + 1][k] ?? p[i + 1][2]) + h[3] * ws[k - 2][i + 1]))));
    }
  }
  const r = c.map((q, i) => { const a = c[max(0, i - 1)]; const b = c[min(c.length - 1, i + 1)]; const l = hypot(b[0] - a[0], b[1] - a[1]) || 1; const nx = -(b[1] - a[1]) / l; const ny = (b[0] - a[0]) / l; return [q[0] + nx * q[2], q[1] + ny * q[2], q[0] - nx * q[3], q[1] - ny * q[3]]; });
  return { r, sk: 0.14, ...o };
};
export const strip = (r, o = {}) => ({ r, ...o });
/** straight stroke from a to b; w0/w1 full widths */
export const bar = (x0, y0, x1, y1, w0, w1 = w0, o = {}) => { const l = hypot(x1 - x0, y1 - y0) || 1; const nx = -(y1 - y0) / l / 2; const ny = (x1 - x0) / l / 2; return { r: [0, 0.5, 1].map((t) => { const w = lerp(w0, w1, t); const x = lerp(x0, x1, t); const y = lerp(y0, y1, t); return [x + nx * w, y + ny * w, x - nx * w, y - ny * w]; }), sk: 0.1, ...o }; };
/** arc of a circle/ellipse in degrees, y down; w = list of half widths along it */
export const arc = (cx, cy, rx, ry, a0, a1, w, o = {}) => { const n = max(6, Math.ceil(abs(a1 - a0) / 8)); const r = []; const d = a1 > a0 ? 1 : -1; for (let i = 0; i <= n; i++) { const t = i / n; const a = (lerp(a0, a1, t) * PI) / 180; const f = t * (w.length - 1); const k = min(w.length - 2, Math.floor(f)); const h = w.length === 1 ? w[0] : lerp(w[k], w[k + 1], f - k); const io = (q) => [cx + (rx + q) * cos(a), cy + (ry + q) * sin(a)]; const [A, B] = [io(-h * d), io(h * d)]; r.push([...A, ...B]); } return { r, sk: 0.14, ...o }; };
/** solid sweep pivoting on an apex */
export const fan = (ax, ay, R, a0, a1, o = {}) => { const n = max(4, Math.ceil(abs(a1 - a0) / 8)); return { r: Array.from({ length: n + 1 }, (_, i) => { const a = (lerp(a0, a1, i / n) * PI) / 180; return [ax + R * cos(a), ay + R * sin(a), ax, ay]; }), ...o }; };
export const warp = (s, f) => ({ ...s, r: s.r.map((q) => { const a = f(q[0], q[1]); const b = f(q[2], q[3]); return [a[0], a[1], b[0], b[1]]; }) });
export const turn = (cx, cy, deg, dx = 0, dy = 0, k = 1) => { const a = (deg * PI) / 180; const c = cos(a) * k; const s = sin(a) * k; return (x, y) => [cx + (x - cx) * c - (y - cy) * s + dx, cy + (x - cx) * s + (y - cy) * c + dy]; };

// ---- the orange part: 40 points round, 10 to a side, so every shape can become every other -------------------
const poly = (v) => { const o = []; const n = v.length; const per = 40 / n; let acc = 0; for (let i = 0; i < n; i++) { const m = Math.round((i + 1) * per) - acc; acc += m; const b = v[(i + 1) % n]; for (let j = 0; j < m; j++) { o.push([lerp(v[i][0], b[0], j / m), lerp(v[i][1], b[1], j / m)]); } } return o; };
const round = (f) => Array.from({ length: 40 }, (_, i) => f(((-135 + i * 9) * PI) / 180));
export const SHAPES = {
  disc: () => round((a) => { const e = 1 + 0.012 * sin(2 * a + 0.6) + 0.008 * sin(3 * a); return [cos(a) * e, sin(a) * e]; }),
  key: () => poly([[-1, -0.7], [1, -0.72], [0.47, 0.7], [-0.45, 0.71]]),
  bar: () => poly([[-1, -0.38], [1, -0.4], [1.02, 0.38], [-0.99, 0.39]]),
  dome: () => { const o = []; for (let i = 0; i < 26; i++) { const a = PI + (PI * i) / 26; o.push([cos(a), sin(a) + 0.5]); } for (let i = 0; i < 14; i++) { o.push([1 - (2 * i) / 14, 0.5]); } return [...o.slice(6), ...o.slice(0, 6)]; },
  half: () => { const o = []; for (let i = 0; i < 26; i++) { const a = -PI / 2 + (PI * i) / 26; o.push([cos(a) - 0.5, sin(a)]); } for (let i = 0; i < 14; i++) { o.push([-0.5, 1 - (2 * i) / 14]); } return o; },
  hex: () => poly([0, 1, 2, 3, 4, 5].map((i) => [cos(((i * 60 - 120) * PI) / 180), sin(((i * 60 - 120) * PI) / 180)])),
  sand: () => poly([[-1, -0.6], [1, -0.6], [0.06, 0.7], [-0.06, 0.7]]),
  tick: () => poly([[-0.98, -0.08], [-0.62, -0.36], [-0.24, 0.2], [0.72, -0.86], [1.04, -0.56], [-0.2, 0.84]]),
  cross: () => poly([[-0.92, -0.62], [-0.62, -0.92], [0, -0.3], [0.62, -0.92], [0.92, -0.62], [0.3, 0], [0.92, 0.62], [0.62, 0.92], [0, 0.3], [-0.62, 0.92], [-0.92, 0.62], [-0.3, 0]]),
  tube: () => { const o = []; for (let i = 0; i < 12; i++) { o.push([lerp(-1, 1, i / 12), -1]); } for (let i = 0; i < 6; i++) { o.push([1, lerp(-1, 0, i / 6)]); } for (let i = 0; i < 16; i++) { const a = (PI * i) / 16; o.push([cos(a), sin(a)]); } for (let i = 0; i < 6; i++) { o.push([-1, lerp(0, -1, i / 6)]); } return o; },
};
const base = {}; const shape = (n) => { base[n] ??= SHAPES[n](); return base[n]; };
/** dab: { x, y, r, k: shape, a: degrees, sx, sy, sk: surface tilt } → local points */
const local = (d) => { if (d.pts) { return d.pts; } const a = ((d.a ?? 0) * PI) / 180; const c = cos(a); const s = sin(a); const sx = d.r * (d.sx ?? 1); const sy = d.r * (d.sy ?? 1); return shape(d.k ?? 'disc').map(([x, y]) => { const X = x * sx; const Y = y * sy + (d.sk && y < 0 ? d.sk * x * -y : 0); return [X * c - Y * s, X * s + Y * c]; }); };
const smear = (q, c0, c1, c2, r) => {
  const dx = c0[0] - c2[0]; const dy = c0[1] - c2[1]; const D = hypot(dx, dy);
  if (D < r * 0.3) { return q.map((p) => [p[0] + c0[0], p[1] + c0[1]]); }
  const v = [dx / D, dy / D]; const k = clamp((D / r - 0.3) / 0.9);
  return q.map((p) => { const f = p[0] * v[0] + p[1] * v[1]; const l = [p[0] - v[0] * f, p[1] - v[1] * f]; const b = clamp(-f / r) ** 1.35 * k; const t = b * 0.95; const m = 1 - t; const B = [0, 1].map((i) => m * m * c0[i] + 2 * m * t * c1[i] + t * t * c2[i]); const w = 1 - 0.93 * b; const g = f > 0 ? f * (1 + 0.1 * k) : f * (1 - 0.8 * b); return [B[0] + l[0] * w * (1 - 0.06 * k) + v[0] * g, B[1] + l[1] * w * (1 - 0.06 * k) + v[1] * g]; });
};

// ---- outline: clean edges, exact corners, and a few sharp slits where the brush lifts --------------------
const HAIR = [[0.2, 0.62, 0.42], [0.31, 1, 0.62], [0.74, 0.8, 0.5]]; // where across the brush, how deep, how wide (half)
const cap = (at, L, dry, dir, seed, small, sk) => { // points across one end, from the left edge to the right edge
  const W = (() => { const r = at(dir > 0 ? L : 0); return hypot(r[0] - r[2], r[1] - r[3]); })();
  const P = (u, s) => { const r = at(dir > 0 ? L - s : s); return [lerp(r[0], r[2], u), lerp(r[1], r[3], u)]; };
  const m = seed % 2 === (dir > 0 ? 1 : 0); const wet = dry < 0.04 || W < 5 || small;
  const slant = min(L * 0.25, W * (wet ? sk : max(sk, 0.13 * min(1, dry * 3)))); const S = (u) => slant * (m ? 1 - u : u) ** 1.25;
  if (wet) { return { a: S(0), b: S(1), p: [P(0, S(0)), P(0.5, S(0.5)), P(1, S(1))] }; }
  const H = (W > 13 ? HAIR : HAIR.slice(1, 2)).map(([u, d, w]) => [m ? u : 1 - u, d, w]).sort((x, y) => x[0] - y[0]); const D = min(L * 0.55, 44) * dry; const p = [P(0, S(0))]; let step = 0;
  for (const [u, d, w] of H) { // each hair-split: a mouth, two long taut sides, one point; the lock beyond it lands a touch shorter
    const h = (w * min(dry * 2.5, 1.15)) / W; const next = step + (step > 0.5 ? -0.9 : 1.1) * min(1, dry * 2.5); const deep = max(D * d, S(u) + 3);
    for (const t of [0, 0.35, 0.7]) { p.push(P(u - h * (1 - t), lerp(S(u) + step, deep, t))); } p.push(P(u, deep)); for (const t of [0.7, 0.35, 0]) { p.push(P(u + h * (1 - t), lerp(S(u) + next, deep, t))); } step = next;
  }
  p.push(P(1, S(1) + step)); return { a: S(0), b: S(1) + step, p };
};
const f1 = (v) => Math.round(v * 100) / 100;
const trace = (raw, ph, amp = 0.32) => { // hand: a slow, tiny drift of the whole edge; true corners stay, everything between them is one even curve
  const g = raw.filter((p, i) => { const b = raw[(i + 1) % raw.length]; return hypot(b[0] - p[0], b[1] - p[1]) > 0.04; }); const n = g.length; if (n < 3) { return ''; }
  const corner = g.map((c, i) => { const p = g[(i + n - 1) % n]; const e = g[(i + 1) % n]; const a = [c[0] - p[0], c[1] - p[1]]; const b = [e[0] - c[0], e[1] - c[1]]; return (a[0] * b[0] + a[1] * b[1]) / (hypot(...a) * hypot(...b)) < 0.6; });
  const at = corner.flatMap((c, i) => (c ? [i] : [])); const drift = ([x, y]) => [x + amp * sin(y * 0.085 + x * 0.03 + ph * 2.1), y + amp * sin(x * 0.075 - y * 0.02 + ph * 1.7 + 1)];
  const even = (run, closed) => { const q = closed ? [...run, run[0]] : run; const s = [0]; for (let i = 1; i < q.length; i++) { s.push(s[i - 1] + hypot(q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1])); } const T = s.at(-1); const m = max(min(q.length - 1, closed ? 16 : 9), Math.round(T / 6.5)); const o = []; let k = 1; for (let i = 0; i <= m; i++) { const d = (T * i) / m; while (k < q.length - 1 && s[k] < d) { k++; } const t = clamp((d - s[k - 1]) / (s[k] - s[k - 1] || 1)); o.push(drift([lerp(q[k - 1][0], q[k][0], t), lerp(q[k - 1][1], q[k][1], t)])); } return o; };
  const M = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2].map(f1);
  if (!at.length) { const z = even(g, true).slice(0, -1); const k = z.length; if (k < 3) { return ''; } return `M${M(z[k - 1], z[0])}${z.map((c, i) => `Q${c.map(f1)} ${M(c, z[(i + 1) % k])}`).join('')}Z`; }
  let d = '';
  at.forEach((a, i) => { const b = at[(i + 1) % at.length]; const run = [g[a]]; for (let k = (a + 1) % n; k !== b; k = (k + 1) % n) { run.push(g[k]); } run.push(g[b]); const z = even(run, false); d += i ? '' : `M${z[0].map(f1)}`; for (let k = 1; k < z.length - 1; k++) { d += `Q${z[k].map(f1)} ${k === z.length - 2 ? z[k + 1].map(f1) : M(z[k], z[k + 1])}`; } if (z.length === 2) { d += `L${z[1].map(f1)}`; } });
  return `${d}Z`;
};
/** ribs where the brush doubles back on itself */
const folds = (r) => { const o = []; for (let i = 1; i < r.length; i++) { const a = r[i - 1]; const b = r[i]; const m = mid(a); const q = mid(b); const d = [q[0] - m[0], q[1] - m[1]]; if ((b[0] - a[0]) * d[0] + (b[1] - a[1]) * d[1] < -1e-3 || (b[2] - a[2]) * d[0] + (b[3] - a[3]) * d[1] < -1e-3) { o.push(i); } } return o; };
const patch = (s) => { const on = new Set(folds(s.r).flatMap((i) => [i - 1, i, i + 1])); let d = ''; for (const i of on) { if (i > 0 && i < s.r.length) { const [a, b] = [s.r[i - 1], s.r[i]].map((q) => { const m = mid(q); return q.map((v, k) => m[k % 2] + (v - m[k % 2]) * 0.95); }); for (const t of [[a[0], a[1], a[2], a[3], b[0], b[1]], [a[2], a[3], b[2], b[3], b[0], b[1]]]) { const c = (t[2] - t[0]) * (t[5] - t[1]) - (t[3] - t[1]) * (t[4] - t[0]); const v = c > 0 ? t : [t[0], t[1], t[4], t[5], t[2], t[3]]; if (abs(c) > 0.02) { d += `M${v.slice(0, 2).map(f1)}L${v.slice(2, 4).map(f1)}L${v.slice(4).map(f1)}Z`; } } } } return d; };
const outline = (s, ph, small) => {
  const L0 = lens(s.r); const L = L0.at(-1); if (L < 0.5) { return ''; }
  const F = s.dry || s.tail ? folds(s.r) : []; const wetIf = (v, near) => (v && F.some(near) ? 0 : v); const dry = wetIf(s.dry ?? 0, (i) => L - L0[i] < 26); const tail = wetIf(s.tail ?? 0, (i) => L0[i] < 26);
  const at = (q) => rib(s.r, L0, q); const e = cap(at, L, dry, 1, s.seed ?? 0, small, s.sk ?? 0); const b = cap(at, L, tail, -1, s.seed ?? 0, small, s.sk ?? 0);
  const left = []; const right = []; s.r.forEach((r, i) => { if (L0[i] > b.a + 0.1 && L0[i] < L - e.a - 0.1) { left.push([r[0], r[1]]); } if (L0[i] > b.b + 0.1 && L0[i] < L - e.b - 0.1) { right.push([r[2], r[3]]); } });
  return trace([...left, ...e.p, ...right.reverse(), ...b.p.reverse()], ph);
};
/** pose → paint layers, bottom to top: { k: 'ink' | 'dab' | 'cut', d, w? } ('cut' lifts paint off, w widens it) */
export const paint = (pose, { small = false, gap = small ? 3.6 : 2.4 } = {}) => {
  const ph = pose.ph ?? 0; const ink = pose.s.map((s) => outline(s, ph, small)).join('');
  const dab = pose.d.filter((d) => d.r > 0.4).map((d) => { const q = local(d); return trace(d.h ? smear(q, [d.x, d.y], d.h[0], d.h[1], d.r) : q.map((p) => [p[0] + d.x, p[1] + d.y]), ph + 1, 0.2); }).join('');
  const pat = pose.s.map(patch).join(''); const o = pose.top === 's' ? [{ k: 'dab', d: dab }, { k: 'cut', d: ink, w: gap * 2 }, { k: 'ink', d: ink }] : [{ k: 'ink', d: ink }, { k: 'cut', d: dab, w: gap * 2 }, { k: 'dab', d: dab }];
  if (pat && pose.top === 's') { o.push({ k: 'ink', d: pat }); } else if (pat) { o.splice(1, 0, { k: 'ink', d: pat }); }
  if (pose.cut?.length) { o.push({ k: 'cut', d: pose.cut.map((s) => outline(s, ph, true)).join('') }); }
  return o.filter((l) => l.d);
};

// ---- turning one pose into another ---------------------------------------------------------------------
const dirOf = (r, end) => { const k = min(3, r.length - 1); const a = mid(end ? r[r.length - 1 - k] : r[0]); const b = mid(end ? r.at(-1) : r[k]); const l = hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
const upright = (r) => { let q = 0; for (let i = 1; i < r.length; i++) { const a = mid(r[i - 1]); const b = mid(r[i]); q += (b[1] - a[1]) * (r[i][2] - r[i][0]) + (b[0] - a[0]) * (r[i][1] - r[i][3]); } return q < 0 ? r.map((v) => [v[2], v[3], v[0], v[1]]) : r; };
/** while it travels a stroke is one taut brushmark: k = 0 leaves the ribs, 1 makes centre and width run smooth */
const taut = (r0, k, sig = 6) => {
  if (k < 0.01) { return r0; }
  const s0 = lens(r0); const T = s0.at(-1); if (T < 4) { return r0; }
  const m = Math.ceil(T / 2.6); const q = Array.from({ length: m + 1 }, (_, i) => rib(r0, s0, (T * i) / m)); const c = q.map(mid); const w = q.map((v) => hypot(v[0] - v[2], v[1] - v[3])); const st = T / m; const R = Math.ceil((2.4 * sig) / st);
  const S = q.map((_, i) => { const z = min(R, i, m - i); let W = 0; let x = 0; let y = 0; for (let j = -z; j <= z; j++) { const g = exp(-(((j * st) / sig) ** 2) / 2); W += g; x += g * c[i + j][0]; y += g * c[i + j][1]; } let V = 0; let h = 0; for (let j = max(0, i - R); j <= min(m, i + R); j++) { const g = exp(-((((j - i) * st) / sig) ** 2) / 2); V += g; h += g * w[j]; } return [x / W, y / W, h / V / 2]; });
  return q.map((v, i) => { const a = S[max(0, i - 2)]; const b = S[min(m, i + 2)]; const l = hypot(b[0] - a[0], b[1] - a[1]) || 1; const nx = (-(b[1] - a[1]) / l) * S[i][2]; const ny = ((b[0] - a[0]) / l) * S[i][2]; return mix(v, [S[i][0] + nx, S[i][1] + ny, S[i][0] - nx, S[i][1] - ny], k); });
};
const wid = (r) => hypot(r[0] - r[2], r[1] - r[3]);
const joinRibs = (a, b) => { // the flourish between two strokes
  const ra = a.at(-1); const rb = b[0]; const p = mid(ra); const q = mid(rb); const u = dirOf(a, true); const v = dirOf(b, false); const d = hypot(q[0] - p[0], q[1] - p[1]); const m = d * 1.1 + 4; const n = max(6, Math.ceil(d / 4) + 6); const o = [];
  const C = (t) => { const t2 = t * t; const t3 = t2 * t; return [0, 1].map((i) => (2 * t3 - 3 * t2 + 1) * p[i] + (t3 - 2 * t2 + t) * m * u[i] + (3 * t2 - 2 * t3) * q[i] + (t3 - t2) * m * v[i]); };
  const na = [(ra[0] - ra[2]) / (wid(ra) || 1), (ra[1] - ra[3]) / (wid(ra) || 1)]; const nb = [(rb[0] - rb[2]) / (wid(rb) || 1), (rb[1] - rb[3]) / (wid(rb) || 1)];
  for (let i = 1; i < n; i++) { const t = i / n; const c = C(t); const e = C(min(1, t + 0.02)); const f = C(max(0, t - 0.02)); const l = hypot(e[0] - f[0], e[1] - f[1]) || 1; let N = [-(e[1] - f[1]) / l, (e[0] - f[0]) / l]; const wa = clamp(1 - t * 4); const wb = clamp(1 - (1 - t) * 4); N = [0, 1].map((k) => N[k] * (1 - wa - wb) + (wid(ra) > 1 ? na[k] : N[k]) * wa + (wid(rb) > 1 ? nb[k] : N[k]) * wb); const h = max(2.4, (lerp(min(wid(ra), 24), min(wid(rb), 24), t) / 2) * (1 - 0.52 * sin(PI * t))); o.push([c[0] + N[0] * h, c[1] + N[1] * h, c[0] - N[0] * h, c[1] - N[1] * h]); }
  return o;
};
const flow = (A, B, live) => {
  const turnCost = (x, y) => { const p = mid(x.at(-1)); const q = mid(y[0]); const d = hypot(q[0] - p[0], q[1] - p[1]) || 1; const g = [(q[0] - p[0]) / d, (q[1] - p[1]) / d]; const u = dirOf(x, true); const v = dirOf(y, false); return d * 0.6 + (17 + 1100 / (d + 14)) * (2 - (u[0] * g[0] + u[1] * g[1]) - (v[0] * g[0] + v[1] * g[1])); };
  let best = null;
  for (const ra of [0, 1]) { for (const rb of [0, 1]) { const x = ra ? flip(A.r) : A.r; const y = rb ? flip(B.r) : B.r; const c = turnCost(x, y) + rb * 10 + (live ? ra * 60 : 0); if (!best || c < best.c) { best = { c, x, y, ra, rb }; } } }
  const { x, y, ra, rb } = best; const j = joinRibs(x, y); const la = lens(x).at(-1); const lb = lens(y).at(-1); const u = dirOf(y, true); const e = y.at(-1); const over = [1, 2, 3].map((i) => e.map((v, k) => v + u[k % 2] * i * 1.8)); const P = [...x, ...j, ...y, ...over]; const total = lens([...x, ...j, ...y]).at(-1); const start = total - lb; const wm = max(...P.map(wid)); const u0 = dirOf(x, true);
  return { length: total - la, weight: (wid(x[x.length >> 1]) + wid(y[y.length >> 1])) / 2, at: (h) => {
    if (h <= 0) { return A; } if (h >= 1) { return B; }
    const f = live ? 1 - (1 - clamp(h / 0.72)) ** 2.1 : ease(h / 0.72, 1.9); const g = ease((h - 0.2) / 0.8, 1.8);
    const head = la + (total - la) * f + 4.6 * sin(PI * clamp((h - 0.6) / 0.4)) * (h > 0.6 ? 1 : 0); const tail = start * g; const b = sin(PI * h) ** 0.7; const lim = lerp(wm, A.heel === 1 || B.heel === 1 ? 12 : 20, b); const anti = live ? 0 : 2.4 * sin(PI * clamp(h / 0.34)) * (h < 0.34 ? 1 : 0);
    const r = cutStrip(P, tail, max(head, tail + 1)); const n = r.length; const ls = lens(r); const T = ls.at(-1) || 1;
    const out = r.map((q, i) => { const s = ls[i] / T; const w = wid(q); const k = (w > lim ? lim / w : 1) * (1 - 0.13 * b) * (1 - 0.5 * b * clamp((0.4 - s) / 0.4) ** 1.2) * (1 - 0.2 * b * clamp((s - 0.93) / 0.07)); const p = B.heel ?? A.heel ?? 0.5; const c = [lerp(q[0], q[2], p), lerp(q[1], q[3], p)]; return [0, 1, 2, 3].map((i4) => c[i4 % 2] + (q[i4] - c[i4 % 2]) * k - u0[i4 % 2] * anti); });
    const da = A.dry ?? 0; const db = B.dry ?? 0; const q = ease(h * 1.5); const z = ease((h - 0.55) / 0.45);
    return { r: taut(out, clamp(min(h * 5, (1 - h) * 4))), sk: lerp(A.sk ?? 0, B.sk ?? 0, h) + 0.2 * b, seed: A.seed, dry: ra ? (rb ? 0 : db * z) : max(da * (1 - q), rb ? 0 : db * z), tail: max(0.95 * b * clamp(1.25 - h), ra ? da * (1 - q) : (A.tail ?? 0) * (1 - q), rb ? db * z : 0), n };
  } };
};
const bend = (A, B) => { const n = max(24, A.r.length, B.r.length); const a = resample(A.r, n); const b = resample(B.r, n); const near = A.r.length === B.r.length && A.r.length < 24; const x = near ? A.r : a; const y = near ? B.r : b;
  return { length: hypot(mid(x[0])[0] - mid(y[0])[0], mid(x[0])[1] - mid(y[0])[1]) + 8, weight: wid(y[y.length >> 1]), at: (h) => { if (h <= 0) { return A; } if (h >= 1) { return B; } return { seed: A.seed, dry: lerp(A.dry ?? 0, B.dry ?? 0, ease(h)) + 0.25 * sin(PI * h), tail: (A.tail ?? 0) * (1 - h), r: x.map((q, i) => { const z = clamp((h - (0.3 * i) / x.length) / 0.7); return mix(q, y[i], ease(z) + 0.12 * sin(PI * clamp((z - 0.55) / 0.45))); }) }; } }; };
const lay = (B) => { const L = lens(B.r).at(-1); return { length: L, weight: wid(B.r[B.r.length >> 1]), at: (h) => { const g = 1 - (1 - clamp(h)) ** 2.2; if (h >= 1) { return B; } if (L * g < 1.5) { return null; } return { ...B, r: cutStrip(B.r, 0, L * g), dry: (B.dry ?? 0) * ease((h - 0.6) / 0.4) }; } }; };
const lift = (A) => { const L = lens(A.r).at(-1); return { length: L, weight: wid(A.r[A.r.length >> 1]), lift: true, at: (h) => { const g = ease(h, 1.6); if (h >= 1 || L * (1 - g) < 2) { return null; } return { ...A, r: cutStrip(A.r, L * g, L), tail: 0.9 * clamp(h * 3) }; } }; };
const apart = (A, B) => { const a = resample(A.r, 12); const b = resample(B.r, 12); return a.reduce((s, q, i) => s + max(hypot(q[0] - b[i][0], q[1] - b[i][1]), hypot(q[2] - b[i][2], q[3] - b[i][3])), 0) / 12; };
const mover = (A, B, live) => { if (apart(A, B) < 15) { return bend(A, B); } const f = { ...B, r: flip(B.r) }; if (apart(A, f) < 12) { const m = bend(A, f); return { ...m, at: (h) => (h >= 1 ? B : m.at(h)) }; } return flow(A, B, live); };
const match = (p, q) => { let best = [Infinity, 0]; for (let k = 0; k < 40; k++) { let c = 0; for (let i = 0; i < 40; i++) { const z = q[(i + k) % 40]; c += (p[i][0] - z[0]) ** 2 + (p[i][1] - z[1]) ** 2; } if (c < best[0] - 0.01) { best = [c, k]; } } return q.map((_, i) => q[(i + best[1]) % 40]); };
const dabMove = (a, b, live) => {
  const d = hypot(b.x - a.x, b.y - a.y); const up = abs(b.x - a.x) > 6 ? -0.26 : 0; const m = [(a.x + b.x) / 2 + (abs(b.x - a.x) <= 6 ? d * (a.x + b.x > 110 ? -0.2 : 0.2) : 0), (a.y + b.y) / 2 + d * up]; const c = [2 * m[0] - (a.x + b.x) / 2, 2 * m[1] - (a.y + b.y) / 2]; const p = local(a); const q = match(p, local(b)); const v = live && a.v ? a.v : [0, 0];
  const at = (t) => { const e = ease(t, 2); const n = 1 - e; const s = clamp(t) * (1 - clamp(t)) ** 3 * 0.5; return [n * n * a.x + 2 * n * e * c[0] + e * e * b.x + v[0] * s, n * n * a.y + 2 * n * e * c[1] + e * e * b.y + v[1] * s]; };
  return { dist: d, at: (h) => { const t = clamp((h - (live ? 0 : 0.08)) / (live ? 0.8 : 0.72)); if (t <= 0) { return a; } if (h >= 1) { return b; } const e = ease(t, 1.8); const k = d > 6 ? 0.13 * sin(PI * clamp((h - 0.78) / 0.22)) * (h > 0.78 ? 1 : 0) : 0; const [x, y] = at(t); return { x, y, r: lerp(a.r, b.r, e), pts: p.map((z, i) => [lerp(z[0], q[i][0], e) * (1 + k), lerp(z[1], q[i][1], e) * (1 - k)]), h: [at(t - 0.075), at(t - 0.15)] }; } };
};
/** a passage from a drawing to a drawing; live = the brush is already moving */
export const passage = (A, B, live = false) => {
  const s = []; const n = max(A.s.length, B.s.length);
  for (let i = 0; i < n; i++) { const [a, b] = [A.s[i], B.s[i]]; const [t0, t1] = i === 0 ? [0, 0.93] : [0.08, 1]; let m; let w = [t0, t1]; if (a && b) { m = mover({ seed: i, ...a }, { seed: i, ...b }, live); } else if (b) { m = lay({ seed: i, ...b }); w = [0.42 + 0.1 * (i - A.s.length), 1]; } else { m = lift({ seed: i, ...a }); w = [0, 0.5]; } s.push({ m, w }); }
  const d = []; const k = max(A.d.length, B.d.length); for (let i = 0; i < k; i++) { const a = A.d[i] ?? { ...A.d[0], r: 0.1, pts: undefined, sx: 1, sy: 1 }; const b = B.d[i] ?? { ...B.d[0], r: 0.1, pts: undefined }; d.push(dabMove(a, b, live)); }
  const cutA = A.cut?.map((c) => lift(c)) ?? []; const cutB = B.cut?.map((c, i) => ({ m: lay(c), t: i * 0.12 })) ?? [];
  return { s, d, at: (h) => ({ s: s.map(({ m, w }) => m.at((h - w[0]) / (w[1] - w[0]))).filter(Boolean), d: d.map((m) => m.at(h)), top: h < 0.45 ? A.top : B.top, cut: [...cutA.map((m) => m.at(h / 0.4)), ...cutB.map(({ m, t }) => (h < 0.62 + t ? null : m.at((h - 0.62 - t) / (0.38 - t))))].filter(Boolean) }) };
};
const HAND = [0, 1, 2, 1.4]; const FPS = 24;
/** the drawing of a held or looping state, u seconds in */
export const hold = (agent, state, sec) => {
  const S = agent.states[state]; const t = Math.floor(sec * FPS + 1e-6) / FPS; const u = (t / S.T) % 1; const p = S.f(u); const b = 0.6 / FPS / S.T;
  const w = (q) => ((q % 1) + 1) % 1;
  if (t > 0.05) { const [q1, q2] = [S.f(w(u - b)), S.f(w(u - 2 * b))]; p.d.forEach((d, i) => { if (q2.d[i] && !d.still) { d.h = [[q1.d[i].x, q1.d[i].y], [q2.d[i].x, q2.d[i].y]]; d.v = [(d.x - q2.d[i].x) / (2 * b * S.T) * 0.5, (d.y - q2.d[i].y) / (2 * b * S.T) * 0.5]; } }); }
  p.ph = HAND[Math.floor(t * 5) % 4]; p.s.forEach((s, i) => { s.seed ??= i; s.r = upright(s.r); }); return p;
};
export const PASS = 0.5; // seconds
/** a seekable performance: play(agent).go(state, time) in time order, then at(time) in any order */
export const play = (agent, first = 'idle') => {
  const log = [{ t: 0, to: first, p: null }];
  const at = (t) => { let e = log[0]; for (const l of log) { if (l.t <= t) { e = l; } } if (!e.p) { return hold(agent, e.to, t - e.t); } const q = Math.floor((t - e.t) * FPS + 1e-6) / FPS; if (q >= PASS) { return hold(agent, e.to, t - e.t - PASS); } const o = e.p.at((q + 1 / FPS) / (PASS + 1 / FPS)); o.ph = HAND[Math.floor(t * 5) % 4]; return o; };
  const go = (to, t) => { const l = log.at(-1); if (l.to === to) { return null; } const live = Boolean(l.p) && t - l.t < PASS; const e = { t, to, from: l.to, live, p: passage(at(t), hold(agent, to, 0), live) }; log.push(e); return e; };
  return { at, go, log, state: (t) => log.filter((l) => l.t <= t).at(-1).to };
};
