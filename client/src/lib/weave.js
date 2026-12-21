
const TAU = Math.PI * 2;

const GOLDEN = Math.PI * (3 - Math.sqrt(5));

const PERSPECTIVE = 3.4;

const STRANDS = 3;

export const WEAVE_STATES = {
  __proto__: null,
  idle: { braid: 1, ribbon: 0, glass: 0, spin: 0.06, stream: 0 },
  thinking: { braid: 0, ribbon: 0, glass: 1, spin: 0, stream: 0 },
  generating: { braid: 0, ribbon: 1, glass: 0, spin: 0, stream: 0.55 }
};

export const WEAVE_KEYS = Object.keys(WEAVE_STATES.idle);

export function weaveState(name) {
  return WEAVE_STATES[name] || WEAVE_STATES.idle;
}

export function weavePointCount(px) {
  return STRANDS * Math.max(20, Math.min(110, Math.round(px * 1.5)));
}

export function easeParams(cur, target, dt, rate = 4) {
  const k = 1 - Math.exp(-dt * rate);
  const next = {};
  for (const key of WEAVE_KEYS) next[key] = cur[key] + (target[key] - cur[key]) * k;
  return next;
}

function frac(v) {
  return v - Math.floor(v);
}

function hash(v) {
  return frac(Math.sin(v * 12.9898 + 4.1414) * 43758.5453);
}

function pose(v, x, y, z, tilt, view) {
  const ct = Math.cos(tilt), st = Math.sin(tilt);
  const y0 = y * ct - z * st;
  const z0 = y * st + z * ct;
  const x1 = x * view.cy + z0 * view.sy;
  const z1 = -x * view.sy + z0 * view.cy;
  v.x = x1;
  v.y = y0 * view.cx - z1 * view.sx;
  v.z = y0 * view.sx + z1 * view.cx;
  v.depth = Math.max(0, Math.min(1, (v.z + 1) / 2));
}

function braidAt(v, i, time, view) {
  const h1 = hash(i + 0.1), h2 = hash(i * 1.7 + 0.2), h3 = hash(i * 2.3 + 0.3);
  const th = h1 * TAU, cz = h2 * 2 - 1, sq = Math.sqrt(1 - cz * cz), rr = 0.72 * Math.cbrt(h3);
  const x = rr * sq * Math.cos(th) + 0.1 * Math.sin(time * 0.5 + h1 * 9);
  const y = rr * cz + 0.1 * Math.sin(time * 0.43 + h2 * 9);
  const z = rr * sq * Math.sin(th) + 0.1 * Math.sin(time * 0.37 + h3 * 9);
  pose(v, x, y, z, 0, view);
  const tw = 0.5 + 0.5 * Math.sin(time * (0.7 + h2) + h3 * 20);
  v.fade = 0.25 + 0.75 * tw ** 3;
  v.hot = tw ** 12;
}

function ribbonAt(v, u, s, j, time, flow) {
  const base = s * (TAU / STRANDS) + flow * TAU;
  const th = j * GOLDEN;
  const rr = 0.05 * Math.sqrt(u);
  v.x = 0.55 * Math.cos(base) + rr * Math.cos(th);
  v.y = 0.55 * Math.sin(base) + rr * Math.sin(th);
  v.z = 0;
  v.depth = 0.85;
  v.hot = 0.6;
  v.fade = 1;
}

function glassAt(v, u, s, j, time) {
  const bounce = Math.max(0, Math.sin(time * 3 - s * 0.9));
  const th = j * GOLDEN;
  const rr = 0.09 * Math.sqrt(u);
  v.x = (s - 1) * 0.55 + rr * Math.cos(th);
  v.y = -0.15 + bounce * 0.28 + rr * Math.sin(th);
  v.z = 0;
  v.depth = 0.85;
  v.hot = bounce * 0.6;
  v.fade = 1;
}

const FORMS = [['braid', 0], ['ribbon', 1], ['glass', 2]];

const slots = [{}, {}, {}];

export function projectWeave(n, p, clock, out = []) {
  const { time, angle, flow } = clock;
  const per = Math.ceil(n / STRANDS);
  const rx = 0.35 + 0.18 * Math.sin(time * 0.27);
  const view = { cy: Math.cos(angle), sy: Math.sin(angle), cx: Math.cos(rx), sx: Math.sin(rx) };
  const active = FORMS.filter(([key]) => p[key] > 1e-4);
  let total = 0;
  for (const [key] of active) total += p[key];
  for (let i = 0; i < n; i++) {
    const s = i % STRANDS;
    const j = Math.floor(i / STRANDS);
    const u = j / per;
    let x = 0, y = 0, z = 0, depth = 0, hot = 0, fade = 0;
    for (const [key, k] of active) {
      const v = slots[k];
      if (k === 0) braidAt(v, i, time, view);
      else if (k === 1) ribbonAt(v, u, s, j, time, flow);
      else glassAt(v, u, s, j, time);
      const w = p[key] / total;
      x += v.x * w; y += v.y * w; z += v.z * w;
      depth += v.depth * w; hot += v.hot * w; fade += v.fade * w;
    }
    const persp = PERSPECTIVE / (PERSPECTIVE - z);
    const glow = Math.min(1, hot) * (0.4 + 0.6 * depth);
    const o = out[i] || (out[i] = {});
    o.x = x * persp;
    o.y = -y * persp;
    o.depth = depth;
    o.size = (0.5 + 0.7 * depth) * (1 + 0.8 * glow);
    o.alpha = Math.min(1, 0.16 + 0.84 * depth ** 1.4 + glow * 0.3) * fade;
    o.hot = glow;
  }
  out.length = n;
  return out;
}