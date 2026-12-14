// The backup file you take to another computer (.mbak): encrypted with your passphrase, refused when it's
// damaged, opened with the wrong passphrase, or made by a newer Munto.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setup } from './fixture.js';

const { dir } = await setup({ today: '2026-10-16', txs: [{ date: '2026-10-01', cents: -4000, who: 'BAKERY', category: 'Groceries' }] });
const b = await import('../src/bundle.js');
const PASS = 'correct horse battery staple';
const pem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' });
writeFileSync(join(dir, 'enablebanking.pem'), pem);
writeFileSync(join(dir, 'settings.json'), JSON.stringify({
  enableBanking: { appId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', country: 'BE', redirectUrl: 'https://localhost:3443/callback' },
  ai: { provider: 'openai', models: { openai: 'gpt-x' }, keychainId: '0123456789abcdef', keyStore: { openai: 'dpapi' }, keyHints: { openai: '…1234' },
    sealedKeys: { openai: 'c2VhbGVk' }, keys: { gemini: 'fake-gemini-made-up-key' } },
  backup: { id: 'fedcba9876543210', cloud: { folder: '/somewhere/only/here' } },
}));

const made = await b.makeBundle(PASS);

test('the file starts with what it is, the format and the Munto that made it; the rest is unreadable', () => {
  assert.equal(made.subarray(0, 8).toString(), 'MUNTOBAK');
  assert.deepEqual(b.bundleInfo(made).format, b.FORMAT);
  assert.equal(b.bundleInfo(made).app, b.appVersion());
  for (const secret of ['BAKERY', 'PRIVATE KEY', 'aaaaaaaa-bbbb', 'SQLite format']) assert.ok(!made.includes(secret), `${secret} is not readable in the file`);
  assert.deepEqual(readdirSync(dir).filter((n) => n.startsWith('.bundle-')), [], 'the temporary copy is gone');
});

test('round trip: the database, pots, settings and bank key come back', async () => {
  const { app, files } = await b.openBundle(made, PASS);
  assert.equal(app, b.appVersion());
  assert.deepEqual(Object.keys(files).sort(), ['budget.db', 'categories.json', 'enablebanking.pem', 'settings.json']);
  assert.equal(files['enablebanking.pem'].toString(), pem);
  const copy = join(dir, 'opened.db');
  writeFileSync(copy, files['budget.db']);
  const conn = new DatabaseSync(copy, { readOnly: true });
  assert.equal(conn.prepare('SELECT counterparty FROM transactions').get().counterparty, 'BAKERY');
  conn.close();
  assert.ok(JSON.parse(files['categories.json']).categories.includes('Groceries'));
});

test('settings travel without what only works on this computer: no AI keys, no backup settings', async () => {
  const { files } = await b.openBundle(made, PASS);
  const s = JSON.parse(files['settings.json']);
  assert.equal(s.enableBanking.appId, 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee');
  assert.deepEqual(s.ai, { provider: 'openai', models: { openai: 'gpt-x' } });
  assert.equal(s.backup, undefined);
  for (const gone of ['c2VhbGVk', 'fake-gemini-made-up', '0123456789abcdef', '/somewhere/only/here']) assert.ok(!files['settings.json'].includes(gone), gone);
});

test('the wrong passphrase opens nothing', async () => {
  await assert.rejects(b.openBundle(made, 'correct horse battery stapler'), (err) => err instanceof b.BundleError && /passphrase doesn’t open/.test(err.message));
  await assert.rejects(b.openBundle(made, ''), /Type the passphrase/);
});

test('a damaged or cut-short file is refused, and the message never holds the passphrase', async () => {
  const flipped = Buffer.from(made);
  flipped[flipped.length - 40] ^= 0x01;
  await assert.rejects(b.openBundle(flipped, PASS), (err) => /damaged/.test(err.message) && !err.message.includes(PASS));
  await assert.rejects(b.openBundle(made.subarray(0, made.length - 100), PASS), /damaged/);
  await assert.rejects(b.openBundle(made.subarray(0, 30), PASS), /cut short/);
  await assert.rejects(b.openBundle(Buffer.from('not a backup at all, just text'), PASS), /isn’t a Munto backup/);
  // The version in the header is authenticated: changing it breaks the file.
  const app = b.bundleInfo(made).app;
  const relabelled = Buffer.from(made);
  relabelled.write(app.replace(/\d/g, '0'), 10); // "0.5.0" -> "0.0.0": older, so the header alone would pass
  assert.equal(b.bundleInfo(relabelled).app, app.replace(/\d/g, '0'));
  await assert.rejects(b.openBundle(relabelled, PASS), /damaged/);
});

test('a backup from a newer Munto is refused: update Munto first', async () => {
  const newer = await b.seal({ 'budget.db': Buffer.from('x') }, PASS, '99.0.0');
  assert.throws(() => b.bundleInfo(newer), /newer Munto \(99\.0\.0\)\. Update Munto first/);
  await assert.rejects(b.openBundle(newer, PASS), /Update Munto first/);
  const newerFormat = Buffer.from(made);
  newerFormat[8] = b.FORMAT + 1;
  await assert.rejects(b.openBundle(newerFormat, PASS), /Update Munto first/);
  // An older Munto's backup opens.
  const older = await b.seal({ 'budget.db': Buffer.from('x') }, PASS, '0.1.0');
  assert.equal((await b.openBundle(older, PASS)).app, '0.1.0');
});

test('only the four files can be in a bundle', async () => {
  const odd = await b.seal({ 'budget.db': Buffer.from('x'), '../../evil.sh': Buffer.from('rm -rf') }, PASS);
  await assert.rejects(b.openBundle(odd, PASS), /damaged/);
  const noDb = await b.seal({ 'categories.json': Buffer.from('{}') }, PASS);
  await assert.rejects(b.openBundle(noDb, PASS), /damaged/);
});

test('a passphrase has at least 10 characters, spaces and accents welcome', () => {
  assert.throws(() => b.checkPassphrase('short'), /at least 10/);
  assert.throws(() => b.checkPassphrase('line\nbreak in it'), /line breaks/);
  assert.doesNotThrow(() => b.checkPassphrase('été à la mer, deux fois'));
});

test('a key kept in the keychain goes into the backup too; where it was kept doesn’t', async () => {
  const kc = await import('../src/keychain.js');
  const { saveEnableBanking, checkEnableBanking, keyIdOf } = await import('../src/settings.js');
  const before = (await import('node:fs')).readFileSync(join(dir, 'settings.json'), 'utf8');
  kc.useKeychain(kc.fakeKeychain('dpapi'));
  try {
    saveEnableBanking(checkEnableBanking({ appId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', keyPem: pem }));
    assert.ok(!readdirSync(dir).includes('enablebanking.pem'), 'the key is only in the keychain now');
    const { files } = await b.openBundle(await b.makeBundle(PASS), PASS);
    assert.equal(keyIdOf(files['enablebanking.pem'].toString()), keyIdOf(pem));
    const s = JSON.parse(files['settings.json']).enableBanking;
    for (const k of ['keyStore', 'keyId', 'sealedKey']) assert.equal(s[k], undefined, k);
  } finally {
    writeFileSync(join(dir, 'settings.json'), before);
    writeFileSync(join(dir, 'enablebanking.pem'), pem);
    kc.useKeychain(kc.fakeKeychain());
  }
});
