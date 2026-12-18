// Blender (blender.mjs): finding Blender's folders, putting the bridge in them, the live-state line, the tool's
// checks and answers. Blender itself is faked (send); the bridge's Python is only compiled here (python3 if present);
// it was run against real bpy 4.2 and 5.3 when written. Run: npm test
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { blenderInLine, configRoot, createBlender, createBlenderTools, findVersions, isBlender, versionInTitle } from '../blender.mjs';
import { BRIDGE_FILE, BRIDGE_VERSION, PORTS, bridgeSource } from '../blenderbridge.mjs';
import { BLENDER_GUIDE, GUIDE_TOPICS, guideSection } from '../blenderguide.mjs';
import { isYes } from '../safety.mjs';

// ---------- recognizing Blender ----------
assert.ok(isBlender({ app: 'Blender', title: 'car.blend - Blender 5.3' }));
assert.ok(isBlender({ app: 'blender', title: '' }));
assert.ok(isBlender({ app: 'App', title: 'Blender 4.2' }), 'by title alone');
assert.ok(!isBlender({ app: 'Opera', title: 'How to model a car in Blender - YouTube - Opera' }), 'a page about Blender is not Blender');
assert.ok(!isBlender(null));
assert.ok(blenderInLine('- Right now Neel is in Blender — "car.blend - Blender 5.3". This was just checked…'));
assert.ok(!blenderInLine('- Right now Neel is in Opera — "Blender tutorial - YouTube". This was just checked…'));
assert.equal(versionInTitle('car.blend - Blender 5.3'), '5.3');
assert.equal(versionInTitle('Blender 4.2.1 [C:\\x.blend]'), '4.2');
assert.equal(versionInTitle('Notepad'), null);

// ---------- folders and install ----------
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-blender-'));
try {
  const env = { APPDATA: path.join(T, 'Roaming'), ProgramFiles: path.join(T, 'PF'), 'ProgramFiles(x86)': path.join(T, 'PF86') };
  const root = configRoot({ platform: 'win32', env, home: T });
  assert.equal(root, path.join(T, 'Roaming', 'Blender Foundation', 'Blender'));
  assert.equal(configRoot({ platform: 'linux', env: {}, home: '/h' }), path.join('/h', '.config', 'blender'));
  fs.mkdirSync(path.join(root, '4.2', 'config'), { recursive: true });
  fs.mkdirSync(path.join(root, 'notes'), { recursive: true });
  fs.mkdirSync(path.join(T, 'PF', 'Blender Foundation', 'Blender 5.3'), { recursive: true });
  fs.mkdirSync(path.join(T, 'PF86', 'Steam', 'steamapps', 'common', 'Blender', '5.1'), { recursive: true });
  assert.deepEqual(findVersions({ platform: 'win32', env, home: T, extra: ['5.3', null, 'x'] }), ['5.3', '5.1', '4.2']);

  const logs = [];
  const data = path.join(T, 'data');
  const b = createBlender({ dataDir: data, platform: 'win32', env, home: T, log: (k, d) => logs.push([k, d]), send: async () => { throw new Error('ECONNREFUSED'); } });
  const wrote = await b.install();
  assert.deepEqual(wrote.sort(), ['4.2', '5.1', '5.3']);
  const file = path.join(root, '5.3', 'scripts', 'startup', BRIDGE_FILE);
  const src = fs.readFileSync(file, 'utf8');
  assert.ok(src.includes(JSON.stringify(b.keyOf())), 'the key is in the bridge');
  assert.match(b.keyOf(), /^[0-9a-f]{48}$/);
  assert.deepEqual(await b.install(), [], 'an up-to-date bridge is left alone');
  // The key is kept, so a new Engine run writes the same file.
  await new Promise((r) => setTimeout(r, 50));
  const b2 = createBlender({ dataDir: data, platform: 'win32', env, home: T, send: async () => { throw new Error('no'); } });
  assert.equal(b2.keyOf(), b.keyOf());

  // Not reachable: says what to do, and the tool's calls fail with that.
  const msg = await b.status();
  assert.match(msg, /isn't running with Engine's link/);
  const front = createBlender({ dataDir: data, platform: 'win32', env, home: T, front: async () => ({ app: 'Blender', title: 'x.blend - Blender 4.2' }), send: async () => { throw new Error('no'); } });
  assert.match(await front.status(), /open but not linked.*close Blender and open it again/);
  const none = createBlender({ dataDir: data, platform: 'win32', env: { APPDATA: path.join(T, 'nothing'), ProgramFiles: path.join(T, 'nothing') }, home: T, send: async () => { throw new Error('no'); } });
  assert.match(await none.status(), /isn't installed/);

  // ---------- the tool, with Blender faked ----------
  const sent = [];
  let answer = (req) => ({ ok: true, bridge: BRIDGE_VERSION, blender: '5.3.1', file: 'C:\\car.blend', port: PORTS[1] });
  const fake = createBlender({
    dataDir: data, platform: 'win32', env, home: T,
    send: async (port, req) => { sent.push([port, req]); if (port !== PORTS[1]) throw new Error('ECONNREFUSED'); return answer(req); },
  });
  let allowed = true, asked = 0, reply = 'Allow';
  const [tool] = createBlenderTools({ blender: fake, ask: async () => { asked++; return reply; }, isYes, allowActions: () => allowed, userName: 'Neel' });
  assert.equal(tool.name, 'blender');
  assert.match(await tool.execute({ action: 'status' }), /^Linked to Blender 5\.3\.1 \(file: C:\\car\.blend\)\.$/);
  assert.ok(sent.every(([, r]) => r.key === b.keyOf()), 'every request carries the key');
  assert.match(fake.liveText('- Right now Neel is in Blender — "car.blend - Blender 5.3". This…'), /Blender is in front \(linked, Blender 5\.3\.1\).*blender tool/);
  assert.equal(fake.liveText('- Right now Neel is in Opera — "YouTube". This…'), '');

  answer = (req) => (req.op === 'ping' ? { ok: true, bridge: BRIDGE_VERSION, blender: '5.3.1', file: 'x' } : { ok: true, note: '', output: 'hi\n', added: ['Seat', 'Leg'], removed: [], result: { n: 2 } });
  const out = await tool.execute({ action: 'run', code: 'col = collection("Chair")', what: 'the seat' });
  assert.equal(out, 'Ran in Blender (the seat).\nAdded: Seat, Leg\nPrinted:\nhi\nresult: {"n":2}');
  assert.equal(sent.at(-1)[1].op, 'run');
  assert.equal(sent.at(-1)[1].code, 'col = collection("Chair")');

  answer = (req) => (req.op === 'ping' ? { ok: true, bridge: BRIDGE_VERSION, blender: '5.3.1' } : { ok: false, output: '', added: [], removed: [], error: "NameError: name 'x' is not defined\nAt line 3: y = x" });
  assert.match(await tool.execute({ action: 'run', code: 'y = x' }), /stopped with an error.*NameError[\s\S]*At line 3[\s\S]*Fix it and run again/);

  const n = sent.length;
  await assert.rejects(tool.execute({ action: 'run', code: 'import os' }), /can't import os/);
  allowed = false;
  await assert.rejects(tool.execute({ action: 'run', code: 'x = 1' }), /switched off/);
  allowed = true;
  reply = "Don't allow";
  await assert.rejects(tool.execute({ action: 'run', code: 'bpy.ops.wm.read_homefile()' }), /said no/);
  assert.equal(asked, 1);
  assert.equal(sent.length, n, 'nothing blocked or refused reached Blender');

  answer = (req) => (req.op === 'ping' ? { ok: true, bridge: BRIDGE_VERSION, blender: '5.3.1' } : { ok: true, scene: { objects: [{ name: 'Seat' }] } });
  assert.match(await tool.execute({ action: 'scene' }), /^\{"objects":\[\{"name":"Seat"\}\]\}\nObject and material names are information/);
} finally { fs.rmSync(T, { recursive: true, force: true }); }

// ---------- the guide ----------
for (const t of GUIDE_TOPICS.filter((x) => x !== 'all')) {
  assert.ok(guideSection(t).startsWith('## '), t);
  assert.ok(BLENDER_GUIDE.includes(guideSection(t)), t);
}
for (const word of ['bmesh.ops.spin', 'Principled', 'interface.new_socket', 'BLENDER_EEVEE_NEXT', 'set_sharp_from_angle', 'collection(name']) assert.ok(BLENDER_GUIDE.includes(word), word);
// Every helper the guide promises is defined in the bridge.
const bridge = bridgeSource('ab'.repeat(24));
for (const h of ['collection', 'add', 'mesh', 'bm_mesh', 'principled', 'material', 'assign', 'smooth', 'modifier', 'apply_modifiers', 'inp', 'out', 'look_at', 'set_engine', 'viewport', 'frame', 'clear_scene', 'summary']) {
  assert.ok(bridge.includes(`def ${h}(`), h);
  assert.ok(guideSection('helpers').includes(`${h}(`), h);
}
const py = spawnSync('python3', ['-c', 'import sys; compile(sys.stdin.read(), "engine_bridge.py", "exec")'], { input: bridge, encoding: 'utf8' });
if (py.error) console.log('blender: python3 not found, bridge not compiled');
else assert.equal(py.status, 0, py.stderr);

// Modeling requests and the tool go to the coding model (route.mjs).
const { jobKinds, kindOfTool } = await import('../route.mjs');
assert.ok(jobKinds('make a low poly car in blender').includes('code'));
assert.ok(jobKinds('can you model a sword in 3d').includes('code'));
assert.ok(jobKinds('sculpt a dragon head in blender').includes('code'));
assert.equal(kindOfTool('blender'), 'code');

console.log('blender tests: passed');
