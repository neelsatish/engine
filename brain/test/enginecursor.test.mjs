// Engine's own cursor (ui/overlay/cursor.js): act plans carry the lead that lets it arrive as each step lands,
// steps pass on only the kind of action, and the overlay page loads it. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CURSOR_LEAD_MS, stepKind, withLead } from '../tools.mjs';

const plan = { app: 'Notepad', steps: [{ do: 'type', text: 'hi' }] };
assert.deepEqual(JSON.parse(withLead(JSON.stringify(plan))), { ...plan, lead_ms: CURSOR_LEAD_MS }, 'a plan gets the lead');
assert.equal(JSON.parse(withLead(JSON.stringify(plan), 0)).lead_ms, 0, 'a lead can be switched off');
for (const odd of ['not json', '[1,2]', 'null']) assert.equal(withLead(odd), odd, `${odd} goes through untouched`);
assert.ok(CURSOR_LEAD_MS > 0 && CURSOR_LEAD_MS <= 150, 'the lead stays short, so actions stay fast');

for (const w of ['type', 'fill', 'set']) assert.equal(stepKind(w), 'type');
assert.equal(stepKind('scroll'), 'scroll');
for (const w of ['click', 'click_text', 'press_button', 'click_at', 'choose', 'focus', undefined]) assert.equal(stepKind(w), 'click');

const page = fs.readFileSync(new URL('../../ui/desktop.html', import.meta.url), 'utf8');
const at = (f) => page.indexOf(`overlay/${f}`);
assert.ok(at('cursor.js') > 0 && at('cursor.js') < at('host.js'), 'desktop.html loads cursor.js before host.js');
const cursor = fs.readFileSync(new URL('../../ui/overlay/cursor.js', import.meta.url), 'utf8');
assert.match(cursor, /pointer-events: none/, 'the cursor never takes a click');
assert.match(cursor, /stopHit\(x, y\)/, 'the Stop chip has its own hit test');
assert.match(cursor, /Paused · Stop/, 'it says when Engine waits for the user');
const host = fs.readFileSync(new URL('../../ui/overlay/host.js', import.meta.url), 'utf8');
assert.match(host, /id: 'stop', via: 'button'/, 'the chip stops Engine');
assert.match(host, /onStop\(x, y\)/, 'the overlay takes clicks over the chip');
console.log('enginecursor: ok');
