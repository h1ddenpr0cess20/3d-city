import { Mesher } from 'madness-engine/mesher';
import { buildingIndex } from './geometry.js';
import { WALKS } from './bridges.js';
import { driveRoads, widthOf } from './ground.js';
import { createDrive } from '../drive.js';
import { SLOT, atlasRows } from './storefronts.js';

/**
 * The standard green and white street signs: at each intersection of two named streets a post on a corner of it with a
 * blade for each street (parallel to it, so it reads from along the street the other way), and at an interchange (where a
 * ramp leaves a freeway) a larger guide sign by the roadside naming the ramp. Their names go in the tile's sign atlas
 * after the shops' boards (kind `street`, one slot to a name, however many posts say it).
 *
 * Returns the atlas entries [{ name, kind: 'street', slot, used }], the slots counted on from `base` (how many boards the
 * shops have), and has drawn the signs for an atlas of `base` + that many.
 */

const ABBR = [[/\bAvenue\b/g, 'Ave'], [/\bStreet\b/g, 'St'], [/\bBoulevard\b/g, 'Blvd'], [/\bDrive\b/g, 'Dr'], [/\bRoad\b/g, 'Rd'], [/\bCourt\b/g, 'Ct'], [/\bPlace\b/g, 'Pl'], [/\bLane\b/g, 'Ln'], [/\bParkway\b/g, 'Pkwy'], [/\bNortheast\b/g, 'NE'], [/\bNorthwest\b/g, 'NW'], [/\bSoutheast\b/g, 'SE'], [/\bSouthwest\b/g, 'SW'], [/\bNorth\b/g, 'N'], [/\bSouth\b/g, 'S'], [/\bEast\b/g, 'E'], [/\bWest\b/g, 'W']];
const short = (name) => ABBR.reduce((s, [re, to]) => s.replace(re, to), name).replace(/\s+/g, ' ').trim();

const RANK = { motorway: 0, trunk: 1, primary: 2, secondary: 3, tertiary: 4, unclassified: 5, residential: 6, living_street: 7 };
const SKIP = new Set(['service', 'track', 'unknown', 'driveway', 'alley']);
const FREE = new Set(['motorway', 'trunk']);
const bridged = (r) => Array.isArray(r.flags) && r.flags.some((f) => f.values?.some((v) => v === 'is_bridge' || v === 'is_tunnel'));
/** A ramp: the map's `link` subclass of a freeway (or a `_link` class). */
const isLink = (r) => r.subclass === 'link' || /_link$/.test(r.class);
/** The route numbers of the freeways the map knows by name. */
const ROUTES = [[/Gerald R\.? Ford Freeway/i, 'I-196'], [/Paul B\.? Henry/i, 'M-6'], [/Lake Michigan Drive/i, 'M-45'], [/Alpine Avenue/i, 'M-37']];
const routeOf = (name) => ROUTES.find(([re]) => re.test(name ?? ''))?.[1] ?? null;

let post;
function postTemplate() {
  if (post) return post;
  const m = new Mesher();
  m.cylinder('steel', 0, 0, 0, 0.05, 0.05, 3.3, 6, '#4a5056', { smooth: true });
  return (post = m.finish());
}

export function streetSigns(builder, terrain, roads, buildings, base, key, bounds) {
  const [bx0, bz0, bx1, bz1] = bounds;
  const within = buildingIndex(buildings);
  const corridors = createDrive({ slack: 0 });
  corridors.add('roads', driveRoads(roads.filter((r) => !bridged(r)).map((r) => ({ ...r, ctx: false }))));

  // The roads held up on bridges and overpasses: no post stands under one (its top would go up through the deck) or on
  // one (it would be set into the ground beneath it, in the highway below).
  const decks = createDrive({ slack: 0 });
  decks.add('decks', driveRoads(roads.filter(bridged).map((r) => ({ ...r, ctx: false }))));

  // Every vertex of the streets: which roads leave it, and in which direction.
  const nodes = new Map();
  const at = (x, z) => `${Math.round(x)},${Math.round(z)}`;
  const leave = (r, p, q) => {
    const dx = q[0] - p[0], dz = q[1] - p[1], l = Math.hypot(dx, dz);
    if (l < 0.5) return;
    const k = at(p[0], p[1]);
    let n = nodes.get(k);
    if (!n) nodes.set(k, n = { x: p[0], z: p[1], arms: [] });
    n.arms.push({ r, dx: dx / l, dz: dz / l });
  };
  for (const r of roads) {
    if (r.subtype !== 'road' || WALKS.has(r.class) || SKIP.has(r.class) || r.line?.length < 2 || bridged(r)) continue;
    const line = r.line;
    for (let i = 0; i < line.length; i++) {
      if (i > 0) leave(r, line[i], line[i - 1]);
      if (i + 1 < line.length) leave(r, line[i], line[i + 1]);
    }
  }

  const placed = [];
  const free = (x, z) => x >= bx0 && z >= bz0 && x < bx1 && z < bz1 && !corridors.inside(x, z, -0.4) && !decks.inside(x, z, -2.5) && !within(x, z, 1.0);
  for (const n of nodes.values()) {
    if (n.x < bx0 || n.z < bz0 || n.x >= bx1 || n.z >= bz1) continue;
    const ctx = n.arms.some((a) => a.r.ctx) && n.arms.every((a) => a.r.ctx);
    if (ctx) continue;
    // Interchange: a ramp meets a freeway here: a guide sign on the ramp's side of the freeway.
    const ramp = n.arms.find((a) => isLink(a.r));
    const way = n.arms.find((a) => FREE.has(a.r.class) && !isLink(a.r));
    if (ramp && way) {
      // "EXIT" and where it goes: the ramp's own name, else the freeway's route number or name.
      const to = ramp.r.name || routeOf(way.r.name) || way.r.name;
      const name = to ? `EXIT · ${to}` : 'EXIT';
      // To the ramp's side of the freeway, past its shoulder: the sign faces along the freeway, both ways.
      const nx = -way.dz, nz = way.dx, side = Math.sign(ramp.dx * nx + ramp.dz * nz) || 1;
      const off = widthOf(way.r) / 2 + 4.5;
      const x = n.x + nx * side * off, z = n.z + nz * side * off;
      if (!free(x, z)) continue;
      placed.push({ x, z, blades: [{ name, dx: nx, dz: nz, guide: true }], tall: 4.3 });
      continue;
    }
    // Intersection: two (or more) named streets meeting; the two most important are named on the post.
    const named = new Map();
    for (const a of n.arms) {
      const nm = a.r.name;
      if (!nm || isLink(a.r)) continue;
      const was = named.get(nm);
      if (!was || (RANK[a.r.class] ?? 9) < (RANK[was.r.class] ?? 9)) named.set(nm, a);
    }
    if (named.size < 2) continue;
    const two = [...named.values()].sort((a, b) => (RANK[a.r.class] ?? 9) - (RANK[b.r.class] ?? 9)).slice(0, 2);
    const [A, B] = two;
    if (Math.abs(A.dx * B.dz - A.dz * B.dx) < 0.3) continue;
    const wa = widthOf(A.r) / 2 + 1.1, wb = widthOf(B.r) / 2 + 1.1;
    const na = [-A.dz, A.dx], nb = [-B.dz, B.dx];
    let found = null;
    for (const [sa, sb] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      // The corner of the two kerbs: where a line `wa` out from A meets one `wb` out from B.
      const ca = sa * wa, cb = sb * wb;
      // Solve (p - n)·na = ca and (p - n)·nb = cb for p - n.
      const d = na[0] * nb[1] - na[1] * nb[0];
      if (Math.abs(d) < 1e-6) continue;
      const px = (ca * nb[1] - cb * na[1]) / d, pz = (na[0] * cb - nb[0] * ca) / d;
      const x = n.x + px, z = n.z + pz;
      if (Math.hypot(px, pz) < 14 && free(x, z)) { found = [x, z]; break; }
    }
    if (!found) continue;
    placed.push({ x: found[0], z: found[1], blades: [{ name: A.r.name, dx: A.dx, dz: A.dz }, { name: B.r.name, dx: B.dx, dz: B.dz }], tall: 3.3 });
  }

  // The atlas: one slot to a name.
  const slots = new Map();
  const entries = [];
  const slotOf = (name, guide) => {
    const label = guide ? short(name).toUpperCase() : short(name);
    let s = slots.get(label);
    if (s === undefined) {
      s = base + entries.length;
      slots.set(label, s);
      entries.push({ name: label, kind: 'street', slot: s, used: 1 });
    }
    return s;
  };
  const slotFor = placed.map((p) => p.blades.map((b) => slotOf(b.name, b.guide)));
  const rows = atlasRows(base + entries.length);
  const W = SLOT.w * SLOT.cols, H = SLOT.h * rows;
  const template = postTemplate();

  placed.forEach((p, pi) => {
    const y = terrain.heightAt(p.x, p.z);
    for (const [name, part] of Object.entries(template)) builder.stamp(`prop:${name}`, part, p.x, y, p.z, 0, 1, p.tall / 3.3, null, 'near');
    builder.trunks.push([p.x, p.z, 0.08, y, y + p.tall]);
    p.blades.forEach((b, bi) => {
      const slot = slotFor[pi][bi], col = slot % SLOT.cols, row = Math.floor(slot / SLOT.cols);
      const u0 = (col * SLOT.w) / W, u1 = u0 + SLOT.w / W;
      const vTop = 1 - (row * SLOT.h) / H, vBot = 1 - ((row + 1) * SLOT.h) / H;
      const half = b.guide ? 1.7 : 0.78, tall = b.guide ? 0.5 : 0.25;
      const top = y + p.tall - (b.guide ? 0.15 : 0.1) - bi * (tall + 0.05);
      const bottom = top - tall;
      // The blade runs along (dx, dz); its two faces look out to either side, each reading left to right.
      for (const s of [1, -1]) {
        const nx = -b.dz * s, nz = b.dx * s;          // the face's outward normal
        const rx = nz, rz = -nx;                      // its right hand, seen from outside
        const o = 0.055;
        const pt = (side, yy) => [p.x + rx * half * side + nx * o, yy, p.z + rz * half * side + nz * o];
        builder.quad(`sign:${key}`, pt(-1, bottom), pt(1, bottom), pt(1, top), pt(-1, top), [u0, vBot], [u1, vBot], [u1, vTop], [u0, vTop], [1, 1, 1], [nx, 0, nz]);
      }
    });
  });
  return entries;
}
