import * as THREE from 'three';
import { U } from './core.js'; import * as World from './world.js'; import { makeRenderer, makeKey, makeEnv } from './harness.js';
(async () => {
  const q = new URLSearchParams(location.search); const r = makeRenderer(innerWidth, innerHeight), scene = new THREE.Scene(); scene.background = new THREE.Color(0.30, 0.36, 0.25);
  const t0 = performance.now(); const w = await World.buildWorld(r, { quality: +(q.get('q') || 1), onProgress: (f, l) => console.log(f.toFixed(2), l, (performance.now() - t0) | 0) }); scene.add(w.group);
  const key = makeKey(scene, 2048); scene.environment = makeEnv(r); scene.environmentIntensity = 0.6;
  window.World = World; window.THREE = THREE; window.U = U; window.key = key; window.scene0 = scene;
  window.shot = ({ cam = [0, -10, 62], at = [0, -10, 0], fov = 30, js } = {}) => { const c = new THREE.PerspectiveCamera(fov, innerWidth / innerHeight, 0.05, 400); c.position.set(...cam); c.lookAt(...at); if (js) (0, eval)(js); const t = performance.now(); r.render(scene, c); r.getContext().finish(); return { ms: performance.now() - t, tri: r.info.render.triangles }; };
  window.ready = true;
})().catch(e => { console.error(e.stack || e); window.ready = 'error'; });
