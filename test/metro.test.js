import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { backdrop, buildTile, metroShared, tileBox } from '../src/city/metro.js';

const read = (path) => JSON.parse(readFileSync(new URL(`../public/${path}`, import.meta.url)));
const fetched = existsSync(new URL('../public/metro/index.json', import.meta.url));
const shared = () => {
  const core = read('data/elevation.json');
  // Downtown's ground is built on 8 m cells from its corner: the hole it leaves in the tiles.
  const nx = Math.floor((core.cols - 1) * core.step / 8) + 1, nz = Math.floor((core.rows - 1) * core.step / 8) + 1;
  return metroShared({ index: read('metro/index.json'), elevation: read('metro/elevation.json'), waterLevel: read('metro/water-level.json'), coreLevel: -1, hole: [core.x0, core.z0, core.x0 + (nx - 1) * 8, core.z0 + (nz - 1) * 8] });
};

test('two tiles of the greater city meet: their ground is one at the seam', { skip: !fetched && 'no metro data' }, () => {
  const s = shared();
  const a = buildTile(read('metro/t6_4.json'), 6, 4, s), b = buildTile(read('metro/t6_5.json'), 6, 5, s);
  const g = (t, x, z) => { const G = t.ground; return G.h[Math.round((z - G.z0) / G.cell) * G.nx + Math.round((x - G.x0) / G.cell)]; };
  const z = tileBox(s.index, 6, 4)[3];
  for (let x = a.box[0]; x <= a.box[2]; x += 8) assert.ok(Math.abs(g(a, x, z) - g(b, x, z)) < 1e-3, `step at ${x}`);
  assert.ok(a.parts.length > 20 && a.solid.length > 9 * 10000, 'a tile is built: ground, streets, houses');
  for (const v of a.solid) assert.ok(Number.isFinite(v));
});

test('a ball rolls from one tile onto the next', { skip: !fetched && 'no metro data' }, async () => {
  const { createBall, placeBall, stepBall, World, Worlds } = await import('madness-engine/physics');
  const { cityWorld } = await import('../src/city/scene.js');
  const s = shared();
  const bounds = { x0: s.hole[0], z0: s.hole[1], x1: s.hole[2], z1: s.hole[3] };
  const worlds = new Worlds();
  // Two tiles clear of downtown, one north of the other.
  for (const [i, j] of [[7, 3], [7, 4]]) {
    const t = buildTile(read(`metro/t${i}_${j}.json`), i, j, s);
    worlds.add(cityWorld(World, t.solid, bounds, t.trunks, t.reach));
  }
  // Across the seam: roll south from 40 m north of it (some run into a house or a tree; most go on).
  const seam = tileBox(s.index, 7, 3)[3];
  let crossed = 0;
  for (let x = tileBox(s.index, 7, 3)[0] + 100; x < tileBox(s.index, 7, 3)[2] - 100; x += 150) {
    const ball = createBall();
    placeBall(ball, (x - bounds.x0) / 4, 200, (seam - 40 - bounds.z0) / 4);
    for (let k = 0; k < 600; k++) stepBall(ball, worlds, 0, 0, 1 / 60, {});
    if (!ball.grounded) continue;
    for (let k = 0; k < 600; k++) stepBall(ball, worlds, 0, 1, 1 / 60, { topSpeed: 6 });
    assert.ok(ball.y > -5, `a ball fell through the ground at ${Math.round(x)}`);
    if (ball.z * 4 + bounds.z0 > seam + 10 && ball.y > -2) crossed++;
  }
  assert.ok(crossed >= 3, `${crossed} balls rolled across the seam`);
});

test('the far ground is made only for the tiles asked for', () => {
  const index = { x0: 0, z0: 0, tile: 200, ni: 4, nj: 4 };
  const heights = Array.from({ length: 10 }, () => Array(10).fill(200));
  const shared = { index, elevation: { x0: 0, z0: 0, step: 100, cols: 10, rows: 10, heights }, hole: [-10, -10, -5, -5], level: 0 };
  const all = backdrop(shared, {});
  assert.equal(all.size, 4 * 4 + 1, 'every tile, and the ground past the edge');
  const some = backdrop(shared, { only: new Set(['1,1', '2,1']) });
  assert.deepEqual([...some.keys()].sort(), ['1,1', '2,1']);
  assert.ok(backdrop(shared, { only: new Set(['edge']) }).has('edge'));
});
