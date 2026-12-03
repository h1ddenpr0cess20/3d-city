import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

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

/**
 * Where the edits made by hand in dev mode (src/devmode.js) are kept under `npm run dev`: public/data/edits.json, the
 * file the city reads them from when it is built (so they can be committed).
 */
const EDITS = fileURLToPath(new URL('./public/data/edits.json', import.meta.url));

function editStore() {
  return {
    name: 'edit-store',
    configureServer(server) {
      server.middlewares.use('/__edits', (req, res) => {
        res.setHeader('content-type', 'application/json');
        if (req.method === 'POST') {
          let body = '';
          req.on('data', (c) => { body += c; });
          req.on('end', () => {
            try {
              const edits = JSON.parse(body);
              if (!Array.isArray(edits)) throw new Error('not a list');
              writeFileSync(EDITS, `${JSON.stringify(edits, null, 1)}\n`);
              res.end('{"ok":true}');
            } catch (err) {
              res.statusCode = 400;
              res.end(JSON.stringify({ error: String(err.message) }));
            }
          });
          return;
        }
        res.end(existsSync(EDITS) ? readFileSync(EDITS, 'utf8') : '[]');
      });
    },
  };
}

export default {
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 4000 },
  plugins: [flagStore(), editStore()],
};
