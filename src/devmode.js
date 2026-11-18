/**
 * Dev mode (` to open, under `npm run dev` or with ?dev): the whole city editable by hand, as in a city builder.
 *
 * - Landscape: Raise, Lower / dig, Smooth, Flatten (to the height where the stroke starts) and Level (to a height
 *   set; Alt+click samples it), dragged as a brush of the size and strength set.
 * - Paint: click round a patch of ground (Enter or a double click closes it), laid with the surface chosen; shows at once.
 * - Water: click round a pond; it is dug out and filled, its surface a little under the lowest of its edge.
 * - Road: click along it (Enter finishes); the kind chosen, with pavements each side if asked. Delete road: click one.
 * - Building: click round a footprint (Enter); built as the kind and to the height chosen.
 * - Select: click a building to restyle it, change its height, move it (Move, then click where; arrow keys nudge a
 *   metre, [ and ] turn it 15°) or remove it (Delete).
 * - Trees: click to plant one; Cut trees is a brush that takes away every tree under it; Move tree: click a tree, then
 *   where it is to go.
 *
 * What is painted shows at once; the rest is drawn over the game as an outline and is built into the city when it is
 * next built: Rebuild builds it again, here. Undo (Ctrl+Z) takes back the last edit.
 *
 * The edits are kept in public/data/edits.json under `npm run dev` (vite.config.js), which the city is built with, so
 * they can be committed; otherwise in the browser, with a button to download the file.
 */
import { Builder } from './city/builder.js';
import { GLASS_MATERIALS, LANDMARKS, PAINTS, ROADS, ROOF_MATERIALS, STYLES, WALL_MATERIALS, materialName, paintPatch } from './city/edits.js';
import { inside } from './city/geometry.js';
import { cityGroup } from './city/scene.js';

const STORE = 'grand-rapids.edits';
const VIEW = 'grand-rapids.dev.view';

/** The edits the city is to be built with: the file's, and any this browser has that the file has not. */
export async function loadEdits(base) {
  let file = [];
  try { const r = await fetch(`${base}data/edits.json`, { cache: 'no-store' }); if (r.ok) file = await r.json(); } catch { /* none yet */ }
  let local = [];
  try { local = JSON.parse(localStorage.getItem(STORE) ?? '[]'); } catch { /* private window */ }
  const ids = new Set(file.map((e) => e.id));
  return [...file, ...local.filter((e) => !ids.has(e.id))];
}

/** Where the camera was when Rebuild was pressed, to go back to; null if it was not. */
export function takeView() {
  try {
    const v = JSON.parse(sessionStorage.getItem(VIEW) ?? 'null');
    sessionStorage.removeItem(VIEW);
    return v;
  } catch { return null; }
}

const el = (tag, { style, ...props } = {}, ...children) => {
  const e = Object.assign(document.createElement(tag), props);
  if (style) e.style.cssText = style.cssText;
  for (const c of children) if (c != null) e.append(c);
  return e;
};
const mid = (ring) => [ring.reduce((s, p) => s + p[0], 0) / ring.length, ring.reduce((s, p) => s + p[1], 0) / ring.length];
const r2 = (v) => +v.toFixed(2);

/** The tools, in the panel's order: [id, label, group, how it is used]. */
const TOOLS = [
  ['raise', 'Raise', 'Land', 'brush'], ['lower', 'Lower / dig', 'Land', 'brush'], ['smooth', 'Smooth', 'Land', 'brush'],
  ['flatten', 'Flatten', 'Land', 'brush'], ['level', 'Level', 'Land', 'brush'],
  ['paint', 'Paint', 'Ground', 'ring'], ['water', 'Water', 'Ground', 'ring'],
  ['road', 'Road', 'Build', 'line'], ['building', 'Building', 'Build', 'ring'], ['tree', 'Tree', 'Build', 'click'],
  ['select', 'Select', 'Edit', 'click'], ['unroad', 'Delete road', 'Edit', 'click'], ['cut', 'Cut trees', 'Edit', 'brush'],
  ['treemove', 'Move tree', 'Edit', 'click'],
];
const HINTS = {
  raise: 'Drag on the ground to raise it.', lower: 'Drag on the ground to lower it, or dig.', smooth: 'Drag to smooth out bumps.',
  flatten: 'Drag: the ground is brought to the height where the stroke started.', level: 'Drag: the ground is brought to the height set. Alt+click samples a height.',
  paint: 'Click round the patch; Enter or a double click closes it, Esc starts again. Shows at once.',
  water: 'Click round the pond; Enter closes it. It is dug out and filled.',
  road: 'Click along the road; Enter finishes it, Esc starts again.',
  building: 'Click round the footprint; Enter closes it.',
  tree: 'Click to plant a tree.', select: 'Click a building. Arrow keys nudge it, [ ] turn it, Delete removes it.',
  unroad: 'Click a road or path to take it away.', cut: 'Drag over the trees to take them away.', treemove: 'Click a tree, then where it is to go.',
};

/**
 * `edits`: the list the city was built with (changed in place); `ray(px, py)`: the camera's ray through a point of the
 * page, { o, d } metres; `toWorld(px, py)`: the ground's point under it ([x, y, z] metres) or null; `groundAt(x, z)`;
 * `toScene(x, y, z)`: metres to the scene's units; `view()`: where the camera is now, for Rebuild; `shells()`,
 * `roads()`, `trees()`: the buildings ([cell, ring, top, id]), roads ([key, line, width]) and trees ({ x, z }) built.
 */
export function createDevMode({ GFX, stage, scene, bounds, painted, edits, ray, toWorld, groundAt, toScene, view, shells, roads, trees, host, toast = () => {} }) {
  let server = false;
  fetch('./__edits').then((r) => { server = r.ok && /json/.test(r.headers.get('content-type') ?? ''); list(); }).catch(() => {});
  let saving = null;
  const save = () => {
    try { localStorage.setItem(STORE, JSON.stringify(edits)); } catch { /* full, or private */ }
    if (server) { clearTimeout(saving); saving = setTimeout(() => fetch('./__edits', { method: 'POST', body: JSON.stringify(edits) }).catch(() => { server = false; }), 200); }
    list();
  };
  const fresh = new Set(); // the edits made since the city was built, drawn over it until it is built again

  // ———————————————— the panel
  const css = 'position:fixed;left:12px;bottom:12px;z-index:30;pointer-events:auto;background:rgba(18,20,24,0.93);color:#eee;'
    + 'font:13px system-ui,sans-serif;border-radius:10px;padding:10px 12px;width:300px;max-height:calc(100vh - 24px);overflow:auto;box-shadow:0 4px 18px rgba(0,0,0,.4);display:none';
  const panel = el('div', { style: { cssText: css } });
  const row = (...c) => el('div', { style: { cssText: 'display:flex;gap:5px;align-items:center;margin:5px 0;flex-wrap:wrap' } }, ...c);
  const BTN = 'background:#2c3038;color:#eee;border:1px solid #444;border-radius:6px;padding:3px 7px;cursor:pointer;font:inherit';
  const button = (text, on, title = '') => {
    const b = el('button', { textContent: text, title, style: { cssText: BTN } });
    b.addEventListener('click', (e) => { e.stopPropagation(); on(); });
    return b;
  };
  /** A list to choose from: [value, label] options, or [group, options] groups of them. */
  const option = ([value, label]) => el('option', { value, textContent: label });
  const select = (options) => el('select', { style: { cssText: 'flex:1;min-width:0;background:#2c3038;color:#eee;border:1px solid #444;border-radius:6px;padding:3px' } },
    ...options.map((o) => (Array.isArray(o[1]) ? el('optgroup', { label: o[0] }, ...o[1].map(option)) : option(o))));
  const KINDS = [['Kinds', STYLES.map((k) => [k, k])], ['As a landmark looks', LANDMARKS.map((k) => [`look:${k}`, k.length > 30 ? `${k.slice(0, 8)}…` : k])]];
  const mats = (list) => [['', '(as designed)'], ...list.map((m) => [m, materialName(m)])];
  /** A building's kind and materials, as an edit's fields. */
  const kindOf = (v) => (v.startsWith('look:') ? { look: v.slice(5) } : v ? { style: v } : {});
  const matsOf = (w, r, g) => ({ ...(w.value ? { wall: w.value } : {}), ...(r.value ? { roof: r.value } : {}), ...(g.value ? { glass: g.value } : {}) });
  const slider = (label, min, max, step, value) => {
    const input = el('input', { type: 'range', min, max, step, value, style: { cssText: 'flex:1' } });
    const out = el('span', { textContent: value, style: { cssText: 'width:40px;text-align:right' } });
    input.addEventListener('input', () => { out.textContent = input.value; });
    const set = (v) => { input.value = v; out.textContent = input.value; };
    return { input, set, get value() { return +input.value; }, el: row(el('span', { textContent: label, style: { cssText: 'width:78px' } }), input, out) };
  };
  const labelled = (label, input) => row(el('span', { textContent: label, style: { cssText: 'width:78px' } }), input);

  let tool = null;
  const toolButtons = new Map();
  const groups = [...new Set(TOOLS.map((t) => t[2]))].map((g) => row(el('span', { textContent: g, style: { cssText: 'width:44px;color:#99a' } }),
    ...TOOLS.filter((t) => t[2] === g).map(([id, label]) => { const b = button(label, () => setTool(tool === id ? null : id)); toolButtons.set(id, b); return b; })));

  const size = slider('Brush m', 2, 80, 1, 12), strength = slider('Strength', 0.05, 3, 0.05, 0.4), target = slider('Level to m', -10, 80, 0.1, 10);
  const material = select(PAINTS);
  const roadKind = select(ROADS.map((r) => [r.class, r.label]));
  const walks = el('input', { type: 'checkbox', checked: true });
  const roadWidth = slider('Width m', 0, 30, 0.5, 0);
  const style = select(KINDS), wall = select(mats(WALL_MATERIALS)), roof = select(mats(ROOF_MATERIALS)), glass = select(mats(GLASS_MATERIALS));
  const height = slider('Height m', 3, 150, 0.5, 12);
  const treeH = slider('Tree height', 3, 30, 0.5, 12), conifer = el('input', { type: 'checkbox' });
  const opts = {
    size: size.el, strength: strength.el, target: target.el, material: labelled('Surface', material), roadKind: labelled('Kind', roadKind),
    walks: labelled('Sidewalks', walks), roadWidth: roadWidth.el, style: labelled('Style', style), wall: labelled('Walls', wall), roof: labelled('Roof', roof), glass: labelled('Glass', glass), height: height.el,
    treeH: treeH.el, conifer: labelled('Conifer', conifer),
  };
  const USES = {
    raise: ['size', 'strength'], lower: ['size', 'strength'], smooth: ['size', 'strength'], flatten: ['size', 'strength'], level: ['size', 'strength', 'target'],
    paint: ['material'], water: [], road: ['roadKind', 'walks', 'roadWidth'], building: ['style', 'height', 'wall', 'roof', 'glass'], tree: ['treeH', 'conifer'],
    select: [], unroad: [], cut: ['size'], treemove: [],
  };
  const hint = el('div', { style: { cssText: 'color:#aab;font-size:12px;margin:4px 0;line-height:1.35' } });
  // The building selected.
  const picked = el('div', { style: { cssText: 'display:none;border-top:1px solid #333;margin-top:6px;padding-top:6px' } });
  const pickedName = el('div', { style: { cssText: 'color:#ccd;font-size:12px' } });
  const pickStyle = select([['', '(as it is)'], ...KINDS]), pickWall = select(mats(WALL_MATERIALS)), pickRoof = select(mats(ROOF_MATERIALS)), pickGlass = select(mats(GLASS_MATERIALS));
  const pickHeight = slider('Height m', 3, 200, 0.5, 12);
  let moving = false;
  picked.append(pickedName, labelled('Style', pickStyle), pickHeight.el, labelled('Walls', pickWall), labelled('Roof', pickRoof), labelled('Glass', pickGlass),
    row(button('Apply', applyStyle, 'Build it as this kind, to this height'), button('Move', () => { moving = true; toast('Click where it is to go'); }, 'Then click where it is to go'),
      button('⟲ 15°', () => turn(-Math.PI / 12)), button('⟳ 15°', () => turn(Math.PI / 12)), button('Remove', removePicked, 'Take it away (Delete)')));
  const count = el('div', { style: { cssText: 'color:#aab;font-size:12px;margin-top:6px' } });
  panel.append(
    el('div', { textContent: 'Dev mode  ·  ` to close', style: { cssText: 'font-weight:600;margin-bottom:4px' } }),
    ...groups, ...Object.values(opts), hint, picked,
    row(button('Undo', undo, 'Take back the last edit (Ctrl+Z)'), button('Rebuild', rebuild, 'Build the city again with the edits, here'), button('Download edits.json', download)),
    count,
  );
  document.body.append(panel);
  // A button that is always there, to open and close it (the key is not on every keyboard).
  const opener = el('button', { textContent: '🛠 Dev', title: 'Dev mode: edit the city (` or F9)', style: { cssText: `${BTN};position:fixed;right:12px;bottom:64px;z-index:31;pointer-events:auto;padding:6px 10px;box-shadow:0 2px 10px rgba(0,0,0,.4)` } });
  opener.addEventListener('click', (e) => { e.stopPropagation(); toggle(); });
  opener.addEventListener('pointerdown', (e) => e.stopPropagation());
  document.body.append(opener);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('style', 'position:fixed;inset:0;width:100%;height:100%;z-index:21;pointer-events:none;display:none');
  document.body.append(svg);

  let on = false, points = [], cursor = null, strokePts = null, sel = null, treeFrom = null;
  const live = new Map(); // paint edit id -> its mesh, painted this session
  function setTool(id) {
    tool = id;
    for (const [t, b] of toolButtons) b.style.background = t === id ? '#4a6fa5' : '#2c3038';
    const use = new Set(USES[id] ?? []);
    for (const [k, e] of Object.entries(opts)) e.style.display = use.has(k) ? '' : 'none';
    hint.textContent = id ? HINTS[id] : 'Choose a tool. With none, the mouse moves the game as usual.';
    points = []; treeFrom = null; moving = false;
    if (id !== 'select') pick(null);
    host.style.cursor = id ? 'crosshair' : '';
  }
  function toggle(v = !on) {
    on = v;
    panel.style.display = svg.style.display = on ? 'block' : 'none';
    opener.style.background = on ? '#4a6fa5' : '#2c3038';
    if (!on) { setTool(null); svg.innerHTML = ''; } else setTool(tool);
  }
  function list() {
    const by = {};
    for (const e of edits) by[e.kind] = (by[e.kind] ?? 0) + 1;
    count.textContent = `${edits.length} edits${edits.length ? ` (${Object.entries(by).map(([k, n]) => `${n} ${k}`).join(', ')})` : ''} · ${server ? 'saved to public/data/edits.json' : 'kept in this browser'}${fresh.size ? ` · ${[...fresh].filter((e) => e.kind !== 'paint').length} to Rebuild` : ''}`;
  }
  list();
  setTool(null);

  const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const push = (e) => { e.id ??= newId(); edits.push(e); fresh.add(e); save(); return e; };

  function showPaint(e) {
    const b = new Builder();
    const order = edits.filter((x) => x.kind === 'paint').indexOf(e);
    paintPatch(b, { heightAt: groundAt }, e, Math.max(0, order));
    const g = cityGroup(GFX, b.finish(), bounds, painted);
    scene.add(g);
    live.set(e.id, g);
  }
  const ringOf = () => points.map(([x, , z]) => [r2(x), r2(z)]);
  function finish() {
    if (tool === 'road') {
      if (points.length < 2) { toast('A road needs two points or more'); return; }
      const e = { kind: 'road', class: roadKind.value, line: ringOf(), walks: walks.checked };
      if (roadWidth.value > 0) e.width = roadWidth.value;
      push(e);
      toast(`Road laid: ${roadKind.selectedOptions[0].textContent}. Rebuild to see it.`);
    } else if (['paint', 'water', 'building'].includes(tool)) {
      if (points.length < 3) { toast('It needs three points or more'); return; }
      const ring = ringOf();
      if (tool === 'paint') { const e = push({ kind: 'paint', material: material.value, ring }); showPaint(e); toast(`Painted: ${material.selectedOptions[0].textContent}`); }
      else if (tool === 'water') {
        const level = Math.min(...ring.map(([x, z]) => groundAt(x, z))) - 0.3;
        push({ kind: 'water', ring, level: r2(level) });
        toast('Pond dug. Rebuild to see it.');
      } else { push({ kind: 'building', ring, ...kindOf(style.value), height: height.value, ...matsOf(wall, roof, glass) }); toast(`Building put up: ${style.selectedOptions[0].textContent}. Rebuild to see it.`); }
    }
    points = [];
  }
  function undo() {
    if (points.length) { points.pop(); return; }
    const e = edits.pop();
    if (!e) return;
    fresh.delete(e);
    const g = live.get(e.id);
    if (g) { scene.remove(g); g.traverse((m) => m.geometry?.dispose()); live.delete(e.id); }
    save();
    toast(`Undone: ${e.kind}${g ? '' : ' (Rebuild to see it)'}`);
  }
  function rebuild() {
    save();
    try { sessionStorage.setItem(VIEW, JSON.stringify(view())); } catch { /* none */ }
    // (After the save reaches the file.)
    setTimeout(() => location.reload(), 400);
  }
  function download() {
    const a = el('a', { href: URL.createObjectURL(new Blob([`${JSON.stringify(edits, null, 1)}\n`], { type: 'application/json' })), download: 'edits.json' });
    a.click();
  }

  // ———————————————— picking what is under the pointer
  let index = null, indexed = -1;
  const C = 32, key = (i, j) => `${i},${j}`;
  function shellIndex() {
    const all = [...shells()];
    if (index && all.length === indexed) return index;
    index = new Map(); indexed = all.length;
    for (const s of all) {
      const ring = s[1], xs = ring.map((p) => p[0]), zs = ring.map((p) => p[1]);
      for (let i = Math.floor(Math.min(...xs) / C); i <= Math.floor(Math.max(...xs) / C); i++) {
        for (let j = Math.floor(Math.min(...zs) / C); j <= Math.floor(Math.max(...zs) / C); j++) (index.get(key(i, j)) ?? index.set(key(i, j), []).get(key(i, j))).push(s);
      }
    }
    return index;
  }
  /** The building the ray through (px, py) hits first: { id, ring, top }, or null. */
  function pickBuilding(px, py) {
    const { o, d } = ray(px, py), idx = shellIndex();
    for (let t = 0.5; t < 2500; t += Math.max(0.4, t * 0.004)) {
      const x = o[0] + d[0] * t, y = o[1] + d[1] * t, z = o[2] + d[2] * t;
      for (const s of idx.get(key(Math.floor(x / C), Math.floor(z / C))) ?? []) {
        if (y < s[2] - 3 && inside([s[1]], x, z)) return { id: s[3], ring: s[1], top: s[2] - 3 };
      }
      if (y < groundAt(x, z) - 0.5) return null;
    }
    return null;
  }
  function pickRoad(x, z) {
    let best = null;
    for (const [k, line, w] of roads()) {
      for (let i = 0; i < line.length - 1; i++) {
        const [ax, az] = line[i], [bx, bz] = line[i + 1], dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2));
        const dd = Math.hypot(x - ax - dx * t, z - az - dz * t) - w / 2;
        if (dd < 1.5 && (!best || dd < best.d)) best = { key: k, line, d: dd };
      }
    }
    return best;
  }
  function pickTree(x, z) {
    let best = null;
    for (const t of trees()) { const d = Math.hypot(t.x - x, t.z - z); if (d < 4 && (!best || d < best.d)) best = { x: t.x, z: t.z, d }; }
    // (Or one planted since the city was built.)
    for (const e of fresh) if (e.kind === 'tree') { const d = Math.hypot(e.x - x, e.z - z); if (d < 4 && (!best || d < best.d)) best = { x: e.x, z: e.z, d }; }
    return best;
  }

  // ———————————————— the building selected
  function pick(b) {
    sel = b; moving = false;
    picked.style.display = b ? '' : 'none';
    if (!b) return;
    const g = Math.min(...b.ring.map(([x, z]) => groundAt(x, z)));
    pickedName.textContent = `Building ${b.id}`;
    pickStyle.value = pickWall.value = pickRoof.value = pickGlass.value = '';
    pickHeight.set(Math.round((b.top - g) * 2) / 2);
    b.h0 = pickHeight.value;
  }
  function applyStyle() {
    if (!sel) return;
    // (Its height only if it was changed: one fixed by hand loses the lidar's levels, a tower on its podium.)
    const e = { kind: 'style', id: sel.id, ...(pickHeight.value !== sel.h0 ? { height: pickHeight.value } : {}), ...kindOf(pickStyle.value), ...matsOf(pickWall, pickRoof, pickGlass) };
    if (Object.keys(e).length <= 2) { toast('Nothing changed'); return; }
    push(e);
    toast('Restyled. Rebuild to see it.');
  }
  function removePicked() {
    if (!sel) return;
    push({ kind: 'remove', id: sel.id, ring: sel.ring });
    toast('Building removed. Rebuild to see it.');
    pick(null);
  }
  /** Moves the selected building, folded into the last edit if that moved it too. */
  function shift(dx, dz, dturn = 0) {
    if (!sel) return;
    const last = edits.at(-1);
    if (last?.kind === 'move' && last.id === sel.id && fresh.has(last)) {
      last.dx = r2(last.dx + dx); last.dz = r2(last.dz + dz); last.turn = +(last.turn + dturn).toFixed(4);
      save();
    } else push({ kind: 'move', id: sel.id, dx: r2(dx), dz: r2(dz), turn: dturn, ring: sel.ring });
  }
  const turn = (a) => shift(0, 0, a);

  // ———————————————— the mouse: a tool's, while one is in hand, and the game's otherwise
  const onCanvas = (ev) => on && tool && ev.button === 0 && host.contains(ev.target) && !panel.contains(ev.target);
  let lastClick = 0;
  addEventListener('pointerdown', (ev) => {
    if (!onCanvas(ev)) return;
    ev.stopImmediatePropagation(); ev.preventDefault();
    const kind = TOOLS.find((t) => t[0] === tool)[3];
    if (tool === 'select') {
      if (moving && sel) {
        const p = toWorld(ev.clientX, ev.clientY);
        if (p) { const [cx, cz] = mid(sel.ring); shift(p[0] - cx, p[2] - cz); toast('Moved. Rebuild to see it.'); }
        moving = false;
        return;
      }
      pick(pickBuilding(ev.clientX, ev.clientY));
      return;
    }
    const p = toWorld(ev.clientX, ev.clientY);
    if (!p) return;
    if (tool === 'level' && ev.altKey) { target.set(r2(p[1])); toast(`Level to ${r2(p[1])} m`); return; }
    if (kind === 'brush') { strokePts = [[r2(p[0]), r2(p[2])]]; strokeStart = p[1]; return; }
    if (kind === 'ring' || kind === 'line') {
      const now = performance.now();
      if (now - lastClick < 300 && points.length >= (kind === 'line' ? 2 : 3)) { finish(); lastClick = 0; return; }
      lastClick = now;
      points.push(p);
      return;
    }
    if (tool === 'tree') { push({ kind: 'tree', x: r2(p[0]), z: r2(p[2]), h: treeH.value, r: r2(treeH.value * 0.32), conifer: conifer.checked }); toast('Tree planted. Rebuild to see it.'); }
    else if (tool === 'unroad') {
      const r = pickRoad(p[0], p[2]);
      if (!r) { toast('No road there'); return; }
      push({ kind: 'unroad', key: r.key, line: r.line });
      toast('Road taken away. Rebuild to see it.');
    } else if (tool === 'treemove') {
      if (!treeFrom) {
        const t = pickTree(p[0], p[2]);
        if (!t) { toast('No tree there'); return; }
        treeFrom = [r2(t.x), r2(t.z)];
        toast('Now click where it is to go');
      } else {
        push({ kind: 'treemove', from: treeFrom, to: [r2(p[0]), r2(p[2])] });
        treeFrom = null;
        toast('Tree moved. Rebuild to see it.');
      }
    }
  }, true);
  let strokeStart = 0;
  addEventListener('pointermove', (ev) => {
    if (!on) return;
    if (host.contains(ev.target)) cursor = tool ? toWorld(ev.clientX, ev.clientY) : null;
    if (strokePts && cursor) {
      const last = strokePts.at(-1);
      if (Math.hypot(cursor[0] - last[0], cursor[2] - last[1]) > Math.max(1, size.value / 4)) strokePts.push([r2(cursor[0]), r2(cursor[2])]);
      ev.stopImmediatePropagation();
    }
  }, true);
  addEventListener('pointerup', (ev) => {
    if (!strokePts) return;
    ev.stopImmediatePropagation();
    const pts = strokePts;
    strokePts = null;
    if (tool === 'cut') { for (const [x, z] of pts) push({ kind: 'cut', x, z, r: size.value }); toast('Trees cut. Rebuild to see it.'); return; }
    const e = { kind: 'terrain', op: tool, r: size.value, strength: tool === 'raise' || tool === 'lower' ? strength.value : Math.min(1, strength.value), pts };
    if (tool === 'flatten') e.target = r2(strokeStart);
    if (tool === 'level') e.target = target.value;
    push(e);
    toast(`${tool[0].toUpperCase()}${tool.slice(1)}: Rebuild to see it.`);
  }, true);
  addEventListener('dblclick', (ev) => { if (onCanvas(ev)) ev.stopImmediatePropagation(); }, true);
  addEventListener('keydown', (ev) => {
    if (ev.target instanceof HTMLInputElement || ev.target instanceof HTMLTextAreaElement || ev.target instanceof HTMLSelectElement) return;
    // ` (wherever a layout puts it), ~, or F9.
    if (ev.code === 'Backquote' || ev.key === '`' || ev.key === '~' || ev.code === 'F9') { toggle(); ev.preventDefault(); ev.stopImmediatePropagation(); return; }
    if (!on) return;
    const stop = () => { ev.preventDefault(); ev.stopImmediatePropagation(); };
    if (ev.code === 'Enter' && points.length) { finish(); stop(); }
    else if (ev.code === 'Escape') { if (points.length || treeFrom || moving) { points = []; treeFrom = null; moving = false; } else if (sel) pick(null); else setTool(null); stop(); }
    else if (ev.code === 'KeyZ' && (ev.ctrlKey || ev.metaKey)) { undo(); stop(); }
    else if (sel && tool === 'select') {
      const yaw = stage.view.yaw ?? 0;
      // A metre a press, the way the camera looks.
      const fwd = [-Math.sin(yaw), -Math.cos(yaw)], right = [Math.cos(yaw), -Math.sin(yaw)];
      const step = ev.shiftKey ? 5 : 1;
      if (ev.code === 'Delete' || ev.code === 'Backspace') { removePicked(); stop(); }
      else if (ev.code === 'BracketLeft') { turn(-Math.PI / 12); stop(); }
      else if (ev.code === 'BracketRight') { turn(Math.PI / 12); stop(); }
      else if (ev.code === 'ArrowUp') { shift(fwd[0] * step, fwd[1] * step); stop(); }
      else if (ev.code === 'ArrowDown') { shift(-fwd[0] * step, -fwd[1] * step); stop(); }
      else if (ev.code === 'ArrowLeft') { shift(-right[0] * step, -right[1] * step); stop(); }
      else if (ev.code === 'ArrowRight') { shift(right[0] * step, right[1] * step); stop(); }
    }
  }, true);

  // ———————————————— what is drawn over the game: what is being drawn, the brush, and the edits not yet built
  const v = new GFX.Vector3();
  const screen = ([x, y, z]) => {
    const [sx, sy, sz] = toScene(x, y, z);
    v.set(sx, sy, sz).project(stage.camera);
    if (v.z > 1) return null;
    const r = stage.renderer.domElement.getBoundingClientRect();
    return [r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height];
  };
  const flat = (pts, lift = 0.3) => pts.map(([x, z]) => screen([x, groundAt(x, z) + lift, z])).filter(Boolean);
  const poly = (pts, stroke, fill = 'none', closed = true, w = 2, dash = '') => (pts.length > 1
    ? `<${closed ? 'polygon' : 'polyline'} points="${pts.map((p) => p.map((n) => n.toFixed(1)).join(',')).join(' ')}" fill="${fill}" stroke="${stroke}" stroke-width="${w}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>` : '');
  const circle = (x, z, r, stroke, fill = 'none') => {
    const ring = [];
    for (let k = 0; k < 32; k++) { const a = (k / 32) * Math.PI * 2; ring.push([x + Math.cos(a) * r, z + Math.sin(a) * r]); }
    return poly(flat(ring), stroke, fill);
  };
  const dot = (x, z, color, r = 5) => { const s = screen([x, groundAt(x, z) + 0.3, z]); return s ? `<circle cx="${s[0]}" cy="${s[1]}" r="${r}" fill="${color}"/>` : ''; };
  const moved = (ring, e) => {
    const [cx, cz] = mid(ring), c = Math.cos(e.turn ?? 0), s = Math.sin(e.turn ?? 0);
    return ring.map(([x, z]) => [cx + (x - cx) * c - (z - cz) * s + e.dx, cz + (x - cx) * s + (z - cz) * c + e.dz]);
  };
  const COLORS = { raise: '#7fd67f', lower: '#e0a060', smooth: '#a0c8ff', flatten: '#e0e070', level: '#e0e070' };
  function update() {
    if (!on) return;
    let html = '';
    // The edits not yet built.
    for (const e of fresh) {
      if (e.kind === 'terrain') html += poly(flat(e.pts), COLORS[e.op] ?? '#fff', 'none', false, 3, '6 4');
      else if (e.kind === 'water') html += poly(flat(e.ring), '#4aa3ff', 'rgba(60,140,255,0.35)');
      else if (e.kind === 'road') html += poly(flat(e.line), '#ddd', 'none', false, 4);
      else if (e.kind === 'unroad') html += poly(flat(e.line), '#ff5050', 'none', false, 4, '8 5');
      else if (e.kind === 'building') html += poly(flat(e.ring), '#ffd23f', 'rgba(255,210,63,0.2)');
      else if (e.kind === 'remove') html += poly(flat(e.ring), '#ff5050', 'rgba(255,80,80,0.25)');
      else if (e.kind === 'move') html += poly(flat(moved(e.ring, e)), '#ffd23f', 'rgba(255,210,63,0.2)', true, 2, '6 4') + poly(flat(e.ring), '#ff5050', 'none', true, 1, '4 4');
      else if (e.kind === 'tree') html += dot(e.x, e.z, '#3fbf3f', 6);
      else if (e.kind === 'cut') html += circle(e.x, e.z, e.r, 'rgba(255,80,80,0.6)');
      else if (e.kind === 'treemove') html += dot(...e.from, '#ff5050') + dot(...e.to, '#3fbf3f', 6) + poly(flat([e.from, e.to]), '#3fbf3f', 'none', false, 2, '4 3');
    }
    // What is being drawn.
    const kind = tool && TOOLS.find((t) => t[0] === tool)[3];
    if (points.length) {
      const pts = [...points, ...(cursor ? [cursor] : [])].map(([x, , z]) => [x, z]);
      html += kind === 'line' ? poly(flat(pts), '#ffd23f', 'none', false, 3) : poly(flat(pts), '#ffd23f', 'rgba(255,210,63,0.25)');
      html += points.map(([x, , z]) => dot(x, z, '#ffd23f', 4)).join('');
    }
    if (strokePts) html += poly(flat(strokePts), '#fff', 'none', false, 3);
    if (kind === 'brush' && cursor) html += circle(cursor[0], cursor[2], size.value, tool === 'cut' ? '#ff5050' : '#78b4ff', 'rgba(120,180,255,0.12)');
    if (treeFrom) html += dot(...treeFrom, '#ffd23f', 7);
    // The building selected: its footprint and its top.
    if (sel) {
      const g = Math.min(...sel.ring.map(([x, z]) => groundAt(x, z)));
      html += poly(flat(sel.ring), '#4aa3ff', 'rgba(74,163,255,0.25)', true, 3);
      html += poly(sel.ring.map(([x, z]) => screen([x, sel.top, z])).filter(Boolean), '#4aa3ff', 'none', true, 2);
      for (const [x, z] of sel.ring) { const a = screen([x, g, z]), b = screen([x, sel.top, z]); if (a && b) html += `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="#4aa3ff" stroke-width="1"/>`; }
    }
    svg.innerHTML = html;
  }
  return { update, toggle, get on() { return on; } };
}
