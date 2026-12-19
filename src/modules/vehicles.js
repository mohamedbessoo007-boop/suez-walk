/**
 * SUEZ WALK — module: road life (vehicles + pedestrians)
 * Exports: build(scene, world, THREE, opts) -> { group, update(dt, camera) }
 *
 * ASSETS & LICENCES
 *  - No external asset files. Every mesh, colour and texture is generated in code
 *    at runtime (procedural low-poly geometry + one canvas gradient).
 *  - three.js (r160, already a dependency of the app) is MIT — https://github.com/mrdoob/three.js
 *    Used only through the THREE object passed into build(); nothing is imported here.
 *  - This module's own code: MIT.
 *
 * OPTIONAL opts: { seed:number, getNight:()=>0..1, traffic:number(0..2) }
 *  If no getNight is supplied, night is read from the scene's directional/ambient lights,
 *  so the app's existing day/night toggle drives the headlights automatically.
 */

export function build(scene, world, THREE, opts = {}) {
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  let seed = (opts.seed ?? 20261219) >>> 0;
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = (arr) => arr[(rnd() * arr.length) | 0];

  const group = new THREE.Group();
  group.name = 'roadlife';
  scene.add(group);

  /* ---------------------------------------------------------------- geometry builder */
  const RING = (x0, x1, z0, z1) => [[x0, z1], [x1, z1], [x1, z0], [x0, z0]];
  class GB {
    constructor() { this.p = []; this.n = []; this.c = []; this.i = []; this.v = 0; }
    tri(a, b, c, nx, ny, nz, col) {
      this.p.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
      this.n.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
      this.c.push(col[0], col[1], col[2], col[0], col[1], col[2], col[0], col[1], col[2]);
      this.i.push(this.v, this.v + 1, this.v + 2); this.v += 3;
    }
    quad(a, b, c, d, col) {
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l; ny /= l; nz /= l;
      this.tri(a, b, c, nx, ny, nz, col); this.tri(a, c, d, nx, ny, nz, col);
    }
    box(x0, y0, z0, x1, y1, z1, col) {
      this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], col);
      this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], col);
      this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], col);
      this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], col);
      this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], col);
      this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], col);
    }
    // two 4-corner rings (each [[x,z]*4] CCW from top) joined by sides
    band(ra, ya, rb, yb, col) {
      for (let k = 0; k < 4; k++) {
        const k2 = (k + 1) & 3;
        this.quad([ra[k][0], ya, ra[k][1]], [ra[k2][0], ya, ra[k2][1]],
                  [rb[k2][0], yb, rb[k2][1]], [rb[k][0], yb, rb[k][1]], col);
      }
    }
    cap(r, y, col) {
      this.quad([r[0][0], y, r[0][1]], [r[1][0], y, r[1][1]],
                [r[2][0], y, r[2][1]], [r[3][0], y, r[3][1]], col);
    }
    // hexagonal wheel, axis along x
    wheel(cx, cy, cz, r, hw, col, seg = 6) {
      const rings = [];
      for (const s of [-1, 1]) {
        const pts = [];
        for (let k = 0; k < seg; k++) {
          const a = (k / seg) * Math.PI * 2;
          pts.push([cx + s * hw, cy + Math.cos(a) * r, cz + Math.sin(a) * r]);
        }
        rings.push(pts);
      }
      for (let k = 0; k < seg; k++) {
        const k2 = (k + 1) % seg;
        this.quad(rings[0][k], rings[0][k2], rings[1][k2], rings[1][k], col);
      }
      for (const [idx, s] of [[0, -1], [1, 1]]) {
        const pts = rings[idx];
        for (let k = 1; k < seg - 1; k++) {
          const a = pts[0], b = pts[k], c = pts[k + 1];
          const nx = s, ny = 0, nz = 0;
          if (s > 0) this.tri(a, b, c, nx, ny, nz, col);
          else this.tri(a, c, b, nx, ny, nz, col);
        }
      }
    }
    build() {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
      g.setIndex(this.v > 65535 ? new THREE.Uint32BufferAttribute(this.i, 1)
                                : new THREE.Uint16BufferAttribute(this.i, 1));
      g.computeBoundingSphere();
      return g;
    }
  }

  const WHITE = [1, 1, 1];
  const GLASS = [0.11, 0.13, 0.16];
  const TYRE = [0.09, 0.09, 0.10];
  const TRIM = [0.55, 0.56, 0.58];
  const DARK = [0.25, 0.25, 0.27];

  /* ------------------------------------------------------------------- vehicles */
  // all vehicles are built facing +z, wheels on y=0, true scale (metres)
  function sedan() {
    const g = new GB();
    g.wheel(-0.82, 0.31, 1.32, 0.31, 0.13, TYRE);
    g.wheel(0.82, 0.31, 1.32, 0.31, 0.13, TYRE);
    g.wheel(-0.82, 0.31, -1.28, 0.31, 0.13, TYRE);
    g.wheel(0.82, 0.31, -1.28, 0.31, 0.13, TYRE);
    // sills + body
    g.band(RING(-0.87, 0.87, -2.05, 2.05), 0.28, RING(-0.9, 0.9, -2.1, 2.1), 0.72, WHITE);
    g.cap(RING(-0.9, 0.9, -2.1, 2.1), 0.72, WHITE);
    // bonnet + boot lower than cabin
    g.band(RING(-0.88, 0.88, -2.06, -1.35), 0.72, RING(-0.84, 0.84, -2.0, -1.3), 0.88, WHITE);
    g.cap(RING(-0.84, 0.84, -2.0, -1.3), 0.88, WHITE);
    g.band(RING(-0.88, 0.88, 1.05, 2.06), 0.72, RING(-0.84, 0.84, 0.95, 2.0), 0.84, WHITE);
    g.cap(RING(-0.84, 0.84, 0.95, 2.0), 0.84, WHITE);
    // glasshouse
    g.band(RING(-0.88, 0.88, -1.35, 1.05), 0.72, RING(-0.85, 0.85, -1.32, 1.0), 0.98, WHITE);
    g.band(RING(-0.85, 0.85, -1.32, 1.0), 0.98, RING(-0.72, 0.72, -1.16, 0.62), 1.4, GLASS);
    g.band(RING(-0.72, 0.72, -1.16, 0.62), 1.4, RING(-0.7, 0.7, -1.14, 0.6), 1.46, WHITE);
    g.cap(RING(-0.7, 0.7, -1.14, 0.6), 1.46, WHITE);
    // bumpers
    g.box(-0.9, 0.3, 2.05, 0.9, 0.52, 2.16, TRIM);
    g.box(-0.9, 0.3, -2.16, 0.9, 0.52, -2.05, TRIM);
    return g.build();
  }
  function microbus() {
    const g = new GB();
    for (const z of [1.6, -1.55]) for (const x of [-0.86, 0.86]) g.wheel(x, 0.34, z, 0.34, 0.15, TYRE);
    g.band(RING(-0.96, 0.96, -2.5, 2.5), 0.3, RING(-0.99, 0.99, -2.55, 2.45), 1.02, WHITE);
    g.band(RING(-0.99, 0.99, -2.55, 2.45), 1.02, RING(-0.96, 0.96, -2.52, 2.4), 1.78, GLASS);
    g.band(RING(-0.96, 0.96, -2.52, 2.4), 1.78, RING(-0.9, 0.9, -2.5, 2.3), 2.02, WHITE);
    g.cap(RING(-0.9, 0.9, -2.5, 2.3), 2.02, WHITE);
    // windscreen + nose
    g.band(RING(-0.99, 0.99, 2.45, 2.56), 0.72, RING(-0.95, 0.95, 2.3, 2.44), 1.72, GLASS);
    g.box(-0.95, 0.3, 2.5, 0.95, 0.75, 2.62, TRIM);
    g.box(-0.98, 0.95, -2.6, 0.98, 1.35, -2.5, GLASS);
    return g.build();
  }
  function tuktuk() {
    const g = new GB();
    g.wheel(-0.52, 0.26, 0.78, 0.26, 0.09, TYRE);
    g.wheel(-0.52, 0.26, -0.72, 0.26, 0.1, TYRE);
    g.wheel(0.52, 0.26, -0.72, 0.26, 0.1, TYRE);
    // floor + cabin front
    g.box(-0.6, 0.3, -0.95, 0.6, 0.58, 0.95, WHITE);
    g.band(RING(-0.6, 0.6, -0.15, 0.95), 0.58, RING(-0.58, 0.58, -0.1, 0.86), 1.3, GLASS);
    g.band(RING(-0.58, 0.58, -0.1, 0.86), 1.3, RING(-0.56, 0.56, -0.08, 0.7), 1.55, WHITE);
    g.cap(RING(-0.56, 0.56, -0.08, 0.7), 1.55, WHITE);
    // rear canopy over open benches
    g.box(-0.62, 1.42, -0.98, -0.54, 1.56, 0.1, WHITE);
    g.box(0.54, 1.42, -0.98, 0.62, 1.56, 0.1, WHITE);
    g.box(-0.66, 1.56, -1.02, 0.66, 1.66, 0.12, WHITE);
    g.box(-0.6, 0.58, -0.98, 0.6, 0.86, -0.72, DARK);
    return g.build();
  }
  function motorbike() {
    const g = new GB();
    g.wheel(0, 0.3, 0.66, 0.3, 0.07, TYRE);
    g.wheel(0, 0.3, -0.62, 0.3, 0.07, TYRE);
    g.box(-0.1, 0.42, -0.5, 0.1, 0.78, 0.42, WHITE);      // tank / frame
    g.box(-0.14, 0.72, -0.42, 0.14, 0.84, 0.05, DARK);    // seat
    g.box(-0.34, 0.95, 0.42, 0.34, 1.03, 0.5, TRIM);      // bars
    // rider
    g.band(RING(-0.2, 0.2, -0.36, 0.18), 0.78, RING(-0.24, 0.24, -0.3, 0.24), 1.32, DARK);
    g.box(-0.22, 0.72, 0.16, -0.1, 1.02, 0.44, DARK);
    g.box(0.1, 0.72, 0.16, 0.22, 1.02, 0.44, DARK);
    g.box(-0.12, 1.32, -0.14, 0.12, 1.6, 0.1, [0.45, 0.33, 0.26]); // head (skin-ish, tinted)
    return g.build();
  }
  function handcart() {
    const g = new GB();
    g.wheel(-0.45, 0.28, -0.1, 0.28, 0.07, TYRE);
    g.wheel(0.45, 0.28, -0.1, 0.28, 0.07, TYRE);
    g.box(-0.5, 0.52, -0.85, 0.5, 0.6, 0.75, [0.42, 0.3, 0.2]);   // deck
    g.box(-0.42, 0.6, -0.75, 0.42, 1.0, 0.1, [0.75, 0.62, 0.32]); // load
    g.box(-0.44, 1.0, -0.7, 0.44, 1.2, 0.05, [0.3, 0.5, 0.28]);
    g.box(-0.05, 0.6, 0.75, 0.05, 0.68, 1.35, [0.4, 0.3, 0.22]);  // handle
    g.box(-0.5, 0.28, 0.6, -0.42, 0.56, 0.7, [0.4, 0.3, 0.22]);
    g.box(0.42, 0.28, 0.6, 0.5, 0.56, 0.7, [0.4, 0.3, 0.22]);
    return g.build();
  }

  // headlight (white) + taillight (red) boxes for one vehicle
  function lightsGeo(fz, rz, hx, yf, yr, single) {
    const g = new GB();
    const W = [1.0, 0.96, 0.86], R = [1.0, 0.12, 0.08];
    if (single) {
      g.box(-0.11, yf - 0.09, fz - 0.02, 0.11, yf + 0.09, fz + 0.06, W);
      g.box(-0.1, yr - 0.08, rz - 0.06, 0.1, yr + 0.08, rz + 0.02, R);
    } else {
      for (const s of [-1, 1]) {
        g.box(s * hx - 0.14, yf - 0.1, fz - 0.02, s * hx + 0.14, yf + 0.1, fz + 0.06, W);
        g.box(s * hx - 0.16, yr - 0.09, rz - 0.06, s * hx + 0.16, yr + 0.09, rz + 0.02, R);
      }
    }
    return g.build();
  }

  /* -------------------------------------------------------------- pedestrians */
  function pedBody() {
    const g = new GB();
    const TROUSER = [0.19, 0.20, 0.23];
    g.box(-0.17, 0.0, -0.09, -0.03, 0.82, 0.09, TROUSER);          // left leg
    g.box(0.03, 0.0, -0.09, 0.17, 0.82, 0.09, TROUSER);            // right leg
    g.box(-0.17, 0.0, -0.06, -0.03, 0.08, 0.12, [0.1, 0.1, 0.11]); // shoes
    g.box(0.03, 0.0, -0.06, 0.17, 0.08, 0.12, [0.1, 0.1, 0.11]);
    // torso: narrow waist, wider chest, slight taper front-to-back
    g.band(RING(-0.15, 0.15, -0.1, 0.1), 0.8, RING(-0.19, 0.19, -0.12, 0.12), 1.36, WHITE);
    g.cap(RING(-0.19, 0.19, -0.12, 0.12), 1.36, WHITE);
    g.box(-0.245, 0.86, -0.075, -0.175, 1.32, 0.075, WHITE);        // arms
    g.box(0.175, 0.86, -0.075, 0.245, 1.32, 0.075, WHITE);
    g.box(-0.24, 1.3, -0.11, 0.24, 1.38, 0.11, WHITE);              // shoulders
    return g.build();
  }
  function pedHead() {
    const g = new GB();
    g.box(-0.05, 1.36, -0.05, 0.05, 1.44, 0.05, WHITE);            // neck
    g.box(-0.095, 1.43, -0.1, 0.095, 1.65, 0.08, WHITE);           // head
    return g.build();
  }

  /* ------------------------------------------------------------------ materials */
  const vehMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const uTime = { value: 0 };
  function animMat(base) {
    base.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = uTime;
      sh.vertexShader = 'attribute float aPhase;\nattribute float aAmp;\nuniform float uTime;\n' + sh.vertexShader;
      sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', `
        #include <begin_vertex>
        float ph = aPhase + uTime * 5.2;
        float sw = sin(ph);
        float legW = clamp((0.86 - transformed.y) / 0.86, 0.0, 1.0);
        float side = transformed.x < 0.0 ? -1.0 : 1.0;
        transformed.z += sw * side * 0.34 * aAmp * legW;
        transformed.y += (abs(cos(ph)) - 0.6) * 0.05 * aAmp;
      `);
    };
    base.customProgramCacheKey = () => 'suezPedAnim';
    return base;
  }
  const pedMat = animMat(new THREE.MeshLambertMaterial({ vertexColors: true }));
  const headMat = animMat(new THREE.MeshLambertMaterial({ color: 0xffffff }));

  const lightMat = new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, opacity: 0, depthWrite: false,
    blending: THREE.AdditiveBlending, toneMapped: false
  });
  function glowTex() {
    const S = 64, cv = document.createElement('canvas');
    cv.width = cv.height = S;
    const c = cv.getContext('2d');
    const g = c.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.45, 'rgba(255,240,210,0.45)');
    g.addColorStop(1, 'rgba(255,220,170,0)');
    c.fillStyle = g; c.fillRect(0, 0, S, S);
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }
  const beamMat = new THREE.MeshBasicMaterial({
    map: glowTex(), transparent: true, opacity: 0, depthWrite: false,
    blending: THREE.AdditiveBlending, toneMapped: false
  });
  const beamGeo = (() => {
    const g = new THREE.PlaneGeometry(1, 1);
    g.rotateX(-Math.PI / 2);
    g.scale(3.2, 1, 7.5);
    g.translate(0, 0.03, 4.4);
    return g;
  })();

  /* ------------------------------------------------------------------- the map */
  const TILE = 600;
  const tileKey = (x, z) => (((x / TILE) | 0) + 512) * 4096 + (((z / TILE) | 0) + 512);
  const isWater = (x, z) => {
    const i = ((x - world.X0) / world.cell) | 0, j = ((z - world.Z0) / world.cell) | 0;
    if (i < 0 || j < 0 || i >= world.GX || j >= world.GZ) return false;
    const idx = j * world.GX + i;
    return ((world.mask[idx >> 3] >> (idx & 7)) & 1) === 1;
  };

  const VEH_COLS = [0xd8dade, 0x2b3038, 0x8f2f2f, 0xe9e9ec, 0x2f4f7a, 0xc9a227, 0x3f6b4a,
                    0x7a7f86, 0xb0b4ba, 0x5c4a3a, 0x9b3a3a, 0x274a5e];
  const MB_COLS = [0xe6e7ea, 0x2e4f7a, 0xb8bcc2, 0xd9d3c4, 0x3f6b4a, 0x7c2f2f];
  const TUK_COLS = [0x1e6fbf, 0x1f8a5a, 0xc0392b, 0x2f4f7a, 0xd9a02b];
  const PED_COLS = [0x2c3138, 0xd8d3c6, 0x4a5a6a, 0x8f2f2f, 0x33564a, 0x6b5a4a, 0xb8b0a0, 0x1f2b3a];
  const SKIN = [0xc99a70, 0xb08155, 0xd7ab84, 0x9a6d45, 0x2a2a30, 0x6b4a2f];

  const tiles = new Map();          // key -> {veh:{type:[mats]}, ped:[[mats]],[heads]}
  const tileOf = (x, z) => {
    const k = tileKey(x, z);
    let t = tiles.get(k);
    if (!t) { t = { veh: [], ped: [], head: [] }; tiles.set(k, t); }
    return t;
  };

  const SPACING = { 2: 75, 3: 24, 4: 18, 5: 22, 6: 40, 7: 30, 8: 90 };
  const TYPES = ['sedan', 'microbus', 'tuktuk', 'moto', 'cart'];
  const TYPE_W = { sedan: 0.66, microbus: 0.13, tuktuk: 0.1, moto: 0.08, cart: 0.03 };

  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3();
  const _s = new THREE.Vector3(1, 1, 1), _up = new THREE.Vector3(0, 1, 0);
  const mtx = (x, y, z, yaw) => {
    _p.set(x, y, z);
    _q.setFromAxisAngle(_up, yaw);
    return new THREE.Matrix4().compose(_p, _q, _s);
  };

  const drivable = new Map();       // tile key -> [{x1,z1,x2,z2,cls,w}]
  const walkable = new Map();
  function pushSeg(map, k, seg) {
    let a = map.get(k);
    if (!a) { a = []; map.set(k, a); }
    a.push(seg);
  }

  // ---- parked cars, standing pedestrians: one pass over the road network
  const parkSpots = [];
  for (const r of world.roads) {
    if (r.bridge) continue;
    const cls = r.cls;
    const p = r.pts, n = p.length / 2;
    if (n < 2) continue;
    const sp = SPACING[cls];
    for (let i = 0; i < n - 1; i++) {
      const x1 = p[i * 2], z1 = p[i * 2 + 1], x2 = p[i * 2 + 2], z2 = p[i * 2 + 3];
      const dx = x2 - x1, dz = z2 - z1, len = Math.hypot(dx, dz);
      if (len < 0.5) continue;
      const ux = dx / len, uz = dz / len;
      const yawF = Math.atan2(ux, uz);
      const k = tileKey((x1 + x2) / 2, (z1 + z2) / 2);
      if (cls <= 6 && len > 16) pushSeg(drivable, k, { x1, z1, x2, z2, cls, w: r.w, ux, uz, len });
      if ((cls <= 7 || cls === 9 || cls === 10) && len > 8) pushSeg(walkable, k, { x1, z1, x2, z2, w: r.w, cls, ux, uz, len });

      if (!sp) continue;
      const half = r.w / 2;
      const off = half - 1.08;
      // cars parked in the direction of travel on each kerb
      for (const side of [1, -1]) {
        const jitter = (rnd() - 0.5) * sp * 0.55;
        let d = sp * 0.6 + jitter;
        for (; d < len - 4; d += sp * (0.8 + rnd() * 0.5)) {
          if (rnd() < 0.22) continue;
          const px = x1 + ux * d - uz * off * side;
          const pz = z1 + uz * d + ux * off * side;
          if (isWater(px, pz)) continue;
          let t = 'sedan';
          const rr = rnd();
          if (rr < 0.13) t = 'microbus';
          else if (rr < 0.19) t = 'tuktuk';
          else if (rr < 0.25) t = 'moto';
          parkSpots.push({ x: px, z: pz, yaw: yawF + (side > 0 ? 0 : Math.PI) + (rnd() - 0.5) * 0.06, t, cls });
        }
      }
    }
  }
  // distribute parked cars into tiles
  const colOf = (hex) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
  for (const s of parkSpots) {
    const t = tileOf(s.x, s.z);
    const arr = (t.veh[s.t] || (t.veh[s.t] = []));
    arr.push([s.x, 0.17, s.z, s.yaw, s.t === 'sedan' ? pick(VEH_COLS) : s.t === 'microbus' ? pick(MB_COLS) : s.t === 'tuktuk' ? pick(TUK_COLS) : 0x3a3a3e]);
  }
  // standing people: cluster at road ends / corners
  for (let i = 0; i < 900; i++) {
    const r = world.roads[(rnd() * world.roads.length) | 0];
    if (!r || r.cls > 7 || r.bridge) continue;
    const p = r.pts, n = p.length / 2;
    if (n < 2) continue;
    const i2 = (rnd() * (n - 1)) | 0;
    const x = p[i2 * 2], z = p[i2 * 2 + 1];
    if (isWater(x, z)) continue;
    const side = rnd() < 0.5 ? 1 : -1;
    const dx = p[i2 * 2 + 2] - x, dz = p[i2 * 2 + 3] - z, l = Math.hypot(dx, dz) || 1;
    const off = r.w / 2 + 0.75;
    const px = x - dz / l * off * side, pz = z + dx / l * off * side;
    const t = tileOf(px, pz);
    t.ped.push([px, 0.05, pz, rnd() * 6.28, pick(PED_COLS)]);
    t.head.push([px, 0.05, pz, rnd() * 6.28, pick(SKIN)]);
  }

  /* --------------------------------------------------- static instanced batches */
  const geos = {
    sedan: sedan(), microbus: microbus(), tuktuk: tuktuk(), moto: motorbike(), cart: handcart(),
    pedBody: pedBody(), pedHead: pedHead()
  };
  const ZERO_ANIM = { aPhase: 0, aAmp: 0 };

  function instBatch(geo, mat, list, animated) {
    const n = list.length;
    if (!n) return null;
    const mesh = new THREE.InstancedMesh(geo, mat, n);
    const col = new Float32Array(n * 3);
    const ph = new Float32Array(n), am = new Float32Array(n);
    const c = new THREE.Color();
    for (let i = 0; i < n; i++) {
      const it = list[i];
      mesh.setMatrixAt(i, mtx(it[0], it[1], it[2], it[3]));
      c.set(it[4]); col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
      ph[i] = animated ? rnd() * 6.28 : 0; am[i] = 0;
    }
    mesh.instanceColor = new THREE.InstancedBufferAttribute(col, 3);
    if (animated) {
      geo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(ph, 1));
      geo.setAttribute('aAmp', new THREE.InstancedBufferAttribute(am, 1));
    } else {
      geo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(ph, 1));
      geo.setAttribute('aAmp', new THREE.InstancedBufferAttribute(am, 1));
    }
    mesh.frustumCulled = true;
    mesh.computeBoundingSphere && mesh.computeBoundingSphere();
    return mesh;
  }

  let staticCount = 0;
  for (const t of tiles.values()) {
    for (const ty of TYPES) {
      const list = t.veh[ty];
      if (!list || !list.length) continue;
      const m = instBatch(geos[ty], vehMat, list, false);
      if (m) { group.add(m); staticCount += list.length; }
    }
    if (t.ped.length) {
      const b = instBatch(geos.pedBody, pedMat, t.ped, false);
      const h = instBatch(geos.pedHead, headMat, t.head, false);
      if (b) group.add(b);
      if (h) group.add(h);
      staticCount += t.ped.length;
    }
  }

  /* --------------------------------------------------------------- moving traffic */
  const carGeos = { sedan: geos.sedan, microbus: geos.microbus, tuktuk: geos.tuktuk, moto: geos.moto };
  const lightGeos = {
    sedan: lightsGeo(2.16, -2.16, 0.62, 0.62, 0.62, false),
    microbus: lightsGeo(2.62, -2.6, 0.7, 0.6, 0.9, false),
    tuktuk: lightsGeo(0.98, -1.02, 0.42, 0.72, 0.7, true),
    moto: lightsGeo(0.78, -0.72, 0, 0.78, 0.72, true)
  };
  const trafN = { sedan: 44, microbus: 10, tuktuk: 6, moto: 8 };
  const kMul = clamp(opts.traffic ?? 1, 0, 2);
  const traffic = [];
  const dyn = {};
  for (const ty of Object.keys(trafN)) {
    const n = Math.max(1, Math.round(trafN[ty] * kMul));
    const body = new THREE.InstancedMesh(carGeos[ty], vehMat, n);
    body.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const col = new Float32Array(n * 3), c = new THREE.Color();
    for (let i = 0; i < n; i++) {
      c.set(ty === 'sedan' ? pick(VEH_COLS) : ty === 'microbus' ? pick(MB_COLS) : ty === 'tuktuk' ? pick(TUK_COLS) : pick([0x2c3138, 0x8f2f2f, 0x2f4f7a]));
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
    body.instanceColor = new THREE.InstancedBufferAttribute(col, 3);
    body.frustumCulled = false;
    group.add(body);
    const lights = new THREE.InstancedMesh(lightGeos[ty], lightMat, n);
    lights.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    lights.frustumCulled = false;
    group.add(lights);
    const beams = new THREE.InstancedMesh(beamGeo, beamMat, n);
    beams.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    beams.frustumCulled = false;
    group.add(beams);
    dyn[ty] = { body, lights, beams, n };
  }
  // each car: segment list index, s along the segment, speed, dir
  for (const ty of Object.keys(dyn)) {
    for (let i = 0; i < dyn[ty].n; i++) {
      traffic.push({ ty, seg: null, s: 0, dir: rnd() < 0.5 ? 1 : -1, sp: 6 + rnd() * 8, idx: i });
    }
  }

  function segNear(x, z) {
    const gx = (x / TILE) | 0, gz = (z / TILE) | 0;
    for (let ring = 0; ring < 6; ring++) {
      const cands = [];
      for (let dx = -ring; dx <= ring; dx++) {
        for (let dz = -ring; dz <= ring; dz++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue;
          const a = drivable.get((gx + dx + 512) * 4096 + (gz + dz + 512));
          if (a) for (const s of a) cands.push(s);
        }
      }
      if (cands.length) return pick(cands);
    }
    return null;
  }
  function placeCar(c, cx, cz) {
    const s = segNear(cx, cz);
    if (!s) return false;
    c.seg = s; c.s = rnd() * s.len; c.dir = rnd() < 0.5 ? 1 : -1;
    c.sp = 5.5 + rnd() * 9;
    return true;
  }

  /* --------------------------------------------------------------- walking people */
  const walkN = Math.round(150 * clamp(opts.peds ?? 1, 0.2, 2));
  const walk = [];
  const wbGeo = geos.pedBody.clone(), whGeo = geos.pedHead.clone();
  const wBody = new THREE.InstancedMesh(wbGeo, pedMat, walkN);
  wBody.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  wBody.frustumCulled = false;
  const wHead = new THREE.InstancedMesh(whGeo, headMat, walkN);
  wHead.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  wHead.frustumCulled = false;
  {
    const col = new Float32Array(walkN * 3), col2 = new Float32Array(walkN * 3);
    const ph = new Float32Array(walkN), am = new Float32Array(walkN);
    const c = new THREE.Color();
    for (let i = 0; i < walkN; i++) {
      c.set(pick(PED_COLS)); col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
      c.set(pick(SKIN)); col2[i * 3] = c.r; col2[i * 3 + 1] = c.g; col2[i * 3 + 2] = c.b;
      ph[i] = rnd() * 6.28; am[i] = 0.85 + rnd() * 0.35;
    }
    wBody.instanceColor = new THREE.InstancedBufferAttribute(col, 3);
    wHead.instanceColor = new THREE.InstancedBufferAttribute(col2, 3);
    wbGeo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(ph, 1));
    wbGeo.setAttribute('aAmp', new THREE.InstancedBufferAttribute(am, 1));
    whGeo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(ph, 1));
    whGeo.setAttribute('aAmp', new THREE.InstancedBufferAttribute(am, 1));
    for (let i = 0; i < walkN; i++) walk.push({ seg: null, s: 0, dir: 1, sp: 1.1 + rnd() * 0.5, side: 1 });
  }
  group.add(wBody); group.add(wHead);

  function walkNear(x, z) {
    const gx = (x / TILE) | 0, gz = (z / TILE) | 0;
    for (let ring = 0; ring < 5; ring++) {
      const cands = [];
      for (let dx = -ring; dx <= ring; dx++) {
        for (let dz = -ring; dz <= ring; dz++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue;
          const a = walkable.get((gx + dx + 512) * 4096 + (gz + dz + 512));
          if (a) for (const s of a) cands.push(s);
        }
      }
      if (cands.length) return pick(cands);
    }
    return null;
  }

  /* --------------------------------------------------------------- night sensing */
  let sunL = null, ambL = null, sunBase = null;
  scene.traverse((o) => {
    if (o.isDirectionalLight && !sunL) sunL = o;
    else if (o.isAmbientLight && !ambL) ambL = o;
  });
  let night = 0, appliedNight = -1;
  function readNight() {
    if (typeof opts.getNight === 'function') return clamp(opts.getNight(), 0, 1);
    if (typeof opts.night === 'number') return clamp(opts.night, 0, 1);
    if (sunL) {
      if (sunBase === null) sunBase = Math.max(0.001, sunL.intensity);
      const n1 = clamp(1 - sunL.intensity / sunBase, 0, 1);
      const n2 = ambL ? clamp(ambL.intensity / 0.55, 0, 1) : 0;
      return clamp(Math.max(n1, n2), 0, 1);
    }
    return 0;
  }

  /* --------------------------------------------------------------------- update */
  const _lm = new THREE.Matrix4();
  let t0 = 0;
  function update(dt, camera) {
    dt = Math.min(0.1, dt || 0);
    uTime.value += dt;
    const cx = camera ? camera.position.x : (walk.length ? 0 : 0);
    const cz = camera ? camera.position.z : 0;

    night = readNight();
    if (Math.abs(night - appliedNight) > 0.01) {
      appliedNight = night;
      const k = Math.pow(night, 1.35);
      lightMat.opacity = 0.12 + 0.88 * k;
      beamMat.opacity = 0.75 * k;
    }

    // ---- traffic
    for (const c of traffic) {
      if (!c.seg || Math.abs(c.seg.x1 - cx) > 520 || Math.abs(c.seg.z1 - cz) > 520) {
        if (!c.seg || rnd() < 0.25) placeCar(c, cx, cz);
        if (!c.seg) continue;
      }
      const s = c.seg;
      c.s += c.sp * dt;
      if (c.s > s.len) {
        if (rnd() < 0.5) { c.dir = -c.dir; c.s = 0; }
        else if (!placeCar(c, cx, cz)) c.s = 0;
        else continue;
      }
      const t = c.s / s.len;
      const lane = (s.w * 0.24) * c.dir;
      const px = s.x1 + (s.x2 - s.x1) * t - s.uz * lane;
      const pz = s.z1 + (s.z2 - s.z1) * t + s.ux * lane;
      const yaw = Math.atan2(s.ux * c.dir, s.uz * c.dir);
      const d = dyn[c.ty];
      _p.set(px, 0.17, pz);
      _q.setFromAxisAngle(_up, yaw);
      _lm.compose(_p, _q, _s);
      d.body.setMatrixAt(c.idx, _lm);
      d.lights.setMatrixAt(c.idx, _lm);
      d.beams.setMatrixAt(c.idx, _lm);
    }
    for (const ty of Object.keys(dyn)) {
      dyn[ty].body.instanceMatrix.needsUpdate = true;
      dyn[ty].lights.instanceMatrix.needsUpdate = true;
      dyn[ty].beams.instanceMatrix.needsUpdate = true;
    }

    // ---- walking people
    for (let i = 0; i < walk.length; i++) {
      const p = walk[i];
      if (!p.seg || Math.abs(p.seg.x1 - cx) > 300 || Math.abs(p.seg.z1 - cz) > 300) {
        const s2 = walkNear(cx, cz);
        if (s2) { p.seg = s2; p.s = rnd() * s2.len; p.dir = rnd() < 0.5 ? 1 : -1; p.side = rnd() < 0.5 ? 1 : -1; }
        if (!p.seg) continue;
      }
      const s = p.seg;
      p.s += p.sp * dt;
      if (p.s > s.len) { p.s = 0; if (rnd() < 0.5) p.dir = -p.dir; }
      const t = p.s / s.len;
      const off = s.w / 2 + 0.7 + rnd() * 0.0;
      const px = s.x1 + (s.x2 - s.x1) * t - s.uz * off * p.side;
      const pz = s.z1 + (s.z2 - s.z1) * t + s.ux * off * p.side;
      const yaw = Math.atan2(s.ux * p.dir, s.uz * p.dir);
      _p.set(px, 0.05, pz);
      _q.setFromAxisAngle(_up, yaw);
      _lm.compose(_p, _q, _s);
      wBody.setMatrixAt(i, _lm);
      wHead.setMatrixAt(i, _lm);
    }
    wBody.instanceMatrix.needsUpdate = true;
    wHead.instanceMatrix.needsUpdate = true;
  }

  return {
    group,
    update,
    stats: {
      parked: parkSpots.length, standing: staticCount, traffic: traffic.length, walkers: walkN,
      tiles: tiles.size
    }
  };
}
