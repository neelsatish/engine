// A stand-in for `engine-hands serve` (handserve.test.mjs): one JSON array per line in, one JSON line out.
import readline from 'node:readline';
const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  const [cmd, ...args] = JSON.parse(line);
  process.stderr.write('@{"ev":"step"}\nnote\n');
  if (cmd === 'act') { const { wait } = JSON.parse(args[0]); await new Promise((r) => setTimeout(r, wait)); }
  process.stdout.write(`${JSON.stringify({ ok: true, cmd, args: cmd === 'act' ? [] : args })}\n`);
}
