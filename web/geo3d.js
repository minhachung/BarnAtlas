/* BarnAtlas • pure geometry helpers for the 3D map and arena. No DOM, no side effects. */

const EARTH_METERS_PER_PIXEL_Z0 = 78271.517; // 512px tiles at the equator
const METERS_PER_DEGREE = 111320;
const ZOOM_BUCKET = 0.25;

export const TOWER_RADIUS_PX = 5;
export const TOWER_HEIGHT_PX = Object.freeze({ plain: 42, visited: 68, selected: 110 });
export const CLUSTER_RADIUS_PX = 10;
const CLUSTER_BASE_HEIGHT_PX = 36;
const CLUSTER_HEIGHT_PER_DOUBLING_PX = 15;

const toRad = deg => (deg * Math.PI) / 180;

export function metersPerPixel(lat, zoom) {
  return (EARTH_METERS_PER_PIXEL_Z0 * Math.cos(toRad(lat))) / 2 ** zoom;
}

/** Closed ring of [lon, lat] points approximating a circle of `radiusMeters`. */
export function hexagon(lon, lat, radiusMeters, sides = 6) {
  const dLat = radiusMeters / METERS_PER_DEGREE;
  const dLon = radiusMeters / (METERS_PER_DEGREE * Math.max(0.01, Math.cos(toRad(lat))));
  const ring = Array.from({ length: sides }, (_, i) => {
    const angle = (i / sides) * Math.PI * 2;
    return [lon + Math.cos(angle) * dLon, lat + Math.sin(angle) * dLat];
  });
  return [...ring, ring[0]];
}

/** On-screen height of a cluster column: grows with the log of how many rinks it holds. */
export function clusterHeightPx(count) {
  return CLUSTER_BASE_HEIGHT_PX + CLUSTER_HEIGHT_PER_DOUBLING_PX * Math.log2(Math.max(1, count));
}

function towerKind(rink) {
  if (rink.count) return 'cluster';
  if (rink.selected) return 'selected';
  if (rink.visited) return 'visited';
  return 'plain';
}

/** GeoJSON polygon whose extrusion keeps roughly the same pixel size at any zoom. */
export function towerFeature(rink, zoom) {
  const kind = towerKind(rink);
  const mpp = metersPerPixel(rink.lat, zoom);
  const isCluster = kind === 'cluster';
  const radiusPx = isCluster ? CLUSTER_RADIUS_PX : TOWER_RADIUS_PX;
  const heightPx = isCluster ? clusterHeightPx(rink.count) : TOWER_HEIGHT_PX[kind];
  return {
    type: 'Feature',
    geometry: { type: 'Polygon', coordinates: [hexagon(rink.lon, rink.lat, radiusPx * mpp, isCluster ? 12 : 6)] },
    properties: { id: rink.id, name: rink.name ?? '', kind, height: heightPx * mpp, count: rink.count ?? 0, clusterId: rink.clusterId ?? null },
  };
}

/** Cheap change detector so the map only rebuilds towers when something visible changed. */
export function towerSignature(items, zoom, selectedId) {
  const ids = items.map(item => item.id).sort().join(',');
  const bucket = Math.round(zoom / ZOOM_BUCKET);
  return `${bucket}|${selectedId ?? ''}|${ids}`;
}

/**
 * Point on a rounded-rectangle outline. `t` in [0,1) walks the perimeter once.
 * Returns position plus the outward unit normal, used to place boards, seats and fans.
 */
export function roundedRectPoint(t, halfW, halfH, radius) {
  const straightX = 2 * (halfW - radius);
  const straightY = 2 * (halfH - radius);
  const arc = (Math.PI / 2) * radius;
  const perimeter = 2 * straightX + 2 * straightY + 4 * arc;
  let d = (((t % 1) + 1) % 1) * perimeter;

  const corner = (cx, cy, startAngle) => {
    const angle = startAngle + d / radius;
    const nx = Math.cos(angle), ny = Math.sin(angle);
    return { x: cx + nx * radius, y: cy + ny * radius, nx, ny };
  };
  const segments = [
    [straightX, () => ({ x: -halfW + radius + d, y: -halfH, nx: 0, ny: -1 })],
    [arc, () => corner(halfW - radius, -halfH + radius, -Math.PI / 2)],
    [straightY, () => ({ x: halfW, y: -halfH + radius + d, nx: 1, ny: 0 })],
    [arc, () => corner(halfW - radius, halfH - radius, 0)],
    [straightX, () => ({ x: halfW - radius - d, y: halfH, nx: 0, ny: 1 })],
    [arc, () => corner(-halfW + radius, halfH - radius, Math.PI / 2)],
    [straightY, () => ({ x: -halfW, y: halfH - radius - d, nx: -1, ny: 0 })],
    [arc, () => corner(-halfW + radius, -halfH + radius, Math.PI)],
  ];
  for (const [length, at] of segments) {
    if (d <= length) return at();
    d -= length;
  }
  return segments[0][1]();
}

/** Interpolated [x, y] at fraction `t` of the total length of a polyline. */
export function pointAlongPath(path, t) {
  if (!path.length) return null;
  if (path.length === 1) return [...path[0]];
  const lengths = path.slice(1).map((p, i) => Math.hypot(p[0] - path[i][0], p[1] - path[i][1]));
  const total = lengths.reduce((sum, len) => sum + len, 0);
  let remaining = Math.min(1, Math.max(0, t)) * total;
  for (let i = 0; i < lengths.length; i++) {
    if (remaining <= lengths[i] || i === lengths.length - 1) {
      const f = lengths[i] ? Math.min(1, remaining / lengths[i]) : 0;
      const a = path[i], b = path[i + 1];
      return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
    }
    remaining -= lengths[i];
  }
  return [...path[path.length - 1]];
}
