import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SEASONS, holidayOn, nextDates, seasonById, seasonOn } from '../src/lib/seasons/calendar.js';
import { createAir, stepAir, stirAir, windAt } from '../src/lib/seasons/air.js';
import { surfaceAt } from '../src/lib/seasons/snow/bank.js';
import { barContact } from '../src/lib/seasons/bar.js';
import createSnow from '../src/lib/seasons/snow/index.js';
import createLeaves from '../src/lib/seasons/leaves.js';
import createPetals from '../src/lib/seasons/petals.js';
import createHearts from '../src/lib/seasons/hearts.js';
import createLanterns from '../src/lib/seasons/lanterns.js';
import createFireworks from '../src/lib/seasons/fireworks.js';
import createFog from '../src/lib/seasons/fog.js';
import createWeb from '../src/lib/seasons/web.js';
import { BALL_MAX, HELD_MAX, addBall, createScene, grabBall, releaseBall, setLedge, stepScene, sweepPointer } from '../src/lib/seasons/snow/scene.js';

const LEDGE = { x: 200, y: 300, width: 600, height: 100, radius: 20 };
const FRAME = 1 / 60;

function seeded() {
  let state = 7;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}

function snowyScene(seconds = 30) {
  const scene = createScene(1000, 700, seeded());
  setLedge(scene, { ...LEDGE });
  run(scene, seconds);
  return scene;
}

function run(scene, seconds) {
  for (let t = 0; t < seconds; t += FRAME) stepScene(scene, FRAME);
}

function roll(scene, from, to) {
  const y = LEDGE.y - 7;
  const direction = Math.sign(to - from);
  for (let x = from; (to - x) * direction > 0; x += 4 * direction) {
    sweepPointer(scene, { x, y }, { x: x + 4 * direction, y }, FRAME);
    stepScene(scene, FRAME);
  }
}

const depthAt = (scene, x) => LEDGE.y - surfaceAt(scene.bank, x);

const on = (year, month, day, hidden) => seasonOn(new Date(year, month - 1, day, 12), hidden)?.id || null;

test('each season runs on its own dates', () => {
  assert.equal(on(2026, 12, 1), 'december');
  assert.equal(on(2026, 12, 30), 'december');
  assert.equal(on(2026, 12, 31), 'newyear');
  assert.equal(on(2027, 1, 1), 'newyear');
  assert.equal(on(2027, 1, 2), null);
  assert.equal(on(2027, 2, 14), 'valentines');
  assert.equal(on(2027, 4, 5), 'spring');
  assert.equal(on(2027, 7, 4), null);
  assert.equal(on(2027, 10, 24), null);
  assert.equal(on(2027, 10, 31), 'halloween');
  assert.equal(on(2027, 11, 1), 'autumn');
  assert.equal(on(2027, 11, 30), 'autumn');
});

test('Lunar New Year follows the lunar calendar, from the eve through the seventh day', () => {
  for (const [year, month, day] of [[2026, 2, 17], [2027, 2, 6], [2028, 1, 26], [2029, 2, 13], [2030, 2, 3]]) {
    const first = new Date(year, month - 1, day, 12);
    const { start, end } = nextDates(seasonById('lunar'), new Date(year, 0, 5));
    assert.equal(Math.round((first - start) / 86400000), 1);
    assert.equal(Math.round((end - first) / 86400000), 6);
    assert.equal(holidayOn(first), 'lunar');
  }
});

test('a season an admin switched off gives way to the next one, greeting included', () => {
  assert.equal(on(2026, 12, 31, ['newyear']), null);
  assert.equal(on(2026, 10, 31, ['halloween']), null);
  assert.equal(on(2026, 2, 14, ['valentines']), null);
  assert.equal(holidayOn(new Date(2027, 0, 1), ['newyear']), null);
  assert.equal(holidayOn(new Date(2027, 0, 1)), 'newyear');
  assert.equal(holidayOn(new Date(2026, 11, 25)), 'december');
  assert.equal(holidayOn(new Date(2026, 11, 20)), null);
});

test('every season has an upcoming date range', () => {
  const { start, end } = nextDates(seasonById('newyear'), new Date(2027, 0, 1));
  assert.deepEqual([start.getMonth(), start.getDate(), end.getMonth(), end.getDate()], [11, 31, 0, 1]);
  for (const season of SEASONS) {
    const dates = nextDates(season, new Date(2026, 5, 1));
    assert.ok(dates.start <= dates.end && dates.end - dates.start < 60 * 86400000, season.id);
  }
});

test('snow collects on the composer and levels off', () => {
  const scene = snowyScene(10);
  const early = depthAt(scene, 500);
  run(scene, 40);
  const later = depthAt(scene, 500);
  run(scene, 200);
  assert.ok(early > 4, 'early depth ' + early);
  assert.ok(later > early);
  assert.ok(depthAt(scene, 500) < 40);
});

test('rolling along the bank clears it and grows a ball', () => {
  const scene = snowyScene();
  const before = depthAt(scene, 300);
  roll(scene, 230, 380);
  assert.ok(depthAt(scene, 300) < before / 2);
  const biggest = Math.max(...scene.balls.map(b => b.r));
  assert.ok(biggest > 7 && biggest <= BALL_MAX, 'ball radius ' + biggest);
});

test('a ball that grows too big bursts into the bank', () => {
  const scene = snowyScene(60);
  roll(scene, 230, 780);
  assert.ok(scene.balls.every(b => b.r <= BALL_MAX));
});

test('a thrown ball keeps its speed, falls, and lands as a mound', () => {
  const scene = snowyScene();
  addBall(scene, 400, 150, 14);
  assert.equal(grabBall(scene, 400, 150), true);
  for (let i = 1; i <= 10; i++) {
    sweepPointer(scene, { x: 390 + i * 10, y: 150 }, { x: 400 + i * 10, y: 150 }, FRAME);
    stepScene(scene, FRAME);
  }
  releaseBall(scene);
  const [ball] = scene.balls;
  assert.ok(ball.vx > 200, 'throw speed ' + ball.vx);
  const before = [...scene.bank.depth];
  run(scene, 1.5);
  assert.equal(scene.balls.length, 0);
  assert.ok(Math.max(...scene.bank.depth.map((d, i) => d - before[i])) > 5);
});

function hold(scene, r, from, to, seconds = 1) {
  const ball = addBall(scene, from.x, from.y, r);
  grabBall(scene, from.x, from.y);
  let last = from;
  const frames = Math.round(seconds / FRAME);
  for (let i = 1; i <= frames; i++) {
    const next = { x: from.x + (to.x - from.x) * i / frames, y: from.y + (to.y - from.y) * i / frames };
    sweepPointer(scene, last, next, FRAME);
    stepScene(scene, FRAME);
    last = next;
    const contact = barContact(LEDGE, ball);
    assert.ok(!contact || contact.depth < ball.r * 0.2, 'inside the bar by ' + contact?.depth);
  }
  return ball;
}

test('a held ball cannot be dragged through the composer from any side', () => {
  const above = hold(snowyScene(), 14, { x: 500, y: 150 }, { x: 500, y: 600 }, 0.2);
  assert.ok(above.y < LEDGE.y);
  const below = hold(snowyScene(), 14, { x: 500, y: 600 }, { x: 500, y: 100 }, 0.2);
  assert.ok(below.y > LEDGE.y + LEDGE.height);
  const beside = hold(snowyScene(), 14, { x: 100, y: 350 }, { x: 900, y: 350 }, 0.2);
  assert.ok(beside.x < LEDGE.x);
});

test('dragging a held ball across the snow clears a path and grows it', () => {
  const scene = snowyScene();
  const before = depthAt(scene, 450);
  const ball = hold(scene, 10, { x: 260, y: 240 }, { x: 260, y: 285 }, 0.3);
  const started = ball.r;
  for (let x = 260; x < 600; x += 5) {
    sweepPointer(scene, { x, y: 288 }, { x: x + 5, y: 288 }, FRAME);
    stepScene(scene, FRAME);
  }
  assert.ok(ball.r > started + 5, 'grew from ' + started + ' to ' + ball.r);
  assert.ok(ball.r <= HELD_MAX);
  assert.ok(depthAt(scene, 450) < before / 2);
  assert.equal(scene.held, ball);
});

test('a held ball in the air gathers nothing', () => {
  const ball = hold(snowyScene(), 12, { x: 300, y: 120 }, { x: 700, y: 150 });
  assert.equal(ball.r, 12);
});

test('a ball thrown past the composer leaves the scene', () => {
  const scene = snowyScene();
  addBall(scene, 900, 100, 14);
  run(scene, 3);
  assert.equal(scene.balls.length, 0);
});

test('the bank follows the composer when it moves or changes width', () => {
  const scene = snowyScene();
  const depth = depthAt(scene, 500);
  setLedge(scene, { ...LEDGE, y: 260 });
  assert.ok(Math.abs(260 - surfaceAt(scene.bank, 500) - depth) < 0.01);
  setLedge(scene, { ...LEDGE, y: 260, width: 400 });
  assert.ok(260 - surfaceAt(scene.bank, 400) > depth / 2);
  assert.equal(surfaceAt(scene.bank, 700), null);
});

test('the pointer stirs the air, which curls back around it and dies down', () => {
  const air = createAir(1000, 600);
  stirAir(air, { x: 300, y: 300 }, { x: 700, y: 300 });
  for (let i = 0; i < 30; i++) stepAir(air, FRAME);
  assert.ok(windAt(air, 500, 300).x > 20);
  assert.ok(windAt(air, 500, 460).x < 0);
  for (let i = 0; i < 1200; i++) stepAir(air, FRAME);
  assert.equal(air.calm, true);
});

function staged(create, options = {}) {
  const scene = create({ random: seeded(), ...options });
  scene.resize(1000, 700);
  scene.setLedge({ ...LEDGE });
  return scene;
}

function play(scene, seconds) {
  for (let t = 0; t < seconds; t += FRAME) scene.step(FRAME);
}

test('every scene can be swept, pressed, resized and moved without breaking', () => {
  for (const create of [createSnow, createLeaves, createPetals, createHearts, createLanterns, createFireworks, createFog, createWeb]) {
    const scene = staged(create);
    for (let i = 0; i < 200; i++) {
      const at = { x: 180 + i * 3.3, y: 280 + (i % 40) };
      scene.move({ x: at.x - 12, y: at.y }, at, FRAME);
      scene.hint(at.x, at.y, false);
      if (i % 25 === 0) scene.press(at.x, at.y, false);
      if (i % 25 === 12) scene.release();
      scene.step(FRAME);
    }
    scene.resize(420, 600);
    scene.setLedge({ x: 10, y: 250, width: 400, height: 60, radius: 26 });
    play(scene, 1);
  }
});

test('litter piles up on the bar and stops at its limit', () => {
  for (const create of [createLeaves, createPetals, createHearts]) {
    const scene = staged(create);
    const { resting, capacity } = scene.counts();
    assert.ok(resting > 0 && resting < capacity);
    play(scene, 240);
    const later = scene.counts();
    assert.ok(later.resting > resting);
    assert.ok(later.resting <= capacity + 3, later.resting + ' of ' + capacity);
    assert.ok(later.falling < 120);
  }
});

test('a fast sweep kicks leaves off the pile and a slow one does not', () => {
  const scene = staged(createLeaves);
  play(scene, 60);
  const before = scene.counts().resting;
  scene.move({ x: 400, y: 290 }, { x: 401, y: 290 }, FRAME);
  assert.equal(scene.counts().resting, before);
  scene.move({ x: 350, y: 290 }, { x: 650, y: 290 }, 0.1);
  assert.ok(scene.counts().resting < before - 10);
});

test('a handful of leaves is picked up and thrown', () => {
  const scene = staged(createLeaves);
  play(scene, 60);
  assert.equal(scene.press(500, 288), true);
  assert.ok(scene.counts().held > 3);
  scene.release();
  assert.equal(scene.counts().held, 0);
  assert.equal(scene.press(500, 60) && scene.counts().held > 5, false);
});

test('lanterns rise, never overlap the bar, and can be thrown', () => {
  const scene = staged(createLanterns);
  for (let i = 0; i < 60 * 60; i++) {
    scene.step(FRAME);
    for (const lantern of scene.lanterns()) assert.ok((barContact(LEDGE, lantern)?.depth || 0) < 1);
  }
  const [lantern] = scene.lanterns();
  Object.assign(lantern, { x: 500, y: 150, vx: 0, vy: 0 });
  assert.equal(scene.press(500, 150, true), false);
  assert.equal(scene.press(500, 150, false), true);
  for (let i = 1; i <= 12; i++) {
    scene.move({ x: 490 + i * 10, y: 150 }, { x: 500 + i * 10, y: 150 }, FRAME);
    scene.step(FRAME);
  }
  scene.release();
  assert.ok(lantern.vx > 100, 'speed ' + lantern.vx);
});

test('a click launches a rocket, but not one on the composer', () => {
  const scene = staged(createFireworks);
  assert.equal(scene.press(400, 200, true), false);
  assert.equal(scene.counts().rockets, 0);
  scene.press(400, 200, false);
  assert.equal(scene.counts().rockets, 1);
  play(scene, 2.2);
  assert.ok(scene.counts().sparks > 20);
});

test('midnight on New Year brings the finale once', () => {
  let year = 2026;
  const scene = staged(createFireworks, { now: () => new Date(year, 11, 31) });
  play(scene, 4);
  assert.equal(scene.counts().finale, false);
  year = 2027;
  play(scene, 1);
  assert.equal(scene.counts().finale, true);
  play(scene, 20);
  assert.equal(scene.counts().finale, false);
});

test('the pointer parts the fog and it closes again', () => {
  const scene = staged(createFog);
  scene.move({ x: 380, y: 600 }, { x: 520, y: 600 }, 0.1);
  assert.ok(scene.clearedAt(450, 600) > 0.7);
  assert.ok(scene.clearedAt(900, 600) < 0.05);
  play(scene, 30);
  assert.ok(scene.clearedAt(450, 600) < 0.05);
});

test('the spider comes down on its thread and flees from the pointer', () => {
  const scene = staged(createWeb);
  play(scene, 8);
  const { at, length } = scene.spider();
  assert.ok(length > 40, 'length ' + length);
  scene.move({ x: at.x - 60, y: at.y }, { x: at.x - 40, y: at.y }, FRAME);
  play(scene, 0.6);
  assert.equal(scene.spider().mood, 'hiding');
});

test('the cobweb leaves a very round composer free and uses the screen corner', () => {
  const scene = staged(createWeb);
  assert.ok(scene.webCorner().x < LEDGE.x + LEDGE.width);
  scene.setLedge({ ...LEDGE, height: 52, radius: 26 });
  assert.deepEqual([scene.webCorner().x, scene.webCorner().y], [1000, 700]);
});