/**
 * A waypoint's beacon: a tall pillar of gold light (so it can be seen from across the city), a pulsing ring on the
 * ground and a slow turning diamond over it. All in the scene's tiles (4 m): `place(x, y, z)` stands it there, `update`
 * is called each frame.
 */
const PILLAR = 60;       // tiles tall: 240 m
const RADIUS = 0.55;     // tiles: 2.2 m

export function createBeacon(GFX) {
  const group = new GFX.Group();
  group.name = 'waypoint';
  const glow = (opacity) => new GFX.MeshBasicMaterial({ color: new GFX.Color('#ffd23f'), transparent: true, opacity, depthWrite: false, side: GFX.DoubleSide, blending: GFX.AdditiveBlending });

  const column = new GFX.Mesh(new GFX.CylinderGeometry(RADIUS, RADIUS * 1.3, PILLAR, 20, 1, true), glow(0.22));
  column.position.y = PILLAR / 2;
  const core = new GFX.Mesh(new GFX.CylinderGeometry(0.1, 0.1, PILLAR, 8, 1, true), glow(0.75));
  core.position.y = PILLAR / 2;
  const ring = new GFX.Mesh(new GFX.CircleGeometry(2.2, 36), glow(0.4));
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.08;
  // The diamond: two cones base to base.
  const stone = new GFX.MeshBasicMaterial({ color: new GFX.Color('#ffe07a') });
  const top = new GFX.Mesh(new GFX.ConeGeometry(0.55, 0.9, 4), stone);
  const bottom = new GFX.Mesh(new GFX.ConeGeometry(0.55, 0.9, 4), stone);
  bottom.rotation.x = Math.PI;
  bottom.position.y = -0.9;
  const gem = new GFX.Group();
  gem.add(top, bottom);
  gem.position.y = 4.5;
  group.add(column, core, ring, gem);
  for (const m of [column, core, ring, top, bottom]) m.frustumCulled = false;

  let base = 0, clock = 0;
  return {
    group,
    /** Stands the beacon at (x, y, z), y the ground. */
    place(x, y, z) { base = y; group.position.set(x, y, z); },
    /** The ground's height under it, as the tiles are built. */
    setGround(y) { base = y; group.position.y = y; },
    update(dt) {
      clock += dt;
      gem.rotation.y += dt * 1.2;
      gem.position.y = 4.5 + Math.sin(clock * 2) * 0.3;
      const pulse = 1 + 0.18 * Math.sin(clock * 3);
      ring.scale.set(pulse, pulse, 1);
    },
    get ground() { return base; },
  };
}
