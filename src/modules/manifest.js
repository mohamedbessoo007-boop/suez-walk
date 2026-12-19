// Specialist modules. Each exports build(scene, world, THREE, opts) and
// returns { group, update(dt, camera) }, optionally setNight(v).
import * as light from './light.js';
import * as buildings from './buildings.js';

export const MODULES = [
  { name: 'light', build: light.build },
  { name: 'buildings', build: buildings.build }
];

export const HAS = (n) => MODULES.some((m) => m.name === n);
