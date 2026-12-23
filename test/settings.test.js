// Enable Banking settings: from the Setup page (settings.json, the key in the keychain or else the data
// folder), .env still wins. An in-memory keychain stands in for yours (keychain.js), so nothing here touches it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setup } from './fixture.js';

const { dir } = await setup({ today: '2026-10-16' });
const { checkEnableBanking, enableBanking, enableBankingKey, hasOwnSetup, isConfigured, keyIdOf, saveEnableBanking, DEFAULT_REDIRECT } = await import('../src/settings.js');
const kc = await import('../src/keychain.js');
const newKey = (bits = 2048) => generateKeyPairSync('rsa', { modulusLength: bits }).privateKey.export({ type: 'pkcs8', format: 'pem' });
const pem = newKey();
const keyFile = join(dir, 'enablebanking.pem');
const settingsFile = join(dir, 'settings.json');
const raw = () => readFileSync(settingsFile, 'utf8');
const sameKey = (a, b) => assert.equal(keyIdOf(a), keyIdOf(b));
// A data folder as an older Munto left it: the key in enablebanking.pem, settings.json without keyStore.
const oldSetup = (key = pem) => {
  writeFileSync(keyFile, key, { mode: 0o600 });
  writeFileSync(settingsFile, JSON.stringify({ enableBanking: { appId: ID, country: 'BE', redirectUrl: DEFAULT_REDIRECT } }));
};
const reset = (chain = kc.fakeKeychain()) => { kc.useKeychain(chain); rmSync(keyFile, { force: true }); writeFileSync(settingsFile, '{}'); return chain; };
const ID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

test('nothing set up yet', () => {
  reset();
  const eb = enableBanking({});
  assert.deepEqual([eb.appId, eb.keyPath, eb.country, eb.redirectUrl, eb.source], [null, null, 'BE', DEFAULT_REDIRECT, null]);
  assert.equal(isConfigured(eb), false);
});

test('a setup of its own, which a restore keeps: a whole saved one, or an ID or key from .env', () => {
  reset();
  assert.equal(hasOwnSetup({}), false);
  assert.equal(hasOwnSetup({ EB_COUNTRY: 'NL', EB_REDIRECT_URL: DEFAULT_REDIRECT }), false);
  assert.equal(hasOwnSetup({ EB_APP_ID: ID }), true);
  assert.equal(hasOwnSetup({ EB_PRIVATE_KEY_PATH: '/keys/eb.pem' }), true);
  writeFileSync(settingsFile, JSON.stringify({ enableBanking: { appId: ID } }));
  assert.equal(hasOwnSetup({}), false, 'an ID without a key');
  oldSetup();
  assert.equal(hasOwnSetup({}), true, 'a key in the file');
  reset();
  saveEnableBanking(checkEnableBanking({ appId: ID, keyPem: pem }));
  assert.equal(hasOwnSetup({}), true, 'a key in the keychain');
  const chain = reset();
  saveEnableBanking(checkEnableBanking({ appId: ID, keyPem: pem }));
  chain.items.clear();
  kc.useKeychain(chain);
  assert.equal(enableBankingKey(enableBanking({})), null, 'the key can’t be read');
  assert.equal(hasOwnSetup({}), true, 'still this computer’s setup');
  reset();
});

test('what you paste is checked before anything is saved', () => {
  assert.throws(() => checkEnableBanking({ appId: 'not-an-id', keyPem: pem }), /8-4-4-4-12/);
  assert.throws(() => checkEnableBanking({ appId: ID, keyPem: 'hello' }), /private key/);
  assert.throws(() => checkEnableBanking({ appId: ID, keyPem: pem, redirectUrl: 'http://localhost/callback' }), /https/);
  const ok = checkEnableBanking({ appId: ` ${ID.toUpperCase()} `, keyPem: pem, country: 'be' });
  assert.deepEqual([ok.appId, ok.country, ok.redirectUrl], [ID, 'BE', DEFAULT_REDIRECT]);
});

test('saved in the keychain, not in a file, and used from then on', () => {
  const chain = reset();
  saveEnableBanking(checkEnableBanking({ appId: ID, keyPem: pem, country: 'NL' }));
  const eb = enableBanking({});
  assert.deepEqual([eb.appId, eb.keyPath, eb.keyStore, eb.country, eb.source], [ID, null, 'keychain', 'NL', 'settings']);
  assert.ok(isConfigured(eb));
  sameKey(enableBankingKey(eb), pem);
  assert.ok(!existsSync(keyFile), 'no key file');
  assert.ok(!raw().includes('PRIVATE KEY') && !raw().includes(chain.items.values().next().value), 'not in settings.json');
  const s = JSON.parse(raw()).enableBanking;
  assert.deepEqual([s.keyStore, s.keyId], ['keychain', keyIdOf(pem)]);
  assert.deepEqual([...chain.items.keys()], [`enablebanking:${keyIdOf(pem)}`]);
  if (process.platform !== 'win32') assert.equal(statSync(settingsFile).mode & 0o777, 0o600);
});

test('a new key goes into an item of its own: the one before is never overwritten', () => {
  const chain = reset();
  saveEnableBanking(checkEnableBanking({ appId: ID, keyPem: pem }));
  const other = newKey();
  saveEnableBanking(checkEnableBanking({ appId: ID, keyPem: other }));
  assert.equal(chain.items.size, 2);
  sameKey(enableBankingKey(enableBanking({})), other);
});

test('a 4096-bit key fits in the keychain too', () => {
  reset();
  const big = newKey(4096);
  saveEnableBanking(checkEnableBanking({ appId: ID, keyPem: big }));
  assert.equal(enableBanking({}).keyStore, 'keychain');
  sameKey(enableBankingKey(enableBanking({})), big);
});

test('on Windows the encrypted key is in settings.json, never the key', () => {
  reset(kc.fakeKeychain('dpapi'));
  saveEnableBanking(checkEnableBanking({ appId: ID, keyPem: pem }));
  const s = JSON.parse(raw()).enableBanking;
  assert.equal(s.keyStore, 'dpapi');
  assert.ok(s.sealedKey);
  assert.ok(!raw().includes('PRIVATE KEY'));
  sameKey(enableBankingKey(enableBanking({})), pem);
});

test('without a keychain the key stays in the data folder, private, as before', () => {
  reset(null);
  saveEnableBanking(checkEnableBanking({ appId: ID, keyPem: pem, country: 'NL' }));
  const eb = enableBanking({});
  assert.deepEqual([eb.keyPath, eb.keyStore], [keyFile, 'file']);
  assert.ok(isConfigured(eb));
  assert.ok(readFileSync(keyFile, 'utf8').includes('PRIVATE KEY'));
  if (process.platform !== 'win32') assert.equal(statSync(keyFile).mode & 0o777, 0o600);
});

test('a key an older version left in the data folder moves to the keychain, then the file goes', () => {
  const chain = reset();
  oldSetup();
  const eb = enableBanking({});
  assert.equal(eb.keyStore, 'keychain');
  assert.ok(!existsSync(keyFile));
  assert.equal(chain.items.size, 1);
  assert.ok(isConfigured(eb));
  sameKey(enableBankingKey(eb), pem);
  // and the other settings are as they were
  assert.deepEqual([eb.appId, eb.country, eb.redirectUrl], [ID, 'BE', DEFAULT_REDIRECT]);
});

test('a key the keychain won’t take, or gives back wrong, stays in the file: never lost', () => {
  const refuses = { where: 'keychain', write() { throw new Error('locked'); }, read() { return null; } };
  const garbles = { where: 'keychain', write() {}, read() { return 'something-else-entirely'; } };
  for (const chain of [refuses, garbles, null]) {
    reset(chain);
    oldSetup();
    const eb = enableBanking({});
    assert.equal(readFileSync(keyFile, 'utf8'), pem, 'the file is untouched');
    assert.deepEqual([eb.keyStore, eb.keyPath], ['file', keyFile]);
    assert.ok(isConfigured(eb));
    sameKey(enableBankingKey(eb), pem);
    assert.equal(JSON.parse(raw()).enableBanking.keyStore, 'file', 'not tried again on every start');
  }
  // On the Settings page, once the keychain works again, saving the key moves it.
  reset(); oldSetup(); writeFileSync(settingsFile, JSON.stringify({ enableBanking: { appId: ID, country: 'BE', redirectUrl: DEFAULT_REDIRECT, keyStore: 'file' } }));
  saveEnableBanking(checkEnableBanking({ appId: ID, keyPem: pem }));
  assert.equal(enableBanking({}).keyStore, 'keychain');
  assert.ok(!existsSync(keyFile));
});

test('a file that isn’t a key, or a key without settings, is left alone', () => {
  reset();
  oldSetup('not a key');
  assert.equal(enableBanking({}).keyStore, 'file');
  assert.equal(readFileSync(keyFile, 'utf8'), 'not a key');
  assert.equal(JSON.parse(raw()).enableBanking.keyStore, undefined);
  reset();
  writeFileSync(keyFile, pem);
  enableBanking({});
  assert.ok(existsSync(keyFile));
});

test('a data folder copied to another kind of system asks for the key again', () => {
  reset();
  saveEnableBanking(checkEnableBanking({ appId: ID, keyPem: pem }));
  kc.useKeychain(kc.fakeKeychain('dpapi'));
  const eb = enableBanking({});
  assert.equal(eb.keyStore, null);
  assert.equal(isConfigured(eb), false);
  kc.useKeychain(null);
  assert.equal(isConfigured(enableBanking({})), false);
});

test('.env still wins, so an existing setup keeps working', () => {
  const eb = enableBanking({ EB_APP_ID: 'from-env', EB_COUNTRY: 'BE', EB_PRIVATE_KEY_PATH: '/keys/eb.pem' });
  assert.deepEqual([eb.appId, eb.country, eb.keyPath, eb.source], ['from-env', 'BE', '/keys/eb.pem', '.env']);
});

test('a key set up the .env way is made private', { skip: process.platform === 'win32' }, () => {
  const key = join(dir, 'env-key.pem');
  writeFileSync(key, pem, { mode: 0o644 });
  enableBanking({ EB_APP_ID: ID, EB_PRIVATE_KEY_PATH: key });
  assert.equal(statSync(key).mode & 0o777, 0o600);
});
