import { createRequire } from 'module'; const require = createRequire('/tmp/claude-0/s/971888050800/scratchpad/films/studio/');
const { chromium } = require('playwright'); const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1920, height: 1300 } });
await p.goto('file://' + process.argv[2]); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(500); await p.screenshot({ path: process.argv[3] }); await b.close();
