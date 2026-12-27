// node fresh.mjs W H [1 = touch] : opens the page offline like a visitor and presses the main buttons
import { createRequire } from 'module'; const { chromium } = createRequire(import.meta.url)('playwright');
const [w, h, touch] = process.argv.slice(2).map(Number); const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const c = await b.newContext({ viewport: { width: w, height: h }, hasTouch: !!touch, isMobile: !!touch, offline: true }); const p = await c.newPage(); const E = [], N = [];
p.on('console', m => { if (!/GPU stall|swiftshader|fallback|KHR_parallel/i.test(m.text())) E.push(m.type() + ': ' + m.text().slice(0, 300)); }); p.on('pageerror', e => E.push('PAGEERROR ' + e.message)); p.on('request', r => { if (!/^(file|data|blob):/.test(r.url())) N.push(r.url().slice(0, 100)); });
const t = Date.now(); await p.goto(new URL('../index.html', import.meta.url).href);
const click = re => p.evaluate(re => { const r = new RegExp(re, 'i'), e = [...document.querySelectorAll('button')].find(b => b.offsetParent && r.test(b.textContent.trim())); if (!e) return re + ' MISSING'; e.click(); return re + ' ok'; }, re);
await p.waitForFunction(() => { const b = document.querySelector('.ac-begin'); return b && b.offsetParent && getComputedStyle(b).visibility === 'visible' && !b.disabled; }, null, { timeout: 90000, polling: 500 }); const load = Date.now() - t; const o = [await click('begin')]; await p.waitForTimeout(5000);
for (const n of ['^Explore$', '^Labels$', '^Ant.s view$', '^Compound eyes$', '^Film$']) { o.push(await click(n)); await p.waitForTimeout(2500); }
const inf = await p.evaluate(() => ({ canvas: [...document.querySelectorAll('canvas')].map(c => c.width + 'x' + c.height), wide: document.documentElement.scrollWidth - innerWidth, title: document.title }));
console.log(w + 'x' + h, 'ready', load, 'ms |', o.join(', '), '|', JSON.stringify(inf), '| errors', JSON.stringify(E), '| network', JSON.stringify(N)); process.exit();
