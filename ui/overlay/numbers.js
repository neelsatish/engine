// Numbers on everything clickable ("show numbers"): a small badge at the corner of each button, link, tab and field
// in the window in front, so "click 7" (or just "7") presses that one at once: no model looks for it and nothing
// has to be described. The sidecar reads the controls and their places and does the click (sidekick.mjs, tools.mjs);
// this only draws. Badges take no clicks, and go when one is picked, on "hide numbers", on Esc or after a minute.
//
// API: Engine.numbers.show([{ n, bounds: [x, y, w, h] }])  (screen points, like every helper rectangle)
//      .hide()   .shown
(() => {
  const css = `
    #engine-numbers { position: fixed; inset: 0; pointer-events: none; z-index: 2147482990; overflow: hidden; contain: strict; }
    #engine-numbers .en-badge { position: absolute; min-width: 15px; height: 15px; padding: 0 3.5px; box-sizing: border-box; border-radius: 5px;
      font: 700 10.5px/15px "Segoe UI", system-ui, sans-serif; text-align: center; color: #fff; background: #6d3df2;
      border: 1px solid rgba(255, 255, 255, 0.85); box-shadow: 0 1px 3px rgba(20, 6, 48, 0.6); pointer-events: none;
      font-variant-numeric: tabular-nums; letter-spacing: 0; opacity: 0; animation: en-in 0.12s ease-out forwards; }
    @keyframes en-in { from { opacity: 0; transform: scale(0.7); } to { opacity: 1; transform: scale(1); } }
    @media (prefers-reduced-motion: reduce) { #engine-numbers .en-badge { animation: none; opacity: 1; } }
  `;
  let box = null, styled = false;
  /** Where a badge goes for a control's rectangle (page pixels): on its top-left corner, kept on the page. */
  const place = (x, y, w, h, vw, vh) => {
    if (x + w <= 0 || y + h <= 0 || x >= vw || y >= vh) return null; // on another display, or off this one
    return [Math.max(0, Math.min(vw - 22, x - 5)), Math.max(0, Math.min(vh - 16, y - 6))];
  };
  function hide() { box?.remove(); box = null; }
  function show(items) {
    hide();
    if (!Array.isArray(items) || !items.length) return 0;
    if (!styled) { const s = document.createElement('style'); s.textContent = css; document.head.append(s); styled = true; }
    const o = Engine.origin ?? { x: 0, y: 0 };
    box = document.createElement('div'); box.id = 'engine-numbers'; box.setAttribute('aria-hidden', 'true');
    let drawn = 0;
    for (const it of items) {
      const b = it?.bounds;
      if (!Array.isArray(b) || b.length !== 4 || !b.every(Number.isFinite)) continue;
      const at = place(b[0] - o.x, b[1] - o.y, b[2], b[3], innerWidth, innerHeight);
      if (!at) continue;
      const el = document.createElement('span'); el.className = 'en-badge'; el.textContent = String(it.n);
      el.style.left = `${at[0]}px`; el.style.top = `${at[1]}px`;
      box.append(el); drawn++;
    }
    if (!drawn) { box = null; return 0; }
    document.body.append(box);
    return drawn;
  }
  Engine.numbers = { show, hide, place, get shown() { return !!box; } };
})();
