import { createAir, stepAir, stirAir, windAt } from './air.js';
import { cornerDrop, pushOffBar } from './bar.js';
import { distanceToPath, limitSpeed, range, springTo } from './motion.js';

const COLUMN = 4;
const SETTLE_SPEED = 260;
const SLIDE_SPEED = 34;
const BRUSH = 20;
const SLOW_BRUSH = 130;
const GRAB_REACH = 22;
const GRIP = 22;
const THROW_LIMIT = 2000;
const THROWN_LAG = 0.7;
const EDGE = 3;

export function createLitter(kind, { random = Math.random } = {}) {
  let width = 0;
  let height = 0;
  let air = createAir(1, 1);
  let ledge = null;
  let heights = new Float32Array(1);
  let falling = [];
  let resting = [];
  let held = [];
  let target = null;
  let nextDrop = 0;
  let sprites = null;

  function makePiece(x, y, extra) {
    const size = range(random, ...kind.size);
    return {
      x, y, vx: 0, vy: 0, size, r: size * 0.32,
      fall: range(random, ...kind.fall),
      angle: random() * Math.PI * 2,
      spin: range(random, -1, 1) * kind.spin,
      tilt: random() * Math.PI * 2,
      turn: range(random, 0.6, 1.4) * kind.turn,
      flat: range(random, 0.65, 1),
      phase: random() * Math.PI * 2,
      rate: range(random, 1.2, 2),
      look: Math.floor(random() * kind.looks),
      drifting: false, thrown: 0, ...extra
    };
  }

  const drift = (y) => makePiece(random() * width, y, { drifting: true });
  const capacity = () => Math.round(ledge.width * kind.depth / (kind.size[0] + kind.size[1]) * 2 / kind.thickness);
  const columnOf = (x) => Math.max(0, Math.min(heights.length - 1, Math.floor((x - ledge.x) / COLUMN)));
  const overBar = (x) => ledge && x > ledge.x + EDGE && x < ledge.x + ledge.width - EDGE;
  const pileTop = (x) => ledge.y + cornerDrop(ledge, x) - heights[columnOf(x)];

  function resize(nextWidth, nextHeight) {
    width = nextWidth;
    height = nextHeight;
    air = createAir(width, height);
    const count = Math.max(kind.fewest, Math.round(width * height / kind.areaPerPiece));
    const kept = falling.filter(p => p.drifting).slice(0, count);
    falling = falling.filter(p => !p.drifting).concat(kept);
    for (let i = kept.length; i < count; i++) falling.push(drift(random() * height));
  }

  function setLedge(next) {
    const old = ledge;
    ledge = next;
    if (!old) {
      heights = new Float32Array(Math.ceil(ledge.width / COLUMN) + 1);
      const count = Math.round(capacity() * kind.seeded);
      resting = Array.from({ length: count }, () => makePiece(ledge.x + EDGE + random() * (ledge.width - EDGE * 2), ledge.y));
      for (let i = 0; i < 6; i++) settle(1);
      return;
    }
    const stretch = ledge.width / old.width;
    if (stretch !== 1) heights = new Float32Array(Math.ceil(ledge.width / COLUMN) + 1);
    for (const piece of resting) {
      piece.x = ledge.x + (piece.x - old.x) * stretch;
      piece.y += ledge.y - old.y;
    }
  }

  function settle(dt) {
    heights.fill(0);
    let toppled = false;
    for (const piece of resting) {
      const first = columnOf(piece.x - piece.size * 0.36);
      const last = columnOf(piece.x + piece.size * 0.36);
      let total = 0;
      let highest = 0;
      for (let i = first; i <= last; i++) {
        total += heights[i];
        highest = Math.max(highest, heights[i]);
      }
      const support = (total / (last - first + 1) + highest) / 2;
      const y = ledge.y + cornerDrop(ledge, piece.x) - support - piece.size * 0.14;
      piece.y = y > piece.y ? Math.min(y, piece.y + SETTLE_SPEED * dt) : piece.y + (y - piece.y) * Math.min(1, dt * 10);
      const lean = heights[Math.max(0, first - 1)] - heights[Math.min(heights.length - 1, last + 1)];
      if (Math.abs(lean) > piece.size * 0.55) piece.x += Math.sign(lean) * SLIDE_SPEED * Math.min(dt, 0.05);
      for (let i = first; i <= last; i++) heights[i] += kind.thickness;
      piece.toppled = !overBar(piece.x);
      toppled ||= piece.toppled;
    }
    if (!toppled) return;
    falling.push(...resting.filter(p => p.toppled));
    resting = resting.filter(p => !p.toppled);
  }

  function stepFalling(piece, dt) {
    const wind = windAt(air, piece.x, piece.y);
    piece.phase += piece.rate * dt;
    piece.thrown = Math.max(0, piece.thrown - dt);
    const swing = Math.sin(piece.phase);
    const follow = 1 - Math.exp(-dt / (piece.thrown ? THROWN_LAG : kind.lag));
    piece.vx += (wind.x * kind.catch + swing * kind.flutter - piece.vx) * follow;
    piece.vy += (wind.y * kind.catch + piece.fall * (1.3 - Math.abs(swing) * 0.6) - piece.vy) * follow;
    piece.angle += (piece.spin + piece.vx * 0.006) * dt;
    piece.tilt += piece.turn * dt;
    const before = piece.y;
    piece.x += piece.vx * dt;
    piece.y += piece.vy * dt;
    if (!ledge) return true;
    if (overBar(piece.x) && before <= ledge.y + cornerDrop(ledge, piece.x)) {
      if (piece.vy <= 0 || piece.y < pileTop(piece.x) - piece.size * 0.14) return true;
      if (piece.drifting) falling.push(drift(-piece.size));
      piece.drifting = false;
      resting.push(piece);
      return false;
    }
    pushOffBar(ledge, piece, 0.2);
    return true;
  }

  function stay(piece) {
    if (piece.y > height + piece.size) return piece.drifting && recycle(piece, random() * width, -piece.size);
    if (piece.x < -piece.size) return piece.drifting && recycle(piece, width + piece.size, piece.y);
    if (piece.x > width + piece.size) return piece.drifting && recycle(piece, -piece.size, piece.y);
    return true;
  }

  function recycle(piece, x, y) {
    piece.x = x;
    piece.y = y;
    return true;
  }

  function step(dt) {
    stepAir(air, dt);
    const moving = falling;
    falling = [];
    for (const piece of moving) if (stepFalling(piece, dt) && stay(piece)) falling.push(piece);
    for (const piece of held) {
      springTo(piece, { x: target.x + piece.gripX, y: target.y + piece.gripY }, GRIP, dt);
      if (ledge) pushOffBar(ledge, piece);
    }
    if (!ledge) return;
    settle(dt);
    const room = capacity();
    if (resting.length > room) resting.splice(0, 1);
    nextDrop -= dt;
    if (nextDrop > 0 || resting.length >= room) return;
    nextDrop = kind.dropEvery * range(random, 0.5, 1.5);
    falling.push(makePiece(ledge.x + random() * ledge.width, -kind.size[1]));
  }

  function kick(piece, dx, dy, speed) {
    const force = Math.min(speed, 1600) * range(random, 0.1, 0.4) * kind.kick;
    piece.vx += dx * force + range(random, -50, 50);
    piece.vy += dy * force * 0.5 - range(random, 70, 240) * kind.kick;
    piece.spin = range(random, -1, 1) * kind.spin * 3;
  }

  function move(from, to, seconds) {
    stirAir(air, from, to);
    if (held.length) {
      target = to;
      return;
    }
    const distance = Math.hypot(to.x - from.x, to.y - from.y);
    const speed = distance / Math.max(seconds, 0.004);
    if (speed < SLOW_BRUSH) return;
    const dx = (to.x - from.x) / distance;
    const dy = (to.y - from.y) / distance;
    const touched = (piece) => distanceToPath(piece, from, to) < BRUSH;
    for (const piece of falling) if (touched(piece)) kick(piece, dx, dy, speed * 0.4);
    const kicked = resting.filter(touched);
    if (!kicked.length) return;
    resting = resting.filter(piece => !kicked.includes(piece));
    for (const piece of kicked) kick(piece, dx, dy, speed);
    falling.push(...kicked);
  }

  const inReach = (x, y) => resting.concat(falling).filter(piece => Math.hypot(piece.x - x, piece.y - y) < GRAB_REACH);

  function press(x, y) {
    const near = inReach(x, y);
    if (!near.length) return false;
    held = near.slice(-kind.handful);
    target = { x, y };
    resting = resting.filter(piece => !held.includes(piece));
    falling = falling.filter(piece => !held.includes(piece));
    for (const piece of held) {
      if (piece.drifting) falling.push(drift(-piece.size));
      piece.drifting = false;
      piece.gripX = range(random, -1, 1) * kind.size[1] * 0.6;
      piece.gripY = range(random, -1, 1) * kind.size[1] * 0.6;
    }
    return true;
  }

  function release() {
    for (const piece of held) {
      const share = range(random, 0.7, 1.15);
      piece.vx = piece.vx * share + range(random, -45, 45);
      piece.vy = piece.vy * share + range(random, -45, 45);
      limitSpeed(piece, THROW_LIMIT);
      piece.thrown = 0.5;
    }
    falling.push(...held);
    held = [];
  }

  function paintPiece(pen, piece, flip) {
    pen.place(piece.x, piece.y, piece.angle, flip, 1);
    pen.ctx.drawImage(sprites[piece.look], -piece.size / 2, -piece.size / 2, piece.size, piece.size);
  }

  return {
    resize, setLedge, move, press, release, step,
    hint: (x, y) => (inReach(x, y).length ? 'grab' : ''),
    recolor(pen, style, light) {
      sprites = kind.draw(light);
    },
    paint(pen) {
      for (const piece of resting) paintPiece(pen, piece, piece.flat);
      for (const piece of falling) {
        const turned = Math.cos(piece.tilt);
        paintPiece(pen, piece, Math.sign(turned || 1) * Math.max(0.22, Math.abs(turned)));
      }
      for (const piece of held) paintPiece(pen, piece, piece.flat);
    },
    counts: () => ({ falling: falling.length, resting: resting.length, held: held.length, capacity: ledge ? capacity() : 0 })
  };
}