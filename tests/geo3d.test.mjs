import test from 'node:test';
import assert from 'node:assert/strict';
import {
  metersPerPixel, hexagon, towerFeature, towerSignature,
  roundedRectPoint, pointAlongPath, TOWER_HEIGHT_PX,
} from '../web/geo3d.js';

test('metersPerPixel halves with each zoom level and shrinks toward the poles', () => {
  const equatorZ0 = metersPerPixel(0, 0);
  assert.ok(Math.abs(equatorZ0 - 78271.517) < 1);
  assert.ok(Math.abs(metersPerPixel(0, 1) - equatorZ0 / 2) < 0.01);
  assert.ok(metersPerPixel(60, 0) < equatorZ0 * 0.51);
});

test('hexagon returns a closed ring centered on the given point', () => {
  const ring = hexagon(-98, 39, 1000);
  assert.equal(ring.length, 7);
  assert.deepEqual(ring[0], ring[6]);
  const avgLon = ring.slice(0, 6).reduce((sum, p) => sum + p[0], 0) / 6;
  const avgLat = ring.slice(0, 6).reduce((sum, p) => sum + p[1], 0) / 6;
  assert.ok(Math.abs(avgLon + 98) < 1e-6);
  assert.ok(Math.abs(avgLat - 39) < 1e-6);
});

test('hexagon vertices sit about one radius from the center', () => {
  const ring = hexagon(0, 0, 1113.2);
  for (const [lon, lat] of ring) {
    const meters = Math.hypot(lon, lat) * 111320;
    assert.ok(Math.abs(meters - 1113.2) < 5);
  }
});

test('towerFeature makes selected rinks tallest, then visited, then plain', () => {
  const base = { id: 'a', name: 'A', lon: -80, lat: 40 };
  const plain = towerFeature(base, 5);
  const visited = towerFeature({ ...base, visited: true }, 5);
  const selected = towerFeature({ ...base, selected: true }, 5);
  assert.equal(plain.geometry.type, 'Polygon');
  assert.equal(plain.properties.kind, 'plain');
  assert.equal(visited.properties.kind, 'visited');
  assert.equal(selected.properties.kind, 'selected');
  assert.ok(selected.properties.height > visited.properties.height);
  assert.ok(visited.properties.height > plain.properties.height);
});

test('towerFeature keeps a constant on-screen height across zoom levels', () => {
  const rink = { id: 'a', name: 'A', lon: -80, lat: 40 };
  for (const zoom of [3, 8, 13]) {
    const feature = towerFeature(rink, zoom);
    const px = feature.properties.height / metersPerPixel(40, zoom);
    assert.ok(Math.abs(px - TOWER_HEIGHT_PX.plain) < 0.001);
  }
});

test('towerFeature does not mutate its input', () => {
  const rink = Object.freeze({ id: 'a', name: 'A', lon: -80, lat: 40 });
  assert.doesNotThrow(() => towerFeature(rink, 4));
});

test('towerSignature changes when ids, zoom bucket or selection change', () => {
  const items = [{ id: 'a' }, { id: 'b' }];
  const sig = towerSignature(items, 4.1, null);
  assert.equal(sig, towerSignature([{ id: 'b' }, { id: 'a' }], 4.12, null));
  assert.notEqual(sig, towerSignature(items, 5.4, null));
  assert.notEqual(sig, towerSignature(items, 4.1, 'a'));
  assert.notEqual(sig, towerSignature([{ id: 'a' }], 4.1, null));
});

test('roundedRectPoint stays on the rounded rectangle outline', () => {
  const halfW = 30, halfH = 13, radius = 8;
  for (let i = 0; i < 200; i++) {
    const p = roundedRectPoint(i / 200, halfW, halfH, radius);
    assert.ok(Math.abs(p.x) <= halfW + 1e-9 && Math.abs(p.y) <= halfH + 1e-9);
    assert.ok(Math.abs(Math.hypot(p.nx, p.ny) - 1) < 1e-9);
    const inCorner = Math.abs(p.x) > halfW - radius && Math.abs(p.y) > halfH - radius;
    if (inCorner) {
      const cx = Math.sign(p.x) * (halfW - radius), cy = Math.sign(p.y) * (halfH - radius);
      assert.ok(Math.abs(Math.hypot(p.x - cx, p.y - cy) - radius) < 1e-6);
    } else {
      const onEdge = Math.abs(Math.abs(p.x) - halfW) < 1e-6 || Math.abs(Math.abs(p.y) - halfH) < 1e-6;
      assert.ok(onEdge);
    }
  }
});

test('roundedRectPoint wraps around', () => {
  const a = roundedRectPoint(0.25, 30, 13, 8), b = roundedRectPoint(1.25, 30, 13, 8);
  assert.ok(Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.y - b.y) < 1e-9);
});

test('pointAlongPath interpolates by distance and clamps', () => {
  const path = [[0, 0], [10, 0], [10, 30]];
  assert.deepEqual(pointAlongPath(path, 0), [0, 0]);
  assert.deepEqual(pointAlongPath(path, 1), [10, 30]);
  assert.deepEqual(pointAlongPath(path, 0.25), [10, 0]);
  assert.deepEqual(pointAlongPath(path, 0.625), [10, 15]);
  assert.deepEqual(pointAlongPath(path, 7), [10, 30]);
});

test('pointAlongPath handles empty and single-point paths', () => {
  assert.equal(pointAlongPath([], 0.5), null);
  assert.deepEqual(pointAlongPath([[3, 4]], 0.5), [3, 4]);
});

test('cluster columns are wider than single rinks and grow with the rink count', async () => {
  const { towerFeature, clusterHeightPx } = await import('../web/geo3d.js');
  const single = towerFeature({ id: 'a', lon: -93, lat: 45 }, 5);
  const small = towerFeature({ id: 'c1', lon: -93, lat: 45, count: 5, clusterId: 7 }, 5);
  const large = towerFeature({ id: 'c2', lon: -93, lat: 45, count: 500, clusterId: 8 }, 5);
  assert.equal(small.properties.kind, 'cluster');
  assert.equal(small.properties.clusterId, 7);
  assert.equal(small.properties.count, 5);
  assert.ok(large.properties.height > small.properties.height);
  assert.ok(clusterHeightPx(500) > clusterHeightPx(5));
  const width = feature => { const xs = feature.geometry.coordinates[0].map(c => c[0]); return Math.max(...xs) - Math.min(...xs); };
  assert.ok(width(small) > width(single));
});
