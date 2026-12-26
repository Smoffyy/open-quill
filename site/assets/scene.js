import { createFilm } from './film.js';

const SHOTS_PER_SECOND = 24;
const MAX_PIXEL_RATIO = 2;
const FADE_SECONDS = 1.2;
const LOOK = { focus: { x: 0.5, y: 0.4 }, wind: 0, burn: 0.42, lift: 1, hue: 0.12 };

function run(host, image) {
  const canvas = host.querySelector('canvas');
  const look = { ...LOOK, ...JSON.parse(host.dataset.look) };
  const film = createFilm(canvas, image);
  if (!film) {
    host.dataset.state = 'plain';
    return;
  }
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const target = () => (document.documentElement.dataset.theme === 'light' ? 0 : 1);
  const plays = () => film.moving && !still.matches;
  let night = target();
  let visible = true;
  let time = 0;
  let last = 0;
  let shot = 0;
  let frame = 0;

  const paint = () => film.paint(time, shot, night * night * (3 - 2 * night));

  function fit() {
    const ratio = Math.min(MAX_PIXEL_RATIO, window.devicePixelRatio || 1);
    const { clientWidth, clientHeight } = host;
    if (!clientWidth || !clientHeight) return;
    film.resize(Math.round(clientWidth * ratio), Math.round(clientHeight * ratio), ratio, look);
    paint();
  }

  function tick(now) {
    frame = requestAnimationFrame(tick);
    const seconds = (now - last) / 1000;
    if (seconds < 1 / SHOTS_PER_SECOND - 0.004) return;
    last = now;
    const passed = Math.min(seconds, 0.1);
    time += passed;
    shot = (shot + 1) % 997;
    night = target() ? Math.min(1, night + passed / FADE_SECONDS) : Math.max(0, night - passed / FADE_SECONDS);
    paint();
  }

  function sync() {
    cancelAnimationFrame(frame);
    if (visible && plays()) frame = requestAnimationFrame(tick);
  }

  new ResizeObserver(fit).observe(host);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    sync();
  }).observe(host);
  new MutationObserver(() => {
    if (plays()) return;
    night = target();
    paint();
  }).observe(document.documentElement, { attributeFilter: ['data-theme'] });
  still.addEventListener('change', sync);
  host.dataset.state = 'film';
}

export function startScene(host) {
  const image = host.querySelector('img');
  image.decode().then(() => run(host, image)).catch(() => { host.dataset.state = 'plain'; });
}