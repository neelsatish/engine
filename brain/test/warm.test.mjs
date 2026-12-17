import test from 'node:test';
import assert from 'node:assert/strict';
import { inertTools, shouldWarm } from '../warm.mjs';

test('warms only after a pause, with history, when idle', () => {
  const now = 10 * 60_000;
  assert.equal(shouldWarm({ now, lastCall: 0, messages: 4, after: 240_000 }), true);
  assert.equal(shouldWarm({ now, lastCall: now - 60_000, messages: 4, after: 240_000 }), false);
  assert.equal(shouldWarm({ now, lastCall: 0, lastWarm: now - 1000, messages: 4, after: 240_000 }), false);
  assert.equal(shouldWarm({ now, lastCall: 0, messages: 0, after: 240_000 }), false);
  assert.equal(shouldWarm({ now, lastCall: 0, messages: 4, busy: true, after: 240_000 }), false);
  assert.equal(shouldWarm({ now, lastCall: 0, messages: 4, after: 0 }), false);
});

test('inert tools keep what the model sees and never run anything', async () => {
  let ran = false;
  const [t] = inertTools([{ name: 'act_in_app', description: 'd', parameters: { p: 1 }, execute: async () => { ran = true; } }]);
  assert.deepEqual([t.name, t.description, t.parameters], ['act_in_app', 'd', { p: 1 }]);
  await t.execute({});
  assert.equal(ran, false);
});
