// One running hands helper (handserve.mjs): commands one per line, answers one per line, progress on stderr, busy
// calls handed back (null) so the caller runs a helper of its own, and a stuck helper replaced. Run: npm test
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createHandsServer } from '../handserve.mjs';
import { stageTimes, timingTable } from '../timings.mjs';

const fake = fileURLToPath(new URL('./fakehandserve.mjs', import.meta.url));
const logs = [];
const events = [];
const srv = createHandsServer(process.execPath, { args: [fake], log: (k, f) => logs.push([k, f]), onEvent: (e) => events.push(e) });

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
srv.stop();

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
