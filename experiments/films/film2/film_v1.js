// Film 2, "One sentence": one unbroken camera move, no voice. 100 BPM, a bar is 2.4 s, a beat 0.6 s.
import { avatar, beats, clamp, cursor, E, flight, h, key, lerp, mix, path, prog, ring, spring, tween, typist, V3 } from '../studio/studio.js';
import { approval, arrowUp, C, code, endCard, esc, mark, measure, mount, row, tick } from '../studio/kit.js';

const B = beats(100);
const T = { type0: 1.2, type1: 6.9, btn: 7.8, click: 9.6, dabH: 10.8, bubble: 11.4, hrow: 12.0, chips: 12.6, irow: 14.4, dabI: 15.0, leaveI: 18.5, ringPass: 19.2, hit: 20.4, found: 21.0,
  toFixer: 22.8, fixer: 23.4, del: 24.0, add0: 24.3, add1: 25.2, fixed: 25.8, door: 27.45, qa: 28.2, ticks: 28.8, qaDone: 30.6, appr: 33.6, ask: 33.9, ship: 36.0, boat: 37.8, sail: 38.4, mid: 39.2, dock: 40.0, push: 40.45, press: 40.8, pull: 41.6, caret: 42.9, one: 43.2, whole: 44.4, endc: 46.2, end: 48.0 };
const ZT = -4000; const ZC = -8500; const ZQ = -11500; const ZA = -10700;
const SENT = ['Checkout button does nothing', 'on my phone.'];

export default {
  width: 1920, height: 1080, fps: 60, duration: T.end, bg: C.paper,
  setup: (stage) => {
    const acts = []; const cam = stage.camera; cam.lens = 50; cam.aperture = 150; cam.maxBlur = 34; cam.shake = 5; cam.near = 70;
    const wall = (z) => ({ z: z - 70, strength: 0.2, soft: 14, radius: 34, spread: 0.16, fade: 0.0012 });

    // ------------------------------------------------------------ camera: one path, never a cut
    const F = (50 / 36) * 1920; const D = (wide) => (F * wide) / 1920; // distance at which `wide` world px fill the frame
    const H = [-470, -70, ZT + 30]; const I = [-470, 330, ZT + 30]; const lensC = [I[0] - 6, I[1] - 22, I[2]];
    const CODE = [-560, 250, ZC]; const QA = [700, 300, ZQ]; const AP = [760, -1100, ZA]; const REL = [80, -1100, ZA + 30]; const PH = [4300, -900, ZA];
    const CODEC = [CODE[0], CODE[1] + 95, ZC]; const QAC = [QA[0], QA[1] + 20, ZQ]; const APC = [AP[0] - 130, AP[1], ZA];
    const FINAL_D = 22800; const KS = FINAL_D / F; const FX = PH[0] + 3700; const FY = PH[1] + 250;
    const at = (c, wide, off = [0, 0]) => [c[0] + off[0], c[1] + off[1], c[2] + D(wide)];
    const boatX = (t) => lerp(REL[0], PH[0] - 640 / 2 - 190, prog(t, T.sail - 0.6, T.dock - T.sail + 0.6, E.io2));
    const camPos = path([
      [T.click, [40, 0, 1300], { stop: true }], [T.click + 0.7, [10, 30, -260]], [T.bubble, at([30, -200, ZT], 1400, [-190, 150])], [T.irow - 1.2, at([30, -40, ZT], 1420, [-150, 120])], [T.irow + 0.6, at([30, 110, ZT], 1420, [-90, 90])], [T.leaveI - 2.2, at([20, 130, ZT], 1380, [-40, 70])],
      [T.leaveI, [I[0] + 70, I[1] + 30, ZT + 760]], [T.ringPass, [lensC[0], lensC[1], ZT + 40]], [T.hit, at(CODEC, 1640, [-200, -120])], [T.toFixer, at(CODEC, 1580, [-90, -70])], [T.fixed + 0.5, at(CODEC, 1600, [40, -40])],
      [T.door, [520, 330, ZC + 250]], [T.qa - 0.35, at(QAC, 1960, [130, -130])], [T.qaDone + 1.1, at(QAC, 1860, [0, -150])], [T.appr - 0.25, at(APC, 1560, [-220, 110])], [T.ship, at(APC, 1440, [-110, 60])],
      [T.boat, at([REL[0] + 60, REL[1], ZA], 900, [100, 20])], [T.mid, at([boatX(T.mid) + 200, REL[1] - 10, ZA], 1250, [-260, 0])], [T.dock, at([PH[0] - 40, PH[1] + 120, ZA], 2050, [-170, 0])], [T.push, at([PH[0], PH[1] + 330, ZA], 1420, [-30, 40])], [T.pull, at([PH[0], PH[1] + 340, ZA], 1360, [10, 30])], [T.caret, [FX, FY, ZA + FINAL_D], { stop: true }], [T.end, [FX, FY, ZA + FINAL_D + 500]],
    ]);
    const camTgt = path([
      [T.click, [40, 0, 0], { stop: true }], [T.click + 0.7, [-60, -60, ZT + 500]], [T.bubble, [30, -200, ZT]], [T.irow - 1.2, [30, -40, ZT]], [T.irow + 0.6, [30, 110, ZT]], [T.leaveI - 2.2, [20, 130, ZT]],
      [T.leaveI, [lensC[0], lensC[1], ZT - 300]], [T.ringPass, [-600, 290, ZC + 1500]], [T.hit, CODEC], [T.toFixer, CODEC], [T.fixed + 0.5, CODEC], [T.door - 0.35, [CODEC[0] + 500, CODEC[1], ZC - 600]],
      [T.door, [650, 310, ZQ + 1200]], [T.qa - 0.35, QAC], [T.qaDone + 1.1, QAC], [T.appr - 0.25, APC], [T.ship, APC],
      [T.boat, [REL[0] + 60, REL[1], ZA]], [T.mid, [boatX(T.mid) + 200, REL[1] - 10, ZA]], [T.dock, [PH[0] - 40, PH[1] + 120, ZA]], [T.push, [PH[0], PH[1] + 330, ZA]], [T.pull, [PH[0], PH[1] + 340, ZA]], [T.caret, [FX, FY, ZA], { stop: true }], [T.end, [FX, FY, ZA]],
    ]);
    const focusPt = (t) => key(t, [[T.click + 0.3, [40, 0, 0]], [T.click + 1.5, [0, 0, ZT]], [T.leaveI - 0.1, [I[0], I[1], ZT]], [T.leaveI + 0.1, I], [T.ringPass - 0.15, I], [T.ringPass + 0.35, CODE], [T.door - 0.6, CODE], [T.door + 0.2, QA], [T.qaDone + 1.3, QA], [T.appr - 0.9, AP], [T.ship + 0.9, AP], [T.boat, REL], [T.sail, REL], [T.dock - 0.3, PH], [T.end, PH]], E.io2);
    const open = { pos: null, tgt: null }; const fallD = (t) => key(t, [[T.click, 1300], [T.click + 0.62, 430, E.io2], [T.click + 1.7, 2300, E.io2]]);
    const shake = (t) => key(t, [[0, 4], [T.click, 4], [T.click + 0.6, 14], [T.bubble, 7], [T.leaveI, 6], [T.ringPass, 12], [T.hit, 6], [T.ask, 5], [T.ask + 0.6, 2.5], [T.ship, 2.5], [T.ship + 0.3, 8], [T.pull, 6], [T.pull + 0.8, 60], [T.caret, 24], [T.caret + 1, 16]]);

    // ------------------------------------------------------------ 1. the sentence
    const sentEl = h('div', { style: { fontSize: '48px', fontWeight: '500', lineHeight: '1.22', letterSpacing: '-0.02em', whiteSpace: 'nowrap', color: C.ink }, html: SENT.map((l) => `<div>${l.split(' ').map((w) => `<span class="w" style="display:inline-block">${[...w].map((c) => `<span class="c" style="display:inline-block">${esc(c)}</span>`).join('')}</span>`).join(' ')}</div>`).join('') });
    const sm = measure(sentEl, null); document.body.append(sentEl); sentEl.style.position = 'absolute'; sentEl.style.left = '0'; sentEl.style.top = '0';
    const wordRects = [...sentEl.querySelectorAll('.w')].map((w) => { const r = w.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, text: w.textContent }; });
    sentEl.remove(); const S0 = [-(sm.w + 130) / 2 + 40, -sm.h / 2];
    const bubbleDim = measure(h('div', { class: 'k-bubble', html: SENT.join('<br>') }), null); const bubbleHome = [600 - bubbleDim.w / 2, -330, ZT];
    const text = SENT.join(' '); const ty1 = typist(SENT[0], { t0: T.type0, t1: 4.35, seed: 11, stage, x: 0.4 }); const ty2 = typist(` ${SENT[1]}`, { t0: 5.1, t1: T.type1, seed: 23, stage, x: 0.4 });
    const typing = { times: [...ty1.times, ...ty2.times], count: (t) => ty1.count(t) + ty2.count(t), end: ty2.end };
    let ci = 0; const words = wordRects.map((r, wi) => {
      const el = h('div', { style: { fontSize: '48px', fontWeight: '500', lineHeight: '1.22', letterSpacing: '-0.02em', whiteSpace: 'nowrap', color: C.ink }, html: [...r.text].map((c) => `<span style="display:inline-block;opacity:0">${esc(c)}</span>`).join('') });
      const s = stage.sheet(el, { w: r.w, h: r.h, pos: [S0[0] + r.x + r.w / 2, S0[1] + r.y + r.h / 2, 0] }); const first = ci; ci += r.text.length + 1;
      return { s, r, first, spans: [...el.children], ends: [...el.children].map((sp) => sp.offsetLeft + sp.offsetWidth), home: [S0[0] + r.x + r.w / 2, S0[1] + r.y + r.h / 2, 0], wi };
    });
    // caret positions: after n typed characters
    const caretAt = (n) => { if (n <= 0) { return [words[0].home[0] - words[0].r.w / 2, words[0].home[1]]; }
      for (let i = words.length - 1; i >= 0; i--) { const w = words[i]; if (n > w.first) { const k = Math.min(n - w.first, w.r.text.length); const extra = n - w.first > w.r.text.length ? 11 : 0; return [w.home[0] - w.r.w / 2 + w.ends[k - 1] + extra, w.home[1]]; } }
      return [0, 0]; };
    const bubbleSlot = (w) => [bubbleHome[0] - bubbleDim.w / 2 + 48 + w.r.x + w.r.w / 2, bubbleHome[1] - bubbleDim.h / 2 + 34 + w.r.y + w.r.h / 2, ZT + 3];
    const caretLive = (t) => { const n = typing.count(t); if (n <= 0) { return caretAt(0); } if (n >= typing.times.length) { return caretAt(n); } const a = caretAt(n); const b = caretAt(n + 1); if (Math.abs(a[1] - b[1]) > 1) { return a; } const u = clamp((t - typing.times[n - 1]) / (typing.times[n] - typing.times[n - 1])); return [lerp(a[0], b[0], u), a[1]]; };
    const caretSmooth = (t) => { let x = 0; let y = 0; const N = 181; for (let i = 0; i < N; i++) { const c = caretLive(t + (i / (N - 1) - 0.5) * 0.9); x += c[0] / N; y += c[1] / N; } return [x, y]; };
    const wideP = [40, 0, 1300]; const wideT = [40, 0, 0];
    open.pos = (t) => { const c = caretSmooth(t); const w = prog(t, T.type1 + 0.15, 1.5, E.io3); const d = key(t, [[0, 400], [T.type0 + 0.6, 600, E.io2], [T.type1, 640, E.lin]]); return mix([c[0] - 250, c[1] + 46, d], [wideP[0], wideP[1], lerp(1420, 1300, prog(t, T.type1, T.click - T.type1))], w); };
    open.tgt = (t) => { const c = caretSmooth(t); const w = prog(t, T.type1 + 0.15, 1.5, E.io3); return mix([c[0] - 70, c[1], 0], wideT, w); };
    const caret = stage.sheet(h('div', { style: { width: '5px', height: '54px', background: C.ink, borderRadius: '2px' } }), { w: 5, h: 54 });
    const sendPos = [S0[0] + sm.w + 78, S0[1] + sm.h - 30, 0];
    const send = stage.sheet(h('div', { style: { width: '84px', height: '84px', borderRadius: '50%', background: C.ink, display: 'grid', placeItems: 'center' }, html: arrowUp(40) }), { w: 84, h: 84, pos: sendPos, shadow: { z: -40, strength: 0.22, soft: 8, radius: 42 } });
    stage.cue(T.btn, 'pop', 0.4, 0.75); stage.cue(T.ringPass - 0.5, 'lens', 0.8, 0.5, { dur: 1.0 }); stage.cue(T.ringPass, 'whoosh', 1, 0.5, { dur: 0.8 }); stage.cue(T.click + 0.55, 'whoosh', 0.9, 0.5, { dur: 0.9 }); stage.cue(T.door - 0.2, 'whoosh', 0.7, 0.5, { dur: 0.9 }); stage.cue(T.fixer + 0.4, 'wrench', 0.6, 0.3, { dur: 0.5 }); stage.cue(T.fixer + 1.4, 'wrench', 0.6, 0.3, { dur: 0.5 }); stage.cue(T.appr - 0.9, 'swell', 0.8, 0.5, { dur: 1.6 });
    const cur = cursor(stage, { size: 60, start: [1500, 1200] });
    const sendScreen = () => { const p = stage.project(sendPos); return [p.x + 4, p.y + 6]; };
    cur.move(T.btn + 0.15, T.click - 0.28, sendScreen, { bow: 0.16 });
    acts.push((t) => {
      const n = typing.count(t);
      for (const w of words) { w.spans.forEach((sp, i) => { const tt = typing.times[w.first + i]; const a = t >= tt ? 1 : 0; const y = t >= tt ? (1 - spring(t - tt, 9, 0.6)) * 14 : 0; const st = `${a}|${y.toFixed(1)}`; if (sp._s !== st) { sp._s = st; sp.style.opacity = a; sp.style.transform = `translateY(${y.toFixed(1)}px)`; } });
        // the fall: the camera drops into the sentence until the words loom around it, then they pull ahead and take their places in the bubble
        const slot = bubbleSlot(w); const e = prog(t, T.click + 0.35 + w.wi * 0.02, 1.2, E.io3); const land = prog(t, T.click + 0.95 + w.wi * 0.02, 0.72, E.io2); const cz = camPos(t)[2];
        const z = t < T.click ? 0 : lerp(Math.min(0, cz - fallD(t) - (w.wi % 3) * 50 * Math.sin(Math.PI * e)), slot[2], land); const tum = Math.sin(Math.PI * e);
        w.s.set({ pos: [lerp(w.home[0], slot[0], e) + (w.home[0] - 40) * 0.5 * tum, lerp(w.home[1], slot[1], e) + (w.home[1] + 10) * 1.6 * tum, z], rot: [tum * 38 * (w.wi % 2 ? 1 : -1), tum * (w.home[0] - 40) * 0.13, tum * 7 * (w.wi % 2 ? -1 : 1)], visible: t < T.bubble + 0.06, opacity: 1 }); }
      const cp = caretAt(n); const idle = t < T.type0 || t > typing.end + 0.3 || (t > ty1.end + 0.3 && t < 5.1); const blink = idle ? ((t + 0.02) % 0.6 < 0.33 ? 1 : 0) : 1;
      caret.set({ pos: [cp[0] + 5, cp[1], 0], opacity: blink * (t < T.click ? 1 : 0), visible: t < T.click + 0.1 });
      const bs = spring(t - T.btn, 4.2, 0.5) * (1 - 0.12 * cur.press(t)) * (1 - prog(t, T.click + 0.02, 0.16, E.in2));
      send.set({ scale: Math.max(bs, 0.001), visible: t > T.btn && t < T.click + 0.2, pos: [sendPos[0], sendPos[1], 20 - 16 * cur.press(t)] });
    });

    // ------------------------------------------------------------ the dab: the task, travelling
    const dabEl = h('div', { style: { width: '60px', height: '60px', borderRadius: '50%', background: C.orange } });
    const dab = stage.sheet(dabEl, { w: 60, h: 60, order: 30 });
    const hops = []; // { t0, t1, from, to, arc, s0, s1 }
    const hop = (t0, t1, from, to, { arc = [0, -200, 0], s0 = 1, s1 = 1, ease = E.io3, strength = 0.6 } = {}) => { hops.push({ t0, t1, from, to, arc, s0, s1, ease }); stage.cue(t0, 'dab_throw', strength, 0.5); stage.cue(t1, 'dab_land', strength, 0.5); };
    const val = (p, t) => (typeof p === 'function' ? p(t) : p);

    // ------------------------------------------------------------ 2. the thread (cards from behind the camera)
    const fromBehind = (t0, off) => { const p = camPos(t0); return [p[0] + off[0], p[1] + off[1], p[2] + off[2]]; };
    const fly = (sheet, { land, dur = 1.0, to, off = [500, -300, 350], rot0 = [50, -70, 30], rot1 = [0, 0, 0], arc = [0, -120, 0], x = 0.5, strength = 0.6, f = 2.4, z = 0.6, from = null }) => {
      const t0 = land - dur * 0.62; const fl = flight({ t0, dur, from: { pos: from ?? fromBehind(t0, off), rot: rot0 }, to: { pos: to, rot: rot1 }, arc, stage, x, strength, f, z });
      const act = (t) => { const p = fl(t); sheet.set({ pos: p.pos, rot: p.rot, visible: t >= t0 }); }; acts.push(act); return { t0, fl };
    };
    const bubbleEl = h('div', { class: 'k-bubble', html: SENT.join('<br>') }); const bubble = mount(stage, bubbleEl, { shadow: wall(ZT), shade: 0.5 });
    stage.cue(T.bubble, 'land', 0.9, 0.65); stage.cue(T.click + 1.0, 'flyby', 0.7, 0.4, { dur: 0.6 }); stage.cue(T.click + 1.25, 'flyby', 0.5, 0.7, { dur: 0.5 });
    acts.push((t) => { const b = spring(t - (T.bubble - 0.06), 3.2, 0.5); bubble.set({ pos: [bubbleHome[0], bubbleHome[1], ZT], scale: 1 + 0.05 * ring(t - T.bubble, 3, 7), opacity: prog(t, T.bubble - 0.06, 0.1), visible: t >= T.bubble - 0.06 }); });
    const avH = avatar('handoff', { size: 150, stage, x: 0.2 }); const sH = stage.sheet(avH.el, { w: 150, h: 150, pos: H, shadow: { z: ZT - 70, strength: 0.16, soft: 10, radius: 60 } });
    avH.go('thinking', T.dabH + 0.05); avH.go('working', T.hrow + 0.1); avH.go('done', T.dabI - 0.5);
    const hrow = mount(stage, row({ name: 'Handoff', line: 'Four of us are on it.' }), { shadow: wall(ZT), shade: 0.5 });
    fly(hrow, { land: T.hrow, to: [H[0] + 110 + hrow.w / 2, H[1], ZT], off: [-500, 380, 420], rot0: [-50, 60, -22], x: 0.35 });
    const chipNames = ['Investigator', 'Fixer', 'QA', 'Release']; let cx = H[0] + 110; const chips = chipNames.map((n, i) => {
      const s = mount(stage, h('div', { class: 'k-chip k-card', style: { background: '#fff' }, html: `<span>${n}</span>` }), { shadow: { ...wall(ZT), radius: 40, strength: 0.14 }, shade: 0.5 });
      const to = [cx + s.w / 2, H[1] + 170, ZT]; cx += s.w + 22; fly(s, { land: T.chips + i * 0.15, dur: 0.8, to, off: [[-700, 300, 300], [300, 520, 380], [640, 420, 300], [900, -200, 340]][i], rot0: [[40, 70, -30], [-60, -30, 20], [50, -60, -25], [-30, -80, 30]][i], x: 0.3 + i * 0.12, strength: 0.35, f: 3.2 }); return s; });
    const avI = avatar('investigator', { size: 150, stage, x: 0.2, dabOn: (t) => t < T.leaveI }); const sI = stage.sheet(avI.el, { w: 150, h: 150, pos: I, shadow: { z: ZT - 70, strength: 0.16, soft: 10, radius: 60 }, dof: true });
    avI.go('thinking', T.dabI); avI.go('working', T.dabI + 0.35);
    const irow = mount(stage, row({ name: 'Investigator', line: 'Reading the checkout page', mute: true }), { shadow: wall(ZT), shade: 0.5 });
    fly(irow, { land: T.irow, to: [I[0] + 110 + irow.w / 2, I[1], ZT], off: [640, 300, 380], rot0: [55, -50, 20], x: 0.4 });
    acts.push((t) => { avH.draw(t); avI.draw(t);
      sH.set({ scale: Math.max(0.001, spring(t - T.dabH, 3.4, 0.55)), visible: t >= T.dabH });
      sI.set({ scale: Math.max(0.001, spring(t - T.dabI, 3.4, 0.55)), visible: t >= T.dabI, shadow: { z: ZT - 70, strength: 0.16 * (1 - prog(t, T.leaveI, 0.45)), soft: 10, radius: 60 } }); });

    // ------------------------------------------------------------ 3. the code, the diff
    const L = (n, text, k = '') => ({ n, text, k });
    const codeLines = [L(41, '.cookie-bar {'), L(42, '  position: fixed;'), L(43, '  bottom: 0;', 'x'), L('', '  top: 0;', 'new'), L(44, '  z-index: 50;'), L(45, '}')];
    const codeEl = code({ file: 'checkout.css', note: '', lines: codeLines }); const codeS = mount(stage, codeEl, { w: 1180, pos: [CODE[0] - 590, CODE[1], ZC], shadow: wall(ZC), shade: 0.35, anchor: [0, 0.5] });
    const lnEls = [...codeEl.querySelectorAll('.ln')]; const hitLn = lnEls[2]; const newLn = lnEls[3]; const newSpan = newLn.querySelector('span'); const note = codeEl.querySelector('.k-file span:last-child');
    newLn.style.overflow = 'hidden'; const lnH = 68;
    const addType = typist('  top: 0;', { t0: T.add0, t1: T.add1, seed: 5, stage, x: 0.4 });
    const hitTop = hitLn.offsetTop; const hitY = () => CODE[1] - codeS.h / 2 + hitTop + lnH / 2;
    const frow = (name, line, mute) => mount(stage, row({ name, line, mute }), { shadow: wall(ZC), shade: 0.5 });
    const capY = CODE[1] + codeS.h / 2 + 125; const capX = CODE[0] - 590 + 185;
    const found = frow('Investigator', 'Found it. The cookie bar covers the button.'); fly(found, { land: T.found, to: [capX + found.w / 2, capY, ZC + 20], off: [-300, 500, 500], rot0: [-60, 40, -16], x: 0.5 });
    const avI2 = avatar('investigator', { size: 150, first: 'working', stage, x: 0.2 }); avI2.go('done', T.found - 0.1); const sI2 = stage.sheet(avI2.el, { w: 150, h: 150, pos: [capX - 100, capY, ZC + 50], shadow: { z: ZC - 70, strength: 0.16, soft: 10, radius: 60 } });
    const fixing = frow('Fixer', 'Moving the bar out of the way', true); const fixedRow = frow('Fixer', 'Fixed. One file changed.');
    fly(fixing, { land: T.fixer + 0.3, to: [capX + fixing.w / 2, capY, ZC + 20], off: [500, 420, 500], rot0: [50, -60, 20], x: 0.5 });
    const avF = avatar('fixer', { size: 150, stage, x: 0.2 }); avF.go('working', T.fixer + 0.1); avF.go('done', T.fixed); const sF = stage.sheet(avF.el, { w: 150, h: 150, pos: [capX - 100, capY, ZC + 50], shadow: { z: ZC - 70, strength: 0.16, soft: 10, radius: 60 } });
    stage.cue(T.hit, 'stamp', 0.9, 0.4); stage.cue(T.del, 'stamp', 0.5, 0.4); stage.cue(T.fixed, 'stamp', 0.8, 0.4);
    acts.push((t) => { avI2.draw(t); avF.draw(t);
      const hit = t >= T.hit; const del = t >= T.del; hitLn.className = `ln ${del ? 'del' : hit ? 'hit' : ''}`; hitLn.querySelector('span').style.textDecoration = del ? 'line-through' : 'none'; hitLn.querySelector('b').textContent = del ? '−' : '43';
      const open = prog(t, T.del + 0.1, 0.35, E.out3); newLn.style.height = `${(lnH * open).toFixed(1)}px`; newLn.className = `ln ${open > 0 ? 'add' : ''}`; newLn.querySelector('b').textContent = '+'; newSpan.textContent = addType.text(t);
      note.textContent = t >= T.fixed ? '1 file changed' : '';
      // the investigator's row leaves toward the camera when the fixer arrives; the door opens after the fix
      const out = prog(t, T.toFixer + 0.1, 0.75, E.in3); if (t > T.toFixer + 0.1) { const b = found.pos; found.set({ pos: [capX + found.w / 2 - 900 * out, capY + 260 * out, ZC + 20 + 1700 * out], rot: [30 * out, 70 * out, -18 * out], visible: out < 1 }); }
      sI2.set({ scale: Math.max(0.001, spring(t - (T.found - 0.25), 3.4, 0.55)) * (1 - prog(t, T.toFixer, 0.25, E.in2)), visible: t >= T.found - 0.25 && t < T.toFixer + 0.3 });
      sF.set({ scale: Math.max(0.001, spring(t - T.fixer, 3.4, 0.55)), visible: t >= T.fixer });
      const sw = t < T.fixed ? 0 : 1; fixing.visible = fixing.visible && !sw; fixedRow.set({ pos: [capX + fixedRow.w / 2, capY, ZC + 20 + 60 * ring(t - T.fixed, 3, 5)], visible: !!sw });
      if (sw) { fixing.visible = false; }
      // door: code sheet hinged on its right edge swings toward the camera as we leave through it
      const door = prog(t, T.door - 0.95, 1.1, E.io3); codeS.set({ rot: [0, 100 * door, 0], pos: [CODE[0] - 590, CODE[1], ZC], visible: t > T.irow && t < T.qa + 1 });
      const away = prog(t, T.door - 1.0, 0.8, E.in3); if (away > 0) { fixedRow.set({ pos: [capX + fixedRow.w / 2 - 300 * away, capY + 700 * away, ZC + 20 + 900 * away], rot: [-50 * away, 20 * away, -12 * away] }); sF.set({ pos: [capX - 100 - 380 * away, capY + 640 * away, ZC + 50 + 900 * away] }); } else { sF.set({ pos: [capX - 100, capY, ZC + 50] }); }
    });

    // ------------------------------------------------------------ 4. six phones
    const miniPhone = (w, hh) => h('div', { style: { width: `${w}px`, height: `${hh}px`, background: C.ink, borderRadius: `${w * 0.17}px`, padding: `${w * 0.045}px` }, html: `<div style="background:#fff;border-radius:${w * 0.13}px;height:100%;position:relative;overflow:hidden"><div style="height:${hh * 0.085}px;background:${C.soft}"></div><div style="margin:${hh * 0.07}px ${w * 0.1}px 0;height:${hh * 0.035}px;width:46%;background:${C.ink};border-radius:99px"></div>${[0.62, 0.74, 0.5].map((q) => `<div style="margin:${hh * 0.05}px ${w * 0.1}px 0;height:${hh * 0.024}px;width:${q * 80}%;background:${C.line};border-radius:99px"></div>`).join('')}<div style="position:absolute;left:${w * 0.09}px;right:${w * 0.09}px;bottom:${hh * 0.07}px;height:${hh * 0.115}px;background:${C.orange};border-radius:${hh * 0.03}px"></div></div>` });
    const sizes = [[170, 330], [190, 390], [205, 430], [220, 450], [240, 470], [330, 440]]; const totalW = sizes.reduce((a, s) => a + s[0], 0) + 5 * 44; let px = QA[0] - totalW / 2;
    const phones = sizes.map(([w, hh], i) => { const s = stage.sheet(miniPhone(w, hh), { w, h: hh, shadow: { ...wall(ZQ), radius: 30 }, shade: 0.5 }); const home = [px + w / 2, QA[1] - 90 + (470 - hh) / 2, ZQ + 40]; px += w + 44;
      const tk = stage.sheet(h('div', { style: { width: '120px', height: '120px', borderRadius: '50%', background: C.ink, display: 'grid', placeItems: 'center' }, html: tick(72, C.paper, 3.6) }), { w: 120, h: 120, parent: s, pos: [0, -hh * 0.08, 30] });
      const tt = T.ticks + i * 0.3; stage.cue(tt, 'stamp', 0.6 + i * 0.06, 0.2 + i * 0.12); stage.cue(tt - 0.12, 'press', 0.35, 0.2 + i * 0.12);
      const t0 = T.fixed - 0.2; const tu = T.qa - 0.6 + i * 0.08; if (i % 2 === 0) { stage.cue(tu + 0.3, 'land', 0.4, 0.2 + i * 0.12); } const fl = (t) => { const u = ring(t - tu, 2.6, 4.5); return { pos: [home[0], home[1] - 46 * Math.abs(u), home[2] + 150 * u], rot: [-14 * u, 0, 3 * u * (i % 2 ? 1 : -1)] }; };
      return { s, tk, home, tt, fl, t0, i }; });
    const avQ = avatar('qa', { size: 150, stage, x: 0.2 }); avQ.go('working', T.qa + 0.3); avQ.go('done', T.qaDone);
    const qcapY = QA[1] + 295; const qcapX = QA[0] - 560; const sQ = stage.sheet(avQ.el, { w: 150, h: 150, pos: [qcapX, qcapY, ZQ + 50], shadow: { z: ZQ - 70, strength: 0.16, soft: 10, radius: 60 } });
    const qrow1 = mount(stage, row({ name: 'QA', line: 'Pressing the button on six phones', mute: true }), { shadow: wall(ZQ), shade: 0.5 }); const qrow2 = mount(stage, row({ name: 'QA', line: 'Works on 6 of 6 phones.' }), { shadow: wall(ZQ), shade: 0.5 });
    fly(qrow1, { land: T.qa + 0.3, to: [qcapX + 100 + qrow1.w / 2, qcapY, ZQ + 20], off: [-420, 460, 480], rot0: [-55, 50, -18], x: 0.4 });
    stage.cue(T.qaDone, 'stamp', 0.9, 0.5);
    acts.push((t) => { avQ.draw(t); sQ.set({ scale: Math.max(0.001, spring(t - T.qa, 3.4, 0.55)), visible: t >= T.qa });
      const gone = prog(t, T.qaDone + 1.3, 1.0, E.in2);
      for (const p of phones) { const f = p.fl(t); const hit = t - p.tt; const press = hit > -0.14 && hit < 0 ? (hit + 0.14) / 0.14 : 0; const rec = hit >= 0 ? ring(hit, 4.2, 7) : 0;
        p.s.set({ pos: [f.pos[0], f.pos[1] + 500 * gone * (1 + p.i * 0.1), f.pos[2] - 26 * press - 70 * rec], rot: [f.rot[0] - 5 * rec + 30 * gone, f.rot[1], f.rot[2]], visible: t >= p.t0 && t < T.appr + 0.4 });
        const k = hit < 0 ? 0 : 1 + 0.7 * Math.exp(-hit * 16) * Math.cos(hit * 20); p.tk.set({ scale: Math.max(k, 0.001), visible: hit >= 0, pos: [0, -p.s.h * 0.08, 30 + 120 * Math.exp(-hit * 22)] }); }
      const sw = t >= T.qaDone; if (sw) { qrow1.visible = false; } qrow2.set({ pos: [qcapX + 100 + qrow2.w / 2, qcapY, ZQ + 20 + 60 * ring(t - T.qaDone, 3, 5)], visible: sw && t < T.appr + 0.4 });
    });

    // ------------------------------------------------------------ 5. the approval, the hold, the click
    const apEl = approval({ eyebrow: 'Release is waiting for you', q: 'Ship it?', d: 'Fix is in. Reviewed, and tested on six phones.', yes: 'Ship it', no: 'Not yet' });
    const ap = mount(stage, apEl, { w: 1040, shadow: { ...wall(ZA), strength: 0.26, soft: 22 }, shade: 0.5 }); const apHome = [AP[0], AP[1], ZA + 20];
    const yes = apEl.querySelector('[data-yes]'); stage.cue(T.appr, 'land', 1, 0.6); acts.push((t) => { const u = spring(t - (T.appr - 1.05), 1.5, 0.7); ap.set({ pos: [apHome[0], apHome[1] - 120 * (1 - u), apHome[2] + 200 * (1 - u)], rot: [-62 * (1 - u), 34 * (1 - u), 10 * (1 - u)], visible: t > T.qaDone + 1 }); });
    const avR = avatar('release', { size: 190, stage, x: 0.25 }); avR.go('thinking', T.appr - 0.4); avR.go('question', T.ask - 0.3); avR.go('working', T.ship + 1.45); avR.go('done', T.dock + 0.9);
    const sR = stage.sheet(avR.el, { w: 190, h: 190, pos: REL, dof: false, shadow: { z: ZA - 70, strength: 0.16, soft: 12, radius: 70 } });
    const yr = { x: yes.offsetLeft + yes.offsetWidth / 2, y: yes.offsetTop + yes.offsetHeight / 2 };
    const yesScreen = () => { const p = stage.screenOf(ap, [yr.x, yr.y]); return [p.x - 6, p.y + 8]; };
    cur.move(T.ship - 1.5, T.ship - 0.32, yesScreen, { bow: -0.14 }); cur.click(T.click); cur.click(T.ship, 1);
    cur.move(T.ship + 0.5, T.ship + 1.4, [2100, 700], { bow: 0.1, over: 0 });
    // paper for the fold: the card creases shut, and every sheet we passed comes back and folds into the boat
    const paper = (w, hh, r = 30, col = '#fff') => h('div', { style: { width: `${w}px`, height: `${hh}px`, background: col, borderRadius: `${r}px`, boxShadow: '0 0 0 1.5px rgba(28,27,25,.07)' } });
    const ghosts = [bubble, hrow, codeS, found, phones[1].s, chips[0], qrow2, phones[4].s, fixedRow].map((src, i) => {
      const s = stage.sheet(src.content.cloneNode(true), { w: src.w, h: src.h, shade: 0.5, visible: false }); s.segment(6, i % 2 ? 'y' : 'x'); const a = (i / 9) * Math.PI * 2 + 0.7; return { s, i, a, t0: T.ship + 0.75 + i * 0.07 }; });
    for (const g of ghosts) { if (g.i % 2 === 0) { stage.cue(g.t0 + 0.1, 'flyby', 0.35 + (g.i % 3) * 0.1, 0.5 + 0.4 * Math.cos(g.a), { dur: 0.5 }); } }
    for (const q of [0.6, 1.2]) { stage.cue(T.ship + q, 'fold', 0.9, 0.6); } stage.cue(T.ship + 1.8, 'land', 0.8, 0.4);
    acts.push((t) => { avR.draw(t);
      const press = cur.press(t) * (t > T.ship - 0.2 && t < T.ship + 0.4 ? 1 : 0); yes.style.transform = `scale(${(1 - 0.05 * press).toFixed(4)})`; yes.style.background = t >= T.ship ? C.orange : C.ink;
      sR.set({ scale: Math.max(0.001, spring(t - (T.appr - 0.5), 3.2, 0.55)), visible: t >= T.appr - 0.5 });
      if (t >= T.ship + 0.22) { if (!ap.segs) { ap.back = '#E6E2DA'; ap.segment(4, 'x', 0); }
        const f1 = prog(t, T.ship + 0.24, 0.36, E.in2) + 0.035 * ring(t - T.ship - 0.6, 5, 9); const f2 = prog(t, T.ship + 0.84, 0.36, E.in2) + 0.035 * ring(t - T.ship - 1.2, 5, 9); ap.creases = [f2 * -178, f1 * 178, f2 * -178];
        const sh = prog(t, T.ship + 1.32, 0.5, E.io3); const tum = prog(t, T.ship + 1.3, 0.5, E.in2);
        ap.set({ pos: mix([apHome[0] - ap.w / 2, apHome[1], apHome[2]], [REL[0] - 10, REL[1] + 20, REL[2] - 10], sh).map((v, i) => v + [0, -120, 260][i] * Math.sin(Math.PI * sh)), anchor: [0, 0.5], scale: 1 - 0.9 * sh, rot: [0, 0, -120 * tum], opacity: 1 - prog(t, T.ship + 1.72, 0.1), shadow: null }); }
      else if (ap.segs) { ap.unsegment(); ap.set({ anchor: [0.5, 0.5], scale: 1, opacity: 1, shadow: { ...wall(ZA), strength: 0.26, soft: 22 } }); }
      const cp = camPos(Math.max(t, T.ship));
      for (const g of ghosts) { const u = prog(t, g.t0, 0.85, E.lin); const e = E.io3(u); const from = [cp[0] + Math.cos(g.a) * 1500, cp[1] + Math.sin(g.a) * 900, cp[2] + 300]; const to = [REL[0], REL[1] + 20, REL[2] - 20];
        g.s.set({ pos: mix(from, to, e).map((v, i) => v + [0, -260, 0][i] * Math.sin(Math.PI * e)), rot: [200 * (1 - e) * Math.sin(g.a), 240 * (1 - e) * Math.cos(g.a), 90 * (1 - e)], scale: 1 - 0.95 * E.in2(u), curl: 520 * E.in2(u), visible: u > 0 && u < 1 }); }
    });

    // ------------------------------------------------------------ 6. the boat sails to the phone
    const phW = 640; const phH = 1300; const scr = h('div', { style: { position: 'absolute', inset: '0', fontSize: '50px', letterSpacing: '-0.025em' }, html: `
      <div class="ck" style="background:${C.soft};padding:30px 44px;display:flex;justify-content:space-between;align-items:center;font-size:40px;font-weight:520;color:${C.inkSoft}"><span>We use cookies</span><span style="background:#fff;border-radius:99px;padding:8px 30px;font-weight:600;color:${C.ink}">OK</span></div>
      <div style="padding:56px 48px 0"><div style="font-size:84px;font-weight:640;letter-spacing:-0.045em">Your bag</div>
      <div style="display:flex;gap:30px;align-items:center;margin-top:56px"><div style="width:150px;height:150px;border-radius:30px;background:${C.soft}"></div><div><div style="font-weight:600">Wool socks</div><div style="color:${C.mute};font-size:42px;margin-top:6px">Grey, 2 pairs</div></div></div>
      <div style="display:flex;gap:30px;align-items:center;margin-top:36px"><div style="width:150px;height:150px;border-radius:30px;background:${C.soft}"></div><div><div style="font-weight:600">Rain jacket</div><div style="color:${C.mute};font-size:42px;margin-top:6px">Ink, medium</div></div></div>
      <div style="display:flex;justify-content:space-between;margin-top:60px;padding-top:40px;border-top:3px solid ${C.line};font-weight:600;font-size:56px"><span>Total</span><span>$148</span></div></div>
      <div class="btn" style="position:absolute;left:44px;right:44px;bottom:64px;height:150px;border-radius:44px;background:${C.ink};color:${C.paper};display:grid;place-items:center;font-size:64px;font-weight:620;letter-spacing:-0.03em"><span class="lab">Checkout</span></div>` });
    const phEl = h('div', { class: 'k-phone', style: { width: `${phW}px`, height: `${phH}px` } }, h('div', { class: 'scr' }, scr)); const ph = stage.sheet(phEl, { w: phW, h: phH, pos: PH, shadow: { z: ZA - 160, strength: 0.24, soft: 40, radius: 90, spread: 0.2 }, shade: 0.4 });
    const btn = scr.querySelector('.btn'); const lab = scr.querySelector('.lab'); const btnW = [PH[0], PH[1] + phH / 2 - 20 - 64 - 75, ZA];
    const sea = stage.sheet(h('div', { style: { width: '4200px', height: '14px', background: C.ink, borderRadius: '9px', transformOrigin: '0 50%' } }), { w: 4200, h: 14, pos: [REL[0] + 2000, REL[1] + 112, ZA + 10] });
    const touch = stage.sheet(h('div', { style: { width: '150px', height: '150px', borderRadius: '50%', background: 'rgba(28,27,25,.30)', boxShadow: 'inset 0 0 0 5px rgba(245,243,239,.9), 0 0 0 3px rgba(28,27,25,.35)' } }), { w: 150, h: 150, dof: false });
    stage.cue(T.sail - 0.5, 'boat', 0.7, 0.4, { dur: T.dock - T.sail + 0.5 }); stage.cue(T.press, 'press', 1, 0.5); stage.cue(T.press + 0.3, 'tick', 1, 0.5);
    acts.push((t) => {
      const bx = boatX(t); const moving = t > T.sail - 0.5 && t < T.dock; const bob = moving ? Math.sin((t - T.sail) * 5.2) : 0; const leave = prog(t, T.dock + 1.0, 1.3, E.in2);
      if (t >= T.ship + 1.4) { sR.set({ pos: [bx - leave * 0, REL[1] + bob * 10 + 400 * 0, REL[2]], rot: [0, 0, bob * 3.5 - 4 * prog(t, T.sail - 0.5, 0.5) * (1 - prog(t, T.dock - 0.5, 0.5))], opacity: 1 - prog(t, T.pull + 0.2, 0.5) }); }
      const drawn = prog(t, T.boat - 0.1, T.dock - T.boat, E.io2); sea.content.style.transform = `scaleX(${Math.max(0.0001, (boatX(t) + 260 - REL[0] + 170) / 4200 * (t > T.boat - 0.1 ? 1 : 0)).toFixed(5)})`; sea.set({ pos: [REL[0] - 170 + 2100, REL[1] + 112, ZA + 10], visible: t > T.boat - 0.1, opacity: 1 - prog(t, T.pull + 0.1, 0.5) });
      ph.set({ visible: t > T.boat, rot: [0, key(t, [[T.sail, -34], [T.dock + 0.2, 0, E.out3]]), 0], pos: [PH[0], PH[1], ZA - 40 * (t > T.press - 0.1 ? ring(t - T.press, 3.5, 6) : 0)] });
      const ready = t >= T.dock + 0.42; const pressed = t >= T.press; const dn = t > T.press - 0.12 && t < T.press + 0.16 ? 1 : 0;
      btn.style.background = ready ? C.orange : C.ink; btn.style.transform = `scale(${(1 + 0.06 * ring(t - T.dock - 0.42, 4, 7) - 0.045 * dn).toFixed(4)})`;
      const done = t >= T.press + 0.3; const ls = done ? `<span style="display:flex;gap:22px;align-items:center">${tick(64, '#fff', 3.4)}Order placed</span>` : 'Checkout'; if (lab._v !== ls) { lab._v = ls; lab.innerHTML = ls; } lab.style.transform = done ? `scale(${(0.6 + 0.4 * spring(t - T.press - 0.3, 4, 0.5)).toFixed(4)})` : 'none';
      const tin = prog(t, T.press - 0.7, 0.55, E.out3); const tp = mix([btnW[0] + 420, btnW[1] + 500, ZA + 420], [btnW[0] + 40, btnW[1] + 10, ZA + 90], tin); const dnz = t > T.press - 0.14 ? 70 * prog(t, T.press - 0.14, 0.14, E.in2) * (1 - prog(t, T.press + 0.12, 0.3, E.out2)) : 0; const tout = prog(t, T.press + 0.45, 0.5, E.in2);
      touch.set({ pos: [tp[0] + 300 * tout, tp[1] + 420 * tout, tp[2] - dnz + 300 * tout], scale: 1 - 0.1 * (dnz / 70), opacity: Math.min(tin * 1.4, 1) * (1 - tout), visible: t > T.press - 0.7 && t < T.press + 1, shadow: { on: ph, strength: 0.3, soft: 6, radius: 75, spread: 0.3 } });
    });

    // dab route
    const hOf = (s, o = [0, 0]) => () => [s.pos[0] + o[0], s.pos[1] + o[1], s.pos[2] + 14];
    hop(T.click + 0.03, T.dabH, [sendPos[0], sendPos[1], 20], [H[0] - 22, H[1] - 28, H[2] + 12], { arc: [0, -420, 0], s0: 0.8, s1: 0.7, ease: E.io2, strength: 1 });
    hop(T.dabI - 0.6, T.dabI, [H[0] - 22, H[1] - 28, H[2] + 12], [I[0] + 26, I[1] + 28, I[2] + 12], { arc: [-150, 0, 260], s0: 0.6, s1: 0.6 });
    const hitW = () => [CODE[0] - 590 + 56, hitY(), ZC + 14];
    hop(T.leaveI, T.hit, [lensC[0], lensC[1], I[2] - 10], hitW, { arc: [240, -330, 0], s0: 0.55, s1: 0.62, ease: E.io2, strength: 1 });
    hop(T.toFixer, T.fixer, hitW, [capX - 100, capY - 26, ZC + 64], { arc: [-260, 0, 340], s0: 0.62, s1: 0.5 });
    hop(T.door - 1.0, T.qa - 0.1, [capX - 100, capY - 26, ZC + 64], [qcapX, qcapY + 12, ZQ + 64], { arc: [500, -300, 0], s0: 0.5, s1: 0.6, ease: E.io2, strength: 0.9 });
    hop(T.qaDone + 1.2, T.appr - 0.5, [qcapX, qcapY + 12, ZQ + 64], [REL[0], REL[1], REL[2] + 14], { arc: [-500, 200, 500], s0: 0.6, s1: 0.7, ease: E.io2, strength: 0.9 });
    hop(T.dock, T.dock + 0.42, () => [boatX(T.dock) + 26, REL[1] - 5, REL[2] + 14], [btnW[0] - 150, btnW[1], ZA + 10], { arc: [0, -360, 200], s0: 0.6, s1: 0.5 });
    const dabShow = [[T.click + 0.03, T.dabH + 0.12], [T.dabI - 0.6, T.dabI + 0.1], [T.leaveI, T.toFixer + 0.0001], [T.toFixer, T.fixer + 0.1], [T.door - 1.0, T.qa], [T.qaDone + 1.2, T.appr - 0.4], [T.dock, T.dock + 0.5]];
    acts.push((t) => { let on = false; for (const [a, b] of dabShow) { if (t >= a && t < b) { on = true; } } if (!on) { dab.visible = false; return; }
      let hp = hops[0]; for (const q of hops) { if (t >= q.t0) { hp = q; } } const u = hp.ease(clamp((t - hp.t0) / (hp.t1 - hp.t0))); const a = val(hp.from, t); const b = val(hp.to, t); const bump = Math.sin(Math.PI * u);
      const land = t - hp.t1; const sq = land > 0 ? 1 + 0.5 * ring(land, 5, 9) : 1; const rest = hp === hops[2] && t > T.hit; dab.set({ visible: true, pos: mix(a, b, u).map((v, i) => v + hp.arc[i] * bump), scale: lerp(hp.s0, hp.s1, u) * sq * (rest ? 1 : 1), opacity: 1 }); });

    const early = [bubble, hrow, ...chips, irow, sH, sI, codeS, found, fixing, fixedRow, sI2, sF, qrow1, qrow2, sQ, ...phones.map((q) => q.s)];
    // ------------------------------------------------------------ 7. back to the caret
    const ex = PH[0]; const ey = PH[1]; const lineH = 150 * KS;
    const endText = (txt, size) => { const el = h('div', { class: 'k-head', style: { fontSize: `${size}px` }, html: [...txt].map((c) => (c === ' ' ? ' ' : `<span style="display:inline-block">${esc(c)}</span>`)).join('') }); return el; };
    const oneEl = endText('One sentence.', 150); const one = mount(stage, oneEl, { anchor: [0, 0.5], scale: KS, dof: false }); const oneSp = [...oneEl.querySelectorAll('span')]; const oneEnds = oneSp.map((sp) => sp.offsetLeft + sp.offsetWidth);
    const jobEl = h('div', { class: 'k-head', style: { fontSize: '150px' }, html: 'That was the whole job.'.split(' ').map((w) => `<span style="display:inline-block">${w.replace('.', `<i style="font-style:normal;color:${C.orange}">.</i>`)}</span>`).join(' ') }); const job = mount(stage, jobEl, { anchor: [0, 0.5], scale: KS, dof: false }); const jobSp = [...jobEl.querySelectorAll('span')]; const jobEnds = jobSp.map((sp) => sp.offsetLeft + sp.offsetWidth);
    const X0 = FX - (job.w / 2 - 60) * KS; const Y1 = FY - 115 * KS; const Y2 = Y1 + 168 * KS;
    const oneType = typist('One sentence.', { t0: T.one, t1: T.one + 0.85, seed: 4, stage, x: 0.4 });
    const caret2 = stage.sheet(h('div', { style: { width: '13px', height: '150px', background: C.ink, borderRadius: '4px' } }), { w: 13, h: 150, scale: KS, dof: false });
    const endEl = endCard({ line: '' }); const endS = mount(stage, endEl, { anchor: [0, 0.5], scale: KS * 0.8, dof: false });
    jobSp.forEach((sp, i) => stage.cue(T.whole + i * 0.3, 'tick', 0.6 + (i === 4 ? 0.3 : 0), 0.3 + i * 0.1)); stage.cue(T.endc, 'land', 0.6, 0.4); stage.cue(T.pull + 0.5, 'whoosh', 1, 0.5, { dur: 1.0 });
    acts.push((t) => {
      const n = oneType.count(t); oneSp.forEach((sp, i) => { const idx = i < 3 ? i : i + 1; const on = t >= oneType.times[idx]; sp.style.opacity = on ? 1 : 0; });
      const up = prog(t, T.endc - 0.25, 0.9, E.io3) * 0; one.set({ pos: [X0, Y1, ZA], visible: t >= T.one - 0.1 });
      let cx2 = 0; if (n > 0) { const idx = Math.min(n, 13); const map2 = idx <= 3 ? idx - 1 : idx === 4 ? 2 : idx - 2; cx2 = oneEnds[Math.max(0, map2)] + (idx === 4 ? 36 : 0) + 8; }
      const toLine2 = prog(t, T.whole - 0.5, 0.35, E.io3); const idle = t > oneType.end + 0.2 || t < T.one; const blink = idle ? ((t + 0.02) % 0.6 < 0.33 ? 1 : 0) : 1;
      // the phone becomes the caret: it squeezes to a bar as it falls away
      const morph = prog(t, T.pull + 0.55, T.caret - T.pull - 0.55, E.io2); const cxw = X0 + cx2 * KS; const caretHome = [cxw + 6 * KS, Y1, ZA];
      ph.set({ scale: [1 - 0.955 * morph, 1 - 0.02 * morph], pos: mix([PH[0], PH[1], ZA], [X0 + 6 * KS, Y1, ZA], E.io3(morph)), opacity: 1 - prog(t, T.caret - 0.25, 0.22), shadow: morph > 0.5 ? null : ph.shadow });
      scr.style.opacity = (1 - prog(t, T.pull + 0.15, 0.3)).toFixed(3); scr.parentNode.style.background = t > T.pull + 0.12 ? C.ink : '#fff';
      const jw = jobSp.map((sp, i) => { const tt = T.whole + i * 0.3; const s = spring(t - tt, 3.6, 0.55); sp.style.opacity = t >= tt ? 1 : 0; sp.style.transform = `translateY(${((1 - s) * 60).toFixed(1)}px) rotate(${((1 - s) * -5).toFixed(2)}deg)`; return s; });
      job.set({ pos: [X0, Y2, ZA], visible: t >= T.whole - 0.1 });
      const lastW = jobEnds.filter((sp, i) => t >= T.whole + i * 0.3).at(-1); const c2x = lastW ? lastW + 14 : 0;
      const onL2 = t >= T.whole - 0.3; caret2.set({ pos: onL2 ? [X0 + (c2x + 6) * KS, Y2, ZA] : caretHome, opacity: (t < T.whole + 1.5 ? (onL2 && t < T.whole + 1.4 ? 1 : blink) : ((t - T.caret + 0.1) % 1.06 < 0.56 ? 1 : 0)) * (t >= T.caret - 0.25 ? 1 : 0) * (1 - prog(t, T.endc - 0.2, 0.2)), visible: t >= T.caret - 0.25 });
      const es = spring(t - T.endc, 2.6, 0.62); endS.set({ pos: [X0 + 4 * KS, Y2 + (275 + (1 - es) * 90) * KS, ZA], opacity: prog(t, T.endc, 0.25), visible: t >= T.endc });
    });

    return (t) => {
      cam.pos = t < T.click && open.pos ? open.pos(t) : camPos(t); cam.target = t < T.click && open.tgt ? open.tgt(t) : camTgt(t); cam.shake = shake(t); cam.roll = key(t, [[T.click, 0], [T.click + 0.7, -5], [T.bubble, 0, E.out3], [T.leaveI, 0], [T.ringPass, 7], [T.hit, 0, E.out3], [T.fixed, 0], [T.door, -6], [T.qa, 0, E.out3], [T.pull, 0], [T.pull + 0.9, 5], [T.caret, 0, E.out3]]);
      if (t < T.click) { const c = caretSmooth(t); const w = prog(t, T.type1 + 0.15, 1.5, E.io3); cam.focus = V3.len(V3.sub(mix([c[0], c[1], 0], [40, 0, 0], w), cam.pos)); } else if (t < T.bubble) { const fz = V3.dot(V3.sub([0, 0, ZT], cam.pos), V3.norm(V3.sub(cam.target, cam.pos))); cam.focus = lerp(fallD(t), fz, prog(t, T.click + 0.95, 0.72, E.io2)); } else cam.focus = Math.max(200, V3.dot(V3.sub(focusPt(t), cam.pos), V3.norm(V3.sub(cam.target, cam.pos)))); cam.aperture = key(t, [[0, 26], [T.click, 26], [T.click + 1.2, 75], [T.pull, 75], [T.caret - 0.3, 0]]) * (t < T.click ? 1 : clamp(cam.focus / 2400, 0.12, 1.6));
      for (const a of acts) { a(t); }
      if (t > T.boat + 0.1) { for (const q of early) { q.visible = false; } }
      cur.update(t, { opacity: t < T.click + 0.5 ? 1 - prog(t, T.click + 0.15, 0.3) : t > T.ship - 1.6 ? 1 - prog(t, T.ship + 0.3, 0.3) : 0 });
    };
  },
};
