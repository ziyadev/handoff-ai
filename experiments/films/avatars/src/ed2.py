s=open('app/engine.js').read()
a=s.index("const HAIR"); b=s.index("const f1 =")
s=s[:a]+'''const HAIR = [[0.2, 0.62, 0.42], [0.31, 1, 0.62], [0.74, 0.8, 0.5]]; // where across the brush, how deep, how wide (half)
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
'''+s[b:]
open('app/engine.js','w').write(s)
s=open('src/look.py').read()
s+='''
if w=='big': # a:s:t ...
    Q=[]
    for q in sys.argv[2:]:
        p=q.split(':'); Q.append(dict(a=p[0],s=p[1],t=float(p[2])) if len(p)==3 else dict(a=p[0],**{'from':p[1]},to=p[2],h=float(p[3])))
    grid(Q,3,680,'work/big.png')
'''
open('src/look.py','w').write(s)
