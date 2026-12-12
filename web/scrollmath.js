/* BarnAtlas • pure scroll maths shared by the scroll engine and its tests. No DOM access. */

export const clamp01 = value => Math.min(1, Math.max(0, value));

/**
 * Progress (0..1) through a tall "stage" whose inner panel sticks at `stickyTop`.
 * `top` is the stage's viewport top, `height` its full height, `panelHeight` the sticky panel's height.
 */
export function stageProgress(top, height, panelHeight, stickyTop = 0) {
  const travel = height - panelHeight;
  if (!(travel > 0)) return 0;
  return clamp01((stickyTop - top) / travel);
}

/**
 * How far an element still has to travel before it has "arrived": 1 while its top edge is at or below
 * the bottom of the viewport, 0 once the top edge has risen to `settle` (a fraction of the viewport height).
 */
export function enterAmount(top, viewportHeight, settle = 0.72) {
  const span = viewportHeight * (1 - settle);
  if (!(span > 0)) return 0;
  return clamp01((top - viewportHeight * settle) / span);
}

/** Signed distance (-1..1) of chapter `index` from the reader's position on a stage with `count` chapters. */
export function chapterOffset(progress, index, count) {
  if (count <= 1) return 0;
  return Math.max(-1, Math.min(1, clamp01(progress) * (count - 1) - index));
}

/** Index of the chapter closest to the reader. */
export function activeChapter(progress, count) {
  return count <= 1 ? 0 : Math.round(clamp01(progress) * (count - 1));
}

const smoothstep = t => t * t * (3 - 2 * t);

/** Blend evenly spaced keyframes (objects with the same numeric keys) at `progress` 0..1; returns a new object. */
export function blendKeyframes(frames, progress) {
  if (!frames.length) return {};
  if (frames.length === 1) return { ...frames[0] };
  const position = clamp01(progress) * (frames.length - 1);
  const index = Math.min(frames.length - 2, Math.floor(position));
  const t = smoothstep(position - index);
  const from = frames[index], to = frames[index + 1];
  return Object.fromEntries(Object.keys(from).map(key => [key, from[key] + (to[key] - from[key]) * t]));
}

/** Rinks grouped by state, busiest first: `[{ state, count, city }]` where `city` is the state's busiest city. */
export function topStates(rinks, limit = 12) {
  const byState = new Map();
  for (const rink of rinks) {
    if (!rink?.state) continue;
    const entry = byState.get(rink.state) ?? { count: 0, cities: new Map() };
    const cities = new Map(entry.cities);
    if (rink.city) cities.set(rink.city, (cities.get(rink.city) ?? 0) + 1);
    byState.set(rink.state, { count: entry.count + 1, cities });
  }
  return [...byState.entries()]
    .map(([state, { count, cities }]) => ({ state, count, city: [...cities.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? '' }))
    .sort((a, b) => b.count - a.count || a.state.localeCompare(b.state))
    .slice(0, limit);
}
