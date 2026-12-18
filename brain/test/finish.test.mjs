// done:true on act_in_app and open (DeskDive's finish_on_success): the request ends once the call works. Run: npm test
import assert from 'node:assert/strict';
process.env.ENGINE_HANDS ||= '/nonexistent/engine-hands'; // act_in_app is offered when the helper is
const { DONE_NOTE, MAX_REACT_WAIT, capWaits, createTools, dropTrailingWaits, endWith, windowsLine } = await import('../tools.mjs');
const { resolveToolSchema } = await import('@kenkaiiii/gg-ai');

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

// done is a field the chat's model must fill in on every call (optional, it was set on 31 of 117 plans and every
// other one paid a closing model call). A call that leaves it out is read as false, never refused.
for (const name of ['act_in_app', 'open']) {
  const t = on.find((x) => x.name === name), o = off.find((x) => x.name === name);
  const schema = resolveToolSchema(t);
  assert.ok(schema.required.includes('done'), `${name}: the chat's schema lists done as required`);
  assert.deepEqual(schema.properties.done, { type: 'boolean' }, `${name}: a plain boolean (no default keyword for strict providers to refuse)`);
  assert.ok(!(resolveToolSchema(o).required ?? []).includes('done'), `${name}: optional for background agents`);
  const args = name === 'open' ? { target: 'Notepad' } : { steps: [{ do: 'key', key: 'return' }] };
  assert.equal(t.parameters.parse(args).done, false, `${name}: left out reads as false`);
  assert.equal(t.parameters.parse({ ...args, done: true }).done, true);
  assert.equal(t.parameters.safeParse({ ...args, done: 'yes' }).success, false, `${name}: still a boolean`);
  assert.equal(o.parameters.parse(args).done, undefined);
}
assert.match(DONE_NOTE, /done is needed on every call/);
assert.match(DONE_NOTE, /done:false for a question/);

// Waits written "just in case" after a click by words or id, a fill, a choice or a scroll run 1.5 s at most (the
// helper ends them sooner once the window has reacted). Everything else keeps the time the model asked for.
{
  const w = (seconds) => (seconds == null ? { do: 'wait' } : { do: 'wait', seconds });
  assert.equal(MAX_REACT_WAIT, 1.5);
  for (const d of ['click', 'click_text', 'fill', 'choose', 'set', 'scroll']) assert.deepEqual(capWaits([{ do: d }, w(4)]), [{ do: d }, w(1.5)], `cut after ${d}`);
  assert.deepEqual(capWaits([{ do: 'click_text' }, w(1)]), [{ do: 'click_text' }, w(1)], 'a short wait stays as written');
  assert.deepEqual(capWaits([{ do: 'click_text' }, w()]), [{ do: 'click_text' }, w()], 'the default half second stays');
  for (const d of ['key', 'click_at', 'click_on', 'type', 'drag', 'focus']) assert.deepEqual(capWaits([{ do: d }, w(4)]), [{ do: d }, w(4)], `kept after ${d}: only the clock says when a game or canvas is ready`);
  assert.deepEqual(capWaits([w(3), { do: 'click_text' }]), [w(3), { do: 'click_text' }], 'a wait that opens the plan is kept');
  assert.deepEqual(capWaits([{ do: 'click' }, w(3), w(3)]), [{ do: 'click' }, w(1.5), w(3)], 'only the wait right after the step');
  // Held keys: the wait is how long they stay down.
  const held = [{ do: 'key_down', key: 'w' }, { do: 'click_text', text: 'Go' }, w(4), { do: 'key_up', key: 'w' }, { do: 'click_text', text: 'Stop' }, w(4)];
  assert.deepEqual(capWaits(held).map((s) => s.seconds), [undefined, undefined, 4, undefined, undefined, 1.5]);
  const combo = [{ do: 'key_down', key: 'w+d' }, { do: 'key_up', key: 'w' }, { do: 'scroll' }, w(3), { do: 'key_up', key: 'all' }, { do: 'scroll' }, w(3)];
  assert.deepEqual(capWaits(combo).map((s) => s.seconds), [undefined, undefined, undefined, 3, undefined, undefined, 1.5], 'd is still down until key_up all');
  assert.deepEqual(capWaits([{ do: 'key_down', key: 'w' }, { do: 'key_up' }, { do: 'click' }, w(2)]).at(-1), w(1.5), 'key_up with no key lets go of everything');
  const same = [{ do: 'click' }, w(4)];
  capWaits(same);
  assert.deepEqual(same, [{ do: 'click' }, w(4)], "the caller's steps aren't changed");
  assert.match(on.find((x) => x.name === 'act_in_app').description, /it runs 1\.5 seconds at most/);
}

// The open windows in the live state: front first, titles cut, a cap, nothing when there's nothing.
{
  assert.equal(windowsLine([]), '');
  assert.equal(windowsLine(null), '');
  const line = windowsLine([{ id: 1, app: 'Opera', title: 'YouTube  -\n Opera' }, { id: 2, app: 'Discord', title: '' }, { id: 3, app: '', title: 'nameless' }]);
  assert.match(line, /^- Open windows, front first: Opera — "YouTube - Opera"; Discord\. To bring one forward, start act_in_app's steps with \{do:'switch'/);
  const many = Array.from({ length: 14 }, (_, i) => ({ id: i, app: `App${i}`, title: 'x'.repeat(100) }));
  const capped = windowsLine(many);
  assert.ok(capped.includes('App9 — ') && !capped.includes('App10 — '), 'ten at most');
  assert.match(capped, /; and 4 more\./);
  assert.ok(capped.includes(`"${'x'.repeat(59)}…"`), 'long titles are cut');
}
console.log('finish ok');
