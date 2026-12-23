p='partB.js'; s=open(p).read()
H='  // ================================================================ '
def block(n, new, end=None):
    global s
    i0=s.index(H+str(n)+'.'); i1=s.index(H+str(n+1)+'.') if end is None else s.rindex(end); s=s[:i0]+new+s[i1:]
def rep(a,b):
    global s
    assert a in s, a[:80]; s=s.replace(a,b)
def cut(a,b):
    i0=s.index(a); i1=s.index(b,i0); return s[i0:i1]

block(11, r'''  // ================================================================ 11. WHITE: the composer as one bold paper sheet. One sentence. "Say it once."
  const COMP = { send: [650, 110], sendR: 104, y1: 735 }; const ARROW = (px) => `<svg viewBox="0 0 24 24" width="${px}" height="${px}"><path d="M12 19.5V5M5.5 11.2 12 4.6l6.5 6.6" fill="none" stroke="#fff" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  scene([23.13, 25.95], () => {
    const bg = F.box({ order: -10 }); const BW = 1640; const BH = 500; const FS = 118; const L1 = 'Checkout button does '; const L2 = SENT.slice(L1.length);
    const sheet = S(h('div', { style: { width: `${BW}px`, height: `${BH}px`, boxSizing: 'border-box', border: `10px solid ${K}`, borderRadius: '54px', background: W, boxShadow: `24px 28px 0 ${K}` } }), BW, BH, { order: 5 });
    const t1 = F.text(L1, { size: FS, weight: 700, col: K, order: 7, anchor: [0, 0.5] }); const t2 = F.text(L2, { size: FS, weight: 700, col: K, order: 7, anchor: [0, 0.5] }); const ph = T('What should get done?', { size: FS, weight: 700, color: 'rgba(28,27,25,.24)' }, { order: 6 }); const caret = F.box({ order: 8 });
    const send = S(h('div', { style: { width: '208px', height: '208px', borderRadius: '50%', background: K, display: 'grid', placeItems: 'center' }, html: ARROW(104) }), 208, 208, { order: 7 });
    const hv = F.av('handoff', { size: 250, ink: K, dab: O, order: 8 }); hv.go('thinking', 23.6); hv.go('working', 24.95);
    const ty = typist(SENT, { t0: 23.52, t1: 24.9, seed: 5 }); ty.times.forEach((tt, i) => cue(tt, 'key', SENT[i] === ' ' ? 0.8 : 0.5, 0.3 + (0.4 * i) / SENT.length, { char: SENT[i] }));
    const hi = T('Hi Dana, what\u2019s next?', { size: 118, weight: 700, color: K, ls: '-0.03em' }, { order: 6 });
    const say = words(stage, 'Say it once.', { size: 240, color: K, weight: 750, x: 960, y: 220, times: [25.2, 25.44, 25.56], order: 10 });
    const cur = cursorOf(K, WH, 190); const hd = hand([1780, 1340]); const sendAt = [960 + COMP.send[0] + 14, COMP.y1 + COMP.send[1] + 18]; hd.to(25.4, sendAt, 0.5, { bow: 0.18 }); hd.click(25.56); cue(25.56, 'click', 1, 0.8); cue(25.56, 'impact', 0.7, 0.8); cue(23.16, 'whoosh', 0.7, 0.6, { dur: 0.35 }); cue(23.34, 'land', 0.8, 0.5);
    return (t) => { const up = prog(t, 23.13, 0.07, E.out2); const wide = prog(t, 23.19, 0.24, E.io3); bg.put({ x: lerp(CARET.x, SW / 2, wide), y: lerp(CARET.y, SH / 2, up), w: lerp(18, SW * 2.2, wide), h: lerp(CARET.h, SH + 8, up), fill: WH });
      const n = ty.count(t); const car = t < 25.56 && (n < SENT.length ? true : (t - 24.9) % 0.5333 < 0.3); const on = t >= 23.34; const dn = prog(t, 25.02, 0.16, E.io3); const pr = hd.press(t); const slap = t >= 25.56 ? 22 * Math.exp(-(t - 25.56) * 26) : 0; const cy = lerp(640, COMP.y1, dn) + slap; const kin = on ? 1 + 0.06 * Math.exp(-(t - 23.34) * 24) : 1; const rz = on ? -2.2 * Math.exp(-(t - 23.34) * 18) - 0.6 : 0;
      sheet.set({ pos: [960, cy, 0], scale: kin, rot: [0, 0, rz], visible: sheet.visible && on }); const tx = 960 - BW / 2 + 84; const y1 = cy - 96; const y2 = cy + 52; const n1 = Math.min(n, L1.length); const n2 = Math.max(0, n - L1.length);
      t1.type(n1); t1.set({ pos: [tx, y1, 0], rot: [0, 0, rz], visible: t1.visible && on && n1 > 0 }); t2.type(n2); t2.set({ pos: [tx, y2, 0], rot: [0, 0, rz], visible: t2.visible && on && n2 > 0 }); ph.set({ pos: [tx + ph.tw / 2, y1, 0], visible: ph.visible && on && n === 0 });
      caret.put({ x: tx + (n2 > 0 || n1 === L1.length ? t2.xAt(n2) : t1.xAt(n1)) + 10, y: n1 === L1.length ? y2 : y1, w: 11, h: 132, fill: O, visible: on && car }); send.set({ pos: [960 + COMP.send[0], cy + COMP.send[1], 0], scale: (1 - 0.22 * pr) * (n === SENT.length ? 1 + 0.1 * Math.exp(-(t - 24.9) * 9) : 1), opacity: n ? 1 : 0.25, visible: send.visible && on });
      const gy = 640 - BH / 2 - 130; const go = t < 25.06; hv.s.set({ pos: [960 - BW / 2 + 110, gy, 0], scale: kin, visible: hv.s.visible && on && go }); hv.draw(t); hi.set({ pos: [960 - BW / 2 + 262 + hi.tw / 2, gy, 0], visible: hi.visible && on && go });
      wordsAct(say, t); setCur(cur, hd.at(t), t > 24.8 && t < 25.7); };
  }, 2000);

''')
# ---- 12: strips
rep("background: O, display: 'grid', placeItems: 'center' }, html: ARROW(48) }), 100, 100, { order: 400 });","background: K, display: 'grid', placeItems: 'center' }, html: ARROW(50) }), 100, 100, { order: 400 });")
a=cut("    const ms = CH.map(","    const tasks = TASK.map(")
s=s.replace(a,r'''    const chunks = CH.map((c, i) => { const m = type(c, { size: 172, weight: 750, color: K }); const w = m.w + 110; const el = h('div', { style: { width: `${w}px`, height: '226px', background: W, borderRadius: '10px', display: 'grid', placeItems: 'center', clipPath: i === 0 ? 'polygon(0 0,100% 0,100% 88%,96% 100%,0 100%)' : i === 1 ? 'polygon(0 6%,3% 0,100% 0,98% 100%,0 100%)' : 'polygon(0 0,97% 0,100% 12%,100% 100%,2% 100%)' } }); el.append(m.el); return { s: S(el, w, 226, { order: 10 + i }), w, i, x: 70 + w / 2 + i * 46, y: 300 + i * 244 }; }); const HP = [800, 545]; const HAVP = [1610, 430];
''')
a=cut("      const mv = prog(t, 25.8, 0.5, E.io3); const hitT = 26.94;","      tasks.forEach(")
s=s.replace(a,r'''      const hitT = 26.94; const sp = prog(t, hitT, 0.3, E.out3); const flip = prog(t, 27.12, 0.09, E.in2);
      for (const c of chunks) { const k0 = slam(t, 25.9 + c.i * 0.14, { from: 1.5, dur: 0.06, amp: 0.04 }); const k = k0 * lerp(1, 480 / c.w, sp); const jolt = t > hitT ? 26 * ring(t - hitT, 6, 9) : 0; const r0 = (c.i - 1) * 2.4 - 1; const tear = t >= hitT ? (c.i - 1) * 9 * Math.sin(Math.PI * sp) : 0;
        c.s.set({ pos: [lerp(c.x, COLX[c.i], sp), lerp(c.y, 850, sp) - 60 * Math.sin(Math.PI * sp) + jolt, 0], scale: [Math.max(0.001, k), Math.max(0.001, k * (1 - flip))], rot: [0, 0, r0 * (1 - sp) + tear], visible: c.s.visible && k0 > 0 && flip < 1 }); }
''')
rep("hav.s.set({ pos: [960, 285 - 28 * (1 - clamp((t - 26.47) / 0.09)) * 8 - 700 * out, 0]","hav.s.set({ pos: [HAVP[0], HAVP[1] - 900 * out, 0]")
rep("const x = lerp(960, COLX[i], spl); const y = t < hitT ? lerp(d0[1], 600, fall) : lerp(600, AVY + 40, spl) - 90 * Math.sin(Math.PI * spl);","const x = t < hitT ? lerp(d0[0], HP[0], fall) : lerp(HP[0], COLX[i], spl); const y = t < hitT ? lerp(d0[1], HP[1], fall) - 160 * Math.sin(Math.PI * fall) : lerp(HP[1], AVY + 40, spl) - 120 * Math.sin(Math.PI * spl);")
rep("const d0 = hav.pt(50, 50); const fall = prog(t, 26.84, 0.1, E.in2);","const d0 = hav.pt(50, 50); const fall = prog(t, 26.8, 0.14, E.io2);")
rep("dabOn: (t) => t < 26.84 }); hav.go('thinking', 26.4)","dabOn: (t) => t < 26.8 }); hav.go('thinking', 26.4)")
rep("visible: t >= 26.84 && (t >= hitT || i === 1) && t < LAND[i] }); });","visible: t >= 26.8 && (t >= hitT || i === 1) && t < LAND[i] }); });")
# ---- 16: snap the decision
rep("const leave = prog(t, 38.15, 0.2, E.in3); const big = prog(t, 38.2, 0.4, E.io3);","const leave = prog(t, 38.2, 0.09, E.in2); const big = prog(t, 38.3, 0.1, E.out3);")
# ---- 17
a=cut("    return (t) => { full(bg, K); bg.visible = t >= 40.13;","  }, 8000);")
s=s.replace(a,r'''    const ZT = (t) => 1 + (ZB - 1) * prog(t, 43.3, 0.5, E.io3);
    return (t) => { full(bg, K); bg.visible = t >= 40.13; const on = t >= 40.13; const cs = on ? 1 + 0.06 * Math.exp(-(t - 40.13) * 26) : 0; const pr = hd.press(t); const z = ZT(t); const Z = (x, y) => [BTN.x + (x - BTN.x) * z, BTN.y + (y - BTN.y) * z, 0];
      const bury = clamp((t - 41.1) / 0.55) * (1 - prog(t, 41.72, 0.12)); const shake = bury > 0 && t < 41.72 ? 1 : 0; const jx = shake * 9 * Math.sin(t * 95); const jy = 46 * bury + shake * 7 * Math.cos(t * 83) - (t >= 41.74 ? 30 * ring(t - 41.74, 6, 8) : 0); const k = cs * (1 - 0.05 * bury) * z; const breath = t > 43.8 && t < 43.93 ? 1.03 : 1;
      const bp = Z(BX + jx, BY + jy); bub.set({ pos: bp, scale: Math.max(0.001, k), rot: [0, 0, -1.6 * bury], visible: bub.visible && on }); const tp = Z(BX - BW / 2 + 6 + jx, BY - 60 + jy); tail.put({ x: tp[0], y: tp[1], w: 110 * k, h: 110 * k, r: 14, fill: W, rot: 45, visible: on }); const bq = Z(BTN.x + jx, BTN.y + jy); btn.set({ pos: bq, scale: Math.max(0.001, k * breath * (1 - 0.08 * pr)), rot: [0, 0, -1.6 * bury], visible: btn.visible && on });
      // the question mark sweeps the storm off the card
      const sw = prog(t, 41.6, 0.17, E.io2) - prog(t, 41.84, 0.3, E.io3); const rp = Z(RELP[0] + 1250 * sw, RELP[1] - 90 * Math.sin(Math.PI * clamp(sw)) + (t >= 43.03 ? -26 * ring(t - 43.03, 4, 6) : 0)); rel.s.set({ pos: rp, scale: (on ? 1 + 0.08 * Math.exp(-(t - 40.13) * 20) : 1) * z, rot: [0, 0, 34 * sw + (bury > 0 && sw <= 0 ? 4 * Math.sin(t * 30) : 0)], visible: rel.s.visible && on }); rel.draw(t);
      for (const w of h3.ws) { const q = Z(w.x0 ?? (w.x0 = w.x), TY); w.x = q[0]; w.y = q[1]; } wordsAct(h1, t, { tOut: 41.02 }); wordsAct(h2, t, { tOut: 42.33 }); wordsAct(h3, t, { k: z });
      for (const q of toasts) { const u = clamp((t - q.t0) / 0.14); const e = E.in2(u); const ts = 41.6 + clamp((q.x - 500) / 1400) * 0.15; const b = prog(t, ts, 0.26, E.in2); const d = 1500 * (1 - e); const fx = q.x + Math.cos(q.a) * d + 2400 * b; const fy = q.y + Math.sin(q.a) * d - 500 * b * (q.rz > 0 ? 1 : 0.3); q.s.set({ pos: [fx, fy, 0], rot: [0, 0, q.rz + 260 * b], scale: 1 + 0.14 * ring(t - q.t0 - 0.14, 7, 12), visible: q.s.visible && u > 0 && b < 1 }); }
      setCur(cur, hd.at(t), t > 42.8); };
''')
rep("const BTN = { x: 1030, y: 800, w: 620, h: 190 }; const CURS = 220;","const BTN = { x: 1030, y: 800, w: 620, h: 190 }; const CURS = 220; const ZB = 1.3;")
rep("const x = 120 + r() * 1680; const y = 300 + r() * 720; const a = Math.atan2(y - 540, x - 960);","const x = BX + (r() - 0.5) * (BW + 240); const y = BY + (r() - 0.5) * (BH + 60); const a = (i / 40) * Math.PI * 2 * 3.3;")
rep("hd.to(43.36, [BTN.x + 150, BTN.y + 30], 0.5, { bow: 0.2 });","hd.to(43.8, [BTN.x + 190, BTN.y + 40], 0.5, { bow: 0.2 });")
rep("cue(41.7, 'whoosh', 0.9, 0.5, { dur: 0.4 });","cue(41.62, 'whoosh', 1, 0.5, { dur: 0.4 }); cue(43.3, 'swell', 0.6, 0.5, { dur: 0.6 });")
# ---- 18
rep("w: lerp(BTN.w, SW + 8, g), h: lerp(BTN.h, SH + 8, g), r: lerp(60, 0, g), fill: O });","w: lerp(BTN.w * ZB, SW + 8, g), h: lerp(BTN.h * ZB, SH + 8, g), r: lerp(78, 0, g), fill: O });")
rep("cur.set({ pos: [BTN.x + 150 + 900 * off, BTN.y + 30 + 700 * off, 0]","cur.set({ pos: [BTN.x + 190 + 900 * off, BTN.y + 40 + 700 * off, 0]")
# ---- 19
block(19, r'''  // ================================================================ 19. INK: Handoff AI. Stop being the clipboard.
  scene([46.18, 53.01], () => {
    const bg = F.box({ order: -10 }); const AS = 540; const THROW = 48.13; const HIT = 48.29; const G1 = 50.3; const G2 = 51.3; const hv = F.av('handoff', { size: AS, ink: W, dab: O, order: 20, dabOn: (t) => t < THROW || (t >= 49.6 && t < G2 - 0.14) || t >= G2 + 0.34 }); hv.go('thinking', 46.75); hv.go('working', 47.45); hv.go('done', 48.76); hv.go('working', 49.6); hv.go('thinking', 50.75); hv.go('working', 51.64);
    const nm = T('Handoff AI', { size: 216, weight: 700, color: WH }, { order: 10 }); const line = words(stage, 'Stop being the clipboard', { size: 112, color: WH, weight: 600, x: 0, y: 0, align: 'left', times: [47.87, 48.05, 48.29, 48.47], order: 10 }); const dot = F.box({ order: 30 }); const gap = 24; const tw = AS + gap + Math.max(nm.tw, line.w + 60);
    const CW = 400; const CH2 = 510; const you = type('YOU', { size: 150, weight: 750, color: K }); const cbEl = h('div', { style: { width: `${CW}px`, height: `${CH2}px`, position: 'relative', background: W, borderRadius: '30px' } }); you.el.style.position = 'absolute'; you.el.style.left = `${(CW - you.w) / 2}px`; you.el.style.top = '88px'; cbEl.append(you.el);
    [0, 1].forEach((i) => { const n = noteEl(280); n.style.position = 'absolute'; n.style.left = `${48 + i * 24}px`; n.style.top = `${285 + i * 80}px`; n.style.transform = `rotate(${i ? 5 : -6}deg)`; n.style.boxShadow = 'none'; cbEl.append(n); });
    const cb = S(cbEl, CW, CH2, { order: 40 }); const cl = S(clipEl(250, O, O), 250, 128, { order: 41 }); const fold = F.box({ order: 42 }); const ball = F.box({ order: 43 });
    const cm = type('COPY.', { size: 130, weight: 750, color: K }); const slipEl = h('div', { style: { width: `${cm.w + 90}px`, height: '190px', background: W, borderRadius: '12px', display: 'grid', placeItems: 'center' } }); slipEl.append(cm.el); const slip = S(slipEl, cm.w + 90, 190, { order: 44 }); const ball2 = F.box({ order: 45 });
    cue(46.42, 'impact', 0.6, 0.5); cue(46.65, 'stamp', 1, 0.3); cue(46.87, 'stamp', 0.8, 0.55); cue(47.4, 'land', 0.9, 0.85); cue(THROW, 'dab_throw', 0.9, 0.3); cue(HIT, 'impact', 0.7, 0.85); cue(48.3, 'fold', 0.8, 0.8); cue(48.4, 'fold', 0.9, 0.8); cue(48.5, 'fold', 1, 0.8); cue(48.733, 'dab_land', 1, 0.6);
    cue(G1, 'rustle', 0.5, 0.9); cue(G2 - 0.14, 'dab_throw', 0.8, 0.3); cue(G2, 'pop', 0.9, 0.75); cue(G2 + 0.02, 'whoosh', 0.7, 0.85, { dur: 0.3 }); cue(G2 + 0.34, 'dab_catch', 0.7, 0.3);
    return (t) => { bg.put({ x: SW / 2, y: SH / 2, w: SW + 8, h: SH + 8, fill: K, visible: t >= 46.42 });
      const cen = prog(t, 48.95, 0.7, E.io3); const G = lerp(0.76, 1, cen); const drift = 1 + 0.03 * prog(t, 48.75, 4.3, E.out2); const D = (x, y) => [960 + (x - 960) * drift, 540 + (y - 540) * drift, 0]; const x0 = lerp(70, (SW - tw) / 2, cen); const TXL = x0 + (AS + gap) * G; const yN = 540 - 105 * G; const yL = 540 + 125 * G; const GS = G * drift;
      const as = slam(t, 46.65, { from: 1.8, dur: 0.07 }); const rec = t > THROW ? -14 * ring(t - THROW, 5, 7) : 0; const fl = t > G2 - 0.14 ? 12 * ring(t - G2 + 0.14, 5, 7) : 0; hv.s.set({ pos: D(x0 + (AS / 2) * G + rec, 540), scale: Math.max(0.001, as * GS), rot: [0, 0, fl], visible: hv.s.visible && as > 0 }); hv.draw(t);
      const nsc = slam(t, 46.87, { from: 1.35, dur: 0.06 }); nm.set({ pos: D(TXL + (nm.tw / 2) * G, yN), scale: Math.max(0.001, nsc * GS), visible: nm.visible && nsc > 0 });
      for (const w of line.ws) { const p = D(TXL + (8 + (w.x0 ?? (w.x0 = w.x))) * G, yL); w.x = p[0]; w.y = p[1]; } wordsAct(line, t, { k: GS });
      // the clipboard
      const HX = 1715; const HY = 560; const drop = slam(t, 47.4, { from: 1.9, dur: 0.07, amp: 0.05 }); const f1 = prog(t, 48.3, 0.085, E.in2); const f2 = prog(t, 48.4, 0.085, E.in2); const f3 = prog(t, 48.5, 0.07, E.in2); const struck = t >= HIT; const kick = struck ? 26 * Math.exp(-(t - HIT) * 30) : 0; const rz = 6 + 3 * ring(t - 47.4, 4, 6);
      cb.set({ pos: [HX + kick, HY, 0], scale: Math.max(0.001, drop), rot: [0, 0, rz], visible: cb.visible && drop > 0 && f1 <= 0 }); cl.set({ pos: [HX + kick + 22, HY - CH2 / 2 + 14, 0], scale: Math.max(0.001, drop), rot: [0, 0, rz], visible: cl.visible && drop > 0 && f1 <= 0 });
      const fw = CW * (1 - 0.5 * f2); const fh = CH2 * (1 - 0.5 * f1) * (1 - 0.5 * f3); const toDot = prog(t, 48.56, 0.06, E.io2); const fly = prog(t, 48.6, 0.133, E.io2); const px = TXL + (8 + line.w + 34) * G; const py = yL + 36 * G; const jx = HX - (CW - fw) / 2; const jy = HY + (CH2 - fh) / 2; const fx = lerp(jx, px, fly); const fy = lerp(jy, py, fly) - 240 * Math.sin(Math.PI * fly);
      fold.put({ x: fx, y: fy, w: lerp(fw, 40, toDot), h: lerp(fh, 40, toDot), r: lerp(22, 20, toDot), fill: toDot > 0.5 ? O : W, rot: 6 * (1 - toDot), visible: f1 > 0 && t < 48.733 });
      const d0 = hv.pt(50, 50); const th = clamp((t - THROW) / (HIT - THROW)); const bxx = struck ? fx : lerp(d0[0], HX, th); const byy = struck ? fy : lerp(d0[1], HY, th) - 200 * Math.sin(Math.PI * th); ball.put({ x: bxx, y: byy, w: 76, h: 76, r: 38, fill: O, visible: t >= THROW && toDot <= 0.5 });
      const land = t >= 48.733; const dp = D(px, py); const dr = 22 * GS; dot.put({ x: dp[0], y: dp[1] + (land ? -18 * ring(t - 48.733, 5, 7) : 0), w: dr * 2, h: dr * 2, r: dr, fill: O, visible: land });
      // one last one: a stray COPY. slip drifts in, and is flicked away
      const SP = [1560, 250]; const gi = prog(t, G1, G2 - G1, E.out2); const go = clamp((t - G2) / 0.2); const sx = lerp(2250, SP[0], gi) + 900 * go; const sy = lerp(60, SP[1], gi) + 30 * Math.sin((t - G1) * 4) * (1 - go) - 700 * go; slip.set({ pos: [sx, sy, 0], rot: [0, 0, lerp(24, -7, gi) + 6 * Math.sin((t - G1) * 3) + 300 * go], visible: slip.visible && t >= G1 && go < 1 });
      const u1 = clamp((t - (G2 - 0.14)) / 0.14); const u2 = clamp((t - G2) / 0.34); const e2 = E.io2(u2); const b2x = u2 > 0 ? lerp(SP[0], d0[0], e2) : lerp(d0[0], SP[0], u1); const b2y = u2 > 0 ? lerp(SP[1], d0[1], e2) - 180 * Math.sin(Math.PI * e2) : lerp(d0[1], SP[1], u1) - 120 * Math.sin(Math.PI * u1); const br = 0.2 * AS * GS * 0.5; ball2.put({ x: b2x, y: b2y, w: br * 2, h: br * 2, r: br, fill: O, visible: t >= G2 - 0.14 && t < G2 + 0.34 }); };
  }, 10000);
''', end="};")
open(p,'w').write(s)
