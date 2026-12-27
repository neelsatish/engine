// How long from the end of the words to the first thing done on screen, through the real sidecar with stand-ins for the
// voice helper, Claude Code and the hands helper (test/rig/voicerig.mjs). The stand-ins take fixed times (Claude Code
// 700 ms to start and 600 ms to its first word), so this compares Engine's own part between two revisions. It is not
// the time on a real PC. Minus: done before they finished talking.
//   node bench/wordstoaction.mjs [-n 5] [--brain <another revision's brain folder>] [--no-quiet] [--no-head-start] [--session] [--json]
// --no-quiet: the voice helper before 0.2.50, which didn't read again when the voice stopped. --no-head-start: the one
// before 0.2.54, which read 0.25 s after it.
import path from 'node:path';
import { startRig } from '../test/rig/voicerig.mjs';

const args = process.argv.slice(2), has = (f) => args.includes(f), val = (f) => (has(f) ? args[args.indexOf(f) + 1] : undefined);
const N = Number(val('-n') ?? 5);
const CASES = [
  // what it is, what's said, what the operator writes for each part that reaches it, what must run
  ['open an app', 'open Calculator', {}, ['open']],
  ['open an app, politely', 'can you open up Calculator for me please', { 'can you open up Calculator for me please': [['open "Calculator"', 'done']] }, ['open']],
  ['switch window', 'switch to Discord', {}, ['raise']],
  ['scroll', 'scroll down', {}, ['act']],
  ['close a tab', 'close this tab', {}, ['act']],
  ['click by name', 'click the subscribe button', { 'click the subscribe button': [['click "Subscribe"', 'done']] }, ['act']],
  ['click, described', 'click the big red button', { 'click the big red button': [['click "Subscribe"', 'done']] }, ['act']],
  ['two steps with a new look', 'search for lofi beats and click the first one', { 'search for lofi beats and click the first one': [['fill "Search" "lofi beats"', 'key return'], ['click "Reply"', 'done']], 'search for lofi beats': [['fill "Search" "lofi beats"', 'key return', 'done']], 'click the first one': [['click "Reply"', 'done']] }, ['act', 'act', 'act']],
  ['two commands in one breath', 'open Calculator and then click the settings link', { 'click the settings link': [['click "Settings"', 'done']] }, ['open', 'act']],
];
const out = [];
for (const [name, said, replies, want] of CASES) {
  const firsts = [], lasts = [];
  for (let i = 0; i < N; i++) {
    const rig = await startRig({ replies, ...(val('--brain') ? { brain: path.resolve(val('--brain')) } : {}) });
    try {
      await rig.wait(1500); // Engine has been running for a while
      const s = await rig.speak(said, { quiet: !has('--no-quiet'), headStart: !has('--no-head-start'), session: has('--session') });
      const did = await rig.until(() => { const a = rig.actions(s.began); return a.length >= want.length && a; }, 15_000, `"${said}"`);
      const kinds = did.map((a) => a.hands);
      if (want.some((w, k) => kinds[k] !== w)) throw new Error(`"${said}" did ${kinds}, not ${want}`);
      firsts.push(did[0].at - s.ended); lasts.push(did[want.length - 1].at - s.ended);
    } catch (e) { console.error(`${name}: ${e.message}\n${rig.events().map((x) => JSON.stringify(x)).join('\n')}`); process.exitCode = 1; } finally { await rig.stop(); }
  }
  const mid = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? null;
  out.push({ name, said, n: firsts.length, first: mid(firsts), last: mid(lasts) });
  if (!has('--json')) console.log(`${name.padEnd(30)} first ${String(mid(firsts)).padStart(6)} ms   last ${String(mid(lasts)).padStart(6)} ms`);
}
if (has('--json')) console.log(JSON.stringify(out));
