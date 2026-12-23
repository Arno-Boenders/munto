// Merchants' names: the ones with a number in them, rules for them, and what was saved under the old names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { monthsBetween, setup } from './fixture.js';

const card = (rest) => `BETALING MET DEBETKAART NUMMER 1234 56XX XXXX 1234 ${rest} GENT 12-08-2026 OM 21.14 UUR`;
const { api, categories, db, setConfig } = await setup({
  today: '2026-10-16',
  config: { categories: ['Transport', 'Groceries', 'Subscriptions', 'Income'] },
  txs: [
    { date: '2026-10-01', cents: -5400, desc: card('Q8') },
    { date: '2026-10-08', cents: -6100, desc: card('Q8 0412') },
    { date: '2026-10-09', cents: -999, desc: card('WEBSHOP REF AQ81X') },
    ...['0123', '0456'].map((n, i) => ({ date: `2026-10-0${i + 2}`, cents: -2000, desc: card(`CARREFOUR EXPRESS ${n} TESTSTAD`) })),
    ...['0123', '0456'].map((n, i) => ({ date: `2026-10-0${i + 4}`, cents: -2000, desc: card(`CAFE ${n} TESTSTAD`) })),
    ...monthsBetween('2026-06', '2026-10').map((m, i) => ({ date: `${m}-12`, cents: -1199, desc: card(`STREAMLY P${i}A1B3C`), category: 'Subscriptions' })),
    { date: '2026-10-10', cents: -350, who: 'CAFÉ CRÈME 100%', category: 'Groceries' },
    { date: '2026-10-11', cents: -350, who: 'CAFE 1000', category: 'Groceries' },
  ],
});
const post = (path, body) => api.api('POST', path, new URLSearchParams(), body);
const name = (rest) => categories.merchantKey({ description: card(rest) });

test('a name with a number in it stays whole; other numbers and references go', () => {
  assert.deepEqual(['Q8', 'Q8 EASY 0412', '7-ELEVEN', '2DEHANDS.BE', '3M STORE', 'H2O SHOP', 'BAKERY'].map(name),
    ['Q8', 'Q8 EASY', '7-ELEVEN', '2DEHANDS.BE', '3M STORE', 'H2O SHOP', 'BAKERY']);
  assert.deepEqual(['DELHAIZE1 0412', 'DELHAIZE 0412 TESTSTAD', 'STREAMLY P2A1B3C'].map(name),
    ['DELHAIZE', 'DELHAIZE TESTSTAD', 'STREAMLY']);
});

test('a two-character name makes a rule of its own, as a whole word', async () => {
  const group = api.reviewGroups().find((g) => g.key === 'Q8');
  assert.deepEqual([group.count, group.match], [2, 'q8']);
  const res = await post('/api/review', { ids: group.ids, category: 'Transport', mode: 'rule', match: group.match });
  assert.equal(categories.loadConfig().rules[0].match, '\\bq8\\b');
  const sorted = () => db.prepare("SELECT count(*) AS n FROM transactions WHERE category = 'Transport'").get().n;
  assert.equal(sorted(), 2, 'not the webshop with q8 inside its reference');
  await post('/api/review/undo', res.undo);
  assert.equal(sorted(), 0);
  await assert.rejects(post('/api/rules', { match: 'q', category: 'Transport' }), /at least 3 characters/);
});

test('the text for a rule is in every payment, or there is none', async () => {
  const groups = api.reviewGroups();
  assert.equal(groups.find((g) => g.key === 'CARREFOUR EXPRESS TESTSTAD').match, 'carrefour express', 'the number in between breaks up the name');
  assert.equal(groups.find((g) => g.key === 'CAFE TESTSTAD').match, null, '“cafe” alone would take every café');
  const { ids } = groups.find((g) => g.key === 'CARREFOUR EXPRESS TESTSTAD');
  const res = await post('/api/review/bulk', { items: [{ key: 'CARREFOUR EXPRESS TESTSTAD', ids, category: 'Groceries' }] });
  assert.equal(res.rules, 1);
  assert.equal(categories.loadConfig().rules.at(-1).match, 'carrefour express');
});

test('a tip hidden under a merchant’s old name stays hidden', () => {
  const tip = () => api.insights({ skipSubscriptions: true }).items.find((i) => i.key === 'STREAMLY');
  assert.equal(tip().id, 'subscription:STREAMLY');
  db.prepare("INSERT INTO insight_status (id, status, at) VALUES ('subscription:STREAMLY P A B', 'hidden', '2026-10-01')").run();
  assert.equal(tip().status, 'hidden');
  assert.ok(!api.subscriptions().suggestions.some((s) => s.match === 'streamly'));
});

test('searching finds every word, accents in capitals too, and % is just a character', () => {
  const found = (q) => api.transactions({ q }).map((t) => t.counterparty ?? t.merchant);
  assert.deepEqual(found('café crème'), ['CAFÉ CRÈME 100%']);
  assert.deepEqual(found('100%'), ['CAFÉ CRÈME 100%']);
  assert.equal(found('carrefour express teststad').length, 2);
  assert.equal(found('nowhere').length, 0);
});

test('a salary payer saved under its old name still starts the month', () => {
  db.prepare("INSERT INTO transactions (id, account_uid, booking_date, amount_cents, currency, home_cents, description, status, category, category_source, raw) VALUES ('pay', 'a1', '2026-09-25', 250000, 'EUR', 250000, '4YOU PAYROLL', 'BOOK', 'Income', 'manual', '{}')").run();
  assert.equal(categories.merchantKey({ description: '4YOU PAYROLL' }), '4YOU PAYROLL');
  setConfig({ income: { salary: ['YOU PAYROLL'], paydayFromDay: 20, expectedMonthlyCents: null } });
  assert.equal(api.budgetPeriods()[0].start, '2026-09-25');
  const source = api.income().sources.find((s) => s.kind === 'salary');
  assert.deepEqual([source.key, source.name], ['YOU PAYROLL', '4YOU PAYROLL']);
});

test('a two-character name makes a recurring cost of its own too, as a whole word', async () => {
  const saved = await post('/api/subscriptions', { name: 'Q8 wash', amountCents: 5400, every: 'month', match: 'q8', category: 'Transport' });
  assert.equal(saved.match ?? categories.loadConfig().subscriptions[0].match, 'q8');
  const [cost] = api.subscriptions().list;
  assert.equal(cost.count, 2, 'not the webshop with q8 inside its reference');
  assert.equal(api.subscriptionPreview(new URLSearchParams({ match: 'q8', amountCents: '5400' })).count, 2);
  await assert.rejects(post('/api/subscriptions', { name: 'One', amountCents: 5400, every: 'month', match: 'q' }), /at least 3/);
});
