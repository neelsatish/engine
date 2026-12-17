// Acting while the model writes (streamact.mjs): each complete line runs at once, in order, once; a handoff before
// anything ran declines; a failed step stops the rest. Run: npm test
import assert from 'node:assert/strict';
import { createLineRunner, fastActSystem, parseStepLine } from '../streamact.mjs';

assert.deepEqual(parseStepLine('{"do":"click_text","text":"Sign in"}'), { step: { do: 'click_text', text: 'Sign in' } });
assert.deepEqual(parseStepLine('{"do":"click_at","x":10,"y":20,"evil":"x"},'), { step: { do: 'click_at', x: 10, y: 20 } });
assert.deepEqual(parseStepLine('{"do":"handoff"}'), { handoff: true });
assert.deepEqual(parseStepLine('{"do":"done"}'), { done: true });
assert.equal(parseStepLine('{"do":"run_command","command":"rm"}'), null, 'only act_in_app steps');
assert.equal(parseStepLine('Sure! Here are the steps'), null);
assert.equal(parseStepLine('{"do":"click_text"'), null, 'half a line');
assert.equal(parseStepLine('{"do":"wait","seconds":60}').step.seconds, 3, 'waits stay short');

{ // The first step runs before the second line is even written.
  const ran = [];
  const r = createLineRunner({ run: async (s) => { ran.push(s.text ?? s.do); return 'ok'; } });
  r.push('{"do":"click_text","text":"Inbox"}\n{"do":"cli');
  await new Promise((res) => setTimeout(res, 0));
  assert.deepEqual(ran, ['Inbox'], 'ran as soon as its line was complete');
  r.push('ck_text","text":"Compose"}\n{"do":"done"}\n{"do":"click_text","text":"After done"}\n');
  const st = await r.end();
  assert.deepEqual(ran, ['Inbox', 'Compose'], 'in order, nothing after done');
  assert.deepEqual(st.ran, ['click_text', 'click_text']);
}
{ // Handoff first: nothing runs.
  const r = createLineRunner({ run: async () => assert.fail('nothing runs') });
  r.push('{"do":"handoff"}\n{"do":"click_text","text":"x"}\n');
  const st = await r.end();
  assert.equal(st.handoff, true);
  assert.equal(st.ran.length, 0);
}
{ // A failed step stops the rest, and says which.
  const ran = [];
  const r = createLineRunner({ run: async (s) => { if (s.text === 'B') throw new Error('no such button'); ran.push(s.text); return 'ok'; } });
  r.push('{"do":"click_text","text":"A"}\n{"do":"click_text","text":"B"}\n{"do":"click_text","text":"C"}');
  const st = await r.end();
  assert.deepEqual(ran, ['A']);
  assert.equal(st.error.step.text, 'B');
  assert.match(st.error.message, /no such button/);
}
{ // The last line without a newline still runs at the end.
  const ran = [];
  const r = createLineRunner({ run: async (s) => { ran.push(s.key); return 'ok'; } });
  r.push('{"do":"key","key":"return"}');
  await r.end();
  assert.deepEqual(ran, ['return']);
}
{ // Stop while steps are queued: the one running finishes, the rest never start, and a cut-off last line is left.
  const ran = [], ctl = new AbortController();
  let release;
  const r = createLineRunner({ signal: ctl.signal, run: async (s) => { ran.push(s.text); if (s.text === 'A') await new Promise((res) => { release = res; }); return 'ok'; } });
  r.push('{"do":"click_text","text":"A"}\n{"do":"click_text","text":"B"}\n{"do":"click_text","text":"C"}\n{"do":"type","text":"half"}');
  await new Promise((res) => setTimeout(res, 0));
  ctl.abort();
  release();
  const st = await r.end({ complete: false });
  assert.deepEqual(ran, ['A'], 'nothing queued runs after Stop');
  assert.equal(st.skipped, 2);
}
{ // The model timed out or its stream broke: cancel() drops what's queued, even without Stop.
  const ran = [];
  let release;
  const r = createLineRunner({ run: async (s) => { ran.push(s.text); if (s.text === 'A') await new Promise((res) => { release = res; }); return 'ok'; } });
  r.push('{"do":"click_text","text":"A"}\n{"do":"click_text","text":"B"}\n');
  await new Promise((res) => setTimeout(res, 0));
  r.cancel();
  release();
  const st = await r.end({ complete: false });
  assert.deepEqual(ran, ['A']);
  assert.equal(st.dropped, true);
}
{ // Two identical steps are two steps (scroll twice), not a repeat to drop.
  let n = 0;
  const r = createLineRunner({ run: async () => { n++; return 'ok'; } });
  r.push('{"do":"scroll","direction":"down"}\n{"do":"scroll","direction":"down"}\n');
  await r.end();
  assert.equal(n, 2);
}
assert.match(fastActSystem('Neel'), /one JSON object per line/);
// Several keys held at once, and a right-click, pass through; key_down isn't a fast step (held keys end with each call).
assert.deepEqual(parseStepLine('{"do":"key","key":"w+d","hold":2}'), { step: { do: 'key', key: 'w+d', hold: 2 } });
assert.deepEqual(parseStepLine('{"do":"key","key":"w","hold":60}').step.hold, 10);
assert.deepEqual(parseStepLine('{"do":"click_at","x":5,"y":6,"button":"right"}'), { step: { do: 'click_at', x: 5, y: 6, button: 'right' } });
assert.equal(parseStepLine('{"do":"key_down","key":"w"}'), null);
console.log('streamact ok');
