# What is next, and how to pick it up

Notes to come back to: work that is planned but not done, how to find what is broken, and how the pieces fit.
Coordinates are metres from the middle of downtown (x east, z south), as `src/city` builds them.

## 1. Every building is tagged with what it is (done)

So a later tool, or an AI turning this into a fictional city, can tell a house from an office block from a church.
`python3 scripts/metro.py uses` (`scripts/uses.py`; last step of a full run) writes into every building of the tiles and
of downtown's `public/data/buildings.json`:

- `use`: `house`, `townhouse`, `apartments`, `office`, `shop`, `restaurant`, `bar`, `hotel`, `church`, `school`,
  `university`, `hospital`, `civic`, `industrial`, `warehouse`, `garage`, `parking`, `shed`, `stadium`, `station`, or
  `mixed` (shops below, flats or offices above).
- `useFrom`, tried in this order: `named` (a landmark in `src/city/looks.js`), `map` (Overture's class), `places` (the
  businesses with a sign inside it), `parcel` (the assessor's property class of the lot it stands on), `landuse` (the
  land-use polygon), `shape` (size, height, form).
- `useConfidence`: `high` for named and map, `mid` for places, parcel and landuse, `low` for shape.

The map says what a building is for only about a fifth of them; the parcels did the rest. Last run, 233,793 buildings:
named 53, map 46,018 (19.7%), places 1,584, parcel 185,786 (79.5%), landuse 47, shape 305 (0.1%).

**The parcels** (public; fetched once into `.cache/`, which is not committed):

- Kent County (everything but Ottawa's side): the "Kent County Parcels" geodatabase on the county's GIS portal
  (`gis.kentcountymi.gov/agisportal`, item `ce7d5df4608846deaef15c16bb155362`). Its description lists only parcel number and
  address, but it carries `PROPERTYCLASS`. The county's REST parcel services want a token; the download does not.
- Ottawa County (Georgetown, Hudsonville, Jenison's side): `gis.miottawa.org/.../HostedServices/ParcelsPublic`, `PropertyClass`.
- The City of Grand Rapids' `Parcels_DecadeBuilt_NeighbClass` (`services2.arcgis.com/L81TiOwAPO1ZvU9b`): dwellings per
  parcel, which tells flats from a shop on a commercial lot. It has zoning and year built too, not used yet.
- Michigan's property classes: 401 residential, 407 residential condo, 402 vacant; 201 commercial, 207 condo, 202 vacant;
  301 industrial, 307, 302; 101 agricultural, 102 vacant. 001, 002, 006, 601, 602 (retired splits, reference and
  development parcels) say nothing and are skipped.

The class is coarse (commercial is a shop, an office or a warehouse), so a parcel's use is read with the building's
shape, and with the others on the lot: the biggest building on a house's lot is the house, the rest its garages and sheds.
`styleOf` and `heightOf` read `use` (through `kindOf` in `src/city/looks.js`), and `test/uses.test.js` checks that every
building has one.

**Left:** `mixed` (295) and `shop` over commercial parcels are guesses of the class: an office or a flat above a shop
is not told apart. The city's year built and zoning, and the Overture places of other kinds (a church, a school, a
clinic), would tell more. Kent's `GOVERNMENTALUNIT` is a code not yet turned into a municipality name.

## 1b. What was added alongside (and what is left)

- **Houses** (`src/city/houses.js`): the region's kinds (ranch, two-storey traditional with a garage door, Cape Cod, bungalow,
  front-gabled cottage, Dutch gambrel, Foursquare), chosen by height, size and id, for every building tagged `house` whose
  footprint is near a rectangle; L-shaped houses still get the generic box under a hip roof (a rectangle decomposition would
  fix that). The Jenison Museum is a Heritage Hill Queen Anne with its tower (`FEATURED` in `buildings.js`).
- **Detached garages**: a small building beside a house, or one of several on a lot, is `garage` (`scripts/uses.py`).
- **Lamps** stand off every road (`scripts/audit-lamps.mjs` finds posts inside a street's width; none in downtown and the
  tiles sampled; a test holds it). `node scripts/audit-lamps.mjs all` checks every tile.
- **Bridges**: the gap between a bridge's road and its raised pavement was filled with collision wound facing down on one side,
  so a ball fell through it (the physics ignores a face approached from behind): fixed; and river spans are straight from
  bank to bank (the grade limit used to hold a deck up over the valley's far wall). `scripts/audit-bridge-edges.mjs` rolls a
  ball at the edge along every raised bridge: street bridges 164 falls -> 25 (what is left: streets at the I-196 interchange
  falling onto a lower ramp, and boost-speed pushes at the audit's coarse step). **Not done**: the highway viaducts and
  their ramps (`motorway`, 376 falls): where a link runs beside the main deck, or a low stretch has an earth bank by design,
  the audit counts a ball that rolls off as a fall.
- **Awnings and patio umbrellas** only on Yesterdog (`AWNED` in `storefronts.js`).
- **Drive mode** (V), **players** (H), **flyover** (B), **address travel** (G) and **waypoints**: see the README.
  `src/players.js` is where another player goes (a `make(GFX)` that gives `{ group, update }`, a ball radius, speeds): the
  the electric vehicles (`madness-engine/vehicles`, engine main) are players too: the vehicle's own model drives, the ball only supplies ground and walls. A long vehicle is a point at the road's edge (no swept length), so a bus can overhang a kerb.

## 2. Junctions that block a turn (to fix)

`node scripts/audit.mjs junctions core` rolls a ball into every junction along each street that meets there and out
along each other; it writes `.cache/junctions.json`. Downtown, last run: 5,220 turns, **37 junctions** with a turn
the ball cannot make. Kinds of them:

- **Ramps meeting a street on its bridge** (Wealthy over US-131 at x -315 and -274, z 865; College Avenue and the
  I-196 ramps at 880–905, -790 to -920): the ball falls off the corner between the ramp's deck and the bridge's.
  The junction disc at deck height (`junctions` in `src/city/ground.js`) does not cover the corner where they meet
  at an angle; the decks' edges may also stand parapets there.
- **Michigan Street at Ionia and at Division** (-83, -713 and -12, -714): a wall 5–6 m in the way: a building or a
  bridge's side across the turn.
- **Pearl at Front and at Campau** (-742, -285 and -427, -267): a wall, and a fall, near the river bridges.
- **Alleys and service drives that run into a building** in the map's data (a loading dock, a garage door): not a
  bug in the code; leave them, or end such a drive at the wall.
- **Steps of 0.3–1.5 m** where a street meets another on a slope (Hastings and Coit, College and Trowbridge, Scribner
  and Bridge): the two ribbons lie at different heights at the junction.

Also the gaps between a bridge's road and its pavement deck (`fill` in `src/city/ground.js`): slivers of half a
metre are left where the pavement curves away from the road. Worth a check in `scripts/` of its own: step out from
every raised street's edge and report where nothing solid lies between it and a pavement deck at its height.

Run on the tiles too: `node scripts/audit.mjs junctions 7,4` (a tile), `... junctions all` (everything, slow).

## 3. Flags (how to work through them)

In the game, **F** (or the ⚑ Flag button) snips a box round anything wrong; **L** lists the flags. Each keeps the
picture, the map point under the box and its corners, the street, the neighbourhood, the ball, the camera, the
reasons ticked and a note. Under `npm run dev` they are written to `flags.json` at the root (see `vite.config.js`):
commit it, or use **Copy for Claude** in the list, and say "work through the flags".

## 4. The checks

- `npm test`: 33 tests (city, metro, signs facing the street, every building has a use, drive mode, lamps off the roads, straight bridges, address search).
- `npm run audit`: rolls a ball down every street and path of downtown and a spread of tiles; lists where it sticks or
  falls and why (`.cache/audit.json`). Last: about 98% of 7,900 streets and paths clear; 135 problems, most of them
  drives into buildings, short steps at bridge ramps, and paths between buildings narrower than the ball.
- `npm run audit` with `junctions` first: every junction, as above.
- `node scripts/audit.mjs across core 7,4`: onto every street from the ground beside it (every 60 m, both sides);
  where the ball is walled off (`.cache/across.json`). Downtown went from 194 to 100 when low decks got earth banks
  instead of walls (`bank` in `src/city/ground.js`); most left are alleys and drives behind garages, and viaducts
  too high to climb.

## 5. Data, and how to make it again

- `npm run fetch` (`scripts/fetch.py`): downtown from Overture.
- `python3 scripts/metro.py`: the greater city in 2 km tiles, then `far` (the far city), `map` (the minimap and the
  places to go to), `green` (grass or paving, from the NAIP aerial photo), `places` (the businesses with signs,
  downtown's into `public/data/places.json`). Each step can be run alone: `python3 scripts/metro.py places`.
- Brick streets: the map's paving stones, and Wealthy Street from Eastern to Plymouth (`BRICK` in
  `src/city/ground.js`).

## 6. Places done by hand (and what they are guessed from)

- Downtown landmarks: `src/city/looks.js` (looks by name or id), `src/city/landmarks.js` (Rosa Parks Circle, the art
  museum, the Fords' grave), `src/city/venues.js` (Amway Stadium, the Acrisure Amphitheater), `src/city/market.js`
  (the Downtown Market), `src/city/transit.js` (Rapid Central Station's canopy).
- Guessed, worth checking against photos: the Pyramid Scheme's dark paint; the Fords' grave's form; the station
  terminal's walls; where Wealthy's brick begins in Uptown (Eastern Avenue).

## 7. Ideas not started

- Night (done: **O** or the ☾ button, or `?sky=night`; `src/city/night.js`): next would be headlights, lit
  skywalks, and the bridges' lights on the river.
- People and traffic: buses under the station canopy, cars on the streets.
- The lakeshore: the map (since widened to Hudsonville, Ada, Byron Center and Belmont: `WEST, SOUTH, EAST, NORTH` in
  `scripts/metro.py`, 18 by 18 tiles) still stops some 35 km short of Grand Haven and Holland.
