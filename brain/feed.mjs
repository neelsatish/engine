// The screen feed's newest frame (hands-win feed.rs): while it's on, the helper looks at the front window about every
// 400 ms and sends a frame when it changed, and a beat every time it looked. A frame is current while the last beat
// is recent and was of the same window: then a request's first look uses it instead of capturing (no wait), and a
// Live call gets each new one pushed in, the nearest Engine has to Skydive's live video of the desktop.

export const FRESH_MS = 1200;

export function createFeed({ now = () => Date.now() } = {}) {
  let frame = null, beat = null;
  const listeners = new Set();
  return {
    /** A helper event: { ev: 'frame', file, window, pixels, at } or { ev: 'beat', win, at }. True if it was one. */
    event(e) {
      if (e?.ev === 'frame' && typeof e.file === 'string' && Array.isArray(e.pixels)) {
        frame = { file: e.file, window: e.window ?? null, pixels: e.pixels, at: now() };
        beat = { win: e.window?.id ?? null, at: now() };
        for (const fn of listeners) { try { fn(frame); } catch { /* a listener's fault */ } }
        return true;
      }
      if (e?.ev === 'beat') { beat = { win: e.win ?? null, at: now() }; return true; }
      return false;
    },
    /** The newest frame when it still shows the front window as it is now, else null. */
    fresh() {
      if (!frame || !beat || now() - beat.at > FRESH_MS) return null;
      return beat.win === (frame.window?.id ?? null) ? frame : null;
    },
    onFrame(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    reset() { frame = null; beat = null; },
  };
}
