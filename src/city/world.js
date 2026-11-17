import { Builder } from './builder.js';
import { footOf } from './buildings.js';
import { Designs } from './rt/buildings.js';
import { shopfronts, signs } from './storefronts.js';
import { MARKET, downtownMarket } from './market.js';
import { STATION, stationCanopy } from './transit.js';
import { dress, drape, groundRoads, lay, skirt, widthOf } from './ground.js';
import { Terrain } from './terrain.js';
import { areaOf, buildingIndex, inside, sampleLine, unit } from './geometry.js';
import { skywalks } from './bridges.js';
import { blockedBy, plant } from './trees.js';
import { lamps } from './furniture.js';
import { inHeritageHill } from './heritage.js';
import { ROSA_PARKS, STAGE_ID, VITESSE, fordGrave, inRosaParks, museumDomes, museumPorch, rosaParks, vitesse } from './landmarks.js';
import { SITES, acrisureAmphitheater, amwayStadium, inVenue, levelVenues, onVenue } from './venues.js';

/** What a patch of land-use is laid as: the engine's floor surface and a tint. */
const LAND = {
  park: ['ground:turf', [0.95, 1.0, 0.9]],
  grass: ['ground:turf', [0.9, 0.98, 0.85]],
  pitch: ['ground:turf', [0.8, 1.0, 0.75]],
  recreation_ground: ['ground:turf', [0.9, 1.0, 0.85]],
  dog_park: ['ground:turf', [0.9, 1.0, 0.85]],
  playground: ['ground:path', [1, 1, 1]],
  pedestrian: ['ground:pavers', [1, 1, 1]],
  plaza: ['ground:pavers', [1, 1, 1]],
  construction: ['surface:dirt', [0.9, 0.9, 0.9]],
  industrial: ['road:concrete', [0.9, 0.9, 0.9]],
  railway: ['ground:ballast', [1, 1, 1]],
  school: ['ground:turf', [0.85, 0.95, 0.8]],
  university: ['ground:turf', [0.85, 0.95, 0.8]],
  hospital: ['road:concrete', [1, 1, 1]],
};

/** How much of the ground round a point is under buildings, from a coarse count of their footprints. */
function density(buildings, terrain, cell = 24, radius = 2) {
  const nx = Math.ceil(terrain.width / cell) + 1, nz = Math.ceil(terrain.depth / cell) + 1;
  const sum = new Float32Array(nx * nz);
  for (const b of buildings) {
    const [x, z] = b.rings[0][0];
    const i = Math.floor((x - terrain.x0) / cell), j = Math.floor((z - terrain.z0) / cell);
    if (i >= 0 && j >= 0 && i < nx && j < nz) sum[j * nx + i] += areaOf(b.rings[0]);
  }
  const blurred = new Float32Array(nx * nz);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    let s = 0, n = 0;
    for (let dj = -radius; dj <= radius; dj++) for (let di = -radius; di <= radius; di++) {
      const a = i + di, c = j + dj;
      if (a >= 0 && c >= 0 && a < nx && c < nz) { s += sum[c * nx + a]; n++; }
    }
    blurred[j * nx + i] = s / (n * cell * cell);
  }
  return (x, z) => {
    const i = Math.max(0, Math.min(nx - 1, Math.floor((x - terrain.x0) / cell))), j = Math.max(0, Math.min(nz - 1, Math.floor((z - terrain.z0) / cell)));
    return blurred[j * nx + i];
  };
}

/**
 * How much of the ground round each point is open (not under a street, its pavements or a building), in `step` m
 * cells over the terrain: the aerial photo's green is a share of everything in its cell, roofs and asphalt too, and
 * read as it is it paves every cell a street runs through.
 */
function openness(data, terrain, step = 4) {
  const nx = Math.ceil(terrain.width / step) + 1, nz = Math.ceil(terrain.depth / step) + 1, x0 = terrain.x0, z0 = terrain.z0;
  const shut = new Uint8Array(nx * nz);
  for (const road of data.roads) {
    if (!road.line || road.line.length < 2) continue;
    const r = widthOf(road) / 2 + 2, k = Math.ceil(r / step);
    for (let s = 1; s < road.line.length; s++) {
      const [ax, az] = road.line[s - 1], [bx, bz] = road.line[s], L = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(L / 2));
      for (let t = 0; t <= n; t++) {
        const x = ax + ((bx - ax) * t) / n, z = az + ((bz - az) * t) / n;
        const ci = Math.floor((x - x0) / step), cj = Math.floor((z - z0) / step);
        for (let j = cj - k; j <= cj + k; j++) for (let i = ci - k; i <= ci + k; i++) {
          if (i < 0 || j < 0 || i >= nx || j >= nz) continue;
          if (Math.hypot(x0 + (i + 0.5) * step - x, z0 + (j + 0.5) * step - z) <= r) shut[j * nx + i] = 1;
        }
      }
    }
  }
  for (const b of data.buildings) {
    const ring = b.rings?.[0];
    if (!ring) continue;
    let a = Infinity, c = -Infinity, d = Infinity, e = -Infinity;
    for (const [x, z] of ring) { a = Math.min(a, x); c = Math.max(c, x); d = Math.min(d, z); e = Math.max(e, z); }
    for (let j = Math.max(0, Math.floor((d - z0) / step)); j <= Math.min(nz - 1, Math.floor((e - z0) / step)); j++) {
      for (let i = Math.max(0, Math.floor((a - x0) / step)); i <= Math.min(nx - 1, Math.floor((c - x0) / step)); i++) {
        if (inside(b.rings, x0 + (i + 0.5) * step, z0 + (j + 0.5) * step)) shut[j * nx + i] = 1;
      }
    }
  }
  /** The open share of the `size` m square round (x, z). */
  return (x, z, size) => {
    const h = size / 2, i0 = Math.max(0, Math.floor((x - h - x0) / step)), i1 = Math.min(nx - 1, Math.floor((x + h - x0) / step) - (((x + h - x0) / step) % 1 === 0 ? 1 : 0));
    const j0 = Math.max(0, Math.floor((z - h - z0) / step)), j1 = Math.min(nz - 1, Math.floor((z + h - z0) / step) - (((z + h - z0) / step) % 1 === 0 ? 1 : 0));
    let open = 0, all = 0;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { all++; if (!shut[j * nx + i]) open++; }
    return all ? open / all : 1;
  };
}

/** For a footprint, the way to the street nearest its middle, as a unit [dx, dz]: the way a house faces. */
/** Buildings built as a house whatever their use says (buildings.js `FEATURED`): they too face their street. */
const FEATURED_HOUSES = new Set(['Jenison Museum']);

function streetward(roads) {
  const CELLSIZE = 40, grid = new Map();
  for (const r of roads) {
    if (r.subtype !== 'road' || ['footway', 'path', 'steps', 'cycleway', 'service'].includes(r.class)) continue;
    for (const [x, z] of sampleLine(r.line, 4)) {
      const k = `${Math.floor(x / CELLSIZE)},${Math.floor(z / CELLSIZE)}`;
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push([x, z]);
    }
  }
  return (ring) => {
    let cx = 0, cz = 0;
    for (const [x, z] of ring) { cx += x / ring.length; cz += z / ring.length; }
    let best = null;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) for (const [x, z] of grid.get(`${Math.floor(cx / CELLSIZE) + dx},${Math.floor(cz / CELLSIZE) + dz}`) ?? []) {
      const d = Math.hypot(x - cx, z - cz);
      if (!best || d < best.d) best = { d, x, z };
    }
    return best ? [(best.x - cx) / (best.d || 1), (best.z - cz) / (best.d || 1)] : null;
  };
}

/** (x, y) in Blender's frame -> a unit vector toward the nearest street within 80 m, or null (Rivertown's street_dir). */
function towardStreet(roads) {
  const C = 40, grid = new Map();
  for (const r of roads) {
    if (r.subtype !== 'road' || ['footway', 'path', 'steps', 'cycleway', 'pedestrian', 'track', 'bridleway'].includes(r.class)) continue;
    for (const [x, z] of sampleLine(r.line, 3)) {
      const k = `${Math.floor(x / C)},${Math.floor(-z / C)}`;
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push([x, -z]);
    }
  }
  return (x, y) => {
    let best = null;
    const i0 = Math.floor(x / C), j0 = Math.floor(y / C);
    for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) for (const [px, py] of grid.get(`${i0 + di},${j0 + dj}`) ?? []) {
      const d = Math.hypot(px - x, py - y);
      if (!best || d < best[0]) best = [d, px, py];
    }
    if (!best || best[0] > 80 || best[0] < 1e-6) return null;
    return [(best[1] - x) / best[0], (best[2] - y) / best[0]];
  };
}

/** A footprint ([x, z] ring) -> [the businesses inside it, those within 80 m], lower case. */
function placeIndex(places) {
  const C = 100, grid = new Map();
  for (const [name, x, z] of places) {
    const k = `${Math.floor(x / C)},${Math.floor(z / C)}`;
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push([String(name).toLowerCase(), x, z]);
  }
  return (ring) => {
    let cx = 0, cz = 0;
    for (const [x, z] of ring) { cx += x / ring.length; cz += z / ring.length; }
    const names = [], near = [];
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) for (const [n, x, z] of grid.get(`${Math.floor(cx / C) + di},${Math.floor(cz / C) + dj}`) ?? []) {
      if ((x - cx) ** 2 + (z - cz) ** 2 < 80 ** 2) near.push(n);
      if (inside([ring], x, z)) names.push(n);
    }
    return [names, near];
  };
}

/**
 * Everything the data says, built into triangles: the ground, the water, the
 * streets, the buildings. Pure maths on plain objects, so it runs in a test
 * as well as in the page.
 */
export function buildCity(data, { tile = null, alone = true, outer = null } = {}) {
  let boards = [];
  // A tile of the greater city is drawn in bigger pieces than downtown: fewer meshes, as several are shown at once.
  const builder = new Builder(tile ? { chunk: 1000 } : {});
  // Downtown, or a tile of the greater city round it (`tile`: its `box`, the river's `level` and `surface`, and the
  // `hole` downtown leaves in it). `alone`: downtown with nothing round it, walled in, its edge carried out as ground.
  // A tile's ground reaches past its edge as far as what it draws does (a street whose middle is in it runs on into
  // the next), so that lies on the ground there too and not at the height of its edge; it is drawn only to its edge.
  // Downtown's does too, where the greater area's heights (`outer`) are given for past its edge.
  const e = data.elevation;
  const own = tile ? tile.box : [e.x0, e.z0, e.x0 + Math.floor((e.cols - 1) * e.step / 8) * 8, e.z0 + Math.floor((e.rows - 1) * e.step / 8) * 8];
  const reach = tile || outer ? padOf(data, own) : 0;
  const terrain = tile
    ? new Terrain(data.elevation, data.water, { box: [own[0] - reach, own[1] - reach, own[2] + reach, own[3] + reach], level: tile.level, surface: tile.surface, floor: tile.level })
    : new Terrain(data.elevation, data.water, { outer, pad: reach });
  // What this ground draws (and the ball's tiles are counted from): the tile, or downtown's own patch.
  terrain.drawn = own;
  // Rosa Parks Circle stands on level ground, and so do the stadium and the amphitheater.
  if (!tile) {
    terrain.level(ROSA_PARKS.centre[0], ROSA_PARKS.centre[1], 32, 14);
    levelVenues(terrain);
    // What the map had where they now stand (car parks, the city's yard and its sheds, the yard's lanes) is gone.
    const gone = (r) => r.rings && onVenue(r.rings);
    data = {
      ...data,
      buildings: data.buildings.filter((b) => !onVenue(b.rings)),
      landuse: data.landuse.filter((l) => !gone(l) && l.name !== 'Amway Stadium'),
      infrastructure: data.infrastructure.filter((i) => !gone(i)),
      roads: data.roads.filter((r) => {
        if (!['service', 'unknown', 'footway', 'path', 'steps'].includes(r.class)) return true;
        const [x, z] = r.line[Math.floor(r.line.length / 2)];
        return !inVenue(x, z);
      }),
      trees: data.trees?.filter(([x, z]) => !inVenue(x, z)),
    };
  }
  // Where the buildings stand thick the ground between them is paved, not lawn.
  // The aerial photo says where it is green; failing that, where buildings stand thick.
  const built = density(data.buildings, terrain);
  const green = data.green ? ((g) => (x, z) => (g.green[Math.max(0, Math.min(g.rows - 1, Math.floor((z - g.z0) / g.step)))]?.[Math.max(0, Math.min(g.cols - 1, Math.floor((x - g.x0) / g.step)))] ?? 0) / 100)(data.green) : null;
  const hole = tile?.hole;
  // Paved where the open ground (what is not street or roof) is mostly not green: a yard, a lot the map has no shape
  // for. Where a cell is nearly all street and roof, what is left of it (the verges, the gaps between) is lawn.
  let paved = (x, z) => built(x, z) > 0.16;
  if (green) {
    const open = openness(data, terrain), size = data.green.step;
    // A cell by itself: bare where its open ground is mostly not green. Paved only in a patch of such cells (a lot,
    // a yard): one bare cell alone, among lawns, is a square of concrete that reads as a mistake, and is lawn.
    const memo = new Map();
    const bare = (ci, cj) => {
      const k = ci * 100003 + cj;
      if (!memo.has(k)) {
        const cx = data.green.x0 + (ci + 0.5) * size, cz = data.green.z0 + (cj + 0.5) * size, o = open(cx, cz, size);
        memo.set(k, o > 0.3 && green(cx, cz) / o < 0.25);
      }
      return memo.get(k);
    };
    paved = (x, z) => {
      const ci = Math.floor((x - data.green.x0) / size), cj = Math.floor((z - data.green.z0) / size);
      if (!bare(ci, cj)) return false;
      return bare(ci - 1, cj) + bare(ci + 1, cj) + bare(ci, cj - 1) + bare(ci, cj + 1) >= 2;
    };
  }
  terrain.mesh(builder, {
    grass: 'ground:turf', paved: 'road:concrete', built: paved,
    skip: tile || reach ? (x, z) => x < own[0] || x > own[2] || z < own[1] || z > own[3] || (hole && x > hole[0] && x < hole[2] && z > hole[1] && z < hole[3]) : null,
  });
  if (alone && !tile) terrain.skirt(builder, 'ground:turf');

  // Land use: parks and lawns, plazas, the big ones first so the small lie over them.
  const layers = [...data.landuse, ...data.land].filter((l) => l.rings).sort((a, b) => areaOf(b.rings[0]) - areaOf(a.rings[0]));
  for (const l of layers) {
    const [material, color] = LAND[l.subtype] ?? LAND[l.class] ?? [];
    if (material) drape(builder, terrain, material, l.rings, { lift: 0.08, tile: material === 'ground:turf' ? 1.5 : material === 'ground:pavers' ? 1.6 : 2, color, most: 12 });
  }
  // The riverfront round the amphitheater, where the city's yard was: lawn (the Green Ribbon along the river).
  if (!tile) drape(builder, terrain, 'ground:turf', [SITES[1]], { lift: 0.1, tile: 1.5, color: [0.92, 1.02, 0.86], most: 12 });
  for (const p of data.infrastructure) {
    if (!p.rings || p.subtype !== 'transit' || p.class !== 'parking') continue;
    // Calder Plaza is a garage's roof, and the map calls it parking; on top it is a plaza of pale concrete.
    if (inside(p.rings, VITESSE[0], VITESSE[1])) drape(builder, terrain, 'road:sidewalk', p.rings, { lift: 0.14, tile: 3, color: [1.04, 1.02, 0.98], most: 12 });
    else drape(builder, terrain, 'road:lot', p.rings, { lift: 0.12, tile: 2, color: [1, 1, 1], most: 12 });
  }
  // Walls that hold the ground up.
  for (const w of data.infrastructure) {
    if (!w.line || w.class !== 'retaining_wall') continue;
    const edge = w.line.map(([x, z]) => [x, terrain.heightAt(x, z) + 1.0, z]);
    skirt(builder, 'road:concrete', edge, 1.2, { tile: 3, color: [0.8, 0.78, 0.74], collide: true });
    skirt(builder, 'road:concrete', edge, 1.2, { tile: 3, color: [0.8, 0.78, 0.74], flip: true, collide: true });
  }

  // The streets.
  // The skywalks (walkways held up between buildings) are known by running into buildings.
  const sky = skywalks(data.roads, buildingIndex(data.buildings));
  const bridges = lay(builder, terrain, data.roads, { sky });
  dress(builder, bridges, terrain, groundRoads(data.roads, bridges.decks, buildingIndex(data.buildings)));

  // In a tile, the water that stands higher than the river downtown (the ocean's level): a lake on a hill, the river
  // above a dam. Each is a plane at its own level, or, for a river, on its surface as it falls.
  if (tile) {
    for (const w of data.water) {
      if (!w.own?.length || w.subtype === 'swimming_pool' || w.class === 'swimming_pool') continue;
      const at = w.level != null ? () => w.level : terrain.surface;
      for (const rings of w.own) {
        const [x, z] = rings[0][0];
        if (at(x, z) < terrain.waterLevel + 0.4) continue;
        drape(builder, { heightAt: (px, pz) => at(px, pz) - 0.15 }, 'water', rings, { lift: 0, tile: 8, color: [1, 1, 1], most: 40 });
      }
    }
  }
  // The river, as a flat plane, when the engine's ocean is not the water (`flatWater`).
  if (terrain.waterLevel !== null && data.flatWater) {
    for (const w of data.water) {
      if (!w.rings || w.subtype === 'swimming_pool') continue;
      drape(builder, { heightAt: () => terrain.waterLevel }, 'water', w.rings, { lift: -0.1, tile: 8, color: [1, 1, 1], most: 40 });
    }
  }

  // The buildings; in a tile, those with a shop, a bar or a restaurant in them dressed as a main street's, with signs.
  if (data.places) boards = shopfronts(data.buildings, data.places, data.roads);
  // Every other footprint is built as its kind of building in Rivertown's designs (rt/buildings.js), on 3d-city's
  // ground; they work in Blender's frame (x east, y north), so a point (x, z) here is (x, -z) there.
  // Their full detail is made a cell at a time as the camera comes near (builder.designs, for scene.js): here now
  // only their far versions.
  const designs = new Designs({ ground: (x, y) => terrain.heightAt(x, -y), streetDir: towardStreet(data.roads), creative: Boolean(tile), lazy: new Map() });
  builder.designs = { cells: designs.lazy, make: (entries) => designs.detail(entries), range: 'hi', one: true };
  const placesAt = placeIndex(data.places ?? []);
  data.buildings.forEach((b, i) => {
    if (b.id === STAGE_ID) return;
    if (b.name === MARKET) { downtownMarket(builder, terrain, b, data.lidar?.[b.id], i); return; }
    if (b.id === STATION.canopy) { stationCanopy(builder, terrain, b); return; }
    const outer = b.rings?.[0];
    if (!outer || outer.length < 3) return;
    if (!b.id) b = { ...b, id: `${tile?.key ?? 'core'}_${i}` };
    const [names, near] = placesAt(outer);
    designs.build(builder, { ...b, measured: data.lidar?.[b.id] }, names, near);
  });
  if (boards.length) signs(builder, terrain, boards, tile?.key ?? 'core', (b) => footOf(terrain, b));

  // The places that are more than a footprint: Rosa Parks Circle, the art museum's porch, the planetarium, the Calder.
  if (!tile) {
    rosaParks(builder, terrain);
    museumPorch(builder, terrain, data.buildings);
    museumDomes(builder, terrain, data.buildings, data.lidar);
    fordGrave(builder, terrain);
    vitesse(builder, terrain);
    amwayStadium(builder, terrain);
    acrisureAmphitheater(builder, terrain);
  }

  const [x0, z0, x1, z1] = own;

  // The lamps along the streets.
  lamps(builder, terrain, data.roads, data.buildings, tile ? { bounds: [x0, z0, x1, z1], core: 0 } : {});

  // The trees, standing about Rosa Parks Circle and everywhere else the lidar saw a crown; in a tile, where trees
  // would grow there: thick in the parks and the woods, along the streets and in the yards, few where it is paved.
  const blocked = blockedBy(data.roads, buildingIndex(data.buildings));
  if (data.trees) {
    plant(builder, terrain, data.trees, { near: ROSA_PARKS.centre, blocked: (x, z) => inRosaParks(x, z) || blocked(x, z) });
  } else if (tile) {
    plant(builder, terrain, scatterTrees(terrain, data, built, hole, tile.box), { blocked });
  }

  // The edge of the world: a wall all the way round, so the ball stays in (when there is nothing round it).
  if (alone) {
    const wall = (ax, az, bx, bz) => {
      const lo = -20, hi = 120;
      builder.collide([ax, lo, az], [bx, lo, bz], [bx, hi, bz]);
      builder.collide([ax, lo, az], [bx, hi, bz], [ax, hi, az]);
    };
    wall(x0, z0, x1, z0); wall(x1, z0, x1, z1); wall(x1, z1, x0, z1); wall(x0, z1, x0, z0);
  }

  // What the tile's sign atlas is to say: each board's name, kind and slot.
  const signed = boards.map(({ name, kind, slot, used }) => ({ name, kind, slot, used }));
  return { builder, terrain, bridges, bounds: { x0, x1, z0, z1 }, signs: signed };
}

/** How far past a tile's `box` its streets, paths and buildings reach, in whole 8 m cells (at most 1.2 km). */
function padOf(data, [x0, z0, x1, z1]) {
  let out = 0;
  const see = (x, z) => { out = Math.max(out, x0 - x, x - x1, z0 - z, z - z1); };
  for (const r of data.roads) if (r.line) for (const [x, z] of r.line) see(x, z);
  for (const b of data.buildings) for (const [x, z] of b.rings[0]) see(x, z);
  return Math.ceil(Math.min(1200, out + 16) / 8) * 8;
}

/** How likely a tree is on a patch of each kind of land, per point of a 16 m grid. */
const WOODED = { forest: 0.85, wood: 0.85, park: 0.32, cemetery: 0.3, golf_course: 0.12, nature_reserve: 0.7, recreation_ground: 0.1, grass: 0.12, meadow: 0.05, wetland: 0.3, scrub: 0.4 };

/**
 * Trees for ground the lidar was not flown over: on a jittered grid, more in the parks and woods (the map's land
 * use and land cover), a fair few in the yards of the houses, few in the car parks and the fields. In the
 * format scripts/trees.py writes: [x, z, height, crown radius, conifer?, r, g, b].
 */
function scatterTrees(terrain, data, built, hole, [ax0, az0, ax1, az1]) {
  const g = data.green;
  const greenAt = g ? (x, z) => (g.green[Math.max(0, Math.min(g.rows - 1, Math.floor((z - g.z0) / g.step)))]?.[Math.max(0, Math.min(g.cols - 1, Math.floor((x - g.x0) / g.step)))] ?? 0) / 100 : null;
  const step = 16, out = [];
  const patches = [...data.landuse, ...data.land].filter((l) => l.rings && WOODED[l.class ?? l.subtype] !== undefined).map((l) => {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const [x, z] of l.rings[0]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    return { l, p: WOODED[l.class] ?? WOODED[l.subtype], x0, x1, z0, z1 };
  });
  const water = data.water.filter((w) => w.rings);
  for (let z = az0 + step / 2; z < az1; z += step) {
    for (let x = ax0 + step / 2; x < ax1; x += step) {
      const seed = `${Math.round(x)},${Math.round(z)}`;
      const px = x + (unit(`${seed}x`) - 0.5) * step, pz = z + (unit(`${seed}z`) - 0.5) * step;
      if (hole && px > hole[0] && px < hole[2] && pz > hole[1] && pz < hole[3]) continue;
      let p = null;
      for (const q of patches) if (px >= q.x0 && px <= q.x1 && pz >= q.z0 && pz <= q.z1 && inside(q.l.rings, px, pz)) p = Math.max(p ?? 0, q.p);
      const density = built(px, pz);
      // The yards of a neighbourhood of houses are full of trees; downtown and the industrial parks are not.
      if (p === null) p = density > 0.02 && density < 0.2 ? 0.22 : density >= 0.2 ? 0.04 : 0.08;
      // The aerial photo, where it is to hand: few trees where it shows paving, more where it shows green.
      if (greenAt) { const g = greenAt(px, pz); p = g < 0.2 ? p * 0.15 : g > 0.6 ? Math.max(p, 0.26) : p; }
      if (unit(`${seed}t`) > p) continue;
      if (terrain.heightAt(px, pz) < terrain.waterLevel + 0.5 || water.some((w) => inside(w.rings, px, pz))) continue;
      const conifer = unit(`${seed}c`) < 0.18 ? 1 : 0;
      const h = 8 + unit(`${seed}h`) * 13, rad = conifer ? 2 + unit(`${seed}r`) * 1.5 : 2.6 + unit(`${seed}r`) * 3.2;
      const g = 104 + unit(`${seed}g`) * 30;
      out.push([px, pz, h, rad, conifer, 84 + unit(`${seed}rr`) * 20, g, 66 + unit(`${seed}bb`) * 14]);
    }
  }
  return out;
}
