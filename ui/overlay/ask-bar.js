// The pill bar: Engine's one place to type or talk. A rounded glass capsule in Engine's purple, docked at the bottom
// middle of the screen, with what you typed or said on the left, a voice wave and a round button on the right.
// Three states, one look:
//  - typing (open): a real textarea (caret, selection, paste and IME just work). The button sends.
//  - listening (listen): the live transcript, the wave follows the mic, the button stops. processing() greys the
//    words and shimmers while the request is on its way.
//  - continuous (continuous(true)): takes in continuous mode get a soft breathing rim and a tag. Between takes it
//    hides: it only shows while you talk or type (Neel, 2026-12-18: "smaller and only appear when I talk").
// Typing wins over listening, listening over continuous; when nothing holds it, it fades out.
// Click away while typing and it closes; anything typed comes back, selected, the next time it opens.
// The overlay is click-through, so the host asks Engine.askBarHit(x, y) whether the cursor is over it.
// API: Engine.askBar.open({ placeholder, value, label, cursor, onKey, onPress, onLeft, onSend }) .ptr(x, y) .focus()
//      .close() .value .isOpen .listen({ placeholder }) -> { set, level, processing, close, open } .continuous(on)
//      .onStop(reason) where reason is 'listen' | 'working' | 'continuous'
//      .model(name): which model is on the request ("Opus 5.5", "Sonnet 5.5", "Instant"), as a tag; null clears it
//      .dictating(on): dictation mode; the tag reads "Dictating" while you talk
(() => {
  const R = window.Engine;
  // Docked: centred, a little above the bottom of the room it may use { l, t, r, b }, for a size [w, h].
  const DOCK = 28;
  R.askBarPlace = (size, bounds) => {
    const [w, h] = size;
    const x = (bounds.l + bounds.r) / 2 - w / 2, y = bounds.b - DOCK - h;
    return [Math.round(Math.max(bounds.l, Math.min(x, bounds.r - w))), Math.round(Math.max(bounds.t, Math.min(y, bounds.b - h)))];
  };
  if (typeof document === 'undefined') return;

  const LINE = 20, LINES = 5, WIDTH = 420, H = 44;
  const css = `
.ab { --ink: #ffffff; --ink-2: rgba(240, 238, 255, .78); --ink-3: rgba(226, 222, 255, .55); --accent: #b9bbff; --violet: #8e90f5;
  position: fixed; left: 0; top: 0; z-index: 6; width: ${WIDTH}px; max-width: calc(100vw - 32px); box-sizing: border-box;
  color: var(--ink); cursor: default; will-change: transform, opacity;
  opacity: 0; visibility: hidden; pointer-events: none;
  transition: opacity .18s cubic-bezier(.2, .8, .2, 1), visibility 0s .18s; }
.ab.on { opacity: 1; visibility: visible; pointer-events: auto; transition: opacity .18s cubic-bezier(.2, .8, .2, 1); }
.ab-in { position: relative; display: flex; align-items: center; gap: 10px; min-height: ${H}px; box-sizing: border-box;
  padding: 6px 6px 6px 18px; border-radius: 24px;
  background:
    radial-gradient(120% 140% at 50% -40%, rgba(185, 187, 255, .30), transparent 60%),
    linear-gradient(180deg, rgba(76, 66, 150, .94) 0%, rgba(44, 37, 92, .95) 52%, rgba(30, 25, 64, .96) 100%);
  box-shadow: inset 0 0 0 1.5px rgba(214, 210, 255, .55), inset 0 1px 0 1.5px rgba(255, 255, 255, .22),
    inset 0 -10px 24px rgba(142, 144, 245, .18), 0 14px 36px rgba(8, 5, 26, .55), 0 0 28px rgba(142, 144, 245, .28);
  transform: translateY(6px) scale(.98); transition: transform .26s cubic-bezier(.22, 1, .36, 1), box-shadow .3s ease; }
.ab.on .ab-in { transform: none; }
.ab.typing .ab-in { cursor: text; }
/* Continuous: the rim breathes, so it reads as "still listening for the next thing". */
.ab.cont .ab-in::after { content: ""; position: absolute; inset: -3px; border-radius: 27px; pointer-events: none;
  box-shadow: 0 0 0 1.5px rgba(185, 187, 255, .55), 0 0 22px rgba(142, 144, 245, .55); animation: ab-breathe 2.4s ease-in-out infinite; }
@keyframes ab-breathe { 0%, 100% { opacity: .25; } 50% { opacity: 1; } }
.ab-tag { display: none; flex: none; align-items: center; margin-left: -6px; padding: 0; border-radius: 999px;
  background: none; color: var(--accent); font: 600 11px/16px "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif; letter-spacing: .02em; }
.ab-tag::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: var(--accent); box-shadow: 0 0 8px var(--accent); }
.ab.cont .ab-tag { display: inline-flex; }
/* Which model is working on it: a small tag before the wave, only while it works. */
.ab-model { display: none; flex: none; padding: 3px 9px; border-radius: 999px; background: rgba(255, 255, 255, .12);
  color: #fff; font: 600 11px/16px "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif; letter-spacing: .02em; white-space: nowrap; }
.ab.has-model:not(.typing) .ab-model { display: inline-block; }
.ab-said, .ab-in .ab-text { flex: 1; min-width: 0; font: 400 14px/${LINE}px "Segoe UI Variable Text", "Segoe UI", "Engine Arabic", system-ui, -apple-system, sans-serif; letter-spacing: .005em; }
.ab-said { display: none; color: var(--ink); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; direction: ltr; }
.ab-said:empty::before { content: attr(data-ph); color: var(--ink-3); }
.ab.voice .ab-said { display: block; }
.ab.voice .ab-text { display: none; }
.ab.busy .ab-said { background: linear-gradient(90deg, var(--ink-3) 0 35%, #fff 50%, var(--ink-3) 65% 100%) 0 0 / 300% 100%;
  -webkit-background-clip: text; background-clip: text; color: transparent; animation: ab-shine 1.6s linear infinite; }
@keyframes ab-shine { from { background-position: 100% 0; } to { background-position: 0 0; } }
.ab-in .ab-text { display: block; height: ${LINE}px; box-sizing: border-box; margin: 0; padding: 0; border: 0; border-radius: 0;
  resize: none; overflow-x: hidden; overflow-y: hidden; overflow-wrap: anywhere; overscroll-behavior: contain;
  scrollbar-width: thin; scrollbar-color: rgba(185, 187, 255, .4) transparent; appearance: none; -webkit-appearance: none;
  background-color: transparent; color: var(--ink); caret-color: var(--accent); cursor: text; }
/* Focus shows as the caret. The see-through outline is the ring forced-colours modes draw instead. */
.ab-in .ab-text:focus-visible { outline: 2px solid transparent; outline-offset: 0; }
.ab-in .ab-text::placeholder { color: var(--ink-3); opacity: 1; }
.ab-in .ab-text:dir(rtl) { font-family: "Engine Arabic RTL", "Segoe UI", "Engine Arabic", system-ui, sans-serif; }
.ab-in .ab-text::selection { background: rgba(185, 187, 255, .35); color: #fff; }
/* The voice wave: five rounded bars. Still while typing, alive with the mic while listening. */
.ab-wave { flex: none; display: flex; align-items: center; gap: 3px; height: 18px; padding: 0 2px; opacity: .9; }
.ab-wave i { display: block; width: 3px; height: calc(4px + var(--v, 0) * 14px); border-radius: 2px; background: #fff;
  transition: height .09s linear; }
.ab-wave i:nth-child(1) { --v: .15; } .ab-wave i:nth-child(2) { --v: .55; } .ab-wave i:nth-child(3) { --v: .9; }
.ab-wave i:nth-child(4) { --v: .35; } .ab-wave i:nth-child(5) { --v: .65; }
.ab.busy .ab-wave i { animation: ab-bob 1s ease-in-out infinite; }
.ab.busy .ab-wave i:nth-child(2) { animation-delay: .1s; } .ab.busy .ab-wave i:nth-child(3) { animation-delay: .2s; }
.ab.busy .ab-wave i:nth-child(4) { animation-delay: .3s; } .ab.busy .ab-wave i:nth-child(5) { animation-delay: .4s; }
@keyframes ab-bob { 0%, 100% { height: 5px; } 50% { height: 16px; } }
/* The round button: send (an arrow) while typing, stop (a square) otherwise. */
.ab-btn { flex: none; display: grid; place-items: center; width: 32px; height: 32px; padding: 0; border: 0; border-radius: 50%;
  background: #fff; color: #2c2560; cursor: pointer; box-shadow: 0 2px 10px rgba(10, 6, 30, .35), inset 0 -2px 0 rgba(44, 37, 92, .12);
  transition: transform .12s ease, opacity .15s ease, background-color .15s ease; }
.ab-btn:hover { transform: scale(1.06); }
.ab-btn:active { transform: scale(.94); }
.ab-btn::before { content: ""; width: 11px; height: 11px; border-radius: 3px; background: currentColor; }
.ab.typing .ab-btn::before { width: 14px; height: 14px; border-radius: 0; background: none;
  -webkit-mask: var(--arrow) center / contain no-repeat; mask: var(--arrow) center / contain no-repeat; background-color: currentColor; }
.ab.typing.empty .ab-btn { opacity: .45; }
.ab { --arrow: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M8 13.5V3M3.5 7.5 8 3l4.5 4.5' fill='none' stroke='%23000' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E"); }
.ab-btn:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
@media (prefers-reduced-motion: reduce) { .ab, .ab.on, .ab-in { transition: none; } .ab.cont .ab-in::after, .ab.busy .ab-said, .ab.busy .ab-wave i { animation: none; } }
@media (forced-colors: active) { .ab-in { border: 2px solid CanvasText; background: Canvas; box-shadow: none; } .ab-btn { border: 2px solid ButtonText; } }
`;
  const style = document.createElement('style');
  style.textContent = css;
  document.head.appendChild(style);

  let el = null, ta = null, said = null, bars = [], btn = null;
  let on = false, draft = '', pick = false, at = [0, 0], size = [WIDTH, H], openedAt = 0, cb = {};
  let voice = null, cont = false, dict = false, shown = false, modelTag = null, modelName = '';
  const bounds = () => { const S = R.safe ?? { top: 0, right: 0, bottom: 0, left: 0 }; return { l: S.left + 16, t: S.top + 16, r: innerWidth - S.right - 16, b: innerHeight - S.bottom - 8 }; };
  const put = (p) => { at = p; el.style.transform = `translate(${p[0]}px, ${p[1]}px)`; };
  const over = (x, y) => x >= at[0] && x <= at[0] + size[0] && y >= at[1] && y <= at[1] + size[1];
  const place = () => { size = [el.offsetWidth || WIDTH, el.offsetHeight || H]; put(R.askBarPlace(size, bounds())); };
  // One line, growing to five as you type (then it scrolls).
  const fit = () => {
    if (on) {
      ta.style.height = `${LINE}px`;
      const full = ta.scrollHeight;
      ta.style.height = `${Math.max(LINE, Math.min(full, LINE * LINES))}px`;
      ta.style.overflowY = full > LINE * LINES ? 'auto' : 'hidden';
      el.classList.toggle('empty', !ta.value.trim());
    }
    place();
  };
  // Which state shows, from what holds it now.
  const paint = () => {
    if (!el) return;
    const typing = on, listening = !on && !!voice;
    el.classList.toggle('typing', typing);
    el.classList.toggle('voice', listening || (!on && cont));
    el.classList.toggle('busy', listening && voice.busy);
    el.classList.toggle('cont', cont);
    // Dictation mode: the tag says so while you talk, since these words are typed, not taken as a request.
    el.classList.toggle('has-model', !!(modelName || dict));
    modelTag.textContent = modelName || (dict ? 'Dictating' : '');
    if (!on) {
      said.setAttribute('data-ph', voice ? (dict ? 'Dictating…' : voice.placeholder) : 'Continuous mode · just say what to do');
      said.textContent = voice ? voice.text : '';
    }
    btn.setAttribute('aria-label', typing ? 'Send' : voice ? 'Stop' : 'Turn off continuous mode');
    // Only while you talk (or type): continuous mode alone doesn't keep it up (Neel, 2026-12-18).
    const show = on || !!voice;
    if (show) { fit(); el.classList.add('on'); } else el.classList.remove('on');
    shown = show;
  };
  // The mic level (0..1) moves the bars, the middle ones most.
  const SHAPE = [0.45, 0.8, 1, 0.75, 0.5];
  const wave = (v) => { for (let i = 0; i < bars.length; i++) bars[i].style.setProperty('--v', String(Math.min(1, v * 1.4 * SHAPE[i] * (0.75 + Math.random() * 0.5)))); };
  const press = () => {
    if (on) { cb.onSend?.(ta.value); return; }
    const why = voice ? (voice.busy ? 'working' : 'listen') : 'continuous';
    api.onStop?.(why);
  };
  const build = () => {
    el = document.createElement('div'); el.className = 'ab';
    const inner = document.createElement('div'); inner.className = 'ab-in';
    const tag = document.createElement('span'); tag.className = 'ab-tag'; tag.title = 'Continuous mode'; // a glowing dot: small enough for the small pill
    said = document.createElement('span'); said.className = 'ab-said'; said.setAttribute('aria-live', 'polite');
    ta = document.createElement('textarea'); ta.className = 'ab-text'; ta.rows = 1; ta.dir = 'auto'; // typing Arabic or Hebrew runs right to left
    ta.autocomplete = 'off'; ta.spellcheck = false; ta.setAttribute('autocapitalize', 'off'); ta.setAttribute('enterkeyhint', 'send');
    ta.addEventListener('input', fit);
    ta.addEventListener('keydown', (e) => { if (on) cb.onKey?.(e); });
    ta.addEventListener('blur', () => {
      if (!on) return;
      // A stray blur while it opens (the window is still becoming the one that takes keys): ask for them again.
      if (performance.now() - openedAt < 300) { cb.onPress?.(); return; }
      const kept = ta.value;
      cb.onLeft?.();
      draft = kept.trim() ? kept : '';
    });
    const w = document.createElement('span'); w.className = 'ab-wave'; w.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 5; i++) { const b = document.createElement('i'); bars.push(b); w.append(b); }
    modelTag = document.createElement('span'); modelTag.className = 'ab-model';
    btn = document.createElement('button'); btn.className = 'ab-btn'; btn.type = 'button';
    btn.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); press(); });
    // A click anywhere else on it takes the keys back while typing (the host makes the overlay the key window first).
    el.addEventListener('pointerdown', (e) => { if (on && e.target !== ta) e.preventDefault(); if (on) cb.onPress?.(); });
    inner.append(tag, said, ta, modelTag, w, btn);
    el.append(inner);
    document.body.append(el);
  };

  const api = {
    get isOpen() { return on; },
    get value() { return ta ? ta.value : ''; },
    get shown() { return shown; },
    onStop: null,
    open({ placeholder = '', value = '', label = '', onKey, onPress, onLeft, onSend } = {}) {
      if (!el) build();
      cb = { onKey, onPress, onLeft, onSend };
      const back = !value && draft;
      ta.value = back ? draft : String(value); ta.placeholder = placeholder || 'Ask Engine to do anything…';
      draft = '';
      if (label) ta.setAttribute('aria-label', label);
      on = true; openedAt = performance.now();
      // Measured (which settles its starting, see-through style) and then shown at once, so it fades in and can
      // take the keys straight away: a hidden field can't be focused.
      paint();
      pick = !!back; // selected once it has the keys: typing replaces it, an arrow key keeps it
      return api;
    },
    // The cursor moved (every sample the host gets). Docked, so only the screen's size matters; kept for the host.
    ptr() {},
    focus() { if (!on) return; ta.focus({ preventScroll: true }); if (pick) { pick = false; ta.select(); } },
    close() {
      if (!el || !on) return;
      on = false; draft = ''; pick = false; cb = {};
      ta.blur(); // what was typed stays while it fades out; the next open clears it
      paint();
    },
    // A voice take: the live words, the mic level, then processing() while the request goes out.
    listen({ placeholder = 'Listening…' } = {}) {
      if (!el) build();
      const h = {
        placeholder, text: '', busy: false, closed: false,
        get open() { return !h.closed; },
        set(t) { h.text = String(t ?? ''); if (voice === h) paint(); return h; },
        level(v) { if (voice === h && !h.busy) wave(+v || 0); return h; },
        processing() { h.busy = true; if (voice === h) { wave(0); paint(); } return h; },
        close() { if (h.closed) return; h.closed = true; if (voice === h) { voice = null; wave(0); paint(); } },
        end() { h.close(); },
      };
      voice = h; wave(0); paint();
      return h;
    },
    // Continuous mode on or off: it stays docked between requests.
    continuous(v) { cont = !!v; if (!el && cont) build(); paint(); },
    get isContinuous() { return cont; },
    // Dictation mode on or off ("start dictating"): only changes what the pill says while it's up.
    dictating(v) { dict = !!v; if (el) paint(); },
    model(name) { modelName = name ? String(name) : ''; if (el) paint(); },
  };
  if (typeof addEventListener === 'function') addEventListener('resize', () => { if (shown) place(); });
  R.askBar = api;
  R.askBarHit = (x, y) => shown && over(x, y);
  // Where it is, as [x, y, w, h] (null when hidden): part of the window's click shape on Linux (host.js).
  R.askBarRect = () => (shown ? [at[0], at[1], size[0], size[1]] : null);
})();
