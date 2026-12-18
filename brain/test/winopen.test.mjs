// Opening apps and sites by name. siteFor (everywhere): a site said by name opens its web address. winOpen (Windows
// only, CI): a name that isn't on PATH is looked up in the Start menu (#81), and one that's nowhere still says
// "Unable to find application" for the open tool's message, with or without an app to open a link in.
import assert from 'node:assert/strict';
import { winOpen } from '../tools.mjs';
import { WIN_OPEN, WIN_OPEN_ENCODED, appFirst, nameKey, siteFor } from '../winapps.mjs';

assert.equal(nameKey('Rusty Files'), nameKey('RustyFiles'), 'spaces and case are ignored');
assert.equal(nameKey('Opera GX'), 'operagx');
assert.equal(siteFor('YouTube'), 'https://www.youtube.com');
assert.equal(appFirst('Claude'), true); assert.equal(appFirst('Chat GPT'), true); assert.equal(appFirst('YouTube'), false);
assert.equal(siteFor('you tube'), 'https://www.youtube.com', 'a name heard as two words');
assert.equal(siteFor('Google Docs'), 'https://docs.google.com');
assert.equal(siteFor('Spotify'), null, 'apps that are also sites stay apps');
assert.equal(siteFor('Opera'), null);
assert.equal(siteFor('constructor'), null, 'no inherited keys');
assert.equal(Buffer.from(WIN_OPEN_ENCODED, 'base64').toString('utf16le'), WIN_OPEN, 'the encoded script is the script');

if (process.platform !== 'win32') {
  console.log('winopen tests: passed (Windows launches skipped)');
} else {
  let r = await winOpen('Engine No Such App 7f3a');
  assert.ok(r.err, 'fails'); assert.match(r.stderr, /Unable to find application/);
  r = await winOpen('https://example.com', 'Engine No Such App 7f3a');
  assert.ok(r.err, 'fails in a missing app'); assert.match(r.stderr, /Unable to find application/);
  console.log('winopen tests: passed');
}
