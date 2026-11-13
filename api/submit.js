/**
 * The submissions endpoint on Vercel: keeps each visitor's photo in a PRIVATE Vercel Blob store, under
 * submissions/<id>/ (photo.jpg, view.jpg, meta.json). The store's BLOB_READ_WRITE_TOKEN is added to the project when
 * the store is connected to it. `npm run pull` brings them to submissions/ here, for `npm run brief`.
 *
 * The limits are counted in the same store (a function instance does not remember between requests): an empty marker
 * under limits/<visitor>/ per photo, and one under days/<date>/ for the whole site.
 */
import { list, put } from '@vercel/blob';
import { PER_DAY, PER_HOUR, submissions } from '../server/submissions.js';
import { defaultReviewer } from '../server/review.js';

const TYPES = { 'photo.jpg': 'image/jpeg', 'view.jpg': 'image/jpeg', 'meta.json': 'application/json' };
const today = () => new Date().toISOString().slice(0, 10);

const limits = {
  async recent(who) {
    const { blobs } = await list({ prefix: `limits/${who}/`, limit: PER_HOUR + 1 });
    return blobs.filter((b) => Date.now() - new Date(b.uploadedAt).getTime() < 3600e3).length;
  },
  async today() { return (await list({ prefix: `days/${today()}/`, limit: PER_DAY + 1 })).blobs.length; },
  async note(who) {
    const mark = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    await Promise.all([
      put(`limits/${who}/${mark}`, '1', { access: 'private', contentType: 'text/plain', addRandomSuffix: false }),
      put(`days/${today()}/${mark}`, '1', { access: 'private', contentType: 'text/plain', addRandomSuffix: false }),
    ]);
  },
};

export default submissions(async (id, files) => {
  await Promise.all(Object.entries(files).map(([name, bytes]) => put(`submissions/${id}/${name}`, bytes, { access: 'private', contentType: TYPES[name], addRandomSuffix: false })));
}, limits, defaultReviewer() ?? (async () => { throw new Error('ANTHROPIC_API_KEY is not set: submissions are refused rather than kept unreviewed'); }));
