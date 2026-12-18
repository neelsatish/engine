// Google Docs and Sheets (google.mjs): sign-in, finding "this doc", doc edits at the right index, sheet ranges.
// Google is faked: a fetch that answers like its APIs and records each call. Run: npm test
import assert from 'node:assert/strict';
import { createGoogle, createGoogleTools, colName, fileIdFrom, flattenDoc, formatValues, fromWindowTitle, rangeStart, KEYS } from '../google.mjs';
import { isYes } from '../safety.mjs';

// ---------- helpers ----------
assert.equal(fileIdFrom('https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/edit#heading=h.1'), '1AbCdEfGhIjKlMnOpQrStUvWxYz012345');
assert.equal(fileIdFrom('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/edit?gid=0'), '1AbCdEfGhIjKlMnOpQrStUvWxYz012345');
assert.equal(fileIdFrom('1AbCdEfGhIjKlMnOpQrStUvWxYz012345'), '1AbCdEfGhIjKlMnOpQrStUvWxYz012345');
assert.equal(fileIdFrom('Budget 2027'), null);
assert.deepEqual(fromWindowTitle('Budget 2027 - Google Sheets - Opera'), { name: 'Budget 2027', kind: 'sheet' });
assert.deepEqual(fromWindowTitle('Essay draft - Google Docs — Mozilla Firefox'), { name: 'Essay draft', kind: 'doc' });
assert.deepEqual(fromWindowTitle('Notes - final - Google Docs'), { name: 'Notes - final', kind: 'doc' });
assert.equal(fromWindowTitle('Google Docs - Opera'), null, 'the Docs home page is no doc');
assert.equal(fromWindowTitle('YouTube - Opera'), null);
assert.deepEqual([1, 26, 27, 52, 703].map(colName), ['A', 'Z', 'AA', 'AZ', 'AAA']);
assert.deepEqual(rangeStart("'My tab'!C5:F9"), { row: 5, col: 3 });
assert.deepEqual(rangeStart('Sheet1'), { row: 1, col: 1 }, 'a bare tab name starts at A1');
assert.deepEqual(rangeStart('B:B'), { row: 1, col: 2 });
assert.equal(formatValues([['Name', 'Cost'], ['Rent', '900']], 1, 1), '    A | B\n1: Name | Cost\n2: Rent | 900');
assert.equal(formatValues([['x']], 4, 3), '    C\n4: x');
assert.equal(formatValues([]), '(empty)');

// A doc: "Title\n", "Hello world\n", a 1x1 table with "cell\n", then "End\n".
const DOC = {
  documentId: 'd1', title: 'Essay',
  body: {
    content: [
      { endIndex: 1, sectionBreak: {} },
      { startIndex: 1, endIndex: 7, paragraph: { elements: [{ startIndex: 1, textRun: { content: 'Title\n' } }] } },
      { startIndex: 7, endIndex: 19, paragraph: { elements: [{ startIndex: 7, textRun: { content: 'Hello ' } }, { startIndex: 13, textRun: { content: 'world\n' } }] } },
      { startIndex: 19, endIndex: 27, table: { tableRows: [{ tableCells: [{ content: [{ startIndex: 21, endIndex: 26, paragraph: { elements: [{ startIndex: 21, textRun: { content: 'cell\n' } }] } }] }] }] } },
      { startIndex: 27, endIndex: 31, paragraph: { elements: [{ startIndex: 27, textRun: { content: 'End\n' } }] } },
    ],
  },
};
{
  const f = flattenDoc(DOC);
  assert.equal(f.text, 'Title\nHello world\ncell\nEnd\n');
  assert.equal(f.end, 31);
  assert.equal(f.at(f.text.indexOf('world')), 13);
  assert.equal(f.at(f.text.indexOf('cell')), 21, 'text in a table maps into the table');
  assert.equal(f.at(f.text.indexOf('End')), 27);
}

// ---------- a fake Google ----------
function fakeGoogle({ files = [{ id: 'd1', name: 'Essay' }], refreshOk = true } = {}) {
  const calls = [];
  const json = (status, body) => ({ ok: status < 400, status, json: async () => body });
  const fetch = async (url, opts = {}) => {
    const u = new URL(url), method = opts.method ?? 'GET';
    const body = opts.body && opts.headers?.['Content-Type'] === 'application/json' ? JSON.parse(opts.body) : opts.body;
    calls.push({ method, url: u, body, auth: opts.headers?.Authorization });
    if (u.host === 'oauth2.googleapis.com' && u.pathname === '/token') {
      const p = new URLSearchParams(body);
      if (p.get('grant_type') === 'authorization_code') return json(200, { access_token: 'a1', refresh_token: 'r1', expires_in: 3600 });
      return refreshOk ? json(200, { access_token: 'a2', expires_in: 3600 }) : json(400, { error: 'invalid_grant' });
    }
    if (u.host === 'oauth2.googleapis.com') return json(200, {});
    if (u.host === 'www.googleapis.com' && u.pathname === '/drive/v3/files') {
      const q = u.searchParams.get('q');
      const name = q.match(/name (?:=|contains) '([^']*)'/)[1];
      return json(200, { files: files.filter((f) => (q.includes('name =') ? f.name === name : f.name.includes(name))) });
    }
    if (u.host === 'docs.googleapis.com') {
      if (method === 'GET') return json(200, DOC);
      if (u.pathname.endsWith(':batchUpdate')) return json(200, { replies: body.requests.map((r) => (r.replaceAllText ? { replaceAllText: { occurrencesChanged: 2 } } : {})) });
      return json(200, { documentId: 'new1', title: body.title });
    }
    if (u.host === 'sheets.googleapis.com') {
      if (/\/values\//.test(u.pathname)) {
        const range = decodeURIComponent(u.pathname.split('/values/')[1].split(':')[0]);
        if (method === 'GET') return json(200, { range: range.includes('!') ? range : `${range}!A1:B2`, values: [['Name', 'Cost'], ['Rent', '900']] });
        if (u.pathname.endsWith(':append')) return json(200, { updates: { updatedRange: "'Sheet1'!A3:B3", updatedRows: body.values.length } });
        if (u.pathname.endsWith(':clear')) return json(200, { clearedRange: range });
        return json(200, { updatedRange: range, updatedCells: body.values.flat().length });
      }
      if (u.pathname.endsWith(':batchUpdate')) return json(200, {});
      if (method === 'POST') return json(200, { spreadsheetId: 's9', properties: { title: body.properties.title }, sheets: [{ properties: { title: 'Sheet1' } }] });
      return json(200, { properties: { title: 'Budget' }, sheets: [{ properties: { sheetId: 1, title: 'Second', index: 1 } }, { properties: { sheetId: 0, title: 'Sheet1', index: 0, gridProperties: { rowCount: 1000, columnCount: 26 } } }] });
    }
    return json(404, { error: { message: 'no such thing' } });
  };
  return { fetch, calls };
}
const memSecrets = (init = {}) => { const m = new Map(Object.entries(init)); return { m, get: async (k) => m.get(k) ?? null, set: async (k, v) => { m.set(k, v); }, delete: async (k) => { m.delete(k); } }; };
const signedIn = () => memSecrets({ [KEYS.id]: 'abc.apps.googleusercontent.com', [KEYS.secret]: 's', [KEYS.refresh]: 'r0' });

// ---------- sign-in ----------
{
  const g = fakeGoogle(), secrets = memSecrets(), opened = [];
  let handler;
  const listen = async (h) => { handler = h; return { port: 5555, close: () => {} }; };
  const google = createGoogle({ secrets, fetch: g.fetch, listen, openUrl: (u) => { opened.push(u); } });
  assert.equal(await google.connected(), false);
  assert.equal(google.liveText(''), '- Google Docs and Sheets: not connected (google_connect sets it up when they ask to use Google Docs or Sheets).');
  await assert.rejects(google.setClient('nope', 'x'), /isn't a Google OAuth client id/);
  await google.setClient('abc.apps.googleusercontent.com', 'shh');
  const signing = google.signIn();
  await new Promise((r) => setTimeout(r, 0));
  const auth = new URL(opened[0]);
  assert.equal(auth.host, 'accounts.google.com');
  assert.equal(auth.searchParams.get('redirect_uri'), 'http://127.0.0.1:5555');
  assert.equal(auth.searchParams.get('code_challenge_method'), 'S256');
  assert.match(auth.searchParams.get('scope'), /documents .*spreadsheets .*drive\.metadata\.readonly/);
  let page;
  handler(new URL('http://127.0.0.1:5555/?code=c1&state=wrong'), (st) => { page = st; });
  assert.equal(page, 400, 'a wrong state is turned away');
  handler(new URL(`http://127.0.0.1:5555/?code=c1&state=${auth.searchParams.get('state')}`), (st) => { page = st; });
  assert.equal(page, 200);
  assert.equal(await signing, true);
  const ex = new URLSearchParams(g.calls.find((c) => c.url.pathname === '/token').body);
  assert.equal(ex.get('code'), 'c1');
  assert.equal(ex.get('client_secret'), 'shh');
  assert.ok(ex.get('code_verifier')?.length >= 43, 'PKCE verifier sent');
  assert.equal(secrets.m.get(KEYS.refresh), 'r1', 'the lasting sign-in goes to the secret store');
  assert.equal(await google.token(), 'a1', 'the first access token is used without a refresh');
  await google.signOut();
  assert.equal(secrets.m.has(KEYS.refresh), false);
  assert.equal(await google.connected(), false);
}
// A sign-in that ran out says so, and forgets it.
{
  const g = fakeGoogle({ refreshOk: false }), secrets = signedIn();
  const google = createGoogle({ secrets, fetch: g.fetch });
  await assert.rejects(google.docRead('Essay'), /ran out[^]*google_connect/);
  assert.equal(secrets.m.has(KEYS.refresh), false);
}

// ---------- docs ----------
const lastUpdate = (g) => g.calls.filter((c) => c.url.pathname.endsWith(':batchUpdate')).at(-1).body.requests;
{
  const g = fakeGoogle();
  const google = createGoogle({ secrets: signedIn(), fetch: g.fetch, front: async () => ({ app: 'Opera', title: 'Essay - Google Docs - Opera' }) });
  await google.connected();
  assert.match(google.liveText('Essay - Google Docs - Opera'), /The Google Doc in front is "Essay": use google_doc with doc\/sheet "current"/);
  const d = await google.docRead('current');
  assert.equal(d.title, 'Essay');
  assert.equal(g.calls.find((c) => c.url.host === 'www.googleapis.com').url.searchParams.get('q'), "name = 'Essay' and mimeType = 'application/vnd.google-apps.document' and trashed = false");
  assert.equal(g.calls.find((c) => c.url.host === 'docs.googleapis.com').auth, 'Bearer a2');
  await assert.rejects(google.sheetRead('current'), /front is a Google Doc \("Essay"\), not a Google Sheet: use google_doc/);

  await google.docInsert('d1AbCdEfGhIjKlMnOpQrStUvWxYz0', 'New line', 'end');
  assert.deepEqual(lastUpdate(g), [{ insertText: { location: { index: 30 }, text: '\nNew line' } }], 'append: a new paragraph before the final newline');
  await google.docInsert('Essay', ' more', 'end', true);
  assert.deepEqual(lastUpdate(g), [{ insertText: { location: { index: 30 }, text: ' more' } }], 'inline: on the last line');
  await google.docInsert('Essay', 'Intro', 'start');
  assert.deepEqual(lastUpdate(g), [{ insertText: { location: { index: 1 }, text: 'Intro\n' } }]);
  await google.docInsert('Essay', 'After hello', { after: 'Hello' });
  assert.deepEqual(lastUpdate(g), [{ insertText: { location: { index: 18 }, text: '\nAfter hello' } }], 'after: at the end of the anchor\'s paragraph');
  await google.docInsert('Essay', ' there', { after: 'Hello' }, true);
  assert.deepEqual(lastUpdate(g), [{ insertText: { location: { index: 12 }, text: ' there' } }], 'after, inline: right after the words');
  await google.docInsert('Essay', 'Before', { before: 'world' });
  assert.deepEqual(lastUpdate(g), [{ insertText: { location: { index: 7 }, text: 'Before\n' } }], 'before: at the start of the anchor\'s paragraph');
  await assert.rejects(google.docInsert('Essay', 'x', { after: 'nowhere' }), /"nowhere" isn't in the doc/);
  assert.deepEqual(await google.docReplace('Essay', 'Hello', 'Hi'), { id: 'd1', changed: 2 });
  assert.deepEqual(lastUpdate(g), [{ replaceAllText: { containsText: { text: 'Hello', matchCase: true }, replaceText: 'Hi' } }]);
  await assert.rejects(google.docRead('Missing'), /No Google Doc called "Missing"/);
}

// ---------- sheets ----------
{
  const g = fakeGoogle({ files: [{ id: 's1', name: 'Budget' }] });
  const google = createGoogle({ secrets: signedIn(), fetch: g.fetch, front: async () => ({ title: 'Budget - Google Sheets - Opera' }) });
  const s = await google.sheetRead('current');
  assert.deepEqual(s.tabs, ['Sheet1', 'Second'], 'tabs in their order');
  assert.equal(s.range, "'Sheet1'!A1:B2", 'no range: the whole first tab');
  const w = await google.sheetWrite('Budget', 'B2', [['950']]);
  assert.equal(w.range, "'Sheet1'!B2");
  const put = g.calls.find((c) => c.method === 'PUT');
  assert.equal(put.url.searchParams.get('valueInputOption'), 'USER_ENTERED', 'formulas and numbers as if typed');
  await google.sheetWrite('Budget', 'Second!A1', [['x']]);
  assert.equal(g.calls.filter((c) => c.method === 'PUT').at(-1).body.range, 'Second!A1', 'a range with a tab is used as is');
  await google.sheetWrite('Budget', 'A1', [['y']], "Neel's tab");
  assert.equal(g.calls.filter((c) => c.method === 'PUT').at(-1).body.range, "'Neel''s tab'!A1", 'tab names are quoted');
  const a = await google.sheetAppend('Budget', [['Food', '300'], ['Gas', '80']]);
  assert.equal(a.rows, 2);
  assert.equal(g.calls.find((c) => c.url.pathname.endsWith(':append')).url.searchParams.get('insertDataOption'), 'INSERT_ROWS');
  const made = await google.sheetCreate('Trip', [['Day', 'Plan']]);
  assert.equal(made.url, 'https://docs.google.com/spreadsheets/d/s9/edit');
}

// ---------- the tools ----------
{
  const g = fakeGoogle({ files: [{ id: 's1', name: 'Budget' }, { id: 'd1', name: 'Essay' }] });
  const google = createGoogle({ secrets: signedIn(), fetch: g.fetch, front: async () => ({ title: 'Budget - Google Sheets - Opera' }) });
  const asked = [], opened = [];
  let answer = 'Allow';
  const T = Object.fromEntries(createGoogleTools({ google, isYes, ask: async (o) => { asked.push(o); return answer; }, openUrl: (u) => { opened.push(u); }, userName: 'Neel' }).map((t) => [t.name, t]));
  assert.deepEqual(Object.keys(T), ['google_connect', 'google_doc', 'google_sheet']);
  assert.match(await T.google_sheet.execute({ action: 'read' }), /^"Budget" 'Sheet1'!A1:B2 \(tabs: Sheet1, Second; https:\/\/docs\.google\.com\/spreadsheets\/d\/s1\/edit\):\n {4}A \| B\n1: Name \| Cost\n2: Rent \| 900\n/);
  assert.equal(await T.google_sheet.execute({ action: 'write', range: 'C1', values: [['Total'], ['=SUM(B2:B9)']] }), "Wrote 2 cells at 'Sheet1'!C1.");
  await assert.rejects(T.google_sheet.execute({ action: 'write', values: [['x']] }), /write needs range/);
  assert.match(await T.google_sheet.execute({ action: 'tabs' }), /Sheet1 \(1000 rows × 26 columns\)/);
  answer = "Don't allow";
  await assert.rejects(T.google_sheet.execute({ action: 'clear' }), /said no/);
  assert.equal(asked.at(-1).placeholder, 'Empty the whole first tab?');
  assert.equal(await T.google_sheet.execute({ action: 'clear', range: 'A2:B2' }), "Cleared 'Sheet1'!A2:B2.", 'a set range is cleared without asking');
  await assert.rejects(T.google_doc.execute({ action: 'replace', doc: 'Essay', find: 'Hello', text: '' }), /said no; nothing was deleted/);
  answer = 'Allow';
  assert.equal(await T.google_doc.execute({ action: 'append', doc: 'Essay', text: 'Thanks.' }), 'Added it to "Essay".');
  assert.equal(await T.google_doc.execute({ action: 'replace', doc: 'Essay', find: 'Hello', text: 'Hi' }), 'Changed 2 places.');
  assert.equal(await T.google_doc.execute({ action: 'create', title: 'Plan', text: 'Step one' }), 'Made the doc "Plan": https://docs.google.com/document/d/new1/edit');
  assert.equal(opened.at(-1), 'https://docs.google.com/document/d/new1/edit', 'a new doc opens');
  // Edits are off when actions are; reading still works.
  const off = Object.fromEntries(createGoogleTools({ google, isYes, ask: async () => 'Allow', allowActions: () => false }).map((t) => [t.name, t]));
  await assert.rejects(off.google_doc.execute({ action: 'append', doc: 'Essay', text: 'x' }), /Editing is switched off/);
  assert.match(await off.google_doc.execute({ action: 'read', doc: 'Essay' }), /^"Essay" \(https:\/\/docs\.google\.com\/document\/d\/d1\/edit\):\nTitle\nHello world\ncell\nEnd\n/);
}
// google_connect, first time: opens the setup pages, takes the id and secret, signs in.
{
  const g = fakeGoogle(), secrets = memSecrets(), opened = [];
  let handler;
  const listen = async (h) => { handler = h; return { port: 6000, close: () => {} }; };
  const openUrl = (u) => {
    opened.push(u);
    if (u.startsWith('https://accounts.google.com/')) setTimeout(() => handler(new URL(`http://127.0.0.1:6000/?code=c&state=${new URL(u).searchParams.get('state')}`), () => {}), 0);
  };
  const google = createGoogle({ secrets, fetch: g.fetch, listen, openUrl });
  const answers = ['abc.apps.googleusercontent.com', 'shh'];
  const prompts = [];
  const [connect] = createGoogleTools({ google, isYes, openUrl, ask: async (o) => { prompts.push(o); return answers.shift(); } });
  assert.equal(await connect.execute({}), 'Google Docs and Sheets are connected. Engine can now read and edit them directly.');
  assert.match(opened[0], /enableapi\?apiid=docs\.googleapis\.com,sheets\.googleapis\.com,drive\.googleapis\.com/);
  assert.match(opened[1], /auth\/clients\/create/);
  assert.equal(prompts[1].mask, true, 'the secret is typed masked');
  assert.equal(secrets.m.get(KEYS.secret), 'shh');
  assert.equal(secrets.m.get(KEYS.refresh), 'r1');
}
console.log('google: ok');
