export function springTo(body, target, grip, dt) {
  const ease = Math.exp(-grip * dt);
  for (const [axis, velocity] of [['x', 'vx'], ['y', 'vy']]) {
    const offset = body[axis] - target[axis];
    const pull = (body[velocity] + grip * offset) * dt;
    body[axis] = target[axis] + (offset + pull) * ease;
    body[velocity] = (body[velocity] - grip * pull) * ease;
  }
}

export function limitSpeed(body, limit) {
  const speed = Math.hypot(body.vx, body.vy);
  if (speed <= limit) return;
  body.vx *= limit / speed;
  body.vy *= limit / speed;
}

export function distanceToPath(point, from, to) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = dx * dx + dy * dy;
  const along = length ? Math.max(0, Math.min(1, ((point.x - from.x) * dx + (point.y - from.y) * dy) / length)) : 0;
  return Math.hypot(point.x - from.x - dx * along, point.y - from.y - dy * along);
}

export const pick = (random, list) => list[Math.floor(random() * list.length)];
export const range = (random, low, high) => low + random() * (high - low);