# The studio

A deterministic 3D stage built from DOM elements, rendered frame by frame in headless Chromium and piped to ffmpeg.
Film 2 (`../film2/film.js`) is the worked example: read it next to this page.

## Why DOM and not WebGL (measured on this machine: 4 cores, no GPU)
Text and UI are laid out and rasterised by the browser at the size they have on screen, so type is sharp at any zoom, and the
kit is plain HTML/CSS. Each sheet gets its own `matrix3d` (model x view x projection, computed in JS), a z-index from a painter's
sort and a CSS `blur()` from the depth of field. There is no `preserve-3d`, so nothing is ever clipped by the browser's 3D sorting.
Costs: about 50 ms per 1080p screenshot + about 3 ms per visible sheet + about 8 ms per blurred sheet. Film 2 at full quality
renders in about 15 to 20 minutes with 3 workers. Never put a CSS blur on a shadow or on something huge.

## Files
- `studio.js` (browser): maths, timeline helpers, stage, camera, sheets, shadows, bend/fold, avatars, typing, cursor, flights, cues, `runFilm`.
- `kit.js` (browser): the Handoff interface rebuilt at film size (body text 46 px, so a 1:1 camera gives readable UI), colours `C`, `mount()`.
- `avatar/` : the approved brush engine, copied unchanged from `../hand/final/app`. Drawn as SVG (sharp at any zoom).
- `fonts/` : Geist and Geist Mono (SIL OFL 1.1). `sharp` (Apache-2.0) is the only npm dependency; Playwright is pre-installed.
- `cli.js` (node): render, preview, still, cues, sheet, frames, check, mux.

## A film
```js
export default { width: 1920, height: 1080, fps: 60, duration: 48, bg: C.paper,
  setup: (stage) => { /* build sheets, schedule avatars, register cues */ return (t) => { /* set properties for time t */ }; } };
```
`frame(t)` must be a pure function of `t`: no clock, no `Math.random` (use `rng(seed)`, `noise`, `fbm`), no state carried between calls.
The renderer calls it in any order and several times per frame. DOM text changes inside `frame` are fine if they depend only on `t`.
Trap: a culled sheet is `display:none`, so `offsetLeft` and friends read 0 there. Measure once in `setup`.

## Stage
World units are CSS px; x right, y down, z toward the viewer. With the 50 mm lens (F = lens/36 x width = 2667 px) a sheet
2667 units from the camera is 1:1. To fill the frame with `wide` world px: distance = F x wide / width.
- `stage.sheet(el, { w, h, pos, rot:[rx,ry,rz], scale, opacity, anchor, parent, order, visible, dof, blur, shade, shadow })`.
  `parent` chains transforms and sorts the child right above its root. `space: 'screen'` = flat HUD in px.
  `shade` darkens paper as it turns from the light. `shadow: { z }` drops a soft shadow on an imaginary wall at world z;
  `shadow: { on: sheet }` drops it on another sheet. Shadows are pre-blurred bitmaps: soft with height and with defocus, cheap.
- `thick: px` gives a sheet visible thickness (two slabs behind it, colour `edge`); use it on the big pieces only, each costs two more sheets.
- `sheet.segment(n, 'x'|'y', pivot)` cuts a sheet into strips (set `sheet.back = '#colour'` first to give strips a plain paper back face); then `sheet.curl = degrees` rolls it and `sheet.creases = [deg, ...]`
  folds it (n-1 hinges). The content is cloned when you call it, so segment only when the content has stopped changing.
- `stage.camera`: `pos`, `target`, `roll`, `lens` (mm), `focus` (distance, default = to target), `aperture` (0 = no depth of field;
  150 is shallow), `maxBlur`, `shake` (handheld drift in px, seeded), `near`.
- `stage.project(p)`, `stage.screenOf(sheet, [x, y])`: where something is on screen (for cursors that must touch what they click).
- Motion blur is automatic: the renderer measures how far the fastest visible corner travels during the shutter (half a frame)
  and averages 1 to 12 sub-frame samples. Still frames cost one sample. Things that only change inside a sheet are not measured.

## Timeline helpers
`tween`, `prog`, `key([[t, v, ease]])`, `path([[t, v, {stop}]])` (velocity-continuous, monotone so it never overshoots a key: use it for a camera that must not cut),
`spring(t, hz, damping)`, `ring(t, hz, decay)`, easings `E.*`, `beats(bpm)` → `B.bar(n)`, `B.beat(n)`, `B.at(bar, beat)`.
`swoop({t0, land, from, to, arc, curl})` rushes a sheet past the lens from behind the camera (slow near the lens, hits its place exactly at `land`, rings) and returns `curl` for `segment()`; film 2's `add()`/`arrive` loop shows the whole pattern.
`flight({t0, dur, from, to, arc})` throws a sheet on an arc with a spring settle and registers `flyby` + `land` cues.
`typist(text, {t0, t1, seed})` gives human key times (`count(t)`, `text(t)`) and one `key` cue per character.
`cursor(stage)` → `move(t0, t1, to)`, `click(t)`, `update(t)`; `to` may be a function returning live screen px.
`avatar(name, {size, stage, dabOn})` → `.go(state, t)` in time order during setup, `.draw(t)` every frame; emits `state` cues.
`splitText(el, 'letter'|'word')` for kinetic type.

## Cues
`stage.cue(t, kind, strength, x, extra)`. Kinds are the ones in `../audio/AUDIO.md` (key, click, press, flyby, whoosh, land, fold,
stamp, tick, state, dab_throw, dab_land, lens, wrench, boat, pop, swell ...). `render`, `preview` and `cues` write `cues.json` beside the film.

## Command line (run from `studio/`)
```
node cli.js still   ../filmN/film.js 3.2,7.5 --scale 0.5 --nomb     look frames, seconds apart
node cli.js preview ../filmN/film.js                                half size, 30 fps, no motion blur (about 2.5 min for 48 s)
node cli.js render  ../filmN/film.js --workers 3 [--from 9 --to 12 --out part.mp4]   60 fps, motion blur, crf 16 → silent.mp4
node cli.js render  ../filmN/film.js --only 9-12,36.5-38        re-render just the 3 s parts that overlap (parts are kept in silent.mp4.parts) and re-join by stream copy
node cli.js sheet   ../filmN/silent.mp4 --every 0.5 --cols 8 --from 0 --to 24       contact sheet (labels are hundredths of a second; frame-exact)
node cli.js frames  ../filmN/silent.mp4 9.55 --n 12 --cols 4        consecutive frames of a transition, tiled
node cli.js check   ../filmN/silent.mp4 [--still 33.6-36]           frame-difference check: pops and stalls
node cli.js mux     ../filmN/silent.mp4 mix.wav ../filmN/final.mp4
```
Vertical films: set `width: 1080, height: 1920`; everything else is the same (F follows the width).

## The app in parts (kit)
`plate`, `sidebar`, `appHeader`, `details`, `pill`, `composer`, `row`, `bubble`, `chip`, `code`, `approval`, `phone`. Film 2 makes one base `plate`
and gives every other part `parent: base` (children always sort above their root, so nothing sinks into the plate at an angle),
`shadow: { on: base }` for contact shadows, then (a) flies them in with `swoop` and slots them together on the beat, (b) later
re-uses the same sheets as an exploded view: base at `scale 0.5`, each child lifted by its layer index, then clapped shut.
`shot(centre, wide, yaw, pitch)` in film 2 returns a camera position and target for an angled framing; feed lists of shots to `path()`.

## Habits that paid off
- Depth of field: blur per unit of depth grows fast when the camera is close. Aperture 22 to 28 for anything that must be read at an
  angle; 70+ only for macro moments (a fall through type, a dive through a lens).
- Hide what has not been born yet (`visible: false`); far, blurred, forgotten sheets are the main render cost and look like dirt.
- Keep UI near 1:1 or closer; move the camera instead of shrinking type. Frame with `at(centre, wide, offset)` as film 2 does.
- Set focus by hand (`camera.focus` = depth of the subject along the view axis) and rack it during moves.
- A thing that flies in from behind the camera should start outside the frame edge, big and soft, and land with `spring`.

## The real interface: `ui.js` (use this, not `kit.js`, for anything that shows the app)
The owner's rule: the interface in the films must BE the app. `ui.js` mounts the app's own compiled stylesheet (`ui/app.css`, from the
web build) and its own markup (`ui/*.html`, captured from the running app) in a shadow root and enlarges it with CSS `zoom`, so every
size, colour, radius, line and icon is the app's, crisp at any scale. Proof: `ui-compare.png` (real screenshot beside ours).
Only two differences, both on purpose: brush avatars replace the app's marks, and the sample content is fiction (repo `acme/store`).
```js
import { app, composer, replyComposer, threadHeader, message, approval, agentsPanel, prCard, diff, sidebar, screen, pick, icon, brush, fiction, ORANGE } from '../studio/ui.js';
const host = app(composer({ text: '' }), { w: 640, zoom: 3 });   // w in app px (1x); the piece is w x zoom film px wide
const s = mount(stage, host, { space: 'screen', pos: [960, 540, 0] });   // kit.mount measures it; or stage.sheet(host, { w, h })
host.body.firstChild.typed('Checkout button does nothing on my phone.'); // composer: change the text; .send is the round button
for (const a of host.avatars) { a.draw(t); }                             // brush avatars inside a piece: draw them every frame
```
- `composer({text, placeholder, repo})` home composer; `replyComposer()`; `threadHeader({title, status})`;
  `message({agent, state, name, role, time, text})` (agent `null` = a person with initials; messages are plain text, never bubbles);
  `approval({purpose, title, detail, by, state: 'open'|'pressed'|'approved'})` with `.press(k)` and `.approve` (the button; its label stays "Approve");
  `agentsPanel({agents: [{agent, name, role, time, state, needs}]})`; `prCard({...})` (PR + checks row); `diff({file, lines: [[n, text, '+'|'-'|'']]})`;
  `sidebar({active, needs, recent})` (252 px); `screen('home'|'thread-needs-you'|'approval'|'threads'|'agents')` = sidebar + the whole captured page, 1440 x 900 at 1x.
- `pick(page, 'thread/approval-card.tsx:78')` clones any element the app rendered from that source position (every element in `ui/*.html`
  carries `data-tsd-source`), so anything not wrapped above is one line away. `fiction(el)` swaps test data, `brush(el)` swaps the marks, `icon(name)` draws from the app's icon set.
- `app(node, {w, zoom, dark, bg, pad, radius})`: pieces that are cards (composer, approval, PR, diff) come transparent around their own rounded border; other pieces get the app's white. For a piece sitting on a colour world give `pad` and a small `radius`, no shadow. `dark: true` is the app's dark theme.
- UI text is 13.5 px at 1x: use `zoom` 3 or more so it reads (40 px rule), and show one piece, not a whole screen, unless the screen is the point.
- Animations and transitions inside the app's CSS are switched off (films must be a pure function of t). Queries inside a piece: `host.$(sel)`, `host.$$(sel)`.
- In 3D: move a piece whole and rigid (`stage.sheet(host, ...)` in world space, no `segment`, no blur). `segment()` cannot clone a shadow root.
- Colour of the big orange worlds: `ORANGE` = `#E2401F` (the app's mark accent). `flat.js` uses the same.

## The flat language: `flat.js` (DIRECTION-2)
`const F = flat(stage)`: `F.backdrop(colour)` (the world; `.fill(c)`), `F.box({order}).put({x, y, w, h, r, fill, stroke, rot})` (a shape laid out at its real size every
frame: a full stop that grows into the whole screen, a pill that becomes a band; `F.cover(x, y)` = radius that covers the screen),
`F.text(str, {size, weight, col, mono, anchor, order})` with `.col(c)`, `.type(n)`, `.xAt(n)`, `.base`; `F.av(name, {size, ink, dab})` → `{a, s, pt(ux, uy), dab(t), tint(ink, dab)}`
(avatars recoloured per world; `avatar().tint()` exists on every avatar). `morph(dA, dB)` → `(u) => d` and `rrect()` for crisp vector morphs. Higher `order` = in front.

## Colour in the encoded file (fixed)

Finding: until this fix the encoder converted RGB to YUV with ffmpeg's default BT.601 matrix while tagging the file BT.709, so every player showed shifted colours: brand orange `#E2401F` decoded as `#EE4D19` (ffmpeg with `scale=in_color_matrix=bt709:in_range=tv:out_range=pc`) and `#EF4E1E` in Chromium's own video playback; only a wrong BT.601 decode gave `#E03F1D`.
`cli.js` now converts explicitly (`scale=...:in_range=pc:out_color_matrix=bt709:out_range=tv`) and tags range, matrix, primaries and transfer. Measured after the fix: `#E13F1E` in ffmpeg (BT.709 decode), `#E24123` in Chromium playback (target `#E2401F`, differences are 4:2:0 rounding).
Films rendered before this fix carry the shift: re-render them from frames (all parts) to get true colours; do not re-encode an encoded file. Check a file with `node tmp/vidpx.mjs <clip.mp4>` (Chromium canvas pixel) or the ffmpeg filter above.

## filmui.js: the interface in the films' own drawing (DIRECTION-3 section 6)

`import { filmui } from '../studio/filmui.js'; const U = filmui(stage, F);` (`F = flat(stage)`). Same product, film version: flat boxes and Geist only, nothing small, no borders or shadows. Each piece is laid out again by `put()` every frame (pure), so it takes any width, any colours, squash and stretch, and grows out of / shrinks into a dot.
- `U.composer({text, size, order})` → `c.put({x, y, w, h, n, k, u, from, dot, sx, sy, panel, ink, accent, caret})`: white panel, one sentence (first `n` characters), caret, black round send button. `c.send` = `{x, y, r}`.
- `U.approval({lines, approve, deny, size, order})` → `a.put({x, y, w, h, k, u, from, dot, sx, sy, panel, ink, button, label, accent, quiet})`: headline question, giant Approve pill with the dab in it, quiet Deny. `a.btn` = `{x, y, w, h}`, `a.spot` = the dab `{x, y, r}`.
- `U.row({name, text, size, order})` → `r.put({x, y, u, sx, sy, ink, quiet})` (x = left edge, y = centre): bold name + one sentence, `r.slot` = `{x, y, r}` where your avatar goes, `r.h` = row pitch. No panel of its own: lay rows on a `F.box` panel or straight on a world.
- Common: `x, y` centre; `u` 0..1 (0 = a dot of radius `dot` at `from`, 1 = the panel); `sx, sy` squash; `k` 0..1 button pressed (it compresses). Colours per call, so one piece can flip world (film 4 flips the approval ink → white on the press). `piece.hide()`. Call `put()` once at setup to read `c.send` / `a.btn` for cursor targets. Example staging: `film4/c.js`.
- Arabic / RTL: `filmui(stage, F, { rtl: true, font: "'MyArabic', Geist", lh: 1.5, wt: (w) => realWeight })` mirrors composer and approval (send left, text right-aligned, caret at the left end, dab at the right end of the button) and types by re-setting the whole string so letters join. `row` is not mirrored yet. Example: `film4ar/c.js`.
