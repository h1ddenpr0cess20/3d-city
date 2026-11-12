/**
 * Grand Rapids, Michigan, rolled through: the city built from open map data
 * (Overture Maps buildings and streets, SRTM ground) with the Madness
 * engine's textures, physics, camera and sound.
 *
 *     npm run dev
 *
 * `?mood=noir` (or any mood of the engine's) shoots it in that set's light.
 */
import * as GFX from 'madness-engine/gfx';
import { createAudio } from 'madness-engine/audio';
import { createInput, PRESSES } from 'madness-engine/input';
import { createStage } from 'madness-engine/stage';
import { createBall, placeBall, rollSpin, stepBall, turn, World } from 'madness-engine/physics';
import { defineView, toGround } from 'madness-engine/view';
import { createMarble, RADIUS } from 'madness-engine/heroes/marble';
import { createOcean } from 'madness-engine/ocean';
import { riverOf } from 'madness-engine/river';
import { MOODS } from 'madness-engine/moods';
import { buildCity } from './city/world.js';
import { fullTrees } from './city/trees.js';
import { cityGroup, cityWorld, chooseLods } from './city/scene.js';
import { SURFACES, paintSurfaces } from './city/surfaces.js';
import { SCALE } from './city/config.js';

const STEP = 1 / 120;
const params = new URLSearchParams(location.search);
const progress = document.getElementById('progress');
const say = (text) => { progress.textContent = text; return new Promise((r) => setTimeout(r)); };

const get = (name) => fetch(`${import.meta.env.BASE_URL}data/${name}.json`).then((r) => r.json());

await say('reading the map…');
const [elevation, water, landuse, land, infrastructure, roads, buildings, lidar, trees, roofs, green] = await Promise.all(
  ['elevation', 'water', 'landuse', 'land', 'infrastructure', 'roads', 'buildings', 'lidar', 'trees', 'roofs', 'green'].map(get),
);

// The ground's textures paint in workers while the city is built here.
let paintedCount = 0;
const painting = paintSurfaces(() => say(`painting the streets and lawns… ${++paintedCount}/${Object.keys(SURFACES).length}`));

await say(`raising ${buildings.length.toLocaleString()} buildings…`);
const city = buildCity({ elevation, water, landuse, land, infrastructure, roads, buildings, lidar, trees, roofs, green });
const parts = city.builder.finish();

const { createView, HOME } = defineView({ home: { pitch: 0.82, zoom: 0.9 }, limits: { zoom: [0.3, 40], pitch: [0.18, 1.5] } });
const host = document.getElementById('game');
await say('lighting the sky…');
const stage = await createStage(host, {
  view: createView(), shadowSize: 2048,
  ui: [document.getElementById('hud'), document.getElementById('where')], label: 'grand-rapids',
});
const mood = MOODS[params.get('mood')];
if (mood) stage.setMood(mood);
const { scene } = stage;

// The sky and the river: the engine's ocean, with a river's waves and a current, at the river's level.
// `?sky=dawn|dusk|storm|night` for another time of day.
const river = riverOf(0.32);
const ocean = createOcean(GFX, { sea: { ...river.sea }, sky: params.get('sky') ?? 'noon', reach: 700 });
scene.add(ocean.group);
ocean.dress(stage);
ocean.group.position.y = (city.terrain.waterLevel ?? -1) / SCALE - 0.02;
ocean.sea.run = river.run;
// The Grand River runs north through the city: up the map, which is -z.
ocean.sea.current = [0, -0.55];

await say('laying the streets…');
const painted = await painting;
const group = cityGroup(GFX, parts, city.bounds, painted, { cells: city.builder.fullTrees, make: fullTrees });
scene.add(group);
const world = cityWorld(World, city.builder.solid, city.bounds, city.builder.trunks);

// Where we start: on a main street near the middle of town.
const toTiles = (x, z) => [(x - city.bounds.x0) / SCALE, (z - city.bounds.z0) / SCALE];
function startPoint() {
  let best = null;
  for (const r of roads) {
    if (!['primary', 'secondary', 'tertiary'].includes(r.class) || r.subtype !== 'road' || r.flags?.some((f) => f.values?.includes('is_bridge'))) continue;
    for (const [x, z] of r.line) {
      const d = Math.hypot(x - 60, z + 60);
      if (!best || d < best.d) best = { d, x, z };
    }
  }
  return best ?? { x: 0, z: 0 };
}
const spot = startPoint();
const [sx, sz] = toTiles(spot.x, spot.z);
const sy = city.terrain.heightAt(spot.x, spot.z) / SCALE + RADIUS + 0.4;
const start = [sx, sy, sz];

const ball = createBall({ r: RADIUS });
placeBall(ball, ...start);
const { marble, spin } = createMarble(GFX);
scene.add(marble);
const q = [0, 0, 0, 1], spinRate = [0, 0, 0];

let roll = null;
const audio = createAudio({
  storageKey: 'grand-rapids.muted', glue: true,
  onWake(a) { roll = a.loop({ filters: [{ type: 'bandpass', freq: 300 }, { type: 'lowpass', freq: 1400 }] }); },
});
for (const event of ['pointerdown', 'keydown']) addEventListener(event, () => audio.wake());

const input = createInput(host, {
  presses: { ...PRESSES, KeyR: 'restart' },
  anchor() {
    const v = new GFX.Vector3(ball.x, ball.y, ball.z).project(stage.camera);
    const r = host.getBoundingClientRect();
    return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height };
  },
});

const where = document.getElementById('where');
const streetsNear = roads.filter((r) => r.name && r.subtype === 'road');
let lastLook = 0;
function nameNear(x, z) {
  let best = null;
  for (const r of streetsNear) for (const [px, pz] of r.line) {
    const d = (px - x) ** 2 + (pz - z) ** 2;
    if (!best || d < best.d) best = { d, name: r.name };
  }
  return best && best.d < 30 * 30 ? best.name : '';
}

let accumulator = 0;
/** A camera pinned somewhere by `city.look` (for looking round the city from the console), or null to follow the ball. */
let pinned = null;
stage.target.set(...start);
stage.view.step(1, true);
chooseLods(group, stage.target.x, stage.target.z);
document.getElementById('loading').classList.add('done');
console.log('ready in', Math.round(performance.now()), 'ms');

stage.run((dt) => {
  ocean.update(dt);
  chooseLods(group, stage.target.x, stage.target.z);
  for (const p of input.take()) {
    if (p === 'mute') audio.toggleMute();
    if (p === 'home') stage.view.reset();
    if (p === 'restart') placeBall(ball, ...start);
  }
  const look = input.view(dt);
  stage.view.turn(look.turn, look.tilt);
  stage.view.zoomBy(look.zoom);
  stage.view.step(dt);

  const [ax, az] = toGround(input.stick(), stage.view.yaw);
  accumulator = Math.min(accumulator + dt, STEP * 12);
  while (accumulator >= STEP) {
    accumulator -= STEP;
    const hit = stepBall(ball, world, ax, az, STEP, { topSpeed: 12 });
    if (hit.impact > 3) {
      const k = Math.min(1, hit.impact / 12);
      audio.burst({ length: 0.07, freq: 500 + 700 * k, gain: 0.3 * k });
    }
  }
  if (ball.y < -8) placeBall(ball, ...start);

  marble.position.set(ball.x, ball.y, ball.z);
  if (ball.grounded) rollSpin(ball, spinRate);
  turn(q, spinRate, dt);
  spin.quaternion.set(...q);
  roll?.set({ gain: ball.grounded ? Math.min(0.25, Math.hypot(ball.vx, ball.vz) * 0.025) : 0, filter: 160 + Math.hypot(ball.vx, ball.vz) * 85 });

  const k = pinned ? 0 : 1 - Math.exp(-6 * dt);
  stage.target.x += (ball.x - stage.target.x) * k;
  stage.target.y += (ball.y - stage.target.y) * k;
  stage.target.z += (ball.z - stage.target.z) * k;

  lastLook += dt;
  if (lastLook > 0.5) {
    lastLook = 0;
    where.textContent = nameNear(ball.x * SCALE + city.bounds.x0, ball.z * SCALE + city.bounds.z0);
  }
});

/** For the console, and for a test to drive. */
/** Puts the ball at (x, z) metres from the middle of the map. */
function teleport(x, z) {
  const [tx, tz] = toTiles(x, z);
  placeBall(ball, tx, city.terrain.heightAt(x, z) / SCALE + RADIUS + 0.5, tz);
  stage.target.set(ball.x, ball.y, ball.z);
}

/**
 * Points the camera at (x, z) metres (y metres up, the ground's height if left out), from `yaw`, `pitch` and `zoom`,
 * and holds it there until `city.look()` lets it follow the ball again.
 */
function look({ x, z, y = null, yaw = stage.view.yaw, pitch = stage.view.pitch, zoom = stage.view.zoom } = {}) {
  if (x === undefined) { pinned = null; return; }
  const [tx, tz] = toTiles(x, z);
  pinned = { x: tx, z: tz };
  stage.target.set(tx, (y ?? city.terrain.heightAt(x, z)) / SCALE, tz);
  Object.assign(stage.view.aim, { yaw, pitch, zoom });
  Object.assign(stage.view, { yaw, pitch, zoom });
  stage.view.step(1, true);
  chooseLods(group, tx, tz);
}

globalThis.city = { group, teleport, look, ocean, ball, stage, world, terrain: city.terrain, builder: city.builder, input, start, SCALE, bounds: city.bounds };
