// A stand-in for the Claude Code CLI, as the SDK runs it (stream-json both ways). It takes RIG_START ms to start and
// RIG_FIRST ms to its first word, then writes a line every RIG_LINE ms. What it answers comes from RIG_REPLIES:
// { "<words>": [["line", …] per look] }. Anything that isn't an operator look gets "Done.".
import fs from 'node:fs';
import readline from 'node:readline';

const n = (k, d) => Number(process.env[k] ?? d);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
const note = (o) => fs.appendFileSync(process.env.RIG_LOG, `${JSON.stringify({ at: Date.now(), ...o })}\n`);
if (process.argv.includes('auth')) { say({ loggedIn: true, authMethod: 'claude.ai' }); process.exit(0); }
const model = (process.argv.find((a) => a.startsWith('--model=')) ?? `=${process.argv[process.argv.indexOf('--model') + 1]}`).split('=')[1];
const started = wait(n('RIG_START', 700));
const session = `rig-${process.pid}`;
const ev = (event) => say({ type: 'stream_event', event, parent_tool_use_id: null, session_id: session, uuid: `u${Math.random()}` });
let turn = 0;

async function reply(m) {
  await started;
  const text = (Array.isArray(m.message.content) ? m.message.content : [{ type: 'text', text: m.message.content }]).filter((p) => p.type === 'text').map((p) => p.text).join('\n');
  const words = text.match(/^\S+ said: "(.*)"$/m)?.[1], look = Number(text.match(/^This is look (\d+)/m)?.[1] ?? 1);
  const replies = JSON.parse(fs.readFileSync(process.env.RIG_REPLIES, 'utf8'));
  const key = Object.keys(replies).find((k) => k.toLowerCase() === String(words ?? '').toLowerCase().replace(/[.!,]+$/, ''));
  const lines = words == null ? ['Done.'] : replies[key]?.[look - 1] ?? ['handoff'];
  note({ model, words: words ?? null, look, chars: text.length, known: !!key });
  say({ type: 'system', subtype: 'init', session_id: session, model, tools: [], mcp_servers: [], uuid: 'init' });
  await wait(n('RIG_FIRST', 600));
  const id = `msg_${process.pid}_${++turn}`;
  ev({ type: 'message_start', message: { id, type: 'message', role: 'assistant', model, content: [], usage: { input_tokens: 10, output_tokens: 0 } } });
  ev({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
  for (const l of lines) { ev({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: `${l}\n` } }); await wait(n('RIG_LINE', 80)); }
  ev({ type: 'content_block_stop', index: 0 });
  say({ type: 'assistant', parent_tool_use_id: null, session_id: session, uuid: 'a', message: { id, type: 'message', role: 'assistant', model, content: [{ type: 'text', text: `${lines.join('\n')}\n` }], usage: { input_tokens: 10, output_tokens: 5 } } });
  ev({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { input_tokens: 10, output_tokens: 5 } });
  ev({ type: 'message_stop' });
  say({ type: 'result', subtype: 'success', is_error: false, result: lines.join('\n'), session_id: session, num_turns: 1, duration_ms: 1, duration_api_ms: 1, total_cost_usd: 0, usage: { input_tokens: 10, output_tokens: 5 }, uuid: 'r' });
}
let last = Promise.resolve();
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  let m;
  try { m = JSON.parse(line); } catch { return; }
  if (m.type === 'control_request') started.then(() => say({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { commands: [], models: [], account: {}, output_style: 'default', available_output_styles: [] } } }));
  else if (m.type === 'user') last = last.then(() => reply(m));
}).on('close', () => last.then(() => process.exit(0)));
