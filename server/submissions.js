/**
 * Where visitors' building photos land (src/photos.js posts them here). Each submission becomes a folder (on disk, or
 * the same paths in a private Vercel Blob store, api/submit.js):
 *
 *     submissions/<id>/photo.jpg   the visitor's photo
 *     submissions/<id>/view.jpg    what the city looked like on their screen when they marked the building
 *     submissions/<id>/meta.json   where it is (metres from the middle of downtown), which building, what to improve
 *
 * `npm run brief` gathers them into submissions/BRIEF.md, for handing to an AI. Used by the dev server
 * (vite.config.js) and by `npm run serve` (server/serve.mjs); on Vercel, `npm run pull` fetches them first.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { join } from 'node:path';

export const MAX_BODY = 12 * 1024 * 1024;
export const PER_HOUR = 5; // per visitor address
export const PER_DAY = 300; // for the whole site
const MIN_FILL_MS = 4000; // a person needs longer than this to choose a photo and tick the box
const JPEG = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/;

const text = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max) : '');
const numbers = (v, n) => (Array.isArray(v) && v.length === n && v.every((x) => Number.isFinite(x)) ? v.map((x) => Math.round(x * 10) / 10) : null);

/** The pixel size [width, height] of a JPEG from its start-of-frame marker, or null if it is not a whole JPEG. */
export function jpegSize(b) {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8 || b[b.length - 2] !== 0xff || b[b.length - 1] !== 0xd9) return null;
  for (let i = 2; i + 9 < b.length;) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1];
    if (m === 0xff) { i++; continue; }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
    if (m === 0xda) return null; // the picture's data starts and no frame was declared
    i += 2 + b.readUInt16BE(i + 2);
  }
  return null;
}

/** The submission as it is kept, or throws a message fit to show the visitor. Nothing from the visitor is trusted as a path or a type. */
export function clean(body) {
  const photo = JPEG.exec(body?.photo ?? '');
  if (!photo) throw new Error('The photo must be a JPEG.');
  const photoBytes = Buffer.from(photo[1], 'base64');
  const size = jpegSize(photoBytes);
  if (!size || size[0] < 200 || size[1] < 200) throw new Error('That does not look like a photo.');
  const view = JPEG.exec(body?.view ?? '');
  const point = numbers(body?.point, 3);
  if (!point) throw new Error('Mark a building first.');
  if (body?.rights !== true) throw new Error('Please confirm the photo is yours to share.');
  const b = body.building && typeof body.building === 'object' ? body.building : null;
  return {
    photoBytes,
    viewBytes: view ? Buffer.from(view[1], 'base64') : null,
    meta: {
      point,
      building: b ? { id: text(b.id, 64), name: text(b.name, 120), height: Number.isFinite(b.height) ? Math.round(b.height * 10) / 10 : null, floors: Number.isFinite(b.floors) ? b.floors : null } : null,
      street: text(body.street, 120),
      area: text(body.area, 120),
      camera: body.camera && typeof body.camera === 'object' ? { yaw: +body.camera.yaw || 0, pitch: +body.camera.pitch || 0, zoom: +body.camera.zoom || 0 } : null,
      improve: Array.isArray(body.improve) ? body.improve.map((s) => text(s, 40)).filter(Boolean).slice(0, 12) : [],
      note: text(body.note, 1500),
      credit: text(body.credit, 80),
      rights: 'The submitter confirmed they took the photo and agreed it may be used to improve the city.',
    },
  };
}

/** Keeps a submission's files in a folder under `dir`: `put(id, { 'photo.jpg': Buffer, ... })`. */
export function toDisk(dir) {
  return async (id, files) => {
    const folder = join(dir, id);
    mkdirSync(folder, { recursive: true });
    for (const [name, bytes] of Object.entries(files)) writeFileSync(join(folder, name), bytes);
  };
}

/** Counts in memory (one server): the dev server, `npm run serve`. api/submit.js counts in the Blob store instead. */
export function memoryLimits() {
  const seen = new Map(), day = { d: '', n: 0 };
  const today = () => new Date().toISOString().slice(0, 10);
  return {
    async recent(who) { return (seen.get(who) ?? []).filter((t) => Date.now() - t < 3600e3).length; },
    async today() { if (day.d !== today()) { day.d = today(); day.n = 0; } return day.n; },
    async note(who) { seen.set(who, [...(seen.get(who) ?? []).filter((t) => Date.now() - t < 3600e3), Date.now()]); await this.today(); day.n++; },
  };
}

/** Asks Cloudflare Turnstile (if TURNSTILE_SECRET_KEY is set) whether the visitor passed its check. */
async function human(token, who) {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return true;
  if (typeof token !== 'string' || !token) return false;
  try {
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: new URLSearchParams({ secret, response: token, remoteip: who }) });
    return (await r.json()).success === true;
  } catch { return false; }
}

/**
 * A request handler (Node's `(req, res)`) that hands what is posted to `put` (see `toDisk`; api/submit.js keeps them in
 * a private Vercel Blob store). Works with a body still to be read, or one the host has already parsed (Vercel does).
 *
 * Against spam: a per-visitor and a whole-site limit (`limits`, see `memoryLimits`), a hidden field only a bot fills and a
 * minimum time at the form (both answered with a fake thank-you, so a bot does not learn), a real JPEG of a real size,
 * and Cloudflare Turnstile when TURNSTILE_SECRET_KEY is set (and VITE_TURNSTILE_SITE_KEY at build time). Last, `review`
 * (server/review.js: Claude looks at the photo and the words) can turn it away; with none, nothing is reviewed.
 */
export function submissions(put, limits = memoryLimits(), review = null) {
  const reply = (res, status, body) => { res.statusCode = status; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body)); };
  const read = (req) => new Promise((resolve, reject) => {
    if (req.body !== undefined && req.body !== null) {
      const b = req.body;
      return resolve(Buffer.isBuffer(b) ? b : Buffer.from(typeof b === 'string' ? b : JSON.stringify(b)));
    }
    const chunks = [];
    let size = 0;
    req.on('data', (c) => { size += c.length; if (size > MAX_BODY) reject(Object.assign(new Error('That photo is too large.'), { status: 413 })); else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', () => reject(Object.assign(new Error('The upload was cut off.'), { status: 400 })));
  });
  return async (req, res) => {
    if (req.method !== 'POST') return reply(res, 405, { error: 'POST a submission here.' });
    const ip = String(req.headers['x-forwarded-for'] ?? req.socket?.remoteAddress ?? '').split(',')[0].trim();
    // Kept as a salted hash: enough to count a visitor, not to find them.
    const who = createHash('sha256').update(`${process.env.SPAM_SALT ?? 'city'}:${ip}`).digest('hex').slice(0, 16);
    try {
      if (await limits.recent(who) >= PER_HOUR) return reply(res, 429, { error: 'That is a lot of photos. Please try again in a while.' });
      if (await limits.today() >= PER_DAY) return reply(res, 429, { error: 'The city has had plenty of photos today. Please try again tomorrow.' });
    } catch (err) { console.error('limits unavailable:', err); }
    let raw;
    try { raw = await read(req); } catch (err) { return reply(res, err.status ?? 400, { error: err.message }); }
    if (raw.length > MAX_BODY) return reply(res, 413, { error: 'That photo is too large.' });
    let body;
    try { body = JSON.parse(raw.toString('utf8')); } catch { return reply(res, 400, { error: 'That was not a submission.' }); }
    // A bot fills every field, and is quick: thank it and keep nothing.
    if ((typeof body?.website === 'string' && body.website) || !(body?.took >= MIN_FILL_MS)) return reply(res, 200, { ok: true });
    if (!(await human(body.captcha, ip))) return reply(res, 400, { error: 'Please complete the check and try again.' });
    let made;
    try { made = clean(body); } catch (err) { return reply(res, 400, { error: String(err.message) }); }
    // Every submission that gets this far is counted, kept or not: reviewing costs money.
    try { await limits.note(who); } catch (err) { console.error('limits not noted:', err); }
    let verdict = null;
    if (review) {
      try { verdict = await review(made); } catch (err) {
        console.error('review failed:', err);
        return reply(res, 503, { error: 'The city could not check that photo just now. Please try again later.' });
      }
      if (!verdict.allow) {
        console.warn(`submission turned away (${verdict.category}): ${verdict.reason}`);
        return reply(res, 422, { error: 'Sorry, that photo cannot be used. Please send a clear photo of the outside of a building, with a note about how it looks.' });
      }
      made.meta.review = { category: verdict.category, reason: verdict.reason };
    }
    const id = `${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}-${randomBytes(3).toString('hex')}`;
    try {
      await put(id, {
        'photo.jpg': made.photoBytes,
        ...(made.viewBytes ? { 'view.jpg': made.viewBytes } : {}),
        'meta.json': Buffer.from(`${JSON.stringify({ id, at: new Date().toISOString(), ...made.meta }, null, 1)}\n`),
      });
    } catch (err) {
      console.error('submission not kept:', err);
      return reply(res, 500, { error: 'The city could not keep it just now. Please try again later.' });
    }
    reply(res, 200, { ok: true, id });
  };
}
