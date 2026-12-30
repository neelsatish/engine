// A stand-in for engine-hands: `serve` (one JSON array per line) or one command per process. Answers for one screen
// (RIG_SCREEN) after about as long as the real helper takes (2026-12 logs), and writes down when each command came.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const scale = Number(process.env.RIG_SCALE ?? 1);
const TAKES = { front: 5, locate: 5, windows: 8, ui: 40, capture: 90, mic: 10, idle: 5, media: 40, under: 40, act: 60, raise: 60, open: 120, tabs: 150, winstate: 30 };
const screen = JSON.parse(fs.readFileSync(process.env.RIG_SCREEN, 'utf8'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms * scale));
const win = () => screen.windows[0];
const PIXEL = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64');
let cancel = false, feeding = null;
const note = (o) => fs.appendFileSync(process.env.RIG_LOG, `${JSON.stringify({ at: Date.now(), ...o })}\n`);

async function answer([cmd, ...args]) {
  note({ hands: cmd, args });
  const steps = cmd === 'act' ? JSON.parse(args[0]).steps : null;
  await wait((TAKES[cmd] ?? 20) * (steps?.length || 1) + (steps ?? []).reduce((n, s) => n + (s.do === 'wait' ? s.seconds * 1000 : 0), 0));
  if (cancel && steps) return { ok: false, error: 'Stopped', done: [] };
  if (cmd === 'front') return { ok: true, app: win().app, title: win().title, url: win().url };
  if (cmd === 'windows') return { ok: true, windows: screen.windows.map((w, i) => ({ frontApp: i === 0, ...w })) };
  if (cmd === 'tabs') return { ok: true, tabs: screen.tabs ?? [] };
  if (cmd === 'ui') return { ok: true, ...(args[1] === 'preview' ? { stamp: 'fixture' } : {}), window: win(), controls: screen.controls, texts: screen.texts ?? [] };
  if (cmd === 'capture') { fs.writeFileSync(args[0], PIXEL); return { ok: true, file: args[0], window: win(), pixels: [1200, 800] }; }
  if (cmd === 'raise') {
    const i = screen.windows.findIndex((w) => `window:${w.id}` === args[0]);
    if (i > 0) screen.windows.unshift(...screen.windows.splice(i, 1));
    return { ok: true, window: win() };
  }
  if (cmd === 'mic') return { ok: true, apps: screen.mic ?? [] };
  if (cmd === 'media') return { ok: true, was: 'playing', did: 1, app: 'Spotify', sessions: [{ app: 'Spotify', status: 'playing' }] };
  if (cmd === 'open') return screen.installed?.some((n) => n.toLowerCase() === args[0].toLowerCase()) || /:/.test(args[0]) ? { ok: true, how: 'direct' } : { ok: false, missing: true, error: `no shortcut named ${args[0]}` };
  if (steps) return { ok: true, done: steps.map((s) => s.do), window: win(), controls: screen.controls, texts: [] };
  return { ok: true, window: win() };
}

if (process.argv[2] !== 'serve') { process.stdout.write(`${JSON.stringify(await answer(process.argv.slice(2)))}\n`); process.exit(0); }
let last = Promise.resolve();
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  if (line === 'cancel') { cancel = true; note({ hands: 'cancel', args: [] }); return; }
  if (line.startsWith('frames on ')) {
    // The screen feed: a frame when the front window is another one, and a beat every look at it.
    const file = path.join(line.slice(10), 'frame.jpg');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, PIXEL);
    const event = (e) => process.stderr.write(`!${JSON.stringify(e)}\n`);
    let last = null;
    const look = () => { if (last !== win().id) { last = win().id; event({ ev: 'frame', file, pixels: [1200, 800], window: win() }); } event({ ev: 'beat', win: win().id }); };
    clearInterval(feeding); feeding = setInterval(look, 400); look();
    return;
  }
  if (!line.startsWith('[')) return;
  cancel = false;
  last = last.then(async () => process.stdout.write(`${JSON.stringify(await answer(JSON.parse(line)))}\n`));
}).on('close', () => process.exit(0));
