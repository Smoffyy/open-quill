const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

export function barContact(ledge, ball) {
  const radius = Math.min(ledge.radius, ledge.width / 2, ledge.height / 2);
  const left = ledge.x + radius;
  const right = ledge.x + ledge.width - radius;
  const top = ledge.y + radius;
  const bottom = ledge.y + ledge.height - radius;
  const dx = ball.x - clamp(ball.x, left, right);
  const dy = ball.y - clamp(ball.y, top, bottom);
  const distance = Math.hypot(dx, dy);
  if (distance > 0) {
    const depth = ball.r + radius - distance;
    return depth > 0 ? { x: dx / distance, y: dy / distance, depth } : null;
  }
  const sides = [
    { x: -1, y: 0, depth: ball.x - left },
    { x: 1, y: 0, depth: right - ball.x },
    { x: 0, y: -1, depth: ball.y - top },
    { x: 0, y: 1, depth: bottom - ball.y }
  ];
  const nearest = sides.reduce((a, b) => (b.depth < a.depth ? b : a));
  return { ...nearest, depth: nearest.depth + radius + ball.r };
}

export function pushOffBar(ledge, ball, bounce = 0) {
  const contact = barContact(ledge, ball);
  if (!contact) return 0;
  ball.x += contact.x * contact.depth;
  ball.y += contact.y * contact.depth;
  const impact = -(ball.vx * contact.x + ball.vy * contact.y);
  if (impact <= 0) return 0;
  ball.vx += contact.x * impact * (1 + bounce);
  ball.vy += contact.y * impact * (1 + bounce);
  return impact;
}

export function cornerDrop(ledge, x) {
  const radius = Math.min(ledge.radius, ledge.width / 2, ledge.height / 2);
  const inward = radius - Math.min(x - ledge.x, ledge.x + ledge.width - x);
  if (inward <= 0) return 0;
  return radius - Math.sqrt(Math.max(0, radius * radius - inward * inward));
}