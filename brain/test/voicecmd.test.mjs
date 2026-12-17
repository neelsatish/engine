// Acting while they talk, and silent commands (voicecmd.mjs). Run: npm test
import assert from 'node:assert/strict';
import { createEarlyVoice, doneParts, isCommand, isQuestion } from '../voicecmd.mjs';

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
assert.equal(e4.final('Open Spotify and play jazz.').mismatch, true);

// Switched off: nothing starts early.
const off = [];
const e5 = createEarlyVoice({ start: (t) => off.push(t), enabled: () => false });
e5.listening();
for (const p of ['Open Spotify. Play', 'Open Spotify. Play']) e5.partial(p);
assert.deepEqual(off, []);
console.log('voicecmd tests: passed');
