#!/usr/bin/env node
/**
 * Builds the edits made by hand in dev mode into the code: merges an edits file into src/city/edits.baked.js, which the
 * city loads along with every other edit. After it, the file need not be kept (or committed): the edits are in the source.
 *
 *   npm run bake                          bake public/data/edits.json (what `npm run dev` saves), then ask whether to empty it
 *   npm run bake -- ~/Downloads/edits.json   bake a file downloaded from dev mode (it is left as it is)
 *   npm run bake -- --list                what is baked now
 *   npm run bake -- --remove ID[,ID…]     take baked edits out again, by id (--list shows them; 'gap*': all whose id starts so)
 *   npm run bake -- --dry                 say what would change, and change nothing
 *   npm run bake -- --keep                do not empty public/data/edits.json afterwards (and do not ask)
 *   npm run bake -- --yes                 empty public/data/edits.json afterwards without asking (the only way when not at a terminal)
 *
 * An edit already baked (the same id) is updated in place, not added twice; the rest go on the end, in order, as edits
 * are made one over another.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { createInterface } from 'node:readline/promises';

const root = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const BAKED = root('src/city/edits.baked.js'), DEFAULT = root('public/data/edits.json');
const HEAD = `// The hand edits built into the code: written by \`npm run bake\` (scripts/bake-edits.mjs), one edit to a line.
// Loaded first (src/devmode.js, loadEdits), then those in public/data/edits.json and the browser's. Not for editing by hand.
export default [
`;

const args = process.argv.slice(2), flag = (f) => args.includes(f);
const value = (f) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : null; };
const dry = flag('--dry'), keep = flag('--keep'), yes = flag('--yes') || flag('-y');
const file = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--remove');
const fail = (m) => { console.error(`bake-edits: ${m}`); process.exit(1); };

/** The edits baked now. */
async function baked() {
  if (!existsSync(BAKED)) return [];
  return (await import(`${pathToFileURL(BAKED).href}?t=${Date.now()}`)).default;
}
const write = (list) => {
  const text = `${HEAD}${list.map((e) => `${JSON.stringify(e)},\n`).join('')}];\n`;
  if (!dry) writeFileSync(BAKED, text);
};
const tally = (list) => {
  const by = {};
  for (const e of list) by[e.kind] = (by[e.kind] ?? 0) + 1;
  return Object.entries(by).map(([k, n]) => `${n} ${k}`).join(', ') || 'none';
};
// (An edit with none is given one from what it says, so baking the same file again finds it, not adds it again.)
const idOf = (e) => `h${createHash('sha1').update(JSON.stringify(e)).digest('hex').slice(0, 11)}`;

const current = await baked();

if (flag('--list')) {
  console.log(`${current.length} edits baked (${tally(current)})`);
  for (const e of current) console.log(`  ${e.id}  ${e.kind}`);
  process.exit(0);
}

if (flag('--remove')) {
  const ids = new Set((value('--remove') ?? '').split(',').map((s) => s.trim()).filter(Boolean));
  if (!ids.size) fail('--remove needs the ids to take out (npm run bake -- --list shows them)');
  // (An id ending in * takes out every edit whose id starts so: 'gap*', the gap filler's patches.)
  const takes = (id, e) => (id.endsWith('*') ? String(e.id).startsWith(id.slice(0, -1)) : e.id === id);
  const left = current.filter((e) => ![...ids].some((id) => takes(id, e))), gone = current.length - left.length;
  const unknown = [...ids].filter((id) => !current.some((e) => takes(id, e)));
  if (unknown.length) console.warn(`not baked: ${unknown.join(', ')}`);
  write(left);
  console.log(`${dry ? 'would take' : 'took'} ${gone} edit${gone === 1 ? '' : 's'} out; ${left.length} baked now`);
  process.exit(0);
}

const source = file ? resolve(file) : DEFAULT;
if (!existsSync(source)) fail(`${source} does not exist`);
let incoming;
try { incoming = JSON.parse(readFileSync(source, 'utf8')); } catch (err) { fail(`${source} is not JSON (${err.message})`); }
if (!Array.isArray(incoming)) fail(`${source} is not a list of edits`);
const bad = incoming.findIndex((e) => !e || typeof e !== 'object' || typeof e.kind !== 'string');
if (bad >= 0) fail(`edit ${bad + 1} of ${source} has no kind`);

// Merged by id: one already baked is updated where it stands; a new one goes on the end, in order.
const out = current.map((e) => ({ ...e })), at = new Map(out.map((e, i) => [e.id, i]));
let added = 0, updated = 0, same = 0;
for (const e of incoming) {
  const edit = { ...e, id: e.id ?? idOf(e) };
  if (at.has(edit.id)) {
    const i = at.get(edit.id);
    if (JSON.stringify(out[i]) === JSON.stringify(edit)) same++; else { out[i] = edit; updated++; }
  } else { at.set(edit.id, out.length); out.push(edit); added++; }
}
write(out);
console.log(`${dry ? 'would bake' : 'baked'} ${source}: ${added} added, ${updated} updated, ${same} already there; ${out.length} edits baked (${tally(out)})`);

// What dev mode saved is now in the code, so the file need not be kept: emptied, but only once asked (or told --yes), as
// that is the one thing here that cannot be undone from git if the file was never committed.
if (!dry && !keep && source === DEFAULT && incoming.length) {
  let ok = yes;
  if (!ok && process.stdin.isTTY && process.stdout.isTTY) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const answer = (await rl.question(`Empty public/data/edits.json now its ${incoming.length} edit${incoming.length === 1 ? ' is' : 's are'} baked? [y/N] `)).trim().toLowerCase();
    rl.close();
    ok = answer === 'y' || answer === 'yes';
  }
  if (ok) {
    writeFileSync(DEFAULT, '[]\n');
    console.log('emptied public/data/edits.json');
  } else {
    console.log('left public/data/edits.json as it is (its edits are baked too: the same id is not applied twice). --yes empties it without asking.');
  }
}
if (!dry && out.length !== current.length) console.log('Commit src/city/edits.baked.js. Reload the game (or Rebuild) to see them built in.');
