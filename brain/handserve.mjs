// One hands helper that stays running (`engine-hands serve`), so a click or a screenshot doesn't pay for a new
// process and a fresh UI Automation start-up every time. Commands go in as one JSON array per line; each answers
// with one JSON line on stdout, and its live progress ("@" lines) on stderr while it runs.
// Lines starting with "!" on stderr are events of its own, any time (Esc pressed twice): onEvent gets them.
// One command at a time: a call that comes while it's busy gets null, and the caller runs a helper of its own as
// before, so two things at once (a read and a window list) still run side by side.
import { spawn } from 'node:child_process';

export function createHandsServer(cmd, { args = ['serve'], spawnFn = spawn, log = () => {}, onEvent = () => {} } = {}) {
  let child = null, cur = null, out = '', err = '', dead = false, feedLine = null;

  const finish = (r) => {
    const c = cur; cur = null;
    if (!c) return;
    clearTimeout(c.timer);
    c.res({ ...r, stderr: c.stderr, ms: Date.now() - c.t });
  };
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
    /** { err, stdout, stderr, ms } like run(), or null when it can't take this one (busy, or not working). */
    run(argv, { timeout = 60_000, onLine } = {}) {
      if (dead || cur || argv[0] === 'select') return null;
      if (!child && !start()) return null;
      return new Promise((res) => {
        cur = { res, onLine, stderr: '', t: Date.now(), timer: null };
        // Too slow: this helper is stuck in the command, so it goes and the next call starts a new one.
        cur.timer = setTimeout(() => {
          const c = child; child = null;
          try { c?.kill(); } catch { /* gone already */ }
          finish({ err: Object.assign(new Error('timed out'), { killed: true, signal: 'SIGTERM' }), stdout: '' });
        }, timeout);
        try { child.stdin.write(`${JSON.stringify(argv.map(String))}\n`); } catch (e) { finish({ err: e, stdout: '' }); }
      });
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
  };
}
