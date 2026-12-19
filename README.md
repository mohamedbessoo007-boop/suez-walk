# السويس — امشي في الشوارع / Suez Walk

A first-person walking simulation of central Suez, built from real OpenStreetMap data.
Open it in a browser and walk the streets: the Corniche and canal waterfront, شارع الجيش,
ميدان الأربعين, the port area, and the main axes.

**Live:** https://suez-walk.pages.dev

## Controls

- **Desktop:** click the canvas to capture the mouse. `WASD` or arrows to walk, mouse to look, `Shift` to run.
- **Phone:** joystick bottom-left to walk, drag anywhere else to look.
- The sun/moon button switches day and night.

## What is real and what is not

Every street, building footprint and label comes from OpenStreetMap, extracted once with the
Overpass API and baked into a static binary. The app never calls Overpass at runtime.

- 8,117 road segments with their OSM names, drawn with width by road class
- 1,094 building footprints, extruded to their tagged `height` / `building:levels` where present,
  otherwise a default by building type with deterministic variation
- 116 labels: named places, mosques, the museum, and every named main street
- water from the OSM coastline: the canal and the harbour basin

OpenStreetMap coverage of buildings in Suez is sparse, so the city is a faithful street grid with
buildings where people have mapped them, not a wall-to-wall reconstruction.

Data © OpenStreetMap contributors, ODbL.

## Build

```bash
npm install
node tools/build-data.py      # needs raw Overpass JSON in /tmp/osm (see the script header)
npx esbuild src/main.js --bundle --minify --format=iife --target=es2020 --outfile=app.js
```

The repo root is the deployable site: `index.html`, `style.css`, `app.js`, `data/world.bin(.gz)`, `data/labels.json`.

`tools/build-data.py` bakes the OSM extract into the compact binary the app reads, including the
water mask, the urban-density field used for the ground texture, and the spawn point.

## Layout

```
src/main.js       scene, sky, lighting, controls, cars, labels, loop
src/world.js      data parsing, geometry building, collision
tools/build-data.py   OSM -> world.bin
index.html/style.css/app.js/data/   the static site (repo root)
```
