// Misheard names matched by sound (soundalike.mjs): what counts as the same name, and what never does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nameWords, soundMatch, soundPick, soundsLike } from '../soundalike.mjs';

test('names the recogniser writes as ordinary words sound like the real ones', () => {
  for (const [heard, real] of [['discard', 'Discord'], ['cloud', 'Claude'], ['clawed', 'Claude'], ['blunder', 'Blender'], ['roadblocks', 'Roblox'],
    ['spotifi', 'Spotify'], ['obsidion', 'Obsidian'], ['opra', 'Opera'], ['chatgbt', 'ChatGPT'], ['arav', 'Aarav'], ['jon', 'John'], ['neil', 'Neel'],
    ['sara', 'Sarah'], ['catherine', 'Katherine'], ['stephen', 'Steven'], ['mindcraft', 'Minecraft'], ['krome', 'Chrome'], ['jiminy', 'Gemini'], ['telagram', 'Telegram']]) {
    assert.ok(soundsLike(heard, real) >= 0.6, `${heard} should sound like ${real}`);
  }
});

test('different words are never taken for each other', () => {
  for (const [a, b] of [['word', 'work'], ['slack', 'black'], ['steam', 'team'], ['spotify', 'spotlight'], ['code', 'cold'], ['fire', 'file'], ['zoom', 'room'],
    ['figma', 'sigma'], ['notion', 'motion'], ['email', 'gmail'], ['twitch', 'twitter'], ['canva', 'canvas'], ['game', 'gain'], ['stream', 'steam'], ['it', 'at'], ['go', 'no']]) {
    assert.equal(soundsLike(a, b), 0, `${a} is not ${b}`);
  }
});

test('a name said in two words is the one-word name, and the little words around it are left out', () => {
  assert.deepEqual(nameWords('the Discard window'), ['discard']);
  assert.equal(soundMatch('you tube', 'Lo-fi beats - YouTube')?.as, 'YouTube');
  assert.equal(soundMatch('chat GBT', 'ChatGPT')?.as, 'ChatGPT');
  assert.equal(soundMatch('fire fox', 'Mozilla Firefox')?.as, 'Firefox');
  assert.equal(soundMatch('the discard window', 'Discord | #general')?.as, 'Discord');
  assert.equal(soundMatch('roadblocks studio', 'Roblox Studio')?.as, 'Roblox Studio');
  assert.equal(soundMatch('arav', 'Aarav Patel, online')?.as, 'Aarav');
});

test('every word said has to be in the name, by spelling or by sound', () => {
  assert.equal(soundMatch('discard settings', 'Discord | #general'), null);
  assert.ok(soundMatch('discard settings', 'Discord Settings'));
  assert.equal(soundMatch('a whole sentence that is not a name at all', 'Discord'), null);
  assert.equal(soundMatch('', 'Discord'), null);
  assert.equal(soundMatch('discard', ''), null);
});

test('one clear match is picked; two different names that fit equally are not guessed between', () => {
  const wins = [{ app: 'Opera', title: 'Inbox' }, { app: 'Discord', title: '#general' }, { app: 'Discord', title: 'Friends' }];
  const name = (w) => `${w.app} ${w.title}`;
  assert.equal(soundPick('discard', wins, name)?.item, wins[1]); // the same name twice: the first (nearer the front)
  assert.equal(soundPick('opra', wins, name)?.item, wins[0]);
  assert.equal(soundPick('spotify', wins, name), null);
  assert.equal(soundPick('paint', [{ app: 'Point', title: '' }, { app: 'Pint', title: '' }], name), null); // both as close: no guess
  assert.equal(soundPick('kard', [{ app: 'Cart', title: '' }, { app: 'Card', title: '' }], name)?.item.app, 'Card'); // one clearly closer
  assert.equal(soundPick('discard', [], name), null);
});

test('repeated tab words keep spelling, order and ambiguity local to the current list', () => {
  const tabs = ['Chrome — chatGPT', 'Chrome — ChatGPT', 'Chrome — Planning'];
  const pick = () => soundPick('chat GBT', tabs);
  assert.deepEqual(pick(), { item: tabs[0], ...soundMatch('chat GBT', tabs[0]) });
  tabs.shift();
  assert.equal(pick().as, 'ChatGPT');
  tabs.shift();
  assert.equal(pick(), null);
  assert.equal(soundPick('paint', ['Chrome — Point', 'Chrome — Pint']), null);
  assert.equal(soundPick('discard the draft please right now', tabs), null);
});
