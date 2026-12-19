import { test } from 'node:test';
import assert from 'node:assert/strict';
import { oledLevel, idleStage, orbitOffset, IDLE_STAGE_MS } from '../src/lib/oled.js';
import { initialPrefs } from '../src/lib/settingsdefaults.js';
import { LAYOUTS } from '../src/lib/layout.js';

test('oledLevel reads the new pref and migrates the old switch', () => {
  assert.equal(oledLevel(null), 'off');
  assert.equal(oledLevel({ oledShift: true }), 'gentle');
  assert.equal(oledLevel({ oledShift: false }), 'off');
  assert.equal(oledLevel({ oledLevel: 'strong', oledShift: false }), 'strong');
  assert.equal(oledLevel({ oledLevel: 'junk', oledShift: true }), 'gentle');
  assert.equal(initialPrefs({ oledShift: true }, LAYOUTS.card).oledLevel, 'gentle');
  assert.equal(initialPrefs({}, LAYOUTS.card).oledLevel, 'off');
});

test('idleStage steps up at each threshold', () => {
  assert.equal(idleStage(0), 0);
  assert.equal(idleStage(IDLE_STAGE_MS[0] - 1), 0);
  assert.equal(idleStage(IDLE_STAGE_MS[0]), 1);
  assert.equal(idleStage(IDLE_STAGE_MS[1]), 2);
});

test('orbitOffset moves only on strong and stays inside its radius', () => {
  for (let m = 0; m < 200; m++) {
    assert.deepEqual(orbitOffset('gentle', m), { x: 0, y: 0 });
    assert.deepEqual(orbitOffset('off', m), { x: 0, y: 0 });
    const { x, y } = orbitOffset('strong', m);
    assert.ok(Math.abs(x) <= 5 && Math.abs(y) <= 5);
  }
  const seen = new Set();
  for (let m = 0; m < 77; m++) seen.add(JSON.stringify(orbitOffset('strong', m)));
  assert.ok(seen.size > 20);
});