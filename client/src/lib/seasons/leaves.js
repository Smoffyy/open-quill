import { createLitter } from './litter.js';
import { makeSprite, traceSmooth } from './pen.js';

const TINTS = ['#c94f2a', '#db8b2a', '#b3631e', '#e2b13b', '#96402a', '#a98a35'];

const OUTLINES = [
  { smooth: false, veins: [[0.62, -0.36], [0.76, 0.0]], half: [[0, -1], [0.13, -0.7], [0.27, -0.75], [0.2, -0.36], [0.42, -0.56], [0.53, -0.64], [0.56, -0.47], [0.75, -0.42], [0.65, -0.28], [0.92, -0.08], [0.6, 0.03], [0.62, 0.17], [0.3, 0.2], [0.34, 0.38], [0, 0.34]] },
  { smooth: true, veins: [[0.36, -0.52], [0.48, -0.1], [0.38, 0.3]], half: [[0, -1], [0.24, -0.9], [0.14, -0.66], [0.46, -0.54], [0.24, -0.3], [0.6, -0.1], [0.28, 0.12], [0.48, 0.34], [0.16, 0.44], [0, 0.62]] },
  { smooth: true, veins: [[0.3, -0.5], [0.4, -0.14], [0.36, 0.2]], half: [[0, -1], [0.26, -0.66], [0.48, -0.14], [0.42, 0.3], [0.16, 0.58], [0, 0.64]] }
];

function drawLeaf(outline, tint) {
  return makeSprite(56, (ctx, size) => {
    const right = outline.half.map(([x, y]) => ({ x, y }));
    const left = right.slice(1, -1).reverse().map(({ x, y }) => ({ x: -x, y }));
    const points = right.concat(left);
    const scale = size * 0.94;
    if (outline.smooth) traceSmooth(ctx, points, scale);
    else {
      ctx.beginPath();
      for (const point of points) ctx.lineTo(point.x * scale, point.y * scale);
      ctx.closePath();
    }
    ctx.fillStyle = tint;
    ctx.fill();
    ctx.save();
    ctx.clip();
    ctx.fillStyle = '#0000001f';
    ctx.fillRect(0, -size, size, size * 2);
    ctx.restore();
    ctx.strokeStyle = '#00000047';
    ctx.lineCap = 'round';
    ctx.lineWidth = size * 0.045;
    ctx.beginPath();
    ctx.moveTo(0, -0.78 * scale);
    ctx.lineTo(0, 0.5 * scale);
    for (const [x, y] of outline.veins) {
      ctx.moveTo(x * scale * 0.8, y * scale);
      ctx.lineTo(0, (y + 0.28) * scale);
      ctx.lineTo(-x * scale * 0.8, y * scale);
    }
    ctx.stroke();
    ctx.strokeStyle = tint;
    ctx.lineWidth = size * 0.07;
    ctx.beginPath();
    ctx.moveTo(0, 0.3 * scale);
    ctx.quadraticCurveTo(0.02 * scale, 0.7 * scale, 0.12 * scale, 0.96 * scale);
    ctx.stroke();
  });
}

const KIND = {
  size: [15, 25], fall: [42, 74], areaPerPiece: 62000, fewest: 8,
  flutter: 46, spin: 1.1, turn: 1.7, lag: 0.35, catch: 1.5, kick: 1,
  depth: 30, thickness: 2.6, seeded: 0.45, dropEvery: 0.7, handful: 14,
  looks: OUTLINES.length * TINTS.length,
  draw: () => OUTLINES.flatMap(outline => TINTS.map(tint => drawLeaf(outline, tint)))
};

export default (options) => createLitter(KIND, options);