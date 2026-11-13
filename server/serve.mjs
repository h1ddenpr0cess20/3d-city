/**
 * The built city (dist/) and the submissions endpoint on one port, for putting the game on the web:
 *
 *     npm run build && npm run serve        # http://localhost:8080, PORT=… to change it
 *
 * Submissions are kept in submissions/ (or SUBMISSIONS_DIR); `npm run brief` gathers them for an AI.
 * Put it behind your usual HTTPS proxy; the endpoint is `POST /__submit`.
 */
import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { submissions, toDisk, memoryLimits } from './submissions.js';
import { defaultReviewer } from './review.js';

const root = resolve(fileURLToPath(new URL('../dist', import.meta.url)));
const keep = submissions(toDisk(resolve(process.env.SUBMISSIONS_DIR ?? fileURLToPath(new URL('../submissions', import.meta.url)))), memoryLimits(), defaultReviewer());
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.ktx2': 'image/ktx2', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg' };

createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path === '/__submit') return keep(req, res);
  let file = normalize(join(root, path));
  if (!file.startsWith(root)) { res.statusCode = 403; return res.end(); }
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
  if (!existsSync(file)) { res.statusCode = 404; return res.end('Not found'); }
  res.setHeader('content-type', TYPES[extname(file)] ?? 'application/octet-stream');
  createReadStream(file).pipe(res);
}).listen(Number(process.env.PORT ?? 8080), () => console.log(`http://localhost:${process.env.PORT ?? 8080}`));
