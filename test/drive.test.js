import test from 'node:test';
import assert from 'node:assert/strict';
import { createDrive } from '../src/drive.js';

const street = (width = 8) => [{ line: [[0, 0], [100, 0]], width }];

test('a ball on the road is left alone; one off it is put on the edge and told which way is out', () => {
  const drive = createDrive({ slack: 0 });
  drive.add('a', street());
  assert.equal(drive.keep(50, 1, 0), null, 'on the road');
  const fix = drive.keep(50, 9, 0);
  assert.ok(fix, 'off it');
  assert.ok(Math.abs(fix.x - 50) < 1e-9 && Math.abs(fix.z - 4) < 1e-9, `at the kerb: ${fix.x}, ${fix.z}`);
  assert.deepEqual([fix.nx, fix.nz], [0, 1]);
  // The ball's own radius keeps its middle that much from the edge.
  assert.ok(Math.abs(drive.keep(50, 9, 1.5).z - 2.5) < 1e-9);
});

test('past the end of a road is the round end of its corridor', () => {
  const drive = createDrive({ slack: 0 });
  drive.add('a', street());
  assert.equal(drive.keep(102, 0, 0), null);
  const fix = drive.keep(110, 0, 0);
  assert.ok(Math.abs(fix.x - 104) < 1e-9 && Math.abs(fix.nx - 1) < 1e-9);
});

test('where two roads cross, the ball may be on either; the corners between are the kerb', () => {
  const drive = createDrive({ slack: 0 });
  drive.add('ew', street());
  drive.add('ns', [{ line: [[50, -50], [50, 50]], width: 8 }]);
  assert.equal(drive.keep(50, 30, 0), null, 'on the cross street');
  assert.equal(drive.keep(30, 2, 0), null, 'on the first');
  const fix = drive.keep(70, 30, 0);
  assert.ok(fix && fix.z > 0, 'in a corner, put back on a road');
  assert.equal(drive.keep(fix.x, fix.z - 1e-6 * Math.sign(fix.nz), 0), null);
});

test('roads of a tile go with it', () => {
  const drive = createDrive();
  drive.add('t1', street());
  assert.ok(drive.nearest(50, 20, 100));
  drive.remove('t1');
  assert.equal(drive.keep(50, 20, 0), null, 'no road, no keeping');
  assert.equal(drive.nearest(50, 20, 100), null);
  assert.equal(drive.sources, 0);
});

test('the nearest road to a point, to put a player down on', () => {
  const drive = createDrive();
  drive.add('a', street());
  const p = drive.nearest(30, 40, 100);
  assert.ok(Math.abs(p.x - 30) < 1e-9 && Math.abs(p.z) < 1e-9 && Math.abs(p.d - 40) < 1e-9);
  assert.equal(drive.nearest(30, 400, 100), null);
});

test('a bent street keeps the ball on its bend', () => {
  const drive = createDrive({ slack: 0 });
  drive.add('bend', [{ line: [[0, 0], [50, 0], [50, 50]], width: 8 }]);
  assert.equal(drive.keep(50, 25, 0), null);
  assert.equal(drive.keep(52, 2, 0), null, 'inside the bend');
  const fix = drive.keep(60, 60, 0);
  assert.ok(Math.hypot(fix.x - 50, fix.z - 50) <= 4 + 1e-9, 'at the end of the street');
});

test('a parking lot is driven on like a road', () => {
  const d = createDrive();
  d.add('a', [{ line: [[0, 0], [100, 0]], width: 8 }], [[[0, 10], [40, 10], [40, 50], [0, 50]]]);
  assert.equal(d.keep(20, 30, 1), null, 'inside the lot');
  assert.equal(d.keep(50, 0, 1), null, 'on the road');
  const f = d.keep(60, 30, 1);                 // outside both: put back at the nearest edge (the lot's right side, x = 40)
  assert.ok(f && Math.abs(f.x - 39) < 1e-6 && Math.abs(f.z - 30) < 1e-6, JSON.stringify(f));
  assert.ok(d.inside(20, 30) && !d.inside(60, 30));
  d.remove('a');
  assert.equal(d.keep(20, 30, 1), null);
});
