import { createLitter } from './litter.js';
import { makeSprite } from './pen.js';

const TINTS = ['#e4566f', '#d23c5c', '#f08aa0', '#b92f4e', '#f6b3c0'];

function heart(ctx, size) {
  ctx.beginPath();
  ctx.moveTo(0, size * 0.88);
  ctx.bezierCurveTo(-size * 1.35, -size * 0.05, -size * 0.78, -size * 1.12, 0, -size * 0.42);
  ctx.bezierCurveTo(size * 0.78, -size * 1.12, size * 1.35, -size * 0.05, 0, size * 0.88);
}

function drawHeart(tint) {
  return makeSprite(40, (ctx, size) => {
    heart(ctx, size);
    ctx.fillStyle = tint;
    ctx.fill();
    ctx.clip();
    ctx.fillStyle = '#ffffff2e';
    ctx.fillRect(-size, -size, size, size * 2);
    ctx.fillStyle = '#00000024';
    ctx.fillRect(0, -size, size, size * 2);
  });
}

const KIND = {
  size: [13, 21], fall: [26, 44], areaPerPiece: 95000, fewest: 6,
  flutter: 40, spin: 0.7, turn: 1.6, lag: 0.3, catch: 1.6, kick: 0.9,
  depth: 9, thickness: 2.4, seeded: 0.2, dropEvery: 2.2, handful: 8,
  looks: TINTS.length,
  draw: () => TINTS.map(drawHeart)
};

export default (options) => createLitter(KIND, options);