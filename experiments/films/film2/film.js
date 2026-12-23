// Film 2, "One sentence": one unbroken camera move, no voice. 100 BPM, a bar is 2.4 s, a beat 0.6 s.
// Second pass: the sentence is sent at bar 2 (4.8), the app builds itself out of sheets from behind the camera and is whole on HIT 1 (9.6).
import { avatar, clamp, cursor, E, flight, h, key, lerp, mix, path, prog, ring, spring, swoop, typist, V3 } from '../studio/studio.js';
import { appHeader, approval, arrowUp, C, code, composer, details, esc, headline, measure, mount, pill, plate, row, sidebar, tick } from '../studio/kit.js';

const T = { type0: 0.75, type1: 4.0, btn: 4.1, click: 4.8, bubble: 6.6, hero: 9.6, push: 10.8, chips: 12.0, irow: 13.2, dabI: 13.8, leaveI: 18.5, ringPass: 19.2, hit: 20.4, found: 21.0,
  toFixer: 22.8, fixer: 23.4, del: 24.0, add0: 24.3, add1: 25.2, fixed: 25.8, door: 27.45, qa: 28.1, ticks: 28.8, qaDone: 30.6, appr: 33.6, ask: 33.9, ship: 36.0, boat: 37.8, sail: 38.4, mid: 39.2, dock: 40.0, pushIn: 40.45, press: 40.8, pull: 41.6, caret: 42.9, one: 43.2, whole: 44.4, endc: 46.2, end: 48.0 };
const ZT = -7000; const ZC = ZT - 4500; const ZQ = ZC - 3000; const ZA = ZQ + 500;
const SENT = ['Checkout button does nothing', 'on my phone.'];

export default {
  width: 1920, height: 1080, fps: 60, duration: T.end, bg: C.paper,
  setup: (stage) => {
    const acts = []; const cam = stage.camera; cam.lens = 50; cam.aperture = 75; cam.maxBlur = 34; cam.shake = 5; cam.near = 70;
    const wall = (z) => ({ z: z - 70, strength: 0.2, soft: 14, radius: 34, spread: 0.16, fade: 0.0012 });
    const fixed = (el, w, hh, props) => { el.style.width = `${w}px`; el.style.height = `${hh}px`; return stage.sheet(el, { w, h: hh, ...props }); };

    // ------------------------------------------------------------ places, and the camera: one path, never a cut
    const F = (50 / 36) * 1920; const D = (wide) => (F * wide) / 1920; const rad = (d) => (d * Math.PI) / 180;
    const A = [0, 0, ZT]; const H = [-960, -330, ZT + 34]; const I = [-960, 70, ZT + 34]; const lensC = [I[0] - 6, I[1] - 22, I[2]];
    const CODE = [-900, 150, ZC]; const QA = [CODE[0] + 1260, CODE[1] + 50, ZQ]; const AP = [QA[0] + 150, QA[1] - 1180, ZA]; const REL = [AP[0] - 680, AP[1], ZA + 30]; const PH = [AP[0] + 3540, AP[1] + 200, ZA];
    const CODEC = [CODE[0], CODE[1] + 95, ZC]; const QAC = [QA[0], QA[1] + 120, ZQ]; const APC = [AP[0] - 130, AP[1], ZA]; const EC = [AP[0] + 60, AP[1] + 20]; const EXC = [EC[0] - 100, EC[1], ZA - 480];
    const FINAL_D = 22800; const KS = FINAL_D / F; const FX = PH[0] + 3700; const FY = PH[1] + 250;
    /** a shot: looking at c, `wide` world px across the frame, from yaw degrees to the side and pitch degrees above */
    const shot = (c, wide, yaw = 0, pitch = 0, off = [0, 0, 0]) => { const d = D(wide); const q = [c[0] + off[0], c[1] + off[1], c[2] + off[2]]; return { p: [q[0] + d * Math.sin(rad(yaw)) * Math.cos(rad(pitch)), q[1] - d * Math.sin(rad(pitch)), q[2] + d * Math.cos(rad(yaw)) * Math.cos(rad(pitch))], q }; };
    const boatX = (t) => lerp(REL[0], PH[0] - 640 / 2 - 190, prog(t, T.sail - 0.6, T.dock - T.sail + 0.6, E.io2));
    const sizes = [[250, 520], [270, 560], [260, 540], [290, 590], [270, 560], [380, 520]]; const gap = 50; const totalW = sizes.reduce((a, s) => a + s[0], 0) + 5 * gap; let px0 = QA[0] - totalW / 2;
    const phHome = sizes.map(([w, hh]) => { const p = [px0 + w / 2, QA[1] - 60 + (590 - hh) / 2, ZQ + 40]; px0 += w + gap; return p; });
    const hitYc = CODE[1] - 60; // refined once the code sheet is measured
    const K = [
      [T.click, { p: [40, 0, 1300], q: [40, 0, 0] }, { stop: true }], [T.click + 0.7, { p: [10, 30, -260], q: [-60, -60, -2800] }],
      [T.hero, shot(A, 4700, -31, 17, [-260, 40, 0])], [T.push, shot(A, 4450, -24, 13, [-200, 30, 0])], [T.chips, shot([-300, -230, ZT], 2000, -14, 7)], [14.4, shot([-350, -60, ZT], 1700, -6, 5)], [16.8, shot([-450, 40, ZT], 1450, 9, 4)],
      [T.leaveI, { p: [I[0] + 70, I[1] + 30, ZT + 790], q: [lensC[0], lensC[1], ZT - 300] }], [T.ringPass, { p: [lensC[0], lensC[1], ZT + 40], q: [CODE[0] - 40, CODE[1] + 40, ZC + 1500] }],
      [T.hit, shot(CODEC, 1680, -16, 6, [-40, 0, 0])], [T.toFixer, shot(CODEC, 1560, -5, 4)], [T.add0, shot([CODE[0] - 110, hitYc + 30, ZC], 1050, 8, 3)], [T.add1 + 0.2, shot([CODE[0] - 110, hitYc + 30, ZC], 1080, 13, 3)], [T.fixed + 0.5, shot(CODEC, 1520, 17, 5)],
      [T.door, { p: [CODE[0] + 1080, CODE[1] + 80, ZC + 250], q: [QA[0] - 250, QA[1], ZQ + 1200] }],
      [T.ticks - 0.3, shot([phHome[0][0], QA[1], ZQ], 1350, -32, 8, [0, 150, 0])], [T.ticks + 1.5, shot([phHome[5][0], QA[1], ZQ], 1350, -22, 8, [0, 60, 0])], [T.qaDone + 0.4, shot(QAC, 2200, -8, 6)], [T.qaDone + 1.2, shot(QAC, 2150, -3, 4)],
      [T.appr - 0.25, shot(APC, 1440, -10, 4)], [T.ship, shot(APC, 1350, -4, 2)], [T.ship + 0.6, shot(EXC, 2250, -40, 16)], [T.ship + 1.2, shot(EXC, 2050, -27, 11)],
      [T.boat, shot([REL[0] + 60, REL[1], ZA], 900, 0, 0, [100, 20, 0])], [T.mid, shot([boatX(T.mid) + 200, REL[1] - 10, ZA], 1250, -14, 5, [-260, 0, 0])], [T.dock, shot([PH[0] - 40, PH[1] + 120, ZA], 2050, -18, 6, [-170, 0, 0])],
      [T.pushIn, shot([PH[0], PH[1] + 330, ZA], 1420, -8, 3)], [T.pull, shot([PH[0], PH[1] + 340, ZA], 1360, 0, 0, [10, 30, 0])], [T.caret, { p: [FX, FY, ZA + FINAL_D], q: [FX, FY, ZA] }, { stop: true }], [T.end, { p: [FX, FY, ZA + FINAL_D + 500], q: [FX, FY, ZA] }],
    ];
    const camPos = path(K.map(([t, s, o]) => [t, s.p, o])); const camTgt = path(K.map(([t, s, o]) => [t, s.q, o]));
    const focusPt = (t) => (t > T.door + 0.2 && t < T.qaDone + 1.2 ? camTgt(t) : key(t, [[T.bubble, A], [T.push, A], [T.chips, [-300, -230, ZT]], [T.leaveI - 0.1, [I[0], I[1], ZT]], [T.leaveI + 0.1, I], [T.ringPass - 0.15, I], [T.ringPass + 0.35, CODE], [T.door - 0.6, CODE], [T.door + 0.2, [QA[0] - 250, QA[1], ZQ]], [T.qaDone + 1.2, QAC], [T.appr - 0.6, AP], [T.ship + 0.1, AP], [T.ship + 0.6, [EC[0], EC[1], ZA - 500]], [T.ship + 1.2, [EC[0], EC[1], ZA - 200]], [T.boat, REL], [T.sail, REL], [T.dock - 0.3, PH], [T.end, PH]], E.io2));
    const open = { pos: null, tgt: null }; const fallD = (t) => key(t, [[T.click, 1300], [T.click + 0.62, 430, E.io2], [T.click + 1.7, 2300, E.io2]]);
    const shake = (t) => key(t, [[0, 3], [T.click, 4], [T.click + 0.6, 14], [T.hero, 9], [T.push, 6], [T.leaveI, 6], [T.ringPass, 12], [T.hit, 6], [T.ask, 5], [T.ask + 0.6, 2.5], [T.ship, 2.5], [T.ship + 0.3, 10], [T.pull, 6], [T.pull + 0.8, 60], [T.caret, 24], [T.caret + 1, 16]]);

    // ------------------------------------------------------------ 1. the caret lands; the sentence is struck, letter by letter
    const sentEl = h('div', { style: { fontSize: '48px', fontWeight: '500', lineHeight: '1.22', letterSpacing: '-0.02em', whiteSpace: 'nowrap', color: C.ink }, html: SENT.map((l) => `<div>${l.split(' ').map((w) => `<span class="w" style="display:inline-block">${[...w].map((c) => `<span class="c" style="display:inline-block">${esc(c)}</span>`).join('')}</span>`).join(' ')}</div>`).join('') });
    const sm = measure(sentEl, null); document.body.append(sentEl); sentEl.style.position = 'absolute'; sentEl.style.left = '0'; sentEl.style.top = '0';
    const wordRects = [...sentEl.querySelectorAll('.w')].map((w) => { const r = w.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, text: w.textContent }; });
    sentEl.remove(); const S0 = [-(sm.w + 130) / 2 + 40, -sm.h / 2];
    const bubbleDim = measure(h('div', { class: 'k-bubble', html: SENT.join('<br>') }), null); const bubbleHome = [920 - bubbleDim.w / 2, -640, ZT + 30];
    const ty1 = typist(SENT[0], { t0: T.type0, t1: 3.0, seed: 11 }); const ty2 = typist(` ${SENT[1]}`, { t0: 3.15, t1: T.type1, seed: 23 });
    const typing = { times: [...ty1.times, ...ty2.times], count: (t) => ty1.count(t) + ty2.count(t), end: ty2.end };
    const allText = `${SENT[0]} ${SENT[1]}`; typing.times.forEach((tt, i) => { if (allText[i] !== ' ') { stage.cue(tt, 'key', 0.5 + ((i * 7) % 5) * 0.06, 0.4, { char: allText[i] }); } });
    let ci = 0; const words = wordRects.map((r, wi) => {
      const el = h('div', { style: { fontSize: '48px', fontWeight: '500', lineHeight: '1.22', letterSpacing: '-0.02em', whiteSpace: 'nowrap', color: C.ink }, html: [...r.text].map((c) => `<span style="display:inline-block;opacity:0;transform-origin:50% 80%">${esc(c)}</span>`).join('') });
      const s = stage.sheet(el, { w: r.w, h: r.h, pos: [S0[0] + r.x + r.w / 2, S0[1] + r.y + r.h / 2, 0] }); const first = ci; ci += r.text.length + 1;
      return { s, r, first, spans: [...el.children], ends: [...el.children].map((sp) => sp.offsetLeft + sp.offsetWidth), home: [S0[0] + r.x + r.w / 2, S0[1] + r.y + r.h / 2, 0], wi };
    });
    const caretAt = (n) => { if (n <= 0) { return [words[0].home[0] - words[0].r.w / 2, words[0].home[1]]; }
      for (let i = words.length - 1; i >= 0; i--) { const w = words[i]; if (n > w.first) { const k = Math.min(n - w.first, w.r.text.length); const extra = n - w.first > w.r.text.length ? 11 : 0; return [w.home[0] - w.r.w / 2 + w.ends[k - 1] + extra, w.home[1]]; } }
      return [0, 0]; };
    const bubbleSlot = (w) => [bubbleHome[0] - bubbleDim.w / 2 + 48 + w.r.x + w.r.w / 2, bubbleHome[1] - bubbleDim.h / 2 + 34 + w.r.y + w.r.h / 2, ZT + 33];
    const caretLive = (t) => { const n = typing.count(t); if (n <= 0) { return caretAt(0); } if (n >= typing.times.length) { return caretAt(n); } const a = caretAt(n); const b = caretAt(n + 1); if (Math.abs(a[1] - b[1]) > 1) { return a; } const u = clamp((t - typing.times[n - 1]) / (typing.times[n] - typing.times[n - 1])); return [lerp(a[0], b[0], u), a[1]]; };
    const caretSmooth = (t) => { let x = 0; let y = 0; const N = 121; for (let i = 0; i < N; i++) { const c = caretLive(t + (i / (N - 1) - 0.5) * 0.7); x += c[0] / N; y += c[1] / N; } return [x, y]; };
    const zin = (t) => key(t, [[0, 215], [0.22, 240, E.lin], [T.type0 + 0.4, 600, E.io2], [T.type1, 640, E.lin]]);
    open.pos = (t) => { const c = caretSmooth(t); const w = prog(t, T.type1 - 0.05, 0.75, E.io3); const k0 = prog(t, 0.25, 0.7, E.io2); const j = 7 * ring(t - 0.1, 8, 11); return mix([c[0] - 250 * k0, c[1] + 46 * k0 + j, zin(t)], [40, 0, lerp(1420, 1300, prog(t, T.type1, T.click - T.type1))], w); };
    open.tgt = (t) => { const c = caretSmooth(t); const w = prog(t, T.type1 - 0.05, 0.75, E.io3); const k0 = prog(t, 0.25, 0.7, E.io2); return mix([c[0] - 70 * k0, c[1], 0], [40, 0, 0], w); };
    const caret = stage.sheet(h('div', { style: { width: '5px', height: '54px', background: C.ink, borderRadius: '2px' } }), { w: 5, h: 54 });
    const sendPos = [S0[0] + sm.w + 78, S0[1] + sm.h - 30, 0];
    const send = stage.sheet(h('div', { style: { width: '84px', height: '84px', borderRadius: '50%', background: C.ink, display: 'grid', placeItems: 'center' }, html: arrowUp(40) }), { w: 84, h: 84, pos: sendPos, shadow: { z: -40, strength: 0.22, soft: 8, radius: 42 } });
    stage.cue(0.1, 'stamp', 1, 0.5); stage.cue(T.btn, 'pop', 0.4, 0.75); stage.cue(T.ringPass - 0.5, 'lens', 0.8, 0.5, { dur: 1.0 }); stage.cue(T.ringPass, 'whoosh', 1, 0.5, { dur: 0.8 }); stage.cue(T.click + 0.55, 'whoosh', 0.9, 0.5, { dur: 0.9 }); stage.cue(T.door - 0.2, 'whoosh', 0.7, 0.5, { dur: 0.9 }); stage.cue(T.fixer + 0.4, 'wrench', 0.6, 0.3, { dur: 0.5 }); stage.cue(T.fixer + 1.4, 'wrench', 0.6, 0.3, { dur: 0.5 }); stage.cue(T.appr - 0.9, 'swell', 0.8, 0.5, { dur: 1.6 });
    stage.cue(T.hero, 'stamp', 1, 0.5); stage.cue(T.push, 'whoosh', 0.6, 0.5, { dur: 1.0 });
    const cur = cursor(stage, { size: 60, start: [1560, 1150] });
    const sendScreen = () => { const p = stage.project(sendPos); return [p.x + 4, p.y + 6]; };
    cur.move(T.btn + 0.05, T.click - 0.22, sendScreen, { bow: 0.16 }); cur.move(T.click + 0.7, T.click + 1.2, [2050, 1250], { bow: 0, over: 0 });
    acts.push((t) => {
      const n = typing.count(t);
      for (const w of words) { w.spans.forEach((sp, i) => { const tt = typing.times[w.first + i]; const a = t >= tt ? 1 : 0; const q = t >= tt ? 1 - spring(t - tt, 9, 0.6) : 0; const st = `${a}|${q.toFixed(3)}`; if (sp._s !== st) { sp._s = st; sp.style.opacity = a; sp.style.transform = `translateY(${(q * 16).toFixed(1)}px) scale(${(1 + 0.5 * Math.max(q, 0)).toFixed(3)})`; } });
        // the fall: the camera drops into the sentence until the words loom around it, then they pull ahead and take their places in the bubble
        const slot = bubbleSlot(w); const e = prog(t, T.click + 0.35 + w.wi * 0.02, 1.2, E.io3); const land = prog(t, T.click + 0.95 + w.wi * 0.02, 0.72, E.io2); const cz = camPos(t)[2];
        const z = t < T.click ? 0 : lerp(Math.min(0, cz - fallD(t) - (w.wi % 3) * 50 * Math.sin(Math.PI * e)), slot[2], land); const tum = Math.sin(Math.PI * e);
        w.s.set({ pos: [lerp(w.home[0], slot[0], e) + (w.home[0] - 40) * 0.5 * tum, lerp(w.home[1], slot[1], e) + (w.home[1] + 10) * 1.6 * tum, z], rot: [tum * 38 * (w.wi % 2 ? 1 : -1), tum * (w.home[0] - 40) * 0.13, tum * 7 * (w.wi % 2 ? -1 : 1)], visible: t < T.bubble + 0.06, opacity: 1, order: land > 0.5 ? 3000 : 0 }); }
      const cp = caretAt(n); const idle = t < T.type0 || t > typing.end + 0.3; const blink = idle && t > 0.9 ? ((t + 0.02) % 0.6 < 0.33 ? 1 : 0) : 1;
      const drop = -58 * (1 - prog(t, -0.1, 0.2, E.in2)); const sq = ring(t - 0.1, 7, 10);
      caret.set({ pos: [cp[0] + 5, cp[1] + drop, 0], scale: [1 + 0.5 * sq, 1 - 0.16 * sq], rot: [0, 0, 5 * ring(t - 0.1, 5, 9)], opacity: blink * (t < T.click ? 1 : 0), visible: t < T.click + 0.1 });
      const bs = spring(t - T.btn, 4.2, 0.5) * (1 - 0.12 * cur.press(t)) * (1 - prog(t, T.click + 0.02, 0.16, E.in2));
      send.set({ scale: Math.max(bs, 0.001), visible: t > T.btn && t < T.click + 0.2, pos: [sendPos[0], sendPos[1], 20 - 16 * cur.press(t)] });
    });

    // ------------------------------------------------------------ the dab: the task, travelling
    const dab = stage.sheet(h('div', { style: { width: '60px', height: '60px', borderRadius: '50%', background: C.orange } }), { w: 60, h: 60, order: 30 });
    const hops = []; const dabShow = [];
    const hop = (t0, t1, from, to, { arc = [0, -200, 0], s0 = 1, s1 = 1, ease = E.io3, strength = 0.6, until = t1 } = {}) => { hops.push({ t0, t1, from, to, arc, s0, s1, ease }); dabShow.push([t0, until]); stage.cue(t0, 'dab_throw', strength, 0.5); stage.cue(t1, 'dab_land', strength, 0.5); };
    const val = (p, t) => (typeof p === 'function' ? p(t) : p);

    // ------------------------------------------------------------ 2. the app builds itself: sheets from behind the camera, bent, slotting together
    const contact = (base) => ({ on: base, strength: 0.2, soft: 9, spread: 0.2, radius: 40, fade: 0.0009 });
    const base = fixed(plate(3600, 2100, { col: '#E9E5DD' }), 3600, 2100, { shade: 0.3, thick: 64, edge: '#BDB7AB', shadow: { z: ZT - 280, strength: 0.22, soft: 70, radius: 90, spread: 0.12 } });
    const part = (el, w, hh, extra = {}) => (hh ? fixed(el, w, hh, { parent: base, shade: 0.35, thick: 10, shadow: contact(base), ...extra }) : mount(stage, el, { w, parent: base, shade: 0.35, shadow: contact(base), ...extra }));
    const parts = []; // { s, to (local to the base), sw, land, curl, axis, n, li }
    const add = (s, xy, { land, dur = 1.15, off, rot0, curl = 0, axis = 'x', n = 7, li = null, x = 0.5, strength = 0.7, arc = [0, 0, 0], z = 20 }) => {
      const t0 = land - dur; const c0 = camPos(t0); const isBase = s === base; const to = isBase ? [A[0], A[1], A[2]] : [xy[0], xy[1], z];
      const from = isBase ? [c0[0] + off[0], c0[1] + off[1], c0[2] + off[2]] : [c0[0] + off[0] - A[0], c0[1] + off[1] - A[1], c0[2] + off[2] - A[2]];
      const sw = swoop({ t0, land, from: { pos: from, rot: rot0 }, to: { pos: to, rot: [0, 0, 0] }, arc, curl, bounce: isBase ? 90 : 46, stage, x, strength }); const p = { s, to, sw, land, curl, axis, n, li, xy }; parts.push(p); return p; };
    add(base, [0, 0], { land: 5.4, dur: 0.6, off: [200, 1300, 350], rot0: [-75, 10, 6], curl: 60, axis: 'y', li: 4, strength: 0.5, arc: [0, 300, 0] });
    const panel = part(plate(2040, 1560, { r: 44, col: '#F3F0EA' }), 2040, 1560, { thick: 0, shade: 0.25 }); add(panel, [-70, 0], { land: 6.6, off: [300, -1200, 350], rot0: [60, 20, -8], curl: 90, axis: 'y', li: 2, x: 0.5, strength: 0.9, z: 10 });
    const side = part(sidebar({ threads: ['Checkout button', 'Flaky login test', 'Slow search'], on: 1 }), 620, 1940); add(side, [-1440, 0], { land: 7.2, off: [-1500, 300, 350], rot0: [15, 80, -25], curl: 120, axis: 'y', li: 3, x: 0.2, strength: 0.8 });
    const head = part(appHeader({ title: 'Checkout button', right: 'Just now' }), 2040, 150); add(head, [-70, -895], { land: 7.5, off: [600, -1000, 350], rot0: [70, -20, 14], curl: 100, li: 1, x: 0.5, strength: 0.7 });
    const det = part(details(), 760, 1940); add(det, [1370, 0], { land: 7.8, off: [1600, 200, 350], rot0: [-15, -80, 22], curl: 120, axis: 'y', li: 2, x: 0.8, strength: 0.8 });
    const comp = part(composer({ placeholder: 'Message the team' }), 2040, 150, { thick: 0 }); add(comp, [-70, 895], { land: 8.4, off: [-400, 1100, 350], rot0: [-70, 25, -12], curl: 100, li: 1, x: 0.5, strength: 0.7 });
    const pills = ['Investigator', 'Fixer', 'QA', 'Release'].map((nm, i) => { const el = pill(nm, 'Waiting'); const s = part(el, 680, 0, { thick: 0, shadow: null }); add(s, [1370, -500 + i * 132], { land: 8.55 + i * 0.15, dur: 0.8, off: [1300 - i * 500, -700 + i * 300, 350], rot0: [40 - i * 30, -60, 20 - i * 12], x: 0.8, strength: 0.3, z: 34 }); return { s, st: el.querySelector('.st') }; });
    const hrow = part(row({ name: 'Handoff', line: 'Four of us are on it.' }), null, 0, { shadow: { ...contact(base), strength: 0.26 } });
    add(hrow, [H[0] + 110 + hrow.w / 2, H[1]], { land: T.hero, dur: 0.95, off: [-900, 500, 350], rot0: [-50, 60, -22], x: 0.35, strength: 1, z: 30 });
    acts.push((t) => { const fade = 1 - prog(t, T.leaveI + 0.1, 0.5); const jolt = 80 * ring(t - T.hero, 2.4, 4.5);
      if (t < T.ringPass) { for (const p of parts) { const q = p.sw(t); const bent = !!p.curl && q.on && t < p.land + 0.5; if (bent && !p.s.segs) { p.s.segment(p.n, p.axis); } if (!bent && p.s.segs) { p.s.unsegment(); } p.s.curl = q.curl;
        p.s.set({ pos: p.s === base ? [q.pos[0], q.pos[1], q.pos[2] - jolt] : q.pos, rot: q.rot, scale: 1, visible: q.on && fade > 0, opacity: p.s === base ? fade : 1 }); } return; }
      for (const p of parts) { if (p.s.segs) { p.s.unsegment(); } }
      if (t < T.ship || t > T.ship + 1.24) { base.visible = false; return; }
      // the release: the app comes back, pulled apart into its layers, then claps shut
      const cs = camPos(T.ship + 0.25); const clap = prog(t, T.ship + 1.02, 0.17, E.in3); const k = 0.5;
      for (const p of parts) { if (p.li == null) { p.s.visible = false; continue; } const u = prog(t, T.ship + 0.03 + (4 - p.li) * 0.05, 0.52, E.out3); const zl = (lerp(1, 0.03, clap)) * 330;
        if (p.s === base) { p.s.set({ pos: mix([cs[0] + 300, cs[1] + 900, cs[2] + 200], [EC[0], EC[1], ZA - 160 - 4 * zl], u), rot: mix([-70, 20, 8], [0, 0, 0], u), scale: k, opacity: 1, visible: true }); }
        else { const d = [[300, -2600], [-2600, 300], [900, -2200], [2800, 300], [-600, 2400]][parts.indexOf(p) - 1] ?? [0, 2000]; p.s.set({ pos: mix([p.xy[0] + d[0], p.xy[1] + d[1], 2600], [p.xy[0], p.xy[1], (4 - p.li) * zl], u), rot: mix([d[1] / 40, -d[0] / 40, 12], [0, 0, 0], u), scale: 1, opacity: 1, visible: true }); } }
    });
    stage.cue(T.ship + 0.3, 'flyby', 0.8, 0.3, { dur: 0.5 }); stage.cue(T.ship + 0.6, 'fold', 0.9, 0.6); stage.cue(T.ship + 1.2, 'fold', 1, 0.5); stage.cue(T.ship + 1.8, 'land', 0.8, 0.4);

    // the thread, inside the app (children of the base plate, so they always sort above it)
    const LB = (p) => [p[0] - A[0], p[1] - A[1], p[2] - A[2]];
    const fromBehind = (t0, off) => { const p = camPos(t0); return [p[0] + off[0], p[1] + off[1], p[2] + off[2]]; };
    const fly = (sheet, { land, dur = 1.0, to, off = [500, -300, 350], rot0 = [50, -70, 30], rot1 = [0, 0, 0], arc = [0, -120, 0], x = 0.5, strength = 0.6, f = 2.4, z = 0.6, local = false }) => {
      const t0 = land - dur * 0.62; const from = fromBehind(t0, off); const fl = flight({ t0, dur, from: { pos: local ? LB(from) : from, rot: rot0 }, to: { pos: local ? LB(to) : to, rot: rot1 }, arc, stage, x, strength, f, z });
      const act = (t) => { const p = fl(t); sheet.set({ pos: p.pos, rot: p.rot, visible: t >= t0 }); }; acts.push(act); return { t0, fl };
    };
    const bubbleEl = h('div', { class: 'k-bubble', html: SENT.join('<br>') }); const bubble = mount(stage, bubbleEl, { parent: base, shadow: { ...contact(base), strength: 0.28 }, shade: 0.4 });
    stage.cue(T.bubble, 'land', 0.9, 0.65);
    acts.push((t) => { bubble.set({ pos: LB(bubbleHome), scale: 1 + 0.05 * ring(t - T.bubble, 3, 7), opacity: prog(t, T.bubble - 0.06, 0.1), visible: t >= T.bubble - 0.06 }); });
    const avH = avatar('handoff', { size: 150, stage, x: 0.2, dabOn: (t) => t >= T.hero && t < T.irow }); const sH = stage.sheet(avH.el, { w: 150, h: 150, parent: base, pos: LB(H), shadow: { ...contact(base), radius: 60, strength: 0.16 } });
    avH.go('thinking', T.hero); avH.go('working', T.push + 0.3); avH.go('done', T.irow + 0.1);
    const chipNames = ['Investigator', 'Fixer', 'QA', 'Release']; let cx = H[0] + 110; const chips = chipNames.map((n, i) => {
      const s = mount(stage, h('div', { class: 'k-chip k-card', style: { background: '#fff' }, html: `<span>${n}</span>` }), { parent: base, shadow: { ...contact(base), radius: 40, strength: 0.14 }, shade: 0.4 });
      const to = [cx + s.w / 2, H[1] + 170, ZT + 30]; cx += s.w + 22; fly(s, { local: true, land: T.chips + i * 0.15, dur: 0.8, to, off: [[-700, 300, 300], [300, 520, 380], [640, 420, 300], [900, -200, 340]][i], rot0: [[40, 70, -30], [-60, -30, 20], [50, -60, -25], [-30, -80, 30]][i], x: 0.3 + i * 0.12, strength: 0.35, f: 3.2 }); return s; });
    const avI = avatar('investigator', { size: 150, stage, x: 0.2, dabOn: (t) => t >= T.dabI && t < T.leaveI }); const sI = stage.sheet(avI.el, { w: 150, h: 150, pos: I, order: 2600 });
    avI.go('thinking', T.dabI); avI.go('working', T.dabI + 0.35);
    const iLines = [[T.irow, 'Reading the checkout page'], [15.0, 'Opening it on a small phone'], [16.8, 'The button is there. Nothing happens.']];
    const irowEl = row({ name: 'Investigator', line: iLines[2][1], mute: true }); const irow = mount(stage, irowEl, { parent: base, shadow: contact(base), shade: 0.4 }); const iLine = irowEl.querySelector('.l');
    fly(irow, { local: true, land: T.irow, to: [I[0] + 110 + irow.w / 2, I[1], ZT + 30], off: [640, 300, 380], rot0: [55, -50, 20], x: 0.4 }); stage.cue(15.0, 'tick', 0.5, 0.4); stage.cue(16.8, 'tick', 0.7, 0.4);
    acts.push((t) => { avH.draw(t); avI.draw(t); let ln = iLines[0]; for (const q of iLines) { if (t >= q[0]) { ln = q; } } if (iLine._v !== ln[1]) { iLine._v = ln[1]; iLine.textContent = ln[1]; } iLine.style.transform = `translateY(${((1 - spring(t - ln[0], 5, 0.6)) * (ln === iLines[0] ? 0 : 18)).toFixed(1)}px)`; iLine.style.opacity = ln === iLines[0] ? 1 : prog(t, ln[0], 0.15).toFixed(3);
      sH.set({ scale: Math.max(0.001, spring(t - (T.hero - 0.04), 3.4, 0.5)), visible: t >= T.hero - 0.04 });
      sI.set({ scale: Math.max(0.001, spring(t - (T.dabI - 0.35), 3.4, 0.55)), visible: t >= T.dabI - 0.35 && t < T.ringPass + 0.3 });
      pills.forEach((p, i) => { const st = i === 0 && t >= T.dabI ? 'Working' : 'Waiting'; if (p.st._v !== st) { p.st._v = st; p.st.textContent = st; p.st.style.color = st === 'Working' ? C.orange : C.mute; } }); });

    // ------------------------------------------------------------ 3. the code, the diff
    const L = (n, text, k = '') => ({ n, text, k });
    const codeLines = [L(41, '.cookie-bar {'), L(42, '  position: fixed;'), L(43, '  bottom: 0;', 'x'), L('', '  top: 0;', 'new'), L(44, '  z-index: 50;'), L(45, '}')];
    const codeEl = code({ file: 'checkout.css', note: '', lines: codeLines }); const codeS = mount(stage, codeEl, { w: 1180, pos: [CODE[0] - 590, CODE[1], ZC], shadow: wall(ZC - 200), shade: 0.35, anchor: [0, 0.5], thick: 12 });
    const lnEls = [...codeEl.querySelectorAll('.ln')]; const hitLn = lnEls[2]; const newLn = lnEls[3]; const newSpan = newLn.querySelector('span'); const note = codeEl.querySelector('.k-file span:last-child');
    newLn.style.overflow = 'hidden'; const lnH = 68;
    const addType = typist('  top: 0;', { t0: T.add0, t1: T.add1, seed: 5, stage, x: 0.4 });
    const hitTop = hitLn.offsetTop; const hitY = () => CODE[1] - codeS.h / 2 + hitTop + lnH / 2;
    // the rest of the checkout page, deeper in: other files the Investigator read
    const fileA = mount(stage, code({ file: 'Checkout.tsx', lines: ['export function Checkout() {', '  const bag = useBag();', '  return (', '    <button onClick={pay}>', '      Checkout', '    </button>', '  );', '}'].map((x, i) => L(12 + i, x)) }), { w: 1180, pos: [CODE[0] - 820, CODE[1] - 560, ZC - 1000], rot: [0, 16, -3], shade: 0.4 });
    const fileB = mount(stage, code({ file: 'CookieBar.tsx', lines: ['export function CookieBar() {', '  return (', '    <div className="cookie-bar">', '      We use cookies', '    </div>', '  );', '}'].map((x, i) => L(3 + i, x)) }), { w: 1180, pos: [CODE[0] - 250, CODE[1] + 760, ZC - 1800], rot: [8, -10, 2], shade: 0.4 });
    const frow = (name, line, mute) => mount(stage, row({ name, line, mute }), { shadow: wall(ZC), shade: 0.5 });
    const capY = CODE[1] + codeS.h / 2 + 125; const capX = CODE[0] - 590 + 185;
    const found = frow('Investigator', 'Found it. The cookie bar covers the button.'); fly(found, { land: T.found, to: [capX + found.w / 2, capY, ZC + 20], off: [-300, 500, 500], rot0: [-60, 40, -16], x: 0.5 });
    const avI2 = avatar('investigator', { size: 150, first: 'working', stage, x: 0.2, dabOn: () => false }); avI2.go('done', T.found - 0.1); const sI2 = stage.sheet(avI2.el, { w: 150, h: 150, pos: [capX - 100, capY, ZC + 50], shadow: { z: ZC - 70, strength: 0.16, soft: 10, radius: 60 } });
    const fixing = frow('Fixer', 'Moving the bar out of the way', true); const fixedRow = frow('Fixer', 'Fixed. One file changed.');
    fly(fixing, { land: T.fixer + 0.3, to: [capX + fixing.w / 2, capY, ZC + 20], off: [500, 420, 500], rot0: [50, -60, 20], x: 0.5 });
    const avF = avatar('fixer', { size: 150, stage, x: 0.2, dabOn: (t) => t >= T.fixer && t < T.door - 1.0 }); avF.go('working', T.fixer + 0.1); avF.go('done', T.fixed); const sF = stage.sheet(avF.el, { w: 150, h: 150, pos: [capX - 100, capY, ZC + 50], shadow: { z: ZC - 70, strength: 0.16, soft: 10, radius: 60 } });
    stage.cue(T.hit, 'stamp', 0.9, 0.4); stage.cue(T.del, 'stamp', 0.5, 0.4); stage.cue(T.fixed, 'stamp', 0.8, 0.4);
    acts.push((t) => { avI2.draw(t); avF.draw(t);
      const hit = t >= T.hit; const del = t >= T.del; hitLn.className = `ln ${del ? 'del' : hit ? 'hit' : ''}`; hitLn.querySelector('span').style.textDecoration = del ? 'line-through' : 'none'; hitLn.querySelector('b').textContent = del ? '−' : '43';
      const opn = prog(t, T.del + 0.1, 0.35, E.out3); newLn.style.height = `${(lnH * opn).toFixed(1)}px`; newLn.className = `ln ${opn > 0 ? 'add' : ''}`; newLn.querySelector('b').textContent = '+'; newSpan.textContent = addType.text(t);
      note.textContent = t >= T.fixed ? '1 file changed' : '';
      const out = prog(t, T.toFixer + 0.1, 0.75, E.in3); if (t > T.toFixer + 0.1) { found.set({ pos: [capX + found.w / 2 - 900 * out, capY + 260 * out, ZC + 20 + 1700 * out], rot: [30 * out, 70 * out, -18 * out], visible: out < 1 }); }
      sI2.set({ scale: Math.max(0.001, spring(t - (T.found - 0.25), 3.4, 0.55)) * (1 - prog(t, T.toFixer, 0.25, E.in2)), visible: t >= T.found - 0.25 && t < T.toFixer + 0.3 });
      sF.set({ scale: Math.max(0.001, spring(t - T.fixer, 3.4, 0.55)), visible: t >= T.fixer && t < T.qa + 0.6 });
      const sw = t < T.fixed ? 0 : 1; fixing.visible = fixing.visible && !sw; fixedRow.set({ pos: [capX + fixedRow.w / 2, capY, ZC + 20 + 60 * ring(t - T.fixed, 3, 5)], visible: !!sw && t < T.qa + 0.6 });
      // door: the code sheet, hinged on its left edge, swings toward the camera as we leave through it
      const inSc = t > T.leaveI && t < T.qa + 0.8; const door = prog(t, T.door - 0.95, 1.1, E.io3); codeS.set({ rot: [0, 100 * door, 0], pos: [CODE[0] - 590, CODE[1], ZC], visible: inSc }); fileA.visible = inSc; fileB.visible = inSc;
      const away = prog(t, T.door - 1.0, 0.8, E.in3); if (away > 0) { fixedRow.set({ pos: [capX + fixedRow.w / 2 - 300 * away, capY + 700 * away, ZC + 20 + 900 * away], rot: [-50 * away, 20 * away, -12 * away] }); sF.set({ pos: [capX - 100 - 380 * away, capY + 640 * away, ZC + 50 + 900 * away] }); } else { sF.set({ pos: [capX - 100, capY, ZC + 50] }); }
    });

    // ------------------------------------------------------------ 4. six phones: the dab presses the button on each
    const miniPhone = (w, hh) => h('div', { style: { width: `${w}px`, height: `${hh}px`, background: C.ink, borderRadius: `${w * 0.17}px`, padding: `${w * 0.045}px` }, html: `<div style="background:#fff;border-radius:${w * 0.13}px;height:100%;position:relative;overflow:hidden"><div style="height:${hh * 0.085}px;background:${C.soft}"></div><div style="margin:${hh * 0.07}px ${w * 0.1}px 0;height:${hh * 0.035}px;width:46%;background:${C.ink};border-radius:99px"></div>${[0.62, 0.74, 0.5].map((q) => `<div style="margin:${hh * 0.05}px ${w * 0.1}px 0;height:${hh * 0.024}px;width:${q * 80}%;background:${C.line};border-radius:99px"></div>`).join('')}<div class="pb" style="position:absolute;left:${w * 0.09}px;right:${w * 0.09}px;bottom:${hh * 0.07}px;height:${hh * 0.115}px;background:${C.ink};border-radius:${hh * 0.03}px"></div></div>` });
    const phones = sizes.map(([w, hh], i) => { const el = miniPhone(w, hh); const s = stage.sheet(el, { w, h: hh, shadow: { ...wall(ZQ), radius: 30 }, shade: 0.5, thick: 14, edge: '#0E0E0D' }); const home = phHome[i];
      const tk = stage.sheet(h('div', { style: { width: '120px', height: '120px', borderRadius: '50%', background: C.ink, display: 'grid', placeItems: 'center' }, html: tick(72, C.paper, 3.6) }), { w: 120, h: 120, parent: s, pos: [0, -hh * 0.08, 30] });
      const tt = T.ticks + i * 0.3; stage.cue(tt, 'press', 0.6 + i * 0.05, 0.2 + i * 0.12); stage.cue(tt + 0.12, 'stamp', 0.5 + i * 0.06, 0.2 + i * 0.12);
      const tu = T.qa - 0.5 + i * 0.07; const fl = (t) => { const u = ring(t - tu, 2.6, 4.5); return { pos: [home[0], home[1] - 46 * Math.abs(u), home[2] + 150 * u], rot: [-14 * u, 0, 3 * u * (i % 2 ? 1 : -1)] }; };
      return { s, tk, home, tt, fl, i, pb: el.querySelector('.pb'), btn: [home[0], home[1] + hh / 2 - (w * 0.045 + hh * 0.1275), home[2] + 16] }; });
    const qcapY = QA[1] + 430; const qcapX = QA[0] - totalW / 2 + 90; const avQ = avatar('qa', { size: 150, stage, x: 0.2, dabOn: (t) => (t >= T.qa && t < T.ticks - 0.3) || (t >= T.qaDone && t < T.qaDone + 1.2) }); avQ.go('working', T.qa + 0.3); avQ.go('done', T.qaDone);
    const sQ = stage.sheet(avQ.el, { w: 150, h: 150, pos: [qcapX, qcapY, ZQ + 50], shadow: { z: ZQ - 70, strength: 0.16, soft: 10, radius: 60 } });
    const qrow1 = mount(stage, row({ name: 'QA', line: 'Pressing the button on six phones', mute: true }), { shadow: wall(ZQ), shade: 0.5 }); const qrow2 = mount(stage, row({ name: 'QA', line: 'Works on 6 of 6 phones.' }), { shadow: wall(ZQ), shade: 0.5 });
    fly(qrow1, { land: T.qa + 0.3, to: [qcapX + 100 + qrow1.w / 2, qcapY, ZQ + 20], off: [-420, 460, 480], rot0: [-55, 50, -18], x: 0.4 });
    stage.cue(T.qaDone, 'stamp', 0.9, 0.5);
    acts.push((t) => { avQ.draw(t); const gone = prog(t, T.qaDone + 1.3, 1.1, E.in2); const live = t < T.appr + 0.3; sQ.set({ scale: Math.max(0.001, spring(t - T.qa, 3.4, 0.55)), visible: t >= T.qa && live, pos: [qcapX, qcapY + 600 * gone, ZQ + 50] });
      for (const p of phones) { const f = p.fl(t); const hit = t - p.tt; const press = hit > -0.1 && hit < 0 ? (hit + 0.1) / 0.1 : 0; const rec = hit >= 0 ? ring(hit, 4.2, 7) : 0;
        p.s.set({ pos: [f.pos[0], f.pos[1] + 520 * gone * (1 + p.i * 0.1), f.pos[2] - 30 * press - 80 * rec], rot: [f.rot[0] - 6 * rec + 34 * gone, f.rot[1] + 4 * rec, f.rot[2]], visible: t >= T.fixed - 0.2 && live });
        p.pb.style.background = hit >= 0 ? C.orange : C.ink; p.pb.style.transform = `scale(${(1 - 0.08 * press + 0.1 * (hit >= 0 ? ring(hit, 5, 9) : 0)).toFixed(4)})`;
        const k = hit < 0.12 ? 0 : 1 + 0.7 * Math.exp(-(hit - 0.12) * 16) * Math.cos((hit - 0.12) * 20); p.tk.set({ scale: Math.max(k, 0.001), visible: hit >= 0.12, pos: [0, -p.s.h * 0.08, 30 + 120 * Math.exp(-Math.max(0, hit - 0.12) * 22)] }); }
      const sw = t >= T.qaDone; if (sw) { qrow1.visible = false; } qrow2.set({ pos: [qcapX + 100 + qrow2.w / 2, qcapY + 600 * gone, ZQ + 20 + 60 * ring(t - T.qaDone, 3, 5)], rot: [30 * gone, 0, 0], visible: sw && live });
    });

    // ------------------------------------------------------------ 5. the approval, the hold, the click
    const apEl = approval({ eyebrow: 'Release is waiting for you', q: 'Ship it?', d: 'Fix is in. Reviewed, and tested on six phones.', yes: 'Ship it', no: 'Not yet' });
    const ap = mount(stage, apEl, { w: 1040, shadow: { ...wall(ZA - 60), strength: 0.26, soft: 22 }, shade: 0.5, thick: 14 }); const apHome = [AP[0], AP[1], ZA + 20];
    const yes = apEl.querySelector('[data-yes]'); stage.cue(T.appr, 'land', 1, 0.6);
    const avR = avatar('release', { size: 190, stage, x: 0.25, dabOn: (t) => t >= T.appr - 0.5 && t < T.dock }); avR.go('thinking', T.appr - 0.4); avR.go('question', T.ask - 0.3); avR.go('working', T.ship + 1.45);
    const sR = stage.sheet(avR.el, { w: 190, h: 190, pos: REL, dof: false, shadow: { z: ZA - 70, strength: 0.16, soft: 12, radius: 70 } });
    const yr = { x: yes.offsetLeft + yes.offsetWidth / 2, y: yes.offsetTop + yes.offsetHeight / 2 };
    const yesScreen = () => { const p = stage.screenOf(ap, [yr.x, yr.y]); return [p.x - 6, p.y + 8]; };
    cur.move(T.ship - 1.35, T.ship - 0.3, yesScreen, { bow: 0.05 }); cur.click(T.click); cur.click(T.ship, 1);
    const packet = fixed(plate(1800, 1050, { r: 36, col: '#E9E5DD' }), 1800, 1050, { shade: 0.6, visible: false, anchor: [0, 0.5], shadow: { z: ZA - 200, strength: 0.25, soft: 30, radius: 30 } }); packet.back = '#D6D0C4';
    acts.push((t) => { avR.draw(t);
      const press = cur.press(t) * (t > T.ship - 0.2 && t < T.ship + 0.4 ? 1 : 0); yes.style.transform = `scale(${(1 - 0.05 * press).toFixed(4)})`; yes.style.background = t >= T.ship ? C.orange : C.ink;
      const u = spring(t - (T.appr - 1.6), 1.1, 0.8); const clap = t > T.ship + 1.02 ? ring(t - T.ship - 1.19, 4, 9) : 0;
      ap.set({ pos: [apHome[0], apHome[1] - 150 * (1 - u), apHome[2] + 260 * (1 - u) - 60 * clap], rot: [-64 * (1 - u), 36 * (1 - u), 10 * (1 - u)], visible: t > T.qaDone + 0.3 && t < T.ship + 1.26 });
      sR.set({ scale: Math.max(0.001, spring(t - (T.appr - 0.5), 3.2, 0.55)), visible: t >= T.appr - 0.5 });
      // the stack folds twice and is the boat
      const on = t >= T.ship + 1.2 && t < T.ship + 1.84; if (on && !packet.segs) { packet.segment(4, 'x', 0); } if (!on && packet.segs) { packet.unsegment(); }
      const f1 = prog(t, T.ship + 1.22, 0.24, E.in2); const f2 = prog(t, T.ship + 1.46, 0.22, E.in2); packet.creases = [f2 * -178, f1 * 178, f2 * -178]; const sh = prog(t, T.ship + 1.3, 0.48, E.io3);
      packet.set({ visible: on, pos: mix([EC[0] - 450, EC[1], ZA - 10], [REL[0] - 10, REL[1] + 20, REL[2] - 10], sh).map((v, i) => v + [0, -140, 200][i] * Math.sin(Math.PI * sh)), scale: 0.5 * (1 - 0.86 * sh), rot: [0, 0, -100 * prog(t, T.ship + 1.36, 0.42, E.in2)], opacity: 1 - prog(t, T.ship + 1.74, 0.08) });
    });

    // ------------------------------------------------------------ 6. the boat sails to the phone
    const phW = 640; const phH = 1300; const scr = h('div', { style: { position: 'absolute', inset: '0', fontSize: '50px', letterSpacing: '-0.025em' }, html: `
      <div class="ck" style="background:${C.soft};padding:30px 44px;display:flex;justify-content:space-between;align-items:center;font-size:40px;font-weight:520;color:${C.inkSoft}"><span>We use cookies</span><span style="background:#fff;border-radius:99px;padding:8px 30px;font-weight:600;color:${C.ink}">OK</span></div>
      <div style="padding:56px 48px 0"><div style="font-size:84px;font-weight:640;letter-spacing:-0.045em">Your bag</div>
      <div style="display:flex;gap:30px;align-items:center;margin-top:56px"><div style="width:150px;height:150px;border-radius:30px;background:${C.soft}"></div><div><div style="font-weight:600">Wool socks</div><div style="color:${C.mute};font-size:42px;margin-top:6px">Grey, 2 pairs</div></div></div>
      <div style="display:flex;gap:30px;align-items:center;margin-top:36px"><div style="width:150px;height:150px;border-radius:30px;background:${C.soft}"></div><div><div style="font-weight:600">Rain jacket</div><div style="color:${C.mute};font-size:42px;margin-top:6px">Ink, medium</div></div></div>
      <div style="display:flex;justify-content:space-between;margin-top:60px;padding-top:40px;border-top:3px solid ${C.line};font-weight:600;font-size:56px"><span>Total</span><span>$148</span></div></div>
      <div class="btn" style="position:absolute;left:44px;right:44px;bottom:64px;height:150px;border-radius:44px;background:${C.ink};color:${C.paper};display:grid;place-items:center;font-size:64px;font-weight:620;letter-spacing:-0.03em"><span class="lab">Checkout</span></div>` });
    const phEl = h('div', { class: 'k-phone', style: { width: `${phW}px`, height: `${phH}px` } }, h('div', { class: 'scr' }, scr)); const phShadow = { z: ZA - 160, strength: 0.24, soft: 40, radius: 90, spread: 0.2 }; const ph = stage.sheet(phEl, { w: phW, h: phH, pos: PH, shadow: phShadow, shade: 0.4, thick: 34, edge: '#0E0E0D' });
    const btn = scr.querySelector('.btn'); const lab = scr.querySelector('.lab'); const btnW = [PH[0], PH[1] + phH / 2 - 20 - 64 - 75, ZA];
    const sea = stage.sheet(h('div', { style: { width: '4200px', height: '14px', background: C.ink, borderRadius: '9px', transformOrigin: '0 50%' } }), { w: 4200, h: 14, pos: [REL[0] + 2000, REL[1] + 112, ZA + 10] });
    const touch = stage.sheet(h('div', { style: { width: '150px', height: '150px', borderRadius: '50%', background: 'rgba(28,27,25,.30)', boxShadow: 'inset 0 0 0 5px rgba(245,243,239,.9), 0 0 0 3px rgba(28,27,25,.35)' } }), { w: 150, h: 150, dof: false });
    stage.cue(T.sail - 0.5, 'boat', 0.7, 0.4, { dur: T.dock - T.sail + 0.5 }); stage.cue(T.press, 'press', 1, 0.5); stage.cue(T.press + 0.3, 'tick', 1, 0.5);
    acts.push((t) => {
      const bx = boatX(t); const moving = t > T.sail - 0.5 && t < T.dock; const bob = moving ? Math.sin((t - T.sail) * 5.2) : 0; const bye = 1 - prog(t, T.pull - 0.15, 0.3);
      if (t >= T.ship + 1.4) { sR.set({ pos: [bx, REL[1] + bob * 10, REL[2]], rot: [0, 0, bob * 3.5 - 4 * prog(t, T.sail - 0.5, 0.5) * (1 - prog(t, T.dock - 0.5, 0.5))], scale: Math.max(0.001, spring(t - (T.ship + 1.66), 3.4, 0.5)), opacity: bye, visible: bye > 0 }); }
      sea.content.style.transform = `scaleX(${Math.max(0.0001, (boatX(t) + 260 - REL[0] + 170) / 4200 * (t > T.boat - 0.1 ? 1 : 0)).toFixed(5)})`; sea.set({ pos: [REL[0] - 170 + 2100, REL[1] + 112, ZA + 10], visible: t > T.boat - 0.1 && bye > 0, opacity: bye });
      ph.set({ visible: t > T.boat, rot: [0, key(t, [[T.sail, -34], [T.dock + 0.2, 0, E.out3]]), 0], pos: [PH[0], PH[1], ZA - 40 * (t > T.press - 0.1 ? ring(t - T.press, 3.5, 6) : 0)] });
      const ready = t >= T.dock + 0.42; const dn = t > T.press - 0.12 && t < T.press + 0.16 ? 1 : 0;
      btn.style.background = ready ? C.orange : C.ink; btn.style.transform = `scale(${(1 + 0.06 * ring(t - T.dock - 0.42, 4, 7) - 0.045 * dn).toFixed(4)})`;
      const done = t >= T.press + 0.3; const ls = done ? `<span style="display:flex;gap:22px;align-items:center">${tick(64, '#fff', 3.4)}Order placed</span>` : 'Checkout'; if (lab._v !== ls) { lab._v = ls; lab.innerHTML = ls; } lab.style.transform = done ? `scale(${(0.6 + 0.4 * spring(t - T.press - 0.3, 4, 0.5)).toFixed(4)})` : 'none';
      const tin = prog(t, T.press - 0.7, 0.55, E.out3); const tp = mix([btnW[0] + 420, btnW[1] + 500, ZA + 420], [btnW[0] + 40, btnW[1] + 10, ZA + 90], tin); const dnz = t > T.press - 0.14 ? 70 * prog(t, T.press - 0.14, 0.14, E.in2) * (1 - prog(t, T.press + 0.12, 0.3, E.out2)) : 0; const tout = prog(t, T.press + 0.45, 0.5, E.in2);
      touch.set({ pos: [tp[0] + 300 * tout, tp[1] + 420 * tout, tp[2] - dnz + 300 * tout], scale: 1 - 0.1 * (dnz / 70), opacity: Math.min(tin * 1.4, 1) * (1 - tout), visible: t > T.press - 0.7 && t < T.press + 1, shadow: { on: ph, strength: 0.3, soft: 6, radius: 75, spread: 0.3 } });
    });

    // ------------------------------------------------------------ 7. back to the caret
    const lineOf = (txt) => h('div', { class: 'k-head', style: { fontSize: '150px' }, html: txt });
    const oneEl = lineOf([...'One sentence.'].map((c) => (c === ' ' ? ' ' : `<span style="display:inline-block">${esc(c)}</span>`)).join('')); const one = mount(stage, oneEl, { anchor: [0, 0.5], scale: KS, dof: false }); const oneSp = [...oneEl.querySelectorAll('span')]; const oneEnds = oneSp.map((sp) => sp.offsetLeft + sp.offsetWidth);
    const jobEl = lineOf('That was the whole job.'.split(' ').map((w) => `<span style="display:inline-block">${w.replace('.', `<i style="font-style:normal;color:${C.orange}">.</i>`)}</span>`).join(' ')); const job = mount(stage, jobEl, { anchor: [0, 0.5], scale: KS, dof: false }); const jobSp = [...jobEl.querySelectorAll('span')]; const jobEnds = jobSp.map((sp) => sp.offsetLeft + sp.offsetWidth);
    const X0 = FX - (job.w / 2) * KS; const Y1 = FY - 205 * KS; const Y2 = Y1 + 168 * KS; const Y3 = Y2 + 300 * KS;
    const oneType = typist('One sentence.', { t0: T.one, t1: T.one + 0.85, seed: 4, stage, x: 0.4 });
    const caret2 = stage.sheet(h('div', { style: { width: '13px', height: '150px', background: C.ink, borderRadius: '4px' } }), { w: 13, h: 150, scale: KS, dof: false });
    // the lockup: the Handoff avatar, alive, and the name
    const avE = avatar('handoff', { size: 190, stage, x: 0.3, dabOn: (t) => t >= T.endc + 0.62 }); avE.go('thinking', T.endc + 0.62); avE.go('idle', T.endc + 0.85);
    const sE = stage.sheet(avE.el, { w: 190, h: 190, scale: KS, dof: false }); const nameS = mount(stage, headline('Handoff AI', { size: 128 }), { anchor: [0, 0.5], scale: KS, dof: false });
    jobSp.forEach((sp, i) => stage.cue(T.whole + i * 0.3, 'tick', 0.6 + (i === 4 ? 0.3 : 0), 0.3 + i * 0.1)); stage.cue(T.endc, 'land', 0.6, 0.4); stage.cue(T.pull + 0.5, 'whoosh', 1, 0.5, { dur: 1.0 });
    acts.push((t) => { avE.draw(t);
      const n = oneType.count(t); oneSp.forEach((sp, i) => { const idx = i < 3 ? i : i + 1; const on = t >= oneType.times[idx]; sp.style.opacity = on ? 1 : 0; });
      one.set({ pos: [X0, Y1, ZA], visible: t >= T.one - 0.1 });
      let cx2 = 0; if (n > 0) { const idx = Math.min(n, 13); const map2 = idx <= 3 ? idx - 1 : idx === 4 ? 2 : idx - 2; cx2 = oneEnds[Math.max(0, map2)] + (idx === 4 ? 36 : 0) + 8; }
      const idle = t > oneType.end + 0.2 || t < T.one; const blink = idle ? ((t + 0.02) % 0.6 < 0.33 ? 1 : 0) : 1;
      // the phone becomes the caret: it squeezes to a bar as it falls away
      const morph = prog(t, T.pull + 0.55, T.caret - T.pull - 0.55, E.io2); const caretHome = [X0 + cx2 * KS + 6 * KS, Y1, ZA];
      ph.set({ scale: [1 - 0.955 * morph, 1 - 0.02 * morph], pos: mix([PH[0], PH[1], ZA], [X0 + 6 * KS, Y1, ZA], E.io3(morph)), opacity: 1 - prog(t, T.caret - 0.25, 0.22), shadow: morph > 0.5 ? null : phShadow, thick: morph > 0.02 ? 0 : 34 });
      scr.style.opacity = (1 - prog(t, T.pull + 0.15, 0.3)).toFixed(3); scr.parentNode.style.background = t > T.pull + 0.12 ? C.ink : '#fff';
      jobSp.forEach((sp, i) => { const tt = T.whole + i * 0.3; const s = spring(t - tt, 3.6, 0.55); sp.style.opacity = t >= tt ? 1 : 0; sp.style.transform = `translateY(${((1 - s) * 60).toFixed(1)}px) rotate(${((1 - s) * -5).toFixed(2)}deg)`; });
      job.set({ pos: [X0, Y2, ZA], visible: t >= T.whole - 0.1 });
      const lastW = jobEnds.filter((sp, i) => t >= T.whole + i * 0.3).at(-1); const c2x = lastW ? lastW + 14 : 0;
      const onL2 = t >= T.whole - 0.3; caret2.set({ pos: onL2 ? [X0 + (c2x + 6) * KS, Y2, ZA] : caretHome, opacity: (onL2 && t < T.whole + 1.4 ? 1 : blink) * (t >= T.caret - 0.25 ? 1 : 0) * (1 - prog(t, T.endc - 0.2, 0.2)), visible: t >= T.caret - 0.25 && t < T.endc });
      const es = spring(t - T.endc, 2.6, 0.6); const en = spring(t - T.endc - 0.12, 2.6, 0.62); const nod = ring(t - T.endc - 0.62, 3, 5);
      sE.set({ pos: [X0 + 95 * KS, Y3 + (1 - es) * 120 * KS, ZA], scale: KS * (0.4 + 0.6 * es) * (1 + 0.1 * nod), rot: [0, 0, -8 * nod], opacity: prog(t, T.endc, 0.15), visible: t >= T.endc });
      nameS.set({ pos: [X0 + 235 * KS, Y3 + (1 - en) * 90 * KS, ZA], opacity: prog(t, T.endc + 0.12, 0.2), visible: t >= T.endc + 0.12 });
    });

    // ------------------------------------------------------------ the dab's route
    const hRest = [bubbleHome[0] - bubbleDim.w / 2 - 6, bubbleHome[1] + bubbleDim.h / 2 - 10, ZT + 52]; const hDab = [H[0] - 22, H[1] - 28, H[2] + 14]; const fDab = [capX - 100, capY - 26, ZC + 64]; const qDab = [qcapX, qcapY + 12, ZQ + 64];
    hop(T.click + 0.03, T.bubble, [sendPos[0], sendPos[1], 20], hRest, { arc: [0, -420, 0], s0: 0.8, s1: 0.9, ease: E.io2, strength: 1, until: T.hero - 0.6 });
    hop(T.hero - 0.6, T.hero, hRest, hDab, { arc: [-200, 100, 420], s0: 0.9, s1: 0.7, strength: 0.9 });
    hop(T.irow, T.dabI, hDab, [I[0] + 26, I[1] + 28, I[2] + 14], { arc: [-150, 0, 260], s0: 0.6, s1: 0.6 });
    const hitW = () => [CODE[0] - 590 + 56, hitY(), ZC + 14];
    hop(T.leaveI, T.hit, [lensC[0], lensC[1], I[2] - 10], hitW, { arc: [240, -330, 0], s0: 0.55, s1: 0.62, ease: E.io2, strength: 1, until: T.toFixer });
    hop(T.toFixer, T.fixer, hitW, fDab, { arc: [-260, 0, 340], s0: 0.62, s1: 0.5 });
    hop(T.door - 1.0, T.qa, fDab, qDab, { arc: [500, -300, 0], s0: 0.5, s1: 0.6, ease: E.io2, strength: 0.9 });
    hop(T.ticks - 0.3, T.ticks, qDab, phones[0].btn, { arc: [0, -260, 260], s0: 0.6, s1: 0.7, strength: 0.5 });
    for (let i = 1; i < 6; i++) { hop(phones[i - 1].tt + 0.04, phones[i].tt, phones[i - 1].btn, phones[i].btn, { arc: [0, -60, 300], s0: 0.7, s1: 0.7, ease: E.io2, strength: 0.3 }); }
    hop(phones[5].tt + 0.05, T.qaDone, phones[5].btn, qDab, { arc: [0, 200, 420], s0: 0.7, s1: 0.6, strength: 0.6 });
    hop(T.qaDone + 1.2, T.appr - 0.5, qDab, [REL[0], REL[1], REL[2] + 14], { arc: [-500, 200, 500], s0: 0.6, s1: 0.7, ease: E.io2, strength: 0.9 });
    hop(T.dock, T.dock + 0.42, () => [boatX(T.dock) + 26, REL[1] - 5, REL[2] + 14], [btnW[0] - 150, btnW[1], ZA + 10], { arc: [0, -360, 200], s0: 0.6, s1: 0.5, until: T.dock + 0.5 });
    const dot = [X0 + (jobEnds[4] - 17) * KS, Y2 + 47 * KS, ZA]; hop(T.endc + 0.05, T.endc + 0.62, dot, [X0 + (95 - 26) * KS, Y3 - 34 * KS, ZA], { arc: [0, -150 * KS, 0], s0: 0.55 * KS, s1: 0.62 * KS, strength: 0.5 });
    acts.push((t) => { let on = false; for (const [a, b] of dabShow) { if (t >= a && t < b) { on = true; } } if (!on) { dab.visible = false; return; }
      let hp = hops[0]; for (const q of hops) { if (t >= q.t0) { hp = q; } } const u = hp.ease(clamp((t - hp.t0) / (hp.t1 - hp.t0))); const a = val(hp.from, t); const b = val(hp.to, t); const bump = Math.sin(Math.PI * u);
      const land = t - hp.t1; const sq = land > 0 ? 1 + 0.5 * ring(land, 5, 9) : 1; dab.set({ visible: true, pos: mix(a, b, u).map((v, i) => v + hp.arc[i] * bump), scale: lerp(hp.s0, hp.s1, u) * sq, opacity: 1, order: t < T.ringPass ? 2800 : 30, dof: t < T.caret }); });

    return (t) => {
      cam.pos = t < T.click ? open.pos(t) : camPos(t); cam.target = t < T.click ? open.tgt(t) : camTgt(t); cam.shake = shake(t);
      cam.roll = key(t, [[T.click, 0], [T.click + 0.7, -5], [T.bubble, -2, E.out3], [T.hero, 0], [T.leaveI, 0], [T.ringPass, 7], [T.hit, 0, E.out3], [T.fixed, 0], [T.door, -6], [T.qa + 0.4, 0, E.out3], [T.ship, 0], [T.ship + 0.6, 4], [T.boat, 0]]);
      const ax = V3.norm(V3.sub(cam.target, cam.pos));
      if (t < T.click) { const c = caretSmooth(t); const w = prog(t, T.type1 - 0.05, 0.75, E.io3); cam.focus = V3.len(V3.sub(mix([c[0], c[1], 0], [40, 0, 0], w), cam.pos)); }
      else if (t < T.bubble) { const fz = V3.dot(V3.sub(A, cam.pos), ax); cam.focus = lerp(fallD(t), fz, prog(t, T.click + 0.95, 0.72, E.io2)); }
      else { cam.focus = Math.max(200, V3.dot(V3.sub(focusPt(t), cam.pos), ax)); }
      cam.aperture = key(t, [[0, 26], [T.click, 26], [T.click + 1.0, 70], [T.bubble + 0.6, 26], [17.4, 26], [T.leaveI, 75], [T.ringPass + 0.3, 75], [T.hit, 24], [T.ship, 24], [T.ship + 0.6, 30], [T.ship + 1.2, 36], [T.boat, 70], [T.dock, 40], [T.pull, 40], [T.caret - 0.3, 0]]) * (t < T.click ? 1 : clamp(cam.focus / 2400, 0.12, 1.6));
      for (const a of acts) { a(t); }
      cur.update(t, { opacity: t < T.click + 0.5 ? 1 - prog(t, T.click + 0.15, 0.3) : t > T.ship - 1.4 ? 1 - prog(t, T.ship + 0.25, 0.25) : 0 });
    };
  },
};
