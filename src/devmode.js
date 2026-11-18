/**
 * Dev mode (` to open, under `npm run dev` or with ?dev): the whole city editable by hand, as in a city builder.
 *
 * - Landscape: Raise, Lower / dig, Smooth, Flatten (to the height where the stroke starts) and Level (to a height
 *   set; Alt+click samples it), dragged as a brush of the size and strength set.
 * - Paint: a patch of ground laid with the surface chosen. Water: a pond, dug out and filled, its surface a little under
 *   the lowest of its edge. Building: one put up on the footprint drawn. Each drawn as a Polygon (click round it; Enter
 *   or a double click closes it), a Rectangle (drag corner to corner, square to the view), a Circle (drag from its
 *   middle), a Lasso (drag round it) or a Path (click along it, as wide as set; Enter finishes it).
 * - Road: click along it (Enter finishes); the kind chosen, with pavements each side if asked. Delete road: click one.
 * - Select: click a building to restyle it, change its height, move it (Move, then click where; arrow keys nudge a
 *   metre, [ and ] turn it 15°) or remove it (Delete).
 * - Trees: click to plant one; Cut trees is a brush that takes away every tree under it; Move tree: click a tree, then
 *   where it is to go.
 *
 * Every edit is made to the city as it stands, at once (src/live.js): the ground and all on it, and the ball's ground.
 * Rebuild builds the city again with them all, here, as it will be built from now on. Undo (Ctrl+Z) takes back the
 * last edit (one made before the city was last built, at the next Rebuild).
 *
 * The edits are kept in public/data/edits.json under `npm run dev` (vite.config.js), which the city is built with, so
 * they can be committed; otherwise in the browser, with a button to download the file.
 */
import { GLASS_MATERIALS, LANDMARKS, MEDIANS, PAINTS, ROADS, ROOF_MATERIALS, STYLES, WALL_MATERIALS, materialName, offsetLine } from './city/edits.js';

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
  ['paint', 'Paint', 'Ground', 'shape'], ['fill', 'Paint can', 'Ground', 'click'], ['dropper', 'Eyedropper', 'Ground', 'click'], ['water', 'Water', 'Ground', 'shape'],
  ['road', 'Road', 'Build', 'line'], ['building', 'Building', 'Build', 'shape'], ['tree', 'Tree', 'Build', 'click'],
  ['select', 'Select', 'Edit', 'click'], ['unroad', 'Delete road', 'Edit', 'click'], ['cut', 'Cut trees', 'Edit', 'brush'],
  ['treemove', 'Move tree', 'Edit', 'click'], ['sign', 'Signs', 'Edit', 'click'],
];
/** How a patch, a pond or a footprint is drawn. */
const SHAPES = [['polygon', 'Polygon'], ['rect', 'Rectangle'], ['circle', 'Circle'], ['lasso', 'Lasso'], ['path', 'Path']];
const SHAPE_HINTS = {
  polygon: 'Click round it; Enter or a double click closes it, a right click takes back a point, Esc starts again.',
  rect: 'Drag from one corner to the other.', circle: 'Drag from its middle out to its edge.',
  lasso: 'Drag round it.', path: 'Click along it (as wide as set); Enter finishes it, a right click takes back a point.',
};
const HINTS = {
  raise: 'Drag on the ground to raise it.', lower: 'Drag on the ground to lower it, or dig.', smooth: 'Drag to smooth out bumps.',
  flatten: 'Drag: the ground is brought to the height where the stroke started.', level: 'Drag: the ground is brought to the height set. Alt+click samples a height.',
  road: 'Click along the road; Enter or a double click finishes it, a right click takes back a point, Esc starts again.',
  tree: 'Click to plant a tree.', select: 'Click a building. Arrow keys nudge it, [ ] turn it, Delete removes it.',
  fill: 'Click a surface: all of it that joins up (as far as the reach) is painted with the surface chosen. Alt+click takes up a surface.',
  dropper: 'Click any surface to take it up as the one to paint with.',
  sign: 'Click a board to pick it: ← → slide it along its wall (Shift: a metre), ↑ ↓ raise or lower it, Delete takes it down; type its words and press Enter. Click a wall with none to put one up, with the words typed.',
  unroad: 'Click a road or path to take it away.', cut: 'Drag over the trees to take them away.', treemove: 'Click a tree, then where it is to go.',
};

/**
 * `edits`: the list the city was built with (changed in place); `live`: src/live.js, the edits made to the city as
 * it stands; `toWorld(px, py)`: what is under a point of the page ([x, y, z] metres) or null; `groundAt(x, z)`;
 * `toScene(x, y, z)`: metres to the scene's units; `view()`: where the camera is now, for Rebuild; `shells()`,
 * `roads()`, `trees()`: the buildings ([cell, ring, top, id]), roads ([key, line, width]) and trees ({ x, z }) built;
 * `metro`: the tiles round downtown (told of the edits, for those built from now on), or null.
 */
export function createDevMode({ onToggle = () => {}, GFX, stage, edits, live, metro, toWorld, groundAt, toScene, view, shells, roads, trees, host, toast = () => {} }) {
  let server = false;
  fetch('./__edits').then((r) => { server = r.ok && /json/.test(r.headers.get('content-type') ?? ''); list(); }).catch(() => {});
  let saving = null;
  // Saved once things settle, not on every click (the whole list each time, a paint can's patches and all, was a
  // spike of memory): to the file under the dev server, else in the browser; and told to the tiles' workers.
  const save = () => {
    list();
    clearTimeout(saving);
    saving = setTimeout(() => {
      const text = JSON.stringify(edits);
      // (Under the dev server the file is the store: the browser's copy is let go, or it would bring back an edit
      // undone since, loadEdits() joining the two.)
      if (server) { fetch('./__edits', { method: 'POST', body: text }).catch(() => { server = false; }); try { localStorage.removeItem(STORE); } catch { /* none */ } }
      else { try { localStorage.setItem(STORE, text); } catch { /* full, or private */ } }
      metro?.setEdits(edits);
    }, 400);
  };
  // How to take back each edit made since the city was built (it was made to the city as it stands).
  const undos = new Map();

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

  let tool = null, shape = 'polygon';
  const toolButtons = new Map();
  const groups = [...new Set(TOOLS.map((t) => t[2]))].map((g) => row(el('span', { textContent: g, style: { cssText: 'width:44px;color:#99a' } }),
    ...TOOLS.filter((t) => t[2] === g).map(([id, label]) => { const b = button(label, () => setTool(tool === id ? null : id)); toolButtons.set(id, b); return b; })));
  const shapeButtons = new Map(SHAPES.map(([id, label]) => [id, button(label, () => setShape(id))]));

  const size = slider('Brush m', 1, 120, 0.5, 16), strength = slider('Strength', 0.05, 3, 0.05, 0.4), target = slider('Level to m', -10, 80, 0.1, 10);
  const pathWidth = slider('Path width m', 0.05, 40, 0.05, 3), reach = slider('Reach m', 5, 400, 5, 80);
  const material = select(PAINTS);
  const roadKind = select(ROADS.map((r) => [r.class, r.label]));
  const walks = el('input', { type: 'checkbox', checked: true });
  const roadWidth = slider('Width m', 0, 30, 0.5, 0), median = slider('Median m', 0, 30, 0.5, 0), medianSurface = select(MEDIANS);
  const style = select(KINDS), wall = select(mats(WALL_MATERIALS)), roof = select(mats(ROOF_MATERIALS)), glass = select(mats(GLASS_MATERIALS));
  const height = slider('Height m', 3, 150, 0.5, 12);
  const treeH = slider('Tree height', 3, 30, 0.5, 12), conifer = el('input', { type: 'checkbox' });
  const signText = el('input', { type: 'text', placeholder: 'The words on the board', style: { cssText: 'flex:1;min-width:0;background:#2c3038;color:#eee;border:1px solid #444;border-radius:6px;padding:3px 5px;font:inherit' } });
  const signKind = select([['shop', 'Shop'], ['food', 'Restaurant'], ['drink', 'Bar'], ['venue', 'Venue']]);
  const opts = {
    shape: row(el('span', { textContent: 'Shape', style: { cssText: 'width:44px;color:#99a' } }), ...shapeButtons.values()), pathWidth: pathWidth.el, reach: reach.el,
    size: size.el, strength: strength.el, target: target.el, material: labelled('Surface', material), roadKind: labelled('Kind', roadKind),
    walks: labelled('Sidewalks', walks), roadWidth: roadWidth.el, median: median.el, medianSurface: labelled('Median of', medianSurface), style: labelled('Style', style), wall: labelled('Walls', wall), roof: labelled('Roof', roof), glass: labelled('Glass', glass), height: height.el,
    treeH: treeH.el, conifer: labelled('Conifer', conifer), signText: labelled('Words', signText), signKind: labelled('Kind', signKind),
  };
  const USES = {
    raise: ['size', 'strength'], lower: ['size', 'strength'], smooth: ['size', 'strength'], flatten: ['size', 'strength'], level: ['size', 'strength', 'target'],
    paint: ['shape', 'pathWidth', 'material'], fill: ['material', 'reach'], dropper: ['material'], water: ['shape', 'pathWidth'], road: ['roadKind', 'walks', 'roadWidth', 'median', 'medianSurface'],
    building: ['shape', 'pathWidth', 'style', 'height', 'wall', 'roof', 'glass'], tree: ['treeH', 'conifer'], select: [], unroad: [], cut: ['size'], treemove: [], sign: ['signText', 'signKind'],
  };
  const hint = el('div', { style: { cssText: 'color:#aab;font-size:12px;margin:4px 0;line-height:1.35' } });
  // The building selected.
  const picked = el('div', { style: { cssText: 'display:none;border-top:1px solid #333;margin-top:6px;padding-top:6px' } });
  const pickedName = el('div', { style: { cssText: 'color:#ccd;font-size:12px' } });
  const pickStyle = select([['', '(as it is)'], ...KINDS]), pickWall = select(mats(WALL_MATERIALS)), pickRoof = select(mats(ROOF_MATERIALS)), pickGlass = select(mats(GLASS_MATERIALS));
  const pickHeight = slider('Height m', 3, 200, 0.5, 12);
  let moving = false;
  picked.append(pickedName, labelled('Style', pickStyle), pickHeight.el, labelled('Walls', pickWall), labelled('Roof', pickRoof), labelled('Glass', pickGlass),
    row(button('Apply', applyStyle, 'Build it as this kind, to this height, in these materials'), button('Move', () => { moving = true; toast('Click where it is to go'); }, 'Then click where it is to go'),
      button('⟲ 15°', () => turn(-Math.PI / 12)), button('⟳ 15°', () => turn(Math.PI / 12)), button('Remove', removePicked, 'Take it away (Delete)')));
  const count = el('div', { style: { cssText: 'color:#aab;font-size:12px;margin-top:6px' } });
  panel.append(
    el('div', { textContent: 'Dev mode  ·  ` to close', style: { cssText: 'font-weight:600;margin-bottom:4px' } }),
    ...groups, ...Object.values(opts), hint, picked,
    row(button('Undo', undo, 'Take back the last edit (Ctrl+Z)'), button('Redo', redo, 'Make the last edit undone again (Ctrl+Y, Ctrl+Shift+Z)'), button('Rebuild', rebuild, 'Build the city again with the edits, here'), button('Download edits.json', download)),
    count,
  );
  document.body.append(panel);
  // A list or a slider let go of the keys once it is set, so Escape, the arrows and the rest go back to the tools
  // (left with them, Escape went to the list, and the arrows changed it rather than nudging a building).
  panel.addEventListener('change', (e) => { if (e.target.matches?.('select, input')) e.target.blur(); });
  panel.addEventListener('pointerup', (e) => { if (e.target.matches?.('input[type=range], input[type=checkbox], button')) setTimeout(() => e.target.blur(), 0); });
  // A button that is always there, to open and close it (the key is not on every keyboard).
  const opener = el('button', { textContent: '🛠 Dev', title: 'Dev mode: edit the city (` or F9)', style: { cssText: `${BTN};position:fixed;right:12px;bottom:64px;z-index:31;pointer-events:auto;padding:6px 10px;box-shadow:0 2px 10px rgba(0,0,0,.4)` } });
  opener.addEventListener('click', (e) => { e.stopPropagation(); toggle(); });
  opener.addEventListener('pointerdown', (e) => e.stopPropagation());
  document.body.append(opener);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('style', 'position:fixed;inset:0;width:100%;height:100%;z-index:21;pointer-events:none;display:none');
  document.body.append(svg);

  let on = false, points = [], cursor = null, sel = null, treeFrom = null, selSign = null, filling = false;
  let stroke = null; // a brush stroke being dragged: { e, dabs, saved }
  let drag = null; // a rectangle, circle or lasso being dragged: { start, pts }
  let before = null; // the tool in hand before the eyedropper
  function setTool(id) {
    if (id === 'dropper' && tool !== 'dropper') before = tool === 'paint' || tool === 'fill' ? tool : 'paint';
    tool = id;
    for (const [t, b] of toolButtons) b.style.background = t === id ? '#4a6fa5' : '#2c3038';
    const use = new Set(USES[id] ?? []);
    if (shape !== 'path') use.delete('pathWidth');
    for (const [k, e] of Object.entries(opts)) e.style.display = use.has(k) ? '' : 'none';
    const kind = id && TOOLS.find((t) => t[0] === id)[3];
    hint.textContent = !id ? 'Choose a tool. With none, the mouse moves the game as usual.' : kind === 'shape'
      ? `${SHAPE_HINTS[shape]}${id === 'water' ? ' It is dug out and filled.' : ''}` : HINTS[id];
    points = []; treeFrom = null; moving = false; drag = null;
    if (id !== 'select') pick(null);
    if (id !== 'sign') selSign = null;
    host.style.cursor = id ? 'crosshair' : '';
  }
  function setShape(id) {
    shape = id;
    for (const [s, b] of shapeButtons) b.style.background = s === id ? '#4a6fa5' : '#2c3038';
    setTool(tool);
  }
  function toggle(v = !on) {
    on = v;
    panel.style.display = svg.style.display = on ? 'block' : 'none';
    opener.style.background = on ? '#4a6fa5' : '#2c3038';
    onToggle(on);
    if (!on) { setTool(null); svg.innerHTML = ''; } else setTool(tool);
  }
  function list() {
    const by = {};
    for (const e of edits) by[e.kind] = (by[e.kind] ?? 0) + 1;
    count.textContent = `${edits.length} edits${edits.length ? ` (${Object.entries(by).map(([k, n]) => `${n} ${k}`).join(', ')})` : ''} · ${server ? 'saved to public/data/edits.json' : 'kept in this browser'}`;
  }
  list();
  setShape('polygon');
  setTool(null);

  /** A surface taken up with the eyedropper: chosen to paint with (added to the list, if it is not in it). */
  function take(name) {
    if (![...material.options].some((o) => o.value === name)) {
      let g = material.querySelector('optgroup[label="Taken up"]');
      if (!g) { g = el('optgroup', { label: 'Taken up' }); material.prepend(g); }
      g.append(option([name, materialName(name)]));
    }
    material.value = name;
    toast(`Painting with ${materialName(name)}`);
  }

  const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  /** An edit made: kept, and made to the city now (`make` returns how to take it back). */
  let later = false;
  // What was undone, to redo (latest last), and how to make each again; while redoing, push keeps them.
  const redoable = [], makers = new Map();
  let redoing = false;
  /** A toast for the edit just made, saying so if it shows only once the city is built again. */
  const said = (m) => toast(later ? `${m}: it shows when you Rebuild` : m);
  const push = (e, make = null, again = make) => {
    e.id ??= newId();
    edits.push(e);
    // (How to make it again, for Redo; a new edit is the end of what can be redone.)
    if (again) makers.set(e, again);
    if (!redoing) redoable.length = 0;
    later = false;
    try {
      const u = make?.(e);
      if (u) undos.set(e, u);
      // (Kept, but not to be seen as it is until the city is built again.)
      if (make && (!u || u.later)) later = true;
    } catch (err) { console.error('dev mode:', err); later = true; }
    save();
    return e;
  };

  // ———————————————— the shapes drawn: a ring of [x, z] points
  /** The way the camera looks across the ground, and its right hand. */
  const axes = () => {
    const d = stage.view.direction();
    let fx = -d[0], fz = -d[2];
    const l = Math.hypot(fx, fz) || 1;
    fx /= l; fz /= l;
    return { fwd: [fx, fz], right: [-fz, fx] };
  };
  function rectRing(a, b) {
    const { fwd, right } = axes(), dx = b[0] - a[0], dz = b[1] - a[1];
    const u = dx * right[0] + dz * right[1], v = dx * fwd[0] + dz * fwd[1];
    return [a, [a[0] + right[0] * u, a[1] + right[1] * u], [a[0] + right[0] * u + fwd[0] * v, a[1] + right[1] * u + fwd[1] * v], [a[0] + fwd[0] * v, a[1] + fwd[1] * v]];
  }
  function circleRing(c, b) {
    const r = Math.hypot(b[0] - c[0], b[1] - c[1]), n = Math.max(12, Math.min(64, Math.round(r * 1.5)));
    return Array.from({ length: n }, (_, k) => [c[0] + Math.cos((k / n) * Math.PI * 2) * r, c[1] + Math.sin((k / n) * Math.PI * 2) * r]);
  }
  /** A path's outline: its line, as wide as set. */
  const pathRing = (line) => (line.length < 2 ? [] : [...offsetLine(line, pathWidth.value / 2), ...offsetLine(line, -pathWidth.value / 2).reverse()]);
  const xz = (p) => [p[0], p[2]];
  /** The ring being drawn now (with the pointer where it is). */
  function ringNow(withCursor = true) {
    const c = withCursor && cursor ? [xz(cursor)] : [];
    if (drag) {
      if (shape === 'lasso') return [...drag.pts, ...c];
      const end = c[0] ?? drag.start;
      return shape === 'rect' ? rectRing(drag.start, end) : circleRing(drag.start, end);
    }
    const pts = [...points.map(xz), ...c];
    return shape === 'path' ? pathRing(pts) : pts;
  }

  /** A shape closed: painted, dug and filled, or built on. */
  /** `felt`: the points under the pointer as it was drawn ([x, y, z]: what it was drawn on). */
  function finishShape(ring, felt = points) {
    ring = ring.map(([x, z]) => [r2(x), r2(z)]);
    if (ring.length < 3 || Math.abs(area(ring)) < 0.5) { toast('Too small: draw it bigger'); return; }
    if (tool === 'paint') {
      // Over whatever it was drawn on: a lawn or a pavement (as a patch always lies), or a street (just over it).
      const over = Math.max(0, ...felt.map(([x, y, z]) => y - groundAt(x, z)));
      // (Well over it, on a bridge's deck or a roof: on the plane through the points it was drawn on.)
      const lift = over >= 0.7 ? { plane: planeOf(felt) } : over > 0.17 ? { lift: +(over + 0.02).toFixed(3) } : {};
      push({ kind: 'paint', material: material.value, ring, ...lift }, (e) => live.paint(e, edits.filter((x) => x.kind === 'paint').length - 1));
      toast(`Painted: ${material.selectedOptions[0].textContent}`);
    } else if (tool === 'water') {
      const level = Math.min(...ring.map(([x, z]) => groundAt(x, z))) - 0.3;
      push({ kind: 'water', ring, level: r2(level) }, (e) => live.pond(e));
      toast('Pond dug');
    } else if (tool === 'building') {
      push({ kind: 'building', ring, ...kindOf(style.value), height: height.value, ...matsOf(wall, roof, glass) }, (e) => live.building(e, edits));
      said(`Building put up: ${style.selectedOptions[0].textContent}`);
    }
  }
  /** The plane through points [x, y, z] (least squares): [a, b, c], y = ax + bz + c; level, at their mean, if they are in a line. */
  function planeOf(pts) {
    const n = pts.length, mx = pts.reduce((t, p) => t + p[0], 0) / n, my = pts.reduce((t, p) => t + p[1], 0) / n, mz = pts.reduce((t, p) => t + p[2], 0) / n;
    let xx = 0, xz = 0, zz = 0, xy = 0, zy = 0;
    for (const [x, y, z] of pts) { const dx = x - mx, dz = z - mz, dy = y - my; xx += dx * dx; xz += dx * dz; zz += dz * dz; xy += dx * dy; zy += dz * dy; }
    const det = xx * zz - xz * xz;
    if (n < 3 || Math.abs(det) < 1e-6) return [0, 0, +my.toFixed(3)];
    const a = (xy * zz - zy * xz) / det, b = (zy * xx - xy * xz) / det;
    return [+a.toFixed(5), +b.toFixed(5), +(my - a * mx - b * mz).toFixed(3)];
  }
  const area = (r) => r.reduce((s, p, i) => s + p[0] * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * p[1], 0) / 2;
  function finish() {
    if (tool === 'road') {
      if (points.length < 2) { toast('A road needs two points or more'); return; }
      const e = { kind: 'road', class: roadKind.value, line: points.map(xz).map(([x, z]) => [r2(x), r2(z)]), walks: walks.checked };
      if (roadWidth.value > 0) e.width = roadWidth.value;
      if (median.value > 0) { e.median = median.value; e.medianSurface = medianSurface.value; }
      push(e, (x) => live.road(x));
      toast(`Road laid: ${roadKind.selectedOptions[0].textContent}`);
    } else if (TOOLS.find((t) => t[0] === tool)?.[3] === 'shape') finishShape(ringNow(false));
    points = [];
  }
  function undo() {
    if (points.length) { points.pop(); return; }
    pick(null);
    const e = edits.pop();
    if (!e) return;
    const u = undos.get(e);
    undos.delete(e);
    if (u) u();
    redoable.push(e);
    save();
    toast(`Undone: ${e.kind}${u ? '' : ' (made before the last Rebuild: Rebuild to see it go)'}`);
  }
  /** Makes the last edit undone again (Ctrl+Y, or Ctrl+Shift+Z). */
  function redo() {
    const e = redoable.pop();
    if (!e) { toast('Nothing to redo'); return; }
    redoing = true;
    try { push(e, makers.get(e) ?? null); } finally { redoing = false; }
    said(`Redone: ${e.kind}`);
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
  function pickRoad(x, z) {
    let best = null;
    for (const [k, line, w] of roads()) {
      for (let i = 0; i < line.length - 1; i++) {
        const [ax, az] = line[i], [bx, bz] = line[i + 1], dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2));
        const dd = Math.hypot(x - ax - dx * t, z - az - dz * t) - w / 2;
        if (dd < 1.5 && (!best || dd < best.d)) best = { key: k, line, w, d: dd };
      }
    }
    return best;
  }
  function pickTree(x, z) {
    let best = null;
    for (const t of trees()) { const d = Math.hypot(t.x - x, t.z - z); if (d < 4 && (!best || d < best.d)) best = { x: t.x, z: t.z, d }; }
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
    const e = { kind: 'style', of: sel.id, ...(pickHeight.value !== sel.h0 ? { height: pickHeight.value } : {}), ...kindOf(pickStyle.value), ...matsOf(pickWall, pickRoof, pickGlass) };
    if (Object.keys(e).length <= 2) { toast('Nothing changed'); return; }
    push(e, (x) => live.building(x, edits));
    if (e.height) sel.h0 = e.height;
    said('Restyled');
  }
  function removePicked() {
    if (!sel) return;
    push({ kind: 'remove', of: sel.id, ring: sel.ring }, (e) => live.building(e, edits));
    said('Building removed');
    pick(null);
  }
  /**
   * An edit to the board picked: its words, slid, raised or lowered (folded into the last edit if that only moved it
   * too), or taken down.
   */
  function signEdit(change) {
    if (!selSign) return;
    const last = edits.at(-1), moving = !change.remove && change.text == null;
    if (moving && last?.kind === 'sign' && last.of === selSign.of && last.name === selSign.key && undos.has(last) && last.text == null && !last.remove) {
      redoable.length = 0;
      undos.get(last)?.();
      if (change.dt) last.dt = r2((last.dt ?? 0) + change.dt);
      if (change.dy) last.dy = r2((last.dy ?? 0) + change.dy);
      const u = live.sign(last, edits);
      if (u) undos.set(last, u); else undos.delete(last);
      save();
      return;
    }
    push({ kind: 'sign', of: selSign.of, name: selSign.key, ...change }, (x) => live.sign(x, edits));
    if (change.remove) said('Board taken down');
  }
  signText.addEventListener('keydown', (ev) => {
    if (ev.code !== 'Enter' || !selSign) return;
    ev.preventDefault();
    signEdit({ text: signText.value.trim(), signKind: signKind.value });
    signText.blur();
    said('Board changed');
  });

  /** Moves the selected building, folded into the last edit if that moved it too. */
  function shift(dx, dz, dturn = 0) {
    if (!sel) return;
    const last = edits.at(-1);
    if (last?.kind === 'move' && last.of === sel.id && undos.has(last)) {
      redoable.length = 0;
      undos.get(last)?.();
      last.dx = r2(last.dx + dx); last.dz = r2(last.dz + dz); last.turn = +(last.turn + dturn).toFixed(4);
      const u = live.building(last, edits);
      if (u) undos.set(last, u); else undos.delete(last);
      save();
    } else {
      push({ kind: 'move', of: sel.id, dx: r2(dx), dz: r2(dz), turn: dturn, ring: sel.ring }, (e) => live.building(e, edits));
    }
    // The selection follows it.
    const m = edits.at(-1), [cx, cz] = mid(sel.ring0 ??= sel.ring), c = Math.cos(m.turn), s = Math.sin(m.turn);
    sel.ring = sel.ring0.map(([x, z]) => [cx + (x - cx) * c - (z - cz) * s + m.dx, cz + (x - cx) * s + (z - cz) * c + m.dz]);
  }
  const turn = (a) => shift(0, 0, a);

  // ———————————————— the landscape brush, as it is dragged
  const dabsAlong = (from, to, gap) => {
    const out = [], L = Math.hypot(to[0] - from[0], to[1] - from[1]);
    for (let t = gap; t <= L; t += gap) out.push([r2(from[0] + (to[0] - from[0]) * (t / L)), r2(from[1] + (to[1] - from[1]) * (t / L))]);
    return out;
  };
  /** Some more of the stroke: the ground changed under the new dabs at once (the trees cut, with Cut trees). */
  function more(list) {
    if (!list.length) return;
    stroke.dabs.push(...list);
    if (tool === 'cut') { for (const [x, z] of list) stroke.undo.push(live.cutTrees(x, z, size.value)); return; }
    for (const s of live.dabs(stroke.e, list)) if (!stroke.saved.some((t) => t.grid === s.grid)) stroke.saved.push(s);
  }

  // ———————————————— the mouse: a tool's, while one is in hand, and the game's otherwise
  const onCanvas = (ev) => on && tool && ev.button === 0 && host.contains(ev.target) && !panel.contains(ev.target);
  let lastClick = 0;
  // A right click while drawing takes back the last point (and is not the browser's menu).
  const drawing = (ev) => on && tool && host.contains(ev.target) && (points.length || drag);
  addEventListener('contextmenu', (ev) => { if (drawing(ev) || (on && tool && host.contains(ev.target))) ev.preventDefault(); }, true);
  addEventListener('pointerdown', (ev) => {
    if (ev.button === 2 && drawing(ev)) {
      ev.stopImmediatePropagation(); ev.preventDefault();
      if (drag) drag = null; else points.pop();
      return;
    }
    if (!onCanvas(ev)) return;
    ev.stopImmediatePropagation(); ev.preventDefault();
    const kind = TOOLS.find((t) => t[0] === tool)[3];
    const p = toWorld(ev.clientX, ev.clientY);
    cursor = p;
    if (tool === 'select') {
      if (moving && sel) {
        if (p) { const [cx, cz] = mid(sel.ring); shift(p[0] - cx, p[2] - cz); said('Moved'); }
        moving = false;
        return;
      }
      const b = live.buildingAt(ev.clientX, ev.clientY, stage.camera, host.getBoundingClientRect(), shells());
      pick(b);
      if (!b) toast('No building there');
      return;
    }
    // The eyedropper (or Alt+click with Paint or the paint can): the surface under the pointer, to paint with.
    if (tool === 'dropper' || (ev.altKey && (tool === 'paint' || tool === 'fill'))) {
      const at = live.surfaceAt(ev.clientX, ev.clientY, stage.camera, host.getBoundingClientRect());
      if (!at) { toast('Nothing there'); return; }
      take(at.material);
      if (tool === 'dropper') setTool(before ?? 'paint');
      return;
    }
    if (tool === 'sign') {
      const hit = live.ownerAt(ev.clientX, ev.clientY, stage.camera, host.getBoundingClientRect());
      const own = hit?.owner ?? '';
      if (own.includes('#sign:')) {
        // A board: picked, its words in the box.
        const at = own.indexOf('#sign:');
        selSign = { of: own.slice(0, at), key: own.slice(at + 6) };
        const s = live.boardNow(selSign.of, selSign.key);
        signText.value = s?.name ?? '';
        if (s?.kind) signKind.value = s.kind;
        toast(`Board: ${signText.value}`);
        return;
      }
      // A building's wall: a board put up there.
      const b = live.buildingAt(ev.clientX, ev.clientY, stage.camera, host.getBoundingClientRect(), shells());
      if (!b || !hit) { toast('Click a board, or a building’s wall to put one up'); return; }
      const text = signText.value.trim() || 'New sign';
      const at = live.newBoard(b.id, hit.point, text);
      if (!at) { toast('No wall there long enough for a board'); return; }
      const e = push({ kind: 'newsign', of: b.id, text, signKind: signKind.value, ...at }, (x) => live.sign(x, edits));
      selSign = { of: b.id, key: e.id };
      said(`Board put up: ${text}`);
      return;
    }
    if (tool === 'fill') {
      // One fill at a time (a click while one is being worked out waits for it), and after a frame, so the page says
      // what it is doing rather than freezing.
      if (filling) return;
      filling = true;
      toast('Filling…');
      const [cx, cy, rect, mat, name] = [ev.clientX, ev.clientY, host.getBoundingClientRect(), material.value, material.selectedOptions[0].textContent];
      setTimeout(() => {
        try {
          const at = live.surfaceAt(cx, cy, stage.camera, rect);
          if (!at) { toast('Nothing there'); return; }
          const r = live.region(at, reach.value);
          if (!r) { toast('Could not find its edge'); return; }
          push({ kind: 'paint', material: mat, rings: r.rings, lift: +r.lift.toFixed(3) }, (e) => live.paint(e, edits.filter((x) => x.kind === 'paint').length - 1));
          toast(`Filled ${materialName(at.material)} with ${name}`);
        } finally { filling = false; }
      }, 30);
      return;
    }
    if (!p) return;
    if (tool === 'level' && ev.altKey) { target.set(r2(p[1])); toast(`Level to ${r2(p[1])} m`); return; }
    if (kind === 'brush') {
      const e = { kind: 'terrain', op: tool, r: size.value, strength: tool === 'raise' || tool === 'lower' ? strength.value : Math.min(1, strength.value) };
      if (tool === 'flatten') e.target = r2(groundAt(p[0], p[2]));
      if (tool === 'level') e.target = target.value;
      stroke = { e, dabs: [], saved: [], undo: [] };
      more([[r2(p[0]), r2(p[2])]]);
      return;
    }
    if (kind === 'shape' && ['rect', 'circle', 'lasso'].includes(shape)) { drag = { start: xz(p), pts: [xz(p)], felt: [p] }; return; }
    if (kind === 'shape' || kind === 'line') {
      const now = performance.now();
      if (now - lastClick < 300 && points.length >= (kind === 'line' || shape === 'path' ? 2 : 3)) { finish(); lastClick = 0; return; }
      lastClick = now;
      points.push(p);
      return;
    }
    if (tool === 'tree') {
      push({ kind: 'tree', x: r2(p[0]), z: r2(p[2]), h: treeH.value, r: r2(treeH.value * 0.32), conifer: conifer.checked },
        (e) => live.plantTree([e.x, e.z, e.h, e.r, e.conifer ? 1 : 0, 92, 120, 70]).remove);
      toast('Tree planted');
    } else if (tool === 'unroad') {
      // The road clicked, exactly (what it drew is noted as its own), or failing that the nearest.
      const hit = live.ownerAt(ev.clientX, ev.clientY, stage.camera, host.getBoundingClientRect());
      let r = null;
      if (hit?.owner?.startsWith('road:')) {
        const key = hit.owner.slice(5);
        for (const [k, line, w] of roads()) if (k === key) { r = { key, line, w }; break; }
      }
      r ??= pickRoad(p[0], p[2]);
      if (!r) { toast('No road there'); return; }
      push({ kind: 'unroad', key: r.key, line: r.line }, () => live.unroad(r.line, r.w, r.key));
      toast('Road taken away');
    } else if (tool === 'treemove') {
      if (!treeFrom) {
        // The tree clicked, exactly (its crown or its trunk), or failing that the nearest.
        const hit = live.ownerAt(ev.clientX, ev.clientY, stage.camera, host.getBoundingClientRect());
        const at = hit?.owner?.startsWith('tree:') ? hit.owner.slice(5).split(',').map(Number) : null;
        const t = at ? { x: at[0], z: at[1] } : pickTree(p[0], p[2]);
        if (!t) { toast('No tree there'); return; }
        treeFrom = [r2(t.x), r2(t.z)];
        toast('Now click where it is to go');
      } else {
        push({ kind: 'treemove', from: treeFrom, to: [r2(p[0]), r2(p[2])] }, (e) => live.moveTree(e.from, e.to));
        treeFrom = null;
        toast('Tree moved');
      }
    }
  }, true);
  addEventListener('pointermove', (ev) => {
    if (!on) return;
    if (host.contains(ev.target)) cursor = tool ? toWorld(ev.clientX, ev.clientY) : null;
    if (!stroke && !drag) return;
    ev.stopImmediatePropagation();
    if (!cursor) return;
    if (stroke) {
      const last = stroke.dabs.at(-1), gap = Math.max(1, stroke.e.r ?? size.value) / 3;
      more(dabsAlong(last, xz(cursor), gap));
    } else if (shape === 'lasso') {
      const last = drag.pts.at(-1);
      if (Math.hypot(cursor[0] - last[0], cursor[2] - last[1]) > 0.75) { drag.pts.push(xz(cursor)); drag.felt.push(cursor); }
    }
  }, true);
  addEventListener('pointerup', (ev) => {
    if (stroke) {
      ev.stopImmediatePropagation();
      const s = stroke;
      stroke = null;
      if (tool === 'cut') {
        // The whole stroke one edit (its dabs' circles), taken back together; and cut again, redone.
        push({ kind: 'cut', pts: s.dabs, r: size.value }, () => () => { for (const u of s.undo.reverse()) u(); },
          (e) => { const us = e.pts.map(([x, z]) => live.cutTrees(x, z, e.r)); return () => { for (const u of us.reverse()) u(); }; });
        return;
      }
      // (Made already as it was dragged; made again from its dabs, redone.)
      push({ ...s.e, dabs: s.dabs }, () => () => live.restore(s.saved), (e) => { const saved = live.dabs(e, e.dabs); return () => live.restore(saved); });
      return;
    }
    if (drag) {
      ev.stopImmediatePropagation();
      const ring = ringNow(true), felt = [...drag.felt, ...(cursor ? [cursor] : [])];
      drag = null;
      finishShape(ring, felt);
    }
  }, true);
  addEventListener('dblclick', (ev) => { if (onCanvas(ev)) ev.stopImmediatePropagation(); }, true);
  addEventListener('keydown', (ev) => {
    const typing = ev.target instanceof HTMLInputElement || ev.target instanceof HTMLTextAreaElement || ev.target instanceof HTMLSelectElement;
    // In the panel's lists and sliders, Escape still works (and lets go of them); other keys are theirs. Elsewhere
    // (a text box of the game's own), every key is.
    if (typing && !(panel.contains(ev.target) && ev.code === 'Escape')) return;
    if (typing) ev.target.blur();
    // ` (wherever a layout puts it), ~, or F9.
    if (ev.code === 'Backquote' || ev.key === '`' || ev.key === '~' || ev.code === 'F9') { toggle(); ev.preventDefault(); ev.stopImmediatePropagation(); return; }
    if (!on) return;
    const stop = () => { ev.preventDefault(); ev.stopImmediatePropagation(); };
    if (ev.code === 'Enter' && points.length) { finish(); stop(); }
    else if (ev.code === 'Escape') { if (points.length || treeFrom || moving || drag) { points = []; treeFrom = null; moving = false; drag = null; } else if (sel) pick(null); else setTool(null); stop(); }
    else if ((ev.code === 'KeyY' || (ev.code === 'KeyZ' && ev.shiftKey)) && (ev.ctrlKey || ev.metaKey)) { redo(); stop(); }
    else if (ev.code === 'KeyZ' && (ev.ctrlKey || ev.metaKey)) { undo(); stop(); }
    else if (selSign && tool === 'sign') {
      const step = ev.shiftKey ? 1 : 0.25;
      if (ev.code === 'Delete' || ev.code === 'Backspace') { signEdit({ remove: true }); selSign = null; stop(); }
      else if (ev.code === 'ArrowLeft') { signEdit({ dt: -step }); stop(); }
      else if (ev.code === 'ArrowRight') { signEdit({ dt: step }); stop(); }
      else if (ev.code === 'ArrowUp') { signEdit({ dy: 0.25 }); stop(); }
      else if (ev.code === 'ArrowDown') { signEdit({ dy: -0.25 }); stop(); }
    }
    else if (sel && tool === 'select') {
      // A metre a press (five with Shift), the way the camera looks.
      const { fwd, right } = axes(), step = ev.shiftKey ? 5 : 1;
      if (ev.code === 'Delete' || ev.code === 'Backspace') { removePicked(); stop(); }
      else if (ev.code === 'BracketLeft') { turn(-Math.PI / 12); stop(); }
      else if (ev.code === 'BracketRight') { turn(Math.PI / 12); stop(); }
      else if (ev.code === 'ArrowUp') { shift(fwd[0] * step, fwd[1] * step); stop(); }
      else if (ev.code === 'ArrowDown') { shift(-fwd[0] * step, -fwd[1] * step); stop(); }
      else if (ev.code === 'ArrowLeft') { shift(-right[0] * step, -right[1] * step); stop(); }
      else if (ev.code === 'ArrowRight') { shift(right[0] * step, right[1] * step); stop(); }
    }
  }, true);

  // ———————————————— what is drawn over the game: what is being drawn, the brush, the building selected
  const v = new GFX.Vector3();
  const screen = ([x, y, z]) => {
    const [sx, sy, sz] = toScene(x, y, z);
    v.set(sx, sy, sz).project(stage.camera);
    if (v.z > 1) return null;
    const r = stage.renderer.domElement.getBoundingClientRect();
    return [r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height];
  };
  // On the ground, or at the height the pointer is at (a roof, a deck) where that is higher.
  const flat = (pts, lift = 0.3, y = null) => pts.map(([x, z]) => screen([x, Math.max(groundAt(x, z), y ?? -Infinity) + lift, z])).filter(Boolean);
  const poly = (pts, stroke, fill = 'none', closed = true, w = 2, dash = '') => (pts.length > 1
    ? `<${closed ? 'polygon' : 'polyline'} points="${pts.map((p) => p.map((n) => n.toFixed(1)).join(',')).join(' ')}" fill="${fill}" stroke="${stroke}" stroke-width="${w}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>` : '');
  const circle = (x, z, r, stroke, fill = 'none') => {
    const ring = [];
    for (let k = 0; k < 40; k++) { const a = (k / 40) * Math.PI * 2; ring.push([x + Math.cos(a) * r, z + Math.sin(a) * r]); }
    return poly(flat(ring), stroke, fill);
  };
  const dot = ([x, y, z], color, r = 5) => { const s = screen([x, y + 0.3, z]); return s ? `<circle cx="${s[0]}" cy="${s[1]}" r="${r}" fill="${color}" stroke="#000" stroke-width="1"/>` : ''; };
  function update() {
    if (!on) return;
    let html = '';
    const kind = tool && TOOLS.find((t) => t[0] === tool)[3];
    // What is being drawn.
    if (points.length || drag) {
      const y = points.length ? Math.max(...points.map((p) => p[1])) : null;
      if (kind === 'line') html += poly(flat([...points, ...(cursor ? [cursor] : [])].map(xz), 0.3, y), '#ffd23f', 'none', false, 3);
      else {
        if (shape === 'path') html += poly(flat([...points, ...(cursor ? [cursor] : [])].map(xz), 0.3, y), '#ffd23f', 'none', false, 1, '4 3');
        html += poly(flat(ringNow(true), 0.3, y), '#ffd23f', 'rgba(255,210,63,0.25)');
      }
      html += points.map((p) => dot(p, '#ffd23f', 4)).join('');
    }
    if (kind === 'brush' && cursor) html += circle(cursor[0], cursor[2], size.value, tool === 'cut' ? '#ff5050' : '#78b4ff', 'rgba(120,180,255,0.12)');
    // Where the pointer is: a dot exactly there (what a click would take).
    if (cursor && kind && kind !== 'brush') html += dot(cursor, '#fff', 3);
    if (treeFrom) html += dot([treeFrom[0], groundAt(...treeFrom), treeFrom[1]], '#ffd23f', 7);
    // The board picked: a frame round it.
    if (selSign) {
      // (Its corners as the board is drawn, from its building's foot.)
      const c = live.boardCorners(selSign.of, selSign.key);
      if (c) html += poly(c.map(screen).filter(Boolean), '#ffd23f', 'rgba(255,210,63,0.15)', true, 2);
    }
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
