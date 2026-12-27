// ui.js — the film's titles, captions and controls. Plain DOM and CSS; everything lives in one fixed overlay that
// lets pointer events through to the canvas except on the controls themselves. All classes are prefixed ac-.

const SERIF = '"Iowan Old Style","Palatino Linotype",Palatino,"Book Antiqua","URW Palladio L",P052,Georgia,"Noto Serif",serif';
const SANS = 'system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif';

const CSS = `
.ac-root{--ac-bar:56px;--ac-l:max(clamp(20px,4.2vw,72px),env(safe-area-inset-left));--ac-r:max(clamp(20px,4.2vw,72px),env(safe-area-inset-right));--ac-t:max(clamp(18px,4.5vh,48px),env(safe-area-inset-top));--ac-gap:clamp(18px,5vh,52px);
 --ac-ink:#fbfaf7;--ac-dim:rgba(251,250,247,.76);--ac-strip:rgba(13,11,9,.80);
 position:fixed;inset:0;z-index:20;pointer-events:none;overflow:hidden;color:var(--ac-ink);font-family:${SANS};font-size:15px;line-height:1.35;-webkit-font-smoothing:antialiased;-webkit-text-size-adjust:100%;-webkit-tap-highlight-color:transparent;user-select:none;-webkit-user-select:none}
.ac-root *,.ac-root *::before{box-sizing:border-box;margin:0}
.ac-root [hidden]{display:none!important}
.ac-serif{font-family:${SERIF};font-weight:400;text-shadow:0 0 2px rgba(0,0,0,.6),0 1px 4px rgba(0,0,0,.72),0 0 12px rgba(0,0,0,.6),0 0 30px rgba(0,0,0,.5),0 0 60px rgba(0,0,0,.3)}
.ac-shadow{text-shadow:0 0 2px rgba(0,0,0,.65),0 1px 3px rgba(0,0,0,.8),0 0 14px rgba(0,0,0,.65)}
.ac-fade{opacity:0;visibility:hidden;transition:opacity .45s ease,visibility 0s linear .45s}
.ac-fade.ac-on{opacity:1;visibility:visible;transition:opacity .9s ease,visibility 0s}

/* opening title */
.ac-scrim{position:absolute;inset:0;background:#0d0b09;transition:opacity 1.8s ease}
.ac-root[data-state=ready] .ac-scrim{opacity:.46}
.ac-root[data-state=on] .ac-scrim{opacity:0;visibility:hidden;transition:opacity 1.6s ease,visibility 0s linear 1.6s}
.ac-title{position:absolute;left:var(--ac-l);right:var(--ac-r);bottom:max(clamp(28px,9vh,104px),calc(env(safe-area-inset-bottom) + 20px));transition:opacity .7s ease,visibility 0s linear .7s;pointer-events:auto}
.ac-root[data-state=on] .ac-title{opacity:0;visibility:hidden;pointer-events:none}
.ac-title h1{font-family:${SERIF};font-weight:400;font-size:clamp(54px,min(16vw,27vh),172px);line-height:.96;letter-spacing:-.022em;margin-left:-.045em;text-shadow:0 2px 40px rgba(0,0,0,.35)}
.ac-title .ac-sub{font-size:clamp(18px,1.75vw,25px);line-height:1.4;max-width:34em;margin-top:.75em;text-wrap:balance}
.ac-sub i{white-space:nowrap}
.ac-entry{height:76px;margin-top:clamp(18px,3.4vh,34px);position:relative}
.ac-load{position:absolute;left:0;top:18px;width:min(380px,100%);transition:opacity .5s ease}
.ac-track{height:2px;background:rgba(251,250,247,.22);overflow:hidden}
.ac-track i{display:block;height:100%;background:var(--ac-ink);transform:scaleX(0);transform-origin:0 50%;transition:transform .35s ease-out}
.ac-loadrow{display:flex;justify-content:space-between;gap:16px;margin-top:12px;color:var(--ac-dim);font-variant-numeric:tabular-nums}
.ac-root[data-state=ready] .ac-load,.ac-root[data-state=on] .ac-load{opacity:0}
.ac-start{position:absolute;left:0;top:0;display:flex;align-items:center;gap:22px;opacity:0;visibility:hidden;transition:opacity .8s ease .35s,visibility 0s linear .35s}
.ac-root[data-state=ready] .ac-start{opacity:1;visibility:visible}
.ac-root button.ac-begin{height:52px;padding:0 30px 0 24px;gap:12px;background:var(--ac-ink);color:#16120e;font-size:17px;font-weight:600;border-radius:4px}
.ac-root button.ac-begin:hover{background:#fff}
.ac-root button.ac-begin svg{width:14px;height:14px}
.ac-note{color:var(--ac-dim)}
.ac-err{color:var(--ac-ink);max-width:36em;font-size:17px;line-height:1.5}

/* lower third: chapter, caption and hint share one column, so they can never collide */
.ac-lower{position:absolute;left:var(--ac-l);bottom:calc(var(--ac-bar) + var(--ac-gap));max-width:calc(100% - var(--ac-l) - var(--ac-r) - 210px);display:flex;flex-direction:column;align-items:flex-start;transition:opacity .5s ease}
.ac-lower>*{max-width:100%}
.ac-lower>:empty{display:none}
.ac-kicker{font-size:clamp(18px,1.65vw,25px);line-height:1.3;font-style:italic}
.ac-chapname{font-size:clamp(38px,min(5.6vw,14vh),84px);line-height:1.02;letter-spacing:-.016em;margin-left:-.03em;text-wrap:balance}
.ac-chapter{margin-bottom:.1em}
.ac-captitle{font-size:clamp(24px,min(2.35vw,4.3vh),43px);line-height:1.2;margin-bottom:.22em}
.ac-captext{font-size:clamp(19px,min(1.8vw,3.3vh),33px);line-height:1.4;max-width:31em;text-wrap:pretty}
.ac-chapter+.ac-caption{margin-top:14px}
.ac-hint{font-size:15.5px;font-weight:500;margin-top:14px;display:flex;align-items:center;flex-wrap:wrap;gap:6px 10px}
.ac-keys{display:inline-flex;gap:4px}
.ac-keys b{display:inline-grid;place-items:center;width:24px;height:24px;border-radius:4px;background:var(--ac-strip);border:1px solid rgba(251,250,247,.42);font-size:12.5px;font-weight:600;text-shadow:none}

/* the ant being followed */
.ac-subject{position:absolute;left:var(--ac-l);top:var(--ac-t);max-width:min(25em,calc(100% - var(--ac-l) - var(--ac-r)))}
.ac-subname{font-size:clamp(23px,2vw,30px);line-height:1.15}
.ac-submeta{margin-top:5px;font-size:15px;font-weight:500}
.ac-submeta span+span::before{content:"";display:inline-block;width:3px;height:3px;border-radius:50%;background:currentColor;margin:0 9px;vertical-align:middle}
.ac-subdetail{margin-top:7px;font-size:clamp(16.5px,1.25vw,18.5px);line-height:1.4;text-wrap:pretty;transition:opacity .22s ease}

/* annotations and scale */
.ac-lines{position:absolute;inset:0;width:100%;height:100%;overflow:visible}
.ac-lines path{fill:none;stroke-linejoin:round}
.ac-lines .ac-u{stroke:rgba(8,6,4,.42);stroke-width:3.5}.ac-lines .ac-o{stroke:var(--ac-ink);stroke-width:1.25}
.ac-lines circle{fill:var(--ac-ink);stroke:rgba(8,6,4,.5);stroke-width:1.5}
.ac-lines g,.ac-label{opacity:0;transition:opacity .35s ease}
.ac-lines g.ac-on,.ac-label.ac-on{opacity:1}
.ac-label{position:absolute;left:0;top:0;white-space:nowrap;font-size:18px;line-height:24px;will-change:transform}
.ac-notes{position:absolute;inset:0;transition:opacity .4s ease}
.ac-scale{position:absolute;right:var(--ac-r);bottom:calc(var(--ac-bar) + var(--ac-gap));text-align:right;font-size:14.5px;font-weight:500}
.ac-scale i{display:block;height:8px;margin:6px 0 0 auto;border:solid var(--ac-ink);border-width:0 2px 2px;filter:drop-shadow(0 0 1.5px rgba(0,0,0,.85))}

/* control strip */
.ac-bar{position:absolute;left:0;right:0;bottom:0;display:flex;align-items:center;gap:0 6px;min-height:56px;padding:0 calc(var(--ac-r) - 13px) env(safe-area-inset-bottom) calc(var(--ac-l) - 13px);background:var(--ac-strip);transition:opacity .45s ease,visibility 0s;pointer-events:auto;z-index:2}
.ac-group{display:flex;align-items:center;gap:2px}
.ac-ctx{flex:1 1 0;justify-content:center;justify-content:safe center;gap:2px;min-width:0;position:relative}
.ac-rule{width:1px;height:22px;background:rgba(251,250,247,.24);margin:0 8px;flex:none}
.ac-root button{appearance:none;font:inherit;font-weight:500;color:var(--ac-dim);background:none;border:0;border-radius:6px;height:44px;min-width:44px;padding:0 13px;display:inline-flex;align-items:center;justify-content:center;gap:8px;white-space:nowrap;cursor:pointer;pointer-events:auto;touch-action:manipulation;transition:color .15s,background-color .15s}
.ac-root button:hover{color:var(--ac-ink)}
.ac-root .ac-bar button:active{background:rgba(251,250,247,.10)}
.ac-root button[aria-pressed=true]{color:var(--ac-ink);background:rgba(251,250,247,.17)}
.ac-root button:focus-visible{outline:2px solid var(--ac-ink);outline-offset:-2px;color:var(--ac-ink)}
.ac-root button.ac-begin:focus-visible{outline-offset:3px;color:#16120e}
.ac-root button svg{width:20px;height:20px;flex:none;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
.ac-root button svg .ac-f{fill:currentColor;stroke:none}
.ac-root button.ac-icon{padding:0 12px}
.ac-speed button{padding:0 8px;font-variant-numeric:tabular-nums}
.ac-root button.ac-cycle{display:none;font-variant-numeric:tabular-nums}
.ac-root .ac-pick{display:none}
.ac-list{display:flex;gap:2px}

/* touch stick */
.ac-stick{position:absolute;left:max(22px,env(safe-area-inset-left));bottom:calc(var(--ac-bar) + 20px);width:124px;height:124px;border-radius:50%;background:rgba(13,11,9,.34);border:1.5px solid rgba(251,250,247,.55);touch-action:none;pointer-events:auto;display:none}
.ac-stick i{position:absolute;left:50%;top:50%;width:52px;height:52px;margin:-26px;border-radius:50%;background:rgba(251,250,247,.88);will-change:transform}
.ac-root[data-touch][data-mode=ant][data-state=on] .ac-stick{display:block}

/* states */
.ac-root:not([data-state=on]) :is(.ac-bar,.ac-lower,.ac-subject,.ac-notes,.ac-scale,.ac-stick){opacity:0;visibility:hidden}
.ac-root[data-idle] .ac-bar,.ac-root[data-hide] :is(.ac-bar,.ac-lower,.ac-stick,.ac-notes){opacity:0;visibility:hidden;pointer-events:none;transition:opacity .8s ease,visibility 0s linear .8s}
.ac-root[data-idle] .ac-scale,.ac-root[data-hide] :is(.ac-subject,.ac-scale){opacity:0;visibility:hidden}
.ac-root[data-mode=ant] .ac-scale{display:none}
.ac-root[data-menu] :is(.ac-stick,.ac-lower){opacity:0;visibility:hidden}
.ac-toast{position:absolute;left:0;right:0;bottom:calc(env(safe-area-inset-bottom) + 24px);text-align:center;font-size:15.5px;font-weight:500}
.ac-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.ac-nocursor,.ac-nocursor *{cursor:none!important}

/* when the strip runs out of room (measured), role and place lists fold into a menu that opens upwards */
.ac-root[data-fold] .ac-pick{display:inline-flex}
.ac-pick svg{transition:transform .2s}.ac-pick[aria-expanded=true] svg{transform:rotate(180deg)}
.ac-root[data-fold] .ac-list{position:absolute;bottom:calc(100% + 8px);left:0;flex-direction:column;align-items:stretch;padding:6px;background:#15120f;border:1px solid rgba(251,250,247,.16);border-radius:8px;min-width:196px;visibility:hidden;opacity:0;transition:none}
.ac-root[data-fold] .ac-list.ac-open{visibility:visible;opacity:1;transition:opacity .15s ease}
.ac-root[data-fold] .ac-list button{justify-content:flex-start}
.ac-root[data-fold] .ac-ctx>.ac-group>.ac-rule{display:none}
.ac-menu{position:relative}
@media (min-width:2000px) and (min-height:1000px){.ac-root{font-size:17px}.ac-label{font-size:21px}.ac-scale,.ac-submeta,.ac-hint{font-size:17px}}
.ac-root[data-mode=ant] .ac-speed,.ac-root[data-mode=ant] button.ac-cycle{display:none!important}
@media (max-width:900px){
 .ac-speed{display:none}.ac-root button.ac-cycle{display:inline-flex;min-width:48px;padding:0 6px}
 .ac-root button{padding:0 11px;font-size:14.5px}
 .ac-lower{max-width:calc(100% - var(--ac-l) - var(--ac-r) - 170px)}
}
@media (max-width:699.9px){
 .ac-bar{flex-wrap:wrap;justify-content:space-between;padding-left:max(6px,env(safe-area-inset-left));padding-right:max(6px,env(safe-area-inset-right));padding-bottom:max(4px,env(safe-area-inset-bottom));padding-top:4px;min-height:52px}
 .ac-ctx{order:-1;flex:0 0 100%;justify-content:space-between}
 .ac-ctx>.ac-group{flex:1;justify-content:space-between}
 .ac-bar>.ac-rule{display:none}
 .ac-root button.ac-behind{display:none}
 .ac-root button{padding:0 10px}
 .ac-root button.ac-icon{padding:0 11px}
 .ac-lower{max-width:calc(100% - var(--ac-l) - var(--ac-r))}
 .ac-scale{bottom:auto;top:var(--ac-t)}
 .ac-root[data-touch][data-mode=ant] .ac-lower{bottom:calc(var(--ac-bar) + 166px)}
 .ac-loadrow{font-size:14.5px}
 .ac-label{font-size:16.5px}
}
.ac-root[data-tight] .ac-bar{gap:0}.ac-root[data-tight] .ac-bar button{padding:0 7px}.ac-root[data-tight] .ac-bar button.ac-cycle{min-width:44px;padding:0}.ac-root[data-tight] .ac-ctx>.ac-group>button svg{display:none}
@media (max-width:349.9px){.ac-root .ac-bar button{font-size:13.5px}}
@media (min-width:700px){.ac-root[data-touch][data-mode=ant] .ac-lower{left:max(172px,calc(env(safe-area-inset-left) + 172px));max-width:min(36em,calc(100% - 172px - var(--ac-r)))}}
@media (max-height:480px){
 .ac-root{--ac-gap:14px;--ac-t:max(14px,env(safe-area-inset-top))}
 .ac-bar{min-height:48px}
 .ac-captext{line-height:1.36}.ac-captitle{margin-bottom:.1em}
 .ac-root[data-fold] .ac-list{flex-flow:row wrap;width:330px}.ac-root[data-fold] .ac-list button{flex:1 0 46%}
 .ac-subdetail{display:none}
 .ac-entry{margin-top:14px;height:60px}
}
@media (prefers-reduced-motion:reduce){.ac-root *,.ac-root *::before{transition-duration:.01s!important;transition-delay:0s!important}}
`;

const svg = d => `<svg viewBox="0 0 20 20" aria-hidden="true" focusable="false">${d}</svg>`;
const ICON = {
  play: svg('<path class="ac-f" d="M5.5 3.2v13.6L16.6 10z"/>'),
  pause: svg('<path class="ac-f" d="M5 3.5h3.4v13H5zM11.6 3.5H15v13h-3.4z"/>'),
  sound: svg('<path d="M3 7.6h2.8L9.8 4v12l-4-3.6H3z"/><path d="M12.6 7.3a4 4 0 0 1 0 5.4M14.8 5a7.2 7.2 0 0 1 0 10"/>'),
  mute: svg('<path d="M3 7.6h2.8L9.8 4v12l-4-3.6H3z"/><path d="m13 7.8 4.4 4.4M17.4 7.8 13 12.2"/>'),
  next: svg('<path d="M3 10h12.5M11 5.4 15.6 10 11 14.6"/>'),
  eyes: svg('<path d="m10 2.6 3 1.75v3.5L10 9.6 7 7.85v-3.5zM5.9 9.7l3 1.75v3.5l-3 1.75-3-1.75v-3.5zM14.1 9.7l3 1.75v3.5l-3 1.75-3-1.75v-3.5z"/>'),
  tag: svg('<path d="M4.2 15.8 9 9.4h8"/><path d="M9.6 6.2h6.8"/><circle class="ac-f" cx="4" cy="16" r="1.7"/>'),
  up: svg('<path d="m5.5 12 4.5-4.4L14.5 12"/>'),
};
const MODES = [['film', 'Film', '1'], ['explore', 'Explore', '2'], ['ant', 'Ant\u2019s view', '3']];
const ROLES = [['forager', 'Forager'], ['gardener', 'Gardener'], ['nurse', 'Nurse'], ['digger', 'Digger'], ['soldier', 'Soldier'], ['queen', 'Queen']];
// [text, id, world.js ids]. Where there are several, pressing the button again goes to the next one: onChamber('gardens', 'gardenB')
const PLACES = [['Whole nest', 'all', ['all']], ['Entrance', 'entrance', ['ent']], ['Nursery', 'nursery', ['nursery']], ['Royal chamber', 'royal', ['royal']], ['Fungus gardens', 'gardens', ['gardenA', 'gardenB', 'gardenC']], ['Refuse chamber', 'refuse', ['midden']], ['New dig', 'dig', ['digE', 'digW']]];
const SPEEDS = [1, 4, 12];
const SCALES = [[0.1, '1 mm'], [0.5, '5 mm'], [1, '1 cm'], [5, '5 cm']];

/** plain text in which *starred words* become italics (species names) */
function rich(n, t) { n.textContent = ''; String(t).split('*').forEach((p, i) => { if (p) n.appendChild(i & 1 ? Object.assign(document.createElement('i'), { textContent: p }) : document.createTextNode(p)); }); }
function el(tag, cls, parent, html) { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; parent?.appendChild(e); return e; }

/**
 * @param {HTMLElement} root       usually document.body
 * @param {object} handlers        see CONTRACT; every one is optional
 * @param {object} [opts] {title, subtitle, note, driveKeys=false, idleAfter=3500}
 */
export function createUI(root, handlers = {}, opts = {}) {
  const o = { title: 'Leafcutters', subtitle: 'A young colony of *Atta cephalotes* in Panama, with the ground cut open behind glass.', note: 'Plays with sound', driveKeys: false, idleAfter: 3500, ...opts };
  const fire = (n, ...a) => { try { return handlers[n]?.(...a); } catch (e) { console.error(e); } };
  if (!document.getElementById('ac-style')) { const s = el('style', '', document.head); s.id = 'ac-style'; s.textContent = CSS; }

  const st = { mode: 'film', state: 'loading', muted: false, paused: false, compound: false, speed: 1, labels: true, forceLabels: null, hide: false, idle: false, role: null, menu: null, behind: null };
  const box = el('div', 'ac-root', root); box.dataset.state = 'loading'; box.dataset.mode = 'film';
  if (matchMedia('(pointer: coarse)').matches) box.dataset.touch = '';

  /* ---------- picture layer ---------- */
  const notes = el('div', 'ac-notes', box); notes.setAttribute('aria-hidden', 'true');
  const lines = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); lines.setAttribute('class', 'ac-lines'); notes.appendChild(lines);
  const scaleEl = el('div', 'ac-scale ac-shadow ac-fade', box), scaleTxt = el('span', '', scaleEl), scaleBar = el('i', '', scaleEl); scaleEl.setAttribute('role', 'img');
  const subj = el('section', 'ac-subject ac-fade', box); subj.setAttribute('aria-label', 'The ant you are following');
  const subName = el('p', 'ac-subname ac-serif', subj), subMeta = el('p', 'ac-submeta ac-shadow', subj), subDetail = el('p', 'ac-subdetail ac-serif', subj);
  const lower = el('div', 'ac-lower', box);
  const chap = el('div', 'ac-chapter ac-fade', lower), chapK = el('p', 'ac-kicker ac-serif', chap), chapN = el('h2', 'ac-chapname ac-serif', chap);
  const cap = el('div', 'ac-caption ac-fade', lower); cap.setAttribute('aria-live', 'polite'); const capT = el('p', 'ac-captitle ac-serif', cap), capB = el('p', 'ac-captext ac-serif', cap);
  const hintEl = el('p', 'ac-hint ac-shadow ac-fade', lower);
  const toast = el('p', 'ac-toast ac-shadow ac-fade', box);

  /* ---------- control strip ---------- */
  const bar = el('div', 'ac-bar', box); bar.setAttribute('role', 'group'); bar.setAttribute('aria-label', 'Film controls');
  function button(parent, { text = '', icon = '', label, key, cls = '', on }) {
    const b = el('button', cls, parent, icon + (text ? `<span>${text}</span>` : '')); b.type = 'button';
    if (label) b.setAttribute('aria-label', label); if (key) { b.setAttribute('aria-keyshortcuts', key); b.title = `${label || text} (${key})`; }
    b.addEventListener('click', e => { on(e); if (e.detail > 0) b.blur(); });     // a mouse press must not leave Space bound to the button
    return b;
  }
  const press = (b, v) => { if (b.getAttribute('aria-pressed') !== String(v)) b.setAttribute('aria-pressed', v); };

  const gModes = el('div', 'ac-group', bar); gModes.setAttribute('role', 'group'); gModes.setAttribute('aria-label', 'Mode');
  const modeB = Object.fromEntries(MODES.map(([id, text, key]) => [id, button(gModes, { text, key, on: () => chooseMode(id) })]));
  const ruleA = el('span', 'ac-rule', bar);
  const ctx = el('div', 'ac-group ac-ctx', bar);
  const ruleB = el('span', 'ac-rule', bar);
  const util = el('div', 'ac-group', bar); util.setAttribute('role', 'group'); util.setAttribute('aria-label', 'Playback');
  const speedG = el('div', 'ac-group ac-speed', util); speedG.setAttribute('role', 'group'); speedG.setAttribute('aria-label', 'Time-lapse speed');
  const speedB = SPEEDS.map(x => button(speedG, { text: x + '\u00d7', label: x === 1 ? 'Real speed' : `Time-lapse, ${x} times faster`, on: () => chooseSpeed(x) }));
  speedB.forEach((b, i) => { b.title = i ? `Time-lapse, ${SPEEDS[i]} times faster` : 'Real speed'; });
  const speedC = button(util, { text: '1\u00d7', cls: 'ac-cycle', on: () => chooseSpeed(SPEEDS[(SPEEDS.indexOf(st.speed) + 1) % SPEEDS.length]) });
  const pauseB = button(util, { icon: ICON.pause, label: 'Pause', key: 'Space', cls: 'ac-icon', on: togglePause });
  const muteB = button(util, { icon: ICON.sound, label: 'Mute', key: 'M', cls: 'ac-icon', on: toggleMute });

  function menu(parent, aria, placeholder) {
    const wrap = el('div', 'ac-menu', parent), b = button(wrap, { text: placeholder, icon: '', cls: 'ac-pick', on: e => openMenu(st.menu === m ? null : m, e.detail === 0) }), list = el('div', 'ac-list', wrap);
    b.insertAdjacentHTML('beforeend', ICON.up); b.setAttribute('aria-expanded', 'false'); b.setAttribute('aria-label', aria); list.setAttribute('role', 'group'); list.setAttribute('aria-label', aria);
    const m = { b, list, span: b.querySelector('span') }; return m;
  }
  function openMenu(m, focus) {
    if (st.menu) { st.menu.list.classList.remove('ac-open'); st.menu.b.setAttribute('aria-expanded', 'false'); }
    st.menu = m; if (m) box.dataset.menu = ''; else delete box.dataset.menu; if (m) { m.list.classList.add('ac-open'); m.b.setAttribute('aria-expanded', 'true'); if (focus) (m.list.querySelector('[aria-pressed=true]') || m.list.firstElementChild).focus(); } wake();
  }
  // Explore
  const gEx = el('div', 'ac-group', ctx), placeM = menu(gEx, 'Go to a chamber', 'Go to'), placeB = {}; let garden = {};
  for (const [text, id, ids] of PLACES) { const b = button(placeM.list, { text, on: () => { const k = ((garden[id] ?? -1) + 1) % ids.length; garden = { [id]: k }; openMenu(null); setPlace(id); fire('onChamber', id, ids[k]); } }); for (const q of [id, ...ids]) placeB[q] = b; }
  el('span', 'ac-rule', gEx);
  const labelB = button(gEx, { text: 'Labels', icon: ICON.tag, on: () => { st.labels = !st.labels; syncLabels(); fire('onLabels', st.labels); } });
  // Ant's view
  const gAnt = el('div', 'ac-group', ctx), roleM = menu(gAnt, 'Choose which ant to follow', 'Forager'), roleB = {};
  for (const [id, text] of ROLES) roleB[id] = button(roleM.list, { text, on: () => { openMenu(null); setRole(id); fire('onRole', id); } });
  el('span', 'ac-rule', gAnt);
  button(gAnt, { text: 'Next ant', icon: ICON.next, key: 'N', on: () => fire('onNextAnt') });
  const backB = button(gAnt, { text: 'Behind her', cls: 'ac-behind', key: 'V', on: () => { setBehind(!st.behind); fire('onBehind', st.behind); } });
  const eyesB = button(gAnt, { text: 'Compound eyes', icon: ICON.eyes, key: 'C', on: toggleCompound });

  /* ---------- opening title ---------- */
  const scrim = el('div', 'ac-scrim', box); const title = el('div', 'ac-title', box);
  el('h1', '', title).textContent = o.title; rich(el('p', 'ac-sub ac-serif', title), o.subtitle);
  const entry = el('div', 'ac-entry', title), load = el('div', 'ac-load', entry), track = el('div', 'ac-track', load), fill = el('i', '', track), row = el('div', 'ac-loadrow', load), loadL = el('span', '', row), loadP = el('span', '', row);
  track.setAttribute('role', 'progressbar'); track.setAttribute('aria-label', 'Loading'); track.setAttribute('aria-valuemin', 0); track.setAttribute('aria-valuemax', 100);
  const startRow = el('div', 'ac-start', entry), beginB = button(startRow, { text: 'Begin', icon: ICON.play, cls: 'ac-begin', on: begin }); el('span', 'ac-note', startRow).textContent = o.note;
  let onBegin = null, lastLoad = 0;
  function begin() { if (st.state !== 'ready') return; st.state = 'on'; box.dataset.state = 'on'; setTimeout(() => { scrim.remove(); title.remove(); }, 2200); wake(); syncLabels(); layoutBar(); const f = onBegin; onBegin = null; f?.(); }

  /* ---------- touch stick: x right, y forward, both -1..1 ---------- */
  const stick = el('div', 'ac-stick', box), knob = el('i', '', stick); stick.setAttribute('aria-hidden', 'true'); let stickId = null; const drive = { x: 0, y: 0 };
  let sentX = 0, sentY = 0; const send = (x, y) => { drive.x = x; drive.y = y; if (x !== sentX || y !== sentY) { sentX = x; sentY = y; if (x || y) learnt(); fire('onAntControl', { x, y }); } };
  function moveStick(e) {
    const r = stick.getBoundingClientRect(), R = r.width / 2 - 18; let x = (e.clientX - r.left - r.width / 2) / R, y = (e.clientY - r.top - r.height / 2) / R; const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; }
    knob.style.transform = `translate(${(x * R).toFixed(1)}px,${(y * R).toFixed(1)}px)`; const m = Math.min(1, l), k = m < 0.12 ? 0 : (m - 0.12) / 0.88 / m; send(x * k, -y * k || 0);
  }
  const dropStick = e => { if (e && e.pointerId !== stickId) return; stickId = null; knob.style.transform = ''; send(0, 0); };
  stick.addEventListener('pointerdown', e => { if (stickId !== null) return; stickId = e.pointerId; try { stick.setPointerCapture(e.pointerId); } catch { } moveStick(e); e.preventDefault(); });
  stick.addEventListener('pointermove', e => { if (e.pointerId === stickId) moveStick(e); });
  for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) stick.addEventListener(t, dropStick);

  /* ---------- actions ---------- */
  function chooseMode(m) { openMenu(null); if (m === st.mode) return; setMode(m); fire('onMode', m); }
  function toggleMute() { setMuted(!st.muted); fire('onMute', st.muted); }
  function togglePause() { setPaused(!st.paused); fire('onPause', st.paused); }
  function toggleCompound() { setCompound(!st.compound); fire('onCompound', st.compound); }
  function chooseSpeed(x) { setSpeed(x); fire('onSpeed', x); }

  function setMode(m) {
    if (!modeB[m]) return; const was = st.mode; st.mode = m; box.dataset.mode = m; for (const k in modeB) press(modeB[k], k === m);
    gEx.hidden = m !== 'explore'; gAnt.hidden = m !== 'ant'; ctx.style.display = m === 'film' && compact() ? 'none' : ''; ruleB.hidden = m === 'film'; ruleA.hidden = m === 'film';
    if (was === 'ant' && m !== 'ant') { clearKeys(); subject(null); } if (was !== m) hint(null); if (m === 'ant' && !driven && was !== 'ant') driveHint();
    if (st.menu) openMenu(null); syncLabels(); wake(); layoutBar();
  }
  function setMuted(b) { st.muted = !!b; swapIcon(muteB, b ? ICON.mute : ICON.sound, b ? 'Turn sound on' : 'Mute', 'M'); }
  function setPaused(b) { st.paused = !!b; swapIcon(pauseB, b ? ICON.play : ICON.pause, b ? 'Play' : 'Pause', 'Space'); wake(); }
  /** false = we look out through her eyes, true = from just behind her */
  function setBehind(b) { b = !!b; if (b === st.behind) return; st.behind = b; press(backB, b); }
  function setCompound(b) { st.compound = !!b; press(eyesB, st.compound); }
  function setSpeed(x) { st.speed = +x; SPEEDS.forEach((s, i) => press(speedB[i], s === st.speed)); speedC.firstElementChild.textContent = x + '\u00d7'; speedC.setAttribute('aria-label', `Time-lapse speed ${x} times. Press to change`); }
  function setRole(k) { st.role = k; for (const r in roleB) press(roleB[r], r === k); roleName(ROLES.find(r => r[0] === k)?.[1] || 'Follow'); }
  function roleName(t) { roleM.span.textContent = t; roleM.b.setAttribute('aria-label', t + ', choose which ant to follow'); }
  /** highlight a place in the chamber list; pass null once the viewer has moved away */
  function setPlace(id) { for (const b of new Set(Object.values(placeB))) press(b, placeB[id] === b); if (!id) garden = {}; }
  function swapIcon(b, html, label, key) { if (b.dataset.l === label) return; b.dataset.l = label; b.innerHTML = html; b.setAttribute('aria-label', label); b.title = `${label} (${key})`; }

  /* ---------- text: cross-fades, ignores repeats, so it may be called every frame ---------- */
  function fader(node, write, out = 420) {
    let key = '', timer = 0; return (data, k) => {
      if (k === key) return; key = k; dirty = true; clearTimeout(timer); const was = node.classList.contains('ac-on'); node.classList.remove('ac-on');
      if (!data) { timer = setTimeout(() => write(null), out + 40); return; }
      const go = () => { write(data); void node.offsetWidth; node.classList.add('ac-on'); dirty = true; }; if (was) timer = setTimeout(go, out); else go();
    };
  }
  const put = (n, t) => { rich(n, t || ''); n.hidden = !t; };
  const fCap = fader(cap, d => { put(capT, d?.title); put(capB, d?.text); cap.hidden = !d; }), fChap = fader(chap, d => { put(chapK, d?.kicker); put(chapN, d?.title); chap.hidden = !d; });
  const caption = c => fCap(c && (c.title || c.text) ? c : null, c ? (c.title || '') + '\n' + (c.text || '') : '');
  const chapter = c => fChap(c && c.title ? c : null, c ? (c.kicker || '') + '\n' + c.title : '');
  let subWho = '', subDet = '', detT = 0;
  const fSub = fader(subj, d => { if (!d) return; put(subName, d.name); subMeta.textContent = ''; if (d.size) el('span', '', subMeta).textContent = d.size; subMeta.hidden = !subMeta.firstChild; put(subDetail, subDet); subDetail.style.opacity = 1; }, 260);
  function subject(s) { if (s?.role) { const k = String(s.role).toLowerCase(), r = ROLES.find(q => k === q[0]); if (r ? r[0] !== st.role : roleM.span.textContent !== s.name) { setRole(r ? r[0] : null); if (!r) roleName(s.name); } } const who = s ? [s.name, s.role, s.size].join('\n') : ''; 
    if (who !== subWho) { subWho = who; subDet = s?.detail || ''; clearTimeout(detT); fSub(s, who); }
    else if (s && (s.detail || '') !== subDet) { subDet = s.detail || ''; subDetail.style.opacity = 0; clearTimeout(detT); detT = setTimeout(() => { put(subDetail, subDet); subDetail.style.opacity = 1; }, 220); }
  }
  let hintT = 0, hintDrive = false, driven = false;
  const fHint = fader(hintEl, d => { hintEl.hidden = !d; if (d?.html) hintEl.innerHTML = d.html; else hintEl.textContent = d?.text || ''; }, 260);
  /** short practical line under the caption. seconds = 0 keeps it until replaced */
  function hint(text, seconds = 7) { clearTimeout(hintT); hintDrive = false; fHint(text ? { text } : null, text || ''); if (text && seconds) hintT = setTimeout(() => hint(null), seconds * 1000); }
  function driveHint() {
    clearTimeout(hintT); const touch = 'touch' in box.dataset;
    fHint({ html: touch ? 'Walk with the stick, drag to look around, pinch to step back.' : '<span class="ac-keys"><b>W</b><b>A</b><b>D</b></span>to walk, drag to look around, scroll to step back' }, 'drive' + touch); hintDrive = true; hintT = setTimeout(() => { if (hintDrive) hint(null); }, 10000);
  }
  function learnt() { if (driven) return; driven = true; if (hintDrive) clearTimeout(hintT), hintT = setTimeout(() => { if (hintDrive) hint(null); }, 2500); }

  /* ---------- annotations ---------- */
  const labels = new Map(), placed = []; let LW = innerWidth, LH = innerHeight, small = false, barH = 56, lastList = [];
  const DIRS = [[1, -1, 1], [-1, -1, 1], [1, 1, 1], [-1, 1, 1], [1, -1, 2], [-1, -1, 2], [1, 1, 2], [-1, 1, 2], [1, -1, 3.2], [-1, -1, 3.2]];
  function newLabel(id) {
    const g = document.createElementNS(lines.namespaceURI, 'g'), mk = (t, c) => { const n = document.createElementNS(lines.namespaceURI, t); if (c) n.setAttribute('class', c); g.appendChild(n); return n; };
    const L = { id, g, u: mk('path', 'ac-u'), o: mk('path', 'ac-o'), c: mk('circle'), t: el('div', 'ac-label ac-serif', notes), text: null, w: 0, dir: -1, ox: 0, oy: 0, bx: 0, by: 0, on: false, seen: 0, key: '' }; L.c.setAttribute('r', 3); lines.appendChild(g); labels.set(id, L); return L;
  }
  let dirty = true; const keepOut = [];      // captions and the scale bar: annotations stay clear of them
  function measure() { dirty = false; keepOut.length = 0; for (const n of [cap, chap, hintEl, scaleEl]) if (!n.hidden && n.classList.contains('ac-on')) { const q = n.getBoundingClientRect(); if (q.width) keepOut.push({ l: q.left, t: q.top, r: q.right, b: q.bottom }); } }
  let frame = 0; const labelsShown = () => st.state === 'on' && !st.hide && (st.forceLabels ?? (st.mode === 'explore' && st.labels));
  /** positions in CSS px of the thing being named. Call every frame while the camera moves */
  function setLabels(list) {
    lastList = list = list || []; frame++; const shown = labelsShown(); placed.length = 0;
    if (shown && dirty) measure();
    if (shown) for (const a of list) {
      const L = labels.get(a.id) || newLabel(a.id); L.seen = frame;
      if (L.text !== a.text) { L.text = a.text; L.t.textContent = a.text; L.w = L.t.offsetWidth; }
      const x = a.x, y = a.y, vis = a.visible !== false && x > -4 && y > -4 && x < LW + 4 && y < LH - barH;
      if (vis) {
        // choose the side with least overlap; stay on the current side unless another is clearly better
        const ex = small ? 16 : 26, ey = small ? 26 : 38, h = 24; let best = 1e9, bd = 0, bx = 0, by = 0;
        for (let i = 0; i < DIRS.length; i++) {
          const [sx, sy, k] = DIRS[i], px = x + sx * ex * Math.min(k, 2), py = y + sy * ey * k, l = sx > 0 ? px + 2 : px - 2 - L.w, t = py - h + 1; let c = i * 6 + (i === L.dir ? -90 : 0);
          c += 14 * (Math.max(0, 10 - l) + Math.max(0, l + L.w + 10 - LW) + Math.max(0, 8 - t) + Math.max(0, t + h + 10 - (LH - barH)));
          for (const q of placed) { const ix = Math.min(l + L.w + 10, q.l + q.w) - Math.max(l - 10, q.l), iy = Math.min(t + h + 4, q.t + h) - Math.max(t - 4, q.t); if (ix > 0 && iy > 0) c += 400 + ix * iy * 0.2;
            for (let j = 1; j <= 5; j++) { const f = j / 5, u = x + (px - x) * f, v = y + (py - y) * f, U = q.x + (q.px - q.x) * f, W = q.y + (q.py - q.y) * f; if (u > q.l - 3 && u < q.l + q.w + 3 && v > q.t - 2 && v < q.t + h + 2 || U > l - 3 && U < l + L.w + 3 && W > t - 2 && W < t + h + 2) { c += 260; break; } } } // nobody's pointer runs through somebody's name
          for (const q of keepOut) if (l < q.r + 6 && l + L.w > q.l - 6 && t < q.b + 4 && t + h > q.t - 4) c += 320;
          for (const q of list) if (q !== a && q.visible !== false && q.x > l - 6 && q.x < l + L.w + 6 && q.y > t - 4 && q.y < t + h + 4) c += 140;
          if (c < best) { best = c; bd = i; bx = sx * ex * Math.min(k, 2); by = sy * ey * k; }
        }
        if (!L.on || L.dir < 0) { L.ox = bx; L.oy = by; } L.dir = bd; L.ox += (bx - L.ox) * 0.16; L.oy += (by - L.oy) * 0.16; if (Math.abs(bx - L.ox) < 0.3) L.ox = bx; if (Math.abs(by - L.oy) < 0.3) L.oy = by;
        const px = x + L.ox, py = y + L.oy, right = L.ox >= 0, l = right ? px + 2 : px - 2 - L.w; L.pl ||= { l: 0, t: 0, w: 0, x: 0, y: 0, px: 0, py: 0 }; L.pl.x = x; L.pl.y = y; L.pl.px = px; L.pl.py = py; L.pl.l = l; L.pl.t = py - h + 1; L.pl.w = L.w; placed.push(L.pl);
        const d = `M${x.toFixed(1)} ${y.toFixed(1)}L${px.toFixed(1)} ${py.toFixed(1)}H${(right ? l + L.w : l).toFixed(1)}`;
        if (d !== L.key) { L.key = d; L.u.setAttribute('d', d); L.o.setAttribute('d', d); L.c.setAttribute('cx', x.toFixed(1)); L.c.setAttribute('cy', y.toFixed(1)); L.t.style.transform = `translate(${l.toFixed(1)}px,${(py - h).toFixed(1)}px)`; }
      }
      if (vis !== L.on) { L.on = vis; L.g.classList.toggle('ac-on', vis); L.t.classList.toggle('ac-on', vis); if (!vis) L.dir = -1; }
    }
    for (const L of labels.values()) if (L.seen !== frame && L.on) { L.on = false; L.dir = -1; L.g.classList.remove('ac-on'); L.t.classList.remove('ac-on'); }
  }
  function syncLabels() { press(labelB, st.labels); setLabels(lastList); }

  /** px per centimetre at the plane being looked at; 0 or null hides the bar */
  let scKey = '';
  function scale(px) {
    if (!(px > 0)) { scaleEl.classList.remove('ac-on'); return; }
    const max = Math.min(210, LW * 0.36); let s = SCALES[0]; for (const q of SCALES) if (q[0] * px <= max) s = q; const w = Math.round(s[0] * px), k = w + s[1];
    if (k !== scKey) { scKey = k; scaleBar.style.width = w + 'px'; if (scaleTxt.textContent !== s[1]) { dirty = true; scaleTxt.textContent = s[1]; scaleEl.setAttribute('aria-label', 'Scale bar, ' + s[1]); } } const on = w >= 8 && w <= max * 1.5; if (on !== scaleEl.classList.contains('ac-on')) { scaleEl.classList.toggle('ac-on', on); dirty = true; }
  }

  /* ---------- idle, hiding, layout ---------- */
  let hostIdle = false, idleT = 0, lastWake = 0, toastT = 0;
  function setIdle(b) { if (b === st.idle) return; st.idle = b; if (b) box.dataset.idle = ''; else delete box.dataset.idle; root.classList.toggle('ac-nocursor', b); }
  const busy = () => st.state !== 'on' || st.paused || !!st.menu || bar.matches(':hover') || !!bar.querySelector(':focus-visible');
  function wake() { const t = performance.now(); if (!st.idle && t - lastWake < 200) return; lastWake = t; setIdle(false); clearTimeout(idleT); arm(); }
  function arm() { if (o.idleAfter > 0 && !hostIdle) idleT = setTimeout(() => { if (st.mode === 'film' && !busy()) setIdle(true); else arm(); }, o.idleAfter); }
  function setHidden(b) {
    if (b === st.hide) return; st.hide = b; if (b) { box.dataset.hide = ''; openMenu(null); say('touch' in box.dataset ? 'Tap to show the controls' : 'Press H to show the controls'); } else { delete box.dataset.hide; toast.classList.remove('ac-on'); } syncLabels();
  }
  function say(t) { toast.textContent = t; toast.classList.add('ac-on'); clearTimeout(toastT); toastT = setTimeout(() => toast.classList.remove('ac-on'), 2600); }
  const compact = () => LW < 700;
  function layoutBar() {
    ctx.style.display = st.mode === 'film' && compact() ? 'none' : ''; delete box.dataset.fold; delete box.dataset.tight;
    const grp = st.mode === 'ant' ? gAnt : gEx, over = () => (st.mode !== 'film' && grp.offsetWidth > ctx.clientWidth + 1) || util.offsetLeft + util.offsetWidth > bar.clientWidth + 1;
    if (compact() || over()) box.dataset.fold = ''; else if (st.menu) openMenu(null);
    if (box.dataset.fold === '' && (over() || util.offsetTop > gModes.offsetTop + 8)) box.dataset.tight = '';
    dirty = true;     const h = bar.offsetHeight; if (h && h !== barH) { barH = h; box.style.setProperty('--ac-bar', h + 'px'); } }
  function resize() { LW = box.clientWidth || innerWidth; LH = box.clientHeight || innerHeight; const s = LW < 700 || LH < 480; small = s; for (const L of labels.values()) L.text = null; scKey = ''; layoutBar(); setLabels(lastList); }

  /* ---------- keyboard and pointer ---------- */
  const keys = new Set(), DRIVE = { KeyW: [0, 1], ArrowUp: [0, 1], KeyS: [0, -1], ArrowDown: [0, -1], KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0] };
  function keyDrive() { let x = 0, y = 0; for (const k of keys) { x += DRIVE[k][0]; y += DRIVE[k][1]; } x = Math.sign(x); y = Math.sign(y); const l = Math.hypot(x, y) || 1; send(x / l, y / l); }
  function clearKeys() { if (keys.size || drive.x || drive.y) { keys.clear(); send(0, 0); } }
  function onKey(e) {
    if (e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName || '')) return;
    const k = e.key.toLowerCase(), focus = document.activeElement, onButton = focus && box.contains(focus) && focus.tagName === 'BUTTON';
    if (st.state !== 'on') { if (st.state === 'ready' && !onButton && (k === ' ' || k === 'enter')) { e.preventDefault(); begin(); } return; }
    if (st.mode === 'ant' && DRIVE[e.code] && !o.driveKeys) { learnt(); return; }
    if (st.mode === 'ant' && DRIVE[e.code]) { if (!keys.has(e.code)) { keys.add(e.code); keyDrive(); } e.preventDefault(); return; }
    if (e.repeat) return; if (k !== 'h' && !st.hide) wake();
    if (k === ' ') { if (onButton) return; e.preventDefault(); togglePause(); }
    else if (k === 'escape') { if (st.menu) { const b = st.menu.b; openMenu(null); b.focus(); } else if (st.hide) setHidden(false); }
    else if (e.code === 'Digit1' || k === '1') chooseMode('film'); else if (e.code === 'Digit2' || k === '2') chooseMode('explore'); else if (e.code === 'Digit3' || k === '3') chooseMode('ant');
    else if (k === 'm') toggleMute(); else if (k === 'h') setHidden(!st.hide); else if (k === 'n' && st.mode === 'ant') fire('onNextAnt'); else if (k === 'c' && st.mode === 'ant') toggleCompound(); else if (k === 'v' && st.mode === 'ant') { setBehind(!st.behind); fire('onBehind', st.behind); }
    else if (k === 'tab' && st.hide) setHidden(false);
  }
  const onKeyUp = e => { if (keys.delete(e.code)) keyDrive(); };
  const onDown = e => { if (e.pointerType === 'touch') { if (!('touch' in box.dataset)) { box.dataset.touch = ''; if (hintDrive) driveHint(); } if (st.hide) setHidden(false); } wake(); if (st.menu && !st.menu.list.contains(e.target) && !st.menu.b.contains(e.target)) { openMenu(null); if (e.target?.tagName === 'CANVAS') e.stopPropagation(); } };
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null; ro?.observe(box); ro?.observe(bar);
  addEventListener('keydown', onKey); addEventListener('keyup', onKeyUp); addEventListener('blur', clearKeys); addEventListener('pointerdown', onDown, true); addEventListener('pointermove', wake, { passive: true }); addEventListener('resize', resize); bar.addEventListener('focusin', wake);

  setMode('film'); setBehind(false); setMuted(false); setPaused(false); setCompound(false); setSpeed(1); setRole('forager'); press(labelB, true); setPlace(null); cap.hidden = chap.hidden = hintEl.hidden = true; resize();

  return {
    el: box, setMode, caption, chapter, subject, setLabels, scale, setMuted, setPaused, setCompound, setBehind, setSpeed, hint, get barHeight() { return barH; }, setRole, setChamber: setPlace,
    get mode() { return st.mode; }, get state() { return st.state; }, get drive() { return drive; },
    /** true / false forces annotations on or off in any mode, null returns to "Explore only, if Labels is on" */
    showLabels(b) { st.forceLabels = b ?? null; syncLabels(); },
    loading(f, label) { if (st.state !== 'loading') return; f = Math.max(lastLoad, Math.min(1, f || 0)); lastLoad = f; fill.style.transform = `scaleX(${f})`; const p = Math.round(f * 100); loadP.textContent = p + '%'; track.setAttribute('aria-valuenow', p); if (label != null) loadL.textContent = label; },
    ready(cb) { onBegin = cb; if (st.state !== 'loading') return; fill.style.transform = 'scaleX(1)'; loadP.textContent = '100%'; setTimeout(() => { if (st.state === 'loading') { st.state = 'ready'; box.dataset.state = 'ready'; } }, 320); },
    /** replaces the loading line with a plain message, e.g. when WebGL is missing */
    fail(text) { entry.style.height = 'auto'; entry.innerHTML = ''; const p = el('p', 'ac-err', entry); p.setAttribute('role', 'alert'); p.textContent = text; },
    hideForIdle(b) { hostIdle = true; clearTimeout(idleT); setIdle(!!b && !busy()); },
    destroy() { ro?.disconnect(); for (const [t, f, c] of [['keydown', onKey], ['keyup', onKeyUp], ['blur', clearKeys], ['pointerdown', onDown, true], ['pointermove', wake], ['resize', resize]]) removeEventListener(t, f, c); clearTimeout(idleT); clearTimeout(hintT); root.classList.remove('ac-nocursor'); box.remove(); },
  };
}
