// What's said around a command, and which lane a take goes to: phrases from Neel's own transcripts (Dec 2026) that
// missed the fast lanes. Run: npm test
import assert from 'node:assert/strict';
import { stripLead, stripTail } from '../phrase.mjs';
import { instantCommand } from '../instant.mjs';
import { createEarlyVoice, doneParts, eager, fixName, hasCommand, isCommand, isFollowUp } from '../voicecmd.mjs';

assert.equal(stripLead('Uh, okay so can you just open Discord'), 'open Discord');
assert.equal(stripLead('I want you to close the tab'), 'close the tab');
assert.equal(stripLead('Try opening YouTube'), 'open YouTube');
assert.equal(stripLead('like this video'), 'like this video', 'a command, not a filler');
assert.equal(stripLead('right click it'), 'right click it');
assert.equal(stripLead('uh'), 'uh', 'never down to nothing');
assert.equal(stripTail('open Discord for me real quick, please.'), 'open Discord');

const did = (t) => instantCommand(fixName(t), { platform: 'win32' })?.label ?? null;
for (const [t, label] of [['Uh can you open Discord?', 'opened Discord'], ['And Jin, play the video.', 'played'], ['I want you to close the tab', 'closed the tab'],
  ['Yeah, back to opera.', 'switched to opera'], ['Go back to Claude', 'switched to Claude'], ['Full screen now.', 'full screen'], ['no numbers', 'hid the numbers']]) assert.equal(did(t), label, t);
for (const t of ['go back to the inbox', 'go back to the homepage', 'Can you explain how this happened?', 'I want to know why this broke']) assert.equal(did(t), null, t);

// "And Jin" is Engine at the start of a sentence; other uses of "and" and of the real names stay.
assert.equal(fixName('And Jin, can you full screen it?'), 'Engine, can you full screen it?');
assert.equal(fixName('And Jim said hello'), 'And Jim said hello');

for (const t of ["Nah, you're all good, dude. Switch back to the YouTube now.", 'Engine, listen to me. Engine, click off the welcome screen.', 'next tab', 'Yeah, it sucks. Can you close Spotify?']) assert.ok(hasCommand(t), t);
for (const t of ['What is this? Then like it.', 'Thank you.', 'Hello Engine.', 'hold on']) assert.ok(!hasCommand(t), t);
for (const t of ['This one as well.', 'Yeah, but forward.', 'The stickman stories one.']) assert.ok(isFollowUp(t), t);
for (const t of ['Thank you, that one is great', 'let me think about this one', 'What about this one?', 'Yeah.']) assert.ok(!isFollowUp(t), t);

// "next" inside a command doesn't cut it in two.
assert.deepEqual(doneParts('Go to the next tab and close it'), ['Go to the next tab']);

// What goes the moment they fall quiet: moving around, nothing awkward to undo or still getting its words.
for (const t of ['open Discord', 'scroll down', 'pause', 'can you play the video', 'go back to Opera']) assert.ok(eager(t), t);
for (const t of ['play', 'close the tab', 'click send', 'press enter', 'type hello', 'search for cats', 'delete this']) assert.ok(!eager(t), t);

const make = () => {
  const st = { ran: [], t: 0, due: null };
  st.v = createEarlyVoice({ start: (x) => st.ran.push(x), now: () => st.t, timer: (f) => (st.due = f), clear: () => { st.due = null; } });
  st.v.listening();
  return st;
};
{ // Quiet: goes at once, and once only.
  const s = make();
  s.v.partial('Open Discord.');
  assert.deepEqual(s.ran, []);
  s.v.partial('Open Discord.', { quiet: true });
  assert.deepEqual(s.ran, ['Open Discord.']);
  s.v.partial('Open Discord.', { quiet: true });
  s.due?.();
  assert.deepEqual(s.ran, ['Open Discord.']);
  assert.deepEqual(s.v.final('Open Discord.'), { rest: null, started: ['Open Discord.'] });
}
{ // Not finished, or not one to rush: waits for the words to be still as before.
  const s = make();
  s.v.partial('Open the', { quiet: true });
  assert.deepEqual(s.ran, []);
  s.v.partial('Close this tab.', { quiet: true });
  assert.deepEqual(s.ran, []);
  s.due();
  assert.deepEqual(s.ran, ['Close this tab.']);
}
assert.ok(isCommand('Can we open a new tab'));
console.log('phrase: ok');
