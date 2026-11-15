#!/usr/bin/env python3
"""
Fetches the greater Grand Rapids area round the downtown map (Walker and
Grandville to East Grand Rapids and Cascade, Comstock Park to Kentwood) from
Overture Maps and the SRTM, and writes it as tiles the game builds as the ball
comes near them:

    pip install pyarrow s3fs shapely
    python3 scripts/fetch.py      # downtown first (public/data/)
    python3 scripts/metro.py      # -> public/metro/

Everything is in the downtown map's metres (x east, z south, from the same
middle), so the tiles meet it. Downtown itself is a hole in the tiles: its
own data (public/data/) is the detailed one. Its roads are written again here
(public/data/roads.json) as whole segments, as the tiles' are, so a road that
crosses the edge of downtown keeps its bridge and its level as Overture has
them, and both sides know where it goes.

- `index.json`: the tile size, the grid, downtown's rectangle, the files.
- `elevation.json`: the SRTM heights on a 30 m grid over the whole area, lined
  up with downtown's own grid, so the ground meets at the edge exactly.
- `water-level.json`: the river's surface over the area, smoothed (it falls
  some ten metres from Ada to Grandville, over the dams and the rapids).
- `python3 scripts/metro.py uses` (scripts/uses.py): tags every building, tiles and downtown, with its `use`, where that
  came from (`useFrom`) and how sure (`useConfidence`), from the map's class, the businesses in it, the assessors' parcels
  and the land use round it. Run last; it needs the other steps' files and the parcels (fetched once into .cache/).
- `t<i>_<j>.json`: a tile's buildings (footprints outside downtown, cut at its
  edge), roads (each segment in the tile its middle is in; `ctx` marks the
  neighbours' segments near it, for knowing where a road goes and not drawn),
  water, land use and walls.
"""
import gzip, json, math, os, re, sys, time, urllib.request
if sys.argv[1:] == ['uses']:  # reads the files the other steps wrote: needs none of Overture's libraries
    import uses
    uses.main()
    raise SystemExit
import numpy as np
import pyarrow.compute as pc
import pyarrow.dataset as ds
import s3fs
import shapely
from shapely.geometry import box
from shapely import transform
from shapely.strtree import STRtree

RELEASE = '2026-10-21.0'
BUCKET = 'overturemaps-us-west-2/release/' + RELEASE
# The middle the downtown map counts from (scripts/fetch.py), and the metro round it.
LON0, LAT0 = -85.668, 42.964
# A few miles past the edges of the city on every side: Jenison and Hudsonville's edge, Rockford's south, Ada,
# Caledonia's north, Byron Center.
WEST, SOUTH, EAST, NORTH = -85.87, 42.81, -85.45, 43.11
KX = 111320 * math.cos(math.radians(LAT0))
KZ = 110574
HERE = os.path.dirname(__file__)
DATA = os.path.join(HERE, '..', 'public', 'data')
OUT = os.path.join(HERE, '..', 'public', 'metro')
CACHE = os.path.join(HERE, '..', '.cache')
TILE = 2000
# What is fetched for the area, kept by its bounds (a wider area fetches afresh).
MCACHE = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '.cache', f'metro-{WEST}_{SOUTH}_{EAST}_{NORTH}')
CONTEXT = 250  # how far round a tile the neighbours' roads are given, metres

fs = s3fs.S3FileSystem(anon=True, client_kwargs={'region_name': 'us-west-2'})


def to_m(g):
    return transform(g, lambda c: np.round(np.column_stack([(c[:, 0] - LON0) * KX, -(c[:, 1] - LAT0) * KZ]), 1))


def region():
    f = pc.field
    return (f('bbox', 'xmax') > WEST) & (f('bbox', 'xmin') < EAST) & (f('bbox', 'ymax') > SOUTH) & (f('bbox', 'ymin') < NORTH)


def read(theme, kind, columns):
    path = os.path.join(MCACHE, f'{theme}-{kind}.parquet')
    import pyarrow.parquet as pq
    if os.path.exists(path):
        return pq.read_table(path).to_pylist()
    t = time.time()
    d = ds.dataset(f'{BUCKET}/theme={theme}/type={kind}/', filesystem=fs, format='parquet')
    cols = [c for c in columns if c in d.schema.names]
    tb = d.to_table(columns=cols + ['geometry'], filter=region())
    print(f'{theme}/{kind}: {tb.num_rows} rows in {time.time() - t:.0f}s', file=sys.stderr, flush=True)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    pq.write_table(tb, path)
    return tb.to_pylist()


def name_of(n):
    return (n or {}).get('primary')


def rings(poly):
    r = lambda cs: [[round(float(x), 1), round(float(z), 1)] for x, z in cs]
    return [r(poly.exterior.coords)] + [r(h.coords) for h in poly.interiors]


def polys(g):
    if g.is_empty:
        return []
    g = shapely.make_valid(g) if not g.is_valid else g
    if g.geom_type == 'Polygon':
        return [g]
    if g.geom_type in ('MultiPolygon', 'GeometryCollection'):
        return [q for p in g.geoms for q in polys(p)]
    return []


def lines(g):
    if g.geom_type == 'LineString':
        return [g]
    if g.geom_type in ('MultiLineString', 'GeometryCollection'):
        return [p for p in g.geoms if p.geom_type == 'LineString']
    return []


def write(path, data):
    with open(path, 'w') as f:
        json.dump(data, f, separators=(',', ':'))


# ---------------------------------------------------------------- the ground

def srtm():
    tiles = {}
    for lat_i in (math.floor(SOUTH) - 0, math.floor(NORTH)):
        for lon_i in (math.floor(WEST), math.floor(EAST)):
            tag = f"N{lat_i:02d}W{abs(lon_i):03d}"
            if tag in tiles:
                continue
            path = os.path.join(CACHE, tag + '.hgt.gz')
            if not os.path.exists(path):
                url = f'https://elevation-tiles-prod.s3.amazonaws.com/skadi/{tag[:3]}/{tag}.hgt.gz'
                print('downloading', url, file=sys.stderr)
                os.makedirs(CACHE, exist_ok=True)
                urllib.request.urlretrieve(url, path)
            raw = np.frombuffer(gzip.open(path).read(), dtype='>i2')
            n = int(math.sqrt(raw.size))
            hgt = raw.reshape(n, n).astype(np.float32)
            hgt[hgt < -1000] = np.nan
            tiles[tag] = (lat_i, lon_i, n, hgt)

    def at(lon, lat):  # bilinear, as scripts/fetch.py does it
        lat_i, lon_i = math.floor(lat), math.floor(lon)
        _, _, n, hgt = tiles[f"N{lat_i:02d}W{abs(lon_i):03d}"]
        fx = (lon - lon_i) * (n - 1)
        fy = (lat_i + 1 - lat) * (n - 1)
        x0, y0 = int(fx), int(fy)
        tx, ty = fx - x0, fy - y0
        a, b, c, d = hgt[y0, x0], hgt[y0, x0 + 1], hgt[y0 + 1, x0], hgt[y0 + 1, x0 + 1]
        return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty
    return at


def main():
    os.makedirs(OUT, exist_ok=True)
    core = json.load(open(os.path.join(DATA, 'elevation.json')))
    area = json.load(open(os.path.join(DATA, 'area.json')))
    hx, hz = area['halfX'], area['halfZ']
    core_box = box(-hx, -hz, hx, hz)
    step = core['step']
    # The metro in metres, and the elevation grid over it, its nodes on downtown's.
    mx0, mx1 = (WEST - LON0) * KX, (EAST - LON0) * KX
    mz0, mz1 = -(NORTH - LAT0) * KZ, -(SOUTH - LAT0) * KZ
    gx0 = core['x0'] - math.ceil((core['x0'] - mx0) / step + 2) * step
    gz0 = core['z0'] - math.ceil((core['z0'] - mz0) / step + 2) * step
    cols = int(math.ceil((mx1 - gx0) / step)) + 3
    rows = int(math.ceil((mz1 - gz0) / step)) + 3
    at = srtm()
    heights = [[round(float(at(LON0 + (gx0 + i * step) / KX, LAT0 - (gz0 + j * step) / KZ)), 1) for i in range(cols)] for j in range(rows)]
    write(os.path.join(OUT, 'elevation.json'), {'x0': gx0, 'z0': gz0, 'step': step, 'cols': cols, 'rows': rows, 'heights': heights})
    print(f'elevation {cols}x{rows}', file=sys.stderr, flush=True)

    # The tiles, their corners on the ground's lattice (8 m cells from downtown's corner).
    tx0 = core['x0'] - math.ceil((core['x0'] - mx0) / TILE) * TILE
    tz0 = core['z0'] - math.ceil((core['z0'] - mz0) / TILE) * TILE
    ni = int(math.ceil((mx1 - tx0) / TILE)); nj = int(math.ceil((mz1 - tz0) / TILE))
    tiles = {}
    def tile_of(x, z):
        return (int(math.floor((x - tx0) / TILE)), int(math.floor((z - tz0) / TILE)))
    def tile(i, j):
        return tiles.setdefault((i, j), {'buildings': [], 'roads': [], 'water': [], 'landuse': [], 'land': [], 'infrastructure': []})
    def tile_box(i, j, pad=0):
        return box(tx0 + i * TILE - pad, tz0 + j * TILE - pad, tx0 + (i + 1) * TILE + pad, tz0 + (j + 1) * TILE + pad)

    # Buildings: outside downtown, each in the tile its middle is in; one that crosses downtown's edge keeps the part outside.
    nb = 0
    for r in read('buildings', 'building', ['id', 'names', 'height', 'num_floors', 'min_height', 'class', 'subtype', 'is_underground',
                                           'facade_color', 'facade_material', 'roof_material', 'roof_shape', 'roof_color']):
        if r.get('is_underground'):
            continue
        g = to_m(shapely.from_wkb(r['geometry']))
        if g.intersects(core_box):
            g = g.difference(core_box)
        for q in polys(g):
            if q.area < 8:
                continue
            c = q.representative_point()
            i, j = tile_of(c.x, c.y)
            if not (0 <= i < ni and 0 <= j < nj):
                continue
            tile(i, j)['buildings'].append({
                'rings': rings(q), 'height': r['height'] and round(r['height'], 1), 'floors': r['num_floors'], 'min': r['min_height'],
                'class': r['class'], 'subtype': r['subtype'], 'name': name_of(r['names']),
                'facade': r.get('facade_material'), 'color': r.get('facade_color'), 'roof': r.get('roof_shape'),
                'roofMaterial': r.get('roof_material'), 'roofColor': r.get('roof_color'),
            })
            nb += 1
    print(f'{nb} buildings', file=sys.stderr, flush=True)

    # Roads: whole segments, in the tile (or downtown) their middle is in, and as context to the tiles near them.
    segs = []
    for r in read('transportation', 'segment', ['id', 'names', 'subtype', 'class', 'subclass', 'road_surface', 'road_flags', 'level_rules', 'width_rules']):
        g = to_m(shapely.from_wkb(r['geometry']))
        for l in lines(g):
            if l.length < 1:
                continue
            segs.append((l, {
                'line': [[float(x), float(z)] for x, z in l.coords], 'subtype': r['subtype'], 'class': r['class'], 'subclass': r['subclass'],
                'surface': r['road_surface'], 'flags': r['road_flags'], 'level': r['level_rules'], 'width': r['width_rules'], 'name': name_of(r['names']),
            }))
    tree = STRtree([s[0] for s in segs])
    core_roads = []
    for l, rec in segs:
        m = l.interpolate(0.5, normalized=True)
        if core_box.contains(m):
            core_roads.append(rec)
        else:
            i, j = tile_of(m.x, m.y)
            if 0 <= i < ni and 0 <= j < nj:
                tile(i, j)['roads'].append(rec)
    for (i, j), t in list(tiles.items()):
        own = {id(r) for r in t['roads']}
        for k in tree.query(tile_box(i, j, CONTEXT)):
            rec = segs[k][1]
            if id(rec) not in own:
                t['roads'].append({**rec, 'ctx': True})
    core_own = {id(r) for r in core_roads}
    for k in tree.query(core_box.buffer(CONTEXT)):
        rec = segs[k][1]
        if id(rec) not in core_own:
            core_roads.append({**rec, 'ctx': True})
    write(os.path.join(DATA, 'roads.json'), core_roads)
    print(f'{len(segs)} road segments; downtown {len(core_roads)}', file=sys.stderr, flush=True)

    # Water, land use, land and walls: cut to each tile, leaving downtown out; the water also whole (for its banks).
    for kind, out in (('water', 'water'), ('land_use', 'landuse'), ('land', 'land'), ('infrastructure', 'infrastructure')):
        try:
            rows_ = read('base', kind, ['subtype', 'class', 'names'])
        except Exception as e:
            print(f'base/{kind}: skipped ({type(e).__name__})', file=sys.stderr)
            continue
        if kind == 'infrastructure':
            rows_ = [r for r in rows_ if r.get('class') in ('retaining_wall', 'parking', 'bridge', 'pier')]
        for r in rows_:
            g = to_m(shapely.from_wkb(r['geometry']))
            item = {'subtype': r.get('subtype'), 'class': r.get('class'), 'name': name_of(r.get('names'))}
            if g.is_empty:
                continue
            if not g.is_valid:
                g = shapely.make_valid(g)
            bx0, bz0, bx1, bz1 = g.bounds
            for i in range(max(0, int((bx0 - tx0) // TILE) - (1 if kind == 'water' else 0)), min(ni, int((bx1 - tx0) // TILE) + 1 + (1 if kind == 'water' else 0))):
                for j in range(max(0, int((bz0 - tz0) // TILE) - (1 if kind == 'water' else 0)), min(nj, int((bz1 - tz0) // TILE) + 1 + (1 if kind == 'water' else 0))):
                    tb = tile_box(i, j)
                    if kind == 'water' and 'Polygon' in g.geom_type:
                        # The whole of the water near the tile, for its banks; `own` the part to draw.
                        near = g.intersection(tile_box(i, j, 120))
                        for p in polys(near):
                            if p.area >= 4:
                                own = p.intersection(tb).difference(core_box)
                                tile(i, j)['water'].append({**item, 'rings': rings(p), 'own': [rings(o) for o in polys(own) if o.area >= 4]})
                        continue
                    part = g.intersection(tb)
                    if part.is_empty:
                        continue
                    if part.intersects(core_box):
                        part = part.difference(core_box)
                    for p in polys(part):
                        if p.area >= 4:
                            tile(i, j)[out].append({**item, 'rings': rings(p)})
                    for l in lines(part):
                        if l.length >= 2:
                            tile(i, j)[out].append({**item, 'line': [[round(float(x), 1), round(float(z), 1)] for x, z in l.coords]})

    # The river's surface: the low of the ground the satellite saw over it, in 120 m cells, spread and smoothed.
    water_level(tiles, at, gx0, gz0, cols, rows, step)

    index = {'tile': TILE, 'x0': tx0, 'z0': tz0, 'ni': ni, 'nj': nj, 'core': [-hx, -hz, hx, hz], 'release': RELEASE, 'tiles': []}
    for (i, j), t in sorted(tiles.items()):
        name = f't{i}_{j}.json'
        write(os.path.join(OUT, name), t)
        index['tiles'].append({'i': i, 'j': j, 'file': name, 'buildings': len(t['buildings']), 'roads': sum(1 for r in t['roads'] if not r.get('ctx'))})
    write(os.path.join(OUT, 'index.json'), index)
    print(f'{len(tiles)} tiles of {ni}x{nj}', file=sys.stderr)


def water_level(tiles, at, gx0, gz0, cols, rows, step):
    """A grid of the river's surface, metres above sea level: from where there is river, carried out to where there is none."""
    cell = 120
    nx, nz = int(cols * step / cell) + 1, int(rows * step / cell) + 1
    lows = [[[] for _ in range(nx)] for _ in range(nz)]
    seen = set()
    for t in tiles.values():
        for w in t['water']:
            if w['subtype'] not in ('river', 'stream', 'canal') and w['class'] not in ('river', 'stream', 'canal'):
                continue
            for own in w.get('own', [w['rings']] if 'rings' in w else []):
                p = shapely.Polygon(own[0], own[1:])
                x0, z0, x1, z1 = p.bounds
                for x in np.arange(x0, x1, 15):
                    for z in np.arange(z0, z1, 15):
                        key = (round(x), round(z))
                        if key in seen or not p.contains(shapely.Point(x, z)):
                            continue
                        seen.add(key)
                        i, j = int((x - gx0) / cell), int((z - gz0) / cell)
                        if 0 <= i < nx and 0 <= j < nz:
                            lows[j][i].append(float(at(LON0 + x / KX, LAT0 - z / KZ)))
    # Downtown's own river, from its data.
    core_w = json.load(open(os.path.join(DATA, 'water.json')))
    for w in core_w:
        if not w.get('rings') or w['subtype'] not in ('river', 'stream'):
            continue
        p = shapely.Polygon(w['rings'][0], w['rings'][1:])
        x0, z0, x1, z1 = p.bounds
        for x in np.arange(x0, x1, 15):
            for z in np.arange(z0, z1, 15):
                if p.contains(shapely.Point(x, z)):
                    i, j = int((x - gx0) / cell), int((z - gz0) / cell)
                    lows[j][i].append(float(at(LON0 + x / KX, LAT0 - z / KZ)))
    level = np.full((nz, nx), np.nan)
    for j in range(nz):
        for i in range(nx):
            v = [h for h in lows[j][i] if not math.isnan(h)]
            if len(v) >= 3:
                level[j, i] = np.percentile(v, 25)
    # Smooth along what there is, then fill outward from it, so every point has the level of the nearest river.
    have = ~np.isnan(level)
    pts = np.argwhere(have)
    vals = level[have]
    out = np.zeros_like(level)
    for j in range(nz):
        for i in range(nx):
            d2 = (pts[:, 0] - j) ** 2 + (pts[:, 1] - i) ** 2
            w = np.exp(-d2 / (2 * 4.0 ** 2)) + 1e-12 * (d2 == d2.min())
            out[j, i] = float((w * vals).sum() / w.sum())
    write(os.path.join(OUT, 'water-level.json'), {'x0': gx0, 'z0': gz0, 'step': cell, 'cols': nx, 'rows': nz, 'heights': [[round(float(v), 2) for v in row] for row in out]})
    print(f'water level {np.nanmin(vals):.1f}..{np.nanmax(vals):.1f} m', file=sys.stderr)


def far():
    """
    The whole metro seen from afar (`far.json`): every building of some size as the rectangle round it and its
    height, and the main roads, simplified, by tile; drawn where a tile is not built yet, so the horizon is a city.
    """
    index = json.load(open(os.path.join(OUT, 'index.json')))
    tx0, tz0, T = index['x0'], index['z0'], index['tile']
    hx0, hz0, hx1, hz1 = index['core']
    out = {}
    def cell(x, z):
        return f"{int(math.floor((x - tx0) / T))},{int(math.floor((z - tz0) / T))}"
    for r in read('buildings', 'building', []):
        if r.get('is_underground'):
            continue
        g = to_m(shapely.from_wkb(r['geometry']))
        # Sheds and garages are not seen from afar.
        if g.area < 110:
            continue
        c = g.centroid
        if hx0 < c.x < hx1 and hz0 < c.y < hz1:
            continue
        rect = g.minimum_rotated_rectangle
        if rect.geom_type != 'Polygon':
            continue
        (ax, az), (bx, bz), (cx, cz) = list(rect.exterior.coords)[:3]
        w, d = math.hypot(bx - ax, bz - az), math.hypot(cx - bx, cz - bz)
        h = r.get('height') or (r.get('num_floors') or 0) * 3.4 or (7 if g.area < 300 else 9)
        cls = {'house': 0, 'detached': 0, 'residential': 0, 'garage': 0, 'apartments': 1, 'commercial': 2, 'retail': 2,
               'industrial': 3, 'warehouse': 3, 'office': 4}.get(r.get('class'), 1 if g.area < 300 else 2)
        out.setdefault(cell(c.x, c.y), {'b': [], 'r': []})['b'].extend(
            [round(c.x), round(c.y), round(w, 1), round(d, 1), round(math.atan2(bz - az, bx - ax), 2), round(h, 1), cls])
    for r in read('transportation', 'segment', []):
        if r.get('subtype') != 'road' or r.get('class') not in ('motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'residential', 'unclassified'):
            continue
        g = to_m(shapely.from_wkb(r['geometry']))
        for l in lines(g):
            m = l.interpolate(0.5, normalized=True)
            if hx0 < m.x < hx1 and hz0 < m.y < hz1:
                continue
            l = l.simplify(4)
            out.setdefault(cell(m.x, m.y), {'b': [], 'r': []})['r'].append(
                [{'motorway': 0, 'trunk': 0, 'primary': 1, 'secondary': 1, 'tertiary': 2}.get(r['class'], 3)] + [round(v) for xy in l.coords for v in xy])
    write(os.path.join(OUT, 'far.json'), out)
    print(f'far: {sum(len(v["b"]) // 7 for v in out.values())} buildings, {sum(len(v["r"]) for v in out.values())} roads', file=sys.stderr)


# Neighbourhoods, landmarks and suburbs to go to, as (name, lon, lat): the map has few neighbourhoods of its own.
PLACES = [
    ('Downtown', -85.6705, 42.9632), ('Heritage Hill', -85.6585, 42.9590), ('Medical Mile', -85.6650, 42.9700),
    ('Belknap Lookout', -85.6640, 42.9770), ('Creston', -85.6605, 42.9935), ('Midtown', -85.6450, 42.9680),
    ('East Hills', -85.6435, 42.9555), ('Eastown', -85.6316, 42.9555), ('Fulton Heights', -85.6180, 42.9630),
    ('Ottawa Hills', -85.6130, 42.9400), ('Breton Village', -85.6045, 42.9265), ('Reeds Lake', -85.5960, 42.9455),
    ('West Side', -85.6795, 42.9705), ('John Ball Zoo', -85.7040, 42.9630), ('Roosevelt Park', -85.6835, 42.9390),
    ('Garfield Park', -85.6560, 42.9265), ('Alger Heights', -85.6345, 42.9095), ('Millennium Park', -85.7250, 42.9400),
    ('Woodland Mall', -85.5730, 42.9100), ('RiverTown Crossings', -85.7730, 42.8790), ('Ford Airport', -85.5300, 42.8810),
]
DIVISIONS = {'East Grand Rapids', 'Grandville', 'Kentwood', 'Standale', 'Walker', 'Wyoming', 'Alpine', 'Comstock Park',
             'Forest Hills', 'Jenison', 'Northview', 'Godwin Heights', 'Hudsonville', 'Ada', 'Cascade', 'Byron Center',
             'Belmont', 'Plainfield', 'Georgetown', 'Gaines', 'Cutlerville', 'Rockford', 'Comstock Park'}


def mapfile():
    """
    The map (`map.json`), for the minimap and the big map: the water and the parks as outlines, the streets as
    lines, all simplified, and the places to go to, each put on the nearest street.
    """
    index = json.load(open(os.path.join(OUT, 'index.json')))
    flat = lambda cs: [round(v) for xy in cs for v in xy]
    water, parks, roads, streets = [], [], [], []
    for r in read('base', 'water', ['subtype', 'class']):
        if r['subtype'] not in ('river', 'lake', 'water', 'pond', 'reservoir', 'canal', 'stream'):
            continue
        g = to_m(shapely.from_wkb(r['geometry']))
        for p in polys(g):
            if p.area > 1500:
                water.append(flat(p.simplify(5).exterior.coords))
        for l in lines(g):
            if r['subtype'] in ('river', 'canal') or (r['subtype'] == 'stream' and l.length > 400):
                roads.append([5 if r['subtype'] == 'stream' else 4] + flat(l.simplify(5).coords))
    for r in read('base', 'land_use', ['subtype', 'class']):
        if r['subtype'] not in ('park', 'golf', 'cemetery', 'protected') and r['class'] not in ('recreation_ground', 'nature_reserve'):
            continue
        if r['subtype'] == 'golf' and r['class'] not in ('golf_course',):
            continue
        for p in polys(to_m(shapely.from_wkb(r['geometry']))):
            if p.area > 4000:
                parks.append(flat(p.simplify(6).exterior.coords))
    KIND = {'motorway': 0, 'trunk': 0, 'primary': 1, 'secondary': 1, 'tertiary': 2, 'residential': 3, 'unclassified': 3, 'living_street': 3}
    for r in read('transportation', 'segment', ['subtype', 'class', 'road_flags']):
        if r.get('subtype') != 'road' or r.get('class') not in KIND:
            continue
        g = to_m(shapely.from_wkb(r['geometry']))
        flags = json.dumps(r.get('road_flags') or [], default=str)
        for l in lines(g):
            roads.append([KIND[r['class']]] + flat(l.simplify(3).coords))
            if KIND[r['class']] >= 1 and 'is_bridge' not in flags and 'is_tunnel' not in flags:
                streets.append(l)
    tree = STRtree(streets)
    def on_street(x, z):
        pt = shapely.Point(x, z)
        l = streets[tree.nearest(pt)]
        q = l.interpolate(l.project(pt))
        return round(q.x), round(q.y)
    places = []
    for name, lon, lat in PLACES:
        x, z = on_street((lon - LON0) * KX, -(lat - LAT0) * KZ)
        places.append({'name': name, 'x': x, 'z': z, 'kind': 'neighbourhood'})
    d = ds.dataset(f'{BUCKET}/theme=divisions/type=division/', filesystem=fs, format='parquet')
    for r in d.to_table(columns=['names', 'subtype', 'geometry'], filter=region()).to_pylist():
        name = (r['names'] or {}).get('primary')
        if name not in DIVISIONS or any(p['name'] == name for p in places):
            continue
        g = to_m(shapely.from_wkb(r['geometry'])).centroid
        x, z = on_street(g.x, g.y)
        places.append({'name': name, 'x': x, 'z': z, 'kind': 'town'})
    edge = [index['x0'], index['z0'], index['x0'] + index['ni'] * index['tile'], index['z0'] + index['nj'] * index['tile']]
    write(os.path.join(OUT, 'map.json'), {'edge': [round(v) for v in edge], 'water': water, 'parks': parks, 'roads': roads, 'places': places})
    print(f'map: {len(water)} waters, {len(parks)} parks, {len(roads)} lines, {len(places)} places', file=sys.stderr)


NAIP = 'https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPImagery/ImageServer/exportImage'
GREEN_STEP = 16


def green():
    """
    How green the ground is, from the USGS aerial photograph (NAIP, public domain), in 16 m cells, written into each
    tile as `green` (the share of the cell the photo shows as grass or leaf, 0-100): the tiles lay turf where it is
    green and paving where it is not, as downtown does from its own photograph.
    """
    import io, urllib.parse
    from PIL import Image
    Image.MAX_IMAGE_PIXELS = None
    index = json.load(open(os.path.join(OUT, 'index.json')))
    R = 6378137.0
    merc = lambda lon, lat: (math.radians(lon) * R, math.log(math.tan(math.pi / 4 + math.radians(lat) / 2)) * R)
    path = os.path.join(MCACHE, 'aerial.png')
    PIXEL = 4.0  # mercator metres a pixel: about 3 m on the ground here
    x0, y1 = merc(WEST, NORTH)
    x1, y0 = merc(EAST, SOUTH)
    W, H = int((x1 - x0) / PIXEL), int((y1 - y0) / PIXEL)
    if not os.path.exists(path):
        mosaic = Image.new('RGB', (W, H))
        nx, ny = math.ceil(W / 3800), math.ceil(H / 3800)
        for ty in range(ny):
            for tx in range(nx):
                px0, px1, py0, py1 = tx * W // nx, (tx + 1) * W // nx, ty * H // ny, (ty + 1) * H // ny
                bbox = (x0 + px0 * PIXEL, y1 - py1 * PIXEL, x0 + px1 * PIXEL, y1 - py0 * PIXEL)
                q = urllib.parse.urlencode({'bbox': ','.join(map(str, bbox)), 'bboxSR': 3857, 'imageSR': 3857, 'size': f'{px1 - px0},{py1 - py0}', 'format': 'png', 'f': 'image'})
                for k in range(4):
                    try:
                        data = urllib.request.urlopen(urllib.request.Request(f'{NAIP}?{q}', headers={'User-Agent': 'city-aerial'}), timeout=300).read()
                        break
                    except Exception:
                        if k == 3:
                            raise
                        time.sleep(5)
                mosaic.paste(Image.open(io.BytesIO(data)).convert('RGB'), (px0, py0))
                print(f'aerial {tx},{ty} of {nx}x{ny}', file=sys.stderr, flush=True)
        mosaic.save(path)
    img = np.asarray(Image.open(path).convert('RGB'), dtype=np.float32)
    r, g, b = img[..., 0], img[..., 1], img[..., 2]
    exg = (2 * g - r - b) / (r + g + b + 1)
    leafy = (exg > 0.04).astype(np.float32)
    T, step = index['tile'], GREEN_STEP
    n = int(T / step)
    count = 0
    for t in index['tiles']:
        i, j = t['i'], t['j']
        name = os.path.join(OUT, f't{i}_{j}.json')
        if not os.path.exists(name):
            continue
        bx0, bz0 = index['x0'] + i * T, index['z0'] + j * T
        # Each cell's middle in local metres, to lon/lat, to the photo's pixel; the share of leafy pixels round it.
        xs = bx0 + (np.arange(n) + 0.5) * step
        zs = bz0 + (np.arange(n) + 0.5) * step
        lon = LON0 + xs / KX
        lat = LAT0 - zs / KZ
        mx = np.radians(lon) * R
        my = np.log(np.tan(np.pi / 4 + np.radians(lat) / 2)) * R
        px = ((mx - x0) / PIXEL).astype(int)
        py = ((y1 - my) / PIXEL).astype(int)
        half = int(step / 2 / PIXEL * 1.37) + 1
        rows = []
        for yy in py:
            row = []
            for xx in px:
                a0, a1, c0, c1 = max(0, yy - half), min(H, yy + half), max(0, xx - half), min(W, xx + half)
                row.append(int(round(100 * float(leafy[a0:a1, c0:c1].mean()))) if a1 > a0 and c1 > c0 else 0)
            rows.append(row)
        d = json.load(open(name))
        d['green'] = {'step': step, 'x0': round(bx0, 2), 'z0': round(bz0, 2), 'cols': n, 'rows': n, 'green': rows}
        write(name, d)
        count += 1
    print(f'green: {count} tiles', file=sys.stderr)


SIGNED = {
    'drink': ('bar', 'pub', 'lounge', 'brewery', 'tavern', 'nightclub', 'winery', 'distillery', 'cocktail', 'beer', 'wine_bar'),
    'food': ('restaurant', 'eatery', 'pizza', 'bakery', 'cafe', 'coffee', 'diner', 'juice', 'ice_cream', 'deli', 'creperie', 'tea', 'dessert', 'donut', 'bagel', 'food_truck'),
    'venue': ('music_venue', 'theater', 'theatre', 'cinema', 'gallery', 'museum', 'event_venue', 'comedy'),
    'shop': ('store', 'shop', 'boutique', 'market', 'books', 'records', 'pharmacy', 'grocery', 'florist'),
    'service': ('barber', 'salon', 'tattoo', 'piercing', 'beauty', 'nail'),
}
UNSIGNED = ('ATM', 'Redbox', 'UPS ', 'Bitcoin', 'MoneyGram', 'Western Union', 'Amazon Locker', 'Coinstar', 'Ventures', 'Management', 'Holdings', 'Group', 'Consulting')
# What a name says it is, over what the map files it under (a public house filed as an event venue).
DRINKY = re.compile(r"\b(Pub|Public House|Saloon|Tavern|Lounge|Bar|Brewing|Brewery|Taproom|Tap Room|Cellars|Distillery|Hall)\b")


def places():
    """
    The businesses with a sign over their door (Overture's places: bars, restaurants, cafes, shops, venues, barbers),
    written into each tile as `places`: [name, x, z, kind], kind one of drink, food, venue, shop, service.
    """
    rows = read('places', 'place', ['names', 'basic_category', 'confidence', 'operating_status'])
    index = json.load(open(os.path.join(OUT, 'index.json')))
    T = index['tile']
    by = {}
    for r in rows:
        name = (r.get('names') or {}).get('primary')
        cat = r.get('basic_category') or ''
        if not name or (r.get('confidence') or 0) < 0.8 or r.get('operating_status') in ('permanently_closed', 'temporarily_closed'):
            continue
        if any(u in name for u in UNSIGNED) or len(name) > 34:
            continue
        # By whole words of the category (a sport_team is no tea room; a smoothie_juice_bar no bar).
        tokens = cat.split('_')
        if 'juice' in tokens or 'smoothie' in tokens:
            tokens = ['juice']
        kind = next((k for k, words in SIGNED.items() if any(('_' in w and w in cat) or w in tokens or w + 's' in tokens for w in words)), None)
        if DRINKY.search(name) and kind in (None, 'food', 'venue') and 'Coffee' not in name and 'Nail' not in name:
            kind = 'drink' if kind != 'venue' else 'venue'
        if not kind:
            continue
        g = to_m(shapely.from_wkb(r['geometry']))
        cx0, cz0, cx1, cz1 = index['core']
        key = 'core' if cx0 < g.x < cx1 and cz0 < g.y < cz1 else (int(math.floor((g.x - index['x0']) / T)), int(math.floor((g.y - index['z0']) / T)))
        by.setdefault(key, []).append([name, round(g.x, 1), round(g.y, 1), kind])
    n = 0
    for t in index['tiles']:
        name = os.path.join(OUT, f"t{t['i']}_{t['j']}.json")
        if not os.path.exists(name):
            continue
        d = json.load(open(name))
        d['places'] = by.get((t['i'], t['j']), [])
        n += len(d['places'])
        write(name, d)
    write(os.path.join(DATA, 'places.json'), by.get('core', []))
    print(f'places: {n} signed businesses in the tiles, {len(by.get("core", []))} downtown', file=sys.stderr)


if __name__ == '__main__':
    if sys.argv[1:] == ['far']:
        far()
    elif sys.argv[1:] == ['map']:
        mapfile()
    elif sys.argv[1:] == ['green']:
        green()
    elif sys.argv[1:] == ['places']:
        places()
    else:
        main(), far(), mapfile(), green(), places()
        import uses
        uses.main()  # last: it reads the tiles' land use and places
