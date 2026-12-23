import { COLUMN, columnBottom, columnTop } from './bank.js';
import { SHAPES } from './scene.js';
import { traceSmooth } from '../pen.js';

const TEXTURE_WIDTH = 512;
const TEXTURE_HEIGHT = 128;
const PATCH = 32;

function makeShapes(corners, roughness, stretch) {
  return Array.from({ length: SHAPES }, () => Array.from({ length: corners }, (_, i) => {
    const angle = i / corners * Math.PI * 2;
    const reach = 1 - roughness + Math.random() * roughness * 2;
    return { x: Math.cos(angle) * reach * stretch, y: Math.sin(angle) * reach / stretch };
  }));
}

function patchNoise() {
  const cols = TEXTURE_WIDTH / PATCH;
  const rows = TEXTURE_HEIGHT / PATCH;
  const values = Array.from({ length: cols * rows }, Math.random);
  const ease = (t) => t * t * (3 - 2 * t);
  return (x, y) => {
    const i = Math.floor(x / PATCH);
    const j = Math.floor(y / PATCH);
    const fx = ease(x / PATCH - i);
    const fy = ease(y / PATCH - j);
    const value = (a, b) => values[(b % rows) * cols + a % cols];
    const top = value(i, j) * (1 - fx) + value(i + 1, j) * fx;
    const bottom = value(i, j + 1) * (1 - fx) + value(i + 1, j + 1) * fx;
    return top * (1 - fy) + bottom * fy;
  };
}

function makeTexture(color, shade) {
  const canvas = document.createElement('canvas');
  canvas.width = TEXTURE_WIDTH;
  canvas.height = TEXTURE_HEIGHT;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, TEXTURE_WIDTH, TEXTURE_HEIGHT);
  const speckles = ctx.getImageData(0, 0, TEXTURE_WIDTH, TEXTURE_HEIGHT);
  const patches = patchNoise();
  for (let y = 0; y < TEXTURE_HEIGHT; y++) {
    for (let x = 0; x < TEXTURE_WIDTH; x++) {
      const shaded = Math.random() < (patches(x, y) - 0.38) * 3;
      speckles.data[(y * TEXTURE_WIDTH + x) * 4 + 3] = shaded ? 255 : 0;
    }
  }
  ctx.putImageData(speckles, 0, 0);
  ctx.globalCompositeOperation = 'destination-over';
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, TEXTURE_WIDTH, TEXTURE_HEIGHT);
  return canvas;
}

export function createPainter(pen) {
  const { ctx } = pen;
  const lumps = makeShapes(6, 0.25, 1.2);
  const rounds = makeShapes(11, 0.035, 1);
  let color = '';
  let flakeColor = '';
  let shadow = '';
  let snow = null;

  function paintLump(lump) {
    pen.place(lump.x, lump.y, lump.angle);
    traceSmooth(ctx, lumps[lump.shape], lump.r);
    ctx.fill();
  }

  function paintFlakes(flakes, ledge) {
    ctx.fillStyle = flakeColor;
    for (const flake of flakes) {
      const covered = ledge && flake.x > ledge.x && flake.x < ledge.x + ledge.width
        && flake.y > ledge.y && flake.y < ledge.y + ledge.height;
      if (covered) continue;
      ctx.globalAlpha = flake.alpha;
      paintLump(flake);
    }
    ctx.globalAlpha = 1;
  }

  function paintBall(ball) {
    pen.place(ball.x, ball.y, ball.angle);
    traceSmooth(ctx, rounds[ball.shape], ball.r);
    ctx.fillStyle = snow;
    ctx.fill();
    pen.place(ball.x, ball.y);
    const shading = ctx.createRadialGradient(-ball.r * 0.3, -ball.r * 0.35, ball.r * 0.4, 0, 0, ball.r * 1.05);
    shading.addColorStop(0, 'transparent');
    shading.addColorStop(1, shadow);
    ctx.fillStyle = shading;
    ctx.beginPath();
    ctx.arc(0, 0, ball.r * 0.97, 0, Math.PI * 2);
    ctx.fill();
  }

  function paintBank(bank) {
    pen.place(bank.x, bank.y);
    ctx.beginPath();
    for (let i = 0; i < bank.count; i++) ctx.lineTo(i * COLUMN, columnTop(bank, i) - bank.y);
    for (let i = bank.count - 1; i >= 0; i--) ctx.lineTo(i * COLUMN, columnBottom(bank, i) - bank.y);
    ctx.closePath();
    ctx.fillStyle = snow;
    ctx.fill();
  }

  return {
    recolor(style) {
      color = style.getPropertyValue('--snow').trim();
      flakeColor = style.getPropertyValue('--snow-flake').trim();
      shadow = style.getPropertyValue('--snow-shadow').trim();
      snow = ctx.createPattern(makeTexture(color, style.getPropertyValue('--snow-shade').trim()), 'repeat');
    },
    paint(scene) {
      paintFlakes(scene.flakes, scene.ledge);
      if (!scene.bank) return;
      for (const ball of scene.balls) if (ball.grounded) paintBall(ball);
      paintBank(scene.bank);
      ctx.fillStyle = color;
      scene.crumbs.forEach(paintLump);
      for (const ball of scene.balls) if (!ball.grounded) paintBall(ball);
    }
  };
}