// The whole path from words to the first thing done on screen, in the real sidecar: spoken words arrive as the voice
// helper sends them (partials while they talk, one more once the voice has stopped, then the final words), a fake
// Claude Code answers as slowly as the real one, and a fake hands helper writes down when each command reached it.
// No network, no screen, no account. Used by test/e2e-voice.test.mjs and bench/wordstoaction.mjs. Not on Windows
// (the stand-ins are started through shell scripts); it plays Windows itself (win32.mjs).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export const SCREEN = {
  windows: [
    { id: 1, app: 'Opera', title: 'Lofi beats to relax to - YouTube', bounds: [0, 0, 1200, 800] },
    { id: 2, app: 'Discord', title: '#general | Engine', bounds: [0, 0, 1200, 800] },
    { id: 3, app: 'Spotify', title: 'Spotify Premium', bounds: [0, 0, 1200, 800] },
  ],
  controls: [
    { id: 1, role: 'text field', label: 'Search', bounds: [300, 10, 400, 30] },
    { id: 2, role: 'button', label: 'Subscribe', bounds: [900, 600, 90, 30] },
    { id: 3, role: 'link', label: 'Settings', bounds: [10, 500, 90, 24] },
    { id: 4, role: 'button', label: 'Reply', bounds: [500, 700, 60, 24] },
  ],
  installed: ['Calculator', 'Discord', 'Spotify', 'Notepad'],
};

/** Starts a sidecar. brain: the folder of the sidecar to run (another revision's, to compare). */
export async function startRig({ brain = process.env.RIG_BRAIN || path.resolve(HERE, '../..'), replies = {}, screen = SCREEN, start = 700, first = 600, line = 80, scale = 1, config = {}, env = {} } = {}) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'engine-rig-')));
  const file = (n, text, mode) => { const f = path.join(dir, n); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text, mode ? { mode } : {}); return f; };
  const log = file('rig.jsonl', ''), data = path.join(dir, 'data');
  const script = (n, js) => file(n, `#!/bin/sh\nexec "${process.execPath}" "${path.join(HERE, js)}" "$@"\n`, 0o755);
  const base = {
    PATH: `${path.join(dir, 'bin')}:${process.env.PATH}`, HOME: dir, USERPROFILE: dir, TMPDIR: dir, TEMP: dir, TMP: dir,
    ENGINE_DATA_DIR: data, ENGINE_HANDS: script('engine-hands', 'hands.mjs'), ENGINE_AUTO_UPDATE: '0',
    RIG_LOG: log, RIG_SCREEN: file('screen.json', JSON.stringify(screen)), RIG_REPLIES: file('replies.json', JSON.stringify(replies)),
    RIG_START: String(start), RIG_FIRST: String(first), RIG_LINE: String(line), RIG_SCALE: String(scale), ...env,
  };
  script('bin/powershell', 'nothing.mjs');
  file('data/Engine Data/Data/settings.json', JSON.stringify({ onboarded: true, setupVersion: 99, provider: 'anthropic', model: 'claude-sonnet-5-6', voice: true, allowActions: true, morningBrief: false, learnSkills: false, ...config }));
  // Signed in with Claude, and the Claude Code it finds is the stand-in: asked of gg-core itself, in that home.
  await new Promise((ok, no) => spawn(process.execPath, ['--import', path.join(HERE, 'win32.mjs'), path.join(HERE, 'signin.mjs'), brain, script('claude', 'claude.mjs')], { env: base, stdio: ['ignore', 'inherit', 'inherit'] }).on('exit', (c) => (c ? no(new Error('sign-in failed')) : ok())));

  const child = spawn(process.execPath, ['--import', path.join(HERE, 'win32.mjs'), path.join(brain, 'sidekick.mjs')], { cwd: brain, env: base, stdio: ['pipe', 'pipe', 'pipe'] });
  const out = [], err = [];
  readline.createInterface({ input: child.stdout }).on('line', (l) => { try { out.push({ at: Date.now(), ...JSON.parse(l) }); } catch { /* not a message */ } });
  child.stderr.on('data', (d) => err.push(String(d)));
  const send = (m) => child.stdin.write(`${JSON.stringify(m)}\n`);
  const noted = () => fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  // What changes the screen or the sound: the rest only reads.
  const actions = (since = 0) => noted().filter((e) => e.at >= since && (['act', 'raise', 'open', 'winstate'].includes(e.hands) || (e.hands === 'media' && e.args.length)));
  const until = async (fn, ms = 15_000, what = 'it') => {
    for (const t0 = Date.now(); ;) { const v = fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error(`${what} didn't happen in ${ms} ms\n${err.join('').slice(-1500)}`); await wait(4); }
  };
  const events = () => {
    const d = path.join(data, 'Engine Data', 'Data', 'logs');
    return (fs.existsSync(d) ? fs.readdirSync(d) : []).flatMap((f) => fs.readFileSync(path.join(d, f), 'utf8').split('\n')).map((l) => l.match(/^(\S+) (\S+) (\{.*)$/)).filter(Boolean).map((m) => ({ at: Date.parse(m[1]), kind: m[2], ...JSON.parse(m[3]) }));
  };
  const idle = (n) => until(() => events().filter((e) => e.kind === 'command').length >= n, 30_000, `request ${n}`);

  /**
   * Says something. word: ms per word. every: how often the helper reads while they talk. hears: ms a read takes.
   * quiet: the helper reads once more when the voice stops and says so (0.2.50 on): from 0.1 s after it and told at
   * 0.2 s at the soonest, or without headStart from 0.25 s after it (before 0.2.54). session: continuous
   * mode, which ends a take 0.9 s after the voice; else the talk keys, let go `release` ms after it.
   * Resolves { began, ended } (when the first word started and the last one ended) once the final words are sent.
   */
  async function speak(text, { word = 330, every = 400, hears = 120, quiet = true, headStart = true, session = false, release = 400 } = {}) {
    const words = text.split(' '), began = Date.now(), ended = began + words.length * word;
    const at = (t) => wait(Math.max(0, t - Date.now()));
    send({ type: 'voice_state', state: 'listening', ...(session ? { mode: 'session' } : {}) });
    let told = '';
    const partial = (t, extra = {}) => { if (t && (t !== told || extra.quiet)) { told = t; send({ type: 'voice_partial', text: t, ...extra }); } };
    for (let t = began + every; t < ended; t += every) { await at(t + hears); partial(words.slice(0, Math.floor((t - began) / word)).join(' ')); }
    const stops = ended + (session ? 900 : release);
    const heard = ended + (headStart ? Math.max(200, 100 + hears) : 250 + hears);
    const covered = quiet && stops >= heard;
    if (covered) { await at(heard); partial(text, { quiet: true }); }
    else { await at(ended + hears); partial(text); }
    await at(stops);
    send({ type: 'voice_state', state: 'processing' });
    await at(stops + (covered ? 10 : 430));
    send({ type: 'voice', text, ms: covered ? 10 : 430, via: 'rig', ...(session ? { session: true } : {}) });
    send({ type: 'voice_state', state: 'idle' });
    return { began, ended };
  }
  const stop = async () => { child.kill(); await new Promise((r) => (child.exitCode != null || child.signalCode ? r() : child.on('exit', r))); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); };
  await until(() => out.length > 0, 20_000, 'the start');
  return { send, speak, actions, noted, events, idle, until, stop, out, err, wait };
}
