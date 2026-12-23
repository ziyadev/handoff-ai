s=open('app/engine.js').read()
i=s.index("const trace = ("); j=s.index("\n};\n",i)+4
s=s[:i]+'''const trace = (raw, ph, amp = 0.32) => { // hand: a slow, tiny drift of the whole edge; true corners stay, everything between them is one even curve
  const g = raw.filter((p, i) => { const b = raw[(i + 1) % raw.length]; return hypot(b[0] - p[0], b[1] - p[1]) > 0.04; }); const n = g.length; if (n < 3) { return ''; }
  const corner = g.map((c, i) => { const p = g[(i + n - 1) % n]; const e = g[(i + 1) % n]; const a = [c[0] - p[0], c[1] - p[1]]; const b = [e[0] - c[0], e[1] - c[1]]; return (a[0] * b[0] + a[1] * b[1]) / (hypot(...a) * hypot(...b)) < 0.6; });
  const at = corner.flatMap((c, i) => (c ? [i] : [])); const drift = ([x, y]) => [x + amp * sin(y * 0.085 + x * 0.03 + ph * 2.1), y + amp * sin(x * 0.075 - y * 0.02 + ph * 1.7 + 1)];
  const even = (run, closed) => { const q = closed ? [...run, run[0]] : run; const s = [0]; for (let i = 1; i < q.length; i++) { s.push(s[i - 1] + hypot(q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1])); } const T = s.at(-1); const m = max(1, Math.round(T / 6.5)); const o = []; let k = 1; for (let i = 0; i <= m; i++) { const d = (T * i) / m; while (k < q.length - 1 && s[k] < d) { k++; } const t = clamp((d - s[k - 1]) / (s[k] - s[k - 1] || 1)); o.push(drift([lerp(q[k - 1][0], q[k][0], t), lerp(q[k - 1][1], q[k][1], t)])); } return o; };
  const M = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2].map(f1);
  if (!at.length) { const z = even(g, true).slice(0, -1); const k = z.length; if (k < 3) { return ''; } return `M${M(z[k - 1], z[0])}${z.map((c, i) => `Q${c.map(f1)} ${M(c, z[(i + 1) % k])}`).join('')}Z`; }
  let d = '';
  at.forEach((a, i) => { const b = at[(i + 1) % at.length]; const run = [g[a]]; for (let k = (a + 1) % n; k !== b; k = (k + 1) % n) { run.push(g[k]); } run.push(g[b]); const z = even(run, false); d += i ? '' : `M${z[0].map(f1)}`; for (let k = 1; k < z.length - 1; k++) { d += `Q${z[k].map(f1)} ${k === z.length - 2 ? z[k + 1].map(f1) : M(z[k], z[k + 1])}`; } if (z.length === 2) { d += `L${z[1].map(f1)}`; } });
  return `${d}Z`;
};
'''+s[j:]
open('app/engine.js','w').write(s)
s=open('app/agents.js').read()
i=s.index("const wrench"); j=s.index("\n",i)
s=s[:i]+"const wrench = (deg) => { const f = turn(38, 36, deg); return [warp(arc(38, 36, 22.5, 22.5, -78, 168, [7, 11, 13, 14, 13, 11, 7], { dry: 0, sk: 0 }), f), warp(bar(52, 50, 83, 81, 16, 20, { dry: 0.3 }), f)]; };"+s[j:]
assert "d: [D(41, 41, 14," in s
s=s.replace("d: [D(41, 41, 14,","d: [D(38, 36, 12.5,")
open('app/agents.js','w').write(s)
