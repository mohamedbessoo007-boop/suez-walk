import * as THREE from 'three';

/* Street population: everything a Suez street actually carries, instanced.

   Boxes and cylinders are pooled into two InstancedMeshes with per-instance
   colour, so a street full of bins, bollards, AC units, balconies, kiosks,
   poles and people costs two draw calls. Lit things (shop signs, awnings,
   traffic lights) live in their own meshes so night can switch them on. */

const MLAT = 110950.0;
const MLON = 111320.0 * Math.cos((29.97 * Math.PI) / 180);

function hash(n) {
  let x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

export function buildStreet(w, pois, blockedAt, scene, opts = {}) {
  const box = [];   // {m: Matrix4, c: [r,g,b]}
  const cyl = [];   // {m, c}
  const lit = [];   // signs / lamps heads that glow at night
  const wires = [];

  const M = new THREE.Matrix4();
  const Q = new THREE.Quaternion();
  const V = new THREE.Vector3();
  const S = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);

  function addBox(x, y, z, sx, sy, sz, yaw, col) {
    Q.setFromAxisAngle(up, yaw || 0);
    V.set(x, y + sy / 2, z);
    S.set(sx, sy, sz);
    box.push({ m: new THREE.Matrix4().compose(V, Q, S), c: col });
  }
  function addCyl(x, y, z, r, h, col) {
    Q.identity();
    V.set(x, y + h / 2, z);
    S.set(r, h, r);
    cyl.push({ m: new THREE.Matrix4().compose(V, Q, S), c: col });
  }
  function addSign(x, y, z, sx, sy, sz, yaw, col) {
    Q.setFromAxisAngle(up, yaw || 0);
    V.set(x, y + sy / 2, z);
    S.set(sx, sy, sz);
    lit.push({ m: new THREE.Matrix4().compose(V, Q, S), c: col });
  }

  // POIs in local metres, bucketed for quick proximity tests
  const P = pois.map((p) => ({
    x: (p.lon - 32.535) * MLON,
    z: -(p.lat - 29.97) * MLAT,
    k: p.k
  }));
  const CELL = 40;
  const pgrid = new Map();
  for (const p of P) {
    const k = (Math.floor(p.x / CELL) * 73856093) ^ (Math.floor(p.z / CELL) * 19349663);
    if (!pgrid.has(k)) pgrid.set(k, []);
    pgrid.get(k).push(p);
  }
  function poiNear(x, z, r) {
    const gx = Math.floor(x / CELL), gz = Math.floor(z / CELL);
    let n = 0, shop = 0;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const arr = pgrid.get((gx + dx) * 73856093 ^ (gz + dz) * 19349663);
        if (!arr) continue;
        for (const p of arr) {
          if ((p.x - x) ** 2 + (p.z - z) ** 2 < r * r) {
            n++;
            if (['supermarket', 'convenience', 'cafe', 'restaurant', 'fast_food', 'shop', 'bakery', 'clothes'].includes(p.k)) shop++;
          }
        }
      }
    }
    return { n, shop };
  }

  const COL = {
    bin: [0.24, 0.32, 0.26], bollard: [0.62, 0.62, 0.60], ac: [0.78, 0.78, 0.76],
    dish: [0.86, 0.86, 0.84], balcony: [0.72, 0.68, 0.60], rail: [0.34, 0.34, 0.36],
    kiosk: [0.55, 0.42, 0.28], ped: [0.30, 0.28, 0.30], pole: [0.42, 0.40, 0.36],
    cart: [0.50, 0.40, 0.26], bump: [0.72, 0.70, 0.62], tlbox: [0.18, 0.18, 0.20]
  };

  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;

  /* ---- walk the streets, dress the pavements ---- */
  for (const r of w.roads) {
    if (r.cls > 7) continue;
    const p = r.pts, n = p.length / 2;
    const major = r.cls <= 4;
    const side = r.w / 2 + (r.cls <= 7 ? 1.3 : 0.6);
    let acc = rnd() * 9;
    for (let i = 0; i < n - 1; i++) {
      const x1 = p[i * 2], z1 = p[i * 2 + 1], x2 = p[i * 2 + 2], z2 = p[i * 2 + 3];
      const dx = x2 - x1, dz = z2 - z1, len = Math.hypot(dx, dz);
      if (len < 0.6) continue;
      const ux = dx / len, uz = dz / len;
      const nx = -uz, nz = ux;
      const step = major ? 12 : 17;
      let d = -acc;
      for (; d < len; d += step) {
        const t = d / len;
        const sd = rnd() < 0.5 ? 1 : -1;
        const px = x1 + dx * t + nx * side * sd;
        const pz = z1 + dz * t + nz * side * sd;
        const yaw = Math.atan2(ux, uz);
        if (blockedAt(px, pz)) continue;
        const near = poiNear(px, pz, 30);
        const h = hash(px * 3.1 + pz * 7.7);

        // shopfront furniture clusters where OSM says there are shops
        if (near.shop > 0 && h < 0.34) {
          addSign(px, 2.55, pz, 2.6, 0.7, 0.16, yaw, [1, 0.86, 0.55]);
          addBox(px - nx * sd * 0.5, 0.02, pz - nz * sd * 0.5, 1.6, 0.06, 1.2, yaw, COL.bump);
          if (h < 0.14) addBox(px, 0, pz, 0.5, 0.9, 0.5, yaw + 0.4, COL.bin);
          continue;
        }
        if (h < 0.10) addBox(px, 0, pz, 0.5, 0.95, 0.5, yaw, COL.bin);
        else if (h < 0.20) addCyl(px, 0, pz, 0.12, 0.85, COL.bollard);
        else if (h < 0.235 && major) {
          // traffic light
          addCyl(px, 0, pz, 0.11, 4.2, COL.pole);
          addSign(px, 3.1, pz, 0.34, 1.0, 0.26, yaw, [0.1, 0.1, 0.12]);
        } else if (h < 0.30) {
          // power pole
          addCyl(px, 0, pz, 0.16, 9.5, COL.pole);
          const prev = wires.length;
          wires.push(px, 8.9, pz);
          if (prev >= 6 && rnd() < 0.75) {
            wires.push(px, 8.9, pz);
          }
        } else if (h < 0.40) {
          // pedestrian standing, facing the street
          const pc = [0.22 + h, 0.2 + h * 0.5, 0.3 - h * 0.3];
          addBox(px, 0, pz, 0.42, 1.68, 0.30, yaw + (h - 0.35) * 6, pc);
          addBox(px, 1.68, pz, 0.24, 0.24, 0.24, 0, [0.42, 0.32, 0.26]);
        } else if (h < 0.45 && !major) {
          addBox(px, 0, pz, 2.0, 0.11, 3.2, yaw, COL.bump);   // speed bump
        } else if (h < 0.50 && near.n > 1) {
          addBox(px, 0, pz, 2.2, 2.3, 1.7, yaw, COL.kiosk);    // kiosk
          addSign(px, 2.3, pz, 2.4, 0.5, 1.9, yaw, [0.95, 0.75, 0.42]);
        } else if (h < 0.545) {
          addBox(px, 0, pz, 1.1, 0.95, 0.7, yaw, COL.cart);    // hand cart
        }
      }
      acc = d - len;
      if (acc < 0) acc = 0;
    }
  }

  /* ---- building dressing: AC units, dishes, balconies, grilles ---- */
  for (const b of (opts.skipBuildingDressing ? [] : w.buildings)) {
    const pts = b.pts, nv = pts.length / 2;
    if (nv < 3) continue;
    const h = Math.min(b.h, 40);
    const floors = Math.min(7, Math.max(1, Math.floor(h / 3.2)));
    const per = Math.min(nv, 2);
    for (let f = 0; f < floors; f++) {
      const y = 2.6 + f * 3.2;
      if (y > h - 1) break;
      for (let k = 0; k < per; k++) {
        const i = (k * nv / per) | 0;
        const j = (i + 1) % nv;
        const ax = pts[i * 2], az = pts[i * 2 + 1], bx = pts[j * 2], bz = pts[j * 2 + 1];
        const ex = bx - ax, ez = bz - az;
        const L = Math.hypot(ex, ez);
        if (L < 1.2) continue;
        const ux = ex / L, uz = ez / L;
        const nx = uz, nz = -ux;
        const t = 0.25 + hash(ax + az + f * 3.3) * 0.5;
        const px = ax + ex * t + nx * 0.35;
        const pz = az + ez * t + nz * 0.35;
        const yaw = Math.atan2(ux, uz);
        const hh = hash(px * 1.7 + pz * 2.3 + f);
        if (hh < 0.16) {
          addBox(px, y, pz, 0.72, 0.5, 0.36, yaw, COL.ac);          // AC unit
        } else if (hh < 0.20) {
          addCyl(px, y + 0.5, pz, 0.36, 0.08, COL.dish);            // satellite dish
        } else if (hh < 0.30 && L > 2.4) {
          addBox(px, y - 0.9, pz, Math.min(2.6, L * 0.7), 0.1, 0.85, yaw, COL.balcony);
          addBox(px, y - 0.8, pz, Math.min(2.6, L * 0.7), 0.85, 0.07, yaw, COL.rail);
        }
      }
    }
    // rooftop clutter
    const cx = pts.reduce((s, _, i) => s + (i % 2 ? 0 : pts[i]), 0) / nv;
    const cz = pts.reduce((s, _, i) => s + (i % 2 ? pts[i] : 0), 0) / nv;
    if (h > 6 && hash(cx + cz) < 0.55) {
      addBox(cx + 1.2, h, cz - 0.8, 1.1, 0.9, 0.9, 0, [0.62, 0.60, 0.56]);
      addCyl(cx - 1.4, h, cz + 0.6, 0.5, 1.1, [0.55, 0.53, 0.50]);
    }
  }

  /* ---- build the instanced meshes ---- */
  const unit = new THREE.BoxGeometry(1, 1, 1);
  const unitCyl = new THREE.CylinderGeometry(1, 1, 1, 7, 1);

  const boxMesh = new THREE.InstancedMesh(unit, new THREE.MeshLambertMaterial({ vertexColors: true }), box.length);
  const ca = new Float32Array(box.length * 3);
  for (let i = 0; i < box.length; i++) {
    boxMesh.setMatrixAt(i, box[i].m);
    ca[i * 3] = box[i].c[0]; ca[i * 3 + 1] = box[i].c[1]; ca[i * 3 + 2] = box[i].c[2];
  }
  boxMesh.instanceColor = new THREE.InstancedBufferAttribute(ca, 3);
  boxMesh.instanceMatrix.needsUpdate = true;
  boxMesh.frustumCulled = false;
  scene.add(boxMesh);

  const cylMesh = new THREE.InstancedMesh(unitCyl, new THREE.MeshLambertMaterial({ vertexColors: true }), cyl.length);
  const cc = new Float32Array(cyl.length * 3);
  for (let i = 0; i < cyl.length; i++) {
    cylMesh.setMatrixAt(i, cyl[i].m);
    cc[i * 3] = cyl[i].c[0]; cc[i * 3 + 1] = cyl[i].c[1]; cc[i * 3 + 2] = cyl[i].c[2];
  }
  cylMesh.instanceColor = new THREE.InstancedBufferAttribute(cc, 3);
  cylMesh.instanceMatrix.needsUpdate = true;
  cylMesh.frustumCulled = false;
  scene.add(cylMesh);

  const litMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 1 });
  const litMesh = new THREE.InstancedMesh(unit, litMat, lit.length);
  const lc = new Float32Array(lit.length * 3);
  for (let i = 0; i < lit.length; i++) {
    litMesh.setMatrixAt(i, lit[i].m);
    lc[i * 3] = lit[i].c[0]; lc[i * 3 + 1] = lit[i].c[1]; lc[i * 3 + 2] = lit[i].c[2];
  }
  litMesh.instanceColor = new THREE.InstancedBufferAttribute(lc, 3);
  litMesh.instanceMatrix.needsUpdate = true;
  litMesh.frustumCulled = false;
  scene.add(litMesh);

  // power lines: consecutive poles on the same road, sagging
  const wg = new THREE.BufferGeometry();
  const wp = [];
  for (let i = 0; i + 5 < wires.length; i += 3) {
    const x1 = wires[i], y1 = wires[i + 1], z1 = wires[i + 2];
    const x2 = wires[i + 3], y2 = wires[i + 4], z2 = wires[i + 5];
    const d = Math.hypot(x2 - x1, z2 - z1);
    if (d > 60 || d < 3) continue;
    for (let k = 0; k < 4; k++) {
      const t0 = k / 4, t1 = (k + 1) / 4;
      const sag = (u) => -Math.sin(u * Math.PI) * 0.9;
      wp.push(x1 + (x2 - x1) * t0, y1 + (y2 - y1) * t0 + sag(t0), z1 + (z2 - z1) * t0);
      wp.push(x1 + (x2 - x1) * t1, y1 + (y2 - y1) * t1 + sag(t1), z1 + (z2 - z1) * t1);
    }
  }
  wg.setAttribute('position', new THREE.Float32BufferAttribute(wp, 3));
  const wireMesh = new THREE.LineSegments(wg, new THREE.LineBasicMaterial({ color: 0x1b1b1d, transparent: true, opacity: 0.75 }));
  wireMesh.frustumCulled = false;
  scene.add(wireMesh);

  return {
    boxMesh, cylMesh, litMesh, wireMesh, litMat,
    counts: { boxes: box.length, cyls: cyl.length, lit: lit.length, wireSegs: wp.length / 6 }
  };
}
