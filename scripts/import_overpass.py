#!/usr/bin/env python3
"""Import every named U.S. ice rink that OpenStreetMap knows about, via the Overpass API.

Lightweight alternative to import_us_rinks.py --all: no multi-gigabyte PBF downloads and no
extra pip packages. One small query per state (50 states + DC), a few minutes in total.

    python3 scripts/import_overpass.py --all
    python3 scripts/import_overpass.py --states MN,MA
    python3 scripts/import_overpass.py --from-cache        # re-load the saved download, no network

OSM is community-maintained: this is NOT a guarantee that every operating rink is included,
and it contains seasonal outdoor rinks. Data (c) OpenStreetMap contributors, ODbL.
"""
import argparse, json, sys, time, urllib.error, urllib.parse, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / 'scripts'))
import server
import import_us_rinks as base

ENDPOINTS = ('https://overpass.private.coffee/api/interpreter', 'https://overpass-api.de/api/interpreter',
             'https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass.kumi.systems/api/interpreter')
USER_AGENT = 'BarnAtlas/0.3 (local one-time open-data import)'
CACHE_FILE = server.DATA / 'osm_rinks_cache.json'
PAUSE_SECONDS = 4
MAX_ATTEMPTS = 6
REQUEST_TIMEOUT = 120
MAX_CITY_DISTANCE_KM = 60

QUERY = '''[out:json][timeout:180];
area["ISO3166-2"="US-{state}"]["admin_level"="4"]->.a;
(
  nwr["leisure"="ice_rink"]["name"](area.a);
  nwr["sport"~"(^|;)ice_(hockey|skating)(;|$)"]["name"](area.a);
);
out center tags;
node["place"~"^(city|town|village)$"]["name"](area.a);
out body;
'''


def element_coords(element):
    """(lat, lon) of a node, or the computed centre of a way/relation; None when absent."""
    if 'lat' in element and 'lon' in element:
        return element['lat'], element['lon']
    center = element.get('center')
    if center and 'lat' in center and 'lon' in center:
        return center['lat'], center['lon']
    return None


def split_elements(elements):
    """Separate an Overpass response into rink elements and (name, lat, lon) place tuples."""
    rinks, places = [], []
    for element in elements:
        tags = element.get('tags') or {}
        if element.get('type') == 'node' and tags.get('place') and not base.is_ice(tags):
            places.append((tags.get('name', ''), element['lat'], element['lon']))
        elif base.is_ice(tags):
            rinks.append(element)
    return rinks, places


def nearest_place(lat, lon, places, max_km=MAX_CITY_DISTANCE_KM):
    """Name of the closest place within `max_km`, or '' when there is none."""
    best_name, best_km = '', max_km
    for name, plat, plon in places:
        km = server.dist_km(lat, lon, plat, plon)
        if km < best_km:
            best_name, best_km = name, km
    return best_name


def element_to_rink(element, state, places):
    """Convert one Overpass element to a BarnAtlas rink dict, or None if unusable."""
    coords = element_coords(element)
    if coords is None:
        return None
    lat, lon = coords
    rink = base.tags_to_rink(element.get('tags') or {}, lat, lon, f"{element['type']}/{element['id']}", state)
    if rink is None:
        return None
    return rink if rink['city'] else {**rink, 'city': nearest_place(lat, lon, places)}


def fetch_state(state, endpoints=ENDPOINTS):
    """Download one state's rinks and places. Returns (elements, endpoint_that_worked)."""
    body = urllib.parse.urlencode({'data': QUERY.format(state=state)}).encode()
    last_error = None
    for attempt in range(MAX_ATTEMPTS):
        url = endpoints[attempt % len(endpoints)]
        request = urllib.request.Request(url, data=body, headers={'User-Agent': USER_AGENT})
        try:
            with urllib.request.urlopen(request, timeout=REQUEST_TIMEOUT) as response:
                payload = json.loads(response.read())
            if 'elements' not in payload:
                raise ValueError('response has no elements')
            return payload['elements'], url
        except (urllib.error.URLError, TimeoutError, ValueError, OSError) as error:
            last_error = error
            wait = PAUSE_SECONDS * (attempt + 1)
            print(f'    attempt {attempt + 1} failed ({error}); retrying in {wait}s', flush=True)
            time.sleep(wait)
    raise RuntimeError(f'{state}: all attempts failed: {last_error}')


def load_cache():
    if not CACHE_FILE.exists():
        return {}
    try:
        return json.loads(CACHE_FILE.read_text())
    except json.JSONDecodeError:
        print('Cache file is corrupt; starting fresh.', file=sys.stderr)
        return {}


def run(states, use_cache_only, force):
    server.init_db()
    cache = load_cache()
    endpoints = ENDPOINTS
    totals, failed = {}, []
    for index, state in enumerate(states, 1):
        cached = state in cache and not force
        if use_cache_only and not cached:
            continue
        print(f'[{index}/{len(states)}] {state}' + (' (cached)' if cached else ''), flush=True)
        try:
            if cached:
                rows = cache[state]
            else:
                elements, good = fetch_state(state, endpoints)
                endpoints = (good,) + tuple(url for url in endpoints if url != good)  # stick with the mirror that works
                rinks, places = split_elements(elements)
                rows = [r for r in (element_to_rink(e, state, places) for e in rinks) if r]
                cache = {**cache, state: rows}
                CACHE_FILE.write_text(json.dumps(cache))
                time.sleep(PAUSE_SECONDS)
            stats = base.save_rows(rows)
            totals = {key: totals.get(key, 0) + count for key, count in stats.items()} | {k: v for k, v in totals.items() if k not in stats}
        except (RuntimeError, KeyError) as error:
            failed.append(state)
            print(f'  FAILED: {error}', file=sys.stderr, flush=True)
    print('Totals:', json.dumps(totals))
    if failed:
        print('Failed states (re-run with --states ' + ','.join(failed) + '):', ', '.join(failed))
    return failed


def main():
    parser = argparse.ArgumentParser(description='Import U.S. ice rinks from OpenStreetMap via Overpass.')
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument('--all', action='store_true', help='All 50 states plus DC')
    group.add_argument('--states', help='Comma-separated state codes, e.g. MN,MA')
    group.add_argument('--from-cache', action='store_true', help='Load the previously downloaded data only')
    parser.add_argument('--force', action='store_true', help='Re-download states that are already cached')
    args = parser.parse_args()
    states = list(base.STATES) if (args.all or args.from_cache) else [s.strip().upper() for s in args.states.split(',')]
    unknown = [s for s in states if s not in base.STATES]
    if unknown:
        parser.error('Invalid state code(s): ' + ', '.join(unknown))
    failed = run(states, args.from_cache, args.force)
    sys.exit(1 if failed else 0)


if __name__ == '__main__':
    main()
