#!/usr/bin/env python3
"""
Fetches the map of a stretch of a city from Overture Maps (open data on S3,
built from OpenStreetMap, Microsoft and Google footprints, and others) and its
ground from the AWS Terrain Tiles (SRTM, 30 m), and writes them as plain JSON
in local metres: x east, z south, the middle of the area at (0, 0).

    pip install pyarrow s3fs shapely
    python3 scripts/fetch.py            # downtown Grand Rapids -> data/

Everything is read straight from S3 with no credentials (anonymous). Overture
data is ODbL / CDLA; keep the attribution the licences ask for.
"""
import gzip, json, math, os, struct, sys, time, urllib.request
import numpy as np
import pyarrow.compute as pc
import pyarrow.dataset as ds
import s3fs
import shapely
from shapely.geometry import box
from shapely import transform

RELEASE = '2026-10-21.0'
BUCKET = 'overturemaps-us-west-2/release/' + RELEASE
# Downtown Grand Rapids, Michigan: the Grand River, the arena, Calder Plaza, the Blue Bridge.
WEST, SOUTH, EAST, NORTH = -85.686, 42.954, -85.650, 42.974
LON0, LAT0 = (WEST + EAST) / 2, (SOUTH + NORTH) / 2
KX = 111320 * math.cos(math.radians(LAT0))
KZ = 110574
OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'data')

fs = s3fs.S3FileSystem(anon=True, client_kwargs={'region_name': 'us-west-2'})


def to_m(g):
    """A lon/lat geometry in local metres (x east, z south), rounded to 5 cm."""
    return transform(g, lambda c: np.round(np.column_stack([(c[:, 0] - LON0) * KX, -(c[:, 1] - LAT0) * KZ]), 2))


def region():
    f = pc.field
    return (f('bbox', 'xmax') > WEST) & (f('bbox', 'xmin') < EAST) & (f('bbox', 'ymax') > SOUTH) & (f('bbox', 'ymin') < NORTH)


def read(theme, kind, columns):
    t = time.time()
    d = ds.dataset(f'{BUCKET}/theme={theme}/type={kind}/', filesystem=fs, format='parquet')
    cols = [c for c in columns if c in d.schema.names]
    tb = d.to_table(columns=cols + ['geometry'], filter=region())
    print(f'{theme}/{kind}: {tb.num_rows} rows in {time.time() - t:.0f}s', file=sys.stderr)
    return tb.to_pylist()


def name_of(n):
    return (n or {}).get('primary')


def rings(poly):
    return [[[float(x), float(z)] for x, z in poly.exterior.coords]] + [[[float(x), float(z)] for x, z in h.coords] for h in poly.interiors]


def polys(g):
    g = shapely.make_valid(g) if not g.is_valid else g
    if g.geom_type == 'Polygon':
        return [g]
    if g.geom_type in ('MultiPolygon', 'GeometryCollection'):
        return [p for p in g.geoms if p.geom_type == 'Polygon']
    return []


def lines(g):
    if g.geom_type == 'LineString':
        return [g]
    if g.geom_type in ('MultiLineString', 'GeometryCollection'):
        return [p for p in g.geoms if p.geom_type == 'LineString']
    return []


def write(name, data):
    path = os.path.join(OUT, name)
    with open(path, 'w') as f:
        json.dump(data, f, separators=(',', ':'))
    print(f'wrote {name}: {len(data)} items, {os.path.getsize(path) // 1024} KB', file=sys.stderr)


def main():
    os.makedirs(OUT, exist_ok=True)
    half_x = (EAST - WEST) / 2 * KX
    half_z = (NORTH - SOUTH) / 2 * KZ
    clip = box(-half_x, -half_z, half_x, half_z)

    buildings = []
    for r in read('buildings', 'building', ['id', 'names', 'height', 'num_floors', 'min_height', 'class', 'subtype', 'is_underground',
                                           'facade_color', 'facade_material', 'roof_material', 'roof_shape', 'roof_color', 'roof_height']):
        if r.get('is_underground'):
            continue
        g = to_m(shapely.from_wkb(r['geometry']))
        for p in polys(g):
            p = p.intersection(clip) if not clip.contains(p) else p
            for q in polys(p):
                if q.area < 8:
                    continue
                buildings.append({
                    'id': r['id'], 'rings': rings(q), 'height': r['height'], 'floors': r['num_floors'], 'min': r['min_height'],
                    'class': r['class'], 'subtype': r['subtype'], 'name': name_of(r['names']),
                    'facade': r.get('facade_material'), 'color': r.get('facade_color'), 'roof': r.get('roof_shape'),
                    'roofMaterial': r.get('roof_material'), 'roofColor': r.get('roof_color'),
                })
    write('buildings.json', buildings)

    roads = []
    for r in read('transportation', 'segment', ['id', 'names', 'subtype', 'class', 'subclass', 'road_surface', 'road_flags', 'level_rules', 'width_rules']):
        g = to_m(shapely.from_wkb(r['geometry']))
        for l in lines(g.intersection(clip)):
            if l.length < 1:
                continue
            roads.append({
                'line': [[float(x), float(z)] for x, z in l.coords], 'subtype': r['subtype'], 'class': r['class'], 'subclass': r['subclass'],
                'surface': r['road_surface'], 'flags': r['road_flags'], 'level': r['level_rules'], 'width': r['width_rules'], 'name': name_of(r['names']),
            })
    write('roads.json', roads)

    for kind, columns, out in (
        ('water', ['subtype', 'class', 'names', 'is_intermittent'], 'water.json'),
        ('land_use', ['subtype', 'class', 'names'], 'landuse.json'),
        ('land', ['subtype', 'class', 'names'], 'land.json'),
        ('infrastructure', ['subtype', 'class', 'names'], 'infrastructure.json'),
        ('bridge', ['subtype', 'class', 'names'], 'bridges.json'),
    ):
        items = []
        try:
            rows = read('base', kind, columns)
        except Exception as e:  # a release may not have every kind
            print(f'base/{kind}: skipped ({type(e).__name__})', file=sys.stderr)
            continue
        for r in rows:
            g = to_m(shapely.from_wkb(r['geometry']))
            g = g.intersection(clip)
            item = {'subtype': r.get('subtype'), 'class': r.get('class'), 'name': name_of(r.get('names'))}
            for p in polys(g):
                if p.area >= 4:
                    items.append({**item, 'rings': rings(p)})
            for l in lines(g):
                if l.length >= 2:
                    items.append({**item, 'line': [[float(x), float(z)] for x, z in l.coords]})
        write(out, items)

    elevation(half_x, half_z)


def elevation(half_x, half_z):
    """The SRTM tile over the area, resampled to a grid in local metres: 30 m cells, heights in metres above sea level."""
    lat_i, lon_i = math.floor(SOUTH), math.floor(WEST)
    tag = f"{'N' if lat_i >= 0 else 'S'}{abs(lat_i):02d}{'E' if lon_i >= 0 else 'W'}{abs(lon_i):03d}"
    url = f'https://elevation-tiles-prod.s3.amazonaws.com/skadi/{tag[:3]}/{tag}.hgt.gz'
    cache = os.path.join(OUT, '..', '..', '.cache')
    os.makedirs(cache, exist_ok=True)
    path = os.path.join(cache, tag + '.hgt.gz')
    if not os.path.exists(path):
        print('downloading', url, file=sys.stderr)
        urllib.request.urlretrieve(url, path)
    raw = np.frombuffer(gzip.open(path).read(), dtype='>i2')
    n = int(math.sqrt(raw.size))
    hgt = raw.reshape(n, n).astype(np.float32)
    hgt[hgt < -1000] = np.nan

    def at(lon, lat):  # bilinear
        fx = (lon - lon_i) * (n - 1)
        fy = (lat_i + 1 - lat) * (n - 1)
        x0, y0 = int(fx), int(fy)
        tx, ty = fx - x0, fy - y0
        a, b, c, d = hgt[y0, x0], hgt[y0, x0 + 1], hgt[y0 + 1, x0], hgt[y0 + 1, x0 + 1]
        return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty

    step = 30
    xs = np.arange(-half_x, half_x + step, step)
    zs = np.arange(-half_z, half_z + step, step)
    grid = [[round(float(at(LON0 + x / KX, LAT0 - z / KZ)), 1) for x in xs] for z in zs]
    out = {'x0': float(xs[0]), 'z0': float(zs[0]), 'step': step, 'cols': len(xs), 'rows': len(zs), 'heights': grid}
    with open(os.path.join(OUT, 'elevation.json'), 'w') as f:
        json.dump(out, f, separators=(',', ':'))
    flat = np.array(grid)
    print(f'elevation {len(xs)}x{len(zs)}: {flat.min():.0f}..{flat.max():.0f} m', file=sys.stderr)
    with open(os.path.join(OUT, 'area.json'), 'w') as f:
        json.dump({'lon0': LON0, 'lat0': LAT0, 'halfX': half_x, 'halfZ': half_z, 'release': RELEASE}, f)


if __name__ == '__main__':
    main()
