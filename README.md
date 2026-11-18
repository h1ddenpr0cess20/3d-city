# 3d-city

A real city, rolled through: **Grand Rapids, Michigan**, built from open map data on the
[Madness engine](https://github.com/h1ddenpr0cess20/madness-engine).

```sh
npm install
npm run dev        # http://localhost:5173
npm test           # the geometry, and the whole city builds
```

Arrows / WASD (or hold the mouse or a finger) roll the ball; Shift or Space (the ⚡ button on a phone, the right trigger on a pad) goes faster; Q and E turn the view; the wheel zooms; R goes back to the start.

T opens the places to go to (the landmarks, the neighborhoods, the venues, the towns round Grand Rapids); N opens the map of the whole area, where a click goes there (shift-click sets a waypoint).

- **G** goes to an address: type `11 Monroe Ave NW`, `929 Wealthy St SE, Grand Rapids`, or just a street (every address of Kent and Ottawa counties inside the map: `public/data/addresses.json`, from `python3 scripts/addresses.py`), and you are put on the street in front of it.
- The **⚑** beside any place, landmark or address sets a waypoint: a beacon of gold light over it that shows across the city, a diamond on the minimap and the map, and an arrow at the bottom with its name and the distance. Reaching it clears it.
- **H** chooses who you are: the glass marble, the granite rock, a man or the white resin robot (on foot: W A S D walk, Shift runs), or one of the engine's electric vehicles: the car, the coach bus or the freighter (W gas, S brake and reverse, A D steer, Shift or Space the boost; they keep to the roads, V lifts that, and the camera comes round behind them).
- **V** drives: you are kept on the roads (`src/drive.js`: a ball that would leave every street's width is put on the nearest kerb and slides along it), and what goes up in the air comes down at once; top speeds are lower.
- **B** flies: a free camera over the city, W A S D to go, **X** up and **Z** down (or the ▲▼ on the screen), Shift for speed; B again lands you where you are. The minimap in the corner turns with the camera, and the corner below shows the street and the neighborhood the ball is in, and how fast it is going.

See `docs/next.md` for what is planned and how to pick it up.

## Dev mode: editing the city by hand

Under `npm run dev` (or with `?dev`), **`** (the backtick key) opens dev mode, a city builder's tools over the game. With a tool chosen, the mouse uses it; the keys still move the ball and the view. Esc puts the tool down.

- **Land**: Raise, Lower / dig, Smooth, Flatten (to the height where the stroke starts) and Level (to a height set; Alt+click samples one). Drag them as a brush, with its size and strength set.
- **Ground**: Paint: click round a patch and press Enter (or double-click) to lay it in any surface the city is drawn in. That covers the ground's own surfaces, the roofs' and facades', and every building material in every color the designs use. Water: click round a pond; it is dug out and filled.
- **Build**: Road: click along it, then press Enter. It can be any kind of road, from a freeway to a footpath, optionally with sidewalks each side. Building: click round a footprint and press Enter; it is built as any kind of building, or as any downtown landmark looks, to any height, and with walls, roof and glass in any material. Tree: click to plant one.
- **Edit**: Select: click a building to restyle it in the same ways, change its height, or move it. To move it, use Move and then click where it goes; arrow keys nudge it 1 m (5 m with Shift) and [ ] turn it 15°. Delete removes it. Delete road: click a road or path. Cut trees: a brush. Move tree: click one, then where it goes.

Undo is Ctrl+Z. Painting shows at once. Everything else is outlined over the game and built into the city at the next **Rebuild**, which builds the city again with your camera where it was. The edits are saved as you make them to `public/data/edits.json` (`src/city/edits.js` says what each one is), so they can be committed. Without the dev server they are kept in the browser instead, with a button to download the file.

`npm run audit` rolls a ball along every street and path (downtown and a spread of the greater city's tiles, or `node scripts/audit.mjs all`) and lists where it sticks or falls, and what is in its way.
`?texture=2048` paints the ground at full resolution (default 1536; 1024 loads fastest); `?mood=noir` shoots it in any of the engine's moods; `?sky=dawn|dusk|storm|night` changes the time of day.

## Where it comes from

| What | Source | Licence |
|---|---|---|
| Buildings (footprints, heights), streets, pavements, crossings, water, parks, car parks, bridges | [Overture Maps](https://overturemaps.org) (built from OpenStreetMap, Microsoft and Google footprints) | ODbL / CDLA |
| Building heights and roof levels | USGS 3DEP airborne lidar (Kent County, 2016), read from AWS (`usgs-lidar-public`) | public domain |
| Ground heights | SRTM 30 m, from the AWS Terrain Tiles | public domain |
| What each building is (`use`), and every street address | Kent County's "Kent County Parcels" and Ottawa County's ParcelsPublic (property class, address), the City of Grand Rapids' parcels (dwellings), Overture places | public records, as the counties publish them |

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

## Downtown as it is, and the rest as a city like it

The core of downtown (some 700 m round Rosa Parks Circle, `CORE` in `src/city/looks.js`) is dressed as its photographs and the USGS aerial photograph show it; the rest is a generic city in the same materials, for building on.

- **Buildings** (`looks.js`, `buildings.js`): each landmark has a look: what it is clad in, its base storeys (a stone base, shop fronts, a glass lobby), the side of it that is glass, its cornice. McKay Tower in cream limestone with its colonnade and heavy cornice; the old Pantlind (Amway Grand Plaza) in dark red-brown brick over stone; the Amway Grand's tower and Campau Square Plaza in bronze glass; the old National City bank in blue glass; the JW Marriott in teal glass; Monroe Center's Victorian rows in red, cream and buff brick with shop fronts and cornices; the Art Museum's board-formed concrete; Van Andel Arena's brick base, grey panels and glass entrance; DeVos Place, the Ford Museum and the Public Museum with their glass to the river. The core's unnamed buildings take the downtown's own mix: brick blocks with shop fronts below 30 m, stone, precast and glass above. Heights for those newer than the lidar come from [the list of the city's tallest buildings](https://en.wikipedia.org/wiki/List_of_tallest_buildings_in_Grand_Rapids). Flat roofs carry a penthouse and air-handling units.
- **Facades of the city's own** (`facades.js`): tinted glass curtain walls (bronze, blue, teal, dark), limestone ashlar, historic brick (square or arched windows, stone lintels and sills), board-formed concrete; painted in workers like the engine's.
- **Rosa Parks Circle** (`landmarks.js`): Maya Lin's plaza as the aerial photograph places it: a disc of pale concrete 35 m across set with fibre-optic stars, four rings of granite curb and stone dust stepping up round it, the stage's flat round canopy on its concrete core, tall light masts and cafe tables, birches about it. Monroe Center is paved in brick. The Art Museum's porch canopy faces it.
- **Other landmarks**: La Grande Vitesse on Calder Plaza, the Public Museum's planetarium domes.
- **Heritage Hill** (`heritage.js`): its houses are built in the district's styles (Queen Anne with cross gables, a tower and a deep porch; Italianate with low hipped roofs on bracketed eaves; Colonial Revival with dormers; Foursquare), in painted clapboard or brick on stone foundations, each facing its street.
- **Highways** (`bridges.js`, `ground.js`): US-131's S-curve and the I-196 ramps are viaducts held at their clearance on piers, open beneath, with their underside, parapets and lane paint, coming down at road grade only where they meet the streets. Junctions are filled; the more important street lies over the lesser.

`city.look({ x, z, yaw, pitch, zoom })` in the console pins the camera anywhere (metres from the middle of the map); `city.look()` lets it follow the ball again.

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

## The greater city, and what is newer than the map

- **Greater Grand Rapids** (Walker and Grandville to Cascade, Comstock Park to Kentwood) comes from
  `scripts/metro.py` as 2 km tiles in `public/metro/`. The game builds each tile in a worker as the ball nears it
  and lets it go behind. A far ground and a far city (boxes and main roads) fill the horizon until a tile is built.
  `?metro=0` leaves it out.
- **Amway Stadium** and the **Acrisure Amphitheater** (`src/city/venues.js`) are newer than the map's data. They
  are built from what has been published about them and placed from the aerial photograph of their sites. What the
  map had there (parking lots, the city yard) is cleared.
