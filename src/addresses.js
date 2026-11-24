/**
 * Street addresses to places on the map: the index scripts/addresses.py writes (public/data/addresses.json: every
 * address of Kent and Ottawa counties inside the map, each at the middle of its lot), searched as it is typed.
 *
 *     const index = buildIndex(await (await fetch('data/addresses.json')).json());
 *     search(index, '300 ottawa ave nw, grand rapids')  // [{ label, x, z, kind: 'exact' | 'near' | 'street' }, ...]
 *
 * It takes "11 Monroe Ave NW", "11 monroe", "1200 East Beltline, Grand Rapids MI 49525" and a street alone
 * ("Wealthy Street"), the words the way a person writes them: avenue or ave, north or n, with or without the city.
 * A number the street does not have is put between its neighbors (`near`); a street alone is its middle (`street`).
 */

const SUFFIX = {
  AVENUE: 'AVE', AV: 'AVE', STREET: 'ST', STR: 'ST', ROAD: 'RD', DRIVE: 'DR', DRV: 'DR', BOULEVARD: 'BLVD', BOULVARD: 'BLVD',
  COURT: 'CT', LANE: 'LN', PLACE: 'PL', CIRCLE: 'CIR', TERRACE: 'TER', HIGHWAY: 'HWY', PARKWAY: 'PKWY', TRAIL: 'TRL',
  SQUARE: 'SQ', PLAZA: 'PLZ', WAY: 'WAY', EXPRESSWAY: 'EXPY', FREEWAY: 'FWY', CROSSING: 'XING', HEIGHTS: 'HTS',
  CENTER: 'CTR', CENTER: 'CTR', MOUNT: 'MT', MOUNTAIN: 'MTN', POINT: 'PT', RIDGE: 'RDG', VALLEY: 'VLY', VIEW: 'VW',
};
const DIRECTION = {
  NORTH: 'N', SOUTH: 'S', EAST: 'E', WEST: 'W', NORTHEAST: 'NE', NORTHWEST: 'NW', SOUTHEAST: 'SE', SOUTHWEST: 'SW',
  N: 'N', S: 'S', E: 'E', W: 'W', NE: 'NE', NW: 'NW', SE: 'SE', SW: 'SW',
};
const DIRS = new Set(['N', 'S', 'E', 'W', 'NE', 'NW', 'SE', 'SW']);
const SUFFIXES = new Set(Object.values(SUFFIX));
const STATES = new Set(['MI', 'MICHIGAN']);

const words = (s) => String(s ?? '').toUpperCase().replace(/[.']/g, '').replace(/[^A-Z0-9#\- ]+/g, ' ').split(/[\s]+/).filter(Boolean);
const ordinal = (w) => w.replace(/^(\d+)(ST|ND|RD|TH)$/, '$1$2');

/**
 * The street's name as words: `base` (what is left once its direction and its kind of street are taken off), the
 * `suffix` and `dir` taken off, if any.
 */
export function streetParts(text) {
  let t = words(text).map(ordinal);
  let dir = null, suffix = null;
  // A direction after the name (Monroe Ave NW), or before it (West Fulton, North Division): the last one is the usual place.
  const dirAt = (w) => DIRECTION[w];
  if (t.length > 1 && dirAt(t[t.length - 1])) dir = dirAt(t.pop());
  if (t.length > 1 && SUFFIX[t[t.length - 1]] !== undefined) suffix = SUFFIX[t.pop()];
  else if (t.length > 1 && SUFFIXES.has(t[t.length - 1])) suffix = t.pop();
  if (!dir && t.length > 1 && dirAt(t[0]) && t.length > 1) { dir = dirAt(t.shift()); }
  return { base: t.join(' '), suffix, dir };
}

/** Reads "123 main st nw, grand rapids mi 49503" as { number, street, city }. */
export function parseQuery(query) {
  const [head, ...rest] = String(query ?? '').split(',');
  let t = words(head);
  let number = null;
  if (t.length && /^\d+[A-Z]?$/.test(t[0])) { number = parseInt(t[0], 10); t = t.slice(1); }
  // "Wealthy St Grand Rapids" with no comma: the city is not told from the street, so it is tried as a street first.
  const city = rest.length ? words(rest.join(' ')).filter((w) => !STATES.has(w) && !/^\d{5}(-\d{4})?$/.test(w)).join(' ') : '';
  return { number, text: t.join(' '), street: streetParts(t.join(' ')), city };
}

/** The index: each street with its parts, and the streets by their base name. */
export function buildIndex(data) {
  const streets = data.streets.map(([name, city, nums, xs, zs]) => ({ name, city, nums, xs, zs, ...streetParts(name) }));
  const byBase = new Map();
  for (const s of streets) {
    if (!byBase.has(s.base)) byBase.set(s.base, []);
    byBase.get(s.base).push(s);
  }
  const names = [...byBase.keys()].sort();
  return { streets, byBase, names };
}

const title = (s) => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(/\b(Ne|Nw|Se|Sw)\b/g, (m) => m.toUpperCase());

/** Where on street `s` is `number`: its own lot, or between its neighbors (the nearest of the same side first). */
function place(s, number) {
  const { nums, xs, zs } = s;
  if (!nums.length) return null;
  if (number === null) { const m = nums.length >> 1; return { x: xs[m], z: zs[m], kind: 'street', number: nums[m] }; }
  let lo = 0, hi = nums.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (nums[m] < number) lo = m + 1; else hi = m; }
  if (nums[lo] === number) return { x: xs[lo], z: zs[lo], kind: 'exact', number };
  // The nearest on each side, those of the same parity (the same side of the street) where there are some.
  const pick = (from, step) => {
    let any = null;
    for (let i = from; i >= 0 && i < nums.length; i += step) {
      if (any === null) any = i;
      if ((nums[i] & 1) === (number & 1)) return i;
      if (Math.abs(nums[i] - number) > 200) break;
    }
    return any;
  };
  const a = pick(lo - 1, -1), b = pick(lo, 1);
  if (a !== null && b !== null) {
    const f = (number - nums[a]) / (nums[b] - nums[a] || 1);
    return { x: Math.round(xs[a] + (xs[b] - xs[a]) * f), z: Math.round(zs[a] + (zs[b] - zs[a]) * f), kind: 'near', number };
  }
  const k = a ?? b;
  return { x: xs[k], z: zs[k], kind: 'near', number };
}

/** How well street `s` matches what was asked (higher is better; 0 is no match). */
function score(s, q, city) {
  const b = q.street;
  let r = 0;
  if (s.base === b.base) r = 10;
  else if (!b.suffix && s.base.startsWith(b.base + ' ') && b.base.length >= 3) r = 4; // "Monroe" for "Monroe Center"
  else return 0;
  if (b.suffix && s.suffix && b.suffix === s.suffix) r += 3;
  else if (b.suffix && s.suffix && b.suffix !== s.suffix) r -= 2;
  if (b.dir && s.dir === b.dir) r += 2;
  else if (b.dir && s.dir && s.dir !== b.dir) r -= 3;
  if (city && s.city && (s.city === city || s.city.startsWith(city))) r += 3;
  return r;
}

/**
 * The places an address query could be, best first (at most `limit`): [{ label, x, z, kind }], in meters from the
 * map's middle. Part of a street name (no number, nothing more) gives the streets it begins.
 */
export function search(index, query, limit = 6) {
  const q = parseQuery(query);
  if (!q.text) return [];
  // A street's name with its city tacked on ("Wealthy St Grand Rapids"): the city's words are dropped from the end.
  const tries = [q];
  if (!q.city) {
    const t = q.text.split(' ');
    for (let k = 1; k <= 2 && k < t.length; k++) tries.push({ ...q, street: streetParts(t.slice(0, -k).join(' ')), city: t.slice(-k).join(' ') });
  }
  const out = [];
  for (const attempt of tries) {
    for (const s of index.byBase.get(attempt.street.base) ?? []) out.push([score(s, attempt, attempt.city), s, attempt]);
    // The same streets whose base begins with what was typed.
    if (!out.length || q.number === null) {
      const t = attempt.street.base;
      if (t.length >= 2) {
        let lo = 0, hi = index.names.length;
        while (lo < hi) { const m = (lo + hi) >> 1; if (index.names[m] < t) lo = m + 1; else hi = m; }
        for (let i = lo; i < index.names.length && index.names[i].startsWith(t) && out.length < 400; i++) {
          if (index.names[i] === t) continue;
          for (const s of index.byBase.get(index.names[i])) out.push([Math.max(1, score(s, attempt, attempt.city) || 1) - 0.5, s, attempt]);
        }
      }
    }
    if (out.some((o) => o[0] >= 10)) break;
  }
  out.sort((a, b) => b[0] - a[0] || b[1].nums.length - a[1].nums.length);
  const seen = new Set(), results = [];
  for (const [, s, attempt] of out) {
    const key = s.name + s.city;
    if (seen.has(key)) continue;
    seen.add(key);
    const at = place(s, attempt.number);
    if (!at) continue;
    const where = title(s.city);
    results.push({
      label: `${at.kind === 'street' ? '' : `${at.number} `}${title(s.name)}${where ? `, ${where}` : ''}`,
      x: at.x, z: at.z, kind: at.kind,
    });
    if (results.length >= limit) break;
  }
  return results;
}

/** Loads and indexes the addresses (once). */
let loading = null;
export function loadAddresses(url) {
  loading ??= fetch(url).then((r) => { if (!r.ok) throw new Error(`addresses: ${r.status}`); return r.json(); }).then(buildIndex);
  return loading;
}
