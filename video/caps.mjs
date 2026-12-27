// node caps.mjs : draws each caption as a transparent 1280x720 PNG in the film's own style
import { createRequire } from 'module'; import fs from 'fs'; const { chromium } = createRequire(import.meta.url)('playwright'); const C = JSON.parse(fs.readFileSync(new URL('./caps.json', import.meta.url), 'utf8'));
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
for (const [k, v] of Object.entries(C)) { const end = v.end; await p.setContent(`<style>*{margin:0}body{background:transparent;width:1280px;height:720px;position:relative;font-family:"Iowan Old Style","Palatino Linotype",Palatino,Georgia,"Liberation Serif",serif;color:#fbfaf5;overflow:hidden}
.s{position:absolute;left:0;right:0;bottom:0;height:${end ? 720 : 230}px;background:${end ? 'linear-gradient(rgba(0,0,0,.18),rgba(0,0,0,.42) 60%,rgba(0,0,0,.6))' : 'linear-gradient(rgba(0,0,0,0),rgba(0,0,0,.5))'}}
.t{position:absolute;left:64px;bottom:46px;font-size:46px;line-height:1.28;max-width:1100px;text-shadow:0 1px 3px rgba(0,0,0,.75),0 0 18px rgba(0,0,0,.45);text-wrap:balance}
.h{position:absolute;left:64px;bottom:140px;font-size:88px;line-height:1.08;letter-spacing:-.015em;text-shadow:0 2px 22px rgba(0,0,0,.5)}.u{position:absolute;left:67px;bottom:76px;font-size:38px;text-shadow:0 1px 3px rgba(0,0,0,.8),0 0 16px rgba(0,0,0,.5)}</style><div class=s></div>${end ? `<div class=h>${v.h}</div><div class=u>${v.u}</div>` : `<div class=t>${v.t}</div>`}`); await p.screenshot({ path: `cap/${k}.png`, omitBackground: true }); }
await b.close();
