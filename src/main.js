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
import { createAudio } from 'madness-classics/audio';
import { createInput, PRESSES } from 'madness-engine/input';
import { createStage } from 'madness-engine/stage';
import { createBall, placeBall, rollSpin, stepBall, turn, World, Worlds } from 'madness-engine/physics';
import { defineView, toGround } from 'madness-engine/view';
import { RADIUS } from 'madness-engine/heroes/marble';
import { createOcean } from 'madness-engine/ocean';
import { riverOf } from 'madness-engine/river';
import { MOODS } from 'madness-classics/moods';
import { buildCity } from './city/world.js';
import { fullTrees } from './city/trees.js';
import { cityGroup, cityWorld, chooseLods, keepGeometry, primeLods, signMaterial } from './city/scene.js';
import { paintAtlas } from './city/storefronts.js';
import { createMetro } from './city/stream.js';
import { SURFACES, paintSurfaces } from './city/surfaces.js';
import { SCALE } from './city/config.js';
import { STADIUM, AMPHITHEATER } from './city/venues.js';
import { FORD_GRAVE, ROSA_PARKS, VITESSE } from './city/landmarks.js';
import { createBeacon } from './waypoint.js';
import { createHud } from './hud.js';
import { createFlags } from './flags.js';
import { rayHit } from './city/pick.js';
import { createDevMode, loadEdits, takeView } from './devmode.js';
import { createLive } from './live.js';
import { nightTick, setNight } from './city/night.js';
import { createDrive } from './drive.js';
import { createSpire } from './spire.js';
import { PLAYERS, PLAYER_LIST } from './players.js';
import { loadAddresses, search as searchAddresses } from './addresses.js';
import { driveRoads, driveLots } from './city/ground.js';
import { pavingLots } from './city/paving.js';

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
// The parking lots and the paving downtown and round it, as laid by hand and made whole (scripts/paving.mjs).
const paving = await get('paving').catch(() => null);
// The city as fixed by hand in dev mode (devmode.js, public/data/edits.json): ` to open it, under `npm run dev` or with ?dev.
const DEV = import.meta.env.DEV || params.has('dev');
const edits = await loadEdits(import.meta.env.BASE_URL);
// Dev mode edits the meshes as they stand (src/live.js): they keep their corners after they are on the card.
keepGeometry(DEV);

// The ground's textures paint in workers while the city is built here.
let paintedCount = 0;
const painting = paintSurfaces(() => say(`painting the streets and lawns… ${++paintedCount}/${Object.keys(SURFACES).length}`));

// The greater city round downtown (public/metro, from scripts/metro.py), if it has been fetched: `?metro=0` leaves it out.
const metroBase = new URL(`${import.meta.env.BASE_URL}metro/`, location.href).href;
const hasMetro = params.get('metro') !== '0' && await fetch(`${metroBase}index.json`, { method: 'HEAD' }).then((r) => r.ok && /json/.test(r.headers.get('content-type') ?? '')).catch(() => false);

await say(`raising ${buildings.length.toLocaleString()} buildings…`);
// The greater area's heights, for downtown's ground past its edge, where its streets run on into the tiles.
const outer = hasMetro ? await fetch(`${metroBase}elevation.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null) : null;
const city = buildCity({ elevation, water, landuse, land, infrastructure, roads, buildings, lidar, trees, roofs, green, places, edits, paving }, { alone: !hasMetro, outer });
let parts = city.builder.finish();
// The builder's own lists are done with once they are typed arrays.
city.builder.parts.clear();

// (In dev mode the camera comes in closer, for fine work.)
const { createView, HOME } = defineView({ home: { pitch: 0.82, zoom: 0.9 }, limits: { zoom: [DEV ? 0.04 : 0.3, 40], pitch: [0.18, 1.5] } });
const host = document.getElementById('game');
await say('lighting the sky…');
const stage = await createStage(host, {
  view: createView(), shadowSize: 2048,
  ui: [document.getElementById('hud'), document.getElementById('overlay')], label: 'grand-rapids',
  // A city seen from high up: the near plane goes out with the camera, or the streets, kerbs and lawns, laid
  // centimeters apart, flicker through each other; the far plane past the horizon of the map.
  depth: { ratio: 0.04, most: Infinity, far: 3300, reach: 3 },
});
const mood = MOODS[params.get('mood')];
if (mood) stage.setMood(mood);
const { scene } = stage;
// The scene itself never moves: left to put its matrix together every frame, it would have every one of the city's
// thousands of meshes work out its own again too (a parent that updates updates all under it).
scene.matrixAutoUpdate = false;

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
// moves, to the way the river runs where the camera is (its centerline in the map, in the order it is drawn: down the map).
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
const group = cityGroup(GFX, parts, city.bounds, painted, [{ cells: city.builder.fullTrees, make: fullTrees }, city.builder.designs].filter(Boolean));
parts = null;
scene.add(group);
// The physics: downtown's piece, and the tiles' as they are built round it.
const world = new Worlds();
const coreWorld = world.add(cityWorld(World, city.builder.solid, city.bounds, city.builder.trunks, true));
// (Whose its triangles are, by number: dev mode takes away just a building's or a road's.)
coreWorld.owners = city.builder.solidOwners;
city.builder.solid = [];
const t = city.terrain;
const metro = hasMetro ? await createMetro({
  GFX, scene, World, worlds: world, bounds: city.bounds, painted, coreLevel: t.waterLevel, base: metroBase,
  hole: t.drawn, edits, paving,
}) : null;
/** The ground's height at (x, z) meters: downtown's, a built tile's, or the far ground's. */
const groundAt = (x, z) => {
  const inCore = x >= city.bounds.x0 && x <= city.bounds.x1 && z >= city.bounds.z0 && z <= city.bounds.z1;
  return (inCore ? null : metro?.heightAt(x, z)) ?? t.heightAt(x, z);
};

// The spire in East Grand Rapids, by Grand Rapids Ophthalmology: Alan on top, watching downtown.
const spire = hasMetro ? createSpire(GFX, { at: [6390, -1322], groundAt, toTiles: (x, z) => [(x - city.bounds.x0) / SCALE, (z - city.bounds.z0) / SCALE], scale: SCALE }) : null;
if (spire) scene.add(spire.group);

// Where we start: on Monroe Center, downtown's brick street, right beside Rosa Parks Circle (or, without it, a main
// street near the middle of town).
const toTiles = (x, z) => [(x - city.bounds.x0) / SCALE, (z - city.bounds.z0) / SCALE];
function startPoint() {
  const [cx, cz] = ROSA_PARKS.center;
  let near = null;
  for (const r of roads) {
    if (r.subtype !== 'road' || !/^Monroe Center/.test(r.name ?? '')) continue;
    for (let i = 1; i < r.line.length; i++) {
      const [a, b] = [r.line[i - 1], r.line[i]], dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((cx - a[0]) * dx + (cz - a[1]) * dz) / l2)), x = a[0] + dx * t, z = a[1] + dz * t;
      const d = Math.hypot(x - cx, z - cz);
      if (!near || d < near.d) near = { d, x, z };
    }
  }
  if (near) return near;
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
// (Or, after dev mode's Rebuild, where the camera was.)
const saved = DEV ? takeView() : null;
const spot = saved ?? startPoint();
const [sx, sz] = toTiles(spot.x, spot.z);
const sy = city.terrain.heightAt(spot.x, spot.z) / SCALE + RADIUS + 0.4;
const start = [sx, sy, sz];

const ball = createBall({ r: RADIUS });
placeBall(ball, ...start);

// Drive mode (V): the player is kept on the roads (drive.js). The roads of downtown, and of each tile as it is built.
const drive = createDrive();
drive.add('core', driveRoads(roads), [...driveLots(infrastructure), ...pavingLots(paving, 'core')]);
const metersOf = () => [ball.x * SCALE + city.bounds.x0, ball.z * SCALE + city.bounds.z0];
/** Puts the player on the nearest road, if there is one near. */
function snapToRoad() {
  const [wx, wz] = metersOf();
  // Already on a road or a lot: leave them where they are (this is called as each tile is built, mid-drive).
  if (drive.inside(wx, wz, 0)) return;
  const at = drive.nearest(wx, wz, 400);
  if (!at || at.d < 1) return;
  const [tx, tz] = toTiles(at.x, at.z);
  placeBall(ball, tx, groundAt(at.x, at.z) / SCALE + ball.r + 0.3, tz);
  ball.vx = ball.vz = 0;
}
/** After a step of the physics: back onto the road if it has gone off it, and no flying. */
function holdToRoad() {
  const [wx, wz] = metersOf();
  const fix = drive.keep(wx, wz, ball.r * SCALE * 0.7);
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
  { name: 'Downtown', x: spot.x, z: spot.z, kind: 'neighborhood' },
  { name: 'Amway Stadium', x: STADIUM[0] + 75, z: STADIUM[1] - 60, kind: 'landmark' },
  // Heartside's bars, clubs and restaurants, on Commerce and Ionia; the Downtown Market on Ionia.
  { name: 'Heartside (Pyramid Scheme)', x: -93, z: 318, kind: 'neighborhood' },
  { name: 'Downtown Market', x: -168, z: 1030, kind: 'landmark' },
  { name: 'Acrisure Amphitheater', x: AMPHITHEATER[0] + 60, z: AMPHITHEATER[1] - 70, kind: 'landmark' },
  ...landmarks(),
  ...(mapData?.places ?? []).filter((p) => p.name !== 'Downtown'),
];
/** The landmarks to go to or set a waypoint at: downtown's buildings by name (the middle of their footprints), a few points of their own, Jenison's museum. */
function landmarks() {
  const center = (name) => {
    const b = buildings.find((q) => q.name === name && q.rings?.[0]);
    if (!b) return null;
    const r = b.rings[0];
    return [r.reduce((a, p) => a + p[0], 0) / r.length, r.reduce((a, p) => a + p[1], 0) / r.length];
  };
  const blue = city.bridges.find((b) => b.blue);
  const bluePoint = blue ? (({ left, right, blue: run }) => { const i = (run[0] + run[1]) >> 1; return [(left[i][0] + right[i][0]) / 2, (left[i][2] + right[i][2]) / 2]; })(blue) : null;
  return [
    ['Rosa Parks Circle', ROSA_PARKS.center], ['La Grande Vitesse (Calder)', VITESSE], ['Blue Bridge', bluePoint],
    ['Van Andel Arena', center('Van Andel Arena')], ['DeVos Place', center('DeVos Place Convention Center')],
    ['Grand Rapids Art Museum', center('Grand Rapids Art Museum')], ['Grand Rapids Public Museum', center('Grand Rapids Public Museum')],
    ['Gerald R. Ford Presidential Museum', center('Gerald R. Ford Presidential Museum')], ["The Fords' grave", FORD_GRAVE],
    ['Amway Grand Plaza Hotel', center('Amway Grand Hotel')], ['JW Marriott', center('JW Marriott Grand Rapids')],
    ['Kent County Courthouse', center('Kent County Courthouse')], ['City Hall', center('Grand Rapids City Hall')],
    ['Cathedral of Saint Andrew', center('Cathedral of Saint Andrew')], ['Fountain Street Church', center('Fountain Street Church')],
    ['Grand Rapids Public Library', center('Grand Rapids Public Library')],
    ['Jenison Museum', [-9394, 6719]],
  ].filter(([, at]) => at).map(([name, [x, z]]) => ({ name, x, z, kind: 'landmark' }));
}
const initialPlayer = PLAYERS[params.get('player')] ? params.get('player') : (() => { try { return localStorage.getItem('grand-rapids.player'); } catch { return null; } })();
const hud = createHud({
  data: mapData, places: destinations, go: (x, z) => teleport(x, z), flags: () => flags?.all ?? [],
  onDrive: (on) => { if (on) snapToRoad(); },
  players: PLAYER_LIST, player: PLAYERS[initialPlayer] ? initialPlayer : 'marble', onPlayer: (id) => setPlayer(id),
  findAddress: async (text) => searchAddresses(await loadAddresses(`${import.meta.env.BASE_URL}data/addresses.json`), text),
  goAddress: (r) => goToAddress(r),
  onFly: (on) => (on ? takeOff() : touchDown()),
  onClimb: (dir) => { climb = dir; },
  onWaypoint: (w) => setWaypoint(w),
});

// ———————————————— the player
// The physics is a ball; what is drawn on it is the marble, the granite rock, Blubber, the man, the woman or the robot (players.js).
const avatars = new Map();
let playerId = null, avatar = null, vyBefore = 0;
function setPlayer(id) {
  if (!PLAYERS[id]) id = 'marble';
  if (id === playerId) return;
  const def = PLAYERS[id], old = playerId ? PLAYERS[playerId] : null;
  if (avatar) scene.remove(avatar.group);
  if (!avatars.has(id)) avatars.set(id, def.make(GFX));
  avatar = avatars.get(id);
  scene.add(avatar.group);
  // The ball is the player's size, its bottom where it was; the camera comes in for a person, out for a marble.
  const r0 = ball.r;
  ball.r = def.radius;
  ball.y += def.radius - r0;
  if (old) stage.view.zoomBy(def.view / old.view);
  else if (def.view !== 1) stage.view.zoomBy(def.view);
  playerId = id;
  if (def.vehicle) {
    // It sets off the way the camera looks, and keeps to the roads (V turns that off).
    hud.setDrive?.(true);
    let heading = stage.view.yaw + Math.PI;
    const way = drive.along(...metersOf());
    if (way) { const a = Math.atan2(way[0], way[1]); heading = Math.cos(a - heading) >= 0 ? a : a + Math.PI; }
    avatar.car.reset({ heading });
  }
  try { localStorage.setItem('grand-rapids.player', id); } catch { /* a private window: not kept */ }
  hud.setPlayer(id);
  hud.toast(def.label);
}
setPlayer(PLAYERS[initialPlayer] ? initialPlayer : 'marble');

// The whole cast is built while the city loads (`cast()`, below), behind the loading screen, so choosing one later is not a
// stall: each is made, then drawn once far under the ground (not culled) so its shaders and textures are on the GPU.
async function cast() {
  for (const id of Object.keys(PLAYERS)) {
    if (avatars.has(id)) continue;
    await say(`Dressing the cast: ${PLAYERS[id].label}…`);
    const built = PLAYERS[id].make(GFX);
    avatars.set(id, built);
    built.group.position.set(0, -4000, 0);
    built.group.traverse((o) => { o.frustumCulled = false; });
    scene.add(built.group);
    await say(`Dressing the cast: ${PLAYERS[id].label}…`);
    stage.render();
    scene.remove(built.group);
    built.group.position.set(0, 0, 0);
  }
}

// ———————————————— flying over the city (B)
// The camera and a point of its own, free of the ground and of the ball: W A S D (and the arrows) go the way the camera
// looks, X and Z (or the arrows on the screen) up and down, Shift faster; landing (B again) puts the player down there.
let flight = null, climb = 0;
const climbKeys = new Set();
addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
  if (['KeyX', 'PageUp'].includes(e.code)) { climbKeys.add(1); climbKeys.delete(-1); }
  else if (['KeyZ', 'PageDown'].includes(e.code)) { climbKeys.add(-1); climbKeys.delete(1); }
});
addEventListener('keyup', (e) => { if (['KeyX', 'PageUp'].includes(e.code)) climbKeys.delete(1); else if (['KeyZ', 'PageDown'].includes(e.code)) climbKeys.delete(-1); });
addEventListener('blur', () => climbKeys.clear());
const FLY = { speed: 60, boost: 200, climb: 45, floor: 6, ceiling: 1800 };
/** Dev mode's camera: flying, free of the player (hidden), down to half a meter over the ground. */
let devCam = false, devWasFlying = false;
function takeOff() {
  const [wx, wz] = metersOf();
  // (In dev mode from where the camera is looking, not high over it.)
  flight = { x: ball.x, y: Math.max(ball.y, groundAt(wx, wz) / SCALE) + (devCam ? 2 : 60) / SCALE, z: ball.z, vx: 0, vz: 0 };
  pinned = null;
  if (!devCam) hud.toast('Flying: W A S D to go, X up, Z down, Shift for speed, B to land');
}
function touchDown() {
  if (!flight) return;
  const x = flight.x * SCALE + city.bounds.x0, z = flight.z * SCALE + city.bounds.z0;
  flight = null;
  teleport(x, z);
  if (hud.drive) snapToRoad();
}

// ———————————————— waypoints
// A place chosen on the list of places, from the address search or on the map (shift-click) becomes a waypoint: a beacon
// of gold light over it you can see across the city, a diamond on the minimap and the map, and an arrow with the way
// and the distance (hud.js). Reaching it clears it.
const beacon = createBeacon(GFX);
beacon.group.visible = false;
scene.add(beacon.group);
let waypoint = null, waypointTick = 0;
function setWaypoint(item) {
  waypoint = item ? { x: item.x, z: item.z, label: item.label ?? item.name } : null;
  hud.setWaypoint(waypoint);
  beacon.group.visible = Boolean(waypoint);
  if (!waypoint) return;
  const [tx, tz] = toTiles(waypoint.x, waypoint.z);
  beacon.place(tx, groundAt(waypoint.x, waypoint.z) / SCALE, tz);
  hud.toast(`Waypoint: ${waypoint.label}`);
}

// ———————————————— travel to an address (G)
let pendingSnap = null;
/** Goes to a place the address search found: the nearest street to it once the ground there is built. */
function goToAddress(r) {
  hud.toast(r.label, 5000);
  if (flight) { [flight.x, flight.z] = toTiles(r.x, r.z); metro?.update(r.x, r.z); primeLods(group, flight.x, flight.z); metro?.primeLods(flight.x, flight.z); return; }
  pendingSnap = { x: r.x, z: r.z, label: r.label, at: performance.now() };
  teleport(r.x, r.z);
}
/** Each frame while travelling: once the tile is built, put the player on the street in front of the address. */
function settleAtAddress() {
  if (!pendingSnap) return;
  const { x, z, at } = pendingSnap;
  if (metro && !metro.built(x, z) && performance.now() - at < 30000) return;
  const road = drive.nearest(x, z, 90);
  pendingSnap = null;
  if (road && road.d > 2) teleport(road.x, road.z);
}

// Flags: F to snip what is wrong, L to list them (flags.js).
/** The map's point under a point of the page, in meters: the camera's ray marched down to the ground. */
function toWorld(px, py) {
  const r = stage.renderer.domElement.getBoundingClientRect();
  const ndc = new GFX.Vector3(((px - r.left) / r.width) * 2 - 1, -((py - r.top) / r.height) * 2 + 1, 0.5).unproject(stage.camera);
  const o = new GFX.Vector3().setFromMatrixPosition(stage.camera.matrixWorld), d = ndc.sub(o).normalize();
  const at = (t) => [(o.x + d.x * t) * SCALE + city.bounds.x0, (o.y + d.y * t) * SCALE, (o.z + d.z * t) * SCALE + city.bounds.z0];
  // What the ray meets first, as the ball would (the ground, a street, a bridge, a roof); failing that, the ground's
  // heights (where there is no piece of the ball's world: a tile not built yet).
  const hit = rayHit(world, [o.x, o.y, o.z], [d.x, d.y, d.z]);
  if (hit !== null) return at(hit);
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

// The edits made to the city as it stands (dev mode).
const live = DEV ? createLive({
  GFX, scene, city, group, world: coreWorld, worlds: world, World, metro, painted, SCALE,
  // Every building's outline ([cell, ring, top, id]): which building a porch beside one is part of.
  *shells() { yield* city.builder.designs?.shells ?? []; if (metro) yield* metro.shells(); },
  // The shops' boards as built, to edit.
  *boards() { yield* city.boards ?? []; if (metro) yield* metro.boards(); },
  // Every road built ([key, line, width]), for a road laid by hand to stop its paint at, and to lie over.
  *roads() { yield* city.pick.roads; if (metro) yield* metro.roads(); },
}) : null;
// (For looking into from the console: `devLive`.)
if (live) globalThis.devLive = live;
const devmode = DEV ? createDevMode({
  GFX, stage, edits, metro, toWorld, groundAt, host, toast: (m) => hud.toast(m), swatch: (n) => live.swatch(n),
  // Open, the camera flies free (W A S D, X up, Z down) and the player is put away; closed, the player is put down
  // where the camera is (unless it was flying before).
  onToggle(on) {
    if (on === devCam) return;
    if (on) { devWasFlying = hud.flying; devCam = true; if (!hud.flying) hud.setFly(true); }
    else { devCam = false; if (!devWasFlying) hud.setFly(false); }
  },
  live,
  toScene: (x, y, z) => [(x - city.bounds.x0) / SCALE, y / SCALE, (z - city.bounds.z0) / SCALE],
  view: () => ({ x: ball.x * SCALE + city.bounds.x0, z: ball.z * SCALE + city.bounds.z0, camera: { yaw: stage.view.yaw, pitch: stage.view.pitch, zoom: stage.view.zoom } }),
  *shells() { yield* city.builder.designs?.shells ?? []; if (metro) yield* metro.shells(); },
  *roads() { yield* city.pick.roads; if (metro) yield* metro.roads(); },
  *trees() { for (const list of city.builder.fullTrees?.values() ?? []) yield* list; if (metro) yield* metro.trees(); },
}) : null;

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
/** The lamps nearest (x, z) meters lit, at night. */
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

let accumulator = 0, boostK = 1;
/** A camera pinned somewhere by `city.look` (for looking round the city from the console), or null to follow the ball. */
let pinned = null;
stage.target.set(...start);
stage.view.step(1, true);
if (saved?.camera) { Object.assign(stage.view.aim, saved.camera); Object.assign(stage.view, saved.camera); stage.view.step(1, true); }
// The buildings round the start in full detail before the city is shown, not sharpening as you watch.
await say('finishing the buildings…');
primeLods(group, stage.target.x, stage.target.z);
if (metro) {
  // A tile built under a ball that was waiting for it: the ball is put back on its ground.
  metro.onTile = (key, tile) => {
    // (Built with dev mode's edits: what was made of them here, beside it, is let go.)
    live?.tileBuilt(key);
    drive.add(key, tile.drive ?? [], tile.lots ?? []);
    if (hud.drive) snapToRoad();
    const bx = ball.x * SCALE + city.bounds.x0, bz = ball.z * SCALE + city.bounds.z0;
    if (!metro.built(bx, bz)) return;
    const y = groundAt(bx, bz) / SCALE + ball.r + 0.3;
    if (ball.y < y) { ball.y = y; ball.vy = 0; }
  };
  metro.onDrop = (key) => drive.remove(key);
  metro.update(spot.x, spot.z);
}
await cast();
document.getElementById('loading').classList.add('done');
console.log('ready in', Math.round(performance.now()), 'ms');

// `?dev` opens it at once.
if (devmode && params.has('dev')) devmode.toggle(true);
stage.run((dt) => {
  devmode?.update();
  if (avatar) avatar.group.visible = !devCam;
  spire?.update(dt);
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
  // (Where the camera itself is, in meters: a building it is inside is drawn as from afar.)
  const cam = stage.camera.position, eye = [cam.x * SCALE + city.bounds.x0, cam.y * SCALE, cam.z * SCALE + city.bounds.z0];
  chooseLods(group, stage.target.x, stage.target.z, eye);
  if (metro) {
    // The tiles round where the camera looks (the ball, or where `look` points it), asked for as it goes.
    metro.update(stage.target.x * SCALE + city.bounds.x0, stage.target.z * SCALE + city.bounds.z0);
    metro.chooseLods(stage.target.x, stage.target.z, eye);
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
  settleAtAddress();
  const def = PLAYERS[playerId];
  let px, py, pz, pvx = 0, pvz = 0;
  if (flight) {
    // Flying: no physics, the camera's own point goes where the stick says, and up and down as asked.
    const sp = (boosting ? FLY.boost : FLY.speed) / SCALE;
    const dir = still ? 0 : (climb || [...climbKeys][0] || 0);
    flight.vx += (ax * sp - flight.vx) * Math.min(1, dt * 3);
    flight.vz += (az * sp - flight.vz) * Math.min(1, dt * 3);
    flight.x += flight.vx * dt; flight.z += flight.vz * dt;
    const fx = flight.x * SCALE + city.bounds.x0, fz = flight.z * SCALE + city.bounds.z0;
    flight.y = Math.max(groundAt(fx, fz) / SCALE + (devCam ? 0.5 : FLY.floor) / SCALE, Math.min(FLY.ceiling / SCALE, flight.y + dir * (boosting ? 2.4 : 1) * FLY.climb / SCALE * dt));
    if (metro) {
      const [ex0, ez0, ex1, ez1] = metro.edge.map((v, i) => (v - (i % 2 ? city.bounds.z0 : city.bounds.x0)) / SCALE);
      flight.x = Math.max(ex0 + 2, Math.min(ex1 - 2, flight.x)); flight.z = Math.max(ez0 + 2, Math.min(ez1 - 2, flight.z));
    }
    px = flight.x; py = flight.y; pz = flight.z; pvx = flight.vx; pvz = flight.vz;
    accumulator = 0;
    spinRate[0] = spinRate[2] = 0;
    avatar.update(dt, { x: px, y: py, z: pz, vx: pvx, vz: pvz, ix: ax, iz: az, vy: dir * FLY.climb / SCALE, grounded: false, flying: true, q, boosting, radius: def.radius, vyBefore: 0 });
    roll?.set({ gain: 0, filter: 160 });
  } else {
    accumulator = Math.min(accumulator + dt, STEP * 12);
    // Where the ground under the ball is not built yet, the ball waits for it.
    const bx = ball.x * SCALE + city.bounds.x0, bz = ball.z * SCALE + city.bounds.z0;
    if (metro && !metro.built(bx, bz)) accumulator = 0;
    world.settle();
    const sp = hud.drive ? def.drive : def.speeds;
    const speeds = boosting ? { topSpeed: sp.boost, push: sp.push } : (sp.pushWalk ? { topSpeed: sp.walk, push: sp.pushWalk } : { topSpeed: sp.walk });
    if (def.vehicle) {
      // W / S are the throttle and the brake (and reverse), A / D steer; Shift or Space the boost. A vehicle held up
      // by something loses its speed to it, as the ball does.
      const car = avatar.car, k = still ? { x: 0, y: 0 } : input.stick();
      const fwd = (ball.vx * Math.sin(car.heading) + ball.vz * Math.cos(car.heading)) * SCALE;
      const held = Math.abs(car.speed) > 2 && fwd * Math.sign(car.speed) < Math.abs(car.speed) * boostK * 0.12;
      // On the roads it helps to keep along them: let go of the wheel and it straightens to the road's line, which also
      // slides it off a kerb it has run at instead of stopping against it.
      let steer = -Math.max(-1, Math.min(1, k.x));
      // A key is the whole lock at once, and at speed that whips a car round (the car's lock at 38 m/s turns it 170° a
      // second): by hand it turns at most about 65° a second, however fast it goes.
      const D = car.drive, v = Math.abs(car.speed);
      if (D && v > 1) {
        const lock = D.steerLock * (1 - Math.min(v / D.steerFade, D.steerFadeMax));
        steer *= Math.min(1, 1.1 / ((v / D.wheelbase) * Math.tan(lock)));
      }
      if (hud.drive && !k.x && Math.abs(car.speed) > 1) {
        const h = car.heading, [wx, wz] = metersOf(), way = drive.along(wx, wz, 40, [Math.sin(h), Math.cos(h)]);
        if (way) {
          const sgn = Math.sign(car.speed);
          const a = Math.atan2(way[0], way[1]);
          const off = ((a - h + Math.PI * 1.5) % Math.PI + Math.PI) % Math.PI - Math.PI / 2;  // -90..90: the nearer sense
          // Only a small straightening (a street at a sharp angle to the car is one it is not on), and gently.
          if (Math.abs(off) < 0.5) steer = Math.max(-0.4, Math.min(0.4, off * 1.2)) * sgn;
        }
      }
      // Shift or Space is the boost: more shove from the engine and a higher top speed (eased in and out).
      boostK += ((boosting ? 1.7 : 1) - boostK) * Math.min(1, dt * 1.5);
      car.update(dt, { throttle: Math.max(0, k.y) * (boosting ? 2.2 : 1), brake: Math.max(0, -k.y), steer, handbrake: held });
      // The camera comes round behind it (not while it is being turned by hand).
      if (Math.abs(car.speed) > 1.5 && !look.turn) {
        const want = car.heading + (car.speed > 0 ? Math.PI : 0), a = stage.view.aim;
        const d = ((want - a.yaw + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
        a.yaw += d * Math.min(1, dt * 1.6);
      }
    }
    while (accumulator >= STEP) {
      accumulator -= STEP;
      vyBefore = ball.vy;
      if (def.vehicle) {
        // A car rides over the bumps: nothing it drives over launches it (the ground pushes back up, but not past it).
        if (ball.grounded && ball.vy > 0) ball.vy = 0;
        if (ball.grounded) {
          const v = avatar.car.speed * boostK / SCALE, h = avatar.car.heading;
          ball.vx = Math.sin(h) * v; ball.vz = Math.cos(h) * v;
        }
      } else if (sp.walker) {
        // On foot: the keys set the speed (eased over a stride), not a push on a rolling ball; in the air, a little control.
        const top = boosting ? sp.boost : sp.walk, len = Math.min(1, Math.hypot(ax, az));
        const tx = len ? ax / Math.hypot(ax, az) * len * top : 0, tz = len ? az / Math.hypot(ax, az) * len * top : 0;
        const rate = (ball.grounded ? 40 : 6) * STEP;
        const dx = tx - ball.vx, dz = tz - ball.vz, d = Math.hypot(dx, dz);
        if (d <= rate) { ball.vx = tx; ball.vz = tz; } else { ball.vx += dx / d * rate; ball.vz += dz / d * rate; }
      }
      const hit = stepBall(ball, world, sp.walker || def.vehicle ? 0 : ax, sp.walker || def.vehicle ? 0 : az, STEP, sp.walker || def.vehicle ? { push: 0, airPush: 0, drag: 0, topSpeed: 99 } : speeds);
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
    if (ball.grounded) rollSpin(ball, spinRate);
    turn(q, spinRate, dt);
    avatar.update(dt, { x: ball.x, y: ball.y, z: ball.z, vx: ball.vx, vz: ball.vz, vy: ball.vy, grounded: ball.grounded, flying: false, q, boosting, radius: ball.r, vyBefore, ix: ax, iz: az });
    roll?.set({ gain: ball.grounded && !def.speeds.walker && !def.vehicle ? Math.min(0.25, Math.hypot(ball.vx, ball.vz) * 0.025) : 0, filter: 160 + Math.hypot(ball.vx, ball.vz) * 85 });
    px = ball.x; py = ball.y; pz = ball.z; pvx = ball.vx; pvz = ball.vz;
  }

  const k = pinned ? 0 : 1 - Math.exp(-6 * dt);
  stage.target.x += (px - stage.target.x) * k;
  stage.target.y += (py - stage.target.y) * k;
  stage.target.z += (pz - stage.target.z) * k;

  if (waypoint) {
    beacon.update(dt);
    // The ground under it as the tiles there are built; and arrival.
    if (waypointTick++ % 45 === 0) beacon.setGround(groundAt(waypoint.x, waypoint.z) / SCALE);
    if (Math.hypot(px * SCALE + city.bounds.x0 - waypoint.x, pz * SCALE + city.bounds.z0 - waypoint.z) < 22) {
      hud.toast(`Arrived: ${waypoint.label}`, 4500);
      setWaypoint(null);
    }
  }

  lastLook += dt;
  const mx = px * SCALE + city.bounds.x0, mz = pz * SCALE + city.bounds.z0;
  if (lastLook > 0.5) { lastLook = 0; streetName = nameNear(mx, mz); }
  const ahead = toGround({ x: 0, y: 1 }, stage.view.yaw);
  hud.update({ x: mx, z: mz, ahead, mps: Math.hypot(pvx, pvz) * SCALE, boosting: boosting && Math.hypot(ax, az) > 0.1, wait: Boolean(metro && !flight && !metro.built(mx, mz)), streetName });
});

/** For the console, and for a test to drive. */
/** Puts the ball at (x, z) meters from the middle of the map. */
function teleport(x, z) {
  const [tx, tz] = toTiles(x, z);
  pinned = null;
  // Flying: the camera's own point is what moves (the ball stays where it was), kept up over the ground it lands over.
  if (flight) {
    flight.x = tx; flight.z = tz; flight.vx = 0; flight.vz = 0;
    flight.y = Math.max(flight.y, (groundAt(x, z) + FLY.floor) / SCALE);
    metro?.update(x, z);
    primeLods(group, tx, tz);
    metro?.primeLods(tx, tz);
    streetName = nameNear(x, z);
    return;
  }
  // The tiles there are asked for now; until the one under the ball is built, the ball waits over the far ground.
  metro?.update(x, z);
  placeBall(ball, tx, groundAt(x, z) / SCALE + ball.r + 0.5, tz);
  stage.target.set(ball.x, ball.y, ball.z);
  stage.view.step(1, true);
  // What is there in full detail at once, not sharpening a cell at a time round the ball as it lands.
  primeLods(group, tx, tz);
  metro?.primeLods(tx, tz);
  streetName = nameNear(x, z);
}

/**
 * Points the camera at (x, z) meters (y meters up, the ground's height if left out), from `yaw`, `pitch` and `zoom`,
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
  primeLods(group, tx, tz);
  metro?.update(x, z);
  metro?.primeLods(tx, tz);
}

globalThis.city = { drive, hud, setWaypoint, setPlayer, PLAYERS, takeOff, touchDown, goToAddress, get flight() { return flight; }, group, metro, teleport, look, ocean, ball, stage, world, terrain: city.terrain, builder: city.builder, input, start, SCALE, bounds: city.bounds };
