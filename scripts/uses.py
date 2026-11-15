#!/usr/bin/env python3
"""
Tags every building with what it is, and where that came from:

    python3 scripts/metro.py uses          # or: python3 scripts/uses.py

writes `use`, `useFrom` and `useConfidence` into every building of the tiles (public/metro/t*.json) and of downtown
(public/data/buildings.json). It reads what the other steps have already written (the tiles' land use and `places`,
downtown's `places.json`) and the assessors' parcels, so it needs no Overture download:

    pip install shapely pyproj pyogrio

`use` is one of USES below. `useFrom`, in the order they are tried:

- `named`: a landmark in src/city/looks.js (what its name says, else what the map calls it).
- `map`: Overture's own class (or subtype) of the building.
- `places`: the businesses with a sign inside it (a bar, a restaurant, a shop; under flats or offices, `mixed`).
- `parcel`: the assessor's property class of the parcel it stands on (401 residential, 201 commercial, 301
  industrial, ...), read with its shape: the biggest building on a house's lot is the house, the others are its
  garages and sheds.
- `landuse`: the land-use polygon it stands in (residential, commercial, industrial, school, church).
- `shape`: its size, height and form (a 9 m by 12 m two-storey block among houses is a house).

`useConfidence`: `high` for map and named, `mid` for places, parcel and landuse, `low` for shape.

Parcels (public, fetched once into .cache/, a few minutes):
- Kent County: the county's GIS portal's "Kent County Parcels" geodatabase (every parcel of the county, with PROPERTYCLASS).
- Ottawa County (Georgetown, Hudsonville, Jenison's side): its ParcelsPublic feature service (PropertyClass).
- The City of Grand Rapids' own parcels (dwelling units per parcel; tells flats from a house on a commercial lot).
"""
import glob, json, math, os, re, sys, time, urllib.parse, urllib.request
import numpy as np
import shapely
from shapely.geometry import Polygon, box
from shapely.strtree import STRtree

LON0, LAT0 = -85.668, 42.964
WEST, SOUTH, EAST, NORTH = -85.87, 42.81, -85.45, 43.11
KX = 111320 * math.cos(math.radians(LAT0))
KZ = 110574
HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, '..', 'public', 'data')
OUT = os.path.join(HERE, '..', 'public', 'metro')
CACHE = os.path.join(HERE, '..', '.cache')
KENT_ITEM = 'https://gis.kentcountymi.gov/agisportal/sharing/rest/content/items/ce7d5df4608846deaef15c16bb155362/data'
OTTAWA = 'https://gis.miottawa.org/arcgis/rest/services/HostedServices/ParcelsPublic/FeatureServer/0/query'
CITY = 'https://services2.arcgis.com/L81TiOwAPO1ZvU9b/arcgis/rest/services/Parcels_DecadeBuilt_NeighbClass/FeatureServer/0/query'

USES = ('house', 'townhouse', 'apartments', 'office', 'shop', 'restaurant', 'bar', 'hotel', 'church', 'school', 'university',
        'hospital', 'civic', 'industrial', 'warehouse', 'garage', 'parking', 'shed', 'stadium', 'station', 'mixed')

# What Overture's class says (or, where it has none, its subtype). A few are read with the shape: see from_map.
CLASS_USE = {
    'house': 'house', 'detached': 'house', 'semidetached_house': 'house', 'bungalow': 'house', 'cabin': 'house', 'farm': 'house',
    'static_caravan': 'house', 'houseboat': 'house', 'residential': 'house', 'terrace': 'townhouse', 'apartments': 'apartments',
    'dormitory': 'apartments', 'garage': 'garage', 'garages': 'garage', 'carport': 'garage', 'parking': 'parking',
    'shed': 'shed', 'barn': 'shed', 'farm_auxiliary': 'shed', 'stable': 'shed', 'greenhouse': 'shed', 'outbuilding': 'shed',
    'roof': 'shed', 'shelter': 'shed', 'boathouse': 'shed', 'pavilion': 'shed', 'service': 'shed', 'cowshed': 'shed', 'silo': 'shed',
    'retail': 'shop', 'commercial': 'shop', 'supermarket': 'shop', 'kiosk': 'shop', 'office': 'office', 'hotel': 'hotel',
    'industrial': 'industrial', 'factory': 'industrial', 'warehouse': 'warehouse', 'church': 'church', 'chapel': 'church',
    'cathedral': 'church', 'mosque': 'church', 'synagogue': 'church', 'temple': 'church', 'religious': 'church',
    'school': 'school', 'kindergarten': 'school', 'education': 'school', 'university': 'university', 'college': 'university',
    'hospital': 'hospital', 'medical': 'hospital', 'civic': 'civic', 'government': 'civic', 'public': 'civic', 'library': 'civic',
    'fire_station': 'civic', 'post_office': 'civic', 'townhall': 'civic', 'entertainment': 'civic', 'stadium': 'stadium',
    'grandstand': 'stadium', 'train_station': 'station', 'transportation': 'station', 'agricultural': 'shed',
}
PLACE_USE = {'drink': 'bar', 'food': 'restaurant', 'shop': 'shop', 'service': 'shop', 'venue': 'civic'}
PLACE_RANK = {'bar': 0, 'restaurant': 1, 'shop': 2, 'civic': 3}
# What a name says it is.
NAMED = [
    (re.compile(r'\b(church|chapel|cathedral|temple|synagogue|mosque|basilica|parish)\b', re.I), 'church'),
    (re.compile(r'\b(hospital|medical center|clinic)\b', re.I), 'hospital'),
    (re.compile(r'\b(university|college|institute)\b', re.I), 'university'),
    (re.compile(r'\b(school|academy|elementary|middle school|high school)\b', re.I), 'school'),
    (re.compile(r'\b(hotel|inn|suites|marriott|hilton|hyatt|lodge|grand plaza)\b', re.I), 'hotel'),
    (re.compile(r'\b(market|mall|marketplace)\b', re.I), 'shop'),
    (re.compile(r'\b(stadium|arena|amphitheat\w*|ballpark)\b', re.I), 'stadium'),
    (re.compile(r'\b(station|terminal|depot)\b', re.I), 'station'),
    (re.compile(r'\b(parking|ramp|garage)\b', re.I), 'parking'),
    (re.compile(r'\b(museum|library|courthouse|city hall|fire|police|post office|center|centre|hall)\b', re.I), 'civic'),
    (re.compile(r'\b(apartments?|lofts?|flats|residences|towers?|condos?)\b', re.I), 'apartments'),
    (re.compile(r'\b(building|plaza|bank|trust|office)\b', re.I), 'office'),
]


# Landmarks whose name says nothing of what they are.
NAMED_USE = {'Pyramid Scheme': 'bar'}


def metres(lon, lat):
    return (lon - LON0) * KX, -(lat - LAT0) * KZ


def poly_of(rings):
    return Polygon(rings[0], rings[1:]) if len(rings) > 1 else Polygon(rings[0])


# ----------------------------------------------------------------- the parcels

def download(url, path, tries=5):
    if os.path.exists(path):
        return
    os.makedirs(os.path.dirname(path), exist_ok=True)
    for t in range(tries):
        try:
            print('downloading', url.split('?')[0], file=sys.stderr, flush=True)
            urllib.request.urlretrieve(url, path + '.part')
            os.replace(path + '.part', path)
            return
        except Exception as e:
            print('  retry:', type(e).__name__, file=sys.stderr)
            time.sleep(3 * (t + 1))
    raise RuntimeError(f'could not download {url}')


def arcgis(url, params, tries=6):
    for t in range(tries):
        try:
            return json.load(urllib.request.urlopen(url + '?' + urllib.parse.urlencode({**params, 'f': 'json'}), timeout=120))
        except Exception as e:
            err = e
            time.sleep(2 * (t + 1))
    raise err


def esri_polygons(rings):
    """An Esri polygon's rings (clockwise ones are outsides, the others holes in them) as shapely polygons."""
    outs, holes = [], []
    for r in rings:
        if len(r) < 4:
            continue
        a = sum(r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1] for i in range(len(r) - 1)) / 2
        (outs if a < 0 else holes).append(r)
    if not outs:
        outs, holes = holes, []
    polys = []
    for o in outs:
        p = Polygon(o)
        mine = [h for h in holes if p.contains(Polygon(h).representative_point())]
        polys.append(Polygon(o, mine) if mine else p)
    return [shapely.make_valid(p) if not p.is_valid else p for p in polys]


def fetch_service(url, fields, path, label):
    """Every parcel of an Esri feature service inside the area, as [[rings (lon/lat)], {fields}], cached as JSON."""
    if os.path.exists(path):
        return json.load(open(path))
    env = dict(geometry=f'{WEST},{SOUTH},{EAST},{NORTH}', geometryType='esriGeometryEnvelope', inSR=4326, spatialRel='esriSpatialRelIntersects')
    n = arcgis(url, dict(returnCountOnly='true', where='1=1', **env))['count']
    out, off, seen = [], 0, set()
    while off < n:
        d = arcgis(url, dict(where='1=1', outFields=fields, outSR=4326, returnGeometry='true', maxAllowableOffset=0.00001,
                             orderByFields='OBJECTID' if 'ottawa' in url else 'FID', resultOffset=off, resultRecordCount=300, **env))
        fs = d.get('features', [])
        if not fs:
            break
        for f in fs:
            out.append([f['geometry']['rings'], f['attributes']])
        off += len(fs)
        print(f'  {label}: {off}/{n}', file=sys.stderr, end='\r', flush=True)
    print(file=sys.stderr)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    json.dump(out, open(path, 'w'), separators=(',', ':'))
    return out


def parcels():
    """The parcels of the area in metres: [(polygon, class, dwellings)], the county's and the city's, the smallest first to find."""
    from pyproj import Transformer
    import pyogrio
    import zipfile
    out = []
    # Kent County's geodatabase, in the state's feet.
    gdb = os.path.join(CACHE, 'kent-parcels', 'KentParcels.gdb')
    if not os.path.exists(gdb):
        z = os.path.join(CACHE, 'kent-parcels', 'KentParcels.gdb.zip')
        download(KENT_ITEM, z)
        zipfile.ZipFile(z).extractall(os.path.join(CACHE, 'kent-parcels'))
    meta, _, geom, fields = pyogrio.raw.read(gdb, columns=['PROPERTYCLASS', 'INROW_FLAG', 'COMMONELEMENT_FLAG'])
    tr = Transformer.from_crs(2253, 4326, always_xy=True)
    col = {name: f.astype(str) for name, f in zip(meta['fields'], fields)}  # in the file's order, not as asked for
    cls, inrow, common = col['PROPERTYCLASS'], col['INROW_FLAG'], col['COMMONELEMENT_FLAG']
    gs = shapely.from_wkb(geom)
    bx = shapely.bounds(gs)
    lon0, lat0 = tr.transform(bx[:, 0], bx[:, 1])
    lon1, lat1 = tr.transform(bx[:, 2], bx[:, 3])
    keep = (inrow != 'Yes') & (common != 'Yes') & (lon1 > WEST) & (lon0 < EAST) & (lat1 > SOUTH) & (lat0 < NORTH)
    idx = np.nonzero(keep)[0]
    gs = shapely.transform(gs[idx], lambda c: np.column_stack(metres(*tr.transform(c[:, 0], c[:, 1]))))
    n = 0
    for k, g in zip(idx, gs):
        for p in (g.geoms if g.geom_type == 'MultiPolygon' else [g]):
            if p.geom_type == 'Polygon' and not p.is_empty:
                out.append((p, cls[k].strip(), None, 'kent'))
                n += 1
    print(f'Kent parcels: {n}', file=sys.stderr)
    # Ottawa County's.
    ott = fetch_service(OTTAWA, 'FinalPIN,PropertyClass', os.path.join(CACHE, 'ottawa-parcels', 'parcels.json'), 'Ottawa parcels')
    seen, n = set(), 0
    for rings, a in ott:
        if a.get('FinalPIN') in seen or not a.get('PropertyClass'):
            continue
        seen.add(a.get('FinalPIN'))
        for p in esri_polygons([[list(metres(*c)) for c in r] for r in rings]):
            out.append((p, a['PropertyClass'].strip(), None, 'ottawa'))
            n += 1
    print(f'Ottawa parcels: {n}', file=sys.stderr)
    # The city's, for the dwellings on each.
    city = fetch_service(CITY, 'PNUM,PROPERTYCL,DwellingUn', os.path.join(CACHE, 'gr-city-parcels', 'parcels.json'), 'City parcels')
    dw = []
    for rings, a in city:
        if not a.get('DwellingUn'):
            continue
        for p in esri_polygons([[list(metres(*c)) for c in r] for r in rings]):
            dw.append((p, int(a['DwellingUn'])))
    print(f'City parcels with dwellings: {len(dw)}', file=sys.stderr)
    return out, dw


class Parcels:
    def __init__(self):
        rows, dw = parcels()
        self.rows = rows
        self.tree = STRtree([r[0] for r in rows])
        self.dw = dw
        self.dwtree = STRtree([r[0] for r in dw])

    def at(self, pt):
        """(class, parcel id, dwellings) of the smallest parcel holding the point."""
        best = None
        for k in self.tree.query(pt, predicate='within'):
            p = self.rows[k][0]
            if best is None or p.area < self.rows[best][0].area:
                best = k
        if best is None:
            return None
        n = None
        for k in self.dwtree.query(pt, predicate='within'):
            n = self.dw[k][1]
        return self.rows[best][1], best, n


# --------------------------------------------------------------- the reading

def shape_use(area, h, floors=None):
    """What a building is by its size, height and form alone (the last resort)."""
    if floors and floors > 0:
        h = max(h or 0, floors * 3.2)
    h = h or (3.5 if area < 60 else 7)
    if h >= 24:
        return 'office' if area > 400 else 'apartments'
    if area >= 4000:
        return 'warehouse' if h <= 14 else 'office'
    if area < 18:
        return 'shed'
    if area <= 70 and h <= 4.8:
        return 'garage'
    if area <= 45:
        return 'garage' if h <= 7.5 else 'shed'
    if area <= 400 and h <= 11:
        return 'house'
    if area <= 400:
        return 'apartments'
    if h >= 9 and area <= 3000:
        return 'apartments'
    return 'shop' if h <= 9 else 'office'


def from_map(b, area, h):
    """The use Overture's class says, where it has one."""
    cls = b.get('class') or b.get('subtype')
    use = CLASS_USE.get(cls)
    if use is None:
        return None
    # `residential`, `commercial` and the like are kinds of land use more than of building: read them with the shape.
    if cls in ('residential',) and (area > 400 or h >= 11):
        use = 'apartments'
    elif cls in ('commercial',):
        use = 'office' if h >= 13 or area > 2500 else 'shop'
    elif cls in ('service', 'agricultural', 'outbuilding') and area > 70:
        use = shape_use(area, h)
    return use


def from_places(b, area, h, floors, pts):
    """A business inside the building: what it sells, and `mixed` where there is more building above it."""
    kinds = sorted((PLACE_USE[k] for k in pts if k in PLACE_USE), key=lambda u: PLACE_RANK[u])
    if not kinds:
        return None
    if (h or 0) >= 10 or (floors or 0) >= 3:
        return 'mixed'
    return kinds[0]


def from_parcel(klass, area, h, floors, rank, dwellings, near_house=False):
    """What the assessor's class says of a building on the parcel, read with its form and whether it is the main building."""
    big = area >= 400 or (h or 0) >= 11
    out = rank > 0  # not the biggest building of its parcel: an outbuilding
    if klass in ('401', '403'):
        # A detached garage: small, low or under a pitched roof (the lidar reads a gable's ridge, 5 to 7 m), and either one
        # of several on the lot, or alone by a house (the house on the next lot, or the map has not got it).
        if area < 18:
            return 'shed'
        if out and area <= 110 and (h or 0) <= 7.5:
            return 'garage'
        if out and area <= 110:
            return 'shed'
        if area <= 50:
            return 'garage' if (h or 0) <= 7.5 else 'shed'
        if area <= 75 and (h or 0) <= 5.5 and near_house:
            return 'garage'
        if big and ((h or 0) >= 9 or area >= 600):
            return 'apartments'
        return 'house'
    if klass in ('407',):
        return 'townhouse' if area <= 260 and (h or 0) <= 11 else 'apartments'
    if klass in ('402', '202', '302'):  # vacant: what stands on it is small
        return shape_use(area, h, floors) if area > 90 else ('garage' if area >= 18 else 'shed')
    if klass in ('201', '207'):
        if dwellings and dwellings >= 3:
            return 'mixed' if (h or 0) >= 7 and area < 900 and klass == '201' else 'apartments'
        if out and area <= 60:
            return 'shed'
        if (h or 0) >= 13:
            return 'office'
        if area >= 3000 and (h or 0) <= 10:
            return 'warehouse' if klass == '201' else 'shop'
        if area <= 70 and (h or 0) <= 4.8:
            return 'garage'
        return 'office' if klass == '207' and (h or 0) >= 7 else 'shop'
    if klass in ('301', '302', '307'):
        if area <= 40 and (h or 0) <= 4.8:
            return 'shed'
        return 'warehouse' if area >= 1500 and (h or 0) <= 12 else 'industrial'
    if klass in ('101', '102'):
        if rank == 0 and 60 <= area <= 400 and (h or 0) <= 11:
            return 'house'
        return 'shed'
    return None


LAND = {  # Overture land-use (subtype, class) -> what stands on it
    ('residential', 'residential'): 'house', ('developed', 'commercial'): 'shop', ('developed', 'retail'): 'shop',
    ('developed', 'industrial'): 'industrial', ('education', 'school'): 'school', ('education', 'university'): 'university',
    ('education', 'college'): 'university', ('religious', 'religious'): 'church', ('medical', 'hospital'): 'hospital',
}


def from_landuse(kind, area, h, floors):
    if kind == 'house':
        u = shape_use(area, h, floors)
        return u if u in ('house', 'apartments', 'garage', 'shed') else 'house'
    if kind == 'shop':
        u = shape_use(area, h, floors)
        return u if u in ('shop', 'office', 'garage', 'shed', 'warehouse', 'apartments') else 'shop'
    if kind == 'industrial':
        return 'warehouse' if area >= 1500 and (h or 0) <= 12 else ('shed' if area <= 40 else 'industrial')
    return kind


def looks_names():
    """The names and ids src/city/looks.js has a look for (its LOOKS table)."""
    src = open(os.path.join(HERE, '..', 'src', 'city', 'looks.js')).read()
    body = src[src.index('export const LOOKS = {'):]
    body = body[:body.index('\n};')]
    keys = set(re.findall(r"^  '([^']+)':", body, re.M)) | set(re.findall(r'^  "([^"]+)":', body, re.M))
    keys |= set(re.findall(r'^  ([A-Za-z_][\w]*):', body, re.M))
    return keys


def area_of(rings):
    r = rings[0]
    return abs(sum(r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1] for i in range(len(r) - 1))) / 2


def height_of(b):
    if b.get('height'):
        return b['height']
    m = b.get('measured')
    if m and m.get('height'):
        return m['height']
    if b.get('floors'):
        return b['floors'] * 3.6
    return None


def tag(buildings, parcels_, landuse, places, named_keys):
    """Writes `use`, `useFrom`, `useConfidence` into each of the buildings (a tile's, or downtown's); returns counts by source."""
    n = {}
    if not buildings:
        return n
    polys = [poly_of(b['rings']) for b in buildings]
    pts = [p.representative_point() if p.is_valid else p.centroid for p in polys]
    # The business points inside each building (or at its wall).
    inside = [[] for _ in buildings]
    if places:
        tree = STRtree(polys)
        pp = shapely.points([[p[1], p[2]] for p in places])
        for pi, bi in zip(*tree.query(pp, predicate='dwithin', distance=1.5)):
            inside[bi].append(places[pi][3])
    # The land use each stands in (the smallest polygon of the kinds that say what stands there).
    ground = [None] * len(buildings)
    if landuse:
        lp = [(poly_of(l['rings']), LAND[(l.get('subtype'), l.get('class'))]) for l in landuse if 'rings' in l and (l.get('subtype'), l.get('class')) in LAND]
        if lp:
            lt = STRtree([p for p, _ in lp])
            for bi, pt in enumerate(pts):
                best = None
                for k in lt.query(pt, predicate='within'):
                    if best is None or lp[k][0].area < lp[best][0].area:
                        best = k
                if best is not None:
                    ground[bi] = lp[best][1]
    # The parcel each stands on, and its rank among the buildings on it (the biggest is the main one).
    par = [parcels_.at(pt) if parcels_ else None for pt in pts]
    members = {}
    for bi, pr in enumerate(par):
        if pr:
            members.setdefault(pr[1], []).append(bi)
    rank = {}
    for ids in members.values():
        ids.sort(key=lambda i: -area_of(buildings[i]['rings']))
        for r, i in enumerate(ids):
            rank[i] = r

    # A small building with a house near it (within 25 m, a bigger one): a garage, the map's class aside.
    areas = [area_of(b['rings']) for b in buildings]
    near = [False] * len(buildings)
    small = [i for i, a in enumerate(areas) if a <= 110]
    if small:
        tree2 = STRtree(polys)
        for si, bi in zip(*tree2.query([polys[i] for i in small], predicate='dwithin', distance=25)):
            i = small[si]
            if bi != i and areas[bi] >= 110 and areas[bi] > areas[i] * 1.6:
                near[i] = True

    for bi, b in enumerate(buildings):
        area, h, floors = areas[bi], height_of(b), b.get('floors')
        name = b.get('name')
        hh = h or (3.5 if area < 60 else 7)
        use = src = conf = None
        if b.get('id') in named_keys or name in named_keys:
            by_name = NAMED_USE.get(name) or next((u for rx, u in NAMED if name and rx.search(name)), None)
            use = by_name or (from_places(b, area, hh, floors, inside[bi]) if inside[bi] else None) or from_map(b, area, hh) or ('office' if hh >= 13 else shape_use(area, hh, floors))
            src, conf = 'named', 'high'
        if not use:
            use = from_map(b, area, hh)
            if use:
                src, conf = 'map', 'high'
        if not use and name:
            use = next((u for rx, u in NAMED if rx.search(name)), None)
            if use:
                src, conf = 'map', 'high'
        pr = par[bi]
        klass = pr[0] if pr else None
        # The map calls it a house, but it is a small one beside the real house on its lot: a detached garage.
        if use == 'house' and src == 'map' and klass in ('401', '403') and area <= 70 and (h or 3.5) <= 7.5 and (rank.get(bi, 0) > 0 or near[bi]) and name is None:
            use, src, conf = ('garage' if area >= 18 else 'shed'), 'parcel', 'mid'
        if not use and inside[bi]:
            use = from_places(b, area, hh, floors, inside[bi])
            # a salon in a house is still a house
            if use and klass in ('401', '402', '407') and not any(k in ('food', 'drink', 'shop') for k in inside[bi]):
                use = None
            if use:
                src, conf = 'places', 'mid'
        if not use and pr:
            use = from_parcel(klass, area, hh, floors, rank.get(bi, 0), pr[2], near[bi])
            if use:
                src, conf = 'parcel', 'mid'
        if not use and ground[bi]:
            use = from_landuse(ground[bi], area, hh, floors)
            if use:
                src, conf = 'landuse', 'mid'
        if not use:
            use = shape_use(area, hh, floors)
            src, conf = 'shape', 'low'
        b['use'], b['useFrom'], b['useConfidence'] = use, src, conf
        n[src] = n.get(src, 0) + 1
    return n


def main():
    named_keys = looks_names()
    par = Parcels()
    total = {}
    count = 0

    def add(n):
        for k, v in n.items():
            total[k] = total.get(k, 0) + v

    # Downtown.
    path = os.path.join(DATA, 'buildings.json')
    bs = json.load(open(path))
    places = json.load(open(os.path.join(DATA, 'places.json'))) if os.path.exists(os.path.join(DATA, 'places.json')) else []
    land = json.load(open(os.path.join(DATA, 'landuse.json'))) if os.path.exists(os.path.join(DATA, 'landuse.json')) else []
    add(tag(bs, par, land, places, named_keys))
    count += len(bs)
    with open(path, 'w') as f:
        json.dump(bs, f, separators=(',', ':'))
    print(f'downtown: {len(bs)} buildings', file=sys.stderr, flush=True)
    # The tiles.
    for name in sorted(glob.glob(os.path.join(OUT, 't*.json'))):
        d = json.load(open(name))
        if not d.get('buildings'):
            continue
        add(tag(d['buildings'], par, d.get('landuse'), d.get('places'), named_keys))
        count += len(d['buildings'])
        with open(name, 'w') as f:
            json.dump(d, f, separators=(',', ':'))
    print(f'{count} buildings tagged', file=sys.stderr)
    for k in ('named', 'map', 'places', 'parcel', 'landuse', 'shape'):
        print(f'  {k:8s} {total.get(k, 0):7d}  {100 * total.get(k, 0) / max(1, count):5.1f}%', file=sys.stderr)


if __name__ == '__main__':
    main()
