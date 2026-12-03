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

Under `npm run dev` (or with `?dev`, which opens it straight away), the **🛠 Dev** button, **`** (the backtick key) or F9 opens dev mode: a city builder's tools over the game. With a tool chosen, the mouse uses it; the keys still move the ball and the view, and the camera comes in closer than usual for fine work. Esc puts the tool down.

Every edit shows at once, made to the city as it stands:
- The ground, and everything standing on it, rises and falls under the brush.
- The ball rolls on the new ground.
- Buildings, trees, roads and paint appear or go as you make them.

**Rebuild** builds the whole city again with the edits, with your camera where it was, as it will be built from then on. Rebuild is only needed to tidy up: where a stroke has bent the ground under a street or a building, the street can show grass poking through it and the building can lean until then. And paint: in a city built with it, the ground under paint (and a lawn or lot under it) is not drawn, while paint laid since lies a couple of centimeters over the ground, which can show through it from far off.

- **Land**: Raise, Lower / dig, Smooth, Flatten (to the height where the stroke starts) and Level (to a height set; Alt+click samples one). Drag them as a brush, with its size and strength set. The ground is a grid of points 8 m apart, so a brush narrower than that barely changes it.
- **Ground**:
  - **Paint**: lays any surface the city is drawn in. That covers the ground's own surfaces, the roofs' and facades', and every building material in every color the designs use.
  - **Paint can**: click a surface to fill all of it that joins up, as far as the reach set, with the surface chosen. It fills only what you can see of that surface: the grass between a street and a sidewalk, not the ground under them.
  - **Eyedropper**: click any surface to paint with it. Alt+click does the same from Paint or the paint can.
  - **Water**: a pond, dug out and filled.
- **Shapes** for Paint, Water and Building:
  - Polygon: click round it, then press Enter or double-click.
  - Rectangle: drag corner to corner, square to the view.
  - Circle: drag from its middle.
  - Lasso: drag round it.
  - Path: click along it, as wide as set.
  - While clicking points, a right click takes back the last one.
- **Build**:
  - Road: any kind of road, from a freeway to a footpath, optionally with sidewalks each side.
  - Building: built as any kind of building, or as any downtown landmark looks, to any height, and with walls, roof and glass in any material.
  - Tree: click to plant one.
- **Edit**:
  - Select: click a building to restyle it in the same ways, change its height, or move it. To move it, use Move and then click where it goes. Arrow keys nudge it 1 m (5 m with Shift), [ ] turn it 15°, and Delete removes it.
  - Delete road: click a road or path.
  - Cut trees: a brush.
  - Move tree: click one, then where it goes.
  - Signs: click a shop's board to pick it. ← → slide it along its wall (Shift for 1 m steps), ↑ ↓ raise or lower it, and Delete takes it down. Type new words and press Enter to change them. Click a wall with no board on it to put one up with the words typed.

Undo is Ctrl+Z. The edits are saved as you make them to `public/data/edits.json` (`src/city/edits.js` says what each one is), so they can be committed. Without the dev server they are kept in the browser instead, with a button to download the file. `src/live.js` makes them to the city as it stands.

To build your edits into the code, run `npm run bake` (it merges `public/data/edits.json` into `src/city/edits.baked.js`, then asks whether to empty the file; `--yes` empties it without asking, `--keep` leaves it, and away from a terminal it is left unless `--yes`), or `npm run bake -- path/to/edits.json` for a file downloaded from dev mode. Commit `src/city/edits.baked.js`: the city loads it ahead of the file and the browser's edits, an edit already baked (same id) is not added twice, and Undo leaves baked edits alone. `npm run bake -- --list` shows what is baked; `--remove ID` takes one out (`--remove 'gap*'`: every one whose id starts so); `--dry` changes nothing.

(The ground painted by hand on the ground, the lots, downtown's cement, the grass, brick and plazas, is no longer baked as paint: `scripts/paving.mjs` made it whole, the slivers and pockets left between the fills and against the streets, sidewalks and walls paved, and wrote it to `public/data/paving.json`, which the city lays as its own ground. To make it again from the fills as painted: `git show 9441ada:src/city/edits.baked.js > /tmp/fills.js && node --max-old-space-size=12000 scripts/paving.mjs /tmp/fills.js`. Paint on decks and roofs is still baked as paint.) `npm run fill-gaps` builds the city as the game does and finds the strips of bare ground under 0.9 m wide, and the pockets of 30 m² or less shut in, left beside painted work, downtown and in every tile with paint in it, and adds a patch over each to `public/data/edits.json` to bake. It works them out from the city without the patches of an earlier run: if those are baked, `npm run bake -- --remove 'gap*'` first.

## Where it comes from

| What | Source | Licence |
|---|---|---|
| Buildings (footprints, heights), streets, pavements, crossings, water, parks, car parks, bridges | [Overture Maps](https://overturemaps.org) (built from OpenStreetMap, Microsoft and Google footprints) | ODbL / CDLA |
| Building heights and roof levels | USGS 3DEP airborne lidar (Kent County, 2016), read from AWS (`usgs-lidar-public`) | public domain |
| Ground heights | SRTM 30 m, from the AWS Terrain Tiles | public domain |
| What each building is (`use`), and every street address | Kent County's "Kent County Parcels" and Ottawa County's ParcelsPublic (property class, address), the City of Grand Rapids' parcels (dwellings), Overture places | public records, as the counties publish them |

`python3 scripts/lidar.py` then measures every building from the lidar: Overture's heights come from OpenStreetMap tags and downtown's towers mostly have none, so the roof is taken as the 90th percentile of the surface points inside each footprint against the ground round it (it agrees with the Amway Grand's tagged 97 m to within two meters, and finds the towers OSM never tagged). Buildings whose roofs step (a tower on a podium) are split into their levels and each is extruded separately. `pip install "laspy[lazrs]" numpy shapely pyproj`.

`python3 scripts/fetch.py` reads the map and the SRTM straight from S3 (anonymously) and writes `public/data/*.json` in local meters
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
(the lidar's canopy, told from roofs by the photo's green) and for coloring roofs and ground from the real thing. It is not used by the city yet.

## Sky, water, trees, roofs

- The sky and the Grand River are the engine's `ocean`: a procedural daytime sky with sun and clouds that also lights the city, and water with a river's ripples and a current running north, at the river's level. The terrain carries on 700 m past the edge of the map (the river's channel too), so the water only shows in the river.
- `scripts/trees.py` finds the trees from the lidar's canopy and the aerial photo's green (about 6,900 of them), and reads each building's roof color from the photo; the city plants the engine's own oaks, birches and pines and roofs each building in white or gray membrane, gravel, a planted roof or shingles to match.

- The lamps are black cast-iron ornamental posts (as the Rosa Parks photographs show) along the streets (every 64–80 m on the main ones, and on side streets only in the heart of downtown), off the roadway and out of the buildings; there is one Blue Bridge, the footbridge over the river between the Pearl and Fulton Street bridges, a blue steel through truss with stone piers.
- Bridges are worked out from the map's `is_bridge` stretches and levels (`src/city/bridges.js`): each deck rides between its banks and, wherever it passes over another street, rail or path, is raised to clear it and comes down again at road grade, so the street underneath stays open for the ball. Walls go down to the ground only where the deck carries on over land with nothing under it. Over the river a deck clears the water by a boat's height, and climbs to it at road grade from its banks, not in a step at the water's edge. A deck too low to pass under is banked with earth down to the ground on each side, each stretch of the bank sloping straight out from the road there. The skywalks (walkways between buildings, such as the Van Andel Arena–DeVos Place Skywalk) are enclosed tubes seven meters up that the ball cannot touch.
- Whether the ground between buildings is lawn or pavement is read from the aerial photo's green (`public/data/green.json`, 8 m cells), not guessed.
- Every street has its sidewalks as dev mode's Road tool lays them (`src/city/streets.js`): 2.2 m wide, tight against each curb, on both sides downtown, and in the greater city along the stretches of a side the map has one (not on along the front of a lot or a yard it has none along), in place of the map's own, which OpenStreetMap draws meters off the curb with grass between. Not on a highway or a ramp, nor inside a divided road's median. A street over or under a bridge, and the streets running into it (its ramps), keep the map's own sidewalks, which the bridge is built with.
- The parking lots and downtown's paving from the sidewalks to the buildings are as laid by hand in dev mode, made whole (`public/data/paving.json`, `src/city/paving.js`): no slivers of grass between one fill and the next or against a curb or a wall, and the corners of asphalt a junction leaves past its curbs paved over. Under and between US-131's carriageways and ramps, where a lot was laid, the cement laid round it is lot too. In drive mode the lots are driven on, the hand-laid ones as well as the map's.
- Downtown, the river's edge follows the map's river outline, not the 4 m grid: the ground is cut along it, a low wall of concrete (or earth, out of town) shows its edge down to the bed, the bank stands a little over the water, and the Riverwalk's wall runs smooth along it.

## Downtown as it is, and the rest as a city like it

The core of downtown (some 700 m round Rosa Parks Circle, `CORE` in `src/city/looks.js`) is dressed as its photographs and the USGS aerial photograph show it; the rest is a generic city in the same materials, for building on.

- **Buildings** (`looks.js`, `buildings.js`): each landmark has a look: what it is clad in, its base stories (a stone base, shop fronts, a glass lobby), the side of it that is glass, its cornice. McKay Tower in cream limestone with its colonnade and heavy cornice; the old Pantlind (Amway Grand Plaza) in dark red-brown brick over stone; the Amway Grand's tower and Campau Square Plaza in bronze glass; the old National City bank in blue glass; the JW Marriott in teal glass; Monroe Center's Victorian rows in red, cream and buff brick with shop fronts and cornices; the Art Museum's board-formed concrete; Van Andel Arena's brick base, gray panels and glass entrance; DeVos Place, the Ford Museum and the Public Museum with their glass to the river. The core's unnamed buildings take the downtown's own mix: brick blocks with shop fronts below 30 m, stone, precast and glass above. Heights for those newer than the lidar come from [the list of the city's tallest buildings](https://en.wikipedia.org/wiki/List_of_tallest_buildings_in_Grand_Rapids). Flat roofs carry a penthouse and air-handling units.
- **Facades of the city's own** (`facades.js`): tinted glass curtain walls (bronze, blue, teal, dark), limestone ashlar, historic brick (square or arched windows, stone lintels and sills), board-formed concrete; painted in workers like the engine's.
- **Rosa Parks Circle** (`landmarks.js`): Maya Lin's plaza as the aerial photograph places it: a disc of pale concrete 35 m across set with fiber-optic stars, four rings of granite curb and stone dust stepping up round it, the stage's flat round canopy on its concrete core, tall light masts and cafe tables, birches about it. Monroe Center is paved in brick. The Art Museum's porch canopy faces it.
- **Other landmarks**: La Grande Vitesse on Calder Plaza, the Public Museum's planetarium domes.
- **Heritage Hill** (`heritage.js`): its houses are built in the district's styles (Queen Anne with cross gables, a tower and a deep porch; Italianate with low hipped roofs on bracketed eaves; Colonial Revival with dormers; Foursquare), in painted clapboard or brick on stone foundations, each facing its street.
- **Highways** (`bridges.js`, `ground.js`): US-131's S-curve and the I-196 ramps are viaducts held at their clearance on piers, open beneath, with their underside, parapets and lane paint, coming down at road grade only where they meet the streets. Junctions are filled; the more important street lies over the lesser.

`city.look({ x, z, yaw, pitch, zoom })` in the console pins the camera anywhere (meters from the middle of the map); `city.look()` lets it follow the ball again.

## How it is built

Everything is built in the page from those JSON files (`src/city/`), in about a second:

- `terrain.js`: the SRTM grid resampled to 8 m cells, with the Grand River's bed cut into it.
- `streets.js`: each street's sidewalks (as the Road tool lays them).
- `paving.js`: the ground laid by hand, made whole (`public/data/paving.json`, from `scripts/paving.mjs`): lots, paving, grass, brick.
- `ground.js`: streets, pavements, crossings, rails and bridges laid over the ground as draped ribbons; parks and car parks as draped polygons.
- `buildings.js`: every footprint extruded into walls in whole stories of the engine's facades (office glass, brick, shopfront, clapboard house, parking deck), with hip roofs on houses and flat roofs on the rest.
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
