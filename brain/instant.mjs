// Instant commands: a small English grammar matched before any model call, so "scroll down", "next tab" or
// "open Spotify" happens at once instead of after a model round trip. Ported in spirit from Freefall's instant.py
// (github.com/walidboulanouar/freefall, MIT, Copyright (c) 2026 Freefall contributors; see THIRD_PARTY_NOTICES.md).
//
//   scroll up|down [N times | a little | a lot | more]     act_in_app scroll (N wheel notches, default 5)
//   scroll up|down [half a | a | N] page(s) · page up|down  act_in_app key pageup/pagedown (half a page: 3 notches)
//   scroll to the top|bottom                               act_in_app scroll to_end
//   next tab · previous tab · switch tabs                  ctrl+tab · ctrl+shift+tab
//   go to tab 3 · close this tab · reopen the closed tab   ctrl+3 · ctrl+w · ctrl+shift+t (browser only)
//   alt tab · switch back · go back to the last app         alt+tab
//   snap this window left · move it to my other monitor   win+left/right · win+shift+right (Windows)
//   maximize · minimize · restore this window              hands winstate on the front window (Windows)
//   switch to YouTube · bring up Spotify · focus on Claude  the open window with those words, raised (Windows)
//   reset the zoom · zoom to 100%                           cmd+0
//   play · pause the video · resume the music · next song   media: k/m/f/shift+n/j/l on YouTube; else sent by name to
//                                                          the app that's playing (Windows), else the media keys
//   what song is this · what's playing                     the title and artist Windows reports (Windows)
//   undo that file change · put that file back             the file Engine last overwrote, as it was before
//   mute the video · full screen · skip ahead · rewind     (YouTube only; anything else goes to the model)
//   volume up · turn it down a bit · louder                the PC's volume keys (Windows)
//   show the desktop · minimize everything                 win+d · win+m (Windows)
//   select all · paste · redo                              cmd+a · cmd+v · ctrl+y
//   zoom in · zoom out · undo                              cmd+= · cmd+- · cmd+z (ctrl off macOS)
//   go back · go forward · reload · new tab · find         browser only (the front app must be a browser)
//   press <keys>                                           act_in_app key ("press control shift t")
//   open <app or site>                                     the open tool ("open Spotify", "open youtube.com")
//   again · a little more · one more                       the last scroll again, within 15 s of it
//   GPU mode on|off · turn on|off GPU mode · GPU status       the on-device pointer (gpupoint.mjs), and what uses VRAM
//   click|tap <thing> · press the <thing> button            act_in_app click_on, found by the on-device pointer
//   show numbers · number everything · hide numbers          a number on each thing to click in the front window
//   click 7 · number 12 · seven                              that one, while the numbers show (Windows)
//   like|subscribe to|share|save this video (post, song…)   the same, for that button (only while GPU mode is on)
//   the other one · not that one · no, the other one        the next window, tab or place that fits the last "switch
//                                                          to X" or "click X" (within 45 s of it)
//   what can I say · show commands                          the list of these, in the panel (saythis.mjs)
//
// Anything else, including a phrase that only starts like one of these ("open the settings and turn on dark mode",
// "scroll down to the pricing"), returns null and goes to the model as before. The commands run through the same
// tools (and so the same safety checks and the Allow File Edits & Commands switch) as a model's calls would.

import { stripLead, stripTail } from './phrase.mjs';

export const REPEAT_MS = 15_000;
const DEFAULT_NOTCHES = 5;
const MAX_NOTCHES = 30;
const MAX_PAGES = 10;
const MAX_OPEN_CHARS = 60;

// "GPU", "G.P.U.", with "mode" or "pointer" after it or not.
const GPU = 'g\\.?\\s?p\\.?\\s?u\\.?(?:\\s+(?:mode|pointer))?';
const MAX_POINT_CHARS = 70;
// A click that's really several steps ("click Save and close it") is the model's.
const STEPS = /\b(and|then|after|before|until|while|if|so)\b|[,;:!?]/i;
// Words that make a phrase a task for the model rather than an instant command.
const TASKY = /\b(and|then|in|into|on|onto|to|with|for|from|at|about|after|before|until|so|that|which|if|while|when)\b|[,;:!?]/i;
const ARTICLE = /^(a|an|the|my|some|this|that|these|those|his|her|their|our|your|new)\b/i;
const OPEN_NAME = /^[\w .'&+~/-]+$/;
const NUM = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const num = (w) => (w == null ? null : /^\d+$/.test(w) ? Number(w) : NUM[w.toLowerCase()] ?? null);

export const BROWSERS = new Set(['chrome', 'google chrome', 'msedge', 'edge', 'microsoft edge', 'brave', 'brave browser', 'firefox',
  'opera', 'vivaldi', 'chromium', 'arc', 'zen', 'zen browser', 'librewolf', 'waterfox', 'floorp', 'thorium', 'safari', 'orion', 'dia', 'comet']);
/** Is the front window (hands' `front`: { app, exe?, url? }) a web browser? A page address means yes. */
export const isBrowserFront = (f) => !!f && (!!f.url || [f.exe, f.app].some((n) => BROWSERS.has(String(n ?? '').toLowerCase().replace(/\.exe$/, ''))));

const ORD = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8 };
const MEDIA = '(?:video|music|song|track|it|this|that|playback|audio|podcast|movie|show|episode|stream|youtube|spotify|clip)';
/** YouTube (not YouTube Music, which has other keys) in the front window? front: hands' `front` ({ url?, title? }). */
export const isYouTubeFront = (f) => !!f && !/music\.youtube/i.test(f.url ?? '') && (/(^|\.|\/)(youtube\.com|youtu\.be)/i.test(f.url ?? '') || / - YouTube(?: - |$)/.test(f.title ?? ''));
/**
 * A media command ({ media } from instantCommand) as keys for the front window, or null (the model does it).
 * YouTube's own keys when it's in front (exact: they act on that video); the system media keys otherwise (they go to
 * whatever is playing: another tab, Spotify).
 */
export function mediaSteps(kind, front) {
  const yt = isYouTubeFront(front);
  const k = (key, label) => ({ steps: [{ do: 'key', key }], label });
  switch (kind) {
    case 'play': return yt ? k('k', 'played the video') : k('playpause', 'pressed play');
    case 'pause': return yt ? k('k', 'paused the video') : k('playpause', 'pressed pause');
    case 'next': return yt ? k('shift+n', 'went to the next video') : k('nexttrack', 'skipped to the next track');
    case 'previous': return k('prevtrack', 'went to the previous track');
    case 'mute': return yt ? k('m', 'toggled the video\'s sound') : null;
    case 'fullscreen': return yt ? k('f', 'toggled full screen') : null;
    case 'ahead': return yt ? k('l', 'skipped ahead 10 seconds') : null;
    case 'back': return yt ? k('j', 'went back 10 seconds') : null;
    default: return null;
  }
}
/** The media commands Windows can send to the playing app by name (the hands helper's `media`), not as a toggle. */
export const SESSION_MEDIA = new Set(['play', 'pause', 'next', 'previous']);
const playingWhat = (s) => {
  const title = String(s?.title ?? '').trim().slice(0, 80), artist = String(s?.artist ?? '').trim().slice(0, 60), app = String(s?.app ?? '').trim().slice(0, 40);
  if (title) return `"${title.replace(/"/g, "'")}"${artist ? ` by ${artist}` : ''}${app ? ` in ${app}` : ''}`;
  return app || 'it';
};
/**
 * What the helper's `media <kind>` did ({ was, did, to, sessions }), as the instant command's label; null when it
 * reached nothing it could tell about (no app has a media session, or the app didn't take the command): then the
 * media key is pressed, as before. "Pause" with nothing playing presses nothing: the key would start playback.
 */
export function mediaSaid(kind, r) {
  if (!r?.ok || !Array.isArray(r.sessions) || !r.sessions.length) return null;
  const to = Array.isArray(r.to) ? r.to[0] : null;
  if (kind === 'pause') {
    if (r.did > 0) return `paused ${playingWhat(to)}`;
    return r.was === 'playing' ? null : 'left it paused (nothing was playing)';
  }
  if (kind === 'play') {
    if (r.did > 0) return `played ${playingWhat(to)}`;
    return r.was === 'playing' ? `left ${playingWhat(r.sessions.find((x) => x?.status === 'playing'))} playing (it already was)` : null;
  }
  if (kind === 'next') return r.did > 0 ? 'skipped to the next track' : null;
  if (kind === 'previous') return r.did > 0 ? 'went to the previous track' : null;
  return null;
}
/** "What song is this?": the helper's `media` as a sentence, or null when it couldn't be asked. */
export function nowPlayingText(r) {
  if (!r?.ok || !Array.isArray(r.sessions)) return null;
  const named = r.sessions.filter((x) => String(x?.title ?? '').trim());
  const s = named.find((x) => x.status === 'playing') ?? (r.sessions.some((x) => x?.status === 'playing') ? null : named.find((x) => x.current) ?? named[0]);
  if (!s) return r.sessions.some((x) => x?.status === 'playing') ? "Something is playing, but its app doesn't say what." : 'Nothing is playing right now.';
  const what = playingWhat(s);
  return s.status === 'playing' ? `That's ${what}.` : `Nothing is playing. The last thing was ${what}, paused.`;
}
/** From the front window's controls: 'playing' (a "Pause (k)" button shows), 'paused' ("Play (k)"), or null. */
export function mediaState(controls) {
  for (const c of controls ?? []) {
    const l = String(c?.label ?? '');
    if (/^Pause\b.*\(k\)$/i.test(l)) return 'playing';
    if (/^Play\b.*\(k\)$/i.test(l)) return 'paused';
  }
  return null;
}

/** The words as a person said them, without politeness, punctuation at the end or extra spaces. */
export function cleanPhrase(text) {
  return stripTail(stripLead(text));
}

// One system key, never a percentage, an app name or a sequence. The quiet
// gate uses the raw transcript so a qualifier cannot be stripped there.
export function systemVolumeStep(text) {
  const match = /^turn (?:(?:the )?system volume (up|down)|(up|down) (?:the )?system volume) (?:by )?(?:one|1) notch[.!]?$/i.exec(text);
  return (match?.[1] ?? match?.[2])?.toLowerCase();
}

const MODS = { ctrl: 'ctrl', control: 'ctrl', cmd: 'cmd', command: 'cmd', alt: 'alt', option: 'alt', opt: 'alt', shift: 'shift', win: 'win', windows: 'win' };
const KEYS = new Set(['enter', 'return', 'tab', 'space', 'escape', 'esc', 'backspace', 'delete', 'home', 'end', 'pageup', 'pagedown',
  'up', 'down', 'left', 'right', 'insert']);
/** "control shift T", "Ctrl+Shift+T", "page down", "F5" → "ctrl+shift+t", or null when it isn't a key chord. */
export function parseKeys(words) {
  const t = String(words).toLowerCase().replace(/\bpage\s+(up|down)\b/g, 'page$1').replace(/\s+plus\s+/g, '+').replace(/\bthe\s+/g, '').replace(/\s+(?:key|button)$/, '').trim();
  const parts = t.split(/\s*\+\s*|\s+/).filter(Boolean);
  if (!parts.length || parts.length > 4) return null;
  const key = parts.at(-1), mods = parts.slice(0, -1);
  if (!mods.every((m) => MODS[m])) return null;
  const k = key;
  if (!(/^[a-z0-9]$/.test(k) || /^f([1-9]|1[0-2])$/.test(k) || KEYS.has(k))) return null;
  return [...new Set(mods.map((m) => MODS[m])), k].join('+');
}

// Numbers said while they show on screen. The recogniser also writes 2, 4 and 8 as the words they sound like.
const UNITS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14,
  fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const SOUNDS_LIKE = { to: 2, too: 2, for: 4, fore: 4, ate: 8, won: 1, tree: 3, sex: 6, nein: 9 };
export const MAX_NUMBER = 199;
/** "7", "seven", "twenty one", "one hundred and five", "for" → the number (1 to MAX_NUMBER), or null. */
export function spokenNumber(words) {
  const t = String(words ?? '').toLowerCase().replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
  if (/^\d{1,3}$/.test(t)) { const n = Number(t); return n >= 1 && n <= MAX_NUMBER ? n : null; }
  if (Object.hasOwn(SOUNDS_LIKE, t)) return SOUNDS_LIKE[t];
  let rest = t, n = 0;
  const hundred = /^(?:a|one)\s+hundred(?:\s+and)?(?:\s+|$)/.exec(rest);
  if (hundred) { n = 100; rest = rest.slice(hundred[0].length).trim(); if (!rest) return n; }
  const parts = rest.split(' ');
  if (parts.length === 1 && Object.hasOwn(UNITS, parts[0])) n += UNITS[parts[0]];
  else if (parts.length === 1 && Object.hasOwn(TENS, parts[0])) n += TENS[parts[0]];
  else if (parts.length === 2 && Object.hasOwn(TENS, parts[0]) && UNITS[parts[1]] < 10) n += TENS[parts[0]] + UNITS[parts[1]];
  else return null;
  return n >= 1 && n <= MAX_NUMBER ? n : null;
}

/**
 * The instant command for what they said, or null (the model answers). → { steps } (act_in_app on the front window),
 * { open } (the open tool), { window } (min/max/restore), { switchTo } (an open window, by words) or { media }, with
 * label (past tense, for the note the model gets next time), browserOnly, scroll (to repeat) and aside ('screen': it
 * may run beside a question being answered, see asideOk). `last` is the previous instant command and when it ran.
 * { numbers: 'show' | 'hide' } puts a number on everything clickable, and while they show (numbers: true) a number
 * said is { pick: n }: a click on that one.
 */
export function instantCommand(text, { platform = process.platform, last = null, now = Date.now(), numbers = false } = {}) {
  const t = cleanPhrase(text);
  if (!t || t.length > 80) return null;
  const mac = platform === 'darwin';
  const key = (k, label, browserOnly = false) => ({ steps: [{ do: 'key', key: k }], label, browserOnly });
  const point = (what, label) => ({ steps: [{ do: 'click_on', what }], label, needsGpu: true, browserOnly: false });
  // One thing to click, described; not a pronoun ("click it": the model knows what "it" is) and not a task in steps.
  const pointAt = (raw) => {
    const what = raw.trim();
    if (!what || what.length > MAX_POINT_CHARS || STEPS.test(what) || /^(?:it|that|this|them|there|here|one|something|anything|everything|me|that one|this one)$/i.test(what)) return null;
    // Words as they'd appear on screen ("Timeout", "Sign in"): clicked by those words first (no GPU needed), and
    // the pointer only if they aren't found. "the like button" is a description: the pointer straight away.
    const words = !ARTICLE.test(what) && !/\b(button|icon|link|tab|toggle|switch|checkbox|arrow|thumbnail|logo|image|picture)$/i.test(what) && what.split(/\s+/).length <= 4;
    return { ...point(what, `clicked ${what}`), ...(words ? { words: what } : {}) };
  };
  // aside: 'screen' marks a command that only moves what's shown (scrolling, a window's place, which window is in
  // front). It may go at once while a question is being answered, instead of waiting for the answer to end.
  const scroll = (direction, amount, label) => ({ steps: [{ do: 'scroll', direction, amount }], label, scroll: { direction, amount }, aside: 'screen' });
  let m;

  // Numbers on everything clickable (the words Windows' own Voice Access uses). While they show, a number is a click
  // on that one: "click 7", "number 7", "press seven" or just "7", ahead of the key and click rules below.
  if (!mac) {
    if (/^(?:show|display|put\s+up|bring\s+up|give\s+me)\s+(?:me\s+)?(?:the\s+)?numbers$|^number\s+(?:everything|it\s+all|the\s+(?:screen|window|page|buttons|links))$|^numbers(?:\s+on)?$/i.test(t)) {
      return { numbers: 'show', label: 'put numbers on what can be clicked', browserOnly: false };
    }
    if (/^(?:hide|clear|remove|close|cancel|dismiss)\s+(?:the\s+)?numbers$|^numbers\s+off$|^no\s+numbers$/i.test(t)) return { numbers: 'hide', label: 'hid the numbers', browserOnly: false };
    if (numbers && (m = /^(?:(click|tap|press|hit|select|choose|pick|open)\s+(?:on\s+)?)?(?:(number)\s+)?(.+)$/i.exec(t))) {
      const n = spokenNumber(m[3]);
      if (n) return { pick: n, label: `clicked number ${n}`, browserOnly: false };
    }
  }

  // "What can I say?": the list of these commands, in the panel (saythis.mjs). A question about Engine in general
  // ("what can you do") is the model's.
  if (/^(?:what\s+can\s+i\s+say(?:\s+(?:here|now|to\s+you))?|what\s+(?:are\s+)?(?:the|your|my)\s+(?:voice\s+|instant\s+|quick\s+)?commands|what\s+(?:voice\s+|instant\s+|quick\s+)?commands\s+(?:are\s+there|do\s+you\s+(?:have|know|take|understand)|can\s+i\s+(?:use|say))|(?:show|list)\s+(?:me\s+)?(?:the\s+|your\s+|all\s+the\s+|all\s+your\s+)?(?:voice\s+|instant\s+|quick\s+)?commands?(?:\s+list)?|(?:voice\s+)?commands?\s+list)$/i.test(t)) {
    return { help: true, label: 'opened the list of things to say', browserOnly: false };
  }
  // "The other one": the last "switch to X" or "click X" took the wrong one of several. Which is next is worked out
  // when it runs (switcher.mjs otherOpen, tools.mjs otherPlace); nothing to go on: the model takes it as before.
  if (/^(?:(?:no+|nope|nah|wait|sorry|oops)[,\s]+)*(?:not\s+(?:that|this)\s+one|(?:i\s+(?:meant|mean|want|wanted)\s+)?the\s+other\s+one|(?:try\s+)?the\s+other\s+one|(?:that(?:'s|\s+is)\s+)?the\s+wrong\s+one|wrong\s+one)$/i.test(t)) {
    return { other: true, label: 'went to the other one', browserOnly: false };
  }
  // Again: the last scroll, within a moment of it.
  if (/^(?:again|(?:a\s+)?(?:little|bit)\s+more|a\s+bit\s+more|(?:one|some)\s+more|more|keep\s+going)$/i.test(t)) {
    if (!last?.cmd?.scroll || now - last.at > REPEAT_MS) return null;
    const half = /little|bit/i.test(t);
    const { direction, amount } = last.cmd.scroll;
    const a = half ? Math.max(1, Math.round(amount / 2)) : amount;
    return scroll(direction, a, `scrolled ${direction} again`);
  }
  // The singular form also needs the checked, bounded wheel path.
  if (platform === 'win32' && !/[?…]|\.\./.test(text) && (m = /^scroll (up|down) (?:by )?(?:one|1|a) notch$/i.exec(t))) {
    const dir = m[1].toLowerCase();
    return scroll(dir, 1, `scrolled ${dir}`);
  }
  // Scroll by notches.
  if ((m = /^scroll\s+(up|down)(?:\s+(?:by\s+)?(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)(?:\s+(?:times|notches|steps|lines))?|\s+(a\s+(?:little\s+)?bit|a\s+little|a\s+lot|more|some))?$/i.exec(t))) {
    const dir = m[1].toLowerCase();
    const n = m[2] ? num(m[2]) : m[3] ? (/lot/i.test(m[3]) ? 15 : /little|bit/i.test(m[3]) ? 2 : DEFAULT_NOTCHES) : DEFAULT_NOTCHES;
    return scroll(dir, Math.min(MAX_NOTCHES, Math.max(1, n)), `scrolled ${dir}`);
  }
  // Scroll by pages.
  if ((m = /^(?:scroll|go|move)\s+(up|down)\s+(?:by\s+)?(?:(half)\s+(?:a\s+|of\s+a\s+)?|(a|an|one|two|three|four|five|\d{1,2})\s+(?:full\s+|whole\s+)?)(?:page|screen)s?$/i.exec(t))) {
    const dir = m[1].toLowerCase();
    if (m[2]) return scroll(dir, 3, `scrolled ${dir} half a page`);
    const pages = Math.min(MAX_PAGES, Math.max(1, num(m[3]) ?? 1));
    return { steps: Array.from({ length: pages }, () => ({ do: 'key', key: `page${dir}` })), label: `went ${dir} ${pages === 1 ? 'a page' : `${pages} pages`}`, browserOnly: false, aside: 'screen' };
  }
  if ((m = /^page\s+(up|down)$/i.exec(t))) return { ...key(`page${m[1].toLowerCase()}`, `went ${m[1].toLowerCase()} a page`), aside: 'screen' };
  if ((m = /^(?:scroll|go|jump)\s+(?:all\s+the\s+way\s+)?(?:to\s+|up\s+to\s+|down\s+to\s+)?the\s+(top|bottom)(?:\s+of\s+(?:the|this)\s+page)?$/i.exec(t))) {
    const dir = m[1].toLowerCase() === 'top' ? 'up' : 'down';
    return { steps: [{ do: 'scroll', direction: dir, to_end: true }], label: `scrolled to the ${m[1].toLowerCase()}`, browserOnly: false, aside: 'screen' };
  }
  if ((m = /^scroll\s+(?:all\s+the\s+way|right)\s+(up|down)$/i.exec(t))) {
    const dir = m[1].toLowerCase();
    return { steps: [{ do: 'scroll', direction: dir, to_end: true }], label: `scrolled to the ${dir === 'up' ? 'top' : 'bottom'}`, browserOnly: false, aside: 'screen' };
  }
  // The PC's own volume, by its keys (2 % a press): whatever is in front.
  if (!mac) {
    // Exactly one Windows volume key. App volume, percentages and compound requests stay out.
    const dir = platform === 'win32' && !/[?…]|\.\./.test(text) && systemVolumeStep(t);
    if (dir) {
      return key('volume' + dir, 'turned the system volume ' + dir + ' one notch');
    }
    const SOME = String.raw`(?:\s+(a\s+(?:little|tiny)(?:\s+bit)?|a\s+bit|a\s+lot|way|some|more))?`;
    m = new RegExp(String.raw`^(?:(?:turn|put|bring)\s+(?:the\s+|my\s+)?(?:volume|sound|audio|music|it|this|that)\s+(?<a>up|down)|turn\s+(?<b>up|down)\s+(?:the\s+|my\s+)?(?:volume|sound|audio|music)|volume\s+(?<c>up|down)|(?:make\s+(?:it|this|that|the\s+(?:music|sound|video))\s+)(?<d>louder|quieter)|(?<e>louder|quieter))${SOME}$`, 'i').exec(t)
      ?? new RegExp(String.raw`^(?:make\s+(?:it|this|that|the\s+(?:music|sound|video))\s+)?(a\s+(?:little|tiny)(?:\s+bit)?|a\s+bit|a\s+lot|way)\s+(?<e>louder|quieter)$`, 'i').exec(t);
    if (m) {
      const g = m.groups, up = /up|louder/i.test(g.a ?? g.b ?? g.c ?? g.d ?? g.e), much = [...m].slice(1).find((x) => /^(?:a\s|way)/i.test(x ?? '')) ?? '';
      const presses = /lot|way/i.test(much) ? 10 : much ? 2 : 5;
      return { steps: [{ do: 'key', key: up ? 'volumeup' : 'volumedown', times: presses }], label: `turned the volume ${up ? 'up' : 'down'}`, browserOnly: false };
    }
    if (/^mute\s+(?:the\s+|my\s+)?(?:computer|pc|laptop|volume|everything)$/i.test(t)) return key('volumemute', 'muted the computer');
    if (/^(?:show|go\s+to)\s+(?:me\s+)?(?:the\s+|my\s+)?desktop$/i.test(t)) return key('win+d', 'showed the desktop');
    if (/^(?:minimi[sz]e|hide)\s+(?:everything|all(?:\s+(?:of\s+)?(?:the\s+|my\s+)?windows)?|(?:all\s+)?(?:the\s+|my\s+)windows)$/i.test(t)) return key('win+m', 'minimised every window');
  }
  // Editing keys that mean the same everywhere. Not copy: "copy this" may be what's under the mouse.
  if (/^select\s+(?:all(?:\s+(?:of\s+)?(?:it|this|that|the\s+text))?|everything)$/i.test(t)) return key('cmd+a', 'selected everything');
  if (/^paste(?:\s+(?:it|that|this))?(?:\s+(?:here|in\s+here|in\s+there|there))?$/i.test(t)) return key('cmd+v', 'pasted');
  if (/^redo(?:\s+(?:that|it|this))?$/i.test(t)) return key(mac ? 'cmd+shift+z' : 'ctrl+y', 'redid the last change');
  // Tabs, zoom, undo: one key chord.
  if ((m = /^(?:(?:go|switch)\s+to\s+)?(?:the\s+)?(next|previous|prev|last)\s+tab$/i.exec(t))) {
    return /next/i.test(m[1]) ? key('ctrl+tab', 'went to the next tab') : key('ctrl+shift+tab', 'went to the previous tab');
  }
  if (/^(?:switch|change|swap)\s+(?:the\s+)?tabs?$/i.test(t)) return key('ctrl+tab', 'went to the next tab');
  if ((m = /^(?:(?:go|switch|jump)\s+to\s+|open\s+)?(?:the\s+)?(?:(first|second|third|fourth|fifth|sixth|seventh|eighth)\s+tab|tab\s+(?:number\s+)?([1-8]|one|two|three|four|five|six|seven|eight))$/i.exec(t))) {
    const n = m[1] ? ORD[m[1].toLowerCase()] : num(m[2]);
    return key(`cmd+${n}`, `went to tab ${n}`, true);
  }
  if (/^close\s+(?:this|the|that|current|the\s+current)?\s*tab$/i.test(t)) return key('cmd+w', 'closed the tab', true);
  if (/^(?:re-?open|bring\s+back|undo\s+closing|restore)\s+(?:the\s+|that\s+)?(?:last\s+)?(?:closed\s+)?tab$/i.test(t)) return key('cmd+shift+t', 'reopened the closed tab', true);
  if (!mac && /^(?:alt[\s-]*tab|switch\s+(?:back|windows|apps)|(?:go\s+back|switch(?:\s+back)?)\s+to\s+(?:the\s+)?(?:last|previous|other)\s+(?:app|window|one)|(?:the\s+)?(?:previous|last|other)\s+(?:app|window))$/i.test(t)) {
    return key('alt+tab', 'switched to the last window');
  }
  // Moving the front window (Windows): snap it to a half, send it to another monitor, maximise, minimise, restore.
  const WIN_IT = String.raw`(?:(?:this|the|that|my|current)\s+)?(?:window|app|it|this|that)`;
  if (!mac && (m = new RegExp(String.raw`^(?:snap(?:\s+${WIN_IT})?|(?:move|put|push|drag|send)\s+${WIN_IT})\s+(?:(?:to|on|onto)\s+(?:the\s+)?)?(left|right)(?:\s+(?:side|half))?(?:\s+of\s+(?:the|my)\s+screen)?$`, 'i').exec(t))) {
    const side = m[1].toLowerCase();
    return { ...key(`win+${side}`, `snapped the window to the ${side}`), aside: 'screen' };
  }
  if (!mac && (m = new RegExp(String.raw`^(?:move|put|send|throw|drag|take)\s+(?:${WIN_IT}\s+)?(?:to|onto|over\s+to)\s+(?:the\s+|my\s+)?(other|next|second|left|right|main|first)\s+(?:monitor|screen|display)$`, 'i').exec(t))) {
    const w = m[1].toLowerCase();
    return { ...key(w === 'left' ? 'win+shift+left' : 'win+shift+right', 'moved the window to the other monitor'), aside: 'screen' };
  }
  if (!mac && (m = new RegExp(String.raw`^(maximi[sz]e|minimi[sz]e|restore|unmaximi[sz]e)(?:\s+${WIN_IT})?$|^(?:make\s+${WIN_IT}\s+)(full\s*size|bigger|fill\s+the\s+screen)$|^(?:hide|minimi[sz]e)\s+${WIN_IT}$`, 'i').exec(t))) {
    const w = (m[1] ?? m[2] ?? 'min').toLowerCase();
    const how = /^max|full|bigger|fill/.test(w) ? 'max' : /^res|^unmax/.test(w) ? 'restore' : 'min';
    return { window: how, label: { max: 'maximised the window', min: 'minimised the window', restore: 'restored the window' }[how], browserOnly: false, aside: 'screen' };
  }
  // Another open window, by words from its app or title: raised by the helper with no model call (2026-12-18 logs:
  // 4 of 13 operator runs were only a switch, 2.8 to 4.8 s each; the raise itself takes 175 ms). Which window is
  // decided when it runs (operator.mjs pickWindow, every word needed); no such window: the model takes it as before.
  // "Go back to X" too (Neel says it for windows all the time): a page or a place inside an app matches no window by
  // every word, so it still goes to the operator. Not a bare "go to X", which is more often a page.
  if (!mac) {
    const SWITCH = /^(?:(?:switch|change|swap|flip|jump|alt[\s-]*tab|take|bring|get|put)(?:\s+me)?(?:\s+(?:back|over))?\s+(?:to|in|into)|go\s+back\s+to|go\s+(?:over\s+)?to(?=\s.*\b(?:window|app)$)|back\s+to|bring\s+up|pull\s+up|focus(?:\s+on)?)\s+(.+)$/i;
    const FRONT = /^bring\s+(.+?)\s+(?:up|forward|(?:back\s+)?to\s+the\s+front|into\s+focus)$/i;
    const named = (SWITCH.exec(t) ?? FRONT.exec(t))?.[1]?.trim();
    if (named && named.length <= MAX_OPEN_CHARS && !STEPS.test(named) && OPEN_NAME.test(named)
      && !/^(?:it|that|this|them|there|here|one|something|anything|everything|me|the\s+other\s+one|that\s+one|this\s+one)$/i.test(named)
      && !/\b(?:mode|tab|tabs|page|account|profile|user|model|voice|language|theme|view|channel|server|chat|conversation|thread|branch|line|slide|sheet|cell|section|chapter|step|track|song|video|episode)\b/i.test(named.replace(/\s+(?:window|app)$/i, ''))
      // "Go back to the inbox", "back to the menu": a place in the app that's open.
      && !(/\bback\s+to\b/i.test(t) && /\b(?:inbox|home|homepage|start|menu|settings|list|search|results|beginning|top|bottom|desktop|normal|work|sleep|bed|school|before)\b/i.test(named))) {
      return { switchTo: named, label: `switched to ${named.replace(/^(?:the|my)\s+/i, '')}`, browserOnly: false, aside: 'screen' };
    }
  }
  // Play, pause, next song…: keys picked for the front window at run time (mediaSteps). A bare "stop" is Engine's
  // own stop, and "play Despacito" is a search: neither is one of these.
  const media = (kind, label) => ({ media: kind, label, browserOnly: false });
  if ((m = new RegExp(`^(play|resume|unpause|continue|pause|stop)(?:\\s+(?:playing\\s+)?(?:the|this|that|my)?\\s*(${MEDIA}))?$`, 'i').exec(t))) {
    const v = m[1].toLowerCase();
    if (!m[2] && (v === 'stop' || v === 'continue')) return null;
    return /pause|stop/.test(v) ? media('pause', 'paused') : media('play', 'played');
  }
  if (/^play\s*\/\s*pause$/i.test(t)) return media('play', 'played');
  // "What song is this?": asked of Windows' media sessions (the helper's `media`), no model and no listening in.
  if (!mac && /^(?:what(?:'s| is)?\s+(?:song|track|music)\s+(?:is\s+)?(?:this|that|playing|on)(?:\s+(?:right\s+)?now)?|what(?:'s| is)\s+(?:this|that)\s+(?:song|track|music)(?:\s+called)?|what(?:'s| is)\s+(?:playing|on)(?:\s+(?:right\s+)?now)?|what\s+am\s+i\s+listening\s+to(?:\s+(?:right\s+)?now)?|what(?:'s| is)\s+the\s+name\s+of\s+(?:this|that)\s+(?:song|track)|who\s+(?:sings|made|is\s+singing)\s+(?:this|that)(?:\s+song)?|name\s+(?:this|that)\s+(?:song|track))$/i.test(t)) {
    return { nowPlaying: true, label: 'said what is playing', browserOnly: false };
  }
  if (new RegExp(`^(?:play\\s+)?(?:the\\s+)?next\\s+(?:video|song|track|one|episode)$|^skip\\s+(?:this\\s+|the\\s+)?(?:song|track|video|episode)$`, 'i').test(t)) return media('next', 'next');
  if (/^(?:play\s+)?(?:the\s+)?(?:previous|last)\s+(?:song|track|video|episode)$/i.test(t)) return media('previous', 'previous');
  if (new RegExp(`^(?:mute|unmute)\\s+(?:the\\s+|this\\s+)?(?:video|youtube|sound|audio)$`, 'i').test(t)) return media('mute', 'mute');
  if (/^(?:(?:make\s+(?:it|this|the\s+video)|put\s+(?:it|this|the\s+video)\s+(?:in|on))\s+)?(?:go\s+)?full\s*-?\s*screen(?:\s+(?:it|this|the\s+video|this\s+video))?$|^(?:exit|leave|close)\s+full\s*-?\s*screen$/i.test(t)) return media('fullscreen', 'full screen');
  if (/^(?:skip|jump)\s+(?:ahead|forward)(?:\s+(?:10|ten)\s+seconds)?$|^(?:skip|jump)\s+(?:10|ten)\s+seconds(?:\s+(?:ahead|forward))?$|^fast[\s-]+forward$/i.test(t)) return media('ahead', 'ahead');
  if (/^(?:rewind|(?:skip|go|jump)\s+back(?:wards?)?\s+(?:10|ten)\s+seconds|skip\s+back(?:wards?)?)$/i.test(t)) return media('back', 'back');
  if ((m = /^zoom\s+(in|out)$/i.exec(t))) return key(m[1].toLowerCase() === 'in' ? 'cmd+=' : 'cmd+-', `zoomed ${m[1].toLowerCase()}`);
  if (/^(?:reset\s+(?:the\s+)?zoom|zoom\s+(?:reset|back(?:\s+to\s+normal)?|to\s+(?:100|a\s+hundred|one\s+hundred)(?:\s*%|\s+percent)?)|(?:normal|actual)\s+(?:zoom|size))$/i.test(t)) return key('cmd+0', 'reset the zoom');
  if (/^undo(?:\s+(?:that|it|this))?$/i.test(t)) return key('cmd+z', 'undid the last change');
  // A file Engine overwrote, put back as it was before (filebackup.mjs): not a key press, so it isn't the app's undo.
  if (/^(?:undo|revert|reverse|roll\s+back)\s+(?:that|the|the\s+last|my\s+last|your\s+last|that\s+last)\s+file\s+(?:change|edit|write|overwrite)$|^(?:restore|bring\s+back|put\s+back)\s+(?:that|the|my)\s+(?:old\s+|previous\s+|last\s+)?file(?:\s+(?:as\s+it\s+was|back|from\s+before))?$|^put\s+(?:that|the|my)\s+file\s+back(?:\s+(?:as|how)\s+it\s+was)?$/i.test(t)) {
    return { undoFile: true, label: 'put the file back as it was', browserOnly: false };
  }
  // Browser shortcuts: these keys mean other things in other apps (ctrl+r is Reply in Outlook), so browsers only.
  if (/^(?:go\s+)?back(?:\s+a\s+page)?$/i.test(t)) return key(mac ? 'cmd+[' : 'alt+left', 'went back a page', true);
  if (/^go\s+forward(?:\s+a\s+page)?$/i.test(t)) return key(mac ? 'cmd+]' : 'alt+right', 'went forward a page', true);
  if (/^(?:reload|refresh)(?:\s+(?:the|this)\s+page)?$/i.test(t)) return key('cmd+r', 'reloaded the page', true);
  if (/^(?:open\s+)?(?:a\s+)?new\s+tab$/i.test(t)) return key('cmd+t', 'opened a new tab', true);
  if (/^(?:find|(?:open|show)\s+(?:the\s+)?find(?:\s+bar)?|find\s+on\s+(?:this|the)\s+page)$/i.test(t)) return key('cmd+f', 'opened the find bar', true);
  // GPU mode: on, off, and how it's doing (with what's using graphics memory).
  if ((m = new RegExp(`^(?:(?:turn|switch|put)\\s+(on|off)\\s+(?:the\\s+|my\\s+)?${GPU}|(?:turn|switch|put)\\s+(?:the\\s+|my\\s+)?${GPU}\\s+(on|off)|${GPU}\\s+(on|off)|(enable|disable|start|stop|unload|load)\\s+(?:the\\s+|my\\s+)?${GPU})$`, 'i').exec(t))) {
    const w = (m[1] ?? m[2] ?? m[3] ?? m[4]).toLowerCase();
    const on = ['on', 'enable', 'start', 'load'].includes(w);
    return { gpu: on, label: on ? 'turned GPU mode on' : 'turned GPU mode off', browserOnly: false };
  }
  if (new RegExp(`^(?:${GPU}\\s+status|(?:is\\s+)?${GPU}\\s+(?:on|running|ready)|how(?:'s|\\s+is)\\s+(?:the\\s+)?${GPU}(?:\\s+doing)?|what(?:'s|\\s+is)\\s+using\\s+(?:up\\s+)?(?:all\\s+)?(?:my\\s+|the\\s+)?(?:gpu|vram|video\\s+memory|graphics\\s+memory|gpu\\s+memory|graphics\\s+card))$`, 'i').test(t)) {
    return { gpuStatus: true, label: 'checked GPU mode', browserOnly: false };
  }
  // Like / subscribe / share… this video: one button, found by the on-device pointer.
  if ((m = /^(like|dislike|subscribe(?:\s+to)?|follow|share|save|bookmark|upvote|downvote)\s+(?:this|the|that)\s+(video|post|tweet|song|track|photo|picture|channel|page|comment|reel|short|playlist|repo|repository|thread|answer)$/i.exec(t))) {
    const verb = m[1].toLowerCase().replace(/\s+to$/, ''), what = m[2].toLowerCase();
    const looks = { like: ' (thumbs up or heart)', dislike: ' (thumbs down)', upvote: ' (up arrow)', downvote: ' (down arrow)' }[verb] ?? '';
    const did = { like: 'liked', dislike: 'disliked', subscribe: 'subscribed to', follow: 'followed', share: 'shared', save: 'saved', bookmark: 'bookmarked', upvote: 'upvoted', downvote: 'downvoted' }[verb];
    return point(`the ${verb[0].toUpperCase()}${verb.slice(1)} button${looks} for this ${what}`, `${did} this ${what}`);
  }
  // Press <keys>; "press the Save button" is a click.
  if ((m = /^(?:press|hit|push)\s+(.+)$/i.exec(t))) {
    const k = parseKeys(m[1]);
    if (k) return key(k, `pressed ${k}`);
    return /\b(button|icon|link|tab|toggle|switch|checkbox|arrow)$/i.test(m[1]) ? pointAt(m[1]) : null;
  }
  // Click <thing>: found by the on-device pointer.
  if ((m = /^(?:click|tap|select)\s+(?:on\s+)?(.+)$/i.exec(t))) return pointAt(m[1]);
  // Open <app or site>.
  if ((m = /^(?:open(?:\s+up)?|launch)\s+(.+)$/i.exec(t))) {
    const name = m[1].trim();
    if (name.length > MAX_OPEN_CHARS || TASKY.test(name) || ARTICLE.test(name) || !OPEN_NAME.test(name)) return null;
    if (/^(?:it|that|this|them|one|something|anything|everything|settings?)$/i.test(name)) return null;
    return { open: name, label: `opened ${name}`, browserOnly: false };
  }
  return null;
}

// The media and volume keys Windows handles itself, whatever is in front: they type nothing and move nothing on screen.
const SYSTEM_MEDIA_KEYS = new Set(['playpause', 'nexttrack', 'prevtrack', 'volumeup', 'volumedown', 'volumemute']);
/**
 * Whether an instant command may run right now, beside the request that's running, instead of waiting its turn
 * behind it (2026-12-18 logs: 30 of 96 requests waited over 1.5 s to start, the worst 23.8 s; "pause" sat behind a
 * long answer). cmd: the command with its steps settled (a media command's keys are picked for the front window).
 * running: { command, acting }: the request the queue is on is a command itself (it acts on the screen), and a
 * hands action is in flight right now.
 *  - The system media keys: always. They can't collide with anything.
 *  - 'screen' commands (scroll, a window's place, which window is in front) and a video's own keys: only while a
 *    question is being answered and nothing is acting. Beside a command they would move the screen under it.
 *  - Everything else (clicks, typed keys, opening apps, closing tabs) waits its turn as before.
 */
export function asideOk(cmd, running) {
  if (!cmd || !running) return false;
  const keys = (cmd.steps ?? []).map((s) => (s.do === 'key' ? s.key : null));
  if (keys.length && keys.every((k) => SYSTEM_MEDIA_KEYS.has(k))) return true;
  if (running.command || running.acting) return false;
  if (cmd.media) return (cmd.steps ?? []).length <= 1; // a YouTube key, or nothing to press (already playing)
  return cmd.aside === 'screen';
}

// When the result is uncertain, even one automatic replay could duplicate a paste.
export function deliveryOutcome(error, signal, receipt) {
  if (signal?.aborted || error?.cancelled || receipt?.status === 'stopped') return 'stopped';
  if (error?.partial || error?.done?.length || error?.uncertain) return 'unverified';
  if (receipt?.status === 'not_sent' && receipt.inserted === 0) return 'not_sent';
  if (receipt && (receipt.status !== 'verified' || !Number.isSafeInteger(receipt.requested)
      || receipt.requested <= 0 || receipt.inserted !== receipt.requested)) return 'unverified';
  return null;
}

export function checkInput(steps) {
  return steps?.length > 0 && steps.every(s =>
    (s.do === 'key' && !s.hold && !s.times && /^(cmd\+[av]|page(up|down))$/.test(s.key)) ||
    (s.do === 'scroll' && !s.to_end && /^(up|down)$/.test(s.direction)));
}
