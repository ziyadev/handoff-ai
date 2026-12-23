s=open('app/engine.js').read()
def r(a,b,c=1):
    global s
    assert s.count(a)>=1,a[:60]; s=s.replace(a,b)
r("  for (let i = 0; i < n - 1; i++) {\n    const l = hypot(p[i + 1]","""  const ds = p.map((q, i) => (i ? hypot(q[0] - p[i - 1][0], q[1] - p[i - 1][1]) : 0));
  const slope = (k) => { const g = (i) => ((p[i][k] ?? p[i][2]) - (p[i - 1][k] ?? p[i - 1][2])) / (ds[i] || 1); return p.map((_, i) => { if (i === 0) { return g(1); } if (i === n - 1) { return g(i); } const [a, b] = [g(i), g(i + 1)]; return a * b <= 0 ? 0 : (2 * a * b) / (a + b); }); };
  const ws = [slope(2), slope(3)];
  for (let i = 0; i < n - 1; i++) {\n    const l = hypot(p[i + 1]""")
r("      const e = t * t * (3 - 2 * t);\n","")
r(".concat([lerp(p[i][2], p[i + 1][2], e), lerp(p[i][3] ?? p[i][2], p[i + 1][3] ?? p[i + 1][2], e)])",".concat([2, 3].map((k) => max(0, h[0] * (p[i][k] ?? p[i][2]) + h[1] * ws[k - 2][i] + h[2] * (p[i + 1][k] ?? p[i + 1][2]) + h[3] * ws[k - 2][i + 1])))")
r("q[1] - ny * q[3]]; });\n  return { r, ...o };","q[1] - ny * q[3]]; });\n  return { r, sk: 0.14, ...o };")
r("return { r, ...o }; };\n/** solid","return { r, sk: 0.14, ...o }; };\n/** solid")
r("y - ny * w]; }), ...o }; };","y - ny * w]; }), sk: 0.1, ...o }; };")
a=s.index("const HAIR"); b=s.index("const f1 =")
s=s[:a]+'''const HAIR = [[0.24, 0.66, 0.75], [0.62, 1, 1.05], [0.85, 0.4, 0.6]]; // where across the brush, how deep, how wide
const cap = (at, L, dry, dir, seed, small, sk) => { // points across one end, from the left edge to the right edge
  const W = (() => { const r = at(dir > 0 ? L : 0); return hypot(r[0] - r[2], r[1] - r[3]); })();
  const P = (u, s) => { const r = at(dir > 0 ? L - s : s); return [lerp(r[0], r[2], u), lerp(r[1], r[3], u)]; };
  const slant = min(L * 0.2, W * sk); const m = seed % 2 === (dir > 0 ? 1 : 0);
  if (dry < 0.04 || W < 5 || small) { const [a, b] = m ? [slant, 0] : [0, slant]; return { a, b, p: [P(0, a), P(1, b)] }; }
  const n = W > 21 ? 3 : 2; const H = HAIR.slice(0, n).map(([u, d, w]) => [m ? 1 - u : u, d, w]).sort((a, b) => a[0] - b[0]);
  const D = min(L * 0.5, 32) * dry; let off = [2.4, 0, 1.5, 3.6].slice(0, n + 1).map((o) => min(L * 0.15, o * min(1, dry * 2.2))); if (m) { off = off.reverse(); }
  const p = [P(0, off[0])]; H.forEach(([u, d, w], i) => { const h = (w * min(dry * 2, 1)) / W; const q = [0, 0.4, 0.75]; for (const t of q) { p.push(P(u - h * (1 - t), max(t * D * d, off[i]))); } p.push(P(u, D * d)); for (const t of q.reverse()) { p.push(P(u + h * (1 - t), max(t * D * d, off[i + 1]))); } });
  p.push(P(1, off[n])); return { a: off[0], b: off[n], p };
};
'''+s[b:]
r("s.seed ?? 0, small); const b = cap(at, L, s.tail ?? 0, -1, s.seed ?? 0, small);","s.seed ?? 0, small, s.sk ?? 0); const b = cap(at, L, s.tail ?? 0, -1, s.seed ?? 0, small, s.sk ?? 0);")
r("amp = 0.28","amp = 0.4")
open('app/engine.js','w').write(s)
s=open('app/agents.js').read()
def line(ag,st_,new):
    global s
    i=s.index(f"export const {ag} ="); i=s.index(f"\n  {st_}: ",i); j=s.index("\n",i+1); s=s[:i]+f"\n  {st_}: "+new+s[j:]
line('reviewer','waiting',"st(3, (u) => { const n = Math.floor(u * 6); const v = u * 6 - n; const a = -90 + 60 * (n + key(v, [[0, 0], [0.62, 0], [0.8, 1.16], [1, 1]])); const r = (a * PI) / 180; return { s: [arc(50, 50, 37, 37, 128, 470, [5, 8, 9, 9, 8.5, 7], { dry: 0.35 })], d: [D(50 + 9 * cos(r), 50 + 9 * sin(r), 15, { k: 'bar', a, sy: 0.8, still: true })] }; }, [0, 1, 2, 3, 4, 5].map((i) => [(i + 0.72) / 6, 'dab_land', 0.12])),")
line('fixer','paused',"st(3, (u) => { const b = 0.4 * wave(u); return { s: [strip([[13, 14, 41, 15], [14, 90, 40.5, 89]], { dry: 0.2 }), strip([[59, 15, 87, 14], [59.5, 89, 86, 90]], { dry: 0.2 })], d: [K(50, 27 + b, { r: 20 })] }; }),")
line('fixer','question',"st(1.7, (u) => { const a = key(u, [[0, 0], [0.4, 0], [0.5, -16], [0.62, 14], [0.74, -8], [0.86, 0], [1, 0]]); return { s: [strip([[21, 42, 41, 39], [20, 8, 41, 27], [80, 9, 59, 27], [79, 61, 59, 43], [60, 61, 39.5, 43], [60, 75, 40, 74]], { dry: 0 })], d: [K(50, 91, { r: 12.5, a })] }; }, [[0.5, 'dab_land', 0.2], [0.62, 'dab_land', 0.2]]),")
line('security','thinking',"st(2, (u) => { const c = (v) => key(v, [[0, 0], [0.05, -7], [0.16, 97], [0.21, 90], [0.3, 83], [0.42, 187], [0.47, 180], [0.55, 173], [0.67, 277], [0.72, 270], [0.8, 263], [0.94, 366], [1, 360]]); return { s: [warp(NW({ dry: 0.2 }), turn(50, 50, c(u), 0, 0, 0.95)), warp(SE({ dry: 0.2 }), turn(50, 50, c(max(0, u - 0.012)), 0, 0, 0.95))], d: [D(50, 50, 12.8 - 2 * abs(sin(4 * PI * u)))] }; }, [[0.18, 'dab_land', 0.3], [0.44, 'dab_land', 0.3], [0.69, 'dab_land', 0.3], [0.96, 'dab_land', 0.35]]),")
line('security','done',"st(2.4, (u) => { const b = 0.4 * wave(u); return { s: [strip([[17.5, 94, 4, 95], [17.5, 17.5, 4, 4.5], [81, 17, 82, 4]], { dry: 0 }), strip([[82.5, 5, 96, 5], [82.5, 82.5, 96, 96], [18.5, 82, 19, 95.5]], { dry: 0 })], d: [D(50, 50, 29 + b)], cut: [strip([[31, 52, 37.5, 45.5], [46.5, 67.5, 46, 54], [70, 41.5, 63, 35]])] }; }),")
line('security','error',"st(1.6, (u) => { const k = key(u, [[0, 0], [0.3, 0], [0.4, 3], [0.5, 0], [0.6, 2.6], [0.72, 0], [1, 0]]); return { s: [strip([[8, 35, 22, 21], [35 - k, 62, 49 - k, 62], [8, 89, 22, 103]], { dry: 0 }), strip([[78, 21, 92, 35], [51 + k, 62, 65 + k, 62], [78, 103, 92, 89]], { dry: 0 })], d: [D(50, 22 - k * 0.8, 14)] }; }, [[0.4, 'dab_land', 0.3], [0.6, 'dab_land', 0.3]]),")
line('security','paused',"st(3, (u) => { const b = 0.4 * wave(u); return { s: [strip([[16, 12, 41, 13], [16.4, 88, 41, 87]], { dry: 0.2 }), strip([[59, 13, 84, 12], [59, 87, 83.6, 88]], { dry: 0.2 })], d: [D(50, 50 + b, 13)] }; }),")
line('release','working',"st(2, (u) => { const a = 7 * wave(u); const y = 2.4 * wave(u, 0.2); const f = turn(50, 84, a, 0, y); const x = 77 - 5 * wave(u, 0.95); const q = [0, 0.2, 0.4, 0.6, 0.8, 1].map((t) => [52 - 39 * t - 5 * sin(PI * t) + 1.5 * wave(u, 0.1) * sin(PI * t), 2 + 59 * t, 53 + t, 2 + 59.5 * t]); return { s: [warp(strip(q, { dry: 0, heel: 1 }), f), warp(strip([[6, 68, 21, 89], [30, 68, 34, 92], [70, 68, 66, 92], [95, 67, 80, 89]], { dry: 0 }), f)], d: [(() => { const [px, py] = f(x, 52.8); return D(px, py, 12.6); })()] }; }, [[0.25, 'dab_land', 0.2], [0.75, 'dab_land', 0.2]]),")
line('release','waiting',"st(1.8, (u) => { const x = key(u, [[0, 0], [0.2, -9], [0.38, 1.2, 1.7], [0.48, -3.5], [0.58, 0], [1, 0]]); const g = key(u, [[0, 0], [0.36, 0], [0.42, 4], [0.52, -1], [0.62, 0], [1, 0]]); return { s: [warp(strip([[6, 42, 6.5, 90], [38, 60, 38, 90], [71, 79, 71, 90.4]], { dry: 0 }), (a, b) => [a, b]), warp(strip([[78, 14, 95, 15], [78.4, 90, 94.6, 90.5]], { dry: 0.3 }), turn(86, 90, g))], d: [D(60 + x, 57.5 + x * 0.57, 14)] }; }, [[0.38, 'dab_land', 0.3], [0.58, 'dab_land', 0.12]]),")
line('release','done',"st(2.4, (u) => { const b = 0.8 * wave(u); return { s: [strip([[2, 60, 13, 44], [18, 76, 28, 58], [35, 94, 38, 68], [62, 66, 60, 51], [90, 38, 89, 36]], { dry: 0 })], d: [D(84, 17 - b, 14)] }; }),")
line('qa','question',"st(1.7, (u) => { const k = key(u, [[0, 0], [0.45, 0], [0.56, -4], [0.66, 6, 1.6], [0.8, -1], [0.9, 0], [1, 0]]); const q = 1 - max(0, k - 1) * 0.09; return { s: [warp(arc(50, 31, 20, 20, 182, 372, [9.5, 10.5, 11, 10.5, 10], { dry: 0, sk: 0 }), (x, y) => [x, y + k]), warp(strip([[79.5, 39, 60, 35], [77, 58, 59, 46], [59.5, 60, 40.5, 47], [59, 72, 40.6, 71]], { dry: 0 }), (x, y) => [x, y + k])], d: [G(49.5, 94, 13.5, { sy: q, sx: 1 + (1 - q) * 0.5 })] }; }, [[0.67, 'dab_land', 0.4]]),")
line('tests','question',"st(1.4, (u) => { const o = key(u, [[0, 1], [0.42, 1], [0.5, 0.12], [0.62, 0.12], [0.7, 1], [1, 1]]); return { s: [strip([[17, 38, 36, 37], [17.5, 18, 36, 26], [28, 8.5, 41, 25], [66, 8, 59, 25], [82, 20, 63, 29], [82, 41, 63.5, 36]], { dry: 0 }), strip([[82, 44, 63.5, 39.5], [59.5, 63, 40.5, 52], [59.5, 74, 40.5, 73]], { dry: 0 })], d: [D(50, 91, 11.5, { k: 'bar', sy: 1.9 * o, sx: 0.95, still: true })] }; }, [[0.5, 'lift', 0.12], [0.7, 'dab_land', 0.2]]),")
line('investigator','question',"st(1.8, (u) => { const k = key(u, [[0, 0], [0.4, 0], [0.55, 6], [0.72, -4], [0.86, 0], [1, 0]]); const x = key(u, [[0, 0], [0.45, 0], [0.6, 5], [0.77, -4], [0.9, 0], [1, 0]]); return { s: [warp(curve([[22, 35, 1.5, 1.5], [28, 19, 9, 8], [46, 10.5, 14, 11], [64, 18, 16, 12], [66, 34, 15, 12], [55, 50, 10.5, 10], [48, 71, 3.5, 4]], { dry: 0.25 }), turn(49, 72, k))], d: [D(49 + x, 90, 12)] }; }, [[0.55, 'dab_land', 0.25]]),")
open('app/agents.js','w').write(s)
