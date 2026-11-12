import { surfaceMaterial, wallMaterial } from 'madness-engine/textures/town/textures';
import { SURFACES, texturesOf } from './surfaces.js';
import { SCALE } from './config.js';

/** The material a part of the city is drawn with, from the name the builder gave it. */
export function materialFor(GFX, name, cache, painted) {
  if (cache.has(name)) return cache.get(name);
  let m;
  if (name.startsWith('prop:')) {
    const glow = name === 'prop:glow';
    m = new GFX.MeshStandardMaterial({ name, vertexColors: true, roughness: glow ? 0.4 : 0.5, metalness: glow ? 0 : name === 'prop:steel' ? 0.55 : 0.6, ...(glow ? { emissive: new GFX.Color('#ffd890'), emissiveIntensity: 0.9 } : {}) });
  } else if (name.startsWith('tree:')) {
    m = new GFX.MeshStandardMaterial({ name, vertexColors: true, roughness: name === 'tree:bark' ? 0.95 : 0.82, metalness: 0 });
  } else if (name === 'water') {
    m = new GFX.MeshPhysicalMaterial({ name: 'water', color: new GFX.Color('#3a4f52'), roughness: 0.06, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.04, vertexColors: true });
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
  cache.set(name, m);
  return m;
}

/**
 * The city as meshes in a group in the engine's tiles: one mesh for each
 * material in each chunk, the group moved so that the north-west corner of
 * the map is the origin the physics counts from.
 */
export function cityGroup(GFX, parts, bounds, painted) {
  const group = new GFX.Group();
  const cache = new Map();
  for (const p of parts) {
    const geometry = new GFX.BufferGeometry();
    geometry.setAttribute('position', new GFX.BufferAttribute(p.pos, 3));
    geometry.setAttribute('normal', new GFX.BufferAttribute(p.nor, 3));
    geometry.setAttribute('uv', new GFX.BufferAttribute(p.uv, 2));
    geometry.setAttribute('color', new GFX.BufferAttribute(p.col, 3));
    geometry.computeBoundingSphere();
    const mesh = new GFX.Mesh(geometry, materialFor(GFX, p.material, cache, painted));
    const solid = p.material.startsWith('wall:') || p.material.startsWith('tree:') || p.material.includes('roof') || p.material.includes('shingles') || p.material.includes('membrane');
    mesh.castShadow = solid;
    mesh.receiveShadow = p.material !== 'water';
    group.add(mesh);
  }
  group.scale.setScalar(1 / SCALE);
  group.position.set(-bounds.x0 / SCALE, 0, -bounds.z0 / SCALE);
  return group;
}

/** The physics world for the city: its solid triangles in tiles, counted from the north-west corner. */
export function cityWorld(World, solid, bounds, trunks = []) {
  const cols = Math.ceil((bounds.x1 - bounds.x0) / SCALE), rows = Math.ceil((bounds.z1 - bounds.z0) / SCALE);
  const world = new World({ cols, rows });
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
