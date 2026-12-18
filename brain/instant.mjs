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
//   play · pause the video · resume the music · next song   media: k/m/f/shift+n/j/l on YouTube, else the media keys
//   mute the video · full screen · skip ahead · rewind     (YouTube only; anything else goes to the model)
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
//
// Anything else, including a phrase that only starts like one of these ("open the settings and turn on dark mode",
// "scroll down to the pricing"), returns null and goes to the model as before. The commands run through the same
// tools (and so the same safety checks and the Allow File Edits & Commands switch) as a model's calls would.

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
const POLITE = /^(?:(?:please|hey engine|engine|okay|ok|can you|could you|would you|will you|just)[,\s]+)+/i;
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
  let t = String(text ?? '').replace(/\s+/g, ' ').trim();
  t = t.replace(/[.!?…]+$/, '').trim();
  t = t.replace(POLITE, '').replace(/[,\s]+please$/i, '').trim();
  return t.replace(/[.!?…]+$/, '').trim();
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

  // Again: the last scroll, within a moment of it.
  if (/^(?:again|(?:a\s+)?(?:little|bit)\s+more|a\s+bit\s+more|(?:one|some)\s+more|more|keep\s+going)$/i.test(t)) {
    if (!last?.cmd?.scroll || now - last.at > REPEAT_MS) return null;
    const half = /little|bit/i.test(t);
    const { direction, amount } = last.cmd.scroll;
    const a = half ? Math.max(1, Math.round(amount / 2)) : amount;
    return scroll(direction, a, `scrolled ${direction} again`);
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
  // Not "go to X" or "go back to X": those are as often a page or a place inside an app.
  if (!mac) {
    const SWITCH = /^(?:(?:switch|change|swap|flip|jump)(?:\s+(?:back|over))?\s+to|go\s+(?:back\s+|over\s+)?to(?=\s.*\b(?:window|app)$)|bring\s+up|pull\s+up|focus(?:\s+on)?)\s+(.+)$/i;
    const FRONT = /^bring\s+(.+?)\s+(?:up|forward|(?:back\s+)?to\s+the\s+front|into\s+focus)$/i;
    const named = (SWITCH.exec(t) ?? FRONT.exec(t))?.[1]?.trim();
    if (named && named.length <= MAX_OPEN_CHARS && !STEPS.test(named) && OPEN_NAME.test(named)
      && !/^(?:it|that|this|them|there|here|one|something|anything|everything|me|the\s+other\s+one|that\s+one|this\s+one)$/i.test(named)
      && !/\b(?:mode|tab|tabs|page|account|profile|user|model|voice|language|theme|view|channel|server|chat|conversation|thread|branch|line|slide|sheet|cell|section|chapter|step|track|song|video|episode)\b/i.test(named.replace(/\s+(?:window|app)$/i, ''))) {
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
  if (new RegExp(`^(?:play\\s+)?(?:the\\s+)?next\\s+(?:video|song|track|one|episode)$|^skip\\s+(?:this\\s+|the\\s+)?(?:song|track|video|episode)$`, 'i').test(t)) return media('next', 'next');
  if (/^(?:play\s+)?(?:the\s+)?(?:previous|last)\s+(?:song|track|video|episode)$/i.test(t)) return media('previous', 'previous');
  if (new RegExp(`^(?:mute|unmute)\\s+(?:the\\s+|this\\s+)?(?:video|youtube|sound|audio)$`, 'i').test(t)) return media('mute', 'mute');
  if (/^(?:(?:make\s+(?:it|this|the\s+video)|put\s+(?:it|this|the\s+video)\s+(?:in|on))\s+)?(?:go\s+)?full\s*-?\s*screen(?:\s+(?:it|this|the\s+video|this\s+video))?$|^(?:exit|leave|close)\s+full\s*-?\s*screen$/i.test(t)) return media('fullscreen', 'full screen');
  if (/^(?:skip|jump)\s+(?:ahead|forward)(?:\s+(?:10|ten)\s+seconds)?$|^fast[\s-]+forward$/i.test(t)) return media('ahead', 'ahead');
  if (/^(?:rewind|(?:skip|go|jump)\s+back(?:wards?)?\s+(?:10|ten)\s+seconds|skip\s+back(?:wards?)?)$/i.test(t)) return media('back', 'back');
  if ((m = /^zoom\s+(in|out)$/i.exec(t))) return key(m[1].toLowerCase() === 'in' ? 'cmd+=' : 'cmd+-', `zoomed ${m[1].toLowerCase()}`);
  if (/^(?:reset\s+(?:the\s+)?zoom|zoom\s+(?:reset|back(?:\s+to\s+normal)?|to\s+(?:100|a\s+hundred|one\s+hundred)(?:\s*%|\s+percent)?)|(?:normal|actual)\s+(?:zoom|size))$/i.test(t)) return key('cmd+0', 'reset the zoom');
  if (/^undo(?:\s+(?:that|it|this))?$/i.test(t)) return key('cmd+z', 'undid the last change');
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

// The media keys Windows handles itself, whatever is in front: they type nothing and move nothing on screen.
const SYSTEM_MEDIA_KEYS = new Set(['playpause', 'nexttrack', 'prevtrack']);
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
  if (cmd.media && keys.length === 1 && SYSTEM_MEDIA_KEYS.has(keys[0])) return true;
  if (running.command || running.acting) return false;
  if (cmd.media) return (cmd.steps ?? []).length <= 1; // a YouTube key, or nothing to press (already playing)
  return cmd.aside === 'screen';
}
