// Instant commands (instant.mjs): the phrases that run without a model, and the ones that must still go to it.
// Run: npm test
import assert from 'node:assert/strict';
import { MAX_NUMBER, REPEAT_MS, SESSION_MEDIA, asideOk, cleanPhrase, instantCommand, isBrowserFront, isYouTubeFront, mediaSaid, mediaState, mediaSteps, nowPlayingText, parseKeys, spokenNumber } from '../instant.mjs';

const win = (text, o = {}) => instantCommand(text, { platform: 'win32', ...o });
const mac = (text, o = {}) => instantCommand(text, { platform: 'darwin', ...o });

// Speech transcripts: capitals, a full stop, politeness.
assert.equal(cleanPhrase('  Please scroll down.  '), 'scroll down');
assert.equal(cleanPhrase('Hey Engine, next tab please!'), 'next tab');
assert.equal(cleanPhrase('Can you zoom in?'), 'zoom in');

// Scrolling.
assert.deepEqual(win('Scroll down.').steps, [{ do: 'scroll', direction: 'down', amount: 5 }]);
assert.deepEqual(win('scroll up 3 times').steps, [{ do: 'scroll', direction: 'up', amount: 3 }]);
assert.deepEqual(win('scroll down a little').steps, [{ do: 'scroll', direction: 'down', amount: 2 }]);
assert.deepEqual(win('scroll down a lot').steps, [{ do: 'scroll', direction: 'down', amount: 15 }]);
assert.deepEqual(win('scroll down 99').steps, [{ do: 'scroll', direction: 'down', amount: 30 }], 'capped');
assert.deepEqual(win('scroll down two pages').steps, [{ do: 'key', key: 'pagedown' }, { do: 'key', key: 'pagedown' }]);
assert.deepEqual(win('scroll down half a page').steps, [{ do: 'scroll', direction: 'down', amount: 3 }]);
assert.deepEqual(win('page up').steps, [{ do: 'key', key: 'pageup' }]);
assert.deepEqual(win('scroll to the top').steps, [{ do: 'scroll', direction: 'up', to_end: true }]);
assert.deepEqual(win('go to the bottom of the page').steps, [{ do: 'scroll', direction: 'down', to_end: true }]);

// Again: only right after a scroll.
const first = win('scroll down');
const last = { cmd: first, at: 1000 };
assert.deepEqual(win('again', { last, now: 2000 }).steps, [{ do: 'scroll', direction: 'down', amount: 5 }]);
assert.deepEqual(win('a little more', { last, now: 2000 }).steps, [{ do: 'scroll', direction: 'down', amount: 3 }]);
assert.equal(win('again', { last, now: 1000 + REPEAT_MS + 1 }), null, 'too long after');
assert.equal(win('again', { last: { cmd: win('next tab'), at: 1000 }, now: 2000 }), null, 'only scrolls repeat');
assert.equal(win('again'), null);

// Keys.
assert.deepEqual(win('next tab').steps, [{ do: 'key', key: 'ctrl+tab' }]);
assert.deepEqual(win('go to the previous tab').steps, [{ do: 'key', key: 'ctrl+shift+tab' }]);
assert.deepEqual(win('zoom in').steps, [{ do: 'key', key: 'cmd+=' }]);
assert.deepEqual(win('undo that').steps, [{ do: 'key', key: 'cmd+z' }]);
assert.equal(win('next tab').browserOnly, false);

// Browser shortcuts: per platform, and marked browser only.
assert.deepEqual(win('go back').steps, [{ do: 'key', key: 'alt+left' }]);
assert.deepEqual(mac('go back').steps, [{ do: 'key', key: 'cmd+[' }]);
assert.deepEqual(win('go forward').steps, [{ do: 'key', key: 'alt+right' }]);
for (const p of ['go back', 'reload the page', 'refresh', 'new tab', 'open a new tab', 'find', 'open the find bar']) {
  assert.equal(win(p)?.browserOnly, true, p);
}

// Press <keys>.
assert.equal(parseKeys('control shift T'), 'ctrl+shift+t');
assert.equal(parseKeys('Ctrl+Shift+T'), 'ctrl+shift+t');
assert.equal(parseKeys('page down'), 'pagedown');
assert.equal(parseKeys('the escape key'), 'escape');
assert.equal(parseKeys('F5'), 'f5');
assert.equal(parseKeys('command plus s'), 'cmd+s');
assert.equal(parseKeys('the big red button'), null);
assert.equal(parseKeys('shift'), null, 'a modifier alone is no key');
assert.deepEqual(win('Press Enter.').steps, [{ do: 'key', key: 'enter' }]);
assert.equal(win('press the thing on the left'), null);

// Open.
assert.deepEqual(win('Open Spotify.'), { open: 'Spotify', label: 'opened Spotify', browserOnly: false });
assert.equal(win('launch notepad').open, 'notepad');
assert.equal(win('open youtube.com').open, 'youtube.com');
for (const p of ['open the settings and turn on dark mode', 'open my downloads folder', 'open Spotify and play jazz',
  'open it', 'open settings', 'open a file called notes', 'open Chrome, then search for cats', 'open gmail in Firefox',
  'start a timer', 'open https://example.com/a?b=c']) {
  assert.equal(win(p), null, p);
}

// Everything else goes to the model.
for (const p of ['scroll down to the pricing', 'what is on my screen', 'next tab and close it', 'go back to the inbox',
  'find Jev on this page', 'click save and close it', 'click it', 'type hello', 'zoom in on the chart', 'back up my files', '']) {
  assert.equal(win(p), null, p);
}

// GPU mode on and off, and its status.
for (const p of ['GPU mode off', 'Turn off GPU mode.', 'turn the GPU off', 'G.P.U. mode off', 'disable GPU mode', 'unload the gpu pointer']) assert.equal(win(p)?.gpu, false, p);
for (const p of ['GPU mode on', 'turn on gpu mode', 'switch GPU mode on', 'enable the GPU']) assert.equal(win(p)?.gpu, true, p);
for (const p of ['GPU status', "what's using my VRAM?", 'What is using my graphics memory', 'is GPU mode on']) assert.equal(win(p)?.gpuStatus, true, p);
assert.equal(win('turn off the lights'), null);

// Clicks found by the on-device pointer: a description goes straight to it; words to click by try click_text first.
assert.deepEqual(win('click the save button'), { steps: [{ do: 'click_on', what: 'the save button' }], label: 'clicked the save button', needsGpu: true, browserOnly: false });
assert.equal(win('Click Timeout.').words, 'Timeout');
assert.deepEqual(win('click on Timeout').steps, [{ do: 'click_on', what: 'Timeout' }]);
assert.equal(win('tap the gear icon in the top right').words, undefined);
assert.equal(win('press the like button').steps[0].what, 'the like button');
assert.equal(win('like this video').steps[0].what, 'the Like button (thumbs up or heart) for this video');
assert.equal(win('Subscribe to this channel.').label, 'subscribed to this channel');
assert.equal(win('share this post').needsGpu, true);
for (const p of ['click it', 'click here', 'click Save, then close', 'click save and close it', 'like this', 'I like this video']) assert.equal(win(p), null, p);

// Is the front window a browser?
assert.equal(isBrowserFront({ app: 'Google Chrome', exe: 'chrome' }), true);
assert.equal(isBrowserFront({ app: 'Microsoft Edge', exe: 'msedge' }), true);
assert.equal(isBrowserFront({ app: 'Safari' }), true);
assert.equal(isBrowserFront({ app: 'Some App', url: 'https://x.com' }), true);
assert.equal(isBrowserFront({ app: 'Outlook', exe: 'olk' }), false);
assert.equal(isBrowserFront(null), false);

// Media: play, pause, next…, keys picked for the front window.
for (const [p, kind] of [['Play the video.', 'play'], ['play', 'play'], ['resume the music', 'play'], ['pause', 'pause'], ['pause the video', 'pause'], ['stop the video', 'pause'],
  ['next song', 'next'], ['skip this song', 'next'], ['previous track', 'previous'], ['mute the video', 'mute'], ['full screen it', 'fullscreen'], ['skip ahead', 'ahead'], ['rewind', 'back']]) {
  assert.equal(win(p)?.media, kind, p);
}
// "stop" is Engine's stop, "play Despacito" a search, "mute me" Discord's mic, "go forward" the browser's.
for (const p of ['stop', 'continue', 'play Despacito', 'mute me']) assert.equal(win(p)?.media, undefined, p);
assert.deepEqual(win('go forward').steps, [{ do: 'key', key: 'alt+right' }]);
const yt = { url: 'https://www.youtube.com/watch?v=abc', title: 'A video - YouTube - Opera' };
assert.equal(isYouTubeFront(yt), true);
assert.equal(isYouTubeFront({ title: 'A video - YouTube - Google Chrome' }), true);
assert.equal(isYouTubeFront({ url: 'https://music.youtube.com/watch?v=abc' }), false);
assert.equal(isYouTubeFront({ app: 'Spotify', title: 'Spotify Premium' }), false);
assert.deepEqual(mediaSteps('play', yt).steps, [{ do: 'key', key: 'k' }]);
assert.deepEqual(mediaSteps('next', yt).steps, [{ do: 'key', key: 'shift+n' }]);
assert.deepEqual(mediaSteps('play', { app: 'Spotify' }).steps, [{ do: 'key', key: 'playpause' }]);
assert.deepEqual(mediaSteps('next', null).steps, [{ do: 'key', key: 'nexttrack' }]);
assert.equal(mediaSteps('mute', { app: 'Spotify' }), null);
assert.equal(mediaState([{ role: 'button', label: 'Pause (k)' }]), 'playing');
assert.equal(mediaState([{ role: 'button', label: 'Play (k)' }]), 'paused');
assert.equal(mediaState([{ label: 'Play' }]), null);

// Tabs and windows.
assert.deepEqual(win('switch tabs').steps, [{ do: 'key', key: 'ctrl+tab' }]);
assert.deepEqual(win('go to tab 3').steps, [{ do: 'key', key: 'cmd+3' }]);
assert.deepEqual(win('the second tab').steps, [{ do: 'key', key: 'cmd+2' }]);
assert.equal(win('close this tab').browserOnly, true);
assert.deepEqual(win('reopen the closed tab').steps, [{ do: 'key', key: 'cmd+shift+t' }]);
for (const p of ['alt tab', 'Alt-Tab', 'switch back', 'go back to the last app', 'the previous window']) assert.deepEqual(win(p)?.steps, [{ do: 'key', key: 'alt+tab' }], p);

// Moving the front window (Windows only).
assert.deepEqual(win('snap this window left').steps, [{ do: 'key', key: 'win+left' }]);
assert.deepEqual(win('move it to the right').steps, [{ do: 'key', key: 'win+right' }]);
assert.deepEqual(win('move it to my other monitor').steps, [{ do: 'key', key: 'win+shift+right' }]);
assert.deepEqual(win('send this window to the left monitor').steps, [{ do: 'key', key: 'win+shift+left' }]);
assert.equal(win('maximize this window').window, 'max');
assert.equal(win('minimize it').window, 'min');
assert.equal(win('restore the window').window, 'restore');
assert.equal(win('move left'), null); // a game key, not a window
assert.equal(mac('snap this window left'), null);

// ---- Batch 1 (2026-12-18 audit) ----
// "Switch to X": an open window by its words, with no model. Which window is settled when it runs.
for (const [p, want] of [['switch to YouTube', 'YouTube'], ['Switch back to Opera.', 'Opera'], ['switch over to the Claude app', 'the Claude app'],
  ['bring up Spotify', 'Spotify'], ['pull up Discord please', 'Discord'], ['focus on Blender', 'Blender'], ['bring Spotify to the front', 'Spotify'],
  ['bring Discord up', 'Discord'], ['go to the Opera window', 'the Opera window'], ['hey engine, jump to File Explorer', 'File Explorer']]) {
  const c = win(p);
  assert.equal(c?.switchTo, want, p);
  assert.equal(c.aside, 'screen');
  assert.ok(c.label.startsWith('switched to '), c.label);
}
assert.equal(win('switch to the Claude app').label, 'switched to Claude app');
// Not a window: tabs and "back" keep their own keys; a setting, a page or a place inside an app goes to the model.
assert.deepEqual(win('switch to the next tab').steps, [{ do: 'key', key: 'ctrl+tab' }]);
assert.deepEqual(win('switch back').steps, [{ do: 'key', key: 'alt+tab' }]);
for (const p of ['switch to dark mode', 'switch to the second tab on the left', 'go back to the inbox', 'go to settings', 'go to YouTube', 'switch to it', 'switch to the other one',
  'switch to my work account', 'switch to the general channel', 'switch to YouTube and play it', 'bring up the next video', 'change to slide 3', 'focus', 'bring it up',
  'switch to https://example.com']) {
  assert.equal(win(p)?.switchTo, undefined, p);
}
assert.equal(mac('switch to Safari'), null, 'Windows only (the helper raises windows there)');
// Zoom back to normal.
for (const p of ['reset zoom', 'reset the zoom', 'zoom reset', 'zoom to 100%', 'zoom to 100 percent', 'zoom back to normal', 'actual size']) assert.deepEqual(win(p)?.steps, [{ do: 'key', key: 'cmd+0' }], p);
assert.equal(win('zoom to the chart'), null);
// What only moves the screen is marked; what types, clicks, opens or closes is not.
for (const p of ['scroll down', 'scroll up a lot', 'page down', 'scroll down two pages', 'scroll to the bottom', 'snap this window left', 'move it to my other monitor', 'maximize this window']) assert.equal(win(p)?.aside, 'screen', p);
for (const p of ['close this tab', 'open Spotify', 'press enter', 'undo', 'go back', 'new tab', 'next tab', 'alt tab', 'click Save', 'zoom in', 'reload']) assert.equal(win(p)?.aside, undefined, p);
// Which instant commands may run beside the request that's running, instead of waiting behind it.
{
  const question = { command: false, acting: false }, command = { command: true, acting: false }, clicking = { command: false, acting: true };
  const media = (kind, front) => ({ ...win(kind), ...mediaSteps(win(kind).media, front) });
  const yt = { url: 'https://www.youtube.com/watch?v=x', title: 'x - YouTube' }, other = { app: 'Spotify', title: 'Spotify' };
  // The system media keys can't collide with anything: always.
  for (const r of [question, command, clicking]) { assert.equal(asideOk(media('pause', other), r), true); assert.equal(asideOk(media('next song', other), r), true); }
  // A video's own key goes to the front window: only beside a question, with nothing acting.
  assert.equal(asideOk(media('pause', yt), question), true);
  assert.equal(asideOk(media('pause', yt), command), false);
  assert.equal(asideOk(media('pause', yt), clicking), false);
  // Scrolling, a window's place, switching windows: the same.
  for (const p of ['scroll down', 'page down', 'maximize this window', 'snap this window left', 'switch to YouTube']) {
    assert.equal(asideOk(win(p), question), true, p);
    assert.equal(asideOk(win(p), command), false, `${p} beside a command`);
    assert.equal(asideOk(win(p), clicking), false, `${p} while a click is in flight`);
  }
  // Anything that types, clicks, opens or closes waits its turn, whatever is running.
  for (const p of ['close this tab', 'open Spotify', 'press enter', 'undo', 'go back', 'new tab', 'click Save', 'zoom in', 'alt tab', 'GPU mode on']) assert.equal(asideOk(win(p), question), false, p);
  assert.equal(asideOk(win('scroll down'), null), false, 'nothing running: nothing to run beside');
  assert.equal(asideOk(null, question), false);
}

// Numbers on everything clickable: showing and hiding them, and a number said while they show.
{
  for (const p of ['show numbers', 'Show the numbers.', 'number everything', 'numbers on', 'Engine, show numbers']) assert.equal(win(p)?.numbers, 'show', p);
  for (const p of ['hide numbers', 'Hide the numbers.', 'numbers off', 'cancel numbers']) assert.equal(win(p)?.numbers, 'hide', p);
  assert.equal(mac('show numbers'), null, 'only where the helper can read every control');
  const on = (t) => win(t, { numbers: true });
  for (const [said, n] of [['7', 7], ['Seven.', 7], ['click 7', 7], ['press seven', 7], ['number twenty one', 21], ['twenty-one', 21], ['select number 12', 12],
    ['to', 2], ['click for', 4], ['ate', 8], ['one hundred and five', 105], ['tap on 3', 3]]) assert.equal(on(said)?.pick, n, said);
  // Not a number on screen: the usual rules still hold while they show.
  assert.equal(on('click Save')?.words, 'Save');
  assert.deepEqual(on('scroll down').steps, [{ do: 'scroll', direction: 'down', amount: 5 }]);
  assert.equal(on('click the 7 button')?.pick, undefined);
  for (const t of ['0', '250', 'twenty eleven', 'seven of them are wrong']) assert.equal(on(t)?.pick, undefined, t);
  // While none show, a number is what it was before: a key, a thing to click, or nothing.
  assert.equal(win('7'), null);
  assert.equal(win('seven'), null);
  assert.deepEqual(win('press 7').steps, [{ do: 'key', key: '7' }]);
  assert.equal(win('click 7')?.words, '7');
  assert.equal(spokenNumber('ninety nine'), 99);
  assert.equal(spokenNumber(String(MAX_NUMBER + 1)), null);
  assert.equal(spokenNumber('a hundred'), 100);
  // Never beside a running request: a click waits its turn.
  assert.equal(asideOk(on('7'), { command: false, acting: false }), false);
  assert.equal(asideOk(win('show numbers'), { command: false, acting: false }), false);
}

// Play and pause by name through Windows' media sessions (the helper's `media`), not the blind play-pause key.
{
  const spotify = { app: 'Spotify', status: 'playing', title: 'Nights', artist: 'Frank Ocean' }, tab = { app: 'Chrome', status: 'paused', title: 'A video', current: true };
  assert.deepEqual([...SESSION_MEDIA].sort(), ['next', 'pause', 'play', 'previous']);
  // Pause: says what it paused; with nothing playing it presses nothing (the key would start playback).
  assert.equal(mediaSaid('pause', { ok: true, was: 'playing', did: 1, to: [spotify], sessions: [tab, spotify] }), 'paused "Nights" by Frank Ocean in Spotify');
  assert.equal(mediaSaid('pause', { ok: true, was: 'paused', did: 0, to: [], sessions: [tab] }), 'left it paused (nothing was playing)');
  assert.equal(mediaSaid('pause', { ok: true, was: 'playing', did: 0, to: [], sessions: [spotify] }), null, "the app didn't take it: the key, as before");
  // Play: leaves what's playing alone; starts what was paused.
  assert.equal(mediaSaid('play', { ok: true, was: 'playing', did: 0, to: [], sessions: [tab, spotify] }), 'left "Nights" by Frank Ocean in Spotify playing (it already was)');
  assert.equal(mediaSaid('play', { ok: true, was: 'paused', did: 1, to: [tab], sessions: [tab] }), 'played "A video" in Chrome');
  assert.equal(mediaSaid('play', { ok: true, was: 'paused', did: 0, to: [], sessions: [tab] }), null);
  assert.equal(mediaSaid('play', { ok: true, was: 'paused', did: 1, to: [{ app: 'Spotify', status: 'paused' }], sessions: [{ app: 'Spotify', status: 'paused' }] }), 'played Spotify', 'no title: the app');
  assert.equal(mediaSaid('next', { ok: true, was: 'playing', did: 1, to: [spotify], sessions: [spotify] }), 'skipped to the next track');
  assert.equal(mediaSaid('previous', { ok: true, was: 'playing', did: 0, to: [], sessions: [spotify] }), null);
  // Nothing has a media session, or the helper couldn't say: the key, as before (an old player still takes it).
  for (const r of [null, undefined, { ok: false }, { ok: true, was: 'none', did: 0, to: [], sessions: [] }, { ok: true }]) for (const k of SESSION_MEDIA) assert.equal(mediaSaid(k, r), null);
  assert.equal(mediaSaid('mute', { ok: true, was: 'playing', did: 1, sessions: [spotify] }), null);
  // "What song is this?"
  for (const p of ['what song is this', "What's this song?", 'what is playing', "what's playing right now", 'What song is playing?', 'what am I listening to', 'who sings this', 'name this song', "what's the name of this song"]) assert.equal(win(p)?.nowPlaying, true, p);
  for (const p of ['what song should I play', 'what is this', 'play this song', "what's on my calendar", 'what song is this from the movie']) assert.equal(win(p)?.nowPlaying, undefined, p);
  assert.equal(mac('what song is this'), null, 'only where the helper can ask');
  assert.equal(nowPlayingText({ ok: true, sessions: [tab, spotify] }), 'That\'s "Nights" by Frank Ocean in Spotify.');
  assert.equal(nowPlayingText({ ok: true, sessions: [tab] }), 'Nothing is playing. The last thing was "A video" in Chrome, paused.');
  assert.equal(nowPlayingText({ ok: true, sessions: [] }), 'Nothing is playing right now.');
  assert.equal(nowPlayingText({ ok: true, sessions: [{ app: 'Game', status: 'playing' }] }), "Something is playing, but its app doesn't say what.");
  assert.equal(nowPlayingText({ ok: true, sessions: [tab, { app: 'Game', status: 'playing' }] }), "Something is playing, but its app doesn't say what.", 'never names the paused one as what is playing');
  assert.equal(nowPlayingText(null), null);
  assert.equal(asideOk(win('what song is this'), { command: false, acting: false }), false);
}

// "Undo that file change": the file Engine last overwrote, not the app's Ctrl+Z.
{
  for (const p of ['undo that file change', 'Undo the last file change.', 'revert that file edit', 'put that file back', 'restore that file', 'put the file back as it was', 'bring back my old file']) {
    assert.equal(win(p)?.undoFile, true, p);
    assert.equal(mac(p)?.undoFile, true, p);
  }
  assert.deepEqual(win('undo that').steps, [{ do: 'key', key: 'cmd+z' }], 'plain undo is still the app\'s own');
  for (const p of ['undo', 'restore the window', 'put that back', 'restore that file from the recycle bin', 'undo that file change and close the tab']) assert.equal(win(p)?.undoFile, undefined, p);
  assert.equal(asideOk(win('undo that file change'), { command: false, acting: false }), false);
}

console.log('instant: ok');

// The PC's volume, the desktop, and editing keys that mean the same everywhere.
{
  const keys = (p) => win(p)?.steps?.flatMap((s) => Array(s.times ?? 1).fill(s.key)) ?? null, times = (n, k) => Array(n).fill(k);
  for (const [p, want] of [['volume up', times(5, 'volumeup')], ['Turn the volume down.', times(5, 'volumedown')], ['turn down the music', times(5, 'volumedown')], ['turn it up', times(5, 'volumeup')],
    ['turn it down a little bit', times(2, 'volumedown')], ['turn the volume up a lot', times(10, 'volumeup')], ['louder', times(5, 'volumeup')], ['make it a bit quieter', times(2, 'volumedown')], ['make it way louder', times(10, 'volumeup')],
    ['mute the computer', ['volumemute']], ['show me the desktop', ['win+d']], ['minimize everything', ['win+m']], ['minimise all my windows', ['win+m']],
    ['redo that', ['ctrl+y']]]) assert.deepEqual(keys(p), want, p);
  assert.equal(win('select all')?.needsGpu, undefined, 'not a click on the word "all"');
  assert.equal(win('select all').label, 'selected everything');
  assert.equal(win('paste it here').label, 'pasted');
  assert.deepEqual(win('scroll all the way down').steps, [{ do: 'scroll', direction: 'down', to_end: true }]);
  assert.equal(win('skip ten seconds').media, 'ahead');
  for (const p of ['turn the volume to 50', 'turn it off', 'turn down the brightness', 'turn it up to eleven', 'turn down the invite', 'mute me', 'mute Discord', 'copy this', 'paste the link into Discord', 'go to the desktop folder',
    'make this paragraph louder', 'volume', 'turn up the heating']) assert.equal(keys(p), null, p);
  // Nothing on screen moves: the volume may change while something else runs.
  assert.equal(asideOk(win('volume up'), { command: true, acting: true }), true);
  assert.equal(asideOk(win('paste'), { command: false, acting: false }), false);
}
console.log('instant volume and editing ok');

for (const direction of ['up', 'down']) {
  const words = 'turn the system volume ' + direction + ' one notch';
  assert.deepEqual(win(words).steps, [{ do: 'key', key: 'volume' + direction }]);
  assert.equal(mac(words), null);
  assert.equal(instantCommand(words, { platform: 'linux' }), null);
  for (const suffix of [' in Spotify', ' and send it', ' or two', ' to 80 percent']) {
    assert.equal(win(words + suffix), null);
  }
}

for (const dir of ['up', 'down']) {
  for (const text of [`Turn ${dir} the system volume by one notch.`, `turn system volume ${dir} by 1 notch`, `turn ${dir} system volume one notch`]) {
    assert.deepEqual(win(text).steps, [{ do: 'key', key: 'volume' + dir }]);
    assert.equal(mac(text), null);
    assert.equal(instantCommand(text, { platform: 'linux' }), null);
  }
  for (const text of [`scroll ${dir} a notch`, `Scroll ${dir} by 1 notch.`, `scroll ${dir} one notch`]) {
    assert.deepEqual(win(text), win('scroll ' + dir + ' one'));
    assert.equal(mac(text), null);
  }
}
for (const text of ['turn up the system volume by one notch', 'scroll down one notch']) {
  for (const suffix of ['?', '...', ' in Spotify', ' or two', ' then click send', ' to 20%']) assert.equal(win(text + suffix), null, text + suffix);
  for (const prefix of ['do not ', 'never ', 'what if I ']) assert.equal(win(prefix + text), null);
}
for (const text of ['turn up Spotify by one notch', 'turn system volume up by 2 notch', 'scroll down 20 notch']) assert.equal(win(text), null);
