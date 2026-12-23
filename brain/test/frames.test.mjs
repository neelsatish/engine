// Change-gated screenshots (frames.mjs): the same picture of the same target in the same request isn't sent again.
// Run: npm test
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { SAME_FOR_MS, createFrameGate } from '../frames.mjs';

let t = 0;
const gate = createFrameGate({ now: () => t });
const a = Buffer.from('picture A'), b = Buffer.from('picture B');
const inspect = (o = {}) => gate.inspect({ key: 42, turn: 1, data: a, bounds: [0, 0, 800, 600], ...o });

const shot = (o) => inspect(o).same;
assert.deepEqual(inspect(), { same: false, hash: createHash('sha256').update(a).digest('hex') });
assert.equal(shot(), true, 'the same again: not sent');
assert.deepEqual(inspect({ data: b }), { same: false, hash: createHash('sha256').update(b).digest('hex') });
assert.equal(shot({ data: b }), true);
assert.equal(shot({ data: b, turn: 2 }), false, 'a new request sends it again');
assert.equal(shot({ data: b, turn: 2, key: 'screen' }), false, 'another target is another picture');
assert.equal(shot({ data: b, turn: 2, key: 'screen', bounds: [0, 0, 800, 601] }), false, 'the window moved or resized');
t += SAME_FOR_MS - 1;
assert.equal(shot({ data: b, turn: 2, key: 'screen', bounds: [0, 0, 800, 601] }), true);
t += 2;
assert.equal(shot({ data: b, turn: 2, key: 'screen', bounds: [0, 0, 800, 601] }), false, 'too old: sent again');
gate.reset();
assert.equal(shot(), false);
console.log('frames: ok');
