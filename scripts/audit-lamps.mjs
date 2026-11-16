#!/usr/bin/env node
/**
 * Lamps standing on a road: a street lamp's post inside the width of a street (its own or another's, at a junction, a
 * ramp, a parallel service road), where the ball hits it and the traffic would. Prints them, downtown and the tiles'.
 *
 *     node scripts/audit-lamps.mjs            # downtown and a spread of tiles
 *     node scripts/audit-lamps.mjs all        # every tile
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { buildCity } from '../src/city/world.js';
import { buildTile, metroShared } from '../src/city/metro.js';
import { driveRoads } from '../src/city/ground.js';
import { createDrive } from '../src/drive.js';

const read = (path) => JSON.parse(readFileSync(new URL(`../public/${path}`, import.meta.url)));
const posts = (trunks) => trunks.filter((t) => t[2] === 0.1 && Math.abs(t[4] - t[3] - 3) < 1e-6);

// A road on a bridge, or in a tunnel, is not on the ground: a lamp beneath a deck is not on that road.
const elevated = (r) => Array.isArray(r.flags) && r.flags.some((f) => f.values?.some((v) => v === 'is_bridge' || v === 'is_tunnel'));

/** The posts of `trunks` inside a corridor of `roads`: [[x, z]]. */
function onRoads(trunks, roads) {
  const d = createDrive({ slack: 0 });
  d.add('all', driveRoads(roads.filter((r) => !elevated(r)).map((r) => ({ ...r, ctx: false }))));
  return posts(trunks).filter(([x, z]) => d.inside(x, z, -0.2)).map(([x, z]) => [Math.round(x), Math.round(z)]);
}

const out = {};
const core = {};
for (const n of ['elevation', 'water', 'landuse', 'land', 'infrastructure', 'roads', 'buildings', 'lidar', 'trees', 'roofs', 'green']) core[n] = read(`data/${n}.json`);
core.places = existsSync(new URL('../public/data/places.json', import.meta.url)) ? read('data/places.json') : null;
const city = buildCity(core, { alone: true });
out.downtown = { posts: posts(city.builder.trunks).length, onRoad: onRoads(city.builder.trunks, core.roads) };

if (existsSync(new URL('../public/metro/index.json', import.meta.url))) {
  const core2 = read('data/elevation.json');
  const nx = Math.floor((core2.cols - 1) * core2.step / 8) + 1, nz = Math.floor((core2.rows - 1) * core2.step / 8) + 1;
  const shared = metroShared({ index: read('metro/index.json'), elevation: read('metro/elevation.json'), waterLevel: read('metro/water-level.json'), coreLevel: -1, hole: [core2.x0, core2.z0, core2.x0 + (nx - 1) * 8, core2.z0 + (nz - 1) * 8] });
  const files = readdirSync(new URL('../public/metro/', import.meta.url)).filter((f) => /^t\d+_\d+\.json$/.test(f));
  const pick = process.argv[2] === 'all' ? files : files.filter((_, i) => i % 12 === 0);
  for (const f of pick) {
    const [i, j] = f.match(/\d+/g).map(Number);
    const data = read(`metro/${f}`);
    const tile = buildTile(data, i, j, shared);
    const bad = onRoads(tile.trunks, data.roads);
    out[f] = { posts: posts(tile.trunks).length, onRoad: bad };
  }
}
let total = 0, all = 0;
for (const [k, v] of Object.entries(out)) { total += v.onRoad.length; all += v.posts; if (v.onRoad.length) console.log(k, `${v.onRoad.length}/${v.posts}`, JSON.stringify(v.onRoad.slice(0, 6))); }
console.log(`${total} of ${all} lamp posts stand on a road`);
