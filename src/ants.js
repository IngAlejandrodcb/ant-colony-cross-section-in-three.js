// ants.js — procedural, fully GPU-animated leafcutter ants (Atta cephalotes).
// Reference frame of an ant ("ref"): origin = a.p on the ground under the body centre, +Z forward, +Y surface normal, unit = body length.
//
//   const ants = await createAnts(renderer, { max: 300, quality: 2 }); scene.add(ants.group);
//   each frame:  ants.walk(a, dist, dyaw, dt);          // optional helper: phase/gait/turn/along consistent with the real motion → no foot slip
//                ants.probeGround(a, field, 0.3);       // optional: feet follow curved tunnel floors (fills a.ground)
//                ants.set(i, a);                        // for every ant
//                ants.update(camera, { height: renderTargetHeightInPixels });   // once per rendered view, before render()
//   U.uTime must advance in seconds. renderOrder: soil 0, contact shadows 1, ants 2. ants.contact.value = strength of the contact shadows (0..1).
//   a.hideHead: 1/true hides head, eyes and mandibles but keeps the antennae (ant's-eye camera), 2 hides the antennae too.
import * as THREE from 'three';
import { U, lit, litDepth, bake, rng, clamp, sstep } from './core.js';

/* ====================================================================== */
/* 1. skeleton numbers (everything in body lengths)                        */
/* ====================================================================== */
export const BETA = 0.6;          // duty factor (share of the cycle a foot stands on the ground)
export const TURN = 1.1;          // radians of yaw per gait cycle at turn = 1
const STRIDE = 0.64, QSTRIDE = 0.40;
const TAU = Math.PI * 2;

/** worker skeleton; m: 0 = media, 1 = major (linear in every leaf: S(w)=mix(S(0),S(1),w), minims use w<0) */
function workerSpec(m) {
  const L = (a, b) => a + (b - a) * m, b = L(1, 0.88), h = L(0.93, 1.34), l = L(1, 0.93);
  const hd = (x, y, z) => [x * h, (y + 0.022) * h, (z + 0.078) * h];           // head coords -> relative to neck pivot
  return {
    m, b, h, queen: 0, stride: STRIDE,
    H: L(0.262, 0.262), neck: [0, 0.030 * b, 0.158 * b],
    mand: hd(0.060, -0.018, 0.098), ant: hd(0.034, 0.064, 0.060), eyeC: hd(0, 0.024, 0.040), tip: hd(0, -0.030, 0.196),
    scape: L(0.215, 0.235), fun: L(0.265, 0.262),
    pet: [0, -0.022 * b, -0.168 * b], pp: [0, 0.004 * b, -0.084 * b], gas: [0, 0.002 * b, -0.068 * b], gasL: L(0.268, 0.236),
    hip: [[0.034 * b, -0.040 * b, 0.092 * b], [0.030 * b, -0.052 * b, 0.004 * b], [0.028 * b, -0.050 * b, -0.082 * b]],
    foot: [[0.300, 0, 0.330], [0.405, 0, -0.030], [0.335, 0, -0.420]],
    len: [[0.080 * b, 0.262 * l, 0.208 * l, 0.190 * l], [0.058 * b, 0.290 * l, 0.232 * l, 0.212 * l], [0.066 * b, 0.352 * l, 0.312 * l, 0.262 * l]],
    pitch: 0.70, pitchCarry: -0.18,
  };
}
function queenSpec() {
  const h = 0.80, hd = (x, y, z) => [x * h, (y + 0.022) * h, (z + 0.078) * h];
  return {
    m: 0, b: 1, h, queen: 1, stride: QSTRIDE,
    H: 0.200, neck: [0, 0.000, 0.176],
    mand: hd(0.060, -0.018, 0.098), ant: hd(0.034, 0.064, 0.060), eyeC: hd(0, 0.024, 0.040), tip: hd(0, -0.030, 0.196),
    scape: 0.135, fun: 0.165,
    pet: [0, -0.040, -0.176], pp: [0, 0.004, -0.058], gas: [0, 0.004, -0.046], gasL: 0.400,
    hip: [[0.050, -0.070, 0.108], [0.048, -0.084, 0.002], [0.044, -0.076, -0.088]],
    foot: [[0.240, 0, 0.255], [0.310, 0, -0.030], [0.290, 0, -0.300]],
    len: [[0.070, 0.178, 0.140, 0.125], [0.052, 0.192, 0.152, 0.140], [0.060, 0.228, 0.200, 0.168]],
    pitch: 0.62, pitchCarry: 0.0,
  };
}
const W0 = workerSpec(0), W1 = workerSpec(1), QS = queenSpec();
/** body length → distance covered by one full gait cycle (cm) */
export function stride(size, caste = 1) { return size * (caste === 3 ? QSTRIDE : STRIDE); }

/* ====================================================================== */
/* 2. sculpting toolkit: signed distance shapes projected onto fixed grids */
/* ====================================================================== */
const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };
const ssub = (a, b, k) => -smin(-a, b, k);         // a minus b
const ell = (x, y, z, cx, cy, cz, rx, ry, rz) => { const a = (x - cx) / rx, b = (y - cy) / ry, c = (z - cz) / rz, l = Math.hypot(a, b, c), g = Math.hypot(a / rx, b / ry, c / rz); return g < 1e-6 ? -Math.min(rx, ry, rz) : l * (l - 1) / g; };
const sell = (x, y, z, cx, cy, cz, rx, ry, rz, p) => { const a = Math.abs(x - cx) / rx, b = Math.abs(y - cy) / ry, c = Math.abs(z - cz) / rz, l = Math.pow(a ** p + b ** p + c ** p, 1 / p); return (l - 1) * Math.min(rx, ry, rz) * (l < 1 ? 1 : 0.9); };
const cone = (x, y, z, ax, ay, az, bx, by, bz, r0, r1) => { const dx = bx - ax, dy = by - ay, dz = bz - az, t = clamp(((x - ax) * dx + (y - ay) * dy + (z - az) * dz) / (dx * dx + dy * dy + dz * dz)); return Math.hypot(x - ax - dx * t, y - ay - dy * t, z - az - dz * t) - (r0 + (r1 - r0) * t); };

/** heart-shaped head capsule. local: x side, y face normal (dorsal), z towards the mandibles */
function headF(m, queen) {
  const L = (a, b) => a + (b - a) * m;
  const lx = L(0.058, 0.066), lz = L(-0.044, -0.060), rx = L(0.079, 0.082), ry = L(0.066, 0.071), rz = L(0.080, 0.092), nd = queen ? 0.45 : L(0.72, 0.98);
  return (x, y, z) => {
    const ax = Math.abs(x);
    let d = ell(ax, y, z, 0, 0, 0.022, 0.104, 0.076, 0.092);
    d = smin(d, sell(ax, y, z, lx, -0.002, lz, rx, ry, rz, 2.5), 0.040);                // occipital lobes, slightly squared corners
    d = smin(d, sell(ax, y, z, 0.046, -0.010, 0.050, 0.054, 0.054, 0.066, 2.4), 0.030); // genae
    d = ssub(d, ell(ax, y, z, 0, 0.030, -0.148, 0.034 * nd, 0.11, 0.074 * nd), 0.050);  // occipital notch
    d = ssub(d, ell(ax, y, z, 0, 0.088, -0.045, 0.0050, 0.020, 0.070), 0.016);         // median furrow
    d = smin(d, ell(ax, y, z, 0.0, 0.020, 0.102, 0.040, 0.030, 0.024), 0.014);         // clypeus
    d = ssub(d, ell(ax, y, z, 0.052, 0.074, 0.050, 0.017, 0.013, 0.024), 0.014);       // antennal scrobe
    d = smin(d, cone(ax, y, z, 0.024, 0.064, 0.066, 0.034, 0.070, 0.018, 0.0085, 0.005), 0.010); // frontal carina
    d = ssub(d, ell(ax, y, z, 0, -0.082, 0.01, 0.010, 0.02, 0.09), 0.012);             // gular groove
    d = -smin(-d, 0.112 - z - 0.10 * (y - 0.01) - ax * 0.05, 0.026);                    // truncated anterior margin
    d = ssub(d, ell(ax, y, z, 0.060, -0.018, 0.120, 0.021, 0.015, 0.017), 0.010);       // mandible sockets
    d = ssub(d, ell(ax, y, z, 0.0, -0.022, 0.122, 0.040, 0.022, 0.020), 0.012);         // buccal cavity
    return d;
  };
}
const SP = [ // dorsal spines: base, direction, length, base radius   (pronotal, mesonotal, propodeal)
  { a: [0.042, 0.038, 0.098], d: [0.66, 0.66, 0.36], l: 0.086, r: 0.0120 },
  { a: [0.024, 0.066, 0.036], d: [0.40, 0.90, 0.02], l: 0.060, r: 0.0106 },
  { a: [0.022, 0.040, -0.104], d: [0.44, 0.60, -0.67], l: 0.096, r: 0.0120 },
];
function thoraxF(queen) {
  if (queen) return (x, y, z) => {
    const ax = Math.abs(x);
    let d = ell(ax, y, z, 0, 0.022, 0.040, 0.094, 0.098, 0.112);                        // mesoscutum dome
    d = smin(d, ell(ax, y, z, 0, -0.030, 0.020, 0.088, 0.082, 0.125), 0.03);            // mesopleura
    d = smin(d, ell(ax, y, z, 0, -0.012, 0.128, 0.066, 0.062, 0.046), 0.022);           // pronotal collar
    d = smin(d, ell(ax, y, z, 0, 0.066, -0.074, 0.050, 0.036, 0.040), 0.012);           // scutellum
    d = smin(d, ell(ax, y, z, 0, -0.014, -0.112, 0.062, 0.070, 0.062), 0.022);          // propodeum
    d = ssub(d, ell(ax, y, z, 0, 0.112, -0.042, 0.090, 0.036, 0.008), 0.010);           // scuto-scutellar suture
    d = ssub(d, ell(ax, y, z, 0.092, -0.030, -0.030, 0.022, 0.060, 0.0055), 0.010); d = ssub(d, ell(ax, y, z, 0.066, -0.010, 0.090, 0.030, 0.070, 0.0060), 0.010);  // mesepisternum, pronotal suture
    d = ssub(d, ell(ax, y, z, 0.046, 0.112, 0.028, 0.0045, 0.030, 0.060), 0.010);       // parapsidal lines
    d = ssub(d, ell(ax, y, z, 0.104, -0.008, 0.030, 0.020, 0.006, 0.070), 0.012);       // pleural suture
    d = smin(d, ell(ax, y, z, 0.084, 0.034, -0.010, 0.012, 0.009, 0.020), 0.010); d = ssub(d, ell(ax, y, z, 0.097, 0.030, -0.022, 0.010, 0.006, 0.013), 0.008);  // fore-wing base, torn off
    d = smin(d, ell(ax, y, z, 0.062, 0.026, -0.080, 0.012, 0.008, 0.014), 0.010);       // hind-wing base
    d = smin(d, cone(ax, y, z, 0.026, 0.026, -0.146, 0.046, 0.058, -0.176, 0.013, 0.004), 0.014);
    return smin(d, cone(ax, y, z, 0, -0.032, -0.150, 0, -0.040, -0.172, 0.036, 0.024), 0.02);
  };
  return (x, y, z) => {
    const ax = Math.abs(x);
    let d = ell(ax, y, z, 0, 0.008, 0.086, 0.062, 0.062, 0.060);                        // pronotum
    d = smin(d, cone(ax, y, z, 0, 0.022, 0.120, 0, 0.030, 0.164, 0.028, 0.019), 0.018); // neck
    d = smin(d, ell(ax, y, z, 0, 0.030, 0.026, 0.044, 0.047, 0.052), 0.016);            // mesonotum
    d = smin(d, ell(ax, y, z, 0, -0.016, 0.014, 0.046, 0.054, 0.070), 0.022);           // mesopleura
    d = smin(d, ell(ax, y, z, 0, 0.000, -0.088, 0.041, 0.050, 0.064), 0.018);           // propodeum
    d = smin(d, ell(ax, y, z, 0.026, -0.028, -0.116, 0.022, 0.023, 0.036), 0.014);      // metapleural gland bulla
    d = ssub(d, ell(ax, y, z, 0, 0.082, -0.032, 0.060, 0.030, 0.009), 0.016);           // metanotal groove
    d = ssub(d, ell(ax, y, z, 0.052, -0.004, 0.045, 0.012, 0.050, 0.0055), 0.010);      // promesopleural suture
    d = ssub(d, ell(ax, y, z, 0.050, -0.010, -0.036, 0.012, 0.050, 0.006), 0.010);
    for (const s of SP) d = smin(d, cone(ax, y, z, ...s.a, s.a[0] + s.d[0] * 0.02, s.a[1] + s.d[1] * 0.02, s.a[2] + s.d[2] * 0.02, s.r * 1.1, s.r * 0.6), 0.016);
    return smin(d, cone(ax, y, z, 0, -0.016, -0.135, 0, -0.022, -0.164, 0.025, 0.019), 0.014);
  };
}
const petF = q => { const s = q ? 1.5 : 1, l = q ? 0.72 : 1; return (x, y, z) => { const ax = Math.abs(x); x /= s; y /= s; z /= l; let d = cone(x, y, z, 0, 0, 0.004, 0, 0.004, -0.086, 0.0165, 0.0165); d = smin(d, ell(x, y, z, 0, 0.012, -0.052, 0.024, 0.027, 0.025), 0.014); return smin(d, cone(ax / s, y, z, 0.013, 0.028, -0.054, 0.020, 0.044, -0.062, 0.006, 0.002), 0.008) * Math.min(s, l); }; };
const ppF = q => { const s = q ? 1.75 : 1, l = q ? 0.72 : 1; return (x, y, z) => { x /= s; y /= s; z /= l; const ax = Math.abs(x); let d = cone(x, y, z, 0, 0, 0.004, 0, 0.002, -0.070, 0.016, 0.021); d = smin(d, ell(x, y, z, 0, 0.004, -0.038, 0.038, 0.033, 0.027), 0.014); return ssub(d, ell(ax, y, z, 0, 0.046, -0.030, 0.007, 0.016, 0.034), 0.012) * Math.min(s, l); }; };
/** gaster half-axes along s = 0..1 (front→tip) */
function gasProfile(q) {
  return s => { const e = Math.pow(Math.max(0, 1 - Math.pow(Math.abs(s * 2 - 1), 2.25)), 0.5), k = q ? 1 : 1, egg = 1 + 0.16 * Math.sin(Math.PI * (s * 0.92 + 0.08)) - 0.30 * s * s * (q ? 0.55 : 1);
    return [e * egg * (q ? 0.128 : 0.093) * k, e * egg * (q ? 0.116 : 0.083) * k, (q ? -0.012 : -0.006) * Math.sin(Math.PI * s)]; };
}

/* ---------- vertex buffer under construction ---------- */
class Buf {
  constructor() { this.p = []; this.n = []; this.bone = []; this.col = []; this.idx = []; this.hairs = []; }
  get nv() { return this.p.length / 3; }
  v(p, n, bone, col) { this.p.push(p[0], p[1], p[2]); this.n.push(n[0], n[1], n[2]); this.bone.push(...bone); this.col.push(...col); return this.nv - 1; }
  /** grid of (nu+1) rings × nv columns closed in v. at(i,j) → {p,n?,bone,col}. returns triangle range */
  grid(nu, nv, at, { capA = false, capB = false, poleA = false, poleB = false } = {}) {
    const base = this.nv, G = []; const t0 = this.idx.length;
    for (let i = 0; i <= nu; i++) for (let j = 0; j < nv; j++) G.push(at(i, j));
    const P = (i, j) => G[i * nv + ((j + nv) % nv)].p;
    const Q = (i, j) => { const g = G[i * nv + ((j + nv) % nv)]; return g.w || g.p; };
    // orientation: ring area vectors against the direction in which the rings advance
    const cen = i => { const c = [0, 0, 0]; for (let j = 0; j < nv; j++) { const a = Q(i, j); for (let k = 0; k < 3; k++) c[k] += a[k] / nv; } return c; };
    let sum = 0; for (let i = 0; i <= nu; i++) { const c = cen(i), c0 = cen(Math.max(0, i - 1)), c1 = cen(Math.min(nu, i + 1)), ax = [c1[0] - c0[0], c1[1] - c0[1], c1[2] - c0[2]]; for (let j = 0; j < nv; j++) { const a = Q(i, j), d = Q(i, j + 1), u = [a[0] - c[0], a[1] - c[1], a[2] - c[2]], v = [d[0] - c[0], d[1] - c[1], d[2] - c[2]]; sum += (u[1] * v[2] - u[2] * v[1]) * ax[0] + (u[2] * v[0] - u[0] * v[2]) * ax[1] + (u[0] * v[1] - u[1] * v[0]) * ax[2]; } }
    const f = sum > 0;
    for (let i = 0; i <= nu; i++) for (let j = 0; j < nv; j++) {
      const g = G[i * nv + j]; let n = g.n;
      if (!n) { const i0 = g.c0 ? i : Math.max(0, i - 1), i1 = g.c1 ? i : Math.min(nu, i + 1), a = Q(i0, j), b = Q(i1, j), u = Q(i, j - 1), w = Q(i, j + 1), ax = b[0] - a[0], ay = b[1] - a[1], az = b[2] - a[2], bx = w[0] - u[0], by = w[1] - u[1], bz = w[2] - u[2];
        n = [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx]; let l = Math.hypot(...n); if (l < 1e-12) { n = [0, 0, i ? -1 : 1]; l = 1; } l *= f ? -1 : 1; n = [n[0] / l, n[1] / l, n[2] / l]; }
      this.v(g.p, n, g.bone, g.col);
    }
    const T = (a, b, c) => f ? this.idx.push(a, c, b) : this.idx.push(a, b, c);
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) { const a = base + i * nv + j, b = a + nv, d = base + i * nv + (j + 1) % nv, e = d + nv; if (!(poleB && i === nu - 1)) T(a, b, e); else T(a, b, d); if (!(poleA && i === 0) && !(poleB && i === nu - 1)) T(a, e, d); }
    if (capA) for (let j = 1; j < nv - 1; j++) T(base, base + j, base + j + 1);
    if (capB) for (let j = 1; j < nv - 1; j++) T(base + nu * nv, base + nu * nv + j + 1, base + nu * nv + j);
    return [t0 / 3, this.idx.length / 3];
  }
}
const grad = (f, p, e = 0.0022) => { const x = f(p[0] + e, p[1], p[2]) - f(p[0] - e, p[1], p[2]), y = f(p[0], p[1] + e, p[2]) - f(p[0], p[1] - e, p[2]), z = f(p[0], p[1], p[2] + e) - f(p[0], p[1], p[2] - e), l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; };
const cast = (f, o, d) => { let t = 0.002; for (let i = 0; i < 60; i++) { const v = f(o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t); if (v > -0.00012) break; t += Math.max(0.00012, -v * 0.7); } return [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t]; };

/* ====================================================================== */
/* 3. the ant                                                              */
/* ====================================================================== */
// parts: 0 thorax 1 head 2 mandible 3 scape 4 funiculus 5 petiole 6 postpetiole 7 gaster 8 coxa 9 femur 10 tibia 11 tarsus
// vertex colour: r occlusion, g tint (.5 neutral, <.5 darker, >.5 paler/redder), b thinness, a material (0 cuticle .02 limbs .06 mesosoma .12 head capsule .33 mandible .66 hair 1 eye)
const MAT = { cut: 0, limb: 0.02, thorax: 0.06, head: 0.12, mand: 0.33, hair: 0.66, eye: 1 };
const DETAIL = {
  high: { head: [26, 30], thorax: [22, 18], pet: [8, 9], gas: [15, 20], eye: [4, 10], mand: 4, teeth: 7, spine: [3, 5], leg: 6, femur: 5, tibia: 4, tarsus: 5, tarSides: 5, fun: 10, funSides: 6, scapeSides: 6, scape: 5, claws: 1, hair: 1 },
  mid: { head: [12, 14], thorax: [13, 10], pet: [4, 6], gas: [8, 10], eye: [2, 6], mand: 2, teeth: 3, spine: [1, 4], leg: 5, femur: 4, tibia: 2, tarsus: 2, tarSides: 3, fun: 4, funSides: 4, scape: 2, claws: 0, hair: 0.30 },
  low: { head: [7, 8], thorax: [7, 6], pet: [2, 4], gas: [5, 7], eye: 0, mand: 2, teeth: 0, spine: [1, 3], leg: 3, femur: 2, tibia: 1, tarsus: 1, tarSides: 3, fun: 2, funSides: 3, scape: 1, claws: 0, hair: 0 },
};
function buildAnt(S, D, hairList) {
  const B = new Buf(), q = S.queen, F = { head: headF(S.m, q), thorax: thoraxF(q), pet: petF(q), pp: ppF(q) }, gp = gasProfile(q);
  const hs = S.h, bs = S.b;
  // ---- rest-pose union for baked occlusion (body frame)
  const cp = Math.cos(S.pitch), sp = Math.sin(S.pitch);
  const headInBody = (x, y, z) => { x -= S.neck[0]; y -= S.neck[1]; z -= S.neck[2]; const yy = y * cp + z * sp, zz = -y * sp + z * cp; return F.head(x / hs, yy / hs - 0.022, zz / hs - 0.078) * hs; };
  const gz = S.pet[2] + S.pp[2] + S.gas[2], gy = S.pet[1] + S.pp[1] + S.gas[1], gr = gp(0.48);
  const union = (x, y, z) => Math.min(F.thorax(x / bs, y / bs, z / bs) * bs, headInBody(x, y, z), F.pet(x / bs, (y - S.pet[1]) / bs, (z - S.pet[2]) / bs) * bs, F.pp(x / bs, (y - S.pet[1] - S.pp[1]) / bs, (z - S.pet[2] - S.pp[2]) / bs) * bs, ell(x, y, z, 0, gy, gz - S.gasL * 0.48, gr[0], gr[1], S.gasL * 0.49));
  const ao = (p, n) => { let o = 0, w = 0.5; for (let k = 1; k <= 5; k++) { const h = 0.011 * k * k * 0.42 + 0.006; o += w * Math.max(0, h - Math.max(0, union(p[0] + n[0] * h, p[1] + n[1] * h, p[2] + n[2] * h))) / h; w *= 0.75; } return clamp(1 - o * 0.62, 0.12, 1); };
  const cache = new Map();
  /** project a spherical grid (poles on z) onto the zero set of f. toBody maps local→body for AO */
  const shell = (f, [nu, nv], { c = [0, 0, 0], a = 0, sc = 1, off = [0, 0, 0], part, tint = () => 0.5, thin = () => 0, warp = u => u, body = p => p, dir = d => d, mat = MAT.cut }) =>
    B.grid(nu, nv, (i, j) => {
      const th = Math.PI * warp(i / nu), ph = TAU * (j + 0.5) / nv, s = Math.max(Math.sin(th), 1e-4), d = [s * Math.cos(ph), s * Math.sin(ph), Math.cos(th)];
      const w = cast(f, [c[0], c[1], c[2] + a * Math.cos(th)], d), n = grad(f, w), p = [(w[0] - off[0]) * sc, (w[1] - off[1]) * sc, (w[2] - off[2]) * sc];
      return { p, n, bone: [part, 0, 0, 0], col: [ao(body(p), dir(n)), tint(w, n), thin(w, n), mat] };
    }, { poleA: true, poleB: true });
  const h2b = p => [p[0] + S.neck[0], p[1] * cp - p[2] * sp + S.neck[1], p[1] * sp + p[2] * cp + S.neck[2]], hdir = p => [p[0], p[1] * cp - p[2] * sp, p[1] * sp + p[2] * cp];
  const hOff = [0, -0.022, -0.078], H = (x, y, z) => [x * hs, (y + 0.022) * hs, (z + 0.078) * hs];
  const hair = (range, n, len, o = {}) => B.hairs.push({ range, n, len, ...o });

  // ---- head capsule
  hair(shell(F.head, D.head, { c: [0, -0.004, 0.0], a: 0.012, sc: hs, off: hOff, part: 1, body: h2b, dir: hdir, mat: MAT.head,
    warp: u => u + 0.062 * (Math.sin(TAU * (u - 0.32)) + 0.9048), tint: (p, n) => 0.50 - 0.20 * sstep(0.085, 0.112, p[2]) - 0.05 * sstep(0.02, -0.05, p[1]) - 0.07 * sstep(-0.02, -0.11, p[2]) }), 170, 0.031, { back: 0.45, wool: 1 });
  // occipital + supraocular teeth, frontal lobes
  const spike = (part, base, d, l, r, [nr, ns], { tint = 0.44, thin = 0.25, mat = MAT.cut, bend = [0, 0, 0], sink = 0.25, aoB = 0.75, t0 = 0, fl = 1 } = {}) => {
    const y = new THREE.Vector3(...d).normalize(), x = new THREE.Vector3(0, 0, 1).cross(y); if (x.lengthSq() < 0.05) x.set(1, 0, 0).cross(y); x.normalize(); const z = new THREE.Vector3().crossVectors(x, y);
    return B.grid(nr, ns, (i, j) => { const u = i / nr, a = TAU * j / ns, R = r * Math.pow(1 - u * 0.985, 0.85), h = l * (u * (1 + sink) - sink), k = u * u * l;
      const o = [0, 1, 2].map(c => base[c] + y.getComponent(c) * h + (x.getComponent(c) * Math.cos(a) + z.getComponent(c) * Math.sin(a) * fl) * R + bend[c] * k);
      return { p: o, bone: [part, t0 ? t0[0] : 0, t0 ? t0[1] : 0, 0], col: [aoB + (1 - aoB) * u, tint, thin * u, mat], w: o }; }, { poleB: true });
  };
  for (const s of [1, -1]) {
    const on = (x, y, z, o = [0, 0, 0]) => { const d = new THREE.Vector3(x - o[0], y - o[1], z - o[2]).normalize().toArray(); return cast(F.head, o, d); };
    if (!q && D.eye) {
      const k = S.m ? 1.0 : 0.85; let b = on(s * 0.10, 0.030, -0.105, [s * 0.03, 0, -0.02]); spike(1, H(...b), [s * 0.45, 0.15, -0.9], 0.021 * hs * k, 0.0085 * hs, D.spine, { sink: 0.5 });
      b = on(s * 0.10, 0.075, -0.035, [s * 0.03, 0, -0.03]); spike(1, H(...b), [s * 0.6, 0.75, -0.3], 0.011 * hs, 0.0062 * hs, D.spine, { sink: 0.5 });
    }
    // compound eye
    if (D.eye) {
      const c = on(s * 0.12, 0.020, 0.034, [0, 0.004, 0.030]), n = grad(F.head, c), er = (q ? 1.35 : 1) * (1 - 0.16 * S.m), R = [0.0125 * er, 0.0205 * er, 0.0165 * er];
      const X = new THREE.Vector3(...n), Z = new THREE.Vector3(0, 0, 1).addScaledVector(X, -n[2]).normalize(), Y = new THREE.Vector3().crossVectors(Z, X);
      B.grid(D.eye[0], D.eye[1], (i, j) => { const th = (i / D.eye[0]) * 1.75, ph = TAU * j / D.eye[1], u = [Math.cos(th), Math.sin(th) * Math.sin(ph), Math.sin(th) * Math.cos(ph)];
        const pt = [0, 1, 2].map(a => c[a] - n[a] * 0.0062 + X.getComponent(a) * u[0] * R[0] + Y.getComponent(a) * u[1] * R[1] + Z.getComponent(a) * u[2] * R[2]);
        const nn = X.clone().multiplyScalar(u[0] / R[0]).addScaledVector(Y, u[1] / R[1]).addScaledVector(Z, u[2] / R[2]).normalize().toArray();
        return { p: H(...pt), n: nn, bone: [1, u[1] * th / Math.max(Math.sin(th), 1e-3), u[2] * th / Math.max(Math.sin(th), 1e-3), 0], col: [i === D.eye[0] ? 0.25 : 0.95, 0.5, 0, MAT.eye] }; }, { poleA: true });
    }
    // frontal lobe: the little flange that roofs the antennal socket
    if (D.claws) B.grid(4, 6, (i, j) => { const u = i / 4, a = TAU * j / 6, w = Math.sin(Math.PI * clamp(u * 0.9 + 0.08)), x = 0.026 + 0.010 * Math.sin(u * 2.4) + Math.cos(a) * 0.0100 * w, y = 0.0655 + Math.sin(a) * 0.0050 * w + 0.004 * w, z = 0.080 - u * 0.058; const o = H(s * x, y, z); return { p: o, w: o, bone: [1, 0, 0, 0], col: [0.85, 0.50, 0.25, MAT.cut] }; });
  }

  // ---- mandibles: flat, curved, toothed triangles that cross in front of the clypeus
  for (const s of [1, -1]) {
    const T = D.teeth, nb = D.mand, N = nb + 2 * T, bz = (a, b, c, t) => a * (1 - t) * (1 - t) + 2 * b * t * (1 - t) + c * t * t;
    const sec = D.claws ? [[0, 0], [0.16, 0.95], [0.62, 0.62], [1, 0.0], [0.66, -0.35], [0.20, -0.95]] : [[0, 0], [0.4, 0.8], [1, 0], [0.4, -0.8]];
    const rg = B.grid(N, sec.length, (i, j) => {
      const U0 = 0.24, uu = T ? clamp((i - nb) / (2 * T)) : clamp((i / N - U0) / (1 - U0)), u = T ? (i <= nb ? U0 * i / nb : U0 + (1 - U0) * uu) : i / N, k = hs * (q ? 0.95 : 1), O = [bz(0.014, 0.043, -0.062, u), bz(-0.012, 0.076, 0.116, u)], b0 = clamp(u / U0);
      // basal angle, then the masticatory margin with its row of teeth; even rows are tooth tips, odd rows the notches between them
      let I = [-0.024 - 0.036 * b0 - 0.008 * uu, -0.010 + 0.038 * b0 + 0.084 * uu]; const notch = T && i > nb && (i - nb) % 2 ? 1 : 0; if (notch) { const dp = (0.0085 + 0.0075 * uu) * (((i - nb) >> 1) % 2 ? 0.72 : 1.08); I = [I[0] + dp, I[1] + 0.0026]; } else if (T && i > nb) I[1] += 0.0022;
      const [e, y] = sec[j], th = 0.0150 * (1 - 0.72 * u) + 0.0010, x = O[0] + (I[0] - O[0]) * e, z = O[1] + (I[1] - O[1]) * e, yy = y * th - 0.022 * u * u + 0.0050 * s * u + 0.010 * e * (1 - u) * b0 - 0.006 * e * u;
      const dark = sstep(0.30, 1, u) * 0.24 + sstep(0.35, 1, e) * 0.26 * sstep(0.1, 0.3, u), o = [x * s * k, yy * k, z * k];
      return { p: o, w: o, bone: [2, s, 0, 0], col: [(0.50 + 0.50 * sstep(0, 0.35, u)) * (notch && j === 3 ? 0.6 : 1), 0.54 - dark, 0.10 + 0.25 * sstep(0.6, 1, u), MAT.mand] };
    }, { capA: true, capB: true });
    hair(rg, 5, 0.014, { back: -0.6, w: 0.7 });
  }

  // ---- antennae
  const tube = (rows, ns, bone, mat = MAT.limb, phase = 0.5) => B.grid(rows.length - 1, ns, (i, j) => { const r = rows[i], a = TAU * (j + phase) / ns, cx = Math.cos(a), cz = Math.sin(a), rx = r.r * (r.ex || 1), y = r.y - (r.t !== undefined ? r.t * r.L : 0);
    return { p: [cx * rx + (r.x || 0), y, cz * r.r + (r.z || 0)], w: [cx * rx + (r.x || 0), r.y, cz * r.r + (r.z || 0)], bone: [bone[0], bone[1], r.t !== undefined ? r.t : 0, 0], col: [r.ao ?? 1, r.tint ?? 0.5, r.thin ?? 0.1, mat] }; }, { capA: false, capB: true });
  const rad = q ? 1.12 : 1 + 0.10 * S.m;
  for (const s of [1, -1]) {
    const L = S.scape, N = D.scape, rows = [];
    if (D.claws) rows.push({ y: -0.004, r: 0.004, ao: 0.5, thin: 0.6 }, { y: 0.004, r: 0.0085 * rad, ao: 0.6, tint: 0.6, thin: 0.5 }, { y: 0.0115, r: 0.0046 * rad, ao: 0.6, tint: 0.6, thin: 0.6 });
    for (let i = 0; i <= N; i++) { const u = i / N; rows.push({ y: 0.016 + (L - 0.016) * u, r: rad * (0.0066 + 0.0032 * Math.pow(u, 1.6)), z: -0.010 * Math.sin(Math.PI * u) * (1 - u), tint: 0.52, thin: 0.22 + 0.25 * sstep(0.88, 1, u), ao: 1 }); }
    rows.push({ y: L + 0.004, r: 0.0055 * rad, tint: 0.6, thin: 0.6 });
    hair(tube(rows, D.scapeSides || D.funSides, [3, s]), 9, 0.0135, { up: 0.6, lim: 1 });
    // funiculus: 10 antennomeres thickening into a club
    const FL = S.fun, w = [1.25, 0.86, 0.84, 0.84, 0.86, 0.90, 0.95, 1.02, 1.10, 1.55], tot = w.reduce((a, b) => a + b), rr = [0.0060, 0.0055, 0.0056, 0.0058, 0.0061, 0.0066, 0.0074, 0.0086, 0.0099, 0.0104], fr = [];
    if (D.fun === 10) { let y = 0; for (let k = 0; k < 10; k++) { const l = w[k] / tot * FL, r = rr[k] * rad * 1.02; const a = 0.10 * l; fr.push({ y: y + a * 0.2, r: r * 0.74, ao: 0.55, thin: 0.6, tint: 0.62 }); if (k < 9) fr.push({ y: y + l * 0.38, r: r * 0.93, thin: 0.3, tint: 0.55 }, { y: y + l * 0.84, r, thin: 0.3, tint: 0.55 }); else fr.push({ y: y + l * 0.3, r, thin: 0.3, tint: 0.57 }, { y: y + l * 0.72, r: r * 0.86, thin: 0.35, tint: 0.60 }, { y: y + l * 0.97, r: r * 0.36, thin: 0.6, tint: 0.66 }); y += l; } }
    else for (let i = 0; i <= D.fun; i++) { const u = i / D.fun; fr.push({ y: u * FL, r: rad * (0.0066 + 0.0032 * u * u) * (i === D.fun ? 0.5 : 1), thin: 0.3, tint: 0.55 }); }
    fr.forEach(r => { r.t = clamp(r.y / FL); r.L = FL; });
    hair(tube(fr, D.funSides, [4, s]), 16, 0.0085, { up: 0.8, lim: 1, L: FL });
  }

  // ---- mesosoma + spines
  const thR = shell(F.thorax, D.thorax, { c: [0, q ? -0.004 : 0.004, 0], a: q ? 0.075 : 0.105, sc: bs, part: 0, mat: MAT.thorax, body: p => p, tint: (p, n) => 0.51 - 0.06 * sstep(0.02, -0.05, p[1]) });
  hair(thR, q ? 240 : 62, q ? 0.0145 : 0.027, { back: 0.50, w: q ? 0.8 : 1 });
  if (!q) for (const s of [1, -1]) for (const sp_ of SP) hair(spike(0, [sp_.a[0] * s * bs, sp_.a[1] * bs, sp_.a[2] * bs], [sp_.d[0] * s, sp_.d[1], sp_.d[2]], sp_.l * bs, sp_.r * bs, D.spine, { tint: 0.46, bend: [0.1 * s, -0.12, -0.16 * Math.sign(sp_.d[2] - 0.2)] }), 2, 0.016, { w: 0.6 });

  // ---- petiole, postpetiole
  hair(shell(F.pet, D.pet, { c: [0, 0.004 * (q ? 1.5 : 1), -0.042 * (q ? 0.72 : 1)], a: 0.036 * (q ? 0.72 : 1), sc: bs, part: 5, tint: () => 0.52, thin: () => 0.12, body: p => [p[0] + S.pet[0], p[1] + S.pet[1], p[2] + S.pet[2]] }), 9, 0.024, { back: 0.4 });
  hair(shell(F.pp, D.pet, { c: [0, 0.004, -0.034 * (q ? 0.72 : 1)], a: 0.026 * (q ? 0.72 : 1), sc: bs, part: 6, tint: () => 0.52, thin: () => 0.12, body: p => [p[0], p[1] + S.pet[1] + S.pp[1], p[2] + S.pet[2] + S.pp[2]] }), 13, 0.025, { back: 0.5 });

  // ---- gaster: overlapping plates. In the Myrmicinae the first tergite covers most of it
  {
    const GL = S.gasL, cuts = q ? [0, 0.46, 0.66, 0.82, 0.93, 1] : [0, 0.66, 0.81, 0.915, 1], NR = D.gas[0], ns = D.gas[1], ranges = [];
    for (let k = 0; k < cuts.length - 1; k++) {
      const a = cuts[k], b = cuts[k + 1], last = k === cuts.length - 2, n = Math.max(1, Math.round(NR * (k ? 0.13 : 0.55))), rows = [];
      for (let i = 0; i <= n; i++) { const u = i / n; rows.push({ s: a + (b - a) * (k ? u : u * 0.86 + 0.14 * u * u) - (k ? 0.012 * (1 - u) : 0), g: k ? (q ? 0.955 : 0.975) + (q ? 0.045 : 0.025) * sstep(0, 0.6, u) : 1, e: k ? 0.45 + 0.55 * u : 1, pale: 0, b: Math.pow(Math.abs((k ? u : 0.5 + u * 0.5) - 0.55) / 0.5, 2) }); }
      if (D.claws && !last) { const e = rows[rows.length - 1]; e.pale = q ? 0.6 : 0.35; rows.push({ s: b + 0.0035, g: 0.985, e: 0.9, pale: q ? 1.6 : 1, b: e.b }, { s: b + 0.001, g: 0.945, e: 0.15, pale: 0.6, b: e.b }); }
      if (k === 0) rows[0].s = 0.004;
      ranges.push(B.grid(rows.length - 1, ns, (i, j) => {
        const r = rows[i], ph = TAU * (j + 0.5) / ns, [rx, ry, cy] = gp(clamp(r.s, 0.003, 0.9985)), c = Math.cos(ph), sn = Math.sin(ph);
        const bul = 1 - (q ? 0.040 : 0.014) * r.b, seam = D.claws ? 1 - 0.022 * Math.exp(-Math.pow((sn + 0.30) / 0.10, 2)) : 1, sag = q ? 1 + 0.05 * Math.max(0, -sn) : 1, x = c * rx * r.g * bul * seam * bs, y = (sn * ry * r.g * bul * seam * sag + cy) * bs, z = -r.s * GL;
        return { p: [x, y, z], w: [x, y, z], bone: [7, 0, r.s, 0], col: [Math.min(r.e, ao([x, y + gy, z + gz], [c * 0.8, sn * 0.8, r.s < 0.2 ? 0.6 : 0])) * (1 - 0.25 * Math.exp(-Math.pow((sn + 0.30) / 0.12, 2))), 0.43 - 0.03 * (k > 0) + 0.08 * r.pale + (q ? 0.04 : 0), 0.04 + 0.25 * r.pale, MAT.cut] };
      }, { poleB: last }));
    }
    hair([ranges[0][0], ranges[ranges.length - 1][1]], q ? 380 : 135, q ? 0.0135 : 0.023, { back: 0.75, w: q ? 0.8 : 1 });
  }

  // ---- legs
  for (let k = 0; k < 6; k++) {
    const pr = k >> 1, [Lc, Lf, Lt, Ls] = S.len[pr], ns = D.leg, R = rad * [0.94, 1, 1.05][pr] * (q ? 1.05 : 1), hi = D.claws;
    // coxa
    hair(tube(hi ? [{ y: -0.022, r: 0.012 * R, ao: 0.35 }, { y: 0, r: 0.0215 * R, ao: 0.45 }, { y: Lc * 0.4, r: 0.0205 * R, ao: 0.7 }, { y: Lc * 0.85, r: 0.0135 * R, ao: 0.8, thin: 0.3 }, { y: Lc + 0.004, r: 0.0085 * R, ao: 0.7, thin: 0.6, tint: 0.62 }] : [{ y: -0.01, r: 0.019 * R, ao: 0.45 }, { y: Lc * 0.4, r: 0.0205 * R, ao: 0.7 }, { y: Lc, r: 0.010 * R, ao: 0.8, tint: 0.56 }], ns, [8, k]), 3, 0.017, { up: 0.4, lim: 1 });
    // trochanter + femur
    let rows = hi ? [{ y: -0.007, r: 0.006 * R, thin: 0.7, tint: 0.62, ao: 0.6 }, { y: 0.004, r: 0.0112 * R, thin: 0.5, tint: 0.6, ao: 0.75 }, { y: 0.020, r: 0.0108 * R, thin: 0.4, tint: 0.58, ao: 0.85 }, { y: 0.0275, r: 0.0072 * R, thin: 0.75, tint: 0.64, ao: 0.6 }] : [];
    const fy0 = hi ? 0.032 : 0;
    for (let i = 0; i <= D.femur; i++) { const u = i / D.femur, r = 0.0070 + 0.0084 * Math.pow(Math.sin(Math.PI * Math.pow(u, 0.62) * 0.94 + 0.10), 1.3); rows.push({ y: fy0 + (Lf - fy0) * u, r: r * R, z: 0.012 * Math.sin(Math.PI * u) * Lf / 0.3, thin: 0.14 + 0.3 * sstep(0.85, 1, u) + 0.2 * sstep(0.15, 0, u), tint: 0.50 + 0.12 * sstep(0.86, 1, u) + 0.08 * sstep(0.2, 0, u) }); }
    if (hi) rows.push({ y: Lf + 0.004, r: 0.0088 * R, thin: 0.6, tint: 0.70 }, { y: Lf + 0.0085, r: 0.004 * R, thin: 0.7, tint: 0.72 });
    hair(tube(rows, ns, [9, k]), 13, 0.0155, { up: 0.75, lim: 1 });
    // tibia
    rows = hi ? [{ y: -0.004, r: 0.005 * R, thin: 0.7, tint: 0.62 }, { y: 0.006, r: 0.0082 * R, thin: 0.6, tint: 0.70 }, { y: 0.017, r: 0.0054 * R, thin: 0.6, tint: 0.66, z: 0.001 }] : [];
    const ty0 = hi ? 0.026 : 0;
    for (let i = 0; i <= D.tibia; i++) { const u = i / D.tibia; rows.push({ y: ty0 + (Lt - ty0) * u, r: R * (0.0052 + 0.0052 * Math.pow(Math.sin(Math.PI * Math.min(1, 0.10 + 0.72 * u)), 1.2) - 0.0010 * sstep(0.85, 1, u)), z: 0.007 * Math.sin(Math.PI * u) * Lt / 0.3, ex: 0.86, thin: 0.30 + 0.25 * sstep(0.85, 1, u), tint: 0.54 }); }
    if (hi) rows.push({ y: Lt + 0.003, r: 0.0045 * R, thin: 0.7, tint: 0.62 });
    hair(tube(rows, ns, [10, k]), 16, 0.0155, { up: 0.85, lim: 1 });
    if (hi) spike(10, [0.002, Lt - 0.004, -0.007 * R], [0.12, 0.85, -0.5], 0.024 * (pr ? 0.8 : 1.15), 0.0024, [2, 3], { tint: 0.6, thin: 0.8, t0: [k, 0], sink: 0.1, aoB: 1 });
    // tarsus: five tarsomeres
    rows = [];
    if (hi) { const w = [0.47, 0.17, 0.13, 0.09, 0.14]; let y = 0; w.forEach((f, a) => { const l = f * Ls, r = R * (0.0060 - 0.0004 * a); rows.push({ y: y + l * 0.04, r: r * 0.62, thin: 0.75, tint: 0.62, ao: 0.8 }); if (a === 0) rows.push({ y: y + l * 0.4, r: r * 0.86, thin: 0.5, tint: 0.57 }); rows.push({ y: y + l * 0.93, r: r * (a === 4 ? 1.02 : 1.12), thin: 0.5, tint: 0.57 }); y += l; }); rows.push({ y: Ls, r: 0.0032 * R, thin: 0.8, tint: 0.6 }); }
    else for (let i = 0; i <= D.tarsus; i++) rows.push({ y: Ls * i / D.tarsus, r: R * (0.0062 - 0.0018 * i / D.tarsus), thin: 0.5, tint: 0.57 });
    rows.forEach(r => { r.t = clamp(r.y / Ls); r.L = Ls; });
    hair(tube(rows, D.tarSides, [11, k]), 12, 0.0110, { up: 0.95, lim: 1, L: Ls });
    if (hi) for (const s of [1, -1]) spike(11, [0.002 * s, -0.001, 0.001], [0.62 * s, 0.75, 0.25], 0.0135, 0.0022, [3, 3], { tint: 0.4, thin: 0.6, bend: [0.0 * s, 0.1, -0.95], t0: [k, 1], sink: 0.1, aoB: 1 });
  }

  // ---- setae: small cards standing in the cuticle, each carrying up to six curved hairs that are drawn (antialiased) in the fragment shader
  if (D.hair) {
    const r = rng(4242), I = B.idx, P = B.p, N = B.n; const list = hairList || [];
    if (!hairList) for (const h of B.hairs) {
      const [t0, t1] = h.range, A = []; let s = 0;
      for (let t = t0; t < t1; t++) { const a = I[t * 3] * 3, b = I[t * 3 + 1] * 3, c = I[t * 3 + 2] * 3, wv = [0, 1, 2].map(k => [P[a + k], P[b + k], P[c + k]]); const u = wv.map(v => v[1] - v[0]), v = wv.map(v => v[2] - v[0]); s += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) + (h.L ? 1e-7 : 0); A.push(s); }
      const n = Math.round(h.n * D.hair);
      for (let i = 0; i < n; i++) { const x = (i + r()) / n * s; let t = A.findIndex(v => v >= x); if (t < 0) t = 0; let a = r(), b = r(); if (a + b > 1) { a = 1 - a; b = 1 - b; } list.push({ t: t + t0, a, b, l: h.len * (0.80 + 0.75 * r() * r()), w: (h.lim ? 0.044 : 0.072) * (h.w || 1), back: h.back || 0, up: h.up || 0, lim: h.lim, L: h.L, wool: h.wool, r: [r() - 0.5, r() - 0.5, r() - 0.5], sd: 1 + Math.floor(r() * 200) }); }
    }
    for (const h of list) {
      const a = I[h.t * 3], b = I[h.t * 3 + 1], c = I[h.t * 3 + 2], mix = (A, k, st = 3) => A[a * st + k] * (1 - h.a - h.b) + A[b * st + k] * h.a + A[c * st + k] * h.b;
      const bone = [B.bone[a * 4], B.bone[a * 4 + 1], mix(B.bone, 2, 4), h.sd], p = [0, 1, 2].map(k => mix(P, k)), n = new THREE.Vector3(mix(N, 0), mix(N, 1), mix(N, 2)).normalize(), ao_ = Math.min(1, mix(B.col, 0, 4) + 0.1);
      const lean = new THREE.Vector3(0, h.lim ? 1 : 0, h.lim ? 0 : -1); lean.addScaledVector(n, -lean.dot(n)); const T = h.lim ? lean.clone().normalize() : new THREE.Vector3().crossVectors(n, lean).normalize().applyAxisAngle(n, h.r[0] * 3.0);
      const d = n.clone().addScaledVector(lean, h.lim ? h.up : h.back * 1.5).add(new THREE.Vector3(h.r[0], h.r[1], h.r[2]).multiplyScalar(0.85)).normalize(), L = h.l * (0.85 + 0.15 * hs) * (h.wool ? 1 + 0.25 * S.m : 1), w = h.w * 0.5;
      const at = (s, v) => { const o = [p[0] - n.x * 0.0024 + d.x * L * v, p[1] - n.y * 0.0024 + d.y * L * v, p[2] - n.z * 0.0024 + d.z * L * v], bn = [...bone]; if (h.L) bn[2] = clamp(bn[2] + s * w / h.L); else { o[0] += T.x * w * s; o[1] += T.y * w * s; o[2] += T.z * w * s; } return B.v(o, n.toArray(), bn, [ao_, s * 0.5 + 0.5, v, MAT.hair]); };
      const v0 = at(-1, 0), v1 = at(1, 0), v2 = at(-1, 1), v3 = at(1, 1); I.push(v0, v1, v3, v0, v3, v2);
    }
    B.hairList = list;
  }
  return B;
}
function makeGeometry(S0, S1, D, hairMul = 1) {
  D = { ...D, hair: D.hair * hairMul };
  const a = buildAnt(S0, D), b = S1 ? buildAnt(S1, D, a.hairList) : a, n = a.nv, g = new THREE.InstancedBufferGeometry();
  if (b.nv !== n) throw new Error('ant morph mismatch ' + n + ' ' + b.nv);
  const mo = new Float32Array(n * 3); for (let i = 0; i < n * 3; i++) mo[i] = b.p[i] - a.p[i];
  const i8 = A => { const o = new Int8Array(n * 4); for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) o[i * 4 + k] = Math.round(clamp(A[i * 3 + k], -1, 1) * 127); return new THREE.BufferAttribute(o, 4, true); };
  const u8 = new Uint8Array(n * 4); for (let i = 0; i < n * 4; i++) u8[i] = Math.round(clamp(a.col[i]) * 255);
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(a.p), 3)); g.setAttribute('normal', i8(a.n));
  g.setAttribute('aMorph', new THREE.BufferAttribute(mo, 3)); g.setAttribute('aMorphN', i8(b.n)); g.setAttribute('aCol', new THREE.BufferAttribute(u8, 4, true));
  g.setAttribute('aBone', new THREE.BufferAttribute(new Float32Array(a.bone), 4)); g.setIndex(new THREE.BufferAttribute(n < 65536 ? new Uint16Array(a.idx) : new Uint32Array(a.idx), 1));
  g.userData.tris = a.idx.length / 3; return g;
}

/* ====================================================================== */
/* 4. animation — GLSL and its JS twin. Keep the two in step!              */
/* ====================================================================== */
const fl = x => { const s = (+x).toFixed(5); return s.includes('.') ? s : s + '.'; };
const v3 = v => `vec3(${v.map(fl).join(',')})`, v4 = v => `vec4(${v.map(fl).join(',')})`;
function glslSkeleton(A, B) {
  B = B || A; const m1 = (n, a, b) => `#define ${n} mix(${fl(a)},${fl(b)},gW)\n`, m3 = (n, a, b) => `#define ${n} mix(${v3(a)},${v3(b)},gW)\n`;
  const arr = (n, k, f) => `vec${f === v4 ? 4 : 3} ${n}(int i){ return i==0?mix(${f(A[k][0])},${f(B[k][0])},gW):i==1?mix(${f(A[k][1])},${f(B[k][1])},gW):mix(${f(A[k][2])},${f(B[k][2])},gW); }\n`;
  return m1('K_H', A.H, B.H) + m3('K_NECK', A.neck, B.neck) + m3('K_MAND', A.mand, B.mand) + m3('K_ANT', A.ant, B.ant) + m1('K_SC', A.scape, B.scape) + m1('K_FU', A.fun, B.fun) + m3('K_PET', A.pet, B.pet) + m3('K_PP', A.pp, B.pp) + m3('K_GAS', A.gas, B.gas) + m1('K_GL', A.gasL, B.gasL)
    + m1('K_PIT', A.pitch, B.pitch) + m1('K_PITC', A.pitchCarry, B.pitchCarry) + `#define K_STR ${fl(A.stride)}\n#define K_BETA ${fl(BETA)}\n#define K_TURN ${fl(TURN)}\n#define K_Q ${fl(A.queen)}\n`
    + arr('kHip', 'hip', v3) + arr('kFoot', 'foot', v3) + arr('kLen', 'len', v4);
}
const GLSL_ANIM = /* glsl */`
attribute vec4 aBone; attribute vec3 aMorph; attribute vec4 aMorphN; attribute vec4 aCol;
attribute vec4 iA,iB,iC,iD,iE,iG;   // iA p,size  iB q  iC phase,gait,carry,alert  iD turn,seed,tone,lay  iE morph,hide,forward(-1..1),caste  iG ground heights L,R,F,B
varying vec3 vRest,vRx,vRy; varying vec4 vMat,vInd; varying float vOwn; uniform float uPx;   // uPx: size of a pixel at distance 1
float gW,gPh,gGait,gCar,gAl,gTurn,gS,gLay,gT;
SKELETON
mat3 rX(float a){float c=cos(a),s=sin(a);return mat3(1.,0.,0.,0.,c,s,0.,-s,c);}
mat3 rY(float a){float c=cos(a),s=sin(a);return mat3(c,0.,-s,0.,1.,0.,s,0.,c);}
mat3 rZ(float a){float c=cos(a),s=sin(a);return mat3(c,s,0.,-s,c,0.,0.,0.,1.);}
mat3 frm(vec3 y,vec3 h){vec3 z=normalize(h-y*dot(h,y));return mat3(cross(y,z),y,z);}
vec3 qrot(vec4 q,vec3 v){return v+2.*cross(q.xyz,cross(q.xyz,v)+q.w*v);}
float hh(float p){p=fract(p*.1031);p*=p+33.33;p*=p+p;return fract(p);}
float gnd(vec2 f){return dot(vec2(f.x>0.?iG.x:iG.y,f.y>0.?iG.z:iG.w),f*f)*4.93827;}
void bodyPose(out vec3 B,out mat3 R){
  float a=6.2831853*gPh,id=1.-gGait;
  B=vec3(.011*sin(a)*gGait+.005*sin(gT*.61+gS)*id, K_H+.007*cos(2.*a+.6)*gGait+.006*sin(gT*.83+gS*2.1)*id+.030*gAl-.010*gCar+.030*K_Q*iD.w, 0.);
  R=rY(.045*sin(a+.5)*gGait+.10*gTurn+.030*sin(gT*.37+gS*1.7)*id)*rX(-.03-.13*gAl-.05*gCar+.014*sin(2.*a)*gGait+.02*sin(gT*.53+gS)*id)*rZ(.035*sin(a+1.2)*gGait+.012*sin(gT*.47+gS*3.)*id);
}
void headAng(out float yaw,out float pit,out float rol){
  float k=(1.-.65*gCar)*(1.-.35*gGait)*(1.-.6*K_Q),a=6.2831853*gPh;
  yaw=(.20*sin(gT*.83+gS)+.11*sin(gT*2.13+gS*2.3))*k+.38*gTurn;
  pit=mix(K_PIT,K_PITC,gCar)-.22*gAl+(.09*sin(gT*1.07+gS*1.3)+.04*sin(gT*2.9+gS))*k+.025*cos(2.*a)*gGait;
  rol=.06*sin(gT*.71+gS*3.1)*k;
}
vec3 footPos(int k,out float air){
  int pr=k/2; float sd=(k%2==0)?1.:-1.; vec3 h=kFoot(pr); h.x*=sd;
  float off=(((pr+(k%2))%2==0)?0.:.5)+.035*float(pr); float ph=fract(gPh+off),tau; air=0.;
  if(ph<K_BETA) tau=ph-K_BETA*.5;
  else { float u=(ph-K_BETA)/(1.-K_BETA),u2=u*u,u3=u2*u; tau=(4.*u3-6.*u2+1.)*K_BETA*.5+(2.*u3-3.*u2+u)*(1.-K_BETA); air=sin(3.14159265*u)*gGait; }
  tau*=gGait; float w=gTurn*K_TURN,a=w*tau,d=K_STR*tau*iE.z;
  vec2 P=abs(a)<.001?vec2(d*a*.5,d):vec2(d*(1.-cos(a))/a,d*sin(a)/a);
  vec2 q=vec2(h.x,h.z)-P; float c=cos(a),s=sin(a); vec3 f=vec3(q.x*c-q.y*s,0.,q.x*s+q.y*c);
  float id=1.-gGait;                                                      // standing: every few seconds a leg is lifted and set down again
  if(id>.001){ float e=gT*(.16+.05*hh(gS+float(k)))+hh(gS*3.+float(k)*1.7)*9.,n=floor(e),u=clamp(fract(e)/.07,0.,1.),m=u*u*(3.-2.*u);
    vec2 o0=vec2(hh(n+gS*7.+float(k)*3.),hh(n*1.7+gS*5.+float(k)*5.))-.5,o1=vec2(hh(n+1.+gS*7.+float(k)*3.),hh((n+1.)*1.7+gS*5.+float(k)*5.))-.5;
    f.xz+=mix(o0,o1,m)*vec2(.06,.08)*id; air=max(air,sin(3.14159265*u)*.55*id*step(u,.999)); }
  f.y=gnd(f.xz)+.082*air*(1.-.35*K_Q)+.004;
  if(pr==0&&id>.001){                                                     // front legs: cleaning the antennae and mouthparts
    float g=smoothstep(.80,.93,sin(gT*.29+gS*5.+sd*1.57))*id*id*(1.-gCar)*(1.-gAl)*(1.-K_Q)*step(iE.y,.5);
    f=mix(f,vec3(sd*(.050+.018*sin(gT*9.)),K_H-.075+.030*sin(gT*9.+1.),.345+.020*cos(gT*9.)),g); air=max(air,g); }
  return f;
}
/** full transform. gives world position + world normal */
void antVert(vec3 pos,vec3 nor,out vec3 P,out vec3 N){
  gW=iE.x; gPh=iC.x; gGait=iC.y; gCar=iC.z; gAl=iC.w; gTurn=iD.x; gS=iD.y*97.; gLay=iD.w*(1.-.68*K_Q); gT=uTime+iD.y*53.;
  vec3 l=pos+aMorph*gW,n=normalize(mix(nor,aMorphN.xyz,gW)); vRest=l*iA.w; if(aCol.a>.9) vRest=vec3(aBone.y,aBone.z,0.);
  int part=int(aBone.x+.5);
  #ifndef ANT_DEPTH
  if((part==3||part==4||part>=8)&&aBone.w<.5) l.xz*=clamp(uPx*length(cameraPosition-iA.xyz)*.42/(.0085*iA.w),1.,2.2);   // far away, limbs never get thinner than about a pixel: no shimmering dots
  #endif
  float sd=aBone.y,t=aBone.z,a=6.2831853*gPh; vec3 B,O; mat3 Rb,R; bodyPose(B,Rb); O=B; R=Rb; bool hide=false;
  if(part>=1&&part<=4){
    float yw,pt,rl; headAng(yw,pt,rl); mat3 Ry=Rb*rY(yw),Rh=Ry*rX(pt)*rZ(rl); vec3 Nk=B+Rb*K_NECK;
    if(part==1){ O=Nk; R=Rh; hide=iE.y>.5; }
    else if(part==2){ float op=mix(.13+.10*max(0.,sin(gT*.9+gS*1.9))*(1.-gGait*.5),.16,gCar); op=mix(op,.80+.10*sin(gT*3.1+gS),gAl*(1.-.8*gCar)); O=Nk+Rh*(vec3(sd,1.,1.)*K_MAND); R=Rh*rY(sd*op); hide=iE.y>.5; }
    else {
      float ts=gT*(1.+.35*gAl)+sd*1.9, s1=sin(ts*2.3+gS),s2=sin(ts*3.7+gS*1.7),s3=sin(ts*1.31+gS*.7), tap=sin(ts*8.3+gS*2.);
      float gr=(part>0)?smoothstep(.80,.93,sin(gT*.29+gS*5.+sd*1.57))*(1.-gGait)*(1.-gGait)*(1.-gCar)*(1.-gAl)*(1.-K_Q)*step(iE.y,.5):0.;
      vec3 sc=vec3(.60+.15*s1+.30*gAl, .24+.17*s3+.12*s2+.22*gAl+.16*gCar, .74+.18*s2-.10*s1);
      vec3 fu=vec3(.04+.24*s3+.12*s1+.30*gAl, -.70+.28*s2+.12*tap+.35*gAl+.10*gCar, .62+.22*s1);
      sc=mix(sc,vec3(.45,.10,.86),gr); fu=mix(fu,vec3(-.42,-.86,.10),gr);
      sc.x*=sd; fu.x*=sd; sc=Ry*normalize(sc); fu=Ry*normalize(fu); O=Nk+Rh*(vec3(sd,1.,1.)*K_ANT); hide=iE.y>1.5;
      if(part==3){ R=frm(sc,vec3(0.,1.,0.)); if(iE.y>.5){ l.xz*=.42+.58*smoothstep(.0,.7,l.y/K_SC); if(l.y<.014) l=vec3(l.x,0.,l.z)+(Rh*vec3(sd*.015,.045,-.32))*R; vRest=l*iA.w; } }   // ant's-eye view: the scape base runs back over the lens
      else { vRest.y+=t*K_FU*iA.w; vec3 be=vec3(0.,-.22+.16*s1,0.)+Ry*vec3(sd*.10*s2,0.,.20); float L=K_FU; O+=sc*K_SC+L*(t*fu+.5*t*t*be); R=frm(normalize(fu+t*be),sc); }
    }
  } else if(part>=5&&part<=7){
    float sw=-.16*gTurn-.035*sin(a+.5)*gGait,br=sin(gT*1.9+gS); mat3 R1=Rb*rY(sw*.5)*rX(.05+.02*sin(gT*.7+gS)-.12*gLay+.10*gAl); O=B+Rb*K_PET; R=R1;
    if(part>=6){ O+=R1*K_PP; R1=R1*rY(sw*.5)*rX(-.10-.18*gLay); R=R1; }
    if(part==7){ O+=R1*K_GAS; R=R1*rY(sw*.6)*rX(-.06+.022*sin(gT*1.13+gS*2.)-.16*gLay-.02*cos(2.*a)*gGait); float p=1.+.012*br*(1.-t)+K_Q*.014*sin(gT*1.4-t*5.); l.xy*=p;
      float c=gLay*.75; l.y-=c*t*t*K_GL*.55; n.z-=0.; n=normalize(vec3(n.x,n.y+n.z*c*t*-1.1,n.z+n.y*c*t*1.1)); l.z*=1.+.02*gLay*sin(gT*2.2)*t; }
  } else if(part>=8){
    int k=int(sd+.5),pr=k/2; float s=(k%2==0)?1.:-1.,air; vec4 L=kLen(pr); vec3 F=footPos(k,air),hp=kHip(pr); hp.x*=s; vec3 Hp=B+Rb*hp,up=vec3(0.,1.,0.);
    vec3 ou=F-Hp; ou.y=0.; ou=normalize(ou); vec3 cx=normalize(vec3(s*.30,-1.,0.)+ou*.50),K=Hp+cx*L.x;
    vec3 of=F-K; of.y=0.; of=normalize(of);
    vec3 A=F+L.w*(mix(vec3(0.,.40,0.)-of*.845,vec3(0.,.66,0.)-of*.66,air)); vec3 C=F+L.w*(mix(vec3(0.,.03,0.)-of*.44,vec3(0.,.22,0.)-of*.40,air));
    vec3 d=A-K; float D=length(d),mxL=(L.y+L.z)*.992; if(D>mxL){ A=K+d*(mxL/D); D=mxL; } d=normalize(d);
    vec3 pole=normalize(up+of*.10+vec3(s*.12,0.,0.)); float q=(L.y*L.y-L.z*L.z+D*D)/(2.*D),h=sqrt(max(L.y*L.y-q*q,1e-6)); vec3 pn=normalize(pole-d*dot(pole,d)),Kn=K+d*q+pn*h;
    if(part==8){ O=Hp; R=frm(cx,ou); }
    else if(part==9){ O=K; R=frm(normalize(Kn-K),pn); }
    else if(part==10){ O=Kn; R=frm(normalize(A-Kn),pn+of*.5); }
    else { vRest.y+=t*L.w*iA.w; float m=1.-t; O=m*m*A+2.*t*m*C+t*t*F; R=frm(normalize(m*(C-A)+t*(F-C)+1e-5),up+of*.3); }
  }
  P=O+R*l; N=R*n; float sz=iA.w; if(hide) P=O;
  P=iA.xyz+qrot(iB,P)*sz; N=qrot(iB,N); vRx=qrot(iB,R[0]); vRy=qrot(iB,R[1]);
  #ifndef ANT_DEPTH
  if(part==3||part==4||part>=8){ vRest=vec3(vRest.x,vRest.z,-vRest.y); vRy=qrot(iB,R[2]); }   // limbs: the texture's fibre axis runs along the limb
  if(aBone.w>.5) vRest=vec3(aCol.g,aCol.b/max(smoothstep(.10,.34,length(cameraPosition-P)/sz),.02),aBone.w);   // hair card: u, v, seed
  #else
  if(aBone.w>.5) P=iA.xyz+qrot(iB,O)*sz;
  #endif
  vOwn=iE.y>.1?((part==3||part==4)?.06:sz):0.;   // her own antennae stay whole right up to the lens
  vMat=aCol; vMat.r*=mix(.62,1.,smoothstep(-.95,.25,dot(N,qrot(iB,vec3(0.,1.,0.)))*(1.-step(.5,aCol.a)*step(aCol.a,.9)))); vInd=vec4(iD.y,iD.z,iE.w,sz);
}
vec3 antP;
`;
const VN = 'vec3 antN; antVert(position,normal,antP,antN); objectNormal=antN;', VT = 'transformed=antP;';

/* JS twin of bodyPose/headAng — used for the anchors */
const _m = () => new THREE.Matrix4(), _RB = _m(), _RX = _m(), _RY = _m(), _RZ = _m(), _RH = _m(), _B = new THREE.Vector3(), _v = new THREE.Vector3(), _one = new THREE.Vector3(1, 1, 1), _ref = _m(), _q = new THREE.Quaternion();
const morphOf = a => a.caste === 3 ? 0 : (a.caste === 2 ? 0.98 : a.caste === 0 ? -0.42 : 0.06) + ((a.seed || 0) - 0.5) * 0.16;
const mixS = (a, k, i) => { if (a.caste === 3) return i === undefined ? QS[k] : QS[k][i]; const w = morphOf(a), x = i === undefined ? W0[k] : W0[k][i], y = i === undefined ? W1[k] : W1[k][i]; return x + (y - x) * w; };
function bodyPoseJS(a, T) {
  const s = Math.sin, c = Math.cos, g = a.gait || 0, id = 1 - g, al = a.alert || 0, ca = a.carry || 0, S = (a.seed || 0) * 97, A = TAU * ((a.phase || 0) % 1);
  _B.set(0.011 * s(A) * g + 0.005 * s(T * 0.61 + S) * id, mixS(a, 'H') + 0.007 * c(2 * A + 0.6) * g + 0.006 * s(T * 0.83 + S * 2.1) * id + 0.030 * al - 0.010 * ca + (a.caste === 3 ? 0.030 * (a.lay || 0) : 0), 0);
  _RB.makeRotationY(0.045 * s(A + 0.5) * g + 0.10 * (a.turn || 0) + 0.030 * s(T * 0.37 + S * 1.7) * id).multiply(_RX.makeRotationX(-0.03 - 0.13 * al - 0.05 * ca + 0.014 * s(2 * A) * g + 0.02 * s(T * 0.53 + S) * id)).multiply(_RZ.makeRotationZ(0.035 * s(A + 1.2) * g + 0.012 * s(T * 0.47 + S * 3) * id));
}
function headPoseJS(a, T, neutral) {   // → _B = neck position (ref frame), _RH = head rotation (ref frame)
  bodyPoseJS(a, T);
  const s = Math.sin, g = a.gait || 0, ca = a.carry || 0, S = (a.seed || 0) * 97, A = TAU * ((a.phase || 0) % 1), k = (1 - 0.65 * ca) * (1 - 0.35 * g) * (a.caste === 3 ? 0.4 : 1), p0 = mixS(a, 'pitch'), p1 = mixS(a, 'pitchCarry');
  const yaw = (0.20 * s(T * 0.83 + S) + 0.11 * s(T * 2.13 + S * 2.3)) * k + 0.38 * (a.turn || 0);
  const pit = p0 + (p1 - p0) * ca - 0.22 * (a.alert || 0) + (0.09 * s(T * 1.07 + S * 1.3) + 0.04 * s(T * 2.9 + S)) * k + 0.025 * Math.cos(2 * A) * g;
  const rol = 0.06 * s(T * 0.71 + S * 3.1) * k;
  _B.add(_v.set(mixS(a, 'neck', 0), mixS(a, 'neck', 1), mixS(a, 'neck', 2)).applyMatrix4(_RB));
  _RH.copy(_RB).multiply(_RY.makeRotationY(yaw)); const Ryaw = _RY.copy(_RH);
  _RH.multiply(_RX.makeRotationX(pit)).multiply(_RZ.makeRotationZ(rol)); return { pit, Ryaw };
}
/** stance/swing foot in the ref frame, body lengths. JS twin of footPos for gait = 1 (idle shuffling ignored) */
export function footLocal(a, k, out = new THREE.Vector3()) {
  const pr = k >> 1, sd = k % 2 ? -1 : 1, F0 = a.caste === 3 ? QS.foot[pr] : W0.foot[pr], g = a.gait ?? 1, hx = F0[0] * sd, hz = F0[2], S = a.caste === 3 ? QSTRIDE : STRIDE;
  const off = ((pr + (k % 2)) % 2 ? 0.5 : 0) + 0.035 * pr; let ph = (a.phase + off) % 1, tau, air = 0; if (ph < 0) ph += 1;
  if (ph < BETA) tau = ph - BETA / 2; else { const u = (ph - BETA) / (1 - BETA), u2 = u * u, u3 = u2 * u; tau = (4 * u3 - 6 * u2 + 1) * BETA * 0.5 + (2 * u3 - 3 * u2 + u) * (1 - BETA); air = Math.sin(Math.PI * u) * g; }
  tau *= g; const w = (a.turn || 0) * TURN, A = w * tau, d = S * tau * (a.along ?? 1), px = Math.abs(A) < 1e-3 ? d * A * 0.5 : d * (1 - Math.cos(A)) / A, pz = Math.abs(A) < 1e-3 ? d : d * Math.sin(A) / A;
  const x = hx - px, z = hz - pz, c = Math.cos(A), s = Math.sin(A); out.set(x * c - z * s, 0.082 * air * (a.caste === 3 ? 0.65 : 1) + 0.004, x * s + z * c); out.stance = ph < BETA; return out;
}

/* ====================================================================== */
/* 5. material                                                             */
/* ====================================================================== */
const CUTICLE = /* glsl */`
vec2 hp(vec2 i,float n){i=mod(i,n);return h22(i+3.1);}
vec3 vor(vec2 p,float n){vec2 i=floor(p),f=fract(p);float a=9.,b=9.,id=0.;for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec2 g=vec2(x,y),o=hp(i+g,n);float d=length(g+o-f);if(d<a){b=a;a=d;id=o.x;}else if(d<b)b=d;}return vec3(a,b,id);}
float vnp(vec2 p,float n){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h21(mod(i,n)),h21(mod(i+vec2(1,0),n)),f.x),mix(h21(mod(i+vec2(0,1),n)),h21(mod(i+vec2(1,1),n)),f.x),f.y);}
// short appressed hairs (pubescence) lying along +v: x = coverage
float strokes(vec2 u,float nx,float ny,float k){ vec2 p=u*vec2(nx,ny),i=floor(p); float m=0.; for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){ vec2 g=i+vec2(x,y),r=h22(mod(g,vec2(nx,ny))+k); vec2 d=p-g-.2-.6*r; float l=d.y/(.34+.24*r.x); d.x-=d.y*(r.y-.5)*.9+(r.x-.5)*.5*d.y*d.y; m=max(m,smoothstep(.10,.045,abs(d.x)/(1.1-.5*l))*step(abs(l),1.)*smoothstep(1.,.55,abs(l))); } return m; }
// finely reticulate-granular sculpture with scattered seta sockets
float H(vec2 u,out float st){ vec3 c=vor(u*44.,44.); float net=smoothstep(.0,.40,c.y-c.x); float h=net*.50+.20*(1.-c.x);
  h+=.26*vnp(u*21.+3.,21.)+.22*vnp(u*88.,88.);
  vec3 s=vor(u*8.+.4,8.); h-=.8*smoothstep(.10,.04,s.x); h+=.45*smoothstep(.09,.0,abs(s.x-.14)); st=max(strokes(u,26.,9.,1.7),strokes(u+.37,21.,7.,9.1)); return h+st*.22; }
void main(){ float e=1./RES,st,s2; float h=H(vUv,st),hx=H(vUv+vec2(e,0.),s2),hy=H(vUv+vec2(0.,e),s2); vec2 g=vec2(h-hx,h-hy)*(RES/512.)*2.1;
  o=vec4(clamp(g*.5+.5,0.,1.),clamp(h*.52,0.,1.),st); }`;

const MOTTLE = /* glsl */`
float vnp(vec2 p,float n){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h21(mod(i,n)),h21(mod(i+vec2(1,0),n)),f.x),mix(h21(mod(i+vec2(0,1),n)),h21(mod(i+vec2(1,1),n)),f.x),f.y);}
float H(vec2 u){return .5*vnp(u*5.,5.)+.28*vnp(u*11.+2.3,11.)+.16*vnp(u*23.+5.1,23.)+.10*vnp(u*47.,47.);}
void main(){ float e=1./256.; float h=H(vUv); vec2 g=vec2(h-H(vUv+vec2(e,0.)),h-H(vUv+vec2(0.,e)))*9.; o=vec4(clamp(g*.5+.5,0.,1.),h,smoothstep(.55,.85,vnp(vUv*61.,61.)*.55+.45*vnp(vUv*9.+.7,9.))); }`;
/** compound eye centre in head units, for the socket shading */
const eyeCentre = S => { const d = new THREE.Vector3(0.12, 0.016, 0.004).normalize().toArray(); return new THREE.Vector3(...cast(headF(S.m, S.queen), [0, 0.004, 0.030], d)); };
function antMaterial(tex, skel, queen, quality) {
  const uniforms = { uClear: U.uClear, tCut: tex.cut, tMot: tex.mot, uPx: tex.px, ...skel.eye };
  const vertPars = GLSL_ANIM.replace('SKELETON', skel.glsl);
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, metalness: 0, side: THREE.DoubleSide, shadowSide: THREE.BackSide, alphaToCoverage: quality > 0,
    // hair coverage travels in alpha (alpha-to-coverage). Colour is written as usual, the target's own alpha is left alone so nothing behind the canvas shines through
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.ZeroFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor }); if (quality < 1) mat.defines = { HAIR_CLIP: 1 }; if (queen) mat.defines = { ...mat.defines, QUEEN: 1 };
  lit(mat, {
    transl: true, uniforms, vertPars, vertNormal: VN, vert: VT,
    fragPars: /* glsl */`
      varying vec3 vRest,vRx,vRy; varying vec4 vMat,vInd; varying float vOwn; uniform float uClear; uniform sampler2D tCut,tMot; uniform vec3 uEyeA,uEyeB;
      vec3 aRx,aRy,aRz,aNw; vec4 aT0,aT1; vec3 aDn; float aEye,aHair,aMand,aHead,aGrain,aGroove,aFuzz,aFar;
      // triplanar with the fibre axis (v) along local z on the flanks and the back
      vec4 triP(sampler2D s,vec3 p,vec3 w,out vec3 dn){ vec4 a=texture(s,p.yz),b=texture(s,p.xz+.37),c=texture(s,p.xy+.71);
        vec2 ga=a.xy*2.-1.,gb=b.xy*2.-1.,gc=c.xy*2.-1.; dn=vec3(0.,ga)*w.x+vec3(gb.x,0.,gb.y)*w.y+vec3(gc,0.)*w.z; return a*w.x+b*w.y+c*w.z; }
      // coverage of up to six curved, tapering setae on a card; gu, gv = screen gradients of the card coordinates
      float setae(vec2 uv,float sd,vec2 gu,vec2 gv,float n,out float tip){ float c=0.; tip=0.;
        for(int i=0;i<6;i++){ float f=float(i); if(f>=n) break; vec3 r=fract(vec3(.1031,.1030,.0973)*(sd*7.31+f*3.17)); r+=dot(r,r.yzx+33.33); r=fract((r.xxy+r.yzz)*r.zyx);
          float ln=.45+.55*r.y,v=uv.y/ln; if(v>1.) continue; float px=max(length(gu-(r.z-.5)*(.34+.80*v)/ln*gv),1e-4),x=.5+((f+.1+.8*r.x)/n-.5)*.62+(r.z-.5)*(.34*v+.40*v*v),w=.0105*(1.-.88*v*v),keep=smoothstep(0.,.28,min(1.,2.4*w/px)*1.28-fract(r.x*7.7+r.z*3.1)),k=clamp((max(w,px*.62)-abs(uv.x-x))/px+.5,0.,1.)*keep;   // far away hairs drop out one by one instead of all turning to haze
         
          if(k>c){ c=k; tip=v; } } return c; }`,
    color: /* glsl */`
      { aRx=normalize(vRx); aRy=normalize(vRy-aRx*dot(vRy,aRx)); aRz=cross(aRx,aRy); aNw=normalize((vec4(normalize(vNormal),0.)*viewMatrix).xyz);
        aEye=step(.9,vMat.a); aHair=step(.5,vMat.a)*(1.-aEye); aMand=step(.2,vMat.a)*(1.-aEye)*(1.-aHair); aHead=step(.09,vMat.a)*step(vMat.a,.2);
        if(!gl_FrontFacing&&aHair<.5) discard;                                  // only the hair cards are two-sided (keeps the ant's-eye camera free of its own inner shell)
        if(uClear>0.&&vOwn<.05&&smoothstep(uClear*.45,uClear,length(vViewPosition))<=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))) discard;   // nothing presses against the lens
        if(vOwn>.05&&uClear>0.&&length(vViewPosition)<.15*vOwn) discard;                    // and her own skull never shows when we look out through her eyes
        float seed=vInd.x,tone=vInd.y,caste=vInd.z,f1=fract(seed*13.7),f2=fract(seed*37.3),tip=0.; vec2 hgx=dFdx(vRest.xy),hgy=dFdy(vRest.xy);
        if(aHair>.5){ float k=setae(vRest.xy,floor(vRest.z+.5),vec2(hgx.x,hgy.x),vec2(hgx.y,hgy.y),caste<.5?3.:caste<1.5?4.:6.,tip);
          #ifdef HAIR_CLIP
          if(k<.42) discard;
          #else
          if(k<.10) discard; diffuseColor.a=k;
          #endif
        }
        vec3 rn=vec3(dot(aNw,aRx),dot(aNw,aRy),dot(aNw,aRz)),tw=pow(abs(rn),vec3(4.)); tw/=(tw.x+tw.y+tw.z);
        // under extreme magnification the sculpture would turn into scales, so it is faded there
        vec3 d0,d1,pr=vRest*(vInd.z>2.5?4.6:7.5); float limb=step(.01,vMat.a)*step(vMat.a,.028); float fp=max(length(dFdx(pr)),length(dFdy(pr))); aFar=smoothstep(.06,.26,fp); aGrain=1.-smoothstep(.02,.13,fp*4.); aT0=triP(tCut,pr,tw,d0); aT1=triP(tMot,vRest*3.1+.13,tw,d1); aDn=(d0*1.25*mix(.30-.12*limb,1.,smoothstep(.001,.011,fp))*(1.-.25*limb)+d1*.34*(1.-.5*limb))*(1.-aEye)*(1.-aHair); aGroove=0.; float sock=0.;
        aFuzz=aT0.a*(1.-aMand)*(1.-aEye)*(1.-aHair);
        if(aHead>.5){ // sutures of the face, drawn analytically: frontoclypeal suture, median line, ring round the antennal socket, eye socket
          float hs=vInd.z<.5?.758:vInd.z<1.5?.955:vInd.z<2.5?1.332:.80; vec3 h=vRest/(vInd.w*hs)-vec3(0.,.022,.078); float ax=abs(h.x),fr=smoothstep(.0,.03,h.y);
          float a=ax<.026?.071+.9*ax*ax*10.:.0772+(ax-.026)*.62, l1=(h.z-a)*smoothstep(.066,.05,ax), l2=ax+smoothstep(.0,-.02,h.z+.03)*.01, l3=length(h.xz-vec2(sign(h.x)*.041,.058))-.0125;
          float g1=exp(-l1*l1*3.2e5)*step(ax,.062),g2=exp(-l2*l2*6e5)*smoothstep(.055,.03,h.z)*.7,g3=exp(-l3*l3*4e5)*.8; aGroove=clamp(max(max(g1,g2),g3)*fr,0.,1.);
          aDn.z+=fr*g1*sign(l1)*-.55; aDn.x+=fr*g2*sign(h.x)*-.4;
          float el=length(vec3(ax,h.yz)-mix(uEyeA,uEyeB,clamp((hs-.93)/.41,0.,1.))); sock=smoothstep(.0330,.0185,el); aDn+=normalize(vec3(sign(h.x)*.2,h.yz-uEyeA.yz))*smoothstep(.034,.028,el)*smoothstep(.019,.024,el)*.45;
          // fine lengthwise rugae on the cheeks and beside the frontal carinae
          float rg=smoothstep(.005,.045,h.z)*smoothstep(.115,.09,h.z)*(1.-sock),ph=(ax*1.+h.y*.8)*620.+2.5*aT1.b,rf=smoothstep(1.6,.5,fwidth(ph)); aDn+=vec3(sign(h.x),.8,0.)*cos(ph)*.30*rg*rf; aGroove=max(aGroove,rg*rf*.22*(.5-.5*sin(ph))); }
        #ifdef QUEEN
        if(vMat.a>.03&&vMat.a<.09){ vec3 h=vRest/vInd.w; float ax=abs(h.x),up=smoothstep(.02,.05,h.y);
          float l1=h.z+.040-ax*ax*2.5,l2=ax-(.040+.06*(h.z-.02)),l3=ax*step(.02,h.z),l4=h.y-.020-.12*(h.z-.03),l5=h.z+.104+ax*.15;   // scuto-scutellar, parapsidal, median, pleural, metanotal lines
          float g=max(max(exp(-l1*l1*2.2e5),exp(-l5*l5*2.2e5)),max(exp(-l2*l2*5e5)*smoothstep(-.03,0.,h.z)*smoothstep(.10,.07,h.z)*.7,exp(-l3*l3*9e5)*.4*smoothstep(.05,.07,h.z)))*up; g=max(g,exp(-l4*l4*1.6e5)*smoothstep(.05,.07,ax)*.40*smoothstep(-.02,.03,h.z));
          vec2 w1=(h.zy-vec2(-.012,.050))/vec2(.021,.0115),w2=(h.zy-vec2(-.070,.040))/vec2(.014,.009); float s1=min(length(w1),length(w2)),sd1=step(.03,ax); aGroove=clamp(g+sd1*smoothstep(1.25,.35,s1+.5*(aT1.b-.5))*.22,0.,1.); }
        #endif
        // callow amber → red-brown forager → dark mahogany
        vec3 cal=vec3(.165,.062,.0130),red=mix(vec3(.036,.0113,.0032),vec3(.060,.0210,.0058),f1),mah=mix(vec3(.0130,.0041,.0013),vec3(.0225,.0078,.0024),f2); if(caste>2.5) mah*=.72;
        float dk=clamp(tone*1.05-.12+(caste>2.5?.26:caste>1.5?.20:0.)+(f1-.5)*.35,0.,1.);
        vec3 c=mix(cal,red,smoothstep(.0,.30,tone)); c=mix(c,mah,smoothstep(.35,1.,dk));
        float ti=vMat.g*2.-1.; c*=ti<0.?exp2(ti*3.4):1.+ti*1.7; c=mix(c,c*vec3(1.16,1.04,.86),clamp(ti*2.,0.,1.));
        c*=mix(.62,1.42,smoothstep(.28,.72,aT1.b))*(1.+1.1*(aT0.b-.45)); c=mix(c,c*vec3(.68,.58,.55),aT1.a*.6);                 // mottling, pigment in the pits
        c*=mix(1.,.45,aMand*smoothstep(.45,.12,vMat.g));
        vec3 dust=vec3(.12,.060,.028); float du=aT1.a*smoothstep(.3,.7,aT0.b)*.12; c=mix(c,dust,du*(1.-aMand)*smoothstep(.1,.5,tone));  // soil dust clinging to the cuticle
        vec3 gold=mix(vec3(.22,.085,.024),vec3(.30,.140,.050),f2)*(.60+.40*smoothstep(.9,.2,tone));
        float nv=clamp(dot(aNw,normalize(cameraPosition-vW)),0.,1.),fz=aFuzz*aFuzz*mix(.5,1.,smoothstep(.001,.011,fp))*mix(.22,.30,step(2.5,caste))*(1.-.6*aHead)*(.35+1.3*pow(1.-nv,1.5)); c=mix(c,gold,fz);
        c=mix(c,c*1.3+gold*.12,pow(1.-nv,3.)*.6*(1.-aMand)*(1.-aEye)*(1.-.8*aFar));   // pubescence seen edge-on
        c*=1.-.42*aFar*limb;                                                      // pixel-thin legs read dark, as they do through a lens
        c*=1.-.62*aGroove; c*=1.-.72*sock; c=mix(c,gold*mix(.25,.95,tip),aHair); c=mix(c,vec3(.010,.0075,.006),aEye); diffuseColor.rgb=max(c,vec3(.0015)); }`,
    rough: /* glsl */`roughnessFactor=mix(mix(.60,vInd.z>2.5?.36:.41,aGrain)+.24*(.5-aT0.b)+.24*(aT1.b-.5)+.15*aFuzz,mix(.54,.41,aGrain),aMand); roughnessFactor=mix(roughnessFactor,.42,aHair); roughnessFactor=mix(roughnessFactor,.16,aEye);`,
    normal: /* glsl */`
      { vec3 g=aDn*(.72-.14*aHead)*mix(1.,.45,aMand); vec3 nw=aNw-(aRx*g.x+aRy*g.y+aRz*g.z);
        if(aEye>.5){ // hexagonal facets, each one a small lens
          vec2 h=vRest.xy*4.1; const vec2 s=vec2(1.,1.732); vec2 a=mod(h,s)-s*.5,b=mod(h-s*.5,s)-s*.5,q=dot(a,a)<dot(b,b)?a:b; float px=fwidth(h.x)+fwidth(h.y),k=smoothstep(.75,.25,px); nw+=(aRy*q.x+aRz*q.y)*1.5*k; diffuseColor.rgb*=1.-.6*k*smoothstep(.36,.5,length(q)); }
        if(aHair>.5) nw=aNw*.75+normalize(cameraPosition-vW)*.6;
        normal=viewDirFromWorld(nw); }`,
    light: /* glsl */`
      { float th=mix(vMat.b,1.,aHair); float mr=max(vMat.r,0.),ao0=1.25*pow(mr,1.5),bn=.80*smoothstep(.45,-.9,aNw.y)*sqrt(mr);   // bn: light bounced up from the ground, or the shaded side turns into a black hole
        gAO=(ao0+bn)*mix(1.,.50+.80*aT0.b,.9*(1.-aHair)*(1.-aEye)); gSpecOcc=mix(vMat.r,1.,.2)*(1.-aGroove*.7)*(ao0+.35*bn)/max(ao0+bn,1e-4);
        vec3 am=mix(vec3(.58,.21,.050),vec3(.80,.36,.10),smoothstep(.5,.1,vInd.y)); float dkk=mix(1.,.35,smoothstep(.4,1.,vInd.y+(vInd.z>1.5?.25:0.)));
        float thin=th*smoothstep(3.2,.7,vInd.w); gTrans=am*thin*mix(.42,.20,aHair)*dkk*(1.-aEye)*(1.-.6*aFar); gSSS=diffuseColor.rgb*vec3(.50,.34,.22)*(1.-aEye); gWrap=.35; }`,
    // the film of hairs and pigmented microsculpture swallows most of the cool ambient sheen; what is left is warm. Direct glints stay.
    // the extra warm share of the indirect light is what neighbours, soil and the cuticle itself throw back: without it an ant in the shade is a black hole.
    end: /* glsl */`{ vec3 w=mix(vec3(.92,.66,.48),vec3(1.),aEye); w=mix(w,vec3(.60,.52,.46),aMand); float dh=mix(vInd.z>2.5?.86:.96,.35,aHair); dh=mix(dh,1.,aEye); dh=mix(dh,.62,aMand); w*=dh; outgoingLight=totalDiffuse+reflectedLight.indirectDiffuse*vec3(1.65,1.2,.9)*(1.-.65*vMat.b)*(1.-aEye)*(1.-.6*aHair)+dh*mix(1.,.2,aHair)*reflectedLight.directSpecular*mix(vec3(1.25,1.06,.86),vec3(1.),max(aEye,aMand))+reflectedLight.indirectSpecular*w; }`,
  });
  const dep = litDepth({ uniforms, vertPars: '#define ANT_DEPTH\n' + vertPars, vertNormal: VN, vert: VT });
  return { mat, dep };
}

/* ====================================================================== */
/* 6. public object                                                        */
/* ====================================================================== */
const REC = 24;   // floats per instance
export async function createAnts(renderer, { max = 300, quality = 2 } = {}) {
  const group = new THREE.Group(); group.name = 'ants'; group.matrixAutoUpdate = false;
  const px = { value: 0.001 }, res = quality > 0 ? 1024 : 512, rt = bake(renderer, res, res, CUTICLE.replaceAll('RES', res + '.')), rt2 = bake(renderer, 256, 256, MOTTLE), tex = { cut: { value: rt.texture }, mot: { value: rt2.texture }, px }, contact = { value: 0.8 };
  const hq = [0.35, 0.6, 0.8, 0.81][quality] ?? 0.8;   // 0.81 is the most that stays inside 9k triangles
  const worker = antMaterial(tex, { glsl: glslSkeleton(W0, W1), eye: { uEyeA: { value: eyeCentre(W0) }, uEyeB: { value: eyeCentre(W1) } } }, false, quality), queen = antMaterial(tex, { glsl: glslSkeleton(QS), eye: { uEyeA: { value: eyeCentre(QS) }, uEyeB: { value: eyeCentre(QS) } } }, true, quality);
  const mk = (geo, m, cap) => {
    const ib = new THREE.InstancedInterleavedBuffer(new Float32Array(cap * REC), REC, 1); ib.setUsage(THREE.DynamicDrawUsage);
    ['iA', 'iB', 'iC', 'iD', 'iE', 'iG'].forEach((n, i) => geo.setAttribute(n, new THREE.InterleavedBufferAttribute(ib, 4, i * 4)));
    geo.instanceCount = 0; const mesh = new THREE.Mesh(geo, m.mat); mesh.customDepthMaterial = m.dep; mesh.frustumCulled = false; mesh.castShadow = mesh.receiveShadow = true; mesh.matrixAutoUpdate = false; mesh.visible = false; group.add(mesh);
    return { mesh, geo, ib, cap, n: 0, tris: geo.userData.tris };
  };
  // soft contact shadow under every ant: one instanced, ground-hugging patch that multiplies the soil. Drawn after the soil (renderOrder 0) and before the ants (2)
  const cg = new THREE.InstancedBufferGeometry(), pl = new THREE.PlaneGeometry(1.3, 1.5, 8, 9); pl.rotateX(-Math.PI / 2); pl.translate(0, 0, -0.10); cg.setIndex(pl.index); cg.setAttribute('position', pl.attributes.position);
  const cm = side => new THREE.ShaderMaterial({ uniforms: { uTime: U.uTime, uPx: px, uStrength: contact }, transparent: false, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor, toneMapped: false,
    vertexShader: `uniform float uTime; varying vec2 vP; varying vec4 vF0,vF1,vF2; varying vec3 vK,vA,vB;\n#define ANT_DEPTH\n` + GLSL_ANIM.replace('SKELETON', side) + `void main(){ gW=iE.x; gPh=iC.x; gGait=iC.y; gCar=iC.z; gAl=iC.w; gTurn=iD.x; gS=iD.y*97.; gLay=iD.w; gT=uTime+iD.y*53.; float a[6]; vec3 f[6]; for(int k=0;k<6;k++) f[k]=footPos(k,a[k]);
      vF0=vec4(f[0].xz,f[1].xz); vF1=vec4(f[2].xz,f[3].xz); vF2=vec4(f[4].xz,f[5].xz); vK=vec3(K_GL,K_Q,0.); vA=1.-vec3(a[0],a[1],a[2]); vB=1.-vec3(a[3],a[4],a[5]); vP=position.xz; vec3 p=vec3(position.x,0.,position.z); p.y=gnd(p.xz)+.01; p=iA.xyz+qrot(iB,p)*iA.w; vec3 V=cameraPosition-p; p+=normalize(V)*min(length(V)*.2,.07*iA.w+.015); gl_Position=projectionMatrix*viewMatrix*vec4(p,1.); }`,
    fragmentShader: `uniform float uStrength; varying vec2 vP; varying vec4 vF0,vF1,vF2; varying vec3 vK,vA,vB; float g(vec2 d,float s){return exp(-dot(d,d)*s);}
      void main(){ vec2 p=vP; float b=.55*g(p*vec2(1.25,.80),20.)+.50*g((p-vec2(0.,-.40-vK.y*.02))*vec2(1.15-.25*vK.y,.95-.2*vK.y),26.)+.36*g((p-vec2(0.,.27))*vec2(1.,1.2),34.)+vK.y*.25*g(p*vec2(1.,.7),14.);
      float f=dot(vA*vA,vec3(g(p-vF0.xy,1500.),g(p-vF0.zw,1500.),g(p-vF1.xy,1500.)))+dot(vB*vB,vec3(g(p-vF1.zw,1500.),g(p-vF2.xy,1500.),g(p-vF2.zw,1500.)));
      float e=smoothstep(.65,.45,abs(p.x))*smoothstep(.75,.55,abs(p.y+.10)); float k=clamp((b*.75+f*.42)*uStrength*e,0.,.85); gl_FragColor=vec4(vec3(1.-k)*vec3(1.,1.-.05*k,1.-.09*k),1.); }` });
  const pause = () => new Promise(r => setTimeout(r, 0));
  const lods = []; for (const k of ['high', 'mid', 'low']) { lods.push(mk(makeGeometry(W0, W1, DETAIL[k], hq), worker, max)); await pause(); }
  const qD = { ...DETAIL.high, head: [24, 28], thorax: [38, 34], gas: [26, 32], leg: 8 };
  const qlods = [mk(makeGeometry(QS, null, qD, hq * 1.2), queen, 4), mk(makeGeometry(QS, null, DETAIL.mid, 0), queen, 4)];
  const cls = [[W0, W1, max], [QS, null, 4]].map(([a, b, cap]) => { const g = new THREE.InstancedBufferGeometry(); g.setIndex(cg.index); g.setAttribute('position', cg.attributes.position); const c = mk(g, { mat: cm(glslSkeleton(a, b)), dep: undefined }, cap); c.tris = 144; c.mesh.castShadow = c.mesh.receiveShadow = false; c.mesh.renderOrder = 1; c.mesh.name = 'antContact'; return c; });
  for (const l of [...lods, ...qlods]) l.mesh.renderOrder = 2;
  const M = new Float32Array(max * REC), kind = new Int8Array(max).fill(-1), last = new Int8Array(max).fill(2); let top = 0;
  // px thresholds: above [0] → high, above [1] → mid
  const TH = [[420, 110], [300, 95], [230, 80], [170, 60]][quality] || [230, 80];
  const all = [...lods, ...qlods, ...cls];
  const fr = new THREE.Frustum(), pm = _m(), sph = new THREE.Sphere(), size = new THREE.Vector2(), cp = new THREE.Vector3();

  function set(i, a) {
    if (i >= max) return; if (i >= top) top = i + 1;
    if (a.hide) { kind[i] = -1; return; }
    kind[i] = a.caste === 3 ? 1 : 0; const o = i * REC, s = a.size, g = a.ground;
    M[o] = a.p.x; M[o + 1] = a.p.y; M[o + 2] = a.p.z; M[o + 3] = s; M[o + 4] = a.q.x; M[o + 5] = a.q.y; M[o + 6] = a.q.z; M[o + 7] = a.q.w;
    M[o + 8] = a.phase - Math.floor(a.phase); M[o + 9] = a.gait || 0; M[o + 10] = a.carry || 0; M[o + 11] = a.alert || 0;
    M[o + 12] = a.turn || 0; M[o + 13] = a.seed || 0; M[o + 14] = a.tone ?? 0.6; M[o + 15] = a.lay || 0;
    M[o + 16] = morphOf(a); M[o + 17] = +a.hideHead || (a.own ? 0.25 : 0); M[o + 18] = a.along ?? 1; M[o + 19] = a.caste;
    if (g) { M[o + 20] = g[0] / s; M[o + 21] = g[1] / s; M[o + 22] = g[2] / s; M[o + 23] = g[3] / s; } else M[o + 20] = M[o + 21] = M[o + 22] = M[o + 23] = 0;
    for (let k = 0; k < REC; k++) if (!(Math.abs(M[o + k]) < 1e6)) { if (k < 8) { kind[i] = -1; return; } M[o + k] = k === 18 ? 1 : 0; }   // one bad number must never blow a pose apart
  }
  /** sort the ants into LOD buffers for this camera. Call once per rendered view, before renderer.render() */
  function update(camera, { lodScale = 1, height, noCull = false } = {}) {
    camera.updateMatrixWorld(); camera.matrixWorldInverse.copy(camera.matrixWorld).invert(); fr.setFromProjectionMatrix(pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)); cp.setFromMatrixPosition(camera.matrixWorld);
    renderer.getDrawingBufferSize(size); const hpx = height || size.y, f = camera.projectionMatrix.elements[5] * 0.5 * hpx * lodScale; px.value = 2 / (camera.projectionMatrix.elements[5] * hpx);
    for (const l of all) l.n = 0;
    for (let i = 0; i < top; i++) {
      if (kind[i] < 0) continue; const o = i * REC, s = M[o + 3]; sph.center.set(M[o], M[o + 1], M[o + 2]); sph.radius = s * 1.1 + 0.35;
      if (!noCull && !fr.intersectsSphere(sph)) continue;
      const pxl = f * s / Math.max(0.05, sph.center.distanceTo(cp)); let L;
      if (kind[i] === 1) { L = qlods[pxl > TH[0] * 0.8 ? 0 : 1]; }
      else { const h = last[i], t0 = TH[0] * (h === 0 ? 0.9 : 1.08), t1 = TH[1] * (h <= 1 ? 0.9 : 1.08), k = pxl > t0 ? 0 : pxl > t1 ? 1 : 2; last[i] = k; L = lods[k]; }
      if (L.n >= L.cap) continue; const A = L.ib.array; for (let k = 0, d = L.n * REC; k < REC; k++) A[d + k] = M[o + k]; L.n++;
      const cl = cls[kind[i]]; if (pxl > 14 && cl.n < cl.cap) { const C = cl.ib.array; for (let k = 0, d = cl.n * REC; k < REC; k++) C[d + k] = M[o + k]; cl.n++; }
    }
    for (const l of all) { l.geo.instanceCount = l.n; l.mesh.visible = l.n > 0; if (l.n) { l.ib.clearUpdateRanges(); l.ib.addUpdateRange(0, l.n * REC); l.ib.needsUpdate = true; } }
  }
  /** optional helper: keep gait, phase, turn and along (forward share of the stride, -1..1) consistent with a real displacement so that stance feet stay planted.
   *  dist: signed distance travelled along +Z (cm), dyaw: heading change about +Y (rad, + = left), dt: seconds */
  function walk(a, dist, dyaw, dt) {
    const S = stride(a.size, a.caste), need = Math.max(Math.abs(dist) / S, Math.abs(dyaw) / TURN), moving = need / Math.max(dt, 1e-4) > 0.08, k = Math.min(1, dt * (moving ? 9 : 5)); a.gait += ((moving ? 1 : 0) - a.gait) * k; if (!moving && a.gait < 0.01) a.gait = 0;
    if (need < 1e-7) { a.turn += (0 - a.turn) * k; return; } a.phase += need / Math.max(0.4, a.gait); const s = Math.min(1, dt * 7); a.turn += (clamp(dyaw / TURN / need, -1, 1) - a.turn) * s; a.along = (a.along ?? 1) + (clamp(dist / S / need, -1, 1) - (a.along ?? 1)) * s;
  }
  const T = a => U.uTime.value + (a.seed || 0) * 53;
  const toWorld = (a, out) => { const s = a.size, e = out.elements; _ref.makeRotationFromQuaternion(a.q); const x = e[12] * s, y = e[13] * s, z = e[14] * s; out.setPosition(0, 0, 0); out.premultiply(_ref); _v.set(x, y, z).applyQuaternion(a.q).add(a.p); return out.setPosition(_v); };
  /** where a carried object is clamped: mandible tips; +Z body-forward, +Y body-up when the head is held still */
  function carryAnchor(a, out) {
    headPoseJS(a, T(a)); _v.set(mixS(a, 'tip', 0), mixS(a, 'tip', 1), mixS(a, 'tip', 2)).applyMatrix4(_RH).add(_B); const px_ = _v.x, py = _v.y, pz = _v.z;
    out.copy(_RH).multiply(_RX.makeRotationX(-mixS(a, 'pitchCarry') * (a.carry || 0) - mixS(a, 'pitch') * (1 - (a.carry || 0)))); out.setPosition(px_, py, pz); return toWorld(a, out);
  }
  /** between the eyes; +Z along the line of sight (body-forward with the head's scanning motion, resting pitch removed).
   *  back/up (body lengths) pull the camera behind/above the brow so that the ant's own antennae frame the picture (try .04,-.02) */
  function headAnchor(a, out, back = 0, up = 0) {
    const { pit } = headPoseJS(a, T(a)); _v.set(mixS(a, 'eyeC', 0), mixS(a, 'eyeC', 1), mixS(a, 'eyeC', 2)).applyMatrix4(_RH).add(_B); const px_ = _v.x, py = _v.y, pz = _v.z;
    out.copy(_RH).multiply(_RX.makeRotationX(-(mixS(a, 'pitch') + (mixS(a, 'pitchCarry') - mixS(a, 'pitch')) * (a.carry || 0)))); const e = out.elements; out.setPosition(px_ + e[4] * up - e[8] * back, py + e[5] * up - e[9] * back, pz + e[6] * up - e[10] * back); return toWorld(a, out);
  }
  /** optional: fill a.ground = [left,right,front,back] = height (cm) of the real surface above the tangent plane at 0.45·size, so feet follow curved tunnels. field>0 = air */
  function probeGround(a, field, blend = 1) {
    const s = a.size, r = 0.45 * s, g = a.ground || (a.ground = [0, 0, 0, 0]), n = _v.set(0, 1, 0).applyQuaternion(a.q), nx = n.x, ny = n.y, nz = n.z;
    for (let k = 0; k < 4; k++) { _B.set(k === 0 ? r : k === 1 ? -r : 0, 0, k === 2 ? r : k === 3 ? -r : 0).applyQuaternion(a.q).add(a.p); let h = 0.42 * s;
      for (let j = 0; j < 7; j++) { const d = field(_B.x + nx * h, _B.y + ny * h, _B.z + nz * h); h -= d * 0.9; if (Math.abs(d) < 0.006) break; if (h < -0.3 * s) { h = -0.3 * s; break; } }
      g[k] += (clamp(h, -0.25 * s, 0.40 * s) - g[k]) * blend; }
    return g;
  }
  const info = () => ({ high: lods[0].tris, mid: lods[1].tris, low: lods[2].tris, queen: qlods[0].tris, queenMid: qlods[1].tris, drawn: [...lods, ...qlods].map(l => l.n) });
  function dispose() { for (const l of all) l.geo.dispose(); for (const c of cls) c.mesh.material.dispose(); for (const m of [worker, queen]) { m.mat.dispose(); m.dep.dispose(); } rt.dispose(); rt2.dispose(); }
  return { group, contact, walk, set, update, carryAnchor, headAnchor, stride, footLocal, probeGround, info, dispose };
}
