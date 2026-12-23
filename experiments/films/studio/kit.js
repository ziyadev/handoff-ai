// The Handoff interface, rebuilt for film: big type, real words, no screenshots. Every builder returns an element;
// mount(stage, el, { w, ...sheetProps }) measures its height and makes it a sheet.
import { h } from './studio.js';

export const C = { paper: '#F5F3EF', card: '#FFFFFF', ink: '#1C1B19', orange: '#E53E1E', mute: '#8C887F', line: '#E2DED6', soft: '#EBE8E1', inkSoft: '#3A3835', darkBg: '#1C1B19', darkPaper: '#F5F3EF', darkOrange: '#F0512B' };
const base = new URL('.', import.meta.url).href;
const css = `
@font-face{font-family:Geist;src:url(${base}fonts/geist-latin-wght-normal.woff2) format('woff2');font-weight:100 900;font-display:block}
@font-face{font-family:'Geist Mono';src:url(${base}fonts/geist-mono-latin-wght-normal.woff2) format('woff2');font-weight:100 900;font-display:block}
html{-webkit-font-smoothing:antialiased;text-rendering:geometricPrecision}
body{font-family:Geist,system-ui,sans-serif;color:${C.ink};font-weight:500;font-feature-settings:"ss01","cv11";letter-spacing:-0.012em}
.sheet *{box-sizing:border-box}
.k-measure{position:absolute;left:-99999px;top:0;visibility:hidden}
.k-head{font-weight:600;letter-spacing:-0.045em;line-height:0.98;white-space:nowrap}
.k-bubble{background:${C.ink};color:${C.paper};border-radius:44px;padding:34px 48px 38px;font-size:48px;line-height:1.22;font-weight:500;letter-spacing:-0.02em}
.k-card{background:${C.card};border-radius:36px;box-shadow:0 0 0 1.5px rgba(28,27,25,.07), 0 3px 0 rgba(28,27,25,.05)}
.k-row{padding:30px 40px 34px}
.k-row .n{font-size:38px;font-weight:650;letter-spacing:-0.02em;line-height:1.15}
.k-row .l{font-size:46px;font-weight:480;letter-spacing:-0.022em;line-height:1.2;margin-top:6px;white-space:nowrap}
.k-row .l.mute{color:${C.mute}}
.k-chip{display:inline-flex;align-items:center;gap:16px;background:${C.soft};border-radius:999px;padding:14px 30px;font-size:38px;font-weight:560;letter-spacing:-0.02em;white-space:nowrap}
.k-chip i{display:block;width:20px;height:20px;border-radius:50%;background:${C.orange}}
.k-composer{background:${C.card};border-radius:56px;box-shadow:0 0 0 2px rgba(28,27,25,.10);display:flex;align-items:center;padding:26px 28px 26px 52px;font-size:50px;letter-spacing:-0.022em}
.k-composer .ph{color:${C.mute};flex:1;white-space:nowrap}
.k-composer .tx{flex:1;white-space:nowrap}
.k-send{width:96px;height:96px;border-radius:50%;background:${C.ink};display:grid;place-items:center;flex:none}
.k-code{font-family:'Geist Mono',ui-monospace,monospace;font-size:40px;line-height:1.7;font-weight:450;letter-spacing:-0.03em;padding:22px 0 30px}
.k-code .ln{display:flex;white-space:pre;padding:0 44px 0 0;position:relative}
.k-code .ln b{font-weight:450;color:${C.mute};width:112px;text-align:right;padding-right:36px;flex:none;opacity:.75}
.k-code .ln.del{background:rgba(229,62,30,.13)} .k-code .ln.del span{color:#9c2a14}
.k-code .ln.add{background:rgba(28,27,25,.075)}
.k-code .ln.hit{background:rgba(229,62,30,.13)}
.k-code .dim{color:${C.mute}}
.k-file{font-family:'Geist Mono',ui-monospace,monospace;font-size:34px;font-weight:520;letter-spacing:-0.02em;padding:26px 44px 22px;border-bottom:2px solid ${C.line};display:flex;justify-content:space-between;color:${C.inkSoft}}
.k-approve{padding:52px 56px 52px}
.k-approve .eyebrow{font-size:34px;font-weight:600;color:${C.mute};letter-spacing:-0.01em;display:flex;align-items:center;gap:16px}
.k-approve .eyebrow i{display:block;width:22px;height:22px;border-radius:50%;background:${C.orange}}
.k-approve .q{font-size:88px;font-weight:620;letter-spacing:-0.045em;line-height:1;margin:26px 0 18px}
.k-approve .d{font-size:42px;line-height:1.25;color:${C.inkSoft};font-weight:470;letter-spacing:-0.02em}
.k-approve .btns{display:flex;gap:22px;margin-top:46px}
.k-btn{font-size:46px;font-weight:600;letter-spacing:-0.025em;border-radius:28px;padding:30px 54px 34px;white-space:nowrap;display:inline-block}
.k-btn.pri{background:${C.ink};color:${C.paper}} .k-btn.sec{background:${C.soft};color:${C.ink}} .k-btn.org{background:${C.orange};color:#fff}
.k-side{padding:40px 34px;font-size:40px;font-weight:520;letter-spacing:-0.02em}
.k-side .it{padding:18px 26px;border-radius:22px;display:flex;justify-content:space-between;white-space:nowrap;color:${C.inkSoft}} .k-side .it.on{background:${C.soft};color:${C.ink}} .k-side .sec{font-size:28px;font-weight:600;color:${C.mute};text-transform:uppercase;letter-spacing:.06em;padding:28px 26px 10px}
.k-col{padding:30px;font-size:38px} .k-col .t{font-weight:620;font-size:34px;color:${C.mute};padding:0 8px 22px;display:flex;justify-content:space-between} .k-col .c{background:${C.card};border-radius:26px;padding:26px 30px;margin-bottom:20px;box-shadow:0 0 0 1.5px rgba(28,27,25,.07);font-weight:520;letter-spacing:-0.02em;line-height:1.2}
.k-col .c small{display:block;font-size:30px;color:${C.mute};margin-top:10px;font-weight:500}
.k-phone{background:${C.ink};border-radius:92px;padding:20px}
.k-phone .scr{background:${C.card};border-radius:74px;overflow:hidden;position:relative;height:100%}
`;
document.head.append(h('style', { html: css }));
let measurer = null;
/** el + width → height in px (the element is left detached) */
export const measure = (el, w) => { measurer ??= document.body.appendChild(h('div', { class: 'k-measure sheet' })); el.style.width = w ? `${w}px` : 'max-content'; measurer.append(el); const r = { w: Math.ceil(el.getBoundingClientRect().width), h: Math.ceil(el.getBoundingClientRect().height) }; el.remove(); return r; };
/** mount(stage, el, { w, ...props }) → sheet sized to its content */
export const mount = (stage, el, { w = null, ...props } = {}) => { const m = measure(el, w); el.style.width = `${m.w}px`; el.style.height = `${m.h}px`; return stage.sheet(el, { w: m.w, h: m.h, ...props }); };

export const esc = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
export const MARK_PATH = 'M5 3.5v17M19 3.5v17M5 9h5c1.1 0 2 .9 2 2v2c0 1.1.9 2 2 2h5';
/** the Handoff mark: the H whose crossbar steps down. tile = on an ink tile, as in the app */
export const mark = ({ size = 160, color = C.ink, tile = false, tileColor = C.ink } = {}) => h('div', { style: { width: `${size}px`, height: `${size}px` }, html: tile
  ? `<svg viewBox="0 0 32 32" width="${size}" height="${size}" style="display:block"><rect width="32" height="32" rx="9" fill="${tileColor}"/><g transform="translate(3.5 3.5) scale(1.04)"><path d="${MARK_PATH}" fill="none" stroke="${color}" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></g></svg>`
  : `<svg viewBox="0 0 24 24" width="${size}" height="${size}" style="display:block"><path d="${MARK_PATH}" fill="none" stroke="${color}" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></svg>` });
export const arrowUp = (size = 44, color = C.paper) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" style="display:block"><path d="M12 19.5V5M5.5 11.2 12 4.6l6.5 6.6" fill="none" stroke="${color}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
export const tick = (size = 60, color = C.ink, sw = 3.4) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" style="display:block;overflow:visible"><path d="M4.5 12.8 9.6 18 19.8 6.4" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

export const headline = (text, { size = 150, color = C.ink, weight = 600 } = {}) => h('div', { class: 'k-head', style: { fontSize: `${size}px`, color, fontWeight: weight }, html: esc(text) });
export const bubble = (text) => h('div', { class: 'k-bubble', html: esc(text) });
/** a thread row: the agent's name and what it says. card: on a paper card. The avatar is its own sheet (see studio avatar()). */
export const row = ({ name, line, mute = false, card = true }) => h('div', { class: `k-row${card ? ' k-card' : ''}`, html: `<div class="n">${esc(name)}</div><div class="l${mute ? ' mute' : ''}">${esc(line)}</div>` });
export const chip = (text, { dot = true } = {}) => h('div', { class: 'k-chip', html: `${dot ? '<i></i>' : ''}<span>${esc(text)}</span>` });
export const sendButton = (size = 96) => h('div', { class: 'k-send', style: { width: `${size}px`, height: `${size}px` }, html: arrowUp(size * 0.46) });
export const composer = ({ placeholder = 'Message the team', text = '' } = {}) => h('div', { class: 'k-composer', html: `<div class="${text ? 'tx' : 'ph'}">${esc(text || placeholder)}</div><div class="k-send">${arrowUp(44)}</div>` });
/** code or a diff. lines: [{ n, text, k: '' | 'del' | 'add' | 'hit', html }] */
export const code = ({ file = null, note = '', lines }) => h('div', { class: 'k-card', html: `${file ? `<div class="k-file"><span>${esc(file)}</span><span style="color:${C.mute}">${esc(note)}</span></div>` : ''}<div class="k-code">${lines.map((l) => `<div class="ln ${l.k ?? ''}"><b>${l.k === 'del' ? '−' : l.k === 'add' ? '+' : (l.n ?? '')}</b><span>${l.html ?? esc(l.text)}</span></div>`).join('')}</div>` });
export const approval = ({ eyebrow = 'Release is waiting for you', q = 'Ship it?', d = '', yes = 'Ship it', no = 'Not yet' } = {}) => h('div', { class: 'k-card k-approve', html: `<div class="eyebrow"><i></i>${esc(eyebrow)}</div><div class="q">${esc(q)}</div><div class="d">${d}</div><div class="btns"><span class="k-btn pri" data-yes>${esc(yes)}</span><span class="k-btn sec" data-no>${esc(no)}</span></div>` });
export const button = (text, kind = 'pri') => h('span', { class: `k-btn ${kind}`, html: esc(text) });
export const sidebar = ({ items = [['Inbox', '2'], ['Threads', ''], ['Board', ''], ['Signals', ''], ['Routines', '']], threads = ['Checkout button', 'Flaky login test', 'Slow search'], on = 1 } = {}) => h('div', { class: 'k-card k-side', html: `${items.map(([a, b], i) => `<div class="it${i === on ? ' on' : ''}"><span>${esc(a)}</span><span style="color:${C.mute}">${esc(b)}</span></div>`).join('')}<div class="sec">Threads</div>${threads.map((t) => `<div class="it"><span>${esc(t)}</span></div>`).join('')}` });
export const boardColumn = ({ title, cards }) => h('div', { class: 'k-col', style: { background: C.soft, borderRadius: '36px' }, html: `<div class="t"><span>${esc(title)}</span><span>${cards.length}</span></div>${cards.map((c) => `<div class="c">${esc(c[0])}<small>${esc(c[1] ?? '')}</small></div>`).join('')}` });
/** the app, in parts (film 2 flies them in and slots them together; reuse for any exploded view) */
export const plate = (w, hgt, { r = 70, col = '#FBFAF8' } = {}) => h('div', { style: { width: `${w}px`, height: `${hgt}px`, background: col, borderRadius: `${r}px`, boxShadow: '0 0 0 2px rgba(28,27,25,.08)' } });
export const appHeader = ({ title = 'Checkout button', right = 'Just now' } = {}) => h('div', { class: 'k-card', style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 52px', fontSize: '50px', fontWeight: '620', letterSpacing: '-0.03em' }, html: `<span>${esc(title)}</span><span style="font-size:38px;font-weight:520;color:${C.mute}">${esc(right)}</span>` });
export const details = ({ title = 'Details', rows = [['Status', 'Working'], ['Started', 'Just now']], section = 'Agents' } = {}) => h('div', { class: 'k-card k-side', html: `<div class="sec" style="padding-top:8px">${esc(title)}</div>${rows.map(([a, b]) => `<div class="it"><span>${esc(a)}</span><span style="color:${C.mute}">${esc(b)}</span></div>`).join('')}<div class="sec">${esc(section)}</div>` });
export const pill = (name, status = 'Waiting') => h('div', { class: 'k-card', style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '26px 34px 30px', fontSize: '40px', fontWeight: '600', letterSpacing: '-0.02em', background: C.soft, boxShadow: 'none', borderRadius: '26px' }, html: `<span>${esc(name)}</span><span class="st" style="font-weight:500;color:${C.mute}">${esc(status)}</span>` });
/** a phone body; put your own screen element inside .scr */
export const phone = (screen, { w = 620, hgt = 1280 } = {}) => { const el = h('div', { class: 'k-phone', style: { width: `${w}px`, height: `${hgt}px` } }, h('div', { class: 'scr' }, screen)); return el; };
/** the end card: mark, name, line */
export const endCard = ({ line = '', color = C.ink, size = 1 } = {}) => h('div', { style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: `${34 * size}px`, color }, html: `<div style="display:flex;align-items:center;gap:${30 * size}px">${mark({ size: 120 * size, color }).innerHTML}<span class="k-head" style="font-size:${112 * size}px">Handoff AI</span></div>${line ? `<div style="font-size:${52 * size}px;font-weight:500;letter-spacing:-0.025em;opacity:.72">${esc(line)}</div>` : ''}` });
