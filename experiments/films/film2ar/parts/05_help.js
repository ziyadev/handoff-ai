  /** show a sheet only inside a screen rectangle (the second, re-tinted copy of an avatar where it crosses onto another colour); handles scale and rotation */
  const clipRect = (s, size, x0, y0, x1, y1) => { const k = Array.isArray(s.scale) ? s.scale[0] : s.scale; const a = (-s.rot[2] * PI) / 180; const c = Math.cos(a); const sn = Math.sin(a);
    const f = (x, y) => { const dx = (x - s.pos[0]) / k; const dy = (y - s.pos[1]) / k; return `${(dx * c - dy * sn + size / 2).toFixed(1)}px ${(dx * sn + dy * c + size / 2).toFixed(1)}px`; };
    s.el.style.clipPath = `polygon(${f(x0, y0)},${f(x1, y0)},${f(x1, y1)},${f(x0, y1)})`; };
  const rotv = (x, y, deg) => { const a = (deg * PI) / 180; return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]; };
  const QUIET = '#8A867E';
  const LAMP = (col = P.ink) => `<svg viewBox="0 0 100 120" style="display:block;width:100%;height:100%"><path d="M30 8H70L88 58H12Z" fill="${col}"/><rect x="46" y="58" width="8" height="46" fill="${col}"/><rect x="26" y="102" width="48" height="10" rx="5" fill="${col}"/><circle cx="50" cy="66" r="9" fill="#E2401F"/></svg>`;
