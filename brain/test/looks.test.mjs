import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DEFAULT_VOICE } from '../fish.mjs';

const src = (p) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
const side = src('../sidekick.mjs');
const guide = src('../../ui/onboarding/index.html');
const panel = src('../../ui/panel/index.html');
const desktop = src('../../ui/desktop.html');
assert.equal(DEFAULT_VOICE, '2680da81de8348a68e1f4dbaa79272f1');
assert.match(side, /const lookVoice = .*e13fa398a7f445a685316a3de6089ce7/);
assert.match(side, /const sizeNow = .*POINTER_OK \? 'cursor' : 'small'/);
assert.match(side, /config\.look = DEFAULT_LOOK;/);
assert.doesNotMatch(guide, /id="looks"|id="sizes"/);
assert.match(panel, /nav-appearance/);
assert.doesNotMatch(guide + panel + desktop, /people\.js/);

globalThis.window = { Engine: {} };
new Function(src('../../ui/overlay/engine.js'))();
const { engine, engineIcons } = window.Engine;
assert.deepEqual(engineIcons, ['engine', 'brackets', 'diamond', 'signal']);
const cells = (icon, mode = null) => {
  const pixels = new Map();
  engine.cursor({ L: 4, put: (x, y, level) => {
    assert.ok(Number.isFinite(x) && Number.isFinite(y) && level >= 0 && level <= 4);
    const key = [Math.round(x), Math.round(y)].join(',');
    pixels.set(key, Math.max(level, pixels.get(key) ?? 0));
  } }, 50, 50, 46, 43, { icon, mode, t: 1, open: 1, sleepy: 0 });
  return pixels;
};
const signatures = engineIcons.map((id) => JSON.stringify([...cells(id)]));
assert.equal(new Set(signatures).size, engineIcons.length, 'every icon has distinct artwork');
assert.deepEqual(cells('engine'), cells('unknown'), 'legacy appearances use the original cursor');
for (const id of engineIcons) {
  assert.equal(cells(id).get('46,43'), 4, 'the exact pointing hotspot stays visible');
  assert.notDeepEqual(cells(id, 'listen'), cells(id), 'listening has visible feedback');
}
console.log('Engine cursor icon tests: passed');

// Regression: a selected stage canvas showed as a grey box around Engine (WebKit tints selected canvases).
assert.match(src('../../ui/desktop.html'), /canvas \{[^}]*-webkit-user-select: none; user-select: none;[^}]*\}/);

// Regression: after a drawing the Sidekick stopped following the cursor and hopped away from it instead.
{
  const agent = src('../../ui/overlay/agent.js'), rel = agent.slice(agent.indexOf('async release()'), agent.indexOf('place: (x, y) =>'));
  assert.match(agent, /pen\.follow = !!station\.byCursor/, 'take() remembers whether it was following the cursor');
  assert.match(rel, /if \(pen\.follow && presence\.ptr\) station\.byCursor = presence\.ptr\.slice\(\)/, 'release() goes back to following');
}

// The bubbles, tags and step list draw with glass.js, so the overlay loads it before them.
{
  const page = src('../../ui/desktop.html'), at = (f) => page.indexOf(`overlay/${f}`);
  assert.ok(at('glass.js') > 0 && at('glass.js') < at('agent.js') && at('glass.js') < at('agent-cards.js'), 'desktop.html loads glass.js before agent.js and agent-cards.js');
}

// Regression: the hands trailed behind the body when it moved fast (they sprang after screen points, not body ones).
{
  const kit = src('../../ui/overlay/10-dither.js');
  assert.match(kit, /spring\(h\.o, tg\[0\] \* R, tg\[1\] \* R/, 'hands spring in the body\'s own space');
  assert.match(kit, /h\.y = m\.y \+ oy \+ h\.o\.y/, 'and ride its hop once');
  assert.match(kit, /lerp\(sx, bx \+ h\.o\.x, arms\)/, 'hands are drawn from where the body is drawn');
}
