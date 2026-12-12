/* BarnAtlas • count-up numbers when they scroll into view (entrances live in scroll3d.js). */
const COUNT_SELECTOR = '[data-count]';
const COUNT_DURATION_MS = 1300;

const prefersReducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
const easeOutCubic = x => 1 - (1 - x) ** 3;

function countUp(el) {
  const target = Number(el.dataset.count);
  if (!Number.isFinite(target) || target <= 0) return;
  const start = performance.now();
  const tick = now => {
    const progress = Math.min(1, (now - start) / COUNT_DURATION_MS);
    el.textContent = Math.round(target * easeOutCubic(progress)).toLocaleString();
    if (progress < 1 && el.isConnected) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/** Start observing `root`; returns nothing. Safe to call once at startup. */
export function initReveal(root) {
  if (!root || prefersReducedMotion() || !('IntersectionObserver' in window)) return;
  const observer = new IntersectionObserver(entries => {
    entries.filter(entry => entry.isIntersecting).forEach(entry => {
      const el = entry.target;
      observer.unobserve(el);
      countUp(el);
    });
  }, { rootMargin: '0px 0px -6% 0px' });
  const scan = () => {
    root.querySelectorAll(COUNT_SELECTOR).forEach(el => {
      if (el.dataset.counting) return;
      el.dataset.counting = '1'; observer.observe(el);
    });
  };
  new MutationObserver(scan).observe(root, { childList: true });
  scan();
}
