// core.js — constants, noise, shared uniforms, and the lit() material patch every module uses.
import * as THREE from 'three';

// 1 world unit = 1 cm. y up, ground near y=0. The glass / cut plane is z=0; soil lies at z<0, the viewer at z>0.
export const GRID = { x0: -27, y0: -26.1, z0: -6.03, h: 0.18, nx: 301, ny: 166, nz: 68 };
GRID.x1 = GRID.x0 + (GRID.nx - 1) * GRID.h;
GRID.y1 = GRID.y0 + (GRID.ny - 1) * GRID.h;
GRID.z1 = GRID.z0 + (GRID.nz - 1) * GRID.h;

/* ---------- deterministic random + noise (JS) ---------- */
export function rng(seed = 1) {
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const P = new Uint8Array(512), PV = new Float32Array(256);
{ const r = rng(77); const p = [...Array(256).keys()]; for (let i = 255; i > 0; i--) { const j = (r() * (i + 1)) | 0; [p[i], p[j]] = [p[j], p[i]]; } for (let i = 0; i < 512; i++) P[i] = p[i & 255]; for (let i = 0; i < 256; i++) PV[i] = r() * 2 - 1; }
/** smooth value noise in [-1,1] */
export function noise3(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  let u = x - xi, v = y - yi, w = z - zi;
  u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v); w = w * w * (3 - 2 * w);
  const X = xi & 255, Y = yi & 255, Z = zi & 255;
  const a = P[X] + Y, b = P[(X + 1) & 255] + Y;
  const aa = P[a & 255] + Z, ab = P[(a + 1) & 255] + Z, ba = P[b & 255] + Z, bb = P[(b + 1) & 255] + Z;
  const L = (p, q, t) => p + (q - p) * t;
  return L(L(L(PV[P[aa & 255]], PV[P[ba & 255]], u), L(PV[P[ab & 255]], PV[P[bb & 255]], u), v),
           L(L(PV[P[(aa + 1) & 255]], PV[P[(ba + 1) & 255]], u), L(PV[P[(ab + 1) & 255]], PV[P[(bb + 1) & 255]], u), v), w);
}
export const clamp = (x, a = 0, b = 1) => x < a ? a : x > b ? b : x;
export const lerp = (a, b, t) => a + (b - a) * t;
export const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };

/* ---------- terrain ---------- */
export const ENTRANCES = [
  { x: -3.0, z: -0.75, mound: 1.25, ring: 2.5 },   // main crater
  { x: 19.2, z: -0.75, mound: 0.55, ring: 1.7 },   // small foraging exit
];
/** ground without the spoil mounds */
export function baseGround(x, z) {
  return 0.42 * noise3(x * 0.085 + 3.1, 7.7, z * 0.085) + 0.16 * noise3(x * 0.33, 1.3, z * 0.33 + 9.2) + 0.05 * noise3(x * 1.1, 4.3, z * 1.1);
}
/** ground including the crater mounds of excavated pellets */
export function groundH(x, z) {
  let h = baseGround(x, z);
  for (const e of ENTRANCES) {
    const dx = x - e.x, dz = z - e.z, r = Math.hypot(dx, dz * 0.92) * (1 + 0.12 * noise3(x * 0.5, e.x, z * 0.5));
    if (r < e.ring * 3) {
      const out = r / e.ring;                       // ring crest at out=1
      const prof = out < 1 ? 0.35 + 0.65 * sstep(0.25, 1, out) : Math.pow(1 - sstep(1, 2.7, out), 1.25);
      h += e.mound * prof * (1 + 0.16 * noise3(x * 1.3, 2.2, z * 1.3));
    }
  }
  return h;
}

/* ---------- GLSL library ---------- */
export const GLSL_NOISE = /* glsl */`
float h11(float p){p=fract(p*.1031);p*=p+33.33;p*=p+p;return fract(p);}
float h21(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
vec2 h22(vec2 p){vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));q+=dot(q,q.yzx+33.33);return fract((q.xx+q.yz)*q.zy);}
float h31(vec3 p){p=fract(p*.1031);p+=dot(p,p.zyx+31.32);return fract((p.x+p.y)*p.z);}
vec3 h33(vec3 p){p=fract(p*vec3(.1031,.1030,.0973));p+=dot(p,p.yxz+33.33);return fract((p.xxy+p.yxx)*p.zyx);}
float vn2(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);}
float vn3(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
 return mix(mix(mix(h31(i),h31(i+vec3(1,0,0)),f.x),mix(h31(i+vec3(0,1,0)),h31(i+vec3(1,1,0)),f.x),f.y),
            mix(mix(h31(i+vec3(0,0,1)),h31(i+vec3(1,0,1)),f.x),mix(h31(i+vec3(0,1,1)),h31(i+vec3(1,1,1)),f.x),f.y),f.z);}
float fbm2(vec2 p){float a=.5,s=0.;for(int i=0;i<5;i++){s+=a*vn2(p);p=mat2(1.6,1.2,-1.2,1.6)*p+17.3;a*=.5;}return s;}
float fbm3(vec3 p){float a=.5,s=0.;for(int i=0;i<4;i++){s+=a*vn3(p);p=p*2.03+vec3(11.3,7.1,3.7);a*=.5;}return s;}
// x: F1 distance, y: F2 distance, z: cell id hash
vec3 voro2(vec2 p){vec2 i=floor(p),f=fract(p);float a=9.,b=9.,id=0.;for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec2 g=vec2(x,y),o=h22(i+g);vec2 r=g+o-f;float d=dot(r,r);if(d<a){b=a;a=d;id=h21(i+g+7.7);}else if(d<b)b=d;}return vec3(sqrt(a),sqrt(b),id);}
vec3 voro3(vec3 p){vec3 i=floor(p),f=fract(p);float a=9.,b=9.,id=0.;for(int z=-1;z<=1;z++)for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec3 g=vec3(x,y,z),o=h33(i+g);vec3 r=g+o-f;float d=dot(r,r);if(d<a){b=a;a=d;id=h31(i+g+3.3);}else if(d<b)b=d;}return vec3(sqrt(a),sqrt(b),id);}
`;

/** Soil colour by depth below the original ground. LINEAR rgb. dw = depth in cm (already warped by noise). */
export const GLSL_STRATA = /* glsl */`
vec3 strataColor(float dw, float mott){
  vec3 humus=vec3(.020,.0125,.0075), top=vec3(.060,.031,.0165), mid=vec3(.155,.067,.028), lat=vec3(.285,.108,.036), och=vec3(.375,.195,.078), sap=vec3(.40,.290,.165);
  vec3 c=mix(humus,top,smoothstep(.35,1.6,dw));
  c=mix(c,mid,smoothstep(2.4,5.2,dw));
  c=mix(c,lat,smoothstep(5.,9.5,dw));
  c=mix(c,och,smoothstep(13.5,18.5,dw));
  c=mix(c,sap,smoothstep(20.5,25.,dw)*.75);
  // iron mottles in the lower horizons
  c=mix(c,vec3(.30,.085,.028),smoothstep(.56,.70,mott)*smoothstep(9.,16.,dw)*.55);
  c=mix(c,vec3(.44,.36,.24),smoothstep(.40,.26,mott)*smoothstep(12.,20.,dw)*.45);
  return c;
}
`;

/* ---------- shared uniforms (same objects used by every material) ---------- */
export const U = {
  uTime: { value: 0 },
  uCut: { value: 0 },            // soil/ground fragments with z > uCut are discarded. 0 = section view, 100 = closed (ant view)
  uPov: { value: 0 },            // 0 = lit through the glass, 1 = enclosed tunnels (no light through the glass)
  uVol: { value: null },         // sampler3D light volume: r = light from the glass, g = daylight from entrances, b = ambient openness
  uVolMin: { value: new THREE.Vector3(GRID.x0, GRID.y0, GRID.z0) },
  uVolSize: { value: new THREE.Vector3(GRID.x1 - GRID.x0, GRID.y1 - GRID.y0, GRID.z1 - GRID.z0) },
  uSkyCol: { value: new THREE.Color(0.95, 1.12, 1.05) },      // sky irradiance above ground
  uGndCol: { value: new THREE.Color(0.34, 0.27, 0.16) },      // bounced irradiance from below, above ground
  uGlassCol: { value: new THREE.Color(1.25, 1.02, 0.78) },    // soft fill entering through the glass
  uDeepCol: { value: new THREE.Color(0.050, 0.034, 0.024) },  // residual ambient in the deepest dark
  uPovCol: { value: new THREE.Color(0.16, 0.085, 0.045) },    // warm residual ambient when enclosed
  uHaze: { value: new THREE.Color(0.50, 0.60, 0.40) },        // forest haze colour (linear)
  uHazeD: { value: 0.022 },
  uClear: { value: 0 },                                       // ant's view: other ants and leaves dissolve inside this distance (cm)
  uKeyUnder: { value: 1 },
};

export const GLSL_LIGHT_PARS = /* glsl */`
varying vec3 vW;
uniform float uTime,uCut,uPov,uHazeD,uKeyUnder; uniform highp sampler3D uVol; uniform vec3 uVolMin,uVolSize,uSkyCol,uGndCol,uGlassCol,uDeepCol,uPovCol,uHaze;
float gAO=1.,gWrap=0.,gSpecOcc=1.; vec3 gTrans=vec3(0.),gSSS=vec3(0.);
// light visibility at a world point: x glass, y daylight, z openness
vec3 volAt(vec3 p){
  vec3 t=(p-uVolMin)/uVolSize; vec3 v=texture(uVol,clamp(t,vec3(.004),vec3(.996))).rgb;
  float out_=max(max(max(-t.x,t.x-1.),max(-t.z,t.z-1.))*60.,(t.y-1.)*60.);
  float above=clamp(max(out_, 0.),0.,1.)*smoothstep(-1.6,.4,p.y);
  return mix(v,vec3(1.,1.,1.),above);
}
vec3 caveIrr(vec3 p, vec3 n, vec3 v){
  float sky=v.y, glass=v.x*(1.-uPov);
  vec3 s=mix(uGndCol,uSkyCol,n.y*.5+.5)*sky;
  float f=.30+.70*max(dot(n,normalize(vec3(-.25,.30,1.))),0.);
  vec3 g=uGlassCol*f*glass*(1.-sky*.55);
  vec3 a=mix(uDeepCol,uPovCol*(.4+.6*v.z),uPov)*(.55+.45*n.y);
  return s+g+max(a,0.);
}
`;

function patchLights(src) {
  let c = THREE.ShaderChunk.lights_fragment_begin;
  c = c.replace('getDirectionalLightInfo( directionalLight, directLight );',
    `getDirectionalLightInfo( directionalLight, directLight );
     directLight.color *= mix(uKeyUnder, smoothstep(.55,.95,gVol.y), uPov);`);
  // translucency + wrap for directional and point lights
  c = c.replaceAll('RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );',
    `RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
     #ifdef USE_TRANSL
     { float nl=dot(geometryNormal,directLight.direction);
       float fw=pow(saturate(dot(-geometryViewDir,directLight.direction)),4.);
       reflectedLight.directDiffuse += directLight.color*RECIPROCAL_PI*( gTrans*(saturate(-nl)*(.8+1.6*fw)) + gSSS*max(0.,saturate((nl+gWrap)/((1.+gWrap)*(1.+gWrap)))-saturate(nl)*.5) ); }
     #endif`);
  return src.replace('#include <lights_fragment_begin>', `
    vec3 gNw = normalize((vec4(normal,0.)*viewMatrix).xyz);
    vec3 gVol = volAt(vW+gNw*.32);
    ${c}
    irradiance = caveIrr(vW,gNw,gVol);
    #ifdef USE_TRANSL
    irradiance += caveIrr(vW,-gNw,gVol)*(gTrans+gSSS*.5)/max(diffuseColor.rgb,vec3(.02))*.6;
    #endif
    irradiance *= gAO;`)
    .replace('#include <lights_fragment_maps>', `
    vec3 gIrrKeep = irradiance;
    #include <lights_fragment_maps>
    irradiance = gIrrKeep;
    { float occ = clamp(gVol.y + gVol.x*(1.-uPov)*.75 + .03,0.,1.)*gAO*gSpecOcc; radiance *= occ;
      #ifdef USE_CLEARCOAT
      clearcoatRadiance *= occ;
      #endif
    }`);
}

/**
 * Patch a MeshStandardMaterial / MeshPhysicalMaterial so it uses the shared cave/daylight model.
 * ALWAYS use this for anything placed in the scene. Options are GLSL snippets:
 *  uniforms   extra uniforms {name:{value}}
 *  vertPars   declarations before vertex main()
 *  vertNormal runs after `objectNormal` exists (object space; may rewrite objectNormal)
 *  vert       runs after `transformed` exists (object space; may rewrite transformed)
 *  fragPars   declarations before fragment main()
 *  color      after diffuseColor is known (may rewrite diffuseColor.rgb — LINEAR — or discard). vW = world position.
 *  rough      after roughnessFactor is known
 *  normal     after `normal` (VIEW space, normalised) is known; use viewDirFromWorld(Nw) to set from a world normal
 *  light      before lighting: set gAO, gSpecOcc, and with transl:true also gTrans (rgb back-transmission), gSSS (rgb), gWrap (0..1)
 *  end        after outgoingLight is known (may rewrite it)
 *  clear      true → dissolves when it would press against the lens in the ant's view (U.uClear)
 *  cut        true → discard z > uCut (soil & ground only)
 *  transl     true → enable translucency terms
 *  noHaze     true → skip aerial haze
 */
let _id = 0;
export function lit(mat, o = {}) {
  const key = 'lit' + (_id++);
  if (o.transl) mat.defines = { ...(mat.defines || {}), USE_TRANSL: 1 };
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, U, o.uniforms || {});
    sh.vertexShader = patchVert(sh.vertexShader, o);
    let f = sh.fragmentShader;
    f = f.replace('#include <common>', `#include <common>\n${GLSL_LIGHT_PARS}\nvec3 viewDirFromWorld(vec3 d){return normalize((viewMatrix*vec4(d,0.)).xyz);}\n${o.clear ? 'uniform float uClear;' : ''}\n${o.fragPars || ''}`);
    f = f.replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\n${o.cut ? 'if(vW.z>uCut) discard;' : ''}${o.clear ? '\nif(uClear>0.&&smoothstep(uClear*.45,uClear,length(vViewPosition))<=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))) discard;' : ''}`);
    f = f.replace('#include <color_fragment>', `#include <color_fragment>\n${o.color || ''}`);
    f = f.replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${o.rough || ''}`);
    f = f.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${o.normal || ''}`);
    f = f.replace('#include <lights_physical_fragment>', `${o.light || ''}\n#include <lights_physical_fragment>`);
    f = patchLights(f);
    f = f.replace('#include <opaque_fragment>', `${o.end || ''}
      ${o.noHaze ? '' : `{ float hd=mix(max(0.,-vW.z-5.),max(0.,length(vViewPosition)-5.),uPov); float hz=(1.-exp(-hd*uHazeD*gVol.y))*smoothstep(-.8,.6,vW.y); outgoingLight=mix(outgoingLight,uHaze,clamp(hz,0.,.92)); }`}
      #include <opaque_fragment>`);
    sh.fragmentShader = f;
    mat.userData.shader = sh;
  };
  mat.customProgramCacheKey = () => key;
  return mat;
}
function patchVert(v, o) {
  v = v.replace('#include <common>', `#include <common>\nvarying vec3 vW; uniform float uTime,uCut,uPov;\n${o.vertPars || ''}`);
  if (o.vertNormal) v = v.replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>\n${o.vertNormal}`);
  v = v.replace('#include <begin_vertex>', `#include <begin_vertex>\n${o.vert || ''}`);
  v = v.replace('#include <project_vertex>', `#include <project_vertex>
    { vec4 wp_=vec4(transformed,1.);
      #ifdef USE_INSTANCING
      wp_=instanceMatrix*wp_;
      #endif
      vW=(modelMatrix*wp_).xyz; }`);
  return v;
}
/** Shadow material matching a lit() material's vertex deformation / discards. Assign to mesh.customDepthMaterial. */
export function litDepth(o = {}, side = THREE.DoubleSide) {
  const m = new THREE.MeshDepthMaterial({ side });
  const key = 'litd' + (_id++);
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, U, o.uniforms || {});
    // the depth shader has no normals unless displaced: provide objectNormal for snippets that need it
    let v = sh.vertexShader;
    if (o.vertNormal) v = v.replace('#include <begin_vertex>', `vec3 objectNormal=normal;\n${o.vertNormal}\n#include <begin_vertex>`);
    sh.vertexShader = patchVert(v, { ...o, vertNormal: '' });
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vW; uniform float uTime,uCut,uPov;\n${o.depthPars || ''}`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\n${o.cut ? 'if(vW.z>uCut) discard;' : ''}\n${o.depthDiscard || ''}`);
  };
  m.customProgramCacheKey = () => key;
  return m;
}

/* ---------- small geometry helpers ---------- */
/** merge [{g:BufferGeometry, m?:Matrix4, color?:[r,g,b]}] into one non-indexed-safe indexed geometry with position, normal, uv?, color */
export function mergeGeos(list) {
  let nv = 0, ni = 0; for (const { g } of list) { nv += g.attributes.position.count; ni += g.index ? g.index.count : g.attributes.position.count; }
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), col = new Float32Array(nv * 3), idx = new Uint32Array(ni);
  let vo = 0, io = 0; const v = new THREE.Vector3(), nm = new THREE.Matrix3();
  for (const { g, m, color } of list) {
    const p = g.attributes.position, n = g.attributes.normal, t = g.attributes.uv, c = g.attributes.color;
    if (m) nm.getNormalMatrix(m);
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i); if (m) v.applyMatrix4(m); pos.set([v.x, v.y, v.z], (vo + i) * 3);
      if (n) { v.fromBufferAttribute(n, i); if (m) v.applyMatrix3(nm).normalize(); nor.set([v.x, v.y, v.z], (vo + i) * 3); }
      if (t) uv.set([t.getX(i), t.getY(i)], (vo + i) * 2);
      if (c) col.set([c.getX(i), c.getY(i), c.getZ(i)], (vo + i) * 3); else col.set(color || [1, 1, 1], (vo + i) * 3);
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) idx[io++] = g.index.getX(i) + vo; else for (let i = 0; i < p.count; i++) idx[io++] = i + vo;
    vo += p.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3)); out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.setIndex(new THREE.BufferAttribute(idx, 1)); return out;
}

/** run a fragment shader once into a texture. frag must define `void main(){ ... o = vec4 }` using `vUv` (0..1). */
export function bake(renderer, w, h, frag, uniforms = {}, { type = THREE.UnsignedByteType, mip = true, wrapS = THREE.RepeatWrapping, wrapT = THREE.RepeatWrapping, aniso = 8 } = {}) {
  const rt = new THREE.WebGLRenderTarget(w, h, { type, format: THREE.RGBAFormat, depthBuffer: false, generateMipmaps: mip, minFilter: mip ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter, magFilter: THREE.LinearFilter, wrapS, wrapT });
  rt.texture.anisotropy = Math.min(aniso, renderer.capabilities.getMaxAnisotropy());
  const m = new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, uniforms, depthTest: false, depthWrite: false,
    vertexShader: 'in vec3 position;out vec2 vUv;void main(){vUv=position.xy*.5+.5;gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader: `precision highp float;precision highp int;in vec2 vUv;out vec4 o;\n${GLSL_NOISE}\n${frag}` });
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const s = new THREE.Scene(), mesh = new THREE.Mesh(g, m); mesh.frustumCulled = false; s.add(mesh);
  const old = renderer.getRenderTarget(); renderer.setRenderTarget(rt); renderer.render(s, new THREE.Camera()); renderer.setRenderTarget(old);
  g.dispose(); m.dispose();
  return rt;
}
