import http from 'http';
const js = `(()=>{ const real=S.post.render; S.post.render=()=>{}; const out=[]; const V=S.THREE.Vector3; const roles=['forager','gardener','nurse','digger','digger','soldier','waste','attendant','forager','gardener','forager','nurse'];
 const seen=new Set(); if(S.state.mode!=='ant') S.enterAnt(S.sim.ants.find(a=>a.role==='forager')); for(let i=0;i<60;i++) S.frame(1/30);
 for(const r of roles){ const a=S.sim.ants.find(a=>a.role===r&&!seen.has(a.id)&&!a.stay); if(!a) continue; seen.add(a.id); S.enterAnt(a); let pk=0,soil=0,n=0,behind=0,tilt=0,tn=0,jump=0; const d0=new V(),d1=new V(),p0=new V(),u=new V(); let first=true;
  for(let i=0;i<300;i++){ S.frame(1/30); d1.subVectors(S.C.at,S.C.pos).normalize(); if(i>70){ if(!first){ pk=Math.max(pk,d0.angleTo(d1)*30*57.3); jump=Math.max(jump,p0.distanceTo(S.C.pos)); } first=false; n++; const f=S.World.field(S.C.pos.x,S.C.pos.y,S.C.pos.z); if(f<0) soil++; if(a.p.y>0&&a.up.y>.75){ tn++; tilt+=Math.asin(Math.min(1,Math.abs(new V().crossVectors(d1,S.C.up).y)))*57.3; }
     const h=new S.THREE.Matrix4(); S.ants.headAnchor(a,h); u.setFromMatrixPosition(h); if(a.v>.4&&u.sub(S.C.pos).dot(a.fwd)>0.02*a.size) behind++; } d0.copy(d1); p0.copy(S.C.pos); }
  out.push([r,a.item||'-','peak deg/s '+pk.toFixed(0),'inSoil '+soil,'behindEye '+(behind/n*100|0)+'%','maxStep '+jump.toFixed(2),'tilt '+(tn?(tilt/tn).toFixed(0):'-'),'back '+S.ride.cur.toFixed(3)].join('  ')); }
 S.post.render=real; return out; })()`;
const b = JSON.stringify([{ eval: js }]); const rq = http.request({ port: 7003, method: 'POST', path: '/' }, r => { let d = ''; r.on('data', c => d += c); r.on('end', () => console.log(d.replace(/","/g, '\n'))); }); rq.end(b);
