/**
 * The ground as laid by hand in dev mode, made whole by scripts/paving.mjs (public/data/paving.json): the parking
 * lots, downtown's paving from the sidewalks to the buildings, and the grass, brick and plazas painted, for downtown
 * ('core') and each tile ('i,j') with any:
 *
 *   { ground: { material: [polygon, …], … }, over: { material: [polygon, …], … } }   (a polygon: [outline, hole, …], rings of [x, z])
 *
 * `ground` lies on the ground under the streets: the lots just under the sidewalks, the paving just over them and over
 * the map's lots, the grass over that. `over` is what of the paving runs over a street: the corners of asphalt a
 * junction leaves sticking out past its curbs, paved over as the lot or the sidewalk round them.
 */

/** How each material is laid: [lift, tile (meters a repeat), color]. (A lot well under the sidewalks, at 0.16, not
 * showing through them where the ground slopes; over the map's lots, at 0.12.) */
const LAID = {
  'road:lot': [0.14, 2, [1, 1, 1]],
  'road:sidewalk': [0.165, 3, [1.0, 0.98, 0.94]],
  'road:concrete': [0.165, 3, [1, 1, 1]],
  'surface:concrete': [0.165, 3, [1, 1, 1]],
  'ground:pavers': [0.165, 1.6, [1, 1, 1]],
  'ground:plaza': [0.165, 3, [1, 1, 1]],
  'road:asphalt': [0.165, 2, [1, 1, 1]],
  'ground:lawn': [0.17, 1.5, [1, 1, 1]],
  'ground:turf': [0.17, 1.5, [1, 1, 1]],
  'ground:riverbed': [0.17, 1.5, [1, 1, 1]],
  'surface:dirt': [0.17, 2, [1, 1, 1]],
};
/** Over the streets: their highest, a brick junction, is 0.28; a lot under the paving beside it. */
const OVER = 0.315;

/** What of `paving` piece `key` lays, to drape: [material, rings, lift, tile, color] each. */
export function* pavingOf(paving, key) {
  const here = paving?.[key];
  if (!here) return;
  for (const [layer, lifted] of [['ground', false], ['over', true]]) for (const [material, polys] of Object.entries(here[layer] ?? {})) {
    const [lift, tile, color] = LAID[material] ?? [0.165, 3, [1, 1, 1]];
    for (const rings of polys) yield [material, rings, lifted ? OVER - (material === 'road:lot' ? 0.005 : 0) : lift, tile, color];
  }
}

/** The lots of `paving` piece `key` to drive on (drive.js), as outlines. */
export const pavingLots = (paving, key) => [...(paving?.[key]?.ground?.['road:lot'] ?? []), ...(paving?.[key]?.over?.['road:lot'] ?? [])].map((rings) => rings[0]);
