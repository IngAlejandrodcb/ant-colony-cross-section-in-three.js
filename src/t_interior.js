import * as THREE from 'three';
import { U } from './core.js'; import * as World from './world.js'; import { makeRenderer, makeKey, makeEnv } from './harness.js'; import * as I from './interior.js';
(async () => {
  const q = new URLSearchParams(location.search); const r = makeRenderer(innerWidth, innerHeight), scene = new THREE.Scene(); scene.background = new THREE.Color(0.30, 0.36, 0.25);
  document.body.style.background = '#2a1a10'; const w = await World.buildWorld(r, { quality: +(q.get('q') || 1) }); scene.add(w.group);
  const t0 = performance.now(); const int = await I.createInterior(r, { quality: +(q.get('iq') || 2) }); scene.add(int.group); console.log('interior ms', (performance.now() - t0) | 0, JSON.stringify(int.stats));
  const key = makeKey(scene, 2048); scene.environment = makeEnv(r); scene.environmentIntensity = 0.6;
  const head = new THREE.PointLight(0xffe2c0, 0, 0, 2); scene.add(head);
  Object.assign(window, { World, THREE, U, key, int, scene, head, renderer: r });
  window.pov = (p, a) => { U.uCut.value = 100; U.uPov.value = 1; head.intensity = 6; head.position.set(p[0], p[1] + .15, p[2]); };
  window.sec = () => { U.uCut.value = 0; U.uPov.value = 0; head.intensity = 0; };
  window.shot = ({ cam = [0, -10, 62], at = [0, -10, 0], fov = 30, js, pov: P, focus } = {}) => { const c = new THREE.PerspectiveCamera(fov, innerWidth / innerHeight, 0.02, 400); c.position.set(...cam); c.lookAt(...at); sec(); if (P) pov(cam, at);
    key.userData.focus(new THREE.Vector3(...(focus ? at : [0, -10, 0])), focus || 32); let ret; if (js) ret = (0, eval)(js); int.update(1, 0.016); r.info.autoReset = true; const t = performance.now(); r.render(scene, c); r.getContext().finish(); return { ms: (performance.now() - t) | 0, tri: r.info.render.triangles, calls: r.info.render.calls, ret }; };
  window.info=()=>{const f=n=>int.group.getObjectByName(n);const M=new THREE.Matrix4();const d=f('droplets');const L=[];for(let i=0;i<d.count;i++){d.getMatrixAt(i,M);const e=M.elements;L.push([e[12].toFixed(2),e[13].toFixed(2),e[14].toFixed(2),Math.hypot(e[0],e[1],e[2]).toFixed(3)].join());}return L;};
  window.ready = true;
})().catch(e => { console.error(e.stack || e); window.ready = 'error'; });
