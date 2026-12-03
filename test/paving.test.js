import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { pavingLots, pavingOf } from '../src/city/paving.js';
import { createDrive } from '../src/drive.js';
import { inside } from '../src/city/geometry.js';

const file = new URL('../public/data/paving.json', import.meta.url);
const paving = existsSync(file) ? JSON.parse(readFileSync(file)) : null;

test('the ground laid by hand is laid: lots under the paving, the paving under the grass, all under the streets', () => {
  const square = [[[0, 0], [10, 0], [10, 10], [0, 10]]];
  const p = { core: { ground: { 'road:lot': [square], 'road:sidewalk': [square], 'ground:lawn': [square] }, over: { 'road:sidewalk': [square] } } };
  const laid = Object.fromEntries([...pavingOf(p, 'core')].map(([m, , lift], k) => [`${m}${k > 2 ? ' over' : ''}`, lift]));
  assert.ok(laid['road:lot'] < 0.16 && laid['road:sidewalk'] > 0.16 && laid['ground:lawn'] > laid['road:sidewalk'], JSON.stringify(laid));
  assert.ok(laid['ground:lawn'] < 0.19, 'under the streets');
  assert.ok(laid['road:sidewalk over'] > 0.28 + 0.03, 'the paving over a junction\'s corner is over the streets');
  assert.deepEqual([...pavingOf(p, '1,1')], []);
  assert.deepEqual(pavingLots(p, 'core'), [square[0]]);
});

test('the hand-laid lots are whole polygons, and driven on', { skip: !paving && 'no paving.json' }, () => {
  let lots = 0;
  for (const [key, piece] of Object.entries(paving)) {
    for (const layer of ['ground', 'over']) for (const [material, polys] of Object.entries(piece[layer] ?? {})) for (const rings of polys) {
      for (const ring of rings) {
        assert.ok(ring.length >= 3, `${key} ${material}: a ring of ${ring.length} points`);
        for (const [x, z] of ring) assert.ok(Number.isFinite(x) && Number.isFinite(z), `${key} ${material}`);
      }
    }
    lots += pavingLots(paving, key).length;
  }
  assert.ok(lots > 100, `${lots} lots`);
  // A point well inside downtown's biggest lot (not in a hole of it) is on the road for drive mode.
  const core = paving.core.ground['road:lot'];
  const area = (r) => Math.abs(r.reduce((t, p, k) => t + p[0] * r[(k + 1) % r.length][1] - r[(k + 1) % r.length][0] * p[1], 0) / 2);
  const big = core.slice().sort((a, b) => area(b[0]) - area(a[0]))[0];
  const drive = createDrive();
  drive.add('core', [], pavingLots(paving, 'core'));
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const [x, z] of big[0]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  let tried = 0, on = 0;
  for (let z = z0; z <= z1; z += 3) for (let x = x0; x <= x1; x += 3) {
    if (!inside(big, x, z)) continue;
    tried++;
    if (drive.inside(x, z, 0)) on++;
  }
  assert.ok(tried > 20 && on === tried, `${on} of ${tried} points of the lot driven on`);
});
