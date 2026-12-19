import * as THREE from 'three';
import { loadWorld, groundTexture, buildCity, makeCollider, isWaterAt, urbanField } from './world.js';
import { sunPosition, sunDir, buildPalms, buildParkedCars } from './extras.js';
import { buildStreet } from './props.js';
import { MODULES, HAS } from './modules/manifest.js';

const $ = (s) => document.querySelector(s);
const isTouch = matchMedia('(pointer:coarse)').matches || 'ontouchstart' in window;
const CINE = new URLSearchParams(location.search).has('cine');

/* ---------------------------------------------------------------- state */
const S = {
  yaw: 0, pitch: 0,
  px: 0, pz: 0, py: 1.68,
  vx: 0, vz: 0,
  keys: {},
  night: 0, nightTarget: 0,
  bob: 0, walkPhase: 0,
  world: null, blocked: null, city: null,
  running: false,
  mode: 'walk',
  driveSpeed: 0,
  roadTest: null,
  carRig: null
};

/* --------------------------------------------------------------- render */
const canvas = $('#c');
const renderer = new THREE.WebGLRenderer({
  canvas, antialias: false, powerPreference: 'high-performance', stencil: false
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isTouch ? 1.35 : 1.75));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.92;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(72, innerWidth / innerHeight, 0.35, 1400);

/* ------------------------------------------------------------------ sky */
const skyU = {
  uTop: { value: new THREE.Color(0x2f6fae) },
  uBot: { value: new THREE.Color(0xd7e4ee) },
  uSun: { value: new THREE.Vector3(0.4, 0.55, -0.7).normalize() },
  uSunCol: { value: new THREE.Color(0xfff2d0) },
  uNight: { value: 0 }
};
const sky = new THREE.Mesh(
  new THREE.SphereGeometry(1200, 32, 20),
  new THREE.ShaderMaterial({
    uniforms: skyU, side: THREE.BackSide, depthWrite: false, fog: false,
    vertexShader: `varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `
      uniform vec3 uTop,uBot,uSunCol; uniform vec3 uSun; uniform float uNight;
      varying vec3 vP;
      void main(){
        vec3 d = normalize(vP);
        float h = clamp(d.y*1.15+0.06, 0.0, 1.0);
        vec3 c = mix(uBot, uTop, pow(h, 0.62));
        float sd = max(dot(d, normalize(uSun)), 0.0);
        c += uSunCol * pow(sd, 900.0) * 3.4 * (1.0-uNight);
        c += uSunCol * pow(sd, 7.0) * 0.16 * (1.0-uNight);
        gl_FragColor = vec4(c, 1.0);
      }`
  })
);
sky.frustumCulled = false;
scene.add(sky);

// stars
const starGeo = new THREE.BufferGeometry();
{
  const p = new Float32Array(1400 * 3);
  for (let i = 0; i < 1400; i++) {
    const u = Math.random() * Math.PI * 2, v = Math.acos(Math.random() * 0.9 + 0.02);
    p[i * 3] = Math.sin(v) * Math.cos(u) * 1100;
    p[i * 3 + 1] = Math.cos(v) * 1100;
    p[i * 3 + 2] = Math.sin(v) * Math.sin(u) * 1100;
  }
  starGeo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
}
const starMat = new THREE.PointsMaterial({ color: 0xffffff, size: 2.6, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false });
const stars = new THREE.Points(starGeo, starMat);
stars.frustumCulled = false;
scene.add(stars);

/* --------------------------------------------------------------- lights */
const hemi = new THREE.HemisphereLight(0xcfe3f5, 0xb09a72, 0.72);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff0d2, 1.15);
sun.position.set(300, 520, -420);
scene.add(sun);
const amb = new THREE.AmbientLight(0x2a3a4a, 0.0);
scene.add(amb);

scene.fog = new THREE.Fog(0xcfd9e2, 90, 620);

/* -------------------------------------------------------------- ground */
let groundMesh = null;

/* ---------------------------------------------------------------- mats */
function facadeTexture() {
  const W = 128, H = 128;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const c = cv.getContext('2d');
  c.fillStyle = '#ded8cb'; c.fillRect(0, 0, W, H);
  const bays = 4, floors = 4;
  for (let f = 0; f < floors; f++) {
    for (let b = 0; b < bays; b++) {
      const bw = W / bays, fh = H / floors;
      const x = b * bw + 6, y = f * fh + 8;
      const w = bw - 12, h = fh - 15;
      const wide = (b + f) % 3 === 0;
      const ww = wide ? w : w * 0.62;
      c.fillStyle = f % 2 ? '#59626d' : '#48505a';
      c.fillRect(x, y, ww, h);
      c.fillStyle = 'rgba(190,205,220,0.20)';
      c.fillRect(x, y, ww, h * 0.34);
      c.fillStyle = 'rgba(255,255,255,0.13)';
      c.fillRect(x, y, ww, 2);
      if (!wide) {
        // balcony rail beside a narrow window
        c.fillStyle = 'rgba(120,116,108,0.55)';
        c.fillRect(x + ww + 2, y + h * 0.45, w - ww - 2, 2);
        c.fillRect(x + ww + 2, y + h * 0.72, w - ww - 2, 2);
        c.fillStyle = 'rgba(90,88,84,0.5)';
        c.fillRect(x + ww + 2, y + h * 0.45, 1.5, h * 0.27);
        c.fillRect(x + w - 1.5, y + h * 0.45, 1.5, h * 0.27);
      }
      if ((b * 3 + f) % 5 === 0) {
        c.fillStyle = 'rgba(210,208,200,0.7)';
        c.fillRect(x + ww * 0.15, y + h * 0.78, ww * 0.3, h * 0.16);
      }
    }
  }
  c.fillStyle = 'rgba(0,0,0,0.10)';
  for (let f = 1; f < floors; f++) c.fillRect(0, f * (H / floors) - 2, W, 2);
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function facadeLit() {
  const W = 128, H = 128;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const c = cv.getContext('2d');
  c.fillStyle = '#000'; c.fillRect(0, 0, W, H);
  const bays = 4, floors = 4;
  let sd = 99;
  const r = () => (sd = (sd * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let f = 0; f < floors; f++) {
    for (let b = 0; b < bays; b++) {
      if (r() > 0.42) continue;
      const bw = W / bays, fh = H / floors;
      const wide = (b + f) % 3 === 0;
      const x = b * bw + 6, y = f * fh + 8;
      const w = wide ? bw - 12 : (bw - 12) * 0.62;
      const h = fh - 15;
      const warm = 0.65 + r() * 0.35;
      c.fillStyle = `rgba(255,${Math.round(180 * warm)},${Math.round(90 * warm)},1)`;
      c.fillRect(x, y, w, h);
    }
  }
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const mats = {
  building: new THREE.MeshLambertMaterial({ vertexColors: true, map: facadeTexture(), emissiveMap: facadeLit(), emissive: new THREE.Color(0xffbb66), emissiveIntensity: 0 }),
  roof: new THREE.MeshLambertMaterial({ vertexColors: true }),
  road: new THREE.MeshLambertMaterial({ vertexColors: true }),
  kerb: new THREE.MeshLambertMaterial({ vertexColors: true }),
  lamp: new THREE.MeshLambertMaterial({ vertexColors: true }),
  lampHead: new THREE.MeshBasicMaterial({ color: 0x55524a }),
  pool: null,
  ground: null
};

function poolTexture() {
  const S = 128;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const c = cv.getContext('2d');
  const g = c.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(255,224,168,0.85)');
  g.addColorStop(0.45, 'rgba(255,214,150,0.34)');
  g.addColorStop(1, 'rgba(255,200,120,0)');
  c.fillStyle = g;
  c.fillRect(0, 0, S, S);
  return new THREE.CanvasTexture(cv);
}

/* ---------------------------------------------------------------- cars */
let carMesh = null, carPaths = [], carState = [];
let nightFX = null;

/* light halos, blue lamp strings, headlights and tail lights */
function buildNightFX(w, city, scene) {
  const mk = (n) => new THREE.BufferGeometry();
  const tex = (() => {
    const S2 = 64, cv = document.createElement('canvas');
    cv.width = cv.height = S2;
    const c = cv.getContext('2d');
    const g = c.createRadialGradient(S2 / 2, S2 / 2, 0, S2 / 2, S2 / 2, S2 / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.25, 'rgba(255,240,210,0.55)');
    g.addColorStop(1, 'rgba(255,220,160,0)');
    c.fillStyle = g; c.fillRect(0, 0, S2, S2);
    return new THREE.CanvasTexture(cv);
  })();

  // warm halos at every lamp head
  const lampPos = city.lampHeads || [];
  const g1 = new THREE.BufferGeometry();
  g1.setAttribute('position', new THREE.Float32BufferAttribute(lampPos, 3));
  const m1 = new THREE.PointsMaterial({
    map: tex, size: 6.5, sizeAttenuation: true, transparent: true, opacity: 0,
    blending: THREE.AdditiveBlending, depthWrite: false, color: 0xffcf8a, fog: true
  });
  const halos = new THREE.Points(g1, m1);
  halos.frustumCulled = false;
  scene.add(halos);

  // blue decorative strings on the lamp posts
  const g2 = new THREE.BufferGeometry();
  const bp = [];
  for (let i = 0; i < lampPos.length; i += 3) {
    const x = lampPos[i], y = lampPos[i + 1], z = lampPos[i + 2];
    for (let k = 0; k < 5; k++) bp.push(x, y - 1.0 - k * 0.55, z);
  }
  g2.setAttribute('position', new THREE.Float32BufferAttribute(bp, 3));
  const m2 = new THREE.PointsMaterial({
    map: tex, size: 1.5, sizeAttenuation: true, transparent: true, opacity: 0,
    blending: THREE.AdditiveBlending, depthWrite: false, color: 0x66aaff, fog: true
  });
  const strings = new THREE.Points(g2, m2);
  strings.frustumCulled = false;
  scene.add(strings);

  // headlights / tail lights for the moving cars
  const g3 = new THREE.BufferGeometry();
  g3.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(34 * 3), 3));
  const m3 = new THREE.PointsMaterial({
    map: tex, size: 3.4, sizeAttenuation: true, transparent: true, opacity: 0,
    blending: THREE.AdditiveBlending, depthWrite: false, color: 0xfff4d8, fog: true
  });
  const heads = new THREE.Points(g3, m3);
  heads.frustumCulled = false;
  scene.add(heads);

  const g4 = new THREE.BufferGeometry();
  g4.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(34 * 3), 3));
  const m4 = new THREE.PointsMaterial({
    map: tex, size: 2.6, sizeAttenuation: true, transparent: true, opacity: 0,
    blending: THREE.AdditiveBlending, depthWrite: false, color: 0xff2a1a, fog: true
  });
  const tails = new THREE.Points(g4, m4);
  tails.frustumCulled = false;
  scene.add(tails);

  return {
    set(t) {
      m1.opacity = 0.85 * t;
      m2.opacity = 0.75 * t;
      m3.opacity = 0.9 * t;
      m4.opacity = 0.9 * t;
    },
    updateCars(list) {
      const a = g3.attributes.position.array, b = g4.attributes.position.array;
      for (let i = 0; i < list.length && i < 34; i++) {
        const c = list[i];
        a[i * 3] = c.hx; a[i * 3 + 1] = 0.75; a[i * 3 + 2] = c.hz;
        b[i * 3] = c.tx; b[i * 3 + 1] = 0.72; b[i * 3 + 2] = c.tz;
      }
      g3.attributes.position.needsUpdate = true;
      g4.attributes.position.needsUpdate = true;
    }
  };
}

function buildCars(w, roadSegs) {
  const geo = new THREE.BoxGeometry(1, 1, 1);
  geo.translate(0, 0.5, 0);
  const n = 34;
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const mesh = new THREE.InstancedMesh(geo, mat, n);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const cols = [0xb7bcc2, 0x2c3138, 0x8f2f2f, 0xe8e8ea, 0x2f4f7a, 0xc9a227, 0x3f6b4a, 0x7a7f86];
  const colorArr = new Float32Array(n * 3);
  const c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    c.setHex(cols[(Math.random() * cols.length) | 0]);
    colorArr[i * 3] = c.r; colorArr[i * 3 + 1] = c.g; colorArr[i * 3 + 2] = c.b;
  }
  mesh.instanceColor = new THREE.InstancedBufferAttribute(colorArr, 3);
  mesh.frustumCulled = false;
  scene.add(mesh);
  carMesh = mesh;

  // pick long road segments for traffic
  const cands = [];
  for (let i = 0; i < roadSegs.length; i += 6) {
    if (roadSegs[i + 5] <= 5) {
      const len = Math.hypot(roadSegs[i + 2] - roadSegs[i], roadSegs[i + 3] - roadSegs[i + 1]);
      if (len > 45) cands.push(i);
    }
  }
  for (let i = 0; i < n; i++) {
    if (!cands.length) break;
    const k = cands[(Math.random() * cands.length) | 0];
    carState.push({
      x1: roadSegs[k], z1: roadSegs[k + 1], x2: roadSegs[k + 2], z2: roadSegs[k + 3],
      t: Math.random(), sp: 7 + Math.random() * 7, dir: Math.random() < 0.5 ? 1 : -1,
      lane: (roadSegs[k + 4] / 2) * 0.42
    });
  }
  return mesh;
}

const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _v3 = new THREE.Vector3(), _s3 = new THREE.Vector3(2.0, 1.45, 4.4);
function updateCars(dt) {
  if (!carMesh) return;
  for (let i = 0; i < carState.length; i++) {
    const c = carState[i];
    const dx = c.x2 - c.x1, dz = c.z2 - c.z1;
    const len = Math.hypot(dx, dz) || 1;
    c.t += (c.sp / len) * dt * c.dir;
    if (c.t > 1) c.t -= 1;
    if (c.t < 0) c.t += 1;
    const px = c.x1 + dx * c.t, pz = c.z1 + dz * c.t;
    const nx = -dz / len * c.lane * c.dir, nz = dx / len * c.lane * c.dir;
    const yaw = Math.atan2(dx * c.dir, dz * c.dir);
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    c.hx = px + nx + fx * 2.2; c.hz = pz + nz + fz * 2.2;
    c.tx = px + nx - fx * 2.2; c.tz = pz + nz - fz * 2.2;
    _q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    _v3.set(px + nx, 0.12, pz + nz);
    _m4.compose(_v3, _q, _s3);
    carMesh.setMatrixAt(i, _m4);
  }
  carMesh.instanceMatrix.needsUpdate = true;
}

/* -------------------------------------------------------------- labels */
let labelEls = [], labelData = [];

function buildLabels(labels) {
  const host = $('#labels');
  const keep = labels.filter((l) => l.k === 'street' || l.k !== 'poi');
  labelData = labels.slice(0, 400);
  for (const l of labelData) {
    const d = document.createElement('div');
    d.className = 'lab' + (l.k === 'street' ? ' street' : (l.k === 'poi' ? ' poi' : ''));
    d.textContent = l.n;
    if (l.e && l.e !== l.n) {
      const s = document.createElement('span');
      s.className = 'en';
      s.textContent = l.e;
      d.appendChild(s);
    }
    d.style.display = 'none';
    host.appendChild(d);
    labelEls.push(d);
  }
}

const _p = new THREE.Vector3();
function updateLabels() {
  if (!labelData.length) return;
  const order = [];
  for (let i = 0; i < labelData.length; i++) {
    const l = labelData[i];
    const dx = l.x - S.px, dz = l.z - S.pz;
    const d2 = dx * dx + dz * dz;
    if (d2 < 340 * 340) order.push([d2, i]);
  }
  order.sort((a, b) => a[0] - b[0]);
  const show = Math.min(order.length, 16);
  for (let i = 0; i < labelEls.length; i++) labelEls[i].style.display = 'none';
  const seen = new Set();
  for (let k = 0; k < show; k++) {
    const idx = order[k][1];
    const l = labelData[idx];
    _p.set(l.x, l.k === 'street' ? 3.4 : 9, l.z);
    const dist = Math.sqrt(order[k][0]);
    _p.project(camera);
    if (_p.z > 1 || _p.x < -1.15 || _p.x > 1.15 || _p.y < -1.15 || _p.y > 1.15) continue;
    const el = labelEls[idx];
    if (seen.has(idx)) continue;
    seen.add(idx);
    el.style.display = 'block';
    el.style.left = ((_p.x * 0.5 + 0.5) * innerWidth) + 'px';
    el.style.top = ((-_p.y * 0.5 + 0.5) * innerHeight) + 'px';
    el.style.opacity = String(Math.max(0.15, Math.min(1, 1.25 - dist / 330)));
  }
}

/* ------------------------------------------------------------- controls */
let joyActive = false, joyId = null, joyVec = { x: 0, y: 0 };
let lookId = null, lookLast = { x: 0, y: 0 };

function setupControls() {
  // desktop look
  canvas.addEventListener('click', () => {
    if (!isTouch && S.running && document.pointerLockElement !== canvas) {
      canvas.requestPointerLock && canvas.requestPointerLock();
    }
  });
  document.addEventListener('mousemove', (e) => {
    if (document.pointerLockElement === canvas) {
      S.yaw -= e.movementX * 0.0022;
      S.pitch -= e.movementY * 0.0022;
      S.pitch = Math.max(-1.35, Math.min(1.35, S.pitch));
    }
  });
  addEventListener('keydown', (e) => {
    S.keys[e.code] = true;
    if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space'].includes(e.code)) e.preventDefault();
  });
  addEventListener('keyup', (e) => { S.keys[e.code] = false; });

  // touch look + joystick
  const joy = $('#joy'), knob = $('#joy-knob');
  const R = 46;
  function joyStart(t) {
    const r = joy.getBoundingClientRect();
    joyActive = true; joyId = t.identifier;
    joyMove(t);
  }
  function joyMove(t) {
    const r = joy.getBoundingClientRect();
    let dx = t.clientX - (r.left + r.width / 2);
    let dy = t.clientY - (r.top + r.height / 2);
    const d = Math.hypot(dx, dy);
    if (d > R) { dx = dx / d * R; dy = dy / d * R; }
    knob.style.transform = `translate(${dx}px,${dy}px)`;
    joyVec.x = dx / R; joyVec.y = dy / R;
  }
  joy.addEventListener('touchstart', (e) => {
    e.preventDefault(); joyStart(e.changedTouches[0]);
  }, { passive: false });
  joy.addEventListener('touchmove', (e) => {
    e.preventDefault();
    for (const t of e.changedTouches) if (t.identifier === joyId) joyMove(t);
  }, { passive: false });
  const joyEnd = (e) => {
    for (const t of e.changedTouches) {
      if (t.identifier === joyId) {
        joyActive = false; joyId = null; joyVec.x = joyVec.y = 0;
        knob.style.transform = 'translate(0,0)';
      }
    }
  };
  joy.addEventListener('touchend', joyEnd);
  joy.addEventListener('touchcancel', joyEnd);

  canvas.addEventListener('touchstart', (e) => {
    for (const t of e.changedTouches) {
      if (lookId === null) { lookId = t.identifier; lookLast.x = t.clientX; lookLast.y = t.clientY; }
    }
  }, { passive: true });
  canvas.addEventListener('touchmove', (e) => {
    for (const t of e.changedTouches) {
      if (t.identifier === lookId) {
        S.yaw -= (t.clientX - lookLast.x) * 0.0052;
        S.pitch -= (t.clientY - lookLast.y) * 0.0052;
        S.pitch = Math.max(-1.35, Math.min(1.35, S.pitch));
        lookLast.x = t.clientX; lookLast.y = t.clientY;
      }
    }
  }, { passive: true });
  const lookEnd = (e) => {
    for (const t of e.changedTouches) if (t.identifier === lookId) lookId = null;
  };
  canvas.addEventListener('touchend', lookEnd);
  canvas.addEventListener('touchcancel', lookEnd);
}

/* ---------------------------------------------------------------- night */
function applyTimeOfDay(t) {
  // t: 0 = day, 1 = night
  const dayTop = new THREE.Color(0x2f6fae), dayBot = new THREE.Color(0xd9e5ee);
  const nTop = new THREE.Color(0x040910), nBot = new THREE.Color(0x152436);
  skyU.uTop.value.copy(dayTop).lerp(nTop, t);
  skyU.uBot.value.copy(dayBot).lerp(nBot, t);
  skyU.uNight.value = t;

  hemi.intensity = 0.72 * (1 - t) + 0.26 * t;
  hemi.color.setHex(0xcfe3f5).lerp(new THREE.Color(0x1a2740), t);
  sun.intensity = 1.15 * (1 - t);
  amb.intensity = 0.72 * t;
  amb.color.setHex(0x2b3f57);

  scene.fog.color.copy(new THREE.Color(0xcfd9e2)).lerp(new THREE.Color(0x0a121c), t);
  scene.fog.near = 90 - 30 * t;
  scene.fog.far = 620 - 180 * t;

  if (mats.lampHead) mats.lampHead.color.setRGB(0.33 + 0.67 * t, 0.32 + 0.62 * t, 0.29 + 0.42 * t);
  if (mats.building) mats.building.emissiveIntensity = 1.35 * t;
  if (mats.lit) mats.lit.opacity = 0.55 + 0.45 * t;
  if (nightFX) nightFX.set(t);
  for (const m of (S.modules || [])) { if (typeof m.setNight === 'function') m.setNight(t); }
  if (mats.pool) mats.pool.opacity = 1.0 * t;
  starMat.opacity = Math.max(0, t * 1.25 - 0.25);
  renderer.toneMappingExposure = 0.92 - 0.18 * t;
}

/* ------------------------------------------------------------------ HUD */
let hudTimer = 0;
function updateHud() {
  const w = S.world;
  let best = null, bd = 1e9;
  for (const r of w.roads) {
    if (!r.ni) continue;
    const p = r.pts;
    for (let i = 0; i < p.length - 2; i += 2) {
      const dx = p[i] - S.px, dz = p[i + 1] - S.pz;
      const d = dx * dx + dz * dz;
      if (d < bd) { bd = d; best = r; }
    }
  }
  const nm = best ? w.names[best.ni] : '';
  $('#where').textContent = nm || 'السويس';
}



/* ------------------------------------------------------------- driving */
function buildRoadIndex(w) {
  const CELL = 60;
  const m = new Map();
  for (const r of w.roads) {
    if (r.cls > 7) continue;
    const p = r.pts;
    for (let i = 0; i < p.length - 2; i += 2) {
      const x1 = p[i], z1 = p[i + 1], x2 = p[i + 2], z2 = p[i + 3];
      const k = (Math.floor((x1 + x2) / 2 / CELL) * 73856093) ^ (Math.floor((z1 + z2) / 2 / CELL) * 19349663);
      let a = m.get(k);
      if (!a) { a = []; m.set(k, a); }
      a.push(x1, z1, x2, z2, r.w);
    }
  }
  return { CELL, m };
}

function makeRoadTest(idx) {
  const CELL = idx.CELL;
  return function onRoad(x, z, tol) {
    const gx = Math.floor(x / CELL), gz = Math.floor(z / CELL);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const a = idx.m.get((gx + dx) * 73856093 ^ (gz + dz) * 19349663);
        if (!a) continue;
        for (let i = 0; i < a.length; i += 5) {
          const x1 = a[i], z1 = a[i + 1], x2 = a[i + 2], z2 = a[i + 3], w = a[i + 4];
          const vx = x2 - x1, vz = z2 - z1;
          const L2 = vx * vx + vz * vz || 1;
          let t = ((x - x1) * vx + (z - z1) * vz) / L2;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const px = x1 + vx * t, pz = z1 + vz * t;
          if (Math.hypot(x - px, z - pz) <= w / 2 + 1.4 + tol) return true;
        }
      }
    }
    return false;
  };
}

function driveTick(dt, mx, mz) {
  const throttle = mz;
  const steer = -mx;
  if (throttle > 0) S.driveSpeed += 7.5 * dt;
  else if (throttle < 0) S.driveSpeed -= (S.driveSpeed > 0 ? 16 : 6) * dt;
  else S.driveSpeed *= Math.pow(0.35, dt);
  S.driveSpeed = Math.max(-7, Math.min(24, S.driveSpeed));
  if (Math.abs(S.driveSpeed) < 0.12 && !throttle) S.driveSpeed = 0;

  const grip = Math.min(1, Math.abs(S.driveSpeed) / 7);
  const rate = 1.35 * grip * (S.driveSpeed < 0 ? -1 : 1);
  S.yaw += steer * rate * dt * (1 - Math.min(0.45, Math.abs(S.driveSpeed) / 70));

  const fx = -Math.sin(S.yaw), fz = -Math.cos(S.yaw);
  const nx = S.px + fx * S.driveSpeed * dt;
  const nz = S.pz + fz * S.driveSpeed * dt;

  if (S.roadTest(nx, nz, 1.2) && !S.blocked(nx, nz, 0.45)) {
    S.px = nx; S.pz = nz;
  } else {
    S.driveSpeed *= 0.15;
  }
  S.py = 1.22;
  camera.position.set(S.px, S.py, S.pz);
  camera.rotation.set(0, 0, 0);
  camera.rotateY(S.yaw);
  camera.rotateX(S.pitch * 0.6);
  camera.rotateZ(-steer * 0.02 * Math.min(1, Math.abs(S.driveSpeed) / 12));

  const rig = S.carRig;
  if (rig) {
    rig.beam.position.set(S.px + fx * 12, 0.2, S.pz + fz * 12);
    rig.beam.rotation.z = -S.yaw;
    rig.beamMat.opacity = 0.25 + 0.75 * S.night;
    rig.wheel.rotation.z = steer * 1.6;
    const kmh = Math.round(Math.abs(S.driveSpeed) * 3.6);
    rig.drawGauge(kmh, S.driveSpeed < -0.2 ? 'R' : (Math.abs(S.driveSpeed) < 0.2 ? 'N' : 'D'));
    rig.setNight(S.night);
  }
}

function buildCarRig() {
  const rig = new THREE.Group();
  // driver's eye sits left of the car's centre line, so shift the shell right:
  // that puts the wheel and the dials where a driver actually sees them
  rig.position.set(0.30, 0, 0);

  const tints = [];
  const mk = (day, night, rough) => {
    const m = new THREE.MeshBasicMaterial({ color: day });
    tints.push({ m, day: new THREE.Color(day), night: new THREE.Color(night) });
    return m;
  };
  const frameMat = mk(0x151a20, 0x0d1115);   // pillars, rails, roof lining edge
  const dashMat  = mk(0x20262d, 0x14181d);   // dash face
  const padMat   = mk(0x3b434d, 0x242b33);   // dash top pad
  const trimMat  = mk(0x4d5762, 0x2c343d);   // brushed trim strip
  const doorMat  = mk(0x272e36, 0x181d23);   // door cards
  const binMat   = mk(0x101418, 0x0a0d10);   // cluster binnacle
  const seatMat  = mk(0x2b3239, 0x1a1f25);   // seat back edges

  // ---- windscreen: thin bottom rail and a slim top rail, so the glass reads clean
  const railB = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.035, 0.10), frameMat);
  railB.position.set(0, -0.245, -1.44);
  rig.add(railB);
  const railT = new THREE.Mesh(new THREE.BoxGeometry(2.00, 0.055, 0.10), frameMat);
  railT.position.set(0, 0.325, -1.33);
  rig.add(railT);

  // ---- A-pillars
  for (const sx of [-1, 1]) {
    const pil = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.60, 0.10), frameMat);
    pil.position.set(sx * 0.93, 0.04, -1.36);
    pil.rotation.z = sx * 0.11;
    rig.add(pil);
  }

  // ---- roof and sun visors
  const roof = new THREE.Mesh(new THREE.BoxGeometry(2.02, 0.05, 0.58), doorMat);
  roof.position.set(0, 0.365, -0.32);
  rig.add(roof);
  for (const sx of [-1, 1]) {
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.70, 0.022, 0.20), doorMat);
    visor.position.set(sx * 0.44, 0.295, -1.28);
    visor.rotation.x = 0.13;
    rig.add(visor);
  }

  // ---- interior mirror
  const mirGlass = new THREE.Mesh(new THREE.BoxGeometry(0.21, 0.062, 0.012),
    mk(0x3d4954, 0x2a3742));
  mirGlass.position.set(0.16, 0.288, -1.22);
  rig.add(mirGlass);
  const mirStalk = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.05, 0.02), frameMat);
  mirStalk.position.set(0.16, 0.335, -1.24);
  rig.add(mirStalk);

  // ---- dashboard: a soft top pad over a darker face, with a trim strip between them
  const dash = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.80, 0.56), dashMat);
  dash.position.set(0, -0.64, -1.30);
  rig.add(dash);
  const pad = new THREE.Mesh(new THREE.BoxGeometry(1.96, 0.07, 0.60), padMat);
  pad.position.set(0, -0.245, -1.22);
  rig.add(pad);
  const strip = new THREE.Mesh(new THREE.BoxGeometry(1.96, 0.022, 0.03), trimMat);
  strip.position.set(0, -0.285, -0.955);
  rig.add(strip);

  // ---- instrument binnacle, right in front of the driver
  const bin = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.19, 0.16), binMat);
  bin.position.set(-0.36, -0.165, -1.12);
  rig.add(bin);
  const hood = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.03, 0.20), padMat);
  hood.position.set(-0.36, -0.075, -1.11);
  hood.rotation.x = 0.16;
  rig.add(hood);

  // ---- centre stack with a small screen and vents
  const stack = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.30, 0.10), trimMat);
  stack.position.set(0.30, -0.40, -1.04);
  rig.add(stack);
  const ctex = (() => {
    const cv = document.createElement('canvas'); cv.width = 128; cv.height = 80;
    const c = cv.getContext('2d');
    c.fillStyle = '#0b1620'; c.fillRect(0, 0, 128, 80);
    c.strokeStyle = '#2b3d4d'; c.lineWidth = 2; c.strokeRect(1, 1, 126, 78);
    c.fillStyle = '#5fa8d3'; c.font = 'bold 20px system-ui, sans-serif'; c.textAlign = 'center';
    c.fillText('السويس', 64, 34);
    c.fillStyle = '#3f6d8c'; c.font = '12px system-ui, sans-serif';
    c.fillText('CORniche', 64, 58);
    return new THREE.CanvasTexture(cv);
  })();
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.20, 0.125),
    new THREE.MeshBasicMaterial({ map: ctex }));
  screen.position.set(0.30, -0.36, -0.985);
  screen.rotation.x = -0.30;
  rig.add(screen);
  for (const sx of [0.30, 0.68]) {
    const vent = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.045, 0.03), binMat);
    vent.position.set(sx, -0.235, -0.97);
    rig.add(vent);
  }

  // ---- door cards, window sills and the seat edges at the sides
  for (const sx of [-1, 1]) {
    const card = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.42, 1.10), doorMat);
    card.position.set(sx * 0.96, -0.45, -0.92);
    rig.add(card);
    const sill = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.05, 1.10), frameMat);
    sill.position.set(sx * 0.96, -0.225, -0.92);
    rig.add(sill);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.045, 0.34), trimMat);
    arm.position.set(sx * 0.95, -0.34, -0.78);
    rig.add(arm);
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.34, 0.10), seatMat);
    seat.position.set(sx * 0.62, -0.42, -0.30);
    rig.add(seat);
  }

  // ---- steering column and wheel
  const column = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.055, 0.30, 10), binMat);
  column.position.set(-0.36, -0.33, -0.86);
  column.rotation.x = Math.PI / 2 - 0.5;
  rig.add(column);

  const wheel = new THREE.Group();
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.143, 0.016, 8, 22), mk(0x0e1114, 0x090b0d));
  wheel.add(rim);
  for (let i = 0; i < 3; i++) {
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.017, 0.016), trimMat);
    spoke.rotation.z = i * Math.PI / 3;
    wheel.add(spoke);
  }
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 0.024, 10), trimMat);
  hub.rotation.x = Math.PI / 2;
  wheel.add(hub);
  wheel.position.set(-0.36, -0.435, -0.88);
  wheel.rotation.x = -0.42;
  rig.add(wheel);

  // ---- dials: one canvas in front of the driver
  const gc = document.createElement('canvas');
  gc.width = 256; gc.height = 96;
  const gtex = new THREE.CanvasTexture(gc);
  const gauge = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.125),
    new THREE.MeshBasicMaterial({ map: gtex, transparent: true }));
  gauge.position.set(-0.36, -0.145, -1.03);
  gauge.rotation.x = -0.30;
  rig.add(gauge);
  let lastShown = -1;
  function drawGauge(kmh, gear) {
    if (kmh === lastShown) return;
    lastShown = kmh;
    const c = gc.getContext('2d');
    c.clearRect(0, 0, 256, 96);
    c.fillStyle = 'rgba(6,9,12,0.96)';
    c.fillRect(0, 0, 256, 96);
    // tick arc
    c.strokeStyle = 'rgba(120,150,175,0.55)'; c.lineWidth = 2;
    for (let i = 0; i <= 10; i++) {
      const a = Math.PI * (1.12 + i * 0.076);
      const cx = 116, cy = 104, r1 = 52, r2 = i % 5 === 0 ? 40 : 45;
      c.beginPath();
      c.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      c.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2);
      c.stroke();
    }
    c.fillStyle = '#ffc266';
    c.font = 'bold 44px system-ui, sans-serif';
    c.textAlign = 'right';
    c.fillText(String(kmh), 150, 74);
    c.fillStyle = '#7fa8c9';
    c.font = '15px system-ui, sans-serif';
    c.textAlign = 'left';
    c.fillText('km/h', 154, 74);
    c.fillStyle = gear === 'R' ? '#ff6a5a' : '#9fe08a';
    c.font = 'bold 26px system-ui, sans-serif';
    c.textAlign = 'center';
    c.fillText(gear, 216, 62);
    c.strokeStyle = 'rgba(120,150,175,0.35)'; c.lineWidth = 2;
    c.strokeRect(196, 38, 40, 32);
    gtex.needsUpdate = true;
  }
  drawGauge(0, 'N');

  // ---- soft cabin light at night: two warm strips under the dash top
  const ambMat = new THREE.MeshBasicMaterial({
    color: 0xff9a3c, transparent: true, opacity: 0, depthWrite: false,
    blending: THREE.AdditiveBlending
  });
  for (const sx of [-0.55, 0.30]) {
    const amb = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.02), ambMat);
    amb.position.set(sx, -0.275, -0.99);
    amb.rotation.x = -0.9;
    rig.add(amb);
  }
  const glowMat = ambMat;

  function setNight(n) {
    for (const t of tints) t.m.color.copy(t.day).lerp(t.night, n);
    ambMat.opacity = 0.42 * n;
  }
  setNight(0);

  // headlight pool on the tarmac ahead
  const beamTex = (() => {
    const S2 = 128, cv = document.createElement('canvas');
    cv.width = cv.height = S2;
    const c = cv.getContext('2d');
    const g = c.createRadialGradient(S2 / 2, S2 * 0.62, 0, S2 / 2, S2 * 0.62, S2 / 2);
    g.addColorStop(0, 'rgba(255,246,220,0.95)');
    g.addColorStop(0.45, 'rgba(255,238,200,0.34)');
    g.addColorStop(1, 'rgba(255,230,180,0)');
    c.fillStyle = g; c.fillRect(0, 0, S2, S2);
    return new THREE.CanvasTexture(cv);
  })();
  const beamMat = new THREE.MeshBasicMaterial({
    map: beamTex, transparent: true, opacity: 0, depthWrite: false,
    blending: THREE.AdditiveBlending, fog: true
  });
  const beam = new THREE.Mesh(new THREE.PlaneGeometry(15, 34), beamMat);
  beam.rotation.x = -Math.PI / 2;
  beam.renderOrder = 3;
  scene.add(beam);

  rig.visible = false;
  camera.add(rig);
  scene.add(camera);
  return { rig, beam, beamMat, wheel, drawGauge, glowMat, setNight };
}

/* ------------------------------------------------------- cinematic capture */
function setupCine() {
  // pick the longest primary/secondary street near the spawn: those carry lamps and festoons
  const w = S.world;
  // score streets by how built-up they are: a lit city street, not a desert highway
  const bc = w.buildings.map((b) => {
    let sx = 0, sz = 0;
    for (let i = 0; i < b.pts.length; i += 2) { sx += b.pts[i]; sz += b.pts[i + 1]; }
    return [sx / (b.pts.length / 2), sz / (b.pts.length / 2)];
  });
  let best = null;
  for (const r of w.roads) {
    if (r.cls < 3 || r.cls > 5) continue;
    const p = r.pts;
    let len = 0;
    for (let i = 0; i < p.length - 2; i += 2) len += Math.hypot(p[i + 2] - p[i], p[i + 3] - p[i + 1]);
    if (len < 200) continue;
    let near = 0;
    for (let i = 0; i < p.length; i += 2) {
      const x = p[i], z = p[i + 1];
      for (const [bx, bz] of bc) if ((bx - x) ** 2 + (bz - z) ** 2 < 45 * 45) near++;
    }
    const score = near + len * 0.02;
    if (!best || score > best.score) best = { score, r, len, near };
  }
  if (!best) return null;
  const p = best.r.pts;
  const pts = [];
  let total = 0;
  for (let i = 0; i < p.length - 2; i += 2) {
    pts.push({ x: p[i], z: p[i + 1], s: total });
    total += Math.hypot(p[i + 2] - p[i], p[i + 3] - p[i + 1]);
  }
  pts.push({ x: p[p.length - 2], z: p[p.length - 1], s: total });

  const at = (s) => {
    let i = 0;
    while (i < pts.length - 2 && pts[i + 1].s < s) i++;
    const a = pts[i], b = pts[i + 1];
    const seg = Math.max(0.001, b.s - a.s);
    const t = Math.max(0, Math.min(1, (s - a.s) / seg));
    return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t,
             dx: (b.x - a.x) / seg, dz: (b.z - a.z) / seg };
  };
  return { at, total, road: w.names[best.r.ni] || '', cls: best.r.cls };
}

function cineFrame(t) {
  const c = S.cinePath;
  if (!c) return false;
  const speed = 8.5;
  let s = (t * speed) % Math.max(1, c.total);
  const q = c.at(s);
  const ahead = c.at(Math.min(c.total, s + 14));
  const yaw = Math.atan2(ahead.x - q.x, ahead.z - q.z) + Math.PI;
  const sway = Math.sin(t * 1.7) * 0.006 + Math.sin(t * 0.63) * 0.004;
  const heave = Math.sin(t * 3.1) * 0.012;
  camera.position.set(q.x + Math.sin(t * 0.9) * 0.25, 1.52 + heave, q.z);
  camera.rotation.set(0, 0, 0);
  camera.rotateY(yaw + sway);
  camera.rotateX(-0.03 + Math.sin(t * 1.1) * 0.004);
  sky.position.copy(camera.position);
  stars.position.copy(camera.position);
  const dt = 1 / 30;
  for (const m of (S.modules || [])) {
    if (typeof m.setNight === 'function') m.setNight(1, true);
    if (typeof m.update === 'function') m.update(dt, camera);
  }
  renderer.render(scene, camera);
  return true;
}

/* ----------------------------------------------------------------- loop */
let last = 0;
const _fwd = new THREE.Vector3(), _right = new THREE.Vector3();

function tick(now) {
  requestAnimationFrame(tick);
  const dt = Math.min(0.05, (now - last) / 1000 || 0);
  last = now;
  if (!S.running) return;

  // look
  const yaw = S.yaw;
  _fwd.set(-Math.sin(yaw), 0, -Math.cos(yaw));
  _right.set(Math.cos(yaw), 0, -Math.sin(yaw));

  // move input
  let mx = 0, mz = 0;
  if (S.keys.KeyW || S.keys.ArrowUp) mz += 1;
  if (S.keys.KeyS || S.keys.ArrowDown) mz -= 1;
  if (S.keys.KeyA || S.keys.ArrowLeft) mx -= 1;
  if (S.keys.KeyD || S.keys.ArrowRight) mx += 1;
  if (joyActive) { mz += -joyVec.y; mx += joyVec.x; }

  if (S.mode === 'drive') { driveTick(dt, mx, mz); } else {
  const run = S.keys.ShiftLeft || S.keys.ShiftRight;
  const speed = run ? 7.4 : 3.35;
  let dx = _fwd.x * mz + _right.x * mx;
  let dz = _fwd.z * mz + _right.z * mx;
  const l = Math.hypot(dx, dz);
  if (l > 1) { dx /= l; dz /= l; }

  const targetVx = dx * speed, targetVz = dz * speed;
  const accel = 1 - Math.pow(0.0009, dt);
  S.vx += (targetVx - S.vx) * accel;
  S.vz += (targetVz - S.vz) * accel;

  const stepX = S.vx * dt, stepZ = S.vz * dt;
  const r = 0.42;
  if (!S.blocked(S.px + stepX, S.pz, r)) S.px += stepX; else S.vx *= 0.2;
  if (!S.blocked(S.px, S.pz + stepZ, r)) S.pz += stepZ; else S.vz *= 0.2;

  // head bob
  const sp = Math.hypot(S.vx, S.vz);
  S.walkPhase += dt * sp * 1.9;
  const bob = Math.sin(S.walkPhase * 2) * 0.028 * Math.min(1, sp / 3);
  S.py = 1.68 + bob;

  camera.position.set(S.px, S.py, S.pz);
  camera.rotation.set(0, 0, 0);
  camera.rotateY(S.yaw);
  camera.rotateX(S.pitch);
  }

  sky.position.copy(camera.position);
  stars.position.copy(camera.position);

  for (const m of (S.modules || [])) { if (typeof m.update === 'function') m.update(dt, camera); }
  if (!HAS('vehicles')) { updateCars(dt); if (nightFX) nightFX.updateCars(carState); }
  updateLabels();

  // smooth day/night
  if (Math.abs(S.night - S.nightTarget) > 0.002) {
    S.night += (S.nightTarget - S.night) * Math.min(1, dt * 4.5);
    applyTimeOfDay(S.night);
  }

  hudTimer += dt;
  if (hudTimer > 0.6) { hudTimer = 0; updateHud(); }

  renderer.render(scene, camera);
}

/* ------------------------------------------------------------------ init */
async function boot() {
  const bar = $('#lbar-fill'), msg = $('#load-msg');
  const prog = (v) => { bar.style.width = (v * 100) + '%'; };

  msg.textContent = 'بنحمّل بيانات الخريطة…';
  const w = await loadWorld(prog);
  S.world = w;
  prog(0.66);

  msg.textContent = 'بنبني المدينة…';
  await new Promise((r) => setTimeout(r, 16));

  mats.pool = new THREE.MeshBasicMaterial({
    map: poolTexture(), transparent: true, opacity: 0, depthWrite: false,
    blending: THREE.AdditiveBlending, fog: true
  });
  // ground: real Esri World Imagery, in four quadrants so the first paint needs one texture
  const GW = w.X1 - w.X0, GD = w.Z1 - w.Z0;
  const groundMats = [];
  const SKIP_GROUND = HAS('ground');
  const groundMeshes = [];
  for (let qy = 0; qy < (SKIP_GROUND ? 0 : 2); qy++) {
    for (let qx = 0; qx < 2; qx++) {
      const gw = GW / 2, gd = GD / 2;
      const g = new THREE.PlaneGeometry(gw, gd, 1, 1);
      g.rotateX(-Math.PI / 2);
      const mat = new THREE.MeshLambertMaterial({ color: 0x9d9483 });
      const m = new THREE.Mesh(g, mat);
      m.position.set(w.X0 + gw * (qx + 0.5), 0, w.Z0 + gd * (qy + 0.5));
      m.renderOrder = -1;
      scene.add(m);
      groundMats[qy * 2 + qx] = mat;
      groundMeshes[qy * 2 + qx] = m;
    }
  }
  const texLoader = new THREE.TextureLoader();
  const loadQuad = (i) => {
    if (!groundMats[i] || groundMats[i].map) return;
    texLoader.load('data/ground_' + i + '.webp', (tex) => {
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      groundMats[i].map = tex;
      groundMats[i].color.set(0xffffff);
      groundMats[i].needsUpdate = true;
    }, undefined, () => {
      if (!groundMats[i].userData.fb) {
        groundMats[i].userData.fb = true;
        groundMats[i].map = groundTexture(w, urbanField(w));
        groundMats[i].color.set(0xffffff);
        groundMats[i].needsUpdate = true;
      }
    });
  };
  // the quadrant the walker starts in first
  const sq = (w.spawn.z > (w.Z0 + w.Z1) / 2 ? 1 : 0) * 2 + (w.spawn.x > (w.X0 + w.X1) / 2 ? 1 : 0);
  loadQuad(sq);
  setTimeout(() => { for (let i = 0; i < 4; i++) loadQuad(i); }, 900);

  prog(0.74);
  await new Promise((r) => setTimeout(r, 16));
  S.city = buildCity(w, scene, mats, { skipLamps: HAS('light'), skipRoads: HAS('ground') });
  prog(0.9);
  await new Promise((r) => setTimeout(r, 16));

  buildLabels(w.labels || []);
  S.blocked = makeCollider(w, S.city.collide);
  S.roadTest = makeRoadTest(buildRoadIndex(w));
  S.carRig = buildCarRig();
  const extra = [];
  for (const m of (S.modules || [])) if (Array.isArray(m.collide)) extra.push(...m.collide);
  if (extra.length) {
    const base = S.blocked;
    S.blocked = (x, z, r) => base(x, z, r) || extra.some((b) => x > b[0] - r && x < b[2] + r && z > b[1] - r && z < b[3] + r);
  }
  if (!HAS('vehicles')) buildCars(w, S.city.roadSegs);
  const pois = await (await fetch('data/pois.json')).json();
  const street = HAS('clutter') ? { litMat: null, counts: {} } : buildStreet(w, pois, (x, z) => S.blocked(x, z, 0.55), scene, { skipBuildingDressing: HAS('buildings') });
  mats.lit = street.litMat;
  S.city.stats.props = street.counts;
  nightFX = HAS('light') ? null : buildNightFX(w, S.city, scene);

  S.modules = [];
  for (const m of MODULES) {
    try {
      const r = m.build(scene, w, THREE, Object.assign({ mats, spawn: w.spawn, blocked: S.blocked, city: S.city, renderer, getNight: () => S.night }, m.opts || {}));
      if (r) S.modules.push({ name: m.name || 'module', ...r });
    } catch (e) { console.warn('module failed', m.name, e); }
  }
  S.city.stats.modules = S.modules.map((m) => m.name);
  const palms = HAS('clutter') ? null : buildPalms(w, (x, z) => S.blocked(x, z, 0.6), scene);
  const parked = (HAS('clutter') || HAS('vehicles')) ? null : buildParkedCars(w, (x, z) => S.blocked(x, z, 0.4), scene);
  S.city.stats.palms = palms ? palms.count : 0;
  S.city.stats.parked = parked ? parked.count : 0;

  // spawn
  S.px = w.spawn.x; S.pz = w.spawn.z; S.yaw = w.spawn.h || 0;
  if (S.blocked(S.px, S.pz, 0.5)) {
    let done = false;
    for (let rad = 2; rad <= 30 && !done; rad += 2) {
      for (let a = 0; a < 48; a++) {
        const t = a / 48 * Math.PI * 2;
        const nx = S.px + Math.cos(t) * rad, nz = S.pz + Math.sin(t) * rad;
        if (!S.blocked(nx, nz, 0.5)) { S.px = nx; S.pz = nz; done = true; break; }
      }
    }
  }
  camera.position.set(S.px, S.py, S.pz);

  // sun where it actually is over Suez at this moment
  const now = new Date();
  const sp = sunPosition(now, 29.9700, 32.5350);
  const dir = sunDir(Math.max(0.12, sp.alt), sp.az);
  sun.position.copy(dir).multiplyScalar(900);
  sun.target.position.set(0, 0, 0);
  scene.add(sun.target);
  skyU.uSun.value.copy(dir);
  const warm = Math.min(1, Math.max(0, 1 - sp.alt / 0.55));
  sun.color.setRGB(1, 0.96 - 0.2 * warm, 0.86 - 0.36 * warm);
  skyU.uSunCol.value.setRGB(1, 0.95 - 0.22 * warm, 0.8 - 0.35 * warm);
  S.city.stats.sunAlt = +(sp.alt * 180 / Math.PI).toFixed(1);
  applyTimeOfDay(0);
  prog(1);

  setTimeout(() => {
    $('#load').style.opacity = '0';
    setTimeout(() => $('#load').classList.add('hide'), 500);
    if (!CINE) { $('#intro').classList.remove('hide'); $('#btns').classList.remove('hide'); }
  }, 120);

  const stats = S.city.stats;
  window.__suez = { S, stats, renderer, scene, camera, groundMats, applyNight: applyTimeOfDay, driveTick };
  if (CINE) {
    S.cinePath = setupCine();
    S.running = false;
    S.night = 1; S.nightTarget = 1;
    applyTimeOfDay(1);
    for (const m of (S.modules || [])) { if (typeof m.setNight === 'function') m.setNight(1); }
    document.getElementById('intro').classList.add('hide');
    document.getElementById('btns').classList.add('hide');
    document.getElementById('hud').classList.add('hide');
    const _c = document.getElementById('credit'); if (_c) _c.style.display = 'none';
    window.__suez.cine = (t) => cineFrame(t);
    window.__suez.cineInfo = { total: S.cinePath ? S.cinePath.total : 0, road: S.cinePath ? S.cinePath.road : '' };
  }
  console.log('suez ready', stats);
}

/* ------------------------------------------------------------------- ui */
$('#go').addEventListener('click', () => {
  $('#intro').classList.add('hide');
  $('#hud').classList.remove('hide');
  if (isTouch) $('#joy').classList.remove('hide');
  S.running = true;
  last = performance.now();
  if (!isTouch) canvas.requestPointerLock && canvas.requestPointerLock();
});

$('#btn-time').addEventListener('click', () => {
  S.nightTarget = S.nightTarget > 0.5 ? 0 : 1;
  $('#btn-time-i').textContent = S.nightTarget > 0.5 ? '☾' : '☀';
});

$('#btn-mode').addEventListener('click', () => {
  S.mode = S.mode === 'drive' ? 'walk' : 'drive';
  $('#btn-mode-i').textContent = S.mode === 'drive' ? '🚗' : '🚶';
  S.driveSpeed = 0;
  S.py = S.mode === 'drive' ? 1.22 : 1.68;
  if (S.carRig) S.carRig.rig.visible = S.mode === 'drive';
  camera.fov = S.mode === 'drive' ? 80 : 72;
  camera.updateProjectionMatrix();
  if (S.mode === 'drive' && S.carRig) S.carRig.rig.visible = true;
  if (S.carRig && S.mode !== 'drive') S.carRig.beamMat.opacity = 0;
});

$('#btn-help').addEventListener('click', () => {
  S.running = false;
  if (document.pointerLockElement) document.exitPointerLock();
  $('#intro').classList.remove('hide');
  $('#go').textContent = 'كمّل المشي';
});

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

setupControls();
requestAnimationFrame(tick);
boot().catch((e) => {
  console.error(e);
  $('#load-msg').textContent = 'حصلت مشكلة في التحميل: ' + e.message;
});
