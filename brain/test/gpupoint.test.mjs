// GPU mode (gpupoint.mjs): the pointer's prompt and answer, its download → start → point → off cycle against a fake
// llama-server, and act_in_app's click_on step against a fake hands helper. Run: npm test
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  RUNTIMES, WEIGHTS, createGpuPointer, firstSize, parseGpuCounters, parsePoint, pointPrompt, pointRequest, serverArgs,
} from '../gpupoint.mjs';

// The answer: JSON, Click(x, y) or a bare pair, on the 0–1000 grid; anything else is no point.
assert.deepEqual(parsePoint('{"x":552,"y":404}'), { x: 552, y: 404 });
assert.deepEqual(parsePoint('{"x": 12.6, "y": 1000}'), { x: 13, y: 1000 });
assert.deepEqual(parsePoint('Click(10, 20)'), { x: 10, y: 20 });
assert.deepEqual(parsePoint('300, 400'), { x: 300, y: 400 });
assert.equal(parsePoint('{"x":1200,"y":5}'), null, 'off the grid');
assert.equal(parsePoint('I cannot find it'), null);
assert.equal(parsePoint(''), null);

// The request: the picture first, then H Company's localization prompt; a JSON answer, no thinking, nothing random.
const req = pointRequest('QUJD', 'the like button');
assert.equal(req.messages[0].content[0].image_url.url, 'data:image/jpeg;base64,QUJD');
assert.match(req.messages[0].content[1].text, /^Localize an element on the GUI image/);
assert.match(req.messages[0].content[1].text, /Your target is:\nthe like button$/);
assert.equal(req.temperature, 0);
assert.deepEqual(req.chat_template_kwargs, { enable_thinking: false });
assert.equal(req.response_format.type, 'json_schema');
assert.deepEqual(req.response_format.json_schema.schema.required, ['x', 'y']);
assert.match(pointPrompt('  Timeout  '), /\nTimeout$/);

// The server runs only on this computer, all on the GPU.
const args = serverArgs({ model: 'm.gguf', mmproj: 'p.gguf', port: 4567 });
assert.deepEqual(args.slice(0, 6), ['-m', 'm.gguf', '--mmproj', 'p.gguf', '-ngl', '999']);
assert.equal(args[args.indexOf('--host') + 1], '127.0.0.1');
assert.equal(args[args.indexOf('--port') + 1], '4567');

// Pinned downloads: every file has a size and a SHA-256, and the weights come from one commit.
for (const m of [WEIGHTS, ...RUNTIMES]) for (const f of m.files) { assert.ok(f.size > 0, f.name); assert.match(f.sha256, /^[0-9a-f]{64}$/, f.name); }
assert.match(WEIGHTS.base, /\/resolve\/[0-9a-f]{40}\/$/);
assert.equal(RUNTIMES[0].label, 'CUDA');
assert.ok(firstSize() > 1500 && firstSize() < 2500, `first download ${firstSize()} MB`);

// Windows' graphics memory counters: per process, biggest first, in MB.
assert.deepEqual(parseGpuCounters('120|Engine|2621440000\r\n44|llama-server|1572864000\nbad line\n9||1048576\n'),
  [{ pid: 120, name: 'Engine', mb: 2500 }, { pid: 44, name: 'llama-server', mb: 1500 }, { pid: 9, name: 'process 9', mb: 1 }]);

// The whole cycle against fakes: download (checked by hash), start, warm, point, then off stops the server.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-gpupoint-'));
const blob = (s) => Buffer.from(s);
const file = (name, data) => ({ name, size: data.length, sha256: createHash('sha256').update(data).digest('hex'), data });
const wFiles = [file('w.gguf', blob('weights')), file('p.gguf', blob('projector'))];
const rFiles = [file('llama-server.exe', blob('server'))];
const weights = { id: 'w-test', base: 'https://models.test/', files: wFiles.map(({ data, ...f }) => f) };
const runtimes = [{ id: 'cuda-test', label: 'CUDA', base: 'https://rt.test/', files: rFiles.map(({ data, ...f }) => f) },
  { id: 'vk-test', label: 'Vulkan', base: 'https://rt.test/', files: rFiles.map(({ data, ...f }) => f) }];
const served = new Map([...wFiles.map((f) => [`https://models.test/${f.name}`, f.data]), ...rFiles.map((f) => [`https://rt.test/${f.name}`, f.data])]);
let healthOk = false, answer = '{"x":250,"y":750}';
const asked = [];
const fetchImpl = async (url, opts = {}) => {
  if (served.has(url)) { const d = served.get(url); return new Response(d, { status: 200 }); }
  if (url.endsWith('/health')) return new Response('{}', { status: healthOk ? 200 : 503 });
  if (url.endsWith('/v1/chat/completions')) { asked.push(JSON.parse(opts.body)); return Response.json({ choices: [{ message: { content: answer } }] }); }
  throw new Error(`unexpected fetch ${url}`);
};
const spawned = [];
const spawnImpl = (exe, a) => {
  const c = new EventEmitter();
  Object.assign(c, { pid: 4242, exitCode: null, stdout: new EventEmitter(), stderr: new EventEmitter(), exe, args: a, killed: false });
  c.kill = () => { c.killed = true; c.exitCode = 0; setImmediate(() => c.emit('exit', 0)); return true; };
  spawned.push(c);
  setTimeout(() => { c.stderr.emit('data', 'load_tensors: offloaded 25/25 layers to GPU\n'); healthOk = true; }, 30);
  return c;
};
const ran = [];
const run = async (cmd, a) => {
  ran.push([cmd, ...a]);
  if (cmd === 'nvidia-smi' && a[0] === '-L') return { err: null, stdout: 'GPU 0: NVIDIA GeForce RTX 5050 Laptop GPU', stderr: '' };
  if (cmd === 'powershell') return { err: null, stdout: '4242|llama-server|1572864000\n77|Engine|2621440000\n', stderr: '' };
  return { err: new Error('no'), stdout: '', stderr: '' };
};
const logs = [];
const p = createGpuPointer({ platform: 'win32', fetchImpl, spawnImpl, run, dirOf: (m) => path.join(tmp, m.id), models: { weights, runtimes }, pollMs: 10, log: (k, d) => logs.push([k, d]) });
assert.equal(p.ready(), false);
await assert.rejects(p.point('QUJD', 'x'), /GPU mode is off/);
await p.enable();
assert.equal(p.state().status, 'ready', JSON.stringify(p.state()));
assert.equal(p.state().backend, 'CUDA');
assert.equal(p.state().vramMB, 1500, 'its own graphics memory, from the counters');
assert.equal(spawned.length, 1);
assert.equal(spawned[0].args[spawned[0].args.indexOf('-m') + 1], path.join(tmp, 'w-test', 'w.gguf'));
assert.equal(asked.length, 1, 'warmed with one blank picture');
const pt = await p.point('QUJD', 'the like button');
assert.deepEqual({ x: pt.x, y: pt.y }, { x: 250, y: 750 });
assert.ok(Number.isFinite(pt.ms));
assert.match(asked.at(-1).messages[0].content[1].text, /the like button$/);
answer = 'not a point';
await assert.rejects(p.point('QUJD', 'x'), /gave no point/);
assert.deepEqual((await p.vramUsers()).map((u) => u.name), ['Engine', 'llama-server']);
// Off: the server is stopped (its graphics memory goes with it) and pointing stops.
p.disable();
assert.equal(spawned[0].killed, true);
assert.equal(p.state().status, 'off');
assert.equal(p.ready(), false);
await assert.rejects(p.point('QUJD', 'x'), /GPU mode is off/);
assert.ok(logs.some(([k]) => k === 'gpu_point_ready') && logs.some(([k]) => k === 'gpu_point_off'));

// On again: nothing to download, the server starts again.
healthOk = false;
await p.enable();
assert.equal(p.state().status, 'ready');
assert.equal(spawned.length, 2);
p.shutdown();

// A CUDA server that won't start: the Vulkan build is tried next.
{
  const kids = [];
  const p2 = createGpuPointer({ platform: 'win32', fetchImpl: async (url, o) => (url.endsWith('/health') ? new Response('{}', { status: kids.length > 1 ? 200 : 503 }) : fetchImpl(url, o)),
    spawnImpl: (exe, a) => {
      const c = spawnImpl(exe, a);
      kids.push(c);
      if (kids.length === 1) setTimeout(() => { c.exitCode = 1; c.emit('exit', 1); }, 5); // CUDA dies while loading
      return c;
    }, run, dirOf: (m) => path.join(tmp, m.id), models: { weights, runtimes }, pollMs: 10 });
  await p2.enable();
  assert.equal(p2.state().status, 'ready', JSON.stringify(p2.state()));
  assert.equal(p2.state().backend, 'Vulkan');
  p2.shutdown();
}

// Not Windows: no GPU mode.
{
  const p3 = createGpuPointer({ platform: 'linux', fetchImpl, spawnImpl, run });
  assert.equal(p3.supported, false);
  await p3.enable();
  assert.equal(p3.state().status, 'error');
  assert.deepEqual(await p3.vramUsers(), []);
}
fs.rmSync(tmp, { recursive: true, force: true });

console.log('gpupoint: ok');
