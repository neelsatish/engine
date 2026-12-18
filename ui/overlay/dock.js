// The dock card: Engine's minimal place for words (Neel, 2026-12-18: "keep it minimal, like Skydive, but make it nice").
// Nothing is on screen while Engine is idle or just doing what it was told: commands run silently on Engine's cursor.
// Only when there's something to read (the answer to a question, an Allow prompt, a problem) does a small dark glass
// card fade up at the bottom middle of the screen, just above where the pill bar shows while you talk. It goes away
// on its own once there's been time to read it (longer while the cursor rests on it), or with a click.
//
// It's the 'dock' style of "Where I appear" (brain/notch.mjs). It plays the same part as the notch capsule
// (notch.js): this file sits behind Engine.notch and hands each call to the dock card or to the capsule, whichever
// style is picked, so host.js talks to one API either way.
// The overlay is click-through, so the host asks Engine.notchHit(x, y) whether the cursor is over it.
(() => {
  const R = window.Engine;
  if (typeof document === 'undefined' || !R) return;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  // Above the pill (ask-bar.js: 44 px high, docked 28 px above the bottom), with a 12 px gap.
  const WIDTH = 460, ABOVE = 28 + 44 + 12, LINES = 8, LINE = 21;
  const SANS = '"Segoe UI Variable Text", "Segoe UI", "Inter", "Engine Arabic", system-ui, -apple-system, sans-serif';
  const css = `
.dk { --ink: #f5f3ff; --ink-2: rgba(236, 234, 250, .72); --ink-3: rgba(226, 222, 245, .5); --accent: #b9bbff;
  position: fixed; left: 0; top: 0; z-index: 7; width: ${WIDTH}px; max-width: calc(100vw - 32px); box-sizing: border-box;
  color: var(--ink); font: 400 14px/${LINE}px ${SANS}; letter-spacing: .005em;
  opacity: 0; visibility: hidden; pointer-events: none; will-change: transform, opacity;
  transition: opacity .2s cubic-bezier(.2, .8, .2, 1), visibility 0s .2s; }
.dk.on { opacity: 1; visibility: visible; transition: opacity .2s cubic-bezier(.2, .8, .2, 1); }
.dk.hot { pointer-events: auto; cursor: default; }
.dk-card { position: relative; padding: 12px 16px 14px; border-radius: 18px; box-sizing: border-box;
  background: linear-gradient(180deg, rgba(38, 35, 56, .96), rgba(22, 20, 34, .97));
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, .08), inset 0 1px 0 rgba(255, 255, 255, .07),
    0 18px 44px rgba(4, 2, 14, .5), 0 2px 8px rgba(4, 2, 14, .35);
  transform: translateY(8px) scale(.985); transform-origin: 50% 100%; transition: transform .28s cubic-bezier(.22, 1, .36, 1); }
.dk.on .dk-card { transform: none; }
.dk-head { display: flex; align-items: center; gap: 8px; height: 18px; margin-bottom: 4px;
  color: var(--ink-3); font: 600 11.5px/18px ${SANS}; letter-spacing: .02em; }
.dk-dot { flex: none; width: 7px; height: 7px; border-radius: 50%; background: var(--accent); box-shadow: 0 0 8px rgba(185, 187, 255, .8); }
.dk.busy .dk-dot { animation: dk-breathe 1.4s ease-in-out infinite; }
@keyframes dk-breathe { 0%, 100% { opacity: .35; transform: scale(.8); } 50% { opacity: 1; transform: none; } }
.dk[data-mode="ask"] .dk-dot { background: #8fe3c8; box-shadow: 0 0 8px rgba(143, 227, 200, .7); }
.dk[data-mode="error"] .dk-dot { background: #f2a4b5; box-shadow: 0 0 8px rgba(242, 164, 181, .7); }
.dk[data-mode="error"] .dk-label { color: #f2a4b5; }
.dk-text { --sb: 10px; margin-right: calc(-1 * var(--sb)); padding-right: var(--sb); max-height: ${LINES * LINE}px;
  overflow: hidden auto; overscroll-behavior: contain; white-space: pre-wrap; overflow-wrap: anywhere;
  scrollbar-width: thin; scrollbar-color: rgba(185, 187, 255, .3) transparent; }
.dk-text::-webkit-scrollbar { width: 5px; }
.dk-text::-webkit-scrollbar-thumb { background: rgba(185, 187, 255, .3); border-radius: 3px; }
.dk-line:dir(rtl) { font-family: "Engine Arabic RTL", "Segoe UI", "Engine Arabic", system-ui, sans-serif; }
.dk-choices { display: flex; align-items: center; gap: 8px; margin-top: 12px; }
.dk-choices[hidden] { display: none; }
.dk-choices button { font: 600 13px/18px ${SANS}; border-radius: 999px; padding: 6px 16px; cursor: pointer;
  border: 0; background: rgba(255, 255, 255, .1); color: var(--ink); transition: background-color .15s ease; }
.dk-choices button:hover { background: rgba(255, 255, 255, .16); }
.dk-choices button:first-child { background: #fff; color: #17142a; }
.dk-choices button:first-child:hover { background: #e9e8ff; }
.dk-choices button.sel, .dk-choices button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.dk-keys { margin-left: auto; color: var(--ink-3); font-size: 12px; }
.dk-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
@media (prefers-reduced-motion: reduce) { .dk, .dk.on, .dk-card { transition: none; } .dk.busy .dk-dot { animation: none; } }
@media (forced-colors: active) { .dk-card { border: 2px solid CanvasText; background: Canvas; box-shadow: none; } }
`;
  const style = document.createElement('style');
  style.textContent = css;
  document.head.appendChild(style);

  const el = document.createElement('div');
  el.className = 'dk';
  el.innerHTML = '<div class="dk-card"><div class="dk-head"><span class="dk-dot"></span><span class="dk-label"></span></div>'
    + '<div class="dk-text"></div><div class="dk-choices" hidden></div></div><div class="dk-sr" role="status" aria-live="polite"></div>';
  document.body.appendChild(el);
  const $ = (s) => el.querySelector(s);
  const label = $('.dk-label'), textEl = $('.dk-text'), choicesEl = $('.dk-choices'), sr = $('.dk-sr');

  const st = { open: false, text: '', prompt: null, reply: null, busy: false, mode: 'reply', name: 'Engine', hover: false, lingerT: 0, lingerMs: 0 };
  const announce = (t) => { sr.textContent = ''; setTimeout(() => { sr.textContent = String(t ?? '').replace(/\*\*|__|`|^#+\s*/gm, ''); }, 60); };
  const bounds = () => { const S = R.safe ?? { top: 0, right: 0, bottom: 0, left: 0 }; return { l: S.left + 16, t: S.top + 16, r: innerWidth - S.right - 16, b: innerHeight - S.bottom - 8 }; };
  const place = () => {
    const b = bounds(), w = el.offsetWidth || WIDTH, h = el.offsetHeight || 60;
    const x = clamp((b.l + b.r) / 2 - w / 2, b.l, Math.max(b.l, b.r - w)), y = clamp(b.b - ABOVE - h, b.t, Math.max(b.t, b.b - h));
    el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  };
  const LABEL = { reply: () => st.name, ask: () => 'Needs your OK', error: () => 'Couldn’t finish' };
  const setMode = (m) => { st.mode = m; el.dataset.mode = m; label.textContent = (LABEL[m] ?? LABEL.reply)(); };
  const busy = (on) => { st.busy = !!on; el.classList.toggle('busy', st.busy); };
  const render = () => {
    // One block per line, so a line in Arabic runs right to left and lines in English stay left to right.
    const atEnd = textEl.scrollTop + textEl.clientHeight >= textEl.scrollHeight - 4;
    textEl.replaceChildren(...st.text.replace(/\*\*|__|`|^#+\s*/gm, '').split('\n').map((ln) => {
      const d = document.createElement('div'); d.className = 'dk-line'; d.dir = 'auto'; d.textContent = ln || '\u200b'; return d;
    }));
    if (atEnd) textEl.scrollTop = textEl.scrollHeight; // follows the words as they stream, unless scrolled up to read
    if (st.open) place();
  };
  const unlinger = () => { clearTimeout(st.lingerT); st.lingerT = 0; };
  // Long enough to read it: about a third of a second a word, between 4 and 15 seconds.
  const linger = () => {
    unlinger();
    if (st.prompt) return;
    st.lingerMs = clamp((st.text.match(/\S+/g) ?? []).length * 320, 4000, 15000);
    if (!st.hover) st.lingerT = setTimeout(close, st.lingerMs);
  };
  const show = () => {
    if (!st.open) { st.open = true; el.classList.add('on'); }
    place();
    R.wake?.();
  };
  function close() {
    unlinger();
    st.open = false; st.text = ''; st.prompt = null; st.reply = null; st.hover = false;
    el.classList.remove('on', 'hot');
    choicesEl.hidden = true; choicesEl.textContent = '';
  }
  const fresh = () => { if (st.open || st.text) close(); };
  const lingering = () => !!st.lingerT || (st.open && !st.busy && !st.prompt);

  // ---------- pointer ----------
  const takes = () => st.open && (!!st.prompt || !!st.text);
  const inside = (x, y) => { if (!st.open) return false; const r = $('.dk-card').getBoundingClientRect(); return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; };
  const hit = (x, y, sample = true) => {
    const take = inside(x, y) && takes();
    if (!sample) return take;
    el.classList.toggle('hot', take);
    // Resting on it holds it open; leaving gives the full reading time again.
    if (take !== st.hover) { st.hover = take; if (take) unlinger(); else if (st.open && !st.busy && !st.prompt) linger(); }
    return take;
  };
  const rect = () => { if (!st.open) return null; const r = $('.dk-card').getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; };
  // A click on the card (not a button) puts it away: it's been read.
  el.addEventListener('pointerdown', (e) => { if (e.target.closest('button') || st.prompt) return; close(); });
  addEventListener('resize', () => { if (st.open) place(); });

  // ---------- API (the same as the capsule's, notch.js) ----------
  const D = {
    enabled: false,
    _busy: null,
    replies: 'capsule',
    get style() { return 'dock'; },
    set name(v) { st.name = String(v || 'Engine'); if (st.mode === 'reply') label.textContent = st.name; },
    set look(v) {},
    get active() { return st.open; },
    // Listening and what was heard show in the pill bar: a new take puts away the last answer.
    listen() { fresh(); busy(false); },
    level() {},
    heard() {},
    replying() {},
    // The answer is being drawn on screen instead.
    yieldTo() { close(); },
    begin() { fresh(); busy(true); },
    // Thinking and working stay off screen (Engine's cursor shows them): the card is only for words.
    think() { if (lingering()) fresh(); busy(true); },
    tool() { if (lingering()) fresh(); busy(true); },
    text(chunk) {
      if (st.lingerT) fresh();
      unlinger();
      if (!st.text) chunk = String(chunk).replace(/^\s+/, '');
      st.text += chunk;
      if (!st.prompt) setMode('reply');
      render(); show();
    },
    done() {
      busy(false);
      if (!st.text && !st.prompt) { close(); return; }
      if (st.text && !st.prompt && st.mode !== 'error') announce(st.text);
      linger();
    },
    fail(message) {
      fresh(); busy(false);
      st.text = String(message ?? 'Something went wrong.');
      setMode('error'); render(); show(); linger(); announce(st.text);
    },
    // A line on its own (a reminder, a greeting).
    say(text) { if (D._busy?.() && st.text) return; fresh(); D.text(text); D.done(); },
    reset() { st.text = ''; if (!st.prompt) close(); else render(); },
    // Allow / Don't allow. onChoose(i): the first answers yes. The host's hidden field still takes Y, N, Tab, Enter.
    prompt(question, choices, onChoose) {
      if (st.lingerT) fresh();
      unlinger();
      const me = { onChoose };
      st.prompt = me; st.reply = st.text; st.text = String(question ?? '');
      setMode('ask'); announce(st.text);
      choicesEl.textContent = '';
      choices.forEach((c, i) => {
        const b = document.createElement('button');
        b.type = 'button'; b.textContent = c;
        b.addEventListener('click', (e) => { e.stopPropagation(); onChoose(i); });
        choicesEl.appendChild(b);
      });
      const keys = document.createElement('span');
      keys.className = 'dk-keys'; keys.textContent = 'Y or N';
      choicesEl.appendChild(keys);
      choicesEl.hidden = false;
      render(); show();
      return {
        select: (i) => [...choicesEl.querySelectorAll('button')].forEach((b, j) => b.classList.toggle('sel', j === i)),
        close: () => {
          if (st.prompt !== me) return; // already answered, or the card went away
          st.prompt = null; choicesEl.hidden = true; choicesEl.textContent = '';
          st.text = st.reply ?? ''; st.reply = null;
          if (!st.text) { close(); return; } // nothing to read: the card goes, and Engine's cursor shows the work
          setMode('reply'); render(); if (!D._busy?.()) linger();
        },
        set() {}, focus() {},
      };
    },
    close,
    rect,
  };
  R.dock = D;

  // ---------- one Engine.notch for both styles ----------
  const cap = R.notch ?? null;
  const capHit = R.notchHit, capTakes = R.notchTakes, capRect = R.notchRect;
  let docked = false;
  const cur = () => (docked || !cap ? D : cap);
  const SHARED = new Set(['enabled', '_busy', 'name', 'look']);
  R.notch = new Proxy(D, {
    get(_, k) {
      if (k === 'style') return docked || !cap ? 'dock' : cap.style;
      const t = cur(), v = t[k];
      return typeof v === 'function' ? v.bind(t) : v;
    },
    set(_, k, v) {
      if (k === 'style') {
        const d = v === 'dock' || !cap;
        if (d !== docked) { cur().close?.(); docked = d; }
        if (!d) cap.style = v;
        return true;
      }
      if (SHARED.has(k)) { D[k] = v; if (cap) cap[k] = v; return true; }
      cur()[k] = v;
      return true;
    },
  });
  R.notchHit = (x, y, sample) => (docked || !cap ? hit(x, y, sample) : capHit?.(x, y, sample) ?? false);
  R.notchTakes = () => (docked || !cap ? takes() : capTakes?.() ?? false);
  R.notchRect = () => (docked || !cap ? rect() : capRect?.() ?? null);
})();
