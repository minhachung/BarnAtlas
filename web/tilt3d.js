/* BarnAtlas • pointer-driven 3D tilt + glare for cards. One delegated listener, CSS does the drawing. */
const TILT_SELECTOR = '.card3d, .led-tile, .action-slab, .passport-stats, .hero-badge';
const MAX_TILT_DEG = 9;

const prefersReducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
let active = null;

function release(el) {
  el.classList.remove('tilting');
  ['--tilt-x', '--tilt-y', '--glare-x', '--glare-y'].forEach(name => el.style.removeProperty(name));
}

function onPointerMove(event) {
  if (event.pointerType === 'touch') return;
  const el = event.target instanceof Element ? event.target.closest(TILT_SELECTOR) : null;
  if (active && active !== el) { release(active); active = null; }
  if (!el) return;
  const rect = el.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const px = (event.clientX - rect.left) / rect.width, py = (event.clientY - rect.top) / rect.height;
  el.classList.add('tilting');
  el.style.setProperty('--tilt-x', `${((0.5 - py) * 2 * MAX_TILT_DEG).toFixed(2)}deg`);
  el.style.setProperty('--tilt-y', `${((px - 0.5) * 2 * MAX_TILT_DEG).toFixed(2)}deg`);
  el.style.setProperty('--glare-x', `${(px * 100).toFixed(1)}%`);
  el.style.setProperty('--glare-y', `${(py * 100).toFixed(1)}%`);
  active = el;
}

export function initTilt() {
  if (prefersReducedMotion()) return;
  document.addEventListener('pointermove', onPointerMove, { passive: true });
  document.addEventListener('pointerleave', () => { if (active) { release(active); active = null; } });
}
