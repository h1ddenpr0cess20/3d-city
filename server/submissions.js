/**
 * Where visitors' building photos land (src/photos.js posts them here). Each submission becomes a folder:
 *
 *     submissions/<id>/photo.jpg   the visitor's photo
 *     submissions/<id>/view.jpg    what the city looked like on their screen when they marked the building
 *     submissions/<id>/meta.json   where it is (metres from the middle of downtown), which building, what to improve
 *
 * `npm run brief` gathers them into submissions/BRIEF.md, for handing to an AI. Used by the dev server
 * (vite.config.js) and by `npm run serve` (server/serve.mjs).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';

export const MAX_BODY = 12 * 1024 * 1024;
const PER_HOUR = 12; // per visitor address
const JPEG = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/;

const text = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max) : '');
const numbers = (v, n) => (Array.isArray(v) && v.length === n && v.every((x) => Number.isFinite(x)) ? v.map((x) => Math.round(x * 10) / 10) : null);

/** The submission as it is kept, or throws a message fit to show the visitor. Nothing from the visitor is trusted as a path or a type. */
export function clean(body) {
  const photo = JPEG.exec(body?.photo ?? '');
  if (!photo) throw new Error('The photo must be a JPEG.');
  const photoBytes = Buffer.from(photo[1], 'base64');
  if (photoBytes.length < 1000 || photoBytes[0] !== 0xff || photoBytes[1] !== 0xd8) throw new Error('That does not look like a photo.');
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

/** A request handler (Node's `(req, res)`) that keeps what is posted to it under `dir`. */
export function submissions(dir) {
  const seen = new Map(); // address -> times of its recent submissions
  const reply = (res, status, body) => { res.statusCode = status; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body)); };
  return (req, res) => {
    if (req.method !== 'POST') return reply(res, 405, { error: 'POST a submission here.' });
    const who = String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim();
    const now = Date.now(), recent = (seen.get(who) ?? []).filter((t) => now - t < 3600e3);
    if (recent.length >= PER_HOUR) return reply(res, 429, { error: 'That is a lot of photos. Please try again in a while.' });
    const chunks = [];
    let size = 0, over = false;
    req.on('data', (c) => { size += c.length; if (size > MAX_BODY) { over = true; chunks.length = 0; } else if (!over) chunks.push(c); });
    req.on('end', () => {
      if (over) return reply(res, 413, { error: 'That photo is too large.' });
      try {
        const { photoBytes, viewBytes, meta } = clean(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        const id = `${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}-${randomBytes(3).toString('hex')}`;
        const folder = join(dir, id);
        mkdirSync(folder, { recursive: true });
        writeFileSync(join(folder, 'photo.jpg'), photoBytes);
        if (viewBytes) writeFileSync(join(folder, 'view.jpg'), viewBytes);
        writeFileSync(join(folder, 'meta.json'), `${JSON.stringify({ id, at: new Date().toISOString(), ...meta }, null, 1)}\n`);
        seen.set(who, [...recent, now]);
        reply(res, 200, { ok: true, id });
      } catch (err) {
        reply(res, 400, { error: err instanceof SyntaxError ? 'That was not a submission.' : String(err.message) });
      }
    });
    req.on('error', () => reply(res, 400, { error: 'The upload was cut off.' }));
  };
}
