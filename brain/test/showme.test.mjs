// Show-me mode, answers by the cursor and the action pace. Run: npm test
import assert from 'node:assert/strict';
import { captionOf, isShowMe } from '../showme.mjs';
import { CURSOR_LEAD_MS, PACE_LEAD, createTools } from '../tools.mjs';

for (const t of ['show me where the settings are', 'Show me how to add a filter', 'where is the export button', "where's the mute button", 'how do I change the font', 'Engine, walk me through making a pivot table', 'point at the Reply button']) assert.ok(isShowMe(t), t);
for (const t of ['open settings', 'click export', 'show the desktop', 'what time is it', 'turn the volume down']) assert.ok(!isShowMe(t), t);

assert.equal(captionOf('[warm] It is 5 pm in Paris.\n- one\n- two'), 'It is 5 pm in Paris.');
assert.equal(captionOf('Here is the draft.\n> Hi Sam'), 'Here is the draft.');
assert.equal(captionOf(''), '');
const long = captionOf(`${'This is a long sentence about things. '.repeat(10)}`);
assert.ok(long.length <= 221 && long.endsWith('.'), long);

assert.deepEqual(PACE_LEAD, { quick: 0, normal: CURSOR_LEAD_MS, easy: 240 });

// A show-me request: act_in_app refuses and says to draw instead.
{
  const noop = async () => {};
  const { tools } = createTools({ allowActions: () => true, ui: () => {}, ask: async () => null, openUrl: noop, onCommitments: noop, showList: noop, fmtWhen: String, commitmentsText: () => '', userName: 'Test', showOnly: () => true });
  const act = tools.find((t) => t.name === 'act_in_app'); // only where there's a hands helper (Windows, macOS)
  if (act) await assert.rejects(act.execute({ target: 'front', steps: [{ do: 'click_text', text: 'Export' }] }, {}), /show-me request: point at it with draw/);
}
console.log('showme ok');
