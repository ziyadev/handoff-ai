// Film 1 opening, v2 (0 to 10.5 s and 12.8 to 15.1 s): the five "other tools" are five cut-paper characters that crowd the
// cursor, each blurting its question; then the same orange bug report is pushed into each of them. See CHARACTERS.md.
import { clamp, E, fbm, h, lerp, prog, ring, rng } from '../studio/studio.js';
import { applyShot, box, cursorEl, hand, K, O, W, WH, shots, slam, pop, type } from './lib.js';
import { ASK, bubble, CHARS, make } from './chars.js';
import { noteEl } from './partA.js';

const { sin, cos, abs, exp, PI } = Math; const HARD = '10px 12px 0 rgba(0,0,0,.3)';
const el = (p) => h('div', { html: p.html });
// where each one stands once it has leaned in (world px, 1:1 in the wide shot; origin = centre of the frame)
export const P = [{ x: 580, y: 255, r: 6, s: 1.2 }, { x: 570, y: -285, r: 9, s: 1.08 }, { x: -115, y: -350, r: -8, s: 1.04 }, { x: -670, y: -85, r: -8, s: 1.2 }, { x: -400, y: 380, r: -14, s: 1.15 }];
// per character (body-local px): where the report goes, where the word is stamped, where the cursor lets go, close-up offset
const R = [{ n: [14, 166], nr: -3, st: [-6, -118], sr: -3, cu: [40, 40] }, { n: [6, 150], nr: -6, st: [-80, -24], sr: 4, cu: [40, 10] }, { n: [0, 236], nr: 5, st: [50, 84], sr: -4, cu: [0, 60] }, { n: [0, 176], nr: 3, st: [0, -22], sr: -3, cu: [-40, 60] }, { n: [250, 52], nr: 4, st: [-40, -24], sr: -2, cu: [90, -20] }];
const NW = 470; const NH = NW * 0.4; const WC = 1270;
const at = (i, lx, ly) => { const p = P[i]; const a = (p.r * PI) / 180; return [p.x + p.s * (lx * cos(a) - ly * sin(a)), p.y + p.s * (lx * sin(a) + ly * cos(a))]; };
const stripEl = (word, bg, fg, max = 600) => { let size = 122; let m = type(word, { size, weight: 750, color: fg }); if (m.w + 56 > max) { size = (122 * (max - 56)) / m.w; m = type(word, { size, weight: 750, color: fg }); } const w = m.w + 56; const hh = size * 1.42; m.el.style.lineHeight = `${hh * 0.94}px`; m.el.style.height = `${hh}px`; return { el: h('div', { style: { width: `${w}px`, height: `${hh}px`, background: bg, borderRadius: '8px', display: 'flex', justifyContent: 'center', boxShadow: HARD } }, m.el), w, h: hh }; };
const talk = (t, a, n = 2.5, d = 0.5) => (t > a && t < a + d ? abs(sin((t - a) * PI * n * 2)) * (1 - (t - a) / d) : 0);

export const opening = (stage, scene) => {
  const cam = stage.camera; const cue = stage.cue;
  const VIS = [{ t: 5.2, p: 0, word: 'انسخ.', first: true }, { t: 5.9, p: 1, word: 'الصق.' }, { t: 6.56, p: 2, word: 'اشرح.' }, { t: 7.18, p: 3, word: 'نفس الخلل.' }, { t: 7.88, p: 4, word: 'نفس الخلل.' },
    { t: 12.8, p: 3, word: 'انسخ.', cut: 1 }, { t: 13.2, p: 0, word: 'الصق.', cut: 1 }, { t: 13.6, p: 2, word: 'انسخ.', cut: 1 }, { t: 14.0, p: 4, word: 'الصق.', cut: 1 }, { t: 14.2, p: 1, word: 'مرة ثانية.', cut: 1 }, { t: 14.4, p: 3, word: 'الصق.', cut: 1 }, { t: 14.6, p: 0, word: 'مرة ثانية.', cut: 1 }, { t: 14.8, p: 2, word: 'الصق.', cut: 1 }, { t: 14.9, p: 4, word: 'مرة ثانية.', cut: 1 }, { t: 15.0, p: 1, word: 'الصق.', cut: 1 }];
  for (const [i, v] of VIS.entries()) { const nx = VIS.slice(i + 1).find((o) => o.p === v.p); v.gone = nx ? nx.t + 0.03 : 1e9; }
  const CU = (p, dx = 0, dy = 0) => { const c = at(p, ...R[p].cu); return [c[0] + dx, c[1] + dy, 0]; };
  const wallCam = shots([{ t: 0, c: [0, 0, 0], wide: 1960, push: 0.012 }, { t: 5.0, c: CU(0), wide: WC, w: 0.34 }, ...VIS.slice(1, 5).map((v, i) => ({ t: v.t, c: CU(v.p), wide: WC, w: [0.3, 0.28, 0.28, 0.26][i], push: 0.03 })),
    { t: 8.32, c: [0, 0, 0], wide: 1940, w: 0.2, ease: E.out4, push: 0.006 }, ...VIS.slice(5).map((v, i) => ({ t: v.t, c: CU(v.p, 0, i % 2 ? -30 : 26), wide: WC * 0.94 - i * 16, roll: (i % 2 ? 5 : -5) * (1 + i * 0.12), w: 0, push: 0.5, droll: i % 2 ? -6 : 6 }))]);
  scene([[0, 9.05], [12.8, 15.1]], () => {
    const LAND = [0.12, 0.55, 0.95, 1.37, 1.83]; const ASKT = [2.55, 2.73, 3.07, 3.42, 3.68]; const BANDT = 4.12;
    const BP = [[480, 96, 'br', 4], [380, -290, 'tr', -3], [-360, -110, 'tr', 3], [-540, 140, 'tl', -4], [0, 392, 'bl', 3]];
    const hits = P.map(() => []); for (const v of VIS) { hits[v.p].push(v.first ? 5.0 : v.t); } hits[0].splice(1, 0, 5.2);
    const cs = CHARS.map((c, i) => { const p = P[i]; const body = stage.sheet(el(c.body), { w: c.body.w, h: c.body.h, pos: [p.x, p.y, 0], order: [40, 10, 0, 20, 30][i] }); const kids = [];
      const kid = (pc, pos, order, extra = {}) => { const s = stage.sheet(el(pc), { w: pc.w, h: pc.h, parent: body, pos: [pos[0], pos[1], 0], order, ...extra }); kids.push(s); return s; };
      const feat = kid(c.feat, c.featAt, c.up ? 7 : 2, { rot: [0, 0, c.featRot] }); const o = { c, body, kids, feat, n: 0 };
      if (c.lip) { o.lip = kid(c.lip, [0, 0], 5); } if (c.tips) { o.tips = kid(c.tips, [0, 0], 5); } if (c.mitt) { o.mitts = [-1, 1].map((sd) => kid(c.mitt, [sd * 172, 176], 6)); }
      if (c.up) { o.up = kid(c.up, c.hinge, 5, { anchor: [0.5 + c.hinge[0] / c.up.w, 0.5 + c.hinge[1] / c.up.h] }); }
      cue(LAND[i], 'impact', 0.55 + i * 0.08, clamp(0.5 + p.x / 1920)); cue(LAND[i] - 0.12, 'whoosh', 0.5, clamp(0.5 + p.x / 1920), { dur: 0.3 });
      const m = type(ASK[i], { size: 140, weight: 700, color: K }); const bw = m.w + 120; const bb = bubble(bw, 226, i % 2 ? W : WH, BP[i][2]); o.bub = stage.sheet(el(bb), { w: bb.w, h: bb.h, pos: [BP[i][0], BP[i][1], 0], order: 1000 + i * 2 }); o.btx = stage.sheet(m.el, { w: m.w, h: m.h, parent: o.bub, pos: [0, -6, 0], order: 1 }); cue(ASKT[i], 'pop', 0.55, clamp(0.5 + p.x / 1920));
      return o; });
    // the reports and the stamped words
    const r = rng(41); const n0 = stage.sheet(noteEl(NW), { w: NW, h: NH, parent: cs[0].body, pos: [R[0].n[0], R[0].n[1], 0], rot: [0, 0, R[0].nr], order: 3 }); cs[0].n = 1;
    for (const v of VIS) { const C = cs[v.p]; const rc = R[v.p]; const k = C.n; const dark = k % 2 === 1; const se = stripEl(v.word, dark ? WH : K, dark ? K : W); const jx = (r() - 0.5) * 30; const up = C.up && true;
      v.strip = stage.sheet(se.el, { w: se.w, h: se.h, parent: up ? C.up : C.body, pos: [(up ? rc.st[0] - C.c.hinge[0] : rc.st[0]) + jx + (k > 1 ? (k % 2 ? 26 : -22) : 0), (up ? rc.st[1] - C.c.hinge[1] : rc.st[1]) - (k > 1 ? (k - 1) * 40 : 0), 0], order: 8 + k * 0.1 }); v.srot = rc.sr + (r() - 0.5) * 7 + (k > 1 ? (k % 2 ? 6 : -6) : 0);
      if (!v.first) { v.note = stage.sheet(noteEl(NW), { w: NW, h: NH, parent: C.body, pos: [rc.n[0] + (k ? (k % 2 ? 22 : -18) : 0), rc.n[1] + k * 30, 0], order: 3 + k * 0.1 }); v.nrot = rc.nr + (k ? (r() - 0.5) * 14 : (r() - 0.5) * 3); C.n++; }
      cue(v.t, 'stamp', v.cut ? 0.6 : 0.9, clamp(0.5 + P[v.p].x / 1920)); if (!v.cut && v.t > 5.3) { cue(v.t - 0.14, 'whoosh', 0.55, 0.5, { dur: 0.3 }); } if (v.p === 4) { cue(v.t + 0.02, 'click', 0.7, 0.7); } }
    const x5 = stage.sheet(h('div', { style: { width: '640px', height: '640px', borderRadius: '50%', background: O, display: 'grid', placeItems: 'center', boxShadow: '14px 18px 0 rgba(0,0,0,.3)' }, html: `<div style="font-size:390px;font-weight:750;color:${WH};letter-spacing:-.06em;line-height:1;margin-top:-30px">×5</div>` }), { w: 640, h: 640, pos: [40, -20, 0], order: 3000 }); cue(8.32, 'impact', 0.9, 0.5);
    // the band: NEW JOB, slapped across all of them, then it shrinks into the bug report
    const band = stage.sheet(box(2500, 350, O), { w: 2500, h: 350, space: 'screen' }); const bt = type('وظيفة جديدة', { size: 250, weight: 700, color: WH }); const bandT = stage.sheet(bt.el, { w: bt.w, h: bt.h, space: 'screen' }); cue(BANDT, 'stamp', 1, 0.5); cue(BANDT, 'impact', 0.8, 0.5); cue(4.85, 'whoosh', 0.6, 0.3, { dur: 0.4 });
    const n0w = at(0, ...R[0].n); const cu0 = CU(0); const zk = 1920 / WC; const nx = 960 + (n0w[0] - cu0[0]) * zk; const ny = 540 + (n0w[1] - cu0[1]) * zk; const nrot = P[0].r + R[0].nr;
    // the cursor is you: in the middle, pushed about, smaller with every arrival; then it does the running
    const HOME = [20, 10, 0]; const tip = (p, k = 0) => { const q = at(p, R[p].n[0] + 150, R[p].n[1] + 40); return [q[0] + (k % 3) * 14, q[1] + (k % 2) * 16, 0]; };
    const hd = hand(HOME); hd.to(5.0, tip(0), 0.42); for (const [i, v] of VIS.entries()) { const prev = VIS[i - 1]; if (i) { hd.to(v.t, tip(v.p, i), Math.min(0.34, (v.t - prev.t) * 0.7), { lift: 0 }); } hd.click(v.t); } hd.to(8.3, [-60, 620, 0], 0.36);
    const carry = stage.sheet(noteEl(NW), { w: NW, h: NH, order: 4000 }); const cur = stage.sheet(cursorEl(170, O, WH), { w: 170, h: 170, anchor: [6.2 / 32, 3.2 / 32], order: 5000 });
    return (t) => {
      const v = wallCam(t); cam.lens = 50; cam.aperture = 0; cam.shake = t < 5 ? 4 : 8; applyShot(stage, v);
      const kick = 34 * ring(t - BANDT, 9, 8) + LAND.reduce((a, l, i) => a + (10 + i * 3) * ring(t - l, 10, 12), 0) + 30 * ring(t - 8.32, 9, 9); cam.pos = [cam.pos[0], cam.pos[1] + kick, cam.pos[2]]; cam.target = [cam.target[0], cam.target[1] + kick, 0];
      cs.forEach((C, i) => { const p = P[i]; const id = C.c.id; const tl = t - LAND[i]; const e = E.in2(clamp((t - (LAND[i] - 0.3)) / 0.3)); const born = t > LAND[i] - 0.3;
        const lean = prog(t, ASKT[i] - 0.05, 0.2, E.out3); const lunge = ring(t - ASKT[i], 4, 7); const far = 1.06 - 0.12 * lean - 0.05 * lunge + 0.035 * ring(t - BANDT, 5, 7);
        const hs = hits[i]; let osc = 0; let imp = 0; let got = 0; for (const ht of hs) { if (t > ht) { osc += ring(t - ht, 6, 8); imp += (1 - exp(-(t - ht) * 70)) * exp(-(t - ht) * 9); got++; } }
        const landE = tl > 0 ? (1 - exp(-tl * 70)) * exp(-tl * 11) : 0; const landR = tl > 0 ? ring(tl, 6.5, 9) : 0; const tk = talk(t, ASKT[i]);
        const ep = E.out2(clamp((t - (LAND[i] - 0.3)) / 0.3)); let x = lerp(p.x * 1.7, p.x * far, ep); let y = lerp(p.y * 1.7, p.y * far, ep); let rot = p.r + (1 - e) * (i % 2 ? 38 : -46) + 5 * landR - 4 * lunge * (p.x > 0 ? 1 : -1); let sx = 1; let sy = 1; const sc = p.s * lerp(2.7, 1, e) * (0.93 + 0.07 * lean + 0.05 * lunge);
        sy *= 1 - 0.11 * landE; sx *= 1 + 0.07 * landE; let fs = [1, 1]; let fr = C.c.featRot; let fp = C.c.featAt;
        if (id === 'dot') { const b = abs(sin(t * PI * 1.7)); y -= 12 * b; sy *= 1 - 0.12 * osc - 0.03 * (1 - b); sx *= 1 + 0.08 * osc; fs = [1 - 0.12 * tk, 1 + 2.6 * tk]; }
        if (id === 'slab') { const ph = t * 2.3; const f = ph - Math.floor(ph); rot += (Math.floor(ph) % 2 ? 1 : -1) * 2.6 * (1 - 2 * exp(-f * 14)) + 11 * osc; fs = [1 + 0.9 * imp, 1 + 0.45 * tk - 0.3 * imp]; fp = [fp[0], fp[1] - 16 * tk]; }
        if (id === 'spike') { const j = 1 + 2.4 * tk + 3 * imp; rot += 3.2 * j * (fbm(t * 9, 3) - 0.5) * 2 + 16 * osc; x += 5 * j * (fbm(t * 11, 5) - 0.5); y += 5 * j * (fbm(t * 11, 9) - 0.5); const g = 1 + 0.35 * tk + 0.5 * imp; fs = [g, g]; fp = [fp[0] + 26 * (fbm(t * 3, 21) - 0.5), fp[1] + 18 * (fbm(t * 3, 23) - 0.5)]; }
        if (id === 'arch') { rot += 2.4 * sin(t * 1.3) - 3 * osc; y += 34 * imp + 8 * Math.min(got, 3); sy *= 1 - 0.05 * imp; fr = 9 * tk + Math.min(got, 2) * 5 + 5 * osc; fp = [fp[0], fp[1] + 10 * Math.min(got, 2)]; }
        if (id === 'jaw') { rot += 2 * sin(t * 2.1) + 5 * osc; let a = got ? 3 : 15 + 4 * sin(t * 3.1) + 16 * tk; for (const ht of hs) { if (t >= ht - 0.12 && t < ht) { a = lerp(a, 24, E.out3((t - (ht - 0.12)) / 0.12)); } else if (t >= ht) { a = Math.max(a, 3 + 14 * abs(ring(t - ht, 5, 11))); } } C.up.set({ rot: [0, 0, -a], visible: C.up.visible && born }); }
        C.body.set({ pos: [x, y, 0], rot: [0, 0, rot], scale: [sc * sx, sc * sy], visible: C.body.visible && born });
        for (const s of C.kids) { if (s !== C.up) { s.visible = s.visible && born; } }
        C.feat.set({ pos: [fp[0], fp[1], 0], scale: fs, rot: [0, 0, fr] });
        if (C.lip) { C.lip.visible = C.lip.visible && t >= 5.0; } if (C.tips) { C.tips.visible = false; }
        if (C.mitts) { const g = got ? E.out3(clamp((t - hs[0]) / 0.1)) : 0; C.mitts.forEach((m, k) => { const sd = k ? 1 : -1; m.set({ pos: [sd * lerp(176, 216, g), lerp(196 + 10 * sin(t * 2.2 + k * 2), 172, g), 0], rot: [0, 0, sd * 14 * g] }); }); }
        // the question
        const s = pop(t, ASKT[i], 5.2, 0.42); const off = clamp((t - (BANDT - 0.02)) / 0.16); const bs = s * (1 - E.in2(off)); const bx = BP[i][0] * (1.0 + 0.5 * E.in2(off)); const by = BP[i][1] * (1.0 + 0.5 * E.in2(off));
        C.bub.set({ pos: [bx, by, 0], scale: Math.max(0.001, bs), rot: [0, 0, BP[i][3] - 7 * (1 - Math.min(s, 1)) + 2.2 * sin(t * 3 + i * 1.7) * (t > ASKT[i] ? 1 : 0)], visible: C.bub.visible && s > 0 && off < 1 && t < 5 }); C.btx.visible = C.btx.visible && C.bub.visible; });
      for (const q of VIS) { const s = slam(t, q.t, { from: 1.6, dur: 0.07 }); q.strip.set({ scale: Math.max(0.001, s), rot: [0, 0, q.srot], visible: q.strip.visible && s > 0 && t < q.gone }); if (q.note) { const s2 = slam(t, q.t, { from: 1.35, dur: 0.06, amp: 0.05 }); q.note.set({ scale: Math.max(0.001, s2), rot: [0, 0, q.nrot], visible: q.note.visible && s2 > 0 }); } }
      const sx5 = slam(t, 8.32, { from: 2.4, dur: 0.1, amp: 0.05 }); x5.set({ scale: Math.max(0.001, sx5), rot: [0, 0, 9 + 2 * sin(t * 4)], visible: x5.visible && sx5 > 0 && t < 9.1 });
      // band
      const bs = slam(t, BANDT, { from: 2.6, dur: 0.1, amp: 0.04 }); const m = prog(t, 4.72, 0.28, E.io3); const tsx = lerp(1, (NW * P[0].s * zk) / 2500, m); const tsy = lerp(1, (NH * P[0].s * zk) / 350, m);
      band.set({ pos: [lerp(960, nx, m), lerp(548, ny, m), 0], rot: [0, 0, lerp(-6, nrot, m)], scale: [Math.max(0.001, bs * tsx), Math.max(0.001, bs * tsy)], visible: band.visible && bs > 0 && t < 5.0 });
      bandT.set({ pos: [lerp(960, nx, m), lerp(540, ny, m), 0], rot: [0, 0, lerp(-6, nrot, m)], scale: Math.max(0.001, bs * lerp(1, 0.3, m)), opacity: 1 - prog(t, 4.74, 0.1), visible: bandT.visible && bs > 0 && t < 4.86 });
      n0.set({ visible: n0.visible && t >= 5.0, scale: 1 - 0.05 * ring(t - 5.0, 7, 9) });
      // cursor
      const c = hd.at(t); const pr = c.press; let px = c.pos[0]; let py = c.pos[1]; let cs2 = 1; let crot = clamp(c.vel[0] / 500, -12, 12) - 4 * pr;
      if (t < 5) { let k = 0; for (let i = 0; i < 5; i++) { const d = Math.hypot(P[i].x, P[i].y); const tl = t - LAND[i]; if (tl > 0) { const a = (46 * exp(-tl * 5) + 16 * (1 - exp(-tl * 5))) * (1 - exp(-tl * 50)); px -= (P[i].x / d) * a * 0.5; py -= (P[i].y / d) * a * 0.5; k += 1 - exp(-tl * 9); } const ta = t - ASKT[i]; if (ta > 0) { const pa = 60 * exp(-ta * 6) * (1 - exp(-ta * 50)); px -= (P[i].x / d) * pa; py -= (P[i].y / d) * pa; k += 0.5 * (1 - exp(-ta * 9)); } }
        const sh = prog(t, 2.4, 1.2); px += 7 * sh * (fbm(t * 13, 31) - 0.5) * 2; py += 7 * sh * (fbm(t * 13, 37) - 0.5) * 2; cs2 = lerp(1.9 - 0.15 * k, 1, prog(t, 4.6, 0.4, E.io3)) * (t < 0.2 ? 1 + 0.25 * ring(t + 0.05, 5, 9) : 1); crot += 3 * sin(t * 2.4) * (1 - prog(t, 4.6, 0.3)); }
      cur.set({ pos: [px, py, 0], scale: cs2 * (1 - 0.16 * pr), rot: [0, 0, crot], visible: cur.visible && (t < 8.6 || t >= 12.8) });
      const carrying = (t > 5.24 && t < 7.88) || t >= 12.8; carry.set({ pos: [px + 170, py + 130, 0], rot: [0, 0, clamp(c.vel[0] / 260, -16, 16) + 4], scale: 0.6 * (t < 12 ? pop(t, 5.24, 6, 0.5) : 1), visible: carry.visible && carrying });
    };
  });

  // ================================================================ shot 4: they ask back. Three hard cuts, one character each.
  scene([9.05, 10.5], () => {
    const Q = [{ t: 9.05, id: 'slab', lines: ['أي زر', 'بالضبط؟'], bg: W, fg: K, at: [400, 610, -10, 1.5], b: [1320, 440], size: 232 }, { t: 9.6, id: 'arch', lines: ['سجلّ', 'الأخطاء؟'], bg: K, fg: W, at: [1540, 650, 8, 1.5], b: [650, 440], size: 270 }, { t: 10.0, id: 'jaw', lines: ['ماذا قال', 'الآخرون؟'], bg: WH, fg: K, at: [520, 850, 8, 1.3], b: [1150, 380], size: 184 }]; const ends = [9.6, 10.0, 10.5];
    const cards = Q.map((q, i) => { const bg = stage.sheet(box(1930, 1090, q.bg), { w: 1930, h: 1090, space: 'screen', pos: [960, 540, 0] }); const c = make(q.id, q.fg, q.bg); const S = (pc, extra) => stage.sheet(el(pc), { w: pc.w, h: pc.h, space: 'screen', ...extra });
      const body = S(c.body, { pos: [q.at[0], q.at[1], 0], rot: [0, 0, q.at[2]], scale: q.at[3] }); const feat = S(c.feat, { parent: body, pos: [c.featAt[0], c.featAt[1], 0], rot: [0, 0, c.featRot], order: 7 }); const all = [bg, body, feat]; let up = null; let mitts = [];
      if (c.up) { up = S(c.up, { parent: body, pos: [c.hinge[0], c.hinge[1], 0], anchor: [0.5 + c.hinge[0] / c.up.w, 0.5 + c.hinge[1] / c.up.h], order: 5 }); all.push(up); } if (c.mitt) { mitts = [-1, 1].map((sd) => S(c.mitt, { parent: body, pos: [sd * 176, 190, 0], order: 6 })); all.push(...mitts); }
      const size = q.size; const ms = q.lines.map((l) => type(l, { size, weight: 700, color: q.bg })); const bw = Math.max(...ms.map((m) => m.w)) + 200; const bh = size * 2.52 + 130; const bb = bubble(bw, bh, q.fg, q.at[0] < 960 ? 'br' : 'bl', 110);
      const bub = S(bb, { pos: [q.b[0], q.b[1], 0], order: 20 }); const ls = ms.map((m, j) => stage.sheet(m.el, { w: m.w, h: m.h, space: 'screen', parent: bub, pos: [bw / 2 - 100 - m.w / 2, (j - 0.5) * size * 1.36 - 6, 0], order: 1 })); all.push(bub, ...ls); cue(q.t, 'pop', 0.8, 0.5); cue(q.t, 'stamp', 0.5, 0.5);
      return { q, c, all, body, feat, up, mitts, bub, end: ends[i] }; });
    return (t) => { for (const c of cards) { const on = t >= c.q.t && t < c.end; for (const s of c.all) { s.visible = s.visible && on; } if (!on) { continue; } const a = t - c.q.t; const s = 0.82 + 0.18 * pop(t, c.q.t, 7, 0.42); const push = 1 + 0.05 * a; const tk = talk(t, c.q.t, 3, 0.45); const q = c.q; const dir = q.at[0] < 960 ? 1 : -1;
        c.bub.set({ scale: s * push, rot: [0, 0, -2.5 * dir * (1 - Math.min(1, pop(t, c.q.t, 7, 0.5)))] }); const inn = exp(-a * 14);
        c.body.set({ pos: [q.at[0] - dir * 260 * inn + dir * 30 * a, q.at[1] + 80 * inn, 0], rot: [0, 0, q.at[2] + dir * (8 * ring(a, 5, 7) + 3 * a)], scale: q.at[3] * (1 + 0.04 * a) });
        if (q.id === 'slab') { c.feat.set({ scale: [1, 1 + 0.5 * tk], pos: [c.c.featAt[0], c.c.featAt[1] - 16 * tk, 0] }); } if (q.id === 'arch') { c.feat.set({ rot: [0, 0, 10 * tk + 4] }); c.mitts.forEach((m, k) => { m.set({ pos: [(k ? 1 : -1) * 180, 190 - 70 * tk - 30, 0] }); }); } if (c.up) { c.up.set({ rot: [0, 0, -(8 + 20 * tk + 3 * sin(a * 9))] }); } } };
  }, 0, true);
};
