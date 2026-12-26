// Offline sidecar benchmark. Run from brain with node bench/performance.mjs [fold|sound|shot|reads|switch].
// To test a previous revision, run the same script with that revision's brain as the working directory.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const [mode, worker] = process.argv.slice(2);
const load = (name) => import(pathToFileURL(join(process.cwd(), name + '.mjs')));
async function fixture(name) {
  if (name === 'shot') {
    // Only the file-backed feed path. Never start a real helper or fall back to desktop capture.
    process.env.ENGINE_HANDS = join(process.env.HOME, 'missing.mjs');
    const { createTools, screenFeed } = await load('tools');
    const { tools, nextTurn } = createTools({ allowActions: () => false });
    const shot = tools.find((t) => t.name === 'take_screenshot');
    const file = join(process.env.HOME, 'frame.jpg');
    writeFileSync(file, Buffer.alloc(512 * 1024, 42));
    Object.defineProperty(process, 'platform', { value: 'darwin' });
    return () => {
      nextTurn();
      screenFeed.event({ ev: 'frame', file, pixels: [1200, 800], window: { id: 1, app: 'Test', bounds: [0, 0, 1200, 800] } });
      return shot.execute({ target: 'front' }, {});
    };
  }
  if (name === 'switch' || name === 'sound') {
    const { findOpen } = await load('switcher');
    const windows = Array.from({ length: 32 }, (_, id) => ({ id, app: 'Editor', title: 'Project notes and meeting agenda ' + id }));
    windows[2].app = 'Discord';
    const tabs = Array.from({ length: 64 }, (_, i) => ({ window: 1, app: 'Chrome', tab: 'Project documentation - issue ' + i }));
    const hands = async (verb) => {
      assert.ok(verb === 'windows' || verb === 'tabs');
      return verb === 'windows' ? { windows } : { tabs };
    };
    return () => findOpen(hands, name === 'sound' ? 'discard' : 'Discord', { all: true, platform: 'win32' });
  }
  const { planFold, fitContext } = await load('store');
  const fold = name === 'fold';
  const result = fold ? 'x'.repeat(900) : 'Browser\n' + 'button: Open document\n'.repeat(250);
  const history = Array.from({ length: fold ? 150 : 24 }, (_, id) => [
    { role: 'user', content: 'Show me document ' + id },
    { role: 'assistant', content: [{ type: 'tool_call', name: fold ? 'read_file' : 'read_window', args: { path: 'notes/' + id }, id }] },
    { role: 'tool', content: [{ toolCallId: id, content: result }] },
    { role: 'assistant', content: 'Done.' },
  ]).flat();
  return fold ? () => planFold(history, { trigger: 36000 }) : () => fitContext(history, { budgetTokens: 48000 });
}

if (worker) {
  const run = await fixture(mode);
  const times = [];
  let result;
  for (let i = 0; i < 31; i++) {
    const start = performance.now();
    result = await run();
    if (!i || i > 20) times.push(performance.now() - start);
    if (mode === 'switch' || mode === 'sound') assert.equal(result.w?.id, 2);
    if (mode === 'shot') assert.equal(result.content[1].data.length, 699052);
    if (mode === 'fold') assert.ok(result.ok);
    if (mode === 'reads') assert.match(result[2].content[0].content, /trimmed/);
  }
  const digest = createHash('sha256').update(JSON.stringify(result)).digest('hex');
  // No need to wait for switcher's tab timeouts.
  process.stdout.write(JSON.stringify({ times, digest }), () => process.exit());
} else {
  const cases = ['fold', 'sound', 'shot', 'reads', 'switch'];
  if (mode) assert.ok(cases.includes(mode));
  for (const name of mode ? [mode] : cases) {
    const cold = [], warm = [], outputs = new Set();
    for (let i = 0; i < 21; i++) {
      const home = mkdtempSync(join(tmpdir(), 'engine-bench-'));
      try {
        const env = { ...process.env, HOME: home, USERPROFILE: home, ENGINE_DATA_DIR: home, TMPDIR: home, TEMP: home, TMP: home };
        const r = spawnSync(process.execPath, [process.argv[1], name, 'worker'], { env, encoding: 'utf8' });
        assert.equal(r.status, 0, r.stderr);
        const { times, digest } = JSON.parse(r.stdout);
        cold.push(times.shift());
        warm.push(...times);
        outputs.add(digest);
      } finally { rmSync(home, { recursive: true, force: true }); }
    }
    assert.equal(outputs.size, 1);
    for (const [label, times] of Object.entries({ cold, warm })) {
      times.sort((a, b) => a - b);
      const ms = (q) => times[Math.ceil(q * times.length) - 1].toFixed(4);
      console.log(name, label, times.length, 'p50/p95 ms', ms(.5), ms(.95), [...outputs][0].slice(0, 12));
    }
  }
}
