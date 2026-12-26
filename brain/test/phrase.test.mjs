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
for (const t of ['open Discord', 'scroll down', 'pause', 'can you play the video', 'go back to Opera', 'close this tab', 'pick the fourth one', 'open Calculator for me please']) assert.ok(eager(t), t);
for (const t of ['play', 'close the window', 'go back', 'click send', 'press enter', 'type hello', 'search for cats', 'delete this']) assert.ok(!eager(t), t);

const make = () => {
  const st = { ran: [], t: 0, due: null };
  st.v = createEarlyVoice({ start: (x) => st.ran.push(x), now: () => st.t, timer: (f) => (st.due = f), clear: () => { st.due = null; } });
  st.v.listening();
  return st;
};
// On a pause after these words: what starts, and what waits because more is plainly coming or it can't be taken back.
const paused = (t, wait = false) => { const s = make(); s.v.partial(t); s.v.partial(t, { quiet: true }); if (wait) s.due?.(); return s; };
for (const [t, want] of [
  ['can you open up Calculator for me please', 'can you open up Calculator for me please'],
  ['Go ahead and click the subscribe button', 'click the subscribe button'],
  ["Yeah, sorry. Uh play the video again, please.", "Yeah, sorry. Uh play the video again, please."],
  ["Nah, you're all good, dude. Switch back to the YouTube now.", "Nah, you're all good, dude. Switch back to the YouTube now."],
]) assert.deepEqual(paused(t).ran, [want], t);
for (const t of ['can you open', 'bring me', 'go ahead', 'switch back', 'can you make it', 'open another', 'uh can you open my existing', 'can you delete the two untitled', 'uh can you close all the duplicate', 'send the message', "Don't. Open Discord", 'What is this? Open Discord']) assert.deepEqual(paused(t, true).ran, [], t);
{ // What can't be taken back goes once the keys are let go, without the closing read.
  const s = paused('delete the file', true);
  s.v.released();
  assert.deepEqual(s.ran, ['delete the file']);
}
{ // They paused in the middle: the rest comes with the whole of it.
  const s = paused('play a song');
  assert.deepEqual(s.ran, ['play a song']);
  const f = s.v.final('Play a song by Cavetown.');
  assert.equal(f.rest, 'by Cavetown.');
  assert.equal(f.cut, 'Play a song by Cavetown.');
}
{ // A new thing after a finished one isn't the rest of it.
  const s = paused('open Discord');
  const f = s.v.final('Open Discord. Scroll down.');
  assert.equal(f.rest, 'Scroll down.');
  assert.equal(f.cut, undefined);
}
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
  s.v.partial('Close this window.', { quiet: true });
  assert.deepEqual(s.ran, []);
  s.due();
  assert.deepEqual(s.ran, ['Close this window.']);
}
assert.ok(isCommand('Can we open a new tab'));
console.log('phrase: ok');
