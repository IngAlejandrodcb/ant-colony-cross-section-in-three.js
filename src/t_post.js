import * as THREE from 'three';
import { U, lit, rng, noise3, bake } from './core.js'; import { makeRenderer, makeKey, makeEnv } from './harness.js'; import { createPost } from './post.js'; import { createGlass } from './glass.js';
(async () => {
  const q = new URLSearchParams(location.search), Q = +(q.get('q') || 2); const r = makeRenderer(innerWidth, innerHeight, { antialias: false }), scene = new THREE.Scene(); r.toneMapping = THREE.NoToneMapping; scene.background = new THREE.Color(0.30, 0.36, 0.25);
  const key = makeKey(scene, 2048); scene.environment = makeEnv(r); scene.environmentIntensity = 0.6; let glass = null;
  if (q.get('nest')) { const W = await import('./world.js'); const w = await W.buildWorld(r, { quality: +(q.get('wq') || 1) }); scene.add(w.group); }
  else {
    const t = new THREE.Data3DTexture(new Uint8Array([200, 60, 200, 255]), 1, 1, 1); t.format = THREE.RGBAFormat; t.needsUpdate = true; U.uVol.value = t; key.userData.focus(new THREE.Vector3(0, 0, -4), 14);
    // macro still life: soil bed, chitin beads at many depths, glints, fine rods
    const R = rng(5), g = new THREE.PlaneGeometry(60, 70, 300, 350); g.rotateX(-Math.PI / 2); const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i), z = p.getZ(i); p.setY(i, 0.16 * noise3(x * 1.7, 0, z * 1.7) + 0.09 * noise3(x * 4.1, 3, z * 4.1)); } g.computeVertexNormals();
    const det = bake(r, 1024, 1024, 'void main(){float a=fbm2(vUv*40.);vec3 v=voro2(vUv*120.);o=vec4(vec3((.35+.9*a)*(.6+.5*v.z)*smoothstep(0.,.25,v.y-v.x+.1)),1.);}').texture;
    const soil = new THREE.Mesh(g, lit(new THREE.MeshStandardMaterial({ color: new THREE.Color(0.20, 0.09, 0.04), roughness: 0.95 }), { uniforms: { uD: { value: det } }, fragPars: 'uniform sampler2D uD;', color: 'diffuseColor.rgb*=texture2D(uD,vW.xz*.12).rgb*1.6;' })); soil.receiveShadow = true; scene.add(soil);
    const mk = (geo, col, rough, n, f) => { const m = new THREE.InstancedMesh(geo, lit(new THREE.MeshPhysicalMaterial({ color: new THREE.Color(...col), roughness: rough }), {}), n); m.castShadow = m.receiveShadow = true; const o = new THREE.Object3D(); for (let i = 0; i < n; i++) { f(o, i); o.updateMatrix(); m.setMatrixAt(i, o.matrix); } scene.add(m); return m; };
    mk(new THREE.SphereGeometry(1, 40, 24), [0.16, 0.035, 0.012], 0.28, 60, (o, i) => { const s = 0.12 + 0.28 * R(); o.scale.set(s * 1.4, s, s); o.rotation.y = R() * 6; o.position.set((R() - 0.5) * 16, s * 0.75, 3 - 26 * R()); });
    mk(new THREE.CylinderGeometry(0.02, 0.035, 1.4, 8), [0.10, 0.03, 0.012], 0.35, 70, (o, i) => { o.scale.setScalar(1); o.position.set((R() - 0.5) * 14, 0.45, 4 - 24 * R()); o.rotation.set((R() - 0.5) * 1.6, R() * 6, (R() - 0.5) * 1.6); });
    mk(new THREE.SphereGeometry(0.035, 10, 8), [0.9, 0.9, 0.9], 0.05, 500, (o, i) => { o.scale.setScalar(0.4 + R()); o.position.set((R() - 0.5) * 24, 0.05 + 3.4 * R() * R(), 2 - 34 * R()); });
    const em = new THREE.InstancedMesh(new THREE.SphereGeometry(0.03, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(22, 19, 14) }), 60); const o = new THREE.Object3D(); for (let i = 0; i < 60; i++) { o.position.set((R() - 0.5) * 30, 1 + 6 * R(), -14 - 14 * R()); o.updateMatrix(); em.setMatrixAt(i, o.matrix); } scene.add(em);
    // three hero beads in the focus plane
    mk(new THREE.SphereGeometry(1, 64, 40), [0.17, 0.034, 0.012], 0.3, 3, (o, i) => { o.scale.set([0.55, 0.34, 0.42][i], [0.38, 0.32, 0.36][i], 0.36); o.position.set([-0.1, 0.72, -0.85][i], 0.30, [0, 0.12, -0.15][i]); });
  }
  if (q.get('glass')) { glass = createGlass(r, { quality: Q }); scene.add(glass.group); }
  const post = createPost(r, { quality: Q }); post.setSize(innerWidth, innerHeight, 1); const D = { ...post.params }; console.log(JSON.stringify(post.info), JSON.stringify(post.size));
  Object.assign(window, { THREE, U, key, post, glass, scene, r });
  window.shot = ({ cam = [0, 1.6, 8], at = [0, 0.4, 0], fov = 30, js, near = 0.05, p = {}, t = 1, raw, n = 1, noGlass } = {}) => {
    const c = new THREE.PerspectiveCamera(fov, innerWidth / innerHeight, near, 400); c.position.set(...cam); c.lookAt(...at); c.updateMatrixWorld(); if (js) (0, eval)(js);
    if (glass) { glass.setVisible(!noGlass); glass.update(t, c); } Object.assign(post.params, D, p); const t0 = performance.now(); for (let i = 0; i < n; i++) if (raw) { r.setRenderTarget(null); r.render(scene, c); } else post.render(scene, c, t); r.getContext().finish(); return { ms: (performance.now() - t0) / n | 0, tri: r.info.render.triangles, calls: r.info.render.calls, err: r.getContext().getError() };
  };
  window.ready = true;
})().catch(e => { console.error(e.stack || e); window.ready = 'error'; });
