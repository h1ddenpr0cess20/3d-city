/**
 * Photos from visitors, for making the buildings look more like the real ones. P (or the Photo button) lets you click
 * a building; a form then asks for a photo of it (from the library, or the camera on a phone), what is different, and
 * sends it, with where the building is and what the city looked like on your screen, to the submissions endpoint
 * (server/submissions.js). `npm run brief` gathers what came in into one file to hand to an AI.
 *
 * Where it posts: `./__submit` (the dev server and `npm run serve` answer it), or VITE_SUBMIT_URL at build time.
 */

const ENDPOINT = import.meta.env.VITE_SUBMIT_URL || './__submit';
const CAPTCHA = import.meta.env.VITE_TURNSTILE_SITE_KEY; // Cloudflare Turnstile's site key, if the check is on
const IMPROVE = ['Wall material', 'Color', 'Windows', 'Shop front / entrance', 'Roof', 'Shape / size', 'Height', 'Signs', 'Missing details'];
const el = (tag, props = {}, ...children) => {
  const e = Object.assign(document.createElement(tag), props);
  for (const c of children) if (c != null) e.append(c);
  return e;
};

/** A photo file as a JPEG data URL no more than `side` pixels across (phone photos are huge, and turned by EXIF). */
async function shrink(file) {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  // Small enough to post (Vercel takes 4.5 MB a request, and the base64 is a third bigger): lower the quality, then the size.
  for (const [side, quality] of [[1600, 0.85], [1600, 0.7], [1200, 0.7], [900, 0.6]]) {
    const k = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
    const c = el('canvas', { width: Math.round(bitmap.width * k), height: Math.round(bitmap.height * k) });
    c.getContext('2d').drawImage(bitmap, 0, 0, c.width, c.height);
    const url = c.toDataURL('image/jpeg', quality);
    if (url.length < 3.2e6 || side === 900) { bitmap.close?.(); return url; }
  }
}

/**
 * `stage`: the engine's; `pick(px, py)`: { point: [x, y, z] metres, building: {id, name, height, floors} | null } under a
 * point of the page, or null; `info()`: { street, area, camera } now.
 */
export function createPhotos({ stage, pick, info }) {
  const root = document.getElementById('overlay');

  // ———————————————————————————————— marking the building
  const hint = el('div', { className: 'sniphint', textContent: 'Click the building you have a photo of · Esc to cancel' });
  const layer = el('div', { className: 'snip' }, hint);
  root.append(layer);
  let picking = false;
  const startPick = () => { if (form.classList.contains('on')) return; picking = true; layer.classList.add('on'); };
  const endPick = () => { picking = false; layer.classList.remove('on'); };
  layer.addEventListener('click', (e) => {
    const hit = pick(e.clientX, e.clientY);
    endPick();
    if (!hit) { hint.textContent = 'Click the building you have a photo of · Esc to cancel'; return; }
    stage.render();
    const src = stage.renderer.domElement, scale = Math.min(1, 800 / src.width);
    const c = el('canvas', { width: Math.round(src.width * scale), height: Math.round(src.height * scale) });
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    openForm({ ...hit, ...info(), view: c.toDataURL('image/jpeg', 0.8) });
  });

  // ———————————————————————————————— the form
  let draft = null, photo = null;
  const where = el('div', { className: 'flagwhere' });
  const view = el('img', { className: 'flagimg' });
  const preview = el('img', { className: 'flagimg', hidden: true, alt: 'Your photo' });
  const file = el('input', { type: 'file', accept: 'image/*', className: 'photofile' });
  const chips = el('div', { className: 'chips' });
  const note = el('textarea', { placeholder: 'What is different about the real building? (brick, glass, a green roof, a corner shop…)', rows: 3, maxLength: 1500 });
  const credit = el('input', { type: 'text', placeholder: 'Your name, if you would like a credit (optional)', maxLength: 80 });
  const rights = el('input', { type: 'checkbox' });
  // A field only a bot fills in: off the page, out of the tab order.
  const trap = el('input', { type: 'text', name: 'website', tabIndex: -1, autocomplete: 'off', ariaHidden: 'true', className: 'photobait' });
  const check = el('div', { className: 'photocheck' });
  let opened = 0, captcha = '', widget = null;
  const status = el('div', { className: 'photostatus' });
  const send = el('button', { className: 'primary', textContent: 'Send photo', disabled: true });
  const form = el('div', { className: 'panel flagform photoform' },
    el('header', {}, el('b', { textContent: '📷 Photo of a building' }), el('button', { className: 'x', textContent: '×', ariaLabel: 'Cancel', onclick: () => closeForm() })),
    el('div', { className: 'flagbody' },
      where, view,
      el('label', { className: 'photopick' }, 'Your photo of it: ', file), preview,
      el('div', {}, 'What should change in the city?'), chips, note, credit,
      trap, check,
      el('label', { className: 'photorights' }, rights, ' I took this photo (or it is mine to share), and it may be used to improve the city.'),
      status,
      el('div', { className: 'flagactions' }, send, el('button', { textContent: 'Cancel', onclick: () => closeForm() }))));
  root.append(form);
  const ready = () => { send.disabled = !(photo && rights.checked && !send.dataset.busy); };
  rights.addEventListener('change', ready);
  // Typing here is not rolling the ball (the game hears keys on the window).
  for (const field of [note, credit]) field.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.code === 'Escape') closeForm(); });
  file.addEventListener('change', async () => {
    photo = null; preview.hidden = true; status.textContent = ''; ready();
    const f = file.files?.[0];
    if (!f) return;
    try {
      photo = await shrink(f);
      preview.src = photo; preview.hidden = false;
    } catch { status.textContent = 'That file could not be read as a picture. A JPEG or PNG works.'; }
    ready();
  });
  send.addEventListener('click', async () => {
    send.dataset.busy = '1'; send.disabled = true; status.textContent = 'Sending…';
    try {
      const r = await fetch(ENDPOINT, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          photo, view: draft.view, point: draft.point, building: draft.building, street: draft.street, area: draft.area, camera: draft.camera,
          improve: draft.improve, note: note.value, credit: credit.value, rights: rights.checked,
          website: trap.value, took: Date.now() - opened, captcha,
        }),
      });
      const out = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(out.error || `The city could not take it just now (error ${r.status}).`);
      status.textContent = 'Thank you! It is in.';
      setTimeout(closeForm, 1400);
    } catch (err) {
      status.textContent = String(err.message).startsWith('Failed') ? 'Could not reach the city. Check your connection and try again.' : String(err.message);
    }
    captcha = ''; if (CAPTCHA && widget != null) window.turnstile?.reset(widget);
    delete send.dataset.busy; ready();
  });
  function openForm(d) {
    draft = { ...d, improve: [] };
    photo = null; file.value = ''; preview.hidden = true; note.value = ''; status.textContent = ''; rights.checked = false; ready();
    view.src = d.view;
    const b = d.building;
    where.textContent = `${b?.name || (b ? 'This building' : 'This spot')}${d.street ? ` · ${d.street}` : ''}${d.area ? ` · ${d.area}` : ''}`;
    chips.replaceChildren(...IMPROVE.map((r) => el('button', { textContent: r, onclick: (e) => { const i = draft.improve.indexOf(r); if (i < 0) draft.improve.push(r); else draft.improve.splice(i, 1); e.target.classList.toggle('on', i < 0); } })));
    opened = Date.now(); trap.value = ''; captcha = '';
    if (CAPTCHA) showCheck();
    form.classList.add('on');
  }
  /** Cloudflare Turnstile's box, if a site key was built in. */
  function showCheck() {
    const draw = () => { if (widget != null) window.turnstile.reset(widget); else widget = window.turnstile.render(check, { sitekey: CAPTCHA, theme: 'dark', callback: (t) => { captcha = t; } }); };
    if (window.turnstile) draw();
    else if (!document.getElementById('turnstile')) document.head.append(el('script', { id: 'turnstile', src: 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit', async: true, onload: draw }));
  }
  function closeForm() { form.classList.remove('on'); draft = null; }

  addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement) return;
    if (e.code === 'KeyP') { e.preventDefault(); picking ? endPick() : startPick(); } else if (e.code === 'Escape') { endPick(); closeForm(); }
  });

  return {
    start: startPick,
    get busy() { return picking || form.classList.contains('on'); },
  };
}
