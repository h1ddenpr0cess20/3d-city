#!/usr/bin/env python3
"""
Finds the city's trees and reads its roofs' colours, from the lidar and the aerial photograph.

    python3 scripts/lidar.py && python3 scripts/aerial.py    # the rasters first (.cache/)
    python3 scripts/trees.py                                  # -> public/data/trees.json, roofs.json

A tree is a crown the lidar sees standing above the ground (its canopy height), that the aerial photo
says is green (the photo's excess-green index separates a crown from a rooftop's plant room), outside every
building's footprint and the river. The tops are the local maxima of the smoothed canopy; each crown's
radius is how far the canopy runs from its top before it falls away; its colour is the photo's.

trees.json: [[x, z, height, radius, kind, r, g, b], ...] in metres (x east, z south), kind 0 broadleaf, 1 conifer.
roofs.json: { building id: [r, g, b, green] } the photo's mean colour over the footprint, and how green it is.
"""
import json, math, os, sys
import numpy as np
import shapely
from PIL import Image, ImageDraw
from shapely.geometry import Polygon

HERE = os.path.dirname(__file__)
DATA = os.path.join(HERE, '..', 'public', 'data')
CACHE = os.path.join(HERE, '..', '.cache')
CELL = 1.0


def box_blur(a, k=3):
    p = k // 2
    pad = np.pad(a, p, mode='edge')
    out = np.zeros_like(a)
    for i in range(k):
        for j in range(k):
            out += pad[i:i + a.shape[0], j:j + a.shape[1]]
    return out / (k * k)


def max_filter(a, k):
    p = k // 2
    pad = np.pad(a, p, mode='constant', constant_values=-1e9)
    rows = np.maximum.reduce([pad[i:i + a.shape[0], :] for i in range(k)])
    return np.maximum.reduce([rows[:, j:j + a.shape[1]] for j in range(k)])


def main():
    area = json.load(open(os.path.join(DATA, 'area.json')))
    hx, hz = area['halfX'], area['halfZ']
    buildings = json.load(open(os.path.join(DATA, 'buildings.json')))
    water = json.load(open(os.path.join(DATA, 'water.json')))
    rast = np.load(os.path.join(CACHE, 'rasters.npz'))
    top = rast['top']
    aerial = np.load(os.path.join(CACHE, 'aerial.npy')).astype(np.float32)
    nz, nx = top.shape
    if aerial.shape[:2] != (nz, nx):
        aerial = np.asarray(Image.fromarray(aerial.astype(np.uint8)).resize((nx, nz), Image.BOX), dtype=np.float32)

    # The ground under everything: the bare-earth model, 4 m, laid on the 1 m grid.
    dtm = json.load(open(os.path.join(DATA, 'dtm.json')))
    ground = np.asarray(Image.fromarray(np.array(dtm['heights'], dtype=np.float32), mode='F').resize((nx, nz), Image.BILINEAR), dtype=np.float32)
    chm = np.nan_to_num(top - ground, nan=0.0)
    chm = np.clip(chm, 0, 60)

    r, g, b = aerial[..., 0], aerial[..., 1], aerial[..., 2]
    exg = (2 * g - r - b) / (r + g + b + 1.0)

    # What is not a tree: a building, the water.
    mask = Image.new('L', (nx, nz), 0)
    draw = ImageDraw.Draw(mask)
    for bl in buildings:
        draw.polygon([(x + hx, z + hz) for x, z in bl['rings'][0]], fill=255)
    for w in water:
        if 'rings' in w:
            draw.polygon([(x + hx, z + hz) for x, z in w['rings'][0]], fill=255)
    blocked = np.asarray(mask) > 0
    # A metre of margin round each building: its edge catches the laser and the photo's shadow.
    blocked = max_filter(blocked.astype(np.float32), 3) > 0

    green = exg > 0.045
    canopy = green & ~blocked & (chm > 2.2)
    print(f'canopy cells {int(canopy.sum())} ({100 * canopy.mean():.1f}% of the area)', file=sys.stderr)

    smooth = box_blur(chm * canopy, 5)
    rng = np.random.default_rng(3)
    smooth = smooth + rng.random(smooth.shape).astype(np.float32) * 1e-3
    peaks = (smooth >= max_filter(smooth, 7)) & (smooth > 2.6) & canopy
    jj, ii = np.nonzero(peaks)
    print(f'{len(jj)} crown tops', file=sys.stderr)

    trees = []
    dirs = [(math.cos(a), math.sin(a)) for a in np.linspace(0, 2 * math.pi, 12, endpoint=False)]
    for j, i in zip(jj, ii):
        h = float(chm[max(0, j - 1):j + 2, max(0, i - 1):i + 2].max())
        if h < 3 or h > 40:
            continue
        radii = []
        for dx, dz in dirs:
            reach = 0
            for step in range(1, 11):
                x, z = int(round(i + dx * step)), int(round(j + dz * step))
                if x < 0 or z < 0 or x >= nx or z >= nz or not canopy[z, x] or chm[z, x] < 0.3 * h:
                    break
                reach = step
            radii.append(reach)
        rad = max(1.0, float(np.mean(radii)) + 0.5)
        if rad < 1.4:
            continue
        j0, j1, i0, i1 = max(0, j - int(rad)), min(nz, j + int(rad) + 1), max(0, i - int(rad)), min(nx, i + int(rad) + 1)
        patch = aerial[j0:j1, i0:i1].reshape(-1, 3)
        gp = exg[j0:j1, i0:i1].reshape(-1)
        col = patch[gp > 0.045].mean(axis=0) if (gp > 0.045).any() else patch.mean(axis=0)
        # Dark, tall and narrow: a conifer.
        kind = 1 if (col[1] < 70 and h / (2 * rad) > 1.5) else 0
        trees.append([round(i - hx, 1), round(j - hz, 1), round(h, 1), round(rad, 1), kind, int(col[0]), int(col[1]), int(col[2])])
    print(f'{len(trees)} trees; broadleaf {sum(1 for t in trees if t[4] == 0)}, conifer {sum(1 for t in trees if t[4] == 1)}; median height {np.median([t[2] for t in trees]):.1f} m, median crown {np.median([t[3] for t in trees]):.1f} m', file=sys.stderr)
    with open(os.path.join(DATA, 'trees.json'), 'w') as f:
        json.dump(trees, f, separators=(',', ':'))

    # How green the ground is, in 8 m cells (the terrain's): the share of each cell the photo shows as grass or leaf,
    # outside the buildings. The city lays turf where it is mostly green and pavement where it is not.
    step = 8
    gx, gz = nx // step, nz // step
    veg = ((exg > 0.035) & ~blocked).astype(np.float32)
    free = (~blocked).astype(np.float32)
    cells = veg[:gz * step, :gx * step].reshape(gz, step, gx, step).sum(axis=(1, 3))
    room = free[:gz * step, :gx * step].reshape(gz, step, gx, step).sum(axis=(1, 3))
    share = np.where(room > 8, cells / np.maximum(room, 1), 0.0)
    with open(os.path.join(DATA, 'green.json'), 'w') as f:
        json.dump({'step': step, 'x0': -hx, 'z0': -hz, 'cols': gx, 'rows': gz, 'green': [[int(round(v * 100)) for v in row] for row in share]}, f, separators=(',', ':'))
    print(f'green grid {gx}x{gz}: {100 * float((share > 0.5).mean()):.0f}% of cells mostly green', file=sys.stderr)

    # Roof colours: the photo's mean over each footprint.
    roofs = {}
    for bl in buildings:
        poly = Polygon(bl['rings'][0], bl['rings'][1:])
        if not poly.is_valid:
            poly = poly.buffer(0)
        x0, z0, x1, z1 = poly.bounds
        i0, i1 = max(0, int(x0 + hx)), min(nx, int(x1 + hx) + 1)
        j0, j1 = max(0, int(z0 + hz)), min(nz, int(z1 + hz) + 1)
        if i1 <= i0 or j1 <= j0:
            continue
        xs = np.arange(i0, i1) + 0.5 - hx
        zs = np.arange(j0, j1) + 0.5 - hz
        gx, gz = np.meshgrid(xs, zs)
        inside = shapely.contains_xy(poly.buffer(-0.8), gx, gz)
        if inside.sum() < 6:
            continue
        px = aerial[j0:j1, i0:i1][inside]
        # The brighter two thirds: a roof in shadow (of a taller one) is not that roof's colour.
        lum = px.mean(axis=1)
        keep = px[lum >= np.percentile(lum, 30)]
        m = keep.mean(axis=0)
        roofs[bl['id']] = [int(m[0]), int(m[1]), int(m[2]), round(float(((2 * m[1] - m[0] - m[2]) / (m.sum() + 1))), 3)]
    with open(os.path.join(DATA, 'roofs.json'), 'w') as f:
        json.dump(roofs, f, separators=(',', ':'))
    print(f'{len(roofs)} roofs coloured', file=sys.stderr)

    # A picture to check against: the photo with every tree ringed.
    img = Image.fromarray(aerial.astype(np.uint8)).crop((900, 800, 1900, 1500))
    d = ImageDraw.Draw(img)
    for x, z, h, rad, kind, *_ in trees:
        cx, cy = x + hx - 900, z + hz - 800
        if 0 <= cx < 1000 and 0 <= cy < 700:
            d.ellipse([cx - rad, cy - rad, cx + rad, cy + rad], outline=(255, 60, 60) if kind == 0 else (60, 120, 255))
    img.save(os.path.join(CACHE, 'trees-check.png'))


if __name__ == '__main__':
    main()
