// Preloaded into the sidecar by voicerig.mjs: it runs as it would on Windows, whatever this machine is.
Object.defineProperty(process, 'platform', { value: 'win32' });
// RIG_AUTH_MS: how long asking whether an account is signed in takes (a slow disk, a locked file).
if (process.env.RIG_AUTH_MS) {
  const { AuthStorage } = await import('@kenkaiiii/gg-core');
  const has = AuthStorage.prototype.hasProviderAuth;
  AuthStorage.prototype.hasProviderAuth = async function (p) { await new Promise((r) => setTimeout(r, Number(process.env.RIG_AUTH_MS))); return has.call(this, p); };
}

// Simulate a slow session lookup completing after the operator starts.
if (process.env.RIG_RESUME_MS && process.argv[1].endsWith('/sidekick.mjs')) {
  const fs = (await import('node:fs/promises')).default;
  const read = fs.readdir;
  fs.readdir = async function (dir, ...args) {
    if (String(dir).endsWith('/sessions')) await new Promise((r) => setTimeout(r, Number(process.env.RIG_RESUME_MS)));
    return read.call(this, dir, ...args);
  };
}
