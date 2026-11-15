/**
 * Who you are. The physics is always a ball (the player's `radius`, in the engine's 4 m tiles, and its own top speeds);
 * what is drawn on it differs:
 *
 *  - the glass marble (the engine's own),
 *  - the granite rock (`heroes/rock-granite`): the same stone, rolled and squashed on landing,
 *  - the human and the robot (`people`): a real-size person (1.76 m) who walks, runs and stands as the ball moves under
 *    them, turning to face the way they go.
 *
 * Each `make(GFX)` gives an avatar `{ group, update(dt, state) }`; `state` is { x, y, z (the ball's middle, in tiles),
 * vx, vz, vy (tiles a second), grounded, q (its roll), boosting, flying }. A person stands on the ground under the ball
 * (the ball is `radius` over it), at `1 / SCALE` of a tile to the metre.
 *
 * `speeds` are the top speeds a second, in tiles, walking and boosting (`push`, the force); `view` is how far the
 * camera is brought in or out for it (the marble's is 1).
 */
import { createMarble, RADIUS } from 'madness-engine/heroes/marble';
import { createGraniteRock } from 'madness-engine/heroes/rock-granite';
import { createHuman, createRobot } from 'madness-engine/people';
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
    // One engine unit is a metre for people, a tile (4 m) here.
    body.scale.setScalar(1 / SCALE);
    group.add(body);
    body.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = false; } });
    let yaw = 0, time = 0, air = 0;
    who.pose({ clip: 'idle', t: 0, time: 0 });
    return {
      group,
      who,
      update(dt, st) {
        const mps = Math.hypot(st.vx, st.vz) * SCALE;
        // Face the way they go (not when standing still), turning quickly but not instantly.
        if (mps > 0.6) {
          const want = Math.atan2(st.vx, st.vz);
          yaw += wrap(want - yaw) * Math.min(1, dt * 10);
        }
        air = st.grounded ? 0 : air + dt;
        // Walk to about 3 m/s, run beyond; the stride quickens with the speed (a walk is a stride a 2 m/s, a run at 5).
        let clip = 'idle', rate = 1;
        if (st.flying) clip = 'leap';
        else if (air > 0.18) clip = 'jump';
        else if (mps > 3.2) { clip = 'run'; rate = Math.max(0.6, Math.min(3.4, mps / 5)); }
        else if (mps > 0.4) { clip = 'walk'; rate = Math.max(0.6, Math.min(2.4, mps / 2)); }
        time += dt * (clip === 'idle' ? 1 : rate);
        who.pose({ clip, t: clip === 'jump' || clip === 'leap' ? 0.42 : time, time, speed: 1 });
        group.position.set(st.x, st.y - (st.radius ?? PERSON_RADIUS), st.z);
        group.rotation.y = yaw;
      },
    };
  };
}

/**
 * A person on foot is not a ball: let go of the keys and they stop within a step or two, not roll on. The ground drags hard
 * (`drag` a second) and the push is the top speed times that, so the top speed is still the one reached.
 */
const FOOT_DRAG = 14;
const FEET = { walk: 2.2, boost: 5.5, push: 5.5 * FOOT_DRAG, pushWalk: 2.2 * FOOT_DRAG, drag: FOOT_DRAG };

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
    label: 'Granite rock', blurb: 'The rock: grey granite, heavy, squashing when it lands.',
    radius: RADIUS, speeds: { walk: 11, boost: 22, push: 40 }, drive: { walk: 6.5, boost: 13, push: 34 }, view: 1,
    make(GFX) {
      const rock = createGraniteRock(GFX, { radius: RADIUS * 1.12, colour: 'grey' });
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
  human: {
    label: 'Human', blurb: 'A man in a t-shirt and jeans, on foot: he walks, runs and jumps.',
    radius: PERSON_RADIUS, speeds: FEET, drive: FEET, view: 0.45,
    make: person((GFX) => createHuman(GFX)),
  },
  robot: {
    label: 'Robot', blurb: 'The white resin robot with the blue eyes. Same legs, more gloss.',
    radius: PERSON_RADIUS, speeds: FEET, drive: FEET, view: 0.45,
    make: person((GFX) => createRobot(GFX, { color: 'white', trim: 'black', frame: 'titanium', accent: '#39d0ff' })),
  },
};

/** The players in the order the menu lists them: [{ id, label, blurb }]. */
export const PLAYER_LIST = Object.entries(PLAYERS).map(([id, p]) => ({ id, label: p.label, blurb: p.blurb }));
