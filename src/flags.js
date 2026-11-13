/**
 * Flags, for marking what is wrong with the city while rolling round it, as the engine's asset viewer flags its
 * models. F (or the ⚑ button) is a snipping tool: drag a box round the trouble on the screen (or just click), and the
 * picture in it is kept with where it is on the map (metres from the middle of downtown, x east and z south), the
 * street and neighbourhood, the camera, and what you say is wrong. L lists them: go back to one, delete it, copy them
 * all for Claude or download them. They are kept in the browser and, under `npm run dev`, in `flags.json` at the root
 * of the repository (vite.config.js), so they can be committed and read back.
 */

const STORE = 'grand-rapids.flags';
const REASONS = ['Blocked road', 'Sidewalk', 'Floating / raised', 'Gap / hole', 'Building looks wrong', 'Missing', 'Bridge / ramp', 'Texture', 'Other'];

const el = (tag, props = {}, ...children) => {
  const e = Object.assign(document.createElement(tag), props);
  for (const c of children) if (c != null) e.append(c);
  return e;
};

/**
 * `stage`, `GFX`: the engine's; `toWorld(px, py)`: the map's point (metres, [x, y, z]) under a point of the page, or
 * null; `info()`: { street, area, ball: [x, y, z], camera } now; `go(flag)`: takes the ball and the camera back to one;
 * `toScene(x, y, z)`: metres to the scene's units, for the markers.
 */
export function createFlags({ stage, GFX, scene, toWorld, info, go, toScene, onChange = () => {} }) {
  let flags = [];
  try { flags = JSON.parse(localStorage.getItem(STORE) ?? '[]'); } catch { /* private window */ }
  let server = false;
  fetch('./__flags').then((r) => (r.ok && /json/.test(r.headers.get('content-type') ?? '') ? r.json() : null)).then((remote) => {
    if (!Array.isArray(remote)) return;
    server = true;
    // The file is the record; what only this browser has is added to it.
    const ids = new Set(remote.map((f) => f.id));
    flags = [...remote, ...flags.filter((f) => !ids.has(f.id))];
    changed(false);
  }).catch(() => {});
  let saving = null;
  function changed(save = true) {
    if (save) {
      try { localStorage.setItem(STORE, JSON.stringify(flags)); } catch { /* full, or private */ }
      if (server) { clearTimeout(saving); saving = setTimeout(() => fetch('./__flags', { method: 'POST', body: JSON.stringify(flags) }).catch(() => { server = false; }), 300); }
    }
    markers();
    renderList();
    onChange(flags);
  }

  // ———————————————————————————————— the snip
  const root = document.getElementById('overlay');
  const box = el('div', { className: 'snipbox' });
  const hint = el('div', { className: 'sniphint', textContent: 'Drag a box round what is wrong (or click it) · Esc to cancel' });
  const snip = el('div', { className: 'snip' }, box, hint);
  root.append(snip);
  let snipping = false, from = null;
  function startSnip() { if (form.classList.contains('on')) return; snipping = true; snip.classList.add('on'); box.style.display = 'none'; }
  function endSnip() { snipping = false; snip.classList.remove('on'); from = null; }
  snip.addEventListener('pointerdown', (e) => { from = [e.clientX, e.clientY]; box.style.display = 'block'; place(e); snip.setPointerCapture(e.pointerId); });
  snip.addEventListener('pointermove', (e) => { if (from) place(e); });
  snip.addEventListener('pointerup', (e) => {
    if (!from) return;
    let [x0, y0] = from, x1 = e.clientX, y1 = e.clientY;
    if (Math.abs(x1 - x0) < 8 && Math.abs(y1 - y0) < 8) { x0 -= 90; x1 += 90; y0 -= 60; y1 += 60; }
    const rect = [Math.max(0, Math.min(x0, x1)), Math.max(0, Math.min(y0, y1)), Math.min(innerWidth, Math.max(x0, x1)), Math.min(innerHeight, Math.max(y0, y1))];
    endSnip();
    capture(rect);
  });
  const place = (e) => {
    const [x0, y0] = from;
    Object.assign(box.style, { left: `${Math.min(x0, e.clientX)}px`, top: `${Math.min(y0, e.clientY)}px`, width: `${Math.abs(e.clientX - x0)}px`, height: `${Math.abs(e.clientY - y0)}px` });
  };

  /** The picture in the box, and where on the map its middle and its corners are. */
  function capture([x0, y0, x1, y1]) {
    stage.render();
    const src = stage.renderer.domElement, r = src.getBoundingClientRect(), k = src.width / r.width;
    const w = Math.max(2, Math.round((x1 - x0) * k)), h = Math.max(2, Math.round((y1 - y0) * k));
    const scale = Math.min(1, 640 / w);
    const c = el('canvas', { width: Math.round(w * scale), height: Math.round(h * scale) });
    c.getContext('2d').drawImage(src, (x0 - r.left) * k, (y0 - r.top) * k, w, h, 0, 0, c.width, c.height);
    const round = (p) => (p ? p.map((v) => Math.round(v * 10) / 10) : null);
    const centre = round(toWorld((x0 + x1) / 2, (y0 + y1) / 2));
    const corners = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([px, py]) => round(toWorld(px, py)));
    const now = info();
    draft = {
      id: `f${Date.now().toString(36)}`, at: new Date().toISOString(),
      point: centre ?? round(now.ball), corners: corners.every(Boolean) ? corners.map(([x, , z]) => [x, z]) : null,
      street: now.street, area: now.area, ball: round(now.ball), camera: now.camera,
      reasons: [], note: '', image: c.toDataURL('image/jpeg', 0.82),
    };
    openForm();
  }

  // ———————————————————————————————— the form for a new flag
  let draft = null;
  const img = el('img', { className: 'flagimg' });
  const where = el('div', { className: 'flagwhere' });
  const chips = el('div', { className: 'chips' });
  const note = el('textarea', { placeholder: 'What is wrong here?', rows: 3 });
  // Typing here is not rolling the ball (the game hears keys on the window).
  note.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.code === 'Escape') closeForm(); if (e.code === 'Enter' && (e.ctrlKey || e.metaKey)) save.click(); });
  const save = el('button', { className: 'primary', textContent: 'Save flag', onclick: () => { flags.push({ ...draft, note: note.value.trim() }); draft = null; closeForm(); changed(); } });
  const form = el('div', { className: 'panel flagform' },
    el('header', {}, el('b', { textContent: '⚑ Flag this' }), el('button', { className: 'x', textContent: '×', ariaLabel: 'Cancel', onclick: () => closeForm() })),
    el('div', { className: 'flagbody' }, img, where, chips, note, el('div', { className: 'flagactions' }, save, el('button', { textContent: 'Cancel', onclick: () => closeForm() }))));
  root.append(form);
  function openForm() {
    img.src = draft.image;
    const p = draft.point;
    where.textContent = `${draft.street || 'off the streets'} · ${draft.area} · x ${p[0]}, z ${p[2]} (y ${p[1]})`;
    chips.replaceChildren(...REASONS.map((r) => el('button', { textContent: r, onclick: (e) => { const i = draft.reasons.indexOf(r); if (i < 0) draft.reasons.push(r); else draft.reasons.splice(i, 1); e.target.classList.toggle('on', i < 0); } })));
    note.value = '';
    form.classList.add('on');
    setTimeout(() => note.focus(), 0);
  }
  function closeForm() { form.classList.remove('on'); draft = null; }

  // ———————————————————————————————— the list
  const items = el('div', { className: 'flaglist' });
  const status = el('small', {});
  const list = el('div', { className: 'panel flags' },
    el('header', {}, el('b', { textContent: '⚑ Flags' }), status, el('button', { className: 'x', textContent: '×', ariaLabel: 'Close', onclick: () => list.classList.remove('on') })),
    el('div', { className: 'flagtools' },
      el('button', { textContent: 'Copy for Claude', onclick: async (e) => { await navigator.clipboard?.writeText(JSON.stringify(exportFor(false), null, 1)); e.target.textContent = 'Copied'; setTimeout(() => { e.target.textContent = 'Copy for Claude'; }, 1500); } }),
      el('button', { textContent: 'Download JSON (with pictures)', onclick: () => download() }),
      el('button', { textContent: 'New flag (F)', onclick: () => { list.classList.remove('on'); startSnip(); } })),
    items);
  root.append(list);
  function renderList() {
    status.textContent = `${flags.length} · ${server ? 'saved to flags.json' : 'saved in this browser'}`;
    items.replaceChildren(...(flags.length ? [...flags].reverse().map((f) => el('div', { className: 'flagitem' },
      el('img', { src: f.image, onclick: () => { list.classList.remove('on'); go(f); } }),
      el('div', {},
        el('b', { textContent: f.reasons.join(', ') || 'Flagged' }),
        el('div', { textContent: f.note }),
        el('small', { textContent: `${f.street || ''} · ${f.area} · x ${f.point[0]}, z ${f.point[2]}` }),
        el('div', { className: 'flagactions' },
          el('button', { textContent: 'Go there', onclick: () => { list.classList.remove('on'); go(f); } }),
          el('button', { textContent: 'Delete', onclick: () => { flags = flags.filter((g) => g !== f); changed(); } }))))) : [el('div', { className: 'empty', textContent: 'No flags yet. Press F and drag a box round anything that looks wrong.' })]));
  }

  /** The flags as a file for Claude: what to do, then each flag. */
  function exportFor(pictures) {
    return {
      for: 'Claude',
      repo: 'h1ddenpr0cess20/3d-city',
      exportedAt: new Date().toISOString(),
      instructions: 'These spots were flagged while rolling round the city as needing fixes. Coordinates are metres from the middle of downtown (x east, z south, y up above the base height in src/city/config.js), as the city is built in src/city. `point` is the map point under the middle of the box drawn round the trouble, `corners` the map points under its corners, `ball` where the ball was, `camera` the view (yaw, pitch, zoom). For each: find what is built there (the streets, paths, decks and buildings of src/city/world.js, the greater city tiles of src/city/metro.js outside downtown), work out the cause from the note and the reasons, fix it in the code (not just at that spot, if it is a kind of thing that happens elsewhere too), and check with `npm run audit`.',
      count: flags.length,
      flags: flags.map(({ image, ...f }) => (pictures ? { ...f, image } : f)),
    };
  }
  function download() {
    const blob = new Blob([JSON.stringify(exportFor(true), null, 1)], { type: 'application/json' });
    const a = el('a', { href: URL.createObjectURL(blob), download: 'grand-rapids-flags.json' });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // ———————————————————————————————— the markers in the world
  const group = new GFX.Group();
  scene.add(group);
  const red = new GFX.MeshStandardMaterial({ color: new GFX.Color('#ff3b30'), emissive: new GFX.Color('#ff3b30'), emissiveIntensity: 0.6, roughness: 0.5 });
  const pole = new GFX.MeshStandardMaterial({ color: new GFX.Color('#f2f2f2'), roughness: 0.5 });
  const poleGeo = new GFX.CylinderGeometry(0.05, 0.05, 2.4, 6), flagGeo = new GFX.BoxGeometry(0.9, 0.55, 0.05);
  function markers() {
    for (const m of [...group.children]) group.remove(m);
    for (const f of flags) {
      const [x, y, z] = toScene(...f.point);
      const p = new GFX.Mesh(poleGeo, pole); p.position.set(x, y + 1.2, z);
      const flag = new GFX.Mesh(flagGeo, red); flag.position.set(x + 0.45, y + 2.1, z);
      group.add(p, flag);
    }
  }

  // ———————————————————————————————— keys
  addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement) return;
    if (e.code === 'KeyF') { e.preventDefault(); snipping ? endSnip() : startSnip(); } else if (e.code === 'KeyL') list.classList.toggle('on');
    else if (e.code === 'Escape') { if (snipping) endSnip(); closeForm(); list.classList.remove('on'); }
  });

  changed(false);
  return {
    snip: startSnip,
    open: () => list.classList.add('on'),
    get busy() { return snipping || form.classList.contains('on'); },
    get all() { return flags; },
  };
}
