// Words in, actions out: the real sidecar, with stand-ins for the voice helper, Claude Code and the hands helper
// (rig/voicerig.mjs). What must hold whatever gets faster: each thing said is done once, in order, before the take
// has even ended when it's clear; and after Stop nothing that was waiting runs. Run: npm test
import assert from 'node:assert/strict';
import { SCREEN, startRig } from './rig/voicerig.mjs';

if (process.platform === 'win32') { console.log('e2e-voice skipped (the stand-ins are shell scripts)'); process.exit(0); }

const quick = { word: 120, every: 150, hears: 30, session: true };
const did = (rig, since) => rig.actions(since).map((a) => [a.hands, a.hands === 'act' ? JSON.parse(a.args[0]).steps.map((s) => s.text ?? (s.id ? SCREEN.controls.find((c) => c.id === s.id).label : null) ?? s.key ?? s.direction ?? s.do).join() : a.args[0]]);
const replies = {
  'click the red subscribe button': [['click "Subscribe"', 'done']],
  'click subscribe': [['click "Subscribe"', 'done']],
  'click the settings link': [['click "Settings"', 'done']],
  'actually click the big reply button': [['wait 1.5', 'click "Reply"', 'done']],
  'no, click the settings link': [['click "Settings"', 'done']],
  'click the big reply button': [['wait 1.5', 'click "Reply"', 'done']],
};
const rig = await startRig({ replies, start: 150, first: 200, line: 20, config: { callGuard: false } });
let n = 0;
const said = async (text, opts = {}) => { const s = await rig.speak(text, { ...quick, ...opts }); return s; };
try {
  await rig.wait(900);
  // One command with no model: done from the read right after the voice stops, not at the end of the take.
  let s = await said('can you open up Calculator for me please');
  await rig.idle(++n);
  assert.deepEqual(did(rig, s.began), [['open', 'Calculator']], 'opened once');
  assert.ok(rig.actions(s.began)[0].at - s.ended < 850, 'and before the take ended (0.9 s)');

  // The same again in a new take is a new request.
  s = await said('open Calculator');
  await rig.idle(++n);
  assert.deepEqual(did(rig, s.began), [['open', 'Calculator']]);

  // The helper repeats a complete partial after silence. Start one system
  // key before release, consume the matching final and never ask the model.
  const volume = 'turn up the system volume by one notch';
  const at = Date.now();
  rig.send({ type: 'voice_state', state: 'listening', mode: 'session' });
  rig.send({ type: 'voice_partial', text: volume });
  rig.send({ type: 'voice_partial', text: volume, quiet: true });
  await rig.until(() => rig.actions(at).length, 2000, 'one system key');
  await rig.idle(++n);
  rig.send({ type: 'voice_state', state: 'processing' });
  rig.send({ type: 'voice', text: volume, session: true });
  rig.send({ type: 'voice_state', state: 'idle' });
  await rig.wait(150);
  assert.deepEqual(did(rig, at), [['act', 'volumeup']]);
  assert.equal(rig.noted().some(e => e.at >= at && e.model), false);

  // Said on a whim ("actually, …") and still running at the end of the take: it isn't taken for a change of mind and
  // stopped by its own words.
  s = await said('actually click the big reply button');
  await rig.idle(++n);
  assert.equal(rig.events().filter((e) => e.kind === 'command').at(-1).outcome, 'done');
  assert.deepEqual(did(rig, s.began), [['act', 'wait'], ['act', 'Reply']]);

  // The next take begins the moment this one ends, before its words have been checked: still done once.
  s = await said('switch to Discord');
  const next = said('switch to Opera');
  await next;
  await rig.idle(n += 2);
  await rig.wait(200);
  assert.deepEqual(did(rig, s.began), [['raise', 'window:2'], ['raise', 'window:1']]);

  // "No, the other one" while something runs: that stops, and this happens instead.
  s = await said('click the big reply button');
  await rig.until(() => rig.actions(s.began).length, 5000, 'the first step');
  await said('no, click the settings link', { word: 100 });
  await rig.idle(n += 2);
  assert.deepEqual(did(rig, s.began), [['act', 'wait'], ['act', 'Settings']]);

  // Two in one breath, in order, each once.
  s = await said('open Calculator and then click the settings link');
  await rig.idle(n += 2);
  assert.deepEqual(did(rig, s.began), [['open', 'Calculator'], ['act', 'Settings']]);

  // Words worked out ahead that then grew ("click the red subscribe" → "… button"): the look for the real words doesn't
  // start a process of its own (0.2.50 did: 0.6 s more).
  const mark = rig.noted().length;
  s = await said('click the red subscribe button', { word: 330, every: 400, hears: 120 });
  await rig.idle(++n);
  assert.deepEqual(did(rig, s.began), [['act', 'Subscribe']]);
  assert.ok(!rig.noted().slice(mark).some((x) => x.words === 'click the red'), 'no request for an unfinished description');
  const look = rig.events().filter((e) => e.kind === 'operator_look').at(-1);
  assert.ok(look.ahead != null || look.warm, `a process was ready for it: ${JSON.stringify(look)}`);
  assert.ok(rig.events().filter((e) => e.kind === 'command').at(-1).acted >= 0, 'when it first acted is in the log');

  // Named exactly as the window lists it: clicked with no model asked.
  const asked = rig.noted().filter((e) => e.words != null).length;
  s = await said('click the subscribe button');
  await rig.idle(++n);
  assert.deepEqual(did(rig, s.began), [['act', 'Subscribe']]);
  assert.equal(rig.noted().filter((e) => e.words != null).length, asked, 'the model was asked');

  // Stop with one running and one waiting: neither happens, and what's said next does.
  s = await said('click the big reply button');
  await rig.until(() => rig.actions(s.began).length, 5000, 'the first step');
  await said('open Calculator');
  rig.send({ type: 'menu', id: 'stop', via: 'esc' });
  await rig.idle(n += 2);
  await rig.wait(1700);
  assert.deepEqual(did(rig, s.began).filter(([, x]) => x !== 'wait'), [], 'nothing after Stop');
  s = await said('switch to Discord');
  await rig.idle(++n);
  assert.deepEqual(did(rig, s.began), [['raise', 'window:2']]);

  // "Stop", said while it works, counts as soon as the voice stops.
  s = await said('click the big reply button');
  await rig.until(() => rig.actions(s.began).length, 5000, 'the first step');
  const t = await said('stop');
  await rig.idle(++n);
  const stopped = rig.events().filter((e) => e.kind === 'stopped').at(-1);
  assert.equal(stopped.by, 'voice');
  assert.ok(stopped.at - t.ended < 850, `stopped ${stopped.at - t.ended} ms after the word`);
  assert.deepEqual(did(rig, s.began).filter(([, x]) => x !== 'wait'), []);

  // Stop pressed while they're still talking: those words do nothing, at the end of the take either.
  const since = Date.now();
  const talking = said('open Calculator for me right now');
  await rig.wait(300);
  rig.send({ type: 'menu', id: 'stop', via: 'esc' });
  await talking;
  await rig.wait(300);
  assert.deepEqual(did(rig, since), [], 'the words Stop cut off');

  // Stop with the mic open and nothing said yet: what they say next counts.
  const open = Date.now();
  rig.send({ type: 'voice_state', state: 'listening', mode: 'session' });
  rig.send({ type: 'menu', id: 'stop', via: 'esc' });
  rig.send({ type: 'voice_partial', text: 'open Calculator' });
  rig.send({ type: 'voice', text: 'open Calculator', session: true });
  await rig.until(() => rig.actions(open).length, 3000, 'opening it');
} catch (e) { console.error(rig.events().slice(-40).map((x) => JSON.stringify(x)).join('\n')); throw e; } finally { await rig.stop(); }

// The sign-in check is for the assistant: a command that needs no model doesn't wait for it (it took a place in the
// queue in front of it, however long it took).
const slow = await startRig({ replies, start: 150, first: 200, env: { RIG_AUTH_MS: '4000' }, config: { callGuard: false } });
try {
  await slow.wait(300);
  const s = await slow.speak('open Calculator', quick);
  await slow.until(() => slow.actions(s.began).length, 8000, 'opening it');
  assert.ok(slow.actions(s.began)[0].at - s.ended < 1500, `it waited ${slow.actions(s.began)[0].at - s.ended} ms`);
} finally { await slow.stop(); }
// Delayed chat warm-up must not take Stop away from an operator waiting
// for its own process. Stop should discard the unsent prompt altogether.
const lateText = 'click the big red button and then click the settings link';
const late = await startRig({ replies: { [lateText]: [['click "Subscribe"'], ['click "Settings"', 'done']] }, start: 1600, first: 120, env: { RIG_RESUME_MS: '700' } });
try {
  late.send({ type: 'menu', id: 'ask' });
  const bar = await late.until(() => late.out.find(m => m.msg?.bar)?.msg);
  late.send({ type: 'answer', id: bar.id, text: lateText });
  await late.until(() => late.noted().some(e => e.hands === 'ui'));
  await late.until(() => late.events().some(e => e.kind === 'agent'));
  late.send({ type: 'menu', id: 'stop', via: 'esc' });
  await late.idle(1);
  await late.wait(1700);
  assert.equal(late.events().find(e => e.kind === 'command').outcome, 'stopped');
  assert.deepEqual(late.actions(), []);
  assert.equal(late.noted().some(e => e.model), false, 'no prompt on the late worker');
} finally { await late.stop(); }
console.log('e2e-voice ok');
process.exit(0);
