/**
 * Who you are. The physics is always a ball (the player's `radius`, in the engine's 4 m tiles, and its own top speeds);
 * what is drawn on it differs:
 *
 *  - the glass marble (the engine's own),
 *  - the granite rock (`heroes/rock-granite`): the same stone, rolled and squashed on landing,
 *  - Blubber (`heroes/blubber`): the glowing blueberry, which wobbles and breathes as it rolls,
 *  - the human, the woman and the robot (`people`): a real-size person (1.76 m) who walks, runs and stands as the ball moves under
 *    them, turning to face the way they go.
 *
 * Each `make(GFX)` gives an avatar `{ group, update(dt, state) }`; `state` is { x, y, z (the ball's middle, in tiles),
 * vx, vz, vy (tiles a second), grounded, q (its roll), boosting, flying }. A person stands on the ground under the ball
 * (the ball is `radius` over it), at `1 / SCALE` of a tile to the meter.
 *
 * `speeds` are the top speeds a second, in tiles, walking and boosting (`push`, the force); `view` is how far the
 * camera is brought in or out for it (the marble's is 1).
 */
import { createMarble, RADIUS } from 'madness-engine/heroes/marble';
import { createGraniteRock } from 'madness-engine/heroes/rock-granite';
import { createBlubber } from 'madness-classics/heroes/blubber';
import { createHuman, createRobot } from 'madness-engine/people';
import { createElectricCar, createElectricBus, createFreighter } from 'madness-classics/vehicles';
import { SCALE } from './city/config.js';

const TAU = Math.PI * 2;
/** How a person's shoes stand in the ball: its radius, in tiles (0.56 m). */
const PERSON_RADIUS = 0.14;

const wrap = (a) => ((a + Math.PI) % TAU + TAU) % TAU - Math.PI;

/** A person who walks as the ball moves: the clip from how fast (m/s), their phase kept so the stride does not jump. */
function person(make, { tint } = {}) {
  return (GFX) => {
    const who = make(GFX);
    const group = new GFX.Group();
    const body = who.group;
    // One engine unit is a meter for people, a tile (4 m) here.
    body.scale.setScalar(1 / SCALE);
    group.add(body);
    body.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = false; } });
    let yaw = 0, time = 0, air = 0, stride = 0, clip = 'idle', from = null, mix = 1;  // `from`: the clip being faded out
    who.pose({ clip: 'idle', t: 0, time: 0 });
    /** The engine's walk and run go through a stride at `time` x 9 and x 15 (radians): one stride is kept for both and
     * handed to each as its own time, so going from one to the other does not jump the legs to another point of it. */
    const RATE = { walk: 9, run: 15 };
    const stateOf = (c) => ({ clip: c, t: c === 'jump' || c === 'leap' ? 0.42 : time, time: RATE[c] ? stride / RATE[c] : time, speed: 1 });
    return {
      group,
      who,
      update(dt, st) {
        const mps = Math.hypot(st.vx, st.vz) * SCALE;
        // Face the way they go (not when standing still), turning quickly but not instantly.
        if (st.ix || st.iz) {
          const want = Math.atan2(st.ix, st.iz);
          yaw += wrap(want - yaw) * Math.min(1, dt * 14);
        }
        air = st.grounded ? 0 : air + dt;
        // Walk to about 3 m/s, run beyond (with a little room either side, so it does not flick between them at the
        // edge); the stride quickens with the speed (a walk is a stride at 2.4 m/s, a run at 5).
        let next = 'idle', rate = 1;
        if (st.flying) next = 'leap';
        else if (air > 0.3 && st.vy > -4) next = 'jump';
        else if (mps > (clip === 'run' ? 5 : 6)) next = 'run';
        else if (mps > (clip === 'idle' ? 0.5 : 0.3)) next = 'walk';
        if (next === 'run') rate = Math.max(0.6, Math.min(3.4, mps / 5));
        else if (next === 'walk') rate = Math.max(0.5, Math.min(2.4, mps / 2.4));
        // Changing what they do, the old movement is faded into the new over a fifth of a second.
        if (next !== clip) { from = clip; mix = 0; clip = next; }
        time += dt;
        if (RATE[clip]) stride += dt * RATE[clip] * rate;
        mix = Math.min(1, mix + dt / 0.2);
        const now = stateOf(clip);
        if (mix < 1 && from) who.pose({ ...now, from: stateOf(from), mix: mix * mix * (3 - 2 * mix) });
        else { from = null; who.pose(now); }
        group.position.set(st.x, st.y - (st.radius ?? PERSON_RADIUS), st.z);
        group.rotation.y = yaw;
      },
    };
  };
}

/**
 * A person on foot is not a ball: the keys set how fast they go (`walker`), they get to speed and stop within a stride,
 * face the way they are told and are not rolled on by slopes. Walk about 4 m/s (a brisk walk, the city is big), run 8.
 */
const FEET = { walk: 1, boost: 2, push: 0, walker: true };

export const PLAYERS = {
  marble: {
    label: 'Marble', blurb: 'The glass marble with the spark inside. Fast, and it flies off a ramp.',
    radius: RADIUS, speeds: { walk: 12, boost: 24, push: 42 }, drive: { walk: 7, boost: 14, push: 36 }, view: 1,
    make(GFX) {
      const { marble, spin } = createMarble(GFX);
      const group = new GFX.Group();
      group.add(marble);
      return {
        group,
        update(dt, st) {
          marble.position.set(st.x, st.y, st.z);
          spin.quaternion.set(...st.q);
        },
      };
    },
  },
  granite: {
    label: 'Granite rock', blurb: 'The rock: gray granite, heavy, squashing when it lands.',
    radius: RADIUS, speeds: { walk: 11, boost: 22, push: 40 }, drive: { walk: 6.5, boost: 13, push: 34 }, view: 1,
    make(GFX) {
      const rock = createGraniteRock(GFX, { radius: RADIUS * 1.12, color: 'gray' });
      let was = true;
      return {
        group: rock.group,
        update(dt, st) {
          if (st.grounded && !was) rock.knock(Math.min(6, Math.abs(st.vyBefore ?? 0) * 0.6));
          was = st.grounded;
          rock.update(dt, { q: st.q, position: [st.x, st.y, st.z] });
        },
      };
    },
  },
  blubber: {
    label: 'Blubber', blurb: 'The glowing blueberry: it wobbles and breathes as it rolls, and flushes when it speeds up.',
    radius: RADIUS, speeds: { walk: 12, boost: 24, push: 42 }, drive: { walk: 7, boost: 14, push: 36 }, view: 1,
    make(GFX) {
      // Squashed a little, 0.93 high, so its size across the middle is the ball's.
      const b = createBlubber(GFX, { size: RADIUS * 2 });
      const group = new GFX.Group();
      group.add(b.group);
      return {
        group, blubber: b,
        update(dt, st) {
          b.group.position.set(st.x, st.y, st.z);
          // Its mood follows how it is going: calm at rest, a flush when boosting, thinking in the air.
          b.setMode(st.boosting ? 'speaking' : !st.grounded ? 'thinking' : Math.hypot(st.vx, st.vz) > 0.5 ? 'listening' : 'idle');
          b.update(dt);
        },
      };
    },
  },
  human: {
    label: 'Man', blurb: 'A man in a t-shirt and jeans, on foot: he walks, runs and jumps.',
    radius: PERSON_RADIUS, speeds: FEET, drive: FEET, view: 0.45,
    make: person((GFX) => createHuman(GFX)),
  },
  woman: {
    label: 'Woman', blurb: 'A woman in a t-shirt and jeans, on foot: she walks, runs and jumps.',
    radius: PERSON_RADIUS, speeds: FEET, drive: FEET, view: 0.45,
    make: person((GFX) => createHuman(GFX, { sex: 'female' })),
  },
  robot: {
    label: 'Robot', blurb: 'The white resin robot with the blue eyes. Same legs, more gloss.',
    radius: PERSON_RADIUS, speeds: FEET, drive: FEET, view: 0.45,
    make: person((GFX) => createRobot(GFX, { color: 'white', trim: 'black', frame: 'titanium', accent: '#39d0ff' })),
  },
};

/**
 * A vehicle (`vehicles`): it drives itself (its own model: throttle, brake, steering, the bicycle model), so what the ball
 * is given is its speed and heading, and what comes back is where the ball got to: walls, kerbs and the ground are the
 * ball's. `center` is how far ahead of the back axle (which the vehicle turns about) the ball sits, in meters.
 */
function vehicle(label, blurb, make, { length, width, view, top }) {
  const radius = width / 2 / SCALE;
  return {
    label, blurb, vehicle: true, radius, view,
    speeds: { walk: top, boost: top, push: 0 }, drive: { walk: top, boost: top, push: 0 },
    center: length * 0.4,
    make(GFX) {
      const car = make(GFX, { scale: 1 / SCALE });
      const group = new GFX.Group();
      let ride = null;
      group.add(car.group);
      car.group.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = false; } });
      return {
        group, car,
        update(dt, st) {
          // The vehicle's group is the vehicle's own (it moves it as it drives): put it where the ball says.
          const h = car.heading, c = this.centerTiles, y = st.y - (st.radius ?? radius);
          // Its height follows the ground softly (a bump is not a jump), but is not left behind by a real drop or a teleport.
          ride = ride === null || Math.abs(y - ride) > 1.5 ? y : ride + (y - ride) * Math.min(1, dt * 14);
          car.group.position.set(st.x - Math.sin(h) * c, ride, st.z - Math.cos(h) * c);
          car.group.rotation.y = h;
        },
        centerTiles: length * 0.4 / SCALE,
      };
    },
  };
}

PLAYERS.car = vehicle('Electric car', 'A compact electric hatchback: quick, tight in the turns. W gas, S brake and reverse, A/D steer, Shift boost.',
  (GFX, o) => createElectricCar(GFX, { ...o, paint: '#2c5fc8' }), { length: 4.14, width: 2.07, view: 0.9, top: 38 / SCALE });
PLAYERS.bus = vehicle('Coach bus', 'The electric coach bus, 10.6 m long. W gas, S brake and reverse, A/D steer, Shift boost.',
  (GFX, o) => createElectricBus(GFX, o), { length: 10.61, width: 3.0, view: 1.5, top: 22 / SCALE });
PLAYERS.freighter = vehicle('Freighter', 'The box truck: heavy, slow to turn. W gas, S brake and reverse, A/D steer, Shift boost.',
  (GFX, o) => createFreighter(GFX, o), { length: 10.61, width: 3.0, view: 1.5, top: 22 / SCALE });

/** The players in the order the menu lists them: [{ id, label, blurb }]. */
export const PLAYER_LIST = Object.entries(PLAYERS).map(([id, p]) => ({ id, label: p.label, blurb: p.blurb }));
