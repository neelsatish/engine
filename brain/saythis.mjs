// "What can I say?": the commands that happen at once, with no model call, as a list of things to say. Until now
// nothing showed them: you found out that "scroll down" or "switch to YouTube" is instant by trying it. The panel's
// Abilities page lists them (the "What to say" tab, searchable), opened by saying "what can I say" or "show commands",
// with the ones that work in the app in front first.
//
// Every phrase here is checked by test/saythis.test.mjs against the code that takes it (instant.mjs's
// instantCommand, dictation.mjs, the stop-listening words in sidekick.mjs), so the list can't promise a command the
// grammar doesn't have. A new instant command gets a row here.
//
// A row: say (the phrase), also (other ways and near relations), does (what happens), group, and where it works:
//   where: 'any' | 'browser' (a browser must be in front) | 'youtube' (a YouTube page must be)
//   needs: 'gpu' (GPU mode on) | 'numbers' (while the numbers show) | 'scroll' (just after a scroll) |
//          'pick' (just after a switch or a click) | 'gpumode' (a PC that has GPU mode)
//   win:   true for Windows only
//   via:   'dictation' | 'listening' when another part of Engine takes it (not instantCommand)

export const SAY = [
  { group: 'Scrolling', say: 'scroll down', also: ['scroll up a little', 'scroll down a lot', 'scroll down 3 times'], does: 'Scrolls the window in front.', where: 'any' },
  { group: 'Scrolling', say: 'scroll down a page', also: ['page up', 'scroll up half a page'], does: 'Scrolls by pages.', where: 'any' },
  { group: 'Scrolling', say: 'scroll to the top', also: ['scroll to the bottom', 'scroll all the way down'], does: 'Goes to the start or the end of the page.', where: 'any' },
  { group: 'Scrolling', say: 'again', also: ['a little more', 'one more'], does: 'The last scroll once more, within 15 seconds of it.', where: 'any', needs: 'scroll' },

  { group: 'Apps and windows', say: 'open Spotify', also: ['open youtube.com', 'launch Notepad'], does: 'Opens an app or a site.', where: 'any' },
  { group: 'Apps and windows', say: 'switch to YouTube', also: ['bring up Spotify', 'focus on Discord'], does: 'Brings an open window or browser tab to the front, minimised ones too.', where: 'any', win: true },
  { group: 'Apps and windows', say: 'the other one', also: ['not that one', 'no, the other one'], does: 'After a switch or a click that took the wrong one of several: the next one.', where: 'any', needs: 'pick' },
  { group: 'Apps and windows', say: 'switch back', also: ['alt tab', 'the other window'], does: 'Goes to the window you were in before.', where: 'any', win: true },
  { group: 'Apps and windows', say: 'snap this window left', also: ['snap it right', 'move it to my other monitor'], does: 'Moves the window in front.', where: 'any', win: true },
  { group: 'Apps and windows', say: 'maximize', also: ['minimize this window', 'restore this window'], does: 'Resizes the window in front.', where: 'any', win: true },
  { group: 'Apps and windows', say: 'zoom in', also: ['zoom out', 'reset the zoom'], does: 'Changes the zoom.', where: 'any' },
  { group: 'Apps and windows', say: 'show the desktop', also: ['minimize everything'], does: 'Puts every window away.', where: 'any', win: true },
  { group: 'Apps and windows', say: 'undo', also: ['undo that', 'redo'], does: 'Undoes the last change in the app in front, or does it again.', where: 'any' },
  { group: 'Apps and windows', say: 'select all', also: ['paste', 'paste it here'], does: 'Selects everything in the app in front, or pastes.', where: 'any' },
  { group: 'Apps and windows', say: 'press control shift t', also: ['press escape', 'hit enter'], does: 'Presses those keys.', where: 'any' },

  { group: 'Clicking', say: 'click Sign in', also: ['tap Settings', 'select Downloads'], does: 'Clicks those words on screen.', where: 'any' },
  { group: 'Clicking', say: 'show numbers', also: ['number everything', 'hide numbers'], does: 'Puts a number on everything that can be clicked.', where: 'any', win: true },
  { group: 'Clicking', say: 'click 7', also: ['number 12', 'seven'], does: 'Clicks the thing with that number.', where: 'any', win: true, needs: 'numbers' },
  { group: 'Clicking', say: 'click the gear icon', also: ['press the play button'], does: 'Clicks something described instead of named.', where: 'any', needs: 'gpu' },
  { group: 'Clicking', say: 'like this video', also: ['subscribe to this channel', 'save this post'], does: 'Presses that button on the page.', where: 'any', needs: 'gpu' },

  { group: 'Browser', say: 'next tab', also: ['previous tab', 'switch tabs'], does: 'Moves between tabs.', where: 'any' },
  { group: 'Browser', say: 'go to tab 3', also: ['close this tab', 'reopen the closed tab', 'new tab'], does: 'Opens, closes and picks tabs.', where: 'browser' },
  { group: 'Browser', say: 'go back', also: ['go forward', 'reload'], does: 'Moves through the pages of this tab.', where: 'browser' },
  { group: 'Browser', say: 'find', also: ['find on this page'], does: 'Opens the find bar.', where: 'browser' },

  { group: 'Music and video', say: 'pause', also: ['play', 'resume the music', 'pause the video'], does: 'Pauses or plays what is playing. Pause never starts something by mistake.', where: 'any' },
  { group: 'Music and video', say: 'next song', also: ['previous song', 'skip this track'], does: 'Changes the track.', where: 'any' },
  { group: 'Music and video', say: 'what song is this', also: ["what's playing"], does: 'Says the title and the artist.', where: 'any', win: true },
  { group: 'Music and video', say: 'volume up', also: ['turn it down a bit', 'louder', 'mute the computer'], does: "Changes the PC's volume.", where: 'any', win: true },
  { group: 'Music and video', say: 'mute the video', also: ['full screen', 'skip ahead', 'rewind'], does: 'Works the video on the page.', where: 'youtube' },

  { group: 'Engine', say: 'start dictating', also: ['stop dictating'], does: 'Types what you say where the cursor is. "New line" and "scratch that" work while it is on.', where: 'any', via: 'dictation' },
  { group: 'Engine', say: 'stop listening', also: ["that's all", 'go to sleep'], does: 'Ends continuous listening.', where: 'any', via: 'listening' },
  { group: 'Engine', say: 'undo that file change', also: ['put that file back'], does: 'Puts back a file I overwrote, as it was before.', where: 'any' },
  { group: 'Engine', say: 'GPU mode on', also: ['GPU mode off', 'GPU status'], does: 'Turns the on-device pointer on or off, or says how it is doing.', where: 'any', needs: 'gpumode' },
  { group: 'Engine', say: 'what can I say', also: ['show commands'], does: 'Opens this list.', where: 'any' },
];

const WHEN = { browser: 'In a browser', youtube: 'On YouTube', gpu: 'While GPU mode is on', numbers: 'While the numbers show' };

/**
 * The list for the panel: [{ say, also, does, group, here, when? }], the rows that work in the app in front first.
 * front: { browser, youtube } (what is in front); gpu: { supported, ready }; numbers: the numbers are showing.
 * here: it would work right now; when: what it needs when it wouldn't ("In a browser"). Rows for another system, or
 * for GPU mode on a PC without it, are left out.
 */
export function sayList({ front = {}, platform = process.platform, gpu = {}, numbers = false } = {}) {
  const win = platform === 'win32';
  const rows = [];
  for (const r of SAY) {
    if (r.win && !win) continue;
    if ((r.needs === 'gpu' || r.needs === 'gpumode') && !gpu.supported) continue;
    const missing = r.where === 'youtube' && !front.youtube ? 'youtube' : r.where === 'browser' && !front.browser ? 'browser'
      : r.needs === 'gpu' && !gpu.ready ? 'gpu' : r.needs === 'numbers' && !numbers ? 'numbers' : null;
    // What is about the app in front comes first, then what works anywhere, then what would need something else.
    const rank = missing ? 3 : r.where === 'youtube' ? 0 : r.where === 'browser' ? 1 : 2;
    rows.push({ rank, row: { say: r.say, also: r.also ?? [], does: r.does, group: r.group, here: !missing, ...(missing ? { when: WHEN[missing] } : {}) } });
  }
  return rows.map((x, i) => ({ ...x, i })).sort((a, b) => a.rank - b.rank || a.i - b.i).map((x) => x.row);
}
