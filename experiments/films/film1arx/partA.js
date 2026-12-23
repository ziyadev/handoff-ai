// Part A (0 to 21.1 s): ink world. A flat wall of five invented agent tools, one cursor carrying the same orange bug note
// between them, then the one 3D set piece: the paper storm on the clipboard. Everything hard-edged, no blur.
import { clamp, E, h, lerp, mix, prog, ring, rng } from '../studio/studio.js';
import { opening } from './partA1.js';
import { applyShot, box, cursorEl, hand, K, O, W, WH, shots, slam, pop, type, words, wordsAct } from './lib.js';

const DARK = '#282724'; const MUTE = '#8C887F'; const HARD = '18px 22px 0 rgba(0,0,0,.26)';
const PW = 1160; const PH = 3340; const PX = (i) => (i - 2) * 1200; const AF = 'font-family:HAr,Geist,sans-serif;direction:rtl;letter-spacing:0;line-height:1.5'; const LY = (ly) => ly - PH / 2; const LX = (lx) => lx - PW / 2;
const STY = [{ kind: 'chat', bg: WH, fg: K }, { kind: 'terminal', bg: DARK, fg: W }, { kind: 'editor', bg: W, fg: K }, { kind: 'logs', bg: DARK, fg: W }, { kind: 'tickets', bg: WH, fg: K }];
const mono = "font-family:'Geist Mono',monospace;letter-spacing:-0.03em";
const zone = (i) => {
  if (i === 0) { return `<div style="position:absolute;left:70px;top:0;background:#EEEBE5;border-radius:60px 60px 60px 14px;padding:38px 54px 44px;font-size:70px;line-height:1.14;font-weight:500;letter-spacing:-.02em">Hi! What are we<br>fixing today?</div><div style="position:absolute;left:70px;top:880px;background:#EEEBE5;border-radius:60px;padding:46px 54px;display:flex;gap:24px">${[0, 1, 2].map(() => `<i style="display:block;width:28px;height:28px;border-radius:50%;background:${MUTE}"></i>`).join('')}</div>`; }
  if (i === 1) { return `<div style="position:absolute;left:76px;top:0;${mono};font-size:62px;line-height:1.55;font-weight:450;color:rgba(245,243,239,.55);white-space:pre">$ agent start\nready in 0.4s\n\n\n\n\n\n\n\n> describe the task\n> <span style="background:${W};color:${DARK}"> </span></div>`; }
  if (i === 2) { const code = ['export function', '  Checkout() {', '  const cart =', '    useCart();', '  const pay =', '    usePay(cart);', '', '  return (', '    <Page>', '      <Summary />', '      <PayButton />']; return `<div style="position:absolute;left:0;top:-10px;width:${PW}px;height:104px;border-bottom:5px solid rgba(28,27,25,.12);border-top:5px solid rgba(28,27,25,.12)"><div style="position:absolute;left:70px;top:0;height:99px;display:flex;align-items:center;${mono};font-size:52px;font-weight:550;border-bottom:8px solid ${K};padding:0 8px">checkout.tsx</div></div><div style="position:absolute;left:0;top:130px;${mono};font-size:56px;line-height:80px;font-weight:450;white-space:pre">${code.map((l, n) => `<div><span style="display:inline-block;width:150px;text-align:right;color:rgba(28,27,25,.28);padding-right:40px">${n + 14}</span><span style="color:rgba(28,27,25,.5)">${l.replace(/</g, '&lt;')}</span></div>`).join('')}</div>`; }
  if (i === 3) { const rows = ['12:04:11 GET  /cart', '12:04:12 200  41ms', '12:04:15 POST /pay', '12:04:15 200  88ms', '12:04:19 GET  /cart', '12:04:19 200  39ms', '12:04:23 tap  ignored', '12:04:24 tap  ignored', '12:04:26 GET  /cart', '12:04:26 200  40ms', '12:04:31 tap  ignored', '12:04:33 idle']; return `<div style="position:absolute;left:0;top:0;width:${PW}px;${mono};font-size:54px;line-height:84px;font-weight:450;white-space:pre">${rows.map((l, n) => `<div style="padding-left:76px;color:rgba(245,243,239,${l.includes('tap') ? 0.75 : 0.42});background:${n % 2 ? 'rgba(245,243,239,.045)' : 'none'}">${l}</div>`).join('')}</div>`; }
  const f = (label, top, lines) => `<div style="position:absolute;left:76px;top:${top}px;font-size:52px;font-weight:600;color:${MUTE};letter-spacing:.04em;text-transform:uppercase">${label}</div>${Array.from({ length: lines }, (_, n) => `<div style="position:absolute;left:76px;top:${top + 150 + n * 110}px;width:1008px;height:5px;background:rgba(28,27,25,.14)"></div>`).join('')}`;
  return `<div style="position:absolute;left:76px;top:-10px;font-size:92px;font-weight:650;letter-spacing:-.04em">New ticket</div>${f('Title', 170, 1)}${f('Steps to reproduce', 420, 3)}${f('Assignee', 880, 0)}<div style="position:absolute;left:520px;top:858px;border:5px solid rgba(28,27,25,.2);border-radius:60px;padding:14px 44px 18px;font-size:60px;font-weight:550">Agent 5</div>`;
};
const panelEl = (i) => { const s = STY[i]; const dark = s.bg === DARK; const fa = dark ? 'rgba(245,243,239,' : 'rgba(28,27,25,';
  return h('div', { style: { width: `${PW}px`, height: `${PH}px`, background: s.bg, color: s.fg, position: 'relative', overflow: 'hidden', borderRadius: '44px', boxShadow: dark ? 'inset 0 0 0 6px rgba(245,243,239,.2)' : 'none' }, html:
    `<div style="position:absolute;left:66px;top:70px;font-size:1000px;font-weight:700;line-height:.8;letter-spacing:-.06em">${i + 1}</div>
     <div style="position:absolute;left:84px;top:960px;font-size:176px;font-weight:650;letter-spacing:-.045em;line-height:1">Agent ${i + 1}</div>
     <div style="position:absolute;left:92px;top:1170px;${mono};font-size:84px;font-weight:500;color:${fa}.45)">${s.kind}</div>
     <div style="position:absolute;left:0;top:1900px;width:${PW}px;height:1020px">${zone(i)}</div>
     <div style="position:absolute;left:70px;top:3030px;width:1020px;height:220px;border:7px solid ${fa}.22);border-radius:${[110, 16, 16, 16, 40][i]}px;display:flex;align-items:center;padding-left:64px;font-size:88px;font-weight:500;color:${fa}.4);${i % 2 ? mono : ''}">${['Describe the bug', '> describe the bug', 'Ask about this file', '> filter', 'Describe the bug'][i]}</div>` }); };
export const noteEl = (w = 1000) => h('div', { style: { width: `${w}px`, height: `${w * 0.4}px`, background: O, borderRadius: `${w * 0.018}px`, color: WH, position: 'relative', boxShadow: HARD }, html: `<div style="position:absolute;right:${w * 0.056}px;top:${w * 0.026}px;font-size:${w * 0.044}px;font-weight:600;opacity:.8;${AF}">بلاغ خلل</div><div style="position:absolute;right:${w * 0.056}px;top:${w * 0.1}px;font-size:${w * 0.084}px;font-weight:650;white-space:nowrap;${AF};line-height:1.42">زر الدفع لا يعمل<br>على هاتفي.</div>` });
const stripEl = (word, bg, fg, max = 1040) => { let size = 250; let m = type(word, { size, weight: 750, color: fg }); if (m.w + 110 > max) { size = (250 * (max - 110)) / m.w; m = type(word, { size, weight: 750, color: fg }); } const w = m.w + 110; const hh = size * 1.22; m.el.style.lineHeight = `${hh * 0.96}px`; m.el.style.height = `${hh}px`; return { el: h('div', { style: { width: `${w}px`, height: `${hh}px`, background: bg, borderRadius: '14px', display: 'flex', justifyContent: 'center', boxShadow: HARD } }, m.el), w, h: hh }; };
/** loose paper for the pile: orange notes, white and ink word sheets, logs, questions */
const PAPERS = ['note', 'نفس الخلل.', 'note', 'الصق.', 'ask:أي زر بالضبط؟', 'note', 'انسخ.', 'log', 'مرة ثانية.', 'note', 'ask:سجلّ الأخطاء؟', 'نفس الخلل.', 'note', 'الصق.', 'ask:ماذا قال الآخرون؟'];
const paper = (i, r) => { const k = PAPERS[i % PAPERS.length]; const dark = (i * 7) % 5 === 1;
  if (k === 'note') { const w = 860 + Math.floor(r() * 3) * 90; return { el: noteEl(w), w, h: w * 0.4 }; }
  if (k === 'log') { const el = h('div', { style: { width: '900px', height: '560px', background: DARK, borderRadius: '16px', boxShadow: `${HARD}, inset 0 0 0 5px rgba(245,243,239,.25)`, padding: '44px 56px', boxSizing: 'border-box' }, html: `<div style="${mono};font-size:58px;line-height:1.5;color:${W};white-space:pre">12:04:23 tap ignored\n12:04:24 tap ignored\n12:04:31 tap ignored\n<span style="opacity:.5;${AF};font-size:54px">(أُلصق 5 مرات)</span></div>` }); return { el, w: 900, h: 560 }; }
  if (k.startsWith('ask:')) { const m = type(k.slice(4), { size: 120, weight: 650, color: K }); const w = m.w + 150; const el = h('div', { style: { width: `${w}px`, height: '300px', background: WH, borderRadius: '150px 150px 24px 150px', display: 'grid', placeItems: 'center', boxShadow: HARD } }, m.el); return { el, w, h: 300 }; }
  const m = type(k, { size: 230, weight: 750, color: dark ? W : K }); const w = m.w + 170; const el = h('div', { style: { width: `${w}px`, height: '430px', background: dark ? K : WH, borderRadius: '16px', display: 'grid', placeItems: 'center', boxShadow: dark ? `${HARD}, inset 0 0 0 6px ${W}` : HARD } }, m.el); return { el, w, h: 430 };
};
const clipSvg = (w, col = K, loop = W) => `<svg viewBox="0 0 640 330" width="${w}" height="${(w * 330) / 640}" style="display:block;overflow:visible"><path d="M236 118 V84 a84 84 0 0 1 168 0 V118" fill="none" stroke="${loop}" stroke-width="34"/><rect x="92" y="104" width="456" height="70" rx="20" fill="${col}"/><path d="M0 330 L60 160 H580 L640 330 Z" fill="${col}"/><rect x="60" y="270" width="520" height="16" rx="8" fill="rgba(245,243,239,.28)"/></svg>`;
export const clipEl = (w, col, loop) => h('div', { html: clipSvg(w, col, loop) });

export const partA = (stage, { scene }) => { const TE = [10.5, 11.16, 11.64]; const TEN = 11.96;
  const cam = stage.camera; const cue = stage.cue;
  // ================================================================ shots 1 to 4 and 6: the five characters (partA1.js)
  opening(stage, scene);

  // ================================================================ shot 5: "You were supposed to be the engineer."
  const flyPaper = (p, t, camZ) => { const u = clamp((t - p.t0) / (p.land - p.t0)); const e = 0.2 * u + 0.8 * E.io3(u); const rr = t > p.land ? ring(t - p.land, 5, 9) : 0; return { pos: [lerp(p.from[0], p.to[0], e), lerp(p.from[1], p.to[1], e), lerp(camZ - 260, p.to[2], e) - 40 * rr], rot: [p.r0[0] * (1 - e), p.r0[1] * (1 - e), lerp(p.r0[2], p.rz, e) + 2 * rr], on: t >= p.t0 }; };
  scene([10.5, 12.8], () => {
    const X = (x) => x - 960; const Y = (y) => y - 540;
    const l1 = words(stage, 'المفروض أنك أنت', { size: 150, color: W, weight: 650, x: X(960), y: Y(250), times: TE, space: 'world', rtl: true });
    let m = type('المهندس.', { size: 400, weight: 700, color: W }); const sz = Math.min(400, (400 * 1700) / m.w); m = type('المهندس.', { size: sz, weight: 750, color: W }); const eng = stage.sheet(m.el, { w: m.w, h: m.h, pos: [0, Y(650), 0] }); cue(TEN, 'impact', 0.9, 0.5);
    const r = rng(9); const LT = [12.48, 12.57, 12.64, 12.69, 12.73, 12.76, 12.78, 12.8]; const camZ = (50 / 36) * 1920;
    const ps = LT.map((land, i) => { const p = paper(i * 2 + (i % 2), r); const side = i % 2 ? 1 : -1; const to = [side * (120 + r() * 520) * (i < 2 ? 1 : 0.8), Y(650) + (r() - 0.5) * 300, 20 + i * 12]; const s = stage.sheet(p.el, { w: p.w, h: p.h }); cue(land - 0.15, 'flyby', 0.5, 0.5 + side * 0.3, { dur: 0.3 }); cue(land, 'land', 0.6, 0.5 + side * 0.2);
      return { s, land, t0: land - 0.36, to, from: [side * (900 + r() * 500), (r() - 0.5) * 900, 0], r0: [(r() - 0.5) * 120, side * (40 + r() * 50), side * 50], rz: (r() - 0.5) * 30 }; });
    return (t) => { cam.lens = 50; cam.aperture = 0; cam.shake = 4; const k = 1 - 0.035 * prog(t, 10.5, 2.3); applyShot(stage, [0, 30 * ring(t - TEN, 9, 9), 0, 1920 * k, 0, 0, 0]);
      wordsAct(l1, t); const s = slam(t, TEN, { from: 2.2, dur: 0.09, amp: 0.05 }); eng.set({ scale: Math.max(0.001, s), visible: eng.visible && s > 0 });
      for (const p of ps) { const q = flyPaper(p, t, camZ * k); p.s.set({ pos: q.pos, rot: q.rot, visible: p.s.visible && q.on }); } };
  });

  // ================================================================ shots 7 to 9: the clipboard, the storm, the stop
  const FREEZE = 19.2;
  scene([15.1, 21.1], (mine) => {
    const BW = 1700; const BH = 1960; const board = stage.sheet(box(BW, BH, W, 70), { w: BW, h: BH, pos: [0, 0, 0] });
    const youM = type('أنت', { size: 560, weight: 700, color: K }); const you = stage.sheet(youM.el, { w: youM.w, h: youM.h, pos: [0, -170, 6] });
    const r = rng(77); const fan = Array.from({ length: 7 }, (_, i) => stage.sheet(noteEl(1000), { w: 1000, h: 400, pos: [(i % 3 - 1) * 150 + (r() - 0.5) * 80, 330 + i * 62, 12 + i * 8], rot: [0, 0, (r() - 0.5) * 18] }));
    const clip = stage.sheet(clipEl(900), { w: 900, h: 464, pos: [0, -BH / 2 + 120, 90] }); cue(15.92, 'stamp', 0.9, 0.5); cue(16.56, 'impact', 1, 0.5); cue(16.56, 'lock', 0.9, 0.5); cue(15.6, 'whoosh', 0.5, 0.5, { dur: 0.8 });
    const cs = shots([{ t: 15.1, c: [0, 560, 0], wide: 1750 }, { t: 16.05, c: [0, 0, 0], wide: 3550, w: 0.95, ease: E.io3, push: 0.012 }, { t: FREEZE, c: [0, 60, 0], wide: 2750, w: 2.0, ease: E.io2 }]);
    const N = 46; const storm = Array.from({ length: N + 7 }, (_, i) => { const land = i < N ? 17.2 + 1.98 * (i / (N - 1)) ** 0.62 : FREEZE + 0.07 + (i - N) * 0.055; const p = paper(i + 3, r); const a = r() * Math.PI * 2; const side = Math.cos(a) > 0 ? 1 : -1;
      const to = [(r() - 0.5) * 3000, (r() - 0.5) * 1900, 110 + i * 11]; const s = stage.sheet(p.el, { w: p.w, h: p.h }); if (i % 3 === 0 && land < FREEZE) { cue(land - 0.16, 'flyby', 0.45 + (i / N) * 0.4, 0.5 + side * 0.35, { dur: 0.3 }); } if (i % 2 === 0 && land < FREEZE) { cue(land, 'land', 0.4 + (i / N) * 0.4, clamp(0.5 + to[0] / 3200)); }
      return { s, land, t0: land - 0.4, to, from: [Math.cos(a) * (1500 + r() * 900), Math.sin(a) * (1000 + r() * 600), 0], r0: [(r() - 0.5) * 150, side * (30 + r() * 70), (r() - 0.5) * 120], rz: (r() - 0.5) * 44 }; });
    const soM = type('إذن.', { size: 330, weight: 700, color: K }); const so = stage.sheet(h('div', { style: { width: '1000px', height: '620px', background: WH, borderRadius: '16px', display: 'grid', placeItems: 'center', boxShadow: '26px 32px 0 rgba(0,0,0,.3)' } }, soM.el), { w: 1000, h: 620, order: 3000 });
    return (t) => { const tf = Math.min(t, FREEZE); const v = cs(tf); cam.lens = 50; cam.aperture = 0; cam.shake = t < FREEZE - 0.05 ? 7 + 8 * prog(t, 17.2, 2) : 0; cam.t = tf; applyShot(stage, v);
      const kick = 90 * ring(tf - 16.56, 8, 7); cam.pos = [cam.pos[0], cam.pos[1] + kick, cam.pos[2]]; cam.target = [0, cam.target[1] + kick, 0]; const camZ = cam.pos[2];
      const ys = slam(tf, 15.92, { from: 2, dur: 0.08 }); you.set({ scale: Math.max(0.001, ys), visible: you.visible && ys > 0, rot: [0, 0, -3] });
      const cu = clamp((tf - 16.26) / 0.3); clip.set({ pos: [0, -BH / 2 + 120 - 900 * (1 - E.in3(cu)), 90 + 2600 * (1 - E.in3(cu)) - 50 * ring(tf - 16.56, 6, 8)], rot: [0, 0, 14 * (1 - E.in3(cu))], visible: clip.visible && tf > 16.26 });
      for (const p of storm) { const q = flyPaper(p, tf, camZ); p.s.set({ pos: q.pos, rot: q.rot, visible: p.s.visible && q.on }); }
      // the one thing that still moves
      const u = prog(t, 19.3, 1.55, E.out2); so.set({ pos: [330 + 150 * Math.sin((t - 19.4) * 1.9), -1500 + 1720 * u, 1150], rot: [20 * Math.cos((t - 19.4) * 2.3) * (1 - 0.6 * u), 16 * Math.sin((t - 19.4) * 1.9), 7 * Math.sin((t - 19.4) * 1.9 + 0.6) - 3], visible: so.visible && t > 19.3 });
      // "Hand": the whole picture is pressed flat into one line
      if (t >= 21.0) { const k = 1 - 0.996 * prog(t, 21.0, 0.085, E.in2); const cy = cam.target[1]; for (const s of mine) { if (s.parent || s.space === 'screen') { continue; } const sc = Array.isArray(s.scale) ? s.scale : [s.scale, s.scale]; s.set({ pos: [s.pos[0], cy + (s.pos[1] - cy) * k, s.pos[2]], scale: [sc[0], sc[1] * k], rot: [s.rot[0] * k, s.rot[1], s.rot[2] * k] }); } }
    };
  });
};
