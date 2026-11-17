/**
 * What is shown over the city: a minimap that turns with the camera, the whole map (N) to look at and click to
 * go to, the places to go to (T), the street and the neighborhood the ball is in, and how fast it is going.
 *
 * The map (public/metro/map.json, from scripts/metro.py `map`) is drawn once, into a canvas of its own, and the
 * minimap and the big map are cut from that.
 */

/** Metres to a pixel of the drawn map. */
const RES = 10;
/** The minimap's radius, in CSS pixels, and the metres it shows from the middle to the rim. */
const MINI = 84, MINI_REACH = 900;

const COLORS = {
  land: '#20262d', park: '#2c4631', water: '#2d5f8c',
  // motorway, main road, lesser main road, street, river line, stream line
  lines: ['#e89a4c', '#e2cc7d', '#b9bcc2', '#6a717b', '#2d5f8c', '#2d5f8c'],
  widths: [2.6, 2, 1.4, 0.9, 3, 1.2],
};

/** Draws the map into a new canvas: its edge, in metres, is `data.edge`. */
function paint(data) {
  const [x0, z0, x1, z1] = data.edge;
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil((x1 - x0) / RES);
  canvas.height = Math.ceil((z1 - z0) / RES);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = COLORS.land;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const X = (x) => (x - x0) / RES, Z = (z) => (z - z0) / RES;
  const shape = (flat) => {
    ctx.beginPath();
    for (let k = 0; k + 1 < flat.length; k += 2) (k ? ctx.lineTo : ctx.moveTo).call(ctx, X(flat[k]), Z(flat[k + 1]));
  };
  ctx.fillStyle = COLORS.park;
  for (const p of data.parks) { shape(p); ctx.fill(); }
  ctx.fillStyle = COLORS.water;
  for (const p of data.water) { shape(p); ctx.fill(); }
  ctx.lineCap = ctx.lineJoin = 'round';
  // The lesser first, so the main roads are drawn over them.
  for (const kind of [5, 4, 3, 2, 1, 0]) {
    ctx.strokeStyle = COLORS.lines[kind];
    ctx.lineWidth = COLORS.widths[kind];
    ctx.beginPath();
    for (const [k, ...flat] of data.roads) {
      if (k !== kind) continue;
      for (let n = 0; n + 1 < flat.length; n += 2) (n ? ctx.lineTo : ctx.moveTo).call(ctx, X(flat[n]), Z(flat[n + 1]));
    }
    ctx.stroke();
  }
  return canvas;
}

const el = (tag, props = {}, ...children) => {
  const e = Object.assign(document.createElement(tag), props);
  for (const c of children) e.append(c);
  return e;
};

/**
 * `data`: the map, or null (downtown alone: no map, but the places and the speed still).
 * `places`: [{ name, x, z, kind }] to go to. `go(x, z)`: puts the ball there.
 */
export function createHud({ data, places, go, flags = () => [], onDrive = () => {}, players = [], player = null, onPlayer = () => {}, findAddress = null, goAddress = () => {}, onFly = () => {}, onClimb = () => {}, onWaypoint = () => {} }) {
  const root = document.getElementById('overlay');
  const drawn = data ? paint(data) : null;
  const [ex0, ez0] = data ? data.edge : [0, 0];

  // The minimap, top right.
  const mini = el('canvas', { className: 'minimap', title: 'Map (N)' });
  const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
  mini.width = mini.height = Math.round(MINI * 2 * dpr);
  const north = el('span', { className: 'north', textContent: 'N' });
  const miniWrap = el('div', { className: 'mini' }, mini, north);
  if (drawn) root.append(miniWrap);

  // The street, the neighborhood; the speed.
  const street = el('div', { className: 'street' });
  const area = el('div', { className: 'area' });
  const where = el('div', { className: 'where' }, street, area);
  const speed = el('b', { textContent: '0' });
  const boostTag = el('span', { className: 'boost-tag', textContent: 'BOOST' });
  const gauge = el('div', { className: 'gauge' }, speed, el('small', { textContent: 'mph' }), boostTag);
  const waiting = el('div', { className: 'waiting', textContent: 'Building this part of the city…' });
  const boostButton = el('button', { id: 'boost', className: 'boost', textContent: '⚡', ariaLabel: 'Boost' });
  root.append(where, gauge, waiting, boostButton);

  // The buttons under the title.
  const placesButton = el('button', { textContent: 'Places (T)' });
  const mapButton = el('button', { textContent: 'Map (N)' });
  // The flags (flags.js answers F and L; these press them).
  const flagButton = el('button', { textContent: '⚑ Flag (F)', onclick: () => dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyF' })) });
  const flagsButton = el('button', { textContent: 'Flags (L)', onclick: () => dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyL' })) });
  // Drive: keeps the player on the roads (drive.js; main.js holds it there); V presses it.
  const driveButton = el('button', { textContent: '🚗 Drive: off (V)', title: 'Keep to the roads: no flying off the kerb', ariaPressed: 'false', onclick: () => setDrive(!driving) });
  let driving = false;
  function setDrive(on) {
    driving = Boolean(on);
    driveButton.textContent = `🚗 Drive: ${driving ? 'on' : 'off'} (V)`;
    driveButton.setAttribute('aria-pressed', String(driving));
    onDrive(driving);
  }
  // Who you are (H), going to an address (G), flying over the city (B).
  const playerButton = el('button', { textContent: '☻ Player (H)', title: 'Be the marble, the granite rock, Blubber, the man, the woman or the robot', onclick: () => show('players') });
  const addressButton = el('button', { textContent: '⌂ Address (G)', title: 'Go to a street address', onclick: () => show('address') });
  const flyButton = el('button', { textContent: '✈ Fly (B)', title: 'Fly over the city: W A S D to go, X up, Z down', ariaPressed: 'false', onclick: () => setFly(!flying) });
  let flying = false;
  function setFly(on) {
    flying = Boolean(on);
    flyButton.textContent = flying ? '✈ Land (B)' : '✈ Fly (B)';
    flyButton.setAttribute('aria-pressed', String(flying));
    climbPad.classList.toggle('on', flying);
    onFly(flying);
  }
  // Up and down for a finger, while flying (the keys are X and Z).
  const climbPad = el('div', { className: 'climb' },
    el('button', { textContent: '▲', ariaLabel: 'Up' }), el('button', { textContent: '▼', ariaLabel: 'Down' }));
  const [upButton, downButton] = climbPad.children;
  for (const [b, dir] of [[upButton, 1], [downButton, -1]]) {
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); onClimb(dir); });
    for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(ev, () => onClimb(0));
  }
  root.append(climbPad);
  const bar = el('div', { className: 'bar' }, placesButton);
  if (drawn) bar.append(mapButton);
  bar.append(addressButton, playerButton, flyButton, driveButton, flagButton, flagsButton);
  document.getElementById('hud').append(bar);

  // The places: a panel of buttons.
  const list = el('div', { className: 'list' });
  const groups = [['Landmarks', places.filter((p) => p.kind === 'landmark')], ['Grand Rapids', places.filter((p) => p.kind !== 'town' && p.kind !== 'landmark')], ['Around town', places.filter((p) => p.kind === 'town')]];
  for (const [title, ps] of groups) {
    if (!ps.length) continue;
    list.append(el('h3', { textContent: title }));
    const grid = el('div', { className: 'grid' });
    for (const p of [...ps].sort((a, b) => a.name.localeCompare(b.name))) {
      const b = el('button', { textContent: p.name, title: 'Go there' });
      b.addEventListener('click', () => { close(); go(p.x, p.z); });
      const w = el('button', { className: 'wp', textContent: '⚑', title: `Set a waypoint at ${p.name}`, ariaLabel: `Waypoint: ${p.name}` });
      w.addEventListener('click', () => { close(); onWaypoint({ x: p.x, z: p.z, label: p.name }); });
      grid.append(el('div', { className: 'row' }, b, w));
    }
    list.append(grid);
  }
  const panel = el('div', { className: 'panel places' }, el('header', {}, el('b', { textContent: 'Go to…' }), el('button', { className: 'x', textContent: '×', ariaLabel: 'Close', onclick: () => close() })), list);

  // The whole map: click to go there.
  const big = el('canvas', { className: 'big' });
  const bigHint = el('small', { textContent: 'Click to go there · shift-click for a waypoint' });
  const mapPanel = el('div', { className: 'panel map' }, el('header', {}, el('b', { textContent: 'Greater Grand Rapids' }), bigHint, el('button', { className: 'x', textContent: '×', ariaLabel: 'Close', onclick: () => close() })), big);
  // The player: a card for each of the marble, the granite rock, Blubber, the man, the woman and the robot.
  let current = player;
  const cards = new Map();
  const playerGrid = el('div', { className: 'cards' });
  for (const p of players) {
    const card = el('button', { className: 'card', onclick: () => { current = p.id; markPlayer(); close(); onPlayer(p.id); } },
      el('b', { textContent: p.label }), el('small', { textContent: p.blurb }));
    cards.set(p.id, card);
    playerGrid.append(card);
  }
  const markPlayer = () => { for (const [id, c] of cards) c.classList.toggle('on', id === current); playerButton.textContent = `☻ ${players.find((p) => p.id === current)?.label ?? 'Player'} (H)`; };
  markPlayer();
  const playerPanel = el('div', { className: 'panel players' }, el('header', {}, el('b', { textContent: 'Who are you?' }), el('button', { className: 'x', textContent: '×', ariaLabel: 'Close', onclick: () => close() })), playerGrid);

  // An address: type it, pick from what is found.
  const addressInput = el('input', { className: 'addr', type: 'text', placeholder: '11 Monroe Ave NW, Grand Rapids', autocomplete: 'off', spellcheck: false });
  const addressList = el('div', { className: 'results' });
  const addressNote = el('small', { className: 'note', textContent: 'A street address in Kent or Ottawa county, or just a street.' });
  let searchToken = 0;
  async function runSearch() {
    const token = ++searchToken;
    const text = addressInput.value.trim();
    addressList.textContent = '';
    if (!findAddress || !text) { addressNote.textContent = 'A street address in Kent or Ottawa county, or just a street.'; return; }
    addressNote.textContent = 'Looking…';
    let found = [];
    try { found = await findAddress(text); } catch (e) { addressNote.textContent = 'The addresses could not be read.'; return; }
    if (token !== searchToken) return;
    addressNote.textContent = found.length ? '' : 'No such address.';
    for (const r of found) {
      const b = el('button', { className: 'hit', textContent: r.label }, el('small', { textContent: r.kind === 'exact' ? '' : r.kind === 'near' ? 'near' : 'street' }));
      b.addEventListener('click', () => { close(); goAddress(r); });
      const w = el('button', { className: 'wp', textContent: '⚑', title: 'Set a waypoint here', ariaLabel: `Waypoint: ${r.label}` });
      w.addEventListener('click', () => { close(); onWaypoint({ x: r.x, z: r.z, label: r.label }); });
      addressList.append(el('div', { className: 'row' }, b, w));
    }
  }
  let typing = 0;
  addressInput.addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(runSearch, 120); });
  addressInput.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.code === 'Escape') close();
    else if (e.code === 'Enter') { const first = addressList.querySelector('.hit'); if (first) (e.shiftKey ? first.nextElementSibling : first).click(); }
  });
  const addressPanel = el('div', { className: 'panel address' }, el('header', {}, el('b', { textContent: 'Go to an address' }), el('button', { className: 'x', textContent: '×', ariaLabel: 'Close', onclick: () => close() })), el('div', { className: 'body' }, addressInput, addressNote, addressList));
  const toastEl = el('div', { className: 'toast' });
  // The waypoint: an arrow that points to it from where the camera looks, its name and how far.
  let wp = null;
  const wpArrow = el('span', { className: 'arrow', textContent: '▲' });
  const wpText = el('span', { className: 'text' });
  const wpClear = el('button', { className: 'x', textContent: '×', ariaLabel: 'Clear the waypoint', title: 'Clear the waypoint', onclick: () => api.setWaypoint(null) });
  wpClear.addEventListener('click', () => onWaypoint(null));
  const wpChip = el('div', { className: 'waypoint' }, wpArrow, wpText, wpClear);
  root.append(wpChip);
  const far = (m) => (m < 120 ? `${Math.round(m * 3.28084 / 10) * 10} ft` : m < 400 ? `${Math.round(m * 3.28084 / 50) * 50} ft` : `${(m / 1609.34).toFixed(m < 16000 ? 1 : 0)} mi`);
  const shade = el('div', { className: 'shade', onclick: () => close() });
  root.append(shade, panel, mapPanel, playerPanel, addressPanel, toastEl);

  let open = null;
  let last = { x: 0, z: 0 };
  function close() { open = null; for (const e of [shade, panel, mapPanel, playerPanel, addressPanel]) e.classList.remove('on'); }
  function show(which) {
    if (open === which) { close(); return; }
    close();
    if (which === 'map' && !drawn) return;
    open = which;
    shade.classList.add('on');
    ({ map: mapPanel, players: playerPanel, address: addressPanel }[which] ?? panel).classList.add('on');
    if (which === 'map') drawBig();
    if (which === 'address') { addressInput.focus(); runSearch(); }
  }
  placesButton.addEventListener('click', () => show('places'));
  mapButton.addEventListener('click', () => show('map'));
  mini.addEventListener('click', () => show('map'));
  // Keys: T for the places, N for the map, Escape to close either. Not while typing anywhere.
  addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement) return;
    if (e.code === 'KeyT') show('places');
    else if (e.code === 'KeyN') show('map');
    else if (e.code === 'KeyV') setDrive(!driving);
    else if (e.code === 'KeyH') show('players');
    else if (e.code === 'KeyG') { e.preventDefault(); show('address'); }
    else if (e.code === 'KeyB') setFly(!flying);
    else if (e.code === 'Escape' && open) close();
  });

  // The big map's fit to its canvas: metres to CSS pixels.
  let fit = null;
  function drawBig() {
    const r = big.getBoundingClientRect();
    big.width = Math.round(r.width * dpr); big.height = Math.round(r.height * dpr);
    const ctx = big.getContext('2d');
    const k = Math.min(big.width / drawn.width, big.height / drawn.height);
    const ox = (big.width - drawn.width * k) / 2, oy = (big.height - drawn.height * k) / 2;
    fit = { k: k / RES / dpr, ox: ox / dpr, oy: oy / dpr };
    ctx.fillStyle = '#12161b';
    ctx.fillRect(0, 0, big.width, big.height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(drawn, ox, oy, drawn.width * k, drawn.height * k);
    const P = (x, z) => [(fit.ox + (x - ex0) * fit.k) * dpr, (fit.oy + (z - ez0) * fit.k) * dpr];
    ctx.textAlign = 'center';
    // The towns first, then the neighborhoods, each name only where it does not cover one already written.
    const taken = [];
    // (The landmarks are on the list of places, not the map: a building's name is not a place's.)
    for (const p of places.filter((q) => q.kind !== 'landmark').sort((a, b) => (a.kind === 'town' ? 0 : 1) - (b.kind === 'town' ? 0 : 1))) {
      const [px, py] = P(p.x, p.z);
      const town = p.kind === 'town';
      ctx.font = `${town ? 600 : 500} ${(town ? 13 : 11) * dpr}px system-ui, sans-serif`;
      ctx.lineWidth = 3 * dpr; ctx.strokeStyle = 'rgba(10,12,16,0.85)'; ctx.fillStyle = town ? '#fff' : '#e8e2d2';
      ctx.beginPath(); ctx.arc(px, py, 2.2 * dpr, 0, Math.PI * 2); ctx.fill();
      const w = ctx.measureText(p.name).width, h = (town ? 13 : 11) * dpr;
      const box = [px - w / 2 - 2, py - 5 * dpr - h, px + w / 2 + 2, py - 5 * dpr + 3];
      if (taken.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue;
      taken.push(box);
      ctx.strokeText(p.name, px, py - 5 * dpr); ctx.fillText(p.name, px, py - 5 * dpr);
    }
    for (const f of flags()) {
      const [fx, fy] = P(f.point[0], f.point[2]);
      ctx.fillStyle = '#ffd23f'; ctx.strokeStyle = '#000'; ctx.lineWidth = 1.5 * dpr;
      ctx.beginPath(); ctx.moveTo(fx, fy); ctx.lineTo(fx, fy - 12 * dpr); ctx.lineTo(fx + 8 * dpr, fy - 9 * dpr); ctx.lineTo(fx, fy - 6 * dpr); ctx.closePath(); ctx.fill(); ctx.stroke();
    }
    if (wp) {
      const [qx, qy] = P(wp.x, wp.z), r = 9 * dpr;
      ctx.fillStyle = '#ffd23f'; ctx.strokeStyle = '#1a1408'; ctx.lineWidth = 2 * dpr;
      ctx.beginPath(); ctx.moveTo(qx, qy - r); ctx.lineTo(qx + r * 0.7, qy); ctx.lineTo(qx, qy + r); ctx.lineTo(qx - r * 0.7, qy); ctx.closePath(); ctx.fill(); ctx.stroke();
    }
    const [bx, by] = P(last.x, last.z);
    ctx.fillStyle = '#ff5a4f'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2 * dpr;
    ctx.beginPath(); ctx.arc(bx, by, 6 * dpr, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  }
  big.addEventListener('click', (e) => {
    if (!fit) return;
    const r = big.getBoundingClientRect();
    const x = ex0 + (e.clientX - r.left - fit.ox) / fit.k, z = ez0 + (e.clientY - r.top - fit.oy) / fit.k;
    const [, , x1, z1] = data.edge;
    if (x < ex0 || z < ez0 || x > x1 || z > z1) return;
    close();
    const [sx, sz] = nearestStreet(x, z);
    if (e.shiftKey) onWaypoint({ x: sx, z: sz, label: 'Map waypoint' });
    else go(sx, sz);
  });
  addEventListener('resize', () => { if (open === 'map') drawBig(); });

  /** The nearest point on a street (not a highway) to (x, z) metres, to put the ball down on. */
  function nearestStreet(x, z) {
    let best = [x, z], bd = 150 * 150;
    for (const [k, ...f] of data.roads) {
      if (k < 1 || k > 3) continue;
      for (let n = 0; n + 3 < f.length; n += 2) {
        const ax = f[n], az = f[n + 1], dx = f[n + 2] - ax, dz = f[n + 3] - az, l = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l));
        const px = ax + dx * t, pz = az + dz * t, d = (px - x) ** 2 + (pz - z) ** 2;
        if (d < bd) { bd = d; best = [px, pz]; }
      }
    }
    return best;
  }

  /** The neighborhood (x, z) metres is in: the nearest place within reach, else the nearest town. */
  function areaOf(x, z) {
    let near = null, nd = Infinity, town = null, td = Infinity;
    for (const p of places) {
      const d = Math.hypot(p.x - x, p.z - z);
      if (p.kind === 'landmark') continue;
      if (p.kind === 'town') { if (d < td) { td = d; town = p; } } else if (d < nd) { nd = d; near = p; }
    }
    if (near && nd < 1300 && (!town || nd < td)) return near.name;
    return town && td < 4500 ? town.name : 'Greater Grand Rapids';
  }

  let tick = 0;
  const ctx = mini.getContext('2d');
  let api;
  api = {
    boostButton: 'boost',
    /** Whether drive mode (keeping to the roads) is on. */
    get drive() { return driving; },
    setDrive,
    /** Shows the waypoint { x, z, label } (metres) on the minimap, the big map and as the arrow, or clears it (null). */
    setWaypoint(w) { wp = w; wpChip.classList.toggle('on', Boolean(w)); },
    /** Whether the flyover is on. */
    get flying() { return flying; },
    setFly,
    setPlayer(id) { current = id; markPlayer(); },
    /** A line of text over the view for a few seconds. */
    toast(text, ms = 3500) { toastEl.textContent = text; toastEl.classList.add('on'); clearTimeout(toastEl._t); toastEl._t = setTimeout(() => toastEl.classList.remove('on'), ms); },
    bar,
    /**
     * Each frame: the ball at (x, z) metres, `ahead` the way the camera looks ([dx, dz]), `mps` its speed in metres a
     * second, whether it is boosting, whether it waits for the ground under it, and the street it is on.
     */
    update({ x, z, ahead, mps, boosting, wait, streetName }) {
      last = { x, z };
      if (wp) {
        const dx = wp.x - x, dz = wp.z - z, d = Math.hypot(dx, dz);
        // Clockwise from the camera's ahead, as the arrow turns: the forward part and the rightward part of the way to it.
        const fwd = dx * ahead[0] + dz * ahead[1], right = dx * -ahead[1] + dz * ahead[0];
        wpArrow.style.transform = `rotate(${Math.atan2(right, fwd)}rad)`;
        wpText.textContent = `${wp.label} · ${far(d)}`;
      }
      speed.textContent = String(Math.round(mps * 2.23694));
      gauge.classList.toggle('on', boosting);
      waiting.classList.toggle('on', wait);
      if (++tick % 6) return;
      street.textContent = streetName ?? '';
      area.textContent = areaOf(x, z);
      if (!drawn) return;
      // The minimap turns so the way the camera looks is up.
      const W = mini.width, s = W / 2 / (MINI_REACH / RES);
      ctx.save();
      ctx.fillStyle = COLORS.land; ctx.fillRect(0, 0, W, W);
      ctx.translate(W / 2, W / 2);
      const turn = -Math.PI / 2 - Math.atan2(ahead[1], ahead[0]);
      ctx.rotate(turn);
      ctx.scale(s, s);
      ctx.drawImage(drawn, -(x - ex0) / RES, -(z - ez0) / RES);
      // The flags near, as yellow dots.
      for (const f of flags()) {
        const fx = (f.point[0] - x) / RES, fz = (f.point[2] - z) / RES;
        ctx.fillStyle = '#ffd23f';
        ctx.beginPath(); ctx.arc(fx, fz, 4 / s, 0, Math.PI * 2); ctx.fill();
      }
      // The waypoint: a gold diamond, kept to the rim when it is further than the map shows.
      if (wp) {
        let wx = (wp.x - x) / RES, wz = (wp.z - z) / RES;
        const reach = (MINI_REACH / RES) * 0.9, d = Math.hypot(wx, wz);
        if (d > reach) { wx *= reach / d; wz *= reach / d; }
        const r = 7 / s;
        ctx.fillStyle = '#ffd23f'; ctx.strokeStyle = '#1a1408'; ctx.lineWidth = 1.5 / s;
        ctx.beginPath(); ctx.moveTo(wx, wz - r); ctx.lineTo(wx + r * 0.7, wz); ctx.lineTo(wx, wz + r); ctx.lineTo(wx - r * 0.7, wz); ctx.closePath(); ctx.fill(); ctx.stroke();
      }
      ctx.restore();
      // The ball, and the way it looks.
      ctx.fillStyle = 'rgba(255,255,255,0.18)';
      ctx.beginPath(); ctx.moveTo(W / 2, W / 2); ctx.arc(W / 2, W / 2, W * 0.32, -Math.PI / 2 - 0.5, -Math.PI / 2 + 0.5); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#ff5a4f'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2 * dpr;
      ctx.beginPath(); ctx.arc(W / 2, W / 2, 5 * dpr, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      // North, on the rim.
      const R = mini.clientWidth / 2 || MINI, a = turn - Math.PI / 2, rr = R - 11;
      north.style.transform = `translate(${R + Math.cos(a) * rr - 7}px, ${R + Math.sin(a) * rr - 9}px)`;
    },
    /** The neighbourhood the ball was last in. */
    get area() { return area.textContent; },
    /** Whether a panel is open (the ball is not rolled from the keys while it is). */
    get open() { return open !== null; },
  };
  return api;
}
