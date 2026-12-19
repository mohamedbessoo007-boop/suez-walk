/**
 * suez-walk module: GROUND — satellite imagery + real street surface.
 * Drop-in: export function build(scene, world, THREE, opts) -> { group, update(dt, camera) }
 *
 * ASSETS AND LICENCES (every external thing this module touches)
 *  - Esri "World Imagery" basemap tiles, streamed at runtime from
 *    server.arcgisonline.com (ArcGIS REST tile endpoint). Imagery (c) Esri, Maxar,
 *    Earthstar Geographics and the GIS User Community. Free basemap use with a
 *    visible attribution credit, which this module adds to the page. No Google
 *    imagery anywhere in this file.
 *  - OpenStreetMap road geometry: (c) OpenStreetMap contributors, ODbL 1.0.
 *    Already baked into `world.roads` by the app; not re-fetched here.
 *  - three.js: MIT (passed in as the THREE argument, not bundled here).
 *  - Every other texture in this module is generated procedurally in code
 *    (noise canvases). No third-party art, no fonts, no models.
 *
 * WHAT IT DRAWS
 *  1. A sand-coloured base plane so frame one is never empty.
 *  2. Streamed satellite imagery in two tile layers (z15 far, z17 near) that
 *     follow the camera. Tiles load after the first frame, never block it.
 *  3. The OSM roads on top: asphalt by class, concrete kerbs + pavements,
 *     dashed lane lines and edge lines on main streets, speed bumps on
 *     residential streets, dirt/sand shoulders on the unpaved edges.
 *  4. A visible attribution credit line (bottom-right).
 *
 * opts (all optional): { geo:{lat0,lon0,mlat}, layers:[...], hideCredit:false,
 *                        anisotropy:4, maxTiles:6 }
 */

export function build(scene, world, THREE, opts) {
  opts = opts || {};
  const geo = Object.assign({ lat0: 29.97, lon0: 32.535, mlat: 110950 }, opts.geo || {});
  const mlon = 111320 * Math.cos(geo.lat0 * Math.PI / 180);
  const R = Math.PI / 180;

  const group = new THREE.Group();
  group.name = 'ground';
  scene.add(group);

  /* ---------------------------------------------------------- projections */
  const wx = (lon) => (lon - geo.lon0) * mlon;
  const wz = (lat) => -(lat - geo.lat0) * geo.mlat;
  const mercX = (lon, z) => (lon + 180) / 360 * Math.pow(2, z);
  const mercY = (lat, z) => {
    const s = Math.sin(lat * R);
    return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * Math.pow(2, z);
  };
  const invX = (x, z) => x / Math.pow(2, z) * 360 - 180;
  const invY = (y, z) => {
    const n = Math.PI - 2 * Math.PI * y / Math.pow(2, z);
    return 180 / Math.PI * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  };
  const TILE_URL = (z, x, y) =>
    'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/' + z + '/' + y + '/' + x;

  const X0 = world.X0, X1 = world.X1, Z0 = world.Z0, Z1 = world.Z1;

  /* ------------------------------------------------------- day / night dim */
  // The app has no explicit night flag in this interface, so read the scene fog
  // colour, which the app already animates between day and night.
  let dayF = 1;
  const _fc = new THREE.Color();
  function readDay() {
    if (typeof opts.getNight === 'function') {
      const n = opts.getNight();
      if (typeof n === 'number' && isFinite(n)) return Math.max(0, Math.min(1, 1 - n));
    }
    const f = scene.fog && scene.fog.color;
    if (!f) return 1;
    const lum = 0.2126 * f.r + 0.7152 * f.g + 0.0722 * f.b;
    return Math.max(0, Math.min(1, (lum - 0.05) / 0.5));
  }

  /* --------------------------------------------------------------- base plane */
  function noiseCanvas(size, base, amp, seed) {
    const cv = document.createElement('canvas');
    cv.width = cv.height = size;
    const c = cv.getContext('2d');
    const img = c.createImageData(size, size);
    let s = seed || 7;
    const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    for (let i = 0; i < size * size; i++) {
      const n = (rnd() - 0.5) * amp;
      img.data[i * 4] = Math.max(0, Math.min(255, base[0] + n));
      img.data[i * 4 + 1] = Math.max(0, Math.min(255, base[1] + n * 0.92));
      img.data[i * 4 + 2] = Math.max(0, Math.min(255, base[2] + n * 0.8));
      img.data[i * 4 + 3] = 255;
    }
    c.putImageData(img, 0, 0);
    return cv;
  }

  const baseTex = new THREE.CanvasTexture(noiseCanvas(128, [188, 172, 142], 26, 91));
  baseTex.colorSpace = THREE.SRGBColorSpace;
  baseTex.wrapS = baseTex.wrapT = THREE.RepeatWrapping;
  baseTex.repeat.set(24, 24);
  const baseMat = new THREE.MeshLambertMaterial({ map: baseTex });
  const baseGeo = new THREE.PlaneGeometry((X1 - X0) + 6000, (Z1 - Z0) + 6000);
  baseGeo.rotateX(-Math.PI / 2);
  const baseMesh = new THREE.Mesh(baseGeo, baseMat);
  baseMesh.position.set((X0 + X1) / 2, -0.8, (Z0 + Z1) / 2);
  group.add(baseMesh);

  /* ------------------------------------------------------------ tile layers */
  const aniso = opts.anisotropy || 8;
  const layers = (opts.layers || [
    { z: 15, r: 2, y: 0.02 },   // ~1.06 km per tile: everything the fog hides
    { z: 17, r: 2, y: 0.06 }    // ~265 m per tile: real rooftops around you
  ]).map((L) => Object.assign({ slots: [], cx: 1e9, cy: 1e9 }, L));
  // nearest tiles first, so the ground under your feet sharpens before the horizon
  for (const L of layers) {
    L.offsets = [];
    for (let dy = -L.r; dy <= L.r; dy++) for (let dx = -L.r; dx <= L.r; dx++) L.offsets.push([dx, dy]);
    L.offsets.sort((a, b) => (a[0] * a[0] + a[1] * a[1]) - (b[0] * b[0] + b[1] * b[1]));
  }

  const planeGeo = new THREE.PlaneGeometry(1, 1);
  planeGeo.rotateX(-Math.PI / 2);

  for (const L of layers) {
    const n = (L.r * 2 + 1) * (L.r * 2 + 1);
    for (let i = 0; i < n; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: true });
      const mesh = new THREE.Mesh(planeGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = -2;
      group.add(mesh);
      L.slots.push({ mesh, key: '', tex: null, fade: 0, alpha: 1 });
    }
  }

  /* --------------------------------------------------------- tile fetching */
  const cache = new Map();       // key -> texture
  const order = [];              // insertion order for eviction
  const queue = [];
  let active = 0;
  const MAX_ACTIVE = opts.maxTiles || 6;
  const MAX_CACHE = 96;      // ~34 MB of tile textures at most
  let disposed = false;

  function pump() {
    while (active < MAX_ACTIVE && queue.length) {
      const job = queue.shift();
      active++;
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        active--;
        if (disposed) return;
        const tex = new THREE.Texture(img);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = aniso;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.generateMipmaps = true;
        tex.needsUpdate = true;
        cache.set(job.key, tex);
        order.push(job.key);
        let guard = 0;
        while (order.length > MAX_CACHE && guard++ < 400) {
          const old = order.shift();
          const t = cache.get(old);
          if (t && !isLive(old)) { cache.delete(old); t.dispose(); }
          else if (t) order.push(old);
        }
        job.done(tex);
        pump();
      };
      img.onerror = () => { active--; pump(); };
      img.src = TILE_URL(job.z, job.x, job.y);
    }
  }
  function isLive(key) {
    for (const L of layers) for (const s of L.slots) if (s.key === key) return true;
    return false;
  }
  function want(key, done) {
    const hit = cache.get(key);
    if (hit) { done(hit); return; }
    queue.push({ key, z: +key.split('/')[0], x: +key.split('/')[1], y: +key.split('/')[2], done });
    pump();
  }

  /* --------------------------------------------------------- tile layout */
  function placeLayer(L, camX, camZ) {
    const lon = geo.lon0 + camX / mlon;
    const lat = geo.lat0 - camZ / geo.mlat;
    const cx = Math.floor(mercX(lon, L.z));
    const cy = Math.floor(mercY(lat, L.z));
    if (cx === L.cx && cy === L.cy) return;
    L.cx = cx; L.cy = cy;
    let k = 0;
    const span = Math.pow(2, L.z);
    {
      for (const off of L.offsets) {
        const dx = off[0], dy = off[1];
        const slot = L.slots[k++];
        if (!slot) continue;
        const tx = ((cx + dx) % span + span) % span;
        const ty = Math.max(0, Math.min(span - 1, cy + dy));
        const key = L.z + '/' + tx + '/' + ty;
        const ax = wx(invX(tx, L.z)), bx = wx(invX(tx + 1, L.z));
        const az = wz(invY(ty, L.z)), bz = wz(invY(ty + 1, L.z));
        slot.mesh.position.set((ax + bx) / 2, L.y, (az + bz) / 2);
        slot.mesh.scale.set(bx - ax, 1, bz - az);
        if (slot.key === key) continue;
        slot.key = key;
        slot.mesh.visible = false;
        const s = slot;
        want(key, (tex) => {
          if (s.key !== key || disposed) return;
          s.mesh.material.map = tex;
          s.mesh.material.needsUpdate = true;
          s.mesh.visible = true;
        });
      }
    }
  }

  /* ========================================================================
     ROAD SURFACE
     ====================================================================== */

  function MB() { this.p = []; this.n = []; this.c = []; this.u = []; this.i = []; this.v = 0; }
  MB.prototype.vert = function (x, y, z, nx, ny, nz, col, u, v) {
    this.p.push(x, y, z); this.n.push(nx, ny, nz);
    this.c.push(col[0], col[1], col[2]); this.u.push(u, v);
    return this.v++;
  };
  MB.prototype.tri = function (a, b, c) { this.i.push(a, b, c); };
  MB.prototype.build = function () {
    if (!this.v) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
    g.setIndex(this.v > 65535 ? new THREE.Uint32BufferAttribute(this.i, 1)
                              : new THREE.Uint16BufferAttribute(this.i, 1));
    g.computeBoundingSphere();
    return g;
  };

  // offset stations along a way with mitred normals
  function stations(pts) {
    const n = pts.length / 2;
    const out = new Array(n);
    let s = 0;
    for (let i = 0; i < n; i++) {
      const x = pts[i * 2], z = pts[i * 2 + 1];
      let ax = 0, az = 0;
      if (i > 0) { ax += x - pts[i * 2 - 2]; az += z - pts[i * 2 - 1]; }
      if (i < n - 1) { ax += pts[i * 2 + 2] - x; az += pts[i * 2 + 3] - z; }
      const al = Math.hypot(ax, az);
      let nx = 1, nz = 0, miter = 1;
      if (al > 1e-4) { nx = -az / al; nz = ax / al; }
      if (i > 0 && i < n - 1) {
        const d1x = x - pts[i * 2 - 2], d1z = z - pts[i * 2 - 1];
        const d2x = pts[i * 2 + 2] - x, d2z = pts[i * 2 + 3] - z;
        const l1 = Math.hypot(d1x, d1z) || 1, l2 = Math.hypot(d2x, d2z) || 1;
        const cx = d1x / l1 + d2x / l2, cz = d1z / l1 + d2z / l2;
        const cl = Math.hypot(cx, cz);
        if (cl > 0.25) {
          miter = Math.min(3, 2 / cl);
          nx = -cz / cl; nz = cx / cl;
        }
      }
      if (i > 0) s += Math.hypot(x - pts[i * 2 - 2], z - pts[i * 2 - 1]);
      out[i] = { x, z, nx: nx * miter, nz: nz * miter, s };
    }
    return out;
  }

  function band(mb, st, oa, ob, ya, yb, col, side) {
    if (st.length < 2) return;
    const base = mb.v;
    for (let i = 0; i < st.length; i++) {
      const p = st[i];
      const nx = side ? p.nx : 0, ny = side ? 0 : 1, nz = side ? p.nz : 0;
      const nl = side ? Math.hypot(nx, nz) || 1 : 1;
      mb.vert(p.x + p.nx * oa, ya, p.z + p.nz * oa, nx / nl, ny, nz / nl, col, 0, p.s * 0.22);
      mb.vert(p.x + p.nx * ob, yb, p.z + p.nz * ob, nx / nl, ny, nz / nl, col, 1, p.s * 0.22);
    }
    for (let i = 0; i < st.length - 1; i++) {
      const a = base + i * 2;
      mb.tri(a, a + 1, a + 3); mb.tri(a, a + 3, a + 2);
    }
  }

  function lerp2(a, b, t) {
    return {
      x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t,
      nx: a.nx + (b.nx - a.nx) * t, nz: a.nz + (b.nz - a.nz) * t
    };
  }

  // one paint stripe between arc lengths t0..t1 on segment a->b, at lateral `off`, width w
  function paint(mb, a, b, segLen, t0, t1, off, w, col, y) {
    if (t1 - t0 < 0.05) return;
    const p0 = lerp2(a, b, t0 / segLen), p1 = lerp2(a, b, t1 / segLen);
    const h = w / 2;
    const base = mb.v;
    mb.vert(p0.x + p0.nx * (off + h), y, p0.z + p0.nz * (off + h), 0, 1, 0, col, 0, 0);
    mb.vert(p0.x + p0.nx * (off - h), y, p0.z + p0.nz * (off - h), 0, 1, 0, col, 0, 0);
    mb.vert(p1.x + p1.nx * (off - h), y, p1.z + p1.nz * (off - h), 0, 1, 0, col, 0, 0);
    mb.vert(p1.x + p1.nx * (off + h), y, p1.z + p1.nz * (off + h), 0, 1, 0, col, 0, 0);
    mb.tri(base, base + 1, base + 2); mb.tri(base, base + 2, base + 3);
  }

  function dashes(mb, st, off, w, dash, gap, col, y) {
    let next = 0;
    for (let i = 0; i < st.length - 1; i++) {
      const a = st[i], b = st[i + 1];
      const segLen = Math.hypot(b.x - a.x, b.z - a.z);
      if (segLen < 0.15) continue;
      const s0 = a.s, s1 = b.s;
      while (next < s1) {
        const a0 = Math.max(s0, next), a1 = Math.min(s1, next + dash);
        if (a1 > a0 + 0.05) paint(mb, a, b, segLen, a0 - s0, a1 - s0, off, w, col, y);
        next += dash + gap;
      }
    }
  }

  function sampleAt(st, s) {
    if (s <= st[0].s) return st[0];
    for (let i = 0; i < st.length - 1; i++) {
      const a = st[i], b = st[i + 1];
      if (s <= b.s) {
        const l = b.s - a.s;
        return l < 1e-6 ? a : lerp2(a, b, (s - a.s) / l);
      }
    }
    return st[st.length - 1];
  }

  function speedBump(mb, st, s0, half) {
    const prof = [[-0.95, 0.185], [-0.5, 0.30], [0.5, 0.30], [0.95, 0.185]];
    const P = prof.map((q) => ({ p: sampleAt(st, s0 + q[0]), y: q[1] }));
    for (let k = 0; k < 3; k++) {
      const A = P[k], B = P[k + 1];
      const col = k === 1 ? [0.72, 0.68, 0.44] : [0.55, 0.53, 0.47];
      const base = mb.v;
      mb.vert(A.p.x + A.p.nx * half, A.y, A.p.z + A.p.nz * half, 0, 1, 0, col, 0, 0);
      mb.vert(A.p.x - A.p.nx * half, A.y, A.p.z - A.p.nz * half, 0, 1, 0, col, 0, 0);
      mb.vert(B.p.x - B.p.nx * half, B.y, B.p.z - B.p.nz * half, 0, 1, 0, col, 0, 0);
      mb.vert(B.p.x + B.p.nx * half, B.y, B.p.z + B.p.nz * half, 0, 1, 0, col, 0, 0);
      mb.tri(base, base + 1, base + 2); mb.tri(base, base + 2, base + 3);
    }
  }

  const ASPHALT = {
    1: [0.215, 0.215, 0.222], 2: [0.215, 0.215, 0.222], 3: [0.235, 0.235, 0.240],
    4: [0.250, 0.250, 0.255], 5: [0.245, 0.243, 0.243], 6: [0.270, 0.266, 0.260],
    7: [0.325, 0.318, 0.305], 8: [0.360, 0.345, 0.322], 9: [0.400, 0.386, 0.360],
    10: [0.470, 0.450, 0.415], 11: [0.430, 0.375, 0.270]
  };
  const PAVE = [0.520, 0.495, 0.455];
  const KERB = [0.680, 0.655, 0.615];
  const DIRT = [0.600, 0.500, 0.360];

  const solid = new MB();     // asphalt, pavements, kerbs, dirt
  const paintMB = new MB();   // lane paint
  const bumpMB = new MB();

  let nWays = 0, nBumps = 0, nZebra = 0;

  // shared nodes: a vertex used by three or more ways is a real crossroads
  const nodeWays = new Map();
  for (const r of world.roads) {
    if (r.bridge || r.cls > 5) continue;
    const p = r.pts;
    for (let i = 0; i < p.length; i += 2) {
      const k = Math.round(p[i] * 2) + ',' + Math.round(p[i + 1] * 2);
      let set = nodeWays.get(k);
      if (!set) { set = new Set(); nodeWays.set(k, set); }
      set.add(r);
    }
  }
  const isCrossroads = (st, i) => {
    const k = Math.round(st[i].x * 2) + ',' + Math.round(st[i].z * 2);
    const set = nodeWays.get(k);
    return !!set && set.size >= 3;
  };

  // zebra bars across a main street a few metres short of the junction
  function zebra(mb, st, s0, half, y) {
    const w = Math.min(half * 2 - 1.6, 9.5);
    if (w < 3) return;
    const bars = Math.max(3, Math.min(7, Math.round(w / 1.15)));
    const pitch = w / bars;
    for (let i = 0; i < bars; i++) {
      const off = -w / 2 + pitch * (i + 0.5);
      const a = sampleAt(st, Math.max(0, s0 - 0.55));
      const b = sampleAt(st, s0 + 0.55);
      paint(mb, a, b, 1.1, 0, 1.1, off, pitch * 0.52, [0.84, 0.84, 0.80], y);
      nZebra++;
    }
  }

  for (const r of world.roads) {
    if (r.bridge) continue;                    // bridges stay with the base app
    const st = stations(r.pts);
    if (st.length < 2) continue;
    const cls = r.cls;
    const half = Math.max(1.05, r.w * 0.5);
    const ay = 0.18;
    const paved = cls <= 7;
    const sw = paved ? (cls <= 4 ? 2.3 : 1.55) : 0;
    const col = ASPHALT[cls] || ASPHALT[6];
    nWays++;

    // dirt / sand shoulder under the edges (all streets get some dust)
    if (paved) {
      band(solid, st, half + sw + 1.05, half + sw - 0.15, 0.055, 0.055, DIRT);
      band(solid, st, -(half + sw - 0.15), -(half + sw + 1.05), 0.055, 0.055, DIRT);
    } else {
      band(solid, st, half + 1.5, half - 0.1, 0.09, 0.09, DIRT);
      band(solid, st, -(half - 0.1), -(half + 1.5), 0.09, 0.09, DIRT);
    }

    // pavement slabs
    if (sw > 0) {
      band(solid, st, half + sw, half, 0.30, 0.30, PAVE);
      band(solid, st, -half, -(half + sw), 0.30, 0.30, PAVE);
      // kerb faces
      band(solid, st, half, half, ay, 0.30, KERB, true);
      band(solid, st, -half, -half, 0.30, ay, KERB, true);
    }

    // asphalt
    band(solid, st, half, -half, ay, ay, col);

    // paint on main streets
    if (cls <= 5) {
      const white = cls <= 3 ? [0.86, 0.86, 0.82] : [0.80, 0.80, 0.76];
      dashes(paintMB, st, 0, 0.16, 3.6, 6.0, cls <= 3 ? [0.80, 0.68, 0.24] : white, ay + 0.012);
      if (cls <= 4 && half > 4.6) {
        paintSolid(paintMB, st, half - 0.55, 0.14, white, ay + 0.012);
        paintSolid(paintMB, st, -(half - 0.55), 0.14, white, ay + 0.012);
      }
      if (cls <= 2 && half > 6.5) {
        dashes(paintMB, st, half * 0.52, 0.14, 3.0, 6.0, white, ay + 0.012);
        dashes(paintMB, st, -half * 0.52, 0.14, 3.0, 6.0, white, ay + 0.012);
      }
    }

    // zebra crossings at the crossroads on main streets
    if (cls <= 5 && st.length > 1) {
      const last = st[st.length - 1];
      if (isCrossroads(st, 0) && last.s > 16) zebra(paintMB, st, 6.5, half, ay + 0.014);
      if (isCrossroads(st, st.length - 1) && last.s > 16) zebra(paintMB, st, last.s - 6.5, half, ay + 0.014);
    }

    // speed bumps on the residential grid
    if (cls >= 6 && cls <= 7 && st[st.length - 1].s > 40) {
      const len = st[st.length - 1].s;
      for (let s0 = 26; s0 < len - 12; s0 += 145) {
        speedBump(bumpMB, st, s0, half * 0.96);
        nBumps++;
      }
    }
  }

  function paintSolid(mb, st, off, w, col, y) {
    let next = 0;
    for (let i = 0; i < st.length - 1; i++) {
      const a = st[i], b = st[i + 1];
      const segLen = Math.hypot(b.x - a.x, b.z - a.z);
      if (segLen < 0.15) continue;
      paint(mb, a, b, segLen, 0, segLen, off, w, col, y);
    }
  }

  const asphaltTex = new THREE.CanvasTexture(noiseCanvas(128, [150, 150, 150], 40, 21));
  asphaltTex.wrapS = asphaltTex.wrapT = THREE.RepeatWrapping;
  asphaltTex.colorSpace = THREE.SRGBColorSpace;

  // unlit, like the imagery underneath: a lit road always reads darker than the
  // satellite ground it sits on. Night dimming is applied in update().
  const solidMat = new THREE.MeshBasicMaterial({
    vertexColors: true, map: asphaltTex, side: THREE.DoubleSide, fog: true
  });
  const paintMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, fog: true });
  const bumpMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });

  const gSolid = solid.build();
  if (gSolid) {
    const m = new THREE.Mesh(gSolid, solidMat);
    m.name = 'ground.roads';
    group.add(m);
  }
  const gPaint = paintMB.build();
  if (gPaint) {
    const m = new THREE.Mesh(gPaint, paintMat);
    m.name = 'ground.paint';
    m.renderOrder = 1;
    group.add(m);
  }
  const gBump = bumpMB.build();
  if (gBump) {
    const m = new THREE.Mesh(gBump, bumpMat);
    m.name = 'ground.bumps';
    group.add(m);
  }

  /* ------------------------------------------------------------ attribution */
  let credit = null;
  if (!opts.hideCredit && typeof document !== 'undefined') {
    credit = document.createElement('div');
    credit.id = 'suez-credit';
    credit.setAttribute('dir', 'ltr');
    credit.style.cssText = [
      'position:fixed', 'right:8px', 'bottom:calc(8px + env(safe-area-inset-bottom))',
      'z-index:30', 'font:11px/1.35 system-ui,-apple-system,Segoe UI,Roboto,sans-serif',
      'color:#e9eef4', 'background:rgba(8,14,20,.55)', 'padding:3px 7px', 'border-radius:5px',
      'letter-spacing:.1px', 'text-align:right',
      'text-shadow:0 1px 2px rgba(0,0,0,.7)', 'max-width:62vw'
    ].join(';');
    credit.innerHTML = 'Esri World Imagery &copy; Esri, Maxar, Earthstar Geographics &amp; the GIS User Community &middot; Map data &copy; <a href="https://www.osmfoundation.org/wiki/Licence/Attribution_Guidelines" target="_blank" rel="noopener" style="color:#9fd0ff;pointer-events:auto">OpenStreetMap</a> contributors';
    document.body.appendChild(credit);
  }

  /* ---------------------------------------------------------------- update */
  let frame = 0;
  const api = {
    group,
    stats: { ways: nWays, bumps: nBumps, zebraBars: nZebra, tiles: layers.reduce((a, L) => a + L.slots.length, 0) },
    update(dt, camera) {
      if (!camera) return;
      const p = camera.position;
      for (const L of layers) placeLayer(L, p.x, p.z);
      const d = readDay();
      if (Math.abs(d - dayF) > 0.01) {
        dayF = d;
        const k = 0.20 + 0.80 * dayF;
        const r = k * 0.93, g = k * 0.96, b = k * 1.06;
        for (const L of layers) for (const s of L.slots) s.mesh.material.color.setRGB(r, g, b);
        baseMat.color.setRGB(r, g, b);
        solidMat.color.setRGB(0.34 + 0.66 * dayF, 0.34 + 0.66 * dayF, 0.36 + 0.66 * dayF);
        paintMat.color.setRGB(0.45 + 0.55 * dayF, 0.45 + 0.55 * dayF, 0.45 + 0.55 * dayF);
      }
      frame++;
    },
    dispose() {
      disposed = true;
      if (credit && credit.parentNode) credit.parentNode.removeChild(credit);
      for (const [, t] of cache) t.dispose();
      cache.clear();
      scene.remove(group);
    }
  };
  // first layout so the nearest tiles are already queued when the loop starts
  const c0 = opts.camera || null;
  if (c0) for (const L of layers) placeLayer(L, c0.position.x, c0.position.z);
  else for (const L of layers) placeLayer(L, (X0 + X1) / 2, (Z0 + Z1) / 2);

  return api;
}
