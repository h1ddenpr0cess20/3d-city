import { BASE } from './config.js';
import { edgeDistance, fanConvex, inside, uncovered } from './geometry.js';
import { linear } from './builder.js';

const smooth = (t) => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };

/**
 * The ground: the SRTM heights resampled to a finer grid, with the river's
 * bed cut into it. Heights are meters above BASE. `rawAt` is the ground as
 * the satellite saw it (a bridge's ends stand on that), `heightAt` the ground
 * as it is drawn.
 */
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
    if (this.waterLevel !== null) this.carve(rivers, bank);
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

  carve(rivers, bank) {
    const surface = this.surface ?? (() => this.waterLevel);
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
            this.h[k] = Math.min(here, (level - 0.6) * (1 - t) + Math.max(here, level + 0.3) * t);
          }
        }
      }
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

  heightAt(x, z) { return this.sample(this.h, x, z); }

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
      if (Math.hypot(this.x0 + i * this.cell - cx, this.z0 + j * this.cell - cz) < r) this.h[j * this.nx + i] = Math.max(this.h[j * this.nx + i], y);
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
  mesh(builder, { grass: grassMaterial = 'surface:grass', paved: pavedMaterial = 'road:concrete', built = null, skip = null, cover = null, stone = null } = {}, tile = 1.5) {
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
        const mx = this.x0 + (i + 0.5) * cell, mz = this.z0 + (j + 0.5) * cell;
        // Under the river (all of it below the water): silt, dark as a riverbed is, not lawn seen through the shallows.
        const level = this.surface ? this.surface(a[0], a[2]) : this.waterLevel;
        const wet = level !== null && level !== undefined && Math.max(a[1], b[1], c[1], d[1]) < level - 0.02;
        // (`stone`: paved as the sidewalks are, in their stone and color, so the two are one paving.)
        const paving = !wet && stone ? stone(mx, mz) : false;
        const urban = paving || (built ? built(mx, mz) : false);
        const at = urban ? (q) => [q[0] / urbanTile, q[2] / urbanTile] : uv;
        const under = !urban && wet;
        const material = paving ? 'road:sidewalk' : urban ? pavedMaterial : under ? 'ground:riverbed' : grassMaterial;
        const color = paving ? [1.0, 0.98, 0.94] : urban ? gray[k] : under ? [1, 1, 1] : green[k];
        // Each of the cell's two triangles, or what of it no paint covers.
        for (const [s, A, B, C, nA, nB, nC] of [[0, a, b, c, ns[0], ns[1], ns[2]], [1, a, c, d, ns[0], ns[2], ns[3]]]) {
          const over = cover?.at(i, j, s);
          if (over === null) continue;
          if (!over?.length) { builder.tri(material, A, B, C, at(A), at(B), at(C), color, [nA, nB, nC]); continue; }
          // (A point of it: its height and its normal as the triangle's corners give them.)
          const det = (B[2] - C[2]) * (A[0] - C[0]) + (C[0] - B[0]) * (A[2] - C[2]);
          const point = (x, z) => {
            const u = ((B[2] - C[2]) * (x - C[0]) + (C[0] - B[0]) * (z - C[2])) / det, v = ((C[2] - A[2]) * (x - C[0]) + (A[0] - C[0]) * (z - C[2])) / det, w = 1 - u - v;
            const n = [0, 1, 2].map((q) => nA[q] * u + nB[q] * v + nC[q] * w), l = Math.hypot(...n);
            return [[x, A[1] * u + B[1] * v + C[1] * w, z], n.map((q) => q / l)];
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
  }
}
