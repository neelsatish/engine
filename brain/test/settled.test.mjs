// A single operator look can reuse its last settled UI read, never an action's id check.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { settledFront } from '../pointing.mjs';

const win = { id: 7, app: 'Editor', title: 'Test', bounds: [0, 0, 800, 600] };
const front = { ...win, frontApp: true };
const sample = { read: { window: win, controls: [{ id: 1, role: 'button', label: 'Tools' }] }, turn: 1, at: 10 };
assert.equal(settledFront(sample, [front], 1, 130), sample.read);
for (const list of [null, [], [win], [front, front], ...[
  { id: 9 }, { app: 'Other' }, { title: 'New' }, { bounds: [1, 0, 800, 600] }, { bounds: null },
].map((patch) => [{ ...front, ...patch }])]) assert.equal(settledFront(sample, list, 1, 20), null);
for (const [turn, now] of [[2, 20], [1, 9], [1, 131]]) assert.equal(settledFront(sample, [front], turn, now), null);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-settle-'));
const platform = process.platform;
try {
  const fake = path.join(dir, 'hands.mjs'), log = path.join(dir, 'calls');
  fs.writeFileSync(fake, `
    import fs from 'node:fs';
    const [cmd, arg] = process.argv.slice(2);
    fs.appendFileSync(${JSON.stringify(log)}, cmd+'\\n');
    const window = ${JSON.stringify(front)};
    if (cmd === 'capture') fs.writeFileSync(arg, 'image');
    if (cmd === 'locate' && process.env.TEST_MOVED) window.bounds[0] = 20;
    console.log(JSON.stringify({ok:true, window, windows:[window], pixels:[800,600], controls:[], done:['drag']}));
  `);
  process.env.ENGINE_HANDS = fake;
  process.env.ENGINE_HANDS_SERVE = '0';
  Object.defineProperty(process, 'platform', { value: 'win32' });
  const { createTools } = await import('../tools.mjs');
  const { tools, nextTurn } = createTools({ allowActions: () => true, ui: () => {} });
  const tool = (name) => tools.find((t) => t.name === name);
  const calls = () => fs.readFileSync(log, 'utf8').trim().split('\n');
  nextTurn();
  const read = tool('read_window'), act = tool('act_in_app');
  await read.execute({ target: 'front' }, { settled: { ...sample, at: performance.now() - 200 } });
  assert.deepEqual(calls(), ['windows', 'ui'], 'expired samples fall back to a full read');
  await assert.rejects(read.execute({ target: 'front' }, { settled: sample, signal: AbortSignal.abort() }), { name: 'AbortError' });
  assert.deepEqual(calls(), ['windows', 'ui', 'windows'], 'Stop prevents a fallback read');
  const drag = { steps: [{ do: 'drag', x: 20, y: 20, to_x: 80, to_y: 80 }], quick: true };
  await tool('take_screenshot').execute({ target: 'front' }, {});
  await act.execute(drag, {});
  assert.deepEqual(calls().slice(-3), ['capture', 'locate', 'act']);
  process.env.TEST_MOVED = '1';
  await tool('take_screenshot').execute({ target: 'front' }, {});
  await assert.rejects(act.execute(drag, {}), /moved or closed/);
  assert.equal(calls().filter((c) => c === 'act').length, 1);
} finally {
  Object.defineProperty(process, 'platform', { value: platform });
  fs.rmSync(dir, { recursive: true, force: true });
}
