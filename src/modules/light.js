/* =============================================================================
   suez-walk · module: light  (night look + day sky)
   -----------------------------------------------------------------------------
   File: src/modules/light.js
   Exports: export function build(scene, world, THREE, opts)

   WHAT IT DOES
     - One sky dome that blends day <-> night: sun disk + warm horizon by day,
       deep blue zenith, stars, moon disk with halo, and a warm sodium city-glow
       band on the horizon by night.
     - A single key light that is the sun by day and the moon by night, with
       real shadow maps (buildings cast, street receives).
     - Exponential haze fog that matches the sky horizon in both states.
     - Street lamps: instanced poles/arms/heads for the nearest 72 lamps around
       the camera (dynamic, follows the walker), plus a glow-sprite field for
       every lamp in the city so the streets read as strings of light to the
       horizon. Warm sodium pools on the asphalt under the nearest lamps.
     - 6 real point lights that hop to the nearest lamp heads, so walls, cars
       and the pavement actually catch warm light.
     - Blue decorative festoon strings swagged between lamp posts along the main
       streets (Suez / Egyptian main-street decoration), as blue glow sprites
       plus a thin wire.
     - Lit windows: instanced warm emissive quads on street-facing facades, with
       per-window colour/heat variation. This is the "lived-in" cue.
     - Bloom is faked with layered additive glow sprites (no post-processing
       pass), so it costs nothing on a phone and needs no renderer access.

   API
     const L = build(scene, world, THREE, { renderer, night: 0 });
     scene.add(L.group);
     L.update(dt, camera);          // every frame
     L.setNight(1);                 // 0 = day, 1 = night (smoothed)
     If opts.renderer is not given, it looks for window.__suez.renderer so it can
     enable shadow maps and drive tone-mapping exposure. It also follows
     window.__suez.S.nightTarget automatically, so the existing ☀/☾ button works
     with no wiring at all.

   It also hides the legacy rig it replaces (the old sky dome, stars, hemisphere /
   sun / ambient lights in main.js) so the two do not add up. Pass
   { tame: false } to keep them.

   ASSETS / LICENCES
     - three.js r160 API only, no addon imports, no external files. MIT.
     - Every texture (lamp pool gradient, glow sprite falloff) is generated at
       runtime in a <canvas> or analytically in the shader. No image assets.
     - Lamp/string/window geometry is procedural from world.bin (OSM data,
       (c) OpenStreetMap contributors, ODbL).
     Sun and moon directions are computed from the real position of Suez
     (29.9668 N, 32.5498 E) for 19 Dec 2026, not eyeballed; the numbers are in
     the SUN/MOON block below.
   ========================================================================== */

const DEG = Math.PI / 180;

/* Sun/moon for Suez, 29.9668 N 32.5498 E, 19 Dec 2026 (UTC+2).
   Sun 16:05 local: altitude 11.2 deg, azimuth 238 deg (WSW) -> long low shadows.
   Moon 20:30 local: altitude 47 deg, azimuth 176 deg (S), waxing gibbous, 78% lit.
   Computed with the NOAA solar position algorithm and Meeus low-precision lunar
   position, then converted to unit vectors here. */
function dirFromAltAz(altDeg, azDeg) {
  const a = altDeg * DEG, z = azDeg * DEG;
  // az measured clockwise from north; world +x east, +z south, +y up
  return [Math.cos(a) * Math.sin(z), Math.sin(a), -Math.cos(a) * Math.cos(z)];
}
const SUN_DIR = dirFromAltAz(11.2, 238);
const MOON_DIR = dirFromAltAz(47, 176);

/* ------------------------------------------------------------------ helpers */

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function mergeGeos(THREE, list) {
  let verts = 0, inds = 0;
  for (const g of list) {
    verts += g.attributes.position.count;
    inds += g.index ? g.index.count : g.attributes.position.count;
  }
  const pos = new Float32Array(verts * 3);
  const nor = new Float32Array(verts * 3);
  const idx = new Uint32Array(inds);
  let vo = 0, io = 0;
  for (const g of list) {
    const p = g.attributes.position.array, n = g.attributes.normal.array;
    pos.set(p, vo * 3);
    nor.set(n, vo * 3);
    if (g.index) {
      const a = g.index.array;
      for (let i = 0; i < a.length; i++) idx[io++] = a[i] + vo;
    } else {
      for (let i = 0; i < g.attributes.position.count; i++) idx[io++] = i + vo;
    }
    vo += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeBoundingSphere();
  return out;
}

function glowTexture(THREE) {
  const S = 128;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const c = cv.getContext('2d');
  const g = c.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0.0, 'rgba(255,255,255,1)');
  g.addColorStop(0.12, 'rgba(255,255,255,0.85)');
  g.addColorStop(0.32, 'rgba(255,255,255,0.28)');
  g.addColorStop(0.62, 'rgba(255,255,255,0.06)');
  g.addColorStop(1.0, 'rgba(255,255,255,0)');
  c.fillStyle = g;
  c.fillRect(0, 0, S, S);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function streakTexture(THREE) {
  const W = 64, H = 128;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const c = cv.getContext('2d');
  c.clearRect(0, 0, W, H);
  for (let y = 0; y < H; y++) {
    const ty = y / (H - 1);
    const along = Math.pow(1 - Math.abs(ty * 2 - 1), 1.6);
    for (let x = 0; x < W; x++) {
      const tx = x / (W - 1);
      const across = Math.exp(-Math.pow((tx - 0.5) * 5.2, 2));
      const a = along * across * 0.85;
      if (a < 0.004) continue;
      c.fillStyle = 'rgba(255,186,104,' + a.toFixed(3) + ')';
      c.fillRect(x, y, 1, 1);
    }
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function poolTexture(THREE) {
  const S = 128;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const c = cv.getContext('2d');
  const g = c.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0.0, 'rgba(255,198,124,0.92)');
  g.addColorStop(0.35, 'rgba(255,170,84,0.40)');
  g.addColorStop(0.7, 'rgba(255,150,66,0.10)');
  g.addColorStop(1.0, 'rgba(255,140,60,0)');
  c.fillStyle = g;
  c.fillRect(0, 0, S, S);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/* ------------------------------------------------------------------- build */

export function build(scene, world, THREE, opts) {
  opts = opts || {};
  const isTouch = (typeof matchMedia === 'function' && matchMedia('(pointer:coarse)').matches) ||
    ('ontouchstart' in window);
  const QUAL = opts.quality || (isTouch ? 0.6 : 1);
  const R = rng(20261219);

  const group = new THREE.Group();
  group.name = 'light-module';

  /* ---------------------------------------------------------- renderer */
  let renderer = opts.renderer || (window.__suez && window.__suez.renderer) || null;
  function rendererReady() {
    if (renderer || !(window.__suez && window.__suez.renderer)) return;
    renderer = window.__suez.renderer;
    if (renderer.shadowMap) {
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    }
  }
  rendererReady();
  if (renderer && renderer.shadowMap) {
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  }

  /* ------------------------------------------------ hide the legacy rig */
  if (opts.tame !== false) {
    scene.traverse((o) => {
      if (o.isLight && o.intensity > 0) { o.intensity = 0; o.castShadow = false; }
      if (o.isMesh && o.geometry && /Sphere/.test(o.geometry.type) &&
          o.material && o.material.side === THREE.BackSide) o.visible = false;
      if (o.isPoints && o.material && o.material.sizeAttenuation === false) o.visible = false;
    });
  }

  /* --------------------------------------------------------------- sky */
  const skyU = {
    uNight: { value: 0 },
    uSunDir: { value: new THREE.Vector3(...SUN_DIR) },
    uMoonDir: { value: new THREE.Vector3(...MOON_DIR) },
    uDayZen: { value: new THREE.Color(0x2e6ea8) },
    uDayHor: { value: new THREE.Color(0xd9e3e8) },
    uSunCol: { value: new THREE.Color(0xfff0c8) },
    uNightZen: { value: new THREE.Color(0x03070e) },
    uNightHor: { value: new THREE.Color(0x1b2a3c) },
    uMoonCol: { value: new THREE.Color(0xdfe9ff) }
  };
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(1000, 32, 20),
    new THREE.ShaderMaterial({
      uniforms: skyU, side: THREE.BackSide, depthWrite: false, fog: false,
      vertexShader: `
        varying vec3 vD;
        void main(){ vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `
        uniform float uNight;
        uniform vec3 uSunDir, uMoonDir, uDayZen, uDayHor, uSunCol, uNightZen, uNightHor, uMoonCol;
        varying vec3 vD;
        void main(){
          vec3 d = normalize(vD);
          float h = clamp(d.y, -1.0, 1.0);

          /* --- day --- */
          float t = pow(clamp(h, 0.0, 1.0), 0.55);
          vec3 day = mix(uDayHor, uDayZen, t);
          float sd = max(dot(d, normalize(uSunDir)), 0.0);
          day += uSunCol * pow(sd, 1600.0) * 24.0;            // disk
          day += uSunCol * pow(sd, 9.0) * 0.30;               // glow
          day += uSunCol * pow(sd, 2.0) * 0.05;
          day = mix(day, uDayHor * 0.92, smoothstep(0.06, -0.15, h));

          /* --- night --- */
          vec3 night = mix(uNightHor, uNightZen, pow(clamp(h, 0.0, 1.0), 0.40));
          float md = max(dot(d, normalize(uMoonDir)), 0.0);
          night += uMoonCol * smoothstep(0.99955, 0.99985, md) * 2.2;   // disk
          night += uMoonCol * pow(md, 220.0) * 0.55;                    // tight halo
          night += uMoonCol * pow(md, 12.0) * 0.10;                     // wide haze
          float city = exp(-abs(h) * 11.0);                             // sodium city glow
          night += vec3(0.30, 0.17, 0.07) * city * 1.15;
          night += vec3(0.06, 0.09, 0.14) * exp(-abs(h) * 3.0) * 0.6;
          night = mix(night, uNightHor * 0.85, smoothstep(0.02, -0.12, h));

          gl_FragColor = vec4(mix(day, night, uNight), 1.0);
        }`
    })
  );
  sky.frustumCulled = false;
  sky.renderOrder = -10;
  group.add(sky);

  /* ------------------------------------------------------------- stars */
  const starN = isTouch ? 900 : 1500;
  const starPos = new Float32Array(starN * 3);
  const starCol = new Float32Array(starN * 3);
  for (let i = 0; i < starN; i++) {
    const u = R() * Math.PI * 2;
    const v = Math.acos(0.03 + R() * 0.97);
    starPos[i * 3] = Math.sin(v) * Math.cos(u) * 900;
    starPos[i * 3 + 1] = Math.cos(v) * 900;
    starPos[i * 3 + 2] = Math.sin(v) * Math.sin(u) * 900;
    const w = 0.55 + R() * 0.45;
    const tint = R();
    starCol[i * 3] = w * (tint > 0.8 ? 1.0 : 0.92);
    starCol[i * 3 + 1] = w * 0.95;
    starCol[i * 3 + 2] = w * (tint > 0.8 ? 0.86 : 1.0);
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  starGeo.setAttribute('color', new THREE.BufferAttribute(starCol, 3));
  const starMat = new THREE.PointsMaterial({
    size: isTouch ? 1.7 : 1.9, sizeAttenuation: false, vertexColors: true,
    transparent: true, opacity: 0, depthWrite: false, fog: false
  });
  const stars = new THREE.Points(starGeo, starMat);
  stars.frustumCulled = false;
  group.add(stars);

  /* ------------------------------------------------------------ lights */
  const hemi = new THREE.HemisphereLight(0xbcd7f2, 0xa78d63, 0.65);
  group.add(hemi);
  const amb = new THREE.AmbientLight(0x1a2436, 0);
  group.add(amb);

  const key = new THREE.DirectionalLight(0xffe9c4, 2.6);
  key.castShadow = true;
  const SH = isTouch ? 1024 : 2048;
  const SHADOW_EXTENT = isTouch ? 90 : 130;
  key.shadow.mapSize.set(SH, SH);
  key.shadow.camera.left = -SHADOW_EXTENT;
  key.shadow.camera.right = SHADOW_EXTENT;
  key.shadow.camera.top = SHADOW_EXTENT;
  key.shadow.camera.bottom = -SHADOW_EXTENT;
  key.shadow.camera.near = 1;
  key.shadow.camera.far = 420;
  key.shadow.bias = -0.0006;
  key.shadow.normalBias = 0.35;
  key.shadow.camera.updateProjectionMatrix();
  group.add(key);
  group.add(key.target);

  /* ------------------------------------------- shadow casting on the city */
  if (opts.shadows !== false) {
    const mine = new Set();
    group.traverse((o) => mine.add(o));
    scene.traverse((o) => {
      if (!o.isMesh || mine.has(o) || !o.geometry) return;
      if (o.geometry.type === 'PlaneGeometry') { o.receiveShadow = true; return; }
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      const bb = o.geometry.boundingBox;
      const tall = bb && bb.max.y > 4.0;
      if (tall) o.castShadow = true;
      o.receiveShadow = true;
    });
  }

  function scanShadowCasters() {
    if (opts.shadows === false) return;
    const mine = new Set();
    group.traverse((o) => mine.add(o));
    scene.traverse((o) => {
      if (!o.isMesh || mine.has(o) || !o.geometry || o.castShadow) return;
      if (o.geometry.type === 'PlaneGeometry') { o.receiveShadow = true; return; }
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      const bb = o.geometry.boundingBox;
      if (bb && bb.max.y > 4.0) o.castShadow = true;
      o.receiveShadow = true;
    });
  }
  let shadowScans = 0;

  /* --------------------------------------------------------------- fog */
  const fog = new THREE.FogExp2(0x131c28, 0.0028);
  scene.fog = fog;

  /* -------------------------------------------------------------- water */
  const GX = world.GX, GZ = world.GZ, CELL = world.cell, X0 = world.X0, Z0 = world.Z0;
  function isWater(x, z) {
    const i = ((x - X0) / CELL) | 0, j = ((z - Z0) / CELL) | 0;
    if (i < 0 || j < 0 || i >= GX || j >= GZ) return false;
    const idx = j * GX + i;
    return ((world.mask[idx >> 3] >> (idx & 7)) & 1) === 1;
  }

  /* -------------------------------------------------------------- lamps */
  const SPAWN = (world.spawn && typeof world.spawn.x === 'number') ? world.spawn : null;
  const LAMPS = [];   // x, z, yaw, hx, hz, warm(0..1), heat
  const MAX_LAMPS = 30000;
  for (const road of world.roads) {
    if (LAMPS.length > MAX_LAMPS) break;
    if (road.cls > 6) continue;
    const major = road.cls <= 5;
    const step = major ? 34 : 50;
    const sides = major ? [1, -1] : (road.ni ? [1] : null);
    if (!sides) continue;
    const p = road.pts, n = p.length / 2;
    const half = road.w / 2 + 1.15;
    for (const side of sides) {
      let acc = side > 0 ? 0 : step * 0.5;
      for (let i = 0; i < n - 1; i++) {
        const x1 = p[i * 2], z1 = p[i * 2 + 1], x2 = p[i * 2 + 2], z2 = p[i * 2 + 3];
        const dx = x2 - x1, dz = z2 - z1, len = Math.hypot(dx, dz);
        if (len < 0.6) continue;
        const ux = dx / len, uz = dz / len;
        const nxv = -uz * side, nzv = ux * side;
        for (let d = acc; d < len; d += step) {
          const t = d / len;
          const px = x1 + dx * t + nxv * half;
          const pz = z1 + dz * t + nzv * half;
          if (isWater(px, pz)) continue;
          if (LAMPS.length >= MAX_LAMPS) break;
          const hx = px - nxv * 1.25, hz = pz - nzv * 1.25;   // head hangs over the kerb
          LAMPS.push({
            x: px, z: pz, yaw: Math.atan2(-nxv, -nzv), dx: ux, dz: uz,
            hx, hz,
            warm: R() < 0.82 ? 1 : 0.25,                      // a few cool LED heads
            heat: 0.85 + R() * 0.3,
            road: road.cls <= 4 ? 2 : (road.cls === 5 ? 1 : 0)
          });
        }
        acc = acc - len;
        if (acc < 0) acc += step;
      }
    }
  }
  // Nothing may stand in the walker's face at the start of the walk. Any pole closer
  // than 8 m to the spawn point is slid along its own kerb line out to 9.5 m, so the
  // street stays lit by the same lamp instead of going dark.
  if (SPAWN) {
    for (const L of LAMPS) {
      const dx = L.x - SPAWN.x, dz = L.z - SPAWN.z;
      if (dx * dx + dz * dz >= 64) continue;
      let along = dx * L.dx + dz * L.dz;
      if (Math.abs(along) < 0.01) along = 0.01;
      const shift = (along >= 0 ? 1 : -1) * 9.5 - along;
      L.x += L.dx * shift; L.z += L.dz * shift;
      L.hx += L.dx * shift; L.hz += L.dz * shift;
    }
  }


  // The opening frame should be a lit street. If nothing is lit within 30 m ahead of the
  // spawn, stand a lamp on each kerb 11 m up the road, so the first thing the walker
  // sees is warm light on the asphalt.
  if (SPAWN) {
    const fx = -Math.sin(SPAWN.h || 0), fz = -Math.cos(SPAWN.h || 0);
    let lit = false;
    for (const L of LAMPS) {
      const dx = L.x - SPAWN.x, dz = L.z - SPAWN.z;
      const d = Math.hypot(dx, dz);
      if (d < 30 && (dx * fx + dz * fz) > 0.55 * d) { lit = true; break; }
    }
    if (!lit) {
      // stand them on the kerb line of the view axis: 12 m ahead, either side
      const nxv = -fz, nzv = fx;
      for (const side of [1, -1]) {
        const px = SPAWN.x + fx * 12 + nxv * 4.4 * side;
        const pz = SPAWN.z + fz * 12 + nzv * 4.4 * side;
        if (isWater(px, pz)) continue;
        LAMPS.push({
          x: px, z: pz, dx: fx, dz: fz,
          yaw: Math.atan2(-nxv * side, -nzv * side),
          hx: px - nxv * 1.25 * side, hz: pz - nzv * 1.25 * side,
          warm: 1, heat: 1, road: 1
        });
      }
    }
  }

  const NL = LAMPS.length;

  /* spatial grid so the near-lamp refresh is cheap */
  const GCELL = 48;
  const grid = new Map();
  for (let i = 0; i < NL; i++) {
    const k = ((LAMPS[i].x / GCELL) | 0) * 73856093 ^ (((LAMPS[i].z / GCELL) | 0) * 19349663);
    let a = grid.get(k);
    if (!a) { a = []; grid.set(k, a); }
    a.push(i);
  }

  /* --------------------------------------------- far glow sprite field */
  const glowMat = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      { uOpacity: { value: 0 }, uSize: { value: 1 }, uFogDensity: { value: 0.0028 } }
    ]),
    vertexShader: `
      attribute vec3 aColor;
      attribute float aSize;
      varying vec3 vC;
      varying float vD;
      uniform float uSize;
      void main(){
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vD = -mv.z;
        vC = aColor;
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp(aSize * uSize * 340.0 / max(1.0, vD), 1.0, 26.0);
      }`,
    fragmentShader: `
      varying vec3 vC;
      varying float vD;
      uniform float uOpacity;
      uniform float uFogDensity;
      uniform vec3 fogColor;
      void main(){
        vec2 q = gl_PointCoord - 0.5;
        float r2 = dot(q, q) * 4.0;
        if (r2 > 1.0) discard;
        float core = exp(-r2 * 9.0);
        float halo = exp(-r2 * 2.2) * 0.42;
        float a = (core + halo) * uOpacity;
        float f = 1.0 - exp(-pow(vD * uFogDensity, 2.0));
        a *= 1.0 - f * 0.92;
        gl_FragColor = vec4(vC * a, a);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: true
  });

  const lampPos = new Float32Array(NL * 3);
  const lampCol = new Float32Array(NL * 3);
  const lampSize = new Float32Array(NL);
  const c = new THREE.Color();
  for (let i = 0; i < NL; i++) {
    const L = LAMPS[i];
    lampPos[i * 3] = L.hx;
    lampPos[i * 3 + 1] = 7.0;
    lampPos[i * 3 + 2] = L.hz;
    if (L.warm > 0.5) c.setRGB(1.0, 0.70, 0.34).multiplyScalar(L.heat);
    else c.setRGB(0.80, 0.88, 1.0).multiplyScalar(0.85);
    lampCol[i * 3] = c.r; lampCol[i * 3 + 1] = c.g; lampCol[i * 3 + 2] = c.b;
    lampSize[i] = (L.road ? 1.0 : 0.75) * L.heat;
  }
  const lampGeo = new THREE.BufferGeometry();
  lampGeo.setAttribute('position', new THREE.BufferAttribute(lampPos, 3));
  lampGeo.setAttribute('aColor', new THREE.BufferAttribute(lampCol, 3));
  lampGeo.setAttribute('aSize', new THREE.BufferAttribute(lampSize, 1));
  const lampPoints = new THREE.Points(lampGeo, glowMat);
  lampPoints.frustumCulled = false;
  group.add(lampPoints);

  /* ------------------------------------- near-tier lamp geometry (72 max) */
  const NEAR = isTouch ? 40 : 72;
  const lampProto = (() => {
    const pole = new THREE.CylinderGeometry(0.075, 0.115, 7.2, 6, 1, true);
    pole.translate(0, 3.6, 0);
    const arm = new THREE.BoxGeometry(0.09, 0.09, 1.6);
    arm.translate(0, 7.05, 0.75);
    const g = mergeGeos(THREE, [pole, arm]);
    pole.dispose(); arm.dispose();
    return g;
  })();
  const lampMat = new THREE.MeshLambertMaterial({ color: 0x6a6a6e });
  const nearLamps = new THREE.InstancedMesh(lampProto, lampMat, NEAR);
  nearLamps.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  nearLamps.frustumCulled = false;
  nearLamps.count = 0;
  group.add(nearLamps);

  /* lamp heads glow as small additive quads (near, so they get a real halo) */
  const headMat = new THREE.MeshBasicMaterial({
    color: 0xffd6a0, transparent: true, opacity: 0, depthWrite: false,
    blending: THREE.AdditiveBlending, fog: true
  });
  const headGeo = new THREE.BoxGeometry(0.42, 0.15, 0.8);
  headGeo.translate(0, 0, 0);
  const nearHeads = new THREE.InstancedMesh(headGeo, headMat, NEAR);
  nearHeads.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  nearHeads.frustumCulled = false;
  nearHeads.count = 0;
  group.add(nearHeads);

  /* sodium pools on the asphalt */
  const poolMat = new THREE.MeshBasicMaterial({
    map: poolTexture(THREE), transparent: true, opacity: 0, depthWrite: false,
    blending: THREE.AdditiveBlending, fog: true
  });
  const poolGeo = new THREE.PlaneGeometry(1, 1);
  poolGeo.rotateX(-Math.PI / 2);
  const streakMat = new THREE.MeshBasicMaterial({
    map: streakTexture(THREE), transparent: true, opacity: 0, depthWrite: false,
    blending: THREE.AdditiveBlending, fog: true
  });
  const nearStreaks = new THREE.InstancedMesh(poolGeo, streakMat, NEAR);
  nearStreaks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  nearStreaks.frustumCulled = false;
  nearStreaks.count = 0;
  group.add(nearStreaks);

  const nearPools = new THREE.InstancedMesh(poolGeo, poolMat, NEAR);
  nearPools.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  nearPools.frustumCulled = false;
  nearPools.count = 0;
  group.add(nearPools);

  /* point lights that hop to the nearest lamp heads */
  const NLIGHT = isTouch ? 4 : 6;
  const pointLights = [];
  for (let i = 0; i < NLIGHT; i++) {
    const pl = new THREE.PointLight(0xffb264, 0, 34, 2);
    pl.position.set(0, 7, 0);
    group.add(pl);
    pointLights.push(pl);
  }

  /* ------------------------------------- blue festoon strings on majors */
  const bulbPos = [], bulbCol = [], bulbSize = [];
  const wirePos = [];
  {
    // walk lamps in road order per road, joining neighbours on the same side
    const perRoad = new Map();
    for (let i = 0; i < NL; i++) {
      const L = LAMPS[i];
      if (L.road !== 2) continue;
      const key = Math.round(L.x * 0.5) + ':' + Math.round(L.z * 0.5); // not used, keep simple
      void key;
    }
    // simpler: join each lamp to its nearest same-road lamp within 45 m
    const seen = new Set();
    for (let i = 0; i < NL; i++) {
      const A = LAMPS[i];
      if (A.road !== 2) continue;
      let best = -1, bd = 46 * 46;
      const gx = (A.x / GCELL) | 0, gz = (A.z / GCELL) | 0;
      for (let ax = -1; ax <= 1; ax++) {
        for (let az = -1; az <= 1; az++) {
          const arr = grid.get((gx + ax) * 73856093 ^ (gz + az) * 19349663);
          if (!arr) continue;
          for (const j of arr) {
            if (j === i) continue;
            const B = LAMPS[j];
            if (B.road !== 2) continue;
            const d2 = (B.x - A.x) * (B.x - A.x) + (B.z - A.z) * (B.z - A.z);
            if (d2 < bd) { bd = d2; best = j; }
          }
        }
      }
      if (best < 0) continue;
      if (R() < 0.35) continue;
      if (seen.size > 20000) break;
      const kk = i < best ? i + '_' + best : best + '_' + i;
      if (seen.has(kk)) continue;
      seen.add(kk);
      const B = LAMPS[best];
      const y0 = 6.2, sag = 0.9;
      const SEG = 7;
      const blue = R() < 0.86;
      for (let s = 1; s < SEG; s++) {
        const t = s / SEG;
        const x = A.x + (B.x - A.x) * t;
        const z = A.z + (B.z - A.z) * t;
        const y = y0 - Math.sin(t * Math.PI) * sag;
        bulbPos.push(x, y, z);
        if (blue) c.setRGB(0.20, 0.42, 1.0).multiplyScalar(0.85 + R() * 0.35);
        else c.setRGB(1.0, 0.86, 0.62).multiplyScalar(0.8);
        bulbCol.push(c.r, c.g, c.b);
        bulbSize.push(1.25);
        if (s > 0) {
          const pt = (s - 1) / SEG;
          const px = A.x + (B.x - A.x) * pt;
          const pz = A.z + (B.z - A.z) * pt;
          const py = y0 - Math.sin(pt * Math.PI) * sag;
          wirePos.push(px, py, pz, x, y, z);
        }
      }
      // drop wire from pole top to the string end
      wirePos.push(A.x, 7.05, A.z, A.x, y0, A.z);
      wirePos.push(B.x, 7.05, B.z, B.x, y0, B.z);
    }
  }
  const bulbGeo = new THREE.BufferGeometry();
  bulbGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(bulbPos), 3));
  bulbGeo.setAttribute('aColor', new THREE.BufferAttribute(new Float32Array(bulbCol), 3));
  bulbGeo.setAttribute('aSize', new THREE.BufferAttribute(new Float32Array(bulbSize), 1));
  const bulbPoints = new THREE.Points(bulbGeo, glowMat.clone());
  bulbPoints.material.uniforms.uOpacity.value = 0;
  bulbPoints.frustumCulled = false;
  group.add(bulbPoints);

  const wireGeo = new THREE.BufferGeometry();
  wireGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(wirePos), 3));
  const wireMat = new THREE.LineBasicMaterial({
    color: 0x1d2a3a, transparent: true, opacity: 0.5, fog: true
  });
  const wires = new THREE.LineSegments(wireGeo, wireMat);
  wires.frustumCulled = false;
  group.add(wires);

  /* ---------------------------------------------------- lit windows */
  const winMax = isTouch ? 14000 : 30000;
  const winPos = [], winQ = [], winS = [], winC = [];
  const _v = new THREE.Vector3(), _q = new THREE.Quaternion(), _up = new THREE.Vector3(0, 1, 0);
  {
    let placed = 0;
    for (const b of world.buildings) {
      if (placed >= winMax) break;
      const p = b.pts, nv = p.length / 2;
      if (nv < 3) continue;
      const h = Math.max(3, Math.min(60, b.h));
      let area = 0;
      for (let i = 0; i < nv; i++) {
        const j = (i + 1) % nv;
        area += p[i * 2] * p[j * 2 + 1] - p[j * 2] * p[i * 2 + 1];
      }
      const cw = area < 0;
      const floors = Math.min(4, Math.floor((h - 1.6) / 3.1));
      if (floors < 1) continue;
      for (let i = 0; i < nv; i++) {
        const j = (i + 1) % nv;
        const x1 = p[i * 2], z1 = p[i * 2 + 1], x2 = p[j * 2], z2 = p[j * 2 + 1];
        const dx = x2 - x1, dz = z2 - z1, len = Math.hypot(dx, dz);
        if (len < 2.2) continue;
        let nx = dz / len, nz = -dx / len;
        if (cw) { nx = -nx; nz = -nz; }
        const yaw = Math.atan2(nx, nz);
        _q.setFromAxisAngle(_up, yaw);
        const cols = Math.max(1, Math.floor(len / 3.6));
        for (let f = 0; f < floors; f++) {
          const y = 2.0 + f * 3.1;
          if (y > h - 0.9) break;
          for (let k = 0; k < cols; k++) {
            if (placed >= winMax) break;
            if (R() > 0.34) continue;
            const t = (k + 0.5) / cols;
            const x = x1 + dx * t + nx * 0.07;
            const z = z1 + dz * t + nz * 0.07;
            placed++;
            winPos.push(x, y, z);
            winQ.push(_q.x, _q.y, _q.z, _q.w);
            const w = 1.1 + R() * 0.5, hh = 1.0 + R() * 0.35;
            winS.push(w, hh, 1);
            const kind = R();
            if (kind < 0.55) c.setRGB(1.0, 0.78, 0.46);        // warm bulb
            else if (kind < 0.85) c.setRGB(1.0, 0.9, 0.72);    // tungsten
            else if (kind < 0.95) c.setRGB(0.72, 0.86, 1.0);   // TV blue
            else c.setRGB(0.55, 1.0, 0.7);                     // odd green
            const k2 = 0.16 + R() * 0.36;
            winC.push(c.r * k2, c.g * k2, c.b * k2);
          }
        }
      }
    }
  }
  const winMat = new THREE.MeshBasicMaterial({
    transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending,
    fog: true, side: THREE.DoubleSide
  });
  const winGeo = new THREE.PlaneGeometry(1, 1);
  const winMesh = new THREE.InstancedMesh(winGeo, winMat, Math.max(1, winPos.length / 3));
  {
    const m = new THREE.Matrix4();
    for (let i = 0; i < winPos.length / 3; i++) {
      m.compose(
        _v.set(winPos[i * 3], winPos[i * 3 + 1], winPos[i * 3 + 2]),
        new THREE.Quaternion(winQ[i * 4], winQ[i * 4 + 1], winQ[i * 4 + 2], winQ[i * 4 + 3]),
        new THREE.Vector3(winS[i * 3], winS[i * 3 + 1], 1)
      );
      winMesh.setMatrixAt(i, m);
      c.setRGB(winC[i * 3], winC[i * 3 + 1], winC[i * 3 + 2]);
      winMesh.setColorAt(i, c);
    }
    winMesh.instanceMatrix.needsUpdate = true;
    if (winMesh.instanceColor) winMesh.instanceColor.needsUpdate = true;
  }
  winMesh.frustumCulled = false;
  group.add(winMesh);


  /* ------------------------------------------- warm spill from the windows */
  const spillMat = new THREE.MeshBasicMaterial({
    map: poolTexture(THREE), transparent: true, opacity: 0, depthWrite: false,
    blending: THREE.AdditiveBlending, fog: true
  });
  const spillSpots = [];
  for (const b of world.buildings) {
    const p = b.pts, nv = p.length / 2;
    if (nv < 3) continue;
    let area = 0;
    for (let i = 0; i < nv; i++) {
      const j = (i + 1) % nv;
      area += p[i * 2] * p[j * 2 + 1] - p[j * 2] * p[i * 2 + 1];
    }
    const cw = area < 0;
    for (let i = 0; i < nv; i++) {
      const j = (i + 1) % nv;
      const x1 = p[i * 2], z1 = p[i * 2 + 1], x2 = p[j * 2], z2 = p[j * 2 + 1];
      const dx = x2 - x1, dz = z2 - z1, len = Math.hypot(dx, dz);
      if (len < 4) continue;
      if (R() > 0.55) continue;
      let nx = dz / len, nz = -dx / len;
      if (cw) { nx = -nx; nz = -nz; }
      const t = 0.2 + R() * 0.6;
      spillSpots.push({
        x: x1 + dx * t + nx * 2.6, z: z1 + dz * t + nz * 2.6,
        yaw: Math.atan2(nx, nz), s: 5 + R() * 4
      });
      if (spillSpots.length > 2600) break;
    }
    if (spillSpots.length > 2600) break;
  }
  const spillMesh = new THREE.InstancedMesh(poolGeo, spillMat, Math.max(1, spillSpots.length));
  {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < spillSpots.length; i++) {
      const sp = spillSpots[i];
      q.setFromAxisAngle(up, sp.yaw);
      m.compose(new THREE.Vector3(sp.x, 0.2, sp.z), q, new THREE.Vector3(sp.s, 1, sp.s * 1.15));
      spillMesh.setMatrixAt(i, m);
      c.setRGB(1.0, 0.72, 0.42);
      spillMesh.setColorAt(i, c);
    }
    spillMesh.instanceMatrix.needsUpdate = true;
    if (spillMesh.instanceColor) spillMesh.instanceColor.needsUpdate = true;
  }
  spillMesh.frustumCulled = false;
  group.add(spillMesh);

  /* ------------------------------------------------- headlight cones */
  let carMeshRef = null, carN = 0;
  const headCarMat = new THREE.MeshBasicMaterial({
    map: poolTexture(THREE), transparent: true, opacity: 0, depthWrite: false,
    blending: THREE.AdditiveBlending, fog: true
  });
  let coneMesh = null, lampDotMesh = null;
  function findCars() {
    if (carMeshRef) return true;
    let found = null;
    scene.traverse((o) => {
      if (found || !o.isInstancedMesh || !o.geometry) return;
      if (o.geometry.type !== 'BoxGeometry') return;
      if (!o.instanceMatrix || o.instanceMatrix.usage !== THREE.DynamicDrawUsage) return;
      if (o.count < 6 || o.count > 400) return;
      let anc = o;
      while (anc) { if (anc === group) return; anc = anc.parent; }
      found = o;
    });
    if (!found) return false;
    carMeshRef = found;
    carN = found.count;
    const coneGeo = new THREE.PlaneGeometry(1, 1);
    coneGeo.rotateX(-Math.PI / 2);
    coneGeo.translate(0, 0, 0.5);
    coneMesh = new THREE.InstancedMesh(coneGeo, headCarMat, carN);
    coneMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    coneMesh.frustumCulled = false;
    coneMesh.count = carN;
    group.add(coneMesh);
    const dotGeo = new THREE.PlaneGeometry(0.9, 0.9);
    lampDotMesh = new THREE.InstancedMesh(dotGeo, new THREE.MeshBasicMaterial({
      map: glowTexture(THREE), color: 0xfff0d0, transparent: true, opacity: 0,
      depthWrite: false, blending: THREE.AdditiveBlending, fog: true
    }), carN * 2);
    lampDotMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    lampDotMesh.frustumCulled = false;
    lampDotMesh.count = carN * 2;
    group.add(lampDotMesh);
    return true;
  }
  const _cm = new THREE.Matrix4(), _cp = new THREE.Vector3(), _cq = new THREE.Quaternion(), _cs = new THREE.Vector3();
  const _zero = new THREE.Matrix4().makeScale(0, 0, 0);
  let carTries = 0;
  function updateCars() {
    if (!carMeshRef) {
      if (carTries > 400) return;
      carTries++;
      if (carTries > 1 && carTries % 30 !== 0) return;
      if (!findCars()) return;
    }
    for (let i = 0; i < carN; i++) {
      carMeshRef.getMatrixAt(i, _cm);
      _cp.setFromMatrixPosition(_cm);
      _cq.setFromRotationMatrix(_cm);
      _cs.setFromMatrixScale(_cm);
      if (_cs.x < 0.2) { coneMesh.setMatrixAt(i, _zero); lampDotMesh.setMatrixAt(i * 2, _zero); lampDotMesh.setMatrixAt(i * 2 + 1, _zero); continue; }
      _v.set(0, 0, _cs.z * 0.5).applyQuaternion(_cq);
      coneMesh.setMatrixAt(i, _m.compose(
        new THREE.Vector3(_cp.x + _v.x, 0.21, _cp.z + _v.z), _cq,
        new THREE.Vector3(_cs.x * 1.9, 1, 14)
      ));
      const side = _v.set(_cs.x * 0.42, 0.55, _cs.z * 0.5).applyQuaternion(_cq);
      lampDotMesh.setMatrixAt(i * 2, _m.compose(
        new THREE.Vector3(_cp.x + side.x, _cp.y + side.y, _cp.z + side.z), _cq, _s.set(1, 1, 1)));
      const side2 = _v.set(-_cs.x * 0.42, 0.55, _cs.z * 0.5).applyQuaternion(_cq);
      lampDotMesh.setMatrixAt(i * 2 + 1, _m.compose(
        new THREE.Vector3(_cp.x + side2.x, _cp.y + side2.y, _cp.z + side2.z), _cq, _s.set(1, 1, 1)));
    }
    coneMesh.instanceMatrix.needsUpdate = true;
    lampDotMesh.instanceMatrix.needsUpdate = true;
  }

  scene.add(group);

  /* ----------------------------------------------------------- night state */
  let night = typeof opts.night === 'number' ? opts.night : 0;
  let target = night;

  function setNight(v, instant) {
    target = Math.max(0, Math.min(1, v));
    if (instant) { night = target; apply(); }
  }

  /* ------------------------------------------------------ near lamp refresh */
  const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
  let lastRefreshX = 1e9, lastRefreshZ = 1e9, refreshTimer = 0;
  const nearIdx = [];

  function refreshNear(cx, cz) {
    nearIdx.length = 0;
    const cand = [];
    const gx = (cx / GCELL) | 0, gz = (cz / GCELL) | 0;
    const RAD = 3;
    for (let ax = -RAD; ax <= RAD; ax++) {
      for (let az = -RAD; az <= RAD; az++) {
        const arr = grid.get((gx + ax) * 73856093 ^ (gz + az) * 19349663);
        if (!arr) continue;
        for (const j of arr) {
          const L = LAMPS[j];
          const d2 = (L.x - cx) * (L.x - cx) + (L.z - cz) * (L.z - cz);
          if (d2 < 150 * 150) cand.push([d2, j]);
        }
      }
    }
    cand.sort((a, b) => a[0] - b[0]);
    const n = Math.min(NEAR, cand.length);
    for (let i = 0; i < n; i++) nearIdx.push(cand[i][1]);
    nearIdx.length = n;

    nearLamps.count = n;
    nearHeads.count = n;
    nearPools.count = n;
    for (let i = 0; i < n; i++) {
      const L = LAMPS[nearIdx[i]];
      _p.set(L.x, 0, L.z);
      _q.setFromAxisAngle(_up, L.yaw);
      _m.compose(_p, _q, _s.set(1, 1, 1));
      nearLamps.setMatrixAt(i, _m);

      _p.set(L.hx, 6.95, L.hz);
      _m.compose(_p, _q, _s.set(1, 1, 1));
      nearHeads.setMatrixAt(i, _m);

      const rad = L.road ? 9.5 : 7.5;
      _p.set(L.hx, 0.22, L.hz);
      _q.setFromAxisAngle(_up, L.yaw);
      _m.compose(_p, _q, _s.set(rad, 1, rad * 1.25));
      nearPools.setMatrixAt(i, _m);
    }
    nearStreaks.count = n;
    for (let i = 0; i < n; i++) {
      const L = LAMPS[nearIdx[i]];
      _p.set(L.hx, 0.24, L.hz);
      _q.setFromAxisAngle(_up, L.yaw + Math.PI / 2);
      _m.compose(_p, _q, _s.set(L.road ? 3.0 : 2.3, 1, L.road ? 16 : 12));
      nearStreaks.setMatrixAt(i, _m);
    }
    nearStreaks.instanceMatrix.needsUpdate = true;
    nearLamps.instanceMatrix.needsUpdate = true;
    nearHeads.instanceMatrix.needsUpdate = true;
    nearPools.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < NLIGHT; i++) {
      const pl = pointLights[i];
      if (i < n) {
        const L = LAMPS[nearIdx[i]];
        pl.position.set(L.hx, 6.6, L.hz);
        pl.color.setRGB(L.warm > 0.5 ? 1.0 : 0.82, L.warm > 0.5 ? 0.70 : 0.90, L.warm > 0.5 ? 0.36 : 1.0);
        pl.userData.base = L.warm > 0.5 ? 34 * L.heat : 19;
      } else {
        pl.userData.base = 0;
      }
    }
    lastRefreshX = cx; lastRefreshZ = cz;
  }

  /* ------------------------------------------------------------- update */
  const dayKey = new THREE.Color(0xffe9c4), nightKey = new THREE.Color(0x9fb6e0);
  const dayFog = new THREE.Color(0xc3d2de), nightFog = new THREE.Color(0x121b28);
  const dayHemiSky = new THREE.Color(0xbcd7f2), nightHemiSky = new THREE.Color(0x18263f);
  const dayHemiGnd = new THREE.Color(0xa78d63), nightHemiGnd = new THREE.Color(0x0b0d12);
  const camPos = new THREE.Vector3();

  function apply() {
    const t = night;
    skyU.uNight.value = t;
    starMat.opacity = Math.max(0, Math.min(1, (t - 0.25) * 1.5));
    skyU.uSunDir.value.set(SUN_DIR[0], SUN_DIR[1], SUN_DIR[2]);
    skyU.uMoonDir.value.set(MOON_DIR[0], MOON_DIR[1], MOON_DIR[2]);

    // key light: sun by day, moon by night; direction swaps at the crossover
    if (t < 0.5) {
      const k = 1 - t / 0.5;
      key.position.set(camPos.x + SUN_DIR[0] * 200, SUN_DIR[1] * 200 + 4, camPos.z + SUN_DIR[2] * 200);
      key.color.copy(dayKey);
      key.intensity = 2.7 * k * k;
    } else {
      const k = (t - 0.5) / 0.5;
      key.position.set(camPos.x + MOON_DIR[0] * 200, MOON_DIR[1] * 200 + 4, camPos.z + MOON_DIR[2] * 200);
      key.color.copy(nightKey);
      key.intensity = 0.55 * k;
    }
    key.target.position.set(camPos.x, 0, camPos.z);
    key.target.updateMatrixWorld();

    hemi.intensity = 0.72 * (1 - t) + 0.20 * t;
    hemi.color.copy(dayHemiSky).lerp(nightHemiSky, t);
    hemi.groundColor.copy(dayHemiGnd).lerp(nightHemiGnd, t);

    amb.intensity = 0.22 * t;
    amb.color.setRGB(0.10, 0.13, 0.21);

    fog.color.copy(dayFog).lerp(nightFog, t);
    fog.density = 0.0011 + 0.0013 * t;

    glowMat.uniforms.uOpacity.value = t * 1.5;
    glowMat.uniforms.uFogDensity.value = fog.density;
    bulbPoints.material.uniforms.uOpacity.value = t * 1.5;
    bulbPoints.material.uniforms.uFogDensity.value = fog.density;

    headMat.opacity = 0.3 + 0.62 * t;
    headMat.color.setRGB(0.32 + 0.68 * t, 0.30 + 0.40 * t, 0.28 + 0.06 * t);
    poolMat.opacity = 0.55 * t;
    streakMat.opacity = 0.3 * t;
    winMat.opacity = 0.5 * t;
    wireMat.opacity = 0.15 + 0.45 * t;
    spillMat.opacity = 0.3 * t;
    if (headCarMat) headCarMat.opacity = 0.85 * t;
    if (lampDotMesh) lampDotMesh.material.opacity = t;

    for (const pl of pointLights) pl.intensity = (pl.userData.base || 0) * t;

    if (renderer) {
      renderer.toneMappingExposure = 1.0 - 0.06 * t;
      if (renderer.shadowMap) renderer.shadowMap.enabled = true;
    }
  }

  let first = true;
  function update(dt, camera) {
    if (first) { rendererReady(); first = false; }
    // follow the app's own toggle if it is there
    const app = window.__suez && window.__suez.S;
    if (opts.followApp !== false && app && typeof app.nightTarget === 'number') {
      target = Math.max(0, Math.min(1, app.nightTarget));
    }
    if (Math.abs(night - target) > 0.001) {
      night += (target - night) * Math.min(1, dt * 3.2);
      if (Math.abs(night - target) < 0.002) night = target;
    }
    if (!camera) return;
    camPos.copy(camera.position);
    sky.position.copy(camPos);
    stars.position.copy(camPos);

    updateCars();
    if (shadowScans < 3) { shadowScans++; if (shadowScans === 2) scanShadowCasters(); }
    refreshTimer += dt;
    const moved = Math.hypot(camPos.x - lastRefreshX, camPos.z - lastRefreshZ);
    if (moved > 12 || refreshTimer > 2.0) {
      refreshTimer = 0;
      refreshNear(camPos.x, camPos.z);
    }
    apply();
  }

  // initial
  camPos.set(world.spawn ? world.spawn.x : 0, 0, world.spawn ? world.spawn.z : 0);
  refreshNear(camPos.x, camPos.z);
  apply();

  return {
    group,
    update,
    setNight,
    get night() { return night; },
    set night(v) { setNight(v); },
    stats: {
      lamps: NL,
      bulbs: bulbPos.length / 3,
      windows: winPos.length / 3,
      nearLamps: NEAR,
      pointLights: NLIGHT
    }
  };
}
