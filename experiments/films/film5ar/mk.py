# builds film5ar/film.js from film5/film.js: Arabic strings, Readex Pro, the whole world mirrored (right to left)
import re
s=open('../film5/film.js').read()
def rep(a,b,c=1):
    global s
    assert s.count(a)==c, (s.count(a), a[:80])
    s=s.replace(a,b)
rep("import { makeBug } from './bug.js';","import { makeBug } from '../film5/bug.js';")
rep("duration: 49.33, bg: P.white, setup: (stage) => {","duration: 49.33, bg: P.white, setup: async (stage) => {\n  const ff = new FontFace('HAr', `url(${new URL('../arfonts/files/readex-pro-arabic-wght-normal.woff2', import.meta.url)}) format('woff2')`, { weight: '160 700', unicodeRange: 'U+0600-06FF,U+0750-077F,U+FB50-FDFF,U+FE70-FEFF' }); document.fonts.add(await ff.load()); await document.fonts.load('650 100px HAr', 'جملة');")
# mirrored world
rep("const SX = (x) => (x - C.x) * C.z + W / 2;","const SX = (x) => W / 2 - (x - C.x) * C.z;")
rep("const wb = (b, o) => b.put({ ...o, x: SX(o.x),","const wb = (b, o) => b.put({ ...o, rot: -(o.rot ?? 0), x: SX(o.x),")
# Arabic text: own sheet maker replacing F.text for words
rep("  const wtext = (str,","""  const AT = (str, { size = 96, weight = 600, col = P.ink, anchor = [0, 0.5], order = 10, visible = true, align = 'right' } = {}) => { const el = h('div'); el.style.cssText = `font-family:HAr,Geist,system-ui,sans-serif;direction:rtl;text-align:${align};letter-spacing:0;font-size:${size}px;font-weight:${Math.min(700, weight + 50)};line-height:1.5;white-space:pre;color:${col};position:absolute;left:0;top:0`; const inner = h('div'); inner.innerHTML = str; el.append(inner);
    document.body.append(el); const r = el.getBoundingClientRect(); el.remove(); el.style.position = 'static'; const s2 = stage.sheet(el, { w: Math.ceil(r.width) + 4, h: Math.ceil(r.height), space: 'screen', anchor, order, visible }); s2.content = inner; return s2; };
  const wtext = (str,""")
rep("const s = F.text(center ? `<div style=\"text-align:center\">${str}</div>` : str, { size: size * zm, html: true, visible: false, lh: 1.04, ...o }); s.at","const s = AT(str, { size: size * zm, visible: false, align: center ? 'center' : 'right', ...o, anchor: o.anchor ? [1 - o.anchor[0], o.anchor[1]] : [1, 0.5] }); s.at")
rep("const s = F.text(`<div style=\"text-align:center\">${str}</div>`, { size, col, order, anchor: [0.5, 0.5], weight, html: true, visible: false, lh: 1.02 }); s.el.style.overflow = 'hidden';","const s = AT(str, { size, col, order, anchor: [0.5, 0.5], weight, visible: false, align: 'center' }); s.el.style.overflow = 'hidden';")
# strings
for a,b in [("say('Hi.',","say('أهلاً.',"),("say('I’m a bug.',","say('أنا باغ.',"),("say('Nice place.',","say('مكان جميل.',"),("say('Quiet.',","say('هادئ.',"),
            ("wtext('Pay now', { size: 360,","wtext('ادفع الآن', { size: 330,"),("wtext('Desk lamp',","wtext('مصباح مكتب',"),("wtext('$48',","wtext('<bdi dir=\"ltr\">$48</bdi>',"),
            ("wtext('We should really<br>look at that.', { size: 104,","wtext('لازم نشوف<br>هذا الموضوع.', { center: true, size: 100,"),("say('I love<br>that sentence.',","say('أعشق<br>هذه الجملة.',"),("say('People<br>have seen me.',","say('الناس<br>رأوني.',"),
            ("say('One.', 21.7, 22.72, { y: 990, size: 400,","say('واحداً.', 21.7, 22.72, { y: 990, size: 330,"),("say('Okay.',","say('حسناً...',"),("say('Nobody checks<br>small screens.',","say('لا أحد يفحص<br>الشاشات الصغيرة.',"),("say('They check<br>small screens.', 34.75, 36.22, { y: 1400, size: 118,","say('إنهم يفحصون<br>الشاشات الصغيرة.', 34.75, 36.22, { y: 1330, size: 110,"),
            ("wtext('Ship it',","wtext('نُطلقه',"),("wtext('Approve',","wtext('موافقة',"),("wtext('Approved',","wtext('تمت الموافقة',"),("wtext('Deny',","wtext('رفض',"),("say('Why is there<br>a boat?',","say('لماذا يوجد<br>قارب؟',"),("say('Bugs hate it.',","say('كابوس كل باغ.',")]:
    rep(a,b)
rep("say('Handoff AI', 45.0, 60, {","say('<bdi dir=\"ltr\" style=\"font-family:Geist;letter-spacing:-0.035em\">Handoff AI</bdi>', 45.0, 60, {")
rep("size: 136, col: P.white, order: 41, anchor: [0.5, 0.5], weight: 650 }); const aT2","size: 124, col: P.white, order: 41, anchor: [0.5, 0.5], weight: 650 }); const aT2")
rep("size: 136, col: P.white, order: 41, anchor: [0.5, 0.5], weight: 650 });\n","size: 110, col: P.white, order: 41, anchor: [0.5, 0.5], weight: 650 });\n")
# zzz stays latin z via F.text; composer
rep("const L1 = 'Checkout button does'; const L2 = 'nothing on my phone.'; const SENT = `${L1} ${L2}`;","const SENT = 'زر الدفع لا يعمل على هاتفي.'; const SEG = [...new Intl.Segmenter('ar', { granularity: 'grapheme' }).segment(SENT)].map((x) => x.segment);")
rep("const LNS = ['Checkout', 'button does', 'nothing on', 'my phone.'];","const LNS = ['زر الدفع', 'لا يعمل', 'على هاتفي.'];")
rep("font-family:Geist,system-ui,sans-serif;letter-spacing:-0.035em;color:#fff;font-size:164px;font-weight:600;line-height:1.1;white-space:pre","font-family:HAr,Geist,system-ui,sans-serif;direction:rtl;text-align:right;letter-spacing:0;color:#fff;font-size:150px;font-weight:650;line-height:1.5;white-space:pre")
rep("const a = SENT.slice(0, k);","const a = 0;")
rep("const al = k >= 15 ?","const al = k >= 9 ?")
rep("margin-left:5px;border-radius:5px","margin-right:8px;border-radius:5px")
# avatars: only the question mark is mirrored; the boat sails the other way
rep("REL.s.scale = C.z * (1 + 0.06 * ring(t - CLICK, 3, 7));","{ const k = C.z * (1 + 0.06 * ring(t - CLICK, 3, 7)); REL.s.scale = [-k, k]; }")
rep("w: 2 * d0.r, h: 2 * d0.r, r: 2 * d0.r, fill: P.orange }); } });","w: 2 * abs(d0.r), h: 2 * abs(d0.r), r: 2 * abs(d0.r), fill: P.orange }); } });")
rep("BOAT.s.scale = [-C.z, C.z];","BOAT.s.scale = [C.z, C.z];")
rep("BOAT.s.rot = [0, 0, 2 * sin((2 * PI * t) / 1.3 + 1)];","BOAT.s.rot = [0, 0, -2 * sin((2 * PI * t) / 1.3 + 1)];")
rep("b.pos = [SX(x), SY(y), 0]; b.rot = [0, 0, rot];","b.pos = [SX(x), SY(y), 0]; b.rot = [0, 0, -rot];")
rep(".d5h{height:.7em;width:44%;",".d5h{align-self:flex-end;height:.7em;width:44%;")
# zzz + tap ring positions use SX already; zz offset direction
rep("s.pos = [SX(BX0 + 150) + i * 95 + 14 * sin(t * 3 + i),","s.pos = [SX(BX0 + 150) - i * 95 + 14 * sin(t * 3 + i),")
# the bug in the world is mirrored too
rep("if (p.world) { bug.pose({ ...p, x: SX(p.x), y: SY(p.y), sc: WS * C.z * p.sc }); }","if (p.world) { bug.pose({ ...p, dir: -p.dir, lean: -p.lean, rot: -p.rot, x: SX(p.x), y: SY(p.y), sc: WS * C.z * p.sc }); }")
rep("adot.put({ x: lerp(d0.x, SX(540), u), y: lerp(d0.y,","adot.put({ x: lerp(d0.x, SX(540), u), y: lerp(2 * REL.s.pos[1] - d0.y,")
rep("line-height:1.5;white-space:pre;color:${col};position:absolute","line-height:1.5;white-space:pre;padding:0 0.12em;color:${col};position:absolute")
rep("white-space:pre;padding:0 0.12em;color","white-space:pre;padding:0.7em 0.12em;color")
rep("s.content.style.transform = `translateY(${((1 - u) * 110 - v * 110).toFixed(2)}%)`;","s.el.style.overflow = NOMASK || (u >= 1 && v <= 0) ? 'visible' : 'hidden'; s.content.style.transform = `translateY(${((1 - u) * 200 - v * 200).toFixed(2)}%)`;")
rep("const say = (str, t0, t1,","const NOMASK = false; const say = (str, t0, t1,")
rep("font-family:Geist;letter-spacing:-0.035em","font-family:Geist;font-weight:600;font-size:0.96em;position:relative;left:0.07em;letter-spacing:-0.035em")
rep("say('مكان جميل.', 7.25, 8.7, { y: 520, size: 196,","say('مكان جميل.', 7.25, 8.7, { y: 520, size: 172,")
rep("say('إنهم يفحصون<br>الشاشات الصغيرة.', 34.75, 36.22, { y: 1330, size: 110,","say('إنهم يفحصون<br>الشاشات الصغيرة.', 34.75, 35.56, { y: 1330, size: 110,")
rep("say('لماذا يوجد<br>قارب؟', 41.72, 43.55, { y: 440, size: 160,","say('لماذا يوجد قارب؟', 41.72, 43.55, { y: 330, size: 124,")
open('film.js','w').write(s)
open('film_nomask.js','w').write(s.replace('const NOMASK = false;','const NOMASK = true;'))
