import { SURFACES } from 'madness-engine/textures/town/surfaces';
import { CHUNK } from './config.js';

/** Things drawn at a few levels of detail, or only when near, gather in smaller cells so the choice can follow the camera. */
export const CELL = 320;

/** A growing list of floats kept packed (32 bits each), not as boxed numbers: a city is tens of millions of them. */
class Floats {
  constructor() { this.data = new Float32Array(4096); this.length = 0; }
  push(...values) {
    if (this.length + values.length > this.data.length) {
      const bigger = new Float32Array(Math.max(this.data.length * 2, this.length + values.length));
      bigger.set(this.data.subarray(0, this.length));
      this.data = bigger;
    }
    for (let i = 0; i < values.length; i++) this.data[this.length + i] = values[i];
    this.length += values.length;
  }
  [Symbol.iterator]() { return this.data.subarray(0, this.length)[Symbol.iterator](); }
  array() { return this.data.slice(0, this.length); }
}

/**
 * Where the city's triangles are gathered before they become meshes: per
 * material and per chunk of the city, so a mesh is one material over a
 * patch of ground and the renderer can leave out whatever is far off.
 * Positions are in metres (x east, y up, z south); colours are linear.
 */
export class Builder {
  /** `chunk`: the side of the patch of ground one mesh covers, metres (CHUNK): larger for what is seen from afar, so it is fewer meshes to draw. */
  constructor({ chunk = CHUNK } = {}) {
    this.chunk = chunk;
    this.parts = new Map();
    /** The triangles the ball rolls on and bumps into, in metres: [ax, ay, az, bx, by, bz, cx, cy, cz, ...]. */
    this.solid = [];
    /** Upright cylinders to bump into (a trunk): [x, z, radius, y0, y1], metres. */
    this.trunks = [];
  }

  /** The part for `material` where (x, z) is; with a `lod` ('hi', 'lo' or 'near') it is one of the small cells that scene.js shows or hides by distance. */
  part(material, x, z, lod = null) {
    const size = lod ? CELL : this.chunk, i = Math.floor(x / size), j = Math.floor(z / size);
    const key = `${material}|${i}|${j}|${lod ?? ''}`;
    let p = this.parts.get(key);
    if (!p) { p = { material, lod, x: (i + 0.5) * size, z: (j + 0.5) * size, pos: new Floats(), nor: new Floats(), uv: new Floats(), col: new Floats() }; this.parts.set(key, p); }
    return p;
  }

  /** A triangle a, b, c ([x, y, z]) with a normal n, texture corners ua, ub, uc ([u, v]) and one colour. */
  tri(material, a, b, c, ua, ub, uc, color, n = null) {
    if (!n) {
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
      const l = Math.hypot(n[0], n[1], n[2]);
      if (l < 1e-9) return;
      n = [n[0] / l, n[1] / l, n[2] / l];
    }
    color = mul(color, baseOf(material));
    const p = this.part(material, (a[0] + b[0] + c[0]) / 3, (a[2] + b[2] + c[2]) / 3);
    p.pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    // One normal for the triangle, or one at each corner ([na, nb, nc]: a smooth surface, the ground).
    if (Array.isArray(n[0])) for (const v of n) p.nor.push(v[0], v[1], v[2]);
    else for (let i = 0; i < 3; i++) p.nor.push(n[0], n[1], n[2]);
    p.uv.push(ua[0], ua[1], ub[0], ub[1], uc[0], uc[1]);
    for (let i = 0; i < 3; i++) p.col.push(color[0], color[1], color[2]);
  }

  /** A quad a, b, c, d in order round it, with one normal. */
  quad(material, a, b, c, d, ua, ub, uc, ud, color, n = null) {
    // (`n` may be one normal, or one at each corner [na, nb, nc, nd].)
    const each = n && Array.isArray(n[0]);
    this.tri(material, a, b, c, ua, ub, uc, color, each ? [n[0], n[1], n[2]] : n);
    this.tri(material, a, c, d, ua, uc, ud, color, each ? [n[0], n[2], n[3]] : n);
  }

  /** A copy of a template's `part` (triangles, y up) stood at (x, y, z), turned by `yaw` and stretched `sx` across and `sy` up, its colours multiplied by `tint`. */
  stamp(material, part, x, y, z, yaw, sx, sy, tint = null, lod = null) {
    const p = this.part(material, x, z, lod);
    const c = Math.cos(yaw), s = Math.sin(yaw);
    for (let i = 0; i < part.count; i++) {
      const px = part.pos[i * 3] * sx, py = part.pos[i * 3 + 1] * sy, pz = part.pos[i * 3 + 2] * sx;
      p.pos.push(px * c + pz * s + x, py + y, -px * s + pz * c + z);
      const nx = part.nor[i * 3], nz = part.nor[i * 3 + 2];
      p.nor.push(nx * c + nz * s, part.nor[i * 3 + 1], -nx * s + nz * c);
      p.uv.push(part.uv[i * 2], part.uv[i * 2 + 1]);
      p.col.push(part.col[i * 3] * (tint ? tint[0] : 1), part.col[i * 3 + 1] * (tint ? tint[1] : 1), part.col[i * 3 + 2] * (tint ? tint[2] : 1));
    }
  }

  /** Solid triangles (for the physics) in the same order as a drawn one. */
  collide(a, b, c) {
    this.solid.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  }

  get triangles() {
    let n = 0;
    for (const p of this.parts.values()) n += p.pos.length / 9;
    return n;
  }

  /** Typed arrays for every part: [{ material, pos, nor, uv, col, cx, cz }]. */
  finish() {
    return [...this.parts.values()].map((p) => ({
      material: p.material, lod: p.lod, x: p.x, z: p.z, count: p.pos.length / 3,
      pos: p.pos.array(), nor: p.nor.array(), uv: p.uv.array(), col: p.col.array(),
    }));
  }
}

const cache = new Map();
/** A hex colour as linear RGB. */
export function linear(hex) {
  let c = cache.get(hex);
  if (c) return c;
  const n = parseInt(hex.replace('#', ''), 16);
  const f = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  c = [f((n >> 16) & 255), f((n >> 8) & 255), f(n & 255)];
  cache.set(hex, c);
  return c;
}

export const scale = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
export const mul = (a, b) => [a[0] * b[0], a[1] * b[1], a[2] * b[2]];

const bases = new Map();
const WHITE = [1, 1, 1];
/** What a surface's texture is multiplied by: the colour the engine's town paints its tops in. */
function baseOf(material) {
  // (The surfaces Rivertown's look dresses, rt/look.js, carry their own colour.)
  if (!material.startsWith('surface:') || material === 'surface:concrete' || material === 'surface:dirt') return WHITE;
  let c = bases.get(material);
  if (!c) {
    const top = SURFACES[material.slice(8)]?.top;
    c = top ? linear(top) : WHITE;
    bases.set(material, c);
  }
  return c;
}
