// A transfer to a linked savings account is in the database twice, and banks don't always say enough: one side can
// lack the other's IBAN, or book days later. However it looks, it's saved once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './fixture.js';

const MAIN = 'BE11000000000011'; // the fixture's account
const SAVINGS = 'BE22000000000022';
const SECOND = 'BE44000000000044';
const OLD = 'BE55000000000055'; // your own, not linked
const config = { income: { salary: [], paydayFromDay: 0, expectedMonthlyCents: null }, ownIbans: [OLD] };
const { api, db, setConfig } = await setup({ today: '2026-10-16', config });
const account = db.prepare("INSERT INTO accounts (uid, session_id, bank, iban, name, currency) VALUES (?, 's1', 'Test bank', ?, ?, 'EUR')");
account.run('sav', SAVINGS, 'Spaarrekening');
account.run('sav2', SECOND, 'Savings 2');
account.run('csv', null, 'Spaarboekje');
let n = 0;
const insert = db.prepare(`INSERT INTO transactions (id, account_uid, booking_date, amount_cents, currency, home_cents, counterparty, counterparty_iban, status, category, category_source, raw)
  VALUES (?, ?, ?, ?, 'EUR', ?, 'Me', ?, 'BOOK', 'Savings & transfers', 'manual', '{}')`);
// rows: [account, date, cents, the other side's IBAN]
function saved(...rows) {
  db.exec('DELETE FROM transactions');
  for (const [uid, date, cents, iban] of rows) insert.run(`p${++n}`, uid, date, cents, cents, iban ?? null);
  const { totals, savings } = api.overview();
  const pots = Object.fromEntries(savings.map((p) => [p.key, p.net]));
  assert.equal(Object.values(pots).reduce((a, b) => a + b, 0), totals.saved);
  return { total: totals.saved, pots };
}

test('one side without the other’s IBAN', () => {
  assert.deepEqual(saved(['a1', '2026-10-02', -30000, null], ['sav', '2026-10-02', 30000, MAIN]), { total: 30000, pots: { [SAVINGS]: 30000 } });
  assert.deepEqual(saved(['a1', '2026-10-02', -30000, SAVINGS], ['sav', '2026-10-02', 30000, null]), { total: 30000, pots: { [SAVINGS]: 30000 } });
});

test('booked a week apart', () => {
  assert.equal(saved(['a1', '2026-10-02', -30000, SAVINGS], ['sav', '2026-10-09', 30000, MAIN]).total, 30000);
  assert.equal(saved(['a1', '2026-10-02', -30000, SAVINGS], ['sav', '2026-10-09', 30000, null]).total, 30000);
});

test('taken back out', () => {
  assert.equal(saved(['sav', '2026-10-02', -30000, MAIN], ['a1', '2026-10-05', 30000, null]).total, -30000);
  assert.equal(saved(['sav', '2026-10-02', -30000, null], ['a1', '2026-10-05', 30000, SAVINGS]).total, -30000);
});

test('the same amount every week is each time its own', () => {
  const weeks = ['2026-10-01', '2026-10-08', '2026-10-15'];
  assert.equal(saved(...weeks.flatMap((d) => [['a1', d, -5000, SAVINGS], ['sav', d, 5000, null]])).total, 15000);
});

test('an account without an IBAN of its own (from a CSV file)', () => {
  assert.equal(saved(['a1', '2026-10-02', -30000, 'BE66000000000066'], ['csv', '2026-10-03', 30000, MAIN]).total, 30000);
});

test('between savings accounts nothing is saved, whatever the banks leave out', () => {
  for (const [a, b] of [[SECOND, SAVINGS], [null, SAVINGS], [SECOND, null]]) {
    assert.equal(saved(['sav', '2026-10-02', -30000, a], ['sav2', '2026-10-03', 30000, b]).total, 0);
  }
  assert.equal(saved(['sav2', '2026-10-03', 30000, SAVINGS]).total, 0, 'the other side isn’t in yet');
  assert.equal(saved(['sav', '2026-10-03', 30000, OLD]).total, 0, 'from an account that isn’t linked');
});

test('money that shows up on a savings account from who knows where isn’t called saved, nor taken out', () => {
  assert.equal(saved(['sav', '2026-10-02', 30000, null]).total, 0);
  assert.equal(saved(['a1', '2026-10-02', -20000, SAVINGS], ['sav', '2026-10-02', 30000, null]).total, 20000, 'another amount is another transfer');
});

test('a savings plan kept under the name the bank gave stays with it', () => {
  setConfig({ ...config, savingsPlan: { ME: { mode: 'fixed', monthlyCents: 30000 } } });
  assert.deepEqual(saved(['a1', '2026-10-02', -30000, null], ['sav', '2026-10-02', 30000, MAIN]), { total: 30000, pots: { ME: 30000 } });
  setConfig(config);
});

test('Accounts says which ones count as savings', () => {
  assert.deepEqual(api.accounts().filter((a) => a.saves).map((a) => a.uid).sort(), ['csv', 'sav', 'sav2']);
  setConfig({ ...config, savingsPlan: { [SAVINGS]: { mode: 'off' } } });
  assert.ok(!api.accounts().find((a) => a.uid === 'sav').saves);
});
