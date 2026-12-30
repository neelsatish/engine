// Import the deferred SDKs from a clean packaged directory with no source node_modules.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { REBRAND } from '../rebrand.mjs';

if (process.platform === 'win32') {
  console.log('bundle fixture skipped (requires Bash and POSIX symlinks)');
  process.exit(0);
}

const source = fileURLToPath(new URL('../', import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-bundle-'));
try {
  const build = path.join(tmp, 'brain'), dist = path.join(tmp, 'sidecar');
  fs.mkdirSync(build);
  for (const file of fs.readdirSync(source).filter((f) => /\.(mjs|json)$/.test(f) || f === 'bundle.sh')) {
    fs.copyFileSync(path.join(source, file), path.join(build, file));
  }
  for (const dir of ['node_modules', 'beats']) fs.symlinkSync(path.join(source, dir), path.join(build, dir));
  execFileSync('bash', ['bundle.sh'], { cwd: build });
  fs.renameSync(path.join(build, 'dist'), dist);
  const files = fs.readdirSync(dist).filter((f) => f.endsWith('.mjs'));
  const code = (f) => fs.readFileSync(path.join(dist, f), 'utf8');
  const entry = code('sidekick.mjs');
  assert.ok(files.includes('agentrun.mjs'));
  for (const [from, to] of REBRAND) {
    assert.ok(files.some((f) => code(f).includes(to)));
    assert.ok(!files.some((f) => code(f).includes(from)));
  }
  // Both SDKs must resolve on first use without opening a session or making any requests.
  const lazy = [...entry.matchAll(/import\("([^"]+\.mjs)"\)/g)].map((m) => path.basename(m[1]));
  for (const name of ['GoogleGenAI', 'MCPClientManager']) {
    const file = lazy.find((f) => code(f).includes(name));
    assert.ok(file, `${name} should load on demand`);
    const sdk = await import(pathToFileURL(path.join(dist, file)));
    assert.equal(typeof sdk[name], 'function');
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
