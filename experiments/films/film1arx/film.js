// Film 1, "The clipboard". 53 s, cut to the finished voice and music. See STORYBOARD.md.
import { scenes, K } from './lib.js';
import { partA } from './partA.js';
import { partB } from './partB.js';
export default { width: 1920, height: 1080, fps: 60, duration: 57.3, bg: K,
  setup: async (stage) => { await Promise.all(['500', '600', '650', '700', '750'].flatMap((w) => [document.fonts.load(`${w} 100px Geist`), document.fonts.load(`${w} 100px 'Geist Mono'`)])); const ff = new FontFace('HAr', `url(${new URL('../arfonts/files/readex-pro-arabic-wght-normal.woff2', import.meta.url)}) format('woff2')`, { weight: '160 700', unicodeRange: 'U+0600-06FF,U+0750-077F,U+FB50-FDFF,U+FE70-FEFF' }); document.fonts.add(await ff.load()); await document.fonts.load('650 100px HAr', 'جملة'); await document.fonts.load('700 100px HAr', 'جملة'); await document.fonts.load('500 100px HAr', 'جملة');
    const sc = scenes(stage); partA(stage, sc); partB(stage, sc); stage.camera.near = 40; return (t) => { sc.frame(t); }; } };
