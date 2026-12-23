import { createAir, stepAir, stirAir, windAt } from './air.js';
import { distanceToPath } from './motion.js';

const CELL = 12;
const HEIGHT_SHARE = 0.62;
const RETURN_SECONDS = 5;
const PART_RADIUS = 95;
const PART_SPEED = 700;
const DRIFT = 9;

export default function createFog({ random = Math.random } = {}) {
  const lattice = Float32Array.from({ length: 4096 }, random);
  let width = 0;
  let height = 0;
  let air = createAir(1, 1);
  let cols = 0;
  let rows = 0;
  let top = 0;
  let clear = new Float32Array(1);
  let nextClear = new Float32Array(1);
  let time = random() * 100;
  let screen = null;
  let picture = null;
  let color = [0, 0, 0];
  let strength = 0;

  function noise(x, y) {
    const i = Math.floor(x);
    const j = Math.floor(y);
    const fx = x - i;
    const fy = y - j;
    const ex = fx * fx * (3 - 2 * fx);
    const ey = fy * fy * (3 - 2 * fy);
    const at = (a, b) => lattice[((b & 63) << 6) + (a & 63)];
    const upper = at(i, j) * (1 - ex) + at(i + 1, j) * ex;
    const lower = at(i, j + 1) * (1 - ex) + at(i + 1, j + 1) * ex;
    return upper * (1 - ey) + lower * ey;
  }

  const cleared = (x, y) => {
    const cx = Math.max(0, Math.min(cols - 1.001, x));
    const cy = Math.max(0, Math.min(rows - 1.001, y));
    const i = Math.floor(cx);
    const j = Math.floor(cy);
    const fx = cx - i;
    const fy = cy - j;
    const at = j * cols + i;
    const upper = clear[at] * (1 - fx) + clear[at + 1] * fx;
    const lower = clear[at + cols] * (1 - fx) + clear[at + cols + 1] * fx;
    return upper * (1 - fy) + lower * fy;
  };

  function resize(nextWidth, nextHeight) {
    width = nextWidth;
    height = nextHeight;
    air = createAir(width, height);
    top = height * (1 - HEIGHT_SHARE);
    cols = Math.max(2, Math.ceil(width / CELL) + 1);
    rows = Math.max(2, Math.ceil((height - top) / CELL) + 1);
    clear = new Float32Array(cols * rows);
    nextClear = new Float32Array(cols * rows);
    screen = null;
  }

  function step(dt) {
    stepAir(air, dt);
    time += dt;
    const keep = Math.exp(-dt / RETURN_SECONDS);
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const wind = windAt(air, i * CELL, top + j * CELL);
        nextClear[j * cols + i] = cleared(i - wind.x * dt / CELL, j - wind.y * dt / CELL) * keep;
      }
    }
    [clear, nextClear] = [nextClear, clear];
  }

  function part(from, to, seconds) {
    const speed = Math.hypot(to.x - from.x, to.y - from.y) / Math.max(seconds, 0.004);
    const force = Math.min(1, 0.25 + speed / PART_SPEED);
    const low = Math.max(0, Math.floor((Math.min(from.y, to.y) - PART_RADIUS - top) / CELL));
    const high = Math.min(rows - 1, Math.ceil((Math.max(from.y, to.y) + PART_RADIUS - top) / CELL));
    const left = Math.max(0, Math.floor((Math.min(from.x, to.x) - PART_RADIUS) / CELL));
    const right = Math.min(cols - 1, Math.ceil((Math.max(from.x, to.x) + PART_RADIUS) / CELL));
    for (let j = low; j <= high; j++) {
      for (let i = left; i <= right; i++) {
        const near = 1 - distanceToPath({ x: i * CELL, y: top + j * CELL }, from, to) / PART_RADIUS;
        if (near <= 0) continue;
        const at = j * cols + i;
        clear[at] = Math.max(clear[at], near * near * (3 - 2 * near) * force);
      }
    }
  }

  function density(i, j) {
    const x = i * CELL;
    const y = j * CELL;
    const depth = j / (rows - 1);
    const fine = noise((x + y * 0.7 - time * DRIFT * 1.9) / 130, (y - x * 0.12) / 58 - time * 0.04);
    const broad = noise((x - y * 0.9 - time * DRIFT) / 330 + fine * 0.35, (y + x * 0.08) / 140 + time * 0.025);
    const wisps = 0.2 + broad * 0.6 + fine * 0.4;
    return Math.min(1, wisps * depth ** 1.5 * 1.15) * (1 - clear[j * cols + i]);
  }

  return {
    resize, step,
    setLedge() {},
    move(from, to, seconds) {
      stirAir(air, from, to);
      part(from, to, seconds);
    },
    hint: () => '',
    press: () => false,
    release() {},
    recolor(pen, style, light) {
      color = light ? [112, 104, 138] : [168, 172, 200];
      strength = light ? 105 : 92;
      screen = null;
    },
    paint(pen) {
      if (!screen) {
        screen = document.createElement('canvas');
        screen.width = cols;
        screen.height = rows;
        picture = screen.getContext('2d').createImageData(cols, rows);
        for (let i = 0; i < cols * rows; i++) picture.data.set(color, i * 4);
      }
      for (let j = 0; j < rows; j++) {
        for (let i = 0; i < cols; i++) picture.data[(j * cols + i) * 4 + 3] = density(i, j) * strength;
      }
      screen.getContext('2d').putImageData(picture, 0, 0);
      pen.place(0, 0);
      pen.ctx.imageSmoothingQuality = 'high';
      pen.ctx.drawImage(screen, -CELL / 2, top - CELL / 2, cols * CELL, rows * CELL);
    },
    clearedAt: (x, y) => cleared(x / CELL, (y - top) / CELL)
  };
}