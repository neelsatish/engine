// Voice may work out a click early. Only a fresh, unchanged front window can receive it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-click-'));
const platform = process.platform;
try {
  const fake = path.join(dir, 'hands.mjs'), log = path.join(dir, 'plans'), file = path.join(dir, 'view');
  fs.writeFileSync(fake, `
    import fs from 'node:fs';
    const [cmd, arg, mode] = process.argv.slice(2);
    const { window, controls, texts, missing, closed, empty } = JSON.parse(fs.readFileSync(${JSON.stringify(file)}));
    if (cmd === 'act') fs.appendFileSync(${JSON.stringify(log)}, arg+'\\n');
    const result = closed && cmd === 'act' ? { ok: false, error: 'No matching window is open.' }
      : { ok: true, window, windows: [{...window, frontApp:true}], controls, texts, done: empty ? [] : ['click'] };
    if (mode === 'preview' && !missing) result.stamp = 'checked';
    console.log(JSON.stringify(result));
  `);
  process.env.ENGINE_HANDS = fake;
  process.env.ENGINE_HANDS_SERVE = '0';
  Object.defineProperty(process, 'platform', { value: 'win32' });
  const { createTools } = await import('../tools.mjs');
  let allowed = true, ask = () => assert.fail('unexpected confirmation');
  const { tools, nextTurn } = createTools({ ui: () => {}, allowActions: () => allowed, countdown: () => false, ask: () => ask() });
  const tool = (name) => tools.find((t) => t.name === name);
  const click = (ctx) => tool('act_in_app').execute({ steps: [{ do: 'click', id: 1 }], quick: true }, ctx);
  const plans = () => fs.readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse);
  const view = {
    window: { id: 7, app: 'Editor', title: 'Test', bounds: [0, 0, 800, 600] },
    controls: [{ id: 1, label: 'Settings', role: 'button', bounds: [1, 2, 40, 30] }], texts: ['Home'],
  };
  const show = (changes = {}) => fs.writeFileSync(file, JSON.stringify({ ...view, ...changes }));
  const preview = async () => {
    show();
    let clickPreview;
    await tool('read_window').execute({}, { onPreview: (p) => { clickPreview = p; } });
    assert.deepEqual(Object.keys(clickPreview).sort(), ['key', 'turn']);
    nextTurn();
    return { clickPreview };
  };
  await click(await preview());
  assert.equal(plans()[0].window, 7);
  assert.equal(plans()[0].steps[0].stamp, 'checked');
  const c = view.controls[0];
  for (const change of [
    { window: { ...view.window, id: 8 } }, { window: { ...view.window, bounds: [1, 0, 800, 600] } },
    { controls: [{ ...c, label: 'Downloads' }] }, { controls: [c, { ...c, id: 2 }] },
    { controls: [{ ...c, bounds: [5, 2, 40, 30] }] }, { texts: ['Another page'] }, { missing: true },
  ]) {
    const ctx = await preview();
    show(change);
    await assert.rejects(click(ctx), /out of date/);
  }
  const old = await preview();
  nextTurn();
  await assert.rejects(click(old), /out of date/);
  await assert.rejects(click({ ...await preview(), signal: AbortSignal.abort() }), { name: 'AbortError' });
  allowed = false;
  await assert.rejects(click(await preview()));
  allowed = true;
  c.label = 'Delete';
  ask = () => 'No';
  await assert.rejects(click(await preview()), /didn't click/);
  ask = () => { show({ texts: ['Changed during approval'] }); return 'Allow'; };
  await assert.rejects(click(await preview()), /out of date/);
  assert.equal(plans().length, 1);
  ask = () => 'Allow';
  await click(await preview());
  assert.equal(plans()[1].steps[0].confirmed, true);
  c.label = 'Settings';
  const closed = await preview();
  show({ closed: true });
  await assert.rejects(click(closed), /No matching window/);
  assert.equal(plans().length, 3, 'never retry on another window');
  const empty = await preview();
  show({ empty: true });
  await assert.rejects(click(empty), /Unconfirmed/);
  assert.equal(plans().length, 4);
} finally {
  Object.defineProperty(process, 'platform', { value: platform });
  fs.rmSync(dir, { recursive: true, force: true });
}
