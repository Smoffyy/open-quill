import { createAir, stepAir, stirAir, windAt } from './air.js';
import { barContact, pushOffBar } from './bar.js';
import { limitSpeed, range, springTo } from './motion.js';
import { makeGlow, makeSprite } from './pen.js';

const TINTS = ['#d5342c', '#e0522d', '#c4262e'];
const GOLD = '#e8b64c';
const AREA_PER_LANTERN = 150000;
const FEWEST = 4;
const MOST = 12;
const LAG = 1.1;
const GRIP = 13;
const THROW_LIMIT = 1500;
const SLIDE = 60;
const LEAN_PULL = 26;
const LEAN_DRAG = 2.6;

export default function createLanterns({ random = Math.random } = {}) {
  let width = 0;
  let height = 0;
  let air = createAir(1, 1);
  let ledge = null;
  let lanterns = [];
  let held = null;
  let target = null;
  let sprites = null;
  let glow = null;

  function makeLantern(y) {
    const near = random();
    const r = 15 + near * 15;
    return {
      x: range(random, r, Math.max(r, width - r)), y, vx: 0, vy: 0, r, near,
      rise: 14 + near * 16, phase: random() * Math.PI * 2, rate: range(random, 0.4, 0.8),
      lean: 0, leaning: 0, tassel: 0, tasselSpeed: 0,
      flame: random() * 10, tint: Math.floor(random() * TINTS.length)
    };
  }

  function resize(nextWidth, nextHeight) {
    width = nextWidth;
    height = nextHeight;
    air = createAir(width, height);
    const count = Math.max(FEWEST, Math.min(MOST, Math.round(width * height / AREA_PER_LANTERN)));
    lanterns = lanterns.slice(0, count);
    while (lanterns.length < count) lanterns.push(makeLantern(random() * height));
    lanterns.sort((a, b) => a.near - b.near);
  }

  function sway(lantern, dt) {
    const pushed = Math.max(-0.6, Math.min(0.6, lantern.vx * 0.0028));
    lantern.leaning += ((pushed - lantern.lean) * LEAN_PULL - lantern.leaning * LEAN_DRAG) * dt;
    lantern.lean += lantern.leaning * dt;
    lantern.tasselSpeed += ((-pushed * 1.6 - lantern.tassel) * LEAN_PULL * 0.7 - lantern.tasselSpeed * LEAN_DRAG * 0.7) * dt;
    lantern.tassel += lantern.tasselSpeed * dt;
    lantern.flame += dt;
  }

  function float(lantern, dt) {
    const wind = windAt(air, lantern.x, lantern.y);
    const follow = 1 - Math.exp(-dt / LAG);
    lantern.phase += lantern.rate * dt;
    lantern.vx += (wind.x * 1.6 + Math.sin(lantern.phase) * 9 - lantern.vx) * follow;
    lantern.vy += (wind.y * 1.6 - lantern.rise - lantern.vy) * follow;
    lantern.x += lantern.vx * dt;
    lantern.y += lantern.vy * dt;
    if (!ledge) return;
    const contact = barContact(ledge, lantern);
    if (!contact) return;
    pushOffBar(ledge, lantern, 0.25);
    if (contact.y > 0.5) lantern.vx += Math.sign(lantern.x - ledge.x - ledge.width / 2 || 1) * SLIDE * dt;
  }

  function separate(a, b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const distance = Math.hypot(dx, dy) || 1;
    const overlap = (a.r + b.r) * 1.05 - distance;
    if (overlap <= 0) return;
    const push = overlap * 0.5;
    if (a !== held) {
      a.vx -= dx / distance * push * 6;
      a.vy -= dy / distance * push * 6;
    }
    if (b !== held) {
      b.vx += dx / distance * push * 6;
      b.vy += dy / distance * push * 6;
    }
  }

  function step(dt) {
    stepAir(air, dt);
    for (const lantern of lanterns) {
      if (lantern === held) {
        springTo(lantern, target, GRIP, dt);
        if (ledge) pushOffBar(ledge, lantern);
      } else float(lantern, dt);
      sway(lantern, dt);
      if (lantern === held) continue;
      const outside = lantern.y < -lantern.r * 3 || lantern.x < -lantern.r * 3 || lantern.x > width + lantern.r * 3 || lantern.y > height + lantern.r * 6;
      if (outside) Object.assign(lantern, makeLantern(height + lantern.r * 3), { near: lantern.near, r: lantern.r });
    }
    for (let i = 0; i < lanterns.length; i++) {
      for (let j = i + 1; j < lanterns.length; j++) separate(lanterns[i], lanterns[j]);
    }
  }

  const lanternAt = (x, y) => lanterns.findLast(l => Math.hypot(l.x - x, l.y - y) < l.r + 5) || null;

  function drawBody(tint) {
    return makeSprite(80, (ctx, size) => {
      const wide = size * 0.8;
      const tall = size * 0.66;
      const light = ctx.createRadialGradient(0, size * 0.12, 0, 0, 0, wide);
      light.addColorStop(0, '#ffd27a');
      light.addColorStop(0.35, '#f48a3c');
      light.addColorStop(0.8, tint);
      light.addColorStop(1, '#8f1c1c');
      ctx.fillStyle = light;
      ctx.beginPath();
      ctx.ellipse(0, 0, wide, tall, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#7a16164d';
      ctx.lineWidth = size * 0.022;
      for (const bend of [0.2, 0.48, 0.76]) {
        ctx.beginPath();
        ctx.ellipse(0, 0, wide * bend, tall, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = GOLD;
      ctx.beginPath();
      ctx.roundRect(-size * 0.3, -tall - size * 0.08, size * 0.6, size * 0.16, size * 0.04);
      ctx.roundRect(-size * 0.3, tall - size * 0.08, size * 0.6, size * 0.16, size * 0.04);
      ctx.fill();
      ctx.strokeStyle = GOLD;
      ctx.lineWidth = size * 0.035;
      ctx.beginPath();
      ctx.arc(0, -tall - size * 0.14, size * 0.08, Math.PI, 0);
      ctx.stroke();
    });
  }

  function paintTassel(ctx, r) {
    ctx.strokeStyle = GOLD;
    ctx.lineWidth = r * 0.05;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, r * 0.3);
    ctx.stroke();
    ctx.fillStyle = GOLD;
    ctx.beginPath();
    ctx.arc(0, r * 0.32, r * 0.08, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#d5342c';
    ctx.beginPath();
    for (const spread of [-0.1, -0.05, 0, 0.05, 0.1]) {
      ctx.moveTo(spread * r * 0.4, r * 0.36);
      ctx.lineTo(spread * r, r * 0.86);
    }
    ctx.stroke();
  }

  return {
    resize, step,
    setLedge: (next) => { ledge = next; },
    move(from, to) {
      stirAir(air, from, to);
      if (held) target = to;
    },
    hint: (x, y, onBar) => (!onBar && lanternAt(x, y) ? 'grab' : ''),
    press(x, y, onBar) {
      held = onBar ? null : lanternAt(x, y);
      target = { x, y };
      return !!held;
    },
    release() {
      if (held) limitSpeed(held, THROW_LIMIT);
      held = null;
    },
    recolor(pen, style, light) {
      sprites = TINTS.map(drawBody);
      glow = makeGlow(light ? '#ff9a4d73' : '#ff8a3d66');
    },
    paint(pen) {
      const { ctx } = pen;
      for (const lantern of lanterns) {
        const { r } = lantern;
        const flame = 0.86 + Math.sin(lantern.flame * 7) * 0.06 + Math.sin(lantern.flame * 13.7) * 0.05;
        pen.place(lantern.x, lantern.y, lantern.lean);
        ctx.globalAlpha = flame * (0.6 + lantern.near * 0.4);
        ctx.drawImage(glow, -r * 3, -r * 3, r * 6, r * 6);
        ctx.globalAlpha = 0.72 + lantern.near * 0.28;
        ctx.drawImage(sprites[lantern.tint], -r * 1.2, -r * 1.2, r * 2.4, r * 2.4);
        const dropX = -Math.sin(lantern.lean) * r * 0.86;
        const dropY = Math.cos(lantern.lean) * r * 0.86;
        pen.place(lantern.x + dropX, lantern.y + dropY, lantern.lean + lantern.tassel);
        paintTassel(ctx, r);
      }
      ctx.globalAlpha = 1;
    },
    lanterns: () => lanterns
  };
}