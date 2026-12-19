#!/usr/bin/env python3
"""Download Esri World Imagery for the Suez bbox and bake one ground texture.

Imagery: Esri World Imagery (source: Esri, Maxar, Earthstar Geographics, and the
GIS User Community). Free to use with attribution; no API key. Attribution is
carried in the app UI and the README.

Output: data/ground.webp (exact crop of the world bbox, WebP) + data/ground.jpg fallback.
"""
import io, math, os, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor
from PIL import Image, ImageFilter

Z = 16
LAT0, LAT1 = 30.010, 29.925          # north, south
LON0, LON1 = 32.480, 32.600          # west, east
OUT = os.path.join(os.path.dirname(__file__), "..", "data")
CACHE = "/tmp/esri"
os.makedirs(OUT, exist_ok=True)
os.makedirs(CACHE, exist_ok=True)

def deg2tile(lat, lon, z):
    n = 2 ** z
    x = (lon + 180.0) / 360.0 * n
    r = math.radians(lat)
    y = (1.0 - math.log(math.tan(r) + 1 / math.cos(r)) / math.pi) / 2.0 * n
    return x, y

x0f, y0f = deg2tile(LAT0, LON0, Z)
x1f, y1f = deg2tile(LAT1, LON1, Z)
tx0, ty0 = int(math.floor(x0f)), int(math.floor(y0f))
tx1, ty1 = int(math.floor(x1f)), int(math.floor(y1f))
print(f"tiles x {tx0}..{tx1} ({tx1-tx0+1})  y {ty0}..{ty1} ({ty1-ty0+1})")

URL = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"

def fetch(t):
    tx, ty = t
    path = os.path.join(CACHE, f"{Z}_{ty}_{tx}.jpg")
    if os.path.exists(path) and os.path.getsize(path) > 1200:
        return path
    for attempt in range(3):
        try:
            req = urllib.request.Request(URL.format(z=Z, y=ty, x=tx),
                                         headers={"User-Agent": "suez-walk/1.0 (static map bake)"})
            with urllib.request.urlopen(req, timeout=30) as r:
                data = r.read()
            if len(data) > 1200:
                with open(path, "wb") as f:
                    f.write(data)
                return path
        except Exception:
            pass
    return None

jobs = [(tx, ty) for ty in range(ty0, ty1 + 1) for tx in range(tx0, tx1 + 1)]
ok = 0
paths = {}
with ThreadPoolExecutor(max_workers=12) as ex:
    for t, p in zip(jobs, ex.map(fetch, jobs)):
        if p:
            paths[t] = p
            ok += 1
print(f"downloaded {ok}/{len(jobs)} tiles")

W = (tx1 - tx0 + 1) * 256
H = (ty1 - ty0 + 1) * 256
mos = Image.new("RGB", (W, H), (176, 166, 146))
for (tx, ty), p in paths.items():
    try:
        im = Image.open(p).convert("RGB")
    except Exception:
        continue
    mos.paste(im, ((tx - tx0) * 256, (ty - ty0) * 256))

crop = ((x0f - tx0) * 256, (y0f - ty0) * 256, (x1f - tx0) * 256, (y1f - ty0) * 256)
print("crop", [round(c) for c in crop], "mosaic", mos.size)
img = mos.crop(tuple(int(round(c)) for c in crop))
print("cropped", img.size, f"{img.size[0]/12.2:.2f} px/m-ish")

# 2x2 quadrants: each loads on demand, so the first paint needs one texture only
QW = 1536
out = []
w, h = img.size
for qy in range(2):
    for qx in range(2):
        box = (qx * w // 2, qy * h // 2, (qx + 1) * w // 2, (qy + 1) * h // 2)
        part = img.crop(box)
        ph = int(round(QW * part.size[1] / part.size[0]))
        part = part.resize((QW, ph), Image.LANCZOS)
        part = part.filter(ImageFilter.UnsharpMask(radius=1.6, percent=55, threshold=3))
        path = os.path.join(OUT, f"ground_{qy*2+qx}.webp")
        part.save(path, "WEBP", quality=75, method=6)
        out.append((path, os.path.getsize(path), part.size))
for path, size, dim in out:
    print(f"{os.path.basename(path)} {size/1024:.0f} KB {dim}")
print("total", sum(o[1] for o in out) / 1024, "KB")
