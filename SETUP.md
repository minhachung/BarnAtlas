# BarnAtlas V0.3 — Every rink. Every road trip.

A working early-stage hockey rink discovery and travel-passport web app.

**Built for:** hockey players, club teams, tournament travelers, and rink explorers.

![BarnAtlas blue redesign — illustrative layout preview](preview-v02-explore.png)

**V0.2 visual redesign:** rink-blue / ice-white / midnight-navy theme, a top navigation bar instead of an enterprise sidebar, a prominent rink-illustration hero, a map-first Explore screen, visual rink cards, a collectible passport, redesigned player identity card, and a community activity feed. The preview PNG files are **illustrative layout compositions, not screenshots from a running browser**. The source code produces the functional app UI.

![BarnAtlas passport layout preview](preview-v02-passport.png)

## V0.3: the 3D, scroll-driven build

- **Live 3D arena** (three.js): reflective ice, skaters, goalies, crowd, scoreboard and bloom lighting. Drag to orbit, click the ice to pass, shoot at a net to score.
- **Scroll journey** on the home page: the arena sticks while scrolling flies the camera from the broadcast angle down to ice level and up to the rafters, three chapters turn past, then vertical scrolling skates sideways across the busiest hockey states (pick one to filter the map). Sections rise out of an ice floor as they enter, over parallax arena lights.
- **Satellite globe**: MapLibre GL 5 globe with Sentinel-2 imagery, terrain, 3D buildings and every rink as a 3D tower; clusters are taller columns. Satellite and 3D can each be switched off. Ctrl/Cmd + scroll (or two fingers) zooms the map so normal scrolling keeps moving the page.
- **Passport**: a shelf of 3D souvenir pucks, one per stamped barn, plus an animated route on the globe.
- **Player card**: a tilting, holographic trading card that flips to show season totals.
- **Night-arena theme** across every page, with pointer-tilt cards and count-up scoreboard tiles.
- **About 1,370 named US rinks** imported from OpenStreetMap (see "Rink data" below).

Everything honours `prefers-reduced-motion`, and if WebGL or the CDN is unavailable the page falls back to the static illustration and a simplified map. The two preview PNGs below are from V0.2 and no longer match the app.

## Accounts

Anyone can browse the map, reviews and community feed. Stamping a barn, reviewing, commenting, reporting amenities, adding rinks or hotels, and the passport and player-card pages need an account (username + password, created from the **Log in** button).

- Passwords are stored only as salted scrypt hashes; session tokens are stored only as SHA-256 hashes. The session cookie is `HttpOnly`, `SameSite=Lax`, lasts 30 days, and is marked `Secure` when the request arrives over HTTPS (via `X-Forwarded-Proto`).
- Writes are refused unless they are JSON and come from the same site. Sign-up and log-in are limited to 10 attempts per 5 minutes per address. Behind a reverse proxy you control, set `BARNATLAS_TRUST_PROXY=1` so the limit uses the visitor's address rather than the proxy's.
- The first account created on a database that predates accounts inherits whatever the old shared "local player" had stamped and written.
- An account can be deleted from the player-card page, which removes its stamps, reviews, comments and reports.
- **Not included yet:** password reset (needs an email service), email verification, age-gating or parental consent, and content moderation. Do these before inviting the public, especially younger players.

## Publish a free demo on Render

`render.yaml` describes one free Docker web service. On [Render](https://dashboard.render.com/), choose **New → Blueprint**, pick this repository and deploy. The Docker build loads every rink from `data/osm_rinks_cache.json`, so the site starts with the full map.

Free Render instances sleep after 15 minutes without visitors (the next visit takes about a minute) and have no disk: **accounts, stamps and reviews are wiped whenever the service sleeps, restarts or redeploys.** Treat it as a demo link, not a place to keep anyone's data.

## Run the app

Requires **Python 3.10+**. The web app and database server have **no mandatory pip or npm packages**.

```bash
cd BarnAtlas
python3 server.py
```

Open **http://127.0.0.1:8000** in your browser. All submitted data is stored in `data/barnatlas.sqlite3` and survives server restarts. The visual map uses **MapLibre** with **OpenFreeMap** (both loaded over the internet). No map API key is required. If the external map assets are unavailable, the UI falls back to a simplified map preview.

On Windows, use `py server.py` instead of `python3 server.py`.

## What's functional today

| Feature | Implementation |
| --- | --- |
| Rink discovery | Search by rink name, city, state; map pins and clustering |
| Rink filters | Reviewed, visited, and community-confirmed amenities |
| Rink reports | Overall / ice / locker rooms / atmosphere, optional written reviews |
| Facility reports | Women's locker rooms, parking, water, concessions, pro shop, sharpening, subjective coldness |
| Community | Rink-level comments with reply links, plus recent real activity feed (no fabricated posts) |
| Hotels | Link a team hotel to a rink; review stays; show hotel pins when coordinates are known |
| Nearby hotels | Optional, on-demand OpenStreetMap Overpass lookup; network/service dependent |
| Passport | Log visits and memories; stamps and curved route connecting visited rinks |
| Player card | Username, optional team(s), age group, gender, position, shooting hand, private flag |
| Data persistence | Built-in Python HTTP API + SQLite |
| Add rink | Community submission with coordinates |

This is a **single-user local MVP**, not a public multi-user service. It doesn't have authentication or moderation yet. Do **not** expose the write API to the internet, or collect real children's personal information, without implementing those safeguards.

## Rink data and national coverage — important

**The included starter file has 24 named U.S. rink examples across 14 states, with approximate city-area coordinates. It is _not_ a complete nationwide dataset and these starter coordinates should not be used for navigation.** The app labels them "preview listing." It **does not** include fabricated amenity values or reviews.

You requested all U.S. rinks available on day one. The import pipeline below is how to reach a much larger nationwide directory before public launch:

1. Install the optional OSM reader:
   ```bash
   python3 -m pip install osmium
   ```
2. Import a state or two to validate results:
   ```bash
   python3 scripts/import_us_rinks.py --states NC,MA
   ```
3. To download and process **all 50 states plus DC**, run:
   ```bash
   python3 scripts/import_us_rinks.py --all
   ```
   This processes state extracts sequentially, writes results to SQLite, deletes the large PBF files after import, tracks completed states in `data/import_progress.json`, and can resume partial imports. **It is a large, bandwidth- and storage-intensive operation** (several gigabytes of downloads, with California alone over 1GB); do not run it on a small free hosting instance. The import has **not** been run for this delivery.

4. To refresh selected states:
   ```bash
   python3 scripts/import_us_rinks.py --states NC,MA --force
   ```
5. If you legally obtain a more exhaustive licensed CSV, add it too:
   ```bash
   python3 scripts/import_us_rinks.py --csv /path/to/rinks.csv
   ```
   CSV columns: `name, city, state, latitude, longitude` with optional `address, website, source_id`. Obtain redistribution/commercial rights as applicable.

Source: [Geofabrik U.S. state OpenStreetMap extracts](https://download.geofabrik.de/north-america/us.html). Rink discovery includes OSM features tagged `leisure=ice_rink`, `sport=ice_hockey` or `sport=ice_skating`, deduplicates matching facilities, and replaces matching starter coordinates while preserving their existing review/visit IDs.

**No free or paid directory can guarantee every currently operating rink in the U.S.** OpenStreetMap may omit indoor arenas, have stale or duplicated records, or include seasonal outdoor skating. Plan a final data QA pass, cross-check against permitted rink directories, and accept submissions for gaps. Separate indoor hockey facilities from outdoor seasonal rinks when data permits. A user-facing coverage/verification status is already present.

### Importing every named US rink (V0.3)

```bash
python3 scripts/import_qlever.py              # fetch from OpenStreetMap via QLever and import
python3 scripts/import_qlever.py --from-cache # re-import from data/osm_rinks_cache.json without the network
```

This asks the public [QLever](https://qlever.dev/osm-planet) OpenStreetMap endpoint for every *named* ice rink, assigns each to a state using US Census state outlines, finds the nearest named place for the city, and skips duplicates and listings marked closed. It is every named rink OpenStreetMap knows about, which is not the same as every rink that exists: some are missing, and some are seasonal outdoor ice. `scripts/import_overpass.py` does the same job through the Overpass API when that service is healthy.

### Map and attribution

V0.3 additions: satellite imagery is [Sentinel-2 cloudless](https://s2maps.eu) by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2016, CC BY 4.0); terrain is the Mapzen/AWS Terrain Tiles open dataset; state outlines are US Census Bureau cartographic boundaries (public domain); 3D graphics use [three.js](https://threejs.org) (MIT), loaded from a CDN.

Maps are built with [MapLibre GL JS](https://maplibre.org/) and [OpenFreeMap](https://openfreemap.org/). Open map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), under ODbL. Keep attribution in the app and comply with ODbL's share-alike/data-use obligations where triggered. If using public Overpass for optional hotel queries, its availability/rate limits are **not guaranteed**; move to a cached or licensed POI dataset for production, not mass public Overpass use. Hotel distances in the MVP are **straight-line kilometers**, not driving times. Do not portray them as driving times.

## Run tests

```bash
python3 -m unittest discover -s tests -v
node --test tests/geo3d.test.mjs tests/scrollmath.test.mjs   # optional, if Node is installed
```

The Python tests cover the API and both importers; the Node tests cover the map-tower geometry and the scroll maths. The 3D scenes themselves are checked by eye in a browser, not by automated tests.

## Project layout

```
BarnAtlas/
├── server.py                  # HTTP + SQLite API
├── auth.py                    # password hashing, session tokens, rate limiter
├── accounts.py                # users and sessions in the database
├── web/
│   ├── index.html            # app shell
│   ├── app.js                # pages, search, passport, reviews, forms
│   ├── account.js            # log-in / sign-up / delete-account screens
│   ├── arena3d.js, arena-parts.js, arena-actors.js   # the live 3D arena
│   ├── map3d.js, geo3d.js    # globe, satellite, terrain, 3D rink towers
│   ├── scroll3d.js, scrollmath.js, scroll3d.css      # scroll journey and depth
│   ├── pucks3d.js, tilt3d.js, reveal3d.js            # puck shelf, card tilt, count-ups
│   ├── styles3d.css, theme.css                       # 3D layer and night theme
│   ├── styles.css            # responsive UI
│   ├── favicon.svg
│   └── assets/arena-art.svg   # custom hockey-rink illustration
├── data/
│   └── starter_rinks.json    # demonstration locations, approximate coords
├── scripts/
│   ├── import_us_rinks.py    # Geofabrik/PBF/CSV national data importer
│   ├── import_qlever.py      # all named US rinks from OpenStreetMap (used for V0.3)
│   └── import_overpass.py    # same, via the Overpass API
├── tests/
│   ├── test_api.py, test_auth.py, test_qlever.py, test_overpass.py
│   └── geo3d.test.mjs, scrollmath.test.mjs
├── preview-v02-explore.png     # illustrative layout comp, not a browser screenshot
├── preview-v02-passport.png    # illustrative layout comp, not a browser screenshot
└── README.md
```

## Suggested public launch roadmap

Before real players sign up, implement: real multi-user accounts and secure sessions, youth privacy protections (age-gating/parental consent as required), private-by-default minors' profiles, content reporting/moderation, abuse prevention, rink edit verification, photo permissions, and scheduled data refreshes. Move from single-instance SQLite to an appropriately managed database with backups for production traffic. Never expose the current API as-is on the open internet.

For the product: prioritize (1) verified nationwide rink database, (2) amenity trust levels, (3) the map and passport, (4) rich tournament/hotel recommendations, (5) authenticated player networks and team profiles. An official public directory should not have demo pins left in it.

## V0.2 visual choices

- Icy **blue / white / navy** instead of green and earthy dashboard colors.
- Top navigation and a visual rink hero; no left enterprise sidebar.
- Map-first rink discovery, with a large map beside rink picture-style cards and quick amenity filters.
- Passport as a travel journal, with map routes and collectible circular stamps.
- Hockey-specific facility reports, discussion, and hotel cards retain the V0.1 API workflows.
- Works in desktop and narrow mobile layouts with bottom mobile navigation.
- Custom royalty-free SVG illustration is included locally; it is not a real venue photograph. Do not present illustrations or future rink-photo uploads as verified real photos unless sourced for that exact venue.
- Interface requests Google Fonts, MapLibre, and OpenFreeMap assets online. The fallback map preserves basic discovery without map tiles.

## Design principles

- **No made-up reviews**: a brand-new rink shows “Not yet reviewed.”
- **Unknown isn't no**: filters requiring an amenity only match confirmed “yes” data.
- **Specific beats generic**: real tips about locker rooms, ice, parking, sharpening and early-game hotels.
- **The map is the story**: passport routes connect actual saved visit locations in visit order, not invented flight history.
- **Privacy by default**: age ranges, optional demographic fields, no live location tracking.
