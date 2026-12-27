// surface.js — the rainforest floor at ant scale and the forest behind it.
import * as THREE from 'three';
import { U, lit, litDepth, bake, groundH, baseGround, noise3, rng, clamp, lerp, sstep, GLSL_NOISE, GLSL_STRATA, ENTRANCES } from './core.js';
import { tex as worldTex, field } from './world.js';

const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const TAU = Math.PI * 2;

/* =====================================================================================
   BAKED TEXTURES
   ===================================================================================== */
const TCOL = 2, TROW = 7;          // leaf atlas: 14 tiles, each 2:1 (length:width)
// tile ids
const T = { tan: 0, ochre: 1, decay: 2, grey: 3, rust: 4, lace: 5, lance: 6, broad: 7, green: 8, cutA: 9, cutB: 10, yellow: 11, grass: 12, fern: 13 };

const LEAF_BAKE = /* glsl */`
const vec3 CA[14]=vec3[14](vec3(.235,.140,.070),vec3(.330,.195,.068),vec3(.060,.036,.023),vec3(.150,.128,.098),vec3(.225,.090,.034),vec3(.250,.180,.108),vec3(.265,.170,.092),vec3(.125,.056,.030),vec3(.026,.078,.013),vec3(.030,.088,.013),vec3(.062,.145,.020),vec3(.230,.200,.030),vec3(.055,.120,.020),vec3(.034,.092,.015));
const vec3 CB[14]=vec3[14](vec3(.120,.062,.029),vec3(.165,.078,.026),vec3(.028,.018,.013),vec3(.090,.072,.053),vec3(.095,.036,.017),vec3(.135,.086,.046),vec3(.130,.074,.038),vec3(.055,.026,.017),vec3(.015,.048,.009),vec3(.018,.056,.010),vec3(.040,.104,.014),vec3(.075,.115,.018),vec3(.030,.080,.013),vec3(.018,.058,.010));
// e1,e2 margin exponents, drip tip length, secondary vein pairs
const vec4 SH[14]=vec4[14](vec4(.62,.72,.16,10.),vec4(.50,.62,.0,8.),vec4(.55,.60,.10,9.),vec4(.70,.58,.0,8.),vec4(.55,.85,.14,11.),vec4(.60,.66,.10,9.),vec4(.80,.95,.12,14.),vec4(.42,.56,.0,7.),vec4(.60,.75,.17,10.),vec4(.56,.68,.12,9.),vec4(.52,.64,.10,8.),vec4(.60,.72,.16,10.),vec4(1.),vec4(1.));
// damage: tears, fbm holes, insect holes, lace
const vec4 DM[14]=vec4[14](vec4(1.,.0,.10,.0),vec4(.6,.0,.28,.0),vec4(1.,.55,.30,.25),vec4(1.,.25,.12,.45),vec4(2.,.15,.10,.0),vec4(.6,.12,.0,1.),vec4(1.,.0,.06,.0),vec4(1.6,.18,.16,.0),vec4(0.,.0,.02,.0),vec4(0.,.0,.0,.0),vec4(0.,.0,.03,.0),vec4(0.,.0,.10,.0),vec4(0.),vec4(0.));
struct Lf{vec3 c;float a;float h;float r;float t;};
float ln(float d,float w){return smoothstep(w,w*.25,d);}
Lf leafAt(int id, vec2 uv){
  Lf L; float fi=float(id); vec2 q=vec2(uv.x*2.,uv.y*2.-1.); float y=q.y, ay=abs(y), sd_=y>0.?1.:0.; 
  vec3 A=CA[id],B=CB[id];
  float fine=vn2(q*vec2(150.,150.)), mott=fbm2(q*2.3+fi*9.7), mot2=fbm2(q*7.+fi*3.1);
  if(id==12){ // grass blade
    float w=.90*min(1.,.72+uv.x*1.2)*pow(max(0.,1.-uv.x),.55); w*=1.-.5*smoothstep(.04,.0,uv.x);
    float sd=w-ay; float ve=abs(fract(y*9.)-.5)*2.; float v2=abs(fract(y*36.)-.5)*2.; float mid=smoothstep(.10,.02,ay);
    L.c=mix(A,B,mott)*(.8+.35*v2)*mix(1.25,1.,smoothstep(.0,.3,ve)); L.c=mix(L.c,vec3(.13,.17,.06),mid*.6); L.c=mix(L.c,vec3(.26,.19,.07),smoothstep(.62,.95,uv.x+.3*(mot2-.5))*.8);
    L.h=.5+.18*ve+.08*v2-.2*mid; L.a=clamp(.5+sd*50.,0.,1.); L.r=.42; L.t=.8; return L; }
  if(id==13){ // fern frond, pinnate with lobed pinnae
    float N=9.; float len=.95*pow(sin(3.1416*clamp(pow(uv.x,.62)*.93+.05,0.,1.)),.8); 
    float tt=q.x*.5-.10*ay*(1.2-uv.x)-.004; float k=floor(tt*N*2.+sd_*.5), fr=fract(tt*N*2.+sd_*.5)-.5; float xk=(k+.5)/(N*2.);
    len=.95*pow(max(0.,sin(3.1416*clamp(pow(xk,.62)*.93+.05,0.,1.))),.8)*(.94+.12*h21(vec2(k,sd_)));
    float a=ay/max(len,.02); fr+=(h21(vec2(k,sd_+5.))-.5)*.10*a; float lob=.86+.14*sqrt(abs(cos(ay*58.+abs(fr)*2.2+k*2.)))-.10*h21(vec2(k*3.,floor(ay*18.46)+sd_)); float hw=.50*pow(max(0.,1.-a),.52)*mix(.78,1.,smoothstep(.0,.22,a))*lob*smoothstep(.0,.05,ay+.03);
    float sd=(hw-abs(fr))*step(.06,xk)*step(xk,.95)-step(xk,.06)*.2; if(uv.x>.96) sd=-1.; float mid=ln(ay,.028*(1.-uv.x*.7)); float pv=ln(abs(fr),.07)*step(a,.95); float sv=ln(abs(fract(ay*18.46+abs(fr)*.7+k*.6366)-.5)*.5,.08);
    L.c=mix(A,B,mott*.7+.3*h21(vec2(k,sd_+3.)))*(.85+.3*fine); L.c=mix(L.c,vec3(.10,.13,.035),pv*.55+sv*.18); L.c=mix(L.c,vec3(.10,.055,.022),max(mid,0.)*.9); L.c=mix(L.c,vec3(.20,.13,.04),smoothstep(.75,1.,a)*.35*step(.6,h21(vec2(k,sd_+9.))));
    L.a=max(clamp(.5+sd*7.,0.,1.),step(ay,.018*(1.-uv.x*.75))*step(uv.x,.965)); L.h=.5+.25*(1.-abs(fr)*2.)-.22*pv+.12*sv+mid*.5; L.r=.46; L.t=.85; return L; }
  bool green=id>=8; vec4 S=SH[id], D=DM[id];
  float ub=(uv.x-.085)/.90; float um=S.x/(S.x+S.y); float nrm=pow(um,S.x)*pow(1.-um,S.y); 
  float ub1=clamp(ub/(1.-S.z),0.,1.); float w=pow(ub1,S.x)*pow(1.-ub1,S.y)/nrm*.93; float tail=.085*(1.-ub)/max(S.z,.02)*smoothstep(.4,.8,ub); tail=min(tail,.085+.06*(1.-ub)/max(S.z,.02)); if(S.z>.0) w=max(w,min(tail,.12))+.0;
  w*=1.+(green?.03:.10)*(vn2(vec2(q.x*7.+fi*5.,sd_*9.))-.5)+(green?.0:.05)*(vn2(vec2(q.x*31.,sd_*9.+fi))-.5);
  float pet=step(ub,.0)+step(1.,ub); if(ub<=0.||ub>=1.) w=0.;
  float sd=w-ay; 
  // venation
  float bow=(.50*ay+.24*ay*ay*ay)*(1.+.25*(1.-uv.x)); float t=q.x-bow; float wv=.05*(vn2(vec2(t*4.+fi,ay*3.+sd_*7.))-.5); t+=wv; float N=S.w*.5+.25; float tn=t*N+sd_*.42; float k=floor(tn), f=fract(tn)-.5;
  float midw=.034*(1.-uv.x*.80)+.004; float mid=ln(ay,midw), midS=smoothstep(midw*2.4,0.,ay);
  float sec=ln(abs(f)/N*.80,(.0125*(1.-.72*ay/max(w,.05))+.0025))*step(0.,sd); float secS=smoothstep(.16,.0,abs(f));
  vec2 tq=vec2(tn*3.1+.5*vn2(q*9.),ay*13.+sd_*31.+.7*vn2(q*7.+4.)); vec3 v3=voro2(tq*vec2(.75,1.)); float ter=ln(v3.y-v3.x,.13); 
  vec3 v4=voro2(q*vec2(30.,30.)+fi*3.); float qua=ln(v4.y-v4.x,.17); vec3 v5=voro2(q*72.+fi); float qui=ln(v5.y-v5.x,.22);
  float vein=max(mid,max(sec*.9,max(ter*.55,max(qua*.34,qui*.2))));
  // ---- colour
  float br=mott*.75+mot2*.45-.1; L.c=mix(A,B,smoothstep(.25,.75,br)); 
  if(!green){
    float inter=smoothstep(.05,.5,abs(f)); L.c*=mix(1.18,.86,inter*.8);                        // paler along the secondaries
    float mar=smoothstep(.20,.0,sd+.10*(mot2-.5)); L.c=mix(L.c,B*.62,mar*.75);                 // dark brittle margin
    float blot=smoothstep(.60,.70,fbm2(q*3.7+fi*5.+20.)); L.c=mix(L.c,B*.55+vec3(.004),blot*.8);
    float pale=smoothstep(.60,.78,fbm2(q*2.6+fi*7.+40.)); L.c=mix(L.c,A*1.35+vec3(.02,.018,.012),pale*.5);
    vec3 sp=voro2(q*11.+fi*2.7); float sr=.05+.26*pow(fract(sp.z*31.),2.); float spot=smoothstep(sr,sr*.6,sp.x+.08*(vn2(q*40.)-.5))*step(.90-.16*smoothstep(.45,.7,mott),sp.z); L.c=mix(L.c,B*.38,spot*.75); L.c=mix(L.c,A*1.2,smoothstep(sr*1.6,sr*1.05,sp.x)*(1.-spot)*step(.90,sp.z)*.4);
    vec3 s2=voro2(q*42.+fi*7.); L.c*=1.-.45*smoothstep(.24,.08,s2.x)*step(.86,s2.z)*smoothstep(.35,.6,mot2);
    L.c=mix(L.c,mix(A*1.45,vec3(.32,.24,.15),.35),mid*.65+sec*.50); L.c*=1.-ter*.20-qua*.13; L.c*=.80+.40*fine; 
    L.c*=.9+.2*vn2(vec2(q.x*4.,ay*160.));
  } else {
    float inter=smoothstep(.0,.5,abs(f)); L.c*=mix(1.12,.90,inter); L.c=mix(L.c,vec3(.115,.170,.045),mid*.85+sec*.42+ter*.10); L.c*=1.+.10*qua; L.c*=.90+.18*fine; 
    if(id==11){ float yb=smoothstep(.35,.65,mott+.35*(1.-secS)-.15); L.c=mix(vec3(.05,.105,.018)*(.8+.4*fine),L.c,yb); L.c=mix(L.c,vec3(.16,.07,.025),smoothstep(.13,.02,sd+.1*(mot2-.5))); }
    vec3 sp=voro2(q*6.+fi*2.7); float spot=smoothstep(.13,.07,sp.x)*step(.86,sp.z); L.c=mix(L.c,vec3(.10,.050,.018),spot); L.c=mix(L.c,vec3(.13,.10,.03),smoothstep(.02,.0,sd)*.4);
  }
  // ---- relief: blistered between veins, crisp ridges on veins
  float quilt=(1.-smoothstep(0.,.5,abs(f)))*.0; quilt=.5-abs(f); 
  L.h=.45-(green?.30:.16)*quilt*quilt*2. +mid*(green?-.20:.42)+midS*.12+sec*(green?-.10:.20)+ter*(green?-.035:.055)+qua*(green?-.012:.022)+(green?.04:.30)*(mott-.5)+(green?.02:.12)*(mot2-.5)+(green?0.:.02)*(fine-.5);
  L.r=green?.38+.12*mot2+.12*mid:.66+.22*mot2; if(id==2) L.r=.42+.3*mot2;
  L.t=(1.-.75*mid)*(1.-.55*sec)*(1.-.22*ter)*(1.-.10*qua); if(!green) L.t*=.75+.4*mott;
  // ---- damage
  float al=1.;
  for(int i=0;i<3;i++){ float fk=float(i); float on=step(fk+.5,D.x+.9*h21(vec2(fi,fk+3.))*D.x); if(on<.5) continue; float side=h21(vec2(fi+4.,fk))>.5?1.:0.; if(side!=sd_) continue;
     float tk=.45+1.15*h21(vec2(fi*3.1,fk+8.)); float dep=.35+.6*h21(vec2(fi*1.7,fk+5.)); float rel=ay/max(w,.05)-(1.-dep); float wd=max(0.,rel)*(.03+.07*h21(vec2(fi,fk*5.)))+.02*(vn2(q*14.)-.5)*step(.03,rel); if(rel>0.) sd=min(sd,(abs(t-tk)-wd)); }
  if(D.y>0.){ float ho=fbm2(q*2.9+fi*13.); float th=mix(.80,.60,D.y); sd=min(sd,(th-ho)*.45); float ed=smoothstep(.05,.0,th-ho); L.c*=1.-.6*ed; }
  if(D.z>0.){ vec3 hc=voro2(q*4.3+fi*5.3); float hr=.05+.30*pow(fract(hc.z*57.),1.8); float o1=hc.x+.16*(vn2(q*13.)-.5)+.05*(vn2(q*34.)-.5)-hr; if(hc.z>1.-D.z*.85){ sd=min(sd,o1*.23); L.c*=1.-.65*smoothstep(.10,.0,o1); } }
  if(D.w>0.){ float lm=fbm2(q*1.9+fi*3.+7.); float th=mix(.72,.36,D.w); float in_=smoothstep(th,th+.05,lm+.12*(mot2-.5)); float keep=max(max(mid,sec),max(ter*1.0,qua*.95*step(.3,vn2(q*5.+3.)))); if(in_>.5) sd=min(sd,(keep-.42)*.05); L.c=mix(L.c,A*vec3(1.05,1.,.92)*(.75+.35*vein),in_); L.t=mix(L.t,.5,in_); }
  if(id==9||id==10){ // neat semicircular cuts of leafcutters
    // the blade is eaten away along a front made of arcs: every arc is one ant pivoting on her hind legs
    float cd=9.; for(int i=0;i<7;i++){ float k=float(i),j=h21(vec2(k,fi)); vec3 K; if(id==9){ float yk=-.80+.36*k; K=vec3(1.685-.55*smoothstep(-.1,.95,yk),yk,.20+.02*j*step(.5,abs(k-3.))); if(i>4) K=i==5?vec3(.86,-1.02,.23):vec3(.60,.98,.24); } else { float xk=.50+.33*k; K=vec3(xk,-.78+1.02*smoothstep(.55,1.75,xk),.19+.04*j); if(i>4) K=i==5?vec3(1.36,.80,.22):vec3(1.90,.05,.24); }
      float ang=atan(q.y-K.y,q.x-K.x); cd=min(cd,length(q-K.xy)-K.z*(1.+.03*sin(ang*3.+K.x*9.)+.010*sin(ang*17.))); }
    cd=min(cd,id==9?1.685-.55*smoothstep(-.1,.95,y)-q.x:max(y-(-.78+1.02*smoothstep(.55,1.75,q.x)),.52-q.x)); cd=min(cd,id==9?9.:max(1.93-q.x,-.5));
    float inside=step(0.,sd); sd=min(sd,cd); float ed=smoothstep(.050,.008,cd)*inside; L.c=mix(L.c,vec3(.085,.060,.020),ed*.9); L.h-=.12*ed; }
  // petiole
  float pw=.026+.02*smoothstep(.05,.0,uv.x); if(ub<.03) { float ps=pw-ay; if(ps>sd){ sd=ps; L.c=green?vec3(.075,.100,.030):mix(B,A,.4)*.9; L.h=.45+.5*sqrt(max(0.,1.-ay*ay/(pw*pw))); L.t=.15; } sd=min(sd,(uv.x-.004)*2.); }
  L.a=clamp(.5+sd*55.,0.,1.); return L;
}`;

function bakeLeaves(r, q) {
  const w = q >= 2 ? 2048 : q >= 1 ? 1024 : 768, hh = w / TCOL / 2 * TROW, ho = {};
  const head = `${LEAF_BAKE}\nLf at(vec2 u){ vec2 g=u*vec2(${TCOL}.,${TROW}.); ivec2 c=ivec2(floor(g)); vec2 l=(fract(g)-.01)/.98; return leafAt(clamp(c.x+c.y*${TCOL},0,13),l); }`;
  const opt = { wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping, aniso: 8 };
  const C = bake(r, w, hh, `${head}\nvoid main(){Lf L=at(vUv);o=vec4(sqrt(clamp(L.c,0.,1.)),L.a);}`, {}, opt);
  const H = bake(r, w, hh, `${head}\nvoid main(){Lf L=at(vUv);o=vec4(L.h,L.r,L.t,L.a);}`, {}, { ...opt, type: THREE.HalfFloatType, mip: false });
  const N = bake(r, w, hh, `uniform sampler2D uH;void main(){vec2 e=1./vec2(${w}.,${hh}.);vec4 c=texture(uH,vUv);float l=texture(uH,vUv-vec2(e.x,0)).x,r=texture(uH,vUv+vec2(e.x,0)).x,d=texture(uH,vUv-vec2(0,e.y)).x,u=texture(uH,vUv+vec2(0,e.y)).x;
    vec2 n=-vec2(r-l,u-d)*float(${w})/2048.*3.6;n/=sqrt(1.+dot(n,n));o=vec4(n*.5+.5,c.z,c.y);}`, { uH: { value: H.texture } }, opt);
  H.dispose(); return [C, N];
}

/** duff: the crumbled layer between the leaves — hundreds of real pieces of the leaf atlas, crumbs, rootlets, each with its own height and shadow. Tiles (8.9 cm). */
const DUFF_BAKE = /* glsl */`
uniform sampler2D uLA;
float vpr(vec2 p,float P){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h21(mod(i,P)),h21(mod(i+vec2(1,0),P)),f.x),mix(h21(mod(i+vec2(0,1),P)),h21(mod(i+vec2(1,1),P)),f.x),f.y);}
vec4 leafTx(float t,vec2 l,float lod){ l=clamp(l,0.,1.)*.96+.02; return textureLod(uLA,(vec2(mod(t,${TCOL}.),floor(t/${TCOL}.))+l)/vec2(${TCOL}.,${TROW}.),lod); }
vec4 duff(vec2 u){
  float n=vpr(u*7.,7.)*.45+vpr(u*19.,19.)*.3+vpr(u*61.,61.)*.25; vec3 c=vec3(.034,.0205,.0125)*(.5+.9*n); float hh=.02+.16*n;
  // crumbs of humus and frass
  for(int k=0;k<2;k++){ float P=k==0?46.:96.; vec2 p=u*P+float(k)*2.7; vec2 i=floor(p); float best=9.,id=0.; for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec2 g=i+vec2(x,y);vec2 w=mod(g,P)+float(k)*7.;vec2 o=h22(w+.5);float d=length(p-g-o)+.35*(vpr(u*220.,220.)-.5);if(d<best){best=d;id=h21(w+3.);}}
    float cr=sqrt(max(0.,1.-best*best*(k==0?3.6:3.)))*step(.30,id); float hc=hh+cr*(k==0?.14:.06); c=mix(c,mix(vec3(.040,.022,.012),vec3(.105,.056,.027),id*id),cr*.7); c*=mix(.62,1.,smoothstep(.0,.35,cr+.25*step(id,.30))); hh=hc; }
  // pieces of leaf, oldest and most decayed first
  for(int k=0;k<8;k++){ float fk=float(k); float P=k<2?4.:k<4?6.:k<6?11.:19.; vec2 pp=u*P+fk*3.7; vec2 ii=floor(pp); 
    for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){ vec2 g=ii+vec2(x,y); vec2 w=mod(g,P)+fk*31.; if(h21(w+1.7)<(k<2?.10:k<4?.38:.45)) continue; vec2 o=h22(w+.5), d0=pp-g-o; float a=h21(w+5.)*6.2832; mat2 M=mat2(cos(a),-sin(a),sin(a),cos(a)); vec2 d=M*d0, ds=M*(d0+vec2(-.54,.84)*(k<4?.085:.13));
      float id=h21(w+9.), t=floor(h21(w+7.)*7.99); if(k<2) t=id<.5?2.:id<.75?7.:4.; if(t>4.5&&t<5.5&&k>3) t=0.; float L=(k<4?1.10:1.0)*(1.+.5*h21(w+2.)); bool bit=k>1&&(k>3||h21(w+15.)<.45);
      vec2 l,ls; float m=1.,ms=1.; float cx=(h21(w+12.)-.5), cy=(h21(w+13.)-.5);
      if(bit){ // a torn piece: a window into the blade with an irregular outline
        float zoom=k<4?.55:k<6?.34:.22; vec2 c0=vec2(.30+.42*h21(w+3.),.5+.34*(h21(w+4.)-.5)); l=c0+d*vec2(zoom,zoom*2.)/1.2; ls=c0+ds*vec2(zoom,zoom*2.)/1.2; vec2 q=d/vec2(.52+.2*id,.24+.24*h21(w+14.)), qs=ds/vec2(.52+.2*id,.24+.24*h21(w+14.)); float an=atan(q.y,q.x); float ed=1.+.10*sin(an*3.+id*40.)+.06*sin(an*5.+id*71.)+.42*(vpr(u*P*4.+id*9.,P*4.)-.5)+.12*(vpr(u*P*23.,P*23.)-.5); m=smoothstep(ed,ed-.05,length(q)); ms=smoothstep(ed+.25,ed-.25,length(qs)); if(abs(l.y-.5)>.5||abs(l.x-.5)>.5) m=0.; }
      else { l=d/vec2(L,L*.5)+.5; ls=ds/vec2(L,L*.5)+.5; float hw=.06*sin(l.x*9.+id*20.); l.y+=hw; if(abs(l.x-.5)>.5||abs(l.y-.5)>.5) m=0.; if(abs(ls.x-.5)>.5||abs(ls.y-.5)>.5) ms=0.; }
      float hb=.14+.075*fk+.10*(id-.5)+ (d.y*d.y*cy*2.2+d.x*d.x*cx*.9+d.x*(h21(w+16.)-.5)*.22+d.y*(h21(w+17.)-.5)*.30)*(k<4?.9:1.2);
      float sha=leafTx(t,ls,3.).a*ms*smoothstep(-.02,.10,hb-hh); c*=1.-.58*sha;
      if(m<=0.) continue; vec4 tx=leafTx(t,l,0.); float al=smoothstep(.35,.65,tx.a)*m; if(al<.02||hb<hh-.06) continue; 
      vec3 fc=tx.rgb*tx.rgb*(t>2.5&&t<3.5?vec3(1.15,.98,.80):vec3(1.)); fc=mix(vec3(dot(fc,vec3(.4,.45,.15)))*vec3(1.14,1.,.84),fc,.80); float age=1.-fk/8.; fc*=mix(1.05,.42,age)*(.62+.65*h21(w+19.)); fc=mix(fc,vec3(.030,.018,.011),(.30+.45*age)*smoothstep(.40,.70,vpr(u*P*3.+9.,P*3.)));
      fc*=.86+.28*vpr(u*180.,180.); fc*=mix(.55,1.,smoothstep(0.,.9,m)*smoothstep(.40,.95,tx.a)); c=mix(c,fc,al); hh=mix(hh,max(hh+.02,hb),al); } }
  // rootlets and fibres
  for(int k=0;k<3;k++){ float P=7.+float(k)*4.; vec2 pp=u*P+float(k)*5.1; vec2 ii=floor(pp); for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){ vec2 g=ii+vec2(x,y); vec2 w=mod(g,P)+float(k)*17.+90.; if(h21(w)<.74) continue; vec2 o=h22(w+.5); vec2 d=pp-g-o; float a=h21(w+5.)*6.283; d=mat2(cos(a),-sin(a),sin(a),cos(a))*d; float cv=(h21(w+6.)-.5)*.8; d.y+=cv*d.x*d.x+.05*(vpr(u*P*3.,P*3.)-.5); float th=.007+.016*pow(h21(w+8.),3.); float r=abs(d.y)/th; float en=smoothstep(.62,.50,abs(d.x)); if(r<1.&&en>.5){ float s=sqrt(1.-r*r); c=mix(vec3(.050,.028,.015),vec3(.135,.080,.042),h21(w+4.))*(.35+.75*s); hh+=.05*s; } else if(r<4.) c*=mix(1.,.70,en*smoothstep(4.,1.,r)); } }
  return vec4(c,hh);
}`;
function bakeDuff(r, q, leafC) {
  const N = q >= 2 ? 1024 : 512;
  const S = bake(r, N, N, `${DUFF_BAKE}\nvoid main(){o=duff(vUv);}`, { uLA: { value: leafC.texture } }, { type: THREE.HalfFloatType, mip: true });
  const C = bake(r, N, N, `uniform sampler2D uH;void main(){vec4 d=texture(uH,vUv);o=vec4(sqrt(clamp(d.rgb,0.,1.)),clamp(d.a,0.,1.));}`, { uH: { value: S.texture } }, { aniso: 8 });
  const M = bake(r, N, N, `uniform sampler2D uH;void main(){float e=1./${N}.;float c=texture(uH,vUv).a,l=texture(uH,vUv-vec2(e,0)).a,r=texture(uH,vUv+vec2(e,0)).a,d=texture(uH,vUv-vec2(0,e)).a,u=texture(uH,vUv+vec2(0,e)).a;vec2 n=-vec2(r-l,u-d)*${(N / 1024 * 9).toFixed(2)};n/=sqrt(1.+dot(n,n));
    float av=textureLod(uH,vUv,${q >= 2 ? '4.5' : '3.5'}).a,a2=textureLod(uH,vUv,${q >= 2 ? '3.' : '2.'}).a;o=vec4(n*.5+.5,clamp(.66+(c-av)*1.5+(c-a2)*1.2,0.,1.),clamp(c,0.,1.));}`, { uH: { value: S.texture } }, { aniso: 8 });
  S.dispose(); return [C, M];
}
/** bark: u around, v along the grain. Tiles. */
function bakeBark(r, q) {
  const N = q >= 2 ? 1024 : 512;
  const src = `float vpr(vec2 p,vec2 P){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h21(mod(i,P)),h21(mod(i+vec2(1,0),P)),f.x),mix(h21(mod(i+vec2(0,1),P)),h21(mod(i+vec2(1,1),P)),f.x),f.y);}
  vec3 wpr(vec2 p,vec2 P){vec2 i=floor(p),f=fract(p);float a=9.,b=9.,id=0.;for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec2 g=vec2(x,y),c=mod(i+g,P);vec2 r=g+h22(c+.5)-f;float d=dot(r,r);if(d<a){b=a;a=d;id=h21(c+7.7);}else if(d<b)b=d;}return vec3(sqrt(a),sqrt(b),id);}
  vec4 bark(vec2 u){ vec2 w=u+.030*vec2(vpr(u*vec2(6.,3.),vec2(6.,3.))-.5,0.)+.010*vec2(vpr(u*vec2(24.,12.),vec2(24.,12.))-.5,vpr(u*vec2(12.,24.)+3.,vec2(12.,24.))-.5);
    vec3 A=wpr(w*vec2(9.,4.),vec2(9.,4.)),B=wpr(w*vec2(26.,10.),vec2(26.,10.)); float plate=smoothstep(.0,.28,A.y-A.x), cr=smoothstep(.0,.25,B.y-B.x);
    float fb=vpr(u*vec2(90.,14.),vec2(90.,14.))*.6+vpr(u*vec2(200.,40.),vec2(200.,40.))*.4; float n=vpr(u*5.,vec2(5.))*.5+vpr(u*12.,vec2(12.))*.3+vpr(u*40.,vec2(40.))*.2;
    float h=.12+.52*plate*(.6+.5*A.z)+.18*cr+.12*fb+.12*(n-.5); vec3 c=mix(vec3(.030,.020,.013),mix(vec3(.105,.070,.043),vec3(.165,.120,.080),A.z),plate*.8+.2*cr); c*=.62+.5*fb+.35*(n-.5);
    // crustose lichen + algae film
    float li=smoothstep(.60,.66,vpr(u*7.+9.,vec2(7.))*.6+vpr(u*23.,vec2(23.))*.4); c=mix(c,vec3(.24,.27,.20)*(.7+.5*fb),li*.75*plate); h+=.05*li; float al=smoothstep(.45,.70,vpr(u*4.+2.,vec2(4.))); c=mix(c,vec3(.050,.075,.024)*(.6+.8*fb),al*.55);
    return vec4(c,h); }`;
  const C = bake(r, N, N, `${src}\nvoid main(){vec4 d=bark(vUv);o=vec4(sqrt(clamp(d.rgb,0.,1.)),clamp(d.a,0.,1.));}`);
  const M = bake(r, N, N, `uniform sampler2D uH;void main(){float e=1./${N}.;float l=texture(uH,vUv-vec2(e,0)).a,r=texture(uH,vUv+vec2(e,0)).a,d=texture(uH,vUv-vec2(0,e)).a,u=texture(uH,vUv+vec2(0,e)).a;vec2 n=-vec2(r-l,u-d)*${(N / 1024 * 6).toFixed(2)};n/=sqrt(1.+dot(n,n));o=vec4(n*.5+.5,texture(uH,vUv).a,1.);}`, { uH: { value: C.texture } });
  return [C, M];
}
/** canopy gobo: overlapping blurred images of the sun */
function bakeDapple(r) {
  return bake(r, 256, 256, `void main(){ float s=0.; for(int k=0;k<4;k++){ float P=k==0?3.:k==1?5.:k==2?8.:13.; vec2 p=vUv*P+float(k)*2.3; vec2 i=floor(p); float acc=0.; for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){ vec2 g=i+vec2(x,y),c=mod(g,P)+float(k)*13.; float pr=h21(c+2.); if(pr<.45)continue; vec2 oo=h22(c+.5); float rr=.24+.30*h21(c+5.); acc+=smoothstep(rr,rr*.30,length(p-g-oo))*(.5+.6*h21(c+8.)); } s+=acc*(k==0?.60:k==1?.55:k==2?.38:.22); }
    float big=vn2(vUv*3.); s*=.75+.5*big; o=vec4(vec3(clamp(s,0.,1.)),1.); }`, {}, { type: THREE.UnsignedByteType });
}
/** 360° forest: painted sharp in HDR, then blurred with a disc aperture (so highlights become real bokeh). u azimuth, v elevation (el = -10° + 100° v^1.5) */
const PAN_EL = v => (-10 + 100 * Math.pow(v, 1.5)) * Math.PI / 180;
function bakePano(r, q) {
  const W = q >= 2 ? 4096 : q >= 1 ? 2048 : 1024, H = W / 4, wrap = { wrapS: THREE.RepeatWrapping, wrapT: THREE.ClampToEdgeWrapping, aniso: 4 };
  const S = bake(r, W, H, `
  float fb3(vec3 p){return fbm3(p);}
  // one generation of big out-of-focus leaves on an az/el lattice of N columns
  void leaves(inout vec3 col, vec2 ae, float N, float seed, float soft, vec3 lo, vec3 hi, float amt, vec3 d, float hz){
    vec2 p=ae*N; vec2 i=floor(p);
    for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){ vec2 g=i+vec2(x,y); vec2 c=vec2(mod(g.x,N),g.y+50.)+seed*17.; float pr=h21(c); if(pr>amt) continue; vec2 o=h22(c+.5); vec2 q=p-g-o; 
      float a=(h21(c+3.)-.5)*2.6+1.57*step(.6,h21(c+8.)); q=mat2(cos(a),-sin(a),sin(a),cos(a))*q; float L=.36+.33*h21(c+4.), w=L*(.26+.22*h21(c+5.)); q.y+=.35*q.x*q.x*(h21(c+6.)-.5); 
      float r=length(vec2(q.x/L,q.y/(w*(1.05-.35*q.x/L)))); float m=smoothstep(1.+soft,1.-soft,r); float lit_=pow(h21(c+7.),2.2); vec3 k=mix(lo,hi,lit_); k*=.80+.40*smoothstep(-w,w,q.y)+.25*smoothstep(.05,.0,abs(q.y))*lit_; k=mix(k,vec3(.30,.40,.13),hz); col=mix(col,k,m*.92); } }
  void trunks(inout vec3 col, float az, float el, float N, float seed, float soft, vec3 dark, vec3 litc, float hz){
    float p=az*N; float i=floor(p); for(int x=-1;x<=1;x++){ float g=i+float(x); float c=mod(g,N)+seed*31.; if(h11(c+.3)<.40) continue; float o=.2+.6*h11(c+1.7); float w=.05+.17*pow(h11(c+2.9),1.7); float lean=(h11(c+4.1)-.5)*1.4; float flare=1.+1.1*exp(-max(el,0.)*N*2.2); 
      float x_=(p-g-o-lean*el*N*.35-.10*sin(el*N*2.+c))/(w*flare); float e=min(.95,soft/(w*flare)); float m=smoothstep(1.+e,1.-e,abs(x_)); vec3 k=mix(litc,dark,smoothstep(-.9,.5,x_)); k*=.75+.5*vn2(vec2(x_*3.,el*N*6.+c)); k=mix(k,vec3(.27,.36,.12),hz); col=mix(col,k,m); } }
  // pinpoint gaps in the canopy and glints on wet leaves; the lens blur turns them into discs
  void gaps(inout vec3 col, vec2 ae, float N, float seed, float dens, float amp){
    vec2 p=ae*N; vec2 i=floor(p); for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){ vec2 g=i+vec2(x,y); vec2 c=vec2(mod(g.x,N),g.y+50.)+seed*23.; if(h21(c)>dens) continue; vec2 o=h22(c+.5); float r=.055+.06*h21(c+2.); vec2 q=p-g-o; q.x*=1.+.8*h21(c+3.); float m=smoothstep(1.,.6,length(q)/r); vec3 k=mix(vec3(1.05,1.0,.52),vec3(.85,1.05,.72),h21(c+4.)); k=mix(k,vec3(.50,.78,.14),step(.5,h21(c+9.))); col+=k*m*amp*(.04+.96*pow(h21(c+6.),3.2)); } }
  void main(){
    float az=vUv.x, el=(-10.+100.*pow(vUv.y,1.5))/360.; float eld=el*360.; float A=az*6.28318; vec3 d=vec3(cos(A)*cos(el*6.283),sin(el*6.283),sin(A)*cos(el*6.283)); vec2 ae=vec2(az,el);
    float n1=fb3(d*2.2+3.), n2=fb3(d*5.+11.), n3=fb3(d*11.+5.), n0=fb3(d*1.1+31.);
    // deep shade between the trunks, opening here and there into sunlit clearings
    float clear=smoothstep(.44,.62,n0*.6+n1*.4);
    vec3 col=mix(vec3(.010,.016,.006),mix(vec3(.028,.046,.014),vec3(.150,.200,.062),clear),smoothstep(-2.,9.,eld+9.*(n1-.5)));
    col=mix(col,vec3(.040,.070,.016),smoothstep(18.,44.,eld+26.*(n1-.5)));
    float gapm=smoothstep(.52,.74,n1*.45+n2*.45+n0*.10+.03); col=mix(col,vec3(1.45,1.42,.70),gapm*(.25+.75*clear)*smoothstep(3.,14.,eld)); col*=.50+1.0*n2;
    trunks(col,az,el,34.,1.,.10,vec3(.030,.040,.018),vec3(.085,.100,.042),.18);
    leaves(col,ae+.004*vec2(n2,n3),46.,2.,.30,vec3(.016,.034,.007),vec3(.26,.36,.060),.62*smoothstep(-3.,6.,eld),d,.08+.10*clear);
    gaps(col,ae,90.,1.,.42*smoothstep(.42,.60,n2)*smoothstep(3.,10.,eld),60.);
    trunks(col,az,el,17.,5.,.055,vec3(.014,.015,.008),vec3(.075,.068,.030),.04);
    leaves(col,ae+.006*vec2(n3,n2),27.,7.,.24,vec3(.009,.022,.004),vec3(.24,.36,.042),.46,d,.03);
    gaps(col,ae,60.,3.,.30*smoothstep(.45,.62,n1)*smoothstep(5.,14.,eld),95.);
    leaves(col,ae+.01*vec2(n2,n1),13.,11.,.20,vec3(.005,.013,.003),vec3(.085,.150,.016),.40*smoothstep(4.,14.,eld)+.22*smoothstep(6.,-2.,eld),d,.0);
    // floor
    col=mix(vec3(.022,.019,.009)*(.5+1.1*n3)+vec3(.075,.062,.022)*smoothstep(.54,.66,n2),col,smoothstep(-2.5,2.8,eld+3.*(n3-.5)));
    o=vec4(col,1.); }`, {}, { ...wrap, type: THREE.HalfFloatType });
  const P = bake(r, W, H, `uniform sampler2D uS; void main(){ float el=-10.+100.*pow(vUv.y,1.5); vec3 s=vec3(0.); float w=0.; float ce=max(.25,cos(radians(el))); for(int i=0;i<52;i++){ float f=(float(i)+.5)/52., rr=sqrt(f), a=float(i)*2.399963; vec2 d=vec2(cos(a),sin(a))*rr*.80; float k=.80+.45*smoothstep(.55,1.,rr); float e2=max(el+d.y,-9.99); s+=k*min(textureLod(uS,vec2(vUv.x+d.x/360./ce,pow((e2+10.)*.01,.66667)),${q >= 1 ? '1.3' : '1.'}).rgb,vec3(60.)); w+=k; } o=vec4(sqrt(clamp(s/w,0.,4.)/4.),1.); }`, { uS: { value: S.texture } }, wrap);
  S.dispose(); return P;
}

/* =====================================================================================
   DAPPLED LIGHT (shared)
   ===================================================================================== */
/** DAPPLE.uniforms + DAPPLE.glsl → float dappleAt(vec3 worldPos): multiplier for the key light, 1 below ground. addDapple(mat) wires it into any lit() material. */
export const DAPPLE = {
  uniforms: { uDapT: { value: null }, uDapK: { value: 1 } },
  glsl: /* glsl */`uniform sampler2D uDapT; uniform float uDapK;
  float dappleAt(vec3 p){ vec2 q=(p.xz+p.y*vec2(.677,-1.065))*.0245; vec2 w=vec2(sin(uTime*.21)+.5*sin(uTime*.53+1.),cos(uTime*.17)+.5*sin(uTime*.41))*.010; float a=texture2D(uDapT,q+w).r, b=texture2D(uDapT,q*1.83+vec2(.37,.11)-w*1.7).r; float s=smoothstep(.10,.62,a*.72+b*.42+.17*smoothstep(4.5,1.,abs(p.z+1.4))); return mix(1.,.10+1.12*s,uDapK*smoothstep(-1.4,-.1,p.y)); }`,
};
/** aerial haze that melts into the blurred backdrop behind the fragment instead of a flat colour */
const HAZE_P = /* glsl */`uniform sampler2D uPano; vec3 backdrop(vec3 d,float lod){ vec3 o=cameraPosition; float b=dot(o,d),c=dot(o,o)-6241.; vec3 h=o+d*(-b+sqrt(max(0.,b*b-c))); float el=degrees(asin(clamp(h.y/75.05,-1.,1.))); vec3 t=textureLod(uPano,vec2(atan(h.z,h.x)*.1591549,pow(clamp((el+10.)*.01,0.,1.),.66667)),lod).rgb; return t*t*4.; }
`;
const HAZE_E = /* glsl */`{ vec3 rd=vW-cameraPosition; float dist=length(rd); float hd=mix(max(0.,-vW.z-7.),max(0.,dist-10.),uPov); float hz=.62*(1.-exp(-hd*.0150)); outgoingLight=mix(outgoingLight,backdrop(rd/dist,uPanoLod)*1.05+vec3(.010,.014,.005),hz); }`;
const uPxW = { value: 0.0006 };   // width of one pixel at 1 cm distance (set in update)
const uHz = { uPano: { value: null }, uPanoLod: { value: 5 } };
const DEEP = 'gAO*=mix(1.,mix(.34,.62,uPov),smoothstep(-8.,-26.,vW.z));';
/** lit() + dapple + backdrop haze: the material wrapper of everything in this file */
function sLit(mat, o) {
  addDapple(lit(mat, { ...o, noHaze: true, uniforms: { ...o.uniforms, ...uHz }, fragPars: 'uniform float uPanoLod;' + HAZE_P + (o.fragPars || ''), light: (o.light || '') + DEEP, end: (o.end || '') + HAZE_E }));
  const prev = mat.onBeforeCompile; mat.onBeforeCompile = (sh, r) => { prev.call(mat, sh, r); sh.fragmentShader = sh.fragmentShader.replace('dappleAt(vW)*', 'dappleAt(vW)*mix(1.,mix(.40,.70,uPov),smoothstep(-9.,-26.,vW.z))*'); }; return mat;
}
/** call right after lit() (before the first render) */
export function addDapple(mat) {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    prev.call(mat, sh, r); Object.assign(sh.uniforms, DAPPLE.uniforms);
    sh.fragmentShader = sh.fragmentShader.replace('float gAO=1.', `${DAPPLE.glsl}\nfloat gAO=1.`).replace('directLight.color *= mix(uKeyUnder', 'directLight.color *= dappleAt(vW)*mix(uKeyUnder');
  };
  return mat;
}

/* =====================================================================================
   GROUND MAP: height, pile height, trail distance
   ===================================================================================== */
const GM = { x0: -80, z0: -80, h: 0.25, nx: 640, nz: 640 };
let gH0, gPile, gTr;
const gmi = (x, z) => { const i = clamp(Math.round((x - GM.x0) / GM.h), 0, GM.nx - 1) | 0, k = clamp(Math.round((z - GM.z0) / GM.h), 0, GM.nz - 1) | 0; return i + k * GM.nx; };
function makeTrail() {
  const c = new THREE.CatmullRomCurve3([[-2.05, -0.82], [-0.6, -1.0], [1.6, -1.45], [4.2, -1.72], [7.5, -1.62], [11, -2.0], [14.5, -2.75], [17.6, -3.75], [20.4, -3.95], [23.2, -3.35], [26.2, -2.95], [28.9, -3.25]].map(([x, z]) => V3(x, 0, z)), false, 'centripetal');
  const n = Math.round(c.getLength() / 0.5), pts = c.getSpacedPoints(n);
  pts.forEach((p, i) => { const w = Math.min(1, i / 8, (n - i) / 6); p.z += w * (0.16 * noise3(p.x * 0.9, 3.3, 1) + 0.06 * noise3(p.x * 2.7, 8.3, 1)); p.y = groundH(p.x, p.z); });
  return pts;
}
function buildGroundMap(trail) {
  const n = GM.nx * GM.nz; gH0 = new Float32Array(n); gPile = new Float32Array(n); gTr = new Float32Array(n).fill(99);
  for (let k = 0; k < GM.nz; k++) for (let i = 0; i < GM.nx; i++) { const x = GM.x0 + i * GM.h, z = GM.z0 + k * GM.h, a = i + k * GM.nx; gPile[a] = gH0[a] = groundH(x, z); }
  for (let s = 0; s < trail.length - 1; s++) { const A = trail[s], B = trail[s + 1], R = 6, dx = B.x - A.x, dz = B.z - A.z, L2 = dx * dx + dz * dz;
    for (let z = Math.min(A.z, B.z) - R; z < Math.max(A.z, B.z) + R; z += GM.h) for (let x = Math.min(A.x, B.x) - R; x < Math.max(A.x, B.x) + R; x += GM.h) { const a = gmi(x, z), X = GM.x0 + (a % GM.nx) * GM.h, Z = GM.z0 + ((a / GM.nx) | 0) * GM.h, t = clamp(((X - A.x) * dx + (Z - A.z) * dz) / L2); gTr[a] = Math.min(gTr[a], Math.hypot(X - A.x - dx * t, Z - A.z - dz * t)); } }
}
const pileAt = (x, z) => gPile[gmi(x, z)], trailD = (x, z) => gTr[gmi(x, z)];
const entD = (x, z, i) => Math.hypot(x - ENTRANCES[i].x, z - ENTRANCES[i].z);
/** true if something may lie here. m = margin for its size */
const lane = (x, z) => z > 0 && z < 3.3 && x > 3.2 && x < 14.6;   // the film's opening shot travels here, a few mm above the ground
const isClear = (x, z, m = 0) => !lane(x, z) && trailD(x, z) > 1.42 + m && entD(x, z, 0) > 4.5 + m && entD(x, z, 1) > 2.7 + m;
function groundTexture() {
  const { nx, nz } = GM, n = nx * nz, tmp = new Float32Array(n), b = new Float32Array(gPile);
  for (let pass = 0; pass < 2; pass++) { for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) { let s = 0; for (let d = -2; d <= 2; d++) s += b[clamp(i + d, 0, nx - 1) + k * nx]; tmp[i + k * nx] = s / 5; } for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) { let s = 0; for (let d = -2; d <= 2; d++) s += tmp[i + clamp(k + d, 0, nz - 1) * nx]; b[i + k * nx] = s / 5; } }
  const F = THREE.DataUtils.toHalfFloat, a = new Uint16Array(n * 4);
  for (let i = 0; i < n; i++) { a[i * 4] = F(gH0[i]); a[i * 4 + 1] = F(b[i]); a[i * 4 + 2] = F(Math.min(gTr[i], 9)); a[i * 4 + 3] = F(1); }
  const t = new THREE.DataTexture(a, nx, nz, THREE.RGBAFormat, THREE.HalfFloatType); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t;
}
const GMAP = /* glsl */`uniform sampler2D uGM; vec4 gmap(vec2 xz){ return texture2D(uGM,((xz-vec2(${GM.x0}.,${GM.z0}.))/${GM.h}+.5)/vec2(${GM.nx}.,${GM.nz}.)); }
float pileAO(vec3 p){ return smoothstep(-.75,.12,p.y-gmap(p.xz).g); }
`;
const WIND = /* glsl */`vec3 wind(float ph,float a){ float t=uTime; float g=.55+.45*sin(t*.33+ph*.6)+.25*sin(t*.83+ph*1.9); return a*g*vec3(sin(t*1.05+ph)+.35*sin(t*2.4+ph*1.7),-.12*sin(t*1.05+ph),.6*sin(t*.87+ph*1.3)+.2*sin(t*2.9+ph)); }
`;

/* =====================================================================================
   LEAVES — one curved sheet, thousands of poses
   ===================================================================================== */
/** local leaf surface: u 0..1 along, v -1..1 across. kind 0 = lying (origin mid-leaf), 1 = attached at u=0 */
function leafLocal(u, v, o, out) {
  const x = u - (o.live ? 0 : 0.5), kl = Math.abs(o.kl) < 1e-3 ? 1e-3 : o.kl, ph = kl * x, hw = o.L * o.asp * 0.5, kc = (Math.abs(o.kc) < 1e-3 ? 1e-3 : o.kc) * (0.65 + 0.7 * Math.sin(3.0 * u + o.seed) * 0.35 + 0.35 * u), av = Math.abs(v);
  let a = hw * Math.sin(kc * v) / kc, b = hw * (1 - Math.cos(kc * v)) / kc;
  b += o.L * o.cr * (0.5 * Math.sin(u * 9 + o.seed) * av * Math.sqrt(av) + 0.28 * Math.sin(u * 17 + o.seed * 2 + v * 3) * v * v + 0.2 * Math.sin(v * 4 + u * 6 + o.seed * 3));
  const tw = o.tw * x, c = Math.cos(tw), s = Math.sin(tw), a2 = a * c - b * s, b2 = a * s + b * c;
  return out.set(o.L * Math.sin(ph) / kl - Math.sin(ph) * b2, o.L * (1 - Math.cos(ph)) / kl + Math.cos(ph) * b2, a2);
}
const LEAF_VPARS = /* glsl */`
#ifdef SOFT
#define UC1 9.
#define UC0 -9.
#define VC 9.
#else
#define UC1 1.
#define UC0 0.
#define VC 1.
#endif
uniform float uPxW; attribute vec4 iPos,iQuat,iA,iB,iC; attribute vec2 iD; varying vec3 vT,vB; varying vec2 vL; varying vec4 vI; varying vec4 vI2; ${GMAP}${WIND}
vec3 qrot(vec4 q,vec3 v){return v+2.*cross(q.xyz,cross(q.xyz,v)+q.w*v);}
vec3 leafP(float u,float v){ float L=iPos.w,x=u-(iD.x<0.?.5:0.); float kl=abs(iA.w)<1e-3?1e-3:iA.w; float ph=kl*x,hw=L*iA.y*.5; if(abs(iA.x-12.)<.5) hw*=pow(max(0.,1.-u),.55)*min(1.,.45+u*5.);  float kc=(abs(iA.z)<1e-3?1e-3:iA.z)*(.65+.245*sin(3.*u+iB.z)+.35*u); float av=abs(v);
  float a=hw*sin(kc*v)/kc,b=hw*(1.-cos(kc*v))/kc; b+=L*iB.y*(.5*sin(u*9.+iB.z)*av*sqrt(av)+.28*sin(u*17.+iB.z*2.+v*3.)*v*v+.2*sin(v*4.+u*6.+iB.z*3.));
  float tw=iB.x*x,c=cos(tw),s=sin(tw); vec2 r=vec2(a*c-b*s,a*s+b*c);
  vec3 p=vec3(L*sin(ph)/kl-sin(ph)*r.y,L*(1.-cos(ph))/kl+cos(ph)*r.y,r.x); p=qrot(iQuat,p)+iPos.xyz;
  if(iD.x>=0.){ vec3 w=wind(iD.y,iD.x); p+=w; float fl=L*iD.x*.35*u*u; p.y+=fl*sin(uTime*1.7+iB.z*5.+iD.y); p+=w*u*.6; if(uCut<1.){ float lm=mix(-.07,.95,smoothstep(.9,2.6,p.y)),k=p.z-lm+.4; if(k>0.) p.z=lm-.4*exp(-k/.4); } }
  else { float g=gmap(p.xz).r+.025+.03*iB.w; p.y=p.y<g+.3? g+max(.0,.3*pow(clamp((p.y-g+.3)/.6,0.,1.),2.)*2.): p.y; }
  return p; }
`;
const LEAF_VN = /* glsl */`{ float u=position.x,v=position.y; float e=.03; vec3 du=leafP(min(u+e,UC1),v)-leafP(max(u-e,UC0),v), dv=leafP(u,min(v+e*2.,VC))-leafP(u,max(v-e*2.,-VC)); vT=normalize(du); vB=normalize(dv); objectNormal=normalize(cross(dv,du)); }`;
const LEAF_V = /* glsl */`transformed=leafP(position.x,position.y);
#ifndef NOWIDE
 if(abs(iA.x-12.)<.5&&abs(position.y)>.01){ vec3 c_=leafP(position.x,0.),e_=c_-cameraPosition; float m_=.80*uPxW*length(e_)*abs(position.y); vec3 s_=normalize(cross(vT,e_)+vec3(1e-5)); float k_=dot(transformed-c_,s_); transformed+=s_*(sign(position.y)*max(m_,abs(k_))-k_); }
#endif
 vL=vec2(position.x,position.y*.5+.5); vI=iC; vI2=vec4(iA.x,iB.z,iD.x<0.?0.:1.,iB.w);`;
const LEAF_UV = /* glsl */`vec2 leafUV(){ float t=floor(vI2.x+.5); vec2 c=vec2(mod(t,${TCOL}.),floor(t/${TCOL}.)); if(abs(t-12.)<.5) return (c+vec2(.12+vL.x*.80,.5+(vL.y-.5)*.60))/vec2(${TCOL}.,${TROW}.); return (c+vL*.98+.01)/vec2(${TCOL}.,${TROW}.); }`;

function leafGeo(nu, nv, soft) {   // soft: the sheet is a little larger than the leaf, room for a blurred outline
  const p = [], ix = [], e = soft ? 0.12 : 0, w = soft ? 1.3 : 1;
  for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) p.push(i / nu * (1 + 2 * e) - e, (j / nv * 2 - 1) * w, 0);
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) { const a = i * (nv + 1) + j, b = a + nv + 1; ix.push(a, a + 1, b, a + 1, b + 1, b); }
  const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(p), 3)); g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(p.length).fill(0).map((_, i) => i % 3 === 1 ? 1 : 0), 3)); g.setIndex(ix); return g;
}
function leafMesh(list, nu, nv, mat, depth, soft = false) {
  const g = leafGeo(nu, nv, soft), n = list.length, P = new Float32Array(n * 4), Q = new Float32Array(n * 4), A = new Float32Array(n * 4), B = new Float32Array(n * 4), C = new Float32Array(n * 4), D = new Float32Array(n * 2);
  list.forEach((o, i) => { P.set([o.p.x, o.p.y, o.p.z, o.L], i * 4); Q.set([o.q.x, o.q.y, o.q.z, o.q.w], i * 4); A.set([o.tile, o.asp, o.kc, o.kl], i * 4); B.set([o.tw, o.cr, o.seed, o.dirt ?? 0], i * 4); C.set([...o.tint, o.wet ?? 0], i * 4); D.set([o.live ? o.amp : -1, o.phase ?? 0], i * 2); });
  const add = (k, a, s) => g.setAttribute(k, new THREE.InstancedBufferAttribute(a, s)); add('iPos', P, 4); add('iQuat', Q, 4); add('iA', A, 4); add('iB', B, 4); add('iC', C, 4); add('iD', D, 2);
  g.instanceCount = n; const m = new THREE.Mesh(g, mat); m.customDepthMaterial = depth; m.frustumCulled = false; m.castShadow = m.receiveShadow = true; return m;
}

/* =====================================================================================
   TUBES & small solid props (vertex coloured)
   ===================================================================================== */
class Solid {     // growing buffers: position normal color(rgb) uv aS(amp,phase) aM(rough,transl)
  constructor() { this.p = []; this.n = []; this.c = []; this.uv = []; this.s = []; this.m = []; this.ix = []; }
  get count() { return this.p.length / 3; }
  vert(p, n, c, u, v, amp = 0, ph = 0, ro = 0.6, tr = 0) { this.p.push(p.x, p.y, p.z); this.n.push(n.x, n.y, n.z); this.c.push(c[0], c[1], c[2]); this.uv.push(u, v); this.s.push(amp, ph); this.m.push(ro, tr); }
  /** pts: Vector3[], rad: number|fn(t,ang), col: fn(t,ang)->rgb */
  tube(pts, rad, col, { sides = 6, amp = () => 0, phase = 0, rough = 0.6, tr = 0, uvs = [1, 1], cap = false, bump = 0, seed = 0 } = {}) {
    const n = pts.length, base = this.count, t = V3(), a = V3(), b = V3(), nn = V3(), p = V3(); let ref = Math.abs(V3().subVectors(pts[1], pts[0]).normalize().y) > 0.8 ? V3(1, 0, 0) : V3(0, 1, 0); let len = 0;
    for (let i = 0; i < n; i++) {
      t.subVectors(pts[Math.min(n - 1, i + 1)], pts[Math.max(0, i - 1)]).normalize(); a.crossVectors(ref, t).normalize(); b.crossVectors(t, a); ref = b.clone(); if (i) len += pts[i].distanceTo(pts[i - 1]);
      const f = i / (n - 1);
      for (let j = 0; j <= sides; j++) { const an = j / sides * TAU, ca = Math.cos(an), sa = Math.sin(an); nn.set(0, 0, 0).addScaledVector(a, ca).addScaledVector(b, sa); let r = typeof rad === 'function' ? rad(f, an % TAU) : rad; if (bump) r *= 1 + bump * noise3(ca * 1.7 + seed, len * 1.2 / (r + 0.05) * 0.25, sa * 1.7); if (cap && (i === 0 || i === n - 1)) r *= 0.05; p.copy(pts[i]).addScaledVector(nn, r); this.vert(p, nn, col(f, an), j / sides * uvs[0], len * uvs[1], amp(f), phase, rough, tr); }
    }
    for (let i = 0; i < n - 1; i++) for (let j = 0; j < sides; j++) { const q = base + i * (sides + 1) + j, w = q + sides + 1; this.ix.push(q, q + 1, w, q + 1, w + 1, w); }
  }
  /** parametric grid f(u,v,outP)->void, normals by differences */
  grid(nu, nv, f, col, { uvs = [1, 1], rough = 0.6, tr = 0, flip = false } = {}) {
    const base = this.count, P = V3(), A = V3(), B = V3(), C = V3(), D = V3(), e = 1e-3;
    for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) { const u = i / nu, v = j / nv; f(u, v, P); f(Math.min(1, u + e), v, A); f(Math.max(0, u - e), v, B); f(u, Math.min(1, v + e), C); f(u, Math.max(0, v - e), D); A.sub(B); C.sub(D); const n = V3().crossVectors(C, A); if (n.lengthSq() < 1e-16) n.set(0, 1, 0); n.normalize(); if (flip) n.negate(); this.vert(P, n, col(u, v, P, n), u * uvs[0], v * uvs[1], 0, 0, rough, tr); }
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) { const q = base + i * (nv + 1) + j, w = q + nv + 1; if (flip) this.ix.push(q, w, q + 1, q + 1, w, w + 1); else this.ix.push(q, q + 1, w, q + 1, w + 1, w); }
  }
  geo() {
    const g = new THREE.BufferGeometry(), f = (k, a, s) => g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(a), s)); f('position', this.p, 3); f('normal', this.n, 3); f('color', this.c, 3); f('uv', this.uv, 2); f('aS', this.s, 2); f('aM', this.m, 2);
    g.setIndex(this.count > 65535 ? new THREE.BufferAttribute(new Uint32Array(this.ix), 1) : new THREE.BufferAttribute(new Uint16Array(this.ix), 1)); g.computeBoundingSphere(); return g;
  }
}

/* =====================================================================================
   PLACEMENT
   ===================================================================================== */
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _m = new THREE.Matrix4(), _v = V3(), _X = V3(), _Y = V3(), _Z = V3();
/** orientation: leaf axis along dir, face towards up-ish */
function orient(dir, up, roll = 0) {
  _X.copy(dir).normalize(); _Y.copy(up).addScaledVector(_X, -up.dot(_X)); if (_Y.lengthSq() < 1e-5) _Y.set(0, 0, 1).addScaledVector(_X, -_X.z); _Y.normalize(); _Z.crossVectors(_X, _Y); _m.makeBasis(_X, _Y, _Z); const q = new THREE.Quaternion().setFromRotationMatrix(_m); if (roll) q.multiply(_q.setFromAxisAngle(_v.set(1, 0, 0), roll)); return q;
}
const DRY = [[T.tan, 5], [T.ochre, 3.6], [T.decay, 3.2], [T.grey, 2.2], [T.rust, 4.2], [T.lace, 1.6], [T.lance, 2.6], [T.broad, 3.4], [T.yellow, 0.7], [T.green, 0.35]];
const DRYW = DRY.reduce((s, a) => s + a[1], 0);
const pickDry = r => { let w = r * DRYW; for (const [t, k] of DRY) if ((w -= k) < 0) return t; return 0; };
const ASP = [0.44, 0.52, 0.46, 0.50, 0.40, 0.46, 0.27, 0.62, 0.42, 0.50, 0.50, 0.42, 0.07, 0.42];

/** drop one leaf on the pile; returns null if it would cover the trail / craters */
function dropLeaf(R, x, z, L, o = {}) {
  const tile = o.tile ?? pickDry(R()), asp = (ASP[tile] * (0.85 + 0.3 * R())), yaw = o.yaw ?? R() * TAU, dead = tile < 8;
  const l = { live: false, L, asp, tile, seed: R() * 50, kc: (R() < 0.62 ? 1 : -1) * (dead ? 0.25 + 1.5 * R() * R() : 0.15 + 0.35 * R()), kl: (R() - 0.42) * (dead ? 1.7 : 0.7), tw: (R() - 0.5) * (dead ? 1.3 : 0.4), cr: dead ? 0.015 + 0.055 * R() * R() : 0.008, p: V3(), dirt: 0, ...o.over };
  if (tile === T.lance) l.kc *= 0.6;
  const dx = Math.cos(yaw), dz = Math.sin(yaw), a = L * 0.36, b = L * asp * 0.36;
  const h0 = pileAt(x, z), hx = (pileAt(x + dx * a, z + dz * a) - pileAt(x - dx * a, z - dz * a)) / (2 * a), hz = (pileAt(x - dz * b, z + dx * b) - pileAt(x + dz * b, z - dx * b)) / (2 * b);
  const sx = clamp(hx, -0.5, 0.5) * 0.85 + (R() - 0.5) * 0.16, sz = clamp(hz, -0.5, 0.5) * 0.85 + (R() - 0.5) * 0.18;
  l.q = orient(_v.set(dx, sx, dz).clone(), V3(-dx * sx + dz * sz, 1, -dz * sx - dx * sz));
  const need = [], P = V3();
  for (let i = 0; i <= 6; i++) for (let j = -1; j <= 1; j++) { leafLocal(i / 6, j * 0.85, l, P).applyQuaternion(l.q); const X = x + P.x, Z = z + P.z; if (!o.free && !isClear(X, Z, o.margin ?? 0)) return null; if (Z > (o.zmax ?? 1e9)) return null; need.push(pileAt(X, Z) - P.y); }
  need.sort((p, q) => p - q); const lift = need[Math.floor(need.length * (o.rest ?? 0.80))] + 0.03; l.p.set(x, lift, z); if (lift - h0 > 2.2) return null;
  for (let i = 0; i <= 12; i++) for (let j = -3; j <= 3; j++) { leafLocal(0.08 + i / 12 * 0.88, j * 0.26, l, P).applyQuaternion(l.q); const k = gmi(x + P.x, z + P.z), y = P.y + lift + 0.03; if (y > gPile[k]) gPile[k] = Math.min(y, gPile[k] + 0.55); }
  const t = 0.72 + 0.5 * R(), warm = (R() - 0.5) * 0.16; l.tint = [t * (1 + warm), t, t * (1 - warm)]; l.wet = R() < 0.3 ? R() : 0; l.dirt = R(); return l;
}

function buildPlants(R, solid, leaves, q) {
  const G = (v) => v;
  const leaf = (p, dir, L, o = {}) => { const e = { live: true, p, q: orient(dir, o.up || V3(0, 1, 0), o.roll || 0), L, asp: o.asp ?? ASP[o.tile ?? T.green], tile: o.tile ?? T.green, kc: o.kc ?? (0.25 + 0.4 * R()), kl: o.kl ?? -(0.35 + 0.6 * R()), tw: o.tw ?? (R() - 0.5) * 0.5, cr: o.cr ?? 0.012, seed: R() * 50, amp: o.amp ?? 0.05, phase: o.phase ?? 0, tint: o.tint || [1, 1, 1], wet: 0 }; leaves.push(e); return e; };
  const greenC = [0.075, 0.110, 0.030], woodC = [0.120, 0.075, 0.042], redC = [0.16, 0.055, 0.035];
  const stem = (pts, r0, r1, c0, c1, amp, phase, sides = 5) => solid.tube(pts, f => lerp(r0, r1, f), f => [lerp(c0[0], c1[0], f), lerp(c0[1], c1[1], f), lerp(c0[2], c1[2], f)], { sides, amp: f => amp * f * f, phase, rough: 0.5, tr: 0.25 });
  const tint = (k = 0.25) => { const a = 1 + (R() - 0.5) * k * 2, w = (R() - 0.5) * k; return [a * (1 + w), a, a * (1 - w * 0.5)]; };
  /** woody or soft seedling with alternate/opposite leaves */
  const seedling = (x, z, h, o = {}) => {
    const y = groundH(x, z) - 0.15, ph = x * 0.13 + R(), lean = o.lean || [(R() - 0.5) * 0.35, (R() - 0.5) * 0.3], pts = [], amp = o.amp ?? h * 0.022, n = 9, N = o.nodes ?? Math.max(2, Math.round(h / 1.7)), tile = o.tile ?? T.green, tn = o.tint || tint(), woody = o.woody ?? h > 5;
    for (let i = 0; i <= n; i++) { const f = i / n; pts.push(V3(x + lean[0] * h * f * f + 0.05 * h * Math.sin(f * 5 + ph * 9), y + h * f, z + lean[1] * h * f * f + 0.04 * h * Math.sin(f * 4 + ph * 5))); }
    const r = o.r ?? 0.05 + h * 0.012; stem(pts, r, r * 0.45, woody ? woodC : redC, greenC, amp, ph, 6);
    const c = new THREE.CatmullRomCurve3(pts); let az = R() * TAU; const S = o.leaf ?? h * 0.62;
    for (let k = 0; k < N; k++) { const f = lerp(o.from ?? 0.42, 1, (k + 0.5) / N), p = c.getPoint(f), pair = o.opposite ? 2 : 1; az += o.opposite ? Math.PI / 2 : 2.4;
      for (let s = 0; s < pair; s++) { const a = az + s * Math.PI + (R() - 0.5) * 0.4, el = lerp(-0.05, 0.75, f * f) + (R() - 0.5) * 0.3, L = S * (0.65 + 0.5 * R()) * (1 - 0.25 * f); leaf(p.clone(), V3(Math.cos(a) * Math.cos(el), Math.sin(el), Math.sin(a) * Math.cos(el)), L, { tile: o.tiles ? o.tiles[(R() * o.tiles.length) | 0] : tile, amp: amp * f * f, phase: ph, tint: tn, kl: o.kl, asp: o.asp }); } }
    const top = c.getPoint(1); leaf(top, V3(lean[0] * 0.5 + (R() - .5) * .4, 1, lean[1] * 0.5 + .2), S * 0.45, { tile, amp, phase: ph, tint: [tn[0] * 1.35, tn[1] * 1.3, tn[2]], kl: -0.2, kc: 1.3 }); return c;
  };
  /** rosette of long-petioled leaves */
  const rosette = (x, z, n, L, o = {}) => {
    const y = groundH(x, z) - 0.1, ph = x * 0.13 + R(), a0 = R() * TAU, tn = o.tint || tint();
    for (let k = 0; k < n; k++) { const a = a0 + k / n * TAU + (R() - .5) * .5, pl = L * (o.pet ?? 0.9) * (0.7 + 0.5 * R()), el = lerp(o.el0 ?? 0.75, 1.35, R()), d = V3(Math.cos(a), 0, Math.sin(a)), pts = []; for (let i = 0; i <= 6; i++) { const f = i / 6; pts.push(V3(x, y, z).addScaledVector(d, pl * Math.cos(el) * f + pl * 0.18 * f * f).add(V3(0, pl * Math.sin(el) * f - pl * 0.08 * f * f, 0))); }
      const amp = pl * 0.018; stem(pts, 0.03 + L * 0.008, 0.02 + L * 0.005, redC, greenC, amp, ph); const e2 = el - 0.75 + (R() - .5) * .35; leaf(pts[6].clone(), V3(d.x * Math.cos(e2), Math.sin(e2), d.z * Math.cos(e2)), L * (0.75 + 0.4 * R()), { tile: o.tile, amp, phase: ph, tint: tn, asp: o.asp, kl: o.kl }); }
  };
  const fern = (x, z, n, L, o = {}) => { const y = groundH(x, z) + (o.y || 0), ph = x * 0.13 + R(), a0 = R() * TAU, tn = o.tint || tint(0.3); for (let k = 0; k < n; k++) { const a = o.arc ? lerp(o.arc[0], o.arc[1], (k + R() * .6) / n) : a0 + k / n * TAU + (R() - .5) * .6, el = 0.75 + 0.55 * R(); leaf(V3(x + Math.cos(a) * .15, y, z + Math.sin(a) * .15), V3(Math.cos(a) * Math.cos(el), Math.sin(el), Math.sin(a) * Math.cos(el)), L * (0.65 + 0.45 * R()), { tile: T.fern, asp: 0.40, kl: -(1.0 + 0.8 * R()), kc: -0.35, cr: 0.006, amp: L * 0.016, phase: ph, tint: tn, tw: (R() - .5) * .5 }); } };
  const grass = (x, z, n, L, o = {}) => { const ph = x * 0.13 + R(), tn = o.tint || tint(0.3); for (let k = 0; k < n; k++) { const a = R() * TAU, rr = 0.6 * Math.sqrt(R()), X = x + Math.cos(a) * rr, Z = z + Math.sin(a) * rr, a2 = a + (R() - .5) * 1.4, el = 0.8 + 0.7 * R(); leaf(V3(X, groundH(X, Z) - .05, Z), V3(Math.cos(a2) * Math.cos(el), Math.sin(el), Math.sin(a2) * Math.cos(el)), L * (0.5 + 0.6 * R()), { tile: T.grass, asp: o.asp ?? (0.022 + 0.014 * R()), kl: -(0.4 + 1.5 * R()), kc: 0.9, cr: 0.001, amp: L * 0.02, phase: ph, tint: tn, up: V3(0, 1, 0) }); } };
  /** hanging spray of leaves entering from above */
  const spray = (from, dir, len, n, L, o = {}) => { const ph = from.x * .1 + R(), pts = []; for (let i = 0; i <= 8; i++) { const f = i / 8; pts.push(from.clone().addScaledVector(dir, len * f).add(V3(0, -len * 0.22 * f * f, 0))); } stem(pts, o.r ?? 0.1, 0.04, woodC, greenC, len * .02, ph); const c = new THREE.CatmullRomCurve3(pts); for (let k = 0; k < n; k++) { const f = (k + .6) / n, s = k % 2 ? 1 : -1, t = c.getTangent(f), side = V3().crossVectors(t, V3(0, 1, 0)).normalize(); leaf(c.getPoint(f), t.clone().multiplyScalar(.7).addScaledVector(side, s * .8).add(V3(0, -.25 - .3 * R(), 0)), L * (.7 + .5 * R()), { tile: o.tile ?? T.green, amp: len * .02 * f * f, phase: ph, tint: o.tint || tint(), kl: -(.3 + .7 * R()) }); } };
  return { leaf, stem, seedling, rosette, fern, grass, spray, tint, greenC, woodC };
}

/* =====================================================================================
   MATERIALS
   ===================================================================================== */
function makeMaterials(q, gm, tx) {
  const uL = { uPxW, uGM: { value: gm }, uLA: { value: tx.leafC.texture }, uLB: { value: tx.leafN.texture } };
  // everything of the group that reaches the glass is trimmed by it
  const CUT = (lift) => `if(vI2.z<.5&&vW.z>uCut-.05) discard;`;
  const leafOpts = { clear: true,
    transl: true, uniforms: uL, vertPars: LEAF_VPARS, vertNormal: LEAF_VN, vert: LEAF_V,
    fragPars: `varying vec3 vT,vB; varying vec2 vL; varying vec4 vI,vI2; uniform sampler2D uLA,uLB; ${GMAP}${LEAF_UV} vec4 lN; float gGreen;`,
    color: `{ ${CUT()} vec2 uv=leafUV(); { float fy=fwidth(vL.y); if(abs(vI2.x-12.)>.5&&((vL.x<.075&&fy>.055)||(vL.x>.89&&fy>.030))) discard; } vec4 a=texture2D(uLA,uv); lN=texture2D(uLB,uv); gGreen=step(7.5,vI2.x); vec3 c=a.rgb*a.rgb; bool back=!gl_FrontFacing;
      if(back) c=mix(c*vec3(1.02,1.,1.02)+vec3(.012,.011,.009), c*vec3(1.25,1.12,1.6)+vec3(.022,.030,.012), gGreen);
      c*=vI.rgb; c=mix(c,vec3(dot(c,vec3(.35,.5,.15)))*vec3(1.10,1.06,.55),.18*gGreen); float hg=vW.y-gmap(vW.xz).r; float litter=1.-vI2.z;
      c=mix(c,vec3(.050,.028,.016),litter*vI2.w*.75*smoothstep(.45,.0,hg)*smoothstep(.35,.75,lN.a+.15)*(1.-gGreen*.5)); c*=1.-.38*vI.a*(1.-gGreen);
      { vec2 e=fwidth(uv)*vec2(${(q >= 2 ? 2048 : q >= 1 ? 1024 : 768)}.); a.a*=1.+.30*max(0.,log2(max(e.x,e.y))); } diffuseColor.rgb=c; diffuseColor.a=abs(vI2.x-12.)<.5?1.:a.a; }`,
    end: 'outgoingLight*=mix(vec3(1.),vec3(1.03,1.,.76),gGreen);',
    rough: `roughnessFactor=clamp(lN.a*mix(1.,.55,vI.a)+(gl_FrontFacing?0.:.18),.22,1.);`,
    normal: `{ float s=gl_FrontFacing?1.:-1.; vec2 n=(lN.xy*2.-1.); vec3 N0=normalize(cross(vB,vT)); vec3 Nw=normalize(normalize(vT)*n.x+normalize(vB)*n.y+N0*sqrt(max(.05,1.-dot(n,n))))*s; normal=viewDirFromWorld(Nw); }`,
    light: `{ float ao=mix(pileAO(vW),1.,vI2.z*.75); gAO=mix(.22,1.,ao)*(gl_FrontFacing?1.:mix(.72,.85,vI2.z)); gSpecOcc=mix(.18,mix(.55,1.05,gGreen),ao); vec3 tc=mix(diffuseColor.rgb*vec3(1.25,.85,.55),pow(diffuseColor.rgb,vec3(.76))*vec3(.94,1.06,.28),gGreen); gTrans=tc*lN.b*mix(.75,1.30,gGreen)*mix(.35,1.,ao); gSSS=diffuseColor.rgb*.25; gWrap=.35; }`,
  };
  const leafM = sLit(new THREE.MeshStandardMaterial({ color: 0xffffff, side: THREE.DoubleSide, alphaTest: 0.5 }), leafOpts); leafM.shadowSide = THREE.DoubleSide; leafM.alphaToCoverage = true;
  // the middle distance: the same leaves, but with outlines melted by the lens (blurred alpha), drawn back to front
  const leafFarM = sLit(new THREE.MeshStandardMaterial({ color: 0xffffff, side: THREE.DoubleSide, transparent: true, depthWrite: false }), {
    transl: true, uniforms: { ...uL, uBl: { value: 1 } }, vertPars: '#define SOFT\n' + LEAF_VPARS + 'varying float vLen;', vertNormal: LEAF_VN, vert: LEAF_V + 'vLen=iPos.w;',
    fragPars: `varying vec3 vT,vB; varying vec2 vL; varying vec4 vI,vI2; varying float vLen; uniform sampler2D uLA; ${GMAP} float gGreen; const vec2 TS=vec2(${TCOL}.,${TROW}.);`,
    color: `{ ${CUT()} float t=floor(vI2.x+.5); vec2 cell=vec2(mod(t,${TCOL}.),floor(t/${TCOL}.)); float cm=.10+max(0.,-vW.z-10.)*.026; float bl=cm/max(vLen,.5); float lod=log2(max(1.,bl*float(${q >= 2 ? 1024 : q >= 1 ? 512 : 384})*1.1)); vec2 l=vL; vec4 a; float al;
      if(abs(t-12.)<.5){ vec2 g=clamp(vec2(.12+l.x*.80,.5+(l.y-.5)*.60),.03,.97); a=textureLod(uLA,(cell+g)/TS,min(lod,4.)); float w=clamp(bl/.05,.15,1.); al=smoothstep(1.,1.-w,abs(l.y-.5)*2.)*smoothstep(1.08,.92,l.x); }
      else { vec2 out_=max(vec2(0.),abs(l-.5)-.5); vec2 g=clamp(l,.02,.98); vec2 o=vec2(.5,1.)*bl*.45; ${q >= 2 ? `a=.25*(textureLod(uLA,(cell+clamp(g+o,.02,.98))/TS,lod)+textureLod(uLA,(cell+clamp(g-o,.02,.98))/TS,lod)+textureLod(uLA,(cell+clamp(g+vec2(o.x,-o.y),.02,.98))/TS,lod)+textureLod(uLA,(cell+clamp(g+vec2(-o.x,o.y),.02,.98))/TS,lod))` : 'a=textureLod(uLA,(cell+g)/TS,lod+.7)'}; al=smoothstep(.0,.92,a.a)*smoothstep(.12,.0,out_.x)*smoothstep(.15,.0,out_.y); }
      if(al<.004) discard; gGreen=step(7.5,vI2.x); vec3 c=a.rgb*a.rgb; bool back=!gl_FrontFacing; if(back) c=c*mix(vec3(1.02,1.,1.02),vec3(1.2,1.12,1.4),gGreen)+vec3(.010,.013,.006); c*=vI.rgb; diffuseColor=vec4(c,al); }`,
    rough: 'roughnessFactor=.55;', normal: '{ vec3 N0=normalize(cross(vB,vT))*(gl_FrontFacing?1.:-1.); normal=viewDirFromWorld(N0); }',
    light: `{ float ao=mix(pileAO(vW),1.,vI2.z*.75); gAO=mix(.22,1.,ao); gSpecOcc=mix(.18,.75,ao); vec3 tc=mix(diffuseColor.rgb*vec3(1.25,.85,.55),pow(diffuseColor.rgb,vec3(.76))*vec3(.96,1.06,.28),gGreen); gTrans=tc*mix(.75,1.35,gGreen)*mix(.35,1.,ao); gSSS=diffuseColor.rgb*.25; gWrap=.35; }`,
  });
  const leafD = litDepth({ uniforms: uL, vertPars: '#define NOWIDE\n' + LEAF_VPARS + 'vec3 objN_;', vert: `vT=vB=vec3(0.);${LEAF_V}`, depthPars: `varying vec2 vL; varying vec4 vI2; uniform sampler2D uLA; ${LEAF_UV}`, depthDiscard: `${CUT()} if(uPov>.5&&vW.z>.4&&vW.y>1.7) discard; if(abs(vI2.x-12.)>.5&&texture2D(uLA,leafUV()).a<.5) discard;` });

  // ---- forest floor skin
  const uS = { uGM: { value: gm }, uDC: { value: tx.duffC.texture }, uDN: { value: tx.duffN.texture }, uDet: { value: worldTex.detail || tx.duffN.texture }, uHasDet: { value: worldTex.detail ? 1 : 0 } };
  const skinOpts = {
    uniforms: uS, vertPars: 'attribute float aU; varying float vU; varying vec3 vNw;', vert: 'vU=aU; vNw=normal;',
    fragPars: `${q >= 2 ? '#define PARALLAX ' + (q >= 3 ? 14 : 9) : ''}
 varying float vU; varying vec3 vNw; uniform sampler2D uDC,uDN,uDet; uniform float uHasDet; ${GMAP}${GLSL_NOISE} vec3 gN; float gH,gTm;`,
    color: `{ vec4 g=gmap(vW.xz); vec2 e0=(vW.xz-vec2(-3.,-.75))*vec2(1.,.92), e1=(vW.xz-vec2(19.2,-.75))*vec2(1.,.92); float r0=length(e0),r1=length(e1);
      if(vU>.5){ if(min(r0,r1*1.1)<1.6) discard; diffuseColor.rgb=vec3(.020,.013,.009); gN=vec3(0.,1.,0.); gH=.3; gTm=0.; }
      else {
      if(vW.z>uCut-.03&&uCut<1.) discard;
      vec2 p=vW.xz; float w1=vn2(p*.55), w2=vn2(p*2.1+7.), w3=vn2(p*6.3);
      vec2 pr=vec2(p.x*.8-p.y*.6,p.x*.6+p.y*.8); float vd=length(vViewPosition), nr=smoothstep(14.,3.,vd);
      float td=g.b+(w2-.5)*.75+(w3-.5)*.30; gTm=smoothstep(1.62,1.15,td); if(uHasDet<.5) gTm*=.999;
      // two placements of the litter texture, switched by patches so that no repeat shows
      bool B2=w1*.7+w2*.3+(w3-.5)*.22>.52; vec2 uvD=B2?pr*.083+.31:p*.112; vec2 gx=dFdx(uvD),gy=dFdy(uvD);
      #ifdef PARALLAX
      // relief: march the view ray through the height of the litter / the crumbs of the trail
      if(vd<13.){ vec3 V=normalize(vW-cameraPosition); float far_=smoothstep(13.,6.,vd); vec2 st=V.xz/max(-V.y,.16)*mix(.36,.13,gTm)*far_; vec2 ds=(B2?vec2(st.x*.8-st.y*.6,st.x*.6+st.y*.8)*.083:st*.112)/float(PARALLAX); vec2 s1=st/float(PARALLAX);
        float hr=1.,h0=1.,hp=1.; vec2 o=vec2(0.),oT=vec2(0.); float dz=1./float(PARALLAX); float jt=.5; hr-=dz*jt; o+=ds*jt; oT+=s1*jt;
        for(int i=0;i<PARALLAX;i++){ hp=h0; h0=gTm>.5?texture2D(uDet,(p+oT)*.17).z*.55+texture2D(uDet,(pr+vec2(oT.x*.8-oT.y*.6,oT.x*.6+oT.y*.8))*.63).z*.45+.12:textureGrad(uDN,uvD+o,gx,gy).w; if(h0>hr) break; o+=ds; oT+=s1; hr-=dz; }
        float k=clamp((h0-hr)/max(dz+h0-hp,.02),0.,1.); o-=ds*k; oT-=s1*k; uvD+=o; p+=oT; pr+=vec2(oT.x*.8-oT.y*.6,oT.x*.6+oT.y*.8); }
      #endif
      vec4 a=textureGrad(uDC,uvD,gx,gy), an=textureGrad(uDN,uvD,gx,gy); vec3 c=a.rgb*a.rgb*1.18; float hh=an.w, cav=an.z; vec2 n=an.xy*2.-1.; if(B2) n=vec2(n.x*.8+n.y*.6,-n.x*.6+n.y*.8);
      // foraging trail: cleaned, trodden mineral soil
      vec4 t1=texture2D(uDet,p*.17), t2=texture2D(uDet,pr*.63); if(uHasDet<.5){ t1=vec4(.5,.5,an.z*.5,an.w); t2=t1; }
      vec3 soil=vec3(.112,.060,.032)*(.45+.65*t1.w)*(.50+.85*t2.w)*(.80+.40*w1); soil=mix(soil,soil*1.25,smoothstep(1.0,.2,g.b)*.8); float th=t1.z*.6+t2.z*.4;
      soil=mix(soil,vec3(.040,.024,.014),smoothstep(.55,.75,vn2(p*1.3+20.))*.55);
      c=mix(c,soil*(.50+.90*smoothstep(.15,.60,th)),gTm); n=mix(n,(t1.xy*2.-1.)*.75+(t2.xy*2.-1.)*.70,gTm); cav=mix(cav,.55+.75*smoothstep(.12,.5,th),gTm); hh=mix(hh,th,gTm);
      // fades out in crumbs over the spoil mounds
      float jig=(w1-.5)*1.4+(vn2(p*3.7)-.5)*1.2; float md=r0-4.35+jig; float keep=md+(hh-.35)*2.6; 
      // the small exit: its low ring of spoil is drawn here, down to the lip
      float sp=(r1-2.75)*1.2+jig+(hh-.35)*2.6; if(sp<0.){ if(r1<1.02+.34*(w2-.5)+.16*(w3-.5)) discard; vec3 pc=vec3(.27,.115,.046)*(.62+.8*w2)*(.42+.62*t1.w+.62*t2.w); c=pc*(.55+.75*smoothstep(.15,.6,th)); c=mix(c,vec3(.030,.021,.014)*(.6+.8*t2.w),smoothstep(1.75,1.10,r1+(w2-.5)*.7+(w3-.5)*.3)); n=(t1.xy*2.-1.)*.9+(t2.xy*2.-1.)*.8; cav=.95; hh=th+.25; } else keep=min(keep,sp);
      if(keep<0.) discard; c*=mix(.55,1.,smoothstep(0.,.5,keep));
      c*=.62+.62*w1; c*=mix(.40,1.18,cav);
      // thin algae / moss film on some patches
      float al=smoothstep(.60,.78,vn2(p*.33+3.)*.7+w2*.3); c=mix(c,vec3(.034,.046,.012)*(.5+.9*hh),al*.30*(1.-gTm)*smoothstep(.3,.6,hh));
      if(uHasDet>.5&&nr>0.){ vec4 t3=texture2D(uDet,p*1.93+.17); n+=(t3.xy*2.-1.)*mix(.30,.75,gTm)*nr; c*=mix(1.,.45+.95*t3.w+.35*t3.z,nr*mix(.45,.85,gTm)); } diffuseColor.rgb=c; gH=hh; gN=normalize(vNw+vec3(n.x,0.,n.y)*1.15); } }`,
    rough: 'roughnessFactor=mix(.92,.95,gTm)-.12*smoothstep(.6,.8,gH)*(1.-gTm);', normal: 'normal=viewDirFromWorld(gN);',
    light: `{ float ao=pileAO(vW+vec3(0.,.12,0.)); gAO=mix(.24,1.,ao)*mix(.45,1.,smoothstep(.12,.50,gH)); gSpecOcc=.35*ao; if(vU>.5) gAO=.12; }`,
  };
  const skinM = sLit(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, side: THREE.DoubleSide }), skinOpts);

  // ---- bark: trunk, roots, log, twigs
  const uB = { uGM: { value: gm }, uBC: { value: tx.barkC.texture }, uBN: { value: tx.barkN.texture } };
  const barkOpts = {
    uniforms: uB, vertPars: 'varying vec3 vNw; attribute vec2 aM; varying vec2 vM;', vert: 'vNw=normal; vM=aM;', fragPars: `varying vec3 vNw; varying vec2 vM; uniform sampler2D uBC,uBN; ${GMAP}${GLSL_NOISE} vec4 bN; vec3 gN;`,
    color: `{ if(vW.z>uCut-.05) discard; vec4 a=texture2D(uBC,vUv); bN=texture2D(uBN,vUv); vec3 c=a.rgb*a.rgb; vec4 b=texture2D(uBC,vUv*.31+.4); c*=.55+1.5*sqrt(dot(b.rgb,vec3(.33))); vec3 n0=normalize(vNw);
      float ms=smoothstep(.40,.72,fbm3(vW*.22)+.40*(n0.y-.35)+.10*bN.z)*vM.y; c=mix(c,mix(vec3(.022,.042,.008),vec3(.085,.125,.018),vn3(vW*vec3(9.))*bN.z*1.4),ms); c*=.5+.8*bN.z; diffuseColor.rgb*=c*1.25;
      vec3 up=abs(n0.y)<.9?vec3(0.,1.,0.):vec3(1.,0.,0.); vec3 tt=normalize(cross(up,n0)),bb=cross(n0,tt); vec2 n=(bN.xy*2.-1.)*vM.x; gN=normalize(n0+tt*n.x+bb*n.y); }`,
    rough: 'roughnessFactor=.88;', normal: 'normal=viewDirFromWorld(gN*(gl_FrontFacing?1.:-1.));', light: 'gAO=mix(.25,1.,pileAO(vW))*(.45+.55*smoothstep(.1,.6,bN.z)); gSpecOcc=.4;',
  };
  const barkM = sLit(new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, side: THREE.DoubleSide }), barkOpts); barkM.defines = { ...(barkM.defines || {}), USE_UV: 1 }; barkM.shadowSide = THREE.DoubleSide;
  const barkD = litDepth({ depthDiscard: 'if(vW.z>uCut-.05) discard;' });

  // ---- stems, mushrooms, husks
  const solOpts = { clear: true,
    transl: true, uniforms: { uGM: { value: gm } }, vertPars: `attribute vec2 aS,aM; varying vec2 vM; varying vec3 vNw; ${WIND}`, vert: 'vM=aM; vNw=normal; transformed+=wind(aS.y,aS.x);', fragPars: `varying vec2 vM; varying vec3 vNw; ${GMAP}${GLSL_NOISE}`,
    color: '{ if(vW.z>uCut-.05&&vW.y<.5) discard; float n=vn3(vW*vec3(9.))*.6+vn3(vW*31.)*.4; diffuseColor.rgb*=.72+.56*n; }', rough: 'roughnessFactor=vM.x;',
    light: 'gAO=mix(.3,1.,pileAO(vW)); gSpecOcc=.7*gAO*(1.-smoothstep(.9,1.,vM.x)); gTrans=diffuseColor.rgb*vM.y; gSSS=diffuseColor.rgb*vM.y*.8; gWrap=.4;',
  };
  const solM = sLit(new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, side: THREE.DoubleSide }), solOpts); solM.shadowSide = THREE.DoubleSide;
  // far trunks, lianas and stalks: silhouettes melted by the lens
  const solFarM = sLit(new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, transparent: true, depthWrite: false }), { ...solOpts,
    fragPars: `varying vec2 vM; varying vec3 vNw; ${GMAP}${GLSL_NOISE}`,
    color: `{ vec3 N=normalize(vNw), V=normalize(cameraPosition-vW); float r=max(vM.y,.05), cm=.10+max(0.,-vW.z-10.)*.020, k=clamp(cm/r,.12,1.); float f=abs(dot(N,V)); f=1.-sqrt(max(0.,1.-f*f)); float al=smoothstep(0.,k*.9,f)*mix(1.,.72,smoothstep(.5,1.,cm/r*.6)); if(al<.004) discard; float big=step(1.,r); float n=mix(vn3(vW*vec3(1.6,.5,1.6)),vn3(vW*vec3(.55,.16,.55)),big); diffuseColor.rgb*=.55+.9*n; diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.045,.066,.018),big*smoothstep(.45,.75,vn3(vW*vec3(.21,.10,.21)+4.))*.7); diffuseColor.a=al; }`,
    light: 'gAO=mix(.3,1.,pileAO(vW)); gSpecOcc=.4; gTrans=vec3(0.); gSSS=diffuseColor.rgb*.2; gWrap=.3;' });
  const solD = litDepth({ vertPars: `attribute vec2 aS; ${WIND}`, vert: 'transformed+=wind(aS.y,aS.x);', depthDiscard: 'if(vW.z>uCut-.05&&vW.y<.5) discard;' });

  // ---- pebbles, seeds, soil pellets
  const LV = `attribute vec4 iPos,iQuat,iA,iB; varying vec4 vA,vBt; varying vec3 vNo,vPo; vec3 qrot(vec4 q,vec3 v){return v+2.*cross(q.xyz,cross(q.xyz,v)+q.w*v);} vec4 iq(vec4 q){return vec4(-q.xyz,q.w);}
    float lp(vec3 n){ vec3 s=vec3(iB.x); float k=iA.w; if(k>1.9){ float a=0.; for(int i=0;i<13;i++){ float f=float(i)+.5; float z=1.-2.*f/13., r=sqrt(1.-z*z), t=f*2.39996+iB.x; vec3 d=normalize(vec3(cos(t)*r,z,sin(t)*r)+.45*sin(vec3(1.7,2.9,4.1)*f+iB.x*3.)); a+=exp(16.*dot(n,d)*(1.+.22*sin(f*5.3+iB.x*7.))); } return .98*16./log(a)*(1.+.018*sin(n.x*9.+s.x)*sin(n.y*11.)+.012*sin(n.z*17.+n.x*13.)); } return 1.+k*(.22*sin(n.x*2.3+s.x)*sin(n.y*2.9+s.x*1.7)+.16*sin(n.z*4.1+s.x*2.3+n.x*3.)+.09*sin(n.y*7.+n.x*6.+s.x)); }`;
  const LVV = `{ vec3 d=normalize(position); vec3 q=d*lp(d); vPo=q; vNo=normalize(d/(iB.yzw)); transformed=qrot(iQuat,q*iB.yzw*iPos.w)+iPos.xyz; vA=iA; vBt=vec4(iB.x,iPos.w,0.,0.); }`;
  const lumpOpts = {
    uniforms: uB && { uGM: { value: gm }, uDet: uS.uDet }, vertPars: LV, vertNormal: `{ vec3 d=normalize(position); vec3 t1=normalize(cross(d,abs(d.y)<.9?vec3(0.,1.,0.):vec3(1.,0.,0.))),t2=cross(d,t1); float e=.08; vec3 a=normalize(d+t1*e),b=normalize(d+t2*e); vec3 p0=d*lp(d)*iB.yzw,pa=a*lp(a)*iB.yzw,pb=b*lp(b)*iB.yzw; vec3 n=normalize(cross(pa-p0,pb-p0)); if(dot(n,p0)<0.) n=-n; objectNormal=qrot(iQuat,n); }`, vert: LVV,
    fragPars: `varying vec4 vA,vBt; varying vec3 vNo,vPo; uniform sampler2D uDet; ${GMAP}${GLSL_NOISE} float gLH;`,
    color: `{ if(vW.z>uCut-.05) discard; vec3 p=vPo*2.4+vBt.x; float n=fbm3(p*1.6), n2=vn3(p*9.), n3=vn3(p*26.); float seed=step(vA.w,.12); vec3 c=vA.rgb*(.55+.75*n+.25*n2)*(.85+.3*n3); float sp=step(.80,vn3(p*15.)); float big=step(1.9,vA.w); c*=mix(1.,.72,big); c=mix(c,vA.rgb*1.9+.02,sp*.35*(1.-seed)*(1.-.6*big)); { float al=big*smoothstep(.48,.66,fbm3(vPo*3.1+vBt.x*2.)); c=mix(c,vec3(.040,.055,.018)*(.6+.8*n3),al*.75); float li=big*smoothstep(.60,.64,vn3(vPo*4.3+vBt.x+9.)*.75+n2*.25); c=mix(c,vec3(.20,.215,.16)*(.7+.4*n3),li*.7); } gLH=n2; float hg=vW.y-gmap(vW.xz).r; c=mix(c,vec3(.045,.026,.015),.70*smoothstep(min(.12,vBt.y*.45),.0,hg)*(1.-seed*.5)); diffuseColor.rgb=c; }`,
    rough: 'roughnessFactor=vA.w<.12?.32+.2*gLH:.78+.15*gLH;', light: 'gAO=mix(.25,1.,pileAO(vW)); gSpecOcc=.6*gAO;',
  };
  const lumpM = sLit(new THREE.MeshStandardMaterial({ color: 0xffffff }), lumpOpts);
  const lumpD = litDepth({ vertPars: LV, vert: LVV, depthDiscard: 'if(vW.z>uCut-.05) discard;' });

  // ---- moss shoots
  const MV = `attribute vec4 iPos; attribute vec3 iN,iTint; varying vec4 vMo; varying vec3 vTi;`;
  const mfn = `mat3 frm(vec3 n,float a){ vec3 t=normalize(cross(n,abs(n.x)<.8?vec3(1.,0.,0.):vec3(0.,0.,1.))),b=cross(n,t); return mat3(t*cos(a)+b*sin(a),n,b*cos(a)-t*sin(a)); }`;
  const mossOpts = { clear: true,
    transl: true, uniforms: { uGM: { value: gm } }, vertPars: MV + mfn, vertNormal: 'mat3 F_=frm(normalize(iN),iPos.x*37.+iPos.z*91.); objectNormal=normalize(F_*normal*.55+iN*.6);', vert: `{ vec3 q=position; q.x+=.18*q.y*q.y*sin(iPos.x*13.); transformed=F_*(q*iPos.w)+iPos.xyz; vMo=vec4(position.y,uv.x,length(iN),0.); vTi=iTint; }`,
    fragPars: `varying vec4 vMo; varying vec3 vTi; ${GMAP}`, color: `{ if(vW.z>uCut-.05) discard; float h=vMo.x; vec3 c=mix(vec3(.030,.024,.010),vec3(.052,.092,.014),smoothstep(.05,.55,h)); c=mix(c,vec3(.165,.235,.034),smoothstep(.55,1.05,h)*.85); c*=vTi; diffuseColor.rgb=c*(.8+.4*vMo.y); }`,
    rough: 'roughnessFactor=.80;', light: 'gAO=mix(.10,1.05,smoothstep(.0,.95,vMo.x)); gSpecOcc=.22*gAO; gTrans=diffuseColor.rgb*vec3(1.5,1.7,.8)*gAO; gSSS=diffuseColor.rgb*.5*gAO; gWrap=.5;',
  };
  const mossM = sLit(new THREE.MeshStandardMaterial({ color: 0xffffff, side: THREE.DoubleSide }), mossOpts); mossM.shadowSide = THREE.DoubleSide;
  const mossD = litDepth({ vertPars: MV + mfn, vert: 'mat3 F_=frm(normalize(iN),iPos.x*37.+iPos.z*91.);' + mossOpts.vert, depthDiscard: 'if(vW.z>uCut-.05) discard;' });
  // ---- dew: little ball lenses sitting on the leaves (they follow the leaf's own motion) and on the moss
  const dewM = new THREE.ShaderMaterial({ uniforms: { ...uL, uTime: U.uTime, uCut: U.uCut, uPov: U.uPov, uPano: uHz.uPano, ...DAPPLE.uniforms, uGain: { value: 1 } },
    vertexShader: `uniform highp float uTime; uniform float uCut,uPov; varying vec3 vP,vN,vLN; varying vec4 vC; attribute vec4 iDr; ${LEAF_VPARS}
      void main(){ float u=iDr.x,v=iDr.y,e=.03; vec3 c=leafP(u,v), du=leafP(min(u+e,1.),v)-leafP(max(u-e,0.),v), dv=leafP(u,min(v+e*2.,1.))-leafP(u,max(v-e*2.,-1.)); vec3 n=normalize(cross(dv,du)+vec3(0.,1e-6,0.)); if(n.y<0.) n=-n; if(iD.x==0.) n=vec3(0.,1.,0.); bool tip=iDr.w>.5; if(tip) n=vec3(0.,-1.,0.);
        vec3 q=normalize(position); vec3 t=normalize(cross(n,vec3(.31,.2,.93))),b=cross(t,n); float h=q.y*(tip?1.15:.72)+(tip?.75:.42); float wd=tip?(1.-.30*smoothstep(-.2,-1.,q.y)):1.; vec3 o=t*q.x*wd+b*q.z*wd+n*h; vN=normalize(t*q.x+b*q.z+n*q.y/(tip?1.15:.72)); vP=c+o*iDr.z; vLN=n; vC=iC; gl_Position=projectionMatrix*viewMatrix*vec4(vP,1.); }`,
    fragmentShader: `uniform highp float uTime; uniform float uGain,uCut; varying vec3 vP,vN,vLN; varying vec4 vC; ${DAPPLE.glsl} ${HAZE_P}
      void main(){ if(vP.z>uCut-.02&&uCut<1.) discard; vec3 rd=normalize(vP-cameraPosition), N=normalize(vN); if(dot(N,rd)>0.) N=normalize(N-rd*dot(N,rd)*1.02); float nv=max(dot(N,-rd),0.); vec3 L=normalize(vec3(-.42,.62,.66)); float dp=dappleAt(vP);
        vec3 r1=refract(rd,N,.752), N2=N-2.*dot(N,r1)*r1, d2=refract(r1,-N2,1.33); if(dot(d2,d2)<.1) d2=r1; vec3 lc=vC.rgb*(.50+1.5*dp*max(dot(vLN,L),.15)); 
        vec3 sky=vec3(.36,.47,.27)*smoothstep(.05,.75,d2.y); vec3 c=mix(lc*1.15,backdrop(d2,3.)*1.3+sky+lc*.35,smoothstep(-.30,.30,d2.y+.10)); c*=mix(.50,1.,smoothstep(.0,.45,nv)); 
        c+=vC.rgb*vec3(1.9,1.8,1.3)*dp*pow(max(dot(N,normalize(-L+vec3(0.,.35,0.)-rd*.9)),0.),5.)*1.6;                 // light focused on the far side
        vec3 rf=reflect(rd,N); float F=.02+.98*pow(1.-nv,5.); c=mix(c,backdrop(rf,3.)*1.2+vec3(.50,.60,.46)*smoothstep(.0,.8,rf.y),min(1.,F*1.1+.02)); c+=vec3(1.,.93,.80)*(.15+dp)*26.*smoothstep(.972,.996,dot(rf,L)); gl_FragColor=vec4(c*uGain,1.);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}` });
  return { dewM, leafM, leafFarM, leafD, solFarM, skinM, barkM, barkD, solM, solD, lumpM, lumpD, mossM, mossD };
}

/* =====================================================================================
   GEOMETRY BUILDERS
   ===================================================================================== */
function axis(a, b, dense0, dense1, hs, grow, hmax) { // non-uniform coordinates between a and b, fine in [dense0,dense1]
  const out = []; for (let x = dense0; x < dense1 - 1e-6; x += hs) out.push(x); out.push(dense1); let h = hs, x = dense1; while (x < b) { h = Math.min(hmax, h * grow); x = Math.min(b, x + h); out.push(x); } h = hs; x = dense0; while (x > a) { h = Math.min(hmax, h * grow); x = Math.max(a, x - h); out.unshift(x); } return out;
}
function skinGeo(front, q) {
  const hs = (q >= 2 ? 0.40 : q >= 1 ? 0.42 : 0.6) * (front ? 1.35 : 1), xs = axis(-79, 79, -31, 33, hs, 1.18, 4), zs = front ? axis(0, 79, 0, 4.5, hs, 1.2, 4) : axis(-79, 0, -6, 0, hs, 1.2, 4);
  const p = [], n = [], u = [], ix = [], N = V3(), e = 0.12; const nx = xs.length;
  for (const z of zs) for (const x of xs) { const y = groundH(x, z); p.push(x, y + 0.018, z); N.set(groundH(x - e, z) - groundH(x + e, z), 2 * e, groundH(x, z - e) - groundH(x, z + e)).normalize(); n.push(N.x, N.y, N.z); u.push(0); }
  for (let k = 0; k < zs.length - 1; k++) for (let i = 0; i < nx - 1; i++) { const a = i + k * nx; ix.push(a, a + nx, a + 1, a + 1, a + nx, a + nx + 1); }
  if (!front) { const b0 = p.length / 3, ux = axis(-72, 72, -30, 30, 0.6, 1.3, 6); for (const z of [-0.10, -1.5, -5]) for (const x of ux) { p.push(x, groundH(x, Math.min(z, 0)) - 0.34, z); n.push(0, 1, 0); u.push(1); } for (let k = 0; k < 2; k++) for (let i = 0; i < ux.length - 1; i++) { const a = b0 + i + k * ux.length; ix.push(a, a + 1, a + ux.length, a + 1, a + ux.length + 1, a + ux.length); } }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(p), 3)); g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n), 3)); g.setAttribute('aU', new THREE.BufferAttribute(new Float32Array(u), 1)); g.setIndex(p.length / 3 > 65535 ? new THREE.BufferAttribute(new Uint32Array(ix), 1) : new THREE.BufferAttribute(new Uint16Array(ix), 1)); return g;
}
function instanced(base, attrs, n, mat, depth) {
  const g = new THREE.InstancedBufferGeometry(); g.setIndex(base.index); for (const k in base.attributes) g.setAttribute(k, base.attributes[k]); for (const [k, a, s] of attrs) g.setAttribute(k, new THREE.InstancedBufferAttribute(new Float32Array(a), s)); g.instanceCount = n;
  const m = new THREE.Mesh(g, mat); m.customDepthMaterial = depth; m.frustumCulled = false; m.castShadow = m.receiveShadow = true; return m;
}
function mossShoot(N, bent) { // a stem with narrow leaflets in spirals, unit height
  const p = [], n = [], uv = [], ix = [];
  for (let i = 0; i < N; i++) { const f = i / (N - 1), y = 0.10 + 0.84 * f, a = i * 2.39996, el = lerp(0.15, 1.25, f * f), L = lerp(0.34, 0.20, f), w = lerp(0.052, 0.030, f) * (bent ? 0.80 : 1.55), dx = Math.cos(a), dz = Math.sin(a), ce = Math.cos(el), se = Math.sin(el), o = p.length / 3, up = 0.012, tip = [dx * L * Math.cos(el * .7), y + L * Math.sin(el * .7), dz * L * Math.cos(el * .7)];
    if (bent) { const mx = dx * L * ce * .42, my = y + L * se * .42 + up, mz = dz * L * ce * .42; p.push(dx * .008, y, dz * .008, mx - dz * w, my, mz + dx * w, mx + dz * w, my, mz - dx * w, ...tip); }
    else p.push(-dz * w * .5, y, dx * w * .5, dz * w * .5, y, -dx * w * .5, ...tip);
    for (let k = 0; k < (bent ? 4 : 3); k++) { const sd = bent && k === 1 ? 1 : bent && k === 2 ? -1 : 0; n.push(-dx * se + dz * sd * .45, ce, -dz * se - dx * sd * .45); uv.push((i * 7 % 5) / 5, 0); } ix.push(o, o + 1, o + 2); if (bent) ix.push(o + 1, o + 3, o + 2); }
  for (const [x, z] of [[1, 0], [-0.5, 0.87], [-0.5, -0.87]]) { const o = p.length / 3; p.push(-z * 0.022, 0, x * 0.022, z * 0.022, 0, -x * 0.022, 0, 0.98, 0); n.push(x, 0.3, z, x, 0.3, z, x, 0.3, z); uv.push(0.2, 0, 0.2, 0, 0.2, 0); ix.push(o, o + 1, o + 2); } // the stem
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(p), 3)); g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n), 3)); g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2)); g.setIndex(ix); return g;
}

function domeMesh(pano, az0, az1, R, prog) {
  const na = Math.max(24, Math.round((az1 - az0) / TAU * 72)), nv = 26, p = [], uv = [], ix = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= na; i++) { const v = j / nv, a = lerp(az0, az1, i / na), el = PAN_EL(v); p.push(Math.cos(a) * Math.cos(el) * R, Math.sin(el) * R * 0.95, Math.sin(a) * Math.cos(el) * R); uv.push(a / TAU, v); }
  for (let j = 0; j < nv; j++) for (let i = 0; i < na; i++) { const a = i + j * (na + 1), b = a + na + 1; ix.push(a, a + 1, b, a + 1, b + 1, b); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(p), 3)); g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2)); g.setIndex(ix);
  const m = new THREE.Mesh(g, prog); m.frustumCulled = false; m.renderOrder = -5; return m;
}

/* =====================================================================================
   MAIN
   ===================================================================================== */
export async function createSurface(renderer, { quality = 2 } = {}) {
  const q = quality, K = [0.40, 0.65, 1, 1.25][q] ?? 1, tick = () => new Promise(r => setTimeout(r, 0));
  const group = new THREE.Group(), frontGroup = new THREE.Group(); group.name = 'surface'; frontGroup.name = 'surfaceFront'; frontGroup.visible = false;
  const tx = {}; [tx.leafC, tx.leafN] = bakeLeaves(renderer, q); await tick(); [tx.duffC, tx.duffN] = bakeDuff(renderer, q, tx.leafC); [tx.barkC, tx.barkN] = bakeBark(renderer, q); await tick(); tx.pano = bakePano(renderer, q); uHz.uPano.value = tx.pano.texture; uHz.uPanoLod.value = q >= 2 ? 6 : q >= 1 ? 5 : 4; tx.dapple = bakeDapple(renderer); DAPPLE.uniforms.uDapT.value = tx.dapple.texture; await tick();
  const trail = makeTrail(); buildGroundMap(trail);

  const R = rng(4242), near = [], scrap = [], scrapF = [], far = [], front = [], live = [], liveFar = [], liveFront = [], solid = new Solid(), solidF = new Solid(), solidB = new Solid(), bark = new Solid(), barkF = new Solid();
  const range = (a, b) => a + (b - a) * R();

  /* ---- big wood: fallen log and buttressed tree behind the nest on the left ---- */
  const barkCol = () => [1, 1, 1];
  const logA = V3(-64, 3.1, -17.5), logB = V3(-19.5, 1.9, -13.2), logD = V3().subVectors(logB, logA), logL = logD.length(); logD.normalize();
  const logS = V3().crossVectors(logD, V3(0, 1, 0)).normalize(), logU = V3().crossVectors(logS, logD);
  const logR = (u, a) => lerp(4.3, 3.0, u) * (1 + 0.09 * noise3(Math.cos(a) * 1.4 + 4, u * 7, Math.sin(a) * 1.4) + 0.05 * noise3(Math.cos(a) * 3.2, u * 22, Math.sin(a) * 3.2)) * (u > 0.965 ? 1 - 0.10 * R() * 0 : 1);
  const logP = (u, v, P) => { const a = v * TAU, r = logR(u, a) * (u > 0.985 ? Math.max(0, 1 - (u - 0.985) / 0.015 * (0.75)) : 1); return P.copy(logA).addScaledVector(logD, Math.min(u, 0.985) / 0.985 * logL - (u > 0.985 ? 1.1 * (u - 0.985) / 0.015 : 0) + 0.5 * noise3(Math.cos(a) * 2, 3, Math.sin(a) * 2) * (u > 0.9 ? 1 : 0)).addScaledVector(logU, Math.cos(a) * r).addScaledVector(logS, Math.sin(a) * r); };
  bark.grid(q >= 2 ? 72 : 54, 26, logP, (u) => u > 0.982 ? [0.55, 0.42, 0.33] : [1.05, 1, 0.95], { uvs: [5, 3], rough: 1.5, tr: 1.0, flip: true });
  // buttress roots: thin walls sweeping down from the trunk
  const fin = (x0, z0, x1, z1, H, th, seed) => bark.grid(36, 18, (u, v, P) => { // u along the ridge, v over the ridge from one foot to the other
    const w = (x0 + (x1 - x0) * u), zc = lerp(z0, z1, u) + 2.2 * Math.sin(u * 3.0 + seed) * u, h = H * Math.pow(1 - u, 2.3) + 2.4 * (1 - u) + 0.35, s = v * 2 - 1, wd = th * (0.35 + 0.65 * Math.pow(Math.abs(s), 2.2)) * (1 + 0.5 * u) + 0.9 * Math.pow(Math.abs(s), 9); const up = Math.pow(1 - Math.pow(Math.abs(s), 2.6), 0.75); const n = 0.45 * noise3(w * 0.22, up * h * 0.16, seed + s) + 0.16 * noise3(w * 0.8, up * h * 0.5, seed + s * 2); const L = Math.hypot(x1 - x0, z1 - z0), nx = -(z1 - z0) / L, nz = (x1 - x0) / L, off = Math.sign(s) * wd + n * (0.4 + Math.abs(s)); P.set(w + nx * off, groundH(w, zc) - 0.6 + up * h, zc + nz * off); }, barkCol, { uvs: [Math.hypot(x1 - x0, z1 - z0) / 11, 3], rough: 1.4, tr: 0.9 });
  fin(-60, -46, -23, -25, 46, 1.5, 1.3); fin(-62, -50, -36, -62, 40, 1.6, 4.1); fin(-66, -44, -72, -19, 44, 1.6, 7.7);
  const trunk = (x, z, r, seed, lean = 0) => { const pts = []; for (let i = 0; i <= 10; i++) { const y = -1 + 80 * Math.pow(i / 10, 1.6); pts.push(V3(x + lean * y + 1.2 * noise3(y * 0.05, seed, 1), y, z + 1.0 * noise3(y * 0.05, seed, 9))); } solidB.tube(pts, (f, a) => r * (1 + 0.9 * Math.exp(-f * 26) * (0.6 + 0.4 * Math.sin(a * 5 + seed))) * (1 + 0.05 * Math.sin(a * 3 + seed)), () => [0.085, 0.066, 0.040], { sides: 22, rough: 0.9, tr: r }); };
  trunk(-66, -50, 11, 2.1); trunk(47, -46, 4.2, 5.2, 0.03); trunk(66, -34, 7, 8.8, -0.02); trunk(9, -66, 2.6, 3.7, -0.05); trunk(-26, -61, 1.7, 6.1, 0.07);
  // lianas
  for (const [x, z, s] of [[-14, -48, 1], [33, -56, -1], [-44, -30, 1]]) { const pts = []; for (let i = 0; i <= 14; i++) { const f = i / 14; pts.push(V3(x + s * (9 * Math.sin(f * 2.6) + 1.2 * Math.sin(f * 11)), 44 * f - 1, z + 3 * Math.sin(f * 5))); } solidB.tube(pts, 0.55, () => [0.070, 0.054, 0.034], { sides: 8, rough: 0.9, tr: 0.55 }); }

  /* ---- twigs on the ground ---- */
  const twig = (sol, x, z, len, r, yaw, o = {}) => {
    const pts = [], n = 9, sd = R() * 90; let X = x - Math.cos(yaw) * len / 2, Z = z - Math.sin(yaw) * len / 2, ya = yaw; for (let i = 0; i <= n; i++) { pts.push(V3(X, 0, Z)); ya += (R() - 0.5) * 0.30; X += Math.cos(ya) * len / n; Z += Math.sin(ya) * len / n; }
    for (const p of pts) if (!isClear(p.x, p.z, r + (o.m ?? 0)) || (sol === bark && p.z > -0.05 - r && !o.cross) || (sol !== bark && p.z < r)) return null;
    let a0 = -9, sl = 0; { const h0 = pileAt(pts[0].x, pts[0].z), h1 = pileAt(pts[n].x, pts[n].z); let up = -9; pts.forEach((p, i) => { up = Math.max(up, pileAt(p.x, p.z) - lerp(h0, h1, i / n)); }); pts.forEach((p, i) => { p.y = lerp(h0, h1, i / n) + up * 0.62 + r * 0.75 + 0.25 * r * noise3(i * 0.8, sd, 1); }); }
    const tn = 0.6 + 0.8 * R(), c = [tn * 1.25, tn * 1.02, tn * 0.85]; sol.tube(pts, (f) => r * lerp(1, 0.62, f) * (1 + 0.16 * Math.pow(Math.abs(Math.sin(f * len * 0.9 + sd)), 14)), () => c, { sides: r > 0.25 ? 9 : 6, uvs: [1, 0.22], cap: true, bump: 0.12, seed: sd, rough: 0.9, tr: r > 0.3 ? 0.5 : 0.1 });
    for (let k = 0; k < (len > 5 ? 3 : 1); k++) if (R() < 0.75) { const i = 2 + ((R() * (n - 3)) | 0), p = pts[i], a = yaw + (R() < 0.5 ? 1 : -1) * (0.5 + 0.7 * R()), l = len * (0.10 + 0.24 * R()), up = 0.1 + 0.9 * R(), pp = []; for (let j = 0; j <= 4; j++) pp.push(V3(p.x + Math.cos(a) * l * j / 4, p.y + up * l * j / 4 * 0.6 + 0.05 * noise3(j, sd, 3), p.z + Math.sin(a) * l * j / 4)); if (pp.every(e => isClear(e.x, e.z, 0) && (sol === bark ? e.z < -0.06 : e.z > 0.05))) sol.tube(pp, f => r * lerp(0.6, 0.32, f), () => c, { sides: 5, uvs: [1, 0.3], cap: true, rough: 0.8 }); }
    for (const p of pts) { const a = gmi(p.x, p.z); gPile[a] = Math.max(gPile[a], p.y + r * 0.6); } return pts;
  };
  // the first layer of litter goes below the twigs, the rest on top
  const litter = (list, n, x0, x1, z0, z1, l0, l1, o = {}) => { let k = 0; for (let t = 0; t < n * 6 && k < n; t++) { const x = range(x0, x1), z = o.zp ? z1 - (z1 - z0) * Math.pow(R(), o.zp) : range(z0, z1); const L = l0 + (l1 - l0) * Math.pow(R(), 1.7); const e = dropLeaf(R, x, z, L, o); if (e) { list.push(e); k++; } } };
  litter(near, 90 * K, -33, 35, -13, -0.4, 2.2, 7.5, { zp: 1.4 });
  for (let i = 0; i < 46 * K; i++) twig(bark, range(-32, 33), -Math.pow(R(), 1.3) * 14 - 0.3, range(2.5, 12), range(0.05, 0.22), range(-0.7, 0.7) + (R() < 0.3 ? 1.4 : 0), { m: 0.05 });
  twig(bark, -21.5, -4.1, 21, 0.42, 0.10, {}); twig(bark, 10.5, -7.6, 17, 0.33, -0.22, {}); twig(bark, -16, -1.9, 8, 0.17, 0.25); twig(bark, 24, -8.5, 14, 0.30, 0.35);
  litter(near, 150 * K, -33, 35, -13, -0.4, 1.8, 6.5, { zp: 1.5 }); litter(near, 34 * K, -31, -9.5, -3.4, -0.35, 2.4, 5.5); litter(near, 26 * K, -33, 34, -11, -3, 6, 10.5);
  await tick();
  // broken scraps: everywhere between the leaves, thickest along the glass and at the edges of the trail
  const scraps = (list, n, fn, l0, l1) => { for (let t = 0, k = 0; t < n * 8 && k < n; t++) { const [x, z] = fn(); if (trailD(x, z) < 1.45 || entD(x, z, 0) < 3.5 || entD(x, z, 1) < 2.3) continue; const small = lane(x, z) ? 0.42 : 1, e = dropLeaf(R, x, z, small * (l0 + (l1 - l0) * R() * R()), { free: true, rest: 0.7 }); if (e) { e.cr *= 1.6; list.push(e); k++; } } };
  scraps(scrap, 120 * K, () => [range(-33, -7), -0.02 - 0.9 * R() * R()], 0.5, 2.0); scraps(scrap, 40 * K, () => [range(21, 34), -0.02 - 0.8 * R()], 0.4, 1.4); scraps(scrap, 170 * K, () => [range(-33, 34), -0.04 - 0.5 * R() * R()], 0.25, 1.0);
  scraps(scrap, 190 * K, () => { const p = trail[(R() * trail.length) | 0], s = R() < .5 ? -1 : 1; return [p.x + range(-.5, .5), Math.min(-0.05, p.z + s * range(1.4, 2.7))]; }, 0.35, 1.3); scraps(scrap, 230 * K, () => [range(-33, 35), -0.1 - 10 * Math.pow(R(), 1.5)], 0.5, 2.2);
  scraps(scrapF, 300 * K, () => [range(-14, 32), 0.05 + 7 * Math.pow(R(), 1.6)], 0.4, 2.0);
  { // keep the film's opening view of the trail open: thin the scraps there and lay the rest back on the soil
    const P = V3(), settle = e => { const h = []; for (let a = 0; a <= 6; a++) for (let b = -1; b <= 1; b++) { leafLocal(a / 6, b * 0.85, e, P).applyQuaternion(e.q); h.push(groundH(e.p.x + P.x, e.p.z + P.z) - P.y); } h.sort((p, q) => p - q); e.p.y = h[14] + 0.03; };
    const thin = (L, test, m, k) => { for (let i = L.length - 1; i >= 0; i--) if (test(L[i].p)) { if (i % m < k) L.splice(i, 1); else settle(L[i]); } };
    thin(scrapF, p => lane(p.x, p.z), 5, 4); thin(scrap, p => p.x > 3.2 && p.x < 14.6 && p.z > -0.8, 4, 3);
  }
  litter(far, 260 * K, -78, 78, -40, -11, 5, 13, { zp: 1.3 }); litter(far, 60 * K, 34, 60, -12, -0.5, 4, 9); litter(far, 60 * K, -60, -32, -12, -0.5, 4, 9);
  litter(front, 210 * K, -40, 46, 0.3, 24, 2.4, 9, { zp: 1.6 }); litter(front, 60 * K, -78, 78, 5, 45, 6, 13);
  for (let i = 0; i < 26 * K; i++) twig(barkF, range(-32, 40), 0.5 + 18 * Math.pow(R(), 1.4), range(3, 12), range(0.06, 0.26), range(0, 6.3));
  litter(front, 60 * K, -24, 40, 0.3, 10, 2, 6);
  await tick();

  /* ---- living plants ---- */
  const B = buildPlants(R, solid, live, q), BF = buildPlants(R, solidB, liveFar, q), FR = buildPlants(R, solidF, liveFront, q);
  const lush = [0.9, 1.05, 0.9], lime = [1.45, 1.28, 0.9], deep = [0.62, 0.78, 0.7];
  B.seedling(-24.6, -2.3, 6.4, { leaf: 4.6, tint: lush, lean: [0.12, 0.05], nodes: 4 }); B.seedling(-12.4, -1.7, 3.3, { leaf: 2.6, tint: lime, opposite: true, nodes: 1, from: 0.7 }); B.seedling(-28.4, -4.2, 8.5, { leaf: 5.4, tint: deep });
  B.seedling(-17.8, -5.6, 7.2, { leaf: 4.8, tint: [1.0, 1.0, 0.8], lean: [0.2, 0.1] }); B.seedling(12.2, -5.4, 4.8, { leaf: 3.4, tint: lime, opposite: true, nodes: 2 }); B.seedling(3.9, -5.2, 2.6, { leaf: 2.0, tint: lush, opposite: true, nodes: 1, from: 0.8 });
  B.seedling(7.6, -8.6, 8.4, { leaf: 5.6, tint: lush, lean: [-0.15, 0.1] }); B.seedling(-7.4, -7.8, 6.8, { leaf: 4.4, tint: [1.15, 1.1, 0.9] }); B.seedling(22.2, -6.6, 7.0, { leaf: 4.6, tint: deep });
  for (let i = 0; i < 9 * K; i++) { const x = range(-31, 33), z = range(-9, -3); if (isClear(x, z, 0.4)) B.seedling(x, z, range(1.2, 2.8), { leaf: range(0.9, 1.8), opposite: true, nodes: 1, from: 0.75, tint: R() < 0.5 ? lime : lush }); }
  B.fern(-22.4, -7.6, 8, 11, { tint: [1.1, 1.1, 0.9] }); B.fern(15.8, -10.5, 9, 12, { tint: lush }); B.fern(-31, -7.5, 8, 13, { tint: deep });
  B.grass(-15.2, -2.7, 9 * K, 5.5); B.grass(9.6, -4.9, 10 * K, 4.6); B.grass(-9.3, -4.3, 7 * K, 4.6); B.grass(23.8, -1.0, 8 * K, 4.2); B.grass(-26.8, -1.1, 9 * K, 5.0); B.grass(16.6, -6.4, 8 * K, 7);
  B.rosette(-3.6, -12.5, 6, 9.5, { tint: deep }); B.rosette(26, -13, 6, 11, { tint: lush });
  // overhanging leaves close to the glass, top corners of the wide frame
  B.spray(V3(-33, 11.6, -3.6), V3(0.94, -0.16, 0.22), 11, 6, 5.2, { tint: deep }); B.spray(V3(36, 13.2, -5.5), V3(-0.92, -0.18, 0.12), 12, 6, 5.0, { tint: deep });
  // middle distance
  for (const [x, z, n, L] of [[-10, -22, 9, 17], [21, -24, 9, 19], [38, -20, 8, 18], [-47, -11, 8, 16], [4, -30, 8, 20], [-29, -36, 8, 22], [56, -12, 8, 18]]) BF.fern(x, z, n, L, { tint: BF.tint(0.35) });
  for (const [x, z, n, L] of [[12, -19, 7, 15], [-16, -30, 7, 20], [31, -33, 7, 24], [49, -30, 6, 26], [-52, -26, 7, 22], [62, -20, 6, 22], [-4, -44, 7, 28], [19, -47, 7, 30], [-38, -52, 7, 32], [38, -60, 7, 34], [66, -6, 6, 20], [-68, -7, 6, 20]]) BF.rosette(x, z, n, L, { tint: BF.tint(0.5), tile: R() < 0.8 ? T.green : T.cutB, el0: 0.95, asp: range(0.32, 0.5) });
  for (const [x, y, z, dx, L] of [[-40, 24, -30, 0.9, 13], [24, 25, -36, -0.9, 14], [2, 27, -40, 0.8, 15], [50, 26, -28, -0.8, 14], [-12, 30, -55, 0.9, 18]]) BF.spray(V3(x, y, z), V3(dx, -0.32, 0.15).normalize(), 24, 9, L, { tint: BF.tint(0.4), r: 0.35 });
  for (let i = 0; i < 7; i++) { const x = range(-66, 70), z = range(-60, -26); BF.grass(x, z, 9, range(22, 38), { asp: 0.10, tint: BF.tint(0.4) }); }

  /* ---- the plant the colony is cutting ---- */
  const px = trail[trail.length - 1].x + 0.35, pz = trail[trail.length - 1].z - 0.15, stemPts = []; for (let i = 0; i <= 10; i++) { const f = i / 10; stemPts.push(V3(px - 0.9 * f * f + 0.18 * Math.sin(f * 7), groundH(px, pz) - 0.2 + 9.4 * f, pz - 0.5 * f + 0.15 * Math.sin(f * 5 + 1))); }
  B.stem(stemPts, 0.20, 0.09, B.woodC, B.greenC, 0.03, 4, 8); const sc = new THREE.CatmullRomCurve3(stemPts);
  const P9 = [[0.20, 2.95, 0.12, 5.4, T.cutA, -0.25, 0.05], [0.30, 0.55, 0.05, 5.6, T.cutB, -0.7, 0.2], [0.42, 4.3, 0.15, 6.6, T.cutB, -0.8, 0], [0.50, 2.35, 0.20, 6.8, T.cutA, -0.8, 0.1], [0.60, 5.6, 0.25, 5.8, T.green, -0.7, 0], [0.70, 3.55, 0.35, 6.2, T.cutA, -0.75, -0.1], [0.80, 1.4, 0.45, 5.2, T.green, -0.6, 0], [0.88, 4.7, 0.5, 5.0, T.cutB, -0.6, 0], [0.97, 2.7, 0.75, 4.4, T.green, -0.5, 0], [1.0, 0.2, 0.9, 3.4, T.green, -0.4, 0]];
  let srcLeaf = null; P9.forEach(([f, a, el, L, tile, kl, roll], i) => { const e = B.leaf(sc.getPoint(f), V3(Math.cos(a) * Math.cos(el), Math.sin(el), Math.sin(a) * Math.cos(el)), L, { tile, kl, kc: 0.30, tw: 0.1, roll: roll + (Math.cos(a) > 0 ? 1 : -1) * (i ? 0.62 : 0.30), amp: 0.03 * f * f, phase: 4, asp: tile === T.green ? 0.44 : 0.52, tint: [1.15, 1.12, 0.95] }); if (i === 0) srcLeaf = e; });
  const onLeaf = (e, u, v, P = V3(), N = null) => { leafLocal(u, v, e, P).applyQuaternion(e.q).add(e.p); if (N) { const a = leafLocal(u + .02, v, e, V3()), b = leafLocal(u - .02, v, e, V3()), c = leafLocal(u, v + .04, e, V3()), d = leafLocal(u, v - .04, e, V3()); N.crossVectors(c.sub(d), a.sub(b)).normalize().applyQuaternion(e.q); } return P; };
  const leafSource = { p: V3(), n: V3(), path: [], leaf: srcLeaf }; onLeaf(srcLeaf, 0.66, 0.30, leafSource.p, leafSource.n);
  for (let i = 0; i <= 6; i++) { const p = sc.getPoint(0.03 + 0.17 * i / 6); leafSource.path.push(p.add(V3(-0.17, 0, 0.12))); } for (let i = 1; i <= 8; i++) leafSource.path.push(onLeaf(srcLeaf, 0.66 * i / 8, 0.30 * Math.pow(i / 8, 2)));
  leafSource.onLeaf = (u, v, P, N) => onLeaf(srcLeaf, u, v, P, N);

  /* ---- moss ---- */
  const mP = [], mN = [], mT = [], fP = [], fN = [], fT = [], mPf = [], mNf = [], mTf = [];
  const F0 = o => !!o.front;
  const cushion = (x, z, rad, H, sz0, o = {}) => { const sz = sz0 * 0.84;
    (o.front ? solidF : solid).grid(16, 5, (u, v, P) => { const a = u * TAU, r = v * 0.97, wob = 1 + 0.22 * noise3(Math.cos(a) * 1.3 + x, 2, Math.sin(a) * 1.3 + z); let X = x + Math.cos(a) * r * rad * wob, Z = z + Math.sin(a) * r * rad * (o.sq ?? 0.8) * wob; Z = o.front ? Math.max(Z, 0.12) : Math.min(Z, -0.14); const g = groundH(X, Z); let y = g + (H * (1 + 0.25 * noise3(X * 1.3, 5, Z * 1.3)) - sz * 0.38) * Math.sqrt(Math.max(0, 1 - r * r)) - 0.05; if (trailD(X, Z) < 1.6 || entD(X, Z, 0) < 4.3 || entD(X, Z, 1) < 2.9) y = g - 0.3; P.set(X, y, Z); }, (u, v) => { const k = 0.8 + 0.5 * noise3(u * 30, v * 6, x); return [0.034 * k, 0.040 * k, 0.009 * k]; }, { rough: 1, tr: 0 }); const n = Math.round(rad * rad * Math.PI * (o.dens ?? 30) / (sz * sz) * (F0(o) ? 0.29 : 0.35) * (0.55 + 0.45 * K)), t = o.tint ?? [1, 1, 1], base = pileAt(x, z); for (let i = 0; i < n; i++) { const r = Math.sqrt((i + 0.5) / n), a = i * 2.39996, wob = 1 + 0.22 * noise3(Math.cos(a) * 1.3 + x, 2, Math.sin(a) * 1.3 + z), X = x + Math.cos(a) * r * rad * wob, Z = z + Math.sin(a) * r * rad * (o.sq ?? 0.8) * wob; if (trailD(X, Z) < 1.55 || entD(X, Z, 0) < 4.2 || entD(X, Z, 1) < 2.8) continue; const F = o.front; if (F ? Z < 0.1 : Z > -0.12) continue; const top = Math.sqrt(Math.max(0, 1 - r * r)), g = groundH(X, Z), y = g + H * top * (1 + 0.25 * noise3(X * 1.3, 5, Z * 1.3)) - sz * 0.35, nx = Math.cos(a) * r * 0.9 * H / rad * 1.4, nz = Math.sin(a) * r * 0.9 * H / rad * 1.4, s = sz * (0.82 + 0.5 * R()); const G_ = F ? [mPf, mNf, mTf] : z > -6.5 && x < 20 ? [mP, mN, mT] : [fP, fN, fT]; G_[0].push(X, y, Z, s); G_[1].push(nx + (R() - .5) * .35, 1, nz + (R() - .5) * .35); const b = 0.8 + 0.4 * R(); G_[2].push(t[0] * b, t[1] * b, t[2] * b); const k = gmi(X, Z); gPile[k] = Math.max(gPile[k], y + sz * 0.4); } };
  cushion(-19.6, -1.9, 2.3, 1.15, 0.62); cushion(-22.8, -2.6, 1.5, 0.75, 0.55, { tint: [1.2, 1.1, 0.8] }); cushion(-10.6, -2.6, 1.3, 0.55, 0.42, { tint: [1.1, 1.05, 1] }); cushion(8.6, -6.0, 2.4, 1.0, 0.6); cushion(14.6, -7.2, 1.8, 0.9, 0.6, { tint: [1.2, 1.1, 0.8] }); cushion(-29.5, -2.0, 2.6, 1.2, 0.7); cushion(23.4, -0.9, 1.0, 0.45, 0.4, { tint: [1.15, 1.1, .9] }); cushion(0.4, -7.2, 1.7, 0.7, 0.55); cushion(31.6, -5.6, 2.2, 0.9, 0.6);
  cushion(1.4, 4.0, 2.2, 1.0, 0.6, { front: 1 }); cushion(12.5, 6.4, 2.6, 1.2, 0.65, { front: 1 }); cushion(-9, 4, 2.5, 1.1, 0.65, { front: 1 }); cushion(24, 3.4, 2.0, 0.9, 0.6, { front: 1 });
  { const P = V3(), N2 = V3(); for (let i = 0; i < 850 * K; i++) { const u = 0.55 + 0.43 * R(), a = (R() + R() + R() - 1.5) * 1.15; if (noise3(u * 17, a * 1.5, 4) < 0.16) continue; logP(u, ((a / TAU) + 1) % 1, P); N2.copy(logU).multiplyScalar(Math.cos(a)).addScaledVector(logS, Math.sin(a)); fP.push(P.x, P.y - 0.12, P.z, 0.42 + 0.34 * R()); fN.push(N2.x + (R() - .5) * .4, N2.y + .3, N2.z + (R() - .5) * .4); const b = 0.75 + 0.5 * R(); fT.push(b, b * 1.02, b * 0.9); } }
  // sporophytes on the cushions near the glass
  for (const [x, z, r, H, n] of [[-19.6, -1.9, 1.8, 1.15, 22], [-29.5, -2.0, 2, 1.2, 14], [8.6, -6.0, 1.8, 1.0, 14], [1.4, 4.0, 1.7, 1.0, 14]]) for (let i = 0; i < n; i++) { const a = R() * TAU, rr = r * Math.sqrt(R()), X = x + Math.cos(a) * rr, Z = z + Math.sin(a) * rr * 0.8; if (z < 0 ? Z > -0.3 : Z < 0.3) continue; const y = groundH(X, Z) + H * 0.8 * Math.sqrt(Math.max(0, 1 - (rr / (r * 1.25)) ** 2)), h = range(0.9, 1.7), l = [(R() - .5) * .5, (R() - .5) * .4], pts = []; for (let k = 0; k <= 7; k++) { const f = k / 7; pts.push(V3(X + l[0] * h * f * f + (f > .8 ? (f - .8) * 0.6 : 0), y + h * f - (f > .8 ? (f - .8) * (f - .8) * 6 * h : 0), Z + l[1] * h * f * f)); } (z < 0 ? solid : solidF).tube(pts, f => f > 0.86 ? 0.045 : 0.012, f => f > 0.84 ? [0.20, 0.10, 0.03] : [0.22, 0.060, 0.022], { sides: 4, amp: f => 0.04 * f * f, phase: X, rough: 0.45, tr: 0.8, cap: true }); }

  /* ---- mushrooms, brackets, husks ---- */
  const shroom = (sol, x, z, h, r, o = {}) => {
    const y = o.y ?? pileAt(x, z) - 0.12, l = [(R() - .5) * .35, (R() - .5) * .3], pts = []; for (let i = 0; i <= 7; i++) { const f = i / 7; pts.push(V3(x + l[0] * h * f * f + .04 * Math.sin(f * 6 + x), y + h * f, z + l[1] * h * f * f)); } const c0 = o.stem || [0.10, 0.045, 0.022], c1 = o.stem1 || [0.42, 0.33, 0.22]; sol.tube(pts, f => r * lerp(0.085, 0.06, f), f => [lerp(c0[0], c1[0], f), lerp(c0[1], c1[1], f), lerp(c0[2], c1[2], f)], { sides: 6, rough: 0.5, tr: 0.4 });
    const top = pts[7], tilt = new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), V3(l[0] * .9, 1, l[1] * .9).normalize()), pl = o.pleats ?? 13, dome = o.dome ?? 0.55, col = o.col || [0.62, 0.40, 0.22], sd = R() * 9;
    sol.grid(52, 8, (u, v, P) => { const a = u * TAU, under = v > 0.62, w = under ? 1 - (v - 0.62) / 0.38 : v / 0.62, rr = r * w * (1 + 0.035 * Math.sin(a * 3 + sd)), pleat = 0.055 * r * Math.pow(w, 1.4) * Math.cos(a * pl); let yy = r * dome * (1 - Math.pow(w, 2.1)) - 0.05 * r * Math.exp(-w * w * 60) + pleat; if (under) yy += -0.035 * r - r * 0.05 * (1 - w) + pleat * 0.9 * Math.cos(a * pl) * -1.5 * (1 - w * .4); P.set(Math.cos(a) * rr, yy, Math.sin(a) * rr).applyQuaternion(tilt).add(top); },
      (u, v) => { const under = v > 0.62, w = under ? 1 - (v - .62) / .38 : v / .62, g = 0.5 + 0.5 * Math.cos(u * TAU * pl), k = under ? 0.75 - 0.40 * (1 - g) : lerp(0.34, 0.92, sstep(0, .75, w)) * (0.62 + 0.38 * g) * (0.9 + 0.2 * noise3(u * 60, w * 5, sd)), e = under ? 1 : sstep(0, .55, w); return [col[0] * k, col[1] * k * (under ? 1.1 : lerp(.72, 1, e)), col[2] * k * (under ? 1.2 : lerp(.55, 1, e))]; }, { rough: 0.62, tr: 0.55 });
  };
  const cream = [0.52, 0.40, 0.27], orange = [0.50, 0.19, 0.055], white = [0.60, 0.55, 0.45];
  shroom(solid, -16.4, -2.2, 1.5, 0.52, { col: orange }); shroom(solid, -15.6, -2.75, 1.05, 0.40, { col: orange }); shroom(solid, -16.9, -3.1, 1.9, 0.60, { col: orange }); shroom(solid, 5.9, -4.6, 1.25, 0.36, { col: cream }); shroom(solid, 6.5, -5.0, 0.9, 0.28, { col: cream }); shroom(solid, 6.2, -5.5, 1.6, 0.42, { col: cream });
  shroom(solid, 13.4, -4.9, 1.0, 0.30, { col: white, stem: [.4, .36, .3] }); shroom(solid, -25.9, -1.6, 1.3, 0.34, { col: white, stem: [.4, .36, .3] }); shroom(solid, -25.3, -2.0, 0.9, 0.25, { col: white, stem: [.4, .36, .3] }); shroom(solidF, 27.4, 3.6, 1.3, 0.42, { col: orange }); shroom(solidF, 28.1, 4.1, 0.95, 0.32, { col: orange });
  // bracket fungi on the log
  for (let i = 0; i < 11; i++) { const u = 0.62 + 0.33 * R(), a = -1.15 - 0.75 * R(), P = logP(u, ((a / TAU) + 1) % 1, V3()), out = logU.clone().multiplyScalar(Math.cos(a)).addScaledVector(logS, Math.sin(a)); if (out.z < 0) { out.copy(logU).multiplyScalar(Math.cos(-a)).addScaledVector(logS, Math.sin(-a)); logP(u, -a / TAU, P); } out.y = 0.12; out.normalize(); const s = range(0.5, 1.25), side = V3().crossVectors(V3(0, 1, 0), out).normalize(); solid.grid(18, 10, (uu, v, Q) => { const an = (uu - .5) * Math.PI, w = v < .55 ? v / .55 : 1 - (v - .55) / .45, th = v < .55 ? .16 * (1 - w * w) + .02 * Math.sin(w * 24) : -.16 * (1 - w * w); Q.copy(P).addScaledVector(out, Math.cos(an) * w * s * (1 + .06 * Math.sin(an * 7)) - .1).addScaledVector(side, Math.sin(an) * w * s * 1.1); Q.y += th * s; }, (uu, v) => { const w = v < .55 ? v / .55 : 1, b = .5 + .5 * Math.sin(w * 17), e = sstep(.8, 1, w); return v < .55 ? [lerp(.34 + .1 * b, .72, e), lerp(.14 + .05 * b, .55, e), lerp(.05 + .02 * b, .32, e)] : [.62, .46, .28]; }, { rough: .7, tr: .35 }); }
  // split fruit husks
  const husk = (sol, x, z, s) => { if (!isClear(x, z, s * .6)) return; const y = pileAt(x, z) + s * .30, qh = new THREE.Quaternion().setFromEuler(new THREE.Euler(range(-.9, .9), R() * TAU, range(-.7, .7))), sd = R() * 9; sol.grid(28, 16, (u, v, P) => { const a = u * TAU, inn = v > .5, w = inn ? (1 - v) * 2 : v * 2, th = w * 1.75, rr = s * (inn ? .40 : .5) * (1 + (inn ? 0 : .07 * noise3(Math.cos(a) * 2 + sd, w * 3, Math.sin(a) * 2))) * (1 + .06 * Math.sin(a * 3 + sd) * w); P.set(Math.sin(th) * Math.cos(a) * rr, -Math.cos(th) * rr * 1.25, Math.sin(th) * Math.sin(a) * rr).applyQuaternion(qh); P.x += x; P.y += y; P.z += z; }, (u, v) => { const n = .75 + .5 * noise3(u * 40, v * 5, sd); return v > .5 ? [.20 * n, .115 * n, .06 * n] : [.085 * n, .045 * n, .024 * n]; }, { rough: .6, tr: .1 }); };
  husk(solid, -13.8, -3.5, 1.6); husk(solid, 11.4, -4.3, 1.4); husk(solid, -27.2, -3.2, 1.9); husk(solid, 25.6, -5.4, 1.5); husk(solidF, 5.2, 4.6, 1.6); husk(solidF, 17, 3.2, 1.4);
  await tick();

  /* ---- pebbles, seeds, pellets ---- */
  const gr = { P: [], Q: [], A: [], B: [] }, grF = { P: [], Q: [], A: [], B: [] }, lp = { P: [], Q: [], A: [], B: [] }, lpf = { P: [], Q: [], A: [], B: [] }, lpB = { P: [], Q: [], A: [], B: [] };
  const lumpCols = [[.150, .120, .090], [.205, .165, .120], [.095, .070, .052], [.190, .098, .052], [.235, .200, .160]], seedCols = [[.105, .036, .018], [.050, .024, .014], [.150, .078, .030], [.036, .020, .014], [.120, .062, .028], [.135, .022, .014]];
  const lump = (o, x, z, s, kind) => { const e = kind === 1; _q2.setFromEuler(new THREE.Euler(R() * 6, R() * 6, R() * 6)); const c = (e ? seedCols : kind === 2 ? [[.21, .092, .038], [.26, .116, .048], [.155, .070, .032]] : lumpCols), cc = c[(R() * c.length) | 0]; const y = (kind === 2 ? groundH(x, z) : Math.min(pileAt(x, z), groundH(x, z) + .22)) + s * .38; /* never perched on top of a gap in the litter */ o.P.push(x, y, z, s); o.Q.push(_q2.x, _q2.y, _q2.z, _q2.w); o.A.push(...cc, e ? 0.05 : 0.9 + .6 * R()); o.B.push(R() * 30, e ? .5 : .5 * (.8 + .5 * R()), e ? .85 : .5 * (.7 + .4 * R()), e ? .5 : .5 * (.8 + .5 * R())); };
  for (let i = 0; i < 90 * K; i++) { const x = range(-33, 34), z = -Math.pow(R(), 1.5) * 12 - .2, s = .15 + .75 * Math.pow(R(), 3); if (isClear(x, z, s)) { const b = s > .3 ? lpB : s > .2 ? lp : gr; const pg = pileAt(x, z) - groundH(x, z); if (b === lpB && pg > .45) continue; lump(b, x, z, s, 0); if (b === lpB) { b.A[b.A.length - 1] = 2; b.P[b.P.length - 3] = groundH(x, z) + pg * .5 + s * .10; const k = gmi(x, z); gPile[k] += s * .4; } } }
  for (let i = 0; i < 40 * K; i++) { const x = range(-33, 34), z = -Math.pow(R(), 1.5) * 10 - .3; if (isClear(x, z, .2)) lump(lp, x, z, range(.13, .30), 1); }
  for (let i = 0, k = 0; i < 5000 && k < 260 * K; i++) { const x = range(-10, 31), z = range(-7, -.1), d = trailD(x, z), e0 = entD(x, z, 0), e1 = entD(x, z, 1); const edge = d > 1.05 && d < 1.9 && R() < .5, foot = (e0 > 4.2 && e0 < 7.2) || (e1 > 2.6 && e1 < 4.6); if (!edge && !foot) continue; if (d < 1.0) continue; { const s = range(.07, .24); lump(s < .18 ? gr : lp, x, z, s, 2); } k++; }
  for (let i = 0; i < 280 * K; i++) { const m = i % 3 ? 0 : 1, E = ENTRANCES[m], a = R() * TAU, r = m ? range(1.15, 2.9) : range(1.75, 4.6), x = E.x + Math.cos(a) * r, z = E.z + Math.sin(a) * r, s = .07 + .15 * R() * R(); if (Math.abs(z) < .06 || trailD(x, z) < .5) continue; const o = z < 0 ? gr : grF; lump(o, x, z, s, 2); o.P[o.P.length - 3] = groundH(x, z) + s * .32; }
  for (let i = 0; i < 70 * K; i++) { const x = range(-20, 40), z = .3 + 10 * Math.pow(R(), 1.5), s = .13 + .22 * Math.pow(R(), 2); if (isClear(x, z, s)) lump(lpf, x, z, s, R() < .3 ? 1 : 0); }
  for (let i = 0; i < 80 * K; i++) { const x = range(-6, 30), z = range(.1, 2.5), e0 = entD(x, z, 0), e1 = entD(x, z, 1); if (trailD(x, z) > 1.05 && (trailD(x, z) < 2 || e0 < 7 || e1 < 4.5)) lump(lpf, x, z, range(.07, .24), 2); }

  for (let i = 0; i < 640 * K; i++) { const p = trail[(R() * trail.length) | 0], w = (R() + R() - 1) * 1.9, x = p.x + range(-.4, .4), z = p.z + w, s = .020 + .055 * Math.pow(R(), 2.5); if (entD(x, z, 0) < 2.2 || Math.abs(z) < .03) continue; const o = z < 0 ? gr : grF; lump(o, x, z, s, R() < .72 ? 2 : 0); o.P[o.P.length - 3] = groundH(x, z) + s * .22; }
  // loose spoil lying in the funnels of the entrances, on the real surface of the nest
  try { for (let i = 0; i < 200 * K; i++) { const m = i % 5 ? 1 : 0, E = ENTRANCES[m], a = R() * TAU, r = m ? range(.55, 1.45) : range(1.0, 2.2), x = E.x + Math.cos(a) * r, z = E.z + Math.sin(a) * r; if (z > -.12) continue; let y = groundH(x, z) + .35; const y0 = y - 2.2; while (y > y0 && field(x, y, z) > 0) y -= .03; if (y <= y0) continue; const s = .05 + .17 * R() * R(); lump(gr, x, z, s, 2); gr.P[gr.P.length - 3] = y + s * .25; } } catch (e) { /* no nest */ }
  // front plants (only seen when the ground is closed)
  FR.seedling(-0.8, 3.6, 4.6, { leaf: 3.2, tint: lime, opposite: true, nodes: 2 }); FR.seedling(9.5, 5.6, 7.5, { leaf: 5, tint: lush }); FR.seedling(16, 3.4, 5.5, { leaf: 4, tint: deep }); FR.seedling(-6, 6.5, 8, { leaf: 5, tint: lush }); FR.seedling(25, 4.5, 6.5, { leaf: 4.4, tint: [1.1, 1.1, .9] });
  FR.fern(5.5, 10, 9, 13, { tint: lush }); FR.fern(20, 12, 9, 15, { tint: deep }); FR.fern(-13, 9, 8, 13); FR.fern(36, 8, 9, 16); FR.grass(4.4, 7.4, 10 * K, 5); FR.grass(16.4, 7.4, 8 * K, 5); FR.grass(28, 2.5, 8 * K, 6);
  for (const [x, z, n, L] of [[-2, 22, 7, 22], [30, 24, 7, 24], [14, 36, 7, 30], [-28, 20, 7, 24], [48, 14, 7, 24], [56, 40, 7, 34], [-40, 44, 7, 34]]) FR.rosette(x, z, n, L, { tint: FR.tint(.5), el0: .95, asp: range(.32, .5) });
  for (const [x, y, z, dx, L] of [[-10, 24, 22, .9, 13], [34, 25, 26, -.9, 14]]) FR.spray(V3(x, y, z), V3(dx, -.32, -.2).normalize(), 22, 8, L, { tint: FR.tint(.4), r: .3 });

  /* ---- meshes ---- */
  const gm = groundTexture(), M = makeMaterials(q, gm, tx); await tick();
  const HI = q >= 3 ? [16, 6] : q >= 1 ? [10, 4] : [9, 4], LO = q >= 1 ? [9, 4] : [7, 2];
  const add = (g, m, name) => { m.name = name; m.matrixAutoUpdate = false; g.add(m); return m; };
  add(group, leafMesh(near, ...HI, M.leafM, M.leafD), 'litter'); add(group, leafMesh(scrap, q >= 3 ? 6 : 5, 2, M.leafM, M.leafD), 'scraps'); add(frontGroup, leafMesh(scrapF, 5, 2, M.leafM, M.leafD), 'scrapsFront'); add(group, leafMesh(live, q >= 2 ? 14 : 11, 4, M.leafM, M.leafD), 'plants'); { // drawn as one sorted, soft-edged layer (back to front for a camera on the +z side); the stalks go below the leaves
    const L = [...far, ...liveFar], c = V3(), key = new Map(); for (const o of L) { leafLocal(0.5, 0, o, c).applyQuaternion(o.q); key.set(o, c.z + o.p.z); } L.sort((a, b) => key.get(a) - key.get(b));
    const s = new THREE.Mesh(solidB.geo(), M.solFarM); s.receiveShadow = false; s.frustumCulled = false; s.renderOrder = 1; add(group, s, 'farStems');
    const f = leafMesh(L, q >= 3 ? 8 : 6, 2, M.leafFarM, undefined, true); f.castShadow = f.receiveShadow = false; f.renderOrder = 2; add(group, f, 'farLeaves'); }
  add(frontGroup, leafMesh([...front, ...liveFront], ...(q >= 3 ? [11, 4] : q >= 2 ? [6, 4] : LO), M.leafM, M.leafD), 'frontLeaves');
  { const s = new THREE.Mesh(skinGeo(false, q), M.skinM); s.receiveShadow = true; s.frustumCulled = false; add(group, s, 'floor'); const s2 = new THREE.Mesh(skinGeo(true, q), M.skinM); s2.receiveShadow = true; s2.frustumCulled = false; add(frontGroup, s2, 'floorFront'); }
  const mesh = (sol, mat, dep, g, name) => { const m = new THREE.Mesh(sol.geo(), mat); m.customDepthMaterial = dep; m.castShadow = m.receiveShadow = true; m.frustumCulled = false; add(g, m, name); };
  mesh(bark, M.barkM, M.barkD, group, 'wood'); mesh(barkF, M.barkM, M.barkD, frontGroup, 'woodFront'); mesh(solid, M.solM, M.solD, group, 'stems'); mesh(solidF, M.solM, M.solD, frontGroup, 'stemsFront');
  const icoG = det => { const ico = new THREE.IcosahedronGeometry(1, det); const p = ico.attributes.position, map = new Map(), np = [], ix = []; for (let i = 0; i < p.count; i++) { const k = [p.getX(i), p.getY(i), p.getZ(i)].map(v => v.toFixed(4)).join(); if (!map.has(k)) { map.set(k, np.length / 3); np.push(p.getX(i), p.getY(i), p.getZ(i)); } ix.push(map.get(k)); } ico.deleteAttribute('uv'); ico.setAttribute('position', new THREE.BufferAttribute(new Float32Array(np), 3)); ico.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(np), 3)); ico.setIndex(ix); return ico; };
  const LA = o => [['iPos', o.P, 4], ['iQuat', o.Q, 4], ['iA', o.A, 4], ['iB', o.B, 4]];
  const ico1 = icoG(1); if (lpB.P.length) add(group, instanced(icoG(q >= 1 ? 3 : 1), LA(lpB), lpB.P.length / 4, M.lumpM, M.lumpD), 'stones');
  add(group, instanced(ico1, LA(lp), lp.P.length / 4, M.lumpM, M.lumpD), 'pebbles'); add(frontGroup, instanced(ico1, LA(lpf), lpf.P.length / 4, M.lumpM, M.lumpD), 'pebblesFront');
  const oc = new THREE.IcosahedronGeometry(1, 0), og = new THREE.BufferGeometry(); { const t = (1 + Math.sqrt(5)) / 2, v = [-1, t, 0, 1, t, 0, -1, -t, 0, 1, -t, 0, 0, -1, t, 0, 1, t, 0, -1, -t, 0, 1, -t, t, 0, -1, t, 0, 1, -t, 0, -1, -t, 0, 1], a = new Float32Array(v.map(x => x / Math.hypot(1, t))); og.setAttribute('position', new THREE.BufferAttribute(a, 3)); og.setAttribute('normal', new THREE.BufferAttribute(a.slice(), 3)); og.setIndex([0, 11, 5, 0, 5, 1, 0, 1, 7, 0, 7, 10, 0, 10, 11, 1, 5, 9, 5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1, 8, 3, 9, 4, 3, 4, 2, 3, 2, 6, 3, 6, 8, 3, 8, 9, 4, 9, 5, 2, 4, 11, 6, 2, 10, 8, 6, 7, 9, 8, 1]); oc.dispose(); }
  { const a = add(group, instanced(og, LA(gr), gr.P.length / 4, M.lumpM, M.lumpD), 'grains'); a.castShadow = false; if (grF.P.length) { const b = add(frontGroup, instanced(og, LA(grF), grF.P.length / 4, M.lumpM, M.lumpD), 'grainsFront'); b.castShadow = false; } }
  if (q >= 1) { // dew
    const src = [], RD = rng(808), pick = (e, u, v, s, tip) => src.push([e, u, v, s, tip]), P = V3();
    for (const e of live) { if (e === srcLeaf || e.tile === T.fern || e.p.z < -9) continue; if (e.tile === T.grass) { if (RD() < .30) pick(e, .55 + .3 * RD(), 0, .035 + .03 * RD(), 0); continue; } if (e.L < 1.2) continue; const n = Math.round((RD() * 2.2) * Math.min(1.6, e.L / 3)); for (let k = 0; k < n; k++) { const u = .15 + .7 * RD(), v = (RD() - .5) * 1.2; pick(e, u, v, .035 + .095 * Math.pow(RD(), 2.2), 0); if (RD() < .5) pick(e, u + .05 * (RD() - .5), v + .2 * (RD() - .5), .02 + .03 * RD(), 0); } if (RD() < .28 && (e.tile === T.green)) pick(e, .955, 0, .06 + .05 * RD(), 1); }
    for (const e of near) { if (e.p.z < -5 || RD() > .11) continue; pick(e, .2 + .6 * RD(), (RD() - .5) * .9, .03 + .06 * RD() * RD(), 0); }
    const dry = src.length, fake = (x, y, z) => ({ p: P.set(x, y, z).clone(), L: 0.01, q: new THREE.Quaternion(), tile: 8, asp: .1, kc: .1, kl: .1, tw: 0, cr: 0, seed: 0, live: true, amp: 0, phase: 0, tint: [1, 1, 1], moss: 1 });
    for (let i = 0; i < mP.length; i += 4) if (RD() < .021) pick(fake(mP[i], mP[i + 1] + mP[i + 3] * .98, mP[i + 2]), 0, 0, .022 + .040 * RD() * RD(), 0);
    const L = src.map(a => a[0]), ge = leafMesh(L, 1, 1, M.dewM).geometry, g = new THREE.InstancedBufferGeometry(), b = icoG(1), DR = new Float32Array(src.length * 4), C = ge.attributes.iC.array; src.forEach((a, i) => { DR.set([a[1], a[2], a[3], a[4]], i * 4); const e = a[0], c = e.moss ? [.075, .11, .02] : e.tile >= 8 ? [.05, .10, .018] : [.13, .075, .038]; C.set([c[0] * e.tint[0], c[1] * e.tint[1], c[2] * e.tint[2], 0], i * 4); });
    g.setIndex(b.index); g.setAttribute('position', b.attributes.position); for (const k of ['iPos', 'iQuat', 'iA', 'iB', 'iC', 'iD']) g.setAttribute(k, ge.attributes[k]); g.setAttribute('iDr', new THREE.InstancedBufferAttribute(DR, 4)); g.instanceCount = src.length; const m = new THREE.Mesh(g, M.dewM); m.frustumCulled = false; add(group, m, 'dew');
  }
  const MA = (p, n, t) => [['iPos', p, 4], ['iN', n, 3], ['iTint', t, 3]];
  add(group, instanced(mossShoot(q >= 3 ? 12 : 10, true), MA(mP, mN, mT), mP.length / 4, M.mossM, M.mossD), 'moss'); add(group, instanced(mossShoot(7, false), MA(fP, fN, fT), fP.length / 4, M.mossM, M.mossD), 'mossFar').castShadow = false; add(frontGroup, instanced(mossShoot(8, q >= 1), MA(mPf, mNf, mTf), mPf.length / 4, M.mossM, M.mossD), 'mossFront');

  /* ---- backdrop, bokeh, light shafts, motes ---- */
  const domeM = new THREE.ShaderMaterial({ side: THREE.DoubleSide, depthWrite: true, uniforms: { uP: { value: tx.pano.texture }, uTime: U.uTime, uGain: { value: 1.12 } }, vertexShader: 'varying vec2 vU2; void main(){ vU2=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: `varying vec2 vU2; uniform sampler2D uP; uniform float uTime,uGain; void main(){ vec2 w=vec2(sin(uTime*.23+vU2.y*9.+vU2.x*40.),sin(uTime*.31+vU2.x*55.))*.0009*smoothstep(.05,.4,vU2.y); vec4 c=texture2D(uP,vU2+w); gl_FragColor=vec4(c.rgb*c.rgb*4.*uGain,1.); #include <tonemapping_fragment>\n #include <colorspace_fragment>\n }`.replace(/ #include/g, '\n#include') });
  const a0 = Math.PI - 0.42, a1 = TAU + 0.42; add(group, domeMesh(tx.pano.texture, a0, a1, 79, domeM), 'backdrop'); add(frontGroup, domeMesh(tx.pano.texture, a1 - TAU, a0, 79, domeM), 'backdropFront');
  const additive = (o) => new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, ...o });
  // twinkling out-of-focus gaps in the canopy
  const bokehM = additive({ uniforms: { uTime: U.uTime, uGain: { value: 1 } }, vertexShader: `attribute vec4 iPos; attribute vec4 iCol; varying vec2 vQ; varying vec4 vC; uniform float uTime; void main(){ vQ=position.xy; float tw=.55+.45*sin(uTime*(.5+iCol.a*.9)+iPos.x*3.1+iPos.y); tw*=.75+.25*sin(uTime*1.7+iPos.x*7.); vC=vec4(iCol.rgb*tw,1.); vec3 c=iPos.xyz+vec3(sin(uTime*.6+iPos.y)*.12,cos(uTime*.5+iPos.x)*.08,0.); vec4 mv=modelViewMatrix*vec4(c,1.); mv.xy+=position.xy*iPos.w; gl_Position=projectionMatrix*mv; }`,
    fragmentShader: 'varying vec2 vQ; varying vec4 vC; uniform float uGain; void main(){ float d=length(vQ); float m=smoothstep(1.,.86,d)*(.60+.40*smoothstep(.3,.95,d)); if(m<.003) discard; gl_FragColor=vec4(vC.rgb*m*uGain,1.);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}' });
  const bk = (fr) => { const P = [], C = [], rr = rng(fr ? 91 : 90); for (let i = 0; i < 150; i++) { const a = fr ? lerp(.45, Math.PI - .45, rr()) : lerp(Math.PI - .3, TAU + .3, rr()), el = 0.10 + 0.55 * Math.pow(rr(), 1.5), R0 = 70 + 5 * rr(); if (noise3(a * 5, el * 7, 3) < -0.05) continue; const s = 0.35 + 1.25 * Math.pow(rr(), 1.6), k = 0.05 + 0.34 * Math.pow(rr(), 2.5); P.push(Math.cos(a) * Math.cos(el) * R0, Math.sin(el) * R0, Math.sin(a) * Math.cos(el) * R0, s); const w = rr(); C.push(k * (w < .5 ? 1.0 : .62), k * (w < .5 ? .95 : 1.0), k * (w < .5 ? .50 : .34), rr()); } const g = new THREE.PlaneGeometry(2, 2); g.deleteAttribute('normal'); g.deleteAttribute('uv'); const m = instanced(g, [['iPos', P, 4], ['iCol', C, 4]], P.length / 4, bokehM); m.castShadow = m.receiveShadow = false; m.customDepthMaterial = undefined; m.renderOrder = 3; return m; };
  add(group, bk(false), 'bokeh'); add(frontGroup, bk(true), 'bokehFront');
  // light shafts, quads turning about their axis towards the camera
  const shaftM = additive({ uniforms: { uTime: U.uTime, uGain: { value: 1 } }, vertexShader: `attribute vec4 iPos; attribute vec2 iS; varying vec3 vS; varying float vF,vY; void main(){ vec3 ax=normalize(vec3(-.42,.62,.10)); vec3 c=iPos.xyz+ax*(position.y+.5)*iS.x; vec3 sd=normalize(cross(ax,cameraPosition-c)); vec3 w=c+sd*position.x*iPos.w; vS=vec3(position.x*2.,position.y+.5,iS.y); vY=w.y; vF=smoothstep(7.,26.,length(cameraPosition-w)); gl_Position=projectionMatrix*viewMatrix*vec4(w,1.); }`,
    fragmentShader: `varying vec3 vS; varying float vF,vY; uniform float uTime,uGain; float h(float p){return fract(sin(p*127.1)*43758.5);} float n(float x){float i=floor(x),f=fract(x);f=f*f*(3.-2.*f);return mix(h(i),h(i+1.),f);} void main(){ float e=1.-vS.x*vS.x; e*=e; float x=vS.x*3.+vS.z*17.; float s=n(x+uTime*.05)*.6+n(x*2.7-uTime*.07)*.4; float a=e*smoothstep(.25,.85,s)*smoothstep(0.,.18,vS.y)*smoothstep(1.,.55,vS.y)*vF*smoothstep(-.5,9.,vY); a*=.75+.25*sin(uTime*.2+vS.z*20.); gl_FragColor=vec4(vec3(1.,.94,.62)*a*.17*uGain,1.);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}` });
  { const P = [], S = [], rr = rng(17); for (const [x, z, w, l] of [[-8, -24, 9, 60], [6, -34, 13, 70], [24, -28, 10, 60], [40, -44, 16, 75], [-24, -48, 14, 75], [16, -58, 18, 80], [56, -30, 12, 64], [-44, -34, 11, 64], [30, -14, 6, 46], [-2, -16, 5, 44]]) { P.push(x, -1.5, z, w); S.push(l, rr()); } const g = new THREE.PlaneGeometry(1, 1, 1, 6); g.deleteAttribute('normal'); g.deleteAttribute('uv'); const m = instanced(g, [['iPos', P, 4], ['iS', S, 2]], P.length / 4, shaftM); m.castShadow = m.receiveShadow = false; m.renderOrder = 4; add(group, m, 'shafts'); }
  // pollen, dust, tiny flies
  const moteM = additive({ uniforms: { uTime: U.uTime, uPx: { value: 540 }, uDapT: DAPPLE.uniforms.uDapT, uDapK: DAPPLE.uniforms.uDapK, uGain: { value: 1 } }, vertexShader: `attribute vec4 aP; varying float vA; varying float vK; uniform float uPx; uniform highp float uTime; ${DAPPLE.glsl} void main(){ float s=aP.w; vec3 p=position; float fly=step(.93,s); vK=fly; 
      vec3 dr=vec3(uTime*.22*(s-.35),-uTime*.05*fract(s*7.),uTime*.08*(fract(s*13.)-.5)); vec3 B=vec3(76.,15.,42.); p+=dr*(1.-fly)+.35*vec3(sin(uTime*.5+s*40.),sin(uTime*.37+s*70.),sin(uTime*.43+s*90.))*(1.-fly); p=mix(mod(p-vec3(-38.,.2,-42.),B)+vec3(-38.,.2,-42.),p,fly);
      p+=fly*vec3(3.2*sin(uTime*(.7+s)+s*99.)+.5*sin(uTime*5.3+s*31.),1.4*sin(uTime*(1.1+s)+s*55.)+.35*sin(uTime*6.7+s*77.),2.6*sin(uTime*.9+s*21.)+.4*sin(uTime*5.9+s*13.));
      vec4 mv=viewMatrix*vec4(p,1.); float d=-mv.z; float r=mix(.026,.060,fly)*(.6+fract(s*31.)); gl_PointSize=clamp(r*uPx*projectionMatrix[1][1]/max(d,.01)*1.4,1.3,60.); float cov=min(1.,r*uPx*projectionMatrix[1][1]/max(d,.01)*1.4/1.3); vA=(.25+.75*dappleAt(p))*cov*smoothstep(1.2,4.,d)*(p.z>-.3&&p.y<.6?0.:1.); gl_Position=projectionMatrix*mv; }`,
    fragmentShader: 'varying float vA,vK; uniform float uGain; void main(){ vec2 q=gl_PointCoord*2.-1.; float d=dot(q,q); if(d>1.) discard; float a=(1.-d)*(1.-d); gl_FragColor=vec4(mix(vec3(1.,.93,.68),vec3(1.,.85,.55),vK)*a*vA*1.7*uGain,1.);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}' });
  { const n = Math.round(420 * K), p = [], a = [], rr = rng(5); for (let i = 0; i < n; i++) { const s = rr(); p.push(-38 + 76 * rr(), 0.3 + 15 * rr(), -42 + 42 * rr()); a.push(0, 0, 0, s); } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(p), 3)); g.setAttribute('aP', new THREE.BufferAttribute(new Float32Array(a), 4)); const m = new THREE.Points(g, moteM); m.frustumCulled = false; m.renderOrder = 6; add(group, m, 'motes'); }

  const size = new THREE.Vector2();
  function update(t, dt, camera) { U.uTime.value = t; const rt = renderer.getRenderTarget(); let hpx; if (rt) hpx = rt.height; else { renderer.getDrawingBufferSize(size); hpx = size.y; } moteM.uniforms.uPx.value = hpx * 0.5; if (camera && camera.isPerspectiveCamera) uPxW.value = 2 * Math.tan(camera.fov * Math.PI / 360) / hpx; }
  function dispose() { for (const g of [group, frontGroup]) g.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); if (o.customDepthMaterial) o.customDepthMaterial.dispose(); }); for (const k in tx) tx[k].dispose(); gm.dispose(); }
  return { group, frontGroup, update, trail, leafSource, dispose, textures: tx, materials: { ...M, domeM, bokehM, shaftM, moteM }, _counts: { near: near.length, far: far.length, front: front.length, live: live.length, liveFar: liveFar.length, liveFront: liveFront.length, moss: mP.length / 4, mossFar: fP.length / 4, mossF: mPf.length / 4, lumps: lp.P.length / 4, solid: solid.ix.length / 3, bark: bark.ix.length / 3 } };
}
