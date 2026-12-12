/* BarnAtlas • mounts the live 3D arena into a host element. Falls back silently to the static art. */
import { RINK, buildStructure } from './arena-parts.js';
import { buildActors } from './arena-actors.js';

const ADDON_PATHS = Object.freeze({
  RoomEnvironment: 'three/addons/environments/RoomEnvironment.js',
  EffectComposer: 'three/addons/postprocessing/EffectComposer.js',
  RenderPass: 'three/addons/postprocessing/RenderPass.js',
  UnrealBloomPass: 'three/addons/postprocessing/UnrealBloomPass.js',
  OutputPass: 'three/addons/postprocessing/OutputPass.js',
  Reflector: 'three/addons/objects/Reflector.js',
});
const BACKDROP = 0x07192f;
const VIEWS = Object.freeze({
  broadcast: { radius: 60, polar: 1.0, targetY: 2.5 },
  ice: { radius: 27, polar: 1.46, targetY: 2.4 },
  overhead: { radius: 74, polar: 0.08, targetY: 0 },
});
const START_VIEW = Object.freeze({ radius: 118, polar: 0.35, targetY: 2.5, azimuth: 0.2 });
const POLAR_LIMITS = Object.freeze({ min: 0.05, max: 1.5 });
const CAMERA_FOV = 36;
const CAMERA_EASE_PER_SECOND = 3.2;
const AUTO_ROTATE_SPEED = 0.1; // radians per second
const DRAG_SENSITIVITY = 0.006;
const CLICK_SLOP_PX = 6;
const RESUME_AUTO_ROTATE_MS = 2800;
const MAX_PIXEL_RATIO = 2;
const MAX_FRAME_DELTA = 0.05;
const BLOOM = Object.freeze({ strength: 0.5, radius: 0.75, threshold: 1.0 });

let libraryPromise = null;

async function loadLibrary() {
  const THREE = await import('three');
  const names = Object.keys(ADDON_PATHS);
  const results = await Promise.allSettled(names.map(name => import(ADDON_PATHS[name])));
  const addons = Object.fromEntries(names.flatMap((name, i) => (results[i].status === 'fulfilled' ? [[name, results[i].value[name]]] : [])));
  return { THREE, addons };
}
export const getLibrary = () => (libraryPromise ??= loadLibrary().catch(error => { libraryPromise = null; throw error; }));

const prefersReducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function disposeObject(root) {
  root.traverse(node => {
    node.geometry?.dispose();
    const materials = Array.isArray(node.material) ? node.material : node.material ? [node.material] : [];
    materials.forEach(material => { material.map?.dispose(); material.dispose(); });
  });
}

function createRenderer(THREE, host) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO));
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
  const canvas = renderer.domElement;
  canvas.className = 'arena-canvas';
  Object.assign(canvas.style, { position: 'absolute', inset: '0', width: '100%', height: '100%' }); // never let the canvas size its own container
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'Animated 3D illustration of a hockey arena. Drag to look around, click the ice to pass the puck.');
  host.appendChild(canvas);
  return renderer;
}

function createScene(THREE, addons, renderer) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(BACKDROP);
  scene.fog = new THREE.FogExp2(BACKDROP, 0.0042);
  if (addons.RoomEnvironment) {
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new addons.RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.3;
    pmrem.dispose();
  }
  return scene;
}

/** Bloom pipeline when the post-processing addons loaded; plain rendering otherwise. */
function createPipeline(THREE, addons, renderer, scene, camera) {
  const { EffectComposer, RenderPass, UnrealBloomPass, OutputPass } = addons;
  if (!EffectComposer || !RenderPass || !UnrealBloomPass || !OutputPass) {
    return { render: () => renderer.render(scene, camera), setSize: (w, h) => renderer.setSize(w, h, false) };
  }
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  composer.addPass(new UnrealBloomPass(new THREE.Vector2(256, 256), BLOOM.strength, BLOOM.radius, BLOOM.threshold));
  composer.addPass(new OutputPass());
  return { render: () => composer.render(), setSize: (w, h) => { renderer.setSize(w, h, false); composer.setSize(w, h); } };
}

/** Drag orbits the camera; a click without dragging reports the canvas position to `onClick`. */
function attachPointer(canvas, goal, onClick) {
  let last = null, travelled = 0;
  const down = e => { last = { x: e.clientX, y: e.clientY }; travelled = 0; goal.lastInteraction = performance.now(); canvas.setPointerCapture?.(e.pointerId); canvas.classList.add('dragging'); };
  const move = e => {
    if (!last) return;
    const dx = e.clientX - last.x, dy = e.clientY - last.y;
    travelled += Math.abs(dx) + Math.abs(dy);
    goal.azimuth -= dx * DRAG_SENSITIVITY;
    goal.polar = clamp(goal.polar - dy * DRAG_SENSITIVITY, POLAR_LIMITS.min, POLAR_LIMITS.max);
    last = { x: e.clientX, y: e.clientY }; goal.lastInteraction = performance.now();
  };
  const up = e => {
    if (last && travelled < CLICK_SLOP_PX) onClick(e.clientX, e.clientY);
    last = null; canvas.classList.remove('dragging');
  };
  const cancel = () => { last = null; canvas.classList.remove('dragging'); };
  canvas.addEventListener('pointerdown', down); canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', cancel);
  return () => {
    canvas.removeEventListener('pointerdown', down); canvas.removeEventListener('pointermove', move);
    canvas.removeEventListener('pointerup', up); canvas.removeEventListener('pointercancel', cancel);
  };
}

function placeCamera(camera, view) {
  camera.position.set(view.radius * Math.sin(view.polar) * Math.sin(view.azimuth), view.radius * Math.cos(view.polar) + view.targetY * 0.2, view.radius * Math.sin(view.polar) * Math.cos(view.azimuth));
  camera.lookAt(0, view.targetY, 0);
}

function easeView(view, goal, dt) {
  const k = 1 - Math.exp(-dt * CAMERA_EASE_PER_SECOND);
  return {
    radius: view.radius + (goal.radius - view.radius) * k, polar: view.polar + (goal.polar - view.polar) * k,
    targetY: view.targetY + (goal.targetY - view.targetY) * k, azimuth: view.azimuth + (goal.azimuth - view.azimuth) * Math.min(1, k * 3),
  };
}

function startScene({ THREE, addons }, host, options) {
  const renderer = createRenderer(THREE, host), canvas = renderer.domElement;
  const scene = createScene(THREE, addons, renderer);
  const camera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, 0.5, 600);
  const pipeline = createPipeline(THREE, addons, renderer, scene, camera);
  const structure = buildStructure(THREE, addons), actors = buildActors(THREE, structure, options);
  scene.add(structure.group, actors.group);

  const still = prefersReducedMotion();
  const goal = { ...(VIEWS[options.view] ?? VIEWS.broadcast), azimuth: 0.75, lastInteraction: -Infinity };
  let view = still ? { ...goal } : { ...START_VIEW };
  const raycaster = new THREE.Raycaster(), ice = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit = new THREE.Vector3();
  const onClick = (clientX, clientY) => {
    const rect = canvas.getBoundingClientRect();
    raycaster.setFromCamera(new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1), camera);
    if (!raycaster.ray.intersectPlane(ice, hit)) return;
    if (Math.abs(hit.x) <= RINK.halfL + 1.5 && Math.abs(hit.z) <= RINK.halfW + 1.5) actors.shootAt(hit.x, hit.z);
  };
  const removePointer = attachPointer(canvas, goal, onClick);
  let frame = 0, visible = true, elapsed = 0, lastTime = performance.now(), running = true;

  const resize = () => {
    const width = host.clientWidth, height = host.clientHeight;
    if (!width || !height) return;
    pipeline.setSize(width, height);
    camera.aspect = width / height; camera.updateProjectionMatrix();
  };
  const draw = now => {
    if (!running) return;
    frame = requestAnimationFrame(draw);
    const dt = clamp((now - lastTime) / 1000, 0, MAX_FRAME_DELTA); lastTime = now;
    if (!visible || document.hidden) return;
    if (!still) {
      elapsed += dt;
      if (now - goal.lastInteraction > RESUME_AUTO_ROTATE_MS) goal.azimuth += dt * AUTO_ROTATE_SPEED;
      actors.update(elapsed, dt);
    }
    view = still ? { ...goal } : easeView(view, goal, dt);
    placeCamera(camera, view);
    pipeline.render();
  };

  const resizeObserver = new ResizeObserver(resize); resizeObserver.observe(host);
  const visibilityObserver = new IntersectionObserver(entries => { visible = entries[0]?.isIntersecting ?? true; });
  visibilityObserver.observe(host);
  resize(); actors.update(0, 0);
  frame = requestAnimationFrame(draw);
  host.classList.add('arena-live');

  let poseAzimuth = 0;
  return {
    /** Scroll-driven camera: `pose.azimuth` is an offset added on top of drag and auto-rotation. */
    setPose: pose => {
      Object.assign(goal, { radius: pose.radius, polar: clamp(pose.polar, POLAR_LIMITS.min, POLAR_LIMITS.max), targetY: pose.targetY, azimuth: goal.azimuth + pose.azimuth - poseAzimuth });
      poseAzimuth = pose.azimuth;
    },
    setView: name => { if (VIEWS[name]) Object.assign(goal, VIEWS[name], { lastInteraction: performance.now() }); },
    stop: () => {
      running = false; cancelAnimationFrame(frame);
      resizeObserver.disconnect(); visibilityObserver.disconnect(); removePointer();
      disposeObject(scene); scene.environment?.dispose(); renderer.dispose(); renderer.forceContextLoss?.();
      canvas.remove(); host.classList.remove('arena-live');
    },
  };
}

/**
 * Mount the arena into `host`. Returns `{ dispose, setView }` immediately; the scene appears once three.js loads.
 * If WebGL or the network is unavailable the host is left untouched so the static illustration shows.
 */
export function mountArena(host, options = {}) {
  let live = null, cancelled = false, pendingView = null, pendingPose = null;
  if (!host) return { dispose() {}, setView() {}, setPose() {} };
  getLibrary()
    .then(library => {
      if (cancelled || !host.isConnected) return;
      live = startScene(library, host, options);
      if (pendingView) live.setView(pendingView);
      if (pendingPose) live.setPose(pendingPose);
    })
    .catch(error => console.warn('BarnAtlas: 3D arena unavailable, showing the static illustration instead.', error));
  return {
    dispose() { cancelled = true; live?.stop(); live = null; },
    setView(name) { if (live) live.setView(name); else pendingView = name; },
    setPose(pose) { if (live) live.setPose(pose); else pendingPose = pose; },
  };
}
