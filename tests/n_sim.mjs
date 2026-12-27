import * as THREE from 'three'; import { buildField, CHAMBERS, field, obstacles, normalAt, DIGS, sdf } from '../src/world.js'; import { groundH, noise3, rng } from '../src/core.js'; import { createSim } from '../src/sim.js';
// note: carve() → meshChunk needs materials; stub by not flushing.
buildField(); const V = THREE.Vector3; const R = rng(3);
const J = JSON.parse((await import('fs')).readFileSync(new URL('./nest.json', import.meta.url))); const vv = a => new V(a[0], a[1], a[2]);
for (const o of J.ob) obstacles.push({ ...o, c: vv(o.c) }); const trail = J.t.map(vv); const gardens = J.g.map(g => ({ chamber: g.chamber, top: g.top.map(t => { const p = vv(t); p.n = new V(t[3], t[4], t[5]); return p; }) })); const spots = J.b.map(p => ({ p: vv(p) }));
const ants = { set() { }, stride: s => s * 0.64, walk(a, d, y) { a.phase += d; }, carryAnchor: (a, m) => m.setPosition(a.p) }, items = { begin() { }, add() { }, end() { } };
const t0 = performance.now(); const S = createSim({ ants, items, surface: { trail, leafSource: { p: vv(J.l) } }, interior: { gardens, brood: { spots }, midden: { spots: J.m.map(p => ({ p: vv(p) })) }, queenSpot: vv(J.q) } }); console.log('create', (performance.now() - t0) | 0, 'ms', S.ants.length);
S.dbg = a => { const k = a.role + ' ' + a.state + '>' + a.dest + ' @' + a.lastP.toArray().map(v => Math.round(v)).join(); R_[k] = (R_[k] || 0) + 1; }; const R_ = {};
const T = +(process.argv[2] || 120); let jumps = 0, maxF = 0, badZ = 0, spin = 0; const t1 = performance.now(); let steps = 0; const prev = S.ants.map(a => a.p.clone()), pf = S.ants.map(a => a.fwd.clone()); const off = {}; let still = {};
for (let t = 0; t < T; t += 1 / 30) { S.update(1 / 30); S.pose(); steps++; S.ants.forEach((a, i) => { const d = a.p.distanceTo(prev[i]); if (d > 0.35) { jumps++; if (jumps < 6) console.log('jump', a.role, a.state, d.toFixed(2), a.p.toArray().map(v => +v.toFixed(2)).join()); } prev[i].copy(a.p); const f = Math.abs(field(a.p.x, a.p.y, a.p.z)); maxF = Math.max(maxF, f); if (f > 0.12) off[a.role] = (off[a.role] || 0) + 1; if (a.p.z > -0.31) badZ++; if (a.fwd.dot(pf[i]) < 0.6) spin++; pf[i].copy(a.fwd); }); }
console.log('ms/step', ((performance.now() - t1) / steps).toFixed(2), { jumps, maxF: maxF.toFixed(2), off, badZ, spin, rescues: S.rescues, reaches: S.reaches, maxReach: S.maxReach, noRoute: S.noRoute, lost: S.lost, leaves: S.leaves, pellets: S.pellets, eggs: S.eggs, dig: DIGS.map(d => d.done.toFixed(2)) });
const st = {}; for (const a of S.ants) { const k = a.role + ':' + a.state; st[k] = (st[k] || 0) + 1; } console.log(st);

console.log(R_);
// congestion: how many ants sit in the busiest 2 cm cell, and progress per role
{ const m = {}; for (const a of S.ants) { const k = [a.p.x, a.p.y, a.p.z].map(v => Math.round(v / 2) * 2).join(); (m[k] = m[k] || []).push(a.role[0] + (a.item ? '+' : '')); } console.log(Object.entries(m).sort((a, b) => b[1].length - a[1].length).slice(0, 7).map(([k, v]) => k + ' : ' + v.length + ' ' + v.join(' ')).join('\n')); console.log('on trail', S.ants.filter(a => a.p.y > -0.6).length); }
