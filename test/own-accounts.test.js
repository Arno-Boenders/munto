// Money between your own accounts when both are linked: every transfer is then in the database twice.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './fixture.js';

const MAIN = 'BE11000000000011'; // the fixture's account
const SAVINGS = 'BE22000000000022';
const JOINT = 'BE33000000000033';
const { api, db, setConfig } = await setup({ today: '2026-10-16', config: { income: { salary: [], paydayFromDay: 0, expectedMonthlyCents: null } } });
const account = db.prepare("INSERT INTO accounts (uid, session_id, bank, iban, name, currency) VALUES (?, 's1', 'Test bank', ?, ?, 'EUR')");
account.run('sav', SAVINGS, 'Spaarrekening');
account.run('joint', JOINT, 'Joint account');
let n = 0;
const insert = db.prepare(`INSERT INTO transactions (id, account_uid, booking_date, amount_cents, currency, home_cents, counterparty, counterparty_iban, status, category, category_source, raw)
  VALUES (?, ?, ?, ?, 'EUR', ?, ?, ?, 'BOOK', ?, 'manual', '{}')`);
const add = (uid, date, cents, iban, category = 'Savings & transfers') => insert.run(`o${++n}`, uid, date, cents, cents, 'Me', iban, category);
const move = (from, to, date, cents, booked = date) => { add(from.uid, date, -cents, to.iban); add(to.uid, booked, cents, from.iban); };
const main = { uid: 'a1', iban: MAIN };
const savings = { uid: 'sav', iban: SAVINGS };
const joint = { uid: 'joint', iban: JOINT };

add('a1', '2026-10-01', 250000, null, 'Income');
move(main, savings, '2026-10-02', 30000, '2026-10-05'); // booked after the weekend
move(savings, main, '2026-10-09', 5000);
move(main, joint, '2026-10-03', 80000);

test('money put into a linked savings account is saved, once', () => {
  const { totals, savings: pots } = api.overview();
  assert.equal(totals.saved, 25000);
  assert.equal(totals.left, 250000 - 25000);
  const pot = pots.find((p) => p.key === SAVINGS);
  assert.deepEqual([pot.put, pot.took, pot.count], [30000, 5000, 2]);
  assert.ok(!pots.some((p) => p.key === MAIN && p.took === 30000), 'your everyday account isn’t a savings pot that was emptied');
  assert.equal(api.savings().pots.find((p) => p.key === SAVINGS).net, 25000);
});

test('between everyday accounts nothing is saved', () => {
  const pots = Object.fromEntries(api.overview().savings.map((p) => [p.key, p.net]));
  assert.equal(pots[JOINT] + pots[MAIN], 0);
});

test('when only the savings account has the payment, it still counts', () => {
  add('sav', '2026-10-12', 10000, MAIN); // the everyday account's history starts later, say
  assert.equal(api.overview().totals.saved, 35000);
  assert.equal(api.savings().pots.find((p) => p.key === SAVINGS).net, 35000);
});

test('a savings account left out of the plan is an everyday one', () => {
  setConfig({ income: { salary: [], paydayFromDay: 0, expectedMonthlyCents: null }, savingsPlan: { [SAVINGS]: { mode: 'off' } } });
  assert.equal(api.overview().totals.saved, -10000, 'both sides count again, so they cancel out');
});
