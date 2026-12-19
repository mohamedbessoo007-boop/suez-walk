import * as THREE from 'three';

/* ------------------------------------------------------- sun for Suez */

// Compact NOAA solar position: returns altitude/azimuth in radians for a place and time.
export function sunPosition(date, lat, lon) {
  const rad = Math.PI / 180;
  const start = Date.UTC(date.getUTCFullYear(), 0, 0);
  const doy = (date.getTime() - start) / 86400000;
  const hourUTC = date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
  const g = (357.529 + 0.98560028 * doy) * rad;
  const q = 280.459 + 0.98564736 * doy;
  const L = (q + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * rad;
  const e = (23.439 - 0.00000036 * doy) * rad;
  const RA = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L));
  const dec = Math.asin(Math.sin(e) * Math.sin(L));
  const GMST = 18.697374558 + 24.06570982441908 * (doy + hourUTC / 24);
  const LMST = (GMST * 15 + lon) * rad;
  const H = LMST - RA;
  const phi = lat * rad;
  const alt = Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H));
  const az = Math.atan2(-Math.sin(H), Math.tan(dec) * Math.cos(phi) - Math.sin(phi) * Math.cos(H));
  return { alt, az };
}

export function sunDir(alt, az) {
  // az measured from south, positive west; convert to a world direction (x east, y up, z south)
  const x = Math.cos(alt) * Math.sin(az);
  const z = -Math.cos(alt) * Math.cos(az);
  const y = Math.sin(alt);
  return new THREE.Vector3(x, y, z).normalize();
}

/* -------------------------------------------------------------- palms */

export function buildPalms(w, blockedAt, scene) {
  const spots = [];
  const R = 34;
  for (const r of w.roads) {
    if (r.cls > 5) continue;
    const p = r.pts, n = p.length / 2;
    let acc = 11;
    for (let i = 0; i < n - 1; i++) {
      const x1 = p[i * 2], z1 = p[i * 2 + 1], x2 = p[i * 2 + 2], z2 = p[i * 2 + 3];
      const dx = x2 - x1, dz = z2 - z1, len = Math.hypot(dx, dz);
      if (len < 0.6) continue;
      const ux = dx / len, uz = dz / len;
      const nx = -uz, nz = ux;
      const off = r.w / 2 + 2.1;
      let d = -acc;
      for (; d < len; d += R) {
        const t = d / len;
        const side = (spots.length % 2) ? 1 : -1;
        const px = x1 + dx * t + nx * off * side;
        const pz = z1 + dz * t + nz * off * side;
        if (blockedAt(px, pz)) continue;
        if (spots.length > 1800) break;
        spots.push([px, pz, 0.75 + ((spots.length * 37) % 100) / 160]);
      }
      acc = d - len;
      if (acc < 0) acc = 0;
    }
  }
  if (!spots.length) return null;

  const trunkGeo = new THREE.CylinderGeometry(0.17, 0.28, 1, 5, 1);
  trunkGeo.translate(0, 0.5, 0);
  const trunkMat = new THREE.MeshLambertMaterial({ color: 0x6b5a44 });
  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, spots.length);

  // fronds: three crossed quads, cheap and reads well at street level
  const fr = [];
  const pos = [], idx = [];
  let v = 0;
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI;
    const ca = Math.cos(a), sa = Math.sin(a);
    const wdt = 1.5, lng = 2.9;
    pos.push(-ca * wdt, 0, -sa * wdt, ca * wdt, 0, sa * wdt,
             ca * wdt * 0.35, 0.9, sa * wdt * 0.35, -ca * wdt * 0.35, 0.9, -sa * wdt * 0.35);
    idx.push(v, v + 1, v + 2, v, v + 2, v + 3);
    v += 4;
  }
  const crownGeo = new THREE.BufferGeometry();
  crownGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  crownGeo.setIndex(idx);
  crownGeo.computeVertexNormals();
  const crownMat = new THREE.MeshLambertMaterial({ color: 0x3f6b35, side: THREE.DoubleSide });
  const crowns = new THREE.InstancedMesh(crownGeo, crownMat, spots.length);

  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), pv = new THREE.Vector3();
  for (let i = 0; i < spots.length; i++) {
    const [x, z, sc] = spots[i];
    const h = 7.5 * sc;
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), (i * 1.7) % 6.28);
    s.set(sc, h, sc);
    pv.set(x, 0, z);
    m.compose(pv, q, s);
    trunks.setMatrixAt(i, m);
    s.set(sc * 1.15, sc * 1.15, sc * 1.15);
    pv.set(x, h - 0.35, z);
    m.compose(pv, q, s);
    crowns.setMatrixAt(i, m);
  }
  trunks.instanceMatrix.needsUpdate = true;
  crowns.instanceMatrix.needsUpdate = true;
  trunks.frustumCulled = false;
  crowns.frustumCulled = false;
  scene.add(trunks, crowns);
  return { count: spots.length };
}

/* ------------------------------------------------------- parked cars */

export function buildParkedCars(w, blockedAt, scene) {
  const spots = [];
  for (const r of w.roads) {
    if (r.cls < 5 || r.cls > 6) continue;
    const p = r.pts, n = p.length / 2;
    for (let i = 0; i < n - 1; i++) {
      const x1 = p[i * 2], z1 = p[i * 2 + 1], x2 = p[i * 2 + 2], z2 = p[i * 2 + 3];
      const dx = x2 - x1, dz = z2 - z1, len = Math.hypot(dx, dz);
      if (len < 26) continue;
      if ((i * 7919 + r.cls) % 7) continue;
      const ux = dx / len, uz = dz / len;
      const nx = -uz, nz = ux;
      const off = r.w / 2 - 1.1;
      const t = 0.5 + ((i * 13) % 30) / 100;
      const side = (i % 2) ? 1 : -1;
      const px = x1 + dx * t + nx * off * side;
      const pz = z1 + dz * t + nz * off * side;
      if (blockedAt(px, pz)) continue;
      if (spots.length > 900) break;
      spots.push([px, pz, Math.atan2(ux, uz)]);
    }
  }
  if (!spots.length) return null;
  const g = new THREE.BoxGeometry(1.85, 1.35, 4.3);
  g.translate(0, 0.68, 0);
  const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: false });
  const mesh = new THREE.InstancedMesh(g, mat, spots.length);
  const cols = [0xcfd3d8, 0x2b3038, 0x8c2f2f, 0xe9e9ec, 0x2f4f7a, 0xb9a04a, 0x3f6b4a, 0x7a7f86, 0x1e1f22];
  const ca = new Float32Array(spots.length * 3);
  const c = new THREE.Color();
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(1, 1, 1), pv = new THREE.Vector3();
  for (let i = 0; i < spots.length; i++) {
    const [x, z, yaw] = spots[i];
    c.setHex(cols[(i * 7) % cols.length]);
    ca[i * 3] = c.r; ca[i * 3 + 1] = c.g; ca[i * 3 + 2] = c.b;
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    pv.set(x, 0, z);
    m.compose(pv, q, s);
    mesh.setMatrixAt(i, m);
  }
  mesh.instanceColor = new THREE.InstancedBufferAttribute(ca, 3);
  mesh.instanceMatrix.needsUpdate = true;
  mesh.frustumCulled = false;
  scene.add(mesh);
  return { count: spots.length };
}
