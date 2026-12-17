// A new home currency once there's data (ROADMAP §5c step 3): every transaction at its day's rate, the amounts
// you typed at the latest rate, amounts that find payments keep their currency, and changing back puts back what
// you haven't changed. All or nothing: no rates, or a step that fails, and nothing changes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PAYPAL, setup } from './fixture.js';

const example = JSON.parse(readFileSync(new URL('../config/categories.example.json', import.meta.url), 'utf8'));
const config = {
  categories: example.categories.filter((c) => c !== 'Friends & gifts'),
  income: { salary: [], paydayFromDay: 0, expectedMonthlyCents: 300000 },
  budgets: { Groceries: 40000, Leisure: 12345, 'Friends & gifts': 2000 },
  budgetHistory: { Groceries: [{ from: '0000-00', cents: 30000 }, { from: '2026-09', cents: 40000 }] },
  offPots: ['Friends & gifts'],
  funds: {
    Travel: { since: '2026-09', startDate: '2026-09-01', startCents: 12345, history: [{ from: '2026-09', cents: 10000 }] },
    'Friends & gifts': { since: '2026-08', startDate: '2026-08-01', startCents: 0, history: [{ from: '2026-08', cents: 2000 }], pausedCents: 5000, pausedMonth: '2026-09' },
  },
  savingsPlan: { BE22000000000022: { mode: 'fixed', monthlyCents: 25000, annualReturn: 0.03, balanceCents: 1234567, balanceDate: '2026-10-01' } },
  savingsGoals: [{ id: 'g1', name: 'Car', targetCents: 1000000, byDate: '2027-06', accounts: [] }],
  subscriptions: [
    { id: 's1', name: 'Streamly', amountCents: 999, every: 'month', match: 'streamly', category: 'Subscriptions', byAmount: false, day: null },
    { id: 's2', name: 'Cloud via PayPal', amountCents: 299, every: 'month', match: 'paypal', category: 'Subscriptions', byAmount: true, day: 6 },
  ],
  rules: [{ match: 'app store', category: 'Leisure', amountCents: 199 }, { match: 'bakery', category: 'Groceries' }],
};
const { api, categories, db } = await setup({
  today: '2026-10-16',
  config,
  txs: [
    { date: '2026-10-01', cents: -4000, who: 'BAKERY' },
    { date: '2026-10-05', cents: -199, who: 'APP STORE' },
    { date: '2026-09-03', cents: -999, who: 'STREAMLY' },
    { date: '2026-10-03', cents: -999, who: 'STREAMLY' },
    { date: '2026-09-06', cents: -299, ...PAYPAL },
    { date: '2026-10-06', cents: -299, ...PAYPAL },
    { date: '2026-10-08', cents: -1200, ...PAYPAL }, // took the dollars below to PayPal
    { date: '2026-09-25', cents: 300000, who: 'EMPLOYER', category: 'Income' },
  ],
});

// Payments in other currencies, a PayPal wallet with a dollar payment matched to its bank payment, and an account
// without a currency.
const insert = db.prepare(`INSERT INTO transactions (id, account_uid, booking_date, value_date, amount_cents, currency, counterparty, status, raw)
                           VALUES (?, ?, ?, ?, ?, ?, ?, 'BOOK', '{}')`);
insert.run('usd', 'a1', '2026-10-09', '2026-10-09', -1100, 'USD', 'SHOP IN NEW YORK');
insert.run('gbp', 'a1', '2026-10-09', '2026-10-09', -850, 'GBP', 'SHOP IN LONDON');
insert.run('xxx', 'a1', '2026-10-09', '2026-10-09', -700, 'XXX', 'SOMEWHERE THE ECB HAS NO RATE FOR');
db.exec("INSERT INTO sessions (id, bank, valid_until) VALUES ('s2', 'PayPal', '2099-01-01')");
db.exec("INSERT INTO accounts (uid, session_id, bank, name, currency) VALUES ('pp', 's2', 'PayPal', 'Me', 'EUR')");
db.exec("INSERT INTO accounts (uid, session_id, bank, name, currency, balance_cents) VALUES ('old', 's1', 'Test bank', 'Old', NULL, 50000)");
insert.run('w1', 'pp', '2026-10-07', '2026-10-07', -1300, 'USD', 'CLOUDCO INC');

// The ECB's history: every working day from the end of August, the pound a little dearer each month.
const days = [];
for (let d = Date.parse('2026-08-31T00:00:00Z'); d <= Date.parse('2026-10-15T00:00:00Z'); d += 86_400_000) {
  const day = new Date(d).toISOString().slice(0, 10);
  if (new Date(d).getUTCDay() % 6) days.push(day);
}
const gbp = (day) => (day >= '2026-10-15' ? '0.87' : day >= '2026-10-01' ? '0.86' : '0.85');
const FILE = `<Cube>${days.reverse().map((day) => `<Cube time="${day}"><Cube currency="USD" rate="1.10"/><Cube currency="GBP" rate="${gbp(day)}"/></Cube>`).join('')}</Cube>`;
const rates = await import('../src/rates.js');
const calls = [];
let answer = () => new Response(FILE);
rates.useFetch(async (url) => { calls.push(String(url)); return answer(); });
const { linkWallets } = await import('../src/wallets.js');

const CONFIG = process.env.CONFIG_PATH;
const saved = () => JSON.parse(readFileSync(CONFIG, 'utf8'));
const call = (body) => api.api('POST', '/api/money', new URLSearchParams(), body);
const rows = () => db.prepare('SELECT id, amount_cents, currency, home_cents, category, category_source FROM transactions ORDER BY id').all().map((r) => ({ ...r }));
const balances = () => db.prepare('SELECT uid, balance_home_cents FROM accounts ORDER BY uid').all().map((r) => ({ ...r }));
const home = (id) => db.prepare('SELECT home_cents FROM transactions WHERE id = ?').get(id).home_cents;
const backups = () => (existsSync(join(process.env.DB_PATH, '..', 'backups')) ? readdirSync(join(process.env.DB_PATH, '..', 'backups')).filter((n) => n.endsWith('-currency')) : []);
// Everything the pages add up.
const totals = () => JSON.stringify({
  overviews: api.overview().months.map((m) => api.overview(m)),
  budget: api.budget(), income: api.income(), savings: api.savings(), subscriptions: api.subscriptions(), funds: api.funds(),
});
// The typed amounts and what finds payments, without the record of the change and the setting itself.
const typed = (c = saved()) => {
  const { currencyChange, currency, locale, country, ...rest } = c;
  return rest;
};

// In euros first, with the dollars converted and PayPal matched, as a sync leaves it.
await rates.refreshRates({ sync: true });
rates.convert();
linkWallets();
categories.applyRules();
const start = { config: typed(), rows: rows(), balances: balances(), totals: totals() };

test('before: the rules and recurring costs find their payments in euros', () => {
  assert.equal(home('usd'), -1000);
  assert.equal(home('w1'), -1200, 'what the bank took');
  assert.equal(db.prepare("SELECT category FROM transactions WHERE counterparty = 'APP STORE'").get().category, 'Leisure');
  const subs = api.subscriptions().list;
  assert.deepEqual(subs.map((s) => [s.id, s.count, s.priceChanged]), [['s1', 2, false], ['s2', 2, false]]);
});

test('without the rates, nothing changes and nothing is backed up', async () => {
  answer = () => new Response('Service unavailable', { status: 503 });
  try {
    await assert.rejects(call({ currency: 'GBP', convert: true }), (err) => err.status === 502 && /nothing changed/.test(err.message));
  } finally { answer = () => new Response(FILE); }
  assert.deepEqual(typed(), start.config);
  assert.equal(saved().currency, undefined);
  assert.deepEqual(rows(), start.rows);
  assert.deepEqual(backups(), []);
});

test('a step that fails, after the totals and rules are worked out, changes nothing either', async () => {
  const blocker = `${CONFIG}.changing-${process.pid}`;
  mkdirSync(blocker); // the new config can't be written
  try {
    await assert.rejects(call({ currency: 'GBP', convert: true }), /EISDIR/);
  } finally { rmSync(blocker, { recursive: true, force: true }); }
  assert.deepEqual(typed(), start.config);
  assert.equal(saved().currency, undefined);
  assert.deepEqual(rows(), start.rows);
  assert.deepEqual(balances(), start.balances);
  assert.equal(db.prepare('SELECT count(*) AS n FROM journal').get().n, 0);
  assert.equal(totals(), start.totals);
});

test('into pounds: transactions at their day’s rate, typed amounts at the latest, with a backup first', async () => {
  const before = backups().length;
  const result = await call({ currency: 'GBP', locale: 'en-GB', convert: true });
  assert.equal(result.currency, 'GBP');
  assert.ok(calls.at(-1).endsWith('eurofxref-hist.xml'), 'the whole history');
  assert.equal(backups().length, before + 1);
  // Each at its own day: 0,86 in October, 0,85 in September.
  assert.equal(home(db.prepare("SELECT id FROM transactions WHERE counterparty = 'BAKERY'").get().id), -3440);
  assert.equal(home(db.prepare("SELECT id FROM transactions WHERE counterparty = 'EMPLOYER'").get().id), 255000);
  assert.equal(home('usd'), -860);
  assert.equal(home('gbp'), -850, 'pounds count as they are');
  assert.equal(home('xxx'), null, 'a currency the ECB doesn’t publish stays uncounted');
  assert.equal(home('w1'), -1032, 'the PayPal payment counts as what the bank took, at that day’s rate');
  assert.equal(db.prepare("SELECT currency FROM accounts WHERE uid = 'old'").get().currency, 'EUR', 'an account without a currency was in euros');
  assert.equal(db.prepare("SELECT balance_home_cents AS c FROM accounts WHERE uid = 'old'").get().c, 43500);

  const c = saved();
  // Rounded to whole pounds: budgets (with their history), fund budgets, the savings plan, goals, income.
  assert.deepEqual(c.budgets, { Groceries: 34800, Leisure: 10700, 'Friends & gifts': 1700 });
  assert.deepEqual(c.budgetHistory.Groceries, [{ from: '0000-00', cents: 26100 }, { from: '2026-09', cents: 34800 }]);
  assert.deepEqual(c.funds.Travel.history, [{ from: '2026-09', cents: 8700 }]);
  assert.equal(c.savingsPlan.BE22000000000022.monthlyCents, 21800);
  assert.equal(c.savingsGoals[0].targetCents, 870000);
  assert.equal(c.income.expectedMonthlyCents, 261000);
  // Exact: a recurring cost's price and the balances you recorded (a switched-off pot's fund too).
  assert.equal(c.funds.Travel.startCents, 10740);
  assert.equal(c.funds['Friends & gifts'].pausedCents, 4350);
  assert.equal(c.savingsPlan.BE22000000000022.balanceCents, 1074073);
  assert.deepEqual(c.subscriptions.map((s) => [s.amountCents, s.matchCents, s.matchCurrency]), [[869, 999, 'EUR'], [260, 299, 'EUR']]);
  // A rule's amount is never converted: it says it's in euros.
  assert.deepEqual(c.rules[0], { match: 'app store', category: 'Leisure', amountCents: 199, currency: 'EUR' });
  assert.equal(c.rules[1].currency, undefined);
  assert.equal(db.prepare('SELECT count(*) AS n FROM journal').get().n, 0);
});

test('in pounds, the exact rules and recurring costs keep their payments', () => {
  assert.equal(db.prepare("SELECT category FROM transactions WHERE counterparty = 'APP STORE'").get().category, 'Leisure');
  const subs = api.subscriptions().list;
  assert.deepEqual(subs.map((s) => [s.id, s.count, s.priceChanged]), [['s1', 2, false], ['s2', 2, false]]);
  // Typed in again in pounds, a price finds payments in pounds.
  categories.restoreRule(0, { match: 'shop in london', category: 'Shopping', amountCents: 850 });
  assert.equal(db.prepare("SELECT category FROM transactions WHERE id = 'gbp'").get().category, 'Shopping');
  categories.deleteRule(0);
});

test('back to euros: every amount you didn’t change is what it was, and so are the totals; one you changed is converted', async () => {
  // Changed in pounds: the Leisure budget.
  await api.api('POST', '/api/budget', new URLSearchParams(), { budgets: { Leisure: 20000 } });
  const leisure = saved().budgetHistory.Leisure;
  await call({ currency: 'EUR', locale: 'nl-BE', convert: true });
  const c = saved();
  const { Leisure: changed, ...rest } = c.budgets;
  const { Leisure: was, ...restBefore } = start.config.budgets;
  assert.deepEqual(rest, restBefore);
  assert.equal(changed, Math.round(20000 / 0.87 / 100) * 100, 'converted, in whole euros');
  assert.equal(was, 12345);
  // Everything else, rules and recurring costs included, as it was.
  const strip = (x) => ({ ...x, budgets: null, budgetHistory: { ...x.budgetHistory, Leisure: null } });
  assert.deepEqual(strip(typed(c)), strip(start.config));
  assert.ok(leisure.length, 'the change in pounds made a history');
  assert.deepEqual(rows(), start.rows);
  assert.deepEqual(balances(), start.balances);
  assert.equal(c.currencyChange.from, 'GBP');
});

test('the full round trip: identical typed amounts and totals', async () => {
  await api.api('POST', '/api/budget', new URLSearchParams(), { budgets: { Leisure: 12345 } });
  const here = { config: typed(), totals: totals() };
  await call({ currency: 'GBP', convert: true });
  assert.notEqual(totals(), here.totals);
  await call({ currency: 'EUR', convert: true });
  assert.deepEqual(typed(), here.config);
  assert.equal(totals(), here.totals);
});

test('Munto stopping between the database and the config: the next start writes the config', async () => {
  const before = readFileSync(CONFIG, 'utf8');
  const after = JSON.stringify({ ...saved(), currency: 'GBP' }, null, 2) + '\n';
  db.prepare("INSERT INTO journal (file, before, content) VALUES ('categories.json', ?, ?)").run(before, after);
  rates.convert(); // as on a start, or a sync
  assert.equal(readFileSync(CONFIG, 'utf8'), after);
  assert.equal(db.prepare('SELECT count(*) AS n FROM journal').get().n, 0);
  // One left behind after the file was written, and the file changed since: the file stays as it is.
  writeFileSync(CONFIG, before);
  db.prepare("INSERT INTO journal (file, before, content) VALUES ('categories.json', ?, ?)").run('something older', after);
  categories.applyRules();
  assert.equal(readFileSync(CONFIG, 'utf8'), before);
  assert.equal(db.prepare('SELECT count(*) AS n FROM journal').get().n, 0);
});
