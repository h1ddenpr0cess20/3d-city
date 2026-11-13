import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { submissions, toDisk } from './server/submissions.js';
import { defaultReviewer } from './server/review.js';

/** Where the flags made while rolling round (src/flags.js) are kept under `npm run dev`: flags.json at the root. */
const FLAGS = fileURLToPath(new URL('./flags.json', import.meta.url));

function flagStore() {
  return {
    name: 'flag-store',
    configureServer(server) {
      server.middlewares.use('/__flags', (req, res) => {
        res.setHeader('content-type', 'application/json');
        if (req.method === 'POST') {
          let body = '';
          req.on('data', (c) => { body += c; });
          req.on('end', () => {
            try {
              writeFileSync(FLAGS, `${JSON.stringify(JSON.parse(body), null, 1)}\n`);
              res.end('{"ok":true}');
            } catch (err) {
              res.statusCode = 400;
              res.end(JSON.stringify({ error: String(err.message) }));
            }
          });
          return;
        }
        res.end(existsSync(FLAGS) ? readFileSync(FLAGS, 'utf8') : '[]');
      });
    },
  };
}

/** Visitors' building photos (src/photos.js) are kept under submissions/ while the dev server runs; `npm run brief` gathers them. */
function photoStore() {
  const keep = submissions(toDisk(fileURLToPath(new URL('./submissions', import.meta.url))), undefined, defaultReviewer());
  return { name: 'photo-store', configureServer(server) { server.middlewares.use('/__submit', keep); } };
}

export default {
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 4000 },
  plugins: [flagStore(), photoStore()],
};
