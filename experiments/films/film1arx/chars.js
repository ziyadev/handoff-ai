// The five "other tools" of film 1 as cut-paper characters. Pure SVG strings, no state. See CHARACTERS.md.
// Local coordinates: origin at the body's centre, y down. Every piece is its own sheet so it can squash, tip and chomp.
export const K = '#1C1B19'; export const W = '#F5F3EF'; export const O = '#E2401F'; export const WH = '#FFFFFF';
export const SAND = '#D8D1C3'; export const STONE = '#A9A398';
const SH = 'rgba(0,0,0,.3)'; const SX = 14; const SY = 18;
const f1 = (n) => n.toFixed(1);
const poly = (pts) => `M${pts.map(([x, y]) => `${f1(x)} ${f1(y)}`).join('L')}Z`;
/** a piece: { html, w, h } ; (0,0) of the drawing is the centre of the box */
export const piece = (w, hh, inner, shadow = '') => ({ w, h: hh, html: `<svg viewBox="${-w / 2} ${-hh / 2} ${w} ${hh}" width="${w}" height="${hh}" style="display:block;overflow:visible">${shadow ? `<g transform="translate(${SX} ${SY})" fill="${SH}">${shadow}</g>` : ''}${inner}</svg>` });
const cut = (d, fill, w, hh, extra = '') => piece(w, hh, `<path d="${d}" fill="${fill}"/>${extra}`, `<path d="${d}"/>`);

// 1 DOT: round, eager, bounces. One wide slot of a mouth. Takes the report like a letterbox.
const dotD = 'M-296 6 C-300 -160 -168 -298 4 -294 C172 -290 298 -158 294 8 C290 170 160 296 -6 292 C-168 288 -292 164 -296 6Z';
// 2 SLAB: square, stiff, ticks from pose to pose. One caret of an eye. Gets the report slapped on its face.
const slabD = poly([[-252, -244], [168, -256], [256, -170], [248, 250], [-244, 256]]);
// 3 SPIKE: a starburst, nervous, never still. One dot of an eye. The report ends up impaled on a point.
const spikeD = poly(Array.from({ length: 22 }, (_, i) => { const a = (i / 22) * Math.PI * 2 - Math.PI / 2 + 0.06; const r = i % 2 ? 196 + (i % 3) * 7 : 306 - (i % 5) * 9; return [r * Math.cos(a), r * Math.sin(a)]; }));
// 4 ARCH: tall, slow, heavy-lidded. A visor slot and two mitts. Holds the report and sags.
const archD = 'M-186 322 L-180 -136 A182 182 0 0 1 184 -132 L188 318 Z';
// 5 JAW: a stapler. No face at all. Bites down on the report.
// (5 is a stapler: a long arm on a rivet over a flat base)
const jawUpD = 'M-312 26 C-316 -30 -280 -78 -222 -84 L236 -104 C286 -106 318 -70 316 -20 L312 96 L170 100 L150 62 L-306 70 Z';
const jawLoD = poly([[-322, 178], [324, 172], [318, -30], [186, -22], [180, 104], [-320, 110]]);

const ink2 = (c) => (c === K ? '#3B3935' : '#8D877C');
/** one character in any colours: make('dot', WH, K) → { id, col, body, feat, featAt, featRot, ...extras } */
export const make = (id, col, ink = K) => {
  const eye = (w, hh, inner) => piece(w, hh, inner);
  if (id === 'dot') { return { id, col, body: cut(dotD, col, 600, 600), feat: eye(300, 60, `<rect x="-150" y="-26" width="300" height="52" rx="26" fill="${ink}"/>`), featAt: [10, 78], featRot: -4,
    /** the lip: the body again, cut off below the slot, so a sheet between body and lip looks posted into the mouth */
    lip: piece(600, 600, `<clipPath id="dlip"><path d="M-320 -320 H320 V55 L-320 100 Z"/></clipPath><path d="${dotD}" fill="${col}" clip-path="url(#dlip)"/><g transform="translate(10 78) rotate(-4)"><path d="M-150 1 a26 26 0 0 1 26 -27 h248 a26 26 0 0 1 26 27 Z" fill="${ink}"/></g>`) }; }
  if (id === 'slab') { return { id, col, body: cut(slabD, col, 520, 520), feat: eye(60, 190, `<rect x="-27" y="-92" width="54" height="184" rx="6" fill="${ink}"/>`), featAt: [150, -150], featRot: 3 }; }
  if (id === 'spike') { return { id, col, body: cut(spikeD, col, 620, 620), feat: eye(120, 120, `<circle r="56" fill="${ink}"/>`), featAt: [-60, -120], featRot: 0,
    /** the two lowest points again, to lay over a sheet that is stuck on them */
    tips: piece(620, 620, `<clipPath id="stip"><path d="M-320 232 H320 V330 H-320 Z"/></clipPath><path d="${spikeD}" fill="${col}" clip-path="url(#stip)"/>`) }; }
  if (id === 'arch') { return { id, col, body: cut(archD, col, 380, 650), feat: eye(230, 70, `<path d="M-112 -30 H112 V4 A30 30 0 0 1 82 32 H-82 A30 30 0 0 1 -112 4 Z" fill="${ink}"/>`), featAt: [0, -150], featRot: 0,
    mitt: cut('M-74 -6 C-76 -52 -40 -82 4 -80 C50 -78 80 -44 76 2 C72 46 40 78 -6 76 C-48 74 -72 40 -74 -6Z', col, 160, 160) }; }
  const fl = (d, fill) => piece(620, 360, `<path d="${d}" fill="${fill}" transform="scale(-1 1)"/>`, `<path d="${d}" transform="scale(-1 1)"/>`); return { id, col, body: fl(jawLoD, ink2(col)), up: fl(jawUpD, col), hinge: [-250, 30], feat: eye(90, 90, `<circle r="34" fill="${ink}"/>`), featAt: [-250, 30], featRot: 0 };
};
export const CHARS = [['dot', WH], ['slab', SAND], ['spike', WH], ['arch', W], ['jaw', '#BDB7AB']].map(([id, col]) => make(id, col, K));
/** a speech bubble as a cut shape: rounded slab with a tail at ('l'|'r'|'t'|'b') */
export const bubbleD = (w, hh, r, tail = 'bl') => { const x = w / 2; const y = hh / 2; const t = { bl: `M${-x + r * 0.9} ${y - 4} L${-x - 34} ${y + 74} L${-x + r * 0.9 + 110} ${y - 4}Z`, br: `M${x - r * 0.9} ${y - 4} L${x + 34} ${y + 74} L${x - r * 0.9 - 110} ${y - 4}Z`, tl: `M${-x + r * 0.9} ${-y + 4} L${-x - 34} ${-y - 74} L${-x + r * 0.9 + 110} ${-y + 4}Z`, tr: `M${x - r * 0.9} ${-y + 4} L${x + 34} ${-y - 74} L${x - r * 0.9 - 110} ${-y + 4}Z` }[tail] ?? '';
  return `M${-x + r} ${-y} H${x - r} A${r} ${r} 0 0 1 ${x} ${-y + r} V${y - r} A${r} ${r} 0 0 1 ${x - r} ${y} H${-x + r} A${r} ${r} 0 0 1 ${-x} ${y - r} V${-y + r} A${r} ${r} 0 0 1 ${-x + r} ${-y}Z ${t}`; };
export const bubble = (w, hh, fill, tail, r = 60) => cut(bubbleD(w, hh, r, tail), fill, w, hh);
export const ASK = ['ما الخلل؟', 'أي ملف؟', 'أي سجلّات؟', 'كيف يتكرر؟', 'ما السياق؟'];
