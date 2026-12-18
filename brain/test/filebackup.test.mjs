// Overwritten files are kept and "undo that file change" puts the latest one back (filebackup.mjs). Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { KEEP_DAYS, KEEP_MAX, MAX_BYTES, keepOld, lastChange, undoLast } from '../filebackup.mjs';

const fresh = () => { const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-backup-')); return { root, dir: path.join(root, 'file-backups'), file: path.join(root, 'notes.txt') }; };
const clock = (start = Date.UTC(2026, 11, 18, 12, 0, 0)) => { let t = start; const now = () => new Date(t += 1000); now.skip = (ms) => { t += ms; }; return now; };
const journal = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'journal.json'), 'utf8'));

test('the version before an overwrite is copied into a dated folder, and undo puts it back', async () => {
  const { dir, file } = fresh(), now = clock();
  fs.writeFileSync(file, 'first');
  const e = await keepOld(file, { dir, now });
  assert.equal(e.file, path.resolve(file));
  assert.equal(e.size, 5);
  assert.match(e.copy, /^\d{4}-\d{2}-\d{2}[\\/]\d{6}-\d{3}-notes\.txt$/);
  assert.equal(fs.readFileSync(path.join(dir, e.copy), 'utf8'), 'first');
  fs.writeFileSync(file, 'second');
  assert.equal((await lastChange(dir)).copy, e.copy);
  const u = await undoLast({ dir, now });
  assert.deepEqual(u, { file: path.resolve(file), at: e.at });
  assert.equal(fs.readFileSync(file, 'utf8'), 'first');
  // The version the undo replaced is kept too, and the same change isn't undone twice.
  const j = journal(dir);
  assert.equal(j.length, 2);
  assert.equal(j[1].why, 'undo');
  assert.equal(fs.readFileSync(path.join(dir, j[1].copy), 'utf8'), 'second');
  assert.ok(j[0].undone);
  assert.deepEqual(await undoLast({ dir, now }), { none: true });
  assert.equal(fs.readFileSync(file, 'utf8'), 'first');
});

test('several overwrites: each undo goes one further back', async () => {
  const { dir, file } = fresh(), now = clock();
  for (const [was, next] of [['v1', 'v2'], ['v2', 'v3'], ['v3', 'v4']]) { fs.writeFileSync(file, was); await keepOld(file, { dir, now }); fs.writeFileSync(file, next); }
  await undoLast({ dir, now }); assert.equal(fs.readFileSync(file, 'utf8'), 'v3');
  await undoLast({ dir, now }); assert.equal(fs.readFileSync(file, 'utf8'), 'v2');
  await undoLast({ dir, now }); assert.equal(fs.readFileSync(file, 'utf8'), 'v1');
  assert.deepEqual(await undoLast({ dir, now }), { none: true });
});

test('a file deleted since is brought back; a copy that is gone is said, not guessed', async () => {
  const { dir, file } = fresh(), now = clock();
  fs.writeFileSync(file, 'keep me');
  const e = await keepOld(file, { dir, now });
  fs.rmSync(file);
  assert.equal((await undoLast({ dir, now })).file, path.resolve(file));
  assert.equal(fs.readFileSync(file, 'utf8'), 'keep me');
  const b = fresh();
  fs.writeFileSync(b.file, 'x');
  const e2 = await keepOld(b.file, { dir: b.dir, now });
  fs.rmSync(path.join(b.dir, e2.copy));
  assert.deepEqual(await undoLast({ dir: b.dir, now }), { missing: path.resolve(b.file) });
  assert.ok(e.copy);
});

test('nothing to keep: no file, a folder, a file that is too big, no folder set', async () => {
  const { root, dir, file } = fresh(), now = clock();
  assert.equal(await keepOld(file, { dir, now }), null);
  assert.equal(await keepOld(root, { dir, now }), null);
  fs.writeFileSync(file, 'x');
  assert.equal(await keepOld(file, { dir: '', now }), null);
  const big = path.join(root, 'big.bin');
  fs.writeFileSync(big, '');
  fs.truncateSync(big, MAX_BYTES + 1);
  assert.equal(await keepOld(big, { dir, now }), null);
  assert.deepEqual(await undoLast({ dir, now }), { none: true });
  assert.equal(await lastChange(dir), null);
});

test('old copies and the oldest beyond the count are dropped, with their files', async () => {
  const { dir, file } = fresh(), now = clock();
  fs.writeFileSync(file, 'old');
  const old = await keepOld(file, { dir, now });
  now.skip((KEEP_DAYS + 1) * 86_400_000);
  const recent = await keepOld(file, { dir, now });
  assert.deepEqual(journal(dir).map((e) => e.copy), [recent.copy]);
  assert.ok(!fs.existsSync(path.join(dir, old.copy)));
  for (let i = 0; i < KEEP_MAX + 3; i++) await keepOld(file, { dir, now });
  assert.equal(journal(dir).length, KEEP_MAX);
  assert.equal(fs.readdirSync(dir, { recursive: true }).filter((f) => /notes\.txt$/.test(String(f))).length, KEEP_MAX);
});

test('a broken journal, or one that points outside the folder, never throws and never touches another file', async () => {
  const { root, dir, file } = fresh(), now = clock();
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'journal.json'), '{not json');
  assert.deepEqual(await undoLast({ dir, now }), { none: true });
  const outside = path.join(root, 'secret.txt');
  fs.writeFileSync(outside, 'secret'); fs.writeFileSync(file, 'mine');
  fs.writeFileSync(path.join(dir, 'journal.json'), JSON.stringify([{ at: now().getTime(), file, copy: path.join('..', 'secret.txt'), size: 6, why: 'write' }]));
  assert.deepEqual(await undoLast({ dir, now }), { missing: file });
  assert.equal(fs.readFileSync(file, 'utf8'), 'mine');
  // Pruning an entry that points outside leaves that file alone.
  now.skip((KEEP_DAYS + 1) * 86_400_000);
  await keepOld(file, { dir, now });
  assert.equal(fs.readFileSync(outside, 'utf8'), 'secret');
});

test('write_file keeps the version it replaces and says so; a new file has nothing to keep; a failed copy never blocks the write', async () => {
  // Inside the home folder (write_file writes nowhere else), in a folder of its own.
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.homedir(), '.engine-backup-test-')));
  try {
    const dir = path.join(root, 'file-backups'), kept = [];
    const { createTools } = await import('../tools.mjs');
    const noop = async () => {};
    const make = (keepFile) => createTools({ allowActions: () => true, skipAllow: () => true, ui: () => {}, ask: async () => 'Allow', openUrl: noop, onCommitments: noop, showList: () => {}, fmtWhen: String, commitmentsText: () => '', userName: 'Test', fileDir: () => root, keepFile }).tools.find((t) => t.name === 'write_file');
    const write = make(async (f) => { const e = await keepOld(f, { dir }); kept.push(e); return e; });
    const made = await write.execute({ path: 'plan.md', content: 'one' }, {});
    assert.match(made, /^Wrote 3 characters to .*plan\.md\.$/, 'a new file: nothing was replaced, nothing is said about undo');
    assert.equal(kept.length, 0);
    const over = await write.execute({ path: 'plan.md', content: 'two!' }, {});
    assert.match(over, /^Wrote 4 characters to .*plan\.md\. The version before is kept: .*"undo that file change"\.$/);
    assert.equal(kept.length, 1);
    assert.equal(fs.readFileSync(path.join(dir, kept[0].copy), 'utf8'), 'one');
    assert.equal(path.resolve((await undoLast({ dir })).file), path.resolve(root, 'plan.md'));
    assert.equal(fs.readFileSync(path.join(root, 'plan.md'), 'utf8'), 'one');
    // The copy fails (a full disk, a locked folder): the write still happens, and nothing is promised.
    const failing = make(async () => { throw new Error('disk full'); });
    assert.match(await failing.execute({ path: 'plan.md', content: 'three' }, {}), /^Wrote 5 characters to .*plan\.md\.$/);
    assert.equal(fs.readFileSync(path.join(root, 'plan.md'), 'utf8'), 'three');
    // No keeper given (a background agent's tools): as before.
    assert.match(await make(null).execute({ path: 'plan.md', content: 'four' }, {}), /^Wrote 4 characters to .*plan\.md\.$/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
