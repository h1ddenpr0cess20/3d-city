#!/usr/bin/env python3
"""
Contact sheets of what scripts/streetview.py read: for an area, each building's best crop, its name (or file and
index), the colour read and how much brick, 20 to a sheet, biggest buildings first. For looking through by eye.

    python3 scripts/streetview_sheets.py downtown      # -> .cache/streetview/downtown-sheets/sheet-00.jpg ...
"""
import json, os, sys
from PIL import Image, ImageDraw
from shapely.geometry import Polygon

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
CACHE = os.path.join(ROOT, '.cache', 'streetview')

name = sys.argv[1]
read = json.load(open(os.path.join(CACHE, f'{name}.json')))['read']
files = {}
def building(r):
    if r['src'] not in files:
        d = json.load(open(os.path.join(ROOT, r['src'])))
        files[r['src']] = d['buildings'] if isinstance(d, dict) else d
    return files[r['src']][r['i']]
rows = []
for r in read:
    b = building(r)
    area = Polygon(b['rings'][0]).area
    rows.append((area, r, b))
rows.sort(key=lambda t: -t[0])
out = os.path.join(CACHE, f'{name}-sheets')
os.makedirs(out, exist_ok=True)
CW, CH, PER = 300, 250, 20
for s in range(0, len(rows), PER):
    sheet = Image.new('RGB', (CW * 4, CH * 5), (30, 30, 30))
    d = ImageDraw.Draw(sheet)
    for k, (area, r, b) in enumerate(rows[s:s + PER]):
        x, y = (k % 4) * CW, (k // 4) * CH
        crop = Image.open(os.path.join(CACHE, f'{name}-crops', r['key'] + '.jpg'))
        crop.thumbnail((CW - 8, CH - 40))
        sheet.paste(crop, (x + 4, y + 4))
        d.rectangle([x + CW - 40, y + CH - 34, x + CW - 6, y + CH - 6], fill=tuple(r['c']))
        label = f"{s + k}: {(b.get('name') or '')[:22]} {r['key'].split('-')[-1] if r['src'].endswith('buildings.json') else r['key']}"
        d.text((x + 4, y + CH - 34), label, fill=(255, 255, 255))
        d.text((x + 4, y + CH - 20), f"brick {r['brick']:.2f}  views {r['n']}  {int(area)} m2", fill=(200, 200, 200))
    sheet.save(os.path.join(out, f'sheet-{s // PER:02d}.jpg'), quality=82)
print(f'{(len(rows) + PER - 1) // PER} sheets of {len(rows)} buildings')
