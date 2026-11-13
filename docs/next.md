# What is next, and how to pick it up

Notes to come back to: work that is planned but not done, how to find what is broken, and how the pieces fit.
Coordinates are metres from the middle of downtown (x east, z south), as `src/city` builds them.

## 1. Tag every building with what it is (planned)

So a later tool, or an AI turning this into a fictional city, can tell a house from an office block from a church.

**Now:** the map (Overture) says what a building is for only about a quarter of them:

| | buildings | no class | houses | garages | apartments | commercial / retail | other |
|---|---|---|---|---|---|---|---|
| downtown | 3,492 | 73% | 16% | 2% | 1% | 2% | the rest |
| greater city | 161,288 | 76% | 18% | 3% | under 1% | under 1% | the rest |

`styleOf` in `src/city/buildings.js` guesses a look for the rest from height and footprint, but the guess is not kept
anywhere another tool can read.

**Plan:** a step in `scripts/metro.py` (and the same for downtown's `public/data/buildings.json`) that writes, for
every building, a `use` and where it came from:

- `use`: one of `house`, `townhouse`, `apartments`, `office`, `shop`, `restaurant`, `bar`, `hotel`, `church`,
  `school`, `university`, `hospital`, `civic`, `industrial`, `warehouse`, `garage`, `parking`, `shed`, `stadium`,
  `station`, `mixed` (shops below, flats or offices above).
- `useFrom`: `map` (Overture's class), `places` (the businesses inside it: `.cache/metro/places-place.parquet`, the
  same that put the signs up; `.cache/metro-<bounds>/places-place.parquet`), `landuse` (the land-use polygon it stands in: residential, commercial, industrial,
  religious, education, ...), `shape` (size, height and form: a 9 m by 12 m two-storey block among houses is a house),
  or `named` (a landmark in `src/city/looks.js`).
- `useConfidence`: high for `map` and `named`, middling for `places` and `landuse`, low for `shape`.

In that order: the map's class if it has one, else what the places inside say (a church, a school, a bar), else the
land use round it, else the shape. Then `styleOf` reads `use` instead of guessing, and a test checks that every
building has one.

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

### Photos from visitors

**P** (or the 📷 Photo button) lets a visitor click a building and send a photo of the real one, with what is different.
Each lands in `submissions/<id>/` (`photo.jpg`, `view.jpg` of what the city looked like on their screen, `meta.json`
with the map point, the downtown building's id and name, street and area). The dev server takes them at `/__submit`;
on Vercel, `api/submit.js` keeps them in a **private Vercel Blob store** (Storage → create a private Blob store →
connect it to the project; that adds `BLOB_READ_WRITE_TOKEN`), and `vercel env pull .env.local && npm run pull` brings
them down to `submissions/`. Elsewhere, `npm run build && npm run serve` serves `dist/` and the endpoint
(`server/serve.mjs`), or build with `VITE_SUBMIT_URL` pointing at your own. `npm run brief` writes `submissions/BRIEF.md`; hand that to an AI ("work through
submissions/BRIEF.md"). `submissions/` is git-ignored: the photos are visitors', so keep them out of the repository.
**Keeping bad submissions out** (`server/submissions.js`, `server/review.js`), in the order a submission meets them:
a hidden field and a minimum fill time (bots get a fake thank-you); a limit of 5 a visitor an hour and 300 a day for the whole
site (counted in the Blob store on Vercel); a real JPEG at least 200 px across; Cloudflare Turnstile, if on; then **Claude
looks at the photo and the note** and turns away what is not a building exterior, is indecent or violent, shows people or
license plates, has personal details or ads, or carries words aimed at an AI (prompt injection; the photo and note are
judged as data, never obeyed). The visitor is only told it cannot be used; the reason goes to the function log. What is kept
has its verdict in `meta.json`, and `BRIEF.md` tells the AI that reads it to treat all visitor text as untrusted.
Settings, in Vercel → Settings → Environment Variables:

| Variable | What |
|---|---|
| `ANTHROPIC_API_KEY` | needed: without it `api/submit.js` refuses every submission rather than keep them unreviewed |
| `MODERATION_MODEL` | optional; default `claude-opus-5-5` (about a cent a photo); `claude-haiku-5-5` is far cheaper |
| `VITE_TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | optional captcha: make a Turnstile widget in Cloudflare; the site key is public and built into the page (redeploy), the secret stays on the server |
| `SPAM_SALT` | optional; any random text, salts the hash that counts a visitor |

Under `npm run dev` or `npm run serve` the review runs only if `ANTHROPIC_API_KEY` is set. Photos are shrunk by the page to
fit Vercel's 4.5 MB request limit.

## 4. The checks

- `npm test`: 14 tests (city, metro, signs facing the street).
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
