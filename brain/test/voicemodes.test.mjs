// Dictation mode, the numbers on everything clickable and the call guard, end to end: the real sidekick.mjs spawned
// with a temp HOME, driven over its stdin line protocol with the voice helper's messages, against a fake hands helper
// that logs every call. No model is called anywhere here: all three run without one. Dictation is checked on every
// system; the numbers and the call guard where the helper has what they read (Windows). Run: npm test
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SIDEKICK = fileURLToPath(new URL('../sidekick.mjs', import.meta.url));
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-voicemodes-'));
const data = path.join(home, 'data'), settings = path.join(data, 'Engine Data', 'Data', 'settings.json');
const handsLog = path.join(home, 'hands.jsonl'), handsFake = path.join(home, 'hands.mjs'), callFile = path.join(home, 'in-call');
const WINDOWS = process.platform === 'win32';

// The fake helper: one window with four controls (one of them scrolled out of view, one that isn't for clicking).
fs.writeFileSync(handsFake, `import fs from 'node:fs'; const a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(handsLog)}, JSON.stringify(a) + '\\n');
const win = { id: 7, app: 'Notepad', title: 'Untitled', bounds: [0, 0, 800, 600] };
const controls = [{ id: 1, role: 'menu item', label: 'File', bounds: [4, 30, 40, 20] }, { id: 2, role: 'button', label: 'Bold', bounds: [60, 30, 24, 24] },
  { id: 3, role: 'text area', label: 'Text editor', bounds: [0, 60, 800, 500] }, { id: 4, role: 'link', label: 'Far below', bounds: [0, 900, 80, 20], offscreen: true }];
let o = { ok: true, window: win };
if (a[0] === 'act') { const p = JSON.parse(a[1]); o = p.steps.some((s) => s.do === 'type' && /nowhere/.test(s.text)) ? { ok: false, error: "Step 1: the cursor isn't in a text field, so typing would go nowhere. Use {do:'fill', field, text} to fill a field by its label." } : { ok: true, done: p.steps.map((s) => s.do), window: win }; }
if (a[0] === 'ui') o = { ok: true, window: win, controls, texts: [] };
if (a[0] === 'windows') o = { ok: true, windows: [{ ...win, frontApp: true }] };
if (a[0] === 'front') o = { ok: true, app: win.app, exe: 'notepad', title: win.title };
if (a[0] === 'mic') o = { ok: true, apps: fs.existsSync(${JSON.stringify(callFile)}) ? [{ app: 'Discord', exe: 'Discord' }] : [] };
if (a[0] === 'idle') o = { ok: true, ms: 0 };
if (a[0] === 'capture') { fs.writeFileSync(a[1], 'x'); o = { ok: true, file: a[1], window: win, pixels: [800, 600] }; }
console.log(JSON.stringify(o));
`);
fs.mkdirSync(path.dirname(settings), { recursive: true });
fs.writeFileSync(settings, JSON.stringify({ onboarded: true, setupVersion: 2, allowActions: true, voice: true, continuous: true, fastActions: false, liveScreen: false, gameSidebar: false, openAtLogin: false }));

const env = { ...process.env, HOME: home, USERPROFILE: home, ENGINE_DATA_DIR: data, ENGINE_HANDS: handsFake, ENGINE_HANDS_SERVE: '0', ENGINE_UPDATES_ENABLED: '0', ENGINE_VERSION: '9.9.9' };
for (const k of Object.keys(env)) if (/_API_KEY$|^ENGINE_AGENT$/.test(k)) delete env[k];
const child = spawn(process.execPath, [SIDEKICK], { env, stdio: ['pipe', 'pipe', 'pipe'] });
const out = [];
let buf = '', err = '';
child.stderr.on('data', (d) => { err += d; });
child.stdout.on('data', (d) => {
  buf += d;
  for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) { try { out.push(JSON.parse(buf.slice(0, i))); } catch { /* not a message */ } }
});
const send = (m) => child.stdin.write(`${JSON.stringify(m)}\n`);
const say = (text, session = false) => send({ type: 'voice', text, ...(session ? { session: true } : {}) });
const calls = () => (fs.existsSync(handsLog) ? fs.readFileSync(handsLog, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const acts = () => calls().filter((c) => c[0] === 'act').map((c) => JSON.parse(c[1]).steps);
const uis = (kind, from = 0) => out.slice(from).filter((m) => m.type === 'ui' && m.msg?.kind === kind).map((m) => m.msg);
async function until(pred, what, ms = 20000) {
  const t0 = Date.now();
  for (;;) {
    const v = pred();
    if (v) return v;
    if (Date.now() - t0 > ms) assert.fail(`timed out waiting for ${what}\nhelper calls: ${JSON.stringify(calls().map((c) => c.slice(0, 2))).slice(-1500)}\nstderr: ${err.slice(-1500)}`);
    await new Promise((r) => setTimeout(r, 40));
  }
}
const quiet = (ms = 500) => new Promise((r) => setTimeout(r, ms));

try {
  // ---- dictation ----
  let from = out.length;
  say('Start dictating.');
  await until(() => uis('dictation', from).some((m) => m.on === true), 'dictation to start');
  assert.ok(uis('say', from).some((m) => /Dictating/.test(m.text)), 'it says what the mode does');
  await until(() => out.slice(from).some((m) => m.type === 'session' && m.on === true) || true, 'the listening session');
  // What's said is typed as said, in order, with a space after it; a command is only words here.
  say('Hello there.', true);
  say('Scroll down.', true);
  await until(() => acts().length >= 2, 'two takes typed');
  assert.deepEqual(acts(), [[{ do: 'type', text: 'Hello there. ' }], [{ do: 'type', text: 'Scroll down. ' }]]);
  assert.ok(calls().filter((c) => c[0] === 'act').every((c) => JSON.parse(c[1]).done === true), 'no re-read of the window after typing');
  // Edits are keys: a line break that doesn't send, and taking back the last take.
  say('New line.', true);
  await until(() => acts().length >= 3, 'the line break');
  assert.deepEqual(acts()[2], [{ do: 'key', key: 'shift+enter' }]);
  say('This part goes.', true);
  await until(() => acts().length >= 4, 'more text');
  say('Scratch that.', true);
  await until(() => acts().length >= 5, 'the take-back');
  assert.deepEqual(acts()[4], [{ do: 'key', key: 'backspace', times: 16 }]);
  // Nowhere to type: said once, and dictation stays on.
  from = out.length;
  say('this goes nowhere', true);
  await until(() => uis('say', from).some((m) => /Click into a text box first/.test(m.text)), 'the hint to click into a box');
  say('nowhere again', true);
  await quiet();
  assert.equal(uis('say', from).filter((m) => /Click into a text box first/.test(m.text)).length, 1, 'not repeated for every take');
  // "Stop dictating" ends it; after that the same words are a request again, not text.
  from = out.length;
  say('Stop dictating.', true);
  await until(() => uis('dictation', from).some((m) => m.on === false), 'dictation to stop');
  const typedBefore = acts().length;
  say('Scroll down.', true);
  await until(() => acts().length > typedBefore, 'a command after dictation');
  assert.deepEqual(acts().at(-1), [{ do: 'scroll', direction: 'down', amount: 5 }]);

  if (WINDOWS) {
    // ---- numbers ----
    from = out.length;
    say('Show numbers.');
    const shown = await until(() => uis('numbers', from).find((m) => m.items?.length), 'the numbers');
    assert.deepEqual(shown.items, [{ n: 1, bounds: [4, 30, 40, 20] }, { n: 2, bounds: [60, 30, 24, 24] }, { n: 3, bounds: [0, 60, 800, 500] }], 'only what shows on screen and can be clicked, numbered in order');
    const before = acts().length;
    say('Two.');
    await until(() => acts().length > before, 'the click on number 2');
    assert.deepEqual(acts().at(-1), [{ do: 'click', id: 2 }]);
    await until(() => uis('numbers', from).some((m) => !m.items?.length), 'the numbers to go once one is picked');
    // A number that isn't there is said, never guessed and never sent to a model.
    const after = acts().length;
    from = out.length;
    say('Show numbers.');
    await until(() => uis('numbers', from).find((m) => m.items?.length), 'the numbers again');
    say('Number forty.');
    await until(() => out.slice(from).some((m) => m.type === 'ui' && m.msg?.kind === 'agent' && /no number 40.*1 to 3/.test(m.msg.e?.text ?? '')), 'being told there is no number 40');
    assert.equal(acts().length, after, 'nothing was clicked');

    // ---- call guard ----
    fs.writeFileSync(callFile, '1');
    await quiet(3200); // the last answer about the mic is kept for 3 s
    const n0 = acts().length;
    from = out.length;
    say('Scroll down.', true);
    await until(() => uis('say', from).some((m) => /Discord is using the microphone/.test(m.text)), 'the note that it waits for its name');
    assert.equal(acts().length, n0, 'said in a call without its name: not done');
    say('Scroll up.', true);
    await quiet(600);
    assert.equal(acts().length, n0);
    assert.equal(uis('say', from).filter((m) => /using the microphone/.test(m.text)).length, 1, 'told once per call');
    say('Engine, scroll up.', true);
    await until(() => acts().length > n0, 'the request said by name');
    assert.deepEqual(acts().at(-1), [{ do: 'scroll', direction: 'up', amount: 5 }]);
    // Numbers asked for by name: the number that answers them needs no name, even in the call.
    from = out.length;
    say('Engine, show numbers.', true);
    await until(() => uis('numbers', from).find((m) => m.items?.length), 'the numbers during a call');
    const nPick = acts().length;
    say('Three.', true);
    await until(() => acts().length > nPick, 'the pick during a call');
    assert.deepEqual(acts().at(-1), [{ do: 'click', id: 3 }]);
    // With the numbers gone, a lone number in the call is talk again.
    await until(() => uis('numbers', from).some((m) => !m.items?.length), 'the numbers to go');
    const nGone = acts().length;
    say('Three.', true);
    await quiet(600);
    assert.equal(acts().length, nGone, 'no numbers up: a number said in a call is not a click');
    // The talk keys are a deliberate press: never held back.
    const n1 = acts().length;
    say('Scroll down.');
    await until(() => acts().length > n1, 'a talk-key request during a call');
    // The call ends: everything goes through again.
    fs.rmSync(callFile);
    await quiet(3200);
    const n2 = acts().length;
    say('Scroll down.', true);
    await until(() => acts().length > n2, 'a request after the call');
  }
  console.log(`voice modes ok${WINDOWS ? '' : ' (numbers and the call guard are checked on Windows)'}`);
} finally {
  child.stdin.end(); child.kill();
  fs.rmSync(home, { recursive: true, force: true });
}
