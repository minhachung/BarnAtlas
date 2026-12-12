/* BarnAtlas • scroll engine. Turns the scroll position into CSS variables so CSS can draw depth:
   --scroll        on <html>: page scroll in px (drives the fixed ice-floor and bokeh parallax)
   --enter         on each entering block: 1 below the fold, 0 once it has arrived
   --c / --ca      on each stage chapter: signed / absolute distance from the reader
   --k / --ka      on each coverflow card: signed / absolute distance from the screen centre
   Stages also report their progress through `onStage(progress, stageElement)`. */
import { stageProgress, enterAmount, chapterOffset, activeChapter, clamp01 } from './scrollmath.js';

const ENTER_SELECTOR = '.section-heading, .finder-bar, .filter-scroll, .explore-layout, .scoreboard-strip, .passport-overview, .community-actions, .community-list, .profile-layout, .coverage-note';
const STAGE_SELECTOR = '[data-stage]';
const RAIL_SELECTOR = '[data-rail]';
const ACTIVE_CHAPTER_REACH = 0.5; // a chapter is clickable while it is closer than this to the reader

const prefersReducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
const setVar = (el, name, value) => el.style.setProperty(name, value.toFixed(4));

function collect(root) {
  return {
    entering: [...root.querySelectorAll(ENTER_SELECTOR)],
    stages: [...root.querySelectorAll(STAGE_SELECTOR)].map(stage => ({
      stage,
      panel: stage.querySelector('[data-stage-panel]'),
      chapters: [...stage.querySelectorAll('[data-chapter]')],
      track: stage.querySelector('[data-track]'),
      cards: [...stage.querySelectorAll('[data-card]')],
      dots: [...stage.querySelectorAll(RAIL_SELECTOR)],
    })),
  };
}

function updateChapters({ chapters, dots }, progress) {
  chapters.forEach((chapter, index) => {
    const offset = chapterOffset(progress, index, chapters.length);
    setVar(chapter, '--c', offset); setVar(chapter, '--ca', Math.abs(offset));
    chapter.classList.toggle('on', Math.abs(offset) < ACTIVE_CHAPTER_REACH);
  });
  const active = activeChapter(progress, chapters.length);
  dots.forEach((dot, index) => dot.classList.toggle('on', index === active));
}

function updateTrack({ panel, track, cards }, progress) {
  if (!track) return;
  const overflow = Math.max(0, track.scrollWidth - panel.clientWidth);
  track.style.transform = `translate3d(${(-progress * overflow).toFixed(1)}px,0,0)`;
  const centre = window.innerWidth / 2;
  cards.forEach(card => {
    const rect = card.getBoundingClientRect();
    const offset = Math.max(-1, Math.min(1, (rect.left + rect.width / 2 - centre) / centre));
    setVar(card, '--k', offset); setVar(card, '--ka', Math.abs(offset));
  });
}

function updateStage(entry, onStage) {
  const { stage, panel } = entry;
  if (!panel) return;
  const rect = stage.getBoundingClientRect();
  const stickyTop = parseFloat(getComputedStyle(panel).top) || 0;
  const progress = stageProgress(rect.top, rect.height, panel.offsetHeight, stickyTop);
  setVar(stage, '--p', progress);
  updateChapters(entry, progress);
  updateTrack(entry, progress);
  onStage?.(progress, stage);
}

/** Scroll the page so that `stage` shows the chapter at `index`. */
export function scrollToChapter(stage, index) {
  const panel = stage?.querySelector('[data-stage-panel]');
  const count = stage?.querySelectorAll('[data-chapter]').length ?? 0;
  if (!panel || count < 2) return;
  const stickyTop = parseFloat(getComputedStyle(panel).top) || 0;
  const start = stage.getBoundingClientRect().top + window.scrollY - stickyTop;
  const travel = stage.offsetHeight - panel.offsetHeight;
  window.scrollTo({ top: start + travel * clamp01(index / (count - 1)), behavior: 'smooth' });
}

/** Start the engine on `root` (re-scanned whenever its children change). Call once at startup. */
export function initScroll(root, { onStage } = {}) {
  if (!root || prefersReducedMotion()) return;
  document.documentElement.classList.add('scrolly');
  let targets = collect(root), queued = false;
  const update = () => {
    queued = false;
    const viewportHeight = window.innerHeight;
    document.documentElement.style.setProperty('--scroll', window.scrollY.toFixed(1));
    targets.entering.forEach(el => setVar(el, '--enter', enterAmount(el.getBoundingClientRect().top, viewportHeight)));
    targets.stages.forEach(entry => updateStage(entry, onStage));
  };
  const request = () => { if (!queued) { queued = true; requestAnimationFrame(update); } };
  new MutationObserver(() => { targets = collect(root); update(); }).observe(root, { childList: true });
  window.addEventListener('scroll', request, { passive: true });
  window.addEventListener('resize', request);
  update();
}
