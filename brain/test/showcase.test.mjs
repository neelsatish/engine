import assert from 'node:assert/strict';
import { plain, stripNote, showcaseBeats, SHOWCASE } from '../showcase.mjs';
import { DrawArgs, checkDraw } from '../draw.mjs';

// stripNote: a saved turn from the old get-to-know-you chat loses the app's note; ordinary messages are untouched.
const NOTE = '[Getting to know you: a note from the app, not typed by the user]';
assert.equal(stripNote(`${NOTE} Question 2.\n\nKen said: I make videos\n\nand courses`), 'I make videos\n\nand courses');
assert.equal(stripNote(`${NOTE} Say hello.`), '');
assert.equal(stripNote('[Mon] what time is it'), '[Mon] what time is it', 'ordinary messages untouched');
assert.equal(plain('[hype] [chuckling] Nice one! [break] Go.'), 'Nice one! Go.');

// The capability showcase: fixed beats that pass the draw tool's checks, one card per listed capability, in order.
const beats = showcaseBeats('Ken', 'Engine');
assert.ok(DrawArgs.safeParse({ beats }).success, 'the showcase fits the draw schema');
assert.deepEqual(checkDraw({ beats }), [], 'the showcase passes the draw checks');
assert.equal(beats.length, SHOWCASE.length + 1, 'one beat per capability, then a wrap-up');
assert.deepEqual(beats.slice(0, -1).map((b) => b.marks[0].kind), ['card', 'graph', 'timeline', 'list']);
assert.ok(beats[0].marks[0].sources.length, 'the web search card shows where it came from');
assert.match(beats.at(-1).say, /Engine/, 'the wrap-up uses the assistant\'s name');
assert.ok(!beats.some((b) => b.marks.some((m) => m.action || m.at)), 'nothing to click and nothing on the screen to find');
console.log('showcase tests: passed');
