import { surfaceMaterial, wallMaterial } from 'madness-engine/textures/town/textures';
import { SURFACES, texturesOf } from './surfaces.js';
import { SCALE } from './config.js';
import { CELL } from './builder.js';
import { dressForNight, forgetGlow } from './night.js';
import { foliageTexture } from 'madness-engine/textures/foliage';

/** The material a part of the city is drawn with, from the name the builder gave it. */
export function materialFor(GFX, name, cache, painted) {
  if (cache.has(name)) return cache.get(name);
  let m;
  if (name.startsWith('prop:')) {
    if (name === 'prop:glass') {
      // A greenhouse's glass: clear, bright with the sky, a little lit from within.
      m = new GFX.MeshStandardMaterial({ name, vertexColors: true, roughness: 0.06, metalness: 0.35, emissive: new GFX.Color('#2a3a30'), emissiveIntensity: 0.6 });
      dressForNight(GFX, name, m);
      cache.set(name, m);
      return m;
    }
    const glow = name === 'prop:glow', matte = name === 'prop:cloth' || name === 'prop:board' || name === 'prop:canopy' || name === 'prop:canopy-under';
    m = new GFX.MeshStandardMaterial({ name, vertexColors: true, roughness: glow ? 0.4 : matte ? 0.88 : 0.5, metalness: glow || matte ? 0 : name === 'prop:steel' ? 0.55 : 0.6, ...(glow ? { emissive: new GFX.Color('#ffd890'), emissiveIntensity: 0.9 } : {}) });
  } else if (name === 'tree:leafcard' || name === 'tree:needlecard') {
    // Leaf cards: the engine's foliage atlas, cut out where it is clear; the tree's green from its vertex colours.
    m = new GFX.MeshStandardMaterial({ name, vertexColors: true, map: foliageTexture(GFX, name === 'tree:leafcard' ? 'broad' : 'needle'), alphaTest: 0.45, roughness: 0.78, metalness: 0 });
  } else if (name.startsWith('tree:')) {
    m = new GFX.MeshStandardMaterial({ name, vertexColors: true, roughness: name === 'tree:bark' ? 0.95 : 0.82, metalness: 0 });
  } else if (name === 'water') {
    // The same water as the engine's ocean (its noon colours, its ripples), for the reaches that stand above the ocean's
    // level (above the dam): a ripple normal map, carried north by `flowWater`, as the ocean's current is.
    const ripples = rippleMap(GFX);
    m = new GFX.MeshPhysicalMaterial({ name: 'water', color: new GFX.Color('#0b4a5c'), roughness: 0.05, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.03, normalMap: ripples, normalScale: new GFX.Vector2(0.35, 0.35), vertexColors: true });
    WATER.push(ripples);
  } else if (name.startsWith('road:') || name.startsWith('ground:') || name.startsWith('wall:facade:') && painted[`facade-${name.slice(12)}`]) {
    const kind = name.startsWith('wall:facade:') ? `facade-${name.slice(12)}` : name.slice(name.indexOf(':') + 1);
    const def = SURFACES[kind];
    const { map, bump } = texturesOf(GFX, painted[kind]);
    m = new GFX.MeshStandardMaterial({ name, vertexColors: true, map, bumpMap: bump, bumpScale: def.bump, roughness: def.rough, metalness: 0 });
  } else {
    m = name.startsWith('wall:') ? wallMaterial(GFX, name.slice(5)) : surfaceMaterial(GFX, name.slice(8));
    // The builder lays textures in repeats; the painters' are drawn once.
    for (const t of [m.map, m.bumpMap]) if (t) t.wrapS = t.wrapT = GFX.RepeatWrapping;
  }
  // The ground, the streets, the roofs and the plain walls are tiled over whole blocks: they hide the repeat (a
  // facade's windows are meant to line up, so it keeps its grid).
  if (/^(road|ground|surface):/.test(name) || /^wall:(stucco|block|corrugated|clapboard)$/.test(name)) m.antiTile = true;
  // What of it glows at night (night.js).
  dressForNight(GFX, name, m);
  cache.set(name, m);
  return m;
}

const MATERIALS = new Map();
const WATER = [];

/** A tiling map of short ripples, running every way a little: what the river's still reaches are rippled with. */
function rippleMap(GFX) {
  const N = 128, data = new Uint8ClampedArray(N * N * 4), h = new Float32Array(N * N);
  const waves = [[3, 1, 0.9], [2, 5, 0.7], [7, 2, 0.5], [4, 9, 0.4], [11, 6, 0.3], [9, 13, 0.25]];
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let v = 0;
    waves.forEach(([a, b, amp], i) => { v += amp * Math.sin(2 * Math.PI * ((a * x + b * y) / N) + i * 1.7); });
    h[y * N + x] = v;
  }
  const at = (x, y) => h[((y + N) % N) * N + ((x + N) % N)];
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const dx = (at(x + 1, y) - at(x - 1, y)) * 0.5, dy = (at(x, y + 1) - at(x, y - 1)) * 0.5;
    const len = Math.hypot(dx, dy, 1), o = (y * N + x) * 4;
    data[o] = (-dx / len * 0.5 + 0.5) * 255;
    data[o + 1] = (-dy / len * 0.5 + 0.5) * 255;
    data[o + 2] = (1 / len * 0.5 + 0.5) * 255;
    data[o + 3] = 255;
  }
  const t = new GFX.DataTexture(data, N, N);
  t.wrapS = t.wrapT = GFX.RepeatWrapping;
  t.magFilter = GFX.LinearFilter;
  t.minFilter = GFX.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/** Carries the ripples of the still reaches of the river north, at the ocean's current (metres a second), each frame. */
export function flowWater(dt, speed = 2.2) {
  // The map is laid one repeat to 8 m, with v running south: the pattern moves north as its offset grows.
  for (const t of WATER) t.offset.y = (t.offset.y + speed / 8 * dt) % 1;
}

/**
 * A tile's sign atlas as the material `sign:<key>` (the names its boards show, painted on the page), made before
 * its meshes are; and let go of with the tile.
 */
export function signMaterial(GFX, key, canvas) {
  const map = new GFX.CanvasTexture(canvas);
  map.colorSpace = GFX.SRGBColorSpace;
  map.anisotropy = 8;
  const m = new GFX.MeshStandardMaterial({ name: `sign:${key}`, map, vertexColors: true, roughness: 0.55, metalness: 0 });
  dressForNight(GFX, `sign:${key}`, m);
  MATERIALS.set(`sign:${key}`, m);
  return m;
}
export function dropMaterial(name) {
  const m = MATERIALS.get(name);
  if (!m) return;
  MATERIALS.delete(name);
  forgetGlow(m);
  m.map?.dispose?.();
  m.dispose?.();
}

/**
 * The city as meshes in a group in the engine's tiles: one mesh for each
 * material in each chunk, the group moved so that the north-west corner of
 * the map is the origin the physics counts from.
 */
export function cityGroup(GFX, parts, bounds, painted, full = null) {
  const group = new GFX.Group();
  // One material (and one set of textures) for each name across the whole city: downtown, every tile, the far city.
  // Made apart for each, they were thousands of copies of the same few textures, more than a card holds.
  const cache = MATERIALS;
  const lods = [];
  const add = (p) => {
    const geometry = new GFX.BufferGeometry();
    geometry.setAttribute('position', new GFX.BufferAttribute(p.pos, 3));
    geometry.setAttribute('normal', new GFX.BufferAttribute(p.nor, 3));
    geometry.setAttribute('uv', new GFX.BufferAttribute(p.uv, 2));
    geometry.setAttribute('color', new GFX.BufferAttribute(p.col, 3));
    geometry.computeBoundingSphere();
    // A city is millions of triangles that never change: once on the card, the page lets go of its own copy.
    for (const a of Object.values(geometry.attributes)) a.freeAfterUpload = true;
    const mesh = new GFX.Mesh(geometry, materialFor(GFX, p.material, cache, painted));
    if (p.lod) {
      // The cell's centre in tiles, and how far its corner is from it, for choosing by distance.
      mesh.userData.lod = { kind: p.lod, x: (p.x - bounds.x0) / SCALE, z: (p.z - bounds.z0) / SCALE, r: CELL * 0.71 / SCALE };
      lods.push(mesh);
    }
    const solid = p.material.startsWith('wall:') || p.material.startsWith('tree:') || p.material.includes('roof') || p.material.includes('shingles') || p.material.includes('membrane');
    mesh.castShadow = solid;
    mesh.receiveShadow = p.material !== 'water';
    group.add(mesh);
  };
  for (const p of parts) add(p);
  // Cells of full-size trees, made the first time the camera is near them: { cells: Map(key -> trees), make(trees) -> parts }.
  group.userData.pending = full ? [...full.cells].map(([key, trees]) => {
    const [i, j] = key.split('|').map(Number);
    return { x: ((i + 0.5) * CELL - bounds.x0) / SCALE, z: ((j + 0.5) * CELL - bounds.z0) / SCALE, trees };
  }) : [];
  group.userData.build = (trees) => { for (const p of full.make(trees)) add(p); };
  group.scale.setScalar(1 / SCALE);
  group.position.set(-bounds.x0 / SCALE, 0, -bounds.z0 / SCALE);
  group.userData.lods = lods;
  return group;
}

/** How far, in metres, the full trees and the lamps are drawn, and the thin trees after them. */
export const RANGE = { hi: 260, near: 650, lo: 1500 };

/** Shows each cell of trees and lamps that is the right distance from (x, z) tiles; call as the camera moves. */
export function chooseLods(group, x, z) {
  const hi = RANGE.hi / SCALE, near = RANGE.near / SCALE, lo = RANGE.lo / SCALE;
  const { pending } = group.userData;
  for (let i = pending.length - 1; i >= 0; i--) {
    const c = pending[i];
    if (Math.hypot(c.x - x, c.z - z) - CELL * 0.71 / SCALE >= hi) continue;
    group.userData.build(c.trees);
    pending.splice(i, 1);
  }
  for (const mesh of group.userData.lods) {
    const { kind, x: cx, z: cz, r } = mesh.userData.lod;
    const d = Math.hypot(cx - x, cz - z) - r;
    mesh.visible = kind === 'hi' ? d < hi : kind === 'near' ? d < near : d >= hi * 0.9 && d < lo;
  }
}

/** The physics world for the city: its solid triangles in tiles, counted from the north-west corner. */
export function cityWorld(World, solid, bounds, trunks = [], reach = null) {
  // The patch the world covers, in tiles from the corner: the map, or as far as its solid things reach (`reach`,
  // [x0, z0, x1, z1] metres: a road whose middle is in it runs on past its edge).
  if (reach === true) {
    reach = [bounds.x0, bounds.z0, bounds.x1, bounds.z1];
    for (let i = 0; i < solid.length; i += 3) {
      reach[0] = Math.min(reach[0], solid[i]); reach[2] = Math.max(reach[2], solid[i]);
      reach[1] = Math.min(reach[1], solid[i + 2]); reach[3] = Math.max(reach[3], solid[i + 2]);
    }
  }
  const [rx0, rz0, rx1, rz1] = reach ?? [bounds.x0, bounds.z0, bounds.x1, bounds.z1];
  const x0 = Math.floor((rx0 - bounds.x0) / SCALE) - 1, z0 = Math.floor((rz0 - bounds.z0) / SCALE) - 1;
  const cols = Math.ceil((rx1 - bounds.x0) / SCALE) + 1 - x0, rows = Math.ceil((rz1 - bounds.z0) / SCALE) + 1 - z0;
  const world = new World({ cols, rows, x0, z0 });
  const k = 1 / SCALE;
  for (let i = 0; i < solid.length; i += 9) {
    world.addTriangle(
      (solid[i] - bounds.x0) * k, solid[i + 1] * k, (solid[i + 2] - bounds.z0) * k,
      (solid[i + 3] - bounds.x0) * k, solid[i + 4] * k, (solid[i + 5] - bounds.z0) * k,
      (solid[i + 6] - bounds.x0) * k, solid[i + 7] * k, (solid[i + 8] - bounds.z0) * k,
    );
  }
  for (const [x, z, r, y0, y1] of trunks) world.addCylinder({ x: (x - bounds.x0) * k, z: (z - bounds.z0) * k, r: r * k, y0: y0 * k, y1: y1 * k });
  world.finish();
  return world;
}
