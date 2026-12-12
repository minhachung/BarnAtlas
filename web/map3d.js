/* BarnAtlas • 3D layer for the MapLibre maps: globe, tilted camera, rink towers, 3D buildings, route traveler. */
import { towerFeature, towerSignature, pointAlongPath } from './geo3d.js';

// cooperativeGestures: plain scrolling moves the page; Ctrl/Cmd + scroll (or two fingers) zooms the map.
export const MAP_3D_OPTIONS = Object.freeze({ pitch: 0, bearing: 0, maxPitch: 75, minZoom: 1.2, cooperativeGestures: true, attributionControl: { compact: true } });
const HOME = Object.freeze({ center: [-98.4, 39.4], zoom: 3.7, pitch: 50, bearing: -12 });
const INTRO = Object.freeze({ center: [-150, 12], zoom: 1.3, duration: 4200 });
const DETAIL = Object.freeze({ minZoom: 8.6, pitch: 60, duration: 2200, offset: [-125, 0] });
const BUILDINGS_MIN_ZOOM = 13;
const TRAVELER_LOOP_MS = 9000;
const TOWER_COLORS = ['match', ['get', 'kind'], 'selected', '#ffb347', 'visited', '#5fd0ff', 'cluster', '#0d4fb0', '#2b8cf0'];
const SATELLITE_SOURCE = Object.freeze({
  type: 'raster', tileSize: 256, maxzoom: 13,
  tiles: ['https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg'],
  attribution: 'Imagery: <a href="https://s2maps.eu" target="_blank" rel="noopener">Sentinel-2 cloudless</a> by EOX (modified Copernicus Sentinel data 2016)',
});
const TERRAIN_SOURCE = Object.freeze({
  type: 'raster-dem', encoding: 'terrarium', tileSize: 256, maxzoom: 12,
  tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
  attribution: 'Terrain: Mapzen / AWS open data',
});
const TERRAIN_EXAGGERATION = 1.6;
const SATELLITE_FADE = ['interpolate', ['linear'], ['zoom'], 12.5, 1, 14, 0]; // imagery is 10 m/pixel: hand over to the street map up close
const SKY = Object.freeze({
  'sky-color': '#0a1f44', 'horizon-color': '#9fd8ff', 'fog-color': '#e6f5ff',
  'sky-horizon-blend': 0.7, 'horizon-fog-blend': 0.7, 'fog-ground-blend': 0.25,
  'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 5, 0.75, 8, 0],
});
const LAYERS_3D = ['rink-towers', 'buildings-3d'];
const LAYERS_REAL = ['satellite', 'hillshade'];

const state = new WeakMap(); // map -> { signature, getSelectedId, flat, routeMode }
const prefersReducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
const collection = features => ({ type: 'FeatureCollection', features });
const attempt = (label, fn) => { try { fn(); } catch (error) { console.warn(`BarnAtlas: map 3D step skipped (${label}).`, error); } };

function firstLayerAbove(map) {
  return ['journey-shadow', 'clusters', 'rink-points'].find(id => map.getLayer(id));
}

function addBuildings(map) {
  const sources = map.getStyle().sources ?? {};
  const vectorId = Object.keys(sources).find(id => sources[id].type === 'vector');
  if (!vectorId) return;
  map.addLayer({
    id: 'buildings-3d', type: 'fill-extrusion', source: vectorId, 'source-layer': 'building', minzoom: BUILDINGS_MIN_ZOOM,
    paint: {
      'fill-extrusion-color': ['interpolate', ['linear'], ['coalesce', ['get', 'render_height'], 6], 0, '#dcecf9', 60, '#8fc4ee', 200, '#3f8fdc'],
      'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 6],
      'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
      'fill-extrusion-opacity': 0.82,
    },
  }, firstLayerAbove(map));
}

function firstOverlayLayer(map) {
  return (map.getStyle().layers ?? []).find(layer => layer.type === 'symbol' || /boundary/.test(layer.id))?.id;
}

function addSatellite(map) {
  map.addSource('satellite', { ...SATELLITE_SOURCE });
  map.addLayer({ id: 'satellite', type: 'raster', source: 'satellite', paint: { 'raster-opacity': SATELLITE_FADE, 'raster-saturation': 0.2, 'raster-contrast': 0.12, 'raster-fade-duration': 300 } }, firstOverlayLayer(map));
}

function addTerrain(map) {
  map.addSource('terrain-dem', { ...TERRAIN_SOURCE });
  map.addSource('hillshade-dem', { ...TERRAIN_SOURCE });
  map.addLayer({ id: 'hillshade', type: 'hillshade', source: 'hillshade-dem', paint: { 'hillshade-exaggeration': 0.45, 'hillshade-shadow-color': '#06203f', 'hillshade-highlight-color': '#ffffff' } }, firstOverlayLayer(map));
  map.setTerrain({ source: 'terrain-dem', exaggeration: TERRAIN_EXAGGERATION });
}

function addTowers(map) {
  map.addSource('rink-towers', { type: 'geojson', data: collection([]) });
  map.addLayer({
    id: 'rink-towers', type: 'fill-extrusion', source: 'rink-towers',
    paint: { 'fill-extrusion-color': TOWER_COLORS, 'fill-extrusion-height': ['get', 'height'], 'fill-extrusion-base': 0, 'fill-extrusion-opacity': 0.93, 'fill-extrusion-vertical-gradient': true },
  });
}

function visibleTowers(map, selectedId) {
  const seen = new Map();
  for (const feature of map.querySourceFeatures('barns')) {
    const p = feature.properties ?? {};
    const [lon, lat] = feature.geometry.coordinates;
    if (p.point_count) {
      const id = `cluster-${p.cluster_id}`;
      if (!seen.has(id)) seen.set(id, { id, lon, lat, count: p.point_count, clusterId: p.cluster_id });
      continue;
    }
    if (!p.id || seen.has(p.id)) continue;
    seen.set(p.id, { id: p.id, name: p.name, lon, lat, visited: p.visited === true || p.visited === 'true', selected: p.id === selectedId });
  }
  return [...seen.values()];
}

/** Rebuild the extruded rink towers if the visible rinks, zoom bucket or selection changed. */
export function syncTowers(map) {
  const st = state.get(map);
  if (!st || !map.getSource('rink-towers') || !map.getSource('barns')) return;
  const zoom = map.getZoom(), selectedId = st.getSelectedId();
  const rinks = st.flat ? [] : visibleTowers(map, selectedId);
  const signature = towerSignature(rinks, zoom, selectedId) + rinks.filter(r => r.visited).length;
  if (signature === st.signature) return;
  state.set(map, { ...st, signature });
  map.getSource('rink-towers').setData(collection(rinks.map(rink => towerFeature(rink, zoom))));
}

function wireRinkClicks(map, onRinkClick) {
  const layers = () => ['rink-towers', 'rink-points', 'clusters'].filter(id => map.getLayer(id));
  const expandCluster = (clusterId, center) => {
    Promise.resolve(map.getSource('barns').getClusterExpansionZoom(clusterId))
      .then(zoom => map.easeTo({ center, zoom: zoom + 0.4, duration: 1100 }))
      .catch(error => console.warn('BarnAtlas: could not expand cluster.', error));
  };
  map.on('click', event => {
    const hit = map.queryRenderedFeatures(event.point, { layers: layers() })[0];
    const p = hit?.properties;
    if (!p) return;
    const clusterId = p.cluster_id ?? p.clusterId;
    if (clusterId != null && clusterId !== 'null') expandCluster(Number(clusterId), event.lngLat);
    else if (p.id) onRinkClick(p.id);
  });
  map.on('mouseenter', 'rink-towers', () => { map.getCanvas().style.cursor = 'pointer'; });
  map.on('mouseleave', 'rink-towers', () => { map.getCanvas().style.cursor = ''; });
}

function startTraveler(map, getRoute) {
  map.addSource('traveler', { type: 'geojson', data: collection([]) });
  map.addLayer({ id: 'traveler-glow', type: 'circle', source: 'traveler', paint: { 'circle-radius': 15, 'circle-color': '#5fd0ff', 'circle-opacity': 0.3, 'circle-blur': 0.6 } });
  map.addLayer({ id: 'traveler-puck', type: 'circle', source: 'traveler', paint: { 'circle-radius': 5.5, 'circle-color': '#0a1a33', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 } });
  if (prefersReducedMotion()) return;
  let frame = 0, alive = true;
  const tick = now => {
    if (!alive) return;
    frame = requestAnimationFrame(tick);
    const path = getRoute().flatMap(line => line.geometry.coordinates);
    const point = pointAlongPath(path, (now % TRAVELER_LOOP_MS) / TRAVELER_LOOP_MS);
    const source = map.getSource('traveler');
    if (source) source.setData(collection(point && path.length > 1 ? [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: point } }] : []));
  };
  frame = requestAnimationFrame(tick);
  map.on('remove', () => { alive = false; cancelAnimationFrame(frame); });
}

function playIntro(map) {
  if (prefersReducedMotion()) { map.jumpTo(HOME); return; }
  map.jumpTo({ center: INTRO.center, zoom: INTRO.zoom, pitch: 0, bearing: 0 });
  map.flyTo({ ...HOME, duration: INTRO.duration, essential: true, curve: 1.2 });
}

/**
 * Upgrade a loaded map to the 3D experience. Call from the map's `load` handler after the
 * `barns` source and rink layers exist. Every step is optional: failures leave the flat map working.
 */
export function enhanceMap(map, { routeMode = false, getSelectedId = () => null, onRinkClick = () => {}, getRoute = () => [], intro = false } = {}) {
  state.set(map, { signature: '', getSelectedId, flat: false, routeMode });
  wireRinkClicks(map, onRinkClick);
  attempt('globe', () => map.setProjection({ type: 'globe' }));
  attempt('sky', () => map.setSky(SKY));
  attempt('satellite', () => addSatellite(map));
  attempt('terrain', () => addTerrain(map));
  attempt('buildings', () => addBuildings(map));
  attempt('towers', () => { addTowers(map); map.on('idle', () => syncTowers(map)); map.on('zoom', () => syncTowers(map)); });
  if (routeMode) attempt('traveler', () => startTraveler(map, getRoute));
  if (intro) attempt('intro', () => playIntro(map));
  else if (!routeMode) map.jumpTo(HOME);
  else map.jumpTo({ pitch: 42, bearing: -8 });
}

export function isFlat(map) { return state.get(map)?.flat ?? false; }

/** Toggle the satellite imagery + terrain relief; off shows the clean street map. */
export function setSatellite(map, on) {
  LAYERS_REAL.forEach(id => { if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none'); });
}

/** Switch between the 3D globe view and a classic flat top-down map. */
export function setFlat(map, flat) {
  const st = state.get(map);
  if (!st) return;
  state.set(map, { ...st, flat, signature: '' });
  attempt('projection', () => map.setProjection({ type: flat ? 'mercator' : 'globe' }));
  attempt('terrain', () => map.setTerrain(flat || !map.getSource('terrain-dem') ? null : { source: 'terrain-dem', exaggeration: TERRAIN_EXAGGERATION }));
  LAYERS_3D.forEach(id => { if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', flat ? 'none' : 'visible'); });
  map.easeTo({ pitch: flat ? 0 : HOME.pitch, bearing: flat ? 0 : HOME.bearing, duration: 900 });
  syncTowers(map);
}

export function resetView(map) {
  const flat = isFlat(map);
  map.flyTo({ center: HOME.center, zoom: flat ? 3.5 : HOME.zoom, pitch: flat ? 0 : HOME.pitch, bearing: flat ? 0 : HOME.bearing, duration: 1600 });
}

/** Swooping camera move onto a rink. Stays at city scale because starter coordinates are approximate. */
export function flyToRink(map, rink) {
  const flat = isFlat(map);
  const bearing = flat ? 0 : ((rink.lon * 7 + rink.lat * 13) % 50) - 25; // stable, varied angle per rink
  map.flyTo({ center: [rink.lon, rink.lat], zoom: Math.max(map.getZoom(), DETAIL.minZoom), pitch: flat ? 0 : DETAIL.pitch, bearing, offset: DETAIL.offset, duration: prefersReducedMotion() ? 0 : DETAIL.duration, essential: true });
}
