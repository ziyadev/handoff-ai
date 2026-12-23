s=open('partB.js').read()
def rep(a,b):
    global s
    assert s.count(a)>=1, a[:90]; s=s.replace(a,b)
def cut(a,b):
    i0=s.index(a); i1=s.index(b,i0); return s[i0:i1]
AF="font-family:HAr,Geist,sans-serif;direction:rtl;letter-spacing:0;line-height:1.5"
# mirror every scene
import re
n0=len(re.findall(r"\n  \}, (\d+)\);", s)); s=re.sub(r"\n  \}, (\d+)\);", r"\n  }, \1, true);", s); print('scenes', n0)
rep("const SENT = 'Checkout button does nothing on my phone.';","const SENT = 'زر الدفع لا يعمل على هاتفي.'; const AF = 'font-family:HAr,Geist,sans-serif;direction:rtl;letter-spacing:0;line-height:1.5'; const seg = (str) => [...new Intl.Segmenter('ar', { granularity: 'grapheme' }).segment(str)].map((x) => x.segment);")
rep("const F = flat(stage); const cue = stage.cue;","const F = flat(stage); const av0 = F.av; F.av = (...a) => { const v = av0(...a); const pt0 = v.pt; v.pt = (x, y) => { const p = pt0(x, y); return [1920 - p[0], p[1]]; }; return v; }; const cue = stage.cue;")
# 10
a=cut("const l1 = words(stage, 'Hand it'","const av = F.av('handoff', { size: 600")
s=s.replace(a,"const l1 = words(stage, 'سلّمها.', { size: 400, color: WH, weight: 700, x: 760, y: 540, align: 'left', times: [T.hand], order: 10 }); ")
rep("CARET.x = l2.x0 + l2.w + 34; CARET.y = 690; CARET.h = 290;","CARET.x = l1.x0 + l1.w + 40; CARET.y = 560; CARET.h = 380;")
rep("wordsAct(l1, t); wordsAct(l2, t); const s = pop(t, 21.34","wordsAct(l1, t); const s = pop(t, 21.34")
rep("cue(21.48, 'stamp', 0.7, 0.6);","cue(T.hand, 'stamp', 0.7, 0.6);")
# 11
rep("const FS = 118; const L1 = 'Checkout button does '; const L2 = SENT.slice(L1.length);","const FS = 132; const L1 = 'زر الدفع لا يعمل '; const L2 = SENT.slice(L1.length); const G = seg(SENT); const N1 = seg(L1).length; const LW = 1300; const typer = (str, order) => { const g = seg(str); const pre = g.map((_, i) => g.slice(0, i + 1).join('')); const ws = [0, ...pre.map((p) => type(p, { size: FS, weight: 700, color: K }).w)]; const m = type(str, { size: FS, weight: 700, color: K }); m.el.style.width = `${LW}px`; m.el.style.textAlign = 'right'; const sh = S(m.el, LW, m.h, { order }); let last = -1; sh.type = (n) => { if (n !== last) { last = n; m.el.textContent = n ? pre[n - 1] : ''; } }; sh.xAt = (n) => ws[n]; return sh; };")
rep("const t1 = F.text(L1, { size: FS, weight: 700, col: K, order: 7, anchor: [0, 0.5] }); const t2 = F.text(L2, { size: FS, weight: 700, col: K, order: 7, anchor: [0, 0.5] }); const ph = T('What should get done?',","const t1 = typer(L1, 7); const t2 = typer(L2, 7); const ph = T('ما المطلوب إنجازه؟',")
rep("const ty = typist(SENT, { t0: 23.52, t1: 24.9, seed: 5 }); ty.times.forEach((tt, i) => cue(tt, 'key', SENT[i] === ' ' ? 0.8 : 0.5, 0.3 + (0.4 * i) / SENT.length, { char: SENT[i] }));","const ty = typist(G.map((g) => (g === ' ' ? ' ' : 'a')).join(''), { t0: 23.52, t1: 24.9, seed: 5 }); ty.times.forEach((tt, i) => cue(tt, 'key', G[i] === ' ' ? 0.8 : 0.5, 0.7 - (0.4 * i) / G.length, { char: 'a' }));")
rep("T('Hi Dana, what\\u2019s next?', { size: 118, weight: 700, color: K, ls: '-0.03em' }","T('أهلاً دانة، ما التالي؟', { size: 112, weight: 700, color: K }")
rep("words(stage, 'Say it once.', { size: 240, color: K, weight: 750, x: 960, y: 220, times: [25.2, 25.44, 25.56], order: 10 });","words(stage, 'قلها مرة واحدة.', { size: 220, color: K, weight: 700, x: 960, y: 200, times: T.say, order: 10 });")
rep("n < SENT.length ? true","n < G.length ? true")
rep("const n1 = Math.min(n, L1.length); const n2 = Math.max(0, n - L1.length);","const n1 = Math.min(n, N1); const n2 = Math.max(0, n - N1);")
rep("t1.type(n1); t1.set({ pos: [tx, y1, 0], rot: [0, 0, rz], visible: t1.visible && on && n1 > 0 }); t2.type(n2); t2.set({ pos: [tx, y2, 0], rot: [0, 0, rz], visible: t2.visible && on && n2 > 0 });","t1.type(n1); t1.set({ pos: [tx + LW / 2, y1, 0], visible: t1.visible && on && n1 > 0 }); t2.type(n2); t2.set({ pos: [tx + LW / 2, y2, 0], visible: t2.visible && on && n2 > 0 });")
rep("(n2 > 0 || n1 === L1.length ? t2.xAt(n2) : t1.xAt(n1)) + 10, y: n1 === L1.length ? y2 : y1, w: 11, h: 132,","(n1 === N1 ? t2.xAt(n2) : t1.xAt(n1)) + 12, y: (n1 === N1 ? y2 : y1) + 8, w: 11, h: 140,")
rep("(n === SENT.length ? 1 + 0.1","(n === G.length ? 1 + 0.1")
rep("const y1 = cy - 96; const y2 = cy + 52;","const y1 = cy - 100; const y2 = cy + 70;")
# 12
rep("const CH = ['Checkout button', 'does nothing', 'on my phone.']; const TASK = ['Find<br>the cause.', 'Write<br>the fix.', 'Try to<br>break it.']; const NAME = ['Investigator', 'Fixer', 'QA'];","const CH = ['زر الدفع', 'لا يعمل', 'على هاتفي.']; const TASK = ['يجد<br>السبب.', 'يكتب<br>الإصلاح.', 'يحاول<br>كسره.']; const NAME = ['المحقّق', 'المُصلِح', 'الفاحص'];")
rep("type(c, { size: 172, weight: 750, color: K }); const w = m.w + 110; const el = h('div', { style: { width: `${w}px`, height: '226px',","type(c, { size: 150, weight: 700, color: K }); const w = m.w + 110; const el = h('div', { style: { width: `${w}px`, height: '226px',")
rep("{ size: 124, weight: 750, color: WH, html: true, lh: 1.0 }, { order: 10, pos: [COLX[i], 850, 0] })","{ size: 104, weight: 700, color: WH, html: true }, { order: 10, pos: [COLX[i], 870, 0] })")
rep("T(s, { size: 50, weight: 550, color: 'rgba(245,243,239,.6)', ls: '-0.02em' }, { order: 10, pos: [COLX[i], 700, 0] })","T(s, { size: 50, weight: 550, color: 'rgba(245,243,239,.6)' }, { order: 10, pos: [COLX[i], 686, 0] })")
# 13
rep(""">Your cart</div>""",""">سلّتك</div>""")
rep("""<div style="position:absolute;left:44px;top:66px;font-weight:700;font-size:56px;color:${K};letter-spacing:-0.03em">""","""<div style="position:absolute;right:44px;top:46px;font-weight:700;font-size:56px;color:${K};${AF}">""")
rep("""<div style="position:absolute;left:44px;top:${190 + i * 150}px;width:110px;height:110px;border-radius:22px;background:${i === 1 ? O : '#e9e7e2'}"></div><div style="position:absolute;left:180px;top:${206 + i * 150}px;width:${230 - i * 30}px;height:24px;border-radius:12px;background:${K}"></div><div style="position:absolute;left:180px;top:${254 + i * 150}px;""","""<div style="position:absolute;right:44px;top:${190 + i * 150}px;width:110px;height:110px;border-radius:22px;background:${i === 1 ? O : '#e9e7e2'}"></div><div style="position:absolute;right:180px;top:${206 + i * 150}px;width:${230 - i * 30}px;height:24px;border-radius:12px;background:${K}"></div><div style="position:absolute;right:180px;top:${254 + i * 150}px;""")
rep("""<div style="position:absolute;left:44px;top:676px;font-weight:600;font-size:38px;color:${K}">Total</div><div style="position:absolute;right:44px;top:676px;font-weight:700;font-size:38px;color:${K}">$84.00</div>""","""<div style="position:absolute;right:44px;top:664px;font-weight:600;font-size:38px;color:${K};${AF}">المجموع</div><div style="position:absolute;left:44px;top:676px;font-weight:700;font-size:38px;color:${K}">$84.00</div>""")
rep("font: '700 54px Geist', letterSpacing: '-0.03em', display: 'grid', placeItems: 'center' }, html: 'Checkout' });","font: '700 54px HAr', direction: 'rtl', display: 'grid', placeItems: 'center' }, html: 'ادفع الآن' });")
rep("""<div style="position:absolute;left:40px;top:34px;font-weight:650;font-size:44px;color:${W};letter-spacing:-0.02em">We use cookies</div>""","""<div style="position:absolute;right:40px;top:20px;font-weight:650;font-size:44px;color:${W};${AF}">نستخدم الكوكيز</div>""")
rep("const l1 = words(stage, 'Finds', { size: 200, color: K, weight: 750, x: 110, y: 250, align: 'left', times: [30.46], order: 10 }); const l2 = words(stage, 'the cause.', { size: 200, color: K, weight: 750, x: 110, y: 470, align: 'left', times: [30.78, 30.96], order: 10 });","const l1 = words(stage, 'يجد', { size: 210, color: K, weight: 700, x: 110, y: 230, align: 'left', times: [T.find[0]], order: 10 }); const l2 = words(stage, 'السبب.', { size: 210, color: K, weight: 700, x: 110, y: 480, align: 'left', times: [T.find[1]], order: 10 });")
rep("const off = [(d.x - 50) * (640 / 116), (d.y - 50) * (640 / 116)];","const off = [-(d.x - 50) * (640 / 116), (d.y - 50) * (640 / 116)];")
rep("at ${(L[0] - sx + 262).toFixed(1)}px","at ${(262 - (L[0] - sx)).toFixed(1)}px")
# 14
rep("e.style.left = `${-262 * i}px`;","e.style.left = `${-262 * (1 - i)}px`;")
rep("words(stage, 'Writes the fix.', { size: 200, color: WH, weight: 750, x: 110, y: 925, align: 'left', times: [32.04, 32.32, 32.48], order: 30 });","words(stage, 'يكتب الإصلاح.', { size: 190, color: WH, weight: 700, x: 110, y: 915, align: 'left', times: T.fix, order: 30 });")
# 15
rep("words(stage, 'Tries to', { size: 170, color: W, weight: 750, x: 80, y: 720, align: 'left', times: [33.58, 33.82], order: 30 }); const l2 = words(stage, 'break it.', { size: 170, color: W, weight: 750, x: 80, y: 900, align: 'left', times: [34.02, 34.2], order: 30 });","words(stage, 'يحاول', { size: 180, color: W, weight: 700, x: 80, y: 700, align: 'left', times: [T.brk[0]], order: 30 }); const l2 = words(stage, 'كسره.', { size: 180, color: W, weight: 700, x: 80, y: 900, align: 'left', times: [T.brk[1]], order: 30 });")
rep("T('Can\\u2019t.', { size: 330, weight: 750, color: O }","T('مستحيل.', { size: 290, weight: 700, color: O }")
# 16
rep("const NM = ['Investigator', 'Fixer', 'QA', 'Release'];","const NM = ['المحقّق', 'المُصلِح', 'الفاحص', 'الإطلاق'];")
rep("T(s, { size: 54, weight: 600, color: K, ls: '-0.025em' }","T(s, { size: 54, weight: 600, color: K }")
rep("words(stage, 'They pass the work.', { size: 150, color: K, weight: 750, x: 960, y: 135, times: [35.16, 35.32, 35.54, 35.74], order: 10 });","words(stage, 'يمرّرون العمل بينهم.', { size: 140, color: K, weight: 700, x: 960, y: 135, times: T.pass, order: 10 });")
rep("words(stage, 'Not through you.', { size: 170, color: K, weight: 750, x: 960, y: 135, times: [37.02, 37.22, 37.44], order: 10 });","words(stage, 'ليس عن طريقك.', { size: 160, color: K, weight: 700, x: 960, y: 135, times: T.notyou, order: 10 });")
rep("words(stage, 'A real', { size: 210, color: K, weight: 750, x: 900, y: 430, align: 'left', times: [38.59, 38.73], order: 10 }); const d2 = words(stage, 'decision?', { size: 210, color: K, weight: 750, x: 900, y: 660, align: 'left', times: [38.95], order: 10 });","words(stage, 'قرار', { size: 230, color: K, weight: 700, x: 900, y: 400, align: 'left', times: [T.dec[0]], order: 10 }); const d2 = words(stage, 'مهم؟', { size: 230, color: K, weight: 700, x: 900, y: 680, align: 'left', times: [T.dec[1]], order: 10 });")
rep("return [X[i] + (d.x - 50) * (SZ / 116), AY + (d.y - 50) * (SZ / 116)]; };","return [X[i] - (d.x - 50) * (SZ / 116), AY + (d.y - 50) * (SZ / 116)]; };")
rep("const k = i === 3 ? lerp(1, RELS / SZ, big) : 1 - leave; v.s.set({ pos: [pos[0], pos[1], 0], scale: Math.max(0.001, s * k),","const k = i === 3 ? lerp(1, RELS / SZ, big) : 1 - leave; const kf = Math.max(0.001, s * k); v.s.set({ pos: [pos[0], pos[1], 0], scale: i === 3 && t >= 38.28 ? [-kf, kf] : kf,")
# 17
rep("""<div style="position:absolute;left:80px;top:64px;font:600 34px 'Geist Mono';letter-spacing:0.08em;color:rgba(28,27,25,.5)">RELEASE ASKS YOU</div><div style="position:absolute;left:76px;top:120px;font-weight:750;font-size:150px;letter-spacing:-0.04em;line-height:1">Ship the fix?</div><div style="position:absolute;left:80px;top:292px;font-weight:550;font-size:44px;letter-spacing:-0.02em;color:rgba(28,27,25,.62)">Reviewed. QA could not break it.</div><div style="position:absolute;left:${BTN.x - BX + BW / 2 + BTN.w / 2 + 40}px;""","""<div style="position:absolute;right:80px;top:40px;font-weight:600;font-size:40px;color:rgba(28,27,25,.5);${AF}">الإطلاق يسألك</div><div style="position:absolute;right:76px;top:84px;font-weight:700;font-size:140px;white-space:nowrap;${AF};line-height:1.4">نُطلق الإصلاح؟</div><div style="position:absolute;right:80px;top:282px;font-weight:550;font-size:44px;color:rgba(28,27,25,.62);white-space:nowrap;${AF}">تمت المراجعة. الفاحص لم يستطع كسره.</div><div style="position:absolute;right:${BTN.x - BX + BW / 2 + BTN.w / 2 + 40}px;""")
rep("display:grid;place-items:center;font-weight:700;font-size:72px;letter-spacing:-0.03em\">Deny</div>","display:grid;place-items:center;font-weight:700;font-size:72px;${AF}\">رفض</div>")
rep("gap: '26px', font: '700 86px Geist', letterSpacing: '-0.03em' }, html:","gap: '26px', font: '700 86px HAr', direction: 'rtl' }, html:")
rep("stroke-linejoin=\"round\"/></svg>Approve` }), BTN.w, BTN.h","stroke-linejoin=\"round\"/></svg>موافقة` }), BTN.w, BTN.h")
rep("words(stage, 'One question.', { size: 180, color: W, weight: 750, x: TXh, y: TY, align: 'left', times: [40.13, 40.41], order: 10 }); const h2 = words(stage, 'Not forty notifications.', { size: 108, color: W, weight: 750, x: TXh, y: TY, align: 'left', times: [41.1, 41.36, 41.7], order: 200 }); const h3 = words(stage, 'Ship it?', { size: 230, color: W, weight: 750, x: TXh, y: TY, align: 'left', times: [43.03, 43.17], order: 10 });","words(stage, 'سؤال واحد.', { size: 180, color: W, weight: 700, x: TXh, y: TY, align: 'left', times: T.oneq, order: 10 }); const h2 = words(stage, 'وليس أربعين إشعاراً.', { size: 118, color: W, weight: 700, x: TXh, y: TY, align: 'left', times: T.forty, order: 200 }); const h3 = words(stage, 'نُطلقه؟', { size: 230, color: W, weight: 700, x: TXh, y: TY, align: 'left', times: [T.shipq], order: 10 });")
rep("const TX = ['Agent 3 needs input', 'Paste the context again?', 'Which file?', 'Agent 1 is waiting', 'Approve step 12?', 'Still there?', 'Agent 5 has a question', 'Retry?'];","const TX = ['الوكيل 3 يحتاج مدخلات', 'ألصق السياق مرة ثانية؟', 'أي ملف؟', 'الوكيل 1 ينتظر', 'توافق على الخطوة 12؟', 'هل أنت هنا؟', 'الوكيل 5 عنده سؤال', 'إعادة المحاولة؟'];")
rep("type(TX[i % TX.length], { size: 44, weight: 600, color: fg, ls: '-0.02em' });","type(TX[i % TX.length], { size: 44, weight: 600, color: fg });")
rep("display: 'flex', alignItems: 'center', gap: '18px', paddingLeft: '28px', boxSizing: 'border-box' }, html:","display: 'flex', direction: 'rtl', alignItems: 'center', gap: '18px', paddingRight: '28px', boxSizing: 'border-box' }, html:")
rep("wordsAct(h1, t, { tOut: 41.02 });","wordsAct(h1, t, { tOut: T.forty[0] - 0.24, stagger: 0 });")
rep("const kf2","const kf2") if False else None
rep("rel.s.set({ pos: rp, scale: (on ? 1 + 0.08 * Math.exp(-(t - 40.13) * 20) : 1) * z,","const rk = (on ? 1 + 0.08 * Math.exp(-(t - 40.13) * 20) : 1) * z; rel.s.set({ pos: rp, scale: [-rk, rk],")
# 18
rep("T('Ship it.', { size: 420, weight: 750, color: WH }","T('أطلقه.', { size: 400, weight: 700, color: WH }")
rep("T('Shipped.', { size: 400, weight: 750, color: WH }","T('تم الإطلاق.', { size: 330, weight: 700, color: WH }")
# 19
rep("words(stage, 'Stop being the clipboard', { size: 96, color: WH, weight: 600,","words(stage, 'لا تكن أنت النسخ واللصق', { size: 96, color: WH, weight: 600,")
rep("type('YOU', { size: 150, weight: 750, color: K })","type('أنت', { size: 150, weight: 700, color: K })")
rep("you.el.style.top = '88px'","you.el.style.top = '40px'")
rep("type('COPY.', { size: 130, weight: 750, color: K })","type('انسخ', { size: 130, weight: 700, color: K })")
rep("fill: K, visible: t >= 46.5 });","fill: K, visible: t >= 46.59 });"); rep("cue(46.5, 'impact'","cue(46.59, 'impact'")
rep("times: [47.87, 48.05, 48.29, 48.47], order: 10 }); const dot","times: T.slogan, order: 10 }); const dot")
# times table
rep("export const partB = (stage, { scene }) => {","const T = { hand: 21.42, say: [25.2, 25.44, 25.56], find: [30.46, 30.96], fix: [32.04, 32.48], brk: [33.58, 34.02], pass: [35.16, 35.54, 35.74], notyou: [37.02, 37.22, 37.44], dec: [38.73, 38.95], oneq: [40.13, 40.41], forty: [41.1, 41.36, 41.7], shipq: 43.03, slogan: [47.87, 48.05, 48.29, 48.47, 48.47] };\nexport const partB = (stage, { scene }) => {")
open('partB.js','w').write(s)
