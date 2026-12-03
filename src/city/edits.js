/**
 * Edits made by hand in dev mode (src/devmode.js), kept in public/data/edits.json and built into the city each time it
 * is built (world.js). Positions are meters from the middle of downtown (x east, z south), as everywhere else. In the
 * order they were made, a later one over an earlier:
 *
 *   { kind: 'paint', material, ring: [[x, z], …] }          a patch of ground laid with one of the city's surfaces
 *   { kind: 'paint', material, rings, lift? }               (or filled with the paint can: its outline and holes,
 *                                                           just over the surface it was poured on; `parts`: [rings, …],
 *                                                           several pieces, as the gap filler lays strips not joined)
 *   (`lift`: just over a street it was painted on; `plane`: [a, b, c], y = ax + bz + c, the deck or roof it was on)
 *   { kind: 'terrain', op, r, strength, target?, dabs }     a brush stroke on the landscape (each dab's middle; or
 *                                                           `pts`, dabbed along): op 'raise' | 'lower' |
 *                                                           'smooth' | 'flatten' | 'level' (to `target` meters)
 *   { kind: 'raise' | 'lower', x, z, r, amount }            (one click: a smooth rise or dip)
 *   { kind: 'flatten', x, z, r }                            (one click: levelled to its mean)
 *   { kind: 'water', ring, level }                          a pond, dug out under its surface at `level`
 *   { kind: 'road', class, line, width?, walks?, median?, medianSurface?, bridge?, rise? }
 *                                                           a street or path; `walks`: with a pavement each side;
 *                                                           `bridge`: a span raised to clear what it crosses; `rise` (meters): held that
 *                                                           high over the ground, coming down at road grade;
 *                                                           `median` (meters): a boulevard, a carriageway each side
 *   { kind: 'unroad', key }                                 a road of the map taken away (`roadKey`)
 *   { kind: 'tree', x, z, h, r, conifer? }                  a tree planted
 *   { kind: 'cut', x, z, r } or { kind: 'cut', pts, r }     every tree within r (of each point of a stroke) taken away
 *   { kind: 'treemove', from: [x, z], to: [x, z] }          the tree nearest `from` moved to `to`
 *   { kind: 'building', id, ring, height, style | look, wall?, roof?, glass? }
 *                                                           a building put up on a footprint drawn
 *   { kind: 'remove', of }                                  a building taken away (`of`: its id)
 *   { kind: 'style', of, style?, look?, height?, wall?, roof?, glass? }
 *                                                           a building built as another kind (or as a landmark looks),
 *                                                           to another height, or in other materials
 *   { kind: 'sign', of, name, text?, dt?, dy?, remove? } a shop's board (`of` its building, `name` the one it had):
 *                                                           its words, slid along its wall, up or down, or taken down
 *   { kind: 'newsign', of, text, signKind?, A, B, n, L, t0, t1, dy? }
 *                                                           a board put up on a building's wall
 *   { kind: 'move', of, dx, dz, turn? }                     a building moved (and turned, radians, about its middle)
 *
 * Each also has an `id` of its own (the edit's, for undoing it). What is put somewhere (a road, a building, a pond, a
 * tree) is built by the piece of the city its middle is in, so it is built once.
 */
import { alongGround, coverOf, drape, ribbon, roadKey, widthOf } from './ground.js';
import { edgeDistance, inside } from './geometry.js';
import { SURFACES } from './surfaces.js';
import { recipe } from './rt/look.js';
import { LOOKS } from './rt/looks.js';
import { PALETTES, heightOf } from './rt/buildings.js';
import { boardUsed } from './storefronts.js';

/**
 * Every surface the city is drawn in, that may be painted on the ground: [group, [material, label], …]. The ground's
 * own (as world.js and ground.js lay them), the painted surfaces of the roofs and walls, and every material the
 * buildings are built in (rt/look.js), in each color the designs give them.
 */
const GROUND_PAINTS = [
  ['road:sidewalk', 'Sidewalk (stone)'], ['road:concrete', 'Concrete'], ['surface:concrete', 'Concrete, dark'], ['road:asphalt', 'Asphalt (street)'],
  ['road:lot', 'Asphalt, old (parking lot)'], ['ground:plaza', 'Plaza slabs'], ['ground:path', 'Plaza path'], ['ground:stone', 'Stone'],
  ['ground:pavers', 'Brick pavers'], ['ground:lawn', 'Grass'], ['ground:turf', 'Turf'], ['surface:dirt', 'Dirt'], ['ground:ballast', 'Gravel (ballast)'],
  ['ground:riverbed', 'Riverbed silt'], ['road:paint-white', 'Road paint, white'], ['road:paint-yellow', 'Road paint, yellow'], ['water', 'Water (flat)'],
];
const PAINTED = [
  ['ground:gravel-roof', 'Roof gravel'], ['ground:shingles-charcoal', 'Shingles, charcoal'], ['ground:shingles-brown', 'Shingles, brown'],
  ['ground:membrane-white', 'Roof membrane, white'], ['ground:membrane-gray', 'Roof membrane, gray'],
  ...['curtain', 'precast', 'terracotta', 'sandstone', 'glass-bronze', 'glass-blue', 'glass-teal', 'glass-dark', 'limestone', 'historic', 'historic-arched', 'concrete']
    .map((k) => [`ground:facade-${k}`, `Facade, ${k.replace('-', ' ')}`]),
];
const PLAIN = ['Limestone', 'Sandstone', 'Terracotta', 'Stone_Base', 'Precast', 'Concrete', 'Concrete_Dark', 'Concrete_Board', 'Curb', 'Asphalt', 'Asphalt_Old',
  'Pavers_Brick', 'Sidewalk', 'Plaza', 'Grass', 'Ground_Dirt', 'Ballast', 'Bark', 'Wood', 'Slate', 'Roof_Gravel', 'Roof_Green', 'Roof_Membrane',
  'Metal_Panel', 'Metal_Panel_Dark', 'GarageDoor', 'Rubber', 'Steel_Dark', 'Fascia', 'Frame_White', 'Mullion', 'Mullion_Silver', 'Spandrel',
  'Glass_Blue', 'Glass_Dark', 'Glass_Teal', 'Glass_Bronze', 'Glass_Silver', 'Window', 'StoreGlass', 'StainedGlass', 'Interior', 'Water'];
const name = (m) => m.replace(/^M_/, '').replace(/_/g, ' ');
export const MATERIALS = {
  brick: PALETTES.BRICKS.map((c) => `M_Brick_${c}`),
  siding: PALETTES.SIDINGS.map((c) => `M_Siding_${c}`),
  stucco: PALETTES.STUCCO.map((c) => `M_Stucco_${c}`),
  shingles: PALETTES.SHINGLES.map((c) => `M_Shingles_${c}`),
  plain: PLAIN.map((m) => `M_${m}`),
};
export const PAINTS = [
  ['Ground', GROUND_PAINTS],
  ['Roofs and facades', PAINTED],
  ['Brick', MATERIALS.brick.map((m) => [m, `Brick #${m.slice(8)}`])],
  ['Siding', MATERIALS.siding.map((m) => [m, `Siding #${m.slice(9)}`])],
  ['Stucco', MATERIALS.stucco.map((m) => [m, `Stucco #${m.slice(9)}`])],
  ['Shingles', MATERIALS.shingles.map((m) => [m, `Shingles #${m.slice(11)}`])],
  ['Building materials', MATERIALS.plain.map((m) => [m, name(m)])],
];
/** What a building's walls, roofs and glass may be built in instead (dev mode's Select). */
export const WALL_MATERIALS = [...MATERIALS.brick, ...MATERIALS.siding, ...MATERIALS.stucco,
  ...['Limestone', 'Sandstone', 'Terracotta', 'Stone_Base', 'Precast', 'Concrete', 'Concrete_Dark', 'Concrete_Board', 'Metal_Panel', 'Metal_Panel_Dark', 'Wood', 'Glass_Blue', 'Glass_Dark', 'Glass_Teal', 'Glass_Bronze', 'Glass_Silver'].map((m) => `M_${m}`)];
export const ROOF_MATERIALS = [...MATERIALS.shingles, ...['Slate', 'Roof_Membrane', 'Roof_Gravel', 'Roof_Green', 'Metal_Panel', 'Metal_Panel_Dark', 'Concrete'].map((m) => `M_${m}`)];
export const GLASS_MATERIALS = ['Glass_Blue', 'Glass_Dark', 'Glass_Teal', 'Glass_Bronze', 'Glass_Silver', 'Window', 'StoreGlass', 'StainedGlass'].map((m) => `M_${m}`);
export const materialName = (m) => PAINTS.flatMap(([, l]) => l).find(([k]) => k === m)?.[1] ?? name(m);

/** How a painted surface repeats (meters a repeat) and its tint. */
const GROUND_TILE = { 'road:paint-white': 1, 'road:paint-yellow': 1, 'road:asphalt': 2, 'road:lot': 2, 'road:concrete': 3, 'road:sidewalk': 3, 'ground:turf': 1.5,
  'ground:lawn': 1.5, 'ground:riverbed': 1.5, 'ground:pavers': 1.6, 'ground:plaza': 3, 'ground:path': 2, 'ground:stone': 2, 'ground:ballast': 2, 'surface:dirt': 2, 'surface:concrete': 3, water: 8 };
function paintOf(material) {
  if (GROUND_TILE[material]) return { tile: GROUND_TILE[material], color: [1, 1, 1] };
  const k = material.slice(material.indexOf(':') + 1);
  if (/^(ground|road):/.test(material) && SURFACES[k]) return { tile: SURFACES[k].tile, color: [1, 1, 1] };
  // Rivertown's materials: as their designs lay them, a repeat their real size (rt/mesh.js).
  if (material.startsWith('M_')) return { tile: recipe(material).size?.[0] ?? 1, color: [1, 1, 1] };
  // Anything else the city is drawn in (taken up with the eyedropper): the ground's grass, a wall's painted face.
  if (/^(surface|ground|road|wall|prop):/.test(material)) return { tile: material.startsWith('surface:') ? 1.5 : 3, color: [1, 1, 1] };
  return null;
}

/** The kinds of path laid without pavements beside them, nor a median. */
const WALKERS = ['footway', 'path', 'cycleway', 'steps', 'bridleway', 'track', 'pedestrian'];

/** What a boulevard's median may be. */
export const MEDIANS = [['ground:lawn', 'Grass'], ['road:concrete', 'Concrete'], ['ground:pavers', 'Brick pavers'], ['ground:plaza', 'Plaza slabs']];

/**
 * The medians of the boulevards laid by hand (`editData`'s `medians`): raised a kerb's height over the street, its
 * top in the surface chosen and a concrete kerb down each side.
 */
export function drawMedians(builder, terrain, medians = []) {
  for (const { line, width, surface } of medians) {
    const tile = GROUND_TILE[surface] ?? 3;
    drape(builder, terrain, surface, [[...offsetLine(line, width / 2 - 0.15), ...offsetLine(line, -(width / 2 - 0.15)).reverse()]], { lift: 0.36, tile, color: [1, 1, 1], most: 3, collide: true });
    for (const s of [1, -1]) ribbon(builder, terrain, 'road:concrete', offsetLine(line, s * (width / 2 - 0.15)), 0.3, { lift: 0.37, tile: 3, color: [0.92, 0.92, 0.9], collide: true, snug: 0.08 });
  }
}

/** The kinds of road that may be laid: the map's classes, as ground.js lays them. */
export const ROADS = [
  { class: 'motorway', label: 'Freeway' }, { class: 'trunk', label: 'Highway' }, { class: 'primary', label: 'Main road' },
  { class: 'secondary', label: 'Secondary road' }, { class: 'tertiary', label: 'Avenue' }, { class: 'residential', label: 'Street' },
  { class: 'unclassified', label: 'Minor road' }, { class: 'living_street', label: 'Shared street' }, { class: 'service', label: 'Alley / drive' },
  { class: 'pedestrian', label: 'Pedestrian street' }, { class: 'footway', label: 'Sidewalk / footpath' }, { class: 'path', label: 'Park path' },
  { class: 'cycleway', label: 'Bike path' }, { class: 'track', label: 'Dirt track' }, { class: 'bridleway', label: 'Trail' }, { class: 'steps', label: 'Steps' },
];

/** The kinds of building a building may be built as: rt/buildings.js's archetypes, and each landmark's look. */
export const STYLES = ['house', 'heritage', 'townhouse', 'apartments', 'mainstreet', 'mixed', 'office', 'hotel', 'school', 'college',
  'hospital', 'civic', 'church', 'fastfood', 'mart', 'bigbox', 'factory', 'warehouse', 'parking', 'station', 'stadium', 'shed', 'canopy'];
export const LANDMARKS = Object.keys(LOOKS);

/**
 * How high a painted patch lies over the ground: over the lawns, plazas, car parks and pavements (0.16), under the
 * streets (0.19 and up). A later patch lies a little over an earlier one where they overlap.
 */
const LIFT = 0.165, STEP = 0.008, LAYERS = 3;

const smooth = (t) => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };
const mid = (pts) => [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];

/** Whether (x, z) is within `box` ([x0, z0, x1, z1]) and not in `hole`: built by this piece of the city. */
export function owns(x, z, box, hole = null) {
  if (box && (x < box[0] || x >= box[2] || z < box[1] || z >= box[3])) return false;
  return !(hole && x > hole[0] && x < hole[2] && z > hole[1] && z < hole[3]);
}
/** Whether a ring's (or a line's) middle is this piece's. */
export const ownsRing = (ring, box, hole = null) => owns(...mid(ring), box, hole);

/** A road of the map, known again: by its two ends (ground.js). */
export { roadKey };

/** A line moved `d` meters to its left (as it runs), its corners mitred. */
export function offsetLine(line, d) {
  const out = [];
  for (let i = 0; i < line.length; i++) {
    const a = line[Math.max(0, i - 1)], b = line[Math.min(line.length - 1, i + 1)], p = line[i];
    const seg = (u, v) => { const L = Math.hypot(v[0] - u[0], v[1] - u[1]) || 1; return [-(v[1] - u[1]) / L, (v[0] - u[0]) / L]; };
    const n1 = seg(i ? a : p, i ? p : b), n2 = seg(i < line.length - 1 ? p : a, i < line.length - 1 ? b : p);
    let nx = n1[0] + n2[0], nz = n1[1] + n2[1];
    const L = Math.hypot(nx, nz) || 1;
    nx /= L; nz /= L;
    const k = Math.min(3, 1 / Math.max(0.3, nx * n1[0] + nz * n1[1]));
    out.push([+(p[0] + nx * d * k).toFixed(2), +(p[1] + nz * d * k).toFixed(2)]);
  }
  return out;
}

/** A line without a point repeated (a road finished by a double click ends in two or three at one spot, and the strip pinches there). */
const thin = (line) => line.filter((p, i) => !i || i === line.length - 1 || Math.hypot(p[0] - line[i - 1][0], p[1] - line[i - 1][1]) > 0.3);

const roadOf = (e, line = e.line, cls = e.class, width = e.width) => ({
  line: thin(line), subtype: 'road', class: cls, subclass: cls === 'footway' && e.walks ? 'sidewalk' : null, surface: null,
  // (A bridge or an overpass: a span the whole way, raised to clear what it crosses, or `rise` meters over the ground.)
  flags: e.bridge || e.rise ? [{ values: ['is_bridge'], between: [0, 1] }] : null, level: e.bridge || e.rise ? [{ value: 1, between: [0, 1] }] : null,
  ...(e.rise > 0 ? { rise: +e.rise } : {}),
  width: width ? [{ value: +width, between: null }] : null, name: e.name ?? null, edited: true,
});

/**
 * Roads laid by hand, joined to the streets they meet, as the map's own are: it draws a junction (the corners filled,
 * the lane paint stopped short) only where streets end at one point, and cuts a street at each street that meets it.
 * So an end of a new road within 3.5 m of another's end goes to it, and one on the side of a street (within a meter
 * and a half) cuts that street in two there and ends on the cut. Returns the roads, the new ones among them.
 */
function joinRoads(roads, laid) {
  const driven = (r) => r.subtype === 'road' && r.line?.length > 1 && !WALKERS.includes(r.class) && r.subclass !== 'crosswalk';
  const out = roads.slice();
  const mine = laid.map((r) => ({ ...r, line: r.line.map((p) => p.slice()) }));
  const segd = (p, a, b) => {
    const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / l2));
    return { d: Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dz * t), at: [a[0] + dx * t, a[1] + dz * t], t };
  };
  for (const r of mine) {
    if (!driven(r) || r.subclass) continue;
    for (const end of [0, 1]) {
      const k = end ? r.line.length - 1 : 0, p = r.line[k];
      // Another road's end close by: this goes to it.
      let near = null;
      for (const o of [...out, ...mine]) {
        if (o === r || !driven(o)) continue;
        for (const q of [o.line[0], o.line.at(-1)]) {
          const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
          if (d < 3.5 && (!near || d < near.d)) near = { d, q };
        }
      }
      if (near) { if (near.d > 0.01) r.line[k] = [near.q[0], near.q[1]]; continue; }
      // Or the side of a road: that one is cut there.
      let best = null;
      for (let n = 0; n < out.length; n++) {
        const o = out[n];
        if (!driven(o) || o.ctx) continue;
        for (let i = 1; i < o.line.length; i++) {
          const m = segd(p, o.line[i - 1], o.line[i]);
          if (m.d < 1.5 && (!best || m.d < best.d)) best = { ...m, n, i };
        }
      }
      if (!best) continue;
      const o = out[best.n], at = [+best.at[0].toFixed(2), +best.at[1].toFixed(2)];
      // (Not at its own ends: a cut there makes a piece of nothing.)
      if (Math.hypot(at[0] - o.line[0][0], at[1] - o.line[0][1]) < 1 || Math.hypot(at[0] - o.line.at(-1)[0], at[1] - o.line.at(-1)[1]) < 1) continue;
      const a = [...o.line.slice(0, best.i), at], b = [at, ...o.line.slice(best.i)];
      out.splice(best.n, 1, { ...o, line: a }, { ...o, line: b });
      r.line[k] = at;
    }
  }
  return [...out, ...mine];
}

/** The building a remove, style or move edit is of: `of` (or, as the first edits had it, `id`). */
export const buildingOf = (e) => e.of ?? e.id;

/** Turns and moves a ring about (cx, cz). */
const shift = (ring, cx, cz, dx, dz, turn) => {
  const c = Math.cos(turn), s = Math.sin(turn);
  return ring.map(([x, z]) => [cx + (x - cx) * c - (z - cz) * s + dx, cz + (x - cx) * s + (z - cz) * c + dz]);
};

/**
 * The map as edited, before anything is built of it: buildings taken away, moved, built otherwise and put up; roads
 * taken away and laid; ponds. `own`, `hole`: what this piece of the city builds; `key`: its name (for the ids of its
 * buildings that have none, from where they are in its list, as world.js would name them).
 */
export function editData(data, edits = [], { own = null, hole = null, key = 'core' } = {}) {
  if (!edits?.length) return data;
  const of = (k) => edits.filter((e) => e.kind === k);
  let buildings = data.buildings.map((b, i) => (b.id ? b : { ...b, id: `${key}_${i}` }));
  let lidar = data.lidar;
  const gone = new Set(of('remove').map(buildingOf));
  const restyle = new Map(), moves = new Map();
  for (const e of of('style')) {
    const was = restyle.get(buildingOf(e)) ?? {}, now = { ...was };
    for (const k of ['style', 'look', 'height', 'wall', 'roof', 'glass']) if (e[k]) now[k] = e[k];
    // A kind chosen undoes a look chosen before it, and a look a kind.
    if (e.style) delete now.look;
    if (e.look) delete now.style;
    restyle.set(buildingOf(e), now);
  }
  for (const e of of('move')) {
    const m = moves.get(buildingOf(e)) ?? { dx: 0, dz: 0, turn: 0 };
    moves.set(buildingOf(e), { dx: m.dx + (e.dx ?? 0), dz: m.dz + (e.dz ?? 0), turn: m.turn + (e.turn ?? 0) });
  }
  // Put up by hand (in this piece, where its middle is).
  for (const e of of('building')) {
    if (!e.ring || e.ring.length < 3 || !ownsRing(e.ring, own, hole)) continue;
    buildings.push({ id: e.id, rings: [[...e.ring, e.ring[0]]], height: e.height ?? 8, fixedHeight: true, floors: null, min: null, class: null, subtype: null, name: null, use: null, ...(e.look ? { look: e.look } : { style: e.style ?? 'mainstreet' }), ...(e.wall ? { wall: e.wall } : {}), ...(e.roof ? { roof: e.roof } : {}), ...(e.glass ? { glass: e.glass } : {}) });
  }
  if (gone.size || restyle.size || moves.size) {
    buildings = buildings.filter((b) => !gone.has(b.id)).map((b) => {
      const st = restyle.get(b.id), mv = moves.get(b.id);
      if (!st && !mv) return b;
      let out = { ...b };
      if (st?.style) { out.style = st.style; delete out.look; }
      if (st?.look) { out.look = st.look; delete out.style; }
      for (const k of ['wall', 'roof', 'glass']) if (st?.[k]) out[k] = st[k];
      // (Built to the height set, but as the kind of building it was at its own height, a kind not being chosen.)
      if (st?.height) { out.kindHeight ??= heightOf({ ...b, measured: lidar?.[b.id] ?? b.measured }); out.height = st.height; out.floors = null; out.fixedHeight = true; }
      if (mv) {
        const [cx, cz] = mid(b.rings[0]);
        out.rings = b.rings.map((r) => shift(r, cx, cz, mv.dx, mv.dz, mv.turn));
        const m = lidar?.[b.id];
        if (m) {
          const parts = m.parts?.map(([lo, hi, pieces]) => [lo, hi, pieces.map((rings) => rings.map((r) => shift(r, cx, cz, mv.dx, mv.dz, mv.turn)))]);
          lidar = { ...lidar, [b.id]: { ...m, parts } };
        }
      }
      return out;
    });
  }
  // Roads: those taken away, and those laid (a street with its pavements).
  const unroad = new Set(of('unroad').map((e) => e.key));
  let roads = unroad.size ? data.roads.filter((r) => !unroad.has(roadKey(r))) : data.roads;
  const laid = [], medians = [];
  for (const e of of('road')) {
    if (!e.line || e.line.length < 2 || !ownsRing(e.line, own, hole) || unroad.has(roadKey(e))) continue;
    const r = roadOf(e), m = WALKERS.includes(e.class) ? 0 : +e.median || 0;
    let half = widthOf(r) / 2;
    if (m > 0) {
      // A boulevard: two carriageways (as the map draws a divided street: one each way, the same name, so ground.js
      // paints each with its yellow line by the median), and the median between them.
      const name = e.name ?? 'Boulevard', off = half + m / 2;
      laid.push(roadOf({ ...e, name }, offsetLine(e.line, -off)), roadOf({ ...e, name }, offsetLine(e.line, off).reverse()));
      medians.push({ line: e.line, width: m, surface: e.medianSurface ?? 'ground:lawn' });
      half = off + half;
    } else laid.push(r);
    if (e.walks && !WALKERS.includes(e.class)) {
      const d = half + 1.25;
      for (const s of [1, -1]) laid.push({ ...roadOf({ ...e, walks: true, bridge: false, rise: 0 }, offsetLine(e.line, d * s), 'footway', 2.2) });
    }
  }
  // (A road laid by hand and taken away again later, a carriageway or a pavement of it: gone too.)
  if (laid.length) {
    roads = joinRoads(roads, laid.filter((r) => !unroad.has(roadKey(r))));
  }
  // Ponds: water the city knows of, at their own level (in this piece, where their middle is).
  const ponds = of('water').filter((e) => e.ring?.length >= 3 && ownsRing(e.ring, own, hole));
  return { ...data, buildings, lidar, roads, ponds, medians };
}

/**
 * The trees as edited: those cut and moved, and those planted (in this piece). `trees` in scripts/trees.py's
 * format, [x, z, height, crown radius, conifer?, r, g, b]. Returns [kept, planted]: the planted are planted wherever
 * they are put, the pavement or not.
 */
export function editTrees(trees = [], edits = [], own = null, hole = null) {
  let kept = trees, planted = [];
  for (const e of edits) {
    if (e.kind === 'cut') {
      // (One circle, or a brush stroke of them: `pts`.)
      const r2 = e.r * e.r, at = e.pts ?? [[e.x, e.z]];
      const out = (t) => at.every(([x, z]) => (t[0] - x) ** 2 + (t[1] - z) ** 2 > r2);
      kept = kept.filter(out); planted = planted.filter(out);
    } else if (e.kind === 'tree') {
      if (owns(e.x, e.z, own, hole)) planted.push([e.x, e.z, e.h ?? 12, e.r ?? 4, e.conifer ? 1 : 0, 92, 120, 70]);
    } else if (e.kind === 'treemove') {
      let best = null, list = null;
      for (const l of [kept, planted]) for (const t of l) {
        const d = Math.hypot(t[0] - e.from[0], t[1] - e.from[1]);
        if (d < 1.5 && (!best || d < best.d)) { best = { t, d }; list = l; }
      }
      if (!best) continue;
      if (list === kept) kept = kept.filter((t) => t !== best.t); else planted = planted.filter((t) => t !== best.t);
      if (owns(e.to[0], e.to[1], own, hole)) planted.push([e.to[0], e.to[1], ...best.t.slice(2)]);
    }
  }
  return [kept, planted];
}

/**
 * The shops' boards as edited (`boards` as shopfronts() makes them, for `buildings`): words changed, slid along their
 * walls, raised or lowered, taken down; and boards put up. Each keeps the name it had as `key` (what it is known by,
 * and noted as, after its words change); the atlas slots are numbered again.
 */
export function editSigns(boards = [], edits = [], buildings = []) {
  const out = boards.map((s) => ({ ...s, key: s.key ?? s.name }));
  let byId = null;
  for (const e of edits) {
    if (e.kind === 'sign') {
      const i = out.findIndex((s) => s.b.id === e.of && s.key === e.name);
      if (i < 0) continue;
      if (e.remove) { out.splice(i, 1); continue; }
      const s = out[i] = { ...out[i] };
      if (e.text != null && e.text !== '') s.name = e.text;
      if (e.dt) { const w = s.t1 - s.t0; s.t0 = Math.max(0.2, Math.min(s.L - w - 0.2, s.t0 + e.dt)); s.t1 = s.t0 + w; }
      if (e.dy) s.dy = (s.dy ?? 0) + e.dy;
      if (e.signKind) s.kind = e.signKind;
    } else if (e.kind === 'newsign') {
      byId ??= new Map(buildings.map((b) => [b.id, b]));
      const b = byId.get(e.of);
      if (!b || !e.A) continue;
      out.push({ name: e.text, key: e.id, kind: e.signKind ?? 'shop', b, A: e.A, B: e.B, n: e.n, L: e.L, t0: e.t0, t1: e.t1, room: 0, dy: e.dy ?? 0 });
    }
  }
  out.forEach((s, i) => { s.slot = i; s.used = boardUsed(s.t1 - s.t0); });
  return out;
}

/** The landscape's edits, made to `terrain` before anything is laid on it (ponds dug last, under their water). */
export function shapeGround(terrain, edits = [], ponds = []) {
  const hills = [];
  for (const e of edits) {
    if (e.kind === 'raise') { terrain.mound(e.x, e.z, e.r, Math.abs(e.amount)); hills.push([e.x, e.z, e.r]); }
    else if (e.kind === 'lower') terrain.mound(e.x, e.z, e.r, -Math.abs(e.amount));
    else if (e.kind === 'flatten') terrain.level(e.x, e.z, e.r, Math.max(4, e.r * 0.5));
    else if (e.kind === 'terrain') {
      stroke(terrain, e);
      if (e.op === 'raise') for (const [x, z] of dabsOf(e)) hills.push([x, z, e.r]);
    } else if (e.kind === 'water') dig(terrain, e);
  }
  if (hills.length) roundHills(terrain, hills);
}

/**
 * What was raised, rounded: the brush lays a dab every third of its radius on a grid of 4 m cells, so a hill made of
 * them is lumpy, a bump to each dab. Where ground was raised, it is eased toward the mean of the ground round it
 * (a few passes of a three-by-three blur, about 6 m's worth), the most in the middle of the raised ground and
 * none at its rim, so nothing beyond it moves and a path past it keeps its height.
 */
function roundHills(terrain, hills) {
  const { nx, nz, cell, x0, z0, h } = terrain;
  let lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
  for (const [x, z, r] of hills) { lo = [Math.min(lo[0], x - r), Math.min(lo[1], z - r)]; hi = [Math.max(hi[0], x + r), Math.max(hi[1], z + r)]; }
  const i0 = Math.max(1, Math.floor((lo[0] - x0) / cell)), i1 = Math.min(nx - 2, Math.ceil((hi[0] - x0) / cell));
  const j0 = Math.max(1, Math.floor((lo[1] - z0) / cell)), j1 = Math.min(nz - 2, Math.ceil((hi[1] - z0) / cell));
  if (i1 < i0 || j1 < j0) return;
  const w = new Float32Array(nx * nz);
  for (const [x, z, r] of hills) {
    const a = Math.max(1, Math.floor((x - r - x0) / cell)), b = Math.min(nx - 2, Math.ceil((x + r - x0) / cell));
    const c = Math.max(1, Math.floor((z - r - z0) / cell)), d = Math.min(nz - 2, Math.ceil((z + r - z0) / cell));
    for (let j = c; j <= d; j++) for (let i = a; i <= b; i++) {
      const t = Math.min(1, Math.max(0, (r - Math.hypot(x0 + i * cell - x, z0 + j * cell - z)) / (0.5 * r)));
      if (t > w[j * nx + i]) w[j * nx + i] = t;
    }
  }
  const passes = Math.max(1, Math.round(1.5 * (6 / cell) ** 2));
  let cur = Float32Array.from(h);
  for (let n = 0; n < passes; n++) {
    const next = Float32Array.from(cur);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      let sum = 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) sum += cur[(j + dj) * nx + i + di];
      next[j * nx + i] = sum / 9;
    }
    cur = next;
  }
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const k = j * nx + i;
    if (w[k] > 0) h[k] += (cur[k] - h[k]) * w[k];
  }
}

/** A stroke's dabs: where they were made (dev mode records them), or spaced a third of the brush along its points. */
function dabsOf(e) {
  if (e.dabs) return e.dabs;
  const pts = e.pts ?? [];
  const gap = Math.max(1, e.r / 3);
  const dabs = [];
  for (let i = 0; i < pts.length; i++) {
    if (!i) { dabs.push(pts[0]); continue; }
    const [ax, az] = pts[i - 1], [bx, bz] = pts[i], L = Math.hypot(bx - ax, bz - az);
    for (let t = gap; t <= L; t += gap) dabs.push([ax + (bx - ax) * (t / L), az + (bz - az) * (t / L)]);
  }
  return dabs;
}

/** One brush stroke: a dab every third of the brush along it, each eased out to nothing at its rim. */
function stroke(terrain, e) {
  for (const [x, z] of dabsOf(e)) terrain.brush(e.op, x, z, e.r, e.strength ?? 0.5, e.target);
}

/** A pond's bed: dug under its water, deepest in the middle, its banks rising to its edge. */
function dig(terrain, e) {
  const ring = e.ring, xs = ring.map((p) => p[0]), zs = ring.map((p) => p[1]);
  const rings = [[...ring, ring[0]]], depth = e.depth ?? 1.8;
  terrain.each(Math.min(...xs) - 6, Math.min(...zs) - 6, Math.max(...xs) + 6, Math.max(...zs) + 6, (x, z, h) => {
    const d = edgeDistance(rings, x, z);
    if (inside(rings, x, z)) return Math.min(h, e.level - 0.25 - depth * smooth(d / 8));
    // Its banks: no higher than a little over the water right at its edge, so it does not leave a moat.
    if (d < 6) return Math.min(h, Math.max(e.level + 0.15, h - (h - e.level - 0.15) * (1 - smooth(d / 6))));
    return h;
  });
}

/** The ponds' water, as planes at their levels. */
export function drawPonds(builder, ponds = []) {
  for (const e of ponds) drape(builder, { heightAt: () => e.level }, 'water', [[...e.ring, e.ring[0]]], { lift: 0, tile: 8, color: [1, 1, 1], most: 40 });
}

/** One painted patch, into `builder`; `order`: its place among the patches (a later one lies over an earlier). */
export function paintPatch(builder, terrain, e, order = 0, flats = null) {
  const p = paintOf(e.material);
  // (`parts`: several pieces, each its outline and holes, from one fill of strips that are not joined. `flats`: each
  // piece's triangles cut along the ground already, as paintCover gives them.)
  const sets = e.parts ?? [e.rings ?? (e.ring ? [e.ring] : null)];
  sets.forEach((rings, k) => paintPiece(builder, terrain, e, p, rings, order, flats?.[k]));
}
/**
 * A fill's outline as the paint can first poured it is stepped (a cell, a quarter meter, at a time), so along a street
 * that runs on a slant it makes a sawtooth, the ground showing in each tooth between it and the kerb. Each such
 * ring is straightened (its steps within 35 cm of a line become the line) and moved out 35 cm (a hole's in), under
 * what lies higher beside it, where it is hidden. Outlines drawn another way are left as they are.
 */
export function mendRings(rings) {
  // (Stepped: a few of its sides 80 cm or less long, along an axis, as the cell grid's steps are.)
  const stepped = (r) => {
    let jogs = 0;
    for (let i = 0; i < r.length; i++) {
      const p = r[i], q = r[(i + 1) % r.length], dx = Math.abs(p[0] - q[0]), dz = Math.abs(p[1] - q[1]);
      if ((dx < 1e-6 && dz <= 0.8) || (dz < 1e-6 && dx <= 0.8)) jogs++;
    }
    return jogs >= 4;
  };
  if (!rings.some(stepped)) return rings;
  const TOL = 0.35, OUT = 0.35;
  return rings.map((ring, k) => {
    let r = ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1] ? ring.slice(0, -1) : ring.slice();
    if (r.length < 8 || !stepped(r)) return ring;
    // Douglas-Peucker on the closed ring, split at its two farthest apart points.
    const dist = (p, a, b) => { const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz); return l < 1e-9 ? Math.hypot(p[0] - a[0], p[1] - a[1]) : Math.abs((p[0] - a[0]) * dz - (p[1] - a[1]) * dx) / l; };
    const keep = new Uint8Array(r.length);
    const run = (i, j) => {
      let far = -1, fd = TOL;
      for (let t = i + 1; t < j; t++) { const d = dist(r[t], r[i], r[j]); if (d > fd) { fd = d; far = t; } }
      if (far < 0) return;
      keep[far] = 1; run(i, far); run(far, j);
    };
    let o = 0, h = 0;
    for (let i = 1; i < r.length; i++) { const d = Math.hypot(r[i][0] - r[0][0], r[i][1] - r[0][1]); if (d > h) { h = d; o = i; } }
    keep[0] = keep[o] = 1; run(0, o);
    const back = r.slice(o).concat([r[0]]);
    const keepB = new Uint8Array(back.length); keepB[0] = keepB[back.length - 1] = 1;
    const runB = (i, j) => {
      let far = -1, fd = TOL;
      for (let t = i + 1; t < j; t++) { const d = dist(back[t], back[i], back[j]); if (d > fd) { fd = d; far = t; } }
      if (far < 0) return;
      keepB[far] = 1; runB(i, far); runB(far, j);
    };
    runB(0, back.length - 1);
    const out = [];
    for (let i = 0; i < o; i++) if (keep[i]) out.push(r[i]);
    for (let i = 0; i < back.length - 1; i++) if (keepB[i]) out.push(back[i]);
    r = out;
    if (r.length < 3) return ring;
    // Moved out along each corner's bisector (limited, so a sharp one does not spike).
    let area = 0;
    for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; area += p[0] * q[1] - q[0] * p[1]; }
    const side = (area > 0 ? 1 : -1) * (k === 0 ? 1 : -1); // toward the outside of the fill: right of a CCW outer ring's way
    const moved = r.map((p, i) => {
      const a = r[(i + r.length - 1) % r.length], b = r[(i + 1) % r.length];
      const n = (u, v) => { const dx = v[0] - u[0], dz = v[1] - u[1], l = Math.hypot(dx, dz) || 1; return [dz / l * side, -dx / l * side]; };
      const n1 = n(a, p), n2 = n(p, b);
      let mx = n1[0] + n2[0], mz = n1[1] + n2[1];
      const ml = Math.hypot(mx, mz);
      if (ml < 1e-6) return p;
      mx /= ml; mz /= ml;
      const k2 = Math.min(2.5, 1 / Math.max(0.2, mx * n1[0] + mz * n1[1]));
      return [+(p[0] + mx * OUT * k2).toFixed(3), +(p[1] + mz * OUT * k2).toFixed(3)];
    });
    // (A ring that has turned inside out, a hole narrower than the move, goes: for a hole, the fill closes over it.)
    let after = 0;
    for (let i = 0; i < moved.length; i++) { const p = moved[i], q = moved[(i + 1) % moved.length]; after += p[0] * q[1] - q[0] * p[1]; }
    if (after * area <= 0 || Math.abs(after) < 0.25 * Math.abs(area)) return k ? null : ring;
    // (Nor one moved out across itself, a corner's move past a side near it: as it was, it is whole.)
    return crosses(moved) ? ring : moved;
  }).filter(Boolean);
}
/** Whether a ring's sides cross each other anywhere (not where they meet, one after another). */
function crosses(r) {
  const n = r.length, side = (p, q, s) => Math.sign((q[0] - p[0]) * (s[1] - p[1]) - (q[1] - p[1]) * (s[0] - p[0]));
  for (let i = 0; i < n; i++) {
    const a = r[i], b = r[(i + 1) % n], x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]), z0 = Math.min(a[1], b[1]), z1 = Math.max(a[1], b[1]);
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const c = r[j], d = r[(j + 1) % n];
      if (Math.max(c[0], d[0]) < x0 || Math.min(c[0], d[0]) > x1 || Math.max(c[1], d[1]) < z0 || Math.min(c[1], d[1]) > z1) continue;
      if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return true;
    }
  }
  return false;
}
function paintPiece(builder, terrain, e, p, rings, order, flat = null) {
  if (!p || !rings?.[0] || rings[0].length < 3) return;
  if (!e.plane) rings = mendRings(rings);
  // Painted on something over the ground (a bridge's deck, a roof): on the plane through what it was drawn on.
  if (e.plane) {
    const [a, b, c] = e.plane;
    drape(builder, { heightAt: (x, z) => a * x + b * z + c }, e.material, rings, { lift: 0.02 + STEP * (order % LAYERS), tile: p.tile, color: p.color, most: 3, collide: true });
    return;
  }
  // (A patch filled with the paint can lies just over the surface it was poured on, under all that was over that: `lift`.
  // Cut along the ground's triangles, it is that far over it everywhere: laid flat between points that followed the
  // ground, it passed under the ground wherever it bent between them, and the grass showed through.)
  drape(builder, terrain, e.material, rings, { lift: liftOf(e, order), tile: p.tile, color: p.color, collide: true, conform: true, flat });
}
/** How far over the ground a patch on it lies, the `order`th painted: a later one a little over an earlier. */
const liftOf = (e, order) => (e.lift ?? LIFT) + STEP * (order % LAYERS);

/**
 * The paint over the ground `terrain`: each patch's pieces cut along the ground's triangles
 * (`flats`, by edit: one for each of its pieces, for paintGround to lay; `list`, the edits as paintGround lays them),
 * and what of the ground and the layers laid on it they cover (`cover`, ground.js coverOf), for those to leave out.
 * Only those this piece of the city lays (`box`, `hole`, as paintGround's): one whose middle is in another piece is
 * laid there, and that one may not be built yet, so the ground here under it is drawn.
 */
export function paintCover(terrain, edits = [], box = null, hole = null) {
  const flats = new Map(), patches = [], list = tidyDabs(edits);
  let order = 0;
  for (const e of list) {
    if (e.kind !== 'paint') continue;
    const o = order++;
    if (e.plane || !paintOf(e.material) || !ownsRing(e.parts?.[0]?.[0] ?? e.rings?.[0] ?? e.ring, box, hole)) continue;
    const sets = (e.parts ?? [e.rings ?? (e.ring ? [e.ring] : null)]).map((rings) => {
      if (!rings?.[0] || rings[0].length < 3) return null;
      const flat = alongGround(mendRings(rings), terrain);
      patches.push({ lift: liftOf(e, o), flat });
      return flat;
    });
    flats.set(e, sets);
  }
  return { list, flats, cover: coverOf(terrain, patches) };
}

/**
 * Spot strokes of the brush, one after another along a line (each a patch of a square meter or less), are one
 * ragged stripe of patches, their edges stepping in and out. Where three or more of the same surface touch, and
 * their outline is no more than half again their area (a stripe, not a ring or a scatter), they are laid as one
 * patch of the stripe's outline (the convex hull), at the height of the highest.
 */
export function tidyDabs(edits) {
  const small = [];
  edits.forEach((e, i) => {
    if (e.kind !== 'paint' || e.parts || e.plane || !e.rings || e.rings.length !== 1 || e.ring) return;
    const r = e.rings[0];
    if (r.length > 40) return;
    let a = 0;
    for (let k = 0; k < r.length; k++) { const p = r[k], q = r[(k + 1) % r.length]; a += p[0] * q[1] - q[0] * p[1]; }
    if (Math.abs(a / 2) < 6) small.push({ i, e, r, area: Math.abs(a / 2) });
  });
  if (small.length < 3) return edits;
  const parent = small.map((_, k) => k);
  const find = (k) => (parent[k] === k ? k : (parent[k] = find(parent[k])));
  const near = (a, b) => {
    for (const p of a.r) for (const q of b.r) if (Math.abs(p[0] - q[0]) < 0.6 && Math.abs(p[1] - q[1]) < 0.6 && Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.6) return true;
    return false;
  };
  for (let a = 0; a < small.length; a++) for (let b = a + 1; b < small.length; b++) {
    if (small[a].e.material === small[b].e.material && near(small[a], small[b])) parent[find(a)] = find(b);
  }
  const groups = new Map();
  small.forEach((d, k) => { const g = find(k); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(d); });
  const drop = new Set(), put = new Map();
  for (const g of groups.values()) {
    if (g.length < 3) continue;
    const pts = g.flatMap((d) => d.r).map((p) => [p[0], p[1]]).sort((p, q) => p[0] - q[0] || p[1] - q[1]);
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const half = (list) => { const h = []; for (const p of list) { while (h.length > 1 && cross(h.at(-2), h.at(-1), p) <= 0) h.pop(); h.push(p); } h.pop(); return h; };
    const hull = half(pts).concat(half(pts.slice().reverse()));
    let area = 0;
    for (let k = 0; k < hull.length; k++) { const p = hull[k], q = hull[(k + 1) % hull.length]; area += p[0] * q[1] - q[0] * p[1]; }
    area = Math.abs(area / 2);
    if (hull.length < 3 || area > 1.5 * g.reduce((t, d) => t + d.area, 0)) continue;
    const first = g.reduce((m, d) => (d.i < m.i ? d : m));
    for (const d of g) drop.add(d.i);
    put.set(first.i, { ...first.e, rings: [hull.map((p) => [+p[0].toFixed(2), +p[1].toFixed(2)])], lift: Math.max(...g.map((d) => d.e.lift ?? LIFT)) });
  }
  if (!drop.size) return edits;
  return edits.flatMap((e, i) => (put.has(i) ? [put.get(i)] : drop.has(i) ? [] : [e]));
}

/** Every painted patch this build lays (those whose middle is in `box` and not in `hole`). */
export function paintGround(builder, terrain, edits = [], box = null, hole = null, painted = null) {
  // (`painted`: paintCover's, for these edits on this ground: each patch's pieces cut along the ground already.)
  let order = 0;
  const list = painted?.list ?? tidyDabs(edits);
  for (const e of list) {
    if (e.kind !== 'paint') continue;
    if (ownsRing(e.parts?.[0]?.[0] ?? e.rings?.[0] ?? e.ring, box, hole)) paintPatch(builder, terrain, e, order, painted?.flats.get(e));
    order++;
  }
}
