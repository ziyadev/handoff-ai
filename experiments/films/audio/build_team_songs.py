"""Makes the three team songs (content, shop, party) from music_film2x.py: same grid and hits, new key, chords, tune, rhythm and band."""
import re
src = open("music_film2x.py").read()
HEAD = '''
class Lead:
    """an instrument set to the same loudness as the piano"""
    def __init__(self, ins, up=0.0, shift=0):
        r = lambda i, m: float(np.sqrt(np.mean(np.square(i.note(m, 0.8, dur=0.4, rng=np.random.default_rng(1))[: int(0.3 * S.SR)]))) + 1e-9)
        self.i, self.shift = ins, shift; self.g = np.mean([r(piano, m) / r(ins, m + shift) for m in (76, 80, 83, 86)]) * db(up)
    def note(self, m, v=0.8, **k):
        return self.i.note(m + self.shift, v, **k) * self.g
'''
V = {
 "content": dict(key=3, swing=0.3, K_A="X..x..o.X..x....", K_B="X..x..o.X.x..x..", KD="X..x..x.X.x..xo.", H8="x.oxx.oxx.oxx.ox",
   barch=["E","E","E","C#m","A","B","E","C#m","F#m","B","E","C#m","A","B","B","E","C#m","A","E","E","A","E"], steps=(0,2,5,8,10,13),
   hook={"E":"B5 G#5 E5 C#6 B5 G#5","A":"C#6 A5 E5 C#6 E6 C#6","B":"B5 F#5 D#5 B5 C#6 D#6","C#m":"G#5 E5 C#5 E5 G#5 B5","F#m":"A5 F#5 C#5 A5 C#6 E6"},
   lead='Lead(S.inst("clar_stac"), -1)', bell='S.inst("xylo")', bass="ubass", gpat="..du..du..du..du", gd="D.du..dud.du..du", drive=None),
 "shop": dict(key=-4, swing=0.0, K_A="X...X...X...X...", K_B="X...X...X...X.x.", KD="X...X...X...X.xx", H8="x.X.x.X.x.X.x.X.",
   barch=["E","E","C#m","A","C#m","A","E","B","C#m","A","E","C#m","A","B","B","C#m","A","A","E","E","A","E"], steps=(0,2,4,7,10,12),
   hook={"E":"E5 E5 G#5 B5 G#5 F#5","A":"E5 E5 A5 C#6 B5 A5","B":"D#5 F#5 B5 D#6 C#6 B5","C#m":"E5 E5 G#5 C#6 B5 G#5","F#m":"F#5 F#5 A5 C#6 B5 A5"},
   lead="piano", bell='S.inst("glock")', bass="ebass", gpat="uuduuuduuuduuudu", gd="uuDuuuDuuuDuuuDu", drive="[(i, 12 if i % 4 == 2 else (0 if i % 4 == 0 else (12 if i % 8 == 3 else 0)), 0.95 if i % 4 == 0 else 0.72, 1.3) for i in (0, 2, 3, 4, 6, 8, 10, 11, 12, 14)]"),
 "party": dict(key=5, swing=0.0, K_A="X.......X.x.....", K_B="X.......X.x...x.", KD="X.....x.X.x...x.", H8="x.o.x.o.x.o.x.o.",
   barch=["E","E","E","B","E","A","E","B","A","E","B","C#m","A","B","B","E","A","A","E","E","A","E"], steps=(0,2,3,6,8,12),
   hook={"E":"B5 C#6 B5 A5 G#5 E5","A":"C#6 D6 C#6 B5 A5 E5","B":"B5 C#6 B5 A5 F#5 D#5","C#m":"C#6 D#6 C#6 B5 G#5 E5","F#m":"A5 B5 A5 G#5 F#5 C#5"},
   lead='Lead(S.inst("violin_pizz"), 2)', bell='S.inst("marimba")', bass="ebass", gpat="D.dud.duD.dud.du", gd="D.dudud.D.dudud.", drive=None),
}


def rep(s, a, b, n=None):
    assert a in s, a[:80]
    return s.replace(a, b) if n is None else s.replace(a, b, n)


for name, v in V.items():
    s = src; k = v["key"]
    s = rep(s, "KEY = [0]", f"KEY = [{k}]"); s = rep(s, "\nKEY[0] = 2\n", f"\nKEY[0] = {k + 2}\n"); s = rep(s, "\nKEY[0] = 0\n", f"\nKEY[0] = {k}\n")
    s = rep(s, "rng = np.random.default_rng(202)", f"rng = np.random.default_rng({202 + k})\nSW = {v['swing']}\nsw = lambda x: x + SW * (x % 2)")
    s = re.sub(r"t0 \+ (st|i) \* S16", r"t0 + sw(\1) * S16", s)
    s = rep(s, "\nBPM = 100", f"\nG.steps.__defaults__ = tuple({v['swing']} if n == 'swing' else d for n, d in zip(G.steps.__code__.co_varnames[G.steps.__code__.co_argcount - len(G.steps.__defaults__):], G.steps.__defaults__))\nBPM = 100", 1)
    s = rep(s, 'K.inst("ebass"), K.inst("agtr")', f'K.inst("{v["bass"]}"), K.inst("{"rhodes" if name == "shop" else "agtr"}")')
    s = rep(s, "# ---------- harmony ----------", HEAD + f"\nLEAD = {v['lead']}\nBELL = {'Lead(' + v['bell'] + ', -4)' if name != 'shop' else 'glock'}\n# ---------- harmony ----------")
    if name == "shop":
        s = rep(s, '"E":   dict(root="E1"', '"E":   dict(root="E2"')
    s = re.sub(r"BARCH = \[.*\]", "BARCH = " + repr(v["barch"]), s)
    s = re.sub(r"HOOK = \{.*?\n\}", "HOOK = " + repr({a: b.split() for a, b in v["hook"].items()}), s, flags=re.S)
    s = rep(s, "HSTEPS = (0, 3, 6, 8, 11, 14)", f"HSTEPS = {v['steps']}")
    s = rep(s, "acc = 1.0 if st in (0, 8)", "acc = 1.0 if st in (HSTEPS[0], HSTEPS[3])"); s = rep(s, "if st in (0, 6, 8, 14):", "if HSTEPS.index(st) in (0, 2, 3, 5):")
    a = s.index("def hook("); b = s.index("def stab("); h = s[a:b]
    h = rep(h, "piano.note(m,", "LEAD.note(m,"); h = rep(h, "glock.note(m + 12, 0.55 * vs * acc, rng=rng), t, p=-0.2", "BELL.note(m" + (" + 12" if name != "party" else " - 12") + ", 0.55 * vs * acc, rng=rng), t, p=-0.2")
    s = s[:a] + h + s[b:]
    s = rep(s, '    for nn, ins, p in zip(notes, (violin, viola, cello), (-0.3, 0.1, 0.35)):', '    c = CH[BARCH[int(bar0) - 1]]; notes = (c["pad"][2], c["pad"][0], c["gtr"][1]) if bar0 not in (19, 22) else notes\n    for nn, ins, p in zip(notes, (violin, viola, cello), (-0.3, 0.1, 0.35)):')
    s = re.sub(r'K_A = "[^"]*"', f'K_A = "{v["K_A"]}"', s); s = re.sub(r'K_B = "[^"]*"', f'K_B = "{v["K_B"]}"', s); s = re.sub(r'H_8 = "[^"]*"', f'H_8 = "{v["H8"]}"', s); s = rep(s, 'k="X.....x.X.x...o."', f'k="{v["KD"]}"')
    s = re.sub(r'G_PAT = "[^"]*"', f'G_PAT = "{v["gpat"]}"', s); s = rep(s, 'pat="D.duD.duD.duD.du"', f'pat="{v["gd"]}"')
    if v["drive"]:
        s = re.sub(r'(if pat == "drive":[^\n]*\n\s+seq = )[^\n]*', lambda m: m.group(1) + v["drive"], s)
    if name == "party":   # maqsoum: dum tek . tek dum . tek .
        s = rep(s, "    if tamb16:\n", '    for st, d, vv, p in ((0, tomlo, .85, .1), (2, tom, .6, -.2), (6, tom, .72, -.2), (8, tomlo, .8, .1), (12, tom, .72, -.2), (15, tom, .4, -.2)):\n        tr["tom"].add(d.hit(hs.v(vv * vs), rng), hs.t(t0 + st * S16), 0.75, p=p)\n    for st, vv in ((2, .6), (6, .8), (12, .8)):\n        tr["clap"].add(K.clap(rng, hs.v(vv * vs)), hs.t(t0 + st * S16) - 0.006, 0.8)\n    if tamb16:\n', 1)
        s = rep(s, "for st in (4, 12):\n        if clap:", "for st in (4, 12):\n        if clap and sn:")
    if name == "content":  # finger snaps, not claps
        s = s.replace("K.clap(rng, hs.v(0.85 * vs))", "K.snap(rng, hs.v(0.95 * vs)) * 1.5")
    s = rep(s, 'S.save_stems(stems, "film2x"', f'S.save_stems(stems, "team_{name}"')
    open(f"music_team_{name}.py", "w").write(s)
