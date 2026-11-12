# 3d-city

A real city, rolled through: **Grand Rapids, Michigan**, built from open map data on the
[Madness engine](https://github.com/h1ddenpr0cess20/madness-engine).

```sh
npm install
npm run dev        # http://localhost:5173
npm test           # the geometry, and the whole city builds
```

Arrows / WASD (or hold the mouse or a finger) roll the ball; Q and E turn the view; the wheel zooms; R goes back to the start.
`?texture=2048` paints the ground at full resolution (default 1536; 1024 loads fastest); `?mood=noir` shoots it in any of the engine's moods; `?sky=dawn|dusk|storm|night` changes the time of day.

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

## Sky, water, trees, roofs

- The sky and the Grand River are the engine's `ocean`: a procedural daytime sky with sun and clouds that also lights the city, and water with a river's ripples and a current running north, at the river's level. The terrain carries on 700 m past the edge of the map (the river's channel too), so the water only shows in the river.
- `scripts/trees.py` finds the trees from the lidar's canopy and the aerial photo's green (about 6,900 of them), and reads each building's roof colour from the photo; the city plants the engine's own oaks, birches and pines and roofs each building in white or grey membrane, gravel, a planted roof or shingles to match.

- The lamps are black cast-iron ornamental posts (as the Rosa Parks photographs show) along the streets (every 64–80 m on the main ones, and on side streets only in the heart of downtown), off the roadway and out of the buildings; there is one Blue Bridge, the footbridge over the river between the Pearl and Fulton Street bridges, a blue steel through truss with stone piers.
- Bridges are worked out from the map's `is_bridge` stretches and levels (`src/city/bridges.js`): each deck rides between its banks and, wherever it passes over another street, rail or path, is raised to clear it and comes down again at road grade, so the street underneath stays open for the ball. Walls go down to the ground only where the deck carries on over land with nothing under it. The skywalks (walkways between buildings, such as the Van Andel Arena–DeVos Place Skywalk) are enclosed tubes seven metres up that the ball cannot touch.
- Whether the ground between buildings is lawn or pavement is read from the aerial photo's green (`public/data/green.json`, 8 m cells), not guessed.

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
