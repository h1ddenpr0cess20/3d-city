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
export function createHud({ data, places, go, flags = () => [], onDrive = () => {} }) {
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
  const bar = el('div', { className: 'bar' }, placesButton);
  if (drawn) bar.append(mapButton);
  bar.append(driveButton, flagButton, flagsButton);
  document.getElementById('hud').append(bar);

  // The places: a panel of buttons.
  const list = el('div', { className: 'list' });
  const groups = [['Grand Rapids', places.filter((p) => p.kind !== 'town')], ['Around town', places.filter((p) => p.kind === 'town')]];
  for (const [title, ps] of groups) {
    if (!ps.length) continue;
    list.append(el('h3', { textContent: title }));
    const grid = el('div', { className: 'grid' });
    for (const p of [...ps].sort((a, b) => a.name.localeCompare(b.name))) {
      const b = el('button', { textContent: p.name });
      b.addEventListener('click', () => { close(); go(p.x, p.z); });
      grid.append(b);
    }
    list.append(grid);
  }
  const panel = el('div', { className: 'panel places' }, el('header', {}, el('b', { textContent: 'Go to…' }), el('button', { className: 'x', textContent: '×', ariaLabel: 'Close', onclick: () => close() })), list);

  // The whole map: click to go there.
  const big = el('canvas', { className: 'big' });
  const bigHint = el('small', { textContent: 'Click anywhere to go there' });
  const mapPanel = el('div', { className: 'panel map' }, el('header', {}, el('b', { textContent: 'Greater Grand Rapids' }), bigHint, el('button', { className: 'x', textContent: '×', ariaLabel: 'Close', onclick: () => close() })), big);
  const shade = el('div', { className: 'shade', onclick: () => close() });
  root.append(shade, panel, mapPanel);

  let open = null;
  let last = { x: 0, z: 0 };
  function close() { open = null; for (const e of [shade, panel, mapPanel]) e.classList.remove('on'); }
  function show(which) {
    if (open === which) { close(); return; }
    close();
    if (which === 'map' && !drawn) return;
    open = which;
    shade.classList.add('on');
    (which === 'map' ? mapPanel : panel).classList.add('on');
    if (which === 'map') drawBig();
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
    for (const p of [...places].sort((a, b) => (a.kind === 'town' ? 0 : 1) - (b.kind === 'town' ? 0 : 1))) {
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
    go(sx, sz);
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
      if (p.kind === 'town') { if (d < td) { td = d; town = p; } } else if (d < nd) { nd = d; near = p; }
    }
    if (near && nd < 1300 && (!town || nd < td)) return near.name;
    return town && td < 4500 ? town.name : 'Greater Grand Rapids';
  }

  let tick = 0;
  const ctx = mini.getContext('2d');
  return {
    boostButton: 'boost',
    /** Whether drive mode (keeping to the roads) is on. */
    get drive() { return driving; },
    setDrive,
    bar,
    /**
     * Each frame: the ball at (x, z) metres, `ahead` the way the camera looks ([dx, dz]), `mps` its speed in metres a
     * second, whether it is boosting, whether it waits for the ground under it, and the street it is on.
     */
    update({ x, z, ahead, mps, boosting, wait, streetName }) {
      last = { x, z };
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
}
