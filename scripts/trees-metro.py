#!/usr/bin/env python3
"""
Plants the metro tiles' trees from the USGS aerial photograph (NAIP, public domain), a tile at a time: the crowns the
photograph shows, dark green against the lawn's lighter green, in the tile's own metres (x east, z south). Forests
come out forested, parks parked, and a street's trees stand where its photograph has them. Written into each tile as
`trees` in scripts/trees.py's format, [x, z, height, radius, kind, r, g, b]; the game plants them in place of its
guessed scatter. (No lidar here: a crown's height is taken from its width.)

    pip install pillow numpy scipy
    python3 scripts/metro.py && python3 scripts/trees-metro.py [workers]
"""
import concurrent.futures as cf, io, json, math, os, sys, time, urllib.parse, urllib.request
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ndi

HERE = os.path.dirname(__file__)
OUT = os.path.join(HERE, '..', 'public', 'metro')
NAIP = 'https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPImagery/ImageServer/exportImage'
LON0, LAT0 = -85.668, 42.964
KX, KZ = 111320 * math.cos(math.radians(LAT0)), 110574
R = 6378137.0
TEXTURE = 7.0  # how rough (the spread of the brightness over 5 m) ground must be to be crowns
PAD = 24  # metres of photograph past each edge, so a crown on the edge is seen whole
merc = lambda lon, lat: (math.radians(lon) * R, math.log(math.tan(math.pi / 4 + math.radians(lat) / 2)) * R)


def fetch(bbox, size):
    q = urllib.parse.urlencode({'bbox': ','.join(map(str, bbox)), 'bboxSR': 3857, 'imageSR': 3857, 'size': f'{size[0]},{size[1]}', 'format': 'png', 'interpolation': 'RSP_BilinearInterpolation', 'f': 'image'})
    for k in range(5):
        try:
            return Image.open(io.BytesIO(urllib.request.urlopen(urllib.request.Request(f'{NAIP}?{q}', headers={'User-Agent': 'city-trees'}), timeout=300).read())).convert('RGB')
        except Exception:
            if k == 4:
                raise
            time.sleep(5 * (k + 1))


def crowns(img, x0, z0, mpp, skip):
    """Trees in a photograph whose top-left is (x0, z0) metres, mpp metres a pixel; `skip` is a mask of pixels that are not ground."""
    im = np.asarray(img, dtype=np.float32)
    r, g, b = im[..., 0], im[..., 1], im[..., 2]
    lum = (r + g + b) / 3
    exg = (2 * g - r - b) / (r + g + b + 1)
    # A crown: green, and darker than a lawn (which is lit flat and bright); a shadowed crown is dark but still green.
    # Crowns are rough (leaves and their shadows); a crop, a pasture or a lawn is smooth.
    mean = ndi.uniform_filter(lum, 5)
    tex = np.sqrt(np.maximum(ndi.uniform_filter(lum * lum, 5) - mean * mean, 0))
    leaf = (exg > 0.05) & (lum < 140) & (ndi.uniform_filter(tex, 5) > TEXTURE) & ~skip
    leaf = ndi.binary_opening(leaf, structure=np.ones((3, 3)), iterations=3)
    leaf = ndi.binary_closing(leaf, iterations=1)
    dist = ndi.distance_transform_edt(leaf)
    # Tops: the middles of the blobs; in a forest, one a crown's width apart, so it fills.
    smooth = ndi.gaussian_filter(dist, 1.4) + np.random.default_rng(3).random(dist.shape) * 1e-3
    peaks = (smooth >= ndi.maximum_filter(smooth, size=7)) & (dist >= 2.0)
    out = []
    for j, i in zip(*np.nonzero(peaks)):
        rad = float(min(dist[j, i] * 1.35 + 0.5, 8.0)) * mpp
        h = float(np.clip(4.5 + rad * 2.0, 6, 24))
        j0, j1, i0, i1 = max(0, j - 2), j + 3, max(0, i - 2), i + 3
        col = im[j0:j1, i0:i1].reshape(-1, 3).mean(axis=0)
        kind = 1 if (col.sum() / 3 < 62 and exg[j, i] > 0.05) else 0
        out.append([round(x0 + (i + 0.5) * mpp, 1), round(z0 + (j + 0.5) * mpp, 1), round(h, 1), round(rad, 1), kind, int(col[0]), int(col[1]), int(col[2])])
    return out


def do_tile(index, t, core):
    i, j, T = t['i'], t['j'], index['tile']
    name = os.path.join(OUT, t['file'])
    d = json.load(open(name))
    if d.get('treesFrom') == 'aerial-v2':
        return t['file'], len(d.get('trees', []))
    bx0, bz0 = index['x0'] + i * T, index['z0'] + j * T
    ax0, az0, ax1, az1 = bx0 - PAD, bz0 - PAD, bx0 + T + PAD, bz0 + T + PAD
    mx0, my1 = merc(LON0 + ax0 / KX, LAT0 - az0 / KZ)
    mx1, my0 = merc(LON0 + ax1 / KX, LAT0 - az1 / KZ)
    W = H = T + 2 * PAD
    img = fetch((mx0, my0, mx1, my1), (W, H))
    mpp = (ax1 - ax0) / W
    skip = Image.new('L', (W, H), 0)
    dr = ImageDraw.Draw(skip)
    px = lambda x, z: ((x - ax0) / mpp, (z - az0) / mpp)
    for b in d['buildings']:
        dr.polygon([px(x, z) for x, z in b['rings'][0]], fill=255)
    for w in d['water']:
        for ring in w.get('rings', [])[:1]:
            dr.polygon([px(x, z) for x, z in ring], fill=255)
    skip = ndi.binary_dilation(np.asarray(skip) > 0, iterations=1)
    trees = crowns(img, ax0, az0, mpp, skip)
    # Only this tile's own, and none in downtown (its lidar trees are there).
    cx0, cz0, cx1, cz1 = core
    trees = [t2 for t2 in trees if bx0 <= t2[0] < bx0 + T and bz0 <= t2[1] < bz0 + T and not (cx0 <= t2[0] <= cx1 and cz0 <= t2[1] <= cz1)]
    d['trees'] = trees
    d['treesFrom'] = 'aerial-v2'
    with open(name, 'w') as f:
        json.dump(d, f, separators=(',', ':'))
    return t['file'], len(trees)


WIDTH = {'motorway': 11, 'trunk': 10, 'primary': 10, 'secondary': 9, 'tertiary': 8, 'residential': 7, 'living_street': 5.5, 'unclassified': 7, 'service': 4.5, 'pedestrian': 5, 'track': 3, 'unknown': 6, 'bridleway': 2, 'cycleway': 2, 'path': 1.6, 'steps': 1.8, 'footway': 1.7}
WALKS = {'footway', 'path', 'cycleway', 'steps', 'pedestrian', 'bridleway'}


SPACING = 5.0  # metres between trunks, at least: the photograph's blobs run together, and a crown a metre apart is a hedge


def thinned(trees):
    """
    The trees, no two closer than SPACING (the larger kept), each crown no wider than the room it has: how far its nearest
    neighbour is (a lone tree keeps its own). A forest then reads as trees side by side, a street's as its own.
    """
    cell, grid, out = SPACING * 2, {}, []
    for a in sorted(trees, key=lambda a: -a[3]):
        cx, cz = int(a[0] // cell), int(a[1] // cell)
        if any(math.hypot(a[0] - b[0], a[1] - b[1]) < SPACING for di in (-1, 0, 1) for dj in (-1, 0, 1) for b in grid.get((cx + di, cz + dj), ())):
            continue
        grid.setdefault((cx, cz), []).append(a)
        out.append(a)
    for a in out:
        cx, cz = int(a[0] // cell), int(a[1] // cell)
        near = min((math.hypot(a[0] - b[0], a[1] - b[1]) for di in (-1, 0, 1) for dj in (-1, 0, 1) for b in grid.get((cx + di, cz + dj), ()) if b is not a), default=99)
        a[3] = round(max(2.0, min(a[3], near * 0.75, 6.0)), 1)
        a[2] = round(min(a[2], 5 + a[3] * 2.4), 1)
    return out


def clean(index):
    """
    Takes out every tree that stands where a tree cannot: in a building (this tile's or a neighbour's), in the water, or on a road
    or a railway (as src/city/trees.js `blockedBy` would: a road's half width and 0.6 m, a path's 1.9 m, a railway's 2.4 m).
    Run after the trees are found; it can run again.
    """
    from shapely import STRtree, points
    from shapely.geometry import LineString, Polygon
    T = index['tile']
    cache = {}

    def load(i, j):
        if (i, j) not in cache:
            name = os.path.join(OUT, f't{i}_{j}.json')
            cache[(i, j)] = json.load(open(name)) if os.path.exists(name) else None
        return cache[(i, j)]

    total = gone = 0
    for t in index['tiles']:
        i, j = t['i'], t['j']
        d = load(i, j)
        if not d or not d.get('trees'):
            continue
        bx0, bz0 = index['x0'] + i * T, index['z0'] + j * T
        keep_box = (bx0 - 40, bz0 - 40, bx0 + T + 40, bz0 + T + 40)
        near = lambda ring: any(keep_box[0] <= x <= keep_box[2] and keep_box[1] <= z <= keep_box[3] for x, z in ring)
        solids, lines, widths = [], [], []
        for di in (-1, 0, 1):
            for dj in (-1, 0, 1):
                n = load(i + di, j + dj)
                if not n:
                    continue
                for b in n['buildings']:
                    if near(b['rings'][0]):
                        poly = Polygon(b['rings'][0], b['rings'][1:]).buffer(0)
                        solids.append(poly.buffer(0.8))
                for w in n['water']:
                    if w.get('rings') and near(w['rings'][0]):
                        solids.append(Polygon(w['rings'][0], w['rings'][1:]).buffer(0))
                if (di, dj) != (0, 0):
                    continue
                for r in n['roads']:
                    if r.get('subtype') == 'water' or r.get('subclass') == 'crosswalk' or len(r.get('line') or []) < 2:
                        continue
                    wv = r.get('width')
                    w = wv[0]['value'] if isinstance(wv, list) and wv else WIDTH.get(r.get('class'), 5)
                    half = 2.4 if r.get('subtype') == 'rail' else max(w / 2, 1.9) if r.get('class') in WALKS else w / 2 + 0.6
                    solids.append(LineString(r['line']).buffer(half))
        thin_trees = d['trees']
        tree = STRtree(solids)
        pts = points([[a[0], a[1]] for a in d['trees']])
        hit = set(tree.query(pts, predicate='intersects')[0].tolist())
        kept = thinned([a for k, a in enumerate(d['trees']) if k not in hit])
        total += len(d['trees']); gone += len(d['trees']) - len(kept)
        d['trees'] = kept
        with open(os.path.join(OUT, t['file']), 'w') as f:
            json.dump(d, f, separators=(',', ':'))
        print(f"{t['file']}: {len(thin_trees)} -> {len(kept)} ({len(hit)} on buildings, water or roads)", file=sys.stderr, flush=True)
        for key in [k for k in cache if abs(k[0] - i) > 1]:
            del cache[key]
    print(f'{gone} trees taken out of {total}', file=sys.stderr)


def main():
    index = json.load(open(os.path.join(OUT, 'index.json')))
    if sys.argv[1:2] == ['clean']:
        return clean(index)
    core = index['core']
    only = set(sys.argv[2:])
    todo = [t for t in index['tiles'] if os.path.exists(os.path.join(OUT, t['file'])) and (not only or t['file'] in only)]
    workers = int(sys.argv[1]) if len(sys.argv) > 1 else 6
    done = 0
    with cf.ThreadPoolExecutor(workers) as ex:
        for fut in cf.as_completed([ex.submit(do_tile, index, t, core) for t in todo]):
            name, n = fut.result()
            done += 1
            print(f'{done}/{len(todo)} {name}: {n} trees', file=sys.stderr, flush=True)


if __name__ == '__main__':
    main()
