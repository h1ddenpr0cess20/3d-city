/**
 * Brings the photos visitors sent to the deployed site (kept in the private Vercel Blob store by api/submit.js) down
 * to submissions/, ready for `npm run brief`. Needs the store's token: `vercel env pull .env.local` (or set
 * BLOB_READ_WRITE_TOKEN). Folders already here are left alone.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { get, list } from '@vercel/blob';

const root = fileURLToPath(new URL('..', import.meta.url));
if (!process.env.BLOB_READ_WRITE_TOKEN) {
  for (const f of ['.env.local', '.env']) {
    const m = existsSync(join(root, f)) && /^BLOB_READ_WRITE_TOKEN=["']?([^"'\n]+)/m.exec(readFileSync(join(root, f), 'utf8'));
    if (m) { process.env.BLOB_READ_WRITE_TOKEN = m[1]; break; }
  }
}
if (!process.env.BLOB_READ_WRITE_TOKEN) { console.error('No BLOB_READ_WRITE_TOKEN: run `vercel env pull .env.local` first.'); process.exit(1); }

let cursor, fetched = 0, had = 0;
do {
  const page = await list({ prefix: 'submissions/', cursor, limit: 500 });
  for (const b of page.blobs) {
    const file = join(root, b.pathname);
    if (existsSync(file)) { had++; continue; }
    const got = await get(b.pathname, { access: 'private' });
    if (!got || got.statusCode !== 200) { console.warn(`skipped ${b.pathname}`); continue; }
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, Buffer.from(await new Response(got.stream).arrayBuffer()));
    fetched++;
  }
  cursor = page.hasMore ? page.cursor : undefined;
} while (cursor);
console.log(`Fetched ${fetched} file${fetched === 1 ? '' : 's'} into submissions/ (${had} already here). Now: npm run brief`);
