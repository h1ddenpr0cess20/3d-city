import { areaOf, boundingRectangle, inside, open, triangulate, unit } from './geometry.js';
import { linear } from './builder.js';

/**
 * Buildings out of footprints: walls that run up from the ground in whole
 * storeys of the engine's facades, a roof, and a tint no two alike.
 *
 * A facade is a texture that repeats once a storey and once a bay, so every
 * wall gets a whole number of both: the windows then land on the corners.
 */

// What each facade (textures/town: FACADES) looks like: the height of a storey, in metres, and its width as a multiple of that.
const FACADE = {
  office: { storey: 3.6, ratio: 0.9, tints: ['#a9bdd0', '#8fa6bc', '#c4ccd2', '#9fb0a8', '#b4bcc8', '#7f98b0'] },
  brick: { storey: 3.9, ratio: 1.2, tints: ['#e0b090', '#cf9474', '#e6c8a6', '#bf8a70', '#dcc9b0', '#b09484', '#d4a080'] },
  house: { storey: 4.2, ratio: 1.6, tints: ['#f0e4cc', '#cfdcc4', '#e0d0be', '#bccbdc', '#ecd6c4', '#f6f0e2', '#d8d0c0'] },
  garage: { storey: 3.0, ratio: 1.0, tints: ['#d0ccc0', '#c0bcb2', '#d8d4c8'] },
  shop: { storey: 4.4, ratio: 2.4, tints: ['#ffffff', '#f0e6d8', '#e0e8ee', '#f2dcd0', '#e4ecdc'] },
};
const PLAIN = {
  stucco: { tile: 3, tints: ['#e6dcc8', '#d8cdb8', '#efe6d4', '#cfc6b4'] },
  block: { tile: 3, tints: ['#c4c0b8', '#b4b0a8', '#d0ccc4'] },
  corrugated: { tile: 3, tints: ['#c8ccd0', '#b0b8c0', '#d4d4cc'] },
  clapboard: { tile: 3, tints: ['#e8e0d0', '#d8d8c8', '#c8d0d8'] },
};
const ROOFS = ['#8a5a48', '#6e6a68', '#7a4e40', '#585c5a', '#6a4a3a'];
const FLAT_ROOFS = ['#d4d4d8', '#c0c0c6', '#e0ded8', '#b4b6bc', '#cdb9a6'];

const HOMEY = new Set(['house', 'detached', 'semidetached_house', 'residential', 'cabin', 'bungalow', 'terrace', 'farm', 'static_caravan']);
const OFFICEY = new Set(['office', 'commercial', 'hotel', 'civic', 'government', 'hospital', 'university', 'college', 'public', 'education', 'service', 'transportation', 'medical']);
const DECKS = new Set(['parking', 'garage', 'garages', 'carport']);

/** The height of a building, in metres, from what is known about it. */
export function heightOf(b) {
  if (b.height) return b.height;
  if (b.floors) return b.floors * 3.6;
  const area = areaOf(b.rings[0]);
  const byClass = { house: 7, detached: 7, residential: 8, apartments: 14, dormitory: 14, garage: 3.2, garages: 3.2, parking: 9, shed: 3, garage_: 3, retail: 6, commercial: 9, office: 18, industrial: 8, warehouse: 8, hospital: 16, university: 14, school: 9, church: 10, hotel: 24, civic: 12, roof: 3, outbuilding: 3, service: 6 };
  if (byClass[b.class]) return byClass[b.class];
  if (area < 60) return 3.5;
  if (area < 250) return 7;
  if (area < 700) return 10;
  return 14;
}

/** How the walls of a building look: a facade, or a plain wall; the roof's kind. */
export function styleOf(b, h, area) {
  const cls = b.class || b.subtype;
  if (DECKS.has(cls) && h >= 6) return { wall: 'garage', roof: 'flat' };
  if (h >= 38) return { wall: 'office', roof: 'flat' };
  if (HOMEY.has(cls) && h <= 11 && area < 330) return { wall: 'house', roof: 'hip' };
  if (HOMEY.has(cls) && h <= 11) return { wall: 'brick', roof: 'flat' };
  if (OFFICEY.has(cls) && h >= 13) return { wall: 'office', roof: 'flat' };
  if ((cls === 'retail' || cls === 'commercial' || cls === 'service') && h >= 5.5) return { base: 'shop', wall: h >= 9 ? 'brick' : null, roof: 'flat' };
  if (cls === 'industrial' || cls === 'warehouse' || cls === 'factory') return { plain: 'corrugated', roof: 'flat' };
  if (cls === 'garage' || cls === 'garages' || cls === 'shed' || cls === 'outbuilding' || cls === 'roof' || h < 4.6) return { plain: area > 200 ? 'block' : 'stucco', roof: area < 140 ? 'hip' : 'flat' };
  if (!cls && h <= 10.5 && area < 260 && area > 45) return { wall: 'house', roof: 'hip' };
  if (h >= 15 && area > 500) return { wall: 'office', roof: 'flat' };
  if (h >= 7) return { wall: 'brick', roof: 'flat' };
  return { plain: 'stucco', roof: area < 200 ? 'hip' : 'flat' };
}

const pick = (list, seed) => linear(list[Math.floor(unit(seed) * list.length) % list.length]);

/** Puts a building into `builder`, standing on `terrain`. */
export function building(builder, terrain, b, index) {
  const outer = open(b.rings[0]);
  if (outer.length < 3) return;
  const seed = `${b.name ?? ''}${index}${outer[0][0]}`;
  const area = areaOf(b.rings[0]);
  const h = heightOf(b);

  // The ground under it: the lowest corner, so nothing hangs in the air on a slope.
  let low = Infinity, high = -Infinity;
  for (const [x, z] of outer) { const y = terrain.heightAt(x, z); low = Math.min(low, y); high = Math.max(high, y); }
  const foot = low - Math.min(0.5, (high - low) * 0.5) - (high - low > 0.6 ? 0.4 : 0);
  const bottom = b.min ? foot + b.min : foot;
  const top = foot + h + (high - low) * 0.0;
  const style = styleOf(b, h, area);

  // Every ring run so that a wall's outward side is (-dz, dx): tested on its longest edge, which is not fooled by a sliver.
  const rings = b.rings.map((r) => {
    const pts = open(r);
    let best = 0, longest = 0;
    for (let i = 0; i < pts.length; i++) {
      const l = Math.hypot(pts[(i + 1) % pts.length][0] - pts[i][0], pts[(i + 1) % pts.length][1] - pts[i][1]);
      if (l > longest) { longest = l; best = i; }
    }
    const p = pts[best], q = pts[(best + 1) % pts.length];
    const dx = q[0] - p[0], dz = q[1] - p[1], l = longest || 1;
    return inside(b.rings, (p[0] + q[0]) / 2 - (dz / l) * 0.05, (p[1] + q[1]) / 2 + (dx / l) * 0.05) ? pts.slice().reverse() : pts;
  });

  const wallBands = [];
  if (style.base === 'shop') {
    const shop = FACADE.shop;
    const ground = Math.min(shop.storey, h);
    wallBands.push({ kind: 'shop', from: bottom, to: bottom + ground, tint: pick(shop.tints, seed + 's') });
    if (style.wall && h - ground > 2) wallBands.push({ kind: style.wall, from: bottom + ground, to: top, tint: pick(FACADE[style.wall].tints, seed) });
    else if (h - ground > 2) wallBands.push({ kind: 'stucco', plain: true, from: bottom + ground, to: top, tint: pick(PLAIN.stucco.tints, seed) });
  } else if (style.wall) wallBands.push({ kind: style.wall, from: bottom, to: top, tint: pick(FACADE[style.wall].tints, seed) });
  else wallBands.push({ kind: style.plain, plain: true, from: bottom, to: top, tint: pick(PLAIN[style.plain].tints, seed) });

  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) {
      const A = ring[i], B = ring[(i + 1) % ring.length];
      const dx = B[0] - A[0], dz = B[1] - A[1], L = Math.hypot(dx, dz);
      if (L < 0.2) continue;
      const n = [-dz / L, 0, dx / L];
      for (const band of wallBands) {
        const height = band.to - band.from;
        if (height <= 0.05) continue;
        let u1, v1, material;
        if (band.plain) {
          const t = PLAIN[band.kind].tile;
          u1 = L / t; v1 = height / t; material = `wall:${band.kind}`;
        } else {
          const f = FACADE[band.kind];
          const rows = Math.max(1, Math.round(height / f.storey));
          const tileH = height / rows, tileW = tileH / f.ratio;
          u1 = Math.max(1, Math.round(L / tileW)); v1 = rows; material = `wall:facade:${band.kind}`;
        }
        const a = [A[0], band.from, A[1]], bb = [B[0], band.from, B[1]], c = [B[0], band.to, B[1]], d = [A[0], band.to, A[1]];
        // Seen from outside, along a to b, the wall is to the right of the way round.
        builder.quad(material, a, bb, c, d, [0, 0], [u1, 0], [u1, v1], [0, v1], band.tint, n);
      }
      if (h > 2.5) { builder.collide([A[0], bottom, A[1]], [B[0], bottom, B[1]], [B[0], top, B[1]]); builder.collide([A[0], bottom, A[1]], [B[0], top, B[1]], [A[0], top, A[1]]); }
    }
  }

  // The roof.
  const rect = style.roof === 'hip' ? boundingRectangle(b.rings[0]) : null;
  if (rect && rect.d >= 3 && area / rect.area > 0.8 && b.rings.length === 1) {
    hip(builder, rect, top, `roof${seed}`, seed);
  } else {
    flat(builder, b.rings, top, seed);
  }
}

function flat(builder, rings, y, seed) {
  const t = triangulate(rings);
  const color = pick(FLAT_ROOFS, seed + 'r');
  const at = (i) => [t.points[i * 2], y, t.points[i * 2 + 1]];
  for (let k = 0; k < t.index.length; k += 3) {
    const a = at(t.index[k]), b = at(t.index[k + 1]), c = at(t.index[k + 2]);
    const uv = (p) => [p[0] / 4, p[2] / 4];
    builder.tri('surface:flatroof', a, b, c, uv(a), uv(b), uv(c), color, [0, 1, 0]);
  }
}

/** A hip roof over a rectangle: four planes meeting in a ridge along the long side. */
function hip(builder, r, y, key, seed) {
  const over = 0.35;
  const hw = r.w / 2 + over, hd = r.d / 2 + over;
  const ridge = Math.max(0, (r.w - r.d) / 2);
  const rise = hd * 0.62;
  const px = -r.az, pz = r.ax;
  const P = (s, t, up = 0) => [r.x + r.ax * s + px * t, y + up, r.z + r.az * s + pz * t];
  const c1 = P(hw, hd), c2 = P(-hw, hd), c3 = P(-hw, -hd), c4 = P(hw, -hd);
  const r1 = P(ridge, 0, rise), r2 = P(-ridge, 0, rise);
  const color = pick(ROOFS, seed + 'h');
  const uv = (p) => [p[0] / 3, p[2] / 3];
  const face = (a, b, c, d = null) => {
    // Wound to face up and outward whichever way round the corners come.
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const flip = uz * vx - ux * vz < 0;
    const add = (p, q, s) => (flip ? builder.tri('surface:roof', p, s, q, uv(p), uv(s), uv(q), color) : builder.tri('surface:roof', p, q, s, uv(p), uv(q), uv(s), color));
    add(a, b, c);
    if (d) add(a, c, d);
  };
  face(c1, c2, r2, r1); // the +p side
  face(c4, c3, r2, r1); // the -p side
  face(c1, c4, r1); // the +a end
  face(c2, c3, r2); // the -a end
}
