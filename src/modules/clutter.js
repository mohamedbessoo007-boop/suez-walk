/* ============================================================================
   clutter.js - street furniture and small life for the Suez walk.
   build(scene, world, THREE, opts) -> { group, update(dt, camera), collide, stats }

   ASSETS / LICENCES
   - No downloaded assets, no external requests. Every texture is drawn at
     runtime on a <canvas> (shop-sign atlas, awning canvas). Code is original,
     released under the same licence as the suez-walk project.
   - Sign text is set in whatever Arabic font the device provides (system font
     stack: Noto Sans Arabic / Segoe UI / Tahoma / Arial). No font file is
     bundled or redistributed.
   - All OSM-derived placement (road class, building footprints, POI labels)
     comes from the project's own world.bin: (c) OpenStreetMap contributors, ODbL.
   ========================================================================== */

export function build(scene, world, THREE, opts = {}) {
  const W = world;
  const SP = W.spawn || { x: 0, z: 0 };
  const dens = opts.density == null ? 1 : opts.density;
  let seed = (opts.seed | 0) || 20261219;
  const rnd = () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const R = (a, b) => a + (b - a) * rnd();
  const pick = (arr) => arr[(rnd() * arr.length) | 0];
  const C = (r, g, b) => [r, g, b];

  /* ------------------------------------------------------------ world queries */
  const CELL = W.cell, GX = W.GX, GZ = W.GZ;
  function isWater(x, z) {
    const i = ((x - W.X0) / CELL) | 0, j = ((z - W.Z0) / CELL) | 0;
    if (i < 0 || j < 0 || i >= GX || j >= GZ) return false;
    const k = j * GX + i;
    return ((W.mask[k >> 3] >> (k & 7)) & 1) === 1;
  }
  const BB = [], BG = new Map(), BC = 40;
  for (const b of W.buildings) {
    const p = b.pts;
    let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9;
    for (let i = 0; i < p.length; i += 2) {
      const x = p[i], z = p[i + 1];
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    const bi = BB.length;
    BB.push([x0, z0, x1, z1, b.h, b.mosque ? 1 : 0]);
    for (let gx = Math.floor(x0 / BC); gx <= Math.floor(x1 / BC); gx++)
      for (let gz = Math.floor(z0 / BC); gz <= Math.floor(z1 / BC); gz++) {
        const k = gx * 100003 + gz;
        let a = BG.get(k); if (!a) { a = []; BG.set(k, a); }
        a.push(bi);
      }
  }
  function bldDist(x, z) {
    const gx = Math.floor(x / BC), gz = Math.floor(z / BC);
    let best = 60;
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      const a = BG.get((gx + dx) * 100003 + (gz + dz));
      if (!a) continue;
      for (let q = 0; q < a.length; q++) {
        const b = BB[a[q]];
        const ex = Math.max(b[0] - x, 0, x - b[2]), ez = Math.max(b[1] - z, 0, z - b[3]);
        const d = Math.sqrt(ex * ex + ez * ez);
        if (d < best) best = d;
      }
    }
    return best;
  }
  function inBld(x, z, pad) {
    const gx = Math.floor(x / BC), gz = Math.floor(z / BC);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      const a = BG.get((gx + dx) * 100003 + (gz + dz));
      if (!a) continue;
      for (let q = 0; q < a.length; q++) {
        const b = BB[a[q]];
        if (x > b[0] - pad && x < b[2] + pad && z > b[1] - pad && z < b[3] + pad) return true;
      }
    }
    return false;
  }

  /* ---------------------------------------------------------------- geometry */
  class Geo {
    constructor() { this.p = []; this.n = []; this.c = []; this.u = []; this.i = []; this.v = 0; }
    tri(a, b, c, n, col, uv) {
      this.p.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
      for (let k = 0; k < 3; k++) this.n.push(n[0], n[1], n[2]);
      for (let k = 0; k < 3; k++) this.c.push(col[0], col[1], col[2]);
      if (uv) this.u.push(uv[0], uv[1], uv[2], uv[3], uv[4], uv[5]);
      this.i.push(this.v, this.v + 1, this.v + 2); this.v += 3;
    }
    quad(a, b, c, d, n, col, uv) {
      this.tri(a, b, c, n, col, uv ? [uv[0], uv[1], uv[2], uv[3], uv[4], uv[5]] : null);
      this.tri(a, c, d, n, col, uv ? [uv[0], uv[1], uv[4], uv[5], uv[6], uv[7]] : null);
    }
    build() {
      if (!this.v) return null;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
      if (this.u.length) g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
      g.setIndex(this.v > 65000 ? new THREE.Uint32BufferAttribute(this.i, 1) : new THREE.Uint16BufferAttribute(this.i, 1));
      g.computeBoundingSphere();
      return g;
    }
  }
  function bx(g, x0, y0, z0, x1, y1, z1, col) {
    g.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], col);
    g.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], col);
    g.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], col);
    g.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], col);
    g.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0], col);
    g.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0], col);
  }
  function cyl(g, x, y, z, r0, r1, h, sides, col, capTop) {
    for (let i = 0; i < sides; i++) {
      const a0 = i / sides * Math.PI * 2, a1 = (i + 1) / sides * Math.PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      const nx = (c0 + c1) / 2, nz = (s0 + s1) / 2, nl = Math.hypot(nx, nz) || 1;
      g.quad([x + c0 * r0, y, z + s0 * r0], [x + c1 * r0, y, z + s1 * r0],
             [x + c1 * r1, y + h, z + s1 * r1], [x + c0 * r1, y + h, z + s0 * r1],
             [nx / nl, 0, nz / nl], col);
      if (capTop && r1 > 0.001) g.tri([x, y + h, z], [x + c0 * r1, y + h, z + s0 * r1], [x + c1 * r1, y + h, z + s1 * r1], [0, 1, 0], col);
    }
  }

  /* ---------------------------------------------------------------- textures */
  const AR = ['سوبر ماركت النور', 'بقالة الأمانة', 'كافيه الأربعين', 'صيدلية الشفاء',
    'مطعم البركة', 'حلوانى الحرمين', 'جزارة الأسمر', 'كشرى أبو طارق', 'فرن الفتح',
    'بوفيه السويس', 'موبايلات النصر', 'ورشة سيارات', 'مكتبة الأندلس', 'عصير الشام',
    'ملابس الأزياء', 'مخبز التوفيق', 'صيدلية العزبى', 'توكيل غاز', 'كوافير النجمة',
    'أسماك البحر الأحمر', 'أدوات منزلية', 'قطع غيار', 'عطارة الحاج سيد', 'مشويات الشرق',
    'شاورما الأصيل', 'فول وطعمية', 'بن وقهوة', 'حلويات الشام', 'بلاستيك ومنظفات',
    'أجهزة كهربائية', 'مفروشات النيل', 'دليفرى السويس', 'كافتيريا النخيل', 'جزارة البركة',
    'مطعم الكوارع', 'سوبر ماركت المدينة', 'بقالة الخير', 'محل زهور', 'ورشة نجارة', 'سجاد وموكيت'];
  const EN = ['SUPERMARKET', 'GROCERY', 'CAFE', 'PHARMACY', 'RESTAURANT', 'SWEETS',
    'BUTCHER', 'KOSHARY', 'BAKERY', 'BUFFET', 'MOBILE', 'GARAGE', 'BOOKS', 'JUICE',
    'FASHION', 'BAKERY', 'PHARMACY', 'GAS', 'HAIR SALON', 'FISH', 'HOUSE WARE',
    'SPARE PARTS', 'HERBS', 'GRILL', 'SHAWARMA', 'BEANS', 'COFFEE', 'SWEETS', 'PLASTIC',
    'ELECTRIC', 'FURNITURE', 'DELIVERY', 'CAFETERIA', 'BUTCHER', 'RESTAURANT',
    'SUPERMARKET', 'GROCERY', 'FLOWERS', 'CARPENTRY', 'CARPETS'];
  const AW = 2048, AH = 1024, CW = 256, CH = 128;
  let atlas = null, vcells = [];
  function makeAtlas() {
    const cv = document.createElement('canvas');
    cv.width = AW; cv.height = AH;
    const c = cv.getContext('2d');
    c.fillStyle = '#101010'; c.fillRect(0, 0, AW, AH);
    const BG = [['#b71c1c', '#ffffff'], ['#ffffff', '#b71c1c'], ['#0d47a1', '#ffffff'],
      ['#f9a825', '#1a1a1a'], ['#1b5e20', '#ffffff'], ['#111111', '#ffca28'],
      ['#e65100', '#ffffff'], ['#eceff1', '#0d47a1'], ['#6a1b9a', '#ffffff']];
    const cells = [];
    const cols = 8, rows = 6;
    for (let i = 0; i < cols * rows; i++) {
      const cx = (i % cols) * CW, cy = Math.floor(i / cols) * CH;
      const b = BG[(i * 7 + 3) % BG.length];
      c.fillStyle = b[0]; c.fillRect(cx + 3, cy + 3, CW - 6, CH - 6);
      c.strokeStyle = 'rgba(0,0,0,.45)'; c.lineWidth = 4; c.strokeRect(cx + 3, cy + 3, CW - 6, CH - 6);
      c.fillStyle = b[1];
      c.textAlign = 'center'; c.textBaseline = 'middle';
      c.font = 'bold 44px "Noto Sans Arabic","Segoe UI",Tahoma,Arial,sans-serif';
      c.fillText(AR[i % AR.length], cx + CW / 2, cy + CH / 2 - 8, CW - 26);
      c.globalAlpha = 0.8;
      c.font = '600 16px Arial,Helvetica,sans-serif';
      c.fillText(EN[i % EN.length], cx + CW / 2, cy + CH - 24, CW - 30);
      c.globalAlpha = 1;
      cells.push([cx / AW, 1 - (cy + CH) / AH, (cx + CW) / AW, 1 - cy / AH]);
    }
    for (let i = 0; i < 16; i++) {
      const cx = i * 128, cy = 768, w = 128, h = 256;
      const b = BG[(i * 5 + 1) % BG.length];
      c.fillStyle = b[0]; c.fillRect(cx + 3, cy + 3, w - 6, h - 6);
      c.strokeStyle = 'rgba(0,0,0,.45)'; c.lineWidth = 4; c.strokeRect(cx + 3, cy + 3, w - 6, h - 6);
      c.save();
      c.translate(cx + w / 2, cy + h / 2);
      c.rotate(-Math.PI / 2);
      c.fillStyle = b[1]; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.font = 'bold 34px "Noto Sans Arabic","Segoe UI",Tahoma,Arial,sans-serif';
      c.fillText(AR[(i * 3 + 11) % AR.length], 0, 0, h - 24);
      c.restore();
      vcells.push([cx / AW, 1 - (cy + h) / AH, (cx + w) / AW, 1 - cy / AH]);
    }
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return { tex: t, cells, vcells };
  }
  function awningTex() {
    const s = 64, cv = document.createElement('canvas');
    cv.width = cv.height = s;
    const c = cv.getContext('2d');
    c.fillStyle = '#ffffff'; c.fillRect(0, 0, s, s);
    for (let i = 0; i < s; i += 16) { c.fillStyle = 'rgba(0,0,0,.22)'; c.fillRect(i, 0, 8, s); }
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    return t;
  }

  /* ------------------------------------------------------- object geometries */
  function gPalm() {
    const g = new Geo();
    const trunk = C(0.40, 0.34, 0.26);
    const H = 6.4;
    for (let s = 0; s < 3; s++) {
      const y0 = H * s / 3, y1 = H * (s + 1) / 3;
      const r0 = 0.27 - s * 0.045, r1 = 0.27 - (s + 1) * 0.045;
      cyl(g, s * 0.08, y0, 0, r0, r1, y1 - y0, 5, trunk, false);
    }
    const g1 = C(0.22, 0.36, 0.16), g2 = C(0.30, 0.44, 0.20);
    for (let f = 0; f < 8; f++) {
      const a = f / 8 * Math.PI * 2 + 0.4;
      const dx = Math.cos(a), dz = Math.sin(a);
      const L = 2.9 + (f % 3) * 0.45;
      let prev = null;
      for (let s = 0; s <= 3; s++) {
        const t = s / 3;
        const px = 0.22 + dx * L * t, pz = dz * L * t;
        const py = H + Math.sin(t * 1.9) * 1.15 - t * t * 2.9;
        const w = 0.52 * (1 - t * 0.72);
        const qx = -dz * w * 0.82, qz = dx * w * 0.82, qy = w * 0.57;
        const cur = [[px - qx, py - qy, pz - qz], [px + qx, py + qy, pz + qz]];
        if (prev) {
          const col = s < 2 ? g1 : g2;
          g.quad(prev[0], prev[1], cur[1], cur[0], [0, 0.4, 0], col);
        }
        prev = cur;
      }
    }
    return g.build();
  }
  function gPole() {
    const g = new Geo();
    const col = C(0.56, 0.54, 0.50), dk = C(0.30, 0.29, 0.27);
    cyl(g, 0, 0, 0, 0.13, 0.10, 8.6, 4, col, true);
    bx(g, -0.85, 7.5, -0.05, 0.85, 7.6, 0.05, dk);
    bx(g, -0.75, 7.6, -0.05, -0.62, 7.78, 0.05, C(0.75, 0.75, 0.72));
    bx(g, 0.62, 7.6, -0.05, 0.75, 7.78, 0.05, C(0.75, 0.75, 0.72));
    bx(g, -0.05, 6.4, -0.16, 0.05, 6.5, 0.16, dk);
    return g.build();
  }
  function gSign(w, h, uvr) {
    const g = new Geo();
    const white = C(1, 1, 1), frame = C(0.20, 0.20, 0.22);
    bx(g, -w / 2, -0.04, -0.06, w / 2, h + 0.04, 0, frame);
    g.quad([-w / 2, 0, 0.005], [w / 2, 0, 0.005], [w / 2, h, 0.005], [-w / 2, h, 0.005],
      [0, 0, 1], white, uvr);
    return g.build();
  }
  function gAwning() {
    const g = new Geo();
    const col = C(1, 1, 1);
    g.quad([-0.5, 2.55, 0], [0.5, 2.55, 0], [0.5, 2.02, 1.15], [-0.5, 2.02, 1.15], [0, 0.85, 0.5], col);
    g.quad([-0.5, 2.02, 1.15], [0.5, 2.02, 1.15], [0.5, 1.76, 1.15], [-0.5, 1.76, 1.15], [0, 0, 1], col);
    g.tri([-0.5, 2.55, 0], [-0.5, 2.02, 1.15], [-0.5, 1.76, 1.15], [-1, 0, 0], col);
    g.tri([0.5, 2.02, 1.15], [0.5, 2.55, 0], [0.5, 1.76, 1.15], [1, 0, 0], col);
    return g.build();
  }
  function gTable() {
    const g = new Geo();
    const col = C(0.88, 0.88, 0.85), leg = C(0.35, 0.35, 0.36);
    cyl(g, 0, 0.72, 0, 0.38, 0.38, 0.05, 8, col, true);
    cyl(g, 0, 0.03, 0, 0.05, 0.05, 0.69, 4, leg, false);
    cyl(g, 0, 0, 0, 0.26, 0.24, 0.05, 8, leg, true);
    return g.build();
  }
  function gChair() {
    const g = new Geo();
    const col = C(1, 1, 1), leg = C(0.9, 0.9, 0.9);
    bx(g, -0.22, 0.42, -0.22, 0.22, 0.47, 0.22, col);
    bx(g, -0.22, 0.47, -0.25, 0.22, 0.92, -0.20, col);
    bx(g, -0.22, 0, -0.20, -0.17, 0.42, 0.20, leg);
    bx(g, 0.17, 0, -0.20, 0.22, 0.42, 0.20, leg);
    return g.build();
  }
  function gBin() {
    const g = new Geo();
    const body = C(0.20, 0.26, 0.20), lid = C(0.30, 0.36, 0.28);
    cyl(g, 0, 0, 0, 0.20, 0.23, 0.82, 6, body, false);
    cyl(g, 0, 0.82, 0, 0.25, 0.22, 0.10, 6, lid, true);
    return g.build();
  }
  function gBollard() {
    const g = new Geo();
    const dark = C(0.16, 0.16, 0.17), white = C(0.85, 0.85, 0.82);
    cyl(g, 0, 0, 0, 0.10, 0.09, 0.62, 6, dark, false);
    cyl(g, 0, 0.62, 0, 0.09, 0.07, 0.22, 6, white, true);
    return g.build();
  }
  function gKiosk() {
    const g = new Geo();
    const w = 1.7, d = 1.15, h = 2.25;
    const body = C(1, 1, 1);
    bx(g, -w / 2, 0, -d / 2, w / 2, h, d / 2, body);
    bx(g, -w / 2 - 0.12, h, -d / 2 - 0.12, w / 2 + 0.12, h + 0.10, d / 2 + 0.12, C(0.35, 0.35, 0.36));
    bx(g, -w / 2 + 0.10, 1.02, d / 2, w / 2 - 0.10, 1.10, d / 2 + 0.30, C(0.55, 0.50, 0.42));
    g.quad([-w / 2 + 0.12, 1.14, d / 2 + 0.005], [w / 2 - 0.12, 1.14, d / 2 + 0.005],
           [w / 2 - 0.12, h - 0.08, d / 2 + 0.005], [-w / 2 + 0.12, h - 0.08, d / 2 + 0.005],
           [0, 0, 1], C(0.10, 0.12, 0.14));
    return g.build();
  }
  function gCart() {
    const g = new Geo();
    const wood = C(0.55, 0.40, 0.24), metal = C(0.45, 0.46, 0.48), glass = C(0.62, 0.72, 0.76);
    bx(g, -0.62, 0.42, -0.42, 0.62, 0.95, 0.42, wood);
    bx(g, -0.60, 0.95, -0.40, 0.60, 1.48, 0.40, glass);
    bx(g, -0.05, 0.95, -0.40, 0.05, 1.48, 0.40, metal);
    cyl(g, -0.45, 0.10, 0.44, 0.26, 0.26, 0.06, 6, metal, false);
    cyl(g, 0.45, 0.10, 0.44, 0.26, 0.26, 0.06, 6, metal, false);
    bx(g, -0.02, 1.48, -0.02, 0.02, 2.45, 0.02, metal);
    return g.build();
  }
  function gUmbrella() {
    const g = new Geo();
    const pole = C(0.40, 0.40, 0.42), col = C(1, 1, 1);
    cyl(g, 0, 0, 0, 0.035, 0.035, 2.35, 4, pole, false);
    for (let i = 0; i < 8; i++) {
      const a0 = i / 8 * Math.PI * 2, a1 = (i + 1) / 8 * Math.PI * 2;
      g.tri([0, 2.55, 0], [Math.cos(a1) * 1.15, 2.20, Math.sin(a1) * 1.15],
            [Math.cos(a0) * 1.15, 2.20, Math.sin(a0) * 1.15], [0, 1, 0], col);
    }
    return g.build();
  }
  function gStall() {
    const g = new Geo();
    const leg = C(0.42, 0.42, 0.44), top = C(1, 1, 1), wood = C(0.50, 0.38, 0.26);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) bx(g, sx * 1.05 - 0.04, 0, sz * 0.75 - 0.04, sx * 1.05 + 0.04, 2.25, sz * 0.75 + 0.04, leg);
    bx(g, -1.15, 2.22, -0.90, 1.15, 2.30, 0.90, top);
    bx(g, -1.0, 0.80, -0.6, 1.0, 0.88, 0.6, wood);
    return g.build();
  }
  function gDish() {
    const g = new Geo();
    const m = C(0.72, 0.73, 0.75), arm = C(0.35, 0.35, 0.37);
    for (let i = 0; i < 8; i++) {
      const a0 = i / 8 * Math.PI * 2, a1 = (i + 1) / 8 * Math.PI * 2;
      g.tri([0, 0, 0.16], [Math.cos(a1) * 0.40, Math.sin(a1) * 0.40, 0],
            [Math.cos(a0) * 0.40, Math.sin(a0) * 0.40, 0], [0, 0, 1], m);
    }
    bx(g, -0.03, -0.34, -0.05, 0.03, 0.34, 0.02, arm);
    return g.build();
  }
  function gCat() {
    const g = new Geo();
    const c = C(1, 1, 1);
    bx(g, -0.055, 0.10, -0.19, 0.055, 0.19, 0.19, c);
    bx(g, -0.050, 0.17, 0.17, 0.050, 0.28, 0.28, c);
    bx(g, -0.06, 0.10, -0.19, -0.03, 0.16, -0.14, c);
    bx(g, 0.03, 0.10, -0.19, 0.06, 0.16, -0.14, c);
    bx(g, -0.05, 0.10, 0.14, -0.03, 0.16, 0.18, c);
    bx(g, 0.03, 0.10, 0.14, 0.05, 0.16, 0.18, c);
    bx(g, -0.018, 0.20, -0.40, 0.018, 0.24, -0.19, c);
    return g.build();
  }
  function gBike() {
    const g = new Geo();
    const tyre = C(0.10, 0.10, 0.11), body = C(1, 1, 1), metal = C(0.55, 0.56, 0.58);
    cyl(g, 0, 0.32, 0.60, 0.30, 0.30, 0.10, 6, tyre, false);
    cyl(g, 0, 0.32, -0.60, 0.30, 0.30, 0.10, 6, tyre, false);
    bx(g, -0.11, 0.34, -0.42, 0.11, 0.62, 0.40, body);
    bx(g, -0.12, 0.60, -0.34, 0.12, 0.72, 0.06, C(0.13, 0.13, 0.14));
    bx(g, -0.02, 0.40, 0.42, 0.02, 1.02, 0.52, metal);
    bx(g, -0.34, 1.00, 0.44, 0.34, 1.05, 0.52, metal);
    return g.build();
  }
  function gLight() {
    const g = new Geo();
    const pole = C(0.34, 0.35, 0.36), box = C(0.16, 0.17, 0.17);
    cyl(g, 0, 0, 0, 0.10, 0.08, 4.10, 4, pole, true);
    bx(g, -0.05, 3.95, 0, 0.05, 4.05, 2.10, pole);
    bx(g, -0.16, 3.40, 1.95, 0.16, 4.42, 2.20, box);
    return g.build();
  }
  function gLenses() {
    const g = new Geo();
    const y = [4.24, 3.91, 3.58];
    const cols = [C(0.95, 0.16, 0.12), C(0.98, 0.72, 0.10), C(0.25, 0.85, 0.35)];
    for (let i = 0; i < 3; i++) {
      g.quad([-0.10, y[i] - 0.11, 2.21], [0.10, y[i] - 0.11, 2.21], [0.10, y[i] + 0.11, 2.21], [-0.10, y[i] + 0.11, 2.21], [0, 0, 1], cols[i]);
    }
    return g.build();
  }
  function gPot() {
    const g = new Geo();
    const pot = C(0.62, 0.34, 0.22), leaf = C(0.24, 0.42, 0.18);
    cyl(g, 0, 0, 0, 0.17, 0.21, 0.34, 6, pot, false);
    for (let i = 0; i < 5; i++) {
      const a = i / 5 * Math.PI * 2;
      g.tri([0, 0.30, 0], [Math.cos(a) * 0.30, 0.72, Math.sin(a) * 0.30],
            [Math.cos(a + 1.2) * 0.26, 0.62, Math.sin(a + 1.2) * 0.26], [0, 1, 0], leaf);
    }
    return g.build();
  }
  function gBench() {
    const g = new Geo();
    const wood = C(0.46, 0.36, 0.26), leg = C(0.28, 0.29, 0.30);
    bx(g, -0.85, 0.42, -0.22, 0.85, 0.48, 0.22, wood);
    bx(g, -0.85, 0.48, -0.24, 0.85, 0.88, -0.18, wood);
    bx(g, -0.80, 0, -0.20, -0.70, 0.42, 0.20, leg);
    bx(g, 0.70, 0, -0.20, 0.80, 0.42, 0.20, leg);
    return g.build();
  }
  function gAc() {
    const g = new Geo();
    bx(g, -0.42, -0.28, 0, 0.42, 0.28, 0.32, C(0.80, 0.80, 0.78));
    bx(g, -0.34, -0.20, 0.32, 0.34, 0.20, 0.34, C(0.42, 0.44, 0.44));
    return g.build();
  }

  /* ------------------------------------------------------------- placement */
  const L = {
    palm: [], pole: [], bin: [], bollard: [], kiosk: [], cart: [], cafe: [], stall: [],
    bike: [], cat: [], bench: [], pot: [], umb: [], dish: [], awn: [], ac: [],
    table: [], chair: [], light: []
  };
  const collide = [];
  const wireV = [];
  const nearCells = new Set();
  const NC = 14;
  const nkey = (x, z) => Math.floor(x / NC) * 100003 + Math.floor(z / NC);

  const CLSW = { 3: 1.0, 4: 0.95, 5: 0.8, 6: 0.42, 7: 0.6, 8: 0.14, 9: 0.9 };
  const CAPPED = {
    palm: 2300, pole: 1500, bin: 520, bollard: 900, kiosk: 70, cart: 50, stall: 40,
    bike: 95, cat: 70, bench: 70, pot: 420, umb: 110, dish: 520, awn: 420, ac: 240, light: 170
  };
  const wOf = (cls, d0) => (CLSW[cls] || 0.3) / (1 + (d0 * d0) / (700 * 700)) * (0.6 + 0.8 * rnd());
  const ok = (x, z) => !isWater(x, z) && !inBld(x, z, 0.15) && x > W.X0 + 20 && x < W.X1 - 20 && z > W.Z0 + 20 && z < W.Z1 - 20;

  function addCollide(x, z, r) { collide.push([x - r, z - r, x + r, z + r]); }

  function cafeAt(x, z, ry, y, wt, nx, nz) {
    L.cafe.push({ x, z, y, ry, wt });
    const n = 1 + ((rnd() * 3) | 0);
    for (let i = 0; i < n; i++) {
      const ox = (rnd() - 0.5) * 1.5, oz = (rnd() - 0.5) * 1.5;
      L.table.push({ x: x + ox, z: z + oz, y, ry: rnd() * 6.28, wt, s: 1 });
      for (let k = 0; k < 3; k++) {
        const a = k / 3 * 6.28 + rnd();
        L.chair.push({
          x: x + ox + Math.cos(a) * 0.62, z: z + oz + Math.sin(a) * 0.62,
          y, ry: Math.atan2(-Math.cos(a), -Math.sin(a)), wt,
          col: pick([[0.85, 0.85, 0.83], [0.80, 0.30, 0.24], [0.25, 0.42, 0.62], [0.30, 0.55, 0.32]])
        });
      }
    }
    if (rnd() < 0.5) L.umb.push({ x: x + 0.4, z: z - 0.3, y, ry: rnd() * 6.28, wt, col: pick([[0.85, 0.25, 0.20], [0.20, 0.45, 0.70], [0.90, 0.80, 0.35], [0.30, 0.55, 0.35]]) });
  }

  /* --- walk every road side and drop furniture on the pavement band -------- */
  for (let ri = 0; ri < W.roads.length; ri++) {
    const r = W.roads[ri];
    if (r.cls > 9 || r.cls < 3 || r.bridge) continue;
    const p = r.pts, n = p.length / 2;
    if (n < 2) continue;
    const half = r.w / 2;
    const step = r.cls <= 5 ? 4.5 : 9;
    for (let side = -1; side <= 1; side += 2) {
      let acc = rnd() * step;
      let pacc = rnd() * 36;
      let prevPole = null;
      for (let i = 0; i < n - 1; i++) {
        const x1 = p[i * 2], z1 = p[i * 2 + 1], x2 = p[i * 2 + 2], z2 = p[i * 2 + 3];
        const dx = x2 - x1, dz = z2 - z1, len = Math.hypot(dx, dz);
        if (len < 0.4) continue;
        const ux = dx / len, uz = dz / len;
        const nx = side > 0 ? -uz : uz, nz = side > 0 ? ux : -ux;
        const ry = Math.atan2(nx, nz);

        /* utility poles, regular spacing, wired to the previous pole */
        while (pacc < len) {
          const t = pacc / len;
          const px = x1 + dx * t + nx * (half + 0.45), pz = z1 + dz * t + nz * (half + 0.45);
          pacc += 33;
          if (!ok(px, pz)) { prevPole = null; continue; }
          const d0 = Math.hypot(px - SP.x, pz - SP.z);
          if (d0 > 2600) { prevPole = null; continue; }
          if (rnd() > 0.9 / (1 + d0 / 1100)) { prevPole = null; continue; }
          const wt = wOf(r.cls, d0);
          L.pole.push({ x: px, z: pz, y: 0, ry, wt });
          addCollide(px, pz, 0.35);
          if (prevPole) {
            const span = Math.hypot(px - prevPole.x, pz - prevPole.z);
            if (span < 60) {
              for (let w = 0; w < 3; w++) {
                const hA = 7.45 - w * 0.30, hB = 7.45 - w * 0.30;
                const sag = 0.35 + span * 0.011;
                let lx = prevPole.x + prevPole.nx * (w - 1) * 0.55, lz = prevPole.z + prevPole.nz * (w - 1) * 0.55;
                let cx2 = px + nx * (w - 1) * 0.55, cz2 = pz + nz * (w - 1) * 0.55;
                const SEG = 5;
                let ax = lx, ay = hA, az = lz;
                for (let s = 1; s <= SEG; s++) {
                  const t2 = s / SEG;
                  const bx2 = lx + (cx2 - lx) * t2, bz2 = lz + (cz2 - lz) * t2;
                  const by2 = hA + (hB - hA) * t2 - Math.sin(t2 * Math.PI) * sag;
                  wireV.push(ax, ay, az, bx2, by2, bz2);
                  ax = bx2; ay = by2; az = bz2;
                }
              }
            }
          }
          prevPole = { x: px, z: pz, nx, nz };
        }
        pacc -= len;

        /* pavement clutter */
        while (acc < len) {
          const t = acc / len;
          acc += step;
          const px = x1 + dx * t + nx * (half + 0.62), pz = z1 + dz * t + nz * (half + 0.62);
          if (!ok(px, pz)) continue;
          const d0 = Math.hypot(px - SP.x, pz - SP.z);
          if (d0 > 2000) continue;
          nearCells.add(nkey(px + nx * 3, pz + nz * 3));
          if (rnd() > 0.75 * dens) continue;
          const wt = wOf(r.cls, d0);
          const bd = bldDist(px, pz);
          const front = bd < 5.5;
          const q = rnd();
          if (front) {
            if (q < 0.30) L.pot.push({ x: px, z: pz, y: 0, ry: rnd() * 6.28, wt, s: R(0.8, 1.25) });
            else if (q < 0.42) L.bin.push({ x: px, z: pz, y: 0, ry: ry + R(-0.4, 0.4), wt });
            else if (q < 0.52) L.bike.push({ x: px, z: pz, y: 0, ry: ry + R(-0.5, 0.5), wt, col: pick([[0.75, 0.16, 0.14], [0.14, 0.16, 0.18], [0.85, 0.85, 0.85], [0.20, 0.30, 0.55]]) });
            else if (q < 0.58) { L.cat.push({ x: px, z: pz, y: 0, ry: rnd() * 6.28, wt, col: pick([[0.55, 0.45, 0.34], [0.85, 0.62, 0.30], [0.20, 0.20, 0.22], [0.90, 0.88, 0.84]]) }); }
            else if (q < 0.64 && bd < 3.2) { L.ac.push({ x: px - nx * 1.2, z: pz - nz * 1.2, y: R(2.6, 3.4), ry, wt }); }
            else if (q < 0.67) L.kiosk.push({ x: px - nx * 0.35, z: pz - nz * 0.35, y: 0, ry, wt, col: pick([[0.72, 0.24, 0.20], [0.20, 0.42, 0.62], [0.85, 0.80, 0.30], [0.30, 0.50, 0.34]]) });
            else if (q < 0.70) L.cafe.push({ x: px, z: pz, y: 0, ry, wt });
          } else {
            if (q < 0.34) L.palm.push({ x: px, z: pz, y: 0, ry: rnd() * 6.28, wt, s: R(0.75, 1.25), col: pick([[0.95, 0.95, 0.92], [0.85, 0.90, 0.80], [1.0, 0.97, 0.85]]) });
            else if (q < 0.46) L.bollard.push({ x: px, z: pz, y: 0, ry, wt });
            else if (q < 0.54) L.bin.push({ x: px, z: pz, y: 0, ry: ry + R(-0.4, 0.4), wt });
            else if (q < 0.60) L.bike.push({ x: px, z: pz, y: 0, ry: ry + R(-0.6, 0.6), wt, col: pick([[0.75, 0.16, 0.14], [0.14, 0.16, 0.18], [0.85, 0.85, 0.85], [0.20, 0.30, 0.55]]) });
            else if (q < 0.67) L.cat.push({ x: px, z: pz, y: 0, ry: rnd() * 6.28, wt, col: pick([[0.55, 0.45, 0.34], [0.85, 0.62, 0.30], [0.20, 0.20, 0.22], [0.90, 0.88, 0.84]]) });
            else if (q < 0.71) L.bench.push({ x: px, z: pz, y: 0, ry, wt });
            else if (q < 0.735) L.kiosk.push({ x: px - nx * 0.3, z: pz - nz * 0.3, y: 0, ry, wt, col: pick([[0.72, 0.24, 0.20], [0.20, 0.42, 0.62], [0.85, 0.80, 0.30], [0.30, 0.50, 0.34]]) });
            else if (q < 0.755) L.cart.push({ x: px, z: pz, y: 0, ry: ry + R(-0.6, 0.6), wt, col: pick([[0.80, 0.24, 0.20], [0.22, 0.45, 0.70], [0.85, 0.78, 0.30], [0.30, 0.52, 0.34]]) });
            else if (q < 0.775) L.stall.push({ x: px, z: pz, y: 0, ry, wt, col: pick([[0.80, 0.24, 0.20], [0.22, 0.45, 0.70], [0.85, 0.78, 0.30], [0.30, 0.52, 0.34]]) });
            else if (q < 0.795) cafeAt(px, pz, ry, 0, wt, nx, nz);
            else if (q < 0.815) L.umb.push({ x: px, z: pz, y: 0, ry: rnd() * 6.28, wt, col: pick([[0.85, 0.25, 0.20], [0.20, 0.45, 0.70], [0.90, 0.80, 0.35], [0.30, 0.55, 0.35]]) });
            else if (q < 0.83) L.pot.push({ x: px, z: pz, y: 0, ry: rnd() * 6.28, wt, s: R(0.8, 1.25) });
          }
        }
        acc -= len;
      }
    }
  }

  /* --- shopfronts on real building faces ---------------------------------- */
  const signGeo = new Geo();
  const laundGeo = new Geo();
  const hasAtlas = typeof document !== 'undefined';
  if (hasAtlas) { atlas = makeAtlas(); vcells = atlas.vcells; }
  const signCells = atlas ? atlas.cells : [];

  function addSign(x, y, z, nx, nz, w, h, cell) {
    const rx = nz, rz = -nx;
    const a = [x - rx * w / 2, y, z - rz * w / 2];
    const b = [x + rx * w / 2, y, z + rz * w / 2];
    const c = [x + rx * w / 2, y + h, z + rz * w / 2];
    const d = [x - rx * w / 2, y + h, z - rz * w / 2];
    signGeo.quad(a, b, c, d, [nx, 0, nz], [1, 1, 1],
      [cell[0], cell[1], cell[2], cell[1], cell[2], cell[3], cell[0], cell[3]]);
  }
  function addVerticalSign(x, y, z, nx, nz, w, h, cell) {
    const rx = nz, rz = -nx;
    const a = [x - rx * w / 2, y, z - rz * w / 2];
    const b = [x + rx * w / 2, y, z + rz * w / 2];
    const c = [x + rx * w / 2, y + h, z + rz * w / 2];
    const d = [x - rx * w / 2, y + h, z - rz * w / 2];
    signGeo.quad(a, b, c, d, [nx, 0, nz], [1, 1, 1],
      [cell[0], cell[1], cell[2], cell[1], cell[2], cell[3], cell[0], cell[3]]);
  }

  for (let bi = 0; bi < BB.length; bi++) {
    const b = BB[bi];
    const cx0 = (b[0] + b[2]) / 2, cz0 = (b[1] + b[3]) / 2, hgt = b[4];
    const d0 = Math.hypot(cx0 - SP.x, cz0 - SP.z);
    if (d0 > 1300 || hgt < 3.2) continue;
    const pts = W.buildings[bi].pts, np = pts.length / 2;
    let signed = 0;
    for (let i = 0; i < np; i++) {
      const j = (i + 1) % np;
      const x1 = pts[i * 2], z1 = pts[i * 2 + 1], x2 = pts[j * 2], z2 = pts[j * 2 + 1];
      const dx = x2 - x1, dz = z2 - z1, len = Math.hypot(dx, dz);
      if (len < 2.5) continue;
      let nx = dz / len, nz = -dx / len;
      if (nx * (x1 - cx0) + nz * (z1 - cz0) < 0) { nx = -nx; nz = -nz; }
      const ux = dx / len, uz = dz / len;
      const ry = Math.atan2(nx, nz);
      const wt = wOf(6, d0);
      const steps = Math.max(1, Math.round(len / 3.4));
      for (let s = 0; s < steps; s++) {
        const t = (s + 0.5) / steps;
        const ex = x1 + dx * t, ez = z1 + dz * t;
        const probeX = ex + nx * 3, probeZ = ez + nz * 3;
        if (!nearCells.has(nkey(probeX, probeZ)) && !nearCells.has(nkey(probeX + nx * 6, probeZ + nz * 6))) continue;
        if (isWater(probeX, probeZ)) continue;
        const q = rnd();
        if (q < 0.5 && signCells.length) {
          const c1 = signCells[(rnd() * signCells.length) | 0];
          const sw = Math.min(3.0, Math.max(1.4, len / steps - 0.4));
          addSign(ex + nx * 0.08, Math.min(3.35, hgt - 1.15), ez + nz * 0.08, nx, nz, sw, 0.95, c1);
          signed++;
        }
        if (q > 0.44 && q < 0.62) L.awn.push({ x: ex + nx * 0.05, z: ez + nz * 0.05, y: 0, ry, wt, sx: Math.min(2.6, len / steps), col: pick([[0.72, 0.20, 0.18], [0.20, 0.38, 0.60], [0.80, 0.68, 0.28], [0.28, 0.46, 0.30], [0.62, 0.60, 0.56]]) });
        if (q > 0.70 && q < 0.80 && hgt > 4.4) L.dish.push({ x: ex + nx * 0.28, z: ez + nz * 0.28, y: R(3.9, Math.min(hgt - 1.0, 8.5)), ry: ry + R(-0.3, 0.3), wt, s: R(0.85, 1.15) });
        if (q > 0.84 && q < 0.90 && hgt > 7) {
          const ly = R(5.0, Math.min(hgt - 0.8, 11));
          const lw = Math.min(3.2, len / steps);
          const lx1 = ex - ux * lw / 2, lz1 = ez - uz * lw / 2;
          const ncl = 2 + ((rnd() * 3) | 0);
          for (let c2 = 0; c2 < ncl; c2++) {
            const tt = (c2 + 0.5) / ncl;
            const gx = lx1 + ux * lw * tt + nx * 0.22, gz = lz1 + uz * lw * tt + nz * 0.22;
            const wcol = pick([[0.92, 0.92, 0.90], [0.70, 0.24, 0.24], [0.24, 0.36, 0.66], [0.90, 0.78, 0.30], [0.36, 0.60, 0.40], [0.85, 0.55, 0.70]]);
            const gw = lw / ncl * 0.72, gh = R(0.45, 0.85);
            const rx = nz, rz = -nx;
            laundGeo.quad(
              [gx - rx * gw / 2, ly - gh, gz - rz * gw / 2], [gx + rx * gw / 2, ly - gh, gz + rz * gw / 2],
              [gx + rx * gw / 2, ly, gz + rz * gw / 2], [gx - rx * gw / 2, ly, gz - rz * gw / 2],
              [nx, 0, nz], wcol);
          }
          laundGeo.quad([lx1, ly + 0.01, lz1], [lx1 + ux * lw, ly + 0.01, lz1 + uz * lw],
            [lx1 + ux * lw, ly - 0.015, lz1 + uz * lw], [lx1, ly - 0.015, lz1], [nx, 0, nz], [0.25, 0.25, 0.25]);
        }
        if (q > 0.93 && q < 0.965 && vcells.length) {
          addVerticalSign(ex + nx * 0.55, Math.min(4.6, hgt - 1.6), ez + nz * 0.55, nx, nz, 0.75, 1.5,
            vcells[(rnd() * vcells.length) | 0]);
        }
      }
    }
  }

  /* --- traffic lights at junctions (shared way vertices) ------------------ */
  {
    const buckets = new Map();
    for (const r of W.roads) {
      if (r.cls > 5) continue;
      const p = r.pts, n = p.length / 2;
      for (let i = 0; i < n; i += Math.max(1, (n / 3) | 0)) {
        const k = Math.round(p[i * 2] / 9) * 100003 + Math.round(p[i * 2 + 1] / 9);
        let a = buckets.get(k); if (!a) { a = new Set(); buckets.set(k, a); }
        a.add(r);
      }
    }
    for (const [k, set] of buckets) {
      if (set.size < 2) continue;
      const x = Math.round(k / 100003) * 9, z = (k % 100003) * 9;
      const d0 = Math.hypot(x - SP.x, z - SP.z);
      if (d0 > 1600 || isWater(x, z) || inBld(x, z, 0.4)) continue;
      if (rnd() > 0.85 / (1 + d0 / 700)) continue;
      L.light.push({ x, z, y: 0, ry: rnd() * 6.28, wt: 1 / (1 + d0 / 700) });
      addCollide(x, z, 0.3);
    }
  }

  /* ------------------------------------------------------------------ build */
  for (const k in L) if (CAPPED[k] && L[k].length > CAPPED[k]) {
    L[k].sort((a, b) => b.wt - a.wt);
    L[k].length = CAPPED[k];
  }
  L.cafe.sort((a, b) => b.wt - a.wt);
  if (L.cafe.length > 70) L.cafe.length = 70;
  for (const c of L.cafe) {
    const n = 1 + ((rnd() * 2) | 0);
    for (let i = 0; i < n; i++) {
      const ox = (rnd() - 0.5) * 1.4, oz = (rnd() - 0.5) * 1.4;
      L.table.push({ x: c.x + ox, z: c.z + oz, y: 0, ry: rnd() * 6.28, wt: 1 });
      for (let k = 0; k < 2; k++) {
        const a = k / 2 * 6.28 + rnd();
        L.chair.push({
          x: c.x + ox + Math.cos(a) * 0.62, z: c.z + oz + Math.sin(a) * 0.62, y: 0,
          ry: Math.atan2(-Math.cos(a), -Math.sin(a)), wt: 1,
          col: pick([[0.85, 0.85, 0.83], [0.80, 0.30, 0.24], [0.25, 0.42, 0.62], [0.30, 0.55, 0.32]])
        });
      }
    }
  }

  L.table.sort((a, b) => b.wt - a.wt); if (L.table.length > 420) L.table.length = 420;
  L.chair.sort((a, b) => b.wt - a.wt); if (L.chair.length > 1200) L.chair.length = 1200;
  const group = new THREE.Group();
  group.name = 'clutter';
  const matL = new THREE.MeshLambertMaterial({ vertexColors: true });
  const matDS = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const matSign = atlas ? new THREE.MeshBasicMaterial({ map: atlas.tex, transparent: false }) : null;
  const matAwn = new THREE.MeshLambertMaterial({ map: awningTex(), vertexColors: true, side: THREE.DoubleSide });
  const matLens = new THREE.MeshBasicMaterial({ vertexColors: true });
  const matWire = new THREE.LineBasicMaterial({ color: 0x14161a, transparent: true, opacity: 0.9 });

  const _o = new THREE.Object3D(), _c = new THREE.Color();
  function inst(geo, list, mat, dyn) {
    if (!geo || !list || !list.length) return null;
    const m = new THREE.InstancedMesh(geo, mat || matL, list.length);
    if (dyn) m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      _o.position.set(it.x, it.y || 0, it.z);
      _o.rotation.set(0, it.ry || 0, 0);
      const s = it.s || 1;
      _o.scale.set(it.sx || s, s, s);
      _o.updateMatrix();
      m.setMatrixAt(i, _o.matrix);
      if (it.col) { _c.setRGB(it.col[0], it.col[1], it.col[2]); m.setColorAt(i, _c); }
    }
    m.matrixAutoUpdate = false;
    group.add(m);
    return m;
  }

  const mesh = {};
  mesh.palm = inst(gPalm(), L.palm, matL);
  mesh.pole = inst(gPole(), L.pole, matL);
  mesh.bin = inst(gBin(), L.bin, matL);
  mesh.bollard = inst(gBollard(), L.bollard, matL);
  mesh.kiosk = inst(gKiosk(), L.kiosk, matL);
  mesh.cart = inst(gCart(), L.cart, matL);
  mesh.umb = inst(gUmbrella(), L.umb, matL);
  mesh.stall = inst(gStall(), L.stall, matL);
  mesh.dish = inst(gDish(), L.dish, matL);
  mesh.pot = inst(gPot(), L.pot, matL);
  mesh.bench = inst(gBench(), L.bench, matL);
  mesh.bike = inst(gBike(), L.bike, matL);
  mesh.table = inst(gTable(), L.table, matL);
  mesh.chair = inst(gChair(), L.chair, matL);
  mesh.awn = inst(gAwning(), L.awn, matAwn);
  mesh.ac = inst(gAc(), L.ac, matL);
  mesh.light = inst(gLight(), L.light, matL);
  inst(gLenses(), L.light, matLens);
  const catMesh = inst(gCat(), L.cat, matL, true);

  const sg = signGeo.build();
  if (sg && matSign) {
    const sm = new THREE.Mesh(sg, matSign);
    sm.matrixAutoUpdate = false;
    group.add(sm);
  }
  const lg = laundGeo.build();
  if (lg) { const lm = new THREE.Mesh(lg, matDS); lm.matrixAutoUpdate = false; group.add(lm); }
  if (wireV.length) {
    const wg = new THREE.BufferGeometry();
    wg.setAttribute('position', new THREE.Float32BufferAttribute(wireV, 3));
    const wm = new THREE.LineSegments(wg, matWire);
    wm.frustumCulled = false;
    group.add(wm);
  }
  scene.add(group);

  /* ------------------------------------------------------------- small life */
  const cats = L.cat.map((c) => ({ x: c.x, z: c.z, y: 0, ry: c.ry, t: rnd() * 3, tx: c.x, tz: c.z }));
  function update(dt, camera) {
    if (!catMesh || !cats.length || !camera) return;
    const cx = camera.position.x, cz = camera.position.z;
    let dirty = false;
    for (let i = 0; i < cats.length; i++) {
      const c = cats[i];
      const dx = c.x - cx, dz = c.z - cz;
      if (dx * dx + dz * dz > 8100) continue;
      c.t -= dt;
      if (c.t <= 0) {
        c.t = 1.6 + rnd() * 3.4;
        c.tx = c.x + (rnd() - 0.5) * 2.2;
        c.tz = c.z + (rnd() - 0.5) * 2.2;
      }
      const ex = c.tx - c.x, ez = c.tz - c.z, d = Math.hypot(ex, ez);
      if (d > 0.04) {
        const v = Math.min(d, dt * 0.55);
        c.x += ex / d * v; c.z += ez / d * v;
        c.ry = Math.atan2(ex, ez);
        _o.position.set(c.x, 0, c.z); _o.rotation.set(0, c.ry, 0); _o.scale.set(1, 1, 1);
        _o.updateMatrix();
        catMesh.setMatrixAt(i, _o.matrix);
        dirty = true;
      }
    }
    if (dirty) catMesh.instanceMatrix.needsUpdate = true;
  }

  const stats = { objects: 0, tris: 0, meshes: group.children.length };
  for (const k in L) stats.objects += L[k].length;
  group.traverse((o) => {
    if (o.isInstancedMesh) stats.tris += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3 * o.count;
    else if (o.isMesh) stats.tris += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3;
  });
  stats.wires = wireV.length / 6;
  return { group, update, collide, stats };
}
