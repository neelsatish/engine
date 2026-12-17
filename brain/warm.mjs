// Prompt-cache warm-up. Providers keep a conversation's prefix (tools, system prompt, history) cached only for a
// while (OpenAI: about 5 to 30 minutes, Anthropic: up to an hour). The first request after a pause re-reads the whole
// prefix from scratch, which is the slowest call of the day. So when the talk keys go down after such a pause, one
// tiny request with the same prefix goes out while they are still talking, and the real request then reads it from
// the cache.

/** Warm after this long without a model call (ENGINE_WARM_AFTER in ms; 0 turns warm-up off). */
export const WARM_AFTER_MS = process.env.ENGINE_WARM_AFTER ? Number(process.env.ENGINE_WARM_AFTER) : 4 * 60_000;

/** Whether to warm now: there's history to warm, nothing running, and no model call (or warm-up) for `after` ms. */
export function shouldWarm({ now = Date.now(), lastCall = 0, lastWarm = 0, messages = 0, busy = false, after = WARM_AFTER_MS }) {
  if (!(after > 0) || busy || messages < 1) return false;
  return now - Math.max(lastCall, lastWarm) >= after;
}

/** The same tools as the chat sends (same names, words and parameters, so the cached prefix matches), but inert. */
export const inertTools = (tools) => tools.map((t) => ({ ...t, execute: async () => 'Not run: this was a cache warm-up.' }));

/** The words of the warm-up request (it lands after the cached prefix, so it is never reused). */
export const WARM_TEXT = '(Cache warm-up from the app, not from the user: reply with just "ok" and use no tools.)';
