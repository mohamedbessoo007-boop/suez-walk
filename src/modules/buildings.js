/* ============================================================================
 * suez-walk / module: buildings  —  Egyptian apartment blocks from OSM footprints
 *
 *   import { build } from './modules/buildings.js';
 *   const buildings = build(scene, world, THREE);      // after buildCity()
 *   // in the frame loop:  buildings.update(dt, camera)
 *
 * Returns { group, update(dt, camera), stats }.
 *
 * Every asset here is generated procedurally at runtime (canvas textures plus
 * merged / instanced geometry). Nothing is downloaded, nothing is imported.
 *
 * ASSETS AND LICENCES
 *   facade plaster+window tile ......... drawn in code, CC0 (this file)
 *   balcony railing lattice tile ....... drawn in code, CC0 (this file)
 *   shop sign atlas (8 designs) ........ drawn in code, CC0 (this file)
 *   all geometry: walls, roof slabs, parapets, balconies, awnings, tanks,
 *   dishes, AC boxes, roof clutter ..... generated in code, CC0 (this file)
 *   building footprints + heights ...... OpenStreetMap contributors, ODbL
 *                                        (already baked into world.buildings)
 * No third-party art, fonts, models or textures are bundled or fetched.
 * ==========================================================================*/

const TILE = 1200;      // merge tile (m) - keeps frustum culling useful
const FLOOR_H = 3.15;   // floor height the facade texture grid is built around
const BAY = 3.35;       // nominal window bay width (m)

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* --------------------------------------------------------------- textures */
function cv(THREE, w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

/* one bay x one floor. The window opening sits at u 0.20..0.80, v 0.28..0.80 -
   the wall shader lights exactly that rect at night. Drawn in neutral greys so
   each building's vertex colour tints the plaster. */
function facadeTexture(THREE) {
  const S = 256, c0 = cv(THREE, S, S), c = c0.getContext('2d');
  const r = mulberry32(7);
  c.fillStyle = '#cfc9be'; c.fillRect(0, 0, S, S);
  for (let i = 0; i < 2400; i++) {
    const a = 0.03 + r() * 0.05;
    c.fillStyle = r() < 0.5 ? 'rgba(255,255,255,' + a + ')' : 'rgba(92,82,68,' + a + ')';
    c.fillRect(r() * S, r() * S, 1 + r() * 3, 1 + r() * 2);
  }
  for (let i = 0; i < 24; i++) {                       // rain streaks
    const g = c.createLinearGradient(0, 0, 0, S);
    g.addColorStop(0, 'rgba(80,70,58,0.10)'); g.addColorStop(1, 'rgba(80,70,58,0)');
    c.fillStyle = g; c.fillRect(r() * S, 0, 2 + r() * 9, S);
  }
  c.fillStyle = '#a9a294'; c.fillRect(0, S - 18, S, 18);          // floor slab band
  c.fillStyle = 'rgba(255,255,255,0.20)'; c.fillRect(0, S - 18, S, 3);
  c.fillStyle = 'rgba(48,42,34,0.34)'; c.fillRect(0, S - 7, S, 7);   // deep shadow under the slab
  const wx = 0.17 * S, ww = 0.66 * S, wy = 0.26 * S, wh = 0.56 * S;
  c.fillStyle = 'rgba(48,42,36,0.30)'; c.fillRect(wx - 5, wy - 5, ww + 10, wh + 10);
  c.fillStyle = '#6f685e'; c.fillRect(wx - 3, wy - 3, ww + 6, wh + 6);
  const g = c.createLinearGradient(wx, wy, wx, wy + wh);
  g.addColorStop(0, '#232c36'); g.addColorStop(0.45, '#12181f'); g.addColorStop(1, '#2e363f');
  c.fillStyle = g; c.fillRect(wx, wy, ww, wh);
  c.fillStyle = '#9aa0a4';
  c.fillRect(wx + ww / 2 - 2, wy, 4, wh);
  c.fillRect(wx, wy + wh * 0.34, ww, 4);
  c.fillStyle = 'rgba(232,224,206,0.16)';
  c.fillRect(wx + 4, wy + 6, ww * 0.40, wh * 0.24);
  c.fillStyle = '#cdc5b6'; c.fillRect(wx - 7, wy + wh, ww + 14, 9);
  c.fillStyle = 'rgba(40,34,28,0.26)'; c.fillRect(wx - 7, wy + wh + 9, ww + 14, 3);
  const t = new THREE.CanvasTexture(c0);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 16;
  return t;
}

/* wrought-iron balcony grille (alpha tested) */
function railTexture(THREE) {
  const S = 128, c0 = cv(THREE, S, S), c = c0.getContext('2d');
  c.clearRect(0, 0, S, S);
  c.strokeStyle = '#ffffff'; c.lineWidth = 3.5;
  for (let x = 8; x < S; x += 17) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, S); c.stroke(); }
  c.lineWidth = 6;
  c.beginPath(); c.moveTo(0, 5); c.lineTo(S, 5); c.stroke();
  c.beginPath(); c.moveTo(0, S - 4); c.lineTo(S, S - 4); c.stroke();
  c.lineWidth = 3;
  for (let y = 26; y < S; y += 34) { c.beginPath(); c.moveTo(0, y); c.lineTo(S, y); c.stroke(); }
  const t = new THREE.CanvasTexture(c0);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/* Shop sign atlas: 4 x 4 painted signboards, each 4:1 so it maps 1:1 onto a
   shopfront. Real Arabic shop names, the way the signs on a Suez street read.
   If the device has no Arabic glyphs (rare), it falls back to abstract blocky
   lettering so a sign never renders as empty boxes. */
const SIGN_WORDS = [
  ['مطعم', '#c8272d', '#ffffff'], ['صيدلية', '#0f6b3a', '#ffe9a8'],
  ['بقالة', '#1b4f9c', '#ffffff'], ['مخبز', '#f2c31c', '#3a2410'],
  ['حلاق', '#e8e4da', '#b3202a'], ['كافيه', '#7a1f4f', '#ffffff'],
  ['سوبر ماركت', '#0d6e74', '#ffffff'], ['ملابس', '#f07d1a', '#2b1600'],
  ['جزار', '#2b2b2b', '#ffd34d'], ['عصائر', '#b3202a', '#ffffff'],
  ['موبايل', '#0b3d2e', '#7ff0c0'], ['أدوات منزلية', '#5a3b1e', '#ffd9a0'],
  ['فول وطعمية', '#1f2f6b', '#ffe9a8'], ['مكتبة', '#8a8f96', '#20242a'],
  ['عطارة', '#0f6b3a', '#ffffff'], ['جزم', '#7a1f4f', '#ffd9e6']
];

function signTexture(THREE) {
  const W = 512, H = 128, c0 = cv(THREE, W, H), c = c0.getContext('2d');
  function board(i, blocks) {
    const ox = (i % 4) * 128, oy = ((i / 4) | 0) * 32;
    const bg = SIGN_WORDS[i][1], fg = SIGN_WORDS[i][2];
    c.fillStyle = bg; c.fillRect(ox, oy, 128, 32);
    c.fillStyle = 'rgba(0,0,0,0.22)'; c.fillRect(ox, oy + 28, 128, 4);
    c.fillStyle = fg;
    if (!blocks) {
      c.font = 'bold 21px sans-serif';
      c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(SIGN_WORDS[i][0], ox + 64, oy + 15, 120);
    } else {
      const r = mulberry32(31 + i * 7);
      let x = ox + 8;
      while (x < ox + 110) {
        const w = 4 + r() * 9, h = 8 + r() * 9;
        c.fillRect(x, oy + 16 - h / 2, w, h);
        x += w + 4 + r() * 5;
      }
    }
  }
  for (let i = 0; i < 16; i++) board(i, false);
  // did the glyphs actually draw? (no Arabic font -> nothing but background)
  const d = c.getImageData(2, 2, 124, 28).data;
  let ink = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (Math.abs(d[i] - 200) > 60 || Math.abs(d[i + 1] - 39) > 60) ink++;
  }
  if (ink < 120) { c.clearRect(0, 0, W, H); for (let i = 0; i < 16; i++) board(i, true); }
  const t = new THREE.CanvasTexture(c0);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/* ------------------------------------------------------------ geo buffers */
class Buf {
  constructor() { this.p = []; this.n = []; this.c = []; this.u = []; this.s = []; this.i = []; this.v = 0; }
  vert(x, y, z, nx, ny, nz, r, g, b, u, v, seed) {
    this.p.push(x, y, z); this.n.push(nx, ny, nz); this.c.push(r, g, b);
    this.u.push(u, v); this.s.push(seed);
  }
  quad(a, b, c, d, nx, ny, nz, col, uvs, seed) {
    const r = col[0], g = col[1], bl = col[2], s = seed || 0;
    this.vert(a[0], a[1], a[2], nx, ny, nz, r, g, bl, uvs[0], uvs[1], s);
    this.vert(b[0], b[1], b[2], nx, ny, nz, r, g, bl, uvs[2], uvs[3], s);
    this.vert(c[0], c[1], c[2], nx, ny, nz, r, g, bl, uvs[4], uvs[5], s);
    this.vert(d[0], d[1], d[2], nx, ny, nz, r, g, bl, uvs[6], uvs[7], s);
    // emit the winding that agrees with the supplied normal, so no face is
    // back-culled depending on whether the OSM ring ran clockwise
    const e1x = b[0] - a[0], e1y = b[1] - a[1], e1z = b[2] - a[2];
    const e2x = c[0] - b[0], e2y = c[1] - b[1], e2z = c[2] - b[2];
    const gx = e1y * e2z - e1z * e2y, gy = e1z * e2x - e1x * e2z, gz = e1x * e2y - e1y * e2x;
    if (gx * nx + gy * ny + gz * nz < 0) {
      this.i.push(this.v, this.v + 2, this.v + 1, this.v, this.v + 3, this.v + 2);
    } else {
      this.i.push(this.v, this.v + 1, this.v + 2, this.v, this.v + 2, this.v + 3);
    }
    this.v += 4;
  }
  tri(a, b, c, nx, ny, nz, col, seed) {
    const r = col[0], g = col[1], bl = col[2], s = seed || 0;
    this.vert(a[0], a[1], a[2], nx, ny, nz, r, g, bl, 0, 0, s);
    this.vert(b[0], b[1], b[2], nx, ny, nz, r, g, bl, 0, 0, s);
    this.vert(c[0], c[1], c[2], nx, ny, nz, r, g, bl, 0, 0, s);
    const e1x = b[0] - a[0], e1y = b[1] - a[1], e1z = b[2] - a[2];
    const e2x = c[0] - b[0], e2y = c[1] - b[1], e2z = c[2] - b[2];
    const gx = e1y * e2z - e1z * e2y, gy = e1z * e2x - e1x * e2z, gz = e1x * e2y - e1y * e2x;
    if (gx * nx + gy * ny + gz * nz < 0) this.i.push(this.v, this.v + 2, this.v + 1);
    else this.i.push(this.v, this.v + 1, this.v + 2);
    this.v += 3;
  }
  build(THREE, withSeed) {
    if (!this.v) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
    if (withSeed) g.setAttribute('aSeed', new THREE.Float32BufferAttribute(this.s, 1));
    g.setIndex(this.v > 65000 ? new THREE.Uint32BufferAttribute(this.i, 1)
                              : new THREE.Uint16BufferAttribute(this.i, 1));
    g.computeBoundingSphere();
    return g;
  }
}

/* box rotated about Y */
function box(b, cx, cy, cz, sx, sy, sz, yaw, col) {
  const cs = Math.cos(yaw), sn = Math.sin(yaw);
  const hx = sx / 2, hy = sy / 2, hz = sz / 2;
  const P = (x, y, z) => [cx + x * cs - z * sn, cy + y, cz + x * sn + z * cs];
  const UV = [0, 0, 1, 0, 1, 1, 0, 1];
  b.quad(P(-hx, hy, -hz), P(-hx, hy, hz), P(hx, hy, hz), P(hx, hy, -hz), 0, 1, 0, col, UV, 0);
  b.quad(P(-hx, -hy, -hz), P(hx, -hy, -hz), P(hx, -hy, hz), P(-hx, -hy, hz), 0, -1, 0, col, UV, 0);
  b.quad(P(-hx, -hy, -hz), P(-hx, hy, -hz), P(-hx, hy, hz), P(-hx, -hy, hz), -cs, 0, -sn, col, UV, 0);
  b.quad(P(hx, -hy, -hz), P(hx, -hy, hz), P(hx, hy, hz), P(hx, hy, -hz), cs, 0, sn, col, UV, 0);
  b.quad(P(-hx, -hy, hz), P(-hx, hy, hz), P(hx, hy, hz), P(hx, -hy, hz), sn, 0, cs, col, UV, 0);
  b.quad(P(-hx, -hy, -hz), P(hx, -hy, -hz), P(hx, hy, -hz), P(-hx, hy, -hz), -sn, 0, -cs, col, UV, 0);
}

/* ------------------------------------------------------------- the module */
export function build(scene, world, THREE, opts = {}) {
  const U = { uNight: { value: 0 } };
  const T = { facade: facadeTexture(THREE), rail: railTexture(THREE), sign: signTexture(THREE) };

  /* ---- materials ---- */
  const wallMat = new THREE.MeshLambertMaterial({ vertexColors: true, map: T.facade });
  wallMat.onBeforeCompile = (sh) => {
    sh.uniforms.uNight = U.uNight;
    sh.vertexShader = 'attribute float aSeed;\nvarying float vSeed;\n' + sh.vertexShader
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvSeed = aSeed;');
    sh.fragmentShader = ('uniform float uNight;\nvarying float vSeed;\n' + sh.fragmentShader)
      .replace('#include <map_fragment>', `
        vec4 sampledDiffuseColor = texture2D( map, vMapUv );
        diffuseColor *= sampledDiffuseColor;
        vec2 cell = floor(vMapUv);
        vec2 fr = fract(vMapUv);
        float hs = fract(sin(dot(vec2(cell.x + vSeed * 137.1, cell.y + vSeed * 71.7), vec2(12.9898, 78.233))) * 43758.5453);
        float inWin = step(0.17, fr.x) * step(fr.x, 0.83) * step(0.26, fr.y) * step(fr.y, 0.82);
        float lit = step(hs, uNight * 0.62) * step(0.004, uNight);
        vec3 warm = mix(vec3(1.0, 0.64, 0.22), vec3(1.0, 0.90, 0.66), fract(hs * 17.31));
        diffuseColor.rgb = mix(diffuseColor.rgb, warm * 0.5, inWin * lit);
      `)
      .replace('#include <emissivemap_fragment>', `
        #include <emissivemap_fragment>
        totalEmissiveRadiance += warm * inWin * lit * (0.45 + 0.55 * fract(hs * 5.7));
      `);
  };
  const propMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const railMat = new THREE.MeshLambertMaterial({
    vertexColors: true, map: T.rail, alphaTest: 0.45, side: THREE.DoubleSide
  });
  const signMat = new THREE.MeshBasicMaterial({ vertexColors: true, map: T.sign });
  signMat.onBeforeCompile = (sh) => {
    sh.uniforms.uNight = U.uNight;
    sh.fragmentShader = ('uniform float uNight;\n' + sh.fragmentShader)
      .replace('#include <map_fragment>', `
        vec4 sampledDiffuseColor = texture2D( map, vMapUv );
        diffuseColor *= sampledDiffuseColor;
        diffuseColor.rgb *= 0.70 + 0.60 * uNight;
      `);
  };

  /* ---- hide the plain block walls buildCity() already made ---- */
  const hidden = [];
  if (opts.keepExisting !== true) {
    scene.traverse((o) => {
      if (!o.isMesh || !o.material || !o.material.isMeshLambertMaterial) return;
      const m = o.material;
      if (!m.vertexColors) return;
      if (m.map && m.map.isCanvasTexture) { o.visible = false; hidden.push(o); return; }
      if (!m.map && o.geometry && o.geometry.attributes.normal) {
        const pos = o.geometry.attributes.position, nor = o.geometry.attributes.normal;
        let flatUp = true, low = 1e9;
        for (let i = 0; i < nor.count; i += 7) {
          if (nor.getY(i) < 0.99) { flatUp = false; break; }
          if (pos.getY(i) < low) low = pos.getY(i);
        }
        if (flatUp && low > 2.0) { o.visible = false; hidden.push(o); }
      }
    });
  }

  /* ---- road index: which walls actually face a street ---- */
  const CELL = 16;
  const roadGrid = new Map();
  for (const r of world.roads) {
    if (r.cls > 7 || r.bridge) continue;
    const p = r.pts;
    for (let i = 0; i < p.length - 2; i += 2) {
      const ax = p[i], az = p[i + 1], bx = p[i + 2], bz = p[i + 3];
      const len = Math.hypot(bx - ax, bz - az);
      const n = Math.max(1, (len / 7) | 0);
      for (let s = 0; s <= n; s++) {
        const x = ax + (bx - ax) * s / n, z = az + (bz - az) * s / n;
        const k = ((x / CELL) | 0) * 73856093 ^ ((z / CELL) | 0) * 19349663;
        let a = roadGrid.get(k);
        if (!a) { a = []; roadGrid.set(k, a); }
        a.push(x, z);
      }
    }
  }
  function roadDist(x, z) {
    const gx = (x / CELL) | 0, gz = (z / CELL) | 0;
    let best = 1e9;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const a = roadGrid.get((gx + i) * 73856093 ^ (gz + j) * 19349663);
      if (!a) continue;
      for (let k = 0; k < a.length; k += 2) {
        const dx = a[k] - x, dz = a[k + 1] - z, d = dx * dx + dz * dz;
        if (d < best) best = d;
      }
    }
    return Math.sqrt(best);
  }

  /* ---- per-tile buffers ---- */
  const nx = Math.ceil((world.X1 - world.X0) / TILE), nz = Math.ceil((world.Z1 - world.Z0) / TILE);
  const tiles = new Map();
  function tileAt(x, z) {
    const i = Math.min(nx - 1, Math.max(0, ((x - world.X0) / TILE) | 0));
    const j = Math.min(nz - 1, Math.max(0, ((z - world.Z0) / TILE) | 0));
    const k = j * nx + i;
    let t = tiles.get(k);
    if (!t) { t = { wall: new Buf(), prop: new Buf(), rail: new Buf(), sign: new Buf() }; tiles.set(k, t); }
    return t;
  }

  /* ---- instanced prop collectors ---- */
  const inst = { dish: [], tank: [], ac: [], box: [] };
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
  const upY = new THREE.Vector3(0, 1, 0), tiltAxis = new THREE.Vector3(1, 0, 0);
  const _q2 = new THREE.Quaternion();
  function pushInst(arr, x, y, z, yaw, tilt, sx, sy, sz, col) {
    _p.set(x, y, z);
    _q.setFromAxisAngle(upY, yaw);
    if (tilt) { _q2.setFromAxisAngle(tiltAxis, tilt); _q.multiply(_q2); }
    _s.set(sx, sy, sz);
    arr.push({ m: _m.compose(_p, _q, _s).clone(), c: col });
  }

  const PALETTE = [
    [0.86, 0.80, 0.68], [0.80, 0.72, 0.58], [0.90, 0.86, 0.78], [0.74, 0.68, 0.60],
    [0.82, 0.74, 0.62], [0.88, 0.83, 0.72], [0.78, 0.70, 0.56], [0.84, 0.78, 0.66],
    [0.72, 0.64, 0.55], [0.88, 0.79, 0.66], [0.76, 0.70, 0.62]
  ];
  const stats = { buildings: 0, bays: 0, balconies: 0, shops: 0, dishes: 0, tanks: 0, acs: 0, roofBoxes: 0 };

  for (let bi = 0; bi < world.buildings.length; bi++) {
    const b = world.buildings[bi];
    const p = b.pts, nv = p.length / 2;
    if (nv < 3) continue;
    const h = Math.max(3, Math.min(60, b.h));

    let cx = 0, cz = 0, area = 0;
    for (let i = 0; i < nv; i++) { cx += p[i * 2]; cz += p[i * 2 + 1]; }
    cx /= nv; cz /= nv;
    for (let i = 0; i < nv; i++) {
      const j = (i + 1) % nv;
      area += p[i * 2] * p[j * 2 + 1] - p[j * 2] * p[i * 2 + 1];
    }
    area = Math.abs(area) / 2;
    const cw = area < 0 ? true : false;      // recompute sign properly below
    let sign = 0;
    for (let i = 0; i < nv; i++) {
      const j = (i + 1) % nv;
      sign += p[i * 2] * p[j * 2 + 1] - p[j * 2] * p[i * 2 + 1];
    }
    const clockwise = sign < 0;

    const t = tileAt(cx, cz);
    const r1 = mulberry32((bi * 2654435761) % 2147483647);
    const seed = r1();
    const pal = PALETTE[(seed * PALETTE.length) | 0];
    const shade = 0.92 + r1() * 0.16;
    const wall = [pal[0] * shade, pal[1] * shade, pal[2] * shade];
    const nFloors = Math.max(1, Math.round(h / FLOOR_H));
    const balconyChance = r1();
    const bayWanted = r1() < 0.5 ? BAY : 2.9 + r1() * 1.1;

    for (let i = 0; i < nv; i++) {
      const j = (i + 1) % nv;
      const x1 = p[i * 2], z1 = p[i * 2 + 1], x2 = p[j * 2], z2 = p[j * 2 + 1];
      const dx = x2 - x1, dz = z2 - z1;
      const len = Math.hypot(dx, dz);
      if (len < 0.4) continue;
      const ux = dx / len, uz = dz / len;
      let nxv = uz, nzv = -ux;
      if (clockwise) { nxv = -nxv; nzv = -nzv; }

      const cols = Math.max(1, Math.round(len / bayWanted));
      const bay = len / cols;
      const vTop = h / FLOOR_H;

      t.wall.quad(
        [x1, 0, z1], [x2, 0, z2], [x2, h, z2], [x1, h, z1],
        nxv, 0, nzv, wall, [0, 0, cols, 0, cols, vTop, 0, vTop], seed
      );
      stats.bays += cols;

      const mx = (x1 + x2) / 2, mz = (z1 + z2) / 2;
      const facing = roadDist(mx + nxv * 1.5, mz + nzv * 1.5) < 26;
      if (!facing) continue;

      /* ---- ground floor: a row of shop units, each its own sign ---- */
      const gh = Math.min(3.0, h - 1.3);
      if (gh > 1.8) {
        const nUnits = Math.max(1, Math.round(len / (3.6 + r1() * 1.8)));
        const uw = len / nUnits;
        for (let k2 = 0; k2 < nUnits; k2++) {
          if (r1() < 0.16) continue;
          const u0 = k2 * uw + 0.12, u1 = (k2 + 1) * uw - 0.12;
          const ax1 = x1 + ux * u0, az1 = z1 + uz * u0;
          const ax2 = x1 + ux * u1, az2 = z1 + uz * u1;
          const shut = r1() < 0.34;
          const inner = shut ? [0.38, 0.40, 0.42] : [0.08, 0.09, 0.11];
          t.prop.quad(
            [ax1 + nxv * 0.06, 0.05, az1 + nzv * 0.06], [ax2 + nxv * 0.06, 0.05, az2 + nzv * 0.06],
            [ax2 + nxv * 0.06, gh, az2 + nzv * 0.06], [ax1 + nxv * 0.06, gh, az1 + nzv * 0.06],
            nxv, 0, nzv, inner, [0, 0, 1, 0, 1, 1, 0, 1], 0
          );
          if (shut) {
            t.prop.quad(
              [ax1 + nxv * 0.09, 0.1, az1 + nzv * 0.09], [ax2 + nxv * 0.09, 0.1, az2 + nzv * 0.09],
              [ax2 + nxv * 0.09, gh - 0.1, az2 + nzv * 0.09], [ax1 + nxv * 0.09, gh - 0.1, az1 + nzv * 0.09],
              nxv, 0, nzv, [0.30, 0.32, 0.34], [0, 0, 1, 0, 1, 1, 0, 1], 0
            );
          } else {
            t.prop.quad(
              [ax1 + nxv * 0.11, 0.45, az1 + nzv * 0.11], [ax2 + nxv * 0.11, 0.45, az2 + nzv * 0.11],
              [ax2 + nxv * 0.11, gh - 0.55, az2 + nzv * 0.11], [ax1 + nxv * 0.11, gh - 0.55, az1 + nzv * 0.11],
              nxv, 0, nzv, [0.82, 0.72, 0.46], [0, 0, 1, 0, 1, 1, 0, 1], 0
            );
          }
          const cell = (r1() * 16) | 0;
          const su = (cell % 4) * 0.25, sv = 1 - (((cell / 4) | 0) + 1) * 0.25;
          const s0 = gh + 0.12, s1 = Math.min(h - 0.4, s0 + 0.9);
          if (s1 > s0 + 0.3) {
            t.sign.quad(
              [ax1 + nxv * 0.24, s0, az1 + nzv * 0.24], [ax2 + nxv * 0.24, s0, az2 + nzv * 0.24],
              [ax2 + nxv * 0.24, s1, az2 + nzv * 0.24], [ax1 + nxv * 0.24, s1, az1 + nzv * 0.24],
              nxv, 0, nzv, [1, 1, 1],
              [su, sv, su + 0.25, sv, su + 0.25, sv + 0.25, su, sv + 0.25], 0
            );
            stats.shops++;
          }
          if (r1() < 0.5) {
            const y0 = gh - 0.1, out = 0.95 + r1() * 0.5;
            const col = [[0.72, 0.14, 0.14], [0.10, 0.42, 0.24], [0.12, 0.24, 0.55],
                         [0.86, 0.66, 0.14], [0.80, 0.80, 0.78]][(r1() * 5) | 0];
            const oy = 0.14;
            t.prop.quad(
              [ax1 + nxv * oy, y0, az1 + nzv * oy], [ax2 + nxv * oy, y0, az2 + nzv * oy],
              [ax2 + nxv * (oy + out), y0 - 0.45, az2 + nzv * (oy + out)],
              [ax1 + nxv * (oy + out), y0 - 0.45, az1 + nzv * (oy + out)],
              nxv * 0.8, 0.6, nzv * 0.8, col, [0, 0, 3, 0, 3, 1, 0, 1], 0
            );
            t.prop.quad(
              [ax1 + nxv * (oy + out), y0 - 0.45, az1 + nzv * (oy + out)],
              [ax2 + nxv * (oy + out), y0 - 0.45, az2 + nzv * (oy + out)],
              [ax2 + nxv * (oy + out), y0 - 0.78, az2 + nzv * (oy + out)],
              [ax1 + nxv * (oy + out), y0 - 0.78, az1 + nzv * (oy + out)],
              nxv, 0, nzv, [col[0] * 0.78, col[1] * 0.78, col[2] * 0.78], [0, 0, 3, 0, 3, 1, 0, 1], 0
            );
          }
        }
      }

      /* ---- balconies, AC units, dishes, laundry ---- */
      for (let f = 1; f < nFloors; f++) {
        const y = f * FLOOR_H;
        if (y > h - 1.1) break;
        for (let c = 0; c < cols; c++) {
          const u = (c + 0.5) * bay;
          const wx = x1 + ux * u, wz = z1 + uz * u;
          const rr = mulberry32(bi * 7919 + i * 131 + f * 37 + c * 7 + 13);
          if (rr() < 0.20 + balconyChance * 0.20) {
            const bw = Math.min(bay * 0.92, 2.1), bd = 1.0 + rr() * 0.35;
            const bx = wx + nxv * (bd / 2), bz = wz + nzv * (bd / 2);
            const yaw = Math.atan2(ux, uz);
            box(t.prop, bx, y - 0.08, bz, bw, 0.16, bd, yaw, [wall[0] * 0.92, wall[1] * 0.92, wall[2] * 0.92]);
            const rh = 1.02;
            const fx = wx + nxv * bd, fz = wz + nzv * bd;
            const sx1 = fx - ux * bw / 2, sz1 = fz - uz * bw / 2;
            const sx2 = fx + ux * bw / 2, sz2 = fz + uz * bw / 2;
            t.rail.quad(
              [sx1, y, sz1], [sx2, y, sz2], [sx2, y + rh, sz2], [sx1, y + rh, sz1],
              nxv, 0, nzv, [0.17, 0.18, 0.20], [0, 0, bw / 1.1, 0, bw / 1.1, 1, 0, 1], 0
            );
            for (const sgn of [-1, 1]) {
              const ex = wx + ux * (bw / 2) * sgn, ez = wz + uz * (bw / 2) * sgn;
              const ox = nxv * bd, oz = nzv * bd;
              const nn = [ux * sgn, 0, uz * sgn];
              const a = [ex, y, ez], bb = [ex + ox, y, ez + oz];
              const cc = [ex + ox, y + rh, ez + oz], dd = [ex, y + rh, ez];
              const ruv = [0, 0, bd / 1.1, 0, bd / 1.1, 1, 0, 1];
              if (sgn > 0) t.rail.quad(a, bb, cc, dd, nn[0], 0, nn[2], [0.17, 0.18, 0.20], ruv, 0);
              else t.rail.quad(bb, a, dd, cc, nn[0], 0, nn[2], [0.17, 0.18, 0.20], ruv, 0);
            }
            stats.balconies++;
            if (rr() < 0.36) {
              const nC = 2 + ((rr() * 3) | 0);
              for (let k = 0; k < nC; k++) {
                const tt = (k + 0.5) / nC;
                const qx = sx1 + (sx2 - sx1) * tt + nxv * (0.25 + rr() * 0.4);
                const qz = sz1 + (sz2 - sz1) * tt + nzv * (0.25 + rr() * 0.4);
                const cw2 = 0.36 + rr() * 0.26, ch2 = 0.5 + rr() * 0.4;
                const cc2 = [[0.92, 0.90, 0.86], [0.85, 0.45, 0.42], [0.42, 0.58, 0.78],
                             [0.95, 0.80, 0.35], [0.55, 0.72, 0.55]][(rr() * 5) | 0];
                t.prop.quad(
                  [qx - ux * cw2 / 2, y + rh - 0.06, qz - uz * cw2 / 2],
                  [qx + ux * cw2 / 2, y + rh - 0.06, qz + uz * cw2 / 2],
                  [qx + ux * cw2 / 2, y + rh - 0.06 - ch2, qz + uz * cw2 / 2],
                  [qx - ux * cw2 / 2, y + rh - 0.06 - ch2, qz - uz * cw2 / 2],
                  nxv, 0, nzv, cc2, [0, 0, 1, 0, 1, 1, 0, 1], 0
                );
              }
            }
            if (rr() < 0.22) {
              pushInst(inst.ac, wx + nxv * 0.44, y + 0.44, wz + nzv * 0.44, Math.atan2(nxv, nzv), 0,
                0.78, 0.5, 0.42, [0.80, 0.80, 0.78]);
              stats.acs++;
            }
          } else if (rr() < 0.26) {
            pushInst(inst.ac, wx + nxv * 0.34, y + 0.56, wz + nzv * 0.34, Math.atan2(nxv, nzv), 0,
              0.72, 0.46, 0.38, [0.78, 0.78, 0.75]);
            stats.acs++;
          }
          if (rr() < 0.07) {
            pushInst(inst.dish, wx + nxv * 0.52, y + 1.4, wz + nzv * 0.52, Math.atan2(nxv, nzv),
              0.45 + rr() * 0.3, 0.62, 0.62, 0.62, [0.86, 0.86, 0.84]);
            stats.dishes++;
          }
        }
      }

      /* ---- parapet ---- */
      const ph = 0.85;
      t.prop.quad(
        [x1, h, z1], [x2, h, z2], [x2, h + ph, z2], [x1, h + ph, z1],
        nxv, 0, nzv, [wall[0] * 0.9, wall[1] * 0.9, wall[2] * 0.9],
        [0, 0, len / 3, 0, len / 3, 1, 0, 1], 0
      );
      t.prop.quad(
        [x1 - nxv * 0.35, h, z1 - nzv * 0.35], [x2 - nxv * 0.35, h, z2 - nzv * 0.35],
        [x2 - nxv * 0.35, h + ph, z2 - nzv * 0.35], [x1 - nxv * 0.35, h + ph, z1 - nzv * 0.35],
        -nxv, 0, -nzv, [wall[0] * 0.84, wall[1] * 0.84, wall[2] * 0.84],
        [0, 0, len / 3, 0, len / 3, 1, 0, 1], 0
      );
      t.prop.quad(
        [x1 - nxv * 0.35, h + ph, z1 - nzv * 0.35], [x2 - nxv * 0.35, h + ph, z2 - nzv * 0.35],
        [x2, h + ph, z2], [x1, h + ph, z1],
        0, 1, 0, [wall[0] * 0.97, wall[1] * 0.97, wall[2] * 0.97],
        [0, 0, len / 3, 0, len / 3, 1, 0, 1], 0
      );
    }

    /* ---- roof slab ---- */
    const roofCol = [wall[0] * 0.58, wall[1] * 0.56, wall[2] * 0.52];
    const contour = [];
    for (let i = 0; i < nv; i++) contour.push(new THREE.Vector2(p[i * 2], p[i * 2 + 1]));
    let tris = [];
    try { tris = THREE.ShapeUtils.triangulateShape(contour, []); } catch (e) { tris = []; }
    for (const tr of tris) {
      const a = contour[tr[0]], b2 = contour[tr[1]], c2 = contour[tr[2]];
      t.prop.tri([a.x, h + 0.02, a.y], [b2.x, h + 0.02, b2.y], [c2.x, h + 0.02, c2.y], 0, 1, 0, roofCol, 0);
    }

    /* ---- rooftop clutter ---- */
    const rr2 = mulberry32(bi * 104729 + 7);
    if (rr2() < 0.88) {
      const sx = Math.min(3.2, Math.max(1.8, Math.sqrt(area) * 0.22));
      pushInst(inst.box, cx + (rr2() - 0.5) * 3, h + 0.9, cz + (rr2() - 0.5) * 3, rr2() * 3.14, 0,
        sx, 1.8, sx * (0.7 + rr2() * 0.5), [wall[0] * 0.94, wall[1] * 0.94, wall[2] * 0.94]);
      stats.roofBoxes++;
    }
    const nTanks = h > 12 ? 2 : (rr2() < 0.78 ? 1 : 0);
    for (let k = 0; k < nTanks; k++) {
      pushInst(inst.tank, cx + (rr2() - 0.5) * 4.5, h + 1.2, cz + (rr2() - 0.5) * 4.5, rr2() * 3.14, 0,
        0.55, 0.95, 0.55, [0.12, 0.13, 0.15]);
      stats.tanks++;
    }
    if (rr2() < 0.55) {
      pushInst(inst.dish, cx + (rr2() - 0.5) * 4, h + 1.15, cz + (rr2() - 0.5) * 4, rr2() * 6.28, 0.5,
        0.8, 0.8, 0.8, [0.85, 0.85, 0.83]);
      stats.dishes++;
    }
    for (let k = 0; k < 2; k++) {
      if (rr2() < 0.45) continue;
      pushInst(inst.box, cx + (rr2() - 0.5) * 5, h + 0.4, cz + (rr2() - 0.5) * 5, rr2() * 3.14, 0,
        0.5 + rr2() * 0.7, 0.65 + rr2() * 0.5, 0.5 + rr2() * 0.7, [0.62, 0.60, 0.55]);
    }
    stats.buildings++;
  }

  /* ---- merge per tile ---- */
  const group = new THREE.Group();
  group.name = 'buildings';
  let meshes = 0;
  for (const t of tiles.values()) {
    const gw = t.wall.build(THREE, true);
    if (gw) { group.add(new THREE.Mesh(gw, wallMat)); meshes++; }
    const gp = t.prop.build(THREE);
    if (gp) { group.add(new THREE.Mesh(gp, propMat)); meshes++; }
    const gr = t.rail.build(THREE);
    if (gr) { group.add(new THREE.Mesh(gr, railMat)); meshes++; }
    const gs = t.sign.build(THREE);
    if (gs) { group.add(new THREE.Mesh(gs, signMat)); meshes++; }
  }

  /* ---- instanced props ---- */
  function makeInstanced(list, geo, name) {
    if (!list.length) return null;
    const im = new THREE.InstancedMesh(geo, propMat, list.length);
    const col = new Float32Array(list.length * 3);
    for (let i = 0; i < list.length; i++) {
      im.setMatrixAt(i, list[i].m);
      const cc = list[i].c;
      col[i * 3] = cc[0]; col[i * 3 + 1] = cc[1]; col[i * 3 + 2] = cc[2];
    }
    im.instanceColor = new THREE.InstancedBufferAttribute(col, 3);
    im.instanceMatrix.needsUpdate = true;
    im.name = name;
    im.frustumCulled = false;
    group.add(im);
    meshes++;
    return im;
  }

  const dishGeo = (() => {
    const seg = 10, rings = 2, pos = [], idx = [];
    for (let r = 0; r <= rings; r++) {
      const rad = r / rings;
      for (let s = 0; s <= seg; s++) {
        const a = s / seg * Math.PI * 2;
        pos.push(Math.cos(a) * rad * 0.5, Math.pow(rad, 2) * 0.16, Math.sin(a) * rad * 0.5);
      }
    }
    for (let r = 0; r < rings; r++) for (let s = 0; s < seg; s++) {
      const a = r * (seg + 1) + s, b2 = a + seg + 1;
      idx.push(a, b2, a + 1, a + 1, b2, b2 + 1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  })();
  const tankGeo = new THREE.CylinderGeometry(0.5, 0.5, 1, 9, 1);
  const cubeGeo = new THREE.BoxGeometry(1, 1, 1);

  makeInstanced(inst.dish, dishGeo, 'dishes');
  makeInstanced(inst.tank, tankGeo, 'tanks');
  makeInstanced(inst.ac, cubeGeo, 'acs');
  makeInstanced(inst.box, cubeGeo, 'roofboxes');

  scene.add(group);

  /* ---- night driver: reads the app's own night value from the sky shader ---- */
  let skyU = null, nightFn = null, lastNight = -1;
  function findNight() {
    if (typeof opts.night === 'function') return opts.night;
    if (!skyU) {
      scene.traverse((o) => {
        if (!skyU && o.material && o.material.uniforms && o.material.uniforms.uNight) skyU = o.material.uniforms.uNight;
      });
    }
    if (skyU) return () => skyU.value;
    return () => 0;
  }

  stats.hidden = hidden.length;
  stats.meshes = meshes;
  let tri = 0;
  group.traverse((o) => {
    if (!o.isMesh || !o.geometry) return;
    const g = o.geometry;
    const t = g.index ? g.index.count / 3 : g.attributes.position.count / 3;
    tri += t * (o.isInstancedMesh ? o.count : 1);
  });
  stats.triangles = Math.round(tri);

  return {
    group,
    stats,
    update(dt, camera) {
      if (!nightFn) nightFn = findNight();
      const n = nightFn();
      if (Math.abs(n - lastNight) > 0.001) { U.uNight.value = n; lastNight = n; }
    }
  };
}
