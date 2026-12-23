// "Free until payday" never quietly says more than there is: what's late, dearer, likely or uncertain.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addTxs, monthsBetween, setup } from './fixture.js';

const income = { salary: ['ACME'], paydayFromDay: 15, expectedMonthlyCents: null };
const sub = (id, match, amountCents, extra = {}) => ({ id, name: id, amountCents, every: 'month', match, byAmount: false, day: null, category: 'Housing', ...extra });
const { api, db, setConfig } = await setup({ today: '2026-10-16', config: { income } });
const salary = (...dates) => dates.map((date) => ({ date, cents: 250000, who: 'ACME', category: 'Income' }));
const monthly = (who, day, cents, from, to, category = 'Housing') => monthsBetween(from, to).map((m) => ({ date: `${m}-${day}`, cents: -cents, who, category }));
const PAID = ['2026-06-24', '2026-07-24', '2026-08-24', '2026-09-24'];
function room(today, txs, config = {}) {
  process.env.BUDGET_TODAY = today;
  db.exec('DELETE FROM transactions; DELETE FROM insight_status');
  addTxs(db, txs);
  setConfig({ income, ...config });
  return api.spendingRoom(api.overview());
}
const dates = (r) => r.due.map((d) => [d.id, d.date, d.cents]);

test('a late bill stays reserved, for as long as it may still come', () => {
  const at = (today) => room(today, [...salary(...PAID), ...monthly('Landlord', '01', 80000, '2026-06', '2026-09')], { subscriptions: [sub('rent', 'landlord', 80000)] });
  for (const today of ['2026-10-08', '2026-10-09', '2026-10-15', '2026-10-23']) {
    assert.deepEqual([at(today).bills, at(today).free], [80000, 170000], today);
  }
  assert.ok(at('2026-10-08').perDay > 0);
  assert.equal(at('2026-10-09').perDay, null, 'a day’s worth would look more certain than it is');
  assert.equal(at('2026-10-09').due[0].late, true);
});

test('one that stopped isn’t reserved forever, and the card says so', () => {
  const txs = [...salary(...PAID), ...monthly('Old Paper', '05', 2000, '2026-04', '2026-07')];
  const r = room('2026-10-16', txs, { subscriptions: [sub('paper', 'old paper', 2000)] });
  assert.deepEqual([r.bills, r.due], [0, []]);
  assert.deepEqual(r.stopped, [{ name: 'paper', cents: 2000, lastDate: '2026-07-05' }]);
});

test('one you said you’d cancel isn’t waited for once its day has gone by', () => {
  const txs = [...salary(...PAID), ...monthly('Gym Club', '10', 3000, '2026-06', '2026-09')];
  const config = { subscriptions: [sub('gym', 'gym club', 3000)] };
  assert.equal(room('2026-10-16', txs, config).bills, 3000);
  db.exec("INSERT INTO insight_status (id, status, at) VALUES ('subscription:mine:gym', 'cancelling', '2026-09-20')");
  assert.equal(api.spendingRoom(api.overview()).bills, 0);
});

test('an early salary doesn’t hide the rent before the next one', () => {
  const txs = [...salary('2026-08-25', '2026-09-25', '2026-10-25', '2026-11-25', '2026-12-18'), ...monthly('Landlord', '20', 80000, '2026-08', '2026-12')];
  const r = room('2027-01-10', txs, { subscriptions: [sub('rent', 'landlord', 80000)] });
  assert.deepEqual([r.next.date, r.bills], ['2027-01-25', 80000]);
});

test('with the salary late, the bills of the coming week still count', () => {
  const txs = [...salary(...PAID), ...monthly('Landlord', '01', 80000, '2026-07', '2026-10'), ...monthly('Power Co', '15', 9000, '2026-07', '2026-10')];
  const r = room('2026-10-27', txs, { subscriptions: [sub('rent', 'landlord', 80000), sub('power', 'power co', 9000)] });
  assert.deepEqual([r.overdue, dates(r)], [true, [['rent', '2026-11-01', 80000]]]);
  assert.deepEqual(api.subscriptions().upcoming, r.due, 'the same list as on Recurring costs');
});

test('a bill before the latest day the salary came counts too', () => {
  const txs = [...salary('2026-07-25', '2026-08-23', '2026-09-24'), ...monthly('Landlord', '24', 80000, '2026-07', '2026-09')];
  assert.equal(room('2026-10-16', txs, { subscriptions: [sub('rent', 'landlord', 80000)] }).bills, 80000);
});

test('seen one payday: no amount a day', () => {
  const r = room('2026-10-16', salary('2026-09-24'));
  assert.deepEqual([r.free, r.perDay, r.days], [250000, null, 8]);
});

test('a price that rose is reserved at what was really charged', () => {
  const txs = [...salary(...PAID), ...monthly('Landlord', '20', 80000, '2026-05', '2026-07'), ...monthly('Landlord', '20', 95000, '2026-08', '2026-09')];
  assert.deepEqual(dates(room('2026-10-16', txs, { subscriptions: [sub('rent', 'landlord', 80000)] })), [['rent', '2026-10-20', 95000]]);
  const less = [...salary(...PAID), ...monthly('Landlord', '20', 70000, '2026-06', '2026-09')];
  assert.equal(room('2026-10-16', less, { subscriptions: [sub('rent', 'landlord', 80000)] }).bills, 80000, 'cheaper last time: still what you typed');
});

test('linked to a payer of many things, the typed price counts, not its last payment', () => {
  const many = [1500, 4000, 22000, 6500].map((cents, i) => ({ date: `2026-09-${20 + i}`, cents: -cents, who: 'PayPal', category: 'Shopping' }));
  const r = room('2026-10-16', [...salary(...PAID), ...monthly('PayPal', '18', 1200, '2026-07', '2026-09'), ...many], { subscriptions: [sub('music', 'paypal', 1200)] });
  assert.equal(r.bills, 1200);
});

test('a likely bill that isn’t on your list is reserved, and named', () => {
  const txs = [...salary(...PAID), ...monthly('Gym Club', '02', 3000, '2026-06', '2026-10'), ...monthly('Landlord', '20', 80000, '2026-05', '2026-09')];
  const config = { subscriptions: [sub('gym', 'gym club', 3000)] };
  const r = room('2026-10-16', txs, config);
  assert.deepEqual(r.likely.map((d) => [d.name, d.date, d.cents]), [['Landlord', '2026-10-20', 80000]]);
  assert.deepEqual([r.likelyBills, r.free], [80000, 247000 - 80000]);
  assert.deepEqual(r.due, []);
  const { id } = api.subscriptions().suggestions[0];
  db.prepare("INSERT INTO insight_status (id, status, at) VALUES (?, 'hidden', '2026-10-16')").run(id);
  assert.equal(api.spendingRoom(api.overview()).likelyBills, 0, 'you said it isn’t one');
  assert.equal(room('2026-10-16', txs, { subscriptions: [...config.subscriptions, sub('rent', 'landlord', 80000)] }).free, 167000, 'on your list it counts once');
});

test('likely ones past the eight the page shows count too', () => {
  const names = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf', 'Hotel', 'India', 'Juliet'];
  const r = room('2026-10-16', [...salary(...PAID), ...names.flatMap((who) => monthly(`${who} Energy`, '20', 5000, '2026-06', '2026-09', 'Utilities'))]);
  assert.equal(r.likelyBills, 50000);
});
