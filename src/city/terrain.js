import { BASE } from './config.js';
import { edgeDistance, fanConvex, inside, triangulate, uncovered } from './geometry.js';
import { linear } from './builder.js';

const smooth = (t) => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };

/**
 * The ground: the SRTM heights resampled to a finer grid, with the river's
 * bed cut into it. Heights are meters above BASE. `rawAt` is the ground as
 * the satellite saw it (a bridge's ends stand on that), `heightAt` the ground
 * as it is drawn.
 */
/** The ground beside a river (`carve`, `lip`) over the water by this much, and its edge (`shore`) at least this. */
const LIP = 0.3, EDGE = 0.15;

export class Terrain {
  /**
   * `box` ([x0, z0, x1, z1] meters): the patch of `elevation` this ground covers, for a tile of a bigger map (all of
   * it, by default). `level`: the height of the water the engine's ocean is drawn at, if it is known already (the
   * river's, worked out from what the satellite saw over it, by default). `surface(x, z)`: the river's own surface
   * there, where it runs higher than that (above a dam, upstream); `floor`: no dry ground lower than this, so the
   * ocean does not come up through a field that lies below the river downtown.
   */
  constructor(elevation, water = [], { cell = 8, bank = 18, box = null, level = undefined, surface = null, floor = null, outer = null, pad = 0 } = {}) {
    this.elevation = elevation;
    // The heights round `elevation`'s own (the greater area's), for the ground `pad` meters past its edge.
    this.outer = outer;
    this.cell = cell;
    const { step, cols, rows } = elevation;
    const [x0, z0] = box ?? [elevation.x0 - pad, elevation.z0 - pad];
    this.x0 = x0; this.z0 = z0;
    this.width = box ? box[2] - box[0] : (cols - 1) * step + 2 * pad; this.depth = box ? box[3] - box[1] : (rows - 1) * step + 2 * pad;
    this.nx = Math.floor(this.width / cell) + 1;
    this.nz = Math.floor(this.depth / cell) + 1;
    this.raw = new Float32Array(this.nx * this.nz);
    for (let j = 0; j < this.nz; j++) for (let i = 0; i < this.nx; i++) this.raw[j * this.nx + i] = this.coarse(x0 + i * cell, z0 + j * cell);
    this.h = Float32Array.from(this.raw);

    const rivers = water.filter((w) => w.rings && (w.subtype === 'river' || w.subtype === 'stream' || w.class === 'river' || w.class === 'stream' || w.class === 'canal'));
    if (level !== undefined) {
      this.waterLevel = level;
      this.surface = surface ?? (() => level);
      // Lakes and ponds: each at the lowest the satellite saw round its shore, if that is above the river.
      const lakes = water.filter((w) => w.rings && !rivers.includes(w) && w.subtype !== 'swimming_pool' && w.class !== 'swimming_pool' && w.class !== 'fountain');
      for (const w of lakes) {
        let low = Infinity;
        for (const [x, z] of w.rings[0]) low = Math.min(low, this.coarse(x, z));
        w.level = Math.max(level, low - 0.4);
      }
      for (const w of rivers) w.level = null;
      this.lakes = lakes;
      this.carve([...rivers, ...lakes], bank);
      if (floor !== null) this.raise(floor, [...rivers, ...lakes]);
      return;
    }
    // The water's level: low in what the satellite saw over it.
    const seen = [];
    for (const w of rivers) {
      const xs = w.rings[0].map((p) => p[0]), zs = w.rings[0].map((p) => p[1]);
      for (let k = 0; k < 400; k++) {
        const x = Math.min(...xs) + Math.random() * (Math.max(...xs) - Math.min(...xs));
        const z = Math.min(...zs) + Math.random() * (Math.max(...zs) - Math.min(...zs));
        if (inside(w.rings, x, z)) seen.push(this.rawAt(x, z));
      }
    }
    seen.sort((a, b) => a - b);
    this.waterLevel = seen.length ? seen[Math.floor(seen.length * 0.25)] : null;
    if (this.waterLevel !== null) {
      this.carve(rivers, bank, true);
      this.shore(rivers);
    }
  }

  /**
   * The river's edge drawn where the map draws it, not where the water happens to meet the ground's 8 m triangles (a
   * ragged line, the bank sloping into the water across a cell): of each triangle the river's edge crosses, what is in
   * the river is not drawn (the water is), and the rest is kept over the water; a low wall stands along the edge
   * (`mesh`). The ground beside the river is kept over it by `carve`.
   */
  shore(rivers) {
    const { x0, z0, cell, nx, nz } = this;
    const byCell = new Map();
    for (const w of rivers) {
      const { points, index } = triangulate(w.rings);
      for (let k = 0; k < index.length; k += 3) {
        const t = [points[index[k] * 2], points[index[k] * 2 + 1], points[index[k + 1] * 2], points[index[k + 1] * 2 + 1], points[index[k + 2] * 2], points[index[k + 2] * 2 + 1]];
        const i0 = Math.max(0, Math.floor((Math.min(t[0], t[2], t[4]) - x0) / cell)), i1 = Math.min(nx - 2, Math.floor((Math.max(t[0], t[2], t[4]) - x0) / cell));
        const j0 = Math.max(0, Math.floor((Math.min(t[1], t[3], t[5]) - z0) / cell)), j1 = Math.min(nz - 2, Math.floor((Math.max(t[1], t[3], t[5]) - z0) / cell));
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
          const key = j * nx + i;
          (byCell.get(key) ?? byCell.set(key, []).get(key)).push(t);
        }
      }
    }
    // Each triangle of the ground partly in the river: the river's triangles over it; and which are all in it.
    const size = (p) => { let a = 0; for (let q = 0; q < p.length; q += 2) a += p[q] * p[(q + 3) % p.length] - p[(q + 2) % p.length] * p[q + 1]; return Math.abs(a) / 2; };
    this.wet = new Map();
    this.drowned = new Uint8Array(nx * nz * 2);
    for (const [key, cuts] of byCell) {
      const i = key % nx, j = (key - i) / nx;
      const ax = x0 + i * cell, az = z0 + j * cell, bx = ax + cell, bz = az + cell;
      for (const [s, tri] of [[0, [ax, az, ax, bz, bx, bz]], [1, [ax, az, bx, bz, bx, az]]]) {
        const dry = uncovered(tri, cuts).reduce((t, p) => t + size(p), 0);
        if (dry <= 1e-3) this.drowned[key * 2 + s] = 1;
        else if (dry < (cell * cell) / 2 - 1e-3) this.wet.set(key * 2 + s, cuts);
      }
    }
    this.rivers = rivers;
  }

  /** Whether (x, z) is in a river (as `shore` cuts the ground; only downtown's, where it does). */
  inRiver(x, z) {
    if (!this.drowned) return false;
    const fx = (x - this.x0) / this.cell, fz = (z - this.z0) / this.cell;
    if (fx < 0 || fz < 0 || fx >= this.nx - 1 || fz >= this.nz - 1) return false;
    const key = this.triAt(x, z);
    if (this.drowned[key]) return true;
    const cuts = this.wet.get(key);
    return !!cuts && Terrain.inCuts(cuts, x, z);
  }

  /** Whether (x, z) is in the river, among `cuts` (the river's triangles over its cell). */
  static inCuts(cuts, x, z) {
    for (const t of cuts) {
      const d1 = (t[2] - t[0]) * (z - t[1]) - (t[3] - t[1]) * (x - t[0]), d2 = (t[4] - t[2]) * (z - t[3]) - (t[5] - t[3]) * (x - t[2]), d3 = (t[0] - t[4]) * (z - t[5]) - (t[1] - t[5]) * (x - t[4]);
      if ((d1 >= 0 && d2 >= 0 && d3 >= 0) || (d1 <= 0 && d2 <= 0 && d3 <= 0)) return true;
    }
    return false;
  }

  /** The key of the triangle of the grid (x, z) is on, as `mesh()` cuts each cell. */
  triAt(x, z) {
    const fx = (x - this.x0) / this.cell, fz = (z - this.z0) / this.cell, i = Math.floor(fx), j = Math.floor(fz);
    return (j * this.nx + i) * 2 + (fz - j >= fx - i ? 0 : 1);
  }

  coarse(x, z) {
    let e = this.elevation;
    if (this.outer && (x < e.x0 || z < e.z0 || x > e.x0 + (e.cols - 1) * e.step || z > e.z0 + (e.rows - 1) * e.step)) e = this.outer;
    const { x0, z0, step, cols, rows, heights } = e;
    const fx = Math.max(0, Math.min(cols - 1.001, (x - x0) / step)), fz = Math.max(0, Math.min(rows - 1.001, (z - z0) / step));
    const i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j;
    const h = (a, b) => heights[b][a] - BASE;
    return (h(i, j) * (1 - tx) + h(i + 1, j) * tx) * (1 - tz) + (h(i, j + 1) * (1 - tx) + h(i + 1, j + 1) * tx) * tz;
  }

  /**
   * The ground in the rivers sunk under the water, and eased down to it within `bank` meters of their edge; `lip`: the
   * ground beside them left as it is, to their edge (where `shore` cuts it, a wall down into the water), and not under
   * the water's level but a little over it.
   */
  carve(rivers, bank, lip = false) {
    const surface = this.surface ?? (() => this.waterLevel);
    // (A lip is raised only after every river is carved, and never in one: the river comes in pieces, and one piece's
    // water is on the next one's bank.)
    const lips = [];
    for (const w of rivers) {
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (const [x, z] of w.rings[0]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
      const i0 = Math.max(0, Math.floor((x0 - bank - this.x0) / this.cell)), i1 = Math.min(this.nx - 1, Math.ceil((x1 + bank - this.x0) / this.cell));
      const j0 = Math.max(0, Math.floor((z0 - bank - this.z0) / this.cell)), j1 = Math.min(this.nz - 1, Math.ceil((z1 + bank - this.z0) / this.cell));
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const x = this.x0 + i * this.cell, z = this.z0 + j * this.cell;
          const d = edgeDistance(w.rings, x, z);
          const inWater = inside(w.rings, x, z);
          const k = j * this.nx + i;
          const here = this.h[k];
          const level = w.level ?? surface(x, z);
          if (inWater) {
            this.h[k] = Math.min(here, level - 0.6 - 2.4 * smooth(d / 14));
          } else if (d < bank) {
            const t = smooth(d / bank);
            if (lip) lips.push(k, x, z, level + LIP);
            else this.h[k] = Math.min(here, (level - 0.6) * (1 - t) + Math.max(here, level + 0.3) * t);
          }
        }
      }
    }
    if (!lips.length) return;
    const boxes = rivers.map((w) => {
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (const [x, z] of w.rings[0]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
      return { w, x0, x1, z0, z1 };
    });
    for (let n = 0; n < lips.length; n += 4) {
      const [k, x, z, top] = [lips[n], lips[n + 1], lips[n + 2], lips[n + 3]];
      if (boxes.some((b) => x >= b.x0 && x <= b.x1 && z >= b.z0 && z <= b.z1 && inside(b.w.rings, x, z))) continue;
      this.h[k] = Math.max(top, this.h[k]);
    }
  }

  /** No dry ground below `floor` (+ 30 cm): the low fields beside the river come up to it. */
  raise(floor, water) {
    const boxes = water.map((w) => {
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (const [x, z] of w.rings[0]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
      return { w, x0, x1, z0, z1 };
    });
    const wet = (x, z) => boxes.some((b) => x >= b.x0 - 20 && x <= b.x1 + 20 && z >= b.z0 - 20 && z <= b.z1 + 20 && (inside(b.w.rings, x, z) || edgeDistance(b.w.rings, x, z) < 20));
    for (let j = 0; j < this.nz; j++) for (let i = 0; i < this.nx; i++) {
      const k = j * this.nx + i;
      if (this.h[k] >= floor + 0.3) continue;
      const x = this.x0 + i * this.cell, z = this.z0 + j * this.cell;
      if (!wet(x, z)) this.h[k] = floor + 0.3;
    }
  }

  /**
   * The height of `grid` at (x, z), on the very triangles `mesh()` draws: each cell is cut from its corner (i, j)
   * to (i + 1, j + 1), so a road laid by this height lies on the ground and not a little under it on a slope.
   */
  sample(grid, x, z) {
    const fx = Math.max(0, Math.min(this.nx - 1.001, (x - this.x0) / this.cell)), fz = Math.max(0, Math.min(this.nz - 1.001, (z - this.z0) / this.cell));
    const i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j;
    const n = this.nx, a = grid[j * n + i], b = grid[(j + 1) * n + i], c = grid[(j + 1) * n + i + 1], d = grid[j * n + i + 1];
    return tz >= tx ? a + (c - b) * tx + (b - a) * tz : a + (d - a) * tx + (c - d) * tz;
  }

  heightAt(x, z) {
    const h = this.sample(this.h, x, z);
    // (Beside the river, on a triangle it cuts: the ground as drawn, over the water to the edge.)
    if (this.wet) {
      const cuts = this.wet.get(this.triAt(x, z));
      if (cuts && !Terrain.inCuts(cuts, x, z)) return Math.max(h, this.waterLevel + EDGE);
    }
    return h;
  }

  /** Levels the ground within `r` meters of (cx, cz) to its mean height there, easing back to the ground as it was over `feather` meters: for a plaza. */
  level(cx, cz, r, feather = 10) {
    let sum = 0, n = 0;
    const each = (fn) => {
      for (let j = 0; j < this.nz; j++) for (let i = 0; i < this.nx; i++) {
        const d = Math.hypot(this.x0 + i * this.cell - cx, this.z0 + j * this.cell - cz);
        if (d < r + feather) fn(j * this.nx + i, d);
      }
    };
    each((k, d) => { if (d < r) { sum += this.h[k]; n++; } });
    const y = n ? sum / n : this.heightAt(cx, cz);
    each((k, d) => { this.h[k] = d < r ? y : y + (this.h[k] - y) * smooth((d - r) / feather); });
    return y;
  }

  /** Lifts the ground within `r` meters of (cx, cz) to at least `y`: a bank built up to a level, as behind a wall. */
  embank(cx, cz, r, y) {
    const i0 = Math.max(0, Math.floor((cx - r - this.x0) / this.cell)), i1 = Math.min(this.nx - 1, Math.ceil((cx + r - this.x0) / this.cell));
    const j0 = Math.max(0, Math.floor((cz - r - this.z0) / this.cell)), j1 = Math.min(this.nz - 1, Math.ceil((cz + r - this.z0) / this.cell));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = this.x0 + i * this.cell, z = this.z0 + j * this.cell;
      // (Not in a river, where the ground is cut at its edge: that stays under the water.)
      if (Math.hypot(x - cx, z - cz) < r && !this.inRiver(x, z)) this.h[j * this.nx + i] = Math.max(this.h[j * this.nx + i], y);
    }
  }

  /** Raises a low hill `height` meters high at (cx, cz), easing out to nothing `r` meters off: a park's mound. */
  mound(cx, cz, r, height) {
    for (let j = 0; j < this.nz; j++) for (let i = 0; i < this.nx; i++) {
      const d = Math.hypot(this.x0 + i * this.cell - cx, this.z0 + j * this.cell - cz);
      if (d < r) this.h[j * this.nx + i] += height * Math.cos((Math.PI * d) / (2 * r)) ** 2;
    }
  }

  /** Each point of the grid within [x0, z0, x1, z1]: its height becomes what `fn(x, z, h)` gives. */
  each(x0, z0, x1, z1, fn) {
    const i0 = Math.max(0, Math.floor((x0 - this.x0) / this.cell)), i1 = Math.min(this.nx - 1, Math.ceil((x1 - this.x0) / this.cell));
    const j0 = Math.max(0, Math.floor((z0 - this.z0) / this.cell)), j1 = Math.min(this.nz - 1, Math.ceil((z1 - this.z0) / this.cell));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const k = j * this.nx + i;
      this.h[k] = fn(this.x0 + i * this.cell, this.z0 + j * this.cell, this.h[k]);
    }
  }

  /**
   * One dab of a city builder's brush at (cx, cz), `r` meters round, strongest in the middle: `raise` and `lower` by
   * `strength` meters; `smooth` toward the ground round about; `flatten`/`level` toward `target` meters, by `strength`
   * (0 to 1) of the way.
   */
  brush(op, cx, cz, r, strength, target = null) {
    const before = op === 'smooth' ? Float32Array.from(this.h) : null;
    const near = (x, z) => {
      // The mean of the ground a cell round, in the grid as it was before this dab.
      const i = Math.round((x - this.x0) / this.cell), j = Math.round((z - this.z0) / this.cell);
      let s = 0, n = 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const a = i + di, b = j + dj;
        if (a < 0 || b < 0 || a >= this.nx || b >= this.nz) continue;
        s += before[b * this.nx + a]; n++;
      }
      return s / n;
    };
    this.each(cx - r, cz - r, cx + r, cz + r, (x, z, h) => {
      const d = Math.hypot(x - cx, z - cz);
      if (d >= r) return h;
      const f = Math.cos((Math.PI * d) / (2 * r)) ** 2;
      if (op === 'raise') return h + strength * f;
      if (op === 'lower') return h - strength * f;
      const k = Math.min(1, Math.max(0, strength)) * f;
      if (op === 'smooth') return h + (near(x, z) - h) * k;
      if ((op === 'flatten' || op === 'level') && target !== null && target !== undefined) return h + (target - h) * k;
      return h;
    });
  }

  /**
   * A point `lift` meters over the ground at (x, z), lifted a little more where the ground is steep: a strip
   * is flat between its points and the ground is not, so on a slope it would sink through between them.
   */
  over(x, z, lift, most = 0.45) {
    const slope = Math.max(Math.abs(this.heightAt(x + 4, z) - this.heightAt(x - 4, z)), Math.abs(this.heightAt(x, z + 4) - this.heightAt(x, z - 4))) / 8;
    return this.heightAt(x, z) + lift + Math.min(most, (most / 0.75) * slope);
  }
  rawAt(x, z) { return this.sample(this.raw, x, z); }

  /**
   * Ground beyond the edge of the map, so the world does not stop at it: the edge's heights carried
   * outward (the river's channel too), in coarse cells, drawn and not rolled on.
   */
  skirt(builder, material, { reach = 700, cell = 24, tile = 6 } = {}) {
    const x0 = this.x0, x1 = this.x0 + (this.nx - 1) * this.cell, z0 = this.z0, z1 = this.z0 + (this.nz - 1) * this.cell;
    const color = [0.95, 0.98, 0.9];
    const uv = (q) => [q[0] / tile, q[2] / tile];
    const p = (x, z) => [x, this.heightAt(x, z), z];
    // The cells' lines, with the map's own edges among them: a cell that straddled an edge lay over the map's ground
    // in a strip all round it, grass flickering through its pavements.
    const lines = (lo, hi) => {
      const out = new Set([lo, hi]);
      for (let v = lo - reach; v < hi + reach; v += cell) out.add(v);
      return [...out].sort((a, b) => a - b);
    };
    const xs = lines(x0, x1), zs = lines(z0, z1);
    for (let jz = 0; jz < zs.length - 1; jz++) {
      for (let ix = 0; ix < xs.length - 1; ix++) {
        const x = xs[ix], z = zs[jz], xe = xs[ix + 1], ze = zs[jz + 1];
        // Skip what the map itself already covers.
        if (x >= x0 && xe <= x1 && z >= z0 && ze <= z1) continue;
        const a = p(x, z), b = p(x, ze), c = p(xe, ze), d = p(xe, z);
        builder.quad(material, a, b, c, d, uv(a), uv(b), uv(c), uv(d), color);
      }
    }
  }

  /**
   * The ground as triangles into `builder`: textured as `material`, drawn and rolled on. `cover`: the paint laid over
   * it (ground.js coverOf): what of it the paint covers is not drawn (it is never seen, and a few centimeters under the
   * paint the two flickered through each other further off, the grass all over a fill), though it is rolled on still.
   */
  mesh(builder, { grass: grassMaterial = 'surface:grass', paved: pavedMaterial = 'road:concrete', built = null, skip = null, cover = null } = {}, tile = 1.5) {
    const { nx, nz, cell } = this;
    const green = [[1, 1, 1], [1.08, 1.06, 1], [0.92, 0.96, 0.92], [1.04, 1.1, 0.96]];
    const gray = [[1, 1, 1], [1.05, 1.04, 1.02], [0.94, 0.94, 0.94], [0.98, 0.97, 1.0]];
    for (let j = 0; j < nz - 1; j++) {
      for (let i = 0; i < nx - 1; i++) {
        // A cell some other ground covers (downtown's, in a tile round it) is left to it.
        if (skip && skip(this.x0 + (i + 0.5) * cell, this.z0 + (j + 0.5) * cell)) continue;
        const p = (a, b) => [this.x0 + a * cell, this.h[b * nx + a], this.z0 + b * cell];
        const a = p(i, j), b = p(i, j + 1), c = p(i + 1, j + 1), d = p(i + 1, j);
        // Shaded smooth, as Rivertown's ground is: each corner's normal from the slope round it (shaded flat, the
        // grid's slightly tilted triangles showed as streaks).
        const nrm = (gi, gj) => {
          const h = (x, y) => this.h[Math.max(0, Math.min(nz - 1, y)) * nx + Math.max(0, Math.min(nx - 1, x))];
          const dx = h(gi + 1, gj) - h(gi - 1, gj), dz = h(gi, gj + 1) - h(gi, gj - 1), l = Math.hypot(dx, 2 * cell, dz);
          return [-dx / l, (2 * cell) / l, -dz / l];
        };
        const ns = [nrm(i, j), nrm(i, j + 1), nrm(i + 1, j + 1), nrm(i + 1, j)];
        const uv = (q) => [q[0] / tile, q[2] / tile];
        const urbanTile = 3;
        const k = (i * 7 + j * 13) % 4;
        const urban = built ? built(this.x0 + (i + 0.5) * cell, this.z0 + (j + 0.5) * cell) : false;
        const at = urban ? (q) => [q[0] / urbanTile, q[2] / urbanTile] : uv;
        // Under the river (all of it below the water): silt, dark as a riverbed is, not lawn seen through the shallows.
        const level = this.surface ? this.surface(a[0], a[2]) : this.waterLevel;
        const under = !urban && level !== null && level !== undefined && Math.max(a[1], b[1], c[1], d[1]) < level - 0.02;
        const material = urban ? pavedMaterial : under ? 'ground:riverbed' : grassMaterial, color = urban ? gray[k] : under ? [1, 1, 1] : green[k];
        // Each of the cell's two triangles, or what of it no paint covers.
        for (const [s, A, B, C, nA, nB, nC] of [[0, a, b, c, ns[0], ns[1], ns[2]], [1, a, c, d, ns[0], ns[2], ns[3]]]) {
          let over = cover?.at(i, j, s);
          if (over === null) continue;
          // (Where the river's edge crosses it, what is in the river is the river's: only the rest is drawn, kept over
          // the water.)
          const wet = this.wet?.get((j * nx + i) * 2 + s);
          if (wet) over = [...(over ?? []), ...wet];
          if (!over?.length) { builder.tri(material, A, B, C, at(A), at(B), at(C), color, [nA, nB, nC]); continue; }
          // (A point of it: its height and its normal as the triangle's corners give them.)
          const det = (B[2] - C[2]) * (A[0] - C[0]) + (C[0] - B[0]) * (A[2] - C[2]);
          const point = (x, z) => {
            const u = ((B[2] - C[2]) * (x - C[0]) + (C[0] - B[0]) * (z - C[2])) / det, v = ((C[2] - A[2]) * (x - C[0]) + (A[0] - C[0]) * (z - C[2])) / det, w = 1 - u - v;
            const n = [0, 1, 2].map((q) => nA[q] * u + nB[q] * v + nC[q] * w), l = Math.hypot(...n);
            const y = A[1] * u + B[1] * v + C[1] * w;
            return [[x, wet ? Math.max(y, this.waterLevel + EDGE) : y, z], n.map((q) => q / l)];
          };
          const left = [];
          for (const poly of uncovered([A[0], A[2], B[0], B[2], C[0], C[2]], over)) fanConvex(poly, left);
          for (let q = 0; q < left.length; q += 6) {
            const [pa, na] = point(left[q], left[q + 1]), [pb, nb] = point(left[q + 2], left[q + 3]), [pc, nc] = point(left[q + 4], left[q + 5]);
            builder.tri(material, pa, pb, pc, at(pa), at(pb), at(pc), color, [na, nb, nc]);
          }
        }
        builder.collide(a, b, c);
        builder.collide(a, c, d);
      }
    }
    if (this.wet) this.banks(builder, built, pavedMaterial);
  }

  /**
   * Along the rivers' edges, a low wall down from the ground into the water: the edge of the ground as `shore` cuts
   * it, seen from the river. Concrete in the city (downtown's river walls), earth elsewhere.
   */
  banks(builder, built, pavedMaterial) {
    const level = this.waterLevel, x1 = this.x0 + (this.nx - 1) * this.cell, z1 = this.z0 + (this.nz - 1) * this.cell;
    const wetAt = (x, z) => this.rivers.some((w) => inside(w.rings, x, z));
    for (const w of this.rivers) for (const ring of w.rings) for (let k = 1; k < ring.length; k++) {
      const [px, pz] = ring[k - 1], [qx, qz] = ring[k], L = Math.hypot(qx - px, qz - pz);
      if (L < 1e-6) continue;
      const n = Math.ceil(L / 2), ux = (qx - px) / L, uz = (qz - pz) / L;
      for (let m = 0; m < n; m++) {
        const ax = px + (qx - px) * (m / n), az = pz + (qz - pz) * (m / n), bx = px + (qx - px) * ((m + 1) / n), bz = pz + (qz - pz) * ((m + 1) / n);
        const cx = (ax + bx) / 2, cz = (az + bz) / 2;
        if (cx <= this.x0 || cz <= this.z0 || cx >= x1 || cz >= z1) continue;
        // (Which side is the river: not a seam between two pieces of it, water both sides.)
        const left = wetAt(cx - uz * 0.3, cz + ux * 0.3), right = wetAt(cx + uz * 0.3, cz - ux * 0.3);
        if (left === right) continue;
        const top = (x, z) => Math.max(this.sample(this.h, x, z), level + EDGE), y0 = level - 0.6;
        const A = [ax, y0, az], B = [bx, y0, bz], C = [bx, top(bx, bz), bz], D = [ax, top(ax, az), az];
        const urban = built ? built(cx + (left ? uz : -uz) * 1.5, cz + (left ? -ux : ux) * 1.5) : false;
        const material = urban ? pavedMaterial : 'surface:dirt', color = [0.9, 0.9, 0.88];
        // (Both ways round, each facing its own way: the one seen is the river's side.)
        const s = L / n / 3, uv = [[0, 0], [s, 0], [s, (C[1] - y0) / 3], [0, (D[1] - y0) / 3]];
        builder.quad(material, A, B, C, D, ...uv, color);
        builder.quad(material, B, A, D, C, uv[1], uv[0], uv[3], uv[2], color);
      }
    }
  }
}
