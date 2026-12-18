// When an update may install by itself (sidekick.mjs maybeAutoInstall): only when the restart interrupts nothing.
//  - 'start': Engine started a moment ago and nothing has been asked of it yet (it opens with the computer; a
//    restart now costs a few seconds nobody is waiting on).
//  - 'idle': Engine has been left alone for a few minutes AND nobody has touched the keyboard or mouse for a minute
//    (awayMs: the hands helper's idle clock; unknown means no).
// Anything else: not now. The caller checks that nothing is running or waiting first.
export const UPDATE_QUIET_MS = 3 * 60_000, UPDATE_AWAY_MS = 60_000, UPDATE_START_MS = 3 * 60_000;
// An install that started by itself is tried at most UPDATE_TRIES times per version, UPDATE_RETRY_MS apart. The count
// is kept in the settings (config.autoTried), not in memory: an install that "works", restarts Engine and leaves the
// old version in place would otherwise start again on every launch, for ever.
export const UPDATE_RETRY_MS = 60 * 60_000, UPDATE_TRIES = 3;

const triesOf = (tried, version) => (tried && String(tried.version) === String(version) && Number.isFinite(tried.n) && tried.n > 0 ? tried.n : 0);
/** tried: { version, at, n } from the settings (or nothing). May this version be installed by itself now? */
export function mayTry(tried, version, now) {
  const n = triesOf(tried, version);
  if (!n) return true;
  if (n >= UPDATE_TRIES) return false;
  const at = Number(tried.at);
  // A clock set back must not lock it out for good: a time in the future counts as long ago.
  return !Number.isFinite(at) || at > now || now - at >= UPDATE_RETRY_MS;
}
/** The record to save as a try starts. */
export const triedNow = (tried, version, now) => ({ version: String(version), at: now, n: triesOf(tried, version) + 1 });
/** No more tries left for this version: the tray's Install and Restart (or the download page) is what's left. */
export const triesSpent = (tried, version) => triesOf(tried, version) >= UPDATE_TRIES;

/** usedAt: when Engine was last asked something (0: not since it started). → 'start' | 'idle' | null. */
export function updateMoment({ now, startedAt, usedAt = 0, awayMs = null }) {
  if (!usedAt && now - startedAt < UPDATE_START_MS) return 'start';
  if (quietLongEnough({ now, startedAt, usedAt }) && Number.isFinite(awayMs) && awayMs >= UPDATE_AWAY_MS) return 'idle';
  return null;
}
/** Engine itself has been left alone long enough to be worth asking the helper whether anyone is at the computer. */
export const quietLongEnough = ({ now, startedAt, usedAt = 0 }) => now - Math.max(usedAt, startedAt) >= UPDATE_QUIET_MS;
