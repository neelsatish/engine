// The draw tool's schema, places, parts and picture fetching. Run: npm test
import assert from 'node:assert/strict';
import { DrawArgs, LIMITS, checkDraw, createParts, describeParts, faviconFor, fitWindow, photoFor, resolveTargets, shapeRadius, windowSized } from '../draw.mjs';

// ---- schema and limits
const ok = (a) => DrawArgs.safeParse(a).success;
assert.ok(ok({ beats: [{ say: 'Click Export.', marks: [{ kind: 'target', at: { text: 'Export' }, label: 'Export' }], wait: 'click' }] }), 'a walkthrough step');
assert.ok(ok({ edit: [{ do: 'recolor', part: 'p2', tone: 'red' }] }), 'edits alone');
assert.deepEqual(checkDraw(DrawArgs.parse({ beats: [{ say: '', marks: [] }] })), ['beat 1: needs say or marks.'], 'an empty beat');
assert.ok(!ok({ beats: [{ say: 'x', marks: [{ kind: 'explode' }] }] }), 'unknown mark');
assert.ok(!ok({ beats: Array.from({ length: LIMITS.beats + 1 }, () => ({ say: 'x', marks: [] })) }), 'too many beats');
assert.ok(!ok({ beats: [{ say: 'x', marks: Array.from({ length: LIMITS.marks + 1 }, () => ({ kind: 'point', at: { x: 1, y: 1 } })) }] }), 'too many marks');
assert.ok(!ok({ beats: [{ say: 'x', marks: [{ kind: 'note', text: 'hi', tone: 'neon' }] }] }), 'unknown tone');
assert.ok(!ok({ beats: [{ say: 'x', marks: [], wait: 'forever' }] }), 'unknown wait');
assert.deepEqual(checkDraw({}), ['Give beats to draw, or edit to change what is drawn.']);
assert.deepEqual(checkDraw({ beats: [{ say: 'Here.', marks: [{ kind: 'ring', at: { text: 'Share' } }] }] }), []);
assert.match(checkDraw({ beats: [{ say: 'x', marks: [{ kind: 'ring' }] }] })[0], /beat 1 mark 1 \(ring\): needs at/);
assert.match(checkDraw({ beats: [{ say: 'x', marks: [{ kind: 'connect', at: { text: 'a' } }] }] })[0], /needs to/);
assert.match(checkDraw({ beats: [{ say: 'x', marks: [{ kind: 'trace', points: [[1, 1]] }] }] })[0], /needs points/);
assert.match(checkDraw({ beats: [{ say: 'x', marks: [{ kind: 'note', text: 'n' }], wait: 'click' }] })[0], /wait needs a mark/);
assert.match(checkDraw({ beats: [{ say: 'x', marks: [{ kind: 'button', text: 'Next' }] }] })[0], /needs action/);
assert.match(checkDraw({ beats: [{ say: 'x', marks: [{ kind: 'emote', name: 'dance' }] }] })[0], /needs name/);
assert.match(checkDraw({ edit: [{ do: 'recolor', part: 'p1' }] })[0], /recolor needs tone/);
assert.match(checkDraw({ edit: [{ do: 'erase' }] })[0], /needs part/);
assert.deepEqual(checkDraw({ edit: [{ do: 'clear' }] }), [], 'start over needs no part');
console.log('draw schema tests: passed');

// ---- the shape rule: round for small square things, a pill for thin ones, a rounded box for big ones and fields
assert.equal(shapeRadius(24, 24, 'checkbox'), 12, 'checkbox is round');
assert.equal(shapeRadius(90, 28, 'button'), 14, 'thin button is a pill');
assert.equal(shapeRadius(64, 60, 'button'), 30, 'small square button is round');
assert.equal(shapeRadius(300, 200, ''), 18, 'big area: gently rounded');
assert.equal(shapeRadius(300, 28, 'text field'), 4, 'a field stays a box even when thin');
assert.equal(shapeRadius(300, 28, 'button', 6), 6, 'r overrides');
console.log('shape radius tests: passed');

// ---- places, with a fake screen
{
  const seen = [];
  const look = {
    text: async (t) => { seen.push(['text', t]); if (t === 'Missing') throw new Error('No button reads "Missing"'); return { bounds: [100, 200, 80, 24], role: 'button', text: t }; },
    id: async (n) => { seen.push(['id', n]); return { id: n + 1, bounds: [10, 10, 24, 24], role: 'checkbox', label: 'Agree' }; },
    pixel: async (x, y) => [x * 2, y * 2 + 40],
  };
  const beats = [{ say: 'Open Format, then tick Agree.', marks: [
    { kind: 'target', at: { text: 'Format' }, label: 'Format' },
    { kind: 'ring', at: { id: 7 } },
    { kind: 'point', at: { x: 10, y: 10 } },
    { kind: 'frame', at: { x: 10, y: 10, w: 50, h: 20 } },
    { kind: 'trace', points: [[0, 0], [10, 0], [10, 10]] },
    { kind: 'connect', at: { text: 'Format' }, to: { x: 5, y: 5 } },
    { kind: 'flow', nodes: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }], links: [{ from: 'a', to: 'b' }] },
    { kind: 'note', text: 'remember' },
  ], wait: 'click' }];
  const [b] = await resolveTargets(beats, look);
  assert.equal(b.wait, 'click');
  assert.deepEqual(b.marks[0].at, { rect: [100, 200, 80, 24], r: 12, role: 'button', name: 'Format' }, 'text: exact bounds, pill');
  assert.deepEqual(b.marks[1].at, { rect: [10, 10, 24, 24], r: 12, role: 'checkbox', name: 'Agree', live: 8 }, 'id: the live control');
  assert.deepEqual(b.marks[2].at.rect, [6, 46, 28, 28], 'a pixel: a small spot round it');
  // Regression: x, y with w, h was read as the top-left corner while models gave the centre, so loops sat low and right.
  assert.deepEqual(b.marks[3].at.rect, [-30, 40, 100, 40], 'pixels with w, h: x, y is the centre, both corners mapped');
  assert.deepEqual(b.marks[4].points, [[0, 40], [20, 40], [20, 60]], 'paths map every point');
  assert.deepEqual(b.marks[5].to.rect, [-4, 36, 28, 28]);
  assert.ok(b.marks[6].lay, 'flows are laid out for the overlay');
  assert.equal(b.marks[7].at, undefined, 'cards need no place');
  await assert.rejects(resolveTargets([{ say: 'x', marks: [{ kind: 'ring', at: { text: 'Missing' } }] }], look), /beat 1 mark 1 \(ring\): No button reads "Missing"/);
  // With the app's controls known, a pixel loop near one snaps to it; text and point marks don't ask.
  const asked = [];
  const [s2] = await resolveTargets([{ say: 'x', marks: [{ kind: 'ring', at: { x: 10, y: 10, w: 50, h: 20 } }, { kind: 'point', at: { x: 5, y: 5 } }] }], { ...look, snap: async (r) => { asked.push(r); return [-28, 42, 100, 40]; } });
  assert.deepEqual(s2.marks[0].at.rect, [-28, 42, 100, 40], 'snapped to the control');
  assert.equal(asked.length, 1, 'only the loop with w, h snaps');
  // A pixel guess is fitted to what's really drawn first (letters, icons, shapes); the control snap is only the fallback.
  const fitted = [], snapped = [];
  const fitLook = { ...look, refine: async (r) => { fitted.push(r); return r[2] === 28 ? [8, 48, 6, 6] : [-26, 43, 96, 34]; }, snap: async (r) => { snapped.push(r); return [0, 0, 1, 1]; } };
  const [s3] = await resolveTargets([{ say: 'x', marks: [{ kind: 'ring', at: { x: 10, y: 10, w: 50, h: 20 } }, { kind: 'point', at: { x: 5, y: 5 } }] }], fitLook);
  assert.deepEqual(s3.marks.map((m) => m.at.rect), [[-26, 43, 96, 34], [8, 48, 6, 6]], 'both fitted to the pixels');
  assert.equal(snapped.length, 0, 'no control snap once the pixels fit');
  const [s4] = await resolveTargets([{ say: 'x', marks: [{ kind: 'ring', at: { x: 10, y: 10, w: 50, h: 20 } }] }], { ...fitLook, refine: async () => null });
  assert.deepEqual(s4.marks[0].at.rect, [0, 0, 1, 1], 'nothing clear in the pixels: the control snap still helps');
  // every: one mark per place the text appears, in reading order; none at all is an error.
  const many = { ...look, textAll: async (t) => (t === 's' ? [{ bounds: [10, 20, 7, 9] }, { bounds: [30, 20, 7, 9] }, { bounds: [12, 50, 7, 9] }] : []) };
  const [s5] = await resolveTargets([{ say: 'x', marks: [{ kind: 'ring', at: { text: 's', every: true } }, { kind: 'label', text: 'hi', at: { x: 1, y: 1 } }] }], many);
  assert.deepEqual(s5.marks.map((m) => [m.kind, m.at.rect]), [['ring', [10, 20, 7, 9]], ['ring', [30, 20, 7, 9]], ['ring', [12, 50, 7, 9]], ['label', [-12, 28, 28, 28]]]);
  await assert.rejects(resolveTargets([{ say: 'x', marks: [{ kind: 'ring', at: { text: 'zz', every: true } }] }], many), /"zz" isn't on screen/);
  // within: only the matches in that part of the screenshot (pixel maps x*2, y*2+40, so 0..15 px covers x 0..30, y 40..70).
  const [s6] = await resolveTargets([{ say: 'x', marks: [{ kind: 'ring', at: { text: 's', every: true, within: { x: 7.5, y: 7.5, w: 15, h: 15 } } }] }], many);
  assert.deepEqual(s6.marks.map((m) => m.at.rect), [[10, 20, 7, 9]].filter(() => false).concat([[12, 50, 7, 9]]), 'only the s inside the area');
  // Regression: text that appears more than once asks for within, but within without every was ignored, so the same
  // error came back every time. Now it picks the one in that area.
  const [s7] = await resolveTargets([{ say: 'x', marks: [{ kind: 'ring', at: { text: 's', within: { x: 7.5, y: 7.5, w: 15, h: 15 } } }] }], many);
  assert.deepEqual(s7.marks.map((m) => m.at.rect), [[12, 50, 7, 9]], 'within alone: the one in that area');
  assert.ok(DrawArgs.safeParse({ beats: [{ say: 'x', marks: [{ kind: 'ring', at: { text: 's', every: true } }] }] }).success, 'every is in the schema');
  console.log('draw target tests: passed');
}

// ---- frames round whole windows
{
  // Regression: "point to each window" on a 3×2 grid of 600×533-point windows. The model's boxes (pixels of a
  // 1568×1018 screenshot of an 1800-point-wide screen) were right, but each was refitted to "what's drawn there",
  // which joined the neighbouring windows in: the helper gave back boxes 900 to 1300 points wide.
  const grid = [[600, 572, 600, 533], [1200, 572, 600, 533], [600, 39, 600, 533], [0, 572, 600, 533], [1200, 39, 600, 533], [0, 39, 600, 533]];
  const S = 1800 / 1568, refits = [];
  const look = {
    pixel: async (x, y) => [Math.round(x * S), Math.round(y * S)],
    refine: async (r) => { refits.push(r); return r[2] > 200 ? [0, 0, 923.8, 654.4] : [20, 50, 30, 30]; },
    windows: async () => grid,
  };
  const frame = (x, y, w, h) => ({ kind: 'frame', at: { x, y, w, h } });
  const logged = [frame(261, 265, 495, 460), frame(783, 265, 515, 460), frame(1303, 265, 500, 460), frame(261, 730, 495, 460), frame(783, 730, 515, 460), frame(1303, 730, 500, 460)];
  const [w1] = await resolveTargets([{ say: 'Six panes.', marks: logged }], look);
  assert.deepEqual(w1.marks.map((m) => m.at.rect), [[0, 39, 600, 533], [600, 39, 600, 533], [1200, 39, 600, 533], [0, 572, 600, 533], [600, 572, 600, 533], [1200, 572, 600, 533]], 'each frame sits on its window');
  assert.equal(refits.length, 0, 'window-sized boxes are not refitted to drawn content');
  // The looser boxes of the first try (up to 26 points off an edge) still land on their windows.
  const [w2] = await resolveTargets([{ say: 'x', marks: [frame(255, 730, 490, 440), frame(783, 270, 520, 450)] }], look);
  assert.deepEqual(w2.marks.map((m) => m.at.rect), [[0, 572, 600, 533], [600, 39, 600, 533]]);
  // A big box round no window (a pane, a picture) stays as the model gave it.
  const [w3] = await resolveTargets([{ say: 'x', marks: [frame(785, 455, 1110, 625)] }], look);
  assert.deepEqual(w3.marks[0].at.rect, [264, 164, 1274, 717], 'no window there: the box as given');
  const [w4] = await resolveTargets([{ say: 'x', marks: [frame(785, 455, 1110, 625)] }], { pixel: look.pixel, refine: look.refine });
  assert.deepEqual(w4.marks[0].at.rect, [264, 164, 1274, 717], 'no window list: the box as given');
  assert.equal(refits.length, 0);
  // Small things are still fitted to what's drawn, windows open or not.
  const [w5] = await resolveTargets([{ say: 'x', marks: [{ kind: 'ring', at: { x: 30, y: 60, w: 40, h: 40 } }] }], look);
  assert.deepEqual(w5.marks[0].at.rect, [20, 50, 30, 30], 'a small box is still refitted');
  assert.equal(refits.length, 1);
  assert.ok(windowSized([0, 0, 568, 528]) && !windowSized([0, 0, 300, 40]) && !windowSized([0, 0, 120, 400]), 'window-sized: big both ways');
  assert.deepEqual(fitWindow([15, 40, 568, 528], grid), [0, 39, 600, 533]);
  assert.equal(fitWindow([15, 40, 568, 528], []), null);
  assert.equal(fitWindow([60, 40, 540, 528], grid), null, 'an edge 60 points off: not that window');
  // Two windows fit (one stacked a few points off the other): the closer one; the frontmost when equally close.
  assert.deepEqual(fitWindow([10, 40, 600, 533], [[0, 39, 600, 533], [12, 41, 600, 533]]), [12, 41, 600, 533]);
  assert.deepEqual(fitWindow([5, 39, 600, 533], [[0, 39, 600, 533], [10, 39, 600, 533]]), [0, 39, 600, 533]);
  console.log('draw window frame tests: passed');
}

// ---- parts: ids in order, never reused; screen marks clear on their own, cards stay
{
  const p = createParts();
  const ids = p.assign([{ marks: [{ kind: 'ring', at: { name: 'Export' } }, { kind: 'emote', name: 'hype' }, { kind: 'card', heading: 'Interest' }] }]);
  assert.deepEqual(ids, ['p1', 'p2'], 'emotes get no id');
  assert.equal(p.describe(), 'p1 ring “Export”, p2 card “Interest”');
  assert.equal(p.screenCount, 1);
  p.clearScreen();
  assert.deepEqual(p.ids, ['p2'], 'the card stays');
  assert.deepEqual(p.assign([{ marks: [{ kind: 'label', text: 'here', at: {} }] }]), ['p3'], 'ids are never reused');
  p.remove('p2');
  assert.equal(p.has('p2'), false);
  assert.equal(describeParts([['p9', { desc: 'note “x”' }]]), 'p9 note “x”');
  p.assign([{ marks: [{ kind: 'note', text: 'a' }, { kind: 'note', text: 'b' }] }]);
  p.clear((id) => id === 'p4');
  assert.deepEqual(p.ids, ['p4'], 'clear keeps what keep() names (a pinned card)');
  // Regression: eight cards in one drawing filled the screen and the last was drawn on top of the first. Only a
  // few stay up: the oldest are forgotten (screen marks and cards that don't count are left alone).
  const q = createParts();
  q.assign([{ marks: [{ kind: 'ring', at: { name: 'Export' } }, ...['a', 'b', 'c', 'd', 'e', 'f'].map((text) => ({ kind: 'note', text }))] }]);
  assert.deepEqual(q.trimCards(LIMITS.cardsShown, (id) => id === 'p2'), ['p3'], 'the oldest card that counts goes');
  assert.deepEqual(q.ids, ['p1', 'p2', 'p4', 'p5', 'p6', 'p7']);
  assert.deepEqual(q.trimCards(LIMITS.cardsShown), ['p2'], 'now p2 counts too');
  assert.deepEqual(q.trimCards(LIMITS.cardsShown), [], 'four cards: nothing to close');
  // The overlay closes them by the same number.
  const { readFileSync } = await import('node:fs');
  assert.ok(readFileSync(new URL('../../ui/overlay/ink.js', import.meta.url), 'utf8').includes(`const MAX_CARDS = ${LIMITS.cardsShown};`), 'the overlay and the sidecar agree on how many cards stay up');
  console.log('draw parts tests: passed');
}

// ---- photos and favicons go through the URL rules, with size caps
{
  const calls = [];
  const res = (status, body, headers = {}) => ({ status, ok: status >= 200 && status < 300, headers: { get: (k) => headers[k.toLowerCase()] ?? null }, arrayBuffer: async () => Buffer.from(body) });
  const png = Buffer.from([137, 80, 78, 71]);
  const fake = (routes) => async (url) => { calls.push(url); const r = routes[url]; if (!r) return res(404, ''); return r(); };
  const wiki = fake({
    'https://en.wikipedia.org/api/rest_v1/page/summary/Jet_engine': () => res(200, JSON.stringify({ title: 'Jet engine', thumbnail: { source: 'https://upload.wikimedia.org/jet.png' } }), { 'content-type': 'application/json' }),
    'https://upload.wikimedia.org/jet.png': () => res(200, png, { 'content-type': 'image/png' }),
  });
  const p = await photoFor({ query: 'jet engine' }, { fetchImpl: wiki });
  assert.equal(p.src, `data:image/png;base64,${png.toString('base64')}`, 'a data URL the overlay can dither');
  assert.equal(p.title, 'Jet engine');
  await assert.rejects(photoFor({ url: 'http://192.168.0.2/cam.png' }, { fetchImpl: wiki }), /Blocked for safety/, 'local network');
  const bounce = fake({ 'https://example.com/a.png': () => res(302, '', { location: 'http://localhost/secret.png' }) });
  await assert.rejects(photoFor({ url: 'https://example.com/a.png' }, { fetchImpl: bounce }), /Blocked for safety/, 'a redirect to this computer');
  const big = fake({ 'https://example.com/big.png': () => res(200, Buffer.alloc(LIMITS.photoBytes + 1), { 'content-type': 'image/png' }) });
  await assert.rejects(photoFor({ url: 'https://example.com/big.png' }, { fetchImpl: big }), /too big/);
  const html = fake({ 'https://example.com/page': () => res(200, '<html>', { 'content-type': 'text/html' }) });
  await assert.rejects(photoFor({ url: 'https://example.com/page' }, { fetchImpl: html }), /isn't a picture/);
  const ico = fake({ 'https://news.example.org/favicon.ico': () => res(200, png, { 'content-type': 'image/x-icon' }) });
  assert.match(await faviconFor('https://news.example.org/story?id=1', { fetchImpl: ico }), /^data:image\/x-icon;base64,/);
  const n = calls.length;
  await faviconFor('https://news.example.org/other', { fetchImpl: ico });
  assert.equal(calls.length, n, 'favicons are cached per site');
  assert.equal(await faviconFor('https://nothing.example.net/', { fetchImpl: fake({}) }), null, 'no favicon: a dot instead');
  assert.equal(await faviconFor('javascript:alert(1)'), null, 'not a web link');
  // Looked-at pictures: labels are refused until the picture has been seen, and the card then gets that same picture.
  const { createPhotos } = await import('../draw.mjs');
  const photos = createPhotos({ fetchImpl: wiki, max: 2 });
  const labelled = [{ say: 'x', marks: [{ kind: 'note', text: 'n' }, { kind: 'photo', query: 'Jet engine', labels: [{ text: 'fan', x: 0.2, y: 0.5 }] }] }];
  assert.match(photos.unseen(labelled), /^beat 1 mark 2 \(photo\): labels go on a picture you have looked at[^\n]*First call see_photo with \{"query":"Jet engine"\}/);
  assert.equal(photos.unseen([{ say: 'x', marks: [{ kind: 'photo', query: 'Jet engine' }] }]), null, 'a photo without labels needs no look');
  const before = calls.length, shown = await photos.see({ query: 'jet engine' });
  assert.deepEqual(shown, { title: 'Jet engine', mediaType: 'image/png', data: png.toString('base64') }, 'the picture comes back for the model to look at');
  assert.equal(photos.unseen(labelled), null, 'seen (whatever the capitals): labels are allowed');
  const fetched = calls.length;
  assert.equal((await photos.get({ kind: 'photo', query: 'Jet engine' })).title, 'Jet engine');
  assert.equal(calls.length, fetched, 'the card shows the picture that was looked at, not a second download');
  assert.ok(fetched > before);
  await assert.rejects(photos.see({}), /Give query/);
  await assert.rejects(photos.see({ url: 'http://192.168.0.2/cam.png' }), /Blocked for safety/, 'looking goes through the URL rules too');
  const svg = fake({ 'https://example.com/logo.svg': () => res(200, '<svg/>', { 'content-type': 'image/svg+xml' }) });
  await assert.rejects(createPhotos({ fetchImpl: svg }).see({ url: 'https://example.com/logo.svg' }), /can't be looked at here/, 'a drawing file can be shown on a card but not looked at');
  assert.match(photos.unseen([{ say: 'x', marks: [{ kind: 'photo', url: 'https://example.com/a.png', labels: [{ text: 'a', x: 0, y: 0 }] }] }]), /see_photo with \{"url":"https:\/\/example.com\/a.png"\}/);
  console.log('photo and favicon tests: passed');
}

// Regression: a timeline event of 41+ characters failed the whole draw call; event text wraps now, up to 60.
{
  const tl = (text) => ({ beats: [{ say: 'When.', marks: [{ kind: 'timeline', events: [{ when: 'c. 330 BC', text }] }] }] });
  assert.ok(ok(tl('Aristotle gives strong evidence for a round Earth')), 'a 49-character event');
  assert.ok(!ok(tl('x'.repeat(61))), 'past 60 still fails');
  console.log('timeline schema tests: passed');
}

// ---- the kinds with a structure of their own: flow, table, bars, geometry, quiz, photo labels
{
  const { checkFlow, flowLayers, CARDS } = await import('../draw.mjs');
  const one = (mark) => checkDraw({ beats: [{ say: 'x', marks: [mark] }] });
  const fine = (mark, why) => { assert.ok(ok({ beats: [{ say: 'x', marks: [mark] }] }), `${why}: fits the schema`); assert.deepEqual(one(mark), [], why); };
  for (const k of ['flow', 'table', 'bars', 'geometry', 'quiz']) assert.ok(CARDS.includes(k), `${k} is a card`);
  for (const k of ['map', 'math', 'molecule', 'model']) assert.ok(!CARDS.includes(k), `${k} was removed`);

  // flow
  const nodes = ['a', 'b', 'c', 'd'].map((id) => ({ id, text: id.toUpperCase() }));
  fine({ kind: 'flow', dir: 'right', nodes, links: [{ from: 'a', to: 'b', label: 'then', flow: true }, { from: 'b', to: 'c' }] }, 'a flow');
  assert.match(checkFlow({ nodes: [nodes[0]] })[0], /needs nodes \(at least 2/);
  assert.match(checkFlow({ nodes, links: [{ from: 'a', to: 'zz' }] })[0], /link 1: no node has the id "zz" \(nodes: "a", "b", "c", "d"\)/, 'an unknown id is named, with the ones there are');
  assert.match(checkFlow({ nodes: [...nodes, nodes[0]], links: [{ from: 'a', to: 'b' }] })[0], /two nodes share the id "a"/);
  assert.match(checkFlow({ nodes, links: [{ from: 'a', to: 'a' }] })[0], /goes from "a" to itself/);
  assert.match(checkFlow({ nodes, links: [] }).join(' '), /needs links/);
  assert.match(one({ kind: 'flow', dir: 'up', nodes, links: [{ from: 'a', to: 'b' }] })[0], /dir for a flow is down or right/);
  assert.match(one({ kind: 'scroll', at: { text: 'x' }, dir: 'right' })[0], /dir for scroll is up or down/);
  // a chain: one node per layer, in order
  assert.deepEqual(flowLayers(nodes, [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'c', to: 'd' }]), { layers: [['a'], ['b'], ['c'], ['d']], via: {}, back: [] });
  // a tree: children share a layer, in the order of their parents
  assert.deepEqual(flowLayers(nodes, [{ from: 'a', to: 'b' }, { from: 'a', to: 'c' }, { from: 'c', to: 'd' }]).layers, [['a'], ['b', 'c'], ['d']]);
  // a loop: the link that closes it is turned round (back) and gets a lane past the layer between
  const loop = flowLayers(nodes.slice(0, 3), [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'c', to: 'a' }]);
  assert.deepEqual(loop.back, [2], 'the closing link is the back one');
  assert.deepEqual(loop.layers.map((l) => l.filter((id) => !id.startsWith('~'))), [['a'], ['b'], ['c']]);
  assert.deepEqual(loop.via[2], ['~2.1'], 'and it passes beside b, not under it');
  // nothing but a loop still gets layers, and a late start sits just above what it feeds
  assert.equal(flowLayers(nodes.slice(0, 2), [{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }]).layers.length, 2);
  assert.deepEqual(flowLayers(nodes, [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'd', to: 'c' }]).layers, [['a'], ['b', 'd'], ['c']]);
  // links cross as little as the order allows: a→d, b→c with c listed first puts d under a
  assert.deepEqual(flowLayers([{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }], [{ from: 'a', to: 'd' }, { from: 'b', to: 'c' }]).layers, [['a', 'b'], ['d', 'c']]);
  console.log('flow tests: passed');

  // table and bars
  fine({ kind: 'table', title: 'Languages', columns: ['', 'Python', 'Rust'], rows: [['Easy to start', 'yes', 'no'], ['Speed', 'slow', 'fast']] }, 'a table');
  assert.match(one({ kind: 'table', columns: ['a', 'b', 'c'], rows: [['1', '2', '3'], ['1', '2']] })[0], /row 2 has 2 cells but there are 3 columns/);
  assert.match(one({ kind: 'table', columns: ['a'], rows: [['1']] })[0], /needs columns/);
  assert.match(one({ kind: 'table', columns: ['a', 'b'] })[0], /needs rows/);
  assert.ok(!ok({ beats: [{ say: 'x', marks: [{ kind: 'table', columns: Array(LIMITS.columns + 1).fill('c'), rows: [] }] }] }), 'too many columns');
  assert.ok(!ok({ beats: [{ say: 'x', marks: [{ kind: 'table', columns: ['a', 'b'], rows: Array(LIMITS.rows + 1).fill(['1', '2']) }] }] }), 'too many rows');
  fine({ kind: 'bars', unit: 'm', bars: [{ label: 'Everest', value: 8849 }, { label: 'K2', value: 8611, tone: 'amber' }] }, 'bars');
  assert.match(one({ kind: 'bars', bars: [{ label: 'a', value: 1 }] })[0], /needs bars \(at least 2/);
  assert.match(one({ kind: 'bars', bars: [{ label: 'a', value: 1 }, { label: 'b', value: -2 }] })[0], /bar 2 \("b"\): value must be 0 or more/);
  assert.match(one({ kind: 'bars', bars: [{ label: 'a', value: 0 }, { label: 'b', value: 0 }] })[0], /every value is 0/);

  // labels on a photo: fractions of the picture
  fine({ kind: 'photo', query: 'Acoustic guitar', labels: [{ text: 'neck', x: 0.5, y: 0.3 }] }, 'a labelled photo');
  assert.match(one({ kind: 'photo', query: 'Acoustic guitar', labels: [{ text: 'neck', x: 220, y: 90 }] })[0], /label 1 \("neck"\): x and y are fractions of the picture/);
  console.log('table, bars and label tests: passed');

  // geometry and quizzes
  const tri = [{ id: 'A', x: 0, y: 0 }, { id: 'B', x: 4, y: 0 }, { id: 'C', x: 1, y: 3 }];
  fine({ kind: 'geometry', vertices: tri, lines: [{ from: 'A', to: 'B', label: 'c' }, { from: 'B', to: 'C' }, { from: 'C', to: 'A', dash: true }], angles: [{ at: 'A', from: 'B', to: 'C', label: 'α' }], circles: [{ at: 'A', r: 1 }] }, 'a figure');
  assert.match(one({ kind: 'geometry', vertices: tri, lines: [{ from: 'A', to: 'D' }] })[0], /line 1: no vertex has the id "D" \(vertices: "A", "B", "C"\)/);
  assert.match(one({ kind: 'geometry', vertices: tri, lines: [{ from: 'A', to: 'B' }], angles: [{ at: 'A', from: 'A', to: 'B' }] })[0], /must be three different vertices/);
  assert.match(one({ kind: 'geometry', vertices: tri, circles: [{ at: 'A', r: 0 }] })[0], /r must be above 0/);
  assert.match(one({ kind: 'geometry', vertices: tri })[0], /needs lines/);
  assert.match(one({ kind: 'geometry', vertices: [tri[0]] })[0], /needs vertices \(at least 2/);
  assert.match(one({ kind: 'geometry', vertices: [tri[0], tri[0]], lines: [{ from: 'A', to: 'A' }] }).join(' '), /two vertices share the id "A"/);
  const q = { text: 'Which planet is closest to the Sun?', options: ['Venus', 'Mercury', 'Mars'], answer: 'Mercury', explain: 'It orbits at about 58 million km.' };
  fine({ kind: 'quiz', title: 'Planets', questions: [q] }, 'a quiz');
  assert.match(one({ kind: 'quiz', questions: [{ ...q, answer: 'Earth' }] })[0], /question 1: answer must be one of its options, word for word \(options: "Venus", "Mercury", "Mars"\)/);
  assert.match(one({ kind: 'quiz', questions: [{ ...q, options: ['Mars', 'mars '] , answer: 'Mars' }] })[0], /two options are the same/);
  assert.ok(!ok({ beats: [{ say: 'x', marks: [{ kind: 'quiz', questions: [{ ...q, options: ['only one'] }] }] }] }), 'a question needs two options');
  assert.match(one({ kind: 'quiz' })[0], /needs questions/);
  // A quiz answered on screen: the score and what was missed, in words for the model's next request.
  const { quizNote } = await import('../draw.mjs');
  const [qb] = await resolveTargets([{ say: 'x', marks: [{ kind: 'quiz', title: 'Planets', questions: [q, { text: 'Biggest planet?', options: ['Jupiter', 'Saturn'], answer: 'Jupiter' }, { text: 'Red planet?', options: ['Mars', 'Venus'], answer: 'Mars' }] }] }], {});
  assert.equal(quizNote(qb.marks[0], [1, 0, 0]), 'They answered the quiz “Planets” on screen by clicking: 3 of 3 right.');
  assert.equal(quizNote(qb.marks[0], [1, 1]), 'They answered the quiz “Planets” on screen by clicking: 1 of 3 right. Missed: “Biggest planet?” (they picked “Saturn”; the answer is “Jupiter”); “Red planet?” (they skipped it; the answer is “Mars”).');
  assert.match(quizNote(qb.marks[0], ['x', 99, -1]), /0 of 3 right/, 'anything that is not one of the options counts as skipped');
  assert.equal(quizNote(undefined, [0]), null, 'a quiz that is no longer on screen says nothing');
  console.log('geometry and quiz tests: passed');

  // what reaches the overlay is already worked out
  const [b] = await resolveTargets([{ say: 'x', marks: [
    { kind: 'flow', nodes: nodes.slice(0, 2), links: [{ from: 'a', to: 'b' }] },
    { kind: 'quiz', questions: [{ ...q, answer: ' mercury' }] },
  ] }], {});
  assert.deepEqual(b.marks[0].lay.layers, [['a'], ['b']], 'a flow arrives with its layers');
  assert.equal(b.marks[1].questions[0].right, 1, 'a quiz with which option is right');
  const parts = createParts();
  parts.assign([{ marks: [{ kind: 'table', columns: ['Name', 'Speed'], rows: [['a', 'b']] }, { kind: 'bars', bars: [{ label: 'Everest', value: 8849 }, { label: 'K2', value: 8611 }] }, { kind: 'flow', nodes: [{ id: 'a', text: 'Start' }], links: [] }] }]);
  assert.equal(parts.describe(), 'p1 table “Name, Speed”, p2 bars “Everest”, p3 flow “Start”', 'new cards are named in the result');
  console.log('worked-out card tests: passed');
}

{ // Gemini Flash-Lite's shapes (#81, from a user's log): a lone mark's fields on its beat or on the call, label for a
  // button's text. Each is moved into marks, so the card draws instead of failing or drawing nothing.
  const tidy = (a) => DrawArgs.parse(a);
  const onBeat = tidy({ beats: [{ say: 'Steps.', kind: 'card', heading: 'Change Your Wallpaper', items: ['Open Settings', 'Pick Background'] }] });
  assert.deepEqual(onBeat.beats[0].marks, [{ kind: 'card', heading: 'Change Your Wallpaper', items: ['Open Settings', 'Pick Background'] }]);
  assert.deepEqual(checkDraw(onBeat), []);
  const emptyMarks = tidy({ beats: [{ say: 'Ha.', kind: 'card', heading: 'Ben 23 vs Ben Prime', items: ['Drip'], marks: [] }] });
  assert.equal(emptyMarks.beats[0].marks[0].heading, 'Ben 23 vs Ben Prime', 'marks: [] with the card on the beat');
  const onCall = tidy({ card_size: 'small', items: ['Open Windows Settings'], heading: 'Change Your Wallpaper', beats: [{ say: 'Here.', marks: [{ kind: 'card' }] }] });
  assert.deepEqual(onCall.beats[0].marks, [{ kind: 'card', card_size: 'small', items: ['Open Windows Settings'], heading: 'Change Your Wallpaper' }]);
  const sayOnCall = tidy({ say: 'Groups.', beats: [{ kind: 'mindmap', title: 'Groups', branches: [{ text: 'Metals' }, { text: 'Gases' }] }] });
  assert.equal(sayOnCall.beats[0].say, 'Groups.'); assert.equal(sayOnCall.beats[0].marks[0].kind, 'mindmap'); assert.deepEqual(checkDraw(sayOnCall), []);
  const button = tidy({ beats: [{ say: 'Go.', marks: [{ kind: 'button', label: 'Open Settings', action: { do: 'open', value: 'ms-settings:' } }] }] });
  assert.equal(button.beats[0].marks[0].text, 'Open Settings'); assert.deepEqual(checkDraw(button), []);
  assert.equal(tidy({ beats: [{ say: 'Hi.', kind: 'card', title: 'Hello' }] }).beats[0].marks[0].heading, 'Hello', "a card's title as its heading");
  // Well-formed calls are left as they are; two marks and a stray field aren't guessed at.
  const fine = { beats: [{ say: 'x', marks: [{ kind: 'card', heading: 'A' }] }] };
  assert.deepEqual(tidy(fine), fine);
  assert.equal(tidy({ beats: [{ say: 'x', heading: 'H', marks: [{ kind: 'card', text: 'a' }, { kind: 'card', text: 'b' }] }] }).beats[0].marks.every((m) => !m.heading), true);
  console.log('draw tidy tests: passed');
}

{ // #117: a beat without its spoken line (or with the line on the call) drew nothing: "expected string → at beats[0].say".
  const a = DrawArgs.parse({ target: 'screen', beats: [{ marks: [{ kind: 'point', at: { text: 'Start' } }] }, { marks: [{ kind: 'point', at: { text: 'End' } }] }] });
  assert.deepEqual(a.beats.map((b) => b.say), ['', ''], 'no line: drawn without a caption');
  assert.deepEqual(checkDraw(a), [], 'and nothing else is wrong with it');
  const b = DrawArgs.parse({ say: 'WWII timeline', beats: [{ marks: [{ kind: 'point', at: { text: 'Start' } }] }, { say: 'The end.', marks: [] }] });
  assert.deepEqual(b.beats.map((x) => x.say), ['WWII timeline', 'The end.'], "the call's line goes on its first beat");
}
