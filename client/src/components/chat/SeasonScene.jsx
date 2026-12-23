import { useEffect, useRef } from 'react';
import { SCENE_LAYERS } from '../../lib/seasons/calendar.js';
import { createPen } from '../../lib/seasons/pen.js';

const LOADERS = {
  snow: () => import('../../lib/seasons/snow/index.js'),
  fireworks: () => import('../../lib/seasons/fireworks.js'),
  lanterns: () => import('../../lib/seasons/lanterns.js'),
  hearts: () => import('../../lib/seasons/hearts.js'),
  petals: () => import('../../lib/seasons/petals.js'),
  web: () => import('../../lib/seasons/web.js'),
  fog: () => import('../../lib/seasons/fog.js'),
  leaves: () => import('../../lib/seasons/leaves.js')
};

const LONGEST_FRAME = 1 / 30;
const MAX_PIXEL_RATIO = 2;

function runScenes(main, layers) {
  let size = { width: 0, height: 0, ratio: 0 };
  let ledge = null;
  let origin = main.getBoundingClientRect();
  let pointer = null;
  let holder = null;
  let lastFrame = performance.now();
  let frame = 0;

  function fitCanvas() {
    const ratio = Math.min(MAX_PIXEL_RATIO, window.devicePixelRatio || 1);
    const { clientWidth: width, clientHeight: height } = main;
    if (ratio === size.ratio && width === size.width && height === size.height) return;
    for (const { pen, scene } of layers) {
      pen.resize(width, height, ratio);
      if (width !== size.width || height !== size.height) scene.resize(width, height);
    }
    size = { width, height, ratio };
  }

  function fitLedge() {
    const stack = main.querySelector('.center-wrap .composer-stack');
    if (!stack) return;
    const { left, top, width, height } = stack.getBoundingClientRect();
    const x = left - origin.left;
    const y = top - origin.top;
    if (ledge && ledge.x === x && ledge.y === y && ledge.width === width && ledge.height === height) return;
    const radius = parseFloat(getComputedStyle(stack.querySelector('.composer')).borderTopLeftRadius) || 0;
    ledge = { x, y, width, height, radius };
    for (const { scene } of layers) scene.setLedge(ledge);
  }

  function recolor() {
    const light = document.documentElement.getAttribute('data-theme') === 'light';
    for (const { canvas, pen, scene } of layers) scene.recolor(pen, getComputedStyle(canvas), light);
  }

  function tick(now) {
    const seconds = Math.min(LONGEST_FRAME, (now - lastFrame) / 1000);
    lastFrame = now;
    origin = main.getBoundingClientRect();
    fitCanvas();
    fitLedge();
    for (const { pen, scene } of layers) {
      scene.step(seconds);
      pen.clear();
      scene.paint(pen);
    }
    frame = requestAnimationFrame(tick);
  }

  const locate = (e) => ({ x: e.clientX - origin.left, y: e.clientY - origin.top, time: e.timeStamp });
  const isFree = (e) => main.contains(e.target) && !e.target.closest('button, a');
  const isOnBar = (e) => !!e.target.closest('.composer');

  function showHint(hint) {
    if (hint) main.dataset.season = hint;
    else delete main.dataset.season;
  }

  function hintFor(e) {
    if (holder) return 'holding';
    if (!isFree(e)) return '';
    const at = locate(e);
    for (const { scene } of layers) {
      const hint = scene.hint(at.x, at.y, isOnBar(e));
      if (hint) return hint;
    }
    return '';
  }

  function onMove(e) {
    if (!holder && !main.contains(e.target)) {
      pointer = null;
      showHint('');
      return;
    }
    const next = locate(e);
    if (pointer) {
      for (const { scene } of layers) scene.move(pointer, next, (next.time - pointer.time) / 1000);
    }
    pointer = next;
    showHint(hintFor(e));
  }

  function onDown(e) {
    if (e.button !== 0 || !isFree(e)) return;
    pointer = locate(e);
    holder = layers.find(({ scene }) => scene.press(pointer.x, pointer.y, isOnBar(e))) || null;
    if (!holder) return;
    e.preventDefault();
    e.stopPropagation();
    showHint('holding');
  }

  function onUp(e) {
    holder?.scene.release();
    holder = null;
    if (e.pointerType !== 'mouse') pointer = null;
    showHint(pointer && e.target instanceof Element ? hintFor(e) : '');
  }

  function keepGrip(e) {
    if (holder || e.target === main || e.target.matches('.center-wrap')) e.preventDefault();
  }

  const listeners = new AbortController();
  const { signal } = listeners;
  window.addEventListener('pointermove', onMove, { signal, passive: true });
  window.addEventListener('pointerdown', onDown, { signal, capture: true });
  window.addEventListener('pointerup', onUp, { signal });
  window.addEventListener('pointercancel', onUp, { signal });
  window.addEventListener('mousedown', keepGrip, { signal, capture: true });
  window.addEventListener('touchstart', (e) => { if (holder) e.preventDefault(); }, { signal, capture: true, passive: false });

  const themes = new MutationObserver(recolor);
  themes.observe(document.documentElement, { attributeFilter: ['data-theme', 'data-palette'] });
  recolor();
  frame = requestAnimationFrame(tick);

  return () => {
    cancelAnimationFrame(frame);
    listeners.abort();
    themes.disconnect();
    delete main.dataset.season;
  };
}

export default function SeasonScene({ scenes, preview }) {
  const canvases = useRef({});
  const key = scenes.join(' ');

  useEffect(() => {
    let stop = null;
    let gone = false;
    const ids = key.split(' ');
    Promise.all(ids.map(id => LOADERS[id]())).then(modules => {
      if (gone) return;
      const layers = modules.map((module, i) => {
        const canvas = canvases.current[ids[i]];
        return { canvas, pen: createPen(canvas), scene: module.default({ preview }) };
      });
      stop = runScenes(layers[0].canvas.parentElement, layers);
    }).catch(() => {});
    return () => {
      gone = true;
      stop?.();
    };
  }, [key, preview]);

  return scenes.map(id => (
    <canvas key={id} ref={(el) => { canvases.current[id] = el; }} className={'season-scene ' + SCENE_LAYERS[id]} aria-hidden="true" />
  ));
}