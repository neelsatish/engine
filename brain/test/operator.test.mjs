// The operator lane (operator.mjs): one short line per action, run as written; a fresh look after lines that don't
// finish the task; done ends it; handoff (or nothing runnable) goes to the full agent. Run: npm test
import assert from 'node:assert/strict';
import { OP_TURNS, OP_TURNS_MAX, changeNote, onceOnly, opContent, opLabel, operatorSystem, parseOpLine, pickWindow, runOperator, screenChanged, wholeCommand } from '../operator.mjs';
import { createLineRunner } from '../streamact.mjs';

const step = (l) => parseOpLine(l)?.step;
assert.deepEqual(step('click "Sign in"'), { do: 'click_text', text: 'Sign in' });
assert.deepEqual(step('click #12'), { do: 'click', id: 12 });
assert.deepEqual(step('click 412 220'), { do: 'click_at', x: 412, y: 220 });
assert.deepEqual(step('right "Copy link"'), { do: 'click_text', text: 'Copy link', button: 'right' });
assert.deepEqual(step('right 10 20'), { do: 'click_at', x: 10, y: 20, button: 'right' });
assert.deepEqual(step('point "the play button on the video"'), { do: 'click_on', what: 'the play button on the video' });
assert.deepEqual(step('fill "Search" "lofi beats"'), { do: 'fill', field: 'Search', text: 'lofi beats' });
assert.deepEqual(step('fill #4 "a \\"quoted\\" word"'), { do: 'fill', id: 4, text: 'a "quoted" word' });
assert.deepEqual(step('choose "Size" "Large"'), { do: 'choose', field: 'Size', option: 'Large' });
assert.deepEqual(step('type "hi\\nthere"'), { do: 'type', text: 'hi\nthere' });
assert.deepEqual(step('key ctrl+T'), { do: 'key', key: 'ctrl+t' });
assert.deepEqual(step('key w 2'), { do: 'key', key: 'w', hold: 2 });
assert.deepEqual(step('scroll down 5'), { do: 'scroll', direction: 'down', amount: 5 });
assert.deepEqual(step('drag 1 2 3 4'), { do: 'drag', x: 1, y: 2, to_x: 3, to_y: 4 });
assert.deepEqual(step('wait 9'), { do: 'wait', seconds: 1.5 }, 'waits stay short');
assert.deepEqual(step('open "Discord"'), { do: 'open', target: 'Discord' });
assert.deepEqual(step('- click "OK"'), { do: 'click_text', text: 'OK' }, 'a list marker is forgiven');
assert.deepEqual(parseOpLine('done "played it"'), { done: true });
assert.deepEqual(parseOpLine('handoff'), { handoff: true });
for (const bad of ['Sure, here you go:', 'click', 'click ""', 'scroll sideways', 'run "rm -rf"', 'key $(evil)', 'fill "a"']) {
  assert.equal(parseOpLine(bad), null, `not a command: ${bad}`);
}
assert.equal(opLabel(step('fill "Search" "cats"')), 'fill "Search" "cats"');
assert.ok(operatorSystem('Neel', { pointer: true }).includes('point "description"'));
assert.ok(!operatorSystem('Neel').includes('point "description"'), 'no pointer line without GPU mode');
assert.equal(operatorSystem('Neel'), operatorSystem('Neel'), 'fixed text, so it stays cached');
{
  const c = opContent({ user: 'Neel', words: 'play it', controls: 'x'.repeat(9000), caption: 'cap', images: [{ type: 'image' }], did: ['click "A"'], error: 'boom', look: 2 });
  assert.equal(c.length, 2);
  assert.ok(c[0].text.includes('Done so far: click "A"') && c[0].text.includes('failed: boom') && c[0].text.length < 7000);
}

// A scripted model: each look gets the next reply, streamed in small pieces.
function scripted(replies) {
  const seen = [];
  return {
    seen,
    stream: async ({ content, onText }) => {
      seen.push(content[0].text);
      const r = replies.shift() ?? 'handoff\n';
      for (let i = 0; i < r.length; i += 5) { onText(r.slice(i, i + 5)); await new Promise((res) => setTimeout(res, 0)); }
      return r;
    },
  };
}
const look = async () => ({ controls: '#1 button "Play"', caption: 'front window', images: [] });

{ // One look: lines run as written, done ends it.
  const ran = [], m = scripted(['click "Play"\nkey f\ndone\n']);
  const r = await runOperator({ look, stream: m.stream, run: async (s) => { ran.push(opLabel(s)); return 'ok'; }, createLineRunner, user: 'Neel', words: 'play the video fullscreen' });
  assert.equal(r.outcome, 'done');
  assert.deepEqual(ran, ['click "Play"', 'key f']);
  assert.equal(r.looks, 1);
  assert.ok(r.first != null);
}
{ // No done: a fresh look, told what was done, then done.
  const ran = [], m = scripted(['open "https://youtube.com"\n', 'fill "Search" "lofi"\nkey return\ndone\n']);
  const r = await runOperator({ look, stream: m.stream, run: async (s) => { ran.push(s.do); return 'ok'; }, createLineRunner, user: 'Neel', words: 'search lofi on youtube' });
  assert.equal(r.outcome, 'done');
  assert.deepEqual(ran, ['open', 'fill', 'key']);
  assert.ok(m.seen[1].includes('Done so far: open "https://youtube.com"'));
}
{ // A failed step: the rest of that look doesn't run; the next look hears why.
  const ran = [], m = scripted(['click "Nope"\nclick "After"\n', 'click 5 5\ndone\n']);
  const r = await runOperator({ look, stream: m.stream, run: async (s) => { if (s.text === 'Nope') throw new Error('no visible text'); ran.push(opLabel(s)); return 'ok'; }, createLineRunner, user: 'Neel', words: 'click nope' });
  assert.equal(r.outcome, 'done');
  assert.deepEqual(ran, ['click 5 5']);
  assert.ok(m.seen[1].includes('failed: click "Nope": no visible text'));
}
{ // Handoff: nothing runs, the agent takes it.
  const m = scripted(['handoff\nclick "x"\n']);
  const r = await runOperator({ look, stream: m.stream, run: async () => assert.fail('nothing runs'), createLineRunner, user: 'Neel', words: 'email Ana' });
  assert.equal(r.outcome, 'handoff');
  assert.deepEqual(r.did, []);
}
{ // Prose instead of commands: handed off, never guessed at.
  const m = scripted(['I would click the button.\n']);
  const r = await runOperator({ look, stream: m.stream, run: async () => assert.fail('nothing runs'), createLineRunner, user: 'Neel', words: 'click it' });
  assert.equal(r.outcome, 'handoff');
}
{ // Never more looks than OP_TURNS.
  const m = scripted(Array.from({ length: 10 }, () => 'scroll down\n'));
  let n = 0;
  const r = await runOperator({ look, stream: m.stream, run: async () => { n++; return 'ok'; }, createLineRunner, user: 'Neel', words: 'scroll to the end' });
  assert.equal(r.outcome, 'handoff');
  assert.equal(r.looks, OP_TURNS);
  assert.equal(n, OP_TURNS);
}
{ // Stop: nothing more runs.
  const ctl = new AbortController(), m = scripted(['click "A"\nclick "B"\n']);
  const ran = [];
  const r = await runOperator({ look, stream: m.stream, run: async (s) => { ran.push(s.text); ctl.abort(); return 'ok'; }, createLineRunner, signal: ctl.signal, user: 'Neel', words: 'x' });
  assert.equal(r.outcome, 'stopped');
  assert.deepEqual(ran, ['A']);
}
{ // The model call fails: handed off with what was done.
  const r = await runOperator({ look, stream: async () => { throw new Error('rate limited'); }, run: async () => 'ok', createLineRunner, user: 'Neel', words: 'x' });
  assert.equal(r.outcome, 'handoff');
  assert.match(r.error, /rate limited/);
}

// ---- Batch 2 (2026-12-18 audit, F7 and S9): a silent look is cut, a stuck run gets the stronger model, a run that
// keeps moving gets more looks ----
{ // A model call that writes nothing is cut after firstWithin, and the assistant takes over with why.
  const logs = [], t0 = Date.now();
  let cut = false;
  const r = await runOperator({ look, firstWithin: 60, stream: ({ signal }) => new Promise((_, no) => signal.addEventListener('abort', () => { cut = true; no(new Error('aborted')); })), run: async () => assert.fail('nothing runs'), createLineRunner, user: 'Neel', words: 'click play', log: (k, d) => logs.push(d) });
  assert.equal(r.outcome, 'handoff');
  assert.match(r.error, /no answer from the model/);
  assert.ok(cut, "the look's own call was cancelled");
  assert.ok(Date.now() - t0 < 1500, 'well before the 20 s limit');
  assert.equal(logs[0].silent, true);
}
{ // A stream that ignores its signal can't hold the run either.
  const r = await runOperator({ look, firstWithin: 40, stream: () => new Promise(() => {}), run: async () => 'ok', createLineRunner, user: 'Neel', words: 'click play' });
  assert.equal(r.outcome, 'handoff');
}
{ // Words in time: never cut, however long the rest takes; 0 turns the limit off.
  const slow = async ({ onText }) => { onText('click "Play"\n'); await new Promise((r) => setTimeout(r, 120)); onText('done\n'); };
  const r = await runOperator({ look, firstWithin: 60, stream: slow, run: async () => 'ok', createLineRunner, user: 'Neel', words: 'click play' });
  assert.equal(r.outcome, 'done');
  const late = async ({ onText }) => { await new Promise((r) => setTimeout(r, 90)); onText('click "Play"\ndone\n'); };
  assert.equal((await runOperator({ look, firstWithin: 0, stream: late, run: async () => 'ok', createLineRunner, user: 'Neel', words: 'click play' })).outcome, 'done');
}
{ // The user's stop during a silent call is a stop, not a handoff.
  const ctl = new AbortController();
  setTimeout(() => ctl.abort(), 20);
  const r = await runOperator({ look, firstWithin: 500, signal: ctl.signal, stream: ({ signal }) => new Promise((_, no) => signal.addEventListener('abort', () => no(new Error('aborted')))), run: async () => 'ok', createLineRunner, user: 'Neel', words: 'x' });
  assert.equal(r.outcome, 'stopped');
}
{ // From look 3, a look after a failed command goes to the stronger model; clean looks and early ones never do.
  const strongAt = [], logs = [];
  const replies = ['click "A"\n', 'click "Nope"\n', 'click "B"\ndone\n'];
  let i = 0;
  const stream = async ({ onText, strong }) => { strongAt.push(!!strong); onText(replies[i++]); };
  const r = await runOperator({ look, stream, run: async (s) => { if (s.text === 'Nope') throw new Error('no visible text'); return 'ok'; }, createLineRunner, user: 'Neel', words: 'do the thing', log: (k, d) => logs.push(d) });
  assert.equal(r.outcome, 'done');
  assert.deepEqual(strongAt, [false, false, true]);
  assert.equal(logs[2].strong, true);
  assert.equal(logs[0].strong, undefined);
}
{ // A failure on look 1: look 2 is still the fast model (most are fixed by one more look).
  const strongAt = [], replies = ['click "Nope"\n', 'click "B"\ndone\n'];
  let i = 0;
  await runOperator({ look, stream: async ({ onText, strong }) => { strongAt.push(!!strong); onText(replies[i++]); }, run: async (s) => { if (s.text === 'Nope') throw new Error('no'); return 'ok'; }, createLineRunner, user: 'Neel', words: 'x' });
  assert.deepEqual(strongAt, [false, false]);
}
{ // Still moving at the last look (each ran something new, nothing failed): a few more looks, up to OP_TURNS_MAX.
  const m = scripted(['click "1"\n', 'click "2"\n', 'click "3"\n', 'click "4"\n', 'click "5"\ndone\n']);
  const r = await runOperator({ look, stream: m.stream, run: async () => 'ok', createLineRunner, user: 'Neel', words: 'go through the setup' });
  assert.equal(r.outcome, 'done');
  assert.equal(r.looks, 5);
  assert.ok(m.seen[4].includes('This is look 5 of 5.'));
  const long = scripted(Array.from({ length: 12 }, (_, k) => `click "${k}"\n`));
  const r2 = await runOperator({ look, stream: long.stream, run: async () => 'ok', createLineRunner, user: 'Neel', words: 'keep going' });
  assert.equal(r2.outcome, 'handoff');
  assert.equal(r2.looks, OP_TURNS_MAX);
}
{ // Not moving at look 4 (its command failed): the assistant takes over there, as before.
  const m = scripted(['click "1"\n', 'click "2"\n', 'click "3"\n', 'click "Nope"\n', 'done\n']);
  const r = await runOperator({ look, stream: m.stream, run: async (s) => { if (s.text === 'Nope') throw new Error('no'); return 'ok'; }, createLineRunner, user: 'Neel', words: 'x' });
  assert.equal(r.outcome, 'handoff');
  assert.equal(r.looks, OP_TURNS);
}

// ---- Batch 1 (2026-12-18 audit): finishing on the first look, no repeats, short-term memory, timings ----

// The prompt shows whole replies that end with done in the same look, and stays fixed text.
{
  const sys = operatorSystem('Neel');
  assert.match(sys, /"close this tab"\nkey ctrl\+w\ndone\n/);
  assert.match(sys, /"switch to YouTube"\nswitch "YouTube"\ndone\n/);
  assert.match(sys, /Recent commands/);
  assert.ok(!sys.includes('${'), 'no unfilled placeholder');
}
// What a look is told: the commands just before this one, and what its own commands changed.
{
  const c = opContent({ user: 'Neel', words: 'do that again', recent: [{ words: 'switch to YouTube', did: 'switch "YouTube"' }, { words: 'pause', did: 'paused the video' }] })[0].text;
  assert.ok(c.startsWith('Recent commands, oldest first: "switch to YouTube" → switch "YouTube" | "pause" → paused the video\n\nNeel said: "do that again"'), c);
  assert.ok(!opContent({ user: 'Neel', words: 'x' })[0].text.includes('Recent commands'), 'nothing recent: no line');
  const d = opContent({ user: 'Neel', words: 'x', did: ['key ctrl+w'], change: 'Since then the front window changed from "A" to "B".' })[0].text;
  assert.ok(d.includes('Done so far: key ctrl+w. Since then the front window changed from "A" to "B".'));
}
// What changed between two looks.
{
  const a = { front: 'Opera — YouTube', controls: '#1 button "Play"' };
  assert.equal(screenChanged(a, { ...a }), false);
  assert.equal(changeNote(a, { ...a }), null, 'nothing visible changed: nothing is said (a media key changes nothing listed)');
  assert.equal(screenChanged(a, { front: 'Opera — Gmail', controls: 'x' }), true);
  assert.equal(changeNote(a, { front: 'Opera — Gmail', controls: 'x' }), 'Since then the front window changed from "Opera — YouTube" to "Opera — Gmail".');
  assert.equal(changeNote(a, { front: 'Opera — YouTube', controls: '#1 button "Pause"' }), 'Since then the front window ("Opera — YouTube") shows something different.');
  assert.equal(screenChanged(null, a), false);
  assert.equal(screenChanged(a, { front: null, controls: null }), false, 'a look that read nothing proves no change');
}
// Commands never meant twice in a row.
{
  for (const l of ['key ctrl+w', 'key alt+tab', 'key playpause', 'key k', 'switch "YouTube"', 'open "Discord"', 'window max']) assert.ok(onceOnly(step(l)), l);
  for (const l of ['scroll down', 'click "Next"', 'key tab', 'key down', 'key return', 'type "a"', 'key w 2', 'fill "Search" "x"']) assert.ok(!onceOnly(step(l)), l);
}
// One command that plainly is the whole request.
{
  assert.ok(wholeCommand('switch to YouTube', step('switch "YouTube"')));
  assert.ok(wholeCommand('Hey Engine, switch back to the Opera window please.', step('switch "Opera"')));
  assert.ok(wholeCommand('open Discord', step('open "Discord"')));
  assert.ok(wholeCommand('bring up Spotify', step('switch "Spotify"')));
  assert.ok(wholeCommand('maximize this window', step('window max')));
  assert.ok(wholeCommand('minimise it', step('window min')));
  assert.ok(!wholeCommand('maximize this window', step('window min')), 'not what was asked');
  assert.ok(!wholeCommand('open the settings in Discord', step('open "Discord"')), 'more was named than the command covers');
  assert.ok(!wholeCommand('open Discord and go to general', step('open "Discord"')), 'two things');
  assert.ok(!wholeCommand('open settings', step('switch "Discord"')), 'the verb must fit the command');
  assert.ok(!wholeCommand('switch to YouTube', step('key alt+tab')));
  assert.ok(!wholeCommand('click play', step('click "Play"')), 'clicks are never assumed to be the whole of it');
  assert.ok(!wholeCommand('open my downloads folder', step('open "~/Downloads"')));
  assert.ok(!wholeCommand('', step('open "x"')));
}
{ // The look after its own commands is asked to wait for the screen to settle; the first never is.
  const asked = [], m = scripted(['click "Next"\n', 'click "Finish"\ndone\n']);
  const r = await runOperator({ look: async (o) => { asked.push(o); return look(); }, stream: m.stream, run: async () => 'ok', createLineRunner, user: 'Neel', words: 'finish the setup' });
  assert.equal(r.outcome, 'done');
  assert.deepEqual(asked, [{ settle: false }, { settle: true }]);
}
{ // A failed command also changed things, maybe: the next look settles too.
  const asked = [], m = scripted(['click "Nope"\n', 'done\n']);
  await runOperator({ look: async (o) => { asked.push(o.settle); return look(); }, stream: m.stream, run: async () => { throw new Error('no visible text'); }, createLineRunner, user: 'Neel', words: 'click nope' });
  assert.deepEqual(asked, [false, true]);
}
{ // The same once-only command again on the next look: it already ran. The run ends as done; the tab count is 1.
  const ran = [], logs = [], m = scripted(['key ctrl+w\n', 'key ctrl+w\n', 'key ctrl+w\n']);
  const r = await runOperator({ look, stream: m.stream, run: async (s) => { ran.push(opLabel(s)); return 'ok'; }, createLineRunner, user: 'Neel', words: 'close the tab I was just on', log: (k, d) => logs.push(d) });
  assert.equal(r.outcome, 'done');
  assert.deepEqual(ran, ['key ctrl+w'], 'not pressed again');
  assert.equal(r.looks, 2);
  assert.equal(logs[1].repeated, 'key ctrl+w');
  assert.equal(logs[1].done, true);
}
{ // A repeat that can be meant (scrolling on, the next page of a form) still runs.
  const ran = [], m = scripted(['scroll down\n', 'scroll down\n', 'click "Next"\n', 'click "Next"\ndone\n']);
  const r = await runOperator({ look, stream: m.stream, run: async (s) => { ran.push(opLabel(s)); return 'ok'; }, createLineRunner, user: 'Neel', words: 'scroll to the form and go through it' });
  assert.equal(r.outcome, 'done');
  assert.deepEqual(ran, ['scroll down', 'scroll down', 'click "Next"', 'click "Next"']);
}
{ // A once-only command later in a look, or one the look before didn't run, is not a repeat.
  const ran = [], m = scripted(['key ctrl+t\n', 'fill "Search" "x"\nkey ctrl+t\ndone\n']);
  const r = await runOperator({ look, stream: m.stream, run: async (s) => { ran.push(opLabel(s)); return 'ok'; }, createLineRunner, user: 'Neel', words: 'open two tabs and search x in the first' });
  assert.deepEqual(ran, ['key ctrl+t', 'fill "Search" "x"', 'key ctrl+t']);
  assert.equal(r.outcome, 'done');
}
{ // One command that is plainly the whole request ends the run, though the model left done for another look.
  const logs = [], m = scripted(['switch "YouTube"\n', 'done\n']);
  const r = await runOperator({ look, stream: m.stream, run: async () => 'ok', createLineRunner, user: 'Neel', words: 'switch to youtube', log: (k, d) => logs.push(d) });
  assert.equal(r.outcome, 'done');
  assert.equal(r.looks, 1, 'no second model call');
  assert.equal(m.seen.length, 1);
  assert.equal(logs[0].whole, true);
}
{ // Not when it failed, and not when more was asked.
  const m = scripted(['switch "YouTube"\n', 'handoff\n']);
  const r = await runOperator({ look, stream: m.stream, run: async () => { throw new Error('no such window'); }, createLineRunner, user: 'Neel', words: 'switch to youtube' });
  assert.equal(r.looks, 2, 'a failed switch gets another look');
  const m2 = scripted(['open "Discord"\n', 'click "general"\ndone\n']);
  const r2 = await runOperator({ look, stream: m2.stream, run: async () => 'ok', createLineRunner, user: 'Neel', words: 'open Discord and go to general' });
  assert.equal(r2.looks, 2);
  assert.equal(r2.outcome, 'done');
}
{ // The second look hears what the first one's commands changed, and gets the recent commands.
  const shots = [{ front: 'Opera — YouTube', controls: '#1 button "Play"' }, { front: 'Opera — Gmail', controls: '#1 link "Inbox"' }];
  const m = scripted(['key ctrl+tab\n', 'done\n']);
  await runOperator({ look: async () => ({ ...shots.shift(), caption: 'c', images: [] }), stream: m.stream, run: async () => 'ok', createLineRunner, user: 'Neel', words: 'go to my email tab', recent: [{ words: 'pause', did: 'paused the video' }] });
  assert.ok(m.seen[0].includes('Recent commands, oldest first: "pause" → paused the video'));
  assert.ok(!m.seen[0].includes('Since then'));
  assert.ok(m.seen[1].includes('Done so far: key ctrl+tab. Since then the front window changed from "Opera — YouTube" to "Opera — Gmail".'), m.seen[1]);
}
{ // Each look's timings are split in the log: the look, the model's first piece and its last, the commands.
  const logs = [], m = scripted(['click "Play"\ndone\n']);
  const stream = async (o) => { o.onProcess({ warm: true, ms: 12 }); return m.stream(o); };
  await runOperator({ look, stream, run: async () => { await new Promise((r) => setTimeout(r, 15)); return 'ok'; }, createLineRunner, user: 'Neel', words: 'play', log: (k, d) => logs.push([k, d]) });
  const [k, d] = logs[0];
  assert.equal(k, 'operator_look');
  for (const f of ['ms', 'seen', 'firstText', 'model', 'act']) assert.equal(typeof d[f], 'number', f);
  assert.ok(d.act >= 10 && d.ms >= d.act, JSON.stringify(d));
  assert.equal(d.warm, true); assert.equal(d.start, 12);
  assert.deepEqual(d.lines, ['click "Play"']);
}
{ // An instant "switch to X" needs every word to be in the window's app or title.
  const list = [{ id: 1, app: 'Claude', title: 'Engine — Claude' }, { id: 3, app: 'Opera GX Internet Browser', title: 'building a second brain - YouTube - Opera' }];
  assert.equal(pickWindow(list, 'YouTube', { all: true }).id, 3);
  assert.equal(pickWindow(list, 'the Claude app', { all: true }).id, 1);
  assert.equal(pickWindow(list, 'YouTube music', { all: true }), null, 'one word missing: not sure enough');
  assert.equal(pickWindow(list, 'YouTube music').id, 3, 'the operator\'s own switch still takes the best match');
  assert.equal(pickWindow(list, 'the window', { all: true }), null, 'no words to go by');
}
{
  const partial = { id: 1, app: 'Chrome', title: 'Notebook' };
  const full = { id: 2, app: 'Chrome', title: 'Notes' };
  const later = { get title() { assert.fail('scanned past the winning window'); } };
  for (const all of [true, false]) {
    assert.equal(pickWindow([partial, full, later], 'Chrome Notes', { all }), full);
    assert.equal(pickWindow([later], 'the window', { all }), null);
    assert.equal(pickWindow([partial], 'Chrome Notes', { all }), all ? null : partial);
  }
  assert.equal(pickWindow([partial, full], 'note', { all: true }), null);
  assert.equal(pickWindow([partial, full], 'note'), partial, 'loose matches still use substrings');
}
console.log('operator ok');

// Worked out ahead (createAhead): lines written while they were still talking run when the command starts; the rest
// streams in after them; nothing runs before attach.
{
  const { createAhead } = await import('../operator.mjs');
  let push, finish;
  const a = createAhead({ words: 'play it', start: (onText) => { push = onText; return new Promise((res) => { finish = res; }); } });
  push('click "Pl'); push('ay"\n');
  const ran = [];
  const m = scripted(['done\n']);
  const p = runOperator({ look: async () => assert.fail('no new look for the first'), stream: m.stream, run: async (s) => { ran.push(opLabel(s)); return 'ok'; }, createLineRunner, user: 'Neel', words: 'play it', ahead: a });
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(ran, ['click "Play"'], 'what was written ahead runs at once');
  push('key f\ndone\n'); finish();
  const r = await p;
  assert.equal(r.outcome, 'done');
  assert.deepEqual(ran, ['click "Play"', 'key f']);
  assert.equal(m.seen.length, 0, 'no second model call');
}
{ // The ahead call failed before anything ran: a normal look instead.
  const { createAhead } = await import('../operator.mjs');
  const a = createAhead({ words: 'x', start: async () => { throw new Error('boom'); } });
  await new Promise((r) => setTimeout(r, 0));
  const ran = [], m = scripted(['click "OK"\ndone\n']);
  const r = await runOperator({ look, stream: m.stream, run: async (s) => { ran.push(opLabel(s)); return 'ok'; }, createLineRunner, user: 'Neel', words: 'x', ahead: a });
  assert.equal(r.outcome, 'done');
  assert.deepEqual(ran, ['click "OK"']);
}
{ // voicecmd's preview: a whole command still being said is offered ahead; half a command isn't.
  const { createEarlyVoice } = await import('../voicecmd.mjs');
  const seen = [], timers = [];
  const ev = createEarlyVoice({ start: () => {}, preview: (t) => seen.push(t), timer: (fn) => { timers.push(fn); return timers.length; }, clear: () => {} });
  ev.listening();
  ev.partial('click the');
  ev.partial('click the play button');
  assert.deepEqual(seen, ['click the play button']);
  ev.partial('what is this');
  assert.deepEqual(seen, ['click the play button'], 'not a question');
}
console.log('operator ahead ok');
{ // switch "words": the open window with the most of those words.
  const { pickWindow } = await import('../operator.mjs');
  assert.deepEqual(parseOpLine('switch "YouTube"').step, { do: 'switch', target: 'YouTube' });
  const list = [{ id: 1, app: 'Claude', title: 'Engine — Claude' }, { id: 2, app: 'Opera GX Internet Browser', title: 'GX Corner - Opera' }, { id: 3, app: 'Opera GX Internet Browser', title: 'building a second brain - YouTube - Opera' }];
  assert.equal(pickWindow(list, 'the YouTube window').id, 3);
  assert.equal(pickWindow(list, 'Opera second brain').id, 3);
  assert.equal(pickWindow(list, 'Opera').id, 2, 'a tie goes to the window nearer the front');
  assert.equal(pickWindow(list, 'Spotify'), null);
  assert.ok(opContent({ user: 'N', words: 'x', windows: 'Opera — YouTube' })[0].text.includes('Open windows, front first: Opera — YouTube'));
}
console.log('operator switch ok');

{
  assert.deepEqual(parseOpLine('window max').step, { do: 'window', how: 'max' });
  assert.deepEqual(parseOpLine('window minimise').step, { do: 'window', how: 'min' });
  assert.deepEqual(parseOpLine('window restore').step, { do: 'window', how: 'restore' });
  console.log('operator window ok');
}

// Controls over the size limit: the ones that fit the words, then things to click, are kept, in the list's own order.
{
  const { fitControls, changeNote } = await import('../operator.mjs');
  const lines = ['Opera: YouTube', ...Array.from({ length: 300 }, (_, i) => `${i + 1} text "Some long paragraph number ${i + 1}"`), '301 button "Subscribe"', '302 link "Shorts"'];
  const all = lines.join('\n');
  assert.equal(fitControls(all, 'click subscribe', 1e6), all, 'short enough: untouched');
  const cut = fitControls(all, 'click subscribe', 1000);
  assert.ok(cut.length < 1100);
  assert.ok(cut.startsWith('Opera: YouTube\n'));
  assert.ok(cut.indexOf('301 button') > 0 && cut.indexOf('302 link') > cut.indexOf('301 button'));
  // A click after which nothing is different is said; a key or a scroll isn't.
  const w = { front: 'A', controls: 'x' };
  assert.match(changeNote(w, { ...w }, ['click "Save"']), /did nothing/);
  assert.equal(changeNote(w, { ...w }, ['scroll down']), null);
}

// "Click the X button" with exactly one X to press in the window's list: no model. Anything less certain: the model.
{
  const { sureClick } = await import('../operator.mjs');
  const list = ['Opera: Stream', '1 text field "Search" = "x" (focused)', '2 button "Close stream"', '3 link "Settings"', '4 button "Settings"', '5 button "Play (k)"', '6 button "Subscribe to Lofi Girl."',
    '7 button "Reply"', '8 button "Reply"', '9 button "Close"', '10 statictext "Kick"', '11 button "Kick"', '12 button "Time out…"', '13 button "Say "hi" back"', '14 checkbox "Remember me" (focused)',
    'Further down (draw or click_text with their text scrolls to them): 15 "Donate"', 'Text on screen: 16 button "Fake"'].join('\n');
  const at = (t) => sureClick(t, list)?.match(/#(\d+)\ndone\n$/)?.[1] ?? null;
  for (const [said, id] of [['Click the close stream button.', '2'], ['No, you can you can left click the kick button.', '11'], ['click the settings link', '3'], ['click on the settings button please', '4'],
    ['press the play button', '5'], ['click this time out button for me', '12'], ['click the subscribe button', '6'], ['click the say "hi" back button', '13'], ['tap the remember me checkbox', '14'], ['click the kick', '11']]) assert.equal(at(said), id, said);
  for (const said of ['click the reply button', 'click the settings', 'click that', 'click the close button', 'click the donate button', 'click the fake button', 'click the upload button', 'click the settings icon', 'click kick', 'where is the kick button',
    'click the kick button and then reply', "don't click the kick button", 'click the first reply button', 'right click the kick button']) assert.equal(at(said), null, said);
  assert.equal(sureClick('click the kick button', null), null);
  // Run: the model isn't asked; when that click fails, it is, with the error.
  const seen = async () => ({ controls: list });
  let m = scripted(['done\n']), ran = [], r = await runOperator({ look: seen, stream: m.stream, run: async (s) => { ran.push(opLabel(s)); return 'ok'; }, createLineRunner, user: 'Neel', words: 'click the kick button' });
  assert.deepEqual([r.outcome, ran, m.seen.length], ['done', ['click #11'], 0]);
  m = scripted(['click "Kick"\ndone\n']); ran = [];
  r = await runOperator({ look: seen, stream: m.stream, run: async (s) => { ran.push(opLabel(s)); if (s.id) throw new Error('out of date'); return 'ok'; }, createLineRunner, user: 'Neel', words: 'click the kick button' });
  assert.deepEqual([r.outcome, ran, m.seen.length], ['done', ['click #11', 'click "Kick"'], 1]);
  console.log('operator sure click ok');
}

// Stop during a screen read must also prevent the next provider request.
{
  const ctl = new AbortController();
  const r = await runOperator({
    look: async () => { ctl.abort(); return null; }, signal: ctl.signal,
    stream: () => assert.fail('no stream after Stop'), run: () => assert.fail('no tool after Stop'),
    createLineRunner, user: 'Test', words: 'click the blue button',
  });
  assert.equal(r.outcome, 'stopped');
}
