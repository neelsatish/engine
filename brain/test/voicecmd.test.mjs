// Acting while they talk, and silent commands (voicecmd.mjs). Run: npm test
import assert from 'node:assert/strict';
import { systemVolumeStep } from '../instant.mjs';
import { createEarlyVoice, doneParts, eager, fixName, isCommand, isQuestion, previewDelay } from '../voicecmd.mjs';

// Commands are just done; questions get an answer.
for (const t of ['open YouTube', 'Like this video.', 'can you open Spotify', 'play the first video', 'scroll down', 'pause', 'Search for cats on YouTube']) assert.ok(isCommand(t), t);
for (const t of ['what time is it?', 'how do I fix this', 'is it raining', 'why is my PC slow', 'thanks', 'hello there']) assert.ok(!isCommand(t), t);
for (const t of ['what time is it', 'Is this video any good?', 'how far is Paris']) assert.ok(isQuestion(t), t);
assert.ok(!isQuestion('could you open my downloads'), 'asking to do something is a command');

// A part is finished once the next one has begun: after a sentence end or a spoken "then".
assert.deepEqual(doneParts('Open YouTube. Search for cats then play the first'), ['Open YouTube.', 'Search for cats']);
assert.deepEqual(doneParts('Open YouTube'), []);

// While talking: each finished command starts once two partials agree on it; the final words carry only the rest.
const ran = [];
const e = createEarlyVoice({ start: (t) => ran.push(t) });
e.listening();
for (const p of ['Open', 'Open YouTube.', 'Open YouTube. Search', 'Open YouTube. Search for cats then', 'Open YouTube. Search for cats then play', 'Open YouTube. Search for cats then play the first video.']) e.partial(p);
assert.deepEqual(ran, ['Open YouTube.', 'Search for cats']);
assert.deepEqual(e.final('Open YouTube. Search for cats then play the first video.'), { rest: 'play the first video.', started: ['Open YouTube.', 'Search for cats'] });

// A recogniser still changing its mind waits; a question stops early starts for the take (nothing runs out of order).
const ran2 = [];
const e2 = createEarlyVoice({ start: (t) => ran2.push(t) });
e2.listening();
for (const p of ['Open you tube. Play', 'Open YouTube. Play', 'What is this? Then like it', 'What is this? Then like it and']) e2.partial(p);
assert.deepEqual(ran2, [], 'nothing started: the first part changed, then a question came first');
assert.deepEqual(e2.final('What is this? Then like it.'), { rest: 'What is this? Then like it.', started: [] });

// Everything already started: nothing is left to send. The words changed at the end: all of it goes, marked.
const e3 = createEarlyVoice({ start: () => {} });
e3.listening();
for (const p of ['Open Spotify. Play', 'Open Spotify. Play']) e3.partial(p);
assert.deepEqual(e3.final('Open Spotify.'), { rest: null, started: ['Open Spotify.'] });
const e4 = createEarlyVoice({ start: () => {} });
e4.listening();
for (const p of ['Open Spotify. Play', 'Open Spotify. Play']) e4.partial(p);
assert.deepEqual(e4.final('Open Spotify and play jazz.'), { rest: 'play jazz.', started: ['Open Spotify.'] }, 'same words at the front: only the rest');
const e4b = createEarlyVoice({ start: () => {} });
e4b.listening();
for (const p of ['Open Spotify. Play', 'Open Spotify. Play']) e4b.partial(p);
assert.equal(e4b.final('Open Notepad and type hi.').mismatch, true);

// Switched off: nothing starts early.
const off = [];
const e5 = createEarlyVoice({ start: (t) => off.push(t), enabled: () => false });
e5.listening();
for (const p of ['Open Spotify. Play', 'Open Spotify. Play']) e5.partial(p);
assert.deepEqual(off, []);

// The words stop changing while they still hold the keys: the last command starts without waiting for the release.
{
  let t = 0, due = null;
  const ran = [];
  const v = createEarlyVoice({ start: (x) => ran.push(x), now: () => t, timer: (f) => (due = f), clear: () => (due = null) });
  v.listening();
  v.partial('Open');
  v.partial('Open YouTube.');
  assert.deepEqual(ran, [], 'nothing yet: still talking');
  t += 900; due?.();
  assert.deepEqual(ran, ['Open YouTube.'], 'one command, said and paused on, starts mid-take');
  assert.deepEqual(v.final('Open YouTube.'), { rest: null, started: ['Open YouTube.'] });
  // More said after it started: only the rest goes, without the "and".
  v.listening(); ran.length = 0;
  v.partial('Open Spotify'); t += 900; due?.();
  v.partial('Open Spotify and play jazz.');
  assert.deepEqual(v.final('Open Spotify and play jazz.'), { rest: 'play jazz.', started: ['Open Spotify'] });
  // A command that trails off ("open Chrome and") waits; a question never starts early.
  v.listening(); ran.length = 0;
  v.partial('Open Chrome and'); t += 900; due?.();
  v.partial('What time is it'); t += 900; due?.();
  assert.deepEqual(ran, []);
  v.final('');
  // Let go after a pause: starts at once, before the closing read. Let go mid-word: waits for the final words.
  v.listening(); ran.length = 0;
  v.partial('Scroll down'); t += 600; v.released();
  assert.deepEqual(ran, ['Scroll down']);
  v.final('Scroll down.');
  v.listening(); ran.length = 0;
  v.partial('Click the'); v.partial('Click the red button'); t += 100; v.released();
  assert.deepEqual(ran, []);
}
// Commands chained with "and" or a comma, said without a pause, each start as soon as the next one begins.
assert.deepEqual(doneParts('open YouTube and play Beta Squad and make it full'), ['open YouTube', 'play Beta Squad']);
assert.deepEqual(doneParts('pause it, turn the volume'), ['pause it']);
assert.deepEqual(doneParts('search for cats and dogs then scroll'), ['search for cats and dogs'], '"and" before a word that is not a command stays');
{
  const ran = [];
  const v = createEarlyVoice({ start: (x) => ran.push(x), timer: () => null, clear: () => {} });
  v.listening();
  for (const p of ['open YouTube and play', 'open YouTube and play Beta', 'open YouTube and play Beta Squad and make it', 'open YouTube and play Beta Squad and make it full screen']) v.partial(p);
  assert.deepEqual(ran, ['open YouTube', 'play Beta Squad']);
  assert.deepEqual(v.final('Open YouTube and play Beta Squad and make it full screen.'), { rest: 'make it full screen.', started: ['open YouTube', 'play Beta Squad'] });
}
console.log('voicecmd tests: passed');

// Neel's real takes (2026-12-18): a greeting the recogniser misheard, fillers, "can you …?" are still commands.
for (const t of ['Hi Anton. Uh, can you pause this video?', 'Uh send us message.', 'Hey Engine, open YouTube', 'um, like this video']) assert.ok(isCommand(t), t);
for (const t of ['Um, what time is it?', 'hi there', 'Hello.']) assert.ok(!isCommand(t), t);
{
  const { sameWords } = await import('../voicecmd.mjs');
  assert.ok(sameWords('Hi Anton. Uh, can you pause this video?', 'can you pause this video'));
  assert.ok(!sameWords('pause this video', 'play this video'));
}
{ // A greeting part is skipped, and a part that isn't clearly a command waits instead of ending early starts.
  const ran = [];
  const v = createEarlyVoice({ start: (x) => ran.push(x), timer: () => 1, clear: () => {} });
  v.listening();
  for (const p of ['Hi Anton. Open Spotify. The', 'Hi Anton. Open Spotify. The one with', 'Hi Anton. Open Spotify. The one with jazz. Then play it', 'Hi Anton. Open Spotify. The one with jazz. Then play it and']) v.partial(p);
  assert.deepEqual(ran, ['Open Spotify.'], 'the greeting is not a part; "the one with jazz" waits');
}
console.log('voicecmd neel takes ok');
{ // Re-reads that only swap words don't restart the wait: the command starts STILL_MS after the last new word.
  let t = 0; const timers = [];
  const ran = [];
  const v = createEarlyVoice({ start: (x) => ran.push(x), now: () => t, timer: (f, ms) => { const h = { f, at: t + ms }; timers.push(h); return h; }, clear: (h) => { const i = timers.indexOf(h); if (i >= 0) timers.splice(i, 1); } });
  const tick = (ms) => { t += ms; for (const h of [...timers]) if (h.at <= t) { timers.splice(timers.indexOf(h), 1); h.f(); } };
  v.listening();
  v.partial('pause the video'); tick(400);
  v.partial('pass the video'); tick(400);
  v.partial('pause the video'); tick(100);
  assert.deepEqual(ran, ['pause the video'], 'started 0.9 s after the words stopped growing, despite two swaps');
}
{ // The last word was still coming out ("calculate" → "Calculator"): it gets half a second more, once.
  let t = 0; const timers = [], ran = [];
  const v = createEarlyVoice({ start: (x) => ran.push(x), now: () => t, timer: (f, ms) => { const h = { f, at: t + ms }; timers.push(h); return h; }, clear: (h) => { const i = timers.indexOf(h); if (i >= 0) timers.splice(i, 1); } });
  const tick = (ms) => { for (const end = t + ms; t < end;) { t += 10; for (const h of [...timers]) if (h.at <= t) { timers.splice(timers.indexOf(h), 1); h.f(); } } };
  v.listening();
  v.partial('open calc'); tick(400);
  v.partial('open calculate'); tick(480);
  assert.deepEqual(ran, []);
  v.partial('open Calculator', { quiet: true });
  assert.deepEqual(ran, ['open Calculator']);
  ran.length = 0; v.listening();
  v.partial('open calc'); tick(400);
  for (const w of ['calculate', 'calculating', 'calculated']) { v.partial(`open ${w}`); tick(300); }
  assert.equal(ran.length, 1, 'however often it changes its mind');
}
for (const p of ['volume up', 'turn it down a bit', 'okay louder', 'turn up the music', 'make it quieter please']) assert.equal(eager(p), true, p);
{ // Quiet after a finished sentence: 0.3 s more, unless it's something to write or it can't be taken back.
  const after = (text, more = null) => {
    let t = 0; const timers = [], ran = [];
    const v = createEarlyVoice({ start: (x) => ran.push([t, x]), now: () => t, timer: (f, ms) => { const h = { f, at: t + ms }; timers.push(h); return h; }, clear: (h) => { const i = timers.indexOf(h); if (i >= 0) timers.splice(i, 1); } });
    const to = (end) => { for (; t < end; t += 10) for (const h of [...timers]) if (h.at <= t) { timers.splice(timers.indexOf(h), 1); h.f(); } };
    v.listening(); v.partial(text.replace(/\.$/, '')); to(200); v.partial(text, { quiet: true });
    if (more) { to(400); v.partial(more); }
    to(800); return ran;
  };
  assert.deepEqual(after('Search for lofi beats.').map((x) => x[1]), ['Search for lofi beats.']);
  assert.ok(after('Search for lofi beats.')[0][0] <= 510);
  assert.deepEqual(after('Search for lofi beats'), [], 'not the end of a sentence');
  assert.deepEqual(after('Type hello there.'), []);
  assert.deepEqual(after('Open the third.'), [], 'the third what');
  assert.equal(after('Open the third tab.').length, 1);
  assert.deepEqual(after('Delete this file.'), []);
  assert.deepEqual(after('Search for lofi.', 'Search for lofi beats to'), [], 'they went on');
}
console.log('voicecmd swaps ok');

// "Engine" as the recogniser hears it.
{
  for (const [heard, fixed] of [['hi this is Anjin', 'hi this is Engine'], ['Enjun, can you unmute me?', 'Engine, can you unmute me?'], ['Hi Anton. Uh, play the video', 'Hi Engine. Uh, play the video'],
    ['Anton, open YouTube', 'Engine, open YouTube'], ['ok anjin next tab', 'ok Engine next tab'], ['En jin pause', 'Engine pause']]) assert.equal(fixName(heard), fixed, heard);
  for (const same of ['I met Anton yesterday', 'enjoy the video', 'The engine is loud', 'mixed in gin', 'begin', 'Engines']) assert.equal(fixName(same), same, same);
  assert.equal(isCommand(fixName('Enjun, can you unmute me?')), true);
}
console.log('voicecmd name ok');

// Preview timing does not authorize a click. Keep the ordinary delay for
// ambiguous or consequential commands, even if the last word is "button".
for (const t of ['click the big', 'click the big red', 'tap on the small blue']) assert.equal(previewDelay(t), null);
for (const t of ['click the big red button', 'Tap the settings link.']) assert.equal(previewDelay(t), 100);
for (const t of ['click Red', 'click the send button', 'click the delete button', 'search for blue']) assert.equal(previewDelay(t), 200);

// A single local volume key can go at silence when the exact transcript
// agrees. A changed read, disabled route or an unfinished sentence waits.
{
  const down = 'turn the system volume down one notch', up = 'turn up the system volume by one notch';
  const heard = [];
  const voice = createEarlyVoice({ start: t => heard.push(t), stableLocal: systemVolumeStep, timer: () => null });
  const quiet = { quiet: true };
  for (const t of [down, up]) {
    voice.partial(t, quiet);
    assert.deepEqual(heard, []);
    voice.listening();
    voice.partial(t);
    voice.partial(t);
    assert.deepEqual(heard, []);
    voice.partial(t, quiet);
    voice.partial(t, quiet);
    voice.released();
    assert.deepEqual(voice.final(t), { rest: null, started: [t] });
    assert.deepEqual(heard.splice(0), [t]);
  }
  voice.partial(down);
  voice.partial(up, quiet);
  assert.deepEqual(voice.final(up), { rest: up, started: [] });
  for (const t of [down + '?', down + ' in Spotify', down + ' and delete it', 'delete the file then ' + up, 'send the email then scroll down one notch', 'do not ' + up, 'delete the file']) {
    voice.listening();
    voice.partial(t);
    voice.partial(t, quiet);
  }
  const compound = 'delete the file then scroll down one notch';
  let settle;
  const delayed = createEarlyVoice({ start: t => heard.push(t), timer: f => { settle = f; } });
  delayed.partial(compound);
  settle();
  assert.deepEqual(delayed.final(compound), { rest: compound, started: [] });
  for (const opts of [{}, { stableLocal: systemVolumeStep, enabled: () => false }]) {
    const off = createEarlyVoice({ start: t => heard.push(t), timer: () => null, ...opts });
    off.partial(down);
    off.partial(down, quiet);
  }
  assert.deepEqual(heard, []);
}
