// The listening session's "was that for me?" (session.mjs) and the screen feed's newest frame (feed.mjs). Run: npm test
import assert from 'node:assert/strict';
import { calledByName, forMe, forMePrompt, redirect, saidYes } from '../session.mjs';
import { FRESH_MS, createFeed } from '../feed.mjs';

for (const t of ['open youtube', 'click the blue button', 'scroll down', 'can you play the next video', 'Engine, what time is it', 'hey engine help me with this', "what's on my screen", 'read this email to me'])
  assert.equal(forMe(t), 'yes', t);
for (const t of ['yeah', 'okay', 'um', 'thanks', '', 'no way'])
  assert.equal(forMe(t), 'no', t);
for (const t of ['I told him we would be there by five', 'what do you think about the game last night'])
  assert.equal(forMe(t), 'ask', t);
// Continuous mode: everything but filler goes through, with no side-model check.
for (const t of ['I told him we would be there by five', 'make the flower stem a bit thinner and curve it to the left', 'go back']) assert.equal(forMe(t, { trust: true }), 'yes', t);
for (const t of ['um', 'okay', 'thanks', '']) assert.equal(forMe(t, { trust: true }), 'no', t);
assert.equal(forMe('Jarvis, open mail', { name: 'Jarvis' }), 'yes', 'the look\'s own name');
// Another app is using the mic (a Discord or game voice chat): only what's said to Engine by name is for it, even
// in continuous mode, which otherwise takes everything.
for (const t of ['Engine, open Spotify', 'hey Engine scroll down', 'Okay Engine, what time is it?', 'pause the music, Engine']) assert.equal(forMe(t, { trust: true, inCall: true }), 'yes', t);
for (const t of ['push B site now', 'open Spotify', 'what time is it', 'the engine in that car is loud', 'Engine', 'um']) assert.equal(forMe(t, { trust: true, inCall: true }), 'no', t);
assert.equal(forMe('Nova, next tab', { wake: 'Nova', inCall: true }), 'yes', 'its wake name counts');
assert.ok(calledByName('yo Engine do it') && !calledByName('start the engine up'));
assert.ok(saidYes('Yes') && saidYes(' yes.') && !saidYes('no') && !saidYes('yesterday') && !saidYes(''));
assert.match(forMePrompt('Neel', 'Engine'), /one word: yes or no/);

let t = 1000;
const feed = createFeed({ now: () => t });
assert.equal(feed.fresh(), null);
const seen = [];
feed.onFrame((f) => seen.push(f.file));
assert.equal(feed.event({ ev: 'frame', file: 'C:\\f0.jpg', window: { id: 7 }, pixels: [800, 600], at: 1 }), true);
assert.equal(feed.fresh()?.file, 'C:\\f0.jpg');
assert.deepEqual(seen, ['C:\\f0.jpg'], 'listeners get each frame');
t += FRESH_MS - 100; feed.event({ ev: 'beat', win: 7 });
t += FRESH_MS - 100;
assert.equal(feed.fresh()?.file, 'C:\\f0.jpg', 'a recent beat of the same window keeps it current');
feed.event({ ev: 'beat', win: 9 });
assert.equal(feed.fresh(), null, 'another window in front: not current');
feed.event({ ev: 'beat', win: 7 });
t += FRESH_MS + 1;
assert.equal(feed.fresh(), null, 'no beat lately: not current');
assert.equal(feed.event({ ev: 'esc2' }), false, 'other events aren\'t the feed\'s');
// A change of mind while it works.
for (const t of ['stop', 'Stop!', 'wait', 'cancel that', 'no, stop', 'never mind', 'hold on']) assert.equal(redirect(t), 'stop', t);
for (const t of ['no, the other one', 'actually open Spotify', 'wait, click Reply instead', 'not that one, the blue one', 'I meant the second email']) assert.equal(redirect(t), 'change', t);
for (const t of ['no', 'open Spotify', 'what time is it', 'stop the music in Spotify', '']) assert.equal(redirect(t), null, t);
console.log('session ok');
