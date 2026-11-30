// Finding recurring costs paid to a person: rent among other payments to them, and ones not sorted yet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { monthsBetween, setup } from './fixture.js';

const to = (who, category) => (date, cents) => ({ date, cents: -cents, who, category });
const landlord = to('DOE JANE', 'Housing');
const owner = to('ROE RICHARD', 'Housing');
const unsorted = to('POE PAT', null);
const txs = [
  // Rent on the 1st, among other payments to the same person.
  ...monthsBetween('2026-01', '2026-10').map((m) => landlord(`${m}-01`, 61000)),
  ...['2026-02-14', '2026-03-23', '2026-05-24', '2026-07-21', '2026-08-23'].map((d, i) => landlord(d, 1500 + i * 700)),
  landlord('2026-10-12', 150000),
  // Only rent, then one big payment right after.
  ...monthsBetween('2026-03', '2026-10').map((m) => owner(`${m}-03`, 72000)),
  owner('2026-10-14', 200000),
  // Never sorted into a pot.
  ...monthsBetween('2026-05', '2026-10').map((m) => unsorted(`${m}-05`, 4500)),
];
const { api } = await setup({ today: '2026-10-16', txs });
const found = () => api.insights({ skipSubscriptions: true }).items;
const of = (who, kind = 'subscription') => found().filter((i) => i.kind === kind && i.key === who);

test('rent is found among other payments to the same person', () => {
  assert.deepEqual(of('DOE JANE').map((i) => [i.amountCents, i.day]), [[61000, 1]]);
});

test('one big payment after the rent is not a price rise', () => {
  assert.deepEqual(of('ROE RICHARD').map((i) => i.amountCents), [72000]);
  assert.deepEqual(of('ROE RICHARD', 'price'), []);
});

test('a payment without a pot counts too, but only as a recurring cost', () => {
  assert.deepEqual(of('POE PAT').map((i) => [i.amountCents, i.category]), [[4500, null]]);
  assert.ok(found().every((i) => i.kind === 'subscription' || i.category));
  assert.ok(api.subscriptions().suggestions.some((x) => x.amountCents === 4500));
  // The whole name: a surname alone could link someone else.
  const rent = api.subscriptions().suggestions.find((x) => x.amountCents === 61000);
  assert.deepEqual([rent.name, rent.match], ['Doe Jane', 'doe jane']);
});
