s=open('lib.js').read()
def rep(a,b):
    global s
    assert a in s, a[:80]; s=s.replace(a,b)
rep("export const type = (str, { size = 120, color = K, weight = 650, mono = false, ls = null, lh = 1.0, html = false } = {}) => { const el = h('div', { style: { fontSize: `${size}px`, color, fontWeight: weight, letterSpacing: ls ?? (mono ? '-0.03em' : '-0.045em'), lineHeight: lh, whiteSpace: 'nowrap', fontFamily: mono ? \"'Geist Mono',monospace\" : 'Geist' } });",
"export const AR = /[\\u0600-\\u06FF]/; export const type = (str, { size = 120, color = K, weight = 650, mono = false, ls = null, lh = 1.0, html = false } = {}) => { const ar = AR.test(str); const el = h('div', { style: ar ? { fontSize: `${size}px`, color, fontWeight: Math.min(700, weight), letterSpacing: '0', lineHeight: 1.5, whiteSpace: 'nowrap', fontFamily: 'HAr,Geist,sans-serif', direction: 'rtl' } : { fontSize: `${size}px`, color, fontWeight: weight, letterSpacing: ls ?? (mono ? '-0.03em' : '-0.045em'), lineHeight: lh, whiteSpace: 'nowrap', fontFamily: mono ? \"'Geist Mono',monospace\" : 'Geist' } });")
rep("order = 0, space = 'screen', z = 0, parent = null } = {}) => {\n  const parts = str.split(' '); const sp = size * 0.235;","order = 0, space = 'screen', z = 0, parent = null, rtl = false } = {}) => {\n  const parts = str.split(' '); const sp = size * (AR.test(str) ? 0.3 : 0.235);")
rep("  return { ws, w: total, h: ms[0].h, x0 };","  if (rtl) { for (const w of ws) { w.x = 2 * x0 + total - w.x; w.s.set({ pos: [w.x, w.y, w.z] }); } }\n  return { ws, w: total, h: ms[0].h, x0 };")
rep("const scene = (wins, build, base = 0) => { const mine = []; const orig = stage.sheet; stage.sheet = (c, o = {}) => { const s = orig(c, { ...o, order: (o.order ?? 0) + base }); mine.push(s); return s; };",
"const mirrorSheet = (s) => { let p = s.pos; let r = s.rot; Object.defineProperty(s, 'pos', { get: () => p, set: (v) => { p = [1920 - v[0], v[1], v[2] ?? 0]; }, configurable: true }); Object.defineProperty(s, 'rot', { get: () => r, set: (v) => { r = Array.isArray(v) ? [v[0], v[1], -v[2]] : v; }, configurable: true }); s.pos = p; s.rot = r; };\n  const scene = (wins, build, base = 0, mirror = false) => { const mine = []; const orig = stage.sheet; stage.sheet = (c, o = {}) => { const s = orig(c, { ...o, order: (o.order ?? 0) + base }); if (mirror && o.space === 'screen' && !o.parent) { mirrorSheet(s); } mine.push(s); return s; };")
open('lib.js','w').write(s)
s=open('film.js').read()
a="const sc = scenes(stage);"; assert a in s
s=s.replace(a,"const ff = new FontFace('HAr', `url(${new URL('../arfonts/files/readex-pro-arabic-wght-normal.woff2', import.meta.url)}) format('woff2')`, { weight: '160 700', unicodeRange: 'U+0600-06FF,U+0750-077F,U+FB50-FDFF,U+FE70-FEFF' }); document.fonts.add(await ff.load()); await document.fonts.load('650 100px HAr', 'جملة'); await document.fonts.load('700 100px HAr', 'جملة'); await document.fonts.load('500 100px HAr', 'جملة');\n    "+a)
open('film.js','w').write(s)
