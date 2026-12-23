# Arabic font for all five films: Readex Pro (variable), SIL OFL 1.1
Compared at headline and caption size against Geist 600: Alexandria (too wide), Noto Kufi Arabic (too square, heavy joins), IBM Plex Sans Arabic (humanist, thin joins), Readex Pro (geometric, same stroke and confidence as Geist). Sheet: films/arfonts/cmp.png.

- File: `films/arfonts/files/readex-pro-arabic-wght-normal.woff2` (from npm `@fontsource-variable/readex-pro`, Arabic subset). Licence: `films/arfonts/files/ReadexPro-OFL.txt`.
- Weights: variable 160-700, real. Geist 600 headline -> Readex 650. Geist 500 body -> Readex 500. Never above 700.
- Stacked lines: pitch at least 1.35 x font size (1.4 is safe: 165px type -> 232px pitch). At 1.2 the tail of ع/ق/ل touches the line below.
- Line height: 1.5 (Geist films use ~1.08). Dots and marks need it; a clip/overflow mask must be the 1.5 line box or larger.
- letter-spacing: 0 always. Never per-letter spans.

## Load (in the film's setup, which may be async; measure text only after this)
```js
const ff = new FontFace('HAr', `url(${new URL('../arfonts/files/readex-pro-arabic-wght-normal.woff2', import.meta.url)}) format('woff2')`, { weight: '160 700', unicodeRange: 'U+0600-06FF,U+0750-077F,U+FB50-FDFF,U+FE70-FEFF' });
document.fonts.add(await ff.load()); await document.fonts.load('650 100px HAr', 'جملة');
// CSS on every Arabic element: font-family:HAr,Geist,system-ui,sans-serif; direction:rtl; letter-spacing:0; line-height:1.5
```
The unicode-range keeps Latin, digits, space and the full stop in Geist, so "Handoff" matches the logo.

## Pitfalls
- `$48` inside an RTL line renders as `48$`. Wrap prices, times, "Handoff" in `<bdi dir="ltr">…</bdi>`.
- A full stop after `Handoff` at the end of an RTL line lands on the left (correct) only if the paragraph is `direction:rtl`; keep the stop outside the bdi.
- Typing: set the element's text to the growing prefix (by grapheme, `Intl.Segmenter`) inside a fixed-width right-aligned box; measure each prefix width for the caret (caret = right edge − prefix width). Do not hide letters with spans.
- flat.js `F.text` hard-codes Geist, -0.035em spacing and per-letter spans: don't use it for Arabic; film2ar/parts/00_head.js has `AT()` (drop-in: `.type(n) .xAt(n) .clipStart(px) .col() .cw .ch`).
- Shadda/damma (المحقّق، المُصلِح، يُكمل) are combining marks: segment by grapheme.
- ؟ and ، are in the font; use them, not ? and ,.

## Reveal masks (learned the hard way)
Final ح ع ج م and ي reach ~0.5 em below the baseline, shadda/damma ~0.3 em above the line box. A mask the size of the line box cuts them flat.
- Mask box = line box extended 0.4 em up and 0.65 em down, slide distance 175% of the box so the word still starts fully hidden.
- Remove the clip (`clip-path:none`) as soon as the word has landed; put it back only for the exit.
- Verify: render rest frames with the mask on and off (`const MASK = true/false` in parts/00_head.js) and diff the pixels; must be identical (film2ar: 13 rest frames, identical).
