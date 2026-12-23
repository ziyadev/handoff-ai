// Part A (0 to 21.1 s): ink world. A flat wall of five invented agent tools, one cursor carrying the same orange bug note
// between them, then the one 3D set piece: the paper storm on the clipboard. Everything hard-edged, no blur.
import { clamp, E, h, lerp, mix, prog, ring, rng } from '../studio/studio.js';
import { applyShot, box, cursorEl, hand, K, O, W, WH, shots, slam, pop, type, words, wordsAct } from './lib.js';

const DARK = '#282724'; const MUTE = '#8C887F'; const HARD = '18px 22px 0 rgba(0,0,0,.26)';
const PW = 1160; const PH = 3340; const PX = (i) => (2 - i) * 1200; const AF = 'font-family:HAr,Geist,sans-serif;direction:rtl;letter-spacing:0;line-height:1.5'; const LY = (ly) => ly - PH / 2; const LX = (lx) => lx - PW / 2;
const STY = [{ kind: 'chat', ar: 'محادثة', bg: WH, fg: K }, { kind: 'terminal', ar: 'طرفية', bg: DARK, fg: W }, { kind: 'editor', ar: 'محرّر', bg: W, fg: K }, { kind: 'logs', ar: 'سجلّات', bg: DARK, fg: W }, { kind: 'tickets', ar: 'تذاكر', bg: WH, fg: K }];
const mono = "font-family:'Geist Mono',monospace;letter-spacing:-0.03em";
const zone = (i) => {
  if (i === 0) { return `<div style="position:absolute;right:70px;top:0;background:#EEEBE5;border-radius:60px 60px 14px 60px;padding:30px 54px 36px;font-size:68px;font-weight:500;${AF}">أهلاً! ما الذي<br>نصلحه اليوم؟</div><div style="position:absolute;right:70px;top:880px;background:#EEEBE5;border-radius:60px;padding:46px 54px;display:flex;gap:24px">${[0, 1, 2].map(() => `<i style="display:block;width:28px;height:28px;border-radius:50%;background:${MUTE}"></i>`).join('')}</div>`; }
  if (i === 1) { return `<div style="position:absolute;left:76px;top:0;${mono};font-size:62px;line-height:1.55;font-weight:450;color:rgba(245,243,239,.55);white-space:pre">$ agent start\nready in 0.4s\n\n\n\n\n\n\n\n\n> <span style="background:${W};color:${DARK}"> </span></div>`; }
  if (i === 2) { const code = ['export function', '  Checkout() {', '  const cart =', '    useCart();', '  const pay =', '    usePay(cart);', '', '  return (', '    <Page>', '      <Summary />', '      <PayButton />']; return `<div style="position:absolute;left:0;top:-10px;width:${PW}px;height:104px;border-bottom:5px solid rgba(28,27,25,.12);border-top:5px solid rgba(28,27,25,.12)"><div style="position:absolute;left:70px;top:0;height:99px;display:flex;align-items:center;${mono};font-size:52px;font-weight:550;border-bottom:8px solid ${K};padding:0 8px">checkout.tsx</div></div><div style="position:absolute;left:0;top:130px;${mono};font-size:56px;line-height:80px;font-weight:450;white-space:pre">${code.map((l, n) => `<div><span style="display:inline-block;width:150px;text-align:right;color:rgba(28,27,25,.28);padding-right:40px">${n + 14}</span><span style="color:rgba(28,27,25,.5)">${l.replace(/</g, '&lt;')}</span></div>`).join('')}</div>`; }
  if (i === 3) { const rows = ['12:04:11 GET  /cart', '12:04:12 200  41ms', '12:04:15 POST /pay', '12:04:15 200  88ms', '12:04:19 GET  /cart', '12:04:19 200  39ms', '12:04:23 tap  ignored', '12:04:24 tap  ignored', '12:04:26 GET  /cart', '12:04:26 200  40ms', '12:04:31 tap  ignored', '12:04:33 idle']; return `<div style="position:absolute;left:0;top:0;width:${PW}px;${mono};font-size:54px;line-height:84px;font-weight:450;white-space:pre">${rows.map((l, n) => `<div style="padding-left:76px;color:rgba(245,243,239,${l.includes('tap') ? 0.75 : 0.42});background:${n % 2 ? 'rgba(245,243,239,.045)' : 'none'}">${l}</div>`).join('')}</div>`; }
  const f = (label, top, lines) => `<div style="position:absolute;right:76px;top:${top - 14}px;font-size:54px;font-weight:600;color:${MUTE};${AF}">${label}</div>${Array.from({ length: lines }, (_, n) => `<div style="position:absolute;left:76px;top:${top + 150 + n * 110}px;width:1008px;height:5px;background:rgba(28,27,25,.14)"></div>`).join('')}`;
  return `<div style="position:absolute;right:76px;top:-40px;font-size:92px;font-weight:650;${AF}">تذكرة جديدة</div>${f('العنوان', 170, 1)}${f('خطوات تكرار الخلل', 420, 3)}${f('المكلَّف', 880, 0)}<div style="position:absolute;right:400px;top:848px;border:5px solid rgba(28,27,25,.2);border-radius:60px;padding:4px 44px 8px;font-size:60px;font-weight:550;${AF}">الوكيل 5</div>`;
};
const panelEl = (i) => { const s = STY[i]; const dark = s.bg === DARK; const fa = dark ? 'rgba(245,243,239,' : 'rgba(28,27,25,';
  return h('div', { style: { width: `${PW}px`, height: `${PH}px`, background: s.bg, color: s.fg, position: 'relative', overflow: 'hidden', borderRadius: '44px', boxShadow: dark ? 'inset 0 0 0 6px rgba(245,243,239,.2)' : 'none' }, html:
    `<div style="position:absolute;right:66px;top:70px;font-size:1000px;font-weight:700;line-height:.8;letter-spacing:-.06em">${i + 1}</div>
     <div style="position:absolute;right:84px;top:915px;font-size:170px;font-weight:650;white-space:nowrap;${AF}">الوكيل ${i + 1}</div>
     <div style="position:absolute;right:92px;top:1150px;font-size:84px;font-weight:500;color:${fa}.45);${AF}">${s.ar}</div>
     <div style="position:absolute;left:0;top:1900px;width:${PW}px;height:1020px">${zone(i)}</div>
     <div style="position:absolute;left:70px;top:3030px;width:1020px;height:220px;border:7px solid ${fa}.22);border-radius:${[110, 16, 16, 16, 40][i]}px;display:flex;align-items:center;padding:0 64px;box-sizing:border-box;font-size:84px;font-weight:500;color:${fa}.4);${AF}">${['صف الخلل', 'اكتب المهمة', 'اسأل عن هذا الملف', 'تصفية', 'صف الخلل'][i]}</div>` }); };
export const noteEl = (w = 1000) => h('div', { style: { width: `${w}px`, height: `${w * 0.4}px`, background: O, borderRadius: `${w * 0.018}px`, color: WH, position: 'relative', boxShadow: HARD }, html: `<div style="position:absolute;right:${w * 0.056}px;top:${w * 0.026}px;font-size:${w * 0.044}px;font-weight:600;opacity:.8;${AF}">بلاغ خلل</div><div style="position:absolute;right:${w * 0.056}px;top:${w * 0.1}px;font-size:${w * 0.084}px;font-weight:650;white-space:nowrap;${AF};line-height:1.42">زر الدفع لا يعمل<br>على هاتفي.</div>` });
const stripEl = (word, bg, fg, max = 1040) => { let size = 250; let m = type(word, { size, weight: 750, color: fg }); if (m.w + 110 > max) { size = (250 * (max - 110)) / m.w; m = type(word, { size, weight: 750, color: fg }); } const w = m.w + 110; const hh = size * 1.22; m.el.style.lineHeight = `${hh * 0.96}px`; m.el.style.height = `${hh}px`; return { el: h('div', { style: { width: `${w}px`, height: `${hh}px`, background: bg, borderRadius: '14px', display: 'flex', justifyContent: 'center', boxShadow: HARD } }, m.el), w, h: hh }; };
/** loose paper for the pile: orange notes, white and ink word sheets, logs, questions */
const PAPERS = ['note', 'نفس الخلل.', 'note', 'الصق.', 'ask:أي زر بالضبط؟', 'note', 'انسخ.', 'log', 'مرة ثانية.', 'note', 'ask:سجلّ الأخطاء؟', 'نفس الخلل.', 'note', 'الصق.', 'ask:ماذا قال الوكيل 2؟'];
const paper = (i, r) => { const k = PAPERS[i % PAPERS.length]; const dark = (i * 7) % 5 === 1;
  if (k === 'note') { const w = 860 + Math.floor(r() * 3) * 90; return { el: noteEl(w), w, h: w * 0.4 }; }
  if (k === 'log') { const el = h('div', { style: { width: '900px', height: '560px', background: DARK, borderRadius: '16px', boxShadow: `${HARD}, inset 0 0 0 5px rgba(245,243,239,.25)`, padding: '44px 56px', boxSizing: 'border-box' }, html: `<div style="${mono};font-size:58px;line-height:1.5;color:${W};white-space:pre">12:04:23 tap ignored\n12:04:24 tap ignored\n12:04:31 tap ignored\n<span style="opacity:.5;${AF};font-size:54px">(أُلصق 5 مرات)</span></div>` }); return { el, w: 900, h: 560 }; }
  if (k.startsWith('ask:')) { const m = type(k.slice(4), { size: 120, weight: 650, color: K }); const w = m.w + 150; const el = h('div', { style: { width: `${w}px`, height: '300px', background: WH, borderRadius: '150px 150px 24px 150px', display: 'grid', placeItems: 'center', boxShadow: HARD } }, m.el); return { el, w, h: 300 }; }
  const m = type(k, { size: 230, weight: 750, color: dark ? W : K }); const w = m.w + 170; const el = h('div', { style: { width: `${w}px`, height: '430px', background: dark ? K : WH, borderRadius: '16px', display: 'grid', placeItems: 'center', boxShadow: dark ? `${HARD}, inset 0 0 0 6px ${W}` : HARD } }, m.el); return { el, w, h: 430 };
};
const clipSvg = (w, col = K, loop = W) => `<svg viewBox="0 0 640 330" width="${w}" height="${(w * 330) / 640}" style="display:block;overflow:visible"><path d="M236 118 V84 a84 84 0 0 1 168 0 V118" fill="none" stroke="${loop}" stroke-width="34"/><rect x="92" y="104" width="456" height="70" rx="20" fill="${col}"/><path d="M0 330 L60 160 H580 L640 330 Z" fill="${col}"/><rect x="60" y="270" width="520" height="16" rx="8" fill="rgba(245,243,239,.28)"/></svg>`;
export const clipEl = (w, col, loop) => h('div', { html: clipSvg(w, col, loop) });

export const TIMES = { }; export const partA = (stage, { scene }) => { const TE = [10.5, 10.96, 11.52];
  const cam = stage.camera; const cue = stage.cue;
  // ================================================================ the wall: shots 1 to 3 and 6
  const VIS = [{ t: 5.2, p: 0, word: 'انسخ.', first: true }, { t: 6.0, p: 1, word: 'الصق.' }, { t: 6.64, p: 2, word: 'اشرح.' }, { t: 7.3, p: 3, word: 'نفس الخلل.' }, { t: 7.88, p: 4, word: 'نفس الخلل.' },
    { t: 12.8, p: 3, word: 'انسخ.', cut: 1 }, { t: 13.2, p: 0, word: 'الصق.', cut: 1 }, { t: 13.6, p: 2, word: 'انسخ.', cut: 1 }, { t: 14.0, p: 4, word: 'الصق.', cut: 1 }, { t: 14.2, p: 1, word: 'مرة ثانية.', cut: 1 }, { t: 14.4, p: 3, word: 'الصق.', cut: 1 }, { t: 14.6, p: 0, word: 'مرة ثانية.', cut: 1 }, { t: 14.8, p: 2, word: 'الصق.', cut: 1 }, { t: 14.9, p: 4, word: 'مرة ثانية.', cut: 1 }, { t: 15.0, p: 1, word: 'الصق.', cut: 1 }];
  const CU = (p, dy = 0) => [PX(p), 660 + dy, 0];
  const wallCam = shots([{ t: 0, c: [0, 0, 0], wide: 6040, push: 0.003 }, { t: 5.0, c: CU(0), wide: 2150, w: 0.34 }, ...VIS.slice(1, 5).map((v, i) => ({ t: v.t, c: CU(v.p), wide: 2150, w: [0.3, 0.28, 0.28, 0.26][i], push: 0.03 })),
    { t: 8.32, c: [0, 0, 0], wide: 6040, w: 0.2, ease: E.out4, push: 0.004 }, ...VIS.slice(5).map((v, i) => ({ t: v.t, c: CU(v.p, i % 2 ? -70 : 60), wide: 1950 - i * 45, roll: (i % 2 ? 5 : -5) * (1 + i * 0.12), w: 0, push: 0.5, droll: i % 2 ? -6 : 6 }))]);
  scene([[0, 9.05], [12.8, 15.1]], () => {
    const LAND = [0.12, 0.55, 0.95, 1.37, 1.83]; const ASK = ['ما الخلل؟', 'أي ملف؟', 'أي سجلّات؟', 'كيف يتكرر؟', 'ما السياق؟']; const ASKT = [2.55, 2.73, 3.07, 3.42, 3.68];
    const panels = STY.map((s, i) => { const el = panelEl(i); const sh = stage.sheet(el, { w: PW, h: PH, pos: [PX(i), 0, 0] }); cue(LAND[i], 'impact', 0.55 + i * 0.08, 0.1 + i * 0.2);
      const m = type(ASK[i], { size: 150, weight: 650, color: s.bg }); const bw = m.w + 150; const b = stage.sheet(h('div', { style: { width: `${bw}px`, height: '270px', background: s.fg, borderRadius: '135px 135px 20px 135px', display: 'grid', placeItems: 'center' } }, m.el), { w: bw, h: 270, parent: sh, pos: [LX(PW - 70 - bw / 2), LY(1545), 10] }); cue(ASKT[i], 'pop', 0.5, 0.1 + i * 0.2);
      return { sh, b, n: 0, items: [] }; });
    // the first note (from the NEW JOB band) and every paste after it
    const n0 = stage.sheet(noteEl(1000), { w: 1000, h: 400, parent: panels[0].sh, pos: [LX(580), LY(2540), 20], rot: [0, 0, -3] }); panels[0].n = 1;
    const r = rng(41); for (const v of VIS) { const P = panels[v.p]; const st = STY[v.p]; const k = P.n; const se = stripEl(v.word, st.fg, st.bg);
      v.strip = stage.sheet(se.el, { w: se.w, h: se.h, parent: P.sh, pos: [LX(580) + (r() - 0.5) * 60, LY(2090) - (k > 1 ? (k - 1) * 30 : 0), 12 + k * 8] }); v.srot = (r() - 0.5) * 9 + (k % 2 ? 3 : -3);
      if (!v.first) { v.note = stage.sheet(noteEl(1000), { w: 1000, h: 400, parent: P.sh, pos: [LX(580) + (k % 3 - 1) * 46 * (k ? 1 : 0), LY(2540) + k * 52, 20 + k * 8] }); v.nrot = k ? (r() - 0.5) * 12 : -3 + (r() - 0.5) * 3; P.n++; }
      cue(v.t, 'stamp', v.cut ? 0.6 : 0.9, 0.15 + v.p * 0.175); if (!v.cut && v.t > 5.3) { cue(v.t - 0.14, 'whoosh', 0.55, 0.5, { dur: 0.3 }); } }
    const x5 = stage.sheet(h('div', { style: { width: '1900px', height: '1900px', borderRadius: '50%', background: O, display: 'grid', placeItems: 'center', boxShadow: '40px 50px 0 rgba(0,0,0,.3)' }, html: `<div style="font-size:1150px;font-weight:750;color:${WH};letter-spacing:-.06em;line-height:1;margin-top:-90px">×5</div>` }), { w: 1900, h: 1900, pos: [-1150, -520, 200] }); cue(8.32, 'impact', 0.9, 0.6);
    // the band: NEW JOB, stamped across everything, then it shrinks into the bug note
    const band = stage.sheet(box(2500, 350, O), { w: 2500, h: 350, space: 'screen' }); const bt = type('وظيفة جديدة', { size: 250, weight: 700, color: WH }); const bandT = stage.sheet(bt.el, { w: bt.w, h: bt.h, space: 'screen' }); cue(4.12, 'stamp', 1, 0.5); cue(4.12, 'impact', 0.8, 0.5); cue(4.85, 'whoosh', 0.6, 0.3, { dur: 0.4 });
    // the cursor: lives on the wall, carries a copy
    const tip = (p, k = 0) => [PX(p) + 300, 660 + 330 + k * 40, 90]; const hd = hand([1500, 2300, 90]); hd.to(5.0, tip(0), 0.5); for (const [i, v] of VIS.entries()) { const prev = VIS[i - 1]; if (i) { hd.to(v.t, tip(v.p, i % 3), Math.min(0.34, (v.t - prev.t) * 0.7), { lift: 120 }); } hd.click(v.t); } hd.to(8.3, [PX(4) + 420, 1560, 90], 0.36);
    const carry = stage.sheet(noteEl(1000), { w: 1000, h: 400, order: 4000 }); const cur = stage.sheet(cursorEl(330), { w: 330, h: 330, anchor: [6.2 / 32, 3.2 / 32], order: 5000 });
    for (let i = 0; i < 5; i++) { cue(LAND[i] - 0.12, 'whoosh', 0.5, 0.1 + i * 0.2, { dur: 0.3 }); }
    return (t) => {
      const v = wallCam(t); cam.lens = 50; cam.aperture = 0; cam.shake = t < 5 ? 5 : 9; applyShot(stage, v);
      const kick = 70 * ring(t - 4.12, 9, 8) + LAND.reduce((a, l, i) => a + (18 + i * 5) * ring(t - l, 10, 12), 0) + 60 * ring(t - 8.32, 9, 9); cam.pos = [cam.pos[0], cam.pos[1] + kick, cam.pos[2]]; cam.target = [cam.target[0], cam.target[1] + kick, 0];
      panels.forEach((P, i) => { const u = clamp((t - (LAND[i] - 0.3)) / 0.3); const e = E.in2(u); const bz = t > LAND[i] ? -60 * ring(t - LAND[i], 6, 9) : 0; P.sh.set({ pos: [PX(i) * (0.1 + 0.9 * e) + (1 - e) * 120, (1 - e) * (i % 2 ? 980 : 1120), 6900 * (1 - e) + bz], rot: [0, 0, (1 - e) * (i % 2 ? 7 : -8)], visible: P.sh.visible && t > LAND[i] - 0.3 });
        const s = pop(t, ASKT[i], 5.5, 0.45); P.b.set({ scale: Math.max(0.001, s), visible: P.b.visible && s > 0 && t < 9.1, rot: [0, 0, -4 * (1 - Math.min(s, 1))] }); });
      for (const q of VIS) { const s = slam(t, q.t, { from: 1.6, dur: 0.07 }); q.strip.set({ scale: Math.max(0.001, s), rot: [0, 0, q.srot], visible: q.strip.visible && s > 0 }); if (q.note) { const s2 = slam(t, q.t, { from: 1.35, dur: 0.06, amp: 0.05 }); q.note.set({ scale: Math.max(0.001, s2), rot: [0, 0, q.nrot], visible: q.note.visible && s2 > 0 }); } }
      const sx = slam(t, 8.32, { from: 2.4, dur: 0.1, amp: 0.05 }); x5.set({ scale: Math.max(0.001, sx), rot: [0, 0, 9], visible: x5.visible && sx > 0 && t < 9.1 });
      // band
      const bs = slam(t, 4.12, { from: 2.6, dur: 0.1, amp: 0.04 }); const m = prog(t, 4.72, 0.28, E.io3); const nx = 960; const ny = 540 + (210 * 1920) / 2150; const tsx = lerp(1, 893 / 2500, m); const tsy = lerp(1, 357 / 350, m);
      band.set({ pos: [lerp(960, nx, m), lerp(560, ny, m), 0], rot: [0, 0, lerp(-6, -3, m)], scale: [Math.max(0.001, bs * tsx), Math.max(0.001, bs * tsy)], visible: band.visible && bs > 0 && t < 5.0 });
      bandT.set({ pos: [lerp(960, nx, m), lerp(552, ny, m), 0], rot: [0, 0, lerp(-6, -3, m)], scale: Math.max(0.001, bs * lerp(1, 0.3, m)), opacity: 1 - prog(t, 4.74, 0.1), visible: bandT.visible && bs > 0 && t < 4.86 });
      n0.set({ visible: n0.visible && t >= 5.0, scale: 1 - 0.05 * ring(t - 5.0, 7, 9) });
      const c = hd.at(t); const pr = c.press; cur.set({ pos: c.pos, scale: 1 - 0.16 * pr, rot: [0, 0, clamp(c.vel[0] / 500, -12, 12) - 4 * pr], visible: cur.visible && t > 4.55 && (t < 8.6 || t >= 12.8) });
      const carrying = (t > 5.24 && t < 7.88) || t >= 12.8; carry.set({ pos: [c.pos[0] + 330, c.pos[1] + 250, c.pos[2] - 30], rot: [0, 0, clamp(c.vel[0] / 260, -16, 16) + 4], scale: 0.5 * (t < 12 ? pop(t, 5.24, 6, 0.5) : 1), visible: carry.visible && carrying });
    };
  });

  // ================================================================ shot 4: they ask back. Three hard cuts.
  scene([9.05, 10.5], () => {
    const Q = [{ t: 9.05, n: 2, lines: ['أي زر', 'بالضبط؟'], bg: W, fg: K }, { t: 9.6, n: 4, lines: ['سجلّ', 'الأخطاء؟'], bg: DARK, fg: W }, { t: 10.0, n: 5, lines: ['ماذا قال', 'الوكيل 2؟'], bg: WH, fg: K }]; const ends = [9.6, 10.0, 10.5];
    const cards = Q.map((q, i) => { const bg = stage.sheet(box(1930, 1090, q.bg), { w: 1930, h: 1090, space: 'screen', pos: [960, 540, 0] });
      const tile = stage.sheet(h('div', { style: { width: '130px', height: '130px', borderRadius: '30px', background: q.fg, color: q.bg, display: 'grid', placeItems: 'center', fontSize: '96px', fontWeight: '700' }, html: String(q.n) }), { w: 130, h: 130, space: 'screen', pos: [1755, 150, 0] });
      const nm = type(`الوكيل ${q.n}`, { size: 92, color: q.fg }); const name = stage.sheet(nm.el, { w: nm.w, h: nm.h, space: 'screen', pos: [1655 - nm.w / 2, 150, 0] });
      const size = i === 2 ? 215 : 260; const ms = q.lines.map((l) => type(l, { size, weight: 700, color: q.bg })); const bw = Math.max(...ms.map((m) => m.w)) + 240; const bh = size * 2.3 + 150;
      const bub = stage.sheet(h('div', { style: { width: `${bw}px`, height: `${bh}px`, background: q.fg, borderRadius: '150px 150px 30px 150px' } }), { w: bw, h: bh, space: 'screen', pos: [960, 610, 0] });
      const ls = ms.map((m, j) => stage.sheet(m.el, { w: m.w, h: m.h, space: 'screen', pos: [960 + bw / 2 - 120 - m.w / 2, 610 + (j - 0.5) * size * 1.12, 0] })); cue(q.t, 'pop', 0.8, 0.5); cue(q.t, 'stamp', 0.5, 0.5);
      return { q, all: [bg, tile, name, bub, ...ls], bub, ls, bw, bh, end: ends[i], size }; });
    return (t) => { for (const c of cards) { const on = t >= c.q.t && t < c.end; for (const s of c.all) { s.visible = s.visible && on; } if (!on) { continue; } const s = 0.82 + 0.18 * pop(t, c.q.t, 7, 0.42); const push = 1 + 0.05 * (t - c.q.t);
        c.bub.set({ scale: s * push, rot: [0, 0, -2 * (1 - Math.min(1, pop(t, c.q.t, 7, 0.5)))] }); c.ls.forEach((l, j) => { const dx = c.bw / 2 - 120 - l.w / 2; const dy = (j - 0.5) * c.size * 1.12; l.set({ pos: [960 + dx * s * push, 610 + dy * s * push, 0], scale: s * push }); }); } };
  });

  // ================================================================ shot 5: "You were supposed to be the engineer."
  const flyPaper = (p, t, camZ) => { const u = clamp((t - p.t0) / (p.land - p.t0)); const e = 0.2 * u + 0.8 * E.io3(u); const rr = t > p.land ? ring(t - p.land, 5, 9) : 0; return { pos: [lerp(p.from[0], p.to[0], e), lerp(p.from[1], p.to[1], e), lerp(camZ - 260, p.to[2], e) - 40 * rr], rot: [p.r0[0] * (1 - e), p.r0[1] * (1 - e), lerp(p.r0[2], p.rz, e) + 2 * rr], on: t >= p.t0 }; };
  scene([10.5, 12.8], () => {
    const X = (x) => x - 960; const Y = (y) => y - 540;
    const l1 = words(stage, 'المفروض أنك أنت', { size: 150, color: W, weight: 650, x: X(960), y: Y(250), times: TE, space: 'world', rtl: true });
    let m = type('المهندس.', { size: 400, weight: 700, color: W }); const sz = Math.min(400, (400 * 1700) / m.w); m = type('المهندس.', { size: sz, weight: 750, color: W }); const eng = stage.sheet(m.el, { w: m.w, h: m.h, pos: [0, Y(650), 0] }); cue(11.78, 'impact', 0.9, 0.5);
    const r = rng(9); const LT = [12.36, 12.47, 12.56, 12.63, 12.69, 12.73, 12.76, 12.79]; const camZ = (50 / 36) * 1920;
    const ps = LT.map((land, i) => { const p = paper(i * 2 + (i % 2), r); const side = i % 2 ? 1 : -1; const to = [side * (120 + r() * 520) * (i < 2 ? 1 : 0.8), Y(650) + (r() - 0.5) * 300, 20 + i * 12]; const s = stage.sheet(p.el, { w: p.w, h: p.h }); cue(land - 0.15, 'flyby', 0.5, 0.5 + side * 0.3, { dur: 0.3 }); cue(land, 'land', 0.6, 0.5 + side * 0.2);
      return { s, land, t0: land - 0.36, to, from: [side * (900 + r() * 500), (r() - 0.5) * 900, 0], r0: [(r() - 0.5) * 120, side * (40 + r() * 50), side * 50], rz: (r() - 0.5) * 30 }; });
    return (t) => { cam.lens = 50; cam.aperture = 0; cam.shake = 4; const k = 1 - 0.035 * prog(t, 10.5, 2.3); applyShot(stage, [0, 30 * ring(t - 11.78, 9, 9), 0, 1920 * k, 0, 0, 0]);
      wordsAct(l1, t); const s = slam(t, 11.78, { from: 2.2, dur: 0.09, amp: 0.05 }); eng.set({ scale: Math.max(0.001, s), visible: eng.visible && s > 0 });
      for (const p of ps) { const q = flyPaper(p, t, camZ * k); p.s.set({ pos: q.pos, rot: q.rot, visible: p.s.visible && q.on }); } };
  });

  // ================================================================ shots 7 to 9: the clipboard, the storm, the stop
  const FREEZE = 19.2;
  scene([15.1, 21.1], (mine) => {
    const BW = 1700; const BH = 1960; const board = stage.sheet(box(BW, BH, W, 70), { w: BW, h: BH, pos: [0, 0, 0] });
    const youM = type('أنت', { size: 560, weight: 700, color: K }); const you = stage.sheet(youM.el, { w: youM.w, h: youM.h, pos: [0, -170, 6] });
    const r = rng(77); const fan = Array.from({ length: 7 }, (_, i) => stage.sheet(noteEl(1000), { w: 1000, h: 400, pos: [(i % 3 - 1) * 150 + (r() - 0.5) * 80, 330 + i * 62, 12 + i * 8], rot: [0, 0, (r() - 0.5) * 18] }));
    const clip = stage.sheet(clipEl(900), { w: 900, h: 464, pos: [0, -BH / 2 + 120, 90] }); cue(16.12, 'stamp', 0.9, 0.5); cue(16.56, 'impact', 1, 0.5); cue(16.56, 'lock', 0.9, 0.5); cue(15.6, 'whoosh', 0.5, 0.5, { dur: 0.8 });
    const cs = shots([{ t: 15.1, c: [0, 560, 0], wide: 1750 }, { t: 16.05, c: [0, 0, 0], wide: 3550, w: 0.95, ease: E.io3, push: 0.012 }, { t: FREEZE, c: [0, 60, 0], wide: 2750, w: 2.0, ease: E.io2 }]);
    const N = 46; const storm = Array.from({ length: N + 7 }, (_, i) => { const land = i < N ? 17.2 + 1.98 * (i / (N - 1)) ** 0.62 : FREEZE + 0.07 + (i - N) * 0.055; const p = paper(i + 3, r); const a = r() * Math.PI * 2; const side = Math.cos(a) > 0 ? 1 : -1;
      const to = [(r() - 0.5) * 3000, (r() - 0.5) * 1900, 110 + i * 11]; const s = stage.sheet(p.el, { w: p.w, h: p.h }); if (i % 3 === 0 && land < FREEZE) { cue(land - 0.16, 'flyby', 0.45 + (i / N) * 0.4, 0.5 + side * 0.35, { dur: 0.3 }); } if (i % 2 === 0 && land < FREEZE) { cue(land, 'land', 0.4 + (i / N) * 0.4, clamp(0.5 + to[0] / 3200)); }
      return { s, land, t0: land - 0.4, to, from: [Math.cos(a) * (1500 + r() * 900), Math.sin(a) * (1000 + r() * 600), 0], r0: [(r() - 0.5) * 150, side * (30 + r() * 70), (r() - 0.5) * 120], rz: (r() - 0.5) * 44 }; });
    const soM = type('إذن.', { size: 330, weight: 700, color: K }); const so = stage.sheet(h('div', { style: { width: '1000px', height: '620px', background: WH, borderRadius: '16px', display: 'grid', placeItems: 'center', boxShadow: '26px 32px 0 rgba(0,0,0,.3)' } }, soM.el), { w: 1000, h: 620, order: 3000 });
    return (t) => { const tf = Math.min(t, FREEZE); const v = cs(tf); cam.lens = 50; cam.aperture = 0; cam.shake = t < FREEZE - 0.05 ? 7 + 8 * prog(t, 17.2, 2) : 0; cam.t = tf; applyShot(stage, v);
      const kick = 90 * ring(tf - 16.56, 8, 7); cam.pos = [cam.pos[0], cam.pos[1] + kick, cam.pos[2]]; cam.target = [0, cam.target[1] + kick, 0]; const camZ = cam.pos[2];
      const ys = slam(tf, 16.12, { from: 2, dur: 0.08 }); you.set({ scale: Math.max(0.001, ys), visible: you.visible && ys > 0, rot: [0, 0, -3] });
      const cu = clamp((tf - 16.26) / 0.3); clip.set({ pos: [0, -BH / 2 + 120 - 900 * (1 - E.in3(cu)), 90 + 2600 * (1 - E.in3(cu)) - 50 * ring(tf - 16.56, 6, 8)], rot: [0, 0, 14 * (1 - E.in3(cu))], visible: clip.visible && tf > 16.26 });
      for (const p of storm) { const q = flyPaper(p, tf, camZ); p.s.set({ pos: q.pos, rot: q.rot, visible: p.s.visible && q.on }); }
      // the one thing that still moves
      const u = prog(t, 19.3, 1.55, E.out2); so.set({ pos: [330 + 150 * Math.sin((t - 19.4) * 1.9), -1500 + 1720 * u, 1150], rot: [20 * Math.cos((t - 19.4) * 2.3) * (1 - 0.6 * u), 16 * Math.sin((t - 19.4) * 1.9), 7 * Math.sin((t - 19.4) * 1.9 + 0.6) - 3], visible: so.visible && t > 19.3 });
      // "Hand": the whole picture is pressed flat into one line
      if (t >= 21.0) { const k = 1 - 0.996 * prog(t, 21.0, 0.085, E.in2); const cy = cam.target[1]; for (const s of mine) { if (s.parent || s.space === 'screen') { continue; } const sc = Array.isArray(s.scale) ? s.scale : [s.scale, s.scale]; s.set({ pos: [s.pos[0], cy + (s.pos[1] - cy) * k, s.pos[2]], scale: [sc[0], sc[1] * k], rot: [s.rot[0] * k, s.rot[1], s.rot[2] * k] }); } }
    };
  });
};
