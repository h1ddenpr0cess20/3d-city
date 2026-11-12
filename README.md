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

## Matching how the landmarks look

`scripts/landmarks.py` finds free photographs of the important buildings on Wikimedia Commons (CC0, public domain, CC BY, CC BY-SA only) and
writes who took each and under what licence to `public/data/landmark-credits.json`; CC BY and CC BY-SA ask to be credited, so anything that shows
the photos or something traced from them should carry that. The photos were looked at to see what each building is made of, and
`src/city/looks.js` says how each is clad: the engine's `textures/facades` has a glass curtain wall (the JW Marriott and Amway Grand towers), cream
precast (Plaza Towers, the Secchia Center), terracotta rain-screen (the Kent County Courthouse) and rough-faced red sandstone (the Trust Building).
Other tall buildings are given a mix of the same.

`scripts/aerial.py` fetches the USGS NAIP aerial photograph of the area (public domain) onto the lidar's grid: the groundwork for placing trees
(the lidar's canopy, told from roofs by the photo's green) and for colouring roofs and ground from the real thing. It is not used by the city yet.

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
