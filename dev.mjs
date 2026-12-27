// node dev.mjs <entry.js in src> '<json shots>' [WxH] [query]
// shots: [{"out":"a.png","cam":[x,y,z],"at":[x,y,z],"fov":30,"js":"optional code run before render"}]
import { createRequire } from 'module'; import esbuild from 'esbuild'; import fs from 'fs'; import path from 'path'; import { fileURLToPath } from 'url';
const require = createRequire('/opt/pw-browsers/'); let pw; try { pw = require('playwright'); } catch { pw = createRequire(import.meta.url)('playwright'); }
const [entry, shots = '[]', size = '960x540', query = ''] = process.argv.slice(2); const [w, h] = size.split('x').map(Number);
const dir = path.dirname(fileURLToPath(import.meta.url)); const tmp = `${dir}/.dev-${process.pid}`; fs.mkdirSync(tmp, { recursive: true }); 
await esbuild.build({ entryPoints: [`${dir}/src/${entry}`], bundle: true, format: 'iife', outfile: `${tmp}/b.js`, logLevel: 'error' });
fs.writeFileSync(`${tmp}/i.html`, '<!doctype html><meta charset=utf8><body><script src=b.js></script>');
const b = await pw.chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--allow-file-access-from-files'] });
const p = await b.newPage({ viewport: { width: w, height: h } }); p.on('console', m => { const t = m.text(); if (!/GPU stall|swiftshader|Automatic fallback/i.test(t)) console.log('[page]', t.slice(0, 1800)); }); p.on('pageerror', e => console.log('[pageerror]', e.stack || e.message));
try {
  await p.goto(`file://${tmp}/i.html?${query}`); await p.waitForFunction('window.ready', null, { timeout: 400000 });
  for (const s of JSON.parse(shots)) { const r = await p.evaluate(s => window.shot(s), s); if (s.out) await p.screenshot({ path: s.out, timeout: 120000 }); console.log(s.out, JSON.stringify(r)); }
} finally { await b.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
