// Dictation mode's words (dictation.mjs): what starts and stops it, and what a take becomes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_SCRATCH, dictationCommand, dictationTake } from '../dictation.mjs';

test('only the whole phrase starts or stops it', () => {
  for (const t of ['start dictating', 'Start dictation.', 'Engine, start dictating', 'dictation mode', 'begin dictation mode', 'dictate', 'type what I say', 'please start dictating']) assert.equal(dictationCommand(t), 'start', t);
  for (const t of ['stop dictating', 'Stop dictation.', 'end dictation', "I'm done dictating", 'dictation off', 'exit dictation mode']) assert.equal(dictationCommand(t), 'stop', t);
  for (const t of ['start dictating a letter to my landlord', 'dictate this to Sam and send it', 'stop', 'what is dictation', 'start', 'the dictation was long', '']) assert.equal(dictationCommand(t), null, t);
});

test('a take is typed as it was said, with a space after it', () => {
  assert.deepEqual(dictationTake('Hello there.'), { steps: [{ do: 'type', text: 'Hello there. ' }], typed: 13 });
  assert.deepEqual(dictationTake('  scroll   down '), { steps: [{ do: 'type', text: 'scroll down ' }], typed: 12 }, 'a command is only words here');
  assert.equal(dictationTake('   '), null);
  assert.equal(dictationTake('héllo 👋').typed, 8, 'counted in characters, as backspace takes them');
});

test('the edits are keys, not text', () => {
  assert.deepEqual(dictationTake('New line.').steps, [{ do: 'key', key: 'shift+enter' }]);
  assert.deepEqual(dictationTake('new paragraph').steps, [{ do: 'key', key: 'shift+enter', times: 2 }]);
  assert.deepEqual(dictationTake('Press enter.').steps, [{ do: 'key', key: 'return' }]);
  assert.deepEqual(dictationTake('Scratch that.', { last: 13 }).steps, [{ do: 'key', key: 'backspace', times: 13 }]);
  assert.equal(dictationTake('scratch that', { last: 0 }), null, 'nothing typed yet: nothing to take back');
  assert.equal(dictationTake('scratch that', { last: 9000 }).steps[0].times, MAX_SCRATCH);
  assert.equal(dictationTake('a new line of thinking').steps[0].do, 'type', 'only the whole take is an edit');
  assert.deepEqual(dictationTake('Stop dictating.'), { stop: true });
});
