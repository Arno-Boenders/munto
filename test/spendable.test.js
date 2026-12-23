// What's free to spend until payday: the sum itself, and what the database puts in it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { monthsBetween, setup } from './fixture.js';
import { spendable } from '../lib/spendable.js';

const next = { date: '2026-10-24', payday: true };
const base = { today: '2026-10-16', next, totals: { income: 250000, spent: 150000, saved: 30000 } };
const bill = (cents, category = null, date = '2026-10-20') => ({ id: 'x', name: 'X', cents, category, date });

test('what is Left, over the days until payday, today included', () => {
  const s = spendable(base);
  assert.deepEqual([s.days, s.left, s.free, s.perDay], [8, 70000, 70000, 8750]);
});

test('bills still due, savings still to go and money kept in funds come off', () => {
  const s = spendable({
    ...base, due: [bill(20000), bill(1199)], plans: [{ planned: 40000, net: 30000 }, { planned: 5000, net: 9000 }],
    funds: [{ category: 'Travel', carried: 10000, balance: 15000 }],
  });
  assert.deepEqual([s.bills, s.toSave, s.kept], [21199, 10000, 5000], 'putting in more than planned gives nothing back');
  assert.equal(s.free, 70000 - 21199 - 10000 - 5000);
});

test('a fund pays its own pot’s bills, as far as it reaches', () => {
  const funds = [{ category: 'Insurance', carried: 20000, balance: 25000 }];
  assert.equal(spendable({ ...base, funds, due: [bill(24000, 'Insurance')] }).bills, 0);
  assert.equal(spendable({ ...base, funds, due: [bill(24000, 'Insurance'), bill(4000, 'Insurance')] }).bills, 3000);
  assert.equal(spendable({ ...base, funds, due: [bill(24000, 'Housing')] }).bills, 24000);
});

test('what a fund paid of this month’s spending isn’t taken off twice', () => {
  // €300 spent on a trip from a fund that carried €250 in and got €100: €50 is left in it.
  const s = spendable({ ...base, totals: { income: 250000, spent: 30000, saved: 0 }, funds: [{ category: 'Travel', carried: 25000, balance: 5000 }] });
  assert.equal(s.kept, -20000);
  assert.equal(s.free, 250000 - 30000 + 20000);
  // Spent past what it held: only what it had was put aside before, the rest is this month's.
  assert.equal(spendable({ ...base, funds: [{ category: 'Travel', carried: 10000, balance: -5000 }] }).kept, -10000);
});

test('short: no amount per day', () => {
  const s = spendable({ ...base, due: [bill(80000)] });
  assert.deepEqual([s.free, s.perDay], [-10000, null]);
});

test('before the salary is in, the income you expect counts; without that there is no figure', () => {
  const early = { ...base, totals: { income: 0, spent: 5000, saved: 0 }, salaryIn: false };
  const s = spendable({ ...early, expected: 240000 });
  assert.deepEqual([s.waiting, s.free], [true, 235000]);
  const none = spendable(early);
  assert.deepEqual([none.known, none.free, none.perDay, none.days], [false, null, null, 8]);
  const other = spendable({ ...early, totals: { income: 2000, spent: 5000, saved: 0 }, expected: 240000 });
  assert.equal(other.free, 235000, 'a little other income doesn’t stand for the salary');
  assert.equal(spendable({ ...base, expected: 300000 }).left, 70000, 'once it’s in, what came in counts');
});

test('payday is here, or late', () => {
  const s = spendable({ ...base, today: '2026-10-26' });
  assert.deepEqual([s.days, s.overdue, s.perDay], [0, true, null]);
  assert.deepEqual([spendable({ ...base, today: '2026-10-23' }).days, spendable({ ...base, today: '2026-10-23' }).perDay], [1, null], 'on the last day the figure says it all');
});

const SAVINGS_IBAN = 'BE22000000000022';
const salary = ['2026-07-24', '2026-08-24', '2026-09-24'].map((date) => ({ date, cents: 250000, who: 'ACME', category: 'Income' }));
const monthly = (who, day, cents, from, to, category = 'Housing') => monthsBetween(from, to).map((m) => ({ date: `${m}-${day}`, cents: -cents, who, category }));
const { api, setConfig } = await setup({
  today: '2026-10-16',
  config: {},
  txs: [
    ...salary,
    ...monthly('Landlord', '01', 80000, '2026-08', '2026-10'), // paid this month
    ...monthly('Power Co', '20', 11000, '2026-07', '2026-09'), // due on the 20th
    ...monthly('Phone Co', '14', 6000, '2026-07', '2026-09'), // was due two days ago
    ...monthly('Gym Club', '24', 3000, '2026-07', '2026-09'), // on payday itself
    ...monthly('Old Paper', '05', 2000, '2026-05', '2026-07'), // stopped
    { date: '2026-10-12', cents: -1500, who: 'Cleaner', category: 'Housing' },
  ],
});
const sub = (id, match, amountCents, extra = {}) => ({ id, name: id, amountCents, every: 'month', match, byAmount: false, day: null, category: 'Housing', ...extra });
const world = {
  income: { salary: ['ACME'], paydayFromDay: 20, expectedMonthlyCents: null },
  subscriptions: [
    sub('rent', 'landlord', 80000), sub('power', 'power co', 11000), sub('phone', 'phone co', 6000), sub('gym', 'gym club', 3000),
    sub('paper', 'old paper', 2000), sub('cleaner', 'cleaner', 1500, { every: 'week' }), sub('cash', null, 5000),
  ],
};

test('due before payday: not what’s paid, not what’s due on payday itself, not what stopped; each week of a weekly one', () => {
  setConfig(world);
  const room = api.spendingRoom(api.overview());
  assert.deepEqual(room.due.map((d) => [d.id, d.date]), [['phone', '2026-10-14'], ['cleaner', '2026-10-19'], ['power', '2026-10-20']]);
  assert.equal(room.next.date, '2026-10-24');
  assert.equal(room.undated, 1, 'one without payments has no date');
  const { totals } = api.overview();
  assert.equal(room.free, totals.left - 6000 - 1500 - 11000);
  assert.equal(room.perDay, Math.floor(room.free / 8));
  assert.deepEqual(api.subscriptions().upcoming, room.due, 'the same list as on Recurring costs');
});

test('savings still to put aside count, unless the Savings page is off; a month that’s over has none of this', () => {
  const plan = { savingsPlan: { [SAVINGS_IBAN]: { mode: 'fixed', monthlyCents: 20000 } } };
  setConfig({ ...world, ...plan });
  assert.equal(api.spendingRoom(api.overview()).toSave, 20000);
  setConfig({ ...world, ...plan, features: { savings: false } });
  assert.equal(api.spendingRoom(api.overview()).toSave, 0);
  assert.equal(api.spendingRoom(api.overview('2026-09')), null);
});
