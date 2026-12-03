import test from 'node:test';
import assert from 'node:assert/strict';
import { WALK_OUT, walkStreets } from '../src/city/streets.js';

const road = (line, cls, extra = {}) => ({ line, subtype: 'road', class: cls, subclass: null, flags: null, level: null, width: null, name: null, ...extra });
const walk = (line) => road(line, 'footway', { subclass: 'sidewalk' });
test('a street is given sidewalks tight against its curbs where the map has them, and the map\'s loose ones go', () => {
  // A residential street (7 m wide) along z = 0, the map's sidewalk 8 m off it on the south side only.
  const street = road([[0, 0], [100, 0]], 'residential');
  const out = walkStreets([street, walk([[0, 8], [100, 8]])]);
  const laid = out.filter((r) => r.walkOf);
  assert.equal(laid.length, 1, 'one side only');
  assert.ok(laid[0].line.every(([, z]) => Math.abs(z - (3.5 + WALK_OUT)) < 0.01), `laid at ${JSON.stringify(laid[0].line)}`);
  assert.equal(out.filter((r) => r.subclass === 'sidewalk' && !r.walkOf).length, 0, 'the map\'s sidewalk is taken out');
  // Downtown: both sides, whatever the map has.
  assert.equal(walkStreets([street], { both: () => true }).filter((r) => r.walkOf).length, 2);
  // A walk across a lot, away from any street, is kept.
  const lotWalk = walk([[20, 60], [80, 60]]);
  assert.ok(walkStreets([street, lotWalk]).includes(lotWalk));
});

test('a divided road has no sidewalk in its median, and a street running on round a bend has its sidewalks meet', () => {
  const a = road([[0, -6], [100, -6]], 'primary'), b = road([[100, 6], [0, 6]], 'primary');
  const laid = walkStreets([a, b], { both: () => true }).filter((r) => r.walkOf);
  assert.equal(laid.length, 2);
  for (const w of laid) assert.ok(w.line.every(([, z]) => Math.abs(z) > 10), 'outside the carriageways');
  // Two pieces of a street meeting at a bend: their sidewalks on the outside of it end at one point.
  const p = road([[0, 0], [50, 0]], 'residential'), q = road([[50, 0], [80, 30]], 'residential');
  const w = walkStreets([p, q], { both: () => true }).filter((r) => r.walkOf);
  const ends = w.flatMap((r) => [r.line[0], r.line.at(-1)]);
  const at = (x, z) => ends.filter((e) => Math.hypot(e[0] - x, e[1] - z) < 0.05).length;
  for (const e of w.filter((r) => r.walkOf.road === p).map((r) => r.line.at(-1))) assert.equal(at(e[0], e[1]), 2, `the sidewalks meet at ${e}`);
});
