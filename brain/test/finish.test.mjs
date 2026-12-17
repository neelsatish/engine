// done:true on act_in_app and open (DeskDive's finish_on_success): the request ends once the call works. Run: npm test
import assert from 'node:assert/strict';
process.env.ENGINE_HANDS ||= '/nonexistent/engine-hands'; // act_in_app is offered when the helper is
const { DONE_NOTE, createTools, dropTrailingWaits, endWith } = await import('../tools.mjs');

assert.equal(endWith('Clicked.', false), 'Clicked.', 'not finishing: a plain result');
assert.deepEqual(endWith('Clicked.', true), { content: 'Clicked.', endRun: true }, 'finishing: gg-agent ends the run after it');

const steps = [{ do: 'click_at' }, { do: 'wait' }, { do: 'wait' }];
assert.deepEqual(dropTrailingWaits(steps, true), [{ do: 'click_at' }], 'trailing waits of a finished plan are dropped');
assert.deepEqual(dropTrailingWaits(steps, false), steps, 'kept when the model looks next');
assert.deepEqual(dropTrailingWaits([{ do: 'click' }, { do: 'wait' }, { do: 'key' }], true).length, 3, 'a wait between steps stays');
assert.deepEqual(dropTrailingWaits([{ do: 'wait' }], true), [{ do: 'wait' }], 'a plan of only a wait stays');

const ui = () => {};
const on = createTools({ allowActions: () => true, ui, canFinish: true }).tools;
const off = createTools({ allowActions: () => true, ui }).tools;
for (const name of ['act_in_app', 'open']) {
  const t = on.find((x) => x.name === name), o = off.find((x) => x.name === name);
  assert.ok(t.description.includes(DONE_NOTE), `${name} explains done`);
  assert.ok(!o.description.includes(DONE_NOTE), `${name} doesn't offer done to background agents`);
  assert.equal(t.parameters.shape.done.safeParse(true).success, true, `${name} takes done`);
}
assert.match(on.find((x) => x.name === 'act_in_app').description, /don't add a wait after one just in case/, 'the model is told waits are automatic');
console.log('finish ok');
