// Part B (21 to 53 s): flat colour worlds. Ten whole-screen colour changes, each made by an object in the picture.
import { clamp, E, h, lerp, mix, prog, ring, rng, spring, typist } from '../studio/studio.js';
import { mount, mark } from '../studio/kit.js';
import { flat } from '../studio/flat.js';
import { app, approval, composer } from '../studio/ui.js';
import { box, cursorEl, hand, K, O, W, WH, slam, pop, type, words, wordsAct } from './lib.js';
import { clipEl, noteEl } from './partA.js';

const SENT = 'Checkout button does nothing on my phone.';
export const partB = (stage, { scene }) => {
  const F = flat(stage); const cue = stage.cue; const SW = 1920; const SH = 1080;
  const S = (el, w, hh, p = {}) => stage.sheet(el, { w, h: hh, space: 'screen', ...p });
  const T = (str, o = {}, p = {}) => { const m = type(str, o); const s = S(m.el, m.w, m.h, p); s.tw = m.w; s.th = m.h; return s; };
  const full = (b, fill) => b.put({ x: SW / 2, y: SH / 2, w: SW + 8, h: SH + 8, fill });
  const hide = (s) => { s.visible = false; };
  const cursorOf = (fill, line, size = 110, order = 500) => S(cursorEl(size, fill, line), size, size, { anchor: [6.2 / 32, 3.2 / 32], order });
  const setCur = (s, c, on = true) => s.set({ pos: [c.pos[0], c.pos[1], 0], scale: 1 - 0.16 * c.press, rot: [0, 0, -4 * c.press], visible: s.visible && on });

  // ================================================================ 10. ORANGE: "Hand it off."
  const CARET = { x: 0, y: 0, h: 0 };
  scene([21.0, 23.5], () => {
    const bg = F.box({ order: -10 }); const l1 = words(stage, 'Hand it', { size: 310, color: WH, weight: 750, x: 790, y: 380, align: 'left', times: [21.36, 21.42], order: 10 }); const l2 = words(stage, 'off.', { size: 310, color: WH, weight: 750, x: 790, y: 690, align: 'left', times: [21.48], order: 10 });
    const av = F.av('handoff', { size: 600, ink: K, dab: WH, order: 20 }); av.go('working', 21.45); av.go('thinking', 22.55);
    const caret = F.box({ order: 12 }); CARET.x = l2.x0 + l2.w + 34; CARET.y = 690; CARET.h = 290; cue(21.0, 'impact', 0.9, 0.5); cue(21.3, 'whoosh', 0.7, 0.5, { dur: 0.4 }); cue(21.48, 'stamp', 0.7, 0.6);
    return (t) => { // the crushed line, which opens
      const open = prog(t, 21.27, 0.2, E.out4); const thick = t < 21.16 ? 9 : 9 + 30 * clamp((t - 21.16) / 0.04) - 8 * ring(t - 21.16, 8, 12); const col = t < 21.16 ? WH : O;
      bg.put({ x: SW / 2, y: SH / 2, w: SW + 8, h: lerp(thick, SH + 8, open), fill: col, visible: t >= 21.07 });
      wordsAct(l1, t); wordsAct(l2, t); const s = pop(t, 21.34, 4.5, 0.5); av.s.set({ pos: [410, 545, 0], scale: Math.max(0.001, s), rot: [0, 0, -8 * (1 - Math.min(1, s))], visible: av.s.visible && s > 0 }); av.draw(t);
      const blink = t > 21.75 && ((t - 21.75) % 0.5333 < 0.3 || t > 23.0); caret.put({ x: CARET.x, y: CARET.y, w: 18, h: CARET.h, fill: WH, visible: blink && t < 23.13 }); };
  }, 1000);

  // ================================================================ 11. WHITE: the composer. One sentence. "Say it once."
  const COMP = { field: [0, 0], send: [0, 0], fs: 45, fw: 400, sendR: 50, y1: 700 };
  scene([23.13, 25.95], () => {
    const bg = F.box({ order: -10 }); const host = app(composer({ text: SENT }), { w: 384, zoom: 4.4 }); const comp = mount(stage, host, { space: 'screen', order: 5 }); const el = host.body.firstChild;
    const hr = host.getBoundingClientRect(); const fr = el.field.getBoundingClientRect(); const sr = el.send.getBoundingClientRect(); const cs = getComputedStyle(el.field);
    COMP.field = [fr.left - hr.left - comp.w / 2, fr.top - hr.top - comp.h / 2]; COMP.send = [sr.left + sr.width / 2 - hr.left - comp.w / 2, sr.top + sr.height / 2 - hr.top - comp.h / 2]; COMP.sendR = sr.width / 2; COMP.fs = parseFloat(cs.fontSize) * 4.4; COMP.fw = cs.fontWeight; COMP.lh = parseFloat(cs.lineHeight) * 4.4; COMP.ls = cs.letterSpacing;
    const ty = typist(SENT, { t0: 23.5, t1: 24.9, seed: 5 }); ty.times.forEach((tt, i) => cue(tt, 'key', SENT[i] === ' ' ? 0.8 : 0.5, 0.3 + (0.4 * i) / SENT.length, { char: SENT[i] }));
    const hi = T('Hi Dana, what\u2019s next?', { size: 100, weight: 600, color: K, ls: '-0.03em' }, { order: 6 });
    const say = words(stage, 'Say it once.', { size: 210, color: K, weight: 750, x: 960, y: 190, times: [25.2, 25.44, 25.56], order: 10 });
    const cur = cursorOf(K, WH); const hd = hand([1700, 1250]); const sendAt = [960 + COMP.send[0] + 6, COMP.y1 + COMP.send[1] + 10]; hd.to(25.36, sendAt, 0.62, { bow: 0.18 }); hd.click(25.56); cue(25.56, 'click', 1, 0.8); cue(23.16, 'whoosh', 0.7, 0.6, { dur: 0.35 }); let last = null;
    return (t) => { const up = prog(t, 23.13, 0.07, E.out2); const wide = prog(t, 23.19, 0.24, E.io3); bg.put({ x: lerp(CARET.x, SW / 2, wide), y: lerp(CARET.y, SH / 2, up), w: lerp(18, SW * 2.2, wide), h: lerp(CARET.h, SH + 8, up), fill: WH });
      const n = ty.count(t); const str = SENT.slice(0, n); const car = t < 25.56 && (n < SENT.length ? true : (t - 24.9) % 0.5333 < 0.3); const kx = `${n}|${car}`;
      if (kx !== last) { last = kx; el.field.innerHTML = `${n ? str.replace(/&/g, '&amp;') : '<span style="color:var(--fg-3)">What should get done?</span>'}<span style="display:inline-block;width:1.5px;height:1.15em;background:${car ? '#1d1c1a' : 'transparent'};vertical-align:-0.2em;margin-left:${n ? 1 : -150}px"></span>`; el.send.style.opacity = n ? '1' : '0.35'; }
      const inn = spring(t - 23.3, 3.4, 0.62); const dn = prog(t, 25.02, 0.3, E.io3); const cy = lerp(560, COMP.y1, dn); const pr = hd.press(t);
      comp.set({ pos: [960, cy + 700 * (1 - inn), 0], scale: 1 - 0.012 * pr, visible: comp.visible && t > 23.3 });
      hi.set({ pos: [960 - comp.w / 2 + hi.tw / 2 + 6, cy - comp.h / 2 - 92 + 700 * (1 - inn) - 60 * dn, 0], opacity: 1 - prog(t, 25.02, 0.12), visible: hi.visible && t > 23.3 && t < 25.16 });
      wordsAct(say, t); setCur(cur, hd.at(t), t > 24.7 && t < 25.7); };
  }, 2000);

  // ================================================================ 12. INK: Handoff splits it up; the right agent lands on each piece
  const COLX = [330, 960, 1590]; const AVY = 370; const AVS = 650;
  scene([25.56, 30.6], () => {
    const bg = F.box({ order: -10 }); const sendB = S(h('div', { style: { width: '100px', height: '100px', borderRadius: '50%', background: K, display: 'grid', placeItems: 'center' }, html: `<svg viewBox="0 0 24 24" width="46" height="46"><path d="M12 19.5V5M5.5 11.2 12 4.6l6.5 6.6" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>` }), 100, 100, { order: 400 });
    const CH = ['Checkout button', 'does nothing', 'on my phone.']; const TASK = ['Find<br>the cause.', 'Write<br>the fix.', 'Try to<br>break it.']; const NAME = ['Investigator', 'Fixer', 'QA']; const AG = ['investigator', 'fixer', 'qa']; const LAND = [28.34, 28.9, 29.12];
    const ms = CH.map((c) => type(c, { size: COMP.fs, weight: 600, color: WH, ls: COMP.ls })); const spw = type('a b', { size: COMP.fs, weight: COMP.fw, ls: COMP.ls }).w - type('ab', { size: COMP.fs, weight: COMP.fw, ls: COMP.ls }).w; const total = ms.reduce((a, m) => a + m.w, 0) + 2 * spw;
    let cx = 0; const chunks = ms.map((m, i) => { const s = S(m.el, m.w, m.h, { order: 10 }); const o = { s, off: cx + m.w / 2, w: m.w, i }; cx += m.w + spw; return o; });
    const x0 = 960 + COMP.field[0]; const y0 = COMP.y1 + COMP.field[1] + COMP.lh / 2; const k1 = 1680 / total; const kc = 70 / COMP.fs;
    const tasks = TASK.map((s, i) => T(`<div style="text-align:center">${s}</div>`, { size: 124, weight: 750, color: WH, html: true, lh: 1.0 }, { order: 10, pos: [COLX[i], 850, 0] })); const names = NAME.map((s, i) => T(s, { size: 50, weight: 550, color: 'rgba(245,243,239,.6)', ls: '-0.02em' }, { order: 10, pos: [COLX[i], 700, 0] }));
    const hav = F.av('handoff', { size: 640, ink: W, dab: O, order: 20, dabOn: (t) => t < 26.84 }); hav.go('thinking', 26.4); hav.go('working', 26.7); hav.go('done', 27.0);
    const dots = [0, 1, 2].map(() => F.box({ order: 30 })); const avs = AG.map((a, i) => { const v = F.av(a, { size: AVS, ink: W, dab: O, order: 20, x: 0.2 + i * 0.3 }); v.go('thinking', LAND[i] - 0.1); v.go('working', LAND[i] + 0.42); cue(LAND[i], 'land', 0.8, 0.2 + i * 0.3); return v; });
    cue(25.62, 'whoosh', 0.8, 0.8, { dur: 0.4 }); cue(26.56, 'land', 0.8, 0.5); cue(26.84, 'dab_throw', 0.7, 0.5); cue(26.94, 'stamp', 0.8, 0.5); cue(26.96, 'pop', 0.7, 0.3); cue(27.0, 'pop', 0.7, 0.5); cue(27.04, 'pop', 0.7, 0.7); cue(27.2, 'fold', 0.6, 0.5);
    return (t) => { const up = prog(t, 25.56, 0.26, E.io3); const edge = SH - (SH + 8) * up; bg.put({ x: SW / 2, y: (edge + SH + 8) / 2, w: SW + 8, h: SH + 8 - edge, fill: K });
      const su = prog(t, 25.56, 0.2, E.in2); sendB.set({ pos: [960 + COMP.send[0], COMP.y1 + COMP.send[1] - 1300 * su, 0], scale: COMP.sendR / 50, visible: sendB.visible && t < 25.78 });
      // the sentence: out of the composer, to the middle, struck by the dab, split in three, turned into three jobs
      const mv = prog(t, 25.8, 0.5, E.io3); const hitT = 26.94; const sp = prog(t, hitT, 0.3, E.out3); const flip = prog(t, 27.12, 0.09, E.in2); const kk = lerp(1, k1, mv); const sx0 = lerp(x0, 960 - (total * k1) / 2, mv); const sy = lerp(y0, 640, mv);
      for (const c of chunks) { const k = lerp(kk, kc, sp); const x = lerp(sx0 + c.off * kk, COLX[c.i], sp); const y = lerp(sy, 850, sp) - 70 * Math.sin(Math.PI * sp) * (c.i === 1 ? 0.4 : 1) + (t > hitT ? 26 * ring(t - hitT, 6, 9) : 0);
        c.s.set({ pos: [x, y, 0], scale: [k, k * (1 - flip)], rot: [0, 0, (c.i - 1) * 7 * Math.sin(Math.PI * sp)], visible: c.s.visible && edge < y0 + 30 && flip < 1 }); }
      tasks.forEach((s, i) => { const f = prog(t, 27.21 + i * 0.03, 0.1, E.out3); s.set({ scale: [1, Math.max(0.001, f + 0.12 * ring(t - 27.31 - i * 0.03, 6, 10))], visible: s.visible && f > 0 }); });
      names.forEach((s, i) => { const f = pop(t, LAND[i] + 0.04, 6, 0.6); s.set({ scale: Math.max(0.001, f), visible: s.visible && f > 0 }); });
      const hs = slam(t, 26.56, { from: 1.6, dur: 0.09 }); const out = prog(t, 27.95, 0.24, E.in3); hav.s.set({ pos: [960, 285 - 28 * (1 - clamp((t - 26.47) / 0.09)) * 8 - 700 * out, 0], scale: Math.max(0.001, hs), visible: hav.s.visible && hs > 0 && out < 1 }); hav.draw(t);
      // the dab: falls out of Handoff, hits the sentence, becomes three
      const d0 = hav.pt(50, 50); const fall = prog(t, 26.84, 0.1, E.in2);
      dots.forEach((d, i) => { const spl = prog(t, hitT, 0.34, E.out3); const x = lerp(960, COLX[i], spl); const y = t < hitT ? lerp(d0[1], 600, fall) : lerp(600, AVY + 40, spl) - 90 * Math.sin(Math.PI * spl); const r = t < hitT ? 50 : lerp(50, 46, spl) + 8 * ring(t - hitT, 7, 9) + 5 * Math.sin((t - hitT) * 9 + i) * spl;
        d.put({ x, y, w: r * 2, h: r * 2, r, fill: O, visible: t >= 26.84 && (t >= hitT || i === 1) && t < LAND[i] }); });
      avs.forEach((v, i) => { const u = clamp((t - (LAND[i] - 0.2)) / 0.2); const sq = t > LAND[i] ? ring(t - LAND[i], 5.5, 8) : 0; v.s.set({ pos: [COLX[i], AVY - 900 * (1 - E.in2(u)) + 20 * sq, 0], scale: [1 + 0.1 * sq, 1 - 0.14 * sq], rot: [0, 0, (i - 1) * 10 * (1 - u)], visible: v.s.visible && t > LAND[i] - 0.2 }); v.draw(t); }); };
  }, 3000);

  // ================================================================ 13. WHITE: Investigator finds the cause
  const CODE = ['.cookie-bar {', '  position: fixed;', '  bottom: 0;', '  z-index: 50;', '}']; const CX = 860; const CY0 = 190; const CLH = 128; const CFS = 80; const HITY = CY0 + 2 * CLH; const HK = 1.45; const BAR = { l: CX - 380, w: 1930 - (CX - 380), h: 172 };
  scene([30.14, 32.2], () => {
    const bg = F.box({ order: -10 }); const iv = F.av('investigator', { size: 640, ink: K, dab: O, order: 30 }); iv.a.film.go('working', 28.0);
    const lines = CODE.map((l, i) => { const n = T(String(41 + i), { size: CFS, mono: true, weight: 450, color: 'rgba(28,27,25,.3)' }, { order: 10 }); const c = T(l.replace(/ /g, '\u00a0'), { size: CFS, mono: true, weight: 500, color: K }, { order: 12 }); return { n, c }; });
    const hitW = T('\u00a0\u00a0bottom:\u00a00;', { size: CFS, mono: true, weight: 600, color: WH }, { order: 13 }); const bar = F.box({ order: 11 });
    const hl = words(stage, 'Finds the cause.', { size: 190, color: K, weight: 750, x: 110, y: 930, align: 'left', times: [30.46, 30.78, 30.96], order: 10 }); cue(30.2, 'whoosh', 0.7, 0.2, { dur: 0.35 }); cue(30.5, 'lens', 0.7, 0.4, { dur: 0.5 }); cue(30.96, 'stamp', 0.9, 0.6); cue(30.96, 'tick', 0.9, 0.6);
    return (t) => { const g = prog(t, 30.2, 0.24, E.io3); const g0 = prog(t, 30.14, 0.06, E.out2); const l = lerp(COLX[0] - 300 * g0, -4, g); const r = lerp(COLX[0] + 300 * g0, SW + 4, g); bg.put({ x: (l + r) / 2, y: SH / 2, w: r - l, h: SH + 8, fill: W });
      const mv = prog(t, 30.26, 0.34, E.io3); const sweep = prog(t, 30.56, 0.4, E.io3); const k = lerp(AVS / 640, 1, mv); const d = iv.a.pose(t).d?.[0] ?? { x: 50, y: 50 };
      const tx = CX - 380 - (d.x - 50) * (640 / 116); const tyy = HITY - (d.y - 50) * (640 / 116); const a = [lerp(COLX[0], 400, mv), lerp(AVY, 500, mv)]; const mid = [lerp(a[0], tx, sweep), lerp(a[1], tyy, sweep) - 150 * Math.sin(Math.PI * sweep)];
      iv.s.set({ pos: [mid[0], mid[1] + (t > 30.96 ? 14 * ring(t - 30.96, 6, 9) : 0), 0], scale: k, rot: [0, 0, -10 * Math.sin(Math.PI * sweep)] }); iv.draw(t);
      const hit = t >= 30.96; lines.forEach((ln, i) => { const u = prog(t, 30.3 + i * 0.035, 0.14, E.out3); const y = CY0 + i * CLH + (hit ? Math.sign(i - 2) * 36 * prog(t, 30.96, 0.1, E.out3) : 0); ln.n.set({ pos: [CX - 40 - ln.n.tw / 2 + 80 * (1 - u), y, 0], visible: ln.n.visible && u > 0 && !(hit && i === 2) }); ln.c.set({ pos: [CX + 40 + ln.c.tw / 2 + 160 * (1 - u), y, 0], visible: ln.c.visible && u > 0 && !(hit && i === 2), opacity: hit && i !== 2 ? 0.32 : 1 }); });
      const bw = prog(t, 30.96, 0.1, E.out3); bar.put({ x: BAR.l + (BAR.w * bw) / 2, y: HITY, w: BAR.w * bw, h: BAR.h + 18 * ring(t - 30.96, 7, 10), fill: O, visible: hit }); hitW.set({ pos: [CX + 40 + (hitW.tw * HK) / 2, HITY, 0], scale: HK * (1 + 0.1 * Math.exp(-(t - 30.96) * 22)), visible: hitW.visible && hit });
      wordsAct(hl, t); };
  }, 4000);

  // ================================================================ 14. ORANGE: Fixer writes the fix
  scene([31.94, 33.75], () => {
    const bg = F.box({ order: -10 }); const sz = 150; const old = T('bottom:\u00a00;', { size: sz, mono: true, weight: 600, color: WH }, { order: 10 }); const neu = F.text('top: 0;', { size: sz, mono: true, weight: 600, col: WH, order: 10, anchor: [0, 0.5] });
    const minus = T('\u2212', { size: sz, mono: true, weight: 600, color: 'rgba(255,255,255,.6)' }, { order: 10 }); const plus = T('+', { size: sz, mono: true, weight: 600, color: WH }, { order: 10 }); const strike = F.box({ order: 12 }); const caret = F.box({ order: 12 });
    const fx = F.av('fixer', { size: 720, ink: K, dab: WH, order: 20 }); fx.a.film.go('working', 30.0); const ty = typist('top: 0;', { t0: 32.14, t1: 32.42, seed: 3 }); ty.times.forEach((tt, i) => cue(tt, 'key', 0.6, 0.3, { char: 'top: 0;'[i] }));
    const tick = S(h('div', { html: `<svg viewBox="0 0 24 24" width="150" height="150" style="display:block;overflow:visible"><path d="M3.5 12.8 9.4 18.6 20.6 5.6" fill="none" stroke="#fff" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/></svg>` }), 150, 150, { order: 12 });
    const hl = words(stage, 'Writes the fix.', { size: 190, color: WH, weight: 750, x: 110, y: 930, align: 'left', times: [32.04, 32.32, 32.48], order: 10 }); cue(31.96, 'whoosh', 0.7, 0.5, { dur: 0.3 }); cue(32.05, 'wrench', 0.7, 0.75, { dur: 0.4 }); cue(32.48, 'tick', 1, 0.4); cue(32.48, 'stamp', 0.7, 0.4); cue(33.26, 'wrench', 0.9, 0.7, { dur: 0.5 });
    const LX = 290; const Y1 = 290; const Y2 = 510; const ow0 = (old.tw * CFS * HK) / sz;
    return (t) => { const g = prog(t, 31.92, 0.13, E.io2); const x0 = BAR.l + BAR.w / 2; bg.put({ x: lerp(x0, SW / 2, g), y: lerp(HITY, SH / 2, g), w: lerp(BAR.w, SW + 8, g), h: lerp(BAR.h, SH + 8, g), fill: O });
      const mv = prog(t, 31.97, 0.26, E.io3); const k = lerp((CFS * HK) / sz, 1, mv); const sx = CX + 40 + 2 * CFS * 0.6 * HK + ow0 / 2; old.set({ pos: [lerp(sx, LX + old.tw / 2, mv), lerp(HITY, Y1, mv), 0], scale: k, opacity: t > 32.2 ? 0.6 : 1 });
      const sw = prog(t, 32.04, 0.14, E.out3); strike.put({ x: LX - 20 + ((old.tw + 40) * sw) / 2, y: Y1 + 6, w: (old.tw + 40) * sw, h: 12, fill: WH, visible: sw > 0 }); const pm = pop(t, 32.06, 6, 0.6); minus.set({ pos: [LX - 110, Y1, 0], scale: Math.max(0.001, pm), visible: minus.visible && pm > 0 }); const pp = pop(t, 32.12, 6, 0.6); plus.set({ pos: [LX - 110, Y2, 0], scale: Math.max(0.001, pp), visible: plus.visible && pp > 0 });
      const n = ty.count(t); neu.type(n); neu.set({ pos: [LX, Y2, 0], visible: neu.visible && n > 0 }); caret.put({ x: LX + neu.xAt(n) + 14, y: Y2, w: 12, h: sz * 1.05, fill: WH, visible: t > 32.1 && t < 32.48 });
      const ts = slam(t, 32.48, { from: 2, dur: 0.07, amp: 0.08 }); tick.set({ pos: [LX + neu.cw + 150, Y2 - 6, 0], scale: Math.max(0.001, ts), visible: tick.visible && ts > 0 });
      const fs = slam(t, 32.02, { from: 1.5, dur: 0.08 }); const turn = prog(t, 33.24, 0.3, E.io3); fx.s.set({ pos: [1500, 450, 0], scale: Math.max(0.001, fs), rot: [0, 0, -90 * turn + 8 * ring(t - 32.48, 4, 6)], visible: fx.s.visible && fs > 0 }); fx.draw(t); wordsAct(hl, t); };
  }, 5000);

  // ================================================================ 15. INK: QA tries to break it
  scene([33.3, 35.1], () => {
    const bg = F.box({ order: -10 }); const qa = F.av('qa', { size: 700, ink: W, dab: O, order: 20 }); qa.a.film.go('working', 31.0); const PR = [33.58, 33.82, 34.02];
    const btn = F.box({ order: 10 }); const bl = T('Checkout', { size: 96, weight: 650, color: WH, ls: '-0.03em' }, { order: 11 });
    const l1 = words(stage, 'Tries to', { size: 190, color: W, weight: 750, x: 1010, y: 230, align: 'left', times: [33.58, 33.82], order: 10 }); const l2 = words(stage, 'break it.', { size: 190, color: W, weight: 750, x: 1010, y: 430, align: 'left', times: [34.02, 34.2], order: 10 });
    const ticks = PR.map(() => S(h('div', { html: `<svg viewBox="0 0 24 24" width="120" height="120" style="display:block;overflow:visible"><path d="M3.5 12.8 9.4 18.6 20.6 5.6" fill="none" stroke="${W}" stroke-width="3.8" stroke-linecap="round" stroke-linejoin="round"/></svg>` }), 120, 120, { order: 10 })); const cant = T('Can\u2019t.', { size: 190, weight: 750, color: O }, { order: 10 });
    PR.forEach((p, i) => { cue(p, 'press', 0.7 + i * 0.15, 0.3); cue(p + 0.05, 'tick', 0.6, 0.6 + i * 0.05); }); cue(34.5, 'stamp', 0.9, 0.7); cue(33.36, 'whoosh', 0.8, 0.3, { dur: 0.35 }); cue(34.88, 'press', 1, 0.5); cue(34.98, 'impact', 0.7, 0.5);
    return (t) => { const th = 90 * (1 - prog(t, 33.3, 0.26, E.io3)); const a = (th * Math.PI) / 180; const L = 1300; const cx = 0 + Math.cos(a) * L + Math.sin(a) * L; const cy = SH + Math.sin(a) * L - Math.cos(a) * L; bg.put({ x: cx, y: cy, w: 2 * L, h: 2 * L, fill: K, rot: th });
      const inn = prog(t, 33.4, 0.16, E.out3); let dip = 0; for (const p of PR) { dip += clamp(1 - Math.abs(t - p) / 0.07) + (t > p ? -0.35 * ring(t - p, 7, 10) : 0); } const fin = prog(t, 34.84, 0.1, E.in3);
      qa.s.set({ pos: [480, 360 + 46 * dip + 500 * (1 - inn) + 260 * fin, 0], scale: [1, 1], visible: qa.s.visible && t > 33.38 }); qa.draw(t);
      btn.put({ x: 480, y: 850 + 500 * (1 - inn) + 18 * dip, w: 640 * (1 + 0.05 * dip), h: 180 * (1 - 0.2 * dip), r: 44, fill: O, visible: t > 33.38 && fin < 0.5 }); bl.set({ pos: [480, 846 + 500 * (1 - inn) + 18 * dip, 0], scale: [1 + 0.05 * dip, 1 - 0.2 * dip], visible: bl.visible && t > 33.38 && fin < 0.5 });
      wordsAct(l1, t); wordsAct(l2, t); ticks.forEach((s, i) => { const k = slam(t, PR[i] + 0.05, { from: 1.8, dur: 0.05, amp: 0.1 }); s.set({ pos: [1075 + i * 150, 640, 0], scale: Math.max(0.001, k), visible: s.visible && k > 0 }); });
      const ck = slam(t, 34.5, { from: 1.7, dur: 0.07 }); cant.set({ pos: [1010 + cant.tw / 2, 850, 0], scale: Math.max(0.001, ck), rot: [0, 0, -4], visible: cant.visible && ck > 0 }); };
  }, 6000);

  // ================================================================ 16. WHITE: they pass the work to each other. Not through you. A real decision?
  const RELP = [330, 580]; const RELS = 580;
  scene([34.84, 40.2], () => {
    const bg = F.box({ order: -10 }); const plate = F.box({ order: -9 }); const X = [270, 730, 1190, 1650]; const AY = 560; const SZ = 520; const AG = ['investigator', 'fixer', 'qa', 'release']; const NM = ['Investigator', 'Fixer', 'QA', 'Release'];
    const HOLD = [[0, 35.32], [35.56, 35.8], [36.04, 36.24], [36.5, 99]]; const avs = AG.map((a, i) => F.av(a, { size: SZ, ink: K, dab: O, order: 20, x: 0.15 + i * 0.23, dabOn: (t) => t >= HOLD[i][0] && t < HOLD[i][1] }));
    avs[0].a.film.go('working', 33.5); avs[0].go('done', 35.36); avs[1].go('working', 35.5); avs[1].go('done', 35.84); avs[2].go('working', 35.98); avs[2].go('done', 36.28); avs[3].go('working', 36.44); avs[3].go('thinking', 38.2); avs[3].go('question', 38.72);
    const names = NM.map((s, i) => T(s, { size: 54, weight: 600, color: K, ls: '-0.025em' }, { order: 10, pos: [X[i], AY + 290, 0] }));
    const ball = F.box({ order: 40 }); const l1 = words(stage, 'They pass the work.', { size: 150, color: K, weight: 750, x: 960, y: 135, times: [35.16, 35.32, 35.54, 35.74], order: 10 }); const l2 = words(stage, 'Not through you.', { size: 170, color: K, weight: 750, x: 960, y: 135, times: [37.02, 37.22, 37.44], order: 10 });
    const d1 = words(stage, 'A real', { size: 210, color: K, weight: 750, x: 900, y: 430, align: 'left', times: [38.59, 38.73], order: 10 }); const d2 = words(stage, 'decision?', { size: 210, color: K, weight: 750, x: 900, y: 660, align: 'left', times: [38.95], order: 10 });
    const cur = S(cursorEl(260, K, WH), 260, 260, { anchor: [0.42, 0.5], order: 50 }); const HOPS = [[35.32, 35.56, 0, 1], [35.8, 36.04, 1, 2], [36.24, 36.5, 2, 3]]; for (const hp of HOPS) { cue(hp[0], 'dab_throw', 0.8, 0.2 + hp[2] * 0.2); cue(hp[1], 'dab_catch', 0.8, 0.2 + hp[3] * 0.2); } cue(37.5, 'land', 0.5, 0.5); cue(38.95, 'stamp', 0.7, 0.6);
    const dabAt = (i, t) => { const d = avs[i].a.pose(t).d?.[0] ?? { x: 50, y: 50 }; return [X[i] + (d.x - 50) * (SZ / 116), AY + (d.y - 50) * (SZ / 116)]; };
    return (t) => { const g = prog(t, 34.84, 0.15, E.in3); bg.put({ x: SW / 2, y: ((SH + 8) * g) / 2 - 4, w: SW + 8, h: (SH + 8) * g, fill: W }); plate.put({ x: SW / 2, y: (SH + 8) * g - 34, w: SW + 8, h: 70, fill: W, visible: false });
      const leave = prog(t, 38.15, 0.2, E.in3); const big = prog(t, 38.2, 0.4, E.io3);
      avs.forEach((v, i) => { const s = pop(t, 35.0 + i * 0.05, 5, 0.55); const c = t - HOLD[i][0]; const catchB = i > 0 && c > 0 ? ring(c, 5, 8) : 0; const pos = i === 3 ? [lerp(X[3], RELP[0], big), lerp(AY, RELP[1], big) + 22 * catchB] : [X[i] - 0 * leave, AY + 22 * catchB + 0];
        const k = i === 3 ? lerp(1, RELS / SZ, big) : 1 - leave; v.s.set({ pos: [pos[0], pos[1], 0], scale: Math.max(0.001, s * k), visible: v.s.visible && s > 0 && k > 0.01 }); v.draw(t);
        names[i].set({ pos: [X[i], AY + 290, 0], scale: Math.max(0.001, s * (1 - leave)), visible: names[i].visible && s > 0 && leave < 1 }); });
      let on = false; for (const [a, b, i, j] of HOPS) { if (t >= a && t < b) { const u = (t - a) / (b - a); const p = dabAt(i, a); const q = dabAt(j, b); const e = E.io2(u); ball.put({ x: lerp(p[0], q[0], e), y: lerp(p[1], q[1], e) - 250 * Math.sin(Math.PI * e), w: 128, h: 128, r: 64, fill: O }); on = true; } } if (!on) { ball.put({ x: 0, y: 0, w: 1, h: 1, visible: false }); }
      wordsAct(l1, t, { tOut: 36.86 }); wordsAct(l2, t, { tOut: 38.15 }); wordsAct(d1, t, { tOut: 39.9 }); wordsAct(d2, t, { tOut: 39.93 });
      // you: watches the ball go by overhead, then lies down
      let jump = 0; let lean = 0; for (const [a, b] of HOPS) { const u = (t - a - 0.03) / (b - a + 0.1); if (u > 0 && u < 1) { jump = 300 * Math.sin(Math.PI * u) ** 0.8; lean = -34 * Math.sin(Math.PI * u); } } const bx = key3(t); const tip = spring(t - 37.44, 2.6, 0.5); const inn = prog(t, 35.1, 0.3, E.out3); cur.set({ pos: [bx, 985 - jump + 200 * (1 - inn) + 300 * leave, 0], rot: [0, 0, lean + (t > 37.44 ? 96 * tip : 0) + (t < 37.0 ? 6 * Math.sin(t * 9) * (t > 35.3 && t < 36.6 ? 1 : 0) : 0)], visible: cur.visible && t > 35.1 && leave < 1 }); };
  }, 7000);
  const key3 = (t) => { const k = [[35.1, 400], [35.56, 620], [36.04, 1080], [36.6, 1540], [37.44, 960]]; if (t <= k[0][0]) { return k[0][1]; } for (let i = 1; i < k.length; i++) { if (t <= k[i][0]) { return lerp(k[i - 1][1], k[i][1], E.io2((t - k[i - 1][0]) / (k[i][0] - k[i - 1][0]))); } } return k.at(-1)[1]; };

  // ================================================================ 17. INK: one question. Not forty notifications.
  const BTN = { x: 0, y: 0, w: 0, h: 0 }; const CURS = 210;
  scene([40.05, 44.15], () => {
    const bg = F.box({ order: -10 }); const rel = F.av('release', { size: 215, ink: W, dab: O, order: 20 }); rel.a.film.go('question', 38.0);
    const cardEl = approval({ purpose: 'ship the fix', title: 'Ship it?', detail: 'The fix is in. Reviewed. QA could not break it.', by: 'Release' }); const host = app(cardEl, { w: 404, zoom: 4.7 }); const card = mount(stage, host, { space: 'screen', order: 30 }); const CP = [64 + card.w / 2, 1010 - card.h / 2]; const TY = Math.min(180, (CP[1] - card.h / 2) / 2);
    const hr = host.getBoundingClientRect(); const br = cardEl.approve.getBoundingClientRect(); BTN.x = CP[0] + br.left + br.width / 2 - hr.left - card.w / 2; BTN.y = CP[1] + br.top + br.height / 2 - hr.top - card.h / 2; BTN.w = br.width; BTN.h = br.height;
    const h1 = words(stage, 'One question.', { size: 170, color: W, weight: 750, x: 350, y: TY, align: 'left', times: [40.13, 40.41], order: 10 }); const h2 = words(stage, 'Not forty notifications.', { size: 128, color: W, weight: 750, x: 350, y: TY, align: 'left', times: [41.1, 41.36, 41.7], order: 200 }); const h3 = words(stage, 'Ship it?', { size: 210, color: W, weight: 750, x: 350, y: TY, align: 'left', times: [43.03, 43.17], order: 10 });
    const r = rng(404); const TX = ['Agent 3 needs input', 'Paste the context again?', 'Which file?', 'Agent 1 is waiting', 'Approve step 12?', 'Still there?', 'Agent 5 has a question', 'Retry?']; const toasts = Array.from({ length: 40 }, (_, i) => { const kind = i % 4; const bgc = kind === 1 ? O : kind === 3 ? K : WH; const fg = kind === 0 || kind === 2 ? K : WH; const m = type(TX[i % TX.length], { size: 44, weight: 600, color: fg, ls: '-0.02em' }); const w = m.w + 140; const el = h('div', { style: { width: `${w}px`, height: '100px', background: bgc, borderRadius: '22px', boxShadow: kind === 3 ? `inset 0 0 0 4px ${W}` : 'none', display: 'flex', alignItems: 'center', gap: '18px', paddingLeft: '28px', boxSizing: 'border-box' }, html: `<i style="display:block;width:36px;height:36px;border-radius:50%;background:${kind === 1 ? WH : O};flex:none"></i>` }); el.append(m.el);
      const x = 120 + r() * 1680; const y = 330 + r() * 700; const a = Math.atan2(y - 540, x - 960); const t0 = 41.1 + i * 0.0142; if (i % 4 === 0) { cue(t0 + 0.12, 'pop', 0.4 + i * 0.01, clamp(x / 1920)); }
      return { s: S(el, w, 100, { order: 40 + i }), x, y, a, t0, rz: (r() - 0.5) * 22 }; });
    const cur = cursorOf(WH, K, CURS); const hd = hand([1500, 1300]); hd.to(43.36, [BTN.x + 20, BTN.y + 18], 0.5, { bow: 0.2 }); hd.click(43.93); cue(40.13, 'impact', 1, 0.6); cue(41.7, 'whoosh', 0.9, 0.5, { dur: 0.4 }); cue(41.7, 'stamp', 0.8, 0.5); cue(43.03, 'stamp', 0.6, 0.6); cue(43.93, 'press', 0.9, 0.3);
    return (t) => { full(bg, K); bg.visible = t >= 40.13; const on = t >= 40.13; const cs = on ? 1 + 0.05 * Math.exp(-(t - 40.13) * 26) : 0; const blast = t >= 41.7 ? 1 + 0.03 * ring(t - 41.7, 6, 9) : 1; const pr = hd.press(t); cardEl.press(pr > 0.3 ? 1 : 0);
      card.set({ pos: [CP[0], CP[1], 0], scale: Math.max(0.001, cs * blast), visible: card.visible && on }); rel.s.set({ pos: [185, TY + 12 + (t >= 43.03 ? -22 * ring(t - 43.03, 4, 6) : 0), 0], scale: on ? 1 + 0.12 * Math.exp(-(t - 40.13) * 20) : 0.001, visible: rel.s.visible && on }); rel.draw(t);
      wordsAct(h1, t, { tOut: 41.02 }); wordsAct(h2, t, { tOut: 42.33 }); wordsAct(h3, t);
      for (const q of toasts) { const u = clamp((t - q.t0) / 0.16); const e = E.out3(u); const b = prog(t, 41.7, 0.32, E.out2); const d = 1500 * (1 - e); const fx = q.x + Math.cos(q.a) * d + Math.cos(q.a) * 2300 * b; const fy = q.y + Math.sin(q.a) * d + Math.sin(q.a) * 2300 * b; q.s.set({ pos: [fx, fy, 0], rot: [0, 0, q.rz + 200 * b * (q.rz > 0 ? 1 : -1)], scale: 1 + 0.12 * ring(t - q.t0 - 0.16, 7, 12), visible: q.s.visible && u > 0 && b < 1 }); }
      setCur(cur, hd.at(t), t > 42.8); };
  }, 8000);

  // ================================================================ 18. ORANGE: "Ship it." The button is the screen. Then: shipped.
  const BOAT = (t) => { const u = prog(t, 46.18, 0.5, E.in2); return [330 + 2300 * u, 850 - 200 * Math.sin(Math.PI * Math.min(1, u * 1.2)), 1 + 0.9 * Math.min(1, u * 2)]; };
  scene([43.93, 46.8], () => {
    const bg = F.box({ order: -10 }); const a1 = T('Ship it.', { size: 420, weight: 750, color: WH }, { order: 10 }); const a2 = T('Shipped.', { size: 400, weight: 750, color: WH }, { order: 10 });
    const cur = cursorOf(K, WH, CURS); const X = [750, 1170, 1590]; const AG = ['investigator', 'fixer', 'qa']; const LAND = [44.73, 45.0, 45.27]; const avs = AG.map((a, i) => { const v = F.av(a, { size: 340, ink: K, dab: WH, order: 20, x: 0.4 + i * 0.2 }); v.a.film.go('done', 43.0); cue(LAND[i], 'land', 0.7, 0.4 + i * 0.2); cue(LAND[i] + 0.03, 'tick', 0.8, 0.4 + i * 0.2); return v; });
    const rel = F.av('release', { size: 340, ink: K, dab: WH, order: 25, x: 0.2 }); rel.a.film.go('working', 43.0); cue(44.467, 'click', 1, 0.5); cue(44.467, 'impact', 1, 0.5); cue(45.53, 'boat', 0.8, 0.2, { dur: 0.6 }); cue(46.3, 'boat', 0.9, 0.5, { dur: 0.6 }); cue(46.25, 'whoosh', 0.7, 0.5, { dur: 0.5 });
    return (t) => { const g = prog(t, 43.93, 0.17, E.out3); const c = prog(t, 43.93, 0.05); bg.put({ x: lerp(BTN.x, SW / 2, g), y: lerp(BTN.y, SH / 2, g), w: lerp(BTN.w, SW + 8, g), h: lerp(BTN.h, SH + 8, g), r: lerp(24, 0, g), fill: O });
      const hit = 44.467; const s1 = slam(t, 44.06, { from: 1.5, dur: 0.06, amp: 0.04 }); const held = t < hit ? 0.94 + 0.012 * Math.sin((t - 44) * 14) * prog(t, 44.1, 0.2) : 1; a1.set({ pos: [960, 500, 0], scale: Math.max(0.001, s1 * held), visible: a1.visible && s1 > 0 && t < hit });
      const s2 = t < hit ? 0 : 1 + 0.16 * Math.exp(-(t - hit) * 16) - 0.05 * ring(t - hit, 5, 7); const up = prog(t, 44.6, 0.3, E.io3); a2.set({ pos: [960, lerp(500, 350, up), 0], scale: Math.max(0.001, s2), visible: a2.visible && t >= hit });
      const off = prog(t, hit, 0.3, E.in2); cur.set({ pos: [BTN.x + 20 + 900 * off, BTN.y + 18 + 700 * off, 0], scale: t < hit ? 0.84 : 1, rot: [0, 0, t < hit ? -4 : 0], visible: cur.visible && off < 1 });
      avs.forEach((v, i) => { const k = slam(t, LAND[i], { from: 1.8, dur: 0.07, amp: 0.09 }); v.s.set({ pos: [X[i], 850, 0], scale: Math.max(0.001, k), visible: v.s.visible && k > 0 }); v.draw(t); });
      const b = BOAT(t); const inn = prog(t, 45.38, 0.2, E.out3); rel.s.set({ pos: [b[0] - 600 * (1 - inn), b[1] + 10 * Math.sin(t * 7), 0], scale: b[2], rot: [0, 0, 4 * Math.sin(t * 7 + 1)], visible: rel.s.visible && t > 45.36 }); rel.draw(t); };
  }, 9000);

  // ================================================================ 19. INK: Handoff AI. Stop being the clipboard.
  scene([46.18, 53.01], () => {
    const bg = F.box({ order: -10 }); const AS = 430; const THROW = 48.13; const HIT = 48.29; const hv = F.av('handoff', { size: AS, ink: W, dab: O, order: 20, dabOn: (t) => t < THROW || t >= 49.7 }); hv.go('thinking', 46.75); hv.go('working', 47.45); hv.go('done', 48.76); hv.go('working', 49.7);
    const nm = T('Handoff AI', { size: 188, weight: 700, color: WH }, { order: 10 }); const line = words(stage, 'Stop being the clipboard', { size: 104, color: WH, weight: 600, x: 0, y: 0, align: 'left', times: [47.87, 48.05, 48.29, 48.47], order: 10 }); const dot = F.box({ order: 30 }); const gap = 30; const tw = AS + gap + Math.max(nm.tw, line.w + 60);
    // the clipboard with YOU on it: it drops in, Handoff's dab hits it, it folds up around the dab and lands as the full stop
    const CW = 400; const CH2 = 510; const you = type('YOU', { size: 150, weight: 750, color: K }); const cbEl = h('div', { style: { width: `${CW}px`, height: `${CH2}px`, position: 'relative', background: W, borderRadius: '30px' } }); you.el.style.position = 'absolute'; you.el.style.left = `${(CW - you.w) / 2}px`; you.el.style.top = '88px'; cbEl.append(you.el);
    [0, 1].forEach((i) => { const n = noteEl(280); n.style.position = 'absolute'; n.style.left = `${48 + i * 24}px`; n.style.top = `${285 + i * 80}px`; n.style.transform = `rotate(${i ? 5 : -6}deg)`; n.style.boxShadow = 'none'; cbEl.append(n); });
    const cb = S(cbEl, CW, CH2, { order: 40 }); const cl = S(clipEl(250, O, O), 250, 128, { order: 41 }); const fold = F.box({ order: 42 }); const ball = F.box({ order: 43 });
    cue(46.65, 'stamp', 1, 0.3); cue(46.87, 'stamp', 0.8, 0.55); cue(47.4, 'land', 0.9, 0.85); cue(THROW, 'dab_throw', 0.9, 0.3); cue(HIT, 'impact', 0.7, 0.85); cue(48.3, 'fold', 0.8, 0.8); cue(48.4, 'fold', 0.9, 0.8); cue(48.5, 'fold', 1, 0.8); cue(48.733, 'dab_land', 1, 0.6);
    return (t) => { const b = BOAT(t); const edge = clamp(b[0] - 190, -10, SW + 10); bg.put({ x: edge / 2 - 2, y: SH / 2, w: edge + 4, h: SH + 8, fill: K, visible: edge > 0 });
      const cen = prog(t, 48.95, 0.8, E.io3); const drift = 1 + 0.04 * prog(t, 48.75, 4.3, E.out2); const D = (x, y) => [960 + (x - 960) * drift, 540 + (y - 540) * drift, 0]; const x0 = lerp(70, (SW - tw) / 2, cen); const TXL = x0 + AS + gap; const yN = 430; const yL = 665;
      const as = slam(t, 46.65, { from: 1.8, dur: 0.07 }); const rec = t > THROW ? -14 * ring(t - THROW, 5, 7) : 0; hv.s.set({ pos: D(x0 + AS / 2 + rec, 540), scale: Math.max(0.001, as * drift), rot: [0, 0, -3 * rec * 0.2], visible: hv.s.visible && as > 0 }); hv.draw(t);
      const nsc = slam(t, 46.87, { from: 1.35, dur: 0.06 }); nm.set({ pos: D(TXL + nm.tw / 2, yN), scale: Math.max(0.001, nsc * drift), visible: nm.visible && nsc > 0 });
      for (const w of line.ws) { const p = D(TXL + 6 + (w.x0 ?? (w.x0 = w.x)), yL); w.x = p[0]; w.y = p[1]; } wordsAct(line, t, { k: drift });
      // the clipboard
      const HX = 1715; const HY = 560; const drop = slam(t, 47.4, { from: 1.9, dur: 0.07, amp: 0.05 }); const f1 = prog(t, 48.3, 0.085, E.in2); const f2 = prog(t, 48.4, 0.085, E.in2); const f3 = prog(t, 48.5, 0.07, E.in2); const struck = t >= HIT; const kick = struck ? 26 * Math.exp(-(t - HIT) * 30) : 0; const rz = 6 + 3 * ring(t - 47.4, 4, 6);
      cb.set({ pos: [HX + kick, HY, 0], scale: Math.max(0.001, drop), rot: [0, 0, rz], visible: cb.visible && drop > 0 && f1 <= 0 }); cl.set({ pos: [HX + kick + 22, HY - CH2 / 2 + 14, 0], scale: Math.max(0.001, drop), rot: [0, 0, rz], visible: cl.visible && drop > 0 && f1 <= 0 });
      const fw = CW * (1 - 0.5 * f2); const fh = CH2 * (1 - 0.5 * f1) * (1 - 0.5 * f3); const toDot = prog(t, 48.56, 0.06, E.io2); const fly = prog(t, 48.6, 0.133, E.io2); const px = TXL + 6 + line.w + 32; const py = yL + 33; const jx = HX - (CW - fw) / 2; const jy = HY + (CH2 - fh) / 2; const fx = lerp(jx, px, fly); const fy = lerp(jy, py, fly) - 240 * Math.sin(Math.PI * fly);
      fold.put({ x: fx, y: fy, w: lerp(fw, 40, toDot), h: lerp(fh, 40, toDot), r: lerp(22, 20, toDot), fill: toDot > 0.5 ? O : W, rot: 6 * (1 - toDot), visible: f1 > 0 && t < 48.733 });
      const d0 = hv.pt(50, 50); const th = clamp((t - THROW) / (HIT - THROW)); const bxx = struck ? fx : lerp(d0[0], HX, th); const byy = struck ? fy : lerp(d0[1], HY, th) - 200 * Math.sin(Math.PI * th); ball.put({ x: bxx, y: byy, w: 76, h: 76, r: 38, fill: O, visible: t >= THROW && toDot <= 0.5 });
      const land = t >= 48.733; const dp = D(px, py); dot.put({ x: dp[0], y: dp[1] + (land ? -18 * ring(t - 48.733, 5, 7) : 0), w: 40 * drift, h: 40 * drift, r: 20 * drift, fill: O, visible: land }); };
  }, 10000);
};
