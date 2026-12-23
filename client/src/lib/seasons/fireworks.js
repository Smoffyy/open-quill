import { makeGlow } from './pen.js';
import { pick, range } from './motion.js';

const DARK_COLORS = ['#ffd166', '#ff6b6b', '#6bc5ff', '#9b8cff', '#6be3a2', '#ff9de2', '#fff1d0'];
const LIGHT_COLORS = ['#d98a00', '#d63a3a', '#1f7fd1', '#6a54d8', '#16955a', '#c7429f', '#b0722a'];
const CLIMB_GRAVITY = 520;
const GRAVITY = 85;
const MAX_SPARKS = 1400;
const QUIET = [2.6, 5.4];
const FINALE_SECONDS = 14;
const FINALE_GAP = [0.16, 0.42];
const PREVIEW_FINALE = 5;
const GLOW_SECONDS = 0.55;

const STYLES = [
  { sparks: 96, speed: [30, 260], life: [1.1, 1.9], drag: 1.7, even: false },
  { sparks: 56, speed: [185, 205], life: [1, 1.4], drag: 1.6, even: true },
  { sparks: 80, speed: [30, 200], life: [1.9, 2.9], drag: 1.9, even: false, twinkle: true },
  { sparks: 100, speed: [60, 240], life: [1.2, 1.7], drag: 1.7, even: false, second: true }
];

export default function createFireworks({ random = Math.random, preview = false, now = () => new Date() } = {}) {
  let width = 0;
  let height = 0;
  let rockets = [];
  let sparks = [];
  let flashes = [];
  let palette = DARK_COLORS;
  let glows = [];
  let light = false;
  let elapsed = 0;
  let nextLaunch = 0.8;
  let finaleLeft = 0;
  let finaleShown = false;
  const startedIn = now().getFullYear();

  function launch(x, y) {
    const climb = Math.max(60, height - y);
    const lean = range(random, -50, 50);
    const vy = -Math.sqrt(2 * CLIMB_GRAVITY * climb);
    const seconds = -vy / CLIMB_GRAVITY;
    rockets.push({ x: x - lean, y: height, vx: lean / seconds, vy, top: y, color: Math.floor(random() * palette.length), trail: 0 });
  }

  function addSpark(x, y, vx, vy, life, color, drag, twinkle = false) {
    if (sparks.length >= MAX_SPARKS) return;
    sparks.push({ x, y, vx, vy, life, age: 0, color, drag, twinkle, phase: random() * 10 });
  }

  function explode(rocket) {
    const style = pick(random, STYLES);
    const other = Math.floor(random() * palette.length);
    const size = range(random, 0.75, 1.15) * Math.min(1, 0.55 + width / 2200);
    flashes.push({ x: rocket.x, y: rocket.y, age: 0, color: rocket.color, size });
    for (let i = 0; i < style.sparks; i++) {
      const angle = style.even ? i / style.sparks * Math.PI * 2 : random() * Math.PI * 2;
      const speed = (style.even ? range(random, ...style.speed) : style.speed[0] + random() ** 0.7 * (style.speed[1] - style.speed[0])) * size;
      const color = style.second && i % 2 ? other : rocket.color;
      addSpark(rocket.x, rocket.y, Math.cos(angle) * speed, Math.sin(angle) * speed - 20, range(random, ...style.life), color, style.drag, style.twinkle);
    }
  }

  function schedule(dt) {
    elapsed += dt;
    const midnight = preview ? elapsed > PREVIEW_FINALE : now().getFullYear() > startedIn;
    if (midnight && !finaleShown) {
      finaleShown = true;
      finaleLeft = FINALE_SECONDS;
      nextLaunch = 0;
    }
    finaleLeft = Math.max(0, finaleLeft - dt);
    nextLaunch -= dt;
    if (nextLaunch > 0) return;
    nextLaunch = range(random, ...(finaleLeft ? FINALE_GAP : QUIET));
    launch(range(random, 0.08, 0.92) * width, range(random, 0.08, 0.38) * height);
  }

  function step(dt) {
    schedule(dt);
    rockets = rockets.filter(rocket => {
      rocket.vy += CLIMB_GRAVITY * dt;
      rocket.x += rocket.vx * dt;
      rocket.y += rocket.vy * dt;
      rocket.trail -= dt;
      if (rocket.trail <= 0) {
        rocket.trail = 0.018;
        addSpark(rocket.x, rocket.y, range(random, -14, 14), range(random, 10, 60), range(random, 0.25, 0.6), rocket.color, 2);
      }
      if (rocket.vy < -45 && rocket.y > rocket.top) return true;
      explode(rocket);
      return false;
    });
    sparks = sparks.filter(spark => {
      const slow = Math.exp(-spark.drag * dt);
      spark.vx *= slow;
      spark.vy = spark.vy * slow + GRAVITY * dt;
      spark.x += spark.vx * dt;
      spark.y += spark.vy * dt;
      spark.age += dt;
      return spark.age < spark.life;
    });
    flashes = flashes.filter(flash => (flash.age += dt) < GLOW_SECONDS);
  }

  return {
    step,
    resize(nextWidth, nextHeight) {
      width = nextWidth;
      height = nextHeight;
    },
    setLedge() {},
    move() {},
    release() {},
    hint: () => '',
    press(x, y, onBar) {
      if (!onBar) launch(x, y);
      return false;
    },
    recolor(pen, style, isLight) {
      light = isLight;
      palette = light ? LIGHT_COLORS : DARK_COLORS;
      glows = palette.map(makeGlow);
    },
    paint(pen) {
      const { ctx } = pen;
      pen.place(0, 0);
      ctx.save();
      if (!light) ctx.globalCompositeOperation = 'lighter';
      for (const flash of flashes) {
        const r = 150 * flash.size;
        ctx.globalAlpha = (1 - flash.age / GLOW_SECONDS) * 0.2;
        ctx.drawImage(glows[flash.color], flash.x - r, flash.y - r, r * 2, r * 2);
      }
      ctx.lineCap = 'round';
      for (const spark of sparks) {
        const left = 1 - spark.age / spark.life;
        const shimmer = spark.twinkle && left < 0.6 ? 0.45 + 0.55 * Math.sin(spark.phase + spark.age * 34) : 1;
        ctx.globalAlpha = Math.max(0, left ** 0.8 * shimmer);
        ctx.strokeStyle = palette[spark.color];
        ctx.lineWidth = 0.8 + left * 1.4;
        ctx.beginPath();
        ctx.moveTo(spark.x - spark.vx * 0.13, spark.y - spark.vy * 0.13);
        ctx.lineTo(spark.x, spark.y + 0.1);
        ctx.stroke();
      }
      ctx.fillStyle = light ? '#8a6a3a' : '#fff3d6';
      ctx.globalAlpha = 1;
      for (const rocket of rockets) {
        ctx.beginPath();
        ctx.arc(rocket.x, rocket.y, 1.7, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    },
    counts: () => ({ rockets: rockets.length, sparks: sparks.length, finale: finaleLeft > 0 })
  };
}