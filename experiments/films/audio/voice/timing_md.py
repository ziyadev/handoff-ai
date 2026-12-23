"""write the final voice times of a film into AUDIO.md (between markers) : timing_md.py <film>"""
import sys, os, json, re
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
film = int(sys.argv[1])
w = json.load(open(os.path.join(ROOT, f"film{film}", "words.json")))
L = [f"<!-- voice{film} -->", f"### Film {film} voice: FINAL times (from `audio/film{film}/words.json`; these replace the targets in the table above)",
     "", "| start s | frame | end s | line (as scripted; a split line shows its whole sentence) | each word as recognised, with its start (s) |", "|---|---|---|---|---|"]
for ph in w["phrases"]:
    ws = [x for x in w["words"] if x["phrase"] == ph["id"]]
    L.append(f"| {ph['t0']:.2f} | {round(ph['t0']*60)} | {ph['t1']:.2f} | {ph.get('line', ph['text'])} | {' '.join(x['w'].strip('.,!?') + ' %.2f' % x['t0'] for x in ws)} |")
L += ["", f"<!-- /voice{film} -->"]
p = os.path.join(ROOT, "AUDIO.md"); s = open(p).read()
blk = "\n".join(L)
pat = re.compile(rf"<!-- voice{film} -->.*?<!-- /voice{film} -->", re.S)
if pat.search(s):
    s = pat.sub(lambda m: blk, s)
else:
    nxt = re.search(rf"\n## Film {film}[^\n]*\n", s)
    m2 = re.search(r"\n## ", s[nxt.end():]) if nxt else None
    pos = nxt.end() + m2.start() if m2 else len(s)
    s = s[:pos].rstrip("\n") + "\n\n" + blk + "\n" + s[pos:]
open(p, "w").write(s); print(blk)
