import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blocksModel, elapsedShare, isPriced, limitsOf, nextChange, runsOutAt, tightestLimit } from '../src/lib/usage.js';

const HOUR = 3600000;
const window = (patch) => ({ kind: 'window', cap: 1, used: 0.5, left: 0.5, fraction: 0.5, state: 'ok', startsAt: 0, since: 0, resetsAt: 5 * HOUR, ...patch });

test('the run-out time follows the pace so far, and stays quiet when the limit will last', () => {
  assert.equal(runsOutAt(window(), HOUR), 2 * HOUR, 'half gone in an hour leaves one more hour');
  assert.equal(runsOutAt(window(), 3 * HOUR), null, 'it would last past the reset');
  assert.equal(runsOutAt(window(), 60000), null, 'the first minutes say nothing about the pace');
  assert.equal(runsOutAt(window({ used: 0.04, left: 0.96, fraction: 0.04 }), 20 * 60000), null, 'neither does a sliver of usage');
  assert.equal(runsOutAt(window({ state: 'over', left: 0 }), HOUR), null);
  assert.equal(runsOutAt(window({ startsAt: null, since: null, resetsAt: null, used: 0, fraction: 0 }), HOUR), null, 'a window that has not started has no pace');
  assert.equal(runsOutAt(window({ since: HOUR }), 2 * HOUR), 3 * HOUR, 'a reset starts the pace over');
});

test('the now marker sits where the time is, within the bar', () => {
  assert.equal(elapsedShare(window(), 2.5 * HOUR), 0.5);
  assert.equal(elapsedShare(window(), 9 * HOUR), 1);
  assert.equal(elapsedShare(window({ startsAt: null }), HOUR), null);
});

test('only priced models are held back at an enforced limit', () => {
  const paid = { priceIn: 0, priceOut: 5 };
  const over = { enforce: true, state: 'over' };
  assert.equal(blocksModel(over, paid), true);
  assert.equal(blocksModel(over, { priceIn: null, priceOut: null }), false);
  assert.equal(blocksModel(over, { ...paid, kind: 'router' }), false, 'the server decides where a router goes');
  assert.equal(blocksModel({ ...over, enforce: false }, paid), false);
  assert.equal(blocksModel({ ...over, state: 'warn' }, paid), false);
  assert.equal(blocksModel(null, paid), false);
  assert.equal(isPriced(null), false);
});

test('the fuller limit leads, and the next change is the first thing to end', () => {
  const month = { kind: 'month', fraction: 0.7, resetsAt: 90 * HOUR };
  const status = { window: window(), month, boost: { endsAt: 3 * HOUR }, gift: null };
  assert.equal(tightestLimit(status), month);
  assert.deepEqual(limitsOf(status).map(l => l.kind), ['window', 'month']);
  assert.equal(nextChange(status, HOUR), 3 * HOUR);
  assert.equal(nextChange(status, 4 * HOUR), 5 * HOUR);
  assert.equal(nextChange({ window: null, month: null }, 0), null);
});