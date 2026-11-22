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

import BAKED from './city/edits.baked.js';

const STORE = 'grand-rapids.edits';
const VIEW = 'grand-rapids.dev.view';

/** The edits the city is to be built with: the file's, and any this browser has that the file has not. */
export async function loadEdits(base) {
  let file = [];
  try { const r = await fetch(`${base}data/edits.json`, { cache: 'no-store' }); if (r.ok) file = await r.json(); } catch { /* none yet */ }
  let local = [];
  try { local = JSON.parse(localStorage.getItem(STORE) ?? '[]'); } catch { /* private window */ }
  // The edits built into the code (scripts/bake-edits.mjs) first, then the file's and the browser's that are not among them.
  const out = BAKED.map((e) => ({ ...e })), ids = new Set(out.map((e) => e.id));
  for (const e of [...file, ...local]) if (!ids.has(e.id)) { ids.add(e.id); out.push(e); }
  return out;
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
  ['paint', 'Paint', 'Ground', 'shape'], ['spot', 'Paint brush', 'Ground', 'stroke'], ['fill', 'Paint can', 'Ground', 'click'], ['gaps', 'Fill gaps', 'Ground', 'click'], ['dropper', 'Eyedropper', 'Ground', 'click'], ['water', 'Water', 'Ground', 'shape'],
  ['road', 'Road', 'Build', 'line'], ['building', 'Building', 'Build', 'shape'], ['tree', 'Tree', 'Build', 'click'],
  ['select', 'Select', 'Edit', 'click'], ['unroad', 'Delete road', 'Edit', 'click'], ['cut', 'Cut trees', 'Edit', 'brush'],
  ['treemove', 'Move tree', 'Edit', 'click'], ['sign', 'Signs', 'Edit', 'click'],
];
/** How a patch, a pond or a footprint is drawn. */
const SHAPES = [['polygon', 'Polygon'], ['rect', 'Rectangle'], ['circle', 'Circle'], ['lasso', 'Lasso'], ['path', 'Path']];
const SHAPE_HINTS = {
  polygon: 'Click round it; Enter or a double click closes it, a right click takes back a point, Esc starts again. Hold Shift for straight, 45° sides.',
  rect: 'Drag from one corner to the other. Hold Shift for a square.', circle: 'Drag from its middle out to its edge.',
  lasso: 'Drag round it.', path: 'Click along it (as wide as set); Enter finishes it, a right click takes back a point.',
};
const HINTS = {
  raise: 'Drag on the ground to raise it. [ and ] change the brush size.', lower: 'Drag on the ground to lower it, or dig.', smooth: 'Drag to smooth out bumps.',
  flatten: 'Drag: the ground is brought to the height where the stroke started.', level: 'Drag: the ground is brought to the height set. Alt+click samples a height.',
  road: 'Click along the road (hold Shift for straight, 45° runs); Enter or a double click finishes it, a right click takes back a point, Esc starts again.',
  tree: 'Click to plant a tree.', select: 'Click a building. Arrow keys nudge it, [ ] turn it, Delete removes it.',
  spot: 'Drag to paint with the surface chosen, as wide as the brush. Hold Shift for a straight line (Shift+click carries on from where the last stroke ended). [ and ] change the size. Alt+click takes up a surface.',
  gaps: 'Click beside a green sliver (bare grass between a patch, a pavement and a kerb): every thin strip of grass joined to it, no wider than the gap width and as far as the reach, is filled with the surface chosen. Alt+click takes up a surface.',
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
export function createDevMode({ onToggle = () => {}, swatch = () => null, GFX, stage, edits, live, metro, toWorld, groundAt, toScene, view, shells, roads, trees, host, toast = () => {} }) {
  let server = false;
  fetch('./__edits').then((r) => { server = r.ok && /json/.test(r.headers.get('content-type') ?? ''); list(); }).catch(() => {});
  let saving = null;
  const baked = new Set(BAKED.map((e) => e.id));
  // Saved once things settle, not on every click (the whole list each time, a paint can's patches and all, was a
  // spike of memory): to the file under the dev server, else in the browser; and told to the tiles' workers.
  const save = () => {
    list();
    clearTimeout(saving);
    saving = setTimeout(() => {
      // (Not the edits built into the code: they are kept there.)
      const text = JSON.stringify(edits.filter((e) => !baked.has(e.id)));
      // (Under the dev server the file is the store: the browser's copy is let go, or it would bring back an edit
      // undone since, loadEdits() joining the two.)
      if (server) { fetch('./__edits', { method: 'POST', body: text }).catch(() => { server = false; }); try { localStorage.removeItem(STORE); } catch { /* none */ } }
      else { try { localStorage.setItem(STORE, text); } catch { /* full, or private */ } }
      metro?.setEdits(edits);
    }, 400);
  };
  // How to take back each edit made since the city was built (it was made to the city as it stands).
  const undos = new Map();

  // ———————————————— the panel: a toolbox of icons, then the options of the tool in hand, as in a graphics editor
  const style_ = document.createElement('style');
  style_.textContent = `
    .dv{position:fixed;left:12px;bottom:12px;z-index:30;pointer-events:auto;width:312px;max-height:calc(100vh - 24px);display:none;flex-direction:column;
      background:#1b1d22;color:#d9dce3;font:12.5px/1.35 system-ui,sans-serif;border:1px solid #2e323b;border-radius:10px;box-shadow:0 8px 28px rgba(0,0,0,.5);overflow:hidden}
    .dv *{box-sizing:border-box}
    .dv-head{display:flex;align-items:center;gap:8px;padding:8px 10px;background:#23262d;border-bottom:1px solid #2e323b;font-weight:600;letter-spacing:.02em}
    .dv-head svg{color:#7fb0ff}.dv-head small{margin-left:auto;font-weight:400;color:#8b909c}
    .dv-body{overflow:auto;flex:1;scrollbar-width:thin;scrollbar-color:#3a3f4a transparent}
    .dv-sec{padding:8px 10px;border-bottom:1px solid #2a2d35}
    .dv-title{display:flex;align-items:center;gap:6px;margin:0 0 6px;font-size:10.5px;font-weight:600;text-transform:uppercase;letter-spacing:.08em;color:#8b909c}
    .dv-grid{display:grid;grid-template-columns:repeat(6,1fr);gap:4px;margin-bottom:6px}
    .dv-grid:last-child{margin-bottom:0}
    .dv-glabel{grid-column:1/-1;font-size:10px;color:#6f7582;text-transform:uppercase;letter-spacing:.07em;margin-top:2px}
    .dv-tool,.dv-btn{display:flex;align-items:center;justify-content:center;gap:5px;background:#272a32;color:#cfd3dc;border:1px solid #343843;border-radius:7px;cursor:pointer;font:inherit;transition:background .12s,border-color .12s,color .12s}
    .dv-tool{aspect-ratio:1;padding:0}
    .dv-tool:hover,.dv-btn:hover{background:#31353f;border-color:#454b58;color:#fff}
    .dv-tool.on,.dv-btn.on{background:#2f5fa8;border-color:#5b95e6;color:#fff;box-shadow:0 0 0 1px rgba(91,149,230,.35)}
    .dv-btn{padding:5px 8px}
    .dv-btn.wide{flex:1}
    .dv-shapes{display:flex;gap:4px;margin:0 0 8px}.dv-shapes .dv-btn{flex:1;padding:5px 0}
    .dv-row{display:flex;gap:8px;align-items:center;margin:6px 0}
    .dv-row>span{width:78px;flex:none;color:#9aa0ad}
    .dv-row input[type=number]{flex:none;width:62px;text-align:right;font-variant-numeric:tabular-nums;background:#14161a;color:#e6e9ef;border:1px solid #343843;border-radius:6px;padding:3px 4px;font:inherit;-moz-appearance:textfield}
    .dv-row input[type=number]::-webkit-inner-spin-button{display:none}
    .dv-row input[type=number]:focus{outline:none;border-color:#5b95e6}
    .dv input[type=range]{flex:1;min-width:0;accent-color:#5b95e6;height:4px}
    .dv input[type=checkbox]{accent-color:#5b95e6;width:15px;height:15px}
    .dv select,.dv input[type=text]{flex:1;min-width:0;background:#14161a;color:#e6e9ef;border:1px solid #343843;border-radius:6px;padding:4px 6px;font:inherit}
    .dv select:focus,.dv input[type=text]:focus{outline:none;border-color:#5b95e6}
    .dv-hint{display:flex;gap:7px;color:#9aa0ad;font-size:12px;margin-top:6px;padding:6px 8px;background:#14161a;border-radius:6px;border-left:2px solid #5b95e6}
    .dv-actions{display:flex;gap:4px;flex-wrap:wrap}
    .dv-actions .dv-btn{flex:1;min-width:0;white-space:nowrap}
    .dv-foot{padding:6px 10px;background:#23262d;border-top:1px solid #2e323b;color:#8b909c;font-size:11px}
    .dv-opener{position:fixed;right:12px;bottom:64px;z-index:31;pointer-events:auto;display:flex;align-items:center;gap:6px;padding:7px 11px;background:#1b1d22;color:#d9dce3;border:1px solid #343843;border-radius:8px;cursor:pointer;font:600 12.5px system-ui,sans-serif;box-shadow:0 2px 10px rgba(0,0,0,.4)}
    .dv-opener.on{background:#2f5fa8;border-color:#5b95e6;color:#fff}
    .dv-tool svg,.dv-btn svg{flex:none}
    .dv-pick{flex:1;min-width:0}
    .dv-pick>button{width:100%;display:flex;align-items:center;gap:8px;padding:3px 6px 3px 3px;background:#14161a;color:#e6e9ef;border:1px solid #343843;border-radius:6px;cursor:pointer;font:inherit;text-align:left}
    .dv-pick>button:hover,.dv-pick.open>button{border-color:#5b95e6}
    .dv-pick>button span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .dv-sw{width:26px;height:26px;flex:none;border-radius:4px;border:1px solid rgba(255,255,255,.18);background:#3a3f4a center/cover}
    .dv-pop{display:none;margin-top:4px;max-height:260px;overflow:auto;background:#14161a;border:1px solid #343843;border-radius:6px;padding:4px;scrollbar-width:thin;scrollbar-color:#3a3f4a transparent}
    .dv-pick.open .dv-pop{display:block}
    .dv-pop summary{cursor:pointer;padding:4px 2px;font-size:10.5px;font-weight:600;text-transform:uppercase;letter-spacing:.07em;color:#8b909c;list-style:none}
    .dv-pop summary::before{content:'▸ '}.dv-pop details[open]>summary::before{content:'▾ '}
    .dv-tiles{display:flex;flex-direction:column;gap:1px;padding:0 0 6px}
    .dv-tile{display:flex;align-items:center;gap:9px;width:100%;padding:3px 6px 3px 3px;background:none;border:1px solid transparent;border-radius:6px;cursor:pointer;color:#cfd3dc;font:12.5px system-ui,sans-serif;text-align:left;min-width:0}
    .dv-tile .dv-sw{width:30px;height:30px}
    .dv-tile:hover{background:#23262d}
    .dv-tile.on{border-color:#5b95e6;background:#22314a;color:#fff}
    .dv-tile span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .dv-row:has(.dv-pick){align-items:flex-start}.dv-row:has(.dv-pick)>span{padding-top:7px}
  `;
  document.head.append(style_);
  /** 24-px line icons (stroke only), by tool, shape or action. */
  const ICONS = {
    raise: '<path d="M3 19c3-1 4-9 8-9s5 8 10 9"/><path d="M12 3v5M9.5 5.5 12 3l2.5 2.5"/>',
    lower: '<path d="M3 11c3 1 4 9 8 9s5-8 10-9"/><path d="M12 3v5M9.5 5.5 12 8l2.5-2.5" transform="translate(0 0)"/>',
    smooth: '<path d="M3 15c3-8 5-8 9-3s6 3 9-4"/><path d="M3 20h18"/>',
    flatten: '<path d="M3 12h18"/><path d="M4 18l4-4M10 18l4-4M16 18l4-4"/><path d="M12 3v6M9.5 6.5 12 9l2.5-2.5"/>',
    level: '<path d="M3 12h18M3 8h18M3 16h18" stroke-dasharray="3 2"/><path d="M12 5v14M9.5 16.5 12 19l2.5-2.5"/>',
    spot: '<path d="M18.500 3.500a2.100 2.100 0 0 1 3 3L12 16l-4-4z"/><path d="M8 12c-3 0-4.500 1.500-4.500 4 0 1.500-.5 2.500-1.500 3.500 3 1 8 .5 8-4"/>',
    paint: '<path d="M4 20l1-4 10-10 3 3-10 10z"/><path d="m14 6 2-2a1.5 1.5 0 0 1 2 0l1 1a1.5 1.5 0 0 1 0 2l-2 2"/>',
    gaps: '<path d="M3 8h6M15 8h6M3 16h6M15 16h6"/><path d="M9 5v14M15 5v14" stroke-dasharray="2 2"/><path d="M10.500 12h3"/>',
    fill: '<path d="M5 11 11 5l7 7-6 6a2 2 0 0 1-3 0l-4-4a2 2 0 0 1 0-3z"/><path d="M5 11h13"/><path d="M20 16c1 1.5 1.5 2.5 1.5 3.5a1.5 1.5 0 0 1-3 0c0-1 .5-2 1.5-3.5z"/>',
    dropper: '<path d="m15 4 5 5-3 1-1 1-8 8H5v-3l8-8 1-1z"/><path d="m13 6 5 5"/>',
    water: '<path d="M12 3c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11z"/><path d="M9 15a3 3 0 0 0 3 3"/>',
    road: '<path d="M8 3 4 21M16 3l4 18"/><path d="M12 4v3M12 10v4M12 17v3"/>',
    building: '<path d="M5 21V8l7-4 7 4v13z"/><path d="M9 21v-5h6v5M9 11h2M13 11h2"/>',
    tree: '<path d="M12 3c-4 0-6 3-6 6 0 2 1 3 2 4-2 0-3 2-3 3.5S6 20 9 20h6c3 0 4-3 4-3.500S17 13 16 13c1-1 2-2 2-4 0-3-2-6-6-6z"/><path d="M12 20v-5"/>',
    select: '<path d="m5 3 14 8-6 2-2 6z"/>',
    unroad: '<path d="M8 3 4 21M16 3l4 18"/><path d="m9 9 6 6M15 9l-6 6"/>',
    cut: '<circle cx="6" cy="18" r="2.5"/><circle cx="6" cy="6" r="2.5"/><path d="m8 7.500 12 9M8 16.500l12-9"/>',
    treemove: '<path d="M12 3c-3 0-5 2-5 4.500S9 11 12 11s5-1 5-3.500S15 3 12 3z"/><path d="M12 11v3M5 19l3-2.500V21zM19 19l-3-2.500V21z"/><path d="M5 19h14"/>',
    sign: '<rect x="3" y="6" width="18" height="9" rx="1.500"/><path d="M7 10h10M12 15v6"/>',
    polygon: '<path d="m12 3 8 6-3 11H7L4 9z"/>', rect: '<rect x="4" y="6" width="16" height="12" rx="1"/>',
    circle: '<circle cx="12" cy="12" r="8"/>', lasso: '<path d="M12 4c5 0 9 2 9 6s-4 6-9 6-9-2-9-6 4-6 9-6z"/><path d="M8 16c0 3 1 4 3 5"/>',
    path: '<path d="M3 17c4-10 7 2 11-6s4-4 7-6"/><circle cx="3" cy="17" r="1.500"/><circle cx="21" cy="5" r="1.500"/>',
    undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>', redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H10a6 6 0 0 0 0 12h3"/>',
    rebuild: '<path d="M20 12a8 8 0 1 1-2.500-5.800"/><path d="M20 4v5h-5"/>', download: '<path d="M12 4v11M7.500 10.500 12 15l4.500-4.500"/><path d="M4 20h16"/>',
    wrench: '<path d="M14.500 6.500a4 4 0 0 0 5 5L10 21a2.500 2.500 0 0 1-3.500-3.500z"/><path d="M14.500 6.500 17 4l3 3-2.500 2.500"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>', close: '<path d="M6 6l12 12M18 6 6 18"/>',
    apply: '<path d="m5 12 5 5 9-10"/>', move: '<path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/>',
    rotl: '<path d="M4 12a8 8 0 1 0 2.500-5.800"/><path d="M4 4v5h5"/>', rotr: '<path d="M20 12a8 8 0 1 1-2.500-5.800"/><path d="M20 4v5h-5"/>', trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/>',
  };
  const icon = (name, size = 18) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] ?? ''}</svg>`;
  const panel = el('div', { className: 'dv' });
  const row = (...c) => el('div', { className: 'dv-row' }, ...c);
  /** A button: an icon, a label, or both. */
  const button = (text, on, title = '', ic = '', cls = 'dv-btn') => {
    const b = el('button', { title: title || text, className: cls });
    b.innerHTML = `${ic ? icon(ic, cls === 'dv-tool' ? 20 : 15) : ''}${text && cls !== 'dv-tool' ? `<span>${text}</span>` : ''}`;
    b.addEventListener('click', (e) => { e.stopPropagation(); on(); });
    return b;
  };
  /** A list to choose from: [value, label] options, or [group, options] groups of them. */
  const option = ([value, label]) => el('option', { value, textContent: label });
  const select = (options) => el('select', {}, ...options.map((o) => (Array.isArray(o[1]) ? el('optgroup', { label: o[0] }, ...o[1].map(option)) : option(o))));
  const KINDS = [['Kinds', STYLES.map((k) => [k, k])], ['As a landmark looks', LANDMARKS.map((k) => [`look:${k}`, k.length > 30 ? `${k.slice(0, 8)}…` : k])]];
  /** A building's materials, grouped (brick, siding…), with "as designed" first. */
  const mats = (list) => {
    const g = new Map([['Default', [['', '(as designed)']]]]);
    for (const m of list) {
      const k = /^M_(Brick|Siding|Stucco|Shingles)_/.exec(m)?.[1] ?? (/Glass/.test(m) ? 'Glass' : 'Other');
      (g.get(k) ?? g.set(k, []).get(k)).push([m, materialName(m)]);
    }
    return [...g];
  };
  /** A building's kind and materials, as an edit's fields. */
  const kindOf = (v) => (v.startsWith('look:') ? { look: v.slice(5) } : v ? { style: v } : {});
  const matsOf = (w, r, g) => ({ ...(w.value ? { wall: w.value } : {}), ...(r.value ? { roof: r.value } : {}), ...(g.value ? { glass: g.value } : {}) });
  /**
   * A slider with a box beside it to type an exact value in. `log`: the slider runs by ratios (each step a few per cent
   * of the size), fine for the smallest and still quick across the largest, as a brush size needs.
   */
  const slider = (label, min, max, step, value, { log = false } = {}) => {
    const T = 1000, clamp = (v) => Math.min(max, Math.max(min, v));
    const input = el('input', log ? { type: 'range', min: 0, max: T, step: 1 } : { type: 'range', min, max, step, value });
    const out = el('input', { type: 'number', min, max, step: log ? 'any' : step });
    // (Two significant figures where it runs by ratios: 0.05, 0.13, 1.2, 12, 120.)
    const read = () => (log ? clamp(+(min * (max / min) ** (+input.value / T)).toPrecision(2)) : +input.value);
    const show = () => { out.value = String(log ? read() : +input.value); };
    const set = (v) => {
      v = clamp(+v);
      input.value = log ? Math.round((Math.log(v / min) / Math.log(max / min)) * T) : v;
      out.value = String(v);
    };
    // The value kept as it was set or typed (a ratio's slider cannot give back every number), until the slider is moved.
    let held = null;
    input.addEventListener('input', () => { held = null; show(); });
    out.addEventListener('change', () => { if (out.value === '' || Number.isNaN(+out.value)) { show(); return; } held = clamp(+out.value); set(held); out.value = String(held); });
    set(value); held = clamp(+value);
    return { input, set: (v) => { held = clamp(log ? +(+v).toPrecision(2) : +v); set(held); }, get value() { return held ?? read(); }, el: row(el('span', { textContent: label }), input, out) };
  };
  const labelled = (label, input) => row(el('span', { textContent: label }), input);
  /**
   * A surface to choose, as a grid of the surfaces themselves (their textures, as the city draws them) in groups, each
   * with its name: `groups` as for select(). `value`, `label` (the name of the one chosen) and `add(group, [value, label])`.
   */
  function picker(groups) {
    const labels = new Map(), tiles = new Map(), boxes = new Map();
    let value = '';
    const shown = el('span'), face = el('div', { className: 'dv-sw' });
    const head = el('button', { type: 'button' }, face, shown);
    const pop = el('div', { className: 'dv-pop' });
    const root = el('div', { className: 'dv-pick' }, head, pop);
    const paintFace = (node, v) => { const u = v ? swatch(v) : null; node.style.backgroundImage = u ? `url(${u})` : ''; };
    const set = (v) => {
      value = v;
      for (const [k, t] of tiles) t.classList.toggle('on', k === v);
      shown.textContent = labels.get(v) ?? v;
      paintFace(face, v);
    };
    // The swatches of a group are made as it is opened, a few at a time (each is the city's material made, if it was not).
    const fill = (box, names) => {
      let i = 0;
      const step = () => {
        for (let n = 0; n < 6 && i < names.length; n++, i++) paintFace(tiles.get(names[i]).firstChild, names[i]);
        if (i < names.length) setTimeout(step, 0);
      };
      step();
    };
    const tile = (grid, [v, l]) => {
      labels.set(v, l);
      const t = el('button', { type: 'button', className: 'dv-tile', title: l }, el('div', { className: 'dv-sw' }), el('span', { textContent: l }));
      t.addEventListener('click', (e) => { e.stopPropagation(); set(v); root.classList.remove('open'); });
      tiles.set(v, t);
      grid.append(t);
    };
    const group = (title, list, open = false) => {
      const grid = el('div', { className: 'dv-tiles' });
      for (const o of list) tile(grid, o);
      const d = el('details', {}, el('summary', { textContent: title }), grid);
      d.open = open;
      const names = list.map((o) => o[0]);
      d.addEventListener('toggle', () => { if (d.open && !d.dataset.made) { d.dataset.made = 1; fill(grid, names); } });
      boxes.set(title, { d, grid, names });
      pop.append(d);
      return d;
    };
    const flat = groups.every((g) => !Array.isArray(g[1]));
    if (flat) group('', groups, true); else groups.forEach(([title, list]) => group(title, list));
    head.addEventListener('click', (e) => {
      e.stopPropagation();
      root.classList.toggle('open');
      if (root.classList.contains('open')) { // the group the choice is in, open
        const mine = [...boxes.values()].find((b) => b.names.includes(value)) ?? boxes.values().next().value;
        if (mine && ![...boxes.values()].some((b) => b.d.open)) mine.d.open = true;
        mine?.d.scrollIntoView?.({ block: 'nearest' });
      }
    });
    document.addEventListener('pointerdown', (e) => { if (!root.contains(e.target)) root.classList.remove('open'); }, true);
    set(groups.flatMap((g) => (Array.isArray(g[1]) ? g[1] : [g]))[0][0]);
    return {
      el: root,
      get value() { return value; }, set value(v) { set(v); },
      get label() { return labels.get(value) ?? value; },
      has: (v) => labels.has(v),
      /** A surface taken up that is not in the list: in a group of its own, at the top. */
      add(title, o) {
        let b = boxes.get(title);
        if (!b) { group(title, [], true); b = boxes.get(title); pop.prepend(b.d); }
        tile(b.grid, o); b.names.push(o[0]); paintFace(tiles.get(o[0]).firstChild, o[0]);
      },
    };
  }
  const section = (title, ic, ...c) => el('div', { className: 'dv-sec' }, el('div', { className: 'dv-title', innerHTML: `${ic ? icon(ic, 13) : ''}<span>${title}</span>` }), ...c);

  let tool = null, shape = 'polygon';
  const toolButtons = new Map();
  const toolbox = el('div', { className: 'dv-grid' });
  for (const g of [...new Set(TOOLS.map((t) => t[2]))]) {
    toolbox.append(el('div', { className: 'dv-glabel', textContent: g }));
    for (const [id, label] of TOOLS.filter((t) => t[2] === g)) {
      const b = button(label, () => setTool(tool === id ? null : id), label, id, 'dv-tool');
      toolButtons.set(id, b); toolbox.append(b);
    }
  }
  const shapeButtons = new Map(SHAPES.map(([id, label]) => [id, button('', () => setShape(id), label, id)]));
  const shapeBar = el('div', { className: 'dv-shapes' }, ...shapeButtons.values());

  const size = slider('Brush m', 0.05, 120, 0.05, 1, { log: true }), strength = slider('Strength', 0.05, 3, 0.05, 0.4), target = slider('Level to m', -10, 80, 0.1, 10);
  const pathWidth = slider('Path width m', 0.05, 40, 0.05, 3), reach = slider('Reach m', 5, 400, 5, 80), gapWidth = slider('Gap width m', 0.1, 4, 0.05, 1.6);
  const material = picker(PAINTS);
  const roadKind = select(ROADS.map((r) => [r.class, r.label]));
  const walks = el('input', { type: 'checkbox', checked: true });
  const bridge = el('input', { type: 'checkbox' }), rise = slider('Height m', 0, 40, 0.5, 0);
  const roadWidth = slider('Width m', 0, 30, 0.5, 0), median = slider('Median m', 0, 30, 0.5, 0), medianSurface = picker(MEDIANS);
  const style = select(KINDS), wall = picker(mats(WALL_MATERIALS)), roof = picker(mats(ROOF_MATERIALS)), glass = picker(mats(GLASS_MATERIALS));
  const height = slider('Height m', 3, 150, 0.5, 12);
  const treeH = slider('Tree height', 3, 30, 0.5, 12), conifer = el('input', { type: 'checkbox' });
  const signText = el('input', { type: 'text', placeholder: 'The words on the board' });
  const signKind = select([['shop', 'Shop'], ['food', 'Restaurant'], ['drink', 'Bar'], ['venue', 'Venue']]);
  const opts = {
    shape: shapeBar, pathWidth: pathWidth.el, reach: reach.el, gapWidth: gapWidth.el,
    size: size.el, strength: strength.el, target: target.el, material: labelled('Surface', material.el), roadKind: labelled('Kind', roadKind),
    walks: labelled('Sidewalks', walks), bridge: labelled('Bridge / overpass', bridge), rise: rise.el, roadWidth: roadWidth.el, median: median.el, medianSurface: labelled('Median of', medianSurface.el), style: labelled('Style', style), wall: labelled('Walls', wall.el), roof: labelled('Roof', roof.el), glass: labelled('Glass', glass.el), height: height.el,
    treeH: treeH.el, conifer: labelled('Conifer', conifer), signText: labelled('Words', signText), signKind: labelled('Kind', signKind),
  };
  const USES = {
    raise: ['size', 'strength'], lower: ['size', 'strength'], smooth: ['size', 'strength'], flatten: ['size', 'strength'], level: ['size', 'strength', 'target'],
    paint: ['shape', 'pathWidth', 'material'], spot: ['size', 'material'], fill: ['material', 'reach'], gaps: ['material', 'reach', 'gapWidth'], dropper: ['material'], water: ['shape', 'pathWidth'], road: ['roadKind', 'walks', 'bridge', 'rise', 'roadWidth', 'median', 'medianSurface'],
    building: ['shape', 'pathWidth', 'style', 'height', 'wall', 'roof', 'glass'], tree: ['treeH', 'conifer'], select: [], unroad: [], cut: ['size'], treemove: [], sign: ['signText', 'signKind'],
  };
  const hint = el('div', { className: 'dv-hint' });
  const hintText = el('span');
  hint.innerHTML = icon('info', 14);
  hint.append(hintText);
  const optionsTitle = el('span', { textContent: 'Tool options' });
  // The building selected.
  const picked = el('div', { className: 'dv-sec', style: { cssText: 'display:none' } });
  const pickedName = el('span', { textContent: '' });
  const pickStyle = select([['', '(as it is)'], ...KINDS]), pickWall = picker(mats(WALL_MATERIALS)), pickRoof = picker(mats(ROOF_MATERIALS)), pickGlass = picker(mats(GLASS_MATERIALS));
  const pickHeight = slider('Height m', 3, 200, 0.5, 12);
  let moving = false;
  picked.append(el('div', { className: 'dv-title', innerHTML: `${icon('select', 13)}` }), labelled('Style', pickStyle), pickHeight.el, labelled('Walls', pickWall.el), labelled('Roof', pickRoof.el), labelled('Glass', pickGlass.el),
    el('div', { className: 'dv-actions' }, button('Apply', applyStyle, 'Build it as this kind, to this height, in these materials', 'apply'), button('Move', () => { moving = true; toast('Click where it is to go'); }, 'Then click where it is to go', 'move'),
      button('', () => turn(-Math.PI / 12), 'Turn 15° left ([)', 'rotl'), button('', () => turn(Math.PI / 12), 'Turn 15° right (])', 'rotr'), button('Remove', removePicked, 'Take it away (Delete)', 'trash')));
  picked.firstChild.append(pickedName);
  const count = el('div', { className: 'dv-foot' });
  const optsBox = el('div', { className: 'dv-sec' }, el('div', { className: 'dv-title' }, optionsTitle), ...Object.values(opts), hint);
  panel.append(
    el('div', { className: 'dv-head', innerHTML: `${icon('wrench', 16)}<span>Dev mode</span><small>\` to close</small>` }),
    el('div', { className: 'dv-body' },
      section('Tools', '', toolbox), optsBox, picked,
      el('div', { className: 'dv-sec' }, el('div', { className: 'dv-actions' },
        button('Undo', undo, 'Take back the last edit (Ctrl+Z)', 'undo'), button('Redo', redo, 'Make the last edit undone again (Ctrl+Y, Ctrl+Shift+Z)', 'redo'),
        button('Rebuild', rebuild, 'Build the city again with the edits, here', 'rebuild'), button('', download, 'Download edits.json', 'download'), button('Clear', clearEdits, 'Take back every edit (not those built into the code)', 'trash')))),
    count,
  );
  document.body.append(panel);
  // A list or a slider let go of the keys once it is set, so Escape, the arrows and the rest go back to the tools
  // (left with them, Escape went to the list, and the arrows changed it rather than nudging a building).
  panel.addEventListener('change', (e) => { if (e.target.matches?.('select, input')) e.target.blur(); });
  panel.addEventListener('pointerup', (e) => { if (e.target.matches?.('input[type=range], input[type=checkbox], button')) setTimeout(() => e.target.blur(), 0); });
  // A button that is always there, to open and close it (the key is not on every keyboard).
  const opener = el('button', { title: 'Dev mode: edit the city (` or F9)', className: 'dv-opener', innerHTML: `${icon('wrench', 15)}<span>Dev</span>` });
  opener.addEventListener('click', (e) => { e.stopPropagation(); toggle(); });
  opener.addEventListener('pointerdown', (e) => e.stopPropagation());
  document.body.append(opener);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('style', 'position:fixed;inset:0;width:100%;height:100%;z-index:21;pointer-events:none;display:none');
  document.body.append(svg);

  let on = false, points = [], cursor = null, rawCursor = null, shiftNow = false, spot = null, lastSpot = null, sel = null, treeFrom = null, selSign = null, filling = false;
  let stroke = null; // a brush stroke being dragged: { e, dabs, saved }
  let drag = null; // a rectangle, circle or lasso being dragged: { start, pts }
  let before = null; // the tool in hand before the eyedropper
  const sizes = { spot: 1, land: 16 };
  let sizeCat = 'spot';
  function setTool(id) {
    if (id === 'dropper' && tool !== 'dropper') before = tool === 'paint' || tool === 'fill' || tool === 'spot' || tool === 'gaps' ? tool : 'paint';
    tool = id;
    for (const [t, b] of toolButtons) b.classList.toggle('on', t === id);
    optionsTitle.textContent = id ? TOOLS.find((t) => t[0] === id)[1] : 'Tool options';
    optsBox.style.display = id ? '' : 'none';
    const use = new Set(USES[id] ?? []);
    if (shape !== 'path') use.delete('pathWidth');
    for (const [k, e] of Object.entries(opts)) e.style.display = use.has(k) ? '' : 'none';
    const kind = id && TOOLS.find((t) => t[0] === id)[3];
    hintText.textContent = !id ? 'Choose a tool. With none, the mouse moves the game as usual.' : kind === 'shape'
      ? `${SHAPE_HINTS[shape]}${id === 'water' ? ' It is dug out and filled.' : ''}` : HINTS[id];
    // The paint brush and the landscape brushes keep a size of their own (a metre to touch up a patch, sixteen to raise a hill).
    const cat = kind === 'stroke' ? 'spot' : kind === 'brush' || id === 'cut' ? 'land' : sizeCat;
    if (cat !== sizeCat) { sizes[sizeCat] = size.value; size.set(sizes[cat]); sizeCat = cat; }
    points = []; treeFrom = null; moving = false; drag = null; spot = null;
    if (id !== 'select') pick(null);
    if (id !== 'sign') selSign = null;
    host.style.cursor = id ? 'crosshair' : '';
  }
  function setShape(id) {
    shape = id;
    for (const [s, b] of shapeButtons) b.classList.toggle('on', s === id);
    setTool(tool);
  }
  function toggle(v = !on) {
    on = v;
    panel.style.display = on ? 'flex' : 'none';
    svg.style.display = on ? 'block' : 'none';
    opener.classList.toggle('on', on);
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
    if (!material.has(name)) material.add('Taken up', [name, materialName(name)]);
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
  function rectRing(a, b, square = false) {
    const { fwd, right } = axes(), dx = b[0] - a[0], dz = b[1] - a[1];
    let u = dx * right[0] + dz * right[1], v = dx * fwd[0] + dz * fwd[1];
    // (Shift: a square, the longer side's length each way.)
    if (square) { const m = Math.max(Math.abs(u), Math.abs(v)); u = Math.sign(u || 1) * m; v = Math.sign(v || 1) * m; }
    return [a, [a[0] + right[0] * u, a[1] + right[1] * u], [a[0] + right[0] * u + fwd[0] * v, a[1] + right[1] * u + fwd[1] * v], [a[0] + fwd[0] * v, a[1] + fwd[1] * v]];
  }
  function circleRing(c, b) {
    const r = Math.hypot(b[0] - c[0], b[1] - c[1]), n = Math.max(12, Math.min(64, Math.round(r * 1.5)));
    return Array.from({ length: n }, (_, k) => [c[0] + Math.cos((k / n) * Math.PI * 2) * r, c[1] + Math.sin((k / n) * Math.PI * 2) * r]);
  }
  /** A path's outline: its line, as wide as set. */
  const pathRing = (line) => (line.length < 2 ? [] : [...offsetLine(line, pathWidth.value / 2), ...offsetLine(line, -pathWidth.value / 2).reverse()]);
  const xz = (p) => [p[0], p[2]];
  /** With Shift, the point held to the next 45° (to the way the camera looks) from the last one laid, in a polygon, a path or a road. */
  const snap = (p, shift) => {
    if (!p || !shift || drag || !points.length || !tool) return p;
    const k = TOOLS.find((t) => t[0] === tool)?.[3];
    if (k !== 'line' && !(k === 'shape' && (shape === 'polygon' || shape === 'path'))) return p;
    const a = points.at(-1), { fwd, right } = axes(), dx = p[0] - a[0], dz = p[2] - a[2];
    const u = dx * right[0] + dz * right[1], v = dx * fwd[0] + dz * fwd[1], L = Math.hypot(u, v);
    if (L < 1e-6) return p;
    const ang = Math.round(Math.atan2(v, u) / (Math.PI / 4)) * (Math.PI / 4), su = Math.cos(ang) * L, sv = Math.sin(ang) * L;
    return [a[0] + right[0] * su + fwd[0] * sv, p[1], a[2] + right[1] * su + fwd[1] * sv];
  };
  /** The ring being drawn now (with the pointer where it is). */
  function ringNow(withCursor = true) {
    const c = withCursor && cursor ? [xz(cursor)] : [];
    if (drag) {
      if (shape === 'lasso') return [...drag.pts, ...c];
      const end = c[0] ?? drag.start;
      return shape === 'rect' ? rectRing(drag.start, end, shiftNow) : circleRing(drag.start, end);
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
      push({ kind: 'paint', material: material.value, ring, ...liftFor(felt) }, (e) => live.paint(e, edits.filter((x) => x.kind === 'paint').length - 1));
      toast(`Painted: ${material.label}`);
    } else if (tool === 'water') {
      const level = Math.min(...ring.map(([x, z]) => groundAt(x, z))) - 0.3;
      push({ kind: 'water', ring, level: r2(level) }, (e) => live.pond(e));
      toast('Pond dug');
    } else if (tool === 'building') {
      push({ kind: 'building', ring, ...kindOf(style.value), height: height.value, ...matsOf(wall, roof, glass) }, (e) => live.building(e, edits));
      said(`Building put up: ${style.selectedOptions[0].textContent}`);
    }
  }
  /** How a patch drawn on the points [x, y, z] lies: over whatever it was drawn on (a lawn or a pavement, as a patch always lies, or a street, just over it), or on a deck's or roof's plane. */
  function liftFor(felt) {
    const over = Math.max(0, ...felt.map(([x, y, z]) => y - groundAt(x, z)));
    // (Well over it, on a bridge's deck or a roof: on the plane through the points it was drawn on.)
    return over >= 0.7 ? { plane: planeOf(felt) } : over > 0.17 ? { lift: +(over + 0.02).toFixed(3) } : {};
  }
  /** A brush stroke finished: the ground it covered, painted. */
  function finishSpot(s) {
    const made = live.strokeRings(s.pts, size.value);
    if (!made) { toast('Nothing painted'); return; }
    // (A thin line of points sampled for the plane: a long stroke need not all be fitted.)
    const stepN = Math.max(1, Math.floor(s.felt.length / 60)), felt = s.felt.filter((_, i) => i % stepN === 0);
    push({ kind: 'paint', material: material.value, ...(made.parts ? { parts: made.parts } : { rings: made.rings }), ...liftFor(felt) }, (e) => live.paint(e, edits.filter((x) => x.kind === 'paint').length - 1));
    toast(`Painted: ${material.label}`);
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
      // A bridge or an overpass: raised to clear what it crosses (height 0), or held that many metres over the ground.
      if (bridge.checked || rise.value > 0) { e.bridge = true; if (rise.value > 0) e.rise = rise.value; }
      if (median.value > 0) { e.median = median.value; e.medianSurface = medianSurface.value; }
      push(e, (x) => live.road(x));
      toast(`Road laid: ${roadKind.selectedOptions[0].textContent}`);
    } else if (TOOLS.find((t) => t[0] === tool)?.[3] === 'shape') finishShape(ringNow(false));
    points = [];
  }
  function undo() {
    if (points.length) { points.pop(); return; }
    pick(null);
    if (edits.length && baked.has(edits.at(-1).id)) { toast('That edit is built into the code: take it out with `npm run bake -- --remove <id>`'); return; }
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
  /** Every edit not built into the code, taken back (those made since the city was built, at once; the rest at the next Rebuild). */
  function clearEdits() {
    const mine = edits.filter((e) => !baked.has(e.id));
    if (!mine.length) { toast('No edits to clear'); return; }
    if (!confirm(`Clear ${mine.length} edit${mine.length === 1 ? '' : 's'}?\n\nDownload them first if you want to keep them. Edits built into the code (npm run bake) stay.`)) return;
    pick(null); points = []; treeFrom = null; moving = false; drag = null; spot = null; selSign = null;
    let rest = 0;
    // Latest first, as Undo takes them back.
    for (let i = edits.length - 1; i >= 0; i--) {
      const e = edits[i];
      if (baked.has(e.id)) continue;
      const u = undos.get(e);
      undos.delete(e); makers.delete(e);
      if (u) u(); else rest++;
      edits.splice(i, 1);
    }
    redoable.length = 0;
    save();
    toast(`Cleared ${mine.length} edit${mine.length === 1 ? '' : 's'}${rest ? `: ${rest} made before the last Rebuild show gone at the next Rebuild` : ''}`);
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
    pickedName.textContent = `Selected: building ${b.id}`;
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
    shiftNow = ev.shiftKey;
    rawCursor = toWorld(ev.clientX, ev.clientY);
    const p = snap(rawCursor, shiftNow);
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
    if (tool === 'dropper' || (ev.altKey && (tool === 'paint' || tool === 'fill' || tool === 'spot' || tool === 'gaps'))) {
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
    if (tool === 'fill' || tool === 'gaps') {
      // One fill at a time (a click while one is being worked out waits for it), and after a frame, so the page says
      // what it is doing rather than freezing.
      if (filling) return;
      filling = true;
      toast('Filling…');
      const [cx, cy, rect, mat, name] = [ev.clientX, ev.clientY, host.getBoundingClientRect(), material.value, material.label];
      const gaps = tool === 'gaps', gapMax = gapWidth.value, span = reach.value;
      setTimeout(() => {
        try {
          const at = live.surfaceAt(cx, cy, stage.camera, rect);
          if (!at) { toast('Nothing there'); return; }
          const r = live.region(at, span, gaps ? { gaps: true, width: gapMax } : {});
          if (!r) { toast(gaps ? 'No gap there: click right beside a green sliver' : 'Could not find its edge'); return; }
          push({ kind: 'paint', material: mat, ...(r.parts ? { parts: r.parts } : { rings: r.rings }), ...(r.plane ? { plane: r.plane } : { lift: +r.lift.toFixed(3) }) },(e) => live.paint(e, edits.filter((x) => x.kind === 'paint').length - 1));
          toast(gaps ? `Gaps filled with ${name}` : `Filled ${materialName(at.material)} with ${name}`);
        } finally { filling = false; }
      }, 30);
      return;
    }
    if (!p) return;
    if (tool === 'level' && ev.altKey) { target.set(r2(p[1])); toast(`Level to ${r2(p[1])} m`); return; }
    if (kind === 'stroke') {
      // Shift+click carries on in a straight line from where the last stroke ended.
      const from = ev.shiftKey && lastSpot ? lastSpot : null;
      spot = { pts: from ? [from.pt] : [xz(p)], felt: from ? [from.felt, p] : [p] };
      if (from) spot.pts.push(xz(p));
      return;
    }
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
    shiftNow = ev.shiftKey;
    if (host.contains(ev.target)) { rawCursor = tool ? toWorld(ev.clientX, ev.clientY) : null; cursor = snap(rawCursor, shiftNow); }
    if (!stroke && !drag && !spot) return;
    ev.stopImmediatePropagation();
    if (!cursor) return;
    if (spot) {
      // Shift: a straight line from the last point kept, not a path; otherwise each point the pointer passes (a few to the brush's width).
      if (!ev.shiftKey) {
        const last = spot.pts.at(-1);
        if (Math.hypot(cursor[0] - last[0], cursor[2] - last[1]) >= Math.max(0.03, size.value / 6)) { spot.pts.push(xz(cursor)); spot.felt.push(cursor); }
      }
    } else if (stroke) {
      const last = stroke.dabs.at(-1), gap = Math.max(1, stroke.e.r ?? size.value) / 3;
      more(dabsAlong(last, xz(cursor), gap));
    } else if (shape === 'lasso') {
      const last = drag.pts.at(-1);
      if (Math.hypot(cursor[0] - last[0], cursor[2] - last[1]) > 0.75) { drag.pts.push(xz(cursor)); drag.felt.push(cursor); }
    }
  }, true);
  addEventListener('pointerup', (ev) => {
    if (spot) {
      ev.stopImmediatePropagation();
      const s = spot;
      spot = null;
      shiftNow = ev.shiftKey;
      // (Let go with Shift held: a straight line on from the last point.)
      if (cursor && shiftNow) { s.pts.push(xz(cursor)); s.felt.push(cursor); }
      lastSpot = { pt: s.pts.at(-1), felt: s.felt.at(-1) };
      finishSpot(s);
      return;
    }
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
  // Shift pressed or let go while the pointer is still: the shape drawn follows it.
  const shiftKeys = (ev) => { if (ev.key === 'Shift' && shiftNow !== ev.shiftKey) { shiftNow = ev.shiftKey; if (rawCursor) cursor = snap(rawCursor, shiftNow); } };
  addEventListener('keyup', shiftKeys, true);
  addEventListener('keydown', shiftKeys, true);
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
    else if (ev.code === 'Escape') { if (points.length || treeFrom || moving || drag || spot) { points = []; treeFrom = null; moving = false; drag = null; spot = null; } else if (sel) pick(null); else setTool(null); stop(); }
    else if ((ev.code === 'KeyY' || (ev.code === 'KeyZ' && ev.shiftKey)) && (ev.ctrlKey || ev.metaKey)) { redo(); stop(); }
    else if (ev.code === 'KeyZ' && (ev.ctrlKey || ev.metaKey)) { undo(); stop(); }
    else if ((ev.code === 'BracketLeft' || ev.code === 'BracketRight') && ['brush', 'stroke'].includes(TOOLS.find((t) => t[0] === tool)?.[3]) || (tool === 'cut' && (ev.code === 'BracketLeft' || ev.code === 'BracketRight'))) {
      // A tenth bigger or smaller a press (a quarter with Shift), as a brush is in a graphics editor.
      const f = ev.shiftKey ? 1.25 : 1.1;
      size.set(ev.code === 'BracketRight' ? size.value * f : size.value / f);
      stop();
    }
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
    if (spot) {
      // The stroke so far, as wide as the brush (and, with Shift, the straight line it would go on in).
      const path = flat([...spot.pts, ...(shiftNow && cursor ? [xz(cursor)] : [])], 0.3, Math.max(...spot.felt.map((f) => f[1])));
      const a = cursor && screen([cursor[0], cursor[1] + 0.3, cursor[2]]), b = cursor && screen([cursor[0] + size.value, cursor[1] + 0.3, cursor[2]]);
      const px = a && b ? Math.max(2, Math.hypot(a[0] - b[0], a[1] - b[1]) * 2) : 6;
      if (path.length) html += `<polyline points="${path.map((q) => q.map((n) => n.toFixed(1)).join(',')).join(' ')}" fill="none" stroke="rgba(255,210,63,0.4)" stroke-width="${px.toFixed(1)}" stroke-linecap="round" stroke-linejoin="round"/>`;
    }
    if ((kind === 'brush' || kind === 'stroke') && cursor) html += circle(cursor[0], cursor[2], size.value, tool === 'cut' ? '#ff5050' : '#78b4ff', 'rgba(120,180,255,0.12)');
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
