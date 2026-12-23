// createAvatar(canvas, agent) → { go(state), seek(state, seconds), pose(), stop() }
// Colours come from the CSS tokens --agent-ink and --agent-dab, so light and dark need no second set of drawings.
import { hold, paint, play } from './engine.js';
export const draw = (canvas, layers) => {
  const css = getComputedStyle(canvas); const ink = css.getPropertyValue('--agent-ink').trim() || '#1c1b19'; const dab = css.getPropertyValue('--agent-dab').trim() || '#e4401f';
  const px = Math.round((canvas.clientWidth || canvas.width) * (globalThis.devicePixelRatio || 1)); if (canvas.width !== px || canvas.height !== px) { canvas.width = px; canvas.height = px; }
  const c = canvas.getContext('2d'); c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, px, px); const k = px / 116; c.setTransform(k, 0, 0, k, 8 * k, 8 * k); c.lineJoin = 'miter'; c.miterLimit = 2.5;
  for (const l of layers) { const p = new Path2D(l.d); c.globalCompositeOperation = l.k === 'cut' ? 'destination-out' : 'source-over'; c.fillStyle = l.k === 'dab' ? dab : ink; c.fill(p); if (l.w) { c.lineWidth = l.w; c.strokeStyle = '#000'; c.stroke(p); } }
};
export const createAvatar = (canvas, agent, { state = 'idle' } = {}) => {
  const still = globalThis.matchMedia('(prefers-reduced-motion: reduce)'); const small = () => canvas.clientWidth <= 32;
  let film = play(agent, state); let now = state; let t0 = performance.now(); let raf = 0; let last = -1;
  const time = () => (performance.now() - t0) / 1000;
  const frame = () => { const k = Math.floor(time() * 24); if (k !== last) { last = k; draw(canvas, paint(film.at(k / 24 + 1e-4), { small: small() })); } raf = requestAnimationFrame(frame); };
  const start = () => { cancelAnimationFrame(raf); last = -1; if (still.matches) { draw(canvas, paint(hold(agent, now, 0), { small: small() })); } else { frame(); } };
  still.addEventListener('change', start); start();
  return {
    go: (s) => { if (s === now) { return; } if (still.matches) { now = s; film = play(agent, s); t0 = performance.now(); start(); return; } if (film.log.length > 12) { const l = film.log.at(-1); if (time() - l.t > 1) { film.log.splice(0, film.log.length - 1); } } film.go(s, Math.floor(time() * 24) / 24 + 1e-4); now = s; },
    seek: (s, sec) => { cancelAnimationFrame(raf); draw(canvas, paint(hold(agent, s, sec), { small: small() })); },
    state: () => now,
    stop: () => { cancelAnimationFrame(raf); still.removeEventListener('change', start); },
  };
};
