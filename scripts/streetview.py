#!/usr/bin/env python3
"""
Reads what the buildings look like from Mapillary's street-level photographs (CC BY-SA 4.0): for every building in an
area, the photos that look at its walls; in each, the part of the picture its wall fills (its footprint's edges
projected through the camera, the trees, the sky and the windows' dark left out); from those, the wall's colour and
whether it is brick. The photos themselves are not kept.

    python3 scripts/streetview.py eastown          # an area by name (AREAS), or west,south,east,north
    python3 scripts/streetview.py apply            # write what was read into the tiles and downtown's buildings
    python3 scripts/streetview.py eastown --debug  # also draw the walls found on a few photos, to check the aim

Needs a Mapillary access token: in the cloud sessions the network proxy adds it to graph.mapillary.com; elsewhere set
MAPILLARY_TOKEN. What is read goes to .cache/streetview/<area>.json; `apply` gathers every area's.

Each building read gets `photo`: { c: [r, g, b] the wall's colour (sRGB, as seen, so in daylight and a little hazy),
brick: the share of the wall that reads as brick, n: the photos it was read from }.
"""
import io, json, math, os, sys, time, urllib.parse, urllib.request
import numpy as np
from PIL import Image, ImageDraw
import shapely
from shapely.geometry import LineString, Point, Polygon
from shapely.strtree import STRtree

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, '..')
CACHE = os.path.join(ROOT, '.cache', 'streetview')
METRO = os.path.join(ROOT, 'public', 'metro')
DATA = os.path.join(ROOT, 'public', 'data')
LON0, LAT0 = -85.668, 42.964
KX = 111320 * math.cos(math.radians(LAT0))
KZ = 110574
API = 'https://graph.mapillary.com'
TOKEN = os.environ.get('MAPILLARY_TOKEN')

AREAS = {
    'eastown': (-85.640, 42.950, -85.622, 42.962),
    'heritage-hill': (-85.664, 42.952, -85.650, 42.962),
    'east-hills': (-85.652, 42.952, -85.638, 42.962),
    'downtown': (-85.687, 42.954, -85.649, 42.974),
    'creston': (-85.668, 42.985, -85.652, 42.998),
    'jenison': (-85.800, 42.900, -85.780, 42.915),
    'wyoming': (-85.710, 42.900, -85.690, 42.915),
}

CAM_H = 2.0          # the camera's height over the street, metres (a car's roof, a hand held high)
NEAR, FAR = 4, 70    # how near and far a wall is read from
OLDEST = 2014        # photos before this are not used: the city has changed since


def to_m(lon, lat):
    return (lon - LON0) * KX, -(lat - LAT0) * KZ


def get(url, tries=4):
    headers = {'User-Agent': 'city-streetview'}
    if TOKEN and 'graph.mapillary.com' in url:
        headers['Authorization'] = f'OAuth {TOKEN}'
    for k in range(tries):
        try:
            return urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=120).read()
        except Exception as e:
            if k == tries - 1:
                raise
            time.sleep(2 + 3 * k)


def images(bbox):
    """Every photo in the box, from cells small enough for the API to answer."""
    w, s, e, n = bbox
    step = 0.004
    out = {}
    y = s
    while y < n:
        x = w
        while x < e:
            cell = f'{x:.5f},{y:.5f},{min(e, x + step):.5f},{min(n, y + step):.5f}'
            q = urllib.parse.urlencode({'fields': 'id,captured_at,computed_compass_angle,compass_angle,computed_geometry,geometry,camera_type,camera_parameters,is_pano,width,height,thumb_1024_url', 'bbox': cell, 'limit': 2000})
            try:
                for d in json.loads(get(f'{API}/images?{q}')).get('data', []):
                    out[d['id']] = d
            except Exception as ex:
                print(f'cell {cell}: {ex}', file=sys.stderr)
            x += step
        y += step
    return list(out.values())


def load_buildings(bbox):
    """The buildings in the box, from the tiles and downtown: (polygon, height, source file, index in it)."""
    w, s, e, n = bbox
    x0, z1 = to_m(w, s)
    x1, z0 = to_m(e, n)
    index = json.load(open(os.path.join(METRO, 'index.json')))
    T = index['tile']
    files = []
    for t in index['tiles']:
        bx0, bz0 = index['x0'] + t['i'] * T, index['z0'] + t['j'] * T
        if bx0 < x1 + 50 and bx0 + T > x0 - 50 and bz0 < z1 + 50 and bz0 + T > z0 - 50:
            files.append(os.path.join(METRO, f"t{t['i']}_{t['j']}.json"))
    hx0, hz0, hx1, hz1 = index['core']
    out = []
    def add(name, bs):
        for k, b in enumerate(bs):
            ring = b['rings'][0]
            if len(ring) < 4:
                continue
            p = Polygon(ring)
            if not p.is_valid:
                p = p.buffer(0)
            if p.is_empty or p.geom_type != 'Polygon':
                continue
            c = p.centroid
            if not (x0 - 50 < c.x < x1 + 50 and z0 - 50 < c.y < z1 + 50):
                continue
            h = (b.get('measured') or {}).get('height') or b.get('height') or ((b.get('floors') or 0) * 3.4) or (7 if p.area < 300 else 9)
            out.append((p, float(h), name, k))
    for f in files:
        if os.path.exists(f):
            add(os.path.relpath(f, ROOT), json.load(open(f))['buildings'])
    if hx0 < x1 and hx1 > x0 and hz0 < z1 and hz1 > z0:
        add(os.path.relpath(os.path.join(DATA, 'buildings.json'), ROOT), json.load(open(os.path.join(DATA, 'buildings.json'))))
    return out


def wall_pixels(img, cam, heading, f_px, poly, h, others, tree, draw=None, sky=None):
    """The pixels of `img` that show the walls of `poly` (h tall) that face the camera at `cam`, unhidden."""
    W, H = img.shape[1], img.shape[0]
    cx, cz = cam
    ring = list(poly.exterior.coords)
    ccw = poly.exterior.is_ccw
    picked = []
    box = [10**9, 10**9, -1, -1]
    near = FAR
    for a, b in zip(ring, ring[1:]):
        ex, ez = b[0] - a[0], b[1] - a[1]
        L = math.hypot(ex, ez)
        if L < 3:
            continue
        # Outward: to the right of a to b for a ring wound counter-clockwise in (x, z) (z is south, so it is clockwise on a map).
        nx, nz = (ez / L, -ex / L) if ccw else (-ez / L, ex / L)
        mx, mz = (a[0] + b[0]) / 2, (a[1] + b[1]) / 2
        vx, vz = cx - mx, cz - mz
        d = math.hypot(vx, vz)
        if not (NEAR < d < FAR) or (nx * vx + nz * vz) / d < 0.12:
            continue
        near = min(near, d)
        band = (1.4, min(h * 0.7, 5.5)) if h <= 9 else (3.6, min(h - 1, 16))
        if band[1] - band[0] < 0.8:
            continue
        cols = []
        for t in np.linspace(0.15, 0.85, 7):
            px, pz = a[0] + ex * t, a[1] + ez * t
            # In front of it: a little off the wall, so the wall itself does not hide the point.
            qx, qz = px + nx * 0.3, pz + nz * 0.3
            dx, dz = qx - cx, qz - cz
            dist = math.hypot(dx, dz)
            # Bearing from north, clockwise (z is south): atan2(east, north).
            bearing = math.degrees(math.atan2(dx, -dz))
            rel = (bearing - heading + 540) % 360 - 180
            if abs(rel) > 38:
                continue
            ray = LineString([(cx, cz), (qx, qz)])
            hidden = False
            for k in tree.query(ray):
                if others[k] is not poly and others[k].intersects(ray):
                    hidden = True
                    break
            if hidden or poly.intersects(ray):
                continue
            x = W / 2 + f_px * math.tan(math.radians(rel))
            ys = [H / 2 - f_px * (y - CAM_H) / dist for y in band]
            cols.append((x, ys[1], ys[0], H / 2 - f_px * (h - CAM_H) / dist, H / 2 + f_px * CAM_H / dist))
        if len(cols) < 3:
            continue
        span = abs(cols[-1][0] - cols[0][0]) / max(1, len(cols) - 1)
        for x, ytop, ybot, yroof, yfoot in cols:
            x0, x1 = int(max(0, x - span / 2)), int(min(W, x + span / 2))
            y0, y1 = int(max(0, ytop)), int(min(H, ybot))
            if x1 - x0 < 2 or y1 - y0 < 3:
                continue
            block = img[y0:y1, x0:x1]
            if sky is not None:
                block = block[~sky[y0:y1, x0:x1]]
            picked.append(block.reshape(-1, 3))
            box[0] = min(box[0], x0); box[1] = min(box[1], int(max(0, yroof))); box[2] = max(box[2], x1); box[3] = max(box[3], int(min(H, yfoot)))
            if draw is not None:
                draw.rectangle([x0, y0, x1, y1], outline=(255, 0, 255))
    return (np.concatenate(picked), box, near) if picked else None


def sky_of(arr):
    """Where the sky is: in each column, everything above the first sharp edge (a roofline, a cornice, a pole), where
    it is bright. Clouds' edges are soft, a building's sharp, so the edges are looked for in the picture blurred."""
    from PIL import ImageFilter
    lum = np.asarray(Image.fromarray(arr).convert('L').filter(ImageFilter.GaussianBlur(2)), dtype=np.float32)
    grad = np.abs(np.diff(lum, axis=0, prepend=lum[:1]))
    edge = grad > 9
    first = np.where(edge.any(0), edge.argmax(0), lum.shape[0])
    rows = np.arange(lum.shape[0])[:, None]
    return (rows < first[None, :]) & (lum > 95)


def clean(px):
    """Leave out what is not wall: leaves and grass, the sky, glass in shadow, the white of a blown-out sky."""
    r, g, b = px[:, 0].astype(int), px[:, 1].astype(int), px[:, 2].astype(int)
    lum = 0.3 * r + 0.59 * g + 0.11 * b
    leafy = (g > r + 6) & (g > b + 4) & (lum < 200)
    sky = ((b > r + 18) & (lum > 140)) | (lum > 245)
    dark = lum < 28
    return px[~(leafy | sky | dark)]


def brickness(px):
    """The share of pixels that read as brick: red to orange-brown, saturated, neither dark nor light."""
    f = px.astype(np.float32) / 255
    mx, mn = f.max(1), f.min(1)
    sat = (mx - mn) / np.maximum(mx, 1e-6)
    r, g, b = f[:, 0], f[:, 1], f[:, 2]
    hue_red = (r >= g) & (g >= b * 0.9) & ((g - b) < (r - b) * 0.75)
    return float(((hue_red) & (sat > 0.28) & (mx > 0.18) & (mx < 0.82)).mean()) if len(px) else 0.0


def read_area(name, bbox, debug=False):
    t0 = time.time()
    shots = [d for d in images(bbox) if d.get('thumb_1024_url') and not d.get('is_pano') and d.get('camera_type', 'perspective') == 'perspective'
             and time.gmtime(d['captured_at'] / 1000).tm_year >= OLDEST]
    # A drive takes a photo every metre or two: the newest from each spot (6 m) looking each way (45 degrees) will do.
    keep = {}
    for d in shots:
        g = (d.get('computed_geometry') or d.get('geometry'))['coordinates']
        x, z = to_m(g[0], g[1])
        hd = d.get('computed_compass_angle') if d.get('computed_compass_angle') is not None else (d.get('compass_angle') or 0)
        k = (int(x // 6), int(z // 6), int(((hd + 22.5) % 360) // 45))
        if k not in keep or d['captured_at'] > keep[k]['captured_at']:
            keep[k] = d
    print(f'{name}: {len(shots)} photos, {len(keep)} after thinning', file=sys.stderr, flush=True)
    shots = list(keep.values())
    blds = load_buildings(bbox)
    polys = [b[0] for b in blds]
    tree = STRtree(polys)
    print(f'{name}: {len(blds)} buildings', file=sys.stderr, flush=True)
    seen, best = {}, {}
    os.makedirs(os.path.join(CACHE, name + '-debug'), exist_ok=True)
    drawn = 0
    from concurrent.futures import ThreadPoolExecutor
    pool = ThreadPoolExecutor(12)
    def fetch(d):
        try:
            return get(d['thumb_1024_url'])
        except Exception as ex:
            return ex
    blobs = pool.map(fetch, shots)
    for n, (d, blob) in enumerate(zip(shots, blobs)):
        g = (d.get('computed_geometry') or d.get('geometry'))['coordinates']
        cam = to_m(g[0], g[1])
        heading = d.get('computed_compass_angle') if d.get('computed_compass_angle') is not None else d.get('compass_angle')
        if heading is None:
            continue
        near = tree.query(Point(cam).buffer(FAR))
        if not len(near):
            continue
        try:
            if isinstance(blob, Exception):
                raise blob
            im = Image.open(io.BytesIO(blob)).convert('RGB')
        except Exception as ex:
            print(f'photo {d["id"]}: {ex}', file=sys.stderr)
            continue
        arr = np.asarray(im)
        f_px = (d.get('camera_parameters') or [0.85])[0] * max(arr.shape[0], arr.shape[1])
        dbg = ImageDraw.Draw(im) if debug and drawn < 12 else None
        sky = sky_of(arr)
        hit = False
        for k in near:
            p, h, src, idx = blds[k]
            got = wall_pixels(arr, cam, heading, f_px, p, h, polys, tree, dbg, sky)
            if got is None:
                continue
            px, box, near_d = got
            px = clean(px)
            if len(px) < 150:
                continue
            hit = True
            if len(px) > 4000:
                px = px[np.random.default_rng(int(d['id']) % 2**32).choice(len(px), 4000, replace=False)]
            seen.setdefault((src, idx), []).append(px)
            # The best view of it so far (the most wall, nearest): kept as a crop, to look at.
            score = len(px) / max(8.0, near_d)
            if score > best.get((src, idx), (0,))[0]:
                pad = 20
                crop = im.crop((max(0, box[0] - pad), max(0, box[1] - pad), min(arr.shape[1], box[2] + pad), min(arr.shape[0], box[3] + pad))) if dbg is None else Image.fromarray(arr).crop((max(0, box[0] - pad), max(0, box[1] - pad), min(arr.shape[1], box[2] + pad), min(arr.shape[0], box[3] + pad)))
                crop.thumbnail((360, 360))
                best[(src, idx)] = (score, crop, d['id'])
        if dbg is not None and hit:
            im.save(os.path.join(CACHE, name + '-debug', f'{d["id"]}.jpg'))
            drawn += 1
        if n % 100 == 0:
            print(f'{name}: {n}/{len(shots)} photos, {len(seen)} buildings seen', file=sys.stderr, flush=True)
    out = []
    crops = os.path.join(CACHE, name + '-crops')
    os.makedirs(crops, exist_ok=True)
    for (src, idx), parts in seen.items():
        px = np.concatenate(parts)
        c = np.median(px, axis=0)
        key = f"{os.path.basename(src).split('.')[0]}-{idx}"
        best[(src, idx)][1].save(os.path.join(crops, key + '.jpg'), quality=85)
        out.append({'src': src, 'i': idx, 'key': key, 'photo': best[(src, idx)][2], 'c': [int(v) for v in c], 'brick': round(brickness(px), 3), 'n': len(parts), 'px': int(len(px))})
    os.makedirs(CACHE, exist_ok=True)
    json.dump({'bbox': bbox, 'read': out}, open(os.path.join(CACHE, f'{name}.json'), 'w'))
    print(f'{name}: {len(out)} of {len(blds)} buildings read, in {time.time() - t0:.0f}s', file=sys.stderr)


def apply():
    by_file = {}
    for f in sorted(os.listdir(CACHE)):
        if f.endswith('.json'):
            for r in json.load(open(os.path.join(CACHE, f)))['read']:
                by_file.setdefault(r['src'], {})[r['i']] = r
    total = 0
    for src, reads in by_file.items():
        path = os.path.join(ROOT, src)
        data = json.load(open(path))
        bs = data['buildings'] if isinstance(data, dict) else data
        for i, r in reads.items():
            if i < len(bs):
                bs[i]['photo'] = {'c': r['c'], 'brick': r['brick'], 'n': r['n']}
                total += 1
        json.dump(data, open(path, 'w'), separators=(',', ':'))
    print(f'apply: {total} buildings in {len(by_file)} files', file=sys.stderr)


if __name__ == '__main__':
    args = sys.argv[1:]
    if args[:1] == ['apply']:
        apply()
    else:
        name = args[0]
        bbox = AREAS.get(name) or tuple(float(v) for v in name.split(','))
        read_area(name if name in AREAS else 'area', bbox, debug='--debug' in args)
