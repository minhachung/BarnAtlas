import test from 'node:test';
import assert from 'node:assert/strict';
import { clamp01, stageProgress, enterAmount, chapterOffset, activeChapter, blendKeyframes, topStates } from '../web/scrollmath.js';

test('clamp01 keeps values inside 0..1', () => {
  assert.equal(clamp01(-2), 0);
  assert.equal(clamp01(0.4), 0.4);
  assert.equal(clamp01(9), 1);
});

test('stageProgress is 0 before the panel sticks and 1 when the stage ends', () => {
  assert.equal(stageProgress(300, 3000, 800, 80), 0);
  assert.equal(stageProgress(80, 3000, 800, 80), 0);
  assert.equal(stageProgress(80 - 1100, 3000, 800, 80), 0.5);
  assert.equal(stageProgress(-5000, 3000, 800, 80), 1);
});

test('stageProgress returns 0 when the stage is no taller than its panel', () => {
  assert.equal(stageProgress(-100, 800, 800), 0);
});

test('enterAmount goes from 1 at the viewport bottom to 0 at the settle line', () => {
  assert.equal(enterAmount(1200, 1000), 1);
  assert.equal(enterAmount(1000, 1000), 1);
  assert.ok(Math.abs(enterAmount(860, 1000) - 0.5) < 1e-9);
  assert.equal(enterAmount(720, 1000), 0);
  assert.equal(enterAmount(-50, 1000), 0);
});

test('chapterOffset is 0 for the chapter being read and signed for its neighbours', () => {
  assert.equal(chapterOffset(0, 0, 3), 0);
  assert.equal(chapterOffset(0.5, 1, 3), 0);
  assert.equal(chapterOffset(0.5, 0, 3), 1);
  assert.equal(chapterOffset(0.5, 2, 3), -1);
  assert.equal(chapterOffset(0.25, 0, 3), 0.5);
  assert.equal(chapterOffset(0.7, 0, 1), 0);
});

test('activeChapter picks the nearest chapter', () => {
  assert.equal(activeChapter(0, 3), 0);
  assert.equal(activeChapter(0.3, 3), 1);
  assert.equal(activeChapter(0.8, 3), 2);
  assert.equal(activeChapter(0.8, 1), 0);
});

test('blendKeyframes hits each keyframe exactly and blends between them', () => {
  const frames = [{ radius: 60, polar: 1 }, { radius: 20, polar: 1.4 }, { radius: 80, polar: 0 }];
  assert.deepEqual(blendKeyframes(frames, 0), frames[0]);
  assert.deepEqual(blendKeyframes(frames, 0.5), frames[1]);
  assert.deepEqual(blendKeyframes(frames, 1), frames[2]);
  const mid = blendKeyframes(frames, 0.25);
  assert.equal(mid.radius, 40);
  assert.ok(mid.polar > 1 && mid.polar < 1.4);
});

test('blendKeyframes does not mutate its input and copes with short lists', () => {
  const frames = [{ radius: 5 }];
  const out = blendKeyframes(frames, 0.7);
  assert.deepEqual(out, { radius: 5 });
  assert.notEqual(out, frames[0]);
  assert.deepEqual(blendKeyframes([], 0.3), {});
});

test('topStates ranks states by rink count and names the busiest city', () => {
  const rinks = [
    { state: 'MN', city: 'Duluth' }, { state: 'MN', city: 'Edina' }, { state: 'MN', city: 'Edina' },
    { state: 'MA', city: 'Boston' }, { state: 'MA', city: 'Boston' },
    { state: 'TX', city: 'Frisco' }, { state: '', city: 'Nowhere' }, null,
  ];
  assert.deepEqual(topStates(rinks, 2), [
    { state: 'MN', count: 3, city: 'Edina' },
    { state: 'MA', count: 2, city: 'Boston' },
  ]);
  assert.equal(topStates(rinks).length, 3);
  assert.deepEqual(topStates([]), []);
});
