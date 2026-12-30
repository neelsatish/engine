// "This" and "here" (pointed.mjs): which words point at something instead of naming it, how the helper's `under`
// answer reads for a model, and that it reaches the operator's look and the assistant's live state.
// Run: node test/pointed.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { pointedText, pointsAt } from '../pointed.mjs';
import { opContent, operatorSystem } from '../operator.mjs';

// Words that point.
for (const t of ['click this', 'delete this', 'what is this?', 'What does this mean', 'put it here', 'type hello here', 'copy these', 'move these files to Documents',
  'bold the selected text', 'delete the selection', 'translate the highlighted part', 'click this button', "what's under my mouse", 'click where my cursor is', "explain what I'm pointing at"]) {
  assert.ok(pointsAt(t), `points: ${t}`);
}
// Words that name what they mean, or the front window's own things, or a time: nothing is read for them.
for (const t of ['scroll down', 'open Spotify', 'close this tab', 'minimize this window', 'pause this video', 'skip this song', 'reload this page', 'what did I do this morning',
  'remind me this week', 'switch to YouTube', 'click Sign in', 'there is a bug', 'what is that', 'close it', 'is anyone there', '', null]) {
  assert.ok(!pointsAt(t), `doesn't point: ${t}`);
}

// A long message isn't a pointing request, whatever words are in it.
assert.ok(!pointsAt(`${'so anyway '.repeat(20)} and then click this`));

// The helper's answer as lines.
const both = { ok: true, pointer: [400, 300], app: 'Chrome', control: { role: 'button', label: '  Reply  to "Sam"\n', bounds: [380, 290, 60, 24] }, selected: 'Dear Sam,\r\n\r\nSee   you "soon".' };
assert.equal(pointedText(both, { user: 'Neel' }), `Under Neel's mouse: button "Reply to 'Sam'" in Chrome\nSelected text: "Dear Sam,\r\n\r\nSee you 'soon'."`);
assert.equal(pointedText(both, { user: 'Neel', bullet: '- ' }),
  `- Under Neel's mouse right now (what "this" or "here" means when they name nothing else): button "Reply to 'Sam'" in Chrome\n- Text Neel has selected: "Dear Sam,\r\n\r\nSee you 'soon'."`);
assert.equal(pointedText({ ok: true, control: { role: '', label: 'Inbox' } }, { user: 'N' }), `Under N's mouse: element "Inbox"`);
assert.equal(pointedText({ ok: true, selected: 'x' }), 'Selected text: "x"');
// Nothing nameable there, nothing selected, a failed read: nothing is said.
for (const r of [null, undefined, { ok: false, error: 'x' }, { ok: true, pointer: [1, 2] }, { ok: true, control: { role: 'button', label: '   ' }, selected: '  ' }]) assert.equal(pointedText(r), '');
// A long selection is cut, a long label too.
const long = pointedText({ ok: true, control: { role: 'link', label: 'w'.repeat(300) }, selected: 's'.repeat(2000) });
assert.ok(long.includes(`"${'w'.repeat(120)}"`) && long.includes(`"${'s'.repeat(600)}…"`) && long.length < 800);

// The operator's look carries it, between what was said and the windows; without it nothing is added.
{
  const text = opContent({ user: 'N', words: 'click this', controls: '#1 button "Reply"', windows: 'Chrome — Mail', pointed: 'Under N\'s mouse: button "Reply"' })[0].text;
  assert.ok(text.indexOf('N said: "click this"') < text.indexOf('Under N\'s mouse: button "Reply"') && text.indexOf('Under N\'s mouse') < text.indexOf('Open windows, front first'));
  assert.ok(!opContent({ user: 'N', words: 'click this', controls: 'c' })[0].text.includes('mouse'));
  // And its instructions say what the lines are for (both versions of the fixed text).
  for (const sys of [operatorSystem('N'), operatorSystem('N', { pointer: true })]) assert.match(sys, /"Under N's mouse" and "Selected text", when they are listed, are what N means by "this", "here" or "these"/);
}

// sidekick.mjs: read only when the words point, for both lanes, and never in a Live call's prompt.
{
  const src = fs.readFileSync(fileURLToPath(new URL('../sidekick.mjs', import.meta.url)), 'utf8');
  assert.match(src, /if \(!WIN \|\| !HANDS_OK \|\| process\.env\.ENGINE_POINTED === '0' \|\| !pointsAt\(words\)\) return '';/);
  assert.match(src, /look: \(o\) => operatorLook\(turn, \{ \.\.\.o, words: text, signal: ctl\.signal \}\)/);
  assert.match(src, /const seen = await operatorLook\(0, \{ words, signal, onPreview: WIN \?/);
  assert.match(src, /pointedNow\(text, \{ bullet: '- ' \}\)/);
  assert.match(src, /\$\{pointedLine && !live \? `\$\{pointedLine\}\\n` : ''\}/);
  // The helper's command is a quick read for the serve queue.
  assert.match(fs.readFileSync(fileURLToPath(new URL('../handserve.mjs', import.meta.url)), 'utf8'), /const QUICK = \{[^}]*\bunder: \d+/);
}
console.log('pointed ok');
