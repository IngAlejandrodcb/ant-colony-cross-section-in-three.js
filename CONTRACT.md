# Living leafcutter colony — shared contract

*Working notes written while the parts were being built. The rules about assigned files and the shared machine no longer apply.*

**Film**: a BBC-style macro documentary of a young leafcutter colony (*Atta cephalotes*, Panama), ground cut open behind glass.
The final product is ONE self-contained index.html (three.js r188 WebGLRenderer inlined, no network, no image files — everything is procedural).
It must look like *photographed macro footage*, not like a game or a clay render. Judge every screenshot against real BBC/Attenborough macro shots.

## Units & space
1 unit = 1 cm. y up, ground ≈ y 0 (`groundH(x,z)` in core.js, includes the entrance mounds). The glass / cut plane is z=0; soil occupies z<0; the section camera sits at z>0 looking toward −z.
Nest region x −27..27, y −26..3.6. Wide shot: camera ≈ (0,−9.5,62), fov 30. Macro shots: camera 4–12 cm from the subject. Ant's view: camera a few mm above the ground inside a tunnel or on the forest floor.
Real sizes: minim worker 0.42, media forager 1.0, major/soldier 1.55, queen 2.8 (body length, cm). Tunnel radius ≈ 0.75–0.95. Chambers in `CHAMBERS` (world.js) with centre c, radii r; floor at y ≈ c.y − 0.68·r.y. Chambers are centred at z ≈ −1, so they are cut open by the glass.

## Files (work ONLY in the files assigned to you; core.js, world.js, harness.js, dev.mjs are shared — read, never edit)
- `src/core.js` — READ IT FIRST. `lit(material, opts)` is mandatory for every lit material: it applies the shared cave/daylight light volume, translucency, haze. `litDepth(opts)` for customDepthMaterial when the vertex shader deforms or fragments are discarded. Also `noise3`, `rng(seed)`, `GLSL_NOISE`, `bake()`, `mergeGeos()`, `U` (shared uniforms: `U.uTime`, `U.uPov`, `U.uCut`…).
- `src/world.js` — `field(x,y,z)` (signed distance, >0 air), `normalAt`, `CHAMBERS`, `DIGS`, `obstacles` (push {c:Vector3,r:[rx,ry,rz],lump,freq} so ants can walk on your solid thing).
- `src/harness.js` — `makeRenderer`, `makeKey` (one warm directional key from upper-left-front with shadows; `key.userData.focus(center,radius)`), `makeEnv` (specular env map). In the final film: scene.environmentIntensity 0.6, AgX-like grade in post, exposure 1.62 (1.25 on the test pages).
- `src/t_world.js` — example test page. `node dev.mjs t_world.js '[{"out":"shots/x.png","cam":[..],"at":[..],"fov":30}]' 960x540 q=1` renders with software WebGL (≈15 s including the nest). Then Read the PNG and LOOK at it critically.

## Rules
- Plain ES modules, `import * as THREE from 'three'`. Deterministic (use `rng`), no Math.random at build time.
- No external assets, no fetch, no fonts. WebGL2, must also run on phones: accept `quality` 0 (phone) .. 3 (high) and scale counts.
- Frame budget: 60 fps at 1080p on an M1-class GPU for everything together. Use instancing. Avoid per-frame allocations. Avoid heavy per-pixel noise loops (>~12 noise taps) in runtime materials: bake into textures with `bake()` or into vertex colours instead.
- Colours in shaders are LINEAR. Beware: too saturated / too bright looks fake. Real soil, leaf and chitin albedos are dark (0.02–0.35).
- Shadows: set castShadow/receiveShadow; objects must look grounded.
- Performance of your own testing: the machine has 4 cores shared by 5 people and rendering is on the CPU. Use 960x540 or smaller, few shots per run, one browser at a time, keep each command under ~60 s, never leave processes running. To avoid paying for the nest build, use your own light test page with a simple soil-coloured floor when the nest is not needed (set `U.uVol` — see below).
- If you render without `buildWorld`, you must give `U.uVol.value` a 1×1×1 `THREE.Data3DTexture(new Uint8Array([200,60,200,255]),1,1,1)` (RGBAFormat, needsUpdate=true), otherwise everything is black.
- Iterate visually: render, look, find the three things that most look CG, fix, repeat — at least 4–6 rounds. Stop when a skeptical viewer would believe the frame.
- Verify zero console errors / shader warnings.
