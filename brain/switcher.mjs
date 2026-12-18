// "Switch to X": which open thing is meant, and bringing it forward. Until now only the windows showing on screen
// were looked at, so a window minimised to the taskbar or a browser tab behind another one was "not open": the
// request fell to a model, which usually opened the app or the site a second time. Looked for here, in this order:
//   1. a window whose app name and title have every word said: the ones on screen front to back, then the minimised
//      ones (the hands helper's `windows all`),
//   2. a browser tab whose title has every word (the helper's `tabs`: read from each browser's own tab strip),
//   3. the one window or tab whose name sounds like what was said ("Discard" is Discord; soundalike.mjs),
//   4. unless every word is needed (all), the window on screen with the most of the words, as before.
// Windows only for 1's minimised windows and for 2 (the Mac helper has neither command); the rest works anywhere.
import { pickWindow, windowsWith } from './operator.mjs';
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

/** One name for a window or a tab of one, to tell which have been brought forward already. */
export const openKey = ({ w, tab }) => (tab ? `t:${w.id}:${tab}` : `w:${w.id}`);
/**
 * "The other one" after a switch: everything open that has every one of `words` (windows on screen front to back,
 * then minimised ones, then browser tabs; a window's selected tab is that window, not a second thing), and of those
 * the next to bring forward. tried: the keys (openKey) of the ones shown so far, oldest first; the last is the one
 * in front now. → { w, tab?, key, tried } with the tried list to keep for the next time, or null when there is no
 * other. After the last one it goes round again, starting with the one shown longest ago.
 */
export async function otherOpen(hands, words, tried = [], { platform = process.platform } = {}) {
  const win = platform === 'win32';
  const list = (await (win ? hands('windows', 'all') : hands('windows')))?.windows ?? [];
  const found = windowsWith(list, words).map((w) => ({ w }));
  const have = new Set(found.map(openKey));
  const tabs = win ? ((await within(Promise.resolve(hands('tabs')).catch(() => null), TABS_WITHIN_MS))?.tabs ?? []).map(tabAsWindow) : [];
  for (const t of windowsWith(tabs, words)) {
    if (t.selected && have.has(`w:${t.id}`)) continue;
    const c = { w: t, tab: t.tab };
    if (!have.has(openKey(c))) { have.add(openKey(c)); found.push(c); }
  }
  // A tab brought forward earlier is by now its window's selected tab: the same thing as that window.
  const shows = new Map(tabs.filter((t) => t.selected).map((t) => [`t:${t.id}:${t.tab}`, `w:${t.id}`]));
  // (Named twice after that: its latest place in the order counts.)
  tried = [...new Set(tried.map((k) => (shows.has(k) && have.has(shows.get(k)) ? shows.get(k) : k)).reverse())].reverse();
  const now = tried.at(-1);
  const fresh = found.find((c) => !tried.includes(openKey(c)));
  if (fresh) return { ...fresh, key: openKey(fresh), tried: [...tried, openKey(fresh)] };
  // All of them have had a turn: the one shown longest ago that is still open, never the one in front now.
  for (const k of tried) {
    if (k === now) continue;
    const c = found.find((x) => openKey(x) === k);
    if (c) return { ...c, key: k, tried: [...tried.filter((x) => x !== k), k] };
  }
  return null;
}

/** Brings what findOpen found to the front (Windows: the helper waits until it is, and fails if it didn't come). */
export const bringForward = (hands, { w, tab }) => (tab ? hands('raise', `window:${w.id}`, 'tab', tab) : hands('raise', `window:${w.id}`));

/** What was brought forward, in a sentence; said: the words asked for, added when they were matched by sound. */
export function forwardNote({ w, tab, heard }, said = '') {
  const title = String(tab ?? w.title ?? '').slice(0, 80);
  return `Brought ${w.app}${title ? ` — ${title}` : ''} to the front.${heard && said ? ` (Heard "${String(said).slice(0, 60)}"; took it as ${heard}.)` : ''}`;
}
