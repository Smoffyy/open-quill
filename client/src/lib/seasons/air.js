const CELL = 40;
const PUSH = 1.6;
const PUSH_RADIUS = 55;
const MAX_WIND = 170;
const FADE_SECONDS = 1.4;
const PRESSURE_PASSES = 14;
const CALM = 0.5;

export function createAir(width, height) {
  const cols = Math.ceil(width / CELL) + 3;
  const rows = Math.ceil(height / CELL) + 3;
  const size = cols * rows;
  return {
    cols, rows, calm: true,
    u: new Float32Array(size), v: new Float32Array(size),
    nextU: new Float32Array(size), nextV: new Float32Array(size),
    pressure: new Float32Array(size), divergence: new Float32Array(size)
  };
}

function sample(air, field, gx, gy) {
  const cx = Math.max(0, Math.min(air.cols - 1.001, gx));
  const cy = Math.max(0, Math.min(air.rows - 1.001, gy));
  const i = Math.floor(cx);
  const j = Math.floor(cy);
  const fx = cx - i;
  const fy = cy - j;
  const at = j * air.cols + i;
  const top = field[at] * (1 - fx) + field[at + 1] * fx;
  const bottom = field[at + air.cols] * (1 - fx) + field[at + air.cols + 1] * fx;
  return top * (1 - fy) + bottom * fy;
}

export function windAt(air, x, y) {
  if (air.calm) return { x: 0, y: 0 };
  const gx = x / CELL + 1;
  const gy = y / CELL + 1;
  return { x: sample(air, air.u, gx, gy), y: sample(air, air.v, gx, gy) };
}

function pushAt(air, x, y, dx, dy) {
  const gx = x / CELL + 1;
  const gy = y / CELL + 1;
  const reach = Math.ceil(PUSH_RADIUS * 2 / CELL);
  const left = Math.max(1, Math.floor(gx) - reach);
  const right = Math.min(air.cols - 2, Math.ceil(gx) + reach);
  const top = Math.max(1, Math.floor(gy) - reach);
  const bottom = Math.min(air.rows - 2, Math.ceil(gy) + reach);
  for (let j = top; j <= bottom; j++) {
    for (let i = left; i <= right; i++) {
      const distance = Math.hypot(i - gx, j - gy) * CELL / PUSH_RADIUS;
      const strength = Math.exp(-distance * distance) * PUSH;
      const at = j * air.cols + i;
      air.u[at] = Math.max(-MAX_WIND, Math.min(MAX_WIND, air.u[at] + dx * strength));
      air.v[at] = Math.max(-MAX_WIND, Math.min(MAX_WIND, air.v[at] + dy * strength));
    }
  }
}

export function stirAir(air, from, to) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const steps = Math.ceil(Math.hypot(dx, dy) / (CELL / 2));
  for (let s = 1; s <= steps; s++) {
    pushAt(air, from.x + dx * s / steps, from.y + dy * s / steps, dx / steps, dy / steps);
  }
  if (steps) air.calm = false;
}

function carry(air, dt) {
  const { cols, rows, u, v, nextU, nextV } = air;
  const fade = Math.exp(-dt / FADE_SECONDS);
  let strongest = 0;
  for (let j = 1; j < rows - 1; j++) {
    for (let i = 1; i < cols - 1; i++) {
      const at = j * cols + i;
      const gx = i - u[at] * dt / CELL;
      const gy = j - v[at] * dt / CELL;
      nextU[at] = sample(air, u, gx, gy) * fade;
      nextV[at] = sample(air, v, gx, gy) * fade;
      strongest = Math.max(strongest, Math.abs(nextU[at]), Math.abs(nextV[at]));
    }
  }
  air.u = nextU;
  air.v = nextV;
  air.nextU = u;
  air.nextV = v;
  return strongest;
}

function balance(air) {
  const { cols, rows, u, v, pressure, divergence } = air;
  for (let j = 1; j < rows - 1; j++) {
    for (let i = 1; i < cols - 1; i++) {
      const at = j * cols + i;
      divergence[at] = (u[at + 1] - u[at - 1] + v[at + cols] - v[at - cols]) / 2;
    }
  }
  pressure.fill(0);
  for (let pass = 0; pass < PRESSURE_PASSES; pass++) {
    for (let j = 1; j < rows - 1; j++) {
      for (let i = 1; i < cols - 1; i++) {
        const at = j * cols + i;
        pressure[at] = (pressure[at - 1] + pressure[at + 1] + pressure[at - cols] + pressure[at + cols] - divergence[at]) / 4;
      }
    }
  }
  for (let j = 1; j < rows - 1; j++) {
    for (let i = 1; i < cols - 1; i++) {
      const at = j * cols + i;
      u[at] -= (pressure[at + 1] - pressure[at - 1]) / 2;
      v[at] -= (pressure[at + cols] - pressure[at - cols]) / 2;
    }
  }
}

export function stepAir(air, dt) {
  if (air.calm) return;
  const strongest = carry(air, dt);
  if (strongest < CALM) {
    air.u.fill(0);
    air.v.fill(0);
    air.calm = true;
    return;
  }
  balance(air);
}