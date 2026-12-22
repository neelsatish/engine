// Offline Classic replay in its own process. Pass a sample count to benchmark.
// Real sidecar and shell messages, fake Windows, helpers and provider access.
import assert from 'node:assert/strict';
import child from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { setTimeout as wait } from 'node:timers/promises';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-replay-'));
const input = new PassThrough(), output = [], calls = [];
const send = (m) => input.write(JSON.stringify(m) + '\n');
const until = async (check) => {
  for (let i = 0; i < 1600; i++) { if (check()) return; await wait(5); }
  throw new Error('Sidecar did not respond. Last messages ' + JSON.stringify(output.slice(-3)));
};
async function typed(text) {
  const from = output.length;
  send({ type: 'menu', id: 'ask' });
  const ask = () => output.slice(from).find((m) => m.msg?.bar)?.msg;
  await until(ask);
  const enter = performance.now();
  send({ type: 'answer', id: ask().id, text });
  return enter;
}
const listen = (mode) => send({ type: 'voice_state', state: 'listening', mode });
const final = (text, session = false) => send({ type: 'voice', text, session, ms: 12 });
const partial = (text) => send({ type: 'voice_partial', text });
const stop = () => send({ type: 'menu', id: 'stop', via: 'esc' });
let lag = 0, auth = 0, network = 0, offset = 0;
let answer = () => ({ ok: true });
async function setup() {
  for (const k of Object.keys(process.env)) if (!/^(PATH|SYSTEMROOT|TEMP|TMP|TMPDIR)$/i.test(k)) delete process.env[k];
  Object.assign(process.env, { HOME: tmp, USERPROFILE: tmp, ENGINE_DATA_DIR: tmp, ENGINE_HANDS: 'fake-hands', ENGINE_HANDS_SERVE: '0', ENGINE_AUTO_UPDATE: '0' });
  fs.writeFileSync(path.join(tmp, 'sidekick.json'), JSON.stringify({ onboarded: true, setupVersion: 2, voice: false, liveScreen: false, allowActions: true, sessionCheck: true }));
  const { AuthStorage } = await import('@kenkaiiii/gg-core');
  AuthStorage.prototype.hasProviderAuth = async (p) => {
    if (p === 'anthropic') { auth++; if (lag < 0) await new Promise(() => {}); else await wait(lag); }
    return false;
  };
  const wall = Date.now;
  Date.now = () => wall() + offset; // expire the 2 s auth cache between samples
  Object.defineProperty(process, 'platform', { value: 'win32' });
  Object.defineProperty(process, 'stdin', { value: input });
  globalThis.fetch = async () => { network++; throw new Error('offline'); };
  child.spawn = child.execFileSync = child.fork = () => { throw new Error('no processes'); };
  child.execFile = (cmd, args, opts, cb) => {
    const [kind, target] = args;
    if (cmd === 'codex.exe' && kind === '--version') { cb(new Error('offline'), '', ''); return {}; }
    calls.push({ cmd, kind, target, at: performance.now() });
    assert.equal(cmd, 'fake-hands');
    Promise.resolve(answer(kind)).then((r) => cb(null, JSON.stringify(r), ''));
    return {};
  };
  syncBuiltinESMExports();
  process.stdout.write = (s) => { output.push(JSON.parse(s)); return true; };
  await import('../sidekick.mjs');
  await wait(15);
}
const opens = () => calls.filter((c) => c.kind.startsWith('open'));
async function measure(n) {
  const rows = [];
  for (const ms of [0, 250, 1000, 5000]) {
    lag = ms;
    for (const mode of ['typed', 'voice']) {
      const times = [], submitted = [], before = auth;
      for (let i = 0; i < n; i++) {
        offset += 3000;
        const count = opens().length, start = performance.now();
        let sent;
        if (mode === 'typed') sent = await typed('Open Calculator');
        else { listen(); sent = performance.now(); final('Open Calculator'); }
        await until(() => opens().length > count);
        assert.equal(opens().length, count + 1);
        assert.equal(opens().at(-1).target, 'Calculator');
        submitted.push(+(opens().at(-1).at - sent).toFixed(2));
        times.push(+(opens().at(-1).at - start).toFixed(2));
      }
      times.sort((a, b) => a - b);
      submitted.sort((a, b) => a - b);
      const pct = (p, xs = times) => xs[Math.ceil(xs.length * p) - 1];
      rows.push({ mode, fakeAuthMs: ms, authChecks: auth - before, n, min: times[0], p50: pct(.5), p95: pct(.95), max: times.at(-1), submit50: pct(.5, submitted), submit95: pct(.95, submitted) });
    }
  }
  assert.equal(network, 0);
  process.stderr.write(JSON.stringify({ metric: 'Ask/listening to fake hands dispatch (ms)', rows }) + '\n');
}

async function localOnly() {
  lag = -1;
  offset += 3000;
  const before = auth;
  const check = async (text, target, reply) => {
    const count = opens().length;
    answer = () => reply;
    await typed(text);
    await until(() => opens().length > count);
    assert.deepEqual(opens().slice(count).map((c) => [c.kind, c.target]), [['open-known', target]]);
  };
  await check('Open Calculator', 'Calculator', { ok: true, front: true });
  await check('open display settings', 'ms-settings:display', { ok: true });
  await check('launch calc', 'Calculator', { ok: false, refused: true });
  await check('open Calculator', 'Calculator', { ok: false, missing: true });
  await check('open Calculator', 'Calculator', null); // lost reply
  const count = opens().length;
  send({ type: 'set_actions', on: false });
  await typed('open Calculator');
  await wait(20);
  assert.equal(opens().length, count);
  assert.equal(auth, before);
  assert.equal(network, 0);
  assert.ok(calls.every((c) => c.cmd === 'fake-hands' && !['capture', 'ui', 'act'].includes(c.kind)), JSON.stringify(calls));
  send({ type: 'set_actions', on: true });
}

async function voiceSafety() {
  const before = auth;
  let count = opens().length;
  const calc = 'Open Calculator';
  const next = async () => { count++; await until(() => opens().length === count); };
  answer = () => ({ ok: true });
  listen(); partial(calc); stop(); final(calc);
  await wait(25);
  assert.equal(opens().length, count, 'a late transcript after Stop cannot launch');
  listen(); partial(calc); await wait(900);
  assert.equal(opens().length, count, 'one stale partial is not stable evidence');
  partial('Open Calculator, no, Discord'); stop(); final(calc);
  listen(); partial(calc); final('open display settings');
  await next();
  assert.equal(opens().at(-1).target, 'ms-settings:display', 'only the revised final runs');
  let checked;
  answer = (kind) => kind === 'mic' ? new Promise((resolve) => { checked = resolve; }) : { ok: true };
  listen('session'); final('Engine, open Calculator', true);
  await until(() => checked);
  stop();
  checked({ apps: [] });
  await wait(30);
  assert.equal(opens().length, count, 'Stop during a call guard lookup');
  answer = () => ({ ok: true });
  listen('session'); partial(calc); final(calc, true);
  await wait(30);
  assert.equal(opens().length, count, 'a checked listening session needs the name');
  listen('session'); final('Engine, open Calculator', true);
  await next();
  // A new take may repeat the request. A duplicate final in that take cannot.
  listen(); final(calc); final(calc);
  await next();
  await wait(25);
  assert.equal(opens().length, count);
  // Stop while one helper is busy. The second request may not take its turn.
  let release;
  answer = () => new Promise((resolve) => { release = resolve; });
  listen(); final(calc);
  await next();
  listen(); final(calc);
  await wait(20);
  assert.equal(opens().length, count);
  stop();
  release({ ok: true, front: true });
  await wait(25);
  assert.equal(opens().length, count, 'Stop drops pending work');
  assert.equal(auth, before);
  assert.equal(network, 0);
  answer = () => ({ ok: true });
  listen(); final(calc);
  await next();
}

try {
  await setup();
  if (process.argv[2]) await measure(Number(process.argv[2]));
  else { await localOnly(); await voiceSafety(); }
  process.exitCode = 0;
} catch (e) { process.stderr.write(String(e.stack) + '\n'); process.exitCode = 1; }
finally {
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(process.exitCode);
}
