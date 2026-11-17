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
    leaf = (exg > 0.05) & (lum < 140) & ~skip
    leaf = ndi.binary_opening(leaf, iterations=1)
    leaf = ndi.binary_closing(leaf, iterations=1)
    dist = ndi.distance_transform_edt(leaf)
    # Tops: the middles of the blobs; in a forest, one a crown's width apart, so it fills.
    smooth = ndi.gaussian_filter(dist, 1.4) + np.random.default_rng(3).random(dist.shape) * 1e-3
    peaks = (smooth >= ndi.maximum_filter(smooth, size=7)) & (dist >= 1.6)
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
    if d.get('treesFrom') == 'aerial':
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
    d['treesFrom'] = 'aerial'
    with open(name, 'w') as f:
        json.dump(d, f, separators=(',', ':'))
    return t['file'], len(trees)


def main():
    index = json.load(open(os.path.join(OUT, 'index.json')))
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
