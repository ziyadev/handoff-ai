// Film 1, "The clipboard". 53 s, cut to the finished voice and music. See STORYBOARD.md.
import { scenes, K } from './lib.js';
import { partA } from './partA.js';
import { partB } from './partB.js';
export default { width: 1920, height: 1080, fps: 60, duration: 57.3, bg: K,
  setup: async (stage) => { await Promise.all(['500', '600', '650', '700', '750'].flatMap((w) => [document.fonts.load(`${w} 100px Geist`), document.fonts.load(`${w} 100px 'Geist Mono'`)])); const sc = scenes(stage); partA(stage, sc); partB(stage, sc); stage.camera.near = 40; return (t) => { sc.frame(t); }; } };
