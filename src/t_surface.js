import * as THREE from 'three';
import { U } from './core.js'; import * as World from './world.js'; import { makeRenderer, makeKey, makeEnv } from './harness.js';
import { createPost } from './post.js'; import { createSurface, addDapple, DAPPLE } from './surface.js';
// ?q=1&nest=1   shots: {cam,at,fov,ant:true, dof:[focusDist, strength], t:seconds, focus:[x,y,z,r], tex:'leafC'}
(async () => {
  const q = new URLSearchParams(location.search), Q = +(q.get('q') || 1), r = makeRenderer(innerWidth, innerHeight), scene = new THREE.Scene(); scene.background = new THREE.Color(1, 0, 1);
  let w = null; if (q.get('nest') !== '0') { w = await World.buildWorld(r, { quality: 1 }); scene.add(w.group); addDapple(w.soilMat); } else { const t = new THREE.Data3DTexture(new Uint8Array([200, 60 + 195, 200, 255]), 1, 1, 1); t.needsUpdate = true; U.uVol.value = t; }
  const t0 = performance.now(); const s = await createSurface(r, { quality: Q }); console.log('surface ms', (performance.now() - t0) | 0, JSON.stringify(s._counts)); scene.add(s.group, s.frontGroup); for (const [n, g] of [['group', s.group], ['front', s.frontGroup]]) { let T = 0, C = 0; const l = []; g.traverse(o => { if (o.geometry) { const k = (o.geometry.index ? o.geometry.index.count : 0) / 3 * (o.geometry.instanceCount !== undefined && o.geometry.isInstancedBufferGeometry ? o.geometry.instanceCount : 1); T += k; C++; l.push(o.name + ':' + (k / 1000).toFixed(1)); } }); console.log(n, 'tris', T | 0, 'draws', C, l.join(' ')); }
  const key = makeKey(scene, 2048); scene.environment = makeEnv(r); scene.environmentIntensity = 0.6;
  Object.assign(window, { World, THREE, U, key, S: s, scene, DAPPLE, R: r });
  r.toneMapping = THREE.NoToneMapping; const post = createPost(r, { quality: +(q.get('pq') || 1) }); post.setSize(innerWidth, innerHeight, 1); window.post = post; const oc = new THREE.Camera();
  const tq = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ depthTest: false, uniforms: { t: { value: null }, a: { value: 0 }, win: { value: new THREE.Vector4(0, 0, 1, 1) }, k: { value: 1 } }, vertexShader: 'varying vec2 v;uniform vec4 win;void main(){v=win.xy+uv*win.zw;gl_Position=vec4(position.xy,0.,1.);}', fragmentShader: 'varying vec2 v;uniform sampler2D t;uniform float a,k;void main(){vec4 c=texture2D(t,v);vec3 r=a>.5?mix(vec3(.10,.15,.5),c.rgb,step(.5,c.a)):c.rgb;gl_FragColor=vec4(r*k,1.);}' })); const ts = new THREE.Scene(); ts.add(tq);
  window.shot = ({ cam = [0, -9.5, 62], at = [0, -9.5, 0], fov = 30, js, ant = false, dof, t = 3, focus, tex, win = [0, 0, 1, 1], a = 1, k = 1 } = {}) => {
    if (tex) { tq.material.uniforms.t.value = s.textures[tex].texture; tq.material.uniforms.a.value = a; tq.material.uniforms.k.value = k; tq.material.uniforms.win.value.set(...win); r.setRenderTarget(null); r.render(ts, oc); return {}; }
    const c = new THREE.PerspectiveCamera(fov, innerWidth / innerHeight, 0.05, 400); c.position.set(...cam); c.lookAt(...at); U.uCut.value = ant ? 100 : 0; U.uPov.value = ant ? 1 : 0; s.frontGroup.visible = ant; if (w) w.cap.visible = !ant; if (focus) key.userData.focus(new THREE.Vector3(...focus), focus[3]); else key.userData.focus(new THREE.Vector3(0, -10, 0), 32);
    if (js) (0, eval)(js); const t1 = performance.now(); c.updateMatrixWorld(); s.update(t, 0.016, c); r.info.autoReset = false; r.info.reset(); Object.assign(post.params, { aperture: 0, maxBlur: 26, grain: 0.02 }); if (dof) { post.params.focus = dof[0]; post.params.aperture = dof[1]; } post.render(scene, c, t); const info = { tri: r.info.render.triangles, calls: r.info.render.calls }; r.getContext().finish(); return { ms: (performance.now() - t1) | 0, ...info };
  };
  window.ready = true;
})().catch(e => { console.error(e.stack || e); window.ready = 'error'; });
