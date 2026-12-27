// harness.js — minimal lit scene for developing a module in isolation. window.shot(opts) renders one frame.
import * as THREE from 'three';
import { U } from './core.js';
export function makeRenderer(w, hh, opts = {}) {
  const r = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, ...opts }); r.setPixelRatio(1); r.setSize(w, hh);
  r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap; r.toneMapping = THREE.AgXToneMapping; r.toneMappingExposure = 1.25; document.body.style.margin = 0; document.body.appendChild(r.domElement); return r;
}
/** key light shared by the whole film. focus(center,radius) refits the shadow frustum */
export function makeKey(scene, size = 2048) {
  const key = new THREE.DirectionalLight(new THREE.Color(1.0, 0.90, 0.74), 4.6); key.castShadow = true; key.shadow.mapSize.set(size, size); key.shadow.bias = -0.0006; key.shadow.normalBias = 0.02; key.shadow.radius = 2.2;
  scene.add(key, key.target); const dir = new THREE.Vector3(-0.42, 0.62, 0.66).normalize();
  key.userData.focus = (c, r) => { key.target.position.copy(c); key.position.copy(c).addScaledVector(dir, 60); const s = key.shadow.camera; s.left = s.bottom = -r; s.right = s.top = r; s.near = 1; s.far = 130; s.updateProjectionMatrix(); key.target.updateMatrixWorld(); key.updateMatrixWorld(); };
  key.userData.focus(new THREE.Vector3(0, -10, 0), 32); return key;
}
/** soft studio-forest environment for specular reflections */
export function makeEnv(renderer) {
  const s = new THREE.Scene(); const m = new THREE.ShaderMaterial({ side: THREE.BackSide, vertexShader: 'varying vec3 d;void main(){d=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `varying vec3 d; void main(){ vec3 n=normalize(d); vec3 c=mix(vec3(.10,.075,.05),vec3(.62,.78,.70),smoothstep(-.25,.55,n.y)); c+=vec3(5.,4.4,3.4)*smoothstep(.90,.985,dot(n,normalize(vec3(-.42,.62,.66)))); c+=vec3(1.1,1.15,1.05)*smoothstep(.55,.95,n.y); c+=vec3(.9,.8,.62)*smoothstep(.80,.97,dot(n,normalize(vec3(.75,.15,.65)))); gl_FragColor=vec4(c,1.); }` });
  s.add(new THREE.Mesh(new THREE.SphereGeometry(5, 48, 24), m)); const p = new THREE.PMREMGenerator(renderer); const t = p.fromScene(s, 0.02).texture; p.dispose(); return t;
}
