/**
 * Dev mode (` to open, under `npm run dev` or with ?dev): fixing the city by hand where it is wrong.
 *
 * - Paint: choose a surface, click round a patch of ground (Enter, a double click or Done closes it), and it is laid
 *   with that surface, over the lawns, lots and pavements and under the streets. It shows at once.
 * - Raise, Lower, Flatten: click the ground; a smooth rise or dip of the radius and height set, or the ground within the
 *   radius levelled. The ground is reshaped when the city is next built: Rebuild builds it again, here.
 * - Undo takes back the last edit; the list shows them all.
 *
 * The edits are kept in public/data/edits.json under `npm run dev` (vite.config.js), which the city is built with, so
 * they can be committed; otherwise in the browser, with a button to download the file.
 */
import { Builder } from './city/builder.js';
import { PAINTS, paintPatch } from './city/edits.js';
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

const el = (tag, props = {}, ...children) => {
  const e = Object.assign(document.createElement(tag), props);
  for (const c of children) if (c != null) e.append(c);
  return e;
};

/**
 * `edits`: the list the city was built with (changed in place); `toWorld(px, py)`: the ground's point under a point of
 * the page ([x, y, z] metres) or null; `groundAt(x, z)`; `toScene(x, y, z)`: metres to the scene's units; `view()`:
 * where the camera is now, for Rebuild.
 */
export function createDevMode({ GFX, stage, scene, bounds, painted, edits, toWorld, groundAt, toScene, view, toast = () => {} }) {
  let server = false;
  fetch('./__edits').then((r) => { server = r.ok && /json/.test(r.headers.get('content-type') ?? ''); }).catch(() => {});
  let saving = null;
  const save = () => {
    try { localStorage.setItem(STORE, JSON.stringify(edits)); } catch { /* full, or private */ }
    if (server) { clearTimeout(saving); saving = setTimeout(() => fetch('./__edits', { method: 'POST', body: JSON.stringify(edits) }).catch(() => { server = false; }), 200); }
    list();
  };

  // ———————————————— the panel
  const css = 'position:fixed;left:12px;bottom:12px;z-index:30;pointer-events:auto;background:rgba(18,20,24,0.92);color:#eee;'
    + 'font:13px system-ui,sans-serif;border-radius:10px;padding:10px 12px;width:260px;box-shadow:0 4px 18px rgba(0,0,0,.4);display:none';
  const panel = el('div', { style: { cssText: css } });
  const row = (...c) => el('div', { style: { cssText: 'display:flex;gap:6px;align-items:center;margin:6px 0;flex-wrap:wrap' } }, ...c);
  const button = (text, on, title = '') => {
    const b = el('button', { textContent: text, title, style: { cssText: 'background:#2c3038;color:#eee;border:1px solid #444;border-radius:6px;padding:4px 8px;cursor:pointer;font:inherit' } });
    b.addEventListener('click', (e) => { e.stopPropagation(); on(); });
    return b;
  };
  const TOOLS = [['paint', 'Paint'], ['raise', 'Raise'], ['lower', 'Lower'], ['flatten', 'Flatten']];
  let tool = 'paint';
  const toolButtons = TOOLS.map(([id, label]) => button(label, () => setTool(id)));
  const material = el('select', { style: { cssText: 'flex:1;background:#2c3038;color:#eee;border:1px solid #444;border-radius:6px;padding:3px' } },
    ...PAINTS.map((p) => el('option', { value: p.material, textContent: p.label })));
  const slider = (label, min, max, step, value) => {
    const input = el('input', { type: 'range', min, max, step, value, style: { cssText: 'flex:1' } });
    const out = el('span', { textContent: value, style: { cssText: 'width:34px;text-align:right' } });
    input.addEventListener('input', () => { out.textContent = input.value; });
    return { input, el: row(el('span', { textContent: label, style: { cssText: 'width:62px' } }), input, out) };
  };
  const radius = slider('Radius m', 2, 60, 1, 10), amount = slider('Height m', 0.1, 5, 0.1, 0.5);
  const hint = el('div', { style: { cssText: 'color:#aab;font-size:12px;margin:4px 0;line-height:1.35' } });
  const count = el('div', { style: { cssText: 'color:#aab;font-size:12px;margin-top:6px' } });
  const done = button('Done', () => finishPaint(), 'Close the patch (Enter)');
  const paintRow = row(el('span', { textContent: 'Surface' }), material);
  panel.append(
    el('div', { textContent: 'Dev mode  ·  ` to close', style: { cssText: 'font-weight:600;margin-bottom:4px' } }),
    row(...toolButtons), paintRow, radius.el, amount.el, hint,
    row(done, button('Undo', undo, 'Take back the last edit (Ctrl+Z)'), button('Rebuild', rebuild, 'Build the city again with the edits, here')),
    row(button('Download edits.json', download)), count,
  );
  document.body.append(panel);

  // A layer over the game while a tool is in hand: clicks go to the tool, not the ball. (The wheel still zooms.)
  const layer = el('div', { style: { cssText: 'position:fixed;inset:0;z-index:20;display:none;cursor:crosshair' } });
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('style', 'position:fixed;inset:0;width:100%;height:100%;z-index:21;pointer-events:none;display:none');
  document.body.append(layer, svg);
  layer.addEventListener('wheel', (e) => { stage.renderer.domElement.dispatchEvent(new WheelEvent('wheel', e)); }, { passive: true });

  let on = false, points = [], cursor = null;
  const live = new Map(); // edit id -> its mesh, painted this session
  function setTool(id) {
    tool = id;
    toolButtons.forEach((b, i) => { b.style.background = TOOLS[i][0] === id ? '#4a6fa5' : '#2c3038'; });
    paintRow.style.display = done.style.display = id === 'paint' ? '' : 'none';
    radius.el.style.display = id === 'paint' ? 'none' : '';
    amount.el.style.display = id === 'raise' || id === 'lower' ? '' : 'none';
    hint.textContent = id === 'paint'
      ? 'Click round the patch on the ground; Enter or a double click closes it, Esc starts again. Shows at once.'
      : `Click the ground to ${id} it. The ground changes when the city is rebuilt (Rebuild).`;
    points = [];
  }
  function toggle(v = !on) {
    on = v;
    panel.style.display = layer.style.display = svg.style.display = on ? 'block' : 'none';
    if (on) setTool(tool);
    points = [];
  }
  function list() {
    const paints = edits.filter((e) => e.kind === 'paint').length, ground = edits.length - paints;
    count.textContent = `${edits.length} edits (${paints} painted, ${ground} landscape) · ${server ? 'saved to public/data/edits.json' : 'kept in this browser'}`;
  }
  list();
  setTool('paint');

  const id = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  function showPaint(e) {
    const b = new Builder();
    const order = edits.filter((x) => x.kind === 'paint').indexOf(e);
    paintPatch(b, { heightAt: groundAt }, e, Math.max(0, order));
    const g = cityGroup(GFX, b.finish(), bounds, painted);
    scene.add(g);
    live.set(e.id, g);
  }
  function finishPaint() {
    if (points.length < 3) { toast('A patch needs three points or more'); return; }
    const e = { id: id(), kind: 'paint', material: material.value, ring: points.map(([x, , z]) => [+x.toFixed(2), +z.toFixed(2)]) };
    edits.push(e);
    showPaint(e);
    points = [];
    save();
    toast(`Painted: ${material.selectedOptions[0].textContent}`);
  }
  function undo() {
    if (points.length) { points.pop(); return; }
    const e = edits.pop();
    if (!e) return;
    const g = live.get(e.id);
    if (g) { scene.remove(g); g.traverse((m) => m.geometry?.dispose()); live.delete(e.id); }
    save();
    toast(g || e.kind !== 'paint' ? `Undone: ${e.kind}${e.kind !== 'paint' ? ' (Rebuild to see it)' : ''}` : 'Undone (Rebuild to see it)');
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

  let lastClick = 0;
  layer.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0) return;
    const p = toWorld(ev.clientX, ev.clientY);
    if (!p) return;
    if (tool === 'paint') {
      const now = performance.now();
      if (now - lastClick < 300 && points.length >= 3) { finishPaint(); lastClick = 0; return; }
      lastClick = now;
      points.push(p);
      return;
    }
    const r = +radius.input.value, e = { id: id(), kind: tool, x: +p[0].toFixed(2), z: +p[2].toFixed(2), r };
    if (tool !== 'flatten') e.amount = +amount.input.value;
    edits.push(e);
    save();
    toast(`${tool[0].toUpperCase()}${tool.slice(1)}: ${r} m round. Rebuild to see it.`);
  });
  layer.addEventListener('pointermove', (ev) => { cursor = toWorld(ev.clientX, ev.clientY); });
  addEventListener('keydown', (ev) => {
    if (ev.target instanceof HTMLInputElement || ev.target instanceof HTMLTextAreaElement || ev.target instanceof HTMLSelectElement) return;
    if (ev.code === 'Backquote') { toggle(); ev.preventDefault(); return; }
    if (!on) return;
    if (ev.code === 'Enter' && tool === 'paint') { finishPaint(); ev.preventDefault(); }
    else if (ev.code === 'Escape') { points = []; ev.preventDefault(); }
    else if (ev.code === 'KeyZ' && (ev.ctrlKey || ev.metaKey)) { undo(); ev.preventDefault(); }
  });

  // ———————————————— what is drawn over the game: the patch so far, and the brush under the pointer
  const v = new GFX.Vector3();
  const screen = ([x, y, z]) => {
    const [sx, sy, sz] = toScene(x, y, z);
    v.set(sx, sy, sz).project(stage.camera);
    if (v.z > 1) return null;
    const r = stage.renderer.domElement.getBoundingClientRect();
    return [r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height];
  };
  function update() {
    if (!on) return;
    let html = '';
    if (tool === 'paint' && points.length) {
      const pts = [...points, ...(cursor ? [cursor] : [])].map(screen).filter(Boolean);
      if (pts.length) {
        html += `<polygon points="${pts.map((p) => p.join(',')).join(' ')}" fill="rgba(255,210,63,0.25)" stroke="#ffd23f" stroke-width="2"/>`;
        html += points.map(screen).filter(Boolean).map(([x, y]) => `<circle cx="${x}" cy="${y}" r="4" fill="#ffd23f"/>`).join('');
      }
    } else if (tool !== 'paint' && cursor) {
      const r = +radius.input.value, ring = [];
      for (let k = 0; k < 32; k++) {
        const a = (k / 32) * Math.PI * 2, x = cursor[0] + Math.cos(a) * r, z = cursor[2] + Math.sin(a) * r;
        const s = screen([x, groundAt(x, z), z]);
        if (s) ring.push(s);
      }
      if (ring.length > 2) html += `<polygon points="${ring.map((p) => p.join(',')).join(' ')}" fill="rgba(120,180,255,0.15)" stroke="#78b4ff" stroke-width="2"/>`;
    }
    svg.innerHTML = html;
  }
  return { update, toggle, get on() { return on; } };
}
