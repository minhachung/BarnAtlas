#!/usr/bin/env python3
"""Import every named U.S. ice rink that OpenStreetMap knows about, in under a minute.

Uses the QLever SPARQL service for OpenStreetMap (two small queries: rinks, then U.S. towns for
city names) plus U.S. Census state outlines to assign each rink to a state. No pip packages,
no multi-gigabyte downloads. Results are cached in data/osm_rinks_cache.json.

    python3 scripts/import_qlever.py              # download and import
    python3 scripts/import_qlever.py --from-cache # re-load the saved download, no network

OSM is community-maintained: this is NOT a guarantee that every operating rink is included,
and it contains seasonal outdoor rinks. Data (c) OpenStreetMap contributors, ODbL.
State outlines: U.S. Census Bureau cartographic boundary files (public domain).
"""
import argparse, json, re, sys, urllib.parse, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / 'scripts'))
import server
import import_us_rinks as base

SPARQL_ENDPOINT = 'https://qlever.dev/api/osm-planet'
STATES_URL = 'https://eric.clst.org/assets/wiki/uploads/Stuff/gz_2010_us_040_00_5m.json'
STATES_FILE = server.DATA / 'us_states_5m.json'
CACHE_FILE = server.DATA / 'osm_rinks_cache.json'
USER_AGENT = 'BarnAtlas/0.3 (local one-time open-data import)'
TIMEOUT_SECONDS = 180
MAX_CITY_DISTANCE_KM = 60
GRID_CELLS_PER_DEGREE = 2
US_BOUNDS = (17.5, 72.0, -180.0, -64.0)  # south, north, west, east: all 50 states

KEY = 'https://www.openstreetmap.org/wiki/Key:'
RINKS_QUERY = f'''PREFIX osmkey: <{KEY}>
PREFIX geo: <http://www.opengis.net/ont/geosparql#>
SELECT DISTINCT ?osm ?name ?wkt ?city ?state ?website WHERE {{
  {{ ?osm osmkey:leisure "ice_rink" }} UNION
  {{ ?osm osmkey:sport ?sport . VALUES ?sport {{ "ice_hockey" "ice_skating" "ice_hockey;ice_skating" "ice_skating;ice_hockey" }} }}
  ?osm osmkey:name ?name ; geo:hasGeometry/geo:asWKT ?wkt .
  OPTIONAL {{ ?osm <{KEY}addr:city> ?city }}
  OPTIONAL {{ ?osm <{KEY}addr:state> ?state }}
  OPTIONAL {{ ?osm osmkey:website ?website }}
}}'''
PLACES_QUERY = f'''PREFIX osmkey: <{KEY}>
PREFIX geo: <http://www.opengis.net/ont/geosparql#>
SELECT ?name ?wkt WHERE {{
  ?place osmkey:place ?kind ; osmkey:name ?name ; <{KEY}gnis:feature_id> ?gnis ; geo:hasGeometry/geo:asWKT ?wkt .
  VALUES ?kind {{ "city" "town" "village" }}
}}'''

NAME_TO_CODE = {slug.replace('-', ' '): code for code, slug in base.STATES.items()}
COORD_PAIR = re.compile(r'(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)')
LITERAL = re.compile(r'^"(.*)"(?:@[\w-]+|\^\^<[^>]*>)?$', re.S)
OSM_IRI = re.compile(r'openstreetmap\.org/(node|way|relation)/(\d+)')
CLOSED_NAME = re.compile(r'\b(closed|demolished|former)\b', re.I)


def clean_cell(cell):
    """Strip SPARQL TSV decoration: quotes, language tags, datatypes and IRI brackets."""
    cell = cell.strip()
    literal = LITERAL.match(cell)
    if literal:
        return literal.group(1).replace('\\"', '"').replace('\\n', ' ').replace('\\t', ' ')
    return cell[1:-1] if cell.startswith('<') and cell.endswith('>') else cell


def parse_tsv(text):
    """SPARQL TSV -> list of dicts keyed by variable name (without '?')."""
    lines = [line for line in text.split('\n') if line]
    if not lines:
        return []
    header = [name.lstrip('?') for name in lines[0].split('\t')]
    return [dict(zip(header, (clean_cell(cell) for cell in line.split('\t')))) for line in lines[1:]]


def wkt_center(wkt):
    """(lat, lon) average of every coordinate in a WKT geometry; None if it has none."""
    pairs = COORD_PAIR.findall(wkt or '')
    if not pairs:
        return None
    lon = sum(float(x) for x, _ in pairs) / len(pairs)
    lat = sum(float(y) for _, y in pairs) / len(pairs)
    return lat, lon


def point_in_ring(lat, lon, ring):
    inside = False
    for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1]):
        if (y1 > lat) != (y2 > lat) and lon < (x2 - x1) * (lat - y1) / (y2 - y1) + x1:
            inside = not inside
    return inside


def point_in_polygons(lat, lon, polygons):
    """`polygons` is a list of polygons; each polygon is [outer_ring, hole, ...] of [lon, lat] pairs."""
    return any(point_in_ring(lat, lon, polygon[0]) and not any(point_in_ring(lat, lon, hole) for hole in polygon[1:])
               for polygon in polygons)


def load_states(geojson):
    """GeoJSON FeatureCollection of states -> list of (code, bbox, polygons)."""
    states = []
    for feature in geojson.get('features', []):
        code = NAME_TO_CODE.get(str(feature.get('properties', {}).get('NAME', '')).lower())
        geometry = feature.get('geometry') or {}
        if not code or geometry.get('type') not in ('Polygon', 'MultiPolygon'):
            continue
        polygons = [geometry['coordinates']] if geometry['type'] == 'Polygon' else geometry['coordinates']
        lons = [p[0] for polygon in polygons for p in polygon[0]]
        lats = [p[1] for polygon in polygons for p in polygon[0]]
        states.append((code, (min(lats), max(lats), min(lons), max(lons)), polygons))
    return states


def state_for(lat, lon, states):
    """Two-letter code of the state containing the point, or '' when outside the U.S."""
    for code, (south, north, west, east), polygons in states:
        if south <= lat <= north and west <= lon <= east and point_in_polygons(lat, lon, polygons):
            return code
    return ''


class PlaceIndex:
    """Grid index so nearest-town lookups stay fast with tens of thousands of places."""

    def __init__(self, places):
        cells = {}
        for name, lat, lon in places:
            cells.setdefault(self._cell(lat, lon), []).append((name, lat, lon))
        self._cells = cells

    @staticmethod
    def _cell(lat, lon):
        return int(lat * GRID_CELLS_PER_DEGREE // 1), int(lon * GRID_CELLS_PER_DEGREE // 1)

    def nearest(self, lat, lon, max_km=MAX_CITY_DISTANCE_KM):
        row, column = self._cell(lat, lon)
        best_name, best_km = '', max_km
        for d_row in (-1, 0, 1):
            for d_column in (-1, 0, 1):
                for name, plat, plon in self._cells.get((row + d_row, column + d_column), ()):
                    km = server.dist_km(lat, lon, plat, plon)
                    if km < best_km:
                        best_name, best_km = name, km
        return best_name


def row_to_rink(row, states, places):
    """One SPARQL result row -> BarnAtlas rink dict, or None when unusable or outside the U.S."""
    center = wkt_center(row.get('wkt', ''))
    iri = OSM_IRI.search(row.get('osm', ''))
    name = row.get('name', '').strip()
    if center is None or iri is None or len(name) < 3 or CLOSED_NAME.search(name):
        return None
    lat, lon = center
    south, north, west, east = US_BOUNDS
    if not (south <= lat <= north and west <= lon <= east):
        return None
    state = state_for(lat, lon, states)
    if not state:
        return None
    website = row.get('website', '')
    return dict(name=name, city=row.get('city', '').strip() or places.nearest(lat, lon), state=state, address='',
                lat=round(lat, 6), lon=round(lon, 6), source='osm', source_id=f'{iri.group(1)}/{iri.group(2)}',
                website=website if website.startswith(('https://', 'http://')) else '')


def build_rinks(rink_rows, place_rows, states):
    """Convert raw query rows to de-duplicated rink dicts grouped by state code."""
    places = PlaceIndex([(row['name'], *center) for row in place_rows if (center := wkt_center(row.get('wkt', '')))])
    by_state, seen = {}, set()
    for row in rink_rows:
        rink = row_to_rink(row, states, places)
        if rink is None or rink['source_id'] in seen:
            continue
        seen.add(rink['source_id'])
        by_state.setdefault(rink['state'], []).append(rink)
    return by_state


def http_get(url, data=None, accept='*/*'):
    request = urllib.request.Request(url, data=data, headers={'User-Agent': USER_AGENT, 'Accept': accept})
    with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as response:
        return response.read().decode('utf-8')


def sparql(query):
    body = urllib.parse.urlencode({'query': query}).encode()
    return parse_tsv(http_get(SPARQL_ENDPOINT, body, 'text/tab-separated-values'))


def state_outlines():
    if not STATES_FILE.exists():
        print('Downloading U.S. Census state outlines (2.5 MB)...', flush=True)
        STATES_FILE.write_text(http_get(STATES_URL), encoding='utf-8')
    return load_states(json.loads(STATES_FILE.read_text(encoding='utf-8')))


def download():
    states = state_outlines()
    print('Querying OpenStreetMap for named ice rinks...', flush=True)
    rink_rows = sparql(RINKS_QUERY)
    print(f'  {len(rink_rows)} candidate rinks worldwide. Querying U.S. towns for city names...', flush=True)
    place_rows = sparql(PLACES_QUERY)
    print(f'  {len(place_rows)} towns. Assigning states and cities...', flush=True)
    by_state = build_rinks(rink_rows, place_rows, states)
    CACHE_FILE.write_text(json.dumps(by_state))
    return by_state


def main():
    parser = argparse.ArgumentParser(description='Import U.S. ice rinks from OpenStreetMap via QLever.')
    parser.add_argument('--from-cache', action='store_true', help='Load the previously downloaded data only')
    args = parser.parse_args()
    if args.from_cache:
        if not CACHE_FILE.exists():
            parser.error(f'No cache at {CACHE_FILE}; run without --from-cache first.')
        by_state = json.loads(CACHE_FILE.read_text())
    else:
        try:
            by_state = download()
        except (OSError, ValueError) as error:
            sys.exit(f'Download failed: {error}. Try again later, or use scripts/import_us_rinks.py --all.')
    server.init_db()
    rows = [rink for state in sorted(by_state) for rink in by_state[state]]
    print(f'Importing {len(rows)} rinks across {len(by_state)} states...', flush=True)
    base.save_rows(rows)


if __name__ == '__main__':
    main()
