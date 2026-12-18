// One running hands helper (handserve.mjs): commands one per line, answers one per line, progress on stderr, busy
// calls handed back (null) so the caller runs a helper of its own, and a stuck helper replaced. Run: npm test
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createHandsServer } from '../handserve.mjs';
import { stageTimes, timingTable } from '../timings.mjs';

const fake = fileURLToPath(new URL('./fakehandserve.mjs', import.meta.url));
const logs = [];
const events = [];
// waitUnderMs is raised here so that who waits in line doesn't depend on how fast this machine answers; the rule
// itself is tested below on a clock of its own.
const srv = createHandsServer(process.execPath, { args: [fake], log: (k, f) => logs.push([k, f]), onEvent: (e) => events.push(e), waitUnderMs: 60_000 });

const lines = [];
const r1 = await srv.run(['front'], { onLine: (l) => lines.push(l) });
assert.equal(r1.err, null);
assert.deepEqual(JSON.parse(r1.stdout), { ok: true, cmd: 'front', args: [] });
assert.deepEqual(lines, ['@{"ev":"step"}'], 'progress lines reach onLine');
assert.ok(r1.stderr.includes('note'), 'other stderr is kept');

const slow = srv.run(['act', '{"wait":300}']);
assert.equal(srv.busy(), true);
assert.equal(srv.run(['front']), null, 'busy: the caller runs its own helper');
assert.equal(JSON.parse((await slow).stdout).cmd, 'act');
assert.equal(srv.run(['select', 'x.png']) , null, 'select always runs on its own');

// Quick reads that arrive together (a look: controls, screenshot, window list) wait their turn in the running helper
// instead of each starting one of their own; they answer in order, each with its own answer.
{
  const a = srv.run(['ui', 'front']), b = srv.run(['windows']), c = srv.run(['capture', 'front']);
  assert.ok(a && b && c, 'none handed back');
  assert.equal(srv.waiting(), 2);
  const got = (await Promise.all([a, b, c])).map((r) => JSON.parse(r.stdout).cmd);
  assert.deepEqual(got, ['ui', 'windows', 'capture']);
  assert.equal(srv.waiting(), 0);
  assert.equal(srv.busy(), false);
  // Behind an action nothing waits (it can run for seconds): handed back as before. An action never waits either.
  const act = srv.run(['act', '{"wait":200}']);
  assert.equal(srv.run(['windows']), null);
  await act;
  const read = srv.run(['front']);
  assert.equal(srv.run(['act', '{"wait":1}']), null, 'an action behind a read runs on its own');
  assert.equal(srv.run(['raise', 'window:1']), null, 'so does anything that is not a quick read');
  await read;
  // The line is short: past it, a helper of its own again.
  const first = srv.run(['front']);
  const line = Array.from({ length: 6 }, () => srv.run(['windows']));
  assert.ok(line.every(Boolean));
  assert.equal(srv.run(['windows']), null, 'the seventh in line is handed back');
  await Promise.all([first, ...line]);
  // One that is still in line when its time is up leaves the line; the helper stays (it wasn't stuck in it).
  const held = srv.run(['locate', 'slow']);
  const late = await srv.run(['windows'], { timeout: 30 });
  assert.ok(late.err?.killed, 'timed out in line');
  assert.equal((await held).err, null, 'the one that was running is untouched');
  assert.deepEqual(JSON.parse((await srv.run(['windows', 'same helper'])).stdout).args, ['same helper']);
}
// Who waits: only when what's ahead is shorter than starting a helper (60 ms). On a clock of its own.
{
  let clock = 1000;
  const other = createHandsServer(process.execPath, { args: [fake], now: () => clock });
  // Until it's measured, a screenshot counts as 90 ms: nothing waits behind one. It may wait behind a short read.
  const shot = other.run(['capture', 'front']);
  assert.equal(other.run(['windows']), null);
  await shot;
  const f = other.run(['front']), shot2 = other.run(['capture', 'front']);
  assert.ok(shot2, 'a screenshot waits behind a short read');
  await Promise.all([f, shot2]);
  // The screenshot just took no time on this clock, so now a read does wait behind one.
  const shot3 = other.run(['capture', 'front']), behindShot = other.run(['windows']);
  assert.ok(behindShot);
  await Promise.all([shot3, behindShot]);
  // A read that took 200 ms: longer than starting a helper, so nothing waits behind the next one of its kind.
  const slowRead = other.run(['locate', 'front']);
  clock += 200;
  await slowRead;
  const again = other.run(['locate', 'front']);
  assert.equal(other.run(['windows']), null, 'behind a read that was slow last time: a helper of its own');
  await again;
  // That one was quick, so the next is waited for again.
  const quickNow = other.run(['locate', 'front']), w = other.run(['windows']);
  assert.ok(w, 'measured quick again: waits its turn');
  // The one running is past what it took last time: no telling how long it will be, so nothing more waits.
  clock += 6;
  assert.equal(other.run(['front']), null, 'overdue: a helper of its own');
  await Promise.all([quickNow, w]);
  // What's in line counts too: controls are 30 ms each until measured.
  const u1 = other.run(['ui', 'a']), u2 = other.run(['ui', 'b']), u3 = other.run(['ui', 'c']);
  assert.ok(u2, '30 ms ahead: waits');
  assert.ok(u3, '60 ms ahead: still waits');
  assert.equal(other.run(['ui', 'd']), null, '90 ms ahead: a helper of its own');
  await Promise.all([u1, u2, u3]);
  other.stop();
}

await srv.run(['esc']);
assert.deepEqual(events, [{ ev: 'esc2' }], 'events of its own reach onEvent');

const long = srv.run(['act', '{"wait":5000}']);
await new Promise((r) => setTimeout(r, 100));
assert.equal(srv.cancel(), true);
assert.equal(JSON.parse((await long).stdout).error, 'Stopped', 'cancel stops the act run in the helper');
assert.equal(srv.cancel(), false, 'nothing running: nothing to cancel');

const stuck = await srv.run(['act', '{"wait":5000}'], { timeout: 200 });
assert.ok(stuck.err?.killed, 'too slow: killed');
const after = await srv.run(['windows', 'a b']);
assert.deepEqual(JSON.parse(after.stdout).args, ['a b'], 'a new helper takes the next command, arguments intact');
// The helper goes while reads wait in line: the one running fails, the next starts a new helper and is answered.
{
  const stuckRead = srv.run(['ui', 'hang'], { timeout: 150 });
  const behind = srv.run(['windows', 'after']);
  assert.ok((await stuckRead).err?.killed);
  assert.deepEqual(JSON.parse((await behind).stdout).args, ['after'], 'the one in line ran on a new helper');
}
// Stopped for good: whoever waits in line is handed back (null), to run on its own.
{
  const running = srv.run(['ui', 'hang']);
  const behind = srv.run(['windows']);
  srv.stop();
  assert.ok((await running).err);
  assert.equal(await behind, null);
}

const missing = createHandsServer('/no/such/helper-exe', { log: () => {} });
const m = await missing.run(['front']);
assert.ok(m === null || m.err, 'a helper that will not start fails the call');
assert.equal(missing.run(['front']), null, 'then it is never tried again');

// The stage timings read back from the log.
const log = [
  '2026-12-17T08:00:00.000Z voice_final {"ms":320,"via":"parakeet","chars":12}',
  '2026-12-17T08:00:01.000Z request_done {"turn":1,"ms":4200,"first":900,"firstTool":1500,"wait":40}',
  '2026-12-17T08:00:02.000Z hands {"cmd":"act","ms":450,"served":true}',
  '2026-12-17T08:00:03.000Z hands {"cmd":"act","ms":650,"served":false}',
  'garbage line',
].join('\n');
const st = stageTimes(log);
assert.deepEqual(st['speech end → words'], [320]);
assert.deepEqual(st['request → first tool'], [1500]);
assert.deepEqual(st['hands act'], [450]);
assert.deepEqual(st['hands act (own process)'], [650]);
assert.ok(timingTable(log).includes('whole request'));
assert.equal(timingTable('nothing'), '');
console.log('handserve ok');
