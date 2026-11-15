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
import { createBall, placeBall, rollSpin, stepBall, turn, World, Worlds } from 'madness-engine/physics';
import { defineView, toGround } from 'madness-engine/view';
import { createMarble, RADIUS } from 'madness-engine/heroes/marble';
import { createOcean } from 'madness-engine/ocean';
import { riverOf } from 'madness-engine/river';
import { MOODS } from 'madness-engine/moods';
import { buildCity } from './city/world.js';
import { fullTrees } from './city/trees.js';
import { cityGroup, cityWorld, chooseLods, signMaterial } from './city/scene.js';
import { paintAtlas } from './city/storefronts.js';
import { createMetro } from './city/stream.js';
import { SURFACES, paintSurfaces } from './city/surfaces.js';
import { SCALE } from './city/config.js';
import { STADIUM, AMPHITHEATER } from './city/venues.js';
import { createHud } from './hud.js';
import { createFlags } from './flags.js';
import { nightTick, setNight } from './city/night.js';
import { createDrive } from './drive.js';
import { driveRoads } from './city/ground.js';

const STEP = 1 / 120;
const params = new URLSearchParams(location.search);
const progress = document.getElementById('progress');
const say = (text) => { progress.textContent = text; return new Promise((r) => setTimeout(r)); };

const get = (name) => fetch(`${import.meta.env.BASE_URL}data/${name}.json`).then((r) => r.json());

await say('reading the map…');
const [elevation, water, landuse, land, infrastructure, roads, buildings, lidar, trees, roofs, green] = await Promise.all(
  ['elevation', 'water', 'landuse', 'land', 'infrastructure', 'roads', 'buildings', 'lidar', 'trees', 'roofs', 'green'].map(get),
);
// Downtown's bars, restaurants and shops, for their signs (scripts/metro.py `places`), if they have been fetched.
const places = await get('places').catch(() => null);

// The ground's textures paint in workers while the city is built here.
let paintedCount = 0;
const painting = paintSurfaces(() => say(`painting the streets and lawns… ${++paintedCount}/${Object.keys(SURFACES).length}`));

// The greater city round downtown (public/metro, from scripts/metro.py), if it has been fetched: `?metro=0` leaves it out.
const metroBase = new URL(`${import.meta.env.BASE_URL}metro/`, location.href).href;
const hasMetro = params.get('metro') !== '0' && await fetch(`${metroBase}index.json`, { method: 'HEAD' }).then((r) => r.ok && /json/.test(r.headers.get('content-type') ?? '')).catch(() => false);

await say(`raising ${buildings.length.toLocaleString()} buildings…`);
// The greater area's heights, for downtown's ground past its edge, where its streets run on into the tiles.
const outer = hasMetro ? await fetch(`${metroBase}elevation.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null) : null;
const city = buildCity({ elevation, water, landuse, land, infrastructure, roads, buildings, lidar, trees, roofs, green, places }, { alone: !hasMetro, outer });
let parts = city.builder.finish();
// The builder's own lists are done with once they are typed arrays.
city.builder.parts.clear();

const { createView, HOME } = defineView({ home: { pitch: 0.82, zoom: 0.9 }, limits: { zoom: [0.3, 40], pitch: [0.18, 1.5] } });
const host = document.getElementById('game');
await say('lighting the sky…');
const stage = await createStage(host, {
  view: createView(), shadowSize: 2048,
  ui: [document.getElementById('hud'), document.getElementById('overlay')], label: 'grand-rapids',
  // A city seen from high up: the near plane goes out with the camera, or the streets, kerbs and lawns, laid
  // centimetres apart, flicker through each other; the far plane past the horizon of the map.
  depth: { ratio: 0.04, most: Infinity, far: 3300, reach: 3 },
});
const mood = MOODS[params.get('mood')];
if (mood) stage.setMood(mood);
const { scene } = stage;

// The sky and the river: the engine's ocean, with a river's waves and a current, at the river's level.
// `?sky=dawn|dusk|storm|night` for another time of day.
const river = riverOf(0.32);
const ocean = createOcean(GFX, { sea: { ...river.sea }, sky: params.get('sky') ?? 'noon', reach: hasMetro ? 2500 : 700 });
scene.add(ocean.group);
ocean.dress(stage);
ocean.group.position.y = (city.terrain.waterLevel ?? -1) / SCALE - 0.02;
// A river's ripples do not run on their own: the current carries them, and nothing else moves the water.
ocean.sea.run = 0;
// The current follows the river: the engine's ocean has one current for the whole map, so it is turned, as the camera
// moves, to the way the river runs where the camera is (its centreline in the map, in the order it is drawn: down the map).
const CURRENT = 0.55;
const reaches = water.filter((w) => w.class === 'river' && w.line?.length > 1).map((w) => w.line);
const flowAt = (x, z) => {
  let best = null;
  for (const line of reaches) {
    for (let i = 0; i < line.length - 1; i++) {
      const [ax, az] = line[i], [bx, bz] = line[i + 1], dx = bx - ax, dz = bz - az, len2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len2));
      const d = Math.hypot(x - (ax + t * dx), z - (az + t * dz));
      if (!best || d < best.d) best = { d, x: dx / Math.sqrt(len2), z: dz / Math.sqrt(len2) };
    }
  }
  return best ? [best.x, best.z] : [0, 1];
};
ocean.sea.current = [0, CURRENT];

await say('laying the streets…');
const painted = await painting;
// The names on downtown's shop signs, painted before the meshes ask for them.
if (city.signs.length) signMaterial(GFX, 'core', paintAtlas(city.signs));
const group = cityGroup(GFX, parts, city.bounds, painted, { cells: city.builder.fullTrees, make: fullTrees });
parts = null;
scene.add(group);
// The physics: downtown's piece, and the tiles' as they are built round it.
const world = new Worlds();
world.add(cityWorld(World, city.builder.solid, city.bounds, city.builder.trunks, true));
city.builder.solid = [];
const t = city.terrain;
const metro = hasMetro ? await createMetro({
  GFX, scene, World, worlds: world, bounds: city.bounds, painted, coreLevel: t.waterLevel, base: metroBase,
  hole: t.drawn,
}) : null;
/** The ground's height at (x, z) metres: downtown's, a built tile's, or the far ground's. */
const groundAt = (x, z) => {
  const inCore = x >= city.bounds.x0 && x <= city.bounds.x1 && z >= city.bounds.z0 && z <= city.bounds.z1;
  return (inCore ? null : metro?.heightAt(x, z)) ?? t.heightAt(x, z);
};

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

// Drive mode (V): the player is kept on the roads (drive.js). The roads of downtown, and of each tile as it is built.
const drive = createDrive();
drive.add('core', driveRoads(roads));
const metresOf = () => [ball.x * SCALE + city.bounds.x0, ball.z * SCALE + city.bounds.z0];
/** Puts the player on the nearest road, if there is one near. */
function snapToRoad() {
  const [wx, wz] = metresOf();
  const at = drive.nearest(wx, wz, 400);
  if (!at || at.d < 1) return;
  const [tx, tz] = toTiles(at.x, at.z);
  placeBall(ball, tx, groundAt(at.x, at.z) / SCALE + RADIUS + 0.3, tz);
  ball.vx = ball.vz = 0;
}
/** After a step of the physics: back onto the road if it has gone off it, and no flying. */
function holdToRoad() {
  const [wx, wz] = metresOf();
  const fix = drive.keep(wx, wz, RADIUS * SCALE * 0.7);
  if (fix) {
    const [tx, tz] = toTiles(fix.x, fix.z);
    ball.x = tx; ball.z = tz;
    // What carried it out is taken from its speed; the rest goes on along the kerb.
    const out = ball.vx * fix.nx + ball.vz * fix.nz;
    if (out > 0) { ball.vx -= out * fix.nx; ball.vz -= out * fix.nz; }
  }
  // Over a crest or off a ramp it comes back down at once: what goes up is cut.
  if (!ball.grounded && ball.vy > 0) ball.vy *= 0.15;
}
const { marble, spin } = createMarble(GFX);
scene.add(marble);
const q = [0, 0, 0, 1], spinRate = [0, 0, 0];

let roll = null;
const audio = createAudio({
  storageKey: 'grand-rapids.muted', glue: true,
  onWake(a) { roll = a.loop({ filters: [{ type: 'bandpass', freq: 300 }, { type: 'lowpass', freq: 1400 }] }); },
});
for (const event of ['pointerdown', 'keydown']) addEventListener(event, () => audio.wake());

// The map, the places to go to, the speed: the greater city's map where it has been fetched.
const mapData = hasMetro ? await fetch(`${metroBase}map.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null) : null;
const destinations = [
  { name: 'Downtown', x: spot.x, z: spot.z, kind: 'neighbourhood' },
  { name: 'Amway Stadium', x: STADIUM[0] + 75, z: STADIUM[1] - 60, kind: 'neighbourhood' },
  // Heartside's bars, clubs and restaurants, on Commerce and Ionia; the Downtown Market on Ionia.
  { name: 'Heartside (Pyramid Scheme)', x: -93, z: 318, kind: 'neighbourhood' },
  { name: 'Downtown Market', x: -168, z: 1030, kind: 'neighbourhood' },
  { name: 'Acrisure Amphitheater', x: AMPHITHEATER[0] + 60, z: AMPHITHEATER[1] - 70, kind: 'neighbourhood' },
  ...(mapData?.places ?? []).filter((p) => p.name !== 'Downtown'),
];
const hud = createHud({ data: mapData, places: destinations, go: (x, z) => teleport(x, z), flags: () => flags?.all ?? [], onDrive: (on) => { if (on) snapToRoad(); } });

// Flags: F to snip what is wrong, L to list them (flags.js).
/** The map's point under a point of the page, in metres: the camera's ray marched down to the ground. */
function toWorld(px, py) {
  const r = stage.renderer.domElement.getBoundingClientRect();
  const ndc = new GFX.Vector3(((px - r.left) / r.width) * 2 - 1, -((py - r.top) / r.height) * 2 + 1, 0.5).unproject(stage.camera);
  const o = stage.camera.position, d = ndc.sub(o).normalize();
  const at = (t) => [(o.x + d.x * t) * SCALE + city.bounds.x0, (o.y + d.y * t) * SCALE, (o.z + d.z * t) * SCALE + city.bounds.z0];
  let last = 0;
  for (let t = 0.25; t < 1500; t *= 1.04) {
    const [x, y, z] = at(t);
    if (y <= groundAt(x, z)) {
      let lo = last, hi = t;
      for (let k = 0; k < 24; k++) { const m = (lo + hi) / 2, q = at(m); if (q[1] <= groundAt(q[0], q[2])) hi = m; else lo = m; }
      const [qx, , qz] = at(hi);
      return [qx, groundAt(qx, qz), qz];
    }
    last = t;
  }
  return null;
}
const flags = createFlags({
  stage, GFX, scene, toWorld,
  info: () => ({
    street: streetName, area: hud.area,
    ball: [ball.x * SCALE + city.bounds.x0, ball.y * SCALE, ball.z * SCALE + city.bounds.z0],
    camera: { yaw: +stage.view.yaw.toFixed(3), pitch: +stage.view.pitch.toFixed(3), zoom: +stage.view.zoom.toFixed(2) },
  }),
  go: (f) => { teleport(f.point[0], f.point[2]); Object.assign(stage.view.aim, f.camera); Object.assign(stage.view, f.camera); stage.view.step(1, true); },
  toScene: (x, y, z) => [(x - city.bounds.x0) / SCALE, y / SCALE, (z - city.bounds.z0) / SCALE],
});

const input = createInput(host, {
  presses: { ...PRESSES, KeyR: 'restart' },
  // Shift or Space (or the pad's right trigger, or the on-screen button) to go faster.
  boost: { pad: [7, 2], element: hud.boostButton },
  anchor() {
    const v = new GFX.Vector3(ball.x, ball.y, ball.z).project(stage.camera);
    const r = host.getBoundingClientRect();
    return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height };
  },
});

const streetsNear = roads.filter((r) => r.name && r.subtype === 'road' && !r.ctx);
let lastLook = 0, streetName = '';
function nameNear(x, z) {
  let best = null;
  const all = metro ? [...streetsNear, ...metro.streets()] : streetsNear;
  for (const r of all) for (const [px, pz] of r.line) {
    const d = (px - x) ** 2 + (pz - z) ** 2;
    if (!best || d < best.d) best = { d, name: r.name };
  }
  return best && best.d < 30 * 30 ? best.name : '';
}

// ———————————————— night
// O (or the ☾ button) turns the sky to night and back over a few seconds; `?sky=night` starts there. The windows, the
// signs, the lamps, the market's greenhouse and the station's canopy light up as it darkens (city/night.js); and the
// nearest street lamps cast light of their own.
const coreLamps = city.builder.lamps ?? [];
let nightAim = params.get('sky') === 'night' ? 1 : params.get('sky') === 'dusk' ? 0.55 : 0, nightNow = nightAim, clock = 0;
setNight(nightNow);
const LAMPS = 8;
const lampLights = Array.from({ length: LAMPS }, () => {
  const l = new GFX.PointLight(new GFX.Color('#ffc884'), 0, 7, 2);
  l.visible = false;
  scene.add(l);
  return l;
});
function toggleNight() {
  nightAim = nightAim > 0.5 ? 0 : 1;
  ocean.setSky(nightAim ? 'night' : 'noon', 5);
  nightButton.textContent = nightAim ? '☀ Day (O)' : '☾ Night (O)';
}
const nightButton = Object.assign(document.createElement('button'), { textContent: nightAim > 0.5 ? '☀ Day (O)' : '☾ Night (O)', onclick: () => toggleNight() });
document.querySelector('#hud .bar')?.append(nightButton);
addEventListener('keydown', (e) => { if (e.code === 'KeyO' && !(e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement)) toggleNight(); });
let lampTick = 0;
/** The lamps nearest (x, z) metres lit, at night. */
function lightLamps(x, z) {
  const on = nightNow > 0.05;
  if (!on) { for (const l of lampLights) l.visible = false; return; }
  if (lampTick++ % 15 === 0) {
    const near = [];
    const see = (p) => { const d = (p[0] - x) ** 2 + (p[2] - z) ** 2; if (d < 160 * 160) near.push([d, p]); };
    for (const p of coreLamps) see(p);
    if (metro) for (const p of metro.lamps()) see(p);
    near.sort((a, b) => a[0] - b[0]);
    lampLights.forEach((l, i) => {
      const p = near[i]?.[1];
      l.visible = Boolean(p);
      if (p) l.position.set((p[0] - city.bounds.x0) / SCALE, p[1] / SCALE, (p[2] - city.bounds.z0) / SCALE);
    });
  }
  for (const l of lampLights) l.intensity = 5 * nightNow;
}

let accumulator = 0;
/** A camera pinned somewhere by `city.look` (for looking round the city from the console), or null to follow the ball. */
let pinned = null;
stage.target.set(...start);
stage.view.step(1, true);
chooseLods(group, stage.target.x, stage.target.z);
if (metro) {
  // A tile built under a ball that was waiting for it: the ball is put back on its ground.
  metro.onTile = (key, tile) => {
    drive.add(key, tile.drive ?? []);
    if (hud.drive) snapToRoad();
    const bx = ball.x * SCALE + city.bounds.x0, bz = ball.z * SCALE + city.bounds.z0;
    if (!metro.built(bx, bz)) return;
    const y = groundAt(bx, bz) / SCALE + RADIUS + 0.3;
    if (ball.y < y) { ball.y = y; ball.vy = 0; }
  };
  metro.onDrop = (key) => drive.remove(key);
  metro.update(spot.x, spot.z);
}
document.getElementById('loading').classList.add('done');
console.log('ready in', Math.round(performance.now()), 'ms');

stage.run((dt) => {
  {
    // Turn the current to the river's way where the camera is, smoothly, so a bend is not a jolt.
    const [fx, fz] = flowAt(stage.target.x * SCALE + city.bounds.x0, stage.target.z * SCALE + city.bounds.z0);
    const k = Math.min(1, dt * 2), c = ocean.sea.current;
    c[0] += (fx * CURRENT - c[0]) * k;
    c[1] += (fz * CURRENT - c[1]) * k;
  }
  ocean.update(dt);
  clock += dt;
  if (Math.abs(nightAim - nightNow) > 1e-3) { nightNow += Math.sign(nightAim - nightNow) * Math.min(Math.abs(nightAim - nightNow), dt / 5); setNight(nightNow); }
  nightTick(clock);
  lightLamps(stage.target.x * SCALE + city.bounds.x0, stage.target.z * SCALE + city.bounds.z0);
  chooseLods(group, stage.target.x, stage.target.z);
  if (metro) {
    // The tiles round where the camera looks (the ball, or where `look` points it), asked for as it goes.
    metro.update(stage.target.x * SCALE + city.bounds.x0, stage.target.z * SCALE + city.bounds.z0);
    metro.chooseLods(stage.target.x, stage.target.z);
  }
  for (const p of input.take()) {
    if (p === 'mute') audio.toggleMute();
    if (p === 'home') stage.view.reset();
    if (p === 'restart') placeBall(ball, ...start);
  }
  const look = input.view(dt);
  stage.view.turn(look.turn, look.tilt);
  stage.view.zoomBy(look.zoom);
  stage.view.step(dt);

  const still = hud.open || flags.busy;
  const [ax, az] = still ? [0, 0] : toGround(input.stick(), stage.view.yaw);
  const boosting = input.boost() && !still;
  accumulator = Math.min(accumulator + dt, STEP * 12);
  // Where the ground under the ball is not built yet, the ball waits for it.
  const bx = ball.x * SCALE + city.bounds.x0, bz = ball.z * SCALE + city.bounds.z0;
  if (metro && !metro.built(bx, bz)) accumulator = 0;
  world.settle();
  while (accumulator >= STEP) {
    accumulator -= STEP;
    const speeds = hud.drive ? (boosting ? { topSpeed: 14, push: 36 } : { topSpeed: 7 }) : (boosting ? { topSpeed: 24, push: 42 } : { topSpeed: 12 });
    const hit = stepBall(ball, world, ax, az, STEP, speeds);
    if (hud.drive) holdToRoad();
    if (hit.impact > 3) {
      const k = Math.min(1, hit.impact / 12);
      audio.burst({ length: 0.07, freq: 500 + 700 * k, gain: 0.3 * k });
    }
  }
  if (ball.y < -8) placeBall(ball, ...start);
  // The edge of everything: the ball is turned back at it.
  if (metro) {
    const [ex0, ez0, ex1, ez1] = metro.edge.map((v, i) => (v - (i % 2 ? city.bounds.z0 : city.bounds.x0)) / SCALE);
    if (ball.x < ex0 + 2 || ball.x > ex1 - 2) { ball.x = Math.max(ex0 + 2, Math.min(ex1 - 2, ball.x)); ball.vx = -ball.vx * 0.3; }
    if (ball.z < ez0 + 2 || ball.z > ez1 - 2) { ball.z = Math.max(ez0 + 2, Math.min(ez1 - 2, ball.z)); ball.vz = -ball.vz * 0.3; }
  }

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
  const mx = ball.x * SCALE + city.bounds.x0, mz = ball.z * SCALE + city.bounds.z0;
  if (lastLook > 0.5) { lastLook = 0; streetName = nameNear(mx, mz); }
  const ahead = toGround({ x: 0, y: 1 }, stage.view.yaw);
  hud.update({ x: mx, z: mz, ahead, mps: Math.hypot(ball.vx, ball.vz) * SCALE, boosting: boosting && Math.hypot(ax, az) > 0.1, wait: Boolean(metro && !metro.built(mx, mz)), streetName });
});

/** For the console, and for a test to drive. */
/** Puts the ball at (x, z) metres from the middle of the map. */
function teleport(x, z) {
  const [tx, tz] = toTiles(x, z);
  pinned = null;
  // The tiles there are asked for now; until the one under the ball is built, the ball waits over the far ground.
  metro?.update(x, z);
  placeBall(ball, tx, groundAt(x, z) / SCALE + RADIUS + 0.5, tz);
  stage.target.set(ball.x, ball.y, ball.z);
  stage.view.step(1, true);
  streetName = nameNear(x, z);
}

/**
 * Points the camera at (x, z) metres (y metres up, the ground's height if left out), from `yaw`, `pitch` and `zoom`,
 * and holds it there until `city.look()` lets it follow the ball again.
 */
function look({ x, z, y = null, yaw = stage.view.yaw, pitch = stage.view.pitch, zoom = stage.view.zoom } = {}) {
  if (x === undefined) { pinned = null; return; }
  const [tx, tz] = toTiles(x, z);
  pinned = { x: tx, z: tz };
  stage.target.set(tx, (y ?? groundAt(x, z)) / SCALE, tz);
  Object.assign(stage.view.aim, { yaw, pitch, zoom });
  Object.assign(stage.view, { yaw, pitch, zoom });
  stage.view.step(1, true);
  chooseLods(group, tx, tz);
  metro?.update(x, z);
}

globalThis.city = { drive, hud, group, metro, teleport, look, ocean, ball, stage, world, terrain: city.terrain, builder: city.builder, input, start, SCALE, bounds: city.bounds };
