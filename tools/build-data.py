#!/usr/bin/env python3
"""Bake OpenStreetMap extracts of Suez into a compact binary the app reads at load.

Inputs (raw Overpass JSON):  /tmp/osm/rd.json, bld.json, wat.json, lm2.json, geish.json
Outputs:                     public/data/world.bin, public/data/labels.json
"""
import json, math, os, struct, sys, collections

SRC = "/tmp/osm"
OUT = os.path.join(os.path.dirname(__file__), "..", "public", "data")
os.makedirs(OUT, exist_ok=True)

LAT0, LON0 = 29.9700, 32.5350
MLAT = 110950.0                      # metres per degree latitude at Suez
MLON = 111320.0 * math.cos(math.radians(LAT0))
X0, X1 = -5600.0, 6600.0             # local metres covered by the sim
Z0, Z1 = -5100.0, 5200.0
MASK_CELL = 10.0                     # ground mask resolution

def to_local(lat, lon):
    return ((lon - LON0) * MLON, -(lat - LAT0) * MLAT)   # +x east, +z south

def load(name):
    with open(os.path.join(SRC, name)) as f:
        return json.load(f)["elements"]

roads_raw = load("rd.json")
blds_raw = load("bld.json")
wat_raw = load("wat.json")
lm_raw = load("lm2.json")

# ---------------------------------------------------------------- geometry
def ring(geom):
    pts = [to_local(p["lat"], p["lon"]) for p in geom]
    if len(pts) > 2 and abs(pts[0][0] - pts[-1][0]) < .01 and abs(pts[0][1] - pts[-1][1]) < .01:
        pts = pts[:-1]
    return pts

def ring_pts(e):
    pts = [to_local(p["lat"], p["lon"]) for p in e.get("geometry", [])]
    if len(pts) > 2 and abs(pts[0][0] - pts[-1][0]) < .01 and abs(pts[0][1] - pts[-1][1]) < .01:
        pts = pts[:-1]
    return pts

def area2(pts):
    a = 0.0
    for i in range(len(pts)):
        x1, z1 = pts[i]; x2, z2 = pts[(i + 1) % len(pts)]
        a += x1 * z2 - x2 * z1
    return a * 0.5

# ---------------------------------------------------------------- heights
def building_height(tags, cx, cz):
    if "height" in tags:
        try:
            h = float(str(tags["height"]).lower().replace("m", "").strip())
            if 2 <= h <= 300:
                return h, 1
        except ValueError:
            pass
    if "building:levels" in tags:
        try:
            lv = float(str(tags["building:levels"]).strip())
            if 0 < lv <= 90:
                return max(3.0, lv * 3.2), 1
        except ValueError:
            pass
    b = tags.get("building", "yes")
    base = {"mosque": 16.0, "church": 16.0, "hotel": 24.0, "apartments": 18.0,
            "house": 7.5, "detached": 8.0, "school": 12.0, "hospital": 20.0,
            "industrial": 9.0, "warehouse": 9.0, "commercial": 16.0,
            "retail": 10.0, "stadium": 14.0, "grandstand": 10.0,
            "garage": 3.5, "garages": 3.5, "shed": 4.0, "hut": 3.0,
            "yes": 11.0}.get(b, 11.0)
    # deterministic variation so a street of untagged blocks is not uniform
    hsh = math.sin(cx * 12.9898 + cz * 78.233) * 43758.5453
    jitter = (hsh - math.floor(hsh)) - 0.5
    return max(3.0, base * (1.0 + jitter * 0.35)), 0

# ---------------------------------------------------------------- buildings
buildings = []
for e in blds_raw:
    t = e.get("tags", {})
    if t.get("building") in ("roof", "no") or "geometry" not in e:
        continue
    pts = ring(e["geometry"])
    if len(pts) < 3:
        continue
    a = abs(area2(pts))
    if a < 12 or a > 120000:
        continue
    cx = sum(p[0] for p in pts) / len(pts)
    cz = sum(p[1] for p in pts) / len(pts)
    if not (X0 - 200 < cx < X1 + 200 and Z0 - 200 < cz < Z1 + 200):
        continue
    h, explicit = building_height(t, cx, cz)
    kind = 1 if t.get("building") == "mosque" or t.get("amenity") == "place_of_worship" else 0
    buildings.append({"pts": pts, "h": h, "explicit": explicit, "kind": kind,
                      "name": t.get("name") or t.get("name:ar") or ""})

# ---------------------------------------------------------------- roads
CLASSES = {"motorway": 1, "trunk": 2, "primary": 3, "secondary": 4, "tertiary": 5,
           "residential": 6, "unclassified": 6, "living_street": 7, "service": 8,
           "pedestrian": 9, "footway": 10, "track": 11}
WIDTHS = {1: 15.0, 2: 15.0, 3: 12.0, 4: 10.0, 5: 9.0, 6: 7.0, 7: 6.0, 8: 4.5, 9: 6.0, 10: 2.2, 11: 3.0}
MAJOR = {1, 2, 3, 4, 5}

roads = []
for e in roads_raw:
    t = e.get("tags", {})
    cls = CLASSES.get(t.get("highway"))
    if cls is None or "geometry" not in e:
        continue
    pts = [to_local(p["lat"], p["lon"]) for p in e["geometry"]]
    if len(pts) < 2:
        continue
    if max(abs(p[0]) for p in pts) > 7000 or max(abs(p[1]) for p in pts) > 6000:
        continue
    w = WIDTHS[cls]
    if "width" in t:
        try:
            v = float(str(t["width"]).replace("m", "").strip())
            if 1.5 <= v <= 40:
                w = v
        except ValueError:
            pass
    elif "lanes" in t:
        try:
            w = max(w, float(t["lanes"]) * 3.4 + 1.0)
        except ValueError:
            pass
    roads.append({"pts": pts, "cls": cls, "w": w, "name": t.get("name") or "",
                  "bridge": 1 if t.get("bridge") else 0})

# ---------------------------------------------------------------- water mask
GX = int(round((X1 - X0) / MASK_CELL))
GZ = int(round((Z1 - Z0) / MASK_CELL))

def clip_poly_to_box(pts, x0, x1, z0, z1):
    """Keep the part of a polyline inside the box, adding boundary crossings."""
    out = []
    for i in range(len(pts) - 1):
        (ax, az), (bx, bz) = pts[i], pts[i + 1]
        ain = x0 <= ax <= x1 and z0 <= az <= z1
        bin_ = x0 <= bx <= x1 and z0 <= bz <= z1
        if ain:
            out.append((ax, az))
        if ain != bin_:
            # walk the segment and find where it crosses the boundary
            lo, hi = 0.0, 1.0
            for _ in range(30):
                mid = (lo + hi) / 2
                mx, mz = ax + (bx - ax) * mid, az + (bz - az) * mid
                if (x0 <= mx <= x1 and z0 <= mz <= z1) == ain:
                    lo = mid
                else:
                    hi = mid
            mx, mz = ax + (bx - ax) * hi, az + (bz - az) * hi
            out.append((min(x1, max(x0, mx)), min(z1, max(z0, mz))))
    if pts and x0 <= pts[-1][0] <= x1 and z0 <= pts[-1][1] <= z1:
        out.append(pts[-1])
    # de-duplicate consecutive points
    ded = []
    for p in out:
        if not ded or abs(p[0] - ded[-1][0]) > .01 or abs(p[1] - ded[-1][1]) > .01:
            ded.append(p)
    return ded

coast = []
for e in wat_raw:
    t = e.get("tags", {})
    if t.get("natural") == "coastline" and "geometry" in e and len(e["geometry"]) > 100:
        coast.append([to_local(p["lat"], p["lon"]) for p in e["geometry"]])

# the west bank of the gulf/canal and the east bank: the west one has the smaller
# longitude where both run north of the city
def north_lon(g):
    xs = [p[0] for p in g if p[1] < -3300]
    return sum(xs) / len(xs) if xs else 1e9
coast.sort(key=north_lon)
west = clip_poly_to_box(coast[0], X0, X1, Z0, Z1)
east = clip_poly_to_box(coast[1], X0, X1, Z0, Z1)
if west and west[0][1] < west[-1][1]:
    west.reverse()                       # south -> north
if east and east[0][1] > east[-1][1]:
    east.reverse()                       # north -> south
print(f"shore west={len(west)} east={len(east)}  westZ={west[0][1]:.0f}->{west[-1][1]:.0f} eastZ={east[0][1]:.0f}->{east[-1][1]:.0f}")
ring = west + east
if ring:
    ring.append(west[0])

water_polys = [ring]
for e in wat_raw:
    t = e.get("tags", {})
    if t.get("natural") == "water" and "geometry" in e:
        pts = ring_of(e["geometry"]) if False else ring_pts(e)
        if pts and len(pts) >= 3:
            water_polys.append(pts)

def raster_poly_into(pts, buf, val):
    """Scanline fill of a closed polygon into a grid buffer."""
    if len(pts) < 3:
        return
    zs = [p[1] for p in pts]
    j0 = max(0, int((min(zs) - Z0) / MASK_CELL)); j1 = min(GZ - 1, int((max(zs) - Z0) / MASK_CELL))
    n = len(pts)
    for j in range(j0, j1 + 1):
        z = Z0 + (j + .5) * MASK_CELL
        xs = []
        k = n - 1
        for m in range(n):
            xm, zm = pts[m]; xk, zk = pts[k]
            if (zm > z) != (zk > z):
                xs.append((xk - xm) * (z - zm) / (zk - zm) + xm)
            k = m
        xs.sort()
        for a in range(0, len(xs) - 1, 2):
            i0 = max(0, int(math.ceil((xs[a] - X0) / MASK_CELL - 0.5)))
            i1 = min(GX - 1, int(math.floor((xs[a + 1] - X0) / MASK_CELL - 0.5)))
            for i in range(i0, i1 + 1):
                buf[j * GX + i] = val

grid = bytearray(GX * GZ)          # 1 = water
for p in water_polys:
    raster_poly_into(p, grid, 1)

# landuse tint: 1 = park/green, 2 = industrial/rail, 3 = cemetery
LU = {"park": 1, "garden": 1, "grass": 1, "pitch": 1, "forest": 1,
      "industrial": 2, "railway": 2, "cemetery": 3}
landuse = bytearray(GX * GZ)
for e in wat_raw:
    t = e.get("tags", {})
    k = LU.get(t.get("leisure")) or LU.get(t.get("landuse"))
    if k and "geometry" in e:
        pts = ring_pts(e)
        if pts:
            raster_poly_into(pts, landuse, k)

# ---------------------------------------------------------------- labels
labels = []
for e in lm_raw:
    t = e.get("tags", {})
    name = t.get("name:ar") or t.get("name") or t.get("name:en")
    if not name:
        continue
    if "center" in e:
        x, z = to_local(e["center"]["lat"], e["center"]["lon"])
    elif "lat" in e:
        x, z = to_local(e["lat"], e["lon"])
    else:
        continue
    if not (X0 < x < X1 and Z0 < z < Z1):
        continue
    kind = (t.get("tourism") or t.get("historic") or t.get("amenity") or
            t.get("leisure") or t.get("place") or t.get("landuse") or "poi")
    labels.append({"n": name, "x": round(x, 1), "z": round(z, 1), "k": kind,
                   "e": t.get("name:en") or ""})

# major street name plates: one label per named major road group
groups = collections.defaultdict(list)
for r in roads:
    if r["name"] and r["cls"] in MAJOR:
        groups[r["name"]].append(r)
for name, rs in groups.items():
    longest = max(rs, key=lambda r: len(r["pts"]))
    mid = longest["pts"][len(longest["pts"]) // 2]
    if len(longest["pts"]) < 4:
        continue
    labels.append({"n": name, "x": round(mid[0], 1), "z": round(mid[1], 1), "k": "street", "e": ""})

# ---------------------------------------------------------------- write binary
buf = bytearray()
buf += b"SZW1"
buf += struct.pack("<iiii", int(X0), int(X1), int(Z0), int(Z1))
buf += struct.pack("<ff", MASK_CELL, 0.0)
buf += struct.pack("<ii", GX, GZ)
# mask bit-packed: 1 bit per cell
packed = bytearray((GX * GZ + 7) // 8)
for idx in range(GX * GZ):
    if grid[idx]:
        packed[idx >> 3] |= (1 << (idx & 7))
buf += struct.pack("<i", len(packed)) + packed
# landuse bit-packed: 2 bits per cell
lpacked = bytearray((GX * GZ + 3) // 4)
for idx in range(GX * GZ):
    v = landuse[idx]
    if v:
        lpacked[idx >> 2] |= (v << ((idx & 3) * 2))
buf += struct.pack("<i", len(lpacked)) + lpacked

buf += struct.pack("<i", len(buildings))
for b in buildings:
    pts = b["pts"]
    buf += struct.pack("<HBB", len(pts), int(min(255, round(b["h"] / 0.5))), (b["explicit"] & 1) | (b["kind"] << 1))
    for (x, z) in pts:
        buf += struct.pack("<hh", int(round(x / 0.25)), int(round(z / 0.25)))

names = []
nidx = {}
for r in roads:
    nm = r["name"]
    if nm and nm not in nidx:
        nidx[nm] = len(names) + 1
        names.append(nm)
buf += struct.pack("<i", len(roads))
for r in roads:
    pts = r["pts"]
    buf += struct.pack("<HBBH", len(pts), r["cls"], int(min(255, round(r["w"] / 0.5))) | (r["bridge"] << 7), nidx.get(r["name"], 0))
    for (x, z) in pts:
        buf += struct.pack("<hh", int(round(x)), int(round(z)))
buf += struct.pack("<i", len(names))
for nm in names:
    nb_ = nm.encode("utf8")
    buf += struct.pack("<H", len(nb_)) + nb_

import math as _m
# start the walk on a real street at ميدان الأربعين, clear of any building
tx, tz = to_local(29.97473, 32.54839)
bboxes = []
for b in buildings:
    xs = [q[0] for q in b["pts"]]; zs = [q[1] for q in b["pts"]]
    bboxes.append((min(xs), min(zs), max(xs), max(zs)))

def inside_building(x, z, pad=1.6):
    for (x0, z0, x1, z1) in bboxes:
        if x0 - pad < x < x1 + pad and z0 - pad < z < z1 + pad:
            return True
    return False

cands = []
for r in roads:
    if r["cls"] > 6:
        continue
    for i in range(len(r["pts"]) - 1):
        x, z = r["pts"][i]
        d = _m.hypot(x - tx, z - tz)
        if d < 260:
            cands.append((d, x, z, i, r))
cands.sort(key=lambda c: c[0])
spawn = None
for d, x, z, i, r in cands:
    if inside_building(x, z):
        continue
    nx, nz = r["pts"][i + 1]
    hdg = _m.atan2(nx - x, -(nz - z))
    spawn = {"x": round(x, 1), "z": round(z, 1), "h": round(hdg, 3),
             "road": r["name"], "d": round(d, 1), "cls": r["cls"]}
    break
if spawn is None:
    spawn = {"x": 0.0, "z": 0.0, "h": 0.0, "road": "", "d": 0, "cls": 6}
print("spawn", spawn)

out = os.path.join(OUT, "world.bin")
with open(out, "wb") as f:
    f.write(buf)
with open(os.path.join(OUT, "labels.json"), "w") as f:
    json.dump({"labels": labels, "spawn": spawn}, f, ensure_ascii=False, separators=(",", ":"))

import gzip
with open(out, "rb") as f:
    raw = f.read()
with gzip.open(out + ".gz", "wb", compresslevel=9) as f:
    f.write(raw)
print(f"world.bin.gz {os.path.getsize(out+'.gz')/1024:.0f} KB")
water_cells = sum(1 for v in grid if v)
print(f"world.bin {len(buf)/1024:.0f} KB  buildings={len(buildings)} roads={len(roads)} labels={len(labels)}")
print(f"grid {GX}x{GZ} water={water_cells} ({water_cells/(GX*GZ)*100:.1f}%)")
print("explicit heights:", sum(1 for b in buildings if b["explicit"]))
print("named roads:", sum(1 for r in roads if r["name"]))
