// Engine's cursor shows only while Engine is active (ui/overlay/cursor.js, Neel 2026-12-17): hidden when idle; while
// hearing, answering or acting it follows the user's cursor, flies out to each spot and comes back. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';

const el = () => ({ style: {}, setAttribute() {}, appendChild() {}, append() {}, classList: { add() {} }, animate() {}, getBoundingClientRect: () => ({}), addEventListener() {}, textContent: '', offsetWidth: 100, offsetHeight: 20 });
const g = globalThis;
Object.assign(g, { window: g, innerWidth: 1000, innerHeight: 800, matchMedia: () => ({ matches: true }) });
g.document = { body: el(), head: el(), createElement: el, createElementNS: el };
let q = [], t = 0;
g.requestAnimationFrame = (f) => { q.push(f); return 1; };
g.Engine = {};
new Function(fs.readFileSync(new URL('../../ui/overlay/cursor.js', import.meta.url), 'utf8'))();
const C = g.Engine.cursor;
const run = () => { for (let i = 0; i < 60; i++) { const f = q; q = []; t += 16; f.forEach((fn) => fn(t)); } };

C.ptr(500, 400); run();
assert.equal(C.state.shown, 0, 'idle: hidden');
C.hearing(true); run();
assert.equal(C.state.shown, 1, 'hearing: shown');
C.ptr(600, 300); run();
assert.ok(Math.hypot(C.state.pos[0] - 580, C.state.pos[1] - 312) < 2, 'follows the user cursor');
C.act(100, 100, 'click'); run();
assert.deepEqual([C.state.mode, C.state.pos], ['hold', [100, 100]], 'flies out to act');
C.done(); run();
assert.equal(C.state.mode, 'follow', 'comes back beside the user cursor');
C.hearing(false); run();
assert.equal(C.state.shown, 0, 'idle again: hidden');
C.busy(true); C.ptr(200, 200); run();
assert.equal(C.state.shown, 1, 'answering: shown');
assert.ok(Math.hypot(C.state.pos[0] - 180, C.state.pos[1] - 212) < 2, 'starts beside the user cursor, not where it was');
C.busy(false); run();
assert.equal(C.state.shown, 0);
console.log('cursor active tests: passed');
