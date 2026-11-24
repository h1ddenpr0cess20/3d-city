#!/usr/bin/env python3
"""
Fetches the aerial photograph of the area: USGS NAIP, public domain, 0.6 m, from
The National Map's image service. It is resampled to the same 1 m grid of local
meters the lidar rasters use (x east, z south) and kept in .cache/aerial.npy.

    pip install pillow numpy
    python3 scripts/aerial.py
"""
import io, json, math, os, sys, urllib.parse, urllib.request
import numpy as np
from PIL import Image

Image.MAX_IMAGE_PIXELS = None
SERVICE = 'https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPImagery/ImageServer/exportImage'
HERE = os.path.dirname(__file__)
DATA = os.path.join(HERE, '..', 'public', 'data')
CACHE = os.path.join(HERE, '..', '.cache')
R = 6378137.0
PIXEL = 0.55  # mercator meters a pixel: finer than a meter on the ground


def mercator(lon, lat):
    return math.radians(lon) * R, math.log(math.tan(math.pi / 4 + math.radians(lat) / 2)) * R


def get(url, tries=4):
    for k in range(tries):
        try:
            return urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'city-aerial'}), timeout=180).read()
        except Exception:
            if k == tries - 1:
                raise


def main():
    area = json.load(open(os.path.join(DATA, 'area.json')))
    lon0, lat0, hx, hz = area['lon0'], area['lat0'], area['halfX'], area['halfZ']
    kx, kz = 111320 * math.cos(math.radians(lat0)), 110574
    x0, y1 = mercator(lon0 - hx / kx, lat0 + hz / kz)   # north-west
    x1, y0 = mercator(lon0 + hx / kx, lat0 - hz / kz)   # south-east
    W, H = int((x1 - x0) / PIXEL), int((y1 - y0) / PIXEL)
    mosaic = Image.new('RGB', (W, H))
    tiles_x, tiles_y = math.ceil(W / 3800), math.ceil(H / 3800)
    for ty in range(tiles_y):
        for tx in range(tiles_x):
            px0, px1 = tx * W // tiles_x, (tx + 1) * W // tiles_x
            py0, py1 = ty * H // tiles_y, (ty + 1) * H // tiles_y
            bbox = (x0 + px0 * PIXEL, y1 - py1 * PIXEL, x0 + px1 * PIXEL, y1 - py0 * PIXEL)
            q = urllib.parse.urlencode({'bbox': ','.join(map(str, bbox)), 'bboxSR': 3857, 'imageSR': 3857, 'size': f'{px1 - px0},{py1 - py0}', 'format': 'png', 'interpolation': 'RSP_BilinearInterpolation', 'f': 'image'})
            mosaic.paste(Image.open(io.BytesIO(get(f'{SERVICE}?{q}'))).convert('RGB'), (px0, py0))
            print(f'tile {tx},{ty} done', file=sys.stderr)
    # To the lidar's grid: one meter a cell, north at the top, as the rasters are.
    nx, nz = int(2 * hx) + 1, int(2 * hz) + 1
    grid = mosaic.resize((nx, nz), Image.BOX)
    os.makedirs(CACHE, exist_ok=True)
    np.save(os.path.join(CACHE, 'aerial.npy'), np.asarray(grid, dtype=np.uint8))
    grid.resize((nx // 2, nz // 2), Image.BOX).save(os.path.join(CACHE, 'aerial-preview.jpg'), quality=88)
    print(f'aerial {nx}x{nz}', file=sys.stderr)


if __name__ == '__main__':
    main()
