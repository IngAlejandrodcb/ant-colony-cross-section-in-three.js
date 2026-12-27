// post.js — the camera. HDR scene → contact AO → thin-lens depth of field → bloom → film grade. No EffectComposer.
import * as THREE from 'three';
import { rng } from './core.js';

const VERT = 'in vec3 position;out vec2 vUv;void main(){vUv=position.xy*.5+.5;gl_Position=vec4(position.xy,0.,1.);}';
const HEAD = 'precision highp float;precision highp int;precision highp sampler2D;in vec2 vUv;\n';

// linear view depth + signed circle of confusion (radius in full-res px; <0 in front of the focus plane)
const DEPTH = /* glsl */`
uniform sampler2D tDepth; uniform vec2 uNF; uniform vec4 uCoc; // x scale, y focus, z max near, w max far
float lin(float d){ return d>=.9999999?1e4:uNF.x*uNF.y/(uNF.y-d*(uNF.y-uNF.x)); }
float zAt(ivec2 p){ return lin(texelFetch(tDepth,p,0).r); }
float cocOf(float z){ return clamp(uCoc.x*(z-uCoc.y)/z,-uCoc.z,uCoc.w); }
float lum(vec3 c){ return dot(c,vec3(.2126,.7152,.0722)); }
vec3 safe(vec3 c){ return mix(vec3(0.),min(c,vec3(48.)),greaterThanEqual(c,vec3(0.))); } // drops NaN / negative / absurd values before they can spread
`;

const FS = {
  /* ---- ambient occlusion, half res. out: ao, linear depth ---- */
  ao: /* glsl */`${DEPTH}
  uniform vec2 uSz; uniform vec2 uTan; uniform vec4 uAo; // radius, strength, px per unit at z=1, max radius px
  layout(location=0) out vec2 o;
  vec3 pos(vec2 px,float z){ return vec3((px/uSz*2.-1.)*uTan,-1.)*z; }
  void main(){
    ivec2 p=ivec2(vUv*uSz); float z=zAt(p); if(z>9e3){o=vec2(1.,60000.);return;}
    vec2 pc=vec2(p)+.5; vec3 P=pos(pc,z);
    float rp=uAo.x*uAo.z/z; float R=uAo.x; if(rp>uAo.w){R*=uAo.w/rp;rp=uAo.w;}
    if(rp<1.6){o=vec2(1.,z);return;}
    int st=2; vec3 l=pos(pc-vec2(st,0),zAt(p-ivec2(st,0)))-P,r=pos(pc+vec2(st,0),zAt(p+ivec2(st,0)))-P,d=pos(pc-vec2(0,st),zAt(p-ivec2(0,st)))-P,u=pos(pc+vec2(0,st),zAt(p+ivec2(0,st)))-P;
    vec3 dx=abs(l.z)<abs(r.z)?-l:r, dy=abs(d.z)<abs(u.z)?-d:u; vec3 n=normalize(cross(dx,dy));
    ivec2 h=ivec2(gl_FragCoord.xy)&3; float ph=float((h.x*5+h.y*7+(h.x^h.y)*3)&15)/16.*6.2832; float jr=float((h.x*3+h.y*9+((h.x*h.y)<<1))&15)/16.;
    float s=0.; float bias=.06; float eps=z*.0009;
    for(int i=0;i<NAO;i++){
      float a=(float(i)+.25+.75*jr)/float(NAO); float ang=ph+float(i)*2.39996*2.; vec2 q=pc+vec2(cos(ang),sin(ang))*rp*a*(.35+.65*a);
      ivec2 qi=ivec2(clamp(q,vec2(0.),uSz-1.)); float zs=zAt(qi); vec3 v=pos(vec2(qi)+.5,zs)-P; float vv=dot(v,v); float f=max(0.,1.-vv/(R*R));
      s+=f*max(0.,(dot(v,n)-eps)/sqrt(vv+1e-6)-bias);
    }
    float occ=s/float(NAO)*uAo.y*4.4; o=vec2(1.-clamp(occ,0.,.92)*smoothstep(1.6,4.,rp),z);
  }`,
  aoBlur: /* glsl */`uniform sampler2D tAo; uniform float uR; layout(location=0) out vec2 o;
  void main(){ ivec2 p=ivec2(gl_FragCoord.xy),m=textureSize(tAo,0)-1; vec2 c=texelFetch(tAo,p,0).rg; float s=c.r*.6,w=.6; float k=1./(uR*.35+c.g*.004);
    for(int y=-2;y<=2;y++)for(int x=-2;x<=2;x++){ vec2 t=texelFetch(tAo,clamp(p+ivec2(x,y),ivec2(0),m),0).rg; float e=(abs(x)==2?.5:1.)*(abs(y)==2?.5:1.)*max(0.,1.-abs(t.g-c.g)*k); s+=t.r*e; w+=e; }
    o=vec2(s/w,c.g); }`,

  /* ---- DOF 1: half-res colour + signed CoC (in half-res px), foreground and background never mixed ---- */
  dofPre: /* glsl */`${DEPTH} uniform sampler2D tCol,tAo; uniform float uAoOn; uniform vec2 uRatio; layout(location=0) out vec4 o;
  AOFN
  void main(){ vec2 full=vec2(textureSize(tDepth,0)); ivec2 m=ivec2(full)-1; vec2 c=vUv*full; vec2 q=uRatio*.25; float cc[4]; vec3 col[4]; float mn=1e3,mx=-1e3;
    for(int i=0;i<4;i++){ vec2 pp=c+vec2((i&1)==0?-q.x:q.x,(i&2)==0?-q.y:q.y); ivec2 ip=clamp(ivec2(pp),ivec2(0),m); cc[i]=cocOf(zAt(ip)); col[i]=safe(texelFetch(tCol,ip,0).rgb); mn=min(mn,cc[i]); mx=max(mx,cc[i]); }
    vec3 s=vec3(0.); float w=0.; float C=mn<-1.?mn:mx;
    for(int i=0;i<4;i++){ float k=abs(C)<.75?1.:clamp(cc[i]/C,0.,1.); k=k*k+1e-4; k/=1.+.06*lum(col[i]); s+=col[i]*k; w+=k; }
    s/=w; if(uAoOn>.5) s*=aoTint(texture(tAo,vUv).r,s); o=vec4(max(s,0.),C/uRatio.y); }`,
  /* spread small highlights to the footprint of one tap, so bokeh discs come out solid */
  spread: /* glsl */`uniform sampler2D tPre; uniform vec2 uPx; uniform float uGap; layout(location=0) out vec4 o;
  void main(){ vec4 c=texture(tPre,vUv); float r=abs(c.a)*uGap; vec3 s=c.rgb; float w=1.; 
    if(r>.25) for(int i=0;i<8;i++){ float a=float(i)*2.39996; vec2 d=vec2(cos(a),sin(a))*sqrt((float(i)+1.)/8.); vec4 t=texture(tPre,vUv+d*r*uPx); float e=clamp(1.-abs(t.a-c.a)/(abs(c.a)*.4+.3),0.,1.); s+=t.rgb*e; w+=e; }
    o=vec4(s/w,c.a); }`,
  /* near-field reach: how large a foreground blur can cover this tile */
  tile: /* glsl */`uniform sampler2D tPre; layout(location=0) out float o;
  void main(){ ivec2 p=ivec2(gl_FragCoord.xy)*4,m=textureSize(tPre,0)-1; float n=0.; for(int y=0;y<4;y++)for(int x=0;x<4;x++) n=max(n,-texelFetch(tPre,min(p+ivec2(x,y),m),0).a); o=n; }`,
  dilate: /* glsl */`uniform sampler2D tTile; uniform int uRad; layout(location=0) out float o;
  void main(){ ivec2 p=ivec2(gl_FragCoord.xy),m=textureSize(tTile,0)-1; float n=0.; for(int y=-uRad;y<=uRad;y++)for(int x=-uRad;x<=uRad;x++){ float t=texelFetch(tTile,clamp(p+ivec2(x,y),ivec2(0),m),0).r; float d=max(0.,length(vec2(x,y))-1.5)*4.; if(t>=d) n=max(n,t); } o=n<.4?0.:n; }`,
  /* ---- DOF 2: golden-angle gather, far and near layers ---- */
  gather: /* glsl */`uniform sampler2D tPre,tTile; uniform vec2 uPx; uniform vec3 uK[NT]; uniform vec4 uCat; uniform float uHl; layout(location=0) out vec4 oF; layout(location=1) out vec4 oN;
  float lum(vec3 c){ return dot(c,vec3(.2126,.7152,.0722)); }
  void main(){ vec4 c=texture(tPre,vUv); float nR=texture(tTile,vUv).r; vec2 cat=(vUv*2.-1.)*uCat.xy;
    float fR=c.a>0.?c.a:0.; bool hole=c.a<-.35; float R=hole?max(nR,-c.a):fR; 
    vec3 s=c.rgb; float w=1.;
    if(R>.45){ if(hole){ s=vec3(0.); w=0.; }
      for(int i=0;i<NT;i++){ vec3 k=uK[i]; vec4 t=texture(tPre,vUv+k.xy*R*uPx); float d=k.z*R; float e;
        if(hole){ float v=max(0.,1.-k.z*.97); v*=v; e=smoothstep(-.6,.2,t.a)*(v*v+.0015); }                                  // background seen "through" a defocused foreground
        else { float sz=min(max(t.a,0.),R*1.5); e=clamp(sz-d+1.,0.,1.); float q=R/max(sz,.8); if(q>1.) e*=min(q*q,7.)*(1.35-.35/q); } // a nearer, less blurred edge is denser than what lies behind it
        e*=smoothstep(1.08,.92,length(k.xy+cat)); if(!hole) e*=1.+uHl*min(lum(t.rgb),12.); s+=t.rgb*e; w+=e; }
      s=w>1e-3?s/w:c.rgb; }
    oF=vec4(s,R);
    vec3 ns=vec3(0.); float nw=0.,na=0.;
    if(nR>.45){ float dens=nR*nR/float(NT);
      for(int i=0;i<NT;i++){ vec3 k=uK[i]; vec4 t=texture(tPre,vUv+k.xy*nR*uPx); float sz=-t.a; if(sz<.35) continue; float d=k.z*nR; float e=clamp(sz-d+.75,0.,1.)*smoothstep(.35,1.1,sz);
        e*=smoothstep(1.08,.92,length(k.xy-cat)); float a=e*dens/max(sz*sz,.6); na+=a; a*=1.+uHl*min(lum(t.rgb),12.); ns+=t.rgb*a; nw+=a; }
      na=clamp(na*1.12,0.,1.); ns=nw>1e-4?ns/nw*na:vec3(0.); }
    oN=vec4(ns,na); }`,
  /* ---- DOF 3: small fill blur closes the gaps between taps ---- */
  fill: /* glsl */`uniform sampler2D tF,tN,tTile; uniform vec2 uPx; uniform float uGap; layout(location=0) out vec4 oF; layout(location=1) out vec4 oN;
  void main(){ vec4 f=texture(tF,vUv),n=texture(tN,vUv); float nR=texture(tTile,vUv).r; float rf=f.a*uGap, rn=nR*uGap; vec3 s=f.rgb; float w=1.; vec4 ns=n; float nw=1.;
    for(int i=0;i<10;i++){ float a=float(i)*2.39996+.5; float q=sqrt((float(i)+1.)/10.); vec2 d=vec2(cos(a),sin(a))*q; 
      if(rf>.3){ vec4 t=texture(tF,vUv+d*rf*uPx); float e=clamp(1.-abs(t.a-f.a)/(f.a*.5+.3),0.,1.); s+=t.rgb*e; w+=e; }
      if(rn>.3){ ns+=texture(tN,vUv+d*rn*uPx); nw+=1.; } }
    oF=vec4(s/w,f.a); oN=ns/nw; }`,

  /* ---- full-res composite: scene × AO, small in-between blur, far layer, near layer ---- */
  comp: /* glsl */`${DEPTH} uniform sampler2D tCol,tAo,tF,tN; uniform float uAoOn,uDof,uAoView; uniform float uRatioY; layout(location=0) out vec4 o;
  AOFN
  void main(){ ivec2 p=ivec2(gl_FragCoord.xy),m=textureSize(tDepth,0)-1; vec3 c=safe(texelFetch(tCol,p,0).rgb); float z=zAt(p);
    #ifdef AO
    if(uAoOn>.5){ vec2 hs=vec2(textureSize(tAo,0)); vec2 q=vUv*hs-.5; ivec2 b=ivec2(floor(q)); vec2 f=q-vec2(b); float s=0.,w=0.; 
      for(int i=0;i<4;i++){ ivec2 k=ivec2(i&1,i>>1); vec2 t=texelFetch(tAo,clamp(b+k,ivec2(0),ivec2(hs)-1),0).rg; float e=(k.x==1?f.x:1.-f.x)*(k.y==1?f.y:1.-f.y)*(1e-3+max(0.,1.-abs(t.g-z)/(z*.004+.05))); s+=t.r*e; w+=e; }
      float a=s/w; c*=aoTint(a,c); if(uAoView>.5){ o=vec4(vec3(a*.6),1.); return; } }
    #endif
    if(uDof>.5){ float c0=cocOf(z),ac=abs(c0); float sm=smoothstep(1.1,3.,ac),mxc=ac; float mnk=1.,mxk=0.; ivec2 kn=ivec2(0),kx=ivec2(0);
      for(int i=0;i<4;i++){ ivec2 k=i==0?ivec2(1,0):i==1?ivec2(-1,0):i==2?ivec2(0,1):ivec2(0,-1); float t=cocOf(zAt(clamp(p+k,ivec2(0),m))); float e=smoothstep(1.1,3.,abs(t)); if(e<mnk){mnk=e;kn=k;} if(t>0.&&e>mxk){mxk=e;kx=k;} mxc=max(mxc,abs(t)); }
      float msk=sm; bool edge=false; vec3 B=vec3(0.);
      // silhouettes in focus against a blurred background: estimate how much of the MSAA-resolved pixel is subject, and swap only its share of sharp background for the blurred one
      if((c0>0.&&sm>.5&&mnk<.35)||(sm<.35&&mxk>.6)){ ivec2 d=sm>.5?kn:-kx; vec3 F=safe(texelFetch(tCol,clamp(p+d,ivec2(0),m),0).rgb),S=safe(texelFetch(tCol,p,0).rgb); B=safe(texelFetch(tCol,clamp(p-d,ivec2(0),m),0).rgb); vec3 q=F-B; float qq=dot(q,q); 
        float al=qq>1e-6?clamp(dot(S-B,q)/qq,0.,1.):1.-sm; msk=1.-al; edge=true; }
      if(!edge&&ac>.45&&sm<.98){ vec3 s=c; vec2 px=1./vec2(m+1); float w=1.; for(int i=0;i<SMALL;i++){ float a=float(i)*2.39996+.6; vec2 d=vec2(cos(a),sin(a))*sqrt((float(i)+.8)/float(SMALL))*min(ac,2.8); s+=safe(texture(tCol,vUv+d*px).rgb); w+=1.; } c=s/w; }
      if(msk>.002){ vec2 hs=vec2(textureSize(tF,0)); vec2 q=vUv*hs-.5; ivec2 b=ivec2(floor(q)); vec2 f=q-vec2(b); vec3 s=vec3(0.); float w=0.; float tg=max((sm<.35?mxc:ac)/uRatioY,.5);
        for(int i=0;i<4;i++){ ivec2 k=ivec2(i&1,i>>1); vec4 t=texelFetch(tF,clamp(b+k,ivec2(0),ivec2(hs)-1),0); float r=min(t.a,tg)/max(t.a,tg); float e=((k.x==1?f.x:1.-f.x)*(k.y==1?f.y:1.-f.y)+.02)*(1e-3+r*r); s+=t.rgb*e; w+=e; }
        s/=w; c=edge?max(c+msk*(s-B),min(c,s)*.8):mix(c,s,msk); }
      vec4 n=texture(tN,vUv); c=c*(1.-n.a)+n.rgb; }
    o=vec4(max(c,0.),1.); }`,

  /* ---- bloom ---- */
  down: /* glsl */`uniform sampler2D tA; uniform vec2 uPx; uniform float uFirst; layout(location=0) out vec4 o;
  vec3 T(float x,float y){ return texture(tA,vUv+vec2(x,y)*uPx).rgb; } float kw(vec3 c){ return uFirst>.5?1./(1.+.25*max(c.r,max(c.g,c.b))):1.; }
  void main(){ vec3 a=T(-2.,2.),b=T(0.,2.),c=T(2.,2.),d=T(-2.,0.),e=T(0.,0.),f=T(2.,0.),g=T(-2.,-2.),h=T(0.,-2.),i=T(2.,-2.),j=T(-1.,1.),k=T(1.,1.),l=T(-1.,-1.),m=T(1.,-1.);
    vec3 A=(j+k+l+m)*.25,B=(a+b+d+e)*.25,C=(b+c+e+f)*.25,D=(d+e+g+h)*.25,E=(e+f+h+i)*.25; float wa=.5*kw(A),wb=.125*kw(B),wc=.125*kw(C),wd=.125*kw(D),we=.125*kw(E);
    o=vec4((A*wa+B*wb+C*wc+D*wd+E*we)/(wa+wb+wc+wd+we),1.); }`,
  up: /* glsl */`uniform sampler2D tA,tB; uniform vec2 uPx; uniform float uMix; layout(location=0) out vec4 o;
  vec3 T(float x,float y){ return texture(tB,vUv+vec2(x,y)*uPx).rgb; }
  void main(){ vec3 s=T(0.,0.)*4.+(T(1.,0.)+T(-1.,0.)+T(0.,1.)+T(0.,-1.))*2.+T(1.,1.)+T(-1.,1.)+T(1.,-1.)+T(-1.,-1.); o=vec4(mix(texture(tA,vUv).rgb,s/16.,uMix),1.); }`,

  /* ---- lens + film ---- */
  grade: /* glsl */`uniform sampler2D tCol,tBloom,tFacet,tNoise; uniform vec2 uAsp,uPx,uOut; uniform vec4 uExp; // exposure rgb, bloom
  uniform vec4 uLook; // sat, vignette, ca, grain
  uniform vec4 uFx;   // letterbox half height, fade, compound, pov
  uniform vec4 uGr;   // grain uv offset xy, grain scale, sharpen
  uniform float uFacN,uT,uToneA; uniform vec4 uLv; layout(location=0) out vec4 o;
  const mat3 R2020=mat3(.6274,.0691,.0164,.3293,.9195,.0880,.0433,.0113,.8956), RINV=mat3(1.6605,-.1246,-.0182,-.5876,1.1329,-.1006,-.0728,-.0083,1.1187);
  const mat3 AIN=mat3(.856627153315983,.137318972929847,.11189821299995,.0951212405381588,.761241990602591,.0767994186031903,.0482516061458583,.101439036467562,.811302368396859);
  const mat3 AOUT=mat3(1.1271005818144368,-.1413297634984383,-.14132976349843826,-.11060664309660323,1.157823702216272,-.11060664309660294,-.016493938717834573,-.016493938717834257,1.2519364065950405);
  vec3 sig(vec3 x){ vec3 a=x*x,b=a*a; return 15.5*b*a-40.14*b*x+31.96*b-6.868*a*x+.4298*a+.1191*x-.00232; }
  float lum(vec3 c){ return dot(c,vec3(.2126,.7152,.0722)); }
  // AgX base curve + a documentary look (denser blacks, a little more colour, split tone) in its log-encoded space
  vec3 film(vec3 c){ c=AIN*(R2020*max(c,0.)); c=clamp((log2(max(c,1e-10))+12.47393)/16.5,0.,1.); c=max(sig(c),0.);
    float l=lum(c); 
    c=mix(c,pow(c,vec3(1.17+.10*uToneA))*1.045,smoothstep(vec3(0.),vec3(.34),c)); // contrast above the toe, open shadows below it
     float l2=lum(c); c=mix(vec3(l2),c,1.14*uLook.x);
    vec3 sh=vec3(-.010,.0035,.0015),hi=vec3(.016,.004,-.018); c+=sh*(1.-smoothstep(0.,.42,l))*smoothstep(0.,.07,l)+hi*smoothstep(.35,.85,l);
    c=pow(max(AOUT*max(c,0.),0.),vec3(2.2)); return clamp(RINV*c,0.,1.); }
  vec3 enc(vec3 c){ return mix(c*12.92,1.055*pow(max(c,1e-6),vec3(1./2.4))-.055,step(.0031308,c)); }
  float h21(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
  vec2 lens(vec2 p,float k){ return p*(1.+k*dot(p,p))/(1.+k); }
  void main(){
    float bar=abs(vUv.y-.5); 
    vec2 p=(vUv*2.-1.)*uAsp; float r2=dot(p,p); float cp=uFx.z,pv=uFx.w; float k=pv*.22+cp*.30;
    vec2 q=lens(p,k); vec2 uv=q/uAsp*.5+.5; float ca=uLook.z*(1.+1.5*pv+cp)*dot(q,q); vec2 dc=(uv-.5)*ca;
    vec3 c=texture(tCol,uv).rgb; 
    vec3 blur=(texture(tCol,uv+vec2(uPx.x,0.)).rgb+texture(tCol,uv-vec2(uPx.x,0.)).rgb+texture(tCol,uv+vec2(0.,uPx.y)).rgb+texture(tCol,uv-vec2(0.,uPx.y)).rgb)*.25;
    { float lc=lum(c),lb=lum(blur); float g=clamp((lc-lb)/(lb+.02),-.35,.35); c*=1.+g*uGr.w; }
    c.r=mix(c.r,texture(tCol,uv+dc).r,min(1.,ca*4e3)); c.b=mix(c.b,texture(tCol,uv-dc).b,min(1.,ca*4e3));
    c=mix(c,texture(tBloom,uv).rgb*vec3(1.05,1.,.95),uExp.a);
    float edge=0.;
    if(cp>.001){
      // the facets grow in from the rim of the eye towards its centre
      float grow=smoothstep(0.,1.,clamp(cp*2.6-(1.-sqrt(r2))*1.6,0.,1.));
      float n=uFacN; vec2 g=p*(1.+.10*r2)/uAsp.x*.5*n; // hexagonal lattice, facets slightly smaller towards the rim
      const vec2 S=vec2(1.,1.7320508); vec2 a=mod(g,S)-S*.5,b=mod(g-S*.5,S)-S*.5; vec2 h=dot(a,a)<dot(b,b)?a:b; vec2 id=g-h; 
      vec2 ah=abs(h); float hd=max(ah.x,dot(ah,vec2(.5,.8660254)))*2.; // 0 centre .. 1 border
      float rn=h21(floor(id*2.+.5)+.5),rm=h21(floor(id*2.+.5)+7.7);
      vec2 cen=id/n*2.*uAsp.x; cen/=(1.+.10*dot(cen,cen)); vec2 cuv=lens(cen+(vec2(rn,rm)-.5)*.0045,k)/uAsp*.5+.5; vec2 in_=h/n/vec2(1.,uAsp.y/uAsp.x)*.42;
      vec3 e=texture(tFacet,cuv+in_).rgb*.55+texture(tFacet,cuv-in_*.4).rgb*.45; e=mix(e,texture(tCol,cuv+in_*1.6).rgb,.16);
      // two receptors: green, and ultraviolet (estimated from what is blue and not green). Red is almost dark.
      float G=dot(e,vec3(.13,.80,.07)),V=max(0.,e.b*1.35-e.g*.18+.012*e.r); float Y=lum(e);
      // opponent coding: green-only (leaves, brood) → gold-green, balanced → teal, UV-rich (open sky, wet glints) → violet
      float op=V/(V+G+1e-4); vec3 ant=mix(vec3(.86,1.02,.30),vec3(.24,.80,.66),smoothstep(.04,.27,op)); ant=mix(ant,vec3(.50,.36,1.34),smoothstep(.30,.52,op));
      ant*=(G*.80+V*.75)*1.75; ant=mix(ant,e*vec3(.60,.95,1.0),.16); 
      ant*=.92+.16*rn; ant*=1.+.05*cos(6.283*(rm*.3+sqrt(r2)*1.3+vec3(0.,.33,.67)));
      float dome=1.14-.42*hd*hd; dome+=.16*dot(h,vec2(-.55,.83)); ant*=dome; ant+=vec3(.010,.013,.020)*smoothstep(.26,.0,length(h-vec2(-.16,.24)))*(min(1.,.12+22.*Y)+4.*Y);
      float line=smoothstep(.83,1.,hd); edge=line*grow; ant*=1.-.80*line; ant+=vec3(.0035,.0030,.0055)*line*min(1.,.15+22.*Y);
      ant*=1.-.55*smoothstep(.55,1.05,r2); 
      c=mix(c,ant,grow);
    }
    float vg=uLook.y*(1.+1.15*pv+.5*cp); float cs=1./(1.+r2*vg*1.05); c*=cs*cs; if(pv>0.) c*=1.-pv*.45*smoothstep(.62,1.08,r2);
    c*=1.+uT*3./(1.+14.*lum(c)); c=film(c*uExp.rgb); c*=(1.-uFx.y)*(1.-uFx.y);
    c=enc(c);
    // print grade: set the black and white points, as a colourist would, then a touch of S-curve. Gentler in the ant's view
    { vec3 g=clamp((c-uLv.x)/(uLv.y-uLv.x),0.,1.); g=mix(g,g*g*(3.-2.*g),uLv.z); c=mix(c,g,1.-.5*pv); }
    float ba=smoothstep(uFx.x-1.2*(1./uOut.y),uFx.x,bar); if(uFx.x<.4999) c*=1.-ba;
    o=vec4(clamp(c,0.,1.),1.); }`,

  /* ---- last: smooth the stair-steps left on hard silhouettes (the resolve happens in linear light), then film grain and dither ---- */
  out: /* glsl */`uniform sampler2D tCol,tNoise; uniform vec2 uPx; uniform vec4 uGr; uniform float uGrain,uAA; layout(location=0) out vec4 o;
  float lum(vec3 c){ return dot(c,vec3(.299,.587,.114)); }
  void main(){ vec3 c=texture(tCol,vUv).rgb; float M=lum(c);
    if(uAA>.5){ float a=lum(texture(tCol,vUv+vec2(-1.,1.)*uPx).rgb),b=lum(texture(tCol,vUv+vec2(1.,1.)*uPx).rgb),d=lum(texture(tCol,vUv+vec2(-1.,-1.)*uPx).rgb),e=lum(texture(tCol,vUv+vec2(1.,-1.)*uPx).rgb);
      float lo=min(M,min(min(a,b),min(d,e))),hi=max(M,max(max(a,b),max(d,e))); float k=smoothstep(max(.045,hi*.14),max(.10,hi*.30),hi-lo);
      if(k>0.){ vec2 v=vec2(-((a+b)-(d+e)),-((a+d)-(b+e))); float rm=1./(min(abs(v.x),abs(v.y))+max((a+b+d+e)*.03125,1./128.)); v=clamp(v*rm,-6.,6.)*uPx;
        vec3 A=.5*(texture(tCol,vUv+v*(1./3.-.5)).rgb+texture(tCol,vUv+v*(2./3.-.5)).rgb),B=A*.5+.25*(texture(tCol,vUv-v*.5).rgb+texture(tCol,vUv+v*.5).rgb); float lB=lum(B); c=mix(c,(lB<lo||lB>hi)?A:B,k); } }
    vec4 nz=texture(tNoise,gl_FragCoord.xy*uGr.z+uGr.xy)-.5; float l=lum(c); float amp=uGrain*(.42+.58*smoothstep(.75,.12,l))*smoothstep(-.03,.16,l); c+=(nz.r+(nz.rgb-nz.r)*.28)*amp;
    c+=(texelFetch(tNoise,(ivec2(gl_FragCoord.xy)+ivec2(uGr.xy*256.))&255,0).a-.5)*(1.6/255.);
    o=vec4(clamp(c,0.,1.),1.); }`,
};
const AOFN = 'vec3 aoTint(float a,vec3 c){ float L=dot(c,vec3(.3,.6,.1)); a=mix(a,1.,smoothstep(.8,3.,L)*.8); return pow(vec3(a),vec3(.94,1.02,1.08)); }'; // occlusion keeps some warm bounced light and never dirties highlights

function noiseTexture() {
  const N = 256, r = rng(4242), g = () => (r() + r() + r() + r() - 2) * 1.0, src = [0, 1, 2].map(() => Float32Array.from({ length: N * N }, g)), d = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = x + y * N;
    for (let c = 0; c < 3; c++) { const s = src[c], X = (a, b) => s[((x + a) & 255) + ((y + b) & 255) * N];
      const v = X(0, 0) * 1.0 + (X(1, 0) + X(-1, 0) + X(0, 1) + X(0, -1)) * 0.42 + (X(1, 1) + X(-1, 1) + X(1, -1) + X(-1, -1)) * 0.16 - (X(3, 0) + X(-3, 0) + X(0, 3) + X(0, -3)) * 0.22;
      d[i * 4 + c] = Math.max(0, Math.min(255, 127.5 + v * 62)); }
    d[i * 4 + 3] = Math.max(0, Math.min(255, (r() + r()) * 127.5));
  }
  const t = new THREE.DataTexture(d, N, N, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t;
}

/**
 * createPost(renderer,{quality}) → { render(scene,camera,t), setSize(w,h,dpr), params, focusOn(camera,point), dispose() }
 * setSize sets the internal resolution only (it may be below the canvas resolution); the caller sizes the renderer.
 * aperture is the diameter of the lens opening in cm (a 100 mm macro at f/8 is 1.25); 0 = pinhole.
 */
export function createPost(renderer, { quality = 2 } = {}) {
  const gl = renderer.getContext();
  const canFloat = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
  const HF = canFloat ? THREE.HalfFloatType : THREE.UnsignedByteType;
  let samples = quality >= 1 ? 4 : 0;
  if (samples) { const s = gl.getInternalformatParameter(gl.RENDERBUFFER, canFloat ? gl.RGBA16F : gl.RGBA8, gl.SAMPLES); samples = s && s.length ? Math.min(4, s[0]) : 0; }
  const AO = quality >= 2 && canFloat, NT = quality >= 3 ? 56 : quality >= 2 ? 44 : quality >= 1 ? 28 : 16, LV = quality >= 1 ? 6 : 5;

  const params = { exposure: 1.62, focus: 60, aperture: 0, maxBlur: 22, bloom: 0.055, bloomRadius: 0.62, aoRadius: 0.4, ao: 1.15, grain: 0.05, vignette: 0.16, ca: 0.0011, sharpen: 0.24, letterbox: 0, fade: 0, compound: 0, pov: 0, temp: 0, tint: 0, sat: 0.95, contrast: 1, black: 0.055, white: 0.81, curve: 0.15, fill: 0, aa: 1, facets: 80, catEye: 0.32, highlight: 0.12, grainFps: 24, debugAO: 0 };

  /* targets */
  const tgt = (w, h, o = {}) => { const r = new THREE.WebGLRenderTarget(w, h, { type: HF, format: THREE.RGBAFormat, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, ...o }); return r; };
  let W = 0, H = 0, hw = 0, hh = 0, rt = {}, down = [], up = [];
  function freeTargets() { for (const k in rt) if (rt[k]) { rt[k].depthTexture?.dispose(); rt[k].dispose(); } for (const r of down) r.dispose(); for (const r of up) r.dispose(); rt = {}; down = []; up = []; }
  function setSize(w, h, dpr = 1) {
    const nw = Math.max(16, Math.floor(w * dpr)), nh = Math.max(16, Math.floor(h * dpr)); if (nw === W && nh === H) return; freeTargets(); W = nw; H = nh;
    rt.scene = tgt(W, H, { samples, depthBuffer: true, depthTexture: new THREE.DepthTexture(W, H, THREE.UnsignedIntType) });
    rt.scene.depthTexture.minFilter = rt.scene.depthTexture.magFilter = THREE.NearestFilter;
    rt.comp = tgt(W, H); rt.ldr = tgt(W, H, { type: THREE.UnsignedByteType });
    const s = Math.max(2, Math.min(W, H) / 720); hw = Math.max(8, Math.round(W / s)); hh = Math.max(8, Math.round(H / s)); // blur work is capped at 720 lines
    const rg = { format: THREE.RGFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter };
    if (AO) { rt.ao = tgt(W >> 1, H >> 1, rg); rt.aoB = tgt(W >> 1, H >> 1, rg); }
    rt.pre = tgt(hw, hh); rt.pre2 = tgt(hw, hh); rt.gather = tgt(hw, hh, { count: 2 }); rt.fill = tgt(hw, hh, { count: 2 });
    const r1 = { format: THREE.RedFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }; const tw = Math.ceil(hw / 4), th = Math.ceil(hh / 4);
    rt.tile = tgt(tw, th, r1); rt.tileD = tgt(tw, th, { format: THREE.RedFormat });
    let a = W, b = H; for (let i = 0; i < LV; i++) { a = Math.max(2, a >> 1); b = Math.max(2, b >> 1); down.push(tgt(a, b)); if (i < LV - 1) up.push(tgt(a, b)); }
    bind();
  }

  /* passes */
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const cam = new THREE.Camera(), quadScene = new THREE.Scene(), quad = new THREE.Mesh(geo, null); quad.frustumCulled = false; quadScene.add(quad); quadScene.matrixWorldAutoUpdate = false;
  const mat = (fs, uniforms, defines = {}) => new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: HEAD + fs.replace('AOFN', AOFN), uniforms, defines, depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false });
  const u = v => ({ value: v }), V2 = () => u(new THREE.Vector2()), V4 = () => u(new THREE.Vector4());
  const sh = { tDepth: u(null), uNF: V2(), uCoc: V4(), tCol: u(null), tAo: u(null), uAoOn: u(0) };
  const kernel = []; for (let i = 0; i < NT; i++) { const r = Math.sqrt((i + 0.6) / NT), a = i * 2.399963 + 0.3; kernel.push(new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r, r)); }
  const noise = noiseTexture();
  const M = {
    ao: AO && mat(FS.ao, { ...sh, uSz: V2(), uTan: V2(), uAo: V4() }, { NAO: quality >= 3 ? 14 : 10 }),
    aoBlur: AO && mat(FS.aoBlur, { tAo: u(null), uR: u(0.4) }),
    dofPre: mat(FS.dofPre, { ...sh, uRatio: V2() }),
    spread: mat(FS.spread, { tPre: u(null), uPx: V2(), uGap: u(1.35 / Math.sqrt(NT)) }),
    tile: mat(FS.tile, { tPre: u(null) }), dilate: mat(FS.dilate, { tTile: u(null), uRad: u(3) }),
    gather: mat(FS.gather, { tPre: u(null), tTile: u(null), uPx: V2(), uK: u(kernel), uCat: V4(), uHl: u(0) }, { NT }),
    fill: mat(FS.fill, { tF: u(null), tN: u(null), tTile: u(null), uPx: V2(), uGap: u(1.6 / Math.sqrt(NT)) }),
    comp: mat(FS.comp, { ...sh, tF: u(null), tN: u(null), uDof: u(0), uRatioY: u(2), uAoView: u(0) }, { SMALL: quality >= 2 ? 10 : 5, ...(AO ? { AO: 1 } : {}) }),
    down: mat(FS.down, { tA: u(null), uPx: V2(), uFirst: u(0) }), up: mat(FS.up, { tA: u(null), tB: u(null), uPx: V2(), uMix: u(0.6) }),
    grade: mat(FS.grade, { tCol: u(null), tBloom: u(null), tFacet: u(null), tNoise: u(noise), uAsp: V2(), uPx: V2(), uOut: V2(), uExp: V4(), uLook: V4(), uFx: V4(), uGr: V4(), uFacN: u(80), uT: u(0) /* shadow fill */, uToneA: u(0), uLv: V4() }),
    out: mat(FS.out, { tCol: u(null), tNoise: u(noise), uPx: V2(), uGr: V4(), uGrain: u(0.05), uAA: u(1) }),
  };
  function bind() {
    const d = rt.scene.depthTexture; sh.tDepth.value = d; sh.tCol.value = rt.scene.texture; sh.tAo.value = AO ? rt.aoB.texture : null;
    if (AO) { M.ao.uniforms.uSz.value.set(W, H); M.aoBlur.uniforms.tAo.value = rt.ao.texture; }
    M.dofPre.uniforms.uRatio.value.set(W / hw, H / hh); M.tile.uniforms.tPre.value = rt.pre.texture; M.dilate.uniforms.tTile.value = rt.tile.texture;
    M.gather.uniforms.tPre.value = rt.pre2.texture; M.spread.uniforms.tPre.value = rt.pre.texture; M.spread.uniforms.uPx.value.set(1 / hw, 1 / hh); M.gather.uniforms.tTile.value = rt.tileD.texture; M.gather.uniforms.uPx.value.set(1 / hw, 1 / hh);
    const f = M.fill.uniforms; f.tF.value = rt.gather.textures[0]; f.tN.value = rt.gather.textures[1]; f.tTile.value = rt.tileD.texture; f.uPx.value.set(1 / hw, 1 / hh);
    const c = M.comp.uniforms; c.tF.value = rt.fill.textures[0]; c.tN.value = rt.fill.textures[1]; c.uRatioY.value = H / hh;
    M.out.uniforms.tCol.value = rt.ldr.texture; M.out.uniforms.uPx.value.set(1 / W, 1 / H); M.grade.uniforms.tCol.value = rt.comp.texture; M.grade.uniforms.tBloom.value = up[0].texture; M.grade.uniforms.uPx.value.set(1 / W, 1 / H);
    const as = W / H, l = Math.hypot(as, 1); M.grade.uniforms.uAsp.value.set(as / l, 1 / l); M.gather.uniforms.uCat.value.set(as / l, 1 / l, 0, 0);
  }
  function pass(m, target) { quad.material = m; renderer.setRenderTarget(target); renderer.render(quadScene, cam); }

  const buf = new THREE.Vector2();
  function render(scene, camera, t = 0) {
    if (!W) { renderer.getDrawingBufferSize(buf); setSize(buf.x, buf.y, 1); }
    const P = params, info = renderer.info, oAuto = renderer.autoClear, oInfo = info.autoReset, oTarget = renderer.getRenderTarget();
    renderer.setRenderTarget(rt.scene); renderer.autoClear = true; renderer.render(scene, camera);
    info.autoReset = false; renderer.autoClear = false;                       // renderer.info keeps reporting the scene (plus one triangle per pass)

    const e = camera.projectionMatrix.elements, tanX = 1 / e[0], tanY = 1 / e[5], focus = Math.max(1e-3, P.focus), S = H / 1080;
    const mb = Math.max(0, P.maxBlur) * S, scale = 0.5 * P.aperture * H / (2 * focus * tanY); const dof = canFloat && P.aperture > 1e-4 && mb > 0.6;
    sh.uNF.value.set(camera.near, camera.far); sh.uCoc.value.set(dof ? scale : 0, focus, mb, mb);
    const ao = AO && P.ao > 0.01; sh.uAoOn.value = ao ? 1 : 0;
    if (ao) { const a = M.ao.uniforms; a.uTan.value.set(tanX, tanY); a.uAo.value.set(P.aoRadius, P.ao, H / (2 * tanY), 0.085 * H); M.aoBlur.uniforms.uR.value = P.aoRadius; pass(M.ao, rt.ao); pass(M.aoBlur, rt.aoB); }
    if (dof) {
      pass(M.dofPre, rt.pre); pass(M.spread, rt.pre2); pass(M.tile, rt.tile); M.dilate.uniforms.uRad.value = Math.min(9, Math.ceil(mb * hh / H / 4) + 1); pass(M.dilate, rt.tileD);
      const as = W / H, l = Math.hypot(as, 1); M.gather.uniforms.uCat.value.set(as / l * P.catEye, 1 / l * P.catEye, 0, 0); M.gather.uniforms.uHl.value = P.highlight;
      pass(M.gather, rt.gather); pass(M.fill, rt.fill);
    }
    M.comp.uniforms.uDof.value = dof ? 1 : 0; M.comp.uniforms.uAoView.value = P.debugAO; pass(M.comp, rt.comp);
    let src = rt.comp; const D = M.down.uniforms, Up = M.up.uniforms;
    for (let i = 0; i < LV; i++) { D.tA.value = src.texture; D.uPx.value.set(1 / src.width, 1 / src.height); D.uFirst.value = i ? 0 : 1; pass(M.down, down[i]); src = down[i]; }
    Up.uMix.value = P.bloomRadius; for (let i = LV - 2; i >= 0; i--) { Up.tA.value = down[i].texture; Up.tB.value = src.texture; Up.uPx.value.set(1 / src.width, 1 / src.height); pass(M.up, up[i]); src = up[i]; }

    const g = M.grade.uniforms; renderer.getDrawingBufferSize(buf); g.uOut.value.copy(buf);
    const T = P.temp, ti = P.tint; g.uExp.value.set(P.exposure * (1 + 0.16 * T + 0.05 * ti), P.exposure * (1 - 0.06 * ti), P.exposure * (1 - 0.22 * T + 0.05 * ti), P.bloom);
    g.uLook.value.set(P.sat, P.vignette, P.ca, P.grain); g.uToneA.value = P.contrast; g.uT.value = P.fill;
    const as = W / H, bars = Math.min(0.13, Math.max(0, (1 - as / 2.39) / 2)); g.uFx.value.set(0.5 - bars * Math.min(1, Math.max(0, P.letterbox)), Math.min(1, Math.max(0, P.fade)), P.compound, P.pov);
    const fr = Math.floor(t * P.grainFps), h1 = (fr * 0.61803399) % 1, h2 = (fr * 0.41421356 + 0.37) % 1; g.uGr.value.set(Math.abs(h1), Math.abs(h2), 1 / (256 * Math.max(1, buf.y / 1080) * 1.0), P.sharpen);
    const nf = P.facets * Math.min(1, Math.max(0.5, Math.sqrt(as / 1.78))); g.uFacN.value = nf; const li = Math.min(LV - 1, Math.max(0, Math.round(Math.log2(W / nf * 0.4)) - 1)); // fewer facets on tall phone screens
    g.tFacet.value = down[li].texture;
    g.uLv.value.set(P.black, P.white, P.curve, 0); pass(M.grade, rt.ldr); const f = M.out.uniforms; f.uGr.value.copy(g.uGr.value); f.uGrain.value = P.grain; f.uAA.value = P.aa; pass(M.out, null);
    renderer.autoClear = oAuto; info.autoReset = oInfo; renderer.setRenderTarget(oTarget);
  }
  const fv = new THREE.Vector3();
  /** set params.focus so that the world point is sharp (depth along the lens axis) */
  function focusOn(camera, point) { fv.copy(point).applyMatrix4(camera.matrixWorldInverse); return params.focus = Math.max(0.05, -fv.z); }
  function dispose() { freeTargets(); W = H = 0; for (const k in M) if (M[k]) M[k].dispose(); geo.dispose(); noise.dispose(); }
  return { render, setSize, params, focusOn, dispose, get size() { return [W, H, hw, hh]; }, info: { samples, halfFloat: canFloat, ao: AO, taps: NT } };
}
