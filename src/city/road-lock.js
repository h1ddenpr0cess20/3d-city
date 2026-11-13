/**
 * Road-following assist for the free-rolling marble. The spatial index means a frame only examines
 * road segments within reach of the marble, rather than scanning the whole city.
 */

const CELL = 80;
const DEFAULT_WIDTH = {
  motorway: 11, motorway_link: 9, trunk: 10, trunk_link: 8,
  primary: 10, primary_link: 8, secondary: 9, secondary_link: 7,
  tertiary: 8, tertiary_link: 6, residential: 7, living_street: 5.5,
  unclassified: 7, service: 4.5, track: 3, unknown: 6,
};
const DRIVABLE = new Set(Object.keys(DEFAULT_WIDTH));
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

/** The road classes that can be driven on. Walkways and cycle-only paths are excluded. */
export function roadLockRoads(roads = []) {
  return roads.filter((road) => road?.subtype === 'road' && DRIVABLE.has(road.class)
    && !road.ctx && Array.isArray(road.line) && road.line.length > 1);
}

function roadWidth(road) {
  const value = Array.isArray(road.width) ? road.width[0]?.value : road.width;
  const width = Number(value);
  return Number.isFinite(width) && width > 0 ? width : DEFAULT_WIDTH[road.class] ?? 6;
}

/**
 * An updatable spatial index of road centerlines. Sources can be added and removed as streamed city tiles load.
 * `radius` and all coordinates are in metres.
 */
export function createRoadLock({ radius = 1.44, maxDistance = 22, spring = 7, damping = 2.4, maxAcceleration = 18 } = {}) {
  if (![radius, maxDistance, spring, damping, maxAcceleration].every(Number.isFinite)
    || radius < 0 || maxDistance <= 0 || spring < 0 || damping < 0 || maxAcceleration <= 0) {
    throw new RangeError('Invalid road-lock configuration');
  }

  const cells = new Map();
  const sources = new Map();
  const keyOf = (x, z) => `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;

  function remove(source) {
    const occupied = sources.get(source);
    if (!occupied) return false;
    for (const key of occupied.keys()) {
      const list = cells.get(key)?.filter((segment) => segment.source !== source) ?? [];
      if (list.length) cells.set(key, list);
      else cells.delete(key);
    }
    sources.delete(source);
    return true;
  }

  function add(source, roads) {
    if (source === undefined || source === null) throw new TypeError('A road-lock source key is required');
    remove(source);
    const occupied = new Map();
    const margin = maxDistance;

    for (const road of roadLockRoads(roads)) {
      const halfWidth = roadWidth(road) / 2;
      const bridge = Boolean(road.bridge || road.flags?.some((flag) => flag.values?.includes('is_bridge')));
      for (let i = 1; i < road.line.length; i++) {
        const a = road.line[i - 1], b = road.line[i];
        if (!Array.isArray(a) || !Array.isArray(b) || a.length < 2 || b.length < 2
          || ![a[0], a[1], b[0], b[1]].every(Number.isFinite)) continue;
        const dx = b[0] - a[0], dz = b[1] - a[1], len2 = dx * dx + dz * dz;
        if (len2 < 0.25) continue;
        const segment = { ax: a[0], az: a[1], dx, dz, len2, halfWidth, bridge, source };
        const x0 = Math.floor((Math.min(a[0], b[0]) - margin) / CELL);
        const x1 = Math.floor((Math.max(a[0], b[0]) + margin) / CELL);
        const z0 = Math.floor((Math.min(a[1], b[1]) - margin) / CELL);
        const z1 = Math.floor((Math.max(a[1], b[1]) + margin) / CELL);
        for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
          const key = `${x},${z}`;
          if (!occupied.has(key)) occupied.set(key, []);
          occupied.get(key).push(segment);
        }
      }
    }

    for (const [key, segments] of occupied) {
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push(...segments);
    }
    sources.set(source, occupied);
    return occupied.size;
  }

  /**
   * Return a world-space lateral acceleration in m/s², or null when safely within the road.
   * The spring catches outward drift before the marble reaches the usable road edge; damping removes sideways speed.
   * It does not alter forward velocity or snap the marble's position.
   */
  function correction(x, z, vx, vz, y = null, groundY = null) {
    if (![x, z, vx, vz].every(Number.isFinite)) return null;
    const candidates = cells.get(keyOf(x, z));
    if (!candidates?.length) return null;

    const speed = Math.hypot(vx, vz);
    let best = null, bestScore = Infinity;
    for (const segment of candidates) {
      // Bridge centerlines share the same X/Z plane as the ground below them. Only follow one when the marble
      // is actually on its elevated deck, rather than tugging it toward an overpass from underneath.
      if (segment.bridge && (!Number.isFinite(y) || !Number.isFinite(groundY) || y - groundY < 2.5)) continue;
      const t = clamp(((x - segment.ax) * segment.dx + (z - segment.az) * segment.dz) / segment.len2, 0, 1);
      const px = segment.ax + segment.dx * t, pz = segment.az + segment.dz * t;
      const ox = x - px, oz = z - pz, distance2 = ox * ox + oz * oz;
      if (distance2 > maxDistance * maxDistance) continue;
      const length = Math.sqrt(segment.len2);
      const alignment = speed > 0.8 ? Math.abs((vx * segment.dx + vz * segment.dz) / (speed * length)) : 1;
      // At junctions, prefer the nearby road whose direction agrees with the marble's current travel.
      const score = distance2 + (1 - alignment) * 8;
      if (score < bestScore) bestScore = score, best = { ...segment, px, pz, ox, oz, distance2 };
    }
    if (!best) return null;

    const distance = Math.sqrt(best.distance2);
    const length = Math.sqrt(best.len2);
    const tangentX = best.dx / length, tangentZ = best.dz / length;
    let outwardX, outwardZ;
    if (distance < 0.05) {
      // On the centerline, use sideways velocity to determine which edge the marble is heading toward.
      const lateralSpeed = vx * -tangentZ + vz * tangentX;
      if (Math.abs(lateralSpeed) < 0.5) return null;
      const side = Math.sign(lateralSpeed);
      outwardX = -tangentZ * side;
      outwardZ = tangentX * side;
    } else {
      outwardX = best.ox / distance;
      outwardZ = best.oz / distance;
    }
    const outwardSpeed = vx * outwardX + vz * outwardZ;
    const usableHalfWidth = Math.max(0.65, best.halfWidth - radius - 0.35);
    const assistStart = usableHalfWidth * 0.58;
    // Predict a little ahead so fast sideways drift is caught before the marble leaves the pavement.
    const predictedDistance = distance + outwardSpeed * 0.4;
    const error = Math.max(0, predictedDistance - assistStart);
    if (error <= 0.01) return null;

    const inwardAcceleration = clamp(error * spring + outwardSpeed * damping, -maxAcceleration, maxAcceleration);
    if (Math.abs(inwardAcceleration) < 0.05) return null;
    return {
      ax: -outwardX * inwardAcceleration,
      az: -outwardZ * inwardAcceleration,
      distance,
      predictedDistance,
      usableHalfWidth,
      inwardAcceleration,
    };
  }

  return { add, remove, correction };
}
