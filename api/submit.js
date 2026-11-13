/**
 * The submissions endpoint on Vercel: keeps each visitor's photo in a PRIVATE Vercel Blob store, under
 * submissions/<id>/ (photo.jpg, view.jpg, meta.json). The store's BLOB_READ_WRITE_TOKEN is added to the project when
 * the store is connected to it. `npm run pull` brings them to submissions/ here, for `npm run brief`.
 */
import { put } from '@vercel/blob';
import { submissions } from '../server/submissions.js';

const TYPES = { 'photo.jpg': 'image/jpeg', 'view.jpg': 'image/jpeg', 'meta.json': 'application/json' };

export default submissions(async (id, files) => {
  await Promise.all(Object.entries(files).map(([name, bytes]) => put(`submissions/${id}/${name}`, bytes, { access: 'private', contentType: TYPES[name], addRandomSuffix: false })));
});
