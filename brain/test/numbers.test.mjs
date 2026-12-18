// The numbers on everything clickable (ui/overlay/numbers.js, "show numbers" then "click 7"): a badge per control at
// its corner, drawn from the helper's screen rectangles, never taking a click, and gone on hide. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = (p) => fs.readFileSync(new URL(`../../ui/${p}`, import.meta.url), 'utf8');
function node(tag) {
  const kids = [];
  return {
    tag, id: '', className: '', textContent: '', style: {}, attrs: {}, kids, parent: null,
    setAttribute(k, v) { this.attrs[k] = v; },
    append(...c) { for (const k of c) { k.parent = this; kids.push(k); } },
    remove() { if (this.parent) { this.parent.kids.splice(this.parent.kids.indexOf(this), 1); this.parent = null; } },
  };
}
const document = { head: node('head'), body: node('body'), createElement: node };
const Engine = { origin: { x: 0, y: 0 } };
const ctx = { window: { Engine }, Engine, document, Math, Number, Array, String, innerWidth: 1920, innerHeight: 1080 };
vm.runInNewContext(read('overlay/numbers.js'), ctx);
const N = Engine.numbers;
assert.ok(N && typeof N.show === 'function' && typeof N.hide === 'function', 'Engine.numbers is there');
assert.equal(N.shown, false);

// One badge per control, at its top-left corner (a little outside it), carrying its number.
assert.equal(N.show([{ n: 1, bounds: [100, 200, 80, 24] }, { n: 2, bounds: [300, 200, 24, 24] }, { n: 12, bounds: [0, 0, 50, 20] }]), 3);
assert.equal(N.shown, true);
const box = document.body.kids.at(-1);
assert.equal(box.id, 'engine-numbers');
assert.equal(box.attrs['aria-hidden'], 'true', 'not read out by a screen reader');
assert.deepEqual(box.kids.map((k) => [k.textContent, k.style.left, k.style.top]), [['1', '95px', '194px'], ['2', '295px', '194px'], ['12', '0px', '0px']], 'at the corner, kept on the page');
assert.equal(document.head.kids.length, 1, 'its style sheet goes in once');
const css = document.head.kids[0].textContent;
assert.match(css, /#engine-numbers \{[^}]*pointer-events: none/, 'the layer never takes a click');
assert.match(css, /\.en-badge \{[^}]*pointer-events: none/, 'nor does a badge');

// Showing again replaces what was there; nothing piles up.
assert.equal(N.show([{ n: 1, bounds: [10, 10, 10, 10] }]), 1);
assert.equal(document.body.kids.filter((k) => k.id === 'engine-numbers').length, 1);
assert.equal(document.head.kids.length, 1);

// Rectangles come in screen points: on a display whose corner isn't 0,0 they're moved by the overlay's origin, and
// what lies on another display is left out.
Engine.origin = { x: 1920, y: 0 };
assert.equal(N.show([{ n: 1, bounds: [2000, 100, 60, 20] }, { n: 2, bounds: [500, 100, 60, 20] }, { n: 3, bounds: [3900, 100, 60, 20] }]), 1);
assert.deepEqual(document.body.kids.at(-1).kids.map((k) => [k.textContent, k.style.left]), [['1', '75px']]);
Engine.origin = { x: 0, y: 0 };

// Broken items are skipped, not drawn at 0,0; nothing to draw leaves nothing on the page.
assert.equal(N.show([{ n: 1 }, { n: 2, bounds: [1, 2, 3] }, { n: 3, bounds: [NaN, 0, 1, 1] }, null, { n: 4, bounds: [40, 40, 20, 20] }]), 1);
assert.equal(N.show([{ n: 1, bounds: ['a', 0, 1, 1] }]), 0);
assert.equal(N.shown, false);
assert.equal(document.body.kids.length, 0);
assert.equal(N.show([]), 0);
assert.equal(N.show(null), 0);

// Hide takes them all away, and is safe to call twice.
N.show([{ n: 1, bounds: [10, 10, 10, 10] }]);
N.hide(); N.hide();
assert.equal(N.shown, false);
assert.equal(document.body.kids.length, 0);

// The page loads it before host.js, which is what shows and hides them (and lets Esc take them away first).
const page = read('desktop.html');
const at = (name) => page.indexOf(`<script src="overlay/${name}"></script>`);
assert.ok(at('numbers.js') > 0 && at('numbers.js') < at('host.js'), 'desktop.html loads numbers.js before host.js');
const host = read('overlay/host.js');
assert.match(host, /m\.kind === 'numbers'[^\n]*Engine\.numbers\?\.show\(m\.items\)[^\n]*Engine\.numbers\?\.hide\(\)/);
const escNumbers = host.indexOf("m.kind === 'esc' && Engine.numbers?.shown"), escPlain = host.indexOf("if (m.kind === 'esc') { onEsc(); return; }");
assert.ok(escNumbers > 0 && escNumbers < escPlain, 'Esc hides the numbers before it does anything else');
assert.match(host.slice(escNumbers, escPlain), /send\(\{ type: 'numbers', on: false, via: 'esc' \}\)/, 'and tells the sidecar they are gone');
console.log('numbers ok');
