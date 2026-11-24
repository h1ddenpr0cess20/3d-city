import { createEye, RADIUS } from 'madness-engine/heroes/alan/model';

/**
 * The spire by Grand Rapids Ophthalmology, in East Grand Rapids: a dark tower of stone 120 m high, buttressed, with
 * two horns at its crown and Alan (the engine's glass eye) between them, glowing, sweeping slowly over the city.
 *
 *     const spire = createSpire(GFX, { at: [x, z], groundAt, toTiles, scale });   // meters, as the map is
 *     scene.add(spire.group);  ...  spire.update(dt);
 */
export function createSpire(GFX, { at, groundAt, toTiles, scale, watch = [0, 0] }) {
  const group = new GFX.Group();
  group.name = 'spire';
  const tower = new GFX.Group();
  tower.scale.setScalar(1 / scale);
  group.add(tower);
  const stone = new GFX.MeshStandardMaterial({ color: new GFX.Color('#1c1a1d'), roughness: 0.75, metalness: 0.25 });
  const iron = new GFX.MeshStandardMaterial({ color: new GFX.Color('#2a2224'), roughness: 0.45, metalness: 0.7 });
  const add = (geometry, material, x, y, z, rx = 0, rz = 0) => {
    const m = new GFX.Mesh(geometry, material);
    m.position.set(x, y, z);
    m.rotation.set(rx, 0, rz);
    m.castShadow = true;
    tower.add(m);
    return m;
  };
  // The plinth, the shaft (eight-sided, narrowing as it goes) and a collar where it widens again under the crown.
  add(new GFX.BoxGeometry(32, 6, 32), stone, 0, 3, 0);
  add(new GFX.CylinderGeometry(5, 11, 95, 8), stone, 0, 6 + 47.5, 0);
  add(new GFX.CylinderGeometry(11, 5, 6, 8), iron, 0, 104, 0);
  // Four buttresses, leaning in on the shaft.
  for (const [x, z] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
    const b = add(new GFX.CylinderGeometry(0.5, 4, 60, 4), stone, x * 10, 6 + 30, z * 10);
    b.lookAt(0, 120, 0);
    b.rotateX(Math.PI / 2);
  }
  // The horns, curving out from the collar.
  // (Set out at the collar's rim and leaning away, clear of the eye: it is 5.6 m round, they 2.2 m at the foot.)
  for (const s of [1, -1]) add(new GFX.ConeGeometry(2.2, 28, 8), iron, s * 10.5, 121, 0, 0, -s * 0.18);
  // Alan, between the horns: his eye seven times its size, its iris lit.
  const { eye, irisMaterial } = createEye(GFX);
  eye.scale.setScalar(7);
  eye.position.set(0, 107 + RADIUS * 7, 0);
  irisMaterial.emissiveIntensity = 1.4;
  const look = new GFX.Group();
  look.add(eye);
  tower.add(look);

  const base = Math.atan2(watch[0] - at[0], watch[1] - at[1]);
  let time = 0;
  const seat = () => {
    const [tx, tz] = toTiles(at[0], at[1]);
    group.position.set(tx, groundAt(at[0], at[1]) / scale, tz);
  };
  seat();
  return {
    group,
    /** Keeps it on the ground (which comes in as the tiles are built) and sweeps the eye over the city. */
    update(dt) {
      time += dt;
      seat();
      look.rotation.y = base + 0.45 * Math.sin(time * 0.25);
    },
  };
}
