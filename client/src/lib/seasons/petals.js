import { createLitter } from './litter.js';
import { makeSprite } from './pen.js';

const TINTS = ['#f7ccd8', '#f3b4c8', '#fbe3ea', '#eda0ba'];
const LIGHT_TINTS = ['#f3b2c5', '#ec95b0', '#f7c9d6', '#e27f9f'];

function drawPetal(tint) {
  return makeSprite(32, (ctx, size) => {
    ctx.beginPath();
    ctx.moveTo(0, size * 0.92);
    ctx.bezierCurveTo(size * 0.72, size * 0.3, size * 0.7, -size * 0.6, size * 0.2, -size * 0.94);
    ctx.lineTo(0, -size * 0.7);
    ctx.lineTo(-size * 0.2, -size * 0.94);
    ctx.bezierCurveTo(-size * 0.7, -size * 0.6, -size * 0.72, size * 0.3, 0, size * 0.92);
    const blush = ctx.createLinearGradient(0, size, 0, -size);
    blush.addColorStop(0, '#d8628a');
    blush.addColorStop(0.4, tint);
    ctx.fillStyle = blush;
    ctx.fill();
  });
}

const KIND = {
  size: [8, 13], fall: [24, 44], areaPerPiece: 30000, fewest: 12,
  flutter: 38, spin: 1.8, turn: 2.8, lag: 0.22, catch: 1.8, kick: 0.8,
  depth: 11, thickness: 1.5, seeded: 0.35, dropEvery: 0.45, handful: 24,
  looks: TINTS.length,
  draw: (light) => (light ? LIGHT_TINTS : TINTS).map(drawPetal)
};

export default (options) => createLitter(KIND, options);