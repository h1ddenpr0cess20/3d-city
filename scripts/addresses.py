#!/usr/bin/env python3
"""
Writes public/data/addresses.json: every street address of the area (Kent County's and Ottawa County's parcels inside
metro.py's bounds) with where it is, for the game's "Go to an address" (src/addresses.js):

    python3 scripts/addresses.py       # needs scripts/uses.py's parcels (.cache/), fetched on the first run

    { "streets": [[street, city, [numbers...], [x...], [z...]], ...] }

one entry for each street in each town, its numbers in order, with where each is in metres from the middle of the
map (x east, z south), as the rest of the data. A parcel's address is put at the middle of its lot.
"""
import json, os, sys
import numpy as np
import shapely
import uses

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', 'public', 'data', 'addresses.json')


def clean(s):
    return ' '.join(str(s or '').upper().replace(',', ' ').split())


def kent():
    import pyogrio, zipfile
    from pyproj import Transformer
    gdb = os.path.join(uses.CACHE, 'kent-parcels', 'KentParcels.gdb')
    if not os.path.exists(gdb):
        z = os.path.join(uses.CACHE, 'kent-parcels', 'KentParcels.gdb.zip')
        uses.download(uses.KENT_ITEM, z)
        zipfile.ZipFile(z).extractall(os.path.join(uses.CACHE, 'kent-parcels'))
    meta, _, geom, fields = pyogrio.raw.read(gdb, columns=['PROPERTYADDRESS', 'PROPADDRESSCITY', 'INROW_FLAG', 'COMMONELEMENT_FLAG'])
    col = {n: f.astype(str) for n, f in zip(meta['fields'], fields)}
    tr = Transformer.from_crs(2253, 4326, always_xy=True)
    gs = shapely.from_wkb(geom)
    pts = shapely.point_on_surface(gs)
    lon, lat = tr.transform(shapely.get_x(pts), shapely.get_y(pts))
    x, z = uses.metres(np.asarray(lon), np.asarray(lat))
    inside = (np.asarray(lon) > uses.WEST) & (np.asarray(lon) < uses.EAST) & (np.asarray(lat) > uses.SOUTH) & (np.asarray(lat) < uses.NORTH)
    for k in np.nonzero(inside)[0]:
        if col['INROW_FLAG'][k] == 'Yes' or col['COMMONELEMENT_FLAG'][k] == 'Yes':
            continue
        yield clean(col['PROPERTYADDRESS'][k]), clean(col['PROPADDRESSCITY'][k]), float(x[k]), float(z[k])


def ottawa():
    rows = uses.fetch_service(uses.OTTAWA, 'FinalPIN,PropertyAddress,PropertyCity', os.path.join(uses.CACHE, 'ottawa-parcels', 'addresses.json'), 'Ottawa addresses')
    for rings, a in rows:
        if not a.get('PropertyAddress'):
            continue
        ps = uses.esri_polygons([[list(uses.metres(*c)) for c in r] for r in rings])
        if not ps:
            continue
        p = max(ps, key=lambda q: q.area).representative_point()
        yield clean(a['PropertyAddress']), clean(a.get('PropertyCity')), p.x, p.y


def main():
    by, seen = {}, set()
    n = 0
    for source in (kent(), ottawa()):
        for addr, city, x, z in source:
            head, _, street = addr.partition(' ')
            if not head.isdigit() or not street:
                continue
            key = (street, city)
            if (key, head) in seen:
                continue
            seen.add((key, head))
            by.setdefault(key, []).append((int(head), round(x), round(z)))
            n += 1
    streets = []
    for (street, city), rows in sorted(by.items()):
        rows.sort()
        streets.append([street, city, [r[0] for r in rows], [r[1] for r in rows], [r[2] for r in rows]])
    with open(OUT, 'w') as f:
        json.dump({'streets': streets}, f, separators=(',', ':'))
    print(f'{n} addresses on {len(streets)} streets: {os.path.getsize(OUT) / 1e6:.1f} MB', file=sys.stderr)


if __name__ == '__main__':
    main()
