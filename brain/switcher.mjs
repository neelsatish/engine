// "Switch to X": which open thing is meant, and bringing it forward. Until now only the windows showing on screen
// were looked at, so a window minimised to the taskbar or a browser tab behind another one was "not open": the
// request fell to a model, which usually opened the app or the site a second time. Looked for here, in this order:
//   1. a window whose app name and title have every word said: the ones on screen front to back, then the minimised
//      ones (the hands helper's `windows all`),
//   2. a browser tab whose title has every word (the helper's `tabs`: read from each browser's own tab strip),
//   3. the one window or tab whose name sounds like what was said ("Discard" is Discord; soundalike.mjs),
//   4. unless every word is needed (all), the window on screen with the most of the words, as before.
// Windows only for 1's minimised windows and for 2 (the Mac helper has neither command); the rest works anywhere.
import { pickWindow } from './operator.mjs';
import { soundPick } from './soundalike.mjs';

const TABS_WITHIN_MS = 1500;
const within = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(() => r(null), ms))]);
// A tab as pickWindow reads a window: its browser's name and the tab's title.
const tabAsWindow = (t) => ({ id: t.window, app: t.app ?? '', title: t.tab ?? '', tab: String(t.tab ?? ''), ...(t.min ? { min: true } : {}), ...(t.selected ? { selected: true } : {}) });

/**
 * What `words` names among what's open: { w, tab?, heard?, list }. w: the window ({ id, app, title, min? }), or null
 * when nothing fits; tab: the tab's title when it's a tab of that window; heard: the name the words were taken as when
 * it was matched by sound; list: the windows (for an error that says what is open). hands: the helper, as tools.mjs
 * calls it. Throws only when the window list itself can't be read.
 */
export async function findOpen(hands, words, { all = false, platform = process.platform } = {}) {
  const win = platform === 'win32';
  const list = (await (win ? hands('windows', 'all') : hands('windows')))?.windows ?? [];
  const exact = pickWindow(list, words, { all: true });
  if (exact) return { w: exact, list };
  const tabs = win ? ((await within(Promise.resolve(hands('tabs')).catch(() => null), TABS_WITHIN_MS))?.tabs ?? []).map(tabAsWindow) : [];
  const tab = pickWindow(tabs, words, { all: true });
  if (tab) return { w: tab, tab: tab.tab, list };
  const near = soundPick(words, [...list, ...tabs], (x) => `${x.app ?? ''} ${x.title ?? ''}`);
  if (near) return { w: near.item, ...(near.item.tab ? { tab: near.item.tab } : {}), heard: near.as, list };
  // Not minimised ones here: a loose match is a guess, and a guess shouldn't pull a window up from the taskbar.
  const loose = all ? null : pickWindow(list.filter((w) => !w.min), words);
  return { w: loose ?? null, list };
}

/** Brings what findOpen found to the front (Windows: the helper waits until it is, and fails if it didn't come). */
export const bringForward = (hands, { w, tab }) => (tab ? hands('raise', `window:${w.id}`, 'tab', tab) : hands('raise', `window:${w.id}`));

/** What was brought forward, in a sentence; said: the words asked for, added when they were matched by sound. */
export function forwardNote({ w, tab, heard }, said = '') {
  const title = String(tab ?? w.title ?? '').slice(0, 80);
  return `Brought ${w.app}${title ? ` — ${title}` : ''} to the front.${heard && said ? ` (Heard "${String(said).slice(0, 60)}"; took it as ${heard}.)` : ''}`;
}
