import { areaOf, boundingRectangle, inside, open, triangulate, unit } from './geometry.js';
import { linear } from './builder.js';
import { LOOKS } from './looks.js';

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
  curtain: { storey: 3.6, ratio: 1, tints: ['#ffffff', '#f0f6ff', '#e6f0f8', '#f6faff', '#e0ecf6'] },
  precast: { storey: 3.6, ratio: 1, tints: ['#ffffff', '#f4ecde', '#ece4d4', '#f8f0e0', '#efe8dc'] },
  terracotta: { storey: 3.6, ratio: 1, tints: ['#ffffff', '#f4e8e0', '#e8d8cc'] },
  sandstone: { storey: 3.6, ratio: 1, tints: ['#ffffff', '#f0e4dc', '#e0d0c4', '#d4c8bc'] },
  garage: { storey: 3.0, ratio: 1.0, tints: ['#d0ccc0', '#c0bcb2', '#d8d4c8'] },
  shop: { storey: 4.4, ratio: 2.4, tints: ['#ffffff', '#f0e6d8', '#e0e8ee', '#f2dcd0', '#e4ecdc'] },
};
const PLAIN = {
  stucco: { tile: 3, tints: ['#e6dcc8', '#d8cdb8', '#efe6d4', '#cfc6b4'] },
  block: { tile: 3, tints: ['#c4c0b8', '#b4b0a8', '#d0ccc4'] },
  corrugated: { tile: 3, tints: ['#c8ccd0', '#b0b8c0', '#d4d4cc'] },
  clapboard: { tile: 3, tints: ['#e8e0d0', '#d8d8c8', '#c8d0d8'] },
};
const FLAT_ROOFS = [['ground:membrane-white', 3, 0.34], ['ground:membrane-grey', 3, 0.22], ['ground:gravel-roof', 2, 0.44]];
const SHINGLES = ['ground:shingles-charcoal', 'ground:shingles-brown'];
/** The mean colour of each roof texture, to tint it toward the photograph's colour of the real roof. */
const ROOF_REF = {
  'ground:membrane-white': [205, 205, 200], 'ground:membrane-grey': [150, 152, 154], 'ground:gravel-roof': [125, 122, 118],
  'ground:shingles-charcoal': [60, 60, 64], 'ground:shingles-brown': [96, 68, 52], 'ground:turf': [60, 88, 36],
};
const clampTint = (v) => Math.max(0.55, Math.min(1.3, v));
/** A roof's tint toward the colour the aerial photograph shows (hazy and bright, so eased halfway). */
const tintToward = (material, rgb) => ROOF_REF[material].map((ref, i) => clampTint(1 + (rgb[i] / ref - 1) * 0.6));

const HOMEY = new Set(['house', 'detached', 'semidetached_house', 'residential', 'cabin', 'bungalow', 'terrace', 'farm', 'static_caravan']);
const OFFICEY = new Set(['office', 'commercial', 'hotel', 'civic', 'government', 'hospital', 'university', 'college', 'public', 'education', 'service', 'transportation', 'medical']);
const DECKS = new Set(['parking', 'garage', 'garages', 'carport']);

/** The height of a building, in metres, from what is known about it. */
export function heightOf(b) {
  // What the lidar measured, where it saw enough of the roof.
  if (b.measured && b.measured.cover >= 0.25 && b.measured.height >= 2.5) return b.measured.height;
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
  const r = unit(`${b.id ?? b.name ?? area}style`);
  if (h >= 38) return { wall: r < 0.6 ? 'curtain' : 'precast', roof: 'flat' };
  if (HOMEY.has(cls) && h <= 11 && area < 330) return { wall: 'house', roof: 'hip' };
  if (HOMEY.has(cls) && h <= 11) return { wall: 'brick', roof: 'flat' };
  if (OFFICEY.has(cls) && h >= 13) return { wall: r < 0.4 ? 'precast' : r < 0.65 ? 'curtain' : r < 0.75 ? 'terracotta' : 'office', roof: 'flat' };
  if ((cls === 'retail' || cls === 'commercial' || cls === 'service') && h >= 5.5) return { base: 'shop', wall: h >= 9 ? 'brick' : null, roof: 'flat' };
  if (cls === 'industrial' || cls === 'warehouse' || cls === 'factory') return { plain: 'corrugated', roof: 'flat' };
  if (cls === 'garage' || cls === 'garages' || cls === 'shed' || cls === 'outbuilding' || cls === 'roof' || h < 4.6) return { plain: area > 200 ? 'block' : 'stucco', roof: area < 140 ? 'hip' : 'flat' };
  if (!cls && h <= 10.5 && area < 260 && area > 45) return { wall: 'house', roof: 'hip' };
  if (h >= 15 && area > 500) return { wall: r < 0.45 ? 'precast' : r < 0.6 ? 'curtain' : 'office', roof: 'flat' };
  if (h >= 10 && area < 1300 && r < 0.18) return { wall: 'sandstone', roof: 'flat' };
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
  let style = styleOf(b, h, area);
  // The important buildings look as their photographs say.
  const look = LOOKS[b.name];
  if (look) style = { ...style, wall: look.wall, base: undefined, plain: undefined, tint: look.tint };

  // Measured from the air, a roof's height is to its top: the walls stop where a hip roof begins.
  let hipRect = null, top = bottom + h;
  if (style.roof === 'hip') {
    const rect = boundingRectangle(b.rings[0]);
    if (rect && rect.d >= 3 && area / rect.area > 0.8 && b.rings.length === 1) {
      hipRect = rect;
      if (b.measured) top = bottom + Math.max(2.4, h - (rect.d / 2 + 0.35) * 0.62);
    }
  }

  // A tower on a podium, a stepped roof: the lidar's levels, each its own piece, from the level below to its own.
  const parts = b.measured?.parts;
  if (parts) {
    for (const [from, to, pieces] of parts) {
      for (const piece of pieces) raise(builder, piece, { bottom: bottom + from, top: bottom + to, base: from === 0, style, seed: `${seed}${from}`, h: to - from, roofColor: b.roofColor });
    }
    return;
  }
  raise(builder, b.rings, { bottom, top, base: true, style, seed, h: top - bottom, hipRect, roofColor: b.roofColor });
}

/**
 * The walls of one solid (a footprint, its holes, and the height it stands between) and its roof.
 * `base`: whether it reaches the ground, so a shop front goes on it.
 */
function raise(builder, polygon, { bottom, top, base, style, seed, h, hipRect = null, roofColor = null }) {
  const area = areaOf(polygon[0]);
  // Every ring run so that a wall's outward side is (-dz, dx): tested on its longest edge, which is not fooled by a sliver.
  const rings = polygon.map((r) => {
    const pts = open(r);
    let best = 0, longest = 0;
    for (let i = 0; i < pts.length; i++) {
      const l = Math.hypot(pts[(i + 1) % pts.length][0] - pts[i][0], pts[(i + 1) % pts.length][1] - pts[i][1]);
      if (l > longest) { longest = l; best = i; }
    }
    const p = pts[best], q = pts[(best + 1) % pts.length];
    const dx = q[0] - p[0], dz = q[1] - p[1], l = longest || 1;
    return inside(polygon, (p[0] + q[0]) / 2 - (dz / l) * 0.05, (p[1] + q[1]) / 2 + (dx / l) * 0.05) ? pts.slice().reverse() : pts;
  });

  const wallBands = [];
  if (style.base === 'shop' && base) {
    const shop = FACADE.shop;
    const ground = Math.min(shop.storey, h);
    wallBands.push({ kind: 'shop', from: bottom, to: bottom + ground, tint: pick(shop.tints, seed + 's') });
    if (style.wall && h - ground > 2) wallBands.push({ kind: style.wall, from: bottom + ground, to: top, tint: style.tint ? linear(style.tint) : pick(FACADE[style.wall].tints, seed) });
    else if (h - ground > 2) wallBands.push({ kind: 'stucco', plain: true, from: bottom + ground, to: top, tint: pick(PLAIN.stucco.tints, seed) });
  } else if (style.wall) wallBands.push({ kind: style.wall, from: bottom, to: top, tint: style.tint ? linear(style.tint) : pick(FACADE[style.wall].tints, seed) });
  else if (style.base === 'shop') wallBands.push({ kind: 'stucco', plain: true, from: bottom, to: top, tint: pick(PLAIN.stucco.tints, seed) });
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
      if (top - bottom > 2.5) { builder.collide([A[0], bottom, A[1]], [B[0], bottom, B[1]], [B[0], top, B[1]]); builder.collide([A[0], bottom, A[1]], [B[0], top, B[1]], [A[0], top, A[1]]); }
    }
  }

  // The roof.
  if (hipRect) hip(builder, hipRect, top, `roof${seed}`, seed, roofColor);
  else flat(builder, polygon, top, seed, roofColor);
}

function flat(builder, rings, y, seed, photo = null) {
  const t = triangulate(rings);
  let material, tile, color;
  if (photo) {
    // What the photograph shows: a bright roof is white membrane, a mid grey one grey membrane or gravel, a dark one gravel, a green one planted.
    const [r, g, b, green] = photo;
    const lum = (r + g + b) / 3;
    material = green > 0.085 ? 'ground:turf' : lum >= 168 ? 'ground:membrane-white' : lum >= 138 && unit(`${seed}m`) < 0.55 ? 'ground:membrane-grey' : 'ground:gravel-roof';
    tile = material === 'ground:turf' ? 1.5 : material === 'ground:gravel-roof' ? 2 : 3;
    color = tintToward(material, [r, g, b]);
  } else {
    // Each roof is its own kind: white or grey membrane, or gravel over tar.
    let pick = unit(seed + 'roof') * FLAT_ROOFS.reduce((a, r) => a + r[2], 0), kind = FLAT_ROOFS[0];
    for (const r of FLAT_ROOFS) { pick -= r[2]; if (pick <= 0) { kind = r; break; } }
    [material, tile] = kind;
    const v = 0.92 + unit(seed + 'tone') * 0.14;
    color = [v, v, v];
  }
  const at = (i) => [t.points[i * 2], y, t.points[i * 2 + 1]];
  for (let k = 0; k < t.index.length; k += 3) {
    const a = at(t.index[k]), b = at(t.index[k + 1]), c = at(t.index[k + 2]);
    const uv = (p) => [p[0] / tile, p[2] / tile];
    builder.tri(material, a, b, c, uv(a), uv(b), uv(c), color, [0, 1, 0]);
  }
}

/** A hip roof over a rectangle: four planes meeting in a ridge along the long side. */
function hip(builder, r, y, key, seed, photo = null) {
  const over = 0.35;
  const hw = r.w / 2 + over, hd = r.d / 2 + over;
  const ridge = Math.max(0, (r.w - r.d) / 2);
  const rise = hd * 0.62;
  const px = -r.az, pz = r.ax;
  const P = (s, t, up = 0) => [r.x + r.ax * s + px * t, y + up, r.z + r.az * s + pz * t];
  const c1 = P(hw, hd), c2 = P(-hw, hd), c3 = P(-hw, -hd), c4 = P(hw, -hd);
  const r1 = P(ridge, 0, rise), r2 = P(-ridge, 0, rise);
  let material = SHINGLES[Math.floor(unit(seed + 'sh') * SHINGLES.length) % SHINGLES.length];
  if (photo) material = photo[0] - photo[2] > 14 ? SHINGLES[1] : SHINGLES[0];
  const v = 0.9 + unit(seed + 'hc') * 0.2;
  const color = photo ? tintToward(material, photo).map((c) => c * v) : [v, v, v];
  const tile = 1.6;
  // Shingles run along the eave and up the slope: each face takes its own two directions.
  const face = (a, b, c, d = null) => {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const l = Math.hypot(...n) || 1;
    n = n.map((q) => q / l);
    const flip = n[1] < 0;
    if (flip) n = n.map((q) => -q);
    // Along the eave is level and across the way the face leans; up the slope is in the face, perpendicular to that.
    const eh = Math.hypot(n[0], n[2]) || 1;
    const e = [-n[2] / eh, 0, n[0] / eh];
    let up = [n[1] * e[2] - n[2] * e[1], n[2] * e[0] - n[0] * e[2], n[0] * e[1] - n[1] * e[0]];
    if (up[1] < 0) up = up.map((q) => -q);
    const uv = (p) => {
      const dx = p[0] - a[0], dy = p[1] - a[1], dz = p[2] - a[2];
      return [(dx * e[0] + dz * e[2]) / tile, (dx * up[0] + dy * up[1] + dz * up[2]) / tile];
    };
    const add = (p, q, s2) => (flip ? builder.tri(material, p, s2, q, uv(p), uv(s2), uv(q), color) : builder.tri(material, p, q, s2, uv(p), uv(q), uv(s2), color));
    add(a, b, c);
    if (d) add(a, c, d);
  };
  face(c1, c2, r2, r1); // the +p side
  face(c4, c3, r2, r1); // the -p side
  face(c1, c4, r1); // the +a end
  face(c2, c3, r2); // the -a end
}
