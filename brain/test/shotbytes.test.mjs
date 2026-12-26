// Exercise the real screenshot tool with a file-backed feed and no desktop or native helper.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { mock } from 'node:test';

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'engine-shot-'));
process.env.ENGINE_HANDS = path.join(dir, 'missing.mjs');
const { createTools, screenFeed } = await import('../tools.mjs');
const { tools, nextTurn } = createTools({ allowActions: () => false });
const shot = tools.find((t) => t.name === 'take_screenshot');
const file = path.join(dir, 'frame.jpg');
const capture = () => {
  screenFeed.event({ ev: 'frame', file, pixels: [800, 600], window: { id: 42, app: 'Test', bounds: [0, 0, 800, 600] } });
  return shot.execute({ target: 'front' }, {});
};
const platform = process.platform;
const read = fs.readFile, unlink = fs.unlink;
const cleanups = [];
let reads = 0, failOnce = false;
try {
  // Select the shared hands path on Linux too. The feed is the only source of images.
  if (platform === 'linux') Object.defineProperty(process, 'platform', { value: 'darwin' });
  mock.method(os, 'tmpdir', () => dir);
  mock.method(fs, 'readFile', async (...args) => {
    reads++;
    if (failOnce) { failOnce = false; throw new Error('temporary read failure'); }
    return read(...args);
  });
  mock.method(fs, 'unlink', (name) => {
    const pending = unlink(name);
    cleanups.push(pending);
    return pending;
  });
  await fs.writeFile(file, 'abc');
  assert.deepEqual((await capture()).content[1], { type: 'image', mediaType: 'image/jpeg', data: 'YWJj' });
  assert.equal(reads, 1);
  assert.match(await capture(), /exactly the same/);
  assert.equal(reads, 2);
  await fs.writeFile(file, 'abd');
  assert.equal((await capture()).content[1].data, 'YWJk');
  nextTurn();
  failOnce = true;
  assert.equal((await capture()).content[1].data, 'YWJk');
  assert.equal(reads, 5, 'only the failed read retried');
  await Promise.all(cleanups);
  assert.deepEqual(await fs.readdir(dir), ['frame.jpg']);
} finally {
  mock.restoreAll();
  Object.defineProperty(process, 'platform', { value: platform });
  await fs.rm(dir, { recursive: true, force: true });
}
console.log('screenshot bytes ok');
