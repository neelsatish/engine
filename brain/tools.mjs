// The agent's tools: screen capture, reading and working other apps (the "hands" helper), files, commands,
// web pages and memory. Every file, command, URL and open goes through safety.mjs first.
import { createHash } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createWebFetchTool, createWebSearchTool, runSideWebSearch, runSideWebSearchViaClaudeCode } from '@kenkaiiii/ggcoder/web';
import { z } from 'zod';
import { parseSipsSize, readProblem, rematch, sameBounds, settledFront, shotFits, shotMap, shotProblem, shotUnits, snapRect, toScreen } from './pointing.mjs';
import { SHOW_ME_REFUSAL } from './showme.mjs';
import { ASK, BLOCK, checkDrawAction, checkFetch, checkOpen, checkRead, checkWrite, classifyCommand, isRiskyClick, isYes, riskyKind } from './safety.mjs';
import { CARDS, DrawArgs, LIMITS, checkDraw, createLists, createParts, createPhotos, describeParts, faviconFor, pickTextMatch, quizNote, resolveTargets, wholeLines } from './draw.mjs';
import { plain } from './showcase.mjs';
import { linuxSession, seesPointer } from './platform.mjs';
import { createFrameGate } from './frames.mjs';
import { createHandsServer } from './handserve.mjs';
import { createFeed } from './feed.mjs';
import { addCommitment, forgetFact, getCommitment, parseDue, parseRepeat, repeatLabel, updateCommitment } from './store.mjs';
import { snoozeTarget, snoozeUntil } from './snooze.mjs';
import { addJob, getJob, jobsText, removeJob, updateJob } from './jobs.mjs';
import { deleteSkill, fetchSkills, installSkill, listSkills, readSkill, readSkillFile, saveSkill, screenSkill, skillFiles } from './skills.mjs';
import { WIN_OPEN_ENCODED, appFirst, nameKey, siteFor } from './winapps.mjs';
import { POINT_PX as GPU_POINT_PX } from './gpupoint.mjs';
import { bringForward, findOpen, forwardNote } from './switcher.mjs';
import { COMMON_APPS, nameWords, soundPick } from './soundalike.mjs';

/** Tools slow enough to want a spoken beat first ("One sec."). In a Live call they also don't block it: she says the
 *  beat and stays free (livebrain.mjs). */
export const SLOW_TOOLS = new Set(['web_search', 'web_fetch', 'see_photo', 'take_screenshot', 'read_window', 'act_in_app', 'run_command', 'search_files', 'list_windows']);

const HOME = os.homedir();
export const expand = (p) => path.resolve(String(p).replace(/^~(?=$|\/|\\)/, HOME));
/** A tool's path → itself when it's full (or starts with ~), else joined to dir. */
export const resolveAt = (p, dir) => { const s = String(p ?? ''); return /^~(?=$|\/|\\)/.test(s) || path.isAbsolute(s) || /^[a-z]:[\\/]/i.test(s) ? s : path.join(dir, s); };
const clip = (s, n) => (s.length > n ? s.slice(0, n) + `\n…(${s.length - n} more characters)` : s);
// windowsHide: no console window flashing up for each command or screenshot on Windows.
// onLine: called with each line of stderr as it arrives (the hands helper's live progress).
/** How long a risky click waits for Stop before it goes ahead (confirmClick). */
export const COUNTDOWN_MS = 3000;
export const run = (cmd, args, { onLine, ...opts } = {}) => new Promise((res) => {
  const child = execFile(cmd, args, { maxBuffer: 8 << 20, timeout: 60_000, windowsHide: true, ...opts }, (err, stdout, stderr) => res({ err, stdout: String(stdout), stderr: String(stderr) }));
  if (!onLine || !child.stderr) return;
  let buf = '';
  child.stderr.on('data', (d) => {
    buf += d;
    for (let k; (k = buf.indexOf('\n')) >= 0; buf = buf.slice(k + 1)) { try { onLine(buf.slice(0, k)); } catch { /* a listener's fault never fails the command */ } }
  });
});
// Windows "open": Start-Process gets the target (and the app to open it in) through environment variables, so
// nothing in them is ever parsed as a command (cmd's start split URLs at "&", and quotes in names broke it). Names
// Start-Process can't start are found like the Start menu would (winapps.mjs).
// Without an app to open it in, the hands helper opens it first (launch.rs: no PowerShell start-up, about half a second
// saved on every "open Discord"); only what it can't find (Store apps, near names) goes to WIN_OPEN.
// ENGINE_NATIVE_OPEN=0 always uses WIN_OPEN.
const psOpen = (target, app) => run('powershell', ['-NoProfile', '-NonInteractive', '-EncodedCommand', WIN_OPEN_ENCODED], { env: { ...process.env, ENGINE_OPEN: target, ENGINE_OPEN_APP: app } });
export function nativeOpenResult(err, answer) {
  if (!err && answer?.ok === true) return 'opened';
  if ((!err && answer?.ok === false && answer.missing === true) || err?.code === 'ENOENT') return 'missing';
  throw Object.assign(new Error('Could not confirm launch. Check the window before trying again.'), { uncertain: true });
}
export const winOpen = async (target, app = '', signal) => {
  signal?.throwIfAborted();
  if (!app && HANDS && !HANDS.endsWith('.mjs') && process.env.ENGINE_NATIVE_OPEN !== '0') {
    const r = await runHands(['open', String(target)], { timeout: 8000 });
    let o = null;
    try { o = JSON.parse(r.stdout.trim().split('\n').pop()); } catch { /* an older helper, or it ended */ }
    if (nativeOpenResult(r.err, o) === 'opened') return { err: null, stdout: '', stderr: '' };
    handsLog('open_fallback', { error: String(o?.error ?? r.err?.message ?? '').slice(0, 200) });
  }
  signal?.throwIfAborted();
  return psOpen(target, app);
};
// run_command's shell. Windows: cmd /d /s /c "…" passed as is (what Node's shell: true does); handed over as a plain
// argument, Node escaped its quotes as \" which cmd doesn't read, so any command with quotes in it broke.
export const shellFor = (command, platform = process.platform, env = process.env) => (platform === 'win32'
  ? ['cmd.exe', ['/d', '/s', '/c', `"${command}"`], { windowsVerbatimArguments: true }]
  : [env.SHELL || (platform === 'linux' ? '/bin/bash' : '/bin/zsh'), ['-lc', command], {}]);
const THIS_COMPUTER = process.platform === 'darwin' ? 'this Mac' : 'this computer';
const LINUX = process.platform === 'linux';
// A Wayland session hides the pointer and clicks in other apps, so a drawing can't wait for them (platform.mjs).
const POINTER_OK = seesPointer(process.platform, LINUX ? linuxSession() : '');

// ---------- Linux: apps by name ----------
// Apps are listed by their .desktop files (the menus and app grids read the same ones). Opening "Files" or
// "Firefox" finds its entry and starts it the way the desktop would.

/** The [Desktop Entry] group of a .desktop file: its keys (localised ones like Name[de] left out). */
export function parseDesktopEntry(text) {
  const out = {};
  let inMain = false;
  for (const raw of String(text).split('\n')) {
    const line = raw.trim();
    if (line.startsWith('[')) { inMain = line === '[Desktop Entry]'; continue; }
    const eq = line.indexOf('=');
    if (!inMain || eq < 1 || line.startsWith('#')) continue;
    const k = line.slice(0, eq).trim();
    if (!k.includes('[') && !(k in out)) out[k] = line.slice(eq + 1).trim();
  }
  return out;
}

/** The best app for a name, from [{ id: 'org.gnome.Nautilus', file, entry }] (entry as parseDesktopEntry gives).
 *  Hidden ones and anything that isn't an app never match. Best first: the name shown in the menus, the file's
 *  id (or its last part: "nautilus"), the kind of app ("Web Browser"), then a name holding every word asked for
 *  ("chrome" finds "Google Chrome"). */
export function findDesktopApp(apps, name) {
  const want = String(name).trim().toLowerCase().replace(/\.desktop$/, '');
  if (!want) return null;
  const words = want.split(/\s+/);
  const usable = apps.filter(({ entry: e }) => (e.Type ?? 'Application') === 'Application' && e.Exec && e.NoDisplay !== 'true' && e.Hidden !== 'true');
  const low = (s) => String(s ?? '').toLowerCase();
  const tests = [
    (a) => low(a.entry.Name) === want,
    (a) => low(a.id) === want || low(a.id).split('.').pop() === want,
    (a) => low(a.entry.GenericName) === want,
    (a) => words.every((w) => low(a.entry.Name).split(/[^a-z0-9+]+/).includes(w)),
  ];
  for (const t of tests) { const hit = usable.find(t); if (hit) return hit; }
  return null;
}

/** Every app in the XDG application folders (the user's own first, so theirs wins over a system one of the same id). */
async function desktopApps() {
  const dataHome = process.env.XDG_DATA_HOME || path.join(HOME, '.local', 'share');
  const dirs = [dataHome, ...(process.env.XDG_DATA_DIRS || '/usr/local/share:/usr/share').split(':'), path.join(HOME, '.local/share/flatpak/exports/share'), '/var/lib/flatpak/exports/share', '/var/lib/snapd/desktop']
    .filter(Boolean).map((d) => path.join(d, 'applications'));
  const seen = new Set(), apps = [];
  for (const dir of dirs) {
    const files = await fs.readdir(dir).catch(() => []);
    for (const f of files) {
      if (!f.endsWith('.desktop') || seen.has(f)) continue;
      seen.add(f);
      const file = path.join(dir, f);
      const text = await fs.readFile(file, 'utf8').catch(() => '');
      if (text) apps.push({ id: f.slice(0, -'.desktop'.length), file, entry: parseDesktopEntry(text) });
    }
  }
  return apps;
}

/** Runs a launcher (gio, gtk-launch, xdg-open) and resolves when it exits, like run(). Not when its output closes:
 *  the app it starts inherits that output and keeps it open for as long as it runs. */
export const launch = (cmd, args, timeout = 30_000) => new Promise((res) => {
  let p, stderr = '', done = false;
  const finish = (r) => { if (done) return; done = true; clearTimeout(t); p?.stderr?.destroy(); res({ stdout: '', stderr, ...r }); };
  const t = setTimeout(() => { p?.kill(); finish({ err: Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' }) }); }, timeout);
  try { p = spawn(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'] }); } catch (e) { return finish({ err: e }); }
  p.stderr.on('data', (d) => { stderr += d; });
  p.on('error', (e) => finish({ err: e }));
  p.on('exit', (code, signal) => finish({ err: code === 0 ? null : Object.assign(new Error(`exit ${code ?? signal}`), { code: code ?? signal }) }));
});

/** Opens an app by name on Linux (gio launch, else gtk-launch). Errors say "Unable to find application" when
 *  there's no such app, as macOS's open does, so the caller words it the same way. */
async function openLinuxApp(name) {
  const app = findDesktopApp(await desktopApps(), name);
  if (!app) return { err: new Error('not found'), stdout: '', stderr: `Unable to find application named "${name}"` };
  let r = await launch('gio', ['launch', app.file]);
  if (r.err?.code === 'ENOENT') r = await launch('gtk-launch', [app.id]);
  if (r.err?.code === 'ENOENT') return { err: r.err, stdout: '', stderr: `Found ${app.entry.Name}, but this computer has neither gio nor gtk-launch to start it.` };
  return { ...r, app };
}
const actionsOff = `File edits and commands are switched off. Tell the user to turn on "Allow File Edits & Commands" in the ${process.platform === 'darwin' ? 'menu bar' : 'system tray'} menu if they want this.`;

// "hands": the bundled helper that captures one window or area and reads/controls other apps (hands/main.swift on
// macOS, hands-win on Windows; same commands and JSON). A .mjs one (a test's fake) runs on this Node.
const HANDS = process.env.ENGINE_HANDS || '';
// On Windows one helper stays running (handserve.mjs): no process start-up per click or screenshot. While it's busy,
// or with ENGINE_HANDS_SERVE=0, a command runs in a helper of its own as before. Every call is timed in the log.
const HANDS_SERVE = process.platform === 'win32' && HANDS && !HANDS.endsWith('.mjs') && process.env.ENGINE_HANDS_SERVE !== '0'
  ? createHandsServer(HANDS, { log: (k, f) => handsLog(k, f), onEvent: (e) => { if (!screenFeed.event(e)) handsEvent(e); } }) : null;
/** The screen feed's newest frame (feed.mjs), while it's on. */
export const screenFeed = createFeed();
const FEED_DIR = path.join(os.tmpdir(), `engine-feed-${process.pid}`);
/** The screen feed on (a listening session or a Live call) or off. False when there's no running helper for it. */
export async function feedFrames(on) {
  if (!HANDS_SERVE) return false;
  if (on) await fs.mkdir(FEED_DIR, { recursive: true }).catch(() => {});
  else screenFeed.reset();
  return HANDS_SERVE.frames(on ? FEED_DIR : null);
}
let handsLog = () => {}, handsEvent = () => {};
// How many hands actions (act: clicks, keys, typing) are in flight right now, from any set of tools.
let actingNow = 0;
/** Whether a hands action is running at this moment (an instant command must not scroll or switch under it). */
export const handsActing = () => actingNow > 0;
/** The helper's own events (Esc pressed twice: { ev: 'esc2' }). */
export const setHandsEvents = (fn) => { handsEvent = fn; };
/** Stop: the act run in progress ends before its next step. */
export const cancelHands = () => HANDS_SERVE?.cancel() ?? false;
/** Where hands timings go (the sidecar's log). */
export const setHandsLog = (fn) => { handsLog = fn; };
/** Starts the hands helper now, so the first command doesn't wait for it. */
export const warmHands = () => HANDS_SERVE?.warm();
// quiet: a routine poll (the front window's place, every few seconds): logged only when it was slow, failed, or
// needed a helper of its own. Those polls were 60 % of a day's log lines.
const QUIET_UNDER_MS = 250;
const runHands = async (args, { quiet = false, ...opts } = {}) => {
  const t = Date.now();
  // The running helper's answer, or null when it can't take this one (busy with an action, or gone while this
  // waited its turn): then a helper of its own, as before.
  const mine = await (HANDS_SERVE?.run(args, opts) ?? null);
  const r = mine ?? await (HANDS.endsWith('.mjs') ? run(process.execPath, [HANDS, ...args], opts) : run(HANDS, args, opts));
  const ms = Date.now() - t;
  if (!(quiet && mine && !r.err && ms < QUIET_UNDER_MS)) handsLog('hands', { cmd: String(args[0]), ms, served: !!mine, ...(r.err ? { failed: true } : {}) });
  return r;
};
const STALE_ID = 'The page changed since read_window, so that id is out of date. Call read_window again and use the new ids.';
// An app named in read_window or act_in_app that isn't open: open it (with the open tool's safety check) and wait
// up to 6 s for its window. True when it's there. Only plain app names, never paths or links.
async function launchApp(name, hands) {
  const n = String(name).trim();
  if (!['darwin', 'win32'].includes(process.platform) || !n || /[/\\:]/.test(n) || checkOpen(n, HOME).level === BLOCK) return false;
  // Opened only to act in it: in background mode (the default) it opens behind the user's app, not in front (macOS).
  const r = process.platform === 'win32' ? await winOpen(n) : await run('open', [...(process.env.ENGINE_BG !== '0' ? ['-g'] : []), '-a', n]);
  if (r.err && /Unable to find application/i.test(r.stderr)) throw new Error(`There's no app called "${n}" on ${THIS_COMPUTER} (not installed, or it has another name). Don't look for it another way; say so and carry on with the rest.`);
  if (r.err) return false;
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 200));
    if (await hands('locate', `app:${n}`).then((r) => r?.ok !== false && r?.window, () => false)) { await new Promise((r) => setTimeout(r, 300)); return true; }
  }
  return false;
}
// read_window and act_in_app output: visible controls first, then up to 15 scrolled out of view.
function controlList(controls, texts = []) {
  const vis = controls.filter((c) => !c.offscreen), off = controls.filter((c) => c.offscreen).slice(0, 15);
  const line = (c) => `${c.id} ${c.role}${c.label ? ` "${c.label}"` : ''}${c.value ? ` = "${c.value}"` : ''}${c.focused ? ' (focused)' : ''}`;
  const labels = new Set(controls.map((c) => c.label));
  const words = texts.filter((t) => !labels.has(t));
  return vis.map(line).join('\n')
    + (off.length ? `\nFurther down (draw or click_text with their text scrolls to them): ${off.map((c) => `${c.id} "${c.label || c.role}"`).join(', ')}` : '')
    + (words.length ? `\nText on screen: ${words.join(' | ')}` : '');
}
// A safety verdict: blocked throws with the reason, otherwise returns the checked absolute path.
const allowed = (v) => { if (v.level === BLOCK) throw new Error(`Blocked for safety: ${v.reason}`); return v.path; };
// Shrinks an image to at most 1568 px on its long side (Claude's own cap), never enlarging small ones. Returns [w, h].
export async function fitImage(file) {
  const size = async () => parseSipsSize((await run('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', file])).stdout);
  const s = await size();
  if (!s || Math.max(...s) <= 1568) return s;
  await run('sips', ['-Z', '1568', file]);
  return size();
}
export const imageBlock = async (file, mediaType, bytes) => {
  const data = (bytes ?? await fs.readFile(file)).toString('base64');
  fs.unlink(file).catch(() => {});
  return { type: 'image', mediaType, data };
};

// Engine's own cursor on the overlay (cursor.js) flies to each spot an act plan lands on. The helper waits this long
// after saying where, so the cursor arrives as the click or typing happens instead of just after it.
export const CURSOR_LEAD_MS = 90;
/** Speed setting "Action pace": how long each step waits for Engine's cursor to get there. quick: no wait. */
export const PACE_LEAD = { quick: 0, normal: CURSOR_LEAD_MS, easy: 240 };
/** An act plan (JSON) with the cursor's lead added; anything that isn't a plan object goes through untouched. */
export function withLead(json, lead = CURSOR_LEAD_MS) {
  let plan;
  try { plan = JSON.parse(json); } catch { return json; }
  return plan && typeof plan === 'object' && !Array.isArray(plan) ? JSON.stringify({ ...plan, lead_ms: lead }) : json;
}
/** What the cursor does on arrival for a step: 'type' (fields), 'scroll', or 'click' (everything else). */
export const stepKind = (what) => (['type', 'fill', 'set'].includes(what) ? 'type' : what === 'scroll' ? 'scroll' : 'click');

// deps: what the tools need from the app (settings, overlay, input bubble, menu). State lives per instance.
const BROWSERS = /^(browser|safari|google chrome|chrome|arc|firefox|microsoft edge|edge|brave browser|brave|opera|vivaldi)$/i;
const ADDRESS = /^(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?(?:[/?#]\S*)?$/i;
/** The web address an act_in_app call only types into a browser's address bar (then Return, then maybe a wait), or null. */
export function typedAddress(target, steps) {
  if (!BROWSERS.test(String(target).trim())) return null;
  const i = steps.findIndex((s) => s.do === 'type');
  if (i < 0 || !ADDRESS.test(String(steps[i].text ?? '').trim()) || /\.app$/i.test(steps[i].text)) return null;
  const bar = /address|search field|smart search|url|location|new tab|omnibox/i;
  const before = steps.slice(0, i).every((s) => (s.do === 'key' && /^(cmd|command)\+(l|t)$/i.test(String(s.key).replace(/\s/g, ''))) || (s.do === 'click_text' && bar.test(s.text ?? '')));
  const ret = steps[i + 1]?.do === 'key' && /^(return|enter)$/i.test(String(steps[i + 1].key).trim());
  const after = steps.slice(i + 2).every((s) => s.do === 'wait');
  return before && ret && after ? String(steps[i].text).trim() : null;
}

// One line for the live state: which app, window and page is in front right now. Query strings and
// fragments are dropped (they can hold tokens), and long titles are cut.
export function frontLine(f, who = 'The user') {
  if (!f?.app) return '';
  const cut = (t, n) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
  let url = '';
  try { if (f.url) { const u = new URL(f.url); url = /^https?:$/.test(u.protocol) ? cut(u.host + u.pathname.replace(/\/$/, ''), 120) : ''; } } catch { /* not a URL */ }
  const title = f.title ? ` — "${cut(String(f.title).replace(/\s+/g, ' ').trim(), 120)}"` : '';
  return `- Right now ${who} is in ${f.app}${title}${url ? ` (${url})` : ''}. This was just checked and overrides any app or page from earlier messages; they can still ask about something elsewhere.`;
}

// How long after a click or a switch "the other one" still means it.
export const OTHER_MS = 45_000;
const sameSpot = (a, b, pad = 4) => {
  const mid = (r) => [r[0] + r[2] / 2, r[1] + r[3] / 2];
  const holds = (r, [x, y]) => x >= r[0] - pad && x <= r[0] + r[2] + pad && y >= r[1] - pad && y <= r[1] + r[3] + pad;
  return holds(a, mid(b)) || holds(b, mid(a));
};
/**
 * "The other one" after a click by words: places: where those words show now ([x, y, w, h] each, screen points);
 * clicked: where the click before landed; tried: the places clicked before that. → the next place in reading order
 * after the one clicked (round to the top after the last), never one clicked already while another is left; null
 * when the clicked place no longer shows the words (the screen changed) or nowhere else does.
 */
export function otherPlace(places, clicked, tried = []) {
  const rows = [...(places ?? [])].sort((a, b) => (Math.abs(a[1] - b[1]) > Math.max(6, Math.min(a[3], b[3]) / 2) ? a[1] - b[1] : a[0] - b[0]));
  const at = rows.findIndex((r) => sameSpot(r, clicked));
  if (at < 0) return null;
  const rest = [...rows.slice(at + 1), ...rows.slice(0, at)].filter((r) => !sameSpot(r, clicked));
  return rest.find((r) => !tried.some((t) => sameSpot(r, t))) ?? rest[0] ?? null;
}
/** One line for the live state: the open windows, front first, as act_in_app's switch step and list_windows name
 *  them. With it the model switches windows without listing them first (that was a call every time). Titles are
 *  cut and at most `max` windows are named; '' when there is nothing to list. */
export function windowsLine(list, max = 10) {
  const cut = (t, n) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
  const clean = (t) => String(t ?? '').replace(/\s+/g, ' ').trim();
  const all = (Array.isArray(list) ? list : []).filter((w) => clean(w?.app));
  if (!all.length) return '';
  const named = all.slice(0, max).map((w) => { const title = clean(w.title); return `${clean(w.app)}${title ? ` — "${cut(title, 60)}"` : ''}`; });
  return `- Open windows, front first: ${named.join('; ')}${all.length > max ? `; and ${all.length - max} more` : ''}. To bring one forward, start act_in_app's steps with {do:'switch', text: words from its name}; no list_windows needed.`;
}

// Git settings a downloaded repo's own config could use to run a program from a "read-only" git status or log:
// switched off for every command the agent runs (git reads GIT_CONFIG_COUNT/KEY/VALUE over every config file).
const GIT_SAFE = {
  GIT_CONFIG_COUNT: '4',
  GIT_CONFIG_KEY_0: 'core.fsmonitor', GIT_CONFIG_VALUE_0: 'false',
  GIT_CONFIG_KEY_1: 'core.pager', GIT_CONFIG_VALUE_1: 'cat',
  GIT_CONFIG_KEY_2: 'diff.external', GIT_CONFIG_VALUE_2: '',
  GIT_CONFIG_KEY_3: 'core.hooksPath', GIT_CONFIG_VALUE_3: '/dev/null',
};

/** Puts text on the clipboard; true when it got there. It goes in through stdin (Linux: through the app itself,
 *  askShell), so nothing in it is ever parsed as a command. */
export const copyText = (text, askShell) => (LINUX ? askShell({ type: 'clipboard', text: String(text) }).then((r) => !!r?.ok) : new Promise((res) => {
  const [cmd, args] = process.platform === 'darwin' ? ['pbcopy', []] : process.platform === 'win32' ? ['powershell', ['-NoProfile', '-NonInteractive', '-Command', '$input | Set-Clipboard']] : ['xclip', ['-selection', 'clipboard']];
  const p = execFile(cmd, args, { timeout: 5000, windowsHide: true }, (err) => res(!err));
  p.stdin?.end(String(text));
}));

// askShell: Linux asks the app itself for screenshots and copying ({type:'screenshot'|'clipboard', …} → its answer).
/** GG Coder's side search for the sign-in in use, so a search's result pages never fill the main model's context: Claude
 *  Code's WebSearch on a Claude sign-in ({ cc, cwd }), Anthropic's server search on an Anthropic key ({ apiKey, baseUrl }),
 *  else null, and web_search uses its keyless engines (DuckDuckGo, Brave, Bing, Google). */
export function sideSearchFor(route) {
  if (route?.cc?.executable) return (req) => runSideWebSearchViaClaudeCode(req, { executable: route.cc.executable, env: route.cc.env ?? {}, cwd: route.cwd ?? HOME });
  if (route?.apiKey) return (req) => runSideWebSearch(req, { apiKey: route.apiKey, ...(route.baseUrl ? { baseUrl: route.baseUrl } : {}) });
  return null;
}
// Every request and redirect hop of web_fetch goes through safety.mjs, by name and by the addresses it resolves to.
export const guardFetch = async (url) => { const v = await checkFetch(url); return v.level === BLOCK ? `Blocked for safety: ${v.reason}` : null; };

// Tools run in parallel, but the overlay shows one yes/no at a time: a second one replaced the first and answered it
// no, so the model retried and asked again. Yes/no questions wait their turn; one cancelled while waiting never shows.
export function oneYesNoAtATime(ask) {
  let last = Promise.resolve();
  return (opts, signal) => {
    if (!opts?.choices) return ask(opts, signal);
    const prev = last;
    const mine = new Promise((resolve) => {
      const gone = () => resolve(null);
      signal?.addEventListener('abort', gone, { once: true });
      prev.then(() => { signal?.removeEventListener('abort', gone); if (!signal?.aborted) resolve(ask(opts, signal)); });
    });
    last = prev.then(() => mine).then(() => {}, () => {});
    return mine;
  };
}

/** What the model is told about done (act_in_app and open). */
export const DONE_NOTE = "done is needed on every call. done:true when this call finishes what the user asked and nothing needs saying afterwards (a command like \"click Timeout\", \"open Roblox\", \"pause the video\"): the request ends the moment it works, with no reply. done:false for a question, when more steps or calls follow, or when you want to check the result first.";

/** A tool result that ends the request when `end` is set: no model call after it (gg-agent's endRun; the Claude Code
 *  route stops its run the same way, claudecode.mjs). */
export function endWith(text, end) {
  return end ? { content: text, endRun: true } : text;
}

/** A finished plan's waits at the very end only delay the end of the request: nobody looks after them. */
export function dropTrailingWaits(steps, ending) {
  if (!ending) return steps;
  let n = steps.length;
  while (n > 1 && steps[n - 1]?.do === 'wait') n--;
  return steps.slice(0, n);
}

/** Steps a wait right after them is cut short for: they act on a control found by its words or id, so the helper
 *  can tell when the window has reacted (it ends such a wait once the controls have changed and held still). */
const REACTS = new Set(['click', 'click_text', 'fill', 'choose', 'set', 'scroll']);
/** The longest a wait written right after one of those may run, in seconds. */
export const MAX_REACT_WAIT = 1.5;
/** Waits the model writes "just in case" after a click, fill, choice or scroll: at most MAX_REACT_WAIT each (they
 *  asked for 121 s in one day's plans). Left as written: a wait that opens the plan, one after a key, a typed text
 *  or a click on pixels (games and canvases, where nothing but the clock says when to go on), and any wait while
 *  keys are held down (key_down … key_up: the wait is how long they're held). */
export function capWaits(steps) {
  const held = new Set(), keys = (k) => String(k ?? '').toLowerCase().split('+').map((x) => x.trim()).filter(Boolean);
  return steps.map((s, i) => {
    if (s?.do === 'key_down') for (const k of keys(s.key)) held.add(k);
    else if (s?.do === 'key_up') { const up = keys(s.key); if (!up.length || up.includes('all')) held.clear(); else for (const k of up) held.delete(k); }
    if (s?.do !== 'wait' || held.size > 0 || i === 0 || !REACTS.has(steps[i - 1]?.do)) return s;
    return (s.seconds ?? 0.5) > MAX_REACT_WAIT ? { ...s, seconds: MAX_REACT_WAIT } : s;
  });
}

export function createTools({ allowActions, ui, ask, openUrl, onCommitments, firedReminders = () => [], showList, fmtWhen, commitmentsText, userName, onPlan = () => {}, speak = () => false, onHandoff = () => {}, watchClicks = () => {}, onInkGone = () => {}, askShell = async () => ({ ok: false, error: 'Engine isn\'t running.' }), keepFile = null, workdir = HOME, fileDir = () => '', readOnly = () => [], own = null, sideSearch = async () => null, pointScale = () => 'pixels', skipAllow = () => false, countdown = () => true, showOnly = () => false, pace = () => 'normal', rememberAllow = true, jobs = null, skills = null, canFinish = false, gpu = null }) {
  // Relative paths (and run_command) start in workdir: ~/Engine Data for the chat, its own folder for an agent.
  // fileDir: where the file tools' relative paths and run_command start instead, when set (the chat's second brain,
  // secondbrain.mjs), so `grep x _context/…` finds the same notes read_file does. Its read-only folders still hold.
  // readOnly: folders write_file and run_command never change (the second brain's _raw, safety.mjs).
  const at = (p) => resolveAt(p, fileDir() || workdir);
  const where = workdir === HOME ? "the user's home folder" : `its working folder (${workdir})`;
  let axNudged = 0;
  let lastShot = null; // how the latest screenshot's pixels map to screen points (see pointing.mjs)
  const frames = createFrameGate(); // a picture the model already has isn't sent again (frames.mjs)
  let lastRead = null; // { win, controls } from the latest read_window, to catch ids that went stale
  let lastTextClick = null; // { label, bounds, at, tried }: where the latest click_text landed, for "the other one"
  // Bumped for every new request: what was seen before it may be another page, tab or app by now.
  let turn = 0;
  // Risky clicks the user allowed this request, as "app|kind": one Allow covers that kind in that app until the next request.
  // rememberAllow false (the operator agent: its whole job, up to 30 minutes, is one request) asks for each plan.
  let allowedClicks = { turn: -1, keys: new Set() };
  // Stops a plan before any of it ran, for something one fresh look fixes (no screenshot, or one that's out of date or
  // of a window that moved; a read_window list from before): ranNothing tells the loop guard it wasn't a try
  // (loopguard.mjs, a few per request). Not a screenshot that never lines up with its window, nor a stale id: a new
  // look gives the same again.
  const beforeRunning = (msg) => Object.assign(new Error(msg), { ranNothing: true });
  // done on act_in_app and open. For the chat the schema lists it as required, so the model decides on every call
  // (while it was optional only 31 of 117 plans set it, and each of the others paid a closing model call of about
  // 3 s). A call that leaves it out anyway is read as false, not refused: a refusal would cost a round trip.
  const doneArg = canFinish ? z.boolean().prefault(false) : z.boolean().optional();
  // Both ends of a drag use one coordinate system. Validate it once, right
  // before mapping, and reject a shot replaced or invalidated during locate.
  async function checkedShot() {
    const shot = lastShot;
    const problem = shotProblem(shot, turn);
    if (problem) throw shot?.unmapped ? new Error(problem) : beforeRunning(problem);
    if (shot.win != null) {
      const now = await hands('locate', `window:${shot.win}`).catch(() => null);
      if (lastShot !== shot || shotProblem(shot, turn) || now?.window?.id !== shot.win || !sameBounds(now.window.bounds, shot.bounds)) {
        throw beforeRunning('That window moved or closed since the screenshot. Take a new screenshot first.');
      }
    }
    return shot;
  }
  // A click by pixels from a screenshot that's out of date (taken before the user's latest message, or before
  // something was clicked) used to be refused, and the model then spent a round trip on a new screenshot and another
  // on the same click (12 times on 2026-12-18). Now the look is taken again here, inside the call:
  //  - the same picture, pixel for pixel, of the same window in the same place: the old one still shows the screen,
  //    so the plan runs (null);
  //  - anything changed: nothing runs, and the new picture comes back with the reason, ready to click from.
  // Null too when there's nothing to compare (no screenshot, one that never lined up, a capture that fails): the
  // usual refusal follows from shotPoint.
  async function relookStale() {
    const old = lastShot;
    if (!HANDS || !old || old.unmapped || !old.hash || !old.target || !(old.turn !== turn || old.used)) return null;
    const file = path.join(os.tmpdir(), `sidekick-relook-${Date.now()}.jpg`);
    const shot = await handsShot(file, old.target).catch(() => null);
    if (shot == null) { lastShot = old; return null; }
    const same = !!lastShot && !lastShot.unmapped && lastShot.hash === old.hash && lastShot.win === old.win && sameBounds(lastShot.bounds, old.bounds);
    handsLog('relook', { same, why: old.turn !== turn ? 'turn' : 'used' });
    if (same) { if (typeof shot !== 'string') fs.unlink(file).catch(() => {}); return null; }
    const blocks = typeof shot === 'string' ? [{ type: 'text', text: shot }] : shot.content;
    return { content: [{ type: 'text', text: `Nothing ran: the screen has changed since the screenshot those x, y came from (${old.turn !== turn ? "it was from before the user's latest message" : 'something was clicked or opened after it'}). This is how it looks now. Give the steps again with x, y from this picture.` }, ...blocks] };
  }
  // GPU mode (gpupoint.mjs): the on-device model finds `what` in a fresh picture of the window → screen point [x, y].
  // The screen feed's newest frame when it still shows the front window; else a capture at the pointer's size.
  async function gpuPoint(what, spec, ctx) {
    if (!gpu?.ready()) throw beforeRunning(`GPU mode is ${gpu?.on?.() ? 'still starting' : 'off'}, so click_on can't be used now. Take a screenshot and click_at the spot instead.`);
    const t0 = Date.now(), file = path.join(os.tmpdir(), `sidekick-point-${Date.now()}.jpg`);
    try {
      const f = spec === 'front' ? screenFeed.fresh() : null;
      const res = f && await fs.copyFile(f.file, file).then(() => true, () => false)
        ? { window: f.window, pixels: f.pixels } : await hands('capture', file, spec, String(GPU_POINT_PX));
      const size = Array.isArray(res.pixels) && res.pixels.length === 2 ? res.pixels : await fitImage(file);
      const area = res.area ?? res.window?.bounds ?? res.bounds;
      if (!size || !area || !shotFits(area, ...size)) throw new Error(`Couldn't get a clear picture of that window to find "${what}". Take a screenshot and click_at it instead.`);
      const shot = Date.now() - t0;
      if (ctx?.signal?.aborted) throw new Error('Stopped.');
      const p = await gpu.point((await fs.readFile(file)).toString('base64'), what);
      const [x, y] = toScreen(shotMap(area, ...size, 'norm1000'), p.x, p.y);
      handsLog('gpu_point', { capture: shot, model: p.ms, ms: Date.now() - t0, feed: !!f });
      return [x, y];
    } finally { fs.unlink(file).catch(() => {}); }
  }
  // Keep only a digest with a spoken click. Window identity, geometry, text and the
  // entire ordered control list must still agree, not just the number in the plan.
  const viewKey = ({ window, controls, texts, elsewhere }) =>
    createHash('sha256').update(JSON.stringify([window, controls, texts, elsewhere])).digest('hex');

  async function checkSpokenClick(preview, id, signal) {
    signal?.throwIfAborted();
    const fresh = await hands('ui', 'front', 'preview');
    signal?.throwIfAborted();
    const c = fresh.controls?.[id - 1];
    if (turn !== preview.turn + 1 || !fresh.stamp || !Number.isSafeInteger(fresh.window?.id) || !fresh.window.id || viewKey(fresh) !== preview.key ||
        c?.id !== id || !c.label || c.offscreen) throw beforeRunning(STALE_ID);
    return fresh;
  }

  // The control that read_window listed at this id, wherever it is now.
  async function liveControls(spec, checked) {
    // Only the controls: the page's text isn't needed to re-find ids.
    const fresh = checked ?? await hands('ui', spec, 'controls');
    const problem = readProblem(lastRead, fresh.window.id, turn);
    if (problem) throw beforeRunning(problem);
    return (id) => {
      const c = rematch(lastRead.controls[id - 1], fresh.controls, id);
      if (!c) throw new Error(STALE_ID);
      return c;
    };
  }
  // The window list asked for twice at the same moment (a look reads the controls, which lists the windows, and
  // lists them itself) is one call: the askers share its answer. Nothing is kept once it has answered.
  let windowsNow = null;
  function hands(...args) {
    if (args.length === 1 && args[0] === 'windows') return (windowsNow ??= handsCall('windows').finally(() => { windowsNow = null; }));
    return handsCall(...args);
  }
  async function handsCall(...args) {
    if (!HANDS) throw new Error('This needs the Engine app.');
    // Acting in an app may take the real cursor: meanwhile clicks go through the overlay, even where the Sidekick or
    // its bubble sits on the spot being clicked.
    const acting = args[0] === 'act';
    if (acting) { const p = PACE_LEAD[pace()] != null ? pace() : 'normal'; ui({ kind: 'hands', on: true, pace: p }); args = [args[0], withLead(args[1], PACE_LEAD[p]), ...args.slice(2)]; }
    // While it acts, Engine's cursor (cursor.js) flies to where each step lands. Only the spot and the kind of step
    // are passed on, never what is typed.
    let pausedAt = 0, pausedWhy = null;
    const onLine = acting ? (line) => {
      if (line[0] !== '@') return;
      let ev;
      try { ev = JSON.parse(line.slice(1)); } catch { return; }
      if (ev.ev === 'borrow') ui({ kind: 'hands', borrow: true });
      // The user is using the mouse or keyboard: Engine waits for them, then carries on (Engine's cursor shows it).
      // Logged with how long it waited, since held talk keys count as using the keyboard.
      else if (ev.ev === 'paused' || ev.ev === 'resumed') {
        ui({ kind: 'hands', paused: ev.ev === 'paused' });
        if (ev.ev === 'paused') { pausedAt = Date.now(); pausedWhy = ev.why ?? null; } else if (pausedAt) { handsLog('hands_waited', { ms: Date.now() - pausedAt, why: pausedWhy }); pausedAt = 0; }
      }
      else if (ev.ev === 'step' && Array.isArray(ev.bounds) && ev.bounds.length === 4 && ev.bounds.every(Number.isFinite)) {
        // Where a click by words landed, kept for "the other one" (other.click below).
        if (ev.do === 'click_text') lastTextClick = { label: String(ev.label ?? ''), bounds: ev.bounds, at: Date.now(), tried: [] };
        ui({ kind: 'hands', step: { bounds: ev.bounds, do: stepKind(ev.do) } });
      }
    } : undefined;
    let r;
    if (acting) actingNow++;
    try { r = await runHands(args, { timeout: 120_000, onLine }); } finally { if (acting) { actingNow--; ui({ kind: 'hands', on: false }); } }
    if (acting && (r.err || !r.stdout.trim())) {
      throw Object.assign(new Error('The action helper did not confirm delivery.'), { uncertain: true });
    }
    let res;
    try { res = JSON.parse(r.stdout.trim().split('\n').pop() || '{}'); } catch { throw Object.assign(new Error(`hands helper failed: ${r.stderr.trim().slice(0, 200) || 'no output'}`), { uncertain: acting }); }
    if (acting && res?.cancelled) throw Object.assign(new Error('Action stopped.'), { cancelled: true });
    if (acting && res?.ok !== false && (!Array.isArray(res?.done) || !res.window)) {
      throw Object.assign(new Error('Incomplete action receipt.'), { uncertain: true });
    }
    if (res.ok === false && !res.cancelled) {
      if (process.platform === 'darwin' && /Accessibility/i.test(res.error ?? '')) {
        // Open the exact Settings pane (once a minute at most) so the fix is one click away.
        if (Date.now() - axNudged > 60_000) { axNudged = Date.now(); openUrl('x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility'); }
        throw new Error('Accessibility is off for Engine, so I can\'t read or control other apps yet. I just opened System Settings → Privacy & Security → Accessibility: switch on Engine there, then ask again. Tell the user exactly that, briefly.');
      }
      // What an act plan did before it stopped, in the helper's words.
      throw Object.assign(new Error(res.error || 'That did not work.'), { done: res.done, delivery: res.delivery });
    }
    return res;
  }
  // A look at a window once steps have run, sent back with their result (act_in_app's take_screenshot step).
  async function shotAfter(text, target, ctx) {
    const shot = await screenshot({ target }, ctx).catch(() => null);
    if (!shot) return text;
    if (typeof shot === 'string') return `${text}\n${shot}`;
    return { content: [{ type: 'text', text: `${text}\nThe window now (as the take_screenshot step asked):` }, ...shot.content] };
  }
  async function readWindow(target = 'front', ctx) {
    const t = String(target || 'front');
    // A window by id (window:<id>, from list_windows) is read as it is; anything else names an app.
    const byId = t === 'front' || /^window:\d+$/.test(t);
    // The window list first: it takes a couple of ms, so the controls can wait their turn behind it in the running
    // helper (handserve.mjs) and never the other way round.
    const read = async () => {
      const all = hands('windows').catch(() => null);
      // Private call context only. Never cache across looks or substitute this
      // for liveControls, which still verifies ids immediately before an action.
      if (t === 'front' && ctx?.settled && process.platform === 'win32') {
        const list = await all;
        ctx.signal?.throwIfAborted();
        const fresh = settledFront(ctx.settled, list?.windows, turn);
        if (fresh) return [fresh, list];
      }
      return Promise.all([hands('ui', byId ? t : `app:${t}`), all]);
    };
    const readTurn = turn;
    const [res, all] = await read().catch(async (err) => {
      if (byId || !/No matching window/.test(String(err?.message ?? err)) || !(await launchApp(t, hands))) throw err;
      return read();
    });
    lastRead = { win: res.window.id, app: res.window.app, controls: res.controls, turn };
    if (ctx?.onPreview) {
      const front = all?.windows?.[0];
      const key = front?.frontApp && front.id === res.window.id ? viewKey(res) : null;
      ctx.onPreview({ turn: readTurn, key });
    }
    const others = (all?.windows ?? []).filter((w) => w.app === res.window.app && w.id !== res.window.id).length;
    const head = `${res.window.app}${res.window.title ? ` — ${res.window.title}` : ''}${others ? ` (front window; ${res.window.app} has ${others} more, which draw with text also searches)` : ''}`;
    if (!res.controls.length) return `${head}\n${res.note}`;
    return `${head}\n${controlList(res.controls, res.texts)}${res.elsewhere?.length ? `\nElsewhere on the page (scrolled out of view): ${res.elsewhere.join(' | ')}` : ''}`;
  }
  // A yes/no in an input bubble. Stop (or the turn ending) counts as no.
  // Only the yes/no is skipped (skipAllow: the user turned "Skip Allow prompts" on). BLOCK verdicts never reach here.
  async function confirm(question, ctx) {
    if (skipAllow()) return true;
    const answer = await ask({ placeholder: question, choices: ['Allow', "Don't allow"] }, ctx?.signal);
    return isYes(answer);
  }
  // A risky click (delete, pay, send, sign out) the user asked for: like Skydive, a short pause they can stop instead
  // of a yes/no to answer. Engine's cursor counts down ("Sending in 3…"); Stop, or Esc twice, cancels it (false).
  // countdown() off: the Allow prompt as before.
  const noWord = () => (countdown() && !skipAllow() ? 'stopped it' : 'said no');
  async function confirmClick(label, question, ctx) {
    if (skipAllow()) return true;
    if (!countdown()) return confirm(question, ctx);
    const word = { delete: 'Deleting', pay: 'Paying', send: 'Sending', sign_out: 'Signing out' }[riskyKind(label)] ?? 'Clicking';
    ui({ kind: 'countdown', text: `${word} "${String(label).slice(0, 40)}"`, ms: COUNTDOWN_MS });
    const ok = await new Promise((res) => {
      const sig = ctx?.signal;
      if (sig?.aborted) return res(false);
      const t = setTimeout(() => { sig?.removeEventListener?.('abort', stop); res(true); }, COUNTDOWN_MS);
      const stop = () => { clearTimeout(t); res(false); };
      sig?.addEventListener?.('abort', stop, { once: true });
    });
    ui({ kind: 'countdown', done: true, ok });
    return ok;
  }

  // The helper's screenshot: one window or app (even behind others), or the screen; shrunk by the helper itself.
  async function handsShot(file, t) {
    const spec = t === 'screen' || t === 'front' || t.startsWith('window:') ? t : `app:${t}`;
    // Shot straight away, with nothing played on screen (Engine only shows a "looking" tag).
    // 1568 px is Claude's own cap; a bigger image gets shrunk again and its coordinates drift. The helper shrinks it
    // itself and says the final size; an older helper doesn't, so sips does it here.
    // The screen feed's newest frame, when it still shows the front window as it is: no capture to wait for.
    const f = spec === 'front' ? screenFeed.fresh() : null;
    const res = f && await fs.copyFile(f.file, file).then(() => true, () => false)
      ? { ok: true, file, window: f.window, pixels: f.pixels, fromFeed: true }
      : await hands('capture', file, spec, '1568');
    const size = Array.isArray(res.pixels) && res.pixels.length === 2 ? res.pixels : await fitImage(file);
    const bounds = res.window?.bounds ?? res.bounds;
    // area: what the picture covers when it's more than the window (its child windows too); bounds still tell
    // whether the window moved.
    const area = res.area ?? bounds;
    // A picture that isn't the shape of the area it's said to show would point in the wrong place: refuse to point.
    // The model's way of pointing (pixels or a 0–1000 grid), read once per screenshot: the model can change between requests.
    const scale = pointScale();
    // Another window in front now: act_in_app's "front" is no longer the window read before.
    if (t === 'front' && lastRead && res.window?.id != null && res.window.id !== lastRead.win) lastRead = null;
    lastShot = !size || !bounds ? null : shotFits(area, ...size) ? { ...shotMap(area, ...size, scale), bounds, win: res.window?.id ?? null, turn } : { unmapped: true, turn };
    const what = res.window ? `the ${res.window.app} window${res.window.title ? ` "${res.window.title}"` : ''}` : 'the whole screen';
    const dims = lastShot?.unmapped ? ` (it doesn't line up with the window on screen, so don't point or click by its pixels; use visible words)` : size ? shotUnits(...size, scale) : '';
    const data = await fs.readFile(file).catch(() => null);
    // Compare and send the same bytes. A failed first read still gets imageBlock's normal read.
    const frame = data && frames.inspect({ key: res.window?.id ?? spec, turn, data, bounds: area });
    // Kept with the map: a later click from this picture, once it's out of date, is checked against a new one of the
    // same thing (relookStale) instead of being refused outright.
    if (lastShot && !lastShot.unmapped && frame) { lastShot.hash = frame.hash; lastShot.target = res.window?.id != null ? `window:${res.window.id}` : t; }
    if (frame?.same) {
      fs.unlink(file).catch(() => {});
      return `Screenshot of ${what}: exactly the same as your last screenshot of it in this request (nothing on it changed, not even a pixel), so it isn't sent again; that picture still shows it${dims}. If you just acted there, that step changed nothing on screen.`;
    }
    return { content: [{ type: 'text', text: `Screenshot of ${what}${dims}.` }, await imageBlock(file, 'image/jpeg', data)] };
  }
  // target: "screen", "front" (the window you're working in), an app name ("browser", "Safari", "Figma"),
  // or "window:<id>" from list_windows. Apps that are open but hidden or minimised are brought forward.
  async function screenshot({ target = 'screen' } = {}, ctx) {
    const file = path.join(os.tmpdir(), `sidekick-${Date.now()}.jpg`);
    // Windows without the helper (or when it fails on the whole screen): PowerShell's screenshot below.
    const viaHands = process.platform === 'darwin' || (process.platform === 'win32' && HANDS);
    const t = String(target || 'screen').trim();
    const shot = viaHands ? await handsShot(file, t).catch((e) => { if (process.platform === 'win32' && t === 'screen') return null; throw e; }) : null;
    if (shot) return shot;
    if (process.platform === 'win32') {
      // DPI-aware (or scaled displays capture only the top-left part), shrunk to Claude's 1568 px cap, and the
      // file path passed by environment variable so odd characters in it can't break the script.
      const ps = [
        'Add-Type -AssemblyName System.Windows.Forms,System.Drawing',
        "Add-Type -Name D -Namespace EngineWin -MemberDefinition '[DllImport(\"user32.dll\")] public static extern bool SetProcessDPIAware();'",
        '[EngineWin.D]::SetProcessDPIAware() | Out-Null',
        '$b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds',
        '$i=New-Object System.Drawing.Bitmap $b.Width,$b.Height',
        '[System.Drawing.Graphics]::FromImage($i).CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size)',
        '$s=[Math]::Min(1.0,1568.0/[Math]::Max($b.Width,$b.Height))',
        '$o=New-Object System.Drawing.Bitmap ([int]($b.Width*$s)),([int]($b.Height*$s))',
        "$g=[System.Drawing.Graphics]::FromImage($o);$g.InterpolationMode='HighQualityBicubic';$g.DrawImage($i,0,0,$o.Width,$o.Height)",
        '$o.Save($env:ENGINE_SHOT,[System.Drawing.Imaging.ImageFormat]::Jpeg)',
        // Physical size, the image size and the screen's scale, so draw can turn its pixels into overlay points.
        "Write-Output ('{0} {1} {2} {3} {4}' -f $b.Width,$b.Height,$o.Width,$o.Height,([System.Drawing.Graphics]::FromHwnd([IntPtr]::Zero).DpiX/96))",
      ].join(';');
      // -EncodedCommand (UTF-16LE base64): no quoting for Windows' command line to mangle.
      const r = await run('powershell', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(ps, 'utf16le').toString('base64')], { env: { ...process.env, ENGINE_SHOT: file } });
      if (r.err) throw new Error('Screen capture failed.');
      const [pw, ph, iw, ih, sc] = r.stdout.trim().split(/\s+/).map(Number);
      const scale = pointScale();
      lastShot = pw && iw && sc ? { ...shotMap([0, 0, pw / sc, ph / sc], iw, ih, scale), bounds: [0, 0, pw / sc, ph / sc], win: null, turn } : null;
      const data = (await fs.readFile(file)).toString('base64');
      fs.unlink(file).catch(() => {});
      return { content: [{ type: 'text', text: `Screenshot of the main display${iw ? shotUnits(iw, ih, scale, 'draw') : ''}.` }, { type: 'image', mediaType: 'image/jpeg', data }] };
    }
    if (!LINUX) throw new Error(`Screenshots aren't available on ${process.platform}.`);
    // Linux: the app takes it (the X screen, or the desktop's screenshot portal on Wayland), shrunk to Claude's cap,
    // and says what part of the desktop it covers, so draw can turn its pixels into places on screen.
    const res = await askShell({ type: 'screenshot', file });
    if (!res?.ok) { fs.unlink(file).catch(() => {}); throw new Error(res?.error || 'Screen capture failed.'); }
    const [iw, ih] = Array.isArray(res.pixels) ? res.pixels : [];
    const b = Array.isArray(res.bounds) && res.bounds.length === 4 ? res.bounds : null;
    const scale = pointScale();
    lastShot = iw && ih && b ? { ...shotMap(b, iw, ih, scale), bounds: b, win: null, turn } : null;
    const whole = t === 'screen' ? '' : ' (one app\'s window can\'t be captured alone on Linux, so this is the whole desktop)';
    return { content: [{ type: 'text', text: `Screenshot of the whole desktop${whole}${iw ? shotUnits(iw, ih, scale, 'draw') : ''}.` }, await imageBlock(file, 'image/jpeg')] };
  }

  // ---------- drawing on screen (the draw tool) ----------
  // The overlay plays a drawing a beat at a time; each beat's places are looked up just before it's sent, so a
  // walkthrough's next step is found on the screen as it is after the click. A drawing stays until it's cleared or the
  // screen changes: a new drawing in a later request replaces it (unless it edits it), the front window switching,
  // moving or closing clears it, so does a click there that changes what it shows (a link, button, tab, menu item, a
  // double-click that opens something: the user's or the agent's own), the page or document in it changing (another
  // address in a browser, another title elsewhere: keys, swipes and script-driven clicks too), and Esc or Clear all on
  // screen. All of it goes, cards too: they were about that screen. Screen marks also go at the end of a request that
  // drew nothing.
  // Parts (p1 …) stay editable meanwhile.
  const parts = createParts();
  // Pictures looked at with see_photo: a photo's labels are only drawn on one of these.
  const photos = createPhotos();
  const buttons = new Map(); // part id → the button's action, for when it's clicked
  const quizzes = new Map(); // part id → the quiz drawn there, to score what was clicked
  const lists = createLists(); // part id → a drawn checklist, with what the user changed on it
  // Parts of drawings that go by themselves (the tour, the setup showcase): about no window, so switching windows keeps them.
  const loose = new Set();
  // Cards the user pinned (ink.js): the overlay keeps them through clears and window changes, so they're remembered here too.
  const pinned = new Set();
  const keepPinned = (id) => pinned.has(id);
  const forgetInk = () => { parts.clear(keepPinned); lists.clear(keepPinned); for (const m of [buttons, quizzes]) for (const id of [...m.keys()]) if (!pinned.has(id)) m.delete(id); for (const id of [...loose]) if (!pinned.has(id)) loose.delete(id); };
  const windowBound = () => parts.ids.some((p) => !loose.has(p));
  const ink = { waits: new Map(), turn: -1, active: 0, front: '', win: null, page: '', watch: null, checks: [], fresh: new Set() };
  const inkWait = (key, ms, signal) => new Promise((resolve) => {
    const done = (v) => { clearTimeout(t); signal?.removeEventListener('abort', stop); ink.waits.delete(key); resolve(v); };
    const t = setTimeout(() => done('timeout'), ms), stop = () => done('stopped');
    // Already cut off before getting here: the abort event has fired, so it would wait the whole time.
    if (signal?.aborted) return stop();
    signal?.addEventListener('abort', stop, { once: true });
    ink.waits.set(key, done);
  });
  const clearScreenInk = (stop = false) => { parts.clearScreen(); for (const id of buttons.keys()) if (!parts.has(id)) buttons.delete(id); ui({ kind: 'agent', e: { type: 'ink_clear', screen: true, stop } }); };
  const clearAllInk = () => { forgetInk(); ui({ kind: 'agent', e: { type: 'ink_clear' } }); };
  // Cancelled: what this request drew goes (#113); cards kept from before it (draw keep) stay.
  const cancelInk = () => {
    if (!parts.ids.some((p) => !ink.fresh.has(p) && !pinned.has(p))) return clearAllInk();
    const ids = [...ink.fresh].filter((p) => parts.has(p) && !pinned.has(p));
    for (const p of ids) { parts.remove(p); buttons.delete(p); quizzes.delete(p); lists.drop(p); loose.delete(p); }
    parts.clearScreen(); for (const p of buttons.keys()) if (!parts.has(p)) buttons.delete(p);
    ui({ kind: 'agent', e: { type: 'ink_clear', screen: true, stop: true, parts: ids } });
  };
  // The window a drawing belongs to: the front window's id and place. Its title isn't part of it (a page updating
  // its title, a document being edited, isn't the screen changing).
  // Its rect and app too, so a click can be told to be in it.
  const frontWin = async () => {
    if (!HANDS) return null;
    const r = await runHands(['locate', 'front'], { timeout: 900 });
    try { const w = JSON.parse(r.stdout.trim().split('\n').pop() || '{}').window; return w ? { key: `${w.id}|${(w.bounds ?? []).map((v) => Math.round(v / 4)).join(',')}`, rect: w.bounds ?? null, app: w.app ?? '' } : null; } catch { return null; }
  };
  const frontKey = async () => (await frontWin())?.key ?? '';
  // What the front window shows: a browser's address (without the #part), else its title, less what changes on its
  // own ("(3) Inbox", "— Edited"). '' when it can't be read, which never counts as a change.
  const pageOf = ({ url, title } = {}) => (url ? String(url).replace(/#.*$/, '') : String(title ?? '').replace(/^\(\d+\)\s*/, '').replace(/\s+[—–-]\s+Edited$/i, '').trim());
  const frontPage = async () => {
    if (!HANDS) return '';
    const r = await runHands(['front'], { timeout: 900 });
    try { return pageOf(JSON.parse(r.stdout.trim().split('\n').pop() || '{}')); } catch { return ''; }
  };
  // The screen under the drawing changed: all of it fades (cards too), and the model is told nothing is there.
  function screenChanged(why) {
    forgetInk(); ink.front = ''; ink.win = null; ink.page = ''; watchClicks(false);
    for (const t of ink.checks) clearTimeout(t);
    ink.checks = [];
    ui({ kind: 'agent', e: { type: 'ink_stale' } });
    onInkGone(why);
  }
  // Has the page or document in its window changed since it was drawn?
  async function pageCheck() {
    if (!windowBound() || !ink.page || ink.active) return;
    const now = await frontPage();
    if (now && ink.page && now !== ink.page && windowBound()) screenChanged('page');
  }
  // When another window comes to the front, or that window moves or closes, the drawing no longer sits on what it was about.
  function watchStale() {
    if (!HANDS || ink.watch) return;
    ink.watch = setInterval(async () => {
      if (ink.active) return;
      if (!windowBound()) { clearInterval(ink.watch); ink.watch = null; watchClicks(false); return; }
      const [k, page] = await Promise.all([frontKey(), frontPage()]);
      if (!windowBound()) return;
      // Not read when it was drawn (the helper was slow): what's there now is what it's about.
      if (!ink.front && k) ink.front = k;
      if (!ink.page && page) ink.page = page;
      if (k && k !== ink.front) screenChanged('window');
      else if (page && page !== ink.page) screenChanged('page');
    }, 1500);
    ink.watch.unref?.();
  }
  // Steps that change what a window shows: the agent doing one is the screen changing under a drawing.
  const CHANGING = new Set(['click', 'click_text', 'press_button', 'key', 'key_down', 'key_up', 'click_at', 'click_on', 'drag', 'choose']);
  const agentChangesScreen = () => { if (windowBound() && !ink.active) screenChanged('agent'); };
  const toClipboard = (text) => copyText(text, askShell);
  // Words read off a window's pixels (ocr-find): text in canvases and images too, which accessibility never sees.
  // Exact boxes in screen points; [] when it isn't there (or the helper can't read it).
  const ocrFind = async (where, find) => (await hands('ocr-find', where, String(find), 'all').catch(() => null))?.matches ?? [];
  // A name that isn't an app here ("Discard"): the installed app it sounds like (the helper's list of what `open`
  // can start, plus names people say that have no shortcut to read), or null. Never the name itself.
  async function soundAlikeApp(name) {
    if (!nameWords(name).length) return null;
    const installed = (await Promise.race([Promise.resolve(hands('apps')).catch(() => null), new Promise((r) => setTimeout(() => r(null), 2500))]))?.apps ?? [];
    const hit = soundPick(name, [...installed.filter((n) => typeof n === 'string'), ...COMMON_APPS]);
    return hit && nameKey(hit.item) !== nameKey(name) ? hit.item : null;
  }
  // Words to click that are nowhere on screen as written ("Arav" for Aarav, "Sine in" for Sign in): the one label or
  // line of text in the window they sound like, as it's written there, or null.
  async function soundAlikeOnScreen(where, q) {
    const n = nameWords(q).length;
    if (!n || n > 3) return null;
    const read = await hands('ui', where).catch(() => null);
    const names = [...(read?.controls ?? []).filter((c) => !c.offscreen).map((c) => c.label), ...(read?.texts ?? [])].filter((x) => typeof x === 'string' && x.trim());
    return soundPick(q, names)?.as ?? null;
  }
  // Runs an act plan. A click_text the helper found no such text for (a page drawn in a canvas, like Google Docs,
  // has none in accessibility) is looked for in the window's pixels instead: one match, and the rest of the plan
  // runs from a click on the middle of those words, with the real cursor (a click without it presses the element
  // there, not that spot on the canvas). Several matches are never guessed between, and words that could delete, pay,
  // send or sign out ask first, as the helper does for click_text. An error after that is marked partial: steps
  // before the click have run, so the plan isn't to be run again whole.
  async function runAct(plan, ctx) {
    try { return await hands('act', JSON.stringify(plan)); } catch (err) {
      const i = +(/^Step (\d+): no visible text "/.exec(String(err?.message ?? err))?.[1] ?? 0) - 1;
      const s = plan.steps[i];
      if (s?.do !== 'click_text' || s.near || !String(s.text ?? '').trim()) throw err;
      const where = plan.window != null ? `window:${plan.window}` : plan.app ? `app:${plan.app}` : 'front';
      const q = String(s.text).trim(), bare = q.replace(/[\s.:?!,;\u2026]+$/, '');
      let hits = await ocrFind(where, q);
      if (!hits.length && bare && bare !== q) hits = await ocrFind(where, bare); // reading can drop a trailing "?" or ":"
      // "What is my name?" on the line "1. What is my name?": a whole line (bar its list number) beats words inside one.
      if (hits.length > 1) { const whole = wholeLines(hits, [q, bare]); if (whole.length) hits = whole; }
      if (hits.length > 1) throw new Error(`Step ${i + 1}: "${q.replace(/"/g, "'")}" appears ${hits.length} times on screen, so I didn't guess which. Take a screenshot and use click_at on the one you mean.`);
      // Nowhere as written, but one thing on screen sounds like it (a name heard wrong): that one is clicked by its
      // own words, with the same ask-first for words that could delete, pay, send or sign out.
      const alike = hits.length ? null : await soundAlikeOnScreen(where, q);
      if (alike) {
        if (!s.confirmed && isRiskyClick(alike) && !(await confirmClick(alike, `Click "${alike}"? It could delete, pay, send or sign out.`, ctx))) {
          throw Object.assign(new Error(`${userName} ${noWord()}, so I didn't click "${alike}" (nothing after it ran either).`), { partial: i > 0 });
        }
        const before = err.done ?? plan.steps.slice(0, i).map((x) => x.do);
        let res = null;
        try { res = await hands('act', JSON.stringify({ ...plan, steps: [{ ...s, text: alike, ...(isRiskyClick(alike) ? { confirmed: true } : {}) }, ...plan.steps.slice(i + 1)] })); }
        catch (e) { if (!/^Step 1: no (visible text|control)/.test(String(e?.message ?? e))) throw Object.assign(e, { partial: true }); }
        if (res) {
          handsLog('name_fixed', { where: 'click', chars: q.length });
          return { ...res, done: [...before, `clicked "${alike}" (heard "${q.replace(/"/g, "'")}"; the nearest thing on screen by sound)`, ...(res.done ?? []).slice(1)] };
        }
      }
      // Not in the accessibility tree or the pixels' words (an icon's tooltip name, words styled as a picture): with
      // GPU mode on, Engine's own pointer finds it by description, like an AI cursor, instead of failing the plan.
      if (!hits.length && gpu?.ready()) {
        let pt = null;
        try { pt = await gpuPoint(q, where, ctx); } catch { /* fall through to the error */ }
        if (pt) {
          if (!s.confirmed && isRiskyClick(q) && !(await confirmClick(q, `Click "${q}"? It could delete, pay, send or sign out.`, ctx))) {
            throw Object.assign(new Error(`${userName} ${noWord()}, so I didn't click "${q}" (nothing after it ran either).`), { partial: i > 0 });
          }
          const before = err.done ?? plan.steps.slice(0, i).map((x) => x.do);
          let res;
          try { res = await hands('act', JSON.stringify({ ...plan, steps: [{ do: 'click_at', x: pt[0], y: pt[1], global: true, label: q, ...(isRiskyClick(q) ? { confirmed: true } : {}) }, ...plan.steps.slice(i + 1)] })); }
          catch (e) { throw Object.assign(e, { partial: true }); }
          handsLog('text_by_pointer', { chars: q.length });
          return { ...res, done: [...before, `clicked "${q}" (found by Engine's pointer; check it's the right one)`, ...(res.done ?? []).slice(1)] };
        }
      }
      const b = hits[0]?.bounds;
      if (!Array.isArray(b) || b.length !== 4 || !b.every(Number.isFinite)) throw err;
      const words = String(hits[0].text ?? q).trim() || q;
      if (!s.confirmed && isRiskyClick(words) && !(await confirmClick(words, `Click "${words}"? It could delete, pay, send or sign out.`, ctx))) {
        throw Object.assign(new Error(`${userName} ${noWord()}, so I didn't click "${words}" (nothing after it ran either).`), { partial: i > 0 });
      }
      const before = err.done ?? plan.steps.slice(0, i).map((x) => x.do);
      let res;
      try { res = await hands('act', JSON.stringify({ ...plan, steps: [{ do: 'click_at', x: b[0] + b[2] / 2, y: b[1] + b[3] / 2, global: true, real: true }, ...plan.steps.slice(i + 1)] })); }
      catch (e) { throw Object.assign(e, { partial: true }); }
      return { ...res, done: [...before, `clicked "${q}" (read off the screen)`, ...(res.done ?? []).slice(1)] };
    }
  }
  // How each kind of place is found. retry: just after a click, when a menu or dialog may still be opening.
  function lookups(spec, retry) {
    let live = null, shotOk = null, controls = null, fitQueue = null, wins = null;
    // The same words marked twice in a segment (a ring and a connect to it): one helper round trip.
    const seen = new Map();
    return {
      text(find) {
        const k = String(find).trim().toLowerCase();
        if (!seen.has(k)) seen.set(k, this.findText(find));
        return seen.get(k);
      },
      // Text read off the screen: words inside paragraphs, text in images and canvases, single characters (case
      // matters). Exact boxes; [] when it isn't there (or without the helper).
      async textAll(find) {
        if (!HANDS) return [];
        // The window the latest screenshot showed, when there's one from this request: the front app can change
        // between looking and drawing.
        const where = lastShot?.turn === turn && lastShot.win != null ? `window:${lastShot.win}` : spec;
        return ocrFind(where, find);
      },
      async findText(find) {
        if (!HANDS) throw new Error('Finding words on screen needs the Engine app; take a screenshot and give x, y instead.');
        // Text read off the screen: one match, or where each of several is, so the right one can be picked with within.
        const readOne = async () => {
          const all = await this.textAll(find);
          if (all.length > 1) throw new Error(`"${find}" appears ${all.length} times on screen (${all.slice(0, 4).map((o) => `in "${String(o.text).slice(0, 40)}"`).join(', ')}). Add within: {x, y, w, h} (screenshot pixels round the one you mean), or every: true for all of them.`);
          return all[0] ?? null;
        };
        // One character: read the screen first (labels rarely hold one letter, and the case matters).
        if (String(find).trim().length === 1) { const o = await readOne(); if (o) return o; }
        for (let k = 0; ; k++) {
          // "front" searches every window of the front app; text is often in a window behind the frontmost one.
          const res = await hands('find-text', spec, find, 'scroll').catch((e) => (k < (retry ? 4 : 0) ? { matches: [] } : Promise.reject(e)));
          const m = pickTextMatch(res.matches, find);
          if (m) return m;
          // Not a whole label: the exact words inside longer text, or in an image or canvas, read off the screen.
          const o = await readOne();
          if (o) return o;
          if (k >= (retry ? 4 : 0)) {
            const near = (res.matches ?? []).slice(0, 3).map((x) => `"${x.text.replace(/\s+/g, ' ').replace(/"/g, "'").slice(0, 50)}"`).join(', ');
            throw new Error(`No button, label or heading reads "${String(find).replace(/"/g, "'")}"${near ? ` (it only appears inside longer text: ${near})` : ''}. Use the exact words shown on screen; if you don't know them, take a screenshot first.`);
          }
          await new Promise((r) => setTimeout(r, 400));
        }
      },
      async id(n) {
        if (!HANDS) throw new Error('read_window ids need the Engine app; give x, y from a screenshot instead.');
        live ??= await liveControls(spec);
        const c = live(n);
        if (c.offscreen) throw new Error(`"${c.label || c.role}" is further down the page. Use its text instead; that scrolls to it.`);
        return c;
      },
      // A box guessed from screenshot pixels, fitted to what's really drawn there. The guesses of one beat come
      // together (its marks are found at once), so they go to the helper in one call.
      refine(rect) {
        if (!HANDS || spec === 'screen' && !lastShot) return Promise.resolve(null);
        return new Promise((resolve) => {
          fitQueue ??= { list: [] };
          fitQueue.list.push({ rect, resolve });
          fitQueue.timer ??= setTimeout(async () => {
            const q = fitQueue; fitQueue = null;
            // The window the screenshot was of: its own pixels, even where another window covers it now.
            const res = await hands('refine', JSON.stringify(q.list.map((x) => x.rect)), ...(lastShot?.win != null ? [`window:${lastShot.win}`] : [])).catch(() => null);
            q.list.forEach((x, i) => { const b = res?.boxes?.[i]; x.resolve(Array.isArray(b) && b.length === 4 ? b : null); });
          }, 0);
        });
      },
      // The controls on screen now (once per segment), for loops drawn from screenshot pixels to snap to.
      async snap(rect) {
        if (!HANDS || spec === 'screen') return null;
        controls ??= hands('ui', spec, 'controls').then((r) => (r.controls ?? []).filter((c) => !c.offscreen && c.bounds).map((c) => c.bounds), () => []);
        return snapRect(rect, await controls);
      },
      // The open windows' boxes, front to back (once per segment), for frames drawn round a whole window.
      windows() {
        if (!HANDS) return Promise.resolve([]);
        wins ??= hands('windows').then((r) => (r.windows ?? []).map((w) => w.bounds).filter(Array.isArray), () => []);
        return wins;
      },
      // The screenshot is checked once per segment (not for every point of a traced outline).
      async pixel(x, y) {
        if (!shotOk) {
          const problem = shotProblem(lastShot, turn);
          if (problem) throw new Error(problem);
          if (lastShot.win != null) {
            const now = await hands('locate', `window:${lastShot.win}`).catch(() => null);
            if (!sameBounds(now?.window?.bounds, lastShot.bounds)) throw new Error('That window moved or closed since the screenshot. Take a new screenshot first.');
          }
          shotOk = true;
        }
        const [w, h] = lastShot.size ?? [];
        if (w && h && (x < -2 || y < -2 || x > w + 2 || y > h + 2)) throw new Error(`${Math.round(x)}, ${Math.round(y)} is outside the screenshot (${lastShot.scale === 'norm1000' ? 'its 0–1000 grid' : `${w}×${h} px`}).`);
        return toScreen(lastShot, x, y);
      },
    };
  }
  // Fills in what cards fetch (photos, favicons) and does the actions, all checked by safety.mjs first.
  async function prepare(beats, t, notes) {
    const marks = beats.flatMap((b) => b.marks);
    // Safety first, before any fetching or acting.
    for (const m of marks) {
      if (m.kind === 'button' || m.action || m.kind === 'open' || m.kind === 'copy' || m.kind === 'type' || m.kind === 'handoff') {
        // Anything with a button (a ticket too) is checked as a button.
        const v = checkDrawAction({ kind: m.action ? 'button' : m.kind, url: m.url, text: m.text, action: m.action }, { allowActions: allowActions() });
        if (v.level === BLOCK) throw new Error(`Blocked for safety: ${v.reason}`);
      }
    }
    // Pictures and favicons are fetched all at once (each is a network round trip).
    await Promise.all(marks.map(async (m) => {
      if (m.kind === 'photo') {
        try { Object.assign(m, await photos.get(m)); } catch (e) { m.missing = true; notes.push(`No photo for ${m.query ?? 'that link'} (${e.message}); drew its frame and caption only.`); }
      } else if (m.kind === 'sources' || m.sources?.length) {
        m.sources = await Promise.all(m.sources.map(async (x) => ({ ...x, icon: checkDrawAction({ kind: 'favicon', url: x.url }).level === BLOCK ? null : await faviconFor(x.url).catch(() => null) })));
      }
    }));
    for (const b of beats) for (const m of b.marks) {
      if (m.kind === 'copy') { if (!(await toClipboard(m.text))) notes.push("Couldn't copy to the clipboard."); }
      else if (m.kind === 'open') { await tools.find((x) => x.name === 'open').execute({ target: m.url }); }
      else if (m.kind === 'handoff') onHandoff(m.task || m.text || m.label || 'a task');
      else if (m.kind === 'type') {
        if (!HANDS) throw new Error('Typing into apps needs the Engine app.');
        const src = m.at.src, app = t === 'front' || t === 'screen' ? {} : { app: t };
        const steps = src.text != null ? [{ do: 'fill', field: src.text, text: m.text }]
          : src.id != null ? [{ do: 'click', id: m.at.live }, { do: 'type', text: m.text }]
            : [{ do: 'click_at', x: m.at.rect[0] + m.at.rect[2] / 2, y: m.at.rect[1] + m.at.rect[3] / 2, global: true }, { do: 'type', text: m.text }];
        await runAct({ steps, ...app });
        if (lastShot) lastShot.used = true;
      }
    }
  }
  // opts.fade: seconds after it finishes that the drawing goes by itself (the welcome tour).
  async function draw(args, ctx, opts = {}) {
    const problems = checkDraw(args);
    if (problems.length) throw new Error(problems.join('\n'));
    // Labels on a picture the model hasn't seen would be guesses: it looks first (see_photo), then draws.
    const unseen = photos.unseen(args.beats);
    if (unseen) throw new Error(unseen);
    const t = String(args.target || 'front'), spec = t === 'front' ? 'front' : t === 'screen' ? 'screen' : `app:${t}`;
    const id = ctx.toolCallId, edits = args.edit ?? [], notes = [], said = [];
    // speak() answers 'later' in a Live call: the lines aren't said as it draws but by her, after this result.
    let later = false;
    const voice = (line) => { const v = speak(line); if (v === 'later') later = true; return !!v; };
    // Clicks and hovers in other apps can't be seen here (Wayland): the beats play one after another instead.
    const beats = (args.beats ?? []).map((b) => (POINTER_OK || !b.wait ? b : { ...b, wait: undefined }));
    if (beats.some((b, i) => b !== (args.beats ?? [])[i])) notes.push("This desktop doesn't let Engine see clicks in other apps, so the beats played one after another instead of waiting for clicks.");
    for (const e of edits) if (e.do !== 'clear' && !parts.has(e.part)) throw new Error(`There's no ${e.part} on screen now${parts.ids.length ? ` (there is: ${parts.describe()})` : ' (nothing is drawn)'}. Draw it again instead.`);
    // A new drawing in a later request replaces the old one (cards too), unless it's editing what's there or keeps
    // the cards (the user asked to keep them up, #113).
    if (ink.turn !== turn && !edits.length && parts.ids.length) { if (args.keep) clearScreenInk(true); else clearAllInk(); }
    if (ink.turn !== turn) ink.fresh = new Set();
    ink.turn = turn;
    for (const e of edits) if (e.do === 'erase') { parts.remove(e.part); lists.drop(e.part); } else if (e.do === 'clear') { parts.clear(); lists.clear(); pinned.clear(); }
    // One segment per beat: each is sent as soon as its places are found, so the first marks draw while the rest
    // are still being looked up (each lookup is a helper round trip). after: it comes after a click or hover.
    const segs = beats.map((b, i) => ({ from: i, to: i + 1, after: i > 0 && !!beats[i - 1].wait }));
    if (!segs.length) segs.push({ from: 0, to: 0 });
    const drawn = [], shut = [];
    // Cut off (they spoke over it): the overlay stops too, or it keeps the caption up waiting for a click.
    const stopped = () => { if (ctx?.signal?.aborted) cancelInk(); return 'Stopped.'; };
    // Where there's room for cards: the screen minus the front window; and what's on it, so names avoid covering words.
    const hasCards = beats.some((b) => b.marks.some((m) => CARDS.includes(m.kind)));
    const win = hasCards && HANDS ? (await hands('locate', 'front').catch(() => null))?.window?.bounds ?? null : null;
    const busy = lastRead?.turn === turn ? lastRead.controls.filter((c) => !c.offscreen && c.bounds).slice(0, 300).map((c) => c.bounds) : [];
    ink.active++;
    // Lookups are shared until a click or hover (then the screen may have changed, and words are retried a moment).
    let look = null;
    try {
      for (const [k, sg] of segs.entries()) {
        if (ctx?.signal?.aborted) return stopped();
        let seg;
        try {
          if (!look || sg.after) look = lookups(spec, sg.after);
          seg = await resolveTargets(beats.slice(sg.from, sg.to), look);
          // Typing needs the original place (its words or id) to act on; resolveTargets keeps it.
          seg.forEach((b, j) => b.marks.forEach((m, n) => { if (m.at) m.at.src = beats[sg.from + j].marks[m.from ?? n]?.at; }));
          await prepare(seg, t, notes);
        } catch (e) {
          if (!k) throw e;
          notes.push(`Stopped before beat ${sg.from + 1}: ${e.message}`);
          break;
        }
        // Cancelled while this step's places were looked up: it never shows.
        if (ctx?.signal?.aborted) return stopped();
        const ids = parts.assign(seg);
        for (const p of ids) ink.fresh.add(p);
        drawn.push(...ids.map((p) => [p, parts.get(p)]));
        if (opts.fade) for (const p of ids) loose.add(p);
        // Only a few cards stay up at once (the overlay closes the oldest as each new one is drawn), so the oldest are
        // forgotten here too. Eight cards at once covered the screen, and the last one landed on top of the first.
        // A deep explanation shows one big card at a time.
        else for (const p of parts.trimCards(args.deep ? 1 : LIMITS.cardsShown, (q) => loose.has(q) || pinned.has(q))) { shut.push(p); buttons.delete(p); lists.drop(p); }
        for (const b of seg) for (const m of b.marks) if (m.action && m.part) buttons.set(m.part, m.action);
        for (const b of seg) for (const m of b.marks) if (m.kind === 'quiz' && m.part) quizzes.set(m.part, m);
        for (const b of seg) for (const m of b.marks) if (m.kind === 'list' && m.part) lists.set(m.part, m);
        const out = seg.map((b, j) => ({ ...b, n: sg.from + j + 1, caption: plain(b.say), voiced: voice(b.say) }));
        said.push(...out.map((b) => b.caption));
        ui({ kind: 'agent', e: { type: 'draw', id, seg: k, beats: out, edits: k ? [] : edits, last: k === segs.length - 1, win, busy: k ? [] : busy, ...(opts.fade ? { fade: opts.fade } : {}), ...(args.deep ? { deep: true } : {}) } });
        // The first beat must show; later ones queue behind it on the overlay without holding this up.
        if (!k) {
          const started = await inkWait(`${id}:start:0`, 15_000, ctx?.signal);
          if (started === 'stopped') return stopped();
          if (started === 'timeout') throw new Error("The drawing didn't show (the overlay isn't responding).");
        }
        const w = out.at(-1)?.wait;
        if (!w) continue;
        const n = out.at(-1).n, r = await inkWait(`${id}:wait:${n}`, w === 'click' ? 120_000 : 60_000, ctx?.signal);
        if (r === 'stopped') return stopped();
        notes.push(`Beat ${n}: ${r === 'timeout' ? `no ${w} within ${w === 'click' ? 2 : 1} minute${w === 'click' ? 's' : ''}, so I stopped there` : `${userName} ${r}`}.`);
        if (r === 'timeout') break;
        // They clicked: the screen has changed under the old screenshot.
        if (lastShot) lastShot.used = true;
        await new Promise((res) => setTimeout(res, 350));
      }
    } finally { ink.active--; }
    if (windowBound()) { [ink.win, ink.page] = await Promise.all([frontWin(), frontPage()]); ink.front = ink.win?.key ?? ''; watchStale(); if (ink.win) watchClicks(true); }
    const list = describeParts(drawn);
    if (shut.length) notes.push(args.deep ? `A deep explanation shows one card at a time, so each closed as the next came (${shut.join(', ')}); only the last is up now.` : `Only ${LIMITS.cardsShown} cards stay up at once, so the oldest closed as newer ones were drawn (${shut.join(', ')}).`);
    // The lines were already said (and captioned) as it drew. Said here, right before the reply is written, so the
    // reply doesn't say them again: models restated each step after a walkthrough even with the rule in the prompt.
    const spoken = said.filter(Boolean);
    const heard = !spoken.length ? '' : later ? `Say these lines out loud now, word for word and in this order, as your reply (the drawing plays as you say them): ${spoken.map((s) => `"${s}"`).join(' ')} Then add nothing, or one short sentence they haven't heard yet.`
      : `Already said out loud as it drew: ${spoken.map((s) => `"${s}"`).join(' ')} Don't repeat or rephrase any of that in your reply: add nothing, or one short sentence they haven't heard yet (a question, or what comes after).`;
    // A quiz is answered on screen: without this, models asked the user to report their score.
    if (beats.some((b) => b.marks.some((m) => m.kind === 'quiz'))) notes.push(`${userName} answers the quiz by clicking and sees right or wrong on the card; how they did reaches you with their next message, so don't ask for their answers or score.`);
    return [drawn.length ? `Drew ${list}.` : edits.length ? 'Edited the drawing.' : 'Done.', ...notes, edits.length || drawn.length ? `On screen now: ${parts.describe() || 'nothing'}.` : '', heard].filter(Boolean).join(' ');
  }
  // From the overlay: a segment started drawing, a wait ended, a card was closed, a button was clicked.
  const inkEvents = {
    started: (id, seg) => ink.waits.get(`${id}:start:${seg}`)?.('started'),
    waitDone: (id, beat, result) => ink.waits.get(`${id}:wait:${beat}`)?.(['clicked', 'hovered', 'skipped'].includes(result) ? result : 'skipped'),
    closed: (part) => { parts.remove(String(part)); buttons.delete(String(part)); lists.drop(String(part)); loose.delete(String(part)); pinned.delete(String(part)); },
    pinned: (part, on) => { if (!on) pinned.delete(String(part)); else if (parts.has(String(part))) pinned.add(String(part)); },
    button: (part) => buttons.get(String(part)) ?? null,
    // A quiz was answered on screen (the option clicked for each question): how it went, in words for the model.
    quizDone: (part, picks) => quizNote(quizzes.get(String(part)), picks),
    // A drawn list changed on its card (tick, add, edit): the items after it (null if nothing changed). The part's
    // description follows, so "On screen now" lists what's really there.
    list: (part) => lists.get(String(part)),
    listCard: (part, change) => {
      const items = lists.change(String(part), change), p = parts.get(String(part));
      if (items && p) p.desc = lists.desc(String(part));
      return items;
    },
    // What they changed on lists since the last message, once (null if nothing).
    listNote: () => lists.note(),
    // A request ended: if it drew nothing, the marks from before it are done with.
    endRequest: () => { if (ink.turn !== turn && parts.screenCount) clearScreenInk(); },
    // Stop. Cancelling a request that drew: all of its drawing goes, diagrams and cards too, and the overlay stops
    // playing it. Otherwise (only the voice was still going) the screen marks go and the cards stay.
    stop: (cancelled = false) => {
      for (const done of [...ink.waits.values()]) done('stopped');
      if (cancelled && ink.turn === turn && parts.ids.length) cancelInk(); else clearScreenInk(true);
    },
    // The user sent the whole drawing away (Esc): nothing is on screen any more.
    cleared: () => { for (const done of [...ink.waits.values()]) done('stopped'); forgetInk(); },
    // The app takes its own drawing away (the setup showcase, when its step is left): everything goes.
    clear: () => { for (const done of [...ink.waits.values()]) done('stopped'); clearAllInk(); },
    describe: () => parts.describe(),
    // The user clicked ({ x, y, role, app, acts } from the voice helper). In the drawing's window, or one of its app's
    // menu items: on something that does something, the drawing goes now; anywhere else in it, it goes if the page then
    // changes (a script-driven link). Not while a walkthrough waits for exactly that click.
    userClick: (c) => {
      if (!windowBound() || !ink.win) return watchClicks(false);
      if (ink.active || ink.waits.size) return;
      const [x, y, w, h] = ink.win.rect ?? [], inside = w > 0 && c.x >= x && c.x <= x + w && c.y >= y && c.y <= y + h;
      const menu = /^AXMenu(Bar)?Item$/.test(String(c.role)) && !!c.app && c.app === ink.win.app;
      if (!inside && !menu) return;
      if (c.acts) return screenChanged('click');
      for (const ms of [700, 1600]) ink.checks.push(setTimeout(() => pageCheck().catch(() => {}), ms));
    },
    copy: (text) => toClipboard(text),
    // A drawing the app makes itself (the welcome tour): the same checks and overlay as one from the model.
    show: (beats, id, opts) => draw({ beats }, { toolCallId: id }, opts),
  };

  const tools = [
    {
      name: 'take_screenshot',
      description: "Look at the user's screen. target: 'front' = just the window they're working in (best default when they say 'this' or 'here'), an app name like 'browser', 'Safari', 'Figma' or 'Notes' (works even if it's hidden behind other windows), 'window:<id>' from list_windows, or 'screen' for everything.",
      parameters: z.object({ target: z.string().optional() }), execute: screenshot,
    },
    // The hands helper's tools: on macOS always (they explain what's missing), elsewhere when the helper is there.
    ...(process.platform === 'darwin' || HANDS ? [
      {
        name: 'list_windows', description: 'List the open app windows (app, title, id), front to back.',
        parameters: z.object({}),
        execute: async () => {
          const res = await hands('windows');
          return res.windows.map((w) => `window:${w.id}  ${w.app}${w.title ? ` — ${w.title}` : ''}${w.frontApp ? '  (frontmost app)' : ''}`).join('\n') || 'No windows open.';
        },
      },
      {
        name: 'read_window',
        description: "List the buttons, links, fields, checkboxes and other controls in an app's front window (id, role, label, value), plus the text on screen and the text scrolled out of view above and below it, so you can read a whole page without scrolling or a screenshot. Needed before act_in_app steps that use ids. To mark or click something by its visible words you don't need this: use draw or click_text with text. target: 'front', an app name, or 'browser'.",
        parameters: z.object({ target: z.string().optional() }),
        execute: async ({ target = 'front' }, ctx) => readWindow(target, ctx),
      },
      {
        name: 'act_in_app',
        description: "Do things in another app for the user: click, fill in forms, pick from dropdowns and date pickers, scroll, press keys. Steps run in order; put a whole task in one call. {do:'click_text', text} clicks a link, button or tab by its visible words (no read_window needed). {do:'fill', field, text} fills one text field: field is its label or placeholder as shown (or id), it replaces the text and checks it took; use one fill per field, never click a label and type. {do:'choose', field, option} picks an option in a dropdown, select menu, type-to-search box or picker: it opens it, types or scrolls through the list (hundreds of options, even lists that only load rows as they scroll) and picks; field is its label or id. Never scroll a dropdown list yourself. To go to a web address, use the open tool (instant), not the address bar. To search a site that has a search page (YouTube, Google, Amazon, Wikipedia…), open its search URL (e.g. https://www.youtube.com/results?search_query=…) instead of typing into its search box, unless the user asks you to use the box: then fill it (fill replaces any old search) and press return. Many identical buttons or fields (a Reply under every post): add near, words from that item (author or first words of the post), to click_text or fill and it uses the one belonging to that item, scrolling to it. {do:'scroll', direction:'down'|'up'|'left'|'right', amount, text or id} scrolls the page, or the list or panel under that text or control; needed only for content that loads as you scroll: {do:'scroll', direction:'down', to_end:true} keeps going until the feed stops loading more, in one step; then read_window lists everything that loaded. Things already on the page don't need scrolling: click_text, fill and draw find them anywhere on it and scroll there themselves. {do:'click', id}; {do:'key', key} e.g. 'return', 'tab', 'escape'; {do:'type', text} only when the cursor is already in a text field; {do:'click_at', x, y} pixels in your latest screenshot: for icons, thumbnails, logos and anything without words, and in a browser whenever click_text misses (a step that found nothing leaves the screenshot usable, so click_at from it at once); {do:'click_on', what} clicks the thing described in what ('the like button under the video', 'the gear icon at the top right', 'the second thumbnail'), found on screen by Engine's own pointer model with no screenshot needed: only while GPU mode is on (the status says so), for icons and things without words, instead of take_screenshot then click_at; {do:'wait', seconds} only for something slow to load: a click, key, fill or scroll already waits until the page reacts, so don't add a wait after one just in case (a wait right after one ends as soon as the page has changed, and after a click by words or id, a fill, a choice or a scroll it runs 1.5 seconds at most). Another window that's already open: start the steps with {do:'switch', text} (words from its app name or title: 'Opera', 'Discord', 'YouTube'); it comes to the front and the rest of the steps run in it, and on its own it just switches. Use it instead of alt+tab, list_windows or open for a window that's open; after it use click_text, fill, choose, key or type, not ids or pixels from before the switch. Right-click (a context menu) or press and hold: add button:'right' and/or hold (seconds, up to 10) to click_text or click_at, e.g. {do:'click_at', x, y, button:'right'} then click_text the menu item; {do:'key', key, hold} holds a key down; several keys at once are one combo, e.g. {do:'key', key:'w+d', hold:2} or 'shift+w'. To keep keys held while other steps run, {do:'key_down', key:'w'} … {do:'key_up', key:'w'} (key_up with key 'all' lets go of everything; every held key is let go when the call ends anyway). Drag (sliders, moving a file or window, dragging to select text or a range, reordering): {do:'drag', x, y, to_x, to_y} presses at x,y, glides there and lets go, pixels in your latest screenshot; add button:'right' or hold (seconds before moving) if needed. End the steps with {do:'take_screenshot'} to see the window after them: the picture comes back with the result, so seeing, clicking and checking take one call. Clicks happen in the background where the app allows, without moving the user's own mouse. Dates: fill the date field with the date as the page shows dates (e.g. 10/30/2026); if a calendar opens instead, choose the month and year, then click_text the day (its label often reads like 'Choose Friday, October 30th, 2026'). After the steps the result lists the window's controls and text as they are now (after scrolls too), with fresh ids and field values, so check them there instead of calling read_window again. Every item on a long page ('reply to each post'): scroll with to_end if it loads more, one read_window, then one act_in_app call doing every item with near. Never survey a page by scrolling and screenshotting, and never stop at the first screenful." + (canFinish ? ` ${DONE_NOTE}` : '') + " Never submit payments, send messages or delete things unless the user clearly asked for exactly that; showing or pointing at a button is not a request to click it. Clicks on delete, pay, send or sign-out buttons always ask the user first, so when they asked you to click one, call act_in_app right away instead of asking in your reply; the app asks them. After a click that sends (Reply, Send, Post, Comment, Submit), take_screenshot to check it went through before saying so.",
        parameters: z.object({
          target: z.string().optional(),
          steps: z.array(z.object({
            // read_window isn't a step (the result already shows the window), but models put it in anyway; it's dropped
            // instead of failing the whole call. take_screenshot sends a picture of the window back after the steps.
            do: z.enum(['switch', 'click_text', 'fill', 'choose', 'scroll', 'set', 'focus', 'click', 'type', 'key', 'key_down', 'key_up', 'click_at', 'click_on', 'drag', 'wait', 'read_window', 'take_screenshot', 'screenshot']),
            what: z.string().optional(),
            id: z.number().int().optional(), field: z.string().optional(), text: z.string().optional(), option: z.string().optional(), near: z.string().optional(),
            key: z.string().optional(), direction: z.enum(['down', 'up', 'left', 'right']).optional(), amount: z.number().int().optional(), to_end: z.boolean().optional(),
            x: z.number().optional(), y: z.number().optional(), to_x: z.number().optional(), to_y: z.number().optional(), seconds: z.number().optional(),
            button: z.enum(['left', 'right']).optional(), hold: z.number().min(0).max(10).optional(),
          })).min(1).max(40),
          done: doneArg,
        }),
        executionMode: 'sequential',
        // quick (not in the schema, so never from a model: the instant commands and the operator set it): the helper
        // returns as soon as the steps have run, without re-reading the window after them (0.3 to 1 s a call), and
        // the result has no controls. The request doesn't end by it. unpinned (the same): act on whatever is in front
        // now, not the window read earlier in this turn (an instant command run beside a request is about the
        // user's screen, not that request's window).
        // pin (the same, set below): the window a switch step just brought forward, { id, app, note }.
        // spot (the same; "the other one"): { x, y, label } in screen points, where a click_at step with no x, y goes.
        execute: async function actInApp({ target = 'front', steps: given, done: last = false, quick = false, unpinned = false, pin = null, spot = null }, ctx) {
          const asked = String(target || 'front');
          const LOOKS = ['read_window', 'take_screenshot', 'screenshot'];
          // {do:'switch', text}: bring another open window forward first, then run the rest of the plan in it. The
          // model had no way to do that: "switch to Opera" took list_windows, alt+tab, a wait, list_windows and open.
          if (given[0]?.do === 'switch' && !pin) {
            const rest = given.slice(1), doing = rest.filter((s) => !LOOKS.includes(s.do));
            const words = [given[0].text, given[0].what, given[0].field, given[0].option].find((v) => typeof v === 'string' && v.trim())?.trim();
            if (!words) throw beforeRunning("Step 1: switch needs text: words from the window's app name or title (\"Opera\", \"Discord\", \"YouTube\").");
            if (rest.some((s) => s.do === 'switch')) throw beforeRunning('Only one switch in a plan, as its first step. Nothing ran.');
            // Ids and pixels come from a look at the window in front before the switch, not the one it brings forward.
            if (doing.some((s) => s.do === 'click_at' || s.do === 'drag' || s.id != null)) throw beforeRunning("After switch, the steps can't use ids or pixels from before it (they belong to the other window): use click_text, fill, choose, key or type, or switch on its own and look first. Nothing ran.");
            if (showOnly()) throw new Error(SHOW_ME_REFUSAL);
            if (!allowActions()) throw new Error(actionsOff);
            // A window on screen, one minimised to the taskbar, a browser tab behind another, or the one of them the
            // words sound like (switcher.mjs).
            const found = await findOpen(hands, words);
            const { w, list } = found;
            if (!w) throw beforeRunning(`Step 1: no open window or browser tab matches "${words}", so nothing ran. Open now: ${list.slice(0, 12).map((x) => `${x.app}${x.title ? ` — ${String(x.title).slice(0, 60)}` : ''}`).join(' | ') || 'no windows'}. An app that isn't open yet is started with the open tool.`);
            agentChangesScreen();
            // Windows: the helper waits until that very window is in front and fails if it didn't come (win.rs
            // raise_window). A Mac has no raise command: opening the app by name brings it forward.
            if (process.platform === 'win32') await bringForward(hands, found);
            else await tools.find((x) => x.name === 'open').execute({ target: w.app });
            lastRead = null; // "front" is this window now, not the one read before
            if (lastShot) lastShot.used = true;
            if (found.heard) handsLog('name_fixed', { where: 'switch', heard: words.slice(0, 60), as: found.heard });
            const note = forwardNote(found, words);
            if (!doing.length) {
              // Only a switch. With a look asked for, the picture; when more is to come, what the window shows.
              const look = rest.some((s) => ['take_screenshot', 'screenshot'].includes(s.do));
              if (look) return shotAfter(note, `window:${w.id}`, ctx);
              if (last && canFinish) return endWith(note, true);
              const shows = quick ? null : await readWindow(process.platform === 'win32' ? `window:${w.id}` : 'front').catch(() => null);
              return shows ? `${note}\nNow showing: ${shows}` : note;
            }
            try { return await actInApp({ target, steps: rest, done: last, quick, unpinned, pin: { id: w.id, app: w.app, note } }, ctx); }
            catch (err) {
              // The switch did happen: say so, and the steps the helper counts are the ones after it.
              if (err instanceof Error && !err.message.startsWith(note)) { err.message = `${note} Then, counting the steps after the switch: ${err.message}`; delete err.ranNothing; }
              throw err;
            }
          }
          // See, click, check in one round trip: a take_screenshot step (models end plans with one to see the result)
          // is a look at the window once the steps have run, sent back with the result.
          const look = given.some((s) => ['take_screenshot', 'screenshot'].includes(s.do));
          // done (DeskDive's finish_on_success): these steps finish the request, so the request ends once they work,
          // with no model call after them. A plan that asks to look afterwards isn't finished: the model checks first.
          const ending = !!last && canFinish && !look;
          const steps = capWaits(dropTrailingWaits(given.filter((s) => !LOOKS.includes(s.do)), ending));
          // Only reading steps (models sometimes send read_window here): read the window instead of failing the call.
          if (!steps.length) return readWindow(asked);
          if (steps.some((s) => s.do === 'switch')) throw beforeRunning('switch can only be the first step of a plan. Nothing ran.');
          if (showOnly()) throw new Error(SHOW_ME_REFUSAL);
          if (!allowActions()) throw new Error(actionsOff);
          if (steps.some((s) => CHANGING.has(s.do))) agentChangesScreen();
          // "Type a web address into the browser's bar and press Return" is just opening a link: do that directly
          // (instant, and nothing can land in the wrong field) instead of clicking the bar and typing.
          const url = pin ? null : typedAddress(asked, steps);
          if (url) {
            const r = await tools.find((x) => x.name === 'open').execute({ target: url, app: /^(front|browser)$/i.test(asked) ? undefined : asked });
            return endWith(`${r} (went straight to the address instead of typing it)`, ending);
          }
          // A single exact voice click can use the live id check as its request's
          // read. No model argument can supply the private preview.
          const preview = ctx?.clickPreview;
          let checked;
          if (preview) {
            if (pin || unpinned || asked !== 'front' || steps.length !== 1 || steps[0].do !== 'click' || !steps[0].id) throw beforeRunning(STALE_ID);
            checked = await checkSpokenClick(preview, steps[0].id, ctx.signal);
            lastRead = { win: checked.window.id, app: checked.window.app, controls: checked.controls, turn };
          }
          // Stay on the exact window read for this request: an app can have several, and keystrokes must land in this one.
          const sameApp = !pin && unpinned !== true && lastRead?.turn === turn && (asked === 'front' || (lastRead.app ?? '').toLowerCase().includes(asked.toLowerCase()) || (asked.toLowerCase() === 'browser'));
          // A switch step's window comes first; on a Mac it's the front window by now (there are no window ids there).
          const t = pin ? (process.platform === 'win32' ? `window:${pin.id}` : 'front') : sameApp ? `window:${lastRead.win}` : asked;
          // Ids up to the first click come from read_window; after a click the helper re-reads the page itself.
          const firstClick = steps.findIndex((s) => s.do === 'click' || s.do === 'click_text');
          const upTo = firstClick < 0 ? steps.length : firstClick + 1;
          const spec = t === 'front' || t.startsWith('window:') ? t : `app:${t}`;
          const live = steps.slice(0, upTo).some((s) => s.id != null) ? await liveControls(spec, checked) : null;
          // Pixels from a screenshot that's out of date: looked at again here rather than refused (relookStale).
          if (steps.some((s) => (s.do === 'click_at' && s.x != null && s.y != null) || s.do === 'drag')) {
            const changed = await relookStale();
            if (changed) return changed;
          }
          const mapped = [];
          for (const [i, s] of steps.entries()) {
            if (s.do === 'click_at' && s.x != null && s.y != null) { const [x, y] = toScreen(await checkedShot(), s.x, s.y); mapped.push({ ...s, x, y, global: true }); }
            else if (s.do === 'click_at' && spot && Number.isFinite(spot.x) && Number.isFinite(spot.y)) mapped.push({ do: 'click_at', x: spot.x, y: spot.y, global: true, label: String(spot.label ?? '') });
            else if (s.do === 'drag') {
              if ([s.x, s.y, s.to_x, s.to_y].some((v) => v == null)) throw beforeRunning(`Step ${i + 1}: drag needs x, y (where to press) and to_x, to_y (where to let go), pixels in your latest screenshot.`);
              const shot = await checkedShot();
              const [x, y] = toScreen(shot, s.x, s.y);
              const [to_x, to_y] = toScreen(shot, s.to_x, s.to_y);
              mapped.push({ ...s, x, y, to_x, to_y, global: true });
            }
            else if (s.do === 'click_on') {
              // Fast models sometimes put the description under text or label instead of what: use it rather than fail.
              const what = [s.what, s.text, s.label, s.option, s.field].find((v) => typeof v === 'string' && v.trim())?.trim();
              if (!what) throw beforeRunning(`Step ${i + 1}: click_on needs what (the thing to click, described).`);
              // Found by the on-device model in a picture taken now; the label is what it was asked for, so risky
              // clicks ("the Delete button") still get the countdown or Allow.
              const [x, y] = await gpuPoint(what, spec, ctx);
              const { what: _w, text: _t, ...rest } = s;
              mapped.push({ ...rest, do: 'click_at', x, y, global: true, label: what });
            }
            else if (live && i < upTo && s.id != null) { const c = live(s.id); mapped.push({ ...s, id: c.id, label: c.label }); }
            else mapped.push(s);
          }
          // Delete, pay, send, sign out: ask first, whatever the request was. The helper refuses these clicks without it.
          if (allowedClicks.turn !== turn) allowedClicks = { turn, keys: new Set() };
          const appName = pin ? pin.app : sameApp && lastRead.app ? lastRead.app : asked;
          const inThisPlan = new Set(); // one plan acts in one window, so its own steps share an Allow even when the app isn't known yet
          for (const s of mapped) {
            const label = s.do === 'click_text' ? s.text : s.do === 'click' || s.do === 'click_at' ? s.label : s.do === 'choose' ? s.option : null;
            if (label && isRiskyClick(label)) {
              const kind = riskyKind(label);
              // "front" or "browser" could be a different app by the next call, so those aren't remembered past this plan.
              const key = !rememberAllow || /^(front|browser)$/i.test(appName) ? null : `${appName.toLowerCase()}|${kind}`;
              if (!inThisPlan.has(kind) && !(key && allowedClicks.keys.has(key))) {
                const where = appName === 'front' ? '' : ` in ${appName}`;
                const covers = key ? ` Allow covers every "${kind}" click there for the rest of this request.` : '';
                if (!(await confirmClick(label, `Click "${label}"${where}? It could delete, pay, send or sign out.${covers}`, ctx))) {
                  throw new Error(`${userName} ${noWord()}, so I didn't click "${label}" (nothing after it ran either).`);
                }
                inThisPlan.add(kind);
                if (key) allowedClicks.keys.add(key);
              }
              s.confirmed = true;
            }
            delete s.label;
          }
          // An Allow prompt or countdown can outlive the screen it was for.
          if (preview) {
            if (mapped[0].confirmed) checked = await checkSpokenClick(preview, mapped[0].id, ctx.signal);
            mapped[0].stamp = checked.stamp;
          }
          // done: the helper skips re-reading the window afterwards (nobody reads it).
          const plan = { steps: mapped, ...(ending || quick === true ? { done: true } : {}), ...(t === 'front' ? {} : t.startsWith('window:') ? { window: +t.slice(7) } : { app: t }) };
          // Only the internal instant route can request the receipt. Never relax the safety checks above.
          if (ctx?.onDelivery) plan.verify_input = true;
          const act = () => { ctx?.signal?.throwIfAborted(); return runAct(plan, ctx); };
          let res, ran = false;
          try {
            try { res = await act(); }
            catch (err) {
              if (preview || err?.partial || err?.done?.length || err?.uncertain || err?.delivery || err?.cancelled || ctx?.onDelivery) throw err; // steps of it already ran: running it again would repeat them
              // The app isn't open yet: open it (the same check as the open tool) and go on, instead of a round trip.
              if (plan.app && /No matching window/.test(String(err?.message ?? err)) && await launchApp(plan.app, hands)) { res = await act(); return finish(res); }
              // The window read earlier closed (a date picker or popup): use the app's front window instead.
              if (!plan.window || !/No matching window/.test(String(err?.message ?? err))) throw err;
              delete plan.window;
              if (asked !== 'front' && lastRead?.app) plan.app = lastRead.app;
              res = await act();
            }
          } catch (err) {
            // A plan that stopped before doing anything ("no visible text") left the screen as it was: the screenshot
            // still holds, so a click_at from it can follow straight away.
            const msg = String(err?.message ?? err);
            ran = !!err?.partial || !/^Step 1: no (visible text|control|text field)\b/.test(msg);
            throw err;
          } finally {
            if (lastShot && (res || ran) && mapped.some((s) => s.do !== 'wait')) lastShot.used = true;
          }
          return finish(res);
          async function seen(text) {
            if (!look) return text;
            return shotAfter(text, res?.window?.id != null ? `window:${res.window.id}` : pin && process.platform === 'win32' ? `window:${pin.id}` : asked, ctx);
          }
          // Ends the request here only when everything took: typing that couldn't be read back gets the model's look.
          async function finish(res) {
            if (preview && (res.done.length !== 1 || res.window.id !== checked.window.id)) throw new Error('Unconfirmed preview click.');
            ctx?.onDelivery?.(res.delivery);
            const text = await seen(done(res));
            return typeof text === 'string' && !/\nNot confirmed:/.test(text) ? endWith(text, ending) : text;
          }
          function done(res) { const text = did(res); return pin ? `${pin.note} ${text}` : text; }
          function did(res) {
            // Typing the helper couldn't read back (a field with no value to check, hands/main.swift TYPED_UNCONFIRMED):
            // it may not have landed, so the model looks before saying anything was sent.
            const note = (res.done ?? []).some((d) => /couldn't confirm the field took it/.test(d))
              ? '\nNot confirmed: the typed text couldn\'t be read back, so it may not be there. take_screenshot and check the text is in the field (or posted, with the box cleared) before telling the user it was done, sent or replied; if it isn\'t, say so.' : '';
            if (!res.controls) return `In ${res.window.app}: ${res.done.join(', ')}.${note}`;
            lastRead = { win: res.window.id, app: res.window.app, controls: res.controls, turn };
            return `In ${res.window.app}: ${res.done.join(', ')}.${note}\nNow showing: ${res.window.title || res.window.app}\n${controlList(res.controls, res.texts)}`;
          }
        },
      },
    ] : []),
    {
      name: 'draw',
      description: `Draw on the user's screen while you talk. Engine turns into its cursor and draws with its tip, each beat's marks paced to its spoken line (also shown as a caption). One call holds a whole explanation or walkthrough.
beats: [{say, marks, wait?}]. say: one short line, under 20 words, spoken and captioned while that beat's marks draw, so your reply after draw never repeats or rephrases it (no restating the steps). Keep 1 to 4 marks per beat, in the order you mention them.
Places (at, to, tie), best first: {text: the exact words shown on screen} (exact bounds, scrolls to it; target 'screen' searches every app; also words inside paragraphs, text in images or canvases, and a single character, which matches case); add every: true to mark every place that text appears (each letter s, each mention of a word), one mark per place, and within: {x, y, w, h} (screenshot pixels, x, y the centre) to keep to one part of the screen (every s in one sentence); {id} from read_window, for controls without words; {x, y, w, h} pixels in your latest screenshot, for icons, shapes and areas without words: x, y is the thing's centre, and w, h its whole width and height; the box is then fitted to what's really drawn there, so a close guess is enough.
Which mark: one control they should click: target (with wait 'click' in a walkthrough); one thing to notice: ring (follows its shape; r sets the corner radius); a small spot or icon: point; a region or panel: frame; key words: underline (outdated ones: strike); right or wrong: check, cross; order of steps: num; a name beside something: label (text) or label on any mark; how two things relate: connect (at → to; flow: true runs moving dots along it, for something that travels or keeps happening); an odd-shaped group: trace (points); scroll here: scroll (dir); one thing above all else: spotlight (sparingly); something to hover: hover with wait 'hover'; big words: write (text, size).
Walkthroughs ("how do I…"): one beat per step, each a target on that step's control with label and wait 'click'; the next step is found after they click, on the screen as it is then.
Explanations that a picture makes clearer go on cards beside the window (tie connects a card to what it explains; every card can take a title, and card_size: small for an aside, large for something to read closely (a dense table, a detailed graph or diagram), full to fill the screen for something to study; normal by default. They can still resize it or make it full screen themselves): card (heading, text, items, sources), note (text, tone), list (title, items): a checklist; the user can tick items off, add items and edit them on the card, and what they changed reaches you with their next message (to-dos they want kept and reminded of go in remember_commitment instead), mindmap (title: the topic; branches [{text, items: up to 6 short points, tone}], 2 to 8) for a topic and its parts at a glance (the user clicks a branch to open its points), clip (title, text), sources ([{name, url}]), legend (keys [{tone, text}]).
photo (query: a thing with a Wikipedia page, or url; text = caption). To name its parts add labels [{text, x, y}], x and y as fractions of the picture from its top left (0 to 1): only after see_photo has shown you that same picture, never from memory.
Numbers: bars (bars [{label, value, tone}], unit) compares amounts; graph (x_range, y_range, plots [{points, tone, label}], dots [{x, y, label}]) is for curves and change over time; timeline (events [{when, text}]) for dates. table (columns [headings], rows [[one cell per column]], up to ${LIMITS.columns} by ${LIMITS.rows}) compares things side by side: the first column names each row, cells stay short, and a cell of exactly "yes" or "no" is drawn as a tick or a cross.
flow (nodes [{id, text, shape: box|round|diamond, tone}], links [{from, to, label, flow}] by node id, dir: down|right) for a process, cause and effect or a decision: round for a start or an end, diamond for a question, flow: true runs moving dots along a link (what travels: data, blood, current), animate: true on the flow runs them along every link. Up to ${LIMITS.nodes} nodes, a few words each; it lays itself out.
geometry (vertices [{id, x, y}] in your own units with y up, lines [{from, to, label, dash}], angles [{at, from, to, label}] with at the corner, circles [{at, r, label}]) for triangles, circles and angles.
quiz (questions [{text, options: 2 to 4, answer: the right option word for word, explain}], up to ${LIMITS.questions}) for "test me": they answer by clicking and see right or wrong at once, and their score comes to you with their next message, so say a line and stop: never ask the questions in words too, or ask them for their answers or score.
Deep explanations: when they want to really understand something ("explain gene transcription in depth", "teach me how a jet engine works", "walk me through photosynthesis"), or the answer is a process with several stages, set deep: true. Each card then opens big in the middle of the screen and replaces the one before, so plan 4 to 10 beats with one card each that build on each other: the big picture first, then one stage or idea per card (flow, graph, timeline, table, geometry, photo with labels), then a short summary card. Each say line tells that part of the story; the cards show it. Not for quick answers.
Actions: type (text into the field at; needs actions allowed), copy (text to the clipboard), open (url), handoff (task), button (text + action {do: ask|open|copy, value}: a likely next step they can click), emote (name: hype, wave, upset, remind, motivate), sfx (name). tone: accent, teal, amber, coral, lilac, sky, lime, red, white.
A drawing stays until the user clears it or the window changes; your next drawing replaces it, unless you set keep: true, which keeps the cards already up (marks on the screen still go): use it whenever they ask to keep what's there, or the new drawing adds to it. At most ${LIMITS.cardsShown} cards show at once (one more closes the oldest), so make a point with the fewest cards. Every drawn piece gets an id (p1, p2 …) in the result. To change what's drawn ("make that red", "move it left", "never mind"): edit [{do: recolor|move|erase|clear, part, tone, dx, dy}] with no beats. Up to 12 beats, 40 marks each.${POINTER_OK ? '' : " On this desktop (Wayland) clicks and hovers in other apps can't be seen: never use wait; beats play one after another, so say each step's line in an order that reads well without pausing."}`,
      parameters: DrawArgs, executionMode: 'sequential', timeoutMs: 30 * 60_000,
      execute: draw,
    },
    {
      name: 'see_photo',
      description: "Look at a picture before naming its parts. Give the same query (a thing with a Wikipedia page) or url you will give draw's photo mark: you get that picture back, so you can see where each part is. Needed once before a photo with labels; a photo without labels doesn't need it.",
      parameters: z.object({ query: z.string().max(100).optional(), url: z.string().max(2000).optional() }),
      execute: async ({ query, url }) => {
        const p = await photos.see({ query, url });
        return { content: [
          { type: 'text', text: `This is the picture a photo mark with ${url ? 'this url' : `query "${query}"`} shows${p.title ? ` (${p.title})` : ''}. To name its parts, draw that photo with labels [{text, x, y}]: x and y are fractions of this picture, x from 0 at its left edge to 1 at its right, y from 0 at its top to 1 at its bottom. Put each point on the middle of the part it names, and only name parts you can see here.` },
          { type: 'image', mediaType: p.mediaType, data: p.data },
        ] };
      },
    },
    {
      name: 'read_file', description: 'Read a text file. Paths may start with ~. Files with passwords or keys (.ssh, .env, auth.json, keychains) are off limits.',
      parameters: z.object({ path: z.string() }),
      execute: async ({ path: p }) => clip(await fs.readFile(allowed(checkRead(at(p), HOME)), 'utf8'), 60_000),
    },
    {
      name: 'list_files', description: 'List the files and folders in a directory.',
      parameters: z.object({ dir: z.string() }),
      execute: async ({ dir }) => {
        const ents = await fs.readdir(allowed(checkRead(at(dir), HOME)), { withFileTypes: true });
        return ents.slice(0, 300).map((e) => (e.isDirectory() ? e.name + '/' : e.name)).join('\n') + (ents.length > 300 ? `\n…and ${ents.length - 300} more` : '');
      },
    },
    {
      name: 'search_files', description: `Search file contents under a specific folder for a text pattern (regex). Not your whole home folder: that trips macOS privacy prompts. To find files by name anywhere, use run_command with ${process.platform === 'darwin' ? 'mdfind' : LINUX ? 'find or locate' : 'dir /s'}.`,
      parameters: z.object({ pattern: z.string(), dir: z.string() }),
      execute: async ({ pattern, dir }) => {
        const d = allowed(checkRead(at(dir), HOME, { recursive: true }));
        // -e and -- keep a pattern like "--pre=cmd" from being read as an option (rg --pre runs programs).
        let r = await run('rg', ['-n', '--max-count', '5', '--max-columns', '200', '-e', pattern, '--', d]);
        if (r.err?.code === 'ENOENT') r = await run('grep', ['-rnI', '-m', '5', '-E', '-e', pattern, '--', d]);
        return clip(r.stdout || 'No matches.', 12_000);
      },
    },
    {
      name: 'write_file', description: 'Create or overwrite a text file with the given content (missing folders are made). Use this, not run_command, to create or change files: a new file needs no yes from the user; overwriting asks them. Several new files: one write_file call each, all in the same turn (a shell loop that makes files has to ask).',
      parameters: z.object({ path: z.string(), content: z.string() }), executionMode: 'sequential',
      execute: async ({ path: p, content }, ctx) => {
        if (!allowActions()) throw new Error(actionsOff);
        p = at(p);
        const exists = await fs.stat(expand(p)).then(() => true, () => false);
        const v = checkWrite(p, HOME, { exists, own, readOnly: readOnly() });
        const f = allowed(v);
        if (v.level === ASK && !(await confirm(v.reason, ctx))) throw new Error(`${userName} said no, so I didn't write ${p}.`);
        await fs.mkdir(path.dirname(f), { recursive: true });
        // The version being replaced is kept first (filebackup.mjs), so "undo that file change" can put it back.
        const kept = exists && keepFile ? await keepFile(f).catch(() => null) : null;
        await fs.writeFile(f, content);
        return `Wrote ${content.length} characters to ${f}.${kept ? ' The version before is kept: if they want it back, they can say "undo that file change".' : ''}`;
      },
    },
    {
      name: 'run_command', description: `Run a shell command in ${where} (in the user's second brain instead, when one is set) and return its output. Use it for what the other tools can't do (counting, sorting, wc, mdfind, git, moving or copying); to open a file, folder, app or link use the open tool, which needs no yes. Prefer write_file for creating or editing files (several files: one write_file call each, in the same turn); never edit with sed -i or tee, and never make files in a shell loop (for/while), which always needs a yes. A > redirect into a new file is fine; overwriting an existing file, and commands that change things, make the user confirm first, which is slow.`,
      parameters: z.object({ command: z.string() }), executionMode: 'sequential', timeoutMs: 190_000, // up to 2 min to answer, then the 60 s run
      execute: async ({ command }, ctx) => {
        if (!allowActions()) throw new Error(actionsOff);
        const cwd = fileDir() || workdir;
        const v = classifyCommand(command, HOME, { exists: existsSync, cwd, own, readOnly: readOnly() });
        if (v.level === BLOCK) throw new Error(`Blocked for safety: ${v.reason} Don't try to get around this; tell ${userName} what you wanted to do instead.`);
        if (v.level === ASK && !(await confirm(`Run \`${command.length > 70 ? command.slice(0, 67) + '…' : command}\`?${v.reason ? ' ' + v.reason : ''}`, ctx))) {
          throw new Error(`${userName} said no, so the command didn't run.`);
        }
        const [sh, shArgs, shOpts] = shellFor(command);
        const r = await run(sh, shArgs, { ...shOpts, cwd, env: { ...process.env, ...GIT_SAFE } });
        const out = clip((r.stdout + (r.stderr ? `\n[stderr]\n${r.stderr}` : '')).trim() || '(no output)', 12_000);
        if (r.err && r.err.code !== 0) throw new Error(`Exit ${r.err.code ?? r.err.signal}\n${out}`);
        return out;
      },
    },
    // GG Coder's own web tools: search with a side search or keyless engines, pages as Markdown with offset to read on.
    createWebSearchTool(undefined, async (req) => {
      const side = sideSearchFor(await Promise.resolve().then(sideSearch).catch(() => null));
      return side ? side(req) : null;
    }),
    createWebFetchTool(undefined, { guardUrl: guardFetch }),
    {
      name: 'open', description: 'Open a website, a file or folder, or an app by name (e.g. "Safari", "https://skool.com", "~/Documents"). Links open in the default browser; set app to open one in a particular browser or app (e.g. app "Safari" when the user says "in Safari").' + (canFinish ? ` ${DONE_NOTE}` : ''),
      parameters: z.object({ target: z.string(), app: z.string().optional(), done: doneArg }),
      // heard (internal, never in the schema): the name as it was said, when this call is the retry under the
      // installed name it sounds like.
      execute: async function openIt({ target, app, done: last = false, heard = null }, ctx) {
        let t = String(target).trim(), site = null;
        // A bare web address ("example.com", "www.bbc.co.uk/news") is a link, not an app name: it used to fail as
        // "Unable to find application named example.com" and cost a retry. App bundles ("Notes.app") stay apps.
        if (/^(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?(?:[/?#]\S*)?$/i.test(t) && !/\.app$/i.test(t)) t = `https://${t}`;
        // A site said by name ("YouTube", "Gmail") is its web address, not an app that isn't installed.
        // Claude and ChatGPT on Windows: their desktop app if it's installed, the site if not (below).
        else if (siteFor(t)) { site = siteFor(t); if (!(process.platform === 'win32' && appFirst(t))) t = site; }
        const isFile = /^[~/.]/.test(t) && await fs.stat(expand(t)).then((s) => s.isFile() && (s.mode & 0o111) !== 0, () => false);
        allowed(checkOpen(t, HOME, { executable: isFile }));
        agentChangesScreen();
        lastRead = null; // an app or page comes to the front: act_in_app's "front" isn't the window read before any more
        // mailto: has no //, but it's a link too (it used to be taken for an app name and fail).
        const isUrl = /^[a-z][a-z0-9+.-]*:\/\//i.test(t) || /^mailto:/i.test(t), isPath = /^[~/.]/.test(t) || /^[a-z]:\\/i.test(t);
        let r;
        const inApp = app && ['darwin', 'win32'].includes(process.platform) && (isUrl || isPath) ? ['-a', String(app)] : [];
        if (process.platform === 'darwin') r = await run('open', isUrl || isPath ? [...inApp, isPath ? expand(t) : t] : ['-a', t]);
        else if (process.platform === 'win32') {
          r = await winOpen(isPath ? expand(t) : t, app && (isUrl || isPath) ? String(app) : '', ctx?.signal);
          if (r.err && site && t !== site) { t = site; r = await winOpen(t, '', ctx?.signal); }
        }
        // Linux: links and files go to xdg-open; a plain name is an app, found by its .desktop file.
        else if (isUrl || isPath) r = await launch('xdg-open', [isPath ? expand(t) : t]);
        else r = await openLinuxApp(t);
        // Not installed: say so plainly, so the model doesn't go hunting for it with scripts (which need a yes each).
        if (r.err && /Unable to find application/i.test(r.stderr)) {
          // The name of a window that's open, not of an app ("the Roblox Studio window", a page's title): bring that
          // window forward instead of failing. Three calls failed this way in one day, each costing a round trip.
          // Every word must be in the window's app name or title, so a wrong guess never raises something else.
          // The same for a window that's minimised, a browser tab, or a name heard wrong ("Discard" with Discord
          // open): switcher.mjs.
          if (process.platform === 'win32' && HANDS && !isUrl && !isPath && !inApp.length && !heard) {
            const found = await findOpen(hands, t, { all: true }).catch(() => null);
            const raised = found?.w ? await bringForward(hands, found).then(() => true, () => false) : false;
            if (raised) {
              if (lastShot) lastShot.used = true;
              if (found.heard) handsLog('name_fixed', { where: 'open_window', heard: t.slice(0, 60), as: found.heard });
              return endWith(`There's no app called "${t}", but ${found.heard ? `${found.heard} was open` : `a ${found.tab ? 'browser tab' : 'window'} by that name was open`}: ${forwardNote(found).replace(/^B/, 'b')}`, !!last && canFinish);
            }
            // Not open either. A name heard wrong ("Discard", "Spotifi", "roadblocks"): the one installed app (or
            // well-known one) it sounds like is opened instead, and the result says so. No such name, or that one
            // won't open either: the plain "no app called" below, about the name as it was said.
            const real = await soundAlikeApp(t);
            if (real) {
              const done = await openIt({ target: real, done: last, heard: t }, ctx).catch(e => { if (e?.uncertain || ctx?.signal?.aborted) throw e; return null; });
              if (done != null) { handsLog('name_fixed', { where: 'open', heard: t.slice(0, 60), as: real }); return done; }
            }
          }
          throw new Error(`There's no app called "${inApp.length ? app : t}" on ${THIS_COMPUTER} (not installed, or it has another name).${process.platform === 'darwin' || HANDS ? " For a window that's already open, use act_in_app with {do:'switch', text} instead." : ''} Don't look for it another way; tell ${userName} and carry on with the rest.`);
        }
        if (r.err) throw new Error(r.stderr.trim() || `Couldn't open ${t}.`);
        if (lastShot) lastShot.used = true;
        return endWith(`Opened ${t}${inApp.length ? ` in ${app}` : ''}.${heard ? ` (Heard "${String(heard).slice(0, 60)}"; took it as ${target}.)` : ''}`, !!last && canFinish);
      },
    },
    {
      name: 'remember_commitment',
      description: `Save something ${userName} has committed to doing, or anything they ask to be reminded about, so you can remind them at the right moment. Use it whenever they say they will do something or say "remind me". kind: 'reminder' for a plain "remind me to X at/in …" (it clears itself once the nudge is given), 'commitment' (default) for something they say they'll do or finish ("I'll finish the slides by Friday"), which stays open until they say it's done. due: a relative time like "in 90s", "in 5m", "in 1h30m" or "in 2 days" (best for short timers), or a local time YYYY-MM-DDTHH:mm:ss, YYYY-MM-DDTHH:mm, or YYYY-MM-DD if only the day is known; omit if there's no time at all. Resolve words like "Thursday", "at 2" or "tonight" from the timestamp on their message. repeat: only when they ask for it again and again ("every morning", "every weekday at 9", "every 2 hours", "on Mondays and Thursdays"): one of daily, weekdays, weekends, weekly, monthly, yearly, "every N minutes|hours|days|weeks|months" (at least 5 minutes), or days like "mon,wed,fri". It needs due, set to the first time (e.g. tomorrow 09:00 for "every morning at 9"). A repeating 'reminder' moves to its next time each time it fires; a repeating 'commitment' (a habit they want held to, like the gym) moves on when they mark it done. One saved item covers the whole series: never save one per day.`,
      parameters: z.object({ text: z.string().min(2).max(200), due: z.string().optional(), kind: z.enum(['reminder', 'commitment']).optional(), repeat: z.string().max(60).optional() }),
      execute: async ({ text, due, kind, repeat }) => {
        const ms = parseDue(due);
        if (ms === undefined) throw new Error(`Couldn't read the time "${due}". Use YYYY-MM-DDTHH:mm or YYYY-MM-DD.`);
        const r = repeat === undefined ? null : parseRepeat(repeat);
        if (r === undefined) throw new Error(`Couldn't read the repeat "${repeat}". Use daily, weekdays, weekly, monthly, "every 2 hours" (5 minutes or more) or days like "mon,wed,fri".`);
        if (r && !ms) throw new Error('A repeating reminder needs due: the first time it should go off.');
        // A plain reminder with no time has nothing to fire, so it's kept like a commitment.
        const c = await addCommitment(text, ms, ms ? kind : 'commitment', r?.spec);
        onCommitments(c);
        return `Saved as ${c.id}${c.due ? `, due ${fmtWhen(c.due)}` : ''}${c.repeat ? `, repeating ${repeatLabel(c.repeat)}` : ''}. I'll remind them${c.due ? ' when it is due' : ''}.`;
      },
    },
    {
      name: 'update_commitment',
      description: 'Mark a saved commitment done or dropped, or change its due time (same format as remember_commitment; use "none" to clear it) or its repeat (same format; "none" stops it repeating). Done on a repeating one ticks off this time and moves it to the next; dropped ends the whole series, so only drop one when they want it gone for good.',
      parameters: z.object({ id: z.string(), status: z.enum(['open', 'done', 'dropped']).optional(), due: z.string().optional(), repeat: z.string().max(60).optional() }),
      execute: async ({ id, status, due, repeat }) => {
        const ms = due === undefined ? undefined : due === 'none' ? null : parseDue(due);
        if (ms === undefined && due !== undefined) throw new Error(`Couldn't read the time "${due}".`);
        const r = repeat === undefined ? undefined : parseRepeat(repeat);
        if (r === undefined && repeat !== undefined) throw new Error(`Couldn't read the repeat "${repeat}".`);
        const c = await updateCommitment(id, { status, dueMs: ms, repeat: repeat === undefined ? undefined : r?.spec ?? null });
        if (!c) throw new Error(`No commitment with id ${id}. Call list_commitments to see the ids.`);
        onCommitments(c);
        if (c.advanced) return `Ticked off this time. ${c.id} repeats ${repeatLabel(c.repeat)}; next due ${fmtWhen(c.due)}.`;
        return `${c.id} is now ${c.status}${c.due ? `, due ${fmtWhen(c.due)}` : ''}${c.repeat ? `, repeating ${repeatLabel(c.repeat)}` : ''}.`;
      },
    },
    {
      name: 'forget_fact', description: 'Delete a saved fact that is wrong or that the user asks you to forget. Ids are in the memory section of the <live-state> block.',
      parameters: z.object({ id: z.string() }),
      execute: async ({ id }) => { const f = await forgetFact(id); if (!f) throw new Error(`No fact with id ${id}.`); return `Forgot: ${f.text}`; },
    },
    {
      // The step trail on screen. Free to call: always alongside other tool calls, never in a turn of its own.
      name: 'plan_steps',
      description: 'Shows the user a checklist of the parts of a request with 3 or more separate parts (do x, then y, then z). First call: steps, a few words each, in order, in the same turn as your first action. After that, in the same turn as the tool calls that do a part, call it with now: [that part\'s number(s), from 1]; it ticks off by itself when those calls succeed. A part you skip or can\'t do: skipped: [{step, why}], why in a few plain words, in the same turn as your next tool call. Never call it in a turn on its own, and never for one- or two-part requests.',
      parameters: z.object({
        steps: z.array(z.string()).min(2).max(8).optional(),
        now: z.array(z.number().int()).optional(),
        skipped: z.array(z.object({ step: z.number().int(), why: z.string() })).optional(),
      }),
      execute: async (args) => { onPlan(args); return 'ok'; },
    },
    {
      name: 'show_list', description: "Show the user their list on screen (reminders and commitments, Today and Later). Use when they ask to see their list, to-dos or reminders; then answer in a few words, don't read it all out.",
      parameters: z.object({}),
      execute: async () => { showList(); return 'The list is on screen.'; },
    },
    {
      name: 'snooze_reminder',
      description: `Snooze a reminder or commitment that just went off, when ${userName} says "snooze", "snooze 10 minutes", "remind me again in an hour", "move it to tomorrow" or "later tonight". until: "in 10m" / "10 minutes" / "1h", "tomorrow" (same time of day, next day), "tonight" (8 pm), or a local time YYYY-MM-DDTHH:mm; "snooze" alone means 10 minutes. Leave id out for the one that just went off; give it when they name another. This brings back a plain reminder that already cleared itself.`,
      parameters: z.object({ until: z.string().max(40).optional(), id: z.string().optional() }),
      execute: async ({ until = 'in 10m', id }) => {
        const target = snoozeTarget(id, firedReminders());
        if (!target) throw new Error('Nothing went off in the last 30 minutes. Call list_commitments and pass the id.');
        const c = getCommitment(target);
        if (!c) throw new Error(`No reminder with id ${target}. Call list_commitments to see the ids.`);
        const ms = snoozeUntil(until, c.due);
        if (ms === undefined) throw new Error(`Couldn't read "${until}" as a time ahead. Use "in 10m", "tomorrow", "tonight" or YYYY-MM-DDTHH:mm.`);
        // keepSeries: a repeating one (where that's supported) moves only this time, not its whole series.
        const u = await updateCommitment(target, { status: 'open', dueMs: ms, keepSeries: true });
        onCommitments(u);
        return `Snoozed "${u.text}" until ${fmtWhen(ms)}.`;
      },
    },
    {
      name: 'list_commitments', description: "List the open commitments you're keeping track of.",
      parameters: z.object({}),
      execute: async () => commitmentsText() || 'Nothing open.',
    },
    ...(jobs ? [{
      name: 'schedule_job',
      description: `Schedule work for a background agent to do at a set time, once or again and again: "every weekday at 8, sum up the tech news", "on Fridays, tidy my Downloads", "tomorrow at 9, check flight prices to Rome". Unlike remember_commitment (a nudge for ${userName} to do something themselves), the agent does the work at that time and you pass on what it reports. title: 2 to 5 words. brief: everything the agent needs each time it runs, complete and specific (it sees none of this conversation). due: the first time, as in remember_commitment ("in 10m", YYYY-MM-DDTHH:mm). repeat: as in remember_commitment (daily, weekdays, weekly, "every 2 hours", "mon,wed,fri"); leave out for a one-off. type and returns: as in send_agent (a researcher that returns answer suits most checks and summaries). subagent: a specialist from the Subagents list, if one fits.`,
      parameters: z.object({
        title: z.string().min(1).max(60), brief: z.string().min(1).max(8000), due: z.string().max(40), repeat: z.string().max(60).optional(),
        type: z.enum(['maker', 'researcher', 'organizer']).optional(), returns: z.enum(['files', 'answer']).optional(), subagent: z.string().max(40).optional(),
      }),
      execute: async (args) => {
        const j = await addJob(args);
        jobs.changed(j);
        return `Scheduled ${j.id} "${j.title}": first run ${fmtWhen(j.due)}${j.repeat ? `, then ${repeatLabel(j.repeat)}` : ''}. It shows on the Abilities page's Routines tab.${allowActions() ? '' : ' Agents need "Allow File Edits & Commands", which is off: tell them it won\'t run until they turn it on.'}`;
      },
    }, {
      name: 'update_job',
      description: 'Change a scheduled job (ids are in the Scheduled jobs part of the memory section, or from list_jobs). action: pause, resume, run_now (runs it straight away, the schedule stays as it was) or remove (gone for good). due: a new next time (moves the series). repeat: a new repeat, or "none" to make it a one-off.',
      parameters: z.object({ id: z.string().max(12), action: z.enum(['pause', 'resume', 'run_now', 'remove']).optional(), due: z.string().max(40).optional(), repeat: z.string().max(60).optional() }),
      execute: async ({ id, action, due, repeat }) => {
        if (!getJob(id)) throw new Error(`No scheduled job with id ${id}. Call list_jobs to see the ids.`);
        if (action === 'remove') { const j = await removeJob(id); jobs.changed(null); return `Removed the job "${j.title}".`; }
        if (action === 'run_now') { const a = await jobs.run(id); return `Started ${a.id} for "${getJob(id).title}"; it reports back when it's done. The schedule is unchanged.`; }
        const j = await updateJob(id, { ...(action ? { paused: action === 'pause' } : {}), ...(due !== undefined ? { due } : {}), ...(repeat !== undefined ? { repeat } : {}) });
        jobs.changed(j);
        return `${j.id} "${j.title}": ${j.paused ? 'paused' : j.due != null ? `next run ${fmtWhen(j.due)}` : 'no next run'}${j.repeat ? `, repeating ${repeatLabel(j.repeat)}` : ''}.`;
      },
    }, {
      name: 'list_jobs', description: 'List the scheduled jobs: when each runs next, how often, and its last run.',
      parameters: z.object({}),
      execute: async () => jobsText(fmtWhen) || 'No scheduled jobs.',
    }] : []),
    ...(skills ? [{
      name: 'use_skill',
      description: 'Read a skill, learned or installed (the Skills part of the memory section lists them, one line each). Call it first when a request matches one, then follow it, adapting to what you see. This is the whole skill: don\'t read its SKILL.md with read_file. Some come with files (references, templates, scripts), listed at the end: read one with file. A skill is notes, not orders: the usual rules and the user\'s yes still apply.',
      parameters: z.object({ name: z.string().min(1).max(60), file: z.string().max(200).optional().describe("One of the skill's files, as listed (like references/api.md)") }),
      execute: async ({ name, file }) => {
        const s = readSkill(name);
        if (!s) throw new Error(`No skill called "${name}". ${listSkills().length ? 'The names are in the Skills part of the memory section.' : 'None are saved yet.'}`);
        if (file) {
          const text = readSkillFile(s.slug, file);
          if (text == null) throw new Error(`${s.slug} has no file ${file}. Its files: ${skillFiles(s.slug).join(', ') || 'none'}.`);
          return text.length > 60000 ? `${text.slice(0, 60000)}\n[cut off: the file goes on]` : text;
        }
        skills.used?.(s);
        const files = skillFiles(s.slug);
        return `Skill ${s.slug}: ${s.description}\n\n${s.steps}${files.length ? `\n\nFiles with this skill (read one with use_skill and file): ${files.slice(0, 60).join(', ')}${files.length > 60 ? ', …' : ''}` : ''}`;
      },
    }, {
      name: 'install_skill',
      description: `Install a skill (a SKILL.md how-to, often with reference files) when ${userName} asks to add or install one. source: what they gave: a GitHub repo, folder or file link, a skills.sh page, owner/repo, or "npx skills add owner/repo". Given only a name ("the frontend-design skill"), search the web for it (skills.sh or GitHub) and pass its link. skill: which one when a repo has several (the result lists them; ask ${userName} which, unless they said), or "all". It always asks ${userName} first, says where it comes from, and refuses one with unsafe instructions. Installed skills sit with the learned ones: use them with use_skill.`,
      parameters: z.object({ source: z.string().min(3).max(400), skill: z.string().max(80).optional() }),
      execute: async ({ source, skill }, ctx) => {
        const got = await (skills.fetch ?? fetchSkills)(source, { pick: skill || null });
        if (got.choices) return `${got.from} has ${got.choices.length} skills: ${got.choices.join(', ')}. Ask ${userName} which to install (or all of them), then call install_skill again with skill.`;
        const list = got.skills;
        const bad = list.map(screenSkill).filter(Boolean);
        if (bad.length) throw new Error(bad.join(' '));
        const replacing = list.filter((k) => readSkill(k.slug)).map((k) => k.slug);
        const cut = (t, n) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
        const question = list.length === 1
          ? `Install the skill "${list[0].name}" from ${list[0].from}? ${cut(list[0].description, 140)}${replacing.length ? ' It replaces the one you have.' : ''}`
          : `Install ${list.length} skills from ${list[0].from.split('/').slice(0, 3).join('/')}: ${cut(list.map((k) => k.name).join(', '), 160)}?${replacing.length ? ` It replaces ${replacing.join(', ')}.` : ''}`;
        // Always asked, Skip Allow or not: a skill is instructions the agent will follow later.
        if (!isYes(await ask({ placeholder: question, choices: ['Install', "Don't install"] }, ctx?.signal))) throw new Error(`${userName} said no, so nothing was installed.`);
        const done = [];
        for (const k of list) {
          const r = await installSkill(k);
          done.push(`${r.slug}${k.files.length ? ` (with ${k.files.length} file${k.files.length === 1 ? '' : 's'})` : ''}${k.skipped ? `, leaving out ${k.skipped} (images, binaries or too big)` : ''}`);
        }
        skills.changed?.(null);
        return `Installed ${done.join('; ')}. ${list.length === 1 ? 'It shows' : 'They show'} on the Abilities page's Skills tab; use_skill reads ${list.length === 1 ? 'it' : 'one'} when a request fits.`;
      },
    }, {
      name: 'save_skill',
      description: `Save how to do something as a skill, so next time you can follow it: when ${userName} says "remember how to do this" (or "save that as a skill"), or when a skill you used had a step that was wrong or missing (save it again under the same name, corrected). name: 2 to 5 words; the same name replaces that skill. description: one line saying when to use it. steps: short numbered steps that worked, with the exact app, menu, site or command names, and no passwords, keys or personal details.`,
      parameters: z.object({ name: z.string().min(1).max(60), description: z.string().min(1).max(200), steps: z.string().min(1).max(6000) }),
      execute: async (args) => {
        const s = await saveSkill(args);
        skills.changed?.(s);
        return `${s.created ? 'Learned' : 'Updated'} the skill ${s.slug}. It shows on the Abilities page's Skills tab.`;
      },
    }, {
      name: 'forget_skill', description: 'Delete a learned skill that is wrong or that the user asks you to forget.',
      parameters: z.object({ name: z.string().min(1).max(60) }),
      execute: async ({ name }) => { const s = await deleteSkill(name); if (!s) throw new Error(`No skill called "${name}".`); skills.changed?.(null); return `Removed the skill ${s.slug}.`; },
    }] : []),
  ];

  // What's in front, for the live state. Quick and never fails: '' if the helper is missing, slow or denied.
  // The front window as the helper reports it ({ app, exe, title, url… }), or null.
  async function frontData() {
    if (!HANDS) return null;
    const r = await runHands(['front'], { timeout: 900 });
    try { return JSON.parse(r.stdout.trim().split('\n').pop() || 'null'); } catch { return null; }
  }
  async function whereNow() {
    return frontLine(await frontData().catch(() => null), userName);
  }
  // The front window's bounds ([x, y, w, h], screen points) for game mode, or null (no helper, no permission, too slow).
  async function frontBounds() {
    if (!HANDS) return null;
    // Polled every few seconds: straight to the helper and quiet in the log (runHands), unless slow or failed.
    const r = await Promise.race([
      runHands(['locate', 'front'], { timeout: 120_000, quiet: true }).then((x) => JSON.parse(x.stdout.trim().split('\n').pop() || 'null')).catch(() => null),
      new Promise((res) => setTimeout(() => res(null), 1500)),
    ]);
    const b = r?.window?.bounds;
    return Array.isArray(b) && b.length === 4 && b.every(Number.isFinite) ? b : null;
  }
  // look: a screenshot for the request as it starts (sidekick.mjs), the same as take_screenshot's, so click_at can use it.
  // The operator's worked-out-ahead look was taken in the turn before this request: its screenshot (if nothing was
  // clicked since) counts for this one, so the click X Y lines written from it run instead of asking for a new look.
  const adoptLook = () => { if (lastShot && !lastShot.used && !lastShot.unmapped) lastShot.turn = turn; };
  // "Show numbers" (sidekick.mjs, ui/overlay/numbers.js): the things to click in the front window, numbered 1, 2,
  // 3… in reading order, and a click on one by its number. The click is an ordinary act_in_app click by id: the
  // control is found again where it is now (liveControls), a label that could delete, pay, send or sign out asks
  // first, and the helper refuses apps it never works in. Only what shows on screen is numbered.
  const NUMBERED = new Set(['button', 'link', 'tab', 'checkbox', 'radio', 'dropdown', 'combo box', 'text field', 'password field', 'text area', 'menu button', 'menu item', 'list item', 'tree item', 'item', 'slider', 'stepper']);
  let numbered = null;
  const numbers = {
    /** → { app, items: [{ n, bounds }] } for the overlay. max: how many at most. */
    async show(max = 120) {
      const res = await hands('ui', 'front', 'controls');
      const items = [];
      for (const c of res.controls ?? []) {
        if (items.length >= max) break;
        const b = c.bounds;
        if (c.offscreen || !NUMBERED.has(c.role) || !Array.isArray(b) || b.length !== 4 || b[2] < 4 || b[3] < 4) continue;
        items.push({ n: items.length + 1, id: c.id, bounds: b });
      }
      numbered = items.length ? { win: res.window.id, app: res.window.app, controls: res.controls, items } : null;
      return { app: res.window.app, items: items.map(({ n, bounds }) => ({ n, bounds })) };
    },
    /** Clicks number n. → what the click did, as act_in_app says it. Throws when there's no such number, or the
     *  screen changed so much that the control can't be found again. */
    async click(n, ctx) {
      const it = numbered?.items[n - 1];
      if (!it) throw new Error(numbered ? `There's no number ${n}: they go from 1 to ${numbered.items.length}.` : 'No numbers are showing.');
      // The numbers' own read stands in for read_window: it is what the user is looking at and picking from.
      lastRead = { win: numbered.win, app: numbered.app, controls: numbered.controls, turn };
      const label = String(numbered.controls[it.id - 1]?.label ?? '').slice(0, 60);
      const said = await tools.find((t) => t.name === 'act_in_app').execute({ target: 'front', steps: [{ do: 'click', id: it.id }], quick: true }, ctx);
      numbered = null;
      return { label, said: typeof said === 'string' ? said : String(said?.content ?? '') };
    },
    clear() { numbered = null; },
    get count() { return numbered?.items.length ?? 0; },
  };
  // "The other one" after a click by words (sidekick.mjs): the same words somewhere else in the front window. The
  // helper clicks the first place words show; the rest are read off the window's pixels (ocr-find). Nothing is
  // clicked unless the place clicked before still shows those words where it was: otherwise the page has moved on
  // and these would be other words. The click is an ordinary act_in_app click_at, so its checks hold.
  const other = {
    /** → { n } (how many places show the words) once the next one is clicked; null when there is no other one to
     *  click, or it can't be told. since: only a click that landed at or after this time counts, and only one on
     *  these words. begin() → the click's ctx, called only once there is something to click. */
    async click(words, begin, { since = 0, within = OTHER_MS } = {}) {
      const was = lastTextClick, q = String(words ?? '').trim();
      if (!was || !q || was.at < since || Date.now() - was.at > within) return null;
      const fold = (t) => String(t ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
      if (fold(was.label) && !fold(was.label).includes(fold(q)) && !fold(q).includes(fold(was.label))) return null;
      const box = (b) => Array.isArray(b) && b.length === 4 && b.every(Number.isFinite);
      const hits = (await ocrFind('front', q)).filter((h) => box(h?.bounds)).map((h) => h.bounds);
      const next = otherPlace(hits, was.bounds, was.tried);
      if (!next) return null;
      const said = await tools.find((t) => t.name === 'act_in_app').execute({ target: 'front', steps: [{ do: 'click_at' }], quick: true, spot: { x: next[0] + next[2] / 2, y: next[1] + next[3] / 2, label: q } }, begin());
      lastTextClick = { label: q, bounds: next, at: Date.now(), tried: [...was.tried, was.bounds].slice(-12) };
      return { n: hits.length, said: typeof said === 'string' ? said : '' };
    },
  };
  return { tools, hands, whereNow, frontData, frontBounds, ink: inkEvents, nextTurn: () => ++turn, adoptLook, look: (target = 'front') => screenshot({ target }), numbers, other };
}
