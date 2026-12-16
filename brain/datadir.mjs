// Settings, memory, chats, logs, jobs, skills and agent files live under ~/Engine Data.
// The previous folders remain available for rollback. Sign-in is shared with GG Coder in ~/.gg/auth.json.
import { chmodSync, closeSync, copyFileSync, cpSync, existsSync, fsyncSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SKIP = (name) => name === '.DS_Store' || name.endsWith('.tmp') || name === 'MOVED.txt';
const TMP = /^\.Data-(\d+)\.tmp$/;

export const ROOT_NAME = 'Engine Data';
export const LEGACY_ROOT_NAMES = ['Jarvis', 'Roamies'];
export const dataHomeOverride = (env = process.env) => env.ENGINE_DATA_DIR || env.JARVIS_DATA_DIR;
export const baseDir = (env = process.env) => dataHomeOverride(env) || os.homedir();
// The folder in use, including the legacy fallback if the copy fails.
export const engineDir = (env = process.env) => dataPaths(env).root;

// The old layout: ~/.gg/sidekick and ~/.gg/sidekick.json, or <ENGINE_DATA_DIR>/sidekick(.json) in tests.
export const oldBase = (env = process.env) => dataHomeOverride(env) || path.join(os.homedir(), '.gg');

/**
 * Copies the previous app folder into a staging directory before switching to the new path.
 * Background agents and failed copies keep using the previous folder until a later launch.
 */
export function moveOldRoot(base, { agent = false, log = (m) => console.error(`[datadir] ${m}`) } = {}) {
  const root = path.join(base, ROOT_NAME);
  if (existsSync(root)) return root;
  const oldRoot = LEGACY_ROOT_NAMES.map((name) => path.join(base, name)).find(isDir);
  if (!oldRoot) return root;
  if (agent) return oldRoot;
  let stage;
  try {
    stage = mkdtempSync(path.join(base, '.engine-migration-'));
    const copy = path.join(stage, ROOT_NAME);
    cpSync(oldRoot, copy, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true });
    if (!existsSync(root)) renameSync(copy, root);
    log(`copied ${oldRoot} to ${root}`);
    return root;
  } catch (e) {
    log(`couldn't copy ${oldRoot} to ${root}: ${e.message}`);
    return isDir(root) ? root : oldRoot;
  } finally {
    if (stage) try { rmSync(stage, { recursive: true, force: true }); } catch (e) { log(`couldn't clean up migration staging: ${e.message}`); }
  }
}

/** The current app folder and the older sidekick data layout. */
export function layout(base, old, root = path.join(base, ROOT_NAME)) {
  return { root, dir: path.join(root, 'Data'), config: path.join(root, 'Data', 'settings.json'), oldDir: path.join(old, 'sidekick'), oldConfig: path.join(old, 'sidekick.json') };
}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const isDir = (p) => { try { return statSync(p).isDirectory(); } catch { return false; } };

// Files to bring across, as [from, to-relative-to-Data]; models/ is renamed across afterwards instead.
function plan(L) {
  const out = [];
  const walk = (from, rel) => {
    for (const e of readdirSync(from, { withFileTypes: true })) {
      if (SKIP(e.name) || (!rel && e.name === 'models')) continue;
      const src = path.join(from, e.name), dst = rel ? path.join(rel, e.name) : e.name;
      if (e.isDirectory()) { out.push([src, dst, true]); walk(src, dst); } else if (e.isFile()) out.push([src, dst, false]);
    }
  };
  if (isDir(L.oldDir)) walk(L.oldDir, '');
  if (existsSync(L.oldConfig)) out.push([L.oldConfig, 'settings.json', false]);
  if (existsSync(`${L.oldConfig}.bak`)) out.push([`${L.oldConfig}.bak`, 'settings.json.bak', false]);
  return out;
}

function copyOne(src, dst) {
  copyFileSync(src, dst);
  chmodSync(dst, 0o600); // the store keeps every data file private
  const st = statSync(src);
  const fd = openSync(dst, 'r+');
  try { fsyncSync(fd); } finally { closeSync(fd); }
  utimesSync(dst, st.atime, st.mtime);
}

const parses = (file) => { try { JSON.parse(readFileSync(file, 'utf8')); return true; } catch { return false; } };

function verify(files, tmp) {
  for (const [src, rel, dir] of files) {
    const dst = path.join(tmp, rel);
    if (dir) { if (!isDir(dst)) throw new Error(`${rel} is missing from the copy`); continue; }
    if (!existsSync(dst) || statSync(dst).size !== statSync(src).size) throw new Error(`${rel} didn't copy whole`);
    if ((rel === 'memory.json' || rel === 'settings.json') && parses(src) && !parses(dst)) throw new Error(`${rel} doesn't read back`);
  }
}

/**
 * Moves old data into Engine/Data once: copy to a temporary folder, check it, rename it into place in one step.
 * Returns the paths to use this run; `legacy` means the copy failed and the old location is still in use.
 * `agent` (a background agent's process) never migrates, it follows whatever the main process left.
 * `afterCopy(tmp)` is for tests.
 */
export function migrateData({ base = baseDir(), old = oldBase(), agent = false, log = (m) => console.error(`[datadir] ${m}`), afterCopy } = {}) {
  const L = layout(base, old, moveOldRoot(base, { agent, log }));
  const paths = { root: L.root, dir: L.dir, config: L.config, legacy: false, migrated: false };
  const hasOld = isDir(L.oldDir) || existsSync(L.oldConfig);
  if (existsSync(L.dir) || !hasOld) return paths;
  const legacy = { ...paths, dir: L.oldDir, config: L.oldConfig, legacy: true };
  if (agent) return legacy;
  let tmp = null;
  try {
    mkdirSync(L.root, { recursive: true });
    for (const n of readdirSync(L.root)) {
      const m = TMP.exec(n);
      if (m && (Number(m[1]) === process.pid || !alive(Number(m[1])))) rmSync(path.join(L.root, n), { recursive: true, force: true });
    }
    tmp = path.join(L.root, `.Data-${process.pid}.tmp`);
    mkdirSync(tmp, { mode: 0o700 });
    const files = plan(L);
    for (const [src, rel, dir] of files) {
      const dst = path.join(tmp, rel);
      if (dir) mkdirSync(dst, { recursive: true, mode: 0o700 }); else copyOne(src, dst);
    }
    afterCopy?.(tmp);
    verify(files, tmp);
    renameSync(tmp, L.dir);
    tmp = null;
  } catch (e) {
    if (tmp) rmSync(tmp, { recursive: true, force: true });
    log(`couldn't move data to ${L.dir}, using ${L.oldDir} for now: ${e.message}`);
    return legacy;
  }
  const models = path.join(L.oldDir, 'models');
  if (isDir(models)) {
    try { renameSync(models, path.join(L.dir, 'models')); } catch (e) { log(`left the speech model in ${models} (it downloads again if needed): ${e.message}`); }
  }
  if (isDir(L.oldDir)) {
    try {
      writeFileSync(path.join(L.oldDir, 'MOVED.txt'), `Engine now keeps its data in ${L.dir}\n(settings are ${L.config}).\n\nThis folder and ${L.oldConfig} are the copy from before the move,\nkept in case you go back to an older version. You can delete them.\n`);
    } catch (e) { log(`couldn't write MOVED.txt: ${e.message}`); }
  }
  log(`moved data to ${L.dir}`);
  return { ...paths, migrated: true };
}

const cache = new Map();
/** Paths for the current home (or ENGINE_DATA_DIR), migrating on first use; resolved once per folder. */
export function dataPaths(env = process.env) {
  const base = baseDir(env);
  if (!cache.has(base)) cache.set(base, migrateData({ base, old: oldBase(env), agent: !!env.ENGINE_AGENT }));
  return cache.get(base);
}

const here = dataPaths();
export const ENGINE_DIR = here.root;
export const DATA_DIR = here.dir;
export const CONFIG_PATH = here.config;
