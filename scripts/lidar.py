#!/usr/bin/env python3
"""
Measures the city from airborne lidar: USGS 3DEP point clouds, public on AWS
(`usgs-lidar-public`, in the Entwine EPT format). Overture's heights come from
OpenStreetMap tags, and most of a downtown's towers have none; the lidar saw
every roof.

    pip install "laspy[lazrs]" numpy shapely pyproj
    python3 scripts/fetch.py     # the footprints first (public/data/buildings.json)
    python3 scripts/lidar.py     # -> public/data/lidar.json

For each footprint it takes the roof as the 90th percentile of the surface
points inside it and the ground as the median of the ground points in a ring
round it, so a building's height is what the instrument measured: `height`
(metres), `relief` (the spread across the roof, which tells a pitched roof from
a flat one) and `cover` (the share of its footprint that was hit). The survey
is Kent County's 2016 collection; change PROJECT for another (any county with
3DEP lidar works).

The ground points also make a bare-earth model of the whole area, `dtm.json`,
a fifth of the metres a cell of the SRTM's: the river's banks, the hills.
"""
import collections, concurrent.futures as cf, io, json, math, os, sys, time, urllib.request
import numpy as np
import laspy
import shapely
from shapely.geometry import Polygon, MultiPolygon, box
from shapely.ops import unary_union
from pyproj import Transformer

PROJECT = 'USGS_LPC_MI_31Co_Kent_2016_LAS_2019'
BASE = f'https://usgs-lidar-public.s3.amazonaws.com/{PROJECT}'
DEPTH = 9            # the tree's levels to read: about a point a square metre
CELL = 1.0           # the raster's cell, metres
HERE = os.path.dirname(__file__)
DATA = os.path.join(HERE, '..', 'public', 'data')
CACHE = os.path.join(HERE, '..', '.cache', 'lidar', PROJECT)
R = 6378137.0


def get(url, tries=4):
    for k in range(tries):
        try:
            return urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'city-lidar'}), timeout=180).read()
        except Exception:
            if k == tries - 1:
                raise
            time.sleep(1 + k)


def median3(a):
    """A 3x3 median, to take the spikes (an antenna, a bird) out of a roof."""
    p = np.pad(a, 1, mode='edge')
    stack = np.stack([p[i:i + a.shape[0], j:j + a.shape[1]] for i in range(3) for j in range(3)])
    with np.errstate(all='ignore'):
        return np.nanmedian(stack, axis=0)


def stepped(poly, roof, inside, xs, zs, bin=3.6):
    """
    The levels of a roof as stacked pieces of the footprint: [[from, to, [[ring, ...], ...]], ...] in metres above
    the ground, each piece the part of the footprint at least that high, from the level below it up to its own.
    """
    h = roof.astype(np.float64)
    # Gaps (glass the laser went through, a roof it never saw) take the roof beside them.
    for _ in range(4):
        gaps = np.isnan(h) & inside
        if not gaps.any():
            break
        p = np.pad(h, 1, constant_values=np.nan)
        near = np.stack([p[i:i + h.shape[0], j:j + h.shape[1]] for i in range(3) for j in range(3)])
        with np.errstate(all='ignore'):
            m = np.nanmax(near, axis=0)
        h = np.where(gaps & ~np.isnan(m), m, h)
    h = median3(h)
    q = np.round(h / bin) * bin
    cells = inside & ~np.isnan(q) & (q >= 2.5)
    total = int(cells.sum())
    if total < 20:
        return None
    values, counts = np.unique(q[cells], return_counts=True)
    # A level is one that a good share of the roof stands at (not a lift housing or a plant room); the rest join the nearest.
    levels = [float(v) for v, c in zip(values, counts) if c >= max(70, 0.12 * total)]
    if len(levels) < 2:
        return None
    arr = np.array(levels)
    snapped = arr[np.abs(q[..., None] - arr).argmin(-1)]
    parts, prev = [], 0.0
    for L in levels:
        mask = cells & (snapped >= L)
        jj, ii = np.nonzero(mask)
        if jj.size < 10:
            continue
        squares = shapely.box(xs[ii] - 0.5, zs[jj] - 0.5, xs[ii] + 0.5, zs[jj] + 0.5)
        # Closed to fill what the laser missed, then opened to lose what is narrower than a few metres.
        region = unary_union(squares).buffer(1.2, join_style=2).buffer(-1.2, join_style=2).buffer(-2.2, join_style=2).buffer(2.2, join_style=2).intersection(poly).simplify(0.6)
        polys = [region] if isinstance(region, Polygon) else [g for g in getattr(region, 'geoms', []) if isinstance(g, Polygon)]
        pieces = []
        for g in polys:
            if g.area >= 45:
                pieces.append([[[round(x, 2), round(z, 2)] for x, z in g.exterior.coords]] + [[[round(x, 2), round(z, 2)] for x, z in r.coords] for r in g.interiors])
        if pieces:
            parts.append([round(prev, 1), round(L, 1), pieces])
            prev = L
    return parts if len(parts) >= 2 else None


def main():
    area = json.load(open(os.path.join(DATA, 'area.json')))
    lon0, lat0 = area['lon0'], area['lat0']
    kx, kz = 111320 * math.cos(math.radians(lat0)), 110574
    hx, hz = area['halfX'], area['halfZ']
    buildings = json.load(open(os.path.join(DATA, 'buildings.json')))
    ept = json.loads(get(BASE + '/ept.json'))
    bx0, by0, bz0, bx1, _, _ = ept['bounds']
    width = bx1 - bx0
    to3857 = Transformer.from_crs(4326, 3857, always_xy=True)
    # The area in the survey's coordinates, a little over.
    pad = 60
    corners = [to3857.transform(lon0 + (sx * (hx + pad)) / kx, lat0 - (sz * (hz + pad)) / kz) for sx in (-1, 1) for sz in (-1, 1)]
    qx0, qx1 = min(c[0] for c in corners), max(c[0] for c in corners)
    qy0, qy1 = min(c[1] for c in corners), max(c[1] for c in corners)

    # Walk the octree down to DEPTH, wherever it overlaps the area, loading its hierarchy a subtree at a time.
    hier = {}
    def load(key):
        try:
            hier.update(json.loads(get(f'{BASE}/ept-hierarchy/{key}.json')))
        except Exception as e:
            print('no hierarchy', key, e, file=sys.stderr)
    load('0-0-0-0')
    nodes, stack = [], ['0-0-0-0']
    while stack:
        key = stack.pop()
        if hier.get(key) == -1:
            load(key)
        n = hier.get(key, 0)
        if n > 0:
            nodes.append(key)
        d, x, y, z = map(int, key.split('-'))
        if d >= DEPTH or n == 0:
            continue
        for dx in (0, 1):
            for dy in (0, 1):
                for dz in (0, 1):
                    c = f'{d + 1}-{2 * x + dx}-{2 * y + dy}-{2 * z + dz}'
                    if c not in hier:
                        continue
                    s = width / 2 ** (d + 1)
                    cx0, cy0 = bx0 + (2 * x + dx) * s, by0 + (2 * y + dy) * s
                    if cx0 < qx1 and cx0 + s > qx0 and cy0 < qy1 and cy0 + s > qy0:
                        stack.append(c)
    print(f'{len(nodes)} nodes to read, {sum(hier[k] for k in nodes) / 1e6:.1f} M points', file=sys.stderr)

    os.makedirs(CACHE, exist_ok=True)
    def fetch(key):
        path = os.path.join(CACHE, key + '.laz')
        if not os.path.exists(path):
            with open(path + '.part', 'wb') as f:
                f.write(get(f'{BASE}/ept-data/{key}.laz'))
            os.replace(path + '.part', path)
        return path
    t = time.time()
    with cf.ThreadPoolExecutor(12) as pool:
        paths = list(pool.map(fetch, nodes))
    print(f'downloaded in {time.time() - t:.0f}s', file=sys.stderr)

    # Rasters in local metres, x east and z south, the middle of the area at the middle.
    nx, nz = int(2 * hx / CELL) + 1, int(2 * hz / CELL) + 1
    top = np.full((nz, nx), -np.inf, np.float32)
    ground_sum = np.zeros((nz, nx), np.float64)
    ground_n = np.zeros((nz, nx), np.int32)
    classes = collections.Counter()
    t = time.time()
    for path in paths:
        las = laspy.read(path)
        cls = np.asarray(las.classification)
        for c, k in zip(*np.unique(cls, return_counts=True)):
            classes[int(c)] += int(k)
        keep = np.isin(cls, (1, 2, 17))
        if not keep.any():
            continue
        x = np.asarray(las.x)[keep]; y = np.asarray(las.y)[keep]; z = np.asarray(las.z)[keep]; cls = cls[keep]
        lon = np.degrees(x / R); lat = np.degrees(2 * np.arctan(np.exp(y / R)) - np.pi / 2)
        lx = (lon - lon0) * kx + hx; lz = -(lat - lat0) * kz + hz
        i = (lx / CELL).astype(np.int64); j = (lz / CELL).astype(np.int64)
        ok = (i >= 0) & (i < nx) & (j >= 0) & (j < nz)
        i, j, z, cls = i[ok], j[ok], z[ok], cls[ok]
        g = cls == 2
        np.add.at(ground_sum, (j[g], i[g]), z[g]); np.add.at(ground_n, (j[g], i[g]), 1)
        s = ~g
        np.maximum.at(top, (j[s], i[s]), z[s].astype(np.float32))
    print(f'read in {time.time() - t:.0f}s; classes {dict(classes)}', file=sys.stderr)
    ground = np.where(ground_n > 0, ground_sum / np.maximum(ground_n, 1), np.nan).astype(np.float32)
    top[np.isinf(top)] = np.nan
    # Kept for the scripts that look at the same rasters (trees, aerial colours).
    np.savez_compressed(os.path.join(HERE, '..', '.cache', 'rasters.npz'), top=top, ground=ground)

    # The bare earth, at 4 m: the ground points' mean in each cell, gaps filled from their neighbours.
    step = 4
    gx, gz = (nx + step - 1) // step, (nz + step - 1) // step
    dtm = np.full((gz, gx), np.nan, np.float32)
    for j in range(gz):
        block = ground[j * step:(j + 1) * step]
        for i in range(gx):
            v = block[:, i * step:(i + 1) * step]
            v = v[~np.isnan(v)]
            if v.size:
                dtm[j, i] = v.mean()
    filled = dtm.copy()
    for _ in range(400):
        gaps = np.isnan(filled)
        if not gaps.any():
            break
        padded = np.pad(filled, 1, constant_values=np.nan)
        stack = np.stack([padded[a:a + gz, b:b + gx] for a in range(3) for b in range(3) if (a, b) != (1, 1)])
        with np.errstate(all='ignore'):
            mean = np.nanmean(stack, axis=0)
        filled = np.where(gaps & ~np.isnan(mean), mean, filled)
    print(f'bare earth {gx}x{gz}: {np.nanmin(filled):.0f}..{np.nanmax(filled):.0f} m, {int(np.isnan(dtm).sum())} cells filled', file=sys.stderr)

    # Each building: its roof against the ground round it.
    out = {}
    for b in buildings:
        poly = Polygon(b['rings'][0], b['rings'][1:])
        if not poly.is_valid:
            poly = poly.buffer(0)
        x0, z0, x1, z1 = poly.bounds
        i0, i1 = max(0, int((x0 - 5 + hx) / CELL)), min(nx, int((x1 + 5 + hx) / CELL) + 1)
        j0, j1 = max(0, int((z0 - 5 + hz) / CELL)), min(nz, int((z1 + 5 + hz) / CELL) + 1)
        if i1 <= i0 or j1 <= j0:
            continue
        xs = (np.arange(i0, i1) + 0.5) * CELL - hx
        zs = (np.arange(j0, j1) + 0.5) * CELL - hz
        gxs, gzs = np.meshgrid(xs, zs)
        inside = shapely.contains_xy(poly, gxs, gzs)
        ring = shapely.contains_xy(poly.buffer(5), gxs, gzs) & ~shapely.contains_xy(poly.buffer(1.2), gxs, gzs)
        roof = top[j0:j1, i0:i1][inside]
        roof = roof[~np.isnan(roof)]
        ground_ring = ground[j0:j1, i0:i1][ring]
        ground_ring = ground_ring[~np.isnan(ground_ring)]
        if roof.size < 4 or ground_ring.size < 4:
            continue
        floor = float(np.median(ground_ring))
        p90, p95, p10 = np.percentile(roof, [90, 95, 10])
        entry = {'height': round(float(p90 - floor), 1), 'relief': round(float(p95 - p10), 1), 'cover': round(float(roof.size / max(1, inside.sum())), 2)}
        # A tower on a podium, a stepped roof: the footprint split into the levels the roof has.
        if entry['relief'] >= 8 and poly.area >= 450 and entry['cover'] >= 0.55:
            parts = stepped(poly, top[j0:j1, i0:i1] - floor, inside, xs, zs)
            if parts:
                entry['parts'] = parts
        out[b['id']] = entry
    with open(os.path.join(DATA, 'lidar.json'), 'w') as f:
        json.dump(out, f, separators=(',', ':'))
    heights = np.array([v['height'] for v in out.values()])
    print(f'measured {len(out)} of {len(buildings)} buildings; over 30 m: {(heights > 30).sum()}, over 60 m: {(heights > 60).sum()}, tallest {heights.max():.0f} m', file=sys.stderr)
    with open(os.path.join(DATA, 'dtm.json'), 'w') as f:
        json.dump({'step': step * CELL, 'cols': gx, 'rows': gz, 'x0': -hx, 'z0': -hz, 'heights': [[round(float(v), 1) for v in row] for row in filled]}, f, separators=(',', ':'))


if __name__ == '__main__':
    main()
