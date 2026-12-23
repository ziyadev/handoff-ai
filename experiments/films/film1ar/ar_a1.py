import re
def load(f): return open(f).read()
def mk(s):
    def rep(a,b,cnt=None):
        nonlocal s
        n=s.count(a); assert n>=1 and (cnt is None or n==cnt), (n, a[:80]); s=s.replace(a,b)
    return rep, lambda: s
# ---- chars.js
s=load('chars.js'); rep,get=mk(s)
rep("return { id, col, body: cut(jawLoD, ink2(col), 620, 360), up: cut(jawUpD, col, 620, 360), hinge: [250, 30], feat: eye(90, 90, `<circle r=\"34\" fill=\"${ink}\"/>`), featAt: [250, 30], featRot: 0 };",
    "const fl = (d, fill) => piece(620, 360, `<path d=\"${d}\" fill=\"${fill}\" transform=\"scale(-1 1)\"/>`, `<path d=\"${d}\" transform=\"scale(-1 1)\"/>`); return { id, col, body: fl(jawLoD, ink2(col)), up: fl(jawUpD, col), hinge: [-250, 30], feat: eye(90, 90, `<circle r=\"34\" fill=\"${ink}\"/>`), featAt: [-250, 30], featRot: 0 };")
rep("export const ASK = ['The bug?', 'Which file?', 'Any logs?', 'Repro?', 'Context?'];","export const ASK = ['ما الخلل؟', 'أي ملف؟', 'أي سجلّات؟', 'كيف يتكرر؟', 'ما السياق؟'];")
open('chars.js','w').write(get())
# ---- partA1.js
s=load('partA1.js'); rep,get=mk(s)
rep("export const P = [{ x: -580, y: 255, r: -6, s: 1.2 }, { x: -570, y: -285, r: -9, s: 1.08 }, { x: 115, y: -350, r: 8, s: 1.04 }, { x: 670, y: -85, r: 8, s: 1.2 }, { x: 400, y: 380, r: 14, s: 1.15 }];",
    "export const P = [{ x: 580, y: 255, r: 6, s: 1.2 }, { x: 570, y: -285, r: 9, s: 1.08 }, { x: -115, y: -350, r: -8, s: 1.04 }, { x: -670, y: -85, r: -8, s: 1.2 }, { x: -400, y: 380, r: -14, s: 1.15 }];")
rep("{ n: [-250, 52], nr: -4, st: [40, -24], sr: 2, cu: [-90, -20] }];","{ n: [250, 52], nr: 4, st: [-40, -24], sr: -2, cu: [90, -20] }];")
rep("const BP = [[-480, 96, 'bl', -4], [-380, -290, 'tl', 3], [360, -110, 'tl', -3], [540, 140, 'tr', 4], [0, 392, 'br', -3]];","const BP = [[480, 96, 'br', 4], [380, -290, 'tr', -3], [-360, -110, 'tr', 3], [-540, 140, 'tl', -4], [0, 392, 'bl', 3]];")
rep("const hh = size * 1.22; m.el.style.lineHeight = `${hh * 0.96}px`;","const hh = size * 1.42; m.el.style.lineHeight = `${hh * 0.94}px`;")
for a,b in [("word: 'COPY.'","word: 'انسخ.'"),("word: 'PASTE.'","word: 'الصق.'"),("word: 'EXPLAIN.'","word: 'اشرح.'"),("word: 'SAME BUG.'","word: 'نفس الخلل.'"),("word: 'AGAIN.'","word: 'مرة ثانية.'")]: rep(a,b)
rep("pos: [-40, -20, 0], order: 3000 });","pos: [40, -20, 0], order: 3000 });")
rep("type('NEW JOB', { size: 290, weight: 750, color: WH, ls: '0.01em' })","type('وظيفة جديدة', { size: 250, weight: 700, color: WH })")
rep("const HOME = [-20, 10, 0];","const HOME = [20, 10, 0];")
rep("hd.to(8.3, [60, 620, 0], 0.36);","hd.to(8.3, [-60, 620, 0], 0.36);")
rep("C.up.set({ rot: [0, 0, a], visible: C.up.visible && born });","C.up.set({ rot: [0, 0, -a], visible: C.up.visible && born });")
rep("lines: ['Which', 'button?']","lines: ['أي زر', 'بالضبط؟']"); rep("lines: ['Error', 'log?']","lines: ['سجلّ', 'الأخطاء؟']"); rep("lines: ['What did', 'Agent 2 say?']","lines: ['ماذا قال', 'الآخرون؟']")
rep("const bh = size * 2.06 + 130; const bb = bubble(bw, bh, q.fg, q.at[0] < 960 ? 'bl' : 'br', 110);","const bh = size * 2.5 + 130; const bb = bubble(bw, bh, q.fg, q.at[0] < 960 ? 'br' : 'bl', 110);")
rep("pos: [-bw / 2 + 100 + m.w / 2, (j - 0.5) * size * 1.02 - 6, 0], order: 1 })","pos: [bw / 2 - 100 - m.w / 2, (j - 0.5) * size * 1.22 - 6, 0], order: 1 })")
rep("c.up.set({ rot: [0, 0, 8 + 20 * tk + 3 * sin(a * 9)] });","c.up.set({ rot: [0, 0, -(8 + 20 * tk + 3 * sin(a * 9))] });")
rep("    return (t) => { for (const c of cards) {","    return (t) => { for (const c of cards) {")
# mirror flag on the card scene: its closing
i=s.index("scene([9.05, 10.5]"); 
s=get(); j=s.index("\n  });", s.index("scene([9.05, 10.5]")); s=s[:j]+"\n  }, 0, true);"+s[j+len("\n  });"):]
open('partA1.js','w').write(s)
# ---- partA.js
s=load('partA.js'); rep,get=mk(s)
AF="font-family:HAr,Geist,sans-serif;direction:rtl;letter-spacing:0;line-height:1.5"
rep("const PX = (i) => (i - 2) * 1200;","const PX = (i) => (i - 2) * 1200; const AF = 'font-family:HAr,Geist,sans-serif;direction:rtl;letter-spacing:0;line-height:1.5';")
rep("""<div style="position:absolute;left:${w * 0.056}px;top:${w * 0.046}px;${mono};font-size:${w * 0.04}px;font-weight:600;opacity:.8;letter-spacing:.06em">BUG REPORT</div><div style="position:absolute;left:${w * 0.056}px;top:${w * 0.128}px;font-size:${w * 0.087}px;font-weight:650;line-height:1.1;letter-spacing:-.035em;white-space:nowrap">Checkout button does<br>nothing on my phone.</div>""","""<div style="position:absolute;right:${w * 0.056}px;top:${w * 0.026}px;font-size:${w * 0.044}px;font-weight:600;opacity:.8;${AF}">بلاغ خلل</div><div style="position:absolute;right:${w * 0.056}px;top:${w * 0.1}px;font-size:${w * 0.084}px;font-weight:650;white-space:nowrap;${AF};line-height:1.42">زر الدفع لا يعمل<br>على هاتفي.</div>""")
rep("const PAPERS = ['note', 'SAME BUG.', 'note', 'PASTE.', 'ask:Which button?', 'note', 'COPY.', 'log', 'AGAIN.', 'note', 'ask:Error log?', 'SAME BUG.', 'note', 'PASTE.', 'ask:What did Agent 2 say?'];","const PAPERS = ['note', 'نفس الخلل.', 'note', 'الصق.', 'ask:أي زر بالضبط؟', 'note', 'انسخ.', 'log', 'مرة ثانية.', 'note', 'ask:سجلّ الأخطاء؟', 'نفس الخلل.', 'note', 'الصق.', 'ask:ماذا قال الآخرون؟'];")
rep("""<span style="opacity:.5">(pasted 5 times)</span></div>""","""<span style="opacity:.5;${AF};font-size:54px">(أُلصق 5 مرات)</span></div>""")
rep("borderRadius: '150px 150px 150px 24px', display: 'grid'","borderRadius: '150px 150px 24px 150px', display: 'grid'")
rep("words(stage, 'You were supposed to be the', { size: 122, color: W, weight: 650, x: X(960), y: Y(280), times: [10.5, 10.72, 10.96, 11.28, 11.52, 11.64], space: 'world' });","words(stage, 'المفروض أنك أنت', { size: 150, color: W, weight: 650, x: X(960), y: Y(250), times: TE, space: 'world', rtl: true });")
rep("type('engineer.', { size: 400, weight: 750, color: W }); const sz = Math.min(400, (400 * 1700) / m.w); m = type('engineer.',","type('المهندس.', { size: 400, weight: 700, color: W }); const sz = Math.min(400, (400 * 1700) / m.w); m = type('المهندس.',")
rep("type('YOU', { size: 560, weight: 750, color: K })","type('أنت', { size: 560, weight: 700, color: K })")
rep("type('So.', { size: 360, weight: 700, color: K })","type('إذن.', { size: 330, weight: 700, color: K })")
rep("export const partA = (stage, { scene }) => {","export const partA = (stage, { scene }) => { const TE = [10.5, 10.96, 11.52];")
open('partA.js','w').write(get())
