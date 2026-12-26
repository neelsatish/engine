// Run once by voicerig.mjs in the rig's own home: marks Claude as signed in and puts the stand-in where the sidecar
// looks for Claude Code. argv: the sidecar's folder, the stand-in.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [brain, fake] = process.argv.slice(2);
const at = createRequire(path.join(brain, 'package.json'));
let core;
try { core = at.resolve('@kenkaiiii/gg-core'); } catch { core = path.join(brain, 'node_modules/@kenkaiiii/gg-core/dist/index.js'); }
const { claudeCodeBinaryPath } = await import(pathToFileURL(core));
const { openAuth } = await import(pathToFileURL(path.join(brain, 'providers.mjs')));
await openAuth().setClaudeCodeLogin();
const bin = claudeCodeBinaryPath();
fs.mkdirSync(path.dirname(bin), { recursive: true });
fs.copyFileSync(fake, bin);
fs.chmodSync(bin, 0o755);
