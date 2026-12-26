// Preloaded into the sidecar by voicerig.mjs: it runs as it would on Windows, whatever this machine is.
Object.defineProperty(process, 'platform', { value: 'win32' });
// RIG_AUTH_MS: how long asking whether an account is signed in takes (a slow disk, a locked file).
if (process.env.RIG_AUTH_MS) {
  const { AuthStorage } = await import('@kenkaiiii/gg-core');
  const has = AuthStorage.prototype.hasProviderAuth;
  AuthStorage.prototype.hasProviderAuth = async function (p) { await new Promise((r) => setTimeout(r, Number(process.env.RIG_AUTH_MS))); return has.call(this, p); };
}
