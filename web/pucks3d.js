/* BarnAtlas • passport "puck wall": every stamped barn becomes a 3D souvenir puck you can hover and open. */
import { getLibrary } from './arena3d.js';

const GRID = Object.freeze({ columns: 6, rows: 2, spacingX: 2.35, spacingY: 2.5 });
const PUCK = Object.freeze({ radius: 0.98, depth: 0.36 });
const FACE_PX = 256;
const CAMERA = Object.freeze({ fov: 30, distance: 13.5 });
const PARALLAX = Object.freeze({ yaw: 0.34, pitch: 0.16 });
const HOVER_SCALE = 1.2;
const SPIN_SECONDS = 0.9;
const MAX_PIXEL_RATIO = 2;
const CAPACITY = GRID.columns * GRID.rows;

const prefersReducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

function faceTexture(THREE, visit) {
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = FACE_PX;
  const ctx = canvas.getContext('2d'), c = FACE_PX / 2;
  ctx.fillStyle = visit ? '#0b1626' : '#0d2748'; ctx.fillRect(0, 0, FACE_PX, FACE_PX);
  ctx.strokeStyle = visit ? '#58b7fa' : '#2b5a94'; ctx.lineWidth = 7; ctx.beginPath(); ctx.arc(c, c, c - 16, 0, Math.PI * 2); ctx.stroke();
  ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(c, c, c - 30, 0, Math.PI * 2); ctx.stroke();
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  if (!visit) {
    ctx.fillStyle = '#3f74b3'; ctx.font = '700 120px "Space Grotesk", sans-serif'; ctx.fillText('?', c, c + 6);
  } else {
    ctx.fillStyle = '#ffffff'; ctx.font = '700 104px "Space Grotesk", sans-serif'; ctx.fillText(String(visit.state || '—').slice(0, 2).toUpperCase(), c, c - 4);
    ctx.fillStyle = '#8fd6ff'; ctx.font = '700 24px "DM Sans", sans-serif'; ctx.fillText(String(visit.date || '').slice(0, 4), c, c + 62);
    ctx.font = '700 15px "DM Sans", sans-serif'; ctx.fillText('B A R N A T L A S', c, c - 70);
  }
  const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace; texture.anisotropy = 4;
  return texture;
}

function buildPuck(THREE, visit, index) {
  const rubber = new THREE.MeshStandardMaterial({ color: visit ? 0x0a0f18 : 0x123058, roughness: 0.55, metalness: 0.1, transparent: !visit, opacity: visit ? 1 : 0.45 });
  const face = new THREE.MeshStandardMaterial({ map: faceTexture(THREE, visit), roughness: 0.4, transparent: !visit, opacity: visit ? 1 : 0.5 });
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(PUCK.radius, PUCK.radius, PUCK.depth, 48), [rubber, face, rubber]);
  disc.rotation.x = Math.PI / 2; // face the camera
  const group = new THREE.Group(); group.add(disc);
  const column = index % GRID.columns, row = Math.floor(index / GRID.columns);
  group.position.set((column - (GRID.columns - 1) / 2) * GRID.spacingX, ((GRID.rows - 1) / 2 - row) * GRID.spacingY, 0);
  group.userData = { visit, baseY: group.position.y, phase: index * 0.7, spinStart: -Infinity, scale: 1 };
  return group;
}

function buildShelves(THREE) {
  const group = new THREE.Group();
  const glass = new THREE.MeshStandardMaterial({ color: 0x8fd6ff, transparent: true, opacity: 0.16, roughness: 0.1, metalness: 0.4 });
  const edge = new THREE.MeshBasicMaterial({ color: 0x58b7fa });
  for (let row = 0; row < GRID.rows; row++) {
    const y = ((GRID.rows - 1) / 2 - row) * GRID.spacingY - PUCK.radius - 0.12;
    const width = GRID.columns * GRID.spacingX + 0.6;
    const plank = new THREE.Mesh(new THREE.BoxGeometry(width, 0.08, 1.3), glass); plank.position.y = y;
    const lip = new THREE.Mesh(new THREE.BoxGeometry(width, 0.03, 0.03), edge); lip.position.set(0, y + 0.04, 0.65);
    group.add(plank, lip);
  }
  return group;
}

function startWall({ THREE }, host, { visits, onOpen, onHover }) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO));
  const canvas = renderer.domElement; canvas.className = 'puck-canvas';
  Object.assign(canvas.style, { position: 'absolute', inset: '0', width: '100%', height: '100%' }); // never let the canvas size its own container
  canvas.setAttribute('role', 'img'); canvas.setAttribute('aria-label', `Shelf of souvenir pucks, one for each of your ${visits.length} stamped barns.`);
  host.appendChild(canvas);

  const scene = new THREE.Scene(), wall = new THREE.Group();
  const camera = new THREE.PerspectiveCamera(CAMERA.fov, 1, 0.1, 100); camera.position.z = CAMERA.distance;
  const shown = visits.slice(0, CAPACITY);
  const pucks = Array.from({ length: CAPACITY }, (_, i) => buildPuck(THREE, shown[i] ?? null, i));
  wall.add(buildShelves(THREE), ...pucks);
  const key = new THREE.DirectionalLight(0xffffff, 2.2); key.position.set(4, 6, 9);
  const rim = new THREE.PointLight(0x58b7fa, 60, 40); rim.position.set(-8, -3, 6);
  scene.add(wall, key, rim, new THREE.HemisphereLight(0xdff1ff, 0x0a1e3d, 1.1));

  const still = prefersReducedMotion(), raycaster = new THREE.Raycaster(), pointer = new THREE.Vector2(0, 0);
  let hovered = null, pointerInside = false, frame = 0, running = true, elapsed = 0, lastTime = performance.now();

  const pick = event => {
    const rect = canvas.getBoundingClientRect();
    pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    const hit = raycaster.intersectObjects(pucks, true)[0];
    return hit ? pucks.find(p => p === hit.object.parent) ?? null : null;
  };
  const onMove = event => {
    pointerInside = true;
    const next = pick(event);
    if (next === hovered) return;
    hovered = next;
    if (hovered) hovered.userData.spinStart = elapsed;
    canvas.style.cursor = hovered?.userData.visit ? 'pointer' : '';
    onHover(hovered?.userData.visit ?? null);
  };
  const onLeave = () => { pointerInside = false; hovered = null; canvas.style.cursor = ''; onHover(null); };
  const onClick = event => { const visit = pick(event)?.userData.visit; if (visit) onOpen(visit.rink_id); };
  canvas.addEventListener('pointermove', onMove); canvas.addEventListener('pointerleave', onLeave); canvas.addEventListener('click', onClick);

  const resize = () => {
    const width = host.clientWidth, height = host.clientHeight;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.position.z = CAMERA.distance * Math.max(1, 2.1 / camera.aspect); // keep all columns in view when narrow
    camera.updateProjectionMatrix();
  };
  const animatePuck = (puck, dt) => {
    const data = puck.userData, isHovered = puck === hovered;
    data.scale += ((isHovered ? HOVER_SCALE : 1) - data.scale) * Math.min(1, dt * 10);
    puck.scale.setScalar(data.scale);
    const spin = Math.min(1, (elapsed - data.spinStart) / SPIN_SECONDS);
    puck.rotation.y = (spin < 1 ? (1 - (1 - spin) ** 3) * Math.PI * 2 : 0) + Math.sin(elapsed * 0.8 + data.phase) * 0.16;
    puck.position.y = data.baseY + Math.sin(elapsed * 1.3 + data.phase) * 0.05;
    puck.position.z = (data.scale - 1) * 3;
  };
  const draw = now => {
    if (!running) return;
    frame = requestAnimationFrame(draw);
    const dt = Math.min(0.05, Math.max(0, (now - lastTime) / 1000)); lastTime = now;
    if (document.hidden) return;
    if (!still) {
      elapsed += dt;
      const yaw = pointerInside ? pointer.x * PARALLAX.yaw : Math.sin(elapsed * 0.4) * 0.18;
      const pitch = pointerInside ? -pointer.y * PARALLAX.pitch : 0.04;
      wall.rotation.y += (yaw - wall.rotation.y) * Math.min(1, dt * 4);
      wall.rotation.x += (pitch - wall.rotation.x) * Math.min(1, dt * 4);
      pucks.forEach(puck => animatePuck(puck, dt));
    }
    renderer.render(scene, camera);
  };
  const resizeObserver = new ResizeObserver(resize); resizeObserver.observe(host);
  resize(); frame = requestAnimationFrame(draw); host.classList.add('pucks-live');

  return () => {
    running = false; cancelAnimationFrame(frame); resizeObserver.disconnect();
    canvas.removeEventListener('pointermove', onMove); canvas.removeEventListener('pointerleave', onLeave); canvas.removeEventListener('click', onClick);
    scene.traverse(node => {
      node.geometry?.dispose();
      (Array.isArray(node.material) ? node.material : node.material ? [node.material] : []).forEach(m => { m.map?.dispose(); m.dispose(); });
    });
    renderer.dispose(); renderer.forceContextLoss?.(); canvas.remove(); host.classList.remove('pucks-live');
  };
}

/**
 * Mount the puck wall. `visits` is the list of unique stamped rinks (newest first).
 * `onOpen(rinkId)` fires on click; `onHover(visit | null)` lets the page show a caption.
 */
export function mountPuckWall(host, { visits = [], onOpen = () => {}, onHover = () => {} } = {}) {
  let stop = null, cancelled = false;
  if (!host) return { dispose() {}, setView() {} };
  getLibrary()
    .then(library => { if (!cancelled && host.isConnected) stop = startWall(library, host, { visits, onOpen, onHover }); })
    .catch(error => console.warn('BarnAtlas: 3D puck wall unavailable.', error));
  return { dispose() { cancelled = true; stop?.(); stop = null; }, setView() {} };
}
