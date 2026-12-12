/* BarnAtlas • moving parts of the 3D arena: skaters, goalies, puck, scoreboard, camera flashes, ice mist. */
import { RINK, LINE, hdrMaterial } from './arena-parts.js';

const TEAMS = Object.freeze([{ name: 'BLUE', jersey: 0x1769cf, trim: 0xffffff }, { name: 'ORANGE', jersey: 0xff7a4d, trim: 0x0a2a57 }]);
const SKATERS_PER_TEAM = 5;
const PASS_SECONDS = 1.9;
const PASS_FLIGHT_SECONDS = 0.55;
const SHOT_SPEED = 42; // metres per second
const SHOT_HOLD_SECONDS = 1.3;
const GOAL_MOUTH_HALF_WIDTH = 1.1;
const CELEBRATION_SECONDS = 4.5;
const FLASH_COUNT = 36;
const MIST_COUNT = 380;
const BOARD = Object.freeze({ width: 512, height: 288 });

function limb(THREE, w, h, d, material, y) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  mesh.position.y = y; mesh.castShadow = true;
  return mesh;
}

/** A small articulated hockey player. Forward is +Z; legs pivot at the hips for the skating stride. */
function buildSkater(THREE, team, isGoalie = false) {
  const group = new THREE.Group();
  const jersey = new THREE.MeshStandardMaterial({ color: team.jersey, roughness: 0.65 });
  const trim = new THREE.MeshStandardMaterial({ color: team.trim, roughness: 0.6 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x131c2c, roughness: 0.5 });
  const pad = new THREE.MeshStandardMaterial({ color: 0xf1f6fb, roughness: 0.6 });
  const width = isGoalie ? 0.8 : 0.56;

  const torso = limb(THREE, width, 0.72, 0.36, jersey, 1.32); torso.rotation.x = isGoalie ? 0.12 : 0.38;
  const stripe = limb(THREE, width + 0.02, 0.1, 0.37, trim, 1.12); stripe.rotation.x = torso.rotation.x;
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.21, 14, 12), new THREE.MeshStandardMaterial({ color: team.jersey, roughness: 0.25, metalness: 0.3 }));
  helmet.position.set(0, 1.82, isGoalie ? 0.08 : 0.22); helmet.castShadow = true;
  const legs = [-1, 1].map(side => {
    const pivot = new THREE.Group(); pivot.position.set(side * (isGoalie ? 0.24 : 0.16), 0.98, 0);
    pivot.add(limb(THREE, isGoalie ? 0.34 : 0.21, 0.5, 0.26, dark, -0.25), limb(THREE, isGoalie ? 0.38 : 0.19, 0.46, isGoalie ? 0.3 : 0.22, isGoalie ? pad : trim, -0.7));
    const blade = limb(THREE, 0.06, 0.06, 0.4, dark, -0.95); blade.position.z = 0.05; pivot.add(blade);
    return pivot;
  });
  const stick = new THREE.Group();
  const shaft = limb(THREE, 0.045, 0.045, 1.55, dark, 0); shaft.rotation.x = 0.62;
  const blade = limb(THREE, 0.3, 0.07, 0.06, trim, -0.44); blade.position.z = 0.66;
  stick.add(shaft, blade); stick.position.set(0.34, 0.5, 0.55);
  group.add(torso, stripe, helmet, stick, ...legs);
  return { group, legs, torso };
}

function animateStride(skater, t, speed) {
  const stride = Math.sin(t * (3 + speed * 0.9));
  skater.legs[0].rotation.x = stride * 0.55; skater.legs[1].rotation.x = -stride * 0.55;
  skater.legs[0].rotation.z = -0.12 - Math.max(0, stride) * 0.25; skater.legs[1].rotation.z = 0.12 + Math.max(0, -stride) * 0.25;
  skater.group.position.y = Math.abs(stride) * 0.03;
}

function buildSkaters(THREE) {
  const limitX = RINK.halfL - 4, limitZ = RINK.halfW - 2;
  const skaters = TEAMS.flatMap(team => Array.from({ length: SKATERS_PER_TEAM }, () => ({
    ...buildSkater(THREE, team),
    cx: (Math.random() - 0.5) * 28, cz: (Math.random() - 0.5) * 8,
    ax: 7 + Math.random() * 8, az: 3 + Math.random() * 5,
    wx: 0.28 + Math.random() * 0.35, wz: 0.32 + Math.random() * 0.4, phase: Math.random() * 6.28,
  })));
  const place = (sk, t) => {
    const x = Math.max(-limitX, Math.min(limitX, sk.cx + sk.ax * Math.sin(sk.wx * t + sk.phase)));
    const z = Math.max(-limitZ, Math.min(limitZ, sk.cz + sk.az * Math.sin(sk.wz * t + sk.phase * 1.7)));
    const vx = sk.ax * sk.wx * Math.cos(sk.wx * t + sk.phase), vz = sk.az * sk.wz * Math.cos(sk.wz * t + sk.phase * 1.7);
    sk.group.position.x = x; sk.group.position.z = z;
    sk.group.rotation.y = Math.atan2(vx, vz);
    sk.group.rotation.z = Math.sin(t * 2 + sk.phase) * 0.05;
    animateStride(sk, t + sk.phase, Math.hypot(vx, vz));
  };
  return { skaters, update: t => skaters.forEach(sk => place(sk, t)) };
}

function buildGoalies(THREE) {
  const goalies = [-1, 1].map((side, i) => {
    const goalie = buildSkater(THREE, TEAMS[i], true);
    goalie.group.position.x = side * (LINE.goalX - 1.1); goalie.group.rotation.y = side > 0 ? -Math.PI / 2 : Math.PI / 2;
    return goalie;
  });
  const update = (t, puckZ) => goalies.forEach(goalie => {
    const target = Math.max(-0.75, Math.min(0.75, puckZ * 0.25));
    goalie.group.position.z += (target - goalie.group.position.z) * 0.08;
    goalie.torso.rotation.z = Math.sin(t * 1.7) * 0.05;
  });
  return { goalies, update };
}

/** Puck that is passed between skaters, and can be shot anywhere on the ice by the viewer. */
function buildPuck(THREE, skaters) {
  const mesh = new THREE.Group();
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.09, 20), new THREE.MeshStandardMaterial({ color: 0x080c14, roughness: 0.35 }));
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.03, 8, 24), hdrMaterial(THREE, [0.6, 2.6, 4.2]));
  ring.rotation.x = Math.PI / 2; disc.castShadow = true;
  mesh.add(disc, ring); mesh.position.y = 0.06;

  const stickOf = index => { const g = skaters[index].group; return { x: g.position.x + Math.sin(g.rotation.y) * 0.9, z: g.position.z + Math.cos(g.rotation.y) * 0.9 }; };
  let carrier = 0, nextPassAt = PASS_SECONDS;
  let move = { fromX: 0, fromZ: 0, target: () => stickOf(0), start: 0, duration: PASS_FLIGHT_SECONDS, onArrive: null };

  const update = t => {
    const k = Math.min(1, Math.max(0, (t - move.start) / move.duration)), eased = k * k * (3 - 2 * k), to = move.target();
    mesh.position.x = move.fromX + (to.x - move.fromX) * eased; mesh.position.z = move.fromZ + (to.z - move.fromZ) * eased;
    ring.scale.setScalar(1 + Math.sin(t * 6) * 0.12);
    if (k >= 1 && move.onArrive) { const arrive = move.onArrive; move = { ...move, onArrive: null }; arrive(); }
    if (t >= nextPassAt) {
      carrier = (carrier + 3) % skaters.length; nextPassAt = t + PASS_SECONDS;
      const next = carrier;
      move = { fromX: mesh.position.x, fromZ: mesh.position.z, target: () => stickOf(next), start: t, duration: PASS_FLIGHT_SECONDS, onArrive: null };
    }
  };
  const shoot = (x, z, t, onArrive) => {
    const duration = Math.max(0.22, Math.hypot(x - mesh.position.x, z - mesh.position.z) / SHOT_SPEED);
    move = { fromX: mesh.position.x, fromZ: mesh.position.z, target: () => ({ x, z }), start: t, duration, onArrive };
    nextPassAt = t + duration + SHOT_HOLD_SECONDS;
  };
  return { mesh, update, shoot };
}

function drawScoreboard(ctx, { rinkCount, score, celebrating }) {
  const bg = ctx.createLinearGradient(0, 0, BOARD.width, BOARD.height);
  bg.addColorStop(0, celebrating ? '#b3122f' : '#06224a'); bg.addColorStop(1, celebrating ? '#ff5a3c' : '#0f57a6');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, BOARD.width, BOARD.height);
  ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  if (celebrating) {
    ctx.fillStyle = '#ffffff'; ctx.font = '700 150px "Space Grotesk", sans-serif'; ctx.fillText('GOAL!', 256, 178);
  } else {
    ctx.fillStyle = '#8bdcff'; ctx.font = '700 30px "Space Grotesk", sans-serif'; ctx.fillText('B A R N A T L A S', 256, 50);
    ctx.fillStyle = '#ffffff'; ctx.font = '700 112px "Space Grotesk", sans-serif'; ctx.fillText(rinkCount ? Number(rinkCount).toLocaleString() : '∞', 256, 160);
    ctx.fillStyle = '#bfe6ff'; ctx.font = '700 22px "DM Sans", sans-serif'; ctx.fillText('RINKS TO DISCOVER', 256, 196);
  }
  ctx.fillStyle = '#ffffff'; ctx.font = '700 34px "Space Grotesk", sans-serif';
  ctx.fillText(`${TEAMS[0].name} ${score[0]}  ·  ${score[1]} ${TEAMS[1].name}`, 256, 258);
}

function buildScoreboard(THREE, rinkCount) {
  const canvas = document.createElement('canvas'); canvas.width = BOARD.width; canvas.height = BOARD.height;
  const ctx = canvas.getContext('2d');
  const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace;
  const screen = new THREE.MeshBasicMaterial({ map: texture }); screen.color.setRGB(1.25, 1.25, 1.25);
  const dark = new THREE.MeshStandardMaterial({ color: 0x06162f, roughness: 0.6 });
  const group = new THREE.Group();
  const box = new THREE.Mesh(new THREE.BoxGeometry(6.6, 3.7, 6.6), [screen, screen, dark, dark, screen, screen]);
  const halo = new THREE.Mesh(new THREE.TorusGeometry(4.5, 0.11, 8, 56), hdrMaterial(THREE, [0.7, 2.4, 4]));
  halo.rotation.x = Math.PI / 2; halo.position.y = -2.15;
  group.add(box, halo);
  for (const [x, z] of [[-2.7, -2.7], [2.7, -2.7], [-2.7, 2.7], [2.7, 2.7]]) {
    const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 8, 6), dark); cable.position.set(x, 5.8, z); group.add(cable);
  }
  group.position.y = 12.6;
  const show = state => { drawScoreboard(ctx, { rinkCount, ...state }); texture.needsUpdate = true; };
  return { group, show, update: (t, cheer) => { halo.rotation.z = t * (0.6 + cheer * 4); } };
}

/** Camera flashes popping in the stands; far more of them right after a goal. */
function buildFlashes(THREE, seats) {
  const positions = new Float32Array(FLASH_COUNT * 3).fill(-200);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const material = new THREE.PointsMaterial({ size: 0.9, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  material.color.setRGB(5, 5, 6);
  const points = new THREE.Points(geometry, material); points.frustumCulled = false;
  const update = (dt, cheer) => {
    const pos = geometry.attributes.position, chance = dt * (1.1 + cheer * 14);
    for (let i = 0; i < FLASH_COUNT; i++) {
      if (seats.length && Math.random() < chance) { const seat = seats[Math.floor(Math.random() * seats.length)]; pos.setXYZ(i, seat.x, seat.y + 0.5, seat.z); }
      else pos.setY(i, -200);
    }
    pos.needsUpdate = true;
  };
  return { points, update };
}

function buildMist(THREE) {
  const positions = new Float32Array(MIST_COUNT * 3);
  for (let i = 0; i < MIST_COUNT; i++) {
    positions[i * 3] = (Math.random() - 0.5) * 66; positions[i * 3 + 1] = Math.random() * 19; positions[i * 3 + 2] = (Math.random() - 0.5) * 34;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const points = new THREE.Points(geometry, new THREE.PointsMaterial({ color: 0xdff4ff, size: 0.13, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }));
  const update = (t, dt) => {
    const pos = geometry.attributes.position;
    for (let i = 0; i < MIST_COUNT; i++) {
      const y = pos.getY(i) - dt * (0.3 + (i % 5) * 0.07);
      pos.setY(i, y < 0 ? 19 : y); pos.setX(i, pos.getX(i) + Math.sin(t + i) * dt * 0.12);
    }
    pos.needsUpdate = true;
  };
  return { points, update };
}

/**
 * Build everything that moves. `structure` supplies the crowd seats and the goal lamps.
 * Returns `update(time, delta)` and `shootAt(x, z)` which sends the puck to a point on the ice.
 */
export function buildActors(THREE, structure, { rinkCount = 0 } = {}) {
  const group = new THREE.Group();
  const skaters = buildSkaters(THREE), goalies = buildGoalies(THREE);
  const puck = buildPuck(THREE, skaters.skaters), scoreboard = buildScoreboard(THREE, rinkCount);
  const flashes = buildFlashes(THREE, structure.seats), mist = buildMist(THREE);
  group.add(...skaters.skaters.map(s => s.group), ...goalies.goalies.map(g => g.group), puck.mesh, scoreboard.group, flashes.points, mist.points);

  let now = 0, score = [0, 0], celebrationEnds = -1, litSide = 0;
  scoreboard.show({ score, celebrating: false });

  const celebrate = side => {
    score = side > 0 ? [score[0] + 1, score[1]] : [score[0], score[1] + 1]; // blue attacks the +X net
    celebrationEnds = now + CELEBRATION_SECONDS; litSide = side;
    structure.setGoalLight(side, true); scoreboard.show({ score, celebrating: true });
  };
  const update = (t, dt) => {
    now = t;
    const cheer = Math.max(0, (celebrationEnds - t) / CELEBRATION_SECONDS);
    if (litSide && cheer === 0) { structure.setGoalLight(litSide, false); scoreboard.show({ score, celebrating: false }); litSide = 0; }
    if (litSide) structure.setGoalLight(litSide, Math.sin(t * 14) > 0);
    skaters.update(t); puck.update(t); goalies.update(t, puck.mesh.position.z);
    scoreboard.update(t, cheer); flashes.update(dt, cheer); mist.update(t, dt); structure.updateCrowd(t, cheer);
  };
  const shootAt = (x, z) => {
    const side = Math.sign(x), isGoal = Math.abs(x) > LINE.goalX - 1.6 && Math.abs(z) < GOAL_MOUTH_HALF_WIDTH + 0.5;
    const tx = isGoal ? side * (LINE.goalX + 0.45) : Math.max(-RINK.halfL + 1, Math.min(RINK.halfL - 1, x));
    const tz = isGoal ? Math.max(-GOAL_MOUTH_HALF_WIDTH, Math.min(GOAL_MOUTH_HALF_WIDTH, z)) * 0.7 : Math.max(-RINK.halfW + 1, Math.min(RINK.halfW - 1, z));
    puck.shoot(tx, tz, now, isGoal ? () => celebrate(side) : null);
    return isGoal;
  };
  return { group, update, shootAt };
}
