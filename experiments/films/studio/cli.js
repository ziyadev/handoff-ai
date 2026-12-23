#!/usr/bin/env node
// Studio command line. See STUDIO.md.
//   node cli.js render <film.js> [--out silent.mp4] [--scale 1] [--fps 60] [--from 0] [--to end] [--workers 3] [--mb 12] [--crf 16] [--only 9-12,36-39]   (parts of 3 s are kept in <out>.parts; --only re-renders the parts that overlap and re-joins, no re-encode)
//   node cli.js preview <film.js> [--out preview.mp4]        (half size, 30 fps, no motion blur)
//   node cli.js still <film.js> <t,t,...> [--out dir] [--scale 1] [--mb 12]
//   node cli.js cues <film.js> [--out cues.json]
//   node cli.js sheet <video> [--every 0.5] [--cols 6] [--from 0] [--to end] [--w 480] [--out sheet.png]
//   node cli.js frames <video> <t> [--n 8] [--step 1] [--out dir]       consecutive full-size frames from time t
//   node cli.js check <video>                                          frame-difference check: pops and stalls
//   node cli.js mux <silent.mp4> <audio> <out.mp4>
const fs = require('node:fs'); const path = require('node:path'); const http = require('node:http'); const { spawn, spawnSync, fork } = require('node:child_process');
let playwright; try { playwright = require('playwright'); } catch { playwright = require('/opt/node-tools/node_modules/playwright'); }
const sharp = require('sharp');
const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2); const cmd = args[0];
const opt = (name, def) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : def; };
const flag = (name) => args.includes(`--${name}`);
const pos = args.slice(1).filter((a, i, all) => !a.startsWith('--') && !(all[i - 1] ?? '').startsWith('--'));
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg' };
const serve = () => new Promise((res) => { const s = http.createServer((q, r) => { const p = path.join(ROOT, decodeURIComponent(q.url.split('?')[0])); if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'content-type': MIME[path.extname(p)] ?? 'application/octet-stream', 'cache-control': 'no-store' }); fs.createReadStream(p).pipe(r); }); s.listen(0, '127.0.0.1', () => res({ port: s.address().port, close: () => s.close() })); });
const openFilm = async (port, filmFile, scale) => {
  const rel = `/${path.relative(ROOT, path.resolve(filmFile)).split(path.sep).join('/')}`;
  const browser = await playwright.chromium.launch({ args: ['--disable-lcd-text', '--font-render-hinting=none', '--force-color-profile=srgb', '--disable-frame-rate-limit', '--disable-gpu-vsync'] });
  const probe = await browser.newPage(); await probe.goto(`http://127.0.0.1:${port}/studio/film.html?film=${encodeURIComponent(rel)}`); await probe.waitForFunction('window.__ready || window.__error', null, { timeout: 60000 });
  const err = await probe.evaluate('window.__error'); if (err) { throw new Error(err); }
  const meta = await probe.evaluate('({ w: __film.width, h: __film.height, fps: __film.fps, duration: __film.duration })'); await probe.close();
  const ctx = await browser.newContext({ viewport: { width: meta.w, height: meta.h }, deviceScaleFactor: scale }); const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') { console.error('[page]', m.text()); } }); page.on('pageerror', (e) => console.error('[page]', e.message));
  await page.goto(`http://127.0.0.1:${port}/studio/film.html?film=${encodeURIComponent(rel)}`); await page.waitForFunction('window.__ready || window.__error', null, { timeout: 60000 });
  const cdp = await ctx.newCDPSession(page);
  return { browser, page, cdp, meta };
};
const W2 = (n) => 2 * Math.round(n / 2);
/** one finished frame as raw RGB: k sub-frame samples averaged */
const grab = async (film, t, fps, mb, shutter) => {
  const k = mb > 1 ? await film.page.evaluate(([tt, sh, mk]) => window.__film.plan(tt, sh, mk), [t, shutter, mb]) : 1;
  let acc = null; let first = null;
  for (let i = 0; i < k; i++) {
    const ts = k === 1 ? t : t + ((i + 0.5) / k) * (shutter / fps);
    await film.page.evaluate((tt) => window.__film.seek(tt), ts);
    let shot = null; for (let tr = 0; !shot; tr++) { try { shot = await film.cdp.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true }); } catch (e) { if (tr >= 5 || !/Unable to capture/.test(String(e))) { throw e; } await new Promise((r) => setTimeout(r, 400 * (tr + 1))); } }
    const { data, info } = await sharp(Buffer.from(shot.data, 'base64')).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    if (k === 1) { return { data, info, k }; }
    if (!acc) { acc = new Uint16Array(data.length); first = info; } for (let j = 0; j < data.length; j++) { acc[j] += data[j]; }
  }
  const out = Buffer.allocUnsafe(acc.length); const half = k >> 1; for (let j = 0; j < acc.length; j++) { out[j] = (acc[j] + half) / k; }
  return { data: out, info: first, k };
};
const encoder = (w, h, fps, crf, out) => spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${w}x${h}`, '-r', String(fps), '-i', '-', '-vf', `scale=${W2(w)}:${W2(h)}:flags=lanczos+accurate_rnd+full_chroma_int:in_range=pc:out_color_matrix=bt709:out_range=tv,format=yuv420p`, '-c:v', 'libx264', '-profile:v', 'high', '-preset', 'medium', '-crf', String(crf), '-g', String(fps), '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv', '-movflags', '+faststart', out], { stdio: ['pipe', 'inherit', 'inherit'] });

const renderSegment = async ({ port, film: filmFile, scale, fps, f0, f1, mb, shutter, crf, out }) => {
  const film = await openFilm(port, filmFile, scale); let enc = null; let samples = 0;
  for (let f = f0; f < f1; f++) {
    const fr = await grab(film, f / fps, fps, mb, shutter); samples += fr.k;
    enc ??= encoder(fr.info.width, fr.info.height, fps, crf, out);
    if (!enc.stdin.write(fr.data)) { await new Promise((r) => enc.stdin.once('drain', r)); }
    if (process.send && (f - f0) % 10 === 9) { process.send({ done: f - f0 + 1, samples }); }
  }
  enc.stdin.end(); await new Promise((r) => enc.on('close', r)); await film.browser.close(); if (process.send) { process.send({ done: f1 - f0, samples, end: true }); }
};

const main = async () => {
  if (cmd === '__segment') { await renderSegment(JSON.parse(args[1])); return; }
  if (cmd === 'render' || cmd === 'preview') {
    const filmFile = pos[0]; const pv = cmd === 'preview'; const srv = await serve(); const probe = await openFilm(srv.port, filmFile, 1); const meta = probe.meta;
    const cuesOut = opt('cues', path.join(path.dirname(filmFile), 'cues.json')); fs.writeFileSync(cuesOut, JSON.stringify(await probe.page.evaluate('__film.cues()'), null, 1)); await probe.browser.close();
    const fps = +opt('fps', pv ? 30 : meta.fps); const scale = +opt('scale', pv ? 0.5 : 1); const mb = flag('nomb') ? 1 : +opt('mb', pv ? 1 : 12); const from = +opt('from', 0); const to = +opt('to', meta.duration);
    const out = path.resolve(opt('out', path.join(path.dirname(filmFile), pv ? 'preview.mp4' : 'silent.mp4'))); const workers = +opt('workers', 3); const crf = +opt('crf', pv ? 20 : 16);
    const F0 = Math.round(from * fps); const F1 = Math.round(to * fps); const total = F1 - F0; const partLen = pv ? Math.ceil(total / Math.max(1, workers)) : Math.round(+opt('part', 3) * fps); const parts = Math.ceil(total / partLen); const tmp = `${out}.parts`; const only = opt('only', null); const ranges = only ? only.split(',').map((q) => q.split('-').map(Number)) : null; if (!ranges) { fs.rmSync(tmp, { recursive: true, force: true }); } fs.mkdirSync(tmp, { recursive: true });
    const jobs = Array.from({ length: parts }, (_, i) => ({ port: srv.port, film: path.resolve(filmFile), scale, fps, f0: F0 + i * partLen, f1: Math.min(F1, F0 + (i + 1) * partLen), mb, shutter: +opt('shutter', 0.5), crf, out: path.join(tmp, `p${String(i).padStart(3, '0')}.mp4`) }));
    const todo = jobs.map((j, i) => i).filter((i) => !ranges || !fs.existsSync(jobs[i].out) || ranges.some(([a, b]) => jobs[i].f0 / fps < b && jobs[i].f1 / fps > a)); if (ranges) { console.log(`re-rendering parts ${todo.join(',')} of ${parts}`); }
    const t0 = Date.now(); const done = new Array(parts).fill(0); let samples = 0; let next = 0; let lastLog = 0;
    await new Promise((res, rej) => { let live = 0; const start = () => { while (live < workers && next < todo.length) { const i = todo[next++]; live++; const c = fork(__filename, ['__segment', JSON.stringify(jobs[i])]); let s0 = 0;
      c.on('message', (m) => { done[i] = m.done; samples += m.samples - s0; s0 = m.samples; const d = done.reduce((a, b) => a + b, 0); if (Date.now() - lastLog > 15000) { lastLog = Date.now(); const el = (Date.now() - t0) / 1000; console.log(`${d}/${total} frames, ${(samples / Math.max(d, 1)).toFixed(1)} samples/frame, ${el.toFixed(0)}s, eta ${((el / Math.max(d, 1)) * (total - d)).toFixed(0)}s`); } });
      c.on('exit', (code) => { live--; if (code) { rej(new Error(`segment ${i} failed`)); return; } if (next >= todo.length && live === 0) { res(); } else { start(); } }); } if (!todo.length) { res(); } }; start(); });
    fs.writeFileSync(path.join(tmp, 'list.txt'), jobs.map((j) => `file '${j.out}'`).join('\n'));
    const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', path.join(tmp, 'list.txt'), '-c', 'copy', '-movflags', '+faststart', out], { stdio: 'inherit' }); if (r.status) { throw new Error('concat failed'); }
    if (pv) { fs.rmSync(tmp, { recursive: true, force: true }); } srv.close(); console.log(`${out}  ${total} frames  ${((Date.now() - t0) / 1000).toFixed(0)}s  ${(samples / total).toFixed(2)} samples/frame`); return;
  }
  if (cmd === 'still') {
    const srv = await serve(); const scale = +opt('scale', 1); const film = await openFilm(srv.port, pos[0], scale); const dir = opt('out', path.join(path.dirname(pos[0]), 'stills')); fs.mkdirSync(dir, { recursive: true }); const mb = flag('nomb') ? 1 : +opt('mb', 12);
    for (const ts of pos[1].split(',')) { const t = +ts; const fr = await grab(film, t, film.meta.fps, mb, 0.5); const o = path.join(dir, `${opt('name', 't')}${t.toFixed(3).padStart(7, '0')}.png`); await sharp(fr.data, { raw: { width: fr.info.width, height: fr.info.height, channels: 3 } }).png().toFile(o); console.log(o, `k=${fr.k}`); }
    await film.browser.close(); srv.close(); return;
  }
  if (cmd === 'cues') { const srv = await serve(); const film = await openFilm(srv.port, pos[0], 0.25); const o = opt('out', path.join(path.dirname(pos[0]), 'cues.json')); fs.writeFileSync(o, JSON.stringify(await film.page.evaluate('__film.cues()'), null, 1)); await film.browser.close(); srv.close(); console.log(o); return; }
  if (cmd === 'sheet') {
    const every = +opt('every', 0.5); const cols = +opt('cols', 6); const w = +opt('w', 480); const from = +opt('from', 0); const to = opt('to', null); const out = opt('out', pos[0].replace(/\.mp4$/, '.sheet.png'));
    const dur = +spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', pos[0]]).stdout.toString(); const fpsV = eval(spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=r_frame_rate', '-of', 'csv=p=0', pos[0]]).stdout.toString().trim());
    const end = to ? +to : dur; const step = Math.max(1, Math.round(every * fpsV)); const f0 = Math.round(from * fpsV); const f1 = Math.round(end * fpsV); const n = Math.ceil((f1 - f0) / step); const rows = Math.ceil(n / cols);
    const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', pos[0], '-vf', `select='between(n\\,${f0}\\,${f1 - 1})*not(mod(n-${f0}\\,${step}))',scale=${w}:-1,drawtext=text='%{eif\\:t*100\\:d}':x=8:y=8:fontsize=${Math.round(w / 20)}:fontcolor=white:box=1:boxcolor=black@0.6,tile=${cols}x${rows}:padding=4:color=0x444444`, '-vsync', '0', '-frames:v', '1', out], { stdio: 'inherit' }); console.log(out, r.status, '(labels are hundredths of a second)'); return;
  }
  if (cmd === 'frames') {
    const t = +pos[1]; const n = +opt('n', 8); const step = +opt('step', 1); const dir = opt('out', path.join(path.dirname(pos[0]), 'frames')); fs.mkdirSync(dir, { recursive: true }); const cols = +opt('cols', 0);
    const fpsV = eval(spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=r_frame_rate', '-of', 'csv=p=0', pos[0]]).stdout.toString().trim());
    if (cols) { const o = path.join(dir, `f${t.toFixed(3)}.png`); spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', String(Math.max(0, t - 0.0001)), '-i', pos[0], '-vf', `select='not(mod(n\\,${step}))',scale=${opt('w', 960)}:-1,tile=${cols}x${Math.ceil(n / cols)}:padding=4`, '-frames:v', '1', o], { stdio: 'inherit' }); console.log(o); return; }
    spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', String(Math.max(0, t - 0.0001)), '-i', pos[0], '-vf', `select='not(mod(n\\,${step}))'`, '-vsync', '0', '-frames:v', String(n), path.join(dir, `f${t.toFixed(3)}_%02d.png`)], { stdio: 'inherit' }); console.log(dir, fpsV); return;
  }
  if (cmd === 'check') {
    // mean absolute difference between consecutive frames at 320 px; a pop is a frame far above its neighbours, a stall is a run of identical frames
    const fpsV = eval(spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=r_frame_rate', '-of', 'csv=p=0', pos[0]]).stdout.toString().trim()); const w = 320; const hgt = +opt('h', 180); const size = w * hgt;
    const p = spawn('ffmpeg', ['-loglevel', 'error', '-i', pos[0], '-vf', `scale=${w}:${hgt},format=gray`, '-f', 'rawvideo', '-'], { stdio: ['ignore', 'pipe', 'inherit'] }); const chunks = []; for await (const c of p.stdout) { chunks.push(c); } const buf = Buffer.concat(chunks); const n = Math.floor(buf.length / size); const d = [0];
    for (let i = 1; i < n; i++) { let s = 0; const a = (i - 1) * size; const b = i * size; for (let j = 0; j < size; j++) { s += Math.abs(buf[a + j] - buf[b + j]); } d.push(s / size); }
    const pops = []; const stalls = []; let run = 0; const stallMin = +opt('stall', 0.5) * fpsV; const ignore = (opt('still', '') || '').split(',').filter(Boolean).map((r) => r.split('-').map(Number));
    for (let i = 2; i < n - 2; i++) { const nb = Math.max(d[i - 1], d[i + 1], d[i - 2], d[i + 2]); if (d[i] > 1.2 && d[i] > nb * 3.2 + 0.8) { pops.push({ t: +(i / fpsV).toFixed(3), diff: +d[i].toFixed(2), around: +nb.toFixed(2) }); } }
    for (let i = 1; i <= n; i++) { if (i < n && d[i] < 0.004) { run++; } else { if (run >= stallMin) { const t0 = (i - run) / fpsV; if (!ignore.some(([a, b]) => t0 >= a && t0 <= b)) { stalls.push({ from: +t0.toFixed(2), to: +(i / fpsV).toFixed(2) }); } } run = 0; } }
    console.log(JSON.stringify({ frames: n, fps: fpsV, pops, stalls, meanDiff: +(d.reduce((a, b) => a + b, 0) / n).toFixed(3) }, null, 1)); return;
  }
  if (cmd === 'mux') {
    const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', pos[0], '-i', pos[1], '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '256k', '-ar', '48000', '-shortest', '-movflags', '+faststart', pos[2]], { stdio: 'inherit' }); console.log(pos[2], r.status); return;
  }
  console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(1, 12).join('\n'));
};
main().catch((e) => { console.error(e); process.exit(1); });
