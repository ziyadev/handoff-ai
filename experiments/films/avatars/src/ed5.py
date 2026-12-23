s=open('app/engine.js').read()
def r(a,b):
    global s
    assert s.count(a)==1,(s.count(a),a[:70]); s=s.replace(a,b)
r("return d * 0.7 + 26 * (2 -","return d * 0.6 + (17 + 1100 / (d + 14)) * (2 -")
r("(1 - 0.3 * sin(PI * t)))","(1 - 0.52 * sin(PI * t)))")
r("cs > 0.86 ?","cs > 0.56 ?")
r("const outline = (s, ph, small) => {\n  const L0 = lens(s.r); const L = L0.at(-1); if (L < 0.5) { return ''; }","""/** ribs where the brush doubles back on itself */
const folds = (r) => { const o = []; for (let i = 1; i < r.length; i++) { const a = r[i - 1]; const b = r[i]; const m = mid(a); const q = mid(b); const d = [q[0] - m[0], q[1] - m[1]]; if ((b[0] - a[0]) * d[0] + (b[1] - a[1]) * d[1] < -1e-3 || (b[2] - a[2]) * d[0] + (b[3] - a[3]) * d[1] < -1e-3) { o.push(i); } } return o; };
const patch = (s) => { const on = new Set(folds(s.r).flatMap((i) => [i - 1, i, i + 1])); let d = ''; for (const i of on) { if (i > 0 && i < s.r.length) { const a = s.r[i - 1]; const b = s.r[i]; for (const t of [[a[0], a[1], a[2], a[3], b[0], b[1]], [a[2], a[3], b[2], b[3], b[0], b[1]]]) { const c = (t[2] - t[0]) * (t[5] - t[1]) - (t[3] - t[1]) * (t[4] - t[0]); const v = c > 0 ? t : [t[0], t[1], t[4], t[5], t[2], t[3]]; if (abs(c) > 0.02) { d += `M${v.slice(0, 2).map(f1)}L${v.slice(2, 4).map(f1)}L${v.slice(4).map(f1)}Z`; } } } } return d; };
const outline = (s, ph, small) => {
  const L0 = lens(s.r); const L = L0.at(-1); if (L < 0.5) { return ''; }
  const F = s.dry || s.tail ? folds(s.r) : []; const wetIf = (v, near) => (v && F.some(near) ? 0 : v); const dry = wetIf(s.dry ?? 0, (i) => L - L0[i] < 26); const tail = wetIf(s.tail ?? 0, (i) => L0[i] < 26);""")
r("const e = cap(at, L, s.dry ?? 0, 1,","const e = cap(at, L, dry, 1,")
r("const b = cap(at, L, s.tail ?? 0, -1,","const b = cap(at, L, tail, -1,")
r("const o = pose.top === 's'","const pat = pose.s.map(patch).join(''); const o = pose.top === 's'")
r("  if (pose.cut?.length)","  if (pat && pose.top === 's') { o.push({ k: 'ink', d: pat }); } else if (pat) { o.splice(1, 0, { k: 'ink', d: pat }); }\n  if (pose.cut?.length)")
open('app/engine.js','w').write(s)
