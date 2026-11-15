import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { buildIndex, parseQuery, search, streetParts } from '../src/addresses.js';

const file = new URL('../public/data/addresses.json', import.meta.url);
const real = existsSync(file) ? buildIndex(JSON.parse(readFileSync(file))) : null;
const tiny = buildIndex({ streets: [
  ['MONROE AVE NW', 'GRAND RAPIDS', [11, 20, 43, 60], [-500, -480, -450, -420], [10, 30, 40, 50]],
  ['MONROE AVE NE', 'GRAND RAPIDS', [11, 400], [-40, -30], [-4400, -4500]],
  ['WEALTHY ST SE', 'GRAND RAPIDS', [100, 140, 220], [175, 200, 260], [940, 880, 870]],
  ['WEALTHY ST SE', 'EAST GRAND RAPIDS', [1577, 1600], [3100, 3120], [910, 960]],
] });

test('an address is read as a number, a street with its kind and direction, and a city', () => {
  const q = parseQuery('300 North Ottawa Avenue, Grand Rapids, MI 49503');
  assert.equal(q.number, 300);
  assert.equal(q.city, 'GRAND RAPIDS');
  assert.deepEqual(streetParts('Monroe Ave NW'), { base: 'MONROE', suffix: 'AVE', dir: 'NW' });
  assert.deepEqual(streetParts('East Beltline Avenue'), { base: 'BELTLINE', suffix: 'AVE', dir: 'E' });
  assert.deepEqual(streetParts('wealthy street'), { base: 'WEALTHY', suffix: 'ST', dir: null });
});

test('an exact number is at its lot; one that is not there is put between its neighbours', () => {
  const [exact] = search(tiny, '43 monroe ave nw');
  assert.equal(exact.kind, 'exact');
  assert.deepEqual([exact.x, exact.z], [-450, 40]);
  const [near] = search(tiny, '30 Monroe Avenue NW');
  assert.equal(near.kind, 'near');
  assert.ok(near.x > -480 && near.x < -450, `x ${near.x}`);
});

test('the direction and the city choose between streets of one name', () => {
  assert.match(search(tiny, '11 Monroe Ave NE')[0].label, /Monroe Ave NE/);
  assert.match(search(tiny, '11 Monroe Ave NW')[0].label, /Monroe Ave NW/);
  assert.match(search(tiny, '1577 Wealthy St, East Grand Rapids')[0].label, /East Grand Rapids/);
});

test('a street alone is its middle; part of a name finds the streets that begin so; nothing is nothing', () => {
  const [street] = search(tiny, 'Wealthy');
  assert.equal(street.kind, 'street');
  assert.ok(search(tiny, 'Mon').length >= 2);
  assert.deepEqual(search(tiny, '42 Nonexistent Rd'), []);
  assert.deepEqual(search(tiny, ''), []);
});

test('real addresses: downtown, the east side, Jenison', { skip: !real && 'no address index' }, () => {
  for (const [q, want] of [['11 Monroe Ave NW', /Monroe Ave NW, Grand Rapids/], ['300 Ottawa Ave NW', /Ottawa Ave NW/], ['929 Wealthy St SE, Grand Rapids', /929 Wealthy St SE/], ['Division Ave', /Division/]]) {
    const [r] = search(real, q);
    assert.ok(r, q);
    assert.match(r.label, want);
    assert.ok(Number.isFinite(r.x) && Number.isFinite(r.z) && Math.abs(r.x) < 40000 && Math.abs(r.z) < 40000, `${q}: ${r.x}, ${r.z}`);
  }
  const t = performance.now();
  for (let i = 0; i < 200; i++) search(real, `${100 + i} Wealthy St`);
  assert.ok(performance.now() - t < 1500, 'a search is quick');
});
