// The home currency and number style in the config (ROADMAP §5c step 1): defaults, checks, and when a new
// currency is only a setting and when it converts your data (step 3, test/currency.test.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setup } from './fixture.js';

const { api, categories, db, setConfig } = await setup({ today: '2026-10-16' });
const { changeSummary } = await import('../src/currency.js');
const rates = await import('../src/rates.js');
const calls = [];
rates.useFetch(async (url) => { calls.push(String(url)); throw new Error('offline'); });
const saved = () => JSON.parse(readFileSync(process.env.CONFIG_PATH, 'utf8'));
const call = (body) => api.api('POST', '/api/money', new URLSearchParams(), body);

test('a config without a choice stays on euros written the Belgian way', async () => {
  assert.deepEqual(categories.moneySettings(), { country: null, currency: 'EUR', locale: 'nl-BE' });
  const config = await api.appConfig();
  assert.deepEqual([config.currency, config.locale], ['EUR', 'nl-BE']);
  assert.equal('currency' in saved(), false, 'nothing is written until you choose');
});

test('values that are not on the lists are refused, and nothing is saved', async () => {
  await assert.rejects(call({ currency: 'XYZ' }), (err) => err.status === 400 && /currency/.test(err.message));
  await assert.rejects(call({ currency: 'RUB' }), /currency/, 'only currencies the ECB publishes');
  await assert.rejects(call({ locale: 'xx-YY' }), (err) => err.status === 400 && /number style/.test(err.message));
  await assert.rejects(call({ country: 'Belgium' }), (err) => err.status === 400 && /country/.test(err.message));
  await assert.rejects(call({ currency: { toString: () => 'EUR' } }), /currency/);
  assert.equal('currency' in saved(), false);
});

test('with nothing to convert, the country, currency and number style are only a setting', async () => {
  const result = await call({ country: 'GB', currency: 'GBP', locale: 'en-GB' });
  assert.deepEqual(result, { country: 'GB', currency: 'GBP', locale: 'en-GB', currencyChange: null });
  assert.equal(calls.length, 0, 'no rates needed');
  assert.deepEqual([saved().country, saved().currency, saved().locale], ['GB', 'GBP', 'en-GB']);
  const config = await api.appConfig();
  assert.deepEqual([config.country, config.currency, config.locale], ['GB', 'GBP', 'en-GB']);
  // Back to euros, and the country can be cleared again.
  assert.deepEqual(await call({ country: null, currency: 'EUR', locale: 'nl-BE' }), { country: null, currency: 'EUR', locale: 'nl-BE', currencyChange: null });
  assert.equal('country' in saved(), false);
});

test('a config edited by hand into something unknown reads as the defaults', () => {
  setConfig({ currency: 'Pounds', locale: 42, country: 'XX' });
  assert.deepEqual(categories.moneySettings(), { country: null, currency: 'EUR', locale: 'nl-BE' });
  setConfig({});
});

test('typed amounts make a new currency a conversion, to be confirmed; the number style stays a setting', async () => {
  setConfig({ budgets: { Groceries: 40000 } });
  assert.deepEqual(changeSummary(), { amounts: 1, transactions: 0, rules: 0 });
  await assert.rejects(call({ currency: 'GBP' }), (err) => err.status === 409 && /confirm/.test(err.message));
  assert.equal((await call({ locale: 'fr-BE', country: 'BE' })).locale, 'fr-BE', 'how amounts are written can always change');
  assert.equal((await call({ currency: 'EUR' })).currency, 'EUR', 'choosing the same currency again is fine');
  for (const typed of [{ income: { expectedMonthlyCents: 250000 } }, { savingsGoals: [{ id: 'g', name: 'Car', targetCents: 100000 }] },
    { rules: [{ match: 'x', category: 'Other', amountCents: 999 }] }, { subscriptions: [{ id: 'n', match: 'netflix', amountCents: 1299 }] },
    { funds: { Travel: { since: '2026-10', startCents: 0, history: [{ from: '2026-10', cents: 10000 }] } } },
    { savingsPlan: { BE1: { mode: 'average', balanceCents: 500000, balanceDate: '2026-10-01' } } },
    { budgetHistory: { Travel: [{ from: '0000-00', cents: 5000 }] } }]) {
    setConfig(typed);
    assert.ok(changeSummary(), JSON.stringify(typed));
  }
  setConfig({ income: { salary: [], paydayFromDay: 20, expectedMonthlyCents: null } });
  assert.equal(changeSummary(), null, 'the example config has nothing typed');
  assert.equal(calls.length, 0);
});

test('transactions, sample data too, make it a conversion: without the rates nothing is saved, not even the country', async () => {
  setConfig({});
  const before = readFileSync(process.env.CONFIG_PATH, 'utf8');
  db.exec("INSERT INTO sessions (id, bank, valid_until) VALUES ('sample', 'Sample Bank', '2099-01-01')");
  db.exec("INSERT INTO accounts (uid, session_id, bank, name, currency) VALUES ('sample-checking', 'sample', 'Sample Bank', 'Sample', 'EUR')");
  db.exec("INSERT INTO transactions (id, account_uid, booking_date, amount_cents, currency, status, raw) VALUES ('s1', 'sample-checking', '2026-10-01', -500, 'EUR', 'BOOK', '{}')");
  assert.deepEqual(changeSummary(), { amounts: 0, transactions: 1, rules: 0 });
  await assert.rejects(call({ country: 'US', currency: 'USD', locale: 'en-US' }), (err) => err.status === 409);
  await assert.rejects(call({ country: 'US', currency: 'USD', locale: 'en-US', convert: true }), (err) => err.status === 502 && /nothing changed/.test(err.message));
  assert.equal(readFileSync(process.env.CONFIG_PATH, 'utf8'), before, 'refused as a whole');
  const state = await api.api('GET', '/api/setup', new URLSearchParams(), null);
  assert.deepEqual(state.money.currencyChange, { amounts: 0, transactions: 1, rules: 0 });
  db.exec("DELETE FROM transactions WHERE id = 's1'");
});

test('a CSV row without a currency is in the home currency', async () => {
  const { toTransactions } = await import('../src/csvimport.js');
  const rows = [['2026-10-01', '-12,50']];
  setConfig({ currency: 'GBP', locale: 'en-GB' });
  assert.equal(toTransactions(['Date', 'Amount'], rows, { date: 0, amount: 1 }).txs[0].currency, 'GBP');
  setConfig({});
  assert.equal(toTransactions(['Date', 'Amount'], rows, { date: 0, amount: 1 }).txs[0].currency, 'EUR');
});

test('the AI is told the home currency, and Belgium and euros as before', () => {
  setConfig({});
  assert.deepEqual(api.aiMoney(), { sign: '€', units: 'euros', country: 'Belgium' });
  setConfig({ country: 'CH', currency: 'CHF', locale: 'de-CH' });
  assert.deepEqual(api.aiMoney(), { sign: 'CHF ', units: 'francs', country: 'Switzerland' });
  setConfig({});
});
