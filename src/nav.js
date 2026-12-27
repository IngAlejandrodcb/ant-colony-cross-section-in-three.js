// nav.js — shortest paths along the real walkable surface (walls, floors, ceilings, fungus), not through the air.
import { GRID, noise3, clamp } from './core.js';
import { field, normalAt } from './world.js';
import * as THREE from 'three';

const G = 0.36, NX = Math.floor((GRID.x1 - GRID.x0) / G), NY = Math.floor((GRID.y1 - GRID.y0) / G), NZ = 17, ZMAX = -0.30;
const CAP = 90000, cellNode = new Int32Array(NX * NY * NZ).fill(-1);
const px = new Float32Array(CAP), py = new Float32Array(CAP), pz = new Float32Array(CAP), nX = new Float32Array(CAP), nY = new Float32Array(CAP), nZ = new Float32Array(CAP), tight = new Float32Array(CAP), cellOf = new Int32Array(CAP), alive = new Uint8Array(CAP);
let N = 0; const _n = new THREE.Vector3();
const cid = (i, j, k) => i + j * NX + k * NX * NY;
let keep = () => true, extraCost = () => 0;

function buildCells(i0, j0, k0, i1, j1, k1, fresh) {
  for (let k = Math.max(0, k0); k <= Math.min(NZ - 1, k1); k++) for (let j = Math.max(0, j0); j <= Math.min(NY - 1, j1); j++) for (let i = Math.max(0, i0); i <= Math.min(NX - 1, i1); i++) {
    const c = cid(i, j, k), x = GRID.x0 + (i + 0.5) * G, y = GRID.y0 + (j + 0.5) * G, z = GRID.z0 + (k + 0.5) * G; let ok = false, X = x, Y = y, Z = z;
    let f = field(x, y, z);
    if (Math.abs(f) < G * 0.95 && keep(x, y, z)) {
      for (let q = 0; q < 3; q++) { normalAt(X, Y, Z, _n, 0.12); X -= _n.x * f; Y -= _n.y * f; Z -= _n.z * f; f = field(X, Y, Z); if (Math.abs(f) < 0.01) break; }
      const h = G * 0.56; ok = Math.abs(f) < 0.08 && Math.abs(X - x) <= h && Math.abs(Y - y) <= h && Math.abs(Z - z) <= h && Z <= ZMAX;
    }
    let n = cellNode[c];
    if (!ok) { if (n >= 0) { alive[n] = 0; cellNode[c] = -1; } continue; }
    if (n < 0) { if (N >= CAP) continue; n = N++; cellNode[c] = n; cellOf[n] = c; if (fresh) fresh.push(n); }
    alive[n] = 1; px[n] = X; py[n] = Y; pz[n] = Z; normalAt(X, Y, Z, _n, 0.16); nX[n] = _n.x; nY[n] = _n.y; nZ[n] = _n.z;
    const cl = Math.min(field(X + _n.x * 0.5, Y + _n.y * 0.5, Z + _n.z * 0.5), 0.12 + field(X + _n.x * 0.25, Y + _n.y * 0.25, Z + _n.z * 0.25)); tight[n] = (cl < 0.42 ? 14 * (0.42 - cl) / 0.42 : 0) + extraCost(X, Y, Z);
  }
}
const OFF = []; for (let k = -1; k <= 1; k++) for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if (i || j || k) OFF.push([i, j, k]);
const nbBuf = new Int32Array(26);
function neighbours(n) {
  const c = cellOf[n], i = c % NX, j = ((c / NX) | 0) % NY, k = (c / (NX * NY)) | 0; let m = 0;
  for (let q = 0; q < 26; q++) { const o = OFF[q], I = i + o[0], J = j + o[1], K = k + o[2]; if (I < 0 || J < 0 || K < 0 || I >= NX || J >= NY || K >= NZ) continue; const b = cellNode[c + o[0] + o[1] * NX + o[2] * NX * NY]; if (b >= 0 && nX[n] * nX[b] + nY[n] * nY[b] + nZ[n] * nZ[b] > -0.35) nbBuf[m++] = b; }
  return m;
}
const len = (a, b) => Math.sqrt((px[a] - px[b]) ** 2 + (py[a] - py[b]) ** 2 + (pz[a] - pz[b]) ** 2);

/* binary heap */
let hN = 0; const hK = new Float32Array(CAP * 4), hV = new Int32Array(CAP * 4);
function push(k, v) { if (hN >= hK.length - 1) return; let i = hN++; while (i) { const p = (i - 1) >> 1; if (hK[p] <= k) break; hK[i] = hK[p]; hV[i] = hV[p]; i = p; } hK[i] = k; hV[i] = v; }
function pop() { const v = hV[0], k = hK[--hN], x = hV[hN]; let i = 0; for (; ;) { let c = i * 2 + 1; if (c >= hN) break; if (c + 1 < hN && hK[c + 1] < hK[c]) c++; if (hK[c] >= k) break; hK[i] = hK[c]; hV[i] = hV[c]; i = c; } hK[i] = k; hV[i] = x; return v; }

/** kind: 'in' prefers floors, 'out' prefers the back wall, so the two streams separate */
function weights(kind, variant) { const w = new Float32Array(CAP); w.kind = kind; w.variant = variant; for (let n = 0; n < N; n++) w[n] = weight(n, kind, variant); return w; }
const weight = (n, kind, v) => (kind === 'in' ? 1 + 0.5 * (1 - nY[n]) * 0.5 : 1 + 0.55 * (1 - nZ[n]) * 0.5 + 0.25 * Math.max(0, nY[n])) * (1 + 0.42 * (0.5 + 0.5 * noise3(px[n] * 0.7 + v * 17, py[n] * 0.7, pz[n] * 0.7 + v * 5))) + tight[n];

const fields = new Map(), wCache = new Map();
function solve(F) {
  const d = F.d; d.fill(1e9); hN = 0; for (const s of F.src) if (alive[s]) { d[s] = 0; push(0, s); }
  const w = F.w; while (hN) { const k = hK[0], n = pop(); if (k > d[n] + 1e-5) continue; const m = neighbours(n); for (let q = 0; q < m; q++) { const b = nbBuf[q], c = k + len(n, b) * (w[n] + w[b]) * 0.5; if (c < d[b] - 1e-5) { d[b] = c; push(c, b); } } }
}
export const nav = {
  G, get count() { return N; },
  init(o = {}) { keep = o.keep || keep; extraCost = o.cost || extraCost; N = 0; cellNode.fill(-1); fields.clear(); wCache.clear(); buildCells(0, 0, 0, NX, NY, NZ); },
  /** nearest surface node to a point, or -1 */
  nearest(x, y, z, R = 3) {
    const i = Math.floor((x - GRID.x0) / G), j = Math.floor((y - GRID.y0) / G), k = Math.min(NZ - 1, Math.floor((z - GRID.z0) / G)); let b = -1, bd = 1e9;
    for (let r = 0; r <= R; r++) { for (let c = -r; c <= r; c++) for (let e = -r; e <= r; e++) for (let a = -r; a <= r; a++) { if (Math.max(Math.abs(a), Math.abs(e), Math.abs(c)) !== r) continue; const I = i + a, J = j + e, K = k + c; if (I < 0 || J < 0 || K < 0 || I >= NX || J >= NY || K >= NZ) continue; const n = cellNode[cid(I, J, K)]; if (n < 0) continue; const d = (px[n] - x) ** 2 + (py[n] - y) ** 2 + (pz[n] - z) ** 2; if (d < bd) { bd = d; b = n; } } if (b >= 0 && r > Math.sqrt(bd) / G) break; }
    return b;
  },
  point(n, out) { return out.set(px[n], py[n], pz[n]); }, normal(n, out) { return out.set(nX[n], nY[n], nZ[n]); },
  /** define a destination: src = array of node ids */
  dest(id, src, kind, variants = 2) { for (let v = 0; v < variants; v++) { const k = kind + v; let w = wCache.get(k); if (!w) wCache.set(k, w = weights(kind, v)); const F = { src, w, d: new Float32Array(CAP) }; solve(F); fields.set(id + v, F); } fields.set(id, variants); },
  has: id => fields.has(id),
  /** surface polyline (Float32Array xyz…) from a node to a destination, following the distance field */
  route(from, id, variant = 0) {
    const F = fields.get(id + (variant % (fields.get(id) || 1))); if (!F || from < 0 || F.d[from] > 1e8) return null; const out = []; let n = from, g = 0;
    while (g++ < 1200) { out.push(px[n], py[n], pz[n]); if (F.d[n] <= 0) break; const m = neighbours(n); let b = -1, bc = 1e9; for (let q = 0; q < m; q++) { const e = nbBuf[q], c = F.d[e] + len(n, e) * (F.w[n] + F.w[e]) * 0.5; if (c < bc && F.d[e] < F.d[n]) { bc = c; b = e; } } if (b < 0) break; n = b; }
    return smooth(out);
  },
  roomy: n => n >= 0 && tight[n] < 1.2,
  distance(from, id) { const F = fields.get(id + '0'); return F && from >= 0 ? F.d[from] : 1e9; },
  /** short A* between two nearby nodes (inside a chamber) */
  local(a, b, max = 5000) {
    if (a < 0 || b < 0) return null; if (a === b) return new Float32Array([px[a], py[a], pz[a]]);
    stamp++; hN = 0; gS[a] = 0; mark[a] = stamp; from_[a] = -1; push(len(a, b), a); let e = 0; const w = wCache.get('in0');
    while (hN && e++ < max) { const n = pop(); if (n === b) break; const m = neighbours(n), g = gS[n]; for (let q = 0; q < m; q++) { const c = nbBuf[q], t = g + len(n, c) * (1 + 0.5 * (w ? w[c] - 1 : 0)); if (mark[c] !== stamp || t < gS[c] - 1e-5) { mark[c] = stamp; gS[c] = t; from_[c] = n; push(t + len(c, b), c); } } }
    if (mark[b] !== stamp) return null; const r = []; for (let n = b, i = 0; n >= 0 && i < 900; n = from_[n], i++) r.push(pz[n], py[n], px[n]); return smooth(r.reverse());
  },
  /** after digging: refresh nodes around a point and extend every distance field into the new surface */
  refresh(x, y, z, R) {
    const c = [x - GRID.x0, y - GRID.y0, z - GRID.z0].map(v => Math.floor(v / G)), r = Math.ceil(R / G), fresh = []; buildCells(c[0] - r, c[1] - r, c[2] - r, c[0] + r, c[1] + r, c[2] + r, fresh);
    for (const w of wCache.values()) for (const n of fresh) w[n] = weight(n, w.kind, w.variant);
    for (const F of fields.values()) { if (!F.d) continue; for (const n of fresh) F.d[n] = 1e9; for (let it = 0; it < 12; it++) { let ch = false; for (const n of fresh) { if (!alive[n]) continue; const m = neighbours(n); for (let q = 0; q < m; q++) { const b = nbBuf[q], t = F.d[b] + len(n, b) * (F.w[n] + F.w[b]) * 0.5; if (t < F.d[n] - 1e-4) { F.d[n] = t; ch = true; } } } if (!ch) break; } }
    return fresh.length;
  },
  redest(id, src) { const v = fields.get(id); for (let i = 0; i < v; i++) { const F = fields.get(id + i); F.src = src; solve(F); } },
  /** ids of living nodes satisfying a test */
  collect(test, loose = false) { const r = []; for (let n = 0; n < N; n++) if (alive[n] && (tight[n] < 1.2 || loose) && test(px[n], py[n], pz[n], nX[n], nY[n], nZ[n])) r.push(n); return r; },
};
let stamp = 0; const gS = new Float32Array(CAP), mark = new Int32Array(CAP), from_ = new Int32Array(CAP);
function smooth(p) { const n = p.length / 3, o = new Float32Array(p); for (let it = 0; it < 2; it++) { const q = Float32Array.from(o); for (let i = 1; i < n - 1; i++) for (let c = 0; c < 3; c++) o[i * 3 + c] = 0.25 * q[i * 3 - 3 + c] + 0.5 * q[i * 3 + c] + 0.25 * q[i * 3 + 3 + c]; } return o; }
