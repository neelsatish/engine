// "What can I say?" (saythis.mjs): every phrase in the list is one the code really takes, the list is sorted by the
// app in front, and the words that open it are an instant command. Run: node test/saythis.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SAY, sayList } from '../saythis.mjs';
import { instantCommand } from '../instant.mjs';
import { dictationCommand } from '../dictation.mjs';

const read = (p) => fs.readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
const sidekick = read('../sidekick.mjs');
// The stop-listening words live in sidekick.mjs (an entry script, not importable): read from its source.
const stopSrc = sidekick.match(/const STOP_LISTENING = (\/.*\/i);/)?.[1];
assert.ok(stopSrc, 'STOP_LISTENING is where it was');
const STOP_LISTENING = new RegExp(stopSrc.slice(1, -2), 'i');

// Every phrase is taken by what the row says takes it, on Windows, in the state the row names.
const now = Date.now();
const lastScroll = { cmd: { scroll: { direction: 'down', amount: 5 } }, at: now - 1000 };
let phrases = 0;
for (const r of SAY) {
  for (const key of ['group', 'say', 'does', 'where']) assert.ok(typeof r[key] === 'string' && r[key], `${r.say}: has ${key}`);
  assert.ok(['any', 'browser', 'youtube'].includes(r.where), `${r.say}: where`);
  assert.ok(r.needs == null || ['gpu', 'numbers', 'scroll', 'pick', 'gpumode'].includes(r.needs), `${r.say}: needs`);
  for (const say of [r.say, ...(r.also ?? [])]) {
    phrases++;
    if (r.via === 'dictation') { assert.ok(dictationCommand(say), `"${say}" is a dictation command`); continue; }
    if (r.via === 'listening') { assert.ok(STOP_LISTENING.test(say), `"${say}" stops listening`); continue; }
    const cmd = instantCommand(say, { platform: 'win32', now, last: r.needs === 'scroll' ? lastScroll : null, numbers: r.needs === 'numbers' });
    assert.ok(cmd, `"${say}" is an instant command`);
    // Where it says it works is where the command says it works.
    if (r.where === 'browser') assert.equal(cmd.browserOnly, true, `"${say}" is browser only`);
    if (r.where === 'any') assert.ok(!cmd.browserOnly, `"${say}" works in any app`);
    if (r.needs === 'gpu') assert.ok(cmd.needsGpu && !cmd.words, `"${say}" needs the pointer`);
    if (r.needs == null && r.where === 'any') assert.ok(!cmd.needsGpu || cmd.words, `"${say}" needs no GPU mode`);
    if (r.needs === 'numbers') assert.ok(cmd.pick, `"${say}" picks a number`);
    if (r.needs === 'pick') assert.ok(cmd.other, `"${say}" is the other one`);
    if (r.where === 'youtube') assert.ok(cmd.media, `"${say}" is a media command`);
  }
}
assert.ok(SAY.length >= 25 && phrases >= 80, `a real list (${SAY.length} rows, ${phrases} phrases)`);
assert.equal(new Set(SAY.map((r) => r.say.toLowerCase())).size, SAY.length, 'no phrase twice');
// The YouTube rows really are YouTube-only (anywhere else those words go to the model).
{
  const { mediaSteps } = await import('../instant.mjs');
  for (const r of SAY.filter((x) => x.where === 'youtube')) for (const say of [r.say, ...r.also]) {
    const kind = instantCommand(say, { platform: 'win32' }).media;
    assert.equal(mediaSteps(kind, { app: 'Notepad', title: 'x' }), null, `"${say}" does nothing off YouTube`);
    assert.ok(mediaSteps(kind, { url: 'https://www.youtube.com/watch?v=1' }), `"${say}" works on YouTube`);
  }
}

// The words that open it.
for (const t of ['what can I say', 'What can I say?', 'hey engine, what can I say here', 'show commands', 'show me the voice commands', 'list your commands', 'command list', 'what commands are there', 'what are the commands', 'what commands do you have']) {
  assert.deepEqual(instantCommand(t, { platform: 'win32' }), { help: true, label: 'opened the list of things to say', browserOnly: false }, t);
}
// A question about Engine in general, an app, or a task stays with the model or the open tool.
for (const t of ['what can you do', 'what can I say to my boss', 'show command prompt', 'what can I do about this', 'list the commands in this file']) {
  assert.ok(!instantCommand(t, { platform: 'win32' })?.help, t);
}
assert.deepEqual(instantCommand('open commands', { platform: 'win32' }), { open: 'commands', label: 'opened commands', browserOnly: false });

// Sorted by the app in front; what wouldn't work now says what it needs; other systems' rows are left out.
{
  const gpu = { supported: true, ready: false };
  const plain = sayList({ front: {}, platform: 'win32', gpu });
  assert.equal(plain.length, SAY.length);
  assert.equal(plain[0].say, 'scroll down');
  const firstAway = plain.findIndex((r) => !r.here);
  assert.ok(firstAway > 0 && plain.slice(firstAway).every((r) => !r.here), 'what needs something else comes last');
  assert.equal(plain.find((r) => r.say === 'go back').when, 'In a browser');
  assert.equal(plain.find((r) => r.say === 'mute the video').when, 'On YouTube');
  assert.equal(plain.find((r) => r.say === 'like this video').when, 'While GPU mode is on');
  assert.equal(plain.find((r) => r.say === 'click 7').when, 'While the numbers show');
  assert.ok(plain.find((r) => r.say === 'pause').here && !('when' in plain.find((r) => r.say === 'pause')));

  const browser = sayList({ front: { browser: true }, platform: 'win32', gpu });
  assert.deepEqual(browser.slice(0, 3).map((r) => r.say), ['go to tab 3', 'go back', 'find']);
  assert.ok(browser.slice(0, 3).every((r) => r.here));
  assert.equal(browser[3].say, 'scroll down');

  const yt = sayList({ front: { browser: true, youtube: true }, platform: 'win32', gpu: { supported: true, ready: true }, numbers: true });
  assert.equal(yt[0].say, 'mute the video');
  assert.deepEqual(yt.slice(1, 4).map((r) => r.say), ['go to tab 3', 'go back', 'find']);
  assert.ok(yt.every((r) => r.here), 'everything works: YouTube in front, GPU mode ready, numbers up');

  const noGpu = sayList({ front: {}, platform: 'win32', gpu: { supported: false } });
  assert.ok(!noGpu.some((r) => /gpu/i.test(r.say) || r.say === 'like this video' || r.say === 'click the gear icon'));
  const linux = sayList({ front: {}, platform: 'linux', gpu: { supported: false } });
  assert.ok(!linux.some((r) => ['switch to YouTube', 'show numbers', 'what song is this', 'maximize'].includes(r.say)));
  assert.ok(linux.some((r) => r.say === 'scroll down'));
  for (const r of plain) assert.deepEqual(Object.keys(r).filter((k) => !['say', 'also', 'does', 'group', 'here', 'when'].includes(k)), []);
}

// The panel has the tab, and sidekick sends the list and opens that tab.
{
  const panel = read('../../ui/panel/panel.js');
  assert.match(panel, /\['commands', 'What to say'\]/);
  assert.match(panel, /function sayTab\(\)/);
  assert.match(sidekick, /openPanel\('commands'\)/);
  assert.match(sidekick, /say: sayList\(/);
}
console.log('saythis ok');
