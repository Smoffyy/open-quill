import { ballAt, createScene, grabBall, releaseBall, resizeScene, setLedge, stepScene, sweepPointer } from './scene.js';
import { createPainter } from './paint.js';

export default function createSnow({ random = Math.random } = {}) {
  const scene = createScene(1, 1, random);
  let painter = null;
  return {
    resize: (width, height) => resizeScene(scene, width, height),
    setLedge: (ledge) => setLedge(scene, ledge),
    move: (from, to, seconds) => sweepPointer(scene, from, to, seconds),
    hint: (x, y) => (ballAt(scene, x, y) ? 'grab' : ''),
    press: (x, y) => grabBall(scene, x, y),
    release: () => releaseBall(scene),
    step: (dt) => stepScene(scene, dt),
    recolor(pen, style) {
      painter ||= createPainter(pen);
      painter.recolor(style);
    },
    paint: () => painter.paint(scene)
  };
}