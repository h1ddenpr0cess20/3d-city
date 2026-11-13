import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { submissions, toDisk } from '../server/submissions.js';

const jpeg = (n = 2000) => `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(n, 7)]).toString('base64')}`;
const good = () => ({ photo: jpeg(), view: jpeg(), point: [10.04, 2, -5], building: { id: 'abc', name: 'Test Tower', height: 40, floors: 9 }, street: 'Monroe Ave', area: 'Downtown', improve: ['Color'], note: 'Red brick', credit: 'Sam', rights: true });

async function withServer(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'subs-'));
  const server = createServer(submissions(toDisk(dir)));
  await new Promise((r) => server.listen(0, r));
  try { await fn(`http://127.0.0.1:${server.address().port}`, dir); } finally { server.close(); }
}
const post = (url, body) => fetch(url, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) });

test('a good submission is kept as a folder', () => withServer(async (url, dir) => {
  const r = await post(url, good());
  assert.equal(r.status, 200);
  const { id } = await r.json();
  const meta = JSON.parse(readFileSync(join(dir, id, 'meta.json'), 'utf8'));
  assert.deepEqual(meta.point, [10, 2, -5]);
  assert.equal(meta.building.name, 'Test Tower');
  assert.ok(existsSync(join(dir, id, 'photo.jpg')) && existsSync(join(dir, id, 'view.jpg')));
}));

test('bad submissions are refused and nothing is written', () => withServer(async (url, dir) => {
  for (const body of [
    { ...good(), photo: 'data:text/html;base64,PGI+' },
    { ...good(), photo: `data:image/jpeg;base64,${Buffer.alloc(3000, 1).toString('base64')}` },
    { ...good(), point: null },
    { ...good(), rights: false },
    '{not json',
  ]) assert.equal((await post(url, body)).status, 400);
  assert.equal((await fetch(url)).status, 405);
  assert.deepEqual(readdirSync(dir), []);
}));

test('a visitor cannot send a flood', () => withServer(async (url) => {
  let last = 0;
  for (let i = 0; i < 14; i++) last = (await post(url, good())).status;
  assert.equal(last, 429);
}));

test('a store that fails gives a polite 500, and a parsed body works', async () => {
  const handler = submissions(async () => { throw new Error('disk on fire'); });
  const out = {};
  const res = { setHeader() {}, end(b) { out.body = JSON.parse(b); } };
  await handler({ method: 'POST', headers: {}, socket: {}, body: good() }, res);
  assert.equal(res.statusCode, 500);
  assert.doesNotMatch(out.body.error, /fire/);
  const kept = [];
  await submissions(async (id, files) => { kept.push(Object.keys(files)); })({ method: 'POST', headers: {}, socket: {}, body: good() }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(kept[0], ['photo.jpg', 'view.jpg', 'meta.json']);
});
