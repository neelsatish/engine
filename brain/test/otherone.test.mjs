// "The other one" (S13): after a switch or a click by words took the wrong one of several, the next one. The words,
// which window or tab is next (switcher.mjs otherOpen), and which place on screen is next (tools.mjs otherPlace).
// The whole path through the real sidekick is in voicemodes.test.mjs. Run: node test/otherone.test.mjs
import assert from 'node:assert/strict';
import { instantCommand } from '../instant.mjs';
import { windowsWith, pickWindow } from '../operator.mjs';
import { openKey, otherOpen } from '../switcher.mjs';
import { OTHER_MS, otherPlace } from '../tools.mjs';

// ---- the words ----
const OTHER = { other: true, label: 'went to the other one', browserOnly: false };
for (const t of ['the other one', 'The other one.', 'no, the other one', 'No no, the other one!', 'not that one', 'nope, not that one', 'not this one', 'I meant the other one', 'try the other one',
  'wrong one', "that's the wrong one", 'wait, the wrong one', 'engine, the other one']) {
  assert.deepEqual(instantCommand(t, { platform: 'win32' }), OTHER, t);
  assert.deepEqual(instantCommand(t, { platform: 'darwin' }), OTHER, `${t} (any system)`);
}
// Not it: the window before (alt+tab, as it was), a thing to open or click, a longer sentence.
assert.equal(instantCommand('switch to the other one', { platform: 'win32' }).steps[0].key, 'alt+tab');
assert.equal(instantCommand('the other window', { platform: 'win32' }).steps[0].key, 'alt+tab');
for (const t of ['open the other one', 'the other one is better', 'not that one, the blue one', 'which one', 'the other day', 'no']) assert.ok(!instantCommand(t, { platform: 'win32' })?.other, t);
// While the numbers show, a number is still a number.
assert.deepEqual(instantCommand('one', { platform: 'win32', numbers: true }).pick, 1);
assert.deepEqual(instantCommand('the other one', { platform: 'win32', numbers: true }), OTHER);
assert.ok(OTHER_MS >= 20_000 && OTHER_MS <= 120_000);

// ---- every window with the words ----
{
  const list = [{ id: 1, app: 'Chrome', title: 'YouTube - Lofi' }, { id: 2, app: 'Chrome', title: 'Docs' }, { id: 3, app: 'Opera', title: 'Cats - YouTube', min: true }, { id: 4, app: 'Console', title: 'sol' }];
  assert.deepEqual(windowsWith(list, 'YouTube').map((w) => w.id), [1, 3]);
  assert.deepEqual(windowsWith(list, 'the youtube window').map((w) => w.id), [1, 3]);
  assert.deepEqual(windowsWith(list, 'chrome youtube').map((w) => w.id), [1]);
  assert.deepEqual(windowsWith(list, 'con').map((w) => w.id), [], 'whole words only');
  assert.deepEqual(windowsWith(list, 'the window'), [], 'no words to go by: nothing');
  assert.deepEqual(windowsWith(null, 'x'), []);
  // The first of them is the one "switch to" takes.
  assert.equal(pickWindow(list, 'YouTube', { all: true }).id, windowsWith(list, 'YouTube')[0].id);
}

// ---- which is next ----
{
  const wins = [{ id: 1, app: 'Chrome', title: 'YouTube - A' }, { id: 2, app: 'Chrome', title: 'Docs' }, { id: 3, app: 'Opera', title: 'YouTube - B', min: true }];
  const tabs = [{ window: 1, app: 'Chrome', tab: 'YouTube - A', selected: true }, { window: 2, app: 'Chrome', tab: 'YouTube - C' }, { window: 2, app: 'Chrome', tab: 'Docs', selected: true }];
  const asked = [];
  const hands = async (...a) => { asked.push(a.join(' ')); return a[0] === 'windows' ? { windows: wins } : { tabs }; };
  const go = (words, tried, platform = 'win32') => otherOpen(hands, words, tried, { platform });
  // "Switch to YouTube" took window 1. The other ones in turn: the minimised window, then the tab behind another one;
  // window 1's own selected tab is window 1, not a fourth thing.
  let r = await go('YouTube', ['w:1']);
  assert.equal(r.key, 'w:3'); assert.equal(r.w.id, 3); assert.equal(r.tab, undefined);
  assert.deepEqual(asked, ['windows all', 'tabs']);
  r = await go('YouTube', r.tried);
  assert.equal(r.key, 't:2:YouTube - C'); assert.equal(r.w.id, 2); assert.equal(r.tab, 'YouTube - C');
  assert.equal(openKey(r), 't:2:YouTube - C');
  // All three have had a turn: round again, the one shown longest ago first, never the one in front.
  r = await go('YouTube', r.tried);
  assert.equal(r.key, 'w:1'); assert.deepEqual(r.tried, ['w:3', 't:2:YouTube - C', 'w:1']);
  r = await go('YouTube', r.tried);
  assert.equal(r.key, 'w:3');
  // One that closed since is passed over.
  wins.splice(2, 1);
  r = await go('YouTube', ['w:1', 'w:3', 't:2:YouTube - C']);
  assert.equal(r.key, 'w:1');
  // Only one thing has the words: there is no other one.
  assert.equal(await go('Docs', ['w:2']), null);
  assert.equal(await go('Spotify', ['w:9']), null);
  // Off Windows there are no minimised windows or tabs to ask for.
  asked.length = 0;
  assert.equal(await go('Docs', ['w:2'], 'darwin'), null);
  assert.deepEqual(asked, ['windows']);
}
// A tab brought forward is, by the next time, its window's selected tab: the same thing, not another one.
{
  let after = false;
  const hands = async (cmd) => (cmd === 'windows'
    ? { windows: after ? [{ id: 1, app: 'Chrome', title: 'YouTube A' }, { id: 3, app: 'Opera', title: 'YouTube B' }] : [{ id: 3, app: 'Opera', title: 'YouTube B' }, { id: 1, app: 'Chrome', title: 'Docs' }] }
    : { tabs: [{ window: 1, app: 'Chrome', tab: 'Docs', selected: !after }, { window: 1, app: 'Chrome', tab: 'YouTube A', selected: after }] });
  let r = await otherOpen(hands, 'youtube', ['w:3'], { platform: 'win32' });
  assert.equal(r.key, 't:1:YouTube A');
  after = true;
  r = await otherOpen(hands, 'youtube', r.tried, { platform: 'win32' });
  assert.equal(r.key, 'w:3', 'back to the first, not to the window whose tab is already in front');
  r = await otherOpen(hands, 'youtube', r.tried, { platform: 'win32' });
  assert.equal(r.key, 'w:1'); assert.equal(r.tab, undefined);
}
// A window with two tabs that fit: the one shown first, then (after another window) its second tab, which makes that
// window the one in front again; the first tab is then the other one, not the window it now is.
{
  const hands = async (cmd) => (cmd === 'windows' ? { windows: [{ id: 1, app: 'Chrome', title: 'YouTube A' }, { id: 3, app: 'Opera', title: 'YouTube B' }] }
    : { tabs: [{ window: 1, app: 'Chrome', tab: 'YouTube X' }, { window: 1, app: 'Chrome', tab: 'YouTube A', selected: true }] });
  const r = await otherOpen(hands, 'youtube', ['w:1', 'w:3', 't:1:YouTube A'], { platform: 'win32' });
  assert.equal(r.key, 't:1:YouTube X');
  assert.deepEqual(r.tried, ['w:3', 'w:1', 't:1:YouTube X']);
}
// The window list can't be read: it throws (the caller leaves the request to the model).
await assert.rejects(otherOpen(async () => { throw new Error('helper down'); }, 'x', ['w:1']));

// ---- which place on screen is next ----
{
  const a = [100, 100, 40, 12], b = [100, 200, 40, 12], c = [300, 200, 40, 12], d = [100, 300, 40, 12];
  // The helper clicked a (as its control: a bigger box round the words). Next in reading order: b, c, d, then round.
  const control = [90, 94, 80, 24];
  assert.deepEqual(otherPlace([d, c, a, b], control), b);
  assert.deepEqual(otherPlace([a, b, c, d], b, [control]), c);
  assert.deepEqual(otherPlace([a, b, c, d], c, [control, b]), d);
  assert.deepEqual(otherPlace([a, b, c, d], d, [control, b, c]), a, 'after the last, round to the first');
  assert.deepEqual(otherPlace([a, b], b, [a]), a, 'two places: back and forth');
  // Words a few pixels apart on one line are one row, left to right.
  assert.deepEqual(otherPlace([[300, 203, 40, 12], [100, 200, 40, 12]], [100, 200, 40, 12]), [300, 203, 40, 12]);
  // The place clicked no longer shows the words (the page moved on): nothing is clicked.
  assert.equal(otherPlace([b, c], a), null);
  assert.equal(otherPlace([], a), null);
  assert.equal(otherPlace(null, a), null);
  // It is the only place: there is no other one.
  assert.equal(otherPlace([a], control), null);
  // A click found by reading the screen is a small box at the spot: the words there are the same place.
  assert.deepEqual(otherPlace([a, b], [114, 100, 12, 12]), b);
}
console.log('other one ok');
