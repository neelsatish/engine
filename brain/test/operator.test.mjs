// The operator lane (operator.mjs): one short line per action, run as written; a fresh look after lines that don't
// finish the task; done ends it; handoff (or nothing runnable) goes to the full agent. Run: npm test
import assert from 'node:assert/strict';
import { OP_TURNS, opContent, opLabel, operatorSystem, parseOpLine, runOperator } from '../operator.mjs';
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
