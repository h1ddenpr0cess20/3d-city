# 3d-city

A real city, rolled through: **Grand Rapids, Michigan**, built from open map data on the
[Madness engine](https://github.com/h1ddenpr0cess20/madness-engine).

```sh
npm install
npm run dev        # http://localhost:5173
npm test           # the geometry, and the whole city builds
```

Arrows / WASD (or hold the mouse or a finger) roll the ball; Q and E turn the view; the wheel zooms; R goes back to the start.
`?texture=2048` paints the ground at full resolution (default 1536; 1024 loads fastest); `?mood=noir` shoots it in any of the engine's moods.

## Where it comes from

| What | Source | Licence |
|---|---|---|
| Buildings (footprints, heights), streets, pavements, crossings, water, parks, car parks, bridges | [Overture Maps](https://overturemaps.org) (built from OpenStreetMap, Microsoft and Google footprints) | ODbL / CDLA |
| Building heights and roof levels | USGS 3DEP airborne lidar (Kent County, 2016), read from AWS (`usgs-lidar-public`) | public domain |
| Ground heights | SRTM 30 m, from the AWS Terrain Tiles | public domain |

`python3 scripts/lidar.py` then measures every building from the lidar: Overture's heights come from OpenStreetMap tags and downtown's towers mostly have none, so the roof is taken as the 90th percentile of the surface points inside each footprint against the ground round it (it agrees with the Amway Grand's tagged 97 m to within two metres, and finds the towers OSM never tagged). Buildings whose roofs step (a tower on a podium) are split into their levels and each is extruded separately. `pip install "laspy[lazrs]" numpy shapely pyproj`.

`python3 scripts/fetch.py` reads the map and the SRTM straight from S3 (anonymously) and writes `public/data/*.json` in local metres
(x east, z south, the middle of the map at 0, 0). `pip install pyarrow s3fs shapely numpy` first. It is set to downtown Grand
Rapids; change `WEST/SOUTH/EAST/NORTH` for another stretch of any city Overture covers.

## How it is built

Everything is built in the page from those JSON files (`src/city/`), in about a second:

- `terrain.js`: the SRTM grid resampled to 8 m cells, with the Grand River's bed cut into it.
- `ground.js`: streets, pavements, crossings, rails and bridges laid over the ground as draped ribbons; parks and car parks as draped polygons.
- `buildings.js`: every footprint extruded into walls in whole storeys of the engine's facades (office glass, brick, shopfront, clapboard house, parking deck), with hip roofs on houses and flat roofs on the rest.
- `surfaces.js`: the asphalt, concrete and turf, painted in workers by the engine's `textures/road` and `textures/ground`, which model what they are made of (stones in binder, cement paste with sand and bugholes, individual blades of grass).
- `world.js` puts it together; the ball rolls on the same triangles the picture is drawn from (`physics.World`).

One engine tile is 4 m.

## Needs the engine's `claude/gracious-albattani-42nvl1` branch

`textures/road` and `textures/ground` are on that branch of madness-engine until it merges; `package.json` points at it.
