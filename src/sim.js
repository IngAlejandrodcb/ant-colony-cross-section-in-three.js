// sim.js — the colony: every ant is an agent that walks on the real surface of the nest and has a job.
import * as THREE from 'three';
import { U, rng, clamp, lerp, noise3, groundH, ENTRANCES } from './core.js';
import { field, soilField, normalAt, CHAMBERS, DIGS, advanceDig, carve } from './world.js';
import { nav } from './nav.js';

const V = THREE.Vector3, UP = new V(0, 1, 0), sstep = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const MINIM = 0, MEDIA = 1, MAJOR = 2, QUEEN = 3;
const GLASS_Z = -0.32;
const _a = new V(), _b = new V(), _c = new V(), _d = new V(), _n = new V(), _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new V();
const ch = id => CHAMBERS.find(c => c.id === id);

/* ---------- navigation ---------- */
const E1 = ENTRANCES[0], E2 = ENTRANCES[1], onG = (x, z) => new V(x, groundH(x, z), z);
const J1 = [-2, -4.6, -0.55];
export const PLACE = { ent: onG(E1.x + 1.7, -1.1), ent2: onG(E2.x + 0.9, -1.15), dumpW: onG(-7.6, -2.0), dumpE: onG(22.0, -1.6), j1: new V(...J1) };
/** surface polylines of the foraging trail, from each hole to the cut plant */
function buildNav(trail, queenSpot, gardens) {
  const nearHole = (x, z) => (Math.abs(x + 3) < 7.5 && z > -4.2) || (Math.abs(x - 19.2) < 5 && z > -4.2);
  nav.init({
    keep: (x, y, z) => y < -1.0 || soilField(x, y - 0.4, z) > 0 || nearHole(x, z) && y < 3,
    cost: (x, y, z) => { const d = queenSpot ? Math.hypot((x - queenSpot.x) * 0.75, y - queenSpot.y, z - queenSpot.z) : 9; return d < 1.5 ? 7 : 0; },
  });
  const nodesNear = (p, r) => { let l = nav.collect((x, y, z) => (x - p.x) ** 2 + (y - p.y) ** 2 + (z - p.z) ** 2 < r * r); if (!l.length) { const n = nav.nearest(p.x, p.y, p.z, 5); if (n >= 0) l = [n]; } return l; };
  nav.dest('ent', nodesNear(PLACE.ent, 0.7), 'out'); nav.dest('ent2', nodesNear(PLACE.ent2, 0.7), 'out');
  nav.dest('dumpW', nodesNear(PLACE.dumpW, 0.9), 'out', 1); nav.dest('dumpE', nodesNear(PLACE.dumpE, 0.9), 'out', 1); nav.dest('j1', nodesNear(PLACE.j1, 1.3), 'in', 1);
  for (const c of CHAMBERS) {
    const g = gardens.find(g => (g.chamber.id || g.chamber) === c.id); let src;
    if (g) { const set = new Set(); for (const t of g.top) { const n = nav.nearest(t.x, t.y, t.z); if (nav.roomy(n) && t.distanceTo(queenSpot) > 2.4) set.add(n); } src = [...set]; }
    else src = nav.collect((x, y, z, nx, ny) => ny > 0.45 && ((x - c.c[0]) / c.r[0]) ** 2 + ((y - c.c[1]) / c.r[1]) ** 2 + ((z - c.c[2]) / c.r[2]) ** 2 < 0.8);
    nav.dest(c.id, src, 'in');
  }
  for (const D of DIGS) nav.dest(D.id, digNodes(D), 'in', 1);
  const lead = (P, first) => { const l = []; for (let i = 0; i <= 8; i++) { const t = i / 8, x = lerp(P.x, trail[first].x, t), z = lerp(P.z, trail[first].z, t); l.push(onG(x, z)); } return [...l, ...trail.slice(first + 1)]; };
  let tm = 0, best = 1e9; trail.forEach((p, i) => { const d = Math.hypot(p.x - 21.5, p.z + 0.75); if (d < best) { best = d; tm = i; } });
  return { ent: lead(PLACE.ent, trail.findIndex(p => p.x > E1.x + 4.2)), ent2: lead(PLACE.ent2, tm) };
}
function digNodes(D) { const q = D.pts[Math.floor(D.done * (D.pts.length - 1))]; let r = 0.75, l = []; while (!l.length && r < 3) { l = nav.collect((x, y, z) => (x - q.x) ** 2 + (y - q.y) ** 2 + (z - q.z) ** 2 < r * r); r += 0.3; } return l; }

export function createSim({ ants, items, interior, surface, count = 1, seed = 5 }) {
  const R = rng(seed), rand = (a, b) => a + (b - a) * R(), pick = a => a[(R() * a.length) | 0];
  const S = { ants: [], dropped: [], time: 0, leaves: 0, pellets: 0, eggs: 0, digs: DIGS, events: [] };
  const list = S.ants;
  const gardens = interior.gardens, byChamber = Object.fromEntries(gardens.map(g => [g.chamber.id || g.chamber, g]));
  const gardenIds = Object.keys(byChamber);
  const queenSpot = interior.queenSpot, trails = buildNav(surface.trail, queenSpot, gardens);
  const src = surface.trail[surface.trail.length - 1];

  /* ---------- creation ---------- */
  function add(role, caste, size, home, o = {}) {
    const a = {
      id: list.length, role, caste, size: size * rand(0.93, 1.07), home, p: new V(), q: new THREE.Quaternion(), up: new V(0, 1, 0), fwd: new V(1, 0, 0),
      phase: R(), gait: 0, carry: 0, alert: 0, turn: 0, seed: R(), tone: clamp(rand(0.35, 1)), lay: 0, hide: false, hideHead: false,
      v: 0, vMax: caste === MINIM ? 1.25 : caste === MAJOR ? 1.7 : 2.5, state: '', wait: 0, path: null, pi: 0, th: rand(0.1, 1.5), goal: null, item: null, itemSeed: R(), greet: 0, greetCd: rand(0, 6), stuck: 0, lastP: new V(), rider: null, age: (rand(3, 60)) | 0, trips: (rand(0, 40)) | 0, maxZ: GLASS_Z, moved: 0, yaw: 0, ...o,
    };
    a.vMax *= rand(0.88, 1.12); list.push(a); return a;
  }
  function place(a, p) { a.p.copy(p); for (let i = 0; i < 14; i++) settle(a, 1); a.lastP.copy(a.p); normalAt(a.p.x, a.p.y, a.p.z, a.up, 0.25); a.fwd.set(R() - 0.5, R() - 0.5, R() - 0.5); ortho(a); }
  function ortho(a) { a.fwd.addScaledVector(a.up, -a.fwd.dot(a.up)); if (a.fwd.lengthSq() < 1e-5) { a.fwd.set(1, 0.01, 0).addScaledVector(a.up, -a.up.x); } a.fwd.normalize(); }
  function settle(a, k = 1) {
    const p = a.p, f = field(p.x, p.y, p.z); normalAt(p.x, p.y, p.z, _n, 0.1);
    if (p.z >= a.maxZ - 0.01) { _n.z = Math.min(_n.z, 0); const l = Math.hypot(_n.x, _n.y); if (l > 0.15) { _n.z = 0; _n.multiplyScalar(1 / l); } }
    p.addScaledVector(_n, -clamp(f, -0.3, 0.3) * k); if (p.z > a.maxZ) p.z = a.maxZ;
  }
  const floors = {}; for (const c of CHAMBERS) floors[c.id] = nav.collect((x, y, z, nx, ny, nz) => ny > -0.35 && ((x - c.c[0]) / c.r[0]) ** 2 + ((y - c.c[1]) / c.r[1]) ** 2 + ((z - c.c[2]) / c.r[2]) ** 2 < 1.05 && Math.hypot((x - queenSpot.x) * 0.75, y - queenSpot.y, z - queenSpot.z) > 1.7);
  const spotIn = id => floors[id] && floors[id].length ? nav.point(pick(floors[id]), new V()) : new V(...ch(id).c);
  const gardenSpot = id => { const g = byChamber[id]; if (!g || !g.top.length) return spotIn(id); for (let i = 0; i < 12; i++) { const t = pick(g.top); if (nav.roomy(nav.nearest(t.x, t.y, t.z)) && (id !== 'royal' || t.distanceTo(queenSpot) > 3.3)) return t.clone(); } return spotIn(id); };

  const heapSpot = a => { const s = interior.midden.spots; let b = null, bd = 1e9; if (!s || !s.length) return spotIn('midden'); for (let i = 0; i < 7; i++) { const q = pick(s).p || pick(s), d = Math.abs(q.distanceTo(a.p) - 2) + (q.z < -2.2 ? 1.5 : 0); if (d < bd) { bd = d; b = q; } } return b.clone(); };
  const N = n => Math.max(1, Math.round(n * count));
  for (let i = 0; i < N(78); i++) { const g = pick(gardenIds); const a = add('forager', MEDIA, 1.0, g); a.useE2 = R() < 0.42; }
  for (let i = 0; i < N(52); i++) add('gardener', MINIM, 0.42, gardenIds[i % gardenIds.length]);
  for (let i = 0; i < N(26); i++) add('nurse', i % 3 ? MINIM : MEDIA, i % 3 ? 0.5 : 0.78, i % 4 === 0 ? 'royal' : 'nursery');
  for (let i = 0; i < N(30); i++) add('digger', MEDIA, 0.92, DIGS[i % 2].from, { dig: DIGS[i % 2], stay: i < 10 }); // five on each dig bite at the face, the rest haul
  const wasteFrom = ['gardenA', 'gardenC']; for (let i = 0; i < N(8); i++) add('waste', MEDIA, 0.86, pick(wasteFrom));
  for (let i = 0; i < Math.max(5, N(7)); i++) add('waste', MEDIA, 0.82, 'midden', { midden: true }); // these never leave the heap
  const posts = ['ent', 'ent', 'guard', 'guard', 'guard', 'ent2', 'royal', 'j1'];
  for (let i = 0; i < Math.max(5, N(9)); i++) add('soldier', MAJOR, 1.55, posts[i % posts.length]);
  const queen = S.queen = add('queen', QUEEN, 2.8, 'royal', { size: 2.8, tone: 0.75 });
  for (let i = 0; i < Math.max(7, N(12)); i++) add('attendant', MINIM, 0.45, 'royal', { slot: i });

  /* ---------- motion ---------- */
  const cell = new Map(), CS = 1.2; const ck = (x, y, z) => ((x / CS + 50) | 0) + ((y / CS + 50) | 0) * 128 + ((z / CS + 50) | 0) * 16384;
  function hash() { cell.clear(); for (const a of list) { if (a.hide) continue; const k = ck(a.p.x, a.p.y, a.p.z); const b = cell.get(k); if (b) b.push(a); else cell.set(k, [a]); } }
  /** plan a route to a place: over the forest floor, down a hole and through the nest, or any part of that */
  function setPath(a, to) {
    a.dest = to; a.pi = 0; a.stuck = 0; a.lastP.copy(a.p); const v = a.seed > 0.5 ? 1 : 0, T = trails[a.useE2 ? 'ent2' : 'ent'], hole = a.useE2 ? 'ent2' : 'ent';
    const outside = a.p.y > groundH(a.p.x, a.p.z) - 0.35, far = outside && nav.nearest(a.p.x, a.p.y, a.p.z, 2) < 0 || outside && a.p.x > PLACE[hole].x + 1.2 && a.p.x > (a.useE2 ? 21 : 0.2) && a.p.x < 40 && (a.useE2 || a.p.x < 17.5 || a.p.x > 22);
    const join = pts => { const o = new Float32Array(pts.length * 3); pts.forEach((p, i) => { o[i * 3] = p.x; o[i * 3 + 1] = p.y; o[i * 3 + 2] = p.z; }); return o; };
    const cat = (p, q) => { if (!p) return q; if (!q) return p; const o = new Float32Array(p.length + q.length); o.set(p); o.set(q, p.length); return o; };
    let nT = 0, bd = 1e9; if (far) T.forEach((p, i) => { const d = p.distanceToSquared(a.p); if (d < bd) { bd = d; nT = i; } });
    if (to === 'src') { a.path = far ? join(T.slice(nT)) : cat(nav.route(nav.nearest(a.p.x, a.p.y, a.p.z, 4), hole, v), join(T)); a.trailFrom = far ? 0 : a.path.length / 3 - T.length; a.trailTo = 1e9; }
    else if (far) { const back = T.slice(0, nT + 1).reverse(), H = PLACE[hole]; a.path = cat(join(back), nav.route(nav.nearest(H.x, H.y, H.z, 4), to, v)); a.trailFrom = 0; a.trailTo = back.length; }
    else { a.path = nav.route(nav.nearest(a.p.x, a.p.y, a.p.z, 4), to, v); a.trailFrom = 1e9; a.trailTo = -1; }
    if (!a.path) { a.path = new Float32Array([a.p.x, a.p.y, a.p.z]); S.noRoute = (S.noRoute || 0) + 1; }
  }
  /** steering toward `tgt`; returns the distance left */
  function walk(a, tgt, dt, speed) {
    _d.subVectors(tgt, a.p); const dist = _d.length(); _d.addScaledVector(a.up, -_d.dot(a.up)); const flat = _d.length();
    if (flat > 0.02) _d.multiplyScalar(1 / flat); else _d.copy(a.fwd);
    // meandering, then neighbours
    const w = 0.42 * noise3(S.time * 0.55 + a.seed * 91, a.seed * 37, 1.7); _b.crossVectors(a.up, a.fwd); _d.addScaledVector(_b, w);
    const k0 = [(a.p.x / CS + 50) | 0, (a.p.y / CS + 50) | 0, (a.p.z / CS + 50) | 0]; let slow = 1, side_ = 0;
    for (let z = -1; z <= 1; z++) for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) {
      const b = cell.get((k0[0] + x) + (k0[1] + y) * 128 + (k0[2] + z) * 16384); if (!b) continue;
      for (const o of b) {
        if (o === a) continue; _c.subVectors(o.p, a.p); const d2 = _c.lengthSq(), rr = (a.size + o.size) * (o === S.vip ? 0.52 : 0.36); /* give the ant we ride in more room, or they walk through the lens */ if (d2 > rr * rr * 1.7 || d2 < 1e-6) continue;
        const d = Math.sqrt(d2), ahead = _c.dot(a.fwd) / d, side = _c.dot(_b);
        const push = clamp(1 - d / (rr * 1.25));
        side_ += (side > 0 ? -1 : 1) * push * (ahead > -0.2 ? 1.3 : 0.4);
        if (d < rr * 0.75) { a.p.addScaledVector(_c, -dt * 1.5 * push / d); if (ahead > 0.55 && o.caste >= a.caste) slow = Math.min(slow, 0.6); }
        if (ahead > 0.8 && d < rr * 1.12 && o.fwd.dot(a.fwd) < -0.45 && a.greetCd <= 0 && o.greetCd <= 0 && !a.drive && !o.drive && a.greet <= 0) { const t = rand(0.35, 1.15); a.greet = o.greet = t; a.greetCd = rand(7, 22); o.greetCd = rand(7, 22); }
      }
    }
    _d.addScaledVector(_b, clamp(side_, -0.75, 0.75)); if (a.p.z > a.maxZ - 0.05 && _d.z > 0) _d.z *= -0.3;
    steer(a, _d, dt, speed * slow * (0.92 + 0.22 * noise3(S.time * 0.8, a.seed * 53, 9.1))); return Math.min(dist, flat + 0.35 * Math.abs(dist - flat));
  }
  function steer(a, dir, dt, speed) {
    dir.addScaledVector(a.up, -dir.dot(a.up)); if (dir.lengthSq() < 1e-6) dir.copy(a.fwd); dir.normalize();
    _b.crossVectors(a.up, a.fwd); const s = dir.dot(_b), c = dir.dot(a.fwd); let ang = Math.atan2(s, c);
    const mx = (a === S.vip && !a.driven ? 2.8 : a.caste === MINIM ? 8 : 5.2) * dt * (0.5 + 0.5 * Math.min(1, speed)); if (!(S.time - a.wT < 0.2)) a.w = 0; a.wT = S.time; // turning has inertia, so being jostled never flips her left and right from one frame to the next
    a.w += (clamp(ang * 9, -mx / dt, mx / dt) - a.w) * Math.min(1, dt * 12); const an = a.w * dt;
    a.fwd.multiplyScalar(Math.cos(an)).addScaledVector(_b, Math.sin(an)).normalize(); a.yaw += an;
    const want = speed * (1 - 0.55 * Math.min(1, Math.abs(ang) / 2)); a.v = lerp(a.v, want, Math.min(1, dt * 7));
    advance(a, dt);
  }
  function advance(a, dt) {
    const step = a.v * dt; _s.copy(a.p); a.p.addScaledVector(a.fwd, step); settle(a, 1); settle(a, 0.8);
    normalAt(a.p.x, a.p.y, a.p.z, _n, Math.max(0.14, a.size * 0.3)); if (a.p.z > a.maxZ - 0.25) { _n.z = Math.max(_n.z, -0.05); _n.normalize(); }
    const oldUp = _c.copy(a.up); a.up.lerp(_n, Math.min(1, dt * (5 + 5 * a.v) / Math.max(0.35, a.size))).normalize();
    // carry the heading over the bend instead of flattening it
    _q.setFromUnitVectors(oldUp, a.up); a.fwd.applyQuaternion(_q); ortho(a);
    a.moved += Math.min(a.p.distanceTo(_s), step * 1.6 + 0.004);
  }
  function stand(a, dt) { a.v = lerp(a.v, 0, Math.min(1, dt * 9)); if (a.v > 0.03) advance(a, dt); }
  const _t = new V();
  /** walk along a.path, each ant keeping her own line; true when finished */
  function follow(a, dt, speed, tol = 0.5) {
    const P = a.path; if (!P) return true; const n = P.length / 3, look = 0.5 + 0.28 * a.size + 0.08 * speed, d2 = i => (P[i * 3] - a.p.x) ** 2 + (P[i * 3 + 1] - a.p.y) ** 2 + (P[i * 3 + 2] - a.p.z) ** 2;
    while (a.pi < n - 1) { const d = d2(a.pi); if (d < look * look || d < 1.7 && d2(a.pi + 1) < d) a.pi++; else break; }
    const i = Math.min(n - 1, a.pi), last = i >= n - 1; _a.set(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]);
    if (last && d2(n - 1) < tol * tol) { a.pi = n; return true; }
    if (!last) { // personal lane: a sideways offset in the surface; keep right of the oncoming stream on the trail
      const j = Math.min(n - 1, i + 1), k = Math.max(0, i - 1); _t.set(P[j * 3] - P[k * 3], P[j * 3 + 1] - P[k * 3 + 1], P[j * 3 + 2] - P[k * 3 + 2]).normalize(); _c.crossVectors(a.up, _t);
      const trail = i >= a.trailFrom && i < a.trailTo; const off = trail ? 0.22 + a.th * 0.42 : (a.seed - 0.5) * 0.62 * (a.nudge ? 0 : 1); _a.addScaledVector(_c, -off);
    }
    if (_a.z > a.maxZ) _a.z = a.maxZ; walk(a, _a, dt, speed);
    // a narrow gap: she reaches over and pulls herself across, as real ants do
    _t.set(P[i * 3] - a.p.x, P[i * 3 + 1] - a.p.y, P[i * 3 + 2] - a.p.z); const gap = _t.length(); a.gap = gap < 1.5 && gap > 0.2 && _t.dot(a.up) > 0.72 * gap ? (a.gap || 0) + dt : 0;
    if (a.gap > 0.12) { reach(a, P, i); return false; }
    a.stuck += dt; if (a.stuck > 1.1) { if (a.lastP.distanceTo(a.p) < 0.24 * speed && a.greet <= 0) { a.nudge = (a.nudge || 0) + 1; if (a.nudge === 3) { const s = a.seed; a.seed = R(); setPath(a, a.dest || a.home); a.seed = s; } else if (a.nudge > 1) { S.rescues = (S.rescues || 0) + 1; if (S.dbg) S.dbg(a); reach(a, P, Math.min(n - 1, i + (a.nudge > 3 ? 2 : 0))); } } else a.nudge = 0; a.stuck = 0; a.lastP.copy(a.p); }
    return false;
  }
  function reach(a, P, i) { a.slide = new V(P[i * 3], P[i * 3 + 1], Math.min(P[i * 3 + 2], GLASS_Z)); a.slideT = 0; a.pi = Math.max(a.pi, i); a.gap = 0; a.stuck = 0; S.reaches = (S.reaches || 0) + 1; S.maxReach = Math.max(S.maxReach || 0, a.slide.distanceTo(a.p)); }
  function go(a, state, node) { a.state = state; setPath(a, node); }
  /** walk to a nearby point by the shortest way over the surface */
  function goTo(a, pt, dt, speed, tol = 0.35) {
    if (!a.tGo) { a.tGo = 1e-4; a.path = nav.local(nav.nearest(a.p.x, a.p.y, a.p.z, 3), nav.nearest(pt.x, pt.y, pt.z, 3)); a.pi = 0; a.trailFrom = 1e9; a.stuck = 0; a.nudge = 0; a.lastP.copy(a.p); }
    a.tGo += dt; if (a.p.distanceTo(pt) < tol + a.size * 0.25 || a.tGo > 22) { a.tGo = 0; a.path = null; return true; }
    if (a.path && a.path.length > 3) { if (follow(a, dt, speed, tol + 0.2)) { a.tGo = 0; a.path = null; return true; } } else { walk(a, pt, dt, speed); if (a.tGo > 5) { a.tGo = 0; return true; } } return false;
  }

  /* ---------- items ---------- */
  function drop(a, life, onSurface) {
    if (!a.item) return; ants.carryAnchor(a, _m); const it = { type: a.item, m: _m.clone(), seed: a.itemSeed, t: 0, life, p: a.p.clone(), n: a.up.clone() };
    if (onSurface) { _b.crossVectors(a.up, a.fwd); // lay it down flat on the surface
      _c.copy(a.p).addScaledVector(a.fwd, a.size * 0.55); for (let i = 0; i < 4; i++) { const f = field(_c.x, _c.y, _c.z); normalAt(_c.x, _c.y, _c.z, _n, 0.12); _c.addScaledVector(_n, -f); }
      const lie = a.item === 'leaf'; _d.copy(a.fwd).applyAxisAngle(a.up, rand(-1.4, 1.4)); _d.addScaledVector(_n, -_d.dot(_n)).normalize();
      if (lie) { _d.addScaledVector(_n, 0.22).normalize(); _b.crossVectors(_d, _n).normalize(); _n.crossVectors(_b, _d).normalize(); it.m.makeBasis(_n, _d, _b.negate()); _c.addScaledVector(_n, 0.03); } /* local x is the normal of the sheet */
      else { _b.crossVectors(_n, _d).normalize(); it.m.makeBasis(_b, _n, _d); _c.addScaledVector(_n, 0.05); }
      it.m.setPosition(_c.x, _c.y, _c.z); it.p.copy(_c); }
    S.dropped.push(it); if (S.dropped.length > 190) { const o = S.dropped.find(d => d.type !== 'leaf' && d.life - d.t > 6); if (o) o.life = o.t + 6; } a.item = null; return it;
  }
  function take(a, type) { a.item = type; a.itemSeed = R(); }

  /* ---------- jobs ---------- */
  const jobs = {
    forager(a, dt) {
      const sp = a.vMax * (a.item ? 0.72 : 1);
      switch (a.state) {
        case 'out': if (follow(a, dt, sp)) { a.state = 'toLeaf'; a.tGo = 0; } break;
        case 'toLeaf': if (goTo(a, src, dt, sp, 0.6)) { a.state = 'cut'; a.wait = rand(2, 6); } break;
        case 'cut': stand(a, dt); a.alert = 0.9; if ((a.wait -= dt) < 0) { take(a, 'leaf'); a.rider = R() < 0.3 ? { seed: R(), side: rand(-0.6, 0.6), t: R() * 9 } : null; a.home = pick(gardenIds); go(a, 'back', a.home); } break;
        case 'back': if (follow(a, dt, sp)) { a.spot = gardenSpot(a.home); a.state = 'deliver'; a.tGo = 0; } break;
        case 'deliver': if (goTo(a, a.spot, dt, sp * 0.8, 0.45)) { a.wait = rand(0.5, 1.4); a.state = 'drop'; } break;
        case 'drop': stand(a, dt); if ((a.wait -= dt) < 0) {
          if (a.home === 'royal' && (a.shy = (a.shy || 0) + 1) < 7 && queen && Math.hypot((a.p.x + a.fwd.x * a.size * 0.55 - queen.p.x) * 0.75, a.p.y - queen.p.y, a.p.z - queen.p.z) < 2.1) { a.spot = gardenSpot('royal'); a.state = 'deliver'; a.tGo = 0; break; } // not on top of the queen
          a.shy = 0; drop(a, rand(35, 80), true); a.rider = null; S.leaves++; a.trips++; const g = byChamber[a.home]; if (g && g.grow) { g.fresh = clamp((g.fresh || 0.3) + 0.03); g.grow(g.fresh); } a.state = 'mill'; a.n = 1 + (R() * 3 | 0); a.spot = spotIn(a.home); a.tGo = 0; } break;
        case 'mill': if (a.wait > 0) { a.wait -= dt; stand(a, dt); break; } if (goTo(a, a.spot, dt, sp * 0.6)) { a.wait = rand(0.6, 3); a.spot = spotIn(a.home); if (--a.n < 0) go(a, 'out', 'src'); } break;
        default: go(a, 'out', 'src');
      }
    },
    gardener(a, dt) {
      if (a.wait > 0) { a.wait -= dt; stand(a, dt); a.alert = 0.4 + 0.4 * Math.sin(S.time * 2 + a.seed * 20); return; }
      if (!a.spot) { a.spot = gardenSpot(a.home); a.tGo = 0; }
      if (goTo(a, a.spot, dt, a.vMax * (a.item ? 0.7 : 0.85), 0.2)) {
        a.wait = rand(1.2, 6.5); a.spot = null;
        if (a.item) { a.item = null; } else if (R() < 0.35) take(a, R() < 0.75 ? 'crumb' : 'waste');
      }
    },
    nurse(a, dt) {
      const sp = a.vMax * (a.item ? 0.75 : 0.9);
      switch (a.state) {
        case 'toQueen': if (follow(a, dt, sp)) { a.state = 'atQueen'; a.tGo = 0; a.spot = queenSpot.clone().addScaledVector(queen.fwd, -2.1); a.spot.z -= 0.3; } break;
        case 'atQueen': if (goTo(a, a.spot, dt, sp * 0.8, 0.5)) { take(a, 'egg'); a.wait = rand(0.6, 1.6); go(a, 'carryEgg', 'nursery'); } break;
        case 'carryEgg': if (a.wait > 0) { a.wait -= dt; stand(a, dt); break; } if (follow(a, dt, sp)) { a.state = 'tend'; a.spot = null; } break;
        default: // tend
          if (a.wait > 0) { a.wait -= dt; stand(a, dt); a.alert = 0.5; return; }
          if (!a.spot) { const s = interior.brood.spots.filter(s => !a.homeOnly || true); a.spot = s.length && a.home === 'nursery' && R() < 0.8 ? (() => { const q = pick(s); return (q.p || q).clone(); })() : spotIn(a.home); a.tGo = 0; if (a.spot.distanceTo(a.p) > 9) { a.spot = spotIn(a.home); if (a.spot.distanceTo(a.p) > 12) { go(a, 'carryEgg', a.home); return; } } }
          if (goTo(a, a.spot, dt, sp * 0.7, 0.25)) { a.wait = rand(1.2, 5); a.spot = null; if (a.item) a.item = null; else if (R() < 0.5) take(a, pick(['egg', 'larva', 'larva', 'pupa'])); if (a.home === 'nursery' && R() < 0.06 && !a.item) go(a, 'toQueen', 'royal'); }
      }
    },
    digger(a, dt) {
      const sp = a.vMax * (a.item ? 0.78 : 0.95), D = a.dig;
      switch (a.state) {
        case 'toDig': if (follow(a, dt, sp)) { a.state = 'dig'; a.wait = rand(1.6, 4.2); a.spot = digSpot(D, a.stay); a.tGo = 0; a.dug = false; } break;
        case 'heap': // she backs off a little and leaves her pellet for the haulers
          if (a.dug) { stand(a, dt); if ((a.wait -= dt) < 0) { drop(a, rand(12, 24), true); a.state = 'dig'; a.wait = rand(2.8, 6.5); a.spot = digSpot(D, true); a.tGo = 0; a.dug = false; } break; }
          if (goTo(a, a.spot, dt, sp * 0.6, 0.45)) { a.dug = true; a.wait = rand(0.3, 0.9); } break;
        case 'dig': if (!a.dug) { if (goTo(a, a.spot, dt, sp * 0.6, 0.75)) a.dug = true; break; }
          stand(a, dt); a.alert = 1; a.digging = 1; if ((a.wait -= dt) < 0) { a.digging = 0; if (!a.stay || R() < 0.25) excavate(D); take(a, 'pellet'); if (a.stay) { a.state = 'heap'; a.spot = digSpot(D, true, rand(1.0, 1.9)); a.tGo = 0; a.dug = false; break; } const e = D.id === 'digE' ? 'dumpE' : 'dumpW'; go(a, 'haul', e); } break;
        case 'haul': if (follow(a, dt, sp)) { const n = PLACE[a.dest]; a.spot = onG(n.x + rand(-1.6, 1.6), clamp(n.z - rand(-1.2, 1.6), -4, -0.5)); a.state = 'dump'; a.tGo = 0; } break;
        case 'dump': if (goTo(a, a.spot, dt, sp * 0.8, 0.3)) { drop(a, 240, true); S.pellets++; a.trips++; digPath(a); } break;
        default: digPath(a);
      }
    },
    waste(a, dt) {
      const sp = a.vMax * (a.item ? 0.78 : 0.9);
      if (a.midden) { // residents turn the heap over and over
        if (a.wait > 0) { a.wait -= dt; stand(a, dt); a.alert = 0.5; return; }
        if (!a.spot) { a.spot = heapSpot(a); a.tGo = 0; }
        if (goTo(a, a.spot, dt, sp * 0.62, 0.3)) { a.spot = null; a.wait = rand(1.2, 4.5); if (a.item) drop(a, rand(30, 60), true); else if (R() < 0.7) take(a, 'waste'); }
        return;
      }
      switch (a.state) {
        case 'get': if (a.wait > 0) { a.wait -= dt; stand(a, dt); if (a.wait <= 0) { take(a, 'waste'); go(a, 'toMidden', 'midden'); } break; } if (!a.spot) { a.spot = gardenSpot(a.home); a.tGo = 0; } if (goTo(a, a.spot, dt, sp * 0.8, 0.4)) { a.wait = rand(1, 3); a.spot = null; } break;
        case 'toMidden': if (follow(a, dt, sp)) { const s = interior.midden.spots; a.spot = s && s.length ? (pick(s).p || pick(s)).clone() : spotIn('midden'); a.state = 'tip'; a.tGo = 0; } break;
        case 'tip': if (goTo(a, a.spot, dt, sp * 0.8, 0.4)) { drop(a, 200, true); a.spot = null; a.home = pick(wasteFrom); go(a, 'return', a.home); } break;
        case 'return': if (follow(a, dt, sp)) { a.state = 'get'; a.spot = null; } break;
        default: a.state = 'get';
      }
    },
    soldier(a, dt) {
      if (a.state === 'move') { if (follow(a, dt, a.vMax * 0.8)) { a.state = ''; a.wait = rand(3, 10); } return; }
      a.alert = 0.65 + 0.35 * noise3(S.time * 0.4, a.seed * 40, 2);
      if (a.wait > 0) { a.wait -= dt; stand(a, dt); return; }
      if (!a.spot) { const c = ch(a.home), n = PLACE[a.home]; a.spot = c ? spotIn(a.home) : n.y > 0 ? onG(n.x + rand(-1.4, 1.4), n.z - rand(0, 1.4)) : nav.point(Math.max(0, nav.nearest(n.x + rand(-1, 1), n.y + rand(-1, 1), n.z - 0.6, 5)), new V()); a.tGo = 0; }
      if (goTo(a, a.spot, dt, a.vMax * 0.5, 0.4)) { a.wait = rand(3, 12); a.spot = null; if (R() < 0.12) { a.home = pick(posts); go(a, 'move', a.home); } }
    },
    queen(a, dt) {
      if (a.p.distanceTo(queenSpot) > 1.2) { goTo(a, queenSpot, dt, 0.6, 0.2); return; } // led astray: she walks home
      face(a, _d.set(-0.93, 0.02, 0.28), dt); stand(a, dt); a.alert = 0.25;
      a.layT = (a.layT ?? 6) - dt; a.lay = clamp(Math.sin(clamp(1 - Math.abs(a.layT - 2) / 2) * Math.PI / 2)); if (a.layT < 0) { a.layT = rand(9, 16); S.eggs++; _a.copy(a.p).addScaledVector(a.fwd, -a.size * 0.52); _a.addScaledVector(_c.crossVectors(a.up, a.fwd), rand(-0.22, 0.22)).addScaledVector(a.fwd, -rand(0, 0.3)); _a.z = Math.min(_a.z, -0.45); for (let i = 0; i < 4; i++) { const f = field(_a.x, _a.y, _a.z); normalAt(_a.x, _a.y, _a.z, _n); _a.addScaledVector(_n, -f * 0.9); } if (interior.brood.addEgg) interior.brood.addEgg(_a.clone(), _n.clone()); }
    },
    attendant(a, dt) {
      const n = 12, ang = (a.slot / n) * Math.PI * 2 + 0.25 * Math.sin(S.time * 0.06 + a.slot * 2.1);
      _b.crossVectors(queen.up, queen.fwd); const L = queen.size * 0.62, Wd = queen.size * 0.36;
      const tgt = (a.tq = a.tq || new V()).copy(queen.p).addScaledVector(queen.fwd, Math.cos(ang) * L).addScaledVector(_b, Math.sin(ang) * Wd); if (tgt.z > -0.4) tgt.z = -0.4;
      if (a.p.distanceTo(tgt) > (a.near ? 0.42 : 0.16)) { a.near = false; walk(a, tgt, dt, a.vMax * 0.6); a.tGo = 0; } else { a.near = true; stand(a, dt); _d.subVectors(queen.p, a.p).addScaledVector(queen.fwd, Math.cos(ang) * L * 0.5); face(a, _d, dt); a.alert = 0.5; }
    },
  };
  function face(a, dir, dt) { dir.addScaledVector(a.up, -dir.dot(a.up)); if (dir.lengthSq() < 1e-6) return; dir.normalize(); _b.crossVectors(a.up, a.fwd); const an = Math.atan2(dir.dot(_b), dir.dot(a.fwd)), m = clamp(an, -1.6 * dt, 1.6 * dt); a.fwd.multiplyScalar(Math.cos(m)).addScaledVector(_b, Math.sin(m)).normalize(); a.yaw += m; }
  function digPath(a) { a.state = 'toDig'; setPath(a, a.dig.id); }
  let digRate = 0.004;
  /** a place on the working face (`front`: within sight of the glass), or `back` cm behind it */
  function digSpot(D, front, back = 0) {
    const last = D.pts.length - 1, step = back ? Math.round(back / Math.max(0.02, D.pts[0].distanceTo(D.pts[1]))) : 0, q = D.pts[Math.max(0, (D.done < 1 ? Math.floor(D.done * last) : last) - step)]; let b = null, bs = -1e9;
    for (let i = 0; i < (front ? 5 : 1); i++) { const n = nav.nearest(q.x + rand(-0.8, 0.8), q.y + rand(-0.8, 0.8), front ? Math.min(-0.36, q.z + 0.25 - rand(0, 0.55)) : q.z - rand(0, 0.9), 5); if (n < 0) continue; const p = nav.point(n, new V()), w = front ? Math.min(0.45, soilField(p.x, p.y, -0.02)) * 3 + Math.max(-1.6, p.z) * 0.4 + rand(0, 0.35) : 0; if (w > bs) { bs = w; b = p; } } // those who stay work where the glass shows them
    return b || q.clone(); }
  function reNav(D) { const q = D.pts[Math.floor(D.done * (D.pts.length - 1))]; const r = D.done < 1 ? 2.0 : 3.6; nav.refresh(q.x, q.y, q.z, r); nav.redest(D.id, digNodes(D)); }
  function excavate(D) {
    D.count = (D.count || 0) + 1; if (D.count % 9 === 0 && !(D.chamberFill >= 1)) S.reNav = D;
    if (D.done < 1) { advanceDig(D, digRate * (1 - 0.6 * D.done)); D.chamberFill = 0; D.face = D.pts[Math.floor(D.done * (D.pts.length - 1))]; S.changed = true; return; }
    if ((D.chamberFill || 0) < 1) { D.chamberFill += 0.003; if (D.chamberFill >= 1 && !D.grown) { D.grown = true; D.chamber.r = D.chamber.r.map(v => v * 1.25); D.chamberFill = 0.5; } const c = D.chamber, k = Math.pow(D.chamberFill, 0.6); const u = R() * 6.283, w = Math.sqrt(R()) * k; const x = c.c[0] + Math.cos(u) * w * c.r[0] * 0.75, y = c.c[1] + (R() * 0.9 - 0.42) * c.r[1] * 0.75 * k, z = c.c[2] - R() * 0.6 * c.r[2] * k; if (soilField(x, y, z) < 0.45 && D.pts[D.pts.length - 1].distanceTo(_a.set(x, y, z)) < c.r[0]) { carve(x, y, z, 0.72); S.changed = true; } }
  }

  /* ---------- initial distribution: the colony is already busy ---------- */
  function scatter() {
    for (const a of list) {
      if (a.role === 'queen') { a.p.copy(queenSpot); a.fwd.set(-0.93, 0.02, 0.28); a.up.set(0, 1, 0); for (let i = 0; i < 10; i++) settle(a); normalAt(a.p.x, a.p.y, a.p.z, a.up, 0.5); a.up.lerp(UP, 0.6).normalize(); ortho(a); continue; }
      if (a.stay) { place(a, digSpot(a.dig, true, rand(0, 1.6))); a.state = 'dig'; a.dug = true; a.wait = rand(0.5, 6); continue; }
      if (a.role === 'forager' || a.role === 'digger') { // somewhere along her usual round trip
        const dig = a.role === 'digger', back = R() < 0.5, g = dig ? a.dig.id : a.home, T = trails[a.useE2 ? 'ent2' : 'ent'], dump = dig && (a.dig.id === 'digE' ? 'dumpE' : 'dumpW');
        if (!dig && R() < 0.55) place(a, pick(T).clone()); else { const H = dig ? PLACE[dump] : PLACE[a.useE2 ? 'ent2' : 'ent'], P = nav.route(nav.nearest(H.x, H.y, H.z, 4), g, 0), k = (R() * (P.length / 3 - 2)) | 0; place(a, _a.set(P[k * 3], P[k * 3 + 1], P[k * 3 + 2])); }
        if (dig) { if (back) { take(a, 'pellet'); go(a, 'haul', dump); } else digPath(a); } else if (back) { take(a, 'leaf'); a.rider = R() < 0.3 ? { seed: R(), side: rand(-0.6, 0.6), t: R() * 9 } : null; go(a, 'back', g); } else go(a, 'out', 'src');
      }
      else if (a.role === 'attendant') place(a, queenSpot.clone().add(new V(rand(-2, 2), 0.4, -rand(0, 1))));
      else if (a.role === 'gardener') place(a, gardenSpot(a.home));
      else if (a.role === 'soldier' && !ch(a.home)) { const n = PLACE[a.home]; place(a, new V(n.x + rand(-0.8, 0.8), n.y + 0.05, n.z - rand(0, 1))); }
      else place(a, spotIn(a.home));
      a.wait = rand(0, 3);
    }
  }

  /* ---------- user-driven ant ---------- */
  S.drive = (a, turn, fwd, dt, open) => {
    a.digging = 0; a.drive = open ? 8 : 1.6; a.maxZ = open ? 5.4 : GLASS_Z; a.slide = null;
    // the turn eases in: a tap nudges her, holding the key swings her round in about four seconds
    a.tv = lerp(a.tv || 0, turn, Math.min(1, dt * 6)); let an = a.tv * (fwd > 0.05 ? 1.7 : 2.2) * dt;
    const out = a.p.y > groundH(a.p.x, a.p.z) - 0.5; let edge = 0;
    if (out) { // above ground the planted part of the forest has an edge: she turns back before she reaches it
      _c.set(sstep(-18.5, -20, a.p.x) - sstep(29, 30.5, a.p.x), 0, sstep(-6.5, -8, a.p.z) - sstep(4.2, 5.3, a.p.z)); edge = Math.min(1, _c.length());
      if (edge > 0 && _c.dot(a.fwd) < 0.2 * edge) { _b.crossVectors(a.up, a.fwd); const s = _c.dot(_b) > 0 ? 1 : -1; an = lerp(an, -s * 2.4 * dt, edge); }
    }
    _b.crossVectors(a.up, a.fwd); _d.copy(a.fwd).multiplyScalar(Math.cos(an)).addScaledVector(_b, -Math.sin(an));
    if (fwd > 0.02) steer(a, _d, dt, a.vMax * 1.15 * fwd * (1 - 0.6 * edge)); else if (Math.abs(a.tv) > 0.02) steer(a, _d, dt, 0.22); else stand(a, dt);
    if (out) { const x = clamp(a.p.x, -20.5, 31), z = clamp(a.p.z, -8.5, 5.4); if (x !== a.p.x || z !== a.p.z) { a.p.x = x; a.p.z = z; a.v *= 0.5; } }
  };
  function resume(a) { a.digging = 0; a.drive = 0; a.tv = 0; a.slide = null; a.gap = 0; a.greet = 0; a.spot = null; a.tGo = 0; a.wait = 0; a.maxZ = Math.max(GLASS_Z, a.p.z);
    if (a.role === 'forager') a.item ? go(a, 'back', a.home) : go(a, 'out', 'src'); else if (a.role === 'digger') a.item ? go(a, 'haul', a.dig.id === 'digE' ? 'dumpE' : 'dumpW') : digPath(a); else if (a.role === 'waste') a.item && !a.midden ? go(a, 'toMidden', 'midden') : go(a, a.midden ? 'homing' : 'return', a.home); else if (a.role === 'attendant' || a.role === 'queen') { a.near = false; go(a, 'homing', 'royal'); } else if (a.role === 'nurse') go(a, 'carryEgg', a.home); else if (a.role === 'soldier') go(a, 'move', a.home); else if (a.role === 'gardener') { go(a, 'homing', a.home); } }
  /** a passenger for this leaf, if it has none */
  /** the film needs a leaf on the trail and there is none: hand one to a forager who is out there, bound for the garden with the longest walk */
  S.stage = score => {
    let b = null, h = null, w = -1; const K = ['state', 'path', 'pi', 'dest', 'trailFrom', 'trailTo'];
    for (const a of list) { if (a.role !== 'forager' || a.item || a.own || a.drive > 0 || a.p.y < -0.3 || a.p.x < 8 || a.p.x > 20.8) continue; const old = K.map(k => a[k]); for (const id of gardenIds) { go(a, 'back', id); const v = score(a); if (v > w) { w = v; h = id; b = a; } } K.forEach((k, i) => { a[k] = old[i]; }); }
    if (w < 9) { // nobody with far enough to go: the picture is black for this moment, so fetch one and set her on the trail
      const a = list.filter(a => a.role === 'forager' && !a.item && !a.own && !(a.drive > 0) && !a.useE2 && a.p.y < 0.5).sort((a, b) => (a.state === 'out' ? 0 : 1) - (b.state === 'out' ? 0 : 1))[0]; if (a) { const q = surface.trail.reduce((m, p) => Math.abs(p.x - 16.6) < Math.abs(m.x - 16.6) ? p : m); place(a, q.clone()); a.fwd.set(-1, 0, 0); ortho(a); let v = -1; for (const id of gardenIds) { go(a, 'back', id); const u = score(a); if (u > v) { v = u; h = id; } } b = a; }
    }
    if (!b) return null; take(b, 'leaf'); b.carry = 1; b.home = h; b.spot = null; b.tGo = 0; b.wait = 0; go(b, 'back', h); return b;
  };
  S.board = a => { if (!a.rider) a.rider = { seed: R(), side: 0, t: R() * 9 }; };
  S.release = a => { if (a && a.maxZ > GLASS_Z) { a.maxZ = GLASS_Z; if (a.p.z > GLASS_Z) { a.p.z = GLASS_Z; for (let i = 0; i < 10; i++) settle(a); } } if (a && a.drive) resume(a); };

  /* ---------- update ---------- */
  function step(dt) {
    S.time += dt; hash();
    for (const a of list) {
      a.alert = lerp(a.alert, 0.25, Math.min(1, dt * 3)); a.greetCd -= dt;
      if (a.drive > 0) { a.drive -= dt; if (a.driven) { a.driven = false; } else { stand(a, dt); if (a.drive <= 0) resume(a); } }
      else {
        if (a.maxZ > GLASS_Z) a.maxZ = Math.max(GLASS_Z, a.maxZ - dt * 0.8);
        if (a.slide) { _d.subVectors(a.slide, a.p); const d = _d.length(); a.slideT += dt; if (d < 0.1 || a.slideT > 1.4) { a.slide = null; settle(a, 0.6); } else { const st = Math.min(d, dt * a.vMax * 0.85); a.p.addScaledVector(_d, st / d); a.v = a.vMax * 0.7; a.moved = st; normalAt(a.slide.x, a.slide.y, a.slide.z, _n, 0.25); a.up.lerp(_n, Math.min(1, dt * 7)).normalize(); _d.normalize(); if (Math.abs(_d.dot(a.up)) < 0.8) a.fwd.lerp(_d, Math.min(1, dt * 6)); ortho(a); } }
        else if (a.greet > 0) { a.greet -= dt; stand(a, dt); a.alert = 1; }
        else if (a.state === 'homing') { if (follow(a, dt, a.vMax)) { a.state = ''; a.spot = null; } }
        else jobs[a.role](a, dt);
      }
      ants.walk(a, a.moved, a.yaw, dt); a.moved = 0; a.yaw = 0; /* after, not before: S.drive() adds to both between steps */ if (a.phase > 4096) a.phase -= 4096;
      a.carry = lerp(a.carry, a.item ? 1 : 0, Math.min(1, dt * 7));
      if (!(a.p.x === a.p.x) || field(a.p.x, a.p.y, a.p.z) > 2.2) { S.lost = (S.lost || 0) + 1; place(a, ch(a.home) ? spotIn(a.home) : PLACE.j1); a.tGo = 0; a.spot = null; resume(a); }
    }
    for (const d of S.dropped) d.t += dt; for (let i = S.dropped.length - 1; i >= 0; i--) if (S.dropped[i].t > S.dropped[i].life) S.dropped.splice(i, 1);
  }
  const riders = [];
  /** the same outline as the leaf shader (interior.js lfP), so a passenger can stand on the sheet. x is the sheet's normal */
  function leafPoint(seed, t, rho, out) {
    const hs = k => { const v = seed * (13.37 + k * 7.919) + k * 0.618; return v - Math.floor(v); }, mx = (a, b, k) => a + (b - a) * hs(k), R = mx(0.50, 0.62, 1), e = mx(0.80, 1.12, 2), a0 = mx(-0.35, 3.5, 5), D = R * mx(0.30, 0.72, 6);
    const lr = q => { let r = R * (1 + 0.05 * Math.sin(q * 2 + hs(3) * 6) + 0.025 * Math.sin(q * 5 + hs(4) * 6)); const c = Math.cos(q), s = Math.sin(q); r /= Math.sqrt(c * c * e * e + s * s / (e * e)); const k = Math.cos(q - a0); if (k > 0.05) r = Math.min(r, D / k); return r; };
    if (!out) return lr(t); const rb = lr(-1.5708), r = lr(t) * rho, z = Math.cos(t) * r, y = Math.sin(t) * r + rb - 0.02, cv = mx(-0.55, 0.55, 7), tw = (hs(8) - 0.5) * 0.5, g = hs(9) * 3, m = z * Math.cos(g) + (y - rb) * Math.sin(g);
    return out.set(cv * m * m + tw * z * (y - 0.1) + 0.012 * Math.sin(z * 11 + hs(10) * 6), y, z);
  }
  S.update = (dt, speed = 1) => {
    let T = Math.min(dt, 0.1) * speed; digRate = 0.004; const max = 0.045; const n = Math.max(1, Math.ceil(T / max)); for (let i = 0; i < n; i++) step(T / n); if (S.reNav) { reNav(S.reNav); S.reNav = null; }
  };
  /** push poses to the renderer */
  S.pose = (look, reach) => {
    const dtR = Math.min(0.2, S.time - (S.poseT ?? S.time)); S.poseT = S.time;
    let i = 0; S.fr = (S.fr || 0) + 1; items.begin(); riders.length = 0;
    for (const a of list) {
      _b.crossVectors(a.up, a.fwd).normalize(); _m.makeBasis(_b, a.up, a.fwd); _q.setFromRotationMatrix(_m); { /* in a crowd the heading twitches from step to step; the body that is drawn has some weight */ const jump = !a.seen || a.seen.distanceToSquared(a.p) > 0.6; a.q.slerp(_q, jump ? 1 : 1 - Math.exp(-dtR * (a.driven ? 14 : a === S.vip ? 5 : 9))); (a.seen ||= a.p.clone()).copy(a.p); } if (ants.probeGround) { if (look && a.p.distanceToSquared(look) < reach * reach) { if (!a.ground || (a.id + S.fr) % 2 === 0) ants.probeGround(a, field, a.ground ? 0.45 : 1); } } ants.set(i++, a);
      if (a.item && !a.hide) { ants.carryAnchor(a, _m); items.add(a.item, _m, a.itemSeed, a.own && a.item === 'leaf' ? 2 : 0); if (a.rider) riders.push([a, _m.clone()]); }
    }
    for (const [a, M] of riders) { // hitch-hiking minims guard the cut leaf against parasitic flies
      const r = a.rider, o = r.o || (r.o = { p: new V(), q: new THREE.Quaternion(), size: 0.36, caste: 0, phase: 0, gait: 0, carry: 0, alert: 0.8, turn: 0, seed: r.seed, tone: 0.5, lay: 0, hide: false }); r.t += dtR;
      const w = Math.sin(r.t * 0.35 + r.seed * 9), th = 1.57 + 0.75 * w, rho = clamp(1 - 0.21 / leafPoint(a.itemSeed, th), 0.28, 0.66); leafPoint(a.itemSeed, th, rho, _c); leafPoint(a.itemSeed, th + 0.06, rho, _d).sub(_c); leafPoint(a.itemSeed, th, rho - 0.08, _n).sub(_c); _n.cross(_d).transformDirection(M);
      if (!r.face) r.face = r.show ? (_n.z > 0 ? 1 : -1) : r.seed > 0.5 ? 1 : -1; _n.multiplyScalar(r.face); _d.transformDirection(M).multiplyScalar(Math.cos(r.t * 0.35 + r.seed * 9) > 0 ? 1 : -1); o.p.copy(_c).applyMatrix4(M).addScaledVector(_n, 0.006); _b.crossVectors(_n, _d).normalize(); _d.crossVectors(_b, _n); _m2.makeBasis(_b, _n, _d); o.q.setFromRotationMatrix(_m2); if (U.uCut.value < 1 && o.p.z > -0.14) o.p.z = -0.14; o.phase += dtR * 0.6; o.gait = 0.3; ants.set(i++, o);
    }
    for (const d of S.dropped) { const left = d.life - d.t, k = d.type === 'leaf' ? clamp(left / (d.life * 0.7)) : clamp(left / 6); if (k < 0.04) continue; _m.copy(d.m); if (k < 1) { _s.setScalar(Math.sqrt(k)); _m.scale(_s); } items.add(d.type, _m, d.seed, 1); }
    items.end(); S.instances = i; for (let k = i; k < (S.lastN || 0); k++) ants.set(k, HIDDEN); S.lastN = i;
  };
  const HIDDEN = { p: new V(0, -999, 0), q: new THREE.Quaternion(), size: 0.001, caste: 0, phase: 0, gait: 0, carry: 0, alert: 0, turn: 0, seed: 0, tone: 0, lay: 0, hide: true };
  S.describe = a => {
    const D = { forager: a.item ? 'Carrying a leaf fragment home' : a.state === 'cut' ? 'Cutting a leaf' : a.state === 'mill' ? 'Resting beside the garden' : 'Following the scent trail to the leaves', gardener: a.item === 'crumb' ? 'Planting a tuft of fungus' : a.item ? 'Removing spoiled fungus' : 'Weeding the fungus garden', nurse: a.item ? { egg: 'Moving an egg', larva: 'Moving a larva', pupa: 'Moving a pupa' }[a.item] || 'Tending the brood' : a.state === 'toQueen' ? 'On her way to the queen' : 'Tending the brood', digger: a.item ? 'Hauling a soil pellet to the surface' : a.digging ? 'Biting into the clay' : 'Returning to the dig', waste: a.midden ? 'Turning the refuse heap' : a.item ? 'Carrying waste to the refuse chamber' : a.state === 'return' ? 'Going back for more' : 'Collecting spent fungus', soldier: a.state === 'move' ? 'Changing post' : 'Standing guard', queen: a.lay > 0.4 ? 'Laying an egg' : 'Resting between eggs', attendant: 'Grooming the queen' }[a.role];
    return D;
  };
  scatter(); hash(); return S;
}
