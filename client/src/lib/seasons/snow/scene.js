import { createAir, stepAir, stirAir, windAt } from '../air.js';
import { addSnow, carve, createBank, refitBank, slopeAt, stepBank, surfaceAt } from './bank.js';
import { pushOffBar } from '../bar.js';
import { limitSpeed, springTo } from '../motion.js';

const GRAVITY = 1500;
const AREA_PER_FLAKE = 13000;
const FLAKE_LAG = 0.3;
const MAX_CRUMBS = 160;
const MAX_BALLS = 24;
const BALL_MIN = 5;
export const BALL_MAX = 18;
export const HELD_MAX = 30;
const BALL_SINK = 0.82;
const PACKING = 0.3;
const SPILL = 0.2;
const BREAK_SPEED = 320;
const CRASH_SPEED = 600;
const FREE_FALL = 80;
const ROLL_DRAG = 1.4;
const FAST_SWEEP = 900;
const SWEEP_STEP = 4;
const PUSH_REACH = 10;
const ROLL_PAUSE = 0.25;
const GRIP = 26;
const HOLD_STEPS = 4;
const BAR_BOUNCE = 0.3;
const GRAB_MARGIN = 6;
const THROW_LIMIT = 2400;
export const SHAPES = 8;

export function createScene(width, height, random = Math.random) {
  const scene = {
    width: 0, height: 0, random, time: 0,
    air: null, bank: null, ledge: null,
    flakes: [], crumbs: [], balls: [],
    held: null, target: null, rolling: null, rolledAt: 0, loose: 0, spill: 0
  };
  resizeScene(scene, width, height);
  return scene;
}

export function resizeScene(scene, width, height) {
  scene.width = width;
  scene.height = height;
  scene.air = createAir(width, height);
  const count = Math.round(width * height / AREA_PER_FLAKE);
  scene.flakes.length = Math.min(scene.flakes.length, count);
  while (scene.flakes.length < count) scene.flakes.push(makeFlake(scene, scene.random() * height));
}

export function setLedge(scene, ledge) {
  const old = scene.ledge;
  scene.ledge = ledge;
  if (!scene.bank) {
    scene.bank = createBank(ledge, scene.random);
    return;
  }
  const dx = ledge.x - old.x;
  const dy = ledge.y - old.y;
  if (ledge.width !== old.width || ledge.radius !== old.radius) {
    scene.bank = refitBank(scene.bank, ledge, scene.random);
  } else {
    scene.bank.x += dx;
    scene.bank.y += dy;
  }
  for (const ball of scene.balls) {
    if (!ball.grounded) continue;
    ball.x += dx;
    ball.y += dy;
  }
}

function makeFlake(scene, y) {
  const { random } = scene;
  const size = random() ** 1.5;
  return {
    x: random() * scene.width, y, vx: 0, vy: 0,
    r: 0.6 + size * 1.1,
    fall: 16 + size * 20,
    alpha: 0.4 + size * 0.28,
    sway: 3 + random() * 7,
    phase: random() * Math.PI * 2,
    angle: random() * Math.PI * 2,
    spin: (random() - 0.5) * 2.4,
    shape: Math.floor(random() * SHAPES)
  };
}

function addCrumb(scene, x, y, vx, vy, r) {
  if (scene.crumbs.length >= MAX_CRUMBS) return;
  scene.crumbs.push({
    x, y, vx, vy, r,
    angle: scene.random() * Math.PI * 2,
    spin: (scene.random() - 0.5) * 12,
    shape: Math.floor(scene.random() * SHAPES)
  });
}

export function addBall(scene, x, y, r, vx = 0) {
  if (scene.balls.length >= MAX_BALLS) return null;
  const ball = { x, y, vx, vy: 0, r, angle: 0, spin: 0, grounded: false, shape: Math.floor(scene.random() * SHAPES) };
  scene.balls.push(ball);
  return ball;
}

const snowIn = (r) => Math.PI * r * r;

function removeBall(scene, ball) {
  scene.balls = scene.balls.filter(b => b !== ball);
  if (scene.held === ball) scene.held = null;
  if (scene.rolling === ball) scene.rolling = null;
}

function burst(scene, ball) {
  const { random } = scene;
  removeBall(scene, ball);
  const surface = surfaceAt(scene.bank, ball.x);
  const landed = surface !== null && Math.abs(surface - ball.y) < ball.r * 2;
  if (landed) addSnow(scene.bank, ball.x, snowIn(ball.r) * 0.8, ball.r * 2.8);
  const crumbs = Math.round(ball.r * (landed ? 0.8 : 1.6));
  for (let i = 0; i < crumbs; i++) {
    const side = i % 2 ? 1 : -1;
    addCrumb(scene,
      ball.x + side * random() * ball.r, ball.y - random() * ball.r * 0.6,
      ball.vx * 0.2 + side * (20 + random() * 120), -(60 + random() * 200),
      0.8 + random() * 1.8);
  }
}

export function ballAt(scene, x, y) {
  let nearest = null;
  let best = Infinity;
  for (const ball of scene.balls) {
    const distance = Math.hypot(ball.x - x, ball.y - y) - ball.r;
    if (distance > GRAB_MARGIN || distance >= best) continue;
    nearest = ball;
    best = distance;
  }
  return nearest;
}

export function grabBall(scene, x, y) {
  const ball = ballAt(scene, x, y);
  if (!ball) return false;
  scene.held = ball;
  scene.target = { x, y };
  ball.grounded = false;
  return true;
}

export function releaseBall(scene) {
  const ball = scene.held;
  if (!ball) return;
  limitSpeed(ball, THROW_LIMIT);
  ball.spin = ball.vx / ball.r * 0.3;
  scene.held = null;
}

function rollingBall(scene, x, y, direction) {
  if (y > scene.bank.y + PUSH_REACH) return null;
  const rolling = scene.time - scene.rolledAt < ROLL_PAUSE ? scene.rolling : null;
  return scene.balls.find(ball => ball.grounded
    && y > ball.y + ball.r * (ball === rolling ? -1.2 : 0.3)
    && Math.abs(ball.x - x) < ball.r + PUSH_REACH
    && (ball.x - x) * direction > -ball.r * 0.5);
}

function keepRolling(scene, ball) {
  scene.rolling = ball;
  scene.rolledAt = scene.time;
}

function pushBall(scene, ball, x, direction, speed, snow) {
  keepRolling(scene, ball);
  const grows = ball.r < BALL_MAX;
  const ahead = x + direction * Math.max(PUSH_REACH, ball.r * 0.8);
  const moved = Math.max(0, (ahead - ball.x) * direction) * direction * 0.5;
  ball.x += moved;
  ball.angle += moved / ball.r;
  ball.vx = direction * Math.min(220, speed * 0.4);
  if (grows) ball.r = Math.sqrt(ball.r ** 2 + snow / Math.PI);
  const surface = surfaceAt(scene.bank, ball.x);
  if (surface !== null) ball.y = surface - ball.r * BALL_SINK;
  if (grows && ball.r > BALL_MAX) burst(scene, ball);
}

function scatter(scene, x, scooped, direction, speed) {
  const { random } = scene;
  scene.spill += scooped * SPILL;
  while (scene.spill > 0) {
    const r = 0.8 + random() ** 2 * 2.6;
    scene.spill -= snowIn(r);
    const surface = surfaceAt(scene.bank, x);
    if (surface === null) continue;
    addCrumb(scene, x + (random() - 0.5) * 14, surface - r,
      direction * (random() * 90 - 30), -(70 + random() * 190), r);
  }
  if (!scene.held && speed > FAST_SWEEP && random() < 0.02) {
    addBall(scene, x, scene.bank.y - 12, 3.5 + random() * 2.5, direction * random() * 70);
  }
}

export function sweepPointer(scene, from, to, seconds) {
  stirAir(scene.air, from, to);
  if (scene.held) {
    scene.target = to;
    return;
  }
  if (!scene.bank) return;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const distance = Math.hypot(dx, dy);
  const steps = Math.ceil(distance / SWEEP_STEP);
  const speed = distance / Math.max(seconds, 0.004);
  const direction = dx < 0 ? -1 : 1;
  const sideways = Math.abs(dx) > Math.abs(dy) * 0.5;
  for (let s = 1; s <= steps; s++) {
    const x = from.x + dx * s / steps;
    const y = from.y + dy * s / steps;
    const rolling = sideways && rollingBall(scene, x, y, direction);
    if (!rolling && ballAt(scene, x, y)) continue;
    const scooped = carve(scene.bank, x, y);
    if (rolling) {
      pushBall(scene, rolling, x, direction, speed, scooped * PACKING);
    } else if (sideways) {
      scene.loose += scooped * PACKING;
    }
    if (!scooped) continue;
    scatter(scene, x, scooped, direction, speed);
    if (scene.loose < snowIn(BALL_MIN)) continue;
    scene.loose = 0;
    const start = x + direction * BALL_MIN;
    const surface = surfaceAt(scene.bank, start);
    const ball = surface !== null && addBall(scene, start, surface - BALL_MIN, BALL_MIN);
    if (!ball) continue;
    ball.grounded = true;
    keepRolling(scene, ball);
  }
}

function stepFlakes(scene, dt) {
  const follow = 1 - Math.exp(-dt / FLAKE_LAG);
  for (let i = 0; i < scene.flakes.length; i++) {
    const flake = scene.flakes[i];
    const wind = windAt(scene.air, flake.x, flake.y);
    flake.vx += (wind.x - flake.vx) * follow;
    flake.vy += (wind.y - flake.vy) * follow;
    flake.phase += dt * 0.8;
    flake.angle += flake.spin * dt;
    const before = flake.y;
    flake.x += (flake.vx + Math.sin(flake.phase) * flake.sway) * dt;
    flake.y += (flake.vy + flake.fall) * dt;
    const surface = scene.bank && surfaceAt(scene.bank, flake.x);
    const landed = surface && before <= surface && flake.y > surface;
    if (landed) addSnow(scene.bank, flake.x, snowIn(flake.r), 7);
    if (landed || flake.y > scene.height + 4) scene.flakes[i] = makeFlake(scene, -4);
    else if (flake.x < -4) flake.x = scene.width + 4;
    else if (flake.x > scene.width + 4) flake.x = -4;
  }
}

function stepCrumbs(scene, dt) {
  scene.crumbs = scene.crumbs.filter(crumb => {
    const before = crumb.y;
    crumb.vy += GRAVITY * dt;
    crumb.x += crumb.vx * dt;
    crumb.y += crumb.vy * dt;
    crumb.angle += crumb.spin * dt;
    const surface = surfaceAt(scene.bank, crumb.x);
    if (surface !== null && crumb.vy > 0 && before <= scene.bank.y && crumb.y >= surface) {
      addSnow(scene.bank, crumb.x, snowIn(crumb.r), Math.max(4, crumb.r * 2));
      return false;
    }
    return crumb.y < scene.height + 10;
  });
}

function gatherSnow(scene, ball, fromX, fromY) {
  const dx = ball.x - fromX;
  const dy = ball.y - fromY;
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / SWEEP_STEP));
  const direction = dx < 0 ? -1 : 1;
  let gathered = 0;
  for (let s = 1; s <= steps; s++) {
    const x = fromX + dx * s / steps;
    const scooped = carve(scene.bank, x, fromY + dy * s / steps, ball.r);
    if (!scooped) continue;
    gathered += scooped;
    scatter(scene, x - direction * ball.r, scooped, direction, 0);
  }
  if (!gathered) return;
  ball.r = Math.min(Math.max(HELD_MAX, ball.r), Math.sqrt(ball.r ** 2 + gathered * PACKING / Math.PI));
  ball.angle += dx / ball.r;
}

function holdBall(scene, ball, dt) {
  for (let s = 0; s < HOLD_STEPS; s++) {
    const { x, y } = ball;
    springTo(ball, scene.target, GRIP, dt / HOLD_STEPS);
    ball.angle += ball.vx / ball.r * 0.05 * dt / HOLD_STEPS;
    pushOffBar(scene.ledge, ball);
    gatherSnow(scene, ball, x, y);
  }
}

function rollBall(scene, ball, surface, dt) {
  const slope = slopeAt(scene.bank, ball.x, Math.max(4, ball.r * 0.6));
  ball.vx += slope * GRAVITY * 0.2 * dt;
  ball.vx *= Math.exp(-ROLL_DRAG * dt);
  if (Math.abs(ball.vx) < 8 && Math.abs(slope) < 0.6) ball.vx = 0;
  else ball.y = surface - ball.r * BALL_SINK;
  ball.spin = ball.vx / ball.r;
}

function stepBall(scene, ball, dt) {
  if (ball === scene.held) {
    holdBall(scene, ball, dt);
    return;
  }
  const before = ball.y;
  ball.vy += GRAVITY * dt;
  ball.x += ball.vx * dt;
  ball.y += ball.vy * dt;
  ball.angle += ball.spin * dt;
  const beside = ball.y > scene.ledge.y || surfaceAt(scene.bank, ball.x) === null;
  if (beside && pushOffBar(scene.ledge, ball, BAR_BOUNCE) > BREAK_SPEED) {
    burst(scene, ball);
    return;
  }
  const surface = surfaceAt(scene.bank, ball.x);
  const resting = surface === null ? Infinity : surface - ball.r * BALL_SINK;
  if (ball.y < resting || ball.vy < 0 || before > scene.bank.y) {
    if (Math.abs(ball.vy) > FREE_FALL) ball.grounded = false;
    leaveView(scene, ball);
    return;
  }
  if (!ball.grounded && ball.vy > BREAK_SPEED) {
    burst(scene, ball);
    return;
  }
  ball.y = ball.grounded ? Math.max(before, resting) : resting;
  ball.vy = 0;
  ball.grounded = true;
  if (surface < ball.y - ball.r * 0.6 && ball.vx === 0) {
    removeBall(scene, ball);
    addSnow(scene.bank, ball.x, snowIn(ball.r) * 0.15, ball.r * 2);
    return;
  }
  rollBall(scene, ball, surface, dt);
}

function leaveView(scene, ball) {
  const outside = ball.x < -ball.r * 4 || ball.x > scene.width + ball.r * 4;
  if (outside || ball.y > scene.height + ball.r * 2) removeBall(scene, ball);
}

function collide(scene, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const distance = Math.hypot(dx, dy) || 1;
  const overlap = a.r + b.r - distance;
  if (overlap <= 0) return;
  const nx = dx / distance;
  const ny = dy / distance;
  const closing = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
  if (closing > CRASH_SPEED) {
    burst(scene, a);
    burst(scene, b);
    return;
  }
  const massA = a === scene.held ? Infinity : a.r ** 2;
  const massB = b === scene.held ? Infinity : b.r ** 2;
  const shareA = massA === Infinity ? 0 : massB === Infinity ? 1 : massB / (massA + massB);
  const shareB = 1 - shareA;
  a.x -= nx * overlap * shareA;
  b.x += nx * overlap * shareB;
  if (!a.grounded) a.y -= ny * overlap * shareA;
  if (!b.grounded) b.y += ny * overlap * shareB;
  if (closing <= 0) return;
  a.vx -= nx * closing * shareA * 1.2;
  a.vy -= ny * closing * shareA * 1.2;
  b.vx += nx * closing * shareB * 1.2;
  b.vy += ny * closing * shareB * 1.2;
}

function stepBalls(scene, dt) {
  for (const ball of scene.balls) stepBall(scene, ball, dt);
  const balls = scene.balls;
  for (let i = 0; i < balls.length; i++) {
    for (let j = i + 1; j < balls.length; j++) {
      if (scene.balls.includes(balls[i]) && scene.balls.includes(balls[j])) collide(scene, balls[i], balls[j]);
    }
  }
}

export function stepScene(scene, dt) {
  scene.time += dt;
  stepAir(scene.air, dt);
  if (scene.bank) {
    stepBank(scene.bank, dt);
    stepBalls(scene, dt);
    stepCrumbs(scene, dt);
  }
  stepFlakes(scene, dt);
}