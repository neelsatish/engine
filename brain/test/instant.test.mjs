// Instant commands (instant.mjs): the phrases that run without a model, and the ones that must still go to it.
// Run: npm test
import assert from 'node:assert/strict';
import { REPEAT_MS, cleanPhrase, instantCommand, isBrowserFront, isYouTubeFront, mediaState, mediaSteps, parseKeys } from '../instant.mjs';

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

console.log('instant: ok');
