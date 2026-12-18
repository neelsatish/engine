// Claude projects (claudeprojects.mjs): connecting projects by session ID, picking "my main thread", and sending
// through Claude Code's `-p --cloud`. Claude Code is faked: a run() that records its call and answers like the CLI.
// Run: npm test
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createClaudeProjectTools, createClaudeProjects, fromEngine, isProjectPageLink, parseSend, pick, sessionIdFrom, tidy, wantsClaudeProject } from '../claudeprojects.mjs';

const A = 'session_017JHRHbUHNmNgsGxocdrMvT', B = 'cse_017JHRHY9EoWermr9fxbMajM';

// ---------- helpers ----------
assert.equal(sessionIdFrom(A), A);
assert.equal(sessionIdFrom(`https://claude.ai/code/${A}?from=cli&m=0`), A);
assert.equal(sessionIdFrom(`claude.ai/code/${B}`), B);
assert.equal(sessionIdFrom('https://claude.ai/code/project/chan_012cDauqH17sXJTpCy7bBFwq'), null);
assert.equal(sessionIdFrom('session_short'), null);
assert.ok(isProjectPageLink('https://claude.ai/code/project/chan_012cDauqH17sXJTpCy7bBFwq?thread=cmsg_1'));
assert.ok(!isProjectPageLink(A));

assert.deepEqual(tidy(null), { main: null, projects: [] });
assert.deepEqual(tidy({ main: 'nope', projects: [{ name: 'Engine', session: A }, { name: 'engine', session: B }, { name: '', session: B }, { name: 'X', session: 'bad' }] }),
  { main: 'Engine', projects: [{ name: 'Engine', session: A }] }, 'duplicates, blanks and bad ids dropped; main falls back to the first');

const LIST = { main: 'Engine', projects: [{ name: 'Engine', session: A }, { name: 'Cinder Vault', session: B }] };
for (const w of [undefined, '', 'main', 'my main thread', 'the main chat', 'main project', 'project chat', 'my Claude project', 'coordinator']) assert.equal(pick(LIST, w)?.name, 'Engine', `"${w}" is the main one`);
assert.equal(pick(LIST, 'cinder vault')?.name, 'Cinder Vault');
assert.equal(pick(LIST, 'my Cinder project')?.name, 'Cinder Vault', 'contained, filler words ignored');
assert.equal(pick(LIST, 'the Engine thread')?.name, 'Engine');
assert.equal(pick(LIST, 'Myriad'), null);
assert.deepEqual(pick(LIST, `https://claude.ai/code/${B}`), { name: 'Cinder Vault', session: B });
assert.equal(pick({ projects: [] }, 'main'), null);

assert.deepEqual(parseSend({ code: 0, stdout: `{"ok":true,"session_id":"${A}","url":"https://claude.ai/code/${A}?from=cli&m=0"}\n` }),
  { ok: true, session: A, url: `https://claude.ai/code/${A}?from=cli&m=0`, error: null });
assert.deepEqual(parseSend({ code: 1, stdout: `{"ok":false,"session_id":"${A}","error":"Session is archived"}` }), { ok: false, session: A, url: null, error: "Session is archived" });
assert.equal(parseSend({ code: 0, stdout: `Sent to cloud session.\nSession ID: ${A}\nView: https://claude.ai/code/${A}?from=cli&m=0\n` }).ok, true, 'plain output counts too');
assert.match(parseSend({ code: 1, stdout: '', stderr: 'Error: Cloud sessions are disabled by your organization\'s policy\n' }).error, /disabled/);
assert.equal(parseSend({ code: 3 }).error, 'Claude Code stopped with code 3');

assert.ok(wantsClaudeProject('tell my main thread to start on the Gmail work'));
assert.ok(wantsClaudeProject('Message my Engine project saying the build works'));
assert.ok(wantsClaudeProject('ask the coordinator what is left'));
assert.ok(wantsClaudeProject('send this to my claude project: fix the cursor'));
for (const t of ['open notepad', 'send the email to Bob', 'play the video', 'tell me the time', 'message Sam on WhatsApp']) assert.ok(!wantsClaudeProject(t), t);

// ---------- store and send ----------
const dir = mkdtempSync(path.join(os.tmpdir(), 'engine-cp-'));
try {
  const calls = [];
  let answer = { code: 0, stdout: `{"ok":true,"session_id":"${A}","url":"https://claude.ai/code/${A}?from=cli&m=0"}`, stderr: '' };
  const run = async (o) => { calls.push(o); return answer; };
  const logs = [];
  let signedIn = true;
  const projects = createClaudeProjects({
    dir, run, userName: 'Neel', log: (k, d) => logs.push([k, d]),
    claudeCode: async () => { if (!signedIn) throw new Error('needs Claude'); return { binary: '/bin/claude', env: { CLAUDE_CONFIG_DIR: '/cc' } }; },
  });
  assert.equal(projects.has(), false);
  assert.match(projects.liveText(), /none connected/);
  await assert.rejects(projects.send('main', 'hi'), /No Claude project is connected/);

  assert.throws(() => projects.connect('Engine', 'https://claude.ai/code/project/chan_012cDauqH17sXJTpCy7bBFwq'), /page link/);
  assert.throws(() => projects.connect('Engine', 'hello'), /no session ID/);
  assert.deepEqual(projects.connect('Engine', `https://claude.ai/code/${A}`), { name: 'Engine', session: A, main: true }, 'the first one is the main one');
  assert.deepEqual(projects.connect('Cinder Vault', B), { name: 'Cinder Vault', session: B, main: false });
  assert.deepEqual(JSON.parse(readFileSync(projects.file, 'utf8')), { main: 'Engine', projects: [{ name: 'Engine', session: A }, { name: 'Cinder Vault', session: B }] });
  assert.match(projects.liveText(), /"Engine" \(main: "my main thread"\), "Cinder Vault"/);

  const r = await projects.send('my main thread', '  Start the Gmail work.  ');
  assert.deepEqual(r, { name: 'Engine', url: `https://claude.ai/code/${A}?from=cli&m=0` });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].binary, '/bin/claude');
  assert.deepEqual(calls[0].env, { CLAUDE_CONFIG_DIR: '/cc' }, "Engine's own Claude Code sign-in");
  assert.deepEqual(calls[0].args, ['-p', '--cloud', A, '--output-format', 'json']);
  assert.equal(calls[0].input, `${fromEngine('Neel')}\n\nStart the Gmail work.`, 'the message goes on stdin, after where it came from');
  assert.match(fromEngine('Neel'), /Sent from Engine.*Neel.*Answer in the project chat/);
  assert.deepEqual(logs.at(-1)[1].send, 'Engine');

  await projects.send('cinder', 'hi');
  assert.equal(calls[1].args[2], B);
  await assert.rejects(projects.send('Myriad', 'hi'), /No connected project is called "Myriad". Connected: Engine, Cinder Vault/);
  await assert.rejects(projects.send('main', '   '), /nothing to send/);

  answer = { code: 1, stdout: `{"ok":false,"session_id":"${A}","error":"Session not found or archived"}`, stderr: '' };
  await assert.rejects(projects.send('main', 'hi'), /missing or archived.*Connect it again/);
  answer = { code: 1, stdout: '', stderr: 'Not logged in. Run claude auth login' };
  await assert.rejects(projects.send('main', 'hi'), /Sign in with Claude again/);
  signedIn = false;
  await assert.rejects(projects.send('main', 'hi'), /needs Claude/);
  signedIn = true;
  answer = { code: 0, stdout: `{"ok":true,"session_id":"${A}","url":null}`, stderr: '' };
  assert.equal((await projects.send('main', 'hi')).url, `https://claude.ai/code/${A}`);

  // Connecting again by the same name re-points it; main: true moves the main one.
  projects.connect('Cinder Vault', `${B.slice(0, -1)}Z`, { main: true });
  assert.equal(projects.list().main, 'Cinder Vault');
  assert.equal(projects.pick('cinder').session, `${B.slice(0, -1)}Z`);
  assert.equal(projects.disconnect('cinder').name, 'Cinder Vault');
  assert.equal(projects.list().main, 'Engine', 'the main one falls back to the first left');
  assert.equal(projects.disconnect('nothing'), null);

  // ---------- the tool ----------
  const asked = [];
  const [tool] = createClaudeProjectTools({ projects, userName: 'Neel', ask: async (q) => { asked.push(q); return B; } });
  assert.equal(tool.name, 'claude_project');
  assert.match(await tool.execute({ action: 'list' }, {}), /Connected Claude projects: Engine \(main\)\./);
  assert.match(await tool.execute({ action: 'connect', name: 'Cinder Vault' }, {}), /Connected "Cinder Vault"\. Engine can message it now/);
  assert.equal(asked.length, 1, 'no session given: Neel is asked to paste it');
  assert.match(asked[0].prompt, /session ID of "Cinder Vault"/);
  assert.match(await tool.execute({ action: 'connect', name: 'Engine', session: A, main: true }, {}), /as the main project/);
  assert.equal(asked.length, 1);
  const n = calls.length;
  assert.match(await tool.execute({ action: 'send', text: 'What is left on Engine?' }, {}), /^Sent to "Engine" \(https:\/\/claude\.ai\/code\/session_.*\)\. Its reply will show in the project on claude\.ai/);
  assert.equal(calls.length, n + 1);
  await assert.rejects(tool.execute({ action: 'send' }, {}), /needs text/);
  assert.match(await tool.execute({ action: 'disconnect', to: 'cinder' }, {}), /Disconnected "Cinder Vault"/);
  assert.ok(tool.parameters.safeParse({ action: 'send', to: 'main', text: 'hi' }).success);
  assert.ok(!tool.parameters.safeParse({ action: 'delete' }).success);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log('claudeprojects ok');
