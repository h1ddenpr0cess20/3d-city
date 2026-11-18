/**
 * Edits made by hand in dev mode (src/devmode.js), kept in public/data/edits.json and built into the city each time it
 * is built (world.js): a patch of ground painted with one of the city's surfaces, and the landscape raised, lowered or
 * flattened. Positions are metres from the middle of downtown (x east, z south), as everywhere else.
 *
 *   { id, kind: 'paint', material, ring: [[x, z], …] }
 *   { id, kind: 'raise' | 'lower', x, z, r, amount }   (amount in metres, always positive)
 *   { id, kind: 'flatten', x, z, r }                    (to the average height within r)
 */
import { drape } from './ground.js';

/** What may be painted: the ground's own surfaces, as world.js and ground.js lay them. */
export const PAINTS = [
  { material: 'road:sidewalk', label: 'Sidewalk (stone)', tile: 3, color: [1.0, 0.98, 0.94] },
  { material: 'road:concrete', label: 'Concrete', tile: 3, color: [0.9, 0.9, 0.9] },
  { material: 'ground:lawn', label: 'Grass', tile: 1.5, color: [0.95, 1.0, 0.9] },
  { material: 'road:asphalt', label: 'Asphalt (street)', tile: 2, color: [1, 1, 1] },
  { material: 'road:lot', label: 'Parking lot', tile: 2, color: [1, 1, 1] },
  { material: 'ground:plaza', label: 'Plaza slabs', tile: 3, color: [1, 1, 1] },
  { material: 'ground:pavers', label: 'Brick pavers', tile: 1.6, color: [0.86, 0.66, 0.6] },
  { material: 'surface:dirt', label: 'Dirt', tile: 2, color: [0.9, 0.9, 0.9] },
];
const PAINT = Object.fromEntries(PAINTS.map((p) => [p.material, p]));

/**
 * How high a painted patch lies over the ground: over the lawns, plazas, car parks and pavements (0.16), under the
 * streets (0.19 and up). A later patch lies a little over an earlier one where they overlap.
 */
const LIFT = 0.165, STEP = 0.008, LAYERS = 3;

/** The landscape's edits, made to `terrain` before anything is laid on it. */
export function shapeGround(terrain, edits = []) {
  for (const e of edits) {
    if (e.kind === 'raise') terrain.mound(e.x, e.z, e.r, Math.abs(e.amount));
    else if (e.kind === 'lower') terrain.mound(e.x, e.z, e.r, -Math.abs(e.amount));
    else if (e.kind === 'flatten') terrain.level(e.x, e.z, e.r, Math.max(4, e.r * 0.5));
  }
}

/** Whether a ring's middle is within `box` ([x0, z0, x1, z1]) and not in `hole`: the patch this build lays. */
export function ownsRing(ring, box, hole = null) {
  const x = ring.reduce((s, p) => s + p[0], 0) / ring.length, z = ring.reduce((s, p) => s + p[1], 0) / ring.length;
  if (box && (x < box[0] || x > box[2] || z < box[1] || z > box[3])) return false;
  return !(hole && x > hole[0] && x < hole[2] && z > hole[1] && z < hole[3]);
}

/** One painted patch, into `builder`; `order`: its place among the patches (a later one lies over an earlier). */
export function paintPatch(builder, terrain, e, order = 0) {
  const p = PAINT[e.material];
  if (!p || !e.ring || e.ring.length < 3) return;
  drape(builder, terrain, e.material, [e.ring], { lift: LIFT + STEP * (order % LAYERS), tile: p.tile, color: p.color, most: 3, collide: true });
}

/** Every painted patch this build lays (those whose middle is in `box` and not in `hole`). */
export function paintGround(builder, terrain, edits = [], box = null, hole = null) {
  let order = 0;
  for (const e of edits) {
    if (e.kind !== 'paint') continue;
    if (ownsRing(e.ring, box, hole)) paintPatch(builder, terrain, e, order);
    order++;
  }
}
