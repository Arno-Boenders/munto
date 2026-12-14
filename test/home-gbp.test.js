// An install in pounds: pounds count as they are, without any download; euros and dollars go through the ECB's
// euro rates into pounds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './fixture.js';

const { api, db } = await setup({ today: '2026-10-16', config: { currency: 'GBP', locale: 'en-GB' } });
const rates = await import('../src/rates.js');
const calls = [];
rates.useFetch(async (url) => {
  calls.push(String(url));
  return new Response('<Cube><Cube time="2026-10-09"><Cube currency="USD" rate="1.10"/><Cube currency="GBP" rate="0.85"/></Cube></Cube>');
});
const insert = db.prepare(`INSERT INTO transactions (id, account_uid, booking_date, value_date, amount_cents, currency, counterparty, status, raw)
                           VALUES (?, 'a1', ?, ?, ?, ?, ?, 'BOOK', '{}')`);
const home = (id) => db.prepare('SELECT home_cents FROM transactions WHERE id = ?').get(id).home_cents;

test('rows in pounds count as they are, without a download', async () => {
  insert.run('g1', '2026-10-09', '2026-10-09', -1234, 'GBP', 'Tesco');
  rates.convert();
  assert.equal(home('g1'), -1234);
  assert.equal(rates.wanted(), null);
  assert.deepEqual(await rates.refreshRates({ sync: true }), { stored: 0 });
  assert.equal(calls.length, 0);
  assert.equal(api.overview('2026-10').totals.spent, 1234);
});

test('a CSV without a currency column is in pounds, and counts right away', async () => {
  const csv = await import('../src/csvimport.js');
  csv.importCsv({ text: 'Date;Amount;Description\n2026-10-10;-20.00;Coffee\n2026-10-11;-5.50;Bus', name: 'Current', bank: 'High street bank' });
  const rows = db.prepare("SELECT currency, home_cents FROM transactions WHERE account_uid LIKE 'csv-%' ORDER BY booking_date").all().map((r) => ({ ...r }));
  assert.deepEqual(rows, [{ currency: 'GBP', home_cents: -2000 }, { currency: 'GBP', home_cents: -550 }]);
  await rates.refreshInBackground();
  assert.equal(calls.length, 0, 'nothing to fetch for');
});

test('euros and dollars go through the euro into pounds', async () => {
  insert.run('e1', '2026-10-09', '2026-10-09', -1000, 'EUR', 'Shop in Paris');
  insert.run('u1', '2026-10-09', '2026-10-09', -1100, 'USD', 'Shop in New York');
  rates.convert();
  assert.equal(home('e1'), null);
  assert.equal((await rates.refreshRates({ sync: true })).stored, 2);
  rates.convert();
  assert.equal(home('e1'), -850);
  assert.equal(home('u1'), -850);
  assert.equal(api.overview('2026-10').totals.spent, 1234 + 2000 + 550 + 850 + 850);
});
