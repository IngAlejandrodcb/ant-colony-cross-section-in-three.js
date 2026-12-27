// glass.js — the pane in front of the cut soil. Nearly invisible: reflections, dust, wipe marks, condensation, a polished edge.
// Output is linear HDR, premultiplied (rgb is added, alpha hides what is behind); it never writes depth.
import * as THREE from 'three';
import { U, bake, groundH } from './core.js';
import { CHAMBERS } from './world.js';

const TILE = /* glsl */`
vec2 hp(vec2 i,float P){return h22(mod(i,P)+.5);}
float vp(vec2 p,float P){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h21(mod(i,P)),h21(mod(i+vec2(1,0),P)),f.x),mix(h21(mod(i+vec2(0,1),P)),h21(mod(i+vec2(1,1),P)),f.x),f.y);}
float fp(vec2 u,float P){float s=0.,a=.5;for(int i=0;i<5;i++){s+=a*vp(u*P+float(i)*3.,P);P*=2.;a*=.5;}return s;}
`;
// r: wipe marks & finger grease, g: dust specks, b: hairline scratches, a: lint / larger flecks
const GRIME = /* glsl */`${TILE}
float specks(vec2 u,float P,float keep,float r0,float r1){ vec2 p=u*P,i=floor(p),f=fract(p); float s=0.; for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){ vec2 g=vec2(x,y),o=hp(i+g,P); float h=h21(mod(i+g,P)+3.3); if(h>keep) continue; float r=mix(r0,r1,pow(fract(h*91.7),5.)); vec2 d=g+o-f; float an=fract(h*37.)*6.28; d=mat2(cos(an),sin(an),-sin(an),cos(an))*d; d.x*=1.+1.4*fract(h*53.); float e=smoothstep(r,r*.45,length(d)); s=max(s,e*(.35+.65*fract(h*17.))); } return s; }
float seg(vec2 p,vec2 a,vec2 b,float bend){ vec2 d=b-a; float L=length(d); d/=L; vec2 q=p-a; float t=dot(q,d); float n=dot(q,vec2(-d.y,d.x))+bend*sin(clamp(t/L,0.,1.)*3.1416); return max(abs(n),max(-t,t-L)); }
void main(){ vec2 u=vUv;
  // wiped arcs: noise stretched along big circles
  float w=0.; for(int k=0;k<3;k++){ vec2 c=vec2(.2+.3*float(k),-.7+.25*float(k)); vec2 d=u-c; float r=length(d),a=atan(d.y,d.x); float st=vn2(vec2(r*90.,a*2.5+float(k)*7.))*.6+vn2(vec2(r*260.,a*5.))*.4; float patch_=smoothstep(.50,.74,fp(u+float(k)*.31,4.)); w=max(w,patch_*(.35+.65*smoothstep(.38,.85,st))); }
  // two or three greasy fingertips
  float fg=0.; for(int k=0;k<4;k++){ vec2 c=vec2(.22+.06*float(k)+.012*float(k*k),.30+.028*sin(float(k)*1.7)); vec2 d=(u-c)*vec2(1.,.72); float an=.25+.1*float(k); d=mat2(cos(an),sin(an),-sin(an),cos(an))*d; float r=length(d)/.024; float ridge=.5+.5*sin((length(d*vec2(1.,.8)+vec2(0.,.006))+.0016*vn2(u*90.))*2600.); fg=max(fg,smoothstep(1.,.72,r)*(.30+.55*ridge)*(.5+.5*vn2(u*60.))); }
  float dust=max(specks(u,46.,.42,.03,.13),specks(u,120.,.38,.05,.20)*.8);
  float sc=0.; for(int k=0;k<16;k++){ float f=float(k); vec2 a=h22(vec2(f,3.7)),dd=(h22(vec2(f,9.1))-.5); float L=.05+.22*h11(f+2.); vec2 b=dd/max(length(dd),.01)*L; for(int oy=-1;oy<=1;oy++)for(int ox=-1;ox<=1;ox++){ float d=seg(u+vec2(ox,oy),a,a+b,.012*(h11(f)-.5)); sc=max(sc,smoothstep(.0011,.0002,d)*(.3+.7*h11(f+5.))*smoothstep(.25,.6,vn2(u*70.+f))); } }
  float big=specks(u,15.,.16,.03,.085)*.8; 
  for(int k=0;k<9;k++){ float f=float(k)+40.; vec2 a=h22(vec2(f,3.7)),dd=(h22(vec2(f,9.1))-.5); float L=.008+.022*h11(f); vec2 b=dd/max(length(dd),.01)*L; for(int oy=-1;oy<=1;oy++)for(int ox=-1;ox<=1;ox++) big=max(big,smoothstep(.0010,.0003,seg(u+vec2(ox,oy),a,a+b,.010*(h11(f+1.)-.5)))*.7); }
  o=vec4(clamp(w*.75+fg*.9,0.,1.),dust,sc,big); }`;
// rg: droplet surface slope, b: coverage, a: size class (large = 1)
const DROPS = /* glsl */`${TILE}
void main(){ vec2 best=vec2(0.); float cov=0.,id=0.; 
  for(int l=0;l<4;l++){ float P=l==0?6.:l==1?12.:l==2?25.:50.; vec2 p=vUv*P,i=floor(p),f=fract(p); 
    for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){ vec2 g=vec2(x,y),o=hp(i+g+float(l)*13.,P); float h=h21(mod(i+g,P)+float(l)*5.1); if(h>(l==0?.22:l==1?.34:l==2?.50:.62)) continue; float r=mix(.16,.44,pow(fract(h*71.3),1.6)); vec2 d=f-g-(.5+(o-.5)*.7); d.y*=mix(.86,1.,h); d+=.03*sin(d.yx*7.+h*40.); float q=length(d)/r; float c=smoothstep(1.,.86,q); if(c>cov){ best=d/r; cov=c; id=1.-float(l)/3.; } } }
  o=vec4(best*.5+.5,cov,id); }`;

export function createGlass(renderer, { quality = 2 } = {}) {
  const group = new THREE.Group(); group.name = 'glass';
  const Z = 0.12, TOP = 2.4, X = 62, BOT = -46, TH = 0.42;
  const N = quality >= 1 ? 1024 : 512;
  const grime = bake(renderer, N, N, GRIME, {}, { aniso: 8 }), drops = bake(renderer, N >> 1, N >> 1, DROPS, {}, { aniso: 8 });
  const gardens = CHAMBERS.filter(c => c.type === 'garden'), gc = [], gr = []; for (let i = 0; i < 3; i++) { const g = gardens[i] || { c: [999, 999, 0], r: [1, 1, 1] }; gc.push(new THREE.Vector4(g.c[0], g.c[1], g.r[0], g.r[1])); gr.push([0.95, 0.7, 0.8][i]); }
  const uni = { uGrime: { value: grime.texture }, uDrops: { value: drops.texture }, uGd: { value: gc }, uGw: { value: gr }, uFade: { value: 1 }, uMacro: { value: 0 }, uGain: { value: 1 }, uTop: { value: TOP }, uTime: U.uTime };
  const COMMON = /* glsl */`
    uniform float uFade,uMacro,uGain,uTop;
    float bx(vec2 p,vec2 b,float s){ vec2 d=smoothstep(b+s,b-s,abs(p)); return d.x*d.y; }
    // the dim room behind the camera, on a plane 75 cm in front of the pane: a tall window with glazing bars and a strip light
    vec3 room(vec2 h,float soft){ mat2 r=mat2(.998,.056,-.056,.998); vec2 a=r*(h-vec2(-61.,5.)); float w=bx(a,vec2(15.,25.),2.2+soft); w*=1.-.80*smoothstep(1.5+soft*.5,.3,abs(a.x+1.))*(1.-soft*.03); w*=1.-.75*smoothstep(1.4+soft*.5,.3,abs(abs(a.y)-8.4))*(1.-soft*.03); 
      w*=.62+.38*smoothstep(-26.,24.,a.y)+.12*sin(a.y*.31+a.x*.17)*sin(a.x*.43+1.); 
      vec2 b=mat2(.985,-.17,.17,.985)*(h-vec2(66.,-4.)); float s=bx(b,vec2(3.6,31.),1.8+soft); 
      return vec3(.92,1.,1.06)*w+vec3(1.,.86,.66)*s*.8; }
    float glare(vec2 h){ vec2 a=max(abs(h-vec2(-61.,5.))-vec2(12.,20.),0.),b=max(abs(h-vec2(66.,-4.))-vec2(3.,26.),0.); return exp(-length(a)/19.)+.55*exp(-length(b)/16.); }
    vec3 amb(vec3 R){ return mix(vec3(.050,.046,.036),vec3(.22,.29,.24),smoothstep(-.15,.75,R.y)); }
  `;
  const pane = new THREE.ShaderMaterial({
    uniforms: uni, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, toneMapped: false,
    vertexShader: 'attribute float aG; varying vec3 vP; varying float vG; void main(){ vec4 w=modelMatrix*vec4(position,1.); vP=w.xyz; vG=aG; gl_Position=projectionMatrix*viewMatrix*w; }',
    fragmentShader: /* glsl */`varying vec3 vP; varying float vG; uniform sampler2D uGrime,uDrops; uniform vec4 uGd[3]; uniform float uGw[3]; ${COMMON}
    void main(){
      vec3 V=normalize(vP-cameraPosition); float ct=clamp(-V.z,0.,1.); if(ct<=0.) discard; 
      float F=.04+.96*pow(1.-ct,5.); F=2.*F/(1.+F); vec3 R=vec3(V.xy,-V.z); 
      vec4 wob=texture2D(uGrime,vP.xy*.011+.13); R.xy+=(wob.rg-.3)*.004;                         // float glass is never perfectly flat
      vec2 h=vP.xy+R.xy/max(R.z,.03)*75.; float gl=glare(h);
      vec4 g=texture2D(uGrime,vP.xy/17.+vec2(.31,.17),uMacro*1.5), g2=texture2D(uGrime,vP.yx/9.3+vec2(.07,.63),uMacro*2.);
      vec3 col=(room(h,0.)*.30+amb(R)*(.26+.5*smoothstep(.3,.9,1.-ct)))*F; float al=0.;
      // the window is doubled, faintly, by the rear face of the pane
      col+=room(h+vec2(2.6,-1.8),1.5)*.05*F;
      // grease scatters the light sources into a soft veil: it is seen only near their reflections
      float gz=smoothstep(.35,.95,1.-ct); col+=vec3(.95,1.,.98)*g.r*(.0004+.015*gl+.03*gz);
      col+=vec3(1.,.97,.9)*g.b*(.0015+.085*gl+.05*gz);
      float air=smoothstep(vG+3.2,vG-1.,vP.y);                                                  // less dust high up
      float dn=.45+.9*texture2D(uGrime,vP.xy*.021+.4).r+.5*smoothstep(-6.,.5,vP.y-vG); float dm=(1.-.72*uMacro);
      float d1=g.g*.75+g2.g*.45, d2=g.a; vec3 dl=vec3(1.,.92,.78); 
      col+=dl*(d1*.013+d2*.022)*(.45+1.7*gl+1.8*gz)*dn*dm*(.6+.4*air); al+=(d1*.02+d2*.045)*dn*dm;
      // soil dust clinging to the glass along the ground line
      { float y=vP.y-vG; float b=exp(-abs(y+.05)*(y>0.?3.6:1.5)); float n=texture2D(uGrime,vP.xy*vec2(.045,.11)).r*.7+.5*texture2D(uGrime,vP.xy*.31).g+.4*texture2D(uGrime,vP.yx*.17).a+.32; float k=b*clamp(n,0.,1.)*(.40-.14*uMacro); col+=vec3(.085,.052,.029)*k; al+=k*.8; }
      // condensation in front of the fungus chambers
      vec4 d=texture2D(uDrops,vP.xy/2.6);
      for(int i=0;i<3;i++){ vec4 c=uGd[i]; vec2 q=(vP.xy-c.xy)/c.zw; float rr=dot(q,q); if(rr>1.1) continue;
        float ns=texture2D(uGrime,vP.xy*.031+float(i)*.37).r*.8+texture2D(uGrime,vP.yx*.052+float(i)*.21).r*.6; 
        // moist air condenses first under the roof and in the upper corners; the middle stays clear
        float m=smoothstep(1.04,.90,rr)*smoothstep(.30,.95,q.y+.20*abs(q.x)+.75*(ns-.30))*uGw[i]; if(m<.01) continue;
        vec2 n=d.rg*2.-1.; float cv=d.b*smoothstep(.0,.35,m-(1.-d.a)*.22); float rl=length(n);
        float rim=smoothstep(.55,1.,rl); float lo=smoothstep(.25,.95,dot(n,vec2(.42,-.91))); float sp=smoothstep(.22,.06,length(n-vec2(-.32,.42)))*smoothstep(.2,.6,d.a); float sp2=smoothstep(.12,.03,length(n-vec2(.10,.52)))*d.a;
        // each droplet is a tiny inverted lens: dark on top, light gathered at the bottom, one hard glint
        col+=(vec3(.105,.105,.085)*lo+vec3(.030,.027,.021)*(1.-rl)+vec3(1.,.97,.9)*(sp*.42+sp2*.16))*cv; al+=cv*(.12+.42*rim*max(0.,n.y+.25));
        float fog=m*(1.-cv)*.030; col+=vec3(.10,.10,.082)*fog; al+=fog; }
      col*=uGain; gl_FragColor=vec4(col,clamp(al,0.,.6))*uFade; }`,
  });
  const nx = 248, p = new Float32Array((nx + 1) * 6), ag = new Float32Array((nx + 1) * 2), ix = [];
  for (let i = 0; i <= nx; i++) { const x = -X + 2 * X * i / nx; p.set([x, TOP - 0.03, Z, x, BOT, Z], i * 6); const g = Math.min(groundH(x, 0), TOP); ag[i * 2] = ag[i * 2 + 1] = g; if (i < nx) { const a = i * 2; ix.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } }
  const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.BufferAttribute(p, 3)); pg.setAttribute('aG', new THREE.BufferAttribute(ag, 1)); pg.setIndex(ix);
  const pm = new THREE.Mesh(pg, pane); pm.renderOrder = 60; pm.frustumCulled = false; group.add(pm);

  /* polished top edge: rear arris, top face, front arris, and the green light carried just inside the pane */
  const edge = new THREE.ShaderMaterial({
    uniforms: uni, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, toneMapped: false,
    vertexShader: 'attribute vec2 aK; varying vec3 vP,vN; varying vec2 vK; void main(){ vP=position; vN=normal; vK=aK; gl_Position=projectionMatrix*viewMatrix*modelMatrix*vec4(position,1.); }',
    fragmentShader: /* glsl */`varying vec3 vP,vN; varying vec2 vK; uniform sampler2D uGrime; ${COMMON}
    void main(){ vec3 V=normalize(vP-cameraPosition),N=normalize(vN); if(dot(N,V)>0.) N=-N; float ct=clamp(-dot(N,V),0.,1.); float F=.05+.95*pow(1.-ct,5.); vec3 R=reflect(V,N);
      vec4 g=texture2D(uGrime,vec2(vP.x*.07,vP.z*.5+vP.y*.7)); float n=texture2D(uGrime,vec2(vP.x*.013,.37)).r;
      vec3 L=normalize(vec3(-.42,.62,.66)); vec3 green=vec3(.065,.165,.118); vec3 col; float al;
      float r1=(vP.x-cameraPosition.x*.55+13.)/15.,r2=(vP.x-cameraPosition.x*.4-24.)/6.; float run=.35+.65*exp(-r1*r1)+.35*exp(-r2*r2); // the highlight slides along the edge with the camera
      if(vK.x<.5){ // light trapped inside the pane, seen through the front face
        float k=vK.y; float a=exp(-k*7.)*.85+.10*exp(-abs(k-.42)*26.); col=green*a*(.55+.6*run); col*=.55; al=a*.24; }
      else if(vK.x<1.5){ // top face
        col=green*(.75+.5*n)+amb(R)*F+vec3(1.,.93,.8)*pow(max(dot(R,L),0.),60.)*.6; col+=vec3(.16,.12,.08)*(g.g*.7+g.a)*.6; col*=.6; al=.6; }
      else { // arrises
        float chip=1.-.6*smoothstep(.35,.8,g.g+g.a); col=green*.8+vec3(1.,.97,.88)*(.03+.20*run)*(.55+.45*n)*chip; al=.45; }
      gl_FragColor=vec4(col*uGain,al)*uFade; }`,
  });
  { const v = [], n = [], k = [], id = []; const q = (a, b, nn, t) => { const o = v.length / 3; v.push(-X, ...a, X, ...a, -X, ...b, X, ...b); for (let i = 0; i < 4; i++) n.push(...nn); k.push(t, 0, t, 0, t, 1, t, 1); id.push(o, o + 2, o + 1, o + 1, o + 2, o + 3); }; const c = 0.045, F = Z + TH, s = Math.SQRT1_2;
    q([TOP - c, Z], [TOP, Z + c], [0, s, -s], 2); q([TOP, Z + c], [TOP, F - c], [0, 1, 0], 1); q([TOP, F - c], [TOP - c, F], [0, s, s], 2); const ns = id.length; q([TOP - c, F], [TOP - 0.62, F], [0, 0, 1], 0);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(v), 3)); g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n), 3)); g.setAttribute('aK', new THREE.BufferAttribute(new Float32Array(k), 2)); g.setIndex(id);
    // the polished edge itself writes depth: against open sky it would otherwise be blurred away with the background
    const solid = new THREE.ShaderMaterial({ uniforms: uni, vertexShader: edge.vertexShader, fragmentShader: edge.fragmentShader, transparent: true, depthWrite: true, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, toneMapped: false }); const g2 = g.clone(); g.setIndex(id.slice(ns)); g2.setIndex(id.slice(0, ns));
    const m = new THREE.Mesh(g, edge), m2 = new THREE.Mesh(g2, solid); m.renderOrder = 61; m2.renderOrder = 62; m.frustumCulled = m2.frustumCulled = false; group.add(m, m2); }

  let vis = true;
  function update(t, camera) {
    const z = camera.matrixWorld.elements[14], cut = U.uCut.value > 1; uni.uFade.value = THREE.MathUtils.smoothstep(z, 0.6, 2.2) * (1 - U.uPov.value) * (api.fade ?? 1);
    uni.uMacro.value = 1 - THREE.MathUtils.smoothstep(z, 7, 26); group.visible = vis && !cut && uni.uFade.value > 0.004;
  }
  const api = { group, update, setVisible(v) { vis = !!v; group.visible = vis; }, uniforms: uni, dispose() { grime.dispose(); drops.dispose(); pane.dispose(); edge.dispose(); group.children[2].material.dispose(); group.children.forEach(m => m.geometry.dispose()); } }; return api;
}
