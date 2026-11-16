import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { styleOf } from '../src/city/buildings.js';
import { kindOf } from '../src/city/looks.js';

const path = (p) => new URL(`../public/${p}`, import.meta.url);
const USES = ['house', 'townhouse', 'apartments', 'office', 'shop', 'restaurant', 'bar', 'hotel', 'church', 'school', 'university', 'hospital', 'civic', 'industrial', 'warehouse', 'garage', 'parking', 'shed', 'stadium', 'station', 'mixed'];
const FROM = ['named', 'map', 'places', 'parcel', 'landuse', 'shape'];
const CONF = { named: 'high', map: 'high', places: 'mid', parcel: 'mid', landuse: 'mid', shape: 'low' };
const fetched = existsSync(path('metro/index.json'));

function* buildings() {
  for (const b of JSON.parse(readFileSync(path('data/buildings.json')))) yield b;
  if (!fetched) return;
  for (const f of readdirSync(path('metro/'))) {
    if (!/^t\d+_\d+\.json$/.test(f)) continue;
    for (const b of JSON.parse(readFileSync(path(`metro/${f}`))).buildings) yield b;
  }
}

test('every building, downtown and the tiles, has a use, where it came from and how sure', () => {
  let n = 0;
  const from = {};
  for (const b of buildings()) {
    n++;
    assert.ok(USES.includes(b.use), `${b.id}: use ${b.use}`);
    assert.ok(FROM.includes(b.useFrom), `${b.id}: useFrom ${b.useFrom}`);
    assert.equal(b.useConfidence, CONF[b.useFrom], `${b.id}: confidence ${b.useConfidence} for ${b.useFrom}`);
    from[b.useFrom] = (from[b.useFrom] ?? 0) + 1;
  }
  assert.ok(n > 3000);
  // The assessors' parcels, not a guess from the shape, say what most of them are.
  if (fetched) assert.ok((from.shape ?? 0) / n < 0.05, `shape guessed ${from.shape} of ${n}`);
});

test('a use that the map and the businesses agree on is not a guess: churches, schools, bars', () => {
  const seen = new Set();
  for (const b of buildings()) if (b.useFrom === 'map' && b.class) seen.add(`${b.class}>${b.use}`);
  for (const [cls, use] of [['church', 'church'], ['school', 'school'], ['hospital', 'hospital'], ['garage', 'garage'], ['apartments', 'apartments']]) {
    if ([...seen].some((s) => s.startsWith(`${cls}>`))) assert.ok(seen.has(`${cls}>${use}`), `${cls} is not ${use}`);
  }
});

test('styles read `use`: each kind of building has a look of its own, whatever the map called it', () => {
  assert.equal(kindOf({ use: 'shop', class: 'house' }), 'retail');
  assert.equal(kindOf({ class: 'house' }), 'house');
  const look = (use, h = 7, area = 200, id = 'x') => JSON.stringify(styleOf({ id, use }, h, area));
  // Two buildings of one kind are alike in kind; of two kinds, not.
  const kinds = ['house', 'townhouse', 'apartments', 'shop', 'restaurant', 'bar', 'office', 'hotel', 'church', 'school', 'university', 'hospital', 'civic', 'industrial', 'warehouse', 'garage', 'shed', 'parking'];
  const seen = new Map();
  for (const use of kinds) {
    const s = look(use, use === 'office' || use === 'hotel' ? 20 : use === 'garage' || use === 'shed' ? 3 : 8, 300);
    assert.ok(!seen.has(s), `${use} looks as ${seen.get(s)}`);
    seen.set(s, use);
  }
  assert.equal(styleOf({ id: 'a', use: 'church' }, 12, 500).wall, 'sandstone');
  assert.equal(styleOf({ id: 'c', use: 'warehouse' }, 8, 4000).plain, 'block');
  assert.equal(styleOf({ id: 'c', use: 'industrial' }, 8, 4000).plain, 'corrugated');
  assert.equal(styleOf({ id: 'd', use: 'shop' }, 8, 300).base, 'shop');
  assert.equal(styleOf({ id: 'e', use: 'garage' }, 3, 40).plain, 'block');
  // With no `use` a building is styled by its class, as before.
  assert.ok(styleOf({ id: 'f', class: 'house' }, 7, 120).wall);
});

test('no small square building is a house: a lot of them are detached garages', () => {
  const area = (r) => { const p = r[0]; let a = 0; for (let i = 0; i < p.length - 1; i++) a += p[i][0] * p[i + 1][1] - p[i + 1][0] * p[i][1]; return Math.abs(a) / 2; };
  let garages = 0, small = 0;
  for (const b of buildings()) {
    const a = area(b.rings);
    // (Where the map itself says house, it is left as the map has it.)
    if (a < 45) { small++; if (b.useFrom !== 'map' && b.useFrom !== 'named') assert.notEqual(b.use, 'house', `${b.id}: a ${a.toFixed(0)} m² house`); }
    if (b.use === 'garage') garages++;
  }
  assert.ok(small > 0 && garages > 0);
});
