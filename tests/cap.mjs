// node cap.mjs <html> '<json shots>' [WxH] [query] — screenshots from the built page (?test)
import { createRequire } from 'module'; import path from 'path'; import { pathToFileURL } from 'url'; const { chromium } = createRequire(import.meta.url)('playwright');
const [file, shots = '[]', size = '1280x720', query = 'q=2&dpr=1'] = process.argv.slice(2); const [w, h] = size.split('x').map(Number);
const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] }); const p = await b.newPage({ viewport: { width: w, height: h } }); const seen = new Set();
p.on('console', m => { const t = m.text(); if (!/GPU stall|swiftshader|fallback/i.test(t) && !seen.has(t)) { seen.add(t); console.log('[page]', t.slice(0, 1500)); } }); p.on('pageerror', e => console.log('[pageerror]', (e.stack || e.message).slice(0, 1500)));
try { const t0 = Date.now(); await p.goto(`${pathToFileURL(path.resolve(file)).href}?test&${query}`); await p.waitForFunction('window.ready', null, { timeout: 150000 }); console.log('load', Date.now() - t0, 'ms');
  for (const s of JSON.parse(shots)) { const r = await p.evaluate(s => window.shot(s), s); if (s.out) await p.screenshot({ path: s.out, timeout: 60000 }); console.log(s.out || '', JSON.stringify(r), s.eval ? JSON.stringify(await p.evaluate(s.eval)) : ''); }
} finally { await b.close(); }
