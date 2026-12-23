s=open('app/engine.js').read()
def r(a,b):
    global s
    assert s.count(a)==1,(s.count(a),a[:70]); s=s.replace(a,b)
r("const wid = (r) =>","""const upright = (r) => { let q = 0; for (let i = 1; i < r.length; i++) { const a = mid(r[i - 1]); const b = mid(r[i]); q += (b[1] - a[1]) * (r[i][2] - r[i][0]) + (b[0] - a[0]) * (r[i][1] - r[i][3]); } return q < 0 ? r.map((v) => [v[2], v[3], v[0], v[1]]) : r; };
/** while it travels a stroke is one taut brushmark: k = 0 leaves the ribs, 1 makes centre and width run smooth */
const taut = (r0, k, sig = 6) => {
  if (k < 0.01) { return r0; }
  const s0 = lens(r0); const T = s0.at(-1); if (T < 4) { return r0; }
  const m = Math.ceil(T / 2.6); const q = Array.from({ length: m + 1 }, (_, i) => rib(r0, s0, (T * i) / m)); const c = q.map(mid); const w = q.map((v) => hypot(v[0] - v[2], v[1] - v[3])); const st = T / m; const R = Math.ceil((2.4 * sig) / st);
  const S = q.map((_, i) => { const z = min(R, i, m - i); let W = 0; let x = 0; let y = 0; for (let j = -z; j <= z; j++) { const g = exp(-(((j * st) / sig) ** 2) / 2); W += g; x += g * c[i + j][0]; y += g * c[i + j][1]; } let V = 0; let h = 0; for (let j = max(0, i - R); j <= min(m, i + R); j++) { const g = exp(-((((j - i) * st) / sig) ** 2) / 2); V += g; h += g * w[j]; } return [x / W, y / W, h / V / 2]; });
  return q.map((v, i) => { const a = S[max(0, i - 2)]; const b = S[min(m, i + 2)]; const l = hypot(b[0] - a[0], b[1] - a[1]) || 1; const nx = (-(b[1] - a[1]) / l) * S[i][2]; const ny = ((b[0] - a[0]) / l) * S[i][2]; return mix(v, [S[i][0] + nx, S[i][1] + ny, S[i][0] - nx, S[i][1] - ny], k); });
};
const wid = (r) =>""")
r("    return { r: out, seed: A.seed,","    return { r: taut(out, clamp(min(h * 5, (1 - h) * 4))), sk: lerp(A.sk ?? 0, B.sk ?? 0, h) + 0.2 * b, seed: A.seed,")
r("p.s.forEach((s, i) => { s.seed ??= i; });","p.s.forEach((s, i) => { s.seed ??= i; s.r = upright(s.r); });")
open('app/engine.js','w').write(s)
