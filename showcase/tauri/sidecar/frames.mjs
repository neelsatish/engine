// Change-gated screenshots: a picture of a window or the screen is sent to the model only when it changed. Asking
// again for the same window in the same request, with nothing on it moved, gets a line saying so instead of the same
// picture again: no upload, no extra input tokens, and the model learns at once that its last step changed nothing.
// The same idea as Freefall's change-gated frames (github.com/walidboulanouar/freefall, MIT), kept strict here: the
// helpers' JPEG encoders are deterministic, so identical pixels give identical bytes, and any change at all (a ticked
// box, a blinking caret, a clock) counts as changed and is sent.
import { createHash } from 'node:crypto';

export const SAME_FOR_MS = 90_000; // an older picture may have been trimmed from what the model still sees

export function createFrameGate({ now = () => Date.now() } = {}) {
  let last = null; // { key, turn, hash, bounds, at }
  return {
    /** True when this picture is the same as the last one of the same target in the same request. Remembers it. */
    unchanged({ key, turn, data, bounds }) {
      const hash = createHash('sha256').update(data).digest('hex');
      const b = JSON.stringify(bounds ?? null), t = now();
      const same = !!last && last.key === key && last.turn === turn && last.hash === hash && last.bounds === b && t - last.at < SAME_FOR_MS;
      // The time stays that of the picture the model has, so "unchanged" never outlives it.
      last = same ? last : { key, turn, hash, bounds: b, at: t };
      return same;
    },
    reset() { last = null; },
  };
}
