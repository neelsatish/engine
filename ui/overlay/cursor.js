// Engine's own cursor: a small purple arrow, a second cursor with a life of its own. It first shows up beside the
// user's cursor, then never follows it: when Engine works in another app (act_in_app through the hands helper) it
// flies to each spot it clicks, types into or scrolls, shows the action land, and stays where it last worked until
// the next job (Neel, 2026-12-17: separate from mine, moving around on its own, a bit smaller).
//
// It's DOM, not the shared canvas: a few small elements moved with transforms, each with pointer-events: none and
// none of them in Engine.ptr's hit test, so it never takes a click and the overlay stays click-through around it.
// The one exception is its Stop chip, shown beside it while Engine works (a request running or acting in an app):
// host.js makes the overlay take clicks only while the user's cursor is over it (stopHit). While the user is using
// the mouse during a step that needs it, the chip says Paused: Engine waits for them, then carries on.
// It only repaints while something moves. The helper waits a moment after it reports each spot (the plan's lead_ms,
// tools.mjs), and the flight is about that long, so the arrow arrives as the click or keystrokes happen.
(() => {
  const R = window.Engine;
  if (!R || typeof document === 'undefined') return;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  // The Speed setting "Action pace": flights are quicker or slower to match how long each step waits (tools.mjs PACE_LEAD).
  const PACE = { quick: 0.6, normal: 1, easy: 2.4 };
  const reduced = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };

  // The tip of the arrow sits this far from the user's tip: left of it and a little below, clear of their arrow's
  // body (which points down and right) and of the Sidekick, which keeps to the right of the cursor.
  const GAP_X = 20, GAP_Y = 12;
  // Following: a stiff, critically damped spring, so it trails a hair behind and never wobbles.
  const FOLLOW_W = 26;
  const TRAIL = 6;

  const NS = 'http://www.w3.org/2000/svg';
  const ARROW = 'M1.5 1.5 L1.5 19.2 L6.1 14.9 L9.3 22.1 L12.6 20.7 L9.5 13.6 L15.6 13.6 Z';
  const css = `
    #engine-cursor { position: fixed; inset: 0; pointer-events: none; z-index: 2147483000; overflow: hidden; contain: strict; }
    #engine-cursor * { pointer-events: none; }
    #engine-cursor .ec-arrow { position: absolute; left: 0; top: 0; width: 13px; height: 17.3px; transform-origin: 1.1px 1.1px;
      will-change: transform, opacity; filter: drop-shadow(0 0 5px rgba(157, 92, 255, 0.75)) drop-shadow(0 1px 1.5px rgba(20, 6, 48, 0.55)); }
    #engine-cursor .ec-ghost { filter: none; }
    #engine-cursor .ec-ring { position: absolute; left: 0; top: 0; width: 24px; height: 24px; margin: -12px 0 0 -12px; border-radius: 50%;
      border: 2px solid #b18cff; box-shadow: 0 0 10px rgba(157, 92, 255, 0.8); opacity: 0; }
    #engine-cursor .ec-field { position: absolute; left: 0; top: 0; border-radius: 6px; border: 2px solid #b18cff;
      box-shadow: 0 0 0 3px rgba(157, 92, 255, 0.18), 0 0 14px rgba(157, 92, 255, 0.55); opacity: 0; }
    #engine-cursor .ec-chip { position: absolute; left: 0; top: 0; display: flex; align-items: center; gap: 5px; height: 20px;
      padding: 0 8px 0 6px; border-radius: 10px; background: rgba(24, 22, 34, 0.94); border: 0;
      color: #f5f3ff; font: 600 11px/1 'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif; letter-spacing: .01em; white-space: nowrap; opacity: 0; visibility: hidden;
      pointer-events: auto; cursor: default; box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.1), 0 4px 12px rgba(4, 2, 14, 0.45); }
    #engine-cursor .ec-chip:hover { background: rgba(44, 40, 62, 0.97); }
    #engine-cursor .ec-ear { position: absolute; left: 0; top: 0; width: 7px; height: 7px; margin: -3.5px 0 0 -3.5px; border-radius: 50%;
      background: #7dffb0; box-shadow: 0 0 6px rgba(125, 255, 176, 0.9); opacity: 0; }
    #engine-cursor .ec-chip b { display: block; width: 8px; height: 8px; border-radius: 2px; background: #ff6b6b; }
    #engine-cursor .ec-say { position: absolute; left: 0; top: 0; max-width: 280px; padding: 6px 10px; border-radius: 10px;
      background: rgba(24, 22, 34, 0.94); border: 0; color: #f5f3ff;
      font: 500 12px/1.4 'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif; opacity: 0; visibility: hidden; pointer-events: none;
      box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.1), 0 4px 14px rgba(4, 2, 14, 0.45); transition: opacity 0.25s; }
  `;
  const arrowSvg = (cls, ghost) => {
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('viewBox', '0 0 18 24');
    s.setAttribute('class', `ec-arrow${ghost ? ' ec-ghost' : ''}`);
    s.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', ARROW);
    p.setAttribute('fill', ghost ? '#9d5cff' : 'url(#ec-fill)');
    p.setAttribute('stroke', ghost ? 'none' : '#ffffff');
    p.setAttribute('stroke-width', '1.4');
    p.setAttribute('stroke-linejoin', 'round');
    if (!ghost) {
      const d = document.createElementNS(NS, 'defs'), g = document.createElementNS(NS, 'linearGradient');
      g.id = 'ec-fill';
      for (const [k, v] of [['x1', '0'], ['y1', '0'], ['x2', '0.7'], ['y2', '1']]) g.setAttribute(k, v);
      for (const [o, c] of [['0', '#c4a1ff'], ['0.55', '#8b4dff'], ['1', '#6a24e8']]) {
        const st = document.createElementNS(NS, 'stop');
        st.setAttribute('offset', o); st.setAttribute('stop-color', c);
        g.appendChild(st);
      }
      d.appendChild(g); s.appendChild(d);
    }
    s.appendChild(p);
    if (cls) s.classList.add(cls);
    return s;
  };

  let root = null, arrow = null, ghosts = [], ring = null, field = null, chip = null, chipText = null, ear = null, say = null;
  const build = () => {
    if (root || !document.body) return !!root;
    const style = document.createElement('style');
    style.textContent = css;
    document.head.appendChild(style);
    root = document.createElement('div');
    root.id = 'engine-cursor';
    root.setAttribute('aria-hidden', 'true');
    field = document.createElement('div'); field.className = 'ec-field';
    ring = document.createElement('div'); ring.className = 'ec-ring';
    root.append(field, ring);
    for (let i = 0; i < TRAIL; i++) { const g = arrowSvg(null, true); g.style.opacity = '0'; ghosts.push(g); root.appendChild(g); }
    arrow = arrowSvg(null, false);
    arrow.style.opacity = '0';
    root.appendChild(arrow);
    chip = document.createElement('div'); chip.className = 'ec-chip';
    chip.setAttribute('role', 'button'); chip.setAttribute('aria-label', 'Stop Engine');
    chip.appendChild(document.createElement('b'));
    chipText = document.createElement('span'); chipText.textContent = 'Stop';
    chip.appendChild(chipText);
    chip.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); if (st.busy) R.cursor.onStop?.(); });
    root.appendChild(chip);
    ear = document.createElement('div'); ear.className = 'ec-ear';
    root.appendChild(ear);
    say = document.createElement('div'); say.className = 'ec-say';
    root.appendChild(say);
    document.body.appendChild(root);
    return true;
  };

  // pos: the arrow's tip, in overlay px. mode: 'follow' (beside the user's cursor), 'fly' (on its way to a spot or
  // back), 'hold' (on the spot it just acted on). It shows only while Engine is active (Neel, 2026-12-17): hearing
  // them, in a listening session, answering or acting. Idle, it's gone; when Engine wakes it appears beside the
  // user's cursor, follows it, flies out to each spot it works on and comes back.
  // The chip's words: a countdown, Paused, or plain Stop.
  function chipLabel() {
    if (build() && chipText) chipText.textContent = st.count ? `${st.count} · Stop` : st.paused ? 'Paused · Stop' : st.model ? `${st.model} · Stop` : 'Stop';
  }
  const st = {
    pos: null, v: [0, 0], ptr: null, side: -1, mode: 'follow', fl: null, working: false, last: 0, raf: 0,
    shown: 0, want: 0, trail: [], trailFade: 0, tilt: 0, press: 0, bob: 0, busy: false, paused: false, count: null, model: null, countTimer: 0, sayTimer: 0, pace: 'normal', chip: 0, listening: false, hearing: false,
  };
  const active = () => st.busy || st.listening || st.hearing || st.working;
  // Engine woke up: the arrow starts beside the user's cursor (not wherever it was last time) and follows it.
  const wake = () => {
    if (!active() || st.mode === 'fly' || st.working) return;
    if (st.shown < 0.05 && st.ptr) { st.pos = besidePtr(); st.v = [0, 0]; st.trail = []; }
    st.mode = 'follow';
    kick();
  };
  const onScreen = (x, y) => x >= 0 && y >= 0 && x <= innerWidth && y <= innerHeight;
  // Where it rests beside the cursor: its left, unless that's off the screen's left edge (then its right).
  const besidePtr = () => {
    const [x, y] = st.ptr;
    if (st.side < 0 && x - GAP_X < 24) st.side = 1;
    else if (st.side > 0 && x - GAP_X > 60) st.side = -1;
    const gx = st.side < 0 ? -GAP_X : GAP_X + 6;
    return [clamp(x + gx, 2, innerWidth - 16), clamp(y + GAP_Y, 2, innerHeight - 22)];
  };

  // A flight: a quick arc that shoots out and settles (ease-out), a touch longer for longer trips.
  const ease = (u) => 1 - (1 - u) ** 3;
  const easeBack = (u) => (u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2);
  const flyTo = (x, y, { dur, back = false, then = null } = {}) => {
    const from = st.pos ?? [x, y], d = Math.hypot(x - from[0], y - from[1]);
    const t = reduced.matches || d < 2 ? 0 : (dur ?? clamp(0.06 + d / 6000, 0.075, 0.15)) * (PACE[st.pace] ?? 1);
    // Bend the path a little to one side, like a flick of the wrist.
    const bend = back ? -0.08 : 0.12;
    const c = [(from[0] + x) / 2 - (y - from[1]) * bend, (from[1] + y) / 2 + (x - from[0]) * bend];
    st.fl = { from, c, to: [x, y], t0: performance.now(), dur: t * 1000, back, then };
    st.mode = 'fly';
    kick();
  };

  const pulse = (el, frames, ms) => { try { el.animate(frames, { duration: ms, easing: 'cubic-bezier(.2,.7,.3,1)', fill: 'forwards' }); } catch { /* old engine */ } };
  // What landing looks like: a click sends a ring out from the tip and presses the arrow; typing outlines the
  // field; scrolling bobs the arrow.
  const land = (kind, rect) => {
    const [x, y] = st.pos;
    if (kind === 'type' && rect) {
      const [rx, ry, rw, rh] = rect;
      field.style.width = `${Math.max(8, rw + 8)}px`; field.style.height = `${Math.max(8, rh + 8)}px`;
      field.style.transform = `translate(${rx - 4}px, ${ry - 4}px)`;
      pulse(field, [{ opacity: 0 }, { opacity: 1, offset: 0.15 }, { opacity: 1, offset: 0.6 }, { opacity: 0 }], 900);
    }
    if (kind === 'scroll') st.bob = 1;
    else {
      st.press = 1;
      ring.style.left = `${x}px`; ring.style.top = `${y}px`;
      pulse(ring, [{ opacity: 0.95, transform: 'scale(0.25)' }, { opacity: 0, transform: 'scale(1.5)' }], 420);
    }
    kick();
  };

  const frame = (now) => {
    st.raf = 0;
    const dt = clamp((now - (st.last || now)) / 1000, 0, 0.05);
    st.last = now;
    let moving = false;
    if (st.mode === 'fly' && st.fl) {
      const f = st.fl, u = f.dur > 0 ? clamp((now - f.t0) / f.dur, 0, 1) : 1, e = (f.back ? easeBack : ease)(u);
      const px = st.pos ?? f.from;
      // Coming back: aim at where the cursor is now, not where it was when the flight began.
      const to = f.back && st.ptr ? besidePtr() : f.to;
      const x = (1 - e) ** 2 * f.from[0] + 2 * (1 - e) * e * f.c[0] + e * e * to[0];
      const y = (1 - e) ** 2 * f.from[1] + 2 * (1 - e) * e * f.c[1] + e * e * to[1];
      if (dt > 0) st.v = [(x - px[0]) / dt, (y - px[1]) / dt];
      st.pos = [x, y];
      st.trail.unshift([x, y]);
      st.trailFade = 1;
      moving = true;
      if (u >= 1) {
        st.fl = null; st.v = [0, 0];
        st.mode = st.working && !f.back ? 'hold' : 'follow';
        f.then?.();
      }
    } else if (st.mode === 'follow' && st.ptr && st.pos) {
      // Exact critically damped step, stable at any frame time.
      const [gx, gy] = besidePtr(), e = Math.exp(-FOLLOW_W * dt);
      const sx = st.pos[0] - gx, tvx = (st.v[0] + FOLLOW_W * sx) * dt;
      const sy = st.pos[1] - gy, tvy = (st.v[1] + FOLLOW_W * sy) * dt;
      st.v = [(st.v[0] - FOLLOW_W * tvx) * e, (st.v[1] - FOLLOW_W * tvy) * e];
      st.pos = [gx + (sx + tvx) * e, gy + (sy + tvy) * e];
      moving = Math.hypot(st.pos[0] - gx, st.pos[1] - gy) > 0.2 || Math.hypot(st.v[0], st.v[1]) > 2;
      if (!moving) { st.pos = [gx, gy]; st.v = [0, 0]; }
    }
    if (st.mode !== 'fly') st.trail.unshift(st.pos ? st.pos.slice() : null);
    st.trail.length = Math.min(st.trail.length, TRAIL + 1);
    if (st.mode !== 'fly') st.trailFade = Math.max(0, st.trailFade - dt * 6);
    // Visible: on this screen and not hidden for a fullscreen game; always while it's out acting.
    st.want = !R.game && active() && st.pos && (st.mode === 'follow' ? st.ptr && onScreen(st.ptr[0], st.ptr[1]) : onScreen(st.pos[0], st.pos[1])) ? 1 : 0;
    st.shown += (st.want - st.shown) * (1 - Math.exp(-dt * 18));
    if (Math.abs(st.want - st.shown) < 0.01) st.shown = st.want;
    // Leans into fast moves a little; presses in on a click; bobs on a scroll.
    const tiltTo = st.mode === 'fly' ? clamp(st.v[0] / 160, -14, 14) : 0;
    st.tilt += (tiltTo - st.tilt) * (1 - Math.exp(-dt * 20));
    st.press = Math.max(0, st.press - dt * 7);
    st.bob = Math.max(0, st.bob - dt * 2.2);
    const scale = 1 - 0.2 * Math.sin(st.press * Math.PI);
    const bobY = st.bob > 0 ? Math.sin((1 - st.bob) * Math.PI * 4) * 4 * st.bob : 0;
    if (st.pos) {
      arrow.style.transform = `translate(${st.pos[0] - 1.1}px, ${st.pos[1] - 1.1 + bobY}px) rotate(${st.tilt}deg) scale(${scale})`;
    }
    arrow.style.opacity = String(st.shown);
    ghosts.forEach((g, i) => {
      const p = st.trail[i + 1];
      const o = p && !reduced.matches ? st.trailFade * st.shown * 0.32 * (1 - i / TRAIL) : 0;
      g.style.opacity = String(o);
      if (o > 0) g.style.transform = `translate(${p[0] - 1.1}px, ${p[1] - 1.1}px) rotate(${st.tilt}deg) scale(${1 - i * 0.06})`;
    });
    // The Stop chip: beside the arrow, below and right of its tip, while Engine works.
    const chipWant = st.busy && st.pos && st.shown > 0.5 ? 1 : 0;
    st.chip += (chipWant - st.chip) * (1 - Math.exp(-dt * 14));
    if (Math.abs(chipWant - st.chip) < 0.02) st.chip = chipWant;
    if (chip) {
      chip.style.opacity = String(st.chip);
      chip.style.visibility = st.chip > 0.02 ? 'visible' : 'hidden';
      if (st.pos) chip.style.transform = `translate(${clamp(st.pos[0] + 14, 2, innerWidth - (chip.offsetWidth || 90) - 4)}px, ${clamp(st.pos[1] + 20, 2, innerHeight - 24)}px)`;
    }
    // A listening session is on: a small green dot by the arrow's tail.
    if (ear) {
      ear.style.opacity = String(st.listening ? st.shown * 0.95 : 0);
      if (st.pos) ear.style.transform = `translate(${st.pos[0] + 13}px, ${st.pos[1] + 2}px)`;
    }
    if (moving || st.shown !== st.want || st.trailFade > 0 || st.press > 0 || st.bob > 0 || Math.abs(st.tilt) > 0.05 || st.chip !== chipWant) kick();
    else st.last = 0;
  };
  const kick = () => { if (!st.raf && build()) st.raf = requestAnimationFrame(frame); };

  R.cursor = {
    // The user's cursor, in this overlay's px (it may be off this screen).
    ptr(x, y) {
      st.ptr = [x, y];
      // Coming (back) onto this screen while out of sight: start beside it, not gliding over from wherever it was.
      if (st.mode === 'follow' && (!st.pos || st.shown < 0.05) && onScreen(x, y)) { st.pos = besidePtr(); st.v = [0, 0]; st.trail = []; }
      kick();
    },
    // Engine is about to act at (x, y), overlay px: shoot over and show it land. kind: 'click', 'type' or 'scroll';
    // rect: what it lands on ([x, y, w, h], overlay px), for typing's outline.
    act(x, y, kind = 'click', rect = null) {
      st.working = true;
      // Not on this screen until now (the user's cursor is elsewhere): appear on the spot instead of crossing from nowhere.
      if (!st.pos || st.shown < 0.05) { st.pos = [x, y]; st.v = [0, 0]; st.trail = []; }
      flyTo(x, y, { then: () => land(kind, rect) });
    },
    // The work is over: back beside the user's cursor while Engine is still active (it hides once it isn't).
    done() {
      if (!st.working) return;
      st.working = false;
      if (active() && st.ptr && st.pos && onScreen(st.ptr[0], st.ptr[1])) flyTo(...besidePtr(), { dur: reduced.matches ? 0 : 0.22, back: true });
      else { st.mode = 'follow'; st.fl = null; kick(); }
    },
    // The talk keys are held (or a wake phrase heard): Engine is listening to this take.
    hearing(on) { on = !!on; if (on === st.hearing) return; st.hearing = on; wake(); kick(); },
    // A listening session (two quick taps of the talk keys) is on or off: the green dot shows it.
    listening(on) { st.listening = !!on; wake(); kick(); },
    pace(p) { if (PACE[p]) st.pace = p; },
    // An answer, shown beside the arrow for a few seconds (as it's spoken), like Skydive's on-screen answers.
    // caption(null) hides it at once.
    caption(text) {
      if (!build()) return;
      clearTimeout(st.sayTimer);
      const t = String(text ?? '').trim();
      if (!t || !st.pos) { say.style.opacity = '0'; say.style.visibility = 'hidden'; return; }
      say.textContent = t;
      const w = Math.min(280, say.offsetWidth || 280), h = say.offsetHeight || 40;
      const x = clamp(st.pos[0] + 14, 4, innerWidth - w - 4), y = st.pos[1] + 46 + h < innerHeight ? st.pos[1] + 46 : Math.max(4, st.pos[1] - h - 10);
      say.style.transform = `translate(${x}px, ${y}px)`;
      say.style.visibility = 'visible'; say.style.opacity = '1';
      st.sayTimer = setTimeout(() => { say.style.opacity = '0'; st.sayTimer = setTimeout(() => { say.style.visibility = 'hidden'; }, 300); }, clamp(t.split(/\s+/).length * 380, 4000, 12000));
    },
    // Engine is working (a request running, or acting): the Stop chip shows beside the arrow.
    busy(on) {
      on = !!on;
      if (on === st.busy) return;
      st.busy = on;
      if (!on) { this.countdown(null); this.paused(false); }
      wake();
      kick();
    },
    // Which model is on the request ("Opus 5.5", "Sonnet 5.5"): named on the Stop chip. null clears it.
    model(name) {
      st.model = name ? String(name) : null;
      chipLabel();
    },
    // The user is using the mouse during a step that needs it: Engine waits ("Paused"), then carries on.
    paused(on) {
      st.paused = !!on;
      chipLabel();
    },
    // A risky click (send, delete, pay) waits a moment first: the chip counts down ("Sending "x" in 3 · Stop") and
    // a press stops it. countdown(null) ends it.
    countdown(text, ms = 3000) {
      clearInterval(st.countTimer);
      st.count = null;
      if (text) {
        const end = performance.now() + ms;
        const tick = () => {
          const left = Math.ceil((end - performance.now()) / 1000);
          if (left <= 0) { clearInterval(st.countTimer); st.count = null; } else st.count = `${text} in ${left}`;
          chipLabel();
        };
        st.countTimer = setInterval(tick, 200);
        tick();
      } else chipLabel();
      kick();
    },
    // Whether (x, y), overlay px, is on the Stop chip: then the overlay takes the click.
    stopHit(x, y) {
      if (!chip || !st.busy || st.chip < 0.5) return false;
      const r = chip.getBoundingClientRect();
      return x >= r.left - 3 && x <= r.right + 3 && y >= r.top - 3 && y <= r.bottom + 3;
    },
    onStop: null,
    get state() { return { mode: st.mode, pos: st.pos?.slice() ?? null, shown: st.shown, busy: st.busy, paused: st.paused }; },
  };
})();
