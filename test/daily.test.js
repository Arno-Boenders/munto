// The amount per day: one figure, the same on the Overview and the Budget page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addTxs, monthsBetween, setup } from './fixture.js';
import { daySpend, spendable } from '../lib/spendable.js';

const next = { date: '2026-10-24', payday: true };
const base = { today: '2026-10-16', next, totals: { income: 250000, spent: 150000, saved: 30000 } }; // €700 free, 8 days
const pot = (category, budget, spentNow, kind = 'flexible') => ({ category, kind, budget, spentNow });
const bill = (cents, category = null) => ({ id: 'x', name: 'X', cents, category, date: '2026-10-20' });
const of = (extra) => { const s = spendable({ ...base, ...extra }); return [s.perDay, s.limit, s.budget?.cents ?? null]; };

test('the lower of the budget and what’s free, over the same days', () => {
  assert.deepEqual(of({ pots: [pot('Groceries', 60000, 20000)] }), [5000, 'budget', 40000]);
  assert.deepEqual(of({ pots: [pot('Groceries', 120000, 20000)] }), [8750, 'free', 100000]);
  assert.deepEqual(of({ pots: [pot('Groceries', 90000, 20000)] }), [8750, null, 70000], 'the same: neither is the limit');
});

test('without a budget for spending only what’s free counts; without income only the budget', () => {
  assert.deepEqual(of({}), [8750, null, null]);
  assert.deepEqual(of({ pots: [pot('Groceries', null, 20000), pot('Housing', 80000, 0, 'fixed')] }), [8750, null, null]);
  assert.deepEqual(of({ totals: { income: 0, spent: 20000, saved: 0 }, pots: [pot('Groceries', 60000, 20000)] }), [5000, 'budget', 40000]);
});

test('either one used up: no amount per day', () => {
  assert.deepEqual(of({ pots: [pot('Groceries', 20000, 25000)] }), [null, 'budget', -5000]);
  assert.deepEqual(of({ due: [bill(80000, 'Housing')], pots: [pot('Groceries', 60000, 20000)] }), [null, 'free', 40000]);
  assert.deepEqual(of({ due: [bill(70000, 'Housing')], pots: [pot('Groceries', 60000, 20000)] }), [null, 'free', 40000]);
});

test('a bill still due in a pot you spend from comes off its budget too, one in a pot of bills doesn’t', () => {
  const pots = [pot('Leisure', 60000, 20000), pot('Housing', 80000, 0, 'fixed')];
  assert.deepEqual(of({ due: [bill(8000, 'Leisure')], pots }), [4000, 'budget', 32000]);
  assert.deepEqual(of({ likely: [bill(8000, 'Leisure')], pots }), [4000, 'budget', 32000]);
  assert.deepEqual(of({ due: [bill(8000, 'Housing')], pots }), [5000, 'budget', 40000]);
  assert.deepEqual(of({ due: [bill(8000)], pots }), [4000, 'budget', 32000], 'nobody knows which pot: keep it aside');
  const s = spendable({ ...base, due: [bill(8000, 'Leisure')], pots });
  assert.deepEqual([s.budget.left, s.budget.bills, s.budget.funds], [40000, 8000, 0]);
});

test('what a fund keeps isn’t there to spend, and what it pays isn’t taken off twice', () => {
  const funds = [{ category: 'Travel', carried: 10000, balance: 20000 }];
  const pots = [pot('Groceries', 50000, 20000), pot('Travel', 10000, 0)];
  const s = spendable({ ...base, funds, pots });
  assert.deepEqual([s.budget.left, s.budget.funds, s.budget.cents], [40000, 10000, 30000]);
  assert.equal(spendable({ ...base, funds, pots, due: [bill(20000, 'Travel')] }).budget.cents, 30000);
  assert.equal(spendable({ ...base, funds, pots, due: [bill(24000, 'Travel')] }).budget.cents, 26000, 'only what the fund can’t pay');
});

test('no amount on the last day or later, with a weak guess or a late bill', () => {
  const pots = [pot('Groceries', 60000, 20000)];
  for (const extra of [{ today: '2026-10-23' }, { today: '2026-10-24' }, { next: { ...next, sure: false } }, { due: [{ ...bill(100), late: true }] }]) {
    assert.equal(spendable({ ...base, pots, ...extra }).perDay, null);
  }
});

// ---------- both pages ----------
const PAID = ['2026-06-24', '2026-07-24', '2026-08-24', '2026-09-24'];
const months = monthsBetween('2026-06', '2026-09');
const { api, db, setConfig } = await setup({ today: '2026-10-16' });
const every = (day, cents, who, category, list = months) => list.map((m) => ({ date: `${m}-${day}`, cents: -cents, who, category }));
const life = (salary = 250000) => [
  ...(salary ? PAID.map((date) => ({ date, cents: salary, who: 'ACME', category: 'Income' })) : []),
  ...every('01', 80000, 'Landlord', 'Housing', monthsBetween('2026-06', '2026-10')),
  ...['03', '10', '17', '22'].flatMap((day) => every(day, 9000, 'COLRUYT', 'Groceries')),
  { date: '2026-10-05', cents: -20000, who: 'COLRUYT', category: 'Groceries' },
];
const income = { salary: ['ACME'], paydayFromDay: 20, expectedMonthlyCents: null };
const rent = { id: 'rent', name: 'Rent', amountCents: 80000, every: 'month', match: 'landlord', byAmount: false, day: null, category: 'Housing' };
const gym = { ...rent, id: 'gym', name: 'Gym', amountCents: 4000, match: 'gym club', category: 'Leisure' };

function pages({ today = '2026-10-16', txs = life(), config = {} }) {
  process.env.BUDGET_TODAY = today;
  db.exec('DELETE FROM transactions; DELETE FROM insight_status');
  addTxs(db, txs);
  setConfig({ income, subscriptions: [rent], ...config });
  const overview = api.spendingRoom(api.overview());
  const data = api.budget();
  const seen = ({ perDay, days, limit, overdue }) => ({ perDay, days, limit, overdue });
  assert.deepEqual(seen(data.room), seen(overview), 'the Overview and the Budget page agree');
  assert.deepEqual(daySpend(data.room, data.pots), daySpend(overview, data.pots), 'also once you change a budget');
  assert.equal(daySpend(data.room, data.pots).perDay, overview.perDay);
  return overview;
}

test('both pages: the budget is lower, or what’s free is', () => {
  const low = pages({ config: { budgets: { Groceries: 60000, Housing: 80000 } } });
  assert.deepEqual([low.free, low.budget.left, low.limit, low.days, low.perDay], [150000, 40000, 'budget', 8, 5000]);
  const free = pages({ txs: life(130000), config: { budgets: { Groceries: 60000, Housing: 80000 } } });
  assert.deepEqual([free.free, free.limit, free.perDay], [30000, 'free', 3750]);
});

test('both pages: no budget, over budget, short, no income', () => {
  const none = pages({});
  assert.deepEqual([none.budget, none.limit, none.perDay], [null, null, 18750]);
  const over = pages({ config: { budgets: { Groceries: 15000 } } });
  assert.deepEqual([over.budget.left, over.limit, over.perDay], [-5000, 'budget', null]);
  const short = pages({ txs: life(90000), config: { budgets: { Groceries: 60000 } } });
  assert.deepEqual([short.free, short.limit, short.perDay], [-10000, 'free', null]);
  const noIncome = pages({ txs: life(0), config: { budgets: { Groceries: 60000 }, income: { salary: [], paydayFromDay: 0, expectedMonthlyCents: null } } });
  assert.deepEqual([noIncome.known, noIncome.limit, noIncome.days, noIncome.perDay], [false, 'budget', 16, 2500]);
});

test('both pages: a late bill, a weak guess of payday, payday overdue', () => {
  const budgets = { Groceries: 60000 };
  const unpaid = life().filter((t) => t.date !== '2026-10-01');
  assert.equal(pages({ txs: unpaid, config: { budgets } }).perDay, null);
  assert.ok(pages({ today: '2026-10-07', txs: unpaid, config: { budgets } }).perDay > 0, 'not late yet');
  const weak = pages({ txs: life().filter((t) => t.category !== 'Income' || t.date > '2026-09'), config: { budgets } });
  assert.deepEqual([weak.next.sure, weak.perDay], [false, null]);
  const overdue = pages({ today: '2026-10-26', config: { budgets } });
  assert.deepEqual([overdue.overdue, overdue.days, overdue.perDay], [true, 0, null]);
});

test('both pages: a bill in a pot you spend from', () => {
  const txs = [...life(), ...every('20', 4000, 'Gym Club', 'Leisure')];
  const r = pages({ txs, config: { subscriptions: [rent, gym], budgets: { Groceries: 60000, Leisure: 10000 } } });
  assert.equal(api.budget().pots.find((e) => e.category === 'Leisure').kind, 'fixed');
  assert.equal(r.budget.cents, 40000, 'the gym alone makes Leisure a pot of bills');
  const mixed = pages({
    txs: [...txs, ...every('08', 3000, 'CINEMA', 'Leisure').map((t, i) => ({ ...t, cents: t.cents * (i + 1) }))],
    config: { subscriptions: [rent, gym], budgets: { Groceries: 60000, Leisure: 10000 } },
  });
  assert.deepEqual([mixed.budget.left, mixed.budget.bills, mixed.budget.cents, mixed.perDay], [50000, 4000, 46000, 5750]);
});
