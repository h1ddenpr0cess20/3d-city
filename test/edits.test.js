import test from 'node:test';
import assert from 'node:assert/strict';
import { editData, editTrees, mendRings, offsetLine, paintGround, roadKey, shapeGround, tidyDabs } from '../src/city/edits.js';
import { profiles } from '../src/city/bridges.js';
import { Terrain } from '../src/city/terrain.js';

const square = (x, z, s) => [[[x, z], [x + s, z], [x + s, z + s], [x, z + s], [x, z]]];
const data = () => ({
  buildings: [{ id: 'a', rings: square(0, 0, 10), height: 8 }, { id: 'b', rings: square(50, 0, 10), height: 8 }, { rings: square(100, 0, 10), height: 8 }],
  roads: [{ line: [[0, 20], [100, 20]], class: 'residential', subtype: 'road' }],
  lidar: {},
});

test('dev mode edits take buildings away, restyle, move and put them up', () => {
  const d = editData(data(), [
    { kind: 'remove', id: 'a' },
    { kind: 'style', id: 'b', style: 'church', height: 30 },
    { kind: 'move', id: 'core_2', dx: 5, dz: -5, turn: 0 },
    { kind: 'building', id: 'n', ring: [[200, 0], [210, 0], [210, 10], [200, 10]], style: 'office', height: 40 },
  ]);
  assert.deepEqual(d.buildings.map((b) => b.id), ['b', 'core_2', 'n']);
  assert.equal(d.buildings[0].style, 'church');
  assert.equal(d.buildings[0].height, 30);
  assert.ok(d.buildings[0].fixedHeight);
  assert.deepEqual(d.buildings[1].rings[0][0], [105, -5]);
  assert.equal(d.buildings[2].style, 'office');
});

test('dev mode edits lay roads with their pavements and take roads away, each built once', () => {
  const line = [[0, 100], [50, 100]];
  const d = editData(data(), [{ kind: 'unroad', key: roadKey(data().roads[0]) }, { kind: 'road', class: 'residential', line, walks: true }], { own: [-10, -10, 60, 200] });
  assert.equal(d.roads.length, 3, 'the street and a pavement each side');
  assert.ok(d.roads.every((r) => r.line[0][1] !== 20), 'the old road is gone');
  const other = editData(data(), [{ kind: 'road', class: 'residential', line }], { own: [500, 500, 600, 600] });
  assert.equal(other.roads.length, 1, 'not laid by a piece its middle is not in');
  const off = offsetLine([[0, 0], [10, 0]], 2);
  assert.deepEqual(off, [[0, 2], [10, 2]]);
});

test('dev mode edits cut, plant and move trees', () => {
  const trees = [[0, 0, 10, 3, 0, 90, 120, 70], [20, 0, 10, 3, 0, 90, 120, 70], [40, 0, 10, 3, 0, 90, 120, 70]];
  const [kept, planted] = editTrees(trees, [
    { kind: 'cut', x: 1, z: 0, r: 3 },
    { kind: 'tree', x: 60, z: 0, h: 9 },
    { kind: 'treemove', from: [20.5, 0], to: [30, 30] },
  ]);
  assert.deepEqual(kept.map((t) => t[0]), [40]);
  assert.deepEqual(planted.map((t) => [t[0], t[1]]), [[60, 0], [30, 30]]);
});

test('the landscape brush raises, lowers, flattens and smooths', () => {
  const heights = Array.from({ length: 20 }, () => Array(20).fill(100));
  const elevation = { x0: 0, z0: 0, step: 10, cols: 20, rows: 20, heights };
  const t = new Terrain(elevation, [], { cell: 4 });
  const h0 = t.heightAt(80, 80);
  t.brush('raise', 80, 80, 20, 2);
  assert.ok(Math.abs(t.heightAt(80, 80) - h0 - 2) < 1e-6);
  assert.ok(Math.abs(t.heightAt(80, 110) - h0) < 1e-6, 'nothing past the brush');
  t.brush('flatten', 80, 80, 20, 1, h0);
  assert.ok(Math.abs(t.heightAt(80, 80) - h0) < 1e-6);
  t.brush('lower', 80, 80, 12, 3);
  const dip = t.heightAt(80, 80);
  t.brush('smooth', 80, 80, 12, 1);
  assert.ok(t.heightAt(80, 80) > dip, 'smoothed out');
});

test('a boulevard is two carriageways, one each way, with its median between and pavements outside', () => {
  const d = editData(data(), [{ kind: 'road', class: 'primary', line: [[0, 100], [100, 100]], walks: true, median: 4 }]);
  const laid = d.roads.filter((r) => r.edited);
  const ways = laid.filter((r) => r.class === 'primary'), walks = laid.filter((r) => r.class === 'footway');
  assert.equal(ways.length, 2);
  assert.equal(walks.length, 2);
  assert.equal(ways[0].name, ways[1].name, 'one name, so ground.js paints it as a divided street');
  // Opposite ways, either side of the line, their middles 14 m apart (a 10 m road's half each side of a 4 m median).
  assert.ok((ways[0].line[1][0] - ways[0].line[0][0]) * (ways[1].line[1][0] - ways[1].line[0][0]) < 0);
  assert.equal(Math.abs(ways[0].line[0][1] - ways[1].line[0][1]), 14);
  assert.equal(d.medians.length, 1);
  assert.ok(walks.every((w) => Math.abs(w.line[0][1] - 100) > 7 + 5));
});

test('dev mode edits change, move, take down and put up shop boards', async () => {
  const { editSigns } = await import('../src/city/edits.js');
  const b = { id: 'x', rings: square(0, 0, 10) };
  const boards = [{ name: 'Old', kind: 'shop', b, A: [0, 0], B: [10, 0], n: [0, -1], L: 10, t0: 2, t1: 5 }, { name: 'Gone', kind: 'shop', b, A: [0, 0], B: [10, 0], n: [0, -1], L: 10, t0: 6, t1: 9 }];
  const out = editSigns(boards, [
    { kind: 'sign', of: 'x', name: 'Old', text: 'New words', dt: 1, dy: 0.5 },
    { kind: 'sign', of: 'x', name: 'Gone', remove: true },
    { id: 'n1', kind: 'newsign', of: 'x', text: 'Put up', A: [10, 0], B: [10, 10], n: [1, 0], L: 10, t0: 3, t1: 6 },
    { kind: 'sign', of: 'x', name: 'n1', dy: -1 },
  ], [b]);
  assert.deepEqual(out.map((s) => [s.key, s.name, s.slot]), [['Old', 'New words', 0], ['n1', 'Put up', 1]]);
  assert.equal(out[0].t0, 3);
  assert.equal(out[0].dy, 0.5);
  assert.equal(out[1].dy, -1);
});

test('a paint edit with parts lays every piece, and one with rings lays one', () => {
  const flat = { heightAt: () => 0, over: (x, z, lift) => lift };
  const lay = (e) => {
    const tris = [];
    const builder = { tri: (...a) => tris.push(a), collide() {} };
    paintGround(builder, flat, [e]);
    return tris;
  };
  const box = (x, z, s) => [[x, z], [x + s, z], [x + s, z + s], [x, z + s]];
  const one = lay({ kind: 'paint', material: 'road:sidewalk', rings: [box(0, 0, 4)] });
  const two = lay({ kind: 'paint', material: 'road:sidewalk', parts: [[box(0, 0, 4)], [box(20, 0, 4)]] });
  assert.ok(one.length >= 2);
  assert.equal(two.length, one.length * 2);
  // (Each piece is where it was said to be: the second is out at x = 20.)
  assert.ok(two.some((t) => t[1][0] >= 20));
});

test('a stepped fill outline is straightened and moved out, a smooth one is left', () => {
  // A staircase along a slant (quarter-meter rises every meter), as the paint can's cells once made, over 20 m.
  const ring = [[0, 5]];
  for (let x = 0; x < 20; x++) { ring.push([x, 0 + x * 0.25]); ring.push([x + 1, x * 0.25]); }
  ring.push([20, 5]);
  const out = mendRings([ring])[0];
  assert.ok(out.length < ring.length / 2);
  // Every tooth of the old edge now lies inside the new one (the new outline is at or past the staircase).
  const area = (r) => Math.abs(r.reduce((a, p, i) => a + p[0] * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * p[1], 0) / 2);
  assert.ok(area(out) > area(ring));
  const circle = Array.from({ length: 40 }, (_, i) => [Math.cos(i / 6.4) * 5, Math.sin(i / 6.4) * 5]);
  assert.equal(mendRings([circle])[0], circle);
});

test('a hill raised in many small dabs comes out smooth, and the ground past it is not touched', () => {
  const heights = Array.from({ length: 30 }, () => Array(30).fill(100));
  const elevation = { x0: 0, z0: 0, step: 10, cols: 30, rows: 30, heights };
  const rough = (t) => { let s = 0; for (let x = 100; x < 180; x += 4) for (let z = 100; z < 180; z += 4) s += Math.abs(t.heightAt(x - 4, z) - 2 * t.heightAt(x, z) + t.heightAt(x + 4, z)); return s; };
  const dabs = [];
  for (let k = 0; k < 40; k++) dabs.push([120 + (k * 37) % 40, 120 + (k * 53) % 40]);
  const edit = { kind: 'terrain', op: 'raise', r: 8, strength: 0.4, dabs };
  const raw = new Terrain(elevation, [], { cell: 4 });
  raw.brush('raise', 0, 0, 0.1, 0);
  for (const [x, z] of dabs) raw.brush('raise', x, z, 8, 0.4);
  const made = new Terrain(elevation, [], { cell: 4 });
  shapeGround(made, [edit]);
  assert.ok(rough(made) < rough(raw) * 0.8, 'rounder than the dabs alone');
  assert.ok(Math.abs(made.heightAt(220, 220) - raw.heightAt(220, 220)) < 1e-6, 'nothing far off moves');
  assert.ok(Math.max(...dabs.map(([x, z]) => made.heightAt(x, z))) > raw.heightAt(220, 220) + 0.3, 'still a hill');
});

test('a road laid with a height is a bridge held that high (as steeply as a road climbs), and one laid across another is raised to clear it', () => {
  const heights = Array.from({ length: 30 }, () => Array(30).fill(100));
  const terrain = new Terrain({ x0: 0, z0: 0, step: 10, cols: 30, rows: 30, heights }, [], { cell: 4 });
  const ground = (x, z) => terrain.heightAt(x, z);
  const street = { line: [[100, 20], [100, 280]], subtype: 'road', class: 'tertiary', subclass: null, surface: null, flags: null, level: null, width: null, name: 'Cross' };
  const high = editData({ buildings: [], roads: [street], lidar: {} }, [{ kind: 'road', class: 'tertiary', line: [[20, 150], [180, 150]], bridge: true, rise: 4, walks: false }]);
  const road = high.roads.find((r) => r.rise);
  assert.equal(road.rise, 4);
  assert.ok(road.flags[0].values.includes('is_bridge'));
  const deck = profiles(high.roads, terrain).get(road);
  const mid = deck.pts.findIndex(([x]) => x >= 100);
  assert.ok(deck.y[mid] - ground(100, 150) >= 3.9, 'held four meters up in the middle');
  assert.ok(deck.y[0] - ground(20, 150) < 1, 'down on the ground at its end');
  // With no height, over a street: raised to clear it (about 5.6 m).
  const auto = editData({ buildings: [], roads: [street], lidar: {} }, [{ kind: 'road', class: 'tertiary', line: [[20, 150], [180, 150]], bridge: true, walks: false }]);
  const over = profiles(auto.roads, terrain).get(auto.roads.find((r) => r.edited));
  const k = over.pts.findIndex(([x]) => x >= 100);
  assert.ok(over.y[k] - ground(100, 150) > 5, 'clears the street under it');
  // (The pavements laid with it are no bridges of their own.)
  const walked = editData({ buildings: [], roads: [], lidar: {} }, [{ kind: 'road', class: 'tertiary', line: [[20, 150], [180, 150]], bridge: true, rise: 8, walks: true }]);
  assert.ok(walked.roads.filter((r) => r.class === 'footway').every((r) => !r.flags && !r.rise));
});

test('a row of spot dabs of one surface is laid as one stripe, other patches are left alone', () => {
  const dab = (x, id) => ({ kind: 'paint', material: 'ground:pavers', id, rings: [[[x, 0], [x + 0.4, 0.1], [x + 0.5, 0.5], [x, 0.4]]], lift: 0.2 + x * 0.001 });
  const lawn = { kind: 'paint', material: 'ground:lawn', id: 'l', rings: [[[0, 5], [10, 5], [10, 15], [0, 15]]], lift: 0.08 };
  const out = tidyDabs([dab(0, 'a'), lawn, dab(0.4, 'b'), dab(0.8, 'c'), dab(1.2, 'd'), dab(30, 'far')]);
  assert.equal(out.length, 3, 'four dabs become one; the lawn and the dab far off stay');
  const merged = out.find((e) => e.id === 'a');
  assert.ok(Math.max(...merged.rings[0].map((p) => p[0])) >= 1.6 && merged.rings[0].length >= 4);
  assert.ok(out.includes(lawn));
});

test('a patch laid a couple of centimeters over lumpy ground stays over it between its corners', async () => {
  const { probes } = await import('../src/city/ground.js');
  const { Builder } = await import('../src/city/builder.js');
  const heights = Array.from({ length: 30 }, () => Array(30).fill(100));
  const t = new Terrain({ x0: 0, z0: 0, step: 10, cols: 30, rows: 30, heights }, [], { cell: 4 });
  for (let k = 0; k < 40; k++) t.brush('raise', 100 + (k * 37) % 60, 100 + (k * 53) % 60, 3, 0.3);
  const ring = [[90, 90], [170, 90], [170, 170], [90, 170]];
  probes.drapes = [];
  paintGround(new Builder(), t, [{ kind: 'paint', material: 'road:sidewalk', rings: [ring], lift: 0.02, id: 'a' }]);
  const tris = probes.drapes;
  probes.drapes = null;
  assert.ok(tris.length > 20);
  // Cut along the ground's own triangles, it is its lift over the ground everywhere, not only at its corners.
  let low = Infinity, high = -Infinity, area = 0;
  for (const { a, b, c } of tris) {
    area += Math.abs((b[0] - a[0]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[0] - a[0])) / 2;
    for (let s = 0; s <= 6; s++) for (let r = 0; r + s <= 6; r++) {
      const v = s / 6, w = r / 6, u = 1 - v - w;
      const x = a[0] * u + b[0] * v + c[0] * w, z = a[2] * u + b[2] * v + c[2] * w, y = a[1] * u + b[1] * v + c[1] * w;
      low = Math.min(low, y - t.heightAt(x, z)); high = Math.max(high, y - t.heightAt(x, z));
    }
  }
  assert.ok(Math.abs(low - 0.02) < 1e-6 && Math.abs(high - 0.02) < 1e-6, `${low} to ${high} over the ground`);
  assert.ok(Math.abs(area - 80 * 80) < 1e-6, `${area} m² laid`);
});

test('the ground under a fill is not drawn (it would flicker through it), but is still rolled on', async () => {
  const { Builder } = await import('../src/city/builder.js');
  const heights = Array.from({ length: 12 }, () => Array(12).fill(100));
  const t = new Terrain({ x0: 0, z0: 0, step: 10, cols: 12, rows: 12, heights }, [], { cell: 4 });
  for (let k = 0; k < 30; k++) t.brush('raise', 20 + (k * 37) % 60, 20 + (k * 53) % 60, 3, 0.3);
  t.drawn = [0, 0, 110, 110];
  // A jagged fill, with a hole in it.
  const outer = Array.from({ length: 90 }, (_, i) => { const q = (i / 90) * Math.PI * 2, r = 30 + 6 * Math.sin(i * 1.3); return [55 + Math.cos(q) * r, 55 + Math.sin(q) * r]; });
  const hole = Array.from({ length: 20 }, (_, i) => { const q = (-i / 20) * Math.PI * 2; return [50 + Math.cos(q) * 5, 52 + Math.sin(q) * 5]; });
  const edits = [{ kind: 'paint', material: 'road:lot', rings: [outer, hole], lift: 0.02, id: 'f' }];
  const { paintCover } = await import('../src/city/edits.js');
  const { inside } = await import('../src/city/geometry.js');
  const painted = paintCover(t, edits, t.drawn);
  const b = new Builder();
  t.mesh(b, { grass: 'ground:turf', cover: painted.cover });
  const tris = [];
  for (const p of b.finish()) for (let k = 0; k < p.pos.length; k += 9) tris.push(p.pos.slice(k, k + 9));
  const ring = (r) => Math.abs(r.reduce((s, p, i) => s + p[0] * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * p[1], 0) / 2);
  const cells = (t.nx - 1) * (t.nz - 1), side = (t.nx - 1) * t.cell;
  const drawn = tris.reduce((s, q) => s + Math.abs((q[3] - q[0]) * (q[8] - q[2]) - (q[5] - q[2]) * (q[6] - q[0])) / 2, 0);
  assert.ok(Math.abs(drawn - (side * side - ring(outer) + ring(hole))) < 0.01, `${drawn} m² of ground drawn`);
  for (const q of tris) {
    const x = (q[0] + q[3] + q[6]) / 3, z = (q[2] + q[5] + q[8]) / 3;
    assert.ok(!inside([outer, hole], x, z), `ground drawn under the fill at ${x}, ${z}`);
    for (let k = 0; k < 9; k += 3) assert.ok(Math.abs(q[k + 1] - t.heightAt(q[k], q[k + 2])) < 1e-4);
  }
  assert.equal(b.solid.length / 9, 2 * cells);
});

test('a lawn is left out where paint lies over it, and kept where a fill is tucked under it', async () => {
  const { Builder } = await import('../src/city/builder.js');
  const { drape } = await import('../src/city/ground.js');
  const { paintCover } = await import('../src/city/edits.js');
  const heights = Array.from({ length: 8 }, () => Array(8).fill(100));
  const t = new Terrain({ x0: 0, z0: 0, step: 10, cols: 8, rows: 8, heights }, [], { cell: 4 });
  t.drawn = [0, 0, 70, 70];
  const lawn = [[[10, 10], [60, 10], [60, 60], [10, 60]]], fill = [[22, 22], [41, 23], [40, 41], [21, 40]];
  const areaOf = (lift) => {
    const painted = paintCover(t, [{ kind: 'paint', material: 'road:sidewalk', rings: [fill], lift, id: 'p' }], t.drawn), b = new Builder();
    drape(b, t, 'ground:lawn', lawn, { lift: 0.08, conform: true, cover: painted.cover });
    let a = 0;
    for (const p of b.finish()) for (let k = 0; k < p.pos.length; k += 9) a += Math.abs((p.pos[k + 3] - p.pos[k]) * (p.pos[k + 8] - p.pos[k + 2]) - (p.pos[k + 5] - p.pos[k + 2]) * (p.pos[k + 6] - p.pos[k])) / 2;
    return a;
  };
  const fillArea = Math.abs(fill.reduce((s, p, i) => s + p[0] * fill[(i + 1) % 4][1] - fill[(i + 1) % 4][0] * p[1], 0) / 2);
  assert.ok(Math.abs(areaOf(0.1) - (2500 - fillArea)) < 0.01);
  assert.ok(Math.abs(areaOf(0.02) - 2500) < 0.01);
});
