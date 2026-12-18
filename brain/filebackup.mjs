// Overwritten files are kept (2026-12-18 audit, R5): write_file used to replace a file outright, and with "Skip
// Allow prompts" on nothing even asked first. Now the version before every overwrite is copied into a dated folder in
// Engine's own data (Data/file-backups/<day>/<time>-<name>), with a line in journal.json, and "undo that file
// change" puts the latest one back. Putting back keeps the version it replaces too, so an undo can be undone.
// Kept for KEEP_DAYS and at most KEEP_MAX changes; a file over MAX_BYTES isn't copied (the write still happens).
// Only write_file's overwrites: what a shell command changes isn't seen here.
import fs from 'node:fs/promises';
import path from 'node:path';

export const KEEP_DAYS = 14, KEEP_MAX = 100, MAX_BYTES = 25 * 1024 * 1024;
const JOURNAL = 'journal.json';
const pad = (n, w = 2) => String(n).padStart(w, '0');
const dayOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const timeOf = (d) => `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}-${pad(d.getMilliseconds(), 3)}`;
// The file's own name, safe as part of another file's name on any system.
const safeName = (file) => (path.basename(file).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(-80) || 'file');

async function readJournal(dir) {
  try { const j = JSON.parse(await fs.readFile(path.join(dir, JOURNAL), 'utf8')); return Array.isArray(j) ? j.filter((e) => e && typeof e.file === 'string' && typeof e.copy === 'string') : []; }
  catch { return []; }
}
async function writeJournal(dir, list) {
  const tmp = path.join(dir, `${JOURNAL}.tmp`);
  await fs.writeFile(tmp, JSON.stringify(list, null, 1));
  await fs.rename(tmp, path.join(dir, JOURNAL));
}
// Drops what is too old or over the count, with its copy. Only files inside dir are ever removed.
async function prune(dir, list, now) {
  const keep = [], cutoff = now - KEEP_DAYS * 86_400_000;
  for (const [i, e] of list.entries()) {
    if (e.at >= cutoff && i >= list.length - KEEP_MAX) { keep.push(e); continue; }
    const copy = path.resolve(dir, e.copy);
    if (copy.startsWith(path.resolve(dir) + path.sep)) await fs.unlink(copy).catch(() => {});
  }
  return keep;
}

/**
 * Keeps the file as it is now, before it's overwritten. → the journal entry { at, file, copy, size }, or null when
 * there's nothing to keep (no such file, a folder, too big, or the copy failed: the caller writes anyway).
 * why: 'write' (write_file is about to replace it) or 'undo' (an undo is about to).
 */
export async function keepOld(file, { dir, now = () => new Date(), why = 'write' } = {}) {
  if (!dir || !file) return null;
  try {
    const st = await fs.stat(file);
    if (!st.isFile() || st.size > MAX_BYTES) return null;
    const d = now(), day = dayOf(d);
    await fs.mkdir(path.join(dir, day), { recursive: true });
    const copy = path.join(day, `${timeOf(d)}-${safeName(file)}`);
    await fs.copyFile(file, path.join(dir, copy));
    const entry = { at: d.getTime(), file: path.resolve(file), copy, size: st.size, why };
    await writeJournal(dir, await prune(dir, [...(await readJournal(dir)), entry], d.getTime()));
    return entry;
  } catch { return null; }
}

/** The latest overwrite that hasn't been put back, or null. */
export async function lastChange(dir) {
  return (await readJournal(dir)).filter((e) => !e.undone && e.why !== 'undo').at(-1) ?? null;
}

/**
 * Puts the latest overwritten file back as it was. → { file, at } (what was restored and when it had been
 * replaced), or { none: true } when nothing is kept, or { missing: file } when its copy is gone. The version it
 * replaces is kept first.
 */
export async function undoLast({ dir, now = () => new Date() } = {}) {
  const list = await readJournal(dir);
  const e = list.filter((x) => !x.undone && x.why !== 'undo').at(-1);
  if (!e) return { none: true };
  const copy = path.resolve(dir, e.copy);
  if (!copy.startsWith(path.resolve(dir) + path.sep) || !(await fs.stat(copy).then((s) => s.isFile(), () => false))) return { missing: e.file };
  await keepOld(e.file, { dir, now, why: 'undo' });
  await fs.mkdir(path.dirname(e.file), { recursive: true });
  await fs.copyFile(copy, e.file);
  // Read again: keepOld just wrote the journal.
  const after = await readJournal(dir);
  const mine = after.find((x) => x.at === e.at && x.copy === e.copy);
  if (mine) { mine.undone = now().getTime(); await writeJournal(dir, after); }
  return { file: e.file, at: e.at };
}
