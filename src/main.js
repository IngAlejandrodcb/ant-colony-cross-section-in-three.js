// main.js — boot, light, cameras, the film director and the three modes.
import * as THREE from 'three';
import { U, clamp, lerp, sstep, noise3, groundH, GRID } from './core.js';
import * as World from './world.js';
import { makeEnv } from './harness.js';
import { createAnts } from './ants.js';
import { createSurface, addDapple } from './surface.js';
import { createInterior } from './interior.js';
import { createPost } from './post.js';
import { createGlass } from './glass.js';
import { createUI } from './ui.js';
import { createAudio } from './audio.js';
import { createSim } from './sim.js';

const V = THREE.Vector3, Q = new URLSearchParams(location.search);
const TEST = Q.has('test');
const still = matchMedia('(prefers-reduced-motion: reduce)').matches, coarse = matchMedia('(pointer:coarse)').matches, small = Math.min(screen.width, screen.height) < 700;
const quality = Q.has('q') ? +Q.get('q') : coarse && small ? 0 : coarse || (navigator.hardwareConcurrency || 8) <= 4 ? 1 : 2;

const root = document.getElementById('app'), canvas = document.getElementById('view');
const state = { mode: 'film', began: false, paused: false, speed: 1, compound: false, labels: true, closed: 0, sel: null, role: null, idle: 0 };
let renderer, scene, cam, key, lamp, world, ants, surface, interior, post, glass, sim, ui, audio;

/* ================= camera state shared by all rigs ================= */
const C = { pos: new V(0, -9.5, 62), at: new V(0, -9.5, 0), up: new V(0, 1, 0), fov: 30, focus: 62, ap: 0, blur: 22, roll: 0 };
const t1 = new V(), t2 = new V(), t3 = new V(), tC = new V(), M = new THREE.Matrix4(), QT = new THREE.Quaternion();
const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));
const dampV = (a, b, k, dt) => a.lerp(b, 1 - Math.exp(-k * dt));
const ease = t => { t = clamp(t); return t * t * t * (t * (6 * t - 15) + 10); };
const aspect = () => innerWidth / Math.max(1, innerHeight);
/** distance at which `w` cm fits the frame width and `hh` the height */
const fit = (w, hh, fov) => { const t = Math.tan(fov * Math.PI / 360); return Math.max(hh / 2 / t, w / 2 / t / aspect()); };
/** lens and distance for the whole nest. Tall screens get a wider lens and see part of the width; `pan` is how far the camera can slide either way */
const baseFov = () => lerp(46, 30, sstep(0.6, 1.2, aspect()));
function wide() { const fov = baseFov(), D = Math.min(74, fit(50, 31, fov)), h = D * Math.tan(fov * Math.PI / 360); return { fov, D, pan: Math.max(0, 25 - h * aspect()) }; }
const above = a => a.p.y > groundH(a.p.x, a.p.z) - 0.3; // out on the forest floor, which dips and rises
const visible = a => above(a) || World.soilField(a.p.x, a.p.y, -0.02) > 0.12;

function setClosed(c) { state.closed = c; U.uCut.value = c ? 100 : 0; U.uPov.value = c ? 1 : 0; surface.frontGroup.visible = !!c; glass.setVisible(!c); if (sim && !c) sim.ants.forEach(a => { if (a.maxZ > -0.32) sim.release(a); }); }

/* ================= the film ================= */
const near = (x, y, z) => new V(x, y, z);
const pickAnt = f => { const L = sim.ants.filter(f); return L.length ? L[(Math.random() * L.length) | 0] : null; };
const inFrame = a => Math.abs(a.p.x) < 24;
/** cameras that follow an ant keep up with time-lapse */
const kS = () => Math.max(1, state.pace || 1);
/** keep one worker of a place in frame (s.a, eased position s.c) and hand over to another when she walks out of sight */
function cast(s, who, home, dt, k = 2, pref = null) {
  const good = a => who(a) && World.soilField(a.p.x, a.p.y, -0.02) > 0.26; // well inside the opening, not half behind its rim
  s.gone = s.a && good(s.a) ? 0 : (s.gone || 0) + dt;
  if (!s.a || s.gone > 0.7) { let b = null, bd = 1e9; const c = s.c || home;
    for (const a of sim.ants) { if (!good(a)) continue; let e = a.p.distanceTo(c) + Math.max(0, -0.6 - a.p.z) * 1.6; // near the glass, and nobody big in the way
      for (const o of sim.ants) if (o !== a && o.p.z > a.p.z + 0.25 && (o.size > 1.2 || o.item === 'leaf') && Math.hypot(o.p.x - a.p.x, o.p.y - a.p.y) < 0.35 + o.size * 0.6) e += 3; if (pref) e += pref(a); if (e < bd) { bd = e; b = a; } }
    if (b) { s.a = b; s.gone = 0; } else if (s.gone > 0.7) s.a = null; }
  // drift from one to the next at a hand's pace, never a leap; with nobody to show, settle back on the place itself
  if (!s.c) s.c = home.clone(); const h = Math.min(dt, 0.1), l = tC.subVectors(s.a ? s.a.p : home, s.c).length(); if (l > 1e-4) s.c.addScaledVector(tC, Math.min(1 - Math.exp(-k * h), 3.2 * Math.min(3, kS()) * h / l)); return s.a;
}
/** ease the focus on to a point */
const rack = (s, p, k, dt) => { const f = t2.copy(C.at).sub(C.pos).normalize().dot(t1.copy(p).sub(C.pos)); return s.f = s.f === undefined ? f : damp(s.f, f, k, Math.min(dt, 0.1)); };
/** macro tracking of one ant through the glass */
function track(o) {
  return {
    ...o, walk: true, setup(s) { if (o.prep) o.prep(); s.a = (o.best ? sim.ants.filter(a => o.who(a) && visible(a) && inFrame(a)).sort((a, b) => o.best(a) - o.best(b))[0] : pickAnt(a => o.who(a) && visible(a) && inFrame(a))) || pickAnt(a => o.alt ? o.alt(a) : visible(a) && a.p.y < 0); if (!s.a) return false; s.c = s.a.p.clone(); s.lost = 0; if (s.a.rider) { s.a.rider.show = true; s.a.rider.face = 0; } },
    cam(s, t, u, dt) {
      dampV(s.c, t1.copy(s.a.p).addScaledVector(s.a.fwd, 0.5), 2.2 * kS(), dt); const d = lerp(o.d0, o.d1, ease(u));
      C.pos.set(s.c.x + Math.sin(t * 0.13 + 1) * d * 0.16 + (o.dx || 0), s.c.y + d * (o.dy ?? 0.10) + Math.sin(t * 0.1) * d * 0.05, Math.max(1.2, s.c.z + d)); C.at.copy(s.c); { const w = s.w = damp(s.w ?? (s.a.p.y > -0.3 ? 1 : 0), s.a.p.y > -0.3 ? 1 : 0, 0.8, dt); C.at.y += w * d * (o.lift ?? 0.11); C.pos.y += w * d * 0.16; } C.fov = o.fov || 26;
      C.focus = o.rider && s.a.rider && s.a.rider.o ? rack(s, s.a.rider.o.p, 2.5, dt) : t2.copy(s.a.p).sub(C.pos).length(); C.ap = o.ap ?? d * 0.05; C.blur = 26; s.lost = visible(s.a) ? 0 : s.lost + dt; return s.lost > (above(s.a) ? 2.4 : 1.2) || o.rider && !above(s.a) && t > 8;
    },
  };
}
/** a loaded forager on the open part of the trail, and how long she still has to go before she disappears underground (s, at full pace) */
const carrier = a => a.role === 'forager' && a.item === 'leaf' && a.state === 'back' && above(a) && a.p.x > 7 && a.p.x < 21;
const pathLeft = a => { const P = a.path; let L = 0; if (P) for (let i = a.pi; i + 1 < P.length / 3; i++) L += Math.hypot(P[i * 3 + 3] - P[i * 3], P[i * 3 + 4] - P[i * 3 + 1], P[i * 3 + 5] - P[i * 3 + 2]); return L; };
const walkLeft = a => { const P = a.path; let L = 0; if (P) for (let i = a.pi; i + 1 < P.length / 3 && P[i * 3 + 1] > -0.6; i++) L += Math.hypot(P[i * 3 + 3] - P[i * 3], P[i * 3 + 4] - P[i * 3 + 1], P[i * 3 + 5] - P[i * 3 + 2]); return L / a.vMax; };
/** focus puller: find the leaf carrier nearest the middle of frame and ease the focus on to her */
function pull(s, dt, span) {
  t1.subVectors(C.at, C.pos); const D = t1.length(); t1.multiplyScalar(1 / D); let b = null, bd = 1e9;
  for (const a of sim.ants) { if (!a.item || a.item !== 'leaf') continue; t2.subVectors(a.p, C.pos); const z = t2.dot(t1); if (z < 1.2 || z > D + 5) continue; const r = Math.sqrt(Math.max(0, t2.lengthSq() - z * z)) / z; const e = r * 9 + z * 0.35 - (a === s.fa ? 0.9 : 0); if (r < 0.42 && e < bd) { bd = e; b = a; } }
  s.fa = b; const f = b ? t2.subVectors(b.p, C.pos).length() : D; return s.f === undefined ? f : damp(s.f, f, span, dt);
}
const SHOTS = [
  { // forest floor, the column
    dur: 15, closed: 1, music: 0.7, walk: true, caps: [[1.2, 7, 'Panama. A line of leaves is walking across the forest floor.'], [7.6, 14.4, 'Beneath each one is an ant, carrying several times her own weight.']],
    setup(s) { s.x = null; }, cam(s, t, u, dt) { // walk beside one carrier until the mound, then let the column pass
      const ok = a => a.item === 'leaf' && a.state === 'back' && above(a) && a.p.x > 5.5 && a.p.x < 24;
      const far = a => (walkLeft(a) < 9 ? 50 : 0) + Math.abs(a.p.x - 18.5); if (s.x === null) s.a = sim.ants.filter(ok).sort((a, b) => far(a) - far(b))[0] || null; else if (s.a && !ok(s.a)) s.a = null;
      s.tx = Math.min(s.tx ?? 99, Math.max(6.4, s.a ? s.a.p.x : s.x ?? 12)); s.x = s.x === null ? s.tx : s.x - Math.min(s.x - damp(s.x, s.tx, 2.0 * kS(), dt), 4 * kS() * dt); // only ever forward, toward the nest
      const g = trailAt(s.x - 0.5, t3), x = s.x + lerp(3.1, 2.2, u); C.pos.set(x, groundH(x, 1.7) + lerp(1.15, 0.72, u), lerp(2.6, 1.2, u)); C.at.set(g.x, g.y + 0.62, g.z); C.fov = 32; s.f = pull(s, dt, 3.2); C.focus = s.f; C.ap = 0.30; C.blur = 24;
    },
  },
  { // the reveal
    wide: true, dur: 17, closed: 0, music: 1, caps: [[1, 7, 'These are leafcutters. The column ends at a hole in the ground.'], [8, 16, 'Cut the earth open, and this is where it leads.']],
    cam(s, t, u) {
      const e = ease(clamp((u - 0.16) / 0.80)), { D, fov } = wide(); C.fov = lerp(28 * (fov / 30), fov, e); C.pos.set(lerp(-1.2, 0, e), lerp(3.2, -9.3, e), lerp(17, D, e)); C.at.set(lerp(-2.6, 0, e), lerp(1.4, -9.6, e), lerp(-1, 0, e)); C.focus = C.pos.distanceTo(C.at) * 1.0; C.ap = lerp(0.8, 2.6, e); C.blur = 20;
    },
  },
  track({ dur: 14, music: 0.8, prep() { if (!sim.ants.some(a => carrier(a) && walkLeft(a) > 9)) sim.stage(walkLeft); }, who: a => carrier(a) && walkLeft(a) > 9, best: a => Math.abs(a.p.x - 16) - a.p.z, alt: a => carrier(a) && walkLeft(a) > 5, d0: 10, d1: 7, caps: [[1, 7, 'She cannot digest the leaf. None of them can.'], [7.6, 13.4, 'It is not food. It is compost, for something they grow.']] }),
  { // fungus garden
    dur: 16, closed: 0, music: 0.9, caps: [[1, 7.4, 'A fungus, raised on leaf chewed to pulp. It grows only in the nests of ants.'], [8.2, 15.4, 'The smallest workers weed it day and night. In return, it feeds their young.']],
    cam(s, t, u, dt) { // across the comb, then down to one gardener at work
      const c = World.CHAMBERS[1].c; C.pos.set(c[0] + lerp(-3.4, 2.4, ease(u)), c[1] + lerp(1.6, 0.9, u), lerp(9.5, 6.4, ease(u))); C.at.set(c[0] + lerp(-1.6, 1.0, ease(u)), c[1] - 0.15, -1.2); C.fov = 27; C.ap = 0.42; C.blur = 26;
      const k = sstep(0.30, 0.62, u); if (u < 0.27) { C.focus = s.f = C.pos.distanceTo(C.at) - 0.3; return; }
      const a = cast(s, a => a.role === 'gardener' && Math.hypot(a.p.x - c[0], a.p.y - c[1]) < 3.3, t3.copy(C.at).setZ(-0.5), dt, 1.6); if (!a) { C.focus = C.pos.distanceTo(C.at) - 0.3; return; }
      const e = ease((u - 0.27) / 0.73); C.pos.lerp(t3.copy(s.c).add(t1.set(lerp(0.8, -0.5, e), 0.9, lerp(5.6, 4.4, e))), k); C.at.lerp(s.c, k); C.ap = lerp(0.42, 0.24, k); C.focus = rack(s, a.p, 2.2, dt);
    },
  },
  { // queen
    dur: 17, closed: 0, music: 0.8, caps: [[1.2, 7.6, 'Deeper down, one ant weighs as much as fifty foragers. She is the queen.'], [8.4, 16, 'Every other ant here is her daughter. She may go on laying for fifteen years.']],
    cam(s, t, u) { const q = sim.queen.p; C.pos.set(q.x + lerp(3.2, -1.6, ease(u)), q.y + lerp(1.9, 1.15, u), lerp(9.5, 5.6, ease(u)) * clamp(0.62 / aspect(), 1, 1.42)); C.at.set(q.x + lerp(0.3, -0.15, u), q.y + 0.35, q.z); C.fov = 26; C.focus = C.pos.distanceTo(t1.copy(q).addScaledVector(sim.queen.fwd, 0.5)); C.ap = 0.46; C.blur = 26; },
  },
  { // nursery
    dur: 15, closed: 0, music: 0.8, caps: [[1, 7, 'Her eggs are carried up to the nursery and bedded on living fungus.'], [7.8, 14.4, 'The larvae are fed tufts of it until they are ready to pupate.']],
    cam(s, t, u) { const c = World.CHAMBERS[0].c; C.pos.set(c[0] + lerp(2.8, -1.2, ease(u)), c[1] + lerp(1.0, 0.4, u), lerp(9, 6, ease(u))); C.at.set(c[0] + lerp(1.0, -0.6, ease(u)), c[1] - 1.0, -1.1); C.fov = 27; C.focus = C.pos.distanceTo(C.at); C.ap = 0.45; C.blur = 26; },
  },
  { // the working face
    dur: 14, closed: 0, music: 0.7, fill: 9, soft: 0.62, setup(s) { const n = i => sim.ants.filter(a => a.role === 'digger' && (a.state === 'dig' || a.state === 'heap') && World.soilField(a.p.x, a.p.y, -0.02) > 0.26 && a.p.distanceTo(head(World.DIGS[i], t1)) < 2.6).length; s.d = World.DIGS[n(0) >= n(1) ? 0 : 1]; s.h = head(s.d, new V()); },
    cam(s, t, u, dt) {
      const a = cast(s, a => a.role === 'digger' && (a.state === 'dig' || a.state === 'heap') && a.p.distanceTo(s.h) < 2.6, s.h, dt, 1.8, a => a.digging ? -2 : a.state === 'dig' ? -0.5 : 0), e = ease(u), c = (s.q || (s.q = new V())).subVectors(s.c, s.h).clampLength(0, 1.3).add(s.h); C.pos.set(c.x + lerp(1.3, 0.5, e), c.y + lerp(0.9, 0.6, e), lerp(7.2, 4.7, e)); C.at.set(c.x, c.y - 0.05, c.z); C.fov = 26; C.ap = 0.27; C.blur = 26; C.focus = rack(s, a ? a.p : s.h, 2.6, dt);
    }, caps: [[1, 7, 'The nest is never finished. Diggers bite away the clay, pellet by pellet.'], [7.8, 13.4, 'A full-grown colony can move as much as forty tonnes of soil.']],
  },
  { // ride along
    dur: 18, closed: 1, music: 0.5, ant: true, caps: [[1.4, 8, 'There is no light down here but ours. Her eyes are almost useless.'], [8.8, 16.8, 'She finds her way by touch and by scent, with her antennae.']],
    setup(s) { // somebody with empty jaws and a long way still to walk, well below the daylight
      const w = a => a.item || a.p.y > -0.8 || a.stay || a.midden || a.drive > 0 || a.role === 'forager' || a.role === 'queen' ? 0 : pathLeft(a) + (a.role === 'digger' && a.state === 'toDig' ? 8 : 0), L = sim.ants.map(a => [w(a), a]).sort((a, b) => b[0] - a[0]);
      if (L[0][0] < 6) return false; s.a = L[Math.min(2, L.length - 1)][0] > 24 ? L[(Math.random() * 3) | 0][1] : L[0][1]; rideReset(s.a); }, cam(s, t, u, dt) { rideCam(s.a, dt, 0.34); },
  },
  { // refuse
    dur: 13, closed: 0, music: 0.7, caps: [[1, 7, 'Spent fungus can infect the gardens, so it is carried to the deepest chamber.'], [7.6, 12.4, 'The ants that work on this heap hardly ever leave it.']],
    cam(s, t, u, dt) {
      const c = World.CHAMBERS[5].c, e = ease(u), a = cast(s, a => a.role === 'waste' && a.p.distanceTo(t3.set(...c)) < 4.6 && a.p.z > -2.4, t3.set(c[0], c[1] - 0.6, -0.8).clone(), dt, 1.3), q = s.c || t3.set(c[0], c[1] - 0.5, -1);
      C.at.set(lerp(c[0] - 0.6, q.x, lerp(0.35, 1, e)), lerp(c[1] - 0.6, q.y, lerp(0.35, 1, e)), q.z); C.pos.set(C.at.x + lerp(-1.6, 0.9, e), C.at.y + lerp(1.5, 0.9, e), lerp(8.4, 5.4, e)); C.fov = 27; C.ap = 0.36; C.blur = 26; C.focus = rack(s, a ? a.p : q, 2.4, dt);
    },
  },
  track({ dur: 13, music: 0.8, lift: 0.17, rider: true, prep() { const L = sim.ants.filter(a => carrier(a) && a.p.z > -4.5).sort((a, b) => walkLeft(b) - walkLeft(a)); if (!L.length || walkLeft(L[0]) < 9) { const a = sim.stage(walkLeft); if (a) L.unshift(a); } if (L.length) sim.board(L[0]); }, who: a => carrier(a) && a.rider && walkLeft(a) > 6, best: a => -walkLeft(a), alt: a => a.rider && a.item === 'leaf' && a.p.y > -0.3, d0: 7.5, d1: 5.6, caps: [[1, 6, 'Some leaves carry a passenger.'], [6.2, 12.4, 'A tiny sister rides guard against flies that lay their eggs inside living ants.']] }),
  { // closing wide
    wide: true, dur: 18, closed: 0, music: 1, caps: [[2, 9, 'This colony is about two years old, and we have seen one slice of it.'], [10, 17, 'In time it may hold a million ants or more.']],
    cam(s, t, u) { const e = ease(u), { D, fov, pan } = wide(), x = pan * lerp(1, -0.6, ease(clamp(u * 1.1 - 0.1))); C.fov = fov; C.pos.set(lerp(7, 0, e) * (pan ? 0 : 1) + x, lerp(-13, -9.3, e), lerp(26, D, e)); C.at.set(lerp(5, 0, e) * (pan ? 0 : 1) + x, lerp(-13, -9.6, e), 0); C.focus = C.pos.z; C.ap = lerp(1.1, 2.6, e); C.blur = 20; },
  },
];
const film = { i: -1, t: 0, s: null, fade: 1, cut: false };
const head = (D, o) => { const q = D.pts[Math.floor(Math.max(0, D.done - 0.03) * (D.pts.length - 1))]; return o.set(q.x, q.y, q.z); };
const trailAt = (x, o) => { let w = 0; o.set(0, 0, 0); for (const p of surface.trail) { const k = Math.exp(-(((p.x - x) / 0.7) ** 2)); o.addScaledVector(p, k); w += k; } return o.multiplyScalar(1 / Math.max(w, 1e-9)); }; // smooth, so the dolly never steps
function startShot(i) { film.i = (i + SHOTS.length) % SHOTS.length; film.t = 0; film.s = {}; film.out = 0; film.dt0 = true; const S = SHOTS[film.i]; setClosed(S.closed); if (S.setup && S.setup(film.s) === false && (film.skips = (film.skips || 0) + 1) < 4) return startShot(film.i + 1); film.skips = 0; film.cap = -1; ui.caption(null); audio.setMusic && audio.setMusic(S.music ?? 0.8); }
function filmUpdate(dt) {
  if (film.i < 0) startShot(0); const S = SHOTS[film.i]; film.t += dt; const u = clamp(film.t / S.dur);
  const lost = S.cam(film.s, film.t, u, film.dt0 ? 10 : dt); film.dt0 = false;
  if (!S.wide && !S.ant && aspect() < 1.2) C.fov = 2 * Math.atan(Math.tan(C.fov * Math.PI / 360) * clamp(1.2 / aspect(), 1, 1.6)) * 180 / Math.PI; // tall screens: keep the subject whole
  // almost imperceptible operator movement
  const k = still ? 0 : C.pos.distanceTo(C.at) * 0.0016; C.pos.x += noise3(film.t * 0.35, 1, 1) * k * 2; C.pos.y += noise3(1, film.t * 0.31, 5) * k * 2;
  let c = -1; if (S.caps) S.caps.forEach((q, i) => { if (film.t > q[0] && film.t < q[1] && !film.out) c = i; }); if (c !== film.cap) { film.cap = c; ui.caption(c < 0 ? null : { text: S.caps[c][2] }); }
  const F = 0.55; if (lost || film.out) film.out += Math.max(dt, 1e-4); film.fade = Math.max(1 - film.t / F, (film.t - S.dur + F) / F, film.out / F, 0); if (state.paused) film.fade = 0; post.params.pov = S.ant ? 1 : 0; lampOn(!!S.ant, state.paused ? 1 : dt);
  if (film.t > S.dur || film.out > F) startShot(film.i + 1);
}

/* ================= ant's view ================= */
const ride = { a: null, pos: new V(), q: new THREE.Quaternion(), yaw: 0, pitch: 0, back: 0, cur: 0.45, w: 0, ahead: new V(0, 0, 1), init: false, keys: {}, joy: { x: 0, y: 0 }, enter: 0 };
const ORIGIN = new V(), WUP = new V(0, 1, 0), tA = new V();
/** where she is heading: her own facing, eased toward the bend of the tunnel a few centimetres on */
function lookAhead(a, out) {
  out.copy(a.fwd); const P = a.path; if (!(a.drive > 0) && P && P.length > 6 && a.pi < P.length / 3 - 1) {
    let i = a.pi, n = P.length / 3 - 1, L = 0; tA.copy(a.p); while (i < n && L < 3.6) { const j = i * 3, k = Math.hypot(P[j] - tA.x, P[j + 1] - tA.y, P[j + 2] - tA.z); L += k; tA.set(P[j], P[j + 1], P[j + 2]); i++; }
    tA.sub(a.p); const l = tA.length(); if (l > 1) { tA.multiplyScalar(1 / l); const w = clamp(0.5 + 0.7 * tA.dot(a.fwd)) * 1.1; out.addScaledVector(tA, w).normalize(); }
  }
  if (a.role === 'queen' && !(a.drive > 0)) out.applyAxisAngle(a.up, -0.55 + 0.12 * Math.sin(T * 0.21)); // toward her eggs and daughters, not the wall
  // stay level with the ground she stands on: never stare into it
  const v = out.dot(a.up); if (v < -0.12) out.addScaledVector(a.up, -0.12 - v).normalize(); return out;
}
function own(a) { for (const b of sim.ants) b.own = b === a; U.uClear.value = a ? 0.75 : 0; }
function rideReset(a) { ride.a = a; ride.init = false; ride.yaw = ride.pitch = ride.w = 0; ride.load = a.item ? 0.15 : 0; ride.side = a.item === 'leaf' ? 1 : 0; }
function rideCam(a, dt, back) {
  ants.headAnchor(a, M); t1.setFromMatrixPosition(M); const L = a.size;
  // orientation: body frame smoothed, plus the viewer's look
  lookAhead(a, ride.ahead, dt); tA.copy(a.up).lerp(WUP, 0.65 * sstep(0.25, 0.75, a.up.y)).normalize(); QT.setFromRotationMatrix(M.lookAt(ORIGIN, ride.ahead, tA)); // camera looks along +ahead; like a real ant she keeps her head nearly level on a slope
  t1.addScaledVector(a.fwd, a.v / 11); // cancels the lag of the smoothing below
  if (!ride.init) { ride.q.copy(QT); ride.pos.copy(t1); }
  { // ants spin on the spot in a blink; the head we ride in turns no faster than a person can bear
    const lag = ride.q.angleTo(QT), want = Math.min(lag * (1 - Math.exp(-dt * (2.6 + (a.driven ? 3 : 0) + 5 * Math.max(0, lag - 0.25)))) / Math.max(dt, 1e-4), a.driven ? 2.4 : 1.6); ride.w = lerp(ride.w || 0, want, 1 - Math.exp(-dt * 7)); if (lag > 1e-5) ride.q.slerp(QT, Math.min(1, ride.w * dt / lag)); } ride.side = damp(ride.side || 0, a.item === 'leaf' ? 1 : 0, 2, dt); ride.pos.lerp(t1, 1 - Math.exp(-dt * 11)); ride.init = true;
  const f = t2.set(0, 0, -1).applyQuaternion(ride.q), u = t3.set(0, 1, 0).applyQuaternion(ride.q);
  const look = new THREE.Quaternion().setFromAxisAngle(u, ride.yaw).multiply(new THREE.Quaternion().setFromAxisAngle(t1.crossVectors(f, u).normalize(), ride.pitch - 0.02 - back * 0.16));
  f.applyQuaternion(look); u.applyQuaternion(look);
  ride.load = damp(ride.load || 0, a.item ? 0.15 : 0, 2.5, dt); back = Math.max(back, ride.load); const bk = back * 2.3 * L, hgt = (0.10 + back * 0.55) * L;
  C.pos.copy(ride.pos).addScaledVector(f, -bk).addScaledVector(a.fwd, 0.10 * L * (1 - Math.min(1, back * 6))).addScaledVector(u, hgt).addScaledVector(tA.crossVectors(f, u).normalize(), 0.24 * L * ride.side);
  for (let i = 0; i < 4; i++) { const d = World.field(C.pos.x, C.pos.y, C.pos.z), m = 0.10 + 0.05 * back; if (d > m) break; World.normalAt(C.pos.x, C.pos.y, C.pos.z, t1); C.pos.addScaledVector(t1, m - d); }
  C.at.copy(C.pos).addScaledVector(f, 1); C.up.copy(u); C.fov = aspect() < 1 ? 92 : 78; C.focus = Math.max(1.3, 1.3 * L + bk); C.ap = state.compound ? 0 : 0.016; C.blur = 12; C.antCam = true;
}
function lampOn(on, dt) { state.lamp = damp(state.lamp || 0, on ? 1 : 0, 6, dt); }
function antUpdate(dt) {
  const a = ride.a; if (!a) return;
  if (ride.enter > 0) { // fly in through the glass, then the soil closes
    ride.enter -= dt; const k = ease(1 - ride.enter / 1.5); C.up.set(0, 1, 0); t1.copy(a.p); t1.z += 2.4; C.pos.lerpVectors(ride.from, t1, k); C.at.lerpVectors(ride.fromAt, a.p, Math.min(1, k * 1.4)); C.fov = lerp(ride.fromFov, 48, k); C.focus = C.pos.distanceTo(a.p); C.ap = 0.4; C.blur = 22; post.params.pov = k; state.fade = sstep(0.72, 0.98, k);
    if (ride.enter <= 0) { setClosed(1); rideReset(a); ride.cur = 0.45; state.fade = 0; state.fadeIn = 1; state.lamp = 1; } return;
  }
  const kx = (ride.keys.right ? 1 : 0) - (ride.keys.left ? 1 : 0) + ride.joy.x, ky = (ride.keys.up ? 1 : 0) + Math.max(0, ride.joy.y), halt = ride.keys.down || ride.joy.y < -0.3; // back = stand still and look about
  if (!state.paused && (halt || Math.abs(kx) > 0.08 || ky > 0.08)) { a.driven = true; sim.drive(a, clamp(kx, -1, 1), halt ? 0 : clamp(ky, 0, 1), dt, true); if (!halt) { ride.yaw = damp(ride.yaw, 0, 2, dt); ride.pitch = damp(ride.pitch, 0, 2, dt); } }
  if (ride.drag && a.drive > 0) a.drive = Math.max(a.drive, 4); // still looking around: she waits
  ride.cur = damp(ride.cur, state.compound ? 0 : ride.back, 1.5, dt); // each ride starts just behind her and slides forward into her head
  if (!ride.drag) { ride.yaw = damp(ride.yaw, 0, 0.12, dt); }
  rideCam(a, dt, ride.cur < 0.004 ? 0 : ride.cur); post.params.pov = 1; lampOn(true, dt);
  ui.subject({ name: NAMES[a.role], role: a.role, detail: sim.describe(a), size: `${(a.size * 10).toFixed(a.size < 0.6 ? 1 : 0)} mm long` });
}
const NAMES = { forager: 'Forager', gardener: 'Gardener', nurse: 'Nurse', digger: 'Digger', waste: 'Refuse worker', soldier: 'Soldier', queen: 'Queen', attendant: 'Queen’s attendant' };
function enterAnt(a) {
  a = a || state.sel || pickAnt(x => x.role === 'forager' && x.item && x.p.y < 0 && visible(x)) || sim.ants[0]; const was = state.mode === 'ant';
  if (ride.a && ride.a !== a) sim.release(ride.a); if (!was) setMode('ant', true); state.sel = a;
  if (was || state.closed || still) { state.fadeIn = 1; setClosed(1); rideReset(a); ride.cur = 0.45; ride.enter = 0; } else { ride.a = a; ride.from = C.pos.clone(); ride.fromAt = C.at.clone(); ride.fromFov = C.fov; ride.enter = 1.5; }
}

/* ================= explore ================= */
const ex = { x: 0, y: -9.5, d: 60, yaw: 0, pitch: 0, tx: 0, ty: -9.5, td: 60, tyaw: 0, tpitch: 0, follow: null, hid: 0, was: 0 };
const barK = () => clamp((ui.barHeight || 0) / Math.max(1, innerHeight), 0, 0.4); // share of the screen under the controls
const barOff = d => barK() * d * Math.tan(baseFov() * Math.PI / 360) * sstep(18, 46, d); // the picture is centred on what the controls leave free
const maxD = () => Math.min(74, fit(58, 34 / (1 - barK()), baseFov()));
function exploreUpdate(dt) {
  if (ex.follow) { const a = ex.follow, v = visible(a); ex.tx = a.p.x; ex.ty = a.p.y;
    if (v) { ex.hid = Math.min(0, ex.hid) - dt; if (ex.was && ex.hid < -0.5) { ex.td = ex.was; ex.was = 0; } } else { ex.hid = Math.max(0, ex.hid) + dt; if (ex.hid > 0.7 && !ex.was) { ex.was = ex.td; ex.td = Math.max(ex.td, 22); } } // she has gone behind the soil: step back until she comes out
    ui.subject({ name: NAMES[a.role], role: a.role, detail: sim.describe(a), size: `${(a.size * 10).toFixed(a.size < 0.6 ? 1 : 0)} mm long` }); } else ex.hid = ex.was = 0;
  ex.td = clamp(ex.td, 4.2, maxD()); { const hh = ex.td * Math.tan(baseFov() * Math.PI / 360), hw = hh * aspect(), lx = Math.max(6, 47 - hw); ex.tx = clamp(ex.tx, -Math.min(30, lx), Math.min(32, lx)); ex.ty = clamp(ex.ty, Math.min(-9.5, Math.max(-26, -45 + hh)), 5); } ex.tpitch = Math.min(ex.tpitch, lerp(0.5, 0.08, sstep(-12, -22, ex.ty) * sstep(14, 30, ex.td))); const k = ex.slow > 0 ? 1.7 : 5.5, kf = k * (ex.follow ? kS() : 1); ex.slow = Math.max(0, (ex.slow || 0) - dt);
  ex.x = damp(ex.x, ex.tx, kf, dt); ex.y = damp(ex.y, ex.ty, kf, dt); ex.d = damp(ex.d, ex.td, k, dt); ex.yaw = damp(ex.yaw, ex.tyaw, k, dt); ex.pitch = damp(ex.pitch, ex.tpitch, k, dt);
  const z0 = ex.follow ? ex.follow.p.z : lerp(-0.8, 0, sstep(8, 30, ex.d)); const y = ex.y - barOff(ex.d); C.at.set(ex.x, y, z0); C.fov = baseFov(); C.up.set(0, 1, 0);
  C.pos.set(ex.x + Math.sin(ex.yaw) * Math.cos(ex.pitch) * ex.d, y + Math.sin(ex.pitch) * ex.d, z0 + Math.cos(ex.yaw) * Math.cos(ex.pitch) * ex.d); C.pos.z = Math.max(C.pos.z, 0.8);
  C.focus = C.pos.distanceTo(C.at) - (ex.follow ? ex.follow.size * 0.3 : 0); C.ap = lerp(ex.d * 0.045, ex.d * 0.042, sstep(6, 45, ex.d)); C.blur = 20; post.params.pov = 0; lampOn(false, dt);
}
const LABELS = [['Entrance', -3, 1.9], ['Nursery', -13.2, -4.4], ['Fungus garden', 9.4, -4.5], ['Royal chamber', -3.8, -11.0], ['Fungus garden', -17.8, -13.6], ['Fungus garden', 15.4, -13.3], ['Refuse chamber', 6.4, -19.6], ['Second entrance', 19.2, 1.4], ['New dig', 20.7, -14.3], ['New dig', -21.4, -20.4]];
const labelArr = [...LABELS.map((l, i) => ({ id: i, x: 0, y: 0, text: l[0], visible: false })), { id: 'follow', x: 0, y: 0, text: 'Behind the soil', visible: false }];
function labels() {
  const on = state.mode === 'explore' && state.labels && ex.d > 17 && !ex.follow;
  for (let i = 0; i < LABELS.length; i++) { const L = labelArr[i]; t1.set(LABELS[i][1], LABELS[i][2], 0).project(cam); L.x = (t1.x * 0.5 + 0.5) * innerWidth; L.y = (0.5 - t1.y * 0.5) * innerHeight; L.visible = on && t1.z < 1 && Math.abs(t1.x) < 0.96 && Math.abs(t1.y) < 0.9; }
  { const L = labelArr[LABELS.length]; L.visible = !!ex.follow && ex.hid > 0.7; if (L.visible) { t1.copy(ex.follow.p).project(cam); L.x = (t1.x * 0.5 + 0.5) * innerWidth; L.y = (0.5 - t1.y * 0.5) * innerHeight; } }
  ui.setLabels(labelArr);
}

/* ================= modes & input ================= */
function setMode(m, viaAnt) {
  if (m === state.mode && !viaAnt) return; const old = state.mode; state.mode = m; ui.setMode(m); ui.caption(null); ui.subject(null); C.antCam = false; post.params.letterbox = 0; ex.follow = null; state.fade = 0; ui.setChamber(null);
  if (old === 'ant' && ride.a) sim.release(ride.a);
  if (m === 'film') { startShot(film.i < 0 ? 0 : film.i); if (state.paused) film.t = 0.55; }
  if (m === 'explore') { setClosed(0); C.up.set(0, 1, 0); if (old === 'ant' && ride.a) { ex.x = ex.tx = ride.a.p.x; ex.y = ex.ty = ride.a.p.y; ex.d = 6; ex.td = 16; ex.follow = ride.a; state.fadeIn = 1; } else { ex.x = clamp(C.at.x, -28, 28); ex.y = clamp(C.at.y, -24, 4); ex.d = clamp(C.pos.z, 6, maxD()); ex.tx = 0; ex.ty = -9.5; ex.td = maxD(); ex.slow = 2.6; ex.yaw = ex.pitch = ex.tyaw = ex.tpitch = 0; if (!state.told) { state.told = true; ui.hint(coarse ? 'Tap an ant to follow her. Pinch to move closer.' : 'Click an ant to follow her. Scroll to move closer.', 8); } } audio.setMusic && audio.setMusic(0.4); }
  if (m === 'ant') { audio.setMusic && audio.setMusic(0.15); if (!viaAnt) enterAnt(); }
}
const ROLE = { forager: a => a.role === 'forager' && a.p.y < 0.5, gardener: a => a.role === 'gardener', nurse: a => a.role === 'nurse', digger: a => a.role === 'digger', soldier: a => a.role === 'soldier', queen: a => a.role === 'queen' };
const SPOT = { gardenA: [9.4, -7.8, 14], gardenB: [-17.8, -16.6, 14], gardenC: [15.4, -16, 14], digE: [20, -13.2, 14], digW: [-19.6, -21.2, 14], entrance: [-3, -1.6, 13], nursery: [-13.2, -7.2, 13], royal: [-3.8, -14.4, 14], garden: [9.4, -7.8, 14], gardens: [9.4, -7.8, 14], refuse: [6.4, -22, 13], midden: [6.4, -22, 13], dig: [20, -13.2, 14] };
const handlers = {
  onMode: m => m === 'ant' ? (state.mode !== 'ant' && enterAnt(ex.follow)) : setMode(m), onMute: b => { audio.setMuted(b ?? !audio.muted); ui.setMuted(audio.muted); }, onPause: b => { state.paused = b ?? !state.paused; ui.setPaused(state.paused); awake(!state.paused); },
  onCompound: b => { state.compound = b ?? !state.compound; ui.setCompound(state.compound); }, onSpeed: x => { state.speed = x; ui.setSpeed(x); }, onNextAnt: () => { if (state.mode !== 'ant' || !ride.a) return; const r = ride.a.role === 'queen' ? 'attendant' : ride.a.role, f = ROLE[r] || (a => a.role === r); enterAnt(pickAnt(a => f(a) && a !== ride.a) || pickAnt(a => a !== ride.a)); }, onBehind: b => { ride.back = b ? 0.3 : 0; ui.setBehind(b); if (state.compound && b) { state.compound = false; ui.setCompound(false); } },
  onRole: r => { state.role = r; const f = ROLE[r]; if (f && state.mode === 'ant') enterAnt(pickAnt(a => f(a) && (r === 'queen' || visible(a))) || pickAnt(f)); }, onAntControl: v => { ride.joy.x = v.x; ride.joy.y = v.y; },
  onChamber: (id, wid) => { if (id === 'all') { if (state.mode !== 'explore') setMode('explore'); ex.follow = null; ui.subject(null); ex.tx = 0; ex.ty = -9.5; ex.td = maxD(); ex.tyaw = ex.tpitch = 0; return; } const s = SPOT[wid] || SPOT[id]; if (!s) return; if (state.mode !== 'explore') setMode('explore'); ex.slow = 0; ex.follow = null; ui.subject(null); ex.tx = s[0]; ex.ty = s[1]; ex.td = Math.max(s[2] * 30 / baseFov(), fit(13, 9, baseFov())); ex.tyaw = ex.tpitch = 0; }, onLabels: b => { state.labels = b ?? !state.labels; },
};
function pickAt(x, y) { let b = null, bd = 34; for (const a of sim.ants) { if (a.p.y < groundH(a.p.x, 0) - 0.2 && !visible(a)) continue; t1.copy(a.p).project(cam); if (t1.z > 1) continue; const d = Math.hypot((t1.x * 0.5 + 0.5) * innerWidth - x, (0.5 - t1.y * 0.5) * innerHeight - y); if (d < bd) { bd = d; b = a; } } return b; }
/** zoom so that the point under the cursor, or between two fingers, stays where it is */
function zoomAt(f, x, y) { const k = 2 * ex.td * Math.tan(C.fov * Math.PI / 360) / innerHeight, nd = clamp(ex.td * f, 4.2, maxD()), r = 1 - nd / ex.td; if (!ex.follow) { ex.tx += (x - innerWidth / 2) * k * r; ex.ty -= (y - innerHeight / 2) * k * r + barOff(ex.td) - barOff(nd); } ex.td = nd; ex.was = 0; ex.slow = 0; }
function setBack(v) { ride.back = clamp(v, 0, 1); ui.setBehind(ride.back > 0.12); }
let wl = null; const awake = async on => { try { if (!on) { wl && wl.release(); wl = null; } else if (state.began && !wl && navigator.wakeLock) { wl = await navigator.wakeLock.request('screen'); wl.addEventListener('release', () => { wl = null; }); } } catch { } }; // a three-minute film needs no touches: keep the phone from locking
function inputs() {
  const P = new Map(); let moved = 0, pinch = 0;
  canvas.addEventListener('pointerdown', e => { canvas.setPointerCapture(e.pointerId); P.set(e.pointerId, { x: e.clientX, y: e.clientY, b: e.button }); moved = 0; pinch = 0; ride.drag = true; });
  canvas.addEventListener('pointermove', e => {
    state.idle = 0; const p = P.get(e.pointerId); if (!p) return; const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY; moved += Math.abs(dx) + Math.abs(dy);
    if (state.mode === 'ant' && P.size === 2) { const [a, b] = [...P.values()], d = Math.hypot(a.x - b.x, a.y - b.y); if (pinch) setBack(ride.back + (pinch - d) * 0.003); pinch = d; return; }
    if (state.mode === 'ant') { ride.yaw = clamp(ride.yaw - dx * 0.0045, -2.9, 2.9); ride.pitch = clamp(ride.pitch - dy * 0.0035, -0.9, 1.1); return; }
    if (state.mode === 'film') return;
    ex.slow = 0;
    if (P.size === 2) { const [a, b] = [...P.values()], d = Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)); if (pinch) zoomAt(pinch / d, (a.x + b.x) / 2, (a.y + b.y) / 2); pinch = d; if (ex.follow) return; }
    if (P.size === 1 && (p.b === 2 || e.shiftKey || e.ctrlKey)) { ex.tyaw = clamp(ex.tyaw - dx * 0.004, -0.75, 0.75); ex.tpitch = clamp(ex.tpitch + dy * 0.003, -0.4, 0.5); return; }
    const k = 2 * ex.d * Math.tan(C.fov * Math.PI / 360) / innerHeight / P.size; if (moved > 6) { ui.setChamber(null); if (ex.follow) { ex.follow = null; ui.subject(null); } ex.tx -= dx * k; ex.ty += dy * k; }
  });
  const up = e => { const p = P.get(e.pointerId); if (!p) return; P.delete(e.pointerId); pinch = 0; if (!P.size) ride.drag = false; if (moved < 7 && state.mode === 'explore' && p.b !== 2) { const a = pickAt(e.clientX, e.clientY); ex.follow = a; ex.hid = ex.was = 0; ex.slow = 0; state.sel = a; ui.setChamber(null); if (a) ex.td = Math.min(ex.td, clamp(a.size * 10, 6, 14)); else ui.subject(null); } };
  canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up); canvas.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('wheel', e => { e.preventDefault(); state.idle = 0; const d = clamp(e.deltaY * (e.deltaMode ? 16 : 1), -120, 120); if (state.mode === 'ant') setBack(ride.back + d * 0.0012); else if (state.mode === 'explore') zoomAt(Math.exp(d * 0.0016), e.clientX, e.clientY); }, { passive: false });
  const K = { KeyW: 'up', ArrowUp: 'up', KeyS: 'down', ArrowDown: 'down', KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right' };
  addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey || !state.began) return; state.idle = 0; const d = K[e.code]; if (state.mode === 'ant' && d) { ride.keys[d] = true; e.preventDefault(); }
    if (state.mode === 'explore') { const z = /^(Equal|NumpadAdd)$/.test(e.code) || e.key === '+' ? 0.85 : /^(Minus|NumpadSubtract)$/.test(e.code) || e.key === '-' ? 1 / 0.85 : 0; if (z) zoomAt(z, innerWidth / 2, innerHeight / 2); else if (d) { const s = ex.td * 0.07; if (ex.follow) { ex.follow = null; ui.subject(null); } ui.setChamber(null); ex.slow = 0; ex.tx += d === 'right' ? s : d === 'left' ? -s : 0; ex.ty += d === 'up' ? s : d === 'down' ? -s : 0; e.preventDefault(); } }
  }); addEventListener('keyup', e => { if (K[e.code]) ride.keys[K[e.code]] = false; }); addEventListener('blur', () => { ride.keys = {}; });
  addEventListener('pointermove', () => { state.idle = 0; }); addEventListener('pointerdown', () => { state.idle = 0; });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) awake(!state.paused); });
}

/* ================= frame ================= */
let dpr = 1; const focusC = new V();
function resize() { const w = innerWidth, h = innerHeight; renderer.setPixelRatio(1); renderer.setSize(Math.max(1, w * dpr) | 0, Math.max(1, h * dpr) | 0, false); post.setSize(w, h, dpr); cam.aspect = w / Math.max(1, h); }
let win = [], wt = 0, best = 1e3, calm = 0, top = 9, down = null, lock = false, safe = 0, good = 0, retry = 40;
/** hold the frame rate by trading resolution. Called before drawing, since a resize clears the canvas. If two steps down bring nothing (a 30 Hz phone in low-power mode, a slow processor) the sharpness is given back */
function adapt(ms) {
  if (TEST || document.hidden) return; if (ms > 400) { win = []; wt = 0; return; } win.push(ms); wt += ms; if (wt < 700 || win.length < 5) return;
  const m = win.sort((a, b) => a - b)[win.length >> 1], cap = Math.min(devicePixelRatio || 1, quality >= 2 ? 2 : 1.6, top); win = []; wt = 0; best = Math.min(best, m); let n = dpr;
  if (m > 22 && !lock) { calm = 0; if (down && down.n >= 2 && m > down.m * 0.85) { n = down.dpr; lock = true; } else if (safe) { n = top = safe; safe = 0; } else { down = down || { dpr, m, n: 0 }; down.n++; top = Math.min(top, dpr * 0.95); n = Math.max(0.55, dpr * clamp(Math.sqrt(16 / m), 0.6, 0.9)); } }
  else if (m <= 22) { down = null; if (++good > retry && top < 9) { top *= 1.12; good = 0; retry *= 2; } // now and then, more and more rarely, see whether the load has eased
    if (++calm >= 4 && m < best * 1.1 && dpr < cap) { safe = dpr; n = Math.min(cap, dpr * 1.1); calm = 0; } }
  if (Math.abs(n - dpr) > 0.02) { dpr = n; resize(); }
}
let T = 0;
function frame(dt) {
  const sdt = state.paused ? 0 : dt; T += sdt; U.uTime.value = T;
  const riding = state.mode === 'ant' || state.mode === 'film' && film.i >= 0 && SHOTS[film.i].ant; // through her eyes time runs at its own pace
  state.pace = riding ? 1 : state.mode === 'film' && film.i >= 0 && SHOTS[film.i].walk ? Math.min(4, state.speed) : state.speed; // walking beside one ant, 12× would only be a blur
  sim.vip = C.antCam && (state.mode === 'ant' || state.mode === 'film' && SHOTS[film.i].ant) ? ride.a : null; if (sdt) { sim.update(sdt, state.pace); World.flushCarves(1); } sim.pose(C.at, clamp(C.pos.distanceTo(C.at) * 0.9, 4, 16));
  if (state.mode !== 'ant') { state.fade = 0; if (!C.keepUp) C.up.set(0, 1, 0); }
  if (state.mode === 'film') filmUpdate(sdt); else if (state.mode === 'explore') exploreUpdate(dt); else antUpdate(dt);
  state.fadeIn = Math.max(0, (state.fadeIn || 0) - dt * 1.6);
  const isAnt = C.antCam && (state.mode === 'ant' && ride.enter <= 0 || state.mode === 'film' && SHOTS[film.i].ant);
  { const o = isAnt ? ride.a : null; if (o !== ride.own) { ride.own = o; own(o); } }
  glass.uniforms.uGain.value = 1; glass.fade = 1 - sstep(17, 11, C.pos.distanceTo(C.at)) * sstep(-1.2, 0.2, C.at.y);
  cam.position.copy(C.pos); cam.up.copy(isAnt ? C.up : t1.set(0, 1, 0)); cam.lookAt(C.at); cam.fov = C.fov; cam.near = isAnt ? 0.02 : C.pos.z > 14 ? 1 : 0.12; cam.far = 260; cam.updateProjectionMatrix(); cam.updateMatrixWorld();
  const under = C.pos.y < groundH(C.pos.x, C.pos.z) - 0.6 && C.pos.z < 5.5 && state.closed;
  // shadows follow the framing so macro shots stay crisp
  const dist = C.pos.distanceTo(C.at), r = isAnt ? 9 : clamp(dist * Math.tan(C.fov * Math.PI / 360) * Math.max(1, aspect()) * 1.18 + 2.5, 5, 36); focusC.copy(C.at); if (isAnt) focusC.copy(C.pos); const tx = 2 * r / key.shadow.mapSize.x; focusC.set(Math.round(focusC.x / tx) * tx, Math.round(focusC.y / tx) * tx, isAnt ? focusC.z : -1.5); key.userData.focus(focusC, r); renderer.shadowMap.needsUpdate = !under;
  key.shadow.radius = state.closed ? 3 : Math.max(2, lerp(16, 5, sstep(12, 42, dist)) * key.shadow.mapSize.x / 4096); // the open section is lit through a big diffuser, as a film crew would
  key.shadow.intensity = state.mode === 'film' && SHOTS[film.i].soft || 1; // and holds a reflector into the narrow places
  // nothing of the forest floor is in sight from deep in the section
  surface.group.visible = !!state.closed || C.pos.y + C.pos.z * Math.tan(Math.atan2(C.at.y - C.pos.y, Math.hypot(C.at.x - C.pos.x, C.at.z - C.pos.z)) + C.fov * Math.PI / 360) > -2;
  t2.subVectors(C.at, C.pos).normalize(); lamp.position.copy(C.pos).addScaledVector(t1.copy(C.up), 0.34).addScaledVector(t2, -0.1).addScaledVector(t3.crossVectors(t2, C.up).normalize(), -0.34); const [, sky] = World.lightAt(C.pos.x, C.pos.y, C.pos.z); lamp.intensity = (isAnt ? 1 : 0) * (state.lamp || 0) * 4.0 * Math.pow(clamp(ride.a ? ride.a.size : 1, 0.7, 2.8), 0.9) * (1 - 0.95 * (C.pos.y > groundH(C.pos.x, C.pos.z) - 0.4 ? 1 : clamp(sky))) * (state.mode === 'film' ? 0.84 : 1);
  { const f = state.mode === 'film' && SHOTS[film.i].fill; if (f) { lamp.position.set(C.at.x - 1.2, C.at.y + 1.6, 1.6); lamp.intensity = f; } } // a small light held against the glass
  ants.update(cam, { height: innerHeight * dpr }); surface.update(T, sdt, cam); interior.update(T, sdt); glass.update(T, cam);
  const p = post.params; { const e = isAnt && under ? 1 : 0; p.white = damp(p.white, lerp(0.81, 0.56, e), 1.6, dt); p.black = damp(p.black, lerp(0.055, 0.02, e), 1.6, dt); } /* the iris opens underground */ p.focus = Math.max(0.2, C.focus); p.aperture = C.ap; p.maxBlur = C.blur; p.fade = Math.max(state.mode === 'film' ? film.fade : 0, state.fade || 0, state.fadeIn || 0, state.began ? 0 : 0); p.compound = damp(p.compound, state.compound && isAnt ? 1 : 0, 5, dt);
  post.render(scene, cam, T);
  if (state.mode === 'explore') { labels(); ui.scale(innerHeight / (2 * C.pos.z * Math.tan(C.fov * Math.PI / 360))); } else if (labelArr[0].on !== false) { ui.setLabels([]); ui.scale(0); }
  if (isAnt) ride.under = under; const ug = state.closed ? (under || C.pos.y < -0.3 ? 1 : 0.05) : clamp(sstep(3, -5, C.at.y) * 0.8 * sstep(60, 14, C.pos.z)); audio.update({ underground: ug, ant: isAnt ? 1 : clamp(1 - dist / 24), digging: sim.ants.some(a => a.digging && a.p.distanceTo(C.at) < 6) ? 1 : 0, near: clamp(1 - dist / 12), dt });
  state.idle += dt; ui.hideForIdle(state.idle > 3.5 && state.began && state.mode !== 'explore');
}
async function boot() {
  ui = createUI(root, handlers); audio = createAudio(); if (TEST) { const f = ui.loading, t0 = performance.now(); ui.loading = (a, l) => { console.log('stage', a.toFixed(2), l, Math.round(performance.now() - t0)); return f(a, l); }; } ui.loading(0.01, 'Finding the nest');
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance', preserveDrawingBuffer: TEST }); if (!gl) throw new Error('This film needs WebGL 2, which this browser or device does not offer.');
  renderer = new THREE.WebGLRenderer({ canvas, context: gl }); canvas.addEventListener('webglcontextrestored', () => location.reload()); /* every texture was painted on the GPU, so start afresh */
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap; renderer.shadowMap.autoUpdate = false; renderer.toneMapping = THREE.NoToneMapping;
  scene = new THREE.Scene(); cam = new THREE.PerspectiveCamera(30, aspect(), 0.1, 260); scene.add(cam);
  key = new THREE.DirectionalLight(new THREE.Color(1.0, 0.89, 0.72), 4.6); key.castShadow = true; const sm = [1024, 2048, 4096, 4096][quality]; key.shadow.mapSize.set(sm, sm); key.shadow.bias = -0.0005; key.shadow.normalBias = 0.018; key.shadow.radius = 2; scene.add(key, key.target);
  const dir = new V(-0.42, 0.62, 0.66).normalize(); key.userData.focus = (c, r) => { key.target.position.copy(c); key.position.copy(c).addScaledVector(dir, 60); const s = key.shadow.camera; s.left = s.bottom = -r; s.right = s.top = r; s.near = 8; s.far = 120; s.updateProjectionMatrix(); key.target.updateMatrixWorld(); key.updateMatrixWorld(); };
  lamp = new THREE.PointLight(new THREE.Color(1.0, 0.91, 0.80), 0, 26, 1.35); scene.add(lamp); scene.environment = makeEnv(renderer); scene.environmentIntensity = 0.6;
  world = await World.buildWorld(renderer, { quality, onProgress: (f, l) => ui.loading(f * 0.6, l) }); scene.add(world.group); const tick = () => new Promise(r => setTimeout(r, 0));
  ui.loading(0.62, 'Planting the forest'); await tick(); surface = await createSurface(renderer, { quality }); scene.add(surface.group, surface.frontGroup);
  ui.loading(0.76, 'Growing the fungus'); await tick(); interior = await createInterior(renderer, { quality }); scene.add(interior.group);
  ui.loading(0.88, 'Waking the ants'); await tick(); ants = await createAnts(renderer, { max: 300, quality }); scene.add(ants.group); glass = createGlass(renderer, { quality }); scene.add(glass.group);
    addDapple(world.soilMat); audio.prepare && audio.prepare(); sim = createSim({ ants, items: interior.items, interior, surface, count: [0.5, 0.75, 1, 1][quality] }); post = createPost(renderer, { quality });
  dpr = Q.has('dpr') ? +Q.get('dpr') : Math.min(devicePixelRatio || 1, quality >= 2 ? 1.5 : 1.25); resize(); addEventListener('resize', resize); inputs(); setClosed(0); ui.setMode('film'); film.i = -1;
  ui.loading(0.96, 'Letting your eyes adjust'); await tick(); for (let i = 0; i < 40; i++) sim.update(0.1, 1); // compile for the target the film is really drawn into, then run the open and the closed section once, so nothing hitches later
  { const hdr = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType }); renderer.setRenderTarget(hdr); const warm = renderer.compileAsync(scene, cam); renderer.setRenderTarget(null); await warm.catch(() => { }); hdr.dispose(); }
  ui.loading(0.98, 'Letting your eyes adjust'); await tick(); startShot(SHOTS.length - 1); frame(0.016); await tick(); startShot(0); frame(0.016); await tick(); ui.loading(1, 'Ready');
  const begin = () => { if (state.began) return; state.began = true; state.idle = 0; try { audio.start(); } catch { } awake(true); startShot(0); };
  ui.ready(begin); if (TEST) { state.began = true; expose(); window.ready = true; return; }
  let last = performance.now(); const loop = now => { requestAnimationFrame(loop); const ms = now - last; last = now; if (document.hidden) return; if (state.began) adapt(ms); frame(clamp(ms / 1000, 0.001, 0.1)); }; requestAnimationFrame(loop);
}
function expose() {
  Object.assign(window, { S: { state, C, ex, ride, film, SHOTS, U, World, THREE, get sim() { return sim; }, ants, surface, interior, post, glass, ui, audio, handlers, setMode, enterAnt, setClosed, startShot, frame, scene, cam, renderer, key, lamp, dbgCam: null } });
  /** shot({mode, shot, t, step, run, js, ui}) — advance the film deterministically and render */
  window.shot = o => {
    if (o.mode === 'film') { state.mode = 'film'; ui.setMode('film'); ui.subject(null); startShot(o.shot || 0); } else if (o.mode === 'explore') { if (state.mode !== 'explore') setMode('explore'); Object.assign(ex, { follow: null, yaw: 0, tyaw: 0, pitch: 0, tpitch: 0 }, o.ex || {}); ex.x = ex.tx = o.x ?? 0; ex.y = ex.ty = o.y ?? -9.5; ex.d = ex.td = o.d ?? maxD(); }
    else if (o.mode === 'ant') { const f = ROLE[o.role || 'forager']; const a = sim.ants.filter(f).filter(visible)[o.n || 0] || sim.ants[0]; state.mode = 'ant'; ui.setMode('ant'); setClosed(1); rideReset(a); ride.enter = 0; state.lamp = 1; if (o.back !== undefined) ride.back = ride.cur = o.back; }
    if (o.js) (0, eval)(o.js); const real = post.render; post.render = () => { }; let t = 0; const st = 1 / 20; while (t < (o.t || 0)) { frame(st); t += st; } post.render = real; state.fadeIn = 0; if (state.mode === 'film') film.t = Math.max(film.t, 0.6); renderer.info.autoReset = false; renderer.info.reset(); const t0 = performance.now(); frame(0.001); renderer.getContext().finish(); renderer.info.autoReset = true;
    return { ms: performance.now() - t0 | 0, tri: renderer.info.render.triangles, calls: renderer.info.render.calls, cam: C.pos.toArray().map(v => +v.toFixed(2)) };
  };
}
boot().catch(e => { console.error(e.stack || e); window.ready = 'error'; ui && ui.fail(e.message || String(e)); });
