// node src/dump.mjs <spec.json> → jsonl of paint layers.  spec: [{a, s, t}] hold | {a, from, to, h, t0?} passage | small
import { readFileSync, writeFileSync } from 'node:fs';
import { AGENTS } from '../app/agents.js'; import { hold, paint, passage } from '../app/engine.js';
const [, , inp, out] = process.argv; const cache = new Map();
writeFileSync(out, JSON.stringify(JSON.parse(readFileSync(inp, 'utf8')).map((q) => { let p; if (q.to) { const k = [q.a, q.from, q.to].join(); if (!cache.has(k)) { cache.set(k, passage(hold(AGENTS[q.a], q.from, q.t0 ?? 0), hold(AGENTS[q.a], q.to, 0))); } p = cache.get(k).at(q.h); } else { p = hold(AGENTS[q.a], q.s, q.t); } return paint(p, { small: q.small }); })));
