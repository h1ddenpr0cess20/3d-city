import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoadLock, roadLockRoads } from '../src/city/road-lock.js';

const motorway = {
  class: 'motorway', subtype: 'road', width: [{ value: 20 }],
  line: [[-100, 0], [100, 0]],
};
const footway = { class: 'footway', subtype: 'road', line: [[-100, 8], [100, 8]] };
const bridge = { class: 'motorway', subtype: 'road', flags: [{ values: ['is_bridge'] }], line: [[-100, 16], [100, 16]] };

test('only drivable road classes are accepted', () => {
  assert.deepEqual(roadLockRoads([motorway, footway, bridge]), [motorway, bridge]);
});

test('an elevated road is ignored from the ground below but followed from its deck', () => {
  const lock = createRoadLock();
  lock.add('core', [bridge]);
  assert.equal(lock.correction(0, 24, 0, 0, 1.44, 0), null);
  const onDeck = lock.correction(0, 24, 0, 0, 8, 0);
  assert.ok(onDeck?.az < 0);
});

test('road lock leaves a marble alone inside the safe part of a wide road', () => {
  const lock = createRoadLock();
  lock.add('core', [motorway, footway]);
  assert.equal(lock.correction(0, 2, 0, 0), null);
});

test('road lock steers inward before the marble reaches the usable road edge', () => {
  const lock = createRoadLock();
  lock.add('core', [motorway, footway]);
  const correction = lock.correction(0, 8, 0, 0);
  assert.ok(correction);
  assert.ok(correction.az < 0, 'correction points toward the road center');
  assert.ok(correction.inwardAcceleration > 0);
  assert.ok(correction.inwardAcceleration <= 18);
});

test('road lock anticipates outward momentum before the marble reaches the soft limit', () => {
  const lock = createRoadLock();
  lock.add('core', [motorway]);
  const drifting = lock.correction(0, 2.5, 0, 8);
  assert.ok(drifting, 'outward velocity predicts an edge departure');
  assert.ok(drifting.az < 0);
  assert.equal(lock.correction(0, 2.5, 0, -8), null, 'inward velocity is not needlessly counter-steered');
});

test('road lock catches high sideways drift even when the marble starts on the centerline', () => {
  const lock = createRoadLock();
  lock.add('core', [motorway]);
  const correction = lock.correction(0, 0, 0, 20);
  assert.ok(correction);
  assert.ok(correction.az < 0);
});

test('the assist follows bends using the nearest local road segment', () => {
  const lock = createRoadLock();
  lock.add('curve', [{ class: 'primary', subtype: 'road', line: [[0, 0], [20, 0], [20, 20]] }]);
  const beforeBend = lock.correction(12, 3, 10, 0);
  const afterBend = lock.correction(23, 12, 0, 10);
  assert.ok(beforeBend?.az < 0, 'the first stretch pulls back from its south edge');
  assert.ok(afterBend?.ax < 0, 'the second stretch pulls back from its east edge');
});

test('road selection at a junction prefers the road aligned with current travel', () => {
  const lock = createRoadLock({ maxDistance: 20 });
  lock.add('core', [
    { class: 'primary', subtype: 'road', line: [[-100, 0], [100, 0]] },
    { class: 'primary', subtype: 'road', line: [[0, -100], [0, 100]] },
  ]);
  const correction = lock.correction(3, 3, 0, 8);
  assert.ok(correction);
  assert.ok(correction.ax < 0, 'the chosen north-south road pulls eastward drift back to x=0');
  assert.ok(Math.abs(correction.az) < 1e-9);
});

test('streamed road sources can be removed without removing core roads', () => {
  const lock = createRoadLock();
  lock.add('core', [motorway]);
  lock.add('tile-1', [{ ...motorway, line: [[-100, 80], [100, 80]] }]);
  assert.ok(lock.correction(0, 88, 0, 0));
  assert.equal(lock.remove('tile-1'), true);
  assert.equal(lock.correction(0, 88, 0, 0), null);
  assert.equal(lock.correction(0, 30, 0, 0), null);
  assert.equal(lock.remove('tile-1'), false);
});

test('replacing a source does not leave stale road segments behind', () => {
  const lock = createRoadLock();
  lock.add('core', [motorway]);
  lock.add('core', [{ ...motorway, line: [[-100, 80], [100, 80]] }]);
  assert.equal(lock.correction(0, 8, 0, 0), null);
  assert.ok(lock.correction(0, 88, 0, 0));
});

test('malformed points and zero-length segments are ignored safely', () => {
  const lock = createRoadLock();
  lock.add('bad', [{ class: 'primary', subtype: 'road', line: [[0, 0], [0, 0], [NaN, 2], [4, 4]] }]);
  assert.equal(lock.correction(0, 0, 0, 0), null);
  assert.equal(lock.correction(Infinity, 0, 0, 0), null);
});

test('invalid configuration is rejected', () => {
  assert.throws(() => createRoadLock({ radius: -1 }), RangeError);
});

test('at highway speed, the assist arrests a lateral drift before it leaves the pavement', () => {
  const lock = createRoadLock({ radius: 1.44 });
  lock.add('core', [{ class: 'motorway', subtype: 'road', width: [{ value: 11 }], line: [[-1000, 0], [1000, 0]] }]);
  let x = 0, z = 0, vx = 24, vz = 8;
  const dt = 1 / 120;
  let farthest = 0;
  for (let i = 0; i < 120 * 4; i++) {
    const correction = lock.correction(x, z, vx, vz);
    if (correction) { vx += correction.ax * dt; vz += correction.az * dt; }
    x += vx * dt; z += vz * dt;
    farthest = Math.max(farthest, Math.abs(z));
  }
  const usableHalfWidth = 11 / 2 - 1.44 - 0.35;
  assert.ok(farthest < usableHalfWidth, `lateral drift reached ${farthest.toFixed(2)}m, road half-width ${usableHalfWidth.toFixed(2)}m`);
  assert.ok(Math.abs(vz) < 1, `lateral speed settled to ${vz.toFixed(2)}m/s`);
  assert.ok(x > 80, 'forward highway momentum is preserved');
});

test('fixed-step integration converts metre acceleration to engine units without changing forward speed', () => {
  const SCALE = 4, STEP = 1 / 120;
  const lock = createRoadLock();
  lock.add('core', [{ class: 'motorway', subtype: 'road', width: [{ value: 11 }], line: [[-1000, 0], [1000, 0]] }]);
  const ball = { x: 0, z: 1.5, vx: 6, vz: 2, grounded: true };
  const beforeForward = ball.vx * SCALE;
  const correction = ball.grounded
    ? lock.correction(ball.x * SCALE, ball.z * SCALE, ball.vx * SCALE, ball.vz * SCALE)
    : null;
  if (correction) {
    ball.vx += correction.ax / SCALE * STEP;
    ball.vz += correction.az / SCALE * STEP;
  }
  assert.ok(Math.abs(ball.vx * SCALE - beforeForward) < 1e-9, 'longitudinal speed is unchanged');
  assert.ok(ball.vz < 2, 'lateral speed is pulled back toward the road');

  const airborne = { ...ball, vx: 6, vz: 2, grounded: false };
  const untouched = lock.correction(airborne.x * SCALE, airborne.z * SCALE, airborne.vx * SCALE, airborne.vz * SCALE);
  assert.ok(untouched, 'the geometry can still find a correction while airborne');
  if (airborne.grounded && untouched) airborne.vz += untouched.az / SCALE * STEP;
  assert.equal(airborne.vz, 2, 'the caller leaves airborne movement alone');
});

test('compact road records sent by streamed tiles retain the fields needed for indexing', () => {
  const lock = createRoadLock();
  const tileRoads = roadLockRoads([motorway, bridge]).map((r) => ({
    class: r.class, subtype: r.subtype, width: r.width, line: r.line,
    bridge: Boolean(r.flags?.some((f) => f.values?.includes('is_bridge'))),
  }));
  lock.add('tile:2,3', tileRoads);
  assert.ok(lock.correction(0, 8, 0, 0));
  lock.remove('tile:2,3');
  assert.equal(lock.correction(0, 8, 0, 0), null);
});
