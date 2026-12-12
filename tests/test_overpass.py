import os, sys, tempfile, unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
os.environ.setdefault('BARNATLAS_DB', str(Path(tempfile.mkdtemp()) / 'overpass-test.sqlite3'))
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / 'scripts'))
import import_overpass as overpass

PLACES = [('Duluth', 46.78, -92.10), ('Minneapolis', 44.98, -93.27)]


class OverpassImportTests(unittest.TestCase):
    def test_element_coords_reads_node_position(self):
        self.assertEqual(overpass.element_coords({'type': 'node', 'lat': 1.5, 'lon': 2.5}), (1.5, 2.5))

    def test_element_coords_reads_way_center(self):
        self.assertEqual(overpass.element_coords({'type': 'way', 'center': {'lat': 3, 'lon': 4}}), (3, 4))

    def test_element_coords_returns_none_without_geometry(self):
        self.assertIsNone(overpass.element_coords({'type': 'relation'}))

    def test_split_elements_separates_rinks_from_places(self):
        elements = [
            {'type': 'node', 'id': 1, 'lat': 44.9, 'lon': -93.2, 'tags': {'place': 'city', 'name': 'Minneapolis'}},
            {'type': 'way', 'id': 2, 'center': {'lat': 44.97, 'lon': -93.22}, 'tags': {'leisure': 'ice_rink', 'name': 'Test Arena'}},
            {'type': 'node', 'id': 3, 'lat': 44.0, 'lon': -93.0, 'tags': {'amenity': 'cafe', 'name': 'Not a rink'}},
        ]
        rinks, places = overpass.split_elements(elements)
        self.assertEqual([e['id'] for e in rinks], [2])
        self.assertEqual(places, [('Minneapolis', 44.9, -93.2)])

    def test_nearest_place_picks_closest(self):
        self.assertEqual(overpass.nearest_place(44.97, -93.22, PLACES), 'Minneapolis')

    def test_nearest_place_is_empty_when_everything_is_too_far(self):
        self.assertEqual(overpass.nearest_place(30.0, -100.0, PLACES), '')

    def test_element_to_rink_fills_city_from_nearest_place(self):
        element = {'type': 'way', 'id': 77, 'center': {'lat': 44.97, 'lon': -93.22}, 'tags': {'leisure': 'ice_rink', 'name': 'Test Arena'}}
        rink = overpass.element_to_rink(element, 'MN', PLACES)
        self.assertEqual(rink['city'], 'Minneapolis')
        self.assertEqual(rink['state'], 'MN')
        self.assertEqual(rink['source_id'], 'way/77')
        self.assertEqual(rink['source'], 'osm')

    def test_element_to_rink_keeps_tagged_city(self):
        element = {'type': 'node', 'id': 5, 'lat': 44.97, 'lon': -93.22,
                   'tags': {'sport': 'ice_hockey', 'name': 'Tagged Rink', 'addr:city': 'Saint Paul'}}
        self.assertEqual(overpass.element_to_rink(element, 'MN', PLACES)['city'], 'Saint Paul')

    def test_element_to_rink_skips_unnamed_and_geometry_less(self):
        unnamed = {'type': 'node', 'id': 6, 'lat': 44.9, 'lon': -93.2, 'tags': {'leisure': 'ice_rink'}}
        no_geometry = {'type': 'relation', 'id': 7, 'tags': {'leisure': 'ice_rink', 'name': 'Ghost Rink'}}
        self.assertIsNone(overpass.element_to_rink(unnamed, 'MN', PLACES))
        self.assertIsNone(overpass.element_to_rink(no_geometry, 'MN', PLACES))


if __name__ == '__main__':
    unittest.main()
