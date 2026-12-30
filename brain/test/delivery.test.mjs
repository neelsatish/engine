import assert from 'node:assert/strict';
import { checkInput, deliveryOutcome, instantCommand } from '../instant.mjs';
for (const text of ['select all', 'paste', 'scroll down', 'scroll down one notch', 'scroll down two pages']) {
  assert.ok(checkInput(instantCommand(text, { platform: 'win32' }).steps), text);
}
for (const text of ['click Confirm Atlas', 'open Calculator', 'scroll to the bottom', 'alt tab']) {
  assert.ok(!checkInput(instantCommand(text, { platform: 'win32' })?.steps), text);
}
for (const e of [{ done: ['pasted'] }, { partial: true }, { uncertain: true }]) {
  assert.equal(deliveryOutcome(e), 'unverified');
  assert.equal(deliveryOutcome(e, AbortSignal.abort()), 'stopped');
}
assert.equal(deliveryOutcome({ cancelled: true }), 'stopped');
assert.equal(deliveryOutcome(new Error('No matching window')), null);
const received = receipt => deliveryOutcome(null, null, receipt);
assert.equal(received({}), 'unverified');
assert.equal(received({ status: 'not_sent', inserted: 0 }), 'not_sent');
assert.equal(received({ status: 'not_sent', inserted: 1 }), 'unverified');
assert.equal(received({ status: 'sent', inserted: 4, requested: 4 }), 'unverified');
assert.equal(received({ status: 'verified', inserted: 2, requested: 4 }), 'unverified');
assert.equal(received({ status: 'verified', inserted: 4, requested: 4 }), null);
const { nativeOpenResult, winOpen } = await import('../tools.mjs');
assert.equal(nativeOpenResult(null, { ok: true }), 'opened');
assert.equal(nativeOpenResult(null, { ok: false, missing: true }), 'missing');
assert.equal(nativeOpenResult({ code: 'ENOENT' }), 'missing');
for (const answer of [null, {}, { ok: false }, { missing: true }]) {
  assert.throws(() => nativeOpenResult(null, answer), { uncertain: true });
}
assert.throws(() => nativeOpenResult({ killed: true }, { ok: true }), { uncertain: true });
await assert.rejects(winOpen('Calculator', '', AbortSignal.abort()), { name: 'AbortError' });
