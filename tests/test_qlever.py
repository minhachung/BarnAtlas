import os, sys, tempfile, unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
os.environ.setdefault('BARNATLAS_DB', str(Path(tempfile.mkdtemp()) / 'qlever-test.sqlite3'))
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / 'scripts'))
import import_qlever as qlever

SQUARE_STATE = {'type': 'FeatureCollection', 'features': [
    {'type': 'Feature', 'properties': {'NAME': 'Colorado'},
     'geometry': {'type': 'Polygon', 'coordinates': [[[-109, 37], [-102, 37], [-102, 41], [-109, 41], [-109, 37]]]}},
    {'type': 'Feature', 'properties': {'NAME': 'Hawaii'},
     'geometry': {'type': 'MultiPolygon', 'coordinates': [[[[-156, 19], [-155, 19], [-155, 20], [-156, 20], [-156, 19]]],
                                                          [[[-158, 21], [-157, 21], [-157, 22], [-158, 22], [-158, 21]]]]}},
    {'type': 'Feature', 'properties': {'NAME': 'Puerto Rico'},
     'geometry': {'type': 'Polygon', 'coordinates': [[[-67, 18], [-66, 18], [-66, 19], [-67, 19], [-67, 18]]]}},
]}
STATES = qlever.load_states(SQUARE_STATE)
PLACES = qlever.PlaceIndex([('Denver', 39.74, -104.99), ('Boulder', 40.01, -105.27)])


class QleverImportTests(unittest.TestCase):
    def test_clean_cell_strips_quotes_tags_and_brackets(self):
        self.assertEqual(qlever.clean_cell('"Big Bear Ice Arena"'), 'Big Bear Ice Arena')
        self.assertEqual(qlever.clean_cell('"Patinoire"@fr'), 'Patinoire')
        self.assertEqual(qlever.clean_cell('"POINT(1 2)"^^<http://www.opengis.net/ont/geosparql#wktLiteral>'), 'POINT(1 2)')
        self.assertEqual(qlever.clean_cell('<https://www.openstreetmap.org/way/5>'), 'https://www.openstreetmap.org/way/5')
        self.assertEqual(qlever.clean_cell('POINT(1 2)'), 'POINT(1 2)')

    def test_parse_tsv_maps_header_to_rows_and_keeps_empty_cells(self):
        rows = qlever.parse_tsv('?osm\t?name\t?city\n<https://x/way/1>\t"A Rink"\t\n')
        self.assertEqual(rows, [{'osm': 'https://x/way/1', 'name': 'A Rink', 'city': ''}])

    def test_parse_tsv_handles_empty_response(self):
        self.assertEqual(qlever.parse_tsv(''), [])

    def test_wkt_center_of_point_and_polygon(self):
        self.assertEqual(qlever.wkt_center('POINT(-105.0 39.5)'), (39.5, -105.0))
        lat, lon = qlever.wkt_center('POLYGON((0 0,2 0,2 2,0 2))')
        self.assertAlmostEqual(lat, 1.0)
        self.assertAlmostEqual(lon, 1.0)
        self.assertIsNone(qlever.wkt_center('EMPTY'))

    def test_state_for_finds_polygon_and_multipolygon_states(self):
        self.assertEqual(qlever.state_for(39.7, -105.0, STATES), 'CO')
        self.assertEqual(qlever.state_for(21.5, -157.5, STATES), 'HI')

    def test_state_for_is_empty_outside_all_states(self):
        self.assertEqual(qlever.state_for(45.5, -73.6, STATES), '')

    def test_load_states_skips_names_that_are_not_states(self):
        self.assertEqual(sorted(code for code, _, _ in STATES), ['CO', 'HI'])

    def test_point_in_polygons_respects_holes(self):
        donut = [[[[0, 0], [10, 0], [10, 10], [0, 10]], [[4, 4], [6, 4], [6, 6], [4, 6]]]]
        self.assertTrue(qlever.point_in_polygons(1, 1, donut))
        self.assertFalse(qlever.point_in_polygons(5, 5, donut))

    def test_place_index_returns_nearest_within_range(self):
        self.assertEqual(PLACES.nearest(39.75, -105.0), 'Denver')
        self.assertEqual(PLACES.nearest(40.0, -105.25), 'Boulder')
        self.assertEqual(PLACES.nearest(37.2, -108.5), '')

    def test_row_to_rink_builds_record_with_nearest_city(self):
        row = {'osm': 'https://www.openstreetmap.org/way/42', 'name': 'Big Bear Ice Arena', 'wkt': 'POINT(-104.9 39.72)',
               'city': '', 'state': '', 'website': 'https://example.org'}
        rink = qlever.row_to_rink(row, STATES, PLACES)
        self.assertEqual((rink['state'], rink['city'], rink['source_id'], rink['source']), ('CO', 'Denver', 'way/42', 'osm'))
        self.assertEqual(rink['website'], 'https://example.org')

    def test_row_to_rink_prefers_tagged_city_and_drops_bad_website(self):
        row = {'osm': 'https://www.openstreetmap.org/node/7', 'name': 'Tagged Rink', 'wkt': 'POINT(-104.9 39.72)',
               'city': 'Lakewood', 'website': 'javascript:alert(1)'}
        rink = qlever.row_to_rink(row, STATES, PLACES)
        self.assertEqual(rink['city'], 'Lakewood')
        self.assertEqual(rink['website'], '')

    def test_row_to_rink_rejects_foreign_unnamed_and_malformed_rows(self):
        montreal = {'osm': 'https://www.openstreetmap.org/way/1', 'name': 'Aréna', 'wkt': 'POINT(-73.6 45.5)'}
        short = {'osm': 'https://www.openstreetmap.org/way/2', 'name': 'R', 'wkt': 'POINT(-104.9 39.72)'}
        no_geometry = {'osm': 'https://www.openstreetmap.org/way/3', 'name': 'Ghost Rink', 'wkt': ''}
        no_id = {'osm': 'urn:other', 'name': 'Mystery Rink', 'wkt': 'POINT(-104.9 39.72)'}
        closed = {'osm': 'https://www.openstreetmap.org/way/4', 'name': '[CLOSED] Old Barn', 'wkt': 'POINT(-104.9 39.72)'}
        for row in (montreal, short, no_geometry, no_id, closed):
            self.assertIsNone(qlever.row_to_rink(row, STATES, PLACES))

    def test_build_rinks_groups_by_state_and_deduplicates(self):
        rows = [
            {'osm': 'https://www.openstreetmap.org/way/42', 'name': 'Big Bear Ice Arena', 'wkt': 'POINT(-104.9 39.72)'},
            {'osm': 'https://www.openstreetmap.org/way/42', 'name': 'Big Bear Ice Arena', 'wkt': 'POINT(-104.9 39.72)'},
            {'osm': 'https://www.openstreetmap.org/node/9', 'name': 'Island Ice', 'wkt': 'POINT(-157.5 21.5)'},
        ]
        places = [{'name': 'Denver', 'wkt': 'POINT(-104.99 39.74)'}, {'name': 'Nowhere', 'wkt': ''}]
        by_state = qlever.build_rinks(rows, places, STATES)
        self.assertEqual({state: len(items) for state, items in by_state.items()}, {'CO': 1, 'HI': 1})
        self.assertEqual(by_state['CO'][0]['city'], 'Denver')


if __name__ == '__main__':
    unittest.main()
