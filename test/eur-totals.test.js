// An install in euros, as every one before ROADMAP §5c: after migration 2 and the conversion every total,
// chart, budget and tip is exactly what it was, on the fixture's own data and on the sample data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { PAYPAL, setup } from './fixture.js';

const example = JSON.parse(readFileSync(new URL('../config/categories.example.json', import.meta.url), 'utf8'));
const SAVINGS = 'BE22000000000022';
const txs = [];
for (const month of ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10']) {
  txs.push(
    { date: `${month}-25`, cents: 310000, who: 'ACME NV', category: 'Income' },
    { date: `${month}-01`, cents: -95000, who: 'Landlord', category: 'Housing' },
    { date: `${month}-03`, cents: -1299, who: 'Streamly', category: 'Subscriptions' },
    { date: `${month}-12`, cents: -8450, who: 'Delhaize', category: 'Groceries' },
    { date: `${month}-14`, cents: 1500, who: 'Doe Jane', category: 'Eating out' }, // paid back
    { date: `${month}-15`, cents: -30000, who: 'Me', iban: SAVINGS, category: 'Savings & transfers' },
    { date: `${month}-18`, cents: -2400, ...PAYPAL },
  );
}
const { api, db } = await setup({
  today: '2026-11-07',
  config: { rules: example.rules, ownIbans: [SAVINGS], budgets: { Groceries: 40000, 'Eating out': 10000 }, income: { salary: ['ACME'], paydayFromDay: 20, expectedMonthlyCents: null } },
  txs,
});
execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/seed.js'], { env: process.env });
const { migrate } = await import('../src/migrations.js');

// Everything the pages add up.
const snapshot = () => {
  const { months } = api.overview();
  return JSON.stringify({
    overviews: months.map((m) => api.overview(m)),
    budget: api.budget(), income: api.income(), savings: api.savings(), insights: api.insights(), subscriptions: api.subscriptions(),
    review: api.reviewGroups().map((g) => [g.key, g.totalCents]),
    lists: api.transactions({}).map((t) => [t.id, t.amount_cents, t.currency]),
  });
};

test('the totals before and after migration 2 are the same', () => {
  assert.ok(db.prepare("SELECT count(*) AS n FROM transactions WHERE account_uid LIKE 'sample-%'").get().n > 100, 'the sample data is in');
  const before = snapshot();
  // Back to how 0.5.0 left the database, then migrated as an update would.
  db.exec(`ALTER TABLE transactions DROP COLUMN home_cents; ALTER TABLE accounts DROP COLUMN balance_home_cents;
           DROP TABLE rates; DROP TABLE journal; PRAGMA user_version = 1`);
  migrate(db);
  assert.equal(db.prepare('SELECT count(*) AS n FROM transactions WHERE home_cents IS NOT amount_cents').get().n, 0, 'every amount counts as it is');
  assert.equal(snapshot(), before);
  assert.equal(api.overview().uncounted, 0);
});
