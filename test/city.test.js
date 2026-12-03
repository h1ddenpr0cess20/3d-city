import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildCity } from '../src/city/world.js';
import { boundingRectangle, buildingIndex, subdivide, triangulate } from '../src/city/geometry.js';
import { profiles, skywalks } from '../src/city/bridges.js';

const read = (name) => JSON.parse(readFileSync(new URL(`../public/data/${name}.json`, import.meta.url)));
const load = () => ({ elevation: read('elevation'), water: read('water'), landuse: read('landuse'), land: read('land'), infrastructure: read('infrastructure'), roads: read('roads'), buildings: read('buildings'), lidar: read('lidar'), trees: read('trees'), roofs: read('roofs'), green: read('green') });

test('triangulation of a square with a hole covers the right area and faces up', () => {
  const t = triangulate([[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]], [[3, 3], [3, 7], [7, 7], [7, 3], [3, 3]]]);
  let area = 0;
  for (let i = 0; i < t.index.length; i += 3) {
    const [a, b, c] = [t.index[i], t.index[i + 1], t.index[i + 2]].map((k) => [t.points[k * 2], t.points[k * 2 + 1]]);
    const up = (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]);
    assert.ok(up > 0, 'faces up');
    area += up / 2;
  }
  assert.ok(Math.abs(area - 84) < 1e-6, `area ${area}`);
});

test('subdivision keeps edges short', () => {
  const s = subdivide(triangulate([[[0, 0], [40, 0], [40, 40], [0, 40], [0, 0]]]), 10);
  assert.ok(s.index.length / 3 >= 32);
  let worst = 0;
  for (let i = 0; i < s.index.length; i += 3) for (let k = 0; k < 3; k++) {
    const a = s.index[i + k], b = s.index[i + ((k + 1) % 3)];
    worst = Math.max(worst, Math.hypot(s.points[a * 2] - s.points[b * 2], s.points[a * 2 + 1] - s.points[b * 2 + 1]));
  }
  assert.ok(worst <= 10.0001);
});

test('the smallest rectangle round a tilted box finds its sides', () => {
  const a = 0.5, c = Math.cos(a), s = Math.sin(a);
  const pts = [[0, 0], [20, 0], [20, 8], [0, 8]].map(([x, z]) => [x * c - z * s, x * s + z * c]);
  const r = boundingRectangle([...pts, pts[0]]);
  assert.ok(Math.abs(r.w - 20) < 1e-6 && Math.abs(r.d - 8) < 1e-6);
});

test('Grand Rapids builds: the river is cut, the buildings stand, nothing is NaN', () => {
  const t0 = Date.now();
  const { builder, terrain } = buildCity(load());
  const ms = Date.now() - t0;
  assert.ok(terrain.waterLevel !== null && terrain.waterLevel > -10 && terrain.waterLevel < 40, `water level ${terrain.waterLevel}`);
  assert.ok(builder.triangles > 100000, `${builder.triangles} triangles`);
  assert.ok(builder.solid.length / 9 > 100000);
  for (const p of builder.parts.values()) for (const k of ['pos', 'nor', 'uv', 'col']) for (const v of p[k]) assert.ok(Number.isFinite(v), `${p.material} ${k}`);
  for (const v of builder.solid) assert.ok(Number.isFinite(v));
  console.log(`built in ${ms} ms: ${builder.triangles} drawn, ${builder.solid.length / 9} solid, ${builder.parts.size} parts, water ${terrain.waterLevel.toFixed(1)} m`);
});

test('every bridge clears what it crosses, and the ground it stands on is level with its approach', () => {
  const data = load();
  const { terrain } = buildCity(data);
  const sky = skywalks(data.roads, buildingIndex(data.buildings));
  const decks = profiles(data.roads, terrain, sky);
  assert.ok(decks.size > 50, `${decks.size} bridged roads`);
  let raised = 0, steep = 0;
  for (const [, p] of decks) {
    for (let i = 0; i < p.y.length; i++) {
      assert.ok(Number.isFinite(p.y[i]) && p.y[i] >= p.ground[i] - 1e-6, 'a deck is never under the ground');
      if (p.y[i] - p.ground[i] > 3.5) raised++;
      if (i && Math.abs(p.y[i] - p.y[i - 1]) / 5 > 0.2 && Math.abs(p.ground[i] - p.ground[i - 1]) / 5 < 0.1) steep++;
    }
  }
  assert.ok(raised > 100, `${raised} points of deck stand over something`);
  assert.equal(steep, 0, 'no deck jumps up a step where the ground has none');
});

test('there is one Blue Bridge, and the skywalks are tubes that stay off the ground', () => {
  const data = load();
  const { bridges } = buildCity(data);
  assert.equal(bridges.filter((b) => b.blue).length, 1);
  const sky = skywalks(data.roads, buildingIndex(data.buildings));
  assert.ok(sky.size >= 10, `${sky.size} skywalks`);
  assert.ok([...sky].some((r) => /skywalk/i.test(r.name ?? '')));
  for (const b of bridges) assert.ok(!sky.has(b.road), 'a skywalk is not laid as a bridge');
});

test('a ball can roll under every overpass', async () => {
  const { createBall, placeBall, stepBall, World } = await import('madness-engine/physics');
  const { cityWorld } = await import('../src/city/scene.js');
  const data = load();
  const city = buildCity(data);
  const world = cityWorld(World, city.builder.solid, city.bounds, city.builder.trunks);
  const decks = profiles(data.roads, city.terrain, skywalks(data.roads, buildingIndex(data.buildings)));
  let tried = 0, stuck = 0;
  for (const [road, p] of decks) {
    if (road.class === 'footway' || road.class === 'path') continue;
    for (let i = 1; i < p.pts.length - 1; i += 6) {
      if (p.y[i] - p.ground[i] < 3.5 || !p.open[i]) continue;
      const [x, z] = p.pts[i], dx = p.pts[i + 1][0] - p.pts[i - 1][0], dz = p.pts[i + 1][1] - p.pts[i - 1][1], l = Math.hypot(dx, dz);
      if (city.terrain.waterLevel !== null && city.terrain.heightAt(x, z) < city.terrain.waterLevel + 1) continue;
      const ball = createBall();
      placeBall(ball, (x - city.bounds.x0) / 4, city.terrain.heightAt(x, z) / 4 + 0.55, (z - city.bounds.z0) / 4);
      for (let k = 0; k < 40; k++) stepBall(ball, world, 0, 0, 1 / 60, {});
      const x0 = ball.x, z0 = ball.z;
      for (let k = 0; k < 240; k++) stepBall(ball, world, -dz / l, dx / l, 1 / 60, { topSpeed: 12 });
      tried++;
      if (Math.hypot(ball.x - x0, ball.z - z0) * 4 < 12) stuck++;
    }
  }
  assert.ok(tried > 30, `${tried} tried`);
  assert.ok(stuck / tried < 0.05, `${stuck} of ${tried} stuck under a bridge`);
});

test('no tree stands in a roadway, on a railway or in a building', async () => {
  const { blockedBy, plant } = await import('../src/city/trees.js');
  const data = load();
  const { terrain } = buildCity(data);
  const blocked = blockedBy(data.roads, buildingIndex(data.buildings));
  const { Builder } = await import('../src/city/builder.js');
  const b = new Builder();
  const planted = plant(b, terrain, data.trees, { blocked });
  assert.ok(planted > 5000 && planted < data.trees.length, `${planted} of ${data.trees.length} planted`);
  for (const [x, z, , , , , , , ] of data.trees) if (blocked(x, z)) continue;
  const kept = data.trees.filter(([x, z]) => !blocked(x, z)).length;
  assert.equal(planted, kept);
});

test('a ball put on a bridge rolls along it and does not fall through', async () => {
  const { createBall, placeBall, stepBall, World } = await import('madness-engine/physics');
  const { cityWorld } = await import('../src/city/scene.js');
  const { WALKS } = await import('../src/city/bridges.js');
  const { widthOf } = await import('../src/city/ground.js');
  const data = load();
  const city = buildCity(data);
  const world = cityWorld(World, city.builder.solid, city.bounds, city.builder.trunks);
  const decks = profiles(data.roads, city.terrain, skywalks(data.roads, buildingIndex(data.buildings)));
  let tried = 0; const fell = [];
  const b = city.bounds, inMap = ([x, z]) => x > b.x0 + 60 && x < b.x1 - 60 && z > b.z0 + 60 && z < b.z1 - 60;
  for (const [road, p] of decks) {
    // A neighboring tile's road (drawn there, not here), or one whose deck runs off downtown's map, is that tile's to test.
    if (WALKS.has(road.class) || road.ctx) continue;
    const high = p.pts.map((_, i) => i).filter((i) => p.y[i] - p.ground[i] > 3 && inMap(p.pts[i]));
    if (!high.length) continue;
    for (const dir of [1, -1]) {
      const i0 = high[Math.floor(high.length / 2)], j = Math.max(0, Math.min(p.pts.length - 1, i0 + dir * 2));
      const a = p.pts[i0], b = p.pts[j], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const ball = createBall();
      placeBall(ball, (a[0] - city.bounds.x0) / 4, p.y[i0] / 4 + 0.6, (a[1] - city.bounds.z0) / 4);
      // Through the deck: over it and on it one moment, well under it the next. (Rolled off its side where it runs at grade, the ball may go down a bank and under it.)
      let through = false, onAt = 0;
      for (let k = 0; k < 600; k++) {
        stepBall(ball, world, (b[0] - a[0]) / l, (b[1] - a[1]) / l, 1 / 60, { topSpeed: 12 });
        const mx = ball.x * 4 + city.bounds.x0, mz = ball.z * 4 + city.bounds.z0;
        let bi = 0, bd = Infinity;
        p.pts.forEach(([x, z], n) => { const dd = (x - mx) ** 2 + (z - mz) ** 2; if (dd < bd) { bd = dd; bi = n; } });
        const over = bd < (widthOf(road) / 2 - 0.5) ** 2, gap = ball.y * 4 - p.y[bi];
        if (over && gap < -2.5 && k - onAt < 20) through = true;
        if (over && gap > -1) onAt = k;
      }
      tried++;
      if (through) fell.push(`${road.name ?? road.class} at ${Math.round(a[0])},${Math.round(a[1])}`);
    }
  }
  assert.ok(tried > 60, `${tried} tried`);
  assert.deepEqual(fell, [], `fell through: ${fell.join('; ')}`);
});

test('a ball rolls along the streets, over their kerbs', async () => {
  const { createBall, placeBall, stepBall, World } = await import('madness-engine/physics');
  const { cityWorld } = await import('../src/city/scene.js');
  const { sampleLine } = await import('../src/city/geometry.js');
  const data = load();
  const city = buildCity(data);
  const world = cityWorld(World, city.builder.solid, city.bounds, city.builder.trunks);
  const streets = data.roads.filter((r) => ['primary', 'secondary', 'tertiary', 'residential'].includes(r.class) && r.subtype === 'road' && !r.flags?.some((f) => f.values?.includes('is_bridge')) && Math.abs(r.line[0][0]) < 1100);
  let tried = 0, stuck = 0;
  for (const r of streets.filter((_, i) => i % Math.ceil(streets.length / 120) === 0)) {
    const pts = sampleLine(r.line, 4);
    if (pts.length < 14) continue;
    const i = Math.floor(pts.length / 2) - 3, a = pts[i], b = pts[i + 6], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const ball = createBall();
    placeBall(ball, (a[0] - city.bounds.x0) / 4, city.terrain.heightAt(a[0], a[1]) / 4 + 0.7, (a[1] - city.bounds.z0) / 4);
    for (let k = 0; k < 40; k++) stepBall(ball, world, 0, 0, 1 / 60, {});
    const x0 = ball.x, z0 = ball.z;
    for (let k = 0; k < 240; k++) stepBall(ball, world, (b[0] - a[0]) / l, (b[1] - a[1]) / l, 1 / 60, { topSpeed: 12 });
    tried++;
    if (Math.hypot(ball.x - x0, ball.z - z0) * 4 < 20) stuck++;
  }
  assert.ok(tried > 60, `${tried} tried`);
  assert.ok(stuck / tried < 0.04, `${stuck} of ${tried} stuck on a street`);
});

test("a bar's signs, its board and its blade, face out and read the right way from where they are seen", async () => {
  const { Builder } = await import('../src/city/builder.js');
  const { signs } = await import('../src/city/storefronts.js');
  const terrain = { heightAt: () => 0 };
  for (const [A, B, n] of [[[0, 0], [12, 0], [0, 1]], [[0, 0], [12, 0], [0, -1]], [[0, 0], [0, 12], [1, 0]], [[3, 3], [10, 10], [-0.707, 0.707]]]) {
    const b = new Builder();
    signs(b, terrain, [{ name: 'The Pyramid Scheme', kind: 'venue', b: {}, A, B, n, t0: 2, t1: 6, L: Math.hypot(B[0] - A[0], B[1] - A[1]), room: 12, slot: 0, used: 0.6 }], 'k', () => 0);
    const { pos: P, uv: U, nor: N } = b.finish().find((p) => p.material === 'sign:k');
    let blades = 0;
    for (let t = 0; t < P.length / 9; t++) {
      const v = (i) => [P[t * 9 + i * 3], P[t * 9 + i * 3 + 1], P[t * 9 + i * 3 + 2]], uv = (i) => [U[t * 6 + i * 2], U[t * 6 + i * 2 + 1]];
      const nrm = [N[t * 9], N[t * 9 + 1], N[t * 9 + 2]];
      const [a, bb, c] = [v(0), v(1), v(2)];
      const e1 = bb.map((q, i) => q - a[i]), e2 = c.map((q, i) => q - a[i]);
      const cross = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
      assert.ok(cross[0] * nrm[0] + cross[1] * nrm[1] + cross[2] * nrm[2] > 0, 'wound to face where it is meant to');
      // In the viewer's terms: right (nz, -nx) and up; how u and v change across the face.
      const right = [nrm[2], 0, -nrm[0]];
      const R = (e) => e[0] * right[0] + e[2] * right[2], Y = (e) => e[1];
      const det = R(e1) * Y(e2) - R(e2) * Y(e1);
      const du = [uv(1)[0] - uv(0)[0], uv(2)[0] - uv(0)[0]], dv = [uv(1)[1] - uv(0)[1], uv(2)[1] - uv(0)[1]];
      const uRight = (du[0] * Y(e2) - du[1] * Y(e1)) / det, uUp = (R(e1) * du[1] - R(e2) * du[0]) / det;
      const vRight = (dv[0] * Y(e2) - dv[1] * Y(e1)) / det;
      if (Math.abs(uUp) > Math.abs(uRight)) { blades++; assert.ok(uUp > 0 && vRight < 0, 'a blade reads upward, the tops of its letters to the left'); }
      else assert.ok(uRight > 0, 'a board reads left to right');
    }
    assert.ok(blades >= 4, 'a venue has a blade, lettered both sides');
  }
});

test("a shop's sign faces the street and reads left to right from it", async () => {
  const { Builder } = await import('../src/city/builder.js');
  const { signs } = await import('../src/city/storefronts.js');
  for (const [A, B, n] of [[[0, 0], [10, 0], [0, 1]], [[0, 0], [10, 0], [0, -1]], [[0, 0], [0, 10], [1, 0]], [[0, 0], [0, 10], [-1, 0]], [[0, 0], [7, 7], [0.707, -0.707]]]) {
    const b = new Builder();
    signs(b, null, [{ name: 'Yesterdog', kind: 'food', b: {}, A, B, n, t0: 2, t1: 6, slot: 0, used: 0.5 }], 'k', () => 0);
    const { pos: P, uv: U } = b.finish().find((p) => p.material === 'sign:k');
    const e1 = [P[3] - P[0], P[4] - P[1], P[5] - P[2]], e2 = [P[6] - P[0], P[7] - P[1], P[8] - P[2]];
    // Wound counter-clockwise seen from outside the wall, so it is drawn from the street and not from within.
    assert.ok((e1[1] * e2[2] - e1[2] * e2[1]) * n[0] + (e1[0] * e2[1] - e1[1] * e2[0]) * n[1] > 0, `faces out along ${n}`);
    // Its text runs toward the right hand of someone in the street looking at it.
    assert.ok((U[2] - U[0]) * ((P[3] - P[0]) * n[1] - (P[5] - P[2]) * n[0]) > 0, `reads left to right along ${n}`);
  }
});

test('a skywalk shows all four sides from outside: each panel wound to face out', async () => {
  const { Builder } = await import('../src/city/builder.js');
  const { lay } = await import('../src/city/ground.js');
  const terrain = { heightAt: () => 0, over: (x, z, lift) => lift, rawAt: () => 0, waterLevel: null };
  const road = { id: 'sky', subtype: 'road', class: 'footway', line: [[0, 0], [40, 0]] };
  const b = new Builder();
  lay(b, terrain, [road], { sky: new Set([road]) });
  const steel = b.finish().filter((p) => p.material === 'prop:steel');
  // Every triangle's winding agrees with the normal it was given; and outward ones face all four ways.
  const facing = new Set();
  for (const { pos: P, nor: N } of steel) for (let t = 0; t < P.length / 9; t++) {
    const v = (i) => [P[t * 9 + i * 3], P[t * 9 + i * 3 + 1], P[t * 9 + i * 3 + 2]];
    const [a, bb, c] = [v(0), v(1), v(2)], n = [N[t * 9], N[t * 9 + 1], N[t * 9 + 2]];
    const e1 = bb.map((q, i) => q - a[i]), e2 = c.map((q, i) => q - a[i]);
    const cross = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    assert.ok(cross[0] * n[0] + cross[1] * n[1] + cross[2] * n[2] > 0, 'wound as it faces');
    // Outward (away from the walkway's middle line, z = 0, y = SKY + 1.6 or so).
    const mid = [(a[0] + bb[0] + c[0]) / 3, (a[1] + bb[1] + c[1]) / 3, (a[2] + bb[2] + c[2]) / 3];
    if (n[2] * mid[2] > 0.5) facing.add(n[2] > 0 ? 'south' : 'north');
    if (n[1] > 0.5 && mid[1] > 5) facing.add('up');
    if (n[1] < -0.5 && mid[1] < 8) facing.add('down');
  }
  for (const side of ['north', 'south', 'up', 'down']) assert.ok(facing.has(side), `a face toward the ${side}`);
});

test('the station canopy shows its white top from above and its underside from below', async () => {
  const { stationCanopy } = await import('../src/city/transit.js');
  const { Builder } = await import('../src/city/builder.js');
  const builder = new Builder();
  const b = { rings: [[[0, 0], [30, 0], [30, 120], [0, 120], [0, 0]]] };
  stationCanopy(builder, { heightAt: () => 200 }, b);
  for (const [mat, sign] of [['prop:canopy', 1], ['prop:canopy-under', -1]]) {
    let parts = 0;
    for (const p of builder.parts.values()) {
      if (p.material !== mat) continue;
      const pos = p.pos.data, nor = p.nor.data;
      for (let i = 0; i < p.pos.length; i += 9) {
        const P = (k) => [pos[i + k * 3], pos[i + k * 3 + 1], pos[i + k * 3 + 2]];
        const [a, bb, c] = [P(0), P(1), P(2)];
        const x = bb.map((v, k) => v - a[k]), y = c.map((v, k) => v - a[k]);
        const up = x[2] * y[0] - x[0] * y[2];
        assert.ok(up * sign > 0, `${mat} faces ${sign > 0 ? 'up' : 'down'}`);
        assert.ok(nor[i + 1] * sign > 0, `${mat}'s normal ${sign > 0 ? 'up' : 'down'}`);
        parts++;
      }
    }
    assert.ok(parts > 50, `${parts} triangles of ${mat}`);
  }
});

test('nothing of the ground is left open under paint: grass painted over a pavement is drawn, not dropped as floating', async () => {
  const edits = (await import('../src/city/edits.baked.js')).default;
  // Grass painted by hand over a street's pavements and a lot, as well as the patches baked.
  const extra = [{ kind: 'paint', material: 'ground:lawn', ring: [[-310, -275], [-290, -275], [-290, -255], [-310, -255]], id: 'lawn-over-pavement' },
    // A lot poured over the grass and a sidewalk, and cement over a street's edge.
    { kind: 'paint', material: 'road:lot', ring: [[-420, -120], [-380, -120], [-380, -90], [-420, -90]], id: 'lot-over-lawn' },
    { kind: 'paint', material: 'road:sidewalk', ring: [[-200, 40], [-170, 40], [-170, 60], [-200, 60]], lift: 0.25, id: 'cement-over-street' }];
  const { builder, terrain } = buildCity({ ...load(), edits: [...edits, ...extra] });
  const B = 8, grid = new Map();
  for (const p of builder.finish()) {
    const a = p.pos;
    for (let k = 0; k < a.length; k += 9) {
      const d = (a[k + 3] - a[k]) * (a[k + 8] - a[k + 2]) - (a[k + 5] - a[k + 2]) * (a[k + 6] - a[k]);
      if (d >= -1e-9) continue;
      const mx = (a[k] + a[k + 3] + a[k + 6]) / 3, mz = (a[k + 2] + a[k + 5] + a[k + 8]) / 3, my = (a[k + 1] + a[k + 4] + a[k + 7]) / 3;
      if (Math.abs(my - terrain.heightAt(mx, mz)) > 1.5) continue;
      const t = [a[k], a[k + 2], a[k + 3], a[k + 5], a[k + 6], a[k + 8], d];
      for (let gz = Math.floor(Math.min(a[k + 2], a[k + 5], a[k + 8]) / B); gz <= Math.floor(Math.max(a[k + 2], a[k + 5], a[k + 8]) / B); gz++)
        for (let gx = Math.floor(Math.min(a[k], a[k + 3], a[k + 6]) / B); gx <= Math.floor(Math.max(a[k], a[k + 3], a[k + 6]) / B); gx++) {
          const key = gx * 100000 + gz;
          (grid.get(key) ?? grid.set(key, []).get(key)).push(t);
        }
    }
  }
  const covered = (x, z) => (grid.get(Math.floor(x / B) * 100000 + Math.floor(z / B)) ?? []).some(([ax, az, bx, bz, cx, cz, d]) => {
    const u = ((bx - x) * (cz - z) - (bz - z) * (cx - x)) / d, v = ((cx - x) * (az - z) - (cz - z) * (ax - x)) / d;
    return u >= -1e-7 && v >= -1e-7 && 1 - u - v >= -1e-7;
  });
  let open = 0, seen = 0;
  for (const e of [...edits, ...extra]) {
    if (e.kind !== 'paint' || e.plane) continue;
    const r = e.parts?.[0]?.[0] ?? e.rings?.[0] ?? e.ring, xs = r.map((p) => p[0]), zs = r.map((p) => p[1]);
    if (Math.abs(xs[0]) > 1400 || Math.abs(zs[0]) > 1050) continue;
    for (let z = Math.min(...zs); z <= Math.max(...zs); z += 0.5) for (let x = Math.min(...xs); x <= Math.max(...xs); x += 0.5) {
      seen++;
      if (!covered(x + 0.013, z + 0.017)) open++;
    }
  }
  assert.ok(seen > 5000, `${seen} points looked at`);
  assert.equal(open, 0, `${open} points under paint with nothing drawn (the water under the city shows there)`);
});
