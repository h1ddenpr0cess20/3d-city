/**
 * Dev mode's edits, made to the city as it stands, at once (src/devmode.js): no building it again.
 *
 * The landscape: the ground's heights are changed where the brush goes (downtown's, and each built tile's), and
 * everything drawn on it (the ground, the streets, the lawns, the buildings, the trees) and the ball's ground are
 * raised or lowered with it, corner by corner. A building or a tree taken away has its triangles folded to nothing;
 * one put up, moved or built otherwise is built again on its own, beside the city. What is built afterwards (a
 * cell's detail, a tile) is built from the edited ground and the edits, as the city would be.
 *
 * Everything here is in metres (x east, z south), as the city is built: the meshes' corners are (scene.js), and
 * the ball's world (in tiles) is scaled from them.
 */
import { Builder } from './city/builder.js';
import { buildingOf, drawMedians, drawPonds, editData, editSigns, paintPatch, shapeGround } from './city/edits.js';
import { edgeDistance, inside } from './city/geometry.js';
import { lay } from './city/ground.js';
import { cityGroup, cityWorld, signMaterial, swatchOf } from './city/scene.js';
import { rayHit } from './city/pick.js';
import { BOARD_AT, BOARD_HIGH, boardOn, paintAtlas, signOwner, signs } from './city/storefronts.js';
import { footOf } from './city/buildings.js';
import { solid as isSolid } from './city/rt/look.js';
import { Terrain } from './city/terrain.js';
import { fullTrees, plant, treeKey } from './city/trees.js';

const GROUNDISH = /^(road|ground|surface):|^water$/;

/**
 * `city`: downtown as buildCity built it; `group`: its meshes; `world`: its piece of the ball's world; `worlds`;
 * `metro`: the tiles round it, or null; `SCALE`: metres to a tile.
 */
export function createLive({ GFX, scene, city, group, world, worlds, World, metro, painted, SCALE, shells = () => [], boards = () => [], roads: builtRoads = () => [] }) {
  const { bounds } = city;
  const extra = new Set(); // groups made here (painted patches, ponds, trees, buildings, roads), beside the city's

  /** Each built piece of the city: its ground, its meshes and its piece of the ball's world, and its box. */
  function pieces() {
    const out = [{ grid: city.terrain, group, world, box: [bounds.x0, bounds.z0, bounds.x1, bounds.z1], key: 'core' }];
    if (metro) for (const [key, t] of metro.tiles) {
      if (t.state !== 'built' || !t.ground) continue;
      t.grid ??= Object.assign(Object.create(Terrain.prototype), t.ground);
      out.push({ grid: t.grid, group: t.group, world: t.world, box: t.ground.box, key });
    }
    return out;
  }
  /** The piece whose ground is drawn at (x, z). */
  const pieceAt = (x, z, list = pieces()) => list.find((p) => p.key !== 'core' && x >= p.box[0] && x <= p.box[2] && z >= p.box[1] && z <= p.box[3]) ?? list[0];
  const overlaps = (g, box) => {
    const x1 = g.x0 + (g.nx - 1) * g.cell, z1 = g.z0 + (g.nz - 1) * g.cell;
    return box[2] >= g.x0 && box[0] <= x1 && box[3] >= g.z0 && box[1] <= z1;
  };

  // ———————————————— the landscape
  /**
   * Changes the ground by `shape(grid)` (each piece's, where `box` touches it), and everything on it with it.
   * Returns what to give `restore` to take it back.
   */
  function reshape(box, shape) {
    const list = pieces(), changed = [];
    for (const p of list) {
      if (!overlaps(p.grid, box)) continue;
      const before = Float32Array.from(p.grid.h);
      shape(p.grid);
      changed.push({ p, before });
    }
    follow(changed, list);
    return changed.map(({ p, before }) => ({ grid: p.grid, before }));
  }
  /** Puts the ground back as it was (`reshape`'s result), and everything on it. */
  function restore(saved) {
    const list = pieces(), changed = [];
    for (const { grid, before } of saved) {
      const p = list.find((q) => q.grid === grid);
      const now = Float32Array.from(grid.h);
      grid.h.set(before);
      if (p) changed.push({ p, before: now });
    }
    follow(changed, list);
  }

  /** What was on the ground, moved up or down as it was: the meshes, the ball's world, the trees still to be made. */
  function follow(changed, list) {
    for (const { p, before } of changed) {
      const g = p.grid, h = g.h;
      // Where it changed: the grid's points that moved, and a cell round them.
      let i0 = Infinity, i1 = -1, j0 = Infinity, j1 = -1;
      for (let j = 0; j < g.nz; j++) for (let i = 0; i < g.nx; i++) {
        const k = j * g.nx + i;
        if (h[k] !== before[k]) { if (i < i0) i0 = i; if (i > i1) i1 = i; if (j < j0) j0 = j; if (j > j1) j1 = j; }
      }
      if (i1 < 0) continue;
      const box = [g.x0 + (i0 - 1) * g.cell, g.z0 + (j0 - 1) * g.cell, g.x0 + (i1 + 1) * g.cell, g.z0 + (j1 + 1) * g.cell];
      const delta = (x, z) => g.sample(h, x, z) - g.sample(before, x, z);
      const normal = (x, z) => {
        const dx = g.sample(h, x + 1, z) - g.sample(h, x - 1, z), dz = g.sample(h, x, z + 1) - g.sample(h, x, z - 1), l = Math.hypot(dx, 2, dz);
        return [-dx / l, 2 / l, -dz / l];
      };
      lift(p.group, box, delta, normal);
      // The groups made here that stand in this piece (downtown's, or the tile's).
      for (const e of extra) if (pieceAt(e.userData.at[0], e.userData.at[1], list) === p) { lift(e, box, delta, normal); liftWorld(e.userData.world, box, delta); }
      liftWorld(p.world, box, delta);
      // The full trees not made yet stand where the ground now is.
      for (const t of treesOf(p)) if (t.x >= box[0] && t.x <= box[2] && t.z >= box[1] && t.z <= box[3]) t.y += delta(t.x, t.z);
    }
  }

  /** Each mesh's corners in `box` raised by `delta(x, z)`; the ground's normals turned to its new slope. */
  function lift(g, box, delta, normal) {
    if (!g) return;
    g.traverse((m) => {
      const pos = m.geometry?.attributes?.position;
      if (!m.isMesh || !pos?.array.length) return;
      const s = m.geometry.boundingSphere;
      if (s && (s.center.x + s.radius < box[0] || s.center.x - s.radius > box[2] || s.center.z + s.radius < box[1] || s.center.z - s.radius > box[3])) return;
      const a = pos.array, nor = GROUNDISH.test(m.userData.material ?? m.material?.name ?? '') ? m.geometry.attributes.normal : null;
      let moved = false;
      for (let k = 0; k < a.length; k += 3) {
        const x = a[k], z = a[k + 2];
        if (x < box[0] || x > box[2] || z < box[1] || z > box[3]) continue;
        const d = delta(x, z);
        if (d === 0) continue;
        a[k + 1] += d;
        moved = true;
        if (nor?.array.length) { const n = normal(x, z); nor.array[k] = n[0]; nor.array[k + 1] = n[1]; nor.array[k + 2] = n[2]; }
      }
      if (!moved) return;
      pos.needsUpdate = true;
      if (nor?.array.length) nor.needsUpdate = true;
      m.geometry.computeBoundingSphere();
    });
  }

  /** The ball's ground (in tiles) raised with it, and the slopes of its triangles worked out again. */
  function liftWorld(w, box, delta) {
    if (!w?.triangles) return;
    const t = w.triangles, n = w.normals, k = 1 / SCALE;
    const cx = ((box[0] + box[2]) / 2 - bounds.x0) * k, cz = ((box[1] + box[3]) / 2 - bounds.z0) * k;
    const r = Math.hypot(box[2] - box[0], box[3] - box[1]) / 2 * k + 1;
    w.near(cx, cz, r, (i) => {
      const o = i * 9;
      let moved = false;
      for (let v = 0; v < 9; v += 3) {
        const x = t[o + v] * SCALE + bounds.x0, z = t[o + v + 2] * SCALE + bounds.z0;
        if (x < box[0] || x > box[2] || z < box[1] || z > box[3]) continue;
        const d = delta(x, z);
        if (d) { t[o + v + 1] += d * k; moved = true; }
      }
      if (moved) normalOf(t, n, i);
    });
  }
  const normalOf = (t, n, i) => {
    const o = i * 9;
    const ux = t[o + 3] - t[o], uy = t[o + 4] - t[o + 1], uz = t[o + 5] - t[o + 2];
    const vx = t[o + 6] - t[o], vy = t[o + 7] - t[o + 1], vz = t[o + 8] - t[o + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz) || 1;
    n[i * 3] = nx / l; n[i * 3 + 1] = ny / l; n[i * 3 + 2] = nz / l;
  };

  // ———————————————— folding away what is taken away
  /**
   * Folds to nothing the triangles of the meshes whose material passes `which` and whose middle passes `gone(x, y,
   * z)`; and, with `solid`, the ball's world's too. Returns how to bring them back.
   */
  function fold(box, which, gone, { solid = false, mine = true } = {}) {
    const undo = [];
    // (`mine`: what was made here too: not, for a road taken away, the paint laid on it.)
    const groups = [...pieces().map((p) => p.group), ...(mine ? extra : [])];
    for (const g of groups) g?.traverse((m) => {
      const pos = m.geometry?.attributes?.position;
      if (!m.isMesh || !pos?.array.length || !which(m.userData.material ?? m.material?.name ?? '')) return;
      const s = m.geometry.boundingSphere;
      if (s && (s.center.x + s.radius < box[0] || s.center.x - s.radius > box[2] || s.center.z + s.radius < box[1] || s.center.z - s.radius > box[3])) return;
      const a = pos.array, kept = [];
      // The parts are triangles three corners at a time (Builder.finish), not shared.
      for (let k = 0; k < a.length; k += 9) {
        const x = (a[k] + a[k + 3] + a[k + 6]) / 3, y = (a[k + 1] + a[k + 4] + a[k + 7]) / 3, z = (a[k + 2] + a[k + 5] + a[k + 8]) / 3;
        if (x < box[0] || x > box[2] || z < box[1] || z > box[3] || !gone(x, y, z, ...faceOf(a, k))) continue;
        kept.push([k, a.slice(k, k + 9)]);
        for (let v = 3; v < 9; v += 3) { a[k + v] = a[k]; a[k + v + 1] = a[k + 1]; a[k + v + 2] = a[k + 2]; }
      }
      if (!kept.length) return;
      pos.needsUpdate = true;
      undo.push(() => { for (const [k, was] of kept) a.set(was, k); pos.needsUpdate = true; });
    });
    if (solid) for (const p of pieces()) {
      const w = p.world;
      if (!w?.triangles) continue;
      const t = w.triangles, n = w.normals, k = 1 / SCALE, kept = [];
      const cx = ((box[0] + box[2]) / 2 - bounds.x0) * k, cz = ((box[1] + box[3]) / 2 - bounds.z0) * k;
      w.near(cx, cz, Math.hypot(box[2] - box[0], box[3] - box[1]) / 2 * k + 1, (i) => {
        const o = i * 9;
        const x = (t[o] + t[o + 3] + t[o + 6]) / 3 * SCALE + bounds.x0, y = (t[o + 1] + t[o + 4] + t[o + 7]) / 3 * SCALE, z = (t[o + 2] + t[o + 5] + t[o + 8]) / 3 * SCALE + bounds.z0;
        if (!gone(x, y, z, ...faceOf(t, o))) return;
        kept.push([o, t.slice(o, o + 9)]);
        // Sunk far under the ground, out of the ball's way.
        for (let v = 1; v < 9; v += 3) t[o + v] = -1e4;
      });
      if (kept.length) undo.push(() => { for (const [o, was] of kept) { t.set(was, o); normalOf(t, n, o / 9); } });
    }
    return () => { for (const u of undo) u(); };
  }

  /**
   * Folds to nothing exactly what `owner` (a building's id, `tree:x,z`, `road:<key>`) drew, as the builder noted it
   * (Builder.owner): its corners in the city's meshes, and its triangles in the ball's world. Nothing of anything
   * else, however near. { count, undo }: count, 0 if nothing of it was found (drawn some other way).
   */
  function foldOwner(owner) {
    const undo = [];
    let count = 0;
    for (const p of pieces()) {
      p.group?.traverse((m) => {
        const own = m.userData?.owners, pos = m.geometry?.attributes?.position;
        if (!own || !pos?.array.length) return;
        const a = pos.array;
        for (const [o, first, end] of own) {
          // (A building's own, and its boards': `<id>#sign:…`.)
          if (o !== owner && !o.startsWith(`${owner}#`)) continue;
          const from = first * 3, to = end * 3, was = a.slice(from, to);
          for (let k = from; k < to; k += 9) for (let v = 3; v < 9; v += 3) { a[k + v] = a[k]; a[k + v + 1] = a[k + 1]; a[k + v + 2] = a[k + 2]; }
          pos.needsUpdate = true;
          count++;
          undo.push(() => { a.set(was, from); pos.needsUpdate = true; });
        }
      });
      const w = p.world;
      if (w?.owners && w.triangles) for (const [o, first, end] of w.owners) {
        if (o !== owner) continue;
        const t = w.triangles, was = t.slice(first * 9, end * 9);
        // Sunk far under the ground, out of the ball's way.
        for (let i = first; i < end; i++) for (let v = 1; v < 9; v += 3) t[i * 9 + v] = -1e4;
        count++;
        undo.push(() => { t.set(was, first * 9); for (let i = first; i < end; i++) normalOf(t, w.normals, i); });
      }
    }
    return { count, undo: () => { for (const u of undo.reverse()) u(); } };
  }
  /** Sinks the trunk at (x, z) metres out of the ball's way (every piece's that has it); how to put it back. */
  function sinkTrunk(x, z) {
    const undo = [], k = 1 / SCALE, tx = (x - bounds.x0) * k, tz = (z - bounds.z0) * k;
    for (const p of pieces()) {
      const w = p.world;
      if (!w?._statics) continue;
      const list = w._statics.get(Math.floor(tz - w.z0) * w.cols + Math.floor(tx - w.x0)) ?? [];
      for (const cy of list) {
        if (!cy.cylinder || Math.abs(cy.x - tx) > 1e-3 || Math.abs(cy.z - tz) > 1e-3) continue;
        const was = [cy.y0, cy.y1];
        cy.y0 = cy.y1 = -1e4;
        undo.push(() => { [cy.y0, cy.y1] = was; });
      }
    }
    return () => { for (const u of undo) u(); };
  }

  /** The way the triangle at `a[k..k+8]` faces (its corners counter-clockwise from the front): [nx, ny, nz]. */
  const faceOf = (a, k) => {
    const ux = a[k + 3] - a[k], uy = a[k + 4] - a[k + 1], uz = a[k + 5] - a[k + 2], vx = a[k + 6] - a[k], vy = a[k + 7] - a[k + 1], vz = a[k + 8] - a[k + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz) || 1;
    return [nx / l, ny / l, nz / l];
  };

  /** A group of parts made here, standing at `at` ([x, z]), shown beside the city. */
  function show(parts, at, lazy = [], { solid = null, trunks = null } = {}) {
    const g = cityGroup(GFX, parts, bounds, painted, lazy);
    g.userData.at = at;
    g.userData.piece = pieceAt(at[0], at[1]).key;
    scene.add(g);
    extra.add(g);
    // What the ball runs into or rolls on, as a piece of its world of its own.
    if (solid?.length || trunks?.length) {
      // Just over what it holds (`true` would start from all of downtown's bounds: a grid of 400,000 cells for a
      // patch of paint, every time, the spikes and the pauses).
      let box = [at[0] - 4, at[1] - 4, at[0] + 4, at[1] + 4];
      if (solid?.length) {
        box = [Infinity, Infinity, -Infinity, -Infinity];
        for (let i = 0; i < solid.length; i += 3) {
          if (solid[i] < box[0]) box[0] = solid[i]; if (solid[i] > box[2]) box[2] = solid[i];
          if (solid[i + 2] < box[1]) box[1] = solid[i + 2]; if (solid[i + 2] > box[3]) box[3] = solid[i + 2];
        }
      }
      for (const [x, z, r] of trunks ?? []) box = [Math.min(box[0], x - r), Math.min(box[1], z - r), Math.max(box[2], x + r), Math.max(box[3], z + r)];
      const w = cityWorld(World, solid ?? [], bounds, trunks ?? [], box);
      worlds.add(w);
      g.userData.world = w;
    }
    const remove = () => {
      scene.remove(g); extra.delete(g);
      if (g.userData.world) worlds.remove(g.userData.world);
      g.traverse((m) => m.geometry?.dispose());
    };
    remove.group = g;
    return remove;
  }

  // ———————————————— the trees
  function* treesOf(p) {
    if (p.key === 'core') { for (const list of city.builder.fullTrees?.values() ?? []) yield* list; return; }
    const t = metro?.tiles.get(p.key);
    if (t?.trees) for (const [, list] of t.trees) yield* list;
  }
  /** Takes away the trees standing within `r` of (x, z): their meshes, their trunks, and those still to be made. */
  function cutTrees(x, z, r) {
    const undo = [];
    for (const p of pieces()) {
      const lists = p.key === 'core' ? [...(city.builder.fullTrees?.values() ?? [])] : (metro?.tiles.get(p.key)?.trees ?? []).map(([, l]) => l);
      for (const list of lists) for (let i = list.length - 1; i >= 0; i--) {
        const t = list[i];
        if (Math.hypot(t.x - x, t.z - z) > r) continue;
        // Just this tree (its thin and its full versions), and its trunk: not a branch of the next one's.
        undo.push(foldOwner(treeKey(t.x, t.z)).undo, sinkTrunk(t.x, t.z));
        list.splice(i, 1);
        undo.push(() => list.splice(i, 0, t));
      }
    }
    return () => { for (const u of undo.reverse()) u(); };
  }
  /** Plants a tree ([x, z, height, crown, conifer?, r, g, b]) on the ground as it now is. */
  function plantTree(tree) {
    const [x, z] = tree, p = pieceAt(x, z), b = new Builder();
    plant(b, p.grid, [tree]);
    const placed = [...(b.fullTrees?.values() ?? [])].flat();
    // Only the full tree: there is no choosing of its levels of detail here.
    const remove = show(fullTrees(placed), [x, z], [], { trunks: b.trunks });
    return { placed: placed[0], remove };
  }

  // ———————————————— the buildings
  /** The building `id`'s entry (as the designs keep it to make its detail), the list it is in and how to make it. */
  function entryOf(id) {
    for (const p of pieces()) {
      for (const c of [...(p.group?.userData.pending ?? []), ...[...(p.group?.userData.detailed?.values() ?? [])].map((d) => d.c)]) {
        if (!c.one) continue;
        const i = c.items.findIndex((e) => e[0].id === id);
        if (i >= 0) return { entry: c.items[i], items: c.items, make: c.make, p };
      }
    }
    return null;
  }
  /** Any of this piece's ways of making a building's detail (for one put up there). */
  function makerAt(x, z) {
    const p = pieceAt(x, z);
    const c = [...(p.group?.userData.pending ?? []), ...[...(p.group?.userData.detailed?.values() ?? [])].map((d) => d.c)].find((q) => q.one);
    return c?.make ?? city.builder.designs?.make;
  }
  /** Folds away a building (by its footprint): its walls, roofs and all, and the ball's walls of it. */
  function foldBuilding(ring, id) {
    // Exactly what it drew (the designs note it); its signs, hung on it by shopfronts(), by where they are.
    const exact = foldOwner(id);
    if (exact.count) return [exact.undo, signsOf(ring, id)];
    // (A landmark built its own way, not noted: by where its parts are, as below.)
    const xs = ring.map((q) => q[0]), zs = ring.map((q) => q[1]);
    const box = [Math.min(...xs) - REACH, Math.min(...zs) - REACH, Math.max(...xs) + REACH, Math.max(...zs) + REACH];
    const its = ownedBy(ring, id, box);
    // Each face judged from just behind it (in what it is the face of): the two faces of a wall two buildings share
    // are each its own building's, and a window set back into one is that one's.
    // (A face looking up, a roof's or a coping's, right on the line between two: this one's, a little the benefit of
    // the doubt: its coping along a wall it shares was left standing on its neighbour's.)
    const behind = (x, z, nx, nz, ny = 0) => its(x - nx * 0.2, z - nz * 0.2, Math.abs(ny) > 0.7 ? 0.15 : 0);
    const groundAt = (x, z) => pieceAt(x, z).grid.heightAt(x, z);
    // What it is built of (out past its footprint as a porch stands), its signs; the lamps on it only within its
    // footprint (not the street's beside it); and its walls in the ball's world.
    return [fold(box, (m) => m.startsWith('M_') || m.startsWith('wall:') || m.startsWith('sign:'), (x, y, z, nx, ny, nz) => behind(x, z, nx, nz, ny)),
      fold(box, (m) => m.startsWith('prop:'), (x, y, z) => offRing(ring, x, z) < 0.3 && its(x, z)),
      fold(box, () => false, (x, y, z, nx, ny, nz) => behind(x, z, nx, nz, ny) && y > groundAt(x, z) + 0.4, { solid: true })];
  }
  /** A building's signs (not drawn by its design): those hung on it, out from its walls. */
  function signsOf(ring, id) {
    const xs = ring.map((q) => q[0]), zs = ring.map((q) => q[1]);
    const box = [Math.min(...xs) - 3, Math.min(...zs) - 3, Math.max(...xs) + 3, Math.max(...zs) + 3];
    const its = ownedBy(ring, id, box);
    return fold(box, (m) => m.startsWith('sign:'), (x, y, z, nx, ny, nz) => offRing(ring, x, z) < 2 && its(x - nx * 0.2, z - nz * 0.2));
  }
  /** How far (x, z) is outside `ring`: less than 0 inside it (how far in). */
  const offRing = (ring, x, z) => (inside([ring], x, z) ? -edgeDistance([ring], x, z) : edgeDistance([ring], x, z));
  /** How far past its footprint a building's own parts reach: a porch, its steps, a canopy over a shop. */
  const REACH = 3.5;
  /**
   * (x, z) -> whether a part of a building there is this one's (`ring`, `id`): in it or out past it no further than
   * REACH, and further into it (or nearer it) than into any other building (so not a neighbour's wall, nor its porch).
   */
  function ownedBy(ring, id, box) {
    const others = [];
    for (const s2 of shells()) {
      if (s2[3] === id) continue;
      const r = s2[1], rx = r.map((q) => q[0]), rz = r.map((q) => q[1]);
      if (Math.max(...rx) < box[0] - REACH || Math.min(...rx) > box[2] + REACH || Math.max(...rz) < box[1] - REACH || Math.min(...rz) > box[3] + REACH) continue;
      others.push(r);
    }
    return (x, z, slack = 0) => {
      const d = offRing(ring, x, z);
      return d <= REACH && others.every((r) => offRing(r, x, z) + slack > d);
    };
  }
  /**
   * A building edit, now: the building as the map has it taken away (once), and the building as all the edits so far
   * have it built again on its own (`style`, `move`, `building`), or not (`remove`). Returns how to undo it.
   */
  function building(e, edits) {
    const id = e.kind === 'building' ? e.id : buildingOf(e), undo = [];
    let found = null;
    if (e.kind !== 'building') {
      found = taken.get(id);
      if (!found) {
        found = entryOf(id);
        if (found) {
          const folds = foldBuilding(found.entry[0].rings[0], id);
          const i = found.items.indexOf(found.entry);
          found.items.splice(i, 1);
          taken.set(id, found);
          const f = found;
          undo.push(() => { f.items.splice(i, 0, f.entry); taken.delete(id); for (const u of folds) u(); });
        } else if (!made.has(id)) {
          // Not one of the designs' (a landmark built its own way: the market, DeVos Place, the station's canopy): taken
          // away by its outline; built again elsewhere or otherwise only when the city is next built.
          const ring = e.ring ?? [...shells()].find((q) => q[3] === id)?.[1];
          if (!ring) return null;
          const folds = foldBuilding(ring, id);
          const f = { entry: null, items: null, p: pieceAt(ring[0][0], ring[0][1]) };
          taken.set(id, f);
          undo.push(() => { taken.delete(id); for (const u of folds) u(); });
          const done = () => { for (const u of undo.reverse()) u(); };
          if (e.kind !== 'remove') done.later = true;
          return done;
        }
        // (Else one put up here this session: its version made here is let go, below.)
      }
    }
    // The version made by an earlier edit this session, let go (and made again if this one is undone).
    const before = made.get(id);
    if (before) { before.remove(); made.delete(id); undo.push(() => made.set(id, before.again())); }
    const mine = (x) => (x.kind === 'building' ? x.id === id : ['remove', 'style', 'move'].includes(x.kind) && buildingOf(x) === id);
    const upTo = edits.slice(0, edits.indexOf(e) + 1).filter(mine);
    if (found && !found.entry) { const done = () => { for (const u of undo.reverse()) u(); }; done.later = e.kind !== 'remove'; return done; }
    const base = found ? [{ ...found.entry[0] }] : [];
    const b = editData({ buildings: base, roads: [], lidar: {} }, upTo).buildings.find((q) => q.id === id);
    if (b) {
      const [x, z] = b.rings[0][0];
      const make = found?.make ?? makerAt(x, z);
      const entry = found ? [{ ...b, measured: b.fixedHeight ? undefined : found.entry[0].measured }, found.entry[1], found.entry[2], found.entry[3]] : [b, [], [], null];
      // Kept with where it now stands and how high, to be picked again (`buildingAt`).
      const again = () => {
        const parts = make([entry]);
        // Its walls and roofs, solid as the city's are (not its glass or trim).
        const walls = [];
        for (const q of parts) if (isSolid(q.material)) for (const v of q.pos) walls.push(v);
        const remove = show(parts, [x, z], [], { solid: walls });
        let top = -Infinity;
        remove.group.traverse((m) => { if (m.isMesh) { m.geometry.computeBoundingBox?.(); const bb = m.geometry.boundingBox; if (bb) top = Math.max(top, bb.max.y); } });
        return { remove, again, group: remove.group, ring: b.rings[0], top };
      };
      made.set(id, again());
      undo.push(() => { made.get(id)?.remove(); made.delete(id); });
    }
    return () => { for (const u of undo.reverse()) u(); };
  }
  const taken = new Map(); // building id -> its entry as the designs had it, taken out
  const made = new Map(); // building id -> its version made here

  // ———————————————— roads
  /** Lays a road edit's roads (the street and its pavements) on the ground as it now is. */
  function road(e) {
    const { roads, medians } = editData({ buildings: [], roads: [], lidar: {} }, [e]);
    const [x, z] = e.line[0], p = pieceAt(x, z), b = new Builder(), g = p.grid;
    const box = boxOf(roads.flatMap((r) => r.line), 16);
    // Laid over what is there: each point of it lifted just clear of the surface already drawn under it (a street, its
    // paint, a brick walk, a patch), so none of it shows through. A pavement (its lift is the lower) is laid over the
    // ground and the pavements, not over a street it crosses: it goes under that, as pavements do.
    const top = surfaceTops(box);
    const terrain = Object.create(g);
    terrain.over = (px, pz, lift, snug) => {
      const base = g.over(px, pz, lift, snug), walk = lift < 0.18, t = top(px, pz, walk);
      return t === null ? base : Math.max(base, t + (walk ? 0.03 : 0.045));
    };
    // The streets already there, within reach: its lane paint stops short of them (as it does at a junction).
    const near = [];
    for (const [, line, w] of builtRoads()) {
      const lx = line.map((q) => q[0]), lz = line.map((q) => q[1]);
      if (Math.max(...lx) < box[0] || Math.min(...lx) > box[2] || Math.max(...lz) < box[1] || Math.min(...lz) > box[3]) continue;
      near.push([line, w / 2 + 1.5]);
    }
    const avoid = (px, pz) => {
      for (const [line, w] of near) for (let i = 0; i < line.length - 1; i++) {
        const [ax, az] = line[i], [bx, bz] = line[i + 1], dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / L2));
        if (Math.hypot(px - ax - dx * t, pz - az - dz * t) < w) return true;
      }
      return false;
    };
    // A bridge is raised to clear the streets it crosses, which it must know of (as a tile knows its neighbour's road: `ctx`).
    const known = e.bridge ? near.map(([line, w]) => ({ line, subtype: 'road', class: w < 6 ? 'service' : 'tertiary', subclass: null, surface: null, flags: null, level: null, width: [{ value: w * 2 - 3, between: null }], name: null, ctx: true })) : [];
    lay(b, terrain, [...roads, ...known], { avoid });
    drawMedians(b, terrain, medians);
    return show(b.finish(), [x, z], [], { solid: b.solid });
  }
  /**
   * Every ground surface drawn over a point, highest first: [{ material, y, over }] (`over`: its height over the ground).
   * For looking into why one shows through another (`devLive.stack(x, z)` from the console).
   */
  function stack(x, z, pad = 1) {
    const out = [], groundAt = (px, pz) => pieceAt(px, pz).grid.heightAt(px, pz);
    const roots = [...pieces().map((q) => q.group), ...extra].filter(Boolean);
    for (const grp of roots) grp.traverse((m) => {
      const name = m.userData?.material, a = m.geometry?.attributes?.position?.array;
      if (!m.isMesh || !name || !/^(road|ground|surface|water)/.test(name) || !a?.length || !shown(m)) return;
      const s = m.geometry.boundingSphere;
      if (s && Math.hypot(s.center.x - x, s.center.z - z) > s.radius + pad) return;
      for (let k = 0; k < a.length; k += 9) {
        const ax = a[k], ay = a[k + 1], az = a[k + 2], bx = a[k + 3], by = a[k + 4], bz = a[k + 5], cx = a[k + 6], cy = a[k + 7], cz = a[k + 8];
        if (Math.max(ax, bx, cx) < x - 1e-6 || Math.min(ax, bx, cx) > x + 1e-6 || Math.max(az, bz, cz) < z - 1e-6 || Math.min(az, bz, cz) > z + 1e-6) continue;
        const d = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
        if (Math.abs(d) < 1e-9) continue;
        const u = ((bx - x) * (cz - z) - (bz - z) * (cx - x)) / d, v = ((cx - x) * (az - z) - (cz - z) * (ax - x)) / d, w = 1 - u - v;
        if (u < -1e-6 || v < -1e-6 || w < -1e-6) continue;
        const y = u * ay + v * by + w * cy;
        out.push({ material: name, y: +y.toFixed(3), over: +(y - groundAt(x, z)).toFixed(3), mine: extra.has(grp) });
      }
    });
    return out.sort((p, q) => q.y - p.y);
  }
  /**
   * The height of the highest surface drawn on the ground at a point, within `box`: (x, z, walk) => y, or null where
   * there is none (`walk`: not counting a street or its paint). From the up-facing triangles of the ground surfaces
   * (roads, paving, lawns, patches), none more than a metre or so over the ground (not a roof or a deck).
   */
  function surfaceTops(box) {
    const CELL = 4, cols = Math.ceil((box[2] - box[0]) / CELL) + 1, tris = new Map();
    const groundAt = (x, z) => pieceAt(x, z).grid.heightAt(x, z);
    const roots = [...pieces().map((q) => q.group), ...extra].filter(Boolean);
    for (const grp of roots) grp.traverse((m) => {
      const name = m.userData?.material, a = m.geometry?.attributes?.position?.array;
      if (!m.isMesh || !name || !/^(road|ground|surface):/.test(name) || !a?.length || !shown(m)) return;
      const s = m.geometry.boundingSphere;
      if (s && (s.center.x + s.radius < box[0] || s.center.x - s.radius > box[2] || s.center.z + s.radius < box[1] || s.center.z - s.radius > box[3])) return;
      const street = /^road:(asphalt|lot|paint)/.test(name);
      for (let k = 0; k < a.length; k += 9) {
        const ax = a[k], ay = a[k + 1], az = a[k + 2], bx = a[k + 3], by = a[k + 4], bz = a[k + 5], cx = a[k + 6], cy = a[k + 7], cz = a[k + 8];
        const lo = Math.min(ax, bx, cx), hi = Math.max(ax, bx, cx), lz = Math.min(az, bz, cz), hz = Math.max(az, bz, cz);
        if (hi < box[0] || lo > box[2] || hz < box[1] || lz > box[3]) continue;
        const d = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
        if (Math.abs(d) < 1e-9) continue;
        const ny = Math.abs(d) / Math.hypot((by - ay) * (cz - az) - (bz - az) * (cy - ay), (bz - az) * (cx - ax) - (bx - ax) * (cz - az), d);
        if (ny < 0.7 || (ay + by + cy) / 3 > groundAt((ax + bx + cx) / 3, (az + bz + cz) / 3) + 1.2) continue;
        const t = { ax, az, bx, bz, cx, cz, ay, by, cy, d, street };
        for (let j = Math.floor((lz - box[1]) / CELL); j <= Math.floor((hz - box[1]) / CELL); j++) for (let i = Math.floor((lo - box[0]) / CELL); i <= Math.floor((hi - box[0]) / CELL); i++) {
          const key = j * cols + i;
          (tris.get(key) ?? tris.set(key, []).get(key)).push(t);
        }
      }
    });
    return (x, z, walk) => {
      const list = tris.get(Math.floor((z - box[1]) / CELL) * cols + Math.floor((x - box[0]) / CELL));
      if (!list) return null;
      let best = null;
      for (const t of list) {
        if (walk && t.street) continue;
        const u = ((t.bx - x) * (t.cz - z) - (t.bz - z) * (t.cx - x)) / t.d, v = ((t.cx - x) * (t.az - z) - (t.cz - z) * (t.ax - x)) / t.d, w = 1 - u - v;
        if (u < -1e-6 || v < -1e-6 || w < -1e-6) continue;
        const y = u * t.ay + v * t.by + w * t.cy;
        if (best === null || y > best) best = y;
      }
      return best;
    };
  }
  /** Takes a road away: its asphalt, paint and pavement within its width. */
  function unroad(line, width, key = null) {
    // Exactly what it drew (ground.js notes it): its surface, kerbs, lane lines; not the street it crosses.
    if (key) {
      const exact = foldOwner(`road:${key}`);
      if (exact.count) return exact.undo;
    }
    const xs = line.map((q) => q[0]), zs = line.map((q) => q[1]), w = width / 2 + 0.3;
    const box = [Math.min(...xs) - w, Math.min(...zs) - w, Math.max(...xs) + w, Math.max(...zs) + w];
    const near = (x, z) => {
      for (let i = 0; i < line.length - 1; i++) {
        const [ax, az] = line[i], [bx, bz] = line[i + 1], dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2));
        if (Math.hypot(x - ax - dx * t, z - az - dz * t) < w) return true;
      }
      return false;
    };
    // Its surface (asphalt, a brick street, a pavement, a rail bed), its lane lines, and its kerbs.
    const drawn = fold(box, (m) => m.startsWith('road:') || m === 'ground:pavers' || m === 'ground:ballast', (x, y, z) => near(x, z), { mine: false });
    // And the ball's road: what lay over the ground there (the ground under it stays).
    const groundAt = (x, z) => pieceAt(x, z).grid.heightAt(x, z);
    const solid = fold(box, () => false, (x, y, z) => { const h = y - groundAt(x, z); return near(x, z) && h > 0.1 && h < 0.7; }, { solid: true });
    return () => { solid(); drawn(); };
  }

  // ———————————————— ponds and paint
  function pond(e) {
    const saved = reshape(boxOf(e.ring, 8), (g) => shapeGround(g, [e]));
    const b = new Builder();
    drawPonds(b, [e]);
    const remove = show(b.finish(), e.ring[0]);
    return () => { remove(); restore(saved); };
  }
  function paint(e, order) {
    const [x, z] = (e.parts?.[0]?.[0] ?? e.rings?.[0] ?? e.ring)[0], b = new Builder();
    paintPatch(b, pieceAt(x, z).grid, e, order);
    // (Not solid of its own: it lies centimetres over what the ball rolls on there already. Rebuilt, it is.)
    return show(b.finish(), [x, z]);
  }
  const boxOf = (pts, pad) => {
    const xs = pts.map((q) => q[0]), zs = pts.map((q) => q[1]);
    return [Math.min(...xs) - pad, Math.min(...zs) - pad, Math.max(...xs) + pad, Math.max(...zs) + pad];
  };

  /** A brush's dabs, now: the landscape changed under them. */
  function dabs(e, list) {
    return reshape(boxOf(list, e.r + 1), (g) => shapeGround(g, [{ ...e, dabs: list }]));
  }

  /** Moves the tree nearest `from` (within 1.5 m) to `to`: the same tree, on the ground there. */
  function moveTree(from, to) {
    let best = null;
    for (const p of pieces()) for (const t of treesOf(p)) {
      const d = Math.hypot(t.x - from[0], t.z - from[1]);
      if (d < 1.5 && (!best || d < best.d)) best = { t, d };
    }
    if (!best) return null;
    const t = best.t, cut = cutTrees(t.x, t.z, 0.01);
    const moved = { ...t, x: to[0], z: to[1], y: pieceAt(to[0], to[1]).grid.heightAt(to[0], to[1]) - 0.15 };
    const remove = show(fullTrees([moved]), to);
    return () => { remove(); cut(); };
  }

  // ———————————————— the eyedropper and the paint can
  const raycaster = new GFX.Raycaster(new GFX.Vector3(), new GFX.Vector3(0, -1, 0));
  const shown = (o) => { for (let q = o; q; q = q.parent) if (!q.visible) return false; return true; };
  /**
   * The surface under a point of the page: what is drawn there first, as the camera sees it. { material, point
   * ([x, y, z] metres), mesh, face } or null.
   */
  function surfaceAt(px, py, camera, rect) {
    raycaster.setFromCamera(new GFX.Vector2(((px - rect.left) / rect.width) * 2 - 1, -((py - rect.top) / rect.height) * 2 + 1), camera);
    const roots = [...pieces().map((p) => p.group), ...extra].filter(Boolean);
    // Quickly, first: where the ray meets the ball's world (a grid, fast), and then only the triangles drawn within a
    // few metres of there (each mesh's every triangle along the whole ray was a pause on every click).
    const { origin: o, direction: d } = raycaster.ray;
    const t = rayHit(worlds, [o.x, o.y, o.z], [d.x, d.y, d.z]);
    if (t !== null) {
      const O = [o.x * SCALE + bounds.x0, o.y * SCALE, o.z * SCALE + bounds.z0], D = [d.x, d.y, d.z], T = t * SCALE;
      const near = nearest(roots, O, D, T - 4, T + 2);
      if (near) return near;
    }
    for (const hit of raycaster.intersectObjects(roots, true)) {
      const m = hit.object, name = m.userData.material;
      if (!name || !shown(m) || !m.geometry.attributes.position.array.length) continue;
      const k = hit.faceIndex * 9, a = m.geometry.attributes.position.array;
      const point = [(a[k] + a[k + 3] + a[k + 6]) / 3, (a[k + 1] + a[k + 4] + a[k + 7]) / 3, (a[k + 2] + a[k + 5] + a[k + 8]) / 3];
      return { material: name, point, mesh: m, face: hit.faceIndex };
    }
    return null;
  }

  /**
   * The first triangle drawn along the ray from O along D (metres), between `t0` and `t1` along it: { material,
   * point, mesh, face } or null. Only the meshes and triangles near that stretch of the ray are tried.
   */
  function nearest(roots, O, D, t0, t1) {
    const P = [O[0] + D[0] * (t0 + t1) / 2, O[1] + D[1] * (t0 + t1) / 2, O[2] + D[2] * (t0 + t1) / 2], R = (t1 - t0) / 2 + 0.5;
    let best = null;
    for (const g of roots) g.traverse((m) => {
      const name = m.userData?.material, a = m.geometry?.attributes?.position?.array;
      if (!m.isMesh || !name || !a?.length || !shown(m)) return;
      const s = m.geometry.boundingSphere;
      if (s && Math.hypot(s.center.x - P[0], s.center.y - P[1], s.center.z - P[2]) > s.radius + R) return;
      for (let k = 0; k < a.length; k += 9) {
        // (Not near that stretch: no need to try it.)
        if (Math.abs(a[k] - P[0]) > R + 150 || Math.abs(a[k + 2] - P[2]) > R + 150) continue;
        const h = hit(a, k, O, D);
        if (h > t0 && h < t1 && (!best || h < best.h)) best = { h, m, k };
      }
    });
    if (!best) return null;
    const { m, k } = best, a = m.geometry.attributes.position.array;
    return { material: m.userData.material, point: [(a[k] + a[k + 3] + a[k + 6]) / 3, (a[k + 1] + a[k + 4] + a[k + 7]) / 3, (a[k + 2] + a[k + 5] + a[k + 8]) / 3], mesh: m, face: k / 9 };
  }
  /** How far along the ray (O, D) it meets the triangle at a[k..k+8], either face, or -1 (Möller–Trumbore). */
  function hit(a, k, O, D) {
    const ax = a[k], ay = a[k + 1], az = a[k + 2];
    const e1x = a[k + 3] - ax, e1y = a[k + 4] - ay, e1z = a[k + 5] - az, e2x = a[k + 6] - ax, e2y = a[k + 7] - ay, e2z = a[k + 8] - az;
    const px = D[1] * e2z - D[2] * e2y, py = D[2] * e2x - D[0] * e2z, pz = D[0] * e2y - D[1] * e2x;
    const det = e1x * px + e1y * py + e1z * pz;
    if (Math.abs(det) < 1e-12) return -1;
    const inv = 1 / det, sx = O[0] - ax, sy = O[1] - ay, sz = O[2] - az;
    const u = (sx * px + sy * py + sz * pz) * inv;
    if (u < 0 || u > 1) return -1;
    const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
    const v = (D[0] * qx + D[1] * qy + D[2] * qz) * inv;
    if (v < 0 || u + v > 1) return -1;
    return (e2x * qx + e2y * qy + e2z * qz) * inv;
  }

  /**
   * The patch of one surface round a point (as `surfaceAt` gives it), as it is seen from above: the ground about it
   * mapped in small cells to the surface on top in each (the ground, a lawn, a pavement, a street; not a roof), and
   * the cells of the one clicked that join it, no further than `reach` metres. As rings (its outline, then its holes),
   * and how high over the ground it lies.
   */
  function region(at, reach, { gaps = false, width = 1.6, strips = true, grass = true, tuck = true } = {}) {
    const { material, point } = at;
    // (Finer for gaps: a green line along a kerb is a few centimetres wide, and falls between the cells' middles of a coarser grid.)
    const cell = gaps ? Math.max(0.05, (2 * reach) / 1800) : Math.max(0.125, (2 * reach) / 1400), n = Math.ceil((2 * reach) / cell);
    const x0 = point[0] - reach, z0 = point[2] - reach;
    const top = new Float32Array(n * n).fill(-Infinity), what = new Int32Array(n * n).fill(-1);
    const names = [], ids = new Map(), idOf = (m) => ids.get(m) ?? (ids.set(m, names.push(m) - 1), names.length - 1);
    const groundAt = (x, z) => pieceAt(x, z).grid.heightAt(x, z);
    const raised = point[1] - groundAt(point[0], point[2]) > 1.2;
    const roots = [...pieces().map((p) => p.group), ...extra].filter(Boolean);
    for (const g of roots) g.traverse((m) => {
      const name = m.userData.material;
      if (!m.isMesh || !name || name.startsWith('tree:') || !shown(m)) return;
      const a = m.geometry.attributes.position.array, s2 = m.geometry.boundingSphere;
      if (!a.length || (s2 && (Math.abs(s2.center.x - point[0]) > reach + s2.radius || Math.abs(s2.center.z - point[2]) > reach + s2.radius))) return;
      const id = idOf(name);
      for (let k = 0; k < a.length; k += 9) {
        const ax = a[k], ay = a[k + 1], az = a[k + 2], bx = a[k + 3], by = a[k + 4], bz = a[k + 5], cx = a[k + 6], cy = a[k + 7], cz = a[k + 8];
        const lo = Math.min(ax, bx, cx), hi = Math.max(ax, bx, cx), lz = Math.min(az, bz, cz), hz = Math.max(az, bz, cz);
        if (hi < x0 || lo > x0 + 2 * reach || hz < z0 || lz > z0 + 2 * reach) continue;
        // Facing up, and on the ground (not a roof or a deck over it, nor a wall).
        const d = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
        if (Math.abs(d) < 1e-9) continue;
        const ny = Math.abs(d) / Math.hypot((by - ay) * (cz - az) - (bz - az) * (cy - ay), (bz - az) * (cx - ax) - (bx - ax) * (cz - az), d);
        const my = (ay + by + cy) / 3;
        if (ny < 0.7) continue;
        // (On a deck or a ramp, what lies within a few decimetres of the height clicked; otherwise, on the ground.)
        if (raised ? my > point[1] + 0.3 || my < point[1] - 3 : my > groundAt((ax + bx + cx) / 3, (az + bz + cz) / 3) + 1.2) continue;
        const i0 = Math.max(0, Math.floor((lo - x0) / cell)), i1 = Math.min(n - 1, Math.floor((hi - x0) / cell));
        const j0 = Math.max(0, Math.floor((lz - z0) / cell)), j1 = Math.min(n - 1, Math.floor((hz - z0) / cell));
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
          const px = x0 + (i + 0.5) * cell, pz = z0 + (j + 0.5) * cell;
          const u = ((bx - px) * (cz - pz) - (bz - pz) * (cx - px)) / d, v = ((cx - px) * (az - pz) - (cz - pz) * (ax - px)) / d, w = 1 - u - v;
          if (u < -1e-6 || v < -1e-6 || w < -1e-6) continue;
          const y = u * ay + v * by + w * cy, c = j * n + i;
          if (y > top[c] + 0.002) { top[c] = y; what[c] = id; }
        }
      }
    });
    const want = ids.get(material);
    if (!gaps && want === undefined) return null;
    // Lawn and turf (the ground's own grass, under the lawns) look the same and lie one over the other: a fill that took
    // only the one it was poured on left the other green round its edge. Poured on either, it takes both.
    const GRASS = /^ground:(lawn|turf)$/, isWant = new Uint8Array(names.length + 1);
    if (want !== undefined) {
      isWant[want] = 1;
      if (grass && !gaps && GRASS.test(material)) names.forEach((m, id) => { if (GRASS.test(m)) isWant[id] = 1; });
    }
    // Bare ground narrower than `width` (the base grass showing in a strip between a lawn, a pavement and a kerb): the
    // soft ground left over when what is wider than that is taken away (an opening: eroded, then grown back).
    const SOFT = /^(ground:(lawn|turf)|surface:dirt)$/;
    let thin = null;
    const thinCells = () => {
      if (thin) return thin;
      const soft = new Uint8Array(n * n), r = Math.max(1, Math.round(width / 2 / cell));
      for (let c = 0; c < n * n; c++) soft[c] = what[c] >= 0 && SOFT.test(names[what[c]]) ? 1 : 0;
      const thick = morph(morph(soft, n, r, true), n, r, false);
      thin = new Uint8Array(n * n);
      for (let c = 0; c < n * n; c++) thin[c] = soft[c] && !thick[c] ? 1 : 0;
      return thin;
    };
    if (gaps && raised) return null;
    // The cell clicked, or failing that the nearest cell with the surface on top (the point is a triangle's middle, and
    // a lane line, a kerb or an earlier patch can lie over just that cell): searched out a few metres in rings. (For
    // gaps, the nearest cell of a thin strip, within a metre and a half.)
    const ci = Math.floor((point[0] - x0) / cell), cj = Math.floor((point[2] - z0) / cell);
    let c0 = -1;
    const span = Math.min(n, Math.ceil((gaps ? 1.5 : 4) / cell)), isSeed = gaps ? thinCells() : null;
    for (let r = 0; r <= span && c0 < 0; r++) {
      let bestD = Infinity;
      for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
        if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
        const i = ci + di, j = cj + dj;
        if (i < 0 || j < 0 || i >= n || j >= n || !(gaps ? isSeed[j * n + i] : what[j * n + i] >= 0 && isWant[what[j * n + i]])) continue;
        const d = di * di + dj * dj;
        if (d < bestD) { bestD = d; c0 = j * n + i; }
      }
    }
    if (c0 < 0) return null;
    // Out from the cell clicked, through the cells with the same surface on top (for gaps, through the thin strips, on
    // the diagonals too, as a strip runs aslant across the cells).
    const inR = new Uint8Array(n * n), queue = [c0];
    inR[c0] = 1;
    const steps = gaps ? [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] : [[1, 0], [-1, 0], [0, 1], [0, -1]];
    // (Strips are broken by a kerb's end or a post: a strip carries on across a break of up to half a metre.)
    const link = gaps ? morph(isSeed, n, Math.max(1, Math.round(0.5 / cell)), false) : null;
    while (queue.length) {
      const c = queue.pop(), i = c % n, j = (c - i) / n;
      for (const [di, dj] of steps) {
        const a = i + di, b = j + dj;
        if (a < 0 || b < 0 || a >= n || b >= n) continue;
        const q = b * n + a;
        if (!inR[q] && (gaps ? link[q] : what[q] >= 0 && isWant[what[q]]) && Math.hypot(a - n / 2, b - n / 2) * cell <= reach) { inR[q] = 1; queue.push(q); }
      }
    }
    if (gaps) for (let c = 0; c < n * n; c++) if (inR[c] && !isSeed[c]) inR[c] = 0;
    // Pouring on grass takes the thin strips of bare grass beside it too (the green left between it and a kerb, or beyond a
    // narrow pavement): each strip joined to the fill, or to another, across a break of half a metre (a pavement's edge,
    // a kerb's end, a post), as far as the reach.
    if (strips && !gaps && want !== undefined && SOFT.test(material) && !raised) {
      const slivers = thinCells(), bridge = morph(slivers, n, Math.max(1, Math.round(0.5 / cell)), false), seen = new Uint8Array(n * n);
      let edge = [];
      for (let c = 0; c < n * n; c++) {
        if (!inR[c]) continue;
        const i = c % n, j = (c - i) / n;
        if ((i > 0 && !inR[c - 1]) || (i < n - 1 && !inR[c + 1]) || (j > 0 && !inR[c - n]) || (j < n - 1 && !inR[c + n])) edge.push(c);
      }
      while (edge.length) {
        const next = [];
        for (const c of edge) {
          const i = c % n, j = (c - i) / n;
          for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
            const a = i + di, b = j + dj;
            if (a < 0 || b < 0 || a >= n || b >= n) continue;
            const q = b * n + a;
            if (inR[q] || seen[q] || !bridge[q] || Math.hypot(a - n / 2, b - n / 2) * cell > reach) continue;
            seen[q] = 1;
            if (slivers[q]) inR[q] = 1;
            next.push(q);
          }
        }
        edge = next;
      }
    }
    let lift = top[c0] - groundAt(x0 + ((c0 % n) + 0.5) * cell, z0 + (Math.floor(c0 / n) + 0.5) * cell);
    // Over grass of both kinds it lies over the higher (the lawn's few centimetres), where it would be under it.
    if (!gaps && grass && GRASS.test(material)) {
      const cs = [];
      for (let c = 0; c < n * n; c++) if (inR[c] && what[c] >= 0 && GRASS.test(names[what[c]])) cs.push(c);
      const step = Math.max(1, Math.floor(cs.length / 3000));
      for (let q = 0; q < cs.length; q += step) { const c = cs[q], i = c % n, j = (c - i) / n; lift = Math.max(lift, Math.min(0.25, top[c] - groundAt(x0 + (i + 0.5) * cell, z0 + (j + 0.5) * cell))); }
    }
    const patchLift = Math.max(gaps ? 0.1 : 0.02, Math.min(0.6, lift + 0.02));
    // Tucked under what lies higher beside it (a pavement, a street, a kerb, a wall): out 40 cm into it, where it is hidden.
    // The outline is cell by cell and then smoothed, so it wanders a few centimetres: with it only to the neighbour's
    // edge, a sliver of what lies under shows wherever it wanders inward. (Not out over what is lower: that would show.)
    if (!raised && tuck) {
      let edge = [];
      for (let c = 0; c < n * n; c++) {
        if (!inR[c]) continue;
        const i = c % n, j = (c - i) / n;
        if ((i > 0 && !inR[c - 1]) || (i < n - 1 && !inR[c + 1]) || (j > 0 && !inR[c - n]) || (j < n - 1 && !inR[c + n])) edge.push(c);
      }
      for (let step = 0, most = Math.ceil(0.4 / cell); step < most && edge.length; step++) {
        const next = [];
        for (const c of edge) {
          const i = c % n, j = (c - i) / n;
          for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const a = i + di, b = j + dj;
            if (a < 0 || b < 0 || a >= n || b >= n) continue;
            const q = b * n + a;
            if (inR[q] || top[q] === -Infinity) continue;
            if (top[q] - groundAt(x0 + (a + 0.5) * cell, z0 + (b + 0.5) * cell) > patchLift + 0.003) { inR[q] = 1; next.push(q); }
          }
        }
        edge = next;
      }
    }
    // A cell further all round, tucked under what is beside it (it lies just over the surface poured on, under the rest).
    const grown = Uint8Array.from(inR);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      if (inR[j * n + i]) continue;
      if ((i > 0 && inR[j * n + i - 1]) || (i < n - 1 && inR[j * n + i + 1]) || (j > 0 && inR[(j - 1) * n + i]) || (j < n - 1 && inR[(j + 1) * n + i])) grown[j * n + i] = 1;
    }
    inR.set(grown);
    const parts = trace(inR, n, x0, z0, cell);
    if (!parts.length) return null;
    const out = { rings: fmtRings(parts[0]), parts: parts.length > 1 ? parts.map(fmtRings) : undefined };
    if (raised) {
      // On a deck: the plane through the tops of its cells (least squares; level if they lie in a line).
      let m = 0, sx = 0, sy = 0, sz = 0;
      const cs = [];
      for (let c = 0; c < n * n; c++) if (inR[c] && top[c] > -Infinity) { cs.push(c); }
      const step = Math.max(1, Math.floor(cs.length / 4000));
      const pts = [];
      for (let q = 0; q < cs.length; q += step) { const c = cs[q], i = c % n, j = (c - i) / n; pts.push([x0 + (i + 0.5) * cell, top[c], z0 + (j + 0.5) * cell]); }
      for (const [x, y, z] of pts) { m++; sx += x; sy += y; sz += z; }
      const mx = sx / m, my = sy / m, mz = sz / m;
      let xx = 0, xz = 0, zz = 0, xy = 0, zy = 0;
      for (const [x, y, z] of pts) { const dx = x - mx, dz = z - mz, dy = y - my; xx += dx * dx; xz += dx * dz; zz += dz * dz; xy += dx * dy; zy += dz * dy; }
      const det = xx * zz - xz * xz;
      const pa = Math.abs(det) < 1e-6 ? 0 : (xy * zz - zy * xz) / det, pb = Math.abs(det) < 1e-6 ? 0 : (zy * xx - xy * xz) / det;
      return { ...out, lift: 0.02, plane: [+pa.toFixed(5), +pb.toFixed(5), +(my - pa * mx - pb * mz).toFixed(3)] };
    }
    return { ...out, lift: patchLift };
  }
  /**
   * A binary grid (n by n) eroded (`all`: a cell stays only if every cell within `r` of it, in a square, is set; beyond the
   * edge counts as set) or grown (not `all`: a cell is set if any within `r` is), in two passes, a row's and a column's.
   */
  function morph(src, n, r, all) {
    const pass = (a, byRow) => {
      const out = new Uint8Array(n * n), line = new Int32Array(n + 1);
      for (let k = 0; k < n; k++) {
        const at = (t) => (byRow ? k * n + t : t * n + k);
        for (let t = 0; t < n; t++) line[t + 1] = line[t] + a[at(t)];
        for (let t = 0; t < n; t++) {
          const lo = Math.max(0, t - r), hi = Math.min(n - 1, t + r), sum = line[hi + 1] - line[lo];
          out[at(t)] = all ? (sum === hi - lo + 1 ? 1 : 0) : (sum > 0 ? 1 : 0);
        }
      }
      return out;
    };
    return pass(pass(src, true), false);
  }
  /**
   * The outline of the cells set in `inR` (n by n, a cell `cell` metres, the corner at x0, z0): its rings, the largest
   * first (the outer one, then its holes), each as [x, z] points, its steps straightened.
   */
  function trace(inR, n, x0, z0, cell) {
    // Its outline: the sides of its cells with no cell of it beyond, each going round it the same way, chained.
    const next = new Map(), P = (i, j) => `${i},${j}`;
    const side = (a, b) => (next.get(a) ?? next.set(a, []).get(a)).push(b);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      if (!inR[j * n + i]) continue;
      const out = (a, b) => a < 0 || b < 0 || a >= n || b >= n || !inR[b * n + a];
      if (out(i, j - 1)) side(P(i, j), P(i + 1, j));
      if (out(i + 1, j)) side(P(i + 1, j), P(i + 1, j + 1));
      if (out(i, j + 1)) side(P(i + 1, j + 1), P(i, j + 1));
      if (out(i - 1, j)) side(P(i, j + 1), P(i, j));
    }
    const loops = [];
    for (const [k0] of next) {
      while (next.get(k0)?.length) {
        const loop = [];
        let k = k0;
        for (let guard = 0; guard < 4 * n * n; guard++) {
          const outs = next.get(k);
          if (!outs?.length) break;
          const [i, j] = k.split(',').map(Number);
          loop.push([x0 + i * cell, z0 + j * cell]);
          k = outs.pop();
          if (k === k0) break;
        }
        // (Its steps, where it runs aslant across the cells, straightened.)
        if (loop.length >= 3) loops.push(straighten(smooth(simplify(loop), cell * 2.5), cell * 0.4));
      }
    }
    if (!loops.length) return [];
    // Each loop runs the one way if it is the outline of a piece, the other if it is a hole in one: the pieces, each with
    // its holes. (Not the specks under a post or a trunk: a hole under a quarter of a square metre is filled; and no more
    // than the 150 largest, nor more than 400 pieces. They made a patch of thousands of corners, slow to lay.)
    const signed = (r) => r.reduce((s3, p, i) => s3 + p[0] * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * p[1], 0) / 2;
    const area = (r) => Math.abs(signed(r));
    loops.sort((x, y) => area(y) - area(x));
    const way = Math.sign(signed(loops[0]));
    const outers = loops.filter((l) => Math.sign(signed(l)) === way && area(l) >= 0.01).slice(0, 400);
    const holes = loops.filter((l) => Math.sign(signed(l)) !== way && area(l) >= 0.25).slice(0, 150);
    const inRing = (r, [x, z]) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, zi] = r[i], [xj, zj] = r[j]; if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c; } return c; };
    const parts = outers.map((o) => [o]);
    for (const h of holes) {
      let best = null;
      for (const part of parts) if (inRing(part[0], h[0]) && (!best || area(part[0]) < area(best[0]))) best = part;
      best?.push(h);
    }
    return parts;
  }

  /**
   * The ground a brush stroke covers: the points [x, z] it was dragged through, `r` metres each side of them (round
   * at its ends). As rings, as `region` gives them, or null.
   */
  function strokeRings(pts, r) {
    if (!pts.length) return null;
    const pad = r + 0.5, box = boxOf(pts, pad), ext = Math.max(box[2] - box[0], box[3] - box[1]);
    const cell = Math.max(0.025, Math.min(r / 10, 0.15), ext / 2200), n = Math.ceil(ext / cell) + 1, x0 = box[0], z0 = box[1];
    const inR = new Uint8Array(n * n), r2c = (r / cell) ** 2, rc = Math.ceil(r / cell);
    const stamp = (x, z) => {
      const ci = Math.round((x - x0) / cell), cj = Math.round((z - z0) / cell);
      for (let dj = -rc; dj <= rc; dj++) for (let di = -rc; di <= rc; di++) {
        const i = ci + di, j = cj + dj;
        if (di * di + dj * dj <= r2c && i >= 0 && j >= 0 && i < n && j < n) inR[j * n + i] = 1;
      }
    };
    for (let k = 0; k < pts.length; k++) {
      stamp(pts[k][0], pts[k][1]);
      if (k) {
        const [ax, az] = pts[k - 1], [bx, bz] = pts[k], L = Math.hypot(bx - ax, bz - az), steps = Math.ceil(L / (cell * 0.7));
        for (let q = 1; q < steps; q++) stamp(ax + ((bx - ax) * q) / steps, az + ((bz - az) * q) / steps);
      }
    }
    const parts = trace(inR, n, x0, z0, cell);
    return parts.length ? { rings: fmtRings(parts[0]), parts: parts.length > 1 ? parts.map(fmtRings) : undefined } : null;
  }
  const fmtRings = (rs) => rs.map((l) => l.map(([x, z]) => [+x.toFixed(2), +z.toFixed(2)]));
  /**
   * A loop with its steps rubbed out: each corner the mean of those within `w` metres along it each way (the cells' stair
   * steps, which a fill's or a stroke's edge would show, become a line; a real corner is rounded no more than `w`).
   */
  function smooth(loop, w) {
    const n = loop.length;
    if (n < 12) return loop;
    const seg = loop.map((p, i) => Math.hypot(loop[(i + 1) % n][0] - p[0], loop[(i + 1) % n][1] - p[1]));
    return loop.map((p, i) => {
      let sx = p[0], sz = p[1], c = 1;
      for (const dir of [1, -1]) {
        let d = 0, j = i;
        for (let k = 0; k < n; k++) {
          d += dir > 0 ? seg[j] : seg[(j + n - 1) % n];
          if (d > w) break;
          j = (j + dir + n) % n;
          sx += loop[j][0]; sz += loop[j][1]; c++;
        }
      }
      return [sx / c, sz / c];
    });
  }
  /** A loop's points no further than `tol` off the straight line between those kept (Douglas–Peucker, round the loop). */
  function straighten(loop, tol) {
    if (loop.length < 8) return loop;
    // From its two points furthest apart, each half on its own.
    let far = 0, fi = 0;
    for (let i = 1; i < loop.length; i++) { const d = Math.hypot(loop[i][0] - loop[0][0], loop[i][1] - loop[0][1]); if (d > far) { far = d; fi = i; } }
    const half = (pts) => {
      const keep = new Uint8Array(pts.length);
      keep[0] = keep[pts.length - 1] = 1;
      const stack = [[0, pts.length - 1]];
      while (stack.length) {
        const [a, b] = stack.pop();
        const [ax, az] = pts[a], [bx, bz] = pts[b], L = Math.hypot(bx - ax, bz - az) || 1;
        let worst = -1, wi = -1;
        for (let i = a + 1; i < b; i++) { const d = Math.abs((pts[i][0] - ax) * (bz - az) - (pts[i][1] - az) * (bx - ax)) / L; if (d > worst) { worst = d; wi = i; } }
        if (worst > tol) { keep[wi] = 1; stack.push([a, wi], [wi, b]); }
      }
      return pts.filter((_, i) => keep[i]);
    };
    const one = half(loop.slice(0, fi + 1)), two = half([...loop.slice(fi), loop[0]]);
    return [...one.slice(0, -1), ...two.slice(0, -1)];
  }
  /** A loop without the corners it runs straight through (a draped patch's edges are cut every few metres). */
  const simplify = (loop) => loop.filter((p, i) => {
    const a = loop[(i + loop.length - 1) % loop.length], b = loop[(i + 1) % loop.length];
    return Math.abs((p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0])) > 1e-3 * Math.hypot(b[0] - a[0], b[1] - a[1]);
  });

  /**
   * The building under a point of the page, as it is drawn now: one made here (moved, restyled, put up) by its own
   * meshes, or else one of the city's by its footprint (`shells`: [cell, ring, top, id]) where what is drawn there
   * is. { id, ring, top } or null.
   */
  function buildingAt(px, py, camera, rect, shells) {
    const at = surfaceAt(px, py, camera, rect);
    if (!at) return null;
    for (let q = at.mesh; q; q = q.parent) {
      for (const [id, m] of made) if (m.group === q) return { id, ring: m.ring, top: m.top };
    }
    // Whose the triangle clicked is, as the builder noted it: that building, exactly.
    const owner = ownerOf(at);
    if (owner && !owner.startsWith('tree:') && !owner.startsWith('road:')) {
      const s = [...shells].find((q) => q[3] === owner);
      if (s) return { id: owner, ring: s[1], top: s[2] - 3 };
    }
    // On what a building is built of (its porch, its steps), it is the nearest building's within reach, judged from
    // just behind the face clicked (a shared wall is the building it is the face of); on the ground, only one it is
    // in (or at the foot of).
    const built = /^(M_|wall:|sign:)/.test(at.material), reach = built ? REACH : 1;
    const [nx, , nz] = built ? faceOf(at.mesh.geometry.attributes.position.array, at.face * 9) : [0, 0, 0];
    const x = at.point[0] - nx * 0.1, y = at.point[1], z = at.point[2] - nz * 0.1;
    let best = null;
    for (const s of shells) {
      // (Not one taken away or made again here: what stood there is gone.)
      if (taken.has(s[3]) || made.has(s[3])) continue;
      const ring = s[1];
      if (Math.abs(ring[0][0] - x) > 400 || Math.abs(ring[0][1] - z) > 400) continue;
      const d = offRing(ring, x, z);
      if (d < reach && y < s[2] && (!best || d < best.d)) best = { id: s[3], ring, top: s[2] - 3, d };
    }
    return best;
  }

  /**
   * A tile built again (or for the first time) with the edits: what was made of them here, in it, is let go (the
   * tile has it now), and so is what was kept of its buildings taken away.
   */
  function tileBuilt(key) {
    for (const g of [...extra]) {
      if (g.userData.piece !== key) continue;
      scene.remove(g); extra.delete(g);
      if (g.userData.world) worlds.remove(g.userData.world);
    }
    for (const [id, m] of made) if (m.group.userData.piece === key) made.delete(id);
    for (const [id, t] of taken) if (t.p.key === key) taken.delete(id);
  }

  /** Whose the triangle `surfaceAt` found is (Builder.owner), or null. */
  function ownerOf(at) {
    const own = at?.mesh.userData.owners;
    if (!own) return null;
    const v = at.face * 3;
    for (const [o, first, end] of own) if (v >= first && v < end) return o;
    return null;
  }
  /** Whose what is under a point of the page is: { owner, material, point } (owner null if none noted). */
  function ownerAt(px, py, camera, rect) {
    const at = surfaceAt(px, py, camera, rect);
    return at ? { owner: ownerOf(at), material: at.material, point: at.point } : null;
  }

  // ———————————————— the shops' boards
  let atlases = 0;
  const signTaken = new Map(); // `${of}#${key}` -> how to put the board as built back
  const signMade = new Map(); // `${of}#${key}` -> its version drawn here: how to let it go
  /** A board as built (city.boards, or a tile's), by its building and the name it had; or null. */
  const boardOf = (of, key) => { for (const s of boards()) if (s.b.id === of && (s.key ?? s.name) === key) return s; return null; };
  /**
   * A board edit, now (`sign` or `newsign`): the board as built folded away (once), and the board as all the edits to
   * it so far have it drawn again on its own, with an atlas of its own for its words. Returns how to undo it.
   */
  function sign(e, edits) {
    const of = e.of, key = e.kind === 'newsign' ? e.id : e.name, id = `${of}#${key}`, undo = [];
    const built = e.kind === 'newsign' ? null : boardOf(of, key);
    // (A board put up this session is not built: the edits make it.)
    if (e.kind === 'sign' && !built && !edits.some((x) => x.kind === 'newsign' && x.id === key && x.of === of)) return null;
    if (built && !signTaken.has(id)) {
      const f = foldOwner(signOwner(of, key));
      signTaken.set(id, f.undo);
      undo.push(() => { signTaken.get(id)?.(); signTaken.delete(id); });
    }
    const before = signMade.get(id);
    if (before) { before.remove(); signMade.delete(id); undo.push(() => signMade.set(id, before.again())); }
    // The board as the edits up to this one have it.
    const mine = (x) => (x.kind === 'newsign' ? x.id === key && x.of === of : x.kind === 'sign' && x.of === of && x.name === key);
    const upTo = edits.slice(0, edits.indexOf(e) + 1).filter(mine);
    const ring = built?.b.rings ?? [...shells()].find((q) => q[3] === of)?.[1];
    const b = built?.b ?? (ring ? { id: of, rings: Array.isArray(ring[0][0]) ? ring : [ring] } : null);
    if (!b) return () => { for (const u of undo.reverse()) u(); };
    const [s] = editSigns(built ? [built] : [], upTo, [b]);
    if (s) {
      const [x, z] = s.A, p = pieceAt(x, z);
      const again = () => {
        const k = `live${++atlases}`, bb = new Builder();
        signMaterial(GFX, k, paintAtlas([{ name: s.name, kind: s.kind, slot: 0, used: s.used }]));
        signs(bb, p.grid, [{ ...s, slot: 0 }], k, (q) => footOf(p.grid, q));
        const remove = show(bb.finish(), [x, z]);
        return { remove, again, board: s };
      };
      signMade.set(id, again());
      undo.push(() => { signMade.get(id)?.remove(); signMade.delete(id); });
    }
    return () => { for (const u of undo.reverse()) u(); };
  }
  /** Where a new board for `name` goes on building `of`'s wall nearest the point clicked, at the height clicked. */
  function newBoard(of, point, name) {
    const s = [...shells()].find((q) => q[3] === of);
    if (!s) return null;
    const ring = s[1], at = boardOn(ring, point[0], point[2], name);
    if (!at) return null;
    const p = pieceAt(point[0], point[2]);
    const foot = footOf(p.grid, { rings: [ring] });
    return { ...at, dy: +Math.max(-3, point[1] - (foot + BOARD_AT)).toFixed(2) };
  }
  /**
   * The board's corners as it is drawn ([x, y, z] metres, round its face), worked out as signs() does: from its
   * building's foot, so a frame drawn round it is round it.
   */
  function boardCorners(of, key) {
    const s = boardNow(of, key);
    if (!s) return null;
    const [ax, az] = s.A, [bx, bz] = s.B, L = Math.hypot(bx - ax, bz - az) || 1, ux = (bx - ax) / L, uz = (bz - az) / L;
    const grid = pieceAt(ax, az).grid, foot = footOf(grid, s.b) + (s.dy ?? 0);
    const y0 = foot + BOARD_AT - BOARD_HIGH / 2, y1 = foot + BOARD_AT + BOARD_HIGH / 2, out = 0.16;
    const at = (t, y) => [ax + ux * t + s.n[0] * out, y, az + uz * t + s.n[1] * out];
    return [at(s.t0, y0), at(s.t1, y0), at(s.t1, y1), at(s.t0, y1)];
  }
  /** The board as it now stands (as edited here, or as built): for the panel. */
  const boardNow = (of, key) => signMade.get(`${of}#${key}`)?.board ?? boardOf(of, key);

  return { sign, newBoard, boardNow, boardCorners, ownerAt, tileBuilt, buildingAt, dabs, restore, pond, paint, cutTrees, plantTree, moveTree, building, road, unroad, surfaceAt, region, strokeRings, stack, swatch: (name) => swatchOf(GFX, name, painted) };
}
