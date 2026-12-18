// A stand-in for `engine-hands serve` (handserve.test.mjs): one JSON array per line in, one JSON line out.
import readline from 'node:readline';
// "cancel" ends a running act early; the command "esc" sends an Esc-twice event.
let cancel = false;
const queue = [];
let wake = null;
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  if (line === 'cancel') { cancel = true; return; }
  queue.push(line); wake?.();
});
for (;;) {
  if (!queue.length) await new Promise((r) => { wake = r; });
  const line = queue.shift();
  cancel = false;
  const [cmd, ...args] = JSON.parse(line);
  if (cmd === 'esc') process.stderr.write('!{"ev":"esc2"}\n');
  if (cmd === 'act' && JSON.parse(args[0]).wait > 1000) {
    for (let i = 0; i < 100 && !cancel; i++) await new Promise((r) => setTimeout(r, 20));
    process.stdout.write(`${JSON.stringify({ ok: false, error: cancel ? 'Stopped' : 'slow' })}\n`);
    continue;
  }
  if (args[0] === 'hang') { await new Promise((r) => setTimeout(r, 60_000)); continue; } // a helper stuck in a read
  if (args[0] === 'slow') await new Promise((r) => setTimeout(r, 200)); // a read that takes a while
  process.stderr.write('@{"ev":"step"}\nnote\n');
  if (cmd === 'act') { const { wait } = JSON.parse(args[0]); await new Promise((r) => setTimeout(r, wait)); }
  process.stdout.write(`${JSON.stringify({ ok: true, cmd, args: cmd === 'act' ? [] : args })}\n`);
}
