// When an update installs by itself (autoupdate.mjs): never while Engine or the computer is in use.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UPDATE_AWAY_MS, UPDATE_QUIET_MS, UPDATE_RETRY_MS, UPDATE_START_MS, UPDATE_TRIES, mayTry, quietLongEnough, triedNow, triesSpent, updateMoment } from '../autoupdate.mjs';

const t0 = 1_000_000;
test('just started and nothing asked yet: it installs at once', () => {
  assert.equal(updateMoment({ now: t0 + 20_000, startedAt: t0 }), 'start');
  assert.equal(updateMoment({ now: t0 + UPDATE_START_MS - 1, startedAt: t0, usedAt: 0 }), 'start');
  assert.equal(updateMoment({ now: t0 + 20_000, startedAt: t0, usedAt: t0 + 5000 }), null, 'something was asked: not in the middle of that');
});

test('later, only once Engine is left alone and nobody is at the keyboard or mouse', () => {
  const now = t0 + 60 * 60_000;
  assert.equal(updateMoment({ now, startedAt: t0, usedAt: now - UPDATE_QUIET_MS, awayMs: UPDATE_AWAY_MS }), 'idle');
  assert.equal(updateMoment({ now, startedAt: t0, usedAt: now - UPDATE_QUIET_MS + 1000, awayMs: 10 * 60_000 }), null, 'asked something a moment ago');
  assert.equal(updateMoment({ now, startedAt: t0, usedAt: now - 10 * 60_000, awayMs: UPDATE_AWAY_MS - 1 }), null, 'someone is typing or moving the mouse');
  assert.equal(updateMoment({ now, startedAt: t0, usedAt: now - 10 * 60_000, awayMs: null }), null, "can't tell whether anyone is there: no");
  assert.equal(updateMoment({ now, startedAt: t0, usedAt: now - 10 * 60_000, awayMs: NaN }), null);
  assert.equal(updateMoment({ now, startedAt: t0, usedAt: 0, awayMs: 5 * 60_000 }), 'idle', 'never used since it started, long ago');
});

test('the helper is only asked once Engine has been quiet long enough', () => {
  assert.equal(quietLongEnough({ now: t0 + UPDATE_QUIET_MS, startedAt: t0 }), true);
  assert.equal(quietLongEnough({ now: t0 + UPDATE_QUIET_MS - 1, startedAt: t0 }), false);
  assert.equal(quietLongEnough({ now: t0 + 10 * UPDATE_QUIET_MS, startedAt: t0, usedAt: t0 + 10 * UPDATE_QUIET_MS - 5 }), false);
});

test('a version is tried a few times at most, also across restarts: no restart loop', () => {
  const v = '0.2.48';
  assert.equal(mayTry(undefined, v, t0), true, 'never tried');
  let tried = triedNow(undefined, v, t0);
  assert.deepEqual(tried, { version: v, at: t0, n: 1 });
  // Engine restarted and is still the old version: the same record comes back from the settings.
  assert.equal(mayTry(tried, v, t0 + 30_000), false, 'not again right after the restart');
  assert.equal(mayTry(tried, v, t0 + UPDATE_RETRY_MS - 1), false);
  assert.equal(mayTry(tried, v, t0 + UPDATE_RETRY_MS), true, 'once more, later');
  for (let i = 2; i <= UPDATE_TRIES; i++) tried = triedNow(tried, v, t0 + i * UPDATE_RETRY_MS);
  assert.equal(tried.n, UPDATE_TRIES);
  assert.equal(triesSpent(tried, v), true);
  assert.equal(mayTry(tried, v, t0 + 1000 * UPDATE_RETRY_MS), false, 'never again for this version');
  // The next version starts afresh.
  assert.equal(mayTry(tried, '0.2.49', t0), true);
  assert.equal(triesSpent(tried, '0.2.49'), false);
  assert.deepEqual(triedNow(tried, '0.2.49', t0 + 5), { version: '0.2.49', at: t0 + 5, n: 1 });
});

test('a broken record in the settings never blocks updates or throws', () => {
  for (const bad of [null, 'x', 7, true, {}, { version: '0.2.48' }, { version: '0.2.48', n: 'many' }, { version: '0.2.48', n: -2, at: 1 }]) {
    assert.equal(mayTry(bad, '0.2.48', t0), true, JSON.stringify(bad));
    assert.equal(triesSpent(bad, '0.2.48'), false);
    assert.equal(triedNow(bad, '0.2.48', t0).n, 1);
  }
  // A clock that was set back (the last try looks like the future) doesn't lock it out.
  assert.equal(mayTry({ version: '0.2.48', at: t0 + 10 * UPDATE_RETRY_MS, n: 1 }, '0.2.48', t0), true);
  assert.equal(mayTry({ version: '0.2.48', at: 'when', n: 1 }, '0.2.48', t0), true);
});
