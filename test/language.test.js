// The language setting (lib/i18n.js): chosen under Settings or in the setup guide, kept in the config, and
// followed by the server's own messages. An install that never chose stays English.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setup } from './fixture.js';

const { api } = await setup({ today: '2026-10-16' });
const { tr, trPot } = await import('../src/i18n.js');
const call = (method, path, body = {}) => api.api(method, path, new URLSearchParams(), body);
const config = () => JSON.parse(readFileSync(process.env.CONFIG_PATH, 'utf8'));

test('a config that never chose is English, and says so', async () => {
  assert.equal('language' in config(), false);
  assert.equal((await api.appConfig()).language, 'en');
  assert.equal((await call('GET', '/api/setup')).language, null);
  assert.equal(tr('Pick a day between 1 and 28'), 'Pick a day between 1 and 28');
  await assert.rejects(call('POST', '/api/income/settings', { paydayFromDay: 40 }), { status: 400, message: 'Pick a day between 1 and 28' });
});

test('only English, Dutch or French can be chosen', async () => {
  await assert.rejects(call('POST', '/api/language', { language: 'de' }), { status: 400, message: 'Pick a language from the list' });
  await assert.rejects(call('POST', '/api/language', {}), { status: 400 });
  assert.equal('language' in config(), false);
});

test('a chosen language is kept, and the server speaks it from the next request', async () => {
  assert.deepEqual(await call('POST', '/api/language', { language: 'nl' }), { language: 'nl' });
  assert.equal(config().language, 'nl');
  assert.equal((await api.appConfig()).language, 'nl');
  assert.equal((await call('GET', '/api/setup')).language, 'nl');
  await assert.rejects(call('POST', '/api/income/settings', { paydayFromDay: 40 }), { status: 400, message: 'Kies een dag tussen 1 en 28' });
  assert.equal(trPot('Groceries'), 'Boodschappen');
  assert.equal(trPot('Dog'), 'Dog');
  // The stored names stay English: a rule for Groceries still sorts into Groceries.
  assert.ok(config().categories.includes('Groceries'));
  await call('POST', '/api/language', { language: 'fr' });
  assert.equal(tr('{n} new transaction|{n} new transactions', { n: 0 }), '0 nouvelle transaction');
  await call('POST', '/api/language', { language: 'en' });
  assert.equal(tr('{n} new transaction|{n} new transactions', { n: 0 }), '0 new transactions');
});
