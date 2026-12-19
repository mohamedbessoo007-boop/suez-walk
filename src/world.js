import * as THREE from 'three';

/* ------------------------------------------------------------------ data */

export async function loadWorld(onProgress) {
  const base = new URL('data/', document.baseURI).href;
  let buf = null;
  try {
    const res = await fetch(base + 'world.bin.gz');
    if (!res.ok) throw new Error('no gz');
    if (typeof DecompressionStream === 'undefined') throw new Error('no DecompressionStream');
    const stream = res.body.pipeThrough(new DecompressionStream('gzip'));
    buf = await new Response(stream).arrayBuffer();
  } catch (e) {
    const res = await fetch(base + 'world.bin');
    if (!res.ok) throw new Error('world data failed to load');
    buf = await res.arrayBuffer();
  }
  onProgress && onProgress(0.5);
  const w = parseWorld(buf);
  const labels = await (await fetch(base + 'labels.json')).json();
  w.labels = labels.labels;
  w.spawn = labels.spawn;
  onProgress && onProgress(0.62);
  return w;
}

function parseWorld(ab) {
  const dv = new DataView(ab);
  let o = 0;
  o = 4; // magic
  const X0 = dv.getInt32(o, true), X1 = dv.getInt32(o + 4, true);
  const Z0 = dv.getInt32(o + 8, true), Z1 = dv.getInt32(o + 12, true);
  o += 16;
  const cell = dv.getFloat32(o, true); o += 8;
  const GX = dv.getInt32(o, true), GZ = dv.getInt32(o + 4, true); o += 8;
  let n = dv.getInt32(o, true); o += 4;
  const mask = new Uint8Array(ab, o, n); o += n;
  n = dv.getInt32(o, true); o += 4;
  const landuse = new Uint8Array(ab, o, n); o += n;

  const nb = dv.getInt32(o, true); o += 4;
  const buildings = new Array(nb);
  for (let i = 0; i < nb; i++) {
    const nv = dv.getUint16(o, true), hb = dv.getUint8(o + 2), fl = dv.getUint8(o + 3);
    o += 4;
    const pts = new Float32Array(nv * 2);
    for (let k = 0; k < nv; k++) {
      pts[k * 2] = dv.getInt16(o, true) * 0.25;
      pts[k * 2 + 1] = dv.getInt16(o + 2, true) * 0.25;
      o += 4;
    }
    buildings[i] = { pts, h: hb * 0.5, mosque: (fl >> 1) & 1 };
  }

  const nr = dv.getInt32(o, true); o += 4;
  const roads = new Array(nr);
  for (let i = 0; i < nr; i++) {
    const nv = dv.getUint16(o, true), cls = dv.getUint8(o + 2);
    const wb = dv.getUint8(o + 3), ni = dv.getUint16(o + 4, true);
    o += 6;
    const pts = new Float32Array(nv * 2);
    for (let k = 0; k < nv; k++) {
      pts[k * 2] = dv.getInt16(o, true);
      pts[k * 2 + 1] = dv.getInt16(o + 2, true);
      o += 4;
    }
    roads[i] = { pts, cls, w: (wb & 0x7f) * 0.5, bridge: wb >> 7, ni };
  }

  const nn = dv.getInt32(o, true); o += 4;
  const names = new Array(nn + 1);
  names[0] = '';
  const dec = new TextDecoder();
  for (let i = 1; i <= nn; i++) {
    const len = dv.getUint16(o, true); o += 2;
    names[i] = dec.decode(new Uint8Array(ab, o, len));
    o += len;
  }
  return { X0, X1, Z0, Z1, cell, GX, GZ, mask, landuse, buildings, roads, names };
}

/* --------------------------------------------------------------- helpers */

const WALLS = [
  [0.83, 0.78, 0.68], [0.79, 0.73, 0.62], [0.86, 0.81, 0.71],
  [0.75, 0.70, 0.62], [0.88, 0.84, 0.76], [0.70, 0.66, 0.60],
  [0.81, 0.75, 0.63], [0.85, 0.79, 0.66]
];
const ROADCOL = {
  1: [0.13, 0.13, 0.14], 2: [0.13, 0.13, 0.14], 3: [0.15, 0.15, 0.16],
  4: [0.17, 0.17, 0.18], 5: [0.19, 0.19, 0.20], 6: [0.22, 0.22, 0.23],
  7: [0.26, 0.25, 0.24], 8: [0.28, 0.27, 0.26], 9: [0.42, 0.40, 0.37],
  10: [0.46, 0.44, 0.40], 11: [0.36, 0.33, 0.27]
};

class Buf {
  constructor() { this.p = []; this.n = []; this.c = []; this.i = []; this.uv = []; this.v = 0; }
  triUV(a, b, c, n, col, ua, ub, uc) {
    this.p.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    this.n.push(n[0], n[1], n[2], n[0], n[1], n[2], n[0], n[1], n[2]);
    this.c.push(col[0], col[1], col[2], col[0], col[1], col[2], col[0], col[1], col[2]);
    this.uv.push(ua[0], ua[1], ub[0], ub[1], uc[0], uc[1]);
    this.i.push(this.v, this.v + 1, this.v + 2);
    this.v += 3;
  }
  quadUV(a, b, c, d, n, col, ua, ub, uc, ud) {
    this.triUV(a, b, c, n, col, ua, ub, uc);
    this.triUV(a, c, d, n, col, ua, uc, ud);
  }
  tri(ax, ay, az, bx, by, bz, cx, cy, cz, nx, ny, nz, col) {
    this.p.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    this.n.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    this.c.push(col[0], col[1], col[2], col[0], col[1], col[2], col[0], col[1], col[2]);
    this.i.push(this.v, this.v + 1, this.v + 2);
    this.v += 3;
  }
  quad(a, b, c, d, n, col) {
    this.tri(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], n[0], n[1], n[2], col);
    this.tri(a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2], n[0], n[1], n[2], col);
  }
  build() {
    if (!this.v) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    if (this.uv.length) g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.v > 65535 ? new THREE.Uint32BufferAttribute(this.i, 1)
                              : new THREE.Uint16BufferAttribute(this.i, 1));
    g.computeBoundingSphere();
    return g;
  }
}

const TILE = 900;

/* ----------------------------------------------------------- ground tex */

export function groundTexture(w, urban) {
  const US = Math.sqrt(urban.length) | 0;
  const S = 1024;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(S, S);
  const d = img.data;
  const bits = w.mask;
  let seed = 1337;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const gi = Math.min(w.GX - 1, (x / S * w.GX) | 0);
      const gj = Math.min(w.GZ - 1, (y / S * w.GZ) | 0);
      const idx = gj * w.GX + gi;
      const isWater = (bits[idx >> 3] >> (idx & 7)) & 1;
      const lu = (w.landuse[idx >> 3] >> ((idx & 3) * 2)) & 3;
      const ui = (Math.min(US - 1, (y / S * US) | 0) * US + Math.min(US - 1, (x / S * US) | 0));
      const u = urban[ui];
      let r, g, b;
      if (isWater) { r = 34; g = 72; b = 96; }
      else if (lu === 1) { r = 96; g = 108; b = 74; }
      else if (lu === 2) { r = 150; g = 145; b = 134; }
      else if (lu === 3) { r = 132; g = 136; b = 116; }
      else if (u > 0.55) { r = 152; g = 148; b = 140; }
      else if (u > 0.18) { r = 178; g = 168; b = 150; }
      else { r = 196; g = 183; b = 156; }
      const n = (rnd() - 0.5) * 22;
      const o = (y * S + x) * 4;
      d[o] = r + n; d[o + 1] = g + n * 0.9; d[o + 2] = b + n * 0.8; d[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  // a little grain so the plane does not read as flat colour
  ctx.globalAlpha = 0.05;
  for (let i = 0; i < 2600; i++) {
    ctx.fillStyle = i % 2 ? '#fff' : '#000';
    ctx.fillRect(rnd() * S, rnd() * S, 1 + rnd() * 3, 1 + rnd() * 3);
  }
  ctx.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/* --------------------------------------------------------- urban field */
export function urbanField(w, N = 512) {
  const g = new Float32Array(N * N);
  const sx = N / (w.X1 - w.X0), sz = N / (w.Z1 - w.Z0);
  for (const r of w.roads) {
    if (r.cls > 8) continue;
    const p = r.pts;
    for (let i = 0; i < p.length - 2; i += 2) {
      const ax = p[i], az = p[i + 1], bx = p[i + 2], bz = p[i + 3];
      const len = Math.hypot(bx - ax, bz - az);
      const steps = Math.max(1, (len / 6) | 0);
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const cx = (ax + (bx - ax) * t - w.X0) * sx;
        const cz = (az + (bz - az) * t - w.Z0) * sz;
        const i0 = Math.max(0, (cx - 2) | 0), i1 = Math.min(N - 1, (cx + 2) | 0);
        const j0 = Math.max(0, (cz - 2) | 0), j1 = Math.min(N - 1, (cz + 2) | 0);
        for (let j = j0; j <= j1; j++) for (let k = i0; k <= i1; k++) g[j * N + k] = 1;
      }
    }
  }
  // blur so the built-up area fades out instead of stopping dead
  const out = new Float32Array(N * N);
  for (let pass = 0; pass < 3; pass++) {
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        let s = 0, c = 0;
        for (let dj = -2; dj <= 2; dj++) {
          const jj = j + dj; if (jj < 0 || jj >= N) continue;
          for (let di = -2; di <= 2; di++) {
            const ii = i + di; if (ii < 0 || ii >= N) continue;
            s += (pass === 0 ? g : out)[jj * N + ii]; c++;
          }
        }
        out[j * N + i] = s / c;
      }
    }
  }
  return out;
}

/* ------------------------------------------------------------- the city */

export function buildCity(w, scene, mats, opts = {}) {
  const cx = (w.X0 + w.X1) / 2, cz = (w.Z0 + w.Z1) / 2;
  const nx = Math.ceil((w.X1 - w.X0) / TILE), nz = Math.ceil((w.Z1 - w.Z0) / TILE);
  const tiles = new Map();
  const key = (x, z) => {
    const i = Math.min(nx - 1, Math.max(0, ((x - w.X0) / TILE) | 0));
    const j = Math.min(nz - 1, Math.max(0, ((z - w.Z0) / TILE) | 0));
    return j * nx + i;
  };
  const get = (k) => {
    let t = tiles.get(k);
    if (!t) { t = { b: new Buf(), rf: new Buf(), r: new Buf(), k: new Buf() }; tiles.set(k, t); }
    return t;
  };

  /* buildings */
  const collide = [];
  for (const b of w.buildings) {
    const p = b.pts, nv = p.length / 2;
    let sx = 0, sz = 0, minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9;
    for (let i = 0; i < nv; i++) {
      const x = p[i * 2], z = p[i * 2 + 1];
      sx += x; sz += z;
      if (x < minx) minx = x; if (x > maxx) maxx = x;
      if (z < minz) minz = z; if (z > maxz) maxz = z;
    }
    const bx = sx / nv, bz = sz / nv;
    const h = Math.max(3, Math.min(120, b.h));
    const tile = get(key(bx, bz));
    collide.push([minx, minz, maxx, maxz]);

    const seed = Math.abs(Math.sin(bx * 0.37 + bz * 0.61) * 43758.5) % 1;
    const base = WALLS[(seed * WALLS.length) | 0];
    const shade = 0.9 + seed * 0.22;
    const wall = [base[0] * shade, base[1] * shade, base[2] * shade];
    const roof = [base[0] * 0.62, base[1] * 0.6, base[2] * 0.57];

    // winding
    let area = 0;
    for (let i = 0; i < nv; i++) {
      const j = (i + 1) % nv;
      area += p[i * 2] * p[j * 2 + 1] - p[j * 2] * p[i * 2 + 1];
    }
    const cw = area < 0;
    let uAcc = 0;

    for (let i = 0; i < nv; i++) {
      const j = (i + 1) % nv;
      let x1 = p[i * 2], z1 = p[i * 2 + 1], x2 = p[j * 2], z2 = p[j * 2 + 1];
      const dx = x2 - x1, dz = z2 - z1;
      const len = Math.hypot(dx, dz);
      if (len < 0.05) continue;
      let nxn = dz / len, nzn = -dx / len;
      if (cw) { nxn = -nxn; nzn = -nzn; }
      const u0 = (i === 0 ? 0 : uAcc / 4.2), u1 = uAcc + len;
      tile.b.quadUV(
        [x1, 0, z1], [x2, 0, z2], [x2, h, z2], [x1, h, z1],
        [nxn, 0, nzn], wall,
        [uAcc / 12, 0], [(uAcc + len) / 12, 0], [(uAcc + len) / 12, h / 3.6], [uAcc / 12, h / 3.6]
      );
      uAcc += len;
    }
    // roof
    const contour = [];
    for (let i = 0; i < nv; i++) contour.push(new THREE.Vector2(p[i * 2], p[i * 2 + 1]));
    let tris = [];
    try { tris = THREE.ShapeUtils.triangulateShape(contour, []); } catch (e) { tris = []; }
    for (const t of tris) {
      const a = contour[t[0]], b2 = contour[t[1]], c2 = contour[t[2]];
      tile.rf.tri(a.x, h, a.y, b2.x, h, b2.y, c2.x, h, c2.y, 0, 1, 0, roof);
    }
    // a thin parapet line so rooflines read at street level
    if (h > 6) {
      for (let i = 0; i < nv; i++) {
        const j = (i + 1) % nv;
        const x1 = p[i * 2], z1 = p[i * 2 + 1], x2 = p[j * 2], z2 = p[j * 2 + 1];
        const dx = x2 - x1, dz = z2 - z1, len = Math.hypot(dx, dz);
        if (len < 0.05) continue;
        let nxn = dz / len * 0.35, nzn = -dx / len * 0.35;
        if (cw) { nxn = -nxn; nzn = -nzn; }
        tile.b.quadUV(
          [x1, h - 0.55, z1], [x2, h - 0.55, z2], [x2, h, z2], [x1, h, z1],
          [nxn, 0.25, nzn], [roof[0] * 1.18, roof[1] * 1.18, roof[2] * 1.18],
          [0, 0.97], [1, 0.97], [1, 1], [0, 1]
        );
      }
    }
  }

  /* roads: kerb ribbon underneath, asphalt on top */
  const roadSegs = [];
  for (const r of (opts.skipRoads ? [] : w.roads)) {
    const p = r.pts, n = p.length / 2;
    const half = r.w / 2;
    const col = ROADCOL[r.cls] || ROADCOL[6];
    const kerbCol = [0.50, 0.48, 0.45];
    for (let i = 0; i < n - 1; i++) {
      const x1 = p[i * 2], z1 = p[i * 2 + 1], x2 = p[i * 2 + 2], z2 = p[i * 2 + 3];
      const dx = x2 - x1, dz = z2 - z1;
      const len = Math.hypot(dx, dz);
      if (len < 0.4) continue;
      const ux = dx / len, uz = dz / len;
      let nx1 = -uz, nz1 = ux;
      // smooth normal using neighbours
      const dirAt = (k) => {
        let ax = 0, az = 0;
        if (k > 0) { ax += p[k * 2] - p[(k - 1) * 2]; az += p[k * 2 + 1] - p[(k - 1) * 2 + 1]; }
        if (k < n - 1) { ax += p[(k + 1) * 2] - p[k * 2]; az += p[(k + 1) * 2 + 1] - p[k * 2 + 1]; }
        const l = Math.hypot(ax, az) || 1;
        return [-az / l, ax / l];
      };
      const n1 = dirAt(i), n2 = dirAt(i + 1);
      const tile = get(key((x1 + x2) / 2, (z1 + z2) / 2));
      const y = r.bridge ? 4.5 : 0.0;
      // kerb / pavement
      if (r.cls <= 7) {
        const kw = half + 1.15;
        tile.k.quad(
          [x1 + n1[0] * kw, y + 0.04, z1 + n1[1] * kw],
          [x2 + n2[0] * kw, y + 0.04, z2 + n2[1] * kw],
          [x2 - n2[0] * kw, y + 0.04, z2 - n2[1] * kw],
          [x1 - n1[0] * kw, y + 0.04, z1 - n1[1] * kw],
          [0, 1, 0], kerbCol
        );
      }
      tile.r.quad(
        [x1 + n1[0] * half, y + 0.17, z1 + n1[1] * half],
        [x2 + n2[0] * half, y + 0.17, z2 + n2[1] * half],
        [x2 - n2[0] * half, y + 0.17, z2 - n2[1] * half],
        [x1 - n1[0] * half, y + 0.17, z1 - n1[1] * half],
        [0, 1, 0], col
      );
      if (r.cls <= 5) {
        roadSegs.push(x1, z1, x2, z2, r.w, r.cls);
      }
    }
  }

  /* street lamps along the main roads */
  const lampBuf = new Buf(), headBuf = new Buf(), poolBuf = new Buf();
  const pools = [];
  const lampHeads = [];
  for (const r of (opts.skipLamps ? [] : w.roads)) {
    if (r.cls > 5) continue;
    const p = r.pts, n = p.length / 2;
    let acc = 0;
    for (let i = 0; i < n - 1; i++) {
      const x1 = p[i * 2], z1 = p[i * 2 + 1], x2 = p[i * 2 + 2], z2 = p[i * 2 + 3];
      const dx = x2 - x1, dz = z2 - z1, len = Math.hypot(dx, dz);
      if (len < 0.5) continue;
      const ux = dx / len, uz = dz / len;
      const nxv = -uz, nzv = ux;
      const half = r.w / 2 + 1.2;
      let d = -acc;
      for (; d < len; d += 42) {
        const t = d / len;
        const px = x1 + dx * t + nxv * half, pz = z1 + dz * t + nzv * half;
        if (isWaterAt(w, px, pz)) continue;
        const H = 7.2;
        lampBuf.quad([px - 0.09, 0, pz - 0.09], [px + 0.09, 0, pz - 0.09],
                     [px + 0.09, H, pz - 0.09], [px - 0.09, H, pz - 0.09], [0, 0, 1], [0.32, 0.32, 0.34]);
        lampBuf.quad([px - 0.09, 0, pz - 0.09], [px - 0.09, H, pz - 0.09],
                     [px + 0.09, H, pz + 0.09], [px + 0.09, 0, pz + 0.09], [1, 0, 0], [0.32, 0.32, 0.34]);
        const ax = px - nxv * 0.9, az = pz - nzv * 0.9;
        headBuf.quad([ax - 0.28, H - 0.18, az - 0.28], [ax + 0.28, H - 0.18, az - 0.28],
                     [ax + 0.28, H, az + 0.28], [ax - 0.28, H, az + 0.28], [0, -1, 0], [1, 0.94, 0.78]);
        lampHeads.push(ax, H - 0.05, az);
        const R = 13.0;
        poolBuf.quad([px - R, 0.2, pz - R], [px + R, 0.2, pz - R],
                     [px + R, 0.2, pz + R], [px - R, 0.2, pz + R], [0, 1, 0], [1, 1, 1]);
        pools.push(px, pz);
      }
      acc = d - len;
      if (acc < 0) acc = 0;
    }
  }

  const group = new THREE.Group();
  let meshes = 0;
  for (const t of tiles.values()) {
    const gb = t.b.build(); if (gb) { group.add(new THREE.Mesh(gb, mats.building)); meshes++; }
    const grf = t.rf.build(); if (grf) { group.add(new THREE.Mesh(grf, mats.roof)); meshes++; }
    const gk = t.k.build(); if (gk) { group.add(new THREE.Mesh(gk, mats.kerb)); meshes++; }
    const gr = t.r.build(); if (gr) { group.add(new THREE.Mesh(gr, mats.road)); meshes++; }
  }
  const lampG = lampBuf.build();
  if (lampG) group.add(new THREE.Mesh(lampG, mats.lamp));
  const headG = headBuf.build();
  let headMesh = null;
  if (headG) { headMesh = new THREE.Mesh(headG, mats.lampHead); group.add(headMesh); }
  const poolG = poolBuf.build();
  let poolMesh = null;
  if (poolG) {
    poolMesh = new THREE.Mesh(poolG, mats.pool);
    poolMesh.renderOrder = 2;
    group.add(poolMesh);
  }
  scene.add(group);

  return {
    group, roadSegs, headMesh, poolMesh, lampHeads,
    collide,
    stats: { meshes, buildings: w.buildings.length, roads: w.roads.length, lamps: pools.length / 2 }
  };
}

/* ------------------------------------------------------------- queries */

export function isWaterAt(w, x, z) {
  const i = ((x - w.X0) / w.cell) | 0, j = ((z - w.Z0) / w.cell) | 0;
  if (i < 0 || j < 0 || i >= w.GX || j >= w.GZ) return false;
  const idx = j * w.GX + i;
  return ((w.mask[idx >> 3] >> (idx & 7)) & 1) === 1;
}

export function makeCollider(w, collide) {
  const CELL = 30;
  const grid = new Map();
  for (let i = 0; i < collide.length; i++) {
    const [x0, z0, x1, z1] = collide[i];
    const a = Math.floor(x0 / CELL), b = Math.floor(x1 / CELL);
    const c = Math.floor(z0 / CELL), d = Math.floor(z1 / CELL);
    for (let gx = a; gx <= b; gx++) {
      for (let gz = c; gz <= d; gz++) {
        const k = gx * 73856093 ^ gz * 19349663;
        let arr = grid.get(k);
        if (!arr) { arr = []; grid.set(k, arr); }
        arr.push(i);
      }
    }
  }
  return function blocked(x, z, r) {
    if (isWaterAt(w, x, z)) return true;
    const gx = Math.floor(x / CELL), gz = Math.floor(z / CELL);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const arr = grid.get((gx + dx) * 73856093 ^ (gz + dz) * 19349663);
        if (!arr) continue;
        for (const i of arr) {
          const [x0, z0, x1, z1] = collide[i];
          if (x > x0 - r && x < x1 + r && z > z0 - r && z < z1 + r) return true;
        }
      }
    }
    return false;
  };
}
