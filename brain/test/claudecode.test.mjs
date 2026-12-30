// The Claude Code route ("Sign in with Claude"), driven by a stubbed SDK query. Run: npm test
import assert from 'node:assert/strict';
import { z } from 'zod';
import { CLAUDE_CODE_UPDATING, ClaudeCodeAgent, claudeCodeInstaller, closeSpare, fingerprint, resumeId } from '../claudecode.mjs';
import { agentEvents } from '../agentstream.mjs';
import { CLAUDE_CODE_MANIFEST } from '@kenkaiiii/gg-core';
import { readFileSync } from 'node:fs';

const SESSION = 'sess-1', TOOL_ID = 'toolu_1', MSG1 = 'msg_1', MSG2 = 'msg_2';
const ev = (event) => ({ type: 'stream_event', event, parent_tool_use_id: null, session_id: SESSION });

// A fake query(): connects to our MCP server like Claude Code does, calls one tool, then answers.
function fakeQuery(script) {
  const calls = { options: null, inputs: [], interrupts: 0, closes: 0 };
  const query = ({ prompt, options }) => {
    calls.options = options;
    const inputs = prompt[Symbol.asyncIterator]();
    let rpc;
    const connect = async () => {
      const waiting = new Map();
      const transport = { onmessage: undefined, async send(msg) { waiting.get(msg.id)?.(msg); } };
      await options.mcpServers.gg.instance.connect(transport);
      let n = 0;
      return (method, params) => new Promise((resolve) => { const id = ++n; waiting.set(id, resolve); transport.onmessage({ jsonrpc: '2.0', id, method, params }); });
    };
    const ctx = {
      async nextInput() { const x = await inputs.next(); if (!x.done) calls.inputs.push(x.value); return x.value; },
      async rpc(method, params) { rpc ??= await connect(); return rpc(method, params); },
    };
    return Object.assign(script(ctx), { interrupt: async () => { calls.interrupts++; }, close: () => { calls.closes++; } });
  };
  return { query, calls };
}

async function* toolRun(ctx) {
  await ctx.nextInput();
  yield { type: 'system', subtype: 'init', session_id: SESSION };
  const listed = await ctx.rpc('tools/list', {});
  assert.deepEqual(listed.result.tools.map((t) => t.name), ['read_file'], 'our tools are listed over MCP');
  yield ev({ type: 'message_start', message: { id: MSG1, usage: { input_tokens: 10, cache_read_input_tokens: 4 } } });
  yield ev({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'Checking. ' } });
  yield { type: 'assistant', parent_tool_use_id: null, message: { id: MSG1, model: 'claude-haiku-5-5', content: [{ type: 'text', text: 'Checking. ' }, { type: 'tool_use', id: TOOL_ID, name: 'mcp__gg__read_file', input: { path: '~/a.txt' } }] } };
  yield ev({ type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { input_tokens: 10, output_tokens: 5 } });
  yield ev({ type: 'message_stop' });
  const called = await ctx.rpc('tools/call', { name: 'read_file', arguments: { path: '~/a.txt' }, _meta: { 'claudecode/toolUseId': TOOL_ID } });
  assert.deepEqual(called.result.content, [{ type: 'text', text: 'pancake' }], 'the tool result goes back to Claude Code');
  yield { type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: TOOL_ID, content: [{ type: 'text', text: 'pancake' }] }] } };
  yield ev({ type: 'message_start', message: { id: MSG2, usage: {} } });
  yield ev({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'It says pancake.' } });
  yield { type: 'assistant', parent_tool_use_id: null, message: { id: MSG2, model: 'claude-haiku-5-5', content: [{ type: 'text', text: 'It says pancake.' }] } };
  yield ev({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { input_tokens: 20, output_tokens: 4 } });
  yield ev({ type: 'message_stop' });
  yield { type: 'result', subtype: 'success', is_error: false, result: 'It says pancake.', session_id: SESSION };
}

const ran = [];
const readFile = { name: 'read_file', description: 'Read a file', parameters: z.object({ path: z.string() }), execute: async (a) => { ran.push(a.path); return 'pancake'; } };
const { query, calls } = fakeQuery(toolRun);
let saved = null;
const agent = new ClaudeCodeAgent({
  model: 'claude-haiku-5-5', system: 'You are Engine.', tools: [readFile], maxTurns: 24, thinking: 'low',
  priorMessages: [{ role: 'user', content: 'hi' }, { role: 'assistant', content: [{ type: 'text', text: 'hello!' }] }],
  transformContext: (msgs) => msgs.map((m, i) => (i === msgs.length - 1 ? { ...m, content: `<live-state>now</live-state>\n\n${m.content}` } : m)),
  executable: '/bin/claude', cwd: '/home/me', env: { A: '1' }, query, onRateLimit: () => {}, onResume: (s) => { saved = s; },
});

const types = [];
for await (const e of agentEvents(agent.prompt('what is in a.txt?'))) types.push(e.type);
assert.deepEqual(types, ['text_delta', 'turn_end', 'tool_call_start', 'tool_call_end', 'checkpoint', 'text_delta', 'turn_end', 'agent_done'], 'SDK messages map to agent events');
assert.deepEqual(ran, ['~/a.txt'], 'the bridged tool ran once');

const o = calls.options;
assert.equal(o.systemPrompt.prompt, 'You are Engine.');
assert.deepEqual(o.tools, [], 'none of Claude Code\'s own tools');
assert.deepEqual(o.allowedTools, ['mcp__gg__read_file']);
assert.equal(o.cwd, '/home/me'); assert.equal(o.pathToClaudeCodeExecutable, '/bin/claude'); assert.deepEqual(o.env, { A: '1' });
assert.equal(o.effort, 'low'); assert.equal(o.maxTurns, 24); assert.equal(o.resume, undefined, 'a fresh session');
assert.deepEqual((await o.canUseTool('Bash', {})).behavior, 'deny', 'anything not ours is denied');
const sent = calls.inputs[0].message.content.map((p) => p.text).join('\n');
assert.match(sent, /<conversation_so_far>[\s\S]*User: hi[\s\S]*Assistant: hello!/, 'a fresh session is seeded with the history');
assert.match(sent, /<live-state>now<\/live-state>\n\nwhat is in a\.txt\?$/, 'the pending turn carries the live block');

const msgs = agent.getMessages();
assert.deepEqual(msgs.map((m) => m.role), ['system', 'user', 'assistant', 'user', 'assistant', 'tool', 'assistant']);
assert.equal(msgs[3].content, 'what is in a.txt?', 'the saved user turn has no live block');
assert.deepEqual(msgs[4].content.map((p) => p.type), ['text', 'tool_call']);
assert.equal(msgs[4].content[1].name, 'read_file', 'the MCP prefix is stripped');
assert.equal(msgs[5].content[0].content, 'pancake');
assert.equal(msgs[6].content[0].text, 'It says pancake.');
assert.equal(calls.closes, 1, 'the query is closed after the run');

// The next prompt continues the same Claude Code session, also after the agent is rebuilt from saved messages.
assert.equal(saved.sessionId, SESSION);
assert.equal(resumeId(saved, [...msgs, { role: 'user', content: 'and b?' }]), SESSION);
const fromDisk = msgs.map((m) => JSON.parse(JSON.stringify(m)));
assert.equal(resumeId(saved, [...fromDisk, { role: 'user', content: 'and b?' }]), SESSION, 'survives a save and reload');
assert.equal(resumeId(saved, [...msgs, { role: 'assistant', content: 'other route' }, { role: 'user', content: 'x' }]), undefined, 'turns from another provider start fresh');
assert.equal(resumeId(saved, msgs.slice(0, 3)), undefined, 'trimmed history starts fresh');
assert.equal(fingerprint({ role: 'user', content: [{ type: 'text', text: 'a' }, { type: 'image', data: 'x' }] }), fingerprint({ role: 'user', content: [{ type: 'text', text: 'a' }, { type: 'image', data: '' }] }), 'old images dropped on save keep the fingerprint');

// A failed run reaches the caller as an error, with Claude Code's own message.
async function* failing(ctx) {
  await ctx.nextInput();
  yield { type: 'assistant', parent_tool_use_id: null, message: { id: 'x', model: '<synthetic>', content: [{ type: 'text', text: 'API Error: 401 not logged in' }] } };
  yield { type: 'result', subtype: 'success', is_error: true, result: '' };
}
const bad = new ClaudeCodeAgent({ model: 'm', system: 's', tools: [], executable: '/bin/claude', cwd: '/', env: {}, query: fakeQuery(failing).query, onRateLimit: () => {} });
await assert.rejects(async () => { for await (const _ of agentEvents(bad.prompt('hi'))); }, /401 not logged in/);

// Stop: the run ends quietly and the dangling tool call gets a result.
const stopper = fakeQuery(async function* (ctx) {
  await ctx.nextInput();
  yield { type: 'assistant', parent_tool_use_id: null, message: { id: 'y', model: 'm', content: [{ type: 'tool_use', id: 't9', name: 'mcp__gg__read_file', input: { path: 'x' } }] } };
  await new Promise((r) => setTimeout(r, 30));
  yield { type: 'result', subtype: 'error_during_execution', errors: [] };
});
const ctl = new AbortController();
const stopped = new ClaudeCodeAgent({ model: 'm', system: 's', tools: [readFile], executable: '/bin/claude', cwd: '/', env: {}, query: stopper.query, signal: ctl.signal, onRateLimit: () => {} });
setTimeout(() => ctl.abort(), 10);
const stopTypes = [];
for await (const e of agentEvents(stopped.prompt('go'))) stopTypes.push(e.type);
assert.deepEqual(stopTypes, ['agent_done']);
assert.equal(stopper.calls.interrupts, 1, 'Claude Code is interrupted');
assert.equal(stopped.getMessages().at(-1).content[0].isError, true, 'the open tool call is closed');

// done:true (a tool result with endRun): the run ends right after the tool, with no model call after it. Claude Code
// is interrupted before its next answer, and whatever it started is dropped.
{
  const finisher = fakeQuery(async function* (ctx) {
    await ctx.nextInput();
    yield { type: 'system', subtype: 'init', session_id: SESSION };
    yield { type: 'assistant', parent_tool_use_id: null, message: { id: 'f1', model: 'm', content: [{ type: 'tool_use', id: 't1', name: 'mcp__gg__click', input: {} }] } };
    yield ev({ type: 'message_stop' });
    const called = await ctx.rpc('tools/call', { name: 'click', arguments: {}, _meta: { 'claudecode/toolUseId': 't1' } });
    assert.deepEqual(called.result.content, [{ type: 'text', text: 'Clicked.' }], 'Claude Code gets the result as usual');
    yield { type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: 'Clicked.' }] }] } };
    yield { type: 'assistant', parent_tool_use_id: null, message: { id: 'f2', model: 'm', content: [{ type: 'text', text: 'Done!' }] } };
    yield { type: 'result', subtype: 'error_during_execution', errors: [] };
  });
  const click = { name: 'click', description: 'Click', parameters: z.object({}), execute: async () => ({ content: 'Clicked.', endRun: true }) };
  const a = new ClaudeCodeAgent({ model: 'm', system: 's', tools: [click], executable: '/bin/claude', cwd: '/', env: {}, query: finisher.query, onRateLimit: () => {} });
  const seen = [];
  for await (const e of agentEvents(a.prompt('click it'))) seen.push(e.type);
  assert.deepEqual(seen, ['turn_end', 'tool_call_start', 'tool_call_end', 'checkpoint', 'agent_done'], 'nothing after the finishing tool');
  assert.equal(finisher.calls.interrupts, 1, 'Claude Code is stopped before its next answer');
  const kept = a.getMessages();
  assert.equal(kept.at(-1).role, 'tool', 'the history ends with the tool result');
  assert.equal(kept.at(-1).content[0].content, 'Clicked.');
  assert.equal('endRun' in kept.at(-1).content[0], false, 'endRun is never saved');
  assert.ok(!JSON.stringify(kept).includes('Done!'), 'the cut-off answer is dropped');
}

// Warm spare: once a run ends, the next one's Claude Code is started ahead (same options, the session to resume)
// and the next prompt takes it instead of starting one; its tools still go through our bridge.
{
  const cold = fakeQuery(toolRun), warmed = fakeQuery(toolRun), starts = [];
  let closes = 0;
  const startup = async ({ options }) => { starts.push(options); return { query: (prompt) => warmed.query({ prompt, options }), close: () => { closes++; } }; };
  const opts = { model: 'claude-haiku-5-5', system: 'You are Engine.', tools: [readFile], executable: '/bin/claude', cwd: '/', env: {}, onRateLimit: () => {}, keepWarm: true, query: cold.query, startup };
  const a = new ClaudeCodeAgent(opts);
  ran.length = 0;
  for await (const _ of agentEvents(a.prompt('one'))) {}
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(starts.length, 1, 'a spare is started when the run ends');
  assert.equal(starts[0].resume, SESSION, 'the spare continues the same session');
  const types2 = [];
  for await (const e of agentEvents(a.prompt('two'))) types2.push(e.type);
  assert.ok(warmed.calls.options, 'the next prompt runs on the spare');
  assert.equal(cold.calls.inputs.length, 1, 'no second cold start');
  assert.ok(types2.includes('tool_call_end') && types2.at(-1) === 'agent_done', 'tool events still arrive through the spare');
  assert.deepEqual(ran, ['~/a.txt', '~/a.txt'], 'the spare served our tool');
  a.warm();
  const bq = fakeQuery(toolRun);
  const b = new ClaudeCodeAgent({ ...opts, model: 'claude-sonnet-5-5', query: bq.query });
  for await (const _ of agentEvents(b.prompt('other model'))) {}
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(bq.calls.inputs.length, 1, 'a spare made for other options is not used');
  assert.equal(closes, 0, 'two spares (the chat and the operator) are kept side by side');
  const c = new ClaudeCodeAgent({ ...opts, model: 'claude-opus-5-5', query: fakeQuery(toolRun).query });
  for await (const _ of agentEvents(c.prompt('third model'))) {}
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(closes, 0, 'a third (the "for me?" check in a listening session) fits too');
  const d = new ClaudeCodeAgent({ ...opts, model: 'claude-fable-5-2', query: fakeQuery(toolRun).query });
  for await (const _ of agentEvents(d.prompt('fourth model'))) {}
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(closes, 0, 'and the stronger model the operator turns to');
  const e = new ClaudeCodeAgent({ ...opts, model: 'claude-haiku-5-5', system: 'other', query: fakeQuery(toolRun).query });
  for await (const _ of agentEvents(e.prompt('fifth kind'))) {}
  await new Promise((r) => setTimeout(r, 0));
  assert.ok(closes >= 1, 'a fifth kind of spare lets the oldest go');
  closeSpare();
  // The operator keeps two: words worked out ahead that then change take one, the real ones the other.
  const from = starts.length, op = () => new ClaudeCodeAgent({ ...opts, tools: [], oneOff: true, spares: 2 });
  op().warm();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(starts.length - from, 2, 'two started');
  op().warm();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(starts.length - from, 2, 'and not two more');
  closeSpare();
}
// A spare that died while waiting: the prompt falls back to a fresh start.
{
  const cold = fakeQuery(toolRun);
  const dead = { query: () => Object.assign((async function* () { throw new Error('process exited'); })(), { interrupt: async () => {}, close: () => {} }), close: () => {} };
  const opts = { model: 'm', system: 's', tools: [readFile], executable: '/bin/claude', cwd: '/', env: {}, onRateLimit: () => {}, keepWarm: true, query: cold.query, startup: async () => dead };
  const c = new ClaudeCodeAgent(opts);
  c.warm();
  const types3 = [];
  for await (const e of agentEvents(c.prompt('hi'))) types3.push(e.type);
  assert.equal(types3.at(-1), 'agent_done', 'the run still completes');
  assert.equal(cold.calls.inputs.length, 1, 'it started Claude Code afresh');
  closeSpare();
}

// The handed-over transcript keeps tool calls out of what the assistant said, so they aren't copied into replies.
{
  const { renderTranscript } = await import('../claudecode.mjs');
  const t = renderTranscript([
    { role: 'user', content: 'what is on my screen?' },
    { role: 'assistant', content: [{ type: 'text', text: 'Reading the page now.\n[called read_window {"target":"browser"}]' }, { type: 'tool_call', id: 't1', name: 'read_window', args: { target: 'browser' } }] },
    { role: 'tool', content: [{ type: 'tool_result', toolCallId: 't1', content: 'Brave Browser — Electrobun' }] },
    { role: 'assistant', content: [{ type: 'text', text: 'Electrobun is open.' }] },
  ], 10_000);
  assert.ok(!/\[called/.test(t), 'no "[called …]" lines, also not ones saved from before');
  assert.match(t, /Assistant: Reading the page now\.\n\nTool use: read_window \{"target":"browser"\}\n\nTool result: Brave Browser — Electrobun\n\nAssistant: Electrobun is open\./);
  assert.match(t, /never text to write in a reply/);
}
console.log('claudecode ok');

// Regression (#101): after an update moved the pinned version, a signed-in user was told to sign in again. The
// missing binary is fetched in the background; a request meanwhile says it's updating, and a failed fetch says why.
{
  let bin = null, fetches = 0, fail = null;
  const logs = [];
  const cc = claudeCodeInstaller({
    resolve: () => bin,
    ensure: async () => { fetches++; await new Promise((r) => setTimeout(r, 5)); if (fail) throw fail; bin = '/cc/claude'; return bin; },
    log: (r) => logs.push(r),
  });
  const started = cc.start();
  assert.throws(() => cc.binary(), (e) => e.message === CLAUDE_CODE_UPDATING, 'a request during the fetch says it is updating');
  assert.equal(fetches, 1, 'launch and a request share one fetch');
  await started;
  assert.equal(cc.binary(), '/cc/claude');
  assert.deepEqual(logs, [{ ok: true }]);
  assert.equal(cc.start(), null, 'nothing to fetch once installed');

  bin = null; fail = new Error('fetch failed');
  await cc.start();
  assert.throws(() => cc.binary(), /Claude Code didn't update: fetch failed/, 'the next request says why it failed');
  assert.equal(fetches, 3, 'and tries again');
  fail = null;
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(cc.binary(), '/cc/claude', 'the retry installed it');
}

// The SDK drives gg-core's pinned Claude Code binary: updating one without the other is a version mismatch.
{
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.dependencies['@anthropic-ai/claude-agent-sdk'], CLAUDE_CODE_MANIFEST.sdkVersion, `@anthropic-ai/claude-agent-sdk must stay on ${CLAUDE_CODE_MANIFEST.sdkVersion}, the version gg-core's Claude Code is pinned to`);
}

// The SDK's "allowedTools shadows canUseTool" warning (one per start) is left out; any other warning still shows.
{
  const seen = [];
  const on = (w) => seen.push(w.code ?? w.name);
  process.on('warning', on);
  process.emitWarning('canUseTool will not be invoked for: mcp__gg__read_file', { code: 'CLAUDE_SDK_CAN_USE_TOOL_SHADOWED' });
  process.emitWarning('canUseTool will not be invoked', 'Warning', 'CLAUDE_SDK_CAN_USE_TOOL_SHADOWED');
  process.emitWarning('something else (expected in this test)', { code: 'ENGINE_TEST_WARNING' });
  await new Promise((r) => setTimeout(r, 10));
  process.off('warning', on);
  assert.deepEqual(seen, ['ENGINE_TEST_WARNING']);
}

// oneOff (the operator's looks): each call is a new conversation, and from the second on a process is already waiting.
// The spare used to be tied to the finished conversation, so no later look ever took it.
{
  const { ClaudeCodeAgent: Agent, closeSpare: close } = await import('../claudecode.mjs');
  let n = 0;
  const query = () => {
    const id = `one-${++n}`;
    const g = (async function* () {
      yield { type: 'system', subtype: 'init', session_id: id };
      yield { type: 'assistant', message: { id, content: [{ type: 'text', text: 'done' }] } };
      yield { type: 'result', subtype: 'success', is_error: false };
    })();
    return Object.assign(g, { interrupt: async () => {}, close() {} });
  };
  const warm = [];
  for (let i = 0; i < 3; i++) {
    const a = new Agent({ model: 'm', system: 'one-off', tools: [], maxTurns: 1, executable: 'x', env: {}, cwd: '/', keepWarm: true, oneOff: true, query, startup: async () => ({ query, close() {} }), onRateLimit() {}, onProcess: (p) => warm.push(p.warm) });
    for await (const _ of a.prompt('look')) { /* run it */ }
  }
  close();
  assert.deepEqual(warm, [false, true, true]);
}

// The first operator worker may still be starting when it's taken. Prepare
// one replacement without a prompt. Stop must win over late startup, even
// when it fails and would normally cause a cold retry.
for (const fail of [false, true]) {
  const ctl = new AbortController(), pending = Promise.withResolvers(), starts = [], calls = [];
  let closed = 0;
  const startup = async ({ options }) => {
    const n = starts.push(options);
    if (n === 1) await pending.promise;
    return {
      close() { if (n === 1) closed++; },
      query(input) {
        const g = (async function* () {
          for await (const item of input) { calls.push([n, item.message.content[0].text]); break; }
          yield { type: 'result', subtype: 'success', is_error: false };
        })();
        return Object.assign(g, { interrupt: async () => {}, close() {} });
      },
    };
  };
  const tick = () => new Promise(r => setImmediate(r));
  const run = async (options, text) => { for await (const _ of agentEvents(new ClaudeCodeAgent(options).prompt(text))) {} };
  const opts = { model: 'm', system: 'operator', tools: [], executable: 'x', cwd: '/', env: { PROFILE: 'A' },
    keepWarm: true, oneOff: true, spares: 2, startup, query: () => assert.fail('unexpected cold query') };
  new ClaudeCodeAgent({ ...opts, spares: 1 }).warm();
  let finished = false;
  const first = run({ ...opts, signal: ctl.signal }, 'cancel this').then(() => { finished = true; });
  await tick();
  assert.equal(starts.length, 2, 'exactly one started before the first handshake finishes');
  assert.deepEqual(calls, []);
  ctl.abort();
  await tick();
  assert.equal(finished, true, 'Stop does not wait for the handshake');
  await first;
  assert.equal(starts[0].abortController.signal.aborted, true);
  assert.equal(starts[1].abortController.signal.aborted, false);
  if (fail) pending.reject(new Error('startup failed')); else pending.resolve();
  await tick();
  assert.equal(closed, fail ? 0 : 1);
  assert.deepEqual(calls, [], 'no late prompt on either route');

  // A different environment must not borrow the replacement.
  const b = { ...opts, env: { PROFILE: 'B' }, spares: 1 };
  new ClaudeCodeAgent(b).warm();
  await run(b, 'separate');
  await run(opts, 'next');
  assert.equal(starts[calls[0][0] - 1].env.PROFILE, 'B');
  assert.deepEqual(calls.slice(1), [[2, 'next']]);
  assert.ok(starts.every(o => !o.resume));
  await run({ ...opts, signal: AbortSignal.abort() }, 'already stopped');
  assert.equal(calls.length, 2);
  closeSpare();
}

// A failed handshake without Stop falls back once. The next look can use
// the replacement, without replaying the previous prompt or conversation.
{
  const reply = async function* (ctx) {
    await ctx.nextInput();
    yield { type: 'result', subtype: 'success', is_error: false };
  };
  const cold = fakeQuery(reply), spare = fakeQuery(reply);
  let first = true;
  const opts = { model: 'm', system: 'operator', tools: [], executable: 'x', cwd: '/', env: {},
    keepWarm: true, oneOff: true, spares: 2, query: cold.query, startup: async ({ options }) => {
      if (first) { first = false; throw new Error('worker exited'); }
      return { query: prompt => spare.query({ prompt, options }), close() {} };
    } };
  new ClaudeCodeAgent({ ...opts, spares: 1 }).warm();
  for (const text of ['first', 'second']) {
    for await (const _ of agentEvents(new ClaudeCodeAgent(opts).prompt(text))) {}
  }
  assert.deepEqual(cold.calls.inputs.map(m => m.message.content[0].text), ['first']);
  assert.deepEqual(spare.calls.inputs.map(m => m.message.content[0].text), ['second']);
  closeSpare();
}

// The boot process gets the SDK default before it appears in process.env.
{
  const { default: manifest } = await import('../package.json', { with: { type: 'json' } });
  const sdk = manifest.dependencies['@anthropic-ai/claude-agent-sdk'];
  assert.match(sdk, /^\d+\.\d+\.\d+$/, 'spare matching assumes an exact SDK pin');
  const starts = [];
  const warm = async env => {
    new ClaudeCodeAgent({ model: 'm', system: 'operator', tools: [], executable: 'x', cwd: '/', env, keepWarm: true,
      startup: async ({ options }) => { starts.push(options.env); return { close() {} }; } }).warm();
    await new Promise(r => setImmediate(r));
  };
  await warm({ CLAUDE_CONFIG_DIR: 'A' });
  await warm({ CLAUDE_AGENT_SDK_VERSION: sdk, CLAUDE_CONFIG_DIR: 'A' });
  assert.deepEqual(starts, [{ CLAUDE_CONFIG_DIR: 'A' }], 'same effective environment, child options untouched');
  await warm({ CLAUDE_AGENT_SDK_VERSION: 'override', CLAUDE_CONFIG_DIR: 'A' });
  await warm({ CLAUDE_AGENT_SDK_VERSION: sdk, CLAUDE_CONFIG_DIR: 'B' });
  assert.equal(starts.length, 3, 'version and profile overrides stay isolated');
  closeSpare();
}
