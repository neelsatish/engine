// One hands helper that stays running (`engine-hands serve`), so a click or a screenshot doesn't pay for a new
// process and a fresh UI Automation start-up every time. Commands go in as one JSON array per line; each answers
// with one JSON line on stdout, and its live progress ("@" lines) on stderr while it runs.
// Lines starting with "!" on stderr are events of its own, any time (Esc pressed twice): onEvent gets them.
// One command at a time. A quick read (QUICK) that comes while another quick read runs waits its turn here when
// that is the shorter wait: a few ms, against ~55 ms for a helper of its own (a look asks for the controls, a
// screenshot and the window list at once: 318 own helpers in one day's log). How long each kind of read takes is
// measured as they run; when what's ahead adds up to more than starting a helper, or the one running is taking
// longer than it last did, the call gets null and the caller runs a helper of its own as before. So does anything
// else that finds it busy (an action can run for seconds).
import { spawn } from 'node:child_process';

// Quick reads and about how many ms each takes until it has been measured here (2026-12-18 logs).
const QUICK = { front: 5, locate: 5, windows: 5, ui: 30, capture: 90, mic: 10, idle: 5, media: 40, under: 40 };
const MAX_WAITING = 6;
const WAIT_UNDER_MS = 60; // a helper of its own costs about this much
const MIN_EST_MS = 5;
const timedOut = () => Object.assign(new Error('timed out'), { killed: true, signal: 'SIGTERM' });

export function createHandsServer(cmd, { args = ['serve'], spawnFn = spawn, log = () => {}, onEvent = () => {}, waitUnderMs = WAIT_UNDER_MS, now = Date.now } = {}) {
  let child = null, cur = null, out = '', err = '', dead = false, feedLine = null;
  const waiting = []; // quick reads behind a quick read, oldest first
  const took = new Map(Object.entries(QUICK)); // ms the last one of each kind took
  // ms until the helper is free for one more: what's left of the one running plus those in line. Infinity when the
  // one running is already past what it took last time (no telling how long it will be).
  const ahead = () => {
    const ran = now() - cur.began, usual = took.get(cur.argv[0]);
    return ran > usual ? Infinity : usual - ran + waiting.reduce((n, j) => n + took.get(j.argv[0]), 0);
  };

  const finish = (r) => {
    const c = cur; cur = null;
    if (c) {
      clearTimeout(c.timer);
      if (c.quick && !r.err) took.set(c.argv[0], Math.max(MIN_EST_MS, now() - c.began));
      c.res({ ...r, stderr: c.stderr, ms: now() - c.t });
    }
    next();
  };
  // The command goes to the helper; its time limit covers the wait in line too.
  const begin = (job) => {
    cur = job;
    job.began = now();
    clearTimeout(job.timer);
    // Too slow: this helper is stuck in the command, so it goes and the next call starts a new one.
    job.timer = setTimeout(() => {
      const c = child; child = null;
      try { c?.kill(); } catch { /* gone already */ }
      finish({ err: timedOut(), stdout: '' });
    }, Math.max(1, job.timeout - (now() - job.t)));
    try { child.stdin.write(`${JSON.stringify(job.argv.map(String))}\n`); } catch (e) { finish({ err: e, stdout: '' }); }
  };
  // The next one in line, on a new helper if the last one ended. With no helper to be had, it's handed back (null).
  function next() {
    while (!cur && waiting.length) {
      const job = waiting.shift();
      if (dead || (!child && !start())) { clearTimeout(job.timer); job.res(null); continue; }
      begin(job);
    }
  }
  const start = () => {
    try { child = spawnFn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }); } catch (e) { log('hands_serve_failed', { error: String(e?.message ?? e) }); dead = true; return false; }
    out = ''; err = '';
    const me = child;
    child.stdout.on('data', (d) => {
      out += d;
      for (let k; (k = out.indexOf('\n')) >= 0; out = out.slice(k + 1)) {
        const line = out.slice(0, k).trim();
        if (line && me === child) finish({ err: null, stdout: line });
      }
    });
    child.stderr.on('data', (d) => {
      err += d;
      for (let k; (k = err.indexOf('\n')) >= 0; err = err.slice(k + 1)) {
        const line = err.slice(0, k);
        if (me !== child) continue;
        if (line[0] === '!') { try { onEvent(JSON.parse(line.slice(1))); } catch { /* not JSON, or the listener's fault */ } continue; }
        if (!cur) continue;
        if (line[0] === '@') { try { cur.onLine?.(line); } catch { /* a listener's fault never fails the command */ } }
        else cur.stderr += `${line}\n`;
      }
    });
    child.on('error', (e) => { if (me !== child) return; log('hands_serve_error', { error: String(e?.message ?? e) }); if (e?.code === 'ENOENT') dead = true; child = null; finish({ err: e, stdout: '' }); });
    child.on('exit', (code) => { if (me !== child) return; child = null; finish({ err: Object.assign(new Error(`hands helper ended (${code})`), { code }), stdout: '' }); });
    child.stdin.on('error', () => { /* it ended: 'exit' says so */ });
    // A new helper (the last one ended or was stuck) picks the screen feed up again.
    if (feedLine) { try { child.stdin.write(`${feedLine}\n`); } catch { /* ended */ } }
    return true;
  };

  return {
    /** Starts it now (at launch), so the first command finds it running. */
    // One quick command loads UI Automation in it too, so even a short-timeout first call finds it ready.
    warm() { if (!child && !dead && start()) this.run(['front'], { timeout: 15_000 })?.catch?.(() => {}); },
    busy: () => !!cur,
    /** { err, stdout, stderr, ms } like run(), or null when it can't take this one (busy, or not working): then the
     *  caller runs a helper of its own. A promise may also resolve null (it waited in line and the helper went). */
    run(argv, { timeout = 60_000, onLine } = {}) {
      if (dead || argv[0] === 'select') return null;
      const quick = Object.hasOwn(QUICK, argv[0]);
      if (cur) {
        if (!quick || !cur.quick || waiting.length >= MAX_WAITING || ahead() > waitUnderMs) return null;
        return new Promise((res) => {
          const job = { argv, res, onLine, quick, timeout, stderr: '', t: now(), timer: null };
          // Still in line when its time is up: it leaves the line (the helper isn't stuck in it, so it stays).
          job.timer = setTimeout(() => { const i = waiting.indexOf(job); if (i >= 0) { waiting.splice(i, 1); res({ err: timedOut(), stdout: '', stderr: '', ms: now() - job.t }); } }, timeout);
          waiting.push(job);
        });
      }
      if (!child && !start()) return null;
      return new Promise((res) => begin({ argv, res, onLine, quick, timeout, stderr: '', t: now(), timer: null }));
    },
    /** Stops the command that's running: the helper ends an act run before its next step (and gives the cursor
     *  back). One that doesn't answer within 3 s is ended. */
    cancel() {
      if (!cur || !child) return false;
      try { child.stdin.write('cancel\n'); } catch { /* ended */ }
      const c = cur, me = child;
      setTimeout(() => { if (cur === c && child === me) { child = null; try { me.kill(); } catch { /* gone */ } finish({ err: Object.assign(new Error('stopped'), { killed: true }), stdout: '' }); } }, 3000);
      return true;
    },
    /** The screen feed (feed.rs): on into a folder, or off. Kept across helper restarts. */
    frames(dir) {
      feedLine = dir ? `frames on ${dir}` : null;
      if (dead) return false;
      if (!child) { if (!dir) return true; return start(); }
      try { child.stdin.write(`${dir ? feedLine : 'frames off'}\n`); } catch { return false; }
      return true;
    },
    stop() { const c = child; child = null; dead = true; try { c?.stdin.end(); c?.kill(); } catch { /* gone */ } finish({ err: new Error('stopped'), stdout: '' }); },
    /** How many quick reads are waiting their turn (tests). */
    waiting: () => waiting.length,
  };
}
