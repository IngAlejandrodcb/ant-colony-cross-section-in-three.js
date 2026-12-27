// world.js — the nest: signed-distance grid, carved mesh, cut face, light volume, navigation graph.
import * as THREE from 'three';
import { GRID, U, lit, litDepth, bake, groundH, baseGround, noise3, clamp, sstep, GLSL_NOISE, GLSL_STRATA, ENTRANCES } from './core.js';

const { x0, y0, z0, h, nx, ny, nz } = GRID;
const SX = 1, SY = nx, SZ = nx * ny;
const BAND = 1.4;

/* ================= layout ================= */
// type: garden | nursery | royal | midden | guard | new
export const CHAMBERS = [
  { id: 'nursery', type: 'nursery', c: [-13.2, -6.9, -1.05], r: [4.5, 2.35, 3.0] },
  { id: 'gardenA', type: 'garden', c: [9.4, -7.7, -1.1], r: [5.0, 3.0, 3.4] },
  { id: 'royal', type: 'royal', c: [-3.8, -14.3, -1.15], r: [5.5, 3.2, 3.6] },
  { id: 'gardenB', type: 'garden', c: [-17.8, -16.5, -1.0], r: [4.4, 2.8, 3.2] },
  { id: 'gardenC', type: 'garden', c: [15.4, -15.9, -1.0], r: [4.0, 2.5, 3.0] },
  { id: 'midden', type: 'midden', c: [6.4, -21.9, -1.0], r: [4.7, 2.2, 3.1] },
  { id: 'guard', type: 'guard', c: [4.0, -3.7, -0.7], r: [1.9, 1.05, 1.5] },
];
// tunnels: from node → to node, control points, radius
const T = [
  { a: 'ent', b: 'j1', r: 0.95, p: [[-3.0, 2.6, -0.75], [-3.05, 1.2, -0.75], [-3.4, -0.4, -0.55], [-2.7, -2.4, -0.6], [-2.0, -4.6, -0.55]] },
  { a: 'j1', b: 'nursery', r: 0.82, p: [[-2.0, -4.6, -0.55], [-4.6, -5.75, -0.45], [-7.3, -5.3, -0.55], [-9.6, -6.5, -0.7], [-13.2, -7.6, -1.0]] },
  { a: 'j1', b: 'guard', r: 0.74, p: [[-2.0, -4.6, -0.55], [0.2, -4.35, -0.45], [2.0, -4.3, -0.5], [4.0, -3.9, -0.7]] },
  { a: 'j1', b: 'gardenA', r: 0.86, p: [[-2.0, -4.6, -0.55], [0.4, -6.7, -0.5], [3.2, -8.0, -0.45], [5.4, -7.9, -0.7], [9.4, -8.2, -1.0]] },
  { a: 'j1', b: 'royal', r: 0.86, p: [[-2.0, -4.6, -0.55], [-3.7, -7.1, -0.5], [-2.3, -9.5, -0.45], [-3.0, -11.8, -0.7], [-3.8, -14.6, -1.0]] },
  { a: 'nursery', b: 'gardenB', r: 0.78, p: [[-13.2, -7.4, -1.0], [-15.7, -10.4, -0.55], [-14.8, -12.5, -0.5], [-16.7, -14.5, -0.7], [-17.8, -17.0, -1.0]] },
  { a: 'royal', b: 'gardenB', r: 0.76, p: [[-3.8, -15.2, -1.0], [-8.9, -15.6, -0.6], [-11.3, -17.4, -0.45], [-14.0, -17.2, -0.7], [-17.8, -17.2, -1.0]] },
  { a: 'gardenA', b: 'gardenC', r: 0.8, p: [[9.4, -8.2, -1.0], [13.7, -9.7, -0.6], [13.0, -11.9, -0.5], [14.7, -13.9, -0.7], [15.4, -16.3, -1.0]] },
  { a: 'royal', b: 'midden', r: 0.76, p: [[-3.8, -15.2, -1.0], [0.4, -17.0, -0.5], [1.1, -19.3, -0.5], [3.2, -21.5, -0.7], [6.4, -22.3, -1.0]] },
  { a: 'gardenC', b: 'midden', r: 0.72, p: [[15.4, -16.6, -1.0], [12.4, -19.0, -0.5], [10.0, -20.6, -0.6], [6.4, -22.3, -1.0]] },
  { a: 'ent2', b: 'gardenA', r: 0.76, p: [[19.2, 1.7, -0.75], [19.2, 0.4, -0.75], [18.4, -2.3, -0.55], [16.4, -4.5, -0.5], [13.6, -6.2, -0.65], [9.4, -8.0, -1.0]] },
  { a: 'royal', b: 'gardenA', r: 0.68, p: [[-3.8, -14.2, -1.2], [1.9, -12.9, -1.9], [4.6, -10.9, -2.0], [6.6, -9.0, -1.3], [9.4, -8.2, -1.0]] },
];
/** excavation sites: tunnels the colony is still digging. progress 0..1 is carved over time. */
export const DIGS = [
  { id: 'digE', from: 'gardenC', r: 0.8, done: 0.42, p: [[15.4, -16.0, -1.0], [19.3, -15.6, -0.55], [21.7, -13.6, -0.5], [21.6, -10.9, -0.6], [21.4, -9.0, -0.9]], chamber: { c: [21.4, -8.7, -0.9], r: [2.5, 1.5, 1.9] } },
  { id: 'digW', from: 'gardenB', r: 0.78, done: 0.38, p: [[-17.8, -17.2, -1.0], [-21.2, -19.3, -0.55], [-20.6, -22.0, -0.5], [-17.2, -23.2, -0.55], [-13.6, -23.0, -0.8]], chamber: { c: [-12.6, -22.7, -0.9], r: [2.9, 1.5, 2.0] } },
];

/* ================= SDF grid (positive = air) ================= */
export const sdf = new Float32Array(nx * ny * nz).fill(-BAND);
const gi = (i, j, k) => i + j * SY + k * SZ;
const smax = (a, b, k) => { const t = Math.max(k - Math.abs(a - b), 0) / k; return Math.max(a, b) + t * t * k * 0.25; };
const lump = (x, y, z) => 0.20 * noise3(x * 0.55, y * 0.55, z * 0.55) + 0.10 * noise3(x * 1.35 + 9, y * 1.35, z * 1.35) + 0.045 * noise3(x * 3.1, y * 3.1 + 5, z * 3.1);

function box(cx, cy, cz, ex, ey, ez, fn) {
  const i0 = Math.max(0, Math.floor((cx - ex - x0) / h)), i1 = Math.min(nx - 1, Math.ceil((cx + ex - x0) / h));
  const j0 = Math.max(0, Math.floor((cy - ey - y0) / h)), j1 = Math.min(ny - 1, Math.ceil((cy + ey - y0) / h));
  const k0 = Math.max(0, Math.floor((cz - ez - z0) / h)), k1 = Math.min(nz - 1, Math.ceil((cz + ez - z0) / h));
  for (let k = k0; k <= k1; k++) for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) fn(gi(i, j, k), x0 + i * h, y0 + j * h, z0 + k * h);
  return [i0, j0, k0, i1, j1, k1];
}
/** void-positive distance to an egg-like chamber with a flattened floor */
function chamberF(x, y, z, c, r) {
  const qx = (x - c[0]) / r[0], qy = (y - c[1]) / r[1], qz = (z - c[2]) / r[2];
  const l = Math.hypot(qx, qy, qz), g = Math.hypot(qx / r[0], qy / r[1], qz / r[2]);
  const d = l < 1e-4 ? Math.min(...r) : -(l * (l - 1)) / g;
  const floor = (y - (c[1] - r[1] * 0.68)) * 1.0;   // flat-ish floor
  const k = 0.7, t = Math.max(k - Math.abs(d - floor), 0) / k; return Math.min(d, floor) - t * t * k * 0.25;
}
function addSphereChain(pts, r, lo = 0, hi = 1) {
  const n = pts.length;
  for (let q = Math.floor(lo * (n - 1)); q < Math.ceil(hi * (n - 1)); q++) {
    const A = pts[q], B = pts[q + 1], ax = A.x, ay = A.y, az = A.z, dx = B.x - ax, dy = B.y - ay, dz = B.z - az, L2 = dx * dx + dy * dy + dz * dz;
    const rr = r * (1 + 0.13 * noise3(ax * 0.6, ay * 0.6, az)), e = rr + BAND * 0.8;
    box((ax + B.x) / 2, (ay + B.y) / 2, (az + B.z) / 2, Math.abs(dx) / 2 + e, Math.abs(dy) / 2 + e, Math.abs(dz) / 2 + e, (id, x, y, z) => {
      const t = clamp(((x - ax) * dx + (y - ay) * dy + (z - az) * dz) / L2);
      const d = rr - Math.hypot(x - ax - dx * t, y - ay - dy * t, z - az - dz * t);
      if (d > -BAND * 0.8) { const v = sdf[id]; sdf[id] = v <= -BAND ? d : (Math.abs(v - d) < 0.35 && d > v - 0.35 ? Math.max(v, d) : Math.max(v, d)); }
    });
  }
}
const curve = p => { const c = new THREE.CatmullRomCurve3(p.map(a => new THREE.Vector3(...a)), false, 'centripetal'); return c.getSpacedPoints(Math.max(8, Math.round(c.getLength() / 0.35))); };

export const graph = { nodes: {}, edges: [] };
function buildGraph() {
  for (const c of CHAMBERS) graph.nodes[c.id] = { id: c.id, p: new THREE.Vector3(...c.c), chamber: c, e: [] };
  graph.nodes.j1 = { id: 'j1', p: new THREE.Vector3(-2, -4.6, -0.55), e: [] };
  graph.nodes.ent = { id: 'ent', p: new THREE.Vector3(-3, 2.6, -0.75), e: [] };
  graph.nodes.ent2 = { id: 'ent2', p: new THREE.Vector3(19.2, 1.7, -0.75), e: [] };
  for (const t of T) addEdge(t.a, t.b, curve(t.p), t.r);
}
export function addEdge(a, b, pts, r) {
  const e = { a, b, pts, r, len: pts.reduce((s, p, i) => i ? s + p.distanceTo(pts[i - 1]) : 0, 0) };
  graph.edges.push(e); graph.nodes[a].e.push(e); graph.nodes[b].e.push(e); return e;
}
/** shortest route between node ids → {pts:[Vector3], r:[radius]} (or null) */
export function route(from, to) {
  const dist = { [from]: 0 }, prev = {}, open = new Set([from]);
  while (open.size) {
    let u = null; for (const k of open) if (u === null || dist[k] < dist[u]) u = k; open.delete(u); if (u === to) break;
    for (const e of graph.nodes[u].e) { const v = e.a === u ? e.b : e.a, d = dist[u] + e.len; if (d < (dist[v] ?? 1e9)) { dist[v] = d; prev[v] = [u, e]; open.add(v); } }
  }
  if (from !== to && !prev[to]) return null;
  const segs = []; let v = to; while (v !== from) { const [u, e] = prev[v]; segs.unshift(e.a === u ? e.pts : [...e.pts].reverse()); v = u; }
  const pts = []; for (const s of segs) for (const p of s) if (!pts.length || pts[pts.length - 1].distanceToSquared(p) > 0.01) pts.push(p);
  return pts.length ? pts : [graph.nodes[from].p];
}

export function buildField() {
  buildGraph();
  for (const e of graph.edges) addSphereChain(e.pts, e.r);
  for (const d of DIGS) { d.pts = curve(d.p); d.len = d.pts.length; addSphereChain(d.pts, d.r, 0, d.done); }
  for (const c of CHAMBERS) box(...c.c, c.r[0] + BAND, c.r[1] + BAND, c.r[2] + BAND, (id, x, y, z) => {
    const d = chamberF(x, y, z, c.c, c.r); if (d > -BAND) sdf[id] = sdf[id] <= -BAND ? d : smax(sdf[id], d, 0.6);
  });
  // lumpy walls, then union with the open air above ground
  const gh = new Float32Array(nx * nz);
  for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) gh[i + k * nx] = groundH(x0 + i * h, z0 + k * h);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const id = gi(i, j, k), x = x0 + i * h, y = y0 + j * h, z = z0 + k * h; let v = sdf[id];
    if (v > -0.9 && v < 1.0) v += lump(x, y, z);
    const g = (y - gh[i + k * nx]) * 0.93;
    if (g > -BAND) v = v <= -BAND ? g : smax(v, g, 0.55);
    sdf[id] = clamp(v, -BAND, 4);
  }
}
/** trilinear field: >0 air, <0 soil. Valid everywhere (analytic ground outside the grid). Ignores `obstacles`. */
export function soilField(x, y, z) {
  const fx = (x - x0) / h, fy = (y - y0) / h, fz = (z - z0) / h;
  if (fx < 0 || fy < 0 || fz < 0 || fx >= nx - 1 || fy >= ny - 1 || fz >= nz - 1) return y - groundH(x, z);
  const i = fx | 0, j = fy | 0, k = fz | 0, u = fx - i, v = fy - j, w = fz - k, a = i + j * SY + k * SZ;
  const L = (p, q, t) => p + (q - p) * t;
  return L(L(L(sdf[a], sdf[a + 1], u), L(sdf[a + SY], sdf[a + SY + 1], u), v), L(L(sdf[a + SZ], sdf[a + SZ + 1], u), L(sdf[a + SZ + SY], sdf[a + SZ + SY + 1], u), v), w);
}
/** Solid things ants can walk on besides soil: {c:Vector3, r:[rx,ry,rz], lump, freq}. Fungus gardens etc. push themselves here. */
export const obstacles = [];
// obstacles are bucketed in 1.5 cm cells: field() is called tens of thousands of times a second
const OC = 1.5, oGrid = new Map(); let oCount = -1;
function bucketObstacles() {
  oGrid.clear(); oCount = obstacles.length;
  for (const o of obstacles) { const m = 1.0; for (let i = Math.floor((o.c.x - o.r[0] - m) / OC); i <= Math.floor((o.c.x + o.r[0] + m) / OC); i++) for (let j = Math.floor((o.c.y - o.r[1] - m) / OC); j <= Math.floor((o.c.y + o.r[1] + m) / OC); j++) for (let k = Math.floor((o.c.z - o.r[2] - m) / OC); k <= Math.floor((o.c.z + o.r[2] + m) / OC); k++) { const q = (i + 200) + (j + 200) * 512 + (k + 200) * 262144, l = oGrid.get(q); if (l) l.push(o); else oGrid.set(q, [o]); } }
}
export function field(x, y, z) {
  let f = soilField(x, y, z); if (oCount !== obstacles.length) bucketObstacles();
  const L = oGrid.get((Math.floor(x / OC) + 200) + (Math.floor(y / OC) + 200) * 512 + (Math.floor(z / OC) + 200) * 262144); if (!L) return f;
  let nf = -1, nv = 0;
  for (let i = 0; i < L.length; i++) {
    const o = L[i], r = o.r, qx = (x - o.c.x) / r[0], qy = (y - o.c.y) / r[1], qz = (z - o.c.z) / r[2], l = Math.sqrt(qx * qx + qy * qy + qz * qz) + 1e-5, gx = qx / r[0], gy = qy / r[1], gz = qz / r[2];
    let d = l * (l - 1) / (Math.sqrt(gx * gx + gy * gy + gz * gz) + 1e-5); if (d - (o.lump || 0) > f) continue;
    if (o.lump) { if (nf !== o.freq) { nf = o.freq; nv = noise3(x * nf, y * nf, z * nf); } d -= o.lump * nv; }
    if (d < f) f = d;
  }
  return f;
}
/** outward (into air) unit normal */
export function normalAt(x, y, z, out, e = 0.12, F = field) {
  out.set(F(x + e, y, z) - F(x - e, y, z), F(x, y + e, z) - F(x, y - e, z), F(x, y, z + e) - F(x, y, z - e));
  const l = out.length(); return l > 1e-6 ? out.multiplyScalar(1 / l) : out.set(0, 1, 0);
}

/* ================= surface nets, chunked ================= */
const CH = 32, chunks = new Map(); let soilMat, soilDepth, soilGroup;
const nCX = Math.ceil((nx - 1) / CH), nCY = Math.ceil((ny - 1) / CH), nCZ = Math.ceil((nz - 1) / CH);
const cellVert = new Int32Array((CH + 2) ** 3);
const _n = new THREE.Vector3();
function meshChunk(cx, cy, cz) {
  const S = CH + 2, bi = cx * CH, bj = cy * CH, bk = cz * CH; const pos = [], nor = [], ao = [], idx = [];
  cellVert.fill(-1);
  for (let k = -1; k <= CH; k++) for (let j = -1; j <= CH; j++) for (let i = -1; i <= CH; i++) {
    const X = bi + i, Y = bj + j, Z = bk + k; if (X < 0 || Y < 0 || Z < 0 || X >= nx - 1 || Y >= ny - 1 || Z >= nz - 1) continue;
    const a = gi(X, Y, Z), c = [sdf[a], sdf[a + 1], sdf[a + SY], sdf[a + SY + 1], sdf[a + SZ], sdf[a + SZ + 1], sdf[a + SZ + SY], sdf[a + SZ + SY + 1]];
    let m = 0; for (let q = 0; q < 8; q++) if (c[q] > 0) m |= 1 << q; if (m === 0 || m === 255) continue;
    let sx = 0, sy = 0, sz = 0, n = 0;
    for (let q = 0; q < 12; q++) {
      const e0 = EDG[q][0], e1 = EDG[q][1], d0 = c[e0], d1 = c[e1]; if ((d0 > 0) === (d1 > 0)) continue;
      const t = d0 / (d0 - d1); sx += (e0 & 1) + (((e1 & 1) - (e0 & 1)) * t); sy += ((e0 >> 1) & 1) + ((((e1 >> 1) & 1) - ((e0 >> 1) & 1)) * t); sz += (e0 >> 2) + (((e1 >> 2) - (e0 >> 2)) * t); n++;
    }
    let px = x0 + (X + sx / n) * h, py = y0 + (Y + sy / n) * h, pz = z0 + (Z + sz / n) * h;
    for (let it = 0; it < 2; it++) { normalAt(px, py, pz, _n, 0.09, soilField); const f = soilField(px, py, pz); px -= _n.x * f; py -= _n.y * f; pz -= _n.z * f; }
    normalAt(px, py, pz, _n, 0.14, soilField);
    let occ = 0; for (const [s, w] of AOS) occ += w * clamp((s - soilField(px + _n.x * s, py + _n.y * s, pz + _n.z * s)) / s);
    cellVert[(i + 1) + (j + 1) * S + (k + 1) * S * S] = pos.length / 3; pos.push(px, py, pz); nor.push(_n.x, _n.y, _n.z); ao.push(clamp(1 - occ, 0.05, 1));
  }
  const V = (i, j, k) => cellVert[(i + 1) + (j + 1) * S + (k + 1) * S * S];
  const quad = (a, b, c, d, flip) => { if (a < 0 || b < 0 || c < 0 || d < 0) return; if (flip) idx.push(a, c, b, a, d, c); else idx.push(a, b, c, a, c, d); };
  for (let k = 0; k < CH; k++) for (let j = 0; j < CH; j++) for (let i = 0; i < CH; i++) {
    const X = bi + i, Y = bj + j, Z = bk + k; if (X >= nx - 1 || Y >= ny - 1 || Z >= nz - 1) continue;
    const a = gi(X, Y, Z), s = sdf[a] > 0;
    if (Y > 0 && Z > 0 && s !== (sdf[a + 1] > 0)) quad(V(i, j - 1, k - 1), V(i, j, k - 1), V(i, j, k), V(i, j - 1, k), !s ? false : true);
    if (X > 0 && Z > 0 && s !== (sdf[a + SY] > 0)) quad(V(i - 1, j, k - 1), V(i - 1, j, k), V(i, j, k), V(i, j, k - 1), !s ? false : true);
    if (X > 0 && Y > 0 && s !== (sdf[a + SZ] > 0)) quad(V(i - 1, j - 1, k), V(i, j - 1, k), V(i, j, k), V(i - 1, j, k), !s ? false : true);
  }
  const key = cx + ',' + cy + ',' + cz; let mesh = chunks.get(key);
  if (!idx.length) { if (mesh) mesh.visible = false; return; }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3)); g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nor), 3));
  g.setAttribute('ao', new THREE.BufferAttribute(new Float32Array(ao), 1)); g.setIndex(pos.length / 3 > 65535 ? new THREE.BufferAttribute(new Uint32Array(idx), 1) : new THREE.BufferAttribute(new Uint16Array(idx), 1));
  g.computeBoundingSphere();
  if (mesh) { mesh.geometry.dispose(); mesh.geometry = g; mesh.visible = true; }
  else { mesh = new THREE.Mesh(g, soilMat); mesh.customDepthMaterial = soilDepth; mesh.castShadow = mesh.receiveShadow = true; mesh.matrixAutoUpdate = false; chunks.set(key, mesh); soilGroup.add(mesh); }
}
const EDG = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
const AOS = [[0.25, 0.20], [0.6, 0.26], [1.2, 0.26]];

/* ================= light volume ================= */
const LS = 3, lx = Math.ceil(nx / LS), ly = Math.ceil(ny / LS), lz = Math.ceil(nz / LS), LN = lx * ly * lz;
let volTex, volData, solid, Lg, Ls;
function volIndex(i, j, k) { return i + j * lx + k * lx * ly; }
/** iter sweeps over the whole grid, or only around the index box B of what was just carved */
function computeVolume(iter, warm, B) {
  const lo = (a, n) => B ? clamp(Math.floor(B[a] / LS) - 8, 0, n) : 0, hi = (a, n) => B ? clamp(Math.ceil(B[a + 3] / LS) + 8, 0, n) : n;
  const I0 = lo(0, lx), I1 = hi(0, lx), J0 = lo(1, ly), J1 = hi(1, ly), K0 = lo(2, lz), K1 = hi(2, lz);
  if (!solid) { solid = new Uint8Array(LN); Lg = new Float32Array(LN); Ls = new Float32Array(LN); volData = new Uint8Array(LN * 4); }
  const src = new Uint8Array(LN);
  for (let k = K0; k < K1; k++) for (let j = J0; j < J1; j++) for (let i = I0; i < I1; i++) {
    const q = volIndex(i, j, k), X = Math.min(nx - 1, i * LS + 1), Y = Math.min(ny - 1, j * LS + 1), Z = Math.min(nz - 1, k * LS + 1);
    const x = x0 + X * h, y = y0 + Y * h, z = z0 + Z * h, f = sdf[gi(X, Y, Z)];
    solid[q] = f < -0.12 ? 1 : 0;
    if (!solid[q]) { if (y > groundH(x, z) + 0.25) src[q] |= 2; if (z > -0.3 && z < 0.35) src[q] |= 1; else if (z >= 0.35) src[q] |= 4; }
    if (!warm) { Lg[q] = src[q] & 1 ? 1 : 0; Ls[q] = src[q] & 2 ? 1 : 0; }
  }
  const nb = [1, -1, lx, -lx, lx * ly, -lx * ly];
  for (let it = 0; it < iter; it++) for (let k = Math.max(1, K0); k < Math.min(lz - 1, K1); k++) for (let j = Math.max(1, J0); j < Math.min(ly - 1, J1); j++) for (let i = Math.max(1, I0); i < Math.min(lx - 1, I1); i++) {
    const q = volIndex(i, j, k); if (solid[q]) { Lg[q] = Ls[q] = 0; continue; }
    if (src[q] & 1) Lg[q] = 1; else if (src[q] & 4) Lg[q] = 1; else { let s = 0, m = 0; for (const d of nb) { s += Lg[q + d]; m = Math.max(m, Lg[q + d]); } Lg[q] = Math.min(0.94 * (0.55 * m + 0.45 * s / 5), 1); }
    if (src[q] & 2) Ls[q] = 1; else { let s = 0, m = 0; for (const d of nb) { s += Ls[q + d]; m = Math.max(m, Ls[q + d]); } Ls[q] = 0.90 * (0.6 * m + 0.4 * s / 5); }
  }
  // write, bleeding air values one cell into the soil so walls are not darkened by interpolation
  for (let k = K0; k < K1; k++) for (let j = J0; j < J1; j++) for (let i = I0; i < I1; i++) {
    const q = volIndex(i, j, k); let g = Lg[q], s = Ls[q], o = 0;
    if (solid[q]) { let n = 0, a = 0, b = 0; for (let c = -1; c <= 1; c++) for (let b_ = -1; b_ <= 1; b_++) for (let a_ = -1; a_ <= 1; a_++) { const I = i + a_, J = j + b_, K = k + c; if (I < 0 || J < 0 || K < 0 || I >= lx || J >= ly || K >= lz) continue; const w = volIndex(I, J, K); if (!solid[w]) { a += Lg[w]; b += Ls[w]; n++; } } if (n) { g = a / n; s = b / n; } }
    else { const f = sdf[gi(Math.min(nx - 1, i * LS + 1), Math.min(ny - 1, j * LS + 1), Math.min(nz - 1, k * LS + 1))]; o = clamp(f / 1.6); }
    volData[q * 4] = Math.pow(g, 1.15) * 255; volData[q * 4 + 1] = clamp(Math.pow(s, 1.6)) * 255; volData[q * 4 + 2] = o * 255; volData[q * 4 + 3] = 255;
  }
  if (!volTex) { volTex = new THREE.Data3DTexture(volData, lx, ly, lz); volTex.format = THREE.RGBAFormat; volTex.type = THREE.UnsignedByteType; volTex.minFilter = volTex.magFilter = THREE.LinearFilter; volTex.unpackAlignment = 1; U.uVol.value = volTex; }
  volTex.needsUpdate = true;
}
/** CPU read of the light volume at a point: [glass, sky] 0..1 */
export function lightAt(x, y, z) {
  const i = Math.round(((x - x0) / h - 1) / LS), j = Math.round(((y - y0) / h - 1) / LS), k = Math.round(((z - z0) / h - 1) / LS);
  if (i < 0 || j < 0 || k < 0 || i >= lx || j >= ly || k >= lz) return [1, 1]; const q = volIndex(i, j, k) * 4; return [volData[q] / 255, volData[q + 1] / 255];
}

/* ================= baked textures & materials ================= */
export const tex = {};
const DETAIL = /* glsl */`
vec2 hp(vec2 i,float P){return h22(mod(i,P)+.5);} 
float vp(vec2 p,float P){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h21(mod(i,P)),h21(mod(i+vec2(1,0),P)),f.x),mix(h21(mod(i+vec2(0,1),P)),h21(mod(i+vec2(1,1),P)),f.x),f.y);}
vec3 wp(vec2 p,float P){vec2 i=floor(p),f=fract(p);float a=9.,b=9.,id=0.;for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec2 g=vec2(x,y),o=hp(i+g,P);vec2 r=g+o-f;float d=dot(r,r);if(d<a){b=a;a=d;id=h21(mod(i+g,P)+7.7);}else if(d<b)b=d;}return vec3(sqrt(a),sqrt(b),id);}
// returns height, albedo variation, grain id
vec3 soilD(vec2 u){
  float hgt=0.,alb=0.;
  float big=vp(u*5.,5.)*.55+vp(u*11.,11.)*.3+vp(u*23.,23.)*.15;
  vec2 wu=u+.018*vec2(vp(u*13.,13.),vp(u*13.+5.,13.));
  vec3 a=wp(wu*14.,14.); float clod=(1.-smoothstep(0.,.75,a.x))*step(.35,a.z);
  vec3 b=wp(wu*34.,34.); float crumb=sqrt(max(0.,1.-b.x*b.x*2.2));
  vec3 c=wp(u*84.,84.); float grain=sqrt(max(0.,1.-c.x*c.x*2.4));
  hgt=big*.55+clod*.38*(.5+a.z)+crumb*.24*(.4+b.z)+grain*.10;
  alb=.5+(big-.5)*.35+(b.z-.5)*.34+(c.z-.5)*.22+(crumb-.6)*.12;
  float quartz=step(.965,c.z)*grain; alb+=quartz*.8; hgt+=quartz*.05;
  float pore=smoothstep(.16,.02,wp(u*21.+3.,21.).x)*step(.6,wp(u*21.+3.,21.).z); hgt-=pore*.30; alb-=pore*.25;
  return vec3(hgt,alb,quartz);
}`;
function bakeTextures(renderer, q) {
  const N = q >= 2 ? 1024 : 512;
  tex.detail = bake(renderer, N, N, `${DETAIL}
  void main(){ float e=1./float(${N}); vec3 c=soilD(vUv); float hx=soilD(vUv+vec2(e,0)).x-soilD(vUv-vec2(e,0)).x, hy=soilD(vUv+vec2(0,e)).x-soilD(vUv-vec2(0,e)).x;
    vec2 n=-vec2(hx,hy)/(2.*e)*.075; n=n/sqrt(1.+dot(n,n)); o=vec4(n*.5+.5,clamp(c.x*.75,0.,1.),clamp(c.y*.62,0.,1.)); }`, {}, { aniso: 8 }).texture;

  /* the cut face: x in [-36,36], y in [-30,6] */
  const FW = q >= 2 ? 4096 : 2048, FH = FW / 2;
  const FACE = /* glsl */`
  ${GLSL_STRATA}
  uniform sampler2D uG; // original ground line at z=0 and with mound, for x in [-36,36]
  vec4 hgt; // height, alb var, wet, stone mask
  struct Face{float h;vec3 c;float r;};
  Face face(vec2 u){
    vec2 p=vec2(-36.+72.*u.x,-30.+36.*u.y); vec2 g=texture(uG,vec2(u.x,.5)).xy; float d=g.x-p.y;           // depth below original ground
    float warp=(fbm2(p*vec2(.16,.10))-.5)*3.6+(fbm2(p*.75+9.)-.5)*1.5; { float tq=p.x+1.6*(fbm2(p*vec2(.35,.22)+70.)-.5)*4.; warp-=2.3*smoothstep(.50,.90,vn2(vec2(tq*.33+5.,2.5)))*smoothstep(.5,3.,d)*(.5+fbm2(p*.6+11.)); } float dw=d+warp*smoothstep(0.,3.,d);
    // aggregates (peds) at three scales, elongated & cracked
    vec2 q=p+.35*vec2(fbm2(p*1.3)-.5,fbm2(p*1.3+31.)-.5);
    vec3 A=voro2(q*vec2(.9,1.15)), B=voro2(q*2.7+5.), C=voro2(p*7.5+vec2(fbm2(p*3.),0.)), D=voro2(p*19.);
    float crackA=smoothstep(.0,.10,A.y-A.x), crackB=smoothstep(.0,.13,B.y-B.x), crackC=smoothstep(.0,.22,C.y-C.x);
    float clay=smoothstep(5.,10.,dw)*(1.-smoothstep(20.,25.,dw));
    float crumbly=1.-smoothstep(1.,6.,dw);
    float n1=fbm2(p*1.1+3.), n2=fbm2(p*5.3), n3=vn2(p*31.);
    float hh=.5+(n1-.5)*.55+(n2-.5)*.42+(n3-.5)*.10;
    hh-= (1.-crackA)*.12*(.35+clay) + (1.-crackB)*.10*(.4+crumbly) ;
    hh+= (crackC-.6)*.16*(.5+crumbly) + (1.-D.x)*.10*(.5+crumbly);
    float shear=smoothstep(.42,.62,fbm2(p*vec2(.34,.26)+60.)); hh=mix(hh,.52+(n1-.5)*.6+(n2-.5)*.18,shear*.62);
    float mott=fbm2(p*vec2(.55,.8)+20.)*.75+vn2(p*2.6)*.25;
    vec3 c=strataColor(max(dw,.0),mott);
    // spoil mound above the original surface: pellets of subsoil brought up by the ants
    float md=smoothstep(.10,-.25,d); vec3 W=voro2(p*3.6+vec2(3.,1.)); vec3 W2=voro2(p*5.2+vec2(8.,4.)); float pel=sqrt(max(0.,1.-W.x*W.x*1.9)); float pel2=sqrt(max(0.,1.-W2.x*W2.x*1.9));
    vec3 pc=mix(vec3(.20,.082,.032),vec3(.36,.17,.070),W.z)*(.45+.65*max(pel,pel2*.8));
    c=mix(c,pc,md); hh=mix(hh,.15+.75*max(pel,pel2*.8),md);
    // colour variation
    c*=.72+.40*(B.z*.55+C.z*.30+D.z*.15)+.42*(n2-.5)+.55*(n1-.5);
    c*=mix(1.,.62+.38*crackA,(.45+.3*clay)*(1.-.6*shear))*mix(1.,.72+.28*crackB,.6*(1.-.75*shear))*mix(1.,.82+.18*crackC,.7*(1.-.7*shear)); c*=mix(1.,.80+.42*fbm2(p*vec2(.45,2.6)+7.),shear*.8);
    // faint horizontal illuviation bands
    float band=vn2(vec2(p.x*.12,dw*2.4)+4.); c*=1.+(band-.5)*.26*smoothstep(3.,8.,dw);
    // organic flecks & charcoal near the top
    float fl=step(.90,D.z)*smoothstep(.5,.2,D.x); c=mix(c,vec3(.012,.009,.007),fl*.8*(1.-smoothstep(2.,9.,dw)));
    c=mix(c,vec3(.52,.44,.31),step(.955,D.z)*smoothstep(.42,.15,D.x)*.65);
    // old filled burrows: rounded patches of darker backfill
    vec3 K=voro2(p*.33+13.); float kr=smoothstep(.17,.13,K.x+.05*(n2-.5))*step(.55,K.z)*smoothstep(2.,4.,dw); c=mix(c,c*vec3(.60,.52,.48)+.006,kr*.75);
    // stones: sparse near the top, denser near the bottom
    float r=.93; float st=0.; 
    for(int s=0;s<3;s++){ float sc=s==0?.42:s==1?1.05:2.7; vec2 sp=p*sc*vec2(1.,1.28)+float(s)*17.3+.25*vec2(vn2(p*sc*3.),vn2(p*sc*3.+7.)); vec3 V=voro2(sp);
      float lay=smoothstep(.45,.75,vn2(vec2(p.x*.07+3.,dw*.42+float(s)*3.))); float dens=(s==0?.035:s==1?.045:.05)+(s==0?.16:.15)*smoothstep(12.,24.,dw)*(.4+lay)+.10*lay*smoothstep(3.,6.,dw); float rad=(.20+.17*fract(V.z*17.3)); 
      float m=smoothstep(rad,rad-.045,V.x)*step(1.-dens,V.z)*step(.35,d);
      if(m>0.){ float dome=sqrt(max(0.,1.-V.x*V.x/(rad*rad))); vec3 sc0=mix(vec3(.115,.090,.070),vec3(.25,.205,.155),fract(V.z*41.)); sc0=mix(sc0,vec3(.20,.085,.040),step(.6,fract(V.z*73.))*.85); sc0=mix(sc0,vec3(.40,.35,.28),step(.92,fract(V.z*29.))); sc0=mix(sc0,c*1.25,.38);
        sc0*=.66+.55*fbm2(p*6.*sc+V.z*90.)+.12*vn2(p*44.); float rim=smoothstep(rad,rad*.72,V.x); c=mix(c,sc0*(.45+.55*rim),m); hh=mix(hh,.40+.62*dome+.10*n2,m); r=mix(r,.62,m); st=max(st,m); }
      else { float hal=smoothstep(rad+.10,rad,V.x)*step(1.-dens,V.z)*step(.35,d); c*=1.-.40*hal; hh-=.10*hal; } }
    // fine rootlets
    for(int s=0;s<2;s++){ vec2 rp=p*(s==0?vec2(.55,.17):vec2(.95,.30))+float(s)*9.; float ln=abs(fbm2(rp+vec2(0.,p.y*.05))-.5); float wd=(s==0?.0045:.0032)*(1.+.8*n2); float rm=smoothstep(wd*2.,wd*.7,ln)*smoothstep(s==0?15.:10.,1.,dw)*smoothstep(.2,.8,d)*step(.30,vn2(p*.4+float(s)*5.)); c=mix(c,vec3(.20,.125,.066)*(.7+.6*n2),rm*.45*(1.-st)); hh+=rm*.26; }
    // damp patches
    float wet=smoothstep(.52,.72,fbm2(p*.21+40.))*smoothstep(3.,9.,dw); c*=1.-.34*wet; r-=.22*wet;
    return Face(hh,c,clamp(r,.3,1.));
  }`;
  const gl = new Float32Array(2048 * 4); for (let i = 0; i < 2048; i++) { const x = -36 + 72 * (i + 0.5) / 2048; gl[i * 4] = baseGround(x, 0); gl[i * 4 + 1] = groundH(x, 0); gl[i * 4 + 3] = 1; }
  const gt = new THREE.DataTexture(gl, 2048, 1, THREE.RGBAFormat, THREE.FloatType); gt.minFilter = gt.magFilter = THREE.NearestFilter; gt.needsUpdate = true;
  const oh = bake(renderer, FW, FH, `${FACE}\nvoid main(){Face f=face(vUv);o=vec4(f.h,0.,0.,1.);}`, { uG: { value: gt } }, { type: THREE.HalfFloatType, mip: false, wrapS: THREE.MirroredRepeatWrapping, wrapT: THREE.ClampToEdgeWrapping });
  tex.faceC = bake(renderer, FW, FH, `${FACE}\nvoid main(){Face f=face(vUv);o=vec4(sqrt(clamp(f.c,0.,1.)),f.r);}`, { uG: { value: gt } }, { wrapS: THREE.MirroredRepeatWrapping, wrapT: THREE.MirroredRepeatWrapping, aniso: 8 }).texture;
  tex.faceN = bake(renderer, FW, FH, `uniform sampler2D uH; void main(){ vec2 e=1./vec2(${FW}.,${FH}.); float c=texture(uH,vUv).x,l=texture(uH,vUv-vec2(e.x,0)).x,r=texture(uH,vUv+vec2(e.x,0)).x,d=texture(uH,vUv-vec2(0,e.y)).x,u=texture(uH,vUv+vec2(0,e.y)).x;
     vec2 n=-vec2(r-l,u-d)*float(${FW})/72.*.5*.34; n/=sqrt(1.+dot(n,n)); 
     float av=0.; for(int i=0;i<8;i++){float a=float(i)*.785; av+=texture(uH,vUv+vec2(cos(a),sin(a))*e*(i%2==0?7.:14.)).x;} float cav=clamp(.5+(c-av/8.)*1.6,0.,1.);
     o=vec4(n*.5+.5,clamp(c*.7,0.,1.),cav);}`, { uH: { value: oh.texture } }, { wrapS: THREE.MirroredRepeatWrapping, wrapT: THREE.MirroredRepeatWrapping, aniso: 8 }).texture;
  oh.dispose();
}

let sliceTex, sliceData;
function updateSlice() {
  // the z=0 slice of the field, bilinear → crisp tunnel outlines on the cut face
  const fk = (0 - z0) / h, k = Math.floor(fk), w = fk - k;
  if (!sliceTex) { sliceData = new Uint16Array(nx * ny); sliceTex = new THREE.DataTexture(sliceData, nx, ny, THREE.RedFormat, THREE.HalfFloatType); /* half floats: every phone can filter them */ sliceTex.minFilter = sliceTex.magFilter = THREE.LinearFilter; }
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const a = gi(i, j, k); sliceData[i + j * nx] = THREE.DataUtils.toHalfFloat(sdf[a] * (1 - w) + sdf[a + SZ] * w); }
  sliceTex.needsUpdate = true;
}

function makeMaterials() {
  const uD = { uDet: { value: tex.detail }, uGround: { value: null } };
  // tunnel walls + ground inside the grid
  const opts = {
    cut: true, uniforms: uD,
    vertPars: 'attribute float ao; varying float vAo; varying vec3 vNw;', vert: 'vAo=ao; vNw=normal;',
    fragPars: `varying float vAo; varying vec3 vNw; uniform sampler2D uDet; ${GLSL_NOISE}${GLSL_STRATA}
      vec3 gN; float gH;
      vec4 tri(vec3 p, vec3 n, float s, out vec3 nn){ vec3 w=pow(abs(n),vec3(4.)); w/=w.x+w.y+w.z; vec4 X=texture2D(uDet,p.zy*s),Y=texture2D(uDet,p.xz*s+.37),Z=texture2D(uDet,p.xy*s+.71);
        vec2 a=X.xy*2.-1.,b=Y.xy*2.-1.,c=Z.xy*2.-1.; nn=vec3(0.,a.y,a.x)*w.x+vec3(b.x,0.,b.y)*w.y+vec3(c.x,c.y,0.)*w.z; return X*w.x+Y*w.y+Z*w.z; }`,
    color: `{
      vec3 n0=normalize(vNw), d1,d2; vec4 t1=tri(vW,n0,.17,d1), t2=tri(vW,n0,.63,d2);
      float nk=mix(1.,.62,uPov); gN=n0+(d1*.70+d2*.62)*nk; gH=t1.z*.6+t2.z*.4; float fine=1.;
      float nr=smoothstep(7.,1.5,length(vViewPosition)); if(nr>0.){ vec3 d3; vec4 t3=tri(vW,n0,2.6,d3); gN+=d3*.55*nr*nk; gH=mix(gH,gH*.7+t3.z*.3,nr); fine=mix(1.,.55+.85*t3.w,nr); }
      gN=normalize(gN);
      float depth=-vW.y; float warp=(vn3(vW*vec3(.17,.1,.17))-.5)*3.2+(vn3(vW*.8)-.5)*1.2; float dw=depth+warp*smoothstep(0.,4.,depth);
      float surf=smoothstep(.55,.85,n0.y)*smoothstep(-1.4,-.2,vW.y);
      float mnd=smoothstep(.35,.75,vW.y);
      vec3 c=strataColor(max(dw,.4),vn3(vW*vec3(.55,.8,.55)+20.));
      c=mix(c,vec3(.27,.115,.046)*(.6+.8*vn3(vW*3.)),mnd);
      // walls are packed, licked and polished by thousands of feet: paler and smoother on the floor
      c*=mix(1.02,1.12,smoothstep(.2,.9,n0.y)*(1.-surf));
      c*=.42+.95*t1.w*.62*1.6*.62+.62*t2.w; c*=.55+.75*smoothstep(.12,.62,gH); c*=fine; { float hv=vn3(vW*1.7+5.); c*=mix(vec3(1.),mix(vec3(.80,.86,.95),vec3(1.12,1.02,.88),hv),.75); c=mix(c,vec3(dot(c,vec3(.35,.5,.15)))*vec3(1.12,1.,.86),.12+.28*smoothstep(.62,.80,t2.w)); }
      diffuseColor.rgb=c; }`,
    rough: 'roughnessFactor=clamp(.97-.22*smoothstep(.45,.75,gH)*step(vW.y,-3.),.5,1.);',
    normal: 'normal=viewDirFromWorld(gN);',
    light: 'gAO=mix(1.,vAo,.92)*(.55+.45*smoothstep(.10,.55,gH)); gSpecOcc=.35;',
  };
  soilMat = lit(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0, side: THREE.DoubleSide }), opts);
  soilMat.shadowSide = THREE.DoubleSide;
  soilDepth = litDepth({ cut: true });

  const GP = `uniform sampler2D uC,uN,uDet; uniform sampler2D uSl; uniform vec4 uSlB; ${GLSL_NOISE}
    float slice(vec2 p){ vec2 t=(p-uSlB.xy)/uSlB.zw; if(t.x<0.||t.x>1.||t.y>1.||t.y<0.) return -1.4; vec2 px=vec2(${nx}.,${ny}.); return texture2D(uSl,(t*(px-1.)+.5)/px).r; }`;
  const capOpts = {
    uniforms: { uC: { value: tex.faceC }, uN: { value: tex.faceN }, uDet: { value: tex.detail }, uSl: { value: sliceTex }, uSlB: { value: new THREE.Vector4(x0, y0, GRID.x1 - x0, GRID.y1 - y0) } },
    fragPars: `${GP} vec4 fN; float gS; vec3 gCapN; float gDh;`,
    color: `{ if(uCut>1.) discard; gS=slice(vW.xy); float ed=vn2(vW.xy*3.7)*.085+vn2(vW.xy*11.)*.055-.012; vec2 e0=vec2(.06,0.); vec2 g0=vec2(slice(vW.xy+e0.xy)-slice(vW.xy-e0.xy),slice(vW.xy+e0.yx)-slice(vW.xy-e0.yx))/.12; ed*=smoothstep(.25,.8,length(g0)); float cv=clamp((ed-gS)/max(fwidth(gS),1e-4)+.5,0.,1.); if(cv<=0.) discard; diffuseColor.a=cv;
      vec2 uv=vec2((vW.x+36.)/72.,(vW.y+30.)/36.); vec4 fc=texture2D(uC,uv); fN=texture2D(uN,uv); if(uv.x<0.||uv.x>1.) fN.x=1.-fN.x;
      { vec2 gx=dFdx(uv),gy=dFdy(uv); if(vW.y<-23.5){ float w=vW.y+(vn2(vW.xy*.55+3.)-.5)*3.+(vn2(vW.xy*2.1)-.5)*1.2,a=smoothstep(-26.2,-27.6,w),b=smoothstep(-34.4,-35.8,w);
        vec2 u2=uv+vec2(.37,.236),u3=uv+vec2(-.29,.478); vec4 c2=textureGrad(uC,u2,gx,gy),n2=textureGrad(uN,u2,gx,gy),c3=textureGrad(uC,u3,gx,gy),n3=textureGrad(uN,u3,gx,gy); if(u2.x>1.||u2.x<0.) n2.x=1.-n2.x; if(u3.x<0.||u3.x>1.) n3.x=1.-n3.x;
        fc=mix(mix(fc,c2,a),c3,b); fN=mix(mix(fN,n2,a),n3,b); } }
       vec4 dt=texture2D(uDet,vW.xy*.23), d2=texture2D(uDet,vW.yx*.71+.3);
      vec3 c=fc.rgb*fc.rgb; float near=smoothstep(40.,12.,length(vViewPosition));
      c*=mix(1.,(.50+.85*dt.w*1.0)*(.62+.68*d2.w),.55+.4*near); c*=.62+.76*fN.w; c*=mix(1.,.55,smoothstep(-28.,-50.,vW.y));
      // rim where the tunnel wall was packed by the ants: thin compact, slightly darker, smoother lining
      float rim=smoothstep(-.34,-.04,gS); c=mix(c,c*vec3(.62,.55,.50),rim*.55); 
      diffuseColor.rgb=c*1.12; gDh=dt.z*.5+d2.z*.5;
      vec2 n=(fN.xy*2.-1.)*1.05+(dt.xy*2.-1.)*(.35+.45*near)+(d2.xy*2.-1.)*(.15+.45*near); 
      // bevel at the lip
      n+=g0*smoothstep(-.16,-.0,gS)*1.1;
      gCapN=normalize(vec3(n,1.)); roughnessFactor_=fc.a; }`,
    rough: 'roughnessFactor=clamp(roughnessFactor_,.35,1.);',
    normal: 'normal=viewDirFromWorld(gCapN);',
    light: 'gAO=.45+.55*smoothstep(.15,.6,fN.w); gSpecOcc=.30;',
  };
  capOpts.fragPars += 'float roughnessFactor_=1.;';
  const capMat = lit(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, alphaToCoverage: true }), capOpts); capMat.shadowSide = THREE.DoubleSide;
  const capDepth = litDepth({ uniforms: capOpts.uniforms, depthPars: GP, depthDiscard: 'if(uCut>1.||slice(vW.xy)>.03) discard;' });
  return { capMat, capDepth };
}

/** Build everything. onProgress(fraction,label). quality 0..3 */
export async function buildWorld(renderer, { quality = 2, onProgress = () => { } } = {}) {
  const tick = () => new Promise(r => setTimeout(r, 0));
  onProgress(0.02, 'Reading the soil'); await tick();
  bakeTextures(renderer, quality); await tick();
  onProgress(0.2, 'Digging tunnels'); await tick();
  buildField(); await tick();
  onProgress(0.4, 'Letting in the light'); await tick();
  computeVolume(quality >= 1 ? 44 : 30, false); updateSlice(); await tick();
  const group = new THREE.Group(); soilGroup = new THREE.Group(); group.add(soilGroup);
  const { capMat, capDepth } = makeMaterials();
  // cut face geometry: columns following the ground line
  const N = 720, X0 = -72, X1 = 72, g = new THREE.BufferGeometry(), p = [], ix = [];
  for (let i = 0; i <= N; i++) { const x = X0 + (X1 - X0) * i / N, inside = x > x0 && x < GRID.x1; const top = groundH(x, 0) + (inside ? 0.3 : 0); p.push(x, top, 0, x, -52, 0); if (i < N) { const a = i * 2; ix.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } }
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(p), 3)); g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(p.length).map((_, i) => i % 3 === 2 ? 1 : 0), 3)); g.setIndex(ix);
  const cap = new THREE.Mesh(g, capMat); cap.customDepthMaterial = capDepth; cap.castShadow = cap.receiveShadow = true; cap.frustumCulled = false; group.add(cap);
  let done = 0; const tot = nCX * nCY * nCZ;
  for (let cz = 0; cz < nCZ; cz++) for (let cy = 0; cy < nCY; cy++) for (let cx = 0; cx < nCX; cx++) { meshChunk(cx, cy, cz); if (++done % 12 === 0) { onProgress(0.45 + 0.35 * done / tot, 'Packing the walls'); await tick(); } }
  return { group, cap, soilGroup, soilMat, capMat };
}

/* ================= carving at runtime ================= */
const dirty = new Set(), volBoxes = []; let volDirty = 0;
/** remove a lumpy ball of soil. Mesh chunks and the cut face update over the next frames via flushCarves(). */
export function carve(x, y, z, r) {
  const e = r + 0.6; const b = box(x, y, z, e, e, e, (id, X, Y, Z) => { const d = r - Math.hypot(X - x, Y - y, Z - z) + lump(X, Y, Z) * 0.8; if (d > sdf[id]) sdf[id] = sdf[id] <= -BAND ? Math.max(d, -BAND) : smax(sdf[id], d, 0.25); });
  for (let cz = Math.max(0, ((b[2] - 2) / CH) | 0); cz <= Math.min(nCZ - 1, ((b[5] + 2) / CH) | 0); cz++) for (let cy = Math.max(0, ((b[1] - 2) / CH) | 0); cy <= Math.min(nCY - 1, ((b[4] + 2) / CH) | 0); cy++) for (let cx = Math.max(0, ((b[0] - 2) / CH) | 0); cx <= Math.min(nCX - 1, ((b[3] + 2) / CH) | 0); cx++) dirty.add(cx + ',' + cy + ',' + cz);
  volDirty++; // one box per dig, so relighting stays local
  const m = (b[0] + b[3]) / 2, B = volBoxes.find(q => Math.abs((q[0] + q[3]) / 2 - m) < 60); if (B) for (let i = 0; i < 3; i++) { B[i] = Math.min(B[i], b[i]); B[i + 3] = Math.max(B[i + 3], b[i + 3]); } else volBoxes.push([...b]);
}
export function flushCarves(max = 1) {
  let n = 0; for (const k of dirty) { if (n++ >= max) break; dirty.delete(k); meshChunk(...k.split(',').map(Number)); if (dirty.size === 0) updateSlice(); }
  if (n === 0 && volDirty >= 6 && dirty.size === 0) { computeVolume(5, true, volBoxes.shift()); if (!volBoxes.length) volDirty = 0; }
}
/** advance a dig site by `amount` (fraction of its length); carves and returns the current face position */
export function advanceDig(d, amount) {
  const i0 = Math.floor(d.done * (d.pts.length - 1)); d.done = Math.min(1, d.done + amount); const i1 = Math.floor(d.done * (d.pts.length - 1));
  for (let i = i0; i <= i1; i++) { const q = d.pts[i]; carve(q.x, q.y, q.z, d.r); }
  return d.pts[i1];
}
