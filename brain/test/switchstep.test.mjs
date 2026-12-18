// act_in_app's switch step ({do:'switch', text}: another open window comes forward, then the rest of the plan runs in
// it) and the open tool raising a window when the name it was given isn't an app's, against a fake hands helper.
// What is refused before anything runs is checked everywhere; the switch itself where there's a raise command
// (Windows). Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-switch-test-'));
const log = path.join(dir, 'calls.jsonl'), fake = path.join(dir, 'hands.mjs');
// A .mjs helper runs on this Node (tools.mjs), so the same fake works on every platform.
fs.writeFileSync(fake, `import fs from 'node:fs'; const a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(a) + '\\n');
const wins = [{ id: 7, app: 'Opera', title: 'YouTube - Opera', bounds: [0, 0, 800, 600] }, { id: 9, app: 'Discord', title: '#general', bounds: [0, 0, 800, 600] },
  { id: 11, app: 'Opera', title: 'Gmail - Opera', bounds: [0, 0, 800, 600] }, { id: 13, app: 'NoSuchAppEngineTest', title: 'Zzyzx', bounds: [0, 0, 800, 600] }];
const byId = (t) => wins.find((w) => 'window:' + w.id === t);
let o = { ok: true };
if (a[0] === 'windows') o = { ok: true, windows: wins };
if (a[0] === 'raise') o = a[1] === 'window:11' ? { ok: false, error: "Couldn't bring Opera to the front." } : { ok: true, window: byId(a[1]) };
if (a[0] === 'act') {
  const p = JSON.parse(a[1]), w = wins.find((x) => x.id === p.window) ?? wins[0];
  o = p.steps.some((s) => s.text === 'Missing') ? { ok: false, error: 'Step 1: no visible text "Missing".' }
    : { ok: true, done: p.steps.map((s) => s.do), window: w, ...(p.done ? {} : { controls: [], texts: [] }) };
}
if (a[0] === 'ui') o = { ok: true, window: byId(a[1]) ?? wins[0], controls: [], texts: [], note: 'Nothing to list.' };
if (a[0] === 'front') o = { ok: true, app: 'Opera', title: 'YouTube - Opera' };
if (a[0] === 'capture') { fs.writeFileSync(a[1], 'x'); o = { ok: true, file: a[1], window: byId(a[2]) ?? wins[0], pixels: [800, 600] }; }
console.log(JSON.stringify(o));
`);
process.env.ENGINE_HANDS = fake;
process.env.ENGINE_HANDS_SERVE = '0';
const { createTools } = await import('../tools.mjs');
const noop = async () => {};
let allow = true, showMe = false;
const base = { allowActions: () => allow, showOnly: () => showMe, ui: () => {}, ask: async () => false, openUrl: noop, onCommitments: noop, showList: noop, fmtWhen: String, commitmentsText: () => '', userName: 'Test' };
const chat = createTools({ ...base, canFinish: true }), agent = createTools(base);
const act = chat.tools.find((t) => t.name === 'act_in_app'), open = chat.tools.find((t) => t.name === 'open');
const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const fresh = () => fs.writeFileSync(log, '');
const ctx = { toolCallId: 't1' };
const WINDOWS = process.platform === 'win32';

// The schema takes the step, and the model is told about it.
assert.ok(act.parameters.safeParse({ steps: [{ do: 'switch', text: 'Opera' }], done: true }).success, 'switch is a step');
assert.match(act.description, /start the steps with \{do:'switch', text\}/);

// Refused before anything runs: no words, a switch that isn't first, two of them, ids or pixels from the other window.
fresh();
const refused = async (steps, re) => {
  const err = await act.execute({ steps, done: true }, ctx).then(() => null, (e) => e);
  assert.ok(err, `refused: ${JSON.stringify(steps)}`);
  assert.match(err.message, re);
  assert.equal(err.ranNothing, true, 'nothing ran, and it says so');
};
await refused([{ do: 'switch' }], /switch needs text/);
await refused([{ do: 'switch', text: '  ' }, { do: 'key', key: 'return' }], /switch needs text/);
await refused([{ do: 'key', key: 'return' }, { do: 'switch', text: 'Opera' }], /switch can only be the first step/);
await refused([{ do: 'switch', text: 'Opera' }, { do: 'switch', text: 'Discord' }], /Only one switch in a plan/);
await refused([{ do: 'switch', text: 'Opera' }, { do: 'click_at', x: 10, y: 10 }], /can't use ids or pixels from before it/);
await refused([{ do: 'switch', text: 'Opera' }, { do: 'click', id: 4 }], /can't use ids or pixels from before it/);
await refused([{ do: 'switch', text: 'Opera' }, { do: 'drag', x: 1, y: 1, to_x: 5, to_y: 5 }], /can't use ids or pixels from before it/);
assert.deepEqual(calls(), [], 'the helper was never called for any of those');

// No window by those words: nothing raised, and the answer names what is open and what to use for an app that isn't.
await refused([{ do: 'switch', text: 'Spotify' }, { do: 'key', key: 'space' }], /no open window matches "Spotify", so nothing ran\. Open now: Opera — YouTube - Opera \| Discord — #general \| .*started with the open tool/);
assert.deepEqual(calls().map((c) => c[0]), ['windows']);

// Actions off, or a show-me request: no switch either.
fresh();
allow = false;
await assert.rejects(act.execute({ steps: [{ do: 'switch', text: 'Discord' }], done: true }, ctx));
allow = true; showMe = true;
await assert.rejects(act.execute({ steps: [{ do: 'switch', text: 'Discord' }], done: true }, ctx));
showMe = false;
assert.deepEqual(calls(), [], 'nothing looked up or raised');

if (!WINDOWS) { console.log('switch step ok (the switch itself is checked on Windows)'); process.exit(0); }

// A switch on its own that finishes the request: one raise, no model call after it.
fresh();
assert.deepEqual(await act.execute({ steps: [{ do: 'switch', text: 'discord' }], done: true }, ctx), { content: 'Brought Discord — #general to the front.', endRun: true });
assert.deepEqual(calls(), [['windows'], ['raise', 'window:9']]);
// With trailing waits and looks only, it's still only a switch.
fresh();
assert.deepEqual(await act.execute({ steps: [{ do: 'switch', what: 'the Discord window' }, { do: 'read_window' }], done: true }, ctx), { content: 'Brought Discord — #general to the front.', endRun: true }, 'words under what are taken too');

// More to come (done:false): the answer shows what the window holds, so no read_window call is needed next.
fresh();
const shows = await act.execute({ steps: [{ do: 'switch', text: 'Discord' }], done: false }, ctx);
assert.match(shows, /^Brought Discord — #general to the front\.\nNow showing: Discord — #general/);
assert.deepEqual(calls().filter((c) => c[0] === 'ui').map((c) => c[1]), ['window:9'], 'that window is the one read');
// A background agent's tools never end the run.
assert.equal(typeof await agent.tools.find((t) => t.name === 'act_in_app').execute({ steps: [{ do: 'switch', text: 'Discord' }], done: true }, ctx), 'string');

// A look asked for: the picture of that window comes back, and the request doesn't end on it.
fresh();
const seen = await act.execute({ steps: [{ do: 'switch', text: 'Discord' }, { do: 'take_screenshot' }], done: true }, ctx);
assert.ok(Array.isArray(seen?.content) && seen.content.some((b) => b.type === 'image'), 'a picture comes back');
assert.match(seen.content[0].text, /^Brought Discord — #general to the front\./);
assert.ok(!seen.endRun);
assert.deepEqual(calls().filter((c) => c[0] === 'capture').map((c) => c[2]), ['window:9']);
chat.nextTurn();

// Switch, then steps: they run in that window (by its id), without the switch step, and the result says both.
fresh();
const both = await act.execute({ target: 'front', steps: [{ do: 'switch', text: 'Discord' }, { do: 'click_text', text: 'General' }, { do: 'type', text: 'hi' }], done: true }, ctx);
assert.deepEqual(both, { content: 'Brought Discord — #general to the front. In Discord: click_text, type.', endRun: true });
const plan = JSON.parse(calls().find((c) => c[0] === 'act')[1]);
assert.equal(plan.window, 9);
assert.deepEqual(plan.steps.map((s) => s.do), ['click_text', 'type']);
assert.equal(plan.done, true);
assert.deepEqual(calls().map((c) => c[0]), ['windows', 'raise', 'act'], 'the raise comes before the steps');
// A window read earlier in the request doesn't pull the steps back to it.
chat.nextTurn();
await chat.tools.find((t) => t.name === 'read_window').execute({ target: 'front' }, ctx);
fresh();
const after = await act.execute({ steps: [{ do: 'switch', text: 'Discord' }, { do: 'key', key: 'return' }], done: false }, ctx);
assert.match(after, /^Brought Discord — #general to the front\. In Discord: key\./);
assert.equal(JSON.parse(calls().find((c) => c[0] === 'act')[1]).window, 9);

// The window didn't come forward: the steps don't run.
fresh();
await assert.rejects(act.execute({ steps: [{ do: 'switch', text: 'Gmail' }, { do: 'key', key: 'return' }], done: true }, ctx), /Couldn't bring Opera to the front/);
assert.ok(!calls().some((c) => c[0] === 'act'), 'nothing typed into the wrong window');

// A step fails after the switch: the error says the switch happened and how its step numbers count.
fresh();
const err = await act.execute({ steps: [{ do: 'switch', text: 'Discord' }, { do: 'click_text', text: 'Missing' }], done: true }, ctx).then(() => null, (e) => e);
assert.match(err.message, /^Brought Discord — #general to the front\. Then, counting the steps after the switch: Step 1: no visible text "Missing"\./);
assert.ok(!err.ranNothing, 'something did run');

// open with the name of a window, not an app: that window comes forward instead of "no app called".
fresh();
const raised = await open.execute({ target: 'Zzyzx NoSuchAppEngineTest', done: true }, ctx);
assert.deepEqual(raised, { content: 'There\'s no app called "Zzyzx NoSuchAppEngineTest", but a window by that name was open: brought NoSuchAppEngineTest — Zzyzx to the front.', endRun: true });
assert.deepEqual(calls().filter((c) => c[0] === 'raise'), [['raise', 'window:13']]);
// Only some of the words: no guess. The error points at the switch step.
fresh();
await assert.rejects(open.execute({ target: 'NoSuchAppEngineTest Other' }, ctx), /no app called "NoSuchAppEngineTest Other".*use act_in_app with \{do:'switch', text\}/);
assert.ok(!calls().some((c) => c[0] === 'raise'));
console.log('switch step ok');
