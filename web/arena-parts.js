/* BarnAtlas • static pieces of the procedural 3D arena. An illustration, not a model of any real venue. */
import { roundedRectPoint } from './geo3d.js';

export const RINK = Object.freeze({ halfL: 30, halfW: 13, corner: 8.5, boardHeight: 1.07, glassHeight: 1.7 });
export const LINE = Object.freeze({ goalX: 26.65, blueX: 7.62, circleR: 4.57, zoneDotX: 20.6, neutralDotX: 6.1, dotZ: 6.7, creaseR: 1.83 });
const TEX = Object.freeze({ width: 2048, height: 888 });
const STANDS = Object.freeze({ tiers: 7, gap: 1.6, depth: 1.7, firstHeight: 1.4, rise: 1.0 });
const FAN_COLORS = [0x1f78d8, 0x58b7fa, 0xe8f6ff, 0x0d3674, 0xf2f6fb, 0xfa8a62, 0x9bd8ff, 0x274b7a, 0xffd34d];
const AD_SLOGANS = [['BARNATLAS', '#0b4ea8', '#ffffff'], ['EVERY RINK', '#ffffff', '#0b3a7a'], ['ROAD TRIP', '#ff7a4d', '#ffffff'], ['STAMP IT', '#ffd34d', '#0a2a57'], ['HOCKEY WORLD', '#0a2a57', '#7fd4ff']];
const HDR_WHITE = [3.2, 3.3, 3.8]; // values above 1 are picked up by the bloom pass
const LAMP_SPACING = 6;
const RIG_HEIGHT = 21;

export function hdrMaterial(THREE, [r, g, b]) {
  const material = new THREE.MeshBasicMaterial();
  material.color.setRGB(r, g, b);
  return material;
}

function roundedRectShape(THREE, halfW, halfH, r, Kind = THREE.Shape) {
  const s = new Kind();
  s.moveTo(-halfW + r, -halfH);
  s.lineTo(halfW - r, -halfH);
  s.absarc(halfW - r, -halfH + r, r, -Math.PI / 2, 0, false);
  s.lineTo(halfW, halfH - r);
  s.absarc(halfW - r, halfH - r, r, 0, Math.PI / 2, false);
  s.lineTo(-halfW + r, halfH);
  s.absarc(-halfW + r, halfH - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(-halfW, -halfH + r);
  s.absarc(-halfW + r, -halfH + r, r, Math.PI, Math.PI * 1.5, false);
  return s;
}

/** Flat-lying extruded ring that follows the rink outline, `inner`..`outer` metres outside the ice. */
function ringMesh(THREE, inner, outer, height, material) {
  const { halfL, halfW, corner } = RINK;
  const shape = roundedRectShape(THREE, halfL + outer, halfW + outer, corner + outer);
  shape.holes.push(roundedRectShape(THREE, halfL + inner, halfW + inner, corner + inner, THREE.Path));
  const mesh = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false, curveSegments: 20 }), material);
  mesh.rotation.x = -Math.PI / 2;
  return mesh;
}

function drawSkateMarks(ctx) {
  ctx.globalAlpha = 0.16; ctx.strokeStyle = '#8fc3e6'; ctx.lineWidth = 1;
  for (let i = 0; i < 320; i++) {
    const x = Math.random() * TEX.width, y = Math.random() * TEX.height, a = Math.random() * Math.PI;
    ctx.beginPath(); ctx.arc(x, y, 30 + Math.random() * 160, a, a + 0.5 + Math.random()); ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

function drawIceMarkings(ctx) {
  const sx = TEX.width / (RINK.halfL * 2), sy = TEX.height / (RINK.halfW * 2);
  const X = m => (m + RINK.halfL) * sx, Y = m => (m + RINK.halfW) * sy;
  const vLine = (x, color, w) => { ctx.strokeStyle = color; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(X(x), 0); ctx.lineTo(X(x), TEX.height); ctx.stroke(); };
  const circle = (x, z, r, color, w) => { ctx.strokeStyle = color; ctx.lineWidth = w; ctx.beginPath(); ctx.arc(X(x), Y(z), r * sx, 0, Math.PI * 2); ctx.stroke(); };
  const dot = (x, z, color) => { ctx.fillStyle = color; ctx.beginPath(); ctx.arc(X(x), Y(z), 0.32 * sx, 0, Math.PI * 2); ctx.fill(); };
  const red = '#d92f52', blue = '#1763c9';

  const base = ctx.createRadialGradient(X(0), Y(0), 40, X(0), Y(0), TEX.width * 0.6);
  base.addColorStop(0, '#f4fbff'); base.addColorStop(1, '#cfe6f6');
  ctx.fillStyle = base; ctx.fillRect(0, 0, TEX.width, TEX.height);
  drawSkateMarks(ctx);
  ctx.fillStyle = '#1763c9'; ctx.globalAlpha = 0.9; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = '700 150px "Space Grotesk", sans-serif'; ctx.fillText('BA', X(0), Y(0) + 6); ctx.globalAlpha = 1;
  for (const side of [-1, 1]) {
    ctx.fillStyle = '#8fcbff';
    ctx.beginPath(); ctx.arc(X(side * LINE.goalX), Y(0), LINE.creaseR * sx, side > 0 ? Math.PI / 2 : -Math.PI / 2, side > 0 ? Math.PI * 1.5 : Math.PI / 2); ctx.fill();
    vLine(side * LINE.goalX, red, 5); vLine(side * LINE.blueX, blue, 22);
    for (const z of [-LINE.dotZ, LINE.dotZ]) {
      circle(side * LINE.zoneDotX, z, LINE.circleR, red, 5); dot(side * LINE.zoneDotX, z, red); dot(side * LINE.neutralDotX, z, red);
    }
  }
  vLine(0, red, 22); circle(0, 0, LINE.circleR, blue, 6);
}

/** Glossy ice: a translucent painted sheet over a live mirror, so lights and players reflect in it. */
function buildIce(THREE, Reflector) {
  const group = new THREE.Group();
  const canvas = document.createElement('canvas');
  canvas.width = TEX.width; canvas.height = TEX.height;
  drawIceMarkings(canvas.getContext('2d'));
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
  const shape = roundedRectShape(THREE, RINK.halfL, RINK.halfW, RINK.corner);
  const geometry = new THREE.ShapeGeometry(shape, 24);
  const uv = geometry.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) + RINK.halfL) / (RINK.halfL * 2), (uv.getY(i) + RINK.halfW) / (RINK.halfW * 2));
  const sheet = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ map, roughness: 0.12, metalness: 0.05, transparent: Boolean(Reflector), opacity: Reflector ? 0.74 : 1 }));
  sheet.rotation.x = -Math.PI / 2; sheet.position.y = 0.012; sheet.receiveShadow = true;
  group.add(sheet);
  if (Reflector) {
    const mirror = new Reflector(new THREE.ShapeGeometry(shape, 24), { textureWidth: 1024, textureHeight: 512, color: 0x9fb4c8, clipBias: 0.003 });
    mirror.rotation.x = -Math.PI / 2;
    group.add(mirror);
  }
  return group;
}

function adTexture(THREE, [text, background, color]) {
  const canvas = document.createElement('canvas'); canvas.width = 384; canvas.height = 96;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = background; ctx.fillRect(0, 0, 384, 96);
  ctx.fillStyle = color; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = '700 46px "Space Grotesk", sans-serif'; ctx.fillText(text, 192, 52);
  const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function buildBoardAds(THREE) {
  const group = new THREE.Group();
  const materials = AD_SLOGANS.map(slogan => new THREE.MeshStandardMaterial({ map: adTexture(THREE, slogan), roughness: 0.55 }));
  const panel = new THREE.PlaneGeometry(3.3, 0.78);
  const place = (x, z, rotationY, index) => {
    const ad = new THREE.Mesh(panel, materials[index % materials.length]);
    ad.position.set(x, 0.62, z); ad.rotation.y = rotationY; group.add(ad);
  };
  for (let i = 0, x = -19.25; x <= 19.3; x += 3.5, i++) {
    place(x, -RINK.halfW + 0.02, 0, i); place(x, RINK.halfW - 0.02, Math.PI, i + 2);
  }
  for (const [i, z] of [[0, -1.75], [1, 1.75]]) {
    place(-RINK.halfL + 0.02, z, Math.PI / 2, i + 1); place(RINK.halfL - 0.02, z, -Math.PI / 2, i + 3);
  }
  return group;
}

function buildBoards(THREE) {
  const group = new THREE.Group();
  const white = new THREE.MeshStandardMaterial({ color: 0xf7fbff, roughness: 0.45 });
  const cap = new THREE.MeshStandardMaterial({ color: 0x1f78d8, roughness: 0.35 });
  const kick = new THREE.MeshStandardMaterial({ color: 0xffd34d, roughness: 0.6 });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0xcfeeff, transparent: true, opacity: 0.13, roughness: 0.02, metalness: 0.1, envMapIntensity: 1.6, side: THREE.DoubleSide, depthWrite: false });
  const capRing = ringMesh(THREE, -0.04, 0.36, 0.09, cap); capRing.position.y = RINK.boardHeight;
  const glassRing = ringMesh(THREE, 0.12, 0.18, RINK.glassHeight, glass); glassRing.position.y = RINK.boardHeight + 0.09;
  group.add(ringMesh(THREE, 0, 0.32, RINK.boardHeight, white), ringMesh(THREE, -0.02, 0.05, 0.2, kick), capRing, glassRing, buildBoardAds(THREE));
  return group;
}

const tierOffset = i => STANDS.gap + i * STANDS.depth;
const tierHeight = i => STANDS.firstHeight + i * STANDS.rise;

function buildStands(THREE) {
  const group = new THREE.Group();
  for (let i = 0; i < STANDS.tiers; i++) {
    const shade = new THREE.Color(0x1a4688).lerp(new THREE.Color(0x0b254f), i / STANDS.tiers);
    group.add(ringMesh(THREE, tierOffset(i), tierOffset(i) + STANDS.depth, tierHeight(i), new THREE.MeshStandardMaterial({ color: shade, roughness: 0.9 })));
  }
  const rimOffset = tierOffset(STANDS.tiers), rimTop = tierHeight(STANDS.tiers) + 1.8;
  const rim = ringMesh(THREE, rimOffset, rimOffset + 1.2, rimTop, new THREE.MeshStandardMaterial({ color: 0x12366d, roughness: 0.8 }));
  const ribbon = ringMesh(THREE, rimOffset - 0.06, rimOffset + 0.02, 0.5, hdrMaterial(THREE, [0.5, 1.9, 3.4])); // LED ribbon board
  ribbon.position.y = rimTop - 1.1;
  group.add(rim, ribbon);
  return group;
}

function buildCrowd(THREE) {
  const seats = [];
  for (let i = 0; i < STANDS.tiers; i++) {
    const off = tierOffset(i) + STANDS.depth / 2, count = 160 + i * 24;
    for (let k = 0; k < count; k++) {
      if (Math.random() < 0.12) continue; // empty seats
      const p = roundedRectPoint(k / count, RINK.halfL + off, RINK.halfW + off, RINK.corner + off);
      seats.push({ x: p.x, y: tierHeight(i) + 0.34, z: p.y, phase: Math.random() * Math.PI * 2 });
    }
  }
  const mesh = new THREE.InstancedMesh(new THREE.CapsuleGeometry(0.22, 0.34, 2, 6), new THREE.MeshStandardMaterial({ roughness: 0.85 }), seats.length);
  const dummy = new THREE.Object3D(), color = new THREE.Color();
  seats.forEach((seat, i) => {
    dummy.position.set(seat.x, seat.y, seat.z); dummy.updateMatrix(); mesh.setMatrixAt(i, dummy.matrix);
    mesh.setColorAt(i, color.setHex(FAN_COLORS[Math.floor(Math.random() * FAN_COLORS.length)]));
  });
  const update = (t, cheer) => { // a wave rolls around the bowl; everyone jumps after a goal
    seats.forEach((seat, i) => {
      const wave = Math.max(0, Math.sin(Math.atan2(seat.z, seat.x) * 2 - t * 1.4)) ** 6;
      const jump = cheer * Math.abs(Math.sin(t * 9 + seat.phase)) * 0.55;
      dummy.position.set(seat.x, seat.y + wave * 0.4 + jump, seat.z); dummy.updateMatrix(); mesh.setMatrixAt(i, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
  };
  return { mesh, seats, update };
}

function buildGoal(THREE, side) {
  const group = new THREE.Group();
  const red = new THREE.MeshStandardMaterial({ color: 0xe23b5c, roughness: 0.3, metalness: 0.5 });
  const post = new THREE.CylinderGeometry(0.06, 0.06, 1.22, 10);
  for (const z of [-0.915, 0.915]) { const p = new THREE.Mesh(post, red); p.position.set(0, 0.61, z); p.castShadow = true; group.add(p); }
  const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.83, 10), red);
  bar.rotation.x = Math.PI / 2; bar.position.y = 1.22;
  const net = new THREE.Mesh(new THREE.BoxGeometry(1.0, 1.18, 1.8, 7, 7, 10), new THREE.MeshBasicMaterial({ color: 0xffffff, wireframe: true, transparent: true, opacity: 0.45 }));
  net.position.set(side * 0.52, 0.6, 0);
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.28, 12, 10), new THREE.MeshBasicMaterial({ color: 0x5a0d1c }));
  lamp.position.set(side * 3.1, RINK.boardHeight + RINK.glassHeight + 0.5, 0);
  group.add(bar, net, lamp);
  group.position.x = side * LINE.goalX;
  const setLit = lit => { if (lit) lamp.material.color.setRGB(6, 0.5, 0.7); else lamp.material.color.setHex(0x5a0d1c); };
  return { group, setLit };
}

function buildLightRig(THREE) {
  const group = new THREE.Group();
  const steel = new THREE.MeshStandardMaterial({ color: 0x1b2c47, roughness: 0.5, metalness: 0.7 });
  const lampMaterial = hdrMaterial(THREE, HDR_WHITE);
  for (const z of [-8.5, 8.5]) {
    const beam = new THREE.Mesh(new THREE.BoxGeometry(56, 0.5, 0.7), steel); beam.position.set(0, RIG_HEIGHT, z); group.add(beam);
    for (let x = -24; x <= 24; x += LAMP_SPACING) {
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.2, 1.0), lampMaterial); lamp.position.set(x, RIG_HEIGHT - 0.4, z); group.add(lamp);
    }
  }
  return group;
}

function buildLights(THREE) {
  const group = new THREE.Group();
  group.add(new THREE.HemisphereLight(0xe4f4ff, 0x1a3c70, 1.15));
  const coneMaterial = new THREE.MeshBasicMaterial({ color: 0x9fdcff, transparent: true, opacity: 0.045, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  const up = new THREE.Vector3(0, 1, 0);
  const rigs = [[-22, RIG_HEIGHT, -8.5, -13, -3], [22, RIG_HEIGHT, -8.5, 13, -3], [-22, RIG_HEIGHT, 8.5, -13, 3], [22, RIG_HEIGHT, 8.5, 13, 3]];
  rigs.forEach(([x, y, z, tx, tz], i) => {
    const spot = new THREE.SpotLight(i % 2 ? 0xffffff : 0xd4ecff, 1.05, 0, 0.72, 0.7, 0);
    spot.position.set(x, y, z); spot.target.position.set(tx, 0, tz);
    if (i === 0) { spot.castShadow = true; spot.shadow.mapSize.set(2048, 2048); spot.shadow.bias = -0.0005; }
    const from = new THREE.Vector3(x, y, z), to = new THREE.Vector3(tx, 0, tz);
    const cone = new THREE.Mesh(new THREE.ConeGeometry(11, from.distanceTo(to), 28, 1, true), coneMaterial);
    cone.position.copy(from).lerp(to, 0.5);
    cone.quaternion.setFromUnitVectors(up, from.clone().sub(to).normalize());
    group.add(spot, spot.target, cone);
  });
  return group;
}

function floorTexture(THREE) {
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const glow = ctx.createRadialGradient(128, 128, 20, 128, 128, 128);
  glow.addColorStop(0, 'rgba(60,140,235,0.5)'); glow.addColorStop(0.6, 'rgba(16,62,140,0.28)'); glow.addColorStop(1, 'rgba(7,25,47,0)');
  ctx.fillStyle = glow; ctx.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(canvas);
}

/**
 * Everything that does not move on its own: ice, boards, stands, crowd, goals, lighting.
 * `addons.Reflector` is optional; without it the ice is simply glossy.
 */
export function buildStructure(THREE, addons = {}) {
  const group = new THREE.Group();
  const floor = new THREE.Mesh(new THREE.CircleGeometry(70, 64), new THREE.MeshBasicMaterial({ map: floorTexture(THREE), transparent: true, depthWrite: false }));
  floor.rotation.x = -Math.PI / 2; floor.position.y = -0.05;
  const crowd = buildCrowd(THREE);
  const goals = { [-1]: buildGoal(THREE, -1), 1: buildGoal(THREE, 1) };
  group.add(floor, buildIce(THREE, addons.Reflector), buildBoards(THREE), buildStands(THREE), crowd.mesh, goals[-1].group, goals[1].group, buildLightRig(THREE), buildLights(THREE));
  return { group, seats: crowd.seats, updateCrowd: crowd.update, setGoalLight: (side, lit) => goals[side].setLit(lit) };
}
