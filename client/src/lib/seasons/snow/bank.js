export const COLUMN = 2;
const FILM = 2.5;
const FULL_DEPTH = 24;
const GROWTH = 1;
const SETTLING = 0.25;
const PLATEAU = 0.65;
const MAX_SLOPE = 0.9;
const SMOOTHING = 3;
const SHOULDER = 18;
const CORNER_DROP = 5;
const OVERHANG = 2.5;
const BRUSH = 14;
const BRUSH_BELOW = 12;

function makeNoise(random) {
  const values = Array.from({ length: 64 }, random);
  return (x) => {
    const i = Math.floor(x);
    const t = x - i;
    const ease = t * t * (3 - 2 * t);
    return values[i & 63] * (1 - ease) + values[(i + 1) & 63] * ease;
  };
}

export function createBank(ledge, random) {
  const inset = ledge.radius > CORNER_DROP
    ? ledge.radius - Math.sqrt(ledge.radius ** 2 - (ledge.radius - CORNER_DROP) ** 2)
    : 0;
  const x = ledge.x + inset - OVERHANG;
  const width = Math.max(SHOULDER * 2, ledge.width - (inset - OVERHANG) * 2);
  const count = Math.floor(width / COLUMN) + 1;
  const bank = {
    x, y: ledge.y, width, count,
    depth: new Float32Array(count),
    full: new Float32Array(count),
    shoulder: new Float32Array(count),
    drop: new Float32Array(count),
    sag: new Float32Array(count)
  };
  const broad = makeNoise(random);
  const fine = makeNoise(random);
  const under = makeNoise(random);
  for (let i = 0; i < count; i++) {
    const along = i * COLUMN;
    const edge = Math.min(along, width - along);
    const corner = Math.max(0, ledge.radius - inset + OVERHANG - edge);
    const rise = Math.max(0, 1 - edge / SHOULDER);
    bank.full[i] = FULL_DEPTH * (0.8 + broad(along / 70) * 0.3 + fine(along / 22) * 0.1);
    bank.shoulder[i] = Math.sqrt(1 - rise * rise);
    bank.drop[i] = Math.min(CORNER_DROP, ledge.radius - Math.sqrt(Math.max(0, ledge.radius ** 2 - corner ** 2)));
    bank.sag[i] = under(along / 60) * 5;
  }
  return bank;
}

export function refitBank(old, ledge, random) {
  const bank = createBank(ledge, random);
  for (let i = 0; i < bank.count; i++) {
    bank.depth[i] = old.depth[Math.round(i / (bank.count - 1) * (old.count - 1))];
  }
  return bank;
}

export const columnTop = (bank, i) => bank.y + bank.drop[i] - bank.depth[i] * bank.shoulder[i];
export const columnBottom = (bank, i) => bank.y + bank.drop[i] + bank.sag[i] * Math.min(1, bank.depth[i] / 12);

export function surfaceAt(bank, x) {
  const at = (x - bank.x) / COLUMN;
  if (at < 0 || at > bank.count - 1) return null;
  const i = Math.min(bank.count - 2, Math.floor(at));
  const t = at - i;
  return columnTop(bank, i) * (1 - t) + columnTop(bank, i + 1) * t;
}

export function slopeAt(bank, x, reach) {
  const left = surfaceAt(bank, x - reach);
  const right = surfaceAt(bank, x + reach);
  if (left === null || right === null) return 0;
  return (right - left) / (reach * 2);
}

export function addSnow(bank, x, volume, spread) {
  const first = Math.max(0, Math.ceil((x - spread - bank.x) / COLUMN));
  const last = Math.min(bank.count - 1, Math.floor((x + spread - bank.x) / COLUMN));
  for (let i = first; i <= last; i++) {
    const shape = Math.cos(Math.PI / 2 * (bank.x + i * COLUMN - x) / spread) ** 2;
    bank.depth[i] += volume / spread * Math.min(PLATEAU, shape) * 1.2;
  }
}

export function carve(bank, x, y, radius = BRUSH) {
  if (y > bank.y + BRUSH_BELOW) return 0;
  const first = Math.max(0, Math.ceil((x - radius - bank.x) / COLUMN));
  const last = Math.min(bank.count - 1, Math.floor((x + radius - bank.x) / COLUMN));
  let removed = 0;
  for (let i = first; i <= last; i++) {
    const across = bank.x + i * COLUMN - x;
    const lowest = y + Math.sqrt(radius * radius - across * across);
    const shoulder = Math.max(0.05, bank.shoulder[i]);
    const kept = Math.max(FILM, (bank.y + bank.drop[i] - lowest) / shoulder);
    if (bank.depth[i] <= kept) continue;
    removed += (bank.depth[i] - kept) * shoulder * COLUMN;
    bank.depth[i] = kept;
  }
  return removed;
}

export function stepBank(bank, dt) {
  const { depth, full, count } = bank;
  for (let i = 0; i < count; i++) {
    const room = 1 - depth[i] / full[i];
    depth[i] += GROWTH * dt * (room > 0 ? room : room * SETTLING);
  }
  const steepest = MAX_SLOPE * COLUMN;
  for (let i = 0; i < count - 1; i++) {
    const step = depth[i] - depth[i + 1];
    const eased = step * SMOOTHING * dt;
    depth[i] -= eased;
    depth[i + 1] += eased;
    const excess = Math.abs(step) - steepest;
    if (excess <= 0) continue;
    const moved = Math.sign(step) * excess * 0.3;
    depth[i] -= moved;
    depth[i + 1] += moved;
  }
}