// The side panel's transactions: every readable field, never the raw bank JSON, and what sorted each one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './fixture.js';

const { api, categories, db } = await setup({
  today: '2026-10-16',
  config: {
    categories: ['Groceries', 'Subscriptions', 'Transfers'], transferCategory: 'Transfers', ownIbans: ['BE00000000000099'],
    rules: [{ match: 'bakery example', category: 'Groceries' }],
    subscriptions: [{ id: 's1', name: 'Streamly', match: 'streamly', category: 'Subscriptions', amountCents: 999, every: 'month' }],
  },
  txs: [
    { date: '2026-10-01', cents: -1234, who: 'Bakery Example', desc: 'A long description that the panel shows in full, not cut off' },
    { date: '2026-10-02', cents: -999, who: 'Streamly AB' },
    { date: '2026-10-03', cents: -5000, who: 'Me', iban: 'BE00 0000 0000 0099' },
    { date: '2026-10-04', cents: -700, who: 'Corner Shop', category: 'Groceries' },
    { date: '2026-10-05', cents: -300, who: 'Nobody Knows' },
  ],
});
categories.applyRules();
db.exec(`UPDATE transactions SET raw = '{"secret":"x"}', value_date = '2026-09-30' WHERE counterparty = 'Bakery Example'`);
const details = (ids) => api.api('POST', '/api/transactions/details', new URLSearchParams(), { ids });
const idOf = (who) => db.prepare('SELECT id FROM transactions WHERE counterparty = ?').get(who).id;

test('details are the readable fields, newest first, without the raw bank JSON', async () => {
  const { transactions } = await details([idOf('Bakery Example'), idOf('Nobody Knows'), 'no-such-id']);
  assert.deepEqual(transactions.map((t) => t.counterparty), ['Nobody Knows', 'Bakery Example']);
  const bakery = transactions[1];
  assert.equal(bakery.raw, undefined);
  assert.equal(bakery.description, 'A long description that the panel shows in full, not cut off');
  assert.equal(bakery.value_date, '2026-09-30');
  assert.equal(bakery.currency, 'EUR');
  assert.equal(bakery.account_name, 'Main');
  assert.equal(bakery.account_iban, 'BE11000000000011');
  assert.equal(bakery.merchant, 'BAKERY EXAMPLE');
});

test('each one says what sorted it: a rule, a recurring cost, your own account, you, or nothing yet', async () => {
  const by = async (who) => (await details([idOf(who)])).transactions[0];
  assert.deepEqual((await by('Bakery Example')).sortedBy, { rule: 'bakery example' });
  assert.deepEqual((await by('Streamly AB')).sortedBy, { recurring: 'Streamly' });
  assert.deepEqual((await by('Me')).sortedBy, { transfer: true });
  const shop = await by('Corner Shop');
  assert.equal(shop.category_source, 'manual');
  assert.equal(shop.sortedBy, null);
  const nobody = await by('Nobody Knows');
  assert.equal(nobody.category, null);
  assert.equal(nobody.sortedBy, null);
});

test('a rule-sorted one the rules would no longer put there names no rule', async () => {
  categories.saveConfig({ ...categories.loadConfig(), rules: [] }); // rules gone, not applied again yet
  const { transactions } = await details([idOf('Bakery Example')]);
  assert.equal(transactions[0].category, 'Groceries');
  assert.equal(transactions[0].sortedBy, null);
});

test('Unsorted examples carry their id, so the panel can open one', () => {
  const group = api.reviewGroups().find((g) => g.key === 'NOBODY KNOWS');
  assert.equal(group.examples[0].id, idOf('Nobody Knows'));
});

test('a request without a list of ids is refused', async () => {
  for (const ids of [undefined, [], 'x', [1], Array(5001).fill('x')]) {
    await assert.rejects(details(ids), /No transactions given/, JSON.stringify(ids)?.slice(0, 20));
  }
});
