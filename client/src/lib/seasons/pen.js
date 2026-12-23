export function traceSmooth(ctx, points, size) {
  const last = points[points.length - 1];
  ctx.beginPath();
  ctx.moveTo((last.x + points[0].x) / 2 * size, (last.y + points[0].y) / 2 * size);
  points.forEach((point, i) => {
    const next = points[(i + 1) % points.length];
    ctx.quadraticCurveTo(point.x * size, point.y * size, (point.x + next.x) / 2 * size, (point.y + next.y) / 2 * size);
  });
  ctx.closePath();
}

export function createPen(canvas) {
  const ctx = canvas.getContext('2d');
  return {
    ctx,
    ratio: 1,
    resize(width, height, ratio) {
      this.ratio = ratio;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    },
    clear() {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      this.place(0, 0);
    },
    place(x, y, angle = 0, scaleX = 1, scaleY = 1) {
      const cos = Math.cos(angle) * this.ratio;
      const sin = Math.sin(angle) * this.ratio;
      ctx.setTransform(cos * scaleX, sin * scaleX, -sin * scaleY, cos * scaleY, x * this.ratio, y * this.ratio);
    }
  };
}

export function makeSprite(size, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = size * 2;
  canvas.height = size * 2;
  const ctx = canvas.getContext('2d');
  ctx.translate(size, size);
  draw(ctx, size);
  return canvas;
}

export function makeGlow(color) {
  return makeSprite(64, (ctx, size) => {
    const light = ctx.createRadialGradient(0, 0, 0, 0, 0, size);
    light.addColorStop(0, color);
    light.addColorStop(1, color.slice(0, 7) + '00');
    ctx.fillStyle = light;
    ctx.fillRect(-size, -size, size * 2, size * 2);
  });
}