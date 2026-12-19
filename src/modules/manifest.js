// Specialist modules. Each exports build(scene, world, THREE, opts) and
// returns { group, update(dt, camera) }, optionally setNight(v) and collide.
import * as ground from './ground.js';
import * as light from './light.js';
import * as buildings from './buildings.js';
import * as vehicles from './vehicles.js';
import * as clutter from './clutter.js';

export const MODULES = [
  { name: 'ground', build: ground.build },
  { name: 'light', build: light.build },
  { name: 'buildings', build: buildings.build },
  { name: 'vehicles', build: vehicles.build, opts: { traffic: 1, peds: 1 } },
  { name: 'clutter', build: clutter.build, opts: { density: 1 } }
];

export const HAS = (n) => MODULES.some((m) => m.name === n);
