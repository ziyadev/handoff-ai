L=open('film2arx/film.js').read().split('\n')
g=lambda a,b:'\n'.join(L[a-1:b])
def r(s,*p):
    for a,b in p:
        assert a in s,a[:80]; s=s.replace(a,b)
    return s
head=r(g(8,8),) 
T=r(g(9,9),('const T = ','export const T = '))
helpers=r(g(12,38),)
s13=g(41,107)
s13=r(s13,("const LN = ['زر الدفع', 'لا يعمل', 'على هاتفي'];","const LN = cfg.lines;"),
 ("const names = ['investigator', 'fixer', 'qa', 'release']; const X = [1280, 920, 560, 200]; const ROW = 440; const SZ = 300; const HX = 1680;","const names = cfg.team.map((m) => m[0]); const X = [1395, 1105, 815, 525, 235]; const ROW = 440; const SZ = 250; const HX = 1685;"),
 ("const land = T.split + 0.45 + i * 0.3; const a = F.av(n, { size: 300,","const land = T.split + 0.45 + i * 0.3; const a = F.av(CROWD[n] ?? n, { size: 250,"),
 ("for (const [nm, x, tn] of [['Handoff', HX, T.split + 0.4], ['المحقّق', X[0], AG[0].land], ['المُصلِح', X[1], AG[1].land], ['الفاحص', X[2], AG[2].land], ['الإطلاق', X[3], AG[3].land]])","for (const [nm, x, tn] of [['Handoff', HX, T.split + 0.4], ...cfg.team.map((m, i) => [m[1], X[i], AG[i].land])])"),
 ("y: 668, size: 50","y: 650, size: 44"))
roll=g(109,119)
i=roll.index('const RC = ['); j=roll.index('const tr = (i)')
roll=roll[:i]+"const RC = cfg.team.map(([n, nm, vb], i) => [CROWD[n] ?? n, nm, vb, [P.orange, P.ink, P.paper, P.ink, P.orange][i], [[0, 1], [-1, 0], [0, 1], [1, 0], [-1, 0]][i]]); "+roll[j:]
roll=r(roll,("const w = AT(vb, { size: 270,","const w = AT(vb, { size: fit(vb, 270, 900),"))
# approval
ap=r(g(240,247),
 ("say('نُطلق الإصلاح؟', T.card + 0.2, T.ship + 0.5, { col: P.ink, size: 180,","say(cfg.ask, T.card + 0.2, T.ship + 0.5, { col: P.ink, size: fit(cfg.ask, 180, 1090),"))
ap2=r(g(248,250),("say('وينطلق الإصلاح.', T.sail, T.pay + 0.25, { col: P.paper, size: 120, y: 190, x: W - 110, order: 745 }); ",""),
 (" const sea = F.box({ order: 742 });",""),(" stage.cue(T.sail, 'boat', 0.8, 0.3, { dur: 2.4 });",""))
e=g(253,255)
act=g(256,272)
i=act.index("sky.visible = burst.visible = sea.visible"); j=act.index("cur.update(t,")
act=act[:i]+"sky.visible = burst.visible = false; "+act[j:]
act=r(act,("within(t, T.slam, GROW + 0.7); REL.s.visible = on && t >= T.slam + 0.03;","within(t, T.slam, T.ship + 1); REL.s.visible = on && t >= T.slam + 0.03 && t < T.ship + 0.34;"),
 (" const st = lerp(H + 10, SL, prog(t, T.ship + 0.3, 0.3, E.out4)); sea.put({ x: W / 2, y: st + 200, w: W + 8, h: 400, fill: P.orange, visible: t > T.ship + 0.3 });",""),
 ("lerp(RQ[0], 1590, d) - (1590 - 960) * s + 18 * dock","RQ[0]"),("lerp(RQ[1], SL - (80 - 50) * UR + 16, d) + w * 7 * sin((2 * PI * t) / 1.2)","RQ[1]"),
 ("const s = prog(t, T.sail, 3.0, E.io2); const w = t > T.sail ? 1 : 0; const dock = max(0, ring(t - T.sail - 3.0, 1.6, 4)); ",""),
 ("REL.s.rot = [0, 0, w * 2.6 * sin((2 * PI * t) / 1.2 + 1) + 5 * dock];",""),
 ("lerp(QK, 1, d) * pop(t, T.slam + 0.03, 3.4, 0.5)","(1 - prog(t, T.ship + 0.1, 0.22, E.in3)) * pop(t, T.slam + 0.03, 3.4, 0.5)"),
 ("const d = prog(t, T.ship + 0.12, 0.46, E.io3); ",""))
act=r(act,(" REL.go('working', T.ship + 0.1);"," ")) if "REL.go('working'" in act else act
ap=r(ap,(" REL.go('working', T.ship + 0.1);",""),(" RELP.go('working', T.ship + 0.1);",""),("t < T.dabHop && !(t >= T.card && t < T.ship + 0.12)","t < T.card"))
act=act.rstrip()
end=g(283,311)
base='''// "One sentence" as a series: the same opening, question and ending for any kind of team; every field brings its own middle and finale.
// makeFilm({ lines, team: [[avatar, name, verb] x 5], ask, middle(c), finale(c) }). Same 100 BPM grid as film2arx.
import { clamp, lerp, mix, E, prog, spring, ring, key, typist, cursor, h } from '../studio/studio.js';
import { flat, P } from '../studio/flat.js';
import { CROWD } from '../studio/crowd.js';
'''+head+'\n'+T+'''
export const GROW = T.pay + 0.22;

export const makeFilm = (cfg) => ({ width: W, height: H, fps: 60, duration: T.end, bg: P.paper, setup: async (stage) => {
'''+r(helpers,)+'''
  /** the size at which `str` is at most `maxW` wide */
  const fit = (str, size, maxW) => { const s = AT(str, { size, visible: false }); return Math.min(size, (size * maxW) / s.cw); };
'''+s13+'\n'+roll+'''

  // ================================================================ 4 to 6. the field's own story, 15.6 to 33.6
  /** a sheet of vector art, viewBox 0 0 vw vh, drawn at w px wide */
  const art = (html, vw, vh, w, order, props = {}) => { const el = h('div', { html: `<svg viewBox="0 0 ${vw} ${vh}" style="display:block;width:100%;height:100%;overflow:visible">${html}</svg>` }); const s = stage.sheet(el, { w, h: (w * vh) / vw, space: 'screen', order, visible: false, ...props }); s.svg = el.firstChild; return s; };
  /** an agent that belongs to one scene */
  const actor = (name, { size = 600, x, y, ink = P.ink, dab = P.orange, order, t0, t1, work = [], flip = false, move = null, dabOn }) => { const a = F.av(CROWD[name] ?? name, { size, order, ink, dab, x: x / W, ...(dabOn ? { dabOn } : {}) }); for (const [a0, st] of work) { a.go(st, a0); } a.s.visible = false; if (flip) { a.a.el.style.transform = 'scaleX(-1)'; }
    a.at = (t) => { const d = a.dab(t); if (d && flip) { d.x = 2 * a.s.pos[0] - d.x; } return d; };
    acts.push((t) => { const on = within(t, t0, t1); a.s.visible = on; if (!on) { return; } a.s.pos = [x, y, 0]; a.s.scale = pop(t, t0, 3, 0.52); a.s.rot = [0, 0, 0]; if (move) { move(a.s, t, a); } a.draw(t); }); return a; };
  /** a full-screen colour that slides in over the old scene and becomes the world */
  const wipe = (t0, col, dir, order, dur = 0.3) => { const b = F.box({ order }); stage.cue(t0 + 0.06, 'whoosh', 0.7, 0.5, { dur: 0.34 }); worlds.push([t0 + dur, col]); acts.push((t) => { b.visible = within(t, t0, t0 + dur + 0.02); if (b.visible) { const e = 1 - prog(t, t0, dur, E.out4); b.put({ x: W / 2 + dir[0] * e * (W + 20), y: H / 2 + dir[1] * e * (H + 20), w: W + 8, h: H + 8, fill: col }); } }); return b; };
  /** a shape that grows into the whole screen and becomes the world; from(t) = {x, y, w, h, r} */
  const flood = (t0, col, from, order, dur = 0.34) => { const b = F.box({ order }); stage.cue(t0, 'whoosh', 0.9, 0.5, { dur: 0.45 }); stage.cue(t0 + 0.02, 'sub', 0.6, 0.5); worlds.push([t0 + dur, col]); acts.push((t) => { b.visible = within(t, t0, t0 + dur + 0.02); if (b.visible) { const u = prog(t, t0, dur, E.io3); const f = from(t0); b.put({ x: lerp(f.x, W / 2, u), y: lerp(f.y, H / 2, u), w: lerp(f.w, W + 8, u), h: lerp(f.h, H + 8, u), r: lerp(f.r ?? 0, 0, u), fill: col }); } }); return b; };
  /** the first agent alone on orange, three lines beside it, then its ink takes the screen from the point `pt` of its drawing */
  const alone = (name, words, pt, size, work = 'working') => { const A = actor(name, { size: 700, x: 480, y: 560, dab: P.white, order: 221, t0: T.inv + 0.18, t1: T.code + 0.02, work: [[T.inv + 0.5, work]] }); words.forEach((w, i) => { say(w, T.inv + 0.3 + 0.1 * i, T.zoom + 0.2 + 0.03 * i, { col: P.white, size: 150, y: 300 + 200 * i, order: 240 }); }); stage.cue(T.inv + 0.1, 'stamp', 0.7, 0.3); stage.cue(T.zoom + 0.2, 'swell', 0.6, 0.5, { dur: 0.6 });
    flood(T.code - 0.36, P.ink, (t) => { const p = A.pt(pt[0], pt[1]); const u = A.unit(); return { x: p[0], y: p[1], w: size[0] * u, h: size[1] * u, r: 10 }; }, 260, 0.36); return A; };
  /** a tick mark in a disc */
  const tickArt = (order, col = P.orange, line = '#fff', w = 80) => art(`<circle cx="12" cy="12" r="12" fill="${col}"/><path d="M6.4 12.5 10.4 16.4 17.8 8.2" fill="none" stroke="${line}" stroke-width="2.7" stroke-linecap="round" stroke-linejoin="round"/>`, 24, 24, w, order);
  // the slab that ends every middle on 33.6
  const slab = F.box({ order: 600 }); stage.cue(T.slam, 'swell', 1, 0.5, { dur: 1.1 }); stage.cue(T.slam, 'impact', 1, 0.5); worlds.push([T.slam, P.orange]);
  const slabY = (t) => key(t, [[32.75, 0], [33.05, 80, E.out3], [33.2, 80], [T.slam, H + 4, E.in4]]); acts.push((t) => { const y = t < T.slam ? slabY(t) : 0; slab.put({ x: W / 2, y: y / 2 - 2, w: W + 8, h: y + 4, fill: P.orange, visible: y > 0 }); });
  /** under the slab things get pushed down and squeezed */
  const press = (s, t) => { const y = slabY(t); if (y > 0 && s.visible) { const f = 1 - y / H; const k = Array.isArray(s.scale) ? s.scale : [s.scale, s.scale]; s.pos = [s.pos[0], y + s.pos[1] * f, 0]; s.scale = [k[0] * (1 + 0.25 * (1 - f)), k[1] * f]; } };
  const LAMPS = (col = P.ink, dab = P.orange) => `<path d="M30 8H70L88 58H12Z" fill="${col}"/><rect x="46" y="58" width="8" height="46" fill="${col}"/><rect x="26" y="102" width="48" height="10" rx="5" fill="${col}"/><circle cx="50" cy="66" r="9" fill="${dab}"/>`;
  const CUP = (col = P.ink, dab = P.orange) => `<path d="M18 40H86V76a28 28 0 0 1-28 28H46A28 28 0 0 1 18 76Z" fill="${col}"/><path d="M84 50h8a14 14 0 0 1 0 28h-9" fill="none" stroke="${col}" stroke-width="9"/><circle cx="52" cy="25" r="9" fill="${dab}"/>`;
  const HEARTP = 'M50 88C20 64 8 50 8 33A21 21 0 0 1 50 26A21 21 0 0 1 92 33C92 50 80 64 50 88Z';
  const c = { stage, F, AT, say, acts, worlds, within, pop, hop, W, H, T, GROW, LTR, QUIET, clipRect, rotv, fl, art, actor, wipe, flood, alone, tickArt, press, slabY, fit, LAMPS, CUP, HEARTP, CROWD, cursor: (o) => cursor(stage, o) };
  cfg.middle(c);

'''+ap+'\n'+ap2+'\n  const rball = F.box({ order: 746 });\n'+r(e,(' const GROW = T.pay + 0.22;',''))+'\n'+act+''' });
  worlds.push([T.ship + 0.5, P.ink]);
  // ================================================================ 7b. the field's own payoff, 36.0 to 41.6
  if (cfg.done) { say(cfg.done, T.sail, T.phone - 0.02, { col: P.paper, size: 120, y: 160, x: W - 110, order: 745 }); }
  /** the round or long button that becomes the full stop of "one sentence": from {x, y, w, h}, call every frame from GROW on */
  const stopB = F.box({ order: 800 }); acts.push((t) => { stopB.visible = false; if (!within(t, GROW, GROW + 0.62) || !c.last) { return; } const g = prog(t, GROW, 0.62, E.io3); const p = hop(GROW + 0.62 * g, GROW, GROW + 0.62, [c.last.x, c.last.y], ED, 120); stopB.put({ x: p[0], y: p[1], w: lerp(c.last.w, 2 * ER, g), h: lerp(c.last.h, 2 * ER, g), r: 200, fill: P.orange }); });
  /** a paper panel that grows into the paper world: from {x, y, w, h, r} */
  const endP = F.box({ order: 760 }); acts.push((t) => { endP.visible = false; if (!within(t, GROW, GROW + 0.64) || !c.panel) { return; } const g = prog(t, GROW, 0.6, E.io3); endP.put({ x: lerp(c.panel.x, W / 2, g), y: lerp(c.panel.y, H / 2, g), w: lerp(c.panel.w, W + 8, g), h: lerp(c.panel.h, H + 8, g), r: lerp(c.panel.r, 0, g), fill: P.paper }); });
  cfg.finale(c);
  worlds.push([GROW + 0.62, P.paper]);

'''+end+'''

  // the frame. A film's scenes add their worlds in any order
  worlds.sort((a, b) => a[0] - b[0]);
  return (t) => { let col = P.paper; for (const [tw, wc] of worlds) { if (t >= tw) { col = wc; } } bg.fill(col); for (const a of acts) { a(t); } };
} });
'''
open('teams/base.js','w').write(base)