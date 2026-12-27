// interior.js — everything that lives or lies inside the nest: fungus gardens, brood, midden, roots, wall life, carried items.
import * as THREE from 'three';
import { U, lit, litDepth, bake, mergeGeos, noise3, rng, clamp, lerp, sstep, GLSL_NOISE } from './core.js';
import { field, soilField, normalAt, obstacles, CHAMBERS, graph } from './world.js';

const V3 = THREE.Vector3, TAU = Math.PI * 2;
const v3 = (x, y, z) => new V3(x, y, z);
const chamber = id => CHAMBERS.find(c => c.id === id);
const tick = () => new Promise(r => setTimeout(r, 0));

/* ====================================================================== */
/*  layout of the solid masses (ellipsoids: centre, radii)                */
/* ====================================================================== */
// The union of these is BOTH what the ants walk on (world.obstacles) and the envelope of the visible sponge.
// Front (c.z + r.z) stays behind z = -0.28; tunnel mouths are kept clear.
const GARDENS = {
  gardenA: { f: 6.3, lobes: [
    [[8.10, -8.95, -2.05], [1.90, 1.80, 1.68]], [[10.75, -8.45, -2.10], [1.95, 2.45, 1.72]], [[9.45, -9.45, -1.62], [3.05, 1.45, 1.24]],
    [[9.75, -7.80, -2.90], [2.45, 2.05, 1.20]], [[7.45, -9.25, -2.75], [1.25, 1.15, 1.15]], [[11.95, -9.05, -2.35], [1.25, 1.45, 1.30]], [[9.65, -8.05, -1.50], [1.05, 1.10, 1.02]] ] },
  gardenB: { f: 6.4, lobes: [
    [[-19.35, -17.15, -1.95], [1.60, 1.75, 1.55]], [[-17.15, -17.25, -1.95], [1.75, 1.60, 1.60]], [[-18.15, -18.00, -1.50], [2.55, 1.15, 1.14]],
    [[-18.55, -16.35, -2.55], [2.10, 1.65, 1.15]], [[-20.45, -17.70, -1.90], [0.95, 0.95, 1.05]], [[-15.85, -17.65, -2.35], [1.00, 0.95, 1.00]] ] },
  gardenC: { f: 6.5, lobes: [
    [[17.00, -16.45, -1.92], [1.55, 1.75, 1.50]], [[15.35, -16.25, -2.35], [1.65, 1.60, 1.30]], [[16.55, -17.30, -1.48], [1.75, 1.05, 1.06]],
    [[13.95, -16.65, -2.45], [1.05, 0.95, 1.00]], [[16.15, -15.65, -2.45], [1.45, 1.20, 1.00]] ] },
  royal: { f: 6.2, lobes: [
    // a cushion under the queen, flanked and backed by taller masses
    [[-3.45, -16.60, -1.48], [2.45, 0.94, 1.12]], [[-6.45, -15.75, -1.88], [1.40, 1.75, 1.42]], [[-0.95, -15.55, -2.30], [1.25, 1.65, 1.20]],
    [[-4.45, -14.85, -3.05], [2.45, 2.15, 1.10]], [[-2.15, -14.85, -3.00], [1.80, 1.90, 1.05]], [[-7.35, -16.15, -2.30], [1.00, 1.00, 1.05]] ] },
};
// same sponge, other matter: spent substrate in the midden, a low mycelium cushion under the brood
const EXTRA = {
  midden: { f: 4.6, depth: 0.34, mid: true, lobes: [[[6.75, -23.35, -1.92], [2.35, 1.45, 1.38]], [[5.05, -23.55, -1.85], [1.55, 0.90, 1.26]], [[8.25, -23.45, -2.10], [1.35, 1.05, 1.35]], [[6.55, -22.75, -2.75], [1.55, 1.25, 1.05]]] },
  nursery: { f: 6.0, depth: 0.30, lobes: [[[-12.15, -8.80, -1.70], [2.35, 0.80, 1.38]], [[-10.55, -8.75, -1.85], [1.35, 0.85, 1.20]], [[-12.35, -8.45, -2.85], [2.30, 1.45, 1.05]], [[-15.95, -8.55, -2.35], [1.15, 0.80, 1.15]]] },
};
const LUMP = 0.20, LFREQ = 1.15;

/** same distance estimate as world.field() so the mesh and the walkable surface coincide */
function ellD(o, x, y, z, n) {
  const qx = (x - o.c.x) / o.r[0], qy = (y - o.c.y) / o.r[1], qz = (z - o.c.z) / o.r[2];
  const l = Math.sqrt(qx * qx + qy * qy + qz * qz) + 1e-5, a = qx / o.r[0], b = qy / o.r[1], c = qz / o.r[2];
  return l * (l - 1) / (Math.sqrt(a * a + b * b + c * c) + 1e-5) - o.lump * n;
}
const smin = (a, b, k) => { const t = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - t * t * k * 0.25; };
const smax = (a, b, k) => -smin(-a, -b, k);

/** nearest-cell distance (0 at cell centre … ~1) — gives the pulp its pellet-by-pellet crumble */
function cells(x, y, z) {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), u = x - i, v = y - j, w = z - k; let best = 9;
  for (let c = w < .5 ? -1 : 0; c <= (w < .5 ? 0 : 1); c++) for (let b = v < .5 ? -1 : 0; b <= (v < .5 ? 0 : 1); b++) for (let a = u < .5 ? -1 : 0; a <= (u < .5 ? 0 : 1); a++) {
    let q = Math.imul(i + a, 73856093) ^ Math.imul(j + b, 19349663) ^ Math.imul(k + c, 83492791); q = Math.imul(q ^ (q >>> 13), 1274126177); q ^= q >>> 16;
    const dx = a + 0.15 + 0.7 * ((q & 1023) / 1023) - u, dy = b + 0.15 + 0.7 * (((q >>> 10) & 1023) / 1023) - v, dz = c + 0.15 + 0.7 * (((q >>> 20) & 1023) / 1023) - w, d = dx * dx + dy * dy + dz * dz; if (d < best) best = d;
  }
  return Math.sqrt(best);
}
/* ---------- generic surface nets over a function (positive = air) ---------- */
function meshSDF(F, lo, hi, h, keep, soft = 0) {
  const nx = Math.ceil((hi[0] - lo[0]) / h) + 1, ny = Math.ceil((hi[1] - lo[1]) / h) + 1, nz = Math.ceil((hi[2] - lo[2]) / h) + 1, SY = nx, SZ = nx * ny;
  const D = new Float32Array(nx * ny * nz);
  for (let k = 0, id = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++, id++) D[id] = F(lo[0] + i * h, lo[1] + j * h, lo[2] + k * h);
  if (soft) for (const st of [1, SY, SZ]) { const w = soft, T = D.slice(), N = D.length - st; for (let a = st; a < N; a++) D[a] = T[a] * (1 - 2 * w) + (T[a - st] + T[a + st]) * w; }
  const S = (x, y, z) => {
    const fx = clamp((x - lo[0]) / h, 0, nx - 1.001), fy = clamp((y - lo[1]) / h, 0, ny - 1.001), fz = clamp((z - lo[2]) / h, 0, nz - 1.001);
    const i = fx | 0, j = fy | 0, k = fz | 0, u = fx - i, v = fy - j, w = fz - k, a = i + j * SY + k * SZ, L = (p, q, t) => p + (q - p) * t;
    return L(L(L(D[a], D[a + 1], u), L(D[a + SY], D[a + SY + 1], u), v), L(L(D[a + SZ], D[a + SZ + 1], u), L(D[a + SZ + SY], D[a + SZ + SY + 1], u), v), w);
  };
  const vid = new Int32Array(nx * ny * nz).fill(-1), pos = [], nor = [], idx = [], c = new Float64Array(8), n = v3();
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const a = i + j * SY + k * SZ; let m = 0;
    c[0] = D[a]; c[1] = D[a + 1]; c[2] = D[a + SY]; c[3] = D[a + SY + 1]; c[4] = D[a + SZ]; c[5] = D[a + SZ + 1]; c[6] = D[a + SZ + SY]; c[7] = D[a + SZ + SY + 1];
    for (let q = 0; q < 8; q++) if (c[q] > 0) m |= 1 << q; if (m === 0 || m === 255) continue;
    let sx = 0, sy = 0, sz = 0, cnt = 0;
    for (let q = 0; q < 12; q++) { const e0 = EDG[q][0], e1 = EDG[q][1], d0 = c[e0], d1 = c[e1]; if ((d0 > 0) === (d1 > 0)) continue; const t = d0 / (d0 - d1); sx += (e0 & 1) + ((e1 & 1) - (e0 & 1)) * t; sy += ((e0 >> 1) & 1) + (((e1 >> 1) & 1) - ((e0 >> 1) & 1)) * t; sz += (e0 >> 2) + ((e1 >> 2) - (e0 >> 2)) * t; cnt++; }
    const x = lo[0] + (i + sx / cnt) * h, y = lo[1] + (j + sy / cnt) * h, z = lo[2] + (k + sz / cnt) * h;
    if (keep && !keep(x, y, z)) continue;
    const e = h * 0.8; n.set(S(x + e, y, z) - S(x - e, y, z), S(x, y + e, z) - S(x, y - e, z), S(x, y, z + e) - S(x, y, z - e)).normalize();
    vid[a] = pos.length / 3; pos.push(x, y, z); nor.push(n.x, n.y, n.z);
  }
  const quad = (a, b, c, d, f) => { if (a < 0 || b < 0 || c < 0 || d < 0) return; if (f) idx.push(a, c, b, a, d, c); else idx.push(a, b, c, a, c, d); };
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const a = i + j * SY + k * SZ, s = D[a] > 0;
    if (s !== (D[a + 1] > 0)) quad(vid[a - SY - SZ], vid[a - SZ], vid[a], vid[a - SY], s);
    if (s !== (D[a + SY] > 0)) quad(vid[a - 1 - SZ], vid[a - 1], vid[a], vid[a - SZ], s);
    if (s !== (D[a + SZ] > 0)) quad(vid[a - 1 - SY], vid[a - SY], vid[a], vid[a - 1], s);
  }
  return { pos, nor, idx, sample: S };
}
const EDG = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
const AOD = [[0, 0, 0], [0, 0.8, 0], [0, 0.2, 0.9], [0.8, 0.2, 0.2], [-0.8, 0.2, 0.2]];
/** ambient occlusion at a surface point from a sampled SDF */
function aoAt(S, x, y, z, nx, ny, nz) {
  let occ = 0;
  for (const d of AOD) {
    let ax = nx + d[0], ay = ny + d[1], az = nz + d[2]; const l = 1 / (Math.hypot(ax, ay, az) + 1e-4); ax *= l; ay *= l; az *= l;
    let o = 0; for (const [s, w] of [[0.10, 0.18], [0.24, 0.30], [0.55, 0.32], [1.1, 0.20]]) o += w * clamp((s * 0.8 - S(x + ax * s, y + ay * s, z + az * s)) / (s * 0.8), 0, 1.3);
    occ += o;
  }
  return clamp(1 - occ / AOD.length, 0.03, 1);
}
function geoFrom(m, extra) {
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(m.pos), 3)); g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(m.nor), 3));
  for (const k in extra) g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(extra[k][0]), extra[k][1]));
  g.setIndex(m.pos.length / 3 > 65535 ? new THREE.BufferAttribute(new Uint32Array(m.idx), 1) : new THREE.BufferAttribute(new Uint16Array(m.idx), 1)); g.computeBoundingSphere(); return g;
}

/* ====================================================================== */
/*  baked textures                                                         */
/* ====================================================================== */
const TILE = /* glsl */`
vec2 hp(vec2 i,float P){return h22(mod(i,P)+.5);}
float vp(vec2 p,float P){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h21(mod(i,P)),h21(mod(i+vec2(1,0),P)),f.x),mix(h21(mod(i+vec2(0,1),P)),h21(mod(i+vec2(1,1),P)),f.x),f.y);}
vec3 wp(vec2 p,float P){vec2 i=floor(p),f=fract(p);float a=9.,b=9.,id=0.;for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec2 g=vec2(x,y),o=hp(i+g,P);vec2 r=g+o-f;float d=dot(r,r);if(d<a){b=a;a=d;id=h21(mod(i+g,P)+7.7);}else if(d<b)b=d;}return vec3(sqrt(a),sqrt(b),id);}`;
// mycelium surface: tufts, strands, chewed-leaf flecks. xy normal, z height, w leaf fleck mask
const FUNGUS = /* glsl */`
float strands(vec2 u,float P,float s){ vec2 w=u*P+1.3*vec2(vp(u*P*.5+s,P*.5),vp(u*P*.5+s+9.,P*.5)); float a=abs(vp(w,P)-.5),b=abs(vp(w+vec2(5.3,2.1),P)-.5); return max(smoothstep(.055,.0,a),smoothstep(.045,.0,b)*.8); }
vec2 fung(vec2 u){
  vec2 w=u+.020*(vec2(vp(u*11.,11.),vp(u*11.+4.,11.))-.5)+.007*(vec2(vp(u*41.,41.),vp(u*41.+4.,41.))-.5);
  vec3 a=wp(w*8.,8.),b=wp(w*19.,19.),c=wp(w*43.,43.),d=wp(w*90.,90.);
  float t1=sqrt(max(0.,1.-a.x*a.x*1.25)),t2=sqrt(max(0.,1.-b.x*b.x*1.45)),t3=sqrt(max(0.,1.-c.x*c.x*1.7)),t4=1.-min(1.,d.x);
  float h=t1*.40*(.55+.45*a.z)+t2*.32*(.45+.55*b.z)+t3*.20*(.5+.5*c.z)+t4*.08;
  float pit=smoothstep(.30,.06,wp(u*13.+3.,13.).x)*step(.40,wp(u*13.+3.,13.).z); h-=pit*.30;
  h+=.10*(vp(u*4.,4.)-.5);
  // per-pellet shade: which bits are still leaf, which are overgrown by hyphae
  float s=strands(u,40.,3.)*.6+strands(u,72.,7.)*.5;
  float fl=clamp((1.-min(1.,b.x*1.15+.30*(vp(u*64.,64.)-.5)))*.46+b.z*.34+(1.-min(1.,c.x+.3*(vp(u*110.,110.)-.5)))*.26*c.z+a.z*.10+.30*(vp(u*5.,5.)-.5)-s*.20+.04,0.,1.);
  return vec2(h,fl);
}`;
function bakeTex(renderer, q) {
  const N = q >= 2 ? 1024 : 512;
  const fungus = bake(renderer, N, N, `${TILE}${FUNGUS}
    void main(){ float e=1./${N}.; vec2 c=fung(vUv); float hx=fung(vUv+vec2(e,0)).x-fung(vUv-vec2(e,0)).x, hy=fung(vUv+vec2(0,e)).x-fung(vUv-vec2(0,e)).x;
      vec2 n=-vec2(hx,hy)/(2.*e)*.058; n/=sqrt(1.+dot(n,n)); o=vec4(n*.5+.5,clamp(c.x,0.,1.),clamp(c.y,0.,1.)); }`);
  // card atlas 4×2. bottom row: 0-2 hyphal fuzz, 3 long sparse hairs. top row: 4,5 gongylidia clusters, 6 mould, 7 loose web
  const cards = bake(renderer, q >= 2 ? 2048 : 1024, q >= 2 ? 1024 : 512, `
    float seg(vec2 p,vec2 a,vec2 b){vec2 d=b-a;return length(p-a-d*clamp(dot(p-a,d)/dot(d,d),0.,1.));}
    void main(){ vec2 g=vUv*vec2(4.,2.); vec2 id=floor(g),u=fract(g); float k=id.x+id.y*4.; float a=0.,t=0.; vec3 n=vec3(0.,0.,1.);
      float px=1./${q >= 2 ? 512 : 256}.;
      if(k<4.||k>5.5){ int N=k<3.?44:k<4.?9:k<7.?13:30; float hmax=k<3.?.93:.96;
        for(int i=0;i<44;i++){ if(i>=N) break; float f=float(i)+k*37.; float x0=.5+(h11(f*1.7+.3)-.5)*(k<3.?.74:.62), H=hmax*(k<3.?mix(.28,1.,pow(h11(f*2.9),1.6)):mix(.5,1.,h11(f*2.9)));
          float lean=(h11(f*5.1)-.5)*(k<3.?.50:.34), c1=(h11(f*7.7)-.5)*.20, ph=h11(f*3.3)*6.28;
          float y=u.y/H; if(y>1.02) continue; float env=smoothstep(.0,.12,x0)*smoothstep(1.,.88,x0);
          float x=x0+lean*y*y+c1*sin(y*5.+ph)*y; float sl=lean*2.*y+c1*(5.*cos(y*5.+ph)*y+sin(y*5.+ph)); float d=abs(u.x-x)/sqrt(1.+sl*sl/(H*H));
          float w=(k<3.?.0027:k<4.?.0045:.0036)*(1.15-.75*y); float m=(1.-smoothstep(w,w+px*1.6,d))*smoothstep(1.,.9,y)*(k<3.?mix(.95,.55,y):.9);
          // side branches
          for(int b=0;b<3;b++){ float yb=.25+.22*float(b)+.12*h11(f+float(b)*3.); vec2 q0=vec2(x0+lean*yb*yb+c1*sin(yb*5.+ph)*yb,yb*H); float an=(h11(f*9.+float(b))-.5)*2.2; vec2 q1=q0+vec2(sin(an),cos(an)*.8)*.13*(1.2-yb); float ds=seg(u,q0,q1); m=max(m,(1.-smoothstep(w*.6,w*.6+px*1.6,ds))*.65); }
          if(k==6.){ vec2 tip=vec2(x0+lean+c1*sin(5.+ph),H); m=max(m,1.-smoothstep(.016,.024,length(u-tip))); if(length(u-tip)<.024) t=1.; }
          a=max(a,m); }
        a*=smoothstep(0.,.02,u.x)*smoothstep(1.,.98,u.x)*smoothstep(1.,.97,u.y);
        t=max(t,u.y);
      } else { // pearly swollen hyphal tips
        float zb=-1.; for(int i=0;i<22;i++){ float f=float(i)+k*51.; float r=.085+.050*h11(f*3.1); float R=.33*sqrt(h11(f*1.3)); float an=h11(f*2.7)*6.283; vec2 c=.5+R*vec2(cos(an),sin(an)); vec2 q=u-c; float d=length(q); if(d<r){ float z=sqrt(r*r-d*d)+ (.34-R)*.55; if(z>zb){ zb=z; n=vec3(q/r,sqrt(max(0.,1.-d*d/(r*r)))); t=h11(f*8.1);} } a=max(a,1.-smoothstep(r-px,r+px,d)); } }
      o=vec4(a,t,n.xy*.5+.5); }`, {}, { wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping });
  // granule atlas 4×2: crumbs of chewed leaf / spent pulp. rg normal, b shade, a coverage
  const gran = bake(renderer, q >= 2 ? 1024 : 512, q >= 2 ? 512 : 256, `
    float gh(vec2 u,float k){ vec2 p=u*2.-1.; p+=.13*(vec2(vn2(u*4.+k*9.),vn2(u*4.+k*9.+31.))-.5)+.07*(vec2(vn2(u*11.+k*5.),vn2(u*11.+k*5.+17.))-.5); float h=-1.;
      for(int i=0;i<9;i++){ float f=float(i)+k*23.; float an=h11(f*2.7)*6.283,R=i==0?0.:.18+.34*h11(f*1.3),r=i==0?.52:mix(.20,.40,h11(f*3.9)); vec2 d=p-R*vec2(cos(an),sin(an)); d=mat2(cos(an),sin(an),-sin(an),cos(an))*d; d.x*=mix(1.,1.5,h11(f*6.1)); float q2=r*r-dot(d,d); if(q2>0.) h=max(h,sqrt(q2)*1.05+.12*(.6-R)); else h=max(h,-sqrt(-q2)*.8); }
      if(h>-.4){ vec3 v=voro2(u*9.+k*3.); h+=.13*(.45-v.x); v=voro2(u*21.+k*7.); h+=.055*(.45-v.x); h+=.05*(vn2(u*40.+k)-.5); } return h; }
    void main(){ vec2 g=vUv*vec2(4.,2.); vec2 id=floor(g),u=fract(g); float k=id.x+id.y*4.+1.; float e=1./${q >= 2 ? 256 : 128}.; float h=gh(u,k); vec2 n=vec2(gh(u+vec2(e,0.),k)-gh(u-vec2(e,0.),k),gh(u+vec2(0.,e),k)-gh(u-vec2(0.,e),k))/(4.*e)*.85; n/=sqrt(1.+dot(n,n));
      float lap=(gh(u+vec2(5.*e,0.),k)+gh(u-vec2(5.*e,0.),k)+gh(u+vec2(0.,5.*e),k)+gh(u-vec2(0.,5.*e),k))*.25-h; vec2 b=min(u,1.-u); o=vec4(-n*.5+.5,clamp(.50+h*.42+clamp(-lap*4.,-.45,.12),0.,1.)*smoothstep(-.02,.22,h),smoothstep(-.03,.03,h-.05)*step(.02,min(b.x,b.y))); }`, {}, { wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping });
  return { rts: [fungus, cards, gran], fungus: fungus.texture, cards: cards.texture, gran: gran.texture };
}
const TRI = /* glsl */`
vec4 triS(sampler2D T, vec3 p, vec3 n, float s, out vec3 nn){ vec3 w=pow(abs(n),vec3(4.)); w/=w.x+w.y+w.z; vec4 X=texture2D(T,p.zy*s),Y=texture2D(T,p.xz*s+.37),Z=texture2D(T,p.xy*s+.71);
  vec2 a=X.xy*2.-1.,b=Y.xy*2.-1.,c=Z.xy*2.-1.; nn=vec3(0.,a.y,a.x)*w.x+vec3(b.x,0.,b.y)*w.y+vec3(c.x,c.y,0.)*w.z; return X*w.x+Y*w.y+Z*w.z; }
float triH(sampler2D T, vec3 p, vec3 n, float s){ vec3 w=pow(abs(n),vec3(4.)); w/=w.x+w.y+w.z; return texture2D(T,p.zy*s).z*w.x+texture2D(T,p.xz*s+.37).z*w.y+texture2D(T,p.xy*s+.71).z*w.z; }`;

/* ====================================================================== */
/*  1. fungus gardens                                                      */
/* ====================================================================== */
function buildGarden(name, gid, h) {
  const def = GARDENS[name] || EXTRA[name], f0 = def.f, depth = def.depth || 0.74, obs = def.lobes.map(([c, r]) => ({ c: v3(...c), r: def.f && GARDENS[name] ? [r[0] * 1.04, r[1] * 1.04, r[2]] : r, lump: LUMP, freq: LFREQ })), sd = gid * 13.7;
  const env = (x, y, z) => { const n = noise3(x * LFREQ, y * LFREQ, z * LFREQ); let e = 9; for (const o of obs) { const d = ellD(o, x, y, z, n); if (d < e) e = d; } return e; };
  let fine = true;
  const F = (x, y, z) => {
    let e = env(x, y, z); if (!fine) e += 0.16 * sstep(-3.45, -2.95, z);   // the coarse back half ducks under the fine front half
    if (e > 0.30 || e < -1.15) return e;
    // folded comb: a gyroid labyrinth bent by noise until no period can be read
    const wx = noise3(x * 0.9 + sd, y * 0.9, z * 0.9) * 0.40 + noise3(x * 2.3, y * 2.3 + sd, z * 2.3) * 0.13, wy = noise3(x * 0.9, y * 0.9 + 31 + sd, z * 0.9) * 0.40 + noise3(x * 2.3 + 7, y * 2.3, z * 2.3 + sd) * 0.13, wz = noise3(x * 0.9, y * 0.9, z * 0.9 + 57 + sd) * 0.40;
    const f = f0, a = (x + wx) * f, b = (y + wy) * f * 0.84, c = (z + wz) * f;
    const gy = Math.sin(a) * Math.cos(b) + Math.sin(b) * Math.cos(c) + Math.sin(c) * Math.cos(a);
    const vary = noise3(x * 1.1 + 3, y * 1.1 + sd, z * 1.1);
    let hole = (gy + 0.20 - 0.55 * vary) / (f * 1.25);
    // finer pores between the big folds
    const f2 = f * 1.85, a2 = (x + wx * 0.8) * f2 + 1.7, b2 = (y + wy * 0.8) * f2, c2 = (z + wz * 0.8) * f2 + 0.6;
    const g2 = (Math.sin(a2) * Math.cos(b2) + Math.sin(b2) * Math.cos(c2) + Math.sin(c2) * Math.cos(a2) - 0.30 + 0.5 * vary) / (f2 * 1.3);
    if (fine) hole = Math.max(hole, Math.min(g2, e + 0.30));
    hole -= 0.24 * Math.max(0, -e - 0.08);                              // pits narrow with depth
    hole = Math.min(hole, e + (fine ? depth : depth * .8) * (1 + 0.40 * noise3(x * 1.7, y * 1.7, z * 1.7 + sd)));     // blind pits, not through-holes
    e += 0.10 * noise3(x * 2.3, y * 2.3, z * 2.3 + sd);
    let d = smax(e, hole, 0.11) - (def.mid ? 0 : 0.025);
    if (d < 0.25 && d > -0.25) d += def.mid ? 0.30 * (cells(x * 3.3 + 0.5 * wx, y * 3.3, z * 3.3 + sd) - 0.5) : 0.11 * (cells(x * 4.6 + 0.4 * wx, y * 4.6, z * 4.6 + sd) - 0.5) + (h < 0.07 ? 0.04 * (cells(x * 9, y * 9 + sd, z * 9) - 0.5) : 0);   // pulp pellets
    return d;
  };
  const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; for (const o of obs) ['x', 'y', 'z'].forEach((a, i) => { lo[i] = Math.min(lo[i], o.c[a] - o.r[i] - 0.4); hi[i] = Math.max(hi[i], o.c[a] + o.r[i] + 0.4); });
  let ymin = 1e9; const ch = chamber(name); ymin = ch.c[1] - ch.r[1] * 0.68 - 0.5; lo[1] = Math.max(lo[1], ymin); hi[2] = Math.min(hi[2], -0.12);
  // fine where the camera looks, coarse behind (overlapping seam)
  const zs = -3.05, soilOK = (x, y, z) => soilField(x, y, z) > -0.16;
  const m = meshSDF(F, [lo[0], lo[1], zs - h * 2], hi, h, (x, y, z) => z > zs - h * .6 && soilOK(x, y, z), def.mid ? .06 : .15); fine = false; const mb = meshSDF(F, lo, [hi[0], hi[1], zs + h * 8], h * 2.4, (x, y, z) => z < zs + h * 2.6 && soilOK(x, y, z)), v0 = m.pos.length / 3;
  for (const v of mb.pos) m.pos.push(v); for (const v of mb.nor) m.nor.push(v); for (const v of mb.idx) m.idx.push(v + v0); m.front = v0; m.sample0 = m.sample; m.sample = (x, y, z) => z > zs ? m.sample0(x, y, z) : mb.sample(x, y, z);
  const nv = m.pos.length / 3, aG = new Float32Array(nv * 4), aI = new Float32Array(nv).fill(gid); let top = -1e9, bot = 1e9;
  for (let i = 0; i < nv; i++) { const y = m.pos[i * 3 + 1]; if (y > top) top = y; if (y < bot) bot = y; }
  for (let i = 0; i < nv; i++) {
    const x = m.pos[i * 3], y = m.pos[i * 3 + 1], z = m.pos[i * 3 + 2], nx = m.nor[i * 3], ny = m.nor[i * 3 + 1], nz = m.nor[i * 3 + 2];
    const soil = soilField(x, y, z);
    aG[i * 4] = (.08 + .92 * Math.pow(aoAt(m.sample, x, y, z, nx, ny, nz), 1.1)) * lerp(0.35, 1, sstep(-0.05, 0.5, soil));
    aG[i * 4 + 1] = (y - bot) / (top - bot);
    aG[i * 4 + 2] = clamp(-env(x, y, z) / 0.75);
    aG[i * 4 + 3] = 0.5 + 0.5 * noise3(x * 0.9 + sd, y * 0.9, z * 0.9);
  }
  return { name, gid, obs, lo, hi, m, aG, geo: geoFrom(m, { aG: [aG, 4], aI: [aI, 1] }), top, bot };
}
function gardenMaterial(tex, grow, q) {
  const o = {
    transl: true, uniforms: { uTile: { value: tex.fungus }, uGrow: grow },
    vertPars: 'attribute vec4 aG; attribute float aI; varying vec4 vG; varying vec3 vNw; varying float vGr; uniform float uGrow[6]; varying float vMid;', vert: 'vG=aG; vNw=normal; vGr=uGrow[int(aI+.5)]; vMid=step(3.5,aI)*step(aI,4.5);',
    fragPars: `varying vec4 vG; varying vec3 vNw; varying float vGr,vMid; uniform sampler2D uTile; ${GLSL_NOISE}${TRI} vec3 gN; float gH,gCr,gLeaf,gSh;`,
    color: `{ vec3 n0=normalize(vNw),d1,d2; vec4 t1=triS(uTile,vW,n0,.85,d1); ${q >= 1 ? 'vec4 t2=triS(uTile,vW+3.1,n0,.23,d2);' : 'vec4 t2=t1; d2=vec3(0.);'}
      vec3 gg=normalize(cross(dFdx(vW),dFdy(vW))),Vv=normalize(cameraPosition-vW); float gz=smoothstep(.08,.55+.35*uPov,abs(dot(gg,Vv)))*smoothstep(.0,.40+.45*uPov,abs(dot(n0,Vv))); gN=normalize(n0+(d1*1.45+d2*.70)*mix(.15,1.,gz)); gH=mix(.52,t1.z*.6+t2.z*.4,mix(.30,1.,gz));   // a fuzzy skin hides its relief at grazing angles
      float hgt=vG.y+(vG.w-.5)*.34, cav=vG.z, sh=t1.w*.72+t2.w*.28;
      ${q >= 2 ? `{ vec3 Lk=normalize(vec3(-.42,.62,.66)); float nl=dot(n0,Lk); vec3 Lt=Lk-n0*nl; float lt=length(Lt)+.05,h2=triH(uTile,vW+Lt/lt*.030,n0,.85); gSh=smoothstep(.02,.34,h2-t1.z-.030*nl/lt/.11)*gz*smoothstep(.0,.42,nl)*(1.-uPov); }   // grains shade their neighbours` : 'gSh=0.;'}
      // moist chewed leaf, overgrown grain by grain with white hyphae
      float my=smoothstep(.12,.70,${q >= 2 ? '(1.-sh)*1.35' : '(1.-sh)*.75+.27'}+(vG.w-.5)*.75+t2.z*.35-.52+.25*smoothstep(.15,.75,hgt)-.45*smoothstep(.72,1.,hgt)); my*=smoothstep(.95,.10,cav);
      vec3 pulp=mix(vec3(.082,.055,.026),vec3(.068,.064,.034),smoothstep(.15,.55,hgt)), hyph=mix(vec3(.190,.150,.090),vec3(.232,.223,.188),smoothstep(.05,.40,hgt));
      vec3 c=mix(pulp*(.35+1.25*gH),hyph*(.42+.95*gH),my);
      c=mix(c,vec3(.082,.054,.026)*(.4+1.1*gH),smoothstep(.12,.70,cav)*.85);
      // freshest along the top and the crests, bleached further down
      float fr=smoothstep(.40,.90,hgt)*mix(.55,1.15,vGr)*smoothstep(.85,.25,cav);
      gLeaf=smoothstep(.0,.20,sh-mix(.62,.38,fr))*mix(.45,.90,fr);
      vec3 leaf=mix(vec3(.026,.030,.012),vec3(.088,.088,.038),t1.z)*mix(.75,1.3,vG.w); leaf=mix(vec3(.10,.070,.034)*(.5+.9*t1.z),leaf,smoothstep(.10,.55,fr));
      c=mix(c,leaf,gLeaf); c*=1.-.62*gSh;
      if(vMid>.5){ float w=clamp(sh*1.5-.25,0.,1.); vec3 m=mix(vec3(.020,.0105,.006),vec3(.080,.043,.020),w); m=mix(m,vec3(.17,.100,.044),smoothstep(.62,.80,w)*.75); m=mix(m,vec3(.17,.155,.115),smoothstep(.80,.95,vG.w)*smoothstep(.45,.75,gH)*.4); c=m*(.12+1.55*gH)*mix(1.,.55,cav)*(1.-.6*gSh); gLeaf=.8; gN=normalize(gN+(d1*.7+d2*.5)*gz); }
      diffuseColor.rgb=c; }`,
    rough: 'roughnessFactor=mix(.92,.62,gLeaf);',
    normal: 'normal=viewDirFromWorld(gN);',
    light: `gAO=vG.x*(.30+.70*smoothstep(.12,.60,gH)); gSpecOcc=.30;
      { vec3 V=normalize(cameraPosition-vW); float rim=pow(1.-saturate(dot(normalize(vNw),V)),2.5); vec3 k=diffuseColor.rgb; diffuseColor.rgb*=1.+rim*.60*(1.-gLeaf); gSSS=k*vec3(.90,.74,.52)*.26*(1.-gLeaf); gWrap=.45; gTrans=k*vec3(.65,.46,.24)*.40*smoothstep(.6,.0,vG.z); }`,
  };
  const m = lit(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, shadowSide: THREE.DoubleSide }), o); return m;
}

/* ---------- cards: hyphae fuzz, gongylidia, mould, root hairs — one instanced draw ---------- */
// per instance: aP position, aN axis, aS (width, height, kind 0..7, tilt seed), aC tint rgb + opacity
class Cards {
  constructor() { this.p = []; this.n = []; this.s = []; this.c = []; }
  add(p, n, w, h, kind, seed, col, op = 1) { this.p.push(p.x, p.y, p.z); this.n.push(n.x, n.y, n.z); this.s.push(w, h, kind, seed); this.c.push(col[0], col[1], col[2], op); }
  build(tex) {
    const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-.5, 0, 0, .5, 0, 0, .5, 1, 0, -.5, 1, 0]), 3)); g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute('aP', new THREE.InstancedBufferAttribute(new Float32Array(this.p), 3)); g.setAttribute('aN', new THREE.InstancedBufferAttribute(new Float32Array(this.n), 3)); g.setAttribute('aS', new THREE.InstancedBufferAttribute(new Float32Array(this.s), 4)); g.setAttribute('aC', new THREE.InstancedBufferAttribute(new Float32Array(this.c), 4));
    g.instanceCount = this.p.length / 3;
    const mat = lit(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, transparent: true, depthWrite: false, side: THREE.DoubleSide }), {
      transl: true, uniforms: { uCards: { value: tex.cards } },
      vertPars: `attribute vec3 aP,aN; attribute vec4 aS,aC; varying vec4 vS,vC; varying vec2 vQ; varying vec3 vNw,vR,vU;`,
      vert: `{ vec3 V=normalize(cameraPosition-aP); float s1=fract(aS.w*7.13),s2=fract(aS.w*13.71),s3=fract(aS.w*29.3); vQ=vec2(position.x+.5,position.y); vS=aS; vC=aC; vNw=aN;
        if(aS.z>3.5&&aS.z<5.5){ vec3 R=normalize(cross(vec3(0.,1.,.01),V)),Up=cross(V,R); float a=s1*6.283; vec3 r=R*cos(a)+Up*sin(a),u=cross(V,r); vR=r; vU=u; transformed=aP+aN*aS.y*.30+(r*position.x+u*(position.y-.5))*aS.x; vNw=V; }
        else { vec3 T=normalize(vec3(s1,s2,s3)*2.-1.+.01); float fc=aS.z>2.5&&aS.z<3.5?0.:smoothstep(.25,.95,dot(aN,V)); vec3 ax=normalize(aN*(1.-.80*fc)+T*(.75+.5*fc)); vec3 S=cross(ax,V); float l=length(S); S=l>.02?S/l:normalize(cross(ax,vec3(.3,.2,.9))); if(s2>.5) S=-S; vR=S; vU=ax; float gw=1.+.45*fc; transformed=aP-aN*.012*(1.-1.6*fc)+S*position.x*aS.x*gw+ax*(position.y-.35*fc)*aS.y*gw; } }`,
      fragPars: `varying vec4 vS,vC; varying vec2 vQ; varying vec3 vNw,vR,vU; uniform sampler2D uCards; vec4 gCd; float gB;`,
      color: `{ vec2 u=clamp(vQ,.004,.996); float k=floor(vS.z+.5); gCd=texture2D(uCards,(vec2(mod(k,4.),floor(k/4.))+u)/vec2(4.,2.)); gB=step(3.5,k)*step(k,5.5);
        diffuseColor=vec4(vC.rgb,gCd.r*vC.a); { float fc=(k<2.5||k>5.5)?smoothstep(.25,.95,dot(normalize(vNw),normalize(cameraPosition-vW))):0.; if(k>6.5) fc=1.; diffuseColor.a*=mix(1.,smoothstep(.0,.38,u.y)*smoothstep(1.,.72,u.y)*smoothstep(.02,.34,u.x)*smoothstep(.98,.66,u.x),fc); }   // lying flat: no cut edges
        if(gB>.5){ diffuseColor.rgb*=.75+.4*gCd.g; } else if(abs(k-6.)<.5) diffuseColor.rgb*=mix(1.,.35,step(.99,gCd.g)); if(diffuseColor.a<.02) discard; }`,
      rough: 'roughnessFactor=mix(.75,.30,gB);',
      normal: `{ vec3 n=normalize(vNw); if(gB>.5){ vec2 q=gCd.ba*2.-1.; n=normalize(vR*q.x+vU*q.y+normalize(vNw)*sqrt(max(0.,1.-dot(q,q)))); } normal=viewDirFromWorld(n); }`,
      light: `gAO=mix(.75,.55+.45*normal.z,gB); gSpecOcc=mix(.15,.45,gB); gSSS=diffuseColor.rgb*vec3(.9,.8,.62)*.8; gWrap=.6; gTrans=diffuseColor.rgb*.55;`,
    });
    const m = new THREE.Mesh(g, mat); m.receiveShadow = true; m.frustumCulled = false; m.renderOrder = 2; return m;
  }
}


/* ---------- granules: the crumbs the comb is really made of — camera-facing impostors with real normals ---------- */
// aP position, aN surface normal, aS (size, seed), aC albedo
class Granules {
  constructor() { this.p = []; this.n = []; this.s = []; this.c = []; }
  add(p, n, s, seed, c, k = 1) { this.p.push(p.x, p.y, p.z); this.n.push(n.x, n.y, n.z); this.s.push(s, seed); this.c.push(c[0] * k, c[1] * k, c[2] * k); }
  build(tex, shadow) {
    const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-.5, -.5, 0, .5, -.5, 0, .5, .5, 0, -.5, .5, 0]), 3)); g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    const A = (n, a, k) => g.setAttribute(n, new THREE.InstancedBufferAttribute(new Float32Array(a), k)); A('aP', this.p, 3); A('aN', this.n, 3); A('aS', this.s, 2); A('aC', this.c, 3); g.instanceCount = this.p.length / 3;
    const VP = 'attribute vec3 aP,aN,aC; attribute vec2 aS; varying vec2 vQ; varying vec3 vR,vU,vV,vNw,vC; varying float vK;';
    const VERT = far => `{ vec3 d=cameraPosition-aP; float L=length(d); vec3 V=normalize(${far ? 'normalize(vec3(-.42,.62,.66))' : 'd/L'}+aN*.55); float s1=fract(aS.y*7.13),s2=fract(aS.y*31.7),k=floor(aS.y*7.999); vec3 R=normalize(cross(vec3(0.,1.,.013),V)),Up=cross(V,R); float a=s1*6.283; vR=R*cos(a)+Up*sin(a); vU=cross(V,vR); vV=V; vNw=aN; vC=aC; vK=aS.y;
        vQ=vec2((mod(k,4.)+position.x+.5)/4.,(floor(k/4.)+position.y+.5)/2.); float sz=aS.x*${far ? '1.' : 'smoothstep(.0016,.0026,aS.x*projectionMatrix[1][1]/L)'};   // too small to see: collapse
        transformed=aP+aN*aS.x*.09+(vR*position.x*mix(.62,1.25,s2)+vU*position.y)*sz; }`;
    const o = { transl: true, uniforms: { uGran: { value: tex.gran } }, vertPars: VP, vert: VERT(false),
      fragPars: 'varying vec2 vQ; varying vec3 vR,vU,vV,vNw,vC; varying float vK; uniform sampler2D uGran; vec4 gT;',
      color: '{ gT=texture2D(uGran,vQ); float lum=dot(vC,vec3(.33)); vec3 c=mix(vC,vec3(.200,.190,.155),smoothstep(.62,.30,gT.b)*.75*smoothstep(.055,.07,lum)); diffuseColor=vec4(c*(.26+1.14*gT.b*gT.b),gT.a); }',
      normal: '{ vec2 q=gT.xy*2.-1.; vec3 n=normalize(normalize(vR)*q.x+normalize(vU)*q.y+normalize(vV)*sqrt(max(.02,1.-dot(q,q)))); normal=viewDirFromWorld(normalize(n+normalize(vNw)*.25)); }',
      light: 'gAO=.35+.65*gT.b; gSpecOcc=.35; gSSS=diffuseColor.rgb*vec3(.8,.66,.45)*.35; gWrap=.4; gTrans=diffuseColor.rgb*.25;' };
    const mat = lit(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, alphaTest: 0.45, alphaToCoverage: true }), o);
    const m = new THREE.Mesh(g, mat); m.receiveShadow = true; m.castShadow = shadow; m.frustumCulled = false;
    m.customDepthMaterial = litDepth({ uniforms: o.uniforms, vertPars: VP, vert: VERT(true), depthPars: 'varying vec2 vQ; uniform sampler2D uGran;', depthDiscard: 'if(texture2D(uGran,vQ).a<.5) discard;' }); return m;
  }
}

/* ====================================================================== */
/*  shared small helpers                                                   */
/* ====================================================================== */
const _m = new THREE.Matrix4(), _x = v3(), _y = v3(), _z = v3(), _q = new THREE.Quaternion();
/** matrix with local +Y along n, spun by a, at p */
function frame(p, n, a, sx, sy = sx, sz = sx, out = new THREE.Matrix4()) {
  _y.copy(n).normalize(); _x.set(Math.cos(a), 0.137, Math.sin(a)).addScaledVector(_y, -(_x.dot(_y))).normalize(); if (_x.lengthSq() < 0.5) _x.set(1, 0, 0);
  _z.crossVectors(_x, _y).normalize(); _x.crossVectors(_y, _z);
  return out.makeBasis(_x.clone().multiplyScalar(sx), _y.clone().multiplyScalar(sy), _z.clone().multiplyScalar(sz)).setPosition(p);
}
/** strata colour on the CPU (matches GLSL_STRATA closely enough for crumbs) */
function soilCol(y, r) {
  const d = -y, S = [[0, .02, .0125, .0075], [1.6, .06, .031, .0165], [5.2, .155, .067, .028], [9.5, .285, .108, .036], [18.5, .375, .195, .078], [25, .39, .27, .14]];
  let k = 0; while (k < S.length - 2 && d > S[k + 1][0]) k++; const t = clamp((d - S[k][0]) / (S[k + 1][0] - S[k][0])), b = lerp(.55, 1.15, r); return [1, 2, 3].map(i => lerp(S[k][i], S[k + 1][i], t) * b);
}
/** random points on the soil surface of the tunnels / chambers. from: list of [centre, reach] */
function wallPoint(R, dir, c, F = soilField) {
  const p = c.clone(); let f = F(p.x, p.y, p.z); if (f < 0.1) return null;
  for (let i = 0; i < 90; i++) { const st = Math.max(0.03, f * 0.7); p.addScaledVector(dir, st); f = F(p.x, p.y, p.z); if (f < 0.004) break; }
  if (f > 0.02) return null; const n = v3(); normalAt(p.x, p.y, p.z, n, 0.1, F); p.addScaledVector(n, -f); return { p, n };
}
const rdir = R => { const z = R() * 2 - 1, a = R() * TAU, r = Math.sqrt(1 - z * z); return v3(r * Math.cos(a), z, r * Math.sin(a)); };

/* ---------- lumps: soil pellets, pebbles, crumbs, debris ---------- */
function lumpGeo(detail, seed) {
  let g = new THREE.IcosahedronGeometry(1, detail); const p = g.attributes.position, key = new Map(), pos = [], idx = [];
  for (let i = 0; i < p.count; i++) { const k = [p.getX(i), p.getY(i), p.getZ(i)].map(v => Math.round(v * 1e3)).join(); if (!key.has(k)) { key.set(k, pos.length / 3); const x = p.getX(i), y = p.getY(i), z = p.getZ(i), r = 1 + 0.30 * noise3(x * 1.3 + seed, y * 1.3, z * 1.3) + 0.22 * noise3(x * 2.9, y * 2.9 + seed, z * 2.9); pos.push(x * r, y * r, z * r); } idx.push(key.get(k)); }
  g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
}
/** a torn, curled shred of chewed leaf lying on +Y */
function flakeGeo() {
  const pos = [0, .10, 0], idx = []; for (let i = 0; i < 7; i++) { const a = i / 7 * TAU, r = .72 + .5 * noise3(i * 1.9, 4.4, 1); const x = Math.cos(a) * r, z = Math.sin(a) * r * .8; pos.push(x, .34 * x * x - .22 * z * z + .10 * noise3(i * 2.3, 8, 3), z); idx.push(0, 1 + (i + 1) % 7, 1 + i); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
}
function lumpMaterial(tex) {
  // instanceColor = albedo; aK = (seed, kind: 0 soil, 1 stone, 2 fungus/leaf pulp)
  return lit(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, side: THREE.DoubleSide }), {
    uniforms: { uTile: { value: tex.fungus } }, vertPars: 'attribute vec2 aK; varying vec2 vK; varying vec3 vO,vOn; varying mat3 vIM;',
    vert: 'vK=aK; vO=position+aK.x*31.7; vOn=normal; vIM=mat3(modelMatrix)*mat3(instanceMatrix);',
    fragPars: `varying vec2 vK; varying vec3 vO,vOn; varying mat3 vIM; uniform sampler2D uTile; ${TRI} float gG; vec3 gNl;`,
    color: `{ float st=step(.5,vK.y)*step(vK.y,1.5); vec3 n0=normalize(vOn),d; vec4 t=triS(uTile,vO,n0,mix(.115,.19,st),d); gG=t.z; gNl=normalize(vIM*normalize(n0+d*mix(.95,.34,st))); gNl=normalize(gNl+normalize(vIM[1])*.40);
      diffuseColor.rgb*=mix((.34+1.15*gG)*mix(.72,1.22,t.w),.52+.50*t.z+.62*(t.w-.35),st); }`,
    rough: 'roughnessFactor=mix(.95,.58,step(.5,vK.y)*step(vK.y,1.5));', normal: 'normal=viewDirFromWorld(gNl);',
    light: 'gAO=.40+.60*smoothstep(.15,.6,gG); gAO*=.60+.40*smoothstep(-.9,.5,gNl.y); gSpecOcc=.3;' });
}
class Inst {  // growable static list → InstancedMesh
  constructor() { this.m = []; this.c = []; this.k = []; }
  add(m, c, seed, kind) { this.m.push(...m.elements); this.c.push(c[0], c[1], c[2]); this.k.push(seed, kind); }
  build(geo, mat) { const n = this.m.length / 16, g = geo.clone(); g.setAttribute('aK', new THREE.InstancedBufferAttribute(new Float32Array(this.k), 2)); const M = new THREE.InstancedMesh(g, mat, n); M.instanceMatrix.array.set(this.m); M.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.c), 3); M.castShadow = M.receiveShadow = true; M.computeBoundingSphere(); return M; }
}

/* ====================================================================== */
/*  2. brood                                                               */
/* ====================================================================== */
const ell = (ws, hs, sx, sy, sz, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => new THREE.SphereGeometry(1, ws, hs).applyMatrix4(new THREE.Matrix4().compose(v3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), v3(sx, sy, sz)));
/** tube along points with radii; returns a BufferGeometry. tFn(i/(n-1)) stored in uv.y */
function tube(pts, rad, sides, closed = true) {
  const n = pts.length, pos = [], nor = [], uv = [], idx = [], T = v3(), N = v3(), B = v3(), up = v3(0.13, 0.31, 0.94).normalize();
  for (let i = 0; i < n; i++) {
    T.subVectors(pts[Math.min(n - 1, i + 1)], pts[Math.max(0, i - 1)]).normalize(); if (i === 0) N.copy(up); N.addScaledVector(T, -N.dot(T)).normalize(); B.crossVectors(T, N);
    const r = rad[i], dr = (rad[Math.min(n - 1, i + 1)] - rad[Math.max(0, i - 1)]) / (pts[Math.min(n - 1, i + 1)].distanceTo(pts[Math.max(0, i - 1)]) + 1e-6);
    for (let s = 0; s <= sides; s++) { const a = s / sides * TAU, c = Math.cos(a), q = Math.sin(a), x = N.x * c + B.x * q, y = N.y * c + B.y * q, z = N.z * c + B.z * q; pos.push(pts[i].x + x * r, pts[i].y + y * r, pts[i].z + z * r); const nn = v3(x - T.x * dr, y - T.y * dr, z - T.z * dr).normalize(); nor.push(nn.x, nn.y, nn.z); uv.push(s / sides, i / (n - 1)); }
    if (i < n - 1) for (let s = 0; s < sides; s++) { const a = i * (sides + 1) + s, b = a + sides + 1; idx.push(a, a + 1, b, a + 1, b + 1, b); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3)); g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nor), 3)); g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2)); g.setIndex(idx); return g;
}
/** loft along Z: rings [z, yOffset, halfWidth, halfHeight]; positions get smooth normals */
function loft(rings, sides) {
  const n = rings.length, pos = [], idx = [], nor = [], v = (i, s) => { const [z, y, w, h] = rings[clamp(i, 0, n - 1)], a = s / sides * TAU; return v3(Math.cos(a) * w, y + Math.sin(a) * h, z); };
  for (let i = 0; i < n; i++) for (let s = 0; s <= sides; s++) {
    const p = v(i, s), dz = v(i + 1, s).sub(v(i - 1, s)), a = s / sides * TAU, [, , w, h] = rings[i], da = v3(-Math.sin(a) * w, Math.cos(a) * h, 0); pos.push(p.x, p.y, p.z);
    const nn = v3().crossVectors(dz, da).normalize(); if (nn.lengthSq() < .5) nn.set(0, 0, i ? -1 : 1); nor.push(nn.x, nn.y, nn.z);
    if (i < n - 1 && s < sides) { const A = i * (sides + 1) + s, B = A + sides + 1; idx.push(A, B, A + 1, A + 1, B, B + 1); }
  }
  // rings run from +Z (head) to −Z, so dz × da points outward
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3)); g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nor), 3)); g.setIndex(idx); return g;
}
const LR = 0.074, LA0 = -1.80, LA1 = 1.50;     // larva: centre-line radius and the arc it spans
function broodGeos(q) {
  const lo = q < 2 ? -2 : 0; const fin = (g, kind) => { const n = g.attributes.position.count, b = new Float32Array(n).fill(kind); g.setAttribute('aB', new THREE.BufferAttribute(b, 1)); if (!g.attributes.color) g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3)); if (!g.attributes.aT) g.setAttribute('aT', new THREE.BufferAttribute(new Float32Array(n * 2), 2)); return g; };
  // egg: a slightly bent, blunt ellipsoid (0.085 × 0.05)
  const egg = new THREE.SphereGeometry(1, 7 + (lo ? -1 : 0), lo ? 4 : 5); { const p = egg.attributes.position; for (let i = 0; i < p.count; i++) { const y = p.getY(i); p.setXYZ(i, p.getX(i) * .025 * (1 + .10 * y) + .004 * y * y, -p.getZ(i) * .025, y * .043); } egg.computeVertexNormals(); }
  // larva: a stout, almost featureless bean curled around its belly; tiny head at t = 0. The curl lies in local XZ
  const ts = lo ? [0, .02, .08, .15, .25, .38, .52, .66, .79, .90, .97, 1] : [0, .010, .035, .080, .125, .175, .25, .35, .46, .57, .68, .78, .865, .93, .975, 1], pts = [], rad = [], dome = (t, w) => t < w ? Math.sqrt(Math.max(0, 1 - (1 - t / w) ** 2)) : 1;
  for (const t of ts) { const a = lerp(LA0, LA1, t); pts.push(v3(Math.cos(a) * LR, 0, Math.sin(a) * LR)); rad.push(Math.max(.0006, dome(t, .11) * dome(1 - t, .27) * (.034 + .029 * sstep(.05, .50, t) - .006 * sstep(.72, 1, t)) * (1 - .09 * Math.exp(-(((t - .135) / .035) ** 2))))); }
  const sides = 10 + lo, larva = tube(pts, rad, sides); { const p = larva.attributes.position, n = larva.attributes.normal, u = larva.attributes.uv, T = new Float32Array(p.count * 2); for (let i = 0; i < p.count; i++) { const k = Math.min(ts.length - 1, (i / (sides + 1)) | 0), t = ts[k], a = lerp(LA0, LA1, t); u.setY(i, t); T[i * 2] = clamp(.5 - .5 * (n.getX(i) * Math.cos(a) + n.getZ(i) * Math.sin(a))); T[i * 2 + 1] = n.getY(i); } larva.setAttribute('aT', new THREE.BufferAttribute(T, 2)); }
  // pupa: an ant modelled in wax — one continuous skin, limbs pressed flat against the breast. head toward +Z, belly toward -Y
  const cream = [1, 1, 1], leg = [.93, .89, .80], eye = [.05, .035, .03], L = [], add = (g, color) => L.push({ g, color });
  let rings = [[.268, -.014, .004, .004], [.260, -.012, .032, .024], [.240, -.006, .058, .044], [.210, .002, .080, .058], [.176, .006, .088, .062], [.148, .008, .080, .057], [.126, .008, .057, .046], [.108, .008, .050, .046], [.086, .010, .061, .058], [.050, .014, .069, .068], [.008, .010, .062, .063], [-.032, .002, .050, .052], [-.060, -.004, .041, .041], [-.082, -.004, .043, .044], [-.102, -.004, .045, .046], [-.124, -.002, .058, .055], [-.162, .000, .074, .069], [-.212, -.002, .073, .068], [-.258, -.008, .052, .048], [-.290, -.014, .024, .022], [-.302, -.016, .003, .003]];
  if (lo) rings = rings.filter((_, i) => ![1, 5, 8, 11, 13, 17].includes(i)); add(loft(rings, 10 + lo), cream);
  for (const s of [-1, 1]) {
    add(ell(5, 4, .0085, .015, .014, s * .081, .012, .200), eye);
    for (let k = 0; k < 3; k++) { const z = .092 - k * .048, w = .046 - k * .006; add(tube([v3(s * w, -.014, z), v3(s * (.080 - k * .003), -.022 - k * .004, z + .030 - k * .030), v3(s * (.050 - k * .006), -.062, z - .060 - k * .010), v3(s * .018, -.068, z - .130 - k * .022)], [.016, .0185, .0150, .006], 3), leg); }
    add(tube([v3(s * .040, -.036, .236), v3(s * .066, -.044, .180), v3(s * .044, -.060, .115), v3(s * .016, -.066, .050)], [.010, .0105, .0115, .009], 3), leg);
    if (!lo) add(ell(5, 4, .015, .010, .030, s * .020, -.036, .246, .5, s * -.5), leg);
  }
  const pupa = mergeGeos(L); { const p = pupa.attributes.position, nn = pupa.attributes.normal, T = new Float32Array(p.count * 2);
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i); T[i * 2] = z; T[i * 2 + 1] = clamp((y + .06) / .07);
      // tucked in: the face bows to the breast, the gaster curls under
      const f = z > .03 ? 1 : z < -.05 ? -1 : 0; if (!f) continue; const z0 = f > 0 ? .03 : -.05, k = f > 0 ? 4.6 : 2.6, th = Math.abs(z - z0) * k, c = Math.cos(th), s = Math.sin(th), ny = nn.getY(i), nz = nn.getZ(i) * f;
      p.setXYZ(i, x, -(1 - c) / k + y * c, z0 + f * (s / k + y * s)); nn.setXYZ(i, nn.getX(i), ny * c - nz * s, f * (ny * s + nz * c));
    }
    pupa.setAttribute('aT', new THREE.BufferAttribute(T, 2)); }
  return { egg: fin(egg, 0), larva: fin(larva, 1), pupa: fin(pupa, 2) };
}
const BROOD_V = /* glsl */`
    #ifdef USE_INSTANCING
    if(aB>.5&&aB<1.5){ // every larva is curled and fed differently; the head end sways now and then
      float s1=fract(aSd*7.31),s2=fract(aSd*23.7),t=uv.y,hd=smoothstep(.55,.0,t); float w=sin(uTime*(.7+aSd)+aSd*40.)*.5+.5*sin(uTime*2.1*(.6+aSd)+aSd*17.);
      float a=mix(${LA0.toFixed(2)},${LA1.toFixed(2)},t),k=mix(.70,1.12,s1),d=dot(transformed.xz,vec2(cos(a),sin(a)))-${LR.toFixed(3)},e=dot(transformed.xz,vec2(-sin(a),cos(a))),a1=a*k+w*.13*hd*hd,R1=${LR.toFixed(3)}/k; d*=mix(.84,1.12,s2); transformed.y*=mix(.84,1.10,s2);
      transformed.xz=vec2(cos(a1),sin(a1))*(R1+d)+vec2(-sin(a1),cos(a1))*e-vec2(R1-${LR.toFixed(3)},0.); transformed.y+=hd*hd*.014*w+.010*sin(t*3.+s2*6.); gDA=a1-a; }
    #endif
`;
function broodMaterial() {
  return lit(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3, vertexColors: true }), {
    transl: true, vertPars: 'attribute float aB,aSd; attribute vec2 aT; varying vec4 vB; varying vec2 vT; varying vec3 vNw,vTn;',
    vert: `{ vB=vec4(aB,uv,aSd); vT=aT; vTn=vec3(0.); float gDA=0.; ${BROOD_V}
      #ifdef USE_INSTANCING
      vec3 nn=normal; if(aB>.5&&aB<1.5) nn.xz=mat2(cos(gDA),sin(gDA),-sin(gDA),cos(gDA))*nn.xz; vNw=normalize(mat3(modelMatrix)*mat3(instanceMatrix)*nn); if(aB>.5&&aB<1.5){ float a=mix(${LA0.toFixed(2)},${LA1.toFixed(2)},uv.y)+gDA; vTn=normalize(mat3(modelMatrix)*mat3(instanceMatrix)*vec3(-sin(a),0.,cos(a))); } else if(aB>1.5) vTn=normalize(mat3(modelMatrix)*mat3(instanceMatrix)*vec3(0.,0.,1.));
      #else
      vNw=normal;
      #endif
      }`,
    fragPars: `varying vec4 vB; varying vec2 vT; varying vec3 vNw,vTn; ${GLSL_NOISE} float gEye,gThin;`,
    color: `{ float k=floor(vB.x+.5); float s=vB.w; gEye=0.; gThin=0.; vec3 c;
      vec3 V=normalize(cameraPosition-vW); float nv=saturate(dot(normalize(vNw),V));
      if(k<.5){ c=mix(vec3(.42,.412,.365),vec3(.300,.292,.242),nv*nv); gThin=1.; }                       // a clear shell around a milky yolk
      else if(k<1.5){ float t=vB.z,s1=fract(s*5.3); c=mix(vec3(.385,.358,.288),vec3(.370,.354,.298),s1); gThin=.8;
        float n=vn3(vec3(vT*3.,t*6.)+s*19.);
        float gut=smoothstep(.22,.48,t)*smoothstep(.97,.72,t)*smoothstep(.30,.95,nv)*(.45+.75*n); c=mix(c,mix(vec3(.105,.090,.050),vec3(.150,.118,.066),s1),gut*mix(.25,.80,fract(s*11.7)));
        float fold=.5+.5*cos(t*75.4); c*=1.-.22*fold*fold*vT.x*vT.x; c=mix(c,vec3(.36,.25,.125),smoothstep(.085,.02,t)*.55); c=mix(c,vec3(.13,.060,.028),smoothstep(.022,.0,t)*.8); }
      else { gEye=step(vColor.r,.3); float age=smoothstep(.62,1.,s); c=vec3(.365,.340,.272)*vColor.rgb; { float a1=(vT.x-.112)/.012,a2=(vT.x+.082)/.018; c*=1.-.50*exp(-a1*a1)-.45*exp(-a2*a2); } c=mix(c,vec3(.215,.112,.046)*vColor.rgb,age*.8); c*=.66+.34*smoothstep(-.1,.75,vT.y+.55*step(vT.x,-.11)); gThin=.45*(1.-age);
        if(gEye>.5) c=mix(vec3(.11,.060,.042),vec3(.014,.010,.009),smoothstep(.1,.5,s)); }
      diffuseColor.rgb=c; }`,
    rough: 'roughnessFactor=vB.x<.5?.17:vB.x<1.5?.25:.36;',
    normal: `{ vec3 n=normalize(vNw);
      if(vB.x>.5&&vB.x<1.5){ float t=vB.z,ph=t*75.4+1.2*(vn3(vec3(vT*2.,t*5.)+vB.w*31.)-.5); float am=mix(.012,.21,vT.x*vT.x)*(.4+1.2*vn3(vec3(vT.yx*2.3,t*9.)+vB.w*7.))*smoothstep(.09,.2,t)*smoothstep(1.,.86,t); n=normalize(n+vTn*sin(ph)*am); n=normalize(n+.075*(vec3(vn3(vW*38.),vn3(vW*38.+7.),vn3(vW*38.+13.))*2.-1.)); }
      else if(vB.x>1.5&&vT.x<-.115){ float f=(vT.x+.115)/.050,q=fract(f)-.5; n=normalize(n+vTn*q*q*q*1.6*smoothstep(-.29,-.26,vT.x)); }
      normal=viewDirFromWorld(n); }`,
    light: `{ vec3 k=diffuseColor.rgb; float e=1.-gEye; gWrap=mix(.55,.95,gThin); gSSS=k*vec3(1.,.80,.56)*mix(.30,.85,gThin)*e; gTrans=k*vec3(1.10,.80,.50)*mix(.7,1.2,gThin)*e; gAO=.42+.58*smoothstep(-.95,.5,vNw.y); gSpecOcc=.85; diffuseColor.rgb*=mix(1.,.62,gThin); }` });
}
const broodDepth = () => litDepth({ vertPars: 'attribute float aB,aSd;', vert: `{ float gDA=0.; ${BROOD_V} }` }, THREE.FrontSide);
/** instanced brood; the static part comes first, carried items follow behind it */
class BroodPool {
  constructor(geo, mat, cap, dyn, depth) { this.g = geo; geo.setAttribute('aSd', new THREE.InstancedBufferAttribute(new Float32Array(cap + dyn), 1).setUsage(THREE.DynamicDrawUsage)); this.mesh = new THREE.InstancedMesh(geo, mat, cap + dyn); if (depth) this.mesh.customDepthMaterial = depth; this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.mesh.frustumCulled = false; this.mesh.castShadow = this.mesh.receiveShadow = true; this.cap = cap; this.dyn = dyn; this.n = 0; this.d = 0; this.mesh.count = 0; }
  put(i, m, seed) { m.toArray(this.mesh.instanceMatrix.array, i * 16); this.g.attributes.aSd.array[i] = seed; }
  addStatic(m, seed) { if (this.n >= this.cap) return false; this.put(this.n++, m, seed); this.touch(0, this.n); return true; }
  touch(a, b) { const M = this.mesh.instanceMatrix, S = this.g.attributes.aSd; if (M.updateRanges.length > 8) { M.clearUpdateRanges(); S.clearUpdateRanges(); a = 0; b = this.cap + this.dyn; } M.addUpdateRange(a * 16, (b - a) * 16); S.addUpdateRange(a, b - a); M.needsUpdate = S.needsUpdate = true; }
  begin() { this.d = 0; }
  add(m, seed) { if (this.d < this.dyn) this.put(this.n + this.d++, m, seed); }
  end() { this.mesh.count = this.n + this.d; if (this.d) this.touch(this.n, this.n + this.d); }
}

/* ====================================================================== */
/*  4. fibres: roots, rootlets, mycelium threads, mould — one merged mesh   */
/* ====================================================================== */
class Fibres {
  constructor() { this.L = []; this.tri = 0; }
  // kind 0 root, 1 mycelium. colour linear
  add(pts, rad, sides, col, kind) { if (pts.length < 2) return; const g = tube(pts, rad, sides);
    if (kind !== 1 && sides > 4) { const p = g.attributes.position, m = sides + 1; for (let i = 0; i < p.count; i++) { const k = (i / m) | 0, c = pts[k], s = i % m % sides, r = 1 + .20 * noise3(s * 1.7 + 3, k * .55, rad[0] * 900) + .13 * noise3(s * 2.9, k * 1.3 + 40, rad[0] * 900); p.setXYZ(i, c.x + (p.getX(i) - c.x) * r, c.y + (p.getY(i) - c.y) * r, c.z + (p.getZ(i) - c.z) * r); } }
    this.L.push({ g, col, kind, len: pts.length, rad }); this.tri += g.index.count / 3; }
  build(tex) {
    let nv = 0, ni = 0; for (const { g } of this.L) { nv += g.attributes.position.count; ni += g.index.count; }
    const P = new Float32Array(nv * 3), N = new Float32Array(nv * 3), C = new Float32Array(nv * 3), F = new Float32Array(nv * 4), I = new Uint32Array(ni); let v = 0, i = 0;
    for (const { g, col, kind, len, rad } of this.L) { const n = g.attributes.position.count; P.set(g.attributes.position.array, v * 3); N.set(g.attributes.normal.array, v * 3); for (let k = 0; k < n; k++) { C.set(col, (v + k) * 3); const u = g.attributes.uv.array; F[(v + k) * 4] = u[k * 2]; F[(v + k) * 4 + 1] = u[k * 2 + 1] * len; F[(v + k) * 4 + 2] = kind; F[(v + k) * 4 + 3] = rad[Math.min(len - 1, Math.round(u[k * 2 + 1] * (len - 1)))]; } const ix = g.index.array; for (let k = 0; k < ix.length; k++) I[i++] = ix[k] + v; v += n; g.dispose(); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 3)); g.setAttribute('color', new THREE.BufferAttribute(C, 3)); g.setAttribute('aF', new THREE.BufferAttribute(F, 4)); g.setIndex(new THREE.BufferAttribute(I, 1)); g.computeBoundingSphere();
    const mat = lit(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.75, vertexColors: true }), {
      transl: true, vertPars: 'attribute vec4 aF; varying vec4 vF; varying vec3 vNw;', uniforms: { uTile: { value: tex.fungus } }, vert: 'vF=aF; vNw=normal;', fragPars: `varying vec4 vF; varying vec3 vNw; uniform sampler2D uTile; ${GLSL_NOISE}${TRI} float gB,gCt=1.; vec3 gNf;`,
      color: `{ float c=cos(vF.x*6.2832),s=sin(vF.x*6.2832); vec3 p=vec3(c*1.6,s*1.6,vF.y*.30)+vF.w*70.; float a=vn3(p*vec3(2.2,2.2,1.3)),b=vn3(p*vec3(.8,.8,5.)+9.); vec3 n0=normalize(vNw),d; vec4 t=triS(uTile,vW,n0,1.7,d); float fc=step(1.5,vF.z),st=vn3(vec3(c*5.,s*5.,vF.y*.22)+vF.w*31.),cr=smoothstep(.62,.80,vn3(vec3(c*1.2,s*1.2,vF.y*1.9)+vF.w*13.)); gB=a*.35+st*.35+t.z*.50-.22*cr; gNf=normalize(n0+d*1.1+normalize(vec3(-n0.y,n0.x,.001))*(st-.5)*.9);
        if(abs(vF.z-1.)>.5){ diffuseColor.rgb*=.16+1.45*gB*gB*1.25; diffuseColor.rgb*=1.-.35*smoothstep(.62,.80,b); float dirt=smoothstep(.50,.72,vn3(vW*3.1)*.55+t.z*.45+fc*.42*(1.-smoothstep(.10,.62,n0.z))); diffuseColor.rgb=mix(diffuseColor.rgb,mix(vec3(.050,.027,.015),vec3(.14,.060,.026),smoothstep(-2.,-8.,vW.y))*(.4+1.1*t.z),dirt*.85); gCt=mix(1.,.22+.78*smoothstep(-.05,.60,n0.z),fc); diffuseColor.rgb*=mix(1.,gCt,.55); } else diffuseColor.rgb*=.8+.4*a; }`,
      normal: 'if(abs(vF.z-1.)>.5) normal=viewDirFromWorld(gNf);',
      light: '{ float my=1.-step(.5,abs(vF.z-1.)); gAO=gCt; gSpecOcc=.35; gSSS=diffuseColor.rgb*vec3(.8,.62,.40)*mix(.12,.8,my); gTrans=diffuseColor.rgb*mix(.05,.6,my); gWrap=.35; }' });
    const m = new THREE.Mesh(g, mat); m.castShadow = m.receiveShadow = true; m.frustumCulled = false; return m;
  }
}
function buildRoots(F, cards, R, q, solid) {
  const pale = [.31, .215, .115], brown = [.125, .066, .031], root = (p, d, r0, len, face, depth) => {
    const step = clamp(r0 * 2.6, 0.155, 0.27), n = Math.ceil(len / step), pts = [], rad = [], sd = R() * 90; p = p.clone(); d = d.clone().normalize();
    for (let i = 0; i <= n; i++) {
      const t = i / n, r = Math.max(0.0045, r0 * (1 - 0.90 * Math.pow(t, 0.75))) * (depth ? 1 : sstep(-.02, .10, t) * .6 + .4);
      pts.push(p.clone()); rad.push(r * (1 + .16 * noise3(i * .55, sd, 0) + .10 * noise3(i * 1.4, sd, 4)));
      d.x += .30 * noise3(p.x * 2.6, p.y * 2.6 + 9, sd) * step * 5; d.y += .16 * noise3(p.x * 2.6 + 50, p.y * 2.6, sd) * step * 5;   // kinks around grains
      d.x += 0.30 * noise3(p.x * .8, p.y * .8, sd) * step * 5; d.y += (0.20 * noise3(p.x * .8 + 40, p.y * .8, sd) - 0.05) * step * 5; d.z += 0.22 * noise3(p.x * .8, p.y * .8 + 40, sd) * step * 5;
      if (face) { // slide around cavities, weave in and out of the cut plane
        const f = soilField(p.x + d.x * .7, p.y + d.y * .7, -0.05); if (f > -0.30) { const g = normalAt(p.x + d.x * .5, p.y + d.y * .5, -0.05, _x, .15, soilField); d.addScaledVector(g, -(f + .30) * 1.6); d.z = 0; }
        d.z = 0; d.normalize(); p.addScaledVector(d, step); p.z = clamp(.004 - r * .45 + (.012 + r * .45) * noise3(p.x * .9, p.y * .9, sd), -0.15, Math.min(.012, .085 - r * 1.35));
      } else { d.normalize(); p.addScaledVector(d, step); if (p.z > -0.35) d.z -= .25; if (p.z < -4.4) d.z += .25; if (p.z > -.20) { p.z = -.20; d.z = -Math.abs(d.z); } }
      if (p.y < -16 || p.y > 2.5) break; if (!face && soilField(p.x, p.y, p.z) > .15 && field(p.x, p.y, p.z) < -.12) break;   // ends inside the fungus
    }
    const cm_ = clamp(R() * .45 + depth * .30 - r0 * 1.5), ck = lerp(.8, 1.15, R()), col = [0, 1, 2].map(k => lerp(brown[k], pale[k], cm_) * ck);
    // only emit what can be seen: at the glass, or hanging in air
    let a = []; let ar = []; const flush = () => { if (a.length > 1) F.add(a, ar, r0 > .05 ? 8 : r0 > .02 ? 5 : 3, col, face ? 2 : 0); a = []; ar = []; };
    for (let i = 0; i < pts.length; i++) { const f = soilField(pts[i].x, pts[i].y, pts[i].z), vis = face ? pts[i].z + rad[i] > -0.01 || f > -.3 : f > -rad[i] - .22; if (vis) { a.push(pts[i]); ar.push(rad[i]); } else { if (a.length) { a.push(pts[i]); ar.push(rad[i]); } flush(); } } flush();
    // hairs and branches
    for (let i = 2; i < pts.length - 1; i++) {
      const f = soilField(pts[i].x, pts[i].y, pts[i].z);
      const seen = face ? pts[i].z + rad[i] > 0 : f > 0.05;
      if (seen && rad[i] < .06 && R() < (q >= 2 ? .75 : .3)) { const t = _x.subVectors(pts[i + 1], pts[i]).normalize().clone(), o = rdir(R); if (face) { o.z = Math.abs(o.z) * .15; } o.addScaledVector(t, -o.dot(t)).normalize(); const b = lerp(.6, 1, R()); cards.add(pts[i].clone().addScaledVector(o, rad[i] * .6).setZ(face ? 0.012 + R() * .01 : pts[i].z), o, .12, lerp(.10, .24, R()), 3, R(), [.42 * b, .34 * b, .22 * b], .55); }
      if (depth < 3 && rad[i] > .008 && R() < step * (depth === 0 ? 1.05 : depth === 1 ? .7 : .35)) { const t = _x.subVectors(pts[i + 1], pts[i]).normalize().clone(), o = rdir(R); if (face) o.z = 0; else o.multiplyScalar(1); o.addScaledVector(t, -o.dot(t)).normalize(); root(pts[i], t.multiplyScalar(lerp(.3, .9, R())).add(o), rad[i] * lerp(.22, .55, R() ** 1.4), lerp(.5, 3.4, R() ** 1.3) * (depth ? .55 : 1) * clamp(rad[i] / .045, .45, 1.4), face, depth + 1); }
    }
  };
  // at the glass
  const face = [[-24.6, .150, 14], [7.6, .125, 11], [23.7, .160, 15], [-6.9, .100, 8], [-20.4, .075, 8], [16.1, .090, 10], [-16.8, .055, 6], [-11.6, .065, 6], [1.7, .075, 6], [4.4, .040, 5], [11.3, .060, 6], [13.6, .040, 5], [21.6, .050, 8], [25.8, .060, 8], [-9.2, .036, 5], [-22.6, .045, 7], [-0.6, .034, 4]].slice(0, [4, 9, 17, 17][q]);
  for (const [x, r, l] of face) root(v3(x, -0.15 - R() * .3, -.12), v3((R() - .5) * .7, -1, 0), r, l, true, 0);
  // through chambers and tunnels, in depth
  for (const [x, y, z, r, l, dx, dz] of [[-15.4, -3.2, -1.5, .085, 9, .10, -.05], [-11.6, -3.4, -2.3, .055, 3.3, -.15, .05], [6.6, -3.6, -2.0, .075, 8, .15, -.1], [12.4, -3.8, -1.2, .06, 6, -.1, -.1], [-3.6, -9.6, -2.4, .06, 6, .25, 0], [-6.8, -4.2, -1.2, .05, 5, .1, .1], [1.2, -3.1, -.9, .045, 5, -.15, 0], [16.8, -2.5, -1.1, .06, 6, .05, 0], [14.6, -12.4, -1.9, .035, 4, .1, 0], [-19.3, -13.0, -1.9, .035, 4, .15, 0]].slice(0, q >= 1 ? 99 : 4)) root(v3(x, y, z), v3(dx, -1, dz), r, l, false, 1);
}

/* ====================================================================== */
/*  5. small static life and remains (merged, dull chitin)                 */
/* ====================================================================== */
function buildBits(spotsMidden, spotsWall, R) {
  const L = [], ch = r => { const k = lerp(.6, 1.3, r); return [.034 * k, .0135 * k, .006 * k]; };
  const put = (parts, p, n, a, s, tilt = 0) => { const m = frame(p, n, a, s); if (tilt) m.multiply(new THREE.Matrix4().makeRotationZ(tilt)); for (const [g, color] of parts) L.push({ g, m, color }); };
  const leg = () => tube([v3(0, 0, 0), v3(.16, .10, .02), v3(.34, .015, .05), v3(.47, .0, .06)], [.016, .021, .013, .006], 5);
  // heads, thoraces, gasters, legs of the dead
  spotsMidden.forEach((o, i) => { const c = ch(R()), k = [0, 3, 2, 4, 3, 1, 4][i % 7], s = lerp(.5, 1.0, R());
    if (k === 0) put([[ell(10, 7, .17, .09, .15, 0, .05, 0), c], [ell(9, 7, .085, .07, .08, -.075, .075, -.075), c], [ell(9, 7, .085, .07, .08, .075, .075, -.075), c], [tube([v3(.06, .04, .13), v3(.10, .04, .21), v3(.03, .04, .25)], [.022, .018, .005], 5), c], [ell(6, 5, .02, .02, .02, .14, .08, .03), [.01, .008, .008]]], o.p, o.n, R() * TAU, s);
    else if (k === 1) put([[ell(10, 7, .12, .075, .17, 0, .05, 0), c.map(v => v * .8)]], o.p, o.n, R() * TAU, s);
    else if (k === 2) put([[ell(9, 7, .075, .07, .15, 0, .05, 0), c], [ell(6, 5, .05, .06, .05, 0, .07, .10), c], [leg(), c]], o.p, o.n, R() * TAU, s);
    else put([[leg(), c]], o.p.clone().addScaledVector(o.n, .015), o.n, R() * TAU, s * lerp(.8, 1.2, R())); });
  // springtails and mites
  spotsWall.forEach((o, i) => { const s = lerp(.8, 1.2, R()), a = R() * TAU;
    if (i % 3) { const w = i % 2 ? [.42, .40, .37] : [.20, .17, .19]; const P = [[ell(7, 6, .016, .016, .040, 0, .020, 0), w], [ell(6, 5, .012, .012, .013, 0, .022, .046), w], [ell(4, 3, .003, .003, .003, .008, .029, .052), [.02, .02, .02]], [ell(4, 3, .003, .003, .003, -.008, .029, .052), [.02, .02, .02]]];
      for (const q of [-1, 1]) { P.push([tube([v3(q * .005, .027, .055), v3(q * .017, .034, .075), v3(q * .024, .026, .095)], [.0022, .0022, .0014], 3), w]); for (const z of [.022, .006, -.010]) P.push([tube([v3(q * .010, .012, z), v3(q * .022, .012, z + .004), v3(q * .027, 0, z + .006)], [.0025, .002, .001], 3), w]); } P.push([tube([v3(0, .014, -.036), v3(0, .008, -.056), v3(0, .001, -.040)], [.003, .0025, .001], 3), w]); put(P, o.p, o.n, a, s); }
    else { const c = [.22, .10, .045], P = [[ell(9, 7, .026, .020, .032, 0, .022, 0), c], [ell(5, 4, .008, .007, .010, 0, .015, .034), c]]; for (const q of [-1, 1]) for (let k = 0; k < 4; k++) { const z = .022 - k * .013, f = (1.2 - k) * .014; P.push([tube([v3(q * .016, .014, z), v3(q * .034, .025, z + f), v3(q * .048, 0, z + f * 1.8)], [.0028, .0024, .0012], 3), c]); } put(P, o.p, o.n, a, s); } });
  if (!L.length) return null; const g = mergeGeos(L);
  const m = new THREE.Mesh(g, lit(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, vertexColors: true }), { fragPars: GLSL_NOISE, color: 'float d=vn3(vW*9.); diffuseColor.rgb*=.45+.9*vn3(vW*31.); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.13,.095,.06),smoothstep(.50,.78,d)*.7);', rough: 'roughnessFactor=mix(.6,1.,vn3(vW*17.));', light: 'gSpecOcc=.12;' })); m.castShadow = m.receiveShadow = true; m.frustumCulled = false; return m;
}
/** hanging condensation */
function buildDrops(list) {
  const g = new THREE.SphereGeometry(1, 8, 5), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const y = p.getY(i); p.setY(i, y < 0 ? y * .92 : y * .15); const k = 1 + .10 * (1 - Math.abs(y)); p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k); } g.computeVertexNormals();
  const mat = lit(new THREE.MeshStandardMaterial({ color: 0x0c0806, roughness: 0.03, transparent: true, depthWrite: false }), {
    vertPars: 'varying vec3 vNw;', vert: 'vNw=normalize(mat3(instanceMatrix)*normal);', fragPars: 'varying vec3 vNw;',
    light: 'gSpecOcc=1.;', end: `{ vec3 V=normalize(cameraPosition-vW),N=normalize(vNw); float nv=saturate(dot(N,V)),fr=pow(1.-nv,3.);
      vec3 T=refract(-V,N,.75); float up=smoothstep(-.5,.9,-T.y); vec3 L=caveIrr(vW,normalize(T+vec3(0.,.01,0.)),volAt(vW)); float ca=pow(saturate(dot(-N,normalize(vec3(-.42,.62,.66)))),3.),vx=volAt(vW).x*(1.-uPov); vec3 Rr=reflect(-V,N); float gl=(pow(saturate(dot(Rr,normalize(vec3(-.30,.45,.84)))),160.)*2.6+pow(saturate(dot(Rr,normalize(vec3(.35,.05,.93)))),60.)*.22)*vx+pow(nv,420.)*1.3*uPov;   // light gathered on the far side of the lens
      outgoingLight+=L*vec3(.30,.17,.09)*(.25+.75*up)+ca*vec3(.55,.42,.30)*vx; outgoingLight*=mix(1.,.45,fr); outgoingLight+=gl*vec3(1.,.96,.88); diffuseColor.a=clamp(.42*smoothstep(-.6,.5,N.y)+.10+.35*fr+dot(outgoingLight,vec3(.33))*.9,0.,1.); }` });
  const m = new THREE.InstancedMesh(g, mat, list.length); list.forEach((o, i) => m.setMatrixAt(i, frame(o.p, o.n, 0, o.s, o.s * o.k, o.s, _m))); m.renderOrder = 3; m.computeBoundingSphere(); return m;
}

/* ====================================================================== */
/*  6. leaf fragments                                                      */
/* ====================================================================== */
function bakeLeaf(renderer, q) {
  // xy normal, z vein height, w mottling. u runs along the midrib, 1 tile ≈ 1.6 cm
  const N = q >= 2 ? 512 : 256;
  return bake(renderer, N, N, `${TILE}
    vec2 lf(vec2 u){ float s=0.; vec2 wb=u+.010*(vec2(vp(u*8.,8.),vp(u*8.+3.,8.))-.5); float off=abs(u.y-.5); float x=wb.x*4.+off*1.5+.9*off*off; float f=.5-abs(fract(x)-.5); float w=.030+.050*smoothstep(.5,.0,off); s=smoothstep(w,w*.25,f)*(.55+.45*smoothstep(.5,.05,off));
      s=max(s,smoothstep(.020,.007,off));
      vec2 q=u+.022*(vec2(vp(u*20.,20.),vp(u*20.+3.,20.))-.5)+.010*(vec2(vp(u*47.,47.),vp(u*47.+3.,47.))-.5); vec3 A=wp(q*15.,15.),B=wp(q*41.,41.); s=max(s,smoothstep(.10,.0,A.y-A.x)*.42); s=max(s,smoothstep(.16,.0,B.y-B.x)*.22);
      return vec2(s,.5+.45*(vp(u*7.,7.)-.5)+.12*(A.z-.5)+.16*(B.z-.5)+.12*(vp(u*60.,60.)-.5)); }
    void main(){ float e=1./${N}.; vec2 c=lf(vUv); float hx=lf(vUv+vec2(e,0)).x-lf(vUv-vec2(e,0)).x, hy=lf(vUv+vec2(0,e)).x-lf(vUv-vec2(0,e)).x; vec2 n=vec2(hx,hy)/(2.*e)*.0062; n/=sqrt(1.+dot(n,n)); o=vec4(n*.5+.5,c.x,c.y); }`);
}
function leafMesh(tex, cap, q) {
  // polar sheet: position = (theta, rho, 0); every fragment gets its own outline from its seed
  const S = q >= 2 ? 36 : 22, K = 4, pos = [], idx = []; for (let k = 0; k <= K; k++) for (let i = 0; i <= S; i++) pos.push(i / S * TAU, k / K, 0);
  for (let k = 0; k < K; k++) for (let i = 0; i < S; i++) { const a = k * (S + 1) + i, b = a + S + 1; if (k) idx.push(a, b, a + 1); idx.push(a + 1, b, b + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3)); g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(pos.length).map((_, i) => i % 3 ? 0 : 1), 3)); g.setIndex(idx);
  g.setAttribute('aL', new THREE.InstancedBufferAttribute(new Float32Array(cap * 2), 2).setUsage(THREE.DynamicDrawUsage));
  const VP = /* glsl */`attribute vec2 aL;
    float hs(float k){ return fract(aL.x*(13.37+k*7.919)+k*.618); } // no sin(): the passenger's feet (sim.js) need the very same numbers

    float lfR(float t,out float str){ float R=mix(.50,.62,hs(1.)); float e=mix(.80,1.12,hs(2.)); float r=R*(1.+.05*sin(t*2.+hs(3.)*6.)+.025*sin(t*5.+hs(4.)*6.)); r/=sqrt(cos(t)*cos(t)*e*e+sin(t)*sin(t)/(e*e)); float a0=mix(-.35,3.5,hs(5.)); float d=R*mix(.30,.72,hs(6.)); float c=cos(t-a0); str=0.; if(c>.05){ float l=d/c; if(l<r){ r=l; str=1.; } } return r; }
    vec3 lfP(float t,float rho,out float str){ float s0; float rb=lfR(-1.5708,s0); float r=lfR(t,str)*rho; float z=cos(t)*r,y=sin(t)*r+rb-.02; float cv=mix(-.55,.55,hs(7.)); float tw=(hs(8.)-.5)*.5; float x=cv*(z*cos(hs(9.)*3.)+(y-rb)*sin(hs(9.)*3.))*(z*cos(hs(9.)*3.)+(y-rb)*sin(hs(9.)*3.))+tw*z*(y-.1)+.012*sin(z*11.+hs(10.)*6.); return vec3(x,y,z); }`;
  // a real leaf bends when it is dragged along the glass: whatever would poke through the pane is laid flat against it
  const V = `{ vec3 pp=lfP(position.x,position.y,vStr); transformed=pp; if(uCut<1.){ mat4 W=modelMatrix*instanceMatrix; vec3 r=vec3(W[0][2],W[1][2],W[2][2]); float over=max(0.,(W*vec4(transformed,1.)).z+.05); transformed-=r*over/max(dot(r,r),1e-6); } }`;
  const mat = lit(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.42, side: THREE.DoubleSide, alphaToCoverage: q >= 1 }), {
    transl: true, uniforms: { uLeaf: { value: tex.leaf }, uClear: U.uClear },
    vertPars: `${VP} varying float vStr; varying vec4 vL; varying vec2 vUL; varying vec3 vNw,vTz,vTy;`,
    vertNormal: `{ float q_; vec3 a=lfP(position.x,max(position.y,.02),q_),b=lfP(position.x+.05,max(position.y,.02),q_),c=lfP(position.x,max(position.y,.02)+.06,q_); objectNormal=normalize(cross(b-a,c-a)); if(objectNormal.x<0.) objectNormal=-objectNormal; }`,
    vert: `${V} vL=vec4(position.xy,aL.x,aL.y); { float a=hs(11.)*6.283; vec2 p2=transformed.zy; vUL=mat2(cos(a),-sin(a),sin(a),cos(a))*p2*.62+vec2(hs(12.),hs(13.)); mat3 im=mat3(modelMatrix)*mat3(instanceMatrix); vNw=normalize(im*objectNormal); vTz=normalize(im*vec3(0.,sin(a),cos(a))); vTy=normalize(im*vec3(0.,cos(a),-sin(a))); }`,
    fragPars: `varying float vStr; varying vec4 vL; varying vec2 vUL; varying vec3 vNw,vTz,vTy; uniform float uClear; uniform sampler2D uLeaf; vec4 gLf; float gFr; ${GLSL_NOISE}`,
    color: `{ float th=vL.x*13.+vL.z*20.; float bite=.022*(1.-abs(sin(th)))+.018*h11(floor(th/3.1416)+vL.z*7.)+.012*vn2(vec2(vL.x*40.,vL.z*9.)); diffuseColor.a=clamp((1.-bite*(1.-vStr*.75)-vL.y)/max(fwidth(vL.y),1e-4)+.5,0.,1.); if(diffuseColor.a<=.02) discard; if(uClear>0.&&smoothstep(uClear*(vL.w<1.5?.45:.26),uClear*(vL.w<1.5?1.:.62),length(vViewPosition))<=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))) discard;
      gLf=texture2D(uLeaf,vUL); gFr=gl_FrontFacing?1.:0.; float s=fract(vL.z*17.3);
      vec3 up=mix(vec3(.022,.058,.009),vec3(.046,.085,.012),s), dn=vec3(.052,.104,.020); vec3 c=mix(dn,up,gFr)*(.55+.9*gLf.w); c=mix(c,mix(vec3(.17,.21,.075),vec3(.12,.18,.050),gFr),gLf.z*.45);
      float bl=vn2(vUL*7.+vL.z*31.)*.6+vn2(vUL*23.)*.4; c=mix(c,vec3(.105,.082,.030),smoothstep(.76,.84,bl)*.6);
      float rim=smoothstep(.93,.985,vL.y); c=mix(c,vec3(.16,.19,.075),rim*.6); diffuseColor.rgb=c; }`,
    rough: 'roughnessFactor=mix(.62,.36,gFr)+.12*gLf.z;',
    normal: `{ vec3 n=normalize(vNw); vec2 d=gLf.xy*2.-1.; float s=gFr*2.-1.; n=normalize(n+(vTz*d.x+vTy*d.y)*.55); if(dot(n,cameraPosition-vW)<0.) n=-n; normal=viewDirFromWorld(n); }`,
    light: `gTrans=mix(vec3(.17,.37,.022),vec3(.24,.39,.04),fract(vL.z*7.7))*(1.-gLf.z*.55)*(.6+.8*gLf.w); gSSS=vec3(0.); gSpecOcc=.8;` });
  const m = new THREE.InstancedMesh(g, mat, cap); m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.frustumCulled = false; m.castShadow = m.receiveShadow = true; m.count = 0;
  m.customDepthMaterial = litDepth({ vertPars: `${VP} varying float vStr;`, vert: V }); return m;
}

/* ====================================================================== */
export async function createInterior(renderer, { quality = 2 } = {}) {
  const q = clamp(quality | 0, 0, 3), group = new THREE.Group(); group.name = 'interior'; const R = rng(4242), tex = bakeTex(renderer, q); { const l = bakeLeaf(renderer, q); tex.rts.push(l); tex.leaf = l.texture; } await tick();
  const cards = new Cards(), grains = new Granules(), uGrow = { value: [0.6, 0.6, 0.6, 0.6, 0, 0.3] }, stats = {};
  const lumpMat = lumpMaterial(tex), big = new Inst(), small = new Inst(), flakes = new Inst(), obsBefore = obstacles.length;
  const own = [];                                             // solids with their sampled SDFs (for resting things on the real surface)
  const solid = (x, y, z) => { let f = soilField(x, y, z); for (const G of own) if (x > G.lo[0] && x < G.hi[0] && y > G.lo[1] && y < G.hi[1] && z > G.lo[2] && z < G.hi[2]) f = Math.min(f, G.m.sample(x, y, z)); return f; };
  const project = (p, n) => { for (let k = 0; k < 5; k++) { normalAt(p.x, p.y, p.z, n, 0.10); p.addScaledVector(n, -clamp(field(p.x, p.y, p.z), -.2, .2)); } normalAt(p.x, p.y, p.z, n, 0.14); return Math.abs(field(p.x, p.y, p.z)); };

  /* ---- 1. gardens (+ a low fungus cushion under the brood, + the midden heap: same sponge, different matter) ---- */
  const gardens = [], gMesh = [0.125, 0.112, 0.103, 0.074][q], gMat = gardenMaterial(tex, uGrow, q); const built = {}; let gid = 0;
  for (const name of [...Object.keys(GARDENS), 'midden', 'nursery']) {
    const G = built[name] = buildGarden(name, gid++, gMesh); await tick(); obstacles.push(...G.obs); own.push(G);
    const mesh = new THREE.Mesh(G.geo, gMat); mesh.castShadow = mesh.receiveShadow = true; mesh.name = 'fungus-' + name; group.add(mesh);
    if (GARDENS[name]) { const g = { chamber: name, mesh, top: [], grow: v => { uGrow.value[G.gid] = clamp(v); } }; gardens.push(g); G.out = g; }
  }
  const sc = [0.25, 0.55, 1, 1.5][q], csz = [1.7, 1.3, 1, 1][q]; stats.fit = {};
  for (const name in built) {
    const G = built[name], P = G.m.pos, N = G.m.nor, nv = P.length / 3, p = v3(), n = v3(), A = G.aG, mid = name === 'midden', nur = name === 'nursery';
    const nf = (mid ? 900 : nur ? 2200 : 4600) * sc | 0, nb = mid ? 0 : (nur ? 90 : 420) * sc | 0, nl = (mid ? 330 : nur ? 40 : 260) * sc | 0;
    for (let i = 0, t = 0; i < nf && t < nf * 6; t++) {
      const v = (R() * nv) | 0, cav = A[v * 4 + 2], ao = A[v * 4]; if (cav > 0.5 || ao < 0.22 || R() < cav * 1.3 || N[v * 3 + 2] < -.75) continue; i++;
      p.fromArray(P, v * 3); n.fromArray(N, v * 3); const y = A[v * 4 + 1], s = lerp(0.6, 1.25, R()), br = lerp(0.8, 1.1, R()) * lerp(0.5, 1, ao);
      if (mid) { const mould = noise3(p.x * .9, p.y * .9 + 5, p.z * .9) > .15; if (mould) cards.add(p, n, .20 * s, .26 * s, R() < .6 ? 6 : 7, R(), [.40 * br, .40 * br, .36 * br], .7); else cards.add(p, n, .13 * s, .07 * s, 0, R(), [.20 * br, .13 * br, .07 * br], .7); }
      else cards.add(p, n, 0.16 * s * csz, 0.115 * s * csz, (R() * 3) | 0, R(), y > 0.25 || nur ? [.475 * br, .463 * br, .412 * br] : [.38 * br, .31 * br, .21 * br], 0.8);
    }
    const ng = (mid ? 1900 : nur ? 1100 : 2500) * sc | 0;
    for (let i = 0, t = 0; i < ng && t < ng * 8; t++) {        // the crumbs themselves
      const v = (R() * nv) | 0, cav = A[v * 4 + 2], ao = A[v * 4], w = A[v * 4 + 3], y = A[v * 4 + 1]; if (cav > .6 || R() < cav * 1.2 || N[v * 3 + 2] < -.5 || (!mid && noise3(P[v * 3] * 1.6, P[v * 3 + 1] * 1.6 + 40, P[v * 3 + 2] * 1.6) < R() * .9 - .55)) continue; i++;
      p.fromArray(P, v * 3); n.fromArray(N, v * 3); const u = clamp(R() * .62 + .38 * (.5 + 1.1 * noise3(P[v * 3] * 1.3 + 20, P[v * 3 + 1] * 1.3, P[v * 3 + 2] * 1.3))), k = lerp(.7, 1.25, R()) * lerp(.45, 1, ao), fresh = sstep(.45, .95, y + (w - .5) * .3); let c;
      if (mid) c = u < .13 ? [.19, .115, .050] : u < .19 ? [.21, .19, .15] : u < .6 ? [.052, .028, .014] : [.088, .048, .023];
      else if (u < .15 + .45 * fresh) c = R() < .55 ? [.062, .068, .030] : [.090, .076, .038]; else if (u < .50 + .3 * fresh) c = [.130, .104, .062]; else c = [.225, .215, .178];
      if (!mid && i % 3) { p.set(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]); }
      grains.add(p, n, (mid ? lerp(.045, .15, R() ** 2.2) : lerp(.036, .098, R() ** 1.7)), R(), c, k);
    }
    for (let i = 0, t = 0; i < nb && t < nb * 40; t++) {        // gongylidia, in patches on the mature white part
      const v = (R() * nv) | 0; p.fromArray(P, v * 3); if (A[v * 4 + 2] > 0.5 || A[v * 4 + 1] > 0.86 || N[v * 3 + 2] < -.4 || noise3(p.x * 1.4, p.y * 1.4 + 9, p.z * 1.4) < 0.30) continue; i++;
      n.fromArray(N, v * 3); const s = lerp(0.040, 0.085, R() ** 1.5), b = lerp(.42, .62, R()) * lerp(.6, 1, A[v * 4]); cards.add(p, n, s, s, R() < .5 ? 4 : 5, R(), [.70 * b, .665 * b, .56 * b], 1);
    }
    for (let i = 0, t = 0; i < nl && t < nl * 30; t++) {        // loose bits: chewed leaf on top of gardens, spent pulp on the midden
      const v = (R() * nv) | 0, y = A[v * 4 + 1]; n.fromArray(N, v * 3); if (n.y < .25 || A[v * 4 + 2] > .4 || (!mid && R() > sstep(.35, .95, y))) continue; i++; p.fromArray(P, v * 3);
      const s = mid ? lerp(.030, .095, R() ** 1.6) : lerp(.035, .095, R()), k = lerp(.6, 1.35, R()), c = mid ? (R() < .16 ? [.20, .130, .060] : R() < .06 ? [.26, .24, .19] : [.075, .042, .021]) : R() < .7 ? [.060, .072, .026] : [.13, .10, .05];
      (mid ? (s > .075 ? big : small) : flakes).add(frame(p.addScaledVector(n, mid ? s * .25 : .004), n, R() * TAU, s, s * (mid ? .7 : 1), s * lerp(.5, 1, R()), _m), c.map(e => e * k), R(), 2);
    }
    // how well does the walkable ellipsoid field match what is drawn?  (crests, camera side / top)
    let e = 0, m = 0; for (let v = 0; v < G.m.front; v += 3) if (A[v * 4 + 2] < .22 && (N[v * 3 + 1] > .3 || N[v * 3 + 2] > .3)) { const f = field(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]); if (soilField(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]) > .2) { e += Math.abs(f); m++; } } stats.fit[name] = +(e / m).toFixed(3);
    const top = []; for (let t = 0; t < 9000 && top.length < 140; t++) {
      const v = (R() * G.m.front) | 0; if (A[v * 4 + 2] > .16 || N[v * 3 + 1] < -.05 && N[v * 3 + 2] < .5) continue; p.fromArray(P, v * 3); const w = p.clone(), wn = v3(); if (project(w, wn) > .02 || w.distanceTo(p) > .14 || soilField(w.x + wn.x * .3, w.y + wn.y * .3, w.z + wn.z * .3) < .3 || w.z > -.25 || wn.y < -.1) continue; w.n = wn; top.push(w);
    }
    if (G.out) G.out.top = top; G.top = top;
    await tick();
  }
  const queen = v3(-3.4, -15.2, -0.9), queenN = v3(); project(queen, queenN); queen.n = queenN;

  /* ---- 2. brood ---- */
  const bg = broodGeos(q), bMat = broodMaterial(), dyn = 120, bs = [0.35, 0.6, 1, 1.35][q];
  const pools = { egg: new BroodPool(bg.egg, bMat, 900, dyn), larva: new BroodPool(bg.larva, bMat, 260, dyn, broodDepth()), pupa: new BroodPool(bg.pupa, bMat, 90, dyn) }; for (const k in pools) { pools[k].mesh.name = 'brood-' + k; group.add(pools[k].mesh); }
  let laid = 0, base = -1; const RING = 16; // the nurses keep clearing the eggs she lays, so only the latest few lie there
  const brood = { spots: [], pools, addEgg(p, n, seed = R()) { const nn = v3().copy(n || v3(0, 1, 0)), P = pools.egg; if (base < 0) { base = P.n; if (base + RING > P.cap) return false; } const i = base + laid++ % RING; P.n = Math.max(P.n, i + 1); P.put(i, frame(v3().copy(p).addScaledVector(nn, .016), nn, seed * 91, lerp(.9, 1.1, seed)), seed); P.touch(i, i + 1); P.end(); return true; } };
  const floorY = (x, y, z) => { if (solid(x, y, z) < 0) return null; for (let i = 0; i < 80; i++) { const f = solid(x, y, z); if (f < .006) return y; y -= Math.max(.012, f * .7); } return null; };
  /** drop N items in a loose pile: each one comes to rest on the floor and on whatever already lies there */
  const pile = (kind, cx, cy, cz, sx, sz, N, rad, s0, s1, seedFn, stage) => {
    const L = [], n = v3(), p = v3(), ax = v3(), si = v3(), yRef = floorY(cx, cy, cz) ?? -99; N = Math.round(N * bs);
    const half = kind === 'pupa' ? .14 : kind === 'larva' ? .075 : 0, W = kind === 'larva' ? 1.25 : 1;   // half length between the two support points
    const rest = (x, z, ρ) => { const y0 = floorY(x, cy, z); if (y0 === null) return null; let y = y0 + ρ * .85, on = 0; for (const o of L) { const dx = x - o.x, dz = z - o.z, d2 = dx * dx + dz * dz, w = (ρ + o.r) * W; if (d2 < w * w) { const h = o.y + Math.sqrt(1 - d2 / (w * w)) * (ρ + o.r) * .92; if (h > y) { y = h; on = 1; } } } return { y, y0, on }; };
    for (let i = 0, t = 0; i < N && t < N * 5; t++) {
      const a = R() * TAU, r = Math.sqrt(-2 * Math.log(1 - R() * .92)) * .62, x = cx + Math.cos(a) * r * sx, z = Math.min(cz + Math.sin(a) * r * sz, -.30), s = lerp(s0, s1, R()), ρ = rad * s, th = R() * TAU, hx = Math.cos(th) * half * s, hz = Math.sin(th) * half * s;
      if (!half) {
        const h = rest(x, z, ρ); if (!h || h.y0 < yRef - .85 || h.y - h.y0 > rad * 9) continue; i++; L.push({ x, y: h.y, z, r: ρ }); p.set(x, h.y, z);
        n.copy(rdir(R)).multiplyScalar(.9); n.y += 1; if (!h.on) { normalAt(x, h.y0, z, _z, .1); n.add(_z); } n.normalize(); pools[kind].addStatic(frame(p, n, R() * TAU, s), seedFn()); continue;
      }
      if (z + Math.abs(hz) > -.26) continue; const A = rest(x + hx, z + hz, ρ), B = rest(x - hx, z - hz, ρ), M = rest(x, z, ρ); if (!A || !B || !M || Math.min(A.y0, B.y0) < yRef - .85 || Math.abs(A.y - B.y) > half * s * 2.0) continue;
      const y = Math.max((A.y + B.y) / 2, M.y - .02); if (y - M.y0 > rad * (kind === 'larva' ? 3.4 : 5) || Math.max(A.y0, B.y0, M.y0) - Math.min(A.y0, B.y0, M.y0) > .34) continue; i++; const dy = (A.y - B.y) / 2;
      for (const [q, w] of [[1, 1], [0, 1.05], [-1, 1]]) L.push({ x: x + hx * q, y: y + dy * q, z: z + hz * q, r: ρ * w });
      ax.set(hx, dy, hz).normalize(); si.set(0, 1, 0).cross(ax).normalize(); n.crossVectors(ax, si).normalize();
      const roll = kind === 'larva' ? (R() - .5) * 1.1 : (R() < .45 ? (R() < .5 ? 1 : -1) * lerp(1.0, 1.75, R()) : R() < .3 ? Math.PI + (R() - .5) : (R() - .5) * .8); n.applyAxisAngle(ax, roll); si.crossVectors(n, ax);
      if (R() < .5) { si.negate(); n.negate(); } p.set(x, y, z); const m = new THREE.Matrix4().makeBasis(si.clone().multiplyScalar(s), n.clone().multiplyScalar(s), ax.clone().multiplyScalar(s)).setPosition(p);
      if (kind === 'larva') m.multiply(_m.makeTranslation(-.052, 0, 0)); pools[kind].addStatic(m, seedFn());
    }
    for (let k = 0; k < 7; k++) { const a = k / 7 * TAU + R(), w = v3(cx + Math.cos(a) * sx * 1.25, cy, Math.min(cz + Math.sin(a) * sz * 1.25, -.3)), y = floorY(w.x, w.y, w.z); if (y === null) continue; w.y = y + .02; const wn = v3(); if (project(w, wn) < .05 && wn.y > .25) brood.spots.push({ p: w, n: wn, stage }); }
  };
  const cy = -7.2, rs = () => R();
  // eggs in front, larvae around them, pupae on the drier rim and the upper terrace
  pile('egg', -12.55, cy, -1.05, .40, .26, 230, .030, .85, 1.12, rs, 'egg'); pile('egg', -11.35, cy, -.85, .24, .18, 80, .030, .85, 1.1, rs, 'egg'); pile('egg', -13.4, cy, -2.3, .22, .16, 60, .030, .85, 1.1, rs, 'egg');
  pile('larva', -11.95, cy, -.80, .55, .30, 26, .055, .34, .55, rs, 'larva'); pile('larva', -10.55, cy, -1.0, .55, .36, 40, .062, .85, 1.40, rs, 'larva'); pile('larva', -13.2, cy, -1.15, .30, .34, 20, .060, .7, 1.2, rs, 'larva'); pile('larva', -11.9, cy, -2.0, .60, .30, 20, .062, .9, 1.4, rs, 'larva');
  pile('pupa', -15.85, cy, -1.75, .62, .46, 26, .070, .66, 1.05, rs, 'pupa'); pile('pupa', -12.6, cy, -2.75, .95, .32, 20, .070, .75, 1.15, rs, 'pupa'); pile('pupa', -16.35, cy, -.95, .40, .30, 7, .075, 1.2, 1.45, rs, 'pupa');
  const ry = -14.9; pile('egg', -5.25, ry, -.95, .22, .16, 80, .030, .85, 1.1, rs, 'egg'); pile('egg', -1.75, ry, -1.25, .16, .13, 34, .030, .85, 1.1, rs, 'egg'); pile('larva', -5.75, ry + .3, -.80, .34, .22, 12, .058, .4, .9, rs, 'larva');
  // a few larvae tucked into the comb of the big gardens, as in life
  for (const [g, x, z] of [['gardenA', 9.9, -1.0], ['gardenB', -18.6, -.85], ['gardenC', 16.5, -.85]]) pile('larva', x, built[g].top.length ? built[g].hi[1] : 0, z, .7, .3, 7, .060, .55, 1.0, rs, 'larva');
  for (const k in pools) pools[k].end();
  await tick();

  /* ---- 3. midden extras ---- */
  const midTop = built.midden.top, partSpots = []; for (let i = 0; i < Math.round(30 * Math.min(1, sc + .2)) && midTop.length; i++) { const w = midTop[(R() * midTop.length) | 0]; partSpots.push({ p: w.clone(), n: w.n.clone() }); }
  { const c = chamber('midden').c; for (let i = 0; i < 14; i++) { const h = wallPoint(R, v3((R() - .5) * 1.6, -1, (R() - .5) * .7).normalize(), v3(c[0] + (R() - .5) * 5.5, c[1], c[2])); if (h && h.n.y > .5 && h.p.z < -.2) partSpots.push(h); } }
  const midden = { spots: midTop.slice(0, 40).map(p => ({ p, n: p.n })) };

  /* ---- 5. wall life ---- */
  const paths = []; for (const e of graph.edges) for (const p of e.pts) if (p.y < .6) paths.push(p);
  const wallSpots = [], nW = [200, 520, 900, 1900][q], T = v3();
  for (let i = 0; i < nW; i++) {
    let c; if (R() < .55) c = paths[(R() * paths.length) | 0]; else { const h = CHAMBERS[(R() * CHAMBERS.length) | 0]; c = T.set(h.c[0] + (R() - .5) * h.r[0] * 1.3, h.c[1] + (R() - .5) * h.r[1] * .6, h.c[2] - R() * h.r[2] * .4); }
    const d = rdir(R); if (R() < .55) d.y = -Math.abs(d.y) - .5; if (d.z > .3) d.z *= -1; d.normalize(); const h = wallPoint(R, d, c); if (!h || h.p.z > -.13 || h.p.y > .3) continue;
    const { p, n } = h; if (field(p.x + n.x * .12, p.y + n.y * .12, p.z + n.z * .12) < .05) continue;
    if (n.y > .5 && i % 37 === 0 && wallSpots.length < 26) { wallSpots.push(h); continue; }
    const u = R(), fl = n.y > .5; let s = fl ? lerp(.020, .075, R() ** 2.2) : lerp(.018, .06, R() ** 1.8), kind = 0, c0 = soilCol(p.y, R());
    if (u < .20) { kind = 1; s = lerp(.045, .15, R() ** 2.4); const w = R(); c0 = w < .45 ? [.21, .175, .135] : w < .75 ? [.27, .13, .065] : w < .92 ? [.10, .085, .075] : [.46, .43, .37]; } else if (u > .97) { c0 = [.045, .058, .02]; kind = 2; s *= .8; }
    (s > .072 ? big : small).add(frame(p.addScaledVector(n, s * (kind === 1 ? -.05 : .28)), n, R() * TAU, s * lerp(.8, 1.25, R()), s * lerp(.55, .9, R()), s, _m), c0, R(), kind);
  }
  for (let t = 0; t < 400 && wallSpots.length < [6, 12, 26, 30][q]; t++) { const h = wallPoint(R, v3(R() - .5, -1.2, R() - .8).normalize(), paths[(R() * paths.length) | 0]); if (h && h.n.y > .4 && h.p.z < -.2 && field(h.p.x, h.p.y + .1, h.p.z) > 0) wallSpots.push(h); }
  stats.mites = wallSpots.slice(0, 4).map(o => o.p.toArray().map(e => +e.toFixed(3)));
  const bits = buildBits(partSpots, wallSpots, R); if (bits) { bits.name = 'bits'; group.add(bits); }
  const bm = big.build(lumpGeo(1, 3.1), lumpMat), sm = small.build(lumpGeo(0, 7.7), lumpMat); bm.name = 'lumps-big'; sm.name = 'lumps-small'; sm.castShadow = q >= 3; group.add(bm, sm);
  if (flakes.m.length) { const f = flakes.build(flakeGeo(), lumpMat); f.name = 'leaf-flakes'; f.castShadow = q >= 2; group.add(f); }
  await tick();

  /* ---- 4. roots, dangling rootlets, mycelium threads ---- */
  const F = new Fibres(); buildRoots(F, cards, R, q);
  const nD = [16, 50, 130, 190][q];
  for (let i = 0, t = 0; i < nD && t < nD * 25; t++) {
    const c = paths[(R() * paths.length) | 0]; if (c.y < -13.5 || R() > sstep(-14.5, -3, c.y) + .12) continue; const h = wallPoint(R, v3((R() - .5) * 1.1, 1, (R() - .6) * 1.1).normalize(), c); if (!h || h.n.y > -.45 || h.p.z > -.14 || h.p.y > .2) continue; i++;
    const len = lerp(.18, .85, R() ** 1.7), r = lerp(.005, .016, R()), n = 7, pts = [], rad = [], p = h.p.clone().addScaledVector(h.n, -.06), d = h.n.clone().multiplyScalar(.6).add(v3((R() - .5) * .9, -.55, (R() - .5) * .7)).normalize(), sd = R() * 50;
    for (let k = 0; k <= n; k++) { pts.push(p.clone()); rad.push(Math.max(.0022, r * (1 - .8 * k / n))); d.x += noise3(k * .6, sd, 1) * .55; d.z += noise3(k * .6, sd, 9) * .45; d.y -= .10; d.normalize(); p.addScaledVector(d, len / n); if (field(p.x, p.y, p.z) < .04) break; }
    const b = lerp(.55, 1.1, R()); F.add(pts, rad, 3, [.42 * b, .31 * b, .17 * b], 0);
    if (r > .008 && q >= 1) for (let k = 1; k < pts.length - 1; k++) if (R() < .8) { const o = rdir(R); o.y *= .4; o.normalize(); cards.add(pts[k], o, .07, lerp(.05, .11, R()), 3, R(), [.40 * b, .33 * b, .22 * b], .5); }
  }
  // white threads creeping over the walls near the gardens
  const nT = [5, 12, 30, 44][q], homes = ['gardenA', 'gardenB', 'gardenC', 'royal', 'midden', 'nursery'].map(chamber), dv = v3(), nn = v3();
  const creep = (p, d, len, r, depth) => { const pts = [], rad = [], st = .075, K = Math.ceil(len / st), sd = R() * 70; p = p.clone(); d = d.clone();
    for (let k = 0; k < K; k++) { normalAt(p.x, p.y, p.z, nn, .1, soilField); p.addScaledVector(nn, -soilField(p.x, p.y, p.z) + .006); if (p.z > -.14 || field(p.x + nn.x * .05, p.y + nn.y * .05, p.z + nn.z * .05) < 0) break; pts.push(p.clone()); rad.push(Math.max(.0016, r * (1 - .75 * k / K)));
      d.addScaledVector(nn, -d.dot(nn)); dv.crossVectors(nn, d); d.addScaledVector(dv, noise3(k * .35, sd, 2) * .55).normalize(); if (depth < 2 && k > 1 && R() < .24) creep(p, d.clone().addScaledVector(dv, (R() < .5 ? 1 : -1) * lerp(.5, 1.2, R())).normalize(), len * lerp(.25, .6, R()), r * .7, depth + 1); p.addScaledVector(d, st); }
    F.add(pts, rad, 3, [.44, .43, .38], 1); };
  for (let i = 0; i < nT; i++) { const h = homes[i % homes.length], w = wallPoint(R, v3((R() - .5) * 1.5, (R() - .62) * 1.6, -.25 - R() * .8).normalize(), T.set(h.c[0] + (R() - .5) * h.r[0], h.c[1] + .3, h.c[2] - .2)); if (w && field(w.p.x + w.n.x * .1, w.p.y + w.n.y * .1, w.p.z + w.n.z * .1) > .02) creep(w.p, rdir(R), lerp(.8, 2.6, R()), lerp(.0035, .0075, R()), 0); }
  const fm = F.build(tex); fm.name = 'roots'; group.add(fm); stats.fibres = F.tri;

  /* ---- droplets on garden ceilings ---- */
  const drops = [], nDr = [30, 80, 150, 280][q]; for (let t = 0; t < nDr * 12 && drops.length < nDr; t++) { const h = homes[(R() * 4) | 0], w = wallPoint(R, v3((R() - .5) * 2, 1, (R() - .62) * 1.6).normalize(), T.set(h.c[0] + (R() - .5) * h.r[0] * .8, h.c[1] + h.r[1] * .35, h.c[2])); if (!w || w.n.y > -.35 || w.p.z > -.16 || noise3(w.p.x * .8, 3, w.p.z * .8) < -.15) continue; const s = lerp(.014, .062, R() ** 2.6); drops.push({ p: w.p, n: w.n.clone().multiplyScalar(-1), s, k: lerp(.8, 1.25, R()) }); }
  if (drops.length) { const d = buildDrops(drops); d.name = 'droplets'; group.add(d); }

  const cm = cards.build(tex); cm.name = 'hyphae-cards'; group.add(cm); stats.cards = cards.p.length / 3;
  const gr = grains.build(tex, q >= 2); gr.name = 'granules'; group.add(gr); stats.grains = grains.s.length / 2; await tick();

  /* ---- 6. carried items ---- */
  const CAP = 160, leafM = leafMesh(tex, CAP, q); leafM.name = 'item-leaves'; group.add(leafM);
  const lg = lumpGeo(1, 11.3); lg.setAttribute('aK', new THREE.InstancedBufferAttribute(new Float32Array(CAP * 6), 2).setUsage(THREE.DynamicDrawUsage)); const LM = new THREE.InstancedMesh(lg, lumpMat, CAP * 3); LM.name = 'item-lumps'; LM.instanceMatrix.setUsage(THREE.DynamicDrawUsage); LM.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 9), 3).setUsage(THREE.DynamicDrawUsage); LM.frustumCulled = false; LM.castShadow = LM.receiveShadow = true; LM.count = 0; group.add(LM);
  const cnt = { leaf: 0, pellet: 0, waste: 0, crumb: 0, egg: 0, larva: 0, pupa: 0 }; let nl = 0;
  const off = { egg: new THREE.Matrix4().makeTranslation(0, 0, .034), larva: new THREE.Matrix4().makeRotationZ(Math.PI / 2).setPosition(0, .01, .085), pupa: new THREE.Matrix4().makeRotationX(-.25).setPosition(0, .03, .10) };
  const lumpItem = (type, m, seed, variant) => {
    if (cnt[type] >= CAP) return; cnt[type]++; const a = seed * 57.3, h1 = Math.abs(Math.sin(a * 1.7)), h2 = Math.abs(Math.sin(a * 3.1)), s = type === 'pellet' ? lerp(.105, .138, h1) : type === 'waste' ? lerp(.085, .125, h1) : lerp(.050, .080, h1);
    _q.set(Math.sin(a), Math.cos(a * 1.3), Math.sin(a * 2.1), .7).normalize(); _m.compose(_x.set(0, .01, s * .85), _q, _y.set(s, s * lerp(.8, 1, h2), s)).premultiply(m); _m.toArray(LM.instanceMatrix.array, nl * 16);
    const c = LM.instanceColor.array, k = lerp(.75, 1.2, h2); let r = .25, g = .105, b = .042, kind = 0; if (type === 'waste') { r = .11; g = .066; b = .032; kind = 2; } else if (type === 'crumb') { if (variant < 2) { r = .37; g = .35; b = .285; kind = 2; } else { r = .19; g = .085; b = .036; } } else { const h3 = Math.abs(Math.sin(a * 5.3)); if (h3 > .8) { r = .30; g = .165; b = .070; } else if (h3 < .25) { r = .14; g = .062; b = .027; } }   // looks depend on the seed, so an item keeps its colour when it is put down
    c[nl * 3] = r * k; c[nl * 3 + 1] = g * k; c[nl * 3 + 2] = b * k; const K = lg.attributes.aK.array; K[nl * 2] = seed; K[nl * 2 + 1] = kind; nl++;
  };
  const upd = (a, n) => { a.clearUpdateRanges(); a.addUpdateRange(0, n); a.needsUpdate = true; };
  const items = {
    begin() { nl = 0; for (const k in cnt) cnt[k] = 0; for (const k in pools) pools[k].begin(); },
    /** m: grip matrix (origin = mandibles, +Z = ant's forward, +Y = up). seed 0..1 constant per item; variant 2 = soil-coloured crumb, otherwise ignored */
    add(type, m, seed = .5, variant = 0) {
      if (type === 'leaf') { if (cnt.leaf >= CAP) return; m.toArray(leafM.instanceMatrix.array, cnt.leaf * 16); const a = leafM.geometry.attributes.aL.array; a[cnt.leaf * 2] = seed; a[cnt.leaf * 2 + 1] = variant; cnt.leaf++; }
      else if (pools[type]) { _m.multiplyMatrices(m, off[type]); pools[type].add(_m, seed); } else lumpItem(type, m, seed, variant);
    },
    end() {
      if (cnt.leaf || leafM.count) { leafM.count = cnt.leaf; if (cnt.leaf) { upd(leafM.instanceMatrix, cnt.leaf * 16); upd(leafM.geometry.attributes.aL, cnt.leaf * 2); } }
      if (nl || LM.count) { LM.count = nl; if (nl) { upd(LM.instanceMatrix, nl * 16); upd(LM.instanceColor, nl * 3); upd(lg.attributes.aK, nl * 2); } }
      for (const k in pools) pools[k].end();
    },
  };

  let tris = 0, draws = 0; group.traverse(o => { if (o.isMesh) { draws++; const g = o.geometry; tris += (g.index ? g.index.count : g.attributes.position.count) / 3 * (o.isInstancedMesh ? o.count : g.isInstancedBufferGeometry ? g.instanceCount : 1); } }); stats.tris = tris | 0; stats.draws = draws;
  stats.by = {}; group.traverse(o => { if (o.isMesh) { const g = o.geometry; stats.by[o.name] = (g.index.count / 3 * (o.isInstancedMesh ? o.count : g.isInstancedBufferGeometry ? g.instanceCount : 1)) | 0; } });
  for (const G of own) { G.m = null; G.aG = null; }           // free the build-time grids
  return {
    group, items, gardens, brood, midden, queenSpot: queen, queen: { p: queen, n: queenN, width: 3.4 }, stats,
    update(t, dt) { },
    dispose() { tex.rts.forEach(t => t.dispose()); obstacles.splice(obsBefore, own.reduce((s, G) => s + G.obs.length, 0)); group.traverse(o => { o.geometry?.dispose(); if (o.material) o.material.dispose(); o.customDepthMaterial?.dispose(); if (o.isInstancedMesh) o.dispose(); }); },
  };
}
