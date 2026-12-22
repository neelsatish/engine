import assert from 'node:assert/strict';
import { runOperator } from '../operator.mjs';
import { createLineRunner } from '../streamact.mjs';
import { stageTimes, timingTable } from '../timings.mjs';

// A byte is not a record. Model and action clocks can overlap, so don't sum them.
const lines = ['old instant {"ms":9}', 'bad input', 'x command null'];
for (const lag of [0, 250, 1000, 5000, null]) {
  let time = 0;
  const request = 'abc123-' + lines.length;
  const r = await runOperator({
    user: 'test', words: 'open Calculator', createLineRunner, now: () => time, firstWithin: 0,
    look: async () => { time += 20; return {}; },
    stream: async ({ onText }) => {
      onText('invalid line\n');
      if (lag === null) return;
      onText('open "Cal');
      time += lag;
      onText('culator"\ndone\n');
    },
    run: async () => { time += 15; },
    log: (k, d) => lines.push('x ' + k + ' ' + JSON.stringify({ request, ...d })),
  });
  assert.equal(r.outcome, lag === null ? 'handoff' : 'done');
  lines.push('x command ' + JSON.stringify({ request, take: 3, lane: 'operator', outcome: r.outcome, ms: time + 42, waited: 42 }));
}
const log = lines.join('\n');
const stages = stageTimes(log);
assert.deepEqual(stages['operator first text'], [0, 0, 0, 0, 0]);
assert.deepEqual(stages['operator first action record'], [0, 250, 1000, 5000]);
assert.deepEqual(stages['instant command (no model)'], [9]);
assert.match(timingTable(log), /p50.*p95/);
assert.match(timingTable(log), /Slow run .*operator done take=3 ms=5077 waited=42\n  look=1 seen=20 firstText=0 firstRecord=5000/);
assert.doesNotMatch(timingTable(log), /Calculator|invalid line/);
const report = timingTable('x voice_final {"ms":300}\nx request_done {"calls":2,"in":124,"out":0,"prompt":"redact this"}');
assert.match(report, /helper processing → final/);
assert.match(report, /reported assistant tokens in × 124/);
assert.doesNotMatch(report, /tokens out|redact this/);
console.log('timings ok');
