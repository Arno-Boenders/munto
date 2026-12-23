// When things happen next: the next charge of a recurring cost, and the next payday.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addMonths, dayIn, nextCharge, nextPayday } from '../lib/dates.js';

test('a month later is the same day, or the last day of a shorter month', () => {
  assert.equal(addMonths('2026-12-24', 1), '2027-01-24');
  assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(addMonths('2028-02-29', 12), '2029-02-28');
  assert.equal(dayIn('2026-02', 31), '2026-02-28');
});

test('monthly costs keep their day, however long the month', () => {
  assert.equal(nextCharge(['2026-12-01'], 'month'), '2027-01-01', 'the rent of the 1st, not 30 days on');
  assert.equal(nextCharge(['2026-02-01'], 'month'), '2026-03-01');
  assert.equal(nextCharge(['2026-11-16', '2026-10-15', '2026-09-15'], 'month'), '2026-12-15', 'one late charge doesn’t move the next');
  assert.equal(nextCharge(['2026-10-30'], 'month', 1), '2026-12-01', 'charged a day or two early for November');
  assert.equal(nextCharge(['2026-03-02'], 'month', 31), '2026-03-31', 'February’s, two days late');
  assert.equal(nextCharge(['2026-01-31'], 'month', 31), '2026-02-28');
  assert.equal(nextCharge(['2026-10-14'], 'month', 1), '2026-11-14', 'nowhere near its day: from the charge itself');
});

test('weekly, quarterly and yearly costs', () => {
  assert.equal(nextCharge(['2026-12-28'], 'week'), '2027-01-04');
  assert.equal(nextCharge(['2026-11-30'], 'quarter'), '2027-02-28');
  assert.equal(nextCharge(['2026-09-29'], 'year'), '2027-09-29');
  assert.equal(nextCharge([], 'month'), null);
});

const DAY = (iso, n) => new Date(Date.parse(iso) + n * 86_400_000).toISOString().slice(0, 10);
// Budget months from their paydays, oldest first, as budgetPeriods() gives them: "2026-10" starts in September.
const paidOn = (...dates) => dates.map((start, i) => {
  const [y, m] = start.split('-').map(Number);
  return { month: new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7), start, end: dates[i + 1] ? DAY(dates[i + 1], -1) : null, payday: true };
}).reverse();
const next = (...dates) => nextPayday(paidOn(...dates));

test('the next payday is the usual one', () => {
  assert.deepEqual(next('2026-08-24', '2026-09-24'), { date: '2026-10-24', latest: '2026-10-24', payday: true, sure: true });
  assert.equal(next('2026-08-25', '2026-09-25', '2026-10-25', '2026-11-25', '2026-12-18').date, '2027-01-25', 'one early salary doesn’t move the next');
  assert.equal(next('2026-08-25', '2026-09-25', '2026-10-25', '2026-11-25', '2026-12-18').sure, true);
  assert.equal(next('2026-11-25', '2026-12-18').date, '2027-01-25', 'of two, the later one');
});

test('paid at the end of the month stays there, however long the month', () => {
  assert.equal(next('2026-11-30', '2026-12-31', '2027-01-29', '2027-02-26').date, '2027-03-31');
  assert.equal(next('2027-01-29', '2027-02-26').date, '2027-03-29', 'two before a weekend: not on the 26th');
  assert.equal(next('2026-10-30', '2026-11-30', '2026-12-31', '2027-01-29').date, '2027-02-28');
});

test('paid on the 1st, or just before it', () => {
  assert.equal(next('2026-11-01', '2026-12-01', '2027-01-01', '2027-01-30').date, '2027-03-01', 'not two days after the last one');
});

test('a payday that moves around, or was seen once, is a weak guess; its latest day is known', () => {
  assert.equal(next('2026-09-24').sure, false);
  const moving = next('2026-07-20', '2026-08-28', '2026-09-22', '2026-10-31');
  assert.equal(moving.sure, false);
  const n = next('2026-08-25', '2026-09-23', '2026-10-24');
  assert.deepEqual([n.date, n.latest], ['2026-11-24', '2026-11-25']);
});

test('a month whose salary never came waits for the usual day; without paydays, months end with the calendar', () => {
  const missed = (payday) => [{ month: '2026-12', start: '2026-12-01', end: null, payday: false }, { month: '2026-11', start: payday ? '2026-10-25' : '2026-11-01', end: '2026-11-30', payday }];
  assert.deepEqual(nextPayday(missed(true)), { date: '2026-12-25', latest: '2026-12-25', payday: true, sure: false });
  assert.deepEqual(nextPayday(missed(false)), { date: '2027-01-01', latest: '2027-01-01', payday: false, sure: true });
  assert.equal(nextPayday([]), null);
});
