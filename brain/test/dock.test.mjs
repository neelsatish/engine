// The dock card (ui/overlay/dock.js, Neel 2026-12-18: "minimal, like Skydive"): nothing on screen while Engine thinks
// or works, a small card above the pill bar only when there's something to read or an Allow to answer, and the same
// Engine.notch API as the capsule, picked by style. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const noop = () => {};
const els = [];
function node(tag) {
  const kids = [], found = {};
  const base = {
    tag, style: {}, dataset: {}, textContent: '', hidden: false, innerHTML: '', dir: '',
    classList: { set: new Set(), add(...c) { c.forEach((x) => this.set.add(x)); }, remove(...c) { c.forEach((x) => this.set.delete(x)); }, contains(c) { return this.set.has(c); }, toggle(c, on) { if (on ?? !this.set.has(c)) this.set.add(c); else this.set.delete(c); return this.set.has(c); } },
    getBoundingClientRect: () => ({ left: 400, top: 500, right: 860, bottom: 600, width: 460, height: 100 }),
    querySelector: (q) => (found[q] ??= node('div')), querySelectorAll: () => kids.filter((k) => k.tag === 'button'), appendChild: (c) => kids.push(c),
    replaceChildren(...c) { kids.length = 0; kids.push(...c); }, get children() { return kids; },
    on: {}, addEventListener(t, f) { (this.on[t] ??= []).push(f); }, fire(t, e = {}) { (this.on[t] ?? []).forEach((f) => f({ stopPropagation: noop, target: { closest: () => null }, ...e })); },
    scrollHeight: 0, offsetHeight: 100, offsetWidth: 460, scrollTop: 0, clientHeight: 0,
  };
  els.push(base);
  return base;
}
const document = { head: node('head'), body: node('body'), createElement: node };
let timers = [];
const ctx = {
  window: {}, document, Math, innerWidth: 1280, innerHeight: 720, addEventListener: noop,
  setTimeout: (f, ms) => { timers.push({ f, ms }); return timers.length; }, clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].f = noop; },
};
const flush = () => { const t = timers; timers = []; t.forEach((x) => x.f()); };
// The capsule's stand-in: records what reaches it.
const capCalls = [];
const cap = { enabled: false, style: 'drop', active: false, close: () => capCalls.push('close'), text: (t) => capCalls.push(`text:${t}`) };
ctx.window.Engine = { notch: cap, notchHit: () => 'cap-hit', notchTakes: () => 'cap-takes', notchRect: () => 'cap-rect', wake: noop };
vm.runInNewContext(fs.readFileSync(new URL('../../ui/overlay/dock.js', import.meta.url), 'utf8'), ctx);
const R = ctx.window.Engine;
const card = els.find((e) => e.className === 'dk');
const sr = card.querySelector('.dk-sr');
assert.ok(card && R.dock, 'the card is made');

// The capsule's styles still go to the capsule.
R.notch.enabled = true;
assert.equal(cap.enabled, true, 'enabled reaches both');
R.notch.text('hi');
assert.deepEqual(capCalls, ['text:hi'], 'drop style: the capsule gets the words');
assert.equal(R.notchHit(1, 1), 'cap-hit');
R.notch.style = 'dock';
assert.equal(R.notch.style, 'dock');
assert.ok(capCalls.includes('close'), 'switching style puts the capsule away');

// Thinking and working: nothing on screen, clicks go to the app below.
R.notch._busy = () => true;
R.notch.begin(); R.notch.think('hmm'); R.notch.tool('Opening Blender');
assert.equal(R.notch.active, false, 'no card while it works');
assert.equal(card.classList.contains('busy'), true);
assert.equal(R.notchHit(500, 550), false);
assert.equal(R.notchRect(), null);

// Words: the card shows, takes clicks, reads the whole reply once, and goes after a while.
R.notch.text('  Hello ');
R.notch.text('there.');
assert.equal(R.notch.active, true);
assert.equal(card.classList.contains('on'), true);
assert.equal(R.notchHit(500, 550), true, 'a reply can be clicked away');
assert.equal(R.notchHit(10, 10), false, 'off the card: click-through');
assert.deepEqual(card.querySelector('.dk-text').children.map((c) => c.textContent), ['Hello there.'], 'leading space dropped');
R.notch._busy = () => false;
R.notch.done();
assert.equal(card.classList.contains('busy'), false);
const linger = timers.find((t) => t.ms >= 4000);
assert.ok(linger && linger.ms <= 15000, 'it stays up long enough to read');
flush();
assert.equal(sr.textContent, 'Hello there.', 'read out once, whole');
assert.equal(R.notch.active, false, 'then it goes');

// Resting on it holds it open.
R.notch.say('One line.');
R.notchHit(500, 550);
flush();
assert.equal(R.notch.active, true, 'hovered: it stays');
R.notchHit(10, 10);
flush();
assert.equal(R.notch.active, false, 'left: it goes after the reading time');

// A new voice take puts the last answer away; listening itself shows in the pill bar, not here.
R.notch.say('Old answer.');
R.notch.listen(); R.notch.heard('open'); R.notch.level(0.5);
assert.equal(R.notch.active, false);

// Allow prompts: the card asks, the first button answers yes, and the reply so far comes back after.
let chose = null;
R.notch.text('Drafted it.');
const h = R.notch.prompt('Send it?', ['Allow', 'Don’t allow'], (i) => { chose = i; });
assert.equal(card.dataset.mode, 'ask');
assert.equal(R.notchTakes(), true);
card.querySelector('.dk-choices').children[0].fire('click');
assert.equal(chose, 0);
h.close();
assert.equal(card.dataset.mode, 'reply');
assert.deepEqual(card.querySelector('.dk-text').children.map((c) => c.textContent), ['Drafted it.']);

// Errors say so.
R.notch.fail('No internet.');
assert.equal(card.dataset.mode, 'error');
assert.equal(R.notch.active, true);
// A click on the card puts it away.
card.fire('pointerdown');
assert.equal(R.notch.active, false);

// Back to the capsule.
R.notch.style = 'drop';
assert.equal(R.notch.style, 'drop');
assert.equal(R.notchRect(), 'cap-rect');
console.log('dock tests: passed');
