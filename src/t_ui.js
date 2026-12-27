// Test page for ui.js and audio.js over a still. ?bg=<image url> uses a screenshot; otherwise a painted soil-like canvas.
// ?s=load|title|film|chapter|explore|ant picks the state. window.shot({js}) runs code with `ui` in scope.
import { createUI } from './ui.js'; import { createAudio } from './audio.js'; import { rng } from './core.js';
const q = new URLSearchParams(location.search), cv = document.createElement('canvas'); document.body.style.cssText = 'margin:0;background:#1a120c;overflow:hidden'; cv.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;object-fit:cover'; document.body.appendChild(cv);
document.head.insertAdjacentHTML('beforeend', '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">');
const g = cv.getContext('2d'), img = new Image(); let done; const painted = new Promise(r => done = r);
function paint() { cv.width = innerWidth; cv.height = innerHeight; const r = rng(4), G = g.createLinearGradient(0, 0, 0, cv.height); for (const [a, c] of [[0, '#8f9d84'], [0.16, '#8a9a80'], [0.17, '#2a1c14'], [0.35, '#6b4128'], [0.7, '#8a5a38'], [1, '#a58763']]) G.addColorStop(a, c); g.fillStyle = G; g.fillRect(0, 0, cv.width, cv.height); for (let i = 0; i < 4000; i++) { g.fillStyle = `rgba(${r() > 0.5 ? '255,235,210' : '10,5,0'},${r() * 0.18})`; g.beginPath(); g.arc(r() * cv.width, cv.height * (0.17 + r() * 0.83), r() * 3.4, 0, 7); g.fill(); } done(); }
if (q.get('bg')) { img.onload = () => { cv.width = img.width; cv.height = img.height; g.drawImage(img, 0, 0); done(); }; img.onerror = paint; img.src = q.get('bg'); } else paint();
const log = window.log = [], H = {}; for (const n of ['onMode', 'onMute', 'onPause', 'onCompound', 'onSpeed', 'onNextAnt', 'onRole', 'onAntControl', 'onChamber', 'onLabels']) H[n] = (...a) => log.push([n, ...a]);
const audio = window.audio = createAudio(), ui = window.ui = createUI(document.body, H, { driveKeys: q.get('keys') === '1' }), s = q.get('s') || 'film';
H.onMute = m => { log.push(['onMute', m]); audio.setMuted(m); };
const P = [['entrance', 'Entrance crater', 0.455, 0.2], ['nursery', 'Nursery', 0.27, 0.42], ['royal', 'Royal chamber', 0.43, 0.62], ['gardenA', 'Fungus garden', 0.66, 0.43], ['gardenB', 'Fungus garden', 0.2, 0.69], ['gardenC', 'Fungus garden', 0.77, 0.67], ['midden', 'Refuse chamber', 0.6, 0.85], ['guard', 'Guard post', 0.57, 0.31], ['dig', 'New tunnel', 0.85, 0.64]];
window.labels = () => P.map(([id, text, x, y]) => { const a = innerWidth / innerHeight, k = Math.max(innerWidth / 1280, innerHeight / 720); return { id, text, x: innerWidth / 2 + (x - 0.5) * 1280 * k, y: innerHeight / 2 + (y - 0.5) * 720 * k, visible: true }; });
const SUBJECT = { name: 'Forager 214', role: 'Forager', size: '9 mm', detail: 'Carrying a piece of leaf three times her own weight back to the gardens.' };
(async () => {
  await painted; ui.loading(0.2, 'Digging the tunnels');
  if (s === 'load') ui.loading(0.62, 'Growing the fungus gardens');
  else { ui.loading(1, 'Ready'); ui.ready(() => { log.push(['begin']); audio.start(); }); await new Promise(r => setTimeout(r, 400));
    if (s !== 'title') { document.querySelector('.ac-begin').click();
      if (s === 'film') { ui.caption({ title: 'The royal chamber', text: 'Fourteen centimetres down, the queen lays an egg every few seconds. She will do little else for the next fifteen years.' }); ui.scale(24.4 * innerHeight / 810); }
      if (s === 'chapter') { ui.chapter({ kicker: 'Eight centimetres down', title: 'The fungus gardens' }); ui.caption({ text: 'Leafcutters cannot digest the leaves they carry home. They feed them to a fungus, and eat that instead.' }); }
      if (s === 'explore') { ui.setMode('explore'); ui.scale(24.4 * innerHeight / 810); ui.setLabels(labels()); }
      if (s === 'ant') { ui.setMode('ant'); ui.subject(SUBJECT); } } }
  if (s === 'live') { let t0 = performance.now(); const tick = t => { const dt = (t - t0) / 1000; t0 = t; audio.update({ underground: ui.mode === 'film' ? 0 : 1, ant: ui.mode === 'ant' ? 0.8 : 0.3, near: ui.mode === 'ant' ? 1 : 0.2, digging: 0.3, dt }); ui.setLabels(labels()); requestAnimationFrame(tick); }; requestAnimationFrame(tick); }
  window.shot = async ({ js, wait = 1200 } = {}) => { if (js) await (0, eval)(`(async()=>{${js}})()`); await new Promise(r => setTimeout(r, wait)); return { log: log.splice(0) }; };
  window.ready = true;
})();
