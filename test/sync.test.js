// What a sync says when the bank, or Enable Banking, answers with an error, and what it keeps of the bank's answer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setup } from './fixture.js';

const { dir, db } = await setup({ today: '2026-10-16' });
const keyPath = join(dir, 'key.pem');
writeFileSync(keyPath, generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }));

const syncWith = (answer, env = {}) => new Promise((resolve) => {
  execFile(process.execPath,
    ['--disable-warning=ExperimentalWarning', '--import', new URL('./fake-bank.mjs', import.meta.url).href, fileURLToPath(new URL('../src/sync.js', import.meta.url))],
    { env: { ...process.env, MUNTO_DATA_DIR: dir, EB_APP_ID: 'test-app', EB_PRIVATE_KEY_PATH: keyPath, FAKE_BANK: answer, ...env } },
    (error, stdout, stderr) => resolve({ ok: !error, output: stdout + stderr }));
});

test('a failure at the bank says what to do, without your IBAN or the account’s id', async () => {
  const { ok, output } = await syncWith('400 {"code":400,"message":"Error interacting with ASPSP","error":"ASPSP_ERROR","detail":null}');
  assert.equal(ok, false, 'still a failed sync');
  assert.match(output, /! Test bank: your bank didn’t respond properly\. Try again later\. If it keeps happening, connect it again: Accounts, then Connect a bank\./);
  assert.doesNotMatch(output, /BE11000000000011|accounts\/a1|ASPSP/);
  assert.equal(db.prepare("SELECT last_synced FROM accounts WHERE uid = 'a1'").get().last_synced, null);
});

test('other errors keep their own words', async () => {
  for (const answer of ['401 {"code":401,"error":"UNAUTHORIZED"}', '502 <html>Bad gateway</html>', '500 null']) {
    const { ok, output } = await syncWith(answer);
    assert.equal(ok, false);
    assert.match(output, new RegExp(`Enable Banking GET .* failed \\(${answer.slice(0, 3)}\\)`));
    assert.doesNotMatch(output, /didn’t respond properly/);
  }
});

// A booked payment as the bank sends it: ref is its entry_reference, cents negative for money out.
const booked = (ref, date, cents, who, text, status = 'BOOK') => ({
  entry_reference: ref, booking_date: date, value_date: date, status,
  transaction_amount: { amount: (Math.abs(cents) / 100).toFixed(2), currency: 'EUR' }, credit_debit_indicator: cents < 0 ? 'DBIT' : 'CRDT',
  ...(cents < 0 ? { creditor: { name: who } } : { debtor: { name: who } }), remittance_information: [text],
});
const syncTxs = async (txs) => {
  const { ok, output } = await syncWith('', { FAKE_BANK_TRANSACTIONS: JSON.stringify(txs) });
  assert.ok(ok, output);
};
const rows = () => db.prepare('SELECT id, booking_date, amount_cents, counterparty, description, status, category FROM transactions ORDER BY id').all()
  .map((r) => ({ ...r }));
const categorise = (id, category) => db.prepare("UPDATE transactions SET category = ?, category_source = 'manual' WHERE id = ?").run(category, id);
const fresh = () => db.exec('DELETE FROM transactions');

test('a booked payment that comes back under a new reference stays one, with its category', async () => {
  fresh();
  await syncTxs([booked('r1', '2026-10-10', -1000, 'Bakery', 'Bread')]);
  categorise('a1:r1', 'Groceries');
  await syncTxs([booked('r9', '2026-10-10', -1000, 'Bakery', 'Bread')]);
  assert.deepEqual(rows().map((r) => [r.id, r.amount_cents, r.category]), [['a1:r1', -1000, 'Groceries']]);
});

test('references that shift within a day keep each payment its own, and its category', async () => {
  fresh();
  await syncTxs([booked('r1', '2026-10-10', -1000, 'Bakery', 'Bread')]);
  categorise('a1:r1', 'Groceries');
  // The bank put another payment of that day before it: that one is r1 now, the bakery r2.
  const shifted = [booked('r1', '2026-10-10', -2500, 'Garage', 'Repair'), booked('r2', '2026-10-10', -1000, 'Bakery', 'Bread')];
  await syncTxs(shifted);
  const after = rows();
  assert.deepEqual(after.map((r) => [r.id, r.counterparty, r.amount_cents, r.category]),
    [['a1:r1', 'Bakery', -1000, 'Groceries'], ['a1:r1#2', 'Garage', -2500, null]]);
  await syncTxs(shifted);
  assert.deepEqual(rows(), after, 'syncing again changes nothing');
});

test('two identical payments stay two, also when both references change', async () => {
  fresh();
  const coffee = (ref) => booked(ref, '2026-10-10', -350, 'Café', 'Coffee');
  await syncTxs([coffee('r1'), coffee('r2')]);
  categorise('a1:r2', 'Eating out');
  await syncTxs([coffee('r3'), coffee('r4')]);
  const after = rows();
  assert.deepEqual(after.map((r) => r.id), ['a1:r1', 'a1:r2']);
  assert.equal(after.filter((r) => r.category === 'Eating out').length, 1);
  await syncTxs([coffee('r3'), coffee('r4')]);
  assert.deepEqual(rows(), after);
  // And a third one that day is new.
  await syncTxs([coffee('r3'), coffee('r4'), coffee('r5')]);
  assert.equal(rows().length, 3);
});

test('a repeated sync changes nothing, and new payments are added', async () => {
  fresh();
  const txs = [booked('r1', '2026-10-08', -1000, 'Bakery', 'Bread'), booked('r2', '2026-10-09', 250000, 'Employer', 'Salary')];
  await syncTxs(txs);
  const first = rows();
  await syncTxs(txs);
  assert.deepEqual(rows(), first);
  await syncTxs([...txs, booked('r3', '2026-10-11', -500, 'Kiosk', 'Paper')]);
  assert.deepEqual(rows().map((r) => r.id), ['a1:r1', 'a1:r2', 'a1:r3']);
});

test('a payment whose text the bank corrected keeps its row and category, with the new text', async () => {
  fresh();
  await syncTxs([booked('r1', '2026-10-10', -1000, 'Bakry', 'Brad')]);
  categorise('a1:r1', 'Groceries');
  await syncTxs([booked('r1', '2026-10-10', -1000, 'Bakery', 'Bread')]);
  assert.deepEqual(rows().map((r) => [r.id, r.counterparty, r.description, r.category]), [['a1:r1', 'Bakery', 'Bread', 'Groceries']]);
});

test('a booking date corrected into the days fetched again keeps its row', async () => {
  fresh();
  await syncTxs([booked('r1', '2026-09-01', -1000, 'Bakery', 'Bread'), booked('r2', '2026-10-15', -500, 'Kiosk', 'Paper')]);
  categorise('a1:r1', 'Groceries');
  // From 2026-10-05 on is fetched again; the bakery's date moved into it.
  await syncTxs([booked('r1', '2026-10-10', -1000, 'Bakery', 'Bread'), booked('r2', '2026-10-15', -500, 'Kiosk', 'Paper')]);
  assert.deepEqual(rows().map((r) => [r.id, r.booking_date, r.category]), [['a1:r1', '2026-10-10', 'Groceries'], ['a1:r2', '2026-10-15', null]]);
});

test('a pending payment is replaced once it is booked, and booked ones the bank stops sending stay', async () => {
  fresh();
  await syncTxs([booked('r1', '2026-10-08', -1000, 'Bakery', 'Bread'), booked('p1', '2026-10-10', -500, 'Kiosk', 'Paper', 'PDNG')]);
  await syncTxs([booked('r2', '2026-10-10', -500, 'Kiosk', 'Paper')]);
  assert.deepEqual(rows().map((r) => [r.id, r.status]), [['a1:r1', 'BOOK'], ['a1:r2', 'BOOK']]);
});

test('a payment Munto put in euros is still found by what the bank sent', async () => {
  fresh();
  const dollars = { ...booked('r1', '2026-10-10', -1200, 'Store', 'Order'), transaction_amount: { amount: '12.00', currency: 'USD' } };
  await syncTxs([dollars]);
  db.prepare("UPDATE transactions SET amount_cents = -1100, currency = 'EUR' WHERE id = 'a1:r1'").run(); // as an older Munto did (wallets.js)
  await syncTxs([{ ...dollars, entry_reference: 'r2' }]);
  assert.deepEqual(rows().map((r) => [r.id, r.amount_cents]), [['a1:r1', -1100]]);
});

test('payments without a reference are kept once, also when their date is corrected', async () => {
  fresh();
  const noRef = (date) => ({ ...booked(undefined, date, -1000, 'Bakery', 'Bread'), entry_reference: undefined });
  await syncTxs([noRef('2026-10-10'), noRef('2026-10-10')]);
  await syncTxs([noRef('2026-10-10'), noRef('2026-10-10')]);
  await syncTxs([noRef('2026-10-09'), noRef('2026-10-10')]);
  assert.deepEqual(rows().map((r) => r.booking_date).sort(), ['2026-10-09', '2026-10-10']);
});

test('a sync without exchange rates (offline, the ECB down) still works; amounts in another currency wait', async () => {
  fresh();
  const dollars = { ...booked('r1', '2026-10-10', -1200, 'Store', 'Order'), transaction_amount: { amount: '12.00', currency: 'USD' } };
  // Under node --test, src/rates.js can't reach the network: the download fails, as it would offline.
  const { ok, output } = await syncWith('', { FAKE_BANK_TRANSACTIONS: JSON.stringify([dollars, booked('r2', '2026-10-11', -500, 'Kiosk', 'Paper')]) });
  assert.ok(ok, output);
  assert.match(output, /! Exchange rates: couldn’t download them from the ECB \(no network in tests\)\. Amounts in other currencies count after a later sync\./);
  const homes = db.prepare('SELECT id, amount_cents, currency, home_cents FROM transactions ORDER BY id').all().map((r) => ({ ...r }));
  assert.deepEqual(homes, [
    { id: 'a1:r1', amount_cents: -1200, currency: 'USD', home_cents: null },
    { id: 'a1:r2', amount_cents: -500, currency: 'EUR', home_cents: -500 },
  ]);
});
