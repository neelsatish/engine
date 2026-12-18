// Where the pill bar docks (ui/overlay/ask-bar.js: Engine.askBarPlace), and how its states hand over. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// Without a document only the placement rule loads, which is all that's tested here.
const window = { Engine: {} };
vm.runInNewContext(fs.readFileSync(new URL('../../ui/overlay/ask-bar.js', import.meta.url), 'utf8'), { window, Math });
const place = (size = [600, 56], bounds = B) => Array.from(window.Engine.askBarPlace(size, bounds));
// A 1920 x 1080 screen with a taskbar below, less the margins kept clear of every edge.
const B = { l: 16, t: 16, r: 1904, b: 1032 };
// Docked: centred, 28 px above the bottom of the room it has, in whole pixels so the text stays crisp.
assert.deepEqual(place(), [660, 1032 - 28 - 56]);
// Taller while typing five lines: it grows upwards, its bottom edge stays put.
assert.deepEqual(place([600, 126]), [660, 1032 - 28 - 126]);
// A narrow screen: kept inside, left edge first.
assert.deepEqual(place([600, 56], { l: 16, t: 16, r: 500, b: 700 }), [16, 616]);
// No room at all: its left and top edges stay in view.
assert.deepEqual(place([600, 56], { l: 8, t: 8, r: 200, b: 30 }), [8, 8]);
for (const p of [place(), place([601, 57])]) assert.ok(p.every(Number.isInteger));
console.log('askbar tests: passed');

// Clicking away closes it, even with something typed; what was typed comes back, selected, on the next open.
{
  const node = () => {
    const on = {}, cls = new Set();
    return { on, style: { setProperty() {} }, classList: { add: (...c) => c.forEach((x) => cls.add(x)), remove: (...c) => c.forEach((x) => cls.delete(x)), has: (c) => cls.has(c),
        toggle: (c, v) => (v ? cls.add(c) : cls.delete(c)) },
      addEventListener: (t, f) => { on[t] = f; }, setAttribute() {}, append() {}, appendChild() {},
      focus() {}, blur() {}, select() { this.selected = true; }, offsetWidth: 320, offsetHeight: 38, scrollHeight: 18, value: '' };
  };
  const made = [];
  const document = { createElement: () => { const n = node(); made.push(n); return n; }, head: node(), body: node() };
  let now = 0;
  const w = { Engine: {} };
  vm.runInNewContext(fs.readFileSync(new URL('../../ui/overlay/ask-bar.js', import.meta.url), 'utf8'),
    { window: w, Math, document, performance: { now: () => now }, innerWidth: 1440, innerHeight: 900 });
  const bar = w.Engine.askBar;
  let left = 0;
  const open = (o = {}) => bar.open({ ...o, onLeft: () => { left++; bar.close(); } });
  open();
  const ta = made.find((n) => 'rows' in n);
  const el = made.find((n) => n.className === 'ab');
  ta.value = 'draft of a long question';
  now = 1000; ta.on.blur();
  assert.equal(left, 1, 'clicking away leaves the ask');
  assert.equal(bar.isOpen, false, 'and the field closes');
  assert.ok(!el.classList.has('on'));
  open(); bar.focus();
  assert.equal(bar.value, 'draft of a long question', 'what was typed comes back');
  assert.ok(ta.selected, 'selected, so typing replaces it');
  bar.close(); ta.selected = false;
  open(); assert.equal(bar.value, '', 'closed on purpose (Esc or sent): the draft is gone');
  ta.value = 'kept'; now = 2000; ta.on.blur();
  open({ value: 'Connect my ' }); bar.focus();
  assert.equal(bar.value, 'Connect my ', 'a prefilled open wins over a draft');
  assert.ok(!ta.selected);
  bar.close();
  open(); ta.value = '   '; now = 3000; ta.on.blur();
  open(); assert.equal(bar.value, '', 'nothing but spaces is not kept');
  console.log('askbar click-away tests: passed');

  // Listening: the live words show; processing shimmers; Stop says why. Typing wins while it's open.
  bar.close();
  const stops = [];
  bar.onStop = (why) => stops.push(why);
  const btn = made.find((n) => n.className === 'ab-btn');
  const said = made.find((n) => n.className === 'ab-said');
  const h = bar.listen({ placeholder: 'Listening…' });
  assert.ok(el.classList.has('on') && el.classList.has('voice'), 'a voice take shows the pill');
  assert.equal(w.Engine.askBarHit(700, 840), true, 'docked at the bottom middle, and takes clicks');
  h.set('open my site'); assert.equal(said.textContent, 'open my site');
  btn.on.pointerdown({ preventDefault() {}, stopPropagation() {} });
  assert.deepEqual([...stops], ['listen']);
  h.processing(); assert.ok(el.classList.has('busy'));
  btn.on.pointerdown({ preventDefault() {}, stopPropagation() {} });
  assert.equal(stops.at(-1), 'working');
  h.close();
  assert.ok(!el.classList.has('on'), 'nothing holds it: it goes');
  assert.equal(w.Engine.askBarHit(700, 840), false);
  // Continuous mode alone doesn't show it: only a take (talking) does, with the breathing rim.
  bar.continuous(true);
  assert.ok(!el.classList.has('on'), 'hidden between takes');
  const h2 = bar.listen();
  assert.ok(el.classList.has('on') && el.classList.has('cont'), 'shows while talking, marked continuous');
  h2.close();
  assert.ok(!el.classList.has('on'), 'and goes when the take ends');
  // Typing over continuous: the button sends what's typed.
  let sent = null;
  bar.open({ onSend: (t) => { sent = t; } }); ta.value = 'hi';
  btn.on.pointerdown({ preventDefault() {}, stopPropagation() {} });
  assert.equal(sent, 'hi');
  bar.close();
  // Which model is on the request: a tag while it works, gone when cleared, hidden while typing.
  const tagEl = made.find((n) => n.className === 'ab-model');
  bar.model('Opus 5.5');
  assert.equal(tagEl.textContent, 'Opus 5.5');
  assert.ok(el.classList.has('has-model'));
  bar.model(null);
  assert.ok(!el.classList.has('has-model'));
  bar.continuous(false);
  assert.ok(!el.classList.has('on'));
  // Smaller than before (Neel, 2026-12-18): 420 px wide, 44 px tall.
  assert.match(fs.readFileSync(new URL('../../ui/overlay/ask-bar.js', import.meta.url), 'utf8'), /WIDTH = 420, H = 44/);
  console.log('askbar pill states tests: passed');
}

// The brain names the model on every request's start (sidekick.mjs), and the overlay shows it (host.js).
{
  const side = fs.readFileSync(new URL('../sidekick.mjs', import.meta.url), 'utf8');
  const host = fs.readFileSync(new URL('../../ui/overlay/host.js', import.meta.url), 'utf8');
  assert.match(side, /type: 'start', model: shortModel\(route\.model\)/, 'the operator lane names its model');
  assert.match(side, /type: 'start', model: shortModel\(config\.model\)/, 'the full agent names its model');
  assert.match(side, /const shortModel = .*replace\(\/\^Claude\\s\+\/i, ''\)/, '"Opus 5.5", not "Claude Opus 5.5"');
  assert.match(host, /bar\?\.model\?\.\(e\.model \?\? null\); Engine\.cursor\?\.model\?\.\(e\.model \?\? null\)/);
  console.log('askbar model tag tests: passed');
}
