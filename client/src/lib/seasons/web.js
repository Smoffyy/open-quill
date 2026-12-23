import { createAir, stepAir, stirAir, windAt } from './air.js';
import { range } from './motion.js';

const WEB_SIZE = 58;
const SCREEN_WEB_SIZE = 120;
const ROUNDEST_CORNER = 24;
const SPOKES = 6;
const RINGS = 5;
const DROP = [55, 125];
const DROP_SPEED = 34;
const CLIMB_SPEED = 330;
const SCARE = 85;
const REST_SECONDS = [2.5, 6];
const HANG_SECONDS = [9, 20];
const HIDDEN = 4;
const FROM_EDGE = 36;
const BLACK = '#050505';

export default function createWeb({ random = Math.random } = {}) {
  let width = 0;
  let height = 0;
  let air = createAir(1, 1);
  let ledge = null;
  let thread = '';
  let rim = '';
  const spider = { mood: 'hiding', wait: 1.5, length: HIDDEN, goal: 0, angle: 0, swing: 0, stride: 0 };

  const anchor = () => ({ x: ledge.x + ledge.width - FROM_EDGE, y: ledge.y + ledge.height });
  const position = () => {
    const from = anchor();
    return { x: from.x + Math.sin(spider.angle) * spider.length, y: from.y + Math.cos(spider.angle) * spider.length };
  };

  function hide() {
    spider.mood = 'hiding';
    spider.length = HIDDEN;
    spider.wait = range(random, ...REST_SECONDS);
  }

  function stepSpider(dt) {
    const at = position();
    const wind = windAt(air, at.x, at.y).x;
    const reach = Math.max(24, spider.length);
    spider.swing += (-Math.sin(spider.angle) * 420 / reach - spider.swing * 0.7 + wind * 1.4 / reach) * dt;
    spider.angle = Math.max(-1.1, Math.min(1.1, spider.angle + spider.swing * dt));
    if (spider.mood === 'fleeing') {
      spider.length -= CLIMB_SPEED * dt;
      spider.stride += dt * 38;
      if (spider.length <= HIDDEN) hide();
      return;
    }
    if (spider.mood === 'dropping') {
      spider.length = Math.min(spider.goal, spider.length + DROP_SPEED * dt * (1.2 + Math.sin(spider.stride) * 0.8));
      spider.stride += dt * 5;
      if (spider.length < spider.goal) return;
      spider.mood = 'hanging';
      spider.wait = range(random, ...HANG_SECONDS);
      return;
    }
    spider.wait -= dt;
    if (spider.wait > 0) return;
    if (spider.mood === 'hanging') {
      spider.mood = 'fleeing';
      return;
    }
    spider.mood = 'dropping';
    spider.goal = Math.max(HIDDEN, Math.min(range(random, ...DROP), height - ledge.y - ledge.height - 26));
  }

  function webCorner() {
    if (ledge.radius > ROUNDEST_CORNER) return { x: width, y: height, size: Math.min(SCREEN_WEB_SIZE, width * 0.2), down: -1 };
    const inset = ledge.radius * 0.3;
    return { x: ledge.x + ledge.width - inset, y: ledge.y + inset, size: Math.min(WEB_SIZE, ledge.height * 0.62), down: 1 };
  }

  function spokeEnds({ size, down }) {
    return Array.from({ length: SPOKES }, (_, i) => {
      const angle = i / (SPOKES - 1) * Math.PI / 2;
      const long = size * (i % 2 ? 0.86 : 1);
      return { x: -Math.cos(angle) * long, y: Math.sin(angle) * long * down };
    });
  }

  function paintWeb(pen) {
    const { ctx } = pen;
    const corner = webCorner();
    const ends = spokeEnds(corner);
    const wind = windAt(air, corner.x - corner.size / 3, corner.y + corner.size / 3 * corner.down);
    pen.place(corner.x, corner.y);
    ctx.strokeStyle = thread;
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    for (const end of ends) {
      ctx.moveTo(0, 0);
      ctx.lineTo(end.x, end.y);
    }
    for (let ring = 1; ring <= RINGS; ring++) {
      const share = ring / (RINGS + 0.4);
      for (let i = 0; i < ends.length - 1; i++) {
        const a = { x: ends[i].x * share, y: ends[i].y * share };
        const b = { x: ends[i + 1].x * share, y: ends[i + 1].y * share };
        ctx.moveTo(a.x, a.y);
        ctx.quadraticCurveTo((a.x + b.x) * 0.41 + wind.x * 0.03 * share, (a.y + b.y) * 0.41 + wind.y * 0.03 * share, b.x, b.y);
      }
    }
    ctx.stroke();
  }

  function paintLegs(ctx) {
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (const side of [-1, 1]) {
      for (let leg = 0; leg < 4; leg++) {
        const lift = Math.sin(spider.stride + leg * 1.7 + (side > 0 ? 1 : 0)) * 1.5;
        const spread = leg - 1.5;
        ctx.moveTo(side * 2, spread * 1.2);
        ctx.lineTo(side * (7.5 + (leg % 3 ? 1.5 : 0)), spread * 3.4 - 2.6 + lift);
        ctx.lineTo(side * (10 + (leg % 3 ? 1.2 : 0)), spread * 5.2 + 2.5 + lift);
      }
    }
    ctx.strokeStyle = rim;
    ctx.lineWidth = 2.7;
    ctx.stroke();
    ctx.strokeStyle = BLACK;
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }

  function paintSpider(pen) {
    if (spider.length <= HIDDEN) return;
    const { ctx } = pen;
    const from = anchor();
    const at = position();
    pen.place(0, 0);
    ctx.strokeStyle = thread;
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(at.x, at.y);
    ctx.stroke();
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, from.y, from.x * 2, height);
    ctx.clip();
    pen.place(at.x, at.y, -spider.angle);
    paintLegs(ctx);
    ctx.fillStyle = BLACK;
    ctx.strokeStyle = rim;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.ellipse(0, -3, 5, 6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 4.6, 3.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#e8e8e8';
    ctx.beginPath();
    ctx.arc(-1.2, 5.6, 0.8, 0, Math.PI * 2);
    ctx.arc(1.2, 5.6, 0.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  return {
    resize(nextWidth, nextHeight) {
      width = nextWidth;
      height = nextHeight;
      air = createAir(width, height);
    },
    setLedge: (next) => { ledge = next; },
    move(from, to) {
      stirAir(air, from, to);
      if (!ledge || spider.length <= HIDDEN) return;
      const at = position();
      if (Math.hypot(to.x - at.x, to.y - at.y) < SCARE) spider.mood = 'fleeing';
    },
    hint: () => '',
    press: () => false,
    release() {},
    step(dt) {
      stepAir(air, dt);
      if (ledge) stepSpider(dt);
    },
    recolor(pen, style, light) {
      thread = light ? '#5f63707a' : '#cdd2de66';
      rim = light ? BLACK : '#6e6e6e';
    },
    paint(pen) {
      if (!ledge) return;
      paintWeb(pen);
      paintSpider(pen);
    },
    webCorner,
    spider: () => ({ ...spider, at: ledge ? position() : null })
  };
}