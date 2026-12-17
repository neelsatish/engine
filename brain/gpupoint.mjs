// GPU mode: a small vision model on the user's own graphics card that finds what to click ("the like button",
// "Timeout") in a picture of the window, in a fraction of a second and with no cloud call. Like DeskDive's pointer:
// the big model plans, this points.
//
// Model: Holo 3.1 0.8B (H Company, Apache-2.0, built on Qwen3.5-0.8B), the GGUF export by mradermacher
// (huggingface.co/mradermacher/Holo-3.1-0.8B-GGUF), Q8_0 weights and the f16 vision part, pinned to one commit and
// checked by SHA-256. Runtime: llama.cpp's llama-server (MIT, github.com/ggml-org/llama.cpp), the Windows CUDA 13.5
// build plus its CUDA runtime, so it runs on the NVIDIA GPU; the Vulkan build is the fallback when CUDA won't start
// (an old driver). Everything downloads once, on first turn-on, into the user's local app data.
//
// On means the server runs with the model loaded on the GPU (about 1.5 GB of graphics memory). Off stops the server,
// so it uses no graphics memory at all (for games). Off, still downloading or failed: Engine points with the cloud
// model as before.
import { spawn, execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { downloadModel, isReady, modelDir, totalBytes } from './voicemodel.mjs';

const LLAMA = 'https://github.com/ggml-org/llama.cpp/releases/download/b13417/';
export const RUNTIMES = [
  {
    id: 'llama-b13417-win-cuda-13.5', label: 'CUDA', base: LLAMA, zips: true,
    files: [
      { name: 'llama-b13417-bin-win-cuda-13.5-x64.zip', size: 230060623, sha256: '342e00a58e3b68ca72f94432edf897f89e44abf1560ab59ef79b34d3bea9a12d' },
      { name: 'cudart-llama-bin-win-cuda-13.5-x64.zip', size: 426314199, sha256: 'c2bf4cc202bfbaaa7a0b75f5082457c3811326947bb216059b72839d844e9cba' },
    ],
  },
  {
    id: 'llama-b13417-win-vulkan', label: 'Vulkan', base: LLAMA, zips: true,
    files: [{ name: 'llama-b13417-bin-win-vulkan-x64.zip', size: 30913454, sha256: '78a22d3fa72204bdba05a22a4c9a7ed9f9a2d53d6d8b4cfa5a17d5c940553d12' }],
  },
];
export const WEIGHTS = {
  id: 'holo-3.1-0.8b-q8',
  label: 'Holo 3.1 0.8B',
  base: 'https://huggingface.co/mradermacher/Holo-3.1-0.8B-GGUF/resolve/a78bdf3064781ab564fcc7e189bd49765809820b/',
  files: [
    { name: 'Holo-3.1-0.8B.Q8_0.gguf', size: 1082016800, sha256: '54b3f4e1c14338e30e2f1e5519013f1f482d414a1df20d53db665720a8494b5b' },
    { name: 'Holo-3.1-0.8B.mmproj-f16.gguf', size: 204987776, sha256: 'e1df4bc8a7b5f560c22ecdd1d0f3ba78ade62fb37c965b4020b805df1a5231c7' },
  ],
};
/** What the first turn-on downloads (the CUDA runtime and the model), in MB. */
export const firstSize = () => Math.round((totalBytes(RUNTIMES[0]) + totalBytes(WEIGHTS)) / 1e6);
// The long edge of the picture the pointer sees: enough for small icons, quick to read.
export const POINT_PX = 1280;

// H Company's grounding prompt (hai-cookbook, Holo 2 localization): the answer is x, y on a 0–1000 grid.
const SCHEMA = {
  properties: {
    x: { description: 'The x coordinate, normalized between 0 and 1000.', maximum: 1000, minimum: 0, title: 'X', type: 'integer' },
    y: { description: 'The y coordinate, normalized between 0 and 1000.', maximum: 1000, minimum: 0, title: 'Y', type: 'integer' },
  },
  required: ['x', 'y'], title: 'ClickCoordinates', type: 'object',
};
export const pointPrompt = (target) => `Localize an element on the GUI image according to the provided target and output a click position.
 * You must output a valid JSON following the format: ${JSON.stringify(SCHEMA)}
 Your target is:
${String(target).trim()}`;

/** The model's answer → { x, y } on the 0–1000 grid, or null. Takes JSON, Click(x, y) or a bare "x, y". */
export function parsePoint(text) {
  const t = String(text ?? '');
  let m = /"x"\s*:\s*(-?\d+(?:\.\d+)?)[\s\S]*?"y"\s*:\s*(-?\d+(?:\.\d+)?)/.exec(t)
    ?? /\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)/.exec(t)
    ?? /^\s*\[?\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\]?\s*$/.exec(t);
  if (!m) return null;
  const x = Math.round(Number(m[1])), y = Math.round(Number(m[2]));
  return x >= 0 && x <= 1000 && y >= 0 && y <= 1000 ? { x, y } : null;
}

/** The request llama-server gets for one point: one picture, the prompt, a JSON answer of two numbers. */
export function pointRequest(jpegBase64, target) {
  return {
    messages: [{ role: 'user', content: [
      { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${jpegBase64}` } },
      { type: 'text', text: pointPrompt(target) },
    ] }],
    temperature: 0, max_tokens: 32, stream: false, cache_prompt: false,
    chat_template_kwargs: { enable_thinking: false },
    response_format: { type: 'json_schema', json_schema: { name: 'ClickCoordinates', schema: SCHEMA } },
  };
}

/** llama-server's command line: everything on the GPU, one request at a time, only on this computer. */
export const serverArgs = ({ model, mmproj, port }) => ['-m', model, '--mmproj', mmproj, '-ngl', '999', '--host', '127.0.0.1', '--port', String(port),
  '-c', '8192', '-np', '1', '--no-webui'];

const freePort = () => new Promise((res, rej) => {
  const s = net.createServer();
  s.once('error', rej);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); });
});

const runCmd = (cmd, args, timeout = 15_000) => new Promise((res) => {
  execFile(cmd, args, { timeout, windowsHide: true }, (err, stdout, stderr) => res({ err, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') }));
});

/** Lines of "pid|name|bytes" (the PowerShell below) → [{ pid, name, mb }], biggest first. */
export function parseGpuCounters(text) {
  const out = [];
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const [pid, name, bytes] = line.trim().split('|');
    if (/^\d+$/.test(pid ?? '') && /^\d+$/.test(bytes ?? '')) out.push({ pid: Number(pid), name: name || `process ${pid}`, mb: Math.round(Number(bytes) / 2 ** 20) });
  }
  return out.sort((a, b) => b.mb - a.mb);
}
// Windows' own count of each process's dedicated graphics memory (Task Manager's "Dedicated GPU memory"). nvidia-smi
// can't tell on most laptops: under Windows' display driver model it reports N/A per process.
const GPU_PS = [
  "$s=(Get-Counter '\\GPU Process Memory(*)\\Dedicated Usage' -ErrorAction SilentlyContinue).CounterSamples",
  '$h=@{}',
  "foreach($x in $s){ if($x.InstanceName -match 'pid_(\\d+)_'){ $p=[int]$matches[1]; $h[$p]=[double]$h[$p]+$x.CookedValue } }",
  "foreach($k in $h.Keys){ if($h[$k] -gt 0){ $n=(Get-Process -Id $k -ErrorAction SilentlyContinue).ProcessName; Write-Output ('{0}|{1}|{2}' -f $k,$n,[int64]$h[$k]) } }",
].join(';');
async function gpuUsers(run = runCmd) {
  const r = await run('powershell', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(GPU_PS, 'utf16le').toString('base64')], 20_000);
  const list = parseGpuCounters(r.stdout);
  if (list.length) return list;
  const n = await run('nvidia-smi', ['--query-compute-apps=pid,process_name,used_memory', '--format=csv,noheader,nounits']);
  return String(n.stdout).split(/\r?\n/).map((l) => l.split(',').map((x) => x.trim())).filter((a) => a.length >= 3 && /^\d+$/.test(a[0]) && /^\d+$/.test(a[2]))
    .map(([pid, name, mb]) => ({ pid: Number(pid), name: path.basename(name), mb: Number(mb) })).sort((a, b) => b.mb - a.mb);
}

async function findFile(dir, name) {
  const direct = path.join(dir, name);
  if (existsSync(direct)) return direct;
  for (const e of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (e.isDirectory()) { const f = await findFile(path.join(dir, e.name), name); if (f) return f; }
  }
  return null;
}

/**
 * The pointer. onChange() runs whenever its state changes (for the panel); log(kind, data) writes the activity log.
 * state(): { on, status: off|downloading|starting|ready|error, done, total, error, vramMB, backend, lastMs }.
 */
export function createGpuPointer({ log = () => {}, onChange = () => {}, platform = process.platform, fetchImpl = fetch, spawnImpl = spawn, dirOf = modelDir,
  run = runCmd, models: { weights: WEIGHTS_ = WEIGHTS, runtimes: RUNTIMES_ = RUNTIMES } = {}, pollMs = 250 } = {}) {
  const st = { on: false, status: 'off', done: 0, total: 0, error: null, vramMB: null, backend: null, lastMs: null };
  let child = null, port = 0, starting = null, dl = null, queue = Promise.resolve();
  const set = (patch) => { Object.assign(st, patch); onChange(); };
  const pidFile = () => path.join(dirOf(WEIGHTS_), '..', 'gpu-pointer.pid');
  const supported = platform === 'win32';

  function stopServer() {
    const c = child;
    child = null; port = 0;
    if (c && c.exitCode == null) { try { c.kill(); } catch {} }
    fs.rm(pidFile(), { force: true }).catch(() => {});
  }
  // A server left running by an Engine that crashed would hold graphics memory: stop it first.
  async function stopStale() {
    let pid;
    try { pid = Number(readFileSync(pidFile(), 'utf8').trim()); } catch { return; }
    if (!(pid > 0)) return;
    const r = await run('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH']);
    if (/llama-server/i.test(r.stdout)) await run('taskkill', ['/PID', String(pid), '/F']);
    await fs.rm(pidFile(), { force: true }).catch(() => {});
  }

  async function download(model, signal) {
    const dir = dirOf(model);
    if (isReady(dir, model)) return dir;
    const base = st.done;
    await downloadModel(dir, { model, signal, fetchImpl, onProgress: ({ done }) => { st.done = base + done; throttled(); } });
    return dir;
  }
  let lastTick = 0;
  const throttled = () => { const now = Date.now(); if (now - lastTick > 500) { lastTick = now; onChange(); } };

  async function unzip(dir, model) {
    const marker = path.join(dir, 'unzipped.json');
    if (!model.zips || existsSync(marker)) return;
    const bin = path.join(dir, 'bin');
    await fs.mkdir(bin, { recursive: true });
    // Windows 10 and 11 come with bsdtar, which reads zip files.
    const tar = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
    for (const f of model.files) {
      const r = await run(existsSync(tar) ? tar : 'tar', ['-xf', path.join(dir, f.name), '-C', bin], 120_000);
      if (r.err) throw new Error(`Couldn't unpack ${f.name}: ${(r.stderr || r.err.message).trim().slice(0, 200)}`);
    }
    await fs.writeFile(marker, JSON.stringify({ id: model.id, at: new Date().toISOString() }));
  }

  // Starts llama-server with this runtime and waits until the model is on the GPU. → true, or throws.
  async function launch(runtime, weightsDir, signal) {
    const dir = dirOf(runtime);
    await unzip(dir, runtime);
    const exe = await findFile(dir, 'llama-server.exe');
    if (!exe) throw new Error('llama-server.exe is missing from the download.');
    port = await freePort();
    const args = serverArgs({ model: path.join(weightsDir, WEIGHTS_.files[0].name), mmproj: path.join(weightsDir, WEIGHTS_.files[1].name), port });
    const c = spawnImpl(exe, args, { cwd: path.dirname(exe), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    child = c;
    let tail = '';
    const keep = (d) => { tail = (tail + d).slice(-2000); };
    c.stdout?.on('data', keep); c.stderr?.on('data', keep);
    let exited = null;
    c.on('exit', (code) => {
      exited = code ?? -1;
      if (child === c) { child = null; port = 0; if (st.status === 'ready') { log('gpu_point_exit', { code, tail: tail.slice(-300) }); set({ status: 'error', error: 'The GPU pointer stopped unexpectedly. Turn GPU mode off and on to restart it.', vramMB: null }); } }
    });
    c.on('error', (e) => { exited = -1; keep(String(e?.message ?? e)); });
    if (c.pid) fs.writeFile(pidFile(), String(c.pid)).catch(() => {});
    const t0 = Date.now();
    while (Date.now() - t0 < 120_000) {
      if (signal?.aborted) throw Object.assign(new Error('stopped'), { aborted: true });
      if (exited != null) throw new Error(`llama-server stopped while loading (${tail.trim().split('\n').slice(-3).join(' | ').slice(0, 300)})`);
      const ok = await fetchImpl(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(2000) }).then((r) => r.ok, () => false);
      if (ok) {
        // Loaded on the GPU? llama.cpp says how many layers went there; none means it fell back to the processor.
        if (/offloaded 0\/\d+ layers to GPU/.test(tail)) { stopServer(); throw new Error('The model loaded on the processor instead of the GPU.'); }
        return true;
      }
      await new Promise((r) => setTimeout(r, pollMs));
    }
    throw new Error('llama-server took too long to load the model.');
  }

  async function vram() {
    const pid = child?.pid;
    if (!pid) return null;
    return (await gpuUsers(run)).find((u) => u.pid === pid)?.mb ?? null;
  }

  async function bringUp() {
    const ac = new AbortController();
    dl = ac;
    try {
      await stopStale();
      // No NVIDIA driver: the CUDA build can't work, but Vulkan may (it still runs on the graphics card).
      const nvidia = !(await run('nvidia-smi', ['-L'])).err;
      const order = nvidia ? RUNTIMES_ : RUNTIMES_.slice(1);
      const total = totalBytes(WEIGHTS_) + totalBytes(order[0]);
      set({ status: 'downloading', done: 0, total, error: null });
      const weightsDir = await download(WEIGHTS_, ac.signal);
      let lastErr = null;
      for (const [i, rt] of order.entries()) {
        if (!st.on) return;
        if (i > 0) set({ status: 'downloading', total: st.done + totalBytes(rt) });
        await download(rt, ac.signal);
        if (!st.on) return;
        set({ status: 'starting' });
        const t0 = Date.now();
        try {
          await launch(rt, weightsDir, ac.signal);
          if (!st.on) { stopServer(); return; }
          set({ status: 'ready', backend: rt.label, error: null });
          log('gpu_point_ready', { backend: rt.label, ms: Date.now() - t0 });
          // Warm it: the first picture compiles GPU kernels, so do that now rather than on their first click.
          const blank = 'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAS0lEQVR42u3PMQ0AAAwDoPo33UrYvQQckD4XAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAYHLAMpT0sIcNbcEAAAAAElFTkSuQmCC';
          await ask(blank, 'the center', 15_000, 'image/png').catch(() => {});
          set({ vramMB: await vram().catch(() => null) });
          return;
        } catch (e) {
          if (e?.aborted) return;
          stopServer();
          lastErr = e;
          log('gpu_point_start_failed', { backend: rt.label, error: String(e?.message ?? e).slice(0, 300) });
        }
      }
      throw lastErr ?? new Error('No way to run the model on this graphics card.');
    } catch (e) {
      if (e?.aborted || e?.code === 'aborted') return;
      const error = e?.code === 'disk' ? `Not enough disk space (needs about ${firstSize()} MB).` : e?.code === 'checksum' ? 'A download was damaged. Turn GPU mode off and on to try again.'
        : e?.code === 'network' ? 'Download failed. Check your internet, then turn GPU mode on again.' : String(e?.message ?? e).slice(0, 200);
      log('gpu_point_failed', { error: String(e?.message ?? e).slice(0, 300) });
      set({ status: 'error', error });
    } finally { if (dl === ac) dl = null; }
  }

  // One point at a time (the server takes one request at a time anyway).
  function ask(b64, target, timeout = 8000, mime = 'image/jpeg') {
    const job = queue.then(async () => {
      if (!port) throw new Error('GPU pointer is not running.');
      const body = pointRequest(b64, target);
      if (mime !== 'image/jpeg') body.messages[0].content[0].image_url.url = `data:${mime};base64,${b64}`;
      const r = await fetchImpl(`http://127.0.0.1:${port}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeout) });
      if (!r.ok) throw new Error(`GPU pointer answered HTTP ${r.status}`);
      const j = await r.json();
      const text = j?.choices?.[0]?.message?.content ?? '';
      const p = parsePoint(text);
      if (!p) throw new Error(`GPU pointer gave no point (${String(text).slice(0, 80)})`);
      return p;
    });
    queue = job.catch(() => {});
    return job;
  }

  const ready = () => st.status === 'ready' && !!port;
  return {
    supported,
    state: () => ({ ...st }),
    ready,
    /** Turn on: download what's missing, start the server, load the model on the GPU. Resolves when it's settled. */
    async enable() {
      if (!supported) { set({ on: false, status: 'error', error: 'GPU mode is only on Windows.' }); return; }
      if (st.on && (starting || st.status === 'ready')) return starting;
      set({ on: true, error: null });
      starting = bringUp().finally(() => { starting = null; });
      return starting;
    },
    /** Turn off: stop the download and the server. The server process ending frees all its graphics memory. */
    disable() {
      dl?.abort();
      stopServer();
      set({ on: false, status: 'off', vramMB: null, error: null });
      log('gpu_point_off', {});
    },
    /** Where `target` is in the JPEG (base64): { x, y } on the 0–1000 grid, and how long the model took. */
    async point(jpegBase64, target) {
      if (!ready()) throw new Error(st.on ? `GPU pointer isn't ready (${st.status}).` : 'GPU mode is off.');
      const t0 = Date.now();
      const p = await ask(jpegBase64, target);
      st.lastMs = Date.now() - t0;
      return { ...p, ms: st.lastMs };
    },
    /** Graphics memory now in use by each process (nvidia-smi), biggest first: [{ pid, mb, name }]. */
    vramUsers: () => (supported ? gpuUsers(run) : Promise.resolve([])),
    shutdown() { dl?.abort(); stopServer(); },
  };
}
